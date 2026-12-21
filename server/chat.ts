import { AiError, generateReply, type AiReply, type HistoryItem } from './ai.ts';
import { DEMO_CHATS, DEMO_MODEL, demoReply } from './demo.ts';
import { transaction, type Db } from './db.ts';
import { CHANNEL_NAME, REPLY_WINDOW, type ChannelKey, type Sender } from './channels.ts';
import { FacebookError, splitText, type IncomingMessage } from './facebook.ts';
import type { Settings } from './settings.ts';
import type { NotifyKind, Telegram } from './telegram.ts';
import { Leads } from './leads.ts';

const HOUR = 60 * 60 * 1000;
const HISTORY = 10;
/** Sample contact details, so the screens show what each channel tells about a customer. */
const DEMO_CHANNEL: ChannelKey[] = ['facebook', 'instagram', 'whatsapp', 'website', 'whatsapp', 'youtube'];
const DEMO_CONTACT: Record<ChannelKey, string> = { facebook: '', instagram: '@sample.shop', whatsapp: '+8801712345678', website: '01812345678', youtube: '@sample_viewer' };
/** After a team member writes, the AI stays out of that chat for this long. */
const HUMAN_PAUSE = 12 * HOUR;
export const PAUSED_BY_HAND = Number.MAX_SAFE_INTEGER;
/** Stops one person, or a bot, from running up the AI bill. */
const MAX_REPLIES_PER_DAY = 40;
const RETRY_AFTER = [5_000, 30_000];

interface Conversation {
  id: number; channel: ChannelKey | 'test'; customer_id: string; name: string;
  paused_until: number; needs_human: number; last_customer_at: number; pending: number;
}
interface MessageRow { id: number; sender: 'customer' | 'ai' | 'human'; kind: string; text: string; media_url: string | null; media_text: string | null }

export type ChatFilter = 'all' | 'unread' | 'human' | 'complaint' | 'paused';
const FILTER_SQL: Record<ChatFilter, string> = {
  all: '1', unread: 'c.last_customer_at > c.read_at', human: 'c.needs_human = 1', complaint: 'p.id IS NOT NULL', paused: 'c.paused_until > :now',
};
/** A reply from the inbox that could not go out; the message is for the team member. */
export class ReplyError extends Error {}

export interface ChatOptions { fetch: typeof fetch; wait: number; retryAfter?: number[]; telegram?: Telegram }

export class Chat {
  private db: Db;
  private settings: Settings;
  private senders: Record<ChannelKey, Sender>;
  private options: ChatOptions;
  private timers = new Map<number, NodeJS.Timeout>();
  private running = new Map<number, Promise<void>>();
  private closed = false;
  readonly leads: Leads;

  constructor(db: Db, settings: Settings, senders: Record<ChannelKey, Sender>, options: ChatOptions) {
    this.db = db;
    this.settings = settings;
    this.senders = senders;
    this.options = options;
    this.leads = new Leads(db);
    // After a restart: a half-sent reply is never sent twice, and unanswered chats are picked up again.
    const unsure = db.prepare(`SELECT DISTINCT conversation_id id FROM messages WHERE status = 'sending'`).all() as { id: number }[];
    db.exec(`UPDATE messages SET status = 'unknown' WHERE status = 'sending'`);
    for (const { id } of unsure) this.flag(id, 'সার্ভার বন্ধ হওয়ার সময় একটা উত্তর যাচ্ছিল, পৌঁছেছে কি না দেখুন');
    for (const { id } of db.prepare('SELECT id FROM conversations WHERE pending = 1').all() as { id: number }[]) this.schedule(id, options.wait);
  }

  // ── Incoming ────────────────────────────────────────────────────────────
  receive(messages: IncomingMessage[]): void {
    const touched = new Set<number>();
    transaction(this.db, () => {
      for (const m of messages) {
        const id = this.conversation(m.channel ?? 'facebook', m.customerId);
        // What the channel tells about the customer fills only what is still empty; where they first came from is kept.
        this.db.prepare(`UPDATE conversations SET name = CASE WHEN name = '' THEN ? ELSE name END, contact = CASE WHEN contact = '' THEN ? ELSE contact END,
          origin = CASE WHEN origin = '' THEN ? ELSE origin END WHERE id = ?`).run(m.name ?? '', m.contact ?? '', m.origin ?? '', id);
        // Our own reply can come back before its id is saved; it is not a new team message.
        if (m.from === 'human' && this.db.prepare(`SELECT 1 FROM messages WHERE conversation_id = ? AND sender IN ('ai', 'human') AND text = ? AND at > ?`)
          .get(id, m.text, Date.now() - 5 * 60_000)) continue;
        const { changes } = this.db.prepare(
          `INSERT OR IGNORE INTO messages (conversation_id, mid, sender, kind, text, media_url, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, m.mid, m.from, m.kind, m.text, m.mediaUrl, m.at);
        if (!changes) continue; // Facebook sends the same message again when it is unsure
        this.db.prepare('UPDATE conversations SET last_message_at = max(last_message_at, ?) WHERE id = ?').run(m.at, id);
        if (m.from === 'human') {
          this.db.prepare(`UPDATE conversations SET pending = 0, needs_human = 0, needs_human_reason = '', paused_until = max(paused_until, ?) WHERE id = ?`)
            .run(Date.now() + HUMAN_PAUSE, id);
          touched.delete(id);
        } else {
          this.db.prepare('UPDATE conversations SET pending = 1, last_customer_at = max(last_customer_at, ?) WHERE id = ?').run(m.at, id);
          touched.add(id);
        }
      }
    });
    for (const id of touched) this.schedule(id, this.options.wait);
  }

  private conversation(channel: ChannelKey | 'test', customerId: string): number {
    this.db.prepare('INSERT OR IGNORE INTO conversations (channel, customer_id, created_at) VALUES (?, ?, ?)').run(channel, customerId, Date.now());
    return (this.db.prepare('SELECT id FROM conversations WHERE channel = ? AND customer_id = ?').get(channel, customerId) as { id: number }).id;
  }

  // ── Answering ───────────────────────────────────────────────────────────
  /** Waits a moment, because people often send one thought as several short messages. */
  private schedule(id: number, delay: number, attempt = 0): void {
    if (this.closed) return;
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id);
      if (this.running.has(id)) return this.schedule(id, 500, attempt);
      const work = this.answer(id, attempt)
        .catch(() => this.giveUp(id, 'উত্তর দিতে গিয়ে সিস্টেমে সমস্যা হয়েছে'))
        .finally(() => this.running.delete(id));
      this.running.set(id, work);
    }, delay));
  }

  private get(id: number): Conversation {
    return this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as unknown as Conversation;
  }

  /** True when the chat did not need a person before. The team is told about it then, unless `quiet`. */
  private flag(id: number, reason: string, quiet = false): boolean {
    const before = this.db.prepare('SELECT needs_human FROM conversations WHERE id = ?').get(id) as { needs_human: number } | undefined;
    this.db.prepare('UPDATE conversations SET needs_human = 1, needs_human_reason = ? WHERE id = ?').run(reason, id);
    const fresh = before?.needs_human === 0;
    if (fresh && !quiet) this.notify(id, ['human'], { reason });
    return fresh;
  }

  private notify(id: number, kinds: NotifyKind[], extra: { reason?: string; reply?: string }): void {
    const telegram = this.options.telegram;
    if (!telegram || !kinds.length) return;
    const chat = this.get(id);
    if (!chat || chat.channel === 'test') return;
    const last = this.db.prepare(`SELECT text, media_text FROM messages WHERE conversation_id = ? AND sender = 'customer' ORDER BY id DESC LIMIT 1`)
      .get(id) as { text: string; media_text: string | null } | undefined;
    telegram.notify(kinds, { name: chat.name, channel: CHANNEL_NAME[chat.channel], customer: last ? last.media_text || last.text : '', demo: chat.customer_id.startsWith('demo:'), ...extra });
  }

  private giveUp(id: number, reason: string): void {
    if (this.closed) return;
    this.db.prepare('UPDATE conversations SET pending = 0 WHERE id = ?').run(id);
    this.flag(id, reason);
  }

  private async answer(id: number, attempt: number): Promise<void> {
    const chat = this.get(id);
    if (!chat.pending) return;
    if (this.settings.get('autoReply') !== 'on') {
      this.db.prepare('UPDATE conversations SET pending = 0 WHERE id = ?').run(id);
      return;
    }
    if (this.settings.get('aiModel') === DEMO_MODEL) return this.giveUp(id, 'ডেমো মোডে আসল কাস্টমারকে উত্তর যায় না। সংযোগ পেজে আসল AI বেছে নিন');
    if (chat.channel === 'test') return;
    const channel = chat.channel;
    if (this.settings.get('channelsOff').split(',').includes(channel)) return this.giveUp(id, `${CHANNEL_NAME[channel]}-এ AI বন্ধ রাখা আছে, টিম উত্তর দিন`);
    if (chat.paused_until > Date.now()) return this.giveUp(id, 'AI থেমে আছে, কাস্টমার নতুন মেসেজ দিয়েছেন');
    const window = REPLY_WINDOW[channel];
    if (window && chat.last_customer_at < Date.now() - window) return this.giveUp(id, '২৪ ঘণ্টা পার হয়ে গেছে, AI উত্তর দিতে পারেনি');
    const { n } = this.db.prepare(`SELECT count(*) n FROM messages WHERE conversation_id = ? AND sender = 'ai' AND at > ?`)
      .get(id, Date.now() - 24 * HOUR) as { n: number };
    if (n >= MAX_REPLIES_PER_DAY) return this.giveUp(id, 'একদিনে অনেক বেশি মেসেজ, তাই AI থেমেছে');

    const sender = this.senders[channel];
    if (!chat.name && sender.customerName) void this.fetchName(id, sender, chat.customer_id);
    void sender.typing?.(chat.customer_id).catch(() => {});

    const newest = this.newestCustomerMessage(id);
    let reply: AiReply;
    try {
      reply = await generateReply(this.settings, await this.history(id), this.options.fetch, channel);
      this.recordCost(id, reply.costUsd);
    } catch (err) {
      if (this.closed) return;
      const failure = err instanceof AiError ? err : new AiError('AI-এর কাজে সমস্যা হয়েছে', false);
      this.recordCost(id, failure.costUsd);
      const retryAfter = this.options.retryAfter ?? RETRY_AFTER;
      if (failure.retry && attempt < retryAfter.length) return this.schedule(id, retryAfter[attempt], attempt + 1);
      return this.giveUp(id, failure.message);
    }
    if (this.closed) return;

    // While the AI was thinking the customer may have written more, or a person may have stepped in.
    if (this.newestCustomerMessage(id) !== newest) return this.schedule(id, this.options.wait);
    const now = this.get(id);
    if (!now.pending) return;
    if (now.paused_until > Date.now() || this.settings.get('autoReply') !== 'on') {
      this.db.prepare('UPDATE conversations SET pending = 0 WHERE id = ?').run(id);
      return;
    }

    const parts = splitText(this.withDisclosure(id, reply.reply));
    const kinds: NotifyKind[] = [];
    const rows = transaction(this.db, () => {
      this.saveMedia(id, reply);
      this.db.prepare('UPDATE conversations SET pending = 0 WHERE id = ?').run(id);
      const newlyFlagged = reply.needsHuman && this.flag(id, reply.reason, true);
      if (reply.complaint && this.complain(id, reply.complaint)) kinds.push('complaint');
      if (newlyFlagged) kinds.push('human');
      if (reply.reply) kinds.push('reply');
      if (reply.lead) this.leads.fromChat(id, reply.lead, 'AI');
      // A long answer goes out in parts; its cost is shown once, on the first.
      return parts.map((text, i) => this.saveReply(id, text, reply, 'sending', i === 0 ? reply.costUsd : null));
    });
    this.notify(id, kinds, { reason: reply.complaint || reply.reason, reply: reply.reply });
    for (const [i, row] of rows.entries()) {
      try {
        const mid = await this.sendWithRetry(sender, chat.customer_id, parts[i]);
        if (this.closed) return;
        this.db.prepare(`UPDATE messages SET status = 'sent', mid = ? WHERE id = ?`).run(mid || null, row);
      } catch (err) {
        if (this.closed) return;
        const failure = err instanceof FacebookError ? err : new FacebookError('unknown', 'মেসেজ পাঠাতে সমস্যা হয়েছে');
        this.db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(failure.kind === 'unknown' ? 'unknown' : 'failed', row);
        for (const later of rows.slice(i + 1)) this.db.prepare(`UPDATE messages SET status = 'failed' WHERE id = ?`).run(later);
        this.flag(id, failure.message);
        return;
      }
    }
  }

  /** Retries only when Facebook clearly said "not sent, try later". */
  private async sendWithRetry(sender: Sender, customerId: string, text: string): Promise<string> {
    for (let i = 0; ; i++) {
      try {
        return await sender.send(customerId, text);
      } catch (err) {
        if (!(err instanceof FacebookError) || err.kind !== 'retry' || i >= 2 || this.closed) throw err;
        await new Promise((resolve) => setTimeout(resolve, (this.options.retryAfter ?? RETRY_AFTER)[0] * (i + 1)));
      }
    }
  }

  private newestCustomerMessage(id: number): number {
    return (this.db.prepare(`SELECT coalesce(max(id), 0) n FROM messages WHERE conversation_id = ? AND sender = 'customer'`).get(id) as { n: number }).n;
  }

  private async history(id: number): Promise<HistoryItem[]> {
    const rows = (this.db.prepare(
      `SELECT id, sender, kind, text, media_url, media_text FROM messages
       WHERE conversation_id = ? AND status <> 'failed' ORDER BY at DESC, id DESC LIMIT ?`,
    ).all(id, HISTORY) as unknown as MessageRow[]).reverse();
    const lastAnswer = rows.findLastIndex((r) => r.sender !== 'customer');
    const channel = this.get(id).channel;
    const sender = channel === 'test' ? null : this.senders[channel];
    return Promise.all(rows.map(async (r, i): Promise<HistoryItem> => {
      const item: HistoryItem = { id: r.id, from: r.sender, text: r.text.slice(0, 2000) };
      if (r.media_text) item.text = `${r.text} ${r.media_text}`;
      else if (r.sender === 'customer' && ['audio', 'image'].includes(r.kind) && i > lastAnswer) {
        const media = r.media_url && sender?.download ? await sender.download(r.media_url) : null;
        if (media) item.media = media;
        else item.text += ' (not readable)';
      }
      return item;
    }));
  }

  /** Says who is writing, at the start of a chat and after a long gap. Asked directly, the AI says it is an assistant (rule 5). */
  private withDisclosure(id: number, text: string): string {
    if (!text) return '';
    const recent = this.db.prepare(`SELECT 1 FROM messages WHERE conversation_id = ? AND sender = 'ai' AND status = 'sent' AND at > ?`).get(id, Date.now() - 24 * HOUR);
    return recent ? text : `${this.settings.get('businessName')} থেকে বলছি।\n${text}`;
  }

  private saveMedia(id: number, reply: AiReply): void {
    for (const m of reply.media) {
      this.db.prepare(`UPDATE messages SET media_text = ? WHERE id = ? AND conversation_id = ? AND kind IN ('audio', 'image')`)
        .run(m.text.slice(0, 5000), m.id, id);
    }
  }

  private saveReply(id: number, text: string, reply: AiReply, status: string, costUsd: number | null): number {
    const at = Date.now();
    const { lastInsertRowid } = this.db.prepare(
      `INSERT INTO messages (conversation_id, sender, kind, text, at, status, note, cost_usd) VALUES (?, 'ai', 'text', ?, ?, ?, ?, ?)`,
    ).run(id, text, at, status, reply.needsHuman ? reply.reason : '', this.settings.get('aiModel') === DEMO_MODEL ? null : costUsd);
    this.db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(at, id);
    return Number(lastInsertRowid);
  }

  /** A complaint goes to a person: the AI stays silent in that chat until it is solved. */
  /** True for a new complaint. */
  private complain(id: number, summary: string): boolean {
    const open = this.db.prepare('SELECT 1 FROM complaints WHERE conversation_id = ? AND resolved_at IS NULL').get(id);
    if (!open) this.db.prepare('INSERT INTO complaints (conversation_id, summary, created_at) VALUES (?, ?, ?)').run(id, summary, Date.now());
    this.db.prepare('UPDATE conversations SET paused_until = ? WHERE id = ?').run(PAUSED_BY_HAND, id);
    return !open;
  }

  private recordCost(id: number, costUsd: number): void {
    this.db.prepare('INSERT INTO ai_usage (at, conversation_id, model, cost_usd) VALUES (?, ?, ?, ?)')
      .run(Date.now(), id, this.settings.get('aiModel'), costUsd);
  }

  private async fetchName(id: number, sender: Sender, customerId: string): Promise<void> {
    const name = await sender.customerName!(customerId).catch(() => '');
    if (name && !this.closed) this.db.prepare('UPDATE conversations SET name = ? WHERE id = ?').run(name, id);
  }

  // ── Trying the AI without Facebook ──────────────────────────────────────
  async test(userId: number, text: string): Promise<void> {
    const id = this.conversation('test', String(userId));
    if (this.running.has(id)) throw new AiError('আগের মেসেজের উত্তর আসুক, তারপর লিখুন', false);
    const run = (async () => {
      this.db.prepare(`INSERT INTO messages (conversation_id, sender, kind, text, at) VALUES (?, 'customer', 'text', ?, ?)`).run(id, text, Date.now());
      try {
        const reply = await generateReply(this.settings, await this.history(id), this.options.fetch);
        if (this.closed) return;
        this.recordCost(id, reply.costUsd);
        this.saveReply(id, reply.reply || '(AI মনে করেছে উত্তর লাগবে না)', reply, 'sent', reply.costUsd);
        if (reply.complaint) this.db.prepare(`UPDATE messages SET note = 'অভিযোগ: ' || ? WHERE id = (SELECT max(id) FROM messages WHERE conversation_id = ?)`).run(reply.complaint, id);
      } catch (err) {
        if (!this.closed) this.recordCost(id, err instanceof AiError ? err.costUsd : 0);
        throw err;
      }
    })();
    this.running.set(id, run);
    try { await run; } finally { this.running.delete(id); }
  }

  testMessages(userId: number) {
    return this.messages(this.conversation('test', String(userId)), true);
  }

  clearTest(userId: number): void {
    this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(this.conversation('test', String(userId)));
  }

  // ── Sample customers, for trying the screens ────────────────────────────
  /** Demo chats are Facebook chats whose customer id starts with "demo:". Nothing is sent anywhere. */
  async addDemo(): Promise<number> {
    this.removeDemo();
    for (const [n, sample] of DEMO_CHATS.entries()) {
      // The samples are spread over the channels, so every screen shows each of them.
      const channel = DEMO_CHANNEL[n % DEMO_CHANNEL.length];
      const id = this.conversation(channel, `demo:${n}`);
      let at = Date.now() - (sample.minutesAgo + sample.turns.length * 2) * 60_000;
      this.db.prepare('UPDATE conversations SET name = ?, contact = ?, origin = ?, created_at = ? WHERE id = ?')
        .run(sample.name, DEMO_CONTACT[channel], sample.origin ?? '', at, id);
      for (const turn of sample.turns) {
        at += 60_000;
        if ('team' in turn) {
          this.db.prepare(`INSERT INTO messages (conversation_id, sender, kind, text, at, status) VALUES (?, 'human', 'text', ?, ?, 'sent')`).run(id, turn.team, at);
          this.markHandled(id);
          continue;
        }
        this.db.prepare(`INSERT INTO messages (conversation_id, sender, kind, text, at) VALUES (?, 'customer', ?, ?, ?)`).run(id, turn.kind ?? 'text', turn.text, at);
        this.db.prepare('UPDATE conversations SET last_customer_at = ? WHERE id = ?').run(at, id);
        const reply = demoReply(this.settings, await this.history(id));
        if (reply.needsHuman) this.flag(id, reply.reason, true);
        if (reply.complaint) this.complain(id, reply.complaint);
        if (reply.lead) this.leads.fromChat(id, reply.lead, 'AI');
        if (!reply.reply) continue;
        at += 20_000;
        this.db.prepare(`INSERT INTO messages (conversation_id, sender, kind, text, at, status, note) VALUES (?, 'ai', 'text', ?, ?, 'sent', ?)`)
          .run(id, reply.reply, at, reply.needsHuman ? reply.reason : '');
      }
      this.db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(at, id);
    }
    return DEMO_CHATS.length;
  }

  removeDemo(): number {
    return transaction(this.db, () => {
      // Their leads go with them; real leads are never touched.
      this.db.prepare(`DELETE FROM leads WHERE conversation_id IN (SELECT id FROM conversations WHERE channel <> 'test' AND customer_id LIKE 'demo:%')`).run();
      return Number(this.db.prepare(`DELETE FROM conversations WHERE channel <> 'test' AND customer_id LIKE 'demo:%'`).run().changes);
    });
  }

  demoCount(): number {
    return (this.db.prepare(`SELECT count(*) n FROM conversations WHERE channel <> 'test' AND customer_id LIKE 'demo:%'`).get() as { n: number }).n;
  }

  // ── For the team's screens ──────────────────────────────────────────────
  /** `withCost` is for managers only: what each AI answer cost, in taka. */
  messages(id: number, withCost = false) {
    return this.db.prepare(
      `SELECT id, sender, kind, text, media_text mediaText, at, status, note, user_name userName${withCost ? ', cost_usd * ? costTaka' : ''} FROM
         (SELECT * FROM messages WHERE conversation_id = ? ORDER BY at DESC, id DESC LIMIT 200) ORDER BY at, id`,
    ).all(...(withCost ? [Number(this.settings.get('usdRate'))] : []), id);
  }

  /** Everything the AI cost in one chat, also answers that were thrown away because the customer wrote more. */
  costTaka(id: number): number {
    const { usd } = this.db.prepare('SELECT coalesce(sum(cost_usd), 0) usd FROM ai_usage WHERE conversation_id = ?').get(id) as { usd: number };
    return usd * Number(this.settings.get('usdRate'));
  }

  list(filter: ChatFilter, search = '', channel?: ChannelKey) {
    // :now is a number made here, never typed by anyone.
    const where = FILTER_SQL[filter].replace(':now', String(Date.now()));
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
    // Each word must be in the name or in one of the messages. Words are values, never SQL.
    const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const searchSql = words.map(() => `(lower(c.name) LIKE ? ESCAPE '\\' OR lower(c.contact) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages s WHERE s.conversation_id = c.id AND (lower(s.text) LIKE ? ESCAPE '\\' OR lower(coalesce(s.media_text, '')) LIKE ? ESCAPE '\\')))`);
    const conditions = [where, ...(channel ? ['c.channel = ?'] : []), ...searchSql];
    return this.select(conditions.join(' AND '), ...(channel ? [channel] : []), ...words.flatMap((w) => [like(w), like(w), like(w), like(w)]));
  }

  one(id: number) {
    return this.select('c.id = ?', id)[0];
  }

  /** `where` is built only from fixed conditions; anything typed is passed as a parameter. */
  private select(where: string, ...params: (number | string)[]) {
    return this.db.prepare(
      `SELECT c.id, c.channel, c.name, c.contact, c.origin, c.created_at createdAt, c.last_message_at lastMessageAt, c.last_customer_at lastCustomerAt, c.needs_human needsHuman, c.needs_human_reason reason,
              c.paused_until > ? paused, p.summary complaint, c.last_customer_at > c.read_at unread, c.customer_id LIKE 'demo:%' demo,
              (SELECT text FROM messages WHERE conversation_id = c.id ORDER BY at DESC, id DESC LIMIT 1) lastText,
              (SELECT sender FROM messages WHERE conversation_id = c.id ORDER BY at DESC, id DESC LIMIT 1) lastSender,
              (SELECT id FROM leads WHERE conversation_id = c.id) leadId
       FROM conversations c LEFT JOIN complaints p ON p.conversation_id = c.id AND p.resolved_at IS NULL
       WHERE c.channel <> 'test' AND ${where} ORDER BY c.last_message_at DESC LIMIT 200`,
    ).all(Date.now(), ...params);
  }

  /** One website visitor's own chat, for the chat box on the website. Team names and notes stay inside. */
  siteMessages(customerId: string, after = 0) {
    const chat = this.db.prepare(`SELECT id FROM conversations WHERE channel = 'website' AND customer_id = ?`).get(customerId) as { id: number } | undefined;
    if (!chat) return [];
    return this.db.prepare(
      `SELECT id, CASE sender WHEN 'customer' THEN 'me' ELSE 'them' END who, text, at FROM messages
       WHERE conversation_id = ? AND id > ? AND status <> 'failed' ORDER BY id LIMIT 200`,
    ).all(chat.id, after);
  }

  markRead(id: number): void {
    this.db.prepare('UPDATE conversations SET read_at = max(read_at, last_customer_at) WHERE id = ?').run(id);
  }

  /**
   * A team member's answer from the inbox. The AI then stays out of the chat, as when someone answers in Facebook.
   * Facebook allows a Page to write only within 24 hours of the customer's last message.
   */
  async reply(id: number, text: string, userName: string): Promise<void> {
    const chat = this.get(id);
    if (chat.channel === 'test') throw new ReplyError('এই চ্যাটে উত্তর দেওয়া যায় না');
    const channel = chat.channel;
    const demo = chat.customer_id.startsWith('demo:');
    const window = REPLY_WINDOW[channel];
    if (!demo && window && chat.last_customer_at < Date.now() - window) {
      throw new ReplyError(`কাস্টমারের শেষ মেসেজের পর ২৪ ঘণ্টা পার হয়ে গেছে, ${CHANNEL_NAME[channel]} এখন আর মেসেজ পাঠাতে দেয় না। কাস্টমার নতুন মেসেজ দিলে আবার পারবেন`);
    }
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const parts = splitText(text);
    const rows = transaction(this.db, () => {
      this.db.prepare(`UPDATE conversations SET pending = 0, needs_human = 0, needs_human_reason = '', paused_until = max(paused_until, ?), read_at = max(read_at, last_customer_at) WHERE id = ?`)
        .run(Date.now() + HUMAN_PAUSE, id);
      return parts.map((part) => {
        const at = Date.now();
        const { lastInsertRowid } = this.db.prepare(
          `INSERT INTO messages (conversation_id, sender, kind, text, at, status, user_name) VALUES (?, 'human', 'text', ?, ?, ?, ?)`,
        ).run(id, part, at, demo ? 'sent' : 'sending', userName);
        this.db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(at, id);
        return Number(lastInsertRowid);
      });
    });
    this.leads.addStaff(id, userName);
    if (demo) return;
    for (const [i, row] of rows.entries()) {
      try {
        const mid = await this.sendWithRetry(this.senders[channel], chat.customer_id, parts[i]);
        this.db.prepare(`UPDATE messages SET status = 'sent', mid = ? WHERE id = ?`).run(mid || null, row);
      } catch (err) {
        const failure = err instanceof FacebookError ? err : new FacebookError('unknown', 'মেসেজ পাঠাতে সমস্যা হয়েছে');
        this.db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(failure.kind === 'unknown' ? 'unknown' : 'failed', row);
        for (const later of rows.slice(i + 1)) this.db.prepare(`UPDATE messages SET status = 'failed' WHERE id = ?`).run(later);
        throw new ReplyError(failure.kind === 'unknown' ? `মেসেজ পৌঁছেছে কি না নিশ্চিত নয়, ${CHANNEL_NAME[channel]}-এ দেখে নিন` : failure.message);
      }
    }
  }

  attention() {
    return this.db.prepare(
      `SELECT (SELECT count(*) FROM conversations WHERE channel <> 'test' AND needs_human = 1) human,
              (SELECT count(*) FROM complaints WHERE resolved_at IS NULL) complaint`,
    ).get();
  }

  exists(id: number): boolean {
    return !!this.db.prepare(`SELECT 1 FROM conversations WHERE id = ? AND channel <> 'test'`).get(id);
  }

  setPaused(id: number, paused: boolean): void {
    this.db.prepare('UPDATE conversations SET paused_until = ? WHERE id = ?').run(paused ? PAUSED_BY_HAND : 0, id);
  }

  markHandled(id: number): void {
    this.db.prepare(`UPDATE conversations SET needs_human = 0, needs_human_reason = '' WHERE id = ?`).run(id);
  }

  resolveComplaint(id: number, userId: number): void {
    transaction(this.db, () => {
      this.db.prepare('UPDATE complaints SET resolved_at = ?, resolved_by = ? WHERE conversation_id = ? AND resolved_at IS NULL').run(Date.now(), userId, id);
      this.markHandled(id);
      this.setPaused(id, false);
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const t of this.timers.values()) clearTimeout(t);
    // Waits for work that has already started, but not for a slow network.
    await Promise.race([Promise.allSettled(this.running.values()), new Promise((r) => setTimeout(r, 3000).unref())]);
  }
}
