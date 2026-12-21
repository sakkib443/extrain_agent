import { isReadable, type MediaFile } from './ai.ts';
import { FacebookError, type IncomingMessage } from './facebook.ts';
import type { Settings } from './settings.ts';

/** Every place customers can write from. Each chat, message and lead keeps the one it came from. */
export const CHANNELS = ['facebook', 'instagram', 'whatsapp', 'website', 'youtube'] as const;
export type ChannelKey = (typeof CHANNELS)[number];
export const CHANNEL_NAME: Record<ChannelKey, string> = {
  facebook: 'Facebook', instagram: 'Instagram', whatsapp: 'WhatsApp', website: 'ওয়েবসাইট', youtube: 'YouTube',
};
const DAY = 24 * 60 * 60 * 1000;
/**
 * How long after the customer's last message the business may still answer.
 * Meta allows 24 hours; a website visitor and a YouTube comment can be answered any time.
 */
export const REPLY_WINDOW: Record<ChannelKey, number | null> = { facebook: DAY, instagram: DAY, whatsapp: DAY, website: null, youtube: null };

/** What the chat engine needs from a channel to answer on it. */
export interface Sender {
  /** Sends one part and returns its id there ('' when it has none). */
  send(customerId: string, text: string): Promise<string>;
  typing?(customerId: string): Promise<void>;
  customerName?(customerId: string): Promise<string>;
  download?(ref: string): Promise<MediaFile | null>;
}

const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

/** Reads a file of at most 10 MB, only from the given hosts. Null when it cannot be read. */
export async function fetchMedia(fetchFn: typeof fetch, url: string, hosts: RegExp, headers?: Record<string, string>): Promise<MediaFile | null> {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !hosts.test(hostname)) return null;
    const res = await fetchFn(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (!res.ok || !res.body) return null;
    const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!isReadable(mime)) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_MEDIA_BYTES) return null;
      chunks.push(chunk);
    }
    return { mime, base64: Buffer.concat(chunks).toString('base64') };
  } catch {
    return null;
  }
}

// ── WhatsApp (Cloud API) ──────────────────────────────────────────────────
const GRAPH = 'https://graph.facebook.com/v27.0';
const WA_LABEL: Record<string, string> = {
  audio: '[ভয়েস মেসেজ]', voice: '[ভয়েস মেসেজ]', image: '[ছবি]', video: '[ভিডিও]', document: '[ফাইল]', sticker: '[স্টিকার]', location: '[লোকেশন]', contacts: '[কন্টাক্ট]',
};

/** WhatsApp sends messages for a business number; only the number set here is read. */
export function readWhatsApp(body: any, phoneId: string): IncomingMessage[] {
  const result: IncomingMessage[] = [];
  if (body?.object !== 'whatsapp_business_account' || !Array.isArray(body.entry) || !phoneId) return result;
  for (const entry of body.entry) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      if (change?.field !== 'messages' || String(value?.metadata?.phone_number_id) !== phoneId) continue;
      const names = new Map<string, string>((Array.isArray(value.contacts) ? value.contacts : []).map((c: any) => [String(c?.wa_id), String(c?.profile?.name ?? '')]));
      for (const m of Array.isArray(value.messages) ? value.messages : []) {
        if (!m?.id || !m.from) continue;
        const from = String(m.from).replace(/\D/g, '').slice(0, 20);
        const type = String(m.type);
        const kind = type === 'audio' || type === 'image' ? type : type === 'text' || type === 'button' || type === 'interactive' ? 'text' : 'other';
        const text = type === 'text' ? String(m.text?.body ?? '')
          : type === 'button' ? String(m.button?.text ?? '')
          : type === 'interactive' ? String(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '')
          : [WA_LABEL[type] ?? '[অন্য কিছু পাঠিয়েছেন]', m.image?.caption].filter(Boolean).join(' ');
        const referral = m.referral?.headline || m.referral?.body ? `বিজ্ঞাপন: ${String(m.referral.headline || m.referral.body).slice(0, 150)}` : '';
        result.push({
          channel: 'whatsapp', mid: `wa:${m.id}`, customerId: from, at: (Number(m.timestamp) || Date.now() / 1000) * 1000, from: 'customer',
          kind, text: text.slice(0, 5000), mediaUrl: kind !== 'text' && kind !== 'other' && m[type]?.id ? `wa:${m[type].id}` : null,
          name: (names.get(String(m.from)) ?? '').slice(0, 100), contact: `+${from}`, origin: referral,
        });
      }
    }
  }
  return result;
}

export class WhatsApp implements Sender {
  private settings: Settings;
  private fetchFn: typeof fetch;
  constructor(settings: Settings, fetchFn: typeof fetch) {
    this.settings = settings;
    this.fetchFn = fetchFn;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: object): Promise<any> {
    const token = this.settings.getSecret('whatsappToken');
    if (!token) throw new FacebookError('token', 'WhatsApp-এর টোকেন দেওয়া হয়নি');
    let res: Response;
    let data: any;
    try {
      res = await this.fetchFn(`${GRAPH}/${path}`, {
        method, signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      });
      data = await res.json();
    } catch {
      throw new FacebookError('unknown', 'WhatsApp-এর সাথে যোগাযোগ কেটে গেছে');
    }
    if (res.ok && !data?.error) return data;
    const code = Number(data?.error?.code);
    if (code === 190) throw new FacebookError('token', 'WhatsApp-এর টোকেন কাজ করছে না, নতুন টোকেন লাগবে');
    if (code === 131047) throw new FacebookError('window', '২৪ ঘণ্টা পার হয়ে গেছে, তাই WhatsApp মেসেজ পাঠাতে দেয়নি');
    if ([4, 80007, 130429, 131048, 131056].includes(code)) throw new FacebookError('retry', `WhatsApp এখন ব্যস্ত (${code})`);
    throw new FacebookError('refused', `WhatsApp মেসেজ নেয়নি (${code || res.status})`);
  }

  async send(customerId: string, text: string): Promise<string> {
    const data = await this.call('POST', `${this.settings.get('whatsappPhoneId')}/messages`, {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: customerId, type: 'text', text: { body: text, preview_url: true },
    });
    return data?.messages?.[0]?.id ? `wa:${data.messages[0].id}` : '';
  }

  /** `ref` is "wa:" and the media id from the message. */
  async download(ref: string): Promise<MediaFile | null> {
    try {
      const info = await this.call('GET', encodeURIComponent(ref.replace(/^wa:/, '')));
      const token = this.settings.getSecret('whatsappToken')!;
      return await fetchMedia(this.fetchFn, String(info.url), /(^|\.)(fbsbx\.com|whatsapp\.net|fbcdn\.net)$/, { authorization: `Bearer ${token}` });
    } catch {
      return null;
    }
  }

  /** Checks the number and asks WhatsApp to send its messages to this app. */
  async connect(): Promise<string> {
    const phone = await this.call('GET', `${this.settings.get('whatsappPhoneId')}?fields=display_phone_number,verified_name`);
    const businessId = this.settings.get('whatsappBusinessId');
    if (businessId) await this.call('POST', `${businessId}/subscribed_apps`);
    return [phone.verified_name, phone.display_phone_number].filter(Boolean).join(' · ') || this.settings.get('whatsappPhoneId');
  }
}

// ── Website chat box ──────────────────────────────────────────────────────
/** The visitor's browser asks for new answers, so nothing is pushed from here. */
export const website: Sender = { send: async () => '' };

// ── YouTube comments ──────────────────────────────────────────────────────
const YT = 'https://www.googleapis.com/youtube/v3';
export const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';

/**
 * Each comment thread on the channel's videos is one chat. The commenter's later replies in it
 * are their messages; the channel's own replies are the team's. Other people in the thread are left out.
 */
export class YouTube implements Sender {
  private settings: Settings;
  private fetchFn: typeof fetch;
  private token: { value: string; until: number } | null = null;
  private titles = new Map<string, string>();
  constructor(settings: Settings, fetchFn: typeof fetch) {
    this.settings = settings;
    this.fetchFn = fetchFn;
  }

  authUrl(redirectUri: string, state: string): string {
    const q = new URLSearchParams({
      client_id: this.settings.get('youtubeClientId'), redirect_uri: redirectUri, response_type: 'code',
      scope: YOUTUBE_SCOPE, access_type: 'offline', prompt: 'consent', state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }

  private async tokenCall(params: Record<string, string>): Promise<any> {
    const secret = this.settings.getSecret('youtubeClientSecret');
    if (!secret) throw new FacebookError('token', 'Google-এর Client Secret দেওয়া হয়নি');
    let res: Response;
    let data: any;
    try {
      res = await this.fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: this.settings.get('youtubeClientId'), client_secret: secret, ...params }).toString(),
      });
      data = await res.json();
    } catch {
      throw new FacebookError('unknown', 'Google-এর সাথে যোগাযোগ কেটে গেছে');
    }
    if (!res.ok || !data?.access_token) throw new FacebookError('token', 'Google অনুমতি দেয়নি, আবার YouTube যুক্ত করুন');
    this.token = { value: String(data.access_token), until: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60_000 };
    return data;
  }

  /** After the owner allows access on Google's page: keeps the long-lived permission and finds the channel. */
  async finish(code: string, redirectUri: string): Promise<string> {
    const data = await this.tokenCall({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
    if (!data.refresh_token) throw new FacebookError('token', 'Google দীর্ঘ মেয়াদের অনুমতি দেয়নি, আবার চেষ্টা করুন');
    this.settings.setSecret('youtubeRefreshToken', String(data.refresh_token));
    const channel = (await this.call('GET', 'channels?part=snippet&mine=true')).items?.[0];
    if (!channel?.id) throw new FacebookError('refused', 'এই Google অ্যাকাউন্টে কোনো YouTube চ্যানেল নেই');
    this.settings.set('youtubeChannelId', String(channel.id));
    this.settings.set('youtubeChannelTitle', String(channel.snippet?.title ?? channel.id).slice(0, 100));
    // Old comments are not answered: only those written from now on.
    this.settings.set('youtubeSince', String(Date.now()));
    return this.settings.get('youtubeChannelTitle');
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const refresh = this.settings.getSecret('youtubeRefreshToken');
    if (!refresh) throw new FacebookError('token', 'YouTube যুক্ত করা হয়নি');
    await this.tokenCall({ refresh_token: refresh, grant_type: 'refresh_token' });
    return this.token!.value;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: object): Promise<any> {
    const token = await this.accessToken();
    let res: Response;
    let data: any;
    try {
      res = await this.fetchFn(`${YT}/${path}`, {
        method, signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
      });
      data = await res.json();
    } catch {
      throw new FacebookError('unknown', 'YouTube-এর সাথে যোগাযোগ কেটে গেছে');
    }
    if (res.ok && !data?.error) return data;
    const reason = String(data?.error?.errors?.[0]?.reason ?? '');
    if (res.status === 401) { this.token = null; throw new FacebookError('token', 'YouTube-এর অনুমতি কাজ করছে না, আবার যুক্ত করুন'); }
    if (reason === 'quotaExceeded') throw new FacebookError('refused', 'আজকের YouTube সীমা শেষ, কাল আবার চলবে');
    if (res.status >= 500) throw new FacebookError('retry', `YouTube এখন ব্যস্ত (${res.status})`);
    throw new FacebookError('refused', `YouTube নেয়নি (${reason || res.status})`);
  }

  async send(threadId: string, text: string): Promise<string> {
    const data = await this.call('POST', 'comments?part=snippet', { snippet: { parentId: threadId, textOriginal: text } });
    return data?.id ? `yt:${data.id}` : '';
  }

  /** New comments since the channel was connected. Called every few minutes. */
  async poll(): Promise<IncomingMessage[]> {
    const own = this.settings.get('youtubeChannelId');
    const since = Number(this.settings.get('youtubeSince')) || Date.now();
    if (!own || !this.settings.hasSecret('youtubeRefreshToken')) return [];
    const data = await this.call('GET', `commentThreads?part=snippet,replies&allThreadsRelatedToChannelId=${encodeURIComponent(own)}&order=time&maxResults=50&textFormat=plainText`);
    const threads = (Array.isArray(data.items) ? data.items : []).filter((t: any) => t?.id && t.snippet?.topLevelComment);
    const unknown = [...new Set<string>(threads.map((t: any) => String(t.snippet.videoId ?? '')).filter((v: string) => v && !this.titles.has(v)))];
    if (unknown.length) {
      const videos = await this.call('GET', `videos?part=snippet&id=${unknown.slice(0, 50).map(encodeURIComponent).join(',')}`).catch(() => ({ items: [] }));
      for (const v of videos.items ?? []) this.titles.set(String(v.id), String(v.snippet?.title ?? '').slice(0, 150));
    }
    const result: IncomingMessage[] = [];
    for (const t of threads) {
      const top = t.snippet.topLevelComment;
      const author = String(top.snippet?.authorChannelId?.value ?? '');
      if (author === own) continue; // The channel's own comment is not a customer.
      const video = String(t.snippet.videoId ?? '');
      const base = {
        channel: 'youtube' as const, customerId: String(t.id), kind: 'text' as const, mediaUrl: null,
        name: String(top.snippet?.authorDisplayName ?? '').replace(/^@/, '').slice(0, 100),
        contact: String(top.snippet?.authorDisplayName ?? '').slice(0, 100),
        origin: video ? `ভিডিও: ${this.titles.get(video) || video}` : '',
      };
      const comments = [top, ...(t.replies?.comments ?? [])];
      for (const c of comments) {
        const at = Date.parse(c.snippet?.publishedAt) || 0;
        const by = String(c.snippet?.authorChannelId?.value ?? '');
        if (at < since || (by !== author && by !== own)) continue;
        result.push({ ...base, mid: `yt:${c.id}`, at, from: by === own ? 'human' : 'customer', text: String(c.snippet?.textOriginal ?? c.snippet?.textDisplay ?? '').slice(0, 5000) });
      }
    }
    return result;
  }
}
