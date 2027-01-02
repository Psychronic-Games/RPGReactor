# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2027-01-01)

- **Development:** **0.99.9** open since 2026-12-28 ([0.99.8.7](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.7) released 2026-12-28 UTC). Three.js **0.188.0** + native **WebGPU 3D renderer** (`runtime/reactor_3d_webgpu.js`, `runtime/libs/three_webgpu.js`, default in System 2 with automatic WebGL2 fallback, plus WebGPU 3D Map Editor and Battle Room Effekseer).
- **Latest (runtime 20270101.11):** fixed Player X-Ray Silhouette self-bleed on WebGPU and WebGL2 (removed `0.25` mask pull, wired `_getClothPosNode()` + `_maskClothDepthNode` for Character Builder cloth/covered-body mask parity, skipped non-depth-writing transparent meshes from X-Ray). Earlier today (`20270101.10` / `20270101.9`): Battle Room skies (`room.sky` preload + `updateSky`), grounded WebGPU character sun shadows, decoupled neighbor border NPCs (`N.aheadEvents` + `_rrAhead`), WebGPU Editor/Game `LightGrid` shadow-rectangle fix, Spring-Arm + scenery-only X-Ray Silhouette default (`OCCLUSION_STYLE = "silhouette"`), and universal weak-GPU hitch fixes (synced to `template/Demo/js/`; run `sync-runtime.cjs` for the other bundled projects). Live Iris Xe WebGPU checks: Reactor Room → Lake `maxMs` 166.7 ms (`over250: 0`), Ironwing Airfield `maxMs` 116.8 ms (`p50` 16.7 ms), North Haven `p50` 16.7 ms (`p95` 33.5 ms), U.S.S. Aetherion `ovCells: 0`, steady `p50` 16.9 ms, `static-props` 4/4 bundled. Open owner checks: [OPEN-ITEMS.md](OPEN-ITEMS.md), C14 and E7.
- **Steam:** the 0.99.8.4 build **passed** build review (owner, 2026-12-16); release Thursday 21 January 2027, 10:00 PT. Workshop `Assembly` tag live on App ID `4817110`. Reminder: update Content Survey AI disclosure to mention optional offline local Forge generators before launch.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all 21 bundled projects.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done. Next: Online play (`docs/AUDIT-PLAN.md`), run `sync-runtime.cjs` across all bundled projects when ready, and remaining [OPEN-ITEMS.md](OPEN-ITEMS.md).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** pull `main` on the other workstation, run `sync-runtime.cjs` if syncing beyond Demo, continue Online play audit and [OPEN-ITEMS.md](OPEN-ITEMS.md).
