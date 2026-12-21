import type { Settings } from './settings.ts';

/** What the team can be told about. Each one can be switched off on the notifications page. */
export const NOTIFY_KEYS = { human: 'notifyHuman', complaint: 'notifyComplaint', reply: 'notifyReply' } as const;
export type NotifyKind = keyof typeof NOTIFY_KEYS;

export class TelegramError extends Error {}

export interface TelegramChat { id: string; title: string }

const escape = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export interface Notice {
  kind: NotifyKind | 'test';
  name?: string;
  channel?: string;
  customer?: string;
  reason?: string;
  reply?: string;
  demo?: boolean;
}

const TITLE: Record<Notice['kind'], string> = {
  human: '🙋 মানুষ দরকার',
  complaint: '⚠️ নতুন অভিযোগ',
  reply: '🤖 AI উত্তর দিয়েছে',
  test: '✅ পরীক্ষা',
};

/** One short Telegram message. Text from customers is escaped, so it cannot change the formatting. */
export function noticeText(n: Notice, businessName: string, link: string): string {
  if (n.kind === 'test') return `${TITLE.test}\n${escape(businessName)}-এর নোটিফিকেশন এখানে আসবে।`;
  const lines = [`<b>${TITLE[n.kind]}</b>${n.demo ? ' (ডেমো)' : ''}`, `👤 ${escape(n.name || 'নাম জানা যায়নি')}${n.channel ? ` · ${escape(n.channel)}` : ''}`];
  if (n.customer) lines.push(`💬 ${escape(short(n.customer, 300))}`);
  if (n.reason && n.kind !== 'reply') lines.push(`📝 ${escape(short(n.reason, 300))}`);
  if (n.reply) lines.push(`🤖 ${escape(short(n.reply, n.kind === 'reply' ? 400 : 200))}`);
  if (link) lines.push(`🔗 ${escape(link)}`);
  return lines.join('\n');
}

export class Telegram {
  private settings: Settings;
  private fetchFn: typeof fetch;

  constructor(settings: Settings, fetchFn: typeof fetch) {
    this.settings = settings;
    this.fetchFn = fetchFn;
  }

  /** The token is only ever put in the address of the request, never in a message or a log. */
  private async call(method: string, body: object, token = this.settings.getSecret('telegramToken')): Promise<any> {
    if (!token) throw new TelegramError('আগে বটের টোকেন দিন');
    let res: Response;
    let data: any;
    try {
      res = await this.fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
      });
      data = await res.json();
    } catch {
      throw new TelegramError('Telegram-এ পৌঁছানো যায়নি, ইন্টারনেট দেখুন');
    }
    if (data?.ok) return data.result;
    if (res.status === 401 || res.status === 404) throw new TelegramError('বটের টোকেন ঠিক নেই');
    if (res.status === 403) throw new TelegramError('বট গ্রুপে নেই, বা তাকে বের করে দেওয়া হয়েছে');
    if (res.status === 400 && /chat not found/i.test(String(data?.description))) throw new TelegramError('গ্রুপটা পাওয়া যাচ্ছে না, আবার খুঁজে বেছে নিন');
    throw new TelegramError(`Telegram মেসেজ নেয়নি (${res.status})`);
  }

  /** Checks a new token and gives the bot's username. */
  async botName(token: string): Promise<string> {
    const me = await this.call('getMe', {}, token);
    return String(me?.username ?? '');
  }

  /** Groups and people that wrote to the bot, or added it, in the last day. */
  async findChats(): Promise<TelegramChat[]> {
    const updates: any[] = await this.call('getUpdates', { allowed_updates: ['message', 'my_chat_member'] });
    const found = new Map<string, TelegramChat>();
    for (const u of updates ?? []) {
      const chat = u.message?.chat ?? u.my_chat_member?.chat;
      if (!chat?.id) continue;
      // Removed from a group: it can no longer be used.
      if (u.my_chat_member && ['left', 'kicked'].includes(u.my_chat_member.new_chat_member?.status)) { found.delete(String(chat.id)); continue; }
      const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || String(chat.id);
      found.set(String(chat.id), { id: String(chat.id), title: String(title).slice(0, 200) });
    }
    return [...found.values()].reverse();
  }

  async send(notice: Notice, chatId = this.settings.get('telegramChatId')): Promise<void> {
    if (!chatId) throw new TelegramError('আগে গ্রুপ বেছে নিন');
    const base = this.settings.get('appUrl');
    const link = notice.kind === 'test' || !base ? '' : `${base}/admin/chats`;
    await this.call('sendMessage', {
      chat_id: chatId, text: noticeText(notice, this.settings.get('businessName'), link), parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    });
  }

  /** Sends the first kind that is switched on. Never waits and never fails the caller; a problem is shown on the page. */
  notify(kinds: NotifyKind[], notice: Omit<Notice, 'kind'>): void {
    const kind = kinds.find((k) => this.settings.get(NOTIFY_KEYS[k]) !== 'off');
    if (!kind || !this.settings.get('telegramChatId') || !this.settings.hasSecret('telegramToken')) return;
    const note = (text: string) => { try { if (this.settings.get('telegramError') !== text) this.settings.set('telegramError', text); } catch { /* closed while sending */ } };
    this.send({ ...notice, kind }).then(
      () => note(''),
      (err) => note(`${Date.now()}|${err instanceof TelegramError ? err.message : 'পাঠানো যায়নি'}`),
    );
  }
}
