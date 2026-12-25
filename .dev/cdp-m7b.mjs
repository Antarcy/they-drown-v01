// M7B validation probe (WS-M7B): headless Edge + CDP + SwiftShader.
// Navigates to a game URL, waits, then dumps:
//   - FPS + engine backend + Babylon version
//   - large-world option state (engine.options.useLargeWorldRendering)
//   - render-origin state (window.__m7bOrigin if main.js exposes it)
//   - mesh/transform counts, console errors, [M7B] log lines
// and captures a screenshot.
//
// Usage: node .dev/cdp-m7b.mjs <url> <outPng> [waitMs] [join]
//   e.g. node .dev/cdp-m7b.mjs "http://localhost:8923/?devui&far" .dev/m7b-far.png 16000 join
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9355;
const TARGET = process.argv[2] || 'http://localhost:8923/?devui';
const OUT = process.argv[3] || '.dev/m7b.png';
const WAIT = Number(process.argv[4] || 15000);
const JOIN = process.argv[5] === 'join';

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${CDP_PORT}`, '--no-first-run', '--no-default-browser-check',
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
const send = (method, params = {}, timeoutMs = 20000) => new Promise((res, rej) => {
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
await send('Page.navigate', { url: TARGET });
await sleep(WAIT);

if (JOIN) {
  // devui auto-clicks SET SAIL; for non-devui targets, fill sailor + join.
  try {
    await send('Runtime.evaluate', {
      expression: `(() => {
        const n = document.getElementById('nameIn');
        if (n && !n.value) { n.value = 'ProbeSailor'; n.dispatchEvent(new Event('input')); }
        const c = document.querySelector('.fcard'); if (c) c.click();
        const b = document.getElementById('start'); if (b && !b.disabled) b.click();
        return 'join-clicked';
      })()`,
      returnByValue: true,
    });
    await sleep(4000);
  } catch (e) { logs.push('[JOIN-ERR] ' + e.message); }
}

try {
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify((() => {
      const out = [];
      for (const e of BABYLON.EngineStore.Instances) {
        for (const s of e.scenes) {
          const originRoot = s.getTransformNodeByName ? s.getTransformNodeByName('m7bOriginRoot') : null;
          out.push({
            fps: Math.round(e.getFps()),
            backend: (window.__m7bBackend) || (e instanceof BABYLON.WebGPUEngine ? 'WebGPU' : 'WebGL2'),
            babylon: BABYLON.Engine.Version,
            lwrOption: !!(e.options && e.options.useLargeWorldRendering === true),
            lwrProperty: e.useLargeWorldRendering === true,
            originRoot: originRoot ? originRoot.position.asArray().map((v) => +v.toFixed(1)) : null,
            windowOrigin: window.__m7bOrigin || null,
            meshCount: s.meshes.length,
            activeMeshes: s.getActiveMeshes().length,
            camPos: s.activeCamera ? s.activeCamera.position.asArray().map((v) => Math.round(v)) : null,
          });
        }
      }
      return out;
    })())`,
    returnByValue: true,
  });
  logs.push('[STATE] ' + r.result.value);
} catch (e) { logs.push('[STATE-ERR] ' + e.message); }

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(new URL('../' + OUT.replace(/^\.\//, ''), import.meta.url), Buffer.from(shot.data, 'base64'));

// print M7B lines + errors + state; keep noise out
const keep = logs.filter((l) => /M7B|EXCEPTION|console\.error|log\.error|\[STATE\]|FATAL/.test(l) && !/Failed to load resource/.test(l));
console.log(keep.slice(-60).join('\n'));
console.log('--- errors: ' + logs.filter((l) => /EXCEPTION|console\.error|log\.error/.test(l) && !/Failed to load resource|WebSocket/.test(l)).length + ' ---');
console.log('--- screenshot saved ' + OUT + ' ---');
ws.close();
edge.kill();
process.exit(0);