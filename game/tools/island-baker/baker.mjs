// ============================================================
// They Drown — Island Baker (M5 workstream B)
// Pure-Node CLI baker: generates unique islands from a seed + biome,
// exports optimized glTF 2.0 (GLB) with LOD0/LOD1/LOD2, and writes the
// server collision outline to game/shared/islands-baked.json.
//
// Usage:
//   node baker.mjs                 bake all islands (idx 1..12)
//   node baker.mjs --only 5        bake a single island
//   node baker.mjs --out <dir>     override GLB output directory
//
// Zero npm dependencies — the GLB is hand-written.
// ============================================================
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ISLANDS, layerAt } from '../../shared/world.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = path.resolve(__dirname, '../../client-babylon-c/assets/models/islands');
const SHARED_JSON = path.resolve(__dirname, '../../shared/islands-baked.json');

// ------------------------------------------------------------
// Deterministic RNG + noise
// ------------------------------------------------------------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Seeded island seed: deterministic per index, well-mixed.
function islandSeed(idx) {
  return (0x9E3779B9 ^ Math.imul(idx + 1, 2654435761)) >>> 0;
}

// 2D value noise (seeded), returns 0..1
function makeNoise2D(seed) {
  const hash = (ix, iz) => {
    let h = (Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ seed) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  return function (x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
    const n00 = hash(ix, iz), n10 = hash(ix + 1, iz);
    const n01 = hash(ix, iz + 1), n11 = hash(ix + 1, iz + 1);
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sz;
  };
}

// fractal Brownian motion over a value-noise fn, returns 0..1
function fbm(noise, x, z, octaves) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * freq, z * freq);
    norm += amp;
    amp *= 0.5; freq *= 2.03;
  }
  return sum / norm;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
function lerpColor(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

// ------------------------------------------------------------
// Biomes
// ------------------------------------------------------------
function biomeFor(zone) {
  if (zone <= 1) return 'tropical';
  if (zone === 2) return 'temperate';
  return 'volcanic';
}

function makeParams(biome, rng) {
  const P = { biome };
  if (biome === 'tropical') {
    P.H = 8 + rng() * 4;            // gentle low dome
    P.steepK = 2.0;
    P.beachInner = 0.60; P.shoreT = 0.80; P.beachH = 0.9;
    P.baseDepth = 2.5;
    P.noiseAmp = 1.2; P.noiseScale = 0.020; P.octaves = 4;
    P.ridged = false; P.ridgeAmp = 0;
    P.radVar = 0.16; P.harmonics = 4;
    P.crater = false;
  } else if (biome === 'temperate') {
    P.H = 14 + rng() * 6;           // steeper, rocky
    P.steepK = 2.3;
    P.beachInner = 0.66; P.shoreT = 0.78; P.beachH = 0.6;
    P.baseDepth = 3.0;
    P.noiseAmp = 2.0; P.noiseScale = 0.026; P.octaves = 5;
    P.ridged = false; P.ridgeAmp = 0;
    P.radVar = 0.20; P.harmonics = 5;
    P.crater = false;
  } else { // volcanic
    P.H = 18 + rng() * 7;           // jagged, tall
    P.steepK = 2.6;
    P.beachInner = 0.70; P.shoreT = 0.75; P.beachH = 0.4;
    P.baseDepth = 3.5;
    P.noiseAmp = 2.5; P.noiseScale = 0.030; P.octaves = 5;
    P.ridged = true; P.ridgeAmp = 3.0;
    P.radVar = 0.24; P.harmonics = 5;
    P.crater = true;
  }
  P.H *= 0.92 + rng() * 0.16;       // per-island variation
  return P;
}

// Color stops per biome (height -> RGB)
function biomeStops(biome) {
  if (biome === 'tropical') return [
    { h: -3.0, c: [0.04, 0.20, 0.24] },
    { h: -0.2, c: [0.35, 0.45, 0.40] },
    { h: 0.2, c: [0.80, 0.74, 0.52] },
    { h: 1.6, c: [0.86, 0.80, 0.56] },
    { h: 4.0, c: [0.42, 0.60, 0.28] },
    { h: 9.0, c: [0.24, 0.46, 0.20] },
    { h: 15.0, c: [0.34, 0.50, 0.24] },
  ];
  if (biome === 'temperate') return [
    { h: -3.0, c: [0.08, 0.12, 0.15] },
    { h: -0.2, c: [0.30, 0.32, 0.32] },
    { h: 0.3, c: [0.50, 0.47, 0.40] },
    { h: 3.0, c: [0.42, 0.45, 0.36] },
    { h: 9.0, c: [0.36, 0.46, 0.30] },
    { h: 18.0, c: [0.46, 0.46, 0.48] },
    { h: 28.0, c: [0.58, 0.58, 0.60] },
  ];
  return [ // volcanic
    { h: -3.0, c: [0.05, 0.04, 0.05] },
    { h: -0.2, c: [0.12, 0.10, 0.11] },
    { h: 0.5, c: [0.16, 0.13, 0.13] },
    { h: 6.0, c: [0.20, 0.16, 0.15] },
    { h: 15.0, c: [0.26, 0.20, 0.17] },
    { h: 26.0, c: [0.34, 0.26, 0.20] },
    { h: 36.0, c: [0.45, 0.34, 0.24] },
  ];
}

function sampleStops(stops, h) {
  if (h <= stops[0].h) return stops[0].c;
  const last = stops[stops.length - 1];
  if (h >= last.h) return last.c;
  for (let i = 0; i < stops.length - 1; i++) {
    if (h >= stops[i].h && h <= stops[i + 1].h) {
      const u = (h - stops[i].h) / (stops[i + 1].h - stops[i].h);
      return lerpColor(stops[i].c, stops[i + 1].c, u);
    }
  }
  return last.c;
}

// ------------------------------------------------------------
// Island generation
// ------------------------------------------------------------
function generateIsland(idx) {
  const island = ISLANDS[idx];
  const zone = layerAt(island.x, island.z);
  const biome = biomeFor(zone);
  const seed = islandSeed(idx);
  const rng = mulberry32(seed);
  const r = island.r;

  const P = makeParams(biome, rng);
  const noise = makeNoise2D(seed);
  const noise2 = makeNoise2D((seed ^ 0x5F356495) >>> 0);

  // --- radius modulation (non-circular silhouette) ---
  const harmonics = [];
  for (let k = 0; k < P.harmonics; k++) {
    harmonics.push({
      freq: 2 + Math.floor(rng() * 5),          // 2..6 lobes
      amp: P.radVar * (0.4 + rng() * 0.6) / (k + 1),
      phase: rng() * Math.PI * 2,
    });
  }
  const modRaw = (a) => {
    let m = 1;
    for (const h of harmonics) m += h.amp * Math.sin(h.freq * a + h.phase);
    return m;
  };
  // normalize so the widest LOD0 vertex radius == r exactly (LOD1/2 sample
  // subsets of these angles, so they stay <= r)
  let mx = 0;
  for (let i = 0; i < 128; i++) mx = Math.max(mx, modRaw((i / 128) * Math.PI * 2));
  const radiusFn = (a) => (r * modRaw(a)) / mx;

  // --- angular crest variation (ridges/spurs, not a perfect dome) ---
  const crestHarm = [];
  for (let k = 0; k < 3; k++) {
    crestHarm.push({
      freq: 1 + Math.floor(rng() * 3),
      amp: (rng() - 0.5) * 0.22,
      phase: rng() * Math.PI * 2,
    });
  }

  // --- radial profile ---
  function radialProfile(t, a) {
    let crestMul = 1;
    for (const c of crestHarm) crestMul += c.amp * Math.sin(c.freq * a + c.phase);
    const H = P.H * crestMul;
    const beachH = P.beachH;
    if (t <= P.beachInner) {
      const u = t / P.beachInner;
      return beachH + (H - beachH) * (1 - Math.pow(u, P.steepK));
    } else if (t <= P.shoreT) {
      const u = (t - P.beachInner) / (P.shoreT - P.beachInner);
      return beachH * (1 - u);
    } else {
      const u = (t - P.shoreT) / (1 - P.shoreT);
      return -P.baseDepth * u;
    }
  }

  // --- height at (angle a, normalized radius t) ---
  function heightAt(a, t) {
    const R = radiusFn(a);
    const x = Math.cos(a) * R * t, z = Math.sin(a) * R * t;
    let h = radialProfile(t, a);
    // land mask: full detail inland, reduced over the submerged base
    const mask = t <= P.shoreT ? 1 : Math.max(0.25, 1 - ((t - P.shoreT) / (1 - P.shoreT)) * 0.75);
    let n = fbm(noise, x * P.noiseScale, z * P.noiseScale, P.octaves) * 2 - 1;
    h += n * P.noiseAmp * mask;
    if (P.ridged) {
      let rn = fbm(noise2, x * P.noiseScale * 1.4 + 50, z * P.noiseScale * 1.4 + 50, P.octaves);
      rn = 1 - Math.abs(rn * 2 - 1); // ridged 0..1
      h += (rn - 0.5) * 2 * P.ridgeAmp * mask * 0.5;
    }
    if (P.crater && t < 0.18) {
      const u = t / 0.18;
      h -= P.H * 0.22 * (1 - u * u);
    }
    // keep within sane bounds for the validator
    if (h > 38) h = 38;
    if (h < -8) h = -8;
    return h;
  }

  // --- color at (angle a, radius t, height h, world-ish x/z) ---
  const stops = biomeStops(biome);
  function colorAt(a, t, h, x, z) {
    let c = sampleStops(stops, h);
    if (biome === 'volcanic' && h > 1) {
      // ember glow in cracks (low ridged-noise = crack)
      let rn = fbm(noise2, x * P.noiseScale * 1.4 + 50, z * P.noiseScale * 1.4 + 50, P.octaves);
      rn = 1 - Math.abs(rn * 2 - 1);
      const crack = 1 - rn;
      const ember = Math.max(0, crack - 0.72) * 3.5 * Math.min(1, (h - 1) / 6);
      c = [c[0] + ember * 0.9, c[1] + ember * 0.35, c[2] + ember * 0.05];
    }
    const v = (fbm(noise, x * 0.15 + 900, z * 0.15 + 900, 2) * 2 - 1) * 0.04;
    return [clamp01(c[0] + v), clamp01(c[1] + v), clamp01(c[2] + v), 1];
  }

  return { idx, island, zone, biome, seed, r, P, radiusFn, heightAt, colorAt };
}

// ------------------------------------------------------------
// Mesh building (polar grid) + smooth normals
// ------------------------------------------------------------
function buildMesh(G, N, M) {
  const { radiusFn, heightAt, colorAt } = G;
  const positions = [];
  const colors = [];
  // center vertex
  {
    const h = heightAt(0, 0);
    positions.push(0, h, 0);
    colors.push(...colorAt(0, 0, h, 0, 0));
  }
  // rings
  for (let j = 1; j <= M; j++) {
    const t = j / M;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const R = radiusFn(a);
      const x = Math.cos(a) * R * t, z = Math.sin(a) * R * t;
      const h = heightAt(a, t);
      positions.push(x, h, z);
      colors.push(...colorAt(a, t, h, x, z));
    }
  }
  // indices
  const indices = [];
  for (let i = 0; i < N; i++) {           // center fan
    const i2 = (i + 1) % N;
    indices.push(0, 1 + i2, 1 + i);
  }
  for (let j = 1; j < M; j++) {           // ring quads
    const base0 = 1 + (j - 1) * N, base1 = 1 + j * N;
    for (let i = 0; i < N; i++) {
      const i2 = (i + 1) % N;
      const a = base0 + i, b = base0 + i2, c = base1 + i2, d = base1 + i;
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }
  return {
    pos: new Float32Array(positions),
    col: new Float32Array(colors),
    idx: new Uint32Array(indices),
  };
}

function computeNormals(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const e1x = pos[b] - ax, e1y = pos[b + 1] - ay, e1z = pos[b + 2] - az;
    const e2x = pos[c] - ax, e2y = pos[c + 1] - ay, e2z = pos[c + 2] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
    n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
    n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
  }
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i], y = n[i + 1], z = n[i + 2];
    const l = Math.hypot(x, y, z) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

// Ensure triangles wind so normals point up (+Y); flip if needed.
function ensureUpWinding(pos, idx) {
  const n = computeNormals(pos, idx);
  let sum = 0;
  for (let i = 1; i < n.length; i += 3) sum += n[i];
  if (sum < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t;
    }
  }
}

// LOD configs: decimate by angular/ring sampling (same heightfield fn).
const LODS = [
  { name: 'LOD0', N: 128, M: 24 },
  { name: 'LOD1', N: 64, M: 12 },
  { name: 'LOD2', N: 32, M: 6 },
];

function buildIslandMeshes(G) {
  return LODS.map((lod) => {
    const { pos, col, idx } = buildMesh(G, lod.N, lod.M);
    ensureUpWinding(pos, idx);
    const norm = computeNormals(pos, idx);
    return { name: lod.name, pos, norm, col, idx, tris: idx.length / 3 };
  });
}

// ------------------------------------------------------------
// Collision outline (world XZ, closed, CCW, 32 points)
// ------------------------------------------------------------
function buildOutline(G) {
  const { island, radiusFn, heightAt, r } = G;
  const K = 32;
  const pts = [];
  for (let i = 0; i < K; i++) {
    const a = (i / K) * Math.PI * 2;
    let landR = 0;
    for (let t = 1.0; t >= 0; t -= 0.004) {
      if (heightAt(a, t) > 0.05) { landR = radiusFn(a) * t; break; }
    }
    if (landR === 0) landR = r * 0.3;
    const rr = landR * 0.85;
    pts.push([island.x + Math.cos(a) * rr, island.z + Math.sin(a) * rr]);
  }
  // enforce CCW (positive signed area in the XZ plane)
  let area = 0;
  for (let i = 0; i < K; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % K];
    area += x1 * z2 - x2 * z1;
  }
  if (area < 0) pts.reverse();
  return pts;
}

// ------------------------------------------------------------
// Hand-written glTF 2.0 (GLB) writer
// ------------------------------------------------------------
function buildGLB(meshes) {
  const json = {
    asset: { version: '2.0', generator: 'they-drown island-baker' },
    scene: 0,
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })),
    meshes: [],
    materials: [{
      name: 'island-vertex-color',
      doubleSided: false,
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: 0,
        roughnessFactor: 0.95,
      },
    }],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const binChunks = [];
  let offset = 0;
  const align = () => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { binChunks.push(Buffer.alloc(pad)); offset += pad; }
  };
  const pushView = (buf, target) => {
    align();
    const bv = { buffer: 0, byteOffset: offset, byteLength: buf.length };
    if (target) bv.target = target;
    json.bufferViews.push(bv);
    binChunks.push(buf);
    offset += buf.length;
    return json.bufferViews.length - 1;
  };

  meshes.forEach((m) => {
    const posBv = pushView(Buffer.from(m.pos.buffer, m.pos.byteOffset, m.pos.byteLength), 34962);
    const normBv = pushView(Buffer.from(m.norm.buffer, m.norm.byteOffset, m.norm.byteLength), 34962);
    const colBv = pushView(Buffer.from(m.col.buffer, m.col.byteOffset, m.col.byteLength), 34962);
    const idxBv = pushView(Buffer.from(m.idx.buffer, m.idx.byteOffset, m.idx.byteLength), 34963);

    // POSITION min/max (required by spec)
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = m.pos[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
    const vcount = m.pos.length / 3;
    const aPos = json.accessors.length;
    json.accessors.push({
      bufferView: posBv, componentType: 5126, count: vcount, type: 'VEC3',
      min, max,
    });
    const aNorm = json.accessors.length;
    json.accessors.push({ bufferView: normBv, componentType: 5126, count: vcount, type: 'VEC3' });
    const aCol = json.accessors.length;
    json.accessors.push({ bufferView: colBv, componentType: 5126, count: vcount, type: 'VEC4' });
    const aIdx = json.accessors.length;
    json.accessors.push({
      bufferView: idxBv, componentType: 5125, count: m.idx.length, type: 'SCALAR',
    });

    json.meshes.push({
      name: m.name,
      primitives: [{
        attributes: { POSITION: aPos, NORMAL: aNorm, COLOR_0: aCol },
        indices: aIdx,
        material: 0,
      }],
    });
  });

  json.buffers.push({ byteLength: offset });

  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  while (jsonBuf.length % 4) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' ', 'ascii')]);
  let binBuf = Buffer.concat(binChunks);
  while (binBuf.length % 4) binBuf = Buffer.concat([binBuf, Buffer.alloc(1)]);

  const total = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(jsonBuf.length, 0);
  jsonHead.writeUInt32LE(0x4E4F534A, 4); // 'JSON'
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binBuf.length, 0);
  binHead.writeUInt32LE(0x004E4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHead, jsonBuf, binHead, binBuf]);
}

// ------------------------------------------------------------
// Bake one island
// ------------------------------------------------------------
function bakeIsland(idx, outDir) {
  const G = generateIsland(idx);
  const meshes = buildIslandMeshes(G);
  const glb = buildGLB(meshes);
  const file = path.join(outDir, `island-${idx}.glb`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(file, glb);
  const outline = buildOutline(G);
  return {
    idx,
    name: G.island.name,
    biome: G.biome,
    seed: G.seed,
    x: G.island.x,
    z: G.island.z,
    r: G.r,
    lodTris: meshes.map((m) => m.tris),
    outline,
    file,
    bytes: glb.length,
  };
}

// ------------------------------------------------------------
// CLI
// ------------------------------------------------------------
function main() {
  const args = process.argv.slice(2);
  let onlyIdx = null;
  let outDir = DEFAULT_OUT;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--only') onlyIdx = parseInt(args[++i], 10);
    else if (args[i] === '--out') outDir = path.resolve(args[++i]);
  }

  const targets = [];
  if (onlyIdx !== null) {
    if (onlyIdx < 1 || onlyIdx > ISLANDS.length - 1) {
      console.error(`--only must be 1..${ISLANDS.length - 1}`);
      process.exit(2);
    }
    targets.push(onlyIdx);
  } else {
    for (let i = 1; i <= ISLANDS.length - 1; i++) targets.push(i);
  }

  // Merge with existing JSON when baking a subset (keep all 12 entries).
  let existing = { version: 1, islands: [] };
  if (existsSync(SHARED_JSON)) {
    try { existing = JSON.parse(readFileSync(SHARED_JSON, 'utf8')); } catch { /* fresh */ }
  }
  const byIdx = new Map(existing.islands.map((e) => [e.idx, e]));

  console.log(`Island baker — ${targets.length} island(s) -> ${outDir}`);
  for (const idx of targets) {
    const res = bakeIsland(idx, outDir);
    byIdx.set(idx, {
      idx: res.idx, name: res.name, x: res.x, z: res.z, r: res.r,
      biome: res.biome, seed: res.seed, lodTris: res.lodTris, outline: res.outline,
    });
    console.log(
      `  [${String(idx).padStart(2)}] ${res.name.padEnd(18)} ${res.biome.padEnd(9)} ` +
      `seed=${res.seed} tris=${res.lodTris.join('/')} outline=${res.outline.length}pts ` +
      `${(res.bytes / 1024).toFixed(1)}KB`
    );
  }

  // Write merged JSON (sorted by idx), always the full set when complete.
  const islands = [...byIdx.values()].sort((a, b) => a.idx - b.idx);
  mkdirSync(path.dirname(SHARED_JSON), { recursive: true });
  writeFileSync(SHARED_JSON, JSON.stringify({ version: 1, islands }, null, 1));
  console.log(`Wrote ${SHARED_JSON} (${islands.length} islands)`);
}

main();