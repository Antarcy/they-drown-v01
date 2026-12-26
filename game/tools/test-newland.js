// They Drown — NEWLAND (Gullrock island + The Old Reef) unit tests.
// Run:  node tools/test-newland.js   (from the game/ directory)
// Verifies the deterministic island/reef definition: a closed collision outline
// that matches the visible coast, the island inside the map triangle, a fully
// submerged reef, blocked paths through the island/reef vs free paths around
// them, and determinism across calls.
import {
  ISLAND, REEF, NEWLAND, coastRadius, heightAt, coastOutline, reefOutline,
  isInsideIsland, isInsideReef, blockedAt,
} from '../shared/newland.js';
import { inTriangle, triDist } from '../shared/world.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  FAIL:', msg); } };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const section = (s) => console.log('\n== ' + s + ' ==');

// ---------- collision outline closed ----------
section('collision outline closed');
{
  const pts = coastOutline(96);
  ok(pts.length === 96, 'coastOutline(96) returns 96 points (got ' + pts.length + ')');
  // Every point at a sane radius from the island centre.
  let rMin = Infinity, rMax = 0, sane = true;
  for (const p of pts) {
    const d = Math.hypot(p.x - ISLAND.x, p.z - ISLAND.z);
    rMin = Math.min(rMin, d); rMax = Math.max(rMax, d);
    if (!(d > ISLAND.r * 0.5 && d < ISLAND.r * 1.6)) sane = false;
  }
  ok(sane, 'all outline points at sane radius (' + rMin.toFixed(1) + '..' + rMax.toFixed(1) + ' m)');
  // Consecutive edges (incl. wrap-around) are short — a smooth loop, no jumps.
  let maxEdge = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    maxEdge = Math.max(maxEdge, Math.hypot(b.x - a.x, b.z - a.z));
  }
  ok(maxEdge < 60, 'max edge length < 60 m (got ' + maxEdge.toFixed(2) + ' m) — loop is continuous');
  // Total turning angle = ±2π for a simple closed loop.
  let turn = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const v1x = b.x - a.x, v1z = b.z - a.z;
    const v2x = c.x - b.x, v2z = c.z - b.z;
    turn += Math.atan2(v1x * v2z - v1z * v2x, v1x * v2x + v1z * v2z);
  }
  ok(near(Math.abs(turn), Math.PI * 2, 0.05), 'total turning angle = ±2π (got ' + (turn / Math.PI).toFixed(3) + 'π)');
}
{
  const pts = reefOutline(48);
  ok(pts.length === 48, 'reefOutline(48) returns 48 points (got ' + pts.length + ')');
  let sane = true;
  for (const p of pts) {
    const d = Math.hypot(p.x - REEF.x, p.z - REEF.z);
    if (!(d > REEF.r * 0.4 && d < REEF.r * 1.7)) sane = false;
  }
  ok(sane, 'all reef outline points at sane radius');
}

// ---------- island inside triangle ----------
section('island inside triangle');
{
  ok(inTriangle(ISLAND.x, ISLAND.z, 300), 'island centre inside triangle with 300 m margin');
  ok(triDist(ISLAND.x, ISLAND.z) > 300, 'island triDist > 300 (got ' + triDist(ISLAND.x, ISLAND.z).toFixed(0) + ')');
  ok(inTriangle(REEF.x, REEF.z, 300), 'reef centre inside triangle with 300 m margin');
}

// ---------- reef submerged ----------
section('reef submerged');
{
  ok(REEF.topY < 0, 'REEF.topY < 0 — highest rock tip below the waterline (got ' + REEF.topY + ')');
  // Seabed under the reef sits below the reef top, so rocks have room to stand.
  ok(heightAt(REEF.x, REEF.z) < REEF.topY, 'seabed under reef (' + heightAt(REEF.x, REEF.z).toFixed(1) + ') is below reef top (' + REEF.topY + ')');
}

// ---------- path through island blocked ----------
section('path through island blocked');
{
  // Straight line east→west through the island centre.
  let samplesInside = 0, blockedInside = 0;
  for (let dx = -ISLAND.r - 60; dx <= ISLAND.r + 60; dx += 4) {
    const x = ISLAND.x + dx, z = ISLAND.z;
    if (isInsideIsland(x, z)) { samplesInside++; if (blockedAt(x, z)) blockedInside++; }
  }
  ok(samplesInside > 0, 'line passes through the island (' + samplesInside + ' inside samples)');
  ok(blockedInside === samplesInside, 'every point inside the island is blocked (' + blockedInside + '/' + samplesInside + ')');
  ok(!blockedAt(ISLAND.x + 1000, ISLAND.z), 'point 1 km east of the island is free');
}

// ---------- path around island NOT blocked ----------
section('path around island not blocked');
{
  let allFree = true;
  for (let i = 0; i < 128; i++) {
    const th = (i / 128) * Math.PI * 2;
    const rr = coastRadius(th) + 120;
    const x = ISLAND.x + Math.cos(th) * rr, z = ISLAND.z + Math.sin(th) * rr;
    if (blockedAt(x, z)) { allFree = false; break; }
  }
  ok(allFree, 'ring at coastRadius(θ)+120 m is entirely free of collision');
}

// ---------- determinism ----------
section('determinism');
{
  ok(coastRadius(1.234) === coastRadius(1.234), 'coastRadius(1.234) identical across calls');
  ok(heightAt(3000, -735000) === heightAt(3000, -735000), 'heightAt(centre) identical across calls');
  ok(heightAt(3123.4, -734876.5) === heightAt(3123.4, -734876.5), 'heightAt(off-centre) identical across calls');
  const o1 = coastOutline(32), o2 = coastOutline(32);
  let same = o1.length === o2.length;
  for (let i = 0; same && i < o1.length; i++) same = o1[i].x === o2[i].x && o1[i].z === o2[i].z;
  ok(same, 'coastOutline(32) identical across calls');
}

// ---------- reef containment ----------
section('reef containment');
{
  ok(blockedAt(REEF.x, REEF.z), 'reef centre is blocked');
  ok(isInsideReef(REEF.x, REEF.z), 'isInsideReef(centre) true');
  ok(!blockedAt(REEF.x + 200, REEF.z), 'point 200 m from reef centre is free');
  ok(!isInsideIsland(REEF.x, REEF.z), 'reef centre is not inside the island');
}

// ---------- summary ----------
console.log('\n' + (fail === 0 ? 'ALL PASS' : 'FAILURES') + ': ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);