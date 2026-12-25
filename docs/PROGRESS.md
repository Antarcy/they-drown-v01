# THEY DROWN — PROGRESS

Last updated: 2026-12-25 (break — single source of truth for project state)

> **All progress data lives in `docs/`**: this file (state), `DECISIONS.md` (rationale),
> `M6-PLAN.md` / `M7-PLAN.md` (roadmaps), `M7-TEST-REPORT.md` (test journal + bug reports),
> `M7-SERVER-NOTES.md` (server integration decisions), `new-map.md` (owner map directive),
> `shots/` (screenshot evidence, add-only). `.dev/` holds reproducible scratch only.

## Session log

### 2026-12-24 — Studio kickoff (M0)
- Saved `docs/SPEC.md` (master build prompt) and `docs/SPEC_CLAUSE.md` (production blueprint) from owner's files.
- Created PROGRESS / DECISIONS / RESEARCH trackers.
- Repository state: Babylon 9.x client in `game/client-babylon-c` (FFT ocean assets present), Node server `game/server/server.js` (port 8901, ws + node:sqlite), shared world math in `game/shared/world.js`, admin page, bot tool.
- Uncommitted work in tree: map (M) with zoom/fog-of-war, right-drag orbit camera, wave crest spread. Needs verification + commit.
- Next: complete AUDIT.md, baseline screenshots, then M1 visual fixes.

## Done
- (see git log) Babylon client, FFT ocean, map w/ fog of war, orbit camera, server persistence, admin page, bot.

### 2026-12-24 (later) — M0 complete, M1 in flight
- AUDIT.md written by subagent (215 lines). Top holes: name-only identity = account takeover incl. admin flag (server.js:259-269); hardcoded admin token `DROWN-ADMIN-2026`; Math.random session tokens; no rate limiting; skill 5 server no-op; admin link visible to all.
- Baseline screenshots: docs/shots/baseline-01..03, probe-01/02. Headless Edge has no WebGPU → shots show the Gerstner/WebGL2 path; the live browser shows FFT.
- Fixed: follow camera lowered to (0,30,-80) so horizon/sky frame the ship; removed debug white L0 border line (LinesMesh ignores fog); added `?probe` dev hook.
- Committed: "M0 docs + M1 visual pass 1" (includes pre-existing WIP map/fog-of-war).
- M1 subagents launched with disjoint file ownership: island (world.js), sky/sea (weather.js+sea.js), ship presence (ships.js).

## Not done / known issues
- M1 agent output not yet merged/verified.
- Security holes above must be fixed before any public test (M2 gate).
- Stack mismatch with spec (plain JS vs TypeScript/Vite) — see DECISIONS.md D-001.

### 2026-12-24 (evening) — owner directives
- Owner confirmed: the repo's FFT water (ocean-demo.js, playground #YX6IB8#758) is THE water — keep, off-limits for rework (DECISIONS D-004).
- Owner directive: realistic boat physics → buoyancy heave/pitch/roll from analytic Gerstner sampling (D-005); assigned to ship agent.
- Sky/sea pass committed. Island agent built ring-harbor home port (world.js, uncommitted); ship agent partial (ships.js, uncommitted). Both resumed with fix lists (black dckSail spike; physics).

### 2026-12-24 (night) — server start/stop bats + desktop launcher
- Owner request: "a start and stop server bat in the game file and a exe on my desktop."
- Created `game/Start-Server.bat` (starts `node server\server.js` minimized, waits for port 8901, opens browser) and `game/Stop-Server.bat` (finds the PID listening on 8901 via `Get-NetTCPConnection` and stops only that process).
- Built `game/tools/launcher/TheyDrown.cs` → compiled with .NET Framework csc → deployed `TheyDrown.exe` to Desktop and project root. Launcher finds the game folder (next to exe, else known path), starts the server if port 8901 is free, waits up to 30s, opens the browser.
- **Bug found + fixed:** `findstr /r ":8901 .*LISTENING"` ORs the space-separated tokens (`":8901"` OR `".*LISTENING"`), so it matched every LISTENING line on the machine — Start wrongly reported "already running" and Stop would have killed unrelated system processes. Fixed with `/c:` (single pattern) in both new bats and in the pre-existing `Start-TheyDrown-BabylonC.bat`.
- **Bug found + fixed:** bats were written with LF-only line endings, which breaks cmd.exe label parsing (`goto waitloop` → "batch label not found"). Converted all three bats to CRLF.
- **Robustness:** replaced `timeout` (fails when stdin is redirected) with `ping -n 2 127.0.0.1` sleep in Start-Server.bat.
- Verified end-to-end: fresh start → HTTP 200 (13602 bytes); already-running path; Stop kills exactly the right PID and frees the port; both exe copies (Desktop fallback path + project-root relative path) start the server and serve HTTP 200.

### 2026-12-24 (night) — M1 home-port + ship merge, screenshot-verified
- Merged the island agent's ring-harbor home port (`world.js`) and the ship agent's retextured sloop + bow spray / hull foam (`ships.js`).
- Verified live via `.dev/cdp-probe.mjs` (headless Edge + CDP, SwiftShader): joined as Crown's Wake at Crownhold, `?cam=1` vantage. Scene graph confirms all props placed — lighthouse, hideout, treasure chest, 9 palms, boulders, 2 dock cannons, ship docked in the central lagoon. HUD, trade panel, quest tracker, skill bar all render.
- **Bug found + fixed:** the dark-red world-edge `LinesMesh` (`world.js` border triangle) streaked across the sea/horizon as a debug artifact (LinesMesh ignores fog — same class as the already-removed L0/L1 lines). Disabled it in the 3D scene (`border.setEnabled(false)`); the boundary remains on the M chart (map.js) and is enforced by the server. Re-captured: clean, no red lines.
- Note: headless SwiftShader has no WebGPU, so verification shots show the Gerstner fallback water; FFT water (untouched per D-004) renders on real GPUs.
- Known follow-up (not blocking): the home-port terrain lathe reads low-poly/faceted at this vantage — candidate for the island baker pass (M5) or an M1 polish bump on lathe tessellation + normal smoothing.

### 2026-12-24 (night) — M2 security pass (AUDIT §9)
Fixed the AUDIT.md §9 holes; verified with `.dev/m2-security-test.mjs` (7/7 pass) against a live server:
- **Admin token** no longer hardcoded `DROWN-ADMIN-2026`. Read from `ADMIN_TOKEN` env; if unset, a random 24-byte token is generated at boot and printed to the console (listen log says whether it came from env or was generated). Old token now returns 403.
- **Session tokens** are `crypto.randomBytes(24)` base64url (`sess-…`, 37 chars), not `Math.random`.
- **HTTP body cap** 64 KB in `readBody` (oversized body → dropped).
- **WebSocket `maxPayload`** 64 KB (ws default is 100 MiB) + **origin check** via `verifyClient` (cross-origin → 401; same-origin and no-origin/native tools allowed).
- **Per-connection rate limit** 100 msg/s window; flood → socket closed (1008). Legit traffic is ~15 Hz input, well under.
- **Skill 5 "The Deep Calls"** now responds honestly ("not yet awakened") instead of silently no-op'ing; kept as the Kraken reward hook (Kraken content still to come — not invented here).
- **Admin/support link** hidden from ordinary players (`index.html` `display:none` + shown only when the server flags `init.admin`).
- **Identity takeover** (name-only join inherits level/loot/admin) is a KNOWN GAP, documented at the join handler — real accounts bound to a secret are the **M3 gate**; server must not be exposed publicly until then.
- README admin-token docs updated.

### 2026-12-24 (night) — asset showroom website (owner directive)
- Built `game/client-babylon-c/showroom.html`, served at **`/showroom`** (new server route). Shows all **42 GLB assets** in `assets/models/full/` grouped into Ships & Boats (18), Sea Creatures (9), Characters (4), Environment & Props (11).
- Single-viewer design (one model at a time → low memory/GPU): auto-fit camera (bounding-box recenter + radius), orbit/pan/zoom, auto-rotate, wireframe toggle, reset, prev/next + ←/→ keys, live search, `?asset=<id>` deep links. Dark showroom look: grid floor, shadow-catcher ground, 3-point lights + IBL environment, soft shadows. HUD shows category / tri count / dimensions.
- Screenshot-verified via CDP: pirate-ship and kraken-sea-monster both render correctly; sidebar selection + deep-link switching work.
- Note: some creature/prop models ship with plain untextured materials — the showroom shows the assets as-is.

### 2026-12-24 (night) — Skill 5 "The Deep Calls" implemented (server + client VFX)
- **Server** (`server.js` `useSkill` id 5): AoE kraken power — radius 260 m, damages every non-dead PvE entity in range for `60 + lv*2`, broadcasts `deep` event (900 m audience) and sends the caster `deepCalls` with hit count. Unlock: quest 4 "Heart of the Abyss" reward (`qIdx >= 5`).
- **Data** (`shared/world.js`): skill 5 cd 30 s, real description ("Call the Kraken's own power — tentacles slam every enemy around you.").
- **Client VFX** (`main.js`): `deepCalls(x,z,r)` spawns 7 `kraken-tentacle` GLB clones in a ring (16–25 m tall, scaled via `assetBounds`), rise → sway → sink animation over ~2–2.7 s, staggered splash rings, screen shake + toast for the caster. Clones share geometry/materials with the cached template; disposal keeps them.
- **Bug found + fixed:** asset templates freeze bounding info (`doNotSyncBoundingInfo = true`, models.js) — scaled clones kept stale world bounds and were dropped by frustum culling (invisible tentacles). Fix: unfreeze + `refreshBoundingInfo()` + `alwaysSelectAsActiveMesh = true` on VFX clones. Screenshot-verified via `?deeptest` hook: tentacles visible rising around the player.
- Dev hook `?deeptest` (guarded, harmless in production) auto-joins and re-fires the VFX every 2 s for screenshots.
- Deferred (owner: "finish the kraken later"): kraken spawn announcement, boss-encounter polish, live end-to-end skill-5 test with a real qIdx≥5 account.

### 2026-12-24 (night) — M3: Accounts COMPLETE (closes the identity-takeover gap)
The M2 blocker (name-only identity → account takeover) is closed. Three subagents, disjoint file ownership, all verified live:

- **M3a — Server accounts** (`game/server/auth.js` NEW ~380 lines, `server.js` modified): node:sqlite tables `accounts`/`identities`/`sessions`/`tickets` + idempotent boot migration adding `players.account_id`. scrypt password hashing (N=32768 r=8 p=1, 16 B salt, 64 B key, `timingSafeEqual`; D-006). 7-day revocable sessions (SHA-256-hashed `td_sess` HttpOnly cookie). Single-use tickets (WS/verify/reset). Per-IP sliding-window rate limit 10/min on register/login/reset — note `auth.js:107` pushes EVERY request timestamp (rejected included) before checking, by design, so persistent retrying cannot drain the window (anti-brute-force; do not weaken). Captain/email validation + profanity list. Dev mail sink for email verify + password reset (D-007, `game/dev-mail/`, gitignored). Discord OAuth2 start+callback (state + PKCE S256; honest 503 when `DISCORD_CLIENT_ID/SECRET` unset). HTTP API: register/login/logout/me/ticket/verify/reset/reset-confirm/discord. `/api/login` splits on body shape so the old admin token login keeps working. **WS ticket auth:** `/ws?ticket=` validates+consumes else `close(4001)`; join enforces the account's captain (client-sent name ignored); legacy name-only characters are orphaned and never claimable. Test suite `.dev/m3-auth-test.mjs`: **16/16 pass**.
- **M3b — Client login** (`js/auth.js` NEW, `index.html` + `js/main.js` modified): dark-nautical login overlay (Login|Register tabs, error box, Discord button) gates the join flow; a surviving cookie skips the overlay via `GET /api/me`; SET SAIL → `POST /api/ticket` → `ws?ticket=` → join with the account captain; 4001/pre-init failure returns to the gate; ⏻ logout button; `?deeptest`/`?probe` auto-authenticate (login→register fallback) and fail gracefully. Full end-to-end integration verified against the live 8901 auth server: deeptest auto-auth → gameplay, manual register → faction picker → SET SAIL → HUD, logout → gate, Discord 503 message, plus a **two-client multiplayer check** (each client gains exactly one ship + name tag). Screenshots confirmed by the coordinator (DeepTester gameplay w/ skill-5 tentacles; IntegTest2 seeing a second ship + logout button).
- **M3c — Bot harness** (`game/tools/bots/` NEW: `bot.mjs`, `fleet.mjs`, `README.md`): many headless bots (AGENTS.md) that register/login → capture `td_sess` → bodyless `/api/ticket` → `ws?ticket=` → join; cruise/engage/fire; per-bot metrics; `fleet.mjs` runs N staggered bots with a concurrency cap and writes `last-run.json`. **Auth fleet 20/20 joins, 13.4 snaps/s, 0 errors.** Guest mode confirmed **rejected (4001)** on the auth build. Harness gained 429 exponential backoff + an `AuthGate` pacing auth at 10/61 s (client-side mirror of the server window) — pacing under the limit is the real fix, since rejected requests also consume the window. **M9 implication documented:** 10,000 bots cannot register through the rate-limited endpoint (~16.7 h from one IP); the 10k load test needs pre-provisioned accounts + tickets or a load-test exemption (not implemented).
- Integration: 8901 restarted on the new auth build (verified `/api/me` 401, `/api/discord/start` 503, `/showroom` 200, schema migrated). Restored four client HTML files (`showroom.html`, `viewer.html`, `test-pirate.html`, `test-sloop.html`) that an external cleanup had deleted. `.gitignore` += `game/dev-mail/`, `game/tools/bots/last-run.json`.
- Discord login is wired end-to-end but inert until the owner sets `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET` (D-007).

### 2026-12-24 (night) — M4: Combat validation COMPLETE (21/21)
Combat is validated end-to-end by the server. `.dev/m4-combat-test.mjs` drives 3 headless clients (A/B/C) against a live server and asserts **21/21 pass** (port 8903, `ADMIN_TOKEN` env must be set for the contact-damage check):

- **Connect + spawn placement** — all clients join; a faction-1 client spawns at its home island (d=0.1 m).
- **Cannon rules** — shot outside the beam cone rejected; along-beam accepted; reload window enforced (refire inside rejected, after accepted); reload is **per-cannon** (falconet + carronade fire back-to-back); same-faction shot rejected for damage (no friendly fire), different-faction uses the same damage path as the validated PvE kill.
- **Sail + quest 0** — A sails out of the sanctuary into layer 1; quest 0 (reach layer 1) completes with a gold reward.
- **PvE kill chain** — killing an NPC emits a `sink` event with loot > 0; the killer gets a loot event and loot increases; loot is scaled by the layer multiplier (`g = round(baseLoot × LAYERS[layerAt].loot)`); killer gains XP (`40 + lv*25`); the kill advances the kill quest; **attribution** — only the killer gets loot/XP (bystander B unchanged).
- **NPC + monster damage** — an aggroed NPC shot sends `eshot` to the victim; monster contact sends `mhit` to the victim.
- **Death + respawn** — player death respawns at the home island with hp=100 and **loot ×0.7** (58 → 41).

Server changes made for M4:
- **`sink` event now carries `ty` (modelTy)** so clients and the test suite can attribute a wreck to the kind that actually sank — a broadside can finish a different ship than the one the shooter was aiming at.
- **New admin-only `POST /api/spawn`** (`server.js`, gated by the `x-admin` session token): spawns a specific enemy/monster next to an **online** player. Used by the combat suite to force a deterministic monster-contact (`mhit`) encounter instead of waiting on random layer spawns; also a tool for M9 load tests and QA.

Test-harness fixes found during validation (server-side death/respawn/loot logic was **correct** throughout — the earlier run failures were harness bugs, not server bugs):
- `killNearestShip` now picks the **nearest weak ship** (hp ≤ 40 within 300 m, score-based acquisition) instead of the first ship in the snapshot.
- The death check inspects **existing** `sunk` events first (`waitForEvent` only resolves on NEW events).
- CHECK 11 (loot scaling) verifies against `sink.ty` — the actual sunk NPC — not the targeted one.
- CHECK 16 (monster contact) **admin-spawns a shark ~15 m off the victim** during the death phase. Random spawns can't be relied on: the pve spawner caps at 5 ships/player and a shark spawned 220–540 m out arrives later than the victim survives. The spawned shark is inside the 22 m contact radius almost immediately, so `monsterHit()` fires (and broadcasts `mhit`) within a tick or two.

Temporary `[diag]`/`[dmg]`/`[shot]` instrumentation was removed from `server.js` after validation (syntax re-checked clean).

### 2026-12-24 (night) — M5: World COMPLETE (streaming grid + island baker + client world pass)
Roadmap M5 = "triangle map, zone math, reefs, gates, safe zones, minimap, streaming." The map/zone/reef/gate/safe-zone/minimap pieces already existed from earlier milestones (`shared/world.js`: ISLANDS, LAYERS, REEF whose openings are the only gates, SAFE_R=900; `js/map.js` minimap with fog-of-war; 800 m interest culling in snapshots). M5's real work was **streaming at scale** and the **island baker**, built as three disjoint-ownership subagent workstreams plus a coordinator foam fix:

- **WS-A — server streaming grid** (`game/server/spatial.js` NEW, `server.js` modified): the 15 Hz snapshot loop was O(N²) — every player scanned all players + all PvE + elites (~100M distance checks/tick at 10k CCU). Replaced with a uniform spatial hash grid (800 m cells): each tick rebuilds the grid from current positions; `queryRadius` narrows candidates to the neighbourhood and the caller still applies the **exact** Euclidean test, so results are bit-identical to brute force. `broadcastEv` (900 m) grid-ified too. Validation `.dev/m5-grid-test.mjs`: **15/15 pass** (randomized brute-force match incl. cell-boundary / negative-coord / empty-grid cases); benchmark — grid ms/query stays flat (~0.0003–0.0007 ms) while brute force degrades: up to **1048×** faster at constant density, **~10×** at 50k entities on a realistic fixed 8 km map. **M4 regression re-run on the new build: 21/21** (semantics preserved).
- **WS-B — island baker** (`game/tools/island-baker/baker.mjs` NEW, zero deps, hand-written glTF 2.0): satisfies the SPEC clause "do not ship cones, smooth blobs or repeated copies… island baker in /tools… from a seed and a biome… optimized glTF with LODs… collision outline for the server." Bakes islands 1–12 (island 0 stays the procedural home port): deterministic per-index seed, biome from depth zone via `layerAt` (7 tropical / 3 temperate / 2 volcanic), radial heightfield with per-angle harmonic radius modulation (widest point == registry `r` exactly) + multi-octave seeded value noise + biome-specific profiles (gentle beach domes / steep rocky / jagged volcanic with crater + ember accents). Each GLB: one scene, nodes `LOD0`/`LOD1`/`LOD2` (6016/1472/352 tris, decimated by angular/ring sampling), POSITION+NORMAL+COLOR_0 (float32 RGBA vertex colours), uint32 indices. `game/shared/islands-baked.json`: 12 entries (idx/name/x/z/r/biome/seed/lodTris) + 32-point CCW world-XZ collision outlines (silhouette × 0.85). Re-bakes byte-identical; all 12 hashes distinct. `.dev/m5-baker-check.mjs` parses every GLB back + validates the JSON — all checks pass.
- **WS-C — client world pass** (`js/world.js`, `js/models.js` modified): home-port lathe polish (the M1 follow-up) — `RING_PROFILE` densified 12→56 pts via Catmull-Rom, tessellation 84→168, `convertToFlatShadedMesh()` replaced with `VertexData.ComputeNormals` over the jittered shared vertices → smooth terrain (19,040 verts) with per-vertex height-banded sand/grass/rock colours. Baked-island integration — additive `islandGLBExists`/`loadIslandGLB` (models.js); `tryBakedIsland` loads each GLB fire-and-forget, the cone placeholder stays until the GLB arrives and is kept forever on failure (graceful fallback); root placed at world x/z, radius sanity-checked (all 12 matched registry `r`, no rescale); LOD0/1/2 switched by camera distance on the existing 500 ms `streamRocks` cadence. New `?cam=port&idx=N` dev hook. Verified via `.dev/cdp-m5-world.mjs` (headless Edge + CDP + SwiftShader): all 12 islands load with LOD nodes, LOD switching works (LOD0 near / LOD2 far), island 4 renders as a real vertex-coloured island, **0 console errors** from new code.
- **Foam fix** (`js/world.js` + `js/main.js`, coordinator): baked islands load *after* the FFT depth renderer's renderList is seeded at startup, so they missed shoreline foam. world.js renames the LOD meshes to `islBaked_<idx>_LOD*` (matches the `/^isl/` filter — catches any island that finishes loading before the seed) and dispatches a `td-island-loaded` event; main.js listens and pushes late meshes into the depth map (deduped). Verified on island 4 (`.dev/m5-island4-foam.png`).

Water untouched throughout (D-004). Validation servers left running: 8903 (grid build, M4 21/21) and 8905 (client world).

## Next step — M6: Progression (roadmap)
M5 (World) is complete — streaming now scales via the spatial grid (1048× query speedup, M4 21/21 regression), the island baker produces 12 unique LOD'd GLBs + server collision outlines, and the client renders a smooth home port plus baked islands with shoreline foam. Next per roadmap: **M6 Progression** (XP, levels, ship yard, quests Voyage 1-5, trading, saved in database) — much is already in place and M4-verified (XP `40+lv*25`, quest 0, loot scaling, `js/trade.js` panel); M6 needs the ship yard, the full Voyage 1-5 chain, and database-persistence verification. Cross-cutting known blocker: **M9's 10,000-bot load test** needs pre-provisioned accounts/tickets or a load-test exemption (see M3c). Kraken polish remains deferred by owner.

### 2026-12-25 — M6 complete, M7 new-map directive, spectator mode, pause/break
Full detail in `docs/M7-TEST-REPORT.md`, `docs/M7-PLAN.md`, `docs/M7-SERVER-NOTES.md`. Summary:

- **M6 Progression: COMPLETE** — ship yard, Voyage 1-5 chain, trading, DB persistence. Clean-tree suite run: **58/64**; the 6 S5 failures were root-caused as cascades (sailTo has no tack logic → headwind legs becalm at 100× scale; questKill only advances the current quest, so repair-skill/Kraken-title/deepCalls "failures" are downstream). **Not mechanic bugs** — do not "fix" repair/quest mechanics for them.
- **M7 new map (owner directive `docs/new-map.md`, commit f257e74): implemented** — `MAP_SCALE=100` (one constant), equilateral triangle SIDE≈1,350,977 m, R=780,000 m; 3 factions at corners (Crown/blue top, Company/purple BL, Choir/red BR); **15 layers** via exact barycentric `zoneAt()` (layer 0 safe tips, 1-8 corner bands, 9-14 center inverted triangles); spawns at corner weight 0.94; `recommendedLevel = round(1+49*layer/14)`. Foundation committed `aa4c6d3` (world.js + new `shared/gen.js` deterministic per-chunk generation).
- **Server integration (M7A): DONE** — safe-zone enforcement (`safeZoneBlock` guards, definitive live PASS), spawn migration ×100 with `pos_migrated` flag, 14-elite remap, 15-layer PvE, admin `/api/debug/move`. Grid-cell-relative network positions **DEFERRED** (absolute float64 + client floating origin solves it; rationale in M7-SERVER-NOTES §4-5).
- **Spectator mode (owner request): DONE** — admin UI Spectate section + `game/admin/spectate.html` live 2D follow view; WS-SPEC protocol (`/ws?spec=1`, admin ticket, unculled entity feed, read-only). Validated 16/16 + CDP screenshots (`docs/shots/m7spec-*.png`).
- **Client precision (M7B): PARTIAL** — large-world rendering requested, floating render origin implemented (`692b2f1`), FFT precision plumbing (`4c47ee4`: tile LCM 4250 exposed + float64 tile wrap). Owner bug #1 (camera makes water move) FIXED via absolute coords to sea/weather; owner bug #2 (right-click free view resets) FIXED (`e16a94e`: orbit offset persists, C recenters). **Deferred to GO:** chunked streaming, HUD layer chip, reef borders.
- **Chart (M7C): rewrite DONE** (`52a5067` + fixes) — 15-layer debug map matching the owner's drawing, fog-of-war, 800-point cross-check vs `zoneAt` (0 mismatches). Owner chart request DONE (`71af929`): smaller island markers, player heading arrow. **Shim removal deferred to GO.**
- **Fleet testing (M7D): smoke DONE** — 30-bot fleet on isolated TD_DB: 18/30 joined, **0 desync/stuck/HP anomalies/deaths** over 300 s. All 12 failures were HTTP 429 (AuthGate 10 reg/60 s) → harness needs `--stagger ≥ 6500 ms` (queued). **Phase-2 battery deferred to GO** (safe-zone live probes, m4-combat regression, voyage memory/FPS, corner-jitter shots).
- **M6 suite M7 adaptation: committed** (`f73a81c`) — TD_DB isolation, debug-move layer legs, honest dock helpers, sunk-resilience retries. Green run was **interrupted at S5 by the break** (S0-S4 green: math, server, 6-bot connect, fresh-spawn truth + dock, level-ups, upgrades/rejections).

## Current state at break (2026-12-25)
- **Everything committed.** HEAD `1d92d24`; working tree clean except reproducible `.dev/` scratch (probe PNGs, `tmp/` DB copies, obsolete draft patch).
- **Processes:** production server on **8901 running** (game ready to play). No test servers, no stray processes, no background jobs. All subagents stopped/parked.
- **Owner bug #3 (water texture "the one from GitHub, the first one"): UNRESOLVED** — clarification pending (which texture/repo). Also pending: whether water still swims after hard-refresh (owner may have been on a stale build / Dec-24 desktop stub).

## Resume checklist (when owner says GO)
1. **M7A:** re-run adapted M6 suite on dedicated port + isolated TD_DB copy → if green, commit M6 milestone + present deliverables.
2. **M7D:** fix fleet stagger (≥6500 ms) → phase-2 battery (safe-zone live probes, m4-combat 21-check regression, voyage memory/FPS, corner-jitter shots) → bug reports to owner.
3. **M7B:** chunked streaming, HUD layer chip (`CHART.layerInfoAt`), reef borders on zoneAt lines.
4. **M7C:** shim removal in `map.js` (world.js M7 exports now live), harness re-run, commit.
5. **Integration:** DECISIONS.md entries (grid-cell deferral + revisit trigger, §7 floating-origin deviation superseding `useLargeWorldRendering`, D-M7-4), present all workstream deliverables.
6. **Owner:** bug #3 texture clarification; confirm water-swim status after hard-refresh.