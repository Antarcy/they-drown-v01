// M7A — instrumented server run: logs every /ws upgrade request's headers and
// the exact HTTP response written when the handshake fails. Runs the REAL
// server.js unchanged (imported), only wrapping http.createServer to observe.
import http from 'node:http';
import { rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = join(__dirname, '..', '..', 'game');
const PORT = 8913;
const TMP_DB = join(__dirname, 'm7a-instr.db'); // __dirname IS .dev\tmp already
rmSync(TMP_DB, { force: true });

const origCreate = http.createServer;
http.createServer = function (...args) {
  const srv = origCreate.apply(http, args);
  const origOn = srv.on.bind(srv);
  srv.on = function (ev, fn) {
    if (ev === 'upgrade' && typeof fn === 'function') {
      const wrapped = function (req, sock, head) {
        console.log('[upgrade]', req.method, req.url);
        console.log('[upgrade headers]', JSON.stringify(req.headers));
        // observe what gets written back on this socket
        const origWrite = sock.write.bind(sock);
        sock.write = function (chunk, ...rest) {
          try { console.log('[sock.write]', String(chunk).slice(0, 160).replace(/\r\n/g, '|')); } catch { /* noop */ }
          return origWrite(chunk, ...rest);
        };
        return fn.call(this, req, sock, head);
      };
      return origOn.call(this, ev, wrapped);
    }
    return origOn.call(this, ev, fn);
  };
  srv.on('clientError', (e, socket) => {
    console.log('[clientError]', e.code, e.message, 'socketWritable=', socket.writable);
  });
  const origEmit = srv.emit.bind(srv);
  srv.emit = function (ev, ...rest) {
    if (ev === 'request') {
      const req = rest[0];
      if (req && req.url && req.url.startsWith('/ws')) console.log('[request event too!]', req.method, req.url, 'upgrade=', req.upgrade);
    }
    return origEmit(ev, ...rest);
  };
  return srv;
};

process.env.PORT = String(PORT);
process.env.ADMIN_TOKEN = 'instr-token';
process.env.TD_DB = TMP_DB;
process.chdir(GAME_DIR);
const { pathToFileURL } = await import('node:url');
await import(pathToFileURL(join(GAME_DIR, 'server', 'server.js')).href);

// wait for listen, then do register → ticket → ws client attempt
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/'); break; } catch { await sleep(300); } }
const { createRequire } = await import('node:module');
const require = createRequire(import.meta.url);
const WebSocket = require(join(GAME_DIR, 'node_modules', 'ws'));

let res = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ captain: 'InstrP1', email: 'instrp@x.local', password: 'Instrp!2345' }) });
console.log('register:', res.status);
const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).find((c) => c.startsWith('td_sess='))?.split(';')[0];
res = await fetch(BASE + '/api/ticket', { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie || '' }, body: '{}' });
const ticket = (await res.json()).ticket;
console.log('ticket ok');
try {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${ticket}`);
    ws.on('open', () => { console.log('WS OPEN'); ws.close(); resolve(); });
    ws.on('error', (e) => { console.log('WS ERROR:', e.message); reject(e); });
    setTimeout(() => reject(new Error('timeout')), 6000);
  });
} catch { /* logged */ }
await sleep(300);
process.exit(0);