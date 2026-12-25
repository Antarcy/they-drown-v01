// Throwaway integration probe (M3b): full end-to-end against the NEW auth build.
// Captures console/exceptions, /api/* HTTP responses, WS frames, DOM state,
// and screenshots for: deeptest auto-auth, manual register, SET SAIL, logout,
// Discord 503 path.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9335;
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const pg = list.find((t) => t.type === 'page');
    if (pg) wsUrl = pg.webSocketDebuggerUrl;
  } catch { /* not up yet */ }
}
if (!wsUrl) { console.log('NO CDP TARGET'); edge.kill(); process.exit(1); }

const ws = new WebSocket(wsUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id;
  pending.set(mid, { res, rej });
  ws.send(JSON.stringify({ id: mid, method, params }));
});

const logs = [];    // console + exceptions + log errors
const net = [];     // HTTP method/status/url for /api/ and /ws
const reqMethod = new Map();
const wsFrames = [];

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
  if (m.method === 'Network.requestWillBeSent') {
    const u = m.params.request.url;
    if (u.includes('/api/') || u.includes('/ws')) reqMethod.set(m.params.requestId, m.params.request.method);
  }
  if (m.method === 'Network.responseReceived') {
    const u = m.params.response.url;
    if (u.includes('/api/') || u.includes('/ws')) {
      net.push(`${m.params.response.status} ${(reqMethod.get(m.params.requestId) || '?').padEnd(4)} ${u.replace('http://localhost:8901', '')}`);
    }
  }
  if (m.method === 'Network.webSocketCreated') wsFrames.push(`[ws created] ${m.params.url}`);
  if (m.method === 'Network.webSocketFrameSent') {
    const p = m.params.response?.payload || '';
    wsFrames.push(`[ws →] ${String(p).slice(0, 220)}`);
  }
  if (m.method === 'Network.webSocketFrameReceived') {
    const p = m.params.response?.payload || '';
    wsFrames.push(`[ws ←] ${String(p).slice(0, 220)}`);
  }
};

await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Network.enable');

const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return 'EVAL-ERR: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL('./' + name, import.meta.url), Buffer.from(s.data, 'base64'));
  console.log(`--- screenshot .dev/${name} ---`);
};
const domState = `JSON.stringify((() => {
  const g = (id) => document.getElementById(id);
  let ship = false, fps = 0, meshes = 0;
  try {
    const e = BABYLON.EngineStore.Instances[0];
    fps = Math.round(e.getFps());
    const s = e.scenes[0];
    ship = !!s.getTransformNodeByName('ship');
    meshes = s.meshes.length;
  } catch (_) {}
  return {
    authHidden: g('authOv').classList.contains('hidden'),
    ovDisplay: g('ov').style.display,
    signedAs: g('signedAs').textContent,
    nameIn: g('nameIn').value,
    nameInRO: g('nameIn').readOnly,
    hudName: (document.querySelector('#tl .name') || {}).textContent || null,
    authErr: g('authErr').textContent,
    logoutBtn: !!g('logoutBtn'),
    ship, fps, meshes,
  };
})())`;

// ---------- Phase A: ?deeptest auto-auth + join ----------
console.log('=== PHASE A: /?deeptest ===');
await send('Page.navigate', { url: 'http://localhost:8901/?deeptest' });
await sleep(13000);
console.log('[A state] ' + await evalJs(domState));
await shot('integ-deeptest.png');

// ---------- Phase B: manual register ----------
console.log('=== PHASE B: register IntegTest1 ===');
console.log('[B logout] ' + await evalJs(`fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',credentials:'same-origin'}).then(r=>r.status)`));
await send('Page.navigate', { url: 'http://localhost:8901/' });
await sleep(9000);
console.log('[B fill] ' + await evalJs(`(() => {
  document.getElementById('tabReg').click();
  document.getElementById('rgCap').value = 'IntegTest1';
  document.getElementById('rgEmail').value = 'integ1@test.local';
  document.getElementById('rgPass').value = 'integtest123';
  document.getElementById('rgPass2').value = 'integtest123';
  document.getElementById('rgBtn').click();
  return 'submitted';
})()`));
await sleep(3000);
console.log('[B state] ' + await evalJs(domState));
await shot('integ-register.png');

// ---------- Phase C: SET SAIL ----------
console.log('=== PHASE C: faction + SET SAIL ===');
console.log('[C click] ' + await evalJs(`(() => {
  document.querySelectorAll('.fcard')[0].click();
  const b = document.getElementById('start');
  const dis = b.disabled;
  b.click();
  return 'start disabled=' + dis;
})()`));
await sleep(10000);
console.log('[C state] ' + await evalJs(domState));
await shot('integ-game.png');

// ---------- Phase D: logout ----------
console.log('=== PHASE D: logout ===');
console.log('[D logout] ' + await evalJs(`fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',credentials:'same-origin'}).then(r=>r.status)`));
console.log('[D me-after] ' + await evalJs(`fetch('/api/me',{credentials:'same-origin'}).then(r=>r.status)`));

// ---------- Phase E: Discord 503 path ----------
console.log('=== PHASE E: discord button ===');
await send('Page.navigate', { url: 'http://localhost:8901/' });
await sleep(9000);
console.log('[E click] ' + await evalJs(`(() => { document.getElementById('discordBtn').click(); return 'clicked'; })()`));
await sleep(2000);
console.log('[E err] ' + await evalJs(`document.getElementById('authErr').textContent`));
console.log('[E state] ' + await evalJs(domState));
await shot('integ-discord.png');

// ---------- report ----------
console.log('\n=== NETWORK (/api + /ws) ===');
console.log(net.join('\n'));
console.log('\n=== WS FRAMES ===');
console.log(wsFrames.join('\n'));
console.log('\n=== CONSOLE / EXCEPTIONS (filtered) ===');
console.log(logs.filter((l) =>
  !l.includes('GL Driver Message') && !l.includes('favicon') &&
  !l.includes('Babylon.js v') && !l.includes('WebGPU')
).join('\n'));
console.log('\n=== ALL EXCEPTIONS ===');
console.log(logs.filter((l) => l.startsWith('[EXCEPTION]')).join('\n') || '(none)');
ws.close();
edge.kill();
process.exit(0);