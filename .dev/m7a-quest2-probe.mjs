// M7A — focused repro for the M6 S5 failure "quest 2 (reach layer 2) completes by sailing".
// Spawns its OWN scratch server on port 8911 with TD_DB pointing at a temp file
// (never touches game/game.db — also proves the M7A TD_DB override isolation).
// Fast-forwards a Crown bot to qIdx=2 via SQL while offline (same technique as
// the suite's sqlSetStats), then replays the suite's sail-north loop with full
// telemetry: position, layer, hp, loot, speed, wind, and every server event.
// Usage: node .dev\m7a-quest2-probe.mjs   (exit 0 = quest 2 completed, 1 = not)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ISLANDS, layerAt, triDist } from '../game/shared/world.js';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const GAME_DIR = join(ROOT, 'game');
const SERVER_JS = join(GAME_DIR, 'server', 'server.js');
const PORT = 8911;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'probe-token';
const PASSWORD = 'M7probe!2345';
const TMP_DB = join(__dirname, 'tmp', 'm7a-probe.db');
const SERVER_LOG = join(__dirname, 'm7a-probe-server.log');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- server lifecycle ----------
let serverProc = null;
function startServer() {
  const out = openSync(SERVER_LOG, 'w');
  serverProc = spawn(process.execPath, [SERVER_JS], {
    env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN, TD_DB: TMP_DB },
    stdio: ['ignore', out, out],
    cwd: GAME_DIR,
  });
  serverProc.on('exit', (code) => { if (serverProc) console.log(`[server exited code=${code}]`); });
}
function stopServer() { if (serverProc) { try { serverProc.kill(); } catch { /* noop */ } serverProc = null; } }
async function waitUp(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { await fetch(BASE + '/'); return true; } catch { await sleep(300); }
  }
  return false;
}

// ---------- http ----------
async function post(path, body, cookie) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, headers: res.headers, json };
}
function sessCookie(headers) {
  const sc = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of sc) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}

// ---------- bot client (mirrors the suite's Client, trimmed) ----------
class Bot {
  constructor(label, faction, captain) {
    this.label = label; this.faction = faction; this.captain = captain;
    this.email = `${captain.toLowerCase()}@m7probe.local`;
    this.events = []; this.lastSnap = null; this.ws = null; this.cookie = null;
    this.hp = 100; this.loot = 0; this.px = 0; this.pz = 0; this.h = 0; this.sp = 0; this.ly = 0;
    this.q = [0, 0]; this.wind = null; this.sunkCount = 0; this.reefMsgCount = 0;
  }
  async connect() {
    let r = await post('/api/register', { captain: this.captain, email: this.email, password: PASSWORD });
    if (r.status === 409) r = await post('/api/login', { user: this.captain, password: PASSWORD });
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
      setTimeout(() => { if (!initDone) reject(new Error('init timeout')); }, 8000);
    });
  }
  onMessage(m) {
    if (m.t === 'init') { this.wind = m.weather || null; }
    else if (m.t === 'snap') {
      this.lastSnap = m;
      this.hp = m.hp; this.loot = m.loot;
      this.px = m.px; this.pz = m.pz; this.h = m.h; this.sp = m.sp; this.ly = m.ly;
      if (m.q) this.q = m.q;
    } else if (m.t === 'weath') { this.wind = m.w || this.wind; }
    else if (m.t === 'ev') {
      this.events.push(m.e);
      if (m.e.k === 'sunk') { this.sunkCount++; console.log(`  [t] SUNK at (${this.px.toFixed(0)},${this.pz.toFixed(0)}) layer ${this.ly} hp->respawn`); }
      if (m.e.k === 'zone' && String(m.e.m || '').includes('reef')) this.reefMsgCount++;
      if (m.e.k === 'questDone') console.log(`  [t] questDone id=${m.e.id} qIdx->${m.e.qIdx} at (${this.px.toFixed(0)},${this.pz.toFixed(0)})`);
    }
  }
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  input(th, ru) { this.send({ t: 'input', th, ru }); }
  async disconnect() { if (this.ws) { try { this.ws.close(); } catch { /* noop */ } } await sleep(1200); }
}

// ---------- navigation (same shape as the suite's sailTo) ----------
async function sailTo(c, tx, tz, timeoutMs, arriveR) {
  const t0 = Date.now();
  let lastX = c.px, lastZ = c.pz, stuck = 0;
  while (Date.now() - t0 < timeoutMs) {
    const dx = tx - c.px, dz = tz - c.pz;
    const dist = Math.hypot(dx, dz);
    if (dist < arriveR) { c.input(0, 0); return true; }
    const bearing = Math.atan2(dx, dz);
    const err = angDiff(bearing, c.h);
    c.input(1, clamp(err * 2.2, -1, 1));
    const moved = Math.hypot(c.px - lastX, c.pz - lastZ);
    if (moved < 0.8) {
      stuck++;
      if (stuck >= 8) { c.input(-0.6, clamp(-err * 2.2, -1, 1)); await sleep(600); stuck = 0; }
    } else stuck = 0;
    lastX = c.px; lastZ = c.pz;
    await sleep(140);
  }
  c.input(0, 0);
  return false;
}

// ---------- main ----------
let bot = null;
try {
  rmSync(TMP_DB, { force: true });
  startServer();
  if (!await waitUp()) throw new Error('scratch server never came up — see ' + SERVER_LOG);
  console.log(`scratch server up on ${PORT} (TD_DB=${TMP_DB})`);

  const isl = ISLANDS[0]; // Crown home
  bot = new Bot('P', 0, 'M7APROBE' + Date.now().toString(36).toUpperCase());
  await bot.connect();
  await sleep(700); // let a few snapshots land
  console.log(`joined: name=${bot.lastSnap ? 'ok' : 'no snap'} pos=(${bot.px.toFixed(0)},${bot.pz.toFixed(0)}) q=${JSON.stringify(bot.q)} wind=${JSON.stringify(bot.wind)}`);

  // Fast-forward: disconnect, set qIdx=2 in the quests table (row may not exist yet).
  await bot.disconnect();
  {
    const db = new DatabaseSync(TMP_DB);
    const name = bot.captain;
    const row = db.prepare(`SELECT name FROM players WHERE name=?`).get(name);
    if (!row) throw new Error(`player row ${name} missing after join`);
    db.prepare(`INSERT INTO quests(name,qIdx,qProg) VALUES(?,?,0) ON CONFLICT(name) DO UPDATE SET qIdx=excluded.qIdx,qProg=excluded.qProg`).run(name, 2);
    db.close();
    console.log('fast-forward: quests.qIdx=2 set while offline');
  }
  await bot.connect();
  await sleep(700);
  console.log(`rejoined: q=${JSON.stringify(bot.q)} pos=(${bot.px.toFixed(0)},${bot.pz.toFixed(0)}) layer=${bot.ly} (expect q=[2,0])`);

  // Replay the suite's quest-2 loop: sail north in +500m legs, 45s timeout,
  // re-aim at x=isl.x each leg, until qIdx>=3 or 30 legs / 13 min cap.
  const t0 = Date.now();
  const CAP_MS = 13 * 60 * 1000;
  let leg = 0, done = false;
  let bestZ = bot.pz;
  const tel = setInterval(() => {
    const w = bot.wind || {};
    console.log(`  [tel] t=${((Date.now() - t0) / 1000).toFixed(0)}s pos=(${bot.px.toFixed(0)},${bot.pz.toFixed(0)}) layer=${bot.ly} triDist=${triDist(bot.px, bot.pz).toFixed(0)} hp=${bot.hp} sp=${bot.sp.toFixed(1)} q=${JSON.stringify(bot.q)} loot=${bot.loot} wind=${JSON.stringify(w)} sunk=${bot.sunkCount} reefMsgs=${bot.reefMsgCount}`);
  }, 4000);
  try {
    while (leg < 30 && Date.now() - t0 < CAP_MS && !done) {
      leg++;
      const zBefore = bot.pz;
      const ok = await sailTo(bot, isl.x, bot.pz + 500, 45000, 120);
      bestZ = Math.max(bestZ, bot.pz);
      console.log(`  [leg ${leg}] ${ok ? 'arrived' : 'TIMEOUT'} z ${zBefore.toFixed(0)}->${bot.pz.toFixed(0)} (Δ${(bot.pz - zBefore).toFixed(0)}m) layer=${bot.ly} hp=${bot.hp} q=${JSON.stringify(bot.q)} sunk=${bot.sunkCount}`);
      await sleep(400);
      if (bot.q[0] >= 3) done = true;
    }
  } finally { clearInterval(tel); bot.input(0, 0); }

  console.log('\n=== RESULT ===');
  console.log(`quest 2 completed: ${done}  (legs=${leg}, elapsed=${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  console.log(`q=${JSON.stringify(bot.q)} final pos=(${bot.px.toFixed(0)},${bot.pz.toFixed(0)}) layer=${bot.ly} bestZ=${bestZ.toFixed(0)} (need z<=-3900 for layer 2 from Crown home)`);
  console.log(`sunk=${bot.sunkCount} reefMsgs=${bot.reefMsgCount} events=${bot.events.length}`);
  console.log(`kinds: ${JSON.stringify(bot.events.reduce((a, e) => (a[e.k] = (a[e.k] || 0) + 1, a), {}))}`);
  process.exitCode = done ? 0 : 1;
} catch (e) {
  console.error('PROBE ERROR:', e);
  process.exitCode = 2;
} finally {
  try { if (bot) bot.disconnect(); } catch { /* noop */ }
  stopServer();
  await sleep(400);
}