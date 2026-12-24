// Quick protocol smoke test: join, verify snap fields, exercise skills.
import WebSocket from 'ws';
const ws = new WebSocket('ws://localhost:8901/ws');
let snaps = 0, inits = 0;
const t = setTimeout(() => { console.log('TIMEOUT'); process.exit(1); }, 12000);
ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'join', name: 'SmokeBot', faction: 0 }));
});
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.t === 'init') {
    inits++;
    console.log('INIT ok. q=', JSON.stringify(m.q), 'lv=', m.lv);
    // exercise skills (2/3/4 locked at start; 1 is auto). Send anyway to check graceful reject.
    ws.send(JSON.stringify({ t: 'skill', s: 2 }));
    ws.send(JSON.stringify({ t: 'skill', s: 3 }));
    ws.send(JSON.stringify({ t: 'skill', s: 4 }));
    ws.send(JSON.stringify({ t: 'auto', on: true }));
  }
  if (m.t === 'snap') {
    snaps++;
    if (snaps === 3) {
      const s = m.s[0];
      console.log('SNAP ok. ly=', m.ly, 'au=', m.au, 'q=', JSON.stringify(m.q), 'sk=', JSON.stringify(m.sk));
      if (s) console.log('  ent sample keys:', Object.keys(s).join(','), '| ty=', s.ty, 'hm=', s.hm, 'm=', s.m);
      else console.log('  (no entities in range yet)');
      console.log('PASS');
      clearTimeout(t);
      process.exit(0);
    }
  }
  if (m.t === 'ev') {
    // surface any error-ish events
    if (m.e && (m.e.k === 'msg')) console.log('EV msg:', m.e.m);
  }
});
ws.on('error', (e) => { console.log('WS ERROR', e.message); process.exit(1); });