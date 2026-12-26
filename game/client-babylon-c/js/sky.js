// They Drown — Babylon vC sky: physically-based atmosphere + 60-min day/night cycle.
// SPEC §17 (first half of the atmosphere pass). Additive module: main.js only adds
// an import + one initSky() + one updateSky() call. Water (sea.js/fftsea.js/ocean/*)
// and camera code are untouched.
//
// APPROACH (researched 2026-12-25):
//   BABYLON.SkyMaterial — the Preetham physically-based atmospheric-scattering sky
//   from the Babylon materials library. Chosen because:
//     1. It is ALREADY loaded by index.html (babylonjs.materials.min.js) — no new
//        CDN pin, no boot risk.
//     2. It ships GLSL + WGSL shader variants (see packages/dev/materials/src/sky/
//        skyMaterial.ts — _ShaderImportLoader with wgsl/ entries), so it works on
//        BOTH WebGPU and WebGL2 (the game prefers WebGPU, falls back to WebGL2).
//        Source: https://raw.githubusercontent.com/BabylonJS/Babylon.js/master/packages/dev/materials/src/sky/skyMaterial.ts
//        Docs:   https://doc.babylonjs.com/toolsAndResources/assetLibraries/materialsLibrary/skyMat
//     3. The FFT-ocean path (ocean-demo.js SkyBox) already uses it and already wires
//        a ReflectionProbe → scene.environmentTexture + sun-light sync that reacts to
//        sunPosition changes — driving sunPosition gives us IBL + lighting for free.
//   SkyMaterial has no moon/stars/clouds, so a second transparent "overlay" dome
//   (custom shader, depth-TESTED so islands occlude it) adds: procedural starfield,
//   moon disc + glow, and weather-reactive fbm clouds. Weather state is READ from
//   globalThis.__tdSkyPal (published by weather.js set()) — weather.js is not edited.
//
// DAY/NIGHT CYCLE: 60 real minutes per full day, driven CLIENT-SIDE from a shared
// epoch constant (Date.now()-based). NOTE: server-authoritative time sync is
// DEFERRED — game/server/server.js has uncommitted parallel work and must not be
// edited; when the server exposes a time/phase message, feed it into setPhase()
// here instead of the local epoch math.

const CYCLE_MS = 60 * 60 * 1000;                       // 60-minute day
// Shared epoch: 2026-01-01T00:00:00Z. Phase 0 = sunrise, 0.25 = noon, 0.5 = sunset,
// 0.75 = midnight. Any wall-clock time maps deterministically onto the cycle.
const EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
let epochOffsetMs = 0;                                 // test hook shifts the phase

// ---------- overlay shader: stars + moon + weather clouds ----------
const OV_VERT = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vD;
void main(){
  vD = normalize(position);
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const OV_FRAG = /* glsl */ `
precision highp float;
varying vec3 vD;
uniform float uTime;
uniform float uNight;      // 0 day → 1 night (stars/moon fade in)
uniform vec3  uSunDir;     // normalized direction TOWARD the sun
uniform vec3  uMoonDir;    // normalized direction TOWARD the moon
uniform float uCloudCover; // 0..1 from weather state
uniform vec3  uCloudTint;
float hash13(vec3 p){
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float hash12(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1, 0)), c = hash12(i + vec2(0, 1)), d = hash12(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++){ s += a * vnoise(p); p *= 2.13; a *= 0.5; }
  return s;
}
void main(){
  vec3 d = normalize(vD);
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // --- stars: hashed cells on the direction sphere, twinkle, fade in at night ---
  if (uNight > 0.003 && d.y > 0.0){
    vec3 cell = floor(d * 260.0);
    float h = hash13(cell);
    if (h > 0.9915){
      float mag = (h - 0.9915) / 0.0085;                 // 0..1 brightness rank
      float tw = 0.72 + 0.28 * sin(uTime * 2.4 + h * 91.0);
      float star = mag * tw * smoothstep(0.0, 0.12, d.y);
      col += vec3(0.82, 0.87, 1.0) * star;
      alpha = max(alpha, star);
    }
  }

  // --- moon: crisp disc + soft glow, opposite the sun, night-only ---
  if (uNight > 0.003){
    float md = dot(d, uMoonDir);
    float disc = smoothstep(0.99955, 0.99975, md);       // ~1.7 deg angular radius
    float glow = pow(max(md, 0.0), 220.0) * 0.35;
    // simple maria shading so the disc is not a flat circle
    float maria = 0.82 + 0.18 * vnoise(d.xz * 900.0 + d.y * 300.0);
    float m = (disc * maria + glow) * uNight;
    col += vec3(0.88, 0.90, 0.98) * m;
    alpha = max(alpha, clamp(m, 0.0, 1.0));
  }

  // --- clouds: fbm sheet projected onto the dome, coverage/tint from weather ---
  if (uCloudCover > 0.01 && d.y > 0.015){
    vec2 cp = d.xz / max(d.y, 0.08) * 5.0 + vec2(uTime * 0.010, uTime * 0.006);
    float n = fbm(cp);
    float thr = mix(0.88, 0.22, uCloudCover);
    float cl = smoothstep(thr, thr + 0.30, n);
    float fade = smoothstep(0.015, 0.16, d.y);           // melt into the horizon seam
    float a = cl * fade * (0.55 + 0.45 * uCloudCover);
    col += uCloudTint * a;
    alpha = max(alpha, a);
  }

  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

// ---------- base sky dome shader (opaque Preetham-style gradient) ----------
// The materials-library SkyMaterial on ocean-demo's skyBox draws NOTHING on this
// WebGPU build (verified 2026-12-25: mesh renders with a StandardMaterial but the
// SkyMaterial produces no pixels, so the "sky" was just the clear colour). This
// own shader dome — same technique as the overlay (custom ShaderMaterial, which
// DOES render) — owns the base atmosphere look on every path.
const SKY_BASE_FRAG = /* glsl */ `
precision highp float;
varying vec3 vD;
uniform vec3  uSunDir;   // normalized direction TOWARD the sun
uniform float uNight;    // 0 day → 1 night
uniform float uWarm;     // 0..1 sunset/sunrise band
uniform float uCover;    // 0..1 cloud cover (mild dimming)
void main(){
  vec3 d = normalize(vD);
  // palettes (linear-ish; the post pipeline tone-maps)
  vec3 zenDay  = vec3(0.085, 0.28, 0.62);
  vec3 horDay  = vec3(0.48, 0.66, 0.85);
  vec3 zenDusk = vec3(0.10, 0.11, 0.26);
  vec3 horDusk = vec3(0.95, 0.38, 0.14);
  vec3 zenNight = vec3(0.012, 0.020, 0.055);
  vec3 horNight = vec3(0.030, 0.055, 0.105);
  vec3 zen = mix(mix(zenDay, zenDusk, uWarm), zenNight, uNight);
  vec3 hor = mix(mix(horDay, horDusk, uWarm), horNight, uNight);
  float t = pow(clamp(d.y, 0.0, 1.0), 0.55);
  vec3 col = mix(hor, zen, t);
  // below the horizon line, blend toward the horizon tint (sea hides most of it)
  col = mix(hor * 0.8, col, smoothstep(-0.03, 0.04, d.y));
  // sun disc + two-term glow, faded out at night
  float sd = dot(d, uSunDir);
  float disc = smoothstep(0.99990, 0.99998, sd);
  float glow = pow(max(sd, 0.0), 48.0) * 0.35 + pow(max(sd, 0.0), 8.0) * 0.10;
  vec3 sunCol = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.95, 0.85), 1.0 - uWarm);
  col += sunCol * (disc * 1.1 + glow) * (1.0 - uNight * 0.92);
  // mild dimming under heavy cloud
  col *= 1.0 - uCover * 0.22;
  gl_FragColor = vec4(col, 1.0);
}
`;

// ---------- weather → cloud lookups (READ-ONLY integration with weather.js) ----------
// weather.js set() publishes globalThis.__tdSkyPal = { key, ... } every weather msg.
const CLOUD_COVER = { CALM: 0.12, BREEZE: 0.30, GALE: 0.62, TEMPEST: 0.88 };
const CLOUD_TINT = {
  CALM: [0.96, 0.97, 0.99], BREEZE: [0.91, 0.94, 0.97],
  GALE: [0.66, 0.72, 0.78], TEMPEST: [0.40, 0.45, 0.50],
};
// per-state light scale, mirroring weather.js PRESET (sunI/hemiI ÷ BREEZE baseline)
const LIGHT_SCALE = { CALM: [1.16, 1.06], BREEZE: [1.0, 1.0], GALE: [0.63, 0.78], TEMPEST: [0.32, 0.56] };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

let sceneRef = null;
let fftSkyMat = null;      // SkyMaterial on the FFT-ocean skyBox (WebGPU path) — may be null
let myDome = null, myDomeMat = null;   // Gerstner-path (WebGL2) base dome
let baseDome = null, baseMat = null;   // own opaque atmosphere dome (all paths)
let overlay = null, ovMat = null;
let probe = null;          // Gerstner-path IBL probe
let sunLight = null, hemiLight = null;
let baseSunI = 1.1, baseHemiI = 0.57, lastWrittenSunI = -1, lastWrittenHemiI = -1;
let probeFrame = 0;
let lastState = 'BREEZE';
let lastNight = 0;      // last computed night factor (0 day → 1 night) — test hook reads this

export function initSky(scene) {
  sceneRef = scene;

  // Retire the old flat-gradient dome from weather.js (it stays in the scene graph,
  // just hidden — weather.js itself is untouched).
  const old = scene.getMeshByName('skyC');
  if (old) old.isVisible = false;

  // FFT-ocean path (WebGPU + compute): ocean-demo.js SkyBox already owns a
  // SkyMaterial + ReflectionProbe + light sync. Drive its sunPosition and the
  // existing wiring updates the sun light AND scene.environmentTexture (IBL).
  const skyBox = scene.getMeshByName('skyBox');
  if (skyBox && skyBox.material && skyBox.material.getClassName && skyBox.material.getClassName() === 'SkyMaterial') {
    fftSkyMat = skyBox.material;
    if ('useSunPosition' in fftSkyMat) fftSkyMat.useSunPosition = true;
    // The FFT-ocean skyBox is a FRONT-side box that we view from the INSIDE:
    // with back-face culling on, every face is culled and the "sky" ends up
    // showing only the clear colour. Turn culling off so the dome actually draws.
    fftSkyMat.backFaceCulling = false;
    // Draw the sky first among opaques (depth-write stays off) so islands,
    // ships and the alpha-blended star overlay all land on top of it.
    skyBox.alphaIndex = 0;
    // The materials-library SkyMaterial draws no pixels on this WebGPU build
    // (verified empirically), so retire the box and use our own gradient dome.
    skyBox.isVisible = false;
    baseDome = BABYLON.MeshBuilder.CreateSphere('tdSkyBase', { diameter: 4600, segments: 24, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
    baseDome.isPickable = false;
    baseDome.alphaIndex = 0;
    baseDome.applyFog = false;
    baseMat = new BABYLON.ShaderMaterial('tdSkyBaseMat', scene, { vertex: 'tdSkyOv', fragment: 'tdSkyBase' }, {
      attributes: ['position'],
      uniforms: ['worldViewProjection', 'uSunDir', 'uNight', 'uWarm', 'uCover'],
    });
    baseMat.backFaceCulling = false;
    baseMat.disableDepthWrite = true;
    baseDome.material = baseMat;
  }

  // Gerstner path (WebGL2 fallback): we own the base dome + IBL probe.
  if (!fftSkyMat) {
    myDome = BABYLON.MeshBuilder.CreateSphere('tdSkyDome', { diameter: 5000, segments: 16, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
    myDome.isPickable = false;
    myDomeMat = new BABYLON.SkyMaterial('tdSkyMat', scene);
    myDomeMat.disableDepthWrite = true;
    myDomeMat.turbidity = 6;
    myDomeMat.rayleigh = 1.6;
    myDomeMat.mieCoefficient = 0.004;
    myDomeMat.mieDirectionalG = 0.85;
    myDomeMat.luminance = 1.0;
    if ('useSunPosition' in myDomeMat) myDomeMat.useSunPosition = true;
    myDome.material = myDomeMat;

    // IBL: mirror the ocean-demo SkyBox probe pattern (render the dome into a cube,
    // publish as scene.environmentTexture, refresh as the sun moves).
    try {
      probe = new BABYLON.ReflectionProbe('tdSkyProbe', 128, scene, true, true, true);
      probe.renderList.push(myDome);
      probe.attachToMesh(myDome);
      probe.cubeTexture.activeCamera = scene.activeCameras?.[0] ?? scene.activeCamera;
      probe.cubeTexture.refreshRate = 0; // render once, then refresh on a cadence
      scene.environmentTexture = probe.cubeTexture;
      scene.customRenderTargets.push(probe.cubeTexture);
    } catch (e) {
      console.warn('[sky] IBL probe unavailable', e);
      probe = null;
    }

    // Lights created by weather.js — drive them per-frame (found by name, not edited).
    sunLight = scene.getLightByName('sunC');
    hemiLight = scene.getLightByName('hemiC');
    if (sunLight) { baseSunI = sunLight.intensity; lastWrittenSunI = -1; }
    if (hemiLight) { baseHemiI = hemiLight.intensity; lastWrittenHemiI = -1; }
  }

  // Overlay dome (both paths): stars + moon + clouds. Depth-TESTED (islands/ships
  // occlude it), depth-write off, alpha-blended → renders after the opaque sky.
  BABYLON.Effect.ShadersStore['tdSkyOvVertexShader'] = OV_VERT;
  BABYLON.Effect.ShadersStore['tdSkyOvFragmentShader'] = OV_FRAG;
  BABYLON.Effect.ShadersStore['tdSkyBaseFragmentShader'] = SKY_BASE_FRAG;
  overlay = BABYLON.MeshBuilder.CreateSphere('tdSkyOverlay', { diameter: 4900, segments: 16, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
  overlay.isPickable = false;
  ovMat = new BABYLON.ShaderMaterial('tdSkyOverlayMat', scene, { vertex: 'tdSkyOv', fragment: 'tdSkyOv' }, {
    attributes: ['position'],
    uniforms: ['worldViewProjection', 'uTime', 'uNight', 'uSunDir', 'uMoonDir', 'uCloudCover', 'uCloudTint'],
  });
  ovMat.backFaceCulling = false;
  ovMat.disableDepthWrite = true;
  ovMat.alpha = 0.999;
  ovMat.needAlphaBlending = () => true;
  overlay.material = ovMat;

  // Test/debug hook (screenshot harness fast-forwards the cycle with setPhase).
  globalThis.__tdSky = {
    CYCLE_MS,
    setPhase(p) { epochOffsetMs = ((Date.now() - EPOCH_MS - p * CYCLE_MS) % CYCLE_MS + CYCLE_MS) % CYCLE_MS; },
    getPhase() { return phaseOf(Date.now()); },
    sunDir() { return sunDirOf(phaseOf(Date.now())); },
    state: () => lastState,
    night: () => lastNight, // 0 day → 1 night (harness verifies stars gate on/off)
  };
  console.log('[sky] init: ' + (fftSkyMat ? 'FFT SkyMaterial skybox driven' : 'own SkyMaterial dome + IBL probe') + ' + overlay (stars/moon/clouds)');
}

function phaseOf(nowMs) {
  return (((nowMs - EPOCH_MS - epochOffsetMs) % CYCLE_MS) + CYCLE_MS) % CYCLE_MS / CYCLE_MS;
}

// Sun direction (unit vector TOWARD the sun). Phase 0 = sunrise (east horizon),
// 0.25 = noon (high), 0.5 = sunset (west horizon), 0.75 = midnight (nadir).
function sunDirOf(p) {
  const elev = Math.sin(p * Math.PI * 2);                    // -1..1
  const E = Math.asin(Math.max(-1, Math.min(1, elev))) * 0.92; // tilt ≤ ~81°
  const A = p * Math.PI * 2 + Math.PI * 0.35;                // azimuth sweep
  const cE = Math.cos(E);
  return { x: cE * Math.sin(A), y: Math.sin(E), z: cE * Math.cos(A) };
}

export function updateSky(nowMs) {
  if (!sceneRef) return;
  const scene = sceneRef;
  const p = phaseOf(nowMs);
  const sd = sunDirOf(p);
  const elev = sd.y;
  const night = smooth(0.05, -0.15, elev);                   // 0 day → 1 night
  lastNight = night;
  const dayF = Math.max(0.05, smooth(-0.12, 0.15, elev));   // light intensity factor
  const warm = clamp01(1 - Math.abs(elev) / 0.35) * (elev > -0.25 ? 1 : 0); // sunset/sunrise band

  // --- weather state (read-only from weather.js's published palette) ---
  const pal = globalThis.__tdSkyPal;
  const state = (pal && pal.key) || lastState;
  lastState = state;
  const cover = CLOUD_COVER[state] ?? 0.3;
  const tint = CLOUD_TINT[state] ?? [0.9, 0.93, 0.96];
  const ls = LIGHT_SCALE[state] ?? [1, 1];

  // --- base atmosphere: drive SkyMaterial sun position (both paths) ---
  const sunPos = { x: sd.x * 500, y: sd.y * 500, z: sd.z * 500 };
  const mats = fftSkyMat ? [fftSkyMat] : (myDomeMat ? [myDomeMat] : []);
  for (const m of mats) {
    m.sunPosition.set(sunPos.x, sunPos.y, sunPos.z);
    // Fallback for builds without useSunPosition: inclination/azimuth encode the
    // same direction (inverse of SkyMaterial's own mapping).
    if (!('useSunPosition' in m)) {
      m.inclination = 0.5 - Math.asin(Math.max(-1, Math.min(1, elev))) / Math.PI;
      m.azimuth = ((Math.atan2(sd.z, sd.x) / (Math.PI * 2)) + 0.5 + 1) % 1;
    }
    // Physically-based cloud attenuation of the sun disc where the build supports
    // it (master branch skyMaterial.ts `cloudiness`); harmless no-op otherwise.
    if ('cloudiness' in m) m.cloudiness = cover * 0.9;
  }

  // --- lights (Gerstner path only; the FFT SkyBox syncs the sun light itself) ---
  if (sunLight && !fftSkyMat) {
    // Adopt intensity changes written by weather.set() as the new baseline, then
    // scale by the day/night factor so lighting follows the time of day.
    if (Math.abs(sunLight.intensity - lastWrittenSunI) > 1e-4) baseSunI = sunLight.intensity;
    sunLight.direction.set(-sd.x, -sd.y, -sd.z);
    sunLight.intensity = baseSunI * ls[0] * dayF;
    lastWrittenSunI = sunLight.intensity;
    // warm white noon → orange horizon → pale moonlight
    const day = { r: 1.0, g: 0.93, b: 0.82 }, dusk = { r: 1.0, g: 0.56, b: 0.30 }, moon = { r: 0.62, g: 0.71, b: 0.86 };
    let r, g, b;
    if (night < 0.5) { const t = warm; r = lerp(day.r, dusk.r, t); g = lerp(day.g, dusk.g, t); b = lerp(day.b, dusk.b, t); }
    else { r = moon.r; g = moon.g; b = moon.b; }
    sunLight.diffuse.set(r, g, b);
    sunLight.specular.set(r, g, b);
  }
  if (hemiLight && !fftSkyMat) {
    if (Math.abs(hemiLight.intensity - lastWrittenHemiI) > 1e-4) baseHemiI = hemiLight.intensity;
    hemiLight.intensity = baseHemiI * ls[1] * (0.22 + 0.78 * dayF);
    lastWrittenHemiI = hemiLight.intensity;
    const t = night;
    hemiLight.diffuse.set(lerp(0.75, 0.09, t), lerp(0.85, 0.13, t), lerp(0.93, 0.22, t));
    hemiLight.groundColor.set(lerp(0.16, 0.03, t), lerp(0.29, 0.06, t), lerp(0.40, 0.11, t));
  }

  // --- overlay: stars / moon / clouds ---
  const cam = scene.activeCameras?.[0] ?? scene.activeCamera;
  if (cam) {
    const cp = cam.position;
    if (myDome) myDome.position.set(cp.x, 0, cp.z);
    if (baseDome) baseDome.position.set(cp.x, 0, cp.z);
    overlay.position.set(cp.x, 0, cp.z);
  }
  if (baseMat) {
    baseMat.setVector3('uSunDir', new BABYLON.Vector3(sd.x, sd.y, sd.z));
    baseMat.setFloat('uNight', night);
    baseMat.setFloat('uWarm', warm);
    baseMat.setFloat('uCover', cover);
  }
  // moon opposite the sun with a fixed tilt so it is never exactly antipodal
  const mx = -sd.x + 0.30, my = -sd.y + 0.22, mz = -sd.z - 0.18;
  const ml = Math.hypot(mx, my, mz) || 1;
  // cloud tint: weather tint, dimmed at night, warmed at sunset/sunrise
  const dim = lerp(1.0, 0.22, night);
  const wr = lerp(1.0, 1.0, warm), wg = lerp(1.0, 0.72, warm), wb = lerp(1.0, 0.55, warm);
  ovMat.setFloat('uTime', nowMs * 0.001);
  ovMat.setFloat('uNight', night);
  ovMat.setVector3('uSunDir', new BABYLON.Vector3(sd.x, sd.y, sd.z));
  ovMat.setVector3('uMoonDir', new BABYLON.Vector3(mx / ml, my / ml, mz / ml));
  ovMat.setFloat('uCloudCover', cover);
  ovMat.setColor3('uCloudTint', new BABYLON.Color3(tint[0] * dim * wr, tint[1] * dim * wg, tint[2] * dim * wb));

  // --- clear color follows the horizon (day blue → sunset amber → night navy) ---
  const hor = { r: lerp(lerp(0.42, 0.85, warm), 0.02, night), g: lerp(lerp(0.62, 0.54, warm), 0.05, night), b: lerp(lerp(0.80, 0.34, warm), 0.10, night) };
  scene.clearColor.set(hor.r * 0.5, hor.g * 0.5, hor.b * 0.5, 1);

  // --- IBL refresh cadence (Gerstner path): re-render the probe every ~90 frames ---
  if (probe) {
    if (++probeFrame >= 90) { probeFrame = 0; probe.cubeTexture.refreshRate = 1; }
  }
}