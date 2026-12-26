// They Drown — shared world model (used by server AND client)
// M7 (docs/new-map.md): the world is scaled ×MAP_SCALE. The triangle side is
// SIDE = 7800·√3·100 ≈ 1,351,000 m and the circumradius R = 780,000 m. Layers
// are corner-weight zones (zoneAt), not depth bands.
export const MAP_SCALE = 100;
export const SIDE = 7800 * Math.sqrt(3) * MAP_SCALE; // triangle side (m)
export const MAP = {
  R: SIDE / Math.sqrt(3),  // triangle circumradius (m) = 780,000
  SIDE,
  CHUNK: 256,              // streaming chunk size (m)
  ISLAND_R: 150,           // starter island radius
  SAFE_R: 900,             // (legacy) sanctuary radius — superseded by the safe tips
  BEGINNER_LV: 10,         // (legacy) level gate removed — the safe tips are the gate
};

// ============================================================
// M7 ZONES — the triangle is divided by CORNER WEIGHT, not depth bands.
// Each point gets a weight per corner; the largest weight decides which
// corner's "tip" you are in and how deep into it. CORNERS use the game's
// axes (z− = north), matching VERTS order: 0 Crown (north), 1 Company (SW),
// 2 Choir (SE). "If the axes differ, rotate the input, not the rules."
// ============================================================
export const CORNERS = [
  [0, -1],
  [-Math.sqrt(3) / 2, 0.5],
  [Math.sqrt(3) / 2, 0.5],
];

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
// low-tier staples that are scarce down there (the trade loop).
export function sellPrice(g, zone) {
  const t = GOODS[g].tier;
  return Math.round(GOODS[g].base * (1 + 0.6 * Math.max(0, zone - (t - 1))));
}

// Rounded-triangle vertices: top = Crown, bottom-left = Company, bottom-right = Choir.
// Derived from CORNERS·R so the chart (map.js) and the zone math can never disagree.
export const VERTS = CORNERS.map(([cx, cz]) => ({ x: cx * MAP.R, z: cz * MAP.R }));

export const FACTIONS = [
  { id: 0, key: 'crown',   name: "The Crown's Wake",  glyph: '▲', home: 0, hull: 0x1f4e9c, sail: 0xe8ecf2, accent: 0xc9a227, css: '#1F4E9C', sea: 'Mercy Shallows' },
  { id: 1, key: 'company', name: 'The Drowned Company', glyph: '✕', home: 1, hull: 0x5c1a1a, sail: 0x2b2b2b, accent: 0xd9480f, css: '#5C1A1A', sea: "Scoundrel's Cut" },
  { id: 2, key: 'choir',   name: 'The Abyssal Choir', glyph: '~', home: 2, hull: 0x12181c, sail: 0x7fa89b, accent: 0x9b5de5, css: '#12181C', sea: "Choir's Cradle" },
];

// Starter islands: pushed 420m inward from each vertex (×MAP_SCALE at M7 scale),
// so they sit at corner weight ≈0.96 — inside their faction's safe tip.
export const ISLANDS = VERTS.map((v, i) => {
  const d = Math.hypot(v.x, v.z);
  const k = (d - 420 * MAP_SCALE) / d;
  return { x: v.x * k, z: v.z * k, r: MAP.ISLAND_R, faction: i, name: ['Crownhold', 'Company Cove', "Choir's Cradle"][i] };
});

// Point sitting exactly at triDist d: on the edge of the similar triangle
// offset inward by d (inradius R/2−d, same orientation), at fraction f along
// edge e. Guarantees the port lands in the intended zone.
function portAt(d, e, f) {
  const inr = MAP.R / 2;
  const k = (inr - d) / inr;
  const a = { x: VERTS[e].x * k, z: VERTS[e].z * k };
  const b = { x: VERTS[(e + 1) % 3].x * k, z: VERTS[(e + 1) % 3].z * k };
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
}

// Trade ports — two per depth band (zone assigned from layerAt at the bottom
// of this file). Deeper ports stock better wares. d values are the old-scale
// triDist; ×MAP_SCALE places them on the M7 triangle.
const PORT_DEFS = [
  [500,  0, 0.50, "Gull's Rest"],
  [500,  1, 0.35, 'Driftwood Key'],
  [1450, 0, 0.30, 'Corsair Anchorage'],
  [1450, 1, 0.60, 'Saltpenny Cove'],
  [1450, 2, 0.45, "Widow's Watch"],
  [2450, 0, 0.60, 'The Silent Market'],
  [2450, 1, 0.25, "Serpent's Bazaar"],
  [2450, 2, 0.70, 'Drowned Exchange'],
  [3300, 0, 0.40, 'Abyssal Court'],
  [3300, 2, 0.55, 'The Last Harbor'],
];
for (const [d, e, f, name] of PORT_DEFS) {
  const p = portAt(d * MAP_SCALE, e, f);
  ISLANDS.push({ x: p.x, z: p.z, r: 110, faction: -1, name });
}

// Deterministic scattered rocks (for foam rings + cover). The count scales with
// MAP_SCALE so the much larger M7 waters stay dotted with rocks; positions are
// drawn from the (now ×100) triangle.
export function rocks() {
  const out = [];
  let s = 1234567;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 320 * MAP_SCALE; i++) {
    const a = rnd() * Math.PI * 2, r = 300 + rnd() * (MAP.R - 500);
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.8;
    if (!inTriangle(x, z, 140)) continue;
    if (ISLANDS.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 220)) continue;
    if (inSanctuary(x, z)) continue; // keep the safe-tip water clear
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

// XP curve: level n needs n*100 xp total per level
export function xpForLevel(lv) { return lv * lv * 100; }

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
// M7 ZONES — 15 corner-weight layers (docs/new-map.md).
//   layer 0     = the three safe tips (one per faction corner; server-enforced
//                 no-PvP / no-spawn water, side = 1/6 of the map side)
//   layers 1–8  = the parallel bands radiating from each tip toward the middle
//   layers 9–14 = the nested central triangle (the deep heart)
// pveLv = recommended player-level band; loot = sell-price multiplier.
// Names/colors/descs mirror the chart map (client map.js) exactly.
// ============================================================
const LAYER_DEFS = [
  ['The Shallows',   '#3fb950', 'Safe water at each faction tip — no PvP, light harbor trade.', true],
  ['Patrol Waters',  '#2f81f7', 'Faction patrols keep the lanes open, but corsairs probe the edges.', false],
  ['Merchant Run',   '#39c5cf', 'Busy convoy routes — decent goods and steady risk.', false],
  ['Trade Winds',    '#d29922', 'Windy lanes where prices move fast and sharks orbit.', false],
  ['Corsair Reach',  '#db6d28', 'Pirate waters. Convoy runs pay better than hauling coal.', false],
  ['Storm Belt',     '#e3b341', 'Rolling storms and broken formations. Heavy weather, heavier loot.', false],
  ['Broken Reefs',   '#f0883e', 'Shoals everywhere; only seasoned captains thread the gaps.', false],
  ['The Frontier',   '#da3633', 'Beyond the last safe harbor. Rumors of wrecks carry rare cargo.', false],
  ['Last Harbor',    '#f778ba', 'The final outrider stations before the black water. Last chances to resupply.', false],
  ['Contested Sea',  '#bc4c99', 'No flag claims this water. Everyone sails it armed.', false],
  ['Wreck Fields',   '#ff9ced', 'A graveyard of grand ships. Salvage is rich and the dead are not done.', false],
  ['Ghost Waters',   '#d31245', 'Fog rolls without wind. Instruments lie here; so do captains.', false],
  ['The Black Fog',  '#6e40c9', 'The fog eats light and sound. Only the desperate come this deep.', false],
  ['The Abyss',      '#8b949e', 'The water goes still and black. Charts stop being updated here.', false],
  ['The Drowned Eye','#f85149', 'The center of everything. The map ends in sound only.', false],
];
export const MAX_LEVEL = 50;
const recLevel = (L) => Math.max(1, Math.min(MAX_LEVEL, Math.round(1 + (MAX_LEVEL - 1) * L / 14)));
export const LAYERS = LAYER_DEFS.map((d, i) => {
  const r = recLevel(i);
  return {
    id: i, key: d[0].toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
    name: d[0], color: d[1], desc: d[2], safe: d[3],
    pveLv: [r, Math.min(MAX_LEVEL, r + 3)], loot: Math.round((1 + 0.25 * i) * 100) / 100,
  };
});

// The one zone function (docs/new-map.md §3). Corner weights decide the layer:
//   w_c(p) = (1 + 2·(p·c)/R) / 3   for each corner c
//   max ≥ 20/24       → layer 0 (safe tip of that corner)
//   0.5 < max < 20/24 → layers 1–8 (corner bands)
//   max ≤ 0.5         → layers 9–14 (nested center)
// Returns { layer, corner } or null when outside the triangle.
export function zoneAt(x, z) {
  const w = CORNERS.map(([cx, cz]) => (1 + 2 * (x * cx + z * cz) / MAP.R) / 3);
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

// Which layer a position is in (0 = safe tip … 14 = the Drowned Eye).
// Outside the triangle → 0 (legacy behavior; the server blocks leaving anyway).
export function layerAt(x, z) {
  const zn = zoneAt(x, z);
  return zn ? zn.layer : 0;
}

// Point on the corner→center line at corner weight w: p = corner·R·(3w−1)/2.
export function pointAtWeight(corner, w) {
  const s = (3 * w - 1) / 2;
  return { x: CORNERS[corner][0] * MAP.R * s, z: CORNERS[corner][1] * MAP.R * s };
}

// Safe = inside any layer-0 tip (no spawns, no PvP hunting).
export function inSanctuary(x, z) {
  const zn = zoneAt(x, z);
  return !!zn && zn.layer === 0;
}
export function isSafe(x, z) { return inSanctuary(x, z); }

// True if (x,z) is inside a safe tip owned by a DIFFERENT faction → impassable
// for a player of `faction`. Your own tip and all open water are passable.
export function safeZoneBlock(x, z, faction) {
  const zn = zoneAt(x, z);
  if (!zn || zn.layer !== 0) return false;
  return zn.corner !== faction;
}

// (M7: the reef rings are gone — the safe tips are now the only gate, enforced
// server-side via safeZoneBlock. See zoneAt above.)

// ============================================================
// MAIN QUEST LINE — built around the depth layers. Sequential; the server
// tracks { qIdx, qProgress } per player. Rewards unlock skills / gold.
// ============================================================
export const QUESTS = [
  { id: 0, key: 'first_tides',  title: 'First Tides',     desc: 'Sail beyond the Shallows into the Patrol Waters.',            type: 'reachLayer', layer: 1,                    reward: { gold: 50 } },
  { id: 1, key: 'pirate_bounty',title: 'Pirate Bounty',   desc: 'Sink 5 enemy ships in the deeper waters.',                    type: 'kill',       count: 5,                    reward: { gold: 100, unlockSkill: 2 } },
  { id: 2, key: 'into_the_deep',title: 'Into the Deep',   desc: 'Push on and reach the Deep Waters.',                         type: 'reachLayer', layer: 2,                    reward: { gold: 200 } },
  { id: 3, key: 'serpent_hunt', title: 'Serpent Hunt',    desc: 'Slay a sea serpent prowling the Deep Waters.',                type: 'killKind',   kind: 'serpent', count: 1,    reward: { gold: 300, unlockSkill: 3 } },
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
  { id: 5, key: 'deep',      name: 'The Deep Calls', icon: '🐙', desc: '??? — a power earned only from the Kraken.',              cd: 0,     unlock: 'q5' },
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
// zone = the depth band the island sits in; goods = every tier up to
// zone+1 (deeper ports stock better wares); priceMod = the island's own
// buy-price modifier (0.85 – 1.25), deterministic per island.
// ============================================================
ISLANDS.forEach((p, i) => {
  p.zone = layerAt(p.x, p.z);
  p.priceMod = 0.85 + ((i * 37) % 41) / 100;
  const maxTier = Math.min(4, p.zone + 1);
  p.goods = GOODS.filter((g) => g.tier <= maxTier).map((g) => g.id);
});