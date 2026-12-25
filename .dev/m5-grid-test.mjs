// ============================================================================
// M5 SPATIAL GRID VALIDATION — "They Drown"
// ----------------------------------------------------------------------------
// Correctness: SpatialGrid.queryRadius + the exact Euclidean distance filter
// (the contract server.js relies on) must return the SAME entity set as a
// brute-force scan — randomized stress plus edge cases (cell boundaries, r=0,
// empty grid, r > cell, negative coords, duplicate ids).
// Benchmark: insert 1k/10k/50k entities, run 1000 radius queries (r=800, the
// snapshot interest radius) each; grid must scale sub-linearly vs O(N) brute.
//
// Usage: node .dev/m5-grid-test.mjs     (exits non-zero on any failure)
// ============================================================================
import { SpatialGrid } from '../game/server/spatial.js';

let passCount = 0, failCount = 0;
function check(name, ok, detail = '') {
  if (ok) { passCount++; console.log(`  PASS  ${name}${detail ? '  — ' + detail : ''}`); }
  else { failCount++; console.log(`  FAIL  ${name}${detail ? '  — ' + detail : ''}`); }
}

// deterministic RNG (mulberry32) so any failure reproduces exactly
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// the two implementations under test — BOTH apply the exact distance filter;
// the grid only narrows candidates (this is the server.js contract)
const gridResult = (grid, x, z, r) => grid.queryRadius(x, z, r).filter((c) => Math.hypot(c.x - x, c.z - z) < r);
const bruteResult = (ents, x, z, r) => ents.filter((e) => Math.hypot(e.x - x, e.z - z) < r);

// order is not part of the contract — compare as sorted id+position multisets
const sig = (a) => a.map((e) => `${e.id}@${e.x},${e.z}`).sort();
function sameResult(a, b) {
  const sa = sig(a), sb = sig(b);
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}

console.log('M5 spatial grid validation');

// --- case 1: empty grid ---
{
  const g = new SpatialGrid(800);
  check('empty grid: 800m query returns nothing',
    g.queryRadius(0, 0, 800).length === 0 && bruteResult([], 0, 0, 800).length === 0);
  check('empty grid: r=0 query returns nothing', g.queryRadius(123, -456, 0).length === 0);
}

// --- case 2: r = 0 (exact filter: hypot < 0 is never true, even at distance 0) ---
{
  const g = new SpatialGrid(800);
  const ents = [{ id: 'a', x: 10, z: 10 }, { id: 'b', x: 0, z: 0 }];
  for (const e of ents) g.insert(e.id, e.x, e.z, e);
  const gr = gridResult(g, 0, 0, 0);
  check('r=0: exact filter excludes everything (incl. distance 0)',
    sameResult(gr, bruteResult(ents, 0, 0, 0)) && gr.length === 0);
}

// --- case 3: entities exactly on cell boundaries (multiples of the cell size) ---
{
  const cell = 800;
  const g = new SpatialGrid(cell);
  const ents = [];
  let i = 0;
  for (const x of [-1600, -800, 0, 800, 1600]) for (const z of [-1600, -800, 0, 800, 1600]) ents.push({ id: 'b' + i++, x, z });
  for (const e of ents) g.insert(e.id, e.x, e.z, e);
  const rnd = mulberry32(42);
  let ok = true, n = 0;
  for (let k = 0; k < 200; k++) {
    const x = (rnd() - 0.5) * 4000, z = (rnd() - 0.5) * 4000, r = rnd() * 2000;
    if (!sameResult(gridResult(g, x, z, r), bruteResult(ents, x, z, r))) { ok = false; break; }
    n++;
  }
  check('cell-boundary entities: 200 random queries match brute force', ok, `${n} queries`);
  check('query centered exactly on a boundary entity matches',
    sameResult(gridResult(g, 800, 800, 800), bruteResult(ents, 800, 800, 800)));
}

// --- case 4: r larger than the cell size (neighborhood must widen) ---
{
  const g = new SpatialGrid(800);
  const ents = [];
  const rnd = mulberry32(7);
  for (let i = 0; i < 500; i++) ents.push({ id: 'L' + i, x: (rnd() - 0.5) * 6000, z: (rnd() - 0.5) * 6000 });
  for (const e of ents) g.insert(e.id, e.x, e.z, e);
  let ok = true, n = 0;
  for (const r of [801, 1600, 2400, 5000, 12000]) {
    for (let k = 0; k < 50; k++) {
      const x = (rnd() - 0.5) * 8000, z = (rnd() - 0.5) * 8000;
      if (!sameResult(gridResult(g, x, z, r), bruteResult(ents, x, z, r))) { ok = false; }
      n++;
    }
  }
  check('r > cell (801..12000m): 250 queries match brute force', ok, `${n} queries`);
}

// --- case 5: randomized stress (3000 entities, 500 queries, mixed radii) ---
{
  const g = new SpatialGrid(800);
  const ents = [];
  const rnd = mulberry32(1234);
  for (let i = 0; i < 3000; i++) ents.push({ id: 'r' + i, x: (rnd() - 0.5) * 10000, z: (rnd() - 0.5) * 10000 });
  for (const e of ents) g.insert(e.id, e.x, e.z, e);
  let ok = true, totalHits = 0;
  for (let k = 0; k < 500; k++) {
    const x = (rnd() - 0.5) * 12000, z = (rnd() - 0.5) * 12000, r = rnd() * 3000;
    const b = bruteResult(ents, x, z, r);
    totalHits += b.length;
    if (!sameResult(gridResult(g, x, z, r), b)) { ok = false; break; }
  }
  check('randomized: 3000 entities x 500 queries match brute force', ok, `${totalHits} hits total`);
}

// --- case 6: duplicate ids (the caller-side dedup scenario from the snap loop) ---
{
  const g = new SpatialGrid(800);
  const e1 = { id: 'dup', x: 100, z: 100 }, e2 = { id: 'dup', x: 120, z: 100 };
  g.insert(e1.id, e1.x, e1.z, e1);
  g.insert(e2.id, e2.x, e2.z, e2);
  const ents = [e1, e2];
  const gr = gridResult(g, 0, 0, 800);
  check('duplicate ids: grid returns both entries (caller dedups by id)',
    sameResult(gr, bruteResult(ents, 0, 0, 800)) && gr.length === 2);
}

// --- case 7: negative coordinates / far-away query points ---
{
  const g = new SpatialGrid(800);
  const ents = [{ id: 'n1', x: -3500.5, z: -2200.25 }, { id: 'n2', x: -0.4, z: -0.6 }];
  for (const e of ents) g.insert(e.id, e.x, e.z, e);
  const rnd = mulberry32(99);
  let ok = true;
  for (let k = 0; k < 100; k++) {
    const x = (rnd() - 0.5) * 9000, z = (rnd() - 0.5) * 9000, r = rnd() * 1500;
    if (!sameResult(gridResult(g, x, z, r), bruteResult(ents, x, z, r))) { ok = false; break; }
  }
  check('negative coords: 100 queries match brute force', ok);
}

// ---------------------------------------------------------------------------
// Benchmark — insert N entities, run 1000 radius queries (r=800) at random
// points, compare grid+filter vs brute-force scan. Two spreads:
//   A) constant density (area grows with N): grid query cost stays ~flat
//      (sub-linear in N) while brute force grows linearly — the scaling proof.
//   B) fixed 8km map (density grows with N): the realistic case — grid still
//      wins by the candidate-count ratio, but its cost grows with density.
// ---------------------------------------------------------------------------
const QUERIES = 1000, R = 800;
const rndB = mulberry32(2026);
function bench(label, sideFor) {
  console.log(`\n${label}`);
  console.log('  N        build(ms)   grid ms/query   brute ms/query   speedup');
  for (const N of [1000, 10000, 50000]) {
    const side = sideFor(N);
    const ents = [];
    for (let i = 0; i < N; i++) ents.push({ id: 'e' + i, x: (rndB() - 0.5) * side, z: (rndB() - 0.5) * side });
    const g = new SpatialGrid(800);
    let t0 = performance.now();
    for (const e of ents) g.insert(e.id, e.x, e.z, e);
    const buildMs = performance.now() - t0;
    // pre-generate identical query points for both implementations
    const qs = [];
    for (let k = 0; k < QUERIES; k++) qs.push({ x: (rndB() - 0.5) * side * 1.1, z: (rndB() - 0.5) * side * 1.1 });
    for (const q of qs.slice(0, 10)) { gridResult(g, q.x, q.z, R); bruteResult(ents, q.x, q.z, R); } // warmup
    t0 = performance.now();
    let gh = 0;
    for (const q of qs) gh += gridResult(g, q.x, q.z, R).length;
    const gridMs = (performance.now() - t0) / QUERIES;
    t0 = performance.now();
    let bh = 0;
    for (const q of qs) bh += bruteResult(ents, q.x, q.z, R).length;
    const bruteMs = (performance.now() - t0) / QUERIES;
    console.log(`  ${String(N).padEnd(8)}  ${buildMs.toFixed(1).padEnd(10)}  ${gridMs.toFixed(4).padEnd(14)}  ${bruteMs.toFixed(4).padEnd(16)}  ${(bruteMs / gridMs).toFixed(1)}x`);
    check(`benchmark ${label.split('—')[0].trim()} N=${N}: hit counts match`, gh === bh, `${gh} hits`);
  }
}
bench('A) constant density (area ∝ N — grid ms/query should stay ~flat)', (N) => Math.sqrt(N * 6.4e6)); // ~0.1 ent per 800m cell
bench('B) fixed 8km map (density ∝ N — realistic server load)', () => 8000);

console.log(`\n================ M5 GRID SUMMARY ================`);
console.log(`  ${passCount} passed, ${failCount} failed`);
console.log(`=================================================`);
process.exit(failCount > 0 ? 1 : 0);