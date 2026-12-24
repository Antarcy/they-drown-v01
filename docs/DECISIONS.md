# THEY DROWN — DECISION RECORDS

Format: D-xxx | date | decision | options compared | rationale | measurements.

## D-001 — Keep the working prototype stack; migrate incrementally
- Date: 2026-12-24
- Context: SPEC.md §2 mandates Vite + TypeScript strict + uWebSockets.js + PostgreSQL/Redis. The existing prototype is plain ES modules (no build step), Node `ws` WebSocket server, SQLite (node:sqlite), no bundler.
- Options: (a) full rewrite to spec stack now; (b) keep prototype, migrate module-by-module with tests; (c) fork new TS client in parallel.
- Decision: **(b) keep and evolve.** SPEC §1.1 says do not start over; audit first, keep what works. The prototype runs and has working FFT ocean, map, server persistence. Rewrite risk is high and would stall visible progress.
- Migration path: introduce TypeScript + Vite for new code (shared zone math first), keep server on Node ws until uWebSockets benchmark justifies swap (M9), SQLite is acceptable until M2+ multiplayer load tests; PostgreSQL when region processes arrive.
- Revisit: at M2 (authoritative server) and M9 (scale) with measurements.

## D-002 — Ocean: keep FFT (WebGPU) as primary, Gerstner fallback already exists
- Date: 2026-12-24
- The client already ships the FFT ocean assets (`assets/ocean/*.wgsl`, spectrum EXR/JPG) from playground #YX6IB8#758, plus a Gerstner sea (`js/sea.js`) used by the legacy path. SPEC §4.2 requires FFT minimum quality + Gerstner WebGL2 fallback. Decision: verify which path the Babylon client actually runs, keep FFT where WebGPU is available, never delete the working water until the replacement is proven side by side.
- License check pending (spec §1.1): verify playground #YX6IB8#758 and Popov72 OceanDemo licenses before shipping; record in CREDITS.md.

## D-004 — Owner directive: the repo's FFT water IS the game's water
- Date: 2026-12-24
- Owner confirmed (repo github.com/Antarcy/they-drown): the water already in the repo — the FFT ocean from playground #YX6IB8#758, inlined as `js/ocean/ocean-demo.js` — is the water to keep. It stays primary on WebGPU and must not be replaced or restyled by fallback-path work.
- Consequence: M1 sky/sea polish (weather.js/sea.js) applies to the WebGL2/Gerstner fallback path and the shared sky dome only; `ocean-demo.js` is off-limits for visual rework. On WebGPU machines the FFT water + its SkyBox remain as-is unless the owner asks otherwise.

## D-005 — Boat physics: analytic Gerstner sampling drives heave/pitch/roll
- Date: 2026-12-24
- Owner directive: "make sure that the boat physic real". GPU FFT displacement is not CPU-samplable, so buoyancy samples the analytic Gerstner surface (`waveY` exported from `js/sea.js`): heave at hull center, pitch from fore/aft height difference, roll from port/starboard difference, with smoothing + damping so the ship rides swells instead of snapping to waves.
- On WebGPU machines the visual water is FFT while physics uses the Gerstner surface; sea states are matched per weather preset so the motion reads correct. If FFT/CPU coupling is ever needed (M9), revisit.

## D-003 — Faction naming conflict between the two spec documents
- Date: 2026-12-24
- SPEC.md §3.5 names: The Drowned Company (teal/bone), The Gilded Crown (navy/gold), The Black Tide (black/crimson).
- SPEC_CLAUSE.md §8 names: The Crown's Wake (navy/gold), The Drowned Company (red/pirate), The Abyssal Choir (teal). The existing prototype and README use the CLAUSE names.
- Decision: keep the prototype's existing three factions (Crown's Wake, Drowned Company, Abyssal Choir) since SPEC §1.1 says keep current names unless SPEC says otherwise, and the CLAUSE document is the more detailed production blueprint. Log for owner confirmation; renaming later is cheap, rework is not.
## D-006 � Password hashing: scrypt (built-in) now, Argon2id at deploy
- Date: 2026-12-24
- SPEC �9.1 asks for Argon2id. Argon2 requires a native module (argon2) or WASM; the project rule is zero-dependency server (only `ws`). Decision: use Node's built-in `crypto.scrypt` (N=2**15, r=8, p=1, 32-byte salt, randomBytes 16 password) for M3 dev. Record: swap to Argon2id (or bcrypt fallback) when the deploy stack (PostgreSQL/Redis, Docker) lands, with a migration that rehashes on next login.

## D-007 � M3 dev mail sink + Discord gating
- Date: 2026-12-24
- No SMTP or Discord credentials exist in dev. Decision: email verification and password-reset tokens are written to `game/dev-mail/*.txt` (and logged) instead of sent; the API shape stays identical so a real mailer can be swapped in. Discord OAuth2 endpoints exist but return 503 `discord-not-configured` unless `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET` env vars are set � honest failure, no fake login. Owner supplies credentials when the public test server is planned.
