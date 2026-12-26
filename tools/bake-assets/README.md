# tools/bake-assets — They Drown asset bake pipeline

Turns raw CC0 scan assets (`.glb`/`.gltf`) into game-ready runtime meshes:
3 LODs (Blender decimation) + meshopt compression + KTX2 textures (gltfpack) +
impostor metadata + JSON sidecar.

## Requirements

- Blender 5.3 at `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`
  (override with `--blender`).
- `bin/gltfpack.exe` (git-ignored). Download once:
  https://github.com/zeux/meshoptimizer/releases/download/v1.3/gltfpack-windows.zip
  extract `gltfpack.exe` into `tools/bake-assets/bin/`.
- Node 26, no npm dependencies.

## Usage

```powershell
node tools/bake-assets/bake.mjs <source.glb|source.gltf> [--out assets/runtime] [--name X]
    [--lod0 30000] [--lod1 8000] [--lod2 2000] [--texmax 2048]
    [--blender <path>] [--keep-intermediate]
```

Example:

```powershell
node tools/bake-assets/bake.mjs game/client-babylon-c/assets/source/coastal_cliff_02/coastal_cliff_02_2k.gltf --name coastal_cliff_02
```

## Output (per asset, under `assets/runtime/<name>/`)

| File | Content |
| --- | --- |
| `<name>_lod0.glb` | <=30K tris, meshopt-compressed, KTX2 textures (<=2K) |
| `<name>_lod1.glb` | ~8K tris, same |
| `<name>_lod2.glb` | ~2K tris, same |
| `<name>_bake-report.json` | sidecar: tri counts per LOD, sizes, source SHA-256, CPU time |
| `<name>_impostor.json` | impostor metadata (8 yaw frames); sprite rendering is a documented stretch goal |

Runtime loading: Babylon.js 5+ supports `EXT_meshopt_compression` and
`KHR_texture_basisu` out of the box (KTX2 needs the Basis transcoder;
Babylon ships `basisTranscoder.js`/wasm — wire it via `EnvironmentTextureTools`
/ `KTX2Base64` loader as used elsewhere in the client).

## Files

- `bake.mjs` — CLI orchestrator (this folder)
- `decimate.py` — headless Blender decimation script (invoked by bake.mjs)
- `make-stress-source.py` — one-off helper that subdivides rock_face_01 into a
  ~1.9M-tri mesh to stress-test aggressive decimation
- `bin/` — third-party binaries (git-ignored)
- `sources/` — downloaded raw scan sources (git-ignored)