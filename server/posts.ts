import { createWriteStream, existsSync, mkdirSync, openAsBlob, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { transaction, type Db } from './db.ts';
import type { YouTube } from './channels.ts';
import type { Settings } from './settings.ts';

export const POST_CHANNELS = ['facebook', 'instagram', 'youtube'] as const;
export type PostChannel = (typeof POST_CHANNELS)[number];

const GRAPH = 'graph.facebook.com/v27.0';
const MB = 1024 * 1024;
export const MAX_UPLOAD = 300 * MB;
/** Kept this long after the last post that uses it went out; Instagram and YouTube fetch it before that. */
const KEEP_MEDIA = 3 * 24 * 60 * 60 * 1000;
const STATS_AGE = 15 * 60 * 1000;
const MIMES: Record<string, { kind: 'image' | 'video'; ext: string }> = {
  'image/jpeg': { kind: 'image', ext: 'jpg' }, 'image/png': { kind: 'image', ext: 'png' }, 'image/gif': { kind: 'image', ext: 'gif' }, 'image/webp': { kind: 'image', ext: 'webp' },
  'video/mp4': { kind: 'video', ext: 'mp4' }, 'video/quicktime': { kind: 'video', ext: 'mov' },
};

/** `status` is the HTTP status to answer with. The message is shown to the team. */
export class PostError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface MediaRow { id: string; kind: 'image' | 'video'; mime: string; size: number; name: string; removed: number }
interface PostRow {
  id: number; created_at: number; user_name: string; text: string; link: string; title: string;
  media_id: string | null; privacy: string; publish_at: number; status: string; base_url: string;
}
interface TargetRow {
  post_id: number; channel: PostChannel; status: string; remote_id: string; url: string; error: string; published_at: number | null;
  views: number | null; likes: number | null; comments: number | null; shares: number | null; stats_at: number | null;
}
export interface NewPost {
  text: string; link: string; title: string; mediaId: string | null; channels: PostChannel[];
  publishAt: number | null; privacy: 'public' | 'unlisted' | 'private'; userName: string; baseUrl: string;
}
export interface PostComment { author: string; text: string; at: number }

/** The first bytes of each kind of file, so a file cannot pretend to be a picture. */
function looksLike(mime: string, head: Buffer): boolean {
  const ascii = head.toString('latin1');
  if (mime === 'image/jpeg') return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (mime === 'image/png') return ascii.startsWith('\x89PNG');
  if (mime === 'image/gif') return ascii.startsWith('GIF8');
  if (mime === 'image/webp') return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
  return ascii.slice(4, 8) === 'ftyp';
}

const num = (v: unknown): number | null => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One post can go to the Facebook Page, its Instagram account and the YouTube channel at once,
 * now or at a set time. What came of it, and the views, likes and comments, are kept per channel.
 */
export class Posts {
  private db: Db;
  private settings: Settings;
  private youtube: YouTube;
  private fetchFn: typeof fetch;
  private dir: string;
  private timer: NodeJS.Timeout;
  private running: Promise<void> | null = null;
  private closed = false;
  /** Instagram needs time to take in a video; tests make this short. */
  private igWait: number;

  constructor(db: Db, settings: Settings, youtube: YouTube, fetchFn: typeof fetch, dataDir: string, igWait = 10_000) {
    this.db = db;
    this.settings = settings;
    this.youtube = youtube;
    this.fetchFn = fetchFn;
    this.igWait = igWait;
    this.dir = join(dataDir, 'media');
    mkdirSync(this.dir, { recursive: true });
    // Posts left half done when the server stopped are tried again.
    db.prepare(`UPDATE posts SET status = 'scheduled' WHERE status = 'publishing'`).run();
    db.prepare(`UPDATE post_targets SET status = 'waiting' WHERE status = 'working'`).run();
    this.timer = setInterval(() => void this.tick(), 30_000);
    this.timer.unref();
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await this.running?.catch(() => {});
  }

  /** Which accounts can be posted to: their names, or empty. */
  accounts(): Record<PostChannel, string> {
    const page = this.settings.hasSecret('metaPageToken') ? this.settings.get('pageName') : '';
    return {
      facebook: page,
      instagram: page && this.settings.get('instagramId') ? `@${this.settings.get('instagramName')}` : '',
      youtube: this.settings.hasSecret('youtubeRefreshToken') ? this.settings.get('youtubeChannelTitle') : '',
    };
  }

  // ── Files ─────────────────────────────────────────────────────────────
  async saveMedia(body: Readable, mime: string, name: string): Promise<{ id: string; kind: string; mime: string; size: number; name: string }> {
    const type = MIMES[mime];
    if (!type) throw new PostError('শুধু JPG, PNG, GIF, WEBP ছবি আর MP4, MOV ভিডিও দেওয়া যাবে', 415);
    const id = `${randomBytes(16).toString('hex')}.${type.ext}`;
    const file = join(this.dir, id);
    const part = `${file}.part`;
    let size = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        done(size > MAX_UPLOAD ? new PostError('ফাইল ৩০০ MB-এর বেশি বড়', 413) : null, chunk);
      },
    });
    try {
      await pipeline(body, counter, createWriteStream(part));
      if (!size) throw new PostError('ফাইলটা খালি');
      const handle = await open(part, 'r');
      const head = Buffer.alloc(12);
      await handle.read(head, 0, 12, 0);
      await handle.close();
      if (!looksLike(mime, head)) throw new PostError('ফাইলটা যে ধরনের বলছে, ভেতরে তেমন নয়');
      renameSync(part, file);
    } catch (err) {
      rmSync(part, { force: true });
      if (err instanceof PostError) throw err;
      throw new PostError('ফাইল আপলোড শেষ হয়নি, আবার চেষ্টা করুন');
    }
    const clean = name.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 120) || id;
    this.db.prepare('INSERT INTO media (id, kind, mime, size, name, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, type.kind, mime, size, clean, Date.now());
    return { id, kind: type.kind, mime, size, name: clean };
  }

  /** For serving: only files that exist and were uploaded here. */
  mediaFile(id: string): { path: string; mime: string } | null {
    const row = this.db.prepare('SELECT * FROM media WHERE id = ? AND removed = 0').get(id) as MediaRow | undefined;
    const path = row && join(this.dir, row.id);
    return path && existsSync(path) ? { path, mime: row.mime } : null;
  }

  // ── New posts ─────────────────────────────────────────────────────────
  create(p: NewPost): number {
    const accounts = this.accounts();
    const channels = [...new Set(p.channels)];
    if (!channels.length) throw new PostError('কোথায় পোস্ট হবে, অন্তত একটা বেছে নিন');
    for (const c of channels) if (!accounts[c]) throw new PostError(`${LABEL[c]} যুক্ত করা নেই। আগে Channels পেজ থেকে যুক্ত করুন`);
    const media = p.mediaId ? this.db.prepare('SELECT * FROM media WHERE id = ? AND removed = 0').get(p.mediaId) as MediaRow | undefined : undefined;
    if (p.mediaId && !media) throw new PostError('ছবি বা ভিডিওটা পাওয়া যায়নি, আবার দিন');
    if (channels.includes('facebook')) {
      if (!p.text && !p.link && !media) throw new PostError('Facebook-এ কিছু লিখুন, লিংক বা ছবি-ভিডিও দিন');
      if (media?.kind === 'image' && media.size > 10 * MB) throw new PostError('Facebook-এ ১০ MB-এর বড় ছবি দেওয়া যায় না');
    }
    if (channels.includes('instagram')) {
      if (!media) throw new PostError('Instagram-এ ছবি বা ভিডিও লাগবেই');
      if (media.kind === 'image' && media.mime !== 'image/jpeg') throw new PostError('Instagram শুধু JPG ছবি নেয়। ছবিটা JPG করে দিন');
      if (media.kind === 'image' && media.size > 8 * MB) throw new PostError('Instagram-এ ৮ MB-এর বড় ছবি দেওয়া যায় না');
      if (p.text.length > 2200) throw new PostError('Instagram-এ লেখা ২২০০ অক্ষরের বেশি হতে পারে না');
      if (!/^https:\/\//.test(p.baseUrl)) throw new PostError('Instagram ছবি নিজে এসে নেয়, তাই সিস্টেম https ঠিকানায় চালু থাকতে হবে');
    }
    if (channels.includes('youtube')) {
      if (media?.kind !== 'video') throw new PostError('YouTube-এ ভিডিও লাগবেই');
      if (!p.title) throw new PostError('YouTube ভিডিওর শিরোনাম দিন');
    }
    const now = Date.now();
    const at = p.publishAt ?? now;
    if (at > now + 60 * 24 * 60 * 60 * 1000) throw new PostError('৬০ দিনের বেশি পরে সময় দেওয়া যায় না');
    const id = transaction(this.db, () => {
      const { lastInsertRowid } = this.db.prepare(
        `INSERT INTO posts (created_at, user_name, text, link, title, media_id, privacy, publish_at, status, base_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
      ).run(now, p.userName, p.text, p.link, p.title, media?.id ?? null, p.privacy, Math.max(at, now), p.baseUrl);
      for (const c of channels) this.db.prepare('INSERT INTO post_targets (post_id, channel) VALUES (?, ?)').run(lastInsertRowid, c);
      return Number(lastInsertRowid);
    });
    if (at <= now) void this.tick();
    return id;
  }

  /** A post that has not gone out is cancelled; one that has is only taken off this list. */
  remove(id: number): void {
    const post = this.post(id);
    if (post.status === 'publishing') throw new PostError('পোস্ট হচ্ছে, শেষ হলে মুছুন');
    this.db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  }

  retry(id: number): void {
    const post = this.post(id);
    if (post.status === 'publishing') return;
    if (post.media_id && !this.mediaFile(post.media_id)) throw new PostError('ছবি বা ভিডিওটা আর সার্ভারে নেই, নতুন করে পোস্ট দিন');
    const { changes } = this.db.prepare(`UPDATE post_targets SET status = 'waiting', error = '' WHERE post_id = ? AND status = 'failed'`).run(id);
    if (!changes) throw new PostError('আবার চেষ্টা করার মতো কিছু নেই');
    this.db.prepare(`UPDATE posts SET status = 'scheduled', publish_at = ? WHERE id = ?`).run(Date.now(), id);
    void this.tick();
  }

  private post(id: number): PostRow {
    const post = this.db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as PostRow | undefined;
    if (!post) throw new PostError('পোস্টটা পাওয়া যায়নি', 404);
    return post;
  }

  // ── Lists ─────────────────────────────────────────────────────────────
  list(filter: 'all' | 'scheduled' | 'done' | 'failed') {
    const where = { all: '1', scheduled: `p.status IN ('scheduled', 'publishing')`, done: `p.status IN ('done', 'partial')`, failed: `p.status IN ('failed', 'partial')` }[filter];
    const posts = this.db.prepare(
      `SELECT p.*, m.kind media_kind, m.mime media_mime, m.removed media_removed FROM posts p LEFT JOIN media m ON m.id = p.media_id
       WHERE ${where} ORDER BY p.publish_at DESC, p.id DESC LIMIT 100`,
    ).all() as unknown as (PostRow & { media_kind: string | null; media_mime: string | null; media_removed: number | null })[];
    const targets = this.targetsOf(posts.map((p) => p.id));
    // Old numbers are brought up to date in the background; the page asks again later.
    void this.refreshStale(targets.filter((t) => t.status === 'done' && (t.stats_at ?? 0) < Date.now() - STATS_AGE).slice(0, 10));
    return posts.map((p) => ({
      id: p.id, createdAt: p.created_at, userName: p.user_name, text: p.text, link: p.link, title: p.title, privacy: p.privacy,
      publishAt: p.publish_at, status: p.status,
      media: p.media_id && !p.media_removed ? { url: `/media/${p.media_id}`, kind: p.media_kind } : null,
      targets: targets.filter((t) => t.post_id === p.id).map(publicTarget),
    }));
  }

  one(id: number) {
    const post = this.list('all').find((p) => p.id === id);
    if (!post) throw new PostError('পোস্টটা পাওয়া যায়নি', 404);
    return post;
  }

  /** Totals of the last 30 days, per channel. */
  summary() {
    const rows = this.db.prepare(
      `SELECT t.channel, count(*) posts, coalesce(sum(t.views), 0) views, coalesce(sum(t.likes), 0) likes,
              coalesce(sum(t.comments), 0) comments, coalesce(sum(t.shares), 0) shares
       FROM post_targets t JOIN posts p ON p.id = t.post_id
       WHERE t.status = 'done' AND t.published_at > ? GROUP BY t.channel`,
    ).all(Date.now() - 30 * 24 * 60 * 60 * 1000) as unknown as { channel: PostChannel; posts: number; views: number; likes: number; comments: number; shares: number }[];
    const waiting = (this.db.prepare(`SELECT count(*) n FROM posts WHERE status IN ('scheduled', 'publishing')`).get() as { n: number }).n;
    return { channels: rows, waiting };
  }

  private targetsOf(ids: number[]): TargetRow[] {
    if (!ids.length) return [];
    return this.db.prepare(`SELECT * FROM post_targets WHERE post_id IN (${ids.map(() => '?').join(',')})`).all(...ids) as unknown as TargetRow[];
  }

  // ── Publishing ────────────────────────────────────────────────────────
  /** Sends every post whose time has come, one after another. */
  tick(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      // Waits a moment first, so `running` is set before this can finish.
      await Promise.resolve();
      try {
        while (!this.closed) {
          const post = this.db.prepare(`SELECT * FROM posts WHERE status = 'scheduled' AND publish_at <= ? ORDER BY publish_at LIMIT 1`).get(Date.now()) as PostRow | undefined;
          if (!post) break;
          await this.publish(post);
        }
        this.cleanUp();
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async publish(post: PostRow): Promise<void> {
    this.db.prepare(`UPDATE posts SET status = 'publishing' WHERE id = ?`).run(post.id);
    const media = post.media_id ? this.db.prepare('SELECT * FROM media WHERE id = ?').get(post.media_id) as MediaRow | undefined : undefined;
    const file = media && !media.removed ? join(this.dir, media.id) : null;
    for (const t of this.targetsOf([post.id]).filter((x) => x.status === 'waiting')) {
      if (this.closed) return;
      this.db.prepare(`UPDATE post_targets SET status = 'working' WHERE post_id = ? AND channel = ?`).run(post.id, t.channel);
      try {
        if (media && (!file || !existsSync(file))) throw new PostError('ছবি বা ভিডিওটা আর সার্ভারে নেই');
        const done = t.channel === 'facebook' ? await this.toFacebook(post, media, file)
          : t.channel === 'instagram' ? await this.toInstagram(post, media!)
          : await this.toYouTube(post, media!, file!);
        this.db.prepare(`UPDATE post_targets SET status = 'done', remote_id = ?, url = ?, error = '', published_at = ? WHERE post_id = ? AND channel = ?`)
          .run(done.id, done.url, Date.now(), post.id, t.channel);
      } catch (err) {
        const message = err instanceof PostError ? err.message : `${LABEL[t.channel]}-এ পোস্ট করা যায়নি`;
        this.db.prepare(`UPDATE post_targets SET status = 'failed', error = ? WHERE post_id = ? AND channel = ?`).run(message, post.id, t.channel);
      }
    }
    const states = this.targetsOf([post.id]).map((t) => t.status);
    const status = states.every((s) => s === 'done') ? 'done' : states.some((s) => s === 'done') ? 'partial' : 'failed';
    this.db.prepare('UPDATE posts SET status = ? WHERE id = ?').run(status, post.id);
  }

  /** A call to Facebook's Graph API with the Page token; the message of a refusal is shown as it is. */
  private async graph(method: 'GET' | 'POST', path: string, body?: FormData | Record<string, string>, host = GRAPH): Promise<any> {
    const token = this.settings.getSecret('metaPageToken');
    if (!token) throw new PostError('Facebook Page-এর টোকেন নেই');
    let res: Response;
    let data: any;
    try {
      res = await this.fetchFn(`https://${host}/${path}`, {
        method, signal: AbortSignal.timeout(body instanceof FormData ? 30 * 60_000 : 30_000),
        headers: { authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
        body: body instanceof FormData ? body : body && JSON.stringify(body),
      });
      data = await res.json();
    } catch {
      throw new PostError('Facebook-এর সাথে যোগাযোগ কেটে গেছে');
    }
    if (res.ok && !data?.error) return data;
    const code = Number(data?.error?.code);
    if (code === 190) throw new PostError('Facebook Page-এর টোকেন কাজ করছে না, নতুন টোকেন লাগবে');
    if (code === 10 || code === 200 || (code >= 200 && code < 300)) throw new PostError('টোকেনে পোস্ট করার অনুমতি নেই। Meta App-এ pages_manage_posts আর instagram_content_publish অনুমতি দিয়ে নতুন টোকেন নিন');
    throw new PostError(`Meta নেয়নি: ${String(data?.error?.error_user_msg || data?.error?.message || res.status).slice(0, 200)}`);
  }

  private async toFacebook(post: PostRow, media: MediaRow | undefined, file: string | null): Promise<{ id: string; url: string }> {
    const page = this.settings.get('metaPageId');
    let id: string;
    if (media && file) {
      const form = new FormData();
      form.set('source', await openAsBlob(file, { type: media.mime }), media.name);
      if (media.kind === 'image') {
        if (post.text) form.set('caption', post.text);
        const data = await this.graph('POST', `${page}/photos`, form);
        id = String(data.post_id ?? data.id);
      } else {
        if (post.text) form.set('description', post.text);
        if (post.title) form.set('title', post.title);
        const data = await this.graph('POST', `${page}/videos`, form, 'graph-video.facebook.com/v27.0');
        id = String(data.id);
      }
    } else {
      const data = await this.graph('POST', `${page}/feed`, { ...(post.text ? { message: post.text } : {}), ...(post.link ? { link: post.link } : {}) });
      id = String(data.id);
    }
    const info = await this.graph('GET', `${id}?fields=permalink_url`).catch(() => null);
    return { id, url: String(info?.permalink_url ?? `https://www.facebook.com/${id}`) };
  }

  private async toInstagram(post: PostRow, media: MediaRow): Promise<{ id: string; url: string }> {
    const ig = this.settings.get('instagramId');
    const url = `${post.base_url}/media/${media.id}`;
    const caption = [post.text, post.link].filter(Boolean).join('\n\n');
    const box = await this.graph('POST', `${ig}/media`, media.kind === 'image'
      ? { image_url: url, caption }
      : { media_type: 'REELS', video_url: url, caption, share_to_feed: 'true' });
    // Meta fetches the file itself; a video takes a while.
    for (let i = 0; ; i++) {
      const state = String((await this.graph('GET', `${box.id}?fields=status_code`)).status_code ?? '');
      if (state === 'FINISHED') break;
      if (state === 'ERROR' || state === 'EXPIRED') throw new PostError('Instagram ফাইলটা নিতে পারেনি। ভিডিও MP4 আর ১৫ মিনিটের কম কি না দেখুন');
      if (i >= 30) throw new PostError('Instagram অনেকক্ষণেও ফাইলটা তৈরি করেনি, আবার চেষ্টা করুন');
      await wait(media.kind === 'image' ? Math.min(this.igWait, 2000) : this.igWait);
    }
    const done = await this.graph('POST', `${ig}/media_publish`, { creation_id: String(box.id) });
    const info = await this.graph('GET', `${done.id}?fields=permalink`).catch(() => null);
    return { id: String(done.id), url: String(info?.permalink ?? 'https://www.instagram.com/') };
  }

  /** YouTube's resumable upload: first the details, then the file to the address YouTube gives. */
  private async toYouTube(post: PostRow, media: MediaRow, file: string): Promise<{ id: string; url: string }> {
    const token = await this.youtube.accessToken().catch(() => { throw new PostError('YouTube-এর অনুমতি কাজ করছে না, আবার যুক্ত করুন'); });
    let res: Response;
    try {
      res = await this.fetchFn('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
        method: 'POST', signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8',
          'x-upload-content-length': String(media.size), 'x-upload-content-type': media.mime,
        },
        body: JSON.stringify({ snippet: { title: post.title.slice(0, 100), description: [post.text, post.link].filter(Boolean).join('\n\n').slice(0, 5000), categoryId: '22' }, status: { privacyStatus: post.privacy } }),
      });
    } catch {
      throw new PostError('YouTube-এর সাথে যোগাযোগ কেটে গেছে');
    }
    const place = res.headers.get('location');
    if (!res.ok || !place) {
      const data = await res.json().catch(() => null);
      const reason = String(data?.error?.errors?.[0]?.reason ?? res.status);
      throw new PostError(reason === 'quotaExceeded' || reason === 'uploadLimitExceeded' ? 'আজকের YouTube আপলোডের সীমা শেষ, কাল আবার চেষ্টা করুন' : `YouTube নেয়নি (${reason})`);
    }
    let data: any;
    try {
      const up = await this.fetchFn(place, {
        method: 'PUT', signal: AbortSignal.timeout(60 * 60_000),
        headers: { authorization: `Bearer ${token}`, 'content-type': media.mime },
        body: await openAsBlob(file, { type: media.mime }),
      });
      data = await up.json().catch(() => null);
      if (!up.ok || !data?.id) throw new Error();
    } catch {
      throw new PostError('YouTube-এ ভিডিও আপলোড শেষ হয়নি, আবার চেষ্টা করুন');
    }
    return { id: String(data.id), url: `https://www.youtube.com/watch?v=${data.id}` };
  }

  /** Files no longer needed are deleted so the disk does not fill up. */
  private cleanUp(): void {
    const old = Date.now() - KEEP_MEDIA;
    const rows = this.db.prepare(
      `SELECT m.id FROM media m WHERE m.removed = 0 AND m.created_at < ?
         AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.media_id = m.id AND (p.status IN ('scheduled', 'publishing') OR p.publish_at > ?))`,
    ).all(old, old) as { id: string }[];
    for (const { id } of rows) {
      rmSync(join(this.dir, id), { force: true });
      this.db.prepare('UPDATE media SET removed = 1 WHERE id = ?').run(id);
    }
  }

  // ── Numbers and comments ──────────────────────────────────────────────
  async refresh(id: number) {
    await this.refreshStale(this.targetsOf([this.post(id).id]).filter((t) => t.status === 'done'));
    return this.one(id);
  }

  private async refreshStale(targets: TargetRow[]): Promise<void> {
    await Promise.all(targets.map(async (t) => {
      const s = await this.statsOf(t).catch(() => null);
      if (!s) return;
      this.db.prepare('UPDATE post_targets SET views = ?, likes = ?, comments = ?, shares = ?, stats_at = ? WHERE post_id = ? AND channel = ?')
        .run(s.views, s.likes, s.comments, s.shares, Date.now(), t.post_id, t.channel);
    }));
  }

  /** Each figure is null when the platform does not give it, so nothing is shown instead of a wrong 0. */
  private async statsOf(t: TargetRow): Promise<{ views: number | null; likes: number | null; comments: number | null; shares: number | null }> {
    if (t.channel === 'youtube') {
      const token = await this.youtube.accessToken();
      const res = await this.fetchFn(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(t.remote_id)}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const s = (await res.json())?.items?.[0]?.statistics;
      if (!s) throw new Error('no stats');
      return { views: num(s.viewCount), likes: num(s.likeCount), comments: num(s.commentCount), shares: null };
    }
    const id = encodeURIComponent(t.remote_id);
    const metric = async (names: string[]) => {
      for (const name of names) {
        const v = await this.graph('GET', `${id}/insights?metric=${name}`).then((d) => num(d?.data?.[0]?.values?.[0]?.value ?? d?.data?.[0]?.total_value?.value), () => null);
        if (v !== null) return v;
      }
      return null;
    };
    if (t.channel === 'instagram') {
      const d = await this.graph('GET', `${id}?fields=like_count,comments_count`);
      return { views: await metric(['views', 'reach']), likes: num(d.like_count), comments: num(d.comments_count), shares: null };
    }
    const d = await this.graph('GET', `${id}?fields=shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)`)
      .catch(() => this.graph('GET', `${id}?fields=comments.summary(total_count).limit(0)`));
    return {
      views: await metric(['post_media_view', 'post_impressions_unique', 'total_video_views']),
      likes: num(d.reactions?.summary?.total_count), comments: num(d.comments?.summary?.total_count), shares: d.shares ? num(d.shares.count) : 0,
    };
  }

  async comments(id: number, channel: PostChannel): Promise<PostComment[]> {
    const t = this.targetsOf([this.post(id).id]).find((x) => x.channel === channel && x.status === 'done');
    if (!t) throw new PostError('এখানে এখনো পোস্ট হয়নি', 404);
    const rid = encodeURIComponent(t.remote_id);
    try {
      if (channel === 'youtube') {
        const token = await this.youtube.accessToken();
        const res = await this.fetchFn(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${rid}&order=time&maxResults=30&textFormat=plainText`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
        const data = await res.json();
        if (!res.ok) throw new Error();
        return (data.items ?? []).map((c: any) => c.snippet?.topLevelComment?.snippet).filter(Boolean)
          .map((s: any) => ({ author: String(s.authorDisplayName ?? ''), text: String(s.textOriginal ?? s.textDisplay ?? ''), at: Date.parse(s.publishedAt) || 0 }));
      }
      if (channel === 'instagram') {
        const data = await this.graph('GET', `${rid}/comments?fields=username,text,timestamp&limit=30`);
        return (data.data ?? []).map((c: any) => ({ author: String(c.username ?? ''), text: String(c.text ?? ''), at: Date.parse(c.timestamp) || 0 }));
      }
      const data = await this.graph('GET', `${rid}/comments?fields=from{name},message,created_time&order=reverse_chronological&limit=30`);
      return (data.data ?? []).map((c: any) => ({ author: String(c.from?.name ?? 'Facebook ব্যবহারকারী'), text: String(c.message ?? ''), at: Date.parse(c.created_time) || 0 }));
    } catch (err) {
      throw err instanceof PostError ? err : new PostError('কমেন্ট আনা যায়নি, একটু পরে আবার দেখুন', 502);
    }
  }
}

const LABEL: Record<PostChannel, string> = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube' };

const publicTarget = (t: TargetRow) => ({
  channel: t.channel, status: t.status, url: t.url, error: t.error, publishedAt: t.published_at,
  views: t.views, likes: t.likes, comments: t.comments, shares: t.shares, statsAt: t.stats_at,
});
