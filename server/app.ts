import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AI_MODELS, AiError } from './ai.ts';
import { Chat, ReplyError } from './chat.ts';
import { LEAD_CHANNELS, LEAD_STATUSES, leadsCsv } from './leads.ts';
import { buildReport, dhakaDayStart } from './report.ts';
import { hashPassword, loadKey, randomToken, sha256, verifyPassword } from './crypto.ts';
import { openDb, transaction } from './db.ts';
import { DEMO_MODEL } from './demo.ts';
import { Facebook, FacebookError, Instagram, readWebhook, validSignature } from './facebook.ts';
import { CHANNEL_NAME, CHANNELS, readWhatsApp, website, WhatsApp, YouTube, type ChannelKey } from './channels.ts';
import { WIDGET_JS, WIDGET_TEST_HTML } from './widget.ts';
import { createReadStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { POST_CHANNELS, PostError, Posts } from './posts.ts';
import { NOTIFY_KEYS, Telegram, TelegramError } from './telegram.ts';
import {
  BUSINESS_KEYS, CHANNEL_KEYS, CONNECTION_KEYS, KNOWLEDGE_KEYS, SECRET_KEYS, Settings, templatesOf,
} from './settings.ts';

export type Role = 'superadmin' | 'admin' | 'employee';
interface User {
  id: number; username: string; name: string; role: Role;
  must_change_password: number; active: number;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Who may call this route. Every /api route must state it. */
    access?: 'public' | 'any' | readonly Role[];
    /** Still reachable while the user has to replace a temporary password. */
    beforePasswordChange?: boolean;
  }
  interface FastifyRequest { user: User | null }
}

class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const SUPER = ['superadmin'] as const;
const MANAGERS = ['superadmin', 'admin'] as const;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_USER = 5;
const MAX_FAILS_PER_IP = 30;

const text = (max: number) => z.string('তথ্য ঠিকভাবে আসেনি').trim().max(max, `সর্বোচ্চ ${max} অক্ষর লেখা যাবে`);
const password = z.string('পাসওয়ার্ড দিন').min(10, 'পাসওয়ার্ড কমপক্ষে ১০ অক্ষরের হতে হবে').max(200, 'পাসওয়ার্ড খুব বড়');
const username = z.string('ইউজারনেম দিন').trim().toLowerCase()
  .regex(/^[a-z0-9._@+-]{3,100}$/, 'ইমেইল দিন, অথবা কমপক্ষে ৩টি ইংরেজি অক্ষর বা সংখ্যা');
const personName = text(80).min(1, 'নাম দিন');
const role = z.enum(['superadmin', 'admin', 'employee'], 'রোল ঠিক নেই');

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body ?? {});
  if (!result.success) throw new HttpError(400, result.error.issues[0].message);
  return result.data;
}

export interface AppOptions {
  dataDir: string;
  webDir?: string;
  production?: boolean;
  trustProxy?: number;
  /** Lets the first account be made without the setup link. Only for a copy on one's own computer. */
  openSetup?: boolean;
  log?: boolean;
  /** Replaced in tests, so that nothing goes out to Facebook or the AI. */
  fetch?: typeof fetch;
  replyWait?: number;
  retryAfter?: number[];
  /** How long to wait between checks while Instagram takes in a video. */
  instagramWait?: number;
}

export async function buildApp(options: AppOptions) {
  const db = openDb(options.dataDir);
  const settings = new Settings(db, loadKey(options.dataDir));
  const app = Fastify({
    logger: options.log ? { level: 'warn' } : false,
    // Trust only the nearest proxies; addresses claimed further out can be faked.
    trustProxy: options.trustProxy ? (_address, hop) => hop < options.trustProxy! : false,
    bodyLimit: 1024 * 1024,
  });
  if (!settings.get('verifyToken')) settings.set('verifyToken', randomToken());
  const fetchFn = options.fetch ?? fetch;
  const facebook = new Facebook(settings, fetchFn);
  const telegram = new Telegram(settings, fetchFn);
  const whatsapp = new WhatsApp(settings, fetchFn);
  const youtube = new YouTube(settings, fetchFn);
  const senders = { facebook, instagram: new Instagram(facebook), whatsapp, website, youtube };
  const chat = new Chat(db, settings, senders, { fetch: fetchFn, wait: options.replyWait ?? 4000, retryAfter: options.retryAfter, telegram });
  // New YouTube comments are fetched every few minutes; YouTube does not send them.
  const pollYouTube = async () => {
    if (!settings.get('youtubeChannelId')) return;
    try {
      chat.receive(await youtube.poll());
      settings.set('youtubeError', '');
    } catch (err) {
      settings.set('youtubeError', `${Date.now()}|${err instanceof FacebookError ? err.message : 'YouTube থেকে কমেন্ট আনা যায়নি'}`);
    }
  };
  const posts = new Posts(db, settings, youtube, fetchFn, options.dataDir, options.instagramWait);
  const youtubeTimer = setInterval(() => void pollYouTube(), 5 * 60_000);
  youtubeTimer.unref();
  app.addHook('onClose', async () => {
    clearInterval(youtubeTimer);
    await posts.close();
    await chat.close();
    db.close();
  });

  const countUsers = () => (db.prepare('SELECT count(*) n FROM users').get() as { n: number }).n;
  /** Proves that whoever creates the first account can see the server's own output. */
  const openSetup = !!options.openSetup && !options.production;
  const setupCode = countUsers() === 0 ? randomToken() : null;
  const dummyHash = await hashPassword(randomToken());

  const audit = (user: Pick<User, 'id' | 'name'> | null, action: string, detail = '') => {
    db.prepare('INSERT INTO audit_log (at, user_id, user_name, action, detail) VALUES (?, ?, ?, ?, ?)')
      .run(Date.now(), user?.id ?? null, user?.name ?? 'অজানা', action, detail);
  };
  const getUser = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as User & { password_hash: string } | undefined;
  const publicUser = (u: User) => ({
    id: u.id, username: u.username, name: u.name, role: u.role, mustChangePassword: !!u.must_change_password,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: options.production ? [] : null,
      },
    },
    strictTransportSecurity: !!options.production,
  });
  await app.register(cookie);
  app.decorateRequest('user', null);

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    const message = err instanceof HttpError ? err.message
      : status === 413 ? 'ফাইল বা লেখা খুব বড়'
      : status < 500 ? 'অনুরোধটি ঠিক নেই'
      : 'সার্ভারে সমস্যা হয়েছে, একটু পরে আবার চেষ্টা করুন';
    reply.code(status).send({ error: message });
  });

  // A route that forgets to say who may use it stops the server from starting.
  app.addHook('onRoute', (route) => {
    if (route.url.startsWith('/api/') && !route.config?.access) throw new Error(`${route.url} has no access rule`);
  });

  const sessionUser = (req: Pick<FastifyRequest, 'cookies'>): User | null => {
    const token = req.cookies.session;
    if (!token) return null;
    return db.prepare(
      `SELECT u.id, u.username, u.name, u.role, u.must_change_password, u.active
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    ).get(sha256(token), Date.now()) as unknown as User | undefined ?? null;
  };

  app.addHook('onRequest', async (req, reply) => {
    const { access, beforePasswordChange } = req.routeOptions.config;
    if (!access) return;
    reply.header('cache-control', 'no-store');
    // Other sites cannot add this header without a CORS permission we never give.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-app'] !== '1') {
      throw new HttpError(403, 'অনুরোধটি গ্রহণ করা হয়নি');
    }
    if (access === 'public') return;
    req.user = sessionUser(req);
    if (!req.user) throw new HttpError(401, 'আগে লগইন করুন');
    if (access !== 'any' && !access.includes(req.user.role)) throw new HttpError(403, 'এই কাজের অনুমতি আপনার নেই');
    if (req.user.must_change_password && !beforePasswordChange) throw new HttpError(403, 'আগে নতুন পাসওয়ার্ড দিন');
  });

  const cookieOptions = { path: '/', httpOnly: true, sameSite: 'strict', secure: !!options.production } as const;
  const newSession = (userId: number) => {
    const token = randomToken();
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), userId, Date.now() + SESSION_MS);
    return token;
  };

  // ── Start, login, own account ───────────────────────────────────────────
  app.get('/api/brand', { config: { access: 'public' } }, async () => ({
    ...settings.getMany(['businessName', 'logo', 'color']),
    needsSetup: countUsers() === 0,
    openSetup,
  }));

  app.post('/api/setup', { config: { access: 'public' } }, async (req, reply) => {
    const body = parse(z.object({ code: z.string('সেটআপ কোড নেই').default(''), businessName: personName, name: personName, username, password }), req.body);
    if (!setupCode || countUsers() > 0) throw new HttpError(409, 'সেটআপ আগেই হয়ে গেছে');
    if (!openSetup && sha256(body.code) !== sha256(setupCode)) throw new HttpError(403, 'সেটআপ কোড ঠিক নেই। সার্ভার চালু হওয়ার সময় যে লিংক দেখায় সেটা খুলুন');
    const hash = await hashPassword(body.password);
    const token = transaction(db, () => {
      if (countUsers() > 0) throw new HttpError(409, 'সেটআপ আগেই হয়ে গেছে');
      const { lastInsertRowid } = db.prepare(
        `INSERT INTO users (username, name, role, password_hash, created_at, last_login_at) VALUES (?, ?, 'superadmin', ?, ?, ?)`,
      ).run(body.username, body.name, hash, Date.now(), Date.now());
      settings.set('businessName', body.businessName);
      audit({ id: Number(lastInsertRowid), name: body.name }, 'সিস্টেম চালু করেছেন');
      return newSession(Number(lastInsertRowid));
    });
    reply.setCookie('session', token, { ...cookieOptions, maxAge: SESSION_MS / 1000 });
    return { ok: true };
  });

  app.post('/api/login', { config: { access: 'public' } }, async (req, reply) => {
    const body = parse(z.object({ username: z.string('ইউজারনেম দিন').trim().toLowerCase().max(100), password: z.string('পাসওয়ার্ড দিন').max(200) }), req.body);
    const since = Date.now() - LOCK_MS;
    db.prepare('DELETE FROM login_attempts WHERE at < ?').run(since);
    const fails = db.prepare(
      'SELECT count(*) total, coalesce(sum(username = ?), 0) mine FROM login_attempts WHERE ip = ?',
    ).get(body.username, req.ip) as { total: number; mine: number };
    if (fails.mine >= MAX_FAILS_PER_USER || fails.total >= MAX_FAILS_PER_IP) {
      throw new HttpError(429, 'অনেকবার ভুল হয়েছে। ১৫ মিনিট পরে আবার চেষ্টা করুন');
    }
    // Counted before the slow check, so parallel guesses cannot slip past the limit.
    const attempt = db.prepare('INSERT INTO login_attempts (ip, username, at) VALUES (?, ?, ?)').run(req.ip, body.username, Date.now());
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(body.username) as unknown as (User & { password_hash: string }) | undefined;
    const ok = await verifyPassword(body.password, user?.password_hash ?? dummyHash);
    const fresh = user && getUser(user.id);
    if (!ok || !fresh?.active || fresh.password_hash !== user?.password_hash) {
      if (user && fails.mine === MAX_FAILS_PER_USER - 1) audit(null, 'বারবার ভুল পাসওয়ার্ড', user.username);
      throw new HttpError(401, 'ইউজারনেম বা পাসওয়ার্ড ঠিক নেই');
    }
    db.prepare('DELETE FROM login_attempts WHERE id = ? OR (ip = ? AND username = ?)').run(attempt.lastInsertRowid, req.ip, body.username);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), fresh.id);
    audit(fresh, 'লগইন করেছেন');
    reply.setCookie('session', newSession(fresh.id), { ...cookieOptions, maxAge: SESSION_MS / 1000 });
    return publicUser(fresh);
  });

  app.post('/api/logout', { config: { access: 'public' } }, async (req, reply) => {
    if (req.cookies.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(req.cookies.session));
    reply.clearCookie('session', cookieOptions);
    return { ok: true };
  });

  app.get('/api/me', { config: { access: 'any', beforePasswordChange: true } }, async (req) => publicUser(req.user!));

  app.post('/api/me/password', { config: { access: 'any', beforePasswordChange: true } }, async (req, reply) => {
    const body = parse(z.object({ current: z.string('এখনকার পাসওয়ার্ড দিন').max(200), next: password }), req.body);
    const before = getUser(req.user!.id)!;
    if (!(await verifyPassword(body.current, before.password_hash))) throw new HttpError(400, 'এখনকার পাসওয়ার্ড ঠিক নেই');
    if (body.current === body.next) throw new HttpError(400, 'আগেরটার থেকে আলাদা পাসওয়ার্ড দিন');
    const hash = await hashPassword(body.next);
    const token = transaction(db, () => {
      const { changes } = db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ? AND active = 1 AND password_hash = ?')
        .run(hash, before.id, before.password_hash);
      if (!changes) throw new HttpError(409, 'অ্যাকাউন্টে এর মধ্যে পরিবর্তন হয়েছে। আবার লগইন করুন');
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(before.id);
      audit(before, 'নিজের পাসওয়ার্ড বদলেছেন');
      return newSession(before.id);
    });
    reply.setCookie('session', token, { ...cookieOptions, maxAge: SESSION_MS / 1000 });
    return { ok: true };
  });

  // ── Team ────────────────────────────────────────────────────────────────
  app.get('/api/users', { config: { access: SUPER } }, async () =>
    (db.prepare('SELECT * FROM users ORDER BY active DESC, id').all() as unknown as (User & { last_login_at: number | null })[])
      .map((u) => ({ ...publicUser(u), active: !!u.active, lastLoginAt: u.last_login_at })));

  app.post('/api/users', { config: { access: SUPER } }, async (req) => {
    const body = parse(z.object({ name: personName, username, role, password }), req.body);
    const hash = await hashPassword(body.password);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(body.username)) throw new HttpError(409, 'এই ইউজারনেম আগে থেকেই আছে');
    const { lastInsertRowid } = db.prepare(
      'INSERT INTO users (username, name, role, password_hash, must_change_password, created_at) VALUES (?, ?, ?, ?, 1, ?)',
    ).run(body.username, body.name, body.role, hash, Date.now());
    audit(req.user, 'ইউজার যোগ করেছেন', `${body.name} (${body.username}), ${body.role}`);
    return { id: Number(lastInsertRowid) };
  });

  app.patch('/api/users/:id', { config: { access: SUPER } }, async (req) => {
    const id = parse(z.object({ id: z.coerce.number().int() }), req.params).id;
    const body = parse(z.object({ name: personName.optional(), role: role.optional(), active: z.boolean('তথ্য ঠিকভাবে আসেনি').optional(), password: password.optional() }), req.body);
    const hash = body.password ? await hashPassword(body.password) : null;
    transaction(db, () => {
      const user = getUser(id);
      if (!user) throw new HttpError(404, 'ইউজার পাওয়া যায়নি');
      if (id === req.user!.id && (hash || body.active === false || (body.role && body.role !== user.role))) {
        throw new HttpError(400, 'নিজের রোল, পাসওয়ার্ড বা অবস্থা এখান থেকে বদলানো যাবে না');
      }
      const next = { name: body.name ?? user.name, role: body.role ?? user.role, active: body.active ?? !!user.active };
      db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(next.name, next.role, next.active ? 1 : 0, id);
      const changes: string[] = [];
      if (next.name !== user.name) changes.push(`নাম: ${next.name}`);
      if (next.role !== user.role) changes.push(`রোল: ${next.role}`);
      if (next.active !== !!user.active) changes.push(next.active ? 'চালু' : 'বন্ধ');
      if (hash) {
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hash, id);
        changes.push('নতুন অস্থায়ী পাসওয়ার্ড');
      }
      if (hash || !next.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      if (changes.length) audit(req.user, 'ইউজার বদলেছেন', `${user.username}: ${changes.join(', ')}`);
    });
    return { ok: true };
  });

  // ── Settings ────────────────────────────────────────────────────────────
  app.get('/api/settings/business', { config: { access: SUPER } }, async () => settings.getMany(BUSINESS_KEYS));
  app.put('/api/settings/business', { config: { access: SUPER } }, async (req) => {
    const body = parse(z.object({
      businessName: personName,
      color: z.string().regex(/^#[0-9a-f]{6}$/i, 'রং ঠিক নেই'),
      phone: text(40), address: text(300),
      // No SVG: it can carry scripts.
      logo: z.string().max(420_000, 'লোগো ৩০০ KB-এর কম হতে হবে')
        .regex(/^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+)?$/, 'লোগো PNG, JPG বা WebP হতে হবে'),
    }), req.body);
    transaction(db, () => {
      for (const key of BUSINESS_KEYS) settings.set(key, body[key]);
      audit(req.user, 'ব্যবসার তথ্য বদলেছেন');
    });
    return { ok: true };
  });

  app.get('/api/settings/knowledge', { config: { access: MANAGERS } }, async () => settings.getMany(KNOWLEDGE_KEYS));
  app.put('/api/settings/knowledge', { config: { access: MANAGERS } }, async (req) => {
    const body = parse(z.object({ about: text(5000), services: text(20000), faq: text(40000), never: text(5000), orderFields: text(2000), nudge: text(300).default(''), style: text(6000).default(''),
      templates: z.array(z.object({ name: text(60).min(1, 'টেমপ্লেটের নাম দিন'), when: text(300), text: text(4000).min(1, 'টেমপ্লেটের লেখা দিন') }), 'টেমপ্লেট ঠিকভাবে আসেনি').max(40, 'টেমপ্লেট ৪০টার বেশি না').default([]) }), req.body);
    const names = body.templates.map((t) => t.name.trim());
    if (new Set(names).size !== names.length) throw new HttpError(400, 'দুইটা টেমপ্লেটের নাম একই হয়েছে');
    transaction(db, () => {
      for (const key of KNOWLEDGE_KEYS) settings.set(key, key === 'templates' ? JSON.stringify(body.templates) : body[key]);
      audit(req.user, 'AI-এর তথ্য বদলেছেন');
    });
    return { ok: true };
  });

  app.get('/api/settings/connections', { config: { access: SUPER } }, async () => ({
    ...settings.getMany([...CONNECTION_KEYS, 'verifyToken', 'pageName']),
    models: options.production ? AI_MODELS : [...AI_MODELS, DEMO_MODEL],
    saved: Object.fromEntries(SECRET_KEYS.map((k) => [k, settings.hasSecret(k)])),
  }));
  /** Asks OpenRouter whether the saved key works and how much money is left. */
  app.get('/api/settings/ai-account', { config: { access: SUPER } }, async () => {
    const key = settings.getSecret('aiKey');
    if (!key) throw new HttpError(400, 'আগে AI-এর key দিন');
    const ask = async (path: string) => {
      try {
        const res = await fetchFn(`https://openrouter.ai/api/v1/${path}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
        return { status: res.status, data: ((await res.json()) as any)?.data };
      } catch { return { status: 0, data: null }; }
    };
    const [k, c] = await Promise.all([ask('key'), ask('credits')]);
    if (k.status === 401 || k.status === 403) throw new HttpError(400, 'key কাজ করছে না। OpenRouter থেকে নতুন key এনে বসান');
    if (k.status !== 200 || !k.data) throw new HttpError(502, 'OpenRouter-এর সাথে যোগাযোগ হচ্ছে না, একটু পরে দেখুন');
    // The key may have its own limit, lower than the money in the account.
    const left = [k.data.limit_remaining, c.status === 200 && c.data ? c.data.total_credits - c.data.total_usage : null].filter((n) => typeof n === 'number');
    const expires = Date.parse(k.data.expires_at ?? '');
    return { leftUsd: left.length ? Math.max(0, Math.min(...left)) : null, rate: Number(settings.get('usdRate')), expiresAt: expires || null };
  });
  app.put('/api/settings/connections', { config: { access: SUPER } }, async (req) => {
    const digits = z.string().trim().regex(/^\d{0,30}$/, 'ID-তে শুধু ইংরেজি সংখ্যা দিন').optional();
    const secret = z.string().trim().max(2000, 'লেখা খুব বড়').optional();
    const body = parse(z.object({ metaAppId: digits, metaPageId: digits, aiKey: secret, metaAppSecret: secret, metaPageToken: secret,
      aiModel: z.enum([...AI_MODELS, DEMO_MODEL], 'AI মডেল ঠিক নেই').optional(),
      usdRate: z.string().trim().regex(/^[1-9]\d{0,3}(\.\d{1,2})?$/, 'ডলারের দাম ইংরেজি সংখ্যায় দিন').optional() }), req.body);
    if (body.aiModel === DEMO_MODEL && options.production) throw new HttpError(400, 'ডেমো মোড শুধু নিজের কম্পিউটারে চলে');
    transaction(db, () => {
      const changed: string[] = [];
      for (const key of CONNECTION_KEYS) {
        const value = body[key];
        if (value !== undefined && value !== settings.get(key)) { settings.set(key, value); changed.push(key); }
      }
      for (const key of SECRET_KEYS) {
        const value = body[key];
        if (value !== undefined) { settings.setSecret(key, value); changed.push(key + (value ? '' : ' (মুছেছেন)')); }
      }
      // A different Page or token has to be connected again before the AI may answer there.
      if (body.metaPageToken !== undefined || changed.includes('metaPageId') || changed.includes('metaAppId')) {
        settings.set('pageName', '');
        settings.set('autoReply', 'off');
      }
      if (changed.length) audit(req.user, 'সংযোগের তথ্য বদলেছেন', changed.join(', '));
    });
    return { ok: true };
  });

  app.post('/api/settings/connections/facebook', { config: { access: SUPER } }, async (req) => {
    if (!settings.get('metaAppId') || !settings.get('metaPageId') || !settings.hasSecret('metaAppSecret') || !settings.hasSecret('metaPageToken')) {
      throw new HttpError(400, 'আগে App ID, App Secret, Page ID আর টোকেন সেভ করুন');
    }
    try {
      const name = await facebook.connect();
      settings.set('pageName', name);
      audit(req.user, 'Facebook Page যুক্ত করেছেন', name);
      return { name };
    } catch (err) {
      if (err instanceof FacebookError) throw new HttpError(400, err.message);
      throw err;
    }
  });

  // ── Channels ────────────────────────────────────────────────────────────
  const connectedName: Record<ChannelKey, () => string> = {
    facebook: () => settings.get('pageName'),
    instagram: () => (settings.get('pageName') && settings.get('instagramName') ? `@${settings.get('instagramName')}` : ''),
    whatsapp: () => settings.get('whatsappName'),
    website: () => (settings.get('siteOn') === 'on' ? 'চ্যাট বক্স চালু' : ''),
    youtube: () => settings.get('youtubeChannelTitle'),
  };
  const channelsOff = () => settings.get('channelsOff').split(',').filter(Boolean);
  const channelStatus = () => CHANNELS.map((key) => ({ key, name: CHANNEL_NAME[key], account: connectedName[key](), ai: !channelsOff().includes(key) }));
  app.get('/api/settings/channels', { config: { access: SUPER } }, async () => {
    const [at, message] = settings.get('youtubeError').split('|');
    return {
      channels: channelStatus(),
      ...settings.getMany(CHANNEL_KEYS),
      siteGreeting: settings.get('siteGreeting') || defaultGreeting(),
      saved: { whatsappToken: settings.hasSecret('whatsappToken'), youtubeClientSecret: settings.hasSecret('youtubeClientSecret') },
      verifyToken: settings.get('verifyToken'),
      youtubeError: message ? { at: Number(at), message } : null,
    };
  });
  const defaultGreeting = () => `আসসালামু আলাইকুম! ${settings.get('businessName')}-এ স্বাগতম। কীভাবে সাহায্য করতে পারি?`;
  app.put('/api/settings/channels', { config: { access: SUPER } }, async (req) => {
    const digits = z.string().trim().regex(/^\d{0,30}$/, 'ID-তে শুধু ইংরেজি সংখ্যা দিন').optional();
    const secret = z.string().trim().max(2000, 'লেখা খুব বড়').optional();
    const body = parse(z.object({
      whatsappPhoneId: digits, whatsappBusinessId: digits, whatsappToken: secret,
      youtubeClientId: z.string().trim().regex(/^([\w.-]+\.apps\.googleusercontent\.com)?$/, 'Client ID-টা ঠিক মনে হচ্ছে না, শেষে .apps.googleusercontent.com থাকে').optional(),
      youtubeClientSecret: secret,
      // Only the address part of each site, such as https://extrainweb.com.
      siteOrigins: z.string().max(1000).optional().transform((v, ctx) => {
        if (v === undefined) return undefined;
        const list: string[] = [];
        for (const item of v.split(/[\s,]+/).filter(Boolean)) {
          try {
            const u = new URL(item.includes('://') ? item : `https://${item}`);
            if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
            list.push(u.origin);
          } catch {
            ctx.addIssue({ code: 'custom', message: `"${item.slice(0, 40)}" ওয়েবসাইটের ঠিকানা মনে হচ্ছে না` });
            return z.NEVER;
          }
        }
        return [...new Set(list)].join(' ');
      }),
      siteGreeting: text(300).optional(),
      siteOn: z.boolean().optional(),
      aiOn: z.array(z.enum(CHANNELS)).optional(),
    }), req.body);
    transaction(db, () => {
      const changed: string[] = [];
      for (const key of CHANNEL_KEYS) {
        const value = body[key];
        if (value !== undefined && value !== settings.get(key)) { settings.set(key, value); changed.push(key); }
      }
      for (const key of ['whatsappToken', 'youtubeClientSecret'] as const) {
        const value = body[key];
        if (value !== undefined) { settings.setSecret(key, value); changed.push(key + (value ? '' : ' (মুছেছেন)')); }
      }
      // A different number or token has to be connected again.
      if (changed.some((k) => k.startsWith('whatsapp'))) settings.set('whatsappName', '');
      if (body.siteOn !== undefined && (settings.get('siteOn') === 'on') !== body.siteOn) {
        settings.set('siteOn', body.siteOn ? 'on' : 'off');
        changed.push(body.siteOn ? 'ওয়েবসাইট চ্যাট চালু' : 'ওয়েবসাইট চ্যাট বন্ধ');
      }
      if (body.aiOn) {
        const off = CHANNELS.filter((c) => !body.aiOn!.includes(c)).join(',');
        if (off !== settings.get('channelsOff')) { settings.set('channelsOff', off); changed.push(`AI বন্ধ: ${off.split(',').filter(Boolean).map((c) => CHANNEL_NAME[c as ChannelKey]).join(', ') || 'কোথাও না'}`); }
      }
      if (changed.length) audit(req.user, 'মাধ্যমের তথ্য বদলেছেন', changed.join(', '));
    });
    return { channels: channelStatus() };
  });
  const channelCall = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof FacebookError) throw new HttpError(400, err.message);
      throw err;
    }
  };
  app.post('/api/settings/channels/instagram', { config: { access: SUPER } }, async (req) => {
    if (!settings.get('pageName')) throw new HttpError(400, 'আগে Facebook Page যুক্ত করুন, Instagram সেই Page দিয়েই চলে');
    const account = await channelCall(() => facebook.instagramAccount());
    if (!account) throw new HttpError(400, 'এই Facebook Page-এর সাথে কোনো Instagram বিজনেস অ্যাকাউন্ট যুক্ত নেই। Instagram অ্যাপে অ্যাকাউন্টটা Professional করে Page-এর সাথে যুক্ত করুন');
    settings.set('instagramId', account.id);
    settings.set('instagramName', account.username);
    audit(req.user, 'Instagram যুক্ত করেছেন', `@${account.username}`);
    return { channels: channelStatus() };
  });
  app.post('/api/settings/channels/whatsapp', { config: { access: SUPER } }, async (req) => {
    if (!settings.get('whatsappPhoneId') || !settings.hasSecret('whatsappToken')) throw new HttpError(400, 'আগে Phone number ID আর টোকেন সেভ করুন');
    if (!settings.hasSecret('metaAppSecret')) throw new HttpError(400, 'আগে সংযোগ পেজে Meta App Secret সেভ করুন, WhatsApp-এর মেসেজ সেটা দিয়ে যাচাই হয়');
    const name = await channelCall(() => whatsapp.connect());
    settings.set('whatsappName', name);
    audit(req.user, 'WhatsApp যুক্ত করেছেন', name);
    return { channels: channelStatus() };
  });
  app.post('/api/settings/channels/:channel/disconnect', { config: { access: SUPER } }, async (req) => {
    const { channel } = parse(z.object({ channel: z.enum(['instagram', 'whatsapp', 'youtube']) }), req.params);
    transaction(db, () => {
      if (channel === 'instagram') { settings.set('instagramId', ''); settings.set('instagramName', ''); }
      if (channel === 'whatsapp') settings.set('whatsappName', '');
      if (channel === 'youtube') {
        settings.setSecret('youtubeRefreshToken', '');
        settings.set('youtubeChannelId', '');
        settings.set('youtubeChannelTitle', '');
        settings.set('youtubeError', '');
      }
      audit(req.user, `${CHANNEL_NAME[channel]} বিচ্ছিন্ন করেছেন`);
    });
    return { channels: channelStatus() };
  });

  // YouTube asks the owner on Google's own page; Google then sends them back here.
  const youtubeRedirect = (req: FastifyRequest) => `${req.protocol}://${req.host}/api/youtube/callback`;
  app.get('/api/youtube/start', { config: { access: SUPER } }, async (req, reply) => {
    if (!settings.get('youtubeClientId') || !settings.hasSecret('youtubeClientSecret')) throw new HttpError(400, 'আগে Google-এর Client ID আর Client Secret সেভ করুন');
    const state = randomToken();
    settings.set('youtubeState', `${Date.now() + 15 * 60_000}|${sha256(state)}`);
    return reply.redirect(youtube.authUrl(youtubeRedirect(req), state));
  });
  // Google's redirect carries no login cookie (it comes from another site), so the one-time state proves who started it.
  app.get('/api/youtube/callback', { config: { access: 'public' } }, async (req, reply) => {
    const q = parse(z.object({ state: z.string().max(200).default(''), code: z.string().max(2000).optional(), error: z.string().max(200).optional() }), req.query);
    const [until, hash] = settings.get('youtubeState').split('|');
    const back = (result: string) => reply.redirect(`/superadmin/channels?youtube=${encodeURIComponent(result)}`);
    if (!hash || Number(until) < Date.now() || sha256(q.state) !== hash) return back('আবার চেষ্টা করুন, সময় পার হয়ে গেছে');
    settings.set('youtubeState', '');
    if (!q.code) return back('Google-এ অনুমতি দেওয়া হয়নি');
    try {
      const title = await youtube.finish(q.code, youtubeRedirect(req));
      audit(null, 'YouTube চ্যানেল যুক্ত হয়েছে', title);
      return back('ok');
    } catch (err) {
      return back(err instanceof FacebookError ? err.message : 'YouTube যুক্ত করা যায়নি');
    }
  });

  // ── Website chat box ────────────────────────────────────────────────────
  // Used from the business's own website. Only the sites listed on the channels page may call it.
  const siteOrigins = () => settings.get('siteOrigins').split(' ').filter(Boolean);
  const hits = new Map<string, number[]>();
  const limit = (key: string, max: number, ms: number) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => t > now - ms);
    if (recent.length >= max) throw new HttpError(429, 'একটু বেশি দ্রুত লিখছেন, কিছুক্ষণ পরে আবার চেষ্টা করুন');
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => t < now - 3600_000)) hits.delete(k);
  };
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/site/')) return;
    const origin = req.headers.origin;
    if (!origin || origin === `${req.protocol}://${req.host}`) return;
    if (!siteOrigins().includes(origin)) throw new HttpError(403, 'এই ওয়েবসাইট থেকে চ্যাট চালু করা নেই');
    reply.header('access-control-allow-origin', origin).header('vary', 'Origin')
      .header('access-control-allow-headers', 'content-type, x-app, x-site-token').header('access-control-allow-methods', 'GET, POST')
      .header('access-control-max-age', '600').header('cross-origin-resource-policy', 'cross-origin');
  });
  app.options('/api/site/*', { config: { access: 'public' } }, async (_req, reply) => reply.code(204).send());
  const visitor = (req: FastifyRequest) => {
    const token = req.headers['x-site-token'];
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(401, 'চ্যাট আবার শুরু করুন');
    return sha256(token);
  };
  const siteOpen = () => { if (settings.get('siteOn') !== 'on') throw new HttpError(403, 'চ্যাট এখন বন্ধ আছে'); };
  app.get('/api/site/config', { config: { access: 'public' } }, async () => ({
    on: settings.get('siteOn') === 'on', name: settings.get('businessName'), color: settings.get('color'), greeting: settings.get('siteGreeting') || defaultGreeting(),
  }));
  app.post('/api/site/start', { config: { access: 'public' } }, async (req) => {
    siteOpen();
    limit(`start:${req.ip}`, 10, 3600_000);
    return { token: randomToken() };
  });
  app.get('/api/site/messages', { config: { access: 'public' } }, async (req) => {
    const { after } = parse(z.object({ after: z.coerce.number().int().min(0).default(0) }), req.query);
    return chat.siteMessages(visitor(req), after);
  });
  app.post('/api/site/messages', { config: { access: 'public' } }, async (req) => {
    siteOpen();
    const customerId = visitor(req);
    const body = parse(z.object({ text: text(2000).min(1, 'কিছু লিখুন'), name: text(80).default(''), phone: text(20).default(''), page: z.string().max(300).default('') }), req.body);
    limit(`msg:${req.ip}`, 30, 10 * 60_000);
    limit(`msg:${customerId}`, 20, 10 * 60_000);
    let page = '';
    try { const u = new URL(body.page); if (['http:', 'https:'].includes(u.protocol)) page = `পেজ: ${u.host}${u.pathname}`.slice(0, 200); } catch { /* no page */ }
    const before = chat.siteMessages(customerId).at(-1) as { id: number } | undefined;
    chat.receive([{
      channel: 'website', mid: `web:${randomToken()}`, customerId, at: Date.now(), from: 'customer', kind: 'text', text: body.text, mediaUrl: null,
      name: body.name, contact: body.phone.replace(/[^\d+]/g, ''), origin: page,
    }]);
    return chat.siteMessages(customerId, before?.id ?? 0);
  });
  // The script and a page to try it. Other sites may load the script.
  app.get('/widget.js', async (_req, reply) => reply.header('content-type', 'text/javascript; charset=utf-8')
    .header('cache-control', 'public, max-age=300').header('cross-origin-resource-policy', 'cross-origin').send(WIDGET_JS));
  app.get('/widget-test', async (_req, reply) => reply.header('content-type', 'text/html; charset=utf-8').send(WIDGET_TEST_HTML));

  // ── Telegram notifications ──────────────────────────────────────────────
  const telegramCall = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof TelegramError) throw new HttpError(400, err.message);
      throw err;
    }
  };
  const notifications = () => {
    const [at, message] = settings.get('telegramError').split('|');
    return {
      token: settings.hasSecret('telegramToken'), bot: settings.get('telegramBot'),
      chatId: settings.get('telegramChatId'), chatTitle: settings.get('telegramChatTitle'),
      error: message ? { at: Number(at), message } : null,
      ...Object.fromEntries(Object.values(NOTIFY_KEYS).map((k) => [k, settings.get(k) !== 'off'])),
    };
  };
  app.get('/api/settings/notifications', { config: { access: MANAGERS } }, async () => notifications());
  app.put('/api/settings/notifications', { config: { access: MANAGERS } }, async (req) => {
    const on = z.boolean('তথ্য ঠিকভাবে আসেনি');
    const body = parse(z.object({
      // A bot token looks like 123456:ABC-def.
      telegramToken: z.string().trim().regex(/^(\d{5,15}:[A-Za-z0-9_-]{20,100})?$/, 'টোকেনটা ঠিক মনে হচ্ছে না, BotFather যেটা দিয়েছে পুরোটা কপি করুন').optional(),
      notifyHuman: on, notifyComplaint: on, notifyReply: on,
    }), req.body);
    const bot = body.telegramToken ? await telegramCall(() => telegram.botName(body.telegramToken!)) : '';
    transaction(db, () => {
      if (body.telegramToken !== undefined) {
        settings.setSecret('telegramToken', body.telegramToken);
        settings.set('telegramBot', bot);
        // A new bot is not in the old group.
        settings.set('telegramChatId', '');
        settings.set('telegramChatTitle', '');
      }
      for (const key of Object.values(NOTIFY_KEYS)) settings.set(key, body[key] ? 'on' : 'off');
      settings.set('telegramError', '');
      audit(req.user, 'নোটিফিকেশন বদলেছেন', body.telegramToken === undefined ? '' : body.telegramToken ? 'নতুন বট' : 'বট মুছেছেন');
    });
    return notifications();
  });
  app.post('/api/settings/notifications/find', { config: { access: MANAGERS } }, async () => telegramCall(() => telegram.findChats()));
  app.post('/api/settings/notifications/chat', { config: { access: MANAGERS } }, async (req) => {
    const body = parse(z.object({
      id: z.string().regex(/^-?\d{1,20}$/, 'গ্রুপ ঠিক নেই'), title: text(200),
      // Where the team opens the app; the link in each message points there.
      appUrl: z.string().trim().max(200).regex(/^https?:\/\/[^\s/?#]+$/, 'ঠিকানা ঠিক নেই'),
    }), req.body);
    await telegramCall(() => telegram.send({ kind: 'test' }, body.id));
    transaction(db, () => {
      settings.set('telegramChatId', body.id);
      settings.set('telegramChatTitle', body.title);
      settings.set('appUrl', body.appUrl);
      settings.set('telegramError', '');
      audit(req.user, 'নোটিফিকেশনের গ্রুপ বেছেছেন', body.title);
    });
    return notifications();
  });
  app.post('/api/settings/notifications/test', { config: { access: MANAGERS } }, async () => {
    await telegramCall(() => telegram.send({ kind: 'test' }));
    settings.set('telegramError', '');
    return { ok: true };
  });

  // ── AI and chats ────────────────────────────────────────────────────────
  const knowledgeReady = () => !!settings.get('services') && !!settings.get('faq') && !!settings.get('never');

  app.put('/api/auto-reply', { config: { access: MANAGERS } }, async (req) => {
    const { on } = parse(z.object({ on: z.boolean('তথ্য ঠিকভাবে আসেনি') }), req.body);
    if (on) {
      if (!knowledgeReady()) throw new HttpError(400, 'আগে "AI-এর তথ্য" পেজে সার্ভিস, প্রশ্ন-উত্তর আর AI কী বলবে না লিখুন');
      if (settings.get('aiModel') === DEMO_MODEL) throw new HttpError(400, 'ডেমো মোডে আসল কাস্টমারকে উত্তর দেওয়া যায় না। সংযোগ পেজে আসল AI বেছে নিন');
      if (!settings.hasSecret('aiKey')) throw new HttpError(400, 'আগে AI-এর key দিন');
      if (!settings.get('pageName')) throw new HttpError(400, 'আগে Facebook Page যুক্ত করুন');
    }
    settings.set('autoReply', on ? 'on' : 'off');
    audit(req.user, on ? 'অটো-রিপ্লাই চালু করেছেন' : 'অটো-রিপ্লাই বন্ধ করেছেন');
    return { ok: true };
  });

  app.get('/api/test-chat', { config: { access: MANAGERS } }, async (req) => chat.testMessages(req.user!.id));
  app.post('/api/test-chat', { config: { access: MANAGERS } }, async (req) => {
    const body = parse(z.object({ text: text(2000).min(1, 'কিছু লিখুন') }), req.body);
    try {
      await chat.test(req.user!.id, body.text);
    } catch (err) {
      if (err instanceof AiError) throw new HttpError(400, err.message);
      throw err;
    }
    return chat.testMessages(req.user!.id);
  });
  app.delete('/api/test-chat', { config: { access: MANAGERS } }, async (req) => {
    chat.clearTest(req.user!.id);
    return { ok: true };
  });

  // Sample chats, only on one's own computer.
  app.post('/api/demo-chats', { config: { access: MANAGERS } }, async (req) => {
    if (options.production) throw new HttpError(400, 'ডেমো চ্যাট শুধু নিজের কম্পিউটারে যোগ করা যায়');
    const n = await chat.addDemo();
    audit(req.user, 'ডেমো চ্যাট যোগ করেছেন');
    return { n };
  });
  app.delete('/api/demo-chats', { config: { access: MANAGERS } }, async (req) => {
    const n = chat.removeDemo();
    if (n) audit(req.user, 'ডেমো চ্যাট মুছেছেন');
    return { n };
  });

  // The inbox is for everyone on the team.
  const TEAM = ['superadmin', 'admin', 'employee'] as const;
  const seesCost = (req: FastifyRequest) => (MANAGERS as readonly string[]).includes(req.user!.role);
  app.get('/api/attention', { config: { access: TEAM } }, async () => chat.attention());
  app.get('/api/chats', { config: { access: TEAM } }, async (req) => {
    const { filter, q, channel } = parse(z.object({ filter: z.enum(['all', 'unread', 'human', 'complaint', 'paused']).default('all'), q: text(100).default(''), channel: z.enum(CHANNELS).optional() }), req.query);
    return chat.list(filter, q, channel);
  });
  const chatId = (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
    if (!chat.exists(id)) throw new HttpError(404, 'চ্যাট পাওয়া যায়নি');
    return id;
  };
  app.get('/api/chats/:id', { config: { access: TEAM } }, async (req) => {
    const id = chatId(req);
    return { ...chat.one(id), ...(seesCost(req) ? { costTaka: chat.costTaka(id) } : {}) };
  });
  app.get('/api/chats/:id/messages', { config: { access: TEAM } }, async (req) => chat.messages(chatId(req), seesCost(req)));
  app.post('/api/chats/:id/read', { config: { access: TEAM } }, async (req) => {
    chat.markRead(chatId(req));
    return { ok: true };
  });
  app.post('/api/chats/:id/reply', { config: { access: TEAM } }, async (req) => {
    const id = chatId(req);
    const body = parse(z.object({ text: text(5000).min(1, 'কিছু লিখুন') }), req.body);
    try {
      await chat.reply(id, body.text, req.user!.name);
    } catch (err) {
      if (err instanceof ReplyError) throw new HttpError(400, err.message);
      throw err;
    }
    return chat.messages(id, seesCost(req));
  });
  app.post('/api/chats/:id/action', { config: { access: TEAM } }, async (req) => {
    const id = chatId(req);
    const { action } = parse(z.object({ action: z.enum(['pause', 'resume', 'handled', 'resolve'], 'তথ্য ঠিকভাবে আসেনি') }), req.body);
    if (action === 'handled') chat.markHandled(id);
    else if (action === 'resolve') chat.resolveComplaint(id, req.user!.id);
    else chat.setPaused(id, action === 'pause');
    const label = { pause: 'চ্যাটে AI থামিয়েছেন', resume: 'চ্যাটে AI চালু করেছেন', handled: 'চ্যাট দেখেছেন', resolve: 'অভিযোগ সমাধান করেছেন' }[action];
    audit(req.user, label, `চ্যাট #${id}`);
    return { ok: true };
  });
  // ── Lead sheet ──────────────────────────────────────────────────────────
  const leadStatus = z.enum(LEAD_STATUSES, 'অবস্থা ঠিক নেই');
  const leadFields = { name: text(100), phone: text(30), need: text(500), budget: text(100), staff: text(200), note: text(2000) };
  const leadId = (req: FastifyRequest) => {
    const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
    if (!chat.leads.exists(id)) throw new HttpError(404, 'লিড পাওয়া যায়নি');
    return id;
  };
  const leadQuery = z.object({ status: z.enum(['all', ...LEAD_STATUSES]).default('all'), q: text(100).default(''), channel: z.enum(LEAD_CHANNELS).optional() });
  app.get('/api/leads', { config: { access: TEAM } }, async (req) => {
    const { status, q, channel } = parse(leadQuery, req.query);
    return { leads: chat.leads.list(status, q, channel), counts: chat.leads.counts() };
  });
  app.post('/api/leads', { config: { access: TEAM } }, async (req) => {
    const body = parse(z.object({ chatId: z.number().int().optional(), ...Object.fromEntries(Object.entries(leadFields).map(([k, v]) => [k, v.default('')])) as { [K in keyof typeof leadFields]: z.ZodDefault<typeof leadFields[K]> } }), req.body);
    let id: number;
    if (body.chatId !== undefined) {
      if (!chat.exists(body.chatId)) throw new HttpError(404, 'চ্যাট পাওয়া যায়নি');
      id = transaction(db, () => chat.leads.fromChat(body.chatId!, {}, req.user!.name));
    } else {
      if (!body.name && !body.phone) throw new HttpError(400, 'নাম বা ফোন দিন');
      id = chat.leads.add(body, req.user!.name);
    }
    return { id };
  });
  app.patch('/api/leads/:id', { config: { access: TEAM } }, async (req) => {
    const id = leadId(req);
    const body = parse(z.object({ ...Object.fromEntries(Object.entries(leadFields).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof leadFields]: z.ZodOptional<typeof leadFields[K]> }, status: leadStatus.optional() }), req.body);
    chat.leads.update(id, body, req.user!.name);
    return { ok: true };
  });
  app.delete('/api/leads/:id', { config: { access: MANAGERS } }, async (req) => {
    const id = leadId(req);
    chat.leads.remove(id);
    audit(req.user, 'লিড মুছেছেন', `লিড #${id}`);
    return { ok: true };
  });
  // Phones and names leave the app here, so each download is written in the history.
  app.get('/api/leads.csv', { config: { access: TEAM } }, async (req, reply) => {
    const { status, q, channel } = parse(leadQuery, req.query);
    const rows = chat.leads.list(status, q, channel);
    audit(req.user, 'লিড শিট ডাউনলোড করেছেন', `${rows.length}টা লিড`);
    const day = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
    return reply.header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="leads-${day}.csv"`)
      .send(leadsCsv(rows));
  });

  // ── Report ──────────────────────────────────────────────────────────────
  // Managers see everything; an employee sees only their own work.
  app.get('/api/report', { config: { access: TEAM } }, async (req) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'তারিখ ঠিক নেই');
    const q = parse(z.object({ range: z.enum(['today', '7', '30', '90', 'custom']).default('30'), from: day.optional(), to: day.optional(), demo: z.enum(['0', '1']).default('0'), channel: z.enum(CHANNELS).optional() }), req.query);
    const today = dhakaDayStart(Date.now());
    let from: number, to: number;
    if (q.range === 'custom') {
      if (!q.from || !q.to) throw new HttpError(400, 'শুরু আর শেষের তারিখ দিন');
      from = dhakaDayStart(Date.parse(`${q.from}T12:00:00Z`));
      to = dhakaDayStart(Date.parse(`${q.to}T12:00:00Z`)) + 24 * 3600_000;
      if (to <= from) throw new HttpError(400, 'শেষের তারিখ শুরুর পরে হতে হবে');
      if (to - from > 366 * 24 * 3600_000) throw new HttpError(400, 'এক বছরের বেশি একসাথে দেখা যায় না');
    } else {
      to = today + 24 * 3600_000;
      from = q.range === 'today' ? today : to - Number(q.range) * 24 * 3600_000;
    }
    const manager = req.user!.role !== 'employee';
    const connected = CHANNELS.filter((c) => connectedName[c]());
    const report = buildReport(db, { from, to, withDemo: q.demo === '1', usdRate: Number(settings.get('usdRate')), channel: q.channel, connected, onlyStaff: manager ? undefined : req.user!.name });
    return manager ? { ...report, full: true, demoChats: chat.demoCount() } : { from, to, hourly: report.hourly, team: report.team, full: false, demoChats: 0 };
  });

  // Ready-made messages to send from the inbox.
  app.get('/api/templates', { config: { access: TEAM } }, async () => templatesOf(settings).map(({ name, text: body }) => ({ name, text: body })));

  // Facebook sends customer messages here. The signature is checked on the exact bytes received.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
    scope.get('/webhook/facebook', async (req, reply) => {
      const q = req.query as Record<string, string>;
      const ok = q['hub.mode'] === 'subscribe' && typeof q['hub.verify_token'] === 'string'
        && sha256(q['hub.verify_token']) === sha256(settings.get('verifyToken'));
      return ok ? reply.type('text/plain').send(String(q['hub.challenge'] ?? '')) : reply.code(403).send('');
    });
    scope.post('/webhook/facebook', async (req, reply) => {
      const raw = req.body as Buffer;
      const appSecret = settings.getSecret('metaAppSecret');
      if (!appSecret || !Buffer.isBuffer(raw) || !validSignature(raw, req.headers['x-hub-signature-256'], appSecret)) return reply.code(403).send('');
      let body: unknown;
      try { body = JSON.parse(raw.toString('utf8')); } catch { return reply.code(400).send(''); }
      // One address for Messenger, Instagram and WhatsApp, since they come from the same Meta app.
      chat.receive([
        ...readWebhook(body, settings.get('metaPageId'), settings.get('metaAppId'), settings.get('instagramId')),
        ...readWhatsApp(body, settings.get('whatsappName') ? settings.get('whatsappPhoneId') : ''),
      ]);
      return reply.send('EVENT_RECEIVED');
    });
  });

  app.get('/api/status', { config: { access: MANAGERS } }, async () => ({
    knowledge: knowledgeReady(),
    team: countUsers() > 1,
    ai: settings.hasSecret('aiKey'),
    demo: settings.get('aiModel') === DEMO_MODEL,
    demoAllowed: !options.production,
    demoChats: chat.demoCount(),
    facebook: !!settings.get('pageName'),
    autoReply: settings.get('autoReply') === 'on',
    pageName: settings.get('pageName'),
    channels: channelStatus(),
    ...(() => {
      const { n, cost } = db.prepare('SELECT count(*) n, coalesce(sum(cost_usd), 0) cost FROM ai_usage WHERE cost_usd > 0 AND at > ?')
        .get(Date.now() - 30 * 24 * 60 * 60 * 1000) as { n: number; cost: number };
      const taka = cost * Number(settings.get('usdRate'));
      return { aiCalls: n, costTaka: taka, averageTaka: n ? taka / n : 0 };
    })(),
  }));

  app.get('/api/audit', { config: { access: SUPER } }, async (req) => {
    const { before } = parse(z.object({ before: z.coerce.number().int().optional() }), req.query);
    return db.prepare('SELECT id, at, user_name userName, action, detail FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT 50')
      .all(before ?? Number.MAX_SAFE_INTEGER);
  });

  // ── Posts to Facebook, Instagram and YouTube ────────────────────────────
  const postCall = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof PostError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };
  const postId = (req: FastifyRequest) => parse(z.object({ id: z.coerce.number().int() }), req.params).id;
  // Files come as they are, not as JSON, and are written to disk while they arrive.
  await app.register(async (scope) => {
    scope.addContentTypeParser(/^(image|video)\//, (_req, payload, done) => done(null, payload));
    scope.post('/api/media', { config: { access: MANAGERS } }, async (req) => {
      const { name } = parse(z.object({ name: z.string().max(200).default('') }), req.query);
      const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (!req.body) throw new HttpError(415, 'ছবি বা ভিডিও দিন');
      return postCall(() => posts.saveMedia(req.body as Readable, mime, name));
    });
  });
  // Public, because Instagram fetches the file itself. The names are long random words, so they cannot be guessed.
  app.get('/media/:file', async (req, reply) => {
    const { file } = parse(z.object({ file: z.string().regex(/^[a-f0-9]{32}\.[a-z0-9]{3,4}$/, 'পাওয়া যায়নি') }), req.params);
    const found = posts.mediaFile(file);
    if (!found) return reply.code(404).send({ error: 'পাওয়া যায়নি' });
    return reply.header('content-type', found.mime).header('cache-control', 'public, max-age=86400')
      .header('cross-origin-resource-policy', 'cross-origin').send(createReadStream(found.path));
  });
  app.get('/api/posts', { config: { access: MANAGERS } }, async (req) => {
    const { filter } = parse(z.object({ filter: z.enum(['all', 'scheduled', 'done', 'failed']).default('all') }), req.query);
    return { accounts: posts.accounts(), summary: posts.summary(), posts: posts.list(filter) };
  });
  app.post('/api/posts', { config: { access: MANAGERS } }, async (req) => {
    const body = parse(z.object({
      text: text(5000).default(''),
      link: z.union([z.literal(''), z.string().trim().max(500).regex(/^https?:\/\/\S+$/, 'লিংক http দিয়ে শুরু হবে')]).default(''),
      title: text(100).default(''),
      mediaId: z.string().max(60).nullable().default(null),
      channels: z.array(z.enum(POST_CHANNELS, 'জায়গা ঠিক নেই')).max(3),
      publishAt: z.number().int().nullable().default(null),
      privacy: z.enum(['public', 'unlisted', 'private']).default('public'),
    }), req.body);
    const baseUrl = settings.get('appUrl') || `${req.protocol}://${req.host}`;
    const id = await postCall(() => posts.create({ ...body, userName: req.user!.name, baseUrl }));
    audit(req.user, body.publishAt && body.publishAt > Date.now() ? 'পোস্টের সময় ঠিক করেছেন' : 'পোস্ট দিয়েছেন', `পোস্ট #${id}: ${body.channels.join(', ')}`);
    return posts.one(id);
  });
  app.delete('/api/posts/:id', { config: { access: MANAGERS } }, async (req) => {
    const id = postId(req);
    await postCall(() => posts.remove(id));
    audit(req.user, 'পোস্ট মুছেছেন', `পোস্ট #${id}`);
    return { ok: true };
  });
  app.post('/api/posts/:id/retry', { config: { access: MANAGERS } }, async (req) => {
    const id = postId(req);
    await postCall(() => posts.retry(id));
    return posts.one(id);
  });
  app.post('/api/posts/:id/stats', { config: { access: MANAGERS } }, async (req) => postCall(() => posts.refresh(postId(req))));
  app.get('/api/posts/:id/comments', { config: { access: MANAGERS } }, async (req) => {
    const { channel } = parse(z.object({ channel: z.enum(POST_CHANNELS) }), req.query);
    return postCall(() => posts.comments(postId(req), channel));
  });

  // ── Web pages ───────────────────────────────────────────────────────────
  const hasWeb = !!options.webDir && existsSync(join(options.webDir, 'index.html'));
  if (hasWeb) await app.register(fastifyStatic, { root: options.webDir! });
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'পাওয়া যায়নি' });
  });

  return { app, db, settings, setupCode, pollYouTube, posts };
}
