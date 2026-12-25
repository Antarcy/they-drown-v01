// M7A — handshake probe v2: capture the exact 400 body the ws client receives,
// with a valid raw key control and fresh tickets for every attempt.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import http from 'node:http';
import crypto from 'node:crypto';
import { rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));
const __dirname = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = join(__dirname, '..', 'game');
const PORT = 8914;
const TMP_DB = join(__dirname, 'tmp', 'm7a-hs2.db');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

rmSync(TMP_DB, { force: true });
const out = openSync(join(__dirname, 'm7a-hs2-server.log'), 'w');
const srv = spawn(process.execPath, [join(GAME_DIR, 'server', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN: 'hs2-token', TD_DB: TMP_DB },
  stdio: ['ignore', out, out], cwd: GAME_DIR,
});
try {
  for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch { await sleep(300); } }
  const BASE = `http://127.0.0.1:${PORT}`;
  async function freshTicket() {
    const cap = 'HS2' + Math.random().toString(36).slice(2, 8).toUpperCase();
    let res = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ captain: cap, email: cap.toLowerCase() + '@x.local', password: 'Hs2probe!2345' }) });
    if (res.status !== 201) { console.log('register unexpected', res.status, await res.text()); }
    const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).find((c) => c.startsWith('td_sess='))?.split(';')[0];
    res = await fetch(BASE + '/api/ticket', { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie || '' }, body: '{}' });
    const tj = await res.json();
    if (!tj.ticket) { console.log('ticket unexpected', res.status, JSON.stringify(tj)); return null; }
    return tj.ticket;
  }

  // attempt 1: ws client, capture unexpected-response body
  {
    const ticket = await freshTicket();
    console.log('attempt1 ticket:', ticket ? 'ok' : 'MISSING');
    await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${ticket}`);
      ws.on('unexpected-response', (req, res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => {
          console.log('attempt1 RESPONSE:', res.statusCode, JSON.stringify(res.headers), 'body=', JSON.stringify(body));
          resolve();
        });
      });
      ws.on('open', () => { console.log('attempt1 OPEN'); ws.close(); resolve(); });
      ws.on('error', (e) => { console.log('attempt1 error event:', e.message); });
      setTimeout(resolve, 6000);
    });
  }
  // attempt 2: raw upgrade with VALID key (control)
  {
    const ticket = await freshTicket();
    await new Promise((resolve) => {
      const key = crypto.randomBytes(16).toString('base64');
      const req = http.request({
        host: '127.0.0.1', port: PORT, path: '/ws?ticket=' + ticket, method: 'GET',
        headers: { 'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' },
      }, (r) => {
        let body = '';
        r.on('data', (d) => (body += d));
        r.on('end', () => { console.log('attempt2(raw valid key) RESPONSE:', r.statusCode, 'body=', JSON.stringify(body.slice(0, 120))); resolve(); });
      });
      req.on('upgrade', (res, socket, head) => { console.log('attempt2(raw valid key) UPGRADED 101'); socket.destroy(); resolve(); });
      req.on('error', (e) => { console.log('attempt2 error:', e.message); resolve(); });
      req.end();
    });
  }
} finally {
  srv.kill();
}