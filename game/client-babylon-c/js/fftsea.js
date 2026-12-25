// They Drown — Babylon vC: FFT ocean wiring (Popov72 OceanDemo, WebGPU compute).
// The demo source is the Babylon playground snippet #YX6IB8 rev 758, compiled
// verbatim (esbuild TS-strip, single file) into ./ocean/ocean-demo.js. This
// module wires its classes into OUR scene:
//   - DepthRenderer        → ocean material shoreline foam + depth tint
//   - SkyBox (procedural)  → Preetham sky mesh + reflection probe env texture
//   - WavesGenerator       → JONSWAP spectrum → FFT displacement map (compute)
//   - OceanGeometry        → camera-following ocean grid (near/mid/far meshes)
//   - Buoyancy             → CPU bilinear sample of the half-float height map,
//                            so ship bobbing rides the REAL FFT waves
// WebGL2 (no compute) keeps the Gerstner sea.js plane as fallback.
import { OceanMaterial, OceanGeometry, SkyBox, Buoyancy, WavesSettings, WavesGenerator } from './ocean/ocean-demo.js';

// The demo threads an RTTDebug through every stage; we never show debug RTTs.
const rttStub = { camera: null, isVisible: false, show() {}, setTexture() {} };

const ASSET = '/babylon-c/assets/ocean/';

export async function createFFTOcean(scene, camera, opts = {}) {
  const size = opts.size || 256;
  const light = opts.light || null; // our directional sun — SkyBox drives it

  // Depth renderer: the ocean material reads it for shoreline foam + depth tint.
  const depthRenderer = scene.enableDepthRenderer(camera, false);
  depthRenderer.getDepthMap().renderList = [];

  const skybox = new SkyBox(true, scene); // procedural sky + probe → scene.environmentTexture
  const buoyancy = new Buoyancy(size, 3, 0.2);
  const material = new OceanMaterial(depthRenderer, scene);
  const geometry = new OceanGeometry(material, camera, scene);

  const noise = await (await fetch(ASSET + '00_noise0.exr')).arrayBuffer();
  const wavesSettings = new WavesSettings();
  // Spread the waves: the JONSWAP peak wavelength scales as (windSpeed * fetch)^(2/3),
  // so a longer fetch pushes the spectral peak to longer wavelengths and the crests sit
  // further apart. ~2.5x the demo defaults keeps the sea lively but less choppy/dense.
  wavesSettings.local.fetch = 2.5e5; // demo default 1e5
  wavesSettings.swell.fetch = 7.5e5; // demo default 3e5
  const wg = new WavesGenerator(size, wavesSettings, scene, rttStub, noise);
  await wg.initAsync();
  material.setWavesGenerator(wg);
  await geometry.initializeMaterials();
  geometry.initializeMeshes();

  // Foam tuning: the demo's biases (0.84/1.83/2.72 @ scale 2.4) assume its
  // own wind defaults; on our JONSWAP turbulence map they saturate to 1 and
  // white-out the whole surface. Lower biases keep foam on crests only.
  const foamTune = { _FoamBiasLOD0: 0.42, _FoamBiasLOD1: 1.1, _FoamBiasLOD2: 1.9, _FoamScale: 1.8 };
  for (const m of scene.materials) {
    if (m.name.startsWith('oceanMat')) {
      for (const [k, v] of Object.entries(foamTune)) material.updateMaterialParameter(m, k, v);
    }
  }

  // M7B (directive §7): the displacement/foam fields are periodic per cascade
  // lengthScale ([250, 17, 5] → LCM 4250 m). Exposing the LCM lets main.js snap
  // the floating render origin to it, so rebases shift GPU sampling by exact
  // integer tile periods — phase-continuous, zero visual change.
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const lcm = (a, b) => (a / gcd(a, b)) * b;
  const tileSize = (wg.lengthScale || [250, 17, 5]).reduce(lcm, 1);

  const api = {
    size, depthRenderer, skybox, buoyancy, material, geometry, wavesSettings, wg, tileSize,

    // weather → JONSWAP spectrum params (ws = wind speed m/s, wd = direction rad)
    setWeather(w) {
      const ws = w.ws || 8;
      const wd = (w.wd || 0) * 180 / Math.PI;
      wavesSettings.local.windSpeed = ws;
      wavesSettings.local.windDirection = wd;
      wavesSettings.swell.windSpeed = ws * 0.7;
      wavesSettings.swell.windDirection = wd + 40;
      wavesSettings.swell.scale = 0.5 + Math.min(0.5, ws / 40);
      wg.initializeCascades();
      skybox.setAsDirty();
    },

    // CPU sample of the FFT displacement map (world XZ → water surface Y)
    heightAt(x, z) {
      // M7B (directive §7): wrap to the cascade tile period in float64 BEFORE
      // sampling. The height map is periodic per tile, so this is a phase-exact
      // no-op (Buoyancy also wraps texel coords internally with floor + &mask,
      // exact for float64 at any coordinate) — it just keeps the sampled values
      // small and the division float64-exact at 780 km. Zero visual change.
      if (tileSize > 0) {
        x = ((x % tileSize) + tileSize) % tileSize;
        z = ((z % tileSize) + tileSize) % tileSize;
      }
      const h = buoyancy.getWaterHeight(new BABYLON.Vector3(x, 0, z));
      return typeof h === 'number' && isFinite(h) ? h : 0;
    },

    update() {
      if (light) skybox.update(light);
      geometry.update();
      wg.update();
      buoyancy.setWaterHeightMap(wg.waterHeightMap, wg.waterHeightMapScale);
      buoyancy.update();
    },
  };
  return api;
}