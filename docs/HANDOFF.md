# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-01)

- **Development:** **0.99.8.1** open since 2026-12-01 (0.99.8 released 2026-11-30); a release may come mid-week. Runtime **20261201.2**, synced into all 16 on the desktop. Pull requests 102–109 and 111 merged with review fixes; 109 with tile copy, cut and paste on Ctrl+C, X, V in place of its Shift + right-drag cut. NW.js **0.120.0** in all three folders. **Steam:** release 21 January 2027, $9.99, Coming Soon by 7 January; kit in `docs/steam/`; first build in review since 11-22. The Demo: single player, creator off, Graphics Backend Auto (`System.json`): say so before a deploy.
- **Not committed:** the neck seam of 2026-11-30 (`CharacterHeadSwap.js`, `CharacterExpressions.js`, `character-3d-expressions.test.cjs`); its changelog lines and OPEN-ITEMS 29 are in the working tree only.
- **CI:** main red since 11-30 ([46366052103](https://github.com/Psychronic-Games/RPGReactor/actions/runs/46366052103)); the fixes are in the push of 2026-12-01.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), which holds only the Demo in `template/`, and an MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), which holds all 16.
- **Published:** [0.99.8](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8), Latest; the whole suite before the cut: 10,356 passed, 12 skipped. Itch devlogs are posted by the owner.
- **Live demo:** demo.rpgreactor.org, the owner's VPS (Debian 13; the live Engine runs), at runtime 20261115.12: the owner's account and one kept test account, `E2EChat1`. Admin: `/reactor-online/admin`, password in the server's `reactor-online/config.php`. Deploy from the desktop: `deploy-vps.cjs`, about a minute.
- **Forge:** humans have the new head (`CharacterHeadSwap.js`) since 2026-11-29; Props **62**, clothing Preview 61. Appearance remains under review. The next structural step is [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Faces:** the owner works on them in a separate session with another model, which may edit this tree. Leave face code alone unless asked, and check `git status` before scripted edits.
- **Resume:** use [OPEN-ITEMS.md](OPEN-ITEMS.md) and [STATUS.md](STATUS.md#open-work). Preserve fixed gameplay timing. V-Sync is on by default, a project setting; F2 still shows what the machine could draw.

## 2026-12-01 (desktop) — 0.99.8.1 opened, docs brought up to date

- **0.99.8.1** is the version for everything after the 0.99.8 release (owner). The release scripts, `publish-release.yml`'s tag filter and the Mac bundle's short version take a fourth part; `cut-release.cjs 0.99.8.1` is the cut. Runtime 20261201.1 is the version stamp only, synced into all 16.
- **CI fixes, local:** `character-helper-threads` failed only under `npm test`'s `small-pictures.cjs` preload (a bare `node --test` passed); `online-engine`'s relay test waited for one guest. Run a Forge picture test with `--require=./tests/helpers/small-pictures.cjs` to see what CI sees.
- **Trap:** the test hook refuses any shell command that names the tier runner's file, a grep or a heredoc included. Read it with the Read tool; write notes with the edit tools.
- **Release pictures for 0.99.8.1** are in `docs/media/releases/0.99.8.1/` with `captions.json`, the changelog's Highlights and `docs/posts/release-notes-0.99.8.1.md`; harness `~/.cache/rr-tests/rel-08981.cjs` (`STEPS=map,random,turn,clip,grid,tiled,enemy,music,orbit`, steps in `rel-08981-steps.cjs`). The README opens with a "Try RPG Reactor in your browser" link to web.rpgreactor.org over an animated montage (`docs/media/readme/try-in-browser.webp`, 800 px, 3.7 MB, WebP because a GIF of it is 9 to 12 MB): North Haven in the 3D map editor (the `orbit` step, cropped to the view), then the game: the Shuttle lifting off the Lake and a dogfight in Orbit (`vehicles/readme-montage.cjs CLIP=fly` through `nw-hidden.cjs`). Joined with ffmpeg at 8 frames a second.
- **Trap, hidden display:** after the editor switches from the 3D view to the flat map, its map stops drawing new frames there (the render count stands still), so painted tiles look missing though they are in the map and on the stage. Call `reactor.projectController.tilemapManager.app.render()` before a picture. The web editor in Chromium there draws no 3D view at all.

