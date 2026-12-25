# M7 TEST REPORT — WS-M7D (validation + bug-hunt)

Owner: WS-M7D. Plan: docs/M7-PLAN.md §WS-M7D. Directive done-when: docs/new-map.md §8.
This file is kept updated continuously (anti-loss). Auto-appended bot findings land under
the marked journal section at the bottom.

Status legend: ⏳ pending · 🔄 in progress · ✅ pass · ❌ fail · 🚫 blocked

## 1. zoneAt unit tests — .dev/m7-zone-test.mjs

- **2026-12-25 13:15** ✅ **276/276 pass, 0 fail** (`.dev/m7-zone-test-output.txt`).
- Implementation under test: **self-contained reference copied verbatim from
  docs/new-map.md §3** — `game/shared/world.js` has NO `zoneAt` export yet (WS-M7A has not
  landed the foundation; gate `M6:` commit still absent). The test auto-detects the module
  export and will re-run against the real build once it exists.
- Coverage: 3 corners (layer 0 + corner index) · center (layer 14, corner null) · every
  boundary threshold (20/24…13/24, 18/36…13/36) sampled ±1e-7 weight along all three
  corner→center lines + exact-threshold fp semantics + band midpoints · boundary lines
  parallel to the opposite edges (layer constant along the line within the corner-dominant
  region; normal-crossing position identical at 3 lateral offsets ⇒ straight+parallel) ·
  outside points null (edges ±10 m, far, + 2000-point random scatter: null ⟺ some weight < 0) ·
  invariants: safe-tip side = SIDE/6 within 1 m for all 3 corners; all 14 layer transitions
  on each corner→center line; corner bands evenly spaced Δw=1/24 (48,750 m) and centre bands
  Δw=1/36 (32,500 m) within 1e-6; distance between adjacent boundary lines = Δw·3R/2 at 3
  offsets.
- Notes (test-harness findings, not game bugs):
  - The directive formula's layer-8 band is effectively **(12/24, 13/24)** — at exactly
    max = 0.5 the code takes the centre branch → layer 9. The §3 table's "12/24 to 13/24"
    reads as inclusive-low, code says otherwise. Tested code semantics; flag for WS-M7A/
    coordinator if the table is meant to win.
  - Corner bands are R/16 wide, centre bands R/24 — "evenly spaced" holds within each
    family, not across (directive's own formula).
- **Re-run required** against the real `world.js` once the M6 gate commit lands.

## 1b. Safe-zone test — .dev/m7-safe-test.mjs (written ahead of foundation)

- **2026-12-25 13:33** ✅ written + self-tested: correctly prints SKIP / exit 0 while
  `game/shared/world.js` exports no safe-zone primitive (checked: no `safeZoneBlock`,
  `inSafeZone`, `zoneAt` as of 13:32; only old `inSanctuary(x,z)` sanctuary rings exist).
- Coverage when it runs: T1 enemy tips blocked / own tip open / just-outside-the-green-line
  passable (all 3×3 faction pairs, deep + ±1e-7 boundary points); T2 every other layer open
  to every faction (corner bands 1–8 + centre bands 9–14 samples); T3 spawn points at own
  tip corner weight ≈0.94 (if world.js exports a spawn fn); T4 live server enforcement via
  `POST /api/debug/move` (needs `--url` + `--token`, waits for WS-M7A hook).

## 1c. Fleet harness additions

- **2026-12-25 13:35** `--voyage` mode added to bughunt.mjs: long-run (default 1800 s)
  memory-stability sampler for directive §8 "memory stays stable during a long voyage" —
  appends `{ts, elapsedSec, rssMB, active, joined, snapsPerSec, anoms}` every 30 s to
  `.dev/m7-voyage-samples.jsonl`. Bots keep randomized missions so they cross chunks.

## 2. Fleet bug-hunt harness — game/tools/bots/bughunt.mjs

- **2026-12-25 13:25** ✅ harness WRITTEN + `node --check` clean. N staggered bots
  (default 30, `--bots`), AuthGate pacing (10 auth/61 s per IP, rejected requests
  consume the window), randomized mission loop (sail random in-triangle waypoints /
  engage nearest hostile + cannons / trade when docked `dk>=0` incl. buy·sell·upgrade /
  rogue + skills; modes swap every 10–30 s). Per-bot anomaly detection: errors,
  snapshot rate (<8 Hz watchdog vs 15 Hz server), snap gaps >3 s, position-jump desync
  (>45 m/s headroom), hp anomalies (NaN/<0/>180, big drop w/o hit event), stuck
  (<1 m / 8 s under throttle), deduped server-message journal. Trade-refusal replies
  counted as expected noise, not journaled. Outputs: journal appended under
  `## Bughunt journal (auto)` in this file (dedupe per category+bot, summary every ×25),
  `.dev/m7-bughunt-findings.json`, `game/tools/bots/last-bughunt.json`. Hard-exit timer,
  SIGINT-safe, one bad bot never kills the run.
- `--spawn` mode starts our own server on `--port` (default 8911) with ADMIN_TOKEN +
  TD_DB env and pipes logs to `.dev/m7-fleet-server.log` for journal excerpts. **Safety:**
  it REFUSES to spawn unless `game/server/server.js` contains a `TD_DB` override — as of
  13:25 the DB path is hardcoded `path.join(GAME,'game.db')` (server.js:31), so any
  spawned server would write the shared DB → forbidden while gated.
- **2026-12-25 13:25 smoke test: SKIPPED + noted** (per M7-PLAN WS-M7D item 3): port 8907
  has no listener (suite not running), but the `TD_DB` override does not exist yet, so an
  isolated-DB run is impossible without editing server.js (not my file). Will smoke as
  soon as WS-M7A lands TD_DB (or the M6 gate commit + coordinator guidance).

## 3. Regressions (m4-combat 21 checks, m6-progression) — Phase 2

⏳ blocked on gate (`M6:` commit) + WS-M7A foundation (TD_DB override, /api/debug/move).
- 13:22 note: commit `52a5067` "M7C: chart redraw…" landed (client `js/map.js` only,
  +558/−287). It does NOT satisfy the literal gate (needs a commit starting `M6:`), and
  `game/shared/world.js` still has no `zoneAt`/`CORNERS`/`MAP_SCALE` exports.

## 4. Safe-zone multi-bot test — .dev/m7-safe-test.mjs

⏳ blocked on gate.

## 5. Fleet voyage / memory / FPS — Phase 2

⏳ blocked on gate.

## 6. Corner jitter + debugmap screenshots — Phase 2

⏳ blocked on gate (+ WS-M7B ?far, WS-M7C ?debugmap hooks). Note: `52a5067` added a
`?debugmap` view to `js/map.js` — screenshot harness ready to drive it once a server
can run.

## 7. Observations for the coordinator

- **13:32** `git status` shows uncommitted deletions of `docs/shots/*.png` (baseline,
  homeport, crop shots) and a modified `.dev/cdp-shot.png`. Not from WS-M7D (I have not
  touched docs/shots or .dev/cdp-shot.png). Flagging in case another workstream or a
  cleanup removed them — they may be needed as pre-M7 visual baselines (directive §8
  "screenshots taken and checked").
- **13:22** commit `52a5067` ("M7C: chart redraw…") touched only `game/client-babylon-c/js/map.js`.
  The M7 gate (a commit starting `M6:`) and WS-M7A foundation (`TD_DB` override,
  `/api/debug/move`, `zoneAt` in world.js) are all still outstanding as of 13:35.

## 8. Phase status summary

| item | status | evidence |
|---|---|---|
| zone unit tests | ✅ 276/276 pass (reference impl; re-run vs world.js after M7A) | `.dev/m7-zone-test-output.txt` |
| bughunt harness | ✅ written, syntax-clean; smoke SKIPPED (no TD_DB yet) | §2 |
| safe-zone test | ✅ written, self-tests SKIP-clean; runs after M7A | §1b |
| voyage sampler | ✅ `--voyage` mode ready | §1c |
| regressions m4/m6 | ⏳ gated | §3 |
| corner jitter + debugmap shots | ⏳ gated (need server + browser) | §6 |

## 9. M6 suite diagnosis — S3/S5 failures (WS-M7A, 2026-12-25 ~14:50)

Diagnosis of the latest M6 suite run (39 passed / 6 failed) plus the two earlier
"server died" observations. Findings, in confidence order:

**(a) S5 quest chain stall — root cause: quest-2 reach-layer sailing failure (clean2 run).**
In the clean2 run the server stayed alive the whole time (suite completed all
sections, no fetch failures), yet qIdx stuck at 2 cascaded: questKill only advances
the CURRENT quest → quest 3/4 kills never counted → repair-skill unlock (gated on
quest progress) never fired → "repair heal=0" and the title/deepCalls failures are
pure cascades, NOT independent mechanic bugs. The underlying sail failure: on the
old map, layer 2 sits ~3.3 km from the Crown spawn; `sailTo` steers directly at the
target with no tack/zigzag, so a headwind cone becalms the boat (~1 m/s, leeway
cancels forward motion) or crawls (2–4 m/s upwind legs — the suite's own comment
admits this). Any leg budget short of ~20+ minutes fails. At M7's 100× scale the
reach-layer legs become ~2 h of real sailing — no longer testable by sailing.
**Fix (coordinator-approved):** admin `POST /api/debug/move` teleport hook
(WS-M7A P2) + suite adaptation: keep ONE short real-sail leg for coverage
(spawn → layer-0 edge), debug-move for the rest; noted in suite header.

**(b) S3 hull ×4 — dock-timing, not a mechanics bug.** `sailTo` returned after a
timeout with the bot still >300 m from the island (headwind legs), and the suite
sent the upgrade with NO dock check (`dk` never verified). Later legs docked fine
and the same upgrade path passed there. Fix belongs with (a): debug-move to dock,
or add a dock-check/retry in the suite.

**(c) "Server crashes on rejoin / SQL fast-forward" — DISPROVEN. External kills.**
The earlier frozen-bot + `code=4294967295` server deaths were NOT game-code crashes.
Instrumented repro (`.dev/m7a-repro.mjs`, crashwrap `.dev/m7a-crashwrap.mjs`,
port 8916, fresh TD_DB): register → sail 20 s → disconnect → SQL fast-forward
qIdx=2 → rejoin → 90 s telemetry with 9 concurrent SQL writes → 60 s idle soak.
Result: rejoin loaded q=[2,0] correctly, all writes OK, bot kept sailing ~10 m/s,
2226 snapshots, `serverGone=false`, clean SIGTERM at end. The crashwrap handlers
(caught exit/signals/uncaught/rejection) never fired in the earlier deaths either,
and both dead servers logged ZERO stderr. Conclusion: both deaths (~14:02-05 suite
server on 8907, ~14:19:45 probe server on 8911) were EXTERNAL process kills — same
window as the docs/shots + _archive deletions the coordinator is chasing. The
"stuck bot at (-0,-7119) sp=1.1 for 821 s" was stale telemetry replayed after its
server had already exited. The wind-no-go theory for THAT observation is void;
(a) above is the real quest-2 mechanism.

**(d) `loadQuest` NULL-qIdx hole — FIXED.** `SELECT * FROM quests` row with NULL
qIdx/qProg (manual SQL, partial INSERT) returned nulls that poisoned downstream
quest arithmetic. Guarded with `?? 0` — commit `a26942c`.

**Suite-side fixes needed (whoever owns `.dev/m6-progression-test.mjs`, or WS-M7A
under coordinator delegation):** dock check after sailTo in S3; tack/zigzag or
debug-move for reach-layer legs in S5; suite should treat server exit as fatal and
fail fast instead of cascading.

---

## Bughunt journal (auto)