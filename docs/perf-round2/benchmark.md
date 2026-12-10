# The 3D benchmark

One yardstick for the game's 3D speed, the same on every machine: `editor/tests/perf/bench.cjs`. It answers "what does one picture of the 3D world cost here, at each Graphics Quality", and it measures a change that has a switch by turning the switch on and off in one session.

It exists because the figures of 2026-12-04 (`prop-batching.md`) moved by a third between sessions for one scene, and because frames a second counted from refreshes say little: the game updates 60 times a second whatever the screen does, a refresh with no update draws nothing new, and Auto spends any saving on the picture.

## Running it

```
node editor/tests/perf/bench.cjs
node editor/tests/perf/bench.cjs --maps=5,81,57 --settings=low --toggle=Reactor3D.GeometryDetail.enabled
```

- One game at a time on a copy of the Demo (three launches by default, about five minutes), muted, closed at the end. It opens a game window: not while the owner is playing.
- The copy and the browser profile are in the machine's cache folder (`%LOCALAPPDATA%\rr-tests` on Windows, `~/.cache/rr-tests` elsewhere). The profile is deleted at the end; the copy (`bench-Demo`, 770 MB) is kept and only changed files are copied next time. `--delete-copy` removes it.
- The runtime measured is `runtime/` as it stands, laid over the copy: no sync needed first.
- Uncapped (the browser's vsync and the game's frame limit off) unless `--capped`.
- The backend is the one the machine's own record chose on Windows (`%LOCALAPPDATA%\RPGReactor\graphics-backend.json`), else the browser's; `--angle=` names another.
- On Linux run it under the display the other perf tools use (`editor/tests/perf/headless-display.sh`).
- `--values=a,b` with `--toggle`: two values of a setting that is a number, in place of true and false. `--probe=<name>` evaluates `editor/tests/perf/probes/<name>.js` on each map in place of the benchmark and prints what it returns (`--probe-args=<json>`): the same launch, copy and cleanup for a one-off measurement.
- `--json=<file>` keeps every turn; `--seconds`, `--rounds`, `--arrive` (seconds on the map before measuring) and `--settle` change the timing. The file's header lists the rest.

The places are the Demo's: North Haven (map 5 at 81,57, the party of seven in a village), Forest Road (map 8 at 60,60, 60 trees, the next map in view) and the Reactor Room (map 1 at 22,25, 1.95 million triangles of props). The player stands still.

## A crowd of villagers

`--crowd` places twelve villagers in view before measuring: a Character Builder crowd (Conscript, 87,000 triangles) and a light one (Carol, 7,900) on the same cells, one shown at a time. `--crowd=street` spreads them 6 to 16 tiles out, `--crowd=huddle` (the default) 2 to 7. Two comparisons, each within one session:

```
node editor/tests/perf/bench.cjs --maps=5,81,57 --crowd=street --toggle=BenchCrowd.forge
node editor/tests/perf/bench.cjs --maps=5,81,57 --crowd=street --toggle=BenchCrowd.levels
```

- `BenchCrowd.forge`: on is the Builder crowd, off Carol's. What a street of built villagers costs beside light ones.
- `BenchCrowd.levels`: the Builder crowd with the character distance levels of runtime 20261206.2 on and off (a body with face shapes and cut-out hair take levels; a far body leaves out its soft hair). What they save.
- The probes `detail-why` (why each mesh of a villager takes levels or not) and `crowd-tris` (the characters' triangles per pass, levels off and on, `--probe-args={"quality":"low"}`) run with `--crowd` too.

Desktop (RTX 5070), 2026-12-06, runtime 20261206.2, North Haven:

- The game merges a built character's parts into about six meshes: twelve Builder villagers add 36 to 61 draws a picture over twelve Carols. Their cost is triangles: the whole picture drew 1.17 million of characters with the huddle.
- Of a villager's 87,000 triangles before the change, only the merged clothes (41,000) took levels; the body with its face shapes (22,000) and both hair passes (11,000 each) did not.
- Levels on, the street at Low: the characters' triangles 689,000 a picture to 363,000. Pictures taken off and on side by side read the same (the near party's hair included).
- Timed: the Builder crowd against Carol's at most 0.2 ms more of the card; the levels on against off 6 to 8% less of the card, the main thread the same. This card is never the limit here: the Iris Xe figures are the ones that count.

Iris Xe laptop (i5-1145G7, OpenGL), 2026-12-06, runtime 20261206.2, North Haven, the street, uncapped, 3 rounds of 4 seconds. Which crowd each state shows was checked first (`--probe=crowd-check`): off, twelve Carols (95,052 triangles together); on, twelve Conscripts (1,041,192). The setup line's `lightLoaded: 0` only says the hidden crowd holds no models.

`--toggle=BenchCrowd.forge`, the Builder crowd (on) against Carol's (off):

| Quality | Card ms, on / off (ranges) | Main ms, on / off | Allows | Pictures | Draws |
|---|---|---|---|---|---|
| Low | 16.0 / 12.0 (13.4-16.2 / 9.7-21.5) | 16.9 / 15.4 | 59 / 65 | 50.4 / 55.6 | 179 / 146 |
| Medium | 32.8 / 28.4 (30.7-34.1 / 27.0-29.8) | 29.8 / 32.3 | 31 / 31 | 38.3 / 38.6 | 231 / 176 |
| High | 70.5 / 66.6 (66.0-70.6 / 66.0-76.7) | 42.9 / 47.4 | 14 / 15 | 29.0 / 29.7 | 232 / 177 |

`--toggle=BenchCrowd.levels`, the Builder crowd with the levels of 20261206.2 on and off:

| Quality | Card ms, on / off (ranges) | Main ms, on / off (ranges) | Allows | Pictures |
|---|---|---|---|---|
| Low | 12.0 / 13.3 (11.3-16.5 / 13.0-14.9) | 18.6 / 17.8 (18.3-18.8 / 17.5-18.1) | 54 / 56 | 52.4 / 51.6 |
| Medium | 29.8 / 35.9 (29.7-36.2 / 35.1-39.9) | 32.6 / 33.6 | 31 / 28 | 38.3 / 36.9 |
| High | 38.0 / 35.2 (27.9-49.1 / 31.7-35.4) | 36.1 / 35.7 | 26 / 28 | 36.0 / 35.4 |

What it says on this laptop:

- **Twelve built villagers cost the card about 4 ms a picture more than twelve Carols, at every quality** (4.0, 4.3 and 3.9 ms), and 33 to 55 draws. At Low that is 5 pictures a second (50.4 against 55.6); at Medium and High the picture rate does not move, because the card is far behind there either way.
- **The levels help the card at Medium: 35.9 to 29.8 ms, a sixth, and 1.4 pictures a second.** At Low the card's 1.2 ms is inside the turns' spread, and the main thread, which is the limit there, is 0.9 ms slower with the levels on (its two ranges do not overlap): `allows` 54 against 56. At High nothing can be told (the on turns ranged 27.9 to 49.1 ms).
- **At Low a crowd is a main-thread cost before it is a triangle cost.** Twelve Carols, light as they are, put the main thread at 15.4 ms a picture where the party alone stood at 10.8 on 2026-12-04 (two runs): about 0.4 ms a villager. The levels do not touch that.
- The two runs' High figures differ by half (card 70.5 and 38.0 with the same crowd): two sessions, as warned below. Each table is to be read across, not against the other.

### The crowd's main-thread cost (desktop, 2026-12-06)

`--cpuprofile[=<seconds>]` with `--crowd`: the browser's CPU sampler with the crowd shown and hidden by turns, at the first of `--settings`, and the functions whose time it adds, in ms of the main thread a second (`--light`: Carol's crowd). Run capped: uncapped, a fast machine spreads a crowd's per-update work over many pictures.

```
node editor/tests/perf/bench.cjs --maps=5,81,57 --crowd=street --settings=low --cpuprofile=6 --capped --light
```

On the desktop at Low, capped, the street:

- **Carol's crowd added 42 ms a second, and a fifth of it was her coat**: her long clothing's chains (rigged 2026-12-05) stepped as many times as the frames between samples, up to six, for every body at any distance, and the test against the legs was the costliest function of the crowd. Runtime 20261206.3 gives a far body's clothing one step a sample (`ClothChains.FAR_ONE_STEP`): the coats' test 8.3 to 1.2 ms a second, the crowd 42 to 34.
- **The Builder crowd added 26 ms a second**, all but 1 or 2 of it native (`(program)`: the GL calls and the browser's own work for its draws). Twelve Builder villagers draw 60 times a picture at Low (four or five each: clothes, body, hair, a few small parts), Carol's 16 for the whole crowd. No JavaScript of its own stands out.
- So on the main thread a built villager costs its draws more than its triangles: fewer parts a body (hair into its body's draw, the small parts left out at a distance) is the next thing worth measuring, not lighter meshes.
- The laptop's Low main thread 0.9 ms higher with the levels on was not seen here (program changes and the levels' choice the same either way, 2026-12-06 `levels-main` probe). A guess not yet measured: the levels' own vertex buffers being made a slice a frame (`GeometryDetail.pumpCompact`, up to 1.5 ms a frame) while the turns change quality.

### The crowd's main-thread cost (Iris Xe laptop, 2026-12-06, runtime 20261206.3)

The same two profiles at Low, capped, the street (`--cpuprofile=6`, with and without `--light`):

| Crowd | Main thread a second, shown / hidden | Pictures in 12 s, shown / hidden | Main ms a picture, shown / hidden | `(program)` added a second |
|---|---|---|---|---|
| Carol's | 924.6 / 952.2 ms | 643 / 716 | 17.3 / 16.0 | 49.1 ms |
| the Builder's | 942.9 / 978.7 ms | 630 / 707 | 18.0 / 16.6 | 33.6 ms |

- **"Added ms a second" cannot be read on this machine.** Under the sampler the main thread is busy 92 to 98% of every second with the crowd or without it, so a crowd cannot add time: it takes pictures instead (about 6 a second of 59). Per picture (the busy time over the pictures drawn, which is not what the option prints) either crowd adds about 1.3 ms, 0.11 ms a villager. The option should print that figure.
- Of what is listed, `(program)` is the only large line for both crowds (49 and 34 ms a second), as on the desktop; no function of the game adds more than 6 ms a second. Carol's coat is no longer among them (`step reactor_3d_models.js` 1.8 ms a second).
- **The two profiles do not separate the crowds; the direct comparison does.** `--toggle=BenchCrowd.forge --settings=low --capped --rounds=5`, one session, no sampler: the Builder crowd 13.3 ms of main thread a picture (12.0-13.8), Carol's 11.8 (11.3-13.9); 179 draws against 146; 58.9 and 59.5 pictures a second; the card 9.8 ms for both. So a built crowd costs this main thread 1.5 ms a picture more than Carol's, for 33 more draws: about 45 µs a draw, the figure the 2026-12-04 runs gave for this laptop (uncapped the day before: 16.9 against 15.4, the same 1.5). That supports fewer parts a villager as the next thing to try, and puts its most at about 1.5 ms a picture for twelve villagers.
- Both crowds held 59 pictures a second at Low, capped, without the sampler.

## Reading it

| Column | What it is |
|---|---|
| main ms | the main thread's work for one picture of the world (work on refreshes that drew nothing is counted in) |
| card ms | the graphics card's time for one picture, by the game's own clock |
| allows | pictures a second the slower of the two allows: the figure to hold against a target |
| pictures | pictures a second actually drawn |
| gap 95 | the gap between two pictures that 95 in 100 were under, ms |
| draws | draw commands for one picture, every pass |

The turns go round the qualities (low, medium, high, low, ...), and each figure is the median of the rounds with the range beside it.

- **Compare within a run.** A change behind a switch is measured with `--toggle=<switch>`: on and off by turns, same session. A change with no switch is two runs, and a difference under about a tenth between two runs is not a finding.
- **The card's figure reads high when the card is the limit.** Uncapped, its work queues: North Haven at Medium read 32 ms a picture while 39 pictures a second were drawn (26 ms each). Trust its order and its change under a switch more than its size; `pictures` is what was drawn.
- A target of 100 a second is `allows` of 100: main and card both under 10 ms.

## Baselines

### Iris Xe laptop (i5-1145G7), 2026-12-04, runtime 20261204.4

OpenGL, weak tier, 1920x1080, uncapped, 3 rounds of 4 seconds.

| Map | Quality | Levels, size | Main ms (range) | Card ms (range) | Allows | Pictures | Gap 95 | Draws |
|---|---|---|---|---|---|---|---|---|
| North Haven | Low | g6c5, 0.38 | 10.8 (10.5-11.0) | 11.9 (11.5-13.4) | 84 | 57.5 | 29 | 135 |
| North Haven | Medium | g3c1, 0.62 | 19.1 (19.0-19.7) | 32.5 (25.2-32.9) | 31 | 39.0 | 34 | 167 |
| North Haven | High | g0c0, 1 | 25.7 (25.6-26.6) | 48.3 (47.0-50.6) | 21 | 32.1 | 52 | 170 |
| Forest Road | Low | g6c5, 0.38 | 9.0 (9.0-10.3) | 8.5 (5.1-8.7) | 111 | 66.0 | 26 | 72 |
| Forest Road | Medium | g3c1, 0.62 | 14.1 (13.4-14.8) | 9.9 (8.2-13.0) | 71 | 59.2 | 30 | 82 |
| Forest Road | High | g0c0, 1 | 17.7 (17.5-18.2) | 21.3 (20.1-22.3) | 47 | 45.5 | 33 | 84 |
| Reactor Room | Low | g6c5, 0.38 | 9.1 (8.8-9.6) | 15.6 (15.1-17.2) | 64 | 57.5 | 30 | 53 |
| Reactor Room | Medium | g3c1, 0.62 | 17.8 (17.6-17.8) | 31.2 (30.1-32.2) | 32 | 40.4 | 35 | 74 |
| Reactor Room | High | g0c0, 1 | 29.9 (27.1-42.8) | 69.9 (64.2-127.6) | 14 | 27.2 | 52 | 82 |

What it says:

- At Low this laptop is near 100 only on Forest Road (111). North Haven allows 84 and the Reactor Room 64.
- **The Reactor Room at Low is held by the card**: 15.6 ms at 0.38 of the size with no shadows, for 53 draws. The picture is small and cheap to fill, so that time is mostly its triangles: about a million a picture, 769,000 of them the props. What was found and tried is in [heavy-props.md](heavy-props.md): the distance levels already reach the props, and the gain left is in lighter models or in cutting the tower into pieces.
- **The main thread rises steeply with quality**: 9 to 11 ms at Low, 14 to 19 at Medium, 18 to 30 at High, for nearly the same draws. Some of that is the main thread waiting on a card that is behind, some is what the CPU levels switch on (shadows, reach, every-frame animation). Which is which is not known yet; a `--toggle` run per switch would say.
- At Medium the card is the limit in North Haven and the Reactor Room (about 31 allowed), the main thread on Forest Road.

The Reactor Room after its computer and tower were rebuilt in the Demo the same day ([heavy-props.md](heavy-props.md)); the other two maps are as above:

| Map | Quality | Levels, size | Main ms (range) | Card ms (range) | Allows | Pictures | Gap 95 | Draws |
|---|---|---|---|---|---|---|---|---|
| Reactor Room | Low | g6c5, 0.38 | 9.4 (8.9-9.7) | 8.1 (6.5-10.7) | 106 | 66.5 | 28 | 55 |
| Reactor Room | Medium | g3c1, 0.62 | 15.9 (15.9-17.0) | 13.6 (10.4-20.8) | 63 | 53.4 | 33 | 74 |
| Reactor Room | High | g0c0, 1 | 22.0 (21.9-22.0) | 28.5 (25.2-29.7) | 35 | 40.6 | 37 | 82 |

### Iris Xe laptop (i5-1145G7), 2026-12-09, runtime 20261209.4

OpenGL, weak tier, 1920x1080, uncapped, 3 rounds of 4 seconds, standing (after `LayeredPieces`, `DoorBatch`, `LightVolume.SKIP_EMPTY_CHANNELS`, weak-tier terrain/rock/LOD/detail-map/upscale cuts, `FrustumCullHolders`, lazy `SceneWalk`, `holdStaticProps`/`holdWornUnsampled`, and 2D/UI fast skips). Same-session pre-optimization baseline on North Haven (`20261209.3`): Low `18.87 / 19.03 ms` (`allows 60.6`, `135` draws), Medium `32.57 / 31.44 ms` (`allows 36.7`, `165` draws), High `38.65 / 57.80 ms` (`allows 17.4`, `166` draws).

| Map | Quality | Levels, size | Main ms (range) | Card ms (range) | Allows | Pictures | Gap 95 | Draws |
|---|---|---|---|---|---|---|---|---|
| North Haven | Low | g6c5, 0.38 | 9.65 (9.63-11.21) | 11.08 (9.83-11.46) | 89.2 | 59.9 | 29.6 | 61 |
| North Haven | Medium | g3c1, 0.62 | 15.64 (15.52-17.17) | 15.78 (12.52-16.71) | 59.9 | 48.2 | 33.8 | 96 |
| North Haven | High | g0c0, 1 | 18.03 (17.92-18.85) | 20.86 (18.24-21.85) | 47.9 | 42.7 | 37.0 | 98 |
| Forest Road | Low | g6c5, 0.38 | 6.67 (6.50-6.74) | 8.69 (8.54-9.23) | 115.1 | 67.1 | 27.5 | 70 |
| Forest Road | Medium | g3c1, 0.62 | 9.95 (9.56-10.59) | 17.72 (16.98-27.15) | 56.4 | 49.8 | 32.0 | 79 |
| Forest Road | High | g0c0, 1 | 9.64 (9.54-9.97) | 35.80 (34.89-57.06) | 27.9 | 39.1 | 32.8 | 80 |
| Reactor Room | Low | g6c5, 0.38 | 7.57 (7.41-7.86) | 9.46 (9.27-9.63) | 105.8 | 61.7 | 30.5 | 86 |
| Reactor Room | Medium | g3c1, 0.62 | 15.05 (14.94-15.24) | 24.70 (23.95-26.29) | 40.5 | 43.0 | 38.1 | 109 |
| Reactor Room | High | g0c0, 1 | 14.55 (14.50-14.72) | 67.75 (59.40-77.27) | 14.8 | 28.1 | 54.3 | 115 |

Additional 2026-12-09 Iris Xe checks on North Haven (1920x1080, uncapped):

- **Walking (`--walk`, 2 rounds x 4 s, OpenGL):** Low `main 13.59 ms`, `card 8.11 ms`, `allows 78`, `69.1` pictures, `67` draws; Medium `main 18.80 ms`, `card 11.91 ms`, `allows 54`, `50.6` pictures, `108` draws.
- **Low-only without Medium/High thermal soak (OpenGL):** `card 5.96 ms`, `main 7.60-8.97 ms` in turbo boost and `11.56-12.13 ms` under sustained 15W PL1 throttle (`~1.9 ms/pic` total JS in V8 CPU profile).
- **Vulkan (`--angle=vulkan`, Intel Vulkan 1.4.323, Low):** `main 10.56 ms (9.56-10.56)`, `card 9.83 ms`, **`allows 104.6`, `78.4` pictures**, `61` draws.
- **Direct3D 11 (`--angle=d3d11`, Low, warm steady-state, zero GL errors):** `main 22.05 ms`, `card 15.86 ms`, `allows 45.4` (down from `89-115 ms` with `LayeredPieces` off due to fewer FXC shader compiles; remaining gap vs OpenGL/Vulkan is Chromium ANGLE D3D11 GPU-process CPU translation starving the shared 15W CPU+iGPU TDP budget).

### Desktop (Linux, RTX 5070)

Not run.

### MSI laptop (i5-10500H, RTX 3060 Laptop and Intel UHD)

Not run.
