# THEY DROWN

Naval PvPvE browser game — Age of Sail, 1680–1750. Sail deeper from your home island,
the water gets more hostile, return alive with loot. Top-down POV, three factions,
one huge rounded-triangle map built for 3000+ players.

## Quick start

```powershell
cd game
npm install        # only dep: ws
node server/server.js
```

Or just double-click **start.bat** / **TheyDrown.exe** in the project root
(the exe starts the server and opens the browser for you).

Open **http://localhost:8901** — pick a faction, type a sailor name, SET SAIL.

### Ship model

The sloop auto-loads `game/client/assets/sloop.glb` when present (SoT sloop model,
Sketchfab `7439137afa934b89832932cfc8f58d0b`, CC-BY J.D.Productions — the uploader
has downloads disabled on Sketchfab, so drop the file in if you get it from the
author). Without the file a procedural SoT-style sloop is used (single mast, top,
wide square sail, bowsprit, one cannon per side).

- Admin / support panel: **http://localhost:8901/admin/**. The admin token is read from
  the `ADMIN_TOKEN` environment variable; if it is not set, the server generates a random
  one at startup and prints it to the console (look for `admin token: …`). Set
  `ADMIN_TOKEN` to a fixed value for a stable token.
- Requires Node 22.5+ (uses built-in `node:sqlite`; developed on Node 26).
- The client loads Three.js from a CDN — internet needed for the 3D view.

## Controls

| Input | Action |
|---|---|
| W / S (or ↑ / ↓) | throttle (full / reverse-ish) |
| A / D (or ← / →) | helm |
| mouse | crosshair aims; its side of the ship picks the cannon |
| SPACE or LEFT CLICK | fire that cannon at the crosshair |

## The three factions

| Faction | Colors | Home beginner sea |
|---|---|---|
| ▲ The Crown's Wake | blue & gold | Mercy Shallows |
| ✕ The Drowned Company | red, pirate style | Scoundrel's Cut |
| ~ The Abyssal Choir | teal, religious depth pirates | Choir's Cradle |

Each faction starts on its own island, one per corner of the rounded-triangle map.

## Game systems

- **Huge map** — rounded triangle, R = 7800 m (~160 km²), corner arcs and straight
  borders drawn on the water; 320 scattered rocks, chunk-streamed around the player.
  Sized for 3000+ concurrent players with interest-grid streaming (you only see
  ships/rocks within ~800 m; the sea mesh follows you).
- **Beginner seas** — a safe arc (radius 520 m) around your home island. Locked
  until level 10; beyond it, open water: hostile, full PvP, PvE scales with distance.
- **PvE** — enemy sloops spawn per-player, level = distance from home / 700, they
  chase and fire broadsides. Sink them for XP and gold. Sink → respawn home, lose
  30% of loot.
- **Dynamic weather** — Markov chain CALM → BREEZE → GALE → TEMPEST. Wind vector
  affects sail efficiency (you can't sail into the wind; tempests boost speed),
  wave amplitude, sky, sun and fog.
- **War fog** — transparent cloud layer with a round shadow ring far from the
  player; ring size/density follow the weather state.
- **Sea** — 8 Gerstner waves (deep-water dispersion), Beer–Lambert depth tinting
  (shallow teal → deep blue), Schlick fresnel sky reflection, sun glint, crest and
  shore foam.
- **Networking** — authoritative Node server, 15 Hz tick, WebSocket snapshots with
  client-side prediction + interpolation (150 ms buffer), 1 Hz weather broadcast,
  3×3 interest grid. Server persists players/inventory to SQLite (WAL) every 5 s.
- **Admin** — login-gated REST API + web page: list players, set level/loot, grant
  or revoke admin, edit inventory.

## Layout

```
game/
  server/server.js      authoritative server: physics, combat, weather, PvE, SQL, REST
  shared/world.js       map constants, factions, islands, rocks, triangle math, XP curve
  client/index.html     UI shell + faction select + HUD
  client/js/main.js     netcode, input, prediction, camera, HUD wiring
  client/js/sea.js      Gerstner ocean shader + waveY() for ship bobbing
  client/js/world.js    islands, rocks instancing + streaming, border & safe arcs
  client/js/ships.js    sloop model w/ faction trim, interpolation, shot/splash FX
  client/js/weather.js  sky dome, lights, cloud layer w/ war-fog shadow ring
  admin/admin.html      admin/support dashboard
  tools/bot.js          autonomous ally bot (joins a faction and plays via WebSocket)
```

Run the ally bot (optional): `node tools/bot.js` from `game/` — it joins the Crown's
Wake and sails/fights on its own.

## Roadmap

- WebTransport datagrams for position sync (ws snapshots work fine at 15 Hz first)
- Better ship models (placeholder sloops for now)
- 3000-player load test + horizontal scaling (interest grid already shards snapshots)
- Inventory depth: cargo, repairs, faction ports