// They Drown — authoritative server (Node 26, node:sqlite + ws)
// Design per Deep (coordinator): 15Hz tick, 256m chunks, 3x3 interest, weather 1Hz broadcast.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { MAP, FACTIONS, ISLANDS, inTriangle, xpForLevel, UPGRADES, upgradeCost, CANNONS, effFromCos, LAYERS, layerAt, isSafe, QUESTS, SKILLS, cannonCount, DEFAULT_CANNON, GOODS, buyPrice, sellPrice, inSanctuary, safeZoneBlock, zoneAt, spawnPoint, MAP_SCALE, pointAtWeight } from '../shared/world.js';
// M3a accounts (SPEC §9.1, D-006/D-007): all account logic lives in auth.js
import { handleAuthApi, handleAccountLogin, AUTH_PATHS, consumeTicket, getAccountById, TICKET_TTL_MS } from './auth.js';
// M5 streaming: uniform spatial hash grid for interest queries (snapshots + events)
import { SpatialGrid } from './spatial.js';
// M6 progression: upgrade effects + supply/demand stock + persistence helpers
import { UPGRADE_ORDER, EFFECTS, maxHpOf, speedMultOf, dmgMultOf, cargoCapOf, repairMultOf, regenPerSecOf, STOCK, getStock, demandFactor, adjustStock, driftStocks, pricePack, parseCargo, parseUpgrades } from './progression.js';
// M7SPEC spectator mode (owner request): admin-only observer WS + target list — additive, see spectate.js
import { spectateSocket, spectateTargets } from './spectate.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(ROOT, '..');
const PORT = process.env.PORT || 8901;
// M2 security (AUDIT §9.2): no hardcoded admin secret. Use ADMIN_TOKEN from the
// environment; if unset, generate a cryptographically random one at startup and
// log it (see server.listen below) so the operator can retrieve it. The previous
// hardcoded default ('DROWN-ADMIN-2026') was readable by anyone with repo access.
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || randomBytes(24).toString('base64url');
const DT = 1 / 15;

// ---------- persistence ----------
let db = null;
try {
  const { DatabaseSync } = await import('node:sqlite');
  // M7A: TD_DB env override so test/scratch servers can run against a temp
  // database copy without touching game/game.db. Backward-compatible default.
  db = new DatabaseSync(process.env.TD_DB || path.join(GAME, 'game.db'));
  db.exec(`PRAGMA journal_mode=WAL;`);
  db.exec(`CREATE TABLE IF NOT EXISTS players(name TEXT PRIMARY KEY, faction INT, x REAL, z REAL, level INT, xp INT, loot INT, admin INT, last REAL);`);
  db.exec(`CREATE TABLE IF NOT EXISTS inventory(name TEXT, item TEXT, qty INT, PRIMARY KEY(name,item));`);
  db.exec(`CREATE TABLE IF NOT EXISTS quests(name TEXT PRIMARY KEY, qIdx INT, qProg INT);`);
  console.log('[db] sqlite OK');
} catch (e) {
  console.log('[db] sqlite unavailable, using memory store:', e.message);
  db = null;
}
// ---------- M3a accounts migration (idempotent, runs at boot) ----------
if (db) {
  const cols = db.prepare(`PRAGMA table_info(players)`).all();
  if (!cols.some((c) => c.name === 'account_id')) db.exec(`ALTER TABLE players ADD COLUMN account_id INTEGER`);
  db.exec(`CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY AUTOINCREMENT, captain TEXT UNIQUE COLLATE NOCASE, created_at INTEGER);`);
  db.exec(`CREATE TABLE IF NOT EXISTS identities(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER, type TEXT, identifier TEXT UNIQUE, secret TEXT, verified INTEGER DEFAULT 0);`);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, account_id INTEGER, created_at INTEGER, expires_at INTEGER, revoked INTEGER DEFAULT 0);`);
  db.exec(`CREATE TABLE IF NOT EXISTS tickets(token_hash TEXT PRIMARY KEY, account_id INTEGER, expires_at INTEGER, used INTEGER DEFAULT 0);`);
  console.log('[db] accounts schema OK (M3a)');
  // ---------- M6 progression migration (idempotent, PRAGMA table_info pattern) ----------
  // coins / cargo (JSON) / upgrades (JSON [hull,sails,cannons,hold,crew]) on players.
  if (!cols.some((c) => c.name === 'coins')) db.exec(`ALTER TABLE players ADD COLUMN coins INT`);
  if (!cols.some((c) => c.name === 'cargo')) db.exec(`ALTER TABLE players ADD COLUMN cargo TEXT`);
  if (!cols.some((c) => c.name === 'upgrades')) db.exec(`ALTER TABLE players ADD COLUMN upgrades TEXT`);
  console.log('[db] progression schema OK (M6)');
  // M7A: position-migration flag. V.01 saves store coordinates on the old ~7.8 km
  // triangle; M7 scales the world 100x (MAP_SCALE). Rows with pos_migrated=0 get
  // their x/z scaled once on load (see loadPos below).
  if (!cols.some((c) => c.name === 'pos_migrated')) db.exec(`ALTER TABLE players ADD COLUMN pos_migrated INT DEFAULT 0`);
}
const memPlayers = new Map();
const memInv = new Map();
const save = (p) => {
  p.last = Date.now() / 1000;
  if (db) {
    // M3a: characters are bound to an account. The upsert only updates a row
    // owned by the SAME account (NULL-safe IS) — it can never overwrite an
    // orphaned (account_id NULL) or another account's character.
    // M6: coins / cargo / upgrades are written on every save (immediate saves on
    // buy/sell/upgrade/quest-reward/loot change + the 5 s periodic save).
    // M7A: pos_migrated=1 — anything this server saves is already on the 100x map.
    db.prepare(`INSERT INTO players(name,faction,x,z,level,xp,loot,admin,last,account_id,coins,cargo,upgrades,pos_migrated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)
      ON CONFLICT(name) DO UPDATE SET faction=excluded.faction,x=excluded.x,z=excluded.z,level=excluded.level,xp=excluded.xp,loot=excluded.loot,admin=excluded.admin,last=excluded.last,coins=excluded.coins,cargo=excluded.cargo,upgrades=excluded.upgrades,pos_migrated=1
      WHERE players.account_id IS excluded.account_id`)
      .run(p.name, p.faction, p.x, p.z, p.lv, p.xp, p.loot, p.admin ? 1 : 0, p.last, p.accountId ?? null, p.coins ?? 200, JSON.stringify(p.cargo || {}), JSON.stringify(p.up || [0, 0, 0, 0, 0]));
  } else memPlayers.set(p.name, { ...p });
};
// M7A: V.01 saves store coordinates on the old ~7.8 km triangle. M7 scales the
// world 100x (MAP_SCALE): migrate each legacy position exactly once (flag in
// DB). The scaled point is validated against the new world; anything invalid
// (shouldn't happen — same triangle shape, just bigger) falls back to the
// faction spawn tip.
const migratePos = (faction, x, z) => {
  const sp = spawnPoint(faction ?? 0);
  if (!isFinite(x) || !isFinite(z)) return { x: sp.x, z: sp.z };
  const mx = x * MAP_SCALE, mz = z * MAP_SCALE;
  if (zoneAt(mx, mz)) return { x: mx, z: mz };
  return { x: sp.x, z: sp.z };
};
const loadPos = (r) => {
  if (r.pos_migrated) return { x: r.x, z: r.z };
  const pos = migratePos(r.faction, r.x, r.z);
  if (db) db.prepare(`UPDATE players SET x=?, z=?, pos_migrated=1 WHERE name=?`).run(pos.x, pos.z, r.name);
  return pos;
};
// M3a: load a character ONLY if it belongs to this account (name-only rows are
// orphaned legacy data and must never be claimed — that was the takeover hole).
const loadForAccount = (name, accountId) => {
  if (!db) return null;
  const r = db.prepare(`SELECT * FROM players WHERE name=? AND account_id=?`).get(name, accountId);
  if (r) {
    const pos = loadPos(r); // M7A: one-time 100x position migration for legacy rows
    return { name: r.name, faction: r.faction, x: pos.x, z: pos.z, lv: r.level, xp: r.xp, loot: r.loot, admin: !!r.admin,
      // M6: defaults for NULL/missing (legacy rows): coins 200, cargo {}, upgrades [0,0,0,0,0]
      coins: r.coins ?? 200, cargo: parseCargo(r.cargo), up: parseUpgrades(r.upgrades) };
  }
  return null;
};
// M3a: pick a character name not taken by any row (orphans included). Only
// reached when the account has no character yet and a legacy orphan squat on
// the captain name — the fresh character gets a suffixed name instead.
const freeName = (name) => {
  if (!db) return name;
  let n = name, i = 2;
  while (db.prepare(`SELECT 1 FROM players WHERE name=?`).get(n)) n = `${name}_${i++}`;
  return n;
};
const load = (name) => {
  if (db) {
    const r = db.prepare(`SELECT * FROM players WHERE name=?`).get(name);
    if (r) { const pos = loadPos(r); return { name: r.name, faction: r.faction, x: pos.x, z: pos.z, lv: r.level, xp: r.xp, loot: r.loot, admin: !!r.admin,
      coins: r.coins ?? 200, cargo: parseCargo(r.cargo), up: parseUpgrades(r.upgrades) }; }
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
  // M7A: ?? 0 guards — a row with NULL qIdx/qProg (manual SQL, partial INSERT)
  // must not poison quest state with null arithmetic downstream.
  if (db) { const r = db.prepare(`SELECT * FROM quests WHERE name=?`).get(name); if (r) return { qIdx: r.qIdx ?? 0, qProg: r.qProg ?? 0 }; }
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
// which kinds spawn in each depth layer (index = layer id). M7: 15 layers —
// rookie prey on the outer bands, monsters mid-map, kraken/dragon country on
// the two innermost layers. Layer 0 (safe tips) never spawns (the playerSafe
// gate covers it); its pool is defensive only.
const LAYER_KINDS = [
  ['wanderer'],                                     // 0 safe tips (defensive — never used)
  ['wanderer', 'corsair', 'shark'],                 // 1
  ['wanderer', 'corsair', 'smuggler', 'shark'],     // 2
  ['corsair', 'smuggler', 'privateer', 'shark'],    // 3
  ['corsair', 'smuggler', 'privateer', 'viking'],   // 4
  ['smuggler', 'privateer', 'viking', 'serpent'],   // 5
  ['privateer', 'viking', 'serpent', 'squid'],      // 6
  ['viking', 'serpent', 'squid', 'dragon'],         // 7
  ['serpent', 'squid', 'dragon', 'shark'],          // 8
  ['privateer', 'viking', 'serpent', 'squid', 'dragon'], // 9
  ['viking', 'serpent', 'squid', 'dragon'],         // 10
  ['serpent', 'squid', 'dragon', 'kraken'],         // 11 first krakens
  ['squid', 'dragon', 'kraken'],                    // 12
  ['viking', 'serpent', 'dragon', 'kraken'],        // 13
  ['serpent', 'dragon', 'kraken'],                  // 14 endgame
];

// ---------- micro-bosses (elites): one per contested layer (1-14) ----------
// M7: each elite pins the MIDPOINT corner-weight of its layer band, on the
// corner→center ray of corner (layer % 3) — spread evenly around the map and
// guaranteed inside the intended band (band midpoints sit below the 20/24
// safe-tip threshold, so no elite ever lands in a safe tip; trade ports live
// on edges, not corner rays). The old V.01 edge-based bandPoint math is gone
// with the small map.
function bandWeight(L) {
  if (L <= 8) return (20.5 - L) / 24; // corner bands: layer = 20 - floor(w*24)
  if (L < 14) return (26.5 - L) / 36; // mid bands: layer = 26 - floor(w*36)
  return 11 / 36;                     // deepest band (layer clamps to 14)
}
const elitePoint = (layer) => pointAtWeight(layer % 3, bandWeight(layer));
const ELITE_DEFS = [
  { zone: 1,  kind: 'corsair',   name: 'Patrol Captain' },
  { zone: 2,  kind: 'smuggler',  name: 'Merchant Renegade' },
  { zone: 3,  kind: 'privateer', name: 'Windbreaker' },
  { zone: 4,  kind: 'corsair',   name: 'Corsair Captain' },
  { zone: 5,  kind: 'viking',    name: 'Storm Reaver' },
  { zone: 6,  kind: 'serpent',   name: 'Maelstrom Serpent' },
  { zone: 7,  kind: 'viking',    name: 'Frontier Marauder' },
  { zone: 8,  kind: 'dragon',    name: 'Harrier of the Last Harbor' },
  { zone: 9,  kind: 'squid',     name: 'Coil of the Contested Sea' },
  { zone: 10, kind: 'serpent',   name: 'Grave Coil' },
  { zone: 11, kind: 'squid',     name: 'Fog Lurker' },
  { zone: 12, kind: 'dragon',    name: 'Black Sail' },
  { zone: 13, kind: 'kraken',    name: 'Abyssal Kraken' },
  { zone: 14, kind: 'kraken',    name: 'Eye of the Drowned' },
];
function makeElite(def) {
  const K = KINDS[def.kind];
  const pos = elitePoint(def.zone);
  return {
    pve: true, ty: 'e', kind: def.kind, modelTy: K.modelTy, monster: !!K.monster, boss: false, elite: true,
    id: 'x' + nextId++, x: pos.x, z: pos.z, h: 0, sp: 0,
    hp: K.hp * 5, hpMax: K.hp * 5, lv: LAYERS[def.zone].pveLv[1], layer: def.zone,
    faction: 3, // never matches a player faction (0-2) → hostile to everyone
    loot: Math.round(K.loot * 4 * LAYERS[def.zone].loot), dmg: Math.round(K.dmg * 1.5), spd: K.spd, n: def.name, // M7: layer loot multiplier
    wob: 0, lastFire: 0, aggro: false, wpt: null, wptT: 0, contactAt: 0, respawnAt: 0, dead: false,
  };
}
const elites = []; // instantiated after nextId exists (see below)
const ELITE_RESPAWN_MS = 180000;
// Movement guard: entities (monsters/elites) never enter ANY faction safe tip.
// M7: the V.01 reef ring is deprecated — safe tips are the only no-go water for AI.
function tryMoveEnt(e, nx, nz) {
  if (inSanctuary(nx, nz)) return false;
  e.x = nx; e.z = nz; return true;
}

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

// ---------- boat physics helpers (Deep QC sign-off) ----------
// points of sail now come from shared/world.js (effFromCos, polar table
// ported from tides-of-fortune) so server and client can never diverge.
function smooth01(x) { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); }

// ---------- players / entities ----------
const players = new Map(); // id -> player
let nextId = 1;
const sessions = new Map(); // admin session token -> expiry
for (const def of ELITE_DEFS) elites.push(makeElite(def)); // elites need ids from nextId

// ---------- M5 streaming: spatial hash grids ----------
// One grid per interest class, rebuilt every tick from CURRENT positions.
// Cell size 800 = the snapshot interest radius → an 800m query touches a 3x3
// neighborhood instead of scanning every entity (O(N²) → ~O(local)). Grids
// only narrow candidates: every call site still applies the exact Euclidean
// distance test, so results are bit-identical to the old brute-force loops.
const gridPlayers = new SpatialGrid(800);
const gridPve = new SpatialGrid(800);
const gridElites = new SpatialGrid(800);
function rebuildGrid() {
  gridPlayers.clear(); gridPve.clear(); gridElites.clear();
  for (const p of players.values()) gridPlayers.insert(p.id, p.x, p.z, p);
  // PvE is indexed by ENTITY position (not owner position) — S4: a ship owned
  // by a far player but within interest range of p must still be visible.
  for (const p of players.values()) for (const e of p.pve) gridPve.insert(e.id, e.x, e.z, e);
  for (const e of elites) if (!e.dead) gridElites.insert(e.id, e.x, e.z, e);
}
rebuildGrid(); // prime before the first tick so early events have a grid

// ---------- http + static + admin REST ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.wgsl': 'text/plain', '.exr': 'application/octet-stream', '.env': 'application/octet-stream', '.hdr': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.db': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (p.startsWith('/api/')) return api(req, res, u);
  let file = null;
  // client-babylon-c is THE main client (old clients deleted 2026-12-23)
  if (p === '/showroom' || p === '/showroom/') file = path.join(GAME, 'client-babylon-c', 'showroom.html'); // asset showroom (owner directive)
  else if (p === '/' || p === '/index.html') file = path.join(GAME, 'client-babylon-c', 'index.html');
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

// ---------- M7SPEC spectator mode (additive hook; admin-only) ----------
// Observer sockets connect to /ws?spec=1 on the MAIN wss — the connection
// handler branches on the query param and calls spectateSocket() (no account
// ticket; observers authenticate with an admin session token in message 1).
// Observers are NEVER added to the players map — they only read state via the
// 15 Hz feed inside spectate.js.
const SPEC_CTX = { isValidAdmin: (t) => sessions.has(t) && sessions.get(t) > Date.now(), players, elites };

const MAX_BODY = 64 * 1024; // M2 security (AUDIT §9.4): cap HTTP request body size
function readBody(req) {
  return new Promise((res) => {
    let b = '';
    let done = false;
    const finish = (v) => { if (!done) { done = true; res(v); } };
    req.on('data', (c) => {
      b += c;
      if (b.length > MAX_BODY) { finish({}); req.destroy(); } // body too large — drop it
    });
    req.on('end', () => { try { finish(JSON.parse(b || '{}')); } catch { finish({}); } });
  });
}
function authed(req) {
  const t = req.headers['x-admin'] || '';
  return sessions.has(t) && sessions.get(t) > Date.now();
}
// M3a: context handed to auth.js (db handle, body reader, dev-mail sink)
const AUTH_CTX = { db, readBody, devMailDir: path.join(GAME, 'dev-mail') };
async function api(req, res, u) {
  res.setHeader('Content-Type', 'application/json');
  const p = u.pathname;
  if (req.method === 'POST' && p === '/api/login') {
    const b = await readBody(req);
    if (b.token !== undefined) {
      // admin login (unchanged from M2) — the admin UI posts {token}
      if (b.token !== ADMIN_TOKEN) { res.writeHead(403); return res.end(JSON.stringify({ ok: false })); }
      // M2 security (AUDIT §9.3): cryptographically random session token — the
      // previous Math.random() token was predictable and could be forged/guessed.
      const t = 'sess-' + randomBytes(24).toString('base64url');
      sessions.set(t, Date.now() + 4 * 3600e3);
      return res.end(JSON.stringify({ ok: true, token: t }));
    }
    // M3a: account login {user,password}
    return handleAccountLogin(req, res, u, AUTH_CTX, b);
  }
  // M3a: account routes (register/logout/me/ticket/verify/reset/discord)
  if (AUTH_PATHS.includes(p) || p.startsWith('/api/discord/')) return handleAuthApi(req, res, u, AUTH_CTX);
  if (!authed(req)) { res.writeHead(401); return res.end(JSON.stringify({ ok: false, err: 'unauthorized' })); }
  // M7SPEC: admin-only spectator target list — ALL online characters (players + bots)
  if (req.method === 'GET' && p === '/api/spectate/targets') return spectateTargets(res, SPEC_CTX);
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
  // M4 test/QA aid: spawn a specific enemy/monster next to an ONLINE player.
  // The combat validation suite uses this to force a deterministic monster-contact
  // (mhit) encounter instead of waiting on random layer spawns (the pve spawner
  // caps at 5 ships/player and a shark spawned 220-540m out arrives too late).
  // Also useful for M9 load tests and QA. Admin-only (x-admin session token).
  if (req.method === 'POST' && p === '/api/spawn') {
    const b = await readBody(req);
    const pl = [...players.values()].find((q) => q.name === b.name);
    if (!pl) { res.writeHead(404); return res.end(JSON.stringify({ ok: false, err: 'player not online' })); }
    const kindKey = b.kind || 'shark';
    if (!KINDS[kindKey]) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, err: 'unknown kind' })); }
    const x = typeof b.x === 'number' ? b.x : pl.x + 40;
    const z = typeof b.z === 'number' ? b.z : pl.z;
    const e = spawnEnemy(pl, kindKey, x, z);
    return res.end(JSON.stringify({ ok: true, id: e.id, kind: e.kind, x: e.x, z: e.z, lv: e.lv }));
  }
  // M7A test/QA aid: teleport an ONLINE player. At 100x map scale the old
  // sail-everywhere test legs are no longer time-feasible (e.g. layer 2 is
  // ~2 h of real sailing), so the progression suite uses this for its
  // reach-layer legs. Admin-only (x-admin session token). Validates the target
  // lies inside the world; resets sail/dock state; the next tick's layer and
  // quest checks pick the new position up naturally. Optional {dock:<islandIdx>}
  // parks the ship just off an island's south face (inside docking range) for
  // trade/quest tests.
  if (req.method === 'POST' && p === '/api/debug/move') {
    const b = await readBody(req);
    const pl = [...players.values()].find((q) => q.name === b.name);
    if (!pl) { res.writeHead(404); return res.end(JSON.stringify({ ok: false, err: 'player not online' })); }
    let x = +b.x, z = +b.z;
    if (typeof b.dock === 'number' && ISLANDS[b.dock]) { const isl = ISLANDS[b.dock]; x = isl.x; z = isl.z + isl.r + 80; }
    if (!isFinite(x) || !isFinite(z)) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, err: 'x/z (or dock idx) required' })); }
    if (!inTriangle(x, z, 0) || !zoneAt(x, z)) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, err: 'target outside the world' })); }
    if (typeof b.h === 'number' && isFinite(b.h)) pl.h = b.h; // optional heading (test aiming)
    pl.x = x; pl.z = z; pl.sp = 0; pl.vx = 0; pl.vz = 0; pl.dk = -1; pl.lastDk = -1;
    save(pl);
    return res.end(JSON.stringify({ ok: true, x, z, layer: layerAt(x, z) }));
  }
  res.writeHead(404); res.end(JSON.stringify({ ok: false }));
}

// ---------- websocket ----------
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 64 * 1024, // M2 security (AUDIT §9.4): reject oversized frames (ws default is 100 MiB)
  // M2 security (AUDIT §9.4): origin check — reject cross-site WebSocket hijacking.
  // Same-origin browser requests send an Origin matching the Host header; native
  // tools that send no Origin are allowed through.
  verifyClient: (info, callback) => {
    const origin = info.origin;
    if (!origin) return callback(true);
    try {
      return callback(new URL(origin).host === info.req.headers.host);
    } catch {
      return callback(false, 401, 'Bad origin');
    }
  },
});
wss.on('connection', (ws, req) => {
  // M7SPEC: /ws?spec=1 = admin observer socket — own protocol, no account ticket (see spectate.js).
  // Query-param variant on purpose: the wss path:'/ws' filter would 400 a separate /ws/spec path.
  try { const u = new URL(req.url, 'http://x'); if (u.searchParams.get('spec') === '1') return spectateSocket(ws, SPEC_CTX); } catch { /* fall through to account auth */ }
  // M3a (SPEC §9.1): guest access removed. Every socket must present a
  // single-use ticket from POST /api/ticket (/ws?ticket=<t>). The ticket is
  // validated + consumed here and the socket is bound to the account.
  let ticket = '';
  try { ticket = new URL(req.url, 'http://x').searchParams.get('ticket') || ''; } catch { /* no ticket */ }
  let acct = null;
  if (db) {
    const trow = consumeTicket(db, ticket);
    if (trow) { const a = getAccountById(db, trow.account_id); if (a) acct = a; }
  }
  if (!acct) { try { ws.close(4001, 'auth-required'); } catch { /* ignore */ } return; }
  const p = {
    id: nextId++, ws, name: null, faction: 0,
    x: 0, z: 0, h: 0, sp: 0, vx: 0, vz: 0, hp: 100, lv: 1, xp: 0, loot: 0, admin: false,
    th: 0, ru: 0, lastFire: 0, pve: [], pveNext: 0, joined: false, zoneMsgAt: 0, cannon: DEFAULT_CANNON,
    // depth layers + main quest + skills
    qIdx: 0, qProg: 0, auto: true, skillCd: {}, boostUntil: 0,
    // economy: coins + cargo hold + docked-island index (-1 = not docked)
    coins: 200, cargo: {}, dk: -1,
    // M6 ship yard: upgrade levels [hull,sails,cannons,hold,crew] + price-feed state
    up: [0, 0, 0, 0, 0], lastDk: -1, pricesAt: 0, pricesDirty: false,
    // M3a: account binding
    accountId: acct.id, captain: acct.captain,
  };
  // M2 security (AUDIT §9.4): per-connection rate limit. Legitimate traffic is
  // ~15 Hz input + occasional actions (well under this); anything above is a
  // flood, so drop the socket.
  const RATE_WINDOW = 1000, RATE_MAX = 100;
  let rateCount = 0, rateStart = Date.now();
  ws.on('message', (raw) => {
    const now = Date.now();
    if (now - rateStart > RATE_WINDOW) { rateStart = now; rateCount = 0; }
    if (++rateCount > RATE_MAX) { ws.close(1008, 'rate limit'); return; }
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && !p.joined) {
      p.joined = true;
      // M3a: identity IS the account — the server enforces the captain name and
      // ignores any client-sent name (closes the name-spoofing / account-takeover
      // hole from AUDIT §9.1). Guest access is gone; the ticket proved identity.
      p.name = acct.captain;
      p.faction = [0, 1, 2].includes(m.faction) ? m.faction : 0;
      const old = loadForAccount(p.name, acct.id);
      if (old) { Object.assign(p, { faction: old.faction ?? p.faction, x: old.x, z: old.z, lv: old.lv, xp: old.xp, loot: old.loot, admin: old.admin, coins: old.coins, cargo: old.cargo, up: old.up }); }
      else {
        // fresh character for this account — never claim orphaned name-only rows.
        // M7: spawn inside the faction's safe tip (spawnPoint), heading for the
        // middle of the 100x triangle.
        p.name = freeName(p.name);
        const sp = spawnPoint(p.faction);
        p.x = sp.x; p.z = sp.z; p.h = Math.atan2(-p.x, -p.z);
      }
      const q = loadQuest(p.name);
      if (q) { p.qIdx = q.qIdx; p.qProg = q.qProg; }
      p.hp = 100;
      players.set(p.id, p);
      send(p, { t: 'init', id: p.id, name: p.name, faction: p.faction, lv: p.lv, xp: p.xp, loot: p.loot, admin: p.admin, weather: wPack(), q: [p.qIdx, p.qProg] });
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
    else if (m.t === 'upgrade') { tryUpgrade(p, m.up); }
  });
  ws.on('close', () => { players.delete(p.id); if (p.name) save(p); });
});

function send(p, o) { if (p && p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); }
function wPack() {
  const c = WCFG[weather.state];
  return { state: weather.state, wd: weather.wd, ws: weather.ws, amp: c.amp, fog: c.fog, shadow: c.shadow, vis: c.vis, sun: c.sun };
}

// ---------- trade economy (dock-gated buy/sell + M6 supply/demand) ----------
// Prices scale by the island's demand factor f (see progression.js): scarce =
// dearer to buy AND better to sell, glut = cheaper both ways. Stock moves with
// every trade and drifts back toward the baseline over time.
function cargoUsed(p) { let n = 0; for (const k in p.cargo) n += p.cargo[k]; return n; }
function tradePrice(p, g, isl, side) {
  const f = demandFactor(getStock(p.dk, g));
  return Math.round((side === 'buy' ? buyPrice(g, isl) : sellPrice(g, isl.zone)) * f);
}
function sendPrices(p) {
  if (p.dk < 0) return;
  send(p, { t: 'ev', e: { k: 'prices', p: pricePack(p.dk) } });
  p.pricesAt = Date.now();
  p.pricesDirty = false;
}
function tryBuy(p, m) {
  const g = Math.floor(+m.g), q = Math.floor(+m.q);
  const good = GOODS.find((x) => x.id === g);
  if (!good || !(q >= 1)) return send(p, { t: 'ev', e: { k: 'msg', m: 'Bad trade request.' } });
  const isl = p.dk >= 0 ? ISLANDS[p.dk] : null;
  if (!isl) return send(p, { t: 'ev', e: { k: 'msg', m: 'You must be docked at an island to trade.' } });
  if (!isl.goods.includes(g)) return send(p, { t: 'ev', e: { k: 'msg', m: isl.name + ' does not trade in that good.' } });
  const cost = tradePrice(p, g, isl, 'buy') * q;
  const cap = cargoCapOf(p.up); // M6: hold upgrade raises the cap (20 + 5/lv)
  if (cargoUsed(p) + q > cap) return send(p, { t: 'ev', e: { k: 'msg', m: 'Your hold is full (' + cap + ' boxes).' } });
  if (cost > p.coins) return send(p, { t: 'ev', e: { k: 'msg', m: 'Not enough coins (' + cost + ' needed).' } });
  p.coins -= cost;
  p.cargo[g] = (p.cargo[g] || 0) + q;
  adjustStock(p.dk, g, -q); // M6: buying drains local stock → prices rise
  p.pricesDirty = true;
  send(p, { t: 'ev', e: { k: 'msg', m: 'Bought ' + q + '× ' + good.name + ' for ' + cost + ' coins.' } });
  save(p); // SPEC §11: money/item changes save immediately
}
function trySell(p, m) {
  const g = Math.floor(+m.g), q = Math.floor(+m.q);
  const good = GOODS.find((x) => x.id === g);
  if (!good || !(q >= 1)) return send(p, { t: 'ev', e: { k: 'msg', m: 'Bad trade request.' } });
  const isl = p.dk >= 0 ? ISLANDS[p.dk] : null;
  if (!isl) return send(p, { t: 'ev', e: { k: 'msg', m: 'You must be docked at an island to trade.' } });
  if ((p.cargo[g] || 0) < q) return send(p, { t: 'ev', e: { k: 'msg', m: 'You do not have ' + q + '× ' + good.name + ' to sell.' } });
  const rev = tradePrice(p, g, isl, 'sell') * q;
  p.cargo[g] -= q;
  if (p.cargo[g] <= 0) delete p.cargo[g];
  p.coins += rev;
  adjustStock(p.dk, g, +q); // M6: selling gluts local stock → prices fall
  p.pricesDirty = true;
  send(p, { t: 'ev', e: { k: 'msg', m: 'Sold ' + q + '× ' + good.name + ' for ' + rev + ' coins.' } });
  save(p); // SPEC §11: money/item changes save immediately
}

// ---------- M6 ship yard (docked, gold-gated, level-capped upgrades) ----------
function tryUpgrade(p, upId) {
  const def = UPGRADES.find((u) => u.id === upId);
  if (!def) return send(p, { t: 'ev', e: { k: 'msg', m: 'Unknown upgrade.' } });
  if (p.dk < 0) return send(p, { t: 'ev', e: { k: 'msg', m: 'You must be docked at an island to upgrade your ship.' } });
  const idx = UPGRADE_ORDER.indexOf(upId);
  const lv = p.up[idx];
  if (lv >= def.max) return send(p, { t: 'ev', e: { k: 'msg', m: def.name + ' is already at maximum level.' } });
  const cost = upgradeCost(lv);
  if (p.coins < cost) return send(p, { t: 'ev', e: { k: 'msg', m: 'Not enough coins (' + cost + ' needed).' } });
  p.coins -= cost;
  p.up[idx] = lv + 1;
  // hull: clamp current hp up toward the new max (the extra plating is fitted now)
  if (upId === 'hull') p.hp = Math.min(maxHpOf(p.up), p.hp + EFFECTS.hullHpPerLv);
  send(p, { t: 'ev', e: { k: 'upg', up: upId, lv: lv + 1, m: def.name + ' upgraded to level ' + (lv + 1) + '.' } });
  save(p); // SPEC §11: money/item changes save immediately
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
  const cIdx = [0, 1, 2].includes(cannonIdx) ? cannonIdx : p.cannon;
  const c = CANNONS[cIdx] || CANNONS[1];
  // M4 fix: reload is PER-CANNON (was a single shared p.lastFire, so firing one
  // gun locked out the others). Matches the "reload for this cannon" intent.
  if (!p.lastFireC) p.lastFireC = {};
  if (now - (p.lastFireC[cIdx] || 0) < c.reload) return;
  const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  const fx = Math.sin(p.h), fz = Math.cos(p.h);
  // pick the side: explicit from client, else whichever beam the aim favors
  const sgn = side === 'p' ? -1 : side === 's' ? 1 : (dx * fz - dz * fx >= 0 ? 1 : -1);
  const nx = fz * sgn, nz = -fx * sgn; // side (beam) normal
  // reject: aim must sit inside the cannon cone around the beam normal
  const coneRad = c.cone * Math.PI / 180;
  if (Math.acos(Math.max(-1, Math.min(1, dx * nx + dz * nz))) > coneRad) return;
  p.lastFireC[cIdx] = now;
  // M6: cannons upgrade scales damage (×1 at level 0 — M4 semantics unchanged)
  const dmg = (c.dmg + p.lv * 0.8) * dmgMultOf(p.up);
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
      // M4: carry the sunk ship's modelTy so clients (and the combat validation
      // suite) can attribute the wreck to the actual kind that died — a broadside
      // can finish a different ship than the one the shooter was targeting.
      broadcastEv({ k: 'sink', x: e.x, z: e.z, g, ty: e.modelTy });
      if (from && from.ws) { // S2: only a live player gets XP/loot
        gainXp(from, 40 + e.lv * 25);
        from.loot += g;
        send(from, { t: 'ev', e: { k: 'loot', g } });
        save(from); // SPEC §11: loot change saves immediately
        questKill(from, e);
      }
    } else {
      // player sunk: respawn at home, lose 30% loot
      // M4 fix: broadcast the sink VFX at the DEATH spot, not the respawn point
      // (position is teleported below, so capture it first — observers near where
      // the player actually sank see the splash; the home island no longer gets a
      // phantom one).
      const sinkX = e.x, sinkZ = e.z;
      const isl = ISLANDS[e.faction];
      e.x = isl.x * 0.965; e.z = isl.z * 0.965; e.hp = 100; e.sp = 0;
      e.vx = 0; e.vz = 0; // S5: clear leeway velocity on respawn
      e.loot = Math.round(e.loot * 0.7);
      save(e); // SPEC §11: loot change saves immediately
      broadcastEv({ k: 'sink', x: sinkX, z: sinkZ });
      send(e, { t: 'ev', e: { k: 'sunk', m: 'You were sunk! Lost 30% of your loot.' } });
    }
  }
}
function gainXp(p, n) {
  p.xp += n;
  // M6: curve xpToNext(lv)=round(100·lv^2.2), cumulative xpForLevel; cap 50
  while (p.xp >= xpForLevel(p.lv + 1) && p.lv < 50) {
    p.lv++;
    send(p, { t: 'ev', e: { k: 'lvl', lv: p.lv, xp: p.xp, m: p.lv === MAP.BEGINNER_LV ? 'Level 10 — a seasoned sailor! Open water lies beyond the safe tips.' : 'Level up! Now ' + p.lv } });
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
  if (![2, 3, 4, 5].includes(id)) return;
  if (!skillUnlocked(p, id)) { send(p, { t: 'ev', e: { k: 'msg', m: 'That skill is not yours yet.' } }); return; }
  const sk = SKILLS.find((s) => s.id === id);
  if ((p.skillCd[id] || 0) > now) return; // still on cooldown
  p.skillCd[id] = now + sk.cd;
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
      damage(e, (cannon.dmg * 1.5 + p.lv) * dmgMultOf(p.up), p); // M6: cannons upgrade applies
      hit++;
    }
    broadcastEv({ k: 'shot', x: p.x, z: p.z, h: p.h, by: p.name, cn: 'broadside' }, p);
    send(p, { t: 'ev', e: { k: 'broadside', hit } });
  } else if (id === 3) {
    // Repair: patch 30% of the hull (M6: crew upgrade boosts the heal; hull
    // upgrade raises the ceiling above the base 100)
    const hpMax = maxHpOf(p.up);
    if (p.hp >= hpMax) { send(p, { t: 'ev', e: { k: 'msg', m: 'Hull is already sound.' } }); return; }
    p.hp = Math.min(hpMax, p.hp + 30 * repairMultOf(p.up));
    send(p, { t: 'ev', e: { k: 'repaired', hp: Math.round(p.hp) } });
  } else if (id === 4) {
    // Full Sail: +40% speed for 6s
    p.boostUntil = now + 6000;
    send(p, { t: 'ev', e: { k: 'boost' } });
  } else if (id === 5) {
    // The Deep Calls — the Kraken's own power, earned by slaying it. Tentacles
    // rise from the depths and slam every enemy around you (heavy AoE).
    const R = 260;
    let hit = 0;
    for (const e of allPve()) {
      if (e.dead) continue;
      if (Math.hypot(e.x - p.x, e.z - p.z) > R) continue;
      damage(e, 60 + p.lv * 2, p);
      hit++;
    }
    broadcastEv({ k: 'deep', x: p.x, z: p.z, r: R }, p);
    send(p, { t: 'ev', e: { k: 'deepCalls', hit, x: p.x, z: p.z, r: R } });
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
  save(p); // SPEC §11: quest-reward gold saves immediately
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
  const lv = Math.max(1, Math.min(30, lo + Math.floor(Math.random() * (hi - lo + 1))));
  const e = {
    pve: true, ty: 'e', kind: kindKey, modelTy: K.modelTy, monster: !!K.monster, boss: !!K.boss,
    id: 'e' + nextId++, x, z, h: Math.random() * 6.28, sp: 0,
    hp: K.hp, hpMax: K.hp, lv, layer, faction: (p.faction + 1 + Math.floor(Math.random() * 2)) % 3,
    loot: Math.round(K.loot * LAYERS[layer].loot), dmg: K.dmg, spd: K.spd, n: K.name, // M7: loot scales with depth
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
    // M7 spawns: inside the player's own band, never layer 0 (the playerSafe gate
    // above already blocks sanctuary water), away from islands. The old
    // reef/clearOfSanctuaries checks are gone with the V.01 ring.
    if (myLayer > 0 && inTriangle(x, z, 80) && layerAt(x, z) === myLayer && !ISLANDS.some((i) => Math.hypot(i.x - x, i.z - z) < i.r + 200)) {
      spawnEnemy(p, kindKey, x, z);
    }
  }
  for (const e of p.pve) {
    if (e.dead) continue;
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (e.monster) { monsterAI(p, e, d, now, playerSafe); continue; }
    // --- ship AI: wander like traffic, provoke, then chase & fire back ---
    const spd = (8 + e.lv * 0.35) * e.spd;
    if (!e.aggro && !playerSafe && p.loot > 0 && d < (e.layer >= 9 ? 300 : 450)) {
      if (e.layer <= 3) { // M7: rookie bands only sometimes provoke (was layer 1 only)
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
        // M4 fix: the VICTIM must receive the eshot tracer too (was excluded via
        // `except=p`, so the ship being shot at never saw the incoming fire — the
        // client renders eshot as a remote shot and the victim is the key viewer).
        broadcastEv({ k: 'eshot', x: e.x, z: e.z, dx: (p.x - e.x) / d, dz: (p.z - e.z) / d });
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
    // ships also respect the reef + sanctuaries (slide along, never through)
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
  // step along current heading; the reef band and sanctuaries are impassable —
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
  // M4 fix: include the victim in the mhit broadcast (was excluded via `except=p`,
  // so the monster that just bit the player never showed up on the player's own
  // event stream — only on nearby observers').
  broadcastEv({ k: 'mhit', x: e.x, z: e.z, kind: e.kind });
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
    let maxSp = (16 + weather.ws * 0.25) * speedMultOf(p.up); // M6: sails upgrade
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
    // M7 SAFE-TIP BARRIER (replaces the deprecated V.01 reef ring): water inside
    // ANOTHER faction's tip is impassable — your own tip and all open water are
    // free. Axis-separated slide so ships scrape along the tip boundary instead
    // of stopping dead. Presence exemption: a ship already inside a blocked tip
    // (only reachable via admin move) may still sail within it and leave.
    const zTip = zoneAt(nx, nz);
    const zCur = zoneAt(p.x, p.z);
    const tipWater = (tx, tz) => {
      const zz = zoneAt(tx, tz);
      if (!zz || zz.layer !== 0) return false;
      return zz.corner !== p.faction && !(zCur && zCur.layer === 0 && zz.corner === zCur.corner);
    };
    if (zTip && tipWater(nx, nz)) {
      const rx = p.x + (fx * p.sp + p.vx) * DT, rz = p.z + (fz * p.sp + p.vz) * DT;
      if (!tipWater(rx, p.z)) { nx = rx; nz = p.z; }
      else if (!tipWater(p.x, rz)) { nx = p.x; nz = rz; }
      else {
        nx = p.x; nz = p.z; p.sp *= 0.3;
        if (Date.now() - p.zoneMsgAt > 10000) {
          p.zoneMsgAt = Date.now();
          send(p, { t: 'ev', e: { k: 'zone', m: `Safe water — only the ${FACTIONS[zTip.corner].name} may enter. Turn back.` } });
        }
      }
    }
    p.x = nx; p.z = nz;
    // M6 crew: passive hull regen (+0.2 HP/s per crew level), capped at max HP
    const rg = regenPerSecOf(p.up);
    if (rg > 0 && p.hp < maxHpOf(p.up)) p.hp = Math.min(maxHpOf(p.up), p.hp + rg * DT);
    // docking: nearest island within r+150 (recomputed every tick)
    p.dk = -1;
    let bestD = 1e9;
    for (let i = 0; i < ISLANDS.length; i++) {
      const isl = ISLANDS[i];
      const d = Math.hypot(isl.x - p.x, isl.z - p.z);
      if (d < isl.r + 150 && d < bestD) { bestD = d; p.dk = i; }
    }
    // M6 price feed: send the docked island's prices on dock change, and
    // throttled (≥1 s) while stock changes from trades
    if (p.dk !== p.lastDk) {
      p.lastDk = p.dk;
      if (p.dk >= 0) sendPrices(p);
    } else if (p.pricesDirty && p.dk >= 0 && Date.now() - p.pricesAt >= 1000) {
      sendPrices(p);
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
  // 15Hz snapshots with 3x3 interest (800m) — M5: the spatial grid narrows
  // candidates to the local neighborhood; the exact < 800 tests below keep the
  // result set identical to the old brute-force loops (same fields, same flags).
  rebuildGrid();
  for (const p of players.values()) {
    const ents = [];
    for (const c of gridPlayers.queryRadius(p.x, p.z, 800)) {
      const q = c.obj;
      if (q.id === p.id) continue;
      if (Math.hypot(q.x - p.x, q.z - p.z) < 800) ents.push({ i: q.id, x: r1(q.x), z: r1(q.z), h: r2(q.h), sp: r1(q.sp), f: q.faction, lv: q.lv, hp: Math.round(q.hp), hm: 100, ty: 0, n: q.name });
    }
    // S4: include PvE from ALL players in interest range (deduped) — fixes invisible-PvE-you're-shooting desync
    const seenPve = new Set();
    for (const c of gridPve.queryRadius(p.x, p.z, 800)) {
      const e = c.obj;
      if (seenPve.has(e.id)) continue;
      seenPve.add(e.id);
      if (Math.hypot(e.x - p.x, e.z - p.z) < 800) ents.push({ i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction, lv: e.lv, hp: Math.round(e.hp), hm: e.hpMax, ty: e.modelTy, m: e.monster ? 1 : 0, b: e.boss ? 1 : 0, n: e.n });
    }
    // elites (micro-bosses): global, flagged with el:1 + en:name
    for (const c of gridElites.queryRadius(p.x, p.z, 800)) {
      const e = c.obj;
      if (Math.hypot(e.x - p.x, e.z - p.z) < 800) ents.push({ i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction, lv: e.lv, hp: Math.round(e.hp), hm: e.hpMax, ty: e.modelTy, m: e.monster ? 1 : 0, b: 0, el: 1, en: e.n });
    }
    send(p, { t: 'snap', s: ents, px: r1(p.x), pz: r1(p.z), h: r2(p.h), sp: r1(p.sp), hp: Math.round(p.hp), xp: p.xp, loot: p.loot, q: [p.qIdx, p.qProg], sk: p.skillCd, au: p.auto ? 1 : 0, ly: layerAt(p.x, p.z), co: p.coins, cg: Object.entries(p.cargo).filter(([, qty]) => qty > 0).map(([g, qty]) => [+g, qty]), dk: p.dk, up: p.up }); // M6: up = [hull,sails,cannons,hold,crew], always sent
  }
}, 1000 / 15);

// weather broadcast 1Hz
setInterval(() => { for (const p of players.values()) send(p, { t: 'weath', w: wPack() }); }, 1000);
// M6 supply/demand: stock drifts 1 step per good per 10 s back toward baseline
setInterval(driftStocks, STOCK.driftMs);
// persistence 5s
setInterval(() => { for (const p of players.values()) if (p.name) save(p); }, 5000);

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
function broadcastEv(e, except) {
  // M5: grid query narrows to the 900m neighborhood; the exact distance test
  // and the `except` skip match the old brute-force loop. A missing position
  // fell back to the viewer's own coords (`e.x ?? p.x` → distance 0 → everyone
  // passes), so keep that path explicit instead of querying the grid.
  const ex = e.x ?? null, ez = e.z ?? null;
  if (ex == null || ez == null) {
    for (const p of players.values()) {
      if (p === except) continue;
      if (Math.hypot(p.x - (ex ?? p.x), p.z - (ez ?? p.z)) < 900) send(p, { t: 'ev', e });
    }
    return;
  }
  for (const c of gridPlayers.queryRadius(ex, ez, 900)) {
    const p = c.obj;
    if (p === except) continue;
    if (Math.hypot(p.x - ex, p.z - ez) < 900) send(p, { t: 'ev', e });
  }
}

server.listen(PORT, () => {
  const src = process.env.ADMIN_TOKEN ? 'from ADMIN_TOKEN env' : 'RANDOMLY GENERATED — set the ADMIN_TOKEN env var to fix it';
  console.log(`[they-drown] server on http://localhost:${PORT}  (admin token: ${ADMIN_TOKEN} — ${src})`);
});