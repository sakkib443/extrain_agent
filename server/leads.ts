import { CHANNEL_NAME, CHANNELS, type ChannelKey } from './channels.ts';
import type { Db } from './db.ts';

export const LEAD_CHANNELS = [...CHANNELS, 'manual'] as const;
export type LeadChannel = (typeof LEAD_CHANNELS)[number];
export const LEAD_CHANNEL_NAME: Record<LeadChannel, string> = { ...CHANNEL_NAME, manual: 'হাতে যোগ করা' };

export const LEAD_STATUSES = ['new', 'talking', 'quoted', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const STATUS_NAME: Record<LeadStatus, string> = {
  new: 'নতুন', talking: 'কথা চলছে', quoted: 'দাম জানানো হয়েছে', won: 'অর্ডার হয়েছে', lost: 'হয়নি',
};
export const LEAD_FIELDS = ['name', 'phone', 'need', 'budget', 'staff', 'note'] as const;
export type LeadFields = Record<(typeof LEAD_FIELDS)[number], string>;

const plainDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

/** The last Bangladeshi mobile number a customer wrote, as 01XXXXXXXXX. */
export function phoneIn(texts: string[]): string {
  for (const text of [...texts].reverse()) {
    const found = [...plainDigits(text).replace(/[\s-]/g, '').matchAll(/(?:\+?88)?(01[3-9]\d{8})(?!\d)/g)].at(-1);
    if (found) return found[1];
  }
  return '';
}

export class Leads {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /**
   * A chat where the customer wants to buy. Creates the lead once; later only fills what is still empty,
   * so the team's own edits are never overwritten.
   */
  fromChat(conversationId: number, found: { need?: string; budget?: string }, by: string): number {
    const chat = this.db.prepare('SELECT name, channel, contact FROM conversations WHERE id = ?').get(conversationId) as { name: string; channel: ChannelKey; contact: string } | undefined;
    if (!chat) throw new Error('no such chat');
    const said = (this.db.prepare(`SELECT text FROM messages WHERE conversation_id = ? AND sender = 'customer' ORDER BY id`).all(conversationId) as { text: string }[]).map((m) => m.text);
    // A WhatsApp or website customer's own number counts too, when they wrote none.
    const values = { name: chat.name, phone: phoneIn(said) || (['whatsapp', 'website'].includes(chat.channel) ? phoneIn([chat.contact]) : ''), need: (found.need ?? '').trim().slice(0, 500), budget: (found.budget ?? '').trim().slice(0, 100) };
    const now = Date.now();
    const old = this.db.prepare('SELECT id FROM leads WHERE conversation_id = ?').get(conversationId) as { id: number } | undefined;
    if (old) {
      this.db.prepare(
        `UPDATE leads SET name = CASE name WHEN '' THEN ? ELSE name END, phone = CASE phone WHEN '' THEN ? ELSE phone END,
                          need = CASE need WHEN '' THEN ? ELSE need END, budget = CASE budget WHEN '' THEN ? ELSE budget END, updated_at = ?
         WHERE id = ?`,
      ).run(values.name, values.phone, values.need, values.budget, now, old.id);
      return old.id;
    }
    const { lastInsertRowid } = this.db.prepare(
      `INSERT INTO leads (conversation_id, channel, name, phone, need, budget, staff, source, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(conversationId, chat.channel, values.name, values.phone, values.need, values.budget, this.staffOf(conversationId).join(', '), by === 'AI' ? 'ai' : 'team', now, now, by);
    this.event(Number(lastInsertRowid), 'new', by);
    return Number(lastInsertRowid);
  }

  /** Team members who answered this chat from the inbox, in order. Answers typed in Facebook itself carry no name. */
  private staffOf(conversationId: number): string[] {
    return (this.db.prepare(`SELECT user_name n FROM messages WHERE conversation_id = ? AND sender = 'human' AND user_name <> '' GROUP BY user_name ORDER BY min(id)`)
      .all(conversationId) as { n: string }[]).map((r) => r.n);
  }

  /** Adds a team member's name to the lead of this chat, if it has one and the name is not there yet. */
  addStaff(conversationId: number, name: string): void {
    const lead = this.db.prepare('SELECT id, staff FROM leads WHERE conversation_id = ?').get(conversationId) as { id: number; staff: string } | undefined;
    if (!lead || !name) return;
    const names = lead.staff.split(',').map((n) => n.trim()).filter(Boolean);
    if (names.includes(name)) return;
    this.db.prepare('UPDATE leads SET staff = ?, updated_at = ?, updated_by = ? WHERE id = ?').run([...names, name].join(', '), Date.now(), name, lead.id);
  }

  add(fields: LeadFields, by: string): number {
    const now = Date.now();
    const { lastInsertRowid } = this.db.prepare(
      `INSERT INTO leads (name, phone, need, budget, staff, note, source, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, 'team', ?, ?, ?)`,
    ).run(fields.name, fields.phone, fields.need, fields.budget, fields.staff, fields.note, now, now, by);
    this.event(Number(lastInsertRowid), 'new', by);
    return Number(lastInsertRowid);
  }

  /** Only the named columns change; the column names come from LEAD_FIELDS and `status`, never from the request. */
  update(id: number, changes: Partial<LeadFields & { status: LeadStatus }>, by: string): void {
    const keys = [...LEAD_FIELDS, 'status' as const].filter((k) => changes[k] !== undefined);
    if (!keys.length) return;
    const before = changes.status && (this.db.prepare('SELECT status FROM leads WHERE id = ?').get(id) as { status: string } | undefined)?.status;
    this.db.prepare(`UPDATE leads SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`)
      .run(...keys.map((k) => changes[k]!), Date.now(), by, id);
    if (changes.status && changes.status !== before) this.event(id, changes.status, by);
  }

  private event(leadId: number, status: string, by: string): void {
    this.db.prepare('INSERT INTO lead_events (lead_id, at, status, by) VALUES (?, ?, ?, ?)').run(leadId, Date.now(), status, by);
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM leads WHERE id = ?').run(id);
  }

  exists(id: number): boolean {
    return !!this.db.prepare('SELECT 1 FROM leads WHERE id = ?').get(id);
  }

  list(status: LeadStatus | 'all', search = '', channel?: LeadChannel) {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
    const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const where = [status === 'all' ? '1' : 'l.status = ?', ...(channel ? ['l.channel = ?'] : []), ...words.map(() => `lower(l.name || ' ' || l.phone || ' ' || l.need || ' ' || l.budget || ' ' || l.staff || ' ' || l.note) LIKE ? ESCAPE '\\'`)];
    return this.db.prepare(
      `SELECT l.id, l.conversation_id chatId, l.name, l.phone, l.need, l.budget, l.staff, l.status, l.note, l.source, l.created_at createdAt,
              l.updated_at updatedAt, l.updated_by updatedBy, l.channel, coalesce(c.origin, '') origin, c.last_message_at lastMessageAt, coalesce(c.customer_id LIKE 'demo:%', 0) demo
       FROM leads l LEFT JOIN conversations c ON c.id = l.conversation_id
       WHERE ${where.join(' AND ')} ORDER BY l.updated_at DESC LIMIT 1000`,
    ).all(...(status === 'all' ? [] : [status]), ...(channel ? [channel] : []), ...words.map(like)) as unknown as LeadRow[];
  }

  counts(): Record<LeadStatus | 'all', number> {
    const rows = this.db.prepare('SELECT status, count(*) n FROM leads GROUP BY status').all() as { status: LeadStatus; n: number }[];
    const counts = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus | 'all', number>;
    for (const r of rows) counts[r.status] = r.n;
    counts.all = rows.reduce((sum, r) => sum + r.n, 0);
    return counts;
  }
}

export interface LeadRow {
  id: number; chatId: number | null; name: string; phone: string; need: string; budget: string; staff: string; status: LeadStatus; note: string;
  source: 'ai' | 'team'; channel: LeadChannel; origin: string; createdAt: number; updatedAt: number; updatedBy: string; lastMessageAt: number | null; demo: number;
}

/** A CSV file that Excel opens with Bengali intact. Cells starting with = + - @ are made plain text so they cannot run as formulas. */
export function leadsCsv(rows: LeadRow[]): string {
  const date = (ms: number) => new Date(ms + 6 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ['নাম', 'ফোন', 'কী চান', 'বাজেট', 'অবস্থা', 'কে উত্তর দিয়েছেন', 'নোট', 'মাধ্যম', 'কোথা থেকে এসেছেন', 'কে যোগ করেছে', 'যোগ হয়েছে', 'শেষ বদল', 'শেষ বদলেছেন'];
  // A dash keeps Excel from dropping the leading 0 of a phone number.
  const phone = (p: string) => (/^01\d{9}$/.test(p) ? `${p.slice(0, 5)}-${p.slice(5)}` : p);
  const lines = rows.map((r) => [r.name, phone(r.phone), r.need, r.budget, STATUS_NAME[r.status], r.staff, r.note, LEAD_CHANNEL_NAME[r.channel] ?? r.channel, r.origin, r.source === 'ai' ? 'AI' : 'টিম',
    date(r.createdAt), date(r.updatedAt), r.updatedBy].map((v) => cell(String(v ?? ''))).join(','));
  return `\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`;
}
