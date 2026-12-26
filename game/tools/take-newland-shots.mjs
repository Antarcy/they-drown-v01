// They Drown — NEWLAND approval screenshots (Gullrock island + The Old Reef).
//
//   node tools/take-newland-shots.mjs <serverURL> <outDir>          (cwd = game/)
//   e.g. node tools/take-newland-shots.mjs http://localhost:8901 ../docs/shots
//
// Boots its OWN headless Edge (unique CDP port + throwaway profile), joins with a
// fresh name, then uses the server-authoritative debug teleport ({t:'tp'} handled
// in server.js, driven through window.__tdNewland.tp) to park the ship at fixed
// distances from the new island and the reef, waiting for the client streamer to
// load the geometry before each capture:
//   20-island-close.png   ship ~250 m N of Gullrock (closest legal water — the
//                         island interior is collision-blocked out to ~182-227 m)
//   21-island-mid.png     ship ~800 m N
//   22-island-far.png     ship ~2 km N (LOAD_R widened to 2.6 km so it streams)
//   23-reef.png           ship ~160 m N of The Old Reef (reef blocks r=130 m)
// The default follow camera sits north of the ship looking south, so each target
// is placed SOUTH of the ship to appear behind it. Exits nonzero on failure.
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';

const [, , SERVER_URL, OUT_DIR] = process.argv;
if (!SERVER_URL || !OUT_DIR) { console.error('usage: node tools/take-newland-shots.mjs <serverURL> <outDir>'); process.exit(64); }
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
if (!fs.existsSync(EDGE)) { console.error('Edge not found at ' + EDGE); process.exit(69); }
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = 'NLND' + Date.now().toString(36).toUpperCase().slice(-8);
const PROFILE = path.join(os.tmpdir(), 'td-nlnd-' + process.pid + '-' + Date.now().toString(36));
const out = { name: NAME };

// shot plan: [file, x, z, heading] — targets sit SOUTH of the ship (camera looks south)
const ISLE = { x: 3000, z: -735000 };
const REEF = { x: 4150, z: -734150 };
const SHOTS = [
  ['20-island-close.png', ISLE.x, ISLE.z - 250, 0],
  ['21-island-mid.png', ISLE.x, ISLE.z - 800, 0],
  ['22-island-far.png', ISLE.x, ISLE.z - 2000, 0],
  ['23-reef.png', REEF.x, REEF.z - 160, 0],
];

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
const globalTimer = setTimeout(() => { console.error('TIMEOUT (8 min) — aborting'); killEdge(); process.exit(1); }, 8 * 60 * 1000);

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
    else if (txt.includes('[newland]')) consoleLogs.push(txt);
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
await sleep(2500); // let the first snaps place the hull + camera

// ---------- teleport + capture ----------
for (const [file, x, z, h] of SHOTS) {
  const tpRes = (await evalJs(`(() => { if (!window.__tdNewland) return { error: 'no __tdNewland hook' }; window.__tdNewland.tp(${x}, ${z}, ${h}); return { ok: true }; })()`)).value;
  if (tpRes?.error) die(file, tpRes.error);
  // wait for the streamer to finish loading (first shot pays the GLB/KTX2 cost)
  let st = null;
  for (let i = 0; i < 240; i++) {
    st = (await evalJs(`window.__tdNewland.status()`)).value;
    if (st && st.loaded && !st.loading) break;
    await sleep(500);
  }
  if (!st?.loaded) die(file, 'newland never streamed in: ' + JSON.stringify(st));
  await sleep(2600); // let the 12%/frame snap interpolation carry the hull + camera over
  // The follow camera looks down at 45° with a 55° fov, so land beyond ~150 m falls
  // above the top of the frame. Widen the fov (main.js never resets it) and wheel-zoom
  // out to max so the island/reef actually frame in. Wheel events are idempotent here
  // (camZoom clamps at 2.2), so re-dispatching before every shot is safe.
  await evalJs(`(() => {
    const s = window.__tdNewland.scene;
    if (s.activeCamera) s.activeCamera.fov = 1.55;
    document.querySelectorAll('canvas').forEach((cv) =>
      cv.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })));
    return true;
  })()`);
  await sleep(800); // let a few frames apply the new zoom/fov
  const pos = (await evalJs(`(() => {
    const s = window.__tdNewland.scene; const c = s.activeCamera;
    const t = s.getMeshByName('newland-terrain');
    let ter = null;
    if (t) {
      t.computeWorldMatrix(true);
      const bb = t.getBoundingInfo().boundingBox;
      let avgNy = null;
      try {
        const g = t.geometry; const nr = g && g.getNormals ? g.getNormals() : null;
        if (nr && nr.length) { let sy = 0, n = 0; for (let i = 1; i < nr.length; i += 3) { sy += nr[i]; n++; } avgNy = +(sy / n).toFixed(3); }
      } catch (e) { /* ignore */ }
      ter = { en: t.isEnabled(), verts: t.getTotalVertices(), avgNy,
        min: [Math.round(bb.minimumWorld.x), Math.round(bb.minimumWorld.y), Math.round(bb.minimumWorld.z)],
        max: [Math.round(bb.maximumWorld.x), Math.round(bb.maximumWorld.y), Math.round(bb.maximumWorld.z)] };
    }
    return { cam: [Math.round(c.position.x), Math.round(c.position.y), Math.round(c.position.z)], fov: +(c.fov || 0).toFixed(2), ter };
  })()`)).value;
  console.log(file + ': loaded=' + JSON.stringify(st) + ' ' + JSON.stringify(pos));
  await shot(file);
}

// ---------- done ----------
if (consoleLogs.length) { console.log('--- [newland] logs ---'); for (const l of consoleLogs.slice(0, 20)) console.log(l); }
if (consoleErrs.length) { console.log('--- page errors seen during the run ---'); for (const e of consoleErrs.slice(0, 12)) console.log(e); }
console.log('--- RESULT ---');
console.log(JSON.stringify(out, null, 1));
clearTimeout(globalTimer);
ws.close();
killEdge();
process.exit(consoleErrs.length ? 2 : 0);