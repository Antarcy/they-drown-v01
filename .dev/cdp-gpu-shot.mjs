// Headless Edge + CDP with the REAL GPU (no --disable-gpu, no swiftshader).
// Tests whether navigator.gpu / WebGPU compute is available in headless=new on
// this machine, then loads the game, dumps ocean state + screenshot.
//
// Usage: node .dev/cdp-gpu-shot.mjs <url> <outPng> [waitMs]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// Browser: Opera GX (per owner instruction for WebGPU tests) — Chromium-based,
// WebGPU enabled by default. Falls back to Edge if OPERA env var says so.
const OPERA = 'C:\\Users\\louis\\AppData\\Local\\Programs\\Opera GX\\opera.exe';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const USE_EDGE = process.env.TD_BROWSER === 'edge';
const BROWSER = USE_EDGE ? EDGE : OPERA;
const CDP_PORT = USE_EDGE ? 9356 : 9357;
const TARGET = process.argv[2] || 'http://localhost:8911/?devui';
const OUT = process.argv[3] || '.dev/gpu-shot.png';
const WAIT = Number(process.argv[4] || 18000);
const PROFILE = USE_EDGE ? '.dev\\tmp\\edge-gpu-prof' : '.dev\\tmp\\opera-gpu-prof';

const edge = spawn(BROWSER, [
  '--headless=new',
  '--enable-unsafe-webgpu',
  '--user-data-dir=' + PROFILE,
  `--remote-debugging-port=${CDP_PORT}`,
  '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(500);
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const list = await r.json();
    const pg = list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* not up yet */ }
}
if (!wsUrl) { console.log('NO CDP TARGET'); edge.kill(); process.exit(1); }

const ws = new WebSocket(wsUrl);
let id = 0;
const pending = new Map();
const logs = [];
const send = (method, params = {}, timeoutMs = 25000) => new Promise((res, rej) => {
  const mid = ++id;
  const timer = setTimeout(() => { if (pending.has(mid)) { pending.delete(mid); rej(new Error('CDP timeout: ' + method)); } }, timeoutMs);
  pending.set(mid, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
  ws.send(JSON.stringify({ id: mid, method, params }));
});

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
    return;
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const txt = (m.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
    logs.push(`[console.${m.params.type}] ${txt}`);
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    logs.push(`[EXCEPTION] ${d.exception?.description || d.text} @ ${d.url || ''}:${d.lineNumber || ''}`);
  }
  if (m.method === 'Inspector.targetCrashed') logs.push('[TARGET-CRASHED] renderer crashed');
  if (m.method === 'Log.entryAdded') {
    const e = m.params.entry;
    if (e.level === 'error' || e.level === 'warning') logs.push(`[log.${e.level}] ${e.text} ${e.url || ''}`);
  }
};

await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

// --- Step 1: quick WebGPU capability check on about:blank ---
try {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => {
      const hasGpu = !!navigator.gpu;
      let adapter = null, features = [];
      if (hasGpu) {
        try {
          const a = await navigator.gpu.requestAdapter();
          if (a) { adapter = (await a.info?.vendor) || 'adapter-ok'; features = a.features ? [...a.features].slice(0,8) : []; }
        } catch (e) { adapter = 'ERR:' + e.message; }
      }
      return JSON.stringify({ hasGpu, adapter, features });
    })()`,
    awaitPromise: true, returnByValue: true,
  });
  logs.push('[GPU-CHECK] ' + r.result.value);
} catch (e) { logs.push('[GPU-CHECK-ERR] ' + e.message); }

// --- Step 2: load the game ---
await send('Page.navigate', { url: TARGET });
await sleep(WAIT);

try {
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify((() => {
      const out = [];
      for (const e of BABYLON.EngineStore.Instances) {
        for (const s of e.scenes) {
          const ocean = s.getMeshByName ? s.getMeshByName('Center') : null;
          out.push({
            fps: Math.round(e.getFps()),
            backend: e instanceof BABYLON.WebGPUEngine ? 'WebGPU' : 'WebGL2',
            title: document.title,
            camPos: s.activeCamera ? s.activeCamera.position.asArray().map((v) => Math.round(v)) : null,
            camMaxZ: s.activeCamera ? s.activeCamera.maxZ : null,
            origin: window.__m7bOrigin || null,
            oceanMesh: ocean ? {
              pos: ocean.position.asArray().map((v) => Math.round(v)),
              enabled: ocean.isEnabled(),
              verts: ocean.getTotalVertices ? ocean.getTotalVertices() : -1,
            } : null,
            toneMapping: s.imageProcessingConfiguration ? s.imageProcessingConfiguration.toneMappingEnabled : null,
            exposure: s.imageProcessingConfiguration ? s.imageProcessingConfiguration.exposure : null,
            envIntensity: s.environmentIntensity,
            rightHanded: s.useRightHandedSystem,
          });
        }
      }
      return out;
    })())`,
    returnByValue: true,
  });
  logs.push('[STATE] ' + r.result.value);
} catch (e) { logs.push('[STATE-ERR] ' + e.message); }

try {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL('../' + OUT.replace(/^\.\//, ''), import.meta.url), Buffer.from(shot.data, 'base64'));
  logs.push('[SHOT] saved ' + OUT);
} catch (e) { logs.push('[SHOT-ERR] ' + e.message); }

const keep = logs.filter((l) => /GPU-CHECK|M7B|EXCEPTION|console\.error|log\.error|\[STATE\]|\[SHOT|FATAL|FFT ocean failed/.test(l) && !/Failed to load resource/.test(l));
console.log(keep.slice(-80).join('\n'));
ws.close();
edge.kill();
process.exit(0);