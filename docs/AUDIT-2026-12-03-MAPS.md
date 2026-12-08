# Map editor and 3D maps audit, 2026-12-03

Five read-only reviews (2D editing; the 3D world; props, structures and pieces; lights, foliage, layers and screens; events on the map), then four fixers who checked each finding against the code before changing anything. Every finding listed under Fixed was confirmed real. Runtime 20261203.13. Tests: `map-audit-resize`, `map-audit-events`, `map-audit-props-tiles`, `map-audit-runtime`.

Seen in the real game (hidden display, `~/.cache/rr-tests/prop-load.cjs`): after a save and Continue on the Demo's first map, all props stood where they were placed and none was moving. Everything else here is covered by tests only.

## Fixed

### In the game

- **Props after loading a save.** In a shipped game, Continue made every prop placed between tiles slide onto the grid, its collision with it. Saves made before the fix come right on load.
- **Props never animated after the first map.** From the second map entered in a session, props did not start the animations and effects chosen for them (since 2026-11-11).
- **A prop whose model file is missing** no longer blocks the player on nothing. A model still loading keeps blocking.
- **Change Tileset on a 3D map** changes the picture at once. Before, only the walking rules changed until a menu or battle.

### Resizing, deleting and Map Properties

- **Resizing from the top or left** now also moves placed 2D buildings with their pictures and blocked cells, the links to neighbouring maps and to floors above and below, and writes the other maps' links back.
- **Events a resize removes** take their 3D model, height, size and attached light with them. Before, the next event with that number inherited them.
- **Shrinking a map** now names the player and vehicle starts it would leave outside.
- **Deleting a map** removes other maps' links to it. Before, the next new map took the number and appeared past their borders.
- **Undoing a resize** no longer undoes the name, tileset, music and other properties changed since.
- **A resize that moves content** also updates Get Location Info commands and commands on troop pages.
- **Map Properties OK** no longer erases the floor's tint and scale, no longer rewrites a missing tileset or drops an encounter with a missing troop (shown as "(missing)"), and keeps hand-written sidecar settings and the camera's focus event.
- **A 3D map resized outside the editor** keeps its painted ground and foliage in place.
- **Tileset changes in the Database** reach the open 3D view. A changed neighbour Shift is mirrored on the other map.

### Tiles

- **Painting the same B to G tile twice** over a cell no longer stacks copies and pushes out the tiles underneath.
- **Ctrl+Z during a stroke** takes back that stroke; it used to lose an undo step.
- The tileset picker lists sheets F and G. A map whose tileset is gone no longer shows the previous map's palette.

### Events and lights

- Right-clicking a Database vehicle in the 3D view opens its Database entry; it no longer offers Copy, which made a broken event.
- A Transfer quick event no longer gets a chest picture and a blocking, action-button trigger in projects that have a chest sheet.
- A new event starts clean when its number was used before. Deleting an event detaches its light (undo re-attaches).
- Undoing an event edit no longer moves Database vehicles back and rewrites the vehicles file.
- Quick events made in the 3D view on a deck stand on the deck.
- The 2D event preview lifts sprites by the game's rule. Choosing a Preview page is an undo step. Event numbers stop below 10000.
- A new light never takes a deleted light's name; renaming a light updates the open map's light commands.
- The "load lights from disk" notice no longer offers to bring back lights just deleted.
- 3D Passage shows side-only blocks and turned tiles. The height grid for a lifted event starts from the ground.
- Global Search hears that the open map changed.

### Props, structures and pieces

- Moving or turning a stamped building keeps its models', doors' and screens' numbers, so event commands still find them.
- "Save as structure" keeps each person's 3D model, height and size; removing a building clears them.
- The size and turn set in the model picker are kept for a new model.
- Clicking a freely placed prop on the flat map no longer snaps it to the grid.
- Passage shows walk-through props as open and lifted props as the game treats them.
- Deleting a 2D structure removes it from maps not opened since.
- A stamped building whose structure was deleted can be moved again.
- Screens inside placed 2D structures keep stable numbers that event commands cannot collide with.
- A prop with a missing model shows as a box in the 3D view and can be deleted. The prop clipboard is cleared on project change.
- Dead code removed: the whole-tile height brush, `libraryModels`, `readSharedFile`, unused counters.

## Decided by the owner, 2026-12-03 (runtime 20261203.14)

All six below were approved as suggested and are built. Where the build differs:

- **3.** A light carried in a 3D map now sits on its carrier. A light whose offset was set to make up for the old error moves half a tile west and one north.
- **4.** A sun stored with no direction shows its real numbers (yaw -70, pitch -50) and looks the same. The Pitch slider stops at -1.
- **6.** A building placed before today gets its counters and ladders the next time its map is opened with the structure tool, or when the structure is saved again in the workshop.

Not seen in a running editor or game. Tests: `map-decisions-lights`, `map-decisions-structures`.

## The decisions

Each as a scene, with what I would do.

1. **The "Blocked by walls" tick on a light.** You place a lamp behind a wall and untick "Blocked by walls" so it shines through. Nothing changes in the game: only "Casts shadows" decides. **I would** remove the tick, so one control does one thing.
2. **Lights on 2D maps look different in the editor and the game.** You place a lamp on a 2D map. The editor shows a pool of light on the ground a little below the marker. The game shows a round glow above the marker, wider, with no shadows. **I would** make the editor show what the game shows, so games keep the look they have today.
3. **Lights sit half a tile off.** You attach a torch to the player. In the game it burns half a tile to the right of them and one tile below. And a light placed by clicking the 3D ground lands half a tile south of the click. **I would** put a carried light on its carrier and make a click place the light where you clicked, and leave lights already placed where they look now.
4. **The sun's sliders.** You drag the sun's Pitch to the right: nothing happens for half the slider. You nudge Yaw from 0 to 1 and the sun jumps a long way. **I would** cut the dead half off the Pitch slider and make 0 mean 0.
5. **Three things the game can do that have no control.** Hiding a light's glowing source, making an attached spotlight turn with whoever carries it, and gusts of wind in the grass. The Demo already uses the first, by hand. **I would** add two ticks to the light panel and a Gust slider to the foliage panel.
6. **Counters, ladders, bushes and damage floors inside a 2D building.** You place an Inn building with a counter. In the game you cannot talk to the innkeeper across it; a ladder inside does not act as one. **I would** make all four work.

## Left

- Renaming a light updates commands on the open map only, not other maps or common events.
- A level's openings are moved by a resize but not dropped when a shrink cuts them off.
- Rotate and scale on a stamped building whose structure was deleted still do nothing.
- A stamped building's lights are renumbered when it is moved.
- After Continue, an animation an event command had stopped on a prop plays again (that state is not saved).
- `ProjectController.getNextMapId` has no caller but a test.

## Reported but not confirmed

- 2D workshop "Save and Back" may reload the map before the pictures finish baking.
- Unticking 3D in Map Properties leaves the map opening in the 3D view.
- The media preview always loops; the game ends a non-looping screen.
- In the 2D editor the darkness may draw under props.

## For the performance pass

In the game:
- `reactor_sprites.js:6951`, `reactor_3d_lighting.js:9335-9405`: light lists rebuilt every frame; `:8764`, `:8747` a new ambient object per call; `:9121`, `:9135` per overridden light.
- `reactor_3d.js:10463`, `:10451`: light candidates array and sort each frame.
- `reactor_3d_lighting.js:8955`: a one-map light cache that a neighbour's read evicts.
- `reactor_3d_surround.js:1863-1937`: neighbours' update and haze allocate and walk every frame; `:258-270` per ground-height read on maps with levels.
- `reactor_media_surfaces.js:1992`: surfaces updated twice a frame.
- `reactor_3d_doors.js:928-970`: every walker read before a door is near; lock checked four times.
- `reactor_3d_models.js:15655`: a model's height resolved on every overlap test.

In the editor:
- `TilemapManager.js:2419` the passage overlay rebuilt on every paint step; `:2983` water animation visits every A1 tile.
- `MapEditor.js:339` four whole planes scanned per paint step on maps with turned tiles.
- `EventManager.js:1171` two scans of all events per pointer move; `:3755` every sprite rebuilt for one change; `:2794` a file re-read each second.
- `MapEditor3D.js:4543` a raycast of everything per pointer move; `:6599-6777` closures and arrays made each frame.
- `LightingManager.js:1349` every light walked each frame, tool open or not.
- `ModelPropsManager.js:130` all prop sprites rebuilt per drag step; `MapElevation.js:693` props re-normalised per call.
