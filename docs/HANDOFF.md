# Handoff

Read [STATUS.md](STATUS.md) for open work. Earlier: [archive/handoff](archive/handoff/).

Changes belong in the editor changelog; behavior goes in the commit message and the guides. Size limits and the rollover are in [README.md](README.md#keeping-status-and-handoff-short); `docs-budget.test.cjs` enforces them.

## Where things stand (2026-12-06)

- **Development:** **0.99.8.3** open since 2026-12-02 (0.99.8.2 released 2026-12-03 UTC). Runtime **20261206.14**, synced into all 17 on the desktop. NW.js **0.120.0** in all three folders.
- **CI:** green on main ([47017617891](https://github.com/Psychronic-Games/RPGReactor/actions/runs/47017617891), the commit 0.99.8.2 was cut from). Pull requests 114 and 115 (Xehanort88) merged locally 2026-12-03, not pushed; issue 112 closed by the owner.
- **Windows machines:** the Iris Xe laptop (i5-1145G7), which holds only the Demo in `template/`, and an MSI, RTX 3060 Laptop and Intel UHD (i5-10500H), which holds all 16.
- **Published:** [0.99.8.2](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.2), Latest; the whole suite before the cut: 10,479 passed, 12 skipped. README is 0.99.8.2's. The itch devlog covering 0.99.8 to 0.99.8.2 is drafted, not posted (`docs/posts/itch-devlog-0.99.8.2.md`, plain text beside it).
- **Live demo:** demo.rpgreactor.org, the owner's VPS (Debian 13; the live Engine runs), at runtime 20261115.12: the owner's account and one kept test account, `E2EChat1`. Admin: `/reactor-online/admin`, password in the server's `reactor-online/config.php`. Deploy from the desktop: `deploy-vps.cjs`, about a minute.
- **Forge:** humans have the new head (`CharacterHeadSwap.js`) since 2026-11-29; Props **62**, clothing Preview 61. Appearance remains under review. The next structural step is [CHARACTER-ASSEMBLY.md](CHARACTER-ASSEMBLY.md) step 1.
- **Sound Effect Generator:** rebuilt 2026-12-03 (editor changelog 0.99.8.3). Its sounds are not yet judged by ear; its 233 new phrases are model translations.
- **Pre-release audit:** done: commands, Database, battles, maps (12-03), saving and building (12-06, eight decisions open), mostly unseen in a game. Next: Forge tools (`docs/AUDIT-PLAN.md`).
- **3D models:** one folder each, no `source/` or `textures/` (2026-12-05); old layout read; `flatten-model-folders.cjs`. Rigging and clothing: [OPEN-ITEMS](OPEN-ITEMS.md) 30.
- **Faces:** the owner works on them in a separate session with another model, which may edit this tree. Leave face code alone unless asked, and check `git status` before scripted edits.
- **HDR overlay bloom:** a sidecar can ask for `bloom.downsample: "high"`, which averages before the bloom threshold as OT2 does, so thin bright rays no longer bloom into thick bands (runtime 20261203.2, branch `fix/hdr-bloom-downsample-quality`). Opt-in; the other HDR effects are unchanged.
- **Resume:** use [OPEN-ITEMS.md](OPEN-ITEMS.md) and [STATUS.md](STATUS.md#open-work). Preserve fixed gameplay timing. V-Sync is on by default, a project setting; F2 still shows what the machine could draw.

## 2026-12-06 — Jolt and Max rigged; saving audit

All in the editor changelog 0.99.8.3 (the last two sections), runtime 20261206.1, synced into all 17.

- **Jolt Eagle and Max Triton rigged** in the Demo (Auto-place, Save rig), seen in the editor's preview only. Rigged models with no idle of their own now stand with arms down (a library Idle). Jolt's old sidecar also held five colour variants nothing uses; not put back.
- **Audit area 2 (saving, building, plugins, Steam)** done out of order at the owner's word. Save file, world, battle, editor and build fixes; eight decisions for the owner in `docs/AUDIT-2026-12-06-SAVING.md`. Seen in the real game: a damaged save loads the one before it, a lost save list is rebuilt, a map's ambient survives another map's. A real Web build staged beside its output.
- **Not changed on purpose:** the build's codec hash check refuses unpinned NW.js versions (decision 5).
- **Built characters:** 3D Models now reads their cost (69-134k triangles). Distance levels reach their bodies, faces and hair (20261206.2): a street of twelve at Low 689k to 363k character triangles on the desktop. For the owner: the crowd benchmark on the Iris Xe (`docs/perf-round2/benchmark.md` › A crowd of villagers).
- **Later (20261206.3 to .6, all in the editor changelog):** far bodies' coats take one step (`bench.cjs --cpuprofile`); a staying pose with Repeat plays forward then in reverse; closed-shell models are solid inside and off-grid models block evenly (the Reactor room's computer); Dress As › From Model lists editor-rigged models, takes a whole outfit in place of the clothing and a partial one over it. The anime-style Builder bodies are parked by the owner.
- **Fleagus (20261206.9):** the Rig tool gave his upper back to his arms (his hollow coat: the chest bone never reached it), a hump when running; fixed in `ModelRigger`, Fleagus reweighed. A rider's coat steps after the rider pass. At the motorcycle's size 4 his hands do not reach the bars (fits up to 2.7): the owner's to set.
- **20261206.10:** phantom vehicles (a still body kept its matrices when its map moved past a border), the shuttle's pause at a border (two updates made up on arrival; the map's setup frames, 51 and 40 ms, remain), the Pass and Hills over the Sky (a level crossing now reseats the left map's neighbors). Probes `shuttle-cross.js`, `sky-worlds.js`; `~/.cache/rr-tests/phantom-bike2.cjs`.
- **20261206.11, User Interfaces:** Add Node menu themed; an Exit Game behavior; the preview loads fonts into the Database window (it drew in Verdana); Font is a list of the project's fonts folder, loaded by the game at boot. 20261206.12: an Open link behavior (http, https, mailto). 20261206.13: Play sound, Show or hide a node (probe `ui-behaviors.js`). 20261206.14: Copy to clipboard. `~/.cache/rr-tests/ui-font.cjs` opens the page on the bench copy.
- **Harness:** `~/.cache/rr-tests/db-rig-jm.cjs` (rigs models in the real Demo; `--dry`, `--look`), `save-roundtrip.cjs` (through `nw-hidden.cjs` with `RR_RUNTIME=1`), `build-probe.cjs` (a Web build through the worker). Six old browser profiles (~500 MB) removed from the harness folder.

## 2026-12-05 — 3D Models page, model folders, rigging and clothing

All changes are in the editor changelog 0.99.8.3 (from "An FBX's embedded texture drew black" to "The hamstring stretch plays on a rigged model"), runtime 20261205.17, synced into all 17.

- **The owner's Demo changes, committed as theirs:** Meshy remakes of Jolt Eagle, Max Triton, the Reactor spire, the computer and the monitor arm; Carol converted to GLB by the owner. Replacing Jolt's and Max's files removed their rigs (each is a model with no rig now). Carol, Fleagus and Vay were rigged again in this session at the owner's request (toes and clothing chains); Vay's markers are auto-placed and the owner has not looked at Vay. Carol's motion list holds the whole library (45); a probe added four of them (Sword Swing, Crouch, Kneel, Sit), as the owner was told.
- **Clothing is an approximation:** per-sector chains with leg and hip capsules, then a vertex push and depth painting in the shader (`Reactor3D.ClothChains`). The owner's last word: "a lot better", "still not perfect". A fast kick can poke through for a moment. Seen in the editor's preview on the hidden display (`~/.cache/rr-tests/db-*.cjs`, on copies of the Demo); in a game only Fleagus was checked, and only for shader errors.
- **Traps:** a model's preview binding root is the inner group (`ClothChains.specOf` checks the parent); GLSL names in the injected shader must not be reserved words (`clothing-chains` test checks it); rigged models give the motion library no finger joints (`exercisePose` estimates the fingertip). The screenshot driver stalls after about 17 shots: split a probe's views.
- **Tests:** `character-3d-motion-library` reads `editor/tests/fixtures/humanoid-rig-17.json`, not the Demo's Carol, which the owner replaces.

