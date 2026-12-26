# THEY DROWN — AUDIT (plan step 2)

Audited 2026-12-25 ~20:00–20:45 ET. Auditor: read-only sub-agent (no game code touched).
Live server: `http://localhost:8917/` (PORT env; default 8901). Client: Babylon.js 9.40.0 from CDN, WebGPU engine.
Helpers kept under `game/dev-audit/` (audit-run, measure2/3/4, xss-demo, probe, dbread, dbread2) — committed alongside this audit as reproducible evidence (scanned: no live secrets, localhost-only).

## 1. Executive verdict

It renders and it holds together: join → faction select → sail → docked trade panel → chart map with fog → HUD with wind/zone/quest/skills all work live, and the server is genuinely authoritative (position, damage, money, quests, cooldowns server-computed; probes confirmed clamps and rejection paths). But it is not yet *playable content*: the markets panel crashes on open for everyone, the cold join pulls ~58.5 MB (unpinned CDN + full model preload), there is no day/night cycle, and the water/camera feel items the owner flagged (small ship, weak wake, flat distant water) remain as-is under the freeze. Security-wise the core anti-cheat is solid, but an unsanitized stored name flows into an `innerHTML` sink (inspector, admin table) — demonstrated to inject live DOM elements, though end-to-end script execution was not demonstrated (16-char name cap). Verdict: promising technical skeleton on top of a thin content layer; fix the crash and the join payload before any player-facing milestone.

##  2. Install / run / build

- Node ≥ 22.5 (uses `node:sqlite`; developed on Node 26). Only dep: `ws` (`game/package.json`).
- `cd game && npm install && node server/server.js` — default port **8901**, or `PORT=8917 node server/server.js` (the audited instance runs 8917, pid 6988 at audit time).
- `start.bat` (repo root) or `game/Start-TheyDrown-BabylonC.bat`: start server if not up on 8901, open browser.
- `TheyDrown.exe` (root, 9,728 B) + `tools/launcher/TheyDrown.cs` + `build-launcher.ps1` (csc.exe compile): packaged launcher, same 8901 assumption.
- Admin page: `/admin/` (served from `game/admin/`). Login token: env `DROWN_ADMIN_TOKEN` (or legacy `ADMIN_TOKEN`); **unset → random 48-hex token printed ONCE to server console** + `admin_log`. README's `DROWN-ADMIN-2026` is stale (probed: 403).
- Client needs internet: Babylon core + loaders + materials library from `https://cdn.babylonjs.com/` (unpinned, ~10.4 MB; SPEC §15 wants these pinned/committed — violation).
- No build step. `game/tools/bot.js` ("Finn" patrolling bot) and `tools/test-world.js` (world-math unit tests) exist; bot hardcodes 8901.

## 3. Folder structure

- `game/server/server.js` (48.8 KB, 920 L) — the authority: HTTP static + admin REST, ws game loop (15 Hz), weather Markov, PvE/elite AI, trade, quests, sqlite persistence.
- `game/shared/world.js` — shared world model: M7 1,351 km triangle, 15 corner-weight layers, factions, 13 islands + 10 ports, GOODS/cargo, CANNONS, QUESTS, SKILLS, sail polar, zone math.
- `game/client-babylon-c/` — THE main client (Babylon port "vC"): `index.html` (HUD/overlay markup), `js/main.js` (992 L: boot, join, net, camera, HUD, auto-attack), `js/sea.js` (Gerstner sea, FROZEN), `js/fftsea.js` + `js/ocean/ocean-demo.js` (WebGPU FFT ocean, FROZEN), `js/world.js` (islands GLB 1–12, procedural Crownhold ring harbor, rocks thin-instanced, borders), `js/ships.js` (sloop GLB + procedural fallback, remote ship interp, cannonballs, wake ribbons), `js/map.js` (chart + fog + markets panel), `js/trade.js` (dock buy/sell UI), `js/weather.js` (sky dome shader, lights, fog plane), `js/models.js` (GLB registry), `js/sound.js` (procedural WebAudio), `viewer.html` (model showroom), `assets/` (55 GLB 72.4 MB, ocean textures/shaders ~10 MB).
- `game/admin/index.html` (token-gated player mgmt), `game/admin/spectate.html` (free-view spectator, admin-session-gated).
- `game/tools/` — bot.js, test-world.js. `game/game.db{,-wal,-shm}` — sqlite WAL store (180 KB + 4.1 MB WAL at audit time).
- `game/dev-audit/` — audit helpers + db snapshot (this audit). `game/dev-mail/` — 1 stray merge-probe txt.
- `tools/launcher/` — TheyDrown.cs + cs + ico + build script. `docs/` — SPEC.md (owner directive), DECISIONS.md (freeze rules), PROGRESS.md, AUDIT.md.

##  4. Client/server architecture split

Server owns ALL simulation: sail physics (polar sail table, wind push/leeway, helm gates), 15 Hz tick, zone/sanctuary rules, docking radius, PvE spawns + ship/monster/elite AI, cannon cone/range/reload + damage, loot/XP/levels, quests (reachLayer/kill), skill unlocks + cooldowns, weather (Markov, 25 s step, 1 Hz broadcast), trade prices + cargo cap, persistence (5 s flush + on close). Client is renderer + predictor: local sail/ buoyancy integration with soft reconcile to snapshots (pos lerp 0.12, heading 0.15), remote ships 150 ms buffered, procedural SFX, chart/fog in localStorage.
ws messages client→server: `join{name,faction,token}`, `input{th,ru}` (clamped ±1), `cannon{i}`, `fire{dx,dz,side,cannon}`, `skill{s}`, `auto{on}`, `buy/sell{g,q}`. Server→client: `init{...,tk}` (tk = 64-hex join secret, new names only), `snap` 15 Hz (800 m interest; px/pz/h/sp/hp/loot/coins/cargo/dk/layer/skill-cooldowns), `weath` 1 Hz, `ev` (shot/hit/sink/loot/lvl/zone/sunk/msg/quest/questDone/broadside/repaired/boost/deep) 900 m, `denied{reason}`. HTTP: `/api/login|players|player|adminlog|inventory*` behind `x-admin` session (crypto token, 30 d, in-memory). Rate limits: ws token bucket 20/s burst 40; join 5/min/IP; fire 200 ms gate; 64 KB frame/body caps.

## 5. Feature table

| Feature | Status | Evidence |
|---|---|---|
| Join + per-name token auth | works | probe b1: init w/ 64-hex tk; b2: reuse w/o token → `denied{reason:'token'}`, no init leaked; fresh-name bad faction → fallback 0 |
| Faction cards/select | works | shot 01; init faction echoed; HUD sub line |
| Sailing physics (server-authoritative) | works | snap.sp live; probe b4: th=999 clamped, max sp 8.6 m/s in 6 s (cap 16+ws·0.25); client mirror+reconcile |
| Wind + weather states | works | HUD chip "BREEZE ➤ 10 m/s"/"CALM 6 m/s"; server Markov; sky palette sync (weather.js) |
| HUD name/faction/lv/gold/coords/hp/zone/wind | works | run-1 hud dump: all fields populated; `-1,-737750` spawn at Crown tip |
| Quest tracker "Voyage 1 First Tides" | works | shot 02; server QUESTS[0] reachLayer 1, 50 g reward |
| Hotbar skills 1–5 + locks/cooldowns | partly | bar renders w/ locks (shot 02); server rejects locked (`skill not yours yet`, probe b3); broadside/repair/deep-calls logic code-complete but not exercised live |
| Combat: cannon/auto-attack/cone | partly | code conjoins client+server cone/reload; live valid hits NOT exercised this audit; `fire` abuse probes harmless (b3) |
| Cargo hold + dock-gated trade | works | trade panel live at Company Cove w/ prices (base×priceMod); probe b3: sell-undocked & over-cap & bad-good rejected |
| Chart map + fog of war + arrow | works | shot 05: triangle sea, zone bands, 15-zone legend, scale bar, fog (103 KB persisted), player arrow at Crownhold |
| Markets panel (map) | BROKEN | runtime `TypeError ... reading 'icon'` map.js:337 — `W.FACTIONS[isl.faction]` undefined for trade ports (faction −1); also `g.icon`/`fac.icon` don't exist (GOODS/FACTIONS use name/glyph). Panel never renders (run-1: open=false, 0 cards) |
| Settings glare/shake/volume | works | shot 04; values + localStorage persist; wired to sea/sound |
| Sound | partly | procedural WebAudio (sound.js) + volume wiring; headless = no audio output → not audible, not measured |
| Day/night cycle | MISSING | no time-of-day code anywhere (grep); weather states only |
| Islands (12 GLB + proc. Crownhold) | partly | world.js loads `island-1..12.glb`, Crownhold rebuilt as ring harbor w/ CC0 props, cone fallback; island geometry NOT in any captured frame (camera aims sea) |
| Admin/support entry + page | works | `#admin` hidden w/o `td_admin` localStorage (run-1: display none); `/admin/` login-gated (shot 07); wrong token 403; `admin_log` append-only (31 rows at audit time) |
| Spectator page | works (gated) | shot 08: "Admin session required" until login |
| Server persistence (sqlite WAL) | works | schema code: players(+secret,m7)/inventory/quests/admin_log; db snapshot read: 245 players, quests 1, admin_log 31, probe rows persisted across restarts; ORPHAN legacy tables accounts/identities/sessions/tickets (old schema, unused by current server.js) |
| Launcher (TheyDrown.exe) | partly | exe+source present; assumes 8901; live deploy on 8917 via PORT; README stale |
| PvP / elites / kraken live | not tested | single auditor session; server code paths exist (elites, KILLS, layer spawners) |

## 6. Cheat vectors (ranked; proofs where attempted)

1. **Stored-XSS sink via unsanitized name (HIGH sink / MEDIUM exploitability).** Server stores/broadcasts raw name (probe: `<svg onload=1>` accepted verbatim, tk minted). Victim's ship-inspector renders `best.n` via `innerHTML` (main.js:426-428); admin table does same (`admin/index.html:82`). PROVEN: remote markup parses into live victim DOM (`insp.innerHTML` contained `<b><svg onload="1">`). NOT proven: handler execution — inline-SVG `onload` is inert on insertion and the 16-char cap excludes firing payloads (`<img src=x onerror=…>` needs 20+); recorder-global test fired 0. Fix trivial (textContent / escape).
2. **Unbounded `/api/login` attempts + admin_log flood (MEDIUM).** Probe: 8 wrong tokens → 8×403 instantly, no lockout/backoff; every failure appends to `admin_log` (unbounded growth). Token is 192-bit so brute force impractical; nuisance/disclosure vector remains. No Origin check on ws either (any web page can socket-connect; CSWSH lowered only by token-on-existing-names).
3. **Legacy-name claim (LOW-MED, by design).** A player row without `secret` is claimed by the FIRST joiner (server.js:396-404) — name-squatting window for pre-migration names; logged to admin_log.
4. **Per-IP join limiter ⇒ NAT-wide join DoS (LOW-MED).** 5 joins/min per IP counted for *attempted* joins too (incl. denied); one abusive client behind a shared IP locks out everyone behind it (code + b2).
5. **Shooter-position info leak (LOW).** `shot/hit/sink` events broadcast to ALL players within 900 m incl. name — reveals who fired where (by design? risky in PvPvE).
6. **Sync sqlite on event loop (LOW, soft-DoS).** 5 s per-player flush + adminLog inserts are synchronous `node:sqlite` inside the 15 Hz loop; stalls under load.
7. **NOT present (verified absent):** position/teleport cheats (server integrates from clamped `input`), client-side damage, money/loot edits (server-only coins/loot; trade dock-gated by server-computed `dk`), skill-cooldown bypass (server cds), frame bombs (64 KB cap + bucket), ws-abuse crashes (b3: 11 malformed payloads, server survived, snaps flowed).
8. **Supply-chain/robustness (MED):** unpinned CDN Babylon trio; a CDN compromise/down breaks the game and violates SPEC §15 (pin + commit lockfile).

## 7. Performance numbers (method + caveats)

Environment: headless Edge 159 (`--headless=new`, fresh profile), WGPU backend per perf chip ("WebGPU"); console noise from a force-installed browser extension (steaminventoryhelper/AdSense/GA) appeared in logs — NOT from the game. Numbers characterize this box, not player hardware.
- FPS: **2.9** cold (first ~15 s: asset download + WebGPU pipeline warmup) → **143–144** steady (6-sample `getFps()` + F3 chip). Method: CDP `Runtime.evaluate`.
- Draw calls: **34** (idle horizon view) via `engine._drawCalls._current` (PerfCounter accumulator unwired in BJS 9.40, `average`=0). SceneInstrumentation exposes no drawCalls counter here → per-view value only.
- Scene size: 332 meshes loaded / 24–25 active; 1,305,243 total vertices; 138 materials.
- JS heap: **~101–113 MB** used of 4,192 MB limit (`performance.memory`).
- Download: cold first load **58,514,475 B wire** (sum `Network.loadingFinished`, fresh profile) — includes CDN Babylon 10,407,881 B (babylon.js 9,118,086 + loaders 904,159 + materials 385,636; materials lib looks unused). On-disk client tree **87,375,186 B / 86 files** (GLB 72.4 MB); not all GLBs are fetched (58.5 < 83.3 MB). `preloadAllModels` warms the enemy/monster set BEFORE the ship spawns ⇒ join stall scale.
- Boot: **1,841 ms** navigate→DOM-interactive (CDP poll @250 ms, cold cache); join click→init ack **854 ms**; full world stream adds the preload above.
- Not measured: triangles/frame, audio latency, PvP load, server tick cost under 3k players, headless vs GPU delta.

## 8. Screenshot index (docs/shots/)

- `01-join.png` — join overlay on fresh profile: THEY DROWN title, 3 faction cards, name input, disabled SET SAIL.
- `02-world.png` — world + full HUD after sailing as Crown: name/sub/HP/XP, wind chip, THE SHALLOWS badge, zone toast, quest VOYAGE 1/5, skill bar (1 active, 2–5 locked), Hold 0/20 + ⛁ 200 pills, docked Crownhold trade panel with buy prices, RTS top-down cam, blue sky band.
- `03-world-perfchip.png` — same view, F3 chip on: "144 fps · 25 meshes · WebGPU".
- `04-settings.png` — settings panel: Sea glare 45%, Camera shake, Volume 90%.
- `05-map.png` — chart: triangular sea, colored zone bands, black fog (unexplored), Crownhold label + player arrow, 15-zone legend, 500 km scale bar, zoom/Reveal-all/MARKETS controls.
- `06-markets.png` — map with markets attempt: panel did NOT open (crash, bug §10.1); shows chart + controls only.
- `07-admin.png` — `/admin/`: tokenLogin gate only, no data until authenticated.
- `08-spectate.png` — `/admin/spectate.html`: gated ("Admin session required — log in at /admin/ first").
- `09-horizon-sky.png` — horizon aim (runtime view nudge): blue→haze gradient sky, soft horizon, detailed near water, FLAT REPETITIVE distant strip; no white lines / cone placeholders.

## 9. Top 10 problems (by player impact)

1. **Markets panel crashes on open** (map.js:337; `FACTIONS[-1]` for ports + missing `icon` props). Every player, every map open. Good: guard faction −1, use `glyph`/names, add a render try/catch + empty state.
2. **58.5 MB cold join + preload-before-spawn** (unpinned CDN, all enemy GLBs awaited). Good: pin+localize Babylon, lazy/stream assets, spawn first, warm in background.
3. **XSS sink via name** (inspector + admin innerHTML). Good: sanitize server-side AND render with textContent.
4. **FROZEN — camera/ship scale:** small ship, fixed top-down RTS angle, faint wake in play view (spec-verified in 02). Good (post-freeze): closer chase cam, stronger wake/bow spray.
5. **FROZEN — repetitive flat distant water** (09 horizon strip). Good (post-freeze): distance LOD/detail ramp per spec §Ocean.
6. **No day/night cycle** though 1680–1750 mood is in the spec. Good: server time → sky/light lerp (weather.js already has palettes).
7. **Docs/artifact drift:** README (Three.js, 8901, dead admin token, missing sloop path) vs Babylon client, PORT env, random token; launcher/bot hardcode 8901. Good: one truth doc + env-driven ports.
8. **Map discoverability:** 1,351 km triangle feels like a blank black screen; arrow tiny; broken markets compound navigation. Good: readable zoom-to-player default, quest-waypoint arrow.
9. **Admin auth UX:** random token printed once (console-only) and in-memory sessions die on restart; login endpoint unlimited (§6.2). Good: env token documented, persisted sessions, login backoff.
10. **Join limiter counts denied attempts per IP** → shared-IP lockout griefing (§6.4). Good: count successful joins or per-IP+name pairs.

## 10. Known bugs / weirdnesses

- `map.js:337` TypeError kills markets render (see §9.1); if faction fixed, rows would still show `undefined` for goods (no `icon` field) — two property-name bugs.
- Orphan sqlite tables `accounts/identities/sessions/tickets` (97/97/142/254 rows) from an older server schema; harmless but dead weight; `quests` has 1 row, `inventory` 0.
- F3 perf chip text lags one update tick after toggle (empty on first read, correct after).
- `babylonjs.materials.min.js` loaded but no materials-library usage found → ~0.4 MB dead weight.
- README references `game/client/assets/sloop.glb` (old path); real is `client-babylon-c/assets/sloop.glb`.
- Horizon capture required a bare render-loop restart (stopping the game loop left un-rendered sky) — measurement-method note, not a game bug.
- Extension console noise (steaminventoryhelper/AdSense/GA) pollutes logs on this machine; unrelated to the game.
- `game/dev-mail/` holds a 189 B merge-probe artifact; `cdp-premerge-shot.mjs` targets the deleted join flow (per DECISIONS.md: never commit).
- Weather chip showed CALM right after BREEZE init — state machine stepping works (25 s Markov), not a bug.