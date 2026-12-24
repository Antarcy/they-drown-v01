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

## Next step
1. Merge + screenshot-verify the three M1 agents' output.
2. M2 prep: security fixes from AUDIT.md §9.