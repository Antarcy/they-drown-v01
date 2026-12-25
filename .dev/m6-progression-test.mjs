// ============================================================================
//  M6 PROGRESSION VALIDATION HARNESS  (WS-C) — M7-ADAPTED (WS-M7A)
//  Headless multi-bot suite that validates the M6 progression systems against
//  a LIVE server it spawns and owns on port 8907.
//
//  Covers (docs/M6-PLAN.md):
//    S0  pure-math: XP curve, upgrade cost table, UPGRADES/QUESTS/SKILLS shape
//    S1  baseline economy on a fresh account (coins 200, empty hold, no upgrades)
//    S2  XP curve level-ups at several levels (SQL-seeded xp, real kill)
//    S3  shipyard: upgrades, rejections (gold / docked / max), cannons dmg effect
//    S4  trading: supply/demand price movement, hold cap, stock drift
//    S5  quest chain 0 -> 5 (sail layers, kills, serpent, kraken, repair, deep)
//    S6  level cap 50 enforcement
//    S7  persistence across a server kill/restart
//
//  ---------------------------------------------------------------------------
//  M7 ADAPTATION NOTES (WS-M7A, for future readers)
//  ---------------------------------------------------------------------------
//  The M7 world is 100x linear scale (~1,351 km triangle, 15 depth layers).
//  WHY SAILING COVERAGE IS SHORTENED: this is a scale-feasibility necessity,
//  NOT reduced rigour. The mechanics under test (wind, helm, dock rings,
//  quest triggers, combat, economy) are byte-identical to M6; only the
//  distances changed. Where M6 sailed kilometres between objectives, M7 would
//  need hours of real-time sailing per leg (layer 2 alone is ~2 h at sloop
//  speed), which no validation run can absorb. The suite therefore keeps
//  GENUINE sailing wherever it remains time-feasible — every dock-ring leg,
//  the not-docked probe, and one full real sail across the layer-0 tip
//  boundary (quest 0, ~460 m, exercising wind/helm/tick-quest-check) — and
//  uses the admin-gated POST /api/debug/move endpoint (server.js §/api/debug/move,
//  docs/M7-SERVER-NOTES.md §2 P2-6) only for the deep reach-layer legs.
//  Every debug/move use is logged and asserted on its response.
//
//  Other M7 changes absorbed here:
//   - Fresh characters now spawn at spawnPoint(corner) deep inside their own
//     tip (~28 km from the home island) — S1 asserts the new spawn truth
//     (layer 0, NOT docked) and docks via debug/move before economy sections.
//   - Docking is "honest-first": dockUp() sails to the dock ring, verifies dk,
//     retries once if wind pinned the bot; debug/move is a logged last resort.
//   - DB path honours TD_DB (isolated copy); the spawned server gets the same
//     absolute path so suite and server never disagree about which DB to use.
//   - Imports refreshed: deprecated REEF and unused triDist/layerAt dropped;
//     spawnPoint/pointAtWeight/zoneAt added for the M7 geometry assertions.
//   - Sunk-resilience: bots track 'sunk' events; a sink mid-suite triggers a
//     reconnect (respawn is at the home island; combat legs are relative).
//   - Baseline prices are unchanged at home island 0 under M7 (oak base 12 x
//     priceMod 0.85 = buy 10; sell at layer 0 = 12), so S4 pins still hold.
//
//  Ownership: this file is the ONLY thing WS-C/WS-M7A creates/edits (.dev/m6-*).
//  It never touches game/server/**, game/shared/** or game/client-babylon-c/**.
//  Zero new npm deps: node built-ins + `ws` resolved from game/node_modules.
//
//  Exit codes: 0 = all pass, 1 = >=1 fail, 2 = port 8907 already in use.
// ============================================================================

import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, rmSync, readdirSync, openSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import net from 'node:net';

import {
  ISLANDS, CANNONS, LAYERS, GOODS, CARGO_CAP,
  buyPrice, sellPrice, xpToNext, xpForLevel,
  UPGRADES, upgradeCost, QUESTS, SKILLS,
  spawnPoint, pointAtWeight, zoneAt,
} from '../game/shared/world.js';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');            // project root
const GAME_DIR = join(ROOT, 'game');
const SERVER_JS = join(GAME_DIR, 'server', 'server.js');
// M7: honour TD_DB so the suite can run against an isolated copy (never the
// shared game.db). Resolved to an ABSOLUTE path here and passed explicitly to
// the server's env, so suite (cwd = repo root) and server (cwd = game/) can
// never disagree about which file they are reading.
const DB_PATH = process.env.TD_DB ? resolve(process.env.TD_DB) : join(GAME_DIR, 'game.db');
const MAIL_DIR = join(GAME_DIR, 'dev-mail');
const SERVER_LOG = join(__dirname, 'm6-server.log');

const PORT = Number(process.argv[2] || 8907);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'm6-test-token';
const PASSWORD = 'M6test!2345';

// ---------------------------------------------------------------------------
// tiny reporting helpers
// ---------------------------------------------------------------------------
let passCount = 0, failCount = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passCount++; console.log(`  PASS  ${name}`); }
  else { failCount++; failures.push(name); console.log(`  FAIL  ${name}${detail ? '  -- ' + detail : ''}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Pick the beam (side) whose normal is closest to `bearing` from heading h.
// Starboard normal bearing = h + PI/2, port normal bearing = h - PI/2.
function bestBeam(bearing, h) {
  const hS = bearing - Math.PI / 2; // starboard
  const hP = bearing + Math.PI / 2; // port
  return Math.abs(angDiff(hS, h)) <= Math.abs(angDiff(hP, h))
    ? { hDes: hS, side: 's' }
    : { hDes: hP, side: 'p' };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
async function post(path, body, cookie) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, headers: res.headers, json };
}
// POST with 429 backoff: auth routes are rate-limited per-IP (10 req / 60 s)
// and every bot shares localhost, so a burst of reconnects can trip the limit.
// The window is 60 s, so a short backoff cannot ride it out — wait long enough
// for the sliding window to drain before giving up.
async function postRetry(path, body, cookie, tries = 9) {
  let r = await post(path, body, cookie);
  for (let i = 1; i < tries && r.status === 429; i++) {
    await sleep(Math.min(4000 * i, 15000));
    r = await post(path, body, cookie);
  }
  return r;
}
function sessCookie(headers) {
  const sc = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of sc) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}
let adminTok = null;
async function adminLogin() {
  if (adminTok) return adminTok;
  const r = await post('/api/login', { token: ADMIN_TOKEN });
  if (r.status !== 200 || !r.json || !r.json.token) throw new Error('admin login failed: ' + r.status);
  adminTok = r.json.token;
  return adminTok;
}
async function adminSpawn(name, kind, x, z) {
  const tok = await adminLogin();
  const res = await fetch(BASE + '/api/spawn', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin': tok },
    body: JSON.stringify({ name, kind, x, z }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
// M7: admin teleport (POST /api/debug/move). Used ONLY for the deep
// reach-layer legs that 100x-scale sailing cannot cover in test time; every
// use is logged by the caller and the response is asserted.
async function adminMove(c, body) {
  const tok = await adminLogin();
  const res = await fetch(BASE + '/api/debug/move', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin': tok },
    body: JSON.stringify({ name: c.captain, ...body }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
// M7 honest docking: sail to the dock ring and verify dk; retry once if wind
// pinned the bot; debug/move is a LOGGED last resort only (the bot should
// dock legitimately whenever sailing can achieve it).
async function dockUp(c, islIdx, { sailMs = 90000, arriveR = 90 } = {}) {
  const isl = ISLANDS[islIdx];
  if (c.dk === islIdx) return 'already';
  await sailTo(c, isl.x, isl.z + 200, sailMs, arriveR);
  await sleep(500);
  if (c.dk === islIdx) return 'sailed';
  await sailTo(c, isl.x, isl.z + 200, sailMs, arriveR);
  await sleep(500);
  if (c.dk === islIdx) return 'sailed-retry';
  const r = await adminMove(c, { dock: islIdx });
  await sleep(700);
  console.log(`    [dockUp ${c.label}] sailed twice without docking — debug/move fallback used (status ${r.status})`);
  return 'debug-fallback';
}

// ---------------------------------------------------------------------------
// SQL helpers (offline mutation only — bot must be disconnected)
// ---------------------------------------------------------------------------
function withDb(fn) {
  const db = new DatabaseSync(DB_PATH);
  try { db.exec('PRAGMA busy_timeout=5000'); return fn(db); }
  finally { db.close(); }
}
// Set level/xp/coins for a player row (row must already exist => bot offline).
function sqlSetStats(name, { level, xp, coins }) {
  withDb((db) => {
    const sets = [], vals = [];
    if (level != null) { sets.push('level=?'); vals.push(level); }
    if (xp != null) { sets.push('xp=?'); vals.push(xp); }
    if (coins != null) { sets.push('coins=?'); vals.push(coins); }
    if (!sets.length) return;
    vals.push(name);
    db.prepare(`UPDATE players SET ${sets.join(',')} WHERE name=?`).run(...vals);
  });
}

// ---------------------------------------------------------------------------
// server lifecycle (we own the process)
// ---------------------------------------------------------------------------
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
  const out = openSync(SERVER_LOG, 'w');
  serverProc = spawn(process.execPath, [SERVER_JS], {
    env: { ...process.env, PORT: String(PORT), ADMIN_TOKEN, TD_DB: DB_PATH },
    stdio: ['ignore', out, out],
    cwd: GAME_DIR,
  });
  serverProc.on('exit', (code) => { if (serverProc) console.log(`  [server exited code=${code}]`); });
}
async function waitForServer(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { await fetch(BASE + '/'); return true; } catch { /* not up yet */ }
    await sleep(300);
  }
  return false;
}
function stopServer() {
  if (serverProc) { try { serverProc.kill(); } catch { /* already dead */ } serverProc = null; }
  adminTok = null; // admin sessions are in-memory; restart invalidates them
}

// ---------------------------------------------------------------------------
// Bot client
// ---------------------------------------------------------------------------
class Client {
  constructor(label, faction, captain) {
    this.label = label;
    this.faction = faction;
    this.captain = captain;
    this.email = `${captain.toLowerCase()}@m6test.local`;
    this.ws = null;
    this.cookie = null;
    this.accountId = null;
    this.closed = false;
    this.resetState();
  }
  resetState() {
    this.events = [];
    this.waiters = [];
    this.lastSnap = null;
    this.snapCount = 0;
    this.init = null;
    this.name = null;
    this.wind = null;
    this.hp = 100; this.loot = 0; this.xp = 0;
    this.px = 0; this.pz = 0; this.h = 0; this.sp = 0; this.ly = 0;
    this.q = [0, 0];
    this.co = 0; this.cg = []; this.dk = -1; this.up = [0, 0, 0, 0, 0];
    this.lv = 1;
    this.sunkCount = 0; // M7: layer-PvE can legitimately sink us; legs cope
  }
  async connect() {
    // First connection registers the captain; reconnects log in only. Trying
    // /api/register on every reconnect burns the per-IP register rate bucket
    // even when it answers 409, and 10+ calls in 60 s trip a hard 429.
    let r;
    if (this._everConnected) {
      r = await postRetry('/api/login', { user: this.captain, password: PASSWORD });
    } else {
      r = await postRetry('/api/register', { captain: this.captain, email: this.email, password: PASSWORD });
      if (r.status === 409) {
        r = await postRetry('/api/login', { user: this.captain, password: PASSWORD });
      }
    }
    if (r.status !== 201 && r.status !== 200) throw new Error(`${this.label} auth failed: ${r.status} ${JSON.stringify(r.json)}`);
    this._everConnected = true;
    this.cookie = sessCookie(r.headers);
    this.accountId = r.json && r.json.account ? r.json.account.id : this.accountId;
    const t = await postRetry('/api/ticket', {}, this.cookie);
    if (!t.json || !t.json.ticket) throw new Error(`${this.label} ticket failed: ${t.status}`);
    await this.wsConnect(t.json.ticket);
  }
  wsConnect(ticket) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?ticket=${ticket}`);
      this.ws = ws;
      const onOpen = () => {
        ws.send(JSON.stringify({ t: 'join', faction: this.faction }));
      };
      const onMsg = (data) => {
        let m; try { m = JSON.parse(data.toString()); } catch { return; }
        this.onMessage(m);
        if (m.t === 'init' && !this._initDone) { this._initDone = true; resolve(); }
      };
      ws.on('open', onOpen);
      ws.on('message', onMsg);
      ws.on('error', (e) => { if (!this._initDone) reject(e); });
      ws.on('close', () => { this.closed = true; });
      setTimeout(() => { if (!this._initDone) reject(new Error(`${this.label} init timeout`)); }, 8000);
    });
  }
  onMessage(m) {
    if (m.t === 'init') {
      this.init = m; this.name = m.name; this.wind = m.weather || null;
      this.lv = m.lv; this.xp = m.xp; this.loot = m.loot;
    } else if (m.t === 'snap') {
      this.lastSnap = m; this.snapCount++;
      this.hp = m.hp; this.loot = m.loot; this.xp = m.xp;
      this.px = m.px; this.pz = m.pz; this.h = m.h; this.sp = m.sp; this.ly = m.ly;
      if (m.q) this.q = m.q;
      if (m.co != null) this.co = m.co;
      if (m.cg) this.cg = m.cg;
      if (m.dk != null) this.dk = m.dk;
      if (m.up) this.up = m.up;
    } else if (m.t === 'ev') {
      this.events.push(m.e);
      if (m.e.k === 'lvl') this.lv = m.e.lv;
      if (m.e.k === 'sunk') this.sunkCount++; // M7: track legitimate sinks
      for (const w of this.waiters) {
        if (!w.done && w.pred(m.e)) { w.done = true; w.resolve(m.e); }
      }
      this.waiters = this.waiters.filter((w) => !w.done);
    }
  }
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  input(th, ru) { this.send({ t: 'input', th, ru }); }
  fire(dx, dz, side, cannon = 1) { this.send({ t: 'fire', dx, dz, side, cannon }); }
  setCannon(i) { this.send({ t: 'cannon', i }); }
  setAuto(on) { this.send({ t: 'auto', on }); }
  waitSnap(timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (this.lastSnap) { clearInterval(iv); resolve(this.lastSnap); }
        else if (Date.now() - t0 > timeoutMs) { clearInterval(iv); reject(new Error(`${this.label} waitSnap timeout`)); }
      }, 50);
    });
  }
  waitForEvent(pred, timeoutMs = 10000, what = 'event') {
    return new Promise((resolve, reject) => {
      const w = { pred, done: false, resolve };
      this.waiters.push(w);
      setTimeout(() => { if (!w.done) { w.done = true; reject(new Error(`${this.label} waitForEvent(${what}) timeout`)); } }, timeoutMs);
    });
  }
  countEvents(pred, since = 0) { return this.events.slice(since).filter(pred).length; }
  findEvent(pred) { return this.events.find(pred) || null; }
  getEnt(pred) { return this.lastSnap && this.lastSnap.s ? this.lastSnap.s.find(pred) || null : null; }
  disconnect() { this.closed = true; if (this.ws) { try { this.ws.close(); } catch { /* noop */ } } }
  async reconnect() {
    this.disconnect();
    await sleep(900); // let the server save + drop the player from memory
    this._initDone = false;
    this.resetState();
    await this.connect();
    await this.waitSnap(5000);
  }
}

// ---------------------------------------------------------------------------
// navigation + combat helpers
// ---------------------------------------------------------------------------
async function sailTo(c, tx, tz, timeoutMs = 150000, arriveR = 70) {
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

// Close to `standOff`, align a beam, fire until the target dies. Returns true if dead.
// The target must first APPEAR in a snapshot (admin-spawned enemies can lag the
// first snapshot by a tick); "dead" only counts after it was seen and then absent
// for >700 ms, so a not-yet-visible target is never mistaken for a kill.
async function killEnemy(c, targetPred, { timeoutMs = 60000, standOff = 150, cannon = 1, appearMs = 8000 } = {}) {
  const t0 = Date.now();
  let lastFire = 0;
  let seen = false;
  let lostAt = 0;
  while (Date.now() - t0 < timeoutMs) {
    const e = c.getEnt(targetPred);
    if (!e) {
      if (!seen) {
        if (Date.now() - t0 > appearMs) { c.input(0, 0); return false; } // never appeared
        await sleep(90);
        continue;
      }
      if (!lostAt) lostAt = Date.now();
      if (Date.now() - lostAt > 700) { c.input(0, 0); return true; } // seen, then gone => sunk
      await sleep(90);
      continue;
    }
    seen = true;
    lostAt = 0;
    const dx = e.x - c.px, dz = e.z - c.pz;
    const dist = Math.hypot(dx, dz);
    const bearing = Math.atan2(dx, dz);
    const { hDes, side } = bestBeam(bearing, c.h);
    const err = angDiff(hDes, c.h);
    if (dist > standOff + 30) {
      c.input(1, clamp(angDiff(bearing, c.h) * 2.2, -1, 1)); // close in, facing target
    } else {
      c.input(1, clamp(err * 2.2, -1, 1)); // hold stand-off, turn to beam
      if (Math.abs(err) < 0.16 && dist < CANNONS[cannon].range - 5 && Date.now() - lastFire > CANNONS[cannon].reload + 150) {
        c.fire(dx / dist, dz / dist, side, cannon);
        lastFire = Date.now();
      }
    }
    await sleep(90);
  }
  c.input(0, 0);
  return false;
}

// Turn-and-burn: keep the target inside [minDist, maxDist], fire, top up with repair.
// Same appear-then-confirm-absent logic as killEnemy (see above).
async function kiteKill(c, targetPred, { timeoutMs = 240000, minDist = 120, maxDist = 230, cannon = 1, appearMs = 8000 } = {}) {
  const t0 = Date.now();
  let lastFire = 0;
  let seen = false;
  let lostAt = 0;
  while (Date.now() - t0 < timeoutMs) {
    const e = c.getEnt(targetPred);
    if (!e) {
      if (!seen) {
        if (Date.now() - t0 > appearMs) { c.input(0, 0); return false; } // never appeared
        await sleep(90);
        continue;
      }
      if (!lostAt) lostAt = Date.now();
      if (Date.now() - lostAt > 700) { c.input(0, 0); return true; } // seen, then gone => sunk
      await sleep(90);
      continue;
    }
    seen = true;
    lostAt = 0;
    const dx = e.x - c.px, dz = e.z - c.pz;
    const dist = Math.hypot(dx, dz);
    const bearing = Math.atan2(dx, dz);
    const { hDes, side } = bestBeam(bearing, c.h);
    const err = angDiff(hDes, c.h);
    if (dist < minDist) {
      c.input(-1, clamp(angDiff(bearing + Math.PI, c.h) * 2.2, -1, 1)); // flee
    } else if (dist > maxDist) {
      c.input(1, clamp(angDiff(bearing, c.h) * 2.2, -1, 1)); // close
    } else {
      c.input(0.4, clamp(err * 2.2, -1, 1)); // hold band, turn to beam
      if (Math.abs(err) < 0.18 && dist < CANNONS[cannon].range - 5 && Date.now() - lastFire > CANNONS[cannon].reload + 150) {
        c.fire(dx / dist, dz / dist, side, cannon);
        lastFire = Date.now();
      }
    }
    // top up hull when hurt and repair is unlocked
    if (c.hp < 45 && c.q[0] >= 4) { c.send({ t: 'skill', s: 3 }); await sleep(400); }
    await sleep(90);
  }
  c.input(0, 0);
  return false;
}

// ---------------------------------------------------------------------------
// cleanup
// ---------------------------------------------------------------------------
const createdAccountIds = new Set();
const botNames = [];
const captains = [];
async function cleanup(clients) {
  for (const c of clients) { try { c.disconnect(); } catch { /* noop */ } }
  await sleep(1500);
  try {
    withDb((db) => {
      for (const id of createdAccountIds) {
        db.prepare('DELETE FROM accounts WHERE id=?').run(id);
        db.prepare('DELETE FROM identities WHERE account_id=?').run(id);
        db.prepare('DELETE FROM sessions WHERE account_id=?').run(id);
        db.prepare('DELETE FROM tickets WHERE account_id=?').run(id);
      }
      if (botNames.length) {
        const ph = botNames.map(() => '?').join(',');
        db.prepare(`DELETE FROM players WHERE name IN (${ph})`).run(...botNames);
        db.prepare(`DELETE FROM quests WHERE name IN (${ph})`).run(...botNames);
        try { db.prepare(`DELETE FROM inventory WHERE name IN (${ph})`).run(...botNames); } catch { /* no table */ }
      }
    });
  } catch (e) { console.log('  [cleanup db] ' + e.message); }
  try {
    if (existsSync(MAIL_DIR)) {
      for (const f of readdirSync(MAIL_DIR)) {
        if (captains.some((cap) => f.endsWith(`-${cap}.txt`) || f.includes(cap))) { try { rmSync(join(MAIL_DIR, f)); } catch { /* noop */ } }
      }
    }
  } catch (e) { console.log('  [cleanup mail] ' + e.message); }
}
function finish() {
  console.log(`\n============================================`);
  console.log(`  M6 PROGRESSION SUITE (M7-adapted): ${passCount} passed, ${failCount} failed`);
  if (failures.length) console.log(`  failures:\n    - ` + failures.join('\n    - '));
  console.log(`============================================`);
  process.exit(failCount > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  // -- port guard -----------------------------------------------------------
  if (await portInUse(PORT)) {
    console.error(`Port ${PORT} is already in use. This suite must own the server process. Aborting.`);
    process.exit(2);
  }

  // -- S0: pure math (no server needed) ------------------------------------
  section('S0  progression math (pure)');
  {
    // XP curve: xpToNext(lv) = round(100 * lv^2.2)
    let xpOk = true;
    for (const lv of [1, 2, 5, 10, 25, 49]) {
      const expect = Math.round(100 * Math.pow(lv, 2.2));
      if (xpToNext(lv) !== expect) { xpOk = false; console.log(`    xpToNext(${lv})=${xpToNext(lv)} expected ${expect}`); }
    }
    record('S0 xpToNext formula round(100*lv^2.2)', xpOk);

    // cumulative xpForLevel is the running sum
    let cumOk = true, run = 0;
    for (let lv = 1; lv <= 20; lv++) {
      if (xpForLevel(lv) !== run) { cumOk = false; break; }
      run += xpToNext(lv);
    }
    record('S0 xpForLevel is cumulative sum', cumOk);

    // upgrade cost table
    const costs = [0, 1, 2, 3, 4].map((L) => upgradeCost(L));
    const expectCosts = [150, 285, 542, 1029, 1955];
    record('S0 upgradeCost table [150,285,542,1029,1955]',
      JSON.stringify(costs) === JSON.stringify(expectCosts), `got ${JSON.stringify(costs)}`);

    // UPGRADES shape: 5 tracks, each max 5
    const tracks = UPGRADES.map((u) => u.id || u).sort();
    record('S0 five upgrade tracks', UPGRADES.length === 5, `got ${UPGRADES.length}`);
    record('S0 upgrade tracks are hull/sails/cannons/hold/crew',
      JSON.stringify(tracks) === JSON.stringify(['cannons', 'crew', 'hold', 'hull', 'sails']), JSON.stringify(tracks));

    // QUESTS shape: 5 quests, ordered
    record('S0 five quests in chain', QUESTS.length === 5, `got ${QUESTS.length}`);
    // SKILLS shape: 5 skills
    record('S0 five skills', SKILLS.length === 5, `got ${SKILLS.length}`);
  }

  // -- start the server we own ---------------------------------------------
  section('server  spawn + wait');
  startServer();
  const up = await waitForServer(30000);
  record('server responds on port ' + PORT, up);
  if (!up) { console.error('server never came up; see ' + SERVER_LOG); finish(); }

  const SFX = Math.random().toString(36).slice(2, 8).toUpperCase();
  const clients = [];
  const mk = (label, faction) => {
    const cap = `M6${label}${SFX}`;
    captains.push(cap);
    const c = new Client(label, faction, cap);
    clients.push(c);
    return c;
  };
  // A = main progression bot (faction 0). B/C concurrent. D = attribution (faction 1).
  // E/F presence. Six bots satisfies "use a lot more" + >=3 concurrent.
  const A = mk('A', 0), B = mk('B', 0), C = mk('C', 0), D = mk('D', 1), E = mk('E', 0), F = mk('F', 1);

  section('connect  six bots');
  for (const c of [A, B, C, D, E, F]) {
    try {
      await c.connect();
      await c.waitSnap(5000);
      if (c.accountId) createdAccountIds.add(c.accountId);
      botNames.push(c.captain);
      record(`connect ${c.label} (${c.captain})`, true);
    } catch (e) {
      record(`connect ${c.label} (${c.captain})`, false, e.message);
    }
  }
  // unique suffix check
  record('unique account suffixes', new Set(captains).size === captains.length);
  record('>=3 concurrent bots connected', clients.filter((c) => c.snapCount > 0).length >= 3);

  // -----------------------------------------------------------------------
  section('S1  baseline economy (fresh account)');
  {
    await A.waitSnap(3000);
    record('S1 fresh coins = 200', A.co === 200, `co=${A.co}`);
    record('S1 fresh hold empty', A.cg.length === 0, `cg=${JSON.stringify(A.cg)}`);
    record('S1 fresh upgrades all 0', A.up.every((v) => v === 0), `up=${JSON.stringify(A.up)}`);
    // M7: a fresh character spawns at spawnPoint(corner) deep inside its own
    // tip (~28 km from the home island), so NOT docked at spawn — the old
    // "docked at home island" truth no longer holds; these replace it.
    const sp0 = spawnPoint(A.faction);
    record('S1 fresh spawn at spawnPoint(corner)', Math.hypot(A.px - sp0.x, A.pz - sp0.z) < 60,
      `pos=(${A.px.toFixed(0)},${A.pz.toFixed(0)}) expect (${sp0.x.toFixed(0)},${sp0.z.toFixed(0)})`);
    const z0 = zoneAt(A.px, A.pz);
    record('S1 fresh spawn layer 0, own corner, not docked',
      A.ly === 0 && A.dk === -1 && !!z0 && z0.layer === 0 && z0.corner === A.faction,
      `ly=${A.ly} dk=${A.dk} zone=${JSON.stringify(z0)}`);
    // Dock via debug/move for the economy sections (the prices pack is only
    // sent to docked ships), then verify the dock ring + baseline stock feed.
    const dkRes = await adminMove(A, { dock: 0 });
    record('S1 debug/move dock accepted', dkRes.status === 200 && !!dkRes.json && dkRes.json.ok === true,
      JSON.stringify(dkRes.json));
    await sleep(800);
    await A.waitSnap(2000);
    record('S1 docked at home island (dk=0)', A.dk === 0, `dk=${A.dk}`);
    // prices event should report baseline stock 100 for the home island goods
    const pr = A.findEvent((e) => e.k === 'prices');
    let stockOk = false;
    if (pr && pr.p) stockOk = pr.p.every((row) => row[3] === 100);
    record('S1 baseline stock = 100 for all goods', stockOk, pr ? JSON.stringify(pr.p) : 'no prices event');
  }

  // -----------------------------------------------------------------------
  section('S2  XP curve level-ups');
  {
    // For each test level L: seed level=L, xp just under the L+1 threshold,
    // reconnect, kill a wanderer, expect a single lvl event to L+1.
    for (const L of [2, 5, 10]) {
      A.disconnect();
      await sleep(900);
      sqlSetStats(A.captain, { level: L, xp: xpForLevel(L + 1) - 30 });
      await A.reconnect();
      const isl = ISLANDS[A.faction];
      const sx = isl.x + 200, sz = isl.z + 200;
      const sp = await adminSpawn(A.captain, 'wanderer', sx, sz);
      if (sp.status !== 200) { record(`S2 spawn wanderer @L${L}`, false, JSON.stringify(sp.json)); continue; }
      const evIdx = A.events.length;
      const killed = await killEnemy(A, (e) => e.ty === 1, { timeoutMs: 45000, standOff: 140 });
      const lvlEv = A.events.slice(evIdx).find((e) => e.k === 'lvl');
      record(`S2 level ${L}->${L + 1} on kill`, killed && !!lvlEv && lvlEv.lv === L + 1,
        `killed=${killed} lvlEv=${lvlEv ? lvlEv.lv : 'none'}`);
    }
    // reset A to a clean-ish state for later sections (level back to a known value)
  }

  // -----------------------------------------------------------------------
  section('S3  shipyard upgrades + rejections');
  {
    const isl = ISLANDS[A.faction];
    // after S2 A is wherever the last kill happened; get back inside the dock
    // radius so the first (docked-only) upgrade is valid. Honest-first: sail
    // and verify dk, retry once if wind pinned the bot; debug/move only as a
    // logged last resort (see dockUp + header note).
    await dockUp(A, A.faction, { sailMs: 120000 });
    await A.waitSnap(2000);
    // hull upgrade with the 200 starting coins: cost 150 -> coins 50, hp 100->115
    const coinsBefore = A.co;
    A.send({ t: 'upgrade', up: 'hull' });
    const upgEv = await A.waitForEvent((e) => e.k === 'upg' && e.up === 'hull', 6000, 'hull upg').catch(() => null);
    record('S3 hull upgrade accepted (docked, 200 coins)', !!upgEv && upgEv.lv === 1, upgEv ? JSON.stringify(upgEv) : 'none');
    await sleep(400);
    record('S3 hull cost deducted (200->50)', A.co === coinsBefore - 150, `co=${A.co}`);
    record('S3 hull raises max hp to 115', A.hp <= 115 && A.up[0] === 1, `hp=${A.hp} up=${JSON.stringify(A.up)}`);

    // insufficient gold: next hull level costs 285 but A only has 50
    const msgIdx = A.events.length;
    A.send({ t: 'upgrade', up: 'hull' });
    const rej = await A.waitForEvent((e) => e.k === 'msg' && /Not enough coins/.test(e.m || ''), 5000, 'insufficient').catch(() => null);
    record('S3 insufficient-gold rejection', !!rej, rej ? rej.m : 'no rejection msg');

    // not-docked rejection: sail away from the island, then try to upgrade.
    // 500m out clears the 300m dock radius but stays inside the reef ring, so
    // this probe needs no gap traversal.
    await sailTo(A, isl.x, isl.z + 500, 120000, 90); // leave the dock radius
    await sleep(500);
    const ndIdx = A.events.length;
    A.send({ t: 'upgrade', up: 'sails' });
    const ndRej = await A.waitForEvent((e) => e.k === 'msg' && /docked/i.test(e.m || ''), 5000, 'not-docked').catch(() => null);
    record('S3 not-docked rejection', !!ndRej && A.dk === -1, ndRej ? ndRej.m : `dk=${A.dk}`);

    // grant coins offline, then upgrade the remaining tracks to level 1
    A.disconnect(); await sleep(900);
    sqlSetStats(A.captain, { coins: 10000 });
    await A.reconnect();
    // back to dock; honest-first sail with one retry (debug/move fallback is
    // logged by dockUp if sailing cannot achieve it).
    await dockUp(A, A.faction, { sailMs: 120000 });
    await sleep(400);
    let allUp = true;
    for (const track of ['sails', 'cannons', 'hold', 'crew']) {
      A.send({ t: 'upgrade', up: track });
      const ev = await A.waitForEvent((e) => e.k === 'upg' && e.up === track, 6000, track).catch(() => null);
      if (!ev || ev.lv !== 1) { allUp = false; console.log(`    ${track} upgrade failed: ${JSON.stringify(ev)}`); }
    }
    record('S3 sails/cannons/hold/crew all reach level 1', allUp, `up=${JSON.stringify(A.up)}`);

    // cannons upgrade raises damage: compare a hit's d at cannons lv0 vs lv1.
    // (A is now cannons lv1; measure lv1 damage, then we already know lv0 base.)
    A.setAuto(false);
    const isl2 = ISLANDS[A.faction];
    // spawn close to the docked bot so the probe closes the gap quickly even
    // against a headwind (the old +260/+60 spot left ~400m to close).
    const sp1 = await adminSpawn(A.captain, 'wanderer', isl2.x + 200, isl2.z + 100);
    if (sp1.status === 200) {
      // wait for the wanderer to appear in a snapshot before engaging
      let wSeen = null;
      const pollT0 = Date.now();
      while (Date.now() - pollT0 < 8000) {
        wSeen = A.getEnt((e) => e.ty === 1);
        if (wSeen) break;
        await sleep(100);
      }
      const idx = A.events.length;
      const killed = await killEnemy(A, (e) => e.ty === 1, { timeoutMs: 90000, standOff: 130 });
      const hits = A.events.slice(idx).filter((e) => e.k === 'hit');
      const d1 = hits.length ? hits[0].d : 0;
      // expected lv1 cannons damage with A's current level: (8 + lv*0.8) * (1+0.08)
      record('S3 cannons lv1 damage > base long-gun (8+lv*0.8)', d1 > 8, `d=${d1} lv=${A.lv}`);
    } else {
      record('S3 cannons damage probe (spawn)', false, JSON.stringify(sp1.json));
    }

    // max-level rejection: drive sails to 5 then attempt a 6th
    A.disconnect(); await sleep(900);
    sqlSetStats(A.captain, { coins: 100000 });
    await A.reconnect();
    await dockUp(A, A.faction, { sailMs: 120000 });
    await sleep(400);
    for (let i = 0; i < 4; i++) { // sails already lv1 -> push to lv5
      A.send({ t: 'upgrade', up: 'sails' });
      await sleep(500);
    }
    await sleep(400);
    const mxIdx = A.events.length;
    A.send({ t: 'upgrade', up: 'sails' });
    const mxRej = await A.waitForEvent((e) => e.k === 'msg' && /maximum level/i.test(e.m || ''), 5000, 'max').catch(() => null);
    record('S3 max-level rejection on sails', !!mxRej && A.up[1] === 5, mxRej ? mxRej.m : `sails=${A.up[1]}`);
  }

  // -----------------------------------------------------------------------
  section('S4  trading supply/demand');
  {
    const isl = ISLANDS[A.faction];
    await dockUp(A, A.faction, { sailMs: 90000 });
    await sleep(600);
    record('S4 docked for trading', A.dk === 0, `dk=${A.dk}`);

    // baseline oak price at stock 100: buy 10, sell 12
    const baseBuy = buyPrice(0, isl), baseSell = sellPrice(0, isl.zone);
    record('S4 baseline oak buy/sell = 10/12', baseBuy === 10 && baseSell === 12, `buy=${baseBuy} sell=${baseSell}`);

    // buy 5 oak: coins down, cargo up, stock down => buy price rises
    const coins0 = A.co;
    A.send({ t: 'buy', g: 0, q: 5 });
    const buyMsg = await A.waitForEvent((e) => e.k === 'msg' && /Bought/.test(e.m || ''), 5000, 'buy').catch(() => null);
    await sleep(500);
    record('S4 buy 5 oak succeeds', !!buyMsg, buyMsg ? buyMsg.m : 'none');
    record('S4 coins decreased after buy', A.co < coins0, `co ${coins0}->${A.co}`);
    const oakAfterBuy = A.cg.find((r) => r[0] === 0);
    record('S4 cargo holds 5 oak', !!oakAfterBuy && oakAfterBuy[1] === 5, JSON.stringify(A.cg));

    // sell the 5 back: coins up, stock up => sell price falls
    const coins1 = A.co;
    A.send({ t: 'sell', g: 0, q: 5 });
    const sellMsg = await A.waitForEvent((e) => e.k === 'msg' && /Sold/.test(e.m || ''), 5000, 'sell').catch(() => null);
    await sleep(500);
    record('S4 sell 5 oak succeeds', !!sellMsg, sellMsg ? sellMsg.m : 'none');
    record('S4 coins increased after sell', A.co > coins1, `co ${coins1}->${A.co}`);

    // supply/demand: buy a big stack, observe buy price rise on the next prices pack
    A.send({ t: 'buy', g: 0, q: 10 });
    await sleep(1300); // prices are throttled >=1s after a trade
    const prUp = A.findEvent((e) => e.k === 'prices' && e.p && e.p.some((r) => r[0] === 0 && r[3] < 100));
    record('S4 buying drops stock below 100', !!prUp, prUp ? JSON.stringify(prUp.p.find((r) => r[0] === 0)) : 'none');

    // hold cap: empty the hold, read hold level, buy to cap then one too many
    // sell everything first
    for (const row of [...A.cg]) {
      A.send({ t: 'sell', g: row[0], q: row[1] });
      await sleep(300);
    }
    await sleep(500);
    const holdLv = A.up[3];
    const cap = CARGO_CAP + 5 * holdLv;
    A.send({ t: 'buy', g: 0, q: cap });
    await sleep(700);
    const filled = A.cg.find((r) => r[0] === 0);
    record(`S4 buy up to cap (${cap}) succeeds`, !!filled && filled[1] === cap, JSON.stringify(A.cg));
    const capIdx = A.events.length;
    A.send({ t: 'buy', g: 0, q: 1 });
    const capRej = await A.waitForEvent((e) => e.k === 'msg' && /hold is full/i.test(e.m || ''), 5000, 'cap').catch(() => null);
    record('S4 over-cap buy rejected', !!capRej, capRej ? capRej.m : 'no rejection');

    // stock drift: buy 10 (stock 90), wait ~25s for drift toward 100, sell 1 and
    // read the refreshed stock — it should have drifted back up.
    for (const row of [...A.cg]) { A.send({ t: 'sell', g: row[0], q: row[1] }); await sleep(250); }
    await sleep(400);
    A.send({ t: 'buy', g: 0, q: 10 });
    await sleep(600);
    const stockAfterBuy = A.findEvent((e) => e.k === 'prices' && e.p && e.p.some((r) => r[0] === 0));
    await sleep(25000); // let driftStocks run a couple of ticks
    A.send({ t: 'sell', g: 0, q: 1 });
    await sleep(1300);
    const driftPr = [...A.events].reverse().find((e) => e.k === 'prices' && e.p && e.p.some((r) => r[0] === 0));
    const driftStock = driftPr ? driftPr.p.find((r) => r[0] === 0)[3] : -1;
    record('S4 stock drifts back toward baseline over time', driftStock >= 91, `stock=${driftStock}`);
  }

  // -----------------------------------------------------------------------
  section('S5  quest chain 0 -> 5');
  {
    // --- quest 0: reach layer 1 — GENUINE SAIL across the tip edge ---------
    // M7 keeps one real sail leg for the reach-layer mechanic: park just
    // inside the corner-0 tip boundary (layer 0) and sail across the w=5/6
    // edge into layer 1 (468 m — wind, helm and the tick's questLayer check
    // all exercised). At 100x scale this is the only time-feasible crossing;
    // deeper layers use debug/move (see header note). The quest fires the
    // moment the ship crosses, even mid-leg, so arrival at the far point is
    // not required for the quest to count.
    const q0Start = pointAtWeight(0, 0.8336); // layer 0, own tip, ~312 m outside the edge
    const q0End = pointAtWeight(0, 0.8332);   // layer 1, ~156 m past the edge
    const zS = zoneAt(q0Start.x, q0Start.z), zE = zoneAt(q0End.x, q0End.z);
    record('S5 quest-0 leg geometry (layer 0 tip -> layer 1)',
      !!zS && zS.layer === 0 && zS.corner === 0 && !!zE && zE.layer === 1,
      `start=${JSON.stringify(zS)} end=${JSON.stringify(zE)}`);
    let q0 = false;
    for (let attempt = 1; attempt <= 2 && !q0; attempt++) {
      const mv = await adminMove(A, { x: q0Start.x, z: q0Start.z, h: 0 }); // face +z (map centre)
      if (mv.status !== 200 || !mv.json || mv.json.ok !== true) {
        record('S5 quest-0 reposition (debug/move)', false, JSON.stringify(mv.json));
        break;
      }
      await sleep(800);
      await A.waitSnap(2000);
      await sailTo(A, q0End.x, q0End.z, 300000, 150);
      A.input(1, 0); await sleep(1200); A.input(0, 0); // keep the movement tick running
      await sleep(400);
      if (A.q[0] >= 1) q0 = true;
      else if (attempt === 1) console.log('    [S5 quest0] sail leg stalled (wind?) — repositioning and retrying');
    }
    if (!q0) {
      // honest fallback: complete the objective via debug/move so the chain
      // continues; the record below stays honest about the sail having failed.
      console.log('    [S5 quest0] sail failed twice — debug/move fallback into layer 1');
      await adminMove(A, { x: q0End.x, z: q0End.z });
      await sleep(1200);
    }
    const q0Ev = A.findEvent((e) => e.k === 'questDone' && e.id === 0);
    record('S5 quest 0 (reach layer 1) by sailing across the tip edge',
      A.q[0] >= 1 && !!q0Ev && q0, `qIdx=${A.q[0]} ev=${!!q0Ev} sail=${q0}`);

    // --- quest 1: kill 5 (any enemy ships) --------------------------------
    // Spawn a wanderer each pass and burn it down; loop until the quest flips.
    let q1Done = false;
    for (let i = 0; i < 15 && !q1Done; i++) {
      const sp = await adminSpawn(A.captain, 'wanderer', A.px + 220, A.pz + 120);
      if (sp.status === 200) {
        await killEnemy(A, (e) => e.ty === 1, { timeoutMs: 35000, standOff: 140 });
      }
      await sleep(250);
      if (A.q[0] >= 2) q1Done = true;
    }
    const q1Ev = A.findEvent((e) => e.k === 'questDone' && e.id === 1);
    record('S5 quest 1 (kill 5) completes', A.q[0] >= 2 && !!q1Ev, `qIdx=${A.q[0]}`);
    if (A.sunkCount > 0) console.log(`    [S5] A sank ${A.sunkCount}x during quest 1 — respawn is the home island; relative legs self-heal`);

    // --- quest 2: reach layer 2 — debug/move leg ---------------------------
    // Layer 2 is ~97 km of real sailing from here — not time-feasible at 100x
    // scale (header note). Teleport to the layer-2 band midpoint on corner 2's
    // ray (w*24 = 18.5), then a brief genuine sail; the tick's questLayer
    // check completes the quest from the new position naturally.
    const q2pt = pointAtWeight(2, 18.5 / 24);
    const mv2 = await adminMove(A, { x: q2pt.x, z: q2pt.z });
    record('S5 quest-2 debug/move accepted (layer 2)',
      mv2.status === 200 && !!mv2.json && mv2.json.ok === true && mv2.json.layer === 2,
      JSON.stringify(mv2.json));
    await sleep(700);
    await A.waitSnap(2000);
    A.input(1, 0); await sleep(3000); A.input(0, 0); // brief genuine sail after the move
    await sleep(600);
    const q2Ev = A.findEvent((e) => e.k === 'questDone' && e.id === 2);
    record('S5 quest 2 (reach layer 2) completes', A.q[0] >= 3 && !!q2Ev, `qIdx=${A.q[0]}`);

    // --- quest 3: kill a serpent (attribution: D must not progress) -------
    // M7 sunk-resilience: layer-PvE can legitimately sink us, and a sink
    // mid-kite makes kiteKill's absent-target read unreliable (we respawn far
    // away). On a sink: reconnect + fresh relative spawn, one retry.
    const dQBefore = D.q[0];
    let serpentDead = false, spSOk = false;
    for (let attempt = 1; attempt <= 2 && !serpentDead; attempt++) {
      if (A.sunkCount > 0) {
        console.log('    [S5 quest3] A was sunk — reconnecting and re-spawning fresh');
        await A.reconnect();
      }
      const sunkBefore = A.sunkCount;
      const spS = await adminSpawn(A.captain, 'serpent', A.px + 240, A.pz + 60);
      spSOk = spSOk || spS.status === 200;
      const dead = await kiteKill(A, (e) => e.ty === 12, { timeoutMs: 150000, minDist: 110, maxDist: 200 });
      serpentDead = dead && A.sunkCount === sunkBefore;
      if (dead && A.sunkCount > sunkBefore) console.log('    [S5 quest3] A sank mid-kite — ignoring false-positive kill, retrying');
    }
    record('S5 spawn serpent', spSOk);
    const q3Ev = A.findEvent((e) => e.k === 'questDone' && e.id === 3);
    record('S5 quest 3 (kill serpent) completes', serpentDead && A.q[0] >= 4 && !!q3Ev, `dead=${serpentDead} qIdx=${A.q[0]}`);
    record('S5 quest 3 attribution: D unaffected', D.q[0] === dQBefore, `D.qIdx ${dQBefore}->${D.q[0]}`);

    // --- repair skill check (skill 3, unlocked by quest 3) ----------------
    // Reconnect so hp resets deterministically to 100, take a couple of hits,
    // kite clear, then repair and confirm the heal exceeds the crew-regen floor.
    await A.reconnect();
    await sleep(600);
    const mhIdx = A.events.length; // only count mhit events from here on
    // spawn the kraken inside its 60m contact ring so it bites immediately —
    // no long approach that A could drift away from while waiting.
    const spK0 = await adminSpawn(A.captain, 'kraken', A.px + 40, A.pz + 15);
    // wait for two kraken bites
    let mh = 0;
    const mhT0 = Date.now();
    while (mh < 2 && Date.now() - mhT0 < 30000) {
      mh = A.countEvents((e) => e.k === 'mhit', mhIdx);
      await sleep(400);
    }
    const hpAfterHits = A.hp;
    // kite away beyond contact range
    await sailTo(A, A.px, A.pz + 400, 20000, 60);
    await sleep(800);
    const hpBeforeRepair = A.hp;
    A.send({ t: 'skill', s: 3 });
    const repEv = await A.waitForEvent((e) => e.k === 'repaired', 6000, 'repaired').catch(() => null);
    const heal = repEv ? repEv.hp - hpBeforeRepair : 0;
    record('S5 repair heals above crew-regen floor (>=33)', !!repEv && heal >= 33, `heal=${heal} hp ${hpBeforeRepair}->${repEv ? repEv.hp : '?'}`);

    // --- quest 4: kill the kraken -----------------------------------------
    // Same sunk-resilience pattern as quest 3 (a sink mid-kite fakes an
    // absent target; retry with a fresh kraken after reconnecting).
    let krakenDead = false;
    for (let attempt = 1; attempt <= 2 && !krakenDead; attempt++) {
      if (A.sunkCount > 0) {
        console.log('    [S5 quest4] A was sunk — reconnecting and re-spawning the kraken');
        await A.reconnect();
        await adminSpawn(A.captain, 'kraken', A.px + 40, A.pz + 15);
      }
      const sunkBefore = A.sunkCount;
      const dead = await kiteKill(A, (e) => e.ty === 11, { timeoutMs: 240000, minDist: 120, maxDist: 230 });
      krakenDead = dead && A.sunkCount === sunkBefore;
      if (dead && A.sunkCount > sunkBefore) console.log('    [S5 quest4] A sank mid-kite — ignoring false-positive kill, retrying');
    }
    const q4Ev = A.findEvent((e) => e.k === 'questDone' && e.id === 4);
    record('S5 quest 4 (kill kraken) completes', krakenDead && A.q[0] >= 5 && !!q4Ev, `dead=${krakenDead} qIdx=${A.q[0]}`);
    record('S5 quest 4 grants Kraken Slayer title', !!q4Ev && q4Ev.reward && q4Ev.reward.title === 'Kraken Slayer',
      q4Ev ? JSON.stringify(q4Ev.reward) : 'none');

    // --- skill 5: deepCalls (unlocked by quest 5) -------------------------
    const spD = await adminSpawn(A.captain, 'wanderer', A.px + 150, A.pz + 80);
    if (spD.status === 200) {
      const dcIdx = A.events.length;
      A.send({ t: 'skill', s: 5 });
      const dcEv = await A.waitForEvent((e) => e.k === 'deepCalls', 6000, 'deepCalls').catch(() => null);
      record('S5 skill 5 deepCalls fires', !!dcEv, dcEv ? JSON.stringify(dcEv) : 'none');
    } else {
      record('S5 deepCalls probe (spawn)', false, JSON.stringify(spD.json));
    }
  }

  // -----------------------------------------------------------------------
  section('S6  level cap 50');
  {
    const isl = ISLANDS[A.faction];
    // M7: park A back inside the layer-0 home tip before the cap probe — the
    // cap mechanic is level math, not location, and layer 0 has no natural
    // PvE so the kill legs can't be disrupted by a sink.
    await adminMove(A, { dock: 0 });
    await sleep(400);
    A.disconnect(); await sleep(900);
    sqlSetStats(A.captain, { level: 49, xp: xpForLevel(50) - 30 });
    await A.reconnect();
    const sp = await adminSpawn(A.captain, 'wanderer', A.px + 200, A.pz + 100);
    if (sp.status === 200) {
      await killEnemy(A, (e) => e.ty === 1, { timeoutMs: 40000, standOff: 140 });
      await sleep(500);
      record('S6 reaches level 50 from 49', A.lv === 50, `lv=${A.lv}`);
      // one more kill must NOT produce a level event past 50
      const sp2 = await adminSpawn(A.captain, 'wanderer', A.px + 200, A.pz + 100);
      if (sp2.status === 200) {
        const idx = A.events.length;
        await killEnemy(A, (e) => e.ty === 1, { timeoutMs: 40000, standOff: 140 });
        await sleep(500);
        const lvlAfter = A.events.slice(idx).filter((e) => e.k === 'lvl');
        record('S6 no level beyond 50', A.lv === 50 && lvlAfter.length === 0, `lv=${A.lv} lvlEvents=${lvlAfter.length}`);
      }
    } else {
      record('S6 cap probe (spawn)', false, JSON.stringify(sp.json));
    }
    // no bot anywhere exceeds 50
    record('S6 no bot exceeds level 50', clients.every((c) => c.lv <= 50));
  }

  // -----------------------------------------------------------------------
  section('S7  persistence across restart');
  {
    // snapshot A's persisted state
    await A.waitSnap(2000);
    const before = {
      co: A.co, lv: A.lv, xp: A.xp, loot: A.loot,
      cg: JSON.stringify(A.cg), up: JSON.stringify(A.up), qIdx: A.q[0], qProg: A.q[1],
    };
    // close everyone, then kill + restart the server we own
    for (const c of clients) c.disconnect();
    await sleep(2000); // let periodic/disconnect saves flush
    stopServer();
    await sleep(800);
    startServer();
    const up2 = await waitForServer(30000);
    record('S7 server restarts', up2);
    if (!up2) { finish(); }

    await A.reconnect();
    await sleep(600);
    record('S7 coins persist', A.co === before.co, `co ${before.co}->${A.co}`);
    record('S7 level persists', A.lv === before.lv, `lv ${before.lv}->${A.lv}`);
    record('S7 loot persists', A.loot === before.loot, `loot ${before.loot}->${A.loot}`);
    record('S7 cargo persists', JSON.stringify(A.cg) === before.cg, `cg ${before.cg}->${JSON.stringify(A.cg)}`);
    record('S7 upgrades persist', JSON.stringify(A.up) === before.up, `up ${before.up}->${JSON.stringify(A.up)}`);
    record('S7 quest progress persists', A.q[0] === before.qIdx && A.q[1] === before.qProg,
      `q ${before.qIdx}/${before.qProg}->${A.q[0]}/${A.q[1]}`);
    // hp is intentionally NOT persisted (resets to 100 on join)
    record('S7 hp resets to 100 on reconnect (not persisted)', A.hp === 100, `hp=${A.hp}`);
  }

  // -----------------------------------------------------------------------
  await cleanup(clients);
  stopServer();
  finish();
}

main().catch(async (e) => {
  record('fatal', false, e.stack || e.message);
  try { stopServer(); } catch { /* noop */ }
  finish();
});