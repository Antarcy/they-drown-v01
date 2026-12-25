// .dev/m7spec-test.mjs — M7SPEC validation: admin target list + /ws/spec observer protocol.
// Run against a scratch server, e.g.:
//   $env:PORT='8914'; $env:ADMIN_TOKEN='m7spec-scratch-token'; node game/server/server.js
//   node .dev/m7spec-test.mjs http://localhost:8914 m7spec-scratch-token
import WebSocket from '../game/node_modules/ws/index.js';

const BASE = process.argv[2] || 'http://localhost:8914';
const ADMIN = process.argv[3] || 'm7spec-scratch-token';
const results = [];
const ok = (name, cond, extra = '') => { results.push({ name, pass: !!cond, extra }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1) admin login → session token
const lr = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: ADMIN }) });
const lj = await lr.json();
ok('admin login', lj.ok && typeof lj.token === 'string');
const sess = lj.token;

// 2) targets endpoint gated by x-admin
const noAuth = await fetch(BASE + '/api/spectate/targets');
ok('targets: 401 without x-admin', noAuth.status === 401, `status=${noAuth.status}`);
const badAuth = await fetch(BASE + '/api/spectate/targets', { headers: { 'x-admin': 'wrong-token' } });
ok('targets: 401 with wrong x-admin', badAuth.status === 401, `status=${badAuth.status}`);
const good = await fetch(BASE + '/api/spectate/targets', { headers: { 'x-admin': sess } });
const gj = await good.json();
ok('targets: 200 with admin session', good.status === 200 && gj.ok === true);
const names = (gj.targets || []).map((t) => t.name);
ok('targets: lists all 3 bots', ['SpecWatcher1', 'SpecWatcher2', 'SpecWatcher3'].every((n) => names.includes(n)), names.join(','));
const t1 = (gj.targets || []).find((t) => t.name === 'SpecWatcher1');
ok('targets: fields present', t1 && ['id', 'faction', 'lv', 'hp', 'layer', 'loot'].every((k) => k in t1), JSON.stringify(t1));

// 3) WS /ws/spec — wrong ticket rejected
const badWs = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws?spec=1');
const badClose = await new Promise((resolve) => {
  badWs.on('close', (code) => resolve(code));
  badWs.on('error', () => resolve(-1));
  badWs.on('open', () => badWs.send(JSON.stringify({ t: 'join', ticket: 'not-a-real-token' })));
  setTimeout(() => resolve('timeout'), 6000);
});
ok('ws/spec: bad ticket → close 4001', badClose === 4001, `code=${badClose}`);

// 4) WS /ws/spec — admin token accepted, feed flows, target switch works
const specWs = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws?spec=1');
let initOk = false, feed = [], targetAck = null;
specWs.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.t === 'init' && m.ok) initOk = true;
  else if (m.t === 'specok') targetAck = m.target;
  else if (m.t === 'sspec') feed.push(m);
});
await new Promise((resolve, reject) => { specWs.on('open', resolve); specWs.on('error', reject); setTimeout(() => reject(new Error('open timeout')), 6000); });
specWs.send(JSON.stringify({ t: 'join', ticket: sess }));
await sleep(600);
ok('ws/spec: init accepted with admin ticket', initOk);
const botId = t1 ? t1.id : null;
specWs.send(JSON.stringify({ t: 'spec', target: botId }));
await sleep(5000);
ok('ws/spec: specok echoes target', String(targetAck) === String(botId), `ack=${targetAck} want=${botId}`);
ok('ws/spec: sspec feed arriving (~15Hz)', feed.length >= 40, `${feed.length} msgs in 5s`);
const last = feed[feed.length - 1] || {};
const ents = last.ents || [];
const entNames = ents.filter((e) => e.ty === 0).map((e) => e.n);
ok('ws/spec: all 3 bots in unculled feed', ['SpecWatcher1', 'SpecWatcher2', 'SpecWatcher3'].every((n) => entNames.includes(n)), entNames.join(','));
const pe = ents.find((e) => e.n === 'SpecWatcher1') || {};
ok('ws/spec: player ents carry overlay fields', ['lo', 'co', 'ly', 'hp', 'lv', 'f'].every((k) => k in pe), JSON.stringify(pe));
ok('ws/spec: target echoed in feed', String(last.target) === String(botId));
// bots move → at least one player entity's position changes across the window
const traj = new Map(); // name -> [firstPos, lastPos]
for (const m of feed) {
  for (const e of (m.ents || [])) {
    if (e.ty !== 0) continue;
    let tr = traj.get(e.n);
    if (!tr) { tr = [null, null]; traj.set(e.n, tr); }
    if (!tr[0]) tr[0] = { x: e.x, z: e.z };
    tr[1] = { x: e.x, z: e.z };
  }
}
let movedName = null, movedDist = 0;
for (const [n, tr] of traj) {
  if (!tr[0] || !tr[1]) continue;
  const d = Math.abs(tr[0].x - tr[1].x) + Math.abs(tr[0].z - tr[1].z);
  if (d > movedDist) { movedDist = d; movedName = n; }
}
ok('ws/spec: positions update over time (live feed)', movedDist > 0.5, `${movedName} moved ${movedDist.toFixed(1)}m`);

// 5) observer never becomes a player
const after = await (await fetch(BASE + '/api/spectate/targets', { headers: { 'x-admin': sess } })).json();
ok('ws/spec: observer NOT in player list', (after.targets || []).length === (gj.targets || []).length, `before=${gj.targets.length} after=${after.targets.length}`);

// 6) switch target freely to bot 2
specWs.send(JSON.stringify({ t: 'spec', target: (gj.targets || []).find((t) => t.name === 'SpecWatcher2')?.id }));
await sleep(400);
const t2ack = targetAck;
ok('ws/spec: free target switching', String(t2ack) === String((gj.targets || []).find((t) => t.name === 'SpecWatcher2')?.id), `ack=${t2ack}`);

specWs.close();
const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);