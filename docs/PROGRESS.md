# PROGRESS — They Drown

Every session starts by reading this file, `docs/DECISIONS.md`, and the relevant section of `docs/SPEC.md`.

## 2026-12-26 — Atmosphere pass (SPEC §17: sky, day/night, lighting/post) (DONE, with caveats)

Done:
- `js/sky.js`: Preetham SkyMaterial skybox (already loaded via babylonjs.materials, WebGPU+WebGL2 safe) + transparent overlay dome (procedural stars, moon disc+glow, fbm clouds) driven by a 60-min client-side day/night cycle from a shared epoch. Reads weather state from `globalThis.__tdSkyPal` (weather.js not edited). Adopted the FFT demo SkyBox for IBL (env texture + sun sync) WITHOUT touching water files.
- `js/lighting.js`: cascaded shadows (3 cascades, 18 casters), light budget (8 active), god rays/volumetrics, ACES tone mapping, bloom, FXAA, zone grade. Wired additively into main.js (import, `initLighting` after `initSky`, per-frame sun-dir sync via `__tdSky.sunDir()` + `updateLighting` after `updateSky`), all SPEC §17-marked.
- Verification: `tools/verify-lighting.mjs` headless Edge/WebGL2 PASS (pipeline/ACES/bloom/FXAA true, 3 cascades, 8 lights, 0 console errors). Game boots clean in ?devui. `tools/take-sky-shots.mjs` re-framed (pause render loop + aim at horizon, per the proven dev-audit technique) with Node-side PNG luminance checks: noon PASS (bright/blue/stars off), night PASS (dark/stars on), sunset warm horizon (tool's strict `skyVisible` threshold fails on the legitimately dark dusk sky — visual check OK: warm R> B horizon band + first stars).
- Evidence: docs/shots/30-sky-noon.png, 31-sky-night.png, 32-sky-sunset.png (re-framed, sky visible), 35-lighting-harness-verify.png, 36-game-boot-lighting.png. QA audit: docs/ATMOSPHERE-QA.md (112/112 offline tests pass; frozen-file audit PASS — zero water/ocean/camera changes).

Caveats / not done:
- No fog / aerial-perspective code yet — §17's horizon blend is the main remaining gap (QA-flagged).
- Cascade sun runs at fixed intensity 1.6; doesn't follow the day/night intensity curve (deliberate minimal-wiring decision; needs a setSunIntensity sync).
- Server-authoritative day/night sync deferred (server.js has uncommitted parallel work).
- main.js wiring committed as atmosphere-only hunks; the parallel cannon workstream's main.js changes remain uncommitted in the working tree.

Next step: fog/aerial-perspective pass (§17 horizon blend) + sun-intensity curve sync; then plan step 5.

## 2026-12-25 — Step 8: islands & reefs asset pipeline + Gullrock island + The Old Reef (DONE, with caveats)

Done:
- CC0 provenance: all six Poly Haven assets verified live as CC0 1.0 (incl. `cliff_side`, which exists on the main API). `docs/ASSETS.md`, `CREDITS.md`, `docs/RESEARCH.md` written. Smithsonian corals verified CC0 but download needs a Sketchfab login — recorded as a manual step, excluded from automated fetch.
- `tools/fetch-assets.mjs` (idempotent, SHA256 manifests) downloaded rock_face_01, sand_rocks_small_01, coastal_cliff_02 as gltf 2K into `game/client-babylon-c/assets/source/`.
- `tools/bake-assets/` bake pipeline: headless Blender 5.3 decimation → gltfpack 1.3 (meshopt `-cc` + KTX2 `-tc` + 2K cap). Real coastal_cliff_02: 943,284 tris → 30K/8K/2K LODs, ~2.2 MB each, GLBs verified to contain EXT_meshopt_compression + KHR_texture_basisu. Committed `2ab0e76`, `9a24f19`.
- Gullrock island + The Old Reef added as additive content (NOT in the ISLANDS registry — water frozen): seeded terrain (irregular coast, beach ring, underwater shelf), distance-streamed visuals, thin-instance coral reef, server collision outline + path-blocking tests (23/23 in `game/tools/test-newland.js`). Committed `28dd4f9` (newland files only, per owner).

Caveats / not done (owner said "enough with the reef, move on"):
- Baked KTX2 cliff/rock GLBs do NOT decode in-game (Basis transcoder version-mismatch suspect; server MIME table lacks .wasm/.ktx2). Client falls back to procedural rocks. KTX2 wiring fix was started by a subagent but stopped on owner instruction — DEFERRED.
- Server collision hooks + main.js init/update calls are in the working tree but UNCOMMITTED (intermingled with a parallel cannon workstream; owner chose to commit only newland files).
- Screenshots `docs/shots/20-23` show the harness ran but did NOT frame the island (open water). Island visual rendering is therefore UNVERIFIED on camera. Reef is submerged by design and barely visible.
- Impostor sprite atlas rendering = documented stretch goal, not done.

Next step:
- Plan step 4: atmosphere pass (sky, sun, moon, stars, fog, lighting — SPEC §atmosphere / Babylon Atmosphere addon). Water and camera stay frozen.

Known bugs (carried): markets panel TypeError (`map.js:337`), stored-XSS sink (`main.js:426`), 58.5 MB cold join, unpinned CDN Babylon trio (`index.html:120-122`), KTX2 decode failure (above).

## 2026-12-25 — Step 2 of the directive plan: full game audit (DONE)

Done:
- Read-only sub-agent audit produced `docs/AUDIT.md` (118 lines, all 10 sections), 9 screenshots in `docs/shots/`, and reproducible probe/measurement helpers in `game/dev-audit/` (committed as audit evidence; scanned, no live secrets).
- Main agent verified the headline claims directly in code: markets crash at `map.js:336-337` (`W.FACTIONS[isl.faction].icon` on faction −1 trade ports; goods rows also reference a nonexistent `g.icon`), stored-XSS sink at `main.js:426-428` (remote name → `innerHTML`), unpinned CDN Babylon trio in `index.html` (SPEC §15 violation), client tree 87,375,186 B / 86 files on disk, 58.5 MB cold wire.
- Verdict: strong server-authoritative skeleton and a working core loop (join → sail → dock → trade → map → HUD), thin content layer. Markets panel crashes for every player; cold join stalls on a 58.5 MB preload; no day/night cycle; XSS sink demonstrated as DOM injection (script execution not proven, 16-char name cap); admin login is token-once/in-memory with unlimited attempts.
- Perf (headless Edge 159, software GPU — not player hardware): 2.9 FPS cold → 143-144 steady, 34 draw calls idle, JS heap ~101-113 MB, scene 332 meshes / 1.31 M vertices, boot 1,841 ms to DOM-interactive.
- Bonus finding: an F3 perf chip (fps/meshes/backend) already exists — step 3's debug-overlay item is partially done.

Not done:
- Plan steps 3-7 (safety net, atmosphere pass, islands, Phases 3-5 gameplay, supervision rhythm continue).

Next step:
- Plan step 3: safety net — automated tests for main rules, screenshot script into `docs/shots/`, one-command check, split oversized files (F3 chip exists; keep it).

Known bugs (audit-flagged, not fixed — fixes belong to later steps/owner priority):
- Markets panel TypeError kills render for everyone (`map.js:337`).
- Stored-XSS sink via player name (inspector + admin table use innerHTML).
- 58.5 MB cold join (preload-all-models before spawn; unpinned CDN).
- Orphan legacy sqlite tables (accounts/identities/sessions/tickets); unused `babylonjs.materials` script (~0.4 MB); README drift (Three.js-era, port 8901, dead admin token).

## 2026-12-25 — Step 1 of the directive plan: lock in the rules (DONE)

Done:
- Copied the owner's directive to `docs/SPEC.md` (hash-verified identical to `C:\Users\louis\Desktop\directive\THEY DROWN complete spec.md`).
- Recorded the binding rules in `docs/DECISIONS.md`: water frozen, camera frozen, subagents do the edits, main agent supervises and commits.
- Created this progress log.

Not done (deliberately):
- The audit (plan step 2) and everything after it — handled as separate steps/goals; nothing was started.

Next step:
- Plan step 2: full audit of the running game → write `docs/AUDIT.md` (architecture, works/partly/fake/missing per feature, cheat vectors, FPS/draw-calls, ranked top problems, screenshots of every screen).

Known bugs:
- None new. Repo state: HEAD `5b8fd0e` (map arrow over fog), 12 island GLBs loaded, M7 100× map with 15 zones, launcher packaged. Untracked and never committed: `game/cdp-premerge-shot.mjs`, `game/dev-mail/`.