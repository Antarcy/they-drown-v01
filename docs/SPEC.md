# THEY DROWN
## Complete game specification and build plan for Qwen 4

**Project:** They Drown, a persistent pirate-age naval MMO in the browser
**Engine:** Babylon.js and TypeScript
**Repository:** https://github.com/Antarcy/they-drown
**Target model:** Qwen4-35B-A3B

## How to use this document

1. Save it in the project as `docs/SPEC.md`.
2. Do **not** ask for the whole game at once. Work through the step prompts in the last part, one per session.
3. In each session, read "Binding decisions", "How to work" and only the sections the step needs.

# PART 1: START HERE

## 1. Binding decisions

If anything later in this document seems to disagree with these, **these win**.

1. The game **already exists**. Audit it first, keep what works, and do not rewrite a working system without proof that the new one is better.
2. The map is an exact equilateral triangle with **15 zones** (layer 0 to 14), **100 times bigger** than the current one.
3. **Layer 0 is the only place enemy factions cannot enter.** No other zone or port blocks a faction.
4. Do not add teleport or fast travel for players.
5. Players sign in with a real account (email) or Discord. No guest play.
6. One game world targets **10,000 concurrent players**, proven by load tests before it is claimed.
7. Islands, water and sky come before ship models.
8. The server is authoritative for everything of value.
9. No pay-to-win. No real-money payments unless the owner asks.

## 2. Current state of the game (verify it)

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

An older README describes a Node/WebSocket and **Three.js** prototype with SQLite, a rounded triangular map, a Gerstner-style ocean, PvE, a basic admin page with a development token, a 15 Hz server and a 3x3 interest grid. The code may have moved on since. **Check which engine and which ocean are really in the repository before doing anything else.** If it is still Three.js, plan the move to Babylon.js as its own milestone and tell the owner.

# PART 2: HOW TO WORK

## 3. Role and freedom to research

You are the principal game director, senior Babylon.js graphics engineer, MMO network architect, backend engineer, technical artist, database designer, security engineer, DevOps engineer, QA lead and live-operations designer for **They Drown**.

Your task is to transform the early prototype into a polished, production-minded, visually exceptional pirate-age MMO. You are not making a small demo, a static mock-up, a single-player game with fake multiplayer, or a collection of disconnected screens. You are designing and implementing a persistent online world with real accounts, authoritative servers, real persistence, real gameplay systems, a scalable world simulation, and a complete administration and operations environment.

You have permission to spend significant time researching, experimenting, benchmarking, prototyping, profiling, reading source code, comparing alternatives and testing Babylon.js techniques. **Internet access, research time, iteration time and experimentation time are not constraints.** Use them intelligently. Research current official Babylon.js documentation, source code, Playground examples, WebGPU support, shader techniques, networking patterns, database and infrastructure options, security practices, browser compatibility and relevant open-source implementations. Verify that APIs and packages are current before adopting them. Do not rely on memory when an official source or a runnable experiment can settle a question.

You may use the internet and take as long as you need. A correct and beautiful result matters more than a fast one.

## 4. Session protocol

### 4.1 Each session

1. Read `docs/PROGRESS.md`, `docs/DECISIONS.md` and the SPEC section for the current milestone.
2. Pick **one** task. State the goal and how you will prove it works.
3. Research if needed, then implement in small steps.
4. Run type check, lint, tests and the game. Read the real output.
5. For any visual change, take screenshots and **look at them**. Compare with the previous ones. If the automated browser has no WebGPU, use a real GPU browser; never judge the FFT ocean from the fallback.
6. Commit with a clear message.
7. Update `docs/PROGRESS.md`: done, not done, next step, known bugs.

### 4.2 Research rules

- Your training data may be old. **Check the installed version** of every library and read its type definitions in `node_modules` before calling an API. Never invent a method name.
- Source order: official documentation, the library's source code, official forum answers, then blogs.
- Log useful findings with URL and date in `docs/RESEARCH.md`.
- For every hard feature (ocean, islands, netcode, shadows, streaming), build an isolated sandbox in `experiments/` first, measure it, then integrate.
- Check the license of anything you copy. Allowed: MIT, Apache 2.0, BSD, CC0, CC BY (with credit). Not allowed: non-commercial or unknown licenses. Keep `CREDITS.md`.

### 4.3 Honesty and quality rules

- Never say something works without having run it. Paste the evidence.
- No fake features: no buttons that do nothing, no hard-coded "online player" numbers, no TODO hidden behind a finished-looking UI.
- If you fail three times on the same problem, stop. Write what you tried, research again, and choose a different approach.
- Do not delete or replace the working water until the new version is proven better side by side.
- TypeScript strict mode. No `any` without a comment explaining why. Files under about 400 lines. One responsibility per module.
- Ask the owner only for decisions that cost money, need credentials or cannot be undone.

## 5. Research and experimentation protocol

For every important technical decision:

1. State the problem.
2. Research official documentation and source code.
3. Identify at least two viable approaches when the choice is non-trivial.
4. Build a minimal experiment when practical.
5. Measure the result.
6. Document trade-offs.
7. Choose the simplest option that meets quality and scale requirements.
8. Keep a fallback plan.
9. Add a regression test or benchmark.

For Babylon.js specifically:

- Inspect the exact ocean Playground.
- Find its source implementation and upstream project.
- Test WebGPU initialization and browser support.
- Test the WebGL 2 fallback separately.
- Profile reflection and refraction costs.
- Test shader compilation and recovery.
- Test low and high hardware scaling.
- Test island material blending and shoreline effects.
- Test streaming and disposal of Babylon assets.
- Test large numbers of thin instances.
- Test shadow and fog performance.
- Avoid guessing at API signatures; verify them against current docs / types.

Use browser devtools, Babylon Inspector, GPU profiling where available, server profilers, load testing and automated screenshots. Keep experiments reproducible.

## 6. Response and coding protocol

Do not dump an enormous untested codebase in one answer.

For every implementation task:

- State the exact scope.
- List files to create or modify.
- Explain the intended architecture briefly.
- Implement the change.
- Run relevant tests / type checks / builds.
- Report what passed and failed.
- Show how to run it.
- Identify incomplete items honestly.
- Update documentation.
- Propose the next smallest valuable step.

When you encounter a blocker:
- Do not hide it.
- Research alternatives.
- Try a minimal reproduction.
- Explain the limitation.
- Choose a viable fallback.
- Continue where possible.

Do not ask the user to make decisions that can be safely resolved through research and reasonable defaults. Ask only when a product decision is genuinely subjective or has major long-term consequences.

## 7. Repository audit and rules

Before changing code:

1. Clone or inspect `https://github.com/Antarcy/they-drown`.
2. Read the complete README.
3. Inspect every source file and asset manifest.
4. Inspect archived code only when useful.
5. Run the existing project locally if possible.
6. Document the actual current architecture.
7. Identify what works, what is prototype-only, what is unsafe and what is missing.
8. Create a migration / rewrite plan.
9. Preserve useful mechanics and faction concepts.
10. Do not assume the README fully describes the current code.

The existing README describes an early Node/WebSocket + Three.js prototype with a small SQLite persistence layer, a rounded triangular map, three factions, safe beginner seas, a Gerstner-style ocean, weather, PvE and a basic admin panel. Treat all of this as historical context to verify against the current repository, not as a requirement to keep the same implementation.

### 7.1 Repository rules

- Do not overwrite the project without first understanding it.
- Do not delete the only working prototype before the replacement can run.
- Keep a migration branch or tagged baseline.
- Use small, reviewable commits.
- Keep README and architecture docs current.
- Do not commit secrets or generated user data.
- Do not add huge dependencies without justification.
- Keep client, server, shared contracts, content and admin code clearly separated.
- Use strict TypeScript where applicable.
- Add linting, formatting and type checking.
- Add tests before refactoring critical systems.
- Keep a clear changelog.

## 8. Suggested target repository layout

Adapt to the existing repository after inspection. Do not force this exact structure if a better one is justified.

```text
they-drown/
  apps/
    game-client/
      src/
        app/
        auth/
        game/
          camera/
          ships/
          ocean/
          islands/
          world/
          weather/
          combat/
          entities/
          streaming/
          audio/
          ui/
        networking/
        settings/
      public/
      tests/
    admin/
      src/
        auth/
        dashboard/
        players/
        moderation/
        world/
        quests/
        economy/
        events/
        analytics/
        operations/
        audit/
      tests/
    api/
      src/
        auth/
        accounts/
        players/
        inventory/
        quests/
        economy/
        social/
        admin/
        telemetry/
        content/
      tests/
    realtime/
      src/
        gateway/
        sessions/
        zones/
        simulation/
        interest/
        protocol/
        handoff/
        persistence/
      tests/
  packages/
    shared/
      contracts/
      schemas/
      constants/
      math/
    game-content/
      factions/
      regions/
      islands/
      ships/
      items/
      quests/
      monsters/
      events/
    babylon/
      materials/
      shaders/
      utilities/
  assets/
    source/
    runtime/
    manifests/
  infra/
    docker/
    deployment/
    monitoring/
    scripts/
  docs/
    architecture/
    game-design/
    operations/
    security/
    art-pipeline/
    performance/
  tools/
    benchmarks/
    load-tests/
    asset-validation/
  README.md
  CONTRIBUTING.md
  SECURITY.md
```

## 9. Code quality expectations

- No giant monolithic files.
- No fake implementations presented as complete.
- No placeholder buttons that do nothing.
- No mock authentication in production paths.
- No client-side admin authorization.
- No unbounded entity lists.
- No unbounded event listeners.
- No memory leaks from Babylon resources.
- No silent catch blocks.
- No swallowed network errors.
- No hardcoded production credentials.
- No magic numbers without explanation or configuration.
- No duplicated game rules between client and server without shared tests.
- No unsafe dynamic SQL.
- No unvalidated admin inputs.
- No direct database edits from the admin browser.
- No arbitrary external asset URLs from user-controlled content.
- No unlicensed art or audio.

When something is not implemented, label it honestly as a stub, TODO or disabled feature. Do not pretend a feature is complete because a button or UI panel exists.

# PART 3: VISION AND VISUALS

## 10. Product vision

Create a world that makes players want to sail simply because the sea, islands, ports, weather and distant silhouettes are beautiful. The ocean is not empty background space. It is the main stage, the connective tissue of the world, a source of danger, discovery, commerce, mystery and atmosphere.

The game should combine:

- The large-scale faction rivalry, recognizable progression loop, territory pressure and accessible MMO structure associated with **DarkOrbit**.
- The Age-of-Sail ships, maritime exploration, trade, ports, naval combat and open-world feeling associated with **World of Sea Battle**.
- A darker, more mysterious identity of its own: cursed waters, forgotten settlements, ancient ruins, sea monsters, ghost fleets, strange weather, haunted lighthouses, shipwrecks and stories that players uncover by sailing farther from safety.

These are high-level inspirations only. Do not copy proprietary maps, art, models, UI, names, lore, code, sounds or distinctive copyrighted designs. Build a unique visual identity and original world.

### 10.1 The emotional target

A player should feel:

1. **Wonder** when leaving a safe harbor and seeing a huge horizon, distant islands, cloud formations and changing sea conditions.
2. **Curiosity** when spotting a lighthouse, wreck, ruin, unusual cloud bank, distant sail or unexplored coastline.
3. **Tension** when sailing beyond the protected waters, especially when fog, wind, darkness or hostile waters close in.
4. **Power growth** when earning experience, upgrading their ship, improving equipment, unlocking routes and becoming known in their faction.
5. **Belonging** through faction identity, guilds, crews, ports, shared objectives and persistent rivalries.
6. **Fear and excitement** when a monster surfaces, a ghost ship appears, or a storm changes a routine voyage into an emergency.
7. **Agency** through meaningful choices: fight, flee, trade, explore, escort, hunt, salvage, join a war fleet or pursue a mystery.

The world must feel alive even when the player is far from another human player. Use believable ambient activity, wildlife, birds, sailing traffic, port workers, fishing vessels, distant smoke, weather, waves, floating debris, soundscapes, dynamic events, NPC ships and environmental storytelling. Never fill the sea with random clutter just to make it busy.

## 11. Non-negotiable priorities

Rank priorities in this order:

1. **Beautiful world and islands.** Island silhouettes, terrain, coastlines, beaches, cliffs, vegetation, ports, architecture, waterfalls, ruins, lighting, fog, atmosphere and environmental composition must be exceptional. The islands are a primary visual feature, not low-detail props.
2. **Exceptional ocean and atmosphere.** Preserve and improve the supplied Babylon.js ocean reference. Water quality is a core identity feature and must never be casually downgraded.
3. **Fun and coherent gameplay.** Sailing, exploration, combat, quests, progression, faction play and PvE/PvP must work together.
4. **Real MMO architecture.** Server authority, persistence, security, observability, scaling and graceful failure matter from the beginning.
5. **Performance and accessibility.** The game must adapt to a wide range of hardware and network conditions.
6. **Admin and live operations.** Operators must be able to manage the game safely without directly editing the database or deploying code for routine tasks.

Do not spend the majority of production effort on highly detailed ship models while islands, water, lighting, gameplay and world composition remain weak. Ships must look good and feel responsive, but the environment has higher visual priority.

## 12. The visual benchmark

The minimum quality ambition is the overall environmental presentation of **World of Sea Battle**, with the goal of exceeding it where technically feasible for a browser game. Do not claim that a browser build exceeds a commercial game without repeatable visual and performance evidence.

Visual direction:

- Cinematic, painterly-realistic maritime world with believable materials and scale.
- Rich, readable silhouettes at long distance.
- Beautiful islands with strong geographic identity, not repeated flat green discs.
- Layered atmospheric depth: foreground rocks, mid-distance island forms, distant mountain silhouettes, cloud banks and horizon haze.
- Natural color grading; avoid oversaturated arcade colors.
- Convincing coastlines, shallow-water gradients, underwater visibility, foam and wet shore transitions.
- Strong art direction for each region and faction.
- Weather and time of day should transform the mood, visibility, sea color, lighting and gameplay.
- Distinctive landmarks that players can recognize and navigate by.
- UI must feel premium, maritime, readable and cohesive, not like a generic web dashboard.

### 12.1 Visual quality acceptance test

A high-quality island must include, as appropriate to its biome:

- A convincing large-scale silhouette visible from far offshore.
- Terrain elevation and geological variation.
- Cliffs, coves, beaches, reefs, rocks and natural shoreline transitions.
- Multiple vegetation species and scale variation.
- Tree canopies with believable lighting and non-uniform distribution.
- Small environmental details near the shore: driftwood, grass, stones, tide pools, boats, piers, nets, lanterns and signs.
- A settlement or landmark where appropriate.
- Strong composition when seen from the player's normal camera height and distance.
- LODs and streaming that preserve silhouette quality while controlling cost.

Do not create islands as simple flat meshes with a texture painted green. Build terrain with meaningful elevation, coastline geometry, biome masks, material blending, instanced vegetation, rocks, cliffs and carefully composed landmarks. Procedural generation is acceptable when artistically controlled and seeded, but procedural noise alone is not an art direction.

## 13. Island quality gate and baker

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

## 14. Islands are the star of the world

Invest more artistic and technical attention in islands than in decorative ship details.

Build a reusable island production pipeline with:

1. Heightmap or procedural terrain source.
2. Terrain mesh generation with multiple LODs.
3. Coastline and shoreline classification.
4. Biome masks.
5. Material blending for rock, soil, sand, grass, mud and snow.
6. Cliffs and rock formations.
7. Beach geometry and shallow-water transition.
8. Vegetation placement using biome rules and density maps.
9. Instanced rocks, trees, bushes and environmental props.
10. Hand-authored landmarks and settlement layouts.
11. Collision proxies separate from high-detail visual meshes.
12. Nav/interaction data for NPCs, ports and quests.
13. Streaming metadata and asset dependencies.

### 14.1 Island biomes

Build several visually distinct biomes:

- Lush tropical islands: turquoise coves, palms, dense vegetation, bright beaches and dramatic cliffs.
- Temperate islands: mixed forests, rocky coasts, fishing villages and rolling hills.
- Volcanic islands: black rock, ash, lava glow in rare locations, hot springs and smoke.
- Haunted islands: dead trees, broken piers, fog, pale vegetation, ruins and strange lights.
- Cold northern islands: pine forests, snow, ice, grey cliffs and harsh weather.
- Swamp / mangrove islands: tangled roots, muddy shallows, reeds, mist and hidden channels.
- Abyssal / corrupted islands: unusual geology, bioluminescent plants, unnatural structures and dark water.

Not every island needs to be huge. Create a hierarchy of major islands, medium islands, small islands, rocks and reefs. Major islands should be memorable and hand-composed. Use procedural variation to support scale, not replace intentional composition.

### 14.2 Island visual production rules

- Never repeat the exact same island silhouette nearby.
- Avoid obvious texture tiling.
- Avoid evenly spaced trees.
- Avoid uniform slopes and perfect radial shorelines.
- Use natural shoreline erosion shapes and coves.
- Use believable scale relationships between trees, buildings, cliffs, ships and docks.
- Ensure terrain meets water naturally.
- Create a distance silhouette pass before detailing.
- Keep far islands visually legible even at low LOD.
- Use impostors or baked representations for distant islands when justified.
- Use unique landmarks to make navigation memorable.

## 15. Engine and client requirements

Use **Babylon.js** as the primary 3D engine. Use TypeScript for the client and shared typed contracts unless repository inspection reveals a compelling, documented reason otherwise.

Research current Babylon.js capabilities and choose the rendering path based on measured compatibility:

- Prefer WebGPU where supported and stable for the required features.
- Provide a robust WebGL 2 fallback.
- Do not make WebGPU mandatory for basic play.
- Detect capabilities at runtime and select an appropriate rendering profile.
- Keep the visual result coherent across both backends.
- Do not assume every WebGPU-only shader or compute technique has a practical WebGL equivalent. Provide an intentional fallback, not a broken path.

Use current stable package versions, pin them, and commit the lockfile. Avoid production reliance on Babylon.js CDN scripts. Bundle dependencies and serve assets from controlled infrastructure/CDN endpoints.

Use Babylon.js features when appropriate, including:

- PBR materials and physically based lighting.
- Node Material or custom shader materials for specialized effects.
- GPU instancing and thin instances for repeated environmental objects.
- LOD systems and screen-coverage-based detail decisions.
- Asset containers and explicit asset lifecycle management.
- Scene optimizer and hardware scaling as adaptive tools, not substitutes for profiling.
- Cascaded or otherwise appropriate shadow strategies.
- Volumetric fog/cloud effects only when performance allows.
- Occlusion, frustum culling, texture streaming and compressed textures.
- GPU particles or efficient particle systems for weather and effects.
- Havok / Babylon Physics V2 only where client-side physics is genuinely useful. The authoritative gameplay simulation must not depend on trusting the client.

### 15.1 Camera and view

Use an elevated third-person naval camera with a clear view of the player's ship, nearby water and horizon. The exact camera angle and framing must be tested against the supplied reference and gameplay needs.

Camera requirements:

- Smooth follow with damped motion.
- Camera lag that communicates ship mass without making steering unpleasant.
- Configurable zoom.
- Camera collision or obstruction handling near cliffs and port structures.
- Stable horizon and minimal unwanted jitter.
- Ship remains readable against water in bright and dark conditions.
- Targeting and combat remain usable at the chosen zoom.
- Optional cinematic camera moments for discoveries, boss appearances and major events.
- Camera settings must be accessible and respect player comfort.

## 16. The ocean: critical visual system

The user's reference is:

`https://playground.babylonjs.com/#YX6IB8#758`

This exact reference is a required research and experimentation target. It is an ocean demo in Babylon.js / WebGPU, described as a port of FFT-Ocean and credited to the original FFT-Ocean work. Inspect the actual Playground and associated source project. Reproduce its quality characteristics in the game, then improve and adapt it.

**Do not casually replace this with Babylon's basic WaterMaterial.** Babylon's WaterMaterial is useful for certain water surfaces and reflections, but the supplied reference is a more advanced FFT ocean approach. Research both and select the correct technology for each use case.

### 16.1 Ocean goals

- Large-scale ocean waves with believable wave spectra.
- Multiple wave scales: long swells, medium waves, small surface detail.
- Wind-driven direction and energy.
- Natural crest behavior and foam.
- Physically convincing reflections and sky response.
- Fresnel response at grazing angles.
- Depth-dependent water color: clear turquoise shallows, coastal green/blue, deep ocean blue, dark storm water and supernatural zone variations.
- Shoreline interaction: foam, wet sand, shallow gradients and wave wash.
- Ship response to waves: believable heave, pitch, roll and slight yaw, without nausea or excessive gameplay instability.
- Wake trails, bow spray, stern foam, cannon splashes and collision splashes.
- Underwater color absorption and optional underwater camera effects.
- Distance-based detail reduction while preserving the horizon and major wave motion.

### 16.2 Weather-driven water

Water must change with weather, region, time of day and supernatural influence.

Define data-driven water profiles. Example conditions:

| Condition | Surface | Color / visibility | Gameplay feeling |
|---|---|---|---|
| Calm | Long, low swells, subtle ripples | Clear blue, high visibility | Peaceful travel |
| Light breeze | More frequent small waves | Slightly textured | Normal sailing |
| Strong wind | Higher wave energy, whitecaps | More reflection breakup | Challenging sailing |
| Gale | Large swells, spray and foam | Reduced visibility | Dangerous navigation |
| Tempest | Aggressive wave field, heavy spray | Dark, chaotic, low visibility | Survival challenge |
| Tropical shallows | Small local waves | Bright turquoise, visible seabed | Exploration |
| Arctic / cold sea | Heavy, cold swells; optional ice | Blue-grey, haze | Harsh environment |
| Haunted sea | Unnatural wave timing, subtle luminous traces | Desaturated or spectral tint | Unease and mystery |
| Abyssal waters | Dark, heavy, strange surface behavior | Very low light, unusual bioluminescence | High danger |

Do not abruptly switch shader parameters. Interpolate weather and regional parameters over time. The transition should feel natural.

### 16.3 Ocean implementation strategy

Investigate the reference implementation in depth and build a modular ocean subsystem:

- `OceanRenderer`
- `OceanSimulation`
- `OceanMaterial`
- `OceanWeatherController`
- `OceanRegionProfile`
- `OceanFoamSystem`
- `OceanWakeSystem`
- `OceanShorelineSystem`
- `OceanPerformanceProfile`
- `ShipWaveSampler`

Separate simulation, rendering and gameplay sampling. The ship's wave response must sample the same authoritative or deterministic wave model where feasible, but the server remains responsible for gameplay outcomes. Do not send full ocean vertex data over the network.

Explore FFT ocean simulation, spectrum generation, frequency-domain updates, cascaded wave bands, Gerstner approximations for low-end fallback, normal-map detail and screen-space effects. Benchmark GPU cost and memory use. Consider whether the best implementation is a multi-tier solution:

- High: FFT ocean and advanced reflections where supported.
- Medium: reduced FFT resolution / fewer cascades / cheaper reflections.
- Low: efficient procedural wave field, simplified reflections and foam.
- Minimum: lightweight wave surface with readable movement and no expensive effects.

A fallback must still look intentional and beautiful.

### 16.4 Ocean quality test scene

Create a standalone Babylon.js test scene before integrating the ocean into the entire MMO. It must contain:

- The exact supplied reference implementation or a faithful reproduction.
- A large island with a beach and cliffs.
- A ship with visible hull, sails and wake.
- A sun, sky, clouds and atmospheric fog.
- Multiple weather presets.
- A day-to-night transition.
- A settings panel for wave amplitude, wind, reflection quality, foam, simulation resolution and performance profile.
- A repeatable performance benchmark.

Capture screenshots and GPU/frame-time measurements. Compare the result to the original Playground. Do not call the ocean complete until it is at least as visually convincing in the target game scene and its performance is measured.

### 16.5 One state object for weather and zones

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

## 17. Sky and lighting

- Physically based atmosphere (evaluate the Babylon.js 9 Atmosphere addon), sun, moon, stars
- Clouds that match weather; no hard horizon line, use aerial perspective
- Day/night cycle of 60 minutes, synchronized by the server
- Image-based lighting updated as the sky changes
- Cascaded shadow maps near the camera
- Clustered lighting for many lanterns, muzzle flashes and fires
- Volumetric light for fog, lighthouses and ghost waters
- Post-processing: ACES or similar tone mapping, color grading per zone, restrained bloom, antialiasing

## 18. Ships and effects

- Ship classes: sloop, schooner, brig, frigate, galleon, man-of-war; faction sails; visible cannons
- Sails react to wind and tear with damage; hulls show damage; ships list, burn and sink
- Muzzle smoke, arcing cannonballs, splinters, fire, explosions (Node Particle Editor)
- Ghost ships: translucent hull, emissive edges, torn sails, cold mist
- Positional audio: waves by sea state, wind, creaking wood, cannons, gulls, rain, thunder, port crowd, music per layer

# PART 4: THE WORLD

## 19. Map size, shape and zones

### 19.1 Size

- `NEW_SIDE = CURRENT_SIDE * MAP_SCALE`, with `MAP_SCALE = 100` (100 times each distance).
- Keep it as **one constant**. Every border, spawn and position derives from it.
- Scale **distances only**. Ships, islands, waves, ship speed, weapon range and view distance keep their current size in metres.
- It must feel like an endless ocean: long open water, a clean horizon, no visible edge of the world.

At 100 times bigger and the same ship speed, every voyage takes 100 times longer. Build and sail `MAP_SCALE = 10` first, report the real travel times to the owner, then apply 100.

### 19.2 Shape and zone math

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
  [ Math.sqrt(3) / 2, -0.5],                   // red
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

### 19.3 Safe zone

- The safe zone is layer 0. Its side is now exactly **1/6 of the map side**.
- It is the **only** place enemy factions cannot enter. The server enforces this at the line.
- No other layer blocks any faction.
- Each faction spawns in its own tip, on the line from its corner to the center, at corner weight 0.94.

## 20. Zone progression and content

| Layer | Name | Level | Rarity | Mood and content | Ports |
|---|---|---|---|---|---|
| 0 | The Shallows (safe) | 1 | T1 | Faction capital, tutorial, turquoise water, gulls, dolphins | 4 per faction |
| 1 | Patrol Waters | 5 | T1 | Navy patrols, weak pirates, sharks | 3 per faction |
| 2 | Merchant Run | 8 | T1 | Outer home coast, convoys, first wrecks | 3 per faction |
| 3 | Trade Winds | 12 | T2 | Strong winds, trade lanes, smugglers, reef serpents | 2 per faction |
| 4 | Corsair Reach | 15 | T2 | Raiders, hidden coves, bounty targets | 2 per faction |
| 5 | Storm Belt | 19 | T2 | Hard navigation, rare salvage, gales | 2 per faction |
| 6 | Broken Reefs | 22 | T3 | Shattered islands, elite fleets, giant crabs | 2 per faction |
| 7 | The Frontier | 26 | T3 | Forts, sieges, privateer captains, rain | 2 per faction |
| 8 | Last Harbor | 29 | T3 | Last corner ports, war preparation | 2 per faction |
| 9 | Contested Sea | 33 | T4 | Faction war, capture points, sirens | 4 |
| 10 | Wreck Fields | 36 | T4 | Wreck fields, hostile islands, war fleets | 3 |
| 11 | Ghost Waters | 40 | T5 | Fog, ghost ships, cursed islands | 3 |
| 12 | The Black Fog | 43 | T5 | Haunted expanse, strange signals, spectral fleets | 2 |
| 13 | The Abyss | 47 | T6 | Krakens, leviathans, ghost flagships, ancient ruins | 2 |
| 14 | The Drowned Eye | 50 | T6 | Permanent maelstrom, raid boss, server events | 0 |

- Names are suggestions: keep the names the game already has.
- Level = `Math.round(1 + 49 * layer / 14)` for a level cap of 50. If the game has another cap, use it.
- The port numbers give 80 ports in total: 22 per faction and 14 in the center.
- Optional event regions and seasonal islands can be added later without changing these zones.

## 21. Borders and technology for a huge map

Keep the current border style (reefs and openings) and rebuild it on the exact lines of `zoneAt`. What the player sees, what blocks the ship and what the map shows come from the same math. Do not build whole borders at once: generate only the segments near the player.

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

## 22. World composition and region data

### 22.1 Map composition requirements

- Three faction homelands placed in distinct strategic regions.
- A meaningful neutral or contested center.
- Multiple island chains with different silhouettes and biomes.
- Large islands with interior elevation and recognizable landmarks.
- Small islands and rock formations to create navigation and combat spaces.
- Ports, outposts, fishing villages, forts, lighthouses, ruins and hidden coves.
- Deep-water corridors and narrow passages.
- Reefs and shoals that affect navigation.
- Storm and fog corridors.
- Rare and dangerous regions farther from safe areas.
- Secret locations that are discoverable through quests, maps, clues or exploration.
- Trade routes that connect ports and create player movement.
- Enough open sea for fleet combat and sailing, without long stretches of meaningless emptiness.

### 22.2 World map data model

The map must be data-driven. Do not hardcode all world logic into a giant client file.

Each region should define:

- Stable ID and display name.
- Geographic bounds or spatial representation.
- Biome and visual profile.
- Water profile.
- Weather profile and allowed weather states.
- Danger tier.
- Recommended player level.
- PvP policy.
- Faction influence / ownership.
- Safe-zone rules.
- Spawn rules.
- NPC and monster population rules.
- Resource nodes and salvage tables.
- Ports, islands, landmarks and quest hubs.
- Streaming priority.
- Ambient audio profile.
- Encounter and event tables.

The client must only load the region data and assets relevant to the player's current position and likely travel direction.

## 23. Ports and settlements

Ports should be memorable and functional.

Each major port may include:

- Harbor entrance and navigation markers.
- Docks and piers.
- Shipyard.
- Repair service.
- Market / trading house.
- Quest givers.
- Faction command building.
- Tavern / social hub.
- Storage.
- Lighthouse.
- NPC ships and ambient traffic.
- Distinct architecture and local materials.
- Strong skyline and landmark.
- Soundscape and lighting identity.

Ports are social spaces and gameplay hubs. Only layer 0 keeps enemy factions out. Make them visually distinct enough that players recognize them from offshore.

## 24. Exploration and discovery

Exploration must reward curiosity.

- Fog-of-war map discovery.
- Landmark discovery.
- Cartography progression.
- Hidden coves.
- Shipwrecks.
- Treasure maps.
- Secret passages.
- Ruins.
- Underwater points of interest if gameplay supports them.
- Rare weather phenomena.
- Environmental clues.
- Discoverable lore.
- Region completion rewards.

Do not reveal every point of interest on the map at login. Let players learn geography through sailing, rumors, quests and exploration.

## 25. Three factions

The game has exactly three primary player factions. Preserve the existing faction identity. Check names and colors in the code: the running game shows "The Drowned Company".

### 25.1 The Crown's Wake
- Theme: disciplined naval authority, imperial ambition, navy blue and gold.
- Visual identity: royal standards, formal ports, fortified harbors, polished brass and orderly fleets.
- Gameplay identity: defensive formations, escort contracts, patrols, port security and structured warfare.
- Home region: Mercy Shallows (existing prototype name; may be refined).
- Faction personality: law, order, commerce and expansion.

### 25.2 The Drowned Company
- Theme: independent raiders, outlaw captains and hard-earned freedom; red and weathered pirate styling.
- Visual identity: rough harbors, patched sails, red-black banners, salvaged structures and improvised fortifications.
- Gameplay identity: ambushes, raids, salvage, smuggling, bounty hunting and aggressive skirmishes.
- Home region: Scoundrel's Cut.
- Faction personality: freedom, profit, rebellion and survival.

### 25.3 The Abyssal Choir
- Theme: secretive maritime cult / depth-worshipping faction; teal, deep sea and spectral visual language.
- Visual identity: strange shrines, dark timber, sea-glass, bells, ceremonial flags and bioluminescent accents.
- Gameplay identity: exploration, supernatural encounters, intelligence, monster lore and control of dangerous sea routes.
- Home region: Choir's Cradle.
- Faction personality: mystery, prophecy, sacrifice and communion with the deep.

These are distinct cultures, not simple color swaps. Each faction needs:

- Home island and capital port.
- Faction NPCs and quest lines.
- Starter ship progression.
- Unique cosmetics and flags.
- Faction reputation and ranks.
- Faction contracts and weekly objectives.
- Faction-specific story arcs.
- A strategic advantage that does not create pay-to-win or permanent imbalance.
- A reason to cooperate internally and compete externally.

### 25.4 Faction balance

- Prevent faction population imbalance from becoming irreversible.
- Consider controlled faction creation, recruitment incentives, underdog rewards and transfer rules.
- Avoid allowing players to freely switch factions to exploit wars.
- Make faction identity meaningful without making a losing faction miserable.
- Track faction population, active players, territory, economy and win rates.
- Use seasonal or campaign-based objectives if permanent ownership would snowball.

# PART 5: GAMEPLAY

## 26. Core player loop

The core loop should be immediately understandable:

1. Log in and enter the world.
2. Spawn at a faction harbor, player-selected safe port or valid last location.
3. Accept quests, contracts or player goals.
4. Prepare ship, crew, cargo and equipment.
5. Sail into a region with a chosen risk/reward profile.
6. Discover, trade, gather, fight, escort, hunt or salvage.
7. Earn XP, currency, reputation, resources and equipment.
8. Return to port, repair, sell, craft, upgrade and socialize.
9. Unlock harder regions, ships, quests, faction ranks and long-term goals.
10. Join larger faction campaigns, guild activities and world events.

The game must support multiple play styles:

- Combat-focused captain.
- Explorer and cartographer.
- Merchant and trader.
- Salvager / treasure hunter.
- Monster hunter.
- Support / escort captain.
- Faction war participant.
- Social / guild-oriented player.

Do not force every player into PvP to make progress. Equally, do not make PvP irrelevant.

## 27. Sailing and ship handling

Sailing should feel weighty, readable and skill-based without becoming frustrating.

Core controls:

- Throttle / sail trim.
- Rudder / steering.
- Sail management.
- Optional anchor.
- Camera and zoom.
- Targeting.
- Weapon firing.
- Interaction.
- Map / compass.
- Crew or ship management.

Ship behavior:

- Wind direction and strength affect sailing efficiency.
- Sailing into the wind is slower and requires tacking.
- Broad reach and following wind should feel advantageous.
- Waves affect hull motion and presentation.
- Storms create real navigation challenges.
- Ship turning radius scales with vessel type and speed.
- Hull damage affects handling in a controlled, readable way.
- Different ship classes have meaningful acceleration, speed, turning, cargo, durability and weapon trade-offs.

Do not simulate every rope and sail cloth physically on the server. Use efficient approximations and presentation layers.

### 27.1 Ship classes

Create a progression with meaningful roles, for example:

- Starter cutter / sloop.
- Schooner.
- Brigantine.
- Brig.
- Corvette.
- Frigate.
- Galleon.
- Heavy ship of the line.
- Specialized explorer, merchant, raider and monster-hunting variants.

These are design categories, not a demand to ship every vessel in the first milestone. Start with a small, polished set and expand after the ship system is stable.

### 27.2 Ship customization

- Hull and sail cosmetics.
- Flags and pennants.
- Figureheads.
- Cannons and weapon loadouts.
- Crew capacity and roles.
- Cargo capacity.
- Utility equipment.
- Cosmetic damage and battle scars.
- Paint and faction trim.

Avoid creating a system where premium purchases provide unbeatable combat statistics.

## 28. Naval combat

Combat must be readable, satisfying and server-authoritative.

Core systems:

- Broadside cannon fire.
- Aiming arc and range.
- Projectile travel and impact.
- Reload / cooldown.
- Hit zones and damage.
- Hull integrity.
- Sail / rigging damage.
- Fire and flooding as controlled status effects.
- Repair and damage control.
- Boarding or close-range interaction as a later feature if justified.
- NPC ship tactics.
- Monster-specific combat mechanics.

Combat presentation:

- Muzzle flash.
- Cannon smoke.
- Recoil.
- Cannonball trails where appropriate.
- Water impact splashes.
- Hull impact splinters.
- Sail tears and visible damage states.
- Fire, smoke and flooding.
- Audio with distance attenuation.
- Camera feedback that is strong but not disorienting.

The client may predict cosmetic effects, but the server decides hit validity, damage, kill attribution, loot and combat outcomes. Never trust a client-reported hit.

## 29. Combat rules: controls, ammunition and death

- Click to lock a target; Auto-Attack fires when in range and arc
- Space/Click: manual fire. Broadsides fire from port or starboard, so positioning matters
- Ammunition: round shot (hull), chain shot (sails), grape shot (crew), fire shot, spectral shot (ghosts). Better ammunition costs more
- Damage to hull, sails and crew
- Skills (keys 1-5): Auto-Attack, Broadside, Repair, Full Sail, The Deep Calls; unlock by level
- Server validates range, arc, cooldown, ammunition and line of fire
- Death: respawn at the last port. Layers 0-2 lose nothing. Layers 3-8 lose some cargo. Layers 9-14 lose more cargo, which drops as loot. Equipped items are never destroyed

## 30. Quests and missions

Build a complete quest framework, not hardcoded one-off quest buttons.

Quest types:

- Main story quests.
- Faction story quests.
- Tutorial quests.
- Exploration / discovery quests.
- Delivery and trade quests.
- Escort missions.
- Bounty hunting.
- NPC fleet combat.
- Monster hunts.
- Salvage and shipwreck recovery.
- Timed challenges.
- Daily and weekly contracts.
- Guild and faction campaign objectives.
- Secret clue chains.
- Dynamic regional events.

Quest framework requirements:

- Quest definitions stored as data.
- Stable IDs and versioning.
- Prerequisites and branching.
- Level / reputation / faction requirements.
- Objective types and progress tracking.
- Rewards and reward tables.
- Expiration rules where appropriate.
- Repeatability and cooldowns.
- Abandon / fail / complete states.
- Server-side validation.
- Admin preview and publishing tools.
- Analytics for acceptance, completion and abandonment.
- Localization-ready text.
- Anti-exploit checks.

A quest should not require the client to send "I completed the quest". The server verifies objective events and commits progress.

## 31. Leveling, progression and reputation

Build a satisfying progression curve that gives frequent early rewards and longer-term goals.

Track separate but related progression:

- Captain level.
- Faction reputation / rank.
- Ship mastery or class experience.
- Exploration discoveries.
- Crafting / trade reputation if useful.
- Guild contribution.
- Seasonal / campaign progress.

Requirements:

- XP curves are data-driven and versioned.
- XP sources and caps are configurable.
- Level rewards are visible and meaningful.
- Unlocks are clear before the player earns them.
- Level differences do not make low-level players completely helpless in all shared spaces.
- High-level players cannot farm low-level players without consequences.
- Use region danger and PvP rules to create understandable risk.

Do not make progression a meaningless number treadmill. Unlock new play styles, ships, routes, abilities, contracts, crafting options, cosmetics and social recognition.

## 32. Starting progression values

- Levels 1 to 50. Initial curve: `xpToNext(level) = round(100 * level ** 2.2)`, tuned from telemetry
- **Honor** and faction **ranks** from PvP and faction missions; anti-farming rules for repeat kills
- Ship upgrades: hull, sails, cannons, hold, crew, figureheads, cosmetic skins
- Currencies: gold (common) and doubloons (rare, earned in game). Check what the existing "200" counter means before naming it
- Leaderboards: level, honor, bounty, boss damage, trade profit

## 33. Safe zones and PvP rules

Safe zones are essential.

- Each faction has one protected tip (layer 0). It is the only place enemy factions cannot enter.
- Outside layer 0, keep the PvP rules the game already has.
- Safe zones must be enforced by the server.
- Clearly communicate zone boundaries and PvP rules.
- Do not allow attacks to be queued at the boundary and land after entering safety.
- Define how combat logging works.
- Define what happens if a player disconnects while under attack.
- Define bounty and criminality systems.
- Add warning / grace transitions when crossing a boundary.
- Create contested and high-risk regions where PvP is expected.
- Provide meaningful non-PvP activities and routes.
- Support faction war objectives and port capture in designated regions.

Rules should be consistent, visible and testable.

## 34. Sea monsters and supernatural encounters

The ocean must contain memorable threats and discoveries.

### 34.1 Monster families

Create distinct families with different behavior, silhouettes, habitats and mechanics:

- Kraken-like colossal tentacled creature.
- Deep-sea leviathan.
- Ghostly whale or spectral cetacean.
- Siren / lure phenomena near reefs and islands.
- Sea serpent.
- Reef stalker / giant crustacean.
- Abyssal swarm creatures.
- Cursed undead sailors and drowned crews.
- Region-specific boss creatures.

Do not make every monster a ship with a different texture. They need unique movement, audio, telegraphing, attack patterns, escape opportunities and rewards.

### 34.2 Encounter design

- Rare sightings at long distance.
- Environmental hints: birds disappearing, strange wakes, bells, sonar-like pulses, floating debris, unusual fog or NPC rumors.
- Escalating threat signals.
- Clear attack telegraphs.
- Multiple response options: fight, evade, distract, use environment or retreat.
- Group-scale boss encounters.
- Region and weather conditions influence spawn probability.
- Monster AI must be scalable and server-driven.
- Use level-of-simulation tiers: full AI near players, simplified behavior at medium distance, statistical / event-driven simulation far away.

### 34.3 Ghost ships

Ghost ships should be among the most iconic visual and gameplay features.

Visual language:

- Torn translucent sails.
- Cold spectral lights.
- Subtle mist trails.
- Unnatural movement.
- Damaged or impossible silhouettes.
- Faint crew silhouettes.
- Distorted bells, creaking timber and distant voices.
- Spectral water interaction and eerie wake.

Gameplay:

- Some ghost ships are passive sightings.
- Some are rare ambushes.
- Some are quest targets.
- Some appear only during certain weather, time or region conditions.
- Some are part of multi-ship spectral fleets.
- Some are high-level bosses.
- Some can be tracked through clues and rumors.

Do not overuse ghost ships. Rarity and atmosphere are important.

## 35. Living world simulation

The ocean must not feel empty when no players are nearby.

Use efficient ambient systems:

- Seabirds and flocks.
- Whales, dolphins or other marine wildlife.
- Fishing boats and merchant traffic.
- NPC patrols.
- Small local port activity.
- Floating barrels, wreckage and driftwood.
- Smoke columns and lighthouse beams.
- Distant sail silhouettes.
- Dynamic clouds and rain bands.
- Biome-specific ambience.
- Time-of-day behavior.
- Environmental events.

Use deterministic seeds for ambient placement where possible. Ambient activity can be client-side cosmetic when it has no gameplay consequence. Anything that grants rewards, causes damage, blocks movement or changes persistent state must be server-authoritative.

## 36. Dynamic events

Examples:

- Merchant convoy under attack.
- Ghost fleet crossing a shipping lane.
- Kraken sighting.
- Lighthouse goes dark.
- Distress signal.
- Treasure storm.
- Faction supply run.
- Port siege.
- Rare whale migration.
- Derelict ship drifting.
- Supernatural fog bank.
- Monster migration.
- Wreck discovered after a storm.
- Smuggler exchange.
- Seasonal invasion.

Events must be scheduled or triggered by server-side systems, with budgets, cooldowns and population-aware scaling. Avoid spawning more threats than the server or players can handle.

## 37. Chat, parties, guilds and social systems

Plan for:

- Local proximity chat.
- Faction chat.
- Guild chat.
- Party / fleet chat.
- Whisper / direct messages with privacy controls.
- System announcements.
- Friends and block list.
- Party invites and fleet grouping.
- Guild creation, roles, permissions and shared objectives.
- Report / mute / block flows.
- Chat rate limits and anti-spam.
- Moderation review queue.
- Retention policies and access controls.

The social system must be server-authoritative and scoped. Do not broadcast all chat to every player.

# PART 6: ECONOMY AND TRADE

## 38. Economy starting values

### 38.1 Rarity tiers by layer

| Tier | Layers | Examples | Base price (gold) |
|---|---|---|---|
| T1 Common | 0-2 | wood, fish, rope, water, round shot | 5-30 |
| T2 Uncommon | 3-5 | sugar, rum, cloth, iron, chain shot | 40-150 |
| T3 Rare | 6-8 | spices, silk, fine timber, bronze cannons | 200-600 |
| T4 Exotic | 9-10 | black powder of the deep, siren pearls | 800-2,500 |
| T5 Cursed | 11-12 | ectoplasm, ghost timber, spectral shot | 3,000-9,000 |
| T6 Abyssal | 13-14 | kraken ink, leviathan bone, drowned relics | 12,000-50,000 |

### 38.2 Price formula to start from

```ts
// stock drifts back toward the port's target; compute on read, no global tick
stockNow = target + (stockThen - target) * Math.exp(-elapsed / recoveryTime);

scarcity = clamp(((target + 1) / (stock + 1)) ** elasticity, 0.4, 3.0);
buyPrice  = basePrice * localFactor * scarcity;   // player buys from the port
sellPrice = buyPrice * (1 - spread);              // player sells to the port
```

- `localFactor` is below 1 where the item is produced and above 1 where it is demanded
- Players buying lowers stock and raises the price; selling raises stock and lowers it
- Bulk orders are priced unit by unit as stock changes, so one huge order cannot use one price
- Buying then immediately selling at the same port must always lose money (test this)
- World events change local demand (war raises cannon prices near the front, storms delay supply)
- NPC merchant convoys move real goods between ports and affect stock
- Transactions are atomic on the server: two players cannot buy the same last unit
- The UI shows the total and the price change **before** confirming; if the price moved, ask again

## 39. Deep-world economy, trade network and market search

Build a persistent, geographically meaningful economy that makes exploration, navigation and trade routes strategically valuable. The world should feel economically different from coast to coast: ports are not interchangeable menus with identical inventories and prices.

### 39.1 The deeper you sail, the rarer the goods

The world is divided into meaningful maritime depth / danger / exploration bands. The farther a player travels from the safe, well-connected outer waters toward remote, deep, dangerous and poorly charted regions, the more likely they are to discover rare, specialized and valuable resources.

- Outer / beginner waters: common timber, rope, food, basic metals, ordinary fish, basic repair supplies and affordable starter cargo. These regions have reliable supply, lower risk and relatively modest margins.
- Established trade waters: better-quality materials, regional specialties, uncommon crafting ingredients, luxury goods and more diverse port inventories.
- Remote / deep-sea waters: rare minerals, unusual biological materials, deep-water salvage, ancient relic components, exotic spices / commodities, monster-related materials and other high-value goods.
- Extreme / supernatural waters: exceptionally rare endgame materials, ghost-ship salvage, abyssal resources and dangerous-to-obtain commodities. These should be scarce, controlled by meaningful gameplay and never required for basic progression.

Rarity must be driven by world geography, source availability, risk, production and logistics—not simply by increasing an item's vendor price based on a hidden player-level multiplier. Make the journey and supply chain explain the value. Rare goods should have believable origins, limited production, meaningful uses and multiple possible buyers.

Do not make deeper regions an automatic guaranteed-profit exploit. Balance the opportunity with sailing time, danger, monster encounters, cargo capacity, repair costs, insurance / recovery rules if implemented, port fees, faction conflict and the possibility of loss. Ensure players can still earn a viable living in safer waters through fishing, crafting, contracts, local hauling, salvage and other activities.

### 39.2 A large network of distinct islands and ports

Players must be able to visit many islands and use their ports as a connected trading network. Each island / port needs its own economic identity and data:

- Local goods produced, gathered, refined or imported.
- Local demand, supply, stock, replenishment and shortage state.
- Goods the port buys, goods it sells, and goods it does not trade.
- Local price modifiers, taxes, tariffs, faction policy and port fees.
- Port size, storage capacity, trade throughput and service capabilities.
- Regional specialties, seasonal goods, events and temporary disruptions.
- Access requirements where appropriate, such as reputation, faction status, quest unlocks or dangerous waters.

Examples of economic identities include a timber island that exports planks and buys tools, a fishing island that exports preserved fish and buys salt / nets, a mining port that sells ore and buys food, a remote alchemist outpost that needs rare ingredients, and a military harbor that pays well for supplies during a faction campaign. These are examples, not fixed limits; create a rich data-driven system with many variations.

Trade should create natural player journeys: buy cargo where it is abundant and cheap, transport it across the ocean, and sell it where it is scarce and demanded. Players should be able to plan multi-stop routes between several islands, not only buy at one port and sell at one destination. Support cargo manifests, quantities, cargo weight / volume, ship capacity, loading and unloading, transaction receipts, route notes and trade history.

### 39.3 Dynamic prices based on demand at the exact port

Prices are local and dynamic. The buy and sell price for an item must be calculated for the specific port and the current state of that port's market—not from one global item price shared by the whole world.

The pricing model should consider at minimum:

- Local supply / stock on hand and recent replenishment.
- Local demand and recent purchase / sale volume.
- The port's baseline production and consumption rates.
- The item's regional rarity and transport difficulty.
- Current shortages, surpluses and market trends.
- Recent player trading activity, with safeguards against manipulation.
- Faction control, taxes, tariffs, embargoes and port policy where relevant.
- Dynamic world events, blockades, storms, monster activity, convoy losses and seasonal conditions where economically justified.
- A bounded base price and configurable minimum / maximum price limits.

Buying large quantities from a small port should generally reduce the remaining stock and can increase the marginal price. Selling large quantities into a saturated port should generally reduce the marginal price it offers. Prices should respond smoothly, with configurable elasticity, update intervals and recovery rates; avoid extreme instant price swings that feel arbitrary. Display the current quoted unit price, quantity available / wanted, total price, taxes / fees and a clear transaction confirmation before the player commits.

Use server-authoritative price quotes and transactions. A quote should have a short expiry and an immutable quote ID / version so a client cannot alter prices or replay a stale quote. Revalidate stock, funds, cargo capacity, permissions and price version atomically at commit time. The transaction must be all-or-nothing: never deduct currency without delivering goods, or deliver goods without charging currency. Use idempotency keys to prevent duplicate purchases after retries or reconnects.

Prevent market exploits: alternate-account manipulation, coordinated buy/sell wash trading, bot-driven price pumping, transaction replay, rapid cancel / relist abuse, exploiting market update timing, and moving goods through colluding accounts to create fake demand. Add rate limits, anomaly detection, transaction logs, per-port volume limits where appropriate, and admin review tools. Do not let a single wealthy player or guild permanently corner an essential commodity.

### 39.4 Map menu with an embedded, scrollable trade-finder tool

The in-game world map menu must include an integrated trade discovery panel / tool. It should feel like a natural part of the map UI, not a separate external website. The panel must be scrollable independently from the map and usable with mouse, keyboard and supported touch input. It must remain performant with a large number of discovered ports and market listings.

The trade finder must include:

- A text search field where the player can type an item name. Support partial matches, sensible spelling tolerance and localized item names if localization is enabled.
- A clear category selector with at least **Buy** and **Sell** modes. The selected mode changes the meaning of every result and must be visually obvious.
- Optional filters for item category, rarity, region, price range, quantity / stock, distance, port type and faction access.
- A scrollable result list of matching ports, with virtualized rows or pagination / incremental loading so thousands of possible listings do not render at once.
- For every result, show the island / port name, region, item, current local price, whether the port is buying or selling, available stock or wanted quantity, last market update / quote freshness, and relevant fees or access restrictions.
- A way to select a result and highlight / focus that island or port on the world map, with a useful route-planning action.
- Clear empty, loading, unavailable, stale-price and network-error states.
- Sorting by best price, quantity, distance, rarity or recently updated market state. Make the sort direction explicit.

**Buy mode:** Search for ports where the player can purchase the selected item. Show ports that currently have stock available and are willing to sell it, along with their current local asking price and available quantity.

**Sell mode:** Search for ports where the player can sell the selected item. Show ports that currently want / accept the item, along with their current local bid price and the quantity they are willing to buy. Do not list a port as a viable buyer if it does not accept the item or has no remaining demand, unless the UI explicitly labels the result as unavailable / zero demand.

The player must be able to choose a category (Buy or Sell), type an item name and discover matching trade opportunities across the ports they have unlocked. Search results should update efficiently, with debouncing and server-side filtering where appropriate. Do not download the entire global market database to every client.

### 39.5 Discovery and fog of war: only visited islands reveal their shops

This is a core exploration rule: **a player can only see shop / market listings for islands and ports that the player has personally visited and discovered.**

- Before visiting an island, its specific shop inventory, buy prices, sell prices, demand and stock must remain hidden from that player's trade-finder results.
- A discovered island / port becomes available in that player's trade-finder database after the server records a valid visit / discovery event.
- The discovery state is per player (or per explicitly designed account-level exploration profile), persisted server-side and synchronized across that player's sessions. Do not accidentally reveal a port because another player, guild member or faction mate visited it.
- The map may optionally show undiscovered land as silhouettes, rumors, vague chart markings or fog-of-war hints, but it must not reveal exact shop listings or live prices.
- Once a port has been visited, the player may see its known market listing in the trade finder. Clearly distinguish a last-known listing from a fresh live quote if the player is far away or the port's market has changed since last viewed.
- Visiting a port should unlock its market information, not freeze that market. Its prices and stock continue to evolve server-side even while the player is elsewhere.
- If a port is destroyed, captured, closed or temporarily inaccessible, keep discovery history but show the current status honestly.
- Admins must be able to inspect and repair discovery flags for support purposes, with a full audit log. Admins must not use player-facing discovery state as a backdoor to expose hidden markets.

The server must enforce discovery permissions. Hiding a port in the UI is not enough: API endpoints, WebSocket messages, search responses, cached payloads and client assets must not leak undiscovered port inventories or prices. Avoid global market payloads in client memory. Query only the player's discovered port IDs and only the fields needed for the current search.

### 39.6 Trade planning and map integration

Selecting a trade result should connect the economy to navigation:

- Focus the selected island / port on the world map and show its known location.
- Offer a route preview from the player's current location, including distance, estimated sailing time, likely hazards and known safe harbors where those systems exist.
- Allow adding several discovered ports to a planned trade route and rearranging the stop order.
- Estimate cargo capacity, expected purchase cost, possible sale revenue and fees using clearly labeled current quotes / last-known estimates.
- Never promise guaranteed profit. Show that prices can change before arrival and that storms, faction conflict, stock changes and other players can affect the market.
- Allow a player to save a small number of personal trade routes / favorites server-side.
- Keep map navigation and the trade-finder panel responsive; closing the panel must not reset map zoom, selected layer or current route unless the player asks it to.

### 39.7 Market simulation and scalability

Do not simulate every item in every port at high frequency. Use a scalable economy simulation:

- Persist authoritative market state per port and commodity.
- Use event-driven updates for transactions and scheduled / lazy simulation for baseline production, consumption and price recovery.
- Compute derived prices when queried or when meaningful market events occur; cache short-lived results by port / item / market version.
- Partition market services by region or shard as the world grows, while preserving a consistent authoritative transaction boundary for each port market.
- Use compact queries and indexes for discovered port IDs, item IDs, category, availability and price sorting.
- Use bounded caches and invalidation rules; never let a stale cache authorize a transaction.
- Keep market search separate from the high-frequency movement / combat simulation so market activity cannot stall sailing or combat.
- Measure query latency, transaction throughput, cache hit rate, market update cost, and per-port contention under realistic load.

### 39.8 Economy integrity and player trust

Include NPC baseline services where needed, player-to-player markets, cargo trade routes, salvage, crafting / repair resources, taxes and port fees, faction supply objectives, item sinks, currency sinks and market history. The economy should remain understandable through clear UI explanations of why a price is high or low (for example: local shortage, high demand, low stock, remote origin or faction tariff).

The economy must not collapse if one player or guild controls a route. Use multiple sources and sinks, stock constraints, caps, substitutes, alternative routes, monitoring and balancing tools. Ensure that essential progression items remain obtainable. Avoid artificial complexity before the basic trade loop is fun, but implement the underlying data model so deeper systems can be added without rewriting the market.

### 39.9 Economy administration tools

The admin portal must include an Economy / Markets section with:

- Search and inspect any island, port, item and market listing.
- View current stock, demand, baseline production / consumption, buy price, sell price, price history and recent transactions.
- Inspect why a price was calculated, including the contributing modifiers and market version.
- Configure item base prices, regional rarity, port production / consumption, price elasticity, update intervals, price floors / ceilings, taxes, fees and stock limits through validated configuration.
- Trigger a controlled market simulation tick or refresh in a test environment; production overrides must require elevated permission and a reason.
- Pause / resume a specific market or commodity during an incident without pausing the entire game economy.
- Inspect unusual price movements, suspected manipulation, transaction failures and idempotency conflicts.
- Search transaction history by player, account, port, item, time range and transaction ID.
- Perform audited corrections / refunds with reason, before-and-after values, operator identity and approval workflow for high-value changes.
- Preview configuration changes and simulate their effects before publishing them.
- Export aggregate economic telemetry without exposing unnecessary personal data.

All admin changes must be permission-gated, validated, rate-limited where appropriate and recorded in an immutable audit trail. Never silently edit player balances or inventories. Any corrective action must create a traceable ledger entry.

## 40. Monetization policy

If monetization is introduced later, design it ethically:

- Cosmetics.
- Optional account conveniences that do not decide combat.
- Expansion / content access only if the product model requires it.
- No direct sale of unbeatable combat power.
- No opaque loot box mechanics.
- Clear purchase confirmation and refund support.
- Admin purchase audit tools.
- Regional legal compliance.

Do not implement monetization until the core game loop, account security, economy integrity and player trust are solid.

# PART 7: MMO TECHNOLOGY

## 41. Player accounts and authentication

Players must authenticate through a real account system or Discord.

Support:

- Email/password or secure passwordless email login.
- Discord OAuth 2.0 sign-in.
- Account linking so a Discord identity can be linked to an existing game account.
- Secure session management.
- Account recovery.
- Email verification where applicable.
- Age / terms acknowledgement as legally required.
- Display name and unique player identity.
- Account status and ban / suspension checks.
- Optional MFA for privileged/admin accounts.
- Secure logout and session revocation.
- Account deletion / privacy request workflow appropriate to applicable law.

Do not make Discord the only possible login route. Discord OAuth must use the server-side authorization-code flow, state validation, exact redirect URI allowlisting, secure token handling and PKCE where applicable. Never expose client secrets in the browser.

Use a mature identity approach or implement a well-reviewed auth layer. Passwords must be hashed with a current password hashing algorithm such as Argon2id (with appropriate parameters). Never store plaintext passwords. Use secure, HttpOnly, SameSite cookies where suitable; protect state-changing requests against CSRF. Use rate limits, abuse detection and account enumeration protections.

The game client must never be trusted to assert:

- Player faction.
- Player level or XP.
- Currency balances.
- Inventory.
- Ship ownership.
- Equipment stats.
- Quest completion.
- Damage dealt or received.
- PvP legality.
- Loot outcomes.
- Admin permissions.

The server is authoritative for all valuable state.

## 42. 10,000 concurrent players: explicit scalability target

The target is **10,000 concurrent players per logical server deployment / world shard**, subject to load testing and infrastructure capacity. This is an engineering target, not an unsupported guarantee.

The architecture must not attempt to broadcast every entity to every player. Players should receive only relevant nearby state.

### 42.1 Core principles

- Server-authoritative gameplay.
- Horizontal scaling.
- Region / zone partitioning.
- Spatial interest management.
- AOI (Area of Interest) subscriptions.
- Adaptive update rates.
- Compact binary network messages where justified.
- Client interpolation and limited prediction.
- Backpressure and congestion handling.
- Persistent data separated from transient simulation.
- Stateless or replaceable gateway services where possible.
- Metrics, tracing, profiling and load tests from early development.

### 42.2 Suggested logical services

Do not prematurely create dozens of microservices. Start with a modular monolith or a small set of well-separated services, then split hot paths when measurements justify it.

Potential service boundaries:

1. **Identity / Auth** — login, Discord OAuth, account linking, sessions.
2. **Gateway / Realtime Edge** — WebSocket or suitable transport termination, authentication and routing.
3. **World / Zone Simulation** — ship movement, combat, NPCs, weather state, encounters and AOI.
4. **Persistence** — player profile, inventory, ships, quests, economy and progression.
5. **Social** — friends, guilds, chat, parties and reports.
6. **Economy / Market** — trading, listings, transactions, taxes and anti-duplication controls.
7. **Admin / Operations API** — privileged actions and operational controls.
8. **Analytics / Telemetry** — metrics, events and reporting.
9. **Content / Configuration** — versioned world, quest, item and event definitions.

### 42.3 10K player architecture

Design for:

- Multiple world regions or zones.
- Multiple simulation workers / processes.
- Region ownership and controlled handoff between workers.
- Interest grid, spatial hash, quadtree or another benchmarked spatial structure.
- Per-player AOI with a configurable radius and visibility rules.
- Separate visibility for ships, NPCs, projectiles, chat, ports and environmental entities.
- Dynamic update frequency based on distance, velocity, combat state and importance.
- Nearby combat participants receive high-frequency updates.
- Distant ships receive low-frequency or coarse updates.
- Far-away entities are not streamed as detailed simulation.
- Server-side entity caps and spawn budgets.
- Backpressure protection.
- Connection limits and graceful queueing.
- Reconnection and state resynchronization.
- Load shedding for non-critical ambient simulation before critical combat or persistence.
- Horizontal scaling of gateways and simulation workers.
- No single process should be responsible for all 10,000 players' high-frequency simulation if profiling shows it cannot sustain the load.

The existing prototype uses a 15 Hz authoritative simulation, WebSocket snapshots and a 3x3 interest grid. Treat these as useful prototype experiments, not necessarily final production settings. Benchmark tick rates, update frequency, binary protocols and transport choices. Do not blindly increase tick rate: higher rates cost CPU and bandwidth.

### 42.4 Networking

Research and compare:

- WebSocket with binary messages.
- WebTransport / datagrams where browser and deployment support are adequate.
- Reliable ordered messages for account, inventory and transactional actions.
- Unreliable or sequenced updates for rapidly changing positions where suitable.
- Compression and delta snapshots.
- Snapshot interpolation.
- Client-side prediction for local ship movement, with server reconciliation.
- Sequence numbers, timestamps and entity generations.
- Interest enter / update / leave messages.
- AOI hysteresis to prevent rapid subscribe/unsubscribe thrashing.
- Rate limits and payload validation.

Do not use JSON for every high-frequency position update if a compact binary schema materially improves performance. JSON remains acceptable for low-frequency APIs and admin tooling.

### 42.5 Entity update policy

Create an explicit policy table and tune it with profiling. Example starting point, not a hard-coded promise:

| Entity / situation | Update strategy |
|---|---|
| Player ship in active combat | High-frequency state |
| Nearby player ship, not in combat | Medium-frequency state |
| Distant visible ship | Low-frequency / coarse state |
| NPC in active encounter | High or medium, based on combat |
| Distant NPC | Simplified / low-frequency |
| Ambient wildlife | Cosmetic client simulation where safe |
| Weather | Region-level event updates |
| Inventory / currency | Transactional reliable updates |
| Quest state | Event-driven reliable updates |
| Chat | Reliable, rate-limited, channel-scoped |

### 42.6 Zone handoff

When a player moves between simulation regions:

- Determine destination worker / zone.
- Prepare a handoff token and authoritative state snapshot.
- Transfer ownership safely.
- Avoid duplicate control of the same entity.
- Preserve session and connection where possible.
- Rebuild AOI subscriptions.
- Handle combat / projectiles crossing boundaries.
- Handle failures and retries.
- Log handoff metrics and errors.

Avoid a visible loading screen for ordinary nearby region transitions if the architecture can stream seamlessly.

## 43. Networking starting values

### 43.1 Starting values

- Spatial hash grid with 500 m cells; each client subscribes to its cell and neighbors (view radius about 1,500 m)
- At most 60 ships at full rate; farther or extra entities update less often or aggregate
- Send spawn once, then deltas; quantize positions and angles
- Simulation 20 Hz; snapshots 10 Hz near, 2 to 5 Hz far
- Client predicts its own ship, reconciles with the server, interpolates others with about 150 ms buffer
- Binary protocol defined once in `/shared`, with a version number

### 43.2 Budgets

| Measure | Target |
|---|---|
| Download per client, average | 20 KB/s or less (10,000 players is then about 1.6 Gbit/s out) |
| Download per client, crowded battle | 50 KB/s or less |
| Upload per client | 5 KB/s or less |
| Region tick time, p99 | under 30 ms of the 50 ms budget |
| Input to visible response | immediate by prediction |

### 43.3 Regions

33 logical regions: 3 corners x 9 zones (layers 0 to 8), plus layers 9 to 14 in the center. Several quiet regions can share one process. Crowded regions split into channels (400 players to join, 600 at most in a battle, configurable), and friends and groups join the same channel.

## 44. Server-authoritative simulation

The server controls:

- Position validation and movement limits.
- Sailing physics and wind modifiers.
- Collision and combat outcomes.
- Projectile creation and impacts.
- Health, sinking and respawn.
- XP and currency awards.
- Inventory and cargo.
- Quest objective validation.
- Monster behavior and loot.
- PvP legality.
- Safe-zone enforcement.
- Faction and guild state.
- Market transactions.
- World events.
- Admin action audit records.

The client controls presentation and input intent, not outcomes.

Use deterministic or carefully bounded simulation where helpful. Avoid trusting client clocks, client coordinates or client-reported cooldown completion.

## 45. Persistence and data design

Research the best database choices for the current scale and operational budget. A sensible starting architecture is:

- PostgreSQL for durable relational player, account, inventory, guild, quest and economy data.
- Redis or an equivalent in-memory system for ephemeral session / cache / coordination use cases where appropriate.
- Object storage for assets, backups, logs and generated reports.
- A message broker only when asynchronous service boundaries require it.
- Analytics store / warehouse when event volume justifies it.

Do not add technology for fashion. Explain every component's role and operational cost.

### 45.1 Data model areas

- Accounts.
- External identity links.
- Sessions / refresh tokens.
- Player profiles.
- Characters / captains if the design supports multiple.
- Factions and faction membership.
- Ships and ship ownership.
- Ship configuration / equipment.
- Inventory and item stacks.
- Cargo and storage.
- Currency ledger.
- XP / level / reputation.
- Quest definitions and player quest state.
- Discoveries / map exploration.
- Ports and ownership.
- Guilds / ranks / members.
- Friends / blocks.
- Chat moderation records.
- Market listings and transactions.
- Mail / notifications.
- World events.
- Admin users / roles / permissions.
- Audit log.
- Bans, mutes, sanctions and appeals.
- Purchase records if monetization is later introduced.
- Versioned content configuration.

### 45.2 Economy integrity

- Use transactions for currency and item transfers.
- Use idempotency keys for operations that may be retried.
- Maintain an auditable ledger for currency creation and destruction.
- Never directly overwrite balances without a reason and audit record.
- Prevent duplicate item grants.
- Prevent market double-spending and race conditions.
- Add limits and anomaly detection for high-value transactions.
- Support rollback or compensation workflows for operational mistakes.
- Keep admin grants and economy adjustments auditable.

## 46. Security and anti-cheat

Assume clients can be modified, automated and malicious.

Implement:

- Server-side validation for all state-changing actions.
- Schema validation for every API and network message.
- Rate limits by account, IP, session and action type.
- Replay protection where relevant.
- Anti-duplication and transaction integrity.
- Movement and speed anomaly detection.
- Impossible cooldown and fire-rate detection.
- Inventory and currency anomaly detection.
- Bot / automation signals without relying on one brittle heuristic.
- Suspicious activity logging.
- Secure admin MFA and least-privilege access.
- CSRF, XSS, SQL injection and SSRF protections.
- Secrets management.
- Dependency scanning and patch process.
- Backups and restore drills.
- Security incident runbooks.
- Admin audit trail.
- Permission checks on the server, not just hidden UI controls.

Do not ship secret keys, admin tokens, database credentials or OAuth secrets in the client bundle or repository.

# PART 8: ADMINISTRATION

## 47. Admin portal: first-class product

Build a separate, secure administrative web application. It must be usable by game operators, moderators, community managers, support agents, economy designers, quest designers and developers.

The admin portal must not be a hidden page with one shared hardcoded password. The existing prototype's local admin route and development token are not acceptable production authentication. Replace prototype credentials with real role-based access control, MFA for privileged roles, session management, audit logs and environment-specific secrets.

### 47.1 Admin design principles

- Clean, professional, responsive dashboard.
- Fast search and filtering.
- Clear confirmation for destructive actions.
- Preview before publishing content changes.
- Role-based permissions.
- Every privileged action audited.
- No silent destructive operations.
- Bulk actions require clear scope and confirmation.
- Support safe undo / compensation where possible.
- Sensitive data masked by default.
- Admin actions must call protected server APIs.
- Admin portal should work independently of the game client.

## 48. Admin roles and permissions

Create granular RBAC permissions. Example roles:

### 48.1 Super Administrator
- Full operational control.
- Manage admin roles and permissions.
- Emergency server controls.
- Access security and audit tools.
- Cannot erase audit history.

### 48.2 Game Administrator
- Player management.
- World configuration.
- Event operations.
- Economy controls within assigned limits.
- Server status and operational actions.

### 48.3 Moderator
- Reports and player conduct.
- Mute, warn, temporary ban within limits.
- Chat review.
- Appeals queue.
- No economy or account credential access.

### 48.4 Support Agent
- Search player account.
- View relevant account status and transaction history.
- Assist with recovery workflows.
- Submit controlled compensation requests.
- Cannot grant themselves privileges or directly edit balances.

### 48.5 Game Designer
- Quest and content authoring.
- NPC / encounter configuration.
- Item and progression configuration.
- Preview and staging.
- Publish only with required approval.

### 48.6 Community Manager
- Announcements.
- Scheduled events.
- News and message-of-the-day.
- Community metrics.
- No privileged account or economy actions.

### 48.7 Economy Manager
- Market and economic dashboards.
- Item / currency sinks and sources.
- Configurable economic events.
- Approval workflow for high-impact grants or changes.

### 48.8 Read-only Analyst
- Metrics and reports.
- No player mutation.
- No configuration publishing.

Permissions must be granular and checked server-side. Support least privilege and dual approval for especially sensitive actions.

## 49. Admin dashboard modules

### 49.1 A. Overview dashboard

Show:

- Online players now.
- Peak concurrent users.
- Active sessions.
- Players by faction.
- Players by region.
- New registrations.
- Authentication failures.
- Server / zone health.
- Average and p95 latency.
- Tick duration and missed ticks.
- CPU / memory / network utilization.
- Database latency and connection pool.
- Error rate.
- Active world events.
- Reports waiting for moderation.
- Economy anomalies.
- Recent admin actions.

Include time-range filters and drill-down links.

### 49.2 B. Player management

Search by:

- Account ID.
- Character / captain name.
- Display name.
- Discord ID (restricted).
- Email (restricted and masked).
- Guild.
- Faction.
- Last login.
- Status.

Player profile view:

- Account status.
- Character data.
- Level / XP / reputation.
- Faction and guild.
- Owned ships.
- Inventory summary.
- Currency ledger.
- Quest progress.
- Recent sessions.
- Recent sanctions.
- Reports.
- Support notes with access control.
- Transaction history.
- Relevant security flags.

Actions, permission-gated:

- Warn.
- Mute / unmute.
- Temporary ban.
- Permanent ban with elevated approval.
- Suspend / restore account.
- Reset a stuck character location.
- Move player to a safe harbor.
- Revoke sessions.
- Grant or remove a narrowly defined item / currency amount through audited workflows.
- Adjust level / XP only with a reason and audit record.
- Add internal support note.
- Review and resolve reports.

Never expose passwords, OAuth access tokens or raw secrets to support staff.

### 49.3 C. Moderation and player safety

- Reports inbox.
- Report categories and severity.
- Evidence and message context.
- Player history.
- Case assignment.
- Internal notes.
- Warning / mute / ban workflows.
- Appeal review.
- Escalation.
- Repeat offender detection.
- Audit trail.
- Configurable retention.
- Abuse and spam signals.

### 49.4 D. World and region management

- View region list and live status.
- See active population per region.
- Inspect faction ownership / influence.
- Adjust region configuration through versioned config.
- Enable / disable an event region.
- Schedule weather events.
- Inspect spawn density.
- Inspect NPC / monster counts.
- Trigger controlled maintenance mode.
- Restart or drain a region worker using safe orchestration.
- Inspect handoff failures.
- See map / zone health.

Do not allow an admin to teleport, spawn or modify entities without server validation and logging.

### 49.5 E. Quest and content management

- Quest editor.
- Objective builder.
- Prerequisite editor.
- Reward table editor.
- Faction / level restrictions.
- Localization fields.
- Quest preview / simulation.
- Version history.
- Draft / staging / published states.
- Approval workflow.
- Rollback to prior version.
- Analytics: accept, complete, abandon, fail and time-to-complete.

### 49.6 F. Items, ships and equipment

- Item catalog.
- Ship catalog.
- Equipment definitions.
- Stats and balance values.
- Rarity tiers.
- Drop tables.
- Crafting recipes.
- Cosmetic catalog.
- Faction restrictions.
- Versioned publishing.
- Preview and validation.
- Change impact report.

### 49.7 G. Economy management

- Currency sources and sinks.
- Average balances.
- Wealth distribution.
- Market volume.
- Price trends.
- Item supply and demand.
- Suspicious transfer patterns.
- High-value trade alerts.
- Transaction search.
- Ledger inspection.
- Controlled compensation workflow.
- Economic event configuration.
- No arbitrary unlogged balance editing.

### 49.8 H. Faction and guild management

- Population and activity.
- Territory / port control.
- Campaign scores.
- Guild roster.
- Guild roles.
- Guild reports.
- Faction balance indicators.
- Underdog support configuration.
- War / campaign scheduling.

### 49.9 I. Live events

- Event templates.
- Start / end scheduling.
- Region selection.
- Weather presets.
- Monster / NPC encounter settings.
- Objectives and rewards.
- Global announcement.
- Preview mode.
- Staged launch.
- Emergency stop.
- Event telemetry.
- Post-event report.

### 49.10 J. Server operations

- Server / worker list.
- Zone ownership.
- Health and uptime.
- CPU, memory, network.
- Tick and queue metrics.
- Active connections.
- Message rates.
- Database pool and latency.
- Error logs.
- Deploy version.
- Feature flags.
- Maintenance mode.
- Graceful drain / restart.
- Incident history.
- Runbook links.

### 49.11 K. Analytics and retention

- DAU / WAU / MAU.
- New player funnel.
- Tutorial completion.
- Day 1 / Day 7 / Day 30 retention.
- Session length.
- Churn indicators.
- Level distribution.
- Quest completion.
- Ship usage.
- Faction balance.
- PvP activity.
- PvE activity.
- Economy health.
- Region popularity.
- Event participation.
- Performance by device tier.

Collect only data needed for product operation and follow applicable privacy rules.

### 49.12 L. Announcements and communication

- MOTD.
- Login announcement.
- In-game news.
- Scheduled messages.
- Faction-specific announcement.
- Emergency maintenance notice.
- Localization.
- Preview.
- Publish / expire.
- Audit history.

### 49.13 M. Audit and configuration history

Every privileged action must record:

- Admin account.
- Role and permission used.
- Timestamp.
- Target entity.
- Action type.
- Before / after values where appropriate.
- Reason / ticket reference.
- Request ID.
- Source IP / session metadata as appropriate.
- Approval record if required.
- Result / failure.

Audit records must be append-only from the application's perspective and protected from ordinary admin deletion.

## 50. Admin safety workflows

For high-impact actions, use:

- Preview.
- Reason required.
- Confirmation.
- Permission check.
- Optional second-person approval.
- Execution with idempotency.
- Audit record.
- Result confirmation.
- Rollback / compensation procedure.

Examples requiring extra safeguards:

- Permanent bans.
- Mass player grants.
- Economy multipliers.
- Global weather or world state changes.
- Region shutdown.
- Server maintenance mode.
- Large content publication.
- Faction balance changes.
- Bulk account actions.

# PART 9: ART, AUDIO, INTERFACE AND PERFORMANCE

## 51. Art and asset pipeline

Use a consistent, documented asset pipeline.

Requirements:

- Prefer glTF / GLB for runtime 3D assets.
- Use meshopt and/or Draco where appropriate and benchmark decode cost.
- Use KTX2 / Basis Universal for texture compression where supported.
- Use texture atlases or arrays where appropriate.
- Generate LODs and collision proxies.
- Define naming and folder conventions.
- Define scale, axis and material conventions.
- Validate assets automatically in CI.
- Keep source assets separate from optimized runtime assets.
- Track licenses and provenance for every external asset.
- Do not use assets with unclear rights.
- Avoid downloading or redistributing copyrighted game assets from reference games.
- Use original, licensed, public-domain or properly purchased content.

Create a visual asset checklist for every island, ship, monster, port and major prop.

## 52. Audio design

Audio is essential to making the sea feel alive.

Build layered audio:

- Ocean ambience.
- Wind and rigging.
- Hull creaks.
- Sails flapping.
- Waves against shore.
- Rain and thunder.
- Distant seabirds.
- Port ambience.
- Bells and lighthouses.
- Cannon fire and impacts.
- Monster calls.
- Ghost ship audio.
- Faction-specific port themes.
- Region-specific music.
- Combat intensity layers.

Use spatial audio / distance attenuation where supported. Avoid audio spam from ambient entities. Add separate sliders for master, music, ambience, effects and voice/chat if present.

## 53. UI / UX

The game UI should be premium, readable and maritime.

Required screens:

- Landing / login.
- Account linking.
- Character / captain creation.
- Faction selection.
- Tutorial.
- Main HUD.
- World map.
- Minimap / compass.
- Quest journal.
- Inventory / cargo.
- Ship management.
- Equipment.
- Port services.
- Market / trading.
- Guild / fleet.
- Friends / chat.
- Settings.
- Notifications.
- Death / sinking / respawn.
- Help / support / report.
- Patch notes / news.

HUD should prioritize:

- Ship health.
- Speed / sail state.
- Wind direction.
- Compass / heading.
- Current region and danger level.
- Target / combat information.
- Quest objective.
- Interaction prompts.
- Currency and key resources.

Do not cover the beautiful world with oversized UI. Use contextual panels and a clean information hierarchy. Support multiple resolutions and aspect ratios. Provide scalable UI and accessibility settings.

## 54. Client streaming: load only what is needed

The player must not download or keep the entire world active.

Implement a streaming system based on:

- Current region.
- Camera frustum.
- Distance.
- Player velocity and heading.
- Likely next region.
- Asset dependency graph.
- Priority.
- Memory budget.
- Network bandwidth.
- Device capability.

### 54.1 Streaming rings

Use configurable rings around the player:

- **Ring 0 — Immediate:** ship, nearby water detail, nearby players, active combat, nearby island geometry and collision.
- **Ring 1 — Near:** nearby islands, ports, NPCs, vegetation and props.
- **Ring 2 — Mid:** island silhouettes, distant ships, large landmarks, coarse NPC activity.
- **Ring 3 — Far:** horizon silhouettes, low-detail islands, sky and atmosphere.
- **Unloaded:** assets and entities outside relevance and prediction windows.

The rings should adapt to speed, heading, camera and hardware. Preload the next likely region without loading every adjacent asset.

### 54.2 Asset lifecycle

- Request assets by stable IDs / manifests.
- Deduplicate in-flight requests.
- Prioritize critical assets.
- Support cancellation when the player changes direction.
- Cache reusable assets.
- Dispose GPU resources when no longer needed.
- Avoid leaks from materials, textures, render targets and observers.
- Use memory budgets and LRU or equivalent eviction.
- Keep a safety reserve for combat and UI.
- Show a graceful low-detail fallback if a high-quality asset is not ready.

### 54.3 Rendering optimization

Use measured techniques, as appropriate:

- Thin instances for repeated trees, rocks, props and debris.
- Hardware instancing for repeated objects.
- LOD and impostors.
- Frustum and occlusion culling.
- Merged static geometry where it helps.
- Texture compression and mipmaps.
- Dynamic resolution / hardware scaling.
- Shadow distance and cascade tuning.
- Reflection resolution scaling.
- GPU particle budgets.
- Reduced far-distance update frequency.
- Avoid per-frame allocations.
- Reuse vectors, matrices and typed arrays in hot paths.
- Avoid excessive draw calls and material switches.
- Avoid large numbers of individual scene observers.
- Avoid unnecessary physics bodies for cosmetic objects.

Do not optimize blindly. Profile CPU, GPU, memory, draw calls, network bandwidth and server tick time.

## 55. Performance targets and budgets

Define and publish realistic target profiles. These are initial engineering targets to validate, not guarantees:

### 55.1 High profile
- 60 FPS target on a capable desktop.
- High-quality ocean and reflections.
- Detailed nearby islands.
- Higher shadow and effect budgets.
- Higher draw distance.

### 55.2 Medium profile
- 60 FPS target on mainstream desktop / laptop where feasible.
- Reduced reflections and shadows.
- Lower vegetation density at distance.
- Moderate ocean simulation resolution.
- Controlled particle counts.

### 55.3 Low profile
- Stable 30–60 FPS depending on hardware.
- Reduced resolution and effects.
- Simplified far islands.
- Reduced reflection quality.
- Reduced particle density.
- Lightweight ocean fallback.

### 55.4 Performance measurements

Track:

- Average FPS.
- 1% low FPS.
- Main-thread frame time.
- GPU frame time where available.
- Draw calls.
- Active meshes.
- Active particles.
- Texture memory.
- Geometry memory.
- JS heap.
- Network bytes per second.
- Snapshot decode time.
- Client prediction error.
- Server tick duration.
- Server CPU and memory per 1,000 players.
- Database latency.
- Gateway queue depth.

Create repeatable benchmark scenes and load-test scripts. Record hardware, browser, resolution, quality settings, asset versions and test scenario. Do not report performance based on one machine or an empty scene.

## 56. Client budgets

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

# PART 10: TESTING AND OPERATIONS

## 57. Automated testing

Build a test pyramid:

### 57.1 Unit tests
- XP calculations.
- Sailing math.
- Wind effects.
- Damage calculations.
- Loot tables.
- Quest prerequisites.
- Faction rules.
- Safe-zone rules.
- Economy transactions.
- Permissions.

### 57.2 Integration tests
- Authentication.
- Discord account linking.
- Session renewal and revocation.
- Player persistence.
- Inventory transactions.
- Quest completion.
- Market transactions.
- Admin APIs.
- Zone handoff.
- WebSocket reconnect.

### 57.3 End-to-end tests
- New account to first login.
- Choose faction.
- Complete tutorial.
- Sail to a quest.
- Fight NPC ship.
- Earn XP and loot.
- Return to port.
- Repair and upgrade.
- Disconnect and reconnect.
- Admin searches player and reviews activity.

### 57.4 Load tests
- 100, 500, 1,000, 3,000, 5,000 and 10,000 simulated clients.
- Dense hub.
- Distributed open-world population.
- Large fleet battle.
- High monster / NPC activity.
- Mass reconnect after network interruption.
- Gateway failure.
- Zone worker failure.
- Database latency.
- Chat burst.
- Event start surge.

Load tests must simulate realistic AOI distributions and message rates. A test that opens 10,000 idle sockets is not proof of 10,000-player gameplay capacity.

## 58. Observability

Use structured logs, metrics and tracing.

Monitor:

- Client errors.
- API errors.
- Auth failures.
- WebSocket disconnects.
- Gateway queue depth.
- AOI entity counts.
- Snapshot sizes.
- Tick overruns.
- Zone handoff latency.
- Database pool saturation.
- Slow queries.
- Economy anomalies.
- Quest failures.
- Asset load failures.
- Client memory growth.
- Shader compile failures.
- GPU fallback rates.

Provide dashboards and alerts with severity levels. Avoid collecting sensitive personal data unnecessarily.

## 59. Deployment and environments

Create separate:

- Local development.
- Automated test.
- Staging.
- Production.

Requirements:

- Environment-specific secrets.
- Reproducible builds.
- Database migrations.
- Backups.
- Restore testing.
- Health checks.
- Graceful shutdown.
- Rolling deploys where possible.
- Feature flags.
- Versioned content.
- Rollback plan.
- CDN and asset cache strategy.
- DDoS / abuse mitigation plan.
- Incident response runbooks.

Never deploy experimental schema or world config changes directly to production without validation and rollback planning.

## 60. Definition of done

A feature is not done because the code compiles.

A feature is done only when:

- Its behavior is implemented.
- It is integrated into the real game.
- It has server-side validation where needed.
- It has appropriate tests.
- It has error handling.
- It is observable.
- It has documentation.
- It has been tested under relevant performance conditions.
- It has a clear user experience.
- Its security and permissions have been reviewed.

## 61. Map change checklist

- [ ] Unit tests pass for the 3 corners, the center, every boundary and outside points
- [ ] A top-down debug view shows 1 safe tip and 8 parallel bands per corner, and 6 nested zones in the center, all evenly spaced
- [ ] Factions cannot enter enemy safe zones, and can go everywhere else
- [ ] No jitter or water shimmer at all three corners (test with a debug-only camera move)
- [ ] Memory stays stable during a long voyage across many chunks
- [ ] Frame rate is no worse than before the change
- [ ] Screenshots taken and checked

## 62. References

- https://barthpaleologue.github.io/Blog/posts/ocean-simulation-webgpu
- https://doc.babylonjs.com
- https://doc.babylonjs.com/
- https://doc.babylonjs.com/features/featuresDeepDive/importers/assetContainers
- https://doc.babylonjs.com/features/featuresDeepDive/importers/incrementalLoading
- https://doc.babylonjs.com/features/featuresDeepDive/mesh/LOD
- https://doc.babylonjs.com/features/featuresDeepDive/mesh/copies/instances
- https://doc.babylonjs.com/features/featuresDeepDive/physics
- https://doc.babylonjs.com/features/featuresDeepDive/physics/havokPlugin
- https://doc.babylonjs.com/features/featuresDeepDive/scene/sceneOptimizer/
- https://doc.babylonjs.com/setup/support/webGPU
- https://doc.babylonjs.com/toolsAndResources/assetLibraries/materialsLibrary/waterMat
- https://docs.discord.com/developers/topics/oauth2
- https://forum.babylonjs.com
- https://github.com/Antarcy/they-drown
- https://github.com/BabylonJS/Babylon.js
- https://github.com/Popov72/OceanDemo
- https://github.com/uNetworking/uWebSockets.js
- https://playground.babylonjs.com/#YX6IB8#758
- https://popov72.github.io/OceanDemo/
- https://store.steampowered.com/app/2948190/World_of_Sea_Battle/
- https://www.babylonjs.com/specifications/
- https://www.darkorbit.com/
- https://www.worldofseabattle.com/

Verify current versions and licenses. Inspiration games are references only: copy nothing from them.

# PART 11: STEP-BY-STEP PROMPTS

## Rules block (paste before every step)

```text
You are working on "They Drown", an existing browser MMO about pirate-era ships, built with Babylon.js.

Rules:
1. Read docs/AUDIT.md, docs/PROGRESS.md and the files you will change BEFORE editing.
2. The game already works. Improve it. Never rewrite a working system without proof that the new one is better.
3. Follow "Binding decisions" in docs/SPEC.md and read the sections this step needs. Check the installed library versions and their type definitions before using an API. Never invent a method.
4. Make small changes. After each one, run the build and the game and read the real errors.
5. For visual work, take screenshots before and after, and look at them.
6. Never say something works if you did not run it.
7. The server decides anything that matters: position, damage, loot, money, XP.
8. Do only this step. Write other ideas in docs/IDEAS.md.
9. You may use the internet and take as long as you need. Note useful sources in docs/RESEARCH.md.
10. At the end, update docs/PROGRESS.md: done, not done, bugs, how you tested.
```


### Phase 1: Foundations

#### Step 0: Understand the game

```text
Read the whole repository and run the game. Change no game code.
Write docs/AUDIT.md with:
- folder structure and what each file does
- how to install, run and build
- what runs on the client and what runs on the server
- each feature marked: works / partly works / fake / missing
- every way a player could cheat
- FPS, draw calls, memory, download size
- the 10 biggest problems, ordered by player impact
Take screenshots of every screen.
```

**Done when:** you can read AUDIT.md and agree it describes your game.

#### Step 1: Safety net

```text
Add a safety net before changing features:
- a debug overlay (key F3): FPS, frame time, draw calls, triangles, players, KB/s, position, zone
- automated tests for the main rules: movement, damage, XP, money
- a script that starts the game, takes screenshots from fixed camera views and saves them in docs/shots/
- one command that runs type check or lint, tests and build
Split any file that is too large to read in one pass, without changing behavior.
```

**Done when:** one command checks the project, and before/after screenshots are easy.

#### Step 2: Server authority

```text
Using docs/AUDIT.md, move every decision that matters to the server.
The client sends only intentions (throttle, helm, fire, use skill, buy, sell).
The server validates range, cooldown, ammunition, speed and money.
Add rate limits and input validation on every message.
Keep sailing smooth with client prediction and interpolation.
Write a test client that tries to cheat and prove that each attempt fails.
```

**Done when:** editing the browser code gives no speed, gold or damage.


### Phase 2: Make it beautiful

#### Step 3: Sky and horizon

```text
The sky looks flat and grey and the horizon is a hard line.
Add a realistic sky with sun, clouds and atmospheric haze, so sea and sky blend far away.
Add a day and night cycle shared by all players, with a readable night (moon, ship lanterns).
Make the water reflect the current sky. Keep the existing ocean.
Also find the long white lines and the plain cone in the distance. If they are debug or
placeholder shapes, hide them or replace them with real buoys, reefs or beacons.
```

**Done when:** a screenshot with the HUD hidden looks like a painting, not a test scene.

#### Step 4: Ocean and weather

```text
Keep the current ocean as the minimum quality.
Add weather presets: calm, breeze, rain, storm, fog, ghost mist.
Each changes wave height, foam, water color, fog, light and rain together.
The server chooses the weather per zone and all players there see the same.
Blend over 30 to 90 seconds, never instantly.
Reduce visible tiling in the distance. Provide a fallback for browsers without WebGPU.
```

**Done when:** you can tell the weather apart instantly, with no visible popping.

#### Step 5: The ship must feel alive

```text
Improve how the player's ship looks and feels:
- it pitches and rolls with the actual waves
- bow spray and a wake that fades
- sails fill according to wind direction
- camera: smooth follow, zoom with the wheel, rotate with the mouse, slight shake on impacts
- the ship reads clearly on screen at default zoom
- damage shows: torn sails, smoke, fire, listing, then sinking
```

**Done when:** sailing for two minutes with no goal is already pleasant.

#### Step 6: Islands

```text
Build an island generator from a seed and a biome (tropical, jungle, rocky, volcanic, swamp, cursed).
Each island needs: irregular coast, cliffs, beach, wet sand, shallow turquoise water,
shore foam, dense vegetation moving in the wind, docks or landmarks, and at least 3 levels of detail.
Use only assets with a license that allows commercial use, listed in CREDITS.md.
Collision on the server must match the visible coast.
Make ONE island excellent first and show screenshots at 50 m, 300 m and 2 km before making more.
```

**Done when:** you are happy with that first island. Do not accept cones or smooth blobs.


### Phase 3: Make it fun

#### Step 7: Sailing

```text
Make wind matter: speed depends on the angle between sails and wind, never fully stuck.
Ships have weight: acceleration, turning circle, drift.
Show wind direction and best angle clearly in the HUD.
Full Sail gives more speed but less control. Keep W/S and A/D, and make keys rebindable (AZERTY too).
All values go in a data file so they can be tuned.
```

**Done when:** choosing your heading is a real decision.

#### Step 8: Combat

```text
Improve combat, keeping the existing hotbar (Auto-Attack, Broadside, Repair, Full Sail, The Deep Calls):
- click to lock a target and see its health, distance and faction
- firing arcs on port and starboard shown on the water
- cannonballs with arc, smoke, splashes, splinters and sound
- damage numbers, hit flash, clear sinking
- ammunition types: round (hull), chain (sails), grape (crew), spectral (ghosts)
- loot floats on the water after a kill
Server validates every shot.
```

**Done when:** a fight is readable and each hit feels strong.

#### Step 9: Enemies

```text
Add enemies as data files so new ones are easy to add:
- merchants that flee, patrols that chase, pirates that circle to broadside
- sharks, sea serpent, giant crab, kraken with visible warnings before attacks
- ghost ships that come out of the fog
- one world boss that needs many players, with loot shared by contribution
Difficulty follows the zone layer.
```

**Done when:** three different enemies require three different tactics.

#### Step 10: A living sea

```text
The ocean must never feel empty.
Add trade convoys on real routes, NPC battles, gulls, dolphins, whales, floating wrecks,
crates, messages in bottles, and timed world events announced to players.
Run full logic only near players and cheap simulation far away.
```

**Done when:** you see something interesting at least every minute of sailing.

#### Step 11: First hour and quests

```text
Make the first 10 minutes excellent. Keep "Voyage 1: First Tides".
A new player learns to move, fire, repair, loot and sell by doing, with short hints.
Show the next objective with a marker on screen and on the map.
Continue the Voyages with a story about why the dead rise from the sea.
Add daily missions and hunting contracts. Quests are data files tracked by the server.
```

**Done when:** a friend who never played finishes Voyage 1 without your help.

#### Step 12: Progression

```text
Make every session move the player forward:
levels unlock skills and ships; ship upgrades for hull, sails, cannons, hold and crew;
faction rank and honor from PvP; achievements; leaderboards; cosmetic sails and figureheads.
Show what unlocks next. Add anti-farming rules. No pay-to-win.
Save everything in the database.
```

**Done when:** a player always knows their next goal.


### Phase 4: The big world

#### Step 13: New map

```text
Apply the map sections of docs/SPEC.md exactly (size, zones, safe zone, progression, borders, technology).
Change only the map size and layers. No teleport and no new feature.
```

**Done when:** every item in the map change checklist is true.

Note: at 100 times bigger, travel takes 100 times longer at the same speed. Test `MAP_SCALE = 10` first and sail it before using 100.

#### Step 14: Economy

```text
Add trading between many island ports.
Goods get rarer and more valuable toward the center layers.
Each port produces some goods (cheap) and demands others (expensive).
Prices are local and dynamic: buying raises the price, selling lowers it, stock recovers slowly.
Buying then selling at the same port must always lose money.
Transactions are atomic on the server and logged. Cargo can be lost when sunk in dangerous zones.
```

**Done when:** a long risky route earns clearly more than a short safe one.

#### Step 15: Market search on the map

```text
Inside the map screen, add a scrollable market panel:
type an item name, choose Buy or Sell, and see every matching port with price, stock,
layer and distance. Sort by price or distance. Clicking a port shows it on the map.
The player only sees ports they have visited. The server must never send other ports' data.
```

**Done when:** unvisited shops cannot be seen, even in the browser's network tab.


### Phase 5: Make it an MMO

#### Step 16: Accounts

```text
Sign-in by email account (verified, password hashed with Argon2id, reset link) or Discord
(OAuth2 code flow with state and PKCE, secret kept on the server). Allow linking both.
Unique captain names. Remove guest access, after planning how current characters are kept.
```

**Done when:** you can leave, come back on another device and find your ship.

#### Step 17: Social

```text
Add chat (local, faction, group, guild, whisper), groups of 5, guilds, friends,
ignore and report. Rate-limit and filter chat. Show allies clearly in battle.
```

**Done when:** two players can find each other and fight together.

#### Step 18: Admin and support

```text
Turn the "admin / support" button into player support tickets.
Build a separate admin panel with roles checked on the server and two-factor for staff:
players, bans, mutes, chat reports, tickets, economy graphs, weather and events,
live balance editing with rollback, maintenance mode, and an audit log of every action.
```

**Done when:** a normal player cannot reach any admin function, even by hand.

#### Step 19: Performance

```text
Target 60 FPS on a mid-range GPU and 30 on integrated graphics.
Add quality presets, levels of detail, instancing, object pools, compressed textures,
and loading by area so the player downloads only what is near.
Dispose what is far. Measure before and after each change. Test 2 hours for memory leaks.
```

**Done when:** the numbers in AUDIT.md are clearly better.

#### Step 20: Scale

```text
Plan for 10,000 players in one world: several server processes by region, each client
receiving only nearby objects, handoff at borders, automatic reconnection.
Write bots that sail, fight and trade. Test 100, then 1,000, 5,000 and 10,000.
Write the results and hardware in docs/LOADTEST.md. Claim only what was measured.
```

**Done when:** the load test report exists.


### Phase 6: Polish

#### Step 21: Sound

```text
Add positional sound: waves by weather, wind, creaking wood, sails, cannons, impacts,
gulls, thunder, port crowds, and music that changes by zone and combat. Add volume sliders.
Use only licensed sounds listed in CREDITS.md.
```

#### Step 22: Interface

```text
Redesign the HUD with a consistent pirate style that stays readable over bright water:
minimap, target frame, quest tracker, cargo, ship screen, settings.
French and English. Works from 1280x720 to 4K.
```


## Reusable prompts

**When something is broken**

```text
Bug: [what happens]. Expected: [what should happen]. Steps: [how to reproduce].
Reproduce it first. Find the cause and explain it. Then fix it and add a test.
```

**After every phase**

```text
Act as a strict reviewer. Do not add features. Play the game, read the changes,
and list bugs, cheats, slow code and ugly visuals, ordered by severity. Then wait.
```

**When the result looks cheap**

```text
Take screenshots. Compare them with references of World of Sea Battle that I attach.
List 10 concrete visual differences, then fix the 3 that matter most.
```

## Extra ideas for later

- Boarding fights when a ship is crippled
- Treasure maps that lead to hidden islands
- Crew members with skills and morale
- Faction fort sieges at set hours
- Legendary ghost flagship that moves across the map
- Fishing and salvage for quiet sessions
- Seasons with a ranking and cosmetic rewards

# FINAL DIRECTIVE

**They Drown must be a beautiful ocean-world MMO first, and a ship-combat game second.**

The islands, ocean, weather, horizon, ports and atmosphere must make the world worth exploring. The three factions, progression, quests, trade, monsters, ghost ships and PvP must give players reasons to stay. The server architecture, persistence, security, streaming, optimization and administration must make the world sustainable.

Research deeply. Experiment. Measure. Build cleanly. Keep the project runnable. Do not settle for a generic prototype. Do not fake scalability. Do not sacrifice the island environment to spend all the budget on ships. Do not replace the supplied ocean reference with a visibly weaker solution.

Build **They Drown** as a coherent, original, atmospheric, persistent pirate MMO that can grow from a beautiful playable vertical slice into a serious live online world.
