// Sloop builder (top-down readable), remote-ship interpolation, cannonballs.
// If game/client/assets/sloop.glb exists (SoT sloop model, Sketchfab 7439137afa934b89832932cfc8f58d0b,
// CC-BY J.D.Productions), it is loaded and used for every ship; otherwise a procedural
// SoT-style sloop (single mast, wide square sail, top, bowsprit, one cannon per side) is built.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FACTIONS } from '/shared/world.js';

let sloopTpl = null;
function loadGLB(url) {
  return fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).then((buf) => {
    if (!buf) return null;
    return new Promise((res) => {
      new GLTFLoader().parse(buf, '', (gltf) => res(gltf.scene), () => res(null));
    });
  }).catch(() => null);
}
export function preloadSloop() {
  return Promise.all([loadGLB('/client/assets/sloop.glb'), loadGLB('/client/assets/sloop_parts.glb')]).then(([hull, parts]) => {
    if (!hull && !parts) return null;
    const inner = new THREE.Group();
    if (hull) inner.add(hull);
    if (parts) {
      // The parts GLB (furl/sail/yard) is modeled around y=0 with the sail
      // hanging DOWN to y=-5.2. Hoist it to yard height on the mast (masthead
      // is ~11.3) so the sail flies above the deck instead of sitting in the
      // water where the combined-bbox lift used to park it.
      parts.position.y = 8.0;
      inner.add(parts);
    }
    const box = new THREE.Box3().setFromObject(inner);
    const size = box.getSize(new THREE.Vector3());
    inner.scale.setScalar(14 / Math.max(size.x, size.z)); // ship reads ~14 m long
    const b2 = new THREE.Box3().setFromObject(inner);
    const c = b2.getCenter(new THREE.Vector3());
    // Seat the hull with a real draft: keel ~0.35 m under the waterline.
    inner.position.set(-c.x, -0.35 - b2.min.y, -c.z);
    const wrap = new THREE.Group(); wrap.add(inner);
    // Vertex analysis: the hull bow is at -Z (tapers to a point with the
    // bowsprit; mast at z=-1). Rotate 180° so the bow faces game forward +Z.
    wrap.rotation.y = Math.PI;
    sloopTpl = wrap;
    return wrap;
  });
}

export function buildSloop(factionId) {
  if (sloopTpl) return sloopTpl.clone(true);
  const f = FACTIONS[factionId];
  const hullMat = new THREE.MeshStandardMaterial({ color: f.hull, roughness: 0.7 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });
  const sailMat = new THREE.MeshStandardMaterial({ color: f.sail, roughness: 0.9, side: THREE.DoubleSide });
  const accMat = new THREE.MeshStandardMaterial({ color: f.accent, roughness: 0.5, emissive: f.accent, emissiveIntensity: 0.25 });
  const g = new THREE.Group();
  // hull: main body + pointed bow + raised round stern
  const hull = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.0, 12), hullMat);
  hull.position.y = 1.2;
  const bow = new THREE.Mesh(new THREE.ConeGeometry(2.3, 5, 4), hullMat);
  bow.rotation.x = Math.PI / 2; bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 1.2, 8);
  const stern = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.4, 2.2), hullMat);
  stern.position.set(0, 1.5, -6.4);
  // bulwark rails
  const railP = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.7, 12), hullMat); railP.position.set(2.3, 2.5, 0);
  const railS = railP.clone(); railS.position.x = -2.3;
  // faction trim stripes (remember faction at a glance)
  const trimP = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.5, 13), accMat); trimP.position.set(2.45, 1.9, 0.4);
  const trimS = trimP.clone(); trimS.position.x = -2.45;
  const trimB = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.45, 0.3), accMat); trimB.position.set(0, 1.9, -5.4);
  // deck
  const deck = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.25, 11.5), new THREE.MeshStandardMaterial({ color: 0xb99765, roughness: 0.9 }));
  deck.position.y = 2.25;
  // mast + top (crow's nest) + yard + wide square sail
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, 15, 6), woodMat);
  mast.position.set(0, 9.5, 1.2);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.7, 0.5, 8), woodMat);
  top.position.set(0, 13.4, 1.2);
  const topRail = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.06, 5, 12), woodMat);
  topRail.rotation.x = Math.PI / 2; topRail.position.set(0, 13.8, 1.2);
  const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 8.6, 5), woodMat);
  yard.rotation.z = Math.PI / 2; yard.position.set(0, 12.4, 1.2);
  const sailGeo = new THREE.PlaneGeometry(8.2, 9.5, 8, 8);
  const sp = sailGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) sp.setZ(i, Math.sin((sp.getX(i) / 8.2 + 0.5) * Math.PI) * Math.cos((sp.getY(i) / 9.5) * 1.2) * 1.5);
  sailGeo.computeVertexNormals();
  const sail = new THREE.Mesh(sailGeo, sailMat);
  sail.position.set(0, 7.5, 0.9);
  sail.rotation.y = Math.PI / 2;
  // bowsprit
  const spr = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, 6.5, 5), woodMat);
  spr.rotation.x = Math.PI / 2.4; spr.position.set(0, 2.8, 11);
  // one cannon per side, barrels poking through the rails
  const cannonMat = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.4, metalness: 0.6 });
  const c1 = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 2, 8), cannonMat);
  c1.rotation.z = Math.PI / 2; c1.position.set(2.7, 1.9, 0.5);
  const c2 = c1.clone(); c2.position.x = -2.7; c2.rotation.z = -Math.PI / 2;
  // flag
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9), accMat);
  flag.position.set(0.85, 16.8, 1.2);
  g.add(hull, bow, stern, railP, railS, trimP, trimS, trimB, deck, mast, top, topRail, yard, sail, spr, c1, c2, flag);
  g.userData = { sail, flag };
  return g;
}

function makeTag(n) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g2 = c.getContext('2d');
  g2.font = '700 26px Segoe UI, sans-serif'; g2.textAlign = 'center';
  g2.lineWidth = 5; g2.strokeStyle = 'rgba(0,0,0,.85)'; g2.strokeText(n, 128, 40);
  g2.fillStyle = '#fff'; g2.fillText(n, 128, 40);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  spr.scale.set(11, 2.75, 1); spr.position.y = 17;
  return spr;
}
// World-space wake ribbon (ported technique from tides-of-fortune wakes.js,
// simplified: no render target). Points are laid at the ship every ~1.6 m of
// travel; the ribbon widens at the Kelvin half-angle (tan 19.47° ≈ 0.354) so
// the V bends when the ship turns. 4 verts per cross-section: two bright
// Kelvin arms + a faint centre trail. Foam stays where it was made (points
// are world-space and age out), width/alpha scale with the speed at lay time.
const WAKE_MAX = 70;
const WAKE_LIFE = 26000; // ms
export function createWake(scene, waveFn) {
  const pos = new Float32Array(WAKE_MAX * 4 * 3);
  const alp = new Float32Array(WAKE_MAX * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('a', new THREE.BufferAttribute(alp, 1).setUsage(THREE.DynamicDrawUsage));
  const idx = [];
  for (let i = 0; i < WAKE_MAX - 1; i++) {
    for (let j = 0; j < 3; j++) {
      const a = i * 4 + j, b = a + 1, c = a + 4, d = a + 5;
      idx.push(a, b, c, b, d, c);
    }
  }
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'attribute float a; varying float va; void main(){ va = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying float va; void main(){ gl_FragColor = vec4(0.93, 0.97, 1.0, va); }',
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const pts = []; // {x, z, h, sp, t}
  let lx = null, lz = null;
  return {
    mesh,
    reset(x, z) { pts.length = 0; lx = x; lz = z; },
    push(x, z, h, sp, now) {
      if (lx !== null && Math.hypot(x - lx, z - lz) > 40) { pts.length = 0; lx = null; } // teleport guard
      if (lx === null || Math.hypot(x - lx, z - lz) > 1.6) {
        pts.unshift({ x, z, h, sp, t: now });
        if (pts.length > WAKE_MAX) pts.pop();
        lx = x; lz = z;
      }
    },
    update(now, wave) {
      while (pts.length && now - pts[pts.length - 1].t > WAKE_LIFE) pts.pop();
      const m = pts.length;
      for (let i = 0; i < m; i++) {
        const p = pts[i];
        const age = (now - p.t) / 1000;
        const d = i * 1.6; // metres behind the newest point
        const spF = 0.45 + 0.55 * Math.min(1.2, Math.abs(p.sp) / 8);
        const hw = Math.min(9, 1.3 + d * 0.354) * spF; // Kelvin widening
        const px = Math.cos(p.h), pz = -Math.sin(p.h); // perpendicular to heading
        const fade = Math.exp(-age / 9) * Math.max(0, 1 - d / 95) * Math.min(1, Math.abs(p.sp) / 4.5);
        const y = (wave ? wave(p.x, p.z) : 0) + 0.25;
        const armA = fade * 0.62, midA = fade * 0.22;
        const o = i * 12;
        pos[o] = p.x + px * hw; pos[o + 1] = y; pos[o + 2] = p.z + pz * hw;
        pos[o + 3] = p.x + px * hw * 0.5; pos[o + 4] = y; pos[o + 5] = p.z + pz * hw * 0.5;
        pos[o + 6] = p.x - px * hw * 0.5; pos[o + 7] = y; pos[o + 8] = p.z - pz * hw * 0.5;
        pos[o + 9] = p.x - px * hw; pos[o + 10] = y; pos[o + 11] = p.z - pz * hw;
        const q = i * 4;
        alp[q] = armA; alp[q + 1] = midA; alp[q + 2] = midA; alp[q + 3] = armA;
      }
      for (let i = m; i < WAKE_MAX; i++) { alp[i * 4] = alp[i * 4 + 1] = alp[i * 4 + 2] = alp[i * 4 + 3] = 0; }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.a.needsUpdate = true;
      geo.setDrawRange(0, Math.max(0, (m - 1) * 18));
    },
  };
}

export class ShipNet {
  constructor(scene) { this.scene = scene; this.map = new Map(); }
  snap(id, x, z, h, f, lv, ty, n, sp) {
    let s = this.map.get(id);
    if (!s) {
      const g = buildSloop(f);
      this.scene.add(g);
      s = { g, buf: [], last: null, wake: createWake(this.scene) };
      if (n) { s.tag = makeTag(n); g.add(s.tag); }
      this.map.set(id, s);
    }
    s.buf.push({ t: performance.now(), x, z, h, sp });
    if (s.buf.length > 12) s.buf.shift();
    s.lv = lv; s.ty = ty;
  }
  remove(id) {
    const s = this.map.get(id);
    if (!s) return;
    this.scene.remove(s.g); // ship geoms/mats are shared with the GLB template — don't dispose those
    if (s.wake) { this.scene.remove(s.wake.mesh); s.wake.mesh.geometry.dispose(); s.wake.mesh.material.dispose(); } // per-ship wake ribbon (Deep QC SH2)
    if (s.tag) { s.tag.material.map.dispose(); s.tag.material.dispose(); } // per-ship name-tag canvas texture
    this.map.delete(id);
  }
  update(now, waveFn, camPos) {
    const delay = 150;
    for (const [id, s] of this.map) {
      const bt = now - delay;
      let a = null, b = null;
      for (let i = 0; i < s.buf.length - 1; i++) {
        if (s.buf[i].t <= bt && s.buf[i + 1].t >= bt) { a = s.buf[i]; b = s.buf[i + 1]; break; }
      }
      if (!a && s.buf.length) { a = b = s.buf[s.buf.length - 1]; }
      if (!a) continue;
      let t = 0.5;
      if (b && b.t > a.t) t = Math.max(0, Math.min(1, (bt - a.t) / (b.t - a.t)));
      const x = a.x + (b ? (b.x - a.x) * t : 0), z = a.z + (b ? (b.z - a.z) * t : 0);
      let h = a.h;
      if (b) { let dh = b.h - a.h; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2; h = a.h + dh * t; }
      s.g.position.set(x, waveFn ? waveFn(x, z) * 0.5 : 0, z);
      s.g.rotation.y = h;
      s.g.rotation.x = 0.04;
      if (s.wake) {
        s.wake.push(x, z, h, a.sp || 0, now);
        s.wake.update(now, waveFn ? (wx, wz) => waveFn(wx, wz) * 0.5 : null);
      }
      if (s.tag && camPos) s.tag.material.opacity = Math.max(0, Math.min(1, 1.3 - s.g.position.distanceTo(camPos) / 700));
    }
  }
  pos(id) { const s = this.map.get(id); return s ? s.g.position : null; }
}

export class Shots {
  constructor(scene) {
    this.scene = scene;
    this.geo = new THREE.SphereGeometry(0.35, 6, 6);
    this.mat = new THREE.MeshBasicMaterial({ color: 0x2a2a2a });
    this.splashGeo = new THREE.RingGeometry(0.4, 0.7, 12); this.splashGeo.rotateX(-Math.PI / 2);
    this.splashMat = new THREE.MeshBasicMaterial({ color: 0xeaf4ff, transparent: true, opacity: 0.8 });
    this.flashGeo = new THREE.SphereGeometry(0.9, 6, 6);
    this.flashMat = new THREE.MeshBasicMaterial({ color: 0xffcf6a, transparent: true, opacity: 0.95 });
    this.puffGeo = new THREE.SphereGeometry(0.55, 6, 6);
    this.puffMat = new THREE.MeshBasicMaterial({ color: 0x9aa4ad, transparent: true, opacity: 0.35 });
    this.list = [];
  }
  flash(x, z) {
    const m = new THREE.Mesh(this.flashGeo, this.flashMat.clone());
    m.position.set(x, 2.4, z);
    this.scene.add(m);
    this.list.push({ m, born: performance.now(), flash: true });
  }
  // powder-smoke puff: rises and fades (per-gun feedback, tides-of-fortune style)
  puff(x, z) {
    const m = new THREE.Mesh(this.puffGeo, this.puffMat.clone());
    m.position.set(x, 2.6, z);
    this.scene.add(m);
    this.list.push({ m, born: performance.now(), puff: true });
  }
  // broadside volley: guns ripple bow→stern with a short stagger
  volley(x, z, h) {
    const fx = Math.sin(h), fz = Math.cos(h);
    for (let i = 0; i < 3; i++) {
      const off = 4 - i * 4; // +4, 0, -4 along the hull
      const px = x + fx * off, pz = z + fz * off;
      setTimeout(() => { this.flash(px, pz); this.puff(px, pz); }, i * 90);
    }
  }
  fire(x, z, dx, dz) {
    const m = new THREE.Mesh(this.geo, this.mat);
    m.position.set(x, 2.2, z);
    this.scene.add(m);
    this.list.push({ m, dx, dz, born: performance.now(), splashed: false });
  }
  splash(x, z) {
    const m = new THREE.Mesh(this.splashGeo, this.splashMat.clone());
    m.position.set(x, 0.4, z);
    this.scene.add(m);
    this.list.push({ m, born: performance.now(), splash: true });
  }
  update() {
    const now = performance.now();
    // frame-rate independent motion (Deep QC SH5): the hardcoded 0.016 below made
    // cannonballs fly ~2.4x faster on a 144Hz display.
    const dt = this._last ? Math.min(0.05, (now - this._last) / 1000) : 0.016;
    this._last = now;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      if (s.flash) {
        const a = (now - s.born) / 140;
        s.m.scale.setScalar(1 + a * 2);
        s.m.material.opacity = 0.95 * (1 - a);
        if (a >= 1) { this.scene.remove(s.m); s.m.material.dispose(); this.list.splice(i, 1); } // dispose the cloned mat (Deep QC SH6)
      } else if (s.puff) {
        const a = (now - s.born) / 900;
        s.m.scale.setScalar(1 + a * 3.2);
        s.m.position.y += 0.02;
        s.m.material.opacity = 0.35 * (1 - a);
        if (a >= 1) { this.scene.remove(s.m); s.m.material.dispose(); this.list.splice(i, 1); } // dispose the cloned mat (Deep QC SH6)
      } else if (s.splash) {
        const a = (now - s.born) / 700;
        s.m.scale.setScalar(1 + a * 4);
        s.m.material.opacity = 0.8 * (1 - a);
        if (a >= 1) { this.scene.remove(s.m); s.m.material.dispose(); this.list.splice(i, 1); } // dispose the cloned mat (Deep QC SH6)
      } else {
        s.m.position.x += s.dx * 120 * dt;
        s.m.position.z += s.dz * 120 * dt;
        if (now - s.born > 600) { this.splash(s.m.position.x, s.m.position.z); this.scene.remove(s.m); this.list.splice(i, 1); }
      }
    }
  }
}