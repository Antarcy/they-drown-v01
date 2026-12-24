// game/tools/bots/bot.mjs — ONE They Drown bot client (M3c load-test harness).
//
// Protocol (read from game/server/server.js, 2026-12-24):
//   client → server:
//     { t:'join',  name, faction }            server.js:302-320  (faction 0|1|2)
//     { t:'input', th, ru }                   server.js:322      (th/ru clamped -1..1)
//     { t:'fire',  dx, dz, side, cannon }     server.js:324-327  (dx/dz normalized aim,
//                                                                 side 'p'|'s', cannon 0|1|2)
//     { t:'skill', s }                        server.js:328
//   server → client:
//     { t:'init', id, name, faction, lv, xp, loot, admin, weather, q }   server.js:320
//     { t:'snap', s:[ents], px, pz, h, sp, hp, xp, loot, q, sk, au, ly, co, cg, dk }
//                                                                   server.js:786 (15 Hz)
//     { t:'weath', w }                        server.js:791      (1 Hz)
//     { t:'ev', e:{k,...} }                   server.js:336/797  (events: shot/hit/sink/loot/…)
//   Snapshot entity: { i, x, z, h, sp, f, lv, hp, hm, ty, m?, b?, el?, en?, n }
//     ty = model code: 0 = player, >0 = PvE (server.js:770/778/784). f = faction.
//   NOTE: 'snap' DOES carry own heading in `h` (server.js:786) — the old
//   tools/bot.js comment claiming otherwise is wrong; we use m.h directly.
//   Server rate limit: 100 msgs/s per connection (server.js:295-300). We send
//   input at 10 Hz + occasional fire — far under.
//
// Auth mode (default, M3a contract — server side not landed yet):
//   POST /api/register {captain,email,password} → 201 + Set-Cookie td_sess=<t>
//     (409 ⇒ POST /api/login {user,password} → 200 + Set-Cookie td_sess)
//   POST /api/ticket — NO body; session via Cookie: td_sess=<t> header → {ticket}
//     (Node fetch does not persist cookies, so td_sess is captured and replayed
//     manually; a 401 on /api/ticket triggers one re-login + retry)
//   connect ws://host/ws?ticket=<t> (one-time, 30s TTL; no ticket ⇒ close 4001),
//   then join with the account captain name.
// Guest mode (--guest): legacy name-only join (works against the OLD server on
//   8901 which has no auth).
//
// `ws` import: game/package.json has "type":"module" and node_modules in game/.
// Node resolves bare specifiers relative to THIS file, so `import 'ws'` finds
// game/node_modules/ws no matter what cwd the script is run from. No deps added.
//
// Run standalone:  node game/tools/bots/bot.mjs --url http://localhost:8901 --guest
// Used in-process by fleet.mjs (exported class).

import WebSocket from 'ws';
import { pathToFileURL } from 'node:url';
import { CANNONS } from '../../shared/world.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CANNON = 1;                       // Long Gun (cone ±18°, range 240 m, reload 3 s)
const FIRE_CD = CANNONS[CANNON].reload + 100; // local cooldown, just over server reload
const INPUT_MS = 100;                   // input cadence (10 Hz)
const STATUS_MS = 5000;                 // status line cadence
const SNAP_STALE_MS = 3000;             // act only on fresh snapshots
const ENGAGE_R = CANNONS[CANNON].range + 20; // acquire range (m)

export class Bot {
  constructor(opts = {}) {
    this.url = (opts.url || 'http://localhost:8901').replace(/\/+$/, '');
    this.guest = !!opts.guest;
    this.name = opts.name || `Bot${Math.floor(Math.random() * 1e6)}`;
    this.faction = [0, 1, 2].includes(opts.faction) ? opts.faction : 0;
    this.captain = opts.captain || this.name;
    this.email = opts.email || `${this.name.toLowerCase()}@bots.local`;
    this.password = opts.password || 'bots-passw0rd';
    this.logPrefix = opts.logPrefix || `[bot ${this.name}]`;
    this.verbose = opts.verbose !== false;

    this.ws = null;
    this.stopped = false;
    this.reconnectsLeft = 1;            // one reconnect attempt per spec
    this.wsUrl = null;

    // world state
    this.joined = false;                // init received ⇒ join succeeded
    this.myId = null;
    this.px = 0; this.pz = 0; this.h = 0; this.hp = 100;
    this.lastSnapAt = 0;
    this.ents = new Map();              // i -> latest entity from snap

    // behavior
    this.wpHeading = null; this.wpUntil = 0;
    this.lastFireAt = 0;
    this._timers = [];

    // metrics
    this.m = {
      bytesIn: 0, bytesOut: 0, snaps: 0, msgsSent: 0, errors: 0,
      disconnects: 0, reconnects: 0, joined: false, connectMs: null,
      startedAt: Date.now(), firstSnapAt: null, lastError: null, endedAt: null,
    };
  }

  log(...a) { if (this.verbose) console.log(this.logPrefix, ...a); }

  wsBase() {
    return this.url.replace(/^http/, 'ws') + '/ws';
  }

  // ---------- auth (M3a contract; not integration-tested yet) ----------
  // Node's global fetch does NOT persist cookies. The M3a server hands the
  // session back as `Set-Cookie: td_sess=<token>` on register/login, and
  // /api/ticket reads the session from the Cookie header (no body). So we must
  // capture td_sess ourselves and replay it manually on the ticket call.
  static sessFrom(res) {
    // getSetCookie() returns every Set-Cookie header; fall back to get() for old runtimes.
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of list.length ? list : [res.headers.get('set-cookie')].filter(Boolean)) {
      const m = /(?:^|;\s*)td_sess=([^;]+)/.exec(c);
      if (m) return m[1];
    }
    return null;
  }

  // register (201) or, on 409, login (200). Returns the td_sess token or throws.
  // On HTTP 429 the server rate-limits register/login at 10 req/60s/IP (per-route
  // sliding window, auth.js:107) — retry with exponential backoff 1s/2s/4s/8s
  // before giving up (real clients back off on 429 too).
  async establishSession() {
    const post = (p, body) => fetch(this.url + p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const postBackoff = async (p, body, label) => {
      let r = await post(p, body);
      for (const d of [1000, 2000, 4000, 8000]) {
        if (r.status !== 429) break;
        this.log(`429 on ${label} — backing off ${d}ms before retry`);
        await sleep(d);
        r = await post(p, body);
      }
      return r;
    };
    let r = await postBackoff('/api/register', { captain: this.captain, email: this.email, password: this.password }, 'register');
    if (r.status === 409) {
      // account already exists → login with {user, password} (user = captain-or-email)
      r = await postBackoff('/api/login', { user: this.captain, password: this.password }, 'login');
    }
    if (!r.ok) throw new Error(`register/login failed: HTTP ${r.status}`);
    const sess = Bot.sessFrom(r);
    if (!sess) throw new Error('register/login returned no td_sess cookie');
    return sess;
  }

  async getTicket() {
    let sess = await this.establishSession();
    // /api/ticket takes NO body; the session comes from the Cookie header.
    const ticketPost = () => fetch(this.url + '/api/ticket', {
      method: 'POST',
      headers: { Cookie: `td_sess=${sess}` },
    });
    let t = await ticketPost();
    if (t.status === 401) {
      // session rejected/expired → re-establish once and retry
      sess = await this.establishSession();
      t = await ticketPost();
    }
    if (!t.ok) throw new Error(`ticket failed: HTTP ${t.status}`);
    const j = await t.json();
    const ticket = j.ticket ?? j.token ?? j.t;
    if (!ticket) throw new Error('ticket response had no ticket/token/t field');
    return ticket;
  }

  // ---------- lifecycle ----------
  async start() {
    const t0 = Date.now();
    this.m.startedAt = t0; // active lifetime begins here (excludes fleet auth-gate wait)
    if (this.guest) {
      this.wsUrl = this.wsBase();
    } else {
      const ticket = await this.getTicket();
      this.wsUrl = this.wsBase() + '?ticket=' + encodeURIComponent(ticket);
    }
    await this.connect();
    this.m.connectMs = Date.now() - t0;
    this.startLoops();
    return this;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const to = setTimeout(() => {
        if (!settled) { settled = true; try { ws.terminate(); } catch {} reject(new Error('connect timeout')); }
      }, 10000);
      ws.on('open', () => {
        if (settled) return;
        settled = true; clearTimeout(to);
        this.send({ t: 'join', name: this.name, faction: this.faction });
        resolve();
      });
      ws.on('message', (data) => {
        this.m.bytesIn += typeof data === 'string' ? Buffer.byteLength(data) : data.length;
        let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
        this.onMsg(msg);
      });
      ws.on('error', (e) => {
        this.m.errors++; this.m.lastError = String(e.message || e);
        if (!settled) { settled = true; clearTimeout(to); reject(e); }
      });
      ws.on('close', (code, reason) => {
        if (!settled) { settled = true; clearTimeout(to); reject(new Error(`closed before open: ${code} ${reason || ''}`)); return; }
        this.onClose(code, reason);
      });
    });
  }

  onClose(code, reason) {
    if (!this.stopped) this.m.disconnects++; // our own clean close is not a disconnect
    this.joined = false;
    this.log(`connection closed (code=${code}${reason ? ' ' + reason : ''})`);
    if (this.stopped) return;
    if (this.reconnectsLeft > 0) {
      this.reconnectsLeft--;
      this.m.reconnects++;
      setTimeout(async () => {
        if (this.stopped) return;
        try {
          if (!this.guest) {
            const ticket = await this.getTicket(); // tickets may be single-use — refetch
            this.wsUrl = this.wsBase() + '?ticket=' + encodeURIComponent(ticket);
          }
          await this.connect();
          this.log('reconnected');
        } catch (e) {
          this.m.errors++; this.m.lastError = String(e.message || e);
          this.log('reconnect failed:', e.message || e);
        }
      }, 1000);
    }
  }

  startLoops() {
    this._timers.push(setInterval(() => this.tick(), INPUT_MS));
    this._timers.push(setInterval(() => this.statusLine(), STATUS_MS));
  }

  send(o) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const s = JSON.stringify(o);
    this.ws.send(s);
    this.m.bytesOut += Buffer.byteLength(s);
    this.m.msgsSent++;
    return true;
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.m.endedAt = Date.now(); // freeze metrics so the fleet summary matches this FINAL line
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    try { if (this.ws) this.ws.close(1000, 'bot stop'); } catch {}
    this.printFinal();
  }

  // ---------- message handling ----------
  onMsg(msg) {
    if (msg.t === 'init') {
      this.myId = msg.id;
      this.joined = true;
      this.m.joined = true;
      this.log(`joined: id=${msg.id} name=${msg.name} faction=${msg.faction} lv=${msg.lv}`);
    } else if (msg.t === 'snap') {
      this.m.snaps++;
      if (!this.m.firstSnapAt) this.m.firstSnapAt = Date.now();
      this.lastSnapAt = Date.now();
      this.px = msg.px; this.pz = msg.pz; this.h = msg.h; this.hp = msg.hp;
      this.ents.clear();
      for (const e of msg.s || []) this.ents.set(e.i, e);
    } else if (msg.t === 'ev') {
      const e = msg.e || {};
      if (e.k === 'sunk') this.log('we were SUNK');
      // other events (shot/hit/sink/loot/lvl/…) are counted implicitly via snaps;
      // no extra bookkeeping needed for load-test metrics.
    }
    // 'weath' ignored on purpose
  }

  // ---------- behavior ----------
  tick() {
    if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (!this.joined) return;
    if (Date.now() - this.lastSnapAt > SNAP_STALE_MS) return;

    // nearest hostile: PvE (ty>0) or a player of another faction
    let best = null, bd = Infinity;
    for (const e of this.ents.values()) {
      const hostile = e.ty > 0 || e.f !== this.faction;
      if (!hostile) continue;
      const d = Math.hypot(e.x - this.px, e.z - this.pz);
      if (d < bd) { bd = d; best = e; }
    }
    if (best && bd < ENGAGE_R) { this.combat(best, bd); return; }
    this.sail();
  }

  // cruise forward with periodic random heading changes
  sail() {
    const now = Date.now();
    if (!this.wpHeading || now > this.wpUntil) {
      this.wpHeading = this.h + (Math.random() * 2 - 1) * Math.PI;
      this.wpUntil = now + 6000 + Math.random() * 6000;
    }
    const ru = clamp(angDiff(this.wpHeading, this.h) * 1.5, -1, 1);
    this.send({ t: 'input', th: 1, ru: +ru.toFixed(3) });
  }

  // present a broadside to the target, then fire if inside the cannon cone
  combat(t, d) {
    const ta = Math.atan2(t.x - this.px, t.z - this.pz);
    const hStar = ta - Math.PI / 2, hPort = ta + Math.PI / 2;
    const hDes = Math.abs(angDiff(hStar, this.h)) <= Math.abs(angDiff(hPort, this.h)) ? hStar : hPort;
    const ru = clamp(angDiff(hDes, this.h) * 2.2, -1, 1);
    this.send({ t: 'input', th: d > 200 ? 1 : 0.5, ru: +ru.toFixed(3) });

    const now = Date.now();
    if (now - this.lastFireAt < FIRE_CD) return;
    let dx = t.x - this.px, dz = t.z - this.pz;
    const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    const fx = Math.sin(this.h), fz = Math.cos(this.h);
    const sgn = (dx * fz - dz * fx >= 0) ? 1 : -1; // side the aim favors (matches server.js:387)
    const nx = fz * sgn, nz = -fx * sgn;           // beam normal (server.js:388)
    const coneRad = CANNONS[CANNON].cone * Math.PI / 180;
    if (Math.acos(clamp(dx * nx + dz * nz, -1, 1)) > coneRad) return; // outside cone — server would reject
    this.send({ t: 'fire', dx: +dx.toFixed(3), dz: +dz.toFixed(3), side: sgn > 0 ? 's' : 'p', cannon: CANNON });
    this.lastFireAt = now;
  }

  // ---------- metrics ----------
  metrics() {
    const end = this.m.endedAt ?? Date.now();
    const up = Math.max(0.001, (end - this.m.startedAt) / 1000);
    return {
      name: this.name, faction: this.faction, guest: this.guest,
      joined: this.m.joined, connectMs: this.m.connectMs,
      uptimeSec: +up.toFixed(1),
      snaps: this.m.snaps, snapPerSec: +(this.m.snaps / up).toFixed(1),
      kbIn: +(this.m.bytesIn / 1024).toFixed(1), kbOut: +(this.m.bytesOut / 1024).toFixed(1),
      msgsSent: this.m.msgsSent, errors: this.m.errors,
      disconnects: this.m.disconnects, reconnects: this.m.reconnects,
      lastError: this.m.lastError,
    };
  }

  statusLine() {
    const mm = this.metrics();
    this.log(`STATUS pos=(${Math.round(this.px)},${Math.round(this.pz)}) hp=${this.hp} joined=${mm.joined}` +
      ` snaps=${mm.snaps} (${mm.snapPerSec}/s) in=${mm.kbIn}KB out=${mm.kbOut}KB` +
      ` sent=${mm.msgsSent} disc=${mm.disconnects} err=${mm.errors}`);
  }

  printFinal() {
    const mm = this.metrics();
    console.log(`[bot ${this.name}] FINAL joined=${mm.joined} snaps=${mm.snaps} (${mm.snapPerSec}/s)` +
      ` in=${mm.kbIn}KB out=${mm.kbOut}KB sent=${mm.msgsSent} disc=${mm.disconnects}` +
      ` reconnects=${mm.reconnects} err=${mm.errors}${mm.lastError ? ' lastError=' + mm.lastError : ''}`);
  }
}

// ---------- standalone CLI ----------
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const get = (flag, def) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
  const url = get('--url', 'http://localhost:8901');
  const guest = args.includes('--guest');
  const name = get('--name', undefined);
  const faction = get('--faction', undefined);
  const seconds = +get('--seconds', '0'); // 0 = run until SIGINT

  const bot = new Bot({ url, guest, name, faction: faction === undefined ? Math.floor(Math.random() * 3) : +faction });
  bot.start().catch((e) => { console.error(`[bot ${bot.name}] START FAILED:`, e.message || e); process.exit(1); });

  const shutdown = async () => { await bot.stop(); process.exit(0); };
  process.on('SIGINT', shutdown);
  if (seconds > 0) setTimeout(shutdown, seconds * 1000);
}