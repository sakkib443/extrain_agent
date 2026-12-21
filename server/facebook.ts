import { createHmac, timingSafeEqual } from 'node:crypto';
import type { MediaFile } from './ai.ts';
import { fetchMedia, type ChannelKey, type Sender } from './channels.ts';
import type { Settings } from './settings.ts';

const GRAPH = 'https://graph.facebook.com/v27.0';
const MAX_TEXT = 1900;

export type FailKind = 'retry' | 'window' | 'token' | 'refused' | 'unknown';
/** `unknown`: the connection broke, so the message may or may not have been delivered. */
export class FacebookError extends Error {
  kind: FailKind;
  constructor(kind: FailKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface IncomingMessage {
  /** Facebook when not given. */
  channel?: ChannelKey;
  mid: string;
  customerId: string;
  at: number;
  from: 'customer' | 'human';
  kind: 'text' | 'audio' | 'image' | 'other';
  text: string;
  mediaUrl: string | null;
  /** What the channel itself tells about the customer and where they came from. */
  name?: string;
  contact?: string;
  origin?: string;
}

export function validSignature(raw: Buffer, header: unknown, appSecret: string): boolean {
  if (typeof header !== 'string') return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const ATTACHMENT_LABEL: Record<string, string> = {
  audio: '[ভয়েস মেসেজ]', image: '[ছবি]', video: '[ভিডিও]', file: '[ফাইল]', sticker: '[স্টিকার]',
};

/** An ad or link that brought the customer, as Meta reports it. */
function originOf(event: any): string {
  const r = event?.referral ?? event?.postback?.referral ?? event?.message?.referral;
  if (!r) return '';
  const title = r.ads_context_data?.ad_title;
  if (title || r.source === 'ADS') return `বিজ্ঞাপন: ${String(title || r.ad_id || '').slice(0, 150)}`.trim();
  return r.ref ? `লিংক: ${String(r.ref).slice(0, 150)}` : '';
}

/** Messenger (object "page") and Instagram (object "instagram") arrive in the same shape. */
export function readWebhook(body: any, pageId: string, ownAppId: string, instagramId = ''): IncomingMessage[] {
  const result: IncomingMessage[] = [];
  const channel = body?.object === 'page' ? 'facebook' : body?.object === 'instagram' ? 'instagram' : null;
  const accountId = channel === 'facebook' ? pageId : instagramId;
  if (!channel || !accountId || !Array.isArray(body.entry)) return result;
  for (const entry of body.entry) {
    if (String(entry?.id) !== accountId || !Array.isArray(entry.messaging)) continue;
    for (const event of entry.messaging) {
      const message = event?.message;
      const at = Number(event?.timestamp) || Date.now();
      const origin = originOf(event);
      if (event?.postback?.mid && event.sender?.id) {
        result.push({
          channel, mid: String(event.postback.mid), customerId: String(event.sender.id), at, from: 'customer',
          kind: 'text', text: String(event.postback.title ?? '[বাটন]').slice(0, 5000), mediaUrl: null, origin,
        });
      }
      if (!message?.mid || message.is_deleted) continue;
      const echo = message.is_echo === true;
      // Our own replies also come back as echoes.
      if (echo && String(message.app_id ?? '') === ownAppId) continue;
      const customerId = echo ? event.recipient?.id : event.sender?.id;
      if (!customerId) continue;
      const base = { channel, customerId: String(customerId), at, from: echo ? 'human' : 'customer', origin } as const;
      if (message.text) result.push({ ...base, mid: String(message.mid), kind: 'text', text: String(message.text).slice(0, 5000), mediaUrl: null });
      for (const [i, a] of (Array.isArray(message.attachments) ? message.attachments : []).slice(0, 5).entries()) {
        // A like or sticker can also be marked as an image.
        const type = a?.payload?.sticker_id ? 'sticker' : String(a?.type);
        const kind = type === 'audio' || type === 'image' ? type : 'other';
        result.push({
          ...base, mid: `${message.mid}:${i}`, kind,
          text: ATTACHMENT_LABEL[type] ?? '[অন্য কিছু পাঠিয়েছেন]',
          mediaUrl: kind !== 'other' && typeof a?.payload?.url === 'string' ? a.payload.url : null,
        });
      }
    }
  }
  return result;
}

export class Facebook implements Sender {
  private settings: Settings;
  private fetchFn: typeof fetch;
  constructor(settings: Settings, fetchFn: typeof fetch) {
    this.settings = settings;
    this.fetchFn = fetchFn;
  }

  async call(method: 'GET' | 'POST', path: string, body?: object): Promise<any> {
    const token = this.settings.getSecret('metaPageToken');
    if (!token) throw new FacebookError('token', 'Facebook Page-এর টোকেন দেওয়া হয়নি');
    let res: Response;
    let data: any;
    try {
      res = await this.fetchFn(`${GRAPH}/${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      data = await res.json();
    } catch {
      throw new FacebookError('unknown', 'Facebook-এর সাথে যোগাযোগ কেটে গেছে');
    }
    if (res.ok && !data?.error) return data;
    const code = Number(data?.error?.code);
    const sub = Number(data?.error?.error_subcode);
    if (code === 190) throw new FacebookError('token', 'Facebook Page-এর টোকেন কাজ করছে না, নতুন টোকেন লাগবে');
    if (code === 10 && (sub === 2534022 || sub === 2018278)) throw new FacebookError('window', '২৪ ঘণ্টা পার হয়ে গেছে, তাই Facebook মেসেজ পাঠাতে দেয়নি');
    if ([1, 2, 4, 613].includes(code)) throw new FacebookError('retry', `Facebook এখন ব্যস্ত (${code})`);
    throw new FacebookError('refused', `Facebook মেসেজ নেয়নি (${code || res.status}${sub ? `/${sub}` : ''})`);
  }

  /** Sends one part and returns its message id. */
  async send(customerId: string, text: string): Promise<string> {
    const data = await this.call('POST', `${this.settings.get('metaPageId')}/messages`, {
      recipient: { id: customerId }, messaging_type: 'RESPONSE', message: { text },
    });
    return String(data.message_id ?? '');
  }

  async typing(customerId: string): Promise<void> {
    await this.call('POST', `${this.settings.get('metaPageId')}/messages`, { recipient: { id: customerId }, sender_action: 'typing_on' });
  }

  /** Meta gives names only after it approves that feature, so this often finds nothing. */
  async customerName(customerId: string): Promise<string> {
    const data = await this.call('GET', `${encodeURIComponent(customerId)}?fields=first_name,last_name`);
    return [data.first_name, data.last_name].filter(Boolean).join(' ').slice(0, 100);
  }

  /** The Instagram account linked to the Page, if there is one. */
  async instagramAccount(): Promise<{ id: string; username: string } | null> {
    const data = await this.call('GET', `${this.settings.get('metaPageId')}?fields=instagram_business_account{id,username}`);
    const ig = data?.instagram_business_account;
    return ig?.id ? { id: String(ig.id), username: String(ig.username ?? ig.id) } : null;
  }

  /** Checks the saved token and asks Facebook to send this Page's messages to us. */
  async connect(): Promise<string> {
    const pageId = this.settings.get('metaPageId');
    const page = await this.call('GET', `${pageId}?fields=id,name`);
    if (String(page.id) !== pageId) throw new FacebookError('refused', 'টোকেনটা এই Page-এর নয়');
    await this.call('POST', `${pageId}/subscribed_apps`, { subscribed_fields: 'messages,message_echoes,messaging_postbacks' });
    return String(page.name ?? pageId);
  }

  /** Null when the file cannot be fetched or read; the chat then asks the customer to type. */
  async download(url: string): Promise<MediaFile | null> {
    return fetchMedia(this.fetchFn, url, /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com)$/);
  }
}

/** Instagram messages go out through the linked Facebook Page, with the same token. */
export class Instagram implements Sender {
  private facebook: Facebook;
  constructor(facebook: Facebook) {
    this.facebook = facebook;
  }
  send(customerId: string, text: string) { return this.facebook.send(customerId, text); }
  typing(customerId: string) { return this.facebook.typing(customerId); }
  download(url: string) { return this.facebook.download(url); }
  async customerName(customerId: string): Promise<string> {
    const data = await this.facebook.call('GET', `${encodeURIComponent(customerId)}?fields=name,username`);
    return String(data.name || data.username || '').slice(0, 100);
  }
}

/** Facebook limits the length of one message, so long text is cut at a sentence or space. */
export function splitText(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_TEXT) {
    const head = rest.slice(0, MAX_TEXT);
    const cut = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('। ') + 1, head.lastIndexOf(' '));
    const at = cut > MAX_TEXT / 2 ? cut : MAX_TEXT;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}
