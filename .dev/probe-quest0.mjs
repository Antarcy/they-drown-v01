// Focused diagnostic probe for S5 quest 0 (reach layer 1 by sailing north).
// Spawns the server on 8913, connects ONE Crown bot, sails north in 500 m legs
// exactly like the suite, and logs a per-second telemetry timeline so we can see
// whether the bot sinks, gets stuck, is too slow, or something else.
//
// Usage: node .dev/probe-quest0.mjs [port]
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import net from 'node:net';

import { ISLANDS, triDist, layerAt } from '../game/shared/world.js';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const GAME_DIR = join(ROOT, 'game');
const SERVER_JS = join(GAME_DIR, 'server', 'server.js');
const DB_PATH = join(GAME_DIR, 'game.db');
const PORT = Number(process.argv[2] || 8913);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'm6-test-token';
const PASSWORD = 'M6test!2345';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

async function post(path, body, cookie) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, headers: res.headers, json };
}
function sessCookie(headers) {
  const sc = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of sc) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}

let serverProc = null;
function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    const done = (v) => { clearTimeout(to); s.destroy(); resolve(v); };
    const to = setTimeout(() => done(false), 1200);
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}
function startServer() {
  const out = openSync(join(__dirname, 'probe-server.log'), 'w');
  serverProc = spawn(process.execPath, [SERVER_JS], {
    env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN },
    stdio: ['ignore', out, out], cwd: GAME_DIR,
  });
}
async function waitForServer(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { await fetch(BASE + '/'); return true; } catch { /* */ }
    await sleep(300);
  }
  return false;
}

class Bot {
  constructor(faction, captain) {
    this.faction = faction; this.captain = captain;
    this.email = `${captain.toLowerCase()}@m6test.local`;
    this.ws = null; this.cookie = null; this.accountId = null;
    this.events = []; this.lastSnap = null; this.snapCount = 0;
    this.hp = 100; this.loot = 0; this.px = 0; this.pz = 0; this.h = 0; this.sp = 0; this.ly = 0;
    this.q = [0, 0]; this.dk = -1; this.wind = null; this.name = null;
  }
  async connect() {
    let r = await post('/api/register', { captain: this.captain, email: this.email, password: PASSWORD });
    if (r.status === 409) r = await post('/api/login', { user: this.captain, password: PASSWORD });
    if (r.status !== 201 && r.status !== 200) throw new Error(`auth failed ${r.status} ${JSON.stringify(r.json)}`);
    this.cookie = sessCookie(r.headers);
    this.accountId = r.json && r.json.account ? r.json.account.id : null;
    const t = await post('/api/ticket', {}, this.cookie);
    if (!t.json || !t.json.ticket) throw new Error('ticket failed');
    await this.wsConnect(t.json.ticket);
  }
  wsConnect(ticket) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${ticket}`);
      this.ws = ws;
      ws.on('open', () => ws.send(JSON.stringify({ t: 'join', faction: this.faction })));
      ws.on('message', (data) => {
        let m; try { m = JSON.parse(data.toString()); } catch { return; }
        this.onMessage(m);
        if (m.t === 'init' && !this._initDone) { this._initDone = true; resolve(); }
      });
      ws.on('error', (e) => { if (!this._initDone) reject(e); });
      setTimeout(() => { if (!this._initDone) reject(new Error('init timeout')); }, 8000);
    });
  }
  onMessage(m) {
    if (m.t === 'init') { this.name = m.name; this.wind = m.weather || null; }
    else if (m.t === 'snap') {
      this.lastSnap = m; this.snapCount++;
      this.hp = m.hp; this.loot = m.loot; this.px = m.px; this.pz = m.pz;
      this.h = m.h; this.sp = m.sp; this.ly = m.ly;
      if (m.q) this.q = m.q; if (m.dk != null) this.dk = m.dk;
      if (m.wind) this.wind = m.wind;
    } else if (m.t === 'ev') this.events.push(m.e);
  }
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  input(th, ru) { this.send({ t: 'input', th, ru }); }
  disconnect() { if (this.ws) { try { this.ws.close(); } catch { /* */ } } }
}

async function sailTo(c, tx, tz, timeoutMs, arriveR, log) {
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

async function main() {
  if (await portInUse(PORT)) { console.error(`Port ${PORT} in use.`); process.exit(2); }
  startServer();
  if (!await waitForServer()) { console.error('server never came up'); process.exit(1); }
  console.log('server up on', PORT);

  const captain = 'PROBE' + Date.now().toString(36).toUpperCase();
  const A = new Bot(0, captain);
  await A.connect();
  await sleep(1200); // let a few snapshots arrive + player row be created
  console.log(`connected as ${A.name} faction=${A.faction} pos=(${A.px.toFixed(0)},${A.pz.toFixed(0)}) loot=${A.loot} hp=${A.hp}`);

  // --- seed loot + sails upgrades to match the real suite's A state ---------
  // Real A had loot>0 (from S2 kills => PvE aggression) and sails=5 (from S3).
  // Do it offline: disconnect (server saves), SQL-update, reconnect (server loads).
  A.disconnect();
  await sleep(1200);
  {
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare('UPDATE players SET loot=?, upgrades=? WHERE name=?').run(50, JSON.stringify([0, 5, 0, 0, 0]), captain);
    db.close();
  }
  await A.connect();
  await sleep(1200);
  console.log(`reseeded: loot=${A.loot} (want 50)  pos=(${A.px.toFixed(0)},${A.pz.toFixed(0)}) hp=${A.hp}`);

  const isl = ISLANDS[A.faction];
  console.log(`home island ${JSON.stringify(isl)}`);
  A.send({ t: 'auto', on: false });

  const t0 = Date.now();
  let leg = 0;
  let done = false;
  let evStart = A.events.length;

  // per-second telemetry logger (runs while sailing)
  let lastHp = A.hp;
  const tel = setInterval(() => {
    const distIsl = Math.hypot(A.px - isl.x, A.pz - isl.z);
    const tri = triDist(A.px, A.pz);
    const note = A.hp < lastHp ? '  <-- HIT' : (A.hp > lastHp ? '  <-- heal' : '');
    if (A.hp !== lastHp || Math.floor((Date.now() - t0) / 1000) % 5 === 0) {
      console.log(`   [t=${((Date.now() - t0) / 1000).toFixed(0)}s] pos=(${A.px.toFixed(0)},${A.pz.toFixed(0)}) ` +
        `distIsl=${distIsl.toFixed(0)} tri=${tri.toFixed(0)} layer=${layerAt(A.px, A.pz)} hp=${A.hp} sp=${A.sp.toFixed(1)} q=[${A.q}]${note}`);
    }
    lastHp = A.hp;
    // dump events as they arrive
    const newEv = A.events.slice(evStart);
    evStart = A.events.length;
    for (const e of newEv) console.log(`   ev: ${JSON.stringify(e)}`);
  }, 1000);

  // sail north in 500 m legs (same as the suite's quest 0)
  while (Date.now() - t0 < 240000 && !done) {
    const targetZ = A.pz + 500;
    const ok = await sailTo(A, isl.x, targetZ, 45000, 120, null);
    leg++;
    const distIsl = Math.hypot(A.px - isl.x, A.pz - isl.z);
    console.log(`leg ${leg} ${ok ? 'arrived' : 'TIMEOUT'} t=${((Date.now() - t0) / 1000).toFixed(0)}s ` +
      `pos=(${A.px.toFixed(0)},${A.pz.toFixed(0)}) distIsl=${distIsl.toFixed(0)} tri=${triDist(A.px, A.pz).toFixed(0)} ` +
      `layer=${layerAt(A.px, A.pz)} hp=${A.hp} sp=${A.sp.toFixed(1)} dk=${A.dk} q=[${A.q}] loot=${A.loot}`);
    if (A.q[0] >= 1) { done = true; console.log('QUEST 0 COMPLETE'); }
  }
  clearInterval(tel);

  if (!done) console.log(`TIMEOUT after ${leg} legs — quest 0 NOT complete. q=[${A.q}]`);

  // cleanup
  A.disconnect();
  await sleep(1200);
  try {
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA busy_timeout=5000');
    if (A.accountId) {
      db.prepare('DELETE FROM accounts WHERE id=?').run(A.accountId);
      db.prepare('DELETE FROM identities WHERE account_id=?').run(A.accountId);
      db.prepare('DELETE FROM sessions WHERE account_id=?').run(A.accountId);
      db.prepare('DELETE FROM tickets WHERE account_id=?').run(A.accountId);
    }
    db.prepare('DELETE FROM players WHERE name=?').run(captain);
    db.prepare('DELETE FROM quests WHERE name=?').run(captain);
    db.close();
  } catch (e) { console.log('cleanup err', e.message); }
  if (serverProc) { try { serverProc.kill(); } catch { /* */ } }
  process.exit(done ? 0 : 1);
}

main().catch((e) => { console.error('fatal', e); if (serverProc) { try { serverProc.kill(); } catch { /* */ } } process.exit(1); });