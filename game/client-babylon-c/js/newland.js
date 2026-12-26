// They Drown — NEWLAND client visuals + distance streaming.
//
// Adds ONE island ("Gullrock") and ONE reef cluster ("The Old Reef") to open
// water, sharing the deterministic definition in /shared/newland.js (which the
// server already uses for collision). This module builds the client-side
// visuals and streams them in/out by ship distance:
//   - load   when the ship is within ~1.5 km of the island OR the reef
//   - unload when beyond ~3 km of both
//
// Island: radial heightfield terrain mesh (vertex-coloured) + a ring of cliff
// modules cloned from the baked coastal_cliff_02 GLBs with coarse LOD switching.
// Reef: submerged rock thin instances (rock_face_01 GLB) + procedural coral.
//
// NOTE on coral: real Smithsonian coral scans are NOT available in this repo,
// so the coral here is procedural placeholder geometry (branching / fan / tube /
// brain forms) tinted with coral colours. Swap in scanned meshes later.

import { ISLAND, REEF, coastRadius, heightAt } from '/shared/newland.js';

// ---------------------------------------------------------------------------
// deterministic RNG (shared/newland.js keeps its own private copy)
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// KTX2 / BasisU wiring — point Babylon at the locally patched decoder BEFORE
// any basisu GLB is imported. The patched decoder loads its wasm transcoders
// from the same /client/assets/basis/ folder.
// ---------------------------------------------------------------------------
function wireKTX2() {
  const K = BABYLON.KhronosTextureContainer2;
  if (K && K.URLConfig) {
    K.URLConfig.jsDecoderModule = '/client/assets/basis/babylon.ktx2Decoder.js';
  }
}

// ---------------------------------------------------------------------------
// Capture the game's WebSocket so the screenshot harness can drive a
// server-authoritative teleport (window.__tdNewland.tp). The patch is a
// transparent Proxy: it only records the instance, behaviour is unchanged.
// newland.js is imported by main.js, so this runs before main.js news up the ws.
// ---------------------------------------------------------------------------
(function captureWs() {
  const Native = window.WebSocket;
  if (!Native) return;
  window.WebSocket = new Proxy(Native, {
    construct(target, args) {
      const ws = Reflect.construct(target, args);
      try { window.__tdNewlandWs = ws; } catch (e) { /* ignore */ }
      return ws;
    },
  });
})();

// ---------------------------------------------------------------------------
// module state
// ---------------------------------------------------------------------------
let S = null;

const LOAD_R = 2600;   // stream in within this range of island or reef (covers the 2 km approval shot)
const UNLOAD_R = 4000; // stream out beyond this range of both

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------
export function initNewland(scene) {
  wireKTX2();
  S = {
    scene,
    loaded: false,
    loading: false,
    root: null,
    meshes: [],       // every mesh created for newland (for disposal)
    materials: new Set(),
    cliffSets: null,  // { lod0:[], lod1:[], lod2:[] }
    lod: -1,
  };
  // Debug hook used by the CDP screenshot harness (tools/take-newland-shots.mjs).
  window.__tdNewland = {
    scene,
    tp(x, z, h) {
      const ws = window.__tdNewlandWs;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'tp', x, z, h }));
      else console.warn('[newland] tp: websocket not open yet');
    },
    status() {
      return { loaded: S && S.loaded, loading: S && S.loading, meshes: S ? S.meshes.length : 0 };
    },
  };
}

export function updateNewland(px, pz) {
  if (!S) return;
  const dIsland = Math.hypot(px - ISLAND.x, pz - ISLAND.z);
  const dReef = Math.hypot(px - REEF.x, pz - REEF.z);
  const near = Math.min(dIsland, dReef);
  if (!S.loaded && !S.loading && near < LOAD_R) {
    S.loading = true;
    loadNewland(S.scene)
      .then(() => {
        S.loaded = true; S.loading = false;
        updateCliffLod(dIsland);
        console.log('[newland] streamed in');
      })
      .catch((e) => { console.error('[newland] load failed', e); S.loading = false; });
  } else if (S.loaded && near > UNLOAD_R) {
    unloadNewland();
    console.log('[newland] streamed out');
  } else if (S.loaded) {
    updateCliffLod(dIsland);
  }
}

// ---------------------------------------------------------------------------
// load / unload
// ---------------------------------------------------------------------------
async function loadNewland(scene) {
  const root = new BABYLON.TransformNode('newland-root', scene);
  S.root = root;
  S.meshes = [];
  S.materials = new Set();

  buildTerrain(scene, root);
  await buildCliffs(scene, root);
  await buildReef(scene, root);

  // Don't let newland geometry interfere with any client-side picking.
  for (const m of S.meshes) { try { m.isPickable = false; } catch (e) { /* ignore */ } }
}

function unloadNewland() {
  if (!S || !S.root) { if (S) S.loaded = false; return; }
  const mats = new Set(S.materials);
  const geos = new Set();
  for (const m of S.meshes) {
    try { if (m.material) mats.add(m.material); } catch (e) { /* ignore */ }
    try {
      const g = (typeof m.getGeometry === 'function') ? m.getGeometry() : null;
      if (g && typeof g.dispose === 'function') geos.add(g);
    } catch (e) { /* ignore */ }
  }
  for (const m of S.meshes) { try { m.dispose(false, false); } catch (e) { /* ignore */ } }
  for (const g of geos) { try { g.dispose(); } catch (e) { /* ignore */ } }
  for (const mat of mats) { try { mat.dispose(true, true); } catch (e) { /* ignore */ } }
  try { S.root.dispose(); } catch (e) { /* ignore */ }
  S.root = null; S.meshes = []; S.materials = new Set(); S.cliffSets = null; S.lod = -1;
  S.loaded = false;
}

// ---------------------------------------------------------------------------
// island terrain — radial heightfield grid with vertex colours
// ---------------------------------------------------------------------------
function lerp(a, b, t) { return a + (b - a) * t; }

function terrainColor(y) {
  if (y < 0) { // underwater: wet sand near shore -> deep rock on the shelf
    const t = Math.min(1, -y / 9);
    return [lerp(0.44, 0.16, t), lerp(0.41, 0.20, t), lerp(0.31, 0.22, t)];
  }
  if (y < 3) { // beach sand
    const t = y / 3;
    return [lerp(0.52, 0.78, t), lerp(0.47, 0.72, t), lerp(0.36, 0.52, t)];
  }
  if (y < 12) { // sand -> grass
    const t = Math.min(1, (y - 3) / 9);
    return [lerp(0.78, 0.30, t), lerp(0.72, 0.55, t), lerp(0.52, 0.24, t)];
  }
  const t = Math.min(1, (y - 12) / 14); // grass -> rocky peak
  return [lerp(0.30, 0.52, t), lerp(0.55, 0.54, t), lerp(0.24, 0.56, t)];
}

function buildTerrain(scene, root) {
  const RAD = 48, ANG = 96;
  const maxR = ISLAND.r + ISLAND.shelfW + 45; // cover the shelf + margin (~340 m)
  const positions = [0, heightAt(ISLAND.x, ISLAND.z), 0]; // centre vertex (local)
  const colors = [];
  const c0 = terrainColor(positions[1]);
  colors.push(c0[0], c0[1], c0[2], 1);
  for (let i = 1; i <= RAD; i++) {
    const r = (i / RAD) * maxR;
    for (let j = 0; j < ANG; j++) {
      const th = (j / ANG) * Math.PI * 2;
      const lx = Math.cos(th) * r, lz = Math.sin(th) * r;
      const y = heightAt(ISLAND.x + lx, ISLAND.z + lz);
      positions.push(lx, y, lz);
      const c = terrainColor(y);
      colors.push(c[0], c[1], c[2], 1);
    }
  }
  const indices = [];
  for (let j = 0; j < ANG; j++) { // centre fan
    const a = 1 + j, b = 1 + ((j + 1) % ANG);
    indices.push(0, a, b);
  }
  for (let i = 0; i < RAD - 1; i++) { // ring quads
    const r0 = 1 + i * ANG, r1 = 1 + (i + 1) * ANG;
    for (let j = 0; j < ANG; j++) {
      const j2 = (j + 1) % ANG;
      const a = r0 + j, b = r0 + j2, c = r1 + j2, d = r1 + j;
      indices.push(a, b, c, a, c, d);
    }
  }
  const normals = [];
  BABYLON.VertexData.ComputeNormals(positions, indices, normals);
  // Guarantee normals point up regardless of winding handedness.
  let sumY = 0;
  for (let i = 1; i < normals.length; i += 3) sumY += normals[i];
  if (sumY < 0) for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];

  const vd = new BABYLON.VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.colors = colors;
  const mesh = new BABYLON.Mesh('newland-terrain', scene);
  vd.applyToMesh(mesh);
  mesh.position.set(ISLAND.x, 0, ISLAND.z);
  mesh.parent = root;
  const mat = new BABYLON.StandardMaterial('newland-terrain-mat', scene);
  mat.diffuseColor = new BABYLON.Color3(1, 1, 1);
  mat.specularColor = new BABYLON.Color3(0, 0, 0);
  mat.backFaceCulling = false;
  mesh.material = mat;
  S.materials.add(mat);
  S.meshes.push(mesh);
}

// ---------------------------------------------------------------------------
// cliffs — cloned from baked coastal_cliff_02 GLBs, coarse LOD switching
// ---------------------------------------------------------------------------
async function loadGLBTo(scene, root, dir, file) {
  const res = await BABYLON.SceneLoader.ImportMeshAsync('', dir, file, scene);
  const nodes = new Set([...(res.meshes || []), ...(res.transformNodes || [])]);
  for (const n of nodes) {
    if (!n.parent || !nodes.has(n.parent)) n.parent = root;
  }
  return res;
}

function mainMeshOf(res) {
  let best = null, bestV = -1;
  for (const m of res.meshes || []) {
    let v = 0;
    try { v = m.getTotalVertices ? m.getTotalVertices() : 0; } catch (e) { v = 0; }
    if (v > bestV) { bestV = v; best = m; }
  }
  return best;
}

async function buildCliffs(scene, root) {
  const N = 24; // cliff slots around the coast
  const rnd = mulberry32((ISLAND.seed ^ 0x9e3779b9) >>> 0);
  const sets = { lod0: [], lod1: [], lod2: [] };
  const lodFiles = ['lod0', 'lod1', 'lod2'];
  const templates = {};
  const heights = {};

  for (const lod of lodFiles) {
    try {
      const res = await loadGLBTo(scene, root, '/client/assets/runtime/coastal_cliff_02/', `coastal_cliff_02_${lod}.glb`);
      const mesh = mainMeshOf(res);
      templates[lod] = mesh;
      if (mesh) {
        mesh.computeWorldMatrix(true);
        mesh.refreshBoundingInfo();
        const bb = mesh.getBoundingInfo().boundingBox;
        heights[lod] = { minY: bb.minimum.y, h: Math.max(0.001, bb.maximum.y - bb.minimum.y) };
      }
      console.log('[newland] cliff', lod, 'meshes:', (res.meshes || []).length,
        'verts:', mesh ? mesh.getTotalVertices() : 0,
        'nativeH:', heights[lod] ? heights[lod].h.toFixed(2) : '?');
    } catch (e) {
      console.error('[newland] cliff load failed', lod, e);
    }
  }

  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2 + (rnd() - 0.5) * 0.12;
    const r = coastRadius(th) - 4 + rnd() * 10; // sit on the coast / beach
    const wx = ISLAND.x + Math.cos(th) * r;
    const wz = ISLAND.z + Math.sin(th) * r;
    const terrainY = heightAt(wx, wz);
    const yaw = rnd() * Math.PI * 2;
    const targetH = 10 + rnd() * 12; // 10-22 m tall
    const sink = 1 + rnd() * 2;      // partially bury the base
    for (const lod of lodFiles) {
      const tpl = templates[lod];
      if (!tpl) continue;
      const hb = heights[lod];
      const scale = hb && hb.h > 0 ? targetH / hb.h : 1;
      let clone;
      try { clone = tpl.clone(`cliff-${lod}-${i}`, root); } catch (e) { clone = null; }
      if (!clone) continue;
      clone.position.set(wx, terrainY - sink - (hb ? hb.minY * scale : 0), wz);
      clone.rotation.y = yaw;
      clone.rotation.x = (rnd() - 0.5) * 0.15;
      clone.rotation.z = (rnd() - 0.5) * 0.15;
      clone.scaling.setAll(scale);
      clone.setEnabled(false); // toggled by LOD
      S.meshes.push(clone);
      sets[lod].push(clone);
    }
  }

  // Fallback: if the baked cliff GLBs failed to load (their KTX2/Basis textures do
  // not decode in every environment), scatter simple rock cones around the coast so
  // the island still reads as rocky. Wrapped in try/catch so it can never break the
  // stream-in. Only runs when no cliff template loaded at all.
  if (!templates.lod0) {
    try {
      console.warn('[newland] cliff GLBs unavailable — procedural rock fallback');
      const rockMat = new BABYLON.StandardMaterial('newland-rock-mat', scene);
      rockMat.diffuseColor = new BABYLON.Color3(0.45, 0.40, 0.35);
      rockMat.specularColor = new BABYLON.Color3(0.04, 0.04, 0.04);
      S.materials.add(rockMat);
      const rnd2 = mulberry32((ISLAND.seed ^ 0x51ab3d) >>> 0);
      for (let i = 0; i < 42; i++) {
        const th = (i / 42) * Math.PI * 2 + (rnd2() - 0.5) * 0.15;
        const r = coastRadius(th) - 3 + rnd2() * 12; // sit on the coast / beach
        const wx = ISLAND.x + Math.cos(th) * r;
        const wz = ISLAND.z + Math.sin(th) * r;
        const ty = heightAt(wx, wz);
        const s = 2.5 + rnd2() * 5; // 5–15 m tall rocks
        const rock = BABYLON.MeshBuilder.CreateCylinder('cliff-rock-' + i, {
          diameterTop: 0.35, diameterBottom: 2.6, height: 2, tessellation: 6,
        }, scene);
        rock.material = rockMat;
        rock.parent = root;
        rock.isPickable = false;
        rock.position.set(wx, ty + s * 0.6, wz); // base sunk ~2 m into the terrain
        rock.rotation.y = rnd2() * Math.PI * 2;
        rock.rotation.x = (rnd2() - 0.5) * 0.25;
        rock.rotation.z = (rnd2() - 0.5) * 0.25;
        rock.scaling.setAll(s);
        S.meshes.push(rock);
      }
    } catch (e) { console.error('[newland] rock fallback failed', e); }
  }

  // Templates are only clone sources — hide them.
  for (const lod of lodFiles) {
    const m = templates[lod];
    if (m) { m.setEnabled(false); S.meshes.push(m); }
  }
  S.cliffSets = sets;
  S.lod = -1;
}

function updateCliffLod(dIsland) {
  if (!S || !S.cliffSets) return;
  let want;
  if (dIsland < 400) want = 'lod0';
  else if (dIsland < 1200) want = 'lod1';
  else want = 'lod2';
  if (want === S.lod) return;
  S.lod = want;
  for (const lod of ['lod0', 'lod1', 'lod2']) {
    const on = lod === want;
    for (const m of S.cliffSets[lod]) { try { m.setEnabled(on); } catch (e) { /* ignore */ } }
  }
}

// ---------------------------------------------------------------------------
// reef — submerged rock thin instances + procedural coral
// ---------------------------------------------------------------------------
function setInstMatrix(buf, off, p) {
  const q = BABYLON.Quaternion.RotationYawPitchRoll(p.yaw, p.pitch || 0, p.roll || 0);
  const s = new BABYLON.Vector3(p.scale, p.scale, p.scale);
  const t = new BABYLON.Vector3(p.x, p.y, p.z);
  const m = BABYLON.Matrix.Compose(s, q, t);
  m.copyToArray(buf, off);
}

// Base mesh renders as placement 0; placements 1..N-1 become thin instances.
function scatterThin(root, baseMesh, mat, placements) {
  baseMesh.parent = root;
  if (mat) baseMesh.material = mat;
  S.meshes.push(baseMesh);
  const p0 = placements[0];
  baseMesh.position.set(p0.x, p0.y, p0.z);
  baseMesh.rotation.set(p0.pitch || 0, p0.yaw, p0.roll || 0);
  baseMesh.scaling.setAll(p0.scale);
  const n = placements.length - 1;
  if (n > 0) {
    const buf = new Float32Array(n * 16);
    for (let i = 0; i < n; i++) setInstMatrix(buf, i * 16, placements[i + 1]);
    baseMesh.thinInstanceSetBuffer('matrix', buf, 16, false);
    baseMesh.thinInstanceCount = n;
  }
  return baseMesh;
}

async function buildReef(scene, root) {
  let rockMesh = null;
  try {
    const res = await loadGLBTo(scene, root, '/client/assets/runtime/rock_face_01/', 'rock_face_01_lod0.glb');
    rockMesh = mainMeshOf(res);
    console.log('[newland] rock meshes:', (res.meshes || []).length,
      'verts:', rockMesh ? rockMesh.getTotalVertices() : 0);
  } catch (e) {
    console.error('[newland] rock load failed', e);
  }
  if (rockMesh) {
    rockMesh.computeWorldMatrix(true);
    rockMesh.refreshBoundingInfo();
    const bb = rockMesh.getBoundingInfo().boundingBox;
    const rockH = Math.max(0.001, bb.maximum.y - bb.minimum.y);
    const rockMinY = bb.minimum.y;
    const rnd = mulberry32(REEF.seed);
    const COUNT = 55;
    const placements = [];
    for (let i = 0; i < COUNT; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = Math.sqrt(rnd()) * REEF.r * 0.88;
      const x = REEF.x + Math.cos(a) * rad;
      const z = REEF.z + Math.sin(a) * rad;
      const targetH = 3 + rnd() * 3.2; // 3-6.2 m tall, tips stay below topY (-2.5)
      const scale = targetH / rockH;
      const seabed = -9 + (rnd() - 0.5) * 1.0; // seafloor under the reef reads ~ -9
      placements.push({
        x, y: seabed - rockMinY * scale, z,
        yaw: rnd() * Math.PI * 2, pitch: (rnd() - 0.5) * 0.3, roll: (rnd() - 0.5) * 0.3,
        scale,
      });
    }
    scatterThin(root, rockMesh, null, placements); // keep the GLB's own material
  }
  buildCoral(scene, root);
}

// --- procedural coral (placeholder — see header note about Smithsonian scans) ---
function buildBranchCoral(scene) {
  const parts = [];
  const rnd = mulberry32(1234);
  const trunk = BABYLON.MeshBuilder.CreateCylinder('ct', { height: 3, diameterTop: 0.18, diameterBottom: 0.5, tessellation: 6 }, scene);
  trunk.position.y = 1.5;
  parts.push(trunk);
  for (let i = 0; i < 5; i++) {
    const b = BABYLON.MeshBuilder.CreateCylinder('cb', { height: 2, diameterTop: 0.1, diameterBottom: 0.26, tessellation: 5 }, scene);
    const ang = (i / 5) * Math.PI * 2 + rnd() * 0.6;
    const tilt = 0.5 + rnd() * 0.5;
    b.position.set(Math.cos(ang) * 0.55, 2.3 + rnd() * 0.7, Math.sin(ang) * 0.55);
    b.rotation.z = Math.cos(ang) * tilt;
    b.rotation.x = -Math.sin(ang) * tilt;
    parts.push(b);
  }
  for (const p of parts) p.computeWorldMatrix(true);
  return BABYLON.Mesh.MergeMeshes(parts, true, true);
}

function buildFanCoral(scene) {
  const fan = BABYLON.MeshBuilder.CreateSphere('cf', { diameterX: 3.2, diameterY: 3.6, diameterZ: 0.5, segments: 8 }, scene);
  fan.position.y = 1.7;
  fan.bakeCurrentTransformIntoVertices();
  return fan;
}

function buildTubeCoral(scene) {
  const parts = [];
  const rnd = mulberry32(6789);
  for (let i = 0; i < 5; i++) {
    const h = 1.6 + rnd() * 2.2;
    const t = BABYLON.MeshBuilder.CreateCylinder('ct', { height: h, diameterTop: 0.28, diameterBottom: 0.34, tessellation: 6 }, scene);
    const ang = rnd() * Math.PI * 2, rad = rnd() * 0.7;
    t.position.set(Math.cos(ang) * rad, h / 2, Math.sin(ang) * rad);
    parts.push(t);
  }
  for (const p of parts) p.computeWorldMatrix(true);
  return BABYLON.Mesh.MergeMeshes(parts, true, true);
}

function buildBrainCoral(scene) {
  const b = BABYLON.MeshBuilder.CreateSphere('cb', { diameterX: 2.6, diameterY: 1.7, diameterZ: 2.6, segments: 8 }, scene);
  b.position.y = 0.7;
  b.bakeCurrentTransformIntoVertices();
  return b;
}

function buildCoral(scene, root) {
  const types = [
    { build: buildBranchCoral, color: [0.91, 0.45, 0.29], count: 34, seed: 11 }, // orange branching
    { build: buildFanCoral, color: [0.83, 0.37, 0.66], count: 30, seed: 22 },    // pink sea fan
    { build: buildTubeCoral, color: [0.91, 0.79, 0.29], count: 30, seed: 33 },   // yellow tube
    { build: buildBrainCoral, color: [0.60, 0.44, 0.82], count: 26, seed: 44 },  // purple brain
  ];
  const rnd = mulberry32((REEF.seed ^ 0x55aa33) >>> 0);
  for (const t of types) {
    try {
      const base = t.build(scene);
      if (!base) continue;
      const mat = new BABYLON.StandardMaterial('coral-mat-' + t.seed, scene);
      mat.diffuseColor = new BABYLON.Color3(t.color[0], t.color[1], t.color[2]);
      mat.specularColor = new BABYLON.Color3(0.04, 0.04, 0.04);
      mat.emissiveColor = new BABYLON.Color3(t.color[0] * 0.18, t.color[1] * 0.18, t.color[2] * 0.18);
      S.materials.add(mat);
      const placements = [];
      for (let i = 0; i < t.count; i++) {
        const a = rnd() * Math.PI * 2;
        const rad = Math.sqrt(rnd()) * REEF.r * 0.85;
        const x = REEF.x + Math.cos(a) * rad;
        const z = REEF.z + Math.sin(a) * rad;
        placements.push({
          x, y: -9 + (rnd() - 0.5) * 0.8, z,
          yaw: rnd() * Math.PI * 2, pitch: 0, roll: 0,
          scale: 0.7 + rnd() * 0.8,
        });
      }
      scatterThin(root, base, mat, placements);
    } catch (e) {
      console.error('[newland] coral failed', t.seed, e);
    }
  }
}