// .dev/m7-zone-test.mjs — WS-M7D unit tests for the M7 zoneAt() directive math.
//
// Tests the layer formula from docs/new-map.md §3 (binding: numbers in the
// directive win): equilateral triangle map, SIDE = old side × 100, three corner
// weights, 15 layers (0 = safe tip, 1–8 corner bands by max weight /24,
// 9–14 centre bands by max weight /36), null outside.
//
// Implementation under test:
//   1. If game/shared/world.js exports `zoneAt` (WS-M7A lands it behind the M6
//      git gate), THAT is tested, using the module's own CORNERS if exported.
//   2. Otherwise a self-contained REFERENCE implementation copied verbatim from
//      docs/new-map.md §3 is used (noted in output). CURRENT_SIDE is derived
//      from the pre-change world.js MAP.R = 7800 (old side = √3·R ≈ 13,510 m,
//      so new SIDE ≈ 1,351 km), keeping the fallback honest if world.js moves.
//
// Coverage (directive §8 item 1 + M7-PLAN WS-D item 1):
//   A. the 3 corners → layer 0, correct corner index
//   B. the center → layer 14, corner null
//   C. every layer boundary (20/24, 19/24, … 13/24, then 17/36 … 13/36):
//      sample just inside / just outside along corner→center lines AND along
//      lines parallel to the opposite edges; band midpoints too
//   D. outside-triangle points → null
//   E. geometric invariants: bands evenly spaced (within each family), boundary
//      lines straight + parallel (constant distance between adjacent lines),
//      safe-tip side length = SIDE/6
//
// Run: node .dev/m7-zone-test.mjs   (writes .dev/m7-zone-test-output.txt)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'm7-zone-test-output.txt');
const logLines = [];
const say = (...a) => { const s = a.join(' '); console.log(s); logLines.push(s); };

// ---------------------------------------------------------------- implementation
let zoneAt = null, CORNERS = null, SIDE = null, implNote = '';
try {
  const w = await import('../game/shared/world.js');
  if (typeof w.zoneAt === 'function') {
    zoneAt = w.zoneAt;
    implNote = 'game/shared/world.js exports zoneAt (module under test)';
    // Corner vectors: prefer the module's own export; else the directive's.
    if (Array.isArray(w.CORNERS) && w.CORNERS.length === 3) {
      CORNERS = w.CORNERS.map(([cx, cz]) => [cx, cz]);
      implNote += ' with module CORNERS';
    } else {
      implNote += ' (no CORNERS export — directive CORNERS vectors used; a rotated build may map corner indices differently)';
    }
    if (typeof w.SIDE === 'number') SIDE = w.SIDE;
  }
} catch { /* world.js not importable yet — fall through to reference */ }

if (!zoneAt) {
  implNote = 'SELF-CONTAINED REFERENCE copied verbatim from docs/new-map.md §3 ' +
    '(world.js has no zoneAt export yet); SIDE = √3·7800·100 from pre-change MAP.R';
  // ---- verbatim reference (docs/new-map.md §3, TS stripped) ----
  const MAP_SCALE = 100;
  const CURRENT_SIDE = Math.sqrt(3) * 7800;          // pre-change world.js: MAP.R = 7800
  SIDE = CURRENT_SIDE * MAP_SCALE;
  const R = SIDE / Math.sqrt(3);                     // center to corner
  const _CORNERS = [                                  // unit vectors (x, z)
    [0, 1],
    [-Math.sqrt(3) / 2, -0.5],
    [Math.sqrt(3) / 2, -0.5],
  ];
  CORNERS = _CORNERS;
  zoneAt = function (x, z) {
    const w = _CORNERS.map(([cx, cz]) => (1 + 2 * (x * cx + z * cz) / R) / 3);
    if (w.some(v => v < 0)) return null;             // outside the world
    const max = Math.max(...w);
    const corner = w.indexOf(max);
    if (max >= 20 / 24) return { layer: 0, corner };
    if (max > 0.5) {
      const layer = Math.min(8, Math.max(1, 20 - Math.floor(max * 24)));
      return { layer, corner };
    }
    const layer = Math.min(14, Math.max(9, 26 - Math.floor(max * 36)));
    return { layer, corner: null };                  // center
  };
  // ---- end verbatim reference ----
}
const R = SIDE / Math.sqrt(3); // center-to-corner distance for whichever impl

// weight of corner i at point (x,z) — same math as the directive
function weightAt(i, x, z) {
  const [cx, cz] = CORNERS[i];
  return (1 + 2 * (x * cx + z * cz) / R) / 3;
}
// point on corner i → center line at corner-weight w  (w: 1 at corner → 1/3 at center)
function ptOnLine(i, w) {
  const s = 1.5 * (1 - w);            // w = 1 - 2s/3  ⇒  s = 3(1-w)/2
  return [CORNERS[i][0] * R * (1 - s), CORNERS[i][1] * R * (1 - s)];
}

// ---------------------------------------------------------------- check harness
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); say(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
function near(a, b, tol) { return Math.abs(a - b) <= tol; }
// binary-search a monotone predicate along p(s)=A+s·d, s∈[0,1]
function bisect(pred, A, d, lo = 0, hi = 1, iters = 80) {
  let plo = lo, phi = hi;
  if (pred(lo) === pred(hi)) return null;
  for (let k = 0; k < iters; k++) {
    const mid = (plo + phi) / 2;
    if (pred(mid) === pred(lo)) plo = mid; else phi = mid;
  }
  return (plo + phi) / 2;
}

say('=== M7 zoneAt unit tests (WS-M7D) ===');
say(`implementation: ${implNote}`);
say(`SIDE = ${SIDE.toFixed(3)} m   R = ${R.toFixed(3)} m`);
say('');

// Directive band table in max-weight space (docs/new-map.md §3 table, read as
// the code defines it). Band 8 note: the code requires max > 0.5 for the /24
// branch, so EXACTLY 12/24 falls to the centre branch → layer 9; the table's
// "12/24 to 13/24" is interpreted as (12/24, 13/24). We test code semantics.
const BANDS = [
  { lo: 20 / 24, hi: Infinity, layer: 0, loIncl: true },
  { lo: 19 / 24, hi: 20 / 24, layer: 1, loIncl: true },
  { lo: 18 / 24, hi: 19 / 24, layer: 2, loIncl: true },
  { lo: 17 / 24, hi: 18 / 24, layer: 3, loIncl: true },
  { lo: 16 / 24, hi: 17 / 24, layer: 4, loIncl: true },
  { lo: 15 / 24, hi: 16 / 24, layer: 5, loIncl: true },
  { lo: 14 / 24, hi: 15 / 24, layer: 6, loIncl: true },
  { lo: 13 / 24, hi: 14 / 24, layer: 7, loIncl: true },
  { lo: 12 / 24, hi: 13 / 24, layer: 8, loIncl: false },   // exactly 0.5 → 9 (code)
  { lo: 17 / 36, hi: 18 / 36, layer: 9, loIncl: true, hiIncl: true }, // w=0.5 → layer 9 (code)
  { lo: 16 / 36, hi: 17 / 36, layer: 10, loIncl: true },
  { lo: 15 / 36, hi: 16 / 36, layer: 11, loIncl: true },
  { lo: 14 / 36, hi: 15 / 36, layer: 12, loIncl: true },
  { lo: 13 / 36, hi: 14 / 36, layer: 13, loIncl: true },
  { lo: -Infinity, hi: 13 / 36, layer: 14, loIncl: false },
];
function bandFor(w, tol = 1e-12) {
  for (const b of BANDS) {
    const okLo = b.loIncl ? w >= b.lo - tol : w > b.lo + tol;
    const okHi = b.hiIncl ? w <= b.hi + tol : w < b.hi + tol;
    if (okLo && okHi) return b.layer;
  }
  return undefined;
}

// ---------------------------------------------------------------- A. corners
say('[A] the 3 corners → layer 0, correct corner');
for (let i = 0; i < 3; i++) {
  const [cx, cz] = CORNERS[i];
  const z = zoneAt(cx * R, cz * R);
  check(`corner ${i} layer 0`, z && z.layer === 0, JSON.stringify(z));
  check(`corner ${i} corner index ${i}`, z && z.corner === i, JSON.stringify(z));
  // just inside the tip (weight 0.999) still layer 0
  const [x, zz] = ptOnLine(i, 0.999);
  const z2 = zoneAt(x, zz);
  check(`near-corner ${i} layer 0`, z2 && z2.layer === 0 && z2.corner === i, JSON.stringify(z2));
}

// ---------------------------------------------------------------- B. center
say('[B] center → layer 14, corner null');
{
  const z = zoneAt(0, 0);
  check('center layer 14', z && z.layer === 14, JSON.stringify(z));
  check('center corner null', z && z.corner === null, JSON.stringify(z));
  // just off-center still 14
  for (const [dx, dz] of [[1000, 0], [-1000, 500], [0, -2000]]) {
    const zz = zoneAt(dx, dz);
    check(`near-center (${dx},${dz}) layer 14`, zz && zz.layer === 14, JSON.stringify(zz));
  }
}

// ---------------------------------------------------------------- C. boundaries
say('[C] layer boundaries — corner→center lines, all 3 corners');
const DW = 1e-7; // weight epsilon (≈0.12 m along the normal — far above fp noise ~1e-13)
for (let i = 0; i < 3; i++) {
  // thresholds where the layer changes, in max-weight order (descending)
  const thresholds = [];
  for (let k = 20; k >= 13; k--) thresholds.push({ w: k / 24, fam: 24 });
  for (let k = 18; k >= 13; k--) thresholds.push({ w: k / 36, fam: 36 });
  for (const { w: t } of thresholds) {
    const [xb, zb] = ptOnLine(i, t - DW);   // just below threshold (further from corner)
    const [xa, za] = ptOnLine(i, t + DW);   // just above (toward corner)
    const below = zoneAt(xb, zb), above = zoneAt(xa, za);
    const expBelow = bandFor(t - DW), expAbove = bandFor(t + DW);
    check(`c${i} w=${(t).toFixed(6)} below`, below && below.layer === expBelow,
      `got ${JSON.stringify(below)} want layer ${expBelow}`);
    check(`c${i} w=${(t).toFixed(6)} above`, above && above.layer === expAbove,
      `got ${JSON.stringify(above)} want layer ${expAbove}`);
    // corner attribution: the /24 branch (max > 0.5) reports the corner index;
    // the centre branch (max ≤ 0.5) reports null. Thresholds straddling 0.5
    // (18/36 = 12/24) flip branch between the two samples — expect that.
    const expAboveCorner = (t + DW > 0.5) ? i : null;
    const expBelowCorner = (t - DW > 0.5) ? i : null;
    check(`c${i} w=${(t).toFixed(6)} corner attr`,
      below.corner === expBelowCorner && above.corner === expAboveCorner,
      `below=${JSON.stringify(below)} above=${JSON.stringify(above)}`);
  }
  // exact threshold values: layer per code semantics (floor boundaries)
  // Exact-threshold points: point construction lands within ~1 fp ulp of the
  // threshold, so compare with EXACT fp semantics (tol=0) — both zoneAt and the
  // band table then see the same float and must agree (floor-boundary semantics).
  for (let k = 20; k >= 13; k--) {
    const [x, z] = ptOnLine(i, k / 24);
    const got = zoneAt(x, z);
    const wExact = weightAt(i, x, z);
    const want = bandFor(wExact, 0);
    check(`c${i} exact w=${k}/24`, got && got.layer === want,
      `w=${wExact} got ${JSON.stringify(got)} want layer ${want}`);
  }
  for (let k = 18; k >= 13; k--) {
    const [x, z] = ptOnLine(i, k / 36);
    const got = zoneAt(x, z);
    const wExact = weightAt(i, x, z);
    const want = bandFor(wExact, 0);
    check(`c${i} exact w=${k}/36`, got && got.layer === want,
      `w=${wExact} got ${JSON.stringify(got)} want layer ${want}`);
  }
  // band midpoints
  for (const b of BANDS) {
    if (!isFinite(b.hi) || b.hi > 1) continue;
    const mid = b.loIncl ? (b.lo + b.hi) / 2 : (b.lo + b.hi) / 2;
    if (mid <= 1 / 3 || mid > 1) continue;
    const [x, z] = ptOnLine(i, mid);
    const got = zoneAt(x, z);
    check(`c${i} midpoint of layer ${b.layer} band`, got && got.layer === b.layer,
      `w=${mid} got ${JSON.stringify(got)}`);
  }
}

say('[C2] boundaries along lines PARALLEL to the opposite edge');
// The level set {w_i = c} is a straight line parallel to the edge opposite
// corner i. Walk it laterally: the layer must be constant along the whole line
// (parallelism + straightness), and the corner→center normal must cross exactly
// there.
for (let i = 0; i < 3; i++) {
  const [cx, cz] = CORNERS[i];
  const dx = -cz, dz = cx;                       // unit direction along the boundary line
  for (const c of [16 / 24, 14 / 24, 13 / 24, 15 / 36, 14 / 36]) {
    const a = (3 * c - 1) * R / 2;               // p·(cx,cz) = a on the level set
    const px = cx * a, pz = cz * a;              // foot of the line (closest to center)
    const wantLayer = bandFor(c);
    // Lateral extent along the line, in metres (L = u·Lmax), limited by BOTH:
    //  (a) inside the triangle:  |L| ≤ (R − a)/√3        (other weights ≥ 0)
    //  (b) corner i dominant:    |L| ≤ √3·a               (w_i ≥ w_other, else
    //      another corner's weight becomes the max and the layer may differ)
    const Lmax = 0.9 * Math.min(Math.sqrt(3) * a, (R - a) / Math.sqrt(3));
    let allSame = true, detail = '';
    for (const u of [-0.7, -0.35, 0, 0.35, 0.7]) {
      const x = px + dx * u * Lmax, z = pz + dz * u * Lmax;
      const zs = zoneAt(x, z);
      // exact boundary weight while corner i dominant ⇒ layer must equal bandFor(c)
      if (!zs || zs.layer !== wantLayer) { allSame = false; detail += ` u=${u} got ${JSON.stringify(zs)}`; }
    }
    check(`parallel line w=${c.toFixed(5)} corner ${i}: layer constant (${wantLayer})`, allSame, detail);
    // normal crossing: stepping along the corner normal from the line, the
    // weight crosses c at the SAME place for every lateral offset (straightness)
    const crossers = [];
    for (const u of [-0.6, 0, 0.6]) {
      const bx = px + dx * u * Lmax, bz = pz + dz * u * Lmax;
      const s = bisect((t) => weightAt(i, bx + cx * t, bz + cz * t) < c, [0, 0], [0, 0], -R, R);
      crossers.push(s === null ? NaN : s);
    }
    const spread = Math.max(...crossers) - Math.min(...crossers);
    check(`boundary w=${c.toFixed(5)} corner ${i}: straight/parallel (crossing spread < 1 m)`,
      crossers.every(v => !Number.isNaN(v)) && spread < 1, `spread=${spread}`);
  }
}

// ---------------------------------------------------------------- D. outside
say('[D] outside-triangle points → null');
{
  const V = CORNERS.map(([cx, cz]) => [cx * R, cz * R]);
  for (let i = 0; i < 3; i++) {
    const A = V[i], B = V[(i + 1) % 3], C = V[(i + 2) % 3];
    // outward normal of edge BC (away from A)
    const mx = (B[0] + C[0]) / 2, mz = (B[1] + C[1]) / 2;
    const nl = Math.hypot(mx, mz) || 1;
    const nx = mx / nl, nz = mz / nl;
    // just outside: 10 m beyond the edge
    const zo = zoneAt(mx + nx * 10, mz + nz * 10);
    check(`outside edge ${i} (10 m) null`, zo === null, JSON.stringify(zo));
    // far outside
    const zf = zoneAt(nx * 2 * R, nz * 2 * R);
    check(`far outside ${i} null`, zf === null, JSON.stringify(zf));
    // just inside: 10 m before the edge → not null
    const zi = zoneAt(mx - nx * 10, mz - nz * 10);
    check(`inside edge ${i} (10 m) not null`, zi !== null, JSON.stringify(zi));
  }
  // a random scatter: every point with any weight < 0 must be null
  let mism = 0, n = 0;
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < 2000; k++) {
    const x = (rnd() * 2 - 1) * 1.4 * R, z = (rnd() * 2 - 1) * 1.4 * R;
    n++;
    const out = [0, 1, 2].some((i) => weightAt(i, x, z) < 0);
    const got = zoneAt(x, z);
    if (out !== (got === null)) mism++;
  }
  check(`random scatter (${n} pts): null ⟺ some weight < 0`, mism === 0, `${mism} mismatches`);
}

// ---------------------------------------------------------------- E. invariants
say('[E] geometric invariants');
{
  // E1. safe-tip side = SIDE/6 — find where layer 0 ends along both edges from
  //     each corner; the segment between the two crossings has length SIDE/6.
  for (let i = 0; i < 3; i++) {
    const A = [CORNERS[i][0] * R, CORNERS[i][1] * R];
    const pts = [];
    for (const j of [(i + 1) % 3, (i + 2) % 3]) {
      const B = [CORNERS[j][0] * R, CORNERS[j][1] * R];
      // along A→B, w_i goes 1 → 0; layer 0 while w_i ≥ 20/24
      const s = bisect((t) => weightAt(i, A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t) >= 20 / 24,
        A, [B[0] - A[0], B[1] - A[1]]);
      if (s === null) { check(`tip edge ${i}→${j} crossing found`, false); continue; }
      pts.push([A[0] + (B[0] - A[0]) * s, A[1] + (B[1] - A[1]) * s]);
    }
    if (pts.length === 2) {
      const len = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
      check(`tip ${i}: side = SIDE/6 (${(SIDE / 6).toFixed(1)} m)`, near(len, SIDE / 6, 1),
        `got ${len.toFixed(3)}`);
    }
  }
  // E2. even spacing along corner→center lines: crossings of every layer band.
  for (let i = 0; i < 3; i++) {
    const layerAtW = (w) => zoneAt(...ptOnLine(i, w))?.layer;
    const crossings = [];
    let prevLayer = layerAtW(1 - 1e-9);
    const N = 2000;
    for (let k = 1; k <= N; k++) {
      const w = 1 - (2 / 3) * (k / N);            // walk corner → center
      const L = layerAtW(w);
      if (L !== prevLayer) {
        // refine the bracket [w, wPrev] by bisection to remove sampling quantisation
        let lo = w, hi = w + (2 / 3) / N;
        for (let it = 0; it < 50; it++) {
          const mid = (lo + hi) / 2; // lo = new-side (L), hi = old-side (prevLayer)
          if (layerAtW(mid) === prevLayer) hi = mid; else lo = mid;
        }
        crossings.push({ w: (lo + hi) / 2, layer: L });
        prevLayer = L;
      }
    }
    check(`c${i}: all 14 layer transitions found on corner→center line`, crossings.length === 14,
      `found ${crossings.length}`);
    // families: /24 bands (layers 1..8) spaced Δw = 1/24 ; /36 bands (9..14) Δw = 1/36
    const w24 = crossings.filter(c => c.layer >= 1 && c.layer <= 8).map(c => c.w);
    const w36 = crossings.filter(c => c.layer >= 9).map(c => c.w);
    let ok24 = w24.length === 8, ok36 = w36.length === 6;
    for (let k = 1; k < w24.length; k++) if (!near(Math.abs(w24[k] - w24[k - 1]), 1 / 24, 1e-6)) ok24 = false;
    for (let k = 1; k < w36.length; k++) if (!near(Math.abs(w36[k] - w36[k - 1]), 1 / 36, 1e-6)) ok36 = false;
    check(`c${i}: corner bands evenly spaced (Δw=1/24 ⇒ ${(R / 16).toFixed(0)} m)`, ok24,
      JSON.stringify(w24.map(v => +v.toFixed(6))));
    check(`c${i}: centre bands evenly spaced (Δw=1/36 ⇒ ${(R / 24).toFixed(0)} m)`, ok36,
      JSON.stringify(w36.map(v => +v.toFixed(6))));
  }
  // E3. parallel: perpendicular distance between adjacent boundary lines is
  //     constant (measured at 3 lateral offsets, must equal Δw·3R/2).
  for (const [c1, c2, dw] of [[17 / 24, 16 / 24, 1 / 24], [15 / 24, 14 / 24, 1 / 24], [16 / 36, 15 / 36, 1 / 36]]) {
    const i = 0; // corner 0 suffices; the math is corner-symmetric
    const [cx, cz] = CORNERS[i];
    const dx = -cz, dz = cx;
    let ok = true, detail = '';
    const uMax = 0.8 * (1 - Math.max(...[c1, c2].map(c => (3 * c - 1) * R / 2)) / R) / Math.sqrt(3);
    for (const u of [-0.6, 0, 0.6]) {
      const f1 = bisect((t) => weightAt(i, dx * u * uMax * R + cx * t, dz * u * uMax * R + cz * t) >= c1, [0, 0], [0, 0], -R, R);
      const f2 = bisect((t) => weightAt(i, dx * u * uMax * R + cx * t, dz * u * uMax * R + cz * t) >= c2, [0, 0], [0, 0], -R, R);
      if (f1 === null || f2 === null) { ok = false; detail += ` u=${u} missing crossing`; continue; }
      const dist = Math.abs(f1 - f2);
      if (!near(dist, dw * 1.5 * R, 1)) { ok = false; detail += ` u=${u} dist=${dist}`; }
    }
    check(`parallel lines w=${c1.toFixed(4)}/${c2.toFixed(4)}: distance = Δw·3R/2 (${(dw * 1.5 * R).toFixed(1)} m)`,
      ok, detail);
  }
}

// ---------------------------------------------------------------- summary
say('');
say(`RESULT: ${pass} passed, ${fail} failed, ${pass + fail} total`);
if (failures.length) { say('failures:'); for (const f of failures) say('  - ' + f); }
fs.writeFileSync(OUT, logLines.join('\n') + '\n');
console.log(`wrote ${OUT}`);
process.exit(fail === 0 ? 0 : 1);