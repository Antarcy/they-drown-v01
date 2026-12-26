// They Drown — SPEC §17 sky verification shots.
//
//   node tools/take-sky-shots.mjs <serverURL> <outDir>          (cwd = game/)
//   e.g. node tools/take-sky-shots.mjs http://localhost:8901 ../docs/shots
//
// Boots its OWN headless Edge (unique CDP port + throwaway profile), joins with a
// fresh name, then fast-forwards the client-side day/night cycle through
// window.__tdSky.setPhase() and captures noon / midnight / sunset.
//
// CAMERA FRAMING (v2 — the v1 shots all looked straight down at the boat):
// main.js re-aims the follow camera at the ship every frame (camera.setTarget at
// loop.focus, y=0, from an elevated orbit position → steep downward view). The old
// 09-horizon-sky.png harness (game/dev-audit/measure2.mjs) fixed this by stopping
// the render loop and aiming once — but that also freezes updateSky(). Instead we
// register a scene.onBeforeRenderObservable observer (same pattern world.js/ships.js
// use to "win over main.js's per-frame follow-cam write"): it runs AFTER main.js
// places the camera and BEFORE the frame renders, so it re-aims toward the horizon
// every frame while the game loop (and updateSky) keeps running. Runtime-only —
// no camera source files are modified.
//   noon   → aim at the sun's azimuth, horizon view
//   sunset → aim AT the sun (sitting on the horizon → warm gradient + disc)
//   night  → aim at the moon direction (stars fill the frame, moon disc + glow)
//
// PIXEL VERIFICATION (v2): the v1 in-page readPixels check failed ("no gl ctx" —
// the canvas has no readable 2d/webgl context from JS). We now decode the captured
// PNG in Node (zlib inflate + unfilter) and assert per-phase stats, plus read
// window.__tdSky.night() to prove the star overlay gate is off at noon / on at night.
// Exits nonzero on failure.
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';

const [, , SERVER_URL, OUT_DIR] = process.argv;
if (!SERVER_URL || !OUT_DIR) { console.error('usage: node tools/take-sky-shots.mjs <serverURL> <outDir>'); process.exit(64); }
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
if (!fs.existsSync(EDGE)) { console.error('Edge not found at ' + EDGE); process.exit(69); }
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = 'SKY' + Date.now().toString(36).toUpperCase().slice(-8);
const PROFILE = path.join(os.tmpdir(), 'td-sky-' + process.pid + '-' + Date.now().toString(36));
const out = { name: NAME };

// ---------- tiny PNG decoder (8-bit, non-interlaced) + region stats ----------
function decodePNG(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8, width = 0, height = 0, depth = 8, ctype = 6;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || (ctype !== 6 && ctype !== 2 && ctype !== 0)) throw new Error('unsupported PNG (depth=' + depth + ' ctype=' + ctype + ')');
  const ch = ctype === 6 ? 4 : ctype === 2 ? 3 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const data = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = data.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      let v = src[x];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
      cur[x] = v;
    }
    prev = cur;
  }
  return { width, height, ch, data };
}
// stats over a horizontal band given as fractions of image height (y0 < y1, 0=top)
function bandStats(img, y0f, y1f) {
  const { width: w, height: h, ch, data } = img;
  const yA = Math.floor(h * y0f), yB = Math.max(yA + 1, Math.floor(h * y1f));
  let n = 0, r = 0, g = 0, b = 0, bright = 0, maxL = 0;
  const step = Math.max(1, Math.floor(w / 400));
  for (let y = yA; y < yB; y += Math.max(1, Math.floor((yB - yA) / 60))) {
    for (let x = 0; x < w; x += step) {
      const i = y * w * ch + x * ch;
      const R = data[i], G = data[i + (ch > 1 ? 1 : 0)], B = data[i + (ch > 2 ? 2 : 0)];
      const L = 0.299 * R + 0.587 * G + 0.114 * B;
      r += R; g += G; b += B; n++;
      if (L > 140) bright++;
      if (L > maxL) maxL = L;
    }
  }
  return { avgR: +(r / n).toFixed(1), avgG: +(g / n).toFixed(1), avgB: +(b / n).toFixed(1), avgLum: +((r + g + b) / (3 * n)).toFixed(1), brightPct: +(100 * bright / n).toFixed(2), maxLum: Math.round(maxL) };
}

async function freePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); });
    srv.on('error', rej);
  });
}
const CDP_PORT = await freePort();
const CDP = 'http://127.0.0.1:' + CDP_PORT;

const edge = spawn(EDGE, [
  '--headless=new',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=' + PROFILE,
  '--no-first-run',
  '--window-size=1600,900',
  'about:blank',
], { detached: true, stdio: 'ignore' });
edge.unref();
console.log('edge pid ' + edge.pid + ', CDP port ' + CDP_PORT);

function killEdge() {
  try { execFileSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch { /* best effort */ }
}
const globalTimer = setTimeout(() => { console.error('TIMEOUT (6 min) — aborting'); killEdge(); process.exit(1); }, 6 * 60 * 1000);

let target = null;
for (let i = 0; i < 40 && !target; i++) {
  try {
    const list = await (await fetch(CDP + '/json')).json();
    target = list.find((t) => t.type === 'page');
    if (!target) {
      const r2 = await fetch(CDP + '/json/new?about:blank', { method: 'PUT' });
      target = await r2.json();
    }
  } catch { /* not up yet */ }
  if (!target || !target.webSocketDebuggerUrl) { target = null; await sleep(500); }
}
if (!target) { console.error('CDP never came up on port ' + CDP_PORT); killEdge(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); setTimeout(() => j(new Error('ws timeout')), 10000); });
let msgId = 0; const pending = new Map(); const consoleErrs = []; const consoleLogs = [];
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') consoleErrs.push('[EXCEPTION] ' + ((m.params.exceptionDetails?.exception?.description) || m.params.exceptionDetails?.text || '').slice(0, 240));
  if (m.method === 'Runtime.consoleAPICalled') {
    const txt = (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 240);
    if (m.params.type === 'error') consoleErrs.push('[console.error] ' + txt);
    else if (txt.includes('[sky]')) consoleLogs.push(txt);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++msgId; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
  setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 60000);
});
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return { value: r.result?.result?.value };
}
async function shot(file) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const f = path.join(OUT_DIR, file);
  fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
  console.log('saved ' + path.resolve(f) + ' (' + fs.statSync(f).size + ' bytes)');
  out[file] = fs.statSync(f).size;
  return f;
}
function die(step, why) { console.error('FAIL[' + step + ']: ' + why); killEdge(); clearTimeout(globalTimer); ws.close(); process.exit(1); }

await send('Page.enable');
await send('Runtime.enable');

// ---------- navigate + join ----------
await send('Page.navigate', { url: SERVER_URL });
let booted = null;
for (let i = 0; i < 100; i++) {
  booted = (await evalJs(`({canvas:!!document.querySelector('canvas'),cards:document.querySelectorAll('.fcard').length,input:!!document.getElementById('nameIn')})`)).value || booted;
  if (booted?.canvas && booted.cards >= 3 && booted.input) break;
  await sleep(250);
}
if (!booted?.input || !(booted.cards >= 3)) die('boot', 'join UI never appeared: ' + JSON.stringify(booted));

const join = (await evalJs(`(async () => {
  document.querySelectorAll('.fcard')[0].click();
  const ni = document.getElementById('nameIn');
  ni.value = ${JSON.stringify(NAME)};
  ni.dispatchEvent(new Event('input'));
  const start = document.getElementById('start');
  if (start.disabled) return { error: 'start still disabled' };
  start.click();
  for (let i = 0; i < 120; i++) {
    const hn = document.getElementById('hName').textContent;
    if (hn && hn !== '—') return { hName: hn };
    await new Promise(r => setTimeout(r, 250));
  }
  return { error: 'no init within 30s' };
})()`)).value;
if (join?.error) die('join', JSON.stringify(join));
console.log('joined as ' + join.hName);
await sleep(3000); // let the first snaps place the hull + camera

// ---------- sky module present? ----------
const hasSky = (await evalJs(`!!window.__tdSky`)).value;
if (!hasSky) die('sky', 'window.__tdSky hook missing — sky.js did not init');
const backend = (await evalJs(`({title: document.title, skyState: window.__tdSky.state(), phase: window.__tdSky.getPhase()})`)).value;
console.log('backend: ' + JSON.stringify(backend));
out.backend = backend;

// ---------- horizon-aim observer (runtime-only; wins over main.js follow-cam) ----------
// scene.onBeforeRenderObservable fires after main.js's render-loop callback (which
// writes camera.position + setTarget at the ship) and before the frame is drawn —
// exactly the seam world.js/ships.js already use. We re-aim at window.__tdAim.dir.
const aimInstall = (await evalJs(`(() => {
  try {
    const eng = BABYLON.Engine.LastCreatedEngine, scene = eng.scenes[0];
    const cam = scene.activeCamera;
    cam.fov = 1.15; // widen a touch so more sky frames in
    window.__tdAim = { on: false, dir: { x: 0, y: 0, z: -1 } };
    scene.onBeforeRenderObservable.add(() => {
      const a = window.__tdAim;
      if (!a.on) return;
      const c = scene.activeCamera, p = c.position;
      c.setTarget(new BABYLON.Vector3(p.x + a.dir.x * 4000, p.y + a.dir.y * 4000, p.z + a.dir.z * 4000));
    });
    return { ok: true, camClass: cam.getClassName() };
  } catch (e) { return { error: String(e) }; }
})()`)).value;
if (aimInstall?.error) die('aim', 'horizon-aim install failed: ' + aimInstall.error);
console.log('aim observer installed (' + aimInstall.camClass + ')');

// ---------- cycle shots ----------
const PHASES = [
  ['30-sky-noon.png', 0.25],
  ['31-sky-night.png', 0.75],
  ['32-sky-sunset.png', 0.50],
];
const sunSamples = [];
const verify = []; // {file, ok, note}
for (const [file, phase] of PHASES) {
  const r = (await evalJs(`(() => { window.__tdSky.setPhase(${phase}); return { phase: window.__tdSky.getPhase(), sun: window.__tdSky.sunDir(), night: window.__tdSky.night() }; })()`)).value;
  sunSamples.push({ phase, ...r });
  await sleep(2200); // let a few frames render the new sun position + probe refresh

  // aim the camera: noon/sunset toward the sun azimuth, night at the moon
  const sd = r.sun;
  let dir;
  if (phase === 0.75) {
    // mirror sky.js's moon direction: opposite the sun with a fixed tilt
    const mx = -sd.x + 0.30, my = -sd.y + 0.22, mz = -sd.z - 0.18;
    const ml = Math.hypot(mx, my, mz) || 1;
    dir = { x: mx / ml, y: Math.max(0.25, my / ml), z: mz / ml }; // keep some sky above the horizon
  } else {
    const hl = Math.hypot(sd.x, sd.z) || 1;
    dir = { x: sd.x / hl, y: Math.max(0.02, sd.y * 0.15), z: sd.z / hl }; // near-horizontal, slight up-tilt
  }
  await evalJs(`(() => { window.__tdAim.dir = ${JSON.stringify(dir)}; window.__tdAim.on = true; return true; })()`);
  await sleep(900); // a few frames with the new aim (updateSky keeps running)

  const nightHook = (await evalJs(`window.__tdSky.night()`)).value;
  const f = await shot(file);

  // PNG-based sky verification (replaces the broken in-page readPixels check)
  let stats, ok = true, note = '';
  try {
    const img = decodePNG(f);
    const sky = bandStats(img, 0.0, 0.45);          // upper 45% = sky region
    const horizon = bandStats(img, 0.30, 0.55);     // band around the horizon line
    stats = { sky, horizon };
    if (phase === 0.25) {
      ok = sky.avgLum > 50 && sky.avgB > sky.avgR && nightHook < 0.1;
      note = `noon: bright=${sky.avgLum > 50} blue=${sky.avgB > sky.avgR} starsOff=${nightHook < 0.1}`;
    } else if (phase === 0.75) {
      ok = sky.avgLum < 40 && sky.brightPct > 0.05 && nightHook > 0.9;
      note = `night: dark=${sky.avgLum < 40} starsOn=${sky.brightPct > 0.05} (brightPx=${sky.brightPct}%) night=${nightHook}`;
    } else {
      ok = horizon.avgR > horizon.avgB && sky.avgLum > 15;
      note = `sunset: warmHorizon=${horizon.avgR > horizon.avgB} (R=${horizon.avgR} B=${horizon.avgB}) skyVisible=${sky.avgLum > 15}`;
    }
    console.log(file + ': ' + JSON.stringify({ sun: sd, nightHook }) + ' stats=' + JSON.stringify(stats) + (ok ? ' OK' : ' *** FAILED ***'));
  } catch (e) {
    ok = false; note = 'PNG decode failed: ' + e;
    console.log(file + ': ' + JSON.stringify({ sun: sd }) + ' ' + note);
  }
  out[file] = { sun: r.sun, nightHook, stats, verifyOk: ok, note };
  verify.push({ file, ok, note });
}
await evalJs(`(() => { window.__tdAim.on = false; return true; })()`);

// ---------- sun moved over the cycle? ----------
const noon = sunSamples.find((s) => s.phase === 0.25), night = sunSamples.find((s) => s.phase === 0.75);
if (!(noon.sun.y > 0.5 && night.sun.y < -0.5)) die('cycle', 'sun did not move: noon.y=' + noon.sun.y + ' night.y=' + night.sun.y);
out.cycle = { noonSunY: +noon.sun.y.toFixed(3), nightSunY: +night.sun.y.toFixed(3), moved: true };

// ---------- water still renders? ----------
const water = (await evalJs(`(() => {
  const s = BABYLON.Engine.LastCreatedEngine.scenes[0]; if (!s) return { error: 'no scene' };
  const seaMesh = s.meshes.find(m => /sea|ocean|water/i.test(m.name));
  return { title: document.title, seaMesh: seaMesh ? { name: seaMesh.name, visible: seaMesh.isVisible, enabled: seaMesh.isEnabled() } : null,
           overlay: !!s.getMeshByName('tdSkyOverlay'),
           oldSkyHidden: s.getMeshByName('skyC') ? !s.getMeshByName('skyC').isVisible : 'absent',
           envTex: !!s.environmentTexture };
})()`)).value;
console.log('water/sky check: ' + JSON.stringify(water));
out.water = water;
if (!water?.seaMesh?.visible && !/FFT/.test(water?.title || '')) die('water', 'no visible sea mesh: ' + JSON.stringify(water));

// ---------- done ----------
if (consoleLogs.length) { console.log('--- [sky] logs ---'); for (const l of consoleLogs.slice(0, 10)) console.log(l); }
if (consoleErrs.length) { console.log('--- page errors seen during the run ---'); for (const e of consoleErrs.slice(0, 12)) console.log(e); }
console.log('--- VERIFY ---');
let allOk = true;
for (const v of verify) { console.log((v.ok ? 'PASS ' : 'FAIL ') + v.file + ': ' + v.note); if (!v.ok) allOk = false; }
console.log('--- RESULT ---');
console.log(JSON.stringify(out, null, 1));
clearTimeout(globalTimer);
ws.close();
killEdge();
process.exit(allOk && !consoleErrs.length ? 0 : (allOk ? 2 : 1));