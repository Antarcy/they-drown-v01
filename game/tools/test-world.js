// They Drown — M7 world-model unit tests (docs/new-map.md).
// Run:  node tools/test-world.js   (from the game/ directory)
// Verifies the corner-weight zone math, the 15-layer table, scaled islands /
// ports / rocks, and the safe-tip enforcement helpers.
import {
  MAP, MAP_SCALE, SIDE, CORNERS, VERTS, ISLANDS, LAYERS,
  zoneAt, layerAt, pointAtWeight, inSanctuary, isSafe, safeZoneBlock, rocks,
} from '../shared/world.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  FAIL:', msg); } };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const section = (s) => console.log('\n== ' + s + ' ==');

// ---------- scale + constants ----------
section('scale + constants');
ok(MAP_SCALE === 100, 'MAP_SCALE is 100');
ok(near(MAP.R, 780000, 1), 'MAP.R = 780,000 (got ' + MAP.R + ')');
ok(near(SIDE, 7800 * Math.sqrt(3) * 100, 1), 'SIDE = 7800·√3·100');
ok(near(SIDE / Math.sqrt(3), MAP.R, 1), 'SIDE/√3 = R');
ok(CORNERS.length === 3, 'CORNERS has 3 entries');
ok(near(CORNERS[0][0], 0) && near(CORNERS[0][1], -1), 'corner 0 = Crown (north, z−)');
ok(near(CORNERS[1][0], -Math.sqrt(3) / 2) && near(CORNERS[1][1], 0.5), 'corner 1 = Company (SW)');
ok(near(CORNERS[2][0], Math.sqrt(3) / 2) && near(CORNERS[2][1], 0.5), 'corner 2 = Choir (SE)');
// VERTS derived from CORNERS·R
for (let i = 0; i < 3; i++) {
  ok(near(VERTS[i].x, CORNERS[i][0] * MAP.R, 1e-6) && near(VERTS[i].z, CORNERS[i][1] * MAP.R, 1e-6),
    'VERTS[' + i + '] = CORNERS[' + i + ']·R');
}

// ---------- zoneAt: corner weights ----------
section('zoneAt — corner weights');
// A point on corner→center line at weight w must report that corner + layer.
for (const c of [0, 1, 2]) {
  const p = pointAtWeight(c, 0.96);
  const zn = zoneAt(p.x, p.z);
  ok(zn && zn.layer === 0 && zn.corner === c, 'w=0.96 at corner ' + c + ' → layer 0 corner ' + c + ' (got ' + JSON.stringify(zn) + ')');
}
// Deep in a corner band (w ≈ 0.6 → layer 20-floor(0.6*24)=20-14=6)
{
  const p = pointAtWeight(0, 0.6);
  const zn = zoneAt(p.x, p.z);
  ok(zn && zn.layer === 6 && zn.corner === 0, 'w=0.6 at corner 0 → layer 6 (got ' + JSON.stringify(zn) + ')');
}
// Center → layer 14, corner null
{
  const zn = zoneAt(0, 0);
  ok(zn && zn.layer === 14 && zn.corner === null, 'center → layer 14 corner null (got ' + JSON.stringify(zn) + ')');
}
// Outside the triangle → null
ok(zoneAt(2000000, 0) === null, 'far outside → null');
ok(zoneAt(-1500000, 900000) === null, 'outside (SW far) → null');

// ---------- zoneAt: layer coverage + monotonicity ----------
section('zoneAt — coverage');
{
  // Walk corner 0 → center; the layer number should rise 0 → 14 (non-decreasing).
  let prev = -1;
  let mono = true;
  for (let w = 0.99; w >= 0.34; w -= 0.01) {
    const p = pointAtWeight(0, w);
    const zn = zoneAt(p.x, p.z);
    if (!zn) { mono = false; break; }
    if (zn.layer < prev) mono = false; // layer number must not drop toward center
    prev = zn.layer;
  }
  ok(mono, 'layer 0→center is non-decreasing along corner line');
}
{
  // Every layer 0..14 must be reachable somewhere.
  const seen = new Set();
  for (let c = 0; c < 3; c++) {
    for (let w = 0.99; w >= 0.0; w -= 0.005) {
      const p = pointAtWeight(c, w);
      const zn = zoneAt(p.x, p.z);
      if (zn) seen.add(zn.layer);
    }
  }
  // center sweep
  for (let r = 0; r <= 390000; r += 5000) {
    for (let a = 0; a < Math.PI * 2; a += 0.2) {
      const zn = zoneAt(Math.cos(a) * r, Math.sin(a) * r);
      if (zn) seen.add(zn.layer);
    }
  }
  let all = true;
  for (let L = 0; L <= 14; L++) if (!seen.has(L)) { all = false; console.error('  layer ' + L + ' unreachable'); }
  ok(all, 'all 15 layers reachable');
}

// ---------- LAYERS table ----------
section('LAYERS table');
ok(LAYERS.length === 15, 'LAYERS.length = 15');
ok(LAYERS[0].min === undefined, 'LAYERS[0].min undefined (map.js HAS_M7 gate)');
ok(LAYERS[0].safe === true, 'layer 0 is safe');
ok(LAYERS.slice(1).every((l) => l.safe === false), 'layers 1–14 are not safe');
ok(LAYERS[0].name === 'The Shallows', 'layer 0 name');
ok(LAYERS[14].name === 'The Drowned Eye', 'layer 14 name');
ok(LAYERS[0].pveLv[0] === 1, 'layer 0 pveLv starts at 1');
ok(LAYERS[14].pveLv[0] === 50, 'layer 14 pveLv starts at 50 (MAX_LEVEL)');
ok(near(LAYERS[0].loot, 1), 'layer 0 loot = 1');
ok(near(LAYERS[14].loot, 4.5, 0.01), 'layer 14 loot = 4.5');
ok(LAYERS.every((l, i) => l.id === i), 'layer ids are 0..14');
ok(LAYERS.every((l) => typeof l.key === 'string' && l.key.length > 0), 'every layer has a key');

// ---------- layerAt agrees with zoneAt ----------
section('layerAt ↔ zoneAt');
{
  let agree = true;
  for (let i = 0; i < 400; i++) {
    const x = (Math.random() - 0.5) * 2200000, z = (Math.random() - 0.5) * 2200000;
    const zn = zoneAt(x, z);
    const la = layerAt(x, z);
    if (zn === null) { if (la !== 0) agree = false; }
    else if (la !== zn.layer) agree = false;
  }
  ok(agree, 'layerAt matches zoneAt (outside → 0)');
}

// ---------- islands + ports scaled ----------
section('islands + ports');
ok(ISLANDS.length === 13, '13 islands (3 home + 10 ports), got ' + ISLANDS.length);
{
  // Home islands sit ~738,000 from center, inside their safe tip (layer 0).
  for (let f = 0; f < 3; f++) {
    const p = ISLANDS[f];
    const d = Math.hypot(p.x, p.z);
    ok(near(d, 738000, 500), 'home island ' + f + ' ~738,000 from center (got ' + Math.round(d) + ')');
    ok(p.faction === f, 'home island ' + f + ' faction = ' + f);
    const zn = zoneAt(p.x, p.z);
    ok(zn && zn.layer === 0 && zn.corner === f, 'home island ' + f + ' inside its own safe tip');
    ok(p.zone === 0, 'home island ' + f + ' zone = 0');
  }
}
{
  // Ports: faction -1, have a zone 0..14, goods + priceMod attached.
  const ports = ISLANDS.filter((p) => p.faction === -1);
  ok(ports.length === 10, '10 trade ports');
  ok(ports.every((p) => Number.isInteger(p.zone) && p.zone >= 0 && p.zone <= 14), 'ports have zone 0..14');
  ok(ports.every((p) => Array.isArray(p.goods) && p.goods.length > 0), 'ports stock goods');
  ok(ports.every((p) => typeof p.priceMod === 'number' && p.priceMod >= 0.85 && p.priceMod <= 1.26), 'ports have priceMod');
  // Ports should spread across several layers (not all in one).
  const zones = new Set(ports.map((p) => p.zone));
  ok(zones.size >= 3, 'ports spread across ≥3 layers (got ' + [...zones].sort((a, b) => a - b).join(',') + ')');
}
{
  // All islands inside the triangle.
  ok(ISLANDS.every((p) => zoneAt(p.x, p.z) !== null), 'every island inside the triangle');
}

// ---------- safe-tip enforcement ----------
section('safe-tip enforcement');
{
  // inSanctuary true inside any tip, false in the middle / open water.
  ok(inSanctuary(pointAtWeight(0, 0.9).x, pointAtWeight(0, 0.9).z) === true, 'inSanctuary true in a tip');
  ok(inSanctuary(0, 0) === false, 'inSanctuary false at center');
  ok(isSafe(pointAtWeight(1, 0.9).x, pointAtWeight(1, 0.9).z) === true, 'isSafe aliases inSanctuary');
}
{
  // safeZoneBlock: own tip passable, other tips blocked, open water passable.
  const own = pointAtWeight(0, 0.9);
  ok(safeZoneBlock(own.x, own.z, 0) === false, 'faction 0 in own tip → passable');
  const other = pointAtWeight(1, 0.9);
  ok(safeZoneBlock(other.x, other.z, 0) === true, 'faction 0 in Company tip → blocked');
  ok(safeZoneBlock(other.x, other.z, 1) === false, 'faction 1 in Company tip → passable');
  ok(safeZoneBlock(0, 0, 2) === false, 'faction 2 at center → passable');
  // Every faction: own tip passable, the other two blocked.
  let allOk = true;
  for (let f = 0; f < 3; f++) {
    for (let c = 0; c < 3; c++) {
      const p = pointAtWeight(c, 0.9);
      const blocked = safeZoneBlock(p.x, p.z, f);
      if (c === f && blocked) allOk = false;
      if (c !== f && !blocked) allOk = false;
    }
  }
  ok(allOk, 'safeZoneBlock blocks exactly the two foreign tips for every faction');
}

// ---------- rocks ----------
section('rocks');
{
  const R = rocks();
  ok(Array.isArray(R) && R.length > 0, 'rocks() returns a non-empty list (got ' + R.length + ')');
  ok(R.length < 320 * MAP_SCALE, 'rocks() prunes some (got ' + R.length + ' of 32000)');
  ok(R.every((r) => zoneAt(r.x, r.z) !== null), 'every rock inside the triangle');
  ok(R.every((r) => !inSanctuary(r.x, r.z)), 'no rocks inside safe tips');
  ok(R.every((r) => r.r > 0), 'rocks have positive radius');
}

// ---------- summary ----------
console.log('\n' + (fail === 0 ? 'ALL PASS' : 'FAILURES') + ': ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);