const fs = require('fs');
function bbox(file) {
  const buf = fs.readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  console.log('=== ' + file + ' ===');
  json.meshes.forEach((m, mi) => {
    let mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
    m.primitives.forEach(pr => {
      const acc = json.accessors[pr.attributes.POSITION];
      const bv = json.bufferViews[acc.bufferView];
      const stride = bv.byteStride || 12;
      const off = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
      for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < 3; c++) {
          const v = buf.readFloatLE(off + i * stride + c * 4);
          if (v < mn[c]) mn[c] = v; if (v > mx[c]) mx[c] = v;
        }
      }
    });
    console.log(` mesh[${mi}] ${m.name}: min=[${mn.map(v=>v.toFixed(2))}] max=[${mx.map(v=>v.toFixed(2))}]`);
  });
}
bbox('game/client/assets/sloop.glb');
bbox('game/client/assets/sloop_parts.glb');
