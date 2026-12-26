import WebSocket from 'ws';
const list = await (await fetch('http://127.0.0.1:9333/json')).json();
const t = list.find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
let id = 0; const pend = new Map();
ws.on('message', raw => { const m = JSON.parse(raw.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => rej(new Error('to')), 15000); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
console.log(JSON.stringify(await ev(`(() => {
  const eng = BABYLON.Engine.LastCreatedEngine;
  const dc = eng._drawCalls;
  const r = { keys: Object.keys(dc || {}) };
  for (const k of Object.keys(dc || {}).slice(0, 12)) {
    const v = dc[k];
    r[k] = (v && typeof v === 'object') ? { average: v.average, lastSecAverage: v.lastSecAverage, current: v.current, calls: v.lastSecCurrent ?? v.currentLastSec } : v;
  }
  return r;
})()`), null, 1));
ws.close(); process.exit(0);
