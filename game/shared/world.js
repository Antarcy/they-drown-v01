// They Drown — shared world model (used by server AND client)
export const MAP = {
  R: 7800,                 // triangle circumradius (m) — big map for 3000+ players (~160 km²)
  CHUNK: 256,              // streaming chunk size (m)
  ISLAND_R: 150,           // starter island radius
  SAFE_R: 520,             // beginner-sea (safe zone) radius around each island
  BEGINNER_LV: 10,         // stuck in beginner sea until this level
};

// Rounded-triangle vertices: top = Crown, bottom-left = Company, bottom-right = Choir
export const VERTS = [
  { x: 0, z: -MAP.R },
  { x: -MAP.R * 0.8660254, z: MAP.R * 0.5 },
  { x: MAP.R * 0.8660254, z: MAP.R * 0.5 },
];

export const FACTIONS = [
  { id: 0, key: 'crown',   name: "The Crown's Wake",  glyph: '▲', home: 0, hull: 0x1f4e9c, sail: 0xe8ecf2, accent: 0xc9a227, css: '#1F4E9C', sea: 'Mercy Shallows' },
  { id: 1, key: 'company', name: 'The Drowned Company', glyph: '✕', home: 1, hull: 0x5c1a1a, sail: 0x2b2b2b, accent: 0xd9480f, css: '#5C1A1A', sea: "Scoundrel's Cut" },
  { id: 2, key: 'choir',   name: 'The Abyssal Choir', glyph: '~', home: 2, hull: 0x12181c, sail: 0x7fa89b, accent: 0x9b5de5, css: '#12181C', sea: "Choir's Cradle" },
];

// Starter islands: pushed 420m inward from each vertex
export const ISLANDS = VERTS.map((v, i) => {
  const d = Math.hypot(v.x, v.z);
  const k = (d - 420) / d;
  return { x: v.x * k, z: v.z * k, r: MAP.ISLAND_R, faction: i };
});

// Deterministic scattered rocks (for foam rings + cover)
export function rocks() {
  const out = [];
  let s = 1234567;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 320; i++) {
    const a = rnd() * Math.PI * 2, r = 300 + rnd() * (MAP.R - 500);
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.8;
    if (!inTriangle(x, z, 140)) continue;
    if (ISLANDS.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 220)) continue;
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