# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-13)

- **Development:** **0.99.8.4** open (2026-12-06; 0.99.8.3 released 2026-12-07 UTC). Runtime **20261213.13**, synced on the desktop (re-run `sync-runtime.cjs` on the MSI for its extra bundled projects). This cycle: the Steam build review's three fixes, custom openings and the Stargate Gun, Above and Below, pull requests 120 and 121, the 2026-11-06 audit's last editor bugs, the Forge tools audit, weak-hardware performance and Low shadows/reflections, three itch.io reports, very large pictures, and Cyclone Tile Priority. Main is ahead of GitHub, not pushed.
- **Steam:** release Thursday 21 January 2027, 10:00 PT. The first build review failed (2026-12-08); 0.99.8.4 carries the fixes and should be uploaded by mid-December ([OPEN-ITEMS](OPEN-ITEMS.md) A).
- **CI:** green on main ([47726148556](https://github.com/Psychronic-Games/RPGReactor/actions/runs/47726148556), the commit 0.99.8.3 was cut from).
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all bundled projects.
- **Published:** [0.99.8.3](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.3), Latest; the 0.99.8.3 itch devlog is drafted (`docs/posts/itch-devlog-0.99.8.3.md`), waiting for the owner's yes.
- **Live demo:** demo.rpgreactor.org, runtime 20261115.12; one kept test account, `E2EChat1`. Deploy: `deploy-vps.cjs`.
- **Forge:** humans have the new head since 2026-11-29; Props **62**, clothing Preview 61. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done (saving's 8 decisions held by the owner; Forge's 11 decisions built, `docs/AUDIT-2026-12-09-FORGE.md`). Next: Online play (`docs/AUDIT-PLAN.md`).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) C12 (the Music Generator, 2026-12-12), C10 and C11 (the owner's checks of 2026-12-11 and the Voiceover Studio), C1 (the owner's checks of runtime 20261209.10), E1 (measuring the performance batch) and E6 (big pictures under Direct3D 11 on the Iris Xe); then the Iris Xe performance work ([PERFORMANCE.md](PERFORMANCE.md)).
