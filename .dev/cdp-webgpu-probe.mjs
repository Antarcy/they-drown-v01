// WebGPU headless probe: launch Edge with candidate flags, test
// navigator.gpu.requestAdapter() + compute support, report what works.
// Usage: node .dev/cdp-webgpu-probe.mjs [flagSetName]
import { spawn } from 'node:child_process';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9377;

const FLAGSETS = {
  basic: [
    '--enable-unsafe-webgpu',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
  ],
  vulkanSwift: [
    '--enable-unsafe-webgpu',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
    '--enable-unsafe-swiftshader',
  ],
  gl: [
    '--enable-unsafe-webgpu',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
  plain: [
    '--enable-unsafe-webgpu',
  ],
  d3d: [
    '--enable-unsafe-webgpu',
    '--use-angle=d3d11',
    '--use-webgpu-adapter=default',
  ],
};
const setName = process.argv[2] || 'vulkanSwift';
const extra = ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--no-first-run',
  '--no-default-browser-check', '--window-size=1280,800', '--disable-gpu-sandbox',
  ...(FLAGSETS[setName] || FLAGSETS.vulkanSwift)];
console.log('flags:', extra.join(' '));

const edge = spawn(EDGE, [...extra, 'about:blank'], { stdio: 'ignore' });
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
    logs.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (m.method === 'Log.entryAdded') logs.push(`[log.${m.params.entry.level}] ${m.params.entry.text}`);
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Log.enable');

const PROBE = `(() => {
  return (async () => {
    const out = { hasGpu: !!navigator.gpu };
    if (!navigator.gpu) return JSON.stringify(out);
    try {
      const ad = await navigator.gpu.requestAdapter();
      out.adapter = !!ad;
      if (ad) {
        out.vendor = ad.info?.vendor || '?';
        out.architecture = ad.info?.architecture || '?';
        out.device = ad.info?.device || '?';
        out.computeShaders = !!(ad.features && ad.features.has('texture-compression-bc'));
        const dev = await ad.requestDevice();
        out.deviceOk = !!dev;
        out.limits = dev ? { maxComputeWorkgroupsPerDimension: dev.limits.maxComputeWorkgroupsPerDimension, maxStorageBufferBindingSize: dev.limits.maxStorageBufferBindingSize } : null;
      }
    } catch (e) { out.err = String(e); }
    return JSON.stringify(out);
  })();
})()`;

try {
  const r = await send('Runtime.evaluate', { expression: PROBE, awaitPromise: true, returnByValue: true, timeout: 15000 });
  console.log('PROBE:', r.result.value);
} catch (e) { console.log('PROBE-ERR:', e.message); }
console.log('LOGS:', logs.slice(-15).join(' | '));
ws.close();
edge.kill();
process.exit(0);