// .dev/m7-gen-test.mjs — WS-M7D determinism + contract tests for game/shared/gen.js
// (M7 foundation, commit aa4c6d3; docs/new-map.md §7 "deterministic generation
// from a seed per chunk, identical on client and server").
//
// Run: node .dev/m7-gen-test.mjs     (pure math + file read; no server, no DB)
//
// Coverage (coordinator directive 2026-12-25 ~15:00):
//   T1 same chunkKey → identical output across TWO FRESH module imports
//      (cache-busting ?v= query → separate module instances, like two clients)
//   T2 different chunk keys → different features (seeds diverge)
//   T3 wildnessAt matches the §7 contract: 0 in safe tips + outside, 0.15+0.05L
//      (L≤8), 0.6+0.08(L-9) (L≥9); constant within a layer
//   T4 radial transect: island/rock density + rarity rise toward centre layers
//      9–14; layer-0 chunks feature-free; features never inside fixed-island
//      harbour approaches (reserved() invariant)
//   T5 islandOutline: 32 finite [x,z] points, first≠last, radii within the
//      0.72–1.27·r envelope after smoothing, deterministic per seed, consistent
//      winding, same [x,z]-pair structure as islands-baked.json's outlines
//      (baked file: 12 islands × 32 points, version 1; raw format verified
//      against file bytes 15:10 — number pairs, NOT strings)
//   T6 no whole-world enumeration: 2000 chunk calls bounded-time (O(SUBS²)=16
//      sub-cells each), every feature centre maps back to its own chunkKey,
//      featuresAt(x,z) ≡ chunkFeatures(floor(x/CHUNK), floor(z/CHUNK))
//
// Exit 0 = all pass; 1 = failures listed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label) { if (cond) pass++; else { fail++; fails.push(label); console.error('  FAIL:', label); } }
function note(m) { console.log('  note:', m); }

const W = await import('../game/shared/world.js');
// TWO fresh module instances of gen.js (distinct query → distinct ESM cache entry)
const GA = await import('../game/shared/gen.js?v=wsd-a');
const GB = await import('../game/shared/gen.js?v=wsd-b');
const CHUNK = W.MAP.CHUNK;

console.log('== M7 gen.js tests (WS-M7D) ==');
console.log(`  CHUNK=${CHUNK} SIDE=${Math.round(W.SIDE)} R=${W.MAP.R}`);

// ---------- T1: cross-import determinism ----------
{
  const keys = [];
  for (let i = 0; i < 40; i++) {
    // spread: negative quadrants, centre, corner bands, mid bands
    const t = i / 40;
    const x = (Math.sin(i * 12.9898) * 43758.5453 % 1) * W.MAP.R * 1.6;
    const z = (Math.sin(i * 78.233 + 1.7) * 12345.6789 % 1) * W.MAP.R * 1.6;
    keys.push([Math.floor(x / CHUNK), Math.floor(z / CHUNK)]);
  }
  keys.push([0, 0], [-3000, -1000], [3046, 0], [0, -3046]); // extremes incl. negatives
  let identical = 0;
  for (const [cx, cz] of keys) {
    const a = JSON.stringify(GA.chunkFeatures(cx, cz));
    const b = JSON.stringify(GB.chunkFeatures(cx, cz));
    if (a === b) identical++;
    else ok(false, `T1 chunk ${cx},${cz} differs across imports`);
  }
  ok(identical === keys.length, `T1 ${identical}/${keys.length} chunks identical across two fresh imports`);
  // same instance repeat
  const a1 = JSON.stringify(GA.chunkFeatures(12, -34));
  const a2 = JSON.stringify(GA.chunkFeatures(12, -34));
  ok(a1 === a2, 'T1 repeat call within instance identical');
}

// ---------- T2: different keys → different features ----------
{
  // NOTE: two EMPTY chunks are trivially identical — only compare pairs where at
  // least one chunk actually has features (first version of this test flagged
  // empty==empty as a "failure": harness bug, fixed 15:10).
  let diff = 0, cmp = 0;
  const inTriPoint = () => {
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const [a, b, c] = W.CORNERS.map(([cx, cz]) => [cx * W.MAP.R, cz * W.MAP.R]);
    return [(1 - u - v) * a[0] + u * b[0] + v * c[0], (1 - u - v) * a[1] + u * b[1] + v * c[1]];
  };
  for (let i = 0; i < 60; i++) {
    const [x, z] = inTriPoint();
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const [x2, z2] = inTriPoint();
    const cx2 = Math.floor(x2 / CHUNK), cz2 = Math.floor(z2 / CHUNK);
    if (cx === cx2 && cz === cz2) continue;
    const f1 = GA.chunkFeatures(cx, cz), f2 = GA.chunkFeatures(cx2, cz2);
    if (!f1.rocks.length && !f1.islands.length && !f2.rocks.length && !f2.islands.length) continue;
    cmp++;
    if (JSON.stringify(f1) !== JSON.stringify(f2)) diff++;
  }
  ok(cmp >= 30 && diff === cmp, `T2 ${diff}/${cmp} distinct non-trivial chunk pairs produce different features`);
}

// ---------- T3: wildness contract ----------
{
  ok(GA.wildnessAt(W.MAP.R * 2, 0) === 0, 'T3 outside world → wildness 0');
  // sample a dense grid, group by layer
  const byLayer = new Map(); // layer -> {min,max,n}
  for (let i = 0; i < 20000; i++) {
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const [a, b, c] = W.CORNERS.map(([cx, cz]) => [cx * W.MAP.R, cz * W.MAP.R]);
    const x = ((1 - u - v) * a[0] + u * b[0] + v * c[0]);
    const z = ((1 - u - v) * a[1] + u * b[1] + v * c[1]);
    const za = W.zoneAt(x, z);
    if (!za) continue;
    const wv = GA.wildnessAt(x, z);
    const e = byLayer.get(za.layer) || { min: Infinity, max: -Infinity, n: 0 };
    e.min = Math.min(e.min, wv); e.max = Math.max(e.max, wv); e.n++;
    byLayer.set(za.layer, e);
  }
  let mono = true, prev = -1;
  for (let L = 0; L <= 14; L++) {
    const e = byLayer.get(L);
    if (!e) { ok(false, `T3 no samples for layer ${L}`); continue; }
    ok(e.max - e.min < 1e-9, `T3 layer ${L} wildness constant within layer (spread ${e.max - e.min})`);
    const expect = L === 0 ? 0 : L <= 8 ? 0.15 + 0.05 * L : 0.6 + 0.08 * (L - 9);
    ok(Math.abs(e.min - expect) < 1e-9, `T3 layer ${L} wildness = ${expect} (got ${e.min})`);
    if (L > 0 && e.min <= prev) mono = false;
    prev = e.min;
  }
  ok(mono, 'T3 wildness strictly rises layer 1→14');
}

// ---------- T4: radial transect density/rarity + reserved invariants ----------
{
  // group chunk samples by the layer of the chunk centre
  const byLayer = new Map(); // L -> {chunks, rocks, islands, rockR}
  const featViolations = [];
  for (let i = 0; i < 6000; i++) {
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const [a, b, c] = W.CORNERS.map(([cx, cz]) => [cx * W.MAP.R, cz * W.MAP.R]);
    const x = ((1 - u - v) * a[0] + u * b[0] + v * c[0]);
    const z = ((1 - u - v) * a[1] + u * b[1] + v * c[1]);
    const za = W.zoneAt(x, z);
    if (!za) continue;
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const key = cx + ',' + cz;
    if (byLayer.has('seen:' + key)) continue;
    byLayer.set('seen:' + key, true);
    const f = GA.chunkFeatures(cx, cz);
    const e = byLayer.get(za.layer) || { chunks: 0, rocks: 0, islands: 0, rockR: 0 };
    e.chunks++; e.rocks += f.rocks.length; e.islands += f.islands.length;
    for (const r of f.rocks) e.rockR += r.r;
    // reserved invariant: no feature centre inside a fixed island's harbour approach
    for (const ft of [...f.rocks, ...f.islands]) {
      for (const p of W.ISLANDS) {
        if (Math.hypot(p.x - ft.x, p.z - ft.z) < p.r + 260 - 1e-6) featViolations.push(`${key} vs island ${p.name ?? p.idx}`);
      }
    }
    byLayer.set(za.layer, e);
  }
  const L = (n) => byLayer.get(n);
  ok(featViolations.length === 0, `T4 no features inside harbour approaches (${featViolations.length} violations)`);
  // Safe-tip invariant: NO feature CENTRE may sit inside any layer-0 tip. A chunk
  // that merely CONTAINS tip water may still host features in its layer-1+ part
  // (first version grouped by sample-point layer and false-flagged that — fixed).
  let tipFeatures = 0, tipChecked = 0;
  for (let i = 0; i < 400; i++) {
    // aim straight at each corner tip
    const c = W.CORNERS[i % 3];
    const w = 0.5 + Math.random() * 0.48;                    // inside the tip band
    const p = W.pointAtWeight(i % 3, w);
    const f = GA.chunkFeatures(Math.floor(p.x / CHUNK), Math.floor(p.z / CHUNK));
    for (const ft of [...f.rocks, ...f.islands]) {
      tipChecked++;
      const za = W.zoneAt(ft.x, ft.z);
      if (za && za.layer === 0) tipFeatures++;
    }
  }
  ok(tipFeatures === 0, `T4 no feature centres inside safe tips (${tipFeatures}/${tipChecked} features near tips checked)`);
  // transect trend: corner band 2 → mid 8 → centre 11 → 14
  const pts = [2, 8, 11, 14].map((n) => L(n)).filter(Boolean);
  ok(pts.length === 4, 'T4 transect layers 2/8/11/14 all sampled');
  if (pts.length === 4) {
    const dens = pts.map((e) => (e.rocks + e.islands) / e.chunks);
    note(`T4 features/chunk: L2=${dens[0].toFixed(2)} L8=${dens[1].toFixed(2)} L11=${dens[2].toFixed(2)} L14=${dens[3].toFixed(2)}`);
    ok(dens[3] > dens[2] && dens[2] > dens[0], 'T4 density rises toward the centre (L14>L11>L2)');
    ok(dens[1] > dens[0], 'T4 density rises corner-band L2→L8');
    const isleRate = pts.map((e) => e.islands / e.chunks);
    ok(isleRate[3] > isleRate[0], `T4 island rarity rises (L14=${isleRate[3].toFixed(3)} > L2=${isleRate[0].toFixed(3)})`);
    const rockR = pts.map((e) => (e.rocks ? e.rockR / e.rocks : 0));
    ok(rockR[3] > rockR[0], `T4 mean rock radius grows (L14=${rockR[3].toFixed(1)} > L2=${rockR[0].toFixed(1)})`);
  }
}

// ---------- T5: islandOutline shape + baked format ----------
{
  const baked = JSON.parse(fs.readFileSync(path.join(ROOT, 'game', 'shared', 'islands-baked.json'), 'utf8'));
  ok(baked.version === 1 && Array.isArray(baked.islands), 'T5 islands-baked.json parses (version 1)');
  const bakedCounts = baked.islands.map((i) => i.outline.length);
  ok(bakedCounts.every((n) => n === 32), `T5 all baked outlines have 32 points (got ${[...new Set(bakedCounts)]})`);
  // RAW format (verified 15:10 against the file bytes): outline = array of 32
  // [x,z] NUMBER pairs — the same structure gen.js islandOutline returns.
  // (An earlier check assumed "x z" strings; that was a PowerShell
  // array-stringification artifact in my inspection, not the file's format.)
  const b0 = baked.islands[0].outline;
  ok(b0.every((p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])),
    'T5 baked outline entries are [x,z] number pairs');

  const seeds = [1, 42, 0x9e3779b9, 123456789, 2723777243];
  let allFinite = true, firstNeLast = true, envelope = true, winding = null, sameWind = true;
  for (const s of seeds) {
    const o = GA.islandOutline(1000, -2000, 120, s);
    ok(Array.isArray(o) && o.length === 32, `T5 seed ${s}: 32 points`);
    for (const p of o) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) allFinite = false;
      const d = Math.hypot(p[0] - 1000, p[1] + 2000);
      if (d < 0.71 * 120 || d > 1.28 * 120) envelope = false;
    }
    if (o[0][0] === o[31][0] && o[0][1] === o[31][1]) firstNeLast = false;
    // signed area (shoelace) — winding must be consistent across seeds
    let area = 0;
    for (let i = 0; i < 32; i++) { const [x1, z1] = o[i], [x2, z2] = o[(i + 1) % 32]; area += x1 * z2 - x2 * z1; }
    if (winding === null) winding = Math.sign(area);
    else if (Math.sign(area) !== winding) sameWind = false;
    // determinism per seed + cross-instance
    const o2 = GA.islandOutline(1000, -2000, 120, s);
    ok(JSON.stringify(o) === JSON.stringify(o2), `T5 seed ${s}: deterministic within instance`);
    const o3 = GB.islandOutline(1000, -2000, 120, s);
    ok(JSON.stringify(o) === JSON.stringify(o3), `T5 seed ${s}: deterministic across imports`);
    // format parity with baked: [x,z] number pairs (raw file format, 15:10)
    ok(o.every((p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])),
      `T5 seed ${s}: same [x,z]-pair structure as islands-baked.json`);
  }
  ok(allFinite, 'T5 all outline points finite');
  ok(firstNeLast, 'T5 first ≠ last (closed by format, not by repeat)');
  ok(envelope, 'T5 radii within 0.71–1.28·r envelope after smoothing');
  ok(sameWind, 'T5 consistent winding across seeds');
  // different seeds → different shapes
  const oA = JSON.stringify(GA.islandOutline(0, 0, 100, 1));
  const oB = JSON.stringify(GA.islandOutline(0, 0, 100, 2));
  ok(oA !== oB, 'T5 different seeds → different outlines');
  // chunk-generated islands carry outlines in the same shape
  const f = GA.chunkFeatures(0, 0);
  for (const isl of f.islands) {
    ok(Array.isArray(isl.outline) && isl.outline.length === 32, 'T5 chunk island outline 32 points');
    ok(Number.isFinite(isl.seed), 'T5 chunk island has numeric seed');
  }
}

// ---------- T6: no whole-world enumeration ----------
{
  const t0 = process.hrtime.bigint();
  const N = 2000;
  let badKey = 0;
  for (let i = 0; i < N; i++) {
    const cx = Math.floor((Math.random() * 2 - 1) * W.MAP.R / CHUNK);
    const cz = Math.floor((Math.random() * 2 - 1) * W.MAP.R / CHUNK);
    const f = GA.chunkFeatures(cx, cz);
    for (const ft of [...f.rocks, ...f.islands]) {
      if (W.chunkKey(ft.x, ft.z) !== cx + ',' + cz) badKey++;
    }
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  ok(badKey === 0, `T6 every feature centre maps back to its own chunk (${badKey} bad)`);
  ok(ms < 5000, `T6 ${N} chunk calls in ${ms.toFixed(0)} ms (< 5000 ms; O(16) sub-cells each)`);
  note(`T6 avg ${(ms / N).toFixed(2)} ms/chunk`);
  // featuresAt ≡ chunkFeatures
  const x = 123456.7, z = -654321.9;
  ok(JSON.stringify(GA.featuresAt(x, z)) === JSON.stringify(GA.chunkFeatures(Math.floor(x / CHUNK), Math.floor(z / CHUNK))), 'T6 featuresAt ≡ chunkFeatures(floor/CHUNK)');
  // world-sized enumeration would be ~(2R/CHUNK)² ≈ 37M chunks — prove cost is flat:
  // 2000 chunks ≈ 2000×16 sub-cells; a world scan would take ~10^4× longer.
  ok(ms / N < 2.5, `T6 per-chunk cost ${(ms / N).toFixed(2)} ms — flat, not world-scaled`);
}

console.log(`\n== gen summary: ${pass} passed, ${fail} failed ==`);
if (fail) { console.error('failures:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);