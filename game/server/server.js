// They Drown — authoritative server (Node 26, node:sqlite + ws)
// Design per Deep (coordinator): 15Hz tick, 256m chunks, 3x3 interest, weather 1Hz broadcast.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAP, FACTIONS, ISLANDS, VERTS, triDist, inTriangle, distToHome, xpForLevel, rocks } from '../shared/world.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(ROOT, '..');
const PORT = process.env.PORT || 8901;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'DROWN-ADMIN-2026';
const DT = 1 / 15;

// ---------- persistence ----------
let db = null;
try {
  const { DatabaseSync } = await import('node:sqlite');
  db = new DatabaseSync(path.join(GAME, 'game.db'));
  db.exec(`PRAGMA journal_mode=WAL;`);
  db.exec(`CREATE TABLE IF NOT EXISTS players(name TEXT PRIMARY KEY, faction INT, x REAL, z REAL, level INT, xp INT, loot INT, admin INT, last REAL);`);
  db.exec(`CREATE TABLE IF NOT EXISTS inventory(name TEXT, item TEXT, qty INT, PRIMARY KEY(name,item));`);
  console.log('[db] sqlite OK');
} catch (e) {
  console.log('[db] sqlite unavailable, using memory store:', e.message);
  db = null;
}
const memPlayers = new Map();
const memInv = new Map();
const save = (p) => {
  p.last = Date.now() / 1000;
  if (db) {
    db.prepare(`INSERT INTO players(name,faction,x,z,level,xp,loot,admin,last) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(name) DO UPDATE SET faction=excluded.faction,x=excluded.x,z=excluded.z,level=excluded.level,xp=excluded.xp,loot=excluded.loot,admin=excluded.admin,last=excluded.last`)
      .run(p.name, p.faction, p.x, p.z, p.lv, p.xp, p.loot, p.admin ? 1 : 0, p.last);
  } else memPlayers.set(p.name, { ...p });
};
const load = (name) => {
  if (db) {
    const r = db.prepare(`SELECT * FROM players WHERE name=?`).get(name);
    if (r) return { name: r.name, faction: r.faction, x: r.x, z: r.z, lv: r.level, xp: r.xp, loot: r.loot, admin: !!r.admin };
  }
  return memPlayers.get(name) || null;
};
const grantInv = (name, item, qty) => {
  if (db) {
    db.prepare(`INSERT INTO inventory(name,item,qty) VALUES(?,?,?) ON CONFLICT(name,item) DO UPDATE SET qty=excluded.qty`).run(name, item, qty);
  } else {
    const m = memInv.get(name) || {};
    m[item] = qty; memInv.set(name, m);
  }
};

// ---------- weather (Markov chain per Deep) ----------
const WSTATE = ['CALM', 'BREEZE', 'GALE', 'TEMPEST'];
const WTRANS = [
  [0.80, 0.15, 0.04, 0.01],
  [0.30, 0.50, 0.17, 0.03],
  [0.12, 0.30, 0.45, 0.13],
  [0.10, 0.25, 0.40, 0.25],
];
const WCFG = {
  CALM:   { ws: 5,  amp: 0.7, fog: 0.20, shadow: 300, vis: 900, sun: 1.0 },
  BREEZE: { ws: 9,  amp: 1.0, fog: 0.35, shadow: 450, vis: 750, sun: 0.9 },
  GALE:   { ws: 15, amp: 1.35, fog: 0.55, shadow: 650, vis: 600, sun: 0.65 },
  TEMPEST:{ ws: 24, amp: 1.7, fog: 0.75, shadow: 800, vis: 450, sun: 0.4 },
};
let weather = { state: 'BREEZE', wd: Math.random() * Math.PI * 2, ws: 9 };
function stepWeather() {
  const i = WSTATE.indexOf(weather.state);
  const r = Math.random(); let acc = 0, ni = i;
  for (let k = 0; k < 4; k++) { acc += WTRANS[i][k]; if (r < acc) { ni = k; break; } }
  weather = { state: WSTATE[ni], wd: (weather.wd + (Math.random() - 0.5) * 0.9) % (Math.PI * 2), ws: WCFG[WSTATE[ni]].ws * (0.85 + Math.random() * 0.3) };
}
setInterval(stepWeather, 25000);
const windVec = () => ({ x: Math.sin(weather.wd), z: Math.cos(weather.wd) });

// ---------- static world ----------
const ROCKS = rocks();

// ---------- boat physics helpers (Deep QC sign-off) ----------
// points of sail: cosT = dot(heading, wind); 1 = dead downwind, -1 = dead upwind
const EFF_TABLE = [[-1.0, 0.45], [-0.87, 0.55], [-0.5, 0.8], [0, 1.0], [0.5, 0.92], [0.87, 0.75], [1.0, 0.65]];
function effFromCos(cosT) {
  for (let i = 1; i < EFF_TABLE.length; i++) {
    if (cosT <= EFF_TABLE[i][0]) {
      const [c0, e0] = EFF_TABLE[i - 1], [c1, e1] = EFF_TABLE[i];
      return e0 + ((e1 - e0) * (cosT - c0)) / (c1 - c0);
    }
  }
  return 0.65;
}
function smooth01(x) { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); }

// ---------- players / entities ----------
const players = new Map(); // id -> player
let nextId = 1;
const sessions = new Map(); // admin session token -> expiry

// ---------- http + static + admin REST ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.db': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (p.startsWith('/api/')) return api(req, res, u);
  let file = null;
  if (p === '/' || p === '/index.html') file = path.join(GAME, 'client', 'index.html');
  else if (p.startsWith('/client/')) file = path.join(GAME, 'client', p.slice(8));
  else if (p.startsWith('/admin/')) file = path.join(GAME, 'admin', p.slice(7));
  else if (p.startsWith('/shared/')) file = path.join(GAME, 'shared', p.slice(8));
  let isFile = false;
  try { isFile = fs.statSync(file).isFile(); } catch { /* missing */ }
  if (!file || !isFile) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  const rs = fs.createReadStream(file);
  rs.on('error', () => res.end());
  rs.pipe(res);
});

function readBody(req) {
  return new Promise((res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch { res({}); } });
  });
}
function authed(req) {
  const t = req.headers['x-admin'] || '';
  return sessions.has(t) && sessions.get(t) > Date.now();
}
async function api(req, res, u) {
  res.setHeader('Content-Type', 'application/json');
  const p = u.pathname;
  if (req.method === 'POST' && p === '/api/login') {
    const b = await readBody(req);
    if (b.token !== ADMIN_TOKEN) { res.writeHead(403); return res.end(JSON.stringify({ ok: false })); }
    const t = 'sess-' + Math.random().toString(36).slice(2);
    sessions.set(t, Date.now() + 4 * 3600e3);
    return res.end(JSON.stringify({ ok: true, token: t }));
  }
  if (!authed(req)) { res.writeHead(401); return res.end(JSON.stringify({ ok: false, err: 'unauthorized' })); }
  if (req.method === 'GET' && p === '/api/players') {
    const list = db
      ? db.prepare('SELECT name,faction,level,xp,loot,admin,x,z FROM players').all()
      : [...memPlayers.values()].map((p) => ({ name: p.name, faction: p.faction, level: p.lv, xp: p.xp, loot: p.loot, admin: p.admin ? 1 : 0, x: p.x, z: p.z }));
    return res.end(JSON.stringify({ ok: true, players: list }));
  }
  if (req.method === 'POST' && p === '/api/player') {
    const b = await readBody(req);
    const row = db ? db.prepare('SELECT * FROM players WHERE name=?').get(b.name) : memPlayers.get(b.name);
    if (!row) { res.writeHead(404); return res.end(JSON.stringify({ ok: false })); }
    if (b.admin !== undefined) {
      const v = b.admin ? 1 : 0;
      if (db) db.prepare('UPDATE players SET admin=? WHERE name=?').run(v, b.name);
      else row.admin = v;
    }
    if (b.level !== undefined) {
      if (db) db.prepare('UPDATE players SET level=? WHERE name=?').run(b.level, b.name);
      else row.lv = b.level;
    }
    if (b.loot !== undefined) {
      if (db) db.prepare('UPDATE players SET loot=? WHERE name=?').run(b.loot, b.name);
      else row.loot = b.loot;
    }
    return res.end(JSON.stringify({ ok: true }));
  }
  if (req.method === 'GET' && p.startsWith('/api/inventory/')) {
    const name = decodeURIComponent(p.slice(15));
    const items = db
      ? db.prepare('SELECT item,qty FROM inventory WHERE name=?').all(name)
      : Object.entries(memInv.get(name) || {}).map(([item, qty]) => ({ item, qty }));
    return res.end(JSON.stringify({ ok: true, items }));
  }
  if (req.method === 'POST' && p === '/api/inventory') {
    const b = await readBody(req);
    grantInv(b.name, b.item || 'gold', b.qty ?? 0);
    return res.end(JSON.stringify({ ok: true }));
  }
  res.writeHead(404); res.end(JSON.stringify({ ok: false }));
}

// ---------- websocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const p = {
    id: nextId++, ws, name: null, faction: 0,
    x: 0, z: 0, h: 0, sp: 0, vx: 0, vz: 0, hp: 100, lv: 1, xp: 0, loot: 0, admin: false,
    th: 0, ru: 0, lastFire: 0, pve: [], pveNext: 0, joined: false, zoneMsgAt: 0,
  };
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && !p.joined) {
      p.joined = true;
      p.name = String(m.name || 'Sailor').slice(0, 16);
      p.faction = [0, 1, 2].includes(m.faction) ? m.faction : 0;
      const old = load(p.name);
      if (old) { Object.assign(p, { faction: old.faction ?? p.faction, x: old.x, z: old.z, lv: old.lv, xp: old.xp, loot: old.loot, admin: old.admin }); }
      else {
        const isl = ISLANDS[p.faction];
        p.x = isl.x * 0.965; p.z = isl.z * 0.965; p.h = Math.atan2(-p.x, -p.z);
      }
      p.hp = 100;
      players.set(p.id, p);
      send(p, { t: 'init', id: p.id, name: p.name, faction: p.faction, lv: p.lv, xp: p.xp, loot: p.loot, admin: p.admin, weather: wPack() });
    } else if (!p.joined) return;
    else if (m.t === 'input') { p.th = Math.max(-1, Math.min(1, +m.th || 0)); p.ru = Math.max(-1, Math.min(1, +m.ru || 0)); }
    else if (m.t === 'fire') {
      // B8: reject fire messages without numeric dx/dz
      if (typeof m.dx === 'number' && typeof m.dz === 'number' && isFinite(m.dx) && isFinite(m.dz)) tryFire(p, m.dx, m.dz, m.side);
    }
  });
  ws.on('close', () => { players.delete(p.id); if (p.name) save(p); });
});

function send(p, o) { if (p && p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); }
function wPack() {
  const c = WCFG[weather.state];
  return { state: weather.state, wd: weather.wd, ws: weather.ws, amp: c.amp, fog: c.fog, shadow: c.shadow, vis: c.vis, sun: c.sun };
}

// ---------- combat ----------
function tryFire(p, dx, dz, side) {
  const now = Date.now();
  if (now - p.lastFire < 2500) return; // sloop reload
  p.lastFire = now;
  const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  // one cannon per side: starboard normal = (fz, -fx), port = negative
  const fx = Math.sin(p.h), fz = Math.cos(p.h);
  const sgn = side === 'p' ? -1 : side === 's' ? 1 : (dx * fz - dz * fx >= 0 ? 1 : -1);
  const sx = fz * sgn, sz = -fx * sgn;
  // muzzle flash event + hit test vs all enemies in range/arc
  for (const e of players.values()) {
    if (e.id === p.id || e.faction === p.faction) continue;
    if (Math.hypot(e.x - p.x, e.z - p.z) > 230) continue;
    const a = Math.acos(Math.max(-1, Math.min(1, ((e.x - p.x) * dx + (e.z - p.z) * dz) / Math.hypot(e.x - p.x, e.z - p.z))));
    if (a < 0.15) { damage(e, 6 + p.lv * 1.2, p); }
  }
  for (const e of allPve()) {
    if (e.faction === p.faction) continue;
    if (Math.hypot(e.x - p.x, e.z - p.z) > 230) continue;
    const d = Math.hypot(e.x - p.x, e.z - p.z) || 1;
    const a = Math.acos(Math.max(-1, Math.min(1, ((e.x - p.x) * dx + (e.z - p.z) * dz) / d)));
    if (a < 0.15) { e.aggro = true; damage(e, 6 + p.lv * 1.2, p); }
  }
  broadcastEv({ k: 'shot', x: p.x + sx * 5, z: p.z + sz * 5, dx, dz, side: sgn > 0 ? 's' : 'p', by: p.name }, p); // S12: side for client muzzle VFX
}
function damage(e, dmg, from) {
  e.hp -= dmg;
  broadcastEv({ k: 'hit', x: e.x, z: e.z, d: Math.round(dmg) });
  if (e.hp <= 0) {
    if (e.ty === 'e') {
      e.dead = true;
      const g = 20 + e.lv * 15;
      broadcastEv({ k: 'sink', x: e.x, z: e.z, g });
      if (from && from.ws) { // S2: only a live player gets XP/loot
        gainXp(from, 40 + e.lv * 25);
        from.loot += g;
        send(from, { t: 'ev', e: { k: 'loot', g } });
      }
    } else {
      // player sunk: respawn at home, lose 30% loot
      const isl = ISLANDS[e.faction];
      e.x = isl.x * 0.965; e.z = isl.z * 0.965; e.hp = 100; e.sp = 0;
      e.vx = 0; e.vz = 0; // S5: clear leeway velocity on respawn
      e.loot = Math.round(e.loot * 0.7);
      broadcastEv({ k: 'sink', x: e.x, z: e.z });
      send(e, { t: 'ev', e: { k: 'sunk', m: 'You were sunk! Lost 30% of your loot.' } });
    }
  }
}
function gainXp(p, n) {
  p.xp += n;
  while (p.xp >= xpForLevel(p.lv + 1) && p.lv < 30) {
    p.lv++;
    send(p, { t: 'ev', e: { k: 'lvl', lv: p.lv, m: p.lv === MAP.BEGINNER_LV ? 'Level 10 — the beginner seas no longer bind you!' : 'Level up! Now ' + p.lv } });
  }
}

// ---------- PvE spawner (deterministic-ish per player) ----------
function allPve() { const o = []; for (const p of players.values()) o.push(...p.pve); return o; }
function pveStep(p) {
  const now = Date.now();
  p.pve = p.pve.filter((e) => !e.dead && Math.hypot(e.x - p.x, e.z - p.z) < 900);
  // PvE only exists in the first area and beyond — the safe port waters stay empty (no agro)
  if (p.pve.length < 4 && now > p.pveNext) {
    p.pveNext = now + 4000 + Math.random() * 5000;
    const a = Math.random() * Math.PI * 2, r = 140 + Math.random() * 240;
    const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    if (inTriangle(x, z, 60) && distToHome(p.faction, x, z) > MAP.SAFE_R + 80 && !ISLANDS.some((i) => Math.hypot(i.x - x, i.z - z) < i.r + 60)) {
      const lv = Math.max(1, Math.min(30, 1 + Math.floor(distToHome(p.faction, x, z) / 700)));
      const nm = ['Wanderer', 'Corsair', 'Smuggler', 'Privateer'][Math.floor(Math.random() * 4)];
      p.pve.push({ pve: true, ty: 'e', id: 'e' + nextId++, x, z, h: Math.random() * 6.28, sp: 0, hp: 30 + lv * 12, lv, faction: (p.faction + 1 + Math.floor(Math.random() * 2)) % 3, wob: Math.random() * 6.28, lastFire: 0, aggro: false, wpt: null, wptT: 0, rollT: 5 + Math.random() * 5, n: nm }); // S3: init rollT
    }
  }
  for (const e of p.pve) {
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    const spd = 8 + e.lv * 0.35;
    // danger tiers from home port: 0 safe / 1 passive / 2 conditional / 3+ hostile
    const dhE = distToHome(p.faction, e.x, e.z);
    const tier = dhE < 900 ? 0 : dhE < 2600 ? 1 : dhE < 5200 ? 2 : dhE < 7800 ? 3 : 4;
    if (!e.aggro && tier >= 2 && p.loot > 0 && d < (tier === 2 ? 300 : 450)) {
      if (tier === 2) {
        e.rollT = (e.rollT || 0) - DT;
        if (e.rollT < 0) { e.rollT = 5; if (Math.random() < 0.3) e.aggro = true; }
      } else e.aggro = true;
    }
    const inSafe = tier === 0;
    if (e.aggro && !inSafe && d < 500) {
      // provoked: chase and fire back
      const ta = Math.atan2(p.x - e.x, p.z - e.z);
      e.h += Math.max(-1.4 * DT, Math.min(1.4 * DT, angDiff(ta, e.h)));
      e.sp = spd;
      if (d < 240 && Date.now() - e.lastFire > 2600) {
        e.lastFire = Date.now();
        damage(p, 3 + e.lv * 0.7, e);
        broadcastEv({ k: 'eshot', x: e.x, z: e.z, dx: (p.x - e.x) / d, dz: (p.z - e.z) / d }, p);
      }
    } else {
      // passive wander: pick waypoints and drift between them, like real traffic
      e.wptT -= DT;
      if (!e.wpt || e.wptT < 0 || Math.hypot(e.wpt.x - e.x, e.wpt.z - e.z) < 40) {
        e.wptT = 6 + Math.random() * 8;
        const a = Math.random() * Math.PI * 2, r = 60 + Math.random() * 120;
        e.wpt = { x: e.x + Math.cos(a) * r, z: e.z + Math.sin(a) * r };
      }
      const ta = Math.atan2(e.wpt.x - e.x, e.wpt.z - e.z);
      e.h += Math.max(-0.8 * DT, Math.min(0.8 * DT, angDiff(ta, e.h)));
      e.sp = spd * 0.35;
    }
    e.x += Math.sin(e.h) * e.sp * DT;
    e.z += Math.cos(e.h) * e.sp * DT;
    if (!inTriangle(e.x, e.z, 40)) {
      // S15: smooth turn back toward map center instead of instant +pi flip
      const tc = Math.atan2(-e.x, -e.z);
      e.h += Math.max(-1.4 * DT, Math.min(1.4 * DT, angDiff(tc, e.h)));
    }
  }
}
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

// ---------- main tick (15Hz) ----------
setInterval(() => {
  const w = windVec();
  for (const p of players.values()) {
    // sail efficiency vs wind (can't sail into the wind)
    const fx = Math.sin(p.h), fz = Math.cos(p.h);
    const cosT = fx * w.x + fz * w.z;
    const eff = effFromCos(cosT);
    const accel = 13 * eff * p.th * (1 + (weather.ws - 9) * 0.03);
    p.sp += accel * DT;
    p.sp *= 1 - 1.1 * DT;
    // wind carries you: dead-downwind top-speed bonus
    const maxSp = (16 + weather.ws * 0.25) * (1 + 0.25 * Math.max(0, cosT));
    p.sp = Math.max(-6, Math.min(maxSp, p.sp));
    // helm: way-on gate + weather-helm damp at speed, no reverse flip (players expect D=right)
    const spN = Math.min(1, Math.abs(p.sp) / 9);
    const gate = 0.15 + 0.85 * smooth01((Math.abs(p.sp) - 0.5) / 2.5);
    const damp = 1 - 0.25 * Math.max(0, Math.min(1, (Math.abs(p.sp) - 12) / 16));
    p.h += p.ru * DT * (0.55 + 1.1 * spN) * gate * damp;
    // leeway: wind pushes the hull mass into a lateral velocity, only with way on
    const lea = 2.5 * (0.3 + (0.7 * weather.ws) / 24);
    if (Math.abs(p.sp) > 0.5) { p.vx += w.x * lea * DT; p.vz += w.z * lea * DT; }
    p.vx *= 1 - 1.6 * DT; p.vz *= 1 - 1.6 * DT;
    let nx = p.x + (fx * p.sp + p.vx) * DT, nz = p.z + (fz * p.sp + p.vz) * DT;
    if (!inTriangle(nx, nz, 70)) { nx = p.x; nz = p.z; p.sp *= 0.4; }
    // beginner-sea lock
    if (p.lv < MAP.BEGINNER_LV) {
      const dh = distToHome(p.faction, nx, nz);
      if (dh > MAP.SAFE_R) {
        const isl = ISLANDS[p.faction];
        const a = Math.atan2(nz - isl.z, nx - isl.x);
        nx = isl.x + Math.cos(a) * (MAP.SAFE_R - 5);
        nz = isl.z + Math.sin(a) * (MAP.SAFE_R - 5);
        p.sp *= 0.3;
        if (Date.now() - p.zoneMsgAt > 6000) { p.zoneMsgAt = Date.now(); send(p, { t: 'ev', e: { k: 'zone', m: 'Beginner seas: reach level ' + MAP.BEGINNER_LV + ' to leave ' + FACTIONS[p.faction].sea } }); }
      }
    }
    p.x = nx; p.z = nz;
    pveStep(p);
  }
  // 15Hz snapshots with 3x3 interest (800m)
  for (const p of players.values()) {
    const ents = [];
    for (const q of players.values()) {
      if (q.id === p.id) continue;
      if (Math.hypot(q.x - p.x, q.z - p.z) < 800) ents.push({ i: q.id, x: r1(q.x), z: r1(q.z), h: r2(q.h), sp: r1(q.sp), f: q.faction, lv: q.lv, hp: Math.round(q.hp), ty: 0, n: q.name });
    }
    // S4: include PvE from ALL players in interest range (deduped) — fixes invisible-PvE-you're-shooting desync
    const seenPve = new Set();
    for (const q of players.values()) {
      for (const e of q.pve) {
        if (seenPve.has(e.id)) continue;
        seenPve.add(e.id);
        if (Math.hypot(e.x - p.x, e.z - p.z) < 800) ents.push({ i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction, lv: e.lv, hp: Math.round(e.hp), ty: 1, n: e.n });
      }
    }
    send(p, { t: 'snap', s: ents, px: r1(p.x), pz: r1(p.z), hp: Math.round(p.hp) });
  }
}, 1000 / 15);

// weather broadcast 1Hz
setInterval(() => { for (const p of players.values()) send(p, { t: 'weath', w: wPack() }); }, 1000);
// persistence 5s
setInterval(() => { for (const p of players.values()) if (p.name) save(p); }, 5000);

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
function broadcastEv(e, except) {
  for (const p of players.values()) {
    if (p === except) continue;
    if (Math.hypot(p.x - (e.x ?? p.x), p.z - (e.z ?? p.z)) < 900) send(p, { t: 'ev', e });
  }
}

server.listen(PORT, () => console.log(`[they-drown] server on http://localhost:${PORT}  (admin token: ${ADMIN_TOKEN})`));