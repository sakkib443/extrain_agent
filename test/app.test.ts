import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { buildApp } from '../server/app.ts';

let dir: string;
let ctx: Awaited<ReturnType<typeof buildApp>>;
const BOSS = 'test-boss-password';

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'chat-agent-'));
  ctx = await buildApp({ dataDir: dir });
});
afterEach(async () => {
  await ctx.app.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: object, session = '', headers: Record<string, string> = { 'x-app': '1' }) {
  const res = await ctx.app.inject({ method, url, payload: body, headers, cookies: session ? { session } : {} });
  return { status: res.statusCode, body: res.json(), session: res.cookies.find((c) => c.name === 'session')?.value ?? '' };
}
const login = (username: string, password: string) => call('POST', '/api/login', { username, password });

async function setup() {
  const r = await call('POST', '/api/setup', { code: ctx.setupCode, businessName: 'Test Shop', name: 'Boss', username: 'boss', password: BOSS });
  assert.equal(r.status, 200);
  return r.session;
}
async function addUser(boss: string, role: string, username = role) {
  const created = await call('POST', '/api/users', { name: role, username, role, password: 'temporary-pass-1' }, boss);
  assert.equal(created.status, 200);
  const first = await login(username, 'temporary-pass-1');
  const changed = await call('POST', '/api/me/password', { current: 'temporary-pass-1', next: 'permanent-pass-1' }, first.session);
  assert.equal(changed.status, 200);
  return { id: created.body.id as number, session: changed.session };
}

test('setup needs the code and works only once', async () => {
  const data = { businessName: 'X', name: 'X', username: 'xxx', password: BOSS };
  assert.equal((await call('POST', '/api/setup', { ...data, code: 'wrong' })).status, 403);
  await setup();
  assert.equal((await call('POST', '/api/setup', { ...data, code: ctx.setupCode })).status, 409);
});

test('setup without the code is possible only when asked for, and never in production', async () => {
  const data = { businessName: 'X', name: 'X', username: 'xxx', password: BOSS };
  assert.equal((await call('POST', '/api/setup', data)).status, 403);
  for (const [production, status] of [[true, 403], [false, 200]] as const) {
    await ctx.app.close();
    ctx = await buildApp({ dataDir: dir, openSetup: true, production });
    assert.equal((await call('GET', '/api/brand')).body.openSetup, !production);
    assert.equal((await call('POST', '/api/setup', data)).status, status);
  }
  assert.equal((await call('POST', '/api/setup', data)).status, 409);
});

test('an email address works as the username', async () => {
  const data = { code: ctx.setupCode, businessName: 'X', name: 'X', username: 'Boss@Example.com', password: BOSS };
  assert.equal((await call('POST', '/api/setup', data)).status, 200);
  assert.equal((await login('boss@example.com', BOSS)).status, 200);
});

test('two setups at the same time create one account', async () => {
  const run = (username: string) => call('POST', '/api/setup', { code: ctx.setupCode, businessName: 'X', name: 'X', username, password: BOSS });
  const results = await Promise.all([run('one'), run('two')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});

test('each role reaches only its own pages', async () => {
  const boss = await setup();
  const admin = (await addUser(boss, 'admin')).session;
  const employee = (await addUser(boss, 'employee')).session;
  const expected: [string, number, number, number, number][] = [
    // url, nobody, employee, admin, superadmin
    ['/api/me', 401, 200, 200, 200],
    ['/api/status', 401, 403, 200, 200],
    ['/api/settings/knowledge', 401, 403, 200, 200],
    ['/api/settings/business', 401, 403, 403, 200],
    ['/api/settings/connections', 401, 403, 403, 200],
    ['/api/users', 401, 403, 403, 200],
    ['/api/audit', 401, 403, 403, 200],
  ];
  for (const [url, ...codes] of expected) {
    const got = [];
    for (const s of ['', employee, admin, boss]) got.push((await call('GET', url, undefined, s)).status);
    assert.deepEqual(got, codes, url);
  }
  assert.equal((await call('PUT', '/api/settings/connections', { aiKey: 'x' }, admin)).status, 403);
  assert.equal((await call('POST', '/api/users', { name: 'a', username: 'aaa', role: 'superadmin', password: BOSS }, admin)).status, 403);
});

test('a temporary password must be replaced before anything else', async () => {
  const boss = await setup();
  await call('POST', '/api/users', { name: 'A', username: 'adm', role: 'admin', password: 'temporary-pass-1' }, boss);
  const { session } = await login('adm', 'temporary-pass-1');
  assert.equal((await call('GET', '/api/settings/knowledge', undefined, session)).status, 403);
  assert.equal((await call('GET', '/api/me', undefined, session)).body.mustChangePassword, true);
});

test('requests from other sites are refused', async () => {
  const boss = await setup();
  assert.equal((await call('POST', '/api/users', {}, boss, {})).status, 403);
});

test('repeated wrong passwords are blocked, even sent in parallel', async () => {
  await setup();
  const tries = await Promise.all(Array.from({ length: 12 }, () => login('boss', 'wrong-password')));
  assert.equal(tries.filter((r) => r.status === 401).length, 5);
  assert.equal(tries.filter((r) => r.status === 429).length, 7);
  assert.equal((await login('boss', BOSS)).status, 429);
});

test('saved keys are never returned and are unreadable in the database', async () => {
  const boss = await setup();
  const secret = 'sk-test-very-secret-value';
  assert.equal((await call('PUT', '/api/settings/connections', { aiKey: secret, metaAppId: '123' }, boss)).status, 200);
  const read = await call('GET', '/api/settings/connections', undefined, boss);
  assert.equal(read.body.saved.aiKey, true);
  assert.equal(read.body.metaAppId, '123');
  assert.ok(!JSON.stringify(read.body).includes(secret));
  assert.ok(!JSON.stringify((await call('GET', '/api/audit', undefined, boss)).body).includes(secret));
  ctx.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  assert.ok(!readFileSync(join(dir, 'app.db')).includes(secret));
  assert.equal(ctx.settings.getSecret('aiKey'), secret);
  await call('PUT', '/api/settings/connections', { aiKey: '' }, boss);
  assert.equal(ctx.settings.getSecret('aiKey'), null);
});

test('switching a user off logs them out at once', async () => {
  const boss = await setup();
  const { id, session } = await addUser(boss, 'employee');
  assert.equal((await call('PATCH', `/api/users/${id}`, { active: false }, boss)).status, 200);
  assert.equal((await call('GET', '/api/me', undefined, session)).status, 401);
  assert.equal((await login('employee', 'permanent-pass-1')).status, 401);
});

test('a super admin cannot lock themselves out', async () => {
  const boss = await setup();
  const { id } = (await call('GET', '/api/me', undefined, boss)).body;
  assert.equal((await call('PATCH', `/api/users/${id}`, { role: 'employee' }, boss)).status, 400);
  assert.equal((await call('PATCH', `/api/users/${id}`, { active: false }, boss)).status, 400);
  assert.equal((await call('PATCH', `/api/users/${id}`, { name: 'New name' }, boss)).status, 200);
});

test('changing the password ends other sessions', async () => {
  const boss = await setup();
  const other = (await login('boss', BOSS)).session;
  const changed = await call('POST', '/api/me/password', { current: BOSS, next: 'another-password' }, boss);
  assert.equal((await call('GET', '/api/me', undefined, other)).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, changed.session)).status, 200);
});

test('logo accepts pictures but not SVG', async () => {
  const boss = await setup();
  const save = (logo: string) => call('PUT', '/api/settings/business', { businessName: 'দোকান', color: '#112233', phone: '', address: '', logo }, boss);
  assert.equal((await save('data:image/svg+xml;base64,PHN2Zz4=')).status, 400);
  assert.equal((await save('data:image/png;base64,iVBORw0KGgo=')).status, 200);
  const brand = await call('GET', '/api/brand');
  assert.equal(brand.body.businessName, 'দোকান');
  assert.equal(brand.body.needsSetup, false);
});

test('data survives a restart', async () => {
  const boss = await setup();
  await call('PUT', '/api/settings/knowledge', { about: '', services: 'ওয়েবসাইট', faq: '', never: '', orderFields: '' }, boss);
  await ctx.app.close();
  ctx = await buildApp({ dataDir: dir });
  assert.equal(ctx.setupCode, null);
  assert.equal((await call('GET', '/api/settings/knowledge', undefined, boss)).body.services, 'ওয়েবসাইট');
});

test('behind one proxy, a faked address does not avoid the login limit', async () => {
  await ctx.app.close();
  ctx = await buildApp({ dataDir: dir, trustProxy: 1 });
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    const r = await call('POST', '/api/login', { username: 'boss', password: 'wrong' }, '', { 'x-app': '1', 'x-forwarded-for': `9.9.9.${i}, 5.5.5.5` });
    statuses.push(r.status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
});
