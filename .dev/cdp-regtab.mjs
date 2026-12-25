// Throwaway: open the game, click the Register tab, screenshot the overlay.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9334;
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
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: 'http://localhost:8901/' });
await sleep(3000);
const r = await send('Runtime.evaluate', {
  expression: `(() => { const b = document.getElementById('tabReg'); if (!b) return 'no tabReg'; b.click();
    const f = document.getElementById('regForm');
    return 'clicked; regForm display=' + f.style.display + '; loginForm display=' + document.getElementById('loginForm').style.display; })()`,
  returnByValue: true,
});
console.log('[REGTAB] ' + r.result.value);
await sleep(500);
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(new URL('./cdp-shot.png', import.meta.url), Buffer.from(shot.data, 'base64'));
console.log('--- screenshot saved .dev/cdp-shot.png ---');
ws.close();
edge.kill();
process.exit(0);