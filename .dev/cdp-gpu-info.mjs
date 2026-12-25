// Dump chrome://gpu status text from headless Edge.
import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9378;
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--no-first-run',
  '--no-default-browser-check', '--enable-unsafe-webgpu', '--use-angle=vulkan', '--enable-features=Vulkan',
  '--disable-gpu-sandbox', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(500);
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const pg = (await r.json()).find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch {}
}
if (!wsUrl) { console.log('NO CDP TARGET'); edge.kill(); process.exit(1); }
const ws = new WebSocket(wsUrl);
let id = 0; const pending = new Map();
process.on('uncaughtException', (e) => { console.log('UNCAUGHT:', e.message); process.exit(1); });
const send = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id; const timer = setTimeout(() => rej(new Error('timeout ' + method)), 20000);
  pending.set(mid, { res: (v) => { clearTimeout(timer); res(v); }, rej });
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: 'chrome://gpu' });
await sleep(4000);
const r = await send('Runtime.evaluate', { expression: `document.body.innerText.slice(0, 3000)`, returnByValue: true });
console.log(r.result.value);
ws.close(); edge.kill(); process.exit(0);