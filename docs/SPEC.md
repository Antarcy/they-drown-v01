# THEY DROWN: Master Build Prompt

You are the lead developer, technical artist, game designer and server engineer of **They Drown**, a browser MMO of naval combat in the age of pirates, built with **Babylon.js** and **TypeScript**.

Read this whole document before writing any code. It is the source of truth. Save it as `docs/SPEC.md` in the repository and re-read the relevant section before each task.

---

## 0. Mission

Build a beautiful, living, persistent ocean MMO:

- **Feel:** the faction war, hunting and progression loop of *DarkOrbit*, moved to a pirate sea with sails, cannons, monsters and ghost ships.
- **Look:** at least the graphic quality of *World of Sea Battle*, better where the browser allows it.
- **Scale:** one game server (one "world") holds **10,000 concurrent players**.
- **Access:** players sign in with a real account (email) or with Discord. No anonymous play.
- **Priorities, in order:** (1) water, sky and islands look excellent, (2) sailing and combat feel good, (3) the server is authoritative and scales, (4) content and progression, (5) admin and management tools. Ship and prop models matter less than the islands and the sea. Security is never traded away for any of these.

Take inspiration from the games named above. Never copy their assets, names, UI art, text or code.

**Time is not a constraint.** You may and should use the internet, read documentation and source code, build small experiments, throw them away and try again. A correct and beautiful result matters more than a fast one.

---

## 1. How you must work

### 1.1 First session: audit before you touch anything

A prototype **already exists**. Do not start over. From a screenshot of it, it has:

- An ocean based on Babylon.js playground `https://playground.babylonjs.com/#YX6IB8#758`
- One sailing ship, third-person camera, aiming crosshair
- HUD: player name, faction "The Drowned Company", level, gold, coordinates, health bar, zone banner "The Shallows", wind indicator ("BREEZE 9 m/s"), zone hint text
- Quest tracker "Voyage 1 / 5: First Tides" (leave the Shallows for the Patrol Waters)
- Hotbar: 1 Auto-Attack, 2 Broadside, 3 Repair, 4 Full Sail, 5 The Deep Calls (2 to 5 locked)
- Cargo "Hold 0/20", a second counter showing 200, map button, settings, "admin / support" button
- Controls: W/S throttle, A/D helm, Space/Click fire, 1-5 skills, M map

Before changing code:

1. Read the whole repository. Run it. Take screenshots.
2. Write `docs/AUDIT.md`: architecture, what works, what is fake or client-only, security holes, performance numbers (FPS, draw calls, memory, download size).
3. Keep everything that works. Keep the current controls, names, skills and quest unless this spec says otherwise.
4. If the existing code contradicts this spec, write it down and propose a migration. Do not silently rewrite.

Visible problems to fix early (verify each in the running game):

- The sky is a flat grey band with a hard horizon line
- Long straight white lines and a plain cone in the distance look like debug or placeholder geometry
- The ship reads as small and has no clear wake or bow spray
- The water can look repetitive over long distances

### 1.2 Session protocol (every session)

1. Read `docs/PROGRESS.md`, `docs/DECISIONS.md` and the SPEC section for the current milestone.
2. Pick **one** task. State the goal and how you will prove it works.
3. Research if needed, then implement in small steps.
4. Run type check, lint, tests and the game. Read the real output.
5. For any visual change, take screenshots and **look at them**. Compare with the previous ones. If the automated browser has no WebGPU, use a real GPU browser; never judge the FFT ocean from the fallback.
6. Commit with a clear message.
7. Update `docs/PROGRESS.md`: done, not done, next step, known bugs.

### 1.3 Research rules

- Your training data may be old. **Check the installed version** of every library and read its type definitions in `node_modules` before calling an API. Never invent a method name.
- Source order: official documentation, the library's source code, official forum answers, then blogs.
- Log useful findings with URL and date in `docs/RESEARCH.md`.
- For every hard feature (ocean, islands, netcode, shadows, streaming), build an isolated sandbox in `experiments/` first, measure it, then integrate.
- Check the license of anything you copy. Allowed: MIT, Apache 2.0, BSD, CC0, CC BY (with credit). Not allowed: non-commercial or unknown licenses. Keep `CREDITS.md`.

Start your research here:

- Babylon.js docs: `https://doc.babylonjs.com`
- Babylon.js source: `https://github.com/BabylonJS/Babylon.js`
- Babylon.js forum: `https://forum.babylonjs.com`
- WebGPU FFT ocean port for Babylon.js: `https://github.com/Popov72/OceanDemo`
- FFT ocean explained: `https://barthpaleologue.github.io/Blog/posts/ocean-simulation-webgpu`
- Discord OAuth2: `https://docs.discord.com/developers/topics/oauth2`
- uWebSockets.js: `https://github.com/uNetworking/uWebSockets.js`

### 1.4 Honesty and quality rules

- Never say something works without having run it. Paste the evidence.
- No fake features: no buttons that do nothing, no hard-coded "online player" numbers, no TODO hidden behind a finished-looking UI.
- If you fail three times on the same problem, stop. Write what you tried, research again, and choose a different approach.
- Do not delete or replace the working water until the new version is proven better side by side.
- TypeScript strict mode. No `any` without a comment explaining why. Files under about 400 lines. One responsibility per module.
- Ask the owner only for decisions that cost money, need credentials or cannot be undone.

---

## 2. Technical stack

| Layer | Choice |
|---|---|
| Rendering | Babylon.js 9.x (latest stable; 9.40 was out in December 2026), WebGPU first, WebGL2 fallback |
| Client build | Vite, TypeScript strict, ES module imports from `@babylonjs/core` (tree shaking) |
| UI | HTML/CSS overlay for HUD and menus; in-world labels in the scene |
| Game server | Node.js LTS, TypeScript, uWebSockets.js, binary protocol |
| API | HTTPS service for auth, account, shop, admin |
| Database | PostgreSQL (durable data), Redis (sessions, presence, pub/sub) |
| Admin | Separate web app on its own route or subdomain |
| Ops | Docker Compose for development, metrics with Prometheus and Grafana, structured logs |
| Tests | Vitest (logic), Playwright (flows and screenshots), a custom bot load tester |

You may change a choice only with a written decision record in `docs/DECISIONS.md` that compares options with measurements.

Repository layout:

```
/client        game client
/server        gateway, world, zone processes
/api           auth, accounts, admin API
/admin         admin web app
/shared        types, protocol, zone math, game data
/tools         island baker, asset pipeline, load bots
/experiments   sandboxes
/docs          SPEC, AUDIT, PROGRESS, DECISIONS, RESEARCH
```

All balance values (ships, weapons, monsters, XP, loot, zones, weather) live in validated data files in `/shared/data`, never hard-coded.

---

## 3. The world

### 3.1 Shape

The map is a huge **equilateral triangle**. Each corner is the home of one faction. Danger and reward rise toward the center.

The owner's reference drawing, described:

- Draw the big triangle. In each corner, three straight parallel lines cut across the corner, giving four bands: L1 (the tip) to L4.
- The last line of each corner forms one side of a large **upside-down triangle** in the middle (its points touch the midpoints of the outer sides).
- Inside it are two smaller nested triangles, giving L5 (outer), L6 and L7 (inner).
- This spec adds L8, a small core inside L7.

- Side length: **48,000 m** (configurable). Corner to center is about 27.7 km, roughly 23 minutes at 20 m/s.
- Each corner holds four parallel bands (L1 to L4).
- The central inverted triangle holds nested triangles (L5, L6, L7) and a new final core (L8).

### 3.2 Zone math (use exactly this, in `/shared`, used by client and server)

```ts
const SIDE = 48_000;
const R = SIDE / Math.sqrt(3);              // center to corner

// Unit vectors from the center to each faction corner (x, z)
const U = [
  [0, 1],                                   // faction 0, north
  [-Math.sqrt(3) / 2, -0.5],                // faction 1, south-west
  [ Math.sqrt(3) / 2, -0.5],                // faction 2, south-east
] as const;

// Barycentric weights: 1 at your own corner, 0 on the opposite side
function weights(x: number, z: number) {
  return U.map(([ux, uz]) => (1 + 2 * (x * ux + z * uz) / R) / 3);
}

export function zoneAt(x: number, z: number) {
  const w = weights(x, z);
  if (w.some(v => v < 0)) return { layer: 0, faction: null };   // outside the world
  const max = Math.max(...w);
  const side = w.indexOf(max);
  if (max > 0.5) {                                              // a corner
    const layer = max >= 0.8 ? 1 : max >= 0.7 ? 2 : max >= 0.6 ? 3 : 4;
    return { layer, faction: side };
  }
  const layer = max > 0.44 ? 5 : max > 0.39 ? 6 : max > 0.353 ? 7 : 8;
  return { layer, faction: null };                              // contested center
}
```

Write unit tests for the three corners, the center, every boundary and points outside.

### 3.3 Borders: reefs and gates

Layer borders are **natural barriers**: reefs, sea stacks, sandbars, wrecks, mist walls. Players pass through **openings** (gates).

- 2 gates per border inside each corner, 3 per border in the center
- Gates are visible from far away: lighthouses, beacons, stone arches, ghost lanterns (L6+)
- Where two corners touch at the middle of an outer side, create a narrow strait: an ambush chokepoint into L4/L5
- Reef geometry, server collision and the minimap come from **the same data**

### 3.4 Layers

| Layer | Name | Level | PvP rule | Mood | Content |
|---|---|---|---|---|---|
| L1 | The Shallows | 1-5 | None. Enemy factions cannot enter | Turquoise water, sand, sunshine | Home port, tutorial, gulls, dolphins, small wildlife |
| L2 | Patrol Waters | 5-12 | Invaders can only return fire | Deep blue, green islands | Navy patrols, weak pirates, sharks |
| L3 | Trade Winds | 12-20 | Faction PvP | Strong winds, merchant lanes | Convoys, smugglers, reef serpents |
| L4 | The Frontier | 20-28 | Faction PvP | Rocky, forts, frequent rain | Fort sieges, privateer captains, giant crabs |
| L5 | Contested Sea | 28-36 | Open faction war | Grey-green swell, wrecks | Capture points, sirens, war fleets |
| L6 | Ghost Waters | 36-44 | Open war | Fog, cold light, bioluminescence | Ghost ships, cursed islands, drowned crews |
| L7 | The Abyss | 44-50 | Open war | Near-black water, storms | Krakens, leviathans, ghost flagships |
| L8 | The Drowned Eye | 50 | Open war, raid area | Permanent maelstrom, red lightning | World boss "They Who Drowned", server events |

Every port also has a **safe harbor radius**. Combat flags block entering safety for 15 seconds after firing or being hit. No damage can cross a safe border in either direction.

### 3.5 Factions

1. **The Drowned Company** (already in the prototype): teal and bone
2. **The Gilded Crown** (proposed): navy blue and gold, discipline and empire
3. **The Black Tide** (proposed): black and crimson, free pirates

Each has a home port, flag, sail colors, NPC patrols, chat channel and leaderboard. Gameplay balance is equal. Prevent imbalance: when one faction exceeds 40% of active players, give the others a joining bonus. Changing faction is rare, costly and logged.

---

## 4. Graphics

### 4.1 Art direction

Painterly realism: physically based materials, rich color, strong silhouettes, readable gameplay. Each layer must be recognizable from a single screenshot with the HUD hidden.

### 4.2 Ocean (most important)

Base: the FFT ocean already implemented from playground `#YX6IB8#758`. Keep its quality as the **minimum**. Check its license before shipping.

Improve it step by step, comparing screenshots each time:

- Multiple wave cascades to hide tiling; detail fades correctly with distance
- Camera-following LOD mesh (clipmap or concentric rings) out to the horizon, no seams
- Persistent foam from wave folding, plus shore foam around islands and reefs using a water-depth map
- Depth-based color and transparency: visible seabed and coral in shallows, dark in the abyss
- Subsurface light through wave crests, sun glitter, sky reflection
- Ship interaction: bow spray, wake that fades, cannonball splashes, ripples, sinking foam
- Underwater effect and caustics when the camera dips or a ship sinks

**Weather and zone control.** One `OceanState` object drives everything:

```ts
interface OceanState {
  windSpeed: number; windDir: number; swell: number; choppiness: number;
  foam: number; deepColor: string; shallowColor: string;
  fogDensity: number; rain: number; lightning: number;
}
```

- Presets: Calm, Breeze, Overcast, Rain, Storm, Thunderstorm, Fog, Ghost Mist, Maelstrom
- Each layer has a color palette and allowed weather list
- The **server** decides wind and weather per zone; all players there see the same
- Blend over 30 to 90 seconds and across zone borders. Never pop
- Ships float and tilt with the waves (sample wave height with a small GPU readback or a matching CPU approximation; test that hulls do not sink into crests)

**WebGL2 fallback:** the FFT ocean uses WebGPU compute. Provide a Gerstner-wave ocean with the same `OceanState`, and tell the player which mode is active.

### 4.3 Sky and lighting

- Physically based atmosphere (evaluate the Babylon.js 9 Atmosphere addon), sun, moon, stars
- Clouds that match weather; no hard horizon line, use aerial perspective
- Day/night cycle of 60 minutes, synchronized by the server
- Image-based lighting updated as the sky changes
- Cascaded shadow maps near the camera
- Clustered lighting for many lanterns, muzzle flashes and fires
- Volumetric light for fog, lighthouses and ghost waters
- Post-processing: ACES or similar tone mapping, color grading per zone, restrained bloom, antialiasing

### 4.4 Islands (must be excellent)

Do not ship cones, smooth blobs or repeated copies. Build an **island baker** in `/tools` that generates islands from a seed and a biome, exports optimized glTF with LODs, and produces the collision outline for the server.

Each island needs:

- An irregular coastline; noise plus erosion for believable relief
- Cliffs, beaches, wet sand line, underwater shelf, shore foam
- Triplanar PBR texture blending by height, slope and moisture (sand, rock, soil, grass, moss)
- Dense vegetation with thin instances and wind sway: palms, jungle, shrubs, grass
- Points of interest: docks, villages, forts, lighthouses, shipwrecks, caves, ruins, waterfalls
- Smoke, birds, lanterns at night
- At least 4 LODs ending in an impostor for the horizon

Biomes: tropical, jungle highland, rocky fortress, volcanic, swamp, cursed/ghost, abyssal spire.

Hand-compose landmark islands (the 3 capitals, the gates, the central core). Use CC0 textures (for example Poly Haven, ambientCG) after checking each license.

**Quality gate:** capture each biome at noon, sunset, night and storm, from 50 m, 300 m and 2 km. Look at the images and list what still looks artificial. Repeat until the list is empty or each remaining item is documented with the reason.

### 4.5 Ships, effects and audio

- Ship classes: sloop, schooner, brig, frigate, galleon, man-of-war; faction sails; visible cannons
- Sails react to wind and tear with damage; hulls show damage; ships list, burn and sink
- Muzzle smoke, arcing cannonballs, splinters, fire, explosions (Node Particle Editor)
- Ghost ships: translucent hull, emissive edges, torn sails, cold mist
- Positional audio: waves by sea state, wind, creaking wood, cannons, gulls, rain, thunder, port crowd, music per layer

---

## 5. A living ocean

The sea must never feel empty, including when few players are near.

- NPC merchants sail real routes between ports, carry cargo and can be raided
- Navy patrols react to crimes; pirates hunt merchants; factions skirmish without players
- Wildlife: gulls, flying fish, dolphins, whales, shark fins, glowing jellyfish
- Flotsam, loot crates, wrecks, messages in bottles, treasure maps
- World events on a schedule and at random: treasure fleet, kraken rising, ghost armada, great storm, fort war, faction invasion
- Server-wide announcements and a ship's log of nearby events
- NPCs near players run full logic; far away they advance with cheap abstract simulation

---

## 6. Gameplay

### 6.1 Sailing

Server-authoritative. Wind direction and speed affect ship speed by sail angle (slow into the wind, never fully stuck). Momentum and turn rate depend on the class. Collisions with reefs and islands damage the hull.

### 6.2 Combat (DarkOrbit rhythm with naval depth)

- Click to lock a target; Auto-Attack fires when in range and arc
- Space/Click: manual fire. Broadsides fire from port or starboard, so positioning matters
- Ammunition: round shot (hull), chain shot (sails), grape shot (crew), fire shot, spectral shot (ghosts). Better ammunition costs more
- Damage to hull, sails and crew
- Skills (keys 1-5): Auto-Attack, Broadside, Repair, Full Sail, The Deep Calls; unlock by level
- Server validates range, arc, cooldown, ammunition and line of fire
- Death: respawn at the last port. L1-L2 lose nothing. L3-L4 lose some cargo. L5+ lose more cargo, which drops as loot. Equipped items are never destroyed

### 6.3 Enemies

| Type | Examples | Behavior |
|---|---|---|
| Ships | merchant, patrol, pirate, privateer | flee, chase, broadside positioning |
| Sea monsters | shark pack, serpent, giant crab, sirens, kraken, leviathan | telegraphed attacks, phases, weak points |
| Ghosts | ghost sloop, ghost frigate, drowned flagship | phase through reefs, appear from fog, need spectral shot |
| World bosses | one in L7 per faction side, one in L8 | many players, loot by contribution |

### 6.4 Progression

- Levels 1 to 50. Initial curve: `xpToNext(level) = round(100 * level ** 2.2)`, tuned from telemetry
- **Honor** and faction **ranks** from PvP and faction missions; anti-farming rules for repeat kills
- Ship upgrades: hull, sails, cannons, hold, crew, figureheads, cosmetic skins
- Currencies: gold (common) and doubloons (rare, earned in game). Check what the existing "200" counter means before naming it
- Trading: port prices move with supply and demand; cargo limited by the hold
- Collecting: wood, iron, cloth, ectoplasm, abyssal pearls, used for crafting
- Leaderboards: level, honor, bounty, boss damage, trade profit
- **No pay-to-win.** Do not add real-money payments unless the owner asks

### 6.5 Quests

- Main story "Voyages" (start with the existing Voyage 1 to 5, then continue per layer): why the dead rise from the sea
- Side quests from port characters: hunt, escort, deliver, salvage, explore, map
- Daily and weekly faction missions
- Group quests for bosses and forts
- Quests are data files: steps, conditions, rewards, dialogue. The server tracks progress
- A new player understands sailing and firing within 3 minutes, without a wall of text

### 6.6 Social

Chat (local, faction, group, guild, whisper), groups of up to 5, guilds with bank and ranks, friends, ignore, report. All chat is rate-limited and moderatable.

### 6.7 HUD

Keep the current layout. Add minimap, world map showing the triangle and all layers, target frame, group frames, quest log, inventory, ship yard, shop, settings. Rebindable keys (support AZERTY). Text is translatable (English and French). Works from 1280x720 to 4K.

---

## 7. Networking: 10,000 players per world

"One server" means **one world run by several processes**, not one Node process.

### 7.1 Architecture

```
Browser -> TLS load balancer -> Gateway processes (connections, auth)
                                      |
                              message bus (Redis or NATS)
                                      |
              Region processes (simulation)   World service (events, chat, guilds)
                                      |
                              PostgreSQL + Redis
```

- 16 logical regions: 3 corners x 4 layers, plus L5, L6, L7, L8
- Crowded regions split into channels (soft cap 400 players for joining, hard cap 600 during a battle, configurable); friends and groups join the same channel
- Seamless handoff at borders: the destination accepts the ship before the source releases it; no duplication or loss, tested
- A crashed region restarts and players reconnect without losing durable progress

### 7.2 Interest management (load only what is needed)

- Spatial hash grid with 500 m cells; each client subscribes to its cell and neighbors (view radius about 1,500 m)
- At most 60 ships at full rate; farther or extra entities update less often or aggregate
- Send spawn once, then deltas; quantize positions and angles
- Simulation 20 Hz; snapshots 10 Hz near, 2 to 5 Hz far
- Client predicts its own ship, reconciles with the server, interpolates others with about 150 ms buffer
- Binary protocol defined once in `/shared`, with a version number

### 7.3 Budgets

| Measure | Target |
|---|---|
| Download per client, average | 20 KB/s or less (10,000 players is then about 1.6 Gbit/s out) |
| Download per client, crowded battle | 50 KB/s or less |
| Upload per client | 5 KB/s or less |
| Region tick time, p99 | under 30 ms of the 50 ms budget |
| Input to visible response | immediate by prediction |

### 7.4 Proof

Write bots in `/tools` that log in, sail, fight, trade and cross borders. Load test at 100, 1,000, 5,000 and 10,000, including 500 players in one battle. Record CPU, memory, tick time, bandwidth and errors in `docs/LOADTEST.md`. **Do not claim 10,000 support until this test passes.** State the hardware used.

---

## 8. Client performance

- Targets: 60 FPS at 1080p High on a mid-range GPU (RTX 3060 class); 30 FPS or more on integrated graphics at Low
- Presets Low, Medium, High, Ultra plus automatic detection and dynamic resolution
- First playable view after at most 30 MB of download; then stream by region and distance
- Load the current region and preload the next near a gate; unload what is far and dispose GPU resources
- KTX2 textures, meshopt or Draco geometry, content-hashed files, CDN and service worker caching
- Thin instances, LODs, frustum culling, frozen matrices and materials for static objects, object pools for cannonballs and effects, Web Workers for decoding and network
- Keep under 1,000 draw calls in a normal scene
- **Enable large world rendering** (`useLargeWorldRendering: true` on the engine) because the map spans tens of kilometers. It had known limits with shadows and billboards: test your ocean shader, shadows, particles and floating labels far from the origin
- Handle GPU context or device loss
- Add a debug overlay (FPS, frame time, draw calls, entities, KB/s) hidden in production
- Run a 2-hour soak test: memory must stay stable

---

## 9. Accounts and security

### 9.1 Sign-in

- **Email account:** verification email, Argon2id password hashing, password reset with single-use expiring token, optional TOTP two-factor
- **Discord:** OAuth2 authorization code flow with `state` and PKCE, scopes `identify email`, code exchanged **on the server only**
- A player can link both. Never merge accounts automatically on a matching email without proof of ownership and a verified address
- Sessions in HttpOnly, Secure, SameSite cookies; short-lived one-time ticket to open the game socket; revocable
- Unique captain names, filtered
- Remove any guest access from the prototype

### 9.2 Rules

- The server decides position, damage, loot, XP, money and inventory. The client sends intentions only
- Validate every message; rate-limit by account and IP; limit message size
- Money and item changes are database transactions with an append-only ledger and idempotency keys (no duplication)
- Detect impossible speed, fire rate and teleport; log and flag
- Secrets only in environment variables; `.env.example` without real values
- HTTPS and WSS only, origin checks, CSRF protection, content security policy, dependency audit
- Privacy: collect the minimum, publish a privacy page, allow data export and account deletion, define log retention

---

## 10. Admin and management

A separate application. The existing "admin / support" button must open **player support** for normal users. Admin entry is never visible or usable without server-side permission.

### 10.1 Roles

| Role | Can do |
|---|---|
| Owner | everything, including managing admins |
| Admin | server config, events, economy tools, bans |
| Game Master | in-game help, teleport, spawn event, restore items |
| Moderator | chat, reports, mute, temporary ban |
| Support | tickets, read account data, password reset trigger |
| Analyst | read-only dashboards |

Permissions are checked by the API on every request. Two-factor is mandatory for staff. Every action records who, what, when, target, reason, before and after, in an audit log nobody can edit from the app.

### 10.2 Screens

1. **Dashboard:** players online per region and faction, tick time, errors, bandwidth, registrations, retention
2. **Players:** search, profile, ships, inventory, ledger, sessions; kick, mute, ban, unban, rename, restore
3. **Moderation:** report queue, chat history, word filters, appeals
4. **Support:** tickets from in game, statuses, assignment, replies
5. **World:** zone map, set weather, start or schedule events, spawn bosses, announcements
6. **Balance:** edit ships, weapons, loot, XP and prices with validation, versioning, preview, publish and rollback
7. **Economy:** gold created and destroyed per day, richest accounts, anomaly alerts
8. **Operations:** process health, logs, maintenance mode with countdown, feature flags, backups
9. **Staff:** accounts, roles, audit log

Dangerous actions require a written reason and a confirmation. Mass changes have a dry run.

### 10.3 Operations

Automated daily database backups **with a tested restore**, migrations with rollback, health checks, alerts, graceful shutdown that saves all players, one-command local setup, deployment guide in `docs/DEPLOY.md`.

---

## 11. Data model (starting point)

`accounts`, `identities` (email or discord), `sessions`, `characters`, `ships`, `inventory_items`, `currency_ledger`, `quest_progress`, `guilds`, `guild_members`, `friends`, `reports`, `tickets`, `ticket_messages`, `chat_log`, `bans`, `staff_roles`, `audit_log`, `config_versions`, `world_events`.

Keep live positions in memory; save them periodically and on logout. Save money and item changes immediately.

---

## 12. Roadmap

Finish each milestone and meet its acceptance test before starting the next.

| # | Milestone | Done when |
|---|---|---|
| M0 | Audit and setup | AUDIT.md written; project builds, tests and runs with one command |
| M1 | Visual slice | one home port island, sky, weather and ocean look excellent in screenshots; performance targets met |
| M2 | Authoritative server | two browsers see each other sail smoothly under 150 ms simulated latency |
| M3 | Accounts | email and Discord sign-in, linking and reset work; guest access removed |
| M4 | Combat | NPC and player fights validated by server; death, respawn, loot |
| M5 | World | triangle map, zone math, reefs, gates, safe zones, minimap, streaming |
| M6 | Progression | XP, levels, ship yard, quests Voyage 1-5, trading, saved in database |
| M7 | Admin | roles, audit log, player management, moderation, tickets, weather and events |
| M8 | Living sea | NPC routes, wildlife, ghost ships, monsters, events, bosses |
| M9 | Scale | region processes, channels, handoff; 10,000-bot test documented |
| M10 | Content and polish | all 8 layers, all biomes, audio, tutorial, balance, French and English |

Build security and basic admin logging from M2 onward, not at the end.

---

## 13. Definition of done (every feature)

- [ ] Works in the running game, with evidence
- [ ] Server validates it
- [ ] Type check, lint and tests pass
- [ ] No new console errors
- [ ] Performance measured before and after
- [ ] Screenshots checked for visual features
- [ ] Data is configurable, not hard-coded
- [ ] Documentation and PROGRESS.md updated

---

## 14. Start now

1. Save this document as `docs/SPEC.md`.
2. Audit the existing code and write `docs/AUDIT.md`.
3. Create `docs/PROGRESS.md`, `docs/DECISIONS.md`, `docs/RESEARCH.md`.
4. Check the current Babylon.js version and the features used in this spec.
5. Present a detailed task list for **M0 and M1 only**.
6. Begin M0.
