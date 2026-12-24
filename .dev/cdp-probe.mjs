// Throwaway diagnostic: launch headless Edge with CDP, open the game, collect
// console errors / uncaught exceptions, and capture a real screenshot.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const TARGET = process.argv[2] || 'http://localhost:8901/?devui';
const WAIT = Number(process.argv[3] || 12000);

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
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
if (process.argv[5] === 'join') {
  await sleep(2500);
  try {
    const r = await send('Runtime.evaluate', {
      expression: `(() => {
        const i = document.querySelector('input[placeholder*="Sailor"]') || document.querySelector('input');
        if (i) { i.value = 'Probe'; i.dispatchEvent(new Event('input', { bubbles: true })); }
        const c = document.querySelector('.fcard');
        if (c) c.click();
        const b = [...document.querySelectorAll('button')].find((x) => /SET SAIL/i.test(x.textContent));
        if (b) { const d = b.disabled; b.click(); return 'clicked disabled=' + d; }
        return 'no button';
      })()`,
      returnByValue: true,
    });
    logs.push('[JOIN] ' + r.result.value);
  } catch (e) { logs.push('[JOIN-ERR] ' + e.message); }
}
await sleep(WAIT);

// probe some live state if exposed
try {
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify((() => {
      const out = [];
      for (const e of BABYLON.EngineStore.Instances) {
        for (const s of e.scenes) {
          const tn = s.transformNodes.map((t) => t.name + '(' + t.getChildren().length + ')' + (t.isEnabled() ? '' : '[off]') + '@' + t.getAbsolutePosition().asArray().map((v) => Math.round(v)).join(','));
          const ms = s.meshes.filter((m) => /Mesh|__root|ship|sloop|wake/i.test(m.name))
            .map((m) => m.name + (m.isEnabled() ? '' : '[off]') + ' parent=' + (m.parent ? m.parent.name : 'null') + ' geo=' + (m.geometry ? m.geometry.id : 'NONE') + ' vis=' + m.visibility + '@' + m.getAbsolutePosition().asArray().map((v) => Math.round(v)).join(','));
          out.push({ fps: Math.round(e.getFps()), tn, ms });
        }
      }
      return out;
    })())`,
    returnByValue: true,
  });
  logs.push('[STATE] ' + r.result.value);
} catch (e) { logs.push('[STATE-ERR] ' + e.message); }

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(new URL('./cdp-shot.png', import.meta.url), Buffer.from(shot.data, 'base64'));
if (process.argv[4] === 'clip') {
  const z = await send('Page.captureScreenshot', { format: 'png', clip: { x: 428, y: 180, width: 420, height: 320, scale: 2 } });
  writeFileSync(new URL('./cdp-zoom.png', import.meta.url), Buffer.from(z.data, 'base64'));
  console.log('--- zoom saved .dev/cdp-zoom.png ---');
}

console.log(logs.slice(-60).join('\n'));
console.log('--- screenshot saved .dev/cdp-shot.png ---');
ws.close();
edge.kill();
process.exit(0);