// cam-idle-probe.mjs — owner symptom repro: "the camera snaps back in place after
// ~1 min without touching it". The camera code has NO self-reset (verified by code
// review), so the suspect is a SERVER-driven ship relocation: an idle ship drifts on
// the wind, gets sunk by PvE, and respawns at the home island (server.js damage():
// e.x = isl.x*0.965 …) — the client re-snaps, which looks exactly like a camera reset.
//
// Scenario 1 (default): fresh account at the faction safe spawn tip, ZERO input.
// Scenario 2 (hostileKm>0): after join, admin-teleport the ship into hostile waters
//   (first layer>=1 point along home→center ray, at ~hostileKm from home), then idle.
//   Tests whether natural PvE finds and sinks an idle ship → home teleport.
// Scenario 3 (forceKind): like 2, but after 90 s idle also force-spawn a monster
//   next to the ship to deterministically exercise the sink→teleport path.
//
// Usage:  node cam-idle-probe.mjs [port=8911] [seconds=200] [sailSeconds=0] [hostileKm=0] [forceKind=]
// Env:    ADMIN_TOKEN required when hostileKm>0 (POST /api/login {token} → x-admin)
// Server: TD_DB=<fresh file> PORT=<port> node server.js  (never the production DB)
import WebSocket from 'ws';
import { spawnPoint, ISLANDS, inSafeZone, layerAt } from '../../shared/world.js';

const PORT = +(process.argv[2] || 8911);
const SECS = +(process.argv[3] || 200);
const SAIL = +(process.argv[4] || 0); // >0: hold full sail for the first N seconds, then idle
const HOSTILE_KM = +(process.argv[5] || 0); // >0: teleport into hostile waters first
const FORCE_KIND = process.argv[6] || ''; // e.g. 'shark' — force-spawn after 90 s idle
const URL = `http://localhost:${PORT}`;
const ADMIN = process.env.ADMIN_TOKEN || '';
const captain = 'ip' + Date.now().toString(36); // ≤16 chars — validCaptain cap
const email = captain + '@probe.local';
const password = 'ProbePass123!';

const log = (s) => console.log(`[probe ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${s}`);
const t0 = Date.now();

// ---- auth (same contract as bot.mjs: register → td_sess cookie → ticket) ----
async function post(p, b, cookie) {
  return fetch(URL + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: b ? JSON.stringify(b) : undefined,
  });
}
async function auth() {
  let r = await post('/api/register', { captain, email, password });
  if (r.status === 429) { await new Promise((s) => setTimeout(s, 4000)); r = await post('/api/register', { captain, email, password }); }
  if (r.status === 409) r = await post('/api/login', { user: email, password });
  if (!r.ok) throw new Error('auth failed HTTP ' + r.status);
  const m = /td_sess=([^;]+)/.exec(r.headers.get('set-cookie') || '');
  if (!m) throw new Error('no td_sess cookie in register/login response');
  const t = await post('/api/ticket', null, 'td_sess=' + m[1]);
  if (!t.ok) throw new Error('ticket failed HTTP ' + t.status);
  const j = await t.json();
  const ticket = j.ticket ?? j.token ?? j.t;
  if (!ticket) throw new Error('ticket response had no ticket field');
  return ticket;
}

const ticket = await auth();
const sp = spawnPoint(0);
log(`joined as ${captain} — spawnPoint(0)=(${Math.round(sp.x)}, ${Math.round(sp.z)}), home=(${Math.round(ISLANDS[0].x)}, ${Math.round(ISLANDS[0].z)})`);
log(`idling ${SECS}s` + (SAIL ? ` with ${SAIL}s of full sail first` : ' with ZERO input') + (HOSTILE_KM ? ` — HOSTILE mode (${HOSTILE_KM}km out)` : '') + (FORCE_KIND ? ` — force-spawn ${FORCE_KIND} @90s` : ''));

// ---- hostile placement: admin login + teleport along home→center ray ----
// (runs AFTER the WS join — /api/debug/move needs the player ONLINE)
async function adminSession() {
  const lr = await post('/api/login', { token: ADMIN });
  if (!lr.ok) throw new Error('admin login failed HTTP ' + lr.status);
  return (await lr.json()).token;
}
async function hostileMove() {
  const sess = await adminSession();
  // scan the ray home→map-center for the first layer>=1 point
  const home = ISLANDS[0];
  let target = null;
  for (let km = 1; km <= 300 && !target; km++) {
    const t = (km * 1000) / Math.hypot(home.x, home.z); // param along home→(0,0)
    const x = home.x * (1 - t), z = home.z * (1 - t);
    if (layerAt(x, z) >= 1) target = { x, z, km };
  }
  if (!target) throw new Error('no layer>=1 point found on the ray');
  const mr = await fetch(URL + '/api/debug/move', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin': sess },
    body: JSON.stringify({ name: captain, x: target.x, z: target.z }),
  });
  if (!mr.ok) throw new Error('debug/move failed HTTP ' + mr.status + ' ' + (await mr.text()).slice(0, 120));
  const mj = await mr.json();
  log(`teleported to (${Math.round(mj.x)}, ${Math.round(mj.z)}) layer=${mj.layer} safe=${inSafeZone(mj.x, mj.z) ? 1 : 0} (first hostile km on ray: ${target.km})`);
}
if (HOSTILE_KM > 0 && !ADMIN) throw new Error('HOSTILE mode needs ADMIN_TOKEN env');

const ws = new WebSocket(`ws://localhost:${PORT}/ws?ticket=${encodeURIComponent(ticket)}`);
let lastLog = 0, lastPx = null, lastPz = null, firstPx = null, firstPz = null;
let minHp = 100, snapCount = 0, sunkCount = 0, hitCount = 0;
const jumps = [];
let exitedSafe = null, maxDrift = 0;

ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'join', name: captain, faction: 0 }));
  if (HOSTILE_KM > 0) setTimeout(() => hostileMove().catch((e) => log('hostile move FAILED: ' + e.message)), 500);
});
ws.on('error', (e) => log('ws error: ' + e.message));
ws.on('close', (c, r) => log(`ws closed ${c} ${r || ''}`));

ws.on('message', (raw) => {
  let m; try { m = JSON.parse(raw); } catch { return; }
  if (m.t === 'init') { log(`init id=${m.id} name=${m.name} faction=${m.faction}`); return; }
  if (m.t === 'snap') {
    snapCount++;
    if (firstPx === null) { firstPx = m.px; firstPz = m.pz; }
    if (lastPx !== null) {
      const d = Math.hypot(m.px - lastPx, m.pz - lastPz);
      if (d > 300) jumps.push({ t: ((Date.now() - t0) / 1000).toFixed(1), d: Math.round(d), from: [Math.round(lastPx), Math.round(lastPz)], to: [Math.round(m.px), Math.round(m.pz)] });
    }
    lastPx = m.px; lastPz = m.pz;
    if (m.hp < minHp) minHp = m.hp;
    const drift = Math.hypot(m.px - firstPx, m.pz - firstPz);
    if (drift > maxDrift) maxDrift = drift;
    if (exitedSafe === null && !inSafeZone(m.px, m.pz)) { exitedSafe = (Date.now() - t0) / 1000; log(`LEFT SAFE ZONE at (${Math.round(m.px)}, ${Math.round(m.pz)}) layer=${m.ly}`); }
    if (Date.now() - lastLog > 1000) {
      lastLog = Date.now();
      const ents = m.s || [];
      const monsters = ents.filter((e) => e.m || e.el || e.b || e.ty === 'e').length;
      log(`pos=(${Math.round(m.px)}, ${Math.round(m.pz)}) hp=${m.hp} sp=${m.sp} ly=${m.ly} safe=${inSafeZone(m.px, m.pz) ? 1 : 0} ents=${ents.length} monsters=${monsters} drift=${Math.round(drift)}m`);
    }
    return;
  }
  if (m.t === 'ev') {
    const e = m.e || {};
    if (e.k === 'sunk') { sunkCount++; log(`*** SUNK *** ${e.m}`); }
    else if (e.k === 'hit') { hitCount++; log(`HIT d=${e.d} at (${Math.round(e.x)}, ${Math.round(e.z)})`); }
    else if (e.k === 'sink') log(`sink VFX at (${Math.round(e.x)}, ${Math.round(e.z)})`);
    else if (e.k !== 'prices' && e.k !== 'msg') log(`ev ${JSON.stringify(e).slice(0, 160)}`);
    return;
  }
  // weath / others: ignored
});

// optional sail phase: full throttle for the first SAIL seconds (input every 66 ms,
// same cadence as the real client), then hands off — zero input for the rest.
if (SAIL > 0) {
  const sailTimer = setInterval(() => {
    if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'input', th: 1, ru: 0 }));
  }, 66);
  setTimeout(() => { clearInterval(sailTimer); log('sail phase over — idling from here'); }, SAIL * 1000);
}

// optional forced monster spawn at 90 s (deterministic sink-path exercise)
if (FORCE_KIND) {
  setTimeout(async () => {
    if (lastPx === null) { log('force-spawn skipped — no position yet'); return; }
    try {
      const sess = await adminSession();
      const r = await fetch(URL + '/api/spawn', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin': sess },
        body: JSON.stringify({ name: captain, kind: FORCE_KIND, x: lastPx + 60, z: lastPz }),
      });
      log(`force-spawn ${FORCE_KIND} @(${Math.round(lastPx + 60)}, ${Math.round(lastPz)}) → HTTP ${r.status} ${r.ok ? JSON.stringify(await r.json()) : await r.text()}`);
    } catch (e) { log('force-spawn failed: ' + e.message); }
  }, 90_000);
}

setTimeout(() => {
  const dist = firstPx !== null ? Math.hypot(lastPx - firstPx, lastPz - firstPz) : 0;
  const dHome = lastPx !== null ? Math.hypot(lastPx - ISLANDS[0].x, lastPz - ISLANDS[0].z) : -1;
  const dSpawn = lastPx !== null ? Math.hypot(lastPx - sp.x, lastPz - sp.z) : -1;
  console.log('\n===== SUMMARY =====');
  console.log(`snaps=${snapCount}  totalDrift=${Math.round(dist)}m  maxDrift=${Math.round(maxDrift)}m`);
  console.log(`minHp=${minHp}  hits=${hitCount}  sunkEvents=${sunkCount}`);
  console.log(`exitedSafeAt=${exitedSafe === null ? 'never' : exitedSafe.toFixed(1) + 's'}`);
  console.log(`jumps>300m: ${jumps.length}`);
  for (const j of jumps) console.log(`  JUMP @${j.t}s  ${j.d}m  (${j.from}) -> (${j.to})`);
  console.log(`final=(${Math.round(lastPx)}, ${Math.round(lastPz)})  dHome=${Math.round(dHome)}m  dSpawn=${Math.round(dSpawn)}m`);
  try { ws.close(); } catch { /* ignore */ }
  process.exit(0);
}, SECS * 1000 + 2000);