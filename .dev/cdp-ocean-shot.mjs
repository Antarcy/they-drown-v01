// Ocean verification probe — HEADED Edge + CDP (real GPU WebGPU).
// Headless Edge on this machine never exposes navigator.gpu (5 flag combos
// tried), so we run a brief headed window on the owner's RTX 5070 Ti.
// Usage: node .dev/cdp-ocean-shot.mjs <url> <outPng> [waitMs]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9385;
const TARGET = process.argv[2] || 'http://localhost:8911/?devui';
const OUT = process.argv[3] || '.dev/tmp/ocean-shot.png';
const WAIT = Number(process.argv[4] || 20000);

const edge = spawn(EDGE, [
  `--remote-debugging-port=${CDP_PORT}`, '--no-first-run', '--no-default-browser-check',
  '--enable-unsafe-webgpu', '--window-size=1280,800', '--window-position=40,40',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(500);
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const pg = (await r.json()).find((t) => t.type === 'page');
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
    logs.push(`[EXCEPTION] ${d.exception?.description || d.text}`);
  }
  if (m.method === 'Log.entryAdded') {
    const e = m.params.entry;
    if (e.level === 'error' || e.level === 'warning') logs.push(`[log.${e.level}] ${e.text}`);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Page.navigate', { url: TARGET });
await sleep(WAIT);

try {
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify((() => {
      const out = { title: document.title };
      for (const e of (BABYLON.EngineStore ? BABYLON.EngineStore.Instances : [])) {
        out.backend = e instanceof BABYLON.WebGPUEngine ? 'WebGPU' : (e.webGLVersion ? 'WebGL' + e.webGLVersion : '?');
        out.compute = !!(e.getCaps && e.getCaps().supportComputeShaders);
        out.babylon = BABYLON.Engine.Version;
        for (const s of e.scenes) {
          out.camPos = s.activeCamera ? s.activeCamera.position.asArray().map((v) => Math.round(v)) : null;
          out.meshCount = s.meshes.length;
          const ocean = s.getTransformNodeByName ? s.getTransformNodeByName('Ocean') : null;
          out.oceanMeshes = s.meshes.filter((m) => /^(Center|Ring|Trim|Skirt)/.test(m.name)).map((m) => m.name + '@' + m.position.asArray().map((v) => Math.round(v)).join(','));
          out.seaVisible = s.getMeshByName ? !!s.meshes.find((m) => m.name === 'sea' && m.isVisible) : null;
        }
      }
      out.windowOrigin = window.__m7bOrigin || null;
      return out;
    })())`,
    returnByValue: true,
  });
  logs.push('[STATE] ' + r.result.value);
} catch (e) { logs.push('[STATE-ERR] ' + e.message); }

mkdirSync('docs/shots', { recursive: true });
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(OUT, Buffer.from(shot.data, 'base64'));

const keep = logs.filter((l) => /M7B|EXCEPTION|console\.error|log\.error|console\.warn|\[STATE\]/.test(l) && !/Failed to load resource/.test(l));
console.log(keep.slice(-40).join('\n'));
console.log('--- screenshot: ' + OUT + ' ---');
ws.close();
edge.kill();
process.exit(0);