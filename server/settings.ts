import { decrypt, encrypt } from './crypto.ts';
import type { Db } from './db.ts';

export const BUSINESS_KEYS = ['businessName', 'logo', 'color', 'phone', 'address'] as const;
export const KNOWLEDGE_KEYS = ['about', 'services', 'faq', 'never', 'orderFields', 'nudge', 'style', 'templates'] as const;
export const SECRET_KEYS = ['aiKey', 'metaAppSecret', 'metaPageToken'] as const;
export const CONNECTION_KEYS = ['metaAppId', 'metaPageId', 'aiModel', 'usdRate'] as const;
/** Typed in on the channels page. */
export const CHANNEL_KEYS = ['whatsappPhoneId', 'whatsappBusinessId', 'youtubeClientId', 'siteOrigins', 'siteGreeting'] as const;
/** Set by the system itself, not typed into a form. */
type SystemKey = 'autoReply' | 'verifyToken' | 'pageName' | 'channelsOff'
  | 'instagramId' | 'instagramName' | 'whatsappName' | 'siteOn' | 'youtubeChannelId' | 'youtubeChannelTitle' | 'youtubeSince' | 'youtubeState' | 'youtubeError'
  | 'telegramBot' | 'telegramChatId' | 'telegramChatTitle' | 'telegramError' | 'appUrl' | 'notifyHuman' | 'notifyComplaint' | 'notifyReply';

type PlainKey =
  | (typeof BUSINESS_KEYS)[number] | (typeof KNOWLEDGE_KEYS)[number] | (typeof CONNECTION_KEYS)[number] | (typeof CHANNEL_KEYS)[number] | SystemKey;
export type SecretKey = (typeof SECRET_KEYS)[number] | 'telegramToken' | 'whatsappToken' | 'youtubeClientSecret' | 'youtubeRefreshToken';

const DEFAULTS: Partial<Record<PlainKey, string>> = { businessName: 'Extrain Agent', color: '#08736d', aiModel: 'google/gemini-3.5-flash-lite', usdRate: '122', autoReply: 'off' };

export interface Template { name: string; when: string; text: string }

/** Ready-made messages, kept as JSON in the "templates" setting. */
export function templatesOf(settings: Settings): Template[] {
  try {
    const list = JSON.parse(settings.get('templates') || '[]');
    return Array.isArray(list) ? list.filter((t) => t && typeof t.name === 'string' && typeof t.text === 'string') : [];
  } catch {
    return [];
  }
}

export class Settings {
  private db: Db;
  private key: Buffer;

  constructor(db: Db, key: Buffer) {
    this.db = db;
    this.key = key;
  }

  private read(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  private write(key: string, value: string): void {
    this.db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(key, value, Date.now());
  }

  get(key: PlainKey): string {
    return this.read(key) ?? DEFAULTS[key] ?? '';
  }

  getMany<K extends PlainKey>(keys: readonly K[]): Record<K, string> {
    return Object.fromEntries(keys.map((k) => [k, this.get(k)])) as Record<K, string>;
  }

  set(key: PlainKey, value: string): void {
    this.write(key, value);
  }

  hasSecret(key: SecretKey): boolean {
    return this.read(`secret:${key}`) !== undefined;
  }

  /** For server-side use only. Never put the result in an API response or a log. */
  getSecret(key: SecretKey): string | null {
    const stored = this.read(`secret:${key}`);
    return stored === undefined ? null : decrypt(stored, this.key);
  }

  /** Empty string removes the secret. */
  setSecret(key: SecretKey, value: string): void {
    if (value) this.write(`secret:${key}`, encrypt(value, this.key));
    else this.db.prepare('DELETE FROM settings WHERE key = ?').run(`secret:${key}`);
  }
}
