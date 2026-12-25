// Bisect: which page wedges the renderer? Fresh Edge per page, short timeouts.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = 'http://localhost:8123';
const PAGES = [
  ['D: FACTIONS probe', '/.dev/m7c-probe-fac.html'],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(label, path, port) {
  const PROFILE = join(tmpdir(), `m7c-bisect-${port}`);
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${PROFILE}`, '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' });
  const done = (msg) => {
    console.log(`[${label}] ${msg}`);
    try { edge.kill('SIGKILL'); } catch { /* gone */ }
    setTimeout(() => { try { rmSync(PROFILE, { recursive: true, force: true }); } catch { /* busy */ } }, 200);
  };
  let ws = null;
  try {
    let target = null;
    for (let i = 0; i < 30 && !target; i++) {
      await sleep(500);
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find((t) => t.type === 'page');
      } catch { /* not up yet */ }
    }
    if (!target) return done('EDGE DID NOT START');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    };
    const send = (method, params = {}) => new Promise((res) => {
      const myId = ++id; pend.set(myId, res);
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
    const race = (p, ms) => Promise.race([p, sleep(ms).then(() => null)]);

    await send('Runtime.enable');
    const nav = await race(send('Page.navigate', { url: BASE + path }), 8000);
    if (!nav) return done('NAVIGATE TIMED OUT');
    await sleep(6000);
    const ev = await race(send('Runtime.evaluate', {
      expression: 'document.title', returnByValue: true,
    }), 5000);
    if (!ev) return done('EVALUATE TIMED OUT (renderer wedged)');
    if (ev.result && ev.result.exceptionDetails) return done('PAGE JS THREW: ' + JSON.stringify(ev.result.exceptionDetails).slice(0, 400));
    done('title = ' + (ev.result && ev.result.result ? ev.result.result.value : '?'));
  } catch (e) {
    done('ERROR: ' + e.message);
  } finally {
    try { if (ws) ws.close(); } catch { /* gone */ }
  }
}

for (let i = 0; i < PAGES.length; i++) {
  await probe(PAGES[i][0], PAGES[i][1], 9450 + i);
}
process.exit(0);