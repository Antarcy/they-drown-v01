# M7 Server Notes — WS-M7A integration report

Status: **P2 server integration COMPLETE** (grid-cell positions deferred, see §5).
All work committed; smoke suite green on port 8910 (see §7). Tree stable — no further
`server.js` / `shared/world.js` / `shared/gen.js` edits planned until suite results land.

Commits (chronological): `aa4c6d3` foundation → `a26942c` quest-NULL guard →
`4064b1b` safe-zone → `38414a9` spawn+migration → `faaf79d` elites → `4ccbcca` PvE →
`edb5356` debug/move → `ec255c8` debug/move heading.

---

## 1. World foundation (shared)

- `MAP_SCALE = 100`: world triangle side is now ~1,351 km (old × 100).
  `MAP.R = 780000` (exported; internal `CURRENT_R` is not).
- 15 corner-weight depth layers via `zoneAt(x,z)` — weights `w_i = (1 + 2(x·cx + z·cz)/R)/3`,
  null outside the triangle; max ≥ 20/24 → layer 0 (faction tip); max > 0.5 → layers 1–8;
  else layers 9–14. Loot multiplier per layer: `round((1 + 0.25·id)·100)/100`.
- `spawnPoint(corner)` at weight 0.94 (inside own tip). `pointAtWeight(corner, w)` for
  arbitrary band points. `safeZoneBlock(x, z, faction)` exported and used by the server.
- `ISLANDS`: 3 home islands = vertex pushed **42 km inward** (`420 × MAP_SCALE`), r = 150;
  10 neutral ports via `portAt()` (distances also ×100).
- `gen.js` `islandOutline(cx, cz, r, seed)` — deterministic, M7D-verified (74/74).

## 2. Server integration (server.js)

### P2-1 Safe-zone barrier (`4064b1b`)
Movement tick blocks a ship from entering a **layer-0 tip owned by another faction**
(`safeZoneBlock` via `zoneAt`), with a presence exemption for ships already inside the
same blocked tip. Axis-separated slide (x-only, then z-only), `sp *= 0.3` when fully
blocked, throttled (10 s per ship) `zone` event: *"Safe water — only the {faction} may
enter. Turn back."* `tryMoveEnt` (elites) uses `inSanctuary` only — elites ignore tips.
PvE spawn guard: spawns require `layerAt > 0`, `inTriangle(x,z,80)`, layer match with
the player, and not inside any island.

**Boundary knife-edge (test-relevant):** a ship can rest *exactly* on the w = 20/24
boundary, where 0.1 m snap rounding flips `zoneAt` classification both ways while the
server's own `layerAt` stays 1. The barrier itself is sound (verified live: ship pressed
the boundary, block message fired, `ly=1` throughout, never entered). Tests must use a
margin (~117 m) before declaring "tip entered".

### P2-2 Spawn + one-time migration (`38414a9`)
- Fresh characters spawn at `spawnPoint(faction.corner)`, heading toward map center.
- Legacy rows (old-scale coords) are migrated **once**: `pos_migrated` INT column
  (default 0); on first join after upgrade, x/z are ×100. `zoneAt` is scale-invariant
  (×100 coords + ×100 R preserve weights exactly), so old-interior ⟺ new-interior;
  legacy points very near a corner fall outside the scaled triangle → `spawnPoint`
  fallback fires. Flag is set in the same save; rejoin never re-migrates.
- Quest columns may be NULL on legacy rows — `loadQuest` guards (`a26942c`): qIdx NULL →
  `[1,0]`-style defaults; quest 0 (`first_tides`, reachLayer 1) auto-completes for any
  migrated position at layer ≥ 1.

### P2-3 Elite remap (`faaf79d`)
14 elites, zones 1–14, placed at band midpoints: `elitePoint(layer) =
pointAtWeight(layer % 3, bandWeight(layer))` where `bandWeight(L)` inverts the zoneAt
layer formula (`L≤8: (20.5−L)/24`, `L<14: (26.5−L)/36`, else `11/36`). All 14 verified
to land in their intended layer via `zoneAt`. Loot scaled: `K.loot × 4 × LAYERS[zone].loot`.

### P2-4 Layer-aware PvE (`4ccbcca`)
`LAYER_KINDS` — 15 pools escalating wanderer → kraken/dragon at 13–14; layer 0 is
defensive-only. Spawn loot `K.loot × LAYERS[layer].loot`. Aggro radius: `e.layer ≥ 9 ?
300 : 450` m; aggro roll band every 5 s: `e.layer ≤ 3 ? 0.3 : …`.

### P2-5 Grid-cell-relative positions — **DEFERRED** (see §5)

### P2-6 Admin debug/move (`edb5356`, `ec255c8`)
`POST /api/debug/move` — admin-gated (`x-admin` header must be a valid session token;
obtain via `POST /api/login {token: ADMIN_TOKEN}` → `{ok, token:'sess-…'}`).
Body: `{name, x, z, h?, dock?}`. Finds an **online** player by name; optional
`{dock: islandIdx}` places at `isl.x, isl.z + isl.r + 80`; optional `h` sets heading.
Validates finite coords, `inTriangle(x,z,0)`, `zoneAt` non-null. Resets sp/vx/vz and
dock state, saves, responds `{ok, x, z, layer}`. Errors: 404 offline, 400 bad coords /
outside world, 401 missing/invalid admin. **This is the suite's reach-layer tool** —
deep-layer legs (layers 5+) should debug-move; keep one short real-sail leg for genuine
sailing coverage.

## 3. Death / respawn geometry (unchanged, M7-safe)

- Elite death → `dead=true`, `respawnAt` timer, respawn at `elitePoint` band.
- Player sunk → respawn at `ISLANDS[faction] × 0.965` (3.5% inward from the home
  island), hp 100, loot ×0.7, `sunk` event. At M7 scale this is weight ≈ 0.942 →
  inside the ship's **own** faction tip (layer 0) — safe by construction.
- Live observation: a level-5 sloop solo-sailing a layer-1 approach **can** be sunk by
  layer-1 PvE (wanderer/corsair/shark pool). Tests sailing dangerous bands must either
  expect retries or keep legs short.

## 4. Snapshot precision audit (wire format at M7 scale)

- Snapshots send **absolute** `r1(x)` / `r1(z)` (0.1 m precision) + `ly` (layer).
- JSON numbers are float64: at |coord| ≤ 7.8×10⁵ m, float64 resolves ~10⁻¹⁰ m —
  r1 (0.1 m) is far above the precision floor. **No precision loss at M7 scale.**
- Client-side floating render origin (M7B, `692b2f1`) already consumes absolute coords
  and subtracts a camera-relative origin at render time; server absolute wire format
  is compatible and requires no change.

## 5. Grid-cell-relative encoding — decision

**Deferred.** Rationale: (a) float64 absolute coords are precision-safe at this scale
(§4); (b) M7B's floating origin already solves the client-side large-coord rendering
problem; (c) changing the wire format unilaterally would break the client and the
existing test harnesses mid-milestone. **To revisit** when the client team agrees on a
cell scheme (cell size, origin anchor, re-anchoring on cell change) — then it is a
contained change in the snapshot encoder + client decoder.

## 6. Suite-relevant API summary

| Need | Call |
|---|---|
| Admin session | `POST /api/login {token: ADMIN_TOKEN}` → `{token}` |
| Teleport | `POST /api/debug/move` + `x-admin: <token>`, `{name, x, z, h?, dock?}` |
| Dock convenience | same, `{dock: islandIdx}` |
| Layer of a point | snapshot `ly`, or `zoneAt(x,z)` client-side |
| Migration check | `players.pos_migrated = 1` after first legacy join |

## 7. Smoke evidence (`.dev/m7a-smoke.mjs`, port 8910, temp DB)

Final run: **SMOKE PASS, 0 failures**, exit 0. Coverage:
legacy migration ×100 (3000→300000, 1000→100000) + `pos_migrated=1`; NULL-quest guard
`q=[1,0]` with quest-0 auto-complete; rejoin does **not** re-migrate; fresh char at
`spawnPoint(corner 1)` = (−614705, 354900); debug/move to layer 5 + snap `ly=5`;
400/404/401 validation; `dock:0` → docking state `[0,…]`; heading accepted;
**safe-tip barrier PASS(block message)** — ship sailed the corner-2 ray from w=0.83325,
reached the w=20/24 boundary, block event fired, ship held at `ly=1`, never entered.

Test-harness lessons baked into the smoke script (do not regress):
quest assertion expects `q=[1,0]`; barrier fail-detection needs the 117 m margin
(boundary knife-edge, §2 P2-1); debug/move requires the player ONLINE; `R` is read via
`MAP.R`; the `last` column is seconds.

## 8. Files owned by WS-M7A

`game/shared/world.js`, `game/shared/gen.js`, `game/server/server.js`,
`game/server/progression.js`, `game/server/spatial.js`, `docs/M7-SERVER-NOTES.md`
(this file), `.dev/m7a-smoke.mjs`, `.dev/m7a-crashwrap.mjs`.
`game/server/auth.js` verified: **no edits needed** (no players-table refs).
Save-migration touches only `server.js` (schema ALTERs + `migratePos`/`loadPos`).