// They Drown — chart map (M key): a 2D canvas chart of the triangular sea.
// Zoom (wheel / +− / dbl-click, 75 % .. 1200 %), drag pan, fog of war that
// unlocks as the ship sails (persisted in localStorage) and a "Reveal all"
// checkbox that lifts the fog entirely. Pure canvas 2D — no Babylon dependency.
// The world model comes from /shared/world.js so the chart always matches the
// simulation bounds (same triangle, islands and rock scatter as the 3D world).
import { MAP, FACTIONS, ISLANDS, VERTS, LAYERS, GOODS, buyPrice, REEF, reefOpenings, rocks } from '/shared/world.js';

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
  // similar triangle shrunk toward the centroid (0,0) by factor s — the set of
  // points with triDist >= (1-s)*inradius, i.e. one depth-layer boundary
  function triPathScaled(s) {
    ctx.beginPath();
    ctx.moveTo(sx(VERTS[0].x * s), sy(VERTS[0].z * s));
    ctx.lineTo(sx(VERTS[1].x * s), sy(VERTS[1].z * s));
    ctx.lineTo(sx(VERTS[2].x * s), sy(VERTS[2].z * s));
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
    // depth-layer bands — painter's algorithm: fill the largest triangle first,
    // then each inner boundary triangle (scaled toward the centroid) paints over
    // the centre. With the 4 equal 975 m bands (min 0/975/1950/2925, inradius
    // 3900) the boundaries sit at s = 0.75 / 0.5 / 0.25, so the visible L0
    // region is the ring between the coast and s = 0.75.
    const INR = MAP.R / 2; // inradius — triDist 0 at the border, INR at the centroid
    ctx.save(); triPath(); ctx.clip();
    for (let i = 0; i < LAYERS.length; i++) {
      const s = Math.max(0, (INR - LAYERS[i].min) / INR);
      triPathScaled(s);
      ctx.fillStyle = LAYERS[i].color + '26'; // ~0.15 alpha
      ctx.fill();
    }
    // faint 1px outlines at each layer boundary (975 / 1950 / 2925 m) so the
    // zone edges read clearly
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
    for (let i = 1; i < LAYERS.length; i++) {
      triPathScaled(Math.max(0, (INR - LAYERS[i].min) / INR));
      ctx.stroke();
    }
    ctx.restore();
    // coastline
    triPath(); ctx.strokeStyle = 'rgba(126,178,222,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
    // islands — all 13: the 3 faction starters (faction glyph + rim) and the
    // 10 trade ports (anchor glyph + gold rim), each with a name label above.
    // Starters also get a faint sanctuary circle (MAP.SAFE_R) and a dashed
    // reef ring (REEF.r) whose two reefOpenings(f) angles show as gaps.
    ctx.textAlign = 'center';
    for (const isl of ISLANDS) {
      const X = sx(isl.x), Y = sy(isl.z);
      const starter = isl.faction >= 0;
      const f = starter ? FACTIONS[isl.faction] : null;
      if (starter) {
        // sanctuary — very faint circle at MAP.SAFE_R
        ctx.beginPath(); ctx.arc(X, Y, MAP.SAFE_R * k, 0, 7);
        ctx.strokeStyle = 'rgba(140,233,154,0.16)'; ctx.lineWidth = 1; ctx.stroke();
        // reef ring with the two openings as gaps
        const gaps = reefOpenings(isl.faction);
        const rr = REEF.r * k, gh = REEF.gapHalf;
        ctx.beginPath();
        ctx.arc(X, Y, rr, gaps[0] + gh, gaps[1] - gh);
        ctx.moveTo(X + Math.cos(gaps[1] + gh) * rr, Y + Math.sin(gaps[1] + gh) * rr);
        ctx.arc(X, Y, rr, gaps[1] + gh, gaps[0] - gh + Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,122,102,0.55)'; ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
      }
      const ir = Math.max(3, isl.r * k);
      ctx.beginPath(); ctx.arc(X, Y, ir, 0, 7); ctx.fillStyle = '#c2b280'; ctx.fill();
      ctx.beginPath(); ctx.arc(X, Y, ir * 0.62, 0, 7); ctx.fillStyle = starter ? '#4d8f3f' : '#8a6d3b'; ctx.fill();
      ctx.beginPath(); ctx.arc(X, Y, ir + 2.5, 0, 7);
      ctx.strokeStyle = starter ? f.css : '#e0b84f'; ctx.lineWidth = 1.5; ctx.stroke();
      if (ir > 5) {
        ctx.fillStyle = starter ? f.css : '#ffe9a8';
        ctx.font = '700 11px Segoe UI, system-ui, sans-serif';
        ctx.fillText(starter ? f.glyph : '⚓', X, Y + 4);
        ctx.fillStyle = starter ? '#dce7f2' : '#ffe9a8';
        ctx.font = '600 10px Segoe UI, system-ui, sans-serif';
        ctx.fillText(isl.name.toUpperCase(), X, Y - ir - 6);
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
    // zone labels — drawn AFTER the fog so they stay readable over uncharted
    // water too (the chart is the only place depth zones are ever shown).
    // NAME + "Lv a–b": Abyss at the centroid, Deep Waters mid-band on the left
    // side, Shallows/Patrol Waters along the axis toward the top vertex.
    ctx.textAlign = 'center';
    for (let i = 0; i < LAYERS.length; i++) {
      const L = LAYERS[i];
      const width = (isFinite(L.max) ? L.max : L.min + 900) - L.min; // band width (m)
      if (width * k < 26) continue; // band too thin on screen at this zoom
      const mid = L.min + width / 2;
      let lx, lz;
      if (i === LAYERS.length - 1) { lx = 0; lz = 0; } // Abyss — centroid
      else if (i === LAYERS.length - 2) {              // Deep Waters — left mid-band
        const mx = (VERTS[0].x + VERTS[1].x) / 2, mz = (VERTS[0].z + VERTS[1].z) / 2;
        const s = 1 - mid / INR; // scale the edge midpoint toward the centroid
        lx = mx * s; lz = mz * s;
      } else {                                          // Shallows/Patrols — top axis
        const s = (INR - mid) / INR;
        lx = 0; lz = VERTS[0].z * s;
      }
      const X = sx(lx), Y = sy(lz);
      ctx.font = '700 11px Segoe UI, system-ui, sans-serif';
      ctx.strokeStyle = 'rgba(5,10,16,0.85)'; ctx.lineWidth = 3;
      ctx.strokeText(L.name.toUpperCase(), X, Y);
      ctx.fillStyle = L.color;
      ctx.fillText(L.name.toUpperCase(), X, Y);
      const lv = 'Lv ' + L.pveLv[0] + '–' + L.pveLv[1];
      ctx.font = '600 10px Segoe UI, system-ui, sans-serif';
      ctx.strokeText(lv, X, Y + 13);
      ctx.fillStyle = 'rgba(220,231,242,0.92)';
      ctx.fillText(lv, X, Y + 13);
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
    // depth-layer legend — screen space, right side below the compass
    {
      const rows = LAYERS.slice().reverse(); // Abyss first — matches the centre-out bands
      const lw = 182, rowH = 17, pad = 9;
      const lh = pad * 2 + rows.length * rowH;
      const lx = W - 14 - lw, ly = 56; // compass sits at top-right (y ≤ 44) — no overlap
      ctx.fillStyle = 'rgba(8,15,24,0.78)';
      ctx.fillRect(lx, ly, lw, lh);
      ctx.strokeStyle = 'rgba(126,178,222,0.35)'; ctx.lineWidth = 1;
      ctx.strokeRect(lx + 0.5, ly + 0.5, lw - 1, lh - 1);
      ctx.textAlign = 'left';
      for (let i = 0; i < rows.length; i++) {
        const L = rows[i], ry = ly + pad + i * rowH + 9;
        ctx.fillStyle = L.color; ctx.fillRect(lx + 8, ry - 7, 10, 10);
        ctx.fillStyle = '#dce7f2'; ctx.font = '600 11px Segoe UI, system-ui, sans-serif';
        ctx.fillText(L.name, lx + 24, ry + 2);
        const range = isFinite(L.max) ? L.min + '–' + L.max + 'm' : L.min + 'm+';
        ctx.fillStyle = 'rgba(220,231,242,0.55)'; ctx.font = '10px Segoe UI, system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(range, lx + lw - 8, ry + 2);
        ctx.textAlign = 'left';
      }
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

  // ---------- markets panel (tab next to the chart controls) ----------
  // A scrollable list of every island with the goods it sells; the search box
  // filters by good name (case-insensitive substring) down to the islands
  // that stock it, showing that item's price. Markup lives in index.html.
  const mktsBtn = document.getElementById('mapMktsBtn');
  const mktsPanel = document.getElementById('mapMkts');
  const mktsSearch = document.getElementById('mapMktsSearch');
  const mktsList = document.getElementById('mapMktsList');
  const mktsClose = document.getElementById('mapMktsClose');
  function renderMarkets(q) {
    if (!mktsList) return;
    q = (q || '').trim().toLowerCase();
    let html = '';
    for (const isl of ISLANDS) {
      let goods = isl.goods;
      if (q) {
        const hits = GOODS.filter((g) => isl.goods.includes(g.id) && g.name.toLowerCase().includes(q));
        if (!hits.length) continue; // island doesn't sell anything matching
        goods = hits.map((g) => g.id);
      }
      const zoneName = LAYERS[isl.zone] ? LAYERS[isl.zone].name : '—';
      html += '<div class="mk-card"><div class="mk-head"><span class="mk-name">' + isl.name + '</span>' +
        '<span class="mk-zone">' + zoneName + '</span></div>';
      for (const gid of goods) {
        const g = GOODS[gid];
        html += '<div class="mk-row"><span>' + g.name + '</span><span class="mk-price">' + buyPrice(gid, isl) + ' g</span></div>';
      }
      html += '</div>';
    }
    mktsList.innerHTML = html || '<div class="mk-empty">No island sells that.</div>';
  }
  if (mktsBtn && mktsPanel && mktsList) {
    renderMarkets('');
    mktsBtn.onclick = () => mktsPanel.classList.toggle('on');
    if (mktsClose) mktsClose.onclick = () => mktsPanel.classList.remove('on');
    if (mktsSearch) mktsSearch.oninput = () => renderMarkets(mktsSearch.value);
  }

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
    if (mktsPanel) mktsPanel.classList.remove('on'); // markets panel closes with the chart
    if (mktsSearch && mktsSearch.value) { mktsSearch.value = ''; renderMarkets(''); }
    if (onToggle) onToggle(false);
    fogFlush(); // persist immediately on close (debounced saves may still be pending)
  }
  function toggle() { if (open) hideMap(); else showMap(); }
  function update() { if (open) draw(); }

  return { toggle, close: hideMap, isOpen: () => open, update, revealAt };
}