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