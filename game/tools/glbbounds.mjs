import { readFileSync } from 'node:fs';

const path = process.argv[2];
const buf = readFileSync(path);
const jsonLen = buf.readUInt32LE(12);
const j = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

const IDENT = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
// glTF matrices are column-major: m[col*4+row]
function mul(a, b) {
  const r = new Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k*4+row] * b[c*4+k];
    r[c*4+row] = s;
  }
  return r;
}
function xform(m, p) {
  return [
    m[0]*p[0] + m[4]*p[1] + m[8]*p[2]  + m[12]*p[3],
    m[1]*p[0] + m[5]*p[1] + m[9]*p[2]  + m[13]*p[3],
    m[2]*p[0] + m[6]*p[1] + m[10]*p[2] + m[14]*p[3],
  ];
}
const nodeM = j.nodes.map(n => n.matrix ? n.matrix.map(Number) : IDENT);
const parentOf = new Map();
j.nodes.forEach((n, i) => (n.children || []).forEach(c => parentOf.set(c, i)));
function worldMatrix(idx) {
  const chain = [];
  let cur = idx;
  while (cur !== undefined) { chain.unshift(cur); cur = parentOf.get(cur); }
  let m = IDENT;
  for (const ci of chain) m = mul(nodeM[ci], m);
  return m;
}

const overall = { min: [1e9,1e9,1e9], max: [-1e9,-1e9,-1e9] };
j.meshes.forEach((mesh, mi) => {
  const pos = j.accessors[mesh.primitives[0].attributes.POSITION];
  const mn = pos.min, mx = pos.max;
  const wmin = [1e9,1e9,1e9], wmax = [-1e9,-1e9,-1e9];
  j.nodes.forEach((n, ni) => {
    if (n.mesh !== mi) return;
    const wm = worldMatrix(ni);
    for (let cx = 0; cx < 2; cx++) for (let cy = 0; cy < 2; cy++) for (let cz = 0; cz < 2; cz++) {
      const p = [cx ? mx[0] : mn[0], cy ? mx[1] : mn[1], cz ? mx[2] : mn[2], 1];
      const w = xform(wm, p);
      for (let d = 0; d < 3; d++) {
        if (w[d] < wmin[d]) wmin[d] = w[d];
        if (w[d] > wmax[d]) wmax[d] = w[d];
        if (w[d] < overall.min[d]) overall.min[d] = w[d];
        if (w[d] > overall.max[d]) overall.max[d] = w[d];
      }
    }
  });
  const nameNode = j.nodes.find(n => n.mesh === mi);
  const f = (v) => v.toFixed(2).padStart(7);
  console.log(`${(nameNode ? nameNode.name : '?').padEnd(14)} worldMin=(${wmin.map(f)})  worldMax=(${wmax.map(f)})`);
});
const f = (v) => v.toFixed(2).padStart(7);
console.log(`OVERALL        worldMin=(${overall.min.map(f)})  worldMax=(${overall.max.map(f)})`);