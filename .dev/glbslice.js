const fs = require('fs');
const buf = fs.readFileSync('game/client/assets/sloop.glb');
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;
const acc = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
const bv = json.bufferViews[acc.bufferView];
const stride = bv.byteStride || 12;
const off = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
const slices = {};
for (let i = 0; i < acc.count; i++) {
  const x = buf.readFloatLE(off + i * stride);
  const y = buf.readFloatLE(off + i * stride + 4);
  const z = buf.readFloatLE(off + i * stride + 8);
  const k = Math.round(z);
  if (!slices[k]) slices[k] = { xmin: 9, xmax: -9, ymin: 9, ymax: -9, n: 0 };
  const s = slices[k];
  if (x < s.xmin) s.xmin = x; if (x > s.xmax) s.xmax = x;
  if (y < s.ymin) s.ymin = y; if (y > s.ymax) s.ymax = y;
  s.n++;
}
Object.keys(slices).map(Number).sort((a,b)=>a-b).forEach(k => {
  const s = slices[k];
  console.log(`z=${String(k).padStart(3)} n=${String(s.n).padStart(3)} width=${(s.xmax-s.xmin).toFixed(2)} y=[${s.ymin.toFixed(1)},${s.ymax.toFixed(1)}]`);
});
