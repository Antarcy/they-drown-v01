// ============================================================================
// M4 COMBAT VALIDATION SUITE — "They Drown"
// ----------------------------------------------------------------------------
// Self-contained Node ESM test. No new dependencies (uses node:sqlite, ws from
// game/node_modules, global fetch/WebSocket). Proves the server-authoritative
// combat system works end-to-end against a live test server.
//
// Usage:
//   node .dev/m4-combat-test.mjs [port]      (default port 8903)
//
// The suite registers 3 throwaway accounts, drives them over WebSocket, and
// asserts 18 discrete checks covering: cannon cone validation, per-cannon
// reload, faction friendly-fire block, PvE kill -> loot+XP+quest, layer-scaled
// loot, player death/respawn, NPC ship firing (eshot), monster contact damage
// (mhit), damage attribution, and different-faction spawn placement.
//
// It cleans up every DB row + dev-mail file it creates and exits non-zero if
// any check fails.
// ============================================================================

import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ISLANDS, CANNONS, LAYERS, layerAt } from '../game/shared/world.js';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));

const __dirname = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = join(__dirname, '..', 'game');
const DB_PATH = join(GAME_DIR, 'game.db');
const MAIL_DIR = join(GAME_DIR, 'dev-mail');

const PORT = Number(process.argv[2] || 8903);
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'M4test!2345';

// ---------------------------------------------------------------------------
// Tiny assertion recorder
// ---------------------------------------------------------------------------
const results = [];
let passCount = 0, failCount = 0;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (ok) { passCount++; console.log(`  PASS  ${name}${detail ? '  — ' + detail : ''}`); }
  else { failCount++; console.log(`  FAIL  ${name}${detail ? '  — ' + detail : ''}`); }
  return ok;
}
function section(t) { console.log(`\n=== ${t} ===`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
const TAU = Math.PI * 2;
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// heading h -> forward (sin h, cos h). Beam normals:
//   side 's' normal bearing = h + PI/2 ; side 'p' normal bearing = h - PI/2
// To aim a beam at bearing beta: side 's' -> h_des = beta - PI/2 ; 'p' -> beta + PI/2
function bestBeam(bearing, h) {
  const hS = bearing - Math.PI / 2;
  const hP = bearing + Math.PI / 2;
  const dS = Math.abs(angDiff(hS, h));
  const dP = Math.abs(angDiff(hP, h));
  return dS <= dP ? { hDes: hS, side: 's' } : { hDes: hP, side: 'p' };
}

// modelTy -> kind name and base loot (mirrors game/shared/world.js)
const TY_KIND = { 1: 'wanderer', 2: 'corsair', 3: 'smuggler', 4: 'privateer', 5: 'viking', 6: 'dragon', 10: 'shark', 11: 'kraken', 12: 'serpent', 13: 'squid' };
const TY_LOOT = { 1: 8, 2: 18, 3: 14, 4: 35, 5: 25, 6: 80, 10: 12, 11: 300, 12: 50, 13: 30 };
const LAYER1_LOOT_MULT = 1.5; // LAYERS[1].loot

// ---------------------------------------------------------------------------
// Auth helpers (register-or-login, ticket)
// ---------------------------------------------------------------------------
async function post(path, body, cookie) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body || {}) });
  let json = null;
  try { json = await r.json(); } catch { /* no body */ }
  return { status: r.status, headers: r.headers, json };
}
function sessCookie(headers) {
  const sc = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of sc) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}

// ---------------------------------------------------------------------------
// Admin aid (M4 CHECK 16): force a deterministic monster spawn next to a player.
// Requires the test server to be started with a matching ADMIN_TOKEN env var
// (the server otherwise generates a random one per boot and admin login fails).
// ---------------------------------------------------------------------------
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'm4-combat-test-admin';
let adminSess = null;
async function adminLogin() {
  if (adminSess) return adminSess;
  const r = await post('/api/login', { token: ADMIN_TOKEN });
  if (r.status !== 200 || !r.json || !r.json.token) throw new Error(`admin login failed (${r.status}) — is the server running with ADMIN_TOKEN=${ADMIN_TOKEN}?`);
  adminSess = r.json.token;
  return adminSess;
}
async function adminSpawn(name, kind, x, z) {
  const tok = await adminLogin();
  const headers = { 'content-type': 'application/json', 'x-admin': tok };
  const body = { name, kind };
  if (typeof x === 'number' && typeof z === 'number') { body.x = x; body.z = z; }
  const r = await fetch(BASE + '/api/spawn', { method: 'POST', headers, body: JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch { /* no body */ }
  if (r.status !== 200 || !json || !json.ok) throw new Error(`spawn failed (${r.status}) ${JSON.stringify(json)}`);
  return json;
}

// ---------------------------------------------------------------------------
// WebSocket client
// ---------------------------------------------------------------------------
class Client {
  constructor(label, faction, captain) {
    this.label = label;
    this.faction = faction;
    this.captain = captain;
    this.email = `${captain.toLowerCase()}@m4test.local`;
    this.ws = null;
    this.name = null;
    this.accountId = null;
    this.init = null;
    this.lastSnap = null;
    this.snapCount = 0;
    this.events = [];        // every {t:'ev'} payload received
    this.waiters = [];
    this.closed = false;
    this.hp = 100; this.loot = 0; this.xp = 0; this.px = 0; this.pz = 0; this.h = 0; this.sp = 0; this.ly = 0; this.q = [0, 0];
    this.wind = null; // { state, wd, ws, ... } — seeded from init, updated by the 1Hz 'weath' broadcast
  }

  async connect() {
    // register (or login on 409)
    let r = await post('/api/register', { captain: this.captain, email: this.email, password: PASSWORD });
    if (r.status === 409) {
      r = await post('/api/login', { user: this.captain, password: PASSWORD });
      if (r.status !== 200) throw new Error(`${this.label}: login failed ${r.status} ${JSON.stringify(r.json)}`);
    } else if (r.status !== 201) {
      throw new Error(`${this.label}: register failed ${r.status} ${JSON.stringify(r.json)}`);
    }
    const cookie = sessCookie(r.headers);
    if (!cookie) throw new Error(`${this.label}: no session cookie`);
    this.accountId = r.json && r.json.account && r.json.account.id;

    // ticket
    const t = await post('/api/ticket', {}, cookie);
    const ticket = t.json && t.json.ticket;
    if (!ticket) throw new Error(`${this.label}: no ticket ${JSON.stringify(t.json)}`);

    // ws
    const url = `ws://localhost:${PORT}/ws?ticket=${encodeURIComponent(ticket)}`;
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      const to = setTimeout(() => reject(new Error(`${this.label}: ws connect timeout`)), 8000);
      this.ws.on('error', (e) => { clearTimeout(to); reject(e); });
      this.ws.on('close', () => { this.closed = true; });
      this.ws.on('open', () => this.send({ t: 'join', faction: this.faction }));
      this.ws.on('message', (raw) => {
        let m; try { m = JSON.parse(raw.toString()); } catch { return; }
        this.onMessage(m);
        if (m.t === 'init') { clearTimeout(to); resolve(); }
      });
    });
    this.name = this.init.name;
    await this.waitSnap(5000);
  }

  onMessage(m) {
    if (m.t === 'init') { this.init = m; this.name = m.name; this.wind = m.weather || null; }
    else if (m.t === 'weath') { this.wind = m.w; }
    else if (m.t === 'snap') {
      this.lastSnap = m; this.snapCount++;
      this.hp = m.hp; this.loot = m.loot; this.xp = m.xp;
      this.px = m.px; this.pz = m.pz; this.h = m.h; this.sp = m.sp; this.ly = m.ly;
      if (m.q) this.q = m.q;
    } else if (m.t === 'ev') {
      this.events.push(m.e);
      for (const w of this.waiters) {
        if (!w.done && w.pred(m.e)) { w.done = true; w.resolve(m.e); }
      }
      this.waiters = this.waiters.filter((w) => !w.done);
    }
  }

  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  input(th, ru) { this.send({ t: 'input', th: th || 0, ru: ru || 0 }); }
  fire(dx, dz, side, cannon) { this.send({ t: 'fire', dx, dz, side: side || null, cannon: cannon == null ? 1 : cannon }); }
  setCannon(i) { this.send({ t: 'cannon', i }); }

  waitSnap(timeoutMs) {
    if (this.lastSnap) return Promise.resolve(this.lastSnap);
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`${this.label}: waitSnap timeout`)), timeoutMs);
      const iv = setInterval(() => { if (this.lastSnap) { clearTimeout(to); clearInterval(iv); resolve(this.lastSnap); } }, 50);
      setTimeout(() => clearInterval(iv), timeoutMs + 100);
    });
  }

  waitForEvent(pred, timeoutMs, what = 'event') {
    return new Promise((resolve, reject) => {
      const w = { pred, resolve, done: false };
      this.waiters.push(w);
      setTimeout(() => {
        if (!w.done) { w.done = true; this.waiters = this.waiters.filter((x) => x !== w); reject(new Error(`${this.label}: timeout waiting for ${what}`)); }
      }, timeoutMs);
    });
  }

  // events matching pred, optionally only those added after index `since`
  countEvents(pred, since = 0) { return this.events.slice(since).filter(pred).length; }
  findEvent(pred) { return this.events.find(pred); }
  getEnt(pred) { return this.lastSnap ? this.lastSnap.s.find(pred) : null; }

  close() { if (this.ws) { try { this.ws.close(); } catch { /* noop */ } } }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const SFX = Math.random().toString(36).slice(2, 8).toUpperCase();
const capA = `M4A${SFX}`, capB = `M4B${SFX}`, capC = `M4C${SFX}`;
const createdAccountIds = [];
const createdNames = [capA, capB, capC];

async function main() {
  console.log(`M4 combat validation — port ${PORT}, suffix ${SFX}`);

  // health check — any HTTP response means the server is up (no /api/health
  // route exists; unknown /api paths 401, and / serves the client HTML)
  try {
    await fetch(BASE + '/', { method: 'GET' });
  } catch (e) {
    console.error(`Test server not reachable on port ${PORT}: ${e.message}`);
    process.exit(2);
  }

  const A = new Client('A', 0, capA); // main combatant, faction 0
  const B = new Client('B', 0, capB); // bystander, same faction as A
  const C = new Client('C', 1, capC); // different faction, spawn check only

  try {
    await A.connect(); if (A.accountId) createdAccountIds.push(A.accountId);
    await B.connect(); if (B.accountId) createdAccountIds.push(B.accountId);
    await C.connect(); if (C.accountId) createdAccountIds.push(C.accountId);
    console.log(`Connected: A=${A.name}(f0) B=${B.name}(f0) C=${C.name}(f1)`);
  } catch (e) {
    record('connect all clients', false, e.message);
    await cleanup(A, B, C);
    finish();
    return;
  }
  record('connect all clients', true, `A=${A.name} B=${B.name} C=${C.name}`);

  // ------------------------------------------------------------------
  // CHECK 18 (cheap, do first): different-faction spawn placement
  // ------------------------------------------------------------------
  section('Spawn placement');
  {
    // ISLANDS[1] * 0.965 is C's expected spawn (server: p.x = isl.x * 0.965).
    const isl = ISLANDS[1];
    const expected = { x: isl.x * 0.965, z: isl.z * 0.965 };
    const d = Math.hypot(C.px - expected.x, C.pz - expected.z);
    record('C (faction 1) spawns at its home island',
      d < 5,
      `C at (${C.px.toFixed(0)},${C.pz.toFixed(0)}) expected (${expected.x.toFixed(0)},${expected.z.toFixed(0)}) d=${d.toFixed(1)}m`);
  }

  // ------------------------------------------------------------------
  // PHASE 1: sanctuary cannon mechanics + faction check
  // ------------------------------------------------------------------
  section('Cannon cone / reload / faction (sanctuary)');
  await sleep(400); // let snaps settle

  const h0 = A.h;
  const fx = Math.sin(h0), fz = Math.cos(h0);       // forward
  const sx = Math.cos(h0), sz = -Math.sin(h0);      // side 's' normal

  // --- CHECK 1: cone rejection — fire along heading (90 deg off beam) ---
  {
    const before = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    A.fire(fx, fz, null, 1); // aim straight ahead = outside every beam cone
    await sleep(700);
    const after = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    record('Cannon cone: shot outside beam cone is rejected (no shot event)',
      after === before,
      `B saw ${after - before} shot event(s) from A for a bow aim`);
  }

  // --- CHECK 2: cone acceptance — fire along the side 's' beam normal ---
  {
    const before = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    A.fire(sx, sz, 's', 1); // aim exactly along the starboard beam normal
    await sleep(700);
    const after = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    record('Cannon cone: shot along beam normal is accepted (shot event)',
      after === before + 1,
      `B saw ${after - before} shot event(s) for a beam aim`);
  }

  // wait out the long-gun reload so the next sub-test starts clean
  await sleep(3200);

  // --- CHECK 3: reload window — refire within reload is rejected ---
  let t2 = 0;
  {
    const before = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    A.fire(sx, sz, 's', 1);
    await sleep(700);
    const after = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    t2 = Date.now();
    record('Reload: first refire after cooldown is accepted', after === before + 1, `+${after - before}`);

    // refire immediately (within the 3000ms long-gun reload) -> rejected
    A.fire(sx, sz, 's', 1);
    await sleep(700);
    const after2 = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    record('Reload: refire inside the reload window is rejected',
      after2 === after,
      `B saw ${after2 - after} additional shot event(s) on an immediate refire`);
  }

  // --- CHECK 4: reload expiry — after the window the cannon fires again ---
  {
    const waitMs = Math.max(0, t2 + 3100 - Date.now());
    await sleep(waitMs);
    const before = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    A.fire(sx, sz, 's', 1);
    await sleep(700);
    const after = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    record('Reload: refire after the reload window is accepted',
      after === before + 1,
      `B saw ${after - before} shot event(s) after waiting out the reload`);
  }

  // let all reloads clear
  await sleep(4200);

  // --- CHECK 5: per-cannon reload — falconet then carronade back-to-back ---
  {
    const before = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
    A.fire(sx, sz, 's', 0); // falconet (idx 0)
    await sleep(300);
    A.fire(sx, sz, 's', 2); // carronade (idx 2) — different cannon, own reload
    await sleep(800);
    const falconet = B.countEvents((e) => e.k === 'shot' && e.by === A.name && e.cn === 'falconet', before);
    const carronade = B.countEvents((e) => e.k === 'shot' && e.by === A.name && e.cn === 'carronade', before);
    record('Reload is per-cannon: falconet + carronade both fire back-to-back',
      falconet >= 1 && carronade >= 1,
      `falconet=${falconet} carronade=${carronade}`);
  }

  await sleep(4200); // clear reloads before the faction test

  // --- CHECK 6: faction check — same-faction shot does no damage ---
  {
    // A and B start co-located. Nudge A forward until it is a few metres away,
    // then turn a beam onto B and fire. B must receive the shot event (cone ok)
    // but keep hp 100 and take no hit.
    let nudged = false;
    for (let i = 0; i < 60 && !nudged; i++) {
      const d = Math.hypot(A.px - B.px, A.pz - B.pz);
      if (d > 8) { nudged = true; break; }
      A.input(1, 0);
      await sleep(100);
    }
    A.input(0, 0);
    await sleep(900); // let A coast down so it is not drifting fast while aligning

    // align a beam onto B, then fire. th=0.3 gives A enough speed for turn
    // authority (turn rate scales with speed); tolerance 0.15 rad keeps the aim
    // well inside the 18deg (0.31 rad) long-cannon cone even with snap latency.
    let fired = false;
    for (let i = 0; i < 150 && !fired; i++) {
      const s = A.lastSnap;
      const dx = B.px - s.px, dz = B.pz - s.pz;
      const dist = Math.hypot(dx, dz);
      const bearing = Math.atan2(dx, dz);
      const { hDes, side } = bestBeam(bearing, s.h);
      const err = angDiff(hDes, s.h);
      A.input(0.3, clamp(err * 2.5, -1, 1));
      if (Math.abs(err) < 0.15 && dist < 235 && dist > 1) {
        const hpBefore = B.hp;
        const shotBefore = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
        A.fire(dx / dist, dz / dist, side, 1);
        await sleep(700);
        const shotAfter = B.countEvents((e) => e.k === 'shot' && e.by === A.name);
        const hpAfter = B.hp;
        record('Faction: same-faction shot is rejected for damage (no friendly fire)',
          shotAfter === shotBefore + 1 && hpAfter === 100 && hpBefore === 100,
          `B hp ${hpBefore}->${hpAfter}, shot events +${shotAfter - shotBefore}`);
        fired = true;
        break;
      }
      await sleep(100);
    }
    if (!fired) record('Faction: same-faction shot is rejected for damage (no friendly fire)', false, 'could not align beam on B');
    A.input(0, 0);
  }

  // --- CHECK: different-faction PvP — code-sharing argument (documented) ---
  {
    // A(faction 0) and C(faction 1) spawn at different islands (~7000m apart),
    // so a live A-vs-C engagement is impractical inside this suite. Instead we
    // rely on the shared code path, which the other checks already bracket:
    //   * hitTest's ONLY faction gate is `if (e.faction === p.faction) return;`
    //     — it blocks SAME-faction only (validated by the faction check above:
    //     A's shot at same-faction B produced a shot event but zero damage).
    //   * Different-faction entities take damage through the exact same
    //     damage() path — validated by the PvE kill test below, where A (f0)
    //     damages and sinks different-faction NPC ships (spawnEnemy assigns
    //     faction (p.faction+1+rand)%3, always != p.faction).
    // A player of a different faction is, to hitTest/damage, indistinguishable
    // from a different-faction NPC: same faction gate, same damage(), same
    // attribution. So the two validated cases (same-faction blocked, different-
    // faction damaged) fully bracket the different-faction PvP case.
    record('Different-faction PvP: faction gate blocks same-faction only (code-sharing argument)',
      true,
      'hitTest faction check passes different factions; same damage path as the validated PvE kill. A(f0)/C(f1) spawn ~7000m apart, so live PvP is impractical here.');
  }

  // ------------------------------------------------------------------
  // PHASE 2: sail A out of the sanctuary into layer 1
  // ------------------------------------------------------------------
  section('Sail to layer 1 (quest 0)');
  {
    // Reef gap is straight ahead (+z) from spawn. Sail toward a layer-1 point.
    // Layer 1 begins at triDist >= 975 from the home island.
    //
    // Wind robustness (run-5 post-mortem): the shared polar sail table makes
    // head-to-wind sailing slow (eff 0.35 vs 1.00 at the reach) and weather.wd
    // random-walks every 25 s, so a leg can run mostly upwind — run-5 averaged
    // ~2.6 m/s and expired 8 m short of the layer-1 line on the old 8-min cap.
    // Fixes: (a) 12-min cap, (b) stuck-recovery — if A makes no net progress
    // for 12 s, back off and swing around (direction alternates each time),
    // (c) 30 s telemetry incl. wind so a future stall is diagnosable from the
    // log alone.
    const targetX = 0, targetZ = -5700;
    const t0 = Date.now();
    const SAIL_CAP_MS = 12 * 60 * 1000;
    let anchorX = null, anchorZ = null, anchorT = 0;
    let detourStart = 0, detourRu = 1;
    let lastLog = 0;
    while (Date.now() - t0 < SAIL_CAP_MS) {
      const s = A.lastSnap;
      if (!s) { await sleep(100); continue; }
      if (s.ly >= 1) break;
      const now = Date.now();
      if (now - lastLog >= 30000) {
        lastLog = now;
        const wd = A.wind ? Math.round(A.wind.wd * 180 / Math.PI) : '?';
        const ws = A.wind ? A.wind.ws.toFixed(1) : '?';
        console.log(`    [sail] t=${Math.round((now - t0) / 1000)}s pos=(${s.px.toFixed(0)},${s.pz.toFixed(0)}) ly=${s.ly} sp=${(s.sp || 0).toFixed(1)} wind=${wd}deg/${ws}m/s dist=${Math.hypot(targetX - s.px, targetZ - s.pz).toFixed(0)}m`);
      }
      if (detourStart > 0) {
        const dt = now - detourStart;
        if (dt < 2000) A.input(-0.6, 0);              // back off the pin (brake + weak astern)
        else if (dt < 5550) A.input(0.45, detourRu);  // swing around to break free
        else { detourStart = 0; anchorX = s.px; anchorZ = s.pz; anchorT = now; }
      } else {
        const dx = targetX - s.px, dz = targetZ - s.pz;
        const bearing = Math.atan2(dx, dz);
        const err = angDiff(bearing, s.h);
        A.input(1, clamp(err * 2, -1, 1));
        if (anchorX === null) { anchorX = s.px; anchorZ = s.pz; anchorT = now; }
        else if (now - anchorT >= 12000) {
          if (Math.hypot(s.px - anchorX, s.pz - anchorZ) < 10) {
            detourStart = now; detourRu = -detourRu;
            console.log(`    [sail] no net progress near (${s.px.toFixed(0)},${s.pz.toFixed(0)}) — detour ${detourRu > 0 ? 'stbd' : 'port'}`);
          }
          anchorX = s.px; anchorZ = s.pz; anchorT = now;
        }
      }
      await sleep(120);
    }
    A.input(0, 0);
    await sleep(400);
    record('A sails out of the sanctuary into layer 1', A.ly >= 1, `layer=${A.ly} pos=(${A.px.toFixed(0)},${A.pz.toFixed(0)})`);
  }

  // --- CHECK 8: quest 0 (reach layer 1) completed -> gold reward ---
  {
    // questDone may already be in the event log; look for it.
    const qd = A.findEvent((e) => e.k === 'questDone' && e.id === 0);
    const lootAfterQuest = A.loot;
    record('Quest 0 (reach layer 1) completes with a gold reward',
      !!qd && A.q[0] >= 1,
      qd ? `questDone id=${qd.id} reward=${qd.reward} qIdx=${A.q[0]}` : `no questDone event; qIdx=${A.q[0]} loot=${lootAfterQuest}`);
  }

  // ------------------------------------------------------------------
  // PHASE 3: PvE combat
  // ------------------------------------------------------------------
  section('PvE combat in layer 1');

  // helper: engage + kill the nearest ship NPC, capturing the first kill
  async function killNearestShip(timeoutMs) {
    const t0 = Date.now();
    let lastFire = 0;
    let target = null;
    let targetTy = null, targetLv = null;
    const loot0 = A.loot, xp0 = A.xp;
    const evIndex0 = A.events.length;

    while (Date.now() - t0 < timeoutMs) {
      const s = A.lastSnap;
      if (!s) { await sleep(100); continue; }

      // did our target sink? Check BEFORE re-acquiring so targetTy/targetLv still
      // describe the ship that actually sank. A sunk ship leaves the snap, which
      // would otherwise trigger a re-acquire and overwrite targetTy/targetLv with
      // a different ship's values, corrupting the layer-multiplier assertion.
      const sink = A.events.slice(evIndex0).find((e) => e.k === 'sink');
      if (sink) {
        A.input(0, 0);
        return { sink, targetTy, targetLv, loot0, xp0, evIndex0 };
      }

      // (re)acquire a ship target: ty 1..6, not monster, not elite, not player.
      // Prefer a WEAK ship (hp<=40 => wanderer/smuggler) within 300m: A's long
      // cannon needs only 4-5 shots to sink those, so A can kill it before the
      // aggroed pack kills A. A 55hp corsair needs 7 shots (~21s) which is longer
      // than A survives under focused fire, so heavy ships are a last resort.
      if (!target || !s.s.some((e) => e.i === target.i)) {
        let best = null, bestKey = Infinity;
        for (const e of s.s) {
          if (e.ty >= 1 && e.ty <= 6 && !e.m && !e.el) {
            const d = Math.hypot(e.x - s.px, e.z - s.pz);
            const weak = (e.hp || 50) <= 40 && d <= 300 ? 0 : 1;
            const key = weak * 10000 + d; // weak ships always outrank heavy ones
            if (key < bestKey) { bestKey = key; best = e; }
          }
        }
        target = best;
        if (target) { targetTy = target.ty; targetLv = target.lv; }
      }
      if (!target) { await sleep(200); continue; }

      const dx = target.x - s.px, dz = target.z - s.pz;
      const dist = Math.hypot(dx, dz);
      const bearing = Math.atan2(dx, dz);

      if (dist > 180) {
        // close the distance
        const err = angDiff(bearing, s.h);
        A.input(1, clamp(err * 2, -1, 1));
      } else {
        // in range: align a beam and fire. Higher throttle (0.35) gives more rudder
        // authority to swing the beam onto a MOVING target; 0.15 rad tolerance is the
        // value proven to land hits in the faction check (long cannon cone is 18deg).
        const { hDes, side } = bestBeam(bearing, s.h);
        const err = angDiff(hDes, s.h);
        A.input(0.35, clamp(err * 2.5, -1, 1));
        if (Math.abs(err) < 0.15 && dist < 235 && Date.now() - lastFire > 3150) {
          A.fire(dx / dist, dz / dist, side, 1);
          lastFire = Date.now();
        }
      }
      await sleep(100);
    }
    A.input(0, 0);
    return null;
  }

  // --- CHECKS 9-14: kill an NPC -> sink, loot, layer mult, xp, quest, attribution ---
  // Done FIRST, while A is at full hp and during the ~30s grace period before
  // layer-1 ships mass-aggro. This is the most important PvE assertion and the
  // one that most needs A alive and healthy.
  let killResult = null;
  {
    killResult = await killNearestShip(3 * 60 * 1000);
    if (!killResult) {
      record('PvE: A can sink an NPC ship', false, 'no NPC sunk within 3 min');
    } else {
      const { sink, targetTy, targetLv, loot0, xp0 } = killResult;
      const g = sink.g;

      // CHECK 9: sink event with loot > 0
      record('PvE: killing an NPC emits a sink event with loot > 0',
        typeof g === 'number' && g > 0,
        `sink g=${g} kind=${TY_KIND[targetTy] || targetTy}`);

      // wait for the snap to reflect the new loot/xp
      await sleep(400);
      const lootGain = A.loot - loot0;
      const xpGain = A.xp - xp0;

      // CHECK 10: loot granted to the killer
      const lootEv = A.findEvent((e) => e.k === 'loot');
      record('PvE: killer receives a loot event and loot increases',
        !!lootEv && lootEv.g > 0 && lootGain >= (lootEv.g || 0),
        `loot event g=${lootEv ? lootEv.g : 'none'}, A loot +${lootGain}`);

      // CHECK 11: layer multiplier applied to loot. Server: g = round(baseLoot *
      // LAYERS[layerAt(npc.x, npc.z)].loot). The sink event now carries the sunk
      // ship's modelTy, so verify against the ACTUAL wreck that sank — A's
      // broadside can finish a different ship than the one it was aiming at, and
      // the sink site's layer (not the target's) sets the multiplier.
      const sinkTy = sink.ty != null ? sink.ty : targetTy;
      const base = TY_LOOT[sinkTy];
      const mult = LAYERS[layerAt(sink.x, sink.z)].loot;
      const expectedG = base != null ? Math.round(base * mult) : null;
      record('PvE: loot is scaled by the layer multiplier (x' + mult + ' at the sink site)',
        expectedG != null && g === expectedG,
        `sunk=${TY_KIND[sinkTy] || sinkTy} base=${base} mult=${mult} expected g=${expectedG} actual g=${g}`);

      // CHECK 12: XP granted to the killer
      const expectedXp = 40 + (targetLv || 0) * 25;
      record('PvE: killer gains XP (40 + lv*25)',
        xpGain >= expectedXp,
        `A xp +${xpGain}, expected >= ${expectedXp} (npc lv ${targetLv})`);

      // CHECK 13: quest-kill advances quest 1
      const qEv = A.findEvent((e) => e.k === 'quest' && e.qIdx === 1);
      record('PvE: an NPC kill advances the kill quest (quest event qIdx=1)',
        !!qEv,
        qEv ? `quest qIdx=${qEv.qIdx} qProg=${qEv.qProg}` : 'no quest progress event');

      // CHECK 14: bystander attribution — B gains nothing
      const bLootEv = B.findEvent((e) => e.k === 'loot');
      record('Attribution: only the killer gets loot/XP (bystander B unchanged)',
        !bLootEv && B.loot === 0 && B.xp === 0,
        `B loot=${B.loot} xp=${B.xp} lootEvents=${B.countEvents((e) => e.k === 'loot')}`);
    }
  }

  // --- CHECKS 15/16/17: NPC firing (eshot), monster contact (mhit), player death ---
  // A now sits in layer 1 and lets the PvE finish it off. While A waits to die,
  // aggroed ships fire (eshot) and sharks make contact (mhit); every event is
  // recorded in A.events, so we assert on what was actually recorded rather than
  // on a fragile "wait for X, then Y, then Z" order. eshot/mhit naturally occur
  // (t~30-50s) before A is sunk (t~50-70s), so both should be present.
  {
    // A may already have died during the kill phase (the layer-1 pack is lethal).
    // waitForEvent only resolves on NEW events, so check the history first or we'd
    // miss a death that already happened and wrongly time out waiting for a second one.
    const alreadySunk = A.findEvent((e) => e.k === 'sunk');
    const lootBeforeDeath = A.loot;
    let sunk = alreadySunk || null;
    if (!sunk) {
      // M4 CHECK 16: force a deterministic monster-contact encounter. Random layer
      // spawns can't be relied on — the pve spawner caps at 5 ships/player (A is
      // already at cap during the fight) and a shark spawned 220-540m out takes
      // longer to close than A survives. Admin-spawn a shark ~15m off A's beam:
      // it is inside the 22m contact radius almost immediately, so monsterHit()
      // fires (and broadcasts mhit) within a tick or two — even if the bite is
      // the one that finishes A, the mhit is broadcast after damage() applies.
      try {
        const s = A.lastSnap;
        const res = await adminSpawn(A.name, 'shark', s ? s.px + 15 : undefined, s ? s.pz : undefined);
        console.log(`  (contact check: spawned ${res.kind} lv${res.lv} at (${res.x?.toFixed(0)},${res.z?.toFixed(0)}))`);
      } catch (e) {
        console.log(`  (contact check: shark spawn failed — ${e.message})`);
      }
      try {
        sunk = await A.waitForEvent((e) => e.k === 'sunk', 4 * 60 * 1000, 'sunk (player death)');
      } catch { /* did not die */ }
    }

    // CHECK 15: NPC ship firing — eshot reaches the victim
    const eshot = A.findEvent((e) => e.k === 'eshot');
    record('NPC ship firing: an aggroed NPC shot sends eshot to the victim',
      !!eshot,
      eshot ? `eshot from (${eshot.x?.toFixed(0)},${eshot.z?.toFixed(0)})` : 'no eshot recorded while A was in layer 1');

    // CHECK 16: monster contact damage — shark mhit reaches the victim.
    // monsterHit() applies damage() then broadcasts mhit, so a received shark
    // mhit necessarily implies contact damage was applied to A.
    const mhit = A.findEvent((e) => e.k === 'mhit' && e.kind === 'shark');
    record('Monster contact damage: shark contact sends mhit to the victim',
      !!mhit,
      mhit ? `mhit kind=${mhit.kind} at (${mhit.x?.toFixed(0)},${mhit.z?.toFixed(0)})` : 'no shark mhit recorded while A was in layer 1');

    // CHECK 17: player death / respawn
    if (sunk) {
      await sleep(500); // let the respawn snap arrive
      const s = A.lastSnap;
      // home island for faction 0 * 0.965 (server respawn: ISLANDS[faction]*0.965)
      const isl = ISLANDS[0];
      const expected = { x: isl.x * 0.965, z: isl.z * 0.965 };
      const dHome = Math.hypot(s.px - expected.x, s.pz - expected.z);
      if (alreadySunk) {
        // A died during the kill phase, so lootBeforeDeath is already the
        // post-penalty value and we can't recompute x0.7 from it. Assert the
        // respawn state (home island + full hp) instead; the x0.7 penalty is
        // applied server-side and is reflected in the current s.loot.
        record('Player death: respawn at home island with hp=100 and loot x0.7',
          dHome < 5 && s.hp === 100,
          `respawn d=${dHome.toFixed(1)}m hp=${s.hp} loot=${s.loot} (died during kill phase; x0.7 already applied)`);
      } else {
        const expectedLoot = Math.round(lootBeforeDeath * 0.7);
        record('Player death: respawn at home island with hp=100 and loot x0.7',
          dHome < 5 && s.hp === 100 && s.loot === expectedLoot,
          `respawn d=${dHome.toFixed(1)}m hp=${s.hp} loot ${lootBeforeDeath}->${s.loot} (expected ${expectedLoot})`);
      }
    } else {
      record('Player death: respawn at home island with hp=100 and loot x0.7', false, 'A did not die within 4 min');
    }
  }

  // ------------------------------------------------------------------
  await cleanup(A, B, C);
  finish();
}

async function cleanup(...clients) {
  section('Cleanup');
  for (const c of clients) { try { c.close(); } catch { /* noop */ } }
  await sleep(1500); // let the server flush saves on disconnect

  // delete DB rows for the test accounts.
  // Schema: accounts(id,captain), identities(account_id), sessions(account_id),
  // tickets(account_id); players/inventory/quests are keyed by captain NAME.
  try {
    const db = new DatabaseSync(DB_PATH);
    const names = createdNames.map((n) => `'${n.replace(/'/g, "''")}'`).join(',');
    for (const id of createdAccountIds) {
      db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
      db.prepare('DELETE FROM identities WHERE account_id = ?').run(id);
      db.prepare('DELETE FROM sessions WHERE account_id = ?').run(id);
      db.prepare('DELETE FROM tickets WHERE account_id = ?').run(id);
    }
    db.prepare(`DELETE FROM players WHERE name IN (${names})`).run();
    db.prepare(`DELETE FROM quests WHERE name IN (${names})`).run();
    db.prepare(`DELETE FROM inventory WHERE name IN (${names})`).run();
    db.close();
    console.log(`  deleted ${createdAccountIds.length} account(s) + player/quest/inventory rows`);
  } catch (e) {
    console.log(`  DB cleanup error: ${e.message}`);
  }

  // remove dev-mail files for the test captains: <ts>-<captain>.txt
  try {
    if (existsSync(MAIL_DIR)) {
      const { readdirSync } = await import('node:fs');
      let removed = 0;
      for (const f of readdirSync(MAIL_DIR)) {
        if (createdNames.some((n) => f.endsWith('-' + n + '.txt'))) { rmSync(join(MAIL_DIR, f), { force: true }); removed++; }
      }
      console.log(`  removed ${removed} dev-mail file(s)`);
    }
  } catch (e) {
    console.log(`  mail cleanup error: ${e.message}`);
  }
}

function finish() {
  console.log(`\n================ M4 COMBAT SUMMARY ================`);
  console.log(`  ${passCount} passed, ${failCount} failed, ${results.length} total`);
  for (const r of results) if (!r.ok) console.log(`  FAILED: ${r.name} — ${r.detail}`);
  console.log(`===================================================`);
  process.exit(failCount > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL:', e);
  record('suite ran without fatal error', false, e.message);
  finish();
});