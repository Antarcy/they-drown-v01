// ============================================================
// M5 baker check — validates the island baker's output:
//  - every island-<idx>.glb parses as glTF 2.0 (magic/version/length,
//    chunk lengths, JSON, 3 nodes LOD0/1/2, sane accessor bounds,
//    index counts match lodTris, COLOR_0 present)
//  - game/shared/islands-baked.json has 12 islands with closed-ish
//    32-point outlines within r*1.05 and descending lodTris
// Prints PASS/FAIL per island; exits non-zero on any failure.
// Run: node .dev/m5-baker-check.mjs
// ============================================================
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GLB_DIR = path.join(ROOT, 'game', 'client-babylon-c', 'assets', 'models', 'islands');
const JSON_PATH = path.join(ROOT, 'game', 'shared', 'islands-baked.json');

const errors = [];
const fail = (msg) => errors.push(msg);

// ---------- GLB parser ----------
function parseGLB(buf, label) {
  if (buf.length < 12) throw new Error(`${label}: file too small`);
  if (buf.readUInt32LE(0) !== 0x46546C67) throw new Error(`${label}: bad magic`);
  const version = buf.readUInt32LE(4);
  if (version !== 2) throw new Error(`${label}: version ${version} != 2`);
  const total = buf.readUInt32LE(8);
  if (total !== buf.length) throw new Error(`${label}: header length ${total} != file ${buf.length}`);

  let off = 12;
  let json = null, bin = null;
  while (off < total) {
    if (off + 8 > total) throw new Error(`${label}: truncated chunk header`);
    const clen = buf.readUInt32LE(off);
    const ctype = buf.readUInt32LE(off + 4);
    if (off + 8 + clen > total) throw new Error(`${label}: chunk overruns file`);
    if (ctype === 0x4e4f534a) {
      if (json) throw new Error(`${label}: duplicate JSON chunk`);
      json = JSON.parse(buf.subarray(off + 8, off + 8 + clen).toString('utf8'));
    } else if (ctype === 0x004e4942) {
      if (bin) throw new Error(`${label}: duplicate BIN chunk`);
      bin = buf.subarray(off + 8, off + 8 + clen);
    }
    off += 8 + clen;
    if (off % 4 !== 0) throw new Error(`${label}: chunk not 4-byte aligned`);
  }
  if (!json) throw new Error(`${label}: no JSON chunk`);
  if (!bin) throw new Error(`${label}: no BIN chunk`);
  if (json.buffers?.length !== 1) throw new Error(`${label}: expected 1 buffer`);
  if (json.buffers[0].byteLength > bin.length) throw new Error(`${label}: buffer larger than BIN chunk`);
  return { json, bin };
}

function checkAccessorBounds(json, bin, accIdx, label, r) {
  const acc = json.accessors[accIdx];
  if (!acc) throw new Error(`${label}: missing accessor ${accIdx}`);
  if (acc.componentType !== 5126 || acc.type !== 'VEC3') throw new Error(`${label}: bad POSITION accessor`);
  const bv = json.bufferViews[acc.bufferView];
  if (!bv || bv.byteOffset + bv.byteLength > bin.length) throw new Error(`${label}: POSITION bufferView out of range`);
  const arr = new Float32Array(bin.buffer, bin.byteOffset + bv.byteOffset, acc.count * 3);
  if (arr.length !== acc.count * 3) throw new Error(`${label}: POSITION short read`);
  // accessor min/max must be present and sane
  if (!acc.min || !acc.max) throw new Error(`${label}: POSITION missing min/max`);
  for (let k = 0; k < 3; k++) {
    if (!(acc.min[k] <= acc.max[k])) throw new Error(`${label}: POSITION min>max on axis ${k}`);
  }
  let ymin = Infinity, ymax = -Infinity, xr = 0;
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error(`${label}: non-finite position`);
    if (y < ymin) ymin = y;
    if (y > ymax) ymax = y;
    xr = Math.max(xr, Math.abs(x), Math.abs(z));
  }
  if (ymin < -10 || ymax > 40) throw new Error(`${label}: y range [${ymin.toFixed(1)}, ${ymax.toFixed(1)}] outside [-10, 40]`);
  if (xr > r * 1.2) throw new Error(`${label}: xz extent ${xr.toFixed(1)} > r*1.2 (${(r * 1.2).toFixed(1)})`);
  // declared min/max should match the data (within float tolerance)
  if (Math.abs(acc.min[1] - ymin) > 1e-3 || Math.abs(acc.max[1] - ymax) > 1e-3) {
    throw new Error(`${label}: POSITION min/max mismatch`);
  }
  return { ymin, ymax, xr };
}

function checkGLB(idx, entry) {
  const label = `island-${idx}`;
  const file = path.join(GLB_DIR, `island-${idx}.glb`);
  if (!existsSync(file)) throw new Error(`${label}: file missing`);
  const { json, bin } = parseGLB(readFileSync(file), label);

  // scene + nodes
  if (json.scene !== 0 || !json.scenes?.[0]) throw new Error(`${label}: no scene 0`);
  const nodeNames = (json.scenes[0].nodes || []).map((n) => json.nodes[n]?.name);
  const want = ['LOD0', 'LOD1', 'LOD2'];
  if (nodeNames.length !== 3 || want.some((w, i) => nodeNames[i] !== w)) {
    throw new Error(`${label}: nodes [${nodeNames}] != [LOD0,LOD1,LOD2]`);
  }
  if (!json.materials?.length) throw new Error(`${label}: no material`);

  // per-LOD checks
  const r = entry.r;
  for (let l = 0; l < 3; l++) {
    const node = json.nodes[json.scenes[0].nodes[l]];
    const mesh = json.meshes[node.mesh];
    const prim = mesh?.primitives?.[0];
    if (!prim) throw new Error(`${label}: LOD${l} no primitive`);
    const attrs = prim.attributes;
    if (attrs.POSITION === undefined || attrs.NORMAL === undefined || attrs.COLOR_0 === undefined || prim.indices === undefined) {
      throw new Error(`${label}: LOD${l} missing attributes/index`);
    }
    // COLOR_0 present, VEC4 float, same count as POSITION
    const col = json.accessors[attrs.COLOR_0];
    const pos = json.accessors[attrs.POSITION];
    if (col.type !== 'VEC4' || col.componentType !== 5126) throw new Error(`${label}: LOD${l} COLOR_0 not float VEC4`);
    if (col.count !== pos.count) throw new Error(`${label}: LOD${l} COLOR_0 count != POSITION count`);
    const nrm = json.accessors[attrs.NORMAL];
    if (nrm.count !== pos.count) throw new Error(`${label}: LOD${l} NORMAL count mismatch`);
    // index count must match lodTris
    const idxAcc = json.accessors[prim.indices];
    if (idxAcc.componentType !== 5125) throw new Error(`${label}: LOD${l} indices not uint32`);
    const tris = idxAcc.count / 3;
    if (!Number.isInteger(tris)) throw new Error(`${label}: LOD${l} index count not divisible by 3`);
    if (entry.lodTris[l] !== tris) throw new Error(`${label}: LOD${l} tris ${tris} != lodTris ${entry.lodTris[l]}`);
    // index values in range
    const ibv = json.bufferViews[idxAcc.bufferView];
    const ia = new Uint32Array(bin.buffer, bin.byteOffset + ibv.byteOffset, idxAcc.count);
    let maxI = 0;
    for (let i = 0; i < ia.length; i++) if (ia[i] > maxI) maxI = ia[i];
    if (maxI >= pos.count) throw new Error(`${label}: LOD${l} index out of range`);
    // bounds
    checkAccessorBounds(json, bin, attrs.POSITION, `${label} LOD${l}`, r);
  }
  // LOD triangle budgets: descending, LOD0 in 4k-8k, LOD2 tiny
  const [t0, t1, t2] = entry.lodTris;
  if (!(t0 > t1 && t1 > t2)) throw new Error(`${label}: lodTris not descending`);
  if (t0 < 4000 || t0 > 8000) throw new Error(`${label}: LOD0 tris ${t0} outside 4k-8k`);
  if (t2 > 600) throw new Error(`${label}: LOD2 not tiny (${t2})`);
}

// ---------- JSON checks ----------
function checkJson() {
  if (!existsSync(JSON_PATH)) throw new Error('islands-baked.json missing');
  const data = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
  if (data.version !== 1) throw new Error(`version ${data.version} != 1`);
  if (!Array.isArray(data.islands) || data.islands.length !== 12) {
    throw new Error(`expected 12 islands, got ${data.islands?.length}`);
  }
  const seen = new Set();
  for (const e of data.islands) {
    const L = `json#${e.idx}`;
    if (e.idx < 1 || e.idx > 12 || seen.has(e.idx)) throw new Error(`${L}: bad idx`);
    seen.add(e.idx);
    for (const k of ['name', 'x', 'z', 'r', 'biome', 'seed', 'lodTris', 'outline']) {
      if (e[k] === undefined) throw new Error(`${L}: missing ${k}`);
    }
    if (!['tropical', 'temperate', 'volcanic'].includes(e.biome)) throw new Error(`${L}: bad biome ${e.biome}`);
    if (!Array.isArray(e.lodTris) || e.lodTris.length !== 3) throw new Error(`${L}: lodTris shape`);
    if (!(e.lodTris[0] > e.lodTris[1] && e.lodTris[1] > e.lodTris[2])) throw new Error(`${L}: lodTris not descending`);
    // outline: 32 points, closed-ish, within r*1.05 of island center, first != last
    const o = e.outline;
    if (!Array.isArray(o) || o.length !== 32) throw new Error(`${L}: outline not 32 points`);
    const [fx, fz] = o[0];
    const [lx, lz] = o[o.length - 1];
    if (Math.hypot(fx - lx, fz - lz) < 1e-6) throw new Error(`${L}: outline first == last`);
    for (const [px, pz] of o) {
      const d = Math.hypot(px - e.x, pz - e.z);
      if (d > e.r * 1.05) throw new Error(`${L}: outline point ${d.toFixed(1)} > r*1.05 (${(e.r * 1.05).toFixed(1)})`);
      if (!Number.isFinite(px) || !Number.isFinite(pz)) throw new Error(`${L}: non-finite outline point`);
    }
    // CCW check (positive signed area in XZ)
    let area = 0;
    for (let i = 0; i < o.length; i++) {
      const [x1, z1] = o[i];
      const [x2, z2] = o[(i + 1) % o.length];
      area += x1 * z2 - x2 * z1;
    }
    if (area <= 0) throw new Error(`${L}: outline not CCW`);
  }
  return data;
}

// ---------- run ----------
let json;
try {
  json = checkJson();
  console.log('PASS  islands-baked.json (12 islands, outlines, lodTris)');
} catch (err) {
  fail(err.message);
  console.log(`FAIL  islands-baked.json: ${err.message}`);
}

if (json) {
  for (const e of json.islands) {
    try {
      checkGLB(e.idx, e);
      console.log(`PASS  island-${e.idx} ${e.name} [${e.biome}] tris=${e.lodTris.join('/')}`);
    } catch (err) {
      fail(`island-${e.idx}: ${err.message}`);
      console.log(`FAIL  island-${e.idx} ${e.name}: ${err.message}`);
    }
  }
}

if (errors.length) {
  console.error(`\n${errors.length} FAILURE(S)`);
  process.exit(1);
}
console.log('\nALL CHECKS PASSED');