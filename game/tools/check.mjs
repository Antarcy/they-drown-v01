#!/usr/bin/env node
// They Drown — one-command check (plan step 3: safety net).  Node 22+ ESM.
//
//   node tools/check.mjs [--live ws://localhost:8921/ws]     (cwd = game/)
//
// Runs, in order:
//   1. syntax check — `node --check` on every .js under server/, client-babylon-c/js/,
//      shared/, tools/ (node_modules skipped).
//   2. tools/test-world.js — M7 world-math unit tests.
//   3. tools/test-rules.mjs — rule tests. The live-ws layer runs only when a server is
//      reachable (pass --live <wsUrl>, or set TD_WS_URL, or have one on localhost:8921);
//      otherwise it is reported as SKIP (not FAIL) so check works on a cold checkout.
// Prints a PASS/FAIL summary per section and exits nonzero on ANY failure.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(HERE, '..');
const argv = process.argv.slice(2);
const liveIdx = argv.indexOf('--live');
const LIVE_URL = liveIdx >= 0 ? argv[liveIdx + 1] : (process.env.TD_WS_URL || '');

const results = []; // { name, status: PASS|FAIL|SKIP, detail }
const record = (name, status, detail = '') => { results.push({ name, status, detail }); return status === 'PASS'; };

// ---------- 0. environment ----------
{
  const major = Number(process.versions.node.split('.')[0]);
  record('node >= 22', major >= 22 ? 'PASS' : 'FAIL', `node ${process.versions.node}`);
}

// ---------- 1. syntax check ----------
function walkJs(dir, out) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walkJs(p, out); }
    else if (e.isFile() && e.name.endsWith('.js')) out.push(p);
  }
}
{
  const roots = ['server', path.join('client-babylon-c', 'js'), 'shared', 'tools'];
  const files = [];
  for (const r of roots) { const abs = path.join(GAME, r); if (fs.existsSync(abs)) walkJs(abs, files); }
  files.sort();
  let bad = 0;
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--check', f], { cwd: GAME, encoding: 'utf8' });
    if (r.status !== 0) { bad++; console.error('  SYNTAX FAIL:', path.relative(GAME, f), '\n' + (r.stderr || '').trim()); }
  }
  record(`syntax check (${files.length} .js files)`, bad === 0 ? 'PASS' : 'FAIL', bad ? `${bad} file(s) failed node --check` : 'node --check clean');
}

// ---------- 2. world-math unit tests ----------
function runScript(name, scriptPath, extraArgs = []) {
  if (!fs.existsSync(scriptPath)) { record(name, 'FAIL', 'missing ' + path.relative(GAME, scriptPath)); return false; }
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [scriptPath, ...extraArgs], { cwd: GAME, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  const tail = (r.stdout || '').trim().split('\n').slice(-6).join('\n | ');
  const ms = Date.now() - t0;
  if (r.status === 0) { record(name, 'PASS', `${ms} ms — ${(r.stdout || '').trim().split('\n').filter(l => /PASS|passed/i.test(l)).slice(-1)[0] || 'ok'}`); return true; }
  record(name, 'FAIL', `exit ${r.status} after ${ms} ms\n${(r.stdout || '').trim()}\n${(r.stderr || '').trim()}`.slice(0, 4000));
  console.error(tail);
  return false;
}
runScript('tools/test-world.js', path.join(HERE, 'test-world.js'));

// ---------- 3. rule tests (pure + optional live ws) ----------
{
  const tr = path.join(HERE, 'test-rules.mjs');
  const args = LIVE_URL ? [LIVE_URL] : [];
  if (!fs.existsSync(tr)) { record('tools/test-rules.mjs', 'FAIL', 'missing ' + path.relative(GAME, tr)); }
  else if (LIVE_URL) { console.error('  (live ws layer: ' + LIVE_URL + ')'); runScript('tools/test-rules.mjs', tr, args); }
  else if (!process.env.TD_WS_URL) {
    // opportunistic: is something listening on localhost:8921?
    const up = await new Promise((res) => {
      const s = net.connect({ host: '127.0.0.1', port: 8921, timeoutMs: 1200 });
      s.once('connect', () => { s.destroy(); res(true); });
      s.once('timeout', () => { s.destroy(); res(false); });
      s.once('error', () => { s.destroy(); res(false); });
    });
    if (up) console.error('  (live ws layer: found a server on localhost:8921 — testing it)');
    else console.error('  (no ws server on localhost:8921 and no --live given — live rule tests SKIP)');
    if (!up) { record('tools/test-rules.mjs', 'SKIP', 'no live server reachable (start one: $env:PORT=\'8921\'; node server/server.js, or pass --live)'); }
    else runScript('tools/test-rules.mjs', tr, args);
  } else runScript('tools/test-rules.mjs', tr, args);
}

// ---------- summary ----------
console.log('\n================ they-drown check ================');
for (const r of results) console.log(`[${r.status}] ${r.name}${r.detail ? ' — ' + r.detail.split('\n')[0] : ''}`);
const fails = results.filter((r) => r.status === 'FAIL');
for (const f of fails) if (f.detail.includes('\n')) console.error('\n--- FAIL detail: ' + f.name + ' ---\n' + f.detail);
console.log(`===================================================`);
console.log(`${results.length - fails.length}/${results.length} sections passed${fails.length ? ' — ' + fails.length + ' FAILED' : ''}`);
process.exit(fails.length ? 1 : 0);