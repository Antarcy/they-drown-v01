// They Drown — shared world model (used by server AND client)
// ============================================================
// M7 MAP (docs/new-map.md): the world is a 100× triangle — SIDE = current
// side × MAP_SCALE — split into 15 corner-weight layers by zoneAt(). Every
// border, spawn and position derives from these constants. Distances scale;
// ships, islands, waves, ship speed, weapon range and view distance keep
// their current size in metres.
// ============================================================
export const MAP_SCALE = 100;
const CURRENT_R = 7800; // V.01 triangle circumradius (m)
export const SIDE = CURRENT_R * Math.sqrt(3) * MAP_SCALE; // ≈ 1,350,977 m
const R = SIDE / Math.sqrt(3); // = 780,000 m — center to corner

// Corner unit vectors in GAME axes (z− = north). The spec's CORNERS are the
// same triangle rotated onto the existing factions: 0 Crown (top), 1 Company
// (bottom-left), 2 Choir (bottom-right) — docs/new-map.md §3 "match them to
// the existing factions".
export const CORNERS = [
  [0, -1],
  [-Math.sqrt(3) / 2, 0.5],
  [Math.sqrt(3) / 2, 0.5],
];

export const MAP = {
  R,                  // triangle circumradius (m) — 100× the V.01 map
  CHUNK: 256,         // streaming chunk size (m)
  ISLAND_R: 150,      // starter island radius (m — unchanged by the scale)
  SAFE_R: 900,        // (legacy V.01 sanctuary radius — superseded by layer-0 tips)
  BEGINNER_LV: 10,    // (legacy) level gate removed — the safe-zone line is the gate
};

// The one zone function — client AND server (docs/new-map.md §3). Barycentric
// corner weights: 1 at a corner, 0 on the opposite side. The largest weight
// gives the layer. Returns null outside the world.
export function zoneAt(x, z) {
  const w = CORNERS.map(([cx, cz]) => (1 + 2 * (x * cx + z * cz) / R) / 3);
  if (w.some((v) => v < 0)) return null; // outside the world

  const max = Math.max(...w);
  const corner = w.indexOf(max);

  if (max >= 20 / 24) return { layer: 0, corner };
  if (max > 0.5) {
    const layer = Math.min(8, Math.max(1, 20 - Math.floor(max * 24)));
    return { layer, corner };
  }
  const layer = Math.min(14, Math.max(9, 26 - Math.floor(max * 36)));
  return { layer, corner: null }; // center
}

// Point on the corner→center line at corner weight w: p = corner·R·s with
// s = (3w − 1)/2. Spawns and elite pins both derive from this.
export function pointAtWeight(corner, w) {
  const s = (3 * w - 1) / 2;
  const [cx, cz] = CORNERS[corner];
  return { x: cx * R * s, z: cz * R * s };
}

// Each faction spawns in its own tip, on the corner→center line, at corner
// weight 0.94 (docs/new-map.md §4).
export const SPAWN_WEIGHT = 0.94;
export function spawnPoint(corner) { return pointAtWeight(corner, SPAWN_WEIGHT); }

// ============================================================
// TRADE ECONOMY — goods catalog + cargo. Every island stocks the tiers of
// its depth zone and shallower; the deeper the water, the better the wares.
// 1 unit = 1 box = 1 ton of hold space. Starter sloop hold = 20 boxes.
// ============================================================
export const GOODS = [
  // tier 1 — Shallows staples
  { id: 0, name: 'Oak Timber',   tier: 1, base: 12 },
  { id: 1, name: 'Hemp Cloth',   tier: 1, base: 16 },
  { id: 2, name: 'Salt Fish',    tier: 1, base: 10 },
  { id: 3, name: 'Iron Ingot',   tier: 1, base: 22 },
  // tier 2 — Patrol Waters
  { id: 4, name: 'Spices',       tier: 2, base: 48 },
  { id: 5, name: 'Dark Rum',     tier: 2, base: 55 },
  { id: 6, name: 'Fine Canvas',  tier: 2, base: 42 },
  { id: 7, name: 'Silver Ore',   tier: 2, base: 66 },
  // tier 3 — Deep Waters
  { id: 8, name: 'Silk Bolts',   tier: 3, base: 130 },
  { id: 9, name: 'Exotic Dyes',  tier: 3, base: 150 },
  { id: 10, name: 'Cut Gems',    tier: 3, base: 190 },
  { id: 11, name: 'Whale Oil',   tier: 3, base: 110 },
  // tier 4 — The Abyss
  { id: 12, name: 'Black Pearls',    tier: 4, base: 420 },
  { id: 13, name: 'Ancient Relics',  tier: 4, base: 520 },
  { id: 14, name: 'Kraken Ink',      tier: 4, base: 480 },
  { id: 15, name: 'Star Metal',      tier: 4, base: 600 },
];
export const CARGO_CAP = 20; // starter sloop hold: 20 boxes (20 t)

// Buy price at an island (base × the island's own price modifier)
export function buyPrice(g, island) { return Math.round(GOODS[g].base * (island.priceMod || 1)); }
// Sell price in a depth zone — deeper water pays more for goods, especially
// low-tier staples that are scarce down there (the trade loop). M7: `zone` is
// a 0-14 layer; normalize onto the old 0-3 depth scale so the curve shape
// (and its maximum bonus) is unchanged.
export function sellPrice(g, zone) {
  const t = GOODS[g].tier;
  const z = (Math.max(0, zone) * 3) / 14;
  return Math.round(GOODS[g].base * (1 + 0.6 * Math.max(0, z - (t - 1))));
}

// Rounded-triangle vertices: top = Crown, bottom-left = Company, bottom-right = Choir
export const VERTS = CORNERS.map(([cx, cz]) => ({ x: cx * R, z: cz * R }));

export const FACTIONS = [
  { id: 0, key: 'crown',   name: "The Crown's Wake",  glyph: '▲', home: 0, hull: 0x1f4e9c, sail: 0xe8ecf2, accent: 0xc9a227, css: '#1F4E9C', sea: 'Mercy Shallows' },
  { id: 1, key: 'company', name: 'The Drowned Company', glyph: '✕', home: 1, hull: 0x5c1a1a, sail: 0x2b2b2b, accent: 0xd9480f, css: '#5C1A1A', sea: "Scoundrel's Cut" },
  { id: 2, key: 'choir',   name: 'The Abyssal Choir', glyph: '~', home: 2, hull: 0x12181c, sail: 0x7fa89b, accent: 0x9b5de5, css: '#12181C', sea: "Choir's Cradle" },
];

// Starter islands: pushed 420 m inward from each vertex in V.01 — the same
// relative place on the ×MAP_SCALE map (42 km inward now).
export const ISLANDS = VERTS.map((v, i) => {
  const d = Math.hypot(v.x, v.z);
  const k = (d - 420 * MAP_SCALE) / d;
  return { x: v.x * k, z: v.z * k, r: MAP.ISLAND_R, faction: i, name: ['Crownhold', 'Company Cove', "Choir's Cradle"][i] };
});

// Point sitting exactly at triDist d: on the edge of the similar triangle
// offset inward by d (inradius R/2 − d, same orientation), at fraction f along
// edge e. Guarantees the port lands in the intended depth band.
function portAt(d, e, f) {
  const k = (R / 2 - d) / (R / 2);
  const a = { x: VERTS[e].x * k, z: VERTS[e].z * k };
  const b = { x: VERTS[(e + 1) % 3].x * k, z: VERTS[(e + 1) % 3].z * k };
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
}

// Trade ports — two per depth band (zone assigned from layerAt at the bottom
// of this file). Deeper ports stock better wares. Distances ×MAP_SCALE.
const PORT_DEFS = [
  [50000,  0, 0.50, "Gull's Rest"],
  [50000,  1, 0.35, 'Driftwood Key'],
  [145000, 0, 0.30, 'Corsair Anchorage'],
  [145000, 1, 0.60, 'Saltpenny Cove'],
  [145000, 2, 0.45, "Widow's Watch"],
  [245000, 0, 0.60, 'The Silent Market'],
  [245000, 1, 0.25, "Serpent's Bazaar"],
  [245000, 2, 0.70, 'Drowned Exchange'],
  [330000, 0, 0.40, 'Abyssal Court'],
  [330000, 2, 0.55, 'The Last Harbor'],
];
for (const [d, e, f, name] of PORT_DEFS) {
  const p = portAt(d, e, f);
  ISLANDS.push({ x: p.x, z: p.z, r: 110, faction: -1, name });
}

// Deterministic scattered rocks (for foam rings + cover). Placeholder until
// the M7 chunked generator lands (docs/new-map.md §7) — it scales with R.
export function rocks() {
  const out = [];
  let s = 1234567;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 320; i++) {
    const a = rnd() * Math.PI * 2, r = 300 + rnd() * (MAP.R - 500);
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.8;
    if (!inTriangle(x, z, 140)) continue;
    if (ISLANDS.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 220)) continue;
    if (inSanctuary(x, z)) continue; // keep the safe tips clear
    out.push({ x, z, r: 8 + rnd() * 22 });
  }
  return out;
}

// Signed distance to triangle border (positive inside)
export function triDist(x, z) {
  let m = 1e9;
  for (let i = 0; i < 3; i++) {
    const a = VERTS[i], b = VERTS[(i + 1) % 3];
    const ex = b.x - a.x, ez = b.z - a.z;
    const len = Math.hypot(ex, ez);
    let nx = ez / len, nz = -ex / len;
    // orient normal toward centroid (0,0)
    if ((0 - a.x) * nx + (0 - a.z) * nz < 0) { nx = -nx; nz = -nz; }
    m = Math.min(m, (x - a.x) * nx + (z - a.z) * nz);
  }
  return m;
}

export function inTriangle(x, z, margin = 0) {
  return triDist(x, z) > margin;
}

export function distToHome(f, x, z) {
  const p = ISLANDS[f];
  return Math.hypot(p.x - x, p.z - z);
}

export function chunkKey(x, z) {
  return Math.floor(x / MAP.CHUNK) + ',' + Math.floor(z / MAP.CHUNK);
}

// ============================================================
// XP CURVE (M6, SPEC §6.4): xpToNext(lv) = XP needed to go from lv to lv+1.
// xpForLevel(lv) = cumulative XP to REACH level lv = sum of xpToNext(1..lv-1).
// (The client XP bar uses xpForLevel(myLv) / xpForLevel(myLv+1) — keep both.)
// Level cap is 50 (enforced server-side in gainXp).
// ============================================================
export function xpToNext(lv) { return Math.round(100 * Math.pow(lv, 2.2)); }
export function xpForLevel(lv) {
  let s = 0;
  for (let i = 1; i < lv; i++) s += xpToNext(i);
  return s;
}

// ============================================================
// SHIP YARD (M6, SPEC §6.4): 5 upgrade tracks, each level 0-5.
// upgradeCost(L) = gold to go from level L to L+1 (150, 285, 542, 1029, 1955).
// Effects (applied server-side, see server/progression.js):
//   hull → max HP 100+15/lv · sails → speed ×(1+0.05·lv) · cannons → dmg ×(1+0.08·lv)
//   hold → cargo cap 20+5/lv · crew → repair heal ×(1+0.25·lv), +0.2 HP/s regen per lv
// ============================================================
export const UPGRADES = [
  { id: 'hull',    name: 'Hull',    icon: '🛡️', desc: 'Reinforced planking — +15 max hull HP per level.',        max: 5 },
  { id: 'sails',   name: 'Sails',   icon: '⛵', desc: 'Better canvas and rigging — +5% sailing speed per level.', max: 5 },
  { id: 'cannons', name: 'Cannons', icon: '💥', desc: 'Heavier shot and tuned carriages — +8% cannon damage per level.', max: 5 },
  { id: 'hold',    name: 'Hold',    icon: '📦', desc: 'Expanded cargo hold — +5 boxes of capacity per level.',    max: 5 },
  { id: 'crew',    name: 'Crew',    icon: '🧭', desc: 'Seasoned hands — +25% repair and +0.2 HP/s regen per level.', max: 5 },
];
export function upgradeCost(L) { return Math.round(150 * Math.pow(1.9, L)); }

// Broadside cannons: fire only from the sides, in a cone around the beam
// normal. cone = half-angle (deg) from the side normal; range in meters.
export const CANNONS = [
  { id: 'falconet',  name: 'Falconet',  cone: 10, range: 300, dmg: 5,  reload: 1800, recoil: 0.15 },
  { id: 'long',      name: 'Long Gun',  cone: 18, range: 240, dmg: 8,  reload: 3000, recoil: 0.24 }, // default — 3s reload
  { id: 'carronade', name: 'Carronade', cone: 32, range: 160, dmg: 14, reload: 4000, recoil:0.40 },
];
export const DEFAULT_CANNON = 1; // Long Gun — the auto-attack / default shot

// Number of cannons a ship owns at a given level (drives broadside volley + recoil swing)
export function cannonCount(lv) { return Math.min(4, 1 + Math.floor(lv / 5)); }

// ============================================================
// LAYERS (M7, docs/new-map.md §3/§5) — 15 corner-weight zones: the safe tip
// (0), 8 parallel bands in each corner (1-8), 6 zones in the central
// upside-down triangle (9-14). Difficulty and reward rise with every layer;
// pveLv spreads the old level bands evenly over the new ladder:
// recommendedLevel = round(1 + (MAX_LEVEL−1)·layer/14).
// ============================================================
export const MAX_LEVEL = 50;
export function recommendedLevel(layer) { return Math.round(1 + ((MAX_LEVEL - 1) * layer) / 14); }

const LAYER_DEFS = [
  ['The Shallows',    '#3fb950', "Safe corner water — your faction's home tip; enemies are barred at the line"],
  ['Patrol Waters',   '#4fc3f7', 'Patrol sloops and sharks cruise these lanes'],
  ['Merchant Run',    '#48c9b0', 'Merchant convoys and their escorts work these runs'],
  ['Trade Winds',     '#5b8fd6', 'Steady winds, busier lanes — and sharper teeth'],
  ['Corsair Reach',   '#7a6fd0', 'Corsair squadrons hunt anything that strays off a patrol'],
  ['Storm Belt',      '#9b5de5', 'Squall lines year-round; only hardened crews sail here'],
  ['Broken Reefs',    '#b24fb0', 'Shattered stone — and worse company'],
  ['The Frontier',    '#c94f7c', 'The last water with any law in it'],
  ['Last Harbor',     '#d9480f', 'The final friendly face before the middle'],
  ['Contested Sea',   '#c23b22', 'No flag claims this water — everyone sails it'],
  ['Wreck Fields',    '#a12b1f', "Floating graves of a hundred failed runs"],
  ['Ghost Waters',    '#7d1f1a', 'Fog rolls in uninvited; echoes answer back'],
  ['The Black Fog',   '#57161a', 'Light dies early here. So do crews.'],
  ['The Abyss',       '#3a1020', "The Kraken's lair — the heart of the map"],
  ['The Drowned Eye', '#12060e', 'The center. Nothing sails out.'],
];
export const LAYERS = LAYER_DEFS.map(([name, color, desc], id) => {
  const rec = recommendedLevel(id);
  return {
    id, key: name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
    name, safe: id === 0, color, desc,
    pveLv: [rec, Math.min(MAX_LEVEL, rec + 3)],
    loot: Math.round((1 + 0.25 * id) * 100) / 100,
  };
});

// Which layer a position is in (0 = safe tip … 14 = The Drowned Eye); -1 outside.
export function layerAt(x, z) { const z0 = zoneAt(x, z); return z0 ? z0.layer : -1; }

// Safe = a layer-0 tip (docs/new-map.md §4). A faction may enter its OWN tip;
// enemy factions are blocked at the line — the server enforces safeZoneBlock.
export function inSafeZone(x, z) { const z0 = zoneAt(x, z); return !!z0 && z0.layer === 0; }
export function inSanctuary(x, z) { return inSafeZone(x, z); } // legacy name (AI hold / NPC spawn exclusion)
export function isSafe(x, z) { return inSafeZone(x, z); }
// True if (x,z) is a layer-0 tip owned by a DIFFERENT faction → impassable.
export function safeZoneBlock(x, z, faction) {
  const z0 = zoneAt(x, z);
  return !!z0 && z0.layer === 0 && z0.corner !== faction;
}

// ============================================================
// DEPRECATED (V.01 legacy) — the old sanctuary reef rings. The M7 map has no
// blocking reefs: borders are reef-STYLE visuals on zoneAt lines near the
// player (docs/new-map.md §6), and the only enforced line is the safe-zone
// tip (safeZoneBlock above). Kept exported only so the V.01 chart code in
// map.js keeps importing until the M7 chart redraw lands. Do not use.
// ============================================================
export const REEF = { r: 1000, half: 70, gapHalf: 0.14 }; // ring radius / half-width / gap half-angle

// The two opening angles of a faction's reef ring: one toward the map centre,
// one along the coast. Deterministic — same for every client and the server.
export function reefOpenings(f) {
  const p = ISLANDS[f];
  const a0 = Math.atan2(-p.z, -p.x); // toward the centroid
  return [a0, a0 + Math.PI / 2];
}

function angDist(a, b) { let d = Math.abs(a - b); return d > Math.PI ? 2 * Math.PI - d : d; }

// True if (x,z) sits inside one of the reef openings (passable water)
export function reefGap(x, z) {
  for (let f = 0; f < 3; f++) {
    const p = ISLANDS[f];
    const d = Math.hypot(x - p.x, z - p.z);
    if (Math.abs(d - REEF.r) > REEF.half + 40) continue;
    const a = Math.atan2(z - p.z, x - p.x);
    for (const g of reefOpenings(f)) if (angDist(a, g) < REEF.gapHalf) return true;
  }
  return false;
}

// True if (x,z) is inside the reef band and NOT in an opening → impassable
export function reefBlock(x, z) {
  for (let f = 0; f < 3; f++) {
    const p = ISLANDS[f];
    const d = Math.hypot(x - p.x, z - p.z);
    if (d > REEF.r - REEF.half && d < REEF.r + REEF.half && !reefGap(x, z)) return true;
  }
  return false;
}

// Deterministic coral rocks forming the reef rings (client streams + renders
// them; the collision above is the band test, the rocks are the visual).
export function reefRocks() {
  const out = [];
  let s = 987654321;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let f = 0; f < 3; f++) {
    const p = ISLANDS[f];
    const gaps = reefOpenings(f);
    const n = 72;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.04;
      let skip = false;
      for (const g of gaps) if (angDist(a, g) < REEF.gapHalf + 0.035) skip = true;
      if (skip) continue;
      const rr = REEF.r + (rnd() - 0.5) * REEF.half;
      out.push({ x: p.x + Math.cos(a) * rr, z: p.z + Math.sin(a) * rr, r: 10 + rnd() * 20, reef: 1 });
    }
  }
  return out;
}

// ============================================================
// MAIN QUEST LINE — built around the depth layers. Sequential; the server
// tracks { qIdx, qProgress } per player. Rewards unlock skills / gold.
// M7: reach-layer targets remapped onto the 15-layer ladder in the same
// order (docs/new-map.md §5).
// ============================================================
export const QUESTS = [
  { id: 0, key: 'first_tides',  title: 'First Tides',     desc: 'Sail beyond the Shallows into the Patrol Waters.',            type: 'reachLayer', layer: 1,                    reward: { gold: 50 } },
  { id: 1, key: 'pirate_bounty',title: 'Pirate Bounty',   desc: 'Sink 5 enemy ships in the deeper waters.',                    type: 'kill',       count: 5,                    reward: { gold: 100, unlockSkill: 2 } },
  { id: 2, key: 'into_the_deep',title: 'Into the Deep',   desc: 'Push on and reach the Storm Belt.',                          type: 'reachLayer', layer: 5,                    reward: { gold: 200 } },
  { id: 3, key: 'serpent_hunt', title: 'Serpent Hunt',    desc: 'Slay a sea serpent prowling the deeper waters.',              type: 'killKind',   kind: 'serpent', count: 1,    reward: { gold: 300, unlockSkill: 3 } },
  { id: 4, key: 'heart_abyss',  title: 'Heart of the Abyss', desc: 'Reach the Abyss and slay the Kraken at its heart.',        type: 'killKind',   kind: 'kraken',  count: 1,    reward: { gold: 1000, unlockSkill: 5, title: 'Kraken Slayer' } },
];

// ============================================================
// SKILLS — bottom toolbar, keys 1-5. Slot 1 = auto-attack (default cannon).
// cd in ms (server-authoritative). unlock: 0 = always, number = level, 'q2'/'q3'/'q5' = quest reward.
// ============================================================
export const SKILLS = [
  { id: 1, key: 'auto',      name: 'Auto-Attack', icon: '⚔', desc: 'Automatically fire your cannon at enemies in range.',        cd: 0,     unlock: 0 },
  { id: 2, key: 'broadside', name: 'Broadside',   icon: '💥', desc: 'Fire every cannon you own in one volley.',                   cd: 15000, unlock: 'q2' },
  { id: 3, key: 'repair',    name: 'Repair',      icon: '🔧', desc: 'Patch 30% of your hull back together.',                      cd: 25000, unlock: 'q3' },
  { id: 4, key: 'fillsail',  name: 'Full Sail',   icon: '⛵', desc: 'Catch a gust — +40% speed for 6 seconds.',                   cd: 20000, unlock: 8 },
  { id: 5, key: 'deep',      name: 'The Deep Calls', icon: '🐙', desc: 'Call the Kraken\'s own power — tentacles slam every enemy around you.', cd: 30000, unlock: 'q5' },
];

// Points of sail — polar table ported from tides-of-fortune (angle off the
// wind mapped to cosT = dot(heading, windToward); -1 = dead upwind, +1 = dead
// downwind). Head-to-wind keeps an arcade floor of 0.35; peak is the broad
// reach; dead downwind settles at 0.8 (the downwind PUSH channel in the sim
// adds the extra carry, so running is still the fastest travel).
export const SAIL_POLAR = [
  [-1.00, 0.35], [-0.87, 0.42], [-0.79, 0.55], [-0.71, 0.68], [-0.57, 0.78],
  [-0.34, 0.88], [0.00, 0.95], [0.34, 1.00], [0.57, 1.00], [0.77, 0.97],
  [0.91, 0.90], [0.98, 0.82], [1.00, 0.80],
];
// Smoothstep-interpolated sail efficiency for a given cosT.
export function effFromCos(cosT) {
  const T = SAIL_POLAR;
  if (cosT <= T[0][0]) return T[0][1];
  if (cosT >= T[T.length - 1][0]) return T[T.length - 1][1];
  for (let i = 1; i < T.length; i++) {
    if (cosT <= T[i][0]) {
      const [c0, e0] = T[i - 1], [c1, e1] = T[i];
      const t = (cosT - c0) / (c1 - c0);
      const s = t * t * (3 - 2 * t); // smoothstep — no kinks between points
      return e0 + (e1 - e0) * s;
    }
  }
  return T[T.length - 1][1];
}

// ============================================================
// Attach economy data to every island (needs LAYERS, so this runs last):
// zone = the layer the island sits in; goods = tiers spread over the 15
// layers in the old order (0-3 → tier 1, 4-7 → 2, 8-11 → 3, 12-14 → 4);
// priceMod = the island's own buy-price modifier (0.85 – 1.25), deterministic.
// ============================================================
ISLANDS.forEach((p, i) => {
  p.zone = Math.max(0, layerAt(p.x, p.z));
  p.priceMod = 0.85 + ((i * 37) % 41) / 100;
  const maxTier = p.zone < 4 ? 1 : p.zone < 8 ? 2 : p.zone < 12 ? 3 : 4;
  p.goods = GOODS.filter((g) => g.tier <= maxTier).map((g) => g.id);
});