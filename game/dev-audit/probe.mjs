// AUDIT â€” raw-ws cheat/abuse probes against the LIVE server (localhost:8917).
// Own connections only; sleeps respect the 5-joins/min per-IP limiter. cwd=game.
import WebSocket from 'ws';
const URL = 'ws://localhost:8917/ws';
const HTTP = 'http://localhost:8917';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
function conn() {
  const ws = new WebSocket(URL);
  const msgs = [];
  ws.on('message', (raw) => { try { msgs.push(JSON.parse(raw.toString())); } catch (_) { msgs.push({ raw: String(raw) }); } });
  return new Promise((res, rej) => { ws.on('open', () => res({ ws, msgs })); ws.on('error', rej); setTimeout(() => rej(new Error('open timeout')), 8000); });
}
const initOf = (msgs) => msgs.find((m) => m.t === 'init');
const snapOf = (msgs) => msgs.filter((m) => m.t === 'snap');

// ---- B1: init mints a token; token-bucket rate limit ----
{
  const { ws, msgs } = await conn();
  ws.send(JSON.stringify({ t: 'join', name: 'AUDPRB1X', faction: 0, token: '' }));
  await sleep(700);
  const init = initOf(msgs);
  out.b1_init = init ? { name: init.name, faction: init.faction, hasTk: !!init.tk, tkLen: (init.tk || '').length, lv: init.lv, coins: undefined } : { error: 'no init' };
  // burst 120 input msgs as fast as possible
  for (let i = 0; i < 120; i++) ws.send(JSON.stringify({ t: 'input', th: 1, ru: 0 }));
  await sleep(1200);
  const warns = msgs.filter((m) => m.t === 'ev' && /slow/i.test(JSON.stringify(m)));
  out.b1_rateLimitWarn = warns.length ? warns[0] : null;
  out.b1_msgCountAfterBurst = msgs.length;
  ws.close();
}
// ---- HTTP: wrong-token login flood (no lockout check) ----
{
  const codes = [];
  for (let i = 0; i < 8; i++) {
    try {
      const r = await fetch(HTTP + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'wrong' + i }) });
      codes.push(r.status);
    } catch (e) { codes.push('ERR ' + e.message); }
  }
  out.http_wrongTokenLogin8x = codes; // all 403 => no lockout/rate-limit on login path
}
await sleep(62000);
// ---- B2: account-takeover guard ----
{
  const { ws, msgs } = await conn();
  ws.send(JSON.stringify({ t: 'join', name: 'AUDPRB1X', faction: 2, token: '' })); // wrong/missing token on existing name
  await sleep(900);
  out.b2_takeoverDenied = msgs.find((m) => m.t === 'denied') || { error: 'not denied?!', first: JSON.stringify(msgs[0]).slice(0, 120) };
  out.b2_wouldHaveGotEnemyFaction = msgs.some((m) => m.t === 'init'); // must be false
  ws.close();
  const c2 = await conn();
  c2.ws.send(JSON.stringify({ t: 'join', name: 'NEWNAME99X', faction: 'x', token: 'junk' })); // bad faction type on fresh name
  await sleep(700);
  const i2 = initOf(c2.msgs);
  out.b2_freshNameBadFaction = i2 ? { faction: i2.faction } : { error: 'no init' };
  c2.ws.close();
}
await sleep(62000);
// ---- B3: malformed / abuse messages must not hurt the server ----
{
  const { ws, msgs } = await conn();
  ws.send(JSON.stringify({ t: 'join', name: 'AUDPRB2X', faction: 0, token: '' }));
  await sleep(700);
  const before = msgs.length;
  const bad = [
    `{t:'fire',dx:'a',dz:0}`, // raw invalid JSON-ish text
    JSON.stringify({ t: 'fire', dx: 'a', dz: 0 }),
    JSON.stringify({ t: 'fire', dx: 1e9, dz: 1e9 }),
    JSON.stringify({ t: 'fire' }),
    JSON.stringify({ t: 'buy', g: 0, q: 1e12 }),
    JSON.stringify({ t: 'sell', g: 0, q: 5 }),
    JSON.stringify({ t: 'skill', s: 2 }),
    JSON.stringify({ t: 'skill', s: 9 }),
    JSON.stringify({ t: 'input', th: 'abc', ru: null }),
    'not json {{{',
    JSON.stringify({ t: 'join', name: {}, faction: [] }),
  ];
  for (const b of bad) { try { ws.send(b); } catch (e) {} await sleep(60); }
  await sleep(1500);
  const after = msgs.length;
  out.b3_survived = after > before; // snaps kept flowing
  out.b3_responses = msgs.slice(before).map((m) => (m.t === 'ev' && m.e) ? m.e : m.t).slice(0, 14);
  ws.close();
}
await sleep(62000);
// ---- B4: input clamp / speed cap ----
{
  const { ws, msgs } = await conn();
  ws.send(JSON.stringify({ t: 'join', name: 'AUDPRB3X', faction: 0, token: '' }));
  await sleep(1200);
  const iv = setInterval(() => ws.send(JSON.stringify({ t: 'input', th: 999, ru: 999 })), 100);
  await sleep(6000);
  clearInterval(iv);
  const snaps = snapOf(msgs).slice(-30);
  let maxSp = 0, maxDh = 0;
  for (const s of snaps) { maxSp = Math.max(maxSp, s.sp || 0); if (typeof s.h === 'number') maxDh = Math.max(maxDh, Math.abs(s.h)); }
  out.b4 = { maxSpInSnap: maxSp, capNote: 'maxSp = 16 + ws*0.25 (ws~6-24) => <= ~22; boost skill not unlocked', snapsSeen: snaps.length };
  ws.close();
}
// ---- liveness ----
try { const r = await fetch(HTTP + '/'); out.livenessGET = r.status; } catch (e) { out.livenessGET = 'ERR ' + e.message; }
console.log('--- RESULT ---'); console.log(JSON.stringify(out, null, 1));
process.exit(0);
