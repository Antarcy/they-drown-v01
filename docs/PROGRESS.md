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

## Not done / known issues
- AUDIT.md not yet written.
- Sky/horizon quality unverified; possible debug geometry in distance (per spec).
- Wake/bow spray missing or weak (per spec).
- Stack mismatch with spec (plain JS vs TypeScript/Vite) — see DECISIONS.md D-001.

## Next step
1. Finish audit (subagent) → AUDIT.md.
2. Baseline screenshots of running game.
3. M1: sky/atmosphere, remove placeholder geometry, ship wake.