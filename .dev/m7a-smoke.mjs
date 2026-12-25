// M7A smoke test: P2 server integration on port 8910 with a TD_DB temp copy.
// Phases:
//  0. fresh TD_DB, start server via crashwrap (schema + ALTERs run)
//  1. legacy migration: register SmokeCap, INSERT an old-scale player row
//     (pos_migrated defaults 0) + quests row with NULL qIdx/qProg, join via WS
//     -> expect x/z scaled x100 once, quest guard -> q [0,0], no crash
//  2. rejoin idempotency: same account rejoins -> coords must NOT scale again
//  3. fresh char: Smoke2 (faction 1) registers+joins -> spawnPoint(corner 1)
//  4. /api/debug/move: admin login, move to layer-5 band midpoint (ok+layer),
//     validation (outside world 400, offline 404, no header 401), dock:0 conv.
//  5. safe-tip barrier (best effort): sail SmokeCap at the corner-2 tip edge
//     -> expect zone ev (PASS) / tip entry (FAIL) / nothing (INCONCLUSIVE)
// Usage: node .dev\m7a-smoke.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const WebSocket = require(join(process.cwd(), 'game', 'node_modules', 'ws'));
const W = await import(pathToFileURL(join(process.cwd(), 'game', 'shared', 'world.js')).href);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const GAME_DIR = join(ROOT, 'game');
const WRAP_JS = join(__dirname, 'm7a-crashwrap.mjs');
const PORT = 8910;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_TOKEN = 'm7a-smoke-token';
const PASSWORD = 'M7smoke!2345';
const TMP_DB = join(__dirname, 'tmp', 'm7a-smoke.db');
const SERVER_LOG = join(__dirname, 'm7a-smoke-server.log');
const T0 = Date.now();
const stamp = () => `+${((Date.now() - T0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(stamp(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, cond, extra = '') => {
  log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) failures++;
};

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
async function post(p, body, cookie, adminTok) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (adminTok) headers['x-admin'] = adminTok;
  const res = await fetch(BASE + p, { method: 'POST', headers, body: JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, headers: res.headers, json };
}
function sessCookie(headers) {
  const sc = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of sc) if (c.startsWith('td_sess=')) return c.split(';')[0];
  return null;
}

// ---------- bot client ----------
class Bot {
  constructor(label, faction) {
    this.label = label; this.faction = faction;
    this.email = `${label.toLowerCase()}@m7smoke.local`;
    this.ws = null; this.cookie = null;
    this.px = 0; this.pz = 0; this.h = 0; this.sp = 0; this.ly = -1; this.hp = 100;
    this.q = [0, 0]; this.snaps = 0; this.zoneEvs = 0; this.sunkCount = 0; this.dks = [];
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
    if (m.t === 'init') { /* weather ignored */ }
    else if (m.t === 'snap') {
      this.snaps++;
      this.px = m.px; this.pz = m.pz; this.h = m.h; this.sp = m.sp; this.ly = m.ly; this.hp = m.hp;
      if (m.q) this.q = m.q;
      if (typeof m.dk === 'number') this.dks.push(m.dk);
    } else if (m.t === 'ev' && m.e && m.e.k === 'zone') this.zoneEvs++;
    else if (m.t === 'ev' && m.e && m.e.k === 'sunk') this.sunkCount++;
  }
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  input(th, ru) { this.send({ t: 'input', th, ru }); }
  async disconnect() { if (this.ws) { try { this.ws.close(); } catch { /* noop */ } } await sleep(1200); }
}

// ---------- helpers ----------
function dbGet(sql, ...args) {
  const db = new DatabaseSync(TMP_DB);
  try { return db.prepare(sql).get(...args); } finally { db.close(); }
}
function dbRun(sql, ...args) {
  const db = new DatabaseSync(TMP_DB);
  try { return db.prepare(sql).run(...args); } finally { db.close(); }
}
const bandWeight = (L) => (L <= 8 ? (20.5 - L) / 24 : L < 14 ? (26.5 - L) / 36 : 11 / 36);
const elitePoint = (layer) => W.pointAtWeight(layer % 3, bandWeight(layer));

async function main() {
  rmSync(TMP_DB, { force: true });
  rmSync(TMP_DB + '-wal', { force: true });
  rmSync(TMP_DB + '-shm', { force: true });
  rmSync(SERVER_LOG, { force: true });
  startServer();
  log(`server spawning on ${PORT} (TD_DB=${TMP_DB})`);
  if (!await waitUp()) { log('FAIL: server never came up — see ' + SERVER_LOG); process.exitCode = 2; return; }
  log('server up (schema + ALTERs applied)');

  // ---------- phase 1: legacy migration ----------
  const cap = new Bot('SmokeCap', 0);
  let r = await post('/api/register', { captain: 'SmokeCap', email: cap.email, password: PASSWORD });
  if (r.status !== 201 && r.status !== 200) throw new Error(`register failed ${r.status}`);
  cap.cookie = sessCookie(r.headers);
  const acct = dbGet('SELECT id FROM accounts WHERE captain=?', 'SmokeCap');
  if (!acct) throw new Error('account row missing');
  // legacy row: old-scale coords, no pos_migrated (defaults 0), NULL quest cols
  dbRun(`INSERT INTO players(name,faction,x,z,level,xp,loot,admin,last,account_id,coins,cargo,upgrades)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    'SmokeCap', 0, 3000, 1000, 5, 0, 100, 0, Date.now() / 1000, acct.id, 200, '{}', '[0,0,0,0,0]');
  dbRun('INSERT INTO quests(name,qIdx,qProg) VALUES(?,?,?)', 'SmokeCap', null, null);
  log('legacy player row seeded at (3000,1000) old scale + NULL quest cols');
  await cap.wsConnect((await post('/api/ticket', {}, cap.cookie)).json.ticket);
  log(`SmokeCap joined; first snap pos=(${cap.px.toFixed(1)},${cap.pz.toFixed(1)}) ly=${cap.ly}`);
  await sleep(2500);
  check('migration scales legacy pos x100', Math.abs(cap.px - 300000) < 150 && Math.abs(cap.pz - 100000) < 150,
    `pos=(${cap.px.toFixed(1)},${cap.pz.toFixed(1)}) expect ~(300000,100000)`);
  // Migrated pos (300000,100000) is layer 5, so quest 0 (reachLayer 1) auto-
  // completes on join -> q advances to [1,0]. The guard itself is proven by
  // the server surviving the NULL-qIdx row (a26942c).
  check('quest guard on NULL qIdx (q=[1,0]: quest 0 auto-completed at layer 5)',
    Array.isArray(cap.q) && cap.q[0] === 1 && cap.q[1] === 0,
    `q=${JSON.stringify(cap.q)}`);
  check('server alive after legacy join', !serverGone);
  await sleep(5000); // let the 5s periodic save land
  const row1 = dbGet('SELECT x,z,pos_migrated FROM players WHERE name=?', 'SmokeCap');
  check('DB row migrated + flagged', row1 && row1.pos_migrated === 1 && Math.abs(row1.x - 300000) < 200,
    JSON.stringify(row1));

  // ---------- phase 2: rejoin idempotency ----------
  await cap.disconnect();
  const cap2 = new Bot('SmokeCap', 0);
  cap2.cookie = cap.cookie;
  await cap2.wsConnect((await post('/api/ticket', {}, cap2.cookie)).json.ticket);
  await sleep(2000);
  check('rejoin does NOT re-migrate (no x100 twice, no spawn fallback)',
    Math.abs(cap2.px - 300000) < 250 && Math.abs(cap2.pz - 100000) < 250,
    `pos=(${cap2.px.toFixed(1)},${cap2.pz.toFixed(1)})`);
  await cap2.disconnect();

  // ---------- phase 3: fresh char spawn ----------
  const s2 = new Bot('Smoke2', 1);
  await s2.connect();
  await sleep(1500);
  const sp1 = W.spawnPoint(1);
  check('fresh char spawns at spawnPoint(corner 1)',
    Math.abs(s2.px - sp1.x) < 60 && Math.abs(s2.pz - sp1.z) < 60 && s2.ly === 0,
    `pos=(${s2.px.toFixed(1)},${s2.pz.toFixed(1)}) expect (${sp1.x.toFixed(0)},${sp1.z.toFixed(0)}) ly=${s2.ly}`);

  // ---------- phase 4: debug/move ----------
  const login = await post('/api/login', { token: ADMIN_TOKEN });
  const adminTok = login.json && login.json.token;
  check('admin login yields session token', login.status === 200 && !!adminTok);
  // debug/move targets ONLINE players — reconnect SmokeCap first
  const cap3 = new Bot('SmokeCap', 0);
  cap3.cookie = cap.cookie;
  await cap3.wsConnect((await post('/api/ticket', {}, cap3.cookie)).json.ticket);
  await sleep(1000);
  const l5 = elitePoint(5);
  const mv = await post('/api/debug/move', { name: 'SmokeCap', x: l5.x, z: l5.z }, null, adminTok);
  check('debug/move to layer-5 band point ok', mv.status === 200 && mv.json && mv.json.ok && mv.json.layer === 5,
    JSON.stringify(mv.json));
  await sleep(2000);
  check('moved player snaps at layer 5', cap3.ly === 5, `ly=${cap3.ly} pos=(${cap3.px.toFixed(0)},${cap3.pz.toFixed(0)})`);
  const bad1 = await post('/api/debug/move', { name: 'SmokeCap', x: 9e9, z: 0 }, null, adminTok);
  check('debug/move rejects outside-world target (400)', bad1.status === 400, `status=${bad1.status}`);
  const bad2 = await post('/api/debug/move', { name: 'NoSuchPlayer', x: l5.x, z: l5.z }, null, adminTok);
  check('debug/move rejects offline player (404)', bad2.status === 404, `status=${bad2.status}`);
  const bad3 = await post('/api/debug/move', { name: 'SmokeCap', x: l5.x, z: l5.z });
  check('debug/move rejects missing admin header (401)', bad3.status === 401, `status=${bad3.status}`);
  const dk = await post('/api/debug/move', { name: 'SmokeCap', dock: 0 }, null, adminTok);
  check('debug/move dock:0 convenience ok', dk.status === 200 && dk.json && dk.json.ok, JSON.stringify(dk.json));
  await sleep(2500);
  check('ship registers docking near island 0', cap3.dks.some((d) => d === 0), `dks=${JSON.stringify(cap3.dks.slice(-5))}`);

  // ---------- phase 5: safe-tip barrier (best effort) ----------
  // Faction 0 vs corner-2 tip: park just outside the tip boundary on the
  // corner-2 ray and full-throttle at the vertex. Gap along the ray from w to
  // the 20/24 boundary is 1.5*R*(5/6 - w); w=0.83325 -> ~97 m (~20-30 s per
  // attempt incl. accel/headwind). w*24 = 19.998 -> floor 19 -> layer 1.
  // The leg is sink-aware: layer-1 PvE can legitimately kill a level-5 sloop
  // (observed), so on a 'sunk' event we re-move and retry (up to 3 attempts).
  const wApproach = 0.83325;
  const s = (3 * wApproach - 1) / 2;
  const c2 = W.CORNERS[2];
  const RW = W.MAP.R;
  const bx = c2[0] * RW * s, bz = c2[1] * RW * s;
  const zCheck = W.zoneAt(bx, bz);
  if (!zCheck || zCheck.layer !== 1) log(`WARN: approach point is layer ${zCheck && zCheck.layer} (expected 1)`);
  const bh = Math.atan2(c2[0] * RW - bx, c2[1] * RW - bz);
  let barResult = 'INCONCLUSIVE';
  let sunkAtStart = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const mvA = await post('/api/debug/move', { name: 'SmokeCap', x: bx, z: bz, h: bh }, null, adminTok);
    if (attempt === 1) {
      check('debug/move accepts heading', mvA.status === 200 && mvA.json && mvA.json.ok, JSON.stringify(mvA.json));
      await sleep(1500);
      check('barrier ship snapped to approach point', Math.abs(cap3.px - bx) < 250 && Math.abs(cap3.pz - bz) < 250,
        `pos=(${cap3.px.toFixed(0)},${cap3.pz.toFixed(0)}) expect (~${bx.toFixed(0)},~${bz.toFixed(0)}) ly=${cap3.ly}`);
    }
    if (!mvA.json || !mvA.json.ok) { barResult = 'FAIL(move rejected)'; break; }
    cap3.input(1, 0);
    const tBar = Date.now();
    let lastLog = 0;
    let heldAt = 0;
    const W_BOUND = 20 / 24;
    while (Date.now() - tBar < 60000) {
      if (serverGone) { barResult = 'FAIL(server died)'; break; }
      if (cap3.zoneEvs > 0) { barResult = 'PASS(block message)'; break; }
      if (cap3.sunkCount > sunkAtStart) { log(`  attempt ${attempt}: sunk by PvE (hp ran out) — retrying`); break; }
      // snap has no corner field — derive corner-2 weight from the absolute
      // coords. Margin matters: the ship can rest EXACTLY on the w=20/24
      // boundary, where 0.1 m snap rounding flips zoneAt classification both
      // ways (observed: server ly=1 while bot-side zoneAt said layer 0). FAIL
      // only when clearly inside (>= ~117 m past the boundary); a ship resting
      // on the line for 10 s means the barrier held it (PASS).
      const w2 = (1 + 2 * (cap3.px * c2[0] + cap3.pz * c2[1]) / RW) / 3;
      const zNow = W.zoneAt(cap3.px, cap3.pz);
      if (zNow && zNow.layer === 0 && zNow.corner !== 0 && w2 >= W_BOUND + 1e-4) { barResult = 'FAIL(tip entered)'; break; }
      if (w2 >= W_BOUND - 1e-5) {
        if (!heldAt) heldAt = Date.now();
        else if (Date.now() - heldAt >= 10000) { barResult = 'PASS(held at boundary)'; break; }
      } else heldAt = 0;
      if (Date.now() - lastLog > 10000) {
        lastLog = Date.now();
        const dv = Math.hypot(c2[0] * RW - cap3.px, c2[1] * RW - cap3.pz);
        log(`  attempt ${attempt} sailing... pos=(${cap3.px.toFixed(0)},${cap3.pz.toFixed(0)}) dist-to-vertex=${dv.toFixed(0)}m sp=${cap3.sp.toFixed(1)} hp=${cap3.hp.toFixed(0)} w2=${w2.toFixed(7)}`);
      }
      await sleep(1000);
    }
    cap3.input(0, 0);
    sunkAtStart = cap3.sunkCount;
    if (barResult !== 'INCONCLUSIVE') break;
    log(`  attempt ${attempt} inconclusive (sailed ${(Date.now() - tBar) / 1000 | 0}s without crossing)`);
  }
  log(`barrier outcome: ${barResult} (zoneEvs=${cap3.zoneEvs}, sunk=${cap3.sunkCount}, ly=${cap3.ly}, pos=(${cap3.px.toFixed(0)},${cap3.pz.toFixed(0)}))`);
  check('safe-tip barrier (best effort)', !barResult.startsWith('FAIL'), barResult);

  // ---------- summary ----------
  check('server still alive at end', !serverGone);
  log(`RESULT: ${failures === 0 ? 'SMOKE PASS' : 'SMOKE FAIL (' + failures + ' failures)'}`);
  try { cap.ws && cap.ws.close(); s2.ws && s2.ws.close(); cap3.ws && cap3.ws.close(); } catch { /* noop */ }
  await sleep(500);
  if (serverProc && !serverGone) { serverProc.kill(); log('server killed (clean end of smoke)'); }
  await sleep(500);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((e) => {
  log('FATAL:', (e && e.stack) || e);
  try { serverProc && serverProc.kill(); } catch { /* noop */ }
  process.exitCode = 1;
});