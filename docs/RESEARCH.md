# RESEARCH — asset provenance notes

## Poly Haven API terms and usage rules

Checked live: **2026-12-25**.

- `https://polyhaven.com/api` → **404** (page no longer exists).
- `https://api.polyhaven.com` (root) → 200. Points to:
  - OpenAPI spec: `https://api.polyhaven.com/api-docs/swagger.json` ("Poly Haven API v1.0.0")
  - Agent guide: `https://polyhaven.com/llms.txt`
  - API Terms of Service: `https://github.com/Poly-Haven/Public-API/blob/master/ToS.md` (fetched raw copy on 2026-12-25)

### Rules recorded from the ToS + llms.txt (all fetched 2026-12-25)

1. **Free for any purpose, including commercial.** No key, no signup, no non-commercial restriction (ToS §2.1–2.3).
2. **User-Agent/Referer required.** Every API call must send a unique `User-Agent` (or `Referer`) naming your app/project. Generic names (`curl`, `node`, bare `Mozilla/5.0`) are explicitly discouraged; recommended format: `MyApp/1.0 (https://example.com/my-app; purpose)` (ToS §2.4; llms.txt). This repo's fetcher uses `TheyDrown/0.1 (local repo; naval game island assets)`.
3. **Attribution**: the CC0 assets themselves carry **no attribution requirement whatsoever** (ToS §2.5). Attribution clarity is only required if you surface live-API Poly Haven content inside a product (e.g. a "Powered by Poly Haven" credit). Downloaded assets need nothing.
4. **Acceptable use**: no disruption/spam/DoS of the API (ToS §2.6). **No explicit numeric rate limit is published** in the ToS or llms.txt as of 2026-12-25 — recorded honestly as "not stated"; we keep request volume low anyway (a handful of calls per asset).
5. **License page** `https://polyhaven.com/license`: "Our assets are all licensed as CC0, which is effectively Public Domain even in jurisdictions that do not support the Public Domain." The site ToS (same page) forbids web scraping/data mining — use the API instead. We use the API.
6. Optional: donation/support link `https://polyhaven.com/support-us`; suggested credit line: "3D assets from Poly Haven (https://polyhaven.com), free and CC0 thanks to donations".

### Relevant endpoints (swagger, fetched 2026-12-25)

- `/info/{id}` — metadata incl. `authors` (object: author name → role).
- `/files/{id}` — every downloadable file by format and resolution, with `url`, `size`, `md5`. For models the gltf entry looks like: `gltf -> { "1k" | "2k" | "4k" | "8k" } -> { gltf: { url, size, md5, include: { filename: {url,size,md5} } } }`. The `.gltf` is a small JSON that references included `.bin`/texture files — the fetcher must download the includes too.
- No `glb` key exists for these models on 2026-12-25 — only `gltf` (plus blend/usd/fbx/textures). So the plan "glb_2k or gltf_2k" resolves to **gltf at 2k** with its includes.

## Asset license verification (live, 2026-12-25)

All six asset IDs resolve on the **main** API `https://api.polyhaven.com/info/<id>` (HTTP 200), and each public page `https://polyhaven.com/a/<id>` carries the structured-data copyright notice:

`"copyrightNotice":"CC0 1.0 Universal - public domain dedication, no attribution required"`

| id | name | authors (API `authors` field) | page license |
|---|---|---|---|
| coastal_cliff_02 | Coastal Cliff 02 | Rob Tuytel (All) | CC0 1.0 Universal — public domain |
| coastal_cliff_01 | Coastal Cliff 01 | Rob Tuytel (Photography, processing); Rico Cilliers (cleanup) | CC0 1.0 Universal — public domain |
| rock_face_01 | Rock Face 01 | Dario Barresi (All) | CC0 1.0 Universal — public domain |
| sand_rocks_small_01 | Sand Rocks Small 01 | Rob Tuytel (Photography, processing); Rico Cilliers (cleanup) | CC0 1.0 Universal — public domain |
| coast_sand_rocks_02 | Coast Sand Rocks 02 | Rob Tuytel (All) | CC0 1.0 Universal — public domain |
| cliff_side | Cliff Side | James Ray Cock (Photography); Jenelle van Heerden (Processing); Dario Barresi (Photography) | CC0 1.0 Universal — public domain |

**Note on `cliff_side`:** the task expected this asset to exist only on dev.polyhaven.com. In live testing on 2026-12-25 it **does exist on the main API** (`api.polyhaven.com/info/cliff_side` → 200) and its public page states CC0. The dev API was therefore not needed. Verified, not guessed.

## Smithsonian corals (Sketchfab / 3d.si.edu) — checked 2026-12-25

- `https://api.sketchfab.com/v3/models/<urn>` (public, no login) confirms both models exist, publisher **The Smithsonian Institution** (@Smithsonian), license slug **`cc0`**, `isDownloadable: true`. The Sketchfab model pages render "CC0 Public Domain".
  - Acropora cervicornis: urn `9753e14450564b558c95eaa1a6a461bc`
  - Millepora alcicornis: urn `c423e8f191954fb08fd0ace0bf6ba5ef`
- **Direct download is NOT possible without an account**: `https://api.sketchfab.com/v3/models/<urn>/download` returns **401 Unauthorized** unauthenticated (tested). `https://3d.si.edu/corals` returns **403** behind a JavaScript "Smithsonian request verification" challenge, even with a browser User-Agent via curl.exe (tested).
- Decision: corals are **excluded from the automated fetch**; recorded as "download requires manual account step" in docs/ASSETS.md and CREDITS.md. Nothing fabricated.

## Fetch run record (2026-12-25/26)

- `tools/fetch-assets.mjs` (Node ESM, built-ins only, 143 lines) ran successfully for rock_face_01, sand_rocks_small_01, coastal_cliff_02 — all gltf 2K, 15 files, ~73 MB total into `game/client-babylon-c/assets/source/`. Idempotency verified by re-run (all files skipped with "sha256 verified"). Log: `assets-fetched.json`; summary pasted into CREDITS.md.
- Disk check before downloads: ~240 GB free on C: (limit was 5 GB).

## Asset bake pipeline (`tools/bake-assets/`) — tool research & results, 2026-12-25/26

### gltfpack acquisition (evidence-based, not from memory)

- `https://api.github.com/repos/KhronosGroup/meshoptimizer/releases` returns **404 — that repo has no GitHub releases**. Building from source is impossible here (no cmake, no MSVC/MinGW on this machine).
- The npm `gltfpack@1.3.0` package README points to the **zeux/meshoptimizer** releases page. Confirmed via GitHub API: `zeux/meshoptimizer` v1.3 ships `gltfpack-windows.zip` (1,482,895 B). Downloaded + extracted:
  ```powershell
  curl.exe -sL -o tools\bake-assets\bin\gltfpack-windows.zip `
    "https://github.com/zeux/meshoptimizer/releases/download/v1.3/gltfpack-windows.zip"
  tar -xf tools\bake-assets\bin\gltfpack-windows.zip -C tools\bake-assets\bin
  ```
  → `tools/bake-assets/bin/gltfpack.exe` (2,985,984 B). `bin/` and `sources/` added to `.gitignore` (one line each).
- npm `gltfpack@1.3.0` is a **WASM port without texture compression** (its README: native binaries "support texture compression"). Not used.
- KTX-Software releases checked as fallback: Windows assets are only `.exe` installers (no portable zip). **Not needed** — see decision below.

### Real `gltfpack -h` output (gltfpack 1.3, Windows)

`gltfpack.exe -h` prints usage to stderr and exits 1 (normal). Full output:

```text
gltfpack 1.3
Usage: gltfpack [options] -i input -o output

Basics:
	-i file: input file to process, .obj/.gltf/.glb
	-o file: output file path, .gltf/.glb
	-c: produce compressed gltf/glb files (-cc/-cz for higher compression ratio)

Textures:
	-tc: convert all textures to KTX2 with BasisU supercompression
	-tu: use UASTC when encoding textures (much higher quality and much larger size)
	-tw: convert all textures to WebP
	-tq N: set texture encoding quality (default: 8; N should be between 1 and 10)
	-ts R: scale texture dimensions by the ratio R (default: 1; R should be between 0 and 1)
	-tl N: limit texture dimensions to N pixels (default: 0 = no limit)
	-tp: resize textures to nearest power of 2 to conform to WebGL1 restrictions
	-tfy: flip textures along Y axis during BasisU supercompression
	-tj N: use N threads when compressing textures
	-tr: keep referring to original texture paths instead of copying/embedding images
	Texture classes:
	-tc C: use ETC1S when encoding textures of class C
	-tu C: use UASTC when encoding textures of class C
	-tw C: use WebP when encoding textures of class C
	-tq C N: set texture encoding quality for class C
	-ts C R: scale texture dimensions for class C
	-tl C N: limit texture dimensions for class C
	... where C is a comma-separated list (no spaces) with valid values color,normal,attrib

Simplification:
	-si R: simplify meshes targeting triangle/point count ratio R (default: 1; R should be between 0 and 1)
	-se E: limit simplification error to E (default: 0.01 = 1% deviation; E should be between 0 and 1)
	-sv: simplify with vertex position and attribute optimization
	-sp: use permissive simplification mode to allow simplification across attribute discontinuities
	-sa: aggressively simplify to the target ratio disregarding quality
	-slb: lock border vertices during simplification to avoid gaps on connected meshes

Vertex precision:
	-vp N: use N-bit quantization for positions (default: 14; N should be between 1 and 16)
	-vt N: use N-bit quantization for texture coordinates (default: 12; N should be between 1 and 16)
	-vn N: use N-bit quantization for normals (default: 8; N should be between 1 and 16) and tangents (up to 8-bit)
	-vc N: use N-bit quantization for colors (default: 8; N should be between 1 and 16)

Vertex positions:
	-vpi: use integer attributes for positions (default)
	-vpn: use normalized attributes for positions
	-vpf: use floating point attributes for positions

Vertex attributes:
	-vtf: use floating point attributes for texture coordinates
	-vnf: use floating point attributes for normals
	-vi: use interleaved vertex attributes (reduces compression efficiency)
	-gt: generate tangent frames when needed, replacing existing tangents
	-gn A: generate normals when absent, using crease angle A (degrees)
	-kv: keep source vertex attributes even if they aren't used

Animations:
	-at N: use N-bit quantization for translations (default: 16; N should be between 1 and 24)
	-ar N: use N-bit quantization for rotations (default: 12; N should be between 4 and 16)
	-as N: use N-bit quantization for scale (default: 16; N should be between 1 and 24)
	-af N: resample animations at N Hz (default: 30; use 0 to disable)
	-ac: keep constant animation tracks even if they don't modify the node transform

Scene:
	-kn: keep named nodes and meshes attached to named nodes so that named nodes can be transformed externally
	-km: keep named materials and disable named material merging
	-ke: keep extras data
	-mm: merge instances of the same mesh together when possible
	-mi: use EXT_mesh_gpu_instancing when serializing multiple mesh instances

Miscellaneous:
	-cf: produce compressed gltf/glb files with fallback for loaders that don't support compression
	-ce ext|khr: use EXT or KHR version of meshopt compression extension for compression
	-noq: disable quantization; produces much larger glTF files with no extensions
	-v: verbose output (when used with other options)
	-v: print version (when used without other options)
	-r file: output a JSON report to file
	-h: display this help and exit
```

### Decision: single-tool KTX2 + meshopt path

Verified against the real help output above:

- **meshopt compression**: `-c` / `-cc` / `-cz` → `EXT_meshopt_compression` buffers. We use `-cc`.
- **KTX2 textures**: `-tc` converts all textures to KTX2 (BasisU/ETC1S, `KHR_texture_basisu`). **gltfpack CAN emit KTX2 directly** → no two-step toktx/basisu fallback needed.
- **Texture resize ≤2K**: `-tl 2048` caps texture dimensions.
- **Sidecar data**: `-r report.json` gives per-file glTF stats (embedded in our bake sidecar).

Flags actually used: `gltfpack.exe -i <lod.glb> -o <name>_lod<N>.glb -cc -tc -tl 2048 -r <report.json>`

Documented fallback (only if a future gltfpack loses KTX2): export glb → convert textures with KTX-Software `toktx --t2 --encode uastc` (Windows asset is an `.exe` installer, no portable zip) → re-pack with `gltfpack -i ... -o ...`.

### Decimation approach

Headless Blender 5.3.1: `blender.exe --background --python tools/bake-assets/decimate.py -- --in <src> --out <glb> --target <tris>`.
Imports the glTF, counts triangles (`calc_loop_triangles`), applies a Collapse Decimate
modifier with ratio = target/current when over target, exports GLB, prints before/after
JSON. Shape-keyed meshes are skipped.

### End-to-end results

Bake command (all assets): `node tools/bake-assets/bake.mjs <source> --name <name>`

**a) Poly Haven `rock_face_01`** (2K gltf, CC0) — fetched via
`https://api.polyhaven.com/files/rock_face_01` into `tools/bake-assets/sources/rock_face_01/`:

```text
LOD0: 20,174 -> 20,174 tris (under 30K target, no decimation) | 10.34 MB -> 2.27 MB
LOD1: 20,174 ->  8,000 tris                                    | 10.08 MB -> 2.21 MB
LOD2: 20,174 ->  2,000 tris                                    |  9.94 MB -> 2.18 MB
Total bake: 16.5 s
```

**b) Aggressive-reduction stress test** — spec case is a 1.77M-tri cliff module.
Synthesized a 1,936,704-tri source (`make-stress-source.py`: Simple-subdivide
rock_face_01 x3) and baked it:

```text
LOD0: 1,936,704 -> 30,000 tris (ratio 0.0155)
LOD1: 1,936,704 ->  7,999 tris
LOD2: 1,936,704 ->  2,000 tris
Total bake: 69.6 s (decimation CPU included)
```

**c) Real `coastal_cliff_02`** (source at `game/client-babylon-c/assets/source/coastal_cliff_02/`):

```text
LOD0: 943,284 -> 30,000 tris (ratio 0.0318, decimate 11.5 s) | 10.49 MB -> 2.17 MB
LOD1: 943,284 ->  8,000 tris (decimate 7.5 s)                |  9.48 MB -> 2.05 MB
LOD2: 943,284 ->  2,000 tris (decimate 7.2 s)                |  9.33 MB -> 2.01 MB
Total bake: 35.3 s
```

Note: the 2K gltf variant of Coastal Cliff 02 measures **943,284 tris** through the
Blender import (the ASSETS plan cites 1.77M — likely a different variant/LOD of the
scan). The 1.94M-tri stress test covers the >1.7M case regardless.

**KTX2 / meshopt evidence** (parsed from output GLB JSON chunks):

```text
coastal_cliff_02_lod0.glb extensionsUsed:
  KHR_mesh_quantization, EXT_meshopt_compression, KHR_texture_transform,
  KHR_materials_ior, KHR_materials_specular, KHR_texture_basisu
images: image/ktx2 x3 (diff / nor_gl / arm, all <=2048 px)
```

Same extension set verified on rock_face_01 and stress_1m3 outputs.

### Impostor step

`bake.mjs` emits `<name>_impostor.json` metadata (8 yaw frames @45°, texture slot
`<name>_impostor_atlas`, rendered from LOD2). **Rendering the actual sprite atlas is
a documented stretch goal** — the metadata/slot support required by the spec is done.

### Files created

```text
tools/bake-assets/bake.mjs              CLI orchestrator (~175 lines, no npm deps)
tools/bake-assets/decimate.py           headless Blender decimation script
tools/bake-assets/make-stress-source.py stress-source generator (one-off)
tools/bake-assets/README.md             usage doc
tools/bake-assets/bin/gltfpack.exe      (+ gltfpack-windows.zip) — git-ignored
assets/runtime/rock_face_01/            3x GLB + sidecar + impostor.json
assets/runtime/stress_1m3/              3x GLB + sidecar + impostor.json
assets/runtime/coastal_cliff_02/        3x GLB + sidecar + impostor.json
.gitignore                              +2 lines (bin/, sources/)
```

### Remaining manual work

- Render the impostor sprite atlas (8 frames) and wire it into the runtime impostor system.
- Wire the Babylon.js KTX2 Basis transcoder and confirm the `EXT_meshopt_compression`
  decode path in the client loader (Babylon 5+ supports both natively).
- Bake remaining source assets once available (same single command each).
- Quality review of decimated silhouettes (Collapse decimator can thin UV seams on
  extreme ratios; Blender's modifier has no `-slb`-style border locking).

## Research: atmosphere pass (Babylon sky/day-night/post) — 2026-12-25

Research-only pass for SPEC §17. No code touched. Water (js/sea.js, fftsea.js, js/ocean/*) untouched and not required by anything below. All version claims verified live on 2026-12-25/26.

### 0. What the unpinned CDN serves today (version-bump risk answer)

- `https://cdn.babylonjs.com/babylon.js` currently serves **Babylon.js 9.40.0** (verified: `Version="9.40.0"` string inside the served file; npm `babylonjs@latest` = 9.40.0, published 2026-12-14, https://registry.npmjs.org/babylonjs/latest).
- `babylonjs-loaders`, `babylonjs-materials`, `@babylonjs/addons`, `babylonjs-addons` are all at **9.40.0** (npm registry, same date).
- **Conclusion: pinning to 9.40.0 is a zero-behavior-change operation.** The game is ALREADY running 9.40.0 today because the CDN is unpinned; pinning just freezes it. The real risk is future silent drift (Babylon ships minor releases frequently — 9.40.0 is a high patch number), which pinning eliminates.
- Babylon 9 breaking changes (https://doc.babylonjs.com/breaking-changes, fetched 2026-12-26): the listed 9.x break is 9.15.0's move to TC39 Stage 3 decorators — only affects code that applies Babylon decorators (`@serialize`, `@expandToProperty`, …) to its own classes. This game is plain-JS UMD with no decorators, so **no break risk**. No major-version bump is forced by anything in this spec section.

### 1. Physically-based sky: the "Atmosphere addon" is REAL and official

- **Official Babylon.js Atmosphere addon exists** (docs: https://doc.babylonjs.com/addons/atmosphere/, fetched 2026-12-26). It provides physically based sky + aerial perspective rendering (Rayleigh/Mie/ozone scattering, multiple scattering, LUT-accelerated with optional full ray-march quality mode), Earth-like defaults, and orbital globe views.
- Packages (both 9.40.0, verified on npm registry 2026-12-26):
  - ES6: `@babylonjs/addons` → `import { Atmosphere } from "@babylonjs/addons/atmosphere"`
  - UMD: `babylonjs-addons` (this game uses UMD script tags)
- **Pinned UMD CDN URL (verified HTTP 200, 250 KB, contains `Atmosphere`):**
  - `https://cdn.babylonjs.com/addons/babylonjs.addons.min.js` (unpinned, official CDN)
  - `https://cdn.jsdelivr.net/npm/babylonjs-addons@9.40.0/babylonjs.addons.min.js` (PINNED, verified 200)
- **Requirements:** WebGPU or WebGL2 only. Call `Atmosphere.IsSupported(engine)` before instantiating; fall back if false.
- Usage pattern (from docs): create a `DirectionalLight` "sun" (intensity ≈ Math.PI for PBR), pass it to `new Atmosphere("atmosphere", scene, [light])`, set `isLinearSpaceComposition = true` / `isLinearSpaceLight = true` when rendering HDR/PBR. Tune `physicalProperties.peakRayleighScattering`, `mieScatteringScale`, `ozoneAbsorptionScale`, `multiScatteringIntensity`, `groundAlbedo`. Night: `minimumMultiScatteringIntensity = 0.1` keeps ambient light when sun is below horizon. Day/night = rotate `light.direction` (docs' "Time of Day" section).
- **IBL comes for free:** verified in the addon bundle source — the Atmosphere renderer writes `scene.environmentTexture` and `scene.environmentTexture.irradianceTexture` itself (diffuse sky irradiance LUT), so PBR materials get sky-based IBL that follows the sun automatically. This is the key API answer for "update environment/IBL as the sky changes": with the Atmosphere addon you just move the sun light; the addon regenerates the irradiance LUT.
- **No built-in stars/moon:** the addon bundle contains no `starField`/`moon`/`stars` symbols (verified by string search of the 250 KB bundle, 2026-12-26). Stars must be a separate starfield dome/texture faded in at night; moon likewise (a billboard or emissive sphere driven by the same sun-angle math).
- **Alternatives checked:**
  - `SkyMaterial` (materials library, already loaded via `babylonjs.materials.min.js`): analytic Preetham sky ("A Practical Analytic Model for Daylight", docs: https://doc.babylonjs.com/toolsAndResources/assetLibraries/materialsLibrary/skyMat/). NOT full physical scattering, but has `useSunPosition`/`sunPosition` (Vector3), `turbidity`, `luminance`, `rayleigh`, `mieCoefficient`, `mieDirectionalG`. Works on WebGL1/2/WebGPU (no WebGL2 requirement). Good cheap fallback + good for stylized looks.
  - **PBRSky does not exist in Babylon.js** (verified: no `PBRSky` symbol in the 9.40.0 core bundle). That name belongs to three.js. The spec's "Atmosphere addon" = the official addon above.
- **Recommendation:** Atmosphere addon (pinned) as primary sky, guarded by `Atmosphere.IsSupported(engine)`, with SkyMaterial skybox as fallback. Add a starfield dome + moon billboard for night.

### 2. Pinned script tags (all verified HTTP 200 on 2026-12-26)

Replace index.html lines 120–122 with (same load order, addons last):

```html
<script src="https://cdn.jsdelivr.net/npm/babylonjs@9.40.0/babylon.js"></script>
<script src="https://cdn.jsdelivr.net/npm/babylonjs-loaders@9.40.0/babylonjs.loaders.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/babylonjs-materials@9.40.0/babylonjs.materials.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/babylonjs-addons@9.40.0/babylonjs.addons.min.js"></script>
```

(Official-CDN equivalent for the addon: `https://cdn.babylonjs.com/addons/babylonjs.addons.min.js` — but that one is unpinned, so jsDelivr is preferred for the pin. Note: `cdn.babylonjs.com` has no versioned paths; it always serves latest, which is exactly why pinning via jsDelivr/npm matters.)

### 3. Day/night cycle: server-authoritative 60-min pattern

- Server owns the clock: broadcast `gameTime` (epoch ms or cycle phase 0..1) in the existing tick/snapshot messages; clients interpolate between snapshots (dead-reckon with the known 60-min period, correct on each snapshot). No client-side authority.
- Client maps phase → sun direction (elevation/azimuth, e.g. `dir = (cos(el)*cos(az), sin(el), cos(el)*sin(az))`), then:
  1. `sunLight.direction = dir` (Atmosphere addon reacts automatically, incl. IBL irradiance LUT — see §1).
  2. Sun/moon light intensity + color ramp (warm at horizon, dim at night).
  3. Starfield dome opacity = f(sun elevation below horizon).
  4. Fog color / `scene.clearColor` lerp between day/dusk/night palettes (also feeds the weather system).
- Babylon APIs for environment/IBL updates: `scene.environmentTexture` (written by the Atmosphere addon), `scene.environmentIntensity`, and for manual control `ReflectionProbe` (core, verified present in 9.40.0 bundle) or swapping a prefiltered `.env` texture. With the Atmosphere addon, no manual IBL work is needed — moving the light is enough.
- SkyMaterial fallback path: set `skyMaterial.useSunPosition = true; skyMaterial.sunPosition = dir.scale(100)` each frame instead.

### 4. Clouds matching weather

- **No volumetric cloud renderer exists in Babylon core** (verified: no `VolumetricCloud` symbol in 9.40.0 bundle) and npm search for "babylonjs clouds" (registry.npmjs.org/-/v1/search, 2026-12-26) returns no Babylon cloud package — the only volumetric-clouds package is `@takram/three-clouds` (three.js, not applicable).
- Practical options, cheapest first:
  1. **Animated 2D cloud dome/skybox**: inverted sphere/dome with a tiling cloud texture (or noise shader), UV-scroll + coverage/opacity uniforms driven by the weather state (clear → few wispy clouds, storm → dense dark layer). Works on WebGL1/2/WebGPU, zero pipeline risk, matches the frozen-water constraint (pure client-side visual).
  2. Custom ray-marched cloud shell shader (WebGL2/WebGPU only) — nicer but more work/risk; not needed for §17.
  3. Billboard cloud sprites near horizon for storm fronts.
- Recommendation: option 1, with cloud color/coverage lerped by the same weather+time-of-day state that drives fog and light color.

### 5. Shadows, clustered lighting, volumetrics, post-processing (all verified present in 9.40.0 core bundle)

- **Cascaded shadow maps: `CascadedShadowGenerator` is in core** (typedoc: https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.CascadedShadowGenerator; also `FrameGraphCascadedShadowGeneratorTask` for the frame-graph renderer). Use for the sun over the ocean/terrain; keep cascade count modest (2–4) for perf.
- **Clustered lighting: core feature** — `ClusteredLightContainer` + `ClusteredLightingSceneComponent` (docs: https://doc.babylonjs.com/features/featuresDeepDive/lights/clusteredLighting/, fetched 2026-12-26). Forward+ style (2D tiles + depth slices, inspired by the Call of Duty: Infinite Warfare SIGGRAPH talk). Use for many lanterns/deck lights/cannon flashes; add/remove lights dynamically via `addLight`/`removeLight`.
- **Volumetric light (lighthouse/fog):**
  - `VolumetricLightScatteringPostProcess` (core; typedoc: https://doc.babylonjs.com/typedoc/classes/_babylonjs_core.VolumetricLightScatteringPostProcess; docs: https://doc.babylonjs.com/features/featuresDeepDive/lights/volumetricLightScattering) — classic god-rays; attach the lighthouse lamp mesh as the scattering mesh for a beam, or the sun for shafts.
  - `scene.fogMode` (EXP2) for sea fog; frame-graph example `frameGraphExampleVolumetricLighting` exists (sitemap, 2026-12-26).
- **Post-processing pipeline: `DefaultRenderingPipeline` (hdr: true)** is the right single choice (docs: https://doc.babylonjs.com/features/featuresDeepDive/postProcesses/defaultRenderingPipeline/):
  - ACES tone mapping: `pipeline.imageProcessing.toneMappingEnabled = true` + `toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES` (constant verified in 9.40.0 bundle). The Atmosphere docs explicitly recommend HDR pipeline + tone mapping + dithering (`ditheringEnabled = true` kills sky banding).
  - Bloom: `pipeline.bloomEnabled` (+ threshold/weight/scale).
  - AA: `pipeline.fxaaEnabled = true` (cheap) or `pipeline.samples` (MSAA); `TAARenderingPipeline` also exists in core if TAA is wanted.
  - Per-zone color grading: `pipeline.imageProcessing` exposes `contrast/exposure/colorCurves/colorFiltering` etc. — lerp these per zone (day/dusk/night, storm, below-decks) on the single pipeline; no second pipeline needed. For a fully custom grade, `PostProcessRenderPipeline` (core) allows custom effect chains.
  - Also available in core if wanted later: `IblShadowsRenderPipeline` (IBL shadows), `SSAO2RenderingPipeline`, `SSRRenderingPipeline`, `MotionBlurPostProcess`, `GrainPostProcess`, `SharpenPostProcess`, `DepthOfFieldEffect` (all seen in typedoc index, 2026-12-26).
- **WebGPU vs WebGL2:**
  - Babylon's WebGPU port is feature-complete except point-size≠1 and WebXR extras (status page: https://doc.babylonjs.com/setup/support/webGPU/webGPUStatus, fetched 2026-12-26). DefaultRenderingPipeline, ShadowGenerator/CascadedShadowGenerator, VolumetricLightScatteringPostProcess all run on both backends.
  - **Atmosphere addon is the one hard constraint: WebGPU or WebGL2 only** (`Atmosphere.IsSupported(engine)`). WebGL1 clients must fall back to SkyMaterial.
- **Headless Chromium/Edge gotchas (for automated screenshot/QA runs):**
  - Software WebGL in current Chrome/Edge needs `--enable-unsafe-swiftshader` (and/or `--use-angle=swiftshader`); without it headless WebGL contexts fail.
  - WebGPU headless generally needs a real GPU or Dawn/SwiftShader fallback plus flags such as `--enable-unsafe-webgpu`; Babylon's status page notes Chrome caveats (e.g. timestamp queries disabled; `--enable-dawn-features=allow_unsafe_apis`, `--enable-webgpu-developer-features` for inspector timing). I could not fully extract the Chromium flag list from developer.chrome.com/docs/web-platform/webgpu (page fetch truncated to nav) — treat exact flag names as "verify on the target browser build" rather than gospel.
  - Practical QA advice: run headless QA on the WebGL2 path (SwiftShader) and treat WebGPU as desktop-only; gate Atmosphere behind `IsSupported` so headless runs never hard-fail.

### 6. Recommended stack (summary)

1. Pin all four scripts to 9.40.0 via jsDelivr (§2) — zero behavior change, kills drift risk.
2. Sky: official Atmosphere addon (`babylonjs-addons@9.40.0`), `IsSupported` guard, SkyMaterial fallback; starfield dome + moon billboard for night (addon has neither).
3. Day/night: server broadcasts time; client interpolates, rotates one DirectionalLight; addon auto-updates IBL (`scene.environmentTexture`); lerp fog/clearColor/light color; `minimumMultiScatteringIntensity` for night ambient.
4. Clouds: weather-driven animated cloud dome (no Babylon volumetric-cloud renderer exists; don't wait for one).
5. Shadows: CascadedShadowGenerator (core). Many dynamic lights: ClusteredLightContainer (core). Lighthouse beam: VolumetricLightScatteringPostProcess.
6. Post: one DefaultRenderingPipeline(hdr) — ACES tonemap + dithering + bloom + FXAA + per-zone imageProcessing lerps.
7. Nothing here requires touching frozen water code, and nothing forces a Babylon major bump (CDN already serves 9.40.0; only 9.x break is decorator-related, N/A to this UMD game).

### Source log (all fetched 2026-12-25/26)

- https://cdn.babylonjs.com/babylon.js — Version="9.40.0" (string in served file)
- https://registry.npmjs.org/babylonjs/latest — 9.40.0, published 2026-12-14
- https://registry.npmjs.org/@babylonjs/materials/latest — 9.40.0
- https://registry.npmjs.org/babylonjs-loaders/latest, /babylonjs-materials/latest — 9.40.0
- https://doc.babylonjs.com/addons/atmosphere/ — Atmosphere addon docs (full text extracted)
- https://cdn.babylonjs.com/addons/babylonjs.addons.min.js — HTTP 200, 250,107 bytes, contains Atmosphere + environmentTexture writes
- https://cdn.jsdelivr.net/npm/{babylonjs,babylonjs-loaders,babylonjs-materials,babylonjs-addons}@9.40.0/... — all HTTP 200
- https://doc.babylonjs.com/toolsAndResources/assetLibraries/materialsLibrary/skyMat/ — SkyMaterial docs
- https://doc.babylonjs.com/features/featuresDeepDive/lights/clusteredLighting — clustered lighting docs
- https://doc.babylonjs.com/setup/support/webGPU + /webGPUStatus — WebGPU support/status
- https://doc.babylonjs.com/breaking-changes — 9.15.0 TC39 decorator change (only listed 9.x break)
- https://doc.babylonjs.com/sitemap.xml — typedoc URLs for CascadedShadowGenerator, ClusteredLightContainer, VolumetricLightScatteringPostProcess, DefaultRenderingPipeline, IblShadowsRenderPipeline, TAARenderingPipeline, etc.
- https://registry.npmjs.org/-/v1/search?text=babylonjs%20clouds — no Babylon cloud package (only @takram/three-clouds for three.js)
- NOT reachable/usable: the session `web_search` tool returned irrelevant results (ancient city of Babylon) for every query — all research above was done via direct HTTP fetches instead. developer.chrome.com WebGPU page fetch truncated to navigation; flag names there unverified.
