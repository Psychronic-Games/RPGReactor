# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-20)

- **Development:** **0.99.8.6** cutting on 2026-12-20 (PRs 145–147 merged: Visual Event Node Editor, Target Flash on States & Enemy About-to-Act, 2D right-click layer picking, flip/rotate buttons, `File › Recent Projects`). Runtime **20261219.4**, synced on the desktop into all 21 bundled projects (re-run `sync-runtime.cjs` on the MSI). Highlights: new **2D/3D Assembly Builder** (177 parts, 16 templates, 10-clip RPG poses, live animated 2D sprite sheets, GPU fast paths, Steam Workshop `Assembly` tag live on Steamworks), **2D/3D Prop Builder** Buildings & Structures + Wasteland & Salvage overhaul, in-app Steam Workshop Browse/Subscribe/Play, Tileset 3D Walls/Roofs & per-cell heights, faster large 3D map editor loads, and smooth 3D roaming/transitions/high-speed Shuttle streaming.
- **Steam:** the 0.99.8.4 build **passed** build review (owner, 2026-12-16); release Thursday 21 January 2027, 10:00 PT. Workshop `Assembly` tag added and published live on App ID `4817110` (2026-12-20). Reminder: update Content Survey AI disclosure to mention optional offline local Forge generators before launch.
- **CI:** green on `v0.99.8.5` ([50394878656](https://github.com/Psychronic-Games/RPGReactor/actions/runs/50394878656), 11,457 passed / 12 skipped / 0 failed locally).
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all bundled projects.
- **Forge:** humans have the new head since 2026-11-29; Props **63** (added customizable Elevator), clothing Preview 61, Voiceover Studio 522 real accented speakers across 30 accents, Music Generator 36 styles + Mix & Effects, Icon Generator (Solstice 62M), Steam Workshop in-app Browse & Play. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done. Next: Online play (`docs/AUDIT-PLAN.md`).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) E1 (the weak-hardware switches still on for every machine, unbenchmarked on the desktop), then the C list.
