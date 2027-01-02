# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2027-01-02)

- **Development:** **0.99.9**, runtime **20270102.3**. 3D runs on WebGPU by default, with WebGL2 as the fallback.
- **Latest:** pull requests #181, #182 and #183 are merged (battle event sources, Damage Breakdown, more particles). The editor builds 3D shaders in the background (`MapEditor3D.buildShadersInBackground`). Builder panels lost their explaining text; help goes in [AUTHORING.md](AUTHORING.md).
- **Renderers differ:** WebGPU casts shadows from the sun and spotlights only, so a lamp's light passes through walls there.
- **Next:** lighter levels for distant repeated props on WebGL2 (`GeometryDetail.begin` skips instanced meshes), then count the same views on WebGPU. Counts: [PERFORMANCE.md](PERFORMANCE.md).
- **Steam:** the 0.99.8.4 build passed review; release Thursday 21 January 2027, 10:00 PT. Before launch, the Content Survey's AI disclosure must mention the optional offline Forge generators.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all 21 bundled projects.
- **Pre-release audit:** Online play is left (`docs/AUDIT-PLAN.md`), then the remaining [OPEN-ITEMS.md](OPEN-ITEMS.md). Run `sync-runtime.cjs` for the bundled projects beyond the Demo.
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Earlier runtime notes:** [archive](archive/handoff/2027-01-01-runtime-20270101.md).
