// AUDIT pass 2 — draw calls via SceneInstrumentation, per-URL wire bytes,
// horizon/sky verification shot, F3 chip recheck, trade panel state. cwd=game.
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';

const CDP = 'http://127.0.0.1:9333';
const URL = 'http://localhost:8917/';
const SHOTS = '../docs/shots';
const NAME = process.env.TD_NAME || 'AUDITOR43';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};

async function getPageTarget() {
  for (let i = 0; i < 30; i++) {
    try {
      const list = await (await fetch(`${CDP}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch (_) {}
    await sleep(1000);
  }
  throw new Error('no page target');
}
const target = await getPageTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); setTimeout(() => j(new Error('ws timeout')), 10000); });
let msgId = 0; const pending = new Map(); const logs = [];
const urlOf = new Map(); const bytesByHost = {}; let wireBytes = 0;
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(`[console.${m.params.type}] ${(m.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ')}`.slice(0, 250));
  if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; logs.push(`[EXCEPTION] ${(d.exception?.description || d.text || '').slice(0, 250)}`); }
  if (m.method === 'Network.responseReceived') urlOf.set(m.params.requestId, m.params.response.url);
  if (m.method === 'Network.loadingFinished' && m.params.encodedDataLength != null) {
    wireBytes += m.params.encodedDataLength;
    const u = urlOf.get(m.params.requestId) || '?';
    let host = '?'; try { host = new URL(u).host; } catch (_) {}
    bytesByHost[host] = (bytesByHost[host] || 0) + m.params.encodedDataLength;
  }
});
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId; pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 60000);
  });
}
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return { value: r.result?.result?.value };
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const f = path.join(SHOTS, name);
  fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
  console.log('saved ' + f + ' (' + fs.statSync(f).size + ' bytes)');
}

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
await send('Page.navigate', { url: 'about:blank' }); await sleep(300);
await evalJs(`(()=>{try{localStorage.clear()}catch(_){};return 1})()`);
await send('Page.navigate', { url: URL });
for (let i = 0; i < 80; i++) {
  const b = (await evalJs(`({cards:document.querySelectorAll('.fcard').length})`)).value;
  if (b && b.cards >= 3) break;
  await sleep(250);
}
out.join = (await evalJs(`(async () => {
  document.querySelectorAll('.fcard')[1].click();
  const ni = document.getElementById('nameIn'); ni.value = ${JSON.stringify(NAME)}; ni.dispatchEvent(new Event('input'));
  document.getElementById('start').click();
  for (let i = 0; i < 120; i++) { const hn = document.getElementById('hName').textContent; if (hn && hn !== '—') return { hName: hn }; await new Promise(r => setTimeout(r, 250)); }
  return { error: 'no init' };
})()`)).value;
await sleep(8000);

// --- instrumentation: try SceneInstrumentation + engine internals ---
out.inst = (await evalJs(`(() => {
  const E = BABYLON.Engine, eng = E.LastCreatedEngine, scene = eng.scenes[0];
  const r = {};
  try {
    const si = new BABYLON.SceneInstrumentation(scene);
    globalThis.__tdSI = si;
    r.siKeys = Object.keys(si).filter(k => /draw|frame|counter|perf/i.test(k));
    if (si.drawCalls) r.siDrawCallsKeys = Object.keys(si.drawCalls);
  } catch (e) { r.siErr = String(e); }
  r.engOwnKeys = Object.keys(eng).filter(k => /draw|count/i.test(k));
  return r;
})()`)).value;
await sleep(4000);
out.instSample = (await evalJs(`(() => {
  const eng = BABYLON.Engine.LastCreatedEngine, scene = eng.scenes[0], si = globalThis.__tdSI;
  const r = { fps: Math.round(eng.getFps() * 10) / 10 };
  try {
    if (si && si.drawCalls && si.drawCalls.counter) {
      r.drawCalls = { average: si.drawCalls.counter.average, lastSecAverage: si.drawCalls.counter.lastSecAverage, current: si.drawCalls.counter.current, instantaneousFps: si.drawCalls.instantaneousFps };
    }
    if (si && si.frameTime && si.frameTime.counter) r.frameTimeMs = { average: si.frameTime.counter.average, lastSecAverage: si.frameTime.counter.lastSecAverage };
    if (si && si.sortedFrameTimes) r.sortedFrameTimesNote = 'exists';
  } catch (e) { r.err = String(e); }
  r.heapUsedMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 : null;
  return r;
})()`)).value;

// --- F3 chip recheck ---
await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F3', bubbles: true })); 1`);
await sleep(3000);
out.perfChip = (await evalJs(`(() => { const el = document.getElementById('perfChip'); return { on: el.classList.contains('on'), text: el.textContent }; })()`)).value;

// --- trade panel visible state ---
out.trade = (await evalJs(`(() => {
  const t = document.getElementById('trade');
  if (!t) return { exists: false };
  const cs = getComputedStyle(t);
  return { exists: true, display: cs.display, visibility: cs.visibility, text: t.innerText.replace(/\\s+/g, ' ').slice(0, 260) };
})()`)).value;

// --- horizon/sky shot: stop loop, aim camera at horizon, one manual render ---
out.horizonSetup = (await evalJs(`(() => {
  try {
    const eng = BABYLON.Engine.LastCreatedEngine, scene = eng.scenes[0], cam = scene.activeCamera;
    eng.stopRenderLoop();
    const my = scene.getTransformNodeByName ? null : null;
    // aim at the northern horizon from the ship's last known spot (snap px/pz unknown here; use camera XZ)
    const p = cam.position.clone();
    cam.setTarget(new BABYLON.Vector3(p.x, 8, p.z - 4000));
    scene.render(); scene.render();
    return { camPos: [Math.round(p.x), Math.round(p.y), Math.round(p.z)], aimed: true };
  } catch (e) { return { error: String(e) }; }
})()`)).value;
await sleep(600);
await shot('09-horizon-sky.png');

out.wire = { totalMB: Math.round(wireBytes / 104857.6) / 10, bytesByHostKB: Object.fromEntries(Object.entries(bytesByHost).map(([h, b]) => [h, Math.round(b / 1024)])) };
console.log('--- LOGS ---'); for (const l of logs.slice(0, 25)) console.log(l);
console.log('--- RESULT ---'); console.log(JSON.stringify(out, null, 1));
ws.close(); process.exit(0);