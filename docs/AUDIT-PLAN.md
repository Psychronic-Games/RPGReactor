# Pre-release audit: where it stands and what is left

Started 2026-12-03. The aim: find real bugs, things that look finished but are not, and dead code, before the Steam release.

## How each area is done

1. A few read-only reviewers, one part of the area each, follow whole paths (what an author or player does, to the saved file, to what the game does with it). Their common brief is the pattern in the "Method" of each finished audit file.
2. Every finding is checked against the code before anything changes.
3. Clear bugs are fixed, each with a test. Fixers work in separate files.
4. Anything that changes how the editor or game behaves on purpose goes to the owner as a short scene from play, with a suggestion, answerable by number.
5. One thing per area is tried in the real game or editor where a probe exists.
6. Per-frame waste the reviewers notice is listed for the last area, not fixed on the way.

## Done

| Area | File | State |
|---|---|---|
| Event commands | `AUDIT-2026-12-03-EVENT-COMMANDS.md` | fixed and decided |
| Database, 3D Models, User Interfaces | `AUDIT-2026-12-03-DATABASE.md` | fixed and decided |
| Battle modes and vehicles | `AUDIT-2026-12-03-BATTLES.md` | fixed, 22 decisions built |
| Map editor and 3D maps | `AUDIT-2026-12-03-MAPS.md` | fixed, 6 decisions built |
| Saving, building, plugins, Steam | `AUDIT-2026-12-06-SAVING.md` | fixed, 8 decisions open |
| Forge tools | `AUDIT-2026-12-09-FORGE.md` | fixed, 11 decisions built |

Not yet seen in a running game or editor: nearly all of the battle, vehicle, map and Forge changes. The lists of what to look at are in the BATTLES, MAPS and FORGE files. Online play is next.

## Left, in order

### 1. Online play

`runtime/reactor_online*.js` and the server. Left out of the battle audit on purpose. Known from other areas: other players do not see a boat, ship or airship ride; a craft destroyed outside a battle respawns the party aboard a destroyed craft. Test bots use `E2E…` accounts only.

### 2. Importing older projects

`editor/src/legacy/`: RPG Maker 2000/2003, XP, VX, VX Ace, MV and MZ imports. Check one real project of each kind end to end if the files are on this machine.

### 3. The rest of the editor

Global Search, the Audio Player, Options, language switching, the welcome and Help pages, keyboard shortcuts, pop-out windows.

### 4. Performance while playing (last)

Start from the lists already collected:

- `AUDIT-2026-12-03-BATTLES.md`, "For the performance pass".
- `AUDIT-2026-12-03-MAPS.md`, "For the performance pass".
- `AUDIT-2026-12-09-FORGE.md`, "For the performance pass".

Measure before changing anything (F2 in the game; compare within one session; both machines before a fix counts). The low-end PC is the target.

Ideas from the owner's video (Vercidium, "I Optimised My Game Engine Up To 12000 FPS", 2026-12-04), set against what the game does:

- Already done: map geometry in chunks, faces nobody can see left out, distance levels for dense models, draws sorted by shader.
- To measure, laptop first (`docs/perf-round2/prop-batching.md` has the steps ready for a laptop session): placed models are drawn one by one. Many copies of one model (trees, lamps, benches) could share one instanced draw, and props that never move could be merged per chunk. `PERFORMANCE.md` has walking the scene's tree at 24% of the main thread on the weak laptop; fewer objects cuts that too.
- To measure: floors and walls built from tiles are one quad a tile. Runs of the same tile could be one stretched quad (the video's "greedy meshing"), where the texture can repeat.
- Small: smaller vertex data for map chunks (positions on a grid fit in bytes). Saves memory and upload time more than frame time.
- Not available: one draw for the whole world needs indirect draws and storage buffers, which WebGL 2 lacks. `WEBGL_multi_draw` is the nearest thing and is worth a test on the Intel laptops.

## Open from finished areas

- BATTLES: Initiative order still ends a one-turn state early for a unit that has already acted.
- MAPS: the "Left" and "Reported but not confirmed" lists.
- DATABASE: Bush on autotiles (stock data inconsistent, not done).
