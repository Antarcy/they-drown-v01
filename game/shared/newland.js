// They Drown — NEWLAND: ONE island + ONE reef cluster added to open water.
// ---------------------------------------------------------------------------
// Pure data + pure functions. NO Babylon, NO DOM, NO Node APIs — importable by
// both the authoritative server (ship collision) and the Babylon client
// (visuals). Fully deterministic: the fixed seed below produces the identical
// island + reef on every load, on every machine.
//
// IMPORTANT: this is deliberately NOT registered in shared/world.js ISLANDS.
// That registry feeds the water shader + docking rules; NEWLAND is purely
// additive content with its own collision volumes (see blockedAt below).
//
// Placement (verified with the zone math in tools/test-newland.js):
//   * A few km from home island 0 (Crownhold) at (0,-738000).
//   * Inside the rounded-triangle map (triDist ≈ 20 km of clearance).
//   * ~160 km from the nearest scattered rock (rocks() keeps safe-tip water clear).
//   * Sits inside the Crown safe tip (zone layer 0, corner 0) — the only water
//     within "a few km" of home; Crown players can reach it, and the collision
//     below makes both volumes solid obstacles for everyone.
//
// Coordinate frame matches shared/world.js: +x east, +z south (z− = north).
// All distances/heights are metres. Water surface is y = 0.

// ============================================================
// Deterministic PRNG (mulberry32) — same seed ⇒ same sequence everywhere.
// ============================================================
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================
// Deterministic 2D value noise + fBm (for terrain relief). Integer hash keeps
// it stable across platforms (no Math.sin hashing, no float drift).
// ============================================================
function hash2(ix, iz, seed) {
  let h = (ix | 0) * 374761393 + (iz | 0) * 668265263 + (seed | 0) * 144665;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296; // [0,1)
}
function smooth01(t) { return t * t * (3 - 2 * t); }
function valueNoise2(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const v00 = hash2(ix, iz, seed), v10 = hash2(ix + 1, iz, seed);
  const v01 = hash2(ix, iz + 1, seed), v11 = hash2(ix + 1, iz + 1, seed);
  const sx = smooth01(fx), sz = smooth01(fz);
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sz; // [0,1)
}
// fractal Brownian motion → signed [-1,1)
function fbm2(x, z, seed, octaves) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * (valueNoise2(x * freq, z * freq, seed + o * 1013) * 2 - 1);
    norm += amp; amp *= 0.5; freq *= 2;
  }
  return sum / norm;
}

// ============================================================
// THE ISLAND — a single seeded landmass.
//   r      : base coastline radius (m). The real coast wobbles around it via
//            coastRadius(θ) (sum of integer harmonics ⇒ smooth, closed,
//            irregular outline). Kept inside ~150–250 m.
//   peakH  : summit height above the waterline (m).
//   beachW : width of the sandy beach ring measured inward from the coast.
//   shelfW / shelfD : the underwater shelf — how far past the coast the slope
//            runs and how deep it reaches (a gentle submerged apron).
// ============================================================
export const ISLAND = {
  x: 3000, z: -735000,
  r: 200,
  peakH: 26,
  beachW: 24,
  shelfW: 95,
  shelfD: 9,
  seed: 20240517,
  name: 'Gullrock', // flavour only — NOT in the ISLANDS registry (no docking/trade)
};

// Coastline harmonics: integer frequencies keep the curve closed & smooth.
// Amplitudes/phases are drawn once from the seed (deterministic).
const COAST_HARMONICS = (() => {
  const rnd = mulberry32(ISLAND.seed ^ 0x5f3759df);
  const freqs = [2, 3, 5, 8];
  const base = [0.062, 0.045, 0.030, 0.020];
  return freqs.map((f, i) => ({
    f,
    a: base[i] * (0.75 + rnd() * 0.5), // ±25% jitter, still bounded
    p: rnd() * Math.PI * 2,
  }));
})();

// Coast radius at bearing θ (radians). This single function is the source of
// truth for BOTH the visible shoreline and the collision outline, so they can
// never disagree.
export function coastRadius(theta) {
  let r = 1;
  for (const h of COAST_HARMONICS) r += h.a * Math.sin(h.f * theta + h.p);
  return ISLAND.r * r;
}

// Terrain height (y, metres) at a world position. >0 above water, <0 below.
//   * inland: a smooth dome (peak → 0 at the coast) plus fBm hills that fade to
//     exactly 0 at the shoreline, so the waterline is precisely d = coastRadius.
//   * seaward: the underwater shelf easing from 0 down to −shelfD.
export function heightAt(x, z) {
  const dx = x - ISLAND.x, dz = z - ISLAND.z;
  const d = Math.hypot(dx, dz);
  const cr = coastRadius(Math.atan2(dz, dx));
  if (d <= cr) {
    const t = d / cr; // 0 centre → 1 coast
    let h = ISLAND.peakH * Math.pow(1 - t, 1.3);
    h += fbm2(x * 0.013, z * 0.013, ISLAND.seed, 4) * 5.5 * (1 - t);
    return Math.max(0, h);
  }
  const u = Math.min(1, (d - cr) / ISLAND.shelfW);
  return -ISLAND.shelfD * smooth01(u);
}

// Closed collision outline matching the visible coast (star-shaped polygon).
// n samples around the bearing; the polygon is closed by construction.
export function coastOutline(n = 96) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * Math.PI * 2;
    const r = coastRadius(th);
    pts.push({ x: ISLAND.x + Math.cos(th) * r, z: ISLAND.z + Math.sin(th) * r });
  }
  return pts;
}

// Fast radial containment test (the outline is star-shaped about the centre, so
// this is exact and cheap — used by the server every tick).
export function isInsideIsland(x, z) {
  const dx = x - ISLAND.x, dz = z - ISLAND.z;
  return Math.hypot(dx, dz) < coastRadius(Math.atan2(dz, dx));
}

// ============================================================
// THE REEF — one submerged cluster a little offshore of the island.
//   r    : cluster radius (m).
//   topY : height of the highest rock tip. NEGATIVE ⇒ fully submerged (the
//          test asserts this). Rocks/coral are placed by the client beneath it.
// ============================================================
export const REEF = {
  x: 4150, z: -734150,
  r: 130,
  topY: -2.5,
  seed: 987654321,
  name: 'The Old Reef', // flavour only
};

export function isInsideReef(x, z) {
  return Math.hypot(x - REEF.x, z - REEF.z) < REEF.r;
}

// Reef collision outline — a gently irregular closed circle (seeded harmonics).
export function reefOutline(n = 48) {
  const rnd = mulberry32(REEF.seed);
  const harm = [2, 3, 5].map((f) => ({ f, a: 0.05 + rnd() * 0.05, p: rnd() * Math.PI * 2 }));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * Math.PI * 2;
    let r = 1;
    for (const h of harm) r += h.a * Math.sin(h.f * th + h.p);
    pts.push({ x: REEF.x + Math.cos(th) * REEF.r * r, z: REEF.z + Math.sin(th) * REEF.r * r });
  }
  return pts;
}

// ============================================================
// SERVER HOOK — a single predicate the movement tick uses to keep ships out of
// both volumes. Axis-separated sliding is handled by the caller (server.js),
// mirroring the existing safeZoneBlock pattern.
// ============================================================
export function blockedAt(x, z) {
  return isInsideIsland(x, z) || isInsideReef(x, z);
}

// Convenience bundle (client streaming + docs).
export const NEWLAND = { island: ISLAND, reef: REEF };