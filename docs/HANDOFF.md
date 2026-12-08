# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-07)

- **Development:** **0.99.8.4** open (2026-12-06; 0.99.8.3 released 2026-12-07 UTC). Runtime **20261208.1**, synced into all 18. Web zip files now readable by all (an owner-only FBX was 403 on web.rpgreactor.org); Pixi `_destroyed` for Hendrix Light and Shadow; a hit vehicle stays a body to the cutaway; a fall looped through two maps waits for the next instead of a fade; the map over a room is hidden past its walls; custom openings (Beyond the Border, into another map without a fade) and the Demo's Stargate Gun; a jump to a ladder takes hold of it, and followers step onto a ladder a body length apart.
- **CI:** green on main ([47726148556](https://github.com/Psychronic-Games/RPGReactor/actions/runs/47726148556), the commit 0.99.8.3 was cut from). Pull requests 114 to 119 (Xehanort88) merged; 116 to 119 read before merging (2026-12-06).
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all 16.
- **Published:** [0.99.8.3](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.3), Latest (2026-12-07 UTC); the whole suite before the cut: 10,899 passed, 12 skipped. The 0.99.8.2 [itch devlog](https://psychronic.itch.io/rpg-reactor/devlog/1827314/rpg-reactor-09982-released) is posted; the 0.99.8.3 one is drafted (`docs/posts/itch-devlog-0.99.8.3.md`), waiting for the owner's yes.
- **Live demo:** demo.rpgreactor.org (the owner's VPS), runtime 20261115.12; one kept test account, `E2EChat1`. Admin `/reactor-online/admin`. Deploy: `deploy-vps.cjs`.
- **Forge:** humans have the new head since 2026-11-29; Props **62**, clothing Preview 61. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1. Sound Effect Generator rebuilt 2026-12-03, its sounds not yet judged by ear.
- **Pre-release audit:** commands, Database, battles, maps, saving and building done (eight decisions open). Next: Forge tools (`docs/AUDIT-PLAN.md`).
- **3D models:** one folder each (2026-12-05); rigging and clothing: [OPEN-ITEMS](OPEN-ITEMS.md) 30.
- **Faces:** the owner's separate session with another model; leave face code alone, check `git status` before scripted edits.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) and [STATUS.md](STATUS.md#open-work). V-Sync on by default; F2 shows what the machine could draw.
