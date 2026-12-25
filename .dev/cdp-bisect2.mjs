// Bisect v2: toggle exact-named meshes (seaC, homeRing, homeFoamR, foamBase, rockBase)
// and dye materials, screenshotting each step. Usage: node .dev/cdp-bisect2.mjs <url> <prefix> [waitMs]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const OPERA = 'C:\\Users\\louis\\AppData\\Local\\Programs\\Opera GX\\opera.exe';
const CDP_PORT = 9359;
const TARGET = process.argv[2] || 'http://localhost:8911/?devui';
const PREFIX = process.argv[3] || '.dev/b2';
const WAIT = Number(process.argv[4] || 16000);
const PROFILE = '.dev\\tmp\\opera-gpu-prof3';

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
    logs.push(`[${tag}] ${r.result.value}`);
    return r.result.value;
  } catch (e) { logs.push(`[${tag}-ERR] ${e.message}`); return null; }
};
const shot = async (name) => {
  try {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(new URL(`../${PREFIX}-${name}.png`, import.meta.url), Buffer.from(s.data, 'base64'));
    logs.push(`[SHOT] ${PREFIX}-${name}.png`);
  } catch (e) { logs.push(`[SHOT-ERR] ${e.message}`); }
};
const toggle = (names, on) => `(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  const set = ${JSON.stringify(names)};
  let n = 0;
  for (const m of s.meshes) if (set.includes(m.name)) { m.setEnabled(${on}); n++; }
  return (n) + ' toggled';
})()`;

await shot('0-base');

await ev(toggle(['seaC'], false), 'T1-seaC-off');
await sleep(600); await shot('1-seaC-off');
await ev(toggle(['seaC'], true), 'T1b-seaC-on');

await ev(toggle(['homeRing', 'homeFoamR', 'foamBase'], false), 'T2-home-decals-off');
await sleep(600); await shot('2-home-off');

await ev(toggle(['homeRing', 'homeFoamR', 'foamBase'], true), 'T2b-on');
await ev(toggle(['rockBase'], false), 'T3-rockBase-off');
await sleep(600); await shot('3-rockBase-off');
await ev(toggle(['rockBase'], true), 'T3b-on');

// T4: dye the FFT ocean center red to see its extent
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  const c = s.getMeshByName('Center');
  if (!c || !c.material) return 'no Center';
  c.material = c.material.clone('centerRed');
  c.material.emissiveColor = new BABYLON.Color3(1, 0, 0);
  c.material.albedoColor = new BABYLON.Color3(1, 0, 0);
  return 'center red; mat=' + c.material.name;
})()`, 'T4');
await sleep(600); await shot('4-center-red');

// T5: dye seaC red
await ev(`(() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  const c = s.getMeshByName('seaC');
  if (!c || !c.material) return 'no seaC';
  c.material = c.material.clone('seaCRed');
  c.material.emissiveColor = new BABYLON.Color3(0, 1, 0);
  if (c.material.diffuseColor) c.material.diffuseColor = new BABYLON.Color3(0, 1, 0);
  return 'seaC green';
})()`, 'T5');
await sleep(600); await shot('5-seaC-green');

// inventory of the suspects: material classes + key props
await ev(`JSON.stringify((() => {
  const s = BABYLON.EngineStore.Instances[0].scenes[0];
  const out = [];
  for (const n of ['seaC', 'homeRing', 'homeFoamR', 'foamBase', 'rockBase', 'Center']) {
    const ms = s.meshes.filter((m) => m.name === n);
    for (const m of ms) {
      const mat = m.material;
      out.push({
        n, en: m.isEnabled(), y: +m.position.y.toFixed(2),
        mat: mat ? mat.name || mat.id : null,
        cls: mat ? mat.getClassName() : null,
        alpha: mat ? mat.alpha : null,
        backFace: mat ? mat.backFaceCulling : null,
      });
    }
  }
  return out;
})())`, 'T6-inventory');

const keep = logs.filter((l) => /T\d|SHOT|EXCEPTION/.test(l));
console.log(keep.slice(-60).join('\n'));
ws.close();
edge.kill();
process.exit(0);