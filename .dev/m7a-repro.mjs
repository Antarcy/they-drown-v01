// M7A repro: does "join -> SQL fast-forward -> rejoin" (the suite's technique)
// kill the server? The M6 suite server and the quest-2 probe server both died
// with exit code 4294967295 and zero stderr. This repro isolates the sequence:
// fresh DB, crash-wrapped server (port 8916), then join / ff / rejoin / soak,
// with concurrent SQL writes while connected. Everything timestamped.
// Usage: node .dev\m7a-repro.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const GAME_DIR = join(ROOT, 'game');
const WRAP_JS = join(__dirname, 'm7a-crashwrap.mjs');
const PORT = 8916;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'repro-token';
const PASSWORD = 'M7repro!2345';
const TMP_DB = join(__dirname, 'tmp', 'm7a-repro.db');
const SERVER_LOG = join(__dirname, 'm7a-repro-server.log');
const T0 = Date.now();
const stamp = () => `+${((Date.now() - T0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(stamp(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- server lifecycle ----------
let serverProc = null;
let serverGone = false;
function startServer() {
  const out = openSync(SERVER_LOG, 'a');
  serverProc = spawn(process.execPath, [WRAP_JS], {
    env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN, TD_DB: TMP_DB },
    stdio: ['ignore', out, out],
    cwd: GAME_DIR,
  });
  serverProc.on('exit', (code, signal) => {
    serverGone = true;
    log(`SERVER EXITED code=${code} signal=${signal}`);
  });
}
async function waitUp(timeoutMs = 30000) {
  const t = Date.now();
  while (Date.now() - t < timeoutMs) {
    if (serverGone) throw new Error('server died during startup');
    try { await fetch(BASE + '/'); return true; } catch { await sleep(300); }
  }
  return false;
}

// ---------- http ----------
async function post(p, body, cookie) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + p, { method: 'POST', headers, body: JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, headers: res.headers, json };
}
function sessCookie(headers) {
  const sc = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of sc) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}

// ---------- bot client (trimmed probe clone) ----------
class Bot {
  constructor(label, faction) {
    this.label = label; this.faction = faction;
    this.email = `${label.toLowerCase()}@m7repro.local`;
    this.ws = null; this.cookie = null;
    this.px = 0; this.pz = 0; this.h = 0; this.sp = 0; this.ly = 0; this.hp = 100;
    this.q = [0, 0]; this.snaps = 0; this.wind = null;
  }
  async connect() {
    let r = await post('/api/register', { captain: this.label, email: this.email, password: PASSWORD });
    if (r.status === 409) r = await post('/api/login', { user: this.label, password: PASSWORD });
    if (r.status !== 201 && r.status !== 200) throw new Error(`auth failed ${r.status} ${JSON.stringify(r.json)}`);
    this.cookie = sessCookie(r.headers);
    const t = await post('/api/ticket', {}, this.cookie);
    if (!t.json || !t.json.ticket) throw new Error('ticket failed');
    await this.wsConnect(t.json.ticket);
  }
  wsConnect(ticket) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${ticket}`);
      this.ws = ws;
      let initDone = false;
      ws.on('open', () => ws.send(JSON.stringify({ t: 'join', faction: this.faction })));
      ws.on('message', (data) => {
        let m; try { m = JSON.parse(data.toString()); } catch { return; }
        this.onMessage(m);
        if (m.t === 'init' && !initDone) { initDone = true; resolve(); }
      });
      ws.on('error', (e) => { if (!initDone) reject(e); });
      ws.on('close', () => { if (!initDone) reject(new Error('ws closed before init')); });
      setTimeout(() => { if (!initDone) reject(new Error('init timeout')); }, 8000);
    });
  }
  onMessage(m) {
    if (m.t === 'init') { this.wind = m.weather || null; }
    else if (m.t === 'snap') {
      this.snaps++;
      this.px = m.px; this.pz = m.pz; this.h = m.h; this.sp = m.sp; this.ly = m.ly; this.hp = m.hp;
      if (m.q) this.q = m.q;
    } else if (m.t === 'weath') { this.wind = m.w || this.wind; }
  }
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  input(th, ru) { this.send({ t: 'input', th, ru }); }
  async disconnect() { if (this.ws) { try { this.ws.close(); } catch { /* noop */ } } await sleep(1500); }
}

// ---------- SQL fast-forward (same statement shape as the suite's sqlSetStats) ----------
function sqlFastForward(name) {
  const db = new DatabaseSync(TMP_DB);
  try {
    db.prepare('INSERT INTO quests(name,qIdx,qProg) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET qIdx=excluded.qIdx,qProg=excluded.qProg')
      .run(name, 2, 0);
    const r = db.prepare('SELECT name,qIdx,qProg FROM quests WHERE name=?').get(name);
    log('SQL ff applied:', JSON.stringify(r));
  } finally { db.close(); }
}
function sqlTouch(name) {
  const db = new DatabaseSync(TMP_DB);
  try {
    db.prepare('INSERT INTO quests(name,qIdx,qProg) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET qProg=excluded.qProg')
      .run(name, 2, Math.floor(Math.random() * 3));
  } finally { db.close(); }
}

// ---------- main ----------
async function main() {
  rmSync(TMP_DB, { force: true });
  rmSync(SERVER_LOG, { force: true });
  startServer();
  log(`server spawning on ${PORT} (TD_DB=${TMP_DB})`);
  if (!await waitUp()) { log('FAIL: server never came up — see ' + SERVER_LOG); process.exitCode = 2; return; }
  log('server up');

  const bot = new Bot('ReproCap', 0);
  await bot.connect();
  log(`joined pos=(${bot.px.toFixed(1)},${bot.pz.toFixed(1)}) q=${JSON.stringify(bot.q)} wind=${bot.wind && bot.wind.state}`);

  // phase 1: sail forward 20s, prove movement + snapshots
  const t1 = Date.now();
  while (Date.now() - t1 < 20000) { bot.input(1, 0); await sleep(200); }
  bot.input(0, 0);
  log(`phase1 done pos=(${bot.px.toFixed(1)},${bot.pz.toFixed(1)}) sp=${bot.sp.toFixed(1)} snaps=${bot.snaps} serverGone=${serverGone}`);

  // phase 2: disconnect + SQL fast-forward (the suspect sequence)
  await bot.disconnect();
  log('disconnected; applying SQL fast-forward qIdx=2');
  sqlFastForward('ReproCap');

  // phase 3: rejoin + 90s telemetry with concurrent SQL writes every 10s
  await bot.connect();
  log(`rejoined q=${JSON.stringify(bot.q)} (expect [2,0]) pos=(${bot.px.toFixed(1)},${bot.pz.toFixed(1)})`);
  const t3 = Date.now();
  let lastSql = 0;
  while (Date.now() - t3 < 90000) {
    if (serverGone) { log('SERVER DIED during phase 3'); break; }
    bot.input(1, 0.1);
    if (Date.now() - lastSql > 10000) { lastSql = Date.now(); try { sqlTouch('ReproCap'); log('sql touch ok'); } catch (e) { log('sql touch FAILED:', e.message); } }
    await sleep(2000);
    log(`  tel pos=(${bot.px.toFixed(1)},${bot.pz.toFixed(1)}) sp=${bot.sp.toFixed(1)} layer=${bot.ly} q=${JSON.stringify(bot.q)} snaps=${bot.snaps}`);
  }
  bot.input(0, 0);

  // phase 4: 60s idle soak (no input, no SQL) — watch for late death
  const t4 = Date.now();
  while (Date.now() - t4 < 60000) {
    if (serverGone) { log('SERVER DIED during phase 4'); break; }
    await sleep(5000);
    log(`  soak pos=(${bot.px.toFixed(1)},${bot.pz.toFixed(1)}) snaps=${bot.snaps}`);
  }

  log(`RESULT: serverGone=${serverGone} snaps=${bot.snaps} q=${JSON.stringify(bot.q)} pos=(${bot.px.toFixed(1)},${bot.pz.toFixed(1)})`);
  try { bot.ws && bot.ws.close(); } catch { /* noop */ }
  await sleep(500);
  if (serverProc && !serverGone) { serverProc.kill(); log('server killed (clean shutdown of repro)'); }
  await sleep(500);
}

main().catch((e) => { log('FATAL:', e && e.stack || e); try { serverProc && serverProc.kill(); } catch { /* noop */ } process.exitCode = 1; });