// AUDIT driver — headless Edge via CDP. Screenshots every screen + perf measurements.
// Run with cwd=game so `import 'ws'` resolves. Read-only w.r.t. game code.
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';

const CDP = 'http://127.0.0.1:9333';
const URL = process.env.TD_URL || 'http://localhost:8917/';
const SHOTS = process.env.TD_SHOTS || '../docs/shots';
const NAME = process.env.TD_NAME || 'AUDITOR42';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {}; // measurement dump

async function getPageTarget() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${CDP}/json`);
      const list = await res.json();
      let page = list.find((t) => t.type === 'page');
      if (!page) {
        // headless new may need PUT to create a target
        const r2 = await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' });
        page = await r2.json();
      }
      if (page && page.webSocketDebuggerUrl) return page;
    } catch (_) {}
    await sleep(1000);
  }
  throw new Error('no page target');
}

const target = await getPageTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); setTimeout(() => j(new Error('ws timeout')), 10000); });

let msgId = 0;
const pending = new Map();
const logs = [];
let wireBytes = 0; const wireTop = {};
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(`[console.${m.params.type}] ${(m.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ')}`.slice(0, 300));
  if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; logs.push(`[EXCEPTION] ${(d.exception?.description || d.text || '').slice(0, 300)}`); }
  if (m.method === 'Network.loadingFinished' && m.params.encodedDataLength != null) {
    wireBytes += m.params.encodedDataLength;
  }
  if (m.method === 'Network.responseReceived') {
    // remember url by requestId
    pendingUrls.set(m.params.requestId, m.params.response.url);
  }
});
const pendingUrls = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId; pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 60000);
  });
}
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return { value: r.result?.result?.value };
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const f = path.join(SHOTS, name);
  fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
  console.log('saved ' + f + ' (' + fs.statSync(f).size + ' bytes)');
  out['shot_' + name] = fs.statSync(f).size;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Page.navigate', { url: 'about:blank' });
await sleep(300);
// fresh storage so the join shot is a first-run join
await evalJs(`(()=>{try{localStorage.clear()}catch(_){};return 1})()`);

const t0 = Date.now();
await send('Page.navigate', { url: URL });
// poll for DOM readiness (canvas + faction cards + name input)
let boot = { canvas: false, cards: 0, input: false };
for (let i = 0; i < 80; i++) {
  boot = (await evalJs(`({canvas:!!document.querySelector('canvas'),cards:document.querySelectorAll('.fcard').length,input:!!document.getElementById('nameIn')})`)).value || boot;
  if (boot.canvas && boot.cards >= 3 && boot.input) break;
  await sleep(250);
}
out.bootMs_toInteractive = Date.now() - t0;
out.bootPollResult = boot;
out.title = (await evalJs(`document.title`)).value;

await sleep(1500); // let scene first-paint
await shot('01-join.png');

// --- join ---
out.join = await evalJs(`(async () => {
  const tJoin = performance.now();
  document.querySelectorAll('.fcard')[0].click();
  const ni = document.getElementById('nameIn');
  ni.value = ${JSON.stringify(NAME)};
  ni.dispatchEvent(new Event('input'));
  const start = document.getElementById('start');
  if (start.disabled) return { error: 'start still disabled' };
  start.click();
  // wait for init ack: hName filled by server
  for (let i = 0; i < 120; i++) {
    const hn = document.getElementById('hName').textContent;
    if (hn && hn !== '—') return { msToInit: Math.round(performance.now() - tJoin), hName: hn };
    await new Promise(r => setTimeout(r, 250));
  }
  return { error: 'no init within 30s', hName: document.getElementById('hName').textContent };
})()`);
await sleep(6000); // let world stream in (models, islands, snaps)
await shot('02-world.png');

// HUD + feature state right after sailing
out.hud = (await evalJs(`(() => {
  const g = id => document.getElementById(id);
  const vis = el => el ? getComputedStyle(el).display !== 'none' && el.textContent.trim() !== '' : false;
  return {
    title: document.title,
    hName: g('hName').textContent, hSub: g('hSub').textContent,
    badge: g('badge').textContent + '/' + g('badge').className,
    zone: g('zone').textContent.slice(0, 120),
    wchip: g('wchip').textContent.replace(/\\s+/g, ' ').trim(),
    hpWidth: g('hp').style.width,
    questDisplay: getComputedStyle(g('quest')).display, questText: g('quest').textContent.replace(/\\s+/g, ' ').slice(0, 140),
    skillbarSlots: document.querySelectorAll('#skillbar .skill').length,
    cargoHold: g('cargoHold') ? g('cargoHold').textContent : null,
    cargoCoins: g('cargoCoins') ? g('cargoCoins').textContent : null,
    adminLinkVisible: g('admin') ? getComputedStyle(g('admin')).display : null,
    bl: g('bl').textContent,
    perfChipOn: g('perfChip').classList.contains('on'),
    canvasSize: (() => { const c = document.querySelector('canvas'); return c.width + 'x' + c.height; })(),
  };
})()`)).value;

// engine + perf measurements (headless => software rendering caveat)
out.engine = (await evalJs(`(() => {
  const E = BABYLON.Engine;
  const eng = E.LastCreatedEngine;
  if (!eng) return { error: 'no LastCreatedEngine' };
  const scene = eng.scenes[0];
  const r = {
    babylonVersion: E.Version,
    webGLVersion: eng.webGLVersion,
    engineDescription: (() => { try { return eng.getDescription(); } catch (_) { return null; } })(),
    fps_now: Math.round(eng.getFps() * 10) / 10,
    meshes_total: scene.meshes.length,
    meshes_active: scene.getActiveMeshes().length,
    sceneTotalVertices: scene.getTotalVertices(),
    materials: scene.materials.length,
    wsCompute: !!eng.getCaps().supportComputeShaders,
    heapUsedMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 : null,
    heapLimitMB: performance.memory ? Math.round(performance.memory.jsHeapSizeLimit / 1048576) : null,
    hasEngineInstrumentation: typeof BABYLON.EngineInstrumentation === 'function',
    hasSceneInstrumentation: typeof BABYLON.SceneInstrumentation === 'function',
  };
  try {
    const inst = new BABYLON.EngineInstrumentation(eng);
    r.engineInstrumentationKeys = Object.keys(inst);
    globalThis.__tdInst = inst;
  } catch (e) { r.instErr = String(e); }
  return r;
})()`)).value;
// sample fps/instrumentation over a few seconds
await sleep(2000);
await evalJs(`(() => { const i = globalThis.__tdInst; if (i && i.drawCalls) { i.drawCalls.counter.current; } return 1; })()`);
await sleep(3000);
out.perfSample = (await evalJs(`(() => {
  const E = BABYLON.Engine, eng = E.LastCreatedEngine, scene = eng.scenes[0];
  const fpsSamples = [];
  return new Promise(res => {
    let n = 0;
    const iv = setInterval(() => { fpsSamples.push(Math.round(eng.getFps() * 10) / 10); if (++n >= 6) { clearInterval(iv); finish(); } }, 500);
    function finish() {
      const r = { fpsSamples };
      const i = globalThis.__tdInst;
      try {
        if (i && i.drawCalls) r.drawCalls = { average: i.drawCalls.counter.average, lastSec: i.drawCalls.counter.lastSecAverage, current: i.drawCalls.counter.current };
      } catch (e) { r.dcErr = String(e); }
      try {
        if (i && i.frameTime) r.frameTimeMs = { average: i.frameTime.counter.average, lastSec: i.frameTime.counter.lastSecAverage };
      } catch (e) {}
      r.heapUsedMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 : null;
      res(r);
    }
  });
})()`)).value;

// F3 perf chip + shot
await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F3', bubbles: true })); 1`);
await sleep(800);
out.perfChipText = (await evalJs(`document.getElementById('perfChip').textContent`)).value;
await shot('03-world-perfchip.png');

// settings panel
await evalJs(`document.getElementById('gearBtn').click(); 1`);
await sleep(500);
await shot('04-settings.png');
out.settings = (await evalJs(`(() => ({
  open: document.getElementById('setPanel').classList.contains('open'),
  glare: document.getElementById('glareIn').value + ' -> ' + document.getElementById('glareVal').textContent,
  shake: document.getElementById('shakeIn').checked,
  volume: document.getElementById('volIn').value + ' -> ' + document.getElementById('volVal').textContent,
}))()`)).value;
await evalJs(`document.getElementById('gearBtn').click(); 1`);

// map (M)
await evalJs(`document.getElementById('mapBtn').click(); 1`);
await sleep(1200);
await shot('05-map.png');
out.map = (await evalJs(`(() => ({
  open: document.getElementById('mapOv').classList.contains('on'),
  zoom: document.getElementById('mapZoom').textContent,
  fogStoredBytes: (() => { try { return (localStorage.getItem('td_fog_v4') || '').length; } catch (_) { return null; } })(),
  canvasSize: document.getElementById('mapCv').width + 'x' + document.getElementById('mapCv').height,
}))()`)).value;
// markets panel
await evalJs(`document.getElementById('mapMktsBtn').click(); 1`);
await sleep(800);
await shot('06-markets.png');
out.markets = (await evalJs(`(() => ({
  open: document.getElementById('mapMkts').classList.contains('on'),
  cards: document.querySelectorAll('.mk-card').length,
  first: (document.querySelector('.mk-card') || {}).textContent?.replace(/\\s+/g, ' ').slice(0, 160) || null,
}))()`)).value;
await evalJs(`document.getElementById('mapClose').click(); 1`);
await sleep(400);

// trade panel presence (spawn is inside the home island's dock radius)
out.trade = (await evalJs(`(() => {
  const els = [...document.querySelectorAll('body > div')].map(d => d.id || d.className).filter(Boolean);
  const dock = [...document.querySelectorAll('*')].find(e => /dock/i.test(e.className || '') || /DOCK|MARKET|BUY/i.test(e.id || ''));
  return { bodyChildren: els.slice(0, 40), dockEl: dock ? (dock.id || dock.className) : null };
})()`)).value;

// admin page
await send('Page.navigate', { url: URL.replace(/\/$/, '') + '/admin/' });
await sleep(2500);
await shot('07-admin.png');
out.admin = (await evalJs(`({ title: document.title, loginRow: !!document.getElementById('loginRow'), panel: document.getElementById('panel').style.display })`)).value;
// wrong-token response on the admin page path
out.adminWrongToken = (await evalJs(`(async () => { const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'DROWN-ADMIN-2026' }) }); return { status: r.status, body: await r.text() }; })()`)).value;

// spectate page
await send('Page.navigate', { url: URL.replace(/\/$/, '') + '/admin/spectate.html' });
await sleep(3000);
await shot('08-spectate.png');
out.spectate = (await evalJs(`({ title: document.title, canvas: !!document.querySelector('canvas'), bodyText: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 200) })`)).value;

out.wireBytesTotal = wireBytes;
console.log('--- LOGS ---');
for (const l of logs.slice(0, 40)) console.log(l);
console.log('--- RESULT ---');
console.log(JSON.stringify(out, null, 1));
ws.close();
process.exit(0);