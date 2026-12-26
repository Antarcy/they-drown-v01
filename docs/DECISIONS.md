# DECISIONS — They Drown

Newest first. When this file or the owner's rules conflict with `docs/SPEC.md`, the owner's rules win and the conflicting spec sections are deferred, not done.

## 2026-12-25 — Directive adopted + owner-frozen rules

- The project directive is now `docs/SPEC.md`, a byte-for-byte copy of `C:\Users\louis\Desktop\directive\THEY DROWN complete spec.md` (adopted 2026-12-25). Work follows the repo copy; the Desktop original is reference only.
- Owner rules, binding on every future session:
  1. **Water is frozen.** Never edit `game/client-babylon-c/js/sea.js`, `game/client-babylon-c/js/fftsea.js`, `game/client-babylon-c/js/ocean/*`, or anything that changes how the water looks or behaves (waves, color, foam, reflections, shader parameters, water response to weather). Spec §16 (Ocean), Phase 2 Step 4 (Ocean and weather), and the water items in Steps 3/5 are deferred until the owner explicitly unfreezes water.
  2. **Camera is frozen.** Never change camera behavior: the camera code in `game/client-babylon-c/js/main.js`, including the free-view camera from commit `0dc7936`. Spec §15.1 and the camera items in Phase 2 Step 5 are deferred.
  3. **Subagents make the edits.** All code changes are delegated to subagents. The main agent supervises (check every ~10 min or demand a report, per workspace AGENTS.md), verifies output with real runs and screenshots, and owns commits and pushes.
- The spec's other binding decisions (§1: audit first / keep what works, 100× triangle map, layer-0-only safe zone, no fast travel, real accounts, 10K target, islands before ships, server authority, no P2W) remain in force.
- Repository policy unchanged: push `main` to both `origin` and `v01`; move the `main-save` tag at milestones (`main-save-baseline` stays untouched); never commit `game/cdp-premerge-shot.mjs` or `game/dev-mail/` (untracked working files).