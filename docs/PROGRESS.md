# PROGRESS — They Drown

Every session starts by reading this file, `docs/DECISIONS.md`, and the relevant section of `docs/SPEC.md`.

## 2026-12-25 — Step 2 of the directive plan: full game audit (DONE)

Done:
- Read-only sub-agent audit produced `docs/AUDIT.md` (118 lines, all 10 sections), 9 screenshots in `docs/shots/`, and reproducible probe/measurement helpers in `game/dev-audit/` (committed as audit evidence; scanned, no live secrets).
- Main agent verified the headline claims directly in code: markets crash at `map.js:336-337` (`W.FACTIONS[isl.faction].icon` on faction −1 trade ports; goods rows also reference a nonexistent `g.icon`), stored-XSS sink at `main.js:426-428` (remote name → `innerHTML`), unpinned CDN Babylon trio in `index.html` (SPEC §15 violation), client tree 87,375,186 B / 86 files on disk, 58.5 MB cold wire.
- Verdict: strong server-authoritative skeleton and a working core loop (join → sail → dock → trade → map → HUD), thin content layer. Markets panel crashes for every player; cold join stalls on a 58.5 MB preload; no day/night cycle; XSS sink demonstrated as DOM injection (script execution not proven, 16-char name cap); admin login is token-once/in-memory with unlimited attempts.
- Perf (headless Edge 159, software GPU — not player hardware): 2.9 FPS cold → 143-144 steady, 34 draw calls idle, JS heap ~101-113 MB, scene 332 meshes / 1.31 M vertices, boot 1,841 ms to DOM-interactive.
- Bonus finding: an F3 perf chip (fps/meshes/backend) already exists — step 3's debug-overlay item is partially done.

Not done:
- Plan steps 3-7 (safety net, atmosphere pass, islands, Phases 3-5 gameplay, supervision rhythm continue).

Next step:
- Plan step 3: safety net — automated tests for main rules, screenshot script into `docs/shots/`, one-command check, split oversized files (F3 chip exists; keep it).

Known bugs (audit-flagged, not fixed — fixes belong to later steps/owner priority):
- Markets panel TypeError kills render for everyone (`map.js:337`).
- Stored-XSS sink via player name (inspector + admin table use innerHTML).
- 58.5 MB cold join (preload-all-models before spawn; unpinned CDN).
- Orphan legacy sqlite tables (accounts/identities/sessions/tickets); unused `babylonjs.materials` script (~0.4 MB); README drift (Three.js-era, port 8901, dead admin token).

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