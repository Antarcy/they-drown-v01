# New map: size and layers

The game already exists. **Change only the map: its size and its layers.** Do not add teleport, fast travel or any other new feature. Keep the current gameplay, controls, factions and visuals.

If `docs/SPEC.md` describes a different map or layer numbering, **this file replaces it**.

The owner's hand drawing shows the idea. `new map.png` is the clean version. The numbers below are exact and win over both pictures. Every line must be perfectly straight, parallel and evenly spaced.

## 1. Before changing anything

Find in the code: the current map size, where zones are computed, the current safe zone, the zone borders, island and port positions, spawn points, the map screen, and everything that depends on a zone number. List them in a short plan, then make the change.

## 2. Size: 100 times bigger

- `NEW_SIDE = CURRENT_SIDE * MAP_SCALE`, with `MAP_SCALE = 100` (100 times each distance).
- Keep it as **one constant**. Every border, spawn and position derives from it.
- Scale **distances only**. Ships, islands, waves, ship speed, weapon range and view distance keep their current size in metres.
- It must feel like an endless ocean: long open water, a clean horizon, no visible edge of the world.

## 3. Shape and layers

An equilateral triangle. One faction starts in each corner: blue (north), purple (south-west), red (south-east). Match them to the existing factions.

**15 zones:** the safe tip (layer 0), 8 parallel bands in each corner (layers 1 to 8), then 6 zones in the upside-down triangle in the middle (layers 9 to 14).

Each point has three weights, one per corner: 1 at that corner, 0 on the opposite side. The largest weight (`max`) gives the layer.

| Layer | `max` weight | Suggested name | Where |
|---|---|---|---|
| 0 | 20/24 and above | The Shallows (safe) | corner tip, green line |
| 1 | 19/24 to 20/24 | Patrol Waters | corner |
| 2 | 18/24 to 19/24 | Merchant Run | corner |
| 3 | 17/24 to 18/24 | Trade Winds | corner |
| 4 | 16/24 to 17/24 | Corsair Reach | corner |
| 5 | 15/24 to 16/24 | Storm Belt | corner |
| 6 | 14/24 to 15/24 | Broken Reefs | corner |
| 7 | 13/24 to 14/24 | The Frontier | corner |
| 8 | 12/24 to 13/24 | Last Harbor | corner |
| 9 | 17/36 to 18/36 | Contested Sea | center, outer ring |
| 10 | 16/36 to 17/36 | Wreck Fields | center |
| 11 | 15/36 to 16/36 | Ghost Waters | center |
| 12 | 14/36 to 15/36 | The Black Fog | center |
| 13 | 13/36 to 14/36 | The Abyss | center |
| 14 | below 13/36 | The Drowned Eye | center core |

Keep existing zone names where the game already has them.

Use this one function for both client and server:

```ts
export const SIDE = CURRENT_SIDE * MAP_SCALE;
const R = SIDE / Math.sqrt(3);                 // center to corner

const CORNERS = [                              // unit vectors (x, z)
  [0, 1],                                      // blue
  [-Math.sqrt(3) / 2, -0.5],                   // purple
  [ Math.sqrt(3) / 2, -0.5],                  // red
] as const;

export function zoneAt(x: number, z: number) {
  const w = CORNERS.map(([cx, cz]) => (1 + 2 * (x * cx + z * cz) / R) / 3);
  if (w.some(v => v < 0)) return null;         // outside the world

  const max = Math.max(...w);
  const corner = w.indexOf(max);

  if (max >= 20 / 24) return { layer: 0, corner };
  if (max > 0.5) {
    const layer = Math.min(8, Math.max(1, 20 - Math.floor(max * 24)));
    return { layer, corner };
  }
  const layer = Math.min(14, Math.max(9, 26 - Math.floor(max * 36)));
  return { layer, corner: null };              // center
}
```

If the game's axes are different, rotate the input, not the rules.

## 4. Safe zone (green line)

- The safe zone is layer 0. Its side is now exactly **1/6 of the map side**.
- It is the **only** place enemy factions cannot enter. The server enforces this at the line.
- No other layer blocks any faction.
- Each faction spawns in its own tip, on the line from its corner to the center, at corner weight 0.94.

## 5. Progression across the layers

- Difficulty and reward rise with every layer, from 0 to 14.
- Spread the existing levels evenly: `recommendedLevel = Math.round(1 + (MAX_LEVEL - 1) * layer / 14)`.
- Spread existing enemies, loot, item rarity, prices and quests over the new layers in the same order. Update every old zone number.
- The player always sees the current layer name and number.

## 6. Borders

Keep the current border style (reefs and openings) and rebuild it on the exact lines of `zoneAt`. What the player sees, what blocks the ship and what the map shows come from the same math. Do not build whole borders at once: generate only the segments near the player.

## 7. Technology that must follow the size

At this size, the old code can shake, shimmer, run out of memory or load forever. Fix all of the following.

**Precision.** A few thousand kilometres from the origin, 32-bit numbers can only move in steps of about 25 cm.
- Client: create the engine with `useLargeWorldRendering: true` (floating origin). Check the installed Babylon.js version supports it.
- Custom shaders, thin instances, particles, shadows, wake, labels and physics must use camera-relative positions. Test each one.
- Ocean: compute wave offsets on the CPU in 64-bit, wrapped to the wave tile size, then send them to the shader.
- Server and database: 64-bit positions.
- Network: send positions relative to a grid cell, so packets stay small and exact.

**Loading and memory.**
- Split the world into chunks. Load around the player, unload and dispose what is far.
- Use sparse grids (hash maps). Never allocate an array covering the whole world.
- Server simulates and sends only what is near players.

**Content.**
- Keep existing islands and ports in the same relative place.
- The new space is filled by deterministic generation from a seed per chunk, identical on client and server, with islands that get rarer and wilder toward the center. Never store or preload the whole world.
- Spawn NPCs and wildlife around players, according to the layer.

**Map screen and saves.**
- The map draws the triangle and all 15 zones from the same constants, with zoom from the whole world down to nearby islands.
- Move saved player, port and NPC positions to the matching place on the new map.

## 8. Done when

- [ ] Unit tests pass for the 3 corners, the center, every boundary and outside points
- [ ] A top-down debug view matches `new map.png`
- [ ] Factions cannot enter enemy safe zones, and can go everywhere else
- [ ] No jitter or water shimmer at all three corners (test with a debug-only camera move)
- [ ] Memory stays stable during a long voyage across many chunks
- [ ] Frame rate is no worse than before the change
- [ ] Screenshots taken and checked

---

# §0 Dependency plan — what exists today (found 2026-12-25, pre-change)

Map size & geometry: `game/shared/world.js` — `MAP.R = 7800` m circumradius triangle
(side ≈ 13.5 km), `VERTS`, `triDist()`, `inTriangle()`; new SIDE = current side × MAP_SCALE(100).

Zone computation (old, replaced by this doc): `world.js LAYERS[]` — 4 equal-width depth bands
by triDist (Shallows/Patrol Waters/Deep Waters/The Abyss), `layerAt(x,z)`, island `.zone`.
Consumers of zone numbers: client `map.js` (chart labels/sanctuary circles), `main.js` (HUD badge,
snap field `ly`, dev cycle `% 4`), `trade.js` + `shipyard.js` (`LAYERS[isl.zone]` names),
server `progression.js` (`sellPrice(g, isl.zone)`), server elites table.

Safe zone (old): sanctuary = within `MAP.SAFE_R`(900 m) of each home island; reef ring
(`REEF.r=1000`, gaps via `reefOpenings/reefGap`) is the only gate — enforced in `server.js` ~L912.
New: layer-0 corner tips are the ONLY safe/enforced area (side = map side / 6); reef style kept as
borders on zoneAt lines near player, no cross-layer blocking (§4/§6).

Islands & ports: home islands pushed 420 m inward from vertices (`ISLANDS[0..2]`), 10 trade ports via
`portAt(d,e,f)` at triDist bands — all coordinates ×MAP_SCALE (relative place + layer preserved,
sizes in metres unchanged).

Spawn points: faction spawns derive from home islands today; new = corner→center line at weight 0.94
(`spawnPoint(corner)` derived from SIDE/CORNERS constants only).

Map screen: client `js/map.js` — redraw triangle + all 15 zones from the same constants, zoom whole-world → nearby islands; top-down debug view for §8 checks (`new map.png` not on disk yet — numbers win per §3).

Zone-number dependents to update (full list): server.js ELITES table `{zone,d,e,f}` ×4 + spawn
clearing `clearOfSanctuaries`, reef-block message path, snap `ly`; QUESTS reachLayer targets;
GOODS tier↔depth mapping via island zone; bot waypoints (`game/tools/bot.js` SAFE_MARGIN/distToHome).

Precision/tech (§7): Babylon from CDN latest (verify `useLargeWorldRendering` at runtime); client
shaders/thin instances/particles/wake/labels camera-relative; CPU float64 wave offsets wrapped to tile;
server JS numbers already float64 — audit for int32 truncation + grid-cell relative network positions;
chunked load/unload with sparse hash grids (never full-world arrays); deterministic per-chunk seed gen.

Saves: player/port/NPC stored positions migrate ×MAP_SCALE on first login after upgrade (one-shot,
flagged in DB so it never double-applies).