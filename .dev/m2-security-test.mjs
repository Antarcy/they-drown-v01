// M2 security verification — run against a live server.
// usage: node .dev/m2-security-test.mjs [generatedAdminToken]
import WebSocket from '../game/node_modules/ws/index.js';

const BASE = 'http://localhost:8901';
const WS_URL = 'ws://localhost:8901/ws';
const OLD_TOKEN = 'DROWN-ADMIN-2026';
const RAND_TOKEN = process.argv[2] || '';

const results = [];
const log = (name, pass, detail) => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

// 1. Old hardcoded admin token must be rejected.
{
  const r = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: OLD_TOKEN }),
  });
  const j = await r.json().catch(() => ({}));
  log('old hardcoded admin token rejected', r.status === 403 && j.ok === false, `status=${r.status}`);
}

// 2. Generated token must work and mint a long random session token.
if (RAND_TOKEN) {
  const r = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: RAND_TOKEN }),
  });
  const j = await r.json().catch(() => ({}));
  log('generated admin token accepted', r.status === 200 && j.ok === true, `status=${r.status}`);
  log('session token is long/random (sess-…)', typeof j.token === 'string' && j.token.startsWith('sess-') && j.token.length > 30, `len=${j.token ? j.token.length : 0}`);
} else {
  log('generated admin token accepted', false, 'no token passed as argv[2]');
}

// 3. Origin check on the WebSocket handshake.
function wsConnect(origin) {
  return new Promise((resolve) => {
    const headers = origin ? { Origin: origin } : {};
    const ws = new WebSocket(WS_URL, { headers });
    const t = setTimeout(() => { try { ws.terminate(); } catch {} resolve({ ok: false, why: 'timeout' }); }, 4000);
    ws.on('open', () => { clearTimeout(t); try { ws.close(); } catch {} resolve({ ok: true }); });
    ws.on('error', (e) => { clearTimeout(t); resolve({ ok: false, why: e.message }); });
    ws.on('close', (code) => { clearTimeout(t); resolve({ ok: false, why: 'close ' + code }); });
  });
}
{
  const bad = await wsConnect('http://evil.example.com');
  log('cross-origin WS rejected', !bad.ok, bad.why);
  const good = await wsConnect('http://localhost:8901');
  log('same-origin WS accepted', good.ok, good.why || 'opened');
  const none = await wsConnect(null);
  log('no-origin WS accepted (native tools)', none.ok, none.why || 'opened');
}

// 4. Per-connection rate limit: flood messages, expect the server to drop us.
{
  const ws = new WebSocket(WS_URL, { headers: { Origin: 'http://localhost:8901' } });
  await new Promise((res) => { ws.on('open', res); ws.on('error', res); });
  let closed = false;
  ws.on('close', () => { closed = true; });
  ws.on('error', () => {});
  ws.send(JSON.stringify({ t: 'join', name: 'FloodBot', faction: 0 }));
  for (let i = 0; i < 200; i++) ws.send(JSON.stringify({ t: 'input', th: 0, ru: 0 }));
  await new Promise((r) => setTimeout(r, 1500));
  log('message flood triggers disconnect', closed, closed ? 'closed' : 'still open');
  try { ws.close(); } catch {}
}

const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);