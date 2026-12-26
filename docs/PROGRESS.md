# PROGRESS — They Drown

Every session starts by reading this file, `docs/DECISIONS.md`, and the relevant section of `docs/SPEC.md`.

## 2026-12-25 — Step 1 of the directive plan: lock in the rules (DONE)

Done:
- Copied the owner's directive to `docs/SPEC.md` (hash-verified identical to `C:\Users\louis\Desktop\directive\THEY DROWN complete spec.md`).
- Recorded the binding rules in `docs/DECISIONS.md`: water frozen, camera frozen, subagents do the edits, main agent supervises and commits.
- Created this progress log.

Not done (deliberately):
- The audit (plan step 2) and everything after it — handled as separate steps/goals; nothing was started.

Next step:
- Plan step 2: full audit of the running game → write `docs/AUDIT.md` (architecture, works/partly/fake/missing per feature, cheat vectors, FPS/draw-calls, ranked top problems, screenshots of every screen).

Known bugs:
- None new. Repo state: HEAD `5b8fd0e` (map arrow over fog), 12 island GLBs loaded, M7 100× map with 15 zones, launcher packaged. Untracked and never committed: `game/cdp-premerge-shot.mjs`, `game/dev-mail/`.