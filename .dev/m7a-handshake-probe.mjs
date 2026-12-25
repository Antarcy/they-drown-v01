// M7A — manual WS handshake probe: what exactly answers 400 on /ws?
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import http from 'node:http';
import { rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));
const __dirname = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = join(__dirname, '..', 'game');
const PORT = 8912;
const TMP_DB = join(__dirname, 'tmp', 'm7a-handshake.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

rmSync(TMP_DB, { force: true });
const out = openSync(join(__dirname, 'm7a-handshake-server.log'), 'w');
const srv = spawn(process.execPath, [join(GAME_DIR, 'server', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN: 'hs-token', TD_DB: TMP_DB },
  stdio: ['ignore', out, out], cwd: GAME_DIR,
});
try {
  for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch { await sleep(300); } }
  const BASE = `http://127.0.0.1:${PORT}`;
  // register
  let res = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ captain: 'HSProbe1', email: 'hsprobe@x.local', password: 'Hsprobe!2345' }) });
  console.log('register:', res.status);
  const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookie = cookies.find((c) => c.startsWith('td_sess='))?.split(';')[0];
  console.log('cookie:', cookie ? 'yes' : 'NO');
  res = await fetch(BASE + '/api/ticket', { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie || '' }, body: '{}' });
  const tj = await res.json();
  console.log('ticket:', res.status, JSON.stringify(tj).slice(0, 120));
  const ticket = tj.ticket;
  // raw upgrade request — show full response
  await new Promise((resolve) => {
    const key = Buffer.from(Math.random().toString(36).slice(2)).toString('base64') + '==';
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/ws?ticket=' + ticket, method: 'GET',
      headers: {
        'Connection': 'Upgrade', 'Upgrade': 'websocket',
        'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13',
      },
    }, (r) => {
      let body = '';
      r.on('data', (d) => (body += d));
      r.on('end', () => { console.log('RAW upgrade response:', r.statusCode, JSON.stringify(r.headers).slice(0, 200), 'body=', body.slice(0, 200)); resolve(); });
    });
    req.on('error', (e) => { console.log('RAW upgrade error:', e.message); resolve(); });
    req.end();
  });
  // ws client attempt
  try {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${ticket}`);
      ws.on('open', () => { console.log('ws client: OPEN'); ws.close(); resolve(); });
      ws.on('error', (e) => { console.log('ws client error:', e.message); reject(e); });
      setTimeout(() => reject(new Error('timeout')), 5000);
    });
  } catch { /* logged */ }
} finally {
  srv.kill();
}