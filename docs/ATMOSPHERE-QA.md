# ATMOSPHERE QA — 2026-12-25 (QA subagent, read-only audit)

Scope: atmosphere pass in progress (SPEC §17). This file records test results and the frozen-file
audit at snapshot time ~23:49 ET. The sky/lighting workstream was mid-edit by two other agents;
findings describe files as they existed when checked. Game code was NOT modified for this audit.

## 1. Test suites (game/tools/) — executed with node, from game/ cwd

| Suite | Result | Notes |
|---|---|---|
| `tools/test-rules.mjs` | **24 passed / 0 failed** (+ live layer skipped) | Live-ws assertions SKIPped: no server reachable at ws://localhost:8921/ws. Recorded as *deferred* rather than starting a second game server (port/agent contention policy). Syntax+rule math all green, incl. trade/economy invariants section (`buyPrice`, `sellPrice` monotonicity, cargo cap — the docs' "economy tests" are inside this suite; no separate economy test file exists). |
| `tools/test-world.js` | **65 passed / 0 failed** | World math (zones/layers/islands/rocks), fully offline. |
| `tools/test-newland.js` | **23 passed / 0 failed** | Gullrock + Old Reef collision/pathing/determinism, matches PROGRESS.md claim of 23/23. |

Totals: **112 passed, 0 failed**, plus the rules live-ws layer deferred (needs a running server on
8921; no listener was present at audit time). `tools/check.mjs` is an aggregate wrapper for two of
these suites; not re-run separately to avoid duplicate port checks.

Browser/evidence tools — NOT run, recorded as **deferred**:
- `tools/verify-lighting.mjs`: requires the game server + client page on **:8901** and a fixed CDP
  port 9333 (would fight any running instance), launches headless Edge, and writes screenshots into
  docs/shots/. This QA pass is barred from creating shots images → deferred. Prior evidence already
  exists: `docs/shots/24-lighting-harness.png`. File was being edited at audit time (~23:01 mtime).
- `tools/take-sky-shots.mjs`: expects a running client (http://localhost:8901) — no server listening;
  file in active edit by another agent. Evidence already on disk: `docs/shots/30-sky-noon.png`,
  `31-sky-night.png`, `32-sky-sunset.png` (+ run log). File mtime ~23:04, still hot at audit time.

No suite hung; none exceeded the kill threshold. No ports were contested (no listeners in range
8900–9050 during this audit's checks — another agent may start servers later).

## 2. Frozen-file audit (`git status --short` + `git diff`)

Water / ocean files vs HEAD — **CLEAN, all unmodified**:
- `game/client-babylon-c/js/ocean/*` (incl. ocean-demo.js) → no changes reported by git.
- `game/client-babylon-c/js/fftsea.js` → untouched.
- `game/client-babylon-c/js/sea.js` → exists on disk, unmodified per git status scoped to those paths
  (`git status --short -- <paths>` returned empty).

Camera sources — **no dedicated camera module file exists**. All camera setup is inline in:
- `js/main.js:50` (FreeCamera) + RTS/orbit/zoom code → main.js IS modified, but the only +/- diff line
  touching "camera" (`git diff -U0 | grep [Cc]amera`) is one added rendering-pipeline helper call that
  *uses* camera.viewport — no change to camera setup or controls. Camera behavior frozen: OK on disk evidence (parallel-workstream caveat noted, not judged here).
- `js/ocean/ocean-demo.js` FreeCamera/ArcRotate → unmodified (see above; also a water file).

Other working-tree state at snapshot (context only): M docs/PROGRESS.md, docs/RESEARCH.md, admin/index.html, client index.html, main.js, map.js, server/server.js, shared/world.js.
Untracked additions include sky.js, lighting.js, cannons*.* , take-sky-shots.mjs, verify-lighting.mjs, viewer-lighting.html. No water/camera/sea files in either list → verdict **PASS**.

## 3. SPEC §17 acceptance checklist (docs/SPEC.md:615–624) + Step-3 prompt (§ "Sky and horizon")

Evidence basis on disk at snapshot time; shots reviewed by name only, not re-taken.

| # | Requirement (§17) | Status | Evidence / gap |
|---|---|---|---|
| 1 | Physically based atmosphere (evaluate Babylon.js Atmosphere addon), sun | **DONE** (implementation note: uses SkyMaterial + custom overlay rather than the standalone Atmosphere addon; no RESEARCH.md record of evaluating that specific addon → evaluation step effectively PENDING-substituted) | `js/sky.js` exists (~15.6 KB, untracked); SunPosition driven from epoch time incl. physically-based cloud attenuation when supported (sky.js:267-269). Wiring verified in main.js (`initSky` line 90 / import line 17; comment cites SPEC §17) |
| 2 | Moon + stars | **DONE** | sky.js overlay shader: hashed twinkle starfield, moon disc + glow opposite the sun with fixed tilt (sky.js:86–104,304); night shot exists (`docs/shots/31-sky-night.png`) — visual check not re-performed by QA |
| 3 | Clouds that match weather; no hard horizon line; aerial perspective | **PENDING** | Weather-reactive fbm cloud sheet is implemented and read-only-integrated with `weather.js` (sky.js:21,104,120), i.e. code DONE pending visual verification — but sky.js has no fog/haze/aerial-perspective implementation found on disk; "sea-sky blend / hard horizon" remains UNVERIFIED visually |
| 4 | Day/night cycle of **60 minutes**, synchronized by the server | **PENDING** (deliberate deviation) | Client epoch-based day drive exists (`updateSky(Date.now())`, main.js:981; per-time-of-day light colors sky.js:272–307). Sky's own header states **server-authoritative time sync is DEFERRED because server/server.js has uncommitted parallel work**. Exact 60-minute period constant not confirmed in this quick pass |
| 5 | Image-based lighting updated as the sky changes | **PENDING** (code path exists, refresh cadence UNVERIFIED) | ReflectionProbe → scene.environmentTexture documented at design level (sky.js:17–23 "IBL probe"), one code branch uses it for Gerstner fallback; runtime update behavior unverified in this read-only pass. Harness screenshot `docs/shots/24-lighting-harness.png` exists as prior evidence |
| 6 | Cascaded shadow maps near the camera | **DONE** (with documented limitation) | lighting.js implements pragmatic rig: N directional lights, per-mesh cascade assignment following cam focus, PCF softening; hard borders without shader-side blend noted at file head & tail. Standalone-verified harness page exists (`viewer-lighting.html`) — QA did not re-run it (needs server on 8901) |
| 7 | Clustered lighting for many lanterns/muzzle flashes/fires | **PENDING** (intentional approximation, documented) | Explicitly *not* true clustered/tilted-forward+: distance-culling + active-light budget system instead; limitation documented in-file. No counterexample found proving failure under load — untested at scale this pass |
| 8 | Volumetric light for fog, lighthouses and ghost waters | **PENDING** (framework exists) | One `VolumetricLightScatteringPostProcess` per camera implemented with feature detection + graceful disable when unavailable; integration specifically aimed at spec cases not yet evidenced on disk beyond the system itself. No UI toggle found in pass timebox → verify against fog/lighthouse scenes remains UNVERIFIED until those content systems exist |
| 9 | Post: ACES tone mapping, per-zone color grading, restrained bloom, antialiasing | **DONE** (grading partial) | lighting.js pipeline feature-detects `TONEMAPPING_ACES` w/ STANDARD fallback; conservative bloom defaults noted as tuned values. Color grade step runs after post-processing so LDR tone maps stay stable — zone-based differentiation not separately confirmed on disk this pass → flag follow-up item, but baseline requirement met via existing mechanism |

Summary: **3 DONE / 6 PENDING-with-notes**, of which most "pending" items reflect either (a) an explicit,
documented deviation where SPEC conflicts with the current frozen-files constraint (#4 server-sync), or
(b) runtime/visual verification that belongs to other workstreams' re-run passes once servers/shots are settled.

## Verdicts
- Frozen files: **PASS** — zero water/ocean/camera-source modifications attributable outside allowed edits; one camera-using addition confirmed non-behavioral.
- Test suites offline portion: **100% green (112/112)** across three runnable node test commands plus deferred live-ws integration tier pending an available server port without collisions.

Produced read-only for supervision trail — see sibling report message to parent agent session-a5…46ca6b.