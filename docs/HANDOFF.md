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

## 2026-12-13: battles on the map, cutscene cameras, battle transitions, the 0.99.8.4 release

- **Battles:** Battle Setup for a troop fought where it starts; box-select of battler pins; carried weapons and dual wield; library motions and the model's own animations for idles and reactions; seamless stances; Cinematic Cuts steadier. Pull request 122 (state auras play out) merged.
- **Cutscenes:** Change 3D Camera with a live preview, shots, Sweep and Circle around; the preview replays the event's routes and shows the player. A shattered-glass and a fade battle transition (System 1 › Battles).
- **Forge:** Scatter and Breaking & Debris sounds; Save to Project and Save As in the Sound Effect Generator; several system sounds at random, in turn or at once.
- **Reports:** Opti_Prime's roofs (Hendrix) fixed by reading filter areas in screen coordinates; their project in `template/Aurora Odyssey` boots with placeholders (`~/.cache/rr-tests/cam3d/aurora-pre.cjs`).
- **Steam page** announced in the 0.99.8.4 notes and README.

## 2026-12-12: the Music Generator, speech in nine languages, Workshop music in 19 languages

- **Forge › Music Generator** (guide `docs/MUSIC-GENERATOR.md`): audio.cpp as a hidden local server on Linux (Vulkan), the WebAssembly/WebGPU build elsewhere. Nine models chosen and downloaded in the tool, with Delete; mirrored on rpgreactor.org: Stable Audio 3 Small and Medium, ACE-Step 1.5, Magenta RealTime 2 and 3, ACE-Music V1 Flash, HeartMuLa, MiniMax Music 3 and YuE2 3B (with its instrumental add-on). Stable Audio 3 Medium is marked **Recommended** (`MG_RECOMMENDED`). HeartMuLa only sings: it has no instrumental mode, so it no longer offers Instrumental. Seamless loops, sliders per model, progress and Cancel, styles of your own, a **Quality** slider, **Save Music**/**Open**, and **album art** written into OGG, FLAC and MP3.
- **Kept music is the finished track:** Save Music stores the exported FLAC (loop points and cover inside), so it never changes when models do. It is shared on the Steam Workshop as the **Music** kind; a subscriber opens it in the Forge with the original prompt and the identical take, and saves it in any format.
- **Graphics memory:** a model too large for the card's free memory keeps what fits on the card and the rest in system memory (`GGML_VK_ALLOW_SYSMEM_FALLBACK`). MiniMax, 30 s: 82 s with room, 187 s with 5.2 GB free, over 25 minutes on the processor. The engine's temp files moved from `/tmp` to its cache folder. Harness: `~/.cache/rr-tests/mm3-offload.cjs <card|fallback|hostmem|cpu> <seconds>`.
- **Voiceover Studio:** the speech model and its 54 voices ship (`libs/kokoro/model/`, fetched by the build); speech reads nine languages, any voice in any of them. One Play, a timeline, **Emotion** parts on the take, and OmniVoice (every language, described voices).
- **Steam:** store and library art remade from the new splash and uploaded (store page not published). The Workshop is published with **Voice**, **Music** and **Plugin** tags, music in its description, and its title, description, tag names and "Type" heading in 19 languages (Arabic keeps English: Steam's Workshop has no Arabic). Words: `~/.cache/rr-tests/steam/workshop-*.json`; method: `docs/steam/ACHIEVEMENTS.md`.
- **Disk:** model caches and old test leftovers removed (`~/.cache/rr-music` except clips, most of `~/.cache/rr-tests`; trailer material kept). The Demo's generated takes (118 MB of music, a 12 MB voice take) are left out of git.
- **Open:** the owner's listening (OPEN-ITEMS C11, C12); native engines for Windows and macOS and the browser build's missing families (D8).

## 2026-12-11: portals, vehicle crews, trigger ranges, battles on the map, Voiceover Studio

- **Openings:** the portal shows the other side and plays its Effekseer effect in the wall's plane, behind the party; vehicles keep speed, height and flight through an opening to another map. Runtime 20261211.3 to .7.
- **Vehicle crews:** a vehicle's **Seats** (Database › Vehicles); in Classic battles the crew rides it (small vehicles at the driver's slot, large ones side-on behind the line), with Dismount, Mount and Drive and the vehicle's own command; guns fire from hardpoints (the motorcycle's Twin Bike Cannons, weapon 66). Vehicle boxes in the battle HUD (From, Every, At most, rows from the bottom). Tactical battles carry passengers.
- **Events:** the Proximity trigger was replaced, at the owner's word, by a range in tiles for Player Touch, Event Touch and Action Button, counting height on 3D maps. Turning toward or away from a character uses 8 directions; move routes, Transfer Player and Set Event Location gained diagonals; toward and away steps go diagonally.
- **Battles on the map:** a troop's Battle Room can be **The map the battle starts on**; Troops lists each place the troop is fought and keeps a layout per place, party and enemies, placed in the preview by drag, keys or numbers. A Battle Room now draws with its own map's level cuts: the editor's stacked-map crop had cut Map 8 to a patch (20261211.14).
- **Forge:** the **Voiceover Studio** (text to speech with Kokoro in `editor/libs/kokoro`, recording, a voice changer, Save Voice and the Workshop's Voice kind) and **Export To Folder** in the Character Builder, Prop Builder and Effekseer generator. Guide: `docs/VOICEOVER-STUDIO.md`. The Forge closes again after its first close.
- **Open:** the owner's checks (OPEN-ITEMS C10, C11) and a Voice tag in Steamworks (A6). Harness: `~/.cache/rr-tests/editor-job.cjs` runs a long editor job with progress (`--start`, `--after`, `--shot`, `--win=forge`); `here-battle.cjs` and `room-battle.cjs` fight on map 8 and in the Reactor room. Splash pictures live in `editor/images/splash/` (all shown, as a deck kept between launches); the owner's earlier first picture is kept in `docs/media/splash-kept/` (OPEN-ITEMS F3).

## 2026-12-10: very large pictures, Cyclone Tile Priority

- **Big pictures:** a picture over the graphics card's limit (16384 px on Direct3D 11 and Intel) drew black. The game and the editor now cut it into squares and keep only those near the screen on the card. Tuned on the Iris Xe by Gemini Neon, reviewed here; Direct3D 11 is not measured yet (OPEN-ITEMS E6). Laptop kit: `scratchpad/bigpar-laptop/`.
- **Performance batch tests:** the 18 that failed at 93c8b30f pass; eight were real faults of the batch, fixed in 20261210.4 (editor changelog). `ShaderWarmup.SKIP_SETTLED` was switched off there, then restored per render target and layer in 20261210.5.
- **Iris Xe freezes, load times, throughput, Low shadows and reflections (20261210.5 to 20261210.7):** eliminated 1 s serial-driver compile freezes on OpenGL (North Haven Low `gap 95` 908.7 to 22.4 ms) and cut map loads by 1 to 3.7 s; cut PIXI v8 overlay draws (`12 -> 2`), compacted weak-tier skinned LODs, added main-pass skeleton epochs, lighter weak foliage/ground detail, and scene/entity CPU cuts; added cached static shadows plus one-draw instanced directional blob shadows on Low, one-time 64 px static reflection cube-map capture on weak GPUs, and single-bounce planar mirrors (water stays on the static cube-map). Measurements in [PERFORMANCE.md](PERFORMANCE.md) and `editor/changelog/0.99.8.4.md`.
- **Opti_Prime:** the black screen and missing tiles were our map-drawing watch breaking Cyclone's patcher; fixed (20261210.3). Their roof clipping is not reproduced (OPEN-ITEMS B5). Probes: `~/.cache/rr-tests/opti2/`, `~/.cache/rr-tests/bigpar/`.

## 2026-12-09: performance batch, neighbour rocks, two itch.io reports

- **Performance batch:** made by the owner with another model (runtime 20261209.8), reviewed here, not rewritten. Its switches are on for every machine; measuring them is [OPEN-ITEMS](OPEN-ITEMS.md) E1. Its one bug found so far, a neighbouring map's rock batches drawn inside the map played, is fixed (20261209.9).
- **itch.io:** replies to 121542650 and Opti_Prime were drafted in the session for the owner to post (OPEN-ITEMS A5). Opti_Prime's cause is not known; send their plugin list through the plugin check before guessing again.
- **A plugin's own three.js** (`PluginManager.ownThree`): a plugin is wrapped only if its source names `THREE` and a three.js file. If another plugin turns up that the check misses, widen `LOADS_THREE`; don't make the global `THREE` return the plugin's copy, because about 118 `typeof THREE` checks in the runtime take any copy for the engine's.
- **Probes (desktop harness):** `~/.cache/rr-tests/opti/` holds the probes used for this (sidecar lights and a placed model on MZ Map Set's Bar, a blank project, the message window, decoding Hendrix's keys). `nw-hidden.cjs` gained `RR_PRE=<script>` (run on the copy before the game starts) and takes an absolute `RR_PROJECT`.

