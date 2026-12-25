// They Drown — Babylon vC ships: sloop builder (GLB template + procedural
// fallback), remote-ship interpolation (buffer 12, 150 ms delay), cannonballs
// (pooled meshes), world-space wake ribbons.
// Port of client/js/ships.js — same constants, same Kelvin geometry, same
// teleport guard. vC perf: shots/flash/puff/splash come from preallocated
// pools (no per-shot allocation); remote ships >900 m are disabled (tags stay).
// If game/client/assets/sloop.glb exists (SoT sloop model, Sketchfab
// 7439137afa934b89832932cfc8f58d0b, CC-BY J.D.Productions), it is loaded and
// used for every ship; otherwise a procedural SoT-style sloop is built.
import { FACTIONS } from '/shared/world.js';

// Dev-only: ?devmove fakes speed 6 m/s for wake + spray so the trail is
// visible in headless screenshots (devui keeps the ship stationary).
const DEV_MOVE = typeof location !== 'undefined' && location.search.includes('devmove');

// Dev-only diagnostics (?dbg): frame counter + last uncaught error.
let __frames = 0;
let __err = 'none';
if (typeof window !== 'undefined') {
  window.addEventListener('error', (e) => { __err = `${e.message} @${e.lineno || 0}`; });
}

let sloopTpl = null; // { root, meshes } template — cloned per ship

// ============================================================
// PROCEDURAL SURFACE TEXTURES (cached per scene — no external downloads).
// wood: warm aged planks with grain streaks, seam lines and per-plank tone
// jitter (reads as sheen variation under the sun); sail: off-white canvas with
// fine weave, horizontal seams and a soft top→bottom shading gradient; foam:
// radial-gradient flare sprite for the bow-spray particles.
// ============================================================
const texCache = new Map(); // scene -> { wood, sail, foam }
function surfaceTextures(scene) {
  let t = texCache.get(scene);
  if (t) return t;
  const wood = new BABYLON.DynamicTexture('woodTex', { width: 256, height: 256 }, scene, true);
  {
    const c = wood.getContext();
    c.fillStyle = '#7a5230';
    c.fillRect(0, 0, 256, 256);
    for (let r = 0; r < 8; r++) {
      const y = r * 32;
      const tone = 0.8 + (Math.sin(r * 127.1) * 0.5 + 0.5) * 0.4; // deterministic per-plank jitter
      c.fillStyle = `rgb(${Math.round(122 * tone)},${Math.round(82 * tone)},${Math.round(48 * tone)})`;
      c.fillRect(0, y, 256, 32);
      c.strokeStyle = 'rgba(58,36,18,0.28)'; // grain streaks
      c.lineWidth = 1;
      for (let g = 0; g < 5; g++) {
        const gy = y + 4 + ((g * 37 + r * 13) % 26);
        c.beginPath();
        c.moveTo(0, gy);
        for (let x = 0; x <= 256; x += 32) c.lineTo(x, gy + Math.sin(x * 0.05 + g + r) * 1.5);
        c.stroke();
      }
      c.fillStyle = 'rgba(28,17,8,0.55)'; // plank seam
      c.fillRect(0, y, 256, 2);
    }
    wood.update();
  }
  const sail = new BABYLON.DynamicTexture('sailTex', { width: 128, height: 128 }, scene, true);
  {
    const c = sail.getContext();
    c.fillStyle = '#efe9db';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) { // fine weave noise
      const x = (i * 73) % 128, y = (i * 151) % 128;
      c.fillStyle = i % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(118,108,88,0.06)';
      c.fillRect(x, y, 1, 1);
    }
    c.fillStyle = 'rgba(140,128,104,0.35)'; // horizontal panel seams
    for (let y = 21; y < 128; y += 22) c.fillRect(0, y, 128, 1);
    const gr = c.createLinearGradient(0, 0, 0, 128); // soft shading: lit top, shaded foot
    gr.addColorStop(0, 'rgba(255,255,255,0.12)');
    gr.addColorStop(0.55, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(70,60,45,0.20)');
    c.fillStyle = gr;
    c.fillRect(0, 0, 128, 128);
    sail.update();
  }
  const foam = new BABYLON.DynamicTexture('foamTex', { width: 64, height: 64 }, scene, true);
  {
    const c = foam.getContext();
    const gr = c.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.5, 'rgba(240,248,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr;
    c.fillRect(0, 0, 64, 64);
    foam.update();
    foam.hasAlpha = true;
  }
  t = { wood, sail, foam };
  texCache.set(scene, t);
  return t;
}

// Aged-wood / canvas material: procedural texture tinted toward the faction
// colour, small warm specular for sheen, and an emissive lift so faces turned
// away from the sun read as wood/canvas instead of a black blob (the old flat
// dark hull went pure black on the camera side).
function woodMat(scene, tex, tint, lift) {
  const m = new BABYLON.StandardMaterial('shipWood', scene);
  m.diffuseTexture = tex;
  m.diffuseColor = tint;
  m.specularColor = new BABYLON.Color3(0.10, 0.085, 0.06);
  m.specularPower = 24;
  m.emissiveColor = tint.scale(lift);
  return m;
}
function sailMat(scene, tex, tint) {
  const m = new BABYLON.StandardMaterial('shipSail', scene);
  m.diffuseTexture = tex;
  m.diffuseColor = tint;
  m.specularColor = new BABYLON.Color3(0.04, 0.04, 0.04);
  m.emissiveColor = tint.scale(0.24); // keeps the shaded (camera-side) face off-white, not gray
  m.backFaceCulling = false;
  return m;
}

// ============================================================
// BOW SPRAY + HULL FOAM — lightweight ParticleSystem pair parented to the ship
// root (isLocal so the spray follows heading). Emits only above ~2 m/s, rate
// scaled by speed. Degrades gracefully: the foam sprite is a procedural
// radial-gradient DynamicTexture, no external download.
// ============================================================
const sprays = new WeakMap(); // ship root -> { bow, foam, obs }
function attachSpray(scene, root) {
  const tex = surfaceTextures(scene).foam;
  const mk = (name, cap, pos, minB, maxB, d1, d2, size, life, alpha) => {
    const em = BABYLON.MeshBuilder.CreateBox(name + 'Em', { size: 0.01 }, scene);
    em.parent = root;
    em.isVisible = false;
    em.isPickable = false;
    em.position.copyFrom(pos);
    const ps = new BABYLON.ParticleSystem(name, cap, scene);
    ps.particleTexture = tex;
    ps.emitter = em;
    ps.isLocal = true;
    ps.minEmitBox = minB;
    ps.maxEmitBox = maxB;
    ps.direction1 = d1;
    ps.direction2 = d2;
    ps.minSize = size[0];
    ps.maxSize = size[1];
    ps.minLifeTime = life[0];
    ps.maxLifeTime = life[1];
    ps.emitRate = 0;
    ps.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
    ps.gravity = new BABYLON.Vector3(0, -9.81, 0);
    ps.color1 = new BABYLON.Color4(1, 1, 1, alpha);
    ps.color2 = new BABYLON.Color4(0.92, 0.97, 1, alpha * 0.8);
    ps.colorDead = new BABYLON.Color4(1, 1, 1, 0);
    ps.minEmitPower = 1;
    ps.maxEmitPower = 2.2;
    ps.updateSpeed = 0.016;
    ps.start();
    return ps;
  };
  const bow = mk('bowSpray', 140,
    new BABYLON.Vector3(0, 0.9, 7.6),
    new BABYLON.Vector3(-0.7, -0.2, -0.5), new BABYLON.Vector3(0.7, 0.4, 0.6),
    new BABYLON.Vector3(-1.6, 2.2, 0.6), new BABYLON.Vector3(1.6, 4.6, 2.6),
    [0.5, 1.5], [0.45, 0.9], 0.75);
  const foam = mk('hullFoam', 90,
    new BABYLON.Vector3(0, 0.25, 4.5),
    new BABYLON.Vector3(-2.2, -0.1, -3.5), new BABYLON.Vector3(2.2, 0.2, 4.5),
    new BABYLON.Vector3(-0.6, 0.4, -1.2), new BABYLON.Vector3(0.6, 1.0, 0.4),
    [0.8, 2.2], [0.6, 1.2], 0.35);
  const obs = scene.onBeforeRenderObservable.add(() => {
    __frames++;
    if (root.isDisposed()) { scene.onBeforeRenderObservable.remove(obs); return; }
    let sp = (root.userData && root.userData.sp) || 0;
    if (DEV_MOVE) sp = Math.max(Math.abs(sp), 6);
    bow.emitRate = Math.max(0, Math.min(220, (sp - 2) * 45));
    foam.emitRate = Math.max(0, Math.min(90, (sp - 1) * 16));
  });
  sprays.set(root, { bow, foam, obs });
  if (typeof location !== 'undefined' && location.search.includes('dbg')) {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;top:120px;left:16px;z-index:99;background:#000c;color:#0f0;font:11px monospace;padding:4px 8px;pointer-events:none';
    document.body.appendChild(el);
    setInterval(() => {
      el.textContent = `bow rate=${bow.emitRate.toFixed(0)} active=${bow.getActiveCount()} started=${bow.isStarted()} | frames=${__frames} err=${__err}`;
    }, 500);
  }
}
function disposeSpray(scene, root) {
  const s = sprays.get(root);
  if (!s) return;
  scene.onBeforeRenderObservable.remove(s.obs);
  s.bow.dispose();
  s.foam.dispose();
  sprays.delete(root);
}

function collectMeshes(root) {
  const out = [];
  for (const m of root.getChildMeshes()) out.push(m);
  return out;
}

function boundsOf(root) {
  let min = new BABYLON.Vector3(Infinity, Infinity, Infinity);
  let max = new BABYLON.Vector3(-Infinity, -Infinity, -Infinity);
  for (const m of collectMeshes(root)) {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    min = BABYLON.Vector3.Minimize(min, bi.boundingBox.minimumWorld);
    max = BABYLON.Vector3.Maximize(max, bi.boundingBox.maximumWorld);
  }
  return { min, max };
}

// GLB assets live in /client/assets/models/<quality>/<name>.glb (procedural
// pack generated by tools/assetgen). Quality: 'full' (default) or 'lite'.
export const MODEL_QUALITY = (new URLSearchParams(location.search).get('q')) || 'full';

async function loadGLB(scene, file) {
  // try the generated model pack first, then the legacy flat assets folder
  const roots = [`/client/assets/models/${MODEL_QUALITY}/`, '/client/assets/'];
  for (const root of roots) {
    try {
      const res = await BABYLON.SceneLoader.ImportMeshAsync('', root, file, scene);
      if (!res.meshes || !res.meshes.length) continue;
      // Keep the GLB node hierarchy intact: return the top-level nodes (those
      // with no parent) so node transforms (mast / boom / cargo pivots) are
      // preserved. Re-parenting the flat mesh list instead drops those
      // transforms and sinks masts/sails through the hull.
      const tops = [...res.meshes, ...(res.transformNodes || [])].filter((n) => !n.parent);
      return tops.length ? tops : res.meshes;
    } catch (e) { /* try next root */ }
  }
  return null;
}

export async function preloadSloop(scene) {
  // New procedural pack: single self-contained sloop.glb, bow already at +Z,
  // origin at waterline center (tools/assetgen conventions).
  const hullMeshes = await loadGLB(scene, 'sloop.glb');
  if (!hullMeshes) return null;

  const wrap = new BABYLON.TransformNode('sloopWrap', scene);
  const inner = new BABYLON.TransformNode('sloopInner', scene);
  inner.parent = wrap;
  for (const m of hullMeshes) m.parent = inner;

  // Scale so the ship reads ~14 m long.
  let b = boundsOf(wrap);
  const size = b.max.subtract(b.min);
  const s = 14 / Math.max(size.x, size.z, 0.001);
  inner.scaling.setAll(s);

  b = boundsOf(wrap);
  const c = b.min.add(b.max).scale(0.5);
  // Seat the hull with a real draft: keel ~0.35 m under the waterline.
  inner.position.set(-c.x * s, -0.35 - b.min.y, -c.z * s);

  sloopTpl = wrap;
  return wrap;
}

// ============================================================
// ENEMY / MONSTER MODELS — ty code (sent by the server in snap `ty`) maps to a
// GLB + presentation. ty 0 = the player sloop (handled by buildSloop). Ships
// ride with a real draft; monsters float low / sit mostly submerged. `len` is
// the target hull length in metres; `yBottom` is the world-y the model's lowest
// point rests at (negative = below the waterline).
// ============================================================
export const TY_MODELS = {
  1:  { file: 'small-fishing-boat',     len: 9,  yBottom: -0.30 },
  2:  { file: 'pirate-ship',            len: 15, yBottom: -0.40 },
  3:  { file: 'two-masted-schooner',    len: 14, yBottom: -0.35 },
  4:  { file: 'wooden-sailing-galleon', len: 19, yBottom: -0.50 },
  5:  { file: 'viking-longship',        len: 13, yBottom: -0.30 },
  6:  { file: 'dragon-boat',            len: 14, yBottom: -0.35 },
  10: { file: 'great-white-shark',      len: 7,  yBottom: -1.40 },
  11: { file: 'kraken-sea-monster',     len: 26, yBottom: -3.00, boss: true },
  12: { file: 'sea-serpent-monster',    len: 20, yBottom: -2.20 },
  13: { file: 'giant-squid',            len: 14, yBottom: -2.00 },
};

const tyTpl = new Map();   // ty -> Promise<TransformNode|null> (in-flight / resolved)
const tyReady = new Map(); // ty -> resolved root (set once the template finishes loading)

// Load (and cache) one ty template, scaled to its target length and seated at
// its draft / submersion. Same recipe as preloadSloop so every model shares the
// assetgen convention (Y-up, bow +Z, origin at the waterline).
export function loadTyModel(scene, ty) {
  const cfg = TY_MODELS[ty];
  if (!cfg) return Promise.resolve(null);
  if (tyTpl.has(ty)) return tyTpl.get(ty);
  const p = (async () => {
    const meshes = await loadGLB(scene, cfg.file + '.glb');
    if (!meshes) return null;
    const wrap = new BABYLON.TransformNode('ty' + ty, scene);
    const inner = new BABYLON.TransformNode('tyInner', scene);
    inner.parent = wrap;
    for (const m of meshes) m.parent = inner;
    let b = boundsOf(wrap);
    const size = b.max.subtract(b.min);
    const s = cfg.len / Math.max(size.x, size.z, 0.001);
    inner.scaling.setAll(s);
    b = boundsOf(wrap);
    const c = b.min.add(b.max).scale(0.5);
    inner.position.set(-c.x * s, cfg.yBottom - b.min.y, -c.z * s);
    return wrap;
  })().then((root) => { if (root) tyReady.set(ty, root); return root; }).catch(() => null);
  tyTpl.set(ty, p);
  return p;
}

// Warm every enemy/monster model at boot so first sight is instant (called by
// main.js before the socket connects). Failures degrade to the sloop per-ty.
export async function preloadAllModels(scene) {
  await Promise.all(Object.keys(TY_MODELS).map((k) => loadTyModel(scene, +k)));
}

// Deep-clone a node hierarchy, sharing geometry + materials (Mesh.clone does
// that); TransformNodes are rebuilt with copied local transforms.
function cloneNode(src, parent, scene) {
  if (src instanceof BABYLON.Mesh) {
    // doNotCloneChildren=true keeps geometry shared, but glTF roots can be
    // geometry-less Meshes whose hull hangs off as a child — recurse manually
    // so those children survive the clone (otherwise the ship is invisible).
    const c = src.clone(src.name + '_c', parent, true);
    for (const child of src.getChildren()) cloneNode(child, c, scene);
    return c;
  }
  const n = new BABYLON.TransformNode(src.name + '_c', scene);
  n.parent = parent;
  n.position.copyFrom(src.position);
  n.rotation.copyFrom(src.rotation);
  n.scaling.copyFrom(src.scaling);
  for (const child of src.getChildren()) cloneNode(child, n, scene);
  return n;
}

export function buildSloop(scene, factionId) {
  if (sloopTpl) {
    const root = new BABYLON.TransformNode('ship', scene);
    cloneNode(sloopTpl, root, scene);
    attachSpray(scene, root);
    return root;
  }
  // --- procedural SoT-style sloop fallback (1:1 port of the Three version) ---
  const f = FACTIONS[factionId];
  const hx = (c) => (typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : c);
  const mkMat = (hex, emissive) => {
    const m = new BABYLON.StandardMaterial('shipMat', scene);
    m.diffuseColor = BABYLON.Color3.FromHexString(hx(hex));
    m.specularColor = new BABYLON.Color3(0.05, 0.05, 0.05);
    if (emissive) m.emissiveColor = BABYLON.Color3.FromHexString(hx(emissive)).scale(0.25);
    return m;
  };
  // Aged-wood hull (warm brown, faction-stained), canvas sails, light deck.
  // Emissive lifts keep the camera-side faces readable instead of black.
  const tex = surfaceTextures(scene);
  const WHITE = new BABYLON.Color3(1, 1, 1);
  const tintOf = (hex, k) => BABYLON.Color3.Lerp(WHITE, BABYLON.Color3.FromHexString(hx(hex)), k);
  const hullMat = woodMat(scene, tex.wood, tintOf(f.hull, 0.35), 0.22);
  const mastMat = woodMat(scene, tex.wood, BABYLON.Color3.FromHexString('#8a613a'), 0.20);
  const sailM = sailMat(scene, tex.sail, tintOf(f.sail, 0.5));
  const accMat = mkMat(f.accent, f.accent); // faction trim keeps its pure colour
  const deckMat = woodMat(scene, tex.wood, BABYLON.Color3.FromHexString('#c9a06a'), 0.20);
  const cannonMat = mkMat('#22252a');

  const g = new BABYLON.TransformNode('ship', scene);
  const box = (name, w, h, d, mat, x, y, z) => {
    const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.material = mat; m.parent = g; m.position.set(x, y, z);
    return m;
  };
  // hull: main body + pointed bow + raised round stern
  box('hull', 4.6, 2.0, 12, hullMat, 0, 1.2, 0);
  const bow = BABYLON.MeshBuilder.CreateCylinder('bow', { diameterTop: 0, diameterBottom: 4.6, height: 5, tessellation: 4 }, scene);
  bow.material = hullMat; bow.parent = g;
  bow.rotation.x = Math.PI / 2; bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 1.2, 8);
  box('stern', 4.2, 2.4, 2.2, hullMat, 0, 1.5, -6.4);
  // bulwark rails
  box('railP', 0.3, 0.7, 12, hullMat, 2.3, 2.5, 0);
  box('railS', 0.3, 0.7, 12, hullMat, -2.3, 2.5, 0);
  // faction trim stripes (remember faction at a glance)
  box('trimP', 0.25, 0.5, 13, accMat, 2.45, 1.9, 0.4);
  box('trimS', 0.25, 0.5, 13, accMat, -2.45, 1.9, 0.4);
  box('trimB', 4.6, 0.45, 0.3, accMat, 0, 1.9, -5.4);
  // deck
  box('deck', 4.1, 0.25, 11.5, deckMat, 0, 2.25, 0);
  // mast + top (crow's nest) + yard + wide square sail
  const mast = BABYLON.MeshBuilder.CreateCylinder('mast', { diameterTop: 0.3, diameterBottom: 0.44, height: 15, tessellation: 6 }, scene);
  mast.material = mastMat; mast.parent = g; mast.position.set(0, 9.5, 1.2);
  const top = BABYLON.MeshBuilder.CreateCylinder('top', { diameterTop: 1.7, diameterBottom: 1.4, height: 0.5, tessellation: 8 }, scene);
  top.material = mastMat; top.parent = g; top.position.set(0, 13.4, 1.2);
  // Babylon torus already lies in XZ (axis Y) — the Three version needed rotation.x=π/2
  const topRail = BABYLON.MeshBuilder.CreateTorus('topRail', { diameter: 1.7, thickness: 0.12, tessellation: 12 }, scene);
  topRail.material = mastMat; topRail.parent = g; topRail.position.set(0, 13.8, 1.2);
  const yard = BABYLON.MeshBuilder.CreateCylinder('yard', { diameter: 0.18, height: 8.6, tessellation: 5 }, scene);
  yard.material = mastMat; yard.parent = g;
  yard.rotation.z = Math.PI / 2; yard.position.set(0, 12.4, 1.2);
  // curved sail: plane in XY, bulge +Z like the Three PlaneGeometry version
  const sail = BABYLON.MeshBuilder.CreatePlane('sail', { width: 8.2, height: 9.5, subdivisions: 8 }, scene);
  sail.material = sailM; sail.parent = g;
  {
    const pos = sail.getVerticesData(BABYLON.VertexBuffer.PositionKind);
    const idx = sail.getIndices();
    if (pos && idx) {
      for (let i = 0; i < pos.length; i += 3) {
        pos[i + 2] = Math.sin((pos[i] / 8.2 + 0.5) * Math.PI) * Math.cos((pos[i + 1] / 9.5) * 1.2) * 1.5;
      }
      sail.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
      const normals = [];
      BABYLON.VertexData.ComputeNormals(pos, idx, normals);
      sail.updateVerticesData(BABYLON.VertexBuffer.NormalKind, normals);
    }
  }
  sail.position.set(0, 7.5, 0.9);
  sail.rotation.y = Math.PI / 2;
  // bowsprit
  const spr = BABYLON.MeshBuilder.CreateCylinder('spr', { diameterTop: 0.16, diameterBottom: 0.32, height: 6.5, tessellation: 5 }, scene);
  spr.material = mastMat; spr.parent = g;
  spr.rotation.x = Math.PI / 2.4; spr.position.set(0, 2.8, 11);
  // one cannon per side, barrels poking through the rails
  const c1 = BABYLON.MeshBuilder.CreateCylinder('c1', { diameterTop: 0.44, diameterBottom: 0.6, height: 2, tessellation: 8 }, scene);
  c1.material = cannonMat; c1.parent = g;
  c1.rotation.z = Math.PI / 2; c1.position.set(2.7, 1.9, 0.5);
  const c2 = BABYLON.MeshBuilder.CreateCylinder('c2', { diameterTop: 0.44, diameterBottom: 0.6, height: 2, tessellation: 8 }, scene);
  c2.material = cannonMat; c2.parent = g;
  c2.rotation.z = -Math.PI / 2; c2.position.set(-2.7, 1.9, 0.5);
  // flag
  const flag = BABYLON.MeshBuilder.CreatePlane('flag', { width: 1.6, height: 0.9 }, scene);
  flag.material = accMat; flag.parent = g;
  flag.position.set(0.85, 16.8, 1.2);

  g.userData = { sail, flag };
  attachSpray(scene, g);
  return g;
}

// Build the right model for a network entity by its ty code. ty 0 (and any
// unknown ty) = the player sloop. Enemy/monster models are cloned from the
// preloaded templates; if one hasn't resolved yet we fall back to the sloop.
export function buildEntityModel(scene, ty, factionId) {
  if (!ty || !TY_MODELS[ty]) return buildSloop(scene, factionId);
  const root = tyReady.get(ty);
  if (root) {
    const g = new BABYLON.TransformNode('ship', scene);
    cloneNode(root, g, scene);
    return g;
  }
  return buildSloop(scene, factionId); // template still loading — graceful placeholder
}

// Enemy healthbar: two yaw-billboarded planes (dark backing + coloured fill)
// that sit above the hull. The fill scales from its left edge; the colour lerps
// red (low) → green (full). Mirrors the name-tag billboarding so it reads from
// the top-down camera.
function makeHealthBar(scene, width = 3.6, height = 0.44) {
  const root = new BABYLON.TransformNode('hpbar', scene);
  const bgMat = new BABYLON.StandardMaterial('hpbgMat', scene);
  bgMat.disableLighting = true;
  bgMat.emissiveColor = new BABYLON.Color3(0.03, 0.05, 0.08);
  bgMat.alpha = 0.72;
  bgMat.backFaceCulling = false;
  const bg = BABYLON.MeshBuilder.CreatePlane('hpbg', { width, height, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
  bg.material = bgMat; bg.parent = root; bg.isPickable = false;
  const fillMat = new BABYLON.StandardMaterial('hpfillMat', scene);
  fillMat.disableLighting = true;
  fillMat.backFaceCulling = false;
  const fill = BABYLON.MeshBuilder.CreatePlane('hpfill', { width, height: height * 0.6, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
  fill.material = fillMat; fill.parent = root; fill.position.z = -0.02; fill.isPickable = false;
  const RED = new BABYLON.Color3(0.87, 0.17, 0.13);
  const GREEN = new BABYLON.Color3(0.25, 0.83, 0.31);
  return {
    root, bg, fill, bgMat, fillMat,
    set(ratio) {
      const r = Math.max(0, Math.min(1, ratio));
      fill.scaling.x = Math.max(0.0001, r);
      fill.position.x = -width / 2 * (1 - r); // pin the left edge so it drains right→left
      BABYLON.Color3.LerpToRef(RED, GREEN, r, fillMat.emissiveColor);
    },
    fade(a) { bgMat.alpha = 0.72 * a; fillMat.alpha = a; },
  };
}

// Name tag: DynamicTexture plane, yaw-billboarded toward the camera each frame
// (kept in world space, NOT parented to the ship, so the 900 m LOD can disable
// the ship mesh while the tag stays).
function makeTag(scene, n) {
  const plane = BABYLON.MeshBuilder.CreatePlane('tag', { width: 11, height: 2.75, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
  plane.isPickable = false;
  const dt = new BABYLON.DynamicTexture('tagTex', { width: 256, height: 64 }, scene, false);
  dt.hasAlpha = true;
  const ctx = dt.getContext();
  ctx.font = '700 26px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0,0,0,.85)';
  ctx.strokeText(n, 128, 40);
  ctx.fillStyle = '#fff';
  ctx.fillText(n, 128, 40);
  dt.update();
  const mat = new BABYLON.StandardMaterial('tagMat', scene);
  mat.diffuseTexture = dt;
  mat.emissiveTexture = dt;
  mat.useAlphaFromDiffuseTexture = true;
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.needAlphaBlending = () => true;
  plane.material = mat;
  return plane;
}

// World-space wake ribbon (ported technique from tides-of-fortune wakes.js,
// simplified: no render target). Points are laid at the ship every ~1.6 m of
// travel; the ribbon widens at the Kelvin half-angle (tan 19.47° ≈ 0.354) so
// the V bends when the ship turns. 4 verts per cross-section: two bright
// Kelvin arms + a faint centre trail. Foam stays where it was made (points
// are world-space and age out), width/alpha scale with the speed at lay time.
// vC: alpha rides in the Color vertex buffer (no custom attribute), all
// WAKE_MAX segments are always drawn (unused ones are alpha-0).
const WAKE_MAX = 70;
const WAKE_LIFE = 26000; // ms

const WAKE_VERT = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec4 color;
uniform mat4 worldViewProjection;
varying float va;
void main(){
  va = color.a;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;
const WAKE_FRAG = /* glsl */ `
precision highp float;
varying float va;
void main(){ gl_FragColor = vec4(${typeof location !== 'undefined' && location.search.includes('dbg') ? '1.0, 0.0, 0.0, 1.0' : '0.93, 0.97, 1.0, va'}); }
`;

export function createWake(scene, origin) {
  // M7B (directive §7): wake vertices are baked into a float32 geometry buffer,
  // so they must be built in RENDER space (absolute − origin). History points
  // stay absolute; the origin object is mutated in place on rebase, so wakes
  // re-anchor automatically on the next update. origin may be null (legacy).
  const ox = () => (origin ? origin.x : 0);
  const oz = () => (origin ? origin.z : 0);
  BABYLON.Effect.ShadersStore['tdWakeCVertexShader'] = WAKE_VERT;
  BABYLON.Effect.ShadersStore['tdWakeCFragmentShader'] = WAKE_FRAG;

  const pos = new Float32Array(WAKE_MAX * 4 * 3);
  const col = new Float32Array(WAKE_MAX * 4 * 4); // rgba per vert; only .a used
  for (let i = 0; i < WAKE_MAX * 4; i++) { col[i * 4] = 0.93; col[i * 4 + 1] = 0.97; col[i * 4 + 2] = 1.0; }
  const idx = [];
  for (let i = 0; i < WAKE_MAX - 1; i++) {
    for (let j = 0; j < 3; j++) {
      const a = i * 4 + j, b = a + 1, c = a + 4, d = a + 5;
      idx.push(a, b, c, b, d, c);
    }
  }
  const mesh = new BABYLON.Mesh('wake', scene);
  mesh.setVerticesData(BABYLON.VertexBuffer.PositionKind, pos, true);
  mesh.setVerticesData(BABYLON.VertexBuffer.ColorKind, col, true);
  mesh.setIndices(idx);
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true; // world-space ribbon, never cull

  const mat = new BABYLON.ShaderMaterial('wakeCMat', scene, 'tdWakeC', {
    attributes: ['position', 'color'],
    uniforms: ['worldViewProjection'],
  });
  mat.backFaceCulling = false; // DoubleSide
  mat.alpha = 0.999;
  mat.needAlphaBlending = () => true;
  mesh.material = mat;

  const pts = []; // {x, z, h, sp, t}
  let lx = null, lz = null;
  let vd = 0, vt = null; // dev-move virtual travel (?devmove)
  let pushes = 0;
  if (typeof location !== 'undefined' && location.search.includes('dbg')) {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;top:150px;left:16px;z-index:99;background:#000c;color:#ff0;font:11px monospace;padding:4px 8px;pointer-events:none';
    document.body.appendChild(el);
    setInterval(() => {
      el.textContent = `wake pts=${pts.length} pushes=${pushes} en=${mesh.isEnabled()} vis=${mesh.isVisible} ready=${mesh.material.isReady(mesh)} p0=${pos[0].toFixed(1)},${pos[2].toFixed(1)} a0=${col[3].toFixed(2)}`;
    }, 500);
  }
  return {
    mesh,
    reset(x, z) { pts.length = 0; lx = x; lz = z; vd = 0; vt = null; },
    push(x, z, h, sp, now) {
      pushes++;
      if (DEV_MOVE) {
        // dev-only: fake 6 m/s of travel so a stationary devui ship still lays
        // a visible wake trail behind it in headless screenshots.
        sp = Math.max(Math.abs(sp), 6);
        vd += 6 * Math.min(0.1, vt === null ? 0 : (now - vt) / 1000);
        vt = now;
        x -= Math.sin(h) * vd;
        z -= Math.cos(h) * vd;
      }
      if (lx !== null && Math.hypot(x - lx, z - lz) > 40) { pts.length = 0; lx = null; } // teleport guard
      if (lx === null || Math.hypot(x - lx, z - lz) > 1.6) {
        pts.unshift({ x, z, h, sp, t: now });
        if (pts.length > WAKE_MAX) pts.pop();
        lx = x; lz = z;
      }
    },
    update(now, wave, camPos, vis) {
      while (pts.length && now - pts[pts.length - 1].t > WAKE_LIFE) pts.pop();
      const m = pts.length;
      if (m < 2) { // no degenerate first segment (teleport guard): zero all alphas
        for (let i = 0; i < WAKE_MAX * 4; i++) col[i * 4 + 3] = 0;
        mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, col);
        return;
      }
      const fogB = 0.55 * (vis || 750), fogA = vis || 750; // CPU-side fog fade
      for (let i = 0; i < m; i++) {
        const p = pts[i];
        const age = (now - p.t) / 1000;
        const d = i * 1.6; // metres behind the newest point
        const spF = 0.55 + 0.45 * Math.min(1.2, Math.abs(p.sp) / 8);
        // Kelvin widening, clamped to the hull half-beam so the wake starts at
        // the full transom width; slightly wider arms so a moving ship reads.
        const hw = Math.min(9, Math.max(2.6, d * 0.42)) * spF;
        const px = Math.cos(p.h), pz = -Math.sin(p.h); // perpendicular to heading
        // speed gate softened (0.30 floor) so low-mid speeds still leave a trail
        let fade = Math.exp(-age / 9) * Math.max(0, 1 - d / 95) * Math.min(1, 0.30 + Math.abs(p.sp) / 5);
        if (camPos) { // fade distant wakes into the sea fog instead of punching through
          const dCam = Math.hypot(p.x - ox() - camPos.x, p.z - oz() - camPos.z); // camPos is render-space
          const tt = Math.max(0, Math.min(1, (dCam - fogB) / (fogA - fogB)));
          fade *= 1 - tt * tt * (3 - 2 * tt);
        }
        const y = (wave ? wave(p.x, p.z) : 0) + 0.25;
        const armA = fade * 0.95, midA = fade * 0.30;
        const o = i * 12;
        const bx = p.x - ox(), bz = p.z - oz(); // render-space ribbon centre
        pos[o] = bx + px * hw; pos[o + 1] = y; pos[o + 2] = bz + pz * hw;
        pos[o + 3] = bx + px * hw * 0.5; pos[o + 4] = y; pos[o + 5] = bz + pz * hw * 0.5;
        pos[o + 6] = bx - px * hw * 0.5; pos[o + 7] = y; pos[o + 8] = bz - pz * hw * 0.5;
        pos[o + 9] = bx - px * hw; pos[o + 10] = y; pos[o + 11] = bz - pz * hw;
        const q = i * 16;
        col[q + 3] = armA; col[q + 7] = midA; col[q + 11] = midA; col[q + 15] = armA;
      }
      for (let i = m; i < WAKE_MAX; i++) {
        const q = i * 16;
        col[q + 3] = col[q + 7] = col[q + 11] = col[q + 15] = 0;
      }
      mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
      mesh.updateVerticesData(BABYLON.VertexBuffer.ColorKind, col);
    },
  };
}

export class ShipNet {
  // M7B: originRoot parents every per-ship node (root/tag/hpbar) so their absolute
  // float64 .position values compose to small render-space world matrices; origin
  // (the {x,z} object, mutated in place on rebase) feeds the render-space camera
  // facing/distance math and the wake ribbon. Both default to null (legacy mode).
  constructor(scene, originRoot = null, origin = null) {
    this.scene = scene; this.map = new Map();
    this.originRoot = originRoot; this.origin = origin;
  }
  snap(id, x, z, h, f, lv, ty, n, sp, hp, hm) {
    let s = this.map.get(id);
    if (!s) {
      const g = buildEntityModel(this.scene, ty, f);
      s = { g, buf: [], last: null, wake: createWake(this.scene, this.origin) };
      if (this.originRoot) g.parent = this.originRoot;
      if (n) { s.tag = makeTag(this.scene, n); if (this.originRoot) s.tag.parent = this.originRoot; }
      // Enemy healthbar (ty >= 1). The player sloop (ty 0) never gets one.
      if (ty >= 1) {
        s.hpbar = makeHealthBar(this.scene);
        if (this.originRoot) s.hpbar.root.parent = this.originRoot;
        s.hp = hp; s.hpMax = hm || hp;
        try { const b = boundsOf(g); s.hpY = Math.max(4, b.max.y + 2); } catch (_) { s.hpY = 12; }
      }
      this.map.set(id, s);
    }
    s.buf.push({ t: performance.now(), x, z, h, sp });
    if (s.buf.length > 12) s.buf.shift(); // vC: allocation-light interp buffer
    s.lv = lv; s.ty = ty;
    if (s.hpbar) { s.hp = hp; s.hpMax = hm || hp; }
  }
  remove(id) {
    const s = this.map.get(id);
    if (!s) return;
    disposeSpray(this.scene, s.g); // particle systems + observer before the meshes go
    // Ship geometry/materials are shared with the GLB template — only detach.
    for (const m of s.g.getChildMeshes()) m.dispose(false, false); // don't dispose shared geo/mats
    s.g.dispose();
    if (s.wake) { s.wake.mesh.dispose(); } // per-ship wake ribbon (Deep QC SH2)
    if (s.tag) { s.tag.material.diffuseTexture?.dispose(); s.tag.material.dispose(); s.tag.dispose(); }
    if (s.hpbar) {
      s.hpbar.bgMat.dispose(); s.hpbar.fillMat.dispose();
      s.hpbar.bg.dispose(); s.hpbar.fill.dispose(); s.hpbar.root.dispose();
    }
    this.map.delete(id);
  }
  update(now, waveFn, camPos, vis, origin) {
    // M7B: origin (or this.origin) lets the LOD/tag/healthbar math compare the
    // ABSOLUTE ship position against the RENDER-space camera correctly at any
    // map scale. s.g.position itself stays absolute — the originRoot parent
    // rebases it for the GPU.
    const org = origin || this.origin;
    const ox = org ? org.x : 0, oz = org ? org.z : 0;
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
      if (!s.g.userData) s.g.userData = {};
      s.g.userData.sp = a.sp || 0; // drives the bow-spray particle rate
      // vC LOD: ships beyond 900 m are disabled; name tags stay visible.
      if (camPos) {
        const rx = x - ox, rz = z - oz; // render-space ship pos (camPos is rebased)
        const dCam = Math.hypot(rx - camPos.x, rz - camPos.z);
        s.g.setEnabled(dCam <= 900);
        if (s.tag) {
          s.tag.position.set(x, 17, z); // absolute local under originRoot
          s.tag.rotation.y = Math.atan2(camPos.x - rx, camPos.z - rz);
          s.tag.material.alpha = Math.max(0, Math.min(1, 1.3 - dCam / 700));
        }
        if (s.hpbar) {
          const a = Math.max(0, Math.min(1, 1.3 - dCam / 700));
          s.hpbar.root.position.set(x, s.hpY || 12, z);
          s.hpbar.root.rotation.y = Math.atan2(camPos.x - rx, camPos.z - rz);
          s.hpbar.set(s.hpMax > 0 ? (s.hp || 0) / s.hpMax : 1);
          s.hpbar.fade(a);
          s.hpbar.root.setEnabled(dCam <= 900 && a > 0.02);
        }
      }
      if (s.wake) {
        s.wake.push(x, z, h, a.sp || 0, now);
        s.wake.update(now, waveFn ? (wx, wz) => waveFn(wx, wz) * 0.5 : null, camPos, vis);
      }
    }
  }
  pos(id) { const s = this.map.get(id); return s ? s.g.position : null; }
}

// Cannonball + muzzle FX. vC: preallocated pools (48 shots, 12 flash, 12 puff,
// 12 splash) — acquire/release instead of new/dispose per shot. Each pooled
// mesh owns one material clone so opacity animates per instance (Deep QC SH6).
export class Shots {
  // M7B: pooled meshes are parented to originRoot — their .position stays absolute
  // (fire()/volley()/splash() callers pass absolute coords) while the world matrix
  // rebases for the float32 GPU upload.
  constructor(scene, originRoot = null) {
    this.scene = scene;
    this.originRoot = originRoot;
    this.list = [];
    this.pools = { shot: [], flash: [], puff: [], splash: [] };
    this.free = { shot: [], flash: [], puff: [], splash: [] };
    const unlit = (name, hex, alpha) => {
      const m = new BABYLON.StandardMaterial(name, scene);
      m.emissiveColor = BABYLON.Color3.FromHexString(typeof hex === 'number' ? '#' + hex.toString(16).padStart(6, '0') : hex);
      m.disableLighting = true;
      if (alpha !== undefined) m.alpha = alpha;
      return m;
    };
    const mk = (kind, mesh, mat) => {
      mesh.isPickable = false;
      mesh.material = mat;
      mesh.setEnabled(false);
      if (this.originRoot) mesh.parent = this.originRoot;
      this.pools[kind].push(mesh);
      this.free[kind].push(mesh);
    };
    for (let i = 0; i < 48; i++) {
      mk('shot', BABYLON.MeshBuilder.CreateSphere('shot' + i, { diameter: 0.7, segments: 6 }, scene), unlit('shotMat' + i, '#2a2a2a'));
    }
    for (let i = 0; i < 12; i++) {
      mk('flash', BABYLON.MeshBuilder.CreateSphere('flash' + i, { diameter: 1.8, segments: 6 }, scene), unlit('flashMat' + i, '#ffcf6a', 0.95));
      mk('puff', BABYLON.MeshBuilder.CreateSphere('puff' + i, { diameter: 1.1, segments: 6 }, scene), unlit('puffMat' + i, '#9aa4ad', 0.35));
      const ring = BABYLON.MeshBuilder.CreateTorus('splash' + i, { diameter: 1.1, thickness: 0.3, tessellation: 12 }, scene);
      ring.bakeTransformIntoVertices(BABYLON.Matrix.Scaling(1, 0.05, 1));
      mk('splash', ring, unlit('splashMat' + i, '#eaf4ff', 0.8));
    }
  }
  _acquire(kind) {
    const m = this.free[kind].pop();
    if (m) { m.setEnabled(true); return m; }
    // pool exhausted: build one more (rare) and register it
    const mesh = this.pools[kind][0].clone(kind + 'X' + this.pools[kind].length, null, true);
    mesh.material = this.pools[kind][0].material.clone();
    mesh.setEnabled(true);
    mesh.isPickable = false;
    if (this.originRoot) mesh.parent = this.originRoot;
    this.pools[kind].push(mesh);
    return mesh;
  }
  _release(kind, m) {
    m.setEnabled(false);
    this.free[kind].push(m);
  }
  flash(x, z) {
    const m = this._acquire('flash');
    m.position.set(x, 2.4, z);
    m.scaling.setAll(1);
    this.list.push({ m, born: performance.now(), flash: true });
  }
  // powder-smoke puff: rises and fades (per-gun feedback, tides-of-fortune style)
  puff(x, z) {
    const m = this._acquire('puff');
    m.position.set(x, 2.6, z);
    m.scaling.setAll(1);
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
    const m = this._acquire('shot');
    m.position.set(x, 2.2, z);
    this.list.push({ m, dx, dz, born: performance.now(), splashed: false });
  }
  splash(x, z) {
    const m = this._acquire('splash');
    m.position.set(x, 0.4, z);
    m.scaling.setAll(1);
    this.list.push({ m, born: performance.now(), splash: true });
  }
  update() {
    const now = performance.now();
    // frame-rate independent motion (Deep QC SH5)
    const dt = this._last ? Math.min(0.05, (now - this._last) / 1000) : 0.016;
    this._last = now;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      if (s.flash) {
        const a = (now - s.born) / 140;
        s.m.scaling.setAll(1 + a * 2);
        s.m.material.alpha = 0.95 * (1 - a);
        if (a >= 1) { this._release('flash', s.m); this.list.splice(i, 1); }
      } else if (s.puff) {
        const a = (now - s.born) / 900;
        s.m.scaling.setAll(1 + a * 3.2);
        s.m.position.y += 0.02;
        s.m.material.alpha = 0.35 * (1 - a);
        if (a >= 1) { this._release('puff', s.m); this.list.splice(i, 1); }
      } else if (s.splash) {
        const a = (now - s.born) / 700;
        s.m.scaling.setAll(1 + a * 4);
        s.m.material.alpha = 0.8 * (1 - a);
        if (a >= 1) { this._release('splash', s.m); this.list.splice(i, 1); }
      } else {
        s.m.position.x += s.dx * 120 * dt;
        s.m.position.z += s.dz * 120 * dt;
        if (now - s.born > 600) { this.splash(s.m.position.x, s.m.position.z); this._release('shot', s.m); this.list.splice(i, 1); }
      }
    }
  }
}