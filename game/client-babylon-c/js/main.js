// They Drown client — Babylon vC (next-gen perf edition): top-down PvPvE.
// Full port of the Three.js client (game/client/js/main.js) 1:1 on Babylon.js:
// same netcode, same ship physics, same buoyancy, same HUD. vC extras:
// WebGPU-first engine bootstrap (WebGL2 fallback), F3 perf chip, 500 ms rock
// streaming cadence, pooled FX handled inside ships.js.
import { MAP, FACTIONS, ISLANDS, xpForLevel, CANNONS, effFromCos, LAYERS, layerAt, QUESTS, SKILLS, CARGO_CAP, inSanctuary } from '/shared/world.js';
import { createSea, waveY as seaWaveY } from './sea.js';
import { createFFTOcean } from './fftsea.js';
import { buildWorld } from './world.js';
import { spawnAsset, assetBounds } from './models.js';
import { ShipNet, Shots, buildSloop, preloadSloop, preloadAllModels, createWake } from './ships.js';
import { createWeather } from './weather.js';
import { sound } from './sound.js';
import { createMap } from './map.js';
import { createTradePanel } from './trade.js';
import { createShipyardPanel } from './shipyard.js';
import { createQuestLog } from './questlog.js';
import { apiLogin, apiRegister, apiLogout, apiMe, apiTicket, apiDiscordStart } from './auth.js';

// ---------- settings (persisted) ----------
const settings = (() => {
  let s = { v: 1, glare: 0.45, shake: true, volume: 0.9 };
  try { Object.assign(s, JSON.parse(localStorage.getItem('td_settings') || '{}')); } catch (_) {}
  return s;
})();
function saveSettings() { try { localStorage.setItem('td_settings', JSON.stringify(settings)); } catch (_) {} }
saveSettings(); // write defaults on first visit so persisted state always exists (Deep B3)

// M7B debug hook: ?far=1 renders the scene ~292 km from the world origin
// (a point well inside the new 100× map triangle) to exercise large-coordinate
// precision end-to-end — ship movement, ocean, streaming and the render origin.
// Debug/validation only; never active in normal play.
const FAR_OFF = new URLSearchParams(location.search).has('far') ? { x: 250000, z: 150000 } : { x: 0, z: 0 };
if (FAR_OFF.x || FAR_OFF.z) console.warn(`[M7B] ?far debug: rendering at absolute coords +(${FAR_OFF.x}, +${FAR_OFF.z}) — precision test mode.`);

(async () => {
// ---------- engine bootstrap: WebGPU first, WebGL2 fallback ----------
// M7B (directive §7 "technology that must follow the size"): the map grows
// 100× (SIDE ≈ 1 351 km, corner ≈ 780 km from centre) and float32 GPU math
// jitters at that scale. Ask BOTH engine paths for large-world rendering and
// probe whether the CDN build actually honours it — if not, warn loudly and
// fall back to the client-side floating render origin below (WorldAnchor).
const canvas = document.getElementById('c');
const LWR_OPTS = { useLargeWorldRendering: true }; // directive §7 — both paths
let engine = null;
if (navigator.gpu) {
  try {
    const webgpu = new BABYLON.WebGPUEngine(canvas, { antialias: true, stencil: false, ...LWR_OPTS });
    await webgpu.initAsync();
    engine = webgpu;
  } catch (_) {
    engine = null; // adapter refused — fall through to WebGL2
  }
}
if (!engine) engine = new BABYLON.Engine(canvas, true, { stencil: false, ...LWR_OPTS }, false); // adaptToDeviceRatio=false → pixelRatio 1 (Deep QC fill-rate)
// M7B runtime feature probe: does this Babylon build support large-world rendering?
// Tries BOTH surfaces the coordinator asked about:
//   1. constructor option (above, engine.options bag)
//   2. settable instance property (AbstractEngine.useLargeWorldRendering = true)
{
  const ver = (BABYLON.Engine && BABYLON.Engine.Version) || '?';
  const optSeen = !!(engine.options && engine.options.useLargeWorldRendering === true);
  // (2) instance-property assignment — sticks only if the build defines it.
  let propStuck = false;
  try {
    engine.useLargeWorldRendering = true;
    propStuck = engine.useLargeWorldRendering === true;
  } catch (_) { propStuck = false; }
  // No Babylon build exposes a native floating-origin transform API today; the
  // probe records what the option bag saw and whether any native hook exists.
  const nativeHook = typeof engine.setLargeWorldOrigin === 'function'
    || typeof BABYLON.Scene.prototype.setLargeWorldOrigin === 'function';
  if (propStuck || optSeen) {
    // Keep BOTH (per coordinator): the flag drives engine depth/shadow wrapping
    // if the build honours it; the floating origin remains the precision mechanism.
    console.log(`[M7B] Babylon ${ver}: useLargeWorldRendering accepted (option=${optSeen}, instanceProperty=${propStuck}, nativeHook=${nativeHook}) — floating render origin still applied as precision mechanism.`);
  } else {
    console.warn(`[M7B] Babylon ${ver}: useLargeWorldRendering NOT supported — constructor option not retained (engine.options.useLargeWorldRendering=${String(engine.options && engine.options.useLargeWorldRendering)}) AND instance-property assignment did not stick (engine.useLargeWorldRendering=${String(engine.useLargeWorldRendering)}); no setLargeWorldOrigin hook. Large-world precision falls back to the client-side floating render origin (renderOrigin/originRoot below): gameplay/netcode coords stay absolute float64, GPU-bound positions are rebased around a snapped origin.`);
  }
}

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

// ---------- M7B: floating render origin (directive §7 "technology that must follow the size") ----------
// The map grows 100× (SIDE ≈ 1 351 km; corner ≈ 780 km from centre) and float32 GPU
// math jitters/shimmers at that scale. Gameplay/netcode/HUD coordinates stay ABSOLUTE
// float64 JS numbers (identical to the server — aim math, layerAt, inSanctuary, HUD
// readouts all untouched). Everything handed to Babylon is rebased: render = absolute
// − origin. originRoot carries −origin as a parent TransformNode, so ships/tags/
// shots/tentacles keep absolute float64 CPU state while their world matrices compose
// to small render-space values before the float32 GPU upload. The origin snaps to
// multiples of the FFT tile LCM so tileable ocean displacement stays phase-continuous
// across a rebase. At current scale the origin never moves (max |coord| ≈ 7.8 km is
// far below the rebase threshold) → the rendered look is byte-identical (D-M7-4).
let ORIGIN_TILE = 4250; // LCM(250, 17, 5) — FFT cascade lengthScales; refined by fftSea.tileSize below
const ORIGIN_REBASE = 20000; // rebase beyond this: float32 spacing at 20 km is < 4 mm
const renderOrigin = { x: 0, z: 0 };
const seaCamAbs = new BABYLON.Vector3(); // M7B: scratch for sea.js uCam (absolute camera space)
const originRoot = new BABYLON.TransformNode('m7bOriginRoot', scene);
window.__m7bOrigin = renderOrigin; // probe/debug hook (cdp-m7b.mjs reads it)
function rebaseOrigin(ax, az) {
  const nx = Math.round(ax / ORIGIN_TILE) * ORIGIN_TILE;
  const nz = Math.round(az / ORIGIN_TILE) * ORIGIN_TILE;
  if (nx === renderOrigin.x && nz === renderOrigin.z) return;
  renderOrigin.x = nx; renderOrigin.z = nz;
  originRoot.position.x = -nx; originRoot.position.z = -nz;
  // thin-instance buffers (rocks/foam) store render-space matrices — rebuild now
  if (typeof world !== 'undefined' && world && world.rebase) world.rebase();
  console.log(`[M7B] render origin rebased to (${nx}, ${nz}) — GPU coords stay within ±${ORIGIN_REBASE} m of the origin (float32-exact precision).`);
}

const sea = createSea(scene, ISLANDS);
const world = buildWorld(scene, { originRoot, origin: renderOrigin });
const ships = new ShipNet(scene, originRoot, renderOrigin);
const shots = new Shots(scene, originRoot);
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
    // M5: baked islands load asynchronously (after the list above is seeded) —
    // push each one's LOD meshes into the depth map when it arrives, so they get
    // shoreline foam too. world.js renames them to islBaked_* and fires this event.
    window.addEventListener('td-island-loaded', (e) => {
      if (fftSea && e.detail && Array.isArray(e.detail.meshes)) {
        const rl = fftSea.depthRenderer.getDepthMap().renderList;
        for (const m of e.detail.meshes) if (!rl.includes(m)) rl.push(m);
      }
    });
  } catch (e) {
    console.warn('FFT ocean failed — Gerstner fallback', e);
    fftSea = null;
  }
}
// M7B: snap the render origin to the FFT cascade's tile LCM so tileable wave
// displacement is phase-continuous across rebases (fftsea.js exposes tileSize).
if (fftSea && fftSea.tileSize) {
  ORIGIN_TILE = fftSea.tileSize;
  console.log(`[M7B] FFT tile LCM = ${ORIGIN_TILE} m — render origin snaps to it.`);
}
const waveY = (x, z, t, wB, amp) => {
  // M7B: callers pass ABSOLUTE coords (buoyancy, ships.update waveFn, wake).
  // The Gerstner GPU sea anchors its wave pattern to absolute world positions
  // (sea.js is world-anchored by design — waves must NOT swim with the camera),
  // so the CPU sample must use the same absolute coords to stay in phase.
  // The FFT path tiles internally (buoyancy wraps texel coords per cascade
  // lengthScale), so absolute coords are exact there too — no rebase needed
  // on either branch at any map scale (directive §7).
  return fftSea ? fftSea.heightAt(x, z) : seaWaveY(x, z, t, wB, amp);
};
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

// ---------- M3b login gate (SPEC §9.1 — "remove any guest access") ----------
// The faction picker (#ov) is hidden until an account is established: either a
// surviving td_sess cookie (GET /api/me) or a fresh login/register. SET SAIL
// then fetches a one-time ticket and connects ws://host/ws?ticket=… — the
// server validates the ticket and enforces captain == account.
let account = null;       // {id, captain} of the signed-in account
let expectTicket = false; // the current WS connect carries a ?ticket=
let joinedOk = false;     // the server answered 'init' on this connection
let devBypass = false;    // ?devui harness only — fake snapshots, no account/ticket

const authOv = document.getElementById('authOv');
const authErr = document.getElementById('authErr');
const signedAs = document.getElementById('signedAs');
const ovEl = document.getElementById('ov');
const tabLogin = document.getElementById('tabLogin');
const tabReg = document.getElementById('tabReg');
const loginForm = document.getElementById('loginForm');
const regForm = document.getElementById('regForm');
const liUser = document.getElementById('liUser');
const liPass = document.getElementById('liPass');
const liBtn = document.getElementById('liBtn');
const rgCap = document.getElementById('rgCap');
const rgEmail = document.getElementById('rgEmail');
const rgPass = document.getElementById('rgPass');
const rgPass2 = document.getElementById('rgPass2');
const rgBtn = document.getElementById('rgBtn');

function showAuthErr(msg) { authErr.textContent = msg; authErr.classList.add('on'); }
function clearAuthErr() { authErr.textContent = ''; authErr.classList.remove('on'); }
function setTab(reg) {
  tabLogin.classList.toggle('sel', !reg);
  tabReg.classList.toggle('sel', reg);
  loginForm.style.display = reg ? 'none' : '';
  regForm.style.display = reg ? '' : 'none';
  clearAuthErr();
}
tabLogin.onclick = () => setTab(false);
tabReg.onclick = () => setTab(true);

// Auth succeeded (login, register, or a surviving session cookie) → faction picker.
function onAuthed(acct) {
  account = acct;
  clearAuthErr();
  authOv.classList.add('hidden');
  ovEl.style.display = '';
  nameIn.value = acct.captain; // the captain name is fixed by the account — read-only
  nameIn.readOnly = true;
  signedAs.textContent = 'Signed in as ' + acct.captain;
  updStart();
}
// Back to the gate (ticket rejected, session gone, WS refused) — never fake success.
function backToLogin(msg) {
  account = null;
  ovEl.style.display = 'none';
  authOv.classList.remove('hidden');
  signedAs.textContent = '';
  nameIn.value = '';
  nameIn.readOnly = false;
  if (msg) showAuthErr(msg);
}

loginForm.onsubmit = async (e) => {
  e.preventDefault();
  const user = liUser.value.trim(), pass = liPass.value;
  if (!user || !pass) { showAuthErr('Enter your captain name (or email) and password.'); return; }
  liBtn.disabled = true; clearAuthErr();
  try { onAuthed(await apiLogin(user, pass)); }
  catch (err) { showAuthErr(err.message); } // 401 bad-credentials, 429 rate-limited, unreachable…
  finally { liBtn.disabled = false; }
};
regForm.onsubmit = async (e) => {
  e.preventDefault();
  const cap = rgCap.value.trim(), em = rgEmail.value.trim(), p1 = rgPass.value, p2 = rgPass2.value;
  if (!cap || !em || !p1 || !p2) { showAuthErr('Fill in every field.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { showAuthErr('That email address does not look right.'); return; }
  if (p1.length < 6) { showAuthErr('Password must be at least 6 characters.'); return; }
  if (p1 !== p2) { showAuthErr('Passwords do not match.'); return; }
  rgBtn.disabled = true; clearAuthErr();
  try { onAuthed(await apiRegister(cap, em, p1)); }
  catch (err) { showAuthErr(err.message); } // 409 name taken, 400 validation, 429…
  finally { rgBtn.disabled = false; }
};
// Discord: ask the server for the OAuth start URL. redirect:'manual' lets us
// detect a 3xx without following it; on redirect we navigate and let the
// browser complete the handshake (the session cookie is set server-side).
document.getElementById('discordBtn').onclick = async () => {
  clearAuthErr();
  try {
    const r = await apiDiscordStart();
    if (r.redirected) window.location = '/api/discord/start';
  } catch (err) { showAuthErr(err.message); } // 503 discord-not-configured, 401/404, unreachable…
};
// Logout: kill the session server-side, then reload into the login gate.
document.getElementById('logoutBtn').onclick = async () => {
  try { await apiLogout(); } catch (_) { /* reload anyway — the cookie is HttpOnly and dies with the session */ }
  location.reload();
};

// Boot: a surviving td_sess cookie skips the overlay entirely. Against an old
// server (no auth API) this 401s or 404s — the overlay stays up, the message
// is shown honestly, and the page keeps running.
(async () => {
  try { onAuthed(await apiMe()); }
  catch (err) {
    if (err.status !== 401) showAuthErr(err.message); // 401 = simply not signed in yet
  }
})();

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
// M6 ship-yard levels [hull,sails,cannons,hold,crew] — mirrored from snap.up
// (missing/garbage `up` degrades to all-zero). Panels are created below; the
// let-declarations live here so updQuest() (called before creation) can guard.
let myUp = [0, 0, 0, 0, 0], questUI = null, shipyardUI = null;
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
  if (questUI) questUI.update(myQIdx, myQProg); // quest log panel (J) mirrors the same state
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
// M6: the hold upgrade (snap.up[3]) raises the cargo cap — 20 + 5/level
// (server: cargoCapOf in server/progression.js). Keep the two in sync.
function holdCap() {
  const lv = Number.isFinite(+myUp[3]) ? Math.max(0, Math.min(5, Math.round(+myUp[3]))) : 0;
  return CARGO_CAP + 5 * lv;
}
function updCargoHud() {
  const used = myCargo.reduce((a, p) => a + p[1], 0);
  cargoHoldEl.textContent = `Hold ${used}/${holdCap()}`;
  cargoHoldEl.classList.toggle('full', used >= holdCap()); // red when the hold is full
  cargoCoinsEl.textContent = '⛁ ' + myCoins;
}

const tradeUI = createTradePanel({ send }); // docked-at-island buy/sell panel (js/trade.js)
// M6 panels: ship yard (B, docked-only) + quest log (J). Buttons live in
// index.html; keys are bound below. Both degrade gracefully when the server
// sends no `up` / `prices` yet (all-zero levels, static baseline prices).
shipyardUI = createShipyardPanel({ send, toast });
questUI = createQuestLog();
document.getElementById('yardBtn').addEventListener('click', () => shipyardUI.toggle());
document.getElementById('questBtn').addEventListener('click', () => questUI.toggle());
addEventListener('keydown', (e) => {
  if (!myShip) return; // in-game only — same guard as the map (M)
  if (e.code === 'KeyB') shipyardUI.toggle();
  else if (e.code === 'KeyJ') questUI.toggle();
  else if (e.code === 'KeyC') { orbit.yawT = 0; orbit.pitchT = 0; } // M7D bug 2: explicit re-center of the free view
  else if (e.code === 'Escape') { shipyardUI.close(); questUI.close(); }
});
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
  // M7D bug 2: free view PERSISTS after release (owner request) — the yaw/pitch
  // offset stays where the player left it; press C to re-center on the follow cam.
});
// If the browser cancels the pointer (OS gesture, etc.) the drag is over — reset so the
// camera can never stay latched in orbit mode.
addEventListener('pointercancel', (e) => {
  if (!orbit.active || e.pointerId !== orbit.pid) return;
  orbit.active = false; orbit.pid = -1;
  // M7D bug 2: cancel only un-latches the drag — the player's view offset persists
  // (same as pointerup); C re-centers.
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
        plane.parent = originRoot; // M7B: parented → absolute local position, float32-exact world matrix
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
  // M7B: camPos is RENDER-space (camera.position is rebased); ship.g.position is
  // absolute. Tag meshes are parented to originRoot, so their .position stays
  // absolute — only the facing/distance math rebases (directive §7).
  for (const [id, t] of eliteTags) {
    const ship = ships.map.get(id);
    if (!ship) continue;
    const p = ship.g.position;
    t.mesh.position.set(p.x, 17, p.z);
    const rx = p.x - renderOrigin.x, rz = p.z - renderOrigin.z;
    t.mesh.rotation.y = Math.atan2(camPos.x - rx, camPos.z - rz);
    t.mat.alpha = Math.max(0, Math.min(1, 1.3 - Math.hypot(camPos.x - rx, camPos.z - rz) / 700));
  }
}

// ---------- net ----------
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function connect(ticket) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  expectTicket = !!ticket;
  joinedOk = false;
  ws = new WebSocket(proto + '://' + location.host + '/ws' + (ticket ? '?ticket=' + encodeURIComponent(ticket) : ''));
  // M3b: the join name is the ACCOUNT's captain — the server enforces the match
  // against the ticket's account. (devBypass keeps the old free-name behaviour
  // for the ?devui fake-snapshot harness, which never touches a real account.)
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name: account ? account.captain : nameIn.value.trim(), faction: selFaction }));
  ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  ws.onclose = (ev) => {
    if (expectTicket && !joinedOk) {
      // ticket rejected (4001) or the server dropped us before init — back to the gate
      backToLogin(ev && ev.code === 4001
        ? 'The server rejected your boarding ticket — please sign in again.'
        : 'Could not reach the game server.');
      return;
    }
    toast('Disconnected from server.');
  };
}
startBtn.onclick = async () => {
  if (!devBypass && !account) { backToLogin('Please sign in first.'); return; }
  let ticket = null;
  if (!devBypass) {
    // M3b: one-time ticket (30 s TTL) — the WS handshake proves the session.
    startBtn.disabled = true;
    try { ticket = await apiTicket(); }
    catch (err) { startBtn.disabled = false; backToLogin(err.message); return; }
  }
  ovEl.style.display = 'none';
  sound.init();
  // warm the player sloop + every enemy/monster model so first sight is instant
  // (build once — a failed attempt that returns to the gate must not duplicate the hull)
  if (!myShip) {
    await Promise.all([preloadSloop(scene), preloadAllModels(scene)]);
    myShip = buildSloop(scene, selFaction); // vC arg order: (scene, factionId)
    myShip.userData = {}; // TransformNode clone root has no userData — snap loop writes .sp into it
    myShip.parent = originRoot; // M7B: physics state stays absolute float64; world matrix rebases for the GPU
    if (fftSea) fftSea.depthRenderer.getDepthMap().renderList.push(...myShip.getChildMeshes(false));
    myWake = createWake(scene, renderOrigin); // M7B: wake vertices are built render-space (absolute − origin)
  }
  xh.style.left = '-100px'; xh.style.top = '-100px';
  xh.style.display = 'block';
  connect(ticket);
};

function onMsg(m) {
  if (m.t === 'init') {
    joinedOk = true; // the ticket was accepted and the account joined — onclose is now a plain disconnect
    myId = m.id; myFaction = m.faction; myLv = m.lv; myXp = m.xp; myLoot = m.loot; isAdmin = m.admin;
    // M2 security (AUDIT §9.6): the admin/support link is hidden from ordinary
    // players — shown only once the server flags this account as admin.
    const adminEl = document.getElementById('admin');
    if (adminEl) adminEl.style.display = isAdmin ? '' : 'none';
    setWeather(m.weather);
    document.getElementById('hName').textContent = m.name + '  ' + FACTIONS[myFaction].glyph + (isAdmin ? ' ⚙' : '');
    toast('Welcome aboard, ' + m.name + '. Home waters: ' + FACTIONS[myFaction].sea);
  } else if (m.t === 'snap') {
    snapPx = m.px + FAR_OFF.x; snapPz = m.pz + FAR_OFF.z; haveSnap = true; // ?far debug offset (0 in normal play)
    // first authoritative fix: place the hull at its spawn directly. Lerping from the
    // origin would drag a fog-of-war corridor across the whole chart and glide the camera.
    // (snapPx/snapPz carry the ?far debug offset — 0 in normal play.)
    if (myShip && !spawned && performance.now() >= sunkHideUntil) { myShip.position.x = snapPx; myShip.position.z = snapPz; spawned = true; } // held until the death-fade is opaque (sunkHideUntil=0 → first spawn unaffected)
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
    // M6: hull upgrades raise max HP above 100 (server: maxHpOf = 100 + 15·hullLv;
    // the snapshot sends current hp only) — scale the bar against the real max.
    if (m.hp !== undefined) { myHp = m.hp; const hpMax = 100 + 15 * (Number.isFinite(+myUp[0]) ? Math.max(0, Math.min(5, Math.round(+myUp[0]))) : 0); document.getElementById('hp').style.width = Math.max(0, Math.min(100, (myHp / hpMax) * 100)) + '%'; }
    if (typeof m.xp === 'number') myXp = m.xp; // XP bar + gold track live off the authoritative snapshot (Deep QC M17/M18)
    if (typeof m.loot === 'number') myLoot = m.loot;
    // skill bar / quest / auto-attack state mirrored from the authoritative snapshot
    if (typeof m.au === 'number') autoOn = m.au === 1;
    if (Array.isArray(m.q) && (m.q[0] !== myQIdx || m.q[1] !== myQProg)) { myQIdx = m.q[0]; myQProg = m.q[1]; updQuest(); }
    if (m.sk) skillCd = m.sk;
    // --- trade economy + zone title cards (snap: co, cg, dk, ly, up) ---
    if (typeof m.co === 'number') myCoins = m.co;
    if (Array.isArray(m.cg)) myCargo = m.cg.filter((p) => p[1] > 0);
    // M6 ship-yard levels [hull,sails,cannons,hold,crew] — always sent by the
    // server; missing/garbage degrades to all-zero (graceful per M6-PLAN).
    if (Array.isArray(m.up)) myUp = [0, 1, 2, 3, 4].map((i) => {
      const v = +m.up[i];
      return Number.isFinite(v) ? Math.max(0, Math.min(5, Math.round(v))) : 0;
    });
    updCargoHud();
    if (typeof m.dk === 'number') {
      tradeUI.update(m.dk, myCoins, myCargo, myUp);
      shipyardUI.update(m.dk, myCoins, myUp);
    }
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
  else if (m.t === 'ev') onEv(m.e);
}
// ---------- The Deep Calls (skill 5) — kraken tentacle VFX ----------
// Tentacles rise from the deep in a ring around the caster, sway, then sink back.
// Clones share geometry+materials with the cached template, so dispose keeps them.
const deepTentacles = []; // { root, born, dur, phase, target, y0 }

async function deepCalls(x, z, r) {
  const N = 7;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + Math.random() * 0.6;
    const rad = r * (0.30 + Math.random() * 0.50);
    const tx = x + Math.cos(a) * rad;
    const tz = z + Math.sin(a) * rad;
    try {
      const root = await spawnAsset(scene, 'kraken-tentacle', {
        pos: new BABYLON.Vector3(tx, 0, tz),
        rotY: Math.random() * Math.PI * 2,
      });
      const b = assetBounds(root);
      const size = b.max.subtract(b.min);
      const target = 16 + Math.random() * 9; // 16–25 m tall
      const s = target / Math.max(size.y, 0.001);
      root.scaling.setAll(s);
      const y0 = -(target + 6); // fully submerged start (tip 6 m under the surface)
      root.position.y = y0;
      // The asset template freezes bounding info for perf (doNotSyncBoundingInfo). A
      // scaled/positioned clone would keep stale world bounds and get dropped by
      // frustum culling — unfreeze, refresh, and force-active so the VFX always draws.
      for (const m of root.getChildMeshes(false)) {
        m.doNotSyncBoundingInfo = false;
        m.alwaysSelectAsActiveMesh = true;
        if (m.refreshBoundingInfo) { try { m.refreshBoundingInfo(); } catch (_) {} }
      }
      root.computeWorldMatrix(true);
      root.parent = originRoot; // M7B: absolute float64 position, float32-exact world matrix
      deepTentacles.push({ root, born: performance.now(), dur: 2000 + Math.random() * 700, phase: Math.random() * 6.28, target, y0 });
    } catch (_) { /* model unavailable — the surge splashes still carry the effect */ }
  }
  // surge: splash rings scattered across the whole radius
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * Math.PI * 2;
    const rad = r * (0.15 + Math.random() * 0.85);
    setTimeout(() => shots.splash(x + Math.cos(a) * rad, z + Math.sin(a) * rad), i * 55);
  }
}

function updateDeepTentacles(now) {
  for (let i = deepTentacles.length - 1; i >= 0; i--) {
    const t = deepTentacles[i];
    const a = (now - t.born) / t.dur;
    if (a >= 1) { t.root.dispose(false, false); deepTentacles.splice(i, 1); continue; }
    let y;
    if (a < 0.32) {            // rise: smoothstep from submerged to upright
      const k = a / 0.32;
      y = t.y0 + (k * k * (3 - 2 * k)) * (0 - t.y0);
    } else if (a < 0.62) {     // sway at the top
      y = Math.sin((a - 0.32) / 0.30 * Math.PI * 2) * 1.4;
    } else {                   // sink back down (accelerating)
      const k = (a - 0.62) / 0.38;
      y = t.y0 * (k * k);
    }
    t.root.position.y = y;
    t.root.rotation.z = Math.sin(now / 230 + t.phase) * 0.13;
    t.root.rotation.x = Math.cos(now / 270 + t.phase) * 0.10;
  }
}

// Death transition (owner report 2026-12-25: "the camera snaps back in place after
// ~1 min without touching it"). The camera was never resetting — an idle ship in
// hostile waters gets sunk and the SERVER teleports it to the home island
// (server.js damage(): e.x = isl.x*0.965); the client re-snaps, so a 100+ km jump
// reads as a camera glitch. Fix: fade to black on sink, hold the re-snap until the
// screen is opaque, then fade back in on the respawned hull. DOM-only (no index.html
// change — the ocean workstream owns that file right now).
let sunkOverlay = null, sunkHideUntil = 0;
function sunkOverlayShow(msg) {
  if (!sunkOverlay) {
    sunkOverlay = document.createElement('div');
    sunkOverlay.style.cssText = 'position:fixed;inset:0;background:#010509;z-index:9999;display:none;flex-direction:column;align-items:center;justify-content:center;opacity:0;pointer-events:none;text-align:center;padding:0 24px';
    const big = document.createElement('div');
    big.style.cssText = 'font:700 44px/1.2 Georgia,serif;color:#cfe3f5;letter-spacing:3px;text-shadow:0 2px 14px #000';
    big.textContent = '☠ Sunk';
    const sub = document.createElement('div');
    sub.style.cssText = 'font:400 16px/1.6 Georgia,serif;color:#8fb0cc;margin-top:12px;max-width:560px';
    sunkOverlay.appendChild(big); sunkOverlay.appendChild(sub);
    document.body.appendChild(sunkOverlay);
    sunkOverlay._sub = sub;
  }
  sunkOverlay._sub.textContent = msg || 'Respawning at home…';
  clearTimeout(sunkOverlay._t1); clearTimeout(sunkOverlay._t2);
  sunkOverlay.style.display = 'flex';
  sunkOverlay.style.transition = 'opacity .22s ease-in';
  requestAnimationFrame(() => { sunkOverlay.style.opacity = 1; });
  sunkHideUntil = performance.now() + 450; // hold the re-snap until the screen is black
  sunkOverlay._t1 = setTimeout(() => {
    sunkOverlay.style.transition = 'opacity .9s ease-out';
    sunkOverlay.style.opacity = 0;
  }, 2600);
  sunkOverlay._t2 = setTimeout(() => { sunkOverlay.style.display = 'none'; }, 3600);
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
  else if (e.k === 'sunk') { toast('☠ ' + e.m); spawned = false; sunkOverlayShow(e.m); } // server relocates us — fade to black, re-snap hidden, fade back on the respawned hull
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
  // M6 ship yard: {k:'upg', up, lv, m} — toast + flash the track row (levels
  // themselves arrive with the next snapshot's `up` array).
  else if (e.k === 'upg') { toast('⚓ ' + (typeof e.m === 'string' && e.m ? e.m : 'Ship upgraded.')); if (shipyardUI) shipyardUI.flash(e); }
  // M6 supply/demand: {k:'prices', p:[[g,buy,sell,stock],…]} for the docked
  // island. No feed yet → trade.js keeps the static baseline (graceful).
  else if (e.k === 'prices') { tradeUI.setPrices(e.p); }
  else if (e.k === 'broadside') { toast('💥 Broadside! ' + e.hit + ' target' + (e.hit === 1 ? '' : 's') + ' hit', 1800); sound.cannonSmall(0.5); }
  else if (e.k === 'repaired') { toast('🔧 Hull patched to ' + e.hp + '%', 1800); }
  else if (e.k === 'boost') { toast('⛵ Full sail — +40% speed for 6s', 1800); }
  else if (e.k === 'deep') { deepCalls(e.x, e.z, e.r); sound.splash(); } // remote caster
  else if (e.k === 'deepCalls') {
    deepCalls(e.x, e.z, e.r);
    toast('🐙 The Deep Calls! ' + e.hit + ' target' + (e.hit === 1 ? '' : 's') + ' slammed', 2200);
    sound.splash();
    loop.shake = 1;
  }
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
// M1 visual pass: lower, closer follow cam so horizon/sky/islands frame the ship
// (was 0,105,-80 ≈ 53° down — sky and horizon never entered frame).
const camOff = new BABYLON.Vector3(0, 30, -80);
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
    // soft correct to authoritative (held while the death-fade covers the screen —
    // otherwise the hull would glide 100+ km toward home through a half-transparent fade)
    if (performance.now() >= sunkHideUntil) {
      myShip.position.x += (snapPx - myShip.position.x) * 0.12;
      myShip.position.z += (snapPz - myShip.position.z) * 0.12;
    }
  }
  const px = myShip ? myShip.position.x : FAR_OFF.x, pz = myShip ? myShip.position.z : FAR_OFF.z; // ?far debug offset
  // M7B floating render origin: rebase when the ship drifts too far from the origin
  // (no-op at current scale — the threshold is never crossed on the old 15.6 km map).
  if (Math.abs(px - renderOrigin.x) > ORIGIN_REBASE || Math.abs(pz - renderOrigin.z) > ORIGIN_REBASE) rebaseOrigin(px, pz);
  const rx = px - renderOrigin.x, rz = pz - renderOrigin.z; // render-space (ocean, weather, camera)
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
  else {
    // M7B: sea.js anchors its Gerstner pattern to the mesh's world-space position
    // and mixes uPlayer/uCam against fragment world coords — everything it receives
    // must be in the SAME (absolute) space so waves stay world-anchored ("independent
    // like before"), never swimming with the camera. The sea mesh is NOT parented to
    // originRoot; the render origin only rebases the nodes under it. uCam is rebuilt
    // absolute from the render-space camera each frame.
    seaCamAbs.set(camera.position.x + renderOrigin.x, camera.position.y, camera.position.z + renderOrigin.z);
    sea.update(t, px, pz, seaCamAbs, weatherNow);
  }
  weather.update(t, px, pz); // M7B: absolute — cloud fbm pattern + uPlayer stay world-anchored
  tGlobal = t;
  ships.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp), camera.position, weatherNow.vis, renderOrigin);
  if (eliteTags.size) updateEliteTagPositions(camera.position); // our own elite tags ride the same yaw-billboard
  if (myShip && myWake) {
    myWake.push(px, pz, myShip.rotation.y, myShip.userData.sp || 0, now);
    myWake.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp) * 0.5, camera.position, weatherNow.vis);
  }
  shots.update();
  updateDeepTentacles(now); // skill 5 — kraken tentacle VFX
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
  const oX = ORBIT_R * Math.cos(oE) * Math.sin(oA);
  const oZ = ORBIT_R * Math.cos(oE) * Math.cos(oA);
  const oY = ORBIT_R * Math.sin(oE);
  camera.position.set(
    rx + oX + loop.lead.x + (Math.random() - 0.5) * sh, // M7B: render-space camera — small float32 values even at 780 km
    oY,
    rz + oZ + loop.lead.z + (Math.random() - 0.5) * sh
  );
  camera.setTarget(new BABYLON.Vector3(rx + loop.lead.x * 0.5, 0, rz + loop.lead.z * 0.5));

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
      ? `${L.name} — safe starter waters · the reef gates the deep — sail for an opening`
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
  // devui is a UI-only harness (fake snapshots, no real account) — bypass the
  // M3b login gate: no ticket, plain /ws connect, exactly the pre-M3b behaviour.
  devBypass = true;
  onAuthed({ id: -2, captain: 'Dev Sailor' });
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
    if (tick % 25 === 0) { ly = (ly + 1) % 4; devNote('zone ly=' + ly); } // zone title card every 5 s
    if (tick === 75) { dk = -1; devNote('dk=-1 (undock)'); }              // panel closes when undocked
    if (tick === 100) { dk = 0; devNote('dk=0 (dock)'); }                 // panel reopens
    if (tick % 20 === 0) { // coins grow; hold fills to exactly CARGO_CAP → red
      co += 120;
      const used = cg.reduce((a, p) => a + p[1], 0);
      if (used < 20) cg[0][1] = Math.min(20, cg[0][1] + (20 - used));
    }
    // M6: fake supply/demand feed while docked at island 0 (goods 0-3, the
    // Shallows tier). Stock 82/121 → ▲/▼ arrows vs the static baseline; 100 → —.
    if (dk === 0) onMsg({ t: 'ev', e: { k: 'prices', p: [[0, 11, 13, 82], [1, 14, 16, 100], [2, 8, 9, 121], [3, 19, 22, 100]] } });
    // repeating sanctuary excursion: home island 0 — registry-driven position
    // (M7 100× map puts Crownhold at (0,-738000)); SAFE_R = 900
    const t2 = tick % 200;
    const inSanc = t2 >= 5 && t2 < 95; // first window opens ~1 s after load
    const homeIsl = ISLANDS[0] || { x: 0, z: -738000 };
    const px = inSanc ? homeIsl.x : homeIsl.x + 300, pz = inSanc ? homeIsl.z : homeIsl.z + 1180;
    if (inSanc !== prevSanct) { prevSanct = inSanc; devNote(inSanc ? 'SANCTUARY enter' : 'sanctuary exit'); }
    if (zcEl.style.opacity === '1') { // record whichever title card is on screen
      const t = zcEl.querySelector('.t').textContent;
      if (t && t !== lastCardLogged) { lastCardLogged = t; devNote('card: ' + t); }
    }
    onMsg({ t: 'snap', px, pz, h: 0, sp: 0, hp: 100, xp: 2600, loot: co, au: 1, q: [1, 0], sk: {},
      ly, co, cg: cg.filter((p) => p[1] > 0), dk, up: [1, 0, 2, 0, 0], // M6: fake ship-yard levels
      s: [{ i: -3, x: px + 40, z: pz + 60, h: 1, f: 1, lv: 9, ty: 2, n: 'Privateer', sp: 0, hp: 80, hm: 100, el: 1, en: 'Elite Privateer Vex' }] });
  }, 200);
}

// ---------- dev auto-auth (M3b) — shared by ?deeptest and ?probe ----------
// Try POST /api/login {user:'DeepTester',password:'deeptest123'}; on 401 (or
// an old server's 403/404 on /api/login) fall back to POST /api/register.
// If the auth API is unreachable or missing, throw — the caller shows a
// visible message on the overlay and the page stays alive (no crash, no hang).
// ?probeUser=NAME overrides the captain (M6 probe hook): a fresh name registers
// a fresh character, which spawns docked at its home port (deterministic for
// ship-yard / trade-panel screenshots — saved characters may sit anywhere).
const probeUserM = location.search.match(/probeUser=([A-Za-z0-9_]{1,16})/);
const probeUser = probeUserM ? probeUserM[1] : 'DeepTester';
async function devAutoAuth() {
  try {
    return await apiLogin(probeUser, 'deeptest123');
  } catch (e1) {
    if (e1.status === 401 || e1.status === 403 || e1.status === 404) {
      try {
        return await apiRegister(probeUser, probeUser.toLowerCase() + '@local.dev', 'deeptest123');
      } catch (e2) {
        if (e2.status === 401 || e2.status === 403 || e2.status === 404) {
          const err = new Error('the auth API is not available on this server (login → ' + e1.status + ', register → ' + e2.status + ')');
          err.status = e2.status;
          throw err;
        }
        throw e2;
      }
    }
    throw e1;
  }
}
function devAuthFail(err) { showAuthErr('Dev auto-login failed: ' + err.message); }

// ---------- dev hook (?deeptest) — fire The Deep Calls VFX for screenshots ----------
// Auto-authenticates (devAutoAuth), joins the live server, and re-triggers the
// skill-5 tentacle VFX at the player's position every 2 s, so any screenshot
// timing catches the tentacles mid-animation. Harmless in production.
if (location.search.includes('deeptest')) {
  (async () => {
    try {
      onAuthed(await devAutoAuth());
      document.querySelectorAll('.fcard')[0].click();
      startBtn.click();
      setInterval(() => { if (myShip) deepCalls(myShip.position.x, myShip.position.z, 260); }, 2000);
    } catch (err) { devAuthFail(err); }
  })();
}

// ---------- dev probe (?probe) — dump visible scene meshes to screen for screenshots ----------
// Also auto-authenticates and joins, so the dump runs against a live scene.
if (location.search.includes('probe')) {
  (async () => {
    try {
      onAuthed(await devAutoAuth());
      document.querySelectorAll('.fcard')[0].click();
      startBtn.click();
    } catch (err) { devAuthFail(err); }
  })();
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