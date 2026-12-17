# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-16)

- **Development:** **0.99.8.5** open since 2026-12-13 ([0.99.8.4](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.4) released 2026-12-14 UTC). Runtime **20261216.20**, synced on the desktop into all 21 bundled projects (2026-12-16); re-run `sync-runtime.cjs` on the MSI. Pull requests 123 to 125 are merged on GitHub and into local main. Local main is not pushed: the owner is testing the engine in real use and wants those issues fixed before the next version goes up (2026-12-16).
- **Steam:** the 0.99.8.4 build **passed** build review (owner, 2026-12-16). Left: the store page public as Coming Soon by 7 January; release Thursday 21 January 2027, 10:00 PT.
- **CI:** green on main ([49190731404](https://github.com/Psychronic-Games/RPGReactor/actions/runs/49190731404), the 0.99.8.4 devlog commit). Since 2026-12-15 the audit step fails on every commit (a `semver` advisory) until local main's lock-file update (semver 7.8.6) is pushed.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), the Demo only; the MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), all bundled projects.
- **Live demo:** demo.rpgreactor.org, runtime 20261115.12; one kept test account, `E2EChat1`. Deploy: `deploy-vps.cjs`.
- **Forge:** humans have the new head since 2026-11-29; Props **62**, clothing Preview 61. Next: [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Pre-release audit:** commands, Database, battles, maps, saving, building and Forge tools done. Next: Online play (`docs/AUDIT-PLAN.md`).
- **Faces:** the owner's separate session with another model; leave face code alone.
- **Resume:** [OPEN-ITEMS.md](OPEN-ITEMS.md) E1 (the weak-hardware switches still on for every machine, unbenchmarked on the desktop), then the C list: thirteen groups of features seen only by tests or the hidden display, oldest from 2026-11-15.

## 2026-12-16: real-use fixes, Icon Generator, crouching, voice changer and accents

- **Built (owner testing in real use; not pushed):** ladder, party and vehicle-crew fixes; tileset tiles as piece materials; Forge › Icon Generator (pixel-art icons into the IconSet, Workshop kind "Icon"); Animation Frame Rate setting (new projects 30 fps); font pickers in System 2; crouching on 3D maps (runtime 20261216.20, synced); the Character Builder draws on open.
- **Voiceover Studio:** voice changer **MioCodec** (your delivery, another voice) and **IndexTTS 2.5** for accents (text from Cohere Transcribe 2 Nano, Spoken words to correct, Your delivery, Language, Try Another Take); **A real accented voice** (24 real speakers, pack `voice-accents`); the Record tab reorganised around **Change Voice**; one sound at a time. Linux engine **main.4** (desktop-built) adds `index_tts2` and `cohere_asr2`; packs on our mirror.
- **Challenges:** accents are real but softened ("not quite Russian enough"): no released model changes a recording's accent and keeps the delivery. OmniVoice's foreign accents measure as native English (VoxLingua107 meter, which picked the owner's favourite take). Windows and macOS need main.4 from the workflow, which needs a push. Idea for after the release: our own lightweight accent converter ([OPEN-ITEMS.md](OPEN-ITEMS.md) F).
- **Next:** the owner revisits the voice changer details; Motorcycle and Shuttle class skills, the Battle Room warm-up and tileset generation wait on the owner. Test files in `~/.cache/rr-vc` (models, environments, clips; about 40 GB).

## 2026-12-14 to 16: doors, polygon lasso, opening shapes, two weak-GPU passes

- **Built:** Door in Database › 3D Models (carves the leaf, writes open and close motions); the polygon lasso; custom openings round, square or triangular, a plain look, their own sound and a map picker, and seen through in the 3D map view; the Linux audio engine for glibc 2.34. Details in [the editor changelog](../editor/changelog/0.99.8.5.md).
- **Weak-GPU passes (made with another model, measured live on the Iris Xe):** 20261215.1 cut per-frame work across the 3D runtime, editor and Forge; 20261216.1 to .11 fixed vsync pacing (Reactor room, 60 Hz, OpenGL: Low 59.9 fps, Auto 57.2, Medium 54.0, High 49.6, from 34.5) and capped shader warm-up bursts (cold Vulkan: worst freeze 1.2 s to 0.43 s). Numbers: [PERFORMANCE.md](PERFORMANCE.md).
- **Trap:** the 20261216 pass took back part of the 2026-12-09 weak-hardware batch, which had broken things on the Iris Xe: `HalfHaze.WEAK_REUSE_EVERY` (black on alternate frames), `ClothChains.WEAK_FOLLOWER_STRIDE`, `WEAK_DETAIL_FLOOR`, `WEAK_SOFT_HAIR_HEIGHT`, `WEAK_ROCK_STEP` (cliff seams), and party models entering distance levels. The rest of that batch is still on for every machine and has not been benchmarked on the desktop (E1).
- **Not seen by the owner:** doors, the lassos and the opening changes (C13).
- **2026-12-16, later:** pull requests 123 (enemy items Used Up, Drops Left, more drop slots), 124 (switched-off plugin filters) and 125 (`--project=` at launch) merged; 124's revision conflict resolved on its branch, and its line merged into local main's rewritten loop in `ColorFilter._scenePassCanSkip`. The Lighting panel heads an attached light's X and Y as an offset. Branches: only `main` is left, here and on GitHub.
- **Docs:** the 0.99.8.5 player notes were rewritten in plain words on 2026-12-16; the developer changelog's 12-15 and 12-16 entries keep the other model's code-level detail.
