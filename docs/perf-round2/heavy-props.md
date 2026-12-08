# The Reactor Room's heavy props

Measured on the Iris Xe laptop (i5-1145G7, OpenGL, 1920x1080, uncapped), 2026-12-04, runtime 20261204.4, with the benchmark's launcher and one-off probes (`node editor/tests/perf/bench.cjs --maps=1,22,25 --probe=<name>`; the probes are in `editor/tests/perf/probes/`). Nothing in the runtime was changed.

## What is drawn

Map 1 at 22,25. The props: three `RPGReactor-Computer-01` (488,186 triangles each), the tower `RPGReactor.glb` (370,131, one mesh 11.5 by 20 by 10.8 tiles, the camera inside it), seven monitor arms, a tree.

| Quality | Triangles a picture | Of them props | Shadow pass | Card ms, props in / out | Main ms, props in / out | Pictures a second in / out |
|---|---|---|---|---|---|---|
| Low (0.38 of the size, no shadows) | 1,003,886 | 769,137 | none | 13.9 / 9.5 | 8.8 / 6.9 | 59.5 / 67.8 |
| Medium (0.62, lite shadows) | about 1,390,000 | 849,088 | 221,473 | 31.0 / 18.9 | 17.7 / 13.8 | 41.1 / 51.4 |

(`heavy-props.js`, `shadow-draws.js`.) Taking the props out also takes away what they cover of the screen: the tower is the room's walls and floor. So "props out" is more than their triangles, most of all at Medium.

At Low the colour picture draws each computer at 127,106 triangles (381,318 for the three) and the tower whole (370,131). At Medium 420,916 and 370,131.

## Why they stay heavy

- **The computers stop at 127,106 triangles** because the levels below that are made across texture seams (`loose`: 40,121 down to 21,722), and those are drawn only where their error is under one pixel (`GeometryDetail.LOOSE_DETAIL`, set 2026-11-15 after the owner saw patches of another part's colour on a character at Auto's low levels). The model is cut into very many texture islands, so the levels that keep every seam end early.
- **Relaxing that rule gains little.** `--toggle=Reactor3D.GeometryDetail.LOOSE_DETAIL --values=4,1`, four rounds: at Low the card 13.7 ms against 14.9 (ranges 10.7 to 16.0 and 13.8 to 15.5, which overlap), 63 pictures a second against 59.7; at Medium and High nothing. Not worth the patches.
- **The tower is drawn whole because the camera is inside it.** Its level is chosen at the nearest point of its bounds, which is the camera itself. Judging by its box and not its sphere changes nothing (`level-bounds.js`): the camera is inside both.
- **The shadows are not the problem.** At Medium the shadow pass draws 221,473 triangles a picture; the props cast at coarse levels (the tower at 99,648, a computer at 23,650 to 26,227) and are redrawn on 0.1 to 0.3 of the pictures.

## What would help

**Cutting a large rigid mesh into spatial pieces.** With the tower's box cut 4 by 4 by 4, 90% of its triangles (333,661) are in pieces the camera does not see from 22,25 (`chunk-estimate.js`). A prototype built in the test page (`cut-prototype.js`: 52 pieces, each a mesh with its own vertices under the tower's mesh; the whole mesh leaves the view's layer and still casts and collides; 110 ms to cut) drew this, three rounds by turns:

| Quality | Triangles a picture, pieces / whole | Card ms, pieces / whole | Main ms | Pictures a second | Draws |
|---|---|---|---|---|---|
| Low | 740,816 / 1,004,926 | 13.0 / 15.1 | 9.0 / 8.7 | 60.8 / 60.0 | 56 / 53 |
| Medium | 2,233,494 / 2,463,944 (these counts are too high, see below) | 32.4 / 30.7 | 17.0 / 17.3 | 40.0 / 40.7 | 86 / 74 |

So: about 2 ms of the card at Low (a seventh) for three more draws, with the same picture; nothing that can be told from noise at Medium, where the card's time is the pixels more than the triangles. On this laptop the Reactor Room at Low already draws 60 pictures a second, so a player here would not see it; a card half as fast would. It would matter more in a game whose whole level is one imported mesh, which this one test does not show.

It is not built. It would need a design first: the pieces under a prop's tint and look changes, the Tactical cut-away, mirrors and reflections, the picking of a level per piece (their borders must stay locked so no crack opens, which the levels' `LockBorder` already does), the memory of a second copy of the vertices, and when to cut (at load, in the geometry worker).

**Lighter models.** The certain gain is in the assets: a desk computer of 488,186 triangles in very many texture islands cannot be made cheap at run time without the patches. Built the same day, below: the editor rebuilds such a model with a new texture.

## Built: Rebuild with a new texture (the editor)

The editor's Optimize could not reduce these two models: its collapse keeps every texture seam, 209,128 of the computer's 300,756 vertices are on one, and "aggressive" stops at 347,945 triangles of 488,186 (the tower: 341,890 of 370,131). The new choice, "Rebuild with a new texture" (`editor/src/utils/SurfaceRebake.js`, the `rebuild` preset of `GlbOptimizer.js`), welds the seams shut, reduces the shape freely, lays out a new texture and paints it from the original surface. Run as the editor runs it (a browser page, a canvas for the pictures, a worker; `rebuild-in-page.js`):

| Model | Triangles | File | Time |
|---|---|---|---|
| `RPGReactor-Computer-01` | 488,186 to 48,818 | 15.8 to 2.3 MB | 13.3 s |
| the tower (`RPGReactor`) | 370,131 to 37,013 | 12.9 to 2.2 MB | 9.8 s |

With both swapped into the benchmark's copy of the Demo (the Demo itself is unchanged), the Reactor Room, three rounds of 4 seconds, against the baseline of the same day (two runs, so read the size of the change, which is far past the tenth two runs differ by):

| Quality | Card ms, before / after | Main ms | Allows | Pictures a second |
|---|---|---|---|---|
| Low | 15.6 / 10.4 | 9.1 / 9.0 | 64 / 96 | 57.5 / 62.4 |
| Medium | 31.2 / 14.4 | 17.8 / 16.5 | 32 / 61 | 40.4 / 51.3 |
| High | 69.9 / 29.4 | 29.9 / 21.8 | 14 / 34 | 27.2 / 40.5 |

The look, judged from the page's picture at High before and after (`bench.cjs --probe=hold-quality --shot=`): the room, the consoles and their screens read the same; the nearest console is a little softer up close (its new picture uses 38% of its square, in about 5,000 charts). Not judged in motion or by the owner.

**The Demo's own two models are rebuilt** (owner, 2026-12-04), the originals are the files of commit 1e9aa7fc and before (the owner looked at both in the editor, saw no difference, and deleted the `.glb.orig` backups). A fresh copy of the Demo then measured, the Reactor Room: the card 8.1 ms a picture at Low, 13.6 at Medium, 28.5 at High; 66.5, 53.4 and 40.6 pictures a second; `allows` 106, 63 and 35. Not walked: the tower is the room's floor and walls, and its collision and standing heights now come from the rebuilt shape.

Not rebuilt, by design: cut-outs and see-through parts (a tree's leaves), skins, parts with shape keys, parts with a normal or glow map. Those take the old collapse.

## A counting trap

`renderBufferDirect` sees a crowd pool's draw (`Reactor3D.CasterCrowd`, the moving casters' shapes in one buffer) as the pool's whole room, 262,144 triangles, each time. The pool's draw call is replaced by its ranges (`gl.drawElements` is wrapped), so what is drawn is the ranges: 42,000 to 48,000 triangles a draw here. A probe that counts triangles there must read `CasterCrowd._pending` for a mesh named `caster-crowd` (`shadow-draws.js` does). `heavy-props.js` and `cut-prototype.js` do not, so their Medium totals are about 1.1 million too high; their Low totals have no shadow pass and are right.
