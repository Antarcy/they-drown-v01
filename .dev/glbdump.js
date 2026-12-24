const fs = require('fs');
function dumpGLB(file) {
  const buf = fs.readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  console.log('=== ' + file + ' ===');
  console.log('nodes:');
  json.nodes.forEach((n, i) => {
    const t = n.translation ? n.translation.map(v => +v.toFixed(2)) : null;
    const r = n.rotation ? n.rotation.map(v => +v.toFixed(2)) : null;
    const s = n.scale ? n.scale.map(v => +v.toFixed(2)) : null;
    console.log(` [${i}] ${n.name || '(unnamed)'} mesh=${n.mesh ?? '-'} child=${n.children ?? '-'} T=${JSON.stringify(t)} R=${JSON.stringify(r)} S=${JSON.stringify(s)}`);
  });
  console.log('meshes:', (json.meshes||[]).map(m=>m.name).join(', '));
  console.log('scenes:', JSON.stringify(json.scenes));
}
dumpGLB('game/client/assets/sloop.glb');
dumpGLB('game/client/assets/sloop_parts.glb');
