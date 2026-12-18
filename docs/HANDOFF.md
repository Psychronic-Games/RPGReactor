# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-17)

- **Development:** **0.99.8.5** open since 2026-12-13 ([0.99.8.4](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.4) released 2026-12-14 UTC). Runtime **20261217.3**, synced on the desktop into all 21 bundled projects (2026-12-17); re-run `sync-runtime.cjs` on the MSI. Pull requests 123 to 125 are merged on GitHub and into local main. Local main is not pushed: the owner is testing the engine in real use and wants those issues fixed before the next version goes up (2026-12-16).
- **Steam:** the 0.99.8.4 build **passed** build review (owner, 2026-12-16). Left: the store page public as Coming Soon by 7 January; release Thursday 21 January 2027, 10:00 PT.
- **CI:** green on main ([49190731404](https://github.com/Psychronic-Games/RPGReactor/actions/runs/49190731404), the 0.99.8.4 devlog commit). Since 2026-12-15 the audit step fails on every commit (a `semver` advisory) until local main's lock-file update (semver 7.8.6) is pushed.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all bundled projects.
- **Forge:** humans have the new head since 2026-11-29; Props **62**, clothing Preview 61. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done. Next: Online play (`docs/AUDIT-PLAN.md`).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) E1 (the weak-hardware switches still on for every machine, unbenchmarked on the desktop), then the C list: thirteen groups of features seen only by tests or the hidden display, oldest from 2026-11-15.
