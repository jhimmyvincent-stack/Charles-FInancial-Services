import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { seed, DEMO_PASSWORD } from '../src/seed.js';
import { createApp } from '../src/app.js';

const dir = mkdtempSync(path.join(tmpdir(), 'portal-'));
const db = openDb(dir);
seed(db, dir);
const server = createApp(db, dir).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); db.close(); rmSync(dir, { recursive: true }); });

const id = (email) => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
async function signIn(email, password = DEMO_PASSWORD) {
  const r = await fetch(`${base}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, password }) });
  const cookie = r.headers.get('set-cookie')?.split(';')[0];
  const go = (url, opts = {}) => fetch(base + url, { redirect: 'manual', ...opts, headers: { cookie } });
  const csrf = cookie && (await (await go('/account')).text()).match(/_csrf" value="(\w+)"/)[1];
  return {
    status: r.status, cookie, get: go,
    post: (url, body = {}) => go(url, { method: 'POST', body: new URLSearchParams({ _csrf: csrf, ...body }) }),
    upload(url, name, bytes, fields = {}, token = csrf) {
      const f = new FormData();
      for (const [k, v] of Object.entries({ _csrf: token, ...fields })) f.set(k, v);
      f.set('file', new Blob([bytes]), name);
      return go(url, { method: 'POST', body: f });
    }
  };
}
const dana = await signIn('dana@example.com');
const lee = await signIn('lee@example.com');
const admin = await signIn('admin@example.com');

test('signed-out visitors are sent to sign in', async () => {
  for (const url of ['/home', '/documents', '/documents/1', '/admin', '/admin/clients/2']) {
    const r = await fetch(base + url, { redirect: 'manual' });
    assert.equal(r.headers.get('location'), '/login', url);
  }
});

test('every page renders for its role', async () => {
  for (const url of ['/home', '/documents', '/messages', '/intake', '/account']) assert.equal((await dana.get(url)).status, 200, url);
  for (const url of ['/admin', '/admin/activity', '/admin/clients/new', '/account', `/admin/clients/${id('lee@example.com')}`]) assert.equal((await admin.get(url)).status, 200, url);
});

test('clients cannot reach the practice side or each other’s files', async () => {
  assert.equal((await dana.get('/admin')).status, 404);
  assert.equal((await dana.post(`/admin/clients/${id('dana@example.com')}/stage`, { stage: 4 })).status, 404);
  const doc = db.prepare('SELECT id FROM documents WHERE client_id = ?').get(id('lee@example.com')).id;
  assert.equal((await dana.get(`/documents/${doc}`)).status, 404);
  assert.equal((await lee.get(`/documents/${doc}`)).status, 200);
  assert.equal((await admin.get(`/documents/${doc}`)).status, 200);
});

test('posts without the session’s token are refused', async () => {
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM documents').get().n;
  const before = count();
  assert.equal((await dana.post('/messages', { _csrf: 'wrong', body: 'x' })).status, 403);
  assert.equal((await dana.upload('/documents', 'a.pdf', '%PDF-1.4', {}, 'wrong')).status, 403);
  assert.equal(count(), before);
});

test('an upload fulfils the request and downloads unchanged', async () => {
  const req = db.prepare('SELECT id FROM requests WHERE client_id = ? AND received = 0').get(id('dana@example.com')).id;
  assert.equal((await dana.upload('/documents', 'reçu 1099.pdf', '%PDF-1.4 hi', { request: req, category: '1099' })).status, 302);
  const doc = db.prepare('SELECT * FROM documents ORDER BY id DESC').get();
  assert.equal(doc.name, 'reçu 1099.pdf');
  assert.equal(db.prepare('SELECT received FROM requests WHERE id = ?').get(req).received, 1);
  const r = await admin.get(`/documents/${doc.id}`);
  assert.match(r.headers.get('content-disposition'), /^attachment/);
  assert.equal(await r.text(), '%PDF-1.4 hi');
});

test('a client cannot fulfil another client’s request', async () => {
  const req = db.prepare('SELECT id FROM requests WHERE client_id = ? AND received = 0').get(id('bakery@example.com')).id;
  await dana.upload('/documents', 'a.pdf', '%PDF-1.4', { request: req });
  assert.equal(db.prepare('SELECT received FROM requests WHERE id = ?').get(req).received, 0);
});

test('wrong, disguised and oversized files are refused', async () => {
  assert.equal((await dana.upload('/documents', 'a.html', '<script>')).status, 400);
  assert.equal((await dana.upload('/documents', 'a.pdf', '<script>')).status, 400);
  assert.equal((await dana.upload('/documents', 'a.pdf', Buffer.alloc(11 * 1024 * 1024))).status, 413);
});

test('messages reach the other side, escaped', async () => {
  await dana.post('/messages', { body: '<b>hello</b>' });
  const html = await (await admin.get(`/admin/clients/${id('dana@example.com')}`)).text();
  assert.ok(html.includes('&lt;b&gt;hello&lt;/b&gt;') && !html.includes('<b>hello'));
  assert.ok(!(await (await lee.get('/messages')).text()).includes('hello'));
});

test('stage changes show to the client', async () => {
  const c = id('dana@example.com');
  const e = db.prepare('SELECT id FROM engagements WHERE client_id = ?').get(c).id;
  await admin.post(`/admin/clients/${c}/stage`, { engagement: e, stage: 1 });
  assert.match(await (await dana.get('/home')).text(), /aria-current="step">In preparation/);
});

test('questionnaire: draft, required answers, submit, lock, reopen', async () => {
  const c = id('dana@example.com');
  const row = () => db.prepare('SELECT * FROM intakes WHERE client_id = ?').get(c);
  await dana.post('/intake', { action: 'draft', notes: 'partial' });
  assert.equal(row().submitted, 0);
  assert.equal((await dana.post('/intake', { action: 'submit', notes: 'partial' })).status, 400);
  assert.equal(row().submitted, 0);
  const full = { action: 'submit', filing_status: 'Single', dependents: '0', foreign: 'No', notice: 'No' };
  assert.equal((await dana.post('/intake', full)).status, 302);
  assert.equal(row().submitted, 1);
  assert.equal((await dana.post('/intake', full)).status, 409);
  await admin.post(`/admin/clients/${c}/intake/reopen`);
  assert.equal(row().submitted, 0);
});

test('a new client can sign in with the temporary password and change it', async () => {
  const html = await (await admin.post('/admin/clients', { name: 'New Person', email: 'new@example.com', title: 'Return' })).text();
  const temp = html.match(/<code>(.+)<\/code>/)[1];
  const fresh = await signIn('new@example.com', temp);
  assert.equal((await fresh.get('/home')).status, 200);
  assert.equal((await fresh.post('/account', { current: temp, password: 'short' })).status, 400);
  assert.equal((await fresh.post('/account', { current: temp, password: 'a-much-longer-one' })).status, 302);
  assert.equal((await signIn('new@example.com', temp)).status, 401);
});

test('signing out ends the session; repeated failures lock sign-in', async () => {
  const b = await signIn('bakery@example.com');
  await b.post('/logout');
  assert.equal((await b.get('/home')).headers.get('location'), '/login');
  for (let i = 0; i < 5; i++) assert.equal((await signIn('bakery@example.com', 'nope')).status, 401);
  assert.equal((await signIn('bakery@example.com')).status, 429);
});

test('the public website works signed out and its links resolve', async () => {
  for (const url of ['/', '/services.html', '/contact.html', '/home.htm']) {
    const r = await fetch(base + url);
    assert.equal(r.status, 200, url);
    const html = await r.text();
    assert.doesNotMatch(html, /portal|login|href="\//i, `${url} must work without the portal, under any path`);
    for (const [, href] of html.matchAll(/href="(?!tel:|mailto:)([^"#]+)/g)) {
      assert.equal((await fetch(new URL(href, base + url))).status, 200, `${url} -> ${href}`);
    }
  }
});
