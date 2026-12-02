# RPG Reactor 0.99.8.1

## Highlights

The map editor grows up: copy, cut and paste areas between maps, mirror and turn tiles as you paint, scatter tiles at random, jump to any tile, and take a map to Tiled and back. Enemies can carry their own items and use them in battle, and music palettes hand over between tracks on time.

## Pictures

![Copy, cut and paste on the map](../media/releases/0.99.8.1/01-copy-cut-paste.jpg)

Right-drag over an area to pick it up, then Ctrl+X to cut it: it follows the pointer, ready to place here or on another map.

![Mirror and turn tiles](../media/releases/0.99.8.1/02-turned-tiles.jpg)

X, Y and Z mirror and turn what you are painting: one drawing of the ship, laid four ways.

![Random mode](../media/releases/0.99.8.1/03-random-mode.jpg)

Pick a few tiles, turn on the dice and paint: each cell gets one of them at random, shown before you click.

![Go to Tile](../media/releases/0.99.8.1/04-go-to-tile.jpg)

Ctrl+G jumps to any tile by its X and Y.

![Export to Tiled](../media/releases/0.99.8.1/05-tiled-exchange.jpg)

Right-click a map to export it to Tiled and bring it back again (experimental).

![Enemies carry items](../media/releases/0.99.8.1/06-enemy-items.jpg)

An enemy can carry its own grenades and stim packs and use them from its action patterns, without touching the party's.

![Music palettes](../media/releases/0.99.8.1/07-music-palettes.jpg)

Each track in a palette sets how long it overlaps the next and how often it is drawn; layers start together and stay in time.

## New

- **Copy, cut and paste on the map:** right-drag over an area to pick it up, then **Ctrl+C** to copy it or **Ctrl+X** to cut it. **Ctrl+V** brings it back under the pointer, on this map or another, to place with a click.
- **Mirror and turn tiles:** **X** and **Y** mirror what you are painting and **Z** turns it, in the editor and in the game. One drawing of a wall corner or an arrow now covers every direction.
- **Map editor keys:** **B**, **R**, **C**, **F** pick the pencil, rectangle, circle and fill; **E** and **S** the eraser and shadow pen; **Ctrl** with **+**, **−**, **0** and **/** zooms; the arrow keys scroll; hold **Space** and drag to pan.
- **More map tools:** Go to Tile (**Ctrl+G**), a random mode that scatters the picked tiles (**D**), major grid lines every game screen, and a choice of how many undo steps to keep (Options).
- **Tiled:** right-click a map to export it to Tiled and import it back (experimental).
- **Enemies can carry items** and use them from their action patterns, taken from their own stock, never the party's. Turn on **Enemy Items** in **Database › Reactor Features**.
- **Music palettes:** each track can set how long it overlaps the next and how often it is drawn, a layer can repeat a track, and layers start together and stay in time.

## Fixes

- **Fade Out BGM** fades from the music's current volume instead of dropping most of the way at once.
- **Character Builder:** the new human head joins the neck without a visible seam, and the lips stay closed at rest on every people's face. A strong shout or snarl no longer folds the chin into the throat. Ears stay under hoods and other head garments.
- **Sample project:** Rhea shows her face on every line in North Haven.
- **Event commands:** Set Event Location lists the map's own events by name, and it and Change Items, Weapons and Armors list every variable by name. Name Input's limit stays within 1 to 16.
- **Project Tools** work when the Forge is in its own window.
