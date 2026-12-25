# M7 — NEW MAP (docs/new-map.md directive): plan + workstream split

Directive: `new map.md` (owner) = `docs/new-map.md` (in repo, committed f257e74).
The directive replaces SPEC.md for map size/layer numbering. Numbers in the file win
over the hand drawing and `new map.png`.

## Current state (2026-12-25)

- M0–M5 complete and committed. M6 (progression) code committed (`4f741b8`, test fixes
  `ce144b8`, `4815972`); suite `.dev/m6-progression-test.mjs` re-verified green on clean tree.
- A first M7 draft of `game/shared/world.js` existed UNCOMMITTED and broke the server
  (islands moved 100×, server spawn still `isl.x*0.965` → bots 27 km off-island → S1/S2/S3 fail).
  It is preserved: `git stash@{0}` "M7 world.js draft" + `.dev/m7-world-draft.patch`.
- The draft already implements: SIDE/MAP_SCALE=100 as one constant chain, CORNERS in game axes,
  `zoneAt` (exact directive formula), `pointAtWeight`, `spawnPoint(0.94)`, VERTS/ISLANDS/PORT_DEFS
  ×100 at the same relative places, 15 LAYERS with the directive names, `recommendedLevel`,
  `safeZoneBlock`/`inSafeZone`, REEF deprecated, QUESTS remapped (quest 2 → layer 5),
  `sellPrice` normalized 14→old depth scale, island goods tiers spread (0-3→1, 4-7→2, 8-11→3, 12-14→4).
- NOT yet done: everything outside world.js (server integration, client precision/streaming,
  map screen, chunked deterministic generation, save migration, borders, tests).

## Coordinator decisions (binding for all workstreams)

- **D-M7-1 Axes.** Game z− = north. Corner rotation per directive allowance ("rotate the input,
  not the rules"): corner 0 = [0,−1] = top = Crown (blue), corner 1 = [−√3/2, +0.5] = bottom-left =
  Company (purple), corner 2 = [+√3/2, +0.5] = bottom-right = Choir (red). Matches owner drawing.
- **D-M7-2 Spawn distance.** Directive §4 is literal: spawn at corner weight 0.94 → t = 0.91·R.
  At the new scale the home island (t = 0.94615) is ~28 km away (old map: ~281 m). No teleport /
  fast travel may be added (directive §1). Consequence: tests need movement that real play can't
  abuse → an **admin-token-gated debug position hook** on the server (same class as M4's
  `POST /api/spawn`, never exposed to ordinary clients) is the sanctioned test tool.
- **D-M7-3 Fine Canvas.** The draft changed `Fine Canvas` base 42 → 66. Not directive-mandated.
  WS-M7A must justify or revert (default: revert to 42 unless a tested reason exists).
- **D-M7-4 FFT water (D-004).** D-004 forbids reworking the water look. Directive §7 demands
  CPU float64 wave offsets wrapped to tile + camera-relative positions. Resolution: precision
  fixes only (coordinate plumbing), zero visual redesign. Record supersession in DECISIONS.md.
- **D-M7-5 Shared generation.** `game/shared/gen.js` (NEW, deterministic per-chunk seed, identical
  client+server) is owned by **WS-M7A** (server is the authority for collision/spawn); WS-M7B
  imports it read-only for rendering. Never store/preload the whole world (directive §7).

## Workstreams (disjoint file ownership, all commit their own milestones)

### WS-M7A — server + shared foundation
**Owns:** `game/shared/world.js`, `game/shared/gen.js` (NEW), `game/server/server.js`,
`game/server/progression.js`, `game/server/spatial.js`, `game/server/auth.js` (save migration only)

1. Apply the stashed world.js draft; fix D-M7-3; sanity-check every export still consumed.
2. Spawn: new characters at `spawnPoint(faction)`; load-migration of saved x/z ×MAP_SCALE
   one-shot (DB flag `pos_migrated`, never double-applies) for players + any stored port/NPC pos.
3. Safe zone: replace reef blocking with `safeZoneBlock(x,z,faction)` — a faction cannot enter
   another faction's layer-0 tip; **no other layer blocks anyone** (§4). Keep the "reef blocks
   the way" message style only for the safe-zone line.
4. ELITES table `{zone,d,e,f}` ×4 remapped onto the 15-layer ladder in the same order;
   `clearOfSanctuaries` → safe-tip logic; `questLayer` targets already remapped in draft.
5. PvE/wildlife: spawn around players according to the current layer (was fixed-position per
   depth band); scale counts with the sparse grid, never whole-world arrays.
6. Network: send positions **relative to a grid cell** (snapshot/packet stay small and exact);
   audit for int32 truncation anywhere (typed arrays, bitwise ops, sqlite INTEGER is 64-bit OK).
7. Admin-gated debug move hook (`POST /api/debug/move`, `x-admin` session token) for tests.
8. `gen.js`: chunk-keyed deterministic island/rock generation, rarity+wildness rising toward the
   center, collision outlines in the baker's format; server uses it for spawn/collision only.

### WS-M7B — client precision + streaming
**Owns:** `game/client-babylon-c/js/main.js`, `js/world.js` (client), `js/fftsea.js`,
`js/ocean/ocean-demo.js` (precision only, D-M7-4), `js/ships.js`, `js/models.js`, `index.html`

1. Engine: `useLargeWorldRendering: true` on WebGPUEngine AND the WebGL2 fallback; verify the
   CDN Babylon supports it at runtime (fail loudly in console if not).
2. Camera-relative positions for: custom shaders, thin instances, particles, shadows, wake,
   labels, physics. Test each one (directive §7).
3. Ocean: wave offsets computed on the CPU in float64, wrapped to the wave tile size, fed to the
   shader. No visual redesign (D-M7-4).
4. Chunked streaming: load islands/rocks/borders around the player, unload + dispose far content.
   Sparse hash maps only. Import `shared/gen.js` for generated content.
5. HUD: always show the current layer **name and number** (§5) — small main.js change, spec given.
6. No new console errors; FPS no worse than before (§8).

### WS-M7C — map screen + UI
**Owns:** `game/client-babylon-c/js/map.js`, `js/trade.js`, `js/shipyard.js`, `js/questlog.js`

1. Chart redraw: triangle + all 15 zones drawn from the shared constants (zoneAt/LAYERS/CORNERS),
   perfectly straight/parallel/even lines (§3). Fog of war kept.
2. Zoom: whole world down to nearby islands (current zoom mechanics extended).
3. Top-down debug view (`?debugmap`) that must match the owner drawing / `new map.png` (§8).
4. trade/shipyard/questlog keep working on 15-layer data (LAYERS names, island.zone).

### WS-M7D — validation + evidence
**Owns:** `.dev/m7-*.mjs` (NEW), `game/tools/bots/` additions

1. Unit tests for `zoneAt`: 3 corners, center, every layer boundary, outside points (§8 item 1).
2. Safe-zone enforcement: many-bot fleet (AGENTS.md) — enemy faction barred at the line into
   another faction's tip; free everywhere else; own tip enterable.
3. M4 (21 checks) + M6 suite regression on the new build.
4. Fleet voyage across many chunks: memory stability (heap samples), FPS no worse than baseline.
5. Jitter/shimmer check at all three corners via debug camera move; screenshots taken and checked.
6. Debug-map screenshot vs the owner drawing.

### WS-SPEC — spectator mode (owner request 2026-12-25)
**Owns:** `game/admin/**` (admin UI), `game/server/spectate.js` (NEW), server.js hook (gated)

Owner: "add me a spectator mode in the admin ui so i can spect bot and player."
Admin-only tool (does NOT violate directive §1 — that binds player-facing features).
1. Admin UI section: list online players + bots (admin-authenticated), click to spectate.
2. Spectator view: free camera following the target ship; shows name/faction/layer/hp/loot;
   switch target freely; bots and players alike.
3. Server: admin-auth target list + a spectate WS mode that sends positions of ALL entities
   (bypasses the 800 m interest culling via the existing spatial grid). Additive protocol only.
4. Needs `DB_PATH` env override in server.js (also unblocks isolated test DBs — see WS-M7D).

### DB_PATH env (cross-cutting)
`server.js:31` hardcodes `game/game.db`. WS-M7A adds `process.env.TD_DB || path.join(GAME,'game.db')`
(backward-compatible). Test fleets then run on isolated DBs + own ports (8911+).

## Sequence

1. Coordinator: M6 green → commit M6 milestone.
2. Coordinator: apply draft + foundation review → commit "M7 foundation" (world.js + gen stub).
3. A + B + C + D in parallel (disjoint files). D starts on unit tests (foundation only).
4. Integration round: D runs regressions + evidence; coordinator fixes cross-workstream issues.
5. Commit M7 milestone + PROGRESS.md + DECISIONS.md.

## Done-when (directive §8) → evidence

- [ ] zoneAt unit tests pass → `.dev/m7-zone-test.mjs` (WS-D)
- [ ] top-down debug view matches drawing → `.dev/m7-debugmap.png` (WS-C/D)
- [ ] factions can't enter enemy safe zones, free elsewhere → `.dev/m7-safe-test.mjs` (WS-D)
- [ ] no jitter/shimmer at 3 corners → shots (WS-B/D)
- [ ] memory stable on long voyage → heap log (WS-D)
- [ ] FPS no worse → perf log (WS-D)
- [ ] screenshots taken and checked → docs/shots/ (WS-D)