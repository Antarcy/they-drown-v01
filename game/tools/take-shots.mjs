// They Drown — reusable screenshot harness (plan step 3, A3). Node 22+ ESM.
//
//   node tools/take-shots.mjs <serverURL> <outDir>          (cwd = game/)
//   e.g. node tools/take-shots.mjs http://localhost:8921 ../docs/shots
//
// Boots its OWN headless Edge (unique CDP port + throwaway profile), joins the game
// with a fresh timestamped name, sails a few seconds, then captures fixed views:
//   10-world.png     HUD visible after join+sail
//   11-map.png       chart map open (#mapBtn)
//   12-markets.png   markets panel (#mapMktsBtn) — FAILS LOUDLY (exit 2) if empty
//   13-settings.png  settings panel (#gearBtn)
//   14-f3.png        F3 perf chip on (prints the chip text for verification)
// Exits nonzero on any capture/verification failure. Edge is always killed at the end.
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';

const [, , SERVER_URL, OUT_DIR] = process.argv;
if (!SERVER_URL || !OUT_DIR) { console.error('usage: node tools/take-shots.mjs <serverURL> <outDir>'); process.exit(64); }
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
if (!fs.existsSync(EDGE)) { console.error('Edge not found at ' + EDGE); process.exit(69); }
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = 'SHOT' + Date.now().toString(36).toUpperCase().slice(-8); // fresh unique name ≤16 chars
const PROFILE = path.join(os.tmpdir(), 'td-shots-' + process.pid + '-' + Date.now().toString(36));
const out = { name: NAME };

// ---------- find a free CDP port ----------
async function freePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); });
    srv.on('error', rej);
  });
}
const CDP_PORT = await freePort();
const CDP = 'http://127.0.0.1:' + CDP_PORT;

// ---------- boot Edge ----------
const edge = spawn(EDGE, [
  '--headless=new',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=' + PROFILE,
  '--no-first-run',
  '--window-size=1600,900',
  'about:blank',
], { detached: true, stdio: 'ignore' });
edge.unref();
console.log('edge pid ' + edge.pid + ', CDP port ' + CDP_PORT + ', profile ' + PROFILE);

function killEdge() {
  try { execFileSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch { /* best effort */ }
}
const globalTimer = setTimeout(() => { console.error('TIMEOUT (5 min) — aborting'); killEdge(); process.exit(1); }, 5 * 60 * 1000);

// ---------- wait for CDP, connect ----------
let target = null;
for (let i = 0; i < 40 && !target; i++) {
  try {
    const list = await (await fetch(CDP + '/json')).json();
    target = list.find((t) => t.type === 'page');
    if (!target) {
      const r2 = await fetch(CDP + '/json/new?about:blank', { method: 'PUT' });
      target = await r2.json();
    }
  } catch { /* not up yet */ }
  if (!target || !target.webSocketDebuggerUrl) { target = null; await sleep(500); }
}
if (!target) { console.error('CDP never came up on port ' + CDP_PORT); killEdge(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); setTimeout(() => j(new Error('ws timeout')), 10000); });
let msgId = 0; const pending = new Map(); const consoleErrs = [];
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') consoleErrs.push('[EXCEPTION] ' + ((m.params.exceptionDetails?.exception?.description) || m.params.exceptionDetails?.text || '').slice(0, 240));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrs.push('[console.error] ' + (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 240));
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++msgId; pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
  setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 60000);
});
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return { value: r.result?.result?.value };
}
async function shot(file) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const f = path.join(OUT_DIR, file);
  fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
  console.log('saved ' + path.resolve(f) + ' (' + fs.statSync(f).size + ' bytes)');
  out[file] = fs.statSync(f).size;
}
function die(step, why) { console.error('FAIL[' + step + ']: ' + why); killEdge(); clearTimeout(globalTimer); ws.close(); process.exit(1); }

await send('Page.enable');
await send('Runtime.enable');

// ---------- navigate + join ----------
await send('Page.navigate', { url: SERVER_URL });
let booted = null;
for (let i = 0; i < 100; i++) {
  booted = (await evalJs(`({canvas:!!document.querySelector('canvas'),cards:document.querySelectorAll('.fcard').length,input:!!document.getElementById('nameIn')})`)).value || booted;
  if (booted?.canvas && booted.cards >= 3 && booted.input) break;
  await sleep(250);
}
if (!booted?.input || !(booted.cards >= 3)) die('boot', 'join UI never appeared: ' + JSON.stringify(booted));

const join = (await evalJs(`(async () => {
  document.querySelectorAll('.fcard')[0].click();
  const ni = document.getElementById('nameIn');
  ni.value = ${JSON.stringify(NAME)};
  ni.dispatchEvent(new Event('input'));
  const start = document.getElementById('start');
  if (start.disabled) return { error: 'start still disabled' };
  start.click();
  for (let i = 0; i < 120; i++) {
    const hn = document.getElementById('hName').textContent;
    if (hn && hn !== '—') return { hName: hn };
    await new Promise(r => setTimeout(r, 250));
  }
  return { error: 'no init within 30s' };
})()`)).value;
if (join?.error) die('join', JSON.stringify(join));
console.log('joined as ' + join.hName);

// ---------- sail a few seconds ----------
await sleep(2500);
await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true })); 1`);
await sleep(4000);
await evalJs(`window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true })); 1`);
await sleep(1500);

// ---------- 10-world: HUD visible ----------
out.hud = (await evalJs(`(() => { const g=(id)=>document.getElementById(id); return {
  hName:g('hName').textContent.slice(0,40), sub:g('hSub').textContent.slice(0,80),
  badge:g('badge').textContent, zone:g('zone').textContent.slice(0,60), wind:g('wchip').textContent.replace(/\\s+/g,' ').trim(),
  cargo:g('cargoHold')?g('cargoHold').textContent:null }; })()`)).value;
if (!out.hud?.hName || !out.hud?.badge) die('10-world', 'HUD not populated: ' + JSON.stringify(out.hud));
await shot('10-world.png');

// ---------- 11-map ----------
await evalJs(`document.getElementById('mapBtn').click(); 1`);
await sleep(1400);
out.map = (await evalJs(`({open:document.getElementById('mapOv').classList.contains('on'),zoom:document.getElementById('mapZoom').textContent})`)).value;
if (!out.map?.open) die('11-map', 'map overlay did not open: ' + JSON.stringify(out.map));
await shot('11-map.png');

// ---------- 12-markets (MUST show cards — fail loudly if empty) ----------
await evalJs(`document.getElementById('mapMktsBtn').click(); 1`);
await sleep(900);
out.markets = (await evalJs(`(() => ({
  panelOn: !!document.getElementById('mapMkts') && document.getElementById('mapMkts').classList.contains('on'),
  cards: document.querySelectorAll('.mk-card').length,
  rows: document.querySelectorAll('.mk-row').length,
  first: (document.querySelector('.mk-card')||{}).textContent?.replace(/\\s+/g,' ').slice(0,140) || null,
  listText: (document.getElementById('mapMktsList')||{}).textContent?.replace(/\\s+/g,' ').slice(0,140) || null,
}))()`)).value;
console.log('markets: ' + JSON.stringify(out.markets));
if (!out.markets?.panelOn || !(out.markets?.cards >= 1) || !(out.markets?.rows >= 1)) {
  die('12-markets', 'markets panel is EMPTY (markets crash bug — AUDIT §9.1): ' + JSON.stringify(out.markets));
}
await shot('12-markets.png');
await evalJs(`document.getElementById('mapClose').click(); 1`); // close chart before settings shot
await sleep(400);

// ---------- 13-settings ----------
await evalJs(`document.getElementById('gearBtn').click(); 1`);
await sleep(600);
out.settings = (await evalJs(`({open:document.getElementById('setPanel').classList.contains('open')})`)).value;
if (!out.settings?.open) die('13-settings', 'settings panel did not open');
await shot('13-settings.png');
await evalJs(`document.getElementById('gearBtn').click(); 1`); // close again
await sleep(300);

// ---------- 14-f3: perf chip ----------
const chipWasOn = (await evalJs(`document.getElementById('perfChip').classList.contains('on')`)).value;
if (!chipWasOn) await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F3', bubbles: true })); 1`);
await sleep(900); // chip refreshes every 250 ms — allow a couple of updates
out.perfChip = (await evalJs(`document.getElementById('perfChip').textContent`)).value;
console.log('perfChip: ' + out.perfChip);
if (!out.perfChip || !/\d/.test(out.perfChip)) die('14-f3', 'perf chip empty after F3: ' + JSON.stringify(out.perfChip));
await shot('14-f3.png');

// ---------- done ----------
if (consoleErrs.length) { console.log('--- page errors/warnings seen during the run (non-fatal unless they broke a capture) ---'); for (const e of consoleErrs.slice(0, 12)) console.log(e); }
console.log('--- RESULT ---');
console.log(JSON.stringify(out, null, 1));
clearTimeout(globalTimer);
ws.close();
killEdge();
process.exit(0);