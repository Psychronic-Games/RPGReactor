# Measuring placed models on the laptop

For the Claude session on a Windows laptop. Read this, run the measurement, write the numbers at the bottom. Nothing here changes the game.

## What we are trying to find out

The owner wants the game to run well on weak PCs. Each model placed on a map (a tree, a lamp, a bench: a "prop") is drawn by itself today, even when thirty of them are copies of one model. Two changes could make that cheaper:

- **Copies drawn together:** all copies of one model that stand still drawn in one go (three.js `InstancedMesh`).
- **Still props merged:** props that never move or animate joined into one mesh per area of the map.

Both are real work and could break things (collision, shadows, cut-aways, animations, the Tactical view). So before building either, we measure the most they could save: **time the game with the props in the scene, then with the props taken out, in turns, in one session.** Drawing them together can never save more than removing them does.

- If removing them saves little on the laptop, the idea is dropped.
- If it saves a lot, the next step is a design, not code.

The desktop is too fast to show the problem. The laptop's numbers are the ones that count.

## Background

- The idea came from a video the owner sent (Vercidium, "I Optimised My Game Engine Up To 12000 FPS", 2026-12-04). What it suggests and where the game stands is in `docs/AUDIT-PLAN.md` under "Performance while playing".
- `docs/PERFORMANCE.md` (2026-11-11, the Iris Xe laptop): in a North Haven raid at low quality levels, the 3D draw was 52% of the main thread and walking the scene's tree 24%. Fewer separate objects should cut both.
- The desktop's version of this probe is `~/.cache/rr-tests/prop-cost.cjs` (Linux harness; not in the repo). The code below is the same page-side code.

## How to run it

Use the laptop's own harness (`%LOCALAPPDATA%\rr-tests`: PowerShell and CDP scripts that drive NW.js on a copy of the Demo; its notes are in the handoff's harness lines). Rules that apply, from `CLAUDE.md`: one game at a time, on a copy of the Demo, close it when done, do not open windows while the owner is playing unless they said to.

1. Start the Demo copy on **map 5 (North Haven), player at 81,57**. Wait about 15 seconds for the map to finish loading.
2. Leave the game's automatic quality as the laptop has it. Note the GPU and CPU levels it settled on (F2 shows them). Do not force High: we want what a player on this machine gets.
3. Evaluate **snippet 1** in the game page. It returns the census.
4. Evaluate **snippet 2** six times, with `on` set to `true, false, true, false, true, false`. Each call takes about 5 seconds and returns one row.
5. Evaluate **snippet 3** to put the props back. Close the game.
6. Repeat on **map 8 at 60,60** (Forest Road: 60 copies of one tree, the map with the most props) and, as a control, **map 1 at 22,25**.
7. Run the whole thing twice on the Iris Xe laptop if its numbers swing between runs (the Direct3D 11 path differs by up to 20% between sessions: compare only within one session).

### Snippet 1: the census

```js
new Promise(res => {
    const base = Reactor3D.PROP_EVENT_BASE || 10000;
    const props = [], others = [];
    for (const event of $gameMap.events()) { const holder = event && Reactor3D.modelHolderFor(event); if (!holder || !holder.object) continue; (event._eventId >= base ? props : others).push(holder); }
    window.__props = props;
    const byModel = new Map(); let meshes = 0, tris = 0, skinned = 0, objects = 0, still = 0;
    for (const h of props) {
        let m = 0, t = 0, sk = false, n = 0;
        h.object.traverse(o => { n++; if (o.isMesh) { m++; const g = o.geometry; t += g ? (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3 : 0; if (o.isSkinnedMesh) sk = true; } });
        meshes += m; tris += t; objects += n; if (sk) skinned++; else still++;
        const row = byModel.get(h.spec) || { copies: 0, meshes: m, tris: Math.round(t), skinned: sk }; row.copies++; byModel.set(h.spec, row);
    }
    let sceneObjects = 0; Reactor3D.viewport().scene().traverse(() => { sceneObjects++; });
    const r = Reactor3D.viewport()._renderer, direct = r.renderBufferDirect; let draws = 0, propDraws = 0;
    const set = new Set(props.map(h => h.object));
    const isProp = o => { for (let p = o; p; p = p.parent) if (set.has(p)) return true; return false; };
    r.renderBufferDirect = function(camera, sc, geometry, material, object) { draws++; if (isProp(object)) propDraws++; return direct.apply(this, arguments); };
    requestAnimationFrame(() => requestAnimationFrame(() => { r.renderBufferDirect = direct;
        const models = [...byModel].map(([k, v]) => Object.assign({ model: String(k).split('/').pop().slice(0, 40) }, v)).sort((a, b) => b.copies * b.meshes - a.copies * a.meshes);
        let batched = 0; for (const m of models) batched += m.skinned ? m.copies * m.meshes : m.meshes;
        res(JSON.stringify({ revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), props: props.length, still, skinned, otherModels: others.length, distinctModels: byModel.size,
            propMeshes: meshes, propObjects: objects, sceneObjects, propTriangles: Math.round(tris), drawsThisFrame: draws, propDrawsThisFrame: propDraws,
            propMeshesIfBatched: batched, top: models.slice(0, 12) })); }));
})
```

What the fields mean:

- `props`, `distinctModels`: how many props stand on the map and how many different models they are. Many props of few models is where drawing copies together pays.
- `still` / `skinned`: props with no skeleton against props with one. Only the still ones can be drawn together simply.
- `drawsThisFrame`, `propDrawsThisFrame`: draw commands in one frame, and how many of them were props (shadow and reflection passes included).
- `propMeshes`, `propMeshesIfBatched`: meshes the props are made of now, and how many would be left if every still model's copies were one draw per mesh.
- `sceneObjects`, `propObjects`: everything three.js walks each frame, and the props' share.

### Snippet 2: one timed turn

Set `on` to `true` (props in the scene) or `false` (taken out). `span` is the measured time in milliseconds.

```js
new Promise(res => {
    const props = window.__props, on = true, span = 4000, settle = 800;
    for (const h of props) { const o = h.object; if (on) { if (o.__was && !o.parent) o.__was.add(o); } else if (o.parent) { o.__was = o.parent; o.parent.remove(o); } }
    const r = Reactor3D.viewport()._renderer, direct = r.renderBufferDirect; let draws = 0;
    r.renderBufferDirect = function() { draws++; return direct.apply(this, arguments); };
    let n = 0, t0 = 0, last = 0, worst = 0, work = 0;
    const tick = () => { const now = performance.now(); if (!t0) t0 = now; if (now - t0 > settle) { if (last) { n++; worst = Math.max(worst, now - last); work += Graphics._fpsCounter ? Graphics._fpsCounter.duration || 0 : 0; } last = now; }
        if (now - t0 < settle + span) requestAnimationFrame(tick); else { r.renderBufferDirect = direct; res(JSON.stringify({ props: on ? 'in' : 'out', frames: n, ms: +(span / Math.max(1, n)).toFixed(3), workMs: +(work / Math.max(1, n)).toFixed(3), fps: Math.round(n * 1000 / span), worst: +worst.toFixed(1), drawsPerFrame: Math.round(draws / Math.max(1, n + 1)) })); } };
    requestAnimationFrame(tick);
})
```

### Snippet 3: put the props back

```js
(() => { for (const h of window.__props) { const o = h.object; if (o.__was && !o.parent) o.__was.add(o); } return true; })()
```

## Traps

- **Read `workMs`, not frames a second.** Snippet 2 returns both. `workMs` is the game's own work per frame and is not hidden by a frame cap; `ms` and `fps` are only useful when the game runs uncapped.
- **Vsync.** With vsync on, frames a second stop at the screen's refresh and the two turns look equal. Either run the game uncapped (the desktop harness passes `--disable-gpu-vsync --disable-frame-rate-limit`) or, better on a laptop, read the game's own work per frame: F2 shows "ms", and `performance.now()` around the frame is what `CLAUDE.md` asks for. If the frame rate is pinned at the refresh in both turns, say so and report the F2 ms for each turn by hand.
- **The unfocused game pauses itself.** Without `Emulation.setFocusEmulationEnabled` it sits still and every number is zero.
- **Automatic quality may move during the run.** If the GPU or CPU level changes between turns, the turns are not comparable: run again once it has settled, and note the levels.
- **Taking the props out also removes their shadows and their collision outline's picture, not their collision.** The player is not moved. Nothing is saved.
- **A prop whose model is still loading has no object yet** and is not counted: wait for the map to finish loading.

## What to report

Write the results here, under a dated heading, per machine and map:

- machine, GPU, runtime revision, the quality levels the game settled on;
- the census (one line is fine: props, distinct models, still/skinned, draws and prop draws, scene objects and prop objects, meshes now and if batched);
- the six rows of snippet 2 and the mean ms with props in and out;
- whether vsync capped the run, and anything odd seen on screen.

Then one plain sentence for the owner: how many milliseconds a frame the props cost on this machine out of how many, and so whether drawing copies together is worth designing.

## If it is worth it

Do not build it in the same session. The next step is a short design for the owner covering what a batched prop gives up: its own collision body and outline (walkers, vehicles and flying craft read them from the event, which stays), its cut-away in the Tactical view, shadows, distance levels (`GeometryDetail`), the "always" animation and effect rules (animated props stay as they are), per-prop tint or look, and Change Tileset rebuilding the scene. `docs/DESIGN-3D-WORLDS.md` and `runtime/reactor_3d_models.js` (`_modelInstances`, `cloneModelTemplate`, `Game_Map.setupEvents`'s prop wrapper, `Reactor3D.startProps`) are where to start reading.

## Results

### Desktop (Linux, RTX 5070), 2026-12-04, runtime 20261204.2, hidden display

Frames were held at about 113 a second in every turn (a cap of the hidden display), so frames a second say nothing here. `workMs` (the game's own work a frame, `Graphics._fpsCounter.duration`) is the number to read.

| Map | Props | Models | Prop triangles | Scene objects (props' share) | Draws with / without props | Work ms with / without |
|---|---|---|---|---|---|---|
| 5 North Haven, 81,57 | 20, none with a skeleton | 2 (19 copies of one tree) | 310,448 | 2,902 (60) | 116 / 112 | not read (run before `workMs` was added) |
| 8 Forest Road, 60,60 | 60, none with a skeleton | 1 (60 copies of one tree) | 937,800 | 2,526 (180) | 79 / 57 | 2.96 / 3.26 (turns: 2.70, 2.59, 3.60 in; 2.51, 3.83, 3.44 out) |

What it says on this machine: no saving that can be told from the noise. The game's work a frame swings by more than a millisecond between turns, and the props are a small part of the scene: 7% of its objects on the map with the most of them, and on that map 22 of 79 draws. In North Haven only about four draws a frame were props.

So on the Demo's maps the props are not where the frame goes on a fast machine. Two things the laptop run should settle: whether 22 of 79 draws matters on an Intel GPU (map 8 is the one to measure), and what the other 2,300 scene objects are (buildings' pieces, most likely), since that is the larger share of what three.js walks.

### Iris Xe laptop (i5-1145G7), 2026-12-04, runtime 20261204.4

Intel Iris Xe on OpenGL (the backend this laptop's own record chose), weak tier, picture 1920x1080, a new game on a copy of the Demo with a new browser profile, 45 seconds on the map before the first turn. The copy started on the levels the laptop's Demo had saved, and Auto was held where it stood for the turns (GPU level 3, CPU level 2 unless said), because in the first North Haven run it moved between turns. Eight turns a run, props in and out by turns, 4 seconds each; the figures are the means of four.

"Work" is the game's own work a frame on the main thread (`Graphics._fpsCounter.duration`); "card" is the game's own clock on the graphics card (`Reactor3D.Quality.GpuClock`). In the capped runs V-Sync held the game to 60, as the Demo ships; in the uncapped runs the browser's vsync and the game's frame limit were both off.

| Map | Run | Frame ms in / out | Work ms in / out | Card ms in / out | Draws in / out |
|---|---|---|---|---|---|
| 5 North Haven, 81,57 | capped | 18.7 / 18.6 | 15.3 / 15.1 | 12.5 / 11.8 | about 150 both |
| 8 Forest Road, 60,60 | capped | 17.8 / 16.7 | 9.6 / 8.8 | 11.3 / 10.1 | 75 / 59 |
| 8 Forest Road, 60,60 | uncapped, GPU level 1 | 14.8 / 14.2 | 12.8 / 11.8 | 9.1 / 8.8 | 69 / 54 |
| 1 Reactor Room, 22,25 | capped | 17.2 / 18.6 | 10.6 / 9.2 | 18.2 / 12.7 | 47 / 57 |
| 1 Reactor Room, 22,25 | uncapped | 14.6 / 13.5 | 10.5 / 9.4 | 20.3 / 12.5 | 37 / 39 |

Census:

| Map | Props | Models | Prop triangles | Scene objects (props' share) | Draws in a frame (props) | Prop meshes now / if batched |
|---|---|---|---|---|---|---|
| 5 | 20, none with a skeleton | 2 (19 copies of Tree-01) | 310,448 | 2,898 (60) | 157 (3) | 20 / 2 |
| 8 | 60, none with a skeleton | 1 (60 copies of Tree-01) | 937,800 | 2,398 (180) | 78 (16) | 60 / 1 |
| 1 | 12, none with a skeleton | 4 | 1,949,296 | 856 (43) | 59 (8) | 19 / 5 |

For the owner: on this laptop the props cost about 0.2 ms a frame of 18.7 in North Haven and about 1 ms of 15 to 18 on Forest Road, the map with the most of them, so drawing copies together is not worth designing. Taking all 60 trees out, which is more than drawing them together could ever save, gains about 6% there; drawn together they would still be 937,800 triangles for the card.

What the run found that is worth more:

- **Reactor Room's props are heavy models, not many models.** Twelve props hold 1.95 million triangles: `RPGReactor-Computer-01` is 488,186 triangles and stands three times, the tower (`RPGReactor.glb`) is 370,131. Taking the props out cut the card's time from 18 to 20 ms a frame to 12.5. That is the card drawing triangles; drawing copies together would not change it. Lighter models, or distance levels that reach these props, would.
- **North Haven's cost is the main thread, and it is not the props.** 15 ms of work a frame at about 150 draws. Of 2,898 scene objects, 1,674 are under `pieces` (532 of them `foliage`, 59 `doors`) and 932 under `character-models` (62 characters); 619 of 2,137 meshes were visible. This answers the desktop's question about the other objects.
- **On Forest Road the largest group is the next map.** `neighbor:west` (North Haven shown from the road) is 1,279 of 2,398 objects and 1,226 meshes; the road's own pieces are 233.

Odd, and not explained: in the capped Reactor Room run the frame rate was lower with the props out (53 a second against 58) while the card's time fell; and uncapped, the card's time there (20 ms) is longer than the gap between frames (14.6 ms), with 95 in 100 gaps under 31 ms. My guess is that not every frame draws the 3D picture when the card is behind, so "frame ms" on that map counts frames that drew nothing new; I did not check it. The work and card figures do not depend on it.

Harness: `%LOCALAPPDATA%\rr-tests\harness\prop-cost.ps1 -Map 8,60,60 [-Uncapped]` (it runs `cold.cjs` with `probes\prop-cost.js`: the three snippets above in one, with the card's clock, the levels held and the scene's parts added). Raw output: `rr-tests\out\prop-cost-*.txt`.

### Iris Xe laptop, the same day: where North Haven's frame goes

Same setup, map 5 at 81,57, GPU level 3 and CPU level 2 held.

**The still world's matrices are already frozen.** Of 2,898 scene objects 895 recompose a matrix each frame, and 882 of those are under `character-models`; the still parts have 12. `scene.updateMatrixWorld()` timed by itself: 0.13 ms a call, 0.12 with those 12 frozen too, 0.07 with every still part not walked at all (`probes\matrix-cost.js`). Nothing to gain there. (A 20-second CPU profile had put the matrix work at about 0.75 ms a frame; timed directly it is far less, so the profile's small functions are not to be trusted to that precision.)

**Each large part taken out of the scene by turns, uncapped** (`probes\group-cost.js`; 17 turns of 4 seconds, the whole scene between each; a part taken out loses its draws, its shadows and its share of the scene walk, while the game's updates of it still run). The whole-scene turns ranged 11.3 to 13.5 ms of work and 14 to 19.6 ms on the card, so a difference under about 1 ms of work is noise.

| Taken out | Objects (meshes) | Work ms | Card ms | Frame ms | Draws |
|---|---|---|---|---|---|
| nothing (9 turns) | 2,898 | 12.4 | 17.1 | 15.2 | 98 |
| `character-models` | 935 (335) | 8.0 | 10.3 | 12.4 | 86 |
| `pieces` (all map pieces) | 1,674 (1,669) | 9.2 | 12.6 | 13.3 | 40 |
| `pieces > foliage` | 533 (532) | 11.4 | 18.0 | 14.8 | 86 |
| `neighbor:east` | 249 (98) | 11.4 | 17.0 | 14.8 | 96 |

What it says: the characters are the largest cost, about 4.4 ms of the main thread and about 7 ms of the card for some 12 draws, before counting their updates. All the map's pieces together are about 3.2 ms and 4.5 ms for 58 draws. The foliage and the neighbouring map cannot be told from noise. So merging still pieces is worth at most 3 ms on this map, and the crowd is where to look first.

**A fault in these figures, found afterwards.** The 3D world is not drawn on every refresh, and how often it is drawn changes between turns and between sessions: on 55 to 68% of refreshes in one uncapped session, on 64 to 100% in a capped one (two states within one run: 60 refreshes a second with the world on 65% of them and the card at 19 ms, or 48 a second with it on 90 to 95% and the card at 15.5 ms), and in two passes on every refresh in others. "Work ms a refresh" therefore mixes refreshes that drew the world with refreshes that did not. The capped run of the same turns (medians of three; `worldPerTick` in the output) agrees on the order: characters out 11.2 to 8.6 ms of work and 16.7 to 12.2 ms on the card, pieces out to 9.7 and 11.0; the foliage and neighbour turns fell in the other state and say nothing. Read the table above as the order of the costs, not as their sizes. Frames a second counted from refreshes overstate what the player sees of the world here.

**What the characters' cost is made of** (`probes\char-cost.js`, `probes\char-gpu.js`, capped, levels held):

- The loaded bodies at 81,57: the party of 7 (706,075 triangles, 385 bones, each 43% of the view's height or more), 1 NPC in view, 6 out of view (1.14 million triangles, none drawn, no cost found), and the 20 props.
- **The six followers are most of it.** Taken out of the scene: 15.3 to 10.6 ms of work a refresh (three sessions: 3.6, 3.9 and 4.7 ms less), the card 11.8 to 9.9 ms, 53.6 to 58.9 refreshes a second. About 0.8 ms of the main thread a follower.
- **Not one thing in them.** Their bones not updated: about 1 ms less. Their motion not sampled: about 1 ms less. No shadow cast, no blended parts, a plain material (they are unlit `MeshBasicMaterial` already): nothing. Two CPU profiles, with and without them (`harness\prof-diff.cjs`), show the difference spread over three.js's per-draw work (`renderObjects`, `setProgram`, uniforms, `skeleton.update`, matrices), a few ms a second each, with no function standing out. That comparison was across two sessions and Auto was not held: without the followers it settled on GPU level 1 instead of 3, so the saving went into the picture and the frame rate stayed where it was.
- **Their triangle count is not the card's problem.** A picture draws about 290,000 to 360,000 character triangles with the distance levels on. Levels three times coarser (about 255,000): no change on the card. Levels off (475,000 to 780,000): 2 to 4 ms more. The levels are worth having and there is little left in making them coarser.
- Setting a body's `visible` to false had no effect (the model sync puts it back), so that turn says nothing.

**The frame at each fixed Graphics Quality** (`probes\fixed-levels.js`, uncapped, two turns of 5 seconds each; the card's clock does not run outside Auto, so only the main thread is given):

| Map | Low (0.38 of the size, no shadows) | Medium (0.62) | High (whole size) |
|---|---|---|---|
| 5 North Haven | 69 refreshes a second, 12.6 to 13.2 ms of work | 58 to 63, 14.2 to 16.3 ms | 65 to 68, 15.8 to 17.2 ms |
| 8 Forest Road | 86 to 88, 9.7 to 9.9 ms | 68 to 69, 12.2 to 12.5 ms | 67 to 68, 11.7 to 12.3 ms |
| 1 Reactor Room | 84, 6.9 to 7.1 ms | 65 to 67, 12.1 to 13.2 ms | 69 to 71, 16.2 to 16.6 ms |

What it says: no quality setting reaches 100 a second on this laptop. At Low, with the card asked for a seventh of the pixels and no shadows, North Haven's main thread alone is about 13 ms a refresh; that is the wall there. The Reactor Room at Low has only 7 ms of main-thread work and still stops at 84: the card, and the props' 1.95 million triangles are the likely reason (not tested at Low).

**Where the probes are.** The page-side probes of this section and the last are in the repo, `editor/tests/perf/probes/` (`prop-cost.js`, `matrix-cost.js`, `group-cost.js`, `char-cost.js`, `char-gpu.js`, `render-count.js`, `fixed-levels.js`, the two hooks, and `prof-diff.cjs` for two CPU profiles), so either machine can run them: each is one expression to evaluate in the game's page (CDP `Runtime.evaluate` with `awaitPromise`), and works on any map. Only the launcher is per machine: on this laptop `%LOCALAPPDATA%\rr-tests\harness\prop-cost.ps1 -Map 5,81,57 -Probe <name> [-Uncapped]`, which reads its own copy in `rr-tests\probes`; a probe changed in one place is copied to the other by hand. The raw output (`rr-tests\out`) stays on the laptop; the figures that matter are in this file.

The yardstick for what comes next is the benchmark, built the same day: `editor/tests/perf/bench.cjs`, described with this laptop's baseline in [benchmark.md](benchmark.md). Today's figures above moved by a third between sessions for the same scene; the benchmark's do not within a run.

### MSI laptop (i5-10500H, RTX 3060 Laptop and Intel UHD)

Not run. Measure on the Intel UHD if the game can be made to start on it; that is the weak case.
