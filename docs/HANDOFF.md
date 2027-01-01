# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-31)

- **Development:** **0.99.9** open since 2026-12-28 ([0.99.8.7](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.7) released 2026-12-28 UTC; PRs 167 and 168 merged after it). Three.js **0.188.0** + native **WebGPU 3D renderer** (`runtime/reactor_3d_webgpu.js`, `runtime/libs/three_webgpu.js`, default in System 2 with automatic WebGL2 fallback, plus WebGPU 3D Map Editor and Battle Room Effekseer), synced into all 22 bundled projects via `sync-runtime.cjs`. Also in 0.99.8.7: Airplanes & Ironwing Airfield dogfight, Assembly Builder 214 parts, Character Builder anatomical growths & layered fur, Hit Animations/Hit Frames, Enemies Think Ahead, Fit Animations to Target, background saves/decodes, and WebGPU Dawn `GPURenderBundle` + off-thread `ImageBitmap` + single-call `DataArrayTexture` fast paths.
- **Latest (runtime 20261231.8):** the Demo's starship, light fittings, a streaming sky, seats, nothing drawn behind walls, 17-language labels. What the owner has yet to check: [OPEN-ITEMS.md](OPEN-ITEMS.md), C14.
- **WebGPU device loss** is recovered from in the game and the 3D map view (20261230.1); what is unchecked: [OPEN-ITEMS.md](OPEN-ITEMS.md), E7.
- **Steam:** the 0.99.8.4 build **passed** build review (owner, 2026-12-16); release Thursday 21 January 2027, 10:00 PT. Workshop `Assembly` tag live on App ID `4817110`. Reminder: update Content Survey AI disclosure to mention optional offline local Forge generators before launch.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all 21 bundled projects.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done. Next: Online play (`docs/AUDIT-PLAN.md`) and continued WebGPU steady-state polish/testing (remaining cold-start arrival time, Battle Room first-frame spike, Windows driver-reset/sleep verification; owner confirmed Iris Xe WebGPU has steadier frame pacing than OpenGL on 2026-12-30).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** pull `main` on the other workstation, continue WebGPU steady-state / map-transition polish and weak-GPU verification, then [OPEN-ITEMS.md](OPEN-ITEMS.md).
