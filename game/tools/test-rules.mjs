// They Drown — rule tests (plan step 3: safety net). Node 22+ ESM.
// Run from game/:  node tools/test-rules.mjs [ws://localhost:8921/ws]
//
// Layer (a) PURE  — world-model invariants from shared/world.js (no server).
// Layer (b) LIVE  — ws integration against a running server. URL: argv[2] or
//                   TD_WS_URL or default ws://localhost:8921/ws. Every assertion
//                   result is printed. NOTE: L8 (name-with-'<' denied) requires
//                   the B2 server fix; before it, that assertion fails honestly.
// Exit code: 0 = all ran assertions passed (live may SKIP only if no server).
import {
  GOODS, CARGO_CAP, FACTIONS, ISLANDS, LAYERS, buyPrice, sellPrice,
  zoneAt, layerAt, pointAtWeight,
} from '../shared/world.js';
import WebSocket from 'ws';

let pass = 0, fail = 0, skipped = 0;
const ok = (cond, msg, extra = '') => {
  if (cond) { pass++; console.log(`[PASS] ${msg}`); }
  else { fail++; console.log(`[FAIL] ${msg}${extra ? ' — ' + extra : ''}`); }
};
const skip = (msg) => { skipped++; console.log(`[SKIP] ${msg}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('=== (a) PURE — shared/world.js rule tests ===\n');

// ---------- zone / layer math at fixed coordinates ----------
{
  // Crownhold (home island of corner 0) sits inside the Crown tip: layer 0, corner 0.
  const crown = ISLANDS[0];
  const zc = zoneAt(crown.x, crown.z);
  ok(zc && zc.layer === 0 && zc.corner === 0, 'Crownhold coords inside layer-0 Crown tip', JSON.stringify(zc));
  // the other two home tips.
  for (let f = 1; f <= 2; f++) {
    const p = ISLANDS[f];
    const z = zoneAt(p.x, p.z);
    ok(z && z.layer === 0 && z.corner === f, `home island ${f} inside its own layer-0 tip`, JSON.stringify(z));
  }
  // the exact layer-0 weight boundary (max corner weight 20/24 is inclusive) and one step below.
  const onEdge = pointAtWeight(0, 20 / 24);
  const below = pointAtWeight(0, 20 / 24 - 1e-4);
  const zo = zoneAt(onEdge.x, onEdge.z), zb = zoneAt(below.x, below.z);
  ok(zo && zo.layer === 0, 'corner weight exactly 20/24 → layer 0 (inclusive)', JSON.stringify(zo));
  ok(zb && zb.layer === 1 && zb.corner === 0, 'just below 20/24 → layer 1', JSON.stringify(zb));
  // center → deepest layer (14, The Drowned Eye), no corner; outside the triangle → null.
  const z0 = zoneAt(0, 0);
  ok(z0 && z0.layer === 14 && z0.corner === null, 'center (0,0) → layer 14', JSON.stringify(z0));
  ok(zoneAt(2_000_000, 0) === null, 'far outside triangle → null');
  ok(zoneAt(-1_500_000, 900_000) === null, 'far outside (SW) → null');
  // layerAt agrees with zoneAt and returns 0 outside.
  ok(layerAt(crown.x, crown.z) === 0 && layerAt(0, 0) === 14 && layerAt(2_000_000, 0) === 0,
    'layerAt: tip=0, center=14, outside=0');
  ok(LAYERS.length === 15 && LAYERS[14].name === 'The Drowned Eye', '15 layers, deepest named');
  // all 13 islands resolve to a zone.
  ok(ISLANDS.every((p) => zoneAt(p.x, p.z) !== null), 'all 13 islands inside the triangle');
}

// ---------- faction lookups ----------
{
  ok(FACTIONS.length === 3, 'three factions');
  ok(FACTIONS.every((f, i) => f.id === i && f.home === i && typeof f.glyph === 'string' && f.glyph && typeof f.name === 'string' && f.name),
    'faction id/home/glyph/name fields sane');
  ok(new Set(FACTIONS.map((f) => f.glyph)).size === 3, 'faction glyphs distinct');
  ok(FACTIONS[-1] === undefined, 'FACTIONS[-1] undefined (ports) — map.js MUST guard this (AUDIT §9.1)');
  const ports = ISLANDS.filter((p) => p.faction === -1);
  ok(ports.length === 10, '10 trade ports with faction -1', 'got ' + ports.length);
  ok(ISLANDS.filter((p) => p.faction >= 0 && p.faction <= 2).length === 3, '3 home islands faction 0..2');
}

// ---------- GOODS / prices / cargo ----------
{
  ok(GOODS.length === 16 && GOODS.every((g, i) => g.id === i && g.base > 0 && g.tier >= 1 && g.tier <= 4),
    '16 goods, id=index, base>0, tier 1..4');
  ok(CARGO_CAP === 20, 'CARGO_CAP constant is 20', 'got ' + CARGO_CAP);
  // buy price at every port: > 0 and exactly round(base × priceMod); priceMod in [0.85, 1.25].
  let badBuy = 0, badMod = 0;
  for (const isl of ISLANDS) {
    if (!(isl.priceMod >= 0.85 && isl.priceMod <= 1.25)) badMod++;
    for (const gid of isl.goods) {
      const b = buyPrice(gid, isl);
      if (!(b > 0) || b !== Math.round(GOODS[gid].base * isl.priceMod)) badBuy++;
    }
  }
  ok(badBuy === 0, 'buyPrice > 0 (and exact) for all goods at all 13 islands', badBuy + ' bad');
  ok(badMod === 0, 'priceMod within [0.85, 1.25] for all islands', badMod + ' bad');
  // sell price never decreases with depth, and selling deep strictly beats buying anywhere.
  let mono = true, deepWins = true;
  for (let gid = 0; gid < GOODS.length; gid++) {
    for (let z = 0; z < 14; z++) if (sellPrice(gid, z + 1) < sellPrice(gid, z)) mono = false;
    for (const isl of ISLANDS) if (sellPrice(gid, 14) <= buyPrice(gid, isl)) deepWins = false;
  }
  ok(mono, 'sellPrice non-decreasing in depth zone');
  ok(deepWins, 'trade loop: selling any good at layer 14 beats its buy price at any port');
  // The goods a port stocks are all within its depth tier (tier ≤ zone+1).
  ok(ISLANDS.every((isl) => Array.isArray(isl.goods) && isl.goods.length > 0 &&
    isl.goods.every((gid) => GOODS[gid].tier <= Math.min(4, isl.zone + 1))),
    'each port stocks only tiers up to zone+1');
  // Honest economics note (NOT asserted as invariant — see PROGRESS known bugs):
  // “sell < buy at same port” holds for only 8 of 172 (island, good) pairs today;
  // the economy is profitable same-port for low-priceMod islands. Rebalance = later step.
  let samePortLess = 0;
  for (const isl of ISLANDS) for (const gid of isl.goods) if (sellPrice(gid, isl.zone) < buyPrice(gid, isl)) samePortLess++;
  console.log(`       (note: sell<buy same-port today in ${samePortLess}/172 pairs — flagged in PROGRESS, not an invariant)`);
}

// ============================================================
console.log('\n=== (b) LIVE — ws integration against a running server ===\n');
const WS_URL = process.argv[2] || process.env.TD_WS_URL || 'ws://localhost:8921/ws';
const NAME1 = 'RLV' + Date.now().toString(36).toUpperCase().slice(-8); // fresh unique name, ≤16 chars

function conn() {
  const ws = new WebSocket(WS_URL);
  const msgs = [];
  ws.on('message', (raw) => {
    try { msgs.push(JSON.parse(raw.toString())); } catch { msgs.push({ t: '<unparsed>', len: raw.length }); }
  });
  return new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('open timeout')), 6000);
    ws.on('open', () => { clearTimeout(to); res({ ws, msgs }); });
    ws.on('error', (e) => { clearTimeout(to); rej(e); });
  });
}
const initOf = (msgs) => msgs.find((m) => m.t === 'init');
const deniedOf = (msgs) => msgs.find((m) => m.t === 'denied');
const snapsOf = (msgs) => msgs.filter((m) => m.t === 'snap');
const msgTexts = (msgs) => msgs.filter((m) => m.t === 'ev' && m.e && m.e.k === 'msg').map((m) => m.e.m);

// Liveness probe first — without a server the live layer honestly SKIPs (exit stays 0 only if --live was NOT requested).
const LIVE_REQUIRED = Boolean(process.argv[2] || process.env.TD_WS_URL);
let reachable = true;
try {
  const c0 = await conn();
  c0.ws.close();
} catch (e) {
  reachable = false;
  if (LIVE_REQUIRED) { fail++; console.log('[FAIL] live server unreachable at ' + WS_URL + ' — ' + e.message); }
  else skip('no ws server at ' + WS_URL + ' (start: $env:PORT=\'8921\'; node server/server.js — or pass wsUrl). ' + skipped + ' live assertions skipped.');
}

if (reachable) try {
  // L1 — fresh-name join gets init + a 64-hex token.
  {
    const { ws, msgs } = await conn();
    ws.send(JSON.stringify({ t: 'join', name: NAME1, faction: 0, token: '' }));
    await sleep(900);
    const init = initOf(msgs);
    ok(!!init && init.name === NAME1 && init.faction === 0, 'L1 fresh-name join → init with echoed name/faction', JSON.stringify(init || null).slice(0, 120));
    ok(typeof init?.tk === 'string' && init.tk.length === 64 && /^[0-9a-f]{64}$/.test(init.tk), 'L1 init carries a 64-hex join token (tk)');
    ok(snapsOf(msgs).length > 0, 'L1 snapshots flow');

    // L2 — second join on the SAME name without the token is denied (no init leaked).
    const c2 = await conn();
    c2.ws.send(JSON.stringify({ t: 'join', name: NAME1, faction: 0, token: '' }));
    await sleep(800);
    const d2 = deniedOf(c2.msgs);
    ok(!!d2 && d2.reason === 'token' && !initOf(c2.msgs), 'L2 same name, no token → denied{reason:"token"}, no init', JSON.stringify(d2 || null));
    c2.ws.close();

    // L3 — input {th:999, ru:999} is clamped: speed stays under the server cap, ship still moves.
    const CAP = 23.5; // server cap = 16 + weather.ws*0.25; ws max ≈ TEMPEST 24×1.15=27.6 → 22.9
    const iv = setInterval(() => ws.send(JSON.stringify({ t: 'input', th: 999, ru: 999 })), 100);
    await sleep(6000);
    clearInterval(iv);
    ws.send(JSON.stringify({ t: 'input', th: 0, ru: 0 }));
    const sn = snapsOf(msgs);
    let maxSp = 0, dist = 0; // path length, not net displacement — ru=999 makes it turn in circles
    for (let i = 1; i < sn.length; i++) { dist += Math.hypot(sn[i].px - sn[i - 1].px, sn[i].pz - sn[i - 1].pz); maxSp = Math.max(maxSp, sn[i].sp || 0); }
    ok(maxSp > 0 && maxSp <= CAP, 'L3 clamped input: ship speed bounded (max ' + maxSp.toFixed(1) + ' ≤ ' + CAP + ')');
    ok(dist > 12, 'L3 clamped input still sails the ship (path length ' + Math.round(dist) + ' m in 6 s)');

    // L4 — docked at spawn (Crownhold): positive buy, over-cap buy denied, non-stocked good denied.
    const s0 = snapsOf(msgs).at(-1);
    ok(s0 && s0.dk === 0, 'L4 pre: fresh spawn is docked at Crownhold (dk=0)', 'dk=' + (s0 && s0.dk));
    ws.send(JSON.stringify({ t: 'buy', g: 0, q: 5 }));
    await sleep(300);
    ok(msgTexts(msgs).some((t) => /^Bought 5×/.test(t)), 'L4 valid docked buy (5× Oak Timber) accepted');
    ws.send(JSON.stringify({ t: 'buy', g: 0, q: 25 }));
    await sleep(300);
    ok(msgTexts(msgs).some((t) => /hold is full/i.test(t)), 'L4 buy beyond cargo cap denied ("hold is full")');
    ws.send(JSON.stringify({ t: 'buy', g: 4, q: 1 })); // Spices — tier 2, not stocked at zone-0 Crownhold
    await sleep(300);
    ok(msgTexts(msgs).some((t) => /does not trade in that good/i.test(t)), 'L4 good not stocked at this port denied');

    // L5 — locked skills rejected for a fresh character (quest 0, lv 1).
    ws.send(JSON.stringify({ t: 'skill', s: 3 })); // repair: unlock 'q3'
    ws.send(JSON.stringify({ t: 'skill', s: 2 })); // broadside: unlock quest idx ≥2
    ws.send(JSON.stringify({ t: 'skill', s: 9 })); // unknown
    await sleep(400);
    const texts = msgTexts(msgs);
    ok(texts.filter((t) => /not yours yet/i.test(t)).length >= 2, 'L5 locked skills (slot 2 and 3) denied "not yours yet"');
    ok(texts.some((t) => /unknown skill/i.test(t)), 'L5 unknown skill id 9 denied');

    // L6 — sail until undocked (dk=-1), then sell is denied (dock-gated trade).
    const iv2 = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'input', th: 1, ru: 0 })); }, 100);
    let dk = s0 ? s0.dk : 0, waited = 0;
    while (dk !== -1 && waited < 75000) {
      await sleep(1000); waited += 1000;
      const last = snapsOf(msgs).at(-1);
      if (last) dk = last.dk;
    }
    clearInterval(iv2);
    ok(dk === -1, 'L6 pre: sailed out of the dock radius (dk=-1) within 75 s (waited ' + waited / 1000 + ' s)');
    if (dk === -1) {
      const before = msgTexts(msgs).length;
      ws.send(JSON.stringify({ t: 'sell', g: 0, q: 1 }));
      await sleep(400);
      const after = msgTexts(msgs).slice(before);
      ok(after.some((t) => /must be docked/i.test(t)), 'L6 sell while NOT docked denied ("must be docked")', JSON.stringify(after));
    }

    // L7 — 11 malformed JSON / binary frames must not kill the server (snaps still flow).
    const bad = [
      '{t:"input"',            // truncated JSON
      '"just a string"',       // valid JSON, not an object
      '42',                    // number
      'null',
      '[]',
      '{"t":}',                // malformed value position
      '{"t":"input","th":{},"ru":[]}', // wrong types (server coerces; must not throw)
      JSON.stringify({ t: 'fire', dx: 1e400, dz: 1e400 }), // parses to ±Infinity
      Buffer.from([0xff, 0xfe, 0x00, 0x41, 0xff]),          // binary (invalid UTF-8 JSON)
      Buffer.from([0x00, 0x01, 0x02]),                      // binary noise
      '{\'single\':\'quotes\'}', // single-quoted — invalid JSON
    ];
    const snapsBefore = snapsOf(msgs).length;
    for (const b of bad) { try { ws.send(b); } catch { /* ignore */ } await sleep(90); }
    await sleep(1500);
    const snapsAfter = snapsOf(msgs).length;
    ok(snapsAfter > snapsBefore, 'L7 server survived 11 malformed/binary frames — snapshots still flowing (' + snapsAfter + ' > ' + snapsBefore + ')');
    ok(ws.readyState === 1, 'L7 connection still open');

    // L8 — names with '<' are denied (requires the B2 server fix; AUDIT §6.1).
    // Fresh unique name (contains '<') so a stale DB row can't cause a false pass.
    const BADNAME = '<' + NAME1; // NAME1 is unique + ≤13 chars → BADNAME ≤ 16
    const c3 = await conn();
    c3.ws.send(JSON.stringify({ t: 'join', name: BADNAME, faction: 0, token: '' }));
    await sleep(800);
    const d3 = deniedOf(c3.msgs);
    ok(!!d3 && d3.reason === 'namechars' && !initOf(c3.msgs),
      'L8 join with "<" in a FRESH name is denied{reason:"namechars"}' + (d3 ? ' (got ' + d3.reason + ')' : ' — NOT DENIED (needs B2 fix)'), JSON.stringify(d3 || initOf(c3.msgs) || null).slice(0, 120));
    c3.ws.close();

    ws.close();
    await sleep(300);
  }
} catch (e) { fail++; console.log('[FAIL] live layer error (server died or connection refused): ' + e.message); }

console.log(`\n=== summary: ${pass} passed, ${fail} failed, ${skipped} skipped ===`);
process.exit(fail === 0 ? 0 : 1);