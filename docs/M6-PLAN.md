# M6 — PROGRESSION: plan + API contract

Roadmap gate (SPEC §12): **M6 Progression — "XP, levels, ship yard, quests Voyage 1-5, trading, saved in database."**

## Current state (audited 2026-12-24)

| Piece | State | Gap |
|---|---|---|
| XP / levels | `gainXp` + `xpForLevel(lv)=lv²×100`, cap **30**, persisted | Spec §6.4: curve `round(100·lv^2.2)`, levels **1–50** |
| Quests Voyage 1–5 | 5 quests in `shared/world.js` QUESTS, server tracks qIdx/qProg, persisted (`quests` table), rewards unlock skills/gold/title | Quest **log UI** missing; chain end-to-end unverified past quest 0/1 |
| Trading | dock-gated buy/sell, cargo cap 20, per-island `priceMod`, zone sell prices, `js/trade.js` panel | **No supply/demand** price movement (spec §6.4) |
| Ship yard | **missing** | Spec §6.4: hull, sails, cannons, hold, crew upgrades |
| Persistence | `players` table: faction/x/z/level/xp/loot/admin; `quests` table | **coins, cargo, upgrades NOT persisted** (spec §11: "Save money and item changes immediately") |

Deferred (not in M6 gate): honor/faction ranks, leaderboards, crafting, figureheads/skins (cosmetic), daily/weekly missions.

## Workstreams (disjoint file ownership)

### WS-A — server progression core
**Owns:** `game/server/server.js`, `game/server/progression.js` (NEW), `game/shared/world.js`

1. **XP curve** → `xpToNext(lv) = round(100 · lv^2.2)` (XP needed to go lv→lv+1); cumulative `xpForLevel` derived; **cap 50**. Keep `BEGINNER_LV` message logic. Client imports `xpForLevel` — keep the export name/shape working.
2. **Ship yard** — `UPGRADES` data in `shared/world.js`: 5 tracks, each level 0–5:
   - `hull` → max HP 100 + 15/level
   - `sails` → sailing speed ×(1 + 0.05/level)
   - `cannons` → cannon damage ×(1 + 0.08/level)
   - `hold` → cargo cap 20 + 5/level
   - `crew` → repair heal ×(1 + 0.25/level) and +0.2 HP/s regen per level
   - Cost to reach level L+1: `upgradeCost(L) = round(150 · 1.9^L)` gold (150, 285, 542, 1029, 1955).
   - WS message `{t:'upgrade', up:'hull'|'sails'|'cannons'|'hold'|'crew'}`. Server validates: **docked** (`dk >= 0`), gold ≥ cost, level < max. Success → deduct, increment, send `{k:'upg', up, lv, m}`, save immediately. Failure → `{k:'msg', m:…}`.
   - Effects applied in the sim tick (max HP clamp, speed mult, damage mult, cargo cap check in `tryBuy`, repair amount, regen).
3. **Trading supply/demand** — per-island per-good `stock` (baseline 100). Buy q → stock −q; sell q → stock +q. Factor `f = clamp(1 + (100 − stock)/100 · 0.5, 0.7, 1.5)`; both buy and sell prices scale by `f` (scarce port = dearer to buy AND better to sell; glut = cheaper both ways). Recovery: stock drifts +1 per good per 10 s toward 100 (both directions). Price feed: send `{k:'prices', p:[[g, buy, sell, stock], …]}` for the docked island's goods on dock change and throttled (≥1 s) on stock change.
4. **Persistence** — idempotent migration: `ALTER TABLE players ADD COLUMN coins INT / cargo TEXT / upgrades TEXT` (JSON). `save()` writes them; `loadForAccount`/`load` read them (defaults: coins 200, cargo {}, upgrades [0,0,0,0,0] for NULL rows). **Save immediately** on buy/sell/upgrade/quest-reward/loot change (spec §11), in addition to the 5 s periodic save.

### WS-B — client UI
**Owns:** `js/shipyard.js` (NEW), `js/questlog.js` (NEW), `js/trade.js`, `index.html`, `js/main.js`

1. **Ship yard panel** — opens when docked (button + key `B`): 5 tracks with level pips, next cost, effect text, Buy button; disabled when not docked / can't afford / maxed. Sends `{t:'upgrade', up}`; reacts to `{k:'upg'}` + snapshot `up` array. Degrade gracefully if `up` missing (show 0s).
2. **Quest log** — key `J` + button: list of Voyage 1–5 from `QUESTS` with status (done / active+progress / locked), rewards. Status from snapshot `q:[qIdx,qProg]`.
3. **Trade panel upgrade** — consume `{k:'prices'}`: show current buy/sell price, trend arrow vs baseline, stock; keep existing buy/sell buttons and dock gating.
4. **HUD** — coins readout if not already present; keep existing XP bar working with the new curve.
5. No new console errors; layout holds at 1280×720. Screenshot-verify via the CDP probe pattern (`.dev/cdp-*.mjs`, headless Edge + SwiftShader).

### WS-C — validation harness
**Owns:** `.dev/m6-progression-test.mjs` (NEW)

Headless multi-bot suite (AGENTS.md: use many bots), own server instance on **port 8907** with `ADMIN_TOKEN` set (pattern: `.dev/m4-combat-test.mjs`, `game/tools/bots/`):
1. XP curve values match `round(100·lv^2.2)`; level-up event fires; cap 50 enforced.
2. Quest chain 0→5: quest 0 via sailing, quest 1 via kills, quest 2 via layer 2, quest 3/4 via admin-spawned serpent/kraken kills (`POST /api/spawn`); rewards (gold, skill unlocks, title) verified.
3. Ship yard: upgrade deducts gold, raises the stat (snapshot `up` + observable effect), rejects when not docked / insufficient gold / maxed.
4. Trading: buy → price rises, sell → price falls, stock recovers over time.
5. **Persistence across restart**: earn coins/cargo/upgrades/quest progress → restart server → rejoin → all retained.
6. M4 regression: the suite must not break the 21 combat checks (coordinator re-runs `.dev/m4-combat-test.mjs` separately).

## API contract (both sides build to this)

- C→S: `{t:'upgrade', up:'hull'|'sails'|'cannons'|'hold'|'crew'}`; existing `{t:'buy',g,q}` / `{t:'sell',g,q}`.
- S→C: `{k:'upg', up, lv, m}`; `{k:'prices', p:[[g,buy,sell,stock],…]}`; existing `{k:'lvl',lv,xp,m}`, `{k:'msg',m}`, `{k:'quest',…}`.
- Snapshot adds `up:[hull,sails,cannons,hold,crew]` (ints, always sent); keeps `co`, `cg`, `dk`, `q`.
- `shared/world.js` exports: `UPGRADES` (array of `{id,name,icon,desc,max}`), `upgradeCost(L)`, `xpToNext(lv)`, `xpForLevel(lv)` (cumulative).

## Ports
- WS-A dev server: **8906**. WS-B smoke server: **8908**. WS-C test server: **8907**. (PORT env var; established pattern.)

## Definition of done (SPEC §13)
Works in the running game with evidence · server validates · tests pass · no new console errors · data configurable not hard-coded · PROGRESS.md updated · committed.