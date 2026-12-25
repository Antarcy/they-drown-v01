// They Drown — Babylon vC asset registry & loader.
// All models are procedurally generated GLBs (tools/assetgen) served from
// /client/assets/models/<quality>/<name>.glb. Quality: 'full' | 'lite'
// (?q=lite on the URL forces the performance pack everywhere).
//
// Conventions baked into every GLB: +Y up, +Z forward, origin at the base
// (waterline for ships/creatures, feet/bottom for crew & props), meters.
//
// Usage:
//   import { spawnAsset, loadAsset, ASSET_CATEGORIES } from './models.js';
//   const node = await spawnAsset(scene, 'kraken', { pos: v3, rotY: 1.2, scale: 1 });

export const MODEL_QUALITY =
  (new URLSearchParams(location.search).get('q')) || 'full';

// Real mint.gg CC0 filenames on disk (assets/models/full/<name>.glb). Kept in
// sync with the showroom (viewer.html) and ships.js TY_MODELS so every registry
// points at files that actually exist.
export const ASSET_CATEGORIES = {
  ships: [
    'small-fishing-boat', 'small-sailing-dinghy', 'pirate-rowboat', 'survival-wooden-raft',
    'caravel-sailing-ship', 'medieval-cog-ship', 'two-masted-schooner', 'chinese-junk-ship',
    'wooden-sailing-galleon', 'three-masted-tall-ship', 'large-sailing-yacht', 'blue-hull-sailing-yacht',
    'pirate-ship', 'low-poly-pirate-ship', 'viking-longship', 'dragon-boat', 'shipwreck',
  ],
  monsters: [
    'great-white-shark', 'megalodon-shark', 'hammerhead-shark', 'loch-ness-monster',
    'sea-serpent-monster', 'tentacled-sea-monster', 'giant-squid', 'kraken-tentacle', 'kraken-sea-monster',
  ],
  crew: ['skeleton-pirate', 'ghost-character', 'shark-pirate', 'pirate-shark-warrior'],
  props: [
    'palm-tree', 'pirate-island-hideout', 'abandoned-lighthouse', 'wooden-treasure-chest',
    'pirate-gold-chest', 'pirate-flag', 'ship-cannon', 'old-iron-cannon', 'limestone-boulder',
    'weathered-boulder', 'lateral-sea-marker-buoy',
  ],
};

export const ALL_ASSETS = Object.values(ASSET_CATEGORIES).flat();

const cache = new Map(); // name -> Promise<TransformNode> template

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

// Deep-clone a node hierarchy sharing geometry + materials.
function cloneNode(src, parent, scene) {
  if (src instanceof BABYLON.Mesh) {
    // glTF roots can be geometry-less Meshes with the real geometry as
    // children — clone() with doNotCloneChildren=true would drop them.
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

/** Load (and cache) an asset template. Returns a TransformNode root. */
export function loadAsset(scene, name, quality = MODEL_QUALITY) {
  const key = `${quality}:${name}`;
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const res = await BABYLON.SceneLoader.ImportMeshAsync(
      '', `/client/assets/models/${quality}/`, `${name}.glb`, scene);
    const root = new BABYLON.TransformNode(name, scene);
    for (const m of res.meshes) {
      if (!m.parent) m.parent = root;
    }
    // Freeze world matrices of static template parts for perf.
    for (const m of collectMeshes(root)) m.doNotSyncBoundingInfo = true;
    return root;
  })();
  cache.set(key, p);
  return p;
}

/** Spawn a cloned instance of an asset.
 *  opts: { pos: Vector3, rotY: radians, scale: number, quality } */
export async function spawnAsset(scene, name, opts = {}) {
  const tpl = await loadAsset(scene, name, opts.quality || MODEL_QUALITY);
  const root = new BABYLON.TransformNode(name + '_inst', scene);
  cloneNode(tpl, root, scene);
  if (opts.pos) root.position.copyFrom(opts.pos);
  if (opts.rotY) root.rotation.y = opts.rotY;
  if (opts.scale) root.scaling.setAll(opts.scale);
  return root;
}

/** Preload a list of assets (fire-and-forget warmup). */
export function preloadAssets(scene, names) {
  return Promise.all(names.map((n) => loadAsset(scene, n).catch(() => null)));
}

/** Bounds of a spawned/cloned asset root (world space). */
export function assetBounds(root) {
  return boundsOf(root);
}

// M5: baked-island loader support (additive — does not touch the template
// cache above). Baked island GLBs live outside the quality-pack tree, at
// /client/assets/models/islands/island-<idx>.glb, and are loaded once each
// (not cloned), so they get their own small helper instead of loadAsset().
const islandCache = new Map(); // idx -> Promise<ImportMeshesOption> | null

/** Probe whether a baked island GLB exists (HEAD; cheap — no body download). */
export async function islandGLBExists(idx) {
  try {
    const r = await fetch(`/client/assets/models/islands/island-${idx}.glb`, { method: 'HEAD' });
    return r.ok;
  } catch { return false; }
}

/** Load (and memoize) a baked island GLB. Resolves null when the file is
 *  missing/unreadable so callers can keep their fallback placeholder. */
export function loadIslandGLB(scene, idx) {
  if (islandCache.has(idx)) return islandCache.get(idx);
  const p = (async () => {
    if (!(await islandGLBExists(idx))) return null;
    try {
      return await BABYLON.SceneLoader.ImportMeshAsync(
        '', '/client/assets/models/islands/', `island-${idx}.glb`, scene);
    } catch { return null; }
  })();
  islandCache.set(idx, p);
  return p;
}