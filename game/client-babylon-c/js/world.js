// They Drown — Babylon vC world: starter islands, streamed rocks (THIN INSTANCES,
// preallocated buffers), rounded-triangle border, safe-zone arcs.
// Port of client/js/world.js. vC perf: rocks + foam rings are one draw call each
// via thin instances; streamRocks is called on a 500 ms cadence by main.js.
//
// M1 home-port pass: island 0 (Crownhold, the starter home port) is rebuilt as a
// ring-shaped harbor island — a lathe-built land ring with a central lagoon the
// ship docks inside, sand beach band, grassy/rocky crest, foam edges, a wooden
// pier with cannons, and CC0 GLB props (hideout, lighthouse, palms, boulders,
// flag, chest) cloned from the shared asset templates.
//
// M7 island models: islands 1–12 render from authored GLBs (island-<idx>.glb in
// assets/models/full), scaled so the horizontal extent matches the registry
// radius (docking is distance-based, so the visual footprint must match isl.r).
// The procedural cone stays as a fallback if a model fails to load (?q=lite).
import { MAP, ISLANDS, VERTS, rocks } from '/shared/world.js';
import { spawnAsset, loadAsset, assetBounds } from './models.js';

export function buildWorld(scene) {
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

  ISLANDS.forEach((isl, idx) => {
    if (idx === 0) { buildHomePort(scene, isl); return; } // M1: proper home port
    // M7: islands 1–12 use authored GLB island models, scaled to the registry
    // radius; the procedural cone (buildConeIsland) is the load-failure fallback.
    loadIslandModel(scene, isl, idx, { rockMat, grassMat, sandMat });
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
  function streamRocks(px, pz) {
    const lim = 700; // render radius ~3 chunks
    let n = 0;
    for (const r of R) {
      if (Math.abs(r.x - px) > lim || Math.abs(r.z - pz) > lim) continue;
      BABYLON.Matrix.ScalingToRef(r.r, r.r, r.r, mRock);
      mRock.setTranslationFromFloats(r.x, 0, r.z);
      rockBuf.set(mRock.asArray(), n * 16);
      BABYLON.Matrix.ScalingToRef(r.r * 0.9, 1, r.r * 0.9, mFoam);
      mFoam.setTranslationFromFloats(r.x, 0.3, r.z);
      foamBuf.set(mFoam.asArray(), n * 16);
      n++;
    }
    rockBase.thinInstanceCount = n;
    foamBase.thinInstanceCount = n;
    if (n > 0) {
      rockBase.thinInstanceBufferUpdated('matrix');
      foamBase.thinInstanceBufferUpdated('matrix');
    }
  }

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

  // M1 visual pass: the whisper-faint white L0/L1 boundary line was removed —
  // LinesMesh ignores scene fog, so at distance it read as a debug artifact
  // streaking across the horizon (see docs/shots/baseline-03-horizon.png).
  // Zone messaging stays on the HUD badge, zone toasts and the chart map.

  // ?cam=1 — M1 screenshot vantage over the home port (verification aid).
  // Registered on onBeforeRender so it wins over main.js's follow-cam write
  // (the loop sets the camera, then scene.render() fires this observable).
  if (new URLSearchParams(location.search).has('cam')) {
    scene.onBeforeRenderObservable.add(() => {
      const cam = scene.activeCamera;
      if (!cam) return;
      const h = ISLANDS[0];
      cam.position.set(h.x - 165, 58, h.z - 185);
      cam.setTarget(new BABYLON.Vector3(h.x + 10, 6, h.z + 10));
    });
  }

  return { streamRocks };
}

const sub = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const norm = (a) => { const l = Math.hypot(a.x, a.z) || 1; return { x: a.x / l, z: a.z / l }; };

// Procedural placeholder island (rock cone + grass top + sand ring, flat-shaded)
// — the pre-M7 look, kept as a fallback when an authored island GLB is missing
// (e.g. ?q=lite, where only the full-quality pack ships).
function buildConeIsland(scene, isl, mats) {
  const g = new BABYLON.TransformNode('isl', scene);
  const rock = BABYLON.MeshBuilder.CreateCylinder('islRockM', {
    diameterTop: isl.r * 0.55 * 2, diameterBottom: isl.r * 2, height: 26,
    tessellation: 9, subdivisions: 3,
  }, scene);
  rock.position.y = 8;
  const pos = rock.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] += (Math.random() - 0.5) * 6;
      pos[i + 1] += (Math.random() - 0.5) * 3;
      pos[i + 2] += (Math.random() - 0.5) * 6;
    }
    rock.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
  }
  rock.convertToFlatShadedMesh();
  rock.material = mats.rockMat;
  rock.parent = g;

  const top = BABYLON.MeshBuilder.CreateCylinder('islTop', {
    diameterTop: isl.r * 0.42 * 2, diameterBottom: isl.r * 0.62 * 2, height: 8, tessellation: 9,
  }, scene);
  top.position.y = 24;
  top.convertToFlatShadedMesh();
  top.material = mats.grassMat;
  top.parent = g;

  const sand = BABYLON.MeshBuilder.CreateCylinder('islSandM', {
    diameterTop: isl.r * 1.05 * 2, diameterBottom: isl.r * 1.12 * 2, height: 1.6, tessellation: 12,
  }, scene);
  sand.position.y = 0.4;
  sand.material = mats.sandMat;
  sand.parent = g;

  g.position.set(isl.x, 0, isl.z);
}

// M7 island model: load island-<idx>.glb, scale it so the widest horizontal
// extent equals the registry diameter (2·isl.r — docking is distance-based, so
// the visual footprint must match the gameplay radius), center it on the
// registry position, and keep the waterline at y=0 (models.js convention: the
// origin sits at the base/waterline). Falls back to the procedural cone on any
// failure (missing file, ?q=lite, …).
async function loadIslandModel(scene, isl, idx, mats) {
  const name = `island-${idx}`;
  try {
    const root = await spawnAsset(scene, name, {});
    // models.js freezes template bounding info for perf; clones inherit the flag
    // and keep stale bounds at the origin (frustum culling would hide them at
    // the island). Re-enable syncing + enable meshes — same fix as placeProp.
    for (const m of root.getChildMeshes()) {
      m.doNotSyncBoundingInfo = false;
      m.computeWorldMatrix(true);
      m.setEnabled(true);
    }
    // Park the cached template so it doesn't ghost-render at the map origin.
    (await loadAsset(scene, name)).setEnabled(false);
    const b = assetBounds(root); // native bounds (root at origin, scale = 1)
    const halfW = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    const s = isl.r / Math.max(0.001, halfW);
    root.scaling.setAll(s);
    // Center the scaled model on the registry position (scaled center = native
    // center × s); the waterline stays at y=0.
    root.position.set(
      isl.x - ((b.max.x + b.min.x) / 2) * s,
      0,
      isl.z - ((b.max.z + b.min.z) / 2) * s,
    );
  } catch (e) {
    console.warn(`[world] ${name}.glb failed to load — cone placeholder`, e);
    buildConeIsland(scene, isl, mats);
  }
}

// ============================================================================
// M1 HOME PORT — island 0 "Crownhold" rebuilt as a ring harbor island.
//
// The ship spawns/docks at the island CENTER (devui sanctuary excursion parks
// it at (0,-738000) and the follow cam sits ~80 m behind at y=30), so the island
// is a LAND RING around a central lagoon: the ship sits in open water inside,
// the camera looks across the lagoon at beach → grassy crest → props, with the
// far arc of the island framing the shot. Gameplay footprint is unchanged:
// position/radius still come from the ISLANDS registry (server docking is
// distance-based, so nothing else needs to know about the new shape).
//
// Terrain: one CreateLathe ring (vertex-colored sand/grass/rock by height,
// jittered + flat-shaded). Props: CC0 GLBs cloned from models.js templates
// (shared geometry/materials — cheap). Pier: a few boxes/cylinders.
// ============================================================================

// Ring profile [radius, height] — inner lagoon wall, beach, crest, outer slope.
// Outer waterline lands at r≈147, inner at r≈53 (registry radius is 150).
// Wide sand beach band (r 53→64) + broad low crest so props sit naturally.
const RING_PROFILE = [
  [26, -7], [44, -3], [53, 0.8], [64, 3.6], [74, 8], [88, 11.5],
  [102, 12.5], [116, 11], [130, 7.5], [141, 3], [150, -2.5], [158, -7],
];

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

function buildHomePort(scene, isl) {
  const g = new BABYLON.TransformNode('homePort', scene);
  g.position.set(isl.x, 0, isl.z);
  const rnd = makeRnd(987654321);

  // --- terrain ring: lathe + jitter + flat shade + height-banded vertex colors ---
  const shape = RING_PROFILE.map(([r, y]) => new BABYLON.Vector3(r, y, 0));
  const ring = BABYLON.MeshBuilder.CreateLathe('homeRing', {
    shape, tessellation: 84, sideOrientation: BABYLON.Mesh.DOUBLESIDE,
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
  ring.convertToFlatShadedMesh();

  // vertex colors: sand below the surf line, grass on the crest, rock on the
  // steep inner lagoon wall + random cliff patches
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
    const v = 0.82 + rnd() * 0.36; // per-face tint variation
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

  // --- lagoon water: calm teal disc covering the ring's inner hole ---
  // The FFT ocean grid (camera-following, depth-driven foam shader) shows a
  // white checker artifact inside the ring; this still-water disc hides it and
  // reads as a shallow harbor lagoon. Radial vertex colors: deep teal center →
  // bright aqua rim, alpha fading over the last 20% so beach + foam blend in.
  const lago = BABYLON.MeshBuilder.CreateDisc('homeLagoon', {
    radius: 56, tessellation: 72,
  }, scene);
  lago.rotation.x = Math.PI / 2; // lay flat (normals may face either way)
  lago.position.y = 0.55;
  const lp = lago.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  const lc = new Float32Array((lp.length / 3) * 4);
  for (let i = 0, c = 0; i < lp.length; i += 3, c += 4) {
    const t = Math.min(1, Math.hypot(lp[i], lp[i + 1]) / 56); // disc lies in XY
    lc[c] = 0.07 + 0.30 * t * t;        // R: deep teal → pale aqua
    lc[c + 1] = 0.38 + 0.34 * t;        // G
    lc[c + 2] = 0.44 + 0.26 * t;        // B
    lc[c + 3] = t < 0.8 ? 1 : 1 - ((t - 0.8) / 0.2) * 0.55; // rim fade
  }
  lago.setVerticesData(BABYLON.VertexBuffer.ColorKind, lc);
  lago.hasVertexAlpha = true;
  const lagoMat = new BABYLON.StandardMaterial('homeLagoonMat', scene);
  lagoMat.diffuseColor = BABYLON.Color3.White(); // vertex colors multiply this
  lagoMat.specularColor = new BABYLON.Color3(0.10, 0.12, 0.12);
  lagoMat.specularPower = 96;
  lagoMat.emissiveColor = new BABYLON.Color3(0.02, 0.06, 0.07); // keep it luminous
  lagoMat.backFaceCulling = false;
  lagoMat.twoSidedLighting = true;
  lago.material = lagoMat;
  lago.isPickable = false;
  lago.parent = g;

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
        m.setEnabled(true);
        if (!m.material) m.material = /sail|canvas|flag|cloth/i.test(m.name) ? fbCanvas : fbWood;
      }
      // Park the cached template: loadAsset leaves it enabled at the map
      // origin, so it would ghost-render there (the black dckSail/dckPost
      // spike on the horizon). Clones are independent node trees, so this is
      // safe for later spawns of the same asset.
      (await loadAsset(scene, name)).setEnabled(false);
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