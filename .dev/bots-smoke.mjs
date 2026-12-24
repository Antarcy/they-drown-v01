// THROWAWAY smoke-test harness for They Drown server (reef / sanctuary / economy / elites / combat)
// Run from repo root:  node .dev/bots-smoke.mjs
import { ISLANDS, REEF, reefOpenings } from '../game/shared/world.js';

const URL = 'ws://localhost:8901/ws';
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
const angDist = (a, b) => { let d = Math.abs(a - b); return d > Math.PI ? 2 * Math.PI - d : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const log = (...a) => console.log(`[+${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);

// ---------- results ----------
const results = [];
const test = (name, pass, detail = '') => { results.push({ name, pass, detail }); log(pass ? 'PASS' : 'FAIL', '-', name, detail); };

// ---------- bot ----------
class Bot {
  constructor(name, faction) {
    this.name = name; this.faction = faction;
    this.ws = null; this.id = null; this.snap = null; this.inited = false;
    this.msgs = [];       // ev payloads
    this.zoneHints = 0; this.lootEvents = 0; this.sunk = 0; this.hits = 0;
    this.maxDistFromHome = 0; this.crossedReef = false; this.crossAng = null; this.prevDist = 0;
    this.eliteSeen = null;
    this.goal = null;     // {x,z} steer target
    this.fighting = false;
  }
  connect() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(URL);
      this.ws.onopen = () => { this.ws.send(JSON.stringify({ t: 'join', name: this.name, faction: this.faction })); res(); };
      this.ws.onerror = (e) => rej(e);
      this.ws.onmessage = (ev) => this.onMsg(JSON.parse(ev.data));
      setTimeout(() => (this.inited ? res() : rej(new Error('init timeout'))), 5000);
    });
  }
  onMsg(m) {
    if (m.t === 'init') { this.id = m.id; this.inited = true; return; }
    if (m.t === 'snap') {
      this.snap = m;
      const isl = ISLANDS[this.faction];
      const d = Math.hypot(m.px - isl.x, m.pz - isl.z);
      this.maxDistFromHome = Math.max(this.maxDistFromHome, d);
      // reef crossing detection
      if (!this.crossedReef && this.prevDist < REEF.r + REEF.half + 10 && d > REEF.r + REEF.half + 10) {
        this.crossedReef = true;
        this.crossAng = Math.atan2(m.pz - isl.z, m.px - isl.x);
      }
      this.prevDist = d;
      for (const e of m.s) if (e.el === 1 && !this.eliteSeen) this.eliteSeen = e;
      return;
    }
    if (m.t === 'ev') {
      const e = m.e;
      this.msgs.push(e);
      if (e.k === 'zone' && /reef blocks/i.test(e.m || '')) this.zoneHints++;
      if (e.k === 'loot') this.lootEvents++;
      if (e.k === 'sunk' && e.m) this.sunk++;
      if (e.k === 'hit') this.hits++;
    }
  }
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  steerTo(x, z, th = 1) {
    if (!this.snap) return Infinity;
    const dx = x - this.snap.px, dz = z - this.snap.pz;
    const dist = Math.hypot(dx, dz);
    const desired = Math.atan2(dx, dz);
    const err = angDiff(desired, this.snap.h);
    this.send({ t: 'input', th: dist < 60 ? 0 : th, ru: Math.max(-1, Math.min(1, err * 2)) });
    return dist;
  }
  // combat: close on the nearest enemy, then beam-on and fire
  combat() {
    if (!this.snap) return;
    let best = null, bd = 1e9;
    for (const e of this.snap.s) {
      if (e.ty === 0) continue; // players
      const d = Math.hypot(e.x - this.snap.px, e.z - this.snap.pz);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) { this.send({ t: 'input', th: 0.3, ru: 0.2 }); return; }
    if (bd > 230) { this.steerTo(best.x, best.z, 1); return; } // close the distance
    const dx = best.x - this.snap.px, dz = best.z - this.snap.pz;
    const aim = Math.atan2(dx, dz);
    const sideA = aim + Math.PI / 2, sideB = aim - Math.PI / 2;
    const desired = Math.abs(angDiff(sideA, this.snap.h)) < Math.abs(angDiff(sideB, this.snap.h)) ? sideA : sideB;
    const err = angDiff(desired, this.snap.h);
    if (Math.abs(err) < 0.22) {
      const L = Math.hypot(dx, dz) || 1;
      this.send({ t: 'fire', dx: dx / L, dz: dz / L });
    }
    this.send({ t: 'input', th: 0.2, ru: Math.max(-1, Math.min(1, err * 2)) });
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

// deterministic point at triDist d on edge e at fraction f (portAt-style, mirrors server)
function bandPoint(d, e, f) {
  const V = [{ x: 0, z: -7800 }, { x: -7800 * 0.8660254, z: 3900 }, { x: 7800 * 0.8660254, z: 3900 }];
  const k = (3900 - d) / 3900;
  const a = { x: V[e].x * k, z: V[e].z * k };
  const b = { x: V[(e + 1) % 3].x * k, z: V[(e + 1) % 3].z * k };
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
}
const ELITE0 = bandPoint(487, 0, 0.25); // Reef Captain (zone 0)

// gap target for a faction: point beyond the ring along the centroid-facing opening
function gapTarget(f, beyond = 1300) {
  const p = ISLANDS[f];
  const [a0] = reefOpenings(f);
  return { x: p.x + Math.cos(a0) * beyond, z: p.z + Math.sin(a0) * beyond };
}

async function main() {
  const tag = Math.random().toString(36).slice(2, 6);
  // factions: bot0 f0 (trader) · bot1 f1 (reef ram) · bot2 f2 (cargo-cap test) · bot3 f0 (gap+combat+elite) · bot4 f1 (gap+combat) · bot5 f2 (gap+combat)
  const bots = [];
  const facs = [0, 1, 2, 0, 1, 2];
  for (let i = 0; i < 6; i++) bots.push(new Bot(`Smoke${i}${tag}`, facs[i]));

  // ---- 1. join ----
  for (const b of bots) await b.connect();
  await sleep(1500);
  test('6 bots join + init', bots.every((b) => b.inited && b.id != null), `ids: ${bots.map((b) => b.id).join(',')}`);
  await sleep(1500);
  test('all bots receiving snaps', bots.every((b) => b.snap));

  // ---- 2. snapshot fields ----
  const s = bots[0].snap;
  const snapOk = s && typeof s.co === 'number' && Array.isArray(s.cg) && typeof s.dk === 'number'
    && 'ly' in s && 'q' in s && 'sk' in s && 'au' in s && 'hp' in s && 'xp' in s && 'loot' in s;
  test('snap has co/cg/dk + legacy fields', snapOk, s ? `co=${s.co} cg=${JSON.stringify(s.cg)} dk=${s.dk} ly=${s.ly}` : 'no snap');
  test('bot0 starts docked at starter island (dk=0)', s && s.dk === 0, `dk=${s && s.dk}`);

  // ---- 3. economy on bot0 (docked at Crownhold, zone 0 → stocks goods 0-3) ----
  const b0 = bots[0];
  const coins0 = b0.snap.co;
  b0.send({ t: 'buy', g: 0, q: 5 }); // Oak Timber
  await sleep(400);
  const boughtMsg = b0.msgs.find((e) => e.k === 'msg' && /Bought 5×/.test(e.m || ''));
  const snapAfterBuy = b0.snap;
  test('buy 5× Oak Timber succeeds', !!boughtMsg && snapAfterBuy.co === coins0 - 50 && JSON.stringify(snapAfterBuy.cg) === '[[0,5]]',
    `msg=${boughtMsg && boughtMsg.m} co ${coins0}→${snapAfterBuy.co} cg=${JSON.stringify(snapAfterBuy.cg)}`);
  b0.send({ t: 'sell', g: 0, q: 2 });
  await sleep(400);
  const soldMsg = b0.msgs.find((e) => e.k === 'msg' && /Sold 2×/.test(e.m || ''));
  test('sell 2× Oak Timber succeeds', !!soldMsg && b0.snap.co === snapAfterBuy.co + 24 && JSON.stringify(b0.snap.cg) === '[[0,3]]',
    `msg=${soldMsg && soldMsg.m} co=${b0.snap.co} cg=${JSON.stringify(b0.snap.cg)}`);
  b0.send({ t: 'buy', g: 12, q: 1 }); // Black Pearls — tier 4, not stocked at a zone-0 island
  await sleep(400);
  const badGood = b0.msgs.find((e) => e.k === 'msg' && /does not trade/.test(e.m || ''));
  test('buy unstocked good rejected', !!badGood, badGood && badGood.m);
  b0.send({ t: 'buy', g: 0, q: 0 });
  await sleep(300);
  const badReq = b0.msgs.filter((e) => e.k === 'msg' && /Bad trade request/.test(e.m || '')).length;
  test('buy q=0 rejected', badReq >= 1);
  // cargo cap on bot0 (Crownhold, 10c/unit): hold has 3 boxes + 174 coins → buy 17 more (170c) to fill, then +1 must hit the cap
  b0.send({ t: 'buy', g: 0, q: 17 });
  await sleep(400);
  const fillMsg = b0.msgs.find((e) => e.k === 'msg' && /Bought 17×/.test(e.m || ''));
  b0.send({ t: 'buy', g: 0, q: 1 });
  await sleep(400);
  const capMsg = b0.msgs.find((e) => e.k === 'msg' && /hold is full/.test(e.m || ''));
  test('cargo cap enforced (20 in hold, +1 rejected)', !!fillMsg && !!capMsg, `fill=${fillMsg && fillMsg.m} cap=${capMsg && capMsg.m}`);

  // ---- 4. reef ram: bot1 (faction 1) rams the ring at a0+0.45 (blocked angle, stays in-map,
  // contact is near-radial so the ship gets fully stuck and the hint fires) ----
  const b1 = bots[1];
  const isl1 = ISLANDS[1];
  const [a01] = reefOpenings(1);
  const ramAng = a01 + 0.45;
  b1.goal = { x: isl1.x + Math.cos(ramAng) * 1400, z: isl1.z + Math.sin(ramAng) * 1400 };
  log('bot1 ramming reef at angle', ramAng.toFixed(2), 'from', isl1.name);

  // ---- 5. gap crossings: bots 3/4/5 sail through their faction's centroid-facing opening ----
  bots[3].goal = gapTarget(0);
  bots[4].goal = gapTarget(1);
  bots[5].goal = gapTarget(2);
  log('bots 3/4/5 heading for reef openings (factions 0/1/2)');

  // ---- drive loop ----
  const drive = setInterval(() => {
    for (const b of bots) {
      if (b === b0 || b === bots[2]) { b.send({ t: 'input', th: 0, ru: 0 }); continue; } // traders stay docked
      if (b.fighting) { b.combat(); continue; }
      if (b.goal) {
        const d = b.steerTo(b.goal.x, b.goal.z);
        if (d < 80) { b.goal = null; b.send({ t: 'input', th: 0, ru: 0 }); }
      }
    }
  }, 200);

  // wait for the ram bot to reach the band (or timeout) — ships average ~5 m/s
  // through wind, so 672 m to the band needs ~130 s; give 175 s
  const ramDeadline = Date.now() + 175000;
  let ramDone = false;
  while (Date.now() < ramDeadline) {
    const d = Math.hypot(b1.snap.px - isl1.x, b1.snap.pz - isl1.z);
    if (d > REEF.r - REEF.half - 60) { ramDone = true; break; }
    await sleep(500);
  }
  await sleep(6000); // keep pushing into the reef
  const d1 = Math.hypot(b1.snap.px - isl1.x, b1.snap.pz - isl1.z);
  test('reef ram: bot reached the reef band', ramDone && d1 > REEF.r - REEF.half - 80, `dist=${d1.toFixed(0)}m (band ${REEF.r - REEF.half}-${REEF.r + REEF.half})`);
  test('reef ram: bot NEVER crossed the band', b1.maxDistFromHome < REEF.r + REEF.half + 30, `maxDist=${b1.maxDistFromHome.toFixed(0)}m`);
  test('reef ram: hint "reef blocks the way" sent', b1.zoneHints >= 1, `hints=${b1.zoneHints}`);
  b1.goal = null; b1.send({ t: 'input', th: 0, ru: 0 });

  // wait for gap crossings (bots 3/4/5), budget 160s
  const crossDeadline = Date.now() + 160000;
  while (Date.now() < crossDeadline && !bots.slice(3).some((b) => b.crossedReef)) await sleep(1000);
  const crosser = bots.slice(3).find((b) => b.crossedReef);
  test('reef opening: bot sailed THROUGH an opening', !!crosser,
    crosser ? `${crosser.name} crossed at angle ${crosser.crossAng.toFixed(2)}` : 'nobody crossed in 160s');
  if (crosser) {
    const gaps = reefOpenings(crosser.faction);
    const nearGap = gaps.some((g) => angDist(crosser.crossAng, g) < REEF.gapHalf + 0.08);
    test('crossing happened at a reef opening angle', nearGap, `crossAng=${crosser.crossAng.toFixed(2)} gaps=${gaps.map((g) => g.toFixed(2))}`);
  }

  // ---- 6. combat: crossing bots fight whatever spawns (layer-0 pool: wanderer/corsair) ----
  for (const b of bots.slice(3)) { b.goal = null; b.fighting = true; }
  log('combat phase: bots 3/4/5 engaging spawns');
  const combatDeadline = Date.now() + 180000;
  while (Date.now() < combatDeadline) {
    const loot = bots.slice(3).reduce((n, b) => n + b.lootEvents, 0);
    if (loot >= 2) break;
    await sleep(1000);
  }
  const lootTotal = bots.slice(3).reduce((n, b) => n + b.lootEvents, 0);
  const hitsTotal = bots.slice(3).reduce((n, b) => n + b.hits, 0);
  test('combat: bots damaged enemies', hitsTotal > 0, `hit events=${hitsTotal}`);
  test('combat: at least 2 kills (loot events)', lootTotal >= 2, `loot events=${lootTotal}, sunk=${bots.slice(3).map((b) => b.sunk).join('/')}`);
  for (const b of bots.slice(3)) b.fighting = false;

  // ---- 7. elite: bot3 detours to the Reef Captain. The direct line from the
  // respawn point crosses the reef ring at a BLOCKED angle, so route via the
  // centroid-facing gap while inside the ring, and fight off pursuers en route. ----
  const b3 = bots[3];
  const gapExit = { x: ISLANDS[0].x, z: ISLANDS[0].z + REEF.r + 200 }; // straight out through the centroid gap
  log('bot3 detouring to Reef Captain at', ELITE0.x.toFixed(0), ELITE0.z.toFixed(0));
  const eliteDeadline = Date.now() + 420000;
  let lastLog = 0;
  while (Date.now() < eliteDeadline) {
    if (b3.eliteSeen) break;
    if (!b3.snap) { await sleep(500); continue; }
    // self-defense: engage nearby pursuers, disengage when clear
    let nd = 1e9;
    for (const e of b3.snap.s) { if (e.ty === 0) continue; const d = Math.hypot(e.x - b3.snap.px, e.z - b3.snap.pz); if (d < nd) nd = d; }
    if (nd < 260) b3.fighting = true; else if (nd > 420) b3.fighting = false;
    if (!b3.fighting) {
      const dHome = Math.hypot(b3.snap.px - ISLANDS[0].x, b3.snap.pz - ISLANDS[0].z);
      b3.goal = dHome < REEF.r + REEF.half + 150 ? gapExit : ELITE0;
    }
    if (Date.now() - lastLog > 20000) {
      lastLog = Date.now();
      const d = Math.hypot(b3.snap.px - ELITE0.x, b3.snap.pz - ELITE0.z);
      log('  elite phase: bot3 is', d.toFixed(0), 'm from Reef Captain', b3.fighting ? '(fighting)' : '', 'sunk=' + b3.sunk);
    }
    await sleep(1000);
  }
  test('elite: Reef Captain visible in snapshot with el:1 + en', !!b3.eliteSeen && b3.eliteSeen.en === 'Reef Captain' && b3.eliteSeen.el === 1,
    b3.eliteSeen ? JSON.stringify({ en: b3.eliteSeen.en, el: b3.eliteSeen.el, hp: b3.eliteSeen.hp, hm: b3.eliteSeen.hm, lv: b3.eliteSeen.lv }) : 'not seen in 280s');
  if (b3.eliteSeen) test('elite stats: hp ×5 (corsair 55→275), lv = zone pveLv[1] = 3', b3.eliteSeen.hm === 275 && b3.eliteSeen.lv === 3, `hm=${b3.eliteSeen.hm} lv=${b3.eliteSeen.lv}`);

  clearInterval(drive);
  // ---- summary ----
  const passed = results.filter((r) => r.pass).length;
  console.log('\n================ SMOKE SUMMARY ================');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
  console.log(`==============================================`);
  console.log(`${passed}/${results.length} passed`);
  for (const b of bots) b.close();
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(2); });