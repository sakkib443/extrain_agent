import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { buildApp } from '../server/app.ts';
import { unsupported } from '../server/ai.ts';
import { readWebhook, splitText } from '../server/facebook.ts';

const PAGE = '100', APP = '200', SECRET = 'app-secret', WAIT = 20;
let dir: string;
let ctx: Awaited<ReturnType<typeof buildApp>>;
let session: string;
/** What the fake AI and the fake Facebook do, and what was sent to them. */
let ai: (request: any) => any;
let sendResult: () => { status?: number; body: any } | 'broken';
let aiRequests: any[];
let sent: string[];
let telegram: { method: string; body: any }[];
/** Other channels: what went out, and the YouTube comments the fake returns. */
let sentWa: { to: string; text: string }[];
let sentYt: { parentId: string; text: string }[];
let ytThreads: () => any[];
const WA_PHONE = '3001', WABA = '3002', IG = '4001';

const answer = (o: object = {}) => ({
  choices: [{ message: { content: JSON.stringify({ media: [], needs_human: false, reason: '', complaint: false, complaint_summary: '', reply: 'ঠিক আছে', ...o }) } }],
  usage: { cost: 0.001 },
});

const fakeFetch = (async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  const body = init?.body && !String(init.body).startsWith('client_id=') ? JSON.parse(String(init.body)) : null;
  if (url.startsWith('https://openrouter.ai/')) {
    if (url.endsWith('/key')) return Response.json({ data: { limit_remaining: 5, expires_at: '2027-01-05T00:00:00Z' } });
    if (url.endsWith('/credits')) return Response.json({ data: { total_credits: 55, total_usage: 38 } });
    aiRequests.push(body);
    const out = await ai(body);
    return Response.json(out, { status: out.error?.code ?? 200 });
  }
  if (url.startsWith('https://api.telegram.org/')) {
    const method = url.split('/').at(-1)!;
    telegram.push({ method, body });
    if (!url.includes('/bot12345:abcdefghij')) return Response.json({ ok: false, description: 'Unauthorized' }, { status: 401 });
    if (method === 'getMe') return Response.json({ ok: true, result: { username: 'team_alert_bot' } });
    if (method === 'getUpdates') return Response.json({ ok: true, result: [{ my_chat_member: { chat: { id: -100777, title: 'টিম' }, new_chat_member: { status: 'member' } } }] });
    return Response.json({ ok: true, result: {} });
  }
  if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'g-access', expires_in: 3600, refresh_token: 'g-refresh' });
  if (url.startsWith('https://www.googleapis.com/youtube/v3/')) {
    if (url.includes('channels?part=snippet&mine=true')) return Response.json({ items: [{ id: 'UC-OWN', snippet: { title: 'টেস্ট চ্যানেল' } }] });
    if (url.includes('commentThreads?')) return Response.json({ items: ytThreads() });
    if (url.includes('videos?')) return Response.json({ items: [{ id: 'vid1', snippet: { title: 'ই-কমার্স সাইট কীভাবে বানাবেন' } }] });
    if (url.includes('comments?part=snippet')) { sentYt.push({ parentId: body.snippet.parentId, text: body.snippet.textOriginal }); return Response.json({ id: `reply-${sentYt.length}` }); }
  }
  if (url.includes(`/${WA_PHONE}/messages`)) { sentWa.push({ to: body.to, text: body.text.body }); return Response.json({ messages: [{ id: `wamid.${sentWa.length}` }] }); }
  if (url.includes(`/${WA_PHONE}?fields=`)) return Response.json({ display_phone_number: '+880 1700-000000', verified_name: 'টেস্ট দোকান' });
  if (url.includes('fields=instagram_business_account')) return Response.json({ instagram_business_account: { id: IG, username: 'test.shop' } });
  if (url.includes('fields=name,username')) return Response.json({ name: 'ইনস্টা কাস্টমার' });
  if (url.startsWith('https://cdn.fbsbx.com/')) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mp4' } });
  if (url.includes('/messages')) {
    if (body.sender_action) return Response.json({});
    const r = sendResult();
    if (r === 'broken') throw new Error('socket closed');
    if (!r.body.error) sent.push(body.message.text);
    return Response.json(r.body, { status: r.status ?? 200 });
  }
  if (url.includes('/subscribed_apps')) return Response.json({ success: true });
  if (url.includes('fields=id,name')) return Response.json({ id: PAGE, name: 'Test Page' });
  if (url.includes('fields=first_name')) return Response.json({});
  throw new Error(`unexpected call: ${url}`);
}) as typeof fetch;

const start = () => buildApp({ dataDir: dir, fetch: fakeFetch, replyWait: WAIT, retryAfter: [10, 10] });

async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: object) {
  const res = await ctx.app.inject({ method, url, payload: body, headers: { 'x-app': '1' }, cookies: { session } });
  return { status: res.statusCode, body: res.json() };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'chat-agent-'));
  aiRequests = [];
  sent = [];
  telegram = [];
  sentWa = [];
  sentYt = [];
  ytThreads = () => [];
  let n = 0;
  ai = () => answer();
  sendResult = () => ({ body: { message_id: `out-${++n}` } });
  ctx = await start();
  const r = await ctx.app.inject({
    method: 'POST', url: '/api/setup', headers: { 'x-app': '1' },
    payload: { code: ctx.setupCode, businessName: 'টেস্ট দোকান', name: 'Boss', username: 'boss', password: 'test-boss-password' },
  });
  session = r.cookies.find((c) => c.name === 'session')!.value;
  await call('PUT', '/api/settings/knowledge', { about: '', services: 'ওয়েবসাইট: ১৫,০০০ টাকা', faq: 'সময়: ৭ দিন', never: 'ডিসকাউন্ট', orderFields: 'নাম' });
  await call('PUT', '/api/settings/connections', { metaAppId: APP, metaPageId: PAGE, metaAppSecret: SECRET, metaPageToken: 'page-token', aiKey: 'ai-key' });
  assert.equal((await call('POST', '/api/settings/connections/facebook')).body.name, 'Test Page');
  assert.equal((await call('PUT', '/api/auto-reply', { on: true })).status, 200);
});
afterEach(async () => {
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

let counter = 0;
const event = (message: object, o: object = {}) => ({ sender: { id: 'cust' }, recipient: { id: PAGE }, timestamp: Date.now(), message: { mid: `in-${++counter}`, ...message }, ...o });
const echo = (message: object) => event({ is_echo: true, ...message }, { sender: { id: PAGE }, recipient: { id: 'cust' } });
async function webhook(events: object[], secret = SECRET) {
  const raw = JSON.stringify({ object: 'page', entry: [{ id: PAGE, messaging: events }] });
  const res = await ctx.app.inject({
    method: 'POST', url: '/webhook/facebook', payload: raw,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` },
  });
  return res.statusCode;
}
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const chats = async (filter = 'all') => (await call('GET', `/api/chats?filter=${filter}`)).body;

test('webhook address is confirmed only with the right token', async () => {
  const { verifyToken } = (await call('GET', '/api/settings/connections')).body;
  const get = (t: string) => ctx.app.inject(`/webhook/facebook?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=777`);
  const good = await get(verifyToken);
  assert.deepEqual([good.statusCode, good.body], [200, '777']);
  assert.equal((await get('wrong')).statusCode, 403);
});

test('a message with a wrong signature is refused and not saved', async () => {
  assert.equal(await webhook([event({ text: 'হাই' })], 'other-secret'), 403);
  assert.equal((await chats()).length, 0);
});

test('a customer gets one answer, with the AI notice only the first time', async () => {
  await webhook([event({ text: 'dam koto?' })]);
  await settle();
  assert.deepEqual(sent, ['আমি টেস্ট দোকান-এর AI সহকারী।\nঠিক আছে']);
  await webhook([event({ text: 'আর?' })]);
  await settle();
  assert.equal(sent[1], 'ঠিক আছে');
  assert.equal(aiRequests[0].provider.data_collection, 'deny');
  const status = (await call('GET', '/api/status')).body;
  assert.equal(status.aiCalls, 2);
  assert.ok(Math.abs(status.averageTaka - 0.122) < 1e-9);
});

test('a repeated delivery is answered once, and quick messages are answered together', async () => {
  const first = event({ text: 'ভাই' });
  await webhook([first]);
  await webhook([first]);
  await webhook([event({ text: 'দাম কত?' })]);
  await settle();
  await webhook([first]);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(aiRequests.length, 1);
});

test('a message that arrives while the AI is thinking is included in the answer', async () => {
  let calls = 0;
  ai = async () => { if (++calls === 1) { await webhook([event({ text: 'আরেকটা কথা' })]); } return answer({ reply: `উত্তর-${calls}` }); };
  await webhook([event({ text: 'প্রথম' })]);
  await settle(400);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /উত্তর-2/);
});

test('an invented price is not sent; the team is told', async () => {
  ai = () => answer({ reply: 'দাম ৯,০০০ টাকা' });
  await webhook([event({ text: 'দাম?' })]);
  await settle();
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].includes('৯,০০০'));
  const [chat] = await chats('human');
  assert.match(chat.reason, /9000/);
});

test('numbers are compared by value', () => {
  const info = ['ওয়েবসাইট ১৫,০০০ টাকা, ফোন 01712345678, ৭ দিন, https://example.com/a'];
  assert.deepEqual(unsupported('১৫ হাজার টাকা, ৭ দিন। ফোন ০১৭১২৩৪৫৬৭৮, https://example.com/a', info), []);
  assert.deepEqual(unsupported('15k', info), []);
  assert.deepEqual(unsupported('১,২৫,০০০ টাকা', ['125000']), []);
  assert.equal(unsupported('১৫% ছাড়', info).length, 1);
  assert.equal(unsupported('মাত্র ৫০ টাকা', info).length, 1);
  assert.equal(unsupported('৩ দিন', info).length, 1);
  assert.equal(unsupported('https://evil.example', info).length, 1);
  // The AI once wrote ৮,৫০০০ for ৮,৫০০.
  assert.equal(unsupported('৮,৫০০০ টাকার আশেপাশে', ['৮,৫০০ টাকা']).length, 1);
  assert.deepEqual(unsupported('৫,০০০ থেকে ৬,৫০০ টাকা', ['৫,০০০ থেকে ৬,৫০০ টাকা']), []);
  assert.equal(unsupported('01799999999', info).length, 1);
});

test('when a team member writes, the AI stops; its own echo does not stop it', async () => {
  await webhook([event({ text: 'হাই' })]);
  await settle();
  await webhook([echo({ mid: 'out-1', app_id: Number(APP), text: sent[0] })]);
  await webhook([event({ text: 'দাম?' })]);
  await settle();
  assert.equal(sent.length, 2);
  await webhook([echo({ app_id: 26390203743090, text: 'আমি দেখছি' })]);
  await webhook([event({ text: 'আচ্ছা' })]);
  await settle();
  assert.equal(sent.length, 2);
  assert.equal((await chats('human')).length, 1);
});

test('a team member who answers while the AI is thinking wins', async () => {
  ai = async () => { await webhook([echo({ app_id: 1, text: 'আমি বলছি' })]); return answer(); };
  await webhook([event({ text: 'দাম কত?' })]);
  await settle();
  assert.equal(sent.length, 0);
});

test('a complaint is listed, gets one answer, and stays with the team until solved', async () => {
  ai = () => answer({ reply: 'দুঃখিত', complaint: true, complaint_summary: 'ভাঙা পণ্য পেয়েছেন' });
  await webhook([event({ text: 'ভাঙা জিনিস দিয়েছেন' })]);
  await settle();
  await webhook([event({ text: 'কী হলো?' })]);
  await settle();
  assert.equal(sent.length, 1);
  const [chat] = await chats('complaint');
  assert.equal(chat.complaint, 'ভাঙা পণ্য পেয়েছেন');
  await call('POST', `/api/chats/${chat.id}/action`, { action: 'resolve' });
  assert.deepEqual((await call('GET', '/api/attention')).body, { human: 0, complaint: 0 });
  ai = () => answer();
  await webhook([event({ text: 'ধন্যবাদ, আরেকটা প্রশ্ন' })]);
  await settle();
  assert.equal(sent.length, 2);
});

test('a voice message reaches the AI as sound and its text is kept', async () => {
  ai = (r) => {
    const part = r.messages.at(-1).content;
    assert.equal(part[1].input_audio.format, 'm4a');
    assert.equal(part[1].input_audio.data, 'AQID');
    return answer({ media: [{ id: Number(/media id (\d+)/.exec(part[0].text)![1]), text: 'দাম কত জানতে চাই' }] });
  };
  await webhook([event({ attachments: [{ type: 'audio', payload: { url: 'https://cdn.fbsbx.com/v.mp4' } }] })]);
  await settle();
  assert.equal(sent.length, 1);
  const [chat] = await chats();
  assert.equal((await call('GET', `/api/chats/${chat.id}/messages`)).body[0].mediaText, 'দাম কত জানতে চাই');
});

test('files are fetched only from Facebook', async () => {
  await webhook([event({ attachments: [{ type: 'image', payload: { url: 'https://fbsbx.com.evil.example/x.jpg' } }] })]);
  await settle();
  assert.match(aiRequests[0].messages.at(-1).content, /not readable/);
});

test('a short AI failure is retried; no credit goes straight to the team', async () => {
  let calls = 0;
  ai = () => (++calls === 1 ? { error: { code: 503, message: 'x' } } : answer());
  await webhook([event({ text: 'দাম কত?' })]);
  await settle();
  assert.equal(sent.length, 1);
  calls = 0;
  ai = () => { calls++; return { error: { code: 402, message: 'x' } }; };
  await webhook([event({ text: 'কবে দিতে পারবেন?' })]);
  await settle();
  assert.equal(calls, 1);
  assert.match((await chats('human'))[0].reason, /রিচার্জ/);
});

test('a reply that may have arrived is never sent twice', async () => {
  let tries = 0;
  sendResult = () => { tries++; return 'broken'; };
  await webhook([event({ text: 'হাই' })]);
  await settle();
  assert.equal(tries, 1);
  const [chat] = await chats('human');
  assert.equal((await call('GET', `/api/chats/${chat.id}/messages`)).body.at(-1).status, 'unknown');
});

test('a clear "try later" from Facebook is retried, an expired token is not', async () => {
  let tries = 0;
  sendResult = () => (++tries === 1 ? { status: 400, body: { error: { code: 2 } } } : { body: { message_id: 'ok' } });
  await webhook([event({ text: 'হাই' })]);
  await settle();
  assert.equal(sent.length, 1);
  tries = 0;
  sendResult = () => { tries++; return { status: 400, body: { error: { code: 190 } } }; };
  await webhook([event({ text: 'হ্যালো' })]);
  await settle();
  assert.equal(tries, 1);
  assert.match((await chats('human'))[0].reason, /টোকেন/);
});

test('an unanswered message survives a restart', async () => {
  await webhook([event({ text: 'হাই' })]);
  await ctx.app.close();
  assert.equal(sent.length, 0);
  ctx = await start();
  await settle();
  assert.equal(sent.length, 1);
});

test('switched off, messages are kept but nobody is answered', async () => {
  await call('PUT', '/api/auto-reply', { on: false });
  await webhook([event({ text: 'হাই' })]);
  await settle();
  assert.equal(aiRequests.length, 0);
  assert.equal((await chats()).length, 1);
});

test('changing the Page switches the AI off until it is connected again', async () => {
  await call('PUT', '/api/settings/connections', { metaPageId: '999' });
  assert.equal((await call('GET', '/api/status')).body.autoReply, false);
  assert.equal((await call('PUT', '/api/auto-reply', { on: true })).status, 400);
});

test('the test chat answers without Facebook and stays out of the customer list', async () => {
  ai = () => answer({ reply: 'ওয়েবসাইট ১৫,০০০ টাকা' });
  const r = await call('POST', '/api/test-chat', { text: 'website er dam?' });
  assert.equal(r.body.at(-1).text, 'ওয়েবসাইট ১৫,০০০ টাকা');
  assert.equal(sent.length, 0);
  assert.equal((await chats()).length, 0);
  await call('DELETE', '/api/test-chat');
  assert.equal((await call('GET', '/api/test-chat')).body.length, 0);
});

test('demo mode answers from the business information, without any AI call', async () => {
  await call('PUT', '/api/settings/knowledge', {
    about: '', services: 'ওয়েবসাইট: ১৫,০০০ টাকা থেকে\nলোগো: ২,০০০ টাকা', never: 'ডিসকাউন্ট', orderFields: 'নাম',
    faq: 'প্রশ্ন: ওয়েবসাইট বানাতে কত দিন লাগে?\nউত্তর: সাধারণত ৭ দিন লাগে।\nপ্রশ্ন: ঢাকার বাইরে কাজ করেন?\nউত্তর: জি, সারা দেশে করি।',
  });
  assert.equal((await call('PUT', '/api/settings/connections', { aiModel: 'demo' })).status, 200);
  const ask = async (text: string) => (await call('POST', '/api/test-chat', { text })).body.at(-1);
  assert.equal((await ask('website banate koydin lage?')).text, 'সাধারণত ৭ দিন লাগে।');
  assert.equal((await ask('logo er dam koto?')).text, 'লোগো: ২,০০০ টাকা');
  assert.match((await ask('যা পেলাম পুরো খারাপ, টাকা ফেরত চাই')).note, /অভিযোগ/);
  assert.match((await ask('মোবাইল অ্যাপের হোস্টিং কোন দেশে?')).note, /খুঁজে পাওয়া যায়নি/);
  assert.equal(aiRequests.length, 0);
});

test('demo mode sends a long ready-made answer whole, and turns odd questions back to the business', async () => {
  await call('PUT', '/api/settings/knowledge', {
    about: '', services: 'ই-কমার্স ওয়েবসাইট: ৮,৫০০ টাকা', never: 'ডিসকাউন্ট', orderFields: 'নাম',
    faq: 'প্রশ্ন: ই-কমার্স ওয়েবসাইটের ডেমো দেখতে চাই\nউত্তর: আমাদের কাজ:\n\nhttps://shop.example.com/\nধন্যবাদ\n\nপ্রশ্ন: অফিস কোথায়?\nউত্তর: বাড্ডা।',
  });
  await call('PUT', '/api/settings/connections', { aiModel: 'demo' });
  const ask = async (text: string) => (await call('POST', '/api/test-chat', { text })).body.at(-1);
  assert.equal((await ask('ecommerce website er demo dekhte chai')).text, 'আমাদের কাজ:\n\nhttps://shop.example.com/\nধন্যবাদ');
  const odd = await ask('আজকে ক্রিকেট খেলায় কে জিতবে?');
  assert.match(odd.text, /সাহায্য/);
  assert.match((await ask('ki obostha mamu, kemon acho?')).text, /ভালো আছি/);
  // য় typed as one letter (U+09DF) is the same as য + ় in the information.
  const lead = await ask('আমার একটা ই-কমার্স ওয\u09dfেবসাইট লাগবে');
  assert.match(lead.note, /নতুন কাজে আগ্রহী/);
  assert.equal(odd.note, '');
});

test('a plain greeting is answered without the AI; anything more goes to the AI', async () => {
  await call('PUT', '/api/settings/knowledge', { about: '', services: 'ওয়েবসাইট', faq: 'x', never: 'x', orderFields: '', nudge: 'স্যার, আপনার কী ধরনের ওয়েবসাইট লাগবে?' });
  const ask = async (text: string) => (await call('POST', '/api/test-chat', { text })).body.at(-1).text;
  assert.equal(await ask('আসসালামু আলাইকুম স্যার'), 'ওয়ালাইকুম আসসালাম স্যার, কেমন আছেন? আপনার কী ধরনের ওয়েবসাইট লাগবে?');
  assert.match(await ask('কি অবস্থা মামু, কেমন আছো?'), /ভালো আছি/);
  assert.equal(aiRequests.length, 0);
  await ask('hi, website er dam koto?');
  assert.equal(aiRequests.length, 1);
  // Only the last ten messages go to the AI.
  for (let i = 0; i < 6; i++) await ask(`প্রশ্ন ${i}`);
  assert.ok(aiRequests.at(-1).messages.length <= 11);
});

test('a template the AI picks is sent word for word, and only templates that exist', async () => {
  const templates = [{ name: 'পেমেন্ট', when: 'টাকা পাঠাতে চাইলে', text: 'বিকাশ: 01700000000\nধন্যবাদ' }];
  assert.equal((await call('PUT', '/api/settings/knowledge', { about: '', services: 'ওয়েবসাইট', faq: 'x', never: 'x', orderFields: '', templates })).status, 200);
  assert.equal((await call('PUT', '/api/settings/knowledge', { about: '', services: 'x', faq: 'x', never: 'x', orderFields: '', templates: [...templates, ...templates] })).status, 400);
  ai = () => answer({ reply: 'জি স্যার, নিচে দিলাম।', templates: ['পেমেন্ট', 'নেই এমন'] });
  const r = await call('POST', '/api/test-chat', { text: 'taka kothay pathabo?' });
  assert.equal(r.body.at(-1).text, 'জি স্যার, নিচে দিলাম।\n\nবিকাশ: 01700000000\nধন্যবাদ');
  assert.match(JSON.stringify(aiRequests.at(-1).messages[0]), /পেমেন্ট: টাকা পাঠাতে চাইলে/);
  assert.doesNotMatch(JSON.stringify(aiRequests.at(-1).messages[0]), /01700000000/);
});

test('the team hears on Telegram once when a chat needs a person, and can choose what to hear', async () => {
  const TOKEN = '12345:abcdefghijklmnopqrstuvwxyz';
  const on = { notifyHuman: true, notifyComplaint: true, notifyReply: false };
  assert.equal((await call('PUT', '/api/settings/notifications', { telegramToken: 'bad', ...on })).status, 400);
  assert.equal((await call('PUT', '/api/settings/notifications', { telegramToken: '12345:wrongwrongwrongwrongwrong', ...on })).body.error, 'বটের টোকেন ঠিক নেই');
  const saved = await call('PUT', '/api/settings/notifications', { telegramToken: TOKEN, ...on });
  assert.equal(saved.body.bot, 'team_alert_bot');
  assert.doesNotMatch(JSON.stringify(saved.body), /abcdefghij/);
  const [group] = (await call('POST', '/api/settings/notifications/find')).body;
  assert.deepEqual(group, { id: '-100777', title: 'টিম' });
  assert.equal((await call('POST', '/api/settings/notifications/chat', { ...group, appUrl: 'https://agent.example.com' })).body.chatTitle, 'টিম');
  const sends = () => telegram.filter((t) => t.method === 'sendMessage').map((t) => t.body.text as string);
  assert.equal(sends().length, 1);

  // Nothing for an ordinary answer while "every reply" is off.
  await webhook([event({ text: 'দাম কত?' })]);
  await settle();
  assert.equal(sends().length, 1);

  ai = () => answer({ reply: 'টিম জানাবে', needs_human: true, reason: 'দাম কমাতে চান' });
  await webhook([event({ text: '<b>১০ হাজারে</b> হবে?' })]);
  await settle();
  assert.equal(sends().length, 2);
  assert.match(sends()[1], /মানুষ দরকার/);
  assert.match(sends()[1], /দাম কমাতে চান/);
  assert.match(sends()[1], /&lt;b&gt;১০ হাজারে/);
  assert.match(sends()[1], /https:\/\/agent\.example\.com\/admin\/chats/);
  // Already waiting for a person: no second message.
  await webhook([event({ text: 'কী হলো?' })]);
  await settle();
  assert.equal(sends().length, 2);

  await call('PUT', '/api/settings/notifications', { notifyHuman: true, notifyComplaint: true, notifyReply: true });
  ai = () => answer({ reply: 'দুঃখিত', complaint: true, complaint_summary: 'ভাঙা পণ্য' });
  await webhook([event({ text: 'ভাঙা জিনিস' }, { sender: { id: 'other' } })]);
  await settle();
  assert.equal(sends().length, 3);
  assert.match(sends()[2], /নতুন অভিযোগ/);

  ai = () => answer({ reply: 'জি, ৭ দিন' });
  await webhook([event({ text: 'কত দিন?' }, { sender: { id: 'third' } })]);
  await settle();
  assert.match(sends()[3], /AI উত্তর দিয়েছে[\s\S]*কত দিন\?[\s\S]*জি, ৭ দিন/);

  // The test page never notifies.
  await call('POST', '/api/test-chat', { text: 'কত দিন?' });
  assert.equal(sends().length, 4);
});

test('the team answers from the inbox: it reaches the customer, the AI steps back, and everyone can use it', async () => {
  await webhook([event({ text: 'ওয়েবসাইটের দাম কত?' })]);
  await settle();
  const [c] = await chats('unread');
  assert.ok(c.unread);
  assert.equal(c.lastSender, 'ai');
  assert.equal((await call('POST', `/api/chats/${c.id}/read`)).status, 200);
  assert.equal((await chats('unread')).length, 0);

  // An employee can answer too; the name shows who wrote.
  await call('POST', '/api/users', { name: 'রহিম', username: 'rahim', role: 'employee', password: 'temporary-pass-1' });
  ctx.db.prepare(`UPDATE users SET must_change_password = 0 WHERE username = 'rahim'`).run();
  const login = await ctx.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-app': '1' }, payload: { username: 'rahim', password: 'temporary-pass-1' } });
  const staff = login.cookies.find((k) => k.name === 'session')!.value;
  const asStaff = (method: 'GET' | 'POST', url: string, body?: object) =>
    ctx.app.inject({ method, url, payload: body, headers: { 'x-app': '1' }, cookies: { session: staff } }).then((r) => ({ status: r.statusCode, body: r.json() }));
  assert.equal((await asStaff('GET', '/api/chats')).body.length, 1);
  assert.equal((await asStaff('GET', '/api/settings/knowledge')).status, 403);
  const replied = await asStaff('POST', `/api/chats/${c.id}/reply`, { text: 'স্যার, আমি রহিম, বলুন কী লাগবে' });
  assert.equal(replied.status, 200);
  assert.equal(replied.body.at(-1).userName, 'রহিম');
  assert.equal(sent.at(-1), 'স্যার, আমি রহিম, বলুন কী লাগবে');
  assert.ok((await chats('paused')).length === 1);

  // The AI stays out after that.
  const before = aiRequests.length;
  await webhook([event({ text: 'ই-কমার্স লাগবে' })]);
  await settle();
  assert.equal(aiRequests.length, before);

  // Search by what was said, and by name; typed text is never SQL.
  assert.equal((await call('GET', `/api/chats?q=${encodeURIComponent('ই-কমার্স')}`)).body.length, 1);
  assert.equal((await call('GET', `/api/chats?q=${encodeURIComponent("%' OR 1=1 --")}`)).body.length, 0);

  // Facebook allows a Page to write only within a day of the customer's last message.
  ctx.db.prepare('UPDATE conversations SET last_customer_at = ? WHERE id = ?').run(Date.now() - 25 * 3600_000, c.id);
  const late = await call('POST', `/api/chats/${c.id}/reply`, { text: 'হ্যালো' });
  assert.equal(late.status, 400);
  assert.match(late.body.error, /২৪ ঘণ্টা/);

  // A failed send says so.
  ctx.db.prepare('UPDATE conversations SET last_customer_at = ? WHERE id = ?').run(Date.now(), c.id);
  sendResult = () => ({ status: 400, body: { error: { code: 10, message: 'x' } } });
  assert.equal((await call('POST', `/api/chats/${c.id}/reply`, { text: 'আবার' })).status, 400);
  assert.equal((await call('GET', `/api/chats/${c.id}/messages`)).body.at(-1).status, 'failed');
});

test('interested customers go to the lead sheet; the team edits it and downloads it for Excel', async () => {
  ai = () => answer({ reply: 'জি স্যার', lead: { interested: true, need: 'ই-কমার্স ওয়েবসাইট', budget: '' } });
  await webhook([event({ text: 'ই-কমার্স সাইট লাগবে, আমার নম্বর ০১৭১২-৩৪৫৬৭৮' })]);
  await settle();
  let { leads, counts } = (await call('GET', '/api/leads')).body;
  assert.equal(leads.length, 1);
  assert.equal(counts.new, 1);
  assert.equal(leads[0].phone, '01712345678');
  assert.equal(leads[0].need, 'ই-কমার্স ওয়েবসাইট');
  assert.equal(leads[0].source, 'ai');
  const id = leads[0].id;

  // The team's edit is kept when the AI sees the same customer again.
  assert.equal((await call('PATCH', `/api/leads/${id}`, { need: 'ই-কমার্স, বিকাশ পেমেন্ট সহ', status: 'talking', budget: '=1+1' })).status, 200);
  assert.equal((await call('PATCH', `/api/leads/${id}`, { status: 'maybe' })).status, 400);
  ai = () => answer({ reply: 'জি', lead: { interested: true, need: 'অন্য কিছু', budget: '১০ হাজার' } });
  await webhook([event({ text: 'বাজেট ১০ হাজার' })]);
  await settle();
  ({ leads } = (await call('GET', '/api/leads?status=talking')).body);
  assert.equal(leads.length, 1);
  assert.equal(leads[0].need, 'ই-কমার্স, বিকাশ পেমেন্ট সহ');
  assert.equal(leads[0].budget, '=1+1');

  // From the inbox, and by hand.
  const [c] = await chats();
  assert.equal(c.leadId, id);
  assert.equal((await call('POST', '/api/leads', { chatId: c.id })).body.id, id);
  assert.equal((await call('POST', '/api/leads', {})).status, 400);
  await call('POST', '/api/leads', { name: 'করিম', phone: '01811111111', need: 'নিউজ পোর্টাল' });
  assert.equal((await call('GET', `/api/leads?q=${encodeURIComponent('নিউজ')}`)).body.leads.length, 1);

  // Excel keeps Bengali, the leading 0, and never runs a cell as a formula.
  const csv = await ctx.app.inject({ method: 'GET', url: '/api/leads.csv', cookies: { session } });
  assert.match(String(csv.headers['content-disposition']), /attachment; filename="leads-/);
  assert.ok(csv.body.startsWith('\uFEFFনাম,ফোন'));
  assert.match(csv.body, /01712-345678/);
  assert.match(csv.body, /'=1\+1/);
  assert.equal((await call('GET', '/api/audit')).body.filter((r: any) => r.action === 'লিড শিট ডাউনলোড করেছেন').length, 1);

  // Who answered: added by itself from the inbox, once per person; typed by hand for answers given in Facebook.
  await call('POST', `/api/chats/${c.id}/reply`, { text: 'স্যার, দাম ৮,৫০০' });
  await call('POST', `/api/chats/${c.id}/reply`, { text: 'আর কিছু?' });
  assert.equal((await call('GET', '/api/leads')).body.leads.find((l: any) => l.id === id).staff, 'Boss');
  await call('PATCH', `/api/leads/${id}`, { staff: 'Boss, রহিম' });
  assert.equal((await call('GET', `/api/leads?q=${encodeURIComponent('রহিম')}`)).body.leads.length, 1);

  assert.equal((await call('DELETE', `/api/leads/${id}`)).status, 200);
  assert.equal((await call('GET', '/api/leads')).body.counts.all, 1);
});

test('the report counts chats, leads, orders and each person\'s work; an employee sees only their own', async () => {
  ai = () => answer({ reply: 'জি স্যার', needs_human: true, reason: 'দাম', lead: { interested: true, need: 'ওয়েবসাইট', budget: '' } });
  await webhook([event({ text: 'ওয়েবসাইট লাগবে' })]);
  await settle();
  ai = () => answer({ reply: 'অফিস মেরুল বাড্ডা' });
  await webhook([event({ text: 'অফিস কোথায়?' }, { sender: { id: 'second' } })]);
  await settle();
  const [lead] = (await call('GET', '/api/leads')).body.leads;
  await call('POST', `/api/chats/${lead.chatId}/reply`, { text: 'স্যার, বলুন' });
  await call('PATCH', `/api/leads/${lead.id}`, { status: 'won' });
  await call('POST', '/api/demo-chats');

  const r = (await call('GET', '/api/report?range=today')).body;
  assert.equal(r.full, true);
  assert.equal(r.totals.newChats, 2);
  assert.equal(r.totals.customerMessages, 2);
  assert.equal(r.totals.leads, 1);
  assert.equal(r.totals.won, 1);
  assert.equal(r.totals.aiOnly, 1);
  assert.equal(r.totals.handedOver, 1);
  assert.equal(r.channels[0].name, 'Facebook');
  assert.equal(r.channels[0].won, 1);
  assert.equal(r.days.length, 24);
  const boss = r.team.find((p: any) => p.name === 'Boss');
  assert.deepEqual([boss.replies, boss.leads, boss.won], [1, 1, 1]);
  assert.ok(r.ai.medianAnswerMs >= 0);
  // Sample chats only when asked.
  assert.ok((await call('GET', '/api/report?range=today&demo=1')).body.totals.newChats > 2);
  assert.equal((await call('GET', '/api/report?range=custom&from=2026-02-10&to=2026-01-01')).status, 400);

  await call('POST', '/api/users', { name: 'রহিম', username: 'rahim', role: 'employee', password: 'temporary-pass-1' });
  ctx.db.prepare(`UPDATE users SET must_change_password = 0 WHERE username = 'rahim'`).run();
  const login = await ctx.app.inject({ method: 'POST', url: '/api/login', headers: { 'x-app': '1' }, payload: { username: 'rahim', password: 'temporary-pass-1' } });
  const own = (await ctx.app.inject({ method: 'GET', url: '/api/report?range=7', cookies: { session: login.cookies.find((k) => k.name === 'session')!.value } })).json();
  assert.equal(own.full, false);
  assert.equal(own.totals, undefined);
  assert.deepEqual(own.team.map((p: any) => p.name), ['রহিম']);
});

test('demo mode never answers a real customer, and auto-reply cannot be switched on with it', async () => {
  await call('PUT', '/api/settings/connections', { aiModel: 'demo' });
  await webhook([event({ text: 'হাই' })]);
  await settle();
  assert.equal(sent.length, 0);
  assert.match((await chats('human'))[0].reason, /ডেমো মোডে/);
  await call('PUT', '/api/auto-reply', { on: false });
  assert.equal((await call('PUT', '/api/auto-reply', { on: true })).status, 400);
});

test('demo chats fill the chat list, send nothing, and are removed together', async () => {
  assert.equal((await call('POST', '/api/demo-chats')).status, 200);
  const list = await chats();
  assert.equal(list.length, 6);
  assert.ok(list.every((c: any) => c.name.includes('ডেমো')));
  assert.equal((await chats('complaint')).length, 1);
  assert.ok((await chats('human')).length >= 2);
  assert.equal(sent.length, 0);
  assert.equal((await call('GET', '/api/status')).body.demoChats, 6);
  await webhook([event({ text: 'আসল কাস্টমার' })]);
  await settle();
  assert.equal((await call('DELETE', '/api/demo-chats')).body.n, 6);
  assert.equal((await chats()).length, 1);
});

test('on a server, demo mode and demo chats are refused', async () => {
  await ctx.app.close();
  ctx = await buildApp({ dataDir: dir, fetch: fakeFetch, replyWait: WAIT, production: true });
  assert.equal((await call('PUT', '/api/settings/connections', { aiModel: 'demo' })).status, 400);
  assert.equal((await call('POST', '/api/demo-chats')).status, 400);
  assert.ok(!(await call('GET', '/api/settings/connections')).body.models.includes('demo'));
});

test('stickers are not treated as pictures, and other Pages are ignored', () => {
  const body = (id: string) => ({ object: 'page', entry: [{ id, messaging: [event({ attachments: [{ type: 'image', payload: { url: 'x', sticker_id: 1 } }] })] }] });
  assert.equal(readWebhook(body(PAGE), PAGE, APP)[0].kind, 'other');
  assert.equal(readWebhook(body('555'), PAGE, APP).length, 0);
});

test('long text is split without losing anything', () => {
  const long = 'একটা লম্বা কথা। '.repeat(300).trim();
  const parts = splitText(long);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 1900));
  assert.equal(parts.join(' '), long);
});

// ── More channels ─────────────────────────────────────────────────────────
async function metaWebhook(payload: object) {
  const raw = JSON.stringify(payload);
  return ctx.app.inject({
    method: 'POST', url: '/webhook/facebook', payload: raw,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
}

test('Instagram messages come in through the linked Page and are answered there', async () => {
  // Not linked yet: nothing is read.
  await metaWebhook({ object: 'instagram', entry: [{ id: IG, messaging: [event({ text: 'price?' })] }] });
  assert.equal((await chats()).length, 0);
  const linked = await call('POST', '/api/settings/channels/instagram');
  assert.equal(linked.body.channels.find((c: any) => c.key === 'instagram').account, '@test.shop');
  await metaWebhook({ object: 'instagram', entry: [{ id: IG, messaging: [event({ text: 'price?' }, { referral: { source: 'ADS', ads_context_data: { ad_title: 'শীতের অফার' } } })] }] });
  await settle();
  const [c] = await chats();
  assert.deepEqual([c.channel, c.origin, c.name], ['instagram', 'বিজ্ঞাপন: শীতের অফার', 'ইনস্টা কাস্টমার']);
  assert.equal(sent.length, 1);
  assert.equal((await call('GET', '/api/chats?channel=facebook')).body.length, 0);
  assert.equal((await call('GET', '/api/chats?channel=instagram')).body.length, 1);
});

test('WhatsApp: number, name and ad are kept, the answer goes back by WhatsApp, and the lead gets the number', async () => {
  const waMessage = (text: string, id: string) => ({
    object: 'whatsapp_business_account',
    entry: [{ id: WABA, changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: WA_PHONE }, contacts: [{ wa_id: '8801712345678', profile: { name: 'করিম' } }],
      messages: [{ from: '8801712345678', id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text }, referral: { headline: 'ওয়েবসাইট অফার' } }],
    } }] }],
  });
  // Not connected: ignored.
  await metaWebhook(waMessage('হ্যালো', 'w0'));
  assert.equal((await chats()).length, 0);
  assert.equal((await call('POST', '/api/settings/channels/whatsapp')).status, 400);
  await call('PUT', '/api/settings/channels', { whatsappPhoneId: WA_PHONE, whatsappBusinessId: WABA, whatsappToken: 'wa-token' });
  const connected = await call('POST', '/api/settings/channels/whatsapp');
  assert.equal(connected.body.channels.find((c: any) => c.key === 'whatsapp').account, 'টেস্ট দোকান · +880 1700-000000');

  ai = () => answer({ reply: 'জি স্যার', lead: { interested: true, need: 'ই-কমার্স সাইট', budget: '' } });
  await metaWebhook(waMessage('একটা ই-কমার্স সাইট লাগবে', 'w1'));
  await metaWebhook(waMessage('একটা ই-কমার্স সাইট লাগবে', 'w1')); // sent twice by WhatsApp: saved once
  await settle();
  assert.deepEqual(sentWa, [{ to: '8801712345678', text: 'আমি টেস্ট দোকান-এর AI সহকারী।\nজি স্যার' }]);
  assert.equal(sent.length, 0);
  assert.match(aiRequests[0].messages[0].content, /WhatsApp chat/);
  const [c] = await chats();
  assert.deepEqual([c.channel, c.name, c.contact, c.origin], ['whatsapp', 'করিম', '+8801712345678', 'বিজ্ঞাপন: ওয়েবসাইট অফার']);
  const { leads } = (await call('GET', '/api/leads?channel=whatsapp')).body;
  assert.deepEqual([leads[0].phone, leads[0].channel, leads[0].origin], ['01712345678', 'whatsapp', 'বিজ্ঞাপন: ওয়েবসাইট অফার']);
  assert.equal((await call('GET', '/api/leads?channel=facebook')).body.leads.length, 0);
  const csv = (await ctx.app.inject({ method: 'GET', url: '/api/leads.csv', cookies: { session } })).body;
  assert.match(csv, /,WhatsApp,বিজ্ঞাপন: ওয়েবসাইট অফার,AI,/);

  // The AI can be kept off on one channel; the team is asked instead.
  await call('PUT', '/api/settings/channels', { aiOn: ['facebook', 'instagram', 'website', 'youtube'] });
  await metaWebhook(waMessage('দাম কত?', 'w2'));
  await settle();
  assert.equal(sentWa.length, 1);
  assert.match((await chats('human'))[0].reason, /WhatsApp-এ AI বন্ধ/);
  // The team answers by WhatsApp from the inbox.
  await call('POST', `/api/chats/${c.id}/reply`, { text: 'স্যার, ৮,৫০০ টাকা' });
  assert.equal(sentWa.at(-1)!.text, 'স্যার, ৮,৫০০ টাকা');

  const report = (await call('GET', '/api/report?range=today')).body;
  const wa = report.channels.find((r: any) => r.channel === 'whatsapp');
  assert.deepEqual([wa.connected, wa.chats, wa.messages, wa.leads, wa.aiReplies, wa.teamReplies], [true, 1, 2, 1, 1, 1]);
  assert.equal(report.channels.length, 5);
  assert.equal((await call('GET', '/api/report?range=today&channel=whatsapp')).body.totals.newChats, 1);
  assert.equal((await call('GET', '/api/report?range=today&channel=youtube')).body.totals.newChats, 0);
});

test('website chat box: only listed sites, a visitor sees only their own chat, and the AI answers', async () => {
  const site = (method: 'GET' | 'POST' | 'OPTIONS', url: string, o: { body?: object; token?: string; origin?: string } = {}) => ctx.app.inject({
    method, url, payload: o.body, headers: { 'x-app': '1', ...(o.origin ? { origin: o.origin } : {}), ...(o.token ? { 'x-site-token': o.token } : {}) },
  });
  assert.equal((await site('GET', '/api/site/config')).json().on, false);
  assert.equal((await site('POST', '/api/site/start', { body: {} })).statusCode, 403);
  const saved = await call('PUT', '/api/settings/channels', { siteOn: true, siteOrigins: 'example.com, https://shop.example.com/any/page' });
  assert.equal(saved.status, 200);
  assert.equal((await call('GET', '/api/settings/channels')).body.siteOrigins, 'https://example.com https://shop.example.com');
  assert.equal((await call('PUT', '/api/settings/channels', { siteOrigins: 'javascript:alert(1)' })).status, 400);

  assert.equal((await site('POST', '/api/site/start', { body: {}, origin: 'https://evil.com' })).statusCode, 403);
  const pre = await site('OPTIONS', '/api/site/messages', { origin: 'https://example.com' });
  assert.equal(pre.statusCode, 204);
  assert.equal(pre.headers['access-control-allow-origin'], 'https://example.com');
  const { token } = (await site('POST', '/api/site/start', { body: {}, origin: 'https://example.com' })).json();
  assert.match(token, /^[\w-]{43}$/);
  assert.equal((await site('POST', '/api/site/messages', { body: { text: 'হাই' }, token: 'short' })).statusCode, 401);

  ai = () => answer({ reply: 'জি স্যার, বলুন' });
  const first = await site('POST', '/api/site/messages', { token, origin: 'https://example.com', body: { text: 'ওয়েবসাইট বানাতে চাই', name: 'রিনা', phone: '01812-345678', page: 'https://example.com/pricing?x=1' } });
  assert.deepEqual(first.json().map((m: any) => [m.who, m.text]), [['me', 'ওয়েবসাইট বানাতে চাই']]);
  await settle();
  const all = (await site('GET', '/api/site/messages?after=0', { token, origin: 'https://example.com' })).json();
  assert.deepEqual(all.map((m: any) => m.who), ['me', 'them']);
  assert.equal(all[1].text, 'আমি টেস্ট দোকান-এর AI সহকারী।\nজি স্যার, বলুন');
  assert.equal(all[1].userName, undefined);
  // Someone else's token sees nothing.
  const other = (await site('POST', '/api/site/start', { body: {} })).json().token;
  assert.deepEqual((await site('GET', '/api/site/messages', { token: other })).json(), []);
  const [c] = await chats();
  assert.deepEqual([c.channel, c.name, c.contact, c.origin], ['website', 'রিনা', '01812345678', 'পেজ: example.com/pricing']);
  assert.equal(sent.length + sentWa.length, 0);
  // The team's answer reaches the visitor too, without a name.
  await call('POST', `/api/chats/${c.id}/reply`, { text: 'আমি সাকিব, বলুন' });
  const later = (await site('GET', `/api/site/messages?after=${all[1].id}`, { token })).json();
  assert.deepEqual(later.map((m: any) => [m.who, m.text]), [['them', 'আমি সাকিব, বলুন']]);

  const js = await ctx.app.inject('/widget.js');
  assert.match(String(js.headers['content-type']), /javascript/);
  assert.equal(js.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.match(js.body, /x-site-token/);
});

test('YouTube: connected through Google, new comments become chats, and answers are posted under them', async () => {
  assert.equal((await call('GET', '/api/youtube/start')).status, 400);
  await call('PUT', '/api/settings/channels', { youtubeClientId: '123-abc.apps.googleusercontent.com', youtubeClientSecret: 'g-secret' });
  assert.equal((await call('PUT', '/api/settings/channels', { youtubeClientId: 'not-a-client' })).status, 400);
  const go = await ctx.app.inject({ method: 'GET', url: '/api/youtube/start', cookies: { session } });
  assert.equal(go.statusCode, 302);
  const google = new URL(String(go.headers.location));
  assert.equal(google.host, 'accounts.google.com');
  assert.equal(google.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube.force-ssl');
  // A wrong state is refused.
  const bad = await ctx.app.inject(`/api/youtube/callback?state=wrong&code=c`);
  assert.match(decodeURIComponent(String(bad.headers.location)), /আবার চেষ্টা করুন/);
  const back = await ctx.app.inject(`/api/youtube/callback?state=${google.searchParams.get('state')}&code=c`);
  assert.equal(back.headers.location, '/superadmin/channels?youtube=ok');
  // The state works once only.
  assert.match(decodeURIComponent(String((await ctx.app.inject(`/api/youtube/callback?state=${google.searchParams.get('state')}&code=c`)).headers.location)), /আবার/);
  assert.equal((await call('GET', '/api/settings/channels')).body.channels.find((c: any) => c.key === 'youtube').account, 'টেস্ট চ্যানেল');

  await settle(20);
  const now = new Date().toISOString();
  const comment = (id: string, by: string, text: string, at = now) => ({ id, snippet: { authorChannelId: { value: by }, authorDisplayName: by === 'UC-OWN' ? '@own' : '@viewer', textOriginal: text, publishedAt: at } });
  let replies: any[] = [];
  ytThreads = () => [
    { id: 'thread1', snippet: { videoId: 'vid1', topLevelComment: comment('c1', 'UC-viewer', 'দাম কত?') }, replies: { comments: replies } },
    // Written before the channel was connected: not answered.
    { id: 'old', snippet: { videoId: 'vid1', topLevelComment: comment('c0', 'UC-viewer', 'পুরনো কমেন্ট', '2020-01-01T00:00:00Z') } },
    { id: 'mine', snippet: { videoId: 'vid1', topLevelComment: comment('c2', 'UC-OWN', 'আমাদের নিজের কমেন্ট') } },
  ];
  ai = () => answer({ reply: 'স্যার, ইনবক্সে মেসেজ দিন' });
  await ctx.pollYouTube();
  await settle();
  assert.deepEqual(sentYt, [{ parentId: 'thread1', text: 'আমি টেস্ট দোকান-এর AI সহকারী।\nস্যার, ইনবক্সে মেসেজ দিন' }]);
  assert.match(aiRequests[0].messages[0].content, /PUBLIC reply under a YouTube comment/);
  const list = await chats();
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].channel, list[0].name, list[0].origin], ['youtube', 'viewer', 'ভিডিও: ই-কমার্স সাইট কীভাবে বানাবেন']);
  // Our own answer comes back in the next fetch; it is not a new team message.
  replies = [comment('reply-1', 'UC-OWN', 'আমি টেস্ট দোকান-এর AI সহকারী।\nস্যার, ইনবক্সে মেসেজ দিন')];
  await ctx.pollYouTube();
  await settle();
  const messages = (await call('GET', `/api/chats/${list[0].id}/messages`)).body;
  assert.deepEqual(messages.map((m: any) => m.sender), ['customer', 'ai']);
  assert.equal(sentYt.length, 1);

  assert.equal((await call('POST', '/api/settings/channels/youtube/disconnect')).status, 200);
  assert.equal((await call('GET', '/api/settings/channels')).body.channels.find((c: any) => c.key === 'youtube').account, '');
});

test('sample chats show every channel', async () => {
  await call('POST', '/api/demo-chats');
  const kinds = new Set((await chats()).map((c: any) => c.channel));
  assert.deepEqual([...kinds].sort(), ['facebook', 'instagram', 'website', 'whatsapp', 'youtube']);
  // Nothing goes out from sample chats.
  assert.equal(sent.length + sentWa.length + sentYt.length, 0);
});

test('managers see what each AI answer cost; employees do not, and the key is never shown', async () => {
  await webhook([event({ text: 'dam koto?' })]);
  await settle();
  const [{ id }] = await chats();
  const mine = (await call('GET', `/api/chats/${id}/messages`)).body;
  assert.equal(mine[0].costTaka, null);
  assert.ok(Math.abs(mine[1].costTaka - 0.122) < 1e-9);
  assert.ok(Math.abs((await call('GET', `/api/chats/${id}`)).body.costTaka - 0.122) < 1e-9);

  const account = await call('GET', '/api/settings/ai-account');
  assert.equal(account.body.leftUsd, 5); // the key's own limit is lower than the 17 in the account
  assert.ok(account.body.expiresAt > 0);
  assert.ok(!JSON.stringify(account.body).includes('ai-key'));

  await call('POST', '/api/users', { name: 'রহিম', username: 'rahim', role: 'employee', password: 'temporary-pass-1' });
  const post = (url: string, payload: object, cookie = '') => ctx.app.inject({ method: 'POST', url, payload, headers: { 'x-app': '1' }, cookies: { session: cookie } });
  const boss = session;
  session = (await post('/api/login', { username: 'rahim', password: 'temporary-pass-1' })).cookies.find((c) => c.name === 'session')!.value;
  const changed = await post('/api/me/password', { current: 'temporary-pass-1', next: 'rahim-new-pass-1' }, session);
  session = changed.cookies.find((c) => c.name === 'session')?.value ?? session;
  const theirs = await call('GET', `/api/chats/${id}/messages`);
  assert.equal(theirs.status, 200);
  assert.ok(!('costTaka' in theirs.body[1]));
  assert.ok(!('costTaka' in (await call('GET', `/api/chats/${id}`)).body));
  assert.equal((await call('GET', '/api/settings/ai-account')).status, 403);
  session = boss;
});
