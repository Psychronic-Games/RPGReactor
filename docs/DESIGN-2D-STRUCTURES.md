# 2D structures

A 2D structure is a building, or any other piece of a map, that you build once and place on 2D maps as often as you like. It can mix tiles from any tilesets with pictures and videos, and it carries its own passability. Change the structure and every map it stands on follows. 2D structures are listed in **Database › Structures** beside the 3D ones.

## Building a structure

1. Open **Database › Structures** and choose a structure. Turn its **3D** checkbox off to make it a 2D structure (switching clears what was built in the other kind). Click **Build**. The structure opens on its own plot, a map the size of the structure that is never saved as a map.
2. Paint the plot with the map's own tile tools. The palette shows the tileset of the layer you are painting.
3. Add layers with **+ Tiles** (a layer painted from another tileset), **+ Picture** (an image from `img/pictures`) or **+ Video**.
4. Set passability with **Passability** (see [Passability](#passability)).
5. Save. The structure is baked into two pictures that its placements draw.

While a plot is open, the sidebar's map list shows the structure's parts instead: its layers, top first, then its videos and images. Tools a structure cannot keep (Build, Image Layers, events, terrain and playtest) are dimmed and say why when clicked.

## Layers

The layer you are painting shows as tiles; the other layers show as pictures under or over it.

- The panel beside the plot edits the chosen layer: its name, its tileset (chosen again from the tileset picker) or picture, its **X** and **Y** offset in pixels from the plot's corner, and its opacity.
- Drag a row in the list to reorder the layers, or use its **▲** and **▼**. Its **✕** removes it, and its eye hides it while you paint. A hidden layer is still part of the structure.
- A click on a video picks it up with handles to move, resize and warp it, and shows its settings in the panel. Changes are kept as you make them; a click elsewhere puts it down.
- **Move Everything** shifts the whole structure one tile in any direction: every tile layer, picture, passability mark and video. It asks first if part of the structure would leave the plot.

## Passability

**Passability** turns clicks on the plot into marks, shown over the plot as the Passage view shows them:

| Mark | Meaning |
| --- | --- |
| **X** | Blocked |
| **O** | Open |
| **\*** | Open, and the cell's art draws over characters, as a ☆ tile does. Use it where a character walks behind part of the structure. |
| **Sides** | A click near a cell's edge blocks that side; a second click opens it again. A step across a blocked side is refused in both directions. |
| none | The cell follows its tiles |

A cell without a mark follows its tiles, as RPG Maker reads them: the top tile that is not ☆ decides, using its own tileset's flags. A cell with nothing on it leaves the passability of the map underneath alone.

## Placing a structure on a map

- From the tile palette's **S** tab: click a structure's card, then click the map for each copy. Right-click a placed structure to remove it.
- From **Database › Structures**, **Use on the map**: a preview follows the pointer, and a click puts the structure's top-left corner on that tile.

With no card picked, the **S** tab selects structures already on the map:

- drag to move one;
- **Delete** removes it;
- right-click opens its menu (**Duplicate**, **Edit Structure**, **Remove**);
- double-click opens it on its plot.

A placement or a removal is one undo step.

## What a placed structure writes

The map keeps a list of its placements: `rrStructures2D: [{ id, file, at: [x, y] }]`. From that list and the structures as they are now, the editor writes what the game draws and walks on. It does this when a structure is placed, moved or removed, when the map opens, and when a structure is saved:

- each placement's two pictures as image layers with `fit: "place"` and `at: [x, y]`, one on `ground` (below characters) and one on `over` (above them), tagged `structure2d: <id>`;
- its passability in the map's `rrPassage`, offset to where it stands (a later placement over an earlier one wins);
- its media surfaces, moved the same way and tagged the same.

The map's own image layers and surfaces are left alone. A game build needs nothing more: the map file holds what it draws and how it is walked.

## How the pictures are baked

Saving draws the layers into two pictures in `img/parallaxes/structures/`:

- **above**: every cell marked **\***, with everything on it, and every tile its own tileset marks ☆;
- **below**: everything else.

Their names carry a hash of what they show, for example `Inn-3f9a2c-below.png`. A changed structure writes new files, and the maps it stands on take them the next time the editor applies it.

## Reference

### The structure record

A 2D structure is a record in **Database › Structures**, in its file under `3d/Structures` beside the 3D ones.

| Field | What it holds |
| --- | --- |
| `dimension` | `"2d"` |
| `name` | Its name |
| `size` | `[width, height]` in tiles |
| `layers` | Its layers, bottom first. A tile layer: `{ kind: "tiles", name, tilesetId, tiles }`, where `tiles` holds the plot's six map layers (`width × height × 6`, like a map's `data`). A picture layer: `{ kind: "picture", name, picture, at: [x, y], opacity }`, where `picture` is in `img/pictures` and `at` is in pixels from the plot's corner. |
| `passage` | `{ "x,y": mark }`, where a mark is `"X"`, `"O"`, `"*"` or `"d1"` to `"d14"`. A cell left out follows its tiles. |
| `surfaces` | Media surfaces on the plot, as a 2D map holds them |
| `baked` | Written at each save: `{ below, over, cells }`, the names of the two pictures and every cell's worked-out passability |

A `dN` mark blocks the sides named by RPG Maker's direction bits: 1 down, 2 left, 4 right, 8 up. `"d3"` blocks down and left.

### Map data the game reads

- **Image layers with `fit: "place"`** draw the picture at its own size, with its top-left corner on tile `at`, moving with the map.
- **`$dataMap.rrPassage`** (`{ "x,y": value }`) is read before the tiles. `1` is open in every direction, `2` is blocked in every direction, and `16` + direction bits (17 to 30) blocks those sides only. Boats, ships and airship landing still follow the tiles.

The editor's Passage view shows the same values.

## Limits

- A plot is at most 64 × 64 tiles. It is drawn at 48 pixels a tile, so each picture is at most 3,072 pixels a side.
- Placed structures show on maps seen in 2D. A map shown in 3D does not draw image layers that lie on the map.
