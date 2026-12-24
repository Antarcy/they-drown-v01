# THEY DROWN — PROGRESS

Last updated: 2026-12-24 (session start)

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

## Next step — M3: Accounts (roadmap gate; identity takeover is the documented M2 blocker)
Directive re-read 2026-12-24 (owner desktop `directive/`). Plan, in dependency order:

1. **M3a — Server accounts** (owner: `game/server/`): accounts/identities/sessions/tickets tables in node:sqlite; HTTP API `POST /api/register|login|logout`, `GET /api/me`, `POST /api/ticket` (one-time, 30 s TTL, WS auth via `?ticket=`); scrypt password hashing (D-006: Argon2id needs a native dep — scrypt is built-in, revisit at deploy); email verify + password reset with single-use expiring tokens via dev mail sink (`game/dev-mail/`); Discord OAuth2 flow behind env config (honest 503 when unconfigured); per-IP rate limit on auth routes; unique captain names + filter; guest join removed. Test: `.dev/m3-auth-test.mjs` (register/login/ticket/reuse/expiry/wrong-password/name-taken/guest-rejected).
2. **M3b — Client login** (owner: `game/client-babylon-c/`): auth overlay (login/register tabs) before the join flow; ticket → WS connect; logout; session state in HUD. No anonymous play.
3. **M3c — Bot harness** (owner: `game/tools/bots/`): many headless bots (AGENTS.md) that register via the API, join with tickets, sail/fire/chat; report tick time, bandwidth, errors. Foundation for the M9 load tests.
4. Integration: restart live server, full auth test suite, multi-bot run, PROGRESS + DECISIONS (D-006 scrypt, D-007 dev mail sink) updated, commit.

Then M4 (combat validation) per roadmap. Kraken polish deferred by owner.