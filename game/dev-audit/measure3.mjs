// AUDIT pass 3 — attach to the still-open game tab (no rejoin): restart a bare
// render loop, aim at the horizon for a sky shot, and read engine draw counters.
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
const CDP = 'http://127.0.0.1:9333';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
const list = await (await fetch(`${CDP}/json`)).json();
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); setTimeout(() => j(new Error('ws timeout')), 10000); });
let msgId = 0; const pending = new Map();
ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++msgId; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 30000); }); }
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return { value: r.result?.result?.value };
}
await send('Page.enable'); await send('Runtime.enable');
out.resume = (await evalJs(`(() => {
  try {
    const eng = BABYLON.Engine.LastCreatedEngine, scene = eng.scenes[0];
    eng.runRenderLoop(() => scene.render());
    return { resumed: true, fps: Math.round(eng.getFps()) };
  } catch (e) { return { error: String(e) }; }
})()`)).value;
await sleep(1500);
out.drawCounters = (await evalJs(`(() => {
  const eng = BABYLON.Engine.LastCreatedEngine;
  const r = {};
  try { r.drawCallsType = typeof eng._drawCalls; r.drawCallsVal = (typeof eng._drawCalls === 'number') ? eng._drawCalls : String(eng._drawCalls).slice(0, 80); } catch (e) { r.e1 = String(e); }
  try { r.countersType = typeof eng._counters; r.counters = (eng._counters && typeof eng._counters === 'object') ? Object.keys(eng._counters).slice(0, 20) : String(eng._counters).slice(0, 80); } catch (e) { r.e2 = String(e); }
  try { r.countersLastFrame = eng.countersLastFrame ? Object.keys(eng.countersLastFrame).slice(0, 20) : null; } catch (e) {}
  try { const si = globalThis.__tdSI; r.siFrameTime = si && si.frameTime ? { avg: si.frameTime.counter ? si.frameTime.counter.average : null } : null; } catch (e) {}
  return r;
})()`)).value;
await sleep(1000);
out.drawCounters2 = (await evalJs(`(() => { const eng = BABYLON.Engine.LastCreatedEngine; return { drawCallsVal: (typeof eng._drawCalls === 'number') ? eng._drawCalls : String(eng._drawCalls).slice(0, 120), fps: Math.round(eng.getFps()) }; })()`)).value;
// horizon shot with the bare loop running
out.aim = (await evalJs(`(() => {
  try {
    const eng = BABYLON.Engine.LastCreatedEngine, scene = eng.scenes[0], cam = scene.activeCamera;
    const p = cam.position.clone();
    cam.setTarget(new BABYLON.Vector3(p.x, 30, p.z - 6000));
    return { camY: Math.round(p.y) };
  } catch (e) { return { error: String(e) }; }
})()`)).value;
await sleep(1200);
const shotR = await send('Page.captureScreenshot', { format: 'png' });
const f = path.join('../docs/shots', '09-horizon-sky.png');
fs.writeFileSync(f, Buffer.from(shotR.result.data, 'base64'));
console.log('saved ' + f + ' (' + fs.statSync(f).size + ' bytes)');
console.log('--- RESULT ---'); console.log(JSON.stringify(out, null, 1));
ws.close(); process.exit(0);