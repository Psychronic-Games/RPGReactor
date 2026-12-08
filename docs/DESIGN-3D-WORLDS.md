# Building 3D worlds from 2D tilesets

RPG Reactor can draw an ordinary RPG Maker map in 3D. The map stays a valid 2D map: what each tile becomes in 3D is set once per tileset, and the rest is worked out from how the map is painted. This page covers turning a map 3D, classifying a tileset's tiles, how walls, roofs, gates and forests are built from them, where the 3D data is stored, and how a 3D map is lit.

For the Build bar's pieces and shapes, blueprints, terrain brushes, water and foliage painting, see [Authoring a world](AUTHORING.md).

## Making a map 3D

1. Open the map's **Map Properties** and turn on **3D**. This writes `<3d>` into the map's note.
2. Open **Database › Tilesets**, choose the map's tileset and switch to the **3D Shape** mode.
3. Pick a tool from the **3D tool** palette (for example **Scenery**) and drag a rectangle across tiles on the sheet. A click sets a single tile.
4. Return to the map. Its 3D view rebuilds with the new classes.

A tileset that has never been classified draws flat: every tile lies on the ground. To get a starting point from the maps you have already painted, see [Generating classes from your maps](#generating-classes-from-your-maps).

A map's sidecar (`MapNNN.r3d.json`) can also set its mode. The `<3d>` note is the switch: without it the map is 2D whatever its sidecar holds, and with it the sidecar can still set `"mode": "2d"`.

## Tile classes

Each tile in a tileset has one 3D class. A tile is the same kind of thing wherever it is painted, so the class is stored per tileset, not per map.

| Class | What it builds | Use it for |
| --- | --- | --- |
| **Auto** | No class. The tile lies flat. | anything not yet classified |
| **Flat** | A flat quad on the ground | floors, roads, water, painted markings |
| **Upright** | Part of a standing picture that turns to face the camera | buildings drawn as one picture, statues, props seen from any side |
| **Scenery** | Raises its cell one tile into a solid mass; the sides take wall art | walls, cliffs, building shells, mesas |
| **Foliage** | One standing cut-out per cell; the ground under it stays flat | forests, mountain ranges, bushes |
| **Panel** | A thin standing plane with a fixed facing | gates, doors, signs, fences, banners |

The palette has more tools than classes:

| Tool | What it does |
| --- | --- |
| **Select** | Selects a tile to preview it in 3D, without changing it |
| **Flat**, **Upright**, **Scenery**, **Foliage**, **Panel** | Paints that class |
| **Auto** | Removes the class |
| **Clear** | Removes everything set on the tiles: class, object, stand-in and roof |
| **Object** | Groups a rectangle of tiles as one object (see [Standing pictures and declared objects](#standing-pictures-and-declared-objects)) |
| **Role** | Inside an object, switches cells between standing and lying flat |
| **Roof** | Pairs a wall with the roof that caps it (see [Walls and roofs](#walls-and-roofs)) |

The **Key** lists the marks the sheet shows for each class, object, flat role and roof pairing. The **3D preview** beside it shows what the selected tile becomes.

An autotile (A1–A4) has 48 shapes, one per corner arrangement. Its class is set once for the whole kind, and every shape uses it.

## Walls and roofs

A **Scenery** cell rises one tile above the ground under it (plus any elevation painted on the map). Side faces are built only where a neighbour is lower, so a block of wall is solid and the corridors cut through it are open floor.

When the cell holds a wall autotile (A3, or an A4 wall row), its sides take that wall's art:

- The art repeats once per tile of height, so a three-tile wall shows three courses.
- Each course takes the end caps its own edges need: capped at the top of the mass and where the wall ends along that face, open where the wall carries on.

A wall autotile is a picture of a wall's face and has no top. The top of a raised wall takes a roof instead:

- **A4** pairs every wall with the roof kind directly above it on the sheet. Nothing needs setting.
- **A3**, or any sheet that keeps its roofs elsewhere: choose the **Roof** tool, click the wall, then click the roof that covers it. The roof must be an autotile (A1–A4). Click the wall again to clear the pairing.

Without a roof, a raised wall shows its own art on top. Neighbouring cells at the same height with the same roof join into one continuous roof.

## Standing pictures and declared objects

**Upright** tiles stand up as cut-outs that turn to face the camera. A column of Upright tiles is read the way the 2D map draws it: the bottom tile meets the ground and the tiles north of it are the picture's upper rows. The whole column stands as one picture as tall as the column.

Each painted placement stands on its own bottom row. A picture painted from separate pieces, such as a gateway whose posts start lower than the sign band they carry, can therefore stand at two different depths, and the pieces drift against each other as the camera moves.

To tell the builder which tiles are one picture, declare an object:

1. Choose the **Object** tool and drag a rectangle over the picture on the sheet. Shift-drag extends an object that is already declared.
2. To keep part of it on the ground (a pad, an apron, a shadow), choose **Role** and click those cells. A cell marked flat lies on the ground even when its tile's class says it stands.

Objects can be declared only on the picture-tile sheets: A5 and B–E. An autotile describes itself through its class instead.

## Forests and ranges

A **Foliage** cell stands one cut-out on the cell and leaves the ground under it flat. The cut-outs are scattered a little within their cells, the same way on every rebuild, so a wood does not stand in rows.

The cut-out shows the art the tileset draws for one lone cell of that terrain:

- For an autotile this is its lone-cell shape (shape 46): a single tree for a forest, a single peak for a range. Nothing needs setting.
- A B–E tile shows its own art unless it has a **stand-in**: another tile, or a block of tiles, whose art the cut-out uses. Stand-ins are set in `Tilesets.r3d.json` (`standIns`, see [Tilesets.r3d.json](#tilesetsr3djson)) or by the [class generator](#generating-classes-from-your-maps); the tileset editor has no tool for them.

## Gates, doors and signs

A **Panel** stands still and faces one way, so a gate you walk through does not turn to face you. It is a box 0.12 tiles deep with the art on both faces, and its thin edges take a three-pixel strip of the same art, so seen edge-on it reads as a gate seen from the side. A column of Panel tiles stacks from the ground into one panel.

A panel's facing is worked out from what is built up (higher than the panel's ground) around it:

| Built up around the panel | Faces |
| --- | --- |
| East and west only (a gap in an east–west wall) | south |
| North and south only (a gap in a north–south wall) | east |
| East but not west | west |
| West but not east | east |
| North but not south | south |
| South but not north | north |
| Nothing | south, the direction RPG Maker art is drawn from |

## Events on a 3D map

- An event whose graphic is a tile takes that tile's class. A shopfront placed as an event stands as a shopfront.
- An event that stands on a cell where art was stood up is drawn against that art, at the art's depth and height.
- `<3d ground>` (or `<no 3d object>`) in an event's note keeps it on the ground, never on the standing art at its cell. Use it for a character that stands still where a building was painted.

Events, actors, enemies, weapons, armors and items can also carry a 3D model (GLB, OBJ and other formats, each in its own folder under `3d/`). A model's pose and facing are stored in `MapNNN.r3d.json` or `Database.r3d.json`; its parts, pivots, rig and animations in the model's own `model.json`. Models block movement by their footprint and sweep it as they turn. Weapon and item models are held in the hand by Action Sequence steps in Battle Rooms. An armor or accessory whose model is a Prop Builder wearable is worn by a rigged humanoid on the map and in battle. Weapons are not drawn on map characters.

## Generating classes from your maps

A script reads how a project's maps are painted and writes a classification for every tileset they use:

```bash
node editor/build-scripts/derive-tileset-3d-classes.cjs "path/to/project" --dry-run
node editor/build-scripts/derive-tileset-3d-classes.cjs "path/to/project"
```

`--dry-run` prints the counts per tileset without writing. What it decides:

- **Autotiles by sheet.** A1 water is Flat. A3 and A4 walls are Scenery. An A2 ground or A4 roof tile is Flat, unless it is impassable or drawn above characters (☆): then it is Foliage, a forest or a range of peaks rather than a raised slab. An A5 tile is Flat, or Scenery when impassable or ☆.
- **B–E tiles by how they are painted.** A tile painted as part of a small set of tiles repeated over an area is terrain (Foliage), whatever its flags; a tile that reads as terrain in a quarter of its uses is terrain everywhere. The rest are props: a block of prop art stands Upright when any of its tiles is impassable or ☆, and lies flat otherwise.
- It also writes a declared object for each rectangular block of standing prop art, and stand-ins for terrain tiles.
- Only tiles painted on a map that uses the tileset are classified.

The script writes `data/Tilesets.r3d.json` from scratch, so roof pairings and hand-made changes are lost. Run it first, then refine the result in the tileset editor.

## Where the 3D data lives

The map grid and the database stay as RPG Maker stores them. The 3D data is kept in sidecar files beside them:

```text
data/Tilesets.r3d.json       tile classes, stand-ins, declared objects and roof pairings
data/MapNNN.r3d.json         room, camera, lights, props, event poses and other 3D map data
data/Database.r3d.json       actor, enemy, weapon, armor and item model bindings
3d/Structures/*.json         blueprints (buildings and plans), stamped onto maps
3d/<folder>/<file>.glb       a model (GLB, OBJ, FBX and others), with any pictures it uses beside it
3d/<folder>/model.json       a model's parts, animations and named effects
3d/<folder>/model.rig.bin    its rig data, when it has one
```

### Tilesets.r3d.json

```json
{
  "version": 1,
  "tilesets": { "3": { "4352": 3, "1544": 2, "1600": 5 } },
  "standIns": { "3": { "120": [200, 2, 2] } },
  "objects": { "3": [ { "tile": 64, "w": 3, "h": 4, "roles": "SSSSSSSSSFFF" } ] },
  "materials": { "3": { "4352": { "top": 2816 } } }
}
```

Every section is keyed by tileset ID.

| Key | What it holds |
| --- | --- |
| `tilesets` | Tile ID → class: `1` Flat, `2` Upright, `3` Scenery, `4` Foliage, `5` Panel. A tile with no entry is Auto. An autotile is stored once at its kind's first ID (shape 0). |
| `standIns` | B–E tile ID → the tile whose art its Foliage cut-out shows: a tile ID, or `[topLeftTile, width, height]` for a block of tiles. |
| `objects` | Declared objects: `tile` is the top-left tile on the sheet, `w` and `h` its size in tiles, and `roles` one letter per cell, row by row: `S` stands, `F` lies flat. |
| `materials` | Wall kind → `{ "top": roofTileId }`, the roof set with the **Roof** tool. |

A project without the file draws every tile flat. A file that cannot be read is ignored.

### Wall shapes

A wall autotile's shape (0–15) records which of its four sides have no neighbour of the same wall kind. The builder reads it to decide where a wall's faces and end caps go.

| Bit | Value | Side with no neighbour |
| --- | --- | --- |
| 0 | 1 | west |
| 1 | 2 | north |
| 2 | 4 | east |
| 3 | 8 | south |

## Compatibility with RPG Maker

- Stock RPG Maker ignores the sidecars and draws the map in 2D. The map data stays readable.
- Some RPG Reactor features add optional data to the stock files, such as the `<3d>` note and `System.json`'s `startDirection`. Saving the project again in RPG Maker can drop additions it does not keep.
- Three.js loads only when needed. A 2D game does not load it, although opening a model preview in the editor can.
- Camera modes are HD-2D, top-down, isometric, third person and first person, with overrides set per map and transitions driven by events.
- Model props become events with generated IDs at run time. They share character facing and model collision, and their height and footprint take part in movement and passability.
- A model's named effects can be animations, image or video surfaces, or lights, anchored to a part or a bone. Animations and video surfaces drawn in the world are depth-tested against the scene, not drawn over the finished frame.
- Rooms use floor, wall and ceiling images and an optional sky; their walls and ceiling face inward.
- PIXI still draws windows, pictures and plugin sprites. The Three.js view shares PIXI's WebGL context and restores its state before PIXI draws; a fallback copies the 3D canvas instead.
- A plugin that replaces the renderer needs its own compatibility work. A plugin stack that runs on one project is no guarantee that every renderer override works with a 3D map.

## Lighting

A 3D map is lit in three dimensions when any of these is true:

- it has lights placed with the **Lighting** tool;
- its ambient is darker than full daylight, or tinted;
- a placed model's light effect is on;
- its note has `<3d lights>`;
- an **AmbientLight** command has set its ambient.

`"lighting": { "enabled": false }` (or `true`) in the map's sidecar overrides all of these. A map at full white daylight with no lights draws unlit, as in 2D.

Lights come from:

- lights placed on the map with the **Lighting** tool, stored in `MapNNN.r3d.json`;
- light effects attached to models;
- the supported lighting plugins, MV Nova Lighting and RaveLighting;
- `Reactor3D.setLights(lights)`, for a plugin. It takes a list that lasts until the next call and is not saved. Each entry is `{ type, x, y, height, radius, colour, intensity, angle, yaw }`, with `x` and `y` in map cells and `radius` in tiles; only a position is required.

The shader takes the 32 lights nearest the camera's focus, and skips those that cannot reach a cell. Point, spot, beam and sun lights are supported. Tiles, pieces and terrain are lit by distance. Models are also lit by which way each face points, using their normal maps where they have them, and a face turned away keeps some light so it never goes black.

The older flat light pools are still available: set `"lighting": { "mode": "flat" }` in a map's sidecar, or `Reactor3D.LIGHT_MODE = "flat"` for every map.

### Shadows

A light can be set to cast shadows. Each casting light takes a row of six shadow faces in a shared atlas:

| Shadow quality | Static rows | Moving-caster rows | Size per face |
| --- | --- | --- | --- |
| Full | 8 | 1 | 512 px |
| Weak | 4 | 1 | 256 px |

A sun casts through two cascades that follow the focus instead of a row. Casting makes a light eligible for a row, not certain to get one: rows go first to the lights that reach the player. Rows are redrawn when the casters or lights in them move. A model's own light effect does not shadow the model that carries it.

## Placing models and lights

**Models.** Place models from the Build bar's **Models** group: **Select**, **Remove**, the **Library** (the model picker), then the models chosen this session and those already on the map. **Build › Select** on a placed model switches the bar to Models with that model picked up. The side panel holds the prop's cards: model selection, **Placement**, **Transform** and **Playback**. **Animations** and **Effects** are searchable lists with checkboxes; several effects can run together.

**Lights.** The **Lighting** tool's tray has twelve presets: Spot, Candle, Lamp, Neon, Alarm, Screen, Torch, Laser, Streetlamp, Compound Light, Fluorescent and Sun. Choose a preset, then click or drag on the map to place it; Escape cancels. A light's settings are grouped into **Light**, **Position**, **Rotation**, **Animation** and **Grouping** cards. The ambient slider sets the map's ambient brightness and tint; a new map starts at Day (full brightness, white).

A compound fixture, such as Streetlamp, is several ordinary Point, Spot and Beam lights linked by a shared `compoundId` and `compoundName`. The light list shows the fixture once. Its **Components** section adds and removes parts and chooses which part the light controls edit. Dragging the fixture moves every part together; duplicating or deleting it keeps the parts' relative placement. In the game each part is an ordinary light with its own type, animation and settings, so tag-based light commands still reach it.

Delete or Backspace removes the selected light or model, and Undo restores it.

## Moving around a 3D map

- **Click to move** picks the ground the pointer is over, including raised ground, and walks there. The route is checked for collisions step by step and searched again when something blocks it. Pressing a direction cancels the route.
- In first and third person with the mouse captured, the first click picks the ground under the pointer; later clicks aim through the centre of the screen.
- In isometric view, directions follow the camera's turn. At the default 45-degree view, Up moves north-east and Up + Right moves east. WASD follows the same mapping.

## Checking where art was built

Two console functions help when something stands in the wrong place:

- `Reactor3D.facadeAt(x, y)` returns the depth (`z`), footing (`height`) and lift at which a cell's art was stood up, or `null` if it stayed on the ground. Cells of one structure that report different depths are torn apart.
- `Reactor3D.probeEvent(id)` reports where an event is drawn and why: the tiles under it and their classes, its height, and the camera it is projected through. Leave out the ID for the player.

Check a fix by moving the camera along both axes: a gap that changes as the camera moves is a depth problem; a gap that stays the same is in the art.

## Limits

- Tile classes build boxes and flat quads only. Rolling ground comes from the terrain brushes, cliffs from rock pieces, and other shapes from models.
- Battlefields are not built from tilesets. A bound actor or enemy draws as a 3D battler, and 3D battlefields are Battle Rooms; see [Battle presentation](BATTLE-PRESENTATION.md).
- Each placement of Upright art stands on its own bottom row. A picture painted from several placements can stand at more than one depth unless it is declared as one object.
- A wall that meets a different wall kind shows a face at the join, as if it met open air.
- Stand-ins can only be set in the file or by the generator script.
- Weapons are not drawn on map characters.
