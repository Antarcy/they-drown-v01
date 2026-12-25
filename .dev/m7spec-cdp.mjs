// .dev/m7spec-cdp.mjs — M7SPEC visual validation: open the admin panel + the
// spectator page headlessly (Edge/CDP/SwiftShader), verify the live feed and
// target-following, and save screenshots to docs/shots/m7spec-*.png.
// Usage: node .dev/m7spec-cdp.mjs http://localhost:8914 m7spec-scratch-token
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://localhost:8914';
const ADMIN = process.argv[3] || 'm7spec-scratch-token';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9341;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1) admin session + target list over plain HTTP
const lj = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ADMIN }) })).json();
if (!lj.ok) { console.log('LOGIN FAILED', lj); process.exit(1); }
const sess = lj.token;
const tj = await (await fetch(BASE + '/api/spectate/targets', { headers: { 'x-admin': sess } })).json();
const bots = tj.targets || [];
console.log('targets:', bots.map((t) => `${t.name}#${t.id}`).join(', '));
if (bots.length < 2) { console.log('need >=2 bots online'); process.exit(1); }
const t1 = bots.find((t) => /Watcher1/.test(t.name)) || bots[0];
const t2 = bots.find((t) => /Watcher2/.test(t.name)) || bots[1];

// 2) headless Edge
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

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
let id = 0; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id; pending.set(mid, { res, rej });
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
    return;
  }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(`[console.${m.params.type}] ${(m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
  if (m.method === 'Runtime.exceptionThrown') logs.push(`[EXCEPTION] ${m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text}`);
  if (m.method === 'Log.entryAdded') { const e = m.params.entry; if (e.level === 'error') logs.push(`[log.error] ${e.text}`); }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');

const shot = async (file) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL('../docs/shots/' + file, import.meta.url), Buffer.from(s.data, 'base64'));
  console.log('saved docs/shots/' + file);
};
const evalJson = async (expr, awaitPromise = false) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
  return r.result?.value;
};

// 3) admin panel: log in through the UI, then screenshot the Spectate section
await send('Page.navigate', { url: BASE + '/admin/' });
await sleep(2000);
const loginRes = await evalJson(`(async () => {
  document.getElementById('tok').value = ${JSON.stringify(ADMIN)};
  document.getElementById('loginBtn').click();
  await new Promise((r) => setTimeout(r, 1500));
  return document.getElementById('panel').style.display;
})()`, true);
console.log('panel display after login:', loginRes);
await sleep(2500);
await evalJson(`document.querySelector('#spectab').scrollIntoView({ block: 'center' }); 'scrolled'`);
await sleep(800);
const adminState = await evalJson(`(() => {
  const rows = [...document.querySelectorAll('#spectab tbody tr')].map((tr) => tr.innerText.replace(/\\s+/g, ' ').trim());
  return JSON.stringify({ rowCount: rows.length, rows: rows.slice(0, 8) });
})()`);
console.log('spectab state:', adminState);
await shot('m7spec-admin.png');

// 4) spectator page following bot 1
await send('Page.navigate', { url: `${BASE}/admin/spectate.html?ticket=${encodeURIComponent(sess)}&target=${t1.id}` });
await sleep(7000);
const specState1 = await evalJson(`(() => {
  const st = document.getElementById('stxt')?.textContent;
  const info = document.getElementById('info')?.innerText || document.body.innerText.slice(0, 300);
  return JSON.stringify({ status: st, ents: (typeof ents !== 'undefined' ? ents.size : -1), target: (typeof target !== 'undefined' ? target : null), info: info.slice(0, 250) });
})()`);
console.log('spec state (following', t1.name + '):', specState1);
await shot('m7spec-follow-1.png');

// 5) cycle to the next target with the UI button, verify camera/target change
const before = await evalJson(`JSON.stringify({x:cam.x,z:cam.z,target})`);
await evalJson(`document.getElementById('next').click(); 'clicked'`);
await sleep(3000);
const after = await evalJson(`JSON.stringify({x:cam.x,z:cam.z,target})`);
console.log('cycle:', before, '->', after);
await shot('m7spec-follow-2.png');

console.log('--- page logs ---');
console.log(logs.slice(-40).join('\n') || '(none)');
ws.close(); edge.kill();
process.exit(0);