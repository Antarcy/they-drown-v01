// game/tools/bots/fleet.mjs — multi-bot fleet runner for They Drown (M3c).
//
// Usage:
//   node game/tools/bots/fleet.mjs --url http://localhost:8901 --bots 50 --seconds 60 [--guest] [--max 200] [--stagger 100] [--faction N] [--quiet]
//
//   --url       server base URL (http://host:port)          default http://localhost:8901
//   --bots      number of bots                              default 10
//   --seconds   run duration per bot                        default 30
//   --guest     legacy name-only join (no auth)             default: auth mode (M3a)
//   --max       cap on concurrent connections               default 200 (ephemeral-port safety)
//   --stagger   ms between bot starts                       default 100
//   --faction   force faction 0|1|2 (default: round-robin)
//   --quiet     suppress per-bot status lines
//
// DESIGN CHOICE — in-process bots: each bot is a Bot instance (bot.mjs) inside
// THIS process, not a child process. Rationale: simpler, no spawn overhead,
// and fine up to ~500 bots (the M3c target). For the M9 10,000-bot tests we
// will need child processes / multiple driver machines — that is a separate
// milestone; this runner's aggregation logic carries over unchanged.
//
// `ws` resolves from game/node_modules via Node's file-relative resolution
// (game/package.json "type":"module"), so this runs from any cwd with no deps.
//
// Writes game/tools/bots/last-run.json at the end.

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { Bot } from './bot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- arg parsing (manual, no deps) ----------
function parseArgs(argv) {
  const o = { url: 'http://localhost:8901', bots: 10, seconds: 30, guest: false, max: 200, stagger: 100, faction: undefined, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--url') o.url = next();
    else if (a === '--bots') o.bots = Math.max(1, +next() || 1);
    else if (a === '--seconds') o.seconds = Math.max(1, +next() || 1);
    else if (a === '--guest') o.guest = true;
    else if (a === '--max') o.max = Math.max(1, +next() || 200);
    else if (a === '--stagger') o.stagger = Math.max(0, +next() || 0);
    else if (a === '--faction') o.faction = +next();
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--help' || a === '-h') { console.log('see header of fleet.mjs'); process.exit(0); }
    else { console.error('unknown arg:', a); process.exit(2); }
  }
  return o;
}

const opts = parseArgs(process.argv.slice(2));
const tag = Math.random().toString(36).slice(2, 6);
console.log(`[fleet] url=${opts.url} bots=${opts.bots} seconds=${opts.seconds}s mode=${opts.guest ? 'guest' : 'auth'} maxConcurrent=${opts.max} stagger=${opts.stagger}ms`);

// ---------- auth-phase pacing ----------
// The server rate-limits register/login at 10 req/60s per IP, per route
// (auth.js:107, sliding window). Crucially it pushes EVERY request timestamp —
// including rejected ones — into the window before checking the limit, so a
// burst of 429s keeps the window full and short retries cannot drain it. The
// only reliable way to register N accounts from one IP is to stay under the
// limit. This client-side gate mirrors the server's sliding window (slightly
// conservative: 61s) so auth calls are paced and 429s are avoided at the source.
// NOTE (M9): 10,000 bots cannot register through this endpoint at any sane
// pace (10k / 10 per 60s ≈ 16.7 h). Large load tests need pre-provisioned
// accounts + tickets, or a load-test exemption. See README.
class AuthGate {
  constructor(limit = 10, windowMs = 61000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.times = [];
  }
  async acquire() {
    for (;;) {
      const now = Date.now();
      this.times = this.times.filter((t) => now - t < this.windowMs);
      if (this.times.length < this.limit) {
        this.times.push(now);
        return;
      }
      // wait until the oldest slot expires (+100ms jitter margin)
      await sleep(this.windowMs - (now - this.times[0]) + 100);
    }
  }
}
const authGate = new AuthGate();

const bots = [];
let active = 0;
let finished = 0;
let shuttingDown = false;

async function runBot(i) {
  const faction = opts.faction !== undefined ? opts.faction : i % 3;
  const bot = new Bot({
    url: opts.url,
    guest: opts.guest,
    name: `Bot${i}-${tag}`,
    faction,
    verbose: !opts.quiet,
    logPrefix: `[bot${String(i).padStart(3, '0')}]`,
  });
  bots.push(bot);
  let counted = false;
  try {
    // concurrency gate: wait for a free slot (safety cap on open sockets)
    while (active >= opts.max && !shuttingDown) await sleep(50);
    if (shuttingDown) return;
    // auth gate: pace register/login under the server's 10/60s per-IP limit
    // (guest mode has no auth calls, so skip the gate)
    if (!opts.guest) await authGate.acquire();
    if (shuttingDown) return;
    active++; counted = true;
    await bot.start();
    await sleep(opts.seconds * 1000);
    await bot.stop();
  } catch (e) {
    // one bad bot must never kill the run
    bot.m.errors++;
    bot.m.lastError = String((e && e.message) || e);
    console.error(`[bot${String(i).padStart(3, '0')}] FAILED:`, bot.m.lastError);
    try { await bot.stop(); } catch {}
  } finally {
    if (counted) active--;
    finished++;
    if (finished === opts.bots && !shuttingDown) finish();
  }
}

function finish() {
  shuttingDown = true;
  // ---------- aggregate ----------
  const ms = bots.map((b) => b.metrics());
  const joined = ms.filter((m) => m.joined).length;
  const snapRates = ms.map((m) => m.snapPerSec);
  const kbIns = ms.map((m) => m.kbIn);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const agg = {
    joinSuccess: `${joined}/${ms.length}`,
    joinRate: ms.length ? +(100 * joined / ms.length).toFixed(1) : 0,
    avgKbIn: ms.length ? +(sum(kbIns) / ms.length).toFixed(1) : 0,
    maxKbIn: kbIns.length ? Math.max(...kbIns) : 0,
    avgKbOut: ms.length ? +(sum(ms.map((m) => m.kbOut)) / ms.length).toFixed(1) : 0,
    avgSnapPerSec: ms.length ? +(sum(snapRates) / ms.length).toFixed(1) : 0,
    minSnapPerSec: snapRates.length ? Math.min(...snapRates) : 0,
    maxSnapPerSec: snapRates.length ? Math.max(...snapRates) : 0,
    totalSnaps: sum(ms.map((m) => m.snaps)),
    disconnects: sum(ms.map((m) => m.disconnects)),
    errors: sum(ms.map((m) => m.errors)),
  };

  console.log('\n================ FLEET SUMMARY ================');
  console.log(`url=${opts.url}  bots=${ms.length}  mode=${opts.guest ? 'guest' : 'auth'}  duration=${opts.seconds}s`);
  console.log(`join success:   ${agg.joinSuccess} (${agg.joinRate}%)`);
  console.log(`snapshots:      ${agg.totalSnaps} total — avg ${agg.avgSnapPerSec}/s per bot (min ${agg.minSnapPerSec}, max ${agg.maxSnapPerSec})`);
  console.log(`bytes received: avg ${agg.avgKbIn} KB, max ${agg.maxKbIn} KB per bot | sent avg ${agg.avgKbOut} KB`);
  console.log(`disconnects:    ${agg.disconnects}   errors: ${agg.errors}`);
  console.log('per-bot:');
  console.log('  name        joined  snaps  snap/s  KB in   KB out  disc  err');
  for (const m of ms) {
    console.log(`  ${m.name.padEnd(12)} ${String(m.joined).padEnd(7)} ${String(m.snaps).padEnd(6)} ${String(m.snapPerSec).padEnd(7)} ${String(m.kbIn).padEnd(7)} ${String(m.kbOut).padEnd(7)} ${String(m.disconnects).padEnd(5)} ${m.errors}${m.lastError ? '  ' + m.lastError : ''}`);
  }
  console.log('==============================================');

  // ---------- last-run.json ----------
  const out = {
    timestamp: new Date().toISOString(),
    url: opts.url,
    bots: ms.length,
    seconds: opts.seconds,
    mode: opts.guest ? 'guest' : 'auth',
    maxConcurrent: opts.max,
    staggerMs: opts.stagger,
    results: agg,
    perBot: ms,
  };
  const outFile = path.join(HERE, 'last-run.json');
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(`wrote ${outFile}`);
  process.exit(agg.joinRate === 100 ? 0 : 1);
}

// ---------- start all bots, staggered ----------
for (let i = 0; i < opts.bots; i++) {
  setTimeout(() => { runBot(i); }, i * opts.stagger);
}

// ---------- global shutdown ----------
const shutdown = async () => {
  if (shuttingDown) return;
  console.log('\n[fleet] SIGINT — stopping all bots…');
  shuttingDown = true;
  await Promise.allSettled(bots.map((b) => b.stop()));
  finish();
};
process.on('SIGINT', shutdown);