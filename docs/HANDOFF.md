# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-01)

- **Development:** **0.99.8.2** open since 2026-12-02 (0.99.8.1 released that day). Runtime **20261202.3**, synced into all 16 on the desktop. NW.js **0.120.0** in all three folders. **Steam:** release 21 January 2027, $9.99, Coming Soon by 7 January; kit in `docs/steam/`; first build in review since 11-22. The Demo: single player, creator off, Graphics Backend Auto (`System.json`): say so before a deploy.
- **CI:** green on main ([46925600129](https://github.com/Psychronic-Games/RPGReactor/actions/runs/46925600129), the merge of pull request 113). No pull requests open; issue 112 open (fixes pushed, reply pending).
- **Windows machines:** the Iris Xe laptop (i5-1145G7), which holds only the Demo in `template/`, and an MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), which holds all 16.
- **Published:** [0.99.8.1](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.1), Latest, with seven pictures; the whole suite before the cut: 10,460 passed, 12 skipped. The README opens with the YouTube trailer's picture, then Try RPG Reactor in your browser and a montage. Itch devlogs are posted by the owner.
- **Live demo:** demo.rpgreactor.org, the owner's VPS (Debian 13; the live Engine runs), at runtime 20261115.12: the owner's account and one kept test account, `E2EChat1`. Admin: `/reactor-online/admin`, password in the server's `reactor-online/config.php`. Deploy from the desktop: `deploy-vps.cjs`, about a minute.
- **Forge:** humans have the new head (`CharacterHeadSwap.js`) since 2026-11-29; Props **62**, clothing Preview 61. Appearance remains under review. The next structural step is [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Faces:** the owner works on them in a separate session with another model, which may edit this tree. Leave face code alone unless asked, and check `git status` before scripted edits.
- **Resume:** use [OPEN-ITEMS.md](OPEN-ITEMS.md) and [STATUS.md](STATUS.md#open-work). Preserve fixed gameplay timing. V-Sync is on by default, a project setting; F2 still shows what the machine could draw.

## 2026-12-02 (desktop, evening) — Forge heads, Database, Tactical facing

- **Done:** the neck join, Sub-Saharan and other lips, curly hair, Fantasy skin, a 2D map that stopped redrawing (zoom, Random mode), the Switches & Variables page redone with where each is used, a battle begun aboard the Shuttle, and the Tactical facing step with flank damage in System 1 › Battles. Details in the 0.99.8.2 changelogs.
- **Release 0.99.8.2 prepared:** the whole suite 10,479 passed, 12 skipped, none failed; pictures in `docs/media/releases/0.99.8.2/`; release notes, README What's new and an itch devlog covering 0.99.8 to 0.99.8.2 (drafted, not posted: `docs/posts/itch-devlog-0.99.8.2*`).
- **Later the same day:** the cape hem through the floor fixed in the cloth's own floor pass (`character-3d-cloth` 7 of 7); a big unit aimed with its body; a refused turn said. Then dark hair's slivers (a lower highlight on both hair passes), curly crowns and full lips' grey notches fixed. **Open:** a faint grey patch on dark hair's crown seen from below; the ragged line where the lips meet on default faces comes from the head mesh (the face work).

## 2026-12-02 (desktop, later) — pull request 113 and issue 112

- **Pull request 113** (Xehanort88, Switches & Variables page) merged after five CI failures were fixed on its branch: translations, a Database title key, a named confirm button, two tests, notes moved to 0.99.8.2. **Issue 112** (a user's report: references, saves, zoom): cut and paste keeps an event's number, Show Choices asks before dropping a branch with commands, the map zoom is kept on a window resize, Save As writes the changes into the copy, and Resize Map is one Undo step of the map history (`RRMapHistory`). The owner chose each behavior; zoom and resize were seen in the real editor (`~/.cache/rr-tests/zoom-small.cjs`, `resize-undo.cjs`). Left from the issue: a project save is not one transaction; the modularity point. The reply on the issue waits for the owner's word.

## 2026-12-02 (desktop) — 0.99.8.2 opened: space looks like space

- **The sky between Sky and Orbit** now blends over 15 tiles each side of the crossing, not 60 (`Reactor3D.Levels.BLEND`, runtime 20261202.1): the Demo's dogfight starts just above the crossing and was fought under a half-blue sky (the owner, seeing the README montage). The montage's dogfight is filmed at altitude −19 (`CLIMB=8000`): at −43 Sky's cloud banks still show below, and at −3 the Shuttle runs into the asteroids and is destroyed. The editor's turn over North Haven hides the event boxes, rings and labels. The README's top picture is now the trailer (`docs/media/readme/trailer.jpg`, linked to YouTube), 800 wide like the montage, in place of the key art.

