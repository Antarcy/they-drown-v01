# THEY DROWN — M0 Code Audit (docs/AUDIT.md)

Audit date: 2026-12-24. Scope: whole repo (node_modules/.git/_archive skipped).
Method: static reading + live smoke tests (server started, HTTP/WS probed, then stopped).
No game code was modified. Line references are `file:line` at commit `a40cb8d`.

---

## 1. Architecture

**One Node process serves everything on port 8901** (`game/server/server.js:12`):
static files, WebSocket game protocol, and the admin REST API.

| Route | Serves | Evidence |
|---|---|---|
| `/` | `client-babylon-c/index.html` | server.js:223 |
| `/client/*`, `/babylon-c/*` | `game/client-babylon-c/` | server.js:224-225 |
| `/admin/*` | `game/admin/` | server.js:226 |
| `/shared/*` | `game/shared/` (world model shared by server+client) | server.js:227 |
| `/api/*` | admin REST (login, players, player, inventory) | server.js:196-221 |

**Server tick model** — fixed `setInterval` at 15 Hz, `DT = 1/15` (server.js:14, 733).
Each tick: player input integration + wind/wave physics (server.js:643-689), PvE AI
(chase/strafe/orbit, server.js:534-596), hitscan combat with cone/range/reload checks
(server.js:338-393), then per-player interest-filtered snapshot (3×3 grid, 800 m cells,
server.js:706-732). Weather Markov chain broadcast at 1 Hz (server.js:619-635, 736).
Persistence flush every 5 s (server.js:738).

**Persistence** — `node:sqlite` (built-in, WAL mode), tables `players`, `inventory`,
`quests` (server.js:19-24). Falls back to in-memory Maps if sqlite unavailable
(server.js:26-31). DB file: `game/game.db` (gitignored). Live check: 75 player rows present.

**Networking protocol** — JSON over `ws` (`ws@^8.18`, the only dependency, game/package.json):

| Message | Dir | Purpose | Evidence |
|---|---|---|---|
| `join {name,faction}` | C→S | name-only login, loads/creates profile | server.js:242-272 |
| `init` | S→C | id, faction, weather, skill cooldowns | server.js:274-277 |
| `snap` | S→C | 15 Hz full-state: pos/hp/xp/loot/coins/cargo/quest/entities | server.js:714-732 |
| `inp {th,ru}` | C→S | 10 Hz input | main.js:525-529, server.js:286-288 |
| `fire {side,cannon,dx,dz}` | C→S | hitscan shot, server-validated | server.js:337-393 |
| `buy/sell {g,q}` | C→S | docked trade | server.js:451-478 |
| `skill {s}` | C→S | repair/broadside/fullsail | server.js:415-450 |
| `ev` | S→C | kill/loot/level/quest/zone events | server.js:742-747 |
| `weath` | S→C | 1 Hz weather state | server.js:736 |

Rates measured live: snapshots arrive ~13.6 Hz; solo snapshot = 133 bytes (1.8 KB/s).
With ~30 entities in view the snapshot grows to ~4-5 KB → **~65 KB/s per client**,
above the SPEC §8 budget of 20 KB/s.

**Client structure** (`game/client-babylon-c/`): `index.html` (HUD shell, faction
select) + ES modules `js/main.js` (bootstrap, netcode, prediction, HUD), `sea.js`
(Gerstner fallback sea), `fftsea.js` + `ocean/ocean-demo.js` (FFT WebGPU ocean),
`world.js` (islands, thin-instance rocks), `ships.js` (GLB sloops, interpolation,
pooled FX), `weather.js`, `models.js` (asset registry), `sound.js` (procedural
WebAudio), `trade.js`, `map.js` (canvas chart + fog of war). Client predicts movement
locally (main.js:697-742, mirrors server.js:643-689) and interpolates remote ships
with a 150 ms buffer (ships.js:246-253).

**Bot** — `game/tools/bot.js` is a real protocol client (joins, sails waypoints,
engages, retreats); useful for load tests.

## 2. Babylon.js version & ocean path

- Loaded from **unpinned CDN**: `https://cdn.babylonjs.com/babylon.js` plus
  `loaders` and `materialsLibrary` (index.html:166-168). No version pin, no npm,
  no Vite — contradicts SPEC §1 stack table (Babylon.js 9.x via Vite + TypeScript).
  Whatever "latest" is at page-load time gets used; a breaking CDN release breaks
  the game with no recourse.
- **Active ocean path**: WebGPU-first engine bootstrap (main.js:29-38). If
  `engine.getCaps().supportComputeShaders` (main.js:65), the **FFT ocean** runs:
  Popov72 OceanDemo compiled verbatim from playground `#YX6IB8` rev 758 into
  `js/ocean/ocean-demo.js` (146 KB, 3600 lines; WGSL compute shaders are **inlined
  as template strings**, e.g. ocean-demo.js:1748, 1877, 2025-2048), wired by
  `fftsea.js`. The Gerstner plane (`sea.js`, 6 waves) is the **WebGL2 fallback**
  (main.js:73 hides it only when FFT succeeds).
- FFT ocean requires one **local** asset (`assets/ocean/00_noise0.exr`, fftsea.js:17,32)
  and one **remote** asset at runtime: foam mask from `assets.babylonjs.com`
  (ocean-demo.js:1002, 1015). Sky is procedural Preetham (`new SkyBox(true,…)`,
  fftsea.js:27) — the remote HDR path (ocean-demo.js:1349) is dead code.

## 3. What works vs what is fake / client-only

**Works and is server-authoritative** (verified in code): ship physics + wind +
waves (server.js:643-689), combat damage/loot/XP/levels (server.js:340-393),
trade economy with docked/cargo/coin validation (server.js:451-478), quest chain
(server.js:425-436), weather (server.js:619-635), PvE spawning/scaling/AI
(server.js:489-596), sanctuary + reef gates (shared/world.js:151-186), persistence.
HUD values (hp, xp, loot, coins, cargo, quest, skill cooldowns) all come from the
server snapshot (main.js:582-593) — **not** client-faked.

**Fake / client-only / dead:**
- **Skill slot 5 "The Deep Calls" is a no-op**: server `useSkill` only handles
  `s ∈ {2,3,4}` (server.js:415); `SKILLS[5]` has `cd: 0`, desc `'???'`
  (shared/world.js:257). The hotbar shows a lock that can never unlock into
  anything.
- **Admin link visible to every player** (index.html:184) — SPEC §10 says the
  admin entry must never be visible to normal users.
- **Fog of war is localStorage-only** (map.js:14, 43-47) — client-side, trivially
  resettable, not persisted server-side.
- **`?devui` fake-snapshot hook** ships in production code (main.js:855-893):
  injects fake entities/coins without a server.
- The "200" counter from SPEC §1.1 = starting coins (`p.coins = 200`, server.js:260).
- `?q=lite` quality switch exists (models.js:13-14, ships.js:34) but
  `assets/models/lite/` **does not exist** — lite mode silently falls back.
- README is stale: describes the retired Three.js client (`game/client/…`,
  "loads Three.js from a CDN") removed in commit `27b8b3b`; references
  `TheyDrown.exe` which is not in the repo.

## 4. Security holes

1. **No accounts — name IS the identity.** `join` takes any name; joining with an
   existing name loads that player's progress **including the admin flag**
   (server.js:259-269, 275). Anyone can type "SomeAdmin" and inherit their
   account, loot and privileges. No password, no email, no Discord (SPEC §0
   requires real accounts, no anonymous play).
2. **Hardcoded admin token** `DROWN-ADMIN-2026` (server.js:13), printed to the
   console at boot (server.js:749) and published in README. **Verified live**:
   `POST /api/login` with it returns 200 + session; `/api/players` then lists all
   75 players.
3. **Weak session tokens**: `Math.random().toString(36)` (server.js:205) —
   predictable, non-crypto; sessions never expire; stored in localStorage
   (admin/index.html:55).
4. **No rate limiting anywhere** except a 200 ms fire guard (server.js:338).
   `inp`/`buy`/`sell`/`skill` are unbounded; `readBody` accumulates unbounded
   request bodies (server.js:188-194); no `ws` `maxPayload` set; no origin check;
   no HTTPS/WSS; no CSP headers.
5. **SQL injection: none found.** All queries are prepared statements with `?`
   placeholders (server.js:35, 42, 49, 59, 63, 136, 145, 150, 157, 213, 218).
6. **Path traversal: not exploitable.** WHATWG URL parsing normalizes `../`
   before the handler sees it; verified live: literal and `%2e%2e` traversal
   attempts both return 404.
7. **Client-trusted values**: `side/cannon/dx/dz` are client-sent but
   server-validated (cone, range, reload, server.js:341-346); positions are
   server-simulated from input, never accepted from clients. This part is sound.
8. Minor: `.db` MIME registered (server.js:185) though `game.db` is unreachable
   via routes; `p.admin` flag echoed to client in `init` (server.js:275).

## 5. Performance facts (static + measured)

**Download size (on disk, `game/client-babylon-c/`):**
- JS total: 282 KB (11 files; ocean-demo.js alone is 146 KB).
- Assets total: **83.9 MB** — `assets/models/full/` 70.1 MB (42 GLB),
  `assets/ocean/` 11.1 MB (18 files), `assets/sloop.glb` 3.3 MB.
- **Boot preload before the socket even opens: 24.6 MB** — `preloadSloop` +
  `preloadAllModels` for 10 TY models + sloop (main.js:549, ships.js:549-554),
  awaited before `connect()`. Plus unpinned CDN scripts and the 1.05 MB noise
  EXR + 4.4 MB remote foam PNG. SPEC §8 budget: "first playable in <30 MB" —
  already exceeded by the preload alone.
- **~10.4 MB of dead ocean assets**: `ocean0-3.jpg`, `foam1.jpg`,
  `environmentSpecular.env`, `oceanDemo.hdr`, `qwantani_1k.hdr`,
  `waterFoam_circular_mask.png`, and all 9 `.wgsl` files are never referenced
  (shaders are inlined; only `00_noise0.exr` is fetched, fftsea.js:32).

**Tick / snapshots:** 15 Hz tick (server.js:733). Measured solo: 133 B/snap,
1.8 KB/s. Estimated 30-entity snapshot ≈ 4-5 KB → ~65 KB/s/client (SPEC budget
20 KB/s). Snapshots are full-state JSON, no deltas, no binary protocol.

**CPU shape:** the tick is **O(N²)** — for every player it loops every player and
every PvE ship (server.js:711-732); `broadcastEv` is O(N) per event
(server.js:742-747). Fine for a handful of bots; will not reach the README's
"3000+ players" claim, let alone SPEC's 10,000.

**Draw-call-heavy patterns:**
- Good: rocks and foam rings are thin instances, one draw call each
  (client world.js:59-79); shots/flash/puff/splash are pooled (ships.js:508-548).
- Bad: every remote ship clones a full high-poly GLB hierarchy (models.js:99-107,
  ships.js:120-140) — each GLB has many meshes, no cross-ship instancing, no LOD;
  plus per-ship name-tag `DynamicTexture` plane + 2 HP-bar planes + wake ribbon
  (ships.js:264-300, 302-375). 20 ships in view ≈ hundreds of draw calls.
- FFT ocean adds: 3 ocean meshes (near/mid/far), a depth-renderer RTT pass, and a
  reflection-probe cube texture refreshed on weather change (ocean-demo.js:1345,
  fftsea.js:67-68).
- FPS/draw calls/memory were **not measured** (no browser run in this audit);
  SPEC §1.1 asks for them — follow up with a CDP/perf-chip capture (F3 chip
  exists, main.js:831-838).

## 6. Contradictions with docs/SPEC.md (+ proposed migration)

| # | SPEC says | Code does | Proposed migration |
|---|---|---|---|
| 1 | §1: Babylon 9.x, Vite, TypeScript, uWebSockets.js, PostgreSQL+Redis, HTTPS | Unpinned CDN babylon.js, plain JS, `ws`, `node:sqlite`, HTTP only | Pin CDN version immediately; adopt Vite+TS incrementally (M1); keep SQLite until M3 scale work; record in DECISIONS.md |
| 2 | §3.5: Drowned Company (teal/bone), Gilded Crown (navy/gold), Black Tide (black/crimson) | Crown's Wake (blue/gold), Drowned Company (dark red), Abyssal Choir (teal) — shared/world.js:55-59 | SPEC §1.1.3 says keep names "unless this spec says otherwise" — it does. Decision needed: rename code to SPEC, or amend SPEC. One-line change in shared/world.js + HUD strings |
| 3 | §3.1: SIDE=48000, R≈27713, barycentric `zoneAt`, 8 layers | R=7800 (shared/world.js:3), 4 depth bands by `triDist` (world.js:216-240), rounded corners CR=500 (client world.js:113), sanctuary+reef gates instead of level bands | Scale `MAP.R` and extend LAYERS to 8 — constants are shared, single change point; re-tune island/port positions |
| 4 | §6.4: level cap 50, XP = 100·lv^2.2 | Cap 30 (server.js:397), XP = 100·lv² (shared/world.js:142) | Change two constants; re-tune PvE scaling divisor (server.js:505) |
| 5 | §0: email/Discord accounts, no anonymous play | Name-only guest access | M3 per SPEC §12; until then at least block name reuse/takeover (issue #1 below) |
| 6 | §8: 10,000 players, 20 Hz sim / 10 Hz snapshots, binary protocol | 15 Hz JSON, single process, O(N²) | M4+; interim: delta snapshots + spatial hash |
| 7 | §10: admin entry never visible to normal users | Always-visible admin link (index.html:184) | Hide link unless `init.admin` is true (server already sends `m.admin`, main.js:557) |
| 8 | §2: repo layout `/client /server /api /admin /shared /tools /experiments`, tests | `game/` prefix, no `/api` dir, no tests, `.dev/` scratch | Cosmetic; adopt SPEC layout at M1 or amend SPEC |
| 9 | §6.2: skills unlock by level | Skills unlock by quest index (server.js:425-436) | Consistent with SPEC quest list; keep, note in DECISIONS.md |
| 10 | §1.1: audit includes FPS/draw calls/memory | Not measured here | Capture via F3 chip / CDP in next session |

## 7. License notes

- **Sloop model**: README credits a Sea-of-Thieves sloop, Sketchfab
  `7439137afa934b89832932cfc8f58d0b`, **CC-BY J.D.Productions** (ships.js:7-9
  comment). But commit `27b8b3b` calls the committed `sloop.glb` "CC0" —
  **contradiction**, and the committed 3.3 MB file's provenance is unverified.
- **41 model GLBs**: models.js:16 comment claims "Real mint.gg CC0 filenames" —
  mint.gg provenance/license unverified; no `CREDITS.md` exists (SPEC §4.2
  requires one and forbids shipping unverified-licence assets).
- **Ocean demo**: compiled verbatim from Babylon playground `#YX6IB8` rev 758
  (Popov72 OceanDemo) — playground snippet licence unverified. Runtime fetches
  `assets.babylonjs.com` foam mask (ocean-demo.js:1002); dead-code remote HDR
  from popov72.github.io (ocean-demo.js:1349). `qwantani_1k.hdr` (Poly Haven,
  CC0) is present but unused.
- Babylon.js itself: Apache-2.0 via CDN — fine, but unpinned (see §2).

## 8. Asset reference check (index.html → disk)

- `/babylon-c/js/main.js` ✓ exists; all 10 `js/*.js` imports ✓ resolve.
- All 41 `ASSET_CATEGORIES` GLB names (models.js:19-36) ✓ exist in
  `assets/models/full/`; all 10 `TY_MODELS` (ships.js:85-96) ✓; `sloop.glb` ✓
  in both lookup roots (ships.js:38).
- `assets/ocean/00_noise0.exr` ✓ exists and is fetched (fftsea.js:32).
- **Broken/missing**: `assets/models/lite/` (referenced by `?q=lite`, never
  generated); remote foam PNG has no local fallback; README's `game/client/…`
  paths and `TheyDrown.exe` point at things that don't exist.

## 9. Top 10 prioritized issues

1. **Account takeover by name** — joining with an existing name loads that
   player's progress and admin flag (server.js:259-269). Fix: session tokens or
   at minimum refuse re-join of a name with `admin=1` / require a challenge.
2. **Hardcoded admin token** in source, README and boot log (server.js:13, 749);
   verified working. Fix: env-only secret, rotate, log nothing.
3. **No rate limiting / unbounded payloads** (server.js:188-194, no ws
   maxPayload) — trivial DoS. Fix: per-connection message budgets + body caps.
4. **24.6 MB blocking GLB preload before connect** + unpinned CDN scripts —
   breaks SPEC §8's 30 MB first-playable budget. Fix: lazy-load per TY on first
   sight, keep only sloop preloaded; pin CDN version.
5. **70 MB full-quality model pack, no lite pack** despite `?q=lite` support —
   fix: generate `assets/models/lite/` or drop the switch.
6. **O(N²) tick + full-state JSON snapshots at 15 Hz** (~65 KB/s per client at
   30 entities) — blocks the 3000-player claim. Fix: spatial hash + deltas.
7. **Skill slot 5 is fake** (server.js:415 ignores it) — remove from hotbar or
   implement; SPEC §1.1 lists it as a real skill.
8. **Admin link visible to all users** (index.html:184) — SPEC §10 violation;
   gate on `init.admin`.
9. **SPEC contradictions unrecorded** (factions, map size, level cap, stack) and
   no `docs/DECISIONS.md`/`PROGRESS.md` — SPEC §1.2/§14 require them.
10. **License provenance unverified** (mint.gg "CC0", SoT sloop CC-BY vs CC0
    conflict, playground ocean demo, no CREDITS.md) — SPEC §4.2 forbids shipping
    unverified assets.

---
*Audit performed without modifying game code. Live tests: server booted, static
serving + traversal + admin API + WS snapshot bandwidth probed, server stopped.*