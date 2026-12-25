// Focused S2 stress: repeat the seed->reconnect->kill->lvl cycle N times.
// Usage: node .dev/s2-stress.mjs 8911 [cycles]
// Temporary debugging aid — not part of the committed suite.
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { ISLANDS, xpForLevel } from '../game/shared/world.js';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const GAME_DIR = join(ROOT, 'game');
const SERVER_JS = join(GAME_DIR, 'server', 'server.js');
const DB_PATH = join(GAME_DIR, 'game.db');
const SERVER_LOG = join(__dirname, 's2-stress-server.log');
const PORT = Number(process.argv[2] || 8911);
const CYCLES = Number(process.argv[3] || 8);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'm6-test-token';
const PASSWORD = 'S2stress!2345';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withDb(fn) {
  const db = new DatabaseSync(DB_PATH);
  try { db.exec('PRAGMA busy_timeout=5000'); return fn(db); } finally { db.close(); }
}
function sqlSetStats(name, { level, xp }) {
  withDb((db) => db.prepare('UPDATE players SET level=?, xp=? WHERE name=?').run(level, xp, name));
}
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

let serverProc = null;
function startServer() {
  const out = openSync(SERVER_LOG, 'w');
  serverProc = spawn(process.execPath, [SERVER_JS], {
    env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN },
    stdio: ['ignore', out, out], cwd: GAME_DIR,
  });
}
async function waitForServer(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { await fetch(BASE + '/'); return true; } catch { /* not up */ }
    await sleep(300);
  }
  return false;
}

const SFX = Math.random().toString(36).slice(2, 8).toUpperCase();
const captain = `S2S${SFX}`;
const email = `${captain.toLowerCase()}@m6test.local`;

// minimal bot
const bot = {
  ws: null, cookie: null, events: [], lastSnap: null, init: null,
  onMsg(m) {
    if (m.t === 'init') { this.init = m; }
    else if (m.t === 'snap') { this.lastSnap = m; }
    else if (m.t === 'ev') { this.events.push(m.e); }
  },
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); },
};

async function connect() {
  let r = await post('/api/register', { captain, email, password: PASSWORD });
  if (r.status === 409) r = await post('/api/login', { user: captain, password: PASSWORD });
  if (r.status !== 201 && r.status !== 200) throw new Error('auth failed ' + r.status + ' ' + JSON.stringify(r.json));
  bot.cookie = sessCookie(r.headers);
  const t = await post('/api/ticket', {}, bot.cookie);
  if (!t.json || !t.json.ticket) throw new Error('ticket failed ' + t.status);
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${t.json.ticket}`);
    bot.ws = ws;
    let initDone = false;
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', faction: 0 })));
    ws.on('message', (d) => {
      let m; try { m = JSON.parse(d.toString()); } catch { return; }
      bot.onMsg(m);
      if (m.t === 'init' && !initDone) { initDone = true; resolve(); }
    });
    ws.on('error', (e) => { if (!initDone) reject(e); });
    setTimeout(() => { if (!initDone) reject(new Error('init timeout')); }, 8000);
  });
  // wait for a snapshot
  const t0 = Date.now();
  while (!bot.lastSnap && Date.now() - t0 < 5000) await sleep(50);
}

async function adminSpawn(name, kind, x, z) {
  const lr = await post('/api/login', { token: ADMIN_TOKEN });
  const tok = lr.json && lr.json.token;
  const res = await fetch(BASE + '/api/spawn', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin': tok },
    body: JSON.stringify({ name, kind, x, z }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function bestBeam(bearing, h) {
  const hS = bearing - Math.PI / 2, hP = bearing + Math.PI / 2;
  return Math.abs(angDiff(hS, h)) <= Math.abs(angDiff(hP, h)) ? { hDes: hS, side: 's' } : { hDes: hP, side: 'p' };
}
async function killEnemy(c, targetPred, { timeoutMs = 45000, standOff = 140 } = {}) {
  const t0 = Date.now();
  let lastFire = 0, seen = false, lostAt = 0;
  while (Date.now() - t0 < timeoutMs) {
    const e = c.lastSnap && c.lastSnap.s ? c.lastSnap.s.find(targetPred) : null;
    if (!e) {
      if (!seen) { if (Date.now() - t0 > 8000) { c.send({ t: 'input', th: 0, ru: 0 }); return false; } await sleep(90); continue; }
      if (!lostAt) lostAt = Date.now();
      if (Date.now() - lostAt > 700) { c.send({ t: 'input', th: 0, ru: 0 }); return true; }
      await sleep(90); continue;
    }
    seen = true; lostAt = 0;
    const px = c.lastSnap.px, pz = c.lastSnap.pz, h = c.lastSnap.h;
    const dx = e.x - px, dz = e.z - pz;
    const dist = Math.hypot(dx, dz);
    const bearing = Math.atan2(dx, dz);
    const { hDes, side } = bestBeam(bearing, h);
    const err = angDiff(hDes, h);
    if (dist > standOff + 30) c.send({ t: 'input', th: 1, ru: clamp(angDiff(bearing, h) * 2.2, -1, 1) });
    else {
      c.send({ t: 'input', th: 1, ru: clamp(err * 2.2, -1, 1) });
      if (Math.abs(err) < 0.16 && dist < 250 && Date.now() - lastFire > 1300) {
        c.send({ t: 'fire', dx: dx / dist, dz: dz / dist, side, cannon: 1 });
        lastFire = Date.now();
      }
    }
    await sleep(90);
  }
  c.send({ t: 'input', th: 0, ru: 0 });
  return false;
}

async function main() {
  startServer();
  if (!(await waitForServer())) { console.error('server never came up'); process.exit(2); }
  await connect();
  console.log(`connected as ${captain}; init lv=${bot.init.lv} xp=${bot.init.xp}`);
  const isl = ISLANDS[0];
  let fails = 0;
  for (let i = 0; i < CYCLES; i++) {
    const L = 2 + (i % 9); // vary levels 2..10
    // disconnect
    try { bot.ws.close(); } catch { /* noop */ }
    await sleep(900);
    sqlSetStats(captain, { level: L, xp: xpForLevel(L + 1) - 30 });
    // reconnect
    bot.events = []; bot.lastSnap = null; bot.init = null;
    await connect();
    const initLv = bot.init ? bot.init.lv : null;
    const initXp = bot.init ? bot.init.xp : null;
    const seedOk = initLv === L && initXp === xpForLevel(L + 1) - 30;
    // spawn + kill
    const sx = isl.x + 200, sz = isl.z + 200;
    const sp = await adminSpawn(captain, 'wanderer', sx, sz);
    if (sp.status !== 200) { console.log(`cycle ${i} L=${L}: spawn failed ${JSON.stringify(sp.json)}`); fails++; continue; }
    const evIdx = bot.events.length;
    const killed = await killEnemy(bot, (e) => e.ty === 1, { timeoutMs: 45000, standOff: 140 });
    const lvlEv = bot.events.slice(evIdx).find((e) => e.k === 'lvl');
    const ok = seedOk && killed && !!lvlEv && lvlEv.lv === L + 1;
    if (!ok) fails++;
    console.log(`cycle ${i} L=${L}->${L + 1}: seedOk=${seedOk}(init lv=${initLv} xp=${initXp}) killed=${killed} lvlEv=${lvlEv ? lvlEv.lv : 'none'} => ${ok ? 'PASS' : 'FAIL'}`);
  }
  try { bot.ws.close(); } catch { /* noop */ }
  await sleep(500);
  // cleanup db rows
  try {
    withDb((db) => {
      db.prepare('DELETE FROM players WHERE name=?').run(captain);
      db.prepare('DELETE FROM quests WHERE name=?').run(captain);
      const acct = db.prepare('SELECT id FROM accounts WHERE captain=?').get(captain);
      if (acct) {
        db.prepare('DELETE FROM accounts WHERE id=?').run(acct.id);
        db.prepare('DELETE FROM identities WHERE account_id=?').run(acct.id);
        db.prepare('DELETE FROM sessions WHERE account_id=?').run(acct.id);
        db.prepare('DELETE FROM tickets WHERE account_id=?').run(acct.id);
      }
    });
  } catch (e) { console.log('cleanup: ' + e.message); }
  if (serverProc) { try { serverProc.kill(); } catch { /* noop */ } }
  console.log(`\nS2 STRESS: ${CYCLES - fails}/${CYCLES} cycles passed`);
  process.exit(fails > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); if (serverProc) { try { serverProc.kill(); } catch { /* noop */ } } process.exit(1); });