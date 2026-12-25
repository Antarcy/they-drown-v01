// They Drown — Babylon vC world: starter islands, streamed rocks (THIN INSTANCES,
// preallocated buffers), rounded-triangle border, safe-zone arcs.
// Port of client/js/world.js. vC perf: rocks + foam rings are one draw call each
// via thin instances; streamRocks is called on a 500 ms cadence by main.js.
//
// M1 home-port pass: island 0 (Crownhold, the starter home port) is rebuilt as a
// ring-shaped harbor island — a lathe-built land ring with a central lagoon the
// ship docks inside, sand beach band, grassy/rocky crest, foam edges, a wooden
// pier with cannons, and CC0 GLB props (hideout, lighthouse, palms, boulders,
// flag, chest) cloned from the shared asset templates. Other islands keep the
// old cone placeholder until their own M1 pass.
//
// M5 world pass: (a) home-port lathe polish — spline-densified profile,
// tessellation 168, smooth recomputed normals, per-vertex colors; (b) baked
// island GLBs (assets/models/islands/island-<idx>.glb, LOD0/1/2 nodes) load
// fire-and-forget per island and replace the cone placeholder on success —
// missing GLBs keep the cone. Island 0 is never replaced.
import { MAP, ISLANDS, VERTS, rocks } from '/shared/world.js';
import { spawnAsset, assetBounds, loadIslandGLB } from './models.js';

export function buildWorld(scene, opts = {}) {
  // M7B (directive §7): floating render origin. Island roots are parented to
  // originRoot (absolute float64 .position, float32-exact world matrices); rock/
  // foam thin-instance matrices are built in render space (absolute − origin)
  // because instance matrices live in float32 GPU buffers. origin is main.js's
  // live {x,z} object (mutated in place on rebase); rebase() rebuilds the buffers.
  const originRoot = opts.originRoot || null;
  const origin = opts.origin || { x: 0, z: 0 };
  // --- starter islands: rock cone + green top + sand ring (flat-shaded) ---
  const rockMat = new BABYLON.StandardMaterial('islRock', scene);
  rockMat.diffuseColor = BABYLON.Color3.FromHexString('#8a8f94');
  rockMat.specularColor = BABYLON.Color3.Black();
  const grassMat = new BABYLON.StandardMaterial('islGrass', scene);
  grassMat.diffuseColor = BABYLON.Color3.FromHexString('#4d8f3f');
  grassMat.specularColor = BABYLON.Color3.Black();
  const sandMat = new BABYLON.StandardMaterial('islSand', scene);
  sandMat.diffuseColor = BABYLON.Color3.FromHexString('#c2b280');
  sandMat.specularColor = BABYLON.Color3.Black();

  // M5: baked-island registry — filled as island-<idx>.glb files load in.
  // LOD switching rides the existing streamRocks 500 ms cadence (no second
  // per-frame loop): LOD0 < 500 m, LOD1 < 1500 m, LOD2 beyond.
  const bakedIslands = []; // { lods: Mesh[], x, z }
  function updateIslandLODs(camPos) {
    // M7B: camPos arrives render-space (camera.position is rebased) — compare
    // against the ABSOLUTE island registry coords by adding the origin back.
    const ax = camPos.x + origin.x, az = camPos.z + origin.z;
    for (const b of bakedIslands) {
      const d = Math.hypot(ax - b.x, az - b.z);
      const want = d < 500 ? 0 : d < 1500 ? 1 : 2;
      for (let i = 0; i < b.lods.length; i++) {
        const m = b.lods[i];
        if (m && m.isEnabled() !== (i === want)) m.setEnabled(i === want);
      }
    }
  }

  // Fire-and-forget baked island load: the cone placeholder stays visible
  // until the GLB actually arrives, then the cone is hidden. Missing file,
  // failed fetch, or a malformed GLB all fall back silently (cone stays).
  const tryBakedIsland = async (idx, isl, coneGroup) => {
    const res = await loadIslandGLB(scene, idx);
    if (!res) return; // no baked asset — keep the cone placeholder
    try {
      const root = new BABYLON.TransformNode(`islBaked_${idx}`, scene);
      if (originRoot) root.parent = originRoot; // M7B: absolute .position under the render origin
      const lods = [];
      for (const n of ['LOD0', 'LOD1', 'LOD2']) {
        const m = res.meshes.find((mm) => mm.name === n)
          || res.meshes.find((mm) => new RegExp(`^${n}([_\\d]|$)`).test(mm.name));
        if (m) { m.parent = root; lods.push(m); }
      }
      if (!lods.length) { root.dispose(); return; }
      // radius check: baker targets isl.r, but verify LOD0's max radial extent
      // and rescale when off by more than 5% (measure at the origin first)
      const lod0 = lods[0];
      lod0.computeWorldMatrix(true);
      const vp = lod0.getVerticesData(BABYLON.VertexBuffer.PositionKind);
      let maxR = 0;
      if (vp) {
        for (let i = 0; i < vp.length; i += 3) {
          const rr = Math.hypot(vp[i], vp[i + 2]);
          if (rr > maxR) maxR = rr;
        }
      }
      if (maxR > 0.001 && Math.abs(maxR - isl.r) / isl.r > 0.05) {
        root.scaling.setAll(isl.r / maxR);
      }
      root.position.set(isl.x, 0, isl.z); // waterline y=0 per the baker contract
      for (let i = 1; i < lods.length; i++) lods[i].setEnabled(false); // LOD0 until first update
      bakedIslands.push({ lods, x: isl.x, z: isl.z });
      coneGroup.setEnabled(false); // baked island replaces the placeholder
      // M5 shoreline foam: the FFT depth renderer only sees meshes in its
      // renderList, which main.js seeds at startup (before these GLBs arrive).
      // Rename the LOD meshes so they match the /^(isl…)/ filter (catches any
      // island that finished loading before that seed), then announce them so
      // main.js can push the late ones in. LOD switching holds object refs, so
      // renaming here is safe.
      for (const m of lods) m.name = `islBaked_${idx}_${m.name}`;
      window.dispatchEvent(new CustomEvent('td-island-loaded', { detail: { meshes: lods } }));
      console.log(`[world] baked island ${idx} (${isl.name}) loaded — ${lods.length} LODs`);
    } catch (e) {
      console.warn(`[world] island-${idx}.glb malformed — keeping cone placeholder`, e);
    }
  };

  // M5: islands-baked.json is metadata only (positions/radii must match the
  // ISLANDS registry anyway) — fetch it for names/biome logging; a failed
  // fetch changes nothing (the cone/baked path above never needs it).
  fetch('/shared/islands-baked.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && Array.isArray(j.islands)) {
        console.log(`[world] islands-baked.json v${j.version} — ${j.islands.length} islands`);
      }
    })
    .catch(() => { /* not baked yet — fallback path is the default */ });

  ISLANDS.forEach((isl, idx) => {
    if (idx === 0) { buildHomePort(scene, isl, originRoot); return; } // M1: proper home port — never replaced
    const g = buildConeIsland(scene, isl, rockMat, grassMat, sandMat);
    if (originRoot) g.parent = originRoot; // M7B
    tryBakedIsland(idx, isl, g); // fire-and-forget; cone shows until/unless the GLB loads
  });

  // --- rocks: ONE mesh, thin instances, chunk-streamed (only near-player rocks drawn) ---
  const R = rocks();
  const rockBase = BABYLON.MeshBuilder.CreateCylinder('rockBase', {
    diameterTop: 0, diameterBottom: 2, height: 2.2, tessellation: 6,
  }, scene);
  rockBase.bakeTransformIntoVertices(BABYLON.Matrix.Translation(0, 0.6, 0)); // sink 0.5 under waterline
  rockBase.material = rockMat;
  rockBase.isPickable = false;
  rockBase.alwaysSelectAsActiveMesh = true;
  const rockBuf = new Float32Array(R.length * 16); // preallocated — no per-frame allocs
  rockBase.thinInstanceSetBuffer('matrix', rockBuf, 16, false);
  rockBase.thinInstanceCount = 0;

  // foam rings: flattened torus, thin instances (Babylon has no ring primitive)
  const foamBase = BABYLON.MeshBuilder.CreateTorus('foamBase', {
    diameter: 2.4, thickness: 0.6, tessellation: 16,
  }, scene);
  foamBase.bakeTransformIntoVertices(BABYLON.Matrix.Scaling(1, 0.06, 1));
  const foamMat = new BABYLON.StandardMaterial('foamMat', scene);
  foamMat.emissiveColor = BABYLON.Color3.FromHexString('#f2f6fa');
  foamMat.disableLighting = true;
  foamMat.alpha = 0.55;
  foamBase.material = foamMat;
  foamBase.isPickable = false;
  foamBase.alwaysSelectAsActiveMesh = true;
  const foamBuf = new Float32Array(R.length * 16);
  foamBase.thinInstanceSetBuffer('matrix', foamBuf, 16, false);
  foamBase.thinInstanceCount = 0;

  const mRock = BABYLON.Matrix.Identity();
  const mFoam = BABYLON.Matrix.Identity();
  let lastRockP = { px: 0, pz: 0 }; // M7B: remember the stream centre for rebase()
  function streamRocks(px, pz) {
    // M7B: px/pz are ABSOLUTE (main.js passes the ship's absolute position);
    // instance matrices are built in RENDER space because thin-instance buffers
    // are float32 GPU data — absolute coords at 780 km would quantise to ~6 cm.
    lastRockP.px = px; lastRockP.pz = pz;
    const ox = origin.x, oz = origin.z;
    const lim = 700; // render radius ~3 chunks
    let n = 0;
    for (const r of R) {
      if (Math.abs(r.x - px) > lim || Math.abs(r.z - pz) > lim) continue;
      BABYLON.Matrix.ScalingToRef(r.r, r.r, r.r, mRock);
      mRock.setTranslationFromFloats(r.x - ox, 0, r.z - oz);
      rockBuf.set(mRock.asArray(), n * 16);
      BABYLON.Matrix.ScalingToRef(r.r * 0.9, 1, r.r * 0.9, mFoam);
      mFoam.setTranslationFromFloats(r.x - ox, 0.3, r.z - oz);
      foamBuf.set(mFoam.asArray(), n * 16);
      n++;
    }
    rockBase.thinInstanceCount = n;
    foamBase.thinInstanceCount = n;
    if (n > 0) {
      rockBase.thinInstanceBufferUpdated('matrix');
      foamBase.thinInstanceBufferUpdated('matrix');
    }
    // M5: baked-island LOD switching rides this same 500 ms cadence
    if (bakedIslands.length) {
      const cam = scene.activeCamera;
      if (cam) updateIslandLODs(cam.position);
    }
  }
  // M7B: main.js calls this right after a render-origin rebase — the rock/foam
  // thin-instance buffers hold render-space matrices, so they must be rebuilt
  // against the new origin immediately (next 500 ms cadence would pop them).
  function rebase() { streamRocks(lastRockP.px, lastRockP.pz); }

  // --- rounded-triangle border (like the drawing): arcs at corners + straight edges ---
  const pts = [];
  const CR = 500; // corner rounding radius
  for (let i = 0; i < 3; i++) {
    const v = VERTS[i], nv = VERTS[(i + 1) % 3];
    const dIn = norm(sub(v, VERTS[(i + 2) % 3]));   // toward v from prev corner
    const dOut = norm(sub(nv, v));                   // toward next corner
    const p1 = { x: v.x - dIn.x * CR, z: v.z - dIn.z * CR };
    const p2 = { x: v.x + dOut.x * CR, z: v.z + dOut.z * CR };
    const a1 = Math.atan2(p1.z - v.z, p1.x - v.x);
    const a2 = Math.atan2(p2.z - v.z, p2.x - v.x);
    let sweep = a2 - a1;
    while (sweep > Math.PI) sweep -= Math.PI * 2;
    while (sweep < -Math.PI) sweep += Math.PI * 2;
    for (let k = 0; k <= 12; k++) {
      const a = a1 + (sweep * k) / 12;
      pts.push(new BABYLON.Vector3(v.x + Math.cos(a) * CR, 1.5, v.z + Math.sin(a) * CR));
    }
    const n1 = { x: v.x + dOut.x * CR, z: v.z + dOut.z * CR };
    const p3 = { x: nv.x - norm(sub(v, nv)).x * CR, z: nv.z - norm(sub(v, nv)).z * CR };
    for (let k = 1; k <= 24; k++) pts.push(new BABYLON.Vector3(n1.x + (p3.x - n1.x) * k / 24, 1.5, n1.z + (p3.z - n1.z) * k / 24));
  }
  const border = BABYLON.MeshBuilder.CreateLines('border', { points: pts }, scene);
  border.color = BABYLON.Color3.FromHexString('#8a1a1a');
  border.alpha = 0.9;
  border.isPickable = false;
  // M1 fix: the dark-red world-edge wireframe read as a debug artifact — its far
  // edges streaked across the sea/horizon from the home port (LinesMesh ignores
  // fog, same problem as the removed L0/L1 lines). The boundary is already shown
  // on the M chart (map.js) and enforced by the server (zoneAt layer 0), so the
  // 3D line is redundant. Kept in the scene graph but disabled; re-enable only
  // behind a debug flag if a world-edge indicator is ever wanted.
  border.setEnabled(false);

  // M1 visual pass: the whisper-faint white L0/L1 boundary line was removed —
  // LinesMesh ignores scene fog, so at distance it read as a debug artifact
  // streaking across the horizon (see docs/shots/baseline-03-horizon.png).
  // Zone messaging stays on the HUD badge, zone toasts and the chart map.

  // ?cam=1 — M1 screenshot vantage over the home port (verification aid).
  // M5 extension: ?cam=port&idx=N frames trade-port island N instead (default
  // idx 4) so baked-island GLBs can be screenshotted. Registered on
  // onBeforeRender so it wins over main.js's follow-cam write (the loop sets
  // the camera, then scene.render() fires this observable).
  const camQ = new URLSearchParams(location.search);
  if (camQ.has('cam')) {
    const portMode = camQ.get('cam') === 'port';
    const portIdx = Math.min(ISLANDS.length - 1,
      Math.max(1, parseInt(camQ.get('idx') || '4', 10) || 4));
    scene.onBeforeRenderObservable.add(() => {
      const cam = scene.activeCamera;
      if (!cam) return;
      // M7B: the camera lives in render space — subtract the origin from the
      // absolute island coords so the vantage still frames the island.
      const ox = origin.x, oz = origin.z;
      if (portMode) {
        const h = ISLANDS[portIdx];
        const d = Math.max(220, h.r * 2.6); // frame the whole island
        cam.position.set(h.x - d - ox, d * 0.5, h.z - d - oz);
        cam.setTarget(new BABYLON.Vector3(h.x - ox, 8, h.z - oz));
      } else {
        const h = ISLANDS[0];
        cam.position.set(h.x - 165 - ox, 58, h.z - 185 - oz);
        cam.setTarget(new BABYLON.Vector3(h.x + 10 - ox, 6, h.z + 10 - oz));
      }
    });
  }

  return { streamRocks, rebase };
}

const sub = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const norm = (a) => { const l = Math.hypot(a.x, a.z) || 1; return { x: a.x / l, z: a.z / l }; };

// ============================================================================
// M1 HOME PORT — island 0 "Crownhold" rebuilt as a ring harbor island.
//
// The ship spawns/docks at the island CENTER (devui sanctuary excursion parks
// it at (0,-7380) and the follow cam sits ~80 m behind at y=30), so the island
// is a LAND RING around a central lagoon: the ship sits in open water inside,
// the camera looks across the lagoon at beach → grassy crest → props, with the
// far arc of the island framing the shot. Gameplay footprint is unchanged:
// position/radius still come from the ISLANDS registry (server docking is
// distance-based, so nothing else needs to know about the new shape).
//
// Terrain: one CreateLathe ring (vertex-colored sand/grass/rock by height,
// jittered + SMOOTH-shaded — M5 polish: spline-densified profile, tess 168,
// recomputed normals). Props: CC0 GLBs cloned from models.js templates
// (shared geometry/materials — cheap). Pier: a few boxes/cylinders.
// ============================================================================

// Ring profile [radius, height] — inner lagoon wall, beach, crest, outer slope.
// Outer waterline lands at r≈147, inner at r≈53 (registry radius is 150).
// Wide sand beach band (r 53→64) + broad low crest so props sit naturally.
const RING_PROFILE = [
  [26, -7], [44, -3], [53, 0.8], [64, 3.6], [74, 8], [88, 11.5],
  [102, 12.5], [116, 11], [130, 7.5], [141, 3], [150, -2.5], [158, -7],
];

// M5 lathe polish: densify the 12-point ring profile with a Catmull-Rom spline
// so the lathe shape has ~56 smooth points instead of 12 straight chords —
// removes the vertical faceting between control points while keeping the exact
// silhouette (the spline interpolates every control point). Endpoints clamp to
// the first/last control point so the curve starts/ends exactly on the profile.
function catmullRomSubdivide(pts, perSeg = 5) {
  const P = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [r0, y0] = P(i - 1), [r1, y1] = P(i), [r2, y2] = P(i + 1), [r3, y3] = P(i + 2);
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * r1 + (-r0 + r2) * t + (2 * r0 - 5 * r1 + 4 * r2 - r3) * t2 + (-r0 + 3 * r1 - 3 * r2 + r3) * t3),
        0.5 * (2 * y1 + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (-y0 + 3 * y1 - 3 * y2 + y3) * t3),
      ]);
    }
  }
  out.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
  return out; // 11 segments × 5 + endpoint = 56 points
}

function profileY(r) {
  if (r <= RING_PROFILE[0][0]) return RING_PROFILE[0][1];
  for (let i = 1; i < RING_PROFILE.length; i++) {
    if (r <= RING_PROFILE[i][0]) {
      const [r0, y0] = RING_PROFILE[i - 1], [r1, y1] = RING_PROFILE[i];
      return y0 + ((y1 - y0) * (r - r0)) / (r1 - r0);
    }
  }
  return RING_PROFILE[RING_PROFILE.length - 1][1];
}

// deterministic per-island jitter so reloads look identical
function makeRnd(seed) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

// Cone placeholder island (rock cone + green top + sand ring, flat-shaded) —
// unchanged M1 look, extracted from buildWorld so the M5 baked-island loader
// can hide it (setEnabled(false)) once island-<idx>.glb arrives.
function buildConeIsland(scene, isl, rockMat, grassMat, sandMat) {
  const g = new BABYLON.TransformNode('isl', scene);
  // rock cone: Three CylinderGeometry(r*0.55, r, 26, 9, 3) -> Babylon diameters
  const rock = BABYLON.MeshBuilder.CreateCylinder('islRockM', {
    diameterTop: isl.r * 0.55 * 2, diameterBottom: isl.r * 2, height: 26,
    tessellation: 9, subdivisions: 3,
  }, scene);
  rock.position.y = 8;
  // jitter for rocky look (same recipe as the Three client)
  const pos = rock.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] += (Math.random() - 0.5) * 6;
      pos[i + 1] += (Math.random() - 0.5) * 3;
      pos[i + 2] += (Math.random() - 0.5) * 6;
    }
    rock.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
  }
  rock.convertToFlatShadedMesh(); // vC stylized flat shading
  rock.material = rockMat;
  rock.parent = g;

  const top = BABYLON.MeshBuilder.CreateCylinder('islTop', {
    diameterTop: isl.r * 0.42 * 2, diameterBottom: isl.r * 0.62 * 2, height: 8, tessellation: 9,
  }, scene);
  top.position.y = 24;
  top.convertToFlatShadedMesh();
  top.material = grassMat;
  top.parent = g;

  const sand = BABYLON.MeshBuilder.CreateCylinder('islSandM', {
    diameterTop: isl.r * 1.05 * 2, diameterBottom: isl.r * 1.12 * 2, height: 1.6, tessellation: 12,
  }, scene);
  sand.position.y = 0.4;
  sand.material = sandMat;
  sand.parent = g;

  g.position.set(isl.x, 0, isl.z);
  return g;
}

function buildHomePort(scene, isl, originRoot) {
  const g = new BABYLON.TransformNode('homePort', scene);
  g.position.set(isl.x, 0, isl.z);
  if (originRoot) g.parent = originRoot; // M7B: absolute .position under the render origin
  const rnd = makeRnd(987654321);

  // --- terrain ring: lathe + jitter + SMOOTH normals + height-banded vertex colors ---
  // M5 lathe polish: the 12-point profile is spline-densified to 56 points and
  // the tessellation raised 84 → 168, so the ring no longer reads faceted from
  // the ?cam=1 vantage. Normals are recomputed over the shared (jittered)
  // vertices instead of convertToFlatShadedMesh() — the jitter still gives the
  // rocky silhouette, but the shading is smooth.
  const shapePts = catmullRomSubdivide(RING_PROFILE, 5);
  const shape = shapePts.map(([r, y]) => new BABYLON.Vector3(r, y, 0));
  const ring = BABYLON.MeshBuilder.CreateLathe('homeRing', {
    shape, tessellation: 168, sideOrientation: BABYLON.Mesh.DOUBLESIDE,
  }, scene);
  // jitter: radial + vertical noise, damped near the waterline so the foam
  // edge still reads as a clean shoreline
  const pos = ring.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const rr = Math.hypot(x, z) || 1;
    const damp = Math.min(1, Math.max(0.15, Math.abs(y) / 4)); // ~0 at waterline
    const jr = (rnd() - 0.5) * 8 * damp;
    pos[i] = x + (x / rr) * jr;
    pos[i + 1] = y + (rnd() - 0.5) * 3.4 * damp;
    pos[i + 2] = z + (z / rr) * jr;
  }
  ring.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
  // smooth normals over the final (jittered) positions — replaces flat shading
  const nrm = ring.getVerticesData(BABYLON.VertexBuffer.NormalKind);
  BABYLON.VertexData.ComputeNormals(pos, ring.getIndices(), nrm);
  ring.updateVerticesData(BABYLON.VertexBuffer.NormalKind, nrm);

  // vertex colors (per-vertex now that vertices are shared): sand below the
  // surf line, grass on the crest, rock on the steep inner lagoon wall + random
  // cliff patches. Subtle per-vertex tint variation instead of per-face.
  const p2 = ring.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  const cols = new Float32Array((p2.length / 3) * 4);
  const C_SAND = [0.87, 0.80, 0.56], C_GRASS = [0.26, 0.50, 0.22],
        C_GRASS2 = [0.45, 0.64, 0.30], C_ROCK = [0.50, 0.48, 0.45];
  for (let i = 0, c = 0; i < p2.length; i += 3, c += 4) {
    const x = p2[i], y = p2[i + 1], z = p2[i + 2];
    const rr = Math.hypot(x, z);
    const n = rnd();
    let col;
    if (y < 3.0) col = C_SAND;                          // beach / surf band
    else if (y < 6.5) {                                 // beach → grass blend
      const t = (y - 3.0) / 3.5;
      col = [C_SAND[0] + (C_GRASS[0] - C_SAND[0]) * t,
             C_SAND[1] + (C_GRASS[1] - C_SAND[1]) * t,
             C_SAND[2] + (C_GRASS[2] - C_SAND[2]) * t];
    } else if (rr < 70 && n < 0.5) col = C_ROCK;        // inner lagoon cliff wall
    else if (rr > 122 && n < 0.35) col = C_ROCK;        // rocky outer shoulder
    else col = n < 0.5 ? C_GRASS : C_GRASS2;
    const v = 0.92 + rnd() * 0.16; // subtle per-vertex tint variation
    cols[c] = col[0] * v; cols[c + 1] = col[1] * v; cols[c + 2] = col[2] * v; cols[c + 3] = 1;
  }
  ring.setVerticesData(BABYLON.VertexBuffer.ColorKind, cols);
  const ringMat = new BABYLON.StandardMaterial('homeRingMat', scene);
  ringMat.diffuseColor = BABYLON.Color3.White(); // vertex colors multiply this
  ringMat.specularColor = BABYLON.Color3.Black();
  ring.material = ringMat;
  ring.parent = g;

  // --- foam edges: thin flattened tori at the outer + inner waterlines ---
  const foamMat = new BABYLON.StandardMaterial('homeFoam', scene);
  foamMat.emissiveColor = BABYLON.Color3.FromHexString('#f2f6fa');
  foamMat.disableLighting = true;
  foamMat.alpha = 0.5;
  for (const [fr, ft] of [[147, 5], [56, 3]]) {
    const foam = BABYLON.MeshBuilder.CreateTorus('homeFoamR', {
      diameter: fr * 2, thickness: ft, tessellation: 64,
    }, scene);
    foam.bakeTransformIntoVertices(BABYLON.Matrix.Scaling(1, 0.05, 1));
    foam.position.y = 0.35;
    foam.material = foamMat;
    foam.isPickable = false;
    foam.parent = g;
  }

  // --- wooden pier: deck + posts + end platform, reaching from the inner
  //     beach toward the lagoon center (stops short of the docked ship) ---
  const woodMat = new BABYLON.StandardMaterial('dockWood', scene);
  woodMat.diffuseColor = BABYLON.Color3.FromHexString('#7a5230');
  woodMat.specularColor = new BABYLON.Color3(0.05, 0.04, 0.03);
  const woodDark = new BABYLON.StandardMaterial('dockWoodDark', scene);
  woodDark.diffuseColor = BABYLON.Color3.FromHexString('#5c3d22');
  woodDark.specularColor = BABYLON.Color3.Black();

  const dock = new BABYLON.TransformNode('dock', scene);
  dock.parent = g;
  dock.rotation.y = 1.85; // ~106° — east side of the lagoon, in frame
  const deck = BABYLON.MeshBuilder.CreateBox('dockDeck', { width: 5, height: 0.5, depth: 38 }, scene);
  deck.position.set(0, 1.7, 44); // spans r≈25→63 along the dock axis
  deck.material = woodMat;
  deck.parent = dock;
  const plat = BABYLON.MeshBuilder.CreateBox('dockPlat', { width: 9, height: 0.5, depth: 8 }, scene);
  plat.position.set(0, 1.7, 27);
  plat.material = woodMat;
  plat.parent = dock;
  for (const pz of [25, 33, 41, 49, 57, 62]) {
    for (const px of [-2.2, 2.2]) {
      const post = BABYLON.MeshBuilder.CreateCylinder('dockPost', { diameter: 0.9, height: 7, tessellation: 6 }, scene);
      post.position.set(px, 0.2, pz);
      post.material = woodDark;
      post.parent = dock;
    }
  }
  // railing on the lagoon side
  const rail = BABYLON.MeshBuilder.CreateBox('dockRail', { width: 0.3, height: 0.9, depth: 38 }, scene);
  rail.position.set(-2.4, 2.4, 44);
  rail.material = woodDark;
  rail.parent = dock;

  // --- GLB props (async clones of cached templates; failures are non-fatal) ---
  // Fallback materials for GLB sub-nodes shipped without materials (e.g. the
  // hideout's dckPost/dckSail dock nodes) — untextured nodes would otherwise
  // render as black silhouettes against the sky.
  const fbWood = new BABYLON.StandardMaterial('propWoodFB', scene);
  fbWood.diffuseColor = BABYLON.Color3.FromHexString('#7a5230');
  fbWood.specularColor = BABYLON.Color3.Black();
  const fbCanvas = new BABYLON.StandardMaterial('propCanvasFB', scene);
  fbCanvas.diffuseColor = BABYLON.Color3.FromHexString('#d8d2c4');
  fbCanvas.specularColor = BABYLON.Color3.Black();

  // placeProp: spawn → measure → scale to targetH → sit the base on groundY.
  // opts: { groundY } override terrain height; { parent, local:{x,z}, baseY,
  // rotY } place relative to another node (e.g. the pier) instead of the ring.
  const placeProp = async (name, a, r, targetH, opts = {}) => {
    try {
      const root = await spawnAsset(scene, name, {});
      // models.js freezes template bounding info (doNotSyncBoundingInfo) for
      // perf; clones inherit the flag and keep stale bounds at the origin, so
      // frustum culling hides them at the island (and shows them as black
      // spikes at the map centre under other cameras). Re-enable syncing and
      // give material-less sub-nodes a sane fallback.
      for (const m of root.getChildMeshes()) {
        m.doNotSyncBoundingInfo = false;
        m.computeWorldMatrix(true);
        if (!m.material) m.material = /sail|canvas|flag|cloth/i.test(m.name) ? fbCanvas : fbWood;
      }
      const b = assetBounds(root);
      const s = targetH / Math.max(0.001, b.max.y - b.min.y);
      root.scaling.setAll(s);
      if (opts.parent) {
        root.parent = opts.parent;
        root.position.set(opts.local.x, opts.baseY - b.min.y * s, opts.local.z);
        if (opts.rotY !== undefined) root.rotation.y = opts.rotY;
      } else {
        const gy = opts.groundY !== undefined ? opts.groundY : profileY(r);
        root.position.set(Math.sin(a) * r, gy - b.min.y * s, Math.cos(a) * r);
        root.rotation.y = opts.faceCenter ? a + Math.PI : (opts.rotY ?? rnd() * Math.PI * 2);
        root.parent = g;
      }
      return root;
    } catch (e) { console.warn('[world] prop failed:', name, e); return null; }
  };

  // hideout on the far crest (camera looks +Z across the lagoon), lighthouse
  // on a rocky point far-left, both facing the water
  placeProp('pirate-island-hideout', 0.45, 96, 17, { faceCenter: true });
  placeProp('abandoned-lighthouse', -0.85, 120, 21, { faceCenter: true });
  placeProp('pirate-flag', 0.62, 86, 6, {});
  placeProp('wooden-treasure-chest', 0.28, 78, 1.3, {});
  // palms scattered along the crest + a couple on the beach
  const PALMS = [
    [0.15, 64, 8], [0.9, 70, 9.5], [1.5, 88, 7.5], [2.3, 100, 10],
    [3.0, 76, 8.5], [3.7, 112, 9], [4.4, 66, 7], [5.1, 92, 10.5], [5.8, 120, 8],
  ];
  for (const [a, r, h] of PALMS) placeProp('palm-tree', a, r, h, {});
  // boulders: some on the crest, some half-buried at the waterline
  placeProp('limestone-boulder', 1.2, 58, 3.5, { groundY: 0 });
  placeProp('weathered-boulder', 2.8, 57, 2.8, { groundY: 0 });
  placeProp('limestone-boulder', 4.9, 132, 5, {});
  placeProp('weathered-boulder', 0.05, 128, 4, {});
  // two cannons on the pier platform, muzzles toward the lagoon/ship
  for (const px of [-2.6, 2.6]) {
    placeProp('ship-cannon', 0, 0, 1.5, {
      parent: dock, local: { x: px, z: 27 }, baseY: 1.95, rotY: Math.PI,
    });
  }
}