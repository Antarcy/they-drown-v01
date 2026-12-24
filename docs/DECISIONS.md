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

## D-003 — Faction naming conflict between the two spec documents
- Date: 2026-12-24
- SPEC.md §3.5 names: The Drowned Company (teal/bone), The Gilded Crown (navy/gold), The Black Tide (black/crimson).
- SPEC_CLAUSE.md §8 names: The Crown's Wake (navy/gold), The Drowned Company (red/pirate), The Abyssal Choir (teal). The existing prototype and README use the CLAUSE names.
- Decision: keep the prototype's existing three factions (Crown's Wake, Drowned Company, Abyssal Choir) since SPEC §1.1 says keep current names unless SPEC says otherwise, and the CLAUSE document is the more detailed production blueprint. Log for owner confirmation; renaming later is cheap, rework is not.