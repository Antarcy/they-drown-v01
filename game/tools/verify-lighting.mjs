// verify-lighting.mjs — headless Edge (background) check of viewer-lighting.html:
// console errors, pipeline state, screenshot. Usage: node tools/verify-lighting.mjs
// (run from game/ so `ws` resolves). Never committed per repo policy? -> tools/ is fine.
import WebSocket from 'ws';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const CDP_PORT = 9333;
const URL = process.argv[2] || 'http://localhost:8901/babylon-c/viewer-lighting.html';
const OUT = process.argv[3] || path.resolve('..', 'docs', 'shots', '24-lighting-harness.png');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// locate Edge
const edgeCandidates = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const edge = edgeCandidates.find((p) => fs.existsSync(p));
if (!edge) { console.error('EDGE_NOT_FOUND'); process.exit(2); }

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'td-edge-lighting-'));
const proc = spawn(edge, [
  '--headless=new',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${userData}`,
  '--no-first-run', '--no-default-browser-check',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--disable-breakpad', '--window-size=1280,800',
  'about:blank',
], { detached: true, stdio: 'ignore' });
proc.unref();

async function getPageTarget() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch (_) {}
    await sleep(500);
  }
  throw new Error('no CDP page target');
}

let ws;
try {
  const target = await getPageTarget();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); setTimeout(() => j(new Error('ws timeout')), 8000); });

  let msgId = 0;
  const pending = new Map();
  const logs = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push(`[console.${m.params.type}] ${(m.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      logs.push(`[EXCEPTION] ${d.exception?.description || d.text}`);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++msgId; pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 20000);
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
    return { value: r.result?.result?.value };
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: URL });

  // wait for the harness to report ready (up to 30 s)
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await evalJs('window.__lightingReady === true');
    if (r.value === true) { ready = true; break; }
  }
  console.log('READY:', ready);

  const diag = await evalJs('window.__lighting ? JSON.stringify(window.__lighting.diagnostics()) : "no-system"');
  console.log('DIAG:', diag.value || diag.error);

  const backend = await evalJs('({ webgl: !!document.createElement("canvas").getContext("webgl2"), babylon: BABYLON.Engine.Version })');
  console.log('ENV:', JSON.stringify(backend.value || backend.error));

  // let a few more frames render (flash pulse + grade blend), then shoot
  await sleep(3500);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
  console.log('SCREENSHOT:', OUT);

  console.log('--- console/exception logs ---');
  if (!logs.length) console.log('(none)');
  for (const l of logs) console.log(l);
  const errs = logs.filter((l) => l.startsWith('[EXCEPTION]') || l.includes('[console.error]'));
  console.log('ERROR_COUNT:', errs.length);
} catch (e) {
  console.error('VERIFY_FAILED:', e.message);
  process.exitCode = 1;
} finally {
  try { ws && ws.close(); } catch (_) {}
  try { proc.kill(); } catch (_) {}
  process.exit(process.exitCode || 0);
}