# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-06)

- **Development:** **0.99.8.3**, open since 2026-12-02. Runtime **20261206.15**, synced into all 18 (MZ Map Set, git-ignored, is the 18th). NW.js **0.120.0** everywhere.
- **CI:** green on main ([47017617891](https://github.com/Psychronic-Games/RPGReactor/actions/runs/47017617891)). Pull requests 114 to 119 (Xehanort88) merged; 116 to 119 read before merging (2026-12-06).
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all 16.
- **Published:** [0.99.8.2](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.2). The itch devlog for 0.99.8 to 0.99.8.3 is drafted (`docs/posts/itch-devlog-0.99.8.3.md`), not posted.
- **Live demo:** demo.rpgreactor.org (the owner's VPS), runtime 20261115.12; one kept test account, `E2EChat1`. Admin `/reactor-online/admin`. Deploy: `deploy-vps.cjs`.
- **Forge:** humans have the new head since 2026-11-29; Props **62**, clothing Preview 61. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1. Sound Effect Generator rebuilt 2026-12-03, its sounds not yet judged by ear.
- **Pre-release audit:** commands, Database, battles, maps, saving and building done (eight decisions open). Next: Forge tools (`docs/AUDIT-PLAN.md`).
- **3D models:** one folder each (2026-12-05); rigging and clothing: [OPEN-ITEMS](OPEN-ITEMS.md) 30.
- **Faces:** the owner's separate session with another model; leave face code alone, check `git status` before scripted edits.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) and [STATUS.md](STATUS.md#open-work). V-Sync on by default; F2 shows what the machine could draw.
