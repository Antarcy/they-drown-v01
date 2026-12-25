// They Drown — M7SPEC spectator mode (owner request 2026-12-25, docs/M7-PLAN.md
// "WS-SPEC — spectator mode"). Admin-only OBSERVER tooling. Fully ADDITIVE:
// existing clients never see any of this, and observer sockets are never added
// to the players map — they are never simulated, never fire, never take damage.
//
// Two pieces (both gated by the existing admin session mechanism — the
// `sess-…` token issued by POST /api/login with ADMIN_TOKEN):
//
//   1. HTTP  GET /api/spectate/targets   (x-admin header, checked in server.js)
//            → live list of ALL online characters (players AND bots — bots are
//              ordinary account clients, so the online players map covers both).
//
//   2. WS    ws://host/ws?spec=1   (served by the MAIN wss — the connection
//            handler branches on the query param and hands the raw socket to
//            spectateSocket() below; a separate /ws/spec path would be 400'd
//            by the wss path:'/ws' filter, and a second WebSocketServer on the
//            same http server corrupts handshakes in ws 8.x)
//            client → { t:'join', ticket:<admin session token> }   (within 10 s
//                       or the socket is closed 4001; wrong token → 4001)
//            server → { t:'init', ok:true }
//            client → { t:'spec', target:<entity id>|null }        (switch freely)
//            server → { t:'specok', target }
//            every 15 Hz tick the server pushes, to each authenticated socket:
//            { t:'sspec', target, ents:[…ALL entities…], ts }
//            ents use the SAME shapes as the normal 'snap' entities (i,x,z,h,sp,
//            f,lv,hp,hm,ty,n + m/b/el/en flags) but are NOT culled by the 800 m
//            interest radius — the spectator sees the whole world. Player ents
//            additionally carry lo (loot), co (coins), ly (depth layer number),
//            dk (docked island index) for the overlay.
//
// The server.js integration is deliberately minimal: one import, one API route
// and one pathname branch in the main wss connection handler. The 15 Hz feed
// runs on its OWN interval inside this module (reading the live players/elites
// state) so the hot snapshot loop in server.js stays untouched — safest while
// M7A edits it.
import { LAYERS, layerAt } from '../shared/world.js';

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

// Resilient layer lookup: the M7 world rewrite is landing in parallel, so
// tolerate a throwing/renamed layerAt rather than taking the server down.
function layerOf(x, z) { try { const n = layerAt(x, z); return Number.isFinite(n) ? n : 0; } catch { return 0; } }
function layerNameOf(n) { try { return (LAYERS[n] && LAYERS[n].name) || ''; } catch { return ''; } }

// ---------- observer registry ----------
const observers = new Set(); // { ws, authed, target, rate, rateStart, authTimer }
let ctxRef = null;

// ---------- entity snapshot (ALL entities, no culling) ----------
// Same field shapes as the 15 Hz player snapshot in server.js, plus the extra
// economy/layer fields for players. Dead PvE is skipped; elites included.
function specEnts(ctx) {
  const ents = [];
  for (const p of ctx.players.values()) {
    ents.push({
      i: p.id, x: r1(p.x), z: r1(p.z), h: r2(p.h), sp: r1(p.sp), f: p.faction,
      lv: p.lv, hp: Math.round(p.hp), hm: 100, ty: 0, n: p.name,
      lo: p.loot, co: p.coins, ly: layerOf(p.x, p.z), dk: p.dk ?? -1,
    });
  }
  // PvE is owned per player (p.pve) — iterate owners, dedupe not needed (an
  // entity belongs to exactly one owner).
  for (const p of ctx.players.values()) {
    for (const e of p.pve) {
      if (e.dead) continue;
      ents.push({
        i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction,
        lv: e.lv, hp: Math.round(e.hp), hm: e.hpMax, ty: e.modelTy,
        m: e.monster ? 1 : 0, b: e.boss ? 1 : 0, n: e.n,
      });
    }
  }
  for (const e of ctx.elites) {
    if (e.dead) continue;
    ents.push({
      i: e.id, x: r1(e.x), z: r1(e.z), h: r2(e.h), sp: r1(e.sp), f: e.faction,
      lv: e.lv, hp: Math.round(e.hp), hm: e.hpMax, ty: e.modelTy,
      m: e.monster ? 1 : 0, b: 0, el: 1, en: e.n, n: e.n,
    });
  }
  return ents;
}

// ---------- HTTP: admin target list ----------
// Called from server.js AFTER its x-admin `authed(req)` gate, so reaching here
// already proves the caller holds a live admin session token.
export function spectateTargets(res, ctx) {
  const targets = [];
  for (const p of ctx.players.values()) {
    const ly = layerOf(p.x, p.z);
    targets.push({
      id: p.id, name: p.name, faction: p.faction, lv: p.lv,
      hp: Math.round(p.hp), hpMax: 100, layer: ly, layerName: layerNameOf(ly),
      loot: p.loot, coins: p.coins, x: r1(p.x), z: r1(p.z),
    });
  }
  res.end(JSON.stringify({ ok: true, targets }));
}

// ---------- WS: observer sockets ----------
// The main WebSocketServer in server.js branches on the query param: upgrades
// to /ws?spec=1 are handed here as a raw socket BEFORE the account-ticket
// check (observers authenticate with an ADMIN session token in their
// first message instead — they are not account players). No second
// WebSocketServer is used: ws 8.x aborts upgrade requests whose path does
// not match with a bare HTTP 400, which would corrupt the main /ws handshakes.
let feedStarted = false;
export function spectateSocket(ws, ctx) {
  ctxRef = ctx;
  if (!feedStarted) {
    feedStarted = true;
    // Own 15 Hz feed — matches the main tick cadence. spectateTick() is a
    // no-op when no observer is connected, so the cost is ~zero when unused.
    setInterval(() => { try { spectateTick(); } catch { /* never crash the server */ } }, 1000 / 15);
  }
  const s = { ws, authed: false, target: null, rate: 0, rateStart: Date.now(), authTimer: null };
  observers.add(s);
  // Hard deadline: a socket that never proves admin identity is dropped.
  s.authTimer = setTimeout(() => { if (!s.authed) closeTry(ws, 4001, 'admin ticket required'); }, 10000);
  ws.on('message', (raw) => {
    const now = Date.now();
    if (now - s.rateStart > 1000) { s.rateStart = now; s.rate = 0; }
    if (++s.rate > 30) { closeTry(ws, 1008, 'rate limit'); return; } // control channel — 30/s is generous
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!s.authed) {
      if (m.t === 'join' && typeof ctx.isValidAdmin === 'function' && ctx.isValidAdmin(String(m.ticket || ''))) {
        s.authed = true;
        clearTimeout(s.authTimer); s.authTimer = null;
        try { ws.send(JSON.stringify({ t: 'init', ok: true })); } catch { /* ignore */ }
      } else {
        closeTry(ws, 4001, 'unauthorized'); // wrong/missing admin ticket
      }
      return;
    }
    if (m.t === 'spec') {
      // Free target switching. id may be a number or string entity id, or
      // null/absent to follow everything unhighlighted.
      s.target = m.target === undefined || m.target === null ? null : m.target;
      try { ws.send(JSON.stringify({ t: 'specok', target: s.target })); } catch { /* ignore */ }
    } else if (m.t === 'ping') {
      try { ws.send(JSON.stringify({ t: 'pong', ts: Date.now() })); } catch { /* ignore */ }
    }
    // any other message type: ignored — observers cannot drive the sim
  });
  ws.on('close', () => { if (s.authTimer) clearTimeout(s.authTimer); observers.delete(s); });
  ws.on('error', () => { if (s.authTimer) clearTimeout(s.authTimer); observers.delete(s); });
}

// ---------- tick feed (own 15 Hz interval started by spectateSocket) ----------
// Zero cost when no observer is connected (the common case). With observers,
// entity state is serialized once per unique target value (usually one admin
// page open) and pushed to every authenticated socket.
export function spectateTick() {
  if (!observers.size || !ctxRef) return;
  const ents = specEnts(ctxRef);
  const byTarget = new Map(); // target value -> serialized payload (shared across sockets)
  for (const s of observers) {
    if (!s.authed || s.ws.readyState !== 1) continue;
    let payload = byTarget.get(s.target);
    if (!payload) {
      payload = JSON.stringify({ t: 'sspec', target: s.target ?? null, ents, ts: Date.now() });
      byTarget.set(s.target, payload);
    }
    try { s.ws.send(payload); } catch { /* socket closing — cleanup runs on 'close' */ }
  }
}

function closeTry(ws, code, reason) { try { ws.close(code, reason); } catch { /* ignore */ } }