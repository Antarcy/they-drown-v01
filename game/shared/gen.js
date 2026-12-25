// They Drown — M7 shared chunk generation (docs/new-map.md §7, D-M7-5).
// Deterministic per-chunk world features: rocks + islands with density and
// rarity rising with WILDNESS toward the map centre (layers 9–14). Pure
// functions, zero I/O — the server owns collision/spawn with these; the
// client imports read-only for rendering. NEVER enumerate the whole world:
// every entry point takes one chunk (or one point → its chunk).
//
// Contract: identical inputs → identical outputs on every caller, forever.
// The only state is the pure integer hash below; no globals, no Date, no Math.random.
import { MAP, chunkKey, zoneAt, ISLANDS } from './world.js';

const CHUNK = MAP.CHUNK;          // 256 m streaming chunk (world.js)
const SUB = 64;                   // sub-cell size used for candidate placement (m)
const SUBS_PER_CHUNK = CHUNK / SUB; // 4

// ---------- deterministic hashing (int32-safe; chunk coords stay < ±2^20) ----------
function hash2i(x, y) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
// mulberry32 — small, fast, deterministic PRNG seeded by hash2i.
function rng(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- wildness ----------
// 0..1: how "wild" the water is. Corner bands (layers 0–8) stay tame; the
// centre ladder (layers 9–14) rises steeply toward The Drowned Eye (layer 14).
// Safe tips (layer 0) are always 0 — nothing spawns there (directive §4).
export function wildnessAt(x, z) {
  const za = zoneAt(x, z);
  if (!za) return 0; // outside the world
  const L = za.layer;
  if (L === 0) return 0;                    // safe tip — keep clear
  if (L <= 8) return 0.15 + 0.05 * L;       // 0.15 … 0.55 across the corner bands
  return 0.6 + 0.08 * (L - 9);              // 0.60 … 1.00 across layers 9–14
}

// True if the point must stay feature-free: safe tips, fixed islands/ports,
// and their harbour approaches.
function reserved(x, z) {
  const za = zoneAt(x, z);
  if (!za) return true;                     // outside the world
  if (za.layer === 0) return true;          // any faction's safe tip
  for (let i = 0; i < ISLANDS.length; i++) {
    const p = ISLANDS[i];
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < p.r + 260) return true;         // island + harbour approach
  }
  return false;
}

// ---------- collision outlines (same 32-point format as shared/islands-baked.json) ----------
// 32 [x,z] pairs, counter-clockwise, closed by format (first ≠ last). Radial
// noise from the island's own seed, one smoothing pass — deterministic.
export function islandOutline(cx, cz, r, seed) {
  const rnd = rng(seed);
  const N = 32;
  const radii = new Array(N);
  for (let i = 0; i < N; i++) radii[i] = r * (0.72 + 0.55 * rnd());
  // smooth once so neighbours agree (no spikes between outline points)
  const sm = new Array(N);
  for (let i = 0; i < N; i++) {
    const a = radii[(i + N - 1) % N], b = radii[i], c = radii[(i + 1) % N];
    sm[i] = (a + 2 * b + c) / 4;
  }
  const out = new Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    out[i] = [cx + Math.cos(a) * sm[i], cz + Math.sin(a) * sm[i]];
  }
  return out;
}

// ---------- per-chunk features ----------
// Returns every rock/island whose CENTRE falls inside chunk (cx,cz) — chunk
// coords are world.js chunkKey coords: cx = floor(x / CHUNK). Candidates come
// from a SUB-sized sub-grid, so cost is O(SUBS_PER_CHUNK²) per chunk, forever.
//
// rocks:   [{ x, z, r }]                       — cover + foam rings
// islands: [{ x, z, r, seed, outline }]        — outline = 32-point collision ring
//
// Density/rarity rise with wildness: rocks ~10%→60% of sub-cells, islands
// ~0.3%→3% of sub-cells with radii growing 35 m→130 m toward layer 14.
export function chunkFeatures(cx, cz) {
  const rocks = [];
  const islands = [];
  for (let iy = 0; iy < SUBS_PER_CHUNK; iy++) {
    for (let ix = 0; ix < SUBS_PER_CHUNK; ix++) {
      const sx = cx * SUBS_PER_CHUNK + ix;
      const sy = cz * SUBS_PER_CHUNK + iy;
      const seed = hash2i(sx, sy);
      const rnd = rng(seed);
      // jitter inside the sub-cell so features don't grid-align
      const x = sx * SUB + rnd() * SUB;
      const z = sy * SUB + rnd() * SUB;
      if (reserved(x, z)) continue;
      const w = wildnessAt(x, z);
      // islands first (rare, big) — a sub-cell hosts at most one feature
      const pIsland = 0.003 + 0.027 * w * w;
      if (rnd() < pIsland) {
        const r = 35 + 95 * w * (0.7 + 0.6 * rnd());
        const iseed = (seed ^ 0x9e3779b9) >>> 0;
        islands.push({ x, z, r, seed: iseed, outline: islandOutline(x, z, r, iseed) });
        continue;
      }
      const pRock = 0.10 + 0.50 * w;
      if (rnd() < pRock) {
        rocks.push({ x, z, r: 6 + 20 * rnd() * (0.6 + 0.8 * w) });
      }
    }
  }
  return { rocks, islands };
}

// Convenience for the server (collision/spawn): features of the chunk that
// contains (x,z). Keyed by world.js chunkKey so client and server agree.
export function featuresAt(x, z) {
  return chunkFeatures(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
}

// chunkKey passthrough (re-exported so callers need only one import)
export { chunkKey };