# CREDITS — They Drown

All 3D island/reef assets in this project are used under verified open licenses. Poly Haven content is **CC0 (Public Domain dedication)** — no attribution is legally required; credits below are given as a courtesy and to document provenance.

## Poly Haven (CC0)

Source: https://polyhaven.com — assets free and CC0 thanks to donations: https://polyhaven.com/support-us
Licenses verified live on **2026-12-25** via `https://api.polyhaven.com/info/<id>` and each asset's public page (`copyrightNotice: "CC0 1.0 Universal - public domain dedication, no attribution required"`).

| Asset | Author(s) (from API `authors` field) | License | Source | Date checked |
|---|---|---|---|---|
| Coastal Cliff 02 (`coastal_cliff_02`) | Rob Tuytel | CC0 1.0 Universal (public domain) | https://polyhaven.com/a/coastal_cliff_02 | 2026-12-25 |
| Coastal Cliff 01 (`coastal_cliff_01`) | Rob Tuytel (photography, processing), Rico Cilliers (cleanup) | CC0 1.0 Universal (public domain) | https://polyhaven.com/a/coastal_cliff_01 | 2026-12-25 |
| Rock Face 01 (`rock_face_01`) | Dario Barresi | CC0 1.0 Universal (public domain) | https://polyhaven.com/a/rock_face_01 | 2026-12-25 |
| Sand Rocks Small 01 (`sand_rocks_small_01`) | Rob Tuytel (photography, processing), Rico Cilliers (cleanup) | CC0 1.0 Universal (public domain) | https://polyhaven.com/a/sand_rocks_small_01 | 2026-12-25 |
| Coast Sand Rocks 02 (`coast_sand_rocks_02`) | Rob Tuytel | CC0 1.0 Universal (public domain) | https://polyhaven.com/a/coast_sand_rocks_02 | 2026-12-25 |
| Cliff Side (`cliff_side`) | James Ray Cock (photography), Jenelle van Heerden (processing), Dario Barresi (photography) | CC0 1.0 Universal (public domain) | https://polyhaven.com/a/cliff_side | 2026-12-25 |

Downloaded files, formats and per-file SHA256 hashes: see `game/client-babylon-c/assets/source/<asset-id>/manifest.json` and the fetch log `assets-fetched.json` (repo root). Fetch summary is appended below after each successful run of `tools/fetch-assets.mjs`.

### Fetch log (appended after each successful run)

Run 2026-12-25/26 via `node tools/fetch-assets.mjs` — all glTF at **2K** (the Poly Haven `/files` API offers no `glb` key for these models, so gltf 2K is the closest available; recorded per task rules). Machine-readable log: `assets-fetched.json` (repo root); per-file SHA256: `game/client-babylon-c/assets/source/<asset-id>/.hashes.json` and `manifest.json`.

| Asset | Format/res | Files | Total size | Path |
|---|---|---|---|---|
| rock_face_01 | gltf 2k | 5 (gltf + bin + diff/nor_gl/arm 2K jpgs) | 10,209,699 B (~9.7 MB) | `game/client-babylon-c/assets/source/rock_face_01/` |
| sand_rocks_small_01 | gltf 2k | 5 (gltf + bin + diff/nor_gl/arm 2K jpgs) | 30,956,212 B (~29.5 MB) | `game/client-babylon-c/assets/source/sand_rocks_small_01/` |
| coastal_cliff_02 | gltf 2k | 5 (gltf + bin + diff/nor_gl/arm 2K jpgs) | 35,788,354 B (~34.1 MB) | `game/client-babylon-c/assets/source/coastal_cliff_02/` |

Not yet fetched (verified CC0, run `node tools/fetch-assets.mjs --ids <id>` when needed): coastal_cliff_01, coast_sand_rocks_02, cliff_side.

## Smithsonian corals — PENDING (download requires manual account step)

License verified 2026-12-25 via the Sketchfab public API (`api.sketchfab.com/v3/models/<urn>`): both models are published by **The Smithsonian Institution** under **CC0 Public Domain** (license slug `cc0`).

| Model | Source | License | Date checked |
|---|---|---|---|
| Acropora cervicornis | https://sketchfab.com/3d-models/acropora-cervicornis-9753e14450564b558c95eaa1a6a461bc | CC0 Public Domain | 2026-12-25 |
| Millepora alcicornis | https://sketchfab.com/3d-models/millepora-alcicornis-c423e8f191954fb08fd0ace0bf6ba5ef | CC0 Public Domain | 2026-12-25 |

**Status:** direct GLB/glTF download is **not** possible without a Sketchfab login — the download API returns 401 Unauthorized unauthenticated, and https://3d.si.edu/corals is behind a JavaScript verification challenge (403). These corals are therefore **excluded from the automated fetch**; a human must download them manually and the hashes recorded here. No files have been fabricated or claimed.