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

### Desktop (Linux, RTX 5070)

Not run.

### MSI laptop (i5-10500H, RTX 3060 Laptop and Intel UHD)

Not run.
