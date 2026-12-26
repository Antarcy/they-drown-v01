// They Drown client — Babylon vC (next-gen perf edition): top-down PvPvE.
// Full port of the Three.js client (game/client/js/main.js) 1:1 on Babylon.js:
// same netcode, same ship physics, same buoyancy, same HUD. vC extras:
// WebGPU-first engine bootstrap (WebGL2 fallback), F3 perf chip, 500 ms rock
// streaming cadence, pooled FX handled inside ships.js.
import { MAP, FACTIONS, ISLANDS, xpForLevel, CANNONS, effFromCos, LAYERS, layerAt, QUESTS, SKILLS, CARGO_CAP, inSanctuary } from '/shared/world.js';
import { createSea, waveY as seaWaveY } from './sea.js';
import { createFFTOcean } from './fftsea.js';
import { buildWorld } from './world.js';
import { ShipNet, Shots, buildSloop, preloadSloop, preloadAllModels, createWake } from './ships.js';
import { createWeather } from './weather.js';
import { sound } from './sound.js';
import { createMap } from './map.js';
import { createTradePanel } from './trade.js';
import { initSky, updateSky } from './sky.js'; // SPEC §17: physically-based sky + 60-min day/night (additive)
import { initLighting, updateLighting } from './lighting.js'; // SPEC §17 lighting/post: cascaded shadows, light budget, god rays, grade (additive — after sky so sun/light state is consistent)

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
const camera = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 62, -62), scene); // RTS default (see camOff)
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
initSky(scene); // SPEC §17 sky: after the FFT block so it can adopt the demo SkyBox if present
const lighting = initLighting(scene, { camera }); // SPEC §17 post/lighting AFTER sky init (reads/overrides scene light state consistently; try/catch inside per subsystem)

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
// trade economy state — mirrored from the authoritative snapshot (co / cg / dk)
let myCoins = 0, myCargo = [], lastLy = -999, inSanctNow = false, sanctInit = false;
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
let cannonIdx = 1; // Long Gun — the default auto-attack cannon (type-switch removed; the skill bar owns 1-5)

// ---------- skill bar state (bottom toolbar, keys 1-5) ----------
let autoOn = true;            // slot 1 toggle — mirrored from snap `au`
let myQIdx = 0, myQProg = 0;  // main-quest progress — mirrored from snap `q`
let skillCd = {};             // {skillId: readyTimestamp} — mirrored from snap `sk`
let lastAutoFire = -1e9;      // client-side auto-attack throttle
// Exact mirror of the server's skillUnlocked() — keep the two in sync.
function skillUnlockedClient(id) {
  if (id === 1) return true;
  if (id === 2) return myQIdx >= 2;
  if (id === 3) return myQIdx >= 4;
  if (id === 4) return myLv >= 8;
  if (id === 5) return myQIdx >= 5;
  return false;
}
function useSkill(id) {
  if (id === 1) { // slot 1 = auto-attack toggle (no cooldown — it rides the cannon reload)
    autoOn = !autoOn;
    send({ t: 'auto', on: autoOn });
    toast(autoOn ? '⚔ Auto-attack ON' : '⚔ Auto-attack OFF', 1500);
    updSkillbar();
    return;
  }
  if (!skillUnlockedClient(id)) { toast('🔒 That skill is not yours yet.', 1800); return; }
  send({ t: 'skill', s: id });
}
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); fire(); }
  if (e.code === 'KeyM' && mapUI && myShip) mapUI.toggle(); // chart map — in-game only
  if (e.code === 'Escape' && mapUI) mapUI.close();
  if (e.code === 'Digit1') useSkill(1);
  else if (e.code === 'Digit2') useSkill(2);
  else if (e.code === 'Digit3') useSkill(3);
  else if (e.code === 'Digit4') useSkill(4);
  else if (e.code === 'Digit5') useSkill(5);
});
addEventListener('keyup', (e) => (keys[e.code] = false));

// ---------- skill bar (bottom toolbar, keys 1-5) ----------
const skillbarEl = document.getElementById('skillbar');
const skillSlots = [];
SKILLS.forEach((sk) => {
  const d = document.createElement('div');
  d.className = 'skill';
  d.innerHTML = `<span class="skkey">${sk.id}</span><span class="skicon">${sk.icon}</span>` +
    `<span class="skname">${sk.name}</span><div class="skcd"></div><span class="skcdtext"></span><div class="sklock">🔒</div>`;
  d.title = sk.desc;
  d.onclick = () => useSkill(sk.id);
  skillbarEl.appendChild(d);
  skillSlots.push(d);
});
function updSkillbar() {
  const now = Date.now();
  skillSlots.forEach((d, i) => {
    const sk = SKILLS[i];
    d.classList.toggle('locked', !skillUnlockedClient(sk.id));
    const cdEl = d.querySelector('.skcd'), txEl = d.querySelector('.skcdtext');
    if (sk.id === 1) { // auto-attack: show the on/off state, no cooldown sweep
      d.classList.toggle('active', autoOn);
      cdEl.style.height = '0%'; txEl.textContent = '';
    } else {
      d.classList.remove('active');
      const remain = Math.max(0, (skillCd[sk.id] || 0) - now);
      const frac = sk.cd > 0 ? remain / sk.cd : 0;
      cdEl.style.height = (frac * 100).toFixed(1) + '%';
      txEl.textContent = remain > 0 ? Math.ceil(remain / 1000) : '';
    }
  });
}

// ---------- quest tracker (top-left, under the player card) ----------
const questEl = document.getElementById('quest');
function updQuest() {
  const q = QUESTS[myQIdx];
  if (!q) { questEl.style.display = 'none'; return; }
  let desc = q.desc;
  if (q.type === 'kill' || q.type === 'killKind') desc += ` — ${myQProg}/${q.count}`;
  questEl.style.display = 'block';
  questEl.innerHTML = `<div class="qhead">⚑ VOYAGE ${myQIdx + 1} / ${QUESTS.length}</div>` +
    `<div class="qtitle">${q.title}</div><div class="qdesc">${desc}</div>`;
}
updQuest(); updSkillbar(); // initial paint before the first snapshot

// ---------- zone title card + cargo HUD + trade panel (created dynamically — no index.html markup) ----------
const uiCss = document.createElement('style');
uiCss.textContent = `
#zc{position:fixed;inset:0;z-index:15;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;opacity:0;text-align:center;transition:opacity .4s ease}
#zc .t{font-size:54px;font-weight:800;letter-spacing:8px;text-shadow:0 2px 14px #000c,0 0 42px #0008}
#zc .s{font-size:15px;margin-top:10px;opacity:.92;letter-spacing:1px;text-shadow:0 1px 6px #000c}
#cargo{position:fixed;bottom:82px;left:50%;transform:translateX(-50%);z-index:6;display:flex;gap:8px;pointer-events:none}
#cargo .pill{background:#00000088;border:1px solid #ffffff2a;border-radius:14px;padding:4px 12px;font-size:12px;color:#e8eef5;white-space:nowrap}
#cargo .pill.coins{color:#ffd76a}
#cargo .pill.full{border-color:#f85149;color:#ff8f8a;background:#3d0a0a88}
`;
document.head.appendChild(uiCss);

// Zone title card (MMO-style): one element, never stacked — a new card replaces
// the running one. Fade in .4s → hold 2.2s → fade out .8s, all via opacity.
const zcEl = document.createElement('div');
zcEl.id = 'zc';
zcEl.innerHTML = '<div class="t"></div><div class="s"></div>';
document.body.appendChild(zcEl);
let zcTimer = null;
function showZoneCard(title, sub, color) {
  clearTimeout(zcTimer); // replace any card in flight
  zcEl.querySelector('.t').textContent = title;
  zcEl.querySelector('.t').style.color = color;
  zcEl.querySelector('.s').textContent = sub;
  zcEl.style.transition = 'opacity .4s ease';
  zcEl.style.opacity = '1';
  zcTimer = setTimeout(() => {
    zcEl.style.transition = 'opacity .8s ease';
    zcEl.style.opacity = '0';
  }, 2600); // 0.4s fade-in + 2.2s hold, then the 0.8s fade-out
}

// Cargo + coins chip, parked just above the skill bar
const cargoEl = document.createElement('div');
cargoEl.id = 'cargo';
cargoEl.innerHTML = `<span class="pill" id="cargoHold">Hold 0/${CARGO_CAP}</span><span class="pill coins" id="cargoCoins">⛁ 0</span>`;
document.body.appendChild(cargoEl);
const cargoHoldEl = cargoEl.querySelector('#cargoHold');
const cargoCoinsEl = cargoEl.querySelector('#cargoCoins');
function updCargoHud() {
  const used = myCargo.reduce((a, p) => a + p[1], 0);
  cargoHoldEl.textContent = `Hold ${used}/${CARGO_CAP}`;
  cargoHoldEl.classList.toggle('full', used >= CARGO_CAP); // red when the hold is full
  cargoCoinsEl.textContent = '⛁ ' + myCoins;
}

const tradeUI = createTradePanel({ send }); // docked-at-island buy/sell panel (js/trade.js)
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
  orbit.pitchT = Math.max(-0.75, Math.min(0.7, orbit.pitchT + dy * 0.004)); // wider pitch: near top-down ↔ low horizon
});
addEventListener('pointerup', (e) => {
  if (!orbit.active || e.button !== 2 || e.pointerId !== orbit.pid) return;
  orbit.active = false; orbit.pid = -1;
  try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  if (!orbit.dragged) inspect(e); // quick right-click = inspect
  // free view: the orbit angle stays exactly where the player left it — no glide home
});
// If the browser cancels the pointer (OS gesture, etc.) the drag is over — just release
// the latch; the camera keeps the angle the player set (free view).
addEventListener('pointercancel', (e) => {
  if (!orbit.active || e.pointerId !== orbit.pid) return;
  orbit.active = false; orbit.pid = -1;
});

// ---------- RTS camera: wheel zoom + middle-drag free pan ----------
// Wheel = zoom (scales the orbit radius). Middle-drag = pan the focus across the sea
// (grab-the-ground style). FREE VIEW: once panned, the focus is world-anchored and stays
// exactly where the player left it — the camera never snaps back on its own. A deliberate
// middle-click (no drag) re-anchors the view onto the ship.
let camZoom = 1;
const camFree = { on: false, x: 0, z: 0 }; // world-anchored focus, set on first pan drag
const pan = { active: false, pid: -1, startX: 0, startY: 0, lastX: 0, lastY: 0, dragged: false };
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  camZoom = Math.max(0.45, Math.min(2.2, camZoom * (e.deltaY > 0 ? 1.1 : 0.9)));
}, { passive: false });
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 1) return; // middle button = pan (left = fire, right = orbit)
  pan.active = true; pan.dragged = false; pan.pid = e.pointerId;
  pan.startX = pan.lastX = e.clientX;
  pan.startY = pan.lastY = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* window listeners below cover the drag */ }
  e.preventDefault(); // also kills the middle-click autoscroll bubble
});
addEventListener('pointermove', (e) => {
  if (!pan.active || e.pointerId !== pan.pid) return;
  const dx = e.clientX - pan.lastX, dy = e.clientY - pan.lastY;
  pan.lastX = e.clientX; pan.lastY = e.clientY;
  if (Math.abs(e.clientX - pan.startX) + Math.abs(e.clientY - pan.startY) > 6) pan.dragged = true;
  if (!pan.dragged) return;
  // first pan movement: seed the world anchor from the current view focus (no jump)
  if (!camFree.on) { camFree.on = true; camFree.x = loop.focus.x; camFree.z = loop.focus.z; }
  // screen delta → world delta on the camera's ground basis, scaled so the pan
  // tracks the cursor 1:1 with the ground at the current zoom
  const fwd = camera.getDirection(BABYLON.Axis.Z); fwd.y = 0;
  if (fwd.lengthSquared() > 1e-6) fwd.normalize();
  const right = camera.getDirection(BABYLON.Axis.X); right.y = 0;
  if (right.lengthSquared() > 1e-6) right.normalize();
  const k = 2 * ORBIT_R0 * camZoom * Math.tan(camera.fov / 2) / Math.max(1, engine.getRenderHeight());
  camFree.x += (-right.x * dx + fwd.x * dy) * k;
  camFree.z += (-right.z * dx + fwd.z * dy) * k;
});
addEventListener('pointerup', (e) => {
  if (!pan.active || e.button !== 1 || e.pointerId !== pan.pid) return;
  pan.active = false; pan.pid = -1;
  try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  if (!pan.dragged) camFree.on = false; // deliberate middle-click = re-anchor on the ship
});
addEventListener('pointercancel', (e) => {
  if (!pan.active || e.pointerId !== pan.pid) return;
  pan.active = false; pan.pid = -1;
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
    const att = best.ty >= 1 ? 'Hostile — PvE' : best.f === myFaction ? 'Friendly' : 'Hostile player';
    html = `<b>${best.n || 'Ship'}</b><br>${fac.name} · Lv ${best.lv || '?'}<br>hull ${best.hp || '?'}/${best.hm || '?'} · ${att}`;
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

// ---------- auto-attack (skill slot 1) ----------
// When enabled, automatically fire the cannon at the nearest enemy inside the
// beam cone + range. The server stays authoritative (it re-checks cone/reload
// and applies damage); this only aims and triggers, mirroring a manual shot.
function autoAttack(now) {
  if (!autoOn || !myShip || !ws || ws.readyState !== 1) return;
  const c = CANNONS[cannonIdx];
  if (now - lastAutoFire < c.reload) return; // throttle to the cannon's reload
  const px = myShip.position.x, pz = myShip.position.z;
  const fx = Math.sin(myShip.rotation.y), fz = Math.cos(myShip.rotation.y);
  const coneRad = c.cone * Math.PI / 180;
  let best = null, bestD = Infinity;
  for (const [id, s] of ships.map) {
    if (!s.ty || s.ty < 1) continue; // PvE enemies only (ty 0 = player ships)
    const ex = s.g.position.x - px, ez = s.g.position.z - pz;
    const d = Math.hypot(ex, ez);
    if (d > c.range || d < 0.001) continue;
    // must sit inside the cannon cone around one of the two beam normals
    for (const sgn of [1, -1]) {
      const nx = fz * sgn, nz = -fx * sgn;
      const dot = (ex * nx + ez * nz) / d;
      if (Math.acos(Math.max(-1, Math.min(1, dot))) <= coneRad) {
        if (d < bestD) { bestD = d; best = { x: ex / d, z: ez / d }; }
        break; // on one beam side — the other is opposite, no need to check
      }
    }
  }
  if (!best) return;
  lastAutoFire = now;
  // aim + fire exactly like a manual shot (the server re-validates cone/reload)
  const rx = fz, rz = -fx;
  const sgn = best.x * rx + best.z * rz >= 0 ? 1 : -1;
  const mx = px + rx * sgn * 5, mz = pz + rz * sgn * 5;
  send({ t: 'fire', dx: best.x, dz: best.z, side: sgn > 0 ? 's' : 'p', cannon: cannonIdx });
  shots.volley(mx, mz, myShip.rotation.y);
  shots.fire(mx + best.x * 3, mz + best.z * 3, best.x, best.z);
  sound.cannonSmall([0.4, 0.6, 0.85][cannonIdx]);
  if (myShip.userData) myShip.userData.bRv = (myShip.userData.bRv || 0) - sgn * (c.recoil || 0.24);
  xh.classList.toggle('s', sgn > 0);
}

// ---------- elite name tags (snap ents carry el:1 + en:'<elite name>') ----------
// ships.js builds a plain white name tag per entity (makeTag: DynamicTexture
// plane, yaw-billboarded in ShipNet.update). Micro-bosses arrive with el/en:
// we repaint the existing tag gold, or build our own tag plane (same recipe)
// when the server sent no plain name. Our own tags are positioned in the loop.
const ELITE_GOLD = '#ffd76a';
const eliteTags = new Map();      // id -> {mesh, mat, dt} — tags we created
const eliteRepainted = new Map(); // id -> elite name — tags we repainted gold
function drawTagText(dt, text, color) {
  const ctx = dt.getContext();
  ctx.clearRect(0, 0, 256, 64);
  ctx.font = '700 26px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0,0,0,.85)';
  ctx.strokeText(text, 128, 40);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 40);
  dt.update();
}
function updateEliteTags(sList) {
  const seen = new Set();
  for (const s of sList) {
    const ship = ships.map.get(s.i);
    if (!ship) continue;
    if (s.el && s.en) {
      seen.add(s.i);
      if (ship.tag) {
        if (eliteRepainted.get(s.i) !== s.en) { // repaint once per name, not per snapshot
          eliteRepainted.set(s.i, s.en);
          drawTagText(ship.tag.material.diffuseTexture, s.en, ELITE_GOLD);
        }
      } else if (!eliteTags.has(s.i)) {
        const plane = BABYLON.MeshBuilder.CreatePlane('tag', { width: 11, height: 2.75, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
        plane.isPickable = false;
        const dt = new BABYLON.DynamicTexture('tagTex', { width: 256, height: 64 }, scene, false);
        dt.hasAlpha = true;
        const mat = new BABYLON.StandardMaterial('tagMat', scene);
        mat.diffuseTexture = dt; mat.emissiveTexture = dt;
        mat.useAlphaFromDiffuseTexture = true; mat.disableLighting = true;
        mat.backFaceCulling = false; mat.needAlphaBlending = () => true;
        plane.material = mat;
        drawTagText(dt, s.en, ELITE_GOLD);
        eliteTags.set(s.i, { mesh: plane, mat, dt });
      }
    } else if (eliteRepainted.has(s.i)) {
      eliteRepainted.delete(s.i); // lost elite status — plain name back in white
      if (ship.tag) drawTagText(ship.tag.material.diffuseTexture, s.n || 'Ship', '#fff');
    }
  }
  for (const [id, t] of [...eliteTags]) {
    if (!seen.has(id)) { t.dt.dispose(); t.mat.dispose(); t.mesh.dispose(); eliteTags.delete(id); }
  }
}
function updateEliteTagPositions(camPos) {
  for (const [id, t] of eliteTags) {
    const ship = ships.map.get(id);
    if (!ship) continue;
    const p = ship.g.position;
    t.mesh.position.set(p.x, 17, p.z);
    t.mesh.rotation.y = Math.atan2(camPos.x - p.x, camPos.z - p.z);
    t.mat.alpha = Math.max(0, Math.min(1, 1.3 - BABYLON.Vector3.Distance(p, camPos) / 700));
  }
}

// ---------- net ----------
// Join-token handshake (audit #1): the server mints a secret per name on first
// join and returns it in the init ack (tk). We keep it in localStorage and
// replay it on every join with the same name; the server rejects a mismatched
// or missing token for an existing name. NOTE: ?devui also joins the real
// server when one is running — the dev join simply mints/accepts a token like
// any other name, so no special-casing is needed there.
const tokKey = (name) => 'td_tok_' + name;
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host + '/ws');
  ws.onopen = () => {
    const name = nameIn.value.trim();
    let token = '';
    try { token = localStorage.getItem(tokKey(name)) || ''; } catch (_) {}
    ws.send(JSON.stringify({ t: 'join', name, faction: selFaction, token }));
  };
  ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  ws.onclose = () => toast('Disconnected from server.');
}
startBtn.onclick = async () => {
  document.getElementById('ov').style.display = 'none';
  sound.init();
  // warm the player sloop + every enemy/monster model so first sight is instant
  await Promise.all([preloadSloop(scene), preloadAllModels(scene)]);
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
    // store the freshly minted join secret (audit #1) — replayed on every future join
    if (m.tk) { try { localStorage.setItem(tokKey(m.name || nameIn.value.trim()), m.tk); } catch (_) {} }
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
    for (const s of m.s) { seen.add(s.i); entsInfo[s.i] = s; ships.snap(s.i, s.x, s.z, s.h, s.f, s.lv, s.ty, s.n, s.sp, s.hp, s.hm); }
    for (const id of [...ships.map.keys()]) if (!seen.has(id) && id !== myId) ships.remove(id);
    updateEliteTags(m.s); // gold elite name tags for micro-bosses (el/en)
    if (m.hp !== undefined) { myHp = m.hp; document.getElementById('hp').style.width = Math.max(0, myHp) + '%'; }
    if (typeof m.xp === 'number') myXp = m.xp; // XP bar + gold track live off the authoritative snapshot (Deep QC M17/M18)
    if (typeof m.loot === 'number') myLoot = m.loot;
    // skill bar / quest / auto-attack state mirrored from the authoritative snapshot
    if (typeof m.au === 'number') autoOn = m.au === 1;
    if (Array.isArray(m.q) && (m.q[0] !== myQIdx || m.q[1] !== myQProg)) { myQIdx = m.q[0]; myQProg = m.q[1]; updQuest(); }
    if (m.sk) skillCd = m.sk;
    // --- trade economy + zone title cards (snap: co, cg, dk, ly) ---
    if (typeof m.co === 'number') myCoins = m.co;
    if (Array.isArray(m.cg)) myCargo = m.cg.filter((p) => p[1] > 0);
    updCargoHud();
    if (typeof m.dk === 'number') tradeUI.update(m.dk, myCoins, myCargo);
    if (typeof m.ly === 'number' && m.ly !== lastLy) {
      const first = lastLy === -999; // no card on the spawn frame
      lastLy = m.ly;
      if (!first && LAYERS[m.ly]) {
        const L = LAYERS[m.ly];
        showZoneCard(L.name, `Lv ${L.pveLv[0]}–${L.pveLv[1]} — ${L.desc}`, L.color);
      }
    }
    const sanct = inSanctuary(snapPx, snapPz);
    if (!sanctInit) { inSanctNow = sanct; sanctInit = true; } // no card on the spawn frame
    else if (sanct !== inSanctNow) {
      inSanctNow = sanct;
      if (sanct) showZoneCard('Sanctuary', 'Safe Waters', '#8ce99a'); // nothing on exit
    }
  } else if (m.t === 'weath') setWeather(m.w);
  else if (m.t === 'denied') toast(m.reason === 'token' ? 'Join rejected — this name is already claimed (token mismatch).' : m.reason === 'rate' ? 'Join rejected — too many attempts, wait a minute.' : 'Join rejected — this name is locked.');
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
  else if (e.k === 'msg') toast(e.m);
  else if (e.k === 'questDone') {
    myQIdx = e.qIdx; myQProg = 0;
    const gold = e.reward && e.reward.gold ? ' · +' + e.reward.gold + ' gold' : '';
    toast('⚑ Voyage complete: ' + e.title + gold, 5000);
    if (e.reward && e.reward.unlockSkill) {
      const sk = SKILLS.find((s) => s.id === e.reward.unlockSkill);
      toast('🔓 New skill unlocked — press ' + e.reward.unlockSkill + (sk ? ' (' + sk.name + ')' : ''), 6000);
    }
    updQuest(); updSkillbar();
  }
  else if (e.k === 'quest') { myQIdx = e.qIdx; myQProg = e.qProg; updQuest(); }
  else if (e.k === 'broadside') { toast('💥 Broadside! ' + e.hit + ' target' + (e.hit === 1 ? '' : 's') + ' hit', 1800); sound.cannonSmall(0.5); }
  else if (e.k === 'repaired') { toast('🔧 Hull patched to ' + e.hp + '%', 1800); }
  else if (e.k === 'boost') { toast('⛵ Full sail — +40% speed for 6s', 1800); }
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
// RTS camera pass: higher, steeper follow cam (~45° down) so the sea reads like a
// strategy view. Wheel zoom + middle-drag pan sit on top of this basis (handlers below).
const camOff = new BABYLON.Vector3(0, 62, -62);
// Orbit camera basis derived from the default follow offset (spherical around the ship):
// R = distance, E0 = elevation, A0 = azimuth. yaw/pitch offsets rotate this basis.
const ORBIT_R0 = camOff.length();
const ORBIT_E0 = Math.asin(camOff.y / ORBIT_R0);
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
  updateSky(Date.now()); // SPEC §17 day/night: after weather.update so the sun/light override lands last
  try { const sd = globalThis.__tdSky && globalThis.__tdSky.sunDir(); if (sd) lighting.setSunDirection(new BABYLON.Vector3(sd.x, sd.y, sd.z)); } catch (_) {} // SPEC §17: cascade rig reads sky.js's current sun dir (documented hook); sky/weather still own the base lights
  updateLighting({ nowMs: performance.now(), zone: (myShip && LAYERS[layerAt(px, pz)]) ? layerAt(px, pz) : null, weather: weatherNow }); // SPEC §17 per-frame light budget + zone grade + post mood (ctx.weather matches the shape setWeather publishes: {state, fog, vis, sun, …})
  tGlobal = t;
  ships.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp), camera.position, weatherNow.vis);
  if (eliteTags.size) updateEliteTagPositions(camera.position); // our own elite tags ride the same yaw-billboard
  if (myShip && myWake) {
    myWake.push(px, pz, myShip.rotation.y, myShip.userData.sp || 0, now);
    myWake.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp) * 0.5, camera.position, weatherNow.vis);
  }
  shots.update();
  autoAttack(now); // skill slot 1 — fires the cannon at enemies in the beam when enabled
  updSkillbar();   // cooldown sweeps + lock/active states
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
  const R = ORBIT_R0 * camZoom; // wheel zoom scales the orbit radius
  const oX = R * Math.cos(oE) * Math.sin(oA);
  const oZ = R * Math.cos(oE) * Math.cos(oA);
  const oY = R * Math.sin(oE);
  // FREE VIEW: anchored to the ship until the player pans; once panned the focus is
  // world-anchored and stays exactly where they left it (no auto snap-back).
  // loop.focus mirrors the current view focus so a pan drag can seed from it.
  let fX, fZ, lX = 0, lZ = 0;
  if (camFree.on) { fX = camFree.x; fZ = camFree.z; }
  else { fX = px; fZ = pz; lX = loop.lead.x; lZ = loop.lead.z; }
  loop.focus = loop.focus || { x: 0, z: 0 };
  loop.focus.x = fX + lX * 0.5; loop.focus.z = fZ + lZ * 0.5;
  camera.position.set(
    fX + lX + oX + (Math.random() - 0.5) * sh,
    oY,
    fZ + lZ + oZ + (Math.random() - 0.5) * sh
  );
  camera.setTarget(new BABYLON.Vector3(loop.focus.x, 0, loop.focus.z));

  // HUD — depth-layer badge + zone line (triangular bands, same layer each side)
  if (myShip) {
    const layer = layerAt(px, pz);
    const L = LAYERS[layer];
    const badge = document.getElementById('badge');
    if (badge.dataset.t !== String(layer)) {
      const first = badge.dataset.t === undefined; // no zone chime on the spawn frame (Deep QC M10)
      badge.dataset.t = layer;
      badge.textContent = L.name.toUpperCase();
      badge.className = layer === 0 ? 'safe' : 'hostile';
      badge.style.borderColor = L.color; // tint the badge to the layer colour
      if (!first) { if (layer === 0) sound.zoneSafe(); else sound.zoneHostile(); }
    }
    document.getElementById('zone').innerHTML = layer === 0
      ? `${L.name} — safe waters · no enemies here — sail for the deep`
      : `${L.name} — hostile · PvE lv ${L.pveLv[0]}–${L.pveLv[1]} · loot ×${L.loot}`;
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

// ---------- dev UI hook (?devui) — fake snapshots, no game server needed ----------
// Auto-starts the scene (name + faction pre-filled, SET SAIL clicked) and feeds
// onMsg a scripted snapshot stream: ly cycles every 5 s (zone cards), dk opens
// the trade panel at island 0 then closes/reopens it, cg/co grow (cargo HUD,
// eventually full → red), a sanctuary excursion fires the Sanctuary card, and a
// fake elite enemy (el/en) exercises the gold name tag. Harmless in production.
if (location.search.includes('devui')) {
  nameIn.value = 'Dev Sailor';
  document.querySelectorAll('.fcard')[0].click();
  startBtn.click();
  onMsg({ t: 'init', id: -2, name: 'Dev Sailor', faction: 0, lv: 5, xp: 2600, loot: 240, admin: false,
    weather: { state: 'BREEZE', wd: 0.4, ws: 9, amp: 1, fog: 0.35, shadow: 450, vis: 750, sun: 1 } });
  // dev event log chip — transient cards fade in ~3.4 s, so the log keeps the
  // last few events on screen for slow screenshot/inspection tooling
  const devLog = document.createElement('div');
  devLog.style.cssText = 'position:fixed;top:44px;left:16px;z-index:99;background:#000000cc;border:1px solid #c9a22766;border-radius:8px;padding:6px 10px;font-size:11px;color:#ffe9a8;pointer-events:none;max-width:340px';
  document.body.appendChild(devLog);
  const devEvents = [];
  const devNote = (s) => { devEvents.push(s); if (devEvents.length > 10) devEvents.shift(); devLog.textContent = devEvents.join(' · '); };
  let ly = 0, dk = 0, co = 240, tick = 0, prevSanct = false, lastCardLogged = '';
  const cg = [[0, 5], [2, 3], [4, 2]];
  setInterval(() => {
    tick++;
    if (tick % 25 === 0) { ly = (ly + 1) % 15; devNote('zone ly=' + ly); } // zone title card every 5 s
    if (tick === 75) { dk = -1; devNote('dk=-1 (undock)'); }              // panel closes when undocked
    if (tick === 100) { dk = 0; devNote('dk=0 (dock)'); }                 // panel reopens
    if (tick % 20 === 0) { // coins grow; hold fills to exactly CARGO_CAP → red
      co += 120;
      const used = cg.reduce((a, p) => a + p[1], 0);
      if (used < 20) cg[0][1] = Math.min(20, cg[0][1] + (20 - used));
    }
    // repeating sanctuary excursion: home island 0 sits at (0,-738000) at M7 scale;
    // the safe tip (layer 0) covers the whole corner, so step out to open water (layer 2)
    const t2 = tick % 200;
    const inSanc = t2 >= 5 && t2 < 95; // first window opens ~1 s after load
    const px = 0, pz = inSanc ? -738000 : -500000;
    if (inSanc !== prevSanct) { prevSanct = inSanc; devNote(inSanc ? 'SANCTUARY enter' : 'sanctuary exit'); }
    if (zcEl.style.opacity === '1') { // record whichever title card is on screen
      const t = zcEl.querySelector('.t').textContent;
      if (t && t !== lastCardLogged) { lastCardLogged = t; devNote('card: ' + t); }
    }
    onMsg({ t: 'snap', px, pz, h: 0, sp: 0, hp: 100, xp: 2600, loot: co, au: 1, q: [1, 0], sk: {},
      ly, co, cg: cg.filter((p) => p[1] > 0), dk,
      s: [{ i: -3, x: px + 40, z: pz + 60, h: 1, f: 1, lv: 9, ty: 2, n: 'Privateer', sp: 0, hp: 80, hm: 100, el: 1, en: 'Elite Privateer Vex' }] });
  }, 200);
}

// ---------- dev probe (?probe) — dump visible scene meshes to screen for screenshots ----------
if (location.search.includes('probe')) {
  setTimeout(() => {
    const rows = [];
    const vp = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
    const ident = BABYLON.Matrix.Identity();
    for (const m of scene.meshes) {
      if (!m.isEnabled() || !m.isVisible) continue;
      const ap = m.getAbsolutePosition();
      const d = BABYLON.Vector3.Distance(ap, camera.position);
      if (d > 9000 || d < 2500) continue; // far band only — we're hunting horizon artifacts
      const sp = BABYLON.Vector3.Project(ap, ident, scene.getTransformMatrix(), vp);
      if (sp.x < 0 || sp.x > 1280 || sp.y < 0 || sp.y > 800) continue;
      rows.push(`${m.name} d=${Math.round(d)} s=${Math.round(sp.x)},${Math.round(sp.y)} mat=${m.material ? m.material.name : '-'}`);
      if (rows.length > 60) break;
    }
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;top:44px;left:16px;z-index:99;background:#000000d0;border:1px solid #c9a22766;border-radius:8px;padding:6px 10px;font:10px/1.5 Consolas,monospace;color:#ffe9a8;pointer-events:none;max-width:520px;white-space:pre-wrap';
    el.textContent = rows.join('\n');
    document.body.appendChild(el);
  }, 24000);
}
})();