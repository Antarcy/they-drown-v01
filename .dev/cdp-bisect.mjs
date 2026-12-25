// Bisect the dark-disc ocean bug: load game in headless Opera GX (real GPU),
// dump scene inventory, then toggle mesh groups / uniforms and screenshot each step.
// Usage: node .dev/cdp-bisect.mjs <url> <outPrefix> [waitMs]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const OPERA = 'C:\\Users\\louis\\AppData\\Local\\Programs\\Opera GX\\opera.exe';
const CDP_PORT = 9358;
const TARGET = process.argv[2] || 'http://localhost:8911/?devui';
const PREFIX = process.argv[3] || '.dev/bis';
const WAIT = Number(process.argv[4] || 16000);
const PROFILE = '.dev\\tmp\\opera-gpu-prof2';

const edge = spawn(OPERA, [
  '--headless=new', '--enable-unsafe-webgpu',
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
    logs.push(`[EXCEPTION] ${d.exception?.description || d.text}`);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: TARGET });
await sleep(WAIT);

const ev = async (expression, tag) => {
  try {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    const v = r.result.value;
    logs.push(`[${tag}] ${typeof v === 'string' ? v : JSON.stringify(v)}`);
    return v;
  } catch (e) { logs.push(`[${tag}-ERR] ${e.message}`); return null; }
};
const shot = async (name) => {
  try {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(new URL(`../${PREFIX}-${name}.png`, import.meta.url), Buffer.from(s.data, 'base64'));
    logs.push(`[SHOT] ${PREFIX}-${name}.png`);
  } catch (e) { logs.push(`[SHOT-ERR] ${e.message}`); }
};

// E0: inventory
await ev(`JSON.stringify((() => {
  const e = BABYLON.EngineStore.Instances[0];
  const s = e.scenes[0];
  const meshes = s.meshes.map((m) => ({ n: m.name, en: m.isEnabled(), vis: m.visibility, mat: m.material ? m.material.name || m.material.id : null, y: +m.position.y.toFixed(1) }));
  const probes = [];
  for (const t of s.textures) {
    if (t.getClassName && t.getClassName() === 'ReflectionProbe') probes.push({ name: t.name, renderList: (t.renderList || []).map((m) => m.name).slice(0, 20), rt: t.refreshRate });
  }
  return { meshes: meshes.slice(0, 60), meshCount: s.meshes.length, probes, depthRenderer: !!s.enableDepthRenderer, depthMapExists: !!(s.depthRenderer && s.depthRenderer.getDepthMap()) };
})())`, 'E0-inventory');

await shot('0-baseline');

// E1: hide ocean meshes (Center/Ring/Skirt/Trim)
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  let n = 0;
  for (const m of s.meshes) if (/^(Center|Ring|Trim|Skirt)/.test(m.name)) { m.setEnabled(false); n++; }
  return 'hid ' + n;
})()`, 'E1');
await sleep(700); await shot('1-no-ocean');

// E2: show ocean, hide islands/rocks
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  let on = 0, off = 0;
  for (const m of s.meshes) if (/^(Center|Ring|Trim|Skirt)/.test(m.name)) { m.setEnabled(true); on++; }
  for (const m of s.meshes) if (/^(isl|rock|foam)/i.test(m.name)) { m.setEnabled(false); off++; }
  return 'ocean on ' + on + ', islands off ' + off;
})()`, 'E2');
await sleep(700); await shot('2-no-islands');

// E3: islands back on; crank environment intensity (reflection test)
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  for (const m of s.meshes) if (/^(isl|rock|foam)/i.test(m.name)) m.setEnabled(true);
  s.environmentIntensity = 4;
  return 'env=4';
})()`, 'E3');
await sleep(700); await shot('3-env4');

// E4: env back to 1; yaw camera 90 degrees (rotation symptom)
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  s.environmentIntensity = 1;
  const c = s.activeCamera;
  c.rotation.y += Math.PI / 2;
  return 'yawed';
})()`, 'E4');
await sleep(700); await shot('4-yaw90');

// E5: probe refreshRate=1 (capture every frame) test — if disc brightens, probe feedback was it
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  let n = 0;
  for (const t of s.textures) if (t.getClassName && t.getClassName() === 'ReflectionProbe') { t.refreshRate = 1; n++; }
  return 'probe refresh=1 on ' + n;
})()`, 'E5');
await sleep(1200); await shot('5-probe-every-frame');

const keep = logs.filter((l) => /E\d|SHOT|EXCEPTION|console\.error|FATAL/.test(l));
console.log(keep.slice(-90).join('\n'));
ws.close();
edge.kill();
process.exit(0);