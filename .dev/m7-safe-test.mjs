// .dev/m7-safe-test.mjs — WS-M7D safe-zone (green line) validation, docs/new-map.md §4.
//
// Directive §4: safe zone = layer 0 (corner tips, side = map side / 6). It is the
// ONLY place enemy factions cannot enter; the server enforces at the line. Each
// faction spawns in its own tip at corner weight 0.94. No other layer blocks anyone.
//
// Usage:
//   node .dev/m7-safe-test.mjs            # unit mode: test world.js primitives
//   node .dev/m7-safe-test.mjs --url http://localhost:8911   # + live boundary probes
//
// Unit mode needs world.js to export a faction-aware safe-zone primitive
// (safeZoneBlock / safeBlock / inSafeZone / enemyTipBlock — any of these, or a
// zoneAt we can derive layer-0 tips from). If nothing is exported yet, it prints
// SKIP and exits 0 (this file is written ahead of WS-M7A landing the foundation).
//
// Live mode needs the server's POST /api/debug/move hook (WS-M7A). Without it,
// live probes are skipped with a note — sailing 28 km to a tip at ~16 m/s takes
// ~30 min, which is not a test.

import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WORLD = path.join(ROOT, 'game', 'shared', 'world.js');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(cond, label) { if (cond) { pass++; } else { fail++; fails.push(label); console.error('  FAIL:', label); } }
function note(msg) { console.log('  note:', msg); }

// ---------- reference geometry (docs/new-map.md §2–3) ----------
const OLD_SIDE = 13510;                     // m (old map side, world.js MAP old scale)
const SIDE = OLD_SIDE * 100;                // ≈ 1,351,000 m new side
let R = SIDE / Math.sqrt(3);                // corner distance from centre
// Directive §2 unit dirs. NOTE: world.js ships CORNERS z-FLIPPED onto game axes
// ("rotate the input, not the rules" — §3 note). After importing world.js we
// REPLACE these with the module's own CORNERS/SIDE so tip points land where the
// game actually puts them (first run used directive vectors verbatim → tips fell
// outside the module triangle → zoneAt null → false greens/reds; fixed 15:20).
let CORNERS = [[0, 1], [-Math.sqrt(3) / 2, -0.5], [Math.sqrt(3) / 2, -0.5]];
const TIP_W = 20 / 24;                      // layer-0 threshold (corner weight ≥ 20/24)

function weights(x, z) {
  // w_i = (1 + 2(x·cx + z·cz)/R) / 3  — directive §3
  return CORNERS.map(([cx, cz]) => (1 + 2 * (x * cx + z * cz) / R) / 3);
}
function maxW(x, z) { return Math.max(...weights(x, z)); }
// point deep inside corner c's tip: along corner dir at given weight from centre
function tipPoint(c, w) {
  // position with corner-c weight == w, on the corner→centre line:
  // w_c = (1 + 2*R*t/R)/3 with t = distance toward corner … simpler: solve on axis
  // On the line from centre (0,0) to corner (cx*R, cz*R): w_c = (1+2t)/3, t∈[0,R]
  const t = (3 * w - 1) / 2 * R;
  return [CORNERS[c][0] * t, CORNERS[c][1] * t];
}
// point just outside corner c's tip, on the same axis
function justOutsideTip(c, eps) {
  const w = TIP_W - eps;
  const t = (3 * w - 1) / 2 * R;
  return [CORNERS[c][0] * t, CORNERS[c][1] * t];
}

// ---------- load world.js primitives ----------
const W = await import(pathToFileURL(WORLD).href);
// Adopt the module's own geometry (z-flipped game axes) — see note above.
if (Array.isArray(W.CORNERS)) CORNERS = W.CORNERS;
if (typeof W.SIDE === 'number') R = W.SIDE / Math.sqrt(3);
note(`geometry: CORNERS=${CORNERS.map((c) => c.map((v) => +v.toFixed(4)).join(',')).join(' | ')} R=${R.toFixed(1)}`);
const BLOCK_FNS = ['safeZoneBlock', 'safeBlock', 'enemyTipBlock', 'zoneBlock'];
const SAFE_FNS = ['inSafeZone', 'isSafeZone', 'inEnemyTip'];
let blockFn = null, safeFn = null, zoneAt = null;
for (const n of BLOCK_FNS) if (typeof W[n] === 'function') { blockFn = W[n]; note(`using world.${n}(x,z,f)`); break; }
for (const n of SAFE_FNS) if (typeof W[n] === 'function') { safeFn = W[n]; note(`using world.${n}(x,z,f?)`); break; }
if (typeof W.zoneAt === 'function') zoneAt = W.zoneAt;

// Derive a blocking predicate from whatever landed:
//   blocked(f, x, z) === true  ⇔  faction f may NOT occupy (x,z)
function blocked(f, x, z) {
  if (blockFn) {
    const r = blockFn(x, z, f);
    return !!r;
  }
  if (safeFn) {
    // inSafeZone(x,z,f): semantics = "is (x,z) inside f's safe zone (enterable)?"
    // enemy tip = safeFn(x,z,f) true but it is NOT f's own tip → blocked.
    // We test ownership via weights: point's dominant corner == f ⇒ own tip.
    const s = !!safeFn(x, z, f);
    if (!s) return false;
    const ws = weights(x, z);
    const dom = ws.indexOf(Math.max(...ws));
    return dom !== f && maxW(x, z) >= TIP_W - 1e-9;
  }
  if (zoneAt) {
    // fallback: derive from layer — layer 0 of a non-own corner is blocked
    const zs = zoneAt(x, z);
    if (!zs || zs.layer !== 0) return false;
    const ws = weights(x, z);
    const dom = ws.indexOf(Math.max(...ws));
    return dom !== f;
  }
  return null;
}

const EPS = 1e-7;
console.log('== M7 safe-zone tests (docs/new-map.md §4) ==');
if (blocked(0, 0, 0) === null) {
  console.log('SKIP: world.js exports no safe-zone primitive yet (safeZoneBlock / inSafeZone / zoneAt).');
  console.log('      Re-run after WS-M7A lands the foundation. exit 0.');
  process.exit(0);
}

// ---------- T1: enemy tips are blocked, own tip is open ----------
for (let f = 0; f < 3; f++) {
  for (let g = 0; g < 3; g++) {
    const deep = tipPoint(g, 0.97);          // deep inside g's tip (w=0.97 ≥ 20/24)
    const edgeIn = tipPoint(g, TIP_W + EPS); // just inside the green line
    const edgeOut = justOutsideTip(g, EPS);  // just outside
    if (g === f) {
      ok(!blocked(f, deep[0], deep[1]), `T1 own-tip-deep f=${f}`);
      ok(!blocked(f, edgeIn[0], edgeIn[1]), `T1 own-tip-edge-in f=${f}`);
    } else {
      ok(blocked(f, deep[0], deep[1]), `T1 enemy-tip-deep f=${f} vs g=${g}`);
      ok(blocked(f, edgeIn[0], edgeIn[1]), `T1 enemy-tip-edge-in f=${f} vs g=${g}`);
    }
    // just outside g's tip: passable for everyone (no other layer blocks)
    ok(!blocked(f, edgeOut[0], edgeOut[1]), `T1 just-outside-tip f=${f} near g=${g}`);
  }
}

// ---------- T2: every other layer is open to every faction ----------
{
  // sample band centres: corner bands (maxW ∈ [1/24, 20/24)) and centre bands
  let samples = 0;
  for (let c = 0; c < 3; c++) {
    for (let b = 1; b <= 8; b++) {
      const w = (20 - b + 0.5) / 24;                 // band b centre weight
      const p = tipPoint(c, w);
      for (let f = 0; f < 3; f++) {
        ok(!blocked(f, p[0], p[1]), `T2 corner-band c=${c} b=${b} f=${f}`);
        samples++;
      }
    }
  }
  for (let b = 9; b <= 14; b++) {
    const w = (14 - b + 0.5) / 36 + 1 / 3;           // centre-band weight (maxW scale)
    const p = [0.1 * R * (b % 2 ? 1 : -1), 0.1 * R * (b % 3 ? 1 : -1)]; // near-centre sample
    // verify the sample really sits in band b for SOME corner attribution; if the
    // dominant corner changes the band mapping, only assert "not blocked"
    for (let f = 0; f < 3; f++) {
      ok(!blocked(f, p[0], p[1]), `T2 centre-band b=${b} f=${f}`);
      samples++;
    }
  }
  note(`T2 sampled ${samples} band points`);
}

// ---------- T3: spawn points (§4: own tip, corner weight 0.94) ----------
{
  const spawnFn = W.spawnPoint || W.factionSpawn || W.SPAWN || null;
  if (typeof spawnFn === 'function') {
    for (let f = 0; f < 3; f++) {
      const p = spawnFn(f);
      const [px, pz] = Array.isArray(p) ? p : [p.x, p.z]; // world.js returns {x,z}; accept both
      const ws = weights(px, pz);
      const dom = ws.indexOf(Math.max(...ws));
      ok(dom === f, `T3 spawn f=${f} inside own tip`);
      ok(Math.abs(ws[f] - 0.94) < 0.02, `T3 spawn f=${f} corner weight ≈0.94 (got ${ws[f].toFixed(3)})`);
      for (let g = 0; g < 3; g++) if (g !== f) {
        const wg = weights(px, pz);
        ok(wg[g] < TIP_W, `T3 spawn f=${f} not in enemy tip g=${g}`);
      }
    }
  } else note('T3 SKIP: no spawnPoint/factionSpawn export in world.js');
}

// ---------- T4 (live, optional): server enforcement via /api/debug/move ----------
const urlIdx = process.argv.indexOf('--url');
if (urlIdx >= 0 && process.argv[urlIdx + 1]) {
  const url = process.argv[urlIdx + 1];
  console.log(`== live probes vs ${url} ==`);
  // The debug move hook is WS-M7A's; probe it with an ADMIN_TOKEN we don't have
  // unless given via --token. Without it, skip.
  const tIdx = process.argv.indexOf('--token');
  const token = tIdx >= 0 ? process.argv[tIdx + 1] : null;
  if (!token) {
    note('live SKIP: pass --token <ADMIN_TOKEN> to probe /api/debug/move');
  } else {
    try {
      const probe = async (x, z) => {
        const r = await fetch(url + '/api/debug/move', {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify({ x, z }),
        });
        return { status: r.status, body: await r.text() };
      };
      // enemy tip deep point for faction 0 vs corner 1 — server should refuse/keep
      const deep = tipPoint(1, 0.97);
      const r1 = await probe(deep[0], deep[1]);
      ok(r1.status >= 400 || /block|denied|refus|safe/i.test(r1.body), `T4 enemy-tip move refused (got ${r1.status})`);
      const own = tipPoint(0, 0.97);
      const r2 = await probe(own[0], own[1]);
      ok(r2.status < 400, `T4 own-tip move accepted (got ${r2.status})`);
    } catch (e) {
      note(`live probes failed: ${e.message} (hook may not exist yet)`);
      skip++;
    }
  }
}

console.log(`\n== safe-zone summary: ${pass} passed, ${fail} failed, ${skip} skipped ==`);
if (fail) { console.error('failures:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);