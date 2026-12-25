// M5 world-pass validation probe (workstream C): headless Edge + CDP +
// SwiftShader, modeled on .dev/cdp-probe.mjs. Opens a game URL (e.g.
// http://localhost:8905/?cam=1&probe — the probe hook auto-joins), waits for
// the scene, dumps scene-graph stats (home-ring vertex/color/normal state,
// baked-island nodes + LOD visibility, cone placeholder counts) and captures
// a screenshot.
//
// Usage: node .dev/cdp-m5-world.mjs <url> <outPng> [waitMs]
//   e.g. node .dev/cdp-m5-world.mjs "http://localhost:8905/?cam=1&probe" .dev/m5-homeport.png 14000
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9345; // distinct from cdp-probe's 9333
const TARGET = process.argv[2] || 'http://localhost:8905/?cam=1&probe';
const OUT = process.argv[3] || '.dev/m5-world.png';
const WAIT = Number(process.argv[4] || 14000);

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${CDP_PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
  return r.json();
}

let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await targets();
    const pg = list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* not up yet */ }
}
if (!wsUrl) { console.log('NO CDP TARGET'); edge.kill(); process.exit(1); }

const ws = new WebSocket(wsUrl);
let id = 0;
const pending = new Map();
const logs = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id;
  pending.set(mid, { res, rej });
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

// scene-graph stats: home ring state, baked islands + LOD visibility, cones
try {
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify((() => {
      const out = [];
      for (const e of BABYLON.EngineStore.Instances) {
        for (const s of e.scenes) {
          const ring = s.getMeshByName('homeRing');
          const baked = s.transformNodes.filter((t) => t.name.startsWith('islBaked_')).map((t) => ({
            name: t.name,
            pos: t.getAbsolutePosition().asArray().map((v) => Math.round(v)),
            scale: +t.scaling.x.toFixed(3),
            lods: t.getChildren().map((c) => c.name + (c.isEnabled() ? '[on]' : '[off]')),
          }));
          const cones = s.transformNodes.filter((t) => t.name === 'isl');
          const lod0 = s.meshes.find((m) => /^LOD0/.test(m.name));
          out.push({
            fps: Math.round(e.getFps()),
            meshCount: s.meshes.length,
            activeMeshes: s.getActiveMeshes().length,
            homeRing: ring ? {
              verts: ring.getTotalVertices(),
              colors: !!ring.getVerticesData(BABYLON.VertexBuffer.ColorKind),
              normals: !!ring.getVerticesData(BABYLON.VertexBuffer.NormalKind),
            } : null,
            baked,
            conesOn: cones.filter((t) => t.isEnabled()).length,
            conesOff: cones.filter((t) => !t.isEnabled()).length,
            lod0VertexColors: lod0 ? !!lod0.useVertexColors && !!lod0.getVerticesData(BABYLON.VertexBuffer.ColorKind) : null,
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

const errs = logs.filter((l) => /EXCEPTION|console\.error|log\.error/.test(l));
console.log(logs.slice(-80).join('\n'));
console.log('--- errors: ' + errs.length + ' ---');
console.log('--- screenshot saved ' + OUT + ' ---');
ws.close();
edge.kill();
process.exit(0);