// They Drown — chart map (M key): a 2D canvas chart of the M7 triangular sea.
// ============================================================
// M7 (docs/new-map.md): the world is a 1,351 km equilateral triangle split
// into 15 corner-weight layers — safe tip (0) + 8 parallel bands per corner
// (1–8) + 6 nested center zones (9–14). Every border line here is computed
// from the SAME half-plane math as zoneAt(), so the chart is exact: lines are
// perfectly straight, parallel and evenly spaced (directive §3). Zone colors
// come from LAYERS[i].color; layer-0 tips get the green safe-line accent.
// Zoom spans the whole world (fit) → nearby islands (ZOOM_MAX 6000×).
// Fog of war is bit-packed (the 100× map would not fit byte-per-cell in
// localStorage) at CELL = 1600 m.
//
// The world model comes from /shared/world.js. While shared/world.js is still
// the V.01 version (no M7 exports), a small LOCAL FALLBACK SHIM below mirrors
// the drafted constants (MAP_SCALE/SIDE/CORNERS/zoneAt/15 LAYERS) so the chart
// already draws the new map; islands are scaled ×MAP_SCALE and their zones
// recomputed. The shim is removed once WS-M7A lands the new world.js —
// HAS_M7 flips automatically, nothing else to change.
// ============================================================
import * as W from '/shared/world.js';

// ---------- M7 constants: shared module when present, shim otherwise ----------
const HAS_M7 = typeof W.zoneAt === 'function' && Array.isArray(W.LAYERS) &&
  W.LAYERS.length === 15 && W.LAYERS[0] && W.LAYERS[0].min === undefined;

const MAP_SCALE = 100;
const SIDE = (HAS_M7 && Number.isFinite(W.SIDE)) ? W.SIDE : 7800 * Math.sqrt(3) * MAP_SCALE;
const R = SIDE / Math.sqrt(3); // center→corner (780,000 m at MAP_SCALE 100)

// Game axes (z− = north): 0 Crown (top), 1 Company (bottom-left), 2 Choir (bottom-right).
const CORNERS = (HAS_M7 && Array.isArray(W.CORNERS) && W.CORNERS.length === 3)
  ? W.CORNERS : [[0, -1], [-Math.sqrt(3) / 2, 0.5], [Math.sqrt(3) / 2, 0.5]];

// The one zone function — docs/new-map.md §3 (shim copy; shared wins when present).
function zoneAtShim(x, z) {
  const w = CORNERS.map(([cx, cz]) => (1 + 2 * (x * cx + z * cz) / R) / 3);
  if (w.some((v) => v < 0)) return null; // outside the world
  const max = Math.max(...w);
  const corner = w.indexOf(max);
  if (max >= 20 / 24) return { layer: 0, corner };
  if (max > 0.5) {
    const layer = Math.min(8, Math.max(1, 20 - Math.floor(max * 24)));
    return { layer, corner };
  }
  const layer = Math.min(14, Math.max(9, 26 - Math.floor(max * 36)));
  return { layer, corner: null }; // center
}
const zoneAt = HAS_M7 ? W.zoneAt : zoneAtShim;

// Point on the corner→center line at corner weight w: p = corner·R·(3w−1)/2.
function pointAtWeight(corner, w) {
  const s = (3 * w - 1) / 2;
  return { x: CORNERS[corner][0] * R * s, z: CORNERS[corner][1] * R * s };
}

// 15 layers with the directive names/colors (shim copy; shared wins when present).
function shimLayers() {
  const maxLv = 50;
  const rec = (L) => Math.max(1, Math.min(maxLv, Math.round(1 + (maxLv - 1) * L / 14)));
  const defs = [
    ['The Shallows', '#3fb950', 'Safe water at each faction tip — no PvP, light harbor trade.', true, 'light cargo, maps, repairs'],
    ['Patrol Waters', '#2f81f7', 'Faction patrols keep the lanes open, but corsairs probe the edges.', false, 'patrol charts, supplies, Rum'],
    ['Merchant Run', '#39c5cf', 'Busy convoy routes — decent goods and steady risk.', false, 'timber, Canvas, Rum'],
    ['Trade Winds', '#d29922', 'Windy lanes where prices move fast and sharks orbit.', false, 'Fine Canvas, coffee, Iron'],
    ['Corsair Reach', '#db6d28', 'Pirate waters. Convoy runs pay better than hauling coal.', false, 'Iron, weapon crates, Dark Rum'],
    ['Storm Belt', '#e3b341', 'Rolling storms and broken formations. Heavy weather, heavier loot.', false, 'Storm glass, charts, spice'],
    ['Broken Reefs', '#f0883e', 'Shoals everywhere; only seasoned captains thread the gaps.', false, 'Reef maps, Ancient coins'],
    ['The Frontier', '#da3633', 'Beyond the last safe harbor. Rumors of wrecks carry rare cargo.', false, 'Relics, Dark Rum, weapon crates'],
    ['Last Harbor', '#f778ba', 'The final outrider stations before the black water. Last chances to resupply.', false, 'Everything, if you can carry it'],
    ['Contested Sea', '#bc4c99', 'No flag claims this water. Everyone sails it armed.', false, 'Military caches, Ancient coins'],
    ['Wreck Fields', '#ff9ced', 'A graveyard of grand ships. Salvage is rich and the dead are not done.', false, 'Relics, salvage, weapon crates'],
    ['Ghost Waters', '#d31245', 'Fog rolls without wind. Instruments lie here; so do captains.', false, 'Storm glass, relics'],
    ['The Black Fog', '#6e40c9', 'The fog eats light and sound. Only the desperate come this deep.', false, 'Ancient coins, cursed cargo'],
    ['The Abyss', '#8b949e', 'The water goes still and black. Charts stop being updated here.', false, 'Relics of the deep'],
    ['The Drowned Eye', '#f85149', 'The center of everything. The map ends in sound only.', false, 'The Drowned Crown (rumored)'],
  ];
  return defs.map((d, i) => {
    const r = rec(i);
    return {
      id: i, key: d[0].toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
      name: d[0], color: d[1], desc: d[2], safe: d[3],
      pveLv: [r, Math.min(maxLv, r + 3)], loot: Math.round((1 + 0.25 * i) * 100) / 100,
    };
  });
}
const LAYERS = HAS_M7 ? W.LAYERS : shimLayers();

// Chart triangle vertices — always derived from CORNERS·R so chart and zone
// math can never disagree (matches shared VERTS when the new world.js lands).
const VERTS = CORNERS.map(([cx, cz]) => ({ x: cx * R, z: cz * R }));

// Islands: normalized chart entries. On the V.01 world.js the coordinates are
// old-scale → multiply by MAP_SCALE and recompute the layer from zoneAt; on the
// M7 world.js they are already ×100 with .zone 0–14.
const ISL_SCALE = HAS_M7 ? 1 : MAP_SCALE;
const ISLANDS = (W.ISLANDS || []).map((p) => {
  const x = p.x * ISL_SCALE, z = p.z * ISL_SCALE;
  let zone = Number.isInteger(p.zone) && p.zone >= 0 && p.zone <= 14 ? p.zone : -1;
  if (!HAS_M7 || zone < 0) { const zn = zoneAt(x, z); zone = zn ? zn.layer : 0; }
  return { x, z, r: p.r, faction: p.faction, name: p.name, zone, goods: Array.isArray(p.goods) ? p.goods : [] };
});

// Deterministic rock scatter — same list the 3D world streams (old-scale list
// is ×MAP_SCALE'd on the V.01 module so relative places survive).
const ROCKS = (() => {
  try { return (typeof W.rocks === 'function' ? W.rocks() : []).map((r) => ({ x: r.x * ISL_SCALE, z: r.z * ISL_SCALE })); }
  catch (_) { return []; }
})();

// ---------- exact zone polygons (half-plane clipping — directive §3) ----------
// w_c(p) = 1/3 + ax·x + az·z  with ax = 2·cx/(3R). Every zone is an intersection
// of half-planes, so Sutherland–Hodgman clipping of the big triangle yields
// pixel-exact straight borders that agree with zoneAt() to the metre.
//   corner c, layer 0 : w_c ≥ 20/24                       (tip triangle)
//   corner c, layer L : (20−L)/24 ≤ w_c ≤ (21−L)/24       (parallel bands)
//   center   L (9–13) : T((27−L)/36) minus T((26−L)/36)   (nested rings)
//   center   14       : T(13/36)                          (core triangle)
// where T(v) = {all w_c ≤ v} is an inverted triangle (w_c ≤ v ⇔ −w_c ≥ v−1/3).
const WF = CORNERS.map(([cx, cz]) => ({ ax: 2 * cx / (3 * R), az: 2 * cz / (3 * R) }));

function clipGE(poly, nx, nz, rhs) { // keep the half-plane n·p ≥ rhs
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const fa = nx * a.x + nz * a.z - rhs, fb = nx * b.x + nz * b.z - rhs;
    if (fa >= 0) out.push(a);
    if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  return out;
}
function wclip(poly, c, v, ge) { // ge: w_c ≥ v, else w_c ≤ v
  const { ax, az } = WF[c];
  return ge ? clipGE(poly, ax, az, v - 1 / 3) : clipGE(poly, -ax, -az, 1 / 3 - v);
}
function triUp(v) { // T(v): all three weights ≤ v → inverted triangle
  let p = VERTS.map((p) => ({ x: p.x, z: p.z }));
  for (let c = 0; c < 3; c++) p = wclip(p, c, v, false);
  return p;
}

const REGIONS = (() => {
  const out = [];
  const tri = () => VERTS.map((p) => ({ x: p.x, z: p.z }));
  for (let c = 0; c < 3; c++) {
    out.push({ layer: 0, corner: c, poly: wclip(tri(), c, 20 / 24, true) });
    for (let L = 1; L <= 8; L++) {
      let p = wclip(tri(), c, (20 - L) / 24, true);
      p = wclip(p, c, (21 - L) / 24, false);
      out.push({ layer: L, corner: c, poly: p });
    }
  }
  for (let L = 9; L <= 13; L++) {
    out.push({ layer: L, corner: null, outer: triUp((27 - L) / 36), inner: triUp((26 - L) / 36) });
  }
  out.push({ layer: 14, corner: null, poly: triUp(13 / 36) });
  return out;
})();

function pointInPoly(poly, x, z) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
function inRegion(rg, x, z) {
  if (rg.outer) return pointInPoly(rg.outer, x, z) && !pointInPoly(rg.inner, x, z);
  return pointInPoly(rg.poly, x, z);
}

/**
 * regionAt(x, z) — the layer the CHART draws at (x,z), or null outside.
 * Cross-checkable against zoneAt(); exported for tests and the HUD workstream.
 */
export function regionAt(x, z) {
  for (const rg of REGIONS) if (inRegion(rg, x, z)) return rg.layer;
  return null;
}

/**
 * layerInfoAt(x, z) — everything a HUD needs to show "current layer
 * name + number" (WS-M7B task 5). {layer, corner, name, color, safe, pveLv}
 * or null when outside the world. Uses the shared zoneAt/LAYERS when present.
 */
export function layerInfoAt(x, z) {
  const zn = zoneAt(x, z);
  if (!zn) return null;
  const d = LAYERS[zn.layer] || {};
  return { layer: zn.layer, corner: zn.corner, name: d.name || '?', color: d.color || '#888', safe: !!d.safe, pveLv: d.pveLv || null };
}

// Normalized chart constants — exported for the harness/tests (no other consumer).
export const CHART = { MAP_SCALE, SIDE, R, CORNERS, VERTS, LAYERS, ISLANDS, ROCKS, zoneAt, pointAtWeight, REGIONS, regionAt, HAS_M7 };

// Green safe-line accent: the inland edge of each layer-0 tip (w_c = 20/24).
const SAFE_LINES = (() => {
  const lines = [];
  for (let c = 0; c < 3; c++) {
    const tip = wclip(VERTS.map((p) => ({ x: p.x, z: p.z })), c, 20 / 24, true);
    const wOf = (p) => 1 / 3 + WF[c].ax * p.x + WF[c].az * p.z;
    for (let i = 0; i < tip.length; i++) {
      const a = tip[i], b = tip[(i + 1) % tip.length];
      if (Math.abs(wOf(a) - 20 / 24) < 1e-9 && Math.abs(wOf(b) - 20 / 24) < 1e-9) lines.push({ a, b });
    }
  }
  return lines;
})();

// Label anchor of each region: corner bands on the corner→center axis, center
// zones on the centroid→bottom-edge-midpoint axis (z = R·(14.5−L)/12).
function regionLabelPoint(rg) {
  if (rg.corner != null) {
    const w = rg.layer === 0 ? 0.90 : (20.5 - rg.layer) / 24;
    return pointAtWeight(rg.corner, w);
  }
  return { x: 0, z: (R * (14.5 - rg.layer)) / 12 };
}

// ---------- chart constants ----------
const CELL = 1600;                     // fog-of-war cell size (m) — 100× map needs coarse cells
const REVEAL_R = 2000;                 // chart unlocked this far around the ship (m)
const ZOOM_MIN = 0.5;                  // "unzoom" floor
const ZOOM_MAX = 6000;                 // ≈ island scale (fit ≈ 1e-3 px/m → ≈ 4 px/m here)
const PAD = 46;                        // fit padding (px)
const FOG_KEY = 'td_fog_v4'; // v4: M7 100× map — bit-packed cells, fresh start by design
const FOG_COLOR = 'rgba(3,9,16,0.93)';

// chart bounds = triangle + margin (world x → screen right, world z → screen down)
const MX = R * 0.8660254;
const BX0 = -MX - 260, BX1 = MX + 260, BZ0 = -R - 260, BZ1 = R * 0.5 + 260;
const CX = (BX0 + BX1) / 2, CZ = (BZ0 + BZ1) / 2;
const COLS = Math.ceil((BX1 - BX0) / CELL), ROWS = Math.ceil((BZ1 - BZ0) / CELL);

// Adaptive grid / scale-bar steps (m).
const STEPS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000];

// Chart view constants — exported for the harness/tests (fit + world→screen).
export const CHART_VIEW = { BX0, BX1, BZ0, BZ1, CX, CZ, CELL, REVEAL_R, PAD, ZOOM_MIN, ZOOM_MAX, fit: null };

function b64enc(u8) { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); }
function b64dec(str) { const s = atob(str); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

/**
 * createMap(els, getState, onToggle, opts)
 *   els      — { ov, cv, revealIn, zoomVal, zin, zout, closeBtn } DOM nodes
 *   getState — () => ({ px, pz, h, faction, ships:[{x,z,f}] }) polled while open
 *   onToggle — (open:boolean) => void (used to hide the crosshair, etc.)
 *   opts     — { debug:true } → top-down chart view (all zones labeled, no fog,
 *              no ships/player) used by ?debugmap and the harness.
 */
export function createMap(els, getState, onToggle, opts) {
  const { ov, cv, revealIn, zoomVal, zin, zout, closeBtn } = els;
  const debug = !!(opts && opts.debug);
  const ctx = cv.getContext('2d');
  let CW = 0, CH = 0, dpr = 1; // canvas CSS size (CW/CH — never W: that is the world namespace!)
  let zoom = 1, panX = 0, panY = 0;
  let open = false, revealAll = debug;
  let dragging = false, dragX = 0, dragY = 0;

  // ---------- fog of war (one bit per cell, persisted) ----------
  const fog = new Uint8Array(Math.ceil(COLS * ROWS / 8));
  const fget = (i) => (fog[i >> 3] & (1 << (i & 7))) !== 0;
  const fset = (i) => { fog[i >> 3] |= 1 << (i & 7); };
  try {
    const s = localStorage.getItem(FOG_KEY);
    if (s) { const d = b64dec(s); if (d.length === fog.length) fog.set(d); } // exact size only — if CELL/bounds ever change, bump FOG_KEY or start fresh
  } catch (_) {}
  const fogCv = document.createElement('canvas'); // grid-resolution mask, scaled up soft
  fogCv.width = COLS; fogCv.height = ROWS;
  const fogCtx = fogCv.getContext('2d');
  let fogDirty = true, saveT = 0;

  function fogRedraw() {
    fogCtx.clearRect(0, 0, COLS, ROWS);
    fogCtx.fillStyle = FOG_COLOR;
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        if (!fget(r * COLS + c)) fogCtx.fillRect(c, r, 1, 1);
    fogDirty = false;
  }
  function fogFlush() { try { localStorage.setItem(FOG_KEY, b64enc(fog)); } catch (_) {} }
  function fogSave() { clearTimeout(saveT); saveT = setTimeout(fogFlush, 1500); }

  // unlock every cell within REVEAL_R of (px,pz) — called every frame by the game loop
  function revealAt(px, pz) {
    if (debug) return;
    const c0 = Math.max(0, Math.floor((px - REVEAL_R - BX0) / CELL));
    const c1 = Math.min(COLS - 1, Math.floor((px + REVEAL_R - BX0) / CELL));
    const r0 = Math.max(0, Math.floor((pz - REVEAL_R - BZ0) / CELL));
    const r1 = Math.min(ROWS - 1, Math.floor((pz + REVEAL_R - BZ0) / CELL));
    let changed = false;
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const cxw = BX0 + (c + 0.5) * CELL, czw = BZ0 + (r + 0.5) * CELL;
        if ((cxw - px) * (cxw - px) + (czw - pz) * (czw - pz) > REVEAL_R * REVEAL_R) continue;
        const i = r * COLS + c;
        if (!fget(i)) { fset(i); changed = true; }
      }
    if (changed) { fogDirty = true; fogSave(); }
  }

  // ---------- markets panel (built dynamically — index.html untouched) ----------
  let mktsPanel = null, mktsList = null, mktsSearch = null, mktsBtn = null;
  function buildMkts() {
    if (mktsPanel) return;
    mktsPanel = document.createElement('div');
    mktsPanel.id = 'mapMkts';
    mktsPanel.innerHTML =
      '<div id="mapMktsHead"><b>MARKETS</b>' +
      '<input id="mapMktsSearch" type="text" placeholder="Search goods… (e.g. Rum)" autocomplete="off">' +
      '<button id="mapMktsClose" title="Close markets">✕</button></div>' +
      '<div id="mapMktsList"></div>';
    ov.appendChild(mktsPanel);
    mktsList = mktsPanel.querySelector('#mapMktsList');
    mktsSearch = mktsPanel.querySelector('#mapMktsSearch');
    mktsPanel.querySelector('#mapMktsClose').onclick = () => mktsPanel.classList.remove('on');
    mktsSearch.oninput = () => renderMarkets(mktsSearch.value);
  }
  function zoneName(iz) { const L = LAYERS[iz]; return L ? L.name : 'Unknown waters'; }
  function renderMarkets(q) {
    if (!mktsList) return;
    q = (q || '').trim().toLowerCase();
    let html = '';
    for (const isl of ISLANDS) {
      const rows = isl.goods.map((gid) => {
        const g = W.GOODS[gid];
        if (!g) return '';
        if (q && !g.name.toLowerCase().includes(q)) return '';
        return `<div class="mk-row"><span>${g.icon} ${g.name}</span><span class="mk-price">≈ ⛁ ${W.buyPrice(gid, isl)}</span></div>`;
      }).join('');
      if (!rows) continue;
      const fac = W.FACTIONS[isl.faction];
      html += `<div class="mk-card"><div class="mk-head"><span class="mk-name">${fac.icon} ${isl.name}</span>` +
        `<span class="mk-zone">${zoneName(isl.zone)}</span></div>${rows}</div>`;
    }
    mktsList.innerHTML = html || '<div class="mk-empty">No markets match that search.</div>';
  }
  function toggleMkts() {
    buildMkts();
    const on = !mktsPanel.classList.contains('on');
    mktsPanel.classList.toggle('on', on);
    if (on) { mktsSearch.value = ''; renderMarkets(''); mktsSearch.focus(); }
  }

  // ---------- sizing / view fit ----------
  function fit() {
    const k = Math.min((CW - 2 * PAD) / (BX1 - BX0), (CH - 2 * PAD) / (BZ1 - BZ0));
    return Math.max(1e-6, k);
  }
  let fitK = 1e-6;
  function resize() {
    dpr = window.devicePixelRatio || 1;
    CW = ov.clientWidth; CH = ov.clientHeight;
    cv.width = Math.round(CW * dpr); cv.height = Math.round(CH * dpr);
    fitK = fit();
  }
  function clampPan() {
    const k = fitK * zoom;
    const cx = (BX0 + BX1) / 2, cz = (BZ0 + BZ1) / 2;
    const limX = ((BX1 - BX0) / 2) * k + CW / 2, limY = ((BZ1 - BZ0) / 2) * k + CH / 2;
    const cX = (cx - CX) * k, cY = (cz - CZ) * k; // world-center offset from pan origin
    panX = Math.max(cX - limX, Math.min(cX + limX, panX));
    panY = Math.max(cY - limY, Math.min(cY + limY, panY));
  }
  const zoomLabel = () => (zoom >= 10 ? Math.round(zoom) + '×' : Math.round(zoom * 100) + '%');
  function setZoom(z) {
    zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (zoomVal) zoomVal.textContent = zoomLabel();
    clampPan(); draw();
  }
  // zoom keeping the world point under screen (sx,sy) fixed
  function zoomAt(sx, sy, factor) {
    const k0 = fitK * zoom;
    const wx = (sx - CW / 2 - panX) / k0 + CX, wz = (sy - CH / 2 - panY) / k0 + CZ;
    const z0 = zoom;
    zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom * factor));
    if (zoom === z0) return;
    const k1 = fitK * zoom;
    panX = sx - CW / 2 - (wx - CX) * k1;
    panY = sy - CH / 2 - (wz - CZ) * k1;
    if (zoomVal) zoomVal.textContent = zoomLabel();
    clampPan(); draw();
  }

  // ---------- drawing helpers (world → screen via ctx transform) ----------
  function triPath() {
    ctx.beginPath();
    ctx.moveTo(VERTS[0].x, VERTS[0].z);
    ctx.lineTo(VERTS[1].x, VERTS[1].z);
    ctx.lineTo(VERTS[2].x, VERTS[2].z);
    ctx.closePath();
  }
  function polyPath(poly) {
    ctx.moveTo(poly[0].x, poly[0].z);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].z);
    ctx.closePath();
  }
  function haloText(txt, x, y, font, fill, align, k) {
    ctx.font = font; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3 / (k || 1); ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineJoin = 'round';
    ctx.strokeText(txt, x, y);
    ctx.fillStyle = fill; ctx.fillText(txt, x, y);
  }

  function draw() {
    if (!CW || !CH) return;
    const k = fitK * zoom;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CW, CH);
    ctx.fillStyle = '#04101a'; // outside-the-world void
    ctx.fillRect(0, 0, CW, CH);

    ctx.save();
    // world (CX,CZ) — the bounds center — sits at screen center + pan (same
    // convention as the old sx/sy helpers, zoomAt and clampPan).
    ctx.translate(CW / 2 + panX - CX * k, CH / 2 + panY - CZ * k);
    ctx.scale(k, k);

    // --- ocean inside the triangle (vertical gradient, screen-space anchored) ---
    const g = ctx.createLinearGradient(0, -R, 0, R * 0.5);
    g.addColorStop(0, '#0a2740'); g.addColorStop(0.55, '#082033'); g.addColorStop(1, '#061826');
    triPath(); ctx.fillStyle = g; ctx.fill();

    // --- adaptive distance grid (1 km … 500 km), clipped to the triangle ---
    let step = STEPS[STEPS.length - 1];
    for (const s of STEPS) { step = s; if (s * k >= 16) break; }
    ctx.save();
    triPath(); ctx.clip();
    ctx.strokeStyle = 'rgba(120,170,220,0.07)';
    ctx.lineWidth = 1 / k;
    ctx.beginPath();
    for (let x = Math.ceil(BX0 / step) * step; x <= BX1; x += step) { ctx.moveTo(x, BZ0); ctx.lineTo(x, BZ1); }
    for (let z = Math.ceil(BZ0 / step) * step; z <= BZ1; z += step) { ctx.moveTo(BX0, z); ctx.lineTo(BX1, z); }
    ctx.stroke();
    ctx.restore();

    // --- the 15 layers: exact fills (LAYERS[i].color) + straight borders ---
    const fillA = debug ? '55' : '30';
    for (const rg of REGIONS) {
      const col = (LAYERS[rg.layer] || {}).color || '#888888';
      ctx.beginPath();
      if (rg.outer) { polyPath(rg.outer); polyPath(rg.inner); }
      else polyPath(rg.poly);
      ctx.fillStyle = col + fillA;
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(170,200,230,0.20)';
      ctx.lineWidth = 1.2 / k;
      if (rg.outer) { ctx.beginPath(); polyPath(rg.outer); ctx.stroke(); ctx.beginPath(); polyPath(rg.inner); ctx.stroke(); }
      else { ctx.beginPath(); polyPath(rg.poly); ctx.stroke(); }
    }

    // --- coastline ---
    triPath();
    ctx.strokeStyle = 'rgba(201,162,39,0.55)';
    ctx.lineWidth = 2.4 / k;
    ctx.stroke();

    // --- green safe-line accent at each layer-0 tip (directive §3/§4) ---
    ctx.save();
    ctx.strokeStyle = '#3fb950';
    ctx.shadowColor = '#3fb950';
    ctx.shadowBlur = 8;
    ctx.lineWidth = 3 / k;
    ctx.beginPath();
    for (const ln of SAFE_LINES) { ctx.moveTo(ln.a.x, ln.a.z); ctx.lineTo(ln.b.x, ln.b.z); }
    ctx.stroke();
    ctx.restore();

    // --- rock scatter (deterministic; only meaningful once zoomed in) ---
    if (k > 0.05) {
      ctx.fillStyle = 'rgba(90,100,110,0.8)';
      for (const r of ROCKS) { ctx.beginPath(); ctx.arc(r.x, r.z, r.r, 0, Math.PI * 2); ctx.fill(); }
    }

    // --- islands: starter ports ringed in their faction color; small ports plain ---
    for (const isl of ISLANDS) {
      const ir = Math.max(isl.r, 13 / k); // keep tiny ports visible at world zoom (owner: smaller marker)
      const fac = W.FACTIONS[isl.faction];
      ctx.beginPath(); ctx.arc(isl.x, isl.z, ir, 0, Math.PI * 2);
      ctx.fillStyle = '#c9b27c'; ctx.fill();
      ctx.lineWidth = 2 / k; ctx.strokeStyle = fac ? fac.color : '#fff'; ctx.stroke();
      if (k * ir > 5) {
        haloText(isl.name, isl.x, isl.z - ir - 14 / k, `${Math.max(9, 11 / k)}px 'Segoe UI', sans-serif`, '#ffe9a8', null, k);
      }
    }

    // --- other ships ---
    const st = debug ? { ships: [] } : (getState ? getState() : null);
    if (st && st.ships) {
      for (const s of st.ships) {
        const fac = W.FACTIONS[s.f];
        ctx.beginPath(); ctx.arc(s.x, s.z, Math.max(14, 10 / k), 0, Math.PI * 2);
        ctx.fillStyle = fac ? fac.color : '#fff'; ctx.fill();
      }
    }

    // --- fog of war (masked to the triangle; lifted by "Reveal all") ---
    if (!debug && !revealAll) {
      if (fogDirty) fogRedraw();
      ctx.save();
      triPath(); ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(fogCv, BX0, BZ0, COLS * CELL, ROWS * CELL);
      ctx.restore();
    }

    // --- player heading arrow + reveal radius ring — drawn AFTER the fog so
    // your own ship stays visible even in unmapped water (the reveal hole is
    // only ~2 km across, far smaller than the marker at world zoom) ---
    if (!debug && st && Number.isFinite(st.px)) {
      ctx.beginPath(); ctx.arc(st.px, st.pz, REVEAL_R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(232,217,160,0.25)'; ctx.lineWidth = 1.5 / k; ctx.stroke();
      // owner request: arrow, not dot. main.js getState().h = ship rotation.y and
      // world forward = (sin h, cos h); canvas tip local (0,-ar) lands on
      // screen (sin φ, -cos φ) after rotate(φ), so φ = π − h.
      const hd = Number.isFinite(st.h) ? st.h : 0;
      const ar = Math.max(22, 16 / k);
      ctx.save();
      ctx.translate(st.px, st.pz);
      ctx.rotate(Math.PI - hd);
      ctx.beginPath();
      ctx.moveTo(0, -ar);
      ctx.lineTo(ar * 0.62, ar * 0.78);
      ctx.lineTo(0, ar * 0.3);
      ctx.lineTo(-ar * 0.62, ar * 0.78);
      ctx.closePath();
      ctx.fillStyle = '#ffd76a'; ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 2 / k; ctx.stroke();
      ctx.restore();
    }

    // --- zone labels: number + name ---
    if (!debug) {
      // normal chart: label each layer once — bands 0–8 down the Crown (top)
      // axis, center zones 9–14 down the middle axis (the old chart's habit).
      const seen = new Set();
      for (const rg of REGIONS) {
        if (rg.corner !== 0 && rg.corner !== null) continue;
        if (seen.has(rg.layer)) continue;
        seen.add(rg.layer);
        const L = LAYERS[rg.layer] || {};
        const p = regionLabelPoint(rg);
        haloText(`${rg.layer} · ${String(L.name || '?').toUpperCase()}`, p.x, p.z,
          `700 ${Math.max(10, 13 / k)}px 'Segoe UI', sans-serif`, 'rgba(232,238,245,0.92)', null, k);
        if (L.pveLv) haloText(`Lv ${L.pveLv[0]}–${L.pveLv[1]}`, p.x, p.z + Math.max(12, 15 / k),
          `${Math.max(8, 10 / k)}px 'Segoe UI', sans-serif`, 'rgba(200,215,230,0.75)', null, k);
      }
    } else {
      // debug view (§8): every zone labeled with number + name.
      for (const rg of REGIONS) {
        const L = LAYERS[rg.layer] || {};
        const p = regionLabelPoint(rg);
        haloText(`${rg.layer} ${L.name || '?'}`, p.x, p.z,
          `700 ${Math.max(10, 12 / k)}px 'Segoe UI', sans-serif`, 'rgba(255,255,255,0.95)', null, k);
      }
    }

    ctx.restore();

    // --- compass ---
    ctx.save();
    ctx.translate(CW - 54, 64);
    ctx.strokeStyle = 'rgba(201,162,39,0.8)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(6, 6); ctx.lineTo(0, 2); ctx.lineTo(-6, 6); ctx.closePath();
    ctx.fillStyle = '#c9a227'; ctx.fill();
    ctx.fillStyle = '#e8d9a0'; ctx.font = "700 10px 'Segoe UI', sans-serif";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', 0, -30);
    ctx.restore();

    // --- scale bar (adaptive: 100 m … 500 km) ---
    let barM = STEPS[0];
    for (const s of STEPS) { barM = s; if (s * k >= CW * 0.3) break; }
    const bw = Math.min(barM * k, CW * 0.4);
    ctx.save();
    ctx.strokeStyle = '#e8d9a0'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(16, CH - 22); ctx.lineTo(16 + bw, CH - 22);
    ctx.moveTo(16, CH - 26); ctx.lineTo(16, CH - 18);
    ctx.moveTo(16 + bw, CH - 26); ctx.lineTo(16 + bw, CH - 18);
    ctx.stroke();
    ctx.fillStyle = '#e8d9a0'; ctx.font = "11px 'Segoe UI', sans-serif";
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(barM >= 1000 ? `${barM / 1000} km` : `${barM} m`, 16, CH - 28);
    ctx.restore();

    // --- legend: the 15 layers with their chart colors ---
    const lw = 210, lh = 22 + LAYERS.length * 17 + 8;
    const lx = CW - lw - 14, ly = CH - lh - 44;
    if (ly > 40) {
      ctx.fillStyle = 'rgba(4,12,20,0.72)';
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(lx, ly, lw, lh, 8); else ctx.rect(lx, ly, lw, lh);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#c9a227'; ctx.font = "700 10px 'Segoe UI', sans-serif";
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('LAYERS · 15 ZONES', lx + 12, ly + 12);
      LAYERS.forEach((L, i) => {
        const yy = ly + 26 + i * 17;
        ctx.fillStyle = L.color;
        ctx.fillRect(lx + 12, yy - 5, 10, 10);
        ctx.fillStyle = L.safe ? '#8ce99a' : '#dfe8f2';
        ctx.font = "10px 'Segoe UI', sans-serif";
        ctx.fillText(`${L.id} · ${L.name}`, lx + 28, yy);
        if (L.pveLv) {
          ctx.fillStyle = 'rgba(200,215,230,0.6)';
          ctx.textAlign = 'right';
          ctx.fillText(`Lv ${L.pveLv[0]}–${L.pveLv[1]}`, lx + lw - 10, yy);
          ctx.textAlign = 'left';
        }
      });
    }
  }

  // ---------- input ----------
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = cv.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0012));
  }, { passive: false });
  cv.addEventListener('mousedown', (e) => { dragging = true; dragX = e.clientX; dragY = e.clientY; cv.style.cursor = 'grabbing'; });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    panX += e.clientX - dragX; panY += e.clientY - dragY;
    dragX = e.clientX; dragY = e.clientY;
    clampPan(); draw();
  });
  window.addEventListener('mouseup', () => { dragging = false; cv.style.cursor = 'grab'; });
  cv.addEventListener('dblclick', (e) => {
    const rect = cv.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, 1.6);
  });
  if (zin) zin.onclick = () => setZoom(zoom * 1.25);
  if (zout) zout.onclick = () => setZoom(zoom / 1.25);
  if (closeBtn) closeBtn.onclick = hideMap;
  if (revealIn) { revealIn.onchange = () => { revealAll = revealIn.checked; draw(); }; revealIn.checked = revealAll; }
  // markets button lives in index.html (not passed through els) — old contract
  const mktsBtnEl = document.getElementById('mapMktsBtn');
  if (mktsBtnEl) mktsBtnEl.onclick = toggleMkts;
  window.addEventListener('resize', () => { if (open) { resize(); draw(); } });

  // ---------- open / close ----------
  function showMap() {
    if (open) return;
    open = true;
    ov.classList.add('on');
    resize();
    if (zoomVal) zoomVal.textContent = zoomLabel();
    if (onToggle) onToggle(true);
  }
  function hideMap() {
    if (!open) return;
    open = false;
    ov.classList.remove('on');
    if (mktsPanel) mktsPanel.classList.remove('on'); // markets panel closes with the chart
    if (mktsSearch && mktsSearch.value) { mktsSearch.value = ''; renderMarkets(''); }
    if (onToggle) onToggle(false);
    fogFlush(); // persist immediately on close (debounced saves may still be pending)
  }
  function toggle() { if (open) hideMap(); else showMap(); }
  function update() { if (open) draw(); }

  return { toggle, close: hideMap, isOpen: () => open, update, revealAt, showMap, resize };
}

// ---------- ?debugmap self-boot (directive §8 top-down comparison view) ----------
// Renders the chart filling the viewport, every zone labeled with number+name,
// independent of main.js (which we do not own). Works on any page that loads
// this module — the game itself (?debugmap on the client URL) or a static
// harness. Screenshotted via .dev/m7c-debugmap-shot.mjs.
const DEBUG_BOOT = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debugmap');
if (DEBUG_BOOT && typeof document !== 'undefined') {
  const boot = () => {
    if (document.getElementById('tdDebugMap')) return; // module singleton guard
    const host = document.createElement('div');
    host.id = 'tdDebugMap';
    host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#04101a';
    const cv = document.createElement('canvas');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    host.appendChild(cv);
    (document.body || document.documentElement).appendChild(host);
    const stub = { textContent: '', checked: true, onchange: null, onclick: null };
    const api = createMap(
      { ov: host, cv, revealIn: stub, zoomVal: { ...stub }, zin: { ...stub }, zout: { ...stub }, closeBtn: { ...stub } },
      () => null, null, { debug: true },
    );
    api.showMap();
    const loop = () => { api.update(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    window.__tdDebugMap = { api, canvas: cv }; // hook for the CDP shot script
  };
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);
}