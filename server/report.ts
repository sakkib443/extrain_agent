import { CHANNEL_NAME, CHANNELS, type ChannelKey } from './channels.ts';
import type { Db } from './db.ts';

/** Bangladesh time, for day boundaries and daily buckets. */
const DHAKA = 6 * 3600_000;
const DAY = 24 * 3600_000;

export interface ReportOptions { from: number; to: number; withDemo: boolean; onlyStaff?: string; usdRate: number; channel?: ChannelKey; connected?: ChannelKey[] }

/** Midnight in Dhaka of the day that `ms` falls in. */
export const dhakaDayStart = (ms: number) => Math.floor((ms + DHAKA) / DAY) * DAY - DHAKA;

interface Msg { conversation_id: number; sender: 'customer' | 'ai' | 'human'; user_name: string; at: number; note: string }

/**
 * Everything on the report page for one period. Counts come straight from the stored messages,
 * chats and lead history, so they cover the past too (orders only since the history began).
 */
export function buildReport(db: Db, o: ReportOptions) {
  // Which chats count: real Facebook chats, plus the sample ones when asked.
  // `o.channel` is one of the fixed channel names (checked before this is called), never free text.
  if (o.channel && !CHANNELS.includes(o.channel)) throw new Error('unknown channel');
  const only = o.channel ? ` AND c.channel = '${o.channel}'` : '';
  const leadOnly = o.channel ? ` AND l.channel = '${o.channel}'` : '';
  const chatWhere = `c.channel <> 'test'${only}${o.withDemo ? '' : ` AND c.customer_id NOT LIKE 'demo:%'`}`;
  const range = [o.from, o.to] as const;

  // ── Messages in the period, oldest first, for counts and answer times ──
  const msgs = db.prepare(
    `SELECT m.conversation_id, m.sender, m.user_name, m.at, m.note FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE ${chatWhere} AND m.at >= ? AND m.at < ? ORDER BY m.conversation_id, m.at, m.id`,
  ).all(...range) as unknown as Msg[];

  // ── By channel ──
  const channels = db.prepare(
    `SELECT c.channel, count(*) chats FROM conversations c WHERE ${chatWhere} AND c.created_at >= ? AND c.created_at < ? GROUP BY c.channel`,
  ).all(...range) as { channel: string; chats: number }[];
  const leadRows = db.prepare(
    `SELECT l.id, l.source, l.created_at, l.status, l.channel FROM leads l LEFT JOIN conversations c ON c.id = l.conversation_id
     WHERE l.created_at >= ? AND l.created_at < ?${leadOnly} ${o.withDemo ? '' : `AND coalesce(c.customer_id, '') NOT LIKE 'demo:%'`}`,
  ).all(...range) as { id: number; source: string; created_at: number; status: string; channel: string }[];
  const wonEvents = db.prepare(
    `SELECT e.lead_id, e.by, e.at, l.channel FROM lead_events e JOIN leads l ON l.id = e.lead_id
       LEFT JOIN conversations c ON c.id = l.conversation_id
     WHERE e.status = 'won' AND e.at >= ? AND e.at < ?${leadOnly} ${o.withDemo ? '' : `AND coalesce(c.customer_id, '') NOT LIKE 'demo:%'`}
       AND e.id = (SELECT max(id) FROM lead_events x WHERE x.lead_id = e.lead_id AND x.status = 'won')`,
  ).all(...range) as { lead_id: number; by: string; at: number; channel: string }[];

  const byChannel = new Map<string, { channel: string; name: string; connected: boolean; chats: number; messages: number; aiReplies: number; teamReplies: number; leads: number; won: number }>();
  const row = (channel: string) => {
    if (!byChannel.has(channel)) {
      byChannel.set(channel, {
        channel, name: CHANNEL_NAME[channel as ChannelKey] ?? (channel === 'manual' ? 'হাতে যোগ করা লিড' : channel),
        connected: channel === 'manual' || !!o.connected?.includes(channel as ChannelKey), chats: 0, messages: 0, aiReplies: 0, teamReplies: 0, leads: 0, won: 0,
      });
    }
    return byChannel.get(channel)!;
  };
  // Every channel gets a line, connected or not, so the table always reads the same.
  for (const c of o.channel ? [o.channel] : CHANNELS) row(c);
  for (const c of channels) row(c.channel).chats = c.chats;
  const channelOf = new Map((db.prepare('SELECT id, channel FROM conversations').all() as { id: number; channel: string }[]).map((c) => [c.id, c.channel]));
  for (const m of msgs) {
    const r = row(channelOf.get(m.conversation_id) ?? 'facebook');
    if (m.sender === 'customer') r.messages++;
    else if (m.sender === 'ai') r.aiReplies++;
    else r.teamReplies++;
  }
  for (const l of leadRows) row(l.channel).leads++;
  for (const w of wonEvents) row(w.channel).won++;

  // ── Totals ──
  const activeChats = new Set(msgs.filter((m) => m.sender === 'customer').map((m) => m.conversation_id));
  const humanChats = new Set(msgs.filter((m) => m.sender === 'human').map((m) => m.conversation_id));
  const handedOver = new Set(msgs.filter((m) => m.sender === 'ai' && m.note).map((m) => m.conversation_id));
  const totals = {
    newChats: channels.reduce((s, c) => s + c.chats, 0),
    activeChats: activeChats.size,
    customerMessages: msgs.filter((m) => m.sender === 'customer').length,
    aiReplies: msgs.filter((m) => m.sender === 'ai').length,
    teamReplies: msgs.filter((m) => m.sender === 'human').length,
    leads: leadRows.length,
    quoted: leadRows.filter((l) => l.status === 'quoted' || l.status === 'won').length,
    won: wonEvents.length,
    aiOnly: [...activeChats].filter((id) => !humanChats.has(id) && !handedOver.has(id)).length,
    handedOver: [...activeChats].filter((id) => handedOver.has(id)).length,
  };
  const cost = db.prepare(
    `SELECT coalesce(sum(u.cost_usd), 0) usd, count(*) n FROM ai_usage u LEFT JOIN conversations c ON c.id = u.conversation_id
     WHERE u.at >= ? AND u.at < ? AND u.cost_usd > 0 AND coalesce(c.channel, '') <> 'test'${only}`,
  ).get(...range) as { usd: number; n: number };

  // ── Answer times: from a customer's first unanswered message to the next answer ──
  const waits = new Map<string, number[]>();
  let waitingSince: number | null = null;
  let current = -1;
  for (const m of msgs) {
    if (m.conversation_id !== current) { current = m.conversation_id; waitingSince = null; }
    if (m.sender === 'customer') { waitingSince ??= m.at; continue; }
    if (waitingSince !== null) {
      const who = m.sender === 'ai' ? 'AI' : m.user_name || 'Facebook থেকে';
      if (!waits.has(who)) waits.set(who, []);
      waits.get(who)!.push(m.at - waitingSince);
      waitingSince = null;
    }
  }
  const median = (list: number[]) => {
    if (!list.length) return null;
    const s = [...list].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };

  // ── Team ──
  const people = new Map<string, { name: string; replies: number; chats: Set<number>; leads: number; won: number }>();
  const person = (name: string) => {
    if (!people.has(name)) people.set(name, { name, replies: 0, chats: new Set(), leads: 0, won: 0 });
    return people.get(name)!;
  };
  for (const u of db.prepare(`SELECT name FROM users WHERE active = 1 ORDER BY id`).all() as { name: string }[]) person(u.name);
  for (const m of msgs) {
    if (m.sender !== 'human' || !m.user_name) continue;
    const p = person(m.user_name);
    p.replies++;
    p.chats.add(m.conversation_id);
  }
  // A lead counts for everyone who answered it, as written in its "who answered" cell.
  const staffed = db.prepare(
    `SELECT l.staff FROM leads l LEFT JOIN conversations c ON c.id = l.conversation_id
     WHERE l.updated_at >= ? AND l.updated_at < ? AND l.staff <> ''${leadOnly} ${o.withDemo ? '' : `AND coalesce(c.customer_id, '') NOT LIKE 'demo:%'`}`,
  ).all(...range) as { staff: string }[];
  for (const l of staffed) for (const name of l.staff.split(',').map((n) => n.trim()).filter(Boolean)) person(name).leads++;
  for (const w of wonEvents) if (w.by && w.by !== 'AI') person(w.by).won++;
  let team = [...people.values()].map((p) => ({
    name: p.name, replies: p.replies, chats: p.chats.size, leads: p.leads, won: p.won, medianAnswerMs: median(waits.get(p.name) ?? []),
  }));
  if (o.onlyStaff !== undefined) team = team.filter((p) => p.name === o.onlyStaff);
  else team.sort((a, b) => b.replies - a.replies || b.won - a.won);

  // ── Day by day (hour by hour for a single day) ──
  const hourly = o.to - o.from <= DAY;
  const step = hourly ? 3600_000 : DAY;
  const start = hourly ? o.from : dhakaDayStart(o.from);
  const buckets: { at: number; messages: number; chats: number; leads: number }[] = [];
  for (let t = start; t < o.to; t += step) buckets.push({ at: t, messages: 0, chats: 0, leads: 0 });
  const slot = (at: number) => buckets[Math.floor((at - start) / step)];
  for (const m of msgs) if (m.sender === 'customer') { const b = slot(m.at); if (b) b.messages++; }
  for (const c of db.prepare(`SELECT c.created_at at FROM conversations c WHERE ${chatWhere} AND c.created_at >= ? AND c.created_at < ?`).all(...range) as { at: number }[]) {
    const b = slot(c.at); if (b) b.chats++;
  }
  for (const l of leadRows) { const b = slot(l.created_at); if (b) b.leads++; }

  return {
    from: o.from, to: o.to, hourly,
    totals,
    cost: { taka: cost.usd * o.usdRate, calls: cost.n },
    channel: o.channel ?? null,
    channels: [...byChannel.values()].sort((a, b) => Number(b.connected) - Number(a.connected) || b.chats - a.chats || b.leads - a.leads)
      .filter((c) => c.channel !== 'manual' || c.leads),
    team,
    ai: { replies: totals.aiReplies, medianAnswerMs: median(waits.get('AI') ?? []) },
    days: buckets,
  };
}
