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
    if (parts) inner.add(parts);
    const box = new THREE.Box3().setFromObject(inner);
    const size = box.getSize(new THREE.Vector3());
    inner.scale.setScalar(14 / Math.max(size.x, size.z)); // ship reads ~14 m long
    const b2 = new THREE.Box3().setFromObject(inner);
    const c = b2.getCenter(new THREE.Vector3());
    inner.position.set(-c.x, -b2.min.y + 0.4, -c.z);
    const wrap = new THREE.Group(); wrap.add(inner);
    wrap.rotation.y = -Math.PI / 2; // model bow is +X, game forward is +Z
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
export function attachWake(g) {
  if (g.userData.wakeMat) return g;
  const mat = new THREE.MeshBasicMaterial({ color: 0xeaf4ff, transparent: true, opacity: 0, depthWrite: false });
  const geo = new THREE.PlaneGeometry(1.1, 10); geo.rotateX(-Math.PI / 2);
  const w1 = new THREE.Mesh(geo, mat); w1.position.set(1.9, 0.3, -10); w1.rotation.y = 0.3;
  const w2 = w1.clone(); w2.position.x = -1.9; w2.rotation.y = -0.3;
  g.add(w1, w2);
  g.userData.wakeMat = mat;
  return g;
}

export class ShipNet {
  constructor(scene) { this.scene = scene; this.map = new Map(); }
  snap(id, x, z, h, f, lv, ty, n, sp) {
    let s = this.map.get(id);
    if (!s) {
      const g = attachWake(buildSloop(f));
      this.scene.add(g);
      s = { g, buf: [], last: null };
      if (n) { s.tag = makeTag(n); g.add(s.tag); }
      this.map.set(id, s);
    }
    s.buf.push({ t: performance.now(), x, z, h, sp });
    if (s.buf.length > 12) s.buf.shift();
    s.lv = lv; s.ty = ty;
  }
  remove(id) { const s = this.map.get(id); if (s) { this.scene.remove(s.g); this.map.delete(id); } }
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
      const wm = s.g.userData.wakeMat;
      if (wm) wm.opacity = Math.min(0.4, Math.max(0, (Math.abs(a.sp || 0) - 2) / 22));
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
    this.list = [];
  }
  flash(x, z) {
    const m = new THREE.Mesh(this.flashGeo, this.flashMat.clone());
    m.position.set(x, 2.4, z);
    this.scene.add(m);
    this.list.push({ m, born: performance.now(), flash: true });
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
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      if (s.flash) {
        const a = (now - s.born) / 140;
        s.m.scale.setScalar(1 + a * 2);
        s.m.material.opacity = 0.95 * (1 - a);
        if (a >= 1) { this.scene.remove(s.m); this.list.splice(i, 1); }
      } else if (s.splash) {
        const a = (now - s.born) / 700;
        s.m.scale.setScalar(1 + a * 4);
        s.m.material.opacity = 0.8 * (1 - a);
        if (a >= 1) { this.scene.remove(s.m); this.list.splice(i, 1); }
      } else {
        s.m.position.x += s.dx * 120 * 0.016;
        s.m.position.z += s.dz * 120 * 0.016;
        if (now - s.born > 600) { this.splash(s.m.position.x, s.m.position.z); this.scene.remove(s.m); this.list.splice(i, 1); }
      }
    }
  }
}