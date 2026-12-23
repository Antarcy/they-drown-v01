// They Drown client — top-down PvPvE prototype.
import * as THREE from 'three';
import { MAP, FACTIONS, ISLANDS, distToHome, xpForLevel } from '/shared/world.js';
import { createSea, waveY } from './sea.js';
import { buildWorld } from './world.js';
import { ShipNet, Shots, buildSloop, preloadSloop, attachWake } from './ships.js';
import { createWeather } from './weather.js';
import { sound } from './sound.js';

// ---------- three setup ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(1); // fill-rate: top-down ocean, 2x DPR is wasted (Deep QC)
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1, 6000);
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

const sea = createSea(ISLANDS);
scene.add(sea.mesh);
const world = buildWorld(scene);
const ships = new ShipNet(scene);
const shots = new Shots(scene);
const weather = createWeather(scene);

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

// ---------- state ----------
let ws = null, myId = -1, myFaction = 0, myLv = 1, myXp = 0, myLoot = 0, myHp = 100, isAdmin = false;
let myShip = null, snapPx = 0, snapPz = 0, haveSnap = false;
let weatherNow = { state: 'BREEZE', wd: 0, ws: 9, amp: 1, fog: 0.35, shadow: 450, vis: 750, sun: 1 };
const keys = {};
const xh = document.getElementById('xh');
let lastAim = null;
addEventListener('mousemove', (e) => {
  lastAim = e;
  xh.style.left = e.clientX + 'px';
  xh.style.top = e.clientY + 'px';
});
addEventListener('keydown', (e) => { keys[e.code] = true; if (e.code === 'Space') { e.preventDefault(); fire(); } });
addEventListener('keyup', (e) => (keys[e.code] = false));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 2) { inspect(e); return; }
  if (myShip) fire(e);
});
function groundPoint(e) {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const h = new THREE.Vector3();
  return ray.ray.intersectPlane(groundPlane, h) ? h : null;
}
let entsInfo = {};
function inspect(e) {
  const gp = groundPoint(e);
  if (!gp || !myShip) return;
  let best = null, bd = 60;
  if (Math.hypot(gp.x - myShip.position.x, gp.z - myShip.position.z) < bd) best = { self: true };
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

const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function aimDir(e) {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = new THREE.Vector3();
  if (ray.ray.intersectPlane(groundPlane, hit) && myShip) {
    const d = hit.clone().sub(myShip.position); d.y = 0;
    if (d.lengthSq() < 1) return null;
    return d.normalize();
  }
  return null;
}
function fire(e) {
  if (!ws || ws.readyState !== 1 || !myShip) return;
  const ev = e || lastAim;
  let d = ev ? aimDir(ev) : null;
  const f = new THREE.Vector3(Math.sin(myShip.rotation.y), 0, Math.cos(myShip.rotation.y));
  if (!d) d = f.clone();
  // the crosshair side picks the cannon: port or starboard (one gun per side)
  const rx = f.z, rz = -f.x;
  const sgn = d.x * rx + d.z * rz >= 0 ? 1 : -1;
  const mx = myShip.position.x + rx * sgn * 5, mz = myShip.position.z + rz * sgn * 5;
  ws.send(JSON.stringify({ t: 'fire', dx: d.x, dz: d.z, side: sgn > 0 ? 's' : 'p' }));
  shots.flash(mx, mz);
  shots.fire(mx + d.x * 3, mz + d.z * 3, d.x, d.z);
  xh.classList.toggle('s', sgn > 0);
}

// ---------- net ----------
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
  await preloadSloop(); // uses /client/assets/sloop.glb when present
  myShip = attachWake(buildSloop(selFaction));
  scene.add(myShip);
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
    const seen = new Set();
    for (const s of m.s) { seen.add(s.i); entsInfo[s.i] = s; ships.snap(s.i, s.x, s.z, s.h, s.f, s.lv, s.ty, s.n, s.sp); }
    for (const id of [...ships.map.keys()]) if (!seen.has(id) && id !== myId) ships.remove(id);
    if (m.hp !== undefined) { myHp = m.hp; document.getElementById('hp').style.width = Math.max(0, myHp) + '%'; }
  } else if (m.t === 'weath') setWeather(m.w);
  else if (m.t === 'ev') onEv(m.e);
}
function onEv(e) {
  if (e.k === 'shot' || e.k === 'eshot') {
    shots.fire(e.x, e.z, e.dx, e.dz);
    if (e.k === 'shot' && e.by === nameIn.value.trim()) sound.cannon();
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
  else if (e.k === 'lvl') { myLv = e.lv; toast('⭐ ' + e.m); }
  else if (e.k === 'zone') toast(e.m);
  else if (e.k === 'sunk') { toast('☠ ' + e.m); }
}
function setWeather(w) {
  weatherNow = w;
  weather.set(w);
  document.getElementById('wchip').firstChild.textContent = w.state + ' ';
  document.getElementById('warrow').style.transform = 'rotate(' + (w.wd * 180 / Math.PI + 90) + 'deg)';
  document.getElementById('wspd').textContent = Math.round(w.ws) + ' m/s';
  sound.wind(Math.min(1, w.ws / 24));
}
function floater(x, z, d) {
  const v = new THREE.Vector3(x, 3, z).project(camera);
  const el = document.createElement('div');
  el.className = 'dmg';
  el.textContent = '-' + d;
  el.style.left = ((v.x + 1) / 2) * innerWidth + 'px';
  el.style.top = ((1 - v.y) / 2) * innerHeight + 'px';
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
const camOff = new THREE.Vector3(0, 105, -80);
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const t = now / 1000;

  // local ship prediction (mirror of server physics)
  if (myShip && haveSnap) {
    const th = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 0.6 : 0);
    const ru = (keys.KeyA || keys.ArrowLeft ? 1 : 0) + (keys.KeyD || keys.ArrowRight ? -1 : 0);
    if (ws && ws.readyState === 1 && now - (loop.iT || 0) > 66) {
      loop.iT = now;
      ws.send(JSON.stringify({ t: 'input', th, ru }));
    }
    const w = windVec(weatherNow.wd);
    const fx = Math.sin(myShip.rotation.y), fz = Math.cos(myShip.rotation.y);
    const cosT = fx * w.x + fz * w.z;
    // points-of-sail table (mirror of server, Deep QC)
    const EFF = [[-1, .45], [-.87, .55], [-.5, .8], [0, 1], [.5, .92], [.87, .75], [1, .65]];
    let eff = .65;
    for (let i = 1; i < EFF.length; i++) if (cosT <= EFF[i][0]) { eff = EFF[i - 1][1] + (EFF[i][1] - EFF[i - 1][1]) * (cosT - EFF[i - 1][0]) / (EFF[i][0] - EFF[i - 1][0]); break; }
    const smooth01 = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
    let sp = myShip.userData.sp || 0;
    sp += 13 * eff * th * (1 + (weatherNow.ws - 9) * 0.03) * dt;
    sp *= 1 - 1.1 * dt;
    const maxSp = (16 + weatherNow.ws * 0.25) * (1 + 0.25 * Math.max(0, cosT));
    sp = Math.max(-6, Math.min(maxSp, sp));
    myShip.userData.sp = sp;
    const spN = Math.min(1, Math.abs(sp) / 9);
    const gate = 0.15 + 0.85 * smooth01((Math.abs(sp) - 0.5) / 2.5);
    const damp = 1 - 0.25 * Math.max(0, Math.min(1, (Math.abs(sp) - 12) / 16));
    myShip.rotation.y += ru * dt * (0.55 + 1.1 * spN) * gate * damp;
    const lea = 2.5 * (0.3 + (0.7 * weatherNow.ws) / 24);
    const ud = myShip.userData;
    if (Math.abs(sp) > 0.5) { ud.vx = (ud.vx || 0) + w.x * lea * dt; ud.vz = (ud.vz || 0) + w.z * lea * dt; }
    ud.vx = (ud.vx || 0) * (1 - 1.6 * dt); ud.vz = (ud.vz || 0) * (1 - 1.6 * dt);
    myShip.position.x += (fx * sp + ud.vx) * dt;
    myShip.position.z += (fz * sp + ud.vz) * dt;
    // soft correct to authoritative
    myShip.position.x += (snapPx - myShip.position.x) * 0.12;
    myShip.position.z += (snapPz - myShip.position.z) * 0.12;
    myShip.position.y = waveY(myShip.position.x, myShip.position.z, t, w, weatherNow.amp) * 0.5;
    // send hp-less snap back? server owns hp
  }
  const px = myShip ? myShip.position.x : 0, pz = myShip ? myShip.position.z : 0;

  sea.update(t, px, pz, camera.position, weatherNow);
  weather.update(t, px, pz);
  ships.update(now, (x, z) => waveY(x, z, t, windVec(weatherNow.wd), weatherNow.amp), camera.position);
  if (myShip && myShip.userData.wakeMat) myShip.userData.wakeMat.opacity = Math.min(0.4, Math.max(0, (Math.abs(myShip.userData.sp || 0) - 2) / 22));
  shots.update();
  if (now - rockT > 400) { rockT = now; world.streamRocks(px, pz); }

  // camera lead-in: drift ahead of velocity (Deep: biggest feel upgrade) + hit shake
  const sp0 = myShip ? myShip.userData.sp || 0 : 0;
  const leadT = myShip
    ? new THREE.Vector3(Math.sin(myShip.rotation.y) * sp0 * 0.5, 0, Math.cos(myShip.rotation.y) * sp0 * 0.5)
    : new THREE.Vector3();
  if (leadT.length() > 45) leadT.setLength(45);
  loop.lead = loop.lead || new THREE.Vector3();
  loop.lead.lerp(leadT, 0.06);
  loop.shake = Math.max(0, (loop.shake || 0) - dt * 6);
  const sh = loop.shake * 1.5;
  camera.position.set(
    px + camOff.x + loop.lead.x + (Math.random() - 0.5) * sh,
    camOff.y,
    pz + camOff.z + loop.lead.z + (Math.random() - 0.5) * sh
  );
  camera.lookAt(px + loop.lead.x * 0.5, 0, pz + loop.lead.z * 0.5);

  // HUD
  if (myShip) {
    const dh = distToHome(myFaction, px, pz);
    const inSafe = dh < MAP.SAFE_R;
    // danger tier badge (Dark Orbit vibe): safe port waters -> first -> mid -> deep -> maw
    const tier = dh < 900 ? 0 : dh < 2600 ? 1 : dh < 5200 ? 2 : dh < 7800 ? 3 : 4;
    const badge = document.getElementById('badge');
    if (badge.dataset.t !== String(tier)) {
      badge.dataset.t = tier;
      badge.textContent = ['SAFE — port waters', 'FIRST WATERS', 'MID WATERS', 'DEEP WATERS', 'THE MAW'][tier];
      badge.className = tier === 0 ? 'safe' : 'hostile';
      if (tier === 0) sound.zoneSafe(); else sound.zoneHostile();
    }
    const pveLv = Math.max(1, Math.min(30, 1 + Math.floor(dh / 700)));
    document.getElementById('zone').innerHTML = inSafe
      ? `${FACTIONS[myFaction].sea} — safe beginner seas${myLv < MAP.BEGINNER_LV ? ' (lv ' + myLv + '/' + MAP.BEGINNER_LV + ')' : ' — unlocked'}`
      : `Open water — hostile · PvE ≈ lv ${pveLv}`;
    document.getElementById('hSub').textContent = `${FACTIONS[myFaction].name} · Lv ${myLv} · ${myLoot} gold · ${Math.round(px)},${Math.round(pz)}`;
    const cur = xpForLevel(myLv), next = xpForLevel(myLv + 1);
    document.getElementById('xp').style.width = Math.min(100, ((myXp - cur) / (next - cur)) * 100) + '%';
  }
  renderer.render(scene, camera);
}
const windVec = (wd) => ({ x: Math.sin(wd), z: Math.cos(wd) });
loop();