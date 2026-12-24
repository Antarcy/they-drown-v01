// They Drown — Babylon vC world: starter islands, streamed rocks (THIN INSTANCES,
// preallocated buffers), rounded-triangle border, safe-zone arcs.
// Port of client/js/world.js. vC perf: rocks + foam rings are one draw call each
// via thin instances; streamRocks is called on a 500 ms cadence by main.js.
import { MAP, ISLANDS, VERTS, rocks } from '/shared/world.js';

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

  for (const isl of ISLANDS) {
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
  }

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

  // --- safe-zone arcs (green, like the drawing) ---
  for (const isl of ISLANDS) {
    const c = [];
    for (let k = 0; k <= 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      c.push(new BABYLON.Vector3(isl.x + Math.cos(a) * MAP.SAFE_R, 1.2, isl.z + Math.sin(a) * MAP.SAFE_R));
    }
    const arc = BABYLON.MeshBuilder.CreateLines('safeArc', { points: c }, scene);
    arc.color = BABYLON.Color3.FromHexString('#2e8b57');
    arc.alpha = 0.75;
    arc.isPickable = false;
  }

  return { streamRocks };
}

const sub = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const norm = (a) => { const l = Math.hypot(a.x, a.z) || 1; return { x: a.x / l, z: a.z / l }; };