// Two-client multiplayer check (one browser, two page targets):
// client A auto-auths via ?deeptest (DeepTester); client B registers a fresh
// account (IntegTest2) through the UI, picks the same faction (Crown's Wake —
// same spawn), and sets sail. We verify each client sees the other's ship
// entity (ship-node / name-tag counts in the real scene) and screenshot both.
// Note: both tabs share the cookie jar; only the WS sessions matter here.
// Throwaway diagnostic — .dev scratch only.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9336;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

async function targets() {
  return (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
}

// wait for the first page target
let first = null;
for (let i = 0; i < 40 && !first; i++) {
  await sleep(500);
  try { first = (await targets()).find((t) => t.type === 'page'); } catch { /* not up */ }
}
if (!first) { console.log('NO CDP TARGET'); edge.kill(); process.exit(1); }

function connect(wsUrl) {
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
    if (m.method === 'Runtime.exceptionThrown') logs.push(`[EXCEPTION] ${m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text}`);
    if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      if (e.level === 'error') logs.push(`[log.error] ${e.text}`);
    }
  };
  return { ws, send, logs, ready: new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }) };
}

const sceneStats = `JSON.stringify((() => {
  let ships = 0, tags = 0, meshes = 0, fps = 0;
  for (const e of BABYLON.EngineStore.Instances) {
    for (const s of e.scenes) {
      if (s.meshes.length > meshes) {
        meshes = s.meshes.length; fps = Math.round(e.getFps());
        ships = s.transformNodes.filter((t) => t.name === 'ship').length;
        tags = s.meshes.filter((m) => m.name === 'tag').length;
      }
    }
  }
  return {
    ships, tags, meshes, fps,
    hud: (document.querySelector('#tl .name') || {}).textContent || null,
    authErr: (document.getElementById('authErr') || {}).textContent || '',
  };
})())`;

// ---------- client A: first target ----------
const A = connect(first.webSocketDebuggerUrl);
await A.ready;
await A.send('Runtime.enable');
await A.send('Log.enable');
await A.send('Page.enable');
const evalA = async (expr) => {
  const r = await A.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return 'EVAL-ERR: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shotA = async (name) => {
  const s = await A.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL('./' + name, import.meta.url), Buffer.from(s.data, 'base64'));
  console.log(`--- screenshot .dev/${name} ---`);
};

// ---------- client B: second target ----------
const created = await A.send('Target.createTarget', { url: 'about:blank' });
let second = null;
for (let i = 0; i < 20 && !second; i++) {
  await sleep(300);
  second = (await targets()).find((t) => t.id === created.targetId);
}
if (!second) { console.log('NO SECOND TARGET'); edge.kill(); process.exit(1); }
const B = connect(second.webSocketDebuggerUrl);
await B.ready;
await B.send('Runtime.enable');
await B.send('Log.enable');
await B.send('Page.enable');
const evalB = async (expr) => {
  const r = await B.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return 'EVAL-ERR: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shotB = async (name) => {
  const s = await B.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL('./' + name, import.meta.url), Buffer.from(s.data, 'base64'));
  console.log(`--- screenshot .dev/${name} ---`);
};
console.log('two targets up');

// ---------- client A: deeptest auto-auth ----------
await A.send('Page.navigate', { url: 'http://localhost:8901/?deeptest' });
await B.send('Page.navigate', { url: 'http://localhost:8901/' });
await sleep(13000);
console.log('[A alone ] ' + await evalA(sceneStats));

// ---------- client B: register IntegTest2 + same faction + SET SAIL ----------
console.log('[B reg   ] ' + await evalB(`(() => {
  document.getElementById('tabReg').click();
  document.getElementById('rgCap').value = 'IntegTest2';
  document.getElementById('rgEmail').value = 'integ2@test.local';
  document.getElementById('rgPass').value = 'integtest223';
  document.getElementById('rgPass2').value = 'integtest223';
  document.getElementById('rgBtn').click();
  return 'submitted';
})()`));
await sleep(3000);
console.log('[B sail  ] ' + await evalB(`(() => {
  document.querySelectorAll('.fcard')[0].click();
  document.getElementById('start').click();
  return 'clicked';
})()`));
await sleep(10000);
console.log('[B joined] ' + await evalB(sceneStats));
console.log('[A afterB] ' + await evalA(sceneStats));

await shotA('twop-clientA.png');
await shotB('twop-clientB.png');

const filt = (l) => !l.includes('GL Driver') && !l.includes('favicon') && !l.includes('WebGPU') && !l.includes('AudioContext');
console.log('\n=== A console (filtered) ===');
console.log(A.logs.filter(filt).join('\n') || '(clean)');
console.log('=== B console (filtered) ===');
console.log(B.logs.filter(filt).join('\n') || '(clean)');

A.ws.close(); B.ws.close();
await sleep(500);
edge.kill();
process.exit(0);