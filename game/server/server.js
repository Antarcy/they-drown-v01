// They Drown — authoritative server (Node 26, node:sqlite + ws)
// Design per Deep (coordinator): 15Hz tick, 256m chunks, 3x3 interest, weather 1Hz broadcast.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAP, MAP_SCALE, FACTIONS, ISLANDS, VERTS, triDist, inTriangle, xpForLevel, rocks, CANNONS, effFromCos, LAYERS, layerAt, MAX_LEVEL, QUESTS, SKILLS, cannonCount, DEFAULT_CANNON, GOODS, CARGO_CAP, buyPrice, sellPrice, inSanctuary, safeZoneBlock, pointAtWeight } from '../shared/world.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(ROOT, '..');
const PORT = process.env.PORT || 8901;
// Admin token: env-only (DROWN_ADMIN_TOKEN; legacy ADMIN_TOKEN still honored).
// If unset, a strong one-time token is generated at boot and printed ONCE to the
// console + recorded in admin_log. Never hardcode a literal token in source (audit #2).
const ADMIN_TOKEN = process.env.DROWN_ADMIN_TOKEN || process.env.ADMIN_TOKEN || crypto.randomBytes(24).toString('hex');
const ADMIN_TOKEN_GENERATED = !process.env.DROWN_ADMIN_TOKEN && !process.env.ADMIN_TOKEN;
const DT = 1 / 15;

// ---------- persistence ----------
let db = null;
try {
  const { DatabaseSync } = await import('node:sqlite');
  db = new DatabaseSync(path.join(GAME, 'game.db'));
  db.exec(`PRAGMA journal_mode=WAL;`);
  db.exec(`CREATE TABLE IF NOT EXISTS players(name TEXT PRIMARY KEY, faction INT, x REAL, z REAL, level INT, xp INT, loot INT, admin INT, last REAL);`);
  db.exec(`CREATE TABLE IF NOT EXISTS inventory(name TEXT, item TEXT, qty INT, PRIMARY KEY(name,item));`);
  db.exec(`CREATE TABLE IF NOT EXISTS quests(name TEXT PRIMARY KEY, qIdx INT, qProg INT);`);
  // audit #1: per-name join secret (account identity). Migration: add column if missing.
  try { db.exec(`ALTER TABLE players ADD COLUMN secret TEXT`); } catch { /* column already present */ }
  // M7: world scaled ×100. Old rows store pre-scale coords; migrate them once on load.
  try { db.exec(`ALTER TABLE players ADD COLUMN m7 INT DEFAULT 0`); } catch { /* column already present */ }
  // audit #7 / SPEC §12: append-only admin audit log
  db.exec(`CREATE TABLE IF NOT EXISTS admin_log(id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, actor TEXT, action TEXT, detail TEXT);`);
  console.log('[db] sqlite OK');
} catch (e) {
  console.log('[db] sqlite unavailable, using memory store:', e.message);
  db = null;
}
const memPlayers = new Map();
const memInv = new Map();
const memAdminLog = []; // fallback when sqlite is unavailable
// Append-only admin log (admin actions + auth failures). Never throws.
function adminLog(actor, action, detail) {
  const ts = Date.now() / 1000;
  const a = String(actor ?? '?').slice(0, 64), ac = String(action ?? '?').slice(0, 64), d = String(detail ?? '').slice(0, 500);
  console.log(`[admin-log] ${a} :: ${ac} :: ${d}`);
  try {
    if (db) db.prepare(`INSERT INTO admin_log(ts,actor,action,detail) VALUES(?,?,?,?)`).run(ts, a, ac, d);
    else memAdminLog.push({ ts, actor: a, action: ac, detail: d });
  } catch { /* logging must never kill the server */ }
}
// Constant-time secret compare (join tokens).
function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
// Persist a freshly minted join secret for an existing name row.
const setSecret = (name, secret) => {
  if (db) db.prepare(`UPDATE players SET secret=? WHERE name=?`).run(secret, name);
  else { const r = memPlayers.get(name); if (r) r.secret = secret; }
};
const save = (p) => {
  p.last = Date.now() / 1000;
  if (db) {
    db.prepare(`INSERT INTO players(name,faction,x,z,level,xp,loot,admin,last,m7) VALUES(?,?,?,?,?,?,?,?,?,1)
      ON CONFLICT(name) DO UPDATE SET faction=excluded.faction,x=excluded.x,z=excluded.z,level=excluded.level,xp=excluded.xp,loot=excluded.loot,admin=excluded.admin,last=excluded.last,m7=1`)
      .run(p.name, p.faction, p.x, p.z, p.lv, p.xp, p.loot, p.admin ? 1 : 0, p.last);
  } else memPlayers.set(p.name, { ...p });
};
const load = (name) => {
  if (db) {
    const r = db.prepare(`SELECT * FROM players WHERE name=?`).get(name);
    if (r) {
      let x = r.x, z = r.z;
      if (!r.m7) { // pre-M7 save: scale coords ×100 into the new world, then stamp m7
        x *= MAP_SCALE; z *= MAP_SCALE;
        db.prepare(`UPDATE players SET x=?,z=?,m7=1 WHERE name=?`).run(x, z, name);
      }
      return { name: r.name, faction: r.faction, x, z, lv: r.level, xp: r.xp, loot: r.loot, admin: !!r.admin, secret: r.secret || null };
    }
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
// quest progress persistence (separate table — no migration of players)
const memQuests = new Map();
const saveQuest = (p) => {
  if (!p.name) return;
  if (db) db.prepare(`INSERT INTO quests(name,qIdx,qProg) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET qIdx=excluded.qIdx,qProg=excluded.qProg`).run(p.name, p.qIdx, p.qProg);
  else memQuests.set(p.name, { qIdx: p.qIdx, qProg: p.qProg });
};
const loadQuest = (name) => {
  if (db) { const r = db.prepare(`SELECT * FROM quests WHERE name=?`).get(name); if (r) return { qIdx: r.qIdx, qProg: r.qProg }; }
  return memQuests.get(name) || null;
};

// ---------- enemy & monster kinds ----------
// modelTy = client model code (see shared ty scheme). monster = contact-damage AI (no cannons).
const KINDS = {
  wanderer:  { modelTy: 1,  hp: 30,  dmg: 4,  spd: 1.00, loot: 8,   name: 'Wanderer' },
  corsair:   { modelTy: 2,  hp: 55,  dmg: 8,  spd: 1.00, loot: 18,  name: 'Corsair' },
  smuggler:  { modelTy: 3,  hp: 40,  dmg: 6,  spd: 1.25, loot: 14,  name: 'Smuggler' },
  privateer: { modelTy: 4,  hp: 90,  dmg: 12, spd: 0.90, loot: 35,  name: 'Privateer' },
  viking:    { modelTy: 5,  hp: 70,  dmg: 10, spd: 1.10, loot: 25,  name: 'Viking Raider' },
  dragon:    { modelTy: 6,  hp: 150, dmg: 18, spd: 1.00, loot: 80,  name: 'Dragon Boat' },   // rare event, big loot
  shark:     { modelTy: 10, hp: 45,  dmg: 9,  spd: 1.45, loot: 12,  name: 'Shark',      monster: true },
  serpent:   { modelTy: 12, hp: 120, dmg: 14, spd: 1.20, loot: 50,  name: 'Sea Serpent', monster: true },
  squid:     { modelTy: 13, hp: 80,  dmg: 10, spd: 0.70, loot: 30,  name: 'Giant Squid', monster: true },
  kraken:    { modelTy: 11, hp: 600, dmg: 20, spd: 0.45, loot: 300, name: 'Kraken',      monster: true, boss: true },
};
// which kinds spawn in each M7 layer (index = layer id, 0 = safe tip … 14 = the
// Drowned Eye). Pools widen and toughen with depth; the kraken lairs in the
// deepest water. Layer 0 is a safe tip — the spawner never runs there.
const LAYER_KINDS = [
  ['wanderer'],                                       // 0  The Shallows (safe tip — no spawns)
  ['wanderer', 'corsair'],                             // 1  Patrol Waters
  ['wanderer', 'corsair', 'smuggler'],                 // 2  Merchant Run
  ['corsair', 'smuggler', 'shark'],                    // 3  Trade Winds
  ['corsair', 'smuggler', 'shark', 'privateer'],       // 4  Corsair Reach
  ['smuggler', 'privateer', 'shark', 'viking'],        // 5  Storm Belt
  ['privateer', 'viking', 'serpent', 'squid'],         // 6  Broken Reefs
  ['viking', 'serpent', 'squid', 'dragon'],            // 7  The Frontier
  ['privateer', 'viking', 'serpent', 'dragon'],        // 8  Last Harbor
  ['viking', 'serpent', 'squid', 'dragon'],            // 9  Contested Sea
  ['serpent', 'squid', 'dragon'],                      // 10 Wreck Fields
  ['viking', 'serpent', 'dragon'],                     // 11 Ghost Waters
  ['serpent', 'dragon', 'kraken'],                     // 12 The Black Fog
  ['dragon', 'kraken', 'viking'],                      // 13 The Abyss
  ['kraken', 'dragon', 'kraken'],                      // 14 The Drowned Eye (kraken's lair)
];

// ---------- micro-bosses (elites): one per major M7 layer, deterministic ----------
// Each elite sits on a corner→center line at a corner weight `w` that lands it in
// the intended layer (see pointAtWeight / zoneAt). zone + level are derived from
// the zone math at spawn, never hardcoded. Weights 0.345–0.70 keep them out of the
// safe tips (layer 0) and clear of the edge trade ports.
const ELITE_DEFS = [
  { kind: 'corsair',   name: 'Reef Captain',   corner: 0, w: 0.70 },  // layer 4  Corsair Reach
  { kind: 'smuggler',  name: 'Smuggler Baron', corner: 1, w: 0.60 },  // layer 6  Broken Reefs
  { kind: 'serpent',   name: 'Serpent Caller', corner: 2, w: 0.52 },  // layer 8  Last Harbor
  { kind: 'viking',    name: 'Storm Reaver',   corner: 0, w: 0.44 },  // layer 11 Ghost Waters
  { kind: 'privateer', name: 'Kraken Priest',  corner: 1, w: 0.38 },  // layer 13 The Abyss
  { kind: 'dragon',    name: 'Drowned Drake',  corner: 2, w: 0.345 }, // layer 14 The Drowned Eye
];
function makeElite(def) {
  const K = KINDS[def.kind];
  const pos = pointAtWeight(def.corner, def.w);
  const zone = layerAt(pos.x, pos.z);
  return {
    pve: true, ty: 'e', kind: def.kind, modelTy: K.modelTy, monster: !!K.monster, boss: false, elite: true,
    id: 'x' + nextId++, x: pos.x, z: pos.z, h: 0, sp: 0,
    hp: K.hp * 5, hpMax: K.hp * 5, lv: LAYERS[zone].pveLv[1], layer: zone,
    faction: 3, // never matches a player faction (0-2) → hostile to everyone
    loot: K.loot * 4, dmg: Math.round(K.dmg * 1.5), spd: K.spd, n: def.name,
    wob: 0, lastFire: 0, aggro: false, wpt: null, wptT: 0, contactAt: 0, respawnAt: 0, dead: false,
  };
}
const elites = []; // instantiated after nextId exists (see below)
const ELITE_RESPAWN_MS = 180000;
// Movement guard: entities (monsters/elites) never enter a safe tip — layer-0
// water is safe for players, so nothing that hunts may cross into it.
function tryMoveEnt(e, nx, nz) {
  if (inSanctuary(nx, nz)) return false;
  e.x = nx; e.z = nz; return true;
}
// Spawns must sit outside EVERY safe tip (layer 0) — used for PvE spawns
const clearOfSanctuaries = (x, z) => !inSanctuary(x, z);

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
// points of sail now come from shared/world.js (effFromCos, polar table
// ported from tides-of-fortune) so server and client can never diverge.
function smooth01(x) { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); }

// ---------- players / entities ----------
const players = new Map(); // id -> player
let nextId = 1;
const sessions = new Map(); // admin session token -> expiry ms
// audit #3: crypto session tokens with expiry + periodic cleanup
const SESSION_TTL = 30 * 24 * 3600e3; // 30 days
const newSession = () => 'sess-' + crypto.randomBytes(32).toString('hex');
setInterval(() => { const now = Date.now(); for (const [t, exp] of sessions) if (exp < now) sessions.delete(t); }, 3600e3);
for (const def of ELITE_DEFS) elites.push(makeElite(def)); // elites need ids from nextId

// ---------- http + static + admin REST ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.wgsl': 'text/plain', '.exr': 'application/octet-stream', '.env': 'application/octet-stream', '.hdr': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.db': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (p.startsWith('/api/')) return api(req, res, u);
  let file = null;
  // client-babylon-c is THE main client (old clients deleted 2026-12-23)
  if (p === '/' || p === '/index.html') file = path.join(GAME, 'client-babylon-c', 'index.html');
  else if (p.startsWith('/client/')) file = path.join(GAME, 'client-babylon-c', p.slice(8)); // client-internal fetches use /client/…
  else if (p.startsWith('/babylon-c/')) file = path.join(GAME, 'client-babylon-c', p.slice(11)); // Babylon port vC — main edition
  else if (p.startsWith('/admin/')) file = path.join(GAME, 'admin', p.slice(7));
  else if (p.startsWith('/shared/')) file = path.join(GAME, 'shared', p.slice(8));
  if (file && p.endsWith('/') && p !== '/') file = path.join(file, 'index.html'); // directory index (/babylon/, /admin/, …)
  let isFile = false;
  try { isFile = fs.statSync(file).isFile(); } catch { /* missing */ }
  if (!file || !isFile) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  const rs = fs.createReadStream(file);
  rs.on('error', () => res.end());
  rs.pipe(res);
});

// audit #4: cap request bodies (was unbounded accumulation)
const MAX_BODY = 64 * 1024;
function readBody(req) {
  return new Promise((res) => {
    let b = ''; let over = false;
    req.on('data', (c) => {
      b += c;
      if (b.length > MAX_BODY) { over = true; req.destroy(); res({}); }
    });
    req.on('end', () => { if (!over) { try { res(JSON.parse(b || '{}')); } catch { res({}); } } });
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
    const ip = (req.socket.remoteAddress || '?').replace('::ffff:', '');
    if (!safeEqual(b.token || '', ADMIN_TOKEN)) {
      adminLog(ip, 'admin-login-fail', 'wrong admin token');
      res.writeHead(403); return res.end(JSON.stringify({ ok: false }));
    }
    const t = newSession();
    sessions.set(t, Date.now() + SESSION_TTL);
    adminLog(ip, 'admin-login', 'session issued (30d expiry)');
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
    adminLog('admin-session', 'player-update', `${b.name} ${JSON.stringify({ admin: b.admin, level: b.level, loot: b.loot })}`);
    return res.end(JSON.stringify({ ok: true }));
  }
  // audit #7: expose the admin log (append-only) to authenticated admins
  if (req.method === 'GET' && p === '/api/adminlog') {
    const rows = db
      ? db.prepare('SELECT ts,actor,action,detail FROM admin_log ORDER BY id DESC LIMIT 200').all()
      : memAdminLog.slice(-200);
    return res.end(JSON.stringify({ ok: true, log: rows }));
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
    adminLog('admin-session', 'inventory-set', `${b.name} ${b.item || 'gold'} x${b.qty ?? 0}`);
    return res.end(JSON.stringify({ ok: true }));
  }
  res.writeHead(404); res.end(JSON.stringify({ ok: false }));
}

// ---------- websocket ----------
// audit #4: cap inbound ws frames (64 KB) so one client can't balloon memory
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
// audit #4: per-connection token bucket — 20 msg/s sustained, burst 40
const RL_RATE = 20, RL_BURST = 40;
// audit #4: join-attempt limiter per IP — 5 attempts / minute
const JOIN_LIMIT = 5, JOIN_WINDOW = 60e3;
const joinAttempts = new Map(); // ip -> { n, resetAt }
function joinAllowed(ip) {
  const now = Date.now();
  let a = joinAttempts.get(ip);
  if (!a || now > a.resetAt) { a = { n: 0, resetAt: now + JOIN_WINDOW }; joinAttempts.set(ip, a); }
  a.n++;
  return a.n <= JOIN_LIMIT;
}
setInterval(() => { const now = Date.now(); for (const [ip, a] of joinAttempts) if (now > a.resetAt) joinAttempts.delete(ip); }, JOIN_WINDOW);
wss.on('connection', (ws, req) => {
  const ip = (req.socket.remoteAddress || '?').replace('::ffff:', '');
  const p = {
    id: nextId++, ws, name: null, faction: 0,
    x: 0, z: 0, h: 0, sp: 0, vx: 0, vz: 0, hp: 100, lv: 1, xp: 0, loot: 0, admin: false,
    th: 0, ru: 0, lastFire: 0, pve: [], pveNext: 0, joined: false, zoneMsgAt: 0, cannon: DEFAULT_CANNON,
    // depth layers + main quest + skills
    qIdx: 0, qProg: 0, auto: true, skillCd: {}, boostUntil: 0,
    // economy: coins + cargo hold + docked-island index (-1 = not docked)
    coins: 200, cargo: {}, dk: -1,
    registered: false, rlTokens: RL_BURST, rlLast: Date.now(), rlWarned: false, minted: null,
  };
  // token bucket: refill continuously, take 1 per message
  const rlTake = () => {
    const now = Date.now();
    p.rlTokens = Math.min(RL_BURST, p.rlTokens + ((now - p.rlLast) / 1000) * RL_RATE);
    p.rlLast = now;
    if (p.rlTokens < 1) return false;
    p.rlTokens -= 1;
    return true;
  };
  ws.on('message', (raw) => {
    if (!rlTake()) { // rate-limited: drop, warn once per connection
      if (!p.rlWarned) { p.rlWarned = true; send(p, { t: 'ev', e: { k: 'msg', m: 'Slow down — too many messages.' } }); }
      return;
    }
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m === null || typeof m !== 'object') return; // JSON scalars are not messages — a bare `null` frame crashed the server (step-3 safety net)
    if (m.t === 'join' && !p.joined) {
      // audit #4: per-IP join limiter (5/min) — brute-force / takeover spam guard
      if (!joinAllowed(ip)) {
        adminLog(ip, 'join-rate-limited', 'too many join attempts');
        try { ws.send(JSON.stringify({ t: 'denied', reason: 'rate' })); ws.close(4429, 'rate limited'); } catch { /* ignore */ }
        return;
      }
      p.joined = true;
      p.name = String(m.name || 'Sailor').slice(0, 16);
      p.faction = [0, 1, 2].includes(m.faction) ? m.faction : 0;
      // audit #1: name is NO LONGER the identity. The join payload can never set
      // privileges — m.admin is ignored; the admin flag comes only from the DB row
      // (written exclusively by the authenticated admin API).
      const old = load(p.name);
      const tok = typeof m.token === 'string' ? m.token : '';
      if (old) {
        if (old.secret) {
          if (!safeEqual(tok, old.secret)) {
            // existing name + wrong/missing token → reject (account takeover fix)
            adminLog(`${p.name}@${ip}`, 'join-denied', 'token mismatch for existing name');
            try { ws.send(JSON.stringify({ t: 'denied', reason: 'token' })); ws.close(4403, 'bad token'); } catch { /* ignore */ }
            return;
          }
        } else if (old.admin) {
          // legacy admin row predating secrets: refuse until an admin resets it
          adminLog(`${p.name}@${ip}`, 'join-denied', 'legacy admin name without secret — locked');
          try { ws.send(JSON.stringify({ t: 'denied', reason: 'locked' })); ws.close(4403, 'name locked'); } catch { /* ignore */ }
          return;
        } else {
          // legacy non-admin row predating secrets: mint one now and hand it to
          // this joiner (first join after the migration claims the name).
          const s = crypto.randomBytes(32).toString('hex');
          setSecret(p.name, s);
          old.secret = s;
          p.minted = s;
          adminLog(`${p.name}@${ip}`, 'secret-minted', 'legacy name migrated to token auth');
        }
        Object.assign(p, { faction: old.faction ?? p.faction, x: old.x, z: old.z, lv: old.lv, xp: old.xp, loot: old.loot, admin: old.admin });
      } else {
        // brand-new name: mint a secret, persist it immediately (save writes the row)
        p.minted = crypto.randomBytes(32).toString('hex');
        const isl = ISLANDS[p.faction];
        // Spawn in open water just off the home island's shore — inside the
        // faction's safe tip. (The old ×0.965 would be ~26 km offshore at M7 scale.)
        const off = (isl.r + 100) / Math.hypot(isl.x, isl.z);
        p.x = isl.x * (1 - off); p.z = isl.z * (1 - off); p.h = Math.atan2(-p.x, -p.z);
      }
      const q = loadQuest(p.name);
      if (q) { p.qIdx = q.qIdx; p.qProg = q.qProg; }
      p.hp = 100;
      players.set(p.id, p);
      p.registered = true;
      save(p); // persists the row right away
      // save() never touches the secret column — persist a freshly minted secret
      // separately so a crash before the 5 s flush can't lose it.
      if (p.minted && !old) setSecret(p.name, p.minted);
      // tk = the join secret, sent ONLY when freshly minted; client stores it in
      // localStorage and replays it on every future join with the same name.
      send(p, { t: 'init', id: p.id, name: p.name, faction: p.faction, lv: p.lv, xp: p.xp, loot: p.loot, admin: p.admin, weather: wPack(), q: [p.qIdx, p.qProg], tk: p.minted || undefined });
    } else if (!p.joined) return;
    else if (m.t === 'input') { p.th = Math.max(-1, Math.min(1, +m.th || 0)); p.ru = Math.max(-1, Math.min(1, +m.ru || 0)); }
    else if (m.t === 'cannon') { p.cannon = [0, 1, 2].includes(m.i) ? m.i : 1; }
    else if (m.t === 'fire') {
      // B8: reject fire messages without numeric dx/dz
      if (typeof m.dx === 'number' && typeof m.dz === 'number' && isFinite(m.dx) && isFinite(m.dz)) tryFire(p, m.dx, m.dz, m.side, m.cannon);
    }
    else if (m.t === 'skill') { useSkill(p, m.s); }
    else if (m.t === 'auto') { p.auto = !!m.on; }
    else if (m.t === 'buy') { tryBuy(p, m); }
    else if (m.t === 'sell') { trySell(p, m); }
  });
  ws.on('close', () => { players.delete(p.id); if (p.registered) save(p); }); // only save fully-joined players (rejected joins must not write rows)
});

function send(p, o) { if (p && p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); }
function wPack() {
  const c = WCFG[weather.state];
  return { state: weather.state, wd: weather.wd, ws: weather.ws, amp: c.amp, fog: c.fog, shadow: c.shadow, vis: c.vis, sun: c.sun };
}

// ---------- trade economy (dock-gated buy/sell) ----------
function cargoUsed(p) { let n = 0; for (const k in p.cargo) n += p.cargo[k]; return n; }
function tryBuy(p, m) {
  const g = Math.floor(+m.g), q = Math.floor(+m.q);
  const good = GOODS.find((x) => x.id === g);
  if (!good || !(q >= 1)) return send(p, { t: 'ev', e: { k: 'msg', m: 'Bad trade request.' } });
  const isl = p.dk >= 0 ? ISLANDS[p.dk] : null;
  if (!isl) return send(p, { t: 'ev', e: { k: 'msg', m: 'You must be docked at an island to trade.' } });
  if (!isl.goods.includes(g)) return send(p, { t: 'ev', e: { k: 'msg', m: isl.name + ' does not trade in that good.' } });
  const cost = buyPrice(g, isl) * q;
  if (cargoUsed(p) + q > CARGO_CAP) return send(p, { t: 'ev', e: { k: 'msg', m: 'Your hold is full (' + CARGO_CAP + ' boxes).' } });
  if (cost > p.coins) return send(p, { t: 'ev', e: { k: 'msg', m: 'Not enough coins (' + cost + ' needed).' } });
  p.coins -= cost;
  p.cargo[g] = (p.cargo[g] || 0) + q;
  send(p, { t: 'ev', e: { k: 'msg', m: 'Bought ' + q + '× ' + good.name + ' for ' + cost + ' coins.' } });
}
function trySell(p, m) {
  const g = Math.floor(+m.g), q = Math.floor(+m.q);
  const good = GOODS.find((x) => x.id === g);
  if (!good || !(q >= 1)) return send(p, { t: 'ev', e: { k: 'msg', m: 'Bad trade request.' } });
  const isl = p.dk >= 0 ? ISLANDS[p.dk] : null;
  if (!isl) return send(p, { t: 'ev', e: { k: 'msg', m: 'You must be docked at an island to trade.' } });
  if ((p.cargo[g] || 0) < q) return send(p, { t: 'ev', e: { k: 'msg', m: 'You do not have ' + q + '× ' + good.name + ' to sell.' } });
  const rev = sellPrice(g, isl.zone) * q;
  p.cargo[g] -= q;
  if (p.cargo[g] <= 0) delete p.cargo[g];
  p.coins += rev;
  send(p, { t: 'ev', e: { k: 'msg', m: 'Sold ' + q + '× ' + good.name + ' for ' + rev + ' coins.' } });
}

// ---------- combat ----------
// Broadside rule: a cannon only fires from its side, in a cone around the
// beam normal (starboard normal = (fz, -fx), port = negative). Shots aimed
// outside the cone are rejected WITHOUT burning the reload. Cone half-angle,
// range, damage and reload come from the cannon type (shared CANNONS).
function tryFire(p, dx, dz, side, cannonIdx) {
  const now = Date.now();
  // DoS guard: rate-limit fire messages BEFORE any cone/reload work (Deep QC trap 3)
  if (now - (p.lastFireAttempt || 0) < 200) return;
  p.lastFireAttempt = now;
  const c = CANNONS[[0, 1, 2].includes(cannonIdx) ? cannonIdx : p.cannon] || CANNONS[1];
  if (now - p.lastFire < c.reload) return; // reload for this cannon
  const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  const fx = Math.sin(p.h), fz = Math.cos(p.h);
  // pick the side: explicit from client, else whichever beam the aim favors
  const sgn = side === 'p' ? -1 : side === 's' ? 1 : (dx * fz - dz * fx >= 0 ? 1 : -1);
  const nx = fz * sgn, nz = -fx * sgn; // side (beam) normal
  // reject: aim must sit inside the cannon cone around the beam normal
  const coneRad = c.cone * Math.PI / 180;
  if (Math.acos(Math.max(-1, Math.min(1, dx * nx + dz * nz))) > coneRad) return;
  p.lastFire = now;
  console.log(`[shot] ${p.name} (lv${p.lv}) ${c.id} side=${sgn > 0 ? 's' : 'p'} @(${Math.round(p.x)},${Math.round(p.z)})`);
  const dmg = c.dmg + p.lv * 0.8;
  // hit test: enemies inside the cone AND inside the cannon range
  const hitTest = (e, isPve) => {
    if (e.faction === p.faction) return;
    const ex = e.x - p.x, ez = e.z - p.z;
    const d = Math.hypot(ex, ez);
    if (d > c.range || d < 0.001) return;
    const a = Math.acos(Math.max(-1, Math.min(1, (ex * nx + ez * nz) / d)));
    if (a > coneRad) return;
    if (isPve) e.aggro = true;
    damage(e, dmg, p);
  };
  for (const e of players.values()) { if (e.id !== p.id) hitTest(e, false); }
  for (const e of allPve()) hitTest(e, true);
  broadcastEv({ k: 'shot', x: p.x + nx * 5, z: p.z + nz * 5, dx, dz, side: sgn > 0 ? 's' : 'p', by: p.name, cn: c.id }, p); // S12: side for client muzzle VFX
}
function damage(e, dmg, from) {
  e.hp -= dmg;
  broadcastEv({ k: 'hit', x: e.x, z: e.z, d: Math.round(dmg) });
  if (e.hp <= 0) {
    if (e.ty === 'e') {
      e.dead = true;
      if (e.elite) e.respawnAt = Date.now() + ELITE_RESPAWN_MS; // micro-bosses come back
      const mult = LAYERS[layerAt(e.x, e.z)].loot; // deeper water = richer wreck
      const g = Math.round((e.loot || (20 + e.lv * 15)) * mult);
      broadcastEv({ k: 'sink', x: e.x, z: e.z, g });
      if (from && from.ws) { // S2: only a live player gets XP/loot
        gainXp(from, 40 + e.lv * 25);
        from.loot += g;
        send(from, { t: 'ev', e: { k: 'loot', g } });
        questKill(from, e);
      }
    } else {
      // player sunk: respawn at home, lose 30% loot
      const isl = ISLANDS[e.faction];
      const off = (isl.r + 100) / Math.hypot(isl.x, isl.z); // just off the shore, in the safe tip
      e.x = isl.x * (1 - off); e.z = isl.z * (1 - off); e.hp = 100; e.sp = 0;
      e.vx = 0; e.vz = 0; // S5: clear leeway velocity on respawn
      e.loot = Math.round(e.loot * 0.7);
      broadcastEv({ k: 'sink', x: e.x, z: e.z });
      send(e, { t: 'ev', e: { k: 'sunk', m: 'You were sunk! Lost 30% of your loot.' } });
    }
  }
}
function gainXp(p, n) {
  p.xp += n;
  while (p.xp >= xpForLevel(p.lv + 1) && p.lv < MAX_LEVEL) {
    p.lv++;
    send(p, { t: 'ev', e: { k: 'lvl', lv: p.lv, xp: p.xp, m: p.lv === MAP.BEGINNER_LV ? 'Level 10 — a seasoned sailor! The deep layers are calling.' : 'Level up! Now ' + p.lv } });
  }
}

// ---------- skills (toolbar 1-5, server-authoritative cooldowns) ----------
// unlock: 1 auto (always) · 2 broadside (quest 2) · 3 repair (quest 4) · 4 full sail (lv 8) · 5 deep (quest 5)
function skillUnlocked(p, id) {
  if (id === 1) return true;
  if (id === 2) return p.qIdx >= 2;
  if (id === 3) return p.qIdx >= 4;
  if (id === 4) return p.lv >= 8;
  if (id === 5) return p.qIdx >= 5;
  return false;
}
function useSkill(p, id) {
  const now = Date.now();
  if (![2, 3, 4, 5].includes(id)) { send(p, { t: 'ev', e: { k: 'msg', m: 'Unknown skill.' } }); return; }
  if (!skillUnlocked(p, id)) { send(p, { t: 'ev', e: { k: 'msg', m: 'That skill is not yours yet.' } }); return; }
  const sk = SKILLS.find((s) => s.id === id);
  if ((p.skillCd[id] || 0) > now) return; // still on cooldown
  p.skillCd[id] = now + (sk.cd || 0);
  if (id === 2) {
    // Broadside: every cannon fires — heavy hit to all enemies in a wide beam cone
    const cannon = CANNONS[p.cannon] || CANNONS[1];
    const range = cannon.range * 1.15;
    let hit = 0;
    for (const e of allPve()) {
      if (e.dead || e.faction === p.faction) continue;
      const ex = e.x - p.x, ez = e.z - p.z;
      const d = Math.hypot(ex, ez);
      if (d > range || d < 0.001) continue;
      const fx = Math.sin(p.h), fz = Math.cos(p.h);
      const rel = Math.abs((ex * fz - ez * fx) / d); // |sin| to beam axis
      if (rel > 0.7) continue; // ~44° each side of the beam
      damage(e, cannon.dmg * 1.5 + p.lv, p);
      hit++;
    }
    broadcastEv({ k: 'shot', x: p.x, z: p.z, h: p.h, by: p.name, cn: 'broadside' }, p);
    send(p, { t: 'ev', e: { k: 'broadside', hit } });
  } else if (id === 3) {
    // Repair: patch 30% of the hull
    if (p.hp >= 100) { send(p, { t: 'ev', e: { k: 'msg', m: 'Hull is already sound.' } }); return; }
    p.hp = Math.min(100, p.hp + 30);
    send(p, { t: 'ev', e: { k: 'repaired', hp: Math.round(p.hp) } });
  } else if (id === 4) {
    // Full Sail: +40% speed for 6s
    p.boostUntil = now + 6000;
    send(p, { t: 'ev', e: { k: 'boost' } });
  } else if (id === 5) {
    // The Deep Calls (audit #5 — was a silent no-op): a shockwave from the
    // abyss damages every hostile within 160 m. shared SKILLS[5].cd is 0 and
    // shared/* is off-limits, so the server enforces its own 90 s cooldown.
    p.skillCd[id] = now + 90000;
    let hit = 0;
    for (const e of allPve()) {
      if (e.dead || e.faction === p.faction) continue;
      if (Math.hypot(e.x - p.x, e.z - p.z) <= 160) { damage(e, 25 + p.lv * 1.5, p); hit++; }
    }
    broadcastEv({ k: 'shot', x: p.x, z: p.z, h: p.h, by: p.name, cn: 'deep' }, p);
    send(p, { t: 'ev', e: { k: 'deep', hit } });
  }
}

// ---------- main quest line (built around the depth layers) ----------
function completeQuest(p) {
  const q = QUESTS[p.qIdx];
  if (!q) return;
  if (q.reward.gold) p.loot += q.reward.gold;
  p.qIdx++;
  p.qProg = 0;
  saveQuest(p);
  send(p, { t: 'ev', e: { k: 'questDone', id: q.id, title: q.title, reward: q.reward, qIdx: p.qIdx } });
}
function questProgress(p) {
  const q = QUESTS[p.qIdx];
  if (!q) return;
  saveQuest(p);
  send(p, { t: 'ev', e: { k: 'quest', qIdx: p.qIdx, qProg: p.qProg, title: q.title } });
}
function questKill(p, e) {
  const q = QUESTS[p.qIdx];
  if (!q) return;
  if (q.type === 'kill') { p.qProg++; if (p.qProg >= q.count) completeQuest(p); else questProgress(p); }
  else if (q.type === 'killKind' && e.kind === q.kind) { p.qProg++; if (p.qProg >= q.count) completeQuest(p); else questProgress(p); }
}
function questLayer(p) {
  const q = QUESTS[p.qIdx];
  if (q && q.type === 'reachLayer' && layerAt(p.x, p.z) >= q.layer) completeQuest(p);
}

// ---------- PvE spawner (deterministic-ish per player) ----------
function allPve() { const o = []; for (const e of elites) if (!e.dead) o.push(e); for (const p of players.values()) o.push(...p.pve); return o; }
// Spawn one enemy/monster of a kind at (x,z), level scaled to its depth layer.
function spawnEnemy(p, kindKey, x, z) {
  const K = KINDS[kindKey];
  const layer = layerAt(x, z);
  const [lo, hi] = LAYERS[layer].pveLv;
  const lv = Math.max(1, Math.min(MAX_LEVEL, lo + Math.floor(Math.random() * (hi - lo + 1))));
  const e = {
    pve: true, ty: 'e', kind: kindKey, modelTy: K.modelTy, monster: !!K.monster, boss: !!K.boss,
    id: 'e' + nextId++, x, z, h: Math.random() * 6.28, sp: 0,
    hp: K.hp, hpMax: K.hp, lv, layer, faction: (p.faction + 1 + Math.floor(Math.random() * 2)) % 3,
    loot: K.loot, dmg: K.dmg, spd: K.spd, n: K.name,
    wob: Math.random() * 6.28, lastFire: 0, aggro: false, wpt: null, wptT: 0, rollT: 5 + Math.random() * 5, contactAt: 0,
  };
  p.pve.push(e);
  return e;
}
function pveStep(p) {
  const now = Date.now();
  p.pve = p.pve.filter((e) => !e.dead && Math.hypot(e.x - p.x, e.z - p.z) < 900);
  const myLayer = layerAt(p.x, p.z);
  const playerSafe = inSanctuary(p.x, p.z); // sanctuary water — nothing hunts here
  // Depth-layer spawner: tougher pools + tougher levels the closer to the middle.
  if (!playerSafe && p.pve.length < 5 && now > p.pveNext) {
    p.pveNext = now + 4000 + Math.random() * 5000;
    const pool = LAYER_KINDS[myLayer];
    const kindKey = pool[Math.floor(Math.random() * pool.length)];
    const a = Math.random() * Math.PI * 2, r = 220 + Math.random() * 320;
    const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
    // spawns: inside the layer, clear of every safe tip, away from islands
    if (inTriangle(x, z, 80) && layerAt(x, z) === myLayer && clearOfSanctuaries(x, z) && !ISLANDS.some((i) => Math.hypot(i.x - x, i.z - z) < i.r + 200)) {
      spawnEnemy(p, kindKey, x, z);
    }
  }
  for (const e of p.pve) {
    if (e.dead) continue;
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (e.monster) { monsterAI(p, e, d, now, playerSafe); continue; }
    // --- ship AI: wander like traffic, provoke, then chase & fire back ---
    const spd = (8 + e.lv * 0.35) * e.spd;
    if (!e.aggro && !playerSafe && p.loot > 0 && d < (e.layer >= 2 ? 300 : 450)) {
      if (e.layer === 1) {
        e.rollT = (e.rollT || 0) - DT;
        if (e.rollT < 0) { e.rollT = 5; if (Math.random() < 0.3) e.aggro = true; }
      } else e.aggro = true;
    }
    if (e.aggro && !playerSafe && d < 500) {
      const ta = Math.atan2(p.x - e.x, p.z - e.z);
      e.h += Math.max(-1.4 * DT, Math.min(1.4 * DT, angDiff(ta, e.h)));
      e.sp = spd;
      if (d < 240 && now - e.lastFire > 2600) {
        e.lastFire = now;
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
    // ships also respect the safe tips (slide along, never through)
    if (!tryMoveEnt(e, e.x + Math.sin(e.h) * e.sp * DT, e.z + Math.cos(e.h) * e.sp * DT)) e.h += 1.4 * DT;
    if (!inTriangle(e.x, e.z, 40)) {
      const tc = Math.atan2(-e.x, -e.z);
      e.h += Math.max(-1.4 * DT, Math.min(1.4 * DT, angDiff(tc, e.h)));
    }
  }
}
// Monsters don't sail broadsides — they hunt by contact. Each has its own flavour.
function monsterAI(p, e, d, now, playerSafe) {
  const spd = (8 + e.lv * 0.35) * e.spd;
  e.sp = spd;
  // step along current heading; the safe tips are impassable —
  // if blocked, steer away instead of pushing through
  const step = (mult) => {
    if (!tryMoveEnt(e, e.x + Math.sin(e.h) * spd * mult * DT, e.z + Math.cos(e.h) * spd * mult * DT)) e.h += 2.0 * DT;
  };
  if (playerSafe) { // sanctuary: monsters circle at the edge but do not attack
    e.wptT -= DT;
    if (!e.wpt || e.wptT < 0) { e.wptT = 6 + Math.random() * 8; const a = Math.random() * 6.28, r = 60 + Math.random() * 120; e.wpt = { x: e.x + Math.cos(a) * r, z: e.z + Math.sin(a) * r }; }
    const ta = Math.atan2(e.wpt.x - e.x, e.wpt.z - e.z);
    e.h += Math.max(-0.8 * DT, Math.min(0.8 * DT, angDiff(ta, e.h)));
    step(0.35);
    return;
  }
  if (e.boss) {
    // The Kraken lairs in the Abyss, drifts toward intruders, and slams with a tentacle
    if (d < 450) {
      const ang = Math.atan2(p.x - e.x, p.z - e.z);
      e.h += Math.max(-0.6 * DT, Math.min(0.6 * DT, angDiff(ang, e.h)));
      step(0.5);
    }
    if (d < 60 && now > e.contactAt) { e.contactAt = now + 4000; monsterHit(p, e); }
  } else if (e.kind === 'squid') {
    if (d < 500) {
      const ang = Math.atan2(p.x - e.x, p.z - e.z);
      e.h += Math.max(-0.5 * DT, Math.min(0.5 * DT, angDiff(ang, e.h)));
      step(0.6);
    }
    if (d < 25 && now > e.contactAt) { e.contactAt = now + 1500; monsterHit(p, e); }
  } else if (e.kind === 'serpent') {
    const ang = Math.atan2(p.x - e.x, p.z - e.z) + Math.sin(now / 400 + e.wob) * 0.6;
    if (d < 700) {
      e.h += Math.max(-1.2 * DT, Math.min(1.2 * DT, angDiff(ang, e.h)));
      step(1);
    }
    if (d < 30 && now > e.contactAt) { e.contactAt = now + 1200; monsterHit(p, e); }
  } else { // shark: fast, relentless
    if (d < 800) {
      const ang = Math.atan2(p.x - e.x, p.z - e.z);
      e.h += Math.max(-1.6 * DT, Math.min(1.6 * DT, angDiff(ang, e.h)));
      step(1);
    }
    if (d < 22 && now > e.contactAt) { e.contactAt = now + 1200; monsterHit(p, e); }
  }
  if (!inTriangle(e.x, e.z, 40)) {
    const tc = Math.atan2(-e.x, -e.z);
    e.h += Math.max(-1.4 * DT, Math.min(1.4 * DT, angDiff(tc, e.h)));
  }
}
function monsterHit(p, e) {
  damage(p, e.dmg, e);
  broadcastEv({ k: 'mhit', x: e.x, z: e.z, kind: e.kind }, p);
}
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

// ---------- elite (micro-boss) AI: wander its band, chase intruders, slam on contact ----------
function eliteAI(e, now) {
  const spd = (8 + e.lv * 0.35) * e.spd;
  // nearest player outside a sanctuary
  let tgt = null, td = 1e9;
  for (const p of players.values()) {
    if (inSanctuary(p.x, p.z)) continue; // hold at the sanctuary edge — never enter
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (d < td) { td = d; tgt = p; }
  }
  const step = (mult) => {
    if (!tryMoveEnt(e, e.x + Math.sin(e.h) * spd * mult * DT, e.z + Math.cos(e.h) * spd * mult * DT)) e.h += 1.8 * DT;
  };
  if (tgt && td < 550) {
    const ang = Math.atan2(tgt.x - e.x, tgt.z - e.z);
    e.h += Math.max(-1.1 * DT, Math.min(1.1 * DT, angDiff(ang, e.h)));
    e.sp = spd;
    step(1);
    if (td < 32 && now > e.contactAt) { e.contactAt = now + 1500; monsterHit(tgt, e); }
  } else {
    e.sp = spd * 0.3;
    e.wptT -= DT;
    if (!e.wpt || e.wptT < 0) { e.wptT = 8 + Math.random() * 6; const a = Math.random() * 6.28, r = 80 + Math.random() * 140; e.wpt = { x: e.x + Math.cos(a) * r, z: e.z + Math.sin(a) * r }; }
    const ang = Math.atan2(e.wpt.x - e.x, e.wpt.z - e.z);
    e.h += Math.max(-0.7 * DT, Math.min(0.7 * DT, angDiff(ang, e.h)));
    step(0.3);
  }
}

// ---------- main tick (15Hz) ----------
setInterval(() => {
  const w = windVec();
  for (const p of players.values()) {
    // sail efficiency vs wind (can't sail into the wind)
    const fx = Math.sin(p.h), fz = Math.cos(p.h);
    const cosT = fx * w.x + fz * w.z;
    const eff = effFromCos(cosT);
    const down = Math.max(0, cosT); // 1 = dead downwind, 0 = on the beam or worse
    if (p.th >= 0) {
      p.sp += 13 * eff * p.th * (1 + (weather.ws - 9) * 0.03) * DT;
    } else {
      // S = ease sail + brake: extra drag, and only a weak astern once nearly
      // stopped (backing sail). Negative throttle NEVER feeds forward thrust.
      p.sp *= 1 - 2.5 * (-p.th) * DT;
      if (Math.abs(p.sp) < 0.5) p.sp -= 2.0 * eff * (-p.th) * DT;
    }
    p.sp *= 1 - 1.1 * DT;
    // wind carries you: a real push from behind, squared with how downwind you
    // are. The push channel has its own drag cap, so no extra maxSp bonus
    // (Deep QC: keeps TEMPEST downwind total ~21 m/s, not ~38).
    const push = 4.5 * down * down * (0.35 + weather.ws / 24);
    p.vx += w.x * push * DT; p.vz += w.z * push * DT;
    let maxSp = 16 + weather.ws * 0.25;
    if (Date.now() < p.boostUntil) maxSp *= 1.4; // Full Sail skill
    p.sp = Math.max(-3, Math.min(maxSp, p.sp));
    // helm: way-on gate + weather-helm damp at speed, no reverse flip (players expect D=right)
    const spN = Math.min(1, Math.abs(p.sp) / 9);
    const gate = 0.25 + 0.75 * smooth01((Math.abs(p.sp) - 0.5) / 2.5);
    const damp = 1 - 0.25 * Math.max(0, Math.min(1, (Math.abs(p.sp) - 12) / 16));
    p.h += p.ru * DT * (0.7 + 1.2 * spN) * gate * damp;
    // leeway: wind pushes the hull mass into a lateral velocity, only with way
    // on; eased when running off (the downwind push above takes over)
    const lea = 2.5 * (0.3 + (0.7 * weather.ws) / 24) * (1 - 0.6 * down);
    if (Math.abs(p.sp) > 0.5) { p.vx += w.x * lea * DT; p.vz += w.z * lea * DT; }
    p.vx *= 1 - 1.6 * DT; p.vz *= 1 - 1.6 * DT;
    let nx = p.x + (fx * p.sp + p.vx) * DT, nz = p.z + (fz * p.sp + p.vz) * DT;
    if (!inTriangle(nx, nz, 70)) { nx = p.x; nz = p.z; p.sp *= 0.4; }
    // SAFE-TIP BARRIER: a faction's safe tip is impassable to other factions
    // (your own tip and open water are free). Axis-separated moves let ships
    // slide along the tip boundary instead of sticking to it.
    if (safeZoneBlock(nx, nz, p.faction)) {
      const rx = p.x + (fx * p.sp + p.vx) * DT, rz = p.z + (fz * p.sp + p.vz) * DT;
      if (!safeZoneBlock(rx, p.z, p.faction)) { nx = rx; nz = p.z; }
      else if (!safeZoneBlock(p.x, rz, p.faction)) { nx = p.x; nz = rz; }
      else {
        nx = p.x; nz = p.z; p.sp *= 0.3;
        if (Date.now() - p.zoneMsgAt > 10000) { p.zoneMsgAt = Date.now(); send(p, { t: 'ev', e: { k: 'zone', m: 'Foreign safe waters — your flag is not welcome here.' } }); }
      }
    }
    p.x = nx; p.z = nz;
    // docking: nearest island within r+150 (recomputed every tick)
    p.dk = -1;
    let bestD = 1e9;
    for (let i = 0; i < ISLANDS.length; i++) {
      const isl = ISLANDS[i];
      const d = Math.hypot(isl.x - p.x, isl.z - p.z);
      if (d < isl.r + 150 && d < bestD) { bestD = d; p.dk = i; }
    }
    questLayer(p); // main-quest reach-layer objectives
    pveStep(p);
  }
  // elites: respawn timer + AI (global, one per depth zone)
  const nowMs = Date.now();
  for (const e of elites) {
    if (e.dead) {
      if (nowMs > e.respawnAt) { e.dead = false; e.hp = e.hpMax; e.aggro = false; e.wpt = null; }
      continue;
    }
    eliteAI(e, nowMs);
  }
  // 15Hz snapshots with 3x3 interest (800m)
  for (const p of players.values()) {
    const ents = [];
    for (const q of players.values()) {
      if (q.id === p.id) continue;
      if (Math.hypot(q.x - p.x, q.z - p.z) < 800) ents.push({ i: q.id, x: r1(q.x), z: r1(q.z), h: r2(q.h), sp: r1(q.sp), f: q.faction, lv: q.lv, hp: Math.round(q.hp), hm: 100, ty: 0, n: q.name });
    }
    // S4: include PvE from ALL players in interest range (deduped) — fixes invisible-PvE-you're-shooting desync
    const seenPve = new Set();
    for (const q of players.values()) {
      for (const e of q.pve) {
        if (seenPve.has(e.id)) continue;
        seenPve.add(e.id);
        if (Math.hypot(e.x - p.x, e.z - p.z) < 800) ents.push({ i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction, lv: e.lv, hp: Math.round(e.hp), hm: e.hpMax, ty: e.modelTy, m: e.monster ? 1 : 0, b: e.boss ? 1 : 0, n: e.n });
      }
    }
    // elites (micro-bosses): global, flagged with el:1 + en:name
    for (const e of elites) {
      if (e.dead) continue;
      if (Math.hypot(e.x - p.x, e.z - p.z) < 800) ents.push({ i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction, lv: e.lv, hp: Math.round(e.hp), hm: e.hpMax, ty: e.modelTy, m: e.monster ? 1 : 0, b: 0, el: 1, en: e.n });
    }
    send(p, { t: 'snap', s: ents, px: r1(p.x), pz: r1(p.z), h: r2(p.h), sp: r1(p.sp), hp: Math.round(p.hp), xp: p.xp, loot: p.loot, q: [p.qIdx, p.qProg], sk: p.skillCd, au: p.auto ? 1 : 0, ly: layerAt(p.x, p.z), co: p.coins, cg: Object.entries(p.cargo).filter(([, qty]) => qty > 0).map(([g, qty]) => [+g, qty]), dk: p.dk });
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

server.listen(PORT, () => {
  console.log(`[they-drown] server on http://localhost:${PORT}`);
  if (ADMIN_TOKEN_GENERATED) {
    // audit #2: no env token → generated one-time token, printed ONCE here + logged
    console.log(`[they-drown] DROWN_ADMIN_TOKEN not set — generated admin token (copy it now): ${ADMIN_TOKEN}`);
    adminLog('boot', 'admin-token-generated', 'one-time token printed to console; set DROWN_ADMIN_TOKEN env to fix it');
  } else {
    adminLog('boot', 'admin-token-loaded', 'admin token read from environment');
  }
});