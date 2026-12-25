// M7C verification driver (WS-M7C). Headless Edge + CDP, same pattern as
// .dev/cdp-probe.mjs. Two phases:
//   1. .dev/m7c-map-harness.html          → check suite; reads #verify + title
//   2. .dev/m7c-map-harness.html?debugmap → top-down labeled chart; screenshots
//      to docs/shots/m7c-debugmap.png (directive §8 comparison evidence)
// Run:  node .dev/m7c-debugmap-shot.mjs   (needs .dev/serve-harness.mjs on :8123)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9433;
const BASE = 'http://localhost:8123/.dev/m7c-map-harness.html';
// optional argv[2]: shots filename (add-only rule — never overwrite an old shot)
const SHOT = new URL(process.argv[2] ? '../docs/shots/' + process.argv[2] : '../docs/shots/m7c-debugmap.png', import.meta.url);

import { tmpdir } from 'node:os';
import { rmSync } from 'node:fs';
const PROFILE = join(tmpdir(), `m7c-edge-${process.pid}`);
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  `--user-data-dir=${PROFILE}`,
  '--window-size=1600,1200', 'about:blank',
], { stdio: 'ignore' });

// watchdog: never let a stuck CDP call hang the run forever
const watchdog = setTimeout(() => {
  console.log('WATCHDOG: 75s elapsed — forcing exit');
  try { edge.kill('SIGKILL'); } catch { /* gone */ }
  process.exit(2);
}, 75000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(500);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    const pg = (await r.json()).find((t) => t.type === 'page');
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
    if (e.level === 'error') logs.push(`[log.error] ${e.text} ${e.url || ''}`);
  }
  if (m.method === 'Page.loadEventFired') logs.push('[PAGE] loadEventFired');
  if (m.method === 'Page.frameNavigated' && m.params.frame.parentId === undefined) logs.push('[PAGE] nav → ' + (m.params.frame.url || ''));
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
console.log('CDP connected');
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

let hardFail = false;
const finish = (code) => {
  clearTimeout(watchdog);
  try { ws.close(); } catch { /* gone */ }
  try { edge.kill('SIGKILL'); } catch { /* gone */ }
  setTimeout(() => { try { rmSync(PROFILE, { recursive: true, force: true }); } catch { /* busy */ } process.exit(code); }, 300);
};

const withTimeout = (p, ms, tag) => Promise.race([p, sleep(ms).then(() => { throw new Error(tag + ` timeout (${ms}ms)`); })]);

// ---- phase 1: check suite ----
console.log('phase 1: harness checks');
await withTimeout(send('Page.navigate', { url: BASE }), 10000, 'navigate');
await sleep(6000); // module loads + 800-point cross-check + probes (all synchronous in-page)
try { // debug snapshot of the check page (what do we actually see?)
  const s1 = await withTimeout(send('Page.captureScreenshot', { format: 'png' }), 10000, 'phase1-shot');
  writeFileSync(new URL('./m7c-debug-phase1.png', import.meta.url), Buffer.from(s1.data, 'base64'));
} catch (e) { console.log('PHASE1-SHOT ERROR:', e.message); }
try {
  const r = await withTimeout(send('Runtime.evaluate', {
    expression: `JSON.stringify({ title: document.title, verify: document.getElementById('verify').textContent })`,
    returnByValue: true,
  }), 10000, 'phase1-evaluate');
  const { title, verify } = JSON.parse(r.result.value);
  console.log('=== HARNESS CHECKS ===');
  console.log(verify);
  console.log('TITLE:', title);
  if (/FAIL/.test(title)) hardFail = true;
} catch (e) {
  console.log('CHECK-PHASE ERROR:', e.message);
  hardFail = true;
}

// ---- phase 2: ?debugmap top-down screenshot ----
console.log('phase 2: debugmap screenshot');
await withTimeout(send('Page.navigate', { url: BASE + '?debugmap' }), 10000, 'navigate2');
await sleep(3500);
mkdirSync(new URL('../docs/shots', import.meta.url), { recursive: true });
try { // screenshot FIRST — evidence even if the page JS is wedged
  const shot = await withTimeout(send('Page.captureScreenshot', { format: 'png' }), 10000, 'screenshot');
  writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));
  console.log('--- screenshot saved docs/shots/m7c-debugmap.png ---');
} catch (e) {
  console.log('SHOT ERROR:', e.message);
  hardFail = true;
}
try {
  const r = await withTimeout(send('Runtime.evaluate', {
    expression: `JSON.stringify({ boot: !!document.getElementById('tdDebugMap'), title: document.title })`,
    returnByValue: true,
  }), 8000, 'phase2-evaluate');
  console.log('DEBUG BOOT:', r.result.value);
} catch (e) {
  console.log('BOOT-CHECK ERROR:', e.message);
}

// favicon.ico 404 is the browser's automatic request, not a page fault
const errs = logs.filter((l) => /EXCEPTION|log\.error|console\.error/.test(l) && !/favicon\.ico/.test(l));
if (logs.length) console.log('--- console ---\n' + logs.slice(-40).join('\n'));
if (errs.length) { console.log('--- CONSOLE ERRORS ---\n' + errs.join('\n')); hardFail = true; }

console.log(hardFail ? 'RESULT: FAIL' : 'RESULT: PASS');
finish(hardFail ? 1 : 0);