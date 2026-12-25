// game/tools/bots/bughunt.mjs — WS-M7D fleet BUG-HUNT harness (M7 validation).
//
// Usage:
//   node game/tools/bots/bughunt.mjs [--url http://localhost:8911] [--bots 30]
//        [--seconds 120] [--stagger 200] [--max 200] [--quiet] [--voyage]
//        [--spawn [--port 8911] [--tdb .dev/m7-fleet-db/game.db]]
//
//   --voyage : long-run mode for directive §8 "memory stays stable during a long
//        voyage" — default 1800 s, samples {ts, rssMB, active, snaps/s, anoms}
//        every 30 s into .dev/m7-voyage-samples.jsonl (append). Bots keep their
//        randomized missions so they actually cross chunks.
//
//   --spawn : start our OWN server (node game/server/server.js) instead of
//             --url. REQUIRES the server to support the TD_DB env override —
//             this harness REFUSES to spawn a server that would write
//             game/game.db (studio rule: never touch the shared DB / 8907).
//             Server logs are piped to .dev/m7-fleet-server.log and quoted in
//             journal findings.
//
// What it does (M7-PLAN WS-M7D item 2):
//   N staggered bots (default 30 — AGENTS.md: many bots, never one) register /
//   login through an AuthGate (server rate limit: 10 auth req/60s per IP;
//   REJECTED requests consume the window too, so we pace under the limit),
//   fetch a ticket, join over ws, then run a randomized mission loop:
//     sail (random in-triangle waypoints) · engage nearest hostile + fire
//     cannons · trade when docked (buy/sell/upgrade) · rogue (random heading,
//     skills). Modes swap every 10–30 s.
//   Per-bot anomaly detection: errors, snapshot rate (server is 15 Hz),
//   snap gaps, position-jump desync, hp anomalies, stuck detection, message
//   events. Findings go to a SHARED journal appended to docs/M7-TEST-REPORT.md
//   under "## Bughunt journal (auto)" (deduped per category+bot) plus
//   .dev/m7-bughunt-findings.json and game/tools/bots/last-bughunt.json.
//
// Protocol facts verified in game/server/server.js (2026-12-25):
//   C→S: {t:'join'} {t:'input',th,ru} {t:'fire',dx,dz,side,cannon} {t:'skill',s}
//        {t:'buy',g,q} (L438/466) {t:'sell',g,q} (L439/484) {t:'upgrade',up} (L440/502)
//        {t:'cannon',i} {t:'auto',on}
//   S→C: {t:'init'} {t:'snap', s,px,pz,h,sp,hp,xp,loot,q,sk,au,ly,co,cg,dk,up} (L971)
//        {t:'ev', e:{k:'msg'|'prices'|'upg'|'hit'|'mhit'|'eshot'|'sink'|'loot'|'lvl'|'quest'|...}}
//        {t:'weath'}
//   Trade refusals arrive as {k:'msg'} events (L469-476, 487-490, 504-510) —
//   expected harness noise, counted but not journaled.
//   Rate limit: 100 msgs/s per connection (server.js ~L295); auth 10/60s per IP
//   per route (auth.js sliding window — rejected requests also consume it).
//   Max ship speed ≈ 16 m/s base (server.js:889) × weather/sails, +40% Full
//   Sail → desync threshold uses 45 m/s headroom.
//
// `ws` resolves from game/node_modules (game/package.json "type":"module").

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { Bot } from './bot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');           // project root
const REPORT = path.join(ROOT, 'docs', 'M7-TEST-REPORT.md');
const FINDINGS = path.join(ROOT, '.dev', 'm7-bughunt-findings.json');
const SRVLOG = path.join(ROOT, '.dev', 'm7-fleet-server.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- args ----------
function parseArgs(argv) {
  const o = { url: 'http://localhost:8911', bots: 30, seconds: 120, stagger: 200, max: 200, quiet: false, spawn: false, voyage: false, port: 8911, tdb: path.join(ROOT, '.dev', 'm7-fleet-db', 'game.db') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const next = () => argv[++i];
    if (a === '--url') o.url = next();
    else if (a === '--bots') o.bots = Math.max(1, +next() || 1);
    else if (a === '--seconds') o.seconds = Math.max(5, +next() || 1);
    else if (a === '--stagger') o.stagger = Math.max(0, +next() || 0);
    else if (a === '--max') o.max = Math.max(1, +next() || 200);
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--voyage') { o.voyage = true; if (o.seconds === 120) o.seconds = 1800; }
    else if (a === '--spawn') o.spawn = true;
    else if (a === '--port') o.port = +next();
    else if (a === '--tdb') o.tdb = next();
    else { console.error('unknown arg:', a); process.exit(2); }
  }
  return o;
}
const opts = parseArgs(process.argv.slice(2));
const tag = Math.random().toString(36).slice(2, 6);
const t0 = Date.now();

// ---------- geometry fallback (world.js is being rewritten in parallel) ----------
let inTriangleFn = null, R_WORLD = 780000; // new-scale circumradius (SIDE ≈ 1.351e6 m)
try {
  const w = await import('../../shared/world.js');
  if (typeof w.inTriangle === 'function') inTriangleFn = w.inTriangle;
  if (w.MAP && w.MAP.R) R_WORLD = w.MAP.R;
} catch { /* keep fallback */ }
const FALLBACK_CORNERS = [[0, 1], [-Math.sqrt(3) / 2, -0.5], [Math.sqrt(3) / 2, -0.5]];
function randomWaypoint() {
  for (let tries = 0; tries < 20; tries++) {
    // random barycentric point, shrunk 10% toward the centroid (stay off edges)
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    let x, z;
    if (!inTriangleFn) {
      // barycentric: P = (1-u-v)A + uB + vC, shrunk 10% toward the centroid
      const [a, b, c] = FALLBACK_CORNERS.map(([cx, cz]) => [cx * R_WORLD, cz * R_WORLD]);
      x = ((1 - u - v) * a[0] + u * b[0] + v * c[0]) * 0.9;
      z = ((1 - u - v) * a[1] + u * b[1] + v * c[1]) * 0.9;
    } else {
      x = (Math.random() * 2 - 1) * R_WORLD; z = (Math.random() * 2 - 1) * R_WORLD;
      if (!inTriangleFn(x, z, 500)) continue;
    }
    if (inTriangleFn) { if (inTriangleFn(x, z, 500)) return [x, z]; continue; }
    return [x, z];
  }
  return [0, 0];
}

// ---------- shared bug journal ----------
// Append-only under a fixed heading in docs/M7-TEST-REPORT.md. Dedupe: first
// occurrence of `category|bot` is written in full; repeats only bump a counter
// (summary line every 25) so the report can never explode.
const JOURNAL_HEADING = '## Bughunt journal (auto)';
const journal = {
  repeats: new Map(),          // key -> count
  entries: [],                 // machine-readable
  maxFull: 150,
  fullCount: 0,
  ensureHeading() {
    try {
      if (!fs.existsSync(REPORT)) fs.writeFileSync(REPORT, '# M7 TEST REPORT\n\n' + JOURNAL_HEADING + '\n');
      const txt = fs.readFileSync(REPORT, 'utf8');
      if (!txt.includes(JOURNAL_HEADING)) fs.appendFileSync(REPORT, '\n' + JOURNAL_HEADING + '\n');
    } catch (e) { console.error('[journal] cannot touch report:', e.message); }
  },
  log(sev, category, botName, desc, ctx = '') {
    const key = category + '|' + botName;
    const n = (this.repeats.get(key) || 0) + 1;
    this.repeats.set(key, n);
    const entry = { ts: new Date().toISOString(), sev, category, bot: botName, desc, ctx, repeat: n };
    this.entries.push(entry);
    if (n > 1 && n % 25 !== 0) return;               // only full + every-25th summary
    if (n > 1 && this.fullCount >= this.maxFull) return;
    this.fullCount++;
    let serverExcerpt = '';
    if (opts.spawn) {
      try {
        const lines = fs.readFileSync(SRVLOG, 'utf8').split('\n').filter(Boolean);
        const hit = lines.filter((l) => /error|exception|fatal|EADDR|unhandled/i.test(l)).slice(-3);
        serverExcerpt = (hit.length ? hit : lines.slice(-3)).join('\n    ');
      } catch { /* no log yet */ }
    }
    let s = `\n### ${entry.ts} [${sev}] ${category} — ${botName} (×${n})\n`;
    s += `- ${desc}\n`;
    if (ctx) s += `- context: ${ctx}\n`;
    if (serverExcerpt) s += `- server log:\n    ${serverExcerpt}\n`;
    try { fs.appendFileSync(REPORT, s); } catch (e) { console.error('[journal] append failed:', e.message); }
  },
};

// ---------- expected trade-refusal noise (not bugs) ----------
const NOISE = [
  /Bad trade request/, /must be docked at an island/, /does not trade in that good/,
  /hold is full/, /Not enough coins/, /do not have .* to sell/, /already at maximum/,
  /Unknown upgrade/,
];
const isNoise = (m) => NOISE.some((re) => re.test(m));

// ---------- AuthGate (mirror of fleet.mjs — 10 auth req/61s per IP) ----------
class AuthGate {
  constructor(limit = 10, windowMs = 61000) { this.limit = limit; this.windowMs = windowMs; this.times = []; }
  async acquire() {
    for (;;) {
      const now = Date.now();
      this.times = this.times.filter((t) => now - t < this.windowMs);
      if (this.times.length < this.limit) { this.times.push(now); return; }
      await sleep(this.windowMs - (now - this.times[0]) + 100);
    }
  }
}
const authGate = new AuthGate();

// ---------- hunt bot ----------
const MAX_SP = 45;              // m/s headroom over the true ~16-22 m/s top speed
const MODES = ['sail', 'engage', 'trade', 'rogue'];

class HuntBot extends Bot {
  constructor(o) {
    super(o);
    this.mode = 'sail';
    this.modeUntil = t0 + 10000 + Math.random() * 20000;
    this.wp = null;
    this.lastTh = 0;
    this.lastFireAtHunt = 0;
    // anomaly state
    this.prevSnap = null;       // {at, px, pz, hp}
    this.lastMoveAt = Date.now();
    this.lastPos = [0, 0];
    this.stuckReportedAt = 0;
    this.rateCheckAt = 0;
    this.snapGaps = 0;
    this.msgCounts = new Map(); // event text -> count
    this.noiseMsgs = 0;
    this.hpDrops = 0; this.heals = 0; this.deaths = 0; this.respawns = 0;
    this.anoms = { desync: 0, hp: 0, stuck: 0, rate: 0, errors: 0 };
  }

  onMsg(msg) {
    if (msg.t === 'snap') {
      const now = Date.now();
      if (this.prevSnap) {
        const dt = Math.max(0.016, (now - this.prevSnap.at) / 1000);
        const gap = (now - this.prevSnap.at) / 1000;
        if (gap > 3) {
          this.snapGaps++; this.anoms.desync++;
          journal.log('MED', 'snap-gap', this.name,
            `snapshot gap ${gap.toFixed(1)}s (server sends 15 Hz)`, `gap at (${Math.round(this.px)},${Math.round(this.pz)})`);
        }
        const jump = Math.hypot(msg.px - this.prevSnap.px, msg.pz - this.prevSnap.pz);
        const limit = Math.max(60, MAX_SP * dt * 2);
        if (jump > limit) {
          this.anoms.desync++;
          journal.log('MED', 'pos-jump', this.name,
            `position jumped ${jump.toFixed(0)} m in ${dt.toFixed(2)}s (limit ${limit.toFixed(0)} m)`,
            `from (${Math.round(this.prevSnap.px)},${Math.round(this.prevSnap.pz)}) to (${Math.round(msg.px)},${Math.round(msg.pz)})`);
        }
        if (!Number.isFinite(msg.hp) || msg.hp < 0 || msg.hp > 180) {
          this.anoms.hp++;
          journal.log('HIGH', 'hp-anomaly', this.name, `implausible hp=${msg.hp}`, `prev hp=${this.prevSnap.hp}`);
        } else if (msg.hp < this.prevSnap.hp - 50 && now - (this.lastHitAt || 0) > 2500) {
          this.anoms.hp++;
          journal.log('LOW', 'hp-drop-noevent', this.name,
            `hp dropped ${(this.prevSnap.hp - msg.hp).toFixed(0)} with no hit event in the last 2.5 s`, '');
        }
        if (msg.hp > this.prevSnap.hp) this.heals++;
        if (msg.hp < this.prevSnap.hp) this.hpDrops++;
      }
      this.prevSnap = { at: now, px: msg.px, pz: msg.pz, hp: msg.hp };
      this.dk = msg.dk; this.co = msg.co; this.cg = msg.cg; this.sp = msg.sp;
      // stuck detection: <1 m over 8 s while throttling
      const moved = Math.hypot(msg.px - this.lastPos[0], msg.pz - this.lastPos[1]);
      if (moved > 1) { this.lastMoveAt = now; this.lastPos = [msg.px, msg.pz]; }
      else if (this.lastTh > 0.5 && now - this.lastMoveAt > 8000 && now - this.stuckReportedAt > 60000) {
        this.stuckReportedAt = now; this.anoms.stuck++;
        journal.log('MED', 'stuck', this.name,
          `ship stuck <1 m for >8 s while throttle sent (mode=${this.mode})`,
          `pos=(${Math.round(msg.px)},${Math.round(msg.pz)}) sp=${msg.sp}`);
      }
      // snapshot-rate watchdog
      if (now - this.rateCheckAt > 5000) {
        this.rateCheckAt = now;
        const m = this.metrics();
        if (this.joined && m.snapPerSec < 8 && m.uptimeSec > 10) {
          this.anoms.rate++;
          journal.log('LOW', 'low-snap-rate', this.name,
            `snapshot rate ${m.snapPerSec}/s (<8; server is 15 Hz)`, '');
        }
      }
    } else if (msg.t === 'ev') {
      const e = msg.e || {};
      if (e.k === 'msg' && typeof e.m === 'string') {
        if (isNoise(e.m)) this.noiseMsgs++;
        else {
          this.msgCounts.set(e.m, (this.msgCounts.get(e.m) || 0) + 1);
          if (this.msgCounts.get(e.m) === 1) {
            journal.log('LOW', 'server-msg', this.name, `server sent: "${e.m}"`, `mode=${this.mode}`);
          }
        }
      }
      if (e.k === 'hit' || e.k === 'mhit') this.lastHitAt = Date.now();
      if (e.k === 'sink') this.deaths++;
      if (e.k === 'loot') this.lootEvents = (this.lootEvents || 0) + 1;
    }
    super.onMsg(msg);
  }

  switchMode(now) {
    if (now < this.modeUntil) return;
    const pool = MODES.filter((m) => m !== this.mode);
    this.mode = pool[Math.floor(Math.random() * pool.length)];
    this.modeUntil = now + 10000 + Math.random() * 20000;
    this.log(`mode → ${this.mode}`);
  }

  tick() {
    if (this.stopped || !this.ws || this.ws.readyState !== 1) return;
    if (!this.joined) return;
    if (Date.now() - this.lastSnapAt > 3000) return;   // stale — bot.mjs semantics
    const now = Date.now();
    this.switchMode(now);

    // hostile in range always wins (combat is never wrong to take)
    let best = null, bd = Infinity;
    for (const e of this.ents.values()) {
      const hostile = e.ty > 0 || e.f !== this.faction;
      if (!hostile) continue;
      const d = Math.hypot(e.x - this.px, e.z - this.pz);
      if (d < bd) { bd = d; best = e; }
    }
    if (best && bd < 260) { this.combat(best, bd); this.lastTh = 1; return; }

    if (this.mode === 'trade' && this.dk >= 0) { this.tradeTick(now); return; }
    if (this.mode === 'rogue') { this.rogueTick(now); return; }
    this.sailTick();
  }

  sailTick() {
    if (!this.wp || Math.hypot(this.wp[0] - this.px, this.wp[1] - this.pz) < 200) this.wp = randomWaypoint();
    const ta = Math.atan2(this.wp[0] - this.px, this.wp[1] - this.pz);
    let d = ta - this.h; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const ru = Math.max(-1, Math.min(1, d * 1.5));
    this.lastTh = 1;
    this.send({ t: 'input', th: 1, ru: +ru.toFixed(3) });
  }

  rogueTick(now) {
    if (!this.rogueUntil || now > this.rogueUntil) {
      this.rogueHeading = this.h + (Math.random() * 2 - 1) * Math.PI;
      this.rogueUntil = now + 2000 + Math.random() * 4000;
      if (Math.random() < 0.15) this.send({ t: 'skill', s: 1 + Math.floor(Math.random() * 5) });
    }
    let d = this.rogueHeading - this.h; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    this.lastTh = Math.random() < 0.9 ? 1 : 0;
    this.send({ t: 'input', th: this.lastTh, ru: +Math.max(-1, Math.min(1, d * 1.5)).toFixed(3) });
  }

  tradeTick(now) {
    // undock quickly so we get back to sailing (docking is proximity-driven)
    if (!this.tradeAt || now - this.tradeAt > 2500) {
      this.tradeAt = now;
      const roll = Math.random();
      if (roll < 0.5) {
        const g = Math.floor(Math.random() * 16), q = 1 + Math.floor(Math.random() * 3);
        this.send({ t: 'buy', g, q });
      } else if (roll < 0.85 && Array.isArray(this.cg) && this.cg.length) {
        const [g, q] = this.cg[Math.floor(Math.random() * this.cg.length)];
        this.send({ t: 'sell', g, q: Math.max(1, Math.floor(q / 2)) });
      } else {
        this.send({ t: 'upgrade', up: ['hull', 'sails', 'cannons', 'hold', 'crew'][Math.floor(Math.random() * 5)] });
      }
    }
    this.sailTick(); // keep moving while "in port" waters
  }

  metricsHunt() {
    const m = this.metrics();
    return { ...m, mode: this.mode, anoms: this.anoms, noiseMsgs: this.noiseMsgs, deaths: this.deaths, snapGaps: this.snapGaps, lootEvents: this.lootEvents || 0 };
  }
}

// ---------- server spawn (--spawn; TD_DB-gated) ----------
let srv = null;
function maybeSpawnServer() {
  if (!opts.spawn) return true;
  const srcPath = path.join(ROOT, 'game', 'server', 'server.js');
  let src = '';
  try { src = fs.readFileSync(srcPath, 'utf8'); } catch (e) { console.error('cannot read server.js:', e.message); return false; }
  if (!/TD_DB/.test(src)) {
    console.error('[bughunt] REFUSING to spawn: server.js has no process.env.TD_DB override yet —');
    console.error('           it would write the shared game/game.db (studio rule). Wait for WS-M7A.');
    return false;
  }
  fs.mkdirSync(path.dirname(opts.tdb), { recursive: true });
  fs.mkdirSync(path.dirname(SRVLOG), { recursive: true });
  const logFd = fs.openSync(SRVLOG, 'w');
  srv = spawn(process.execPath, [srcPath], {
    cwd: path.join(ROOT, 'game'),
    env: { ...process.env, PORT: String(opts.port), ADMIN_TOKEN: 'test-token-m7d', TD_DB: opts.tdb },
    stdio: ['ignore', logFd, logFd],
    detached: false,
  });
  srv.on('exit', (code) => { console.error(`[bughunt] server exited (${code}) — see ${SRVLOG}`); });
  console.log(`[bughunt] spawned server pid=${srv.pid} port=${opts.port} tdb=${opts.tdb} log=${SRVLOG}`);
  return true;
}
async function waitServerUp(url) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(url + '/api/me'); if (r.status === 401 || r.ok) return true; } catch { /* not up */ }
    await sleep(500);
  }
  return false;
}

// ---------- run ----------
async function main() {
  if (!maybeSpawnServer()) process.exit(3);
  const url = opts.spawn ? `http://localhost:${opts.port}` : opts.url;
  console.log(`[bughunt] url=${url} bots=${opts.bots} seconds=${opts.seconds}s stagger=${opts.stagger}ms spawn=${opts.spawn}`);
  if (opts.spawn && !(await waitServerUp(url))) { console.error('[bughunt] server never came up'); process.exit(4); }
  journal.ensureHeading();
  journal.log('INFO', 'run-start', 'fleet',
    `bughunt run: ${opts.bots} bots × ${opts.seconds}s vs ${url} (spawn=${opts.spawn}${opts.spawn ? ' tdb=' + opts.tdb : ''})`);

  // hard exit safety: never hang
  const hardExit = setTimeout(() => {
    console.error('[bughunt] HARD EXIT (run overran by 90 s)');
    writeOutputs([]); process.exit(5);
  }, (opts.seconds + 90) * 1000 + opts.bots * opts.stagger);

  const bots = [];
  let active = 0, finished = 0, shuttingDown = false;

  // voyage sampler: memory-stability evidence for directive §8
  let voyageTimer = null;
  if (opts.voyage) {
    const VF = path.join(ROOT, '.dev', 'm7-voyage-samples.jsonl');
    voyageTimer = setInterval(() => {
      try {
        const ms = bots.map((b) => b.metrics());
        const sample = {
          ts: new Date().toISOString(), elapsedSec: Math.round((Date.now() - t0) / 1000),
          rssMB: +(process.memoryUsage().rss / 1048576).toFixed(1),
          active, started: finished + active, joined: ms.filter((m) => m.joined).length,
          snapsPerSec: +ms.reduce((a, m) => a + m.snapPerSec, 0).toFixed(1),
          anoms: bots.reduce((a, b) => a + b.anoms.desync + b.anoms.hp + b.anoms.stuck, 0),
        };
        fs.appendFileSync(VF, JSON.stringify(sample) + '\n');
        if (!opts.quiet) console.log(`[voyage] t=${sample.elapsedSec}s rss=${sample.rssMB}MB joined=${sample.joined} snaps=${sample.snapsPerSec}/s anoms=${sample.anoms}`);
      } catch { /* sampler must never kill the run */ }
    }, 30000);
  }

  async function runBot(i) {
    const bot = new HuntBot({
      url, guest: false, name: `Hunt${i}-${tag}`, faction: i % 3,
      verbose: !opts.quiet, logPrefix: `[hunt${String(i).padStart(3, '0')}]`,
    });
    bots.push(bot);
    let counted = false;
    try {
      while (active >= opts.max && !shuttingDown) await sleep(50);
      if (shuttingDown) return;
      await authGate.acquire();                    // pace under 10 auth/60s per IP
      if (shuttingDown) return;
      active++; counted = true;
      await bot.start();
      await sleep(opts.seconds * 1000);
      await bot.stop();
    } catch (e) {
      bot.m.errors++; bot.m.lastError = String((e && e.message) || e);
      bot.anoms.errors++;
      journal.log('MED', 'bot-error', bot.name, `bot failed: ${bot.m.lastError}`, '');
      console.error(`[hunt${String(i).padStart(3, '0')}] FAILED:`, bot.m.lastError);
      try { await bot.stop(); } catch { /* ignore */ }
    } finally {
      if (counted) active--;
      finished++;
      if (finished === opts.bots && !shuttingDown) finish();
    }
  }

  function writeOutputs(perBot) {
    const findings = {
      timestamp: new Date().toISOString(), url: opts.spawn ? `http://localhost:${opts.port}` : opts.url,
      bots: opts.bots, seconds: opts.seconds, spawn: opts.spawn, tdb: opts.spawn ? opts.tdb : null,
      entries: journal.entries, repeats: Object.fromEntries(journal.repeats), perBot,
    };
    try { fs.mkdirSync(path.dirname(FINDINGS), { recursive: true }); fs.writeFileSync(FINDINGS, JSON.stringify(findings, null, 2)); } catch (e) { console.error('findings write failed:', e.message); }
    try { fs.writeFileSync(path.join(HERE, 'last-bughunt.json'), JSON.stringify(findings, null, 2)); } catch (e) { console.error('last-bughunt write failed:', e.message); }
  }

  function finish() {
    if (shuttingDown) return;
    shuttingDown = true;
    clearTimeout(hardExit);
    if (voyageTimer) clearInterval(voyageTimer);
    const perBot = bots.map((b) => b.metricsHunt());
    const joined = perBot.filter((m) => m.joined).length;
    const sum = (f) => perBot.reduce((a, m) => a + f(m), 0);
    const agg = {
      joinSuccess: `${joined}/${perBot.length}`,
      errors: sum((m) => m.errors), disconnects: sum((m) => m.disconnects),
      anoms: {
        desync: sum((m) => m.anoms.desync), hp: sum((m) => m.anoms.hp),
        stuck: sum((m) => m.anoms.stuck), rate: sum((m) => m.anoms.rate),
        botErrors: sum((m) => m.anoms.errors),
      },
      noiseMsgs: sum((m) => m.noiseMsgs), deaths: sum((m) => m.deaths),
      snapGaps: sum((m) => m.snapGaps), lootEvents: sum((m) => m.lootEvents),
      avgSnapPerSec: +(sum((m) => m.snapPerSec) / Math.max(1, perBot.length)).toFixed(1),
      journalEntries: journal.entries.length,
    };
    console.log('\n=============== BUGHUNT SUMMARY ===============');
    console.log(`url=${agg && (opts.spawn ? opts.port : opts.url)} bots=${perBot.length} duration=${opts.seconds}s`);
    console.log(`join: ${agg.joinSuccess}   avg snaps: ${agg.avgSnapPerSec}/s   errors: ${agg.errors}   disconnects: ${agg.disconnects}`);
    console.log(`anomalies: desync=${agg.anoms.desync} hp=${agg.anoms.hp} stuck=${agg.anoms.stuck} lowRate=${agg.anoms.rate} botErrors=${agg.anoms.botErrors}`);
    console.log(`trade-refusal noise (expected): ${agg.noiseMsgs}   deaths: ${agg.deaths}   snapGaps: ${agg.snapGaps}   lootEvents: ${agg.lootEvents}`);
    console.log(`journal entries: ${agg.journalEntries} (deduped) → docs/M7-TEST-REPORT.md + .dev/m7-bughunt-findings.json`);
    console.log('==============================================');
    journal.log('INFO', 'run-end', 'fleet',
      `bughunt run finished: join=${agg.joinSuccess} anomalies=${JSON.stringify(agg.anoms)} noise=${agg.noiseMsgs} deaths=${agg.deaths}`);
    writeOutputs(perBot);
    if (srv) { try { srv.kill(); } catch { /* ignore */ } }
    process.exit(agg.joinSuccess.startsWith(perBot.length + '/') && agg.errors === 0 ? 0 : 1);
  }

  for (let i = 0; i < opts.bots; i++) setTimeout(() => { runBot(i); }, i * opts.stagger);

  const shutdown = async () => {
    if (shuttingDown) return;
    console.log('\n[bughunt] SIGINT — stopping…');
    shuttingDown = true;
    await Promise.allSettled(bots.map((b) => b.stop()));
    finish();
  };
  process.on('SIGINT', shutdown);
}

main().catch((e) => { console.error('[bughunt] fatal:', e); process.exit(6); });