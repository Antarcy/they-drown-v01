// ============================================================================
// lighting.js — SPEC §17 lighting + post-processing (self-contained module).
//
// Exports:
//   initLighting(scene, opts?)  -> LightingSystem   (also stored as singleton)
//   updateLighting(ctx)         -> void             (ctx = { nowMs, zone, weather? })
//
// ctx.zone may be: layer index (number), layer key/name (string), or
// { layer } object — resolved against LAYERS from /shared/world.js (READ-ONLY).
// ctx.weather may be: { state: 'CALM'|'BREEZE'|'GALE'|'TEMPEST', fog: 0..1,
// vis: meters, sun: 0..1 } (same shape weather.js publishes). Optional.
//
// Contents:
//   1. Cascaded shadow maps near the camera (3 cascades, pragmatic rig —
//      Babylon has NO built-in CSM; see docs below).
//   2. Pragmatic "clustered" lighting: distance culling + active-light budget
//      for many point lights (lanterns / muzzle flashes / fires). NOT true
//      clustered/tilted-forward+ — limitation documented at the bottom.
//   3. Volumetric light scattering (god rays) for lighthouses / ghost waters,
//      best-effort with a documented no-op fallback.
//   4. Post-processing: ACES tone mapping, restrained bloom, FXAA + MSAA,
//      per-zone color grading (custom grade post-process, zone palettes read
//      from game/shared/world.js LAYERS — read-only).
//   5. WebGPU AND WebGL2: everything is capability-gated; WebGPU-only paths
//      (higher MSAA) fall back on WebGL2, and every effect is try/caught with
//      a graceful degradation path.
//
// NOT wired into main.js (owner rule: another agent owns main.js this round).
// Verified standalone via viewer-lighting.html.
// ============================================================================

import { LAYERS } from '/shared/world.js';

// ---------------------------------------------------------------------------
// capability detection
// ---------------------------------------------------------------------------
function detectBackend(engine) {
  const isWebGPU = !!(typeof BABYLON.WebGPUEngine !== 'undefined' && engine instanceof BABYLON.WebGPUEngine);
  const webglVersion = isWebGPU ? 0 : (engine.webGLVersion || 0);
  return {
    isWebGPU,
    isWebGL2: !isWebGPU && webglVersion >= 2,
    isWebGL1: !isWebGPU && webglVersion === 1,
    // MSAA sample count: WebGPU handles 4x cheaply; WebGL2 2x is safe;
    // WebGL1 gets none (gated — the task requires capability checks).
    msaaSamples: isWebGPU ? 4 : (webglVersion >= 2 ? 2 : 0),
  };
}

// ---------------------------------------------------------------------------
// zone palette resolution (shared/world.js LAYERS — read-only)
// ---------------------------------------------------------------------------
const _zoneCache = new Map(); // layer id -> Color3 (lazy; BABYLON may not exist at import time)
function zoneColor3(zone) {
  let layer = null;
  if (zone == null) return null;
  if (typeof zone === 'number') layer = zone;
  else if (typeof zone === 'string') {
    const k = zone.toLowerCase();
    const found = LAYERS.find((l) => l.key === k || l.name.toLowerCase() === k);
    layer = found ? found.id : null;
  } else if (typeof zone === 'object' && typeof zone.layer === 'number') layer = zone.layer;
  if (layer == null || layer < 0 || layer >= LAYERS.length) return null;
  if (!_zoneCache.has(layer)) {
    _zoneCache.set(layer, BABYLON.Color3.FromHexString(LAYERS[layer].color));
  }
  return _zoneCache.get(layer);
}

// ---------------------------------------------------------------------------
// cascaded shadow rig
// ---------------------------------------------------------------------------
// Babylon.js has no built-in cascaded shadow maps (open feature request since
// v4; ShadowGenerator is strictly one-generator-per-light). Pragmatic rig:
//   - 3 DirectionalLights sharing the sun direction, one per cascade, each
//     with its own ShadowGenerator and progressively larger ortho frusta.
//   - Each frame, every tracked mesh is assigned to the cascade whose radius
//     contains it (distance from camera focus) via light.includedOnlyMeshes,
//     so each mesh is lit + shadowed by exactly ONE sun light (no double
//     lighting, bounded shadow draw cost).
//   - Limitation: hard cascade borders (no shader-side blend); mitigated by
//     overlapping ranges + PCF filtering. Documented, accepted.
// ---------------------------------------------------------------------------
const DEFAULT_CASCADES = [
  { radius: 55,  mapSize: 1024 }, // near: crisp
  { radius: 190, mapSize: 1024 }, // mid
  { radius: 520, mapSize: 1024 }, // far: cheap coverage
];

function createCascadeRig(scene, engine, opts) {
  const caps = detectBackend(engine);
  const cascades = (opts && opts.cascades) || DEFAULT_CASCADES;
  const dir = (opts && opts.sunDirection) ? opts.sunDirection.clone() : new BABYLON.Vector3(0.512, -0.768, -0.384).normalize();
  const sunColor = (opts && opts.sunColor) ? opts.sunColor.clone() : BABYLON.Color3.FromHexString('#fff0d6');
  const sunIntensity = (opts && opts.sunIntensity != null) ? opts.sunIntensity : 1.6;

  const lights = [];
  const gens = [];
  for (let i = 0; i < cascades.length; i++) {
    const c = cascades[i];
    const light = new BABYLON.DirectionalLight('tdSunCascade' + i, dir.clone(), scene);
    light.diffuse = sunColor.clone();
    light.specular = sunColor.clone();
    light.intensity = sunIntensity;
    light.autoUpdateExtends = false; // respect our explicit ortho bounds
    light.shadowMinZ = 1;
    light.shadowMaxZ = (c.radius + 120) * 2;
    light.orthoLeft = -c.radius * 1.2;
    light.orthoRight = c.radius * 1.2;
    light.orthoTop = c.radius * 1.2;
    light.orthoBottom = -c.radius * 1.2;
    light.includedOnlyMeshes = []; // filled per-frame by assignment

    let sg = null;
    try {
      sg = new BABYLON.ShadowGenerator(c.mapSize, light);
      // PCF soft shadows where supported; hard shadows are the fallback.
      try {
        sg.usePercentageCloserFiltering = true;
        sg.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM;
      } catch (_) { /* keep hard shadows */ }
      sg.bias = 0.0008;
      sg.normalBias = 0.02;
      sg.darkness = 0.25; // shadows stay readable, not pitch black
      if (sg.getShadowMap()) sg.getShadowMap().refreshRate = 1; // every frame (camera moves)
    } catch (e) {
      console.warn('[lighting] ShadowGenerator cascade ' + i + ' failed, hard shadows only:', e && e.message);
      sg = null;
    }
    lights.push(light);
    gens.push(sg);
  }

  // mesh -> cascade assignment bookkeeping (rebuild lists only when changed)
  const assign = new Map(); // mesh -> cascade index (-1 = none)
  let casters = (opts && opts.casters) || null;   // explicit lists optional
  let receivers = (opts && opts.receivers) || null;

  function trackedMeshes() {
    if (receivers) return receivers;
    return scene.meshes.filter((m) => m.getTotalVertices && m.getTotalVertices() > 0 &&
      m.isEnabled() && !(m.metadata && m.metadata.tdNoShadow));
  }
  function isCaster(m) {
    if (casters) return casters.indexOf(m) !== -1;
    return !(m.metadata && m.metadata.tdNoShadowCast);
  }

  function update(focus) {
    let dirty = false;
    const lists = cascades.map(() => []);
    const meshes = trackedMeshes();
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      let cx = m.position.x, cy = m.position.y, cz = m.position.z;
      const bi = m.getBoundingInfo && m.getBoundingInfo();
      if (bi && bi.boundingBox) {
        const c = bi.boundingBox.centerWorld;
        cx = c.x; cy = c.y; cz = c.z;
      }
      const dx = cx - focus.x, dy = cy - focus.y, dz = cz - focus.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let ci = cascades.length - 1; // beyond far cascade: still lit by the far sun
      for (let k = 0; k < cascades.length; k++) {
        if (d < cascades[k].radius) { ci = k; break; }
      }
      if (assign.get(m) !== ci) { assign.set(m, ci); dirty = true; }
      lists[ci].push(m);
    }
    if (!dirty) return;
    for (let k = 0; k < cascades.length; k++) {
      lights[k].includedOnlyMeshes = lists[k];
      if (gens[k]) {
        const rl = gens[k].getShadowMap().renderList;
        rl.length = 0;
        for (let i = 0; i < lists[k].length; i++) {
          if (isCaster(lists[k][i])) rl.push(lists[k][i]);
        }
      }
    }
  }

  function setSunDirection(d) {
    dir.copyFrom(d).normalize();
    for (const l of lights) l.direction.copyFrom(dir);
  }
  function setSunIntensity(v) { for (const l of lights) l.intensity = v; }
  function setSunColor(c) { for (const l of lights) { l.diffuse.copyFrom(c); l.specular.copyFrom(c); } }

  function position(focus) {
    // keep each cascade's shadow frustum centered on the camera focus
    for (let k = 0; k < cascades.length; k++) {
      const r = cascades[k].radius;
      lights[k].position.set(
        focus.x - dir.x * (r + 100),
        focus.y - dir.y * (r + 100),
        focus.z - dir.z * (r + 100)
      );
    }
  }

  function dispose() {
    for (const g of gens) if (g) g.dispose();
    for (const l of lights) l.dispose();
  }

  return { caps, lights, gens, update, position, setSunDirection, setSunIntensity, setSunColor, dispose,
           setLists(c, r) { casters = c; receivers = r; } };
}

// ---------------------------------------------------------------------------
// pragmatic clustered lighting (distance culling + active-light budget)
// ---------------------------------------------------------------------------
// Babylon has no clustered/tilted-forward+ renderer. This is the pragmatic
// version the task allows: dynamic point lights are registered with a range,
// culled by distance to the camera each frame, and only the nearest
// `maxActive` (default 8) stay enabled. Everything else is disabled, which
// keeps shader permutations and per-material light counts bounded
// (material.maxSimultaneousLights defaults to 4 — raise it on hero materials
// if you want more). LIMITATION: lights beyond the budget pop in/out instead
// of fading; no per-tile light lists. Documented, accepted.
// ---------------------------------------------------------------------------
function createLightBudget(scene) {
  const entries = []; // { light, range, priority, expiry }
  let maxActive = 8;

  function register(light, o) {
    o = o || {};
    const e = { light, range: o.range != null ? o.range : 60, priority: o.priority || 0, expiry: 0 };
    entries.push(e);
    light.range = e.range;
    light.setEnabled(false); // budget decides
    return e;
  }
  function unregister(light) {
    const i = entries.findIndex((e) => e.light === light);
    if (i !== -1) entries.splice(i, 1);
  }
  // auto-off helper for muzzle flashes / explosions
  function pulse(light, durationMs, nowMs) {
    const e = entries.find((x) => x.light === light);
    if (e) e.expiry = nowMs + durationMs;
    light.setEnabled(true);
  }

  function update(camPos, nowMs) {
    const cand = [];
    for (const e of entries) {
      if (e.expiry && nowMs > e.expiry) { e.light.setEnabled(false); e.expiry = 0; continue; }
      const d = BABYLON.Vector3.Distance(e.light.position, camPos);
      if (d > e.range * 1.6) { e.light.setEnabled(false); continue; }
      cand.push({ e, d });
    }
    cand.sort((a, b) => (b.e.priority - a.e.priority) || (a.d - b.d));
    for (let i = 0; i < cand.length; i++) {
      cand[i].e.light.setEnabled(i < maxActive);
    }
  }

  return { register, unregister, pulse, update,
           setMaxActive(n) { maxActive = n; },
           get activeCount() { return entries.filter((e) => e.light.isEnabled()).length; },
           dispose() { entries.length = 0; } };
}

// ---------------------------------------------------------------------------
// volumetric light scattering (god rays) — best effort
// ---------------------------------------------------------------------------
// Babylon's VolumetricLightScatteringPostProcess renders radial blur from a
// source MESH's screen position — perfect for a lighthouse lamp or the ghost
// waters' glow. One VLS pass per camera (Babylon limitation): setVolumetricSource
// swaps the emitter mesh. If construction fails (backend quirk), we degrade to
// a no-op and report vlsAvailable=false — the game can then fake shafts with
// additive cone meshes. Gated behind a capability check + try/catch.
// ---------------------------------------------------------------------------
function createVolumetrics(scene, engine) {
  let vls = null;
  let emitter = null;
  let available = typeof BABYLON.VolumetricLightScatteringPostProcess !== 'undefined';

  function setSource(mesh, o) {
    o = o || {};
    if (!available) return false;
    if (vls) { try { vls.dispose(camera_ref()); } catch (_) {} vls = null; }
    emitter = mesh || null;
    if (!emitter) return true;
    const cam = scene.activeCamera;
    if (!cam) return false;
    try {
      // NOTE: the 5th ctor arg is the blur SAMPLE COUNT (integer, ~50-100),
      // not a ratio — a float here breaks the NUM_SAMPLES shader define.
      vls = new BABYLON.VolumetricLightScatteringPostProcess(
        'tdVLS', 1.0, cam, emitter, 70,
        BABYLON.Texture.BILINEAR_SAMPLINGMODE, engine, false
      );
      vls.exposure = o.exposure != null ? o.exposure : 0.18;
      vls.decay = o.decay != null ? o.decay : 0.965;
      vls.weight = o.weight != null ? o.weight : 0.65;
      return true;
    } catch (e) {
      console.warn('[lighting] VolumetricLightScatteringPostProcess unavailable:', e && e.message);
      available = false;
      vls = null;
      return false;
    }
  }
  function camera_ref() { return scene.activeCamera; }

  return {
    setSource,
    get available() { return available; },
    get active() { return !!vls; },
    dispose() { if (vls) { try { vls.dispose(scene.activeCamera); } catch (_) {} vls = null; } },
  };
}

// ---------------------------------------------------------------------------
// per-zone color grading post-process (custom, backend-agnostic)
// ---------------------------------------------------------------------------
// A tiny lift/gamma/gain-style grade toward the zone palette color, applied
// AFTER the DefaultRenderingPipeline (so it grades tone-mapped LDR output —
// the conventional place for grading). Custom shader = deterministic on both
// WebGL2 and WebGPU (Babylon transpiles the GLSL), no ColorCurves API risk.
// ---------------------------------------------------------------------------
function registerGradeShader() {
  if (BABYLON.Effect.ShadersStore['tdZoneGradeFragmentShader']) return;
  BABYLON.Effect.ShadersStore['tdZoneGradeFragmentShader'] = `
    precision highp float;
    varying vec2 vUV;
    uniform sampler2D textureSampler;
    uniform vec3 uTint;      // zone palette color (linear-ish)
    uniform float uStrength; // 0..1 blend toward tinted grade
    uniform float uSat;      // saturation multiplier
    void main(void) {
      vec4 c = texture2D(textureSampler, vUV);
      // gentle multiply grade: tint normalized around mid-gray so brights stay bright
      vec3 t = normalize(uTint + vec3(0.001)) * 1.35;
      vec3 graded = mix(c.rgb, c.rgb * t, uStrength);
      float l = dot(graded, vec3(0.299, 0.587, 0.114));
      graded = mix(vec3(l), graded, uSat);
      gl_FragColor = vec4(graded, c.a);
    }`;
}

function createZoneGrader(scene) {
  registerGradeShader();
  const cam = scene.activeCamera;
  let pp = null;
  const cur = { tint: new BABYLON.Color3(1, 1, 1), strength: 0, sat: 1 };
  const target = { tint: new BABYLON.Color3(1, 1, 1), strength: 0, sat: 1 };
  let blendSec = 5; // zone transitions blend (SPEC wants slow blends; harness-friendly default)

  if (cam) {
    try {
      pp = new BABYLON.PostProcess('tdZoneGrade', 'tdZoneGrade',
        ['uTint', 'uStrength', 'uSat'], null, 1.0, cam);
      pp.onApply = (effect) => {
        effect.setColor3('uTint', cur.tint);
        effect.setFloat('uStrength', cur.strength);
        effect.setFloat('uSat', cur.sat);
      };
    } catch (e) {
      console.warn('[lighting] zone grade post-process failed:', e && e.message);
      pp = null;
    }
  }

  function setZone(zone) {
    const c = zoneColor3(zone);
    if (!c) return;
    target.tint.copyFrom(c);
    target.strength = 0.30;
    // deeper zones read colder/darker: desaturate slightly with depth
    let layer = 0;
    if (typeof zone === 'number') layer = zone;
    else if (zone && typeof zone.layer === 'number') layer = zone.layer;
    target.sat = Math.max(0.55, 1 - layer * 0.025);
  }

  function update(dtSec) {
    if (!pp) return;
    const k = Math.min(1, dtSec / Math.max(0.001, blendSec));
    BABYLON.Color3.LerpToRef(cur.tint, target.tint, k, cur.tint);
    cur.strength += (target.strength - cur.strength) * k;
    cur.sat += (target.sat - cur.sat) * k;
  }

  return { setZone, update, get active() { return !!pp; },
           setBlend(sec) { blendSec = sec; },
           dispose() { if (pp) { try { pp.dispose(cam); } catch (_) {} pp = null; } } };
}

// ---------------------------------------------------------------------------
// main system
// ---------------------------------------------------------------------------
let _system = null; // singleton so updateLighting(ctx) works without plumbing

function initLighting(scene, opts) {
  opts = opts || {};
  const engine = scene.getEngine();
  const caps = detectBackend(engine);
  const cam = opts.camera || scene.activeCamera;

  // --- post pipeline: ACES tone mapping + restrained bloom + AA ---
  let pipeline = null;
  try {
    pipeline = new BABYLON.DefaultRenderingPipeline('tdPost', true, scene, cam ? [cam] : []);
    pipeline.fxaaEnabled = true;
    if (caps.msaaSamples > 0) {
      try { pipeline.samples = caps.msaaSamples; } catch (_) { /* MSAA unsupported */ }
    }
    // restrained bloom: only real light sources (lamps, fire, muzzle) bloom
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.82;
    pipeline.bloomWeight = 0.22;
    pipeline.bloomKernel = 64;
    pipeline.bloomScale = 0.5;
    // ACES tone mapping (feature-detected; STANDARD is the fallback)
    const ip = pipeline.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = (BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES != null)
      ? BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES
      : BABYLON.ImageProcessingConfiguration.TONEMAPPING_STANDARD;
    ip.contrast = 1.12;
    ip.exposure = 1.05;
    // subtle vignette for sea-horizon mood
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 1.4;
    ip.vignetteStretch = 0.1;
    ip.vignetteColor = new BABYLON.Color4(0, 0, 0, 0);
    ip.vignetteBlendMode = BABYLON.ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
  } catch (e) {
    console.warn('[lighting] DefaultRenderingPipeline failed, rendering without post:', e && e.message);
    pipeline = null;
  }

  const rig = createCascadeRig(scene, engine, opts);
  const budget = createLightBudget(scene);
  const vol = createVolumetrics(scene, engine);
  const grader = createZoneGrader(scene);

  const system = {
    caps, pipeline, rig, budget, vol, grader,
    _lastMs: 0,
    _fog: 0,

    // --- public helpers for the game ---
    setSunDirection(d) { rig.setSunDirection(d); },
    setSunIntensity(v) { rig.setSunIntensity(v); },
    setSunColor(c) { rig.setSunColor(c); },
    registerLight(light, o) { return budget.register(light, o); },
    unregisterLight(light) { budget.unregister(light); },
    pulseLight(light, ms, nowMs) { budget.pulse(light, ms, nowMs || performance.now()); },
    setVolumetricSource(mesh, o) { return vol.setSource(mesh, o); },
    setShadowLists(casters, receivers) { rig.setLists(casters, receivers); },

    // --- per-frame ---
    update(ctx) {
      ctx = ctx || {};
      const nowMs = ctx.nowMs != null ? ctx.nowMs : performance.now();
      const dtSec = this._lastMs ? Math.min(0.25, (nowMs - this._lastMs) / 1000) : 0.016;
      this._lastMs = nowMs;

      const camera = scene.activeCamera;
      if (!camera) return;
      const focus = camera.position;

      // cascaded shadows follow the camera
      rig.position(focus);
      rig.update(focus);

      // light budget culling
      budget.update(focus, nowMs);

      // zone grading
      if (ctx.zone != null) grader.setZone(ctx.zone);
      grader.update(dtSec);

      // weather mood (optional): fog dims + vignettes, tempest desaturates
      const w = ctx.weather;
      if (w) {
        const fog = typeof w.fog === 'number' ? Math.max(0, Math.min(1, w.fog)) : this._fog;
        this._fog = fog;
        if (pipeline) {
          const ip = pipeline.imageProcessing;
          ip.exposure = 1.05 * (1 - fog * 0.18);
          ip.vignetteWeight = 1.4 + fog * 2.2;
          ip.contrast = (w.state === 'TEMPEST') ? 1.25 : 1.12;
        }
        grader.setBlend(5);
      }
    },

    diagnostics() {
      return {
        backend: caps.isWebGPU ? 'webgpu' : (caps.isWebGL2 ? 'webgl2' : (caps.isWebGL1 ? 'webgl1' : 'unknown')),
        msaaSamples: caps.msaaSamples,
        pipelineActive: !!pipeline,
        toneMapping: !!(pipeline && pipeline.imageProcessing.toneMappingEnabled),
        toneMappingType: pipeline ? pipeline.imageProcessing.toneMappingType : -1,
        bloom: !!(pipeline && pipeline.bloomEnabled),
        fxaa: !!(pipeline && pipeline.fxaaEnabled),
        shadowCascades: rig.gens.filter(Boolean).length,
        shadowCasters: rig.gens.reduce((n, g) => n + (g ? g.getShadowMap().renderList.length : 0), 0),
        activeLights: budget.activeCount,
        volumetricActive: vol.active,
        volumetricAvailable: vol.available,
        gradeActive: grader.active,
      };
    },

    dispose() {
      rig.dispose(); budget.dispose(); vol.dispose(); grader.dispose();
      if (pipeline) { try { pipeline.dispose(); } catch (_) {} pipeline = null; }
      if (_system === system) _system = null;
    },
  };

  _system = system;
  return system;
}

// Module-level update so main.js can wire a single call: updateLighting(ctx)
function updateLighting(ctx) {
  if (_system) _system.update(ctx);
}

export { initLighting, updateLighting };
export default initLighting;

// ---------------------------------------------------------------------------
// DOCUMENTED LIMITATIONS (SPEC §17)
// ---------------------------------------------------------------------------
// 1. Cascaded shadows: Babylon has no built-in CSM. This rig uses 3
//    directional lights + ShadowGenerators with distance-based mesh
//    assignment. Hard cascade borders (no shader blend); ranges overlap and
//    PCF softens edges. Shadow maps are 1024² per cascade.
// 2. "Clustered" lighting: NOT true clustered/tilted-forward+. Distance
//    culling + a max-active budget (default 8 point lights). Per-material
//    light count is still bounded by material.maxSimultaneousLights (4 by
//    default). Lights beyond the budget pop rather than fade.
// 3. Volumetrics: one VolumetricLightScatteringPostProcess per camera, driven
//    by a source MESH (lighthouse lamp / ghost glow). If the backend rejects
//    it, we no-op and report volumetricAvailable=false (fake shafts with
//    additive cones instead). No true raymarched fog scattering.
// 4. WebGPU: MSAA 4x on WebGPU, 2x on WebGL2, none on WebGL1. All effects
//    try/caught. The grade post-process uses a custom shader (transpiled by
//    Babylon on WebGPU) — verified in the harness on whatever backend Edge
//    provides; the gating logic is backend-agnostic.
// ============================================================================