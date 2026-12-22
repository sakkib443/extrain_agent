import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { buildApp } from '../server/app.ts';

const PAGE = '100', IG = '4001';
let dir: string;
let ctx: Awaited<ReturnType<typeof buildApp>>;
let session: string;
/** What went out, as "METHOD path" with what was sent. */
let calls: { method: string; url: string; body: any; form: Record<string, string> }[];
let refuse: (url: string) => object | null;

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const PNG = Buffer.from('\x89PNG\r\n\x1a\n12345678', 'latin1');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(20)]);

const fakeFetch = (async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  const form: Record<string, string> = {};
  let body: any = null;
  if (init?.body instanceof FormData) for (const [k, v] of init.body.entries()) form[k] = typeof v === 'string' ? v : `file:${(v as File).size}`;
  else if (typeof init?.body === 'string') body = init.body.startsWith('{') ? JSON.parse(init.body) : init.body;
  else if (init?.body instanceof Blob) body = `file:${init.body.size}`;
  calls.push({ method: init?.method ?? 'GET', url, body, form });
  const refused = refuse(url);
  if (refused) return Response.json(refused, { status: 400 });
  if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'g-access', expires_in: 3600 });
  if (url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) return new Response(null, { status: 200, headers: { location: 'https://upload.example/session-1' } });
  if (url === 'https://upload.example/session-1') return Response.json({ id: 'yt-video-1' });
  if (url.includes('youtube/v3/videos?part=statistics')) return Response.json({ items: [{ statistics: { viewCount: '120', likeCount: '9', commentCount: '2' } }] });
  if (url.includes('youtube/v3/commentThreads')) return Response.json({ items: [{ snippet: { topLevelComment: { snippet: { authorDisplayName: '@rahim', textOriginal: 'দারুণ', publishedAt: '2026-12-20T10:00:00Z' } } } }] });
  if (url.includes('fields=id,name')) return Response.json({ id: PAGE, name: 'Test Page' });
  if (url.includes('/subscribed_apps')) return Response.json({ success: true });
  if (url.includes('fields=instagram_business_account')) return Response.json({ instagram_business_account: { id: IG, username: 'test.shop' } });
  if (url.endsWith(`/${PAGE}/photos`)) return Response.json({ id: 'photo1', post_id: `${PAGE}_11` });
  if (url.endsWith(`/${PAGE}/feed`)) return Response.json({ id: `${PAGE}_12` });
  if (url.endsWith(`/${PAGE}/videos`)) return Response.json({ id: 'video13' });
  if (url.includes('fields=permalink_url')) return Response.json({ permalink_url: 'https://www.facebook.com/p/11' });
  if (url.endsWith(`/${IG}/media`)) return Response.json({ id: 'box1' });
  if (url.includes('box1?fields=status_code')) return Response.json({ status_code: 'FINISHED' });
  if (url.endsWith(`/${IG}/media_publish`)) return Response.json({ id: 'igmedia1' });
  if (url.includes('fields=permalink')) return Response.json({ permalink: 'https://www.instagram.com/p/abc/' });
  if (url.includes('/insights?metric=post_media_view') || url.includes('/insights?metric=views')) return Response.json({ data: [{ values: [{ value: 300 }] }] });
  if (url.includes('fields=like_count,comments_count')) return Response.json({ like_count: 40, comments_count: 5 });
  if (url.includes('fields=shares,reactions')) return Response.json({ shares: { count: 3 }, reactions: { summary: { total_count: 25 } }, comments: { summary: { total_count: 4 } } });
  if (url.includes('/comments?fields=from')) return Response.json({ data: [{ from: { name: 'করিম' }, message: 'দাম কত?', created_time: '2026-12-20T10:00:00+0000' }] });
  if (url.includes('/comments?fields=username')) return Response.json({ data: [{ username: 'nila', text: 'সুন্দর', timestamp: '2026-12-20T10:00:00+0000' }] });
  throw new Error(`unexpected call: ${url}`);
}) as typeof fetch;

async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: object) {
  const res = await ctx.app.inject({ method, url, payload: body, headers: { 'x-app': '1' }, cookies: { session } });
  return { status: res.statusCode, body: res.json() };
}
async function upload(file: Buffer, type: string, cookie = session) {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/media?name=photo.jpg', payload: file, headers: { 'x-app': '1', 'content-type': type }, cookies: { session: cookie } });
  return { status: res.statusCode, body: res.json() };
}
const post = (o: object) => call('POST', '/api/posts', { text: 'নতুন অফার', channels: ['facebook'], ...o });
const settle = () => ctx.posts.tick();
const sentTo = (part: string) => calls.filter((c) => c.method === 'POST' && c.url.includes(part));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'posts-'));
  calls = [];
  refuse = () => null;
  ctx = await buildApp({ dataDir: dir, fetch: fakeFetch, instagramWait: 5 });
  const r = await ctx.app.inject({
    method: 'POST', url: '/api/setup', headers: { 'x-app': '1' },
    payload: { code: ctx.setupCode, businessName: 'টেস্ট দোকান', name: 'Boss', username: 'boss', password: 'test-boss-password' },
  });
  session = r.cookies.find((c) => c.name === 'session')!.value;
  await call('PUT', '/api/settings/connections', { metaAppId: '200', metaPageId: PAGE, metaAppSecret: 'app-secret', metaPageToken: 'page-token' });
  assert.equal((await call('POST', '/api/settings/connections/facebook')).status, 200);
  assert.equal((await call('POST', '/api/settings/channels/instagram')).status, 200);
  ctx.settings.set('appUrl', 'https://agent.example.com');
  ctx.settings.setSecret('youtubeRefreshToken', 'g-refresh');
  ctx.settings.setSecret('youtubeClientSecret', 'g-secret');
  ctx.settings.set('youtubeClientId', 'g-id');
  ctx.settings.set('youtubeChannelTitle', 'টেস্ট চ্যানেল');
  calls = [];
});
afterEach(async () => {
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

test('a picture is kept only if it really is one, and can be fetched by its long name', async () => {
  assert.equal((await upload(Buffer.from('not a picture at all'), 'image/jpeg')).status, 400);
  assert.equal((await upload(JPEG, 'application/pdf')).status, 415);
  assert.equal((await upload(JPEG, 'image/jpeg', 'nobody')).status, 401);
  const up = await upload(JPEG, 'image/jpeg');
  assert.equal(up.status, 200);
  assert.match(up.body.id, /^[a-f0-9]{32}\.jpg$/);
  const file = await ctx.app.inject(`/media/${up.body.id}`);
  assert.deepEqual([file.statusCode, file.headers['content-type'], file.rawPayload.length], [200, 'image/jpeg', JPEG.length]);
  assert.equal((await ctx.app.inject('/media/../app.db')).statusCode, 404);
});

test('one post goes to the Facebook Page and Instagram, and its numbers and comments come back', async () => {
  const media = (await upload(JPEG, 'image/jpeg')).body;
  const created = await post({ mediaId: media.id, channels: ['facebook', 'instagram'] });
  assert.equal(created.status, 200);
  await settle();
  const photo = sentTo(`/${PAGE}/photos`)[0];
  assert.deepEqual([photo.form.caption, photo.form.source], ['নতুন অফার', `file:${JPEG.length}`]);
  assert.deepEqual(sentTo(`/${IG}/media`)[0].body, { image_url: `https://agent.example.com/media/${media.id}`, caption: 'নতুন অফার' });
  assert.equal(sentTo('media_publish')[0].body.creation_id, 'box1');

  const done = (await call('POST', `/api/posts/${created.body.id}/stats`)).body;
  assert.equal(done.status, 'done');
  const fb = done.targets.find((t: any) => t.channel === 'facebook');
  const ig = done.targets.find((t: any) => t.channel === 'instagram');
  assert.deepEqual([fb.url, fb.views, fb.likes, fb.comments, fb.shares], ['https://www.facebook.com/p/11', 300, 25, 4, 3]);
  assert.deepEqual([ig.url, ig.views, ig.likes, ig.comments], ['https://www.instagram.com/p/abc/', 300, 40, 5]);
  const list = (await call('GET', '/api/posts')).body;
  assert.deepEqual(list.accounts, { facebook: 'Test Page', instagram: '@test.shop', youtube: 'টেস্ট চ্যানেল' });
  assert.equal(list.summary.channels.find((c: any) => c.channel === 'instagram').likes, 40);
  assert.equal((await call('GET', `/api/posts/${created.body.id}/comments?channel=facebook`)).body[0].text, 'দাম কত?');
  assert.equal((await call('GET', `/api/posts/${created.body.id}/comments?channel=instagram`)).body[0].author, 'nila');
});

test('each place gets only what it can take', async () => {
  const png = (await upload(PNG, 'image/png')).body;
  assert.match((await post({ channels: ['instagram'] })).body.error, /ছবি বা ভিডিও লাগবেই/);
  assert.match((await post({ mediaId: png.id, channels: ['instagram'] })).body.error, /JPG/);
  assert.match((await post({ mediaId: png.id, channels: ['youtube'], title: 'x' })).body.error, /ভিডিও লাগবেই/);
  assert.match((await post({ channels: [] })).body.error, /অন্তত একটা/);
  assert.match((await post({ text: '', channels: ['facebook'] })).body.error, /কিছু লিখুন/);
  ctx.settings.set('instagramId', '');
  assert.match((await post({ mediaId: png.id, channels: ['instagram'] })).body.error, /যুক্ত করা নেই/);
  assert.equal(calls.length, 0);
});

test('a post set for later waits, can be cancelled, and goes out when its time comes', async () => {
  const later = Date.now() + 60 * 60_000;
  const a = (await post({ text: 'কাল অফার', publishAt: later })).body;
  const b = (await post({ text: 'বাতিল হবে', publishAt: later })).body;
  assert.equal(a.status, 'scheduled');
  await settle();
  assert.equal(sentTo('/feed').length, 0);
  assert.equal((await call('GET', '/api/posts?filter=scheduled')).body.posts.length, 2);
  assert.equal((await call('DELETE', `/api/posts/${b.id}`)).status, 200);
  ctx.db.prepare('UPDATE posts SET publish_at = ? WHERE id = ?').run(Date.now() - 1, a.id);
  await settle();
  assert.deepEqual(sentTo('/feed').map((c) => c.body.message), ['কাল অফার']);
  assert.equal((await call('GET', '/api/posts')).body.posts[0].status, 'done');
});

test('when one place refuses, the rest still go out, and the refused one can be tried again', async () => {
  const media = (await upload(JPEG, 'image/jpeg')).body;
  refuse = (url) => (url.endsWith(`/${IG}/media`) ? { error: { code: 10, message: 'no permission' } } : null);
  const p = (await post({ mediaId: media.id, channels: ['facebook', 'instagram'] })).body;
  await settle();
  let now = (await call('GET', '/api/posts')).body.posts[0];
  assert.equal(now.status, 'partial');
  assert.match(now.targets.find((t: any) => t.channel === 'instagram').error, /অনুমতি নেই/);
  refuse = () => null;
  assert.equal((await call('POST', `/api/posts/${p.id}/retry`)).status, 200);
  await settle();
  now = (await call('GET', '/api/posts')).body.posts[0];
  assert.equal(now.status, 'done');
  assert.equal(sentTo(`/${PAGE}/photos`).length, 1, 'Facebook is not posted twice');
});

test('a video goes to YouTube with its title, and to the Page as a video', async () => {
  const video = (await upload(MP4, 'video/mp4')).body;
  assert.equal(video.kind, 'video');
  const p = (await post({ text: 'ভিডিওর বিবরণ', title: 'ই-কমার্স সাইট', mediaId: video.id, channels: ['youtube', 'facebook'], privacy: 'unlisted' })).body;
  await settle();
  const start = sentTo('upload/youtube/v3/videos')[0];
  assert.deepEqual([start.body.snippet.title, start.body.status.privacyStatus], ['ই-কমার্স সাইট', 'unlisted']);
  assert.equal(calls.find((c) => c.url === 'https://upload.example/session-1')!.body, `file:${MP4.length}`);
  assert.equal(sentTo(`/${PAGE}/videos`)[0].form.description, 'ভিডিওর বিবরণ');
  const done = (await call('POST', `/api/posts/${p.id}/stats`)).body;
  const yt = done.targets.find((t: any) => t.channel === 'youtube');
  assert.deepEqual([yt.url, yt.views, yt.likes, yt.comments], ['https://www.youtube.com/watch?v=yt-video-1', 120, 9, 2]);
  assert.equal((await call('GET', `/api/posts/${p.id}/comments?channel=youtube`)).body[0].text, 'দারুণ');
});

test('team members without manager rights cannot post', async () => {
  await call('POST', '/api/users', { name: 'রহিম', username: 'rahim', role: 'employee', password: 'temporary-pass-1' });
  ctx.db.prepare(`UPDATE users SET must_change_password = 0 WHERE username = 'rahim'`).run();
  const login = await ctx.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-app': '1' }, payload: { username: 'rahim', password: 'temporary-pass-1' } });
  session = login.cookies.find((k) => k.name === 'session')!.value;
  assert.equal((await call('GET', '/api/posts')).status, 403);
  assert.equal((await post({})).status, 403);
  assert.equal((await upload(JPEG, 'image/jpeg')).status, 403);
});
