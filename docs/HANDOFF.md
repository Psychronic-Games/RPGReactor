# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-18)

- **Development:** **0.99.8.6** open since 2026-12-18 ([0.99.8.5](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.5) released 2026-12-18 UTC; PRs 126–141 merged). Runtime **20261218.5**, synced on the desktop into all bundled projects (2026-12-18; re-run `sync-runtime.cjs` on the MSI). Post-0.99.8.5 fixes already on `main`: stripped Demo transient caches from editor builds & bounded Voiceover Studio's shared OS reference WAV cache, added in-app Steam Workshop Browse/Subscribe/Play audio auditioning with refreshed theme contrast, and fixed Web Editor 3D models showing as green cubes (`WebHost.js` `fs.promises`).
- **Steam:** the 0.99.8.4 build **passed** build review (owner, 2026-12-16); release Thursday 21 January 2027, 10:00 PT. Reminder: update Content Survey AI disclosure to mention optional offline local Forge generators before launch.
- **CI:** green on `v0.99.8.5` ([50394878656](https://github.com/Psychronic-Games/RPGReactor/actions/runs/50394878656), 11,457 passed / 12 skipped / 0 failed locally).
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all bundled projects.
- **Forge:** humans have the new head since 2026-11-29; Props **63** (added customizable Elevator), clothing Preview 61, Voiceover Studio 522 real accented speakers across 30 accents, Music Generator 36 styles + Mix & Effects, Icon Generator (Solstice 62M), Steam Workshop in-app Browse & Play. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done. Next: Online play (`docs/AUDIT-PLAN.md`).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) E1 (the weak-hardware switches still on for every machine, unbenchmarked on the desktop), then the C list.
