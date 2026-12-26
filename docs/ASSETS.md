# ASSETS — island/reef asset manifest

Date verified: **2026-12-25** (all license checks live against the Poly Haven API and public pages).

## Policy

- **Only CC0 / verified Public Domain assets are downloaded.** Anything marked NonCommercial (NC), NoDerivs (ND), or unverified license is **skipped** — no exceptions, no "close enough".
- Poly Haven assets are all CC0 (https://polyhaven.com/license, checked 2026-12-25): free for any purpose including commercial, **no attribution required** for downloaded assets.
- Downloads go to `game/client-babylon-c/assets/source/<asset-id>/` with a `manifest.json` (SHA256 per file). Fetcher: `tools/fetch-assets.mjs`.
- Format preference: glTF/GLB at **2K** texture resolution. As of 2026-12-25 the Poly Haven `/files` API offers **no `glb` key** for these models — the glTF variant (`gltf` → `2k`, with its `.bin`/texture includes) is the planned format. If a future 2K glb appears, prefer it.

## Verified Poly Haven assets (all CC0, checked 2026-12-25)

| id | name | authors (API) | license | planned format | target use in game |
|---|---|---|---|---|---|
| coastal_cliff_02 | Coastal Cliff 02 | Rob Tuytel | CC0 1.0 Universal (public domain) | gltf 2k | Primary large island cliffs/headlands |
| coastal_cliff_01 | Coastal Cliff 01 | Rob Tuytel, Rico Cilliers | CC0 1.0 Universal (public domain) | gltf 2k | Secondary cliff variation / island edges |
| rock_face_01 | Rock Face 01 | Dario Barresi | CC0 1.0 Universal (public domain) | gltf 2k | Rock face detail on cliffs and islets |
| sand_rocks_small_01 | Sand Rocks Small 01 | Rob Tuytel, Rico Cilliers | CC0 1.0 Universal (public domain) | gltf 2k | Small rocks on beaches/shallows |
| coast_sand_rocks_02 | Coast Sand Rocks 02 | Rob Tuytel | CC0 1.0 Universal (public domain) | gltf 2k | Sand-rock transition zones around reefs |
| cliff_side | Cliff Side | James Ray Cock, Jenelle van Heerden, Dario Barresi | CC0 1.0 Universal (public domain) | gltf 2k | Cliff-side variation for island rims |

Notes:
- `cliff_side` was expected to be dev-only, but on 2026-12-25 it resolves on the **main** API (`api.polyhaven.com/info/cliff_side` → 200) with a CC0 public page. Verified, not guessed (see docs/RESEARCH.md).
- Authors come from the API `authors` field (name → role object).

## Smithsonian corals — license verified, download NOT automated

| model | Sketchfab | license (checked 2026-12-25) | publisher |
|---|---|---|---|
| Acropora cervicornis | https://sketchfab.com/3d-models/acropora-cervicornis-9753e14450564b558c95eaa1a6a461bc | CC0 Public Domain (API license slug `cc0`; page shows "CC0 Public Domain") | The Smithsonian Institution (@Smithsonian) |
| Millepora alcicornis | https://sketchfab.com/3d-models/millepora-alcicornis-c423e8f191954fb08fd0ace0bf6ba5ef | CC0 Public Domain (API license slug `cc0`; page shows "CC0 Public Domain") | The Smithsonian Institution (@Smithsonian) |

**Download status: requires manual account step — excluded from the automated fetch.**
- `https://api.sketchfab.com/v3/models/<urn>/download` returns **401 Unauthorized** without a logged-in account (tested 2026-12-25).
- `https://3d.si.edu/corals` returns **403** with a JavaScript "Smithsonian request verification" challenge even with a browser User-Agent (tested 2026-12-25).
- Do **not** fabricate these files. A human must sign in to Sketchfab (or pass the si.edu check) and download the GLB manually, then place under `game/client-babylon-c/assets/source/coral-acropora-cervicornis/` and `.../coral-millepora-alcicornis/` and record hashes here.

## Skip list (do not use)

Any asset whose page/API states NonCommercial, NoDerivs, or an unclear license. None of the six Poly Haven assets above fall in this category — all six are CC0 as verified above.