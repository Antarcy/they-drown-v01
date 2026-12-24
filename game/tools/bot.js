// tools/bot.js — "Finn", an autonomous patrolling PvPvE bot for They Drown
// Connects to ws://localhost:8901/ws, joins as "Finn" (faction 0, Crown's Wake),
// sails OUT of the safe zone and patrols the first area on random waypoints,
// engages hostiles (PvE ty:1 + enemy players) within 220m, retreats when hurt.
// Run from the game folder: node tools/bot.js
// NOTE: game package.json has "type": "module" — this file uses ESM imports.
import WebSocket from 'ws';
import { MAP, ISLANDS, inTriangle, distToHome, CANNONS } from '../shared/world.js';

const URL = 'ws://localhost:8901/ws';
const NAME = process.env.BOT_NAME || 'Finn';
const FACTION = [0, 1, 2].includes(+process.env.BOT_FACTION) ? +process.env.BOT_FACTION : 0;
const HOME = ISLANDS[FACTION];          // Crown home island (world coords)

const WP_MIN = 700, WP_MAX = 2500;      // patrol waypoint band from home (m)
const SAFE_MARGIN = 90;                 // keep waypoints this far inside triangle
const ENGAGE_R = 220;                   // acquire + fire range (m)
const BOT_CANNON = 1;                   // Long Gun (cone ±18°, range 240m)
const FIRE_CD = 2600;                   // local cooldown (server reload is 2.5s)
const INPUT_MS = 100;                   // input send cadence
const STATUS_MS = 15000;                // status line cadence
const RETREAT_HP = 30;                  // retreat below this hp
const RESUME_HP = 45;                   // resume patrol above this hp
const WP_ARRIVE = 70;                   // waypoint reached within this (m)

let ws = null;
let myId = null;
let px = 0, pz = 0, hp = 0;
let lastSnapAt = 0;
let estH = 0;                           // estimated heading; forward = (sin h, cos h)
let lastPos = null;
let wp = null;                          // current patrol waypoint
let retreating = false;
let retreatSince = 0;
let lastFireAt = 0;
let stats = { shots: 0, kills: 0, loot: 0 };
const foes = new Map();                 // i -> {x,z,ty,f,vx,vz,t}

function log(...a) { console.log(`[${new Date().toISOString().slice(11, 23)}]`, ...a); }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(ax, az, bx, bz) { return Math.hypot(bx - ax, bz - az); }
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
function send(o) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); }

// Random legal waypoint 700-2500m from home, inside the map triangle.
function newWaypoint() {
  for (let i = 0; i < 80; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = WP_MIN + Math.random() * (WP_MAX - WP_MIN);
    const x = HOME.x + Math.cos(a) * r, z = HOME.z + Math.sin(a) * r;
    if (inTriangle(x, z, SAFE_MARGIN) && distToHome(FACTION, x, z) >= WP_MIN) return { x, z };
  }
  return { x: HOME.x * 0.95, z: HOME.z * 0.95 }; // B11: fallback inside the triangle, toward map center
}

function connect() {
  log('connecting to', URL);
  ws = new WebSocket(URL);
  ws.on('open', () => {
    log('connected; joining as', JSON.stringify(NAME), 'faction', FACTION);
    send({ t: 'join', name: NAME, faction: FACTION });
  });
  ws.on('message', (buf) => {
    let m; try { m = JSON.parse(buf.toString()); } catch { return; }
    handle(m);
  });
  ws.on('close', (code, reason) => {
    log('connection closed: code', code, String(reason || ''));
    wp = null; retreating = false; foes.clear();
    setTimeout(connect, 3000); // persist: auto-reconnect
  });
  ws.on('error', (e) => log('ws error:', e.message));
}

function handle(m) {
  switch (m.t) {
    case 'init':
      myId = m.id;
      log('init: id=' + m.id, 'name=' + m.name, 'faction=' + m.faction,
          'lv=' + m.lv, 'xp=' + m.xp, 'loot=' + m.loot);
      break;

    case 'snap': {
      lastSnapAt = Date.now();
      px = m.px; pz = m.pz; hp = m.hp;

      // estimate own heading from recent displacement (snap has no own h)
      if (lastPos) {
        const d = dist(lastPos.x, lastPos.z, px, pz);
        if (d > 0.3) estH = Math.atan2(px - lastPos.x, pz - lastPos.z);
      } else {
        estH = Math.atan2(-px, -pz); // server spawn faces map center
      }
      lastPos = { x: px, z: pz };

      // track entities (players ty:0 + PvE ty:1) with velocity for lead
      const now = lastSnapAt;
      const seen = new Set();
      for (const e of (m.s || [])) {
        seen.add(e.i);
        let f = foes.get(e.i);
        if (!f) { f = { x: e.x, z: e.z, t: now, vx: 0, vz: 0 }; foes.set(e.i, f); }
        else {
          const dt = Math.max(0.05, (now - f.t) / 1000);
          f.vx = (e.x - f.x) / dt; f.vz = (e.z - f.z) / dt;
          f.x = e.x; f.z = e.z; f.t = now;
        }
        f.ty = e.ty; f.f = e.f; f.hp = e.hp; f.lv = e.lv; f.n = e.n;
      }
      for (const k of foes.keys()) if (!seen.has(k)) foes.delete(k);
      break;
    }

    case 'ev': {
      const e = m.e || {};
      if (e.k === 'sink') { stats.kills++; log('EVENT sink at', Math.round(e.x), Math.round(e.z)); }
      else if (e.k === 'loot') { stats.loot += e.g || 0; log('EVENT loot +' + e.g); }
      else if (e.k === 'lvl') log('EVENT level up:', e.m);
      else if (e.k === 'sunk') { log('EVENT we were SUNK!'); retreating = false; wp = null; }
      else if (e.k === 'zone') log('EVENT zone:', e.m);
      break;
    }
  }
}

// Steer toward (tx,tz): heading error -> rudder, optional throttle.
function seek(tx, tz, th = 1) {
  const ta = Math.atan2(tx - px, tz - pz);       // forward = (sin h, cos h)
  const da = angDiff(ta, estH);
  const ru = clamp(da * 2.2, -1, 1);
  send({ t: 'input', th, ru: +ru.toFixed(3) });
}

function fireAt(t) {
  const now = Date.now();
  if (now - lastFireAt < FIRE_CD) return false;
  let dx = t.x - px, dz = t.z - pz;
  const d = Math.hypot(dx, dz);
  const c = CANNONS[BOT_CANNON];
  if (d > c.range || d < 0.001) return false; // beyond this cannon's range
  dx /= d; dz /= d;
  const fx = Math.sin(estH), fz = Math.cos(estH);
  const sgn = (dx * fz - dz * fx >= 0) ? 1 : -1; // side the aim favors (matches server)
  const nx = fz * sgn, nz = -fx * sgn;           // beam normal
  const coneRad = c.cone * Math.PI / 180;
  // only fire when the target sits inside the broadside cone — the server
  // rejects bow-on/stern-on aim, so firing outside it just wastes the shot
  if (Math.acos(Math.max(-1, Math.min(1, dx * nx + dz * nz))) > coneRad) return false;
  send({ t: 'fire', dx: +dx.toFixed(3), dz: +dz.toFixed(3), side: sgn > 0 ? 's' : 'p', cannon: BOT_CANNON });
  lastFireAt = now; stats.shots++;
  return true;
}

// Turn to PRESENT A BROADSIDE: put the target in the beam cone (≈±90° off the
// bow), choosing the side that needs less rudder. The old bow-on seek() aimed
// outside the cannon cone, so the server rejected every shot.
function presentBeam(t) {
  const ta = Math.atan2(t.x - px, t.z - pz);
  const hStar = ta - Math.PI / 2, hPort = ta + Math.PI / 2;
  const hDes = Math.abs(angDiff(hStar, estH)) <= Math.abs(angDiff(hPort, estH)) ? hStar : hPort;
  const ru = clamp(angDiff(hDes, estH) * 2.2, -1, 1);
  send({ t: 'input', th: t.d > 200 ? 1 : 0.6, ru: +ru.toFixed(3) });
}

// Nearest hostile (PvE ty:1 or enemy-faction player) within range.
function pickTarget(range) {
  let best = null, bestD = range;
  for (const f of foes.values()) {
    const hostile = f.ty === 1 || f.f !== FACTION;
    if (!hostile) continue;
    const d = dist(px, pz, f.x, f.z);
    if (d < bestD) { bestD = d; best = { ...f, d }; }
  }
  return best;
}

// --- main 100ms control loop ---
setInterval(() => {
  const now = Date.now();
  if (now - lastSnapAt > 4000) return; // no fresh data (or lost server)

  // retreat hysteresis (hp never regenerates — give up retreating after 45s)
  if (hp < RETREAT_HP && !retreating) { retreating = true; retreatSince = now; }
  else if (retreating && (hp >= RESUME_HP || now - retreatSince > 45000)) { retreating = false; wp = null; }

  // exodus: while still in/near the safe zone, sail out first — but still
  // shoot back at hostiles in range (fire-on-the-move; the server hit-tests
  // the shot direction, not the hull heading)
  const dHomeNow = distToHome(FACTION, px, pz);
  const exiting = dHomeNow < MAP.SAFE_R + 80;
  const target = retreating ? null : pickTarget(ENGAGE_R);
  if (target && !exiting) {
    // present a broadside (turn until the target is in the beam cone) and fire;
    // close the distance if still far
    const lead = clamp(target.d / 300, 0, 0.8);
    const aim = { x: target.x + target.vx * lead, z: target.z + target.vz * lead, d: target.d };
    presentBeam(aim);
    fireAt(aim);
    return;
  }
  if (target && exiting) {
    // defensive: keep sailing for the waypoint, fire at anything in range
    if (!wp || dist(px, pz, wp.x, wp.z) < WP_ARRIVE) wp = newWaypoint();
    seek(wp.x, wp.z);
    fireAt(target);
    return;
  }

  // patrol: cycle waypoints (retreat home when hurt, else outer band)
  if (retreating) {
    // B12: retreat all the way home; stop once inside SAFE_R * 0.7
    if (dist(px, pz, HOME.x, HOME.z) > MAP.SAFE_R * 0.7) { seek(HOME.x, HOME.z); return; }
    // home: circle gently inside the safe zone so we never sit still
    if (!wp || dist(px, pz, wp.x, wp.z) < WP_ARRIVE) {
      const a = Math.random() * Math.PI * 2, r = 120 + Math.random() * 280;
      wp = { x: HOME.x + Math.cos(a) * r, z: HOME.z + Math.sin(a) * r };
    }
    seek(wp.x, wp.z, 0.6);
    return;
  }

  if (!wp || dist(px, pz, wp.x, wp.z) < WP_ARRIVE) {
    wp = newWaypoint();
    log('new waypoint', Math.round(wp.x), Math.round(wp.z),
        '(' + Math.round(distToHome(FACTION, wp.x, wp.z)) + 'm from home)');
  }
  seek(wp.x, wp.z);
}, INPUT_MS);

// --- status line every 15s ---
setInterval(() => {
  const dHome = Math.round(distToHome(FACTION, px, pz));
  log(`STATUS pos=(${Math.round(px)},${Math.round(pz)}) dHome=${dHome}m hp=${hp}` +
      ` mode=${retreating ? 'RETREAT' : dHome < MAP.SAFE_R + 80 ? 'EXODUS' : wp ? 'PATROL' : 'JOINING'}` +
      ` wp=${wp ? `(${Math.round(wp.x)},${Math.round(wp.z)})` : '-'}` +
      ` shots=${stats.shots} kills=${stats.kills} loot=${stats.loot}` +
      ` foesSeen=${foes.size}`);
}, STATUS_MS);

connect();