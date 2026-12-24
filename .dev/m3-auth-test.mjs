// M3a accounts test suite — They Drown
// Usage: node .dev/m3-auth-test.mjs [baseUrl]   (default http://localhost:8902)
// Requires a server started with TICKET_TTL_MS=1500 for the expiry check.
// Prints PASS/FAIL per check, exits 1 on any failure. Cleans up its rows.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const WebSocket = require('../game/node_modules/ws'); // server's own dep

const BASE = (process.argv[2] || 'http://localhost:8902').replace(/\/$/, '');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const DEV_MAIL = path.join(ROOT, 'game', 'dev-mail');
const DB_PATH = path.join(ROOT, 'game', 'game.db');

const SFX = Math.random().toString(36).slice(2, 8);
const CAPTAIN = `Cap${SFX}`;
const EMAIL = `${CAPTAIN.toLowerCase()}@test.m3a`;
const PASSWORD = 'password123';
const NEW_PASSWORD = 'reset-password-42';

const results = []; // { n, name, ok, extra }
function record(n, name, ok, extra = '') {
  results.push({ n, name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${String(n).padStart(2)}] ${name}${extra ? ' — ' + extra : ''}`);
}

async function jfetch(url, opts = {}) {
  const r = await fetch(url, opts);
  let j = null;
  try { j = await r.json(); } catch { /* no body */ }
  return { status: r.status, json: j, headers: r.headers };
}
const post = (p, body, cookie) => jfetch(BASE + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});
const get = (p, cookie) => jfetch(BASE + p, cookie ? { headers: { cookie } } : {});
function sessCookie(headers) {
  const list = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of list) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// WS: wait for open, send join, wait for init
function wsJoinOk(url, joinMsg, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => { try { ws.terminate(); } catch { } reject(new Error('ws timeout')); }, timeoutMs);
    ws.on('error', (e) => { clearTimeout(t); try { ws.terminate(); } catch { } reject(e); });
    ws.on('open', () => ws.send(JSON.stringify(joinMsg)));
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'init') { clearTimeout(t); resolve({ ws, init: m }); }
    });
    ws.on('close', (code) => { clearTimeout(t); reject(new Error('closed before init: ' + code)); });
  });
}
// WS: open (consuming a valid ticket) then close immediately
function wsOpenThenClose(url, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const t = setTimeout(() => { try { ws.terminate(); } catch { } done('timeout'); }, timeoutMs);
    ws.on('open', () => { clearTimeout(t); try { ws.close(); } catch { } done('opened'); });
    ws.on('close', (code) => { clearTimeout(t); done('closed:' + code); });
    ws.on('error', () => { clearTimeout(t); done('error'); });
  });
}
// WS: wait for close code (server rejects unauthenticated sockets with 4001)
function wsWaitClose(url, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    let settled = false;
    const t = setTimeout(() => { if (!settled) { settled = true; try { ws.terminate(); } catch { } resolve({ code: 'timeout' }); } }, timeoutMs);
    ws.on('close', (code) => { if (!settled) { settled = true; clearTimeout(t); resolve({ code }); } });
    ws.on('error', () => { });
  });
}

const createdAccounts = []; // ids to clean up

async function main() {
  console.log(`M3a auth tests against ${BASE}  (captain=${CAPTAIN})\n`);

  // 1. register ok + cookie set
  {
    const r = await post('/api/register', { captain: CAPTAIN, email: EMAIL, password: PASSWORD });
    const cookie = sessCookie(r.headers);
    const ok = r.status === 201 && r.json && r.json.ok === true && r.json.account &&
      r.json.account.captain === CAPTAIN && typeof r.json.account.id === 'number' && !!cookie;
    if (ok) createdAccounts.push(r.json.account.id);
    record(1, 'register ok + cookie set', ok, `status=${r.status} cookie=${cookie ? 'yes' : 'no'}`);
    globalThis.__cookie = cookie;
  }

  // 2. duplicate captain → 409
  {
    const r = await post('/api/register', { captain: CAPTAIN.toUpperCase(), email: `other${SFX}@test.m3a`, password: PASSWORD });
    record(2, 'duplicate captain → 409', r.status === 409 && r.json && r.json.ok === false, `status=${r.status} error=${r.json && r.json.error}`);
  }

  // 3. duplicate email → 409
  {
    const r = await post('/api/register', { captain: `Other${SFX}`, email: EMAIL, password: PASSWORD });
    record(3, 'duplicate email → 409', r.status === 409 && r.json && r.json.ok === false, `status=${r.status} error=${r.json && r.json.error}`);
  }

  // 4. bad captain (too short / bad chars / profanity) → 400
  {
    const a = await post('/api/register', { captain: 'ab', email: `a${SFX}@test.m3a`, password: PASSWORD });
    const b = await post('/api/register', { captain: 'bad!name', email: `b${SFX}@test.m3a`, password: PASSWORD });
    const c = await post('/api/register', { captain: 'fuck', email: `c${SFX}@test.m3a`, password: PASSWORD });
    const d = await post('/api/register', { captain: `Good${SFX}`, email: `not-an-email`, password: PASSWORD });
    const ok = a.status === 400 && b.status === 400 && c.status === 400 && d.status === 400;
    record(4, 'bad captain/email → 400', ok, `short=${a.status} chars=${b.status} profanity=${c.status} email=${d.status}`);
  }

  // 5. login ok (by captain)
  {
    const r = await post('/api/login', { user: CAPTAIN, password: PASSWORD });
    const cookie = sessCookie(r.headers);
    const ok = r.status === 200 && r.json && r.json.ok === true && r.json.account && r.json.account.captain === CAPTAIN && !!cookie;
    record(5, 'login ok (captain)', ok, `status=${r.status}`);
    globalThis.__cookie2 = cookie;
  }

  // 6. wrong password → 401 bad-credentials (and unknown user → same)
  {
    const a = await post('/api/login', { user: CAPTAIN, password: 'wrong-password' });
    const b = await post('/api/login', { user: `nobody${SFX}`, password: PASSWORD });
    const ok = a.status === 401 && a.json && a.json.error === 'bad-credentials' &&
      b.status === 401 && b.json && b.json.error === 'bad-credentials';
    record(6, 'wrong password/user → 401 bad-credentials', ok, `pw=${a.status} user=${b.status}`);
  }

  // 7. /api/me with cookie ok, without → 401
  {
    const a = await get('/api/me', globalThis.__cookie);
    const b = await get('/api/me');
    const ok = a.status === 200 && a.json && a.json.ok === true && a.json.account &&
      a.json.account.captain === CAPTAIN && typeof a.json.account.emailVerified === 'boolean' &&
      b.status === 401 && b.json && b.json.error === 'no-session';
    record(7, '/api/me with/without cookie', ok, `with=${a.status} without=${b.status}`);
  }

  // 8. ticket issued
  let ticket = null;
  {
    const r = await post('/api/ticket', {}, globalThis.__cookie);
    ticket = r.json && r.json.ticket;
    record(8, 'ticket issued', r.status === 200 && r.json && r.json.ok === true && typeof ticket === 'string' && ticket.length > 10, `status=${r.status}`);
  }

  // 9. WS join WITH ticket succeeds (server enforces captain name — send a spoof)
  {
    try {
      const { ws, init } = await wsJoinOk(`${BASE.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(ticket)}`,
        { t: 'join', name: 'HackerSpoof', faction: 0 });
      const ok = init && init.name === CAPTAIN; // spoofed name must be overridden
      record(9, 'WS join with ticket succeeds (name enforced)', ok, `init.name=${init && init.name}`);
      try { ws.close(); } catch { }
    } catch (e) {
      record(9, 'WS join with ticket succeeds (name enforced)', false, e.message);
    }
  }

  // 10. WS join WITHOUT ticket → closed 4001
  {
    const { code } = await wsWaitClose(`${BASE.replace(/^http/, 'ws')}/ws`);
    record(10, 'WS without ticket → close 4001', code === 4001, `code=${code}`);
  }

  // 11. ticket reuse → 4001
  {
    const r = await post('/api/ticket', {}, globalThis.__cookie);
    const t2 = r.json && r.json.ticket;
    const first = await wsOpenThenClose(`${BASE.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(t2)}`);
    // first connection consumes the ticket; a SECOND use must be rejected 4001
    const second = await wsWaitClose(`${BASE.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(t2)}`);
    record(11, 'ticket reuse → 4001', first === 'opened' && second.code === 4001, `first=${first} second=${second.code}`);
  }

  // 12. expired ticket → 4001 (server must run with TICKET_TTL_MS=1500)
  {
    const r = await post('/api/ticket', {}, globalThis.__cookie);
    const t3 = r.json && r.json.ticket;
    await sleep(1700); // > 1500ms TTL
    const { code } = await wsWaitClose(`${BASE.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(t3)}`);
    record(12, 'expired ticket → 4001', code === 4001, `code=${code} (needs server TICKET_TTL_MS=1500)`);
  }

  // 13. logout → /api/me 401 after
  {
    const lo = await post('/api/logout', {}, globalThis.__cookie);
    const me = await get('/api/me', globalThis.__cookie);
    const ok = lo.status === 200 && lo.json && lo.json.ok === true && me.status === 401;
    record(13, 'logout → /api/me 401 after', ok, `logout=${lo.status} me=${me.status}`);
  }

  // 15 (run before 14 so the login rate-limit window doesn't block it).
  // reset flow: request → read dev-mail token → confirm → login with new password
  {
    const req1 = await post('/api/reset', { email: EMAIL });
    await sleep(150);
    let token = null;
    try {
      const files = fs.readdirSync(DEV_MAIL)
        .filter((f) => f.endsWith('.txt') && f.includes(CAPTAIN))
        .map((f) => path.join(DEV_MAIL, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      const newest = files[0];
      if (newest) {
        const content = fs.readFileSync(newest, 'utf8');
        const m = /token=([A-Za-z0-9._-]+)/.exec(content);
        if (m) token = m[1];
      }
    } catch { /* no dev-mail dir */ }
    let ok = req1.status === 200 && req1.json && req1.json.ok === true && !!token;
    let loginStatus = '-';
    if (ok) {
      const conf = await post('/api/reset/confirm', { token, password: NEW_PASSWORD });
      ok = conf.status === 200 && conf.json && conf.json.ok === true;
      if (ok) {
        const li = await post('/api/login', { user: CAPTAIN, password: NEW_PASSWORD });
        loginStatus = li.status;
        ok = li.status === 200 && li.json && li.json.ok === true;
      }
    }
    record(15, 'reset flow (mail → confirm → login)', ok, `reset=${req1.status} token=${token ? 'found' : 'missing'} login=${loginStatus}`);
    // old password must no longer work
    if (ok) {
      const old = await post('/api/login', { user: CAPTAIN, password: PASSWORD });
      record('15b', 'old password rejected after reset', old.status === 401, `status=${old.status}`);
    }
  }

  // 14. rate limit: 11 rapid login attempts → at least one 429
  {
    let saw429 = false, statuses = [];
    for (let i = 0; i < 11; i++) {
      const r = await post('/api/login', { user: CAPTAIN, password: 'whatever' });
      statuses.push(r.status);
      if (r.status === 429) saw429 = true;
    }
    record(14, 'rate limit: 11 rapid logins → ≥1 429', saw429, `statuses=${statuses.join(',')}`);
  }

  // ----- cleanup -----
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(DB_PATH);
    for (const id of createdAccounts) {
      db.prepare(`DELETE FROM sessions WHERE account_id=?`).run(id);
      db.prepare(`DELETE FROM identities WHERE account_id=?`).run(id);
      db.prepare(`DELETE FROM tickets WHERE account_id=?`).run(id);
      db.prepare(`DELETE FROM players WHERE account_id=?`).run(id);
      db.prepare(`DELETE FROM accounts WHERE id=?`).run(id);
    }
    db.close();
    for (const f of fs.readdirSync(DEV_MAIL)) {
      if (f.includes(CAPTAIN) || f.includes(`other${SFX}`) || f.includes(`Other${SFX}`)) {
        try { fs.unlinkSync(path.join(DEV_MAIL, f)); } catch { }
      }
    }
    console.log(`\ncleanup: removed ${createdAccounts.length} test account(s) + dev-mail files`);
  } catch (e) {
    console.log(`\ncleanup failed: ${e.message}`);
  }

  // summary in canonical order
  const ordered = results.filter((r) => typeof r.n === 'number').sort((a, b) => a.n - b.n);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.log('FAILED: ' + failed.map((f) => `[${f.n}] ${f.name}`).join('; ')); process.exit(1); }
  void ordered;
}

main().catch((e) => { console.error('test harness error:', e); process.exit(1); });