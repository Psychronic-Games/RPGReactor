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

Not yet seen in a running game or editor: nearly all of the battle, vehicle and map changes. The lists of what to look at are in the BATTLES and MAPS files.

## Left, in order

### 1. Forge tools

`editor/src/forge/`. Suggested parts, one reviewer each:

- **Character Builder** (`Character3D/`), without the face files, which belong to another model: body, clothes, hair, export to a project, what the game loads.
- **Prop Builder and Workshop** (`Props/`, `Workshop/`): build, save, export, use on a map.
- **Animation Generator and Effekseer Generator**: what is made against what the Database and the game play.
- **Sound Effect Generator**: rebuilt this week; check export formats, the library, Randomize, and that the project's files match the list.
- **Project Tools, designs and the Forge window itself** (`ProjectTools/`, `ForgeDesigns.js`, `ForgeWindow.js`, `ForgeManager.js`, `HelperThreads.js`): saving designs, pop-out windows, worker threads left running.

### 2. Saving, building, Steam and plugins

- **Project save and open**: `ProjectController.js`, `ProjectManager.js`, `DatabaseManager.js` saves, atomic writes, the lock between two editor windows, autosave, backups, what Cancel and closing lose.
- **Build and deploy**: `BuildManager.js`, the Deployment preferences, encrypted assets, unused-file stripping, the web build (`editor/src/web/`), what a built game is missing against a playtest.
- **Steam**: `editor/src/steam/`, `runtime/reactor_steam.js`: achievements, cloud saves, Workshop items.
- **Plugins**: `PluginManager.js`, `EditorPlugins.js`, `runtime/reactor_plugins.js`, parameters and commands, order, a plugin that fails to load.
- **Game saves**: the runtime's save and load (`reactor_core_io.js`, `reactor_managers.js`): what is not saved and should be. The map audit found props losing state through a save; look for the same shape elsewhere (anything set on an object as a function, or kept in a table outside the save).
- **Playtest**: `PlaytestManager.js`.

### 3. Online play

`runtime/reactor_online*.js` and the server. Left out of the battle audit on purpose. Known from other areas: other players do not see a boat, ship or airship ride; a craft destroyed outside a battle respawns the party aboard a destroyed craft. Test bots use `E2E…` accounts only.

### 4. Importing older projects

`editor/src/legacy/`: RPG Maker 2000/2003, XP, VX, VX Ace, MV and MZ imports. Check one real project of each kind end to end if the files are on this machine.

### 5. The rest of the editor

Global Search, the Audio Player, Options, language switching, the welcome and Help pages, keyboard shortcuts, pop-out windows.

### 6. Performance while playing (last)

Start from the lists already collected:

- `AUDIT-2026-12-03-BATTLES.md`, "For the performance pass".
- `AUDIT-2026-12-03-MAPS.md`, "For the performance pass".

Measure before changing anything (F2 in the game; compare within one session; both machines before a fix counts). The low-end PC is the target.

## Open from finished areas

- BATTLES: Initiative order still ends a one-turn state early for a unit that has already acted.
- MAPS: the "Left" and "Reported but not confirmed" lists.
- DATABASE: Bush on autotiles (stock data inconsistent, not done).
