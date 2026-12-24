// They Drown client — Babylon vC (next-gen perf edition): top-down PvPvE.
// Full port of the Three.js client (game/client/js/main.js) 1:1 on Babylon.js:
// same netcode, same ship physics, same buoyancy, same HUD. vC extras:
// WebGPU-first engine bootstrap (WebGL2 fallback), F3 perf chip, 500 ms rock
// streaming cadence, pooled FX handled inside ships.js.
import { MAP, FACTIONS, ISLANDS, distToHome, xpForLevel, CANNONS, effFromCos } from '/shared/world.js';
import { createSea, waveY as seaWaveY } from './sea.js';
import { createFFTOcean } from './fftsea.js';
import { buildWorld } from './world.js';
import { ShipNet, Shots, buildSloop, preloadSloop, createWake } from './ships.js';
import { createWeather } from './weather.js';
import { sound } from './sound.js';
import { createMap } from './map.js';

// ---------- settings (persisted) ----------
const settings = (() => {
  let s = { v: 1, glare: 0.45, shake: true, volume: 0.9 };
  try { Object.assign(s, JSON.parse(localStorage.getItem('td_settings') || '{}')); } catch (_) {}
  return s;
})();
function saveSettings() { try { localStorage.setItem('td_settings', JSON.stringify(settings)); } catch (_) {} }
saveSettings(); // write defaults on first visit so persisted state always exists (Deep B3)

(async () => {
// ---------- engine bootstrap: WebGPU first, WebGL2 fallback ----------
const canvas = document.getElementById('c');
let engine = null;
if (navigator.gpu) {
  try {
    const webgpu = new BABYLON.WebGPUEngine(canvas, { antialias: true, stencil: false });
    await webgpu.initAsync();
    engine = webgpu;
  } catch (_) {
    engine = null; // adapter refused — fall through to WebGL2
  }
}
if (!engine) engine = new BABYLON.Engine(canvas, true, { stencil: false }, false); // adaptToDeviceRatio=false → pixelRatio 1 (Deep QC fill-rate)

const scene = new BABYLON.Scene(engine);
scene.useRightHandedSystem = true; // match the Three client's winding + aim math
scene.clearColor = new BABYLON.Color4(0.023, 0.071, 0.118, 1);
const ipc = scene.imageProcessingConfiguration;
ipc.toneMappingEnabled = true;
ipc.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
ipc.exposure = 1.12;
const camera = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 105, -80), scene);
camera.fov = 55 * Math.PI / 180; // vertical fov, same as the Three camera
camera.minZ = 1;
camera.maxZ = 6000;
camera.setTarget(BABYLON.Vector3.Zero());
addEventListener('resize', () => engine.resize());

const sea = createSea(scene, ISLANDS);
const world = buildWorld(scene);
const ships = new ShipNet(scene);
const shots = new Shots(scene);
const weather = createWeather(scene);

// ---------- FFT ocean (WebGPU compute) — Popov72 OceanDemo ----------
// Compiled verbatim from the Babylon playground snippet (#YX6IB8 rev 758) into
// ./ocean/ocean-demo.js; fftsea.js wires it into this scene. WebGL2 (no
// compute shaders) keeps the Gerstner sea plane as fallback.
let fftSea = null;
if (engine.getCaps().supportComputeShaders) {
  try {
    // SkyBox reads scene.activeCameras[0].position (playground line ~1633) and
    // the array is still empty before the first render — seed it like the demo.
    scene.activeCameras = [camera];
    fftSea = await createFFTOcean(scene, camera, { light: weather.sun });
    const skyC = scene.getMeshByName('skyC');
    if (skyC) skyC.isVisible = false; // demo SkyMaterial sky replaces our dome
    sea.mesh.isVisible = false;       // Gerstner plane off
    fftSea.skybox.skyMaterial.sunPosition.set(-0.4, 0.6, 0.3).normalize();
    fftSea.setWeather({ ws: 9, wd: 0 });
    // shoreline foam: islands + rocks feed the depth renderer
    fftSea.depthRenderer.getDepthMap().renderList.push(
      ...scene.meshes.filter((m) => /^(isl|rockBase|foamBase)/.test(m.name)));
  } catch (e) {
    console.warn('FFT ocean failed — Gerstner fallback', e);
    fftSea = null;
  }
}
const waveY = (x, z, t, wB, amp) => (fftSea ? fftSea.heightAt(x, z) : seaWaveY(x, z, t, wB, amp));
document.title = 'TD vC · ' + (fftSea ? 'FFT ocean' : 'Gerstner sea');

// ---------- UI: faction select ----------
let selFaction = -1;
const cardsEl = document.getElementById('cards');
FACTIONS.forEach((f) => {
  const d = document.createElement('div');
  d.className = 'fcard';
  d.style.setProperty('--acc', f.css);
  d.innerHTML = `<div class="g">${f.glyph}</div><h2>${f.name}</h2>
    <div class="sea">Beginner seas: ${f.sea}</div>
    <div class="trim"><i style="background:${f.css}"></i><i style="background:#${f.sail.toString(16).padStart(6, '0')}"></i><i style="background:#${f.accent.toString(16).padStart(6, '0')}"></i></div>`;
  d.onclick = () => {
    selFaction = f.id;
    document.querySelectorAll('.fcard').forEach((c) => c.classList.remove('sel'));
    d.classList.add('sel');
    updStart();
  };
  cardsEl.appendChild(d);
});
const nameIn = document.getElementById('nameIn');
const startBtn = document.getElementById('start');
nameIn.oninput = updStart;
function updStart() { startBtn.disabled = !(nameIn.value.trim() && selFaction >= 0); }

// ---------- settings panel ----------
const setPanel = document.getElementById('setPanel');
document.getElementById('gearBtn').onclick = () => setPanel.classList.toggle('open');
const glareIn = document.getElementById('glareIn'), glareVal = document.getElementById('glareVal');
const shakeIn = document.getElementById('shakeIn');
const volIn = document.getElementById('volIn'), volVal = document.getElementById('volVal');
function applySettings() {
  sea.setGlare(settings.glare);
  sound.setVolume(settings.volume);
  glareIn.value = settings.glare; glareVal.textContent = Math.round(settings.glare * 100) + '%';
  shakeIn.checked = settings.shake;
  volIn.value = settings.volume; volVal.textContent = Math.round(settings.volume * 100) + '%';
}
glareIn.oninput = () => { settings.glare = +glareIn.value; sea.setGlare(settings.glare); glareVal.textContent = Math.round(settings.glare * 100) + '%'; saveSettings(); };
shakeIn.onchange = () => { settings.shake = shakeIn.checked; saveSettings(); };
volIn.oninput = () => { settings.volume = +volIn.value; sound.setVolume(settings.volume); volVal.textContent = Math.round(settings.volume * 100) + '%'; saveSettings(); };
applySettings();

// ---------- F3 perf chip (vC) ----------
const perfChip = document.getElementById('perfChip');
addEventListener('keydown', (e) => {
  if (e.code === 'F3') { e.preventDefault(); perfChip.classList.toggle('on'); }
});
let perfT = 0;

// ---------- state ----------
let ws = null, myId = -1, myFaction = 0, myLv = 1, myXp = 0, myLoot = 0, myHp = 100, isAdmin = false;
let myShip = null, snapPx = 0, snapPz = 0, haveSnap = false, spawned = false;
let myWake = null, tGlobal = 0;
let weatherNow = { state: 'BREEZE', wd: 0, ws: 9, amp: 1, fog: 0.35, shadow: 450, vis: 750, sun: 1 };
const keys = {};
const xh = document.getElementById('xh');
let lastAim = null;
// Right-drag orbit camera: hold the right button and drag to swing around the ship;
// a quick right-click (no drag) still inspects. yaw/pitch glide home on release.
const orbit = { active: false, dragged: false, pid: -1, startX: 0, startY: 0, lastX: 0, lastY: 0, yaw: 0, pitch: 0, yawT: 0, pitchT: 0 };
let mapUI = null; // chart map (M) — created below, guarded in handlers until then
addEventListener('mousemove', (e) => {
  lastAim = e;
  xh.style.left = e.clientX + 'px';
  xh.style.top = e.clientY + 'px';
});
let cannonIdx = 1; // Long Gun by default; 1/2/3 switch cannon type
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); fire(); }
  if (e.code === 'KeyM' && mapUI && myShip) mapUI.toggle(); // chart map — in-game only
  if (e.code === 'Escape' && mapUI) mapUI.close();
  if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
    cannonIdx = +e.code.slice(5) - 1;
    send({ t: 'cannon', i: cannonIdx });
    updCannonHud();
  }
});
addEventListener('keyup', (e) => (keys[e.code] = false));
function updCannonHud() {
  const c = CANNONS[cannonIdx];
  document.getElementById('cannonHud').textContent =
    `[${cannonIdx + 1}] ${c.name} · ±${c.cone}° · ${c.range}m`;
}
updCannonHud();
// Block the browser context menu (capture phase) so a held right-button drag is never
// hijacked by the OS menu — that "mouse stuck" feeling. Still allow it on inputs/textareas
// (right-click paste) and links (open-in-new-tab) so normal browser UX isn't broken.
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'A')) return;
  e.preventDefault();
}, true);
// Right-drag orbit via pointer events: setPointerCapture keeps the drag alive even if
// the cursor leaves the canvas, and a held right button registers reliably in every
// browser. Left-click fire stays on mousedown below (untouched).
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 2) return; // left button is handled by mousedown
  orbit.active = true; orbit.dragged = false; orbit.pid = e.pointerId;
  orbit.startX = orbit.lastX = e.clientX;
  orbit.startY = orbit.lastY = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* capture is an enhancement — window listeners below cover the drag if it fails */ }
  e.preventDefault();
});
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 2) return; // right button is the orbit, handled by pointerdown
  if (orbit.active) return; // no accidental fire while orbit-dragging
  if (myShip) fire(e);
});
addEventListener('pointermove', (e) => {
  if (!orbit.active || e.pointerId !== orbit.pid) return; // only the orbiting pointer drives it
  const dx = e.clientX - orbit.lastX, dy = e.clientY - orbit.lastY;
  orbit.lastX = e.clientX; orbit.lastY = e.clientY;
  if (Math.abs(e.clientX - orbit.startX) + Math.abs(e.clientY - orbit.startY) > 6) orbit.dragged = true;
  orbit.yawT -= dx * 0.005;
  orbit.pitchT = Math.max(-0.75, Math.min(0.5, orbit.pitchT + dy * 0.004));
});
addEventListener('pointerup', (e) => {
  if (!orbit.active || e.button !== 2 || e.pointerId !== orbit.pid) return;
  orbit.active = false; orbit.pid = -1;
  try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  if (!orbit.dragged) inspect(e); // quick right-click = inspect
  orbit.yawT = 0; orbit.pitchT = 0; // glide back to the follow cam
});
// If the browser cancels the pointer (OS gesture, etc.) the drag is over — reset so the
// camera can never stay latched in orbit mode.
addEventListener('pointercancel', (e) => {
  if (!orbit.active || e.pointerId !== orbit.pid) return;
  orbit.active = false; orbit.pid = -1;
  orbit.yawT = 0; orbit.pitchT = 0;
});

// ---------- chart map (M) ----------
// Canvas chart of the triangular sea: zoom/pan, fog of war unlocked by sailing
// (persisted), and a "Reveal all" checkbox. See map.js for the drawing side.
mapUI = createMap({
  ov: document.getElementById('mapOv'), cv: document.getElementById('mapCv'),
  revealIn: document.getElementById('mapReveal'), zoomVal: document.getElementById('mapZoom'),
  zin: document.getElementById('mapZin'), zout: document.getElementById('mapZout'),
  closeBtn: document.getElementById('mapClose'),
}, () => ({
  px: myShip ? myShip.position.x : 0,
  pz: myShip ? myShip.position.z : 0,
  h: myShip ? myShip.rotation.y : 0,
  faction: myFaction,
  ships: [...ships.map].filter(([id]) => id !== myId)
    .map(([id, s]) => ({ x: s.g.position.x, z: s.g.position.z, f: (entsInfo[id] || {}).f || 0 })),
}), (isOpen) => { xh.style.display = isOpen || !myShip ? 'none' : 'block'; }); // hide crosshair over the chart
document.getElementById('mapBtn').onclick = () => { if (myShip) mapUI.toggle(); };

// ---------- aiming (picking ray → y=0 plane) ----------
const groundPlane = new BABYLON.Plane(0, 1, 0, 0);
function groundPoint(e) {
  const ray = scene.createPickingRay(e.clientX, e.clientY, BABYLON.Matrix.Identity(), camera);
  const dist = ray.intersectsPlane(groundPlane);
  if (dist === null || dist <= 0) return null;
  return ray.origin.add(ray.direction.scale(dist));
}
let entsInfo = {};
function inspect(e) {
  const gp = groundPoint(e);
  if (!gp || !myShip) return;
  let best = null, bd = 60;
  const dSelf = Math.hypot(gp.x - myShip.position.x, gp.z - myShip.position.z);
  if (dSelf < bd) { bd = dSelf; best = { self: true }; } // own ship wins ties — a farther remote must not steal the inspect (Deep QC M7)
  for (const [id, s] of ships.map) {
    const d = Math.hypot(gp.x - s.g.position.x, gp.z - s.g.position.z);
    if (d < bd) { bd = d; best = Object.assign({ id }, entsInfo[id] || {}); }
  }
  const el = document.getElementById('insp');
  if (!best) { el.style.display = 'none'; return; }
  let html;
  if (best.self) html = `<b>${nameIn.value.trim()}</b> (you)<br>${FACTIONS[myFaction].name} · Lv ${myLv}`;
  else {
    const fac = FACTIONS[best.f] || { name: '?' };
    const att = best.ty === 1 ? (best.ag ? 'Hostile — provoked' : 'Passive drifter') : best.f === myFaction ? 'Friendly' : 'Hostile player';
    html = `<b>${best.n || 'Ship'}</b><br>${fac.name} · Lv ${best.lv || '?'}<br>hull ~${best.hp || '?'} · ${att}`;
  }
  el.innerHTML = html;
  el.style.display = 'block';
  clearTimeout(inspect.t);
  inspect.t = setTimeout(() => (el.style.display = 'none'), 6000);
}
function aimDir(e) {
  const gp = groundPoint(e);
  if (gp && myShip) {
    const d = gp.subtract(myShip.position); d.y = 0;
    if (d.lengthSquared() < 1) return null;
    return d.normalize();
  }
  return null;
}
let lastFireAt = -1e9;
function fire(e) {
  if (!ws || ws.readyState !== 1 || !myShip) return;
  const c = CANNONS[cannonIdx];
  // local reload gate (server rejects anyway — both sides gate, Deep QC trap 5)
  if (performance.now() - lastFireAt < c.reload) return;
  const ev = e || lastAim;
  let d = ev ? aimDir(ev) : null;
  const f = new BABYLON.Vector3(Math.sin(myShip.rotation.y), 0, Math.cos(myShip.rotation.y));
  if (!d) d = f.clone();
  // (1) the crosshair side picks the cannon: port or starboard — from the RAW
  // cursor dir, before any clamping
  const rx = f.z, rz = -f.x;
  const sgn = d.x * rx + d.z * rz >= 0 ? 1 : -1;
  // (2) clamp the aim into the cannon cone around the beam normal (broadside
  // rule: shots only fly from the sides, cone/range per cannon type)
  const coneRad = c.cone * Math.PI / 180;
  const na = Math.atan2(rx * sgn, rz * sgn), da = Math.atan2(d.x, d.z);
  let rel = da - na;
  while (rel > Math.PI) rel -= 2 * Math.PI;
  while (rel < -Math.PI) rel += 2 * Math.PI;
  rel = Math.max(-coneRad, Math.min(coneRad, rel));
  const ca = na + rel;
  d.set(Math.sin(ca), 0, Math.cos(ca));
  const mx = myShip.position.x + rx * sgn * 5, mz = myShip.position.z + rz * sgn * 5;
  ws.send(JSON.stringify({ t: 'fire', dx: d.x, dz: d.z, side: sgn > 0 ? 's' : 'p', cannon: cannonIdx }));
  shots.volley(mx, mz, myShip.rotation.y); // ripple bow→stern like the reference broadside
  shots.fire(mx + d.x * 3, mz + d.z * 3, d.x, d.z);
  sound.cannonSmall([0.4, 0.6, 0.85][cannonIdx]); // small gun report; big boom reserved for future heavier guns
  // recoil heel: broadside kick rolls the hull away from the fired side
  // (per-cannon impulse; roll spring ζ≈0.42 is underdamped so it snaps + rebounds)
  if (myShip.userData) myShip.userData.bRv = (myShip.userData.bRv || 0) - sgn * (CANNONS[cannonIdx].recoil || 0.24);
  lastFireAt = performance.now();
  xh.classList.toggle('s', sgn > 0);
}

// ---------- net ----------
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host + '/ws');
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name: nameIn.value.trim(), faction: selFaction }));
  ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  ws.onclose = () => toast('Disconnected from server.');
}
startBtn.onclick = async () => {
  document.getElementById('ov').style.display = 'none';
  sound.init();
  await preloadSloop(scene); // uses /client/assets/sloop.glb when present
  myShip = buildSloop(scene, selFaction); // vC arg order: (scene, factionId)
  myShip.userData = {}; // TransformNode clone root has no userData — snap loop writes .sp into it
  if (fftSea) fftSea.depthRenderer.getDepthMap().renderList.push(...myShip.getChildMeshes(false));
  myWake = createWake(scene); // vC wake takes no wave fn — update() supplies it
  xh.style.left = '-100px'; xh.style.top = '-100px';
  xh.style.display = 'block';
  connect();
};

function onMsg(m) {
  if (m.t === 'init') {
    myId = m.id; myFaction = m.faction; myLv = m.lv; myXp = m.xp; myLoot = m.loot; isAdmin = m.admin;
    setWeather(m.weather);
    document.getElementById('hName').textContent = m.name + '  ' + FACTIONS[myFaction].glyph + (isAdmin ? ' ⚙' : '');
    toast('Welcome aboard, ' + m.name + '. Home waters: ' + FACTIONS[myFaction].sea);
  } else if (m.t === 'snap') {
    snapPx = m.px; snapPz = m.pz; haveSnap = true;
    // first authoritative fix: place the hull at its spawn directly. Lerping from the
    // origin would drag a fog-of-war corridor across the whole chart and glide the camera.
    if (myShip && !spawned) { myShip.position.x = m.px; myShip.position.z = m.pz; spawned = true; }
    // reconcile own heading + speed with the authority (wrapped delta, Deep QC)
    if (myShip && typeof m.h === 'number') {
      let dh = m.h - myShip.rotation.y;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      myShip.rotation.y += dh * 0.15;
    }
    if (myShip && typeof m.sp === 'number') myShip.userData.sp = m.sp;
    const seen = new Set();
    for (const s of m.s) { seen.add(s.i); entsInfo[s.i] = s; ships.snap(s.i, s.x, s.z, s.h, s.f, s.lv, s.ty, s.n, s.sp); }
    for (const id of [...ships.map.keys()]) if (!seen.has(id) && id !== myId) ships.remove(id);
    if (m.hp !== undefined) { myHp = m.hp; document.getElementById('hp').style.width = Math.max(0, myHp) + '%'; }
    if (typeof m.xp === 'number') myXp = m.xp; // XP bar + gold track live off the authoritative snapshot (Deep QC M17/M18)
    if (typeof m.loot === 'number') myLoot = m.loot;
  } else if (m.t === 'weath') setWeather(m.w);
  else if (m.t === 'ev') onEv(m.e);
}
function onEv(e) {
  if (e.k === 'shot' || e.k === 'eshot') {
    shots.fire(e.x, e.z, e.dx, e.dz);
    shots.flash(e.x, e.z); // muzzle flash for remote shots too
    // (own shot sound is played locally in fire() — small gun report)
  } else if (e.k === 'hit') {
    floater(e.x, e.z, e.d);
    if (myShip && Math.hypot(e.x - myShip.position.x, e.z - myShip.position.z) < 30) {
      sound.hit();
      const fl = document.getElementById('flash');
      fl.style.opacity = 1;
      setTimeout(() => (fl.style.opacity = 0), 180);
      loop.shake = 1;
    }
  } else if (e.k === 'sink') { shots.splash(e.x, e.z); sound.splash(); if (e.g) toast('Sunk! +' + e.g + ' loot'); }
  else if (e.k === 'loot') { sound.pickup(); toast('+' + e.g + ' gold'); }
  else if (e.k === 'lvl') { myLv = e.lv; if (typeof e.xp === 'number') myXp = e.xp; toast('⭐ ' + e.m); }
  else if (e.k === 'zone') toast(e.m);
  else if (e.k === 'sunk') { toast('☠ ' + e.m); spawned = false; } // server relocates us — re-snap on the next snapshot instead of lerping a fog corridor home
}
function setWeather(w) {
  weatherNow = w;
  weather.set(w);
  if (fftSea) fftSea.setWeather(w);
  document.getElementById('wchip').firstChild.textContent = w.state + ' ';
  document.getElementById('warrow').style.transform = 'rotate(' + (w.wd * 180 / Math.PI + 90) + 'deg)';
  document.getElementById('wspd').textContent = Math.round(w.ws) + ' m/s';
  sound.wind(Math.min(1, w.ws / 24));
}
function floater(x, z, d) {
  // world → screen via the manual view*projection (verified: getTransformMatrix is
  // all-zeros before the first render, but floaters only happen after it)
  const v = BABYLON.Vector3.Project(
    new BABYLON.Vector3(x, 3, z),
    BABYLON.Matrix.Identity(),
    scene.getTransformMatrix(),
    camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
  );
  const el = document.createElement('div');
  el.className = 'dmg';
  el.textContent = '-' + d;
  el.style.left = v.x + 'px';
  el.style.top = v.y + 'px';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 850);
}
function toast(msg, ms) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  if (ms) t.style.animationDuration = ms + 'ms';
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => t.remove(), (ms || 4000) + 100);
}

// ---------- main loop ----------
let lastT = performance.now(), rockT = 0;
const camOff = new BABYLON.Vector3(0, 105, -80);
// Orbit camera basis derived from the default follow offset (spherical around the ship):
// R = distance, E0 = elevation, A0 = azimuth. yaw/pitch offsets rotate this basis.
const ORBIT_R = camOff.length();
const ORBIT_E0 = Math.asin(camOff.y / ORBIT_R);
const ORBIT_A0 = Math.atan2(camOff.x, camOff.z);
const windVec = (wd) => ({ x: Math.sin(wd), z: Math.cos(wd) });
function loop() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const t = now / 1000;

  // local ship prediction (EXACT mirror of server physics — shared polar table)
  if (myShip && haveSnap) {
    const th = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 0.6 : 0);
    // helm ramp (tides-of-fortune feel): rate-limited rudder, not a snap.
    // 2.2/s building, 4.5/s reversing the helm, 3.5/s centring on release.
    const ruTarget = (keys.KeyA || keys.ArrowLeft ? 1 : 0) + (keys.KeyD || keys.ArrowRight ? -1 : 0);
    const ud0 = myShip.userData;
    let ruRate = ruTarget === 0 ? 3.5 : (ruTarget * (ud0.ru || 0) < 0 ? 4.5 : 2.2);
    const ruStep = ruRate * dt;
    ud0.ru = (ud0.ru || 0) + Math.max(-ruStep, Math.min(ruStep, ruTarget - (ud0.ru || 0)));
    const ru = ud0.ru;
    if (ws && ws.readyState === 1 && now - (loop.iT || 0) > 66) {
      loop.iT = now;
      ws.send(JSON.stringify({ t: 'input', th, ru: Math.round(ru * 1000) / 1000 }));
    }
    const w = windVec(weatherNow.wd);
    const fx = Math.sin(myShip.rotation.y), fz = Math.cos(myShip.rotation.y);
    const cosT = fx * w.x + fz * w.z;
    const eff = effFromCos(cosT); // shared polar — same curve as the server
    const down = Math.max(0, cosT);
    const smooth01 = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
    let sp = myShip.userData.sp || 0;
    if (th >= 0) sp += 13 * eff * th * (1 + (weatherNow.ws - 9) * 0.03) * dt;
    else { sp *= 1 - 2.5 * (-th) * dt; if (Math.abs(sp) < 0.5) sp -= 2.0 * eff * (-th) * dt; }
    sp *= 1 - 1.1 * dt;
    // downwind push channel (wind carries you from behind)
    const push = 4.5 * down * down * (0.35 + weatherNow.ws / 24);
    const ud = myShip.userData;
    ud.vx = (ud.vx || 0) + w.x * push * dt;
    ud.vz = (ud.vz || 0) + w.z * push * dt;
    const maxSp = 16 + weatherNow.ws * 0.25;
    sp = Math.max(-3, Math.min(maxSp, sp));
    myShip.userData.sp = sp;
    const spN = Math.min(1, Math.abs(sp) / 9);
    const gate = 0.25 + 0.75 * smooth01((Math.abs(sp) - 0.5) / 2.5);
    const damp = 1 - 0.25 * Math.max(0, Math.min(1, (Math.abs(sp) - 12) / 16));
    myShip.rotation.y += ru * dt * (0.7 + 1.2 * spN) * gate * damp;
    // leeway: drift with the wind, reduced when running dead downwind
    const lea = 2.5 * (0.3 + (0.7 * weatherNow.ws) / 24) * (1 - 0.6 * down);
    if (Math.abs(sp) > 0.5) { ud.vx += w.x * lea * dt; ud.vz += w.z * lea * dt; }
    ud.vx *= (1 - 1.6 * dt); ud.vz *= (1 - 1.6 * dt);
    myShip.position.x += (fx * sp + ud.vx) * dt;
    myShip.position.z += (fz * sp + ud.vz) * dt;
    // soft correct to authoritative
    myShip.position.x += (snapPx - myShip.position.x) * 0.12;
    myShip.position.z += (snapPz - myShip.position.z) * 0.12;
  }
  const px = myShip ? myShip.position.x : 0, pz = myShip ? myShip.position.z : 0;
  if (myShip && mapUI && spawned) mapUI.revealAt(px, pz); // fog unlocks as you sail — also while the chart is closed; wait for the first authoritative fix so the origin never gets charted

  // buoyancy: 5 wave samples → heave/pitch/roll on damped springs
  // (tides-of-fortune feel: the hull rides the Gerstner sea instead of sliding)
  if (myShip) {
    const ud = myShip.userData;
    const wB = windVec(weatherNow.wd);
    const bfx = Math.sin(myShip.rotation.y), bfz = Math.cos(myShip.rotation.y);
    const L = 13, B = 4.5; // sloop length / beam (m)
    const hC = waveY(px, pz, t, wB, weatherNow.amp);
    const hBow = waveY(px + bfx * L * 0.42, pz + bfz * L * 0.42, t, wB, weatherNow.amp);
    const hStern = waveY(px - bfx * L * 0.42, pz - bfz * L * 0.42, t, wB, weatherNow.amp);
    const hPort = waveY(px - bfz * B * 0.5, pz + bfx * B * 0.5, t, wB, weatherNow.amp);
    const hStbd = waveY(px + bfz * B * 0.5, pz - bfx * B * 0.5, t, wB, weatherNow.amp);
    const wantY = (hC + hBow + hStern + hPort + hStbd) / 5 - 0.35; // sit at draft
    const wantPitch = Math.atan2(hStern - hBow, L * 0.84); // bow-high → nose up
    const sideWind = wB.x * bfz - wB.z * bfx; // wind across the beam (+ = from port)
    const heel = sideWind * 0.012 * Math.min(1, weatherNow.ws / 20);
    const wantRoll = Math.atan2(hPort - hStbd, B) * 0.6 + heel;
    const spr = (key, vkey, want, k, c) => {
      ud[vkey] = (ud[vkey] || 0) + ((want - (ud[key] || 0)) * k - (ud[vkey] || 0) * c) * dt;
      ud[key] = (ud[key] || 0) + ud[vkey] * dt;
    };
    spr('bY', 'bYv', wantY, 6, 3.5);
    spr('bP', 'bPv', wantPitch, 8, 3.0);
    spr('bR', 'bRv', wantRoll, 7, 2.2); // slightly lively roll
    myShip.position.y = ud.bY;
    myShip.rotation.x = ud.bP; // Babylon euler order is YXZ — pitch/roll under heading, like Three
    myShip.rotation.z = ud.bR;
  }

  if (fftSea) fftSea.update();
  else sea.update(t, px, pz, camera.position, weatherNow);
  weather.update(t, px, pz);
  tGlobal = t;
  ships.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp), camera.position, weatherNow.vis);
  if (myShip && myWake) {
    myWake.push(px, pz, myShip.rotation.y, myShip.userData.sp || 0, now);
    myWake.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp) * 0.5, camera.position, weatherNow.vis);
  }
  shots.update();
  if (now - rockT > 500) { rockT = now; world.streamRocks(px, pz); } // vC cadence

  // camera lead-in: drift ahead of velocity (Deep: biggest feel upgrade) + hit shake
  const sp0 = myShip ? myShip.userData.sp || 0 : 0;
  const leadT = myShip
    ? new BABYLON.Vector3(Math.sin(myShip.rotation.y) * sp0 * 0.5, 0, Math.cos(myShip.rotation.y) * sp0 * 0.5)
    : new BABYLON.Vector3();
  if (leadT.length() > 45) leadT.normalize().scaleInPlace(45);
  loop.lead = loop.lead || new BABYLON.Vector3();
  BABYLON.Vector3.LerpToRef(loop.lead, leadT, 0.06, loop.lead);
  loop.shake = Math.max(0, (loop.shake || 0) - dt * 6);
  const sh = settings.shake ? loop.shake * 1.5 : 0;
  // Right-drag orbit: smoothly swing the follow offset around the ship; glide home on release.
  const oK = Math.min(1, dt * 10);
  orbit.yaw += (orbit.yawT - orbit.yaw) * oK;
  orbit.pitch += (orbit.pitchT - orbit.pitch) * oK;
  const oE = Math.max(0.12, Math.min(1.45, ORBIT_E0 + orbit.pitch));
  const oA = ORBIT_A0 + orbit.yaw;
  const oX = ORBIT_R * Math.cos(oE) * Math.sin(oA);
  const oZ = ORBIT_R * Math.cos(oE) * Math.cos(oA);
  const oY = ORBIT_R * Math.sin(oE);
  camera.position.set(
    px + oX + loop.lead.x + (Math.random() - 0.5) * sh,
    oY,
    pz + oZ + loop.lead.z + (Math.random() - 0.5) * sh
  );
  camera.setTarget(new BABYLON.Vector3(px + loop.lead.x * 0.5, 0, pz + loop.lead.z * 0.5));

  // HUD
  if (myShip) {
    const dh = distToHome(myFaction, px, pz);
    const inSafe = dh < MAP.SAFE_R;
    // danger tier badge (Dark Orbit vibe): safe port waters -> first -> mid -> deep -> maw
    const tier = dh < 900 ? 0 : dh < 2600 ? 1 : dh < 5200 ? 2 : dh < 7800 ? 3 : 4;
    const badge = document.getElementById('badge');
    if (badge.dataset.t !== String(tier)) {
      const first = badge.dataset.t === undefined; // no zone chime on the spawn frame (Deep QC M10)
      badge.dataset.t = tier;
      badge.textContent = ['SAFE — port waters', 'FIRST WATERS', 'MID WATERS', 'DEEP WATERS', 'THE MAW'][tier];
      badge.className = tier === 0 ? 'safe' : 'hostile';
      if (!first) { if (tier === 0) sound.zoneSafe(); else sound.zoneHostile(); }
    }
    const pveLv = Math.max(1, Math.min(30, 1 + Math.floor(dh / 700)));
    document.getElementById('zone').innerHTML = inSafe
      ? `${FACTIONS[myFaction].sea} — safe beginner seas${myLv < MAP.BEGINNER_LV ? ' (lv ' + myLv + '/' + MAP.BEGINNER_LV + ')' : ' — unlocked'}`
      : `Open water — hostile · PvE ≈ lv ${pveLv}`;
    document.getElementById('hSub').textContent = `${FACTIONS[myFaction].name} · Lv ${myLv} · ${myLoot} gold · ${Math.round(px)},${Math.round(pz)}`;
    const cur = xpForLevel(myLv), next = xpForLevel(myLv + 1);
    document.getElementById('xp').style.width = Math.max(0, Math.min(100, ((myXp - cur) / (next - cur)) * 100)) + '%';
  }

  // F3 perf chip (vC): fps + active meshes + engine backend
  if (perfChip.classList.contains('on') && now - perfT > 250) {
    perfT = now;
    const backend = engine instanceof BABYLON.WebGPUEngine ? 'WebGPU' : 'WebGL2';
    perfChip.textContent = `${Math.round(engine.getFps())} fps · ${scene.getActiveMeshes().length} meshes · ${backend}`;
  }

  if (mapUI) mapUI.update(); // chart redraws only while open (no-op otherwise)
  scene.render();
}
engine.runRenderLoop(loop);
})();