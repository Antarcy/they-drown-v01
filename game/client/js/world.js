// Client world: starter islands, streamed rocks (instanced), rounded-triangle border, safe-zone arcs.
import * as THREE from 'three';
import { MAP, ISLANDS, VERTS, rocks } from '/shared/world.js';

export function buildWorld(scene) {
  // --- starter islands: rock cone + green top + sand ring ---
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.95, flatShading: true });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x4d8f3f, roughness: 0.9, flatShading: true });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0xc2b280, roughness: 1 });
  for (const isl of ISLANDS) {
    const g = new THREE.Group();
    const rock = new THREE.Mesh(new THREE.CylinderGeometry(isl.r * 0.55, isl.r, 26, 9, 3), rockMat);
    rock.position.y = 8;
    // jitter for rocky look
    const pos = rock.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(i, pos.getX(i) + (Math.random() - 0.5) * 6, pos.getY(i) + (Math.random() - 0.5) * 3, pos.getZ(i) + (Math.random() - 0.5) * 6);
    }
    rock.geometry.computeVertexNormals();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(isl.r * 0.42, isl.r * 0.62, 8, 9), grassMat);
    top.position.y = 24;
    const sand = new THREE.Mesh(new THREE.CylinderGeometry(isl.r * 1.05, isl.r * 1.12, 1.6, 12), sandMat);
    sand.position.y = 0.4;
    g.add(sand, rock, top);
    g.position.set(isl.x, 0, isl.z);
    scene.add(g);
  }

  // --- rocks: single InstancedMesh, chunk-streamed (only near-player chunks get matrices) ---
  const R = rocks();
  const rockGeo = new THREE.ConeGeometry(1, 2.2, 6);
  rockGeo.translate(0, 0.6, 0);
  const rockIM = new THREE.InstancedMesh(rockGeo, rockMat, R.length);
  rockIM.count = 0;
  rockIM.frustumCulled = false;
  scene.add(rockIM);
  const foamGeo = new THREE.RingGeometry(0.9, 1.5, 10);
  foamGeo.rotateX(-Math.PI / 2);
  const foamIM = new THREE.InstancedMesh(foamGeo, new THREE.MeshBasicMaterial({ color: 0xf2f6fa, transparent: true, opacity: 0.55 }), R.length);
  foamIM.count = 0;
  foamIM.frustumCulled = false;
  scene.add(foamIM);
  const M = new THREE.Matrix4();
  function streamRocks(px, pz) {
    const lim = 700; // render radius ~3 chunks
    let n = 0;
    for (const r of R) {
      if (Math.abs(r.x - px) > lim || Math.abs(r.z - pz) > lim) continue;
      M.makeScale(r.r, r.r, r.r);
      M.setPosition(r.x, 0, r.z);
      rockIM.setMatrixAt(n, M);
      M.makeScale(r.r * 0.9, 1, r.r * 0.9);
      M.setPosition(r.x, 0.3, r.z);
      foamIM.setMatrixAt(n, M);
      n++;
    }
    rockIM.count = n; foamIM.count = n;
    rockIM.instanceMatrix.needsUpdate = true;
    foamIM.instanceMatrix.needsUpdate = true;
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
      pts.push(new THREE.Vector3(v.x + Math.cos(a) * CR, 1.5, v.z + Math.sin(a) * CR));
    }
    const n1 = { x: v.x + dOut.x * CR, z: v.z + dOut.z * CR };
    const p3 = { x: nv.x - norm(sub(v, nv)).x * CR, z: nv.z - norm(sub(v, nv)).z * CR };
    for (let k = 1; k <= 24; k++) pts.push(new THREE.Vector3(n1.x + (p3.x - n1.x) * k / 24, 1.5, n1.z + (p3.z - n1.z) * k / 24));
  }
  const border = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x8a1a1a, transparent: true, opacity: 0.9 })
  );
  scene.add(border);

  // --- safe-zone arcs (green, like the drawing) ---
  for (const isl of ISLANDS) {
    const c = [];
    for (let k = 0; k <= 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      c.push(new THREE.Vector3(isl.x + Math.cos(a) * MAP.SAFE_R, 1.2, isl.z + Math.sin(a) * MAP.SAFE_R));
    }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(c), new THREE.LineBasicMaterial({ color: 0x2e8b57, transparent: true, opacity: 0.75 })));
  }

  return { streamRocks };
}

const sub = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const add = (a, b) => ({ x: a.x + b.x, z: a.z + b.z });
const scale = (a, s) => ({ x: a.x * s, z: a.z * s });
const norm = (a) => { const l = Math.hypot(a.x, a.z) || 1; return { x: a.x / l, z: a.z / l }; };
function angBetween(p1, v, p2) {
  const a1 = Math.atan2(p1.z - v.z, p1.x - v.x), a2 = Math.atan2(p2.z - v.z, p2.x - v.x);
  let d = a2 - a1;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}