// They Drown — chart map (M key): a 2D canvas chart of the triangular sea.
// Zoom (wheel / +− / dbl-click, 75 % .. 1200 %), drag pan, fog of war that
// unlocks as the ship sails (persisted in localStorage) and a "Reveal all"
// checkbox that lifts the fog entirely. Pure canvas 2D — no Babylon dependency.
// The world model comes from /shared/world.js so the chart always matches the
// simulation bounds (same triangle, islands and rock scatter as the 3D world).
import { MAP, FACTIONS, ISLANDS, VERTS, rocks } from '/shared/world.js';

const CELL = 160;                      // fog-of-war cell size (m)
const REVEAL_R = 650;                  // chart unlocked this far around the ship (m)
const ZOOM_MIN = 0.75;                 // "unzoom" floor — 75 %
const ZOOM_MAX = 12;                   // very close
const PAD = 46;                        // fit padding (px)
const FOG_KEY = 'td_fog_v3'; // v3: origin-frame reveal fixed — earlier dev saves carry bogus blobs
const FOG_COLOR = 'rgba(3,9,16,0.93)';

// chart bounds = triangle + margin (world x → screen right, world z → screen down)
const MX = MAP.R * 0.8660254;
const BX0 = -MX - 260, BX1 = MX + 260, BZ0 = -MAP.R - 260, BZ1 = MAP.R * 0.5 + 260;
const CX = (BX0 + BX1) / 2, CZ = (BZ0 + BZ1) / 2;
const COLS = Math.ceil((BX1 - BX0) / CELL), ROWS = Math.ceil((BZ1 - BZ0) / CELL);

const ROCKS = rocks(); // deterministic scatter — same list the 3D world streams

function b64enc(u8) { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); }
function b64dec(str) { const s = atob(str); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }

/**
 * createMap(els, getState, onToggle)
 *   els      — { ov, cv, revealIn, zoomVal, zin, zout, closeBtn } DOM nodes
 *   getState — () => ({ px, pz, h, faction, ships:[{x,z,f}] }) polled while open
 *   onToggle — (open:boolean) => void (used to hide the crosshair, etc.)
 */
export function createMap(els, getState, onToggle) {
  const { ov, cv, revealIn, zoomVal, zin, zout, closeBtn } = els;
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  let zoom = 1, panX = 0, panY = 0;
  let open = false, revealAll = false;
  let dragging = false, dragX = 0, dragY = 0;

  // ---------- fog of war (one bit per cell, persisted) ----------
  const fog = new Uint8Array(COLS * ROWS);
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
        if (!fog[r * COLS + c]) fogCtx.fillRect(c, r, 1, 1);
    fogDirty = false;
  }
  function fogFlush() { try { localStorage.setItem(FOG_KEY, b64enc(fog)); } catch (_) {} }
  function fogSave() { clearTimeout(saveT); saveT = setTimeout(fogFlush, 1500); }

  // unlock every cell within REVEAL_R of (px,pz) — called every frame by the game loop
  function revealAt(px, pz) {
    const c0 = Math.max(0, Math.floor((px - REVEAL_R - BX0) / CELL));
    const c1 = Math.min(COLS - 1, Math.floor((px + REVEAL_R - BX0) / CELL));
    const r0 = Math.max(0, Math.floor((pz - REVEAL_R - BZ0) / CELL));
    const r1 = Math.min(ROWS - 1, Math.floor((pz + REVEAL_R - BZ0) / CELL));
    const r2 = REVEAL_R * REVEAL_R;
    let changed = false;
    for (let r = r0; r <= r1; r++) {
      const wz = BZ0 + (r + 0.5) * CELL;
      for (let c = c0; c <= c1; c++) {
        const i = r * COLS + c;
        if (fog[i]) continue;
        const wx = BX0 + (c + 0.5) * CELL;
        if ((wx - px) * (wx - px) + (wz - pz) * (wz - pz) <= r2) { fog[i] = 1; changed = true; }
      }
    }
    if (changed) { fogDirty = true; fogSave(); }
  }

  // ---------- transforms ----------
  const fit = () => Math.min((W - PAD * 2) / (BX1 - BX0), (H - PAD * 2) / (BZ1 - BZ0));
  const sx = (wx) => (wx - CX) * fit() * zoom + W / 2 + panX;
  const sy = (wz) => (wz - CZ) * fit() * zoom + H / 2 + panY;
  const wxOf = (mx) => (mx - W / 2 - panX) / (fit() * zoom) + CX;
  const wzOf = (my) => (my - H / 2 - panY) / (fit() * zoom) + CZ;

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = ov.clientWidth; H = ov.clientHeight;
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function clampPan() {
    const lx = (BX1 - BX0) * fit() * zoom / 2 + W / 2, ly = (BZ1 - BZ0) * fit() * zoom / 2 + H / 2;
    panX = Math.max(-lx, Math.min(lx, panX));
    panY = Math.max(-ly, Math.min(ly, panY));
  }
  function setZoom(z, ax, ay) {
    const nz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (ax !== undefined) { // keep the world point under the cursor pinned while zooming
      const wx = wxOf(ax), wz = wzOf(ay);
      zoom = nz;
      panX = ax - W / 2 - (wx - CX) * fit() * zoom;
      panY = ay - H / 2 - (wz - CZ) * fit() * zoom;
    } else zoom = nz;
    clampPan();
    zoomVal.textContent = Math.round(zoom * 100) + '%';
  }

  // ---------- drawing ----------
  function triPath() {
    ctx.beginPath();
    ctx.moveTo(sx(VERTS[0].x), sy(VERTS[0].z));
    ctx.lineTo(sx(VERTS[1].x), sy(VERTS[1].z));
    ctx.lineTo(sx(VERTS[2].x), sy(VERTS[2].z));
    ctx.closePath();
  }
  function draw() {
    if (fogDirty) fogRedraw();
    const st = getState();
    const k = fit() * zoom; // px per metre
    ctx.clearRect(0, 0, W, H);
    // uncharted void outside the triangle
    ctx.fillStyle = '#0a1119';
    ctx.fillRect(0, 0, W, H);
    // sea inside the triangle
    const g = ctx.createLinearGradient(0, sy(BZ0), 0, sy(BZ1));
    g.addColorStop(0, '#0d2b46'); g.addColorStop(1, '#0a1f33');
    triPath(); ctx.fillStyle = g; ctx.fill();
    // faint 1 km grid, clipped to the sea
    ctx.save(); triPath(); ctx.clip();
    const step = 1000 * k;
    if (step > 14) {
      ctx.strokeStyle = 'rgba(158,203,255,0.07)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = Math.ceil(BX0 / 1000) * 1000; x <= BX1; x += 1000) { ctx.moveTo(sx(x), sy(BZ0)); ctx.lineTo(sx(x), sy(BZ1)); }
      for (let z = Math.ceil(BZ0 / 1000) * 1000; z <= BZ1; z += 1000) { ctx.moveTo(sx(BX0), sy(z)); ctx.lineTo(sx(BX1), sy(z)); }
      ctx.stroke();
    }
    ctx.restore();
    // coastline
    triPath(); ctx.strokeStyle = 'rgba(126,178,222,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
    // safe-zone arcs + islands (sand ring, grass top, faction rim + glyph + label)
    ctx.textAlign = 'center';
    for (const isl of ISLANDS) {
      const f = FACTIONS[isl.faction];
      ctx.beginPath(); ctx.arc(sx(isl.x), sy(isl.z), MAP.SAFE_R * k, 0, 7);
      ctx.strokeStyle = f.css + '66'; ctx.setLineDash([5, 5]); ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
      const ir = Math.max(3, isl.r * k);
      ctx.beginPath(); ctx.arc(sx(isl.x), sy(isl.z), ir, 0, 7); ctx.fillStyle = '#c2b280'; ctx.fill();
      ctx.beginPath(); ctx.arc(sx(isl.x), sy(isl.z), ir * 0.62, 0, 7); ctx.fillStyle = '#4d8f3f'; ctx.fill();
      ctx.beginPath(); ctx.arc(sx(isl.x), sy(isl.z), ir + 2.5, 0, 7); ctx.strokeStyle = f.css; ctx.lineWidth = 1.5; ctx.stroke();
      if (ir > 5) {
        ctx.fillStyle = f.css; ctx.font = '700 12px Segoe UI, system-ui, sans-serif';
        ctx.fillText(f.glyph, sx(isl.x), sy(isl.z) + 4);
        ctx.fillStyle = '#dce7f2'; ctx.font = '600 11px Segoe UI, system-ui, sans-serif';
        ctx.fillText(f.name.toUpperCase(), sx(isl.x), sy(isl.z) + ir + 14);
      }
    }
    // rocks
    ctx.fillStyle = 'rgba(122,138,150,0.8)';
    const rr = Math.max(0.8, 10 * k * 0.12);
    for (const rk of ROCKS) { ctx.beginPath(); ctx.arc(sx(rk.x), sy(rk.z), rr, 0, 7); ctx.fill(); }
    // fog of war — grid mask scaled up with smoothing for soft edges
    if (!revealAll) {
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'medium';
      ctx.drawImage(fogCv, sx(BX0), sy(BZ0), (BX1 - BX0) * k, (BZ1 - BZ0) * k);
    }
    // other ships — hidden inside the fog unless reveal-all is on
    for (const s of st.ships) {
      if (!revealAll) {
        const c = Math.floor((s.x - BX0) / CELL), r = Math.floor((s.z - BZ0) / CELL);
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS || !fog[r * COLS + c]) continue;
      }
      const f = FACTIONS[s.f] || FACTIONS[0];
      ctx.beginPath(); ctx.arc(sx(s.x), sy(s.z), 3.5, 0, 7);
      ctx.fillStyle = f.css; ctx.fill();
      ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = 1; ctx.stroke();
    }
    // player marker (heading arrow) + reveal-radius ring
    {
      const px = sx(st.px), pz = sy(st.pz);
      ctx.beginPath(); ctx.arc(px, pz, REVEAL_R * k, 0, 7);
      ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1; ctx.stroke();
      const f = FACTIONS[st.faction] || FACTIONS[0];
      ctx.save();
      ctx.translate(px, pz);
      ctx.rotate(Math.PI - st.h); // world +z is screen-down; heading 0 = +z
      ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(4.5, 5); ctx.lineTo(0, 2.5); ctx.lineTo(-4.5, 5); ctx.closePath();
      ctx.fillStyle = f.css; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
    }
    // compass + 1 km scale bar
    ctx.fillStyle = 'rgba(220,231,242,0.75)'; ctx.font = '700 12px Segoe UI, system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('N', W - 26, 26);
    ctx.beginPath(); ctx.moveTo(W - 26, 30); ctx.lineTo(W - 26, 44);
    ctx.strokeStyle = 'rgba(220,231,242,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    const km = 1000 * k;
    if (km > 20 && km < W - 60) {
      const bx = 16, by = H - 22;
      ctx.strokeStyle = 'rgba(220,231,242,0.8)'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx, by); ctx.lineTo(bx + km, by);
      ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by + 4);
      ctx.moveTo(bx + km, by - 4); ctx.lineTo(bx + km, by + 4);
      ctx.stroke();
      ctx.fillStyle = 'rgba(220,231,242,0.8)'; ctx.font = '11px Segoe UI, system-ui, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText('1 km', bx + km + 6, by + 4);
    }
  }

  // ---------- input ----------
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0012), e.offsetX, e.offsetY);
  }, { passive: false });
  cv.addEventListener('dblclick', (e) => setZoom(zoom * 1.8, e.offsetX, e.offsetY));
  cv.addEventListener('mousedown', (e) => {
    if (e.button === 0) { dragging = true; dragX = e.clientX; dragY = e.clientY; cv.style.cursor = 'grabbing'; }
  });
  addEventListener('mousemove', (e) => {
    if (!dragging) return;
    panX += e.clientX - dragX; panY += e.clientY - dragY;
    dragX = e.clientX; dragY = e.clientY;
    clampPan();
  });
  addEventListener('mouseup', (e) => {
    if (e.button === 0 && dragging) { dragging = false; cv.style.cursor = 'grab'; }
  });
  ov.addEventListener('contextmenu', (e) => e.preventDefault()); // no OS menu over the chart
  revealIn.onchange = () => { revealAll = revealIn.checked; };
  zin.onclick = () => setZoom(zoom * 1.5, W / 2, H / 2);
  zout.onclick = () => setZoom(zoom / 1.5, W / 2, H / 2);
  closeBtn.onclick = () => hideMap();
  addEventListener('resize', () => { if (open) resize(); });
  addEventListener('beforeunload', fogFlush); // don't lose fog still queued in the debounce when the tab closes

  // ---------- open / close ----------
  function showMap() {
    if (open) return;
    open = true;
    ov.classList.add('on');
    resize();
    zoomVal.textContent = Math.round(zoom * 100) + '%';
    if (onToggle) onToggle(true);
  }
  function hideMap() {
    if (!open) return;
    open = false;
    ov.classList.remove('on');
    if (onToggle) onToggle(false);
    fogFlush(); // persist immediately on close (debounced saves may still be pending)
  }
  function toggle() { if (open) hideMap(); else showMap(); }
  function update() { if (open) draw(); }

  return { toggle, close: hideMap, isOpen: () => open, update, revealAt };
}