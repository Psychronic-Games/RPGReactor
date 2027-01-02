# Authoring a world

This guide covers building 3D maps in RPG Reactor: ground, water, plants, buildings, light, the land past a map's border, joined maps, and vehicles. Each part is described as you make it in the editor; the file formats follow in [Data reference](#data-reference).

Every part is a plain JSON file, so scripts and tools can write it as well as the editor. Hand edits are never overwritten by generated output.

## Making a 3D map

1. Open **Map Properties** and turn on **3D**. This adds `<3d>` to the map's note.
2. Click **Build** in the toolbar. The **Build** bar opens over the 3D view.
3. Shape the land with **Terrain**: raise and lower ground, paint grounds and roads, pour water, lay rivers.
4. Lay walls, floors, doors and shapes from the Build bar's slots, or stamp a building from **Blueprint**.
5. Paint plants with **Foliage** and place models with **Models**.
6. Set the light and time of day with the **Lighting** tool.
7. Save, then check the map with `validate-map.cjs` (see [Command-line tools](#command-line-tools)).

## Units and files

A tile is one world unit. The bundled characters stand three tiles tall, so a tile is about 0.6 m. A storey is 5 tiles. Doorways are 3 cells wide (1.8 m) by default; a front door is usually 4 to 6. Heights are in tiles. Pieces sit on whole cells; models take fractional tile positions.

`data/MapNNN.json` stays ordinary RPG Maker data. Everything 3D goes in a sidecar beside it, `data/MapNNN.r3d.json`, so a project with no 3D maps has no sidecars. Buildings shared across maps live in `3d/Structures/`. [Where things live](#where-things-live) lists every file.

The editor writes these files compactly (one grid row or piece per line, one database record per line). Any valid JSON layout reads the same, and the editor rewrites it compactly on its next save.

The rules for ground, pieces and water (where the ground is, what blocks a step, how deep water stands) are in `runtime/reactor_3d_world.js`, which runs without three.js. The command-line tools use the same code as the game.

## Shaping the ground

A map's ground has two layers that add together: **terrain**, a height at every tile corner blended smoothly between, for hills and hollows; and **elevation**, a whole number per tile built as terraces with cliff faces.

Shape terrain with the **Terrain** brushes in the Build bar:

- **Lower** digs no bank steeper than 0.7 tile per tile, so you can walk into anything it digs. A deeper hollow needs a wider brush. Untick **Keep banks walkable** for a moat, pit or canyon with sheer sides.
- **Flatten** levels under the brush, along a **Line** (a level bed as wide as the brush) or over a **Rectangle** (a pad for a building). It levels to the height where the drag began, a height you type, or one taken from the ground with **Pick**.
- **Radius** goes up to 32 and **Strength** up to 2.
- **Dunes** raises wind-shaped ridges (**Wind direction**, **Ridge spacing**, **Height**).
- **Rock** lays rock pieces (see [Laying pieces](#laying-pieces)).
- **Tunnel** makes caves: see below.

Keep slopes under 0.75 tile per tile wherever characters must walk.

**Steep ground.** On a shaped map the floor material is laid from the sides where the ground leans, so slopes do not streak, and past a set angle it turns to rock. Set this in **Build bar › Terrain › Ground › Whole map › Steep Ground**: the material (or **None**, which turns off the other two), **Tint** and **Starts At** (the angle). Match the tint to your rock pieces so terrain cliffs and rocks blend.

**Room and sky.** The room around the map (its height and its floor, wall and ceiling pictures from `img/parallaxes`) and the drifting sky over it are set in **Build bar › Terrain › Room and Sky**. Under **Movement** the sky either **Turns around the map** or **Streams past**: for a ship or a train under way it runs from ahead to behind, out of the windows on both sides. **Heading** is where the map travels (0° the top of the map, 90° the right side), **Climb angle** tips it up or down (90° straight up, as in an elevator; -90° a fall) and **Speed** how fast.

**Lamps.** The Light tool places light alone. For a lamp that is seen, press **Build a light fitting** there (or open **Prop Builder › Tools & Gear › Light Fittings**), choose one, and **Export Model To Project**. Then place it from **Build bar › Objects › Library**: ceiling lamps hang themselves under the ceiling over the spot pointed at, wall lamps sit flat on the wall. **Hang from the ceiling** and **Hang on walls** do the same for any other model.

**Tunnels.** On an empty map, **Build bar › Terrain › Tunnel › Fill the map with rock**, then dig: **Free dig** (drag the way it goes), **Straight**, **Curve** (click points, **Enter** digs) or **Room** (one click). **Slope** under 0 goes down, and **[** or **]** tilts it while you drag; **Twists** makes a straight or curved tunnel wander. A tunnel that starts in another, or crosses it at about the same height, joins it. One that crosses well above or below passes over or under, with a bridge of rock between: leave about half a tile of rock between the lower roof and the upper floor. **Adjust** picks a tunnel to bend by dragging, to raise or lower, or to change or fill in from the panel. The floor is the map's ground: paint it or shape it like any other. From above, the view is open and dark cells are solid rock.

### Ground types

The room's floor is the map's own ground. Ground types paint others over it (sand, dirt, snow, alien grounds), up to 64 per map. Types that share a material share its picture on the GPU, so extra tints and scales cost almost nothing.

Open **Build bar › Terrain › Ground**:

- **Paint** or **Erase**. **+ Add** makes a ground from any material or a preset.
- **Edit this ground** changes its material, **Tint**, **Scale** and **Nothing grows here** everywhere it lies.
- **Radius**, **Strength** (how fast a stroke builds up), **Soft edge** and **Coverage** (how full the ground gets; 9 is solid) set the brush. The **Draw** card paints under the brush, along a **Line**, or over a filled or outlined **Rectangle**.
- **Level the ground under it** (off by default) flattens a filled rectangle at its own height, or smooths a line or stroke as a road does, in the same undo step.
- **Whole map** has **Fill the whole map** and **Fill where…** (by height, slope, nearness to water and a patchy edge; slope is rise per tile, 0 flat and 1 a 45° bank).

Later types lie over earlier ones. Borders wander, and half-strength paint reads as patches. On slopes a ground turns to steep-ground rock. A rock capped with `"ground"` wears the type painted under it.

**Biome** sets a map's ground, cliff tint, plant colors and water together; its switches can leave existing plants, water or cliffs alone. **Save this map's look as a biome…** stores the current look in `data/Biomes.json`, listed under **Your biomes**, each with a button to remove it.

### Roads and paths

In **Build bar › Terrain › Path**:

1. Choose **Brush** (drag along the way), **Line** (drag end to end) or **Curve** (click points; the road bends through them). Finish a curve by clicking the last point again, pressing **Enter** or clicking **Lay road**. **Backspace** (**Take off last point**) steps back; **Esc** (**Cancel**) drops it.
2. Choose its **Surface**: any material with a tint and scale, a quick pick (Dirt road, Cobblestone, Gravel path, Sand path, Paving), or one of the map's grounds.
3. Set its **Width** in tiles and a soft or crisp edge.

A road follows the ground over hills. Each new look becomes a bare ground type the first time you use it, and roads already laid keep their look. **Level the ground under the road** (on by default) smooths the ground along the road and flattens it across, easing back into the hills at the edges; **Ctrl+Z** undoes road and levelling together. The **Eraser** removes a road, and **Ground** changes its look.

For a road of floor pieces, use **Build › Floor** with a **Size** up to 9×9, or one slab of any size from **Shape › Box**.

## Water

### Ponds and lakes

Lower the terrain, then pour water into the hollow with **Build bar › Terrain › Pour**. The slope at the rim is a beach.

- Water up to the swim depth (2.2 tiles by default) is waded on its bottom.
- Deeper water is swum. Swimmers enter from the bank or by falling in, and climb out onto a bank no more than a step above the surface.
- With swimming off, water deeper than 0.45 tile cannot be entered.

The runtime animates waves, tints the water by depth and fades it at the shore. **Pour** and **River** show and set the liquid they lay: kind, color and image (any material). **Look** sets the same, or with a sheet selected changes that sheet. Reflection, gloss and tint settings make water mirror the world; mercury is `reflect: 1, gloss: 0.92, tint: "#d8dde3"`.

A pond selected in **Look** has a **Level**. Lower it for a shallow pond (it refills from its deepest cell), or click **Fill to the rim** for the highest level it holds before it spills.

### Rivers and waterfalls

1. Choose the **River** slot and click along the course, upstream first.
2. Double-click or press **Enter** to lay it. **Esc** drops the course; **Backspace** (**Take off last point**) steps back.
3. Set **Width**, **Depth** (below the surface) and **Flow** (0 still to 4).

The river starts a little under the ground at its first point, or at the level of a lake it starts in. It follows the ground downhill, never up, falls where the ground drops, and ends at the level of a lake it runs into. One undo removes the river and its channel. The channel only lowers the ground, so rocks and pieces in its way stay: lay the river first, or clear its course.

In the game the water runs downstream, faster and whiter where it drops, clear over shallows and dark where deep. A stretch dropping more than a tile per tile is a waterfall, with a falling curtain, foam, spray and mist; it can be gone down but never swum up. A river carries a swimmer downstream while they are not stepping, and a wader too where it runs fast. Where a river meets a lake, the lake draws the water.

## Foliage

The Build bar's **Foliage** group paints plants and sets the wind. Each stroke is one undo step.

- Paint a kind with a brush (size, strength, density); **Erase** thins it.
- Click to stand a bush, or drag to scatter bushes.
- The **Color** card (Color, Tips, Glow, petals or mixed shards, palette colors) and **Shape** card (Height, Thickness, Lean, Variety; a bush's Size and Tall or squat) set what you paint next. Plants painted with a new look form a layer of their own, so existing plants keep theirs.
- **Recolor** brushes the look in hand onto growing plants. **Pick** takes the look of plants you click. **Whole map › Recolor everything** recolors every plant from a palette.

The kinds are grass, flowers, ferns and reeds, plus three alien kinds: **bulbs** (a lit globe on a stalk), **tendrils** (curling fronds) and **crystals** (shards no wind moves; the only kind that grows on bare ground). Any kind can glow, showing its own color whatever the light.

Plants follow the terrain. Nothing grows where a piece or rock stands, under water (reeds stand in water up to about 0.9 tile deep), or on steep ground. Bushes 1.4 tiles wide or more block the cells they cover. Walkers bend the grass. Density thins with distance, more on weak graphics, and plants are left out of reflections.

## Building with pieces

Pieces are the 3D tileset: walls, floors, stairs, doors, windows, fences, ladders, rocks and free shapes. They are laid in the Build bar; the flat map shows them as a plan.

### Laying pieces

Each slot shows its key (**1** to **0**; **X** for the Eraser). A click lays one piece. The **Draw** card says what a drag does:

- **Brush** lays a piece on every cell it passes.
- **Line** lays a straight run.
- **Rectangle** (or any **Ctrl**-drag) lays a rectangle: **Auto** fills it with floors, blocks and roofs and lines its edge with everything else, so walls make a room; **Filled** and **Outline** choose directly.

A line of wall, glass or block off the grid's axes is one **Straight** wall (a turned box a tile thick) or **Stepped**, a staircase of cells. A ladder or stair in hand is laid whole at the height its **Size** card says, on every cell of a line or rectangle.

**Height off the ground (Z)** (**−**/**+**, or **Q**/**E**) sets how many tiles above the ground the next piece goes. The bottom bar calls it **Placement height**; it is an offset, not a storey number. With a selection it raises and lowers the selection. A placed piece's **Position** card shows its tile (X, Y) and height (Z) to type or step. Typed numbers apply at your next click on the map.

The **Size** card sets the height of a wall, glass, pillar, doorway, window or fence, in hand, placed or across a selection, in tiles: one floor of a building is 5 and a character stands 3. A floor's Size goes to 9×9.

**Openings.** Point a **Window**, **Doorway**, **Glass** or **Door** at a wall and it replaces that piece of wall, keeping its material, building and height. A window goes where you aim (on a wall taller than a storey, the wall below stays); a doorway goes in from the wall's foot; a door brings a doorway as wide as itself. Openings face out of the building whichever side you lay them from, and a drag along a wall puts one in each piece. In a slanting wall the wall is cut either side and the sill, header and pane turn with it; a doorway there must be at least two tiles wide, and door leaves hang only in walls along the grid. Point a **Wall** at an opening to wall it up.

**Fences** join their neighbors: rails run to each neighboring fence, to a wall, pane or pillar a run ends against, and to a diagonal fence when neither cell between is fence. A run turns its own corners, and a fence laid by a drag turns to the way it runs.

**Rocks.** Cliffs are rocks side by side and stacked. A drag lays a row and a **Ctrl**-drag fills an area; each rock varies a little unless **Vary each rock** is off. All rocks on a map melt into one craggy mass with nearly flat tops.

**Shapes** (box, cylinder, dome, arch and others) turn with **Direction** and step **Bigger** or **Smaller** (**]** and **[**). `arch` and `tunnel` also take a **Style** (`round` default semicircle, `angular` chamfered futuristic bulkhead, `pointed` Gothic arch, or `flat` rectangular portal). For round or elliptical rooms with curved walls, lay thin `cylinder` slabs for floors and ceilings instead of square `floor` tiles so corners never poke past curved hulls. A placed shape's **Handles** card shows all its handles, or only arrows, rings or size cubes.

### Selecting, moving and erasing

- **Select** picks pieces up to move, nudge, turn or delete. A selection has **Duplicate** (**Ctrl+D**), **Turn** and **Remove**. **Escape** with nothing selected leaves Build.
- **R** turns the piece in hand. A right-click removes a piece; a right-drag turns the view, and **Shift**-drag or the middle button moves it.
- The **Eraser** has its own Draw card and an **Only** choice (Walls and openings, Floors and stairs, Roofs, Shapes, Rocks): take the roof off a house, or the walls and keep the floor.
- **Tint**, under the material, colors one piece, a part or a selection.
- Changing the height of a selected building lifts each storey's floors, the storeys above and the roof.

The bar warns when a stair's foot is laid against a wall. For curved or spiral staircases (from sweeping 45°–180° curved grand stairs up to 720° multi-turn tower spirals), pick **Spiral Stairs** in the Shape picker (or click **Curved / Spiral Stairs…** in the Stair panel) to set `style` (`pole`, `solid`, `open`), `sweep` (`15..720°`), `steps` (`3..48`), `thick` (tread width), and `turn` (`ccw` / `cw`).

The map bar's **Floors** list shows the 3D view up to a floor (5 tiles each), as the game cuts away the roof over the player. It lists as many floors as the tallest piece reaches. While you build, the cut follows your level.

### Materials

A material is a tileable image in `img/materials`, picked from the Build bar's swatches. **Your own picture…**, the last tile of any material picker, copies an image from your computer into `img/materials`, with its `_normal` and `_rough` companions if they are beside it.

A material can have a normal map, a roughness map and settings ([Material files](#material-files)). Pieces, rocks and terrain cliffs then take relief from the map's sun and a sheen where the roughness map is dark.

Materials named `Glass…` draw see-through. Materials named `…Glow` draw lit from within; without an image they shine a color from their name (`LampGlow` warm, `ForgeGlow` orange, `ScreenGlow` cyan).

### Doors and window frames

The **Door** slot hangs a door in the doorway you click; a run of doorways gets one door across it. Set **Width** (the opening it cuts) before placing it. The **Door** and **Window** cards set every field in [Door and window fields](#door-and-window-fields), including a door's **Casing** material and a window's **Frame** (`cottage`, `two`, `arched`, `plain`, `beveled`, `round`, `oval`, `triangle`, or `pointed`, with optional built-in tinted **Glass pane**). For freeform, scalable, or curved windows at any angle or tilt (such as curved spaceship hull viewports, beveled hallway clerestories, round portholes, oval windows, or triangular gables), place the **Viewport** shape (`style`: `beveled`, `curved`, `round`, `oval`, `triangle`, `arched`, `pointed`, or `rect`, with `sweep`, `thick`, `mullions`, and optional tinted `glass`).

How doors behave:

- An **auto** door opens for whoever walks up (player, followers, events) and shuts behind them. It notices a walker early enough, by their pace, to be clear before they arrive.
- An **action** door opens and shuts with the OK button, and shuts itself a while after everyone has gone.
- A **locked** door stays shut until its switch is on or the party holds its item (which unlocks it for good), then acts as auto. With no lock set, only a script unlocks it. OK at it, or walking into it, rattles it; OK also shows its message.
- A leaf never sweeps through anyone: it stops short, opens the other way when that side is clearer, and waits to close while anyone stands in the doorway.
- A shut door blocks like a wall; an open one is a threshold. In the editor no door is ever shut against a walker.
- Sounds fade with distance and pan with the camera.

A script reaches a door on the player's map by piece id or tag:

```js
Reactor3D.Doors.open("inn.front");   // also close, lock, unlock, isOpen, isLocked
```

Locks are kept in the save; open and shut are not. A map entered by transfer or a loaded save has its doors shut, except one the leader stands in. Back from the menu or a battle on the same map, doors are as they were left. The runtime sends `doorOpened` and `doorClosed` ([Runtime events](RUNTIME-EVENTS.md#dooropened)).

A window can wear a frame with small panes, a sash bar or an arched head, plus shutters and a flower box. Framed windows side by side at one level and facing form one window, with one sill and one pair of shutters.

### How characters move on 3D maps

- A character stands on top of the lowest stack it can reach, so a floor over a room is a ceiling from below and a floor from the stairs.
- It walks up a rise of up to 0.75 tile. Anything higher blocks, which makes a wall a wall and a stair a stair. A stair climbs one tile per cell, so a storey takes five stair cells. Two ramps in a row are a slope.
- A doorway is walked through at its own level. A shape blocks the cells its solid part covers; a tube, ring, arch or tunnel blocks only its walls. A raised rock is walked under.
- It jumps onto anything up to its jump height plus 0.75 (2 tiles by default).
- It mantles a ledge up to its jump height plus its reach (4.25 tiles by default): press Jump while walking into it.
- It climbs or steps down a low ledge of the ground (a bank, terrace or pond rim) up to **Height climbed by walking** (1.5 tiles by default) by walking into it for a moment.
- A top it climbs onto must be level, with three tiles of room above and nothing over the climber. Railings, ridges and pillars are not places to stand.
- Gable roofs (45°) and slanted roofs can be walked; steeper ones cannot. Mantle onto an eave by pressing Jump a step or two before it. A one-storey eave is reachable from level ground; a two-storey one needs a `ladder` (one piece per level, turned to the wall) or something to climb from.
- Party members walk off an edge when the fall is no deeper than the safe fall (6 tiles by default). Deeper drops, and ground cliffs taller than the height climbed by walking, take a Jump.
- An event with `<climb>` in its note hops or mantles ledges on its route.
- In third person the player zooms with the mouse wheel, or + and -. The distance set for the map is the middle of the range; a distance set by the 3D Camera command is zoomed too. **Database › Controls › Players can zoom the third person view** turns it off.
- A transfer onto a low platform lands on top of it: the lowest floor with three tiles of room is taken.
- In third person the camera rides over the roof the player is on, never inside it. Events more than three tiles below the player are not shown through the floor under them. In first person nobody is shown through a wall.

The map bar's **Passage** tick marks every side of every reachable place in the 3D view and labels the tile under the pointer (**Walk**, **Hop**, **Mantle**, **Climb ladder**, **Drop** or **Blocked**, with the height and the reason for a block). Scripts can ask the same with `ReactorPhysics.edge(mapData, x, y, d, height)`, which returns `walk`, `ladder`, `hop`, `mantle`, `climb` (a battler up a wall), `drop`, or `blocked` with a reason.

Settings are in **Database › System 2 › Physics (3D maps)**: **Climb onto ledges within reach**, **Reach above a jump**, **Climb low ledges by walking into them** and **Height climbed by walking**. **Map Properties › Physics** overrides them for one map.

In a Tactical battle a mantle costs 2 move and a ladder 1 plus 1 per 2.5 tiles climbed. With **Battlers climb walls without a ladder** on, a battler climbs walls up to **Highest wall climbed** (6 by default) at **Climb cost** per tile (0.75 by default), never less than 2.

## Structures

A structure is a building saved in `3d/Structures/` and stamped onto any map. It is either **built** (the pieces themselves) or a **plan** (rooms, doors and stairs, from which the pieces are worked out; see [Structure plans](#structure-plans)).

### Building a structure

**Database › Structures** lists structures as cards. A structure's page has a floor plan beside a 3D view:

- Pick a floor and paint rooms, floors, walls, doors, windows and stairs. **Select** picks pieces up; a right-drag erases; **Ctrl+Z** undoes. **Floors** adds storeys.
- **Roof** is **Gable**, **Flat** or **Slanted** (one slope, with the side it rises to). Style and **Roof pitch** apply at once; **Rebuild roof** lays the roof again over the top floor.
- Click the **Walls**, **Floors** or roof tile to choose a material. The building previews each one under the pointer and keeps it on a click (only the selection, if pieces are selected).
- **Seen from above** shows the roof and anything above the top floor.
- **Build** opens the plot in the map's 3D view with the full Build bar, for anything the plan cannot paint. **Save** writes the file.

Opening **Build** on a plan, or selecting or painting its generated parts in the floor plan, turns it into editable pieces (rooms, paving and nested buildings included). **Undo** restores the plan. Saving keeps the pieces along with lights, screens, models, water, event markers and animation effects.

### Stamping a structure

- The Build bar's **Blueprint** slot stamps a structure where you click. Each shows as a picture with its size, a **Direction** and a **Size** (×1 to ×4). **Database › Structures › Use on the map** does the same.
- **Move a building** (**M**) picks one up: **Turn** (**R**), **Remove** (**Delete**), **Nudge** (arrows; **Shift** for 5) and **Size**.
- A box dragged round a building in Select selects all of it.
- **Rebuild from plan** lays a stamped building again from its file.

A stamp levels the ground under the plot and moves placed models off it (the bar says how many). Turning or scaling a stamped building rebuilds it from its plan. **Editing a stamped building by hand detaches it from its plan:** your edit stays and it still moves and turns as one, but it can no longer be scaled.

### Saving what is on a map as a structure

1. In **Build › Select**, click a piece and choose **Select whole building**, or double-click it. A stamped building selects its whole group; a hand-built one every loose piece touching it, rocks aside (clicking a rock selects the rocks touching it). Or drag a box on the ground.
2. Choose **Save as structure…** and name it. Tick **Bring the events inside as its people** to include the events in the box.
3. It is written to `3d/Structures/<Name>.json` with a `.png` picture, and appears at once in **Database › Structures** and the Blueprint slot. A name already taken asks before replacing.

It holds the selected pieces and what stands in the box they cover: lights and screens (not the sun or a light carried by a character), placed models, water wholly inside the box, the events if chosen, and your note. Foliage is not saved. A stamp of it levels the ground, sets the water at its height above that, and ties models and water to the building so they move, turn and go with it.

**Make the selection one building of it** turns the original into a stamp of the new structure (one undo step), so **Rebuild from plan** follows later edits of the file.

## Beyond the border

**Build bar › Terrain › Beyond the Border** sets what is seen past a 3D map's border. Nobody walks there. The styles are **Continue** (the border's heights carried out into hills), **Ocean** (a shore and water to the horizon), **Mountains**, **Plateau** (the edge drops to a far floor), **Void** (a floating island with a rock underside) and **Nothing**.

Set **Distance** (or **Automatic**) and **Hills**. **Advanced** gives each side its own style and sets the **Seed** and the numbers the chosen styles use. A style picked after Nothing keeps the map's earlier settings. The land wears the room floor and the ground painted at the border. On weak graphics the panel says how far that computer shows. A map with no floor shows nothing past its border. The **Surroundings** tick in the map view hides it.

### Neighboring maps

A neighbor is a map past one side of this one, entered without a break. Set it in **Beyond the Border › Neighboring Maps**, one map per side, on a 3D or 2D map. **Shift (tiles)** is the tile of this map the neighbor's first tile lies against; the 3D view shows the neighbor past the border and moves it as Shift changes. A glowing band along this map's edge, with a label naming the neighbor, marks where this map ends and the neighbor begins. An event just inside that band belongs to this map, and its triggers run only while the player is on this map. Saving writes the way back into each neighbor whose facing side names no map; to make a one-way border, clear or change the way back on the other map.

In the game:

- The maps past the borders load in the background and are built in place of each side's style: ground, pieces, rocks, water, plants and models. So are the maps past those, so two maps out stand in every direction (three toward a side the party is within 48 tiles of; eight at most). Nothing on the horizon pops in.
- Crossing a border continues in the other map with no fade. The party, a ridden vehicle, its speed and the camera carry over.
- Where two neighbors' outer lands meet, each eases over 40 tiles into shared hills. A neighbor shorter than the side leaves this map's own land along the rest.
- Only the map being played runs events. A neighbor's events shown as models within 48 tiles of the border stand still until it is crossed; its other events and its lights wait until it is entered, so maps of one world should share a sun and ambient light.
- A border reached before its neighbor is ready (a teleport, or a map still loading) is crossed with a fade onto the nearest standable tile.
- With the mouse, click the border tile the player stands on, facing out.
- `Reactor3D.Neighbors.enabled = false` crosses every border with a fade and shows each side's own style.

On 2D maps the neighbor is entered with the usual fade. The game's view goes half a screen past the side and draws the neighbor's ground (not its events); the editor's 2D view does the same, dimmed and read-only.

For borders that read as one world, give both maps the same height along the shared border (each border corner of the terrain grid belongs to both), carry roads and painted ground across, and keep trees, rocks and buildings a few tiles back. The Demo's Open Road (maps 8 to 12) is five maps built this way, joined to North Haven's east side: ride out by the east lane, or enter from the Reactor Room.

### Maps above and below

**Beyond the Border › Above and Below** puts a map under this one, over it, or both. **Map above** and **Map below** each have their own block. Choose the map, then set:

- **Space between (tiles)**: 0 by default. At 0 the lower map's top (its room height) sits one tile of floor under the upper map's ground at the first opening, wherever that ground is; on a hilltop the room lies inside the hill. A larger number moves the maps apart.
- **Comes out on the other map at** (**Across**, **Down**): the tile of the other map the first opening leads to, which places the two maps. Type where the party should land. With no opening yet, **Across** and **Down** say which tile of this map the other map's top-left tile lies under.

**Openings** are rectangles of this map's tiles (**Across**, **Down**, **Width**, **Height**) with no ground between the maps: a hatch or a stairwell. Each side takes up to 8; **Add opening** makes one at the cursor. The height of an opening is not set: it comes out in the ground of the map above, wherever that ground stands, and in the ceiling of the map below, at its room height. For an opening at a height you choose, use a [custom opening](#custom-openings). Inside one, the upper ground and lower ceiling are not drawn, and what is stood on is the map below. With nothing there the player falls; with a stair or ladder built below, as tall as the grounds are apart, the player steps onto it and walks down. An opening not over the other map leads nowhere.

Once the other map is built through an opening, the player passes into it with no fade, the map left behind stays in view, and the party follows. A player who reaches the crossing before the other map is built waits there, held still, for up to a second; a map still not built then, or a level with no opening, is entered with a fade. Two maps can lead into each other (the Reactor Room under the High Lake and the High Lake under the Reactor Room) for a fall without end: the map just left serves as the map ahead.

**Lining of the openings** is what the shaft walls wear: the lower room's walls (default), its ceiling, or **None** (open). A larger Space between makes a longer shaft.

**A ladder through an opening** is built in the map below, tall enough to reach the upper ground: the room's height plus 1 with Space between at 0 (the Demo's Reactor Room is 25 tall and its ladder 27). It is one ladder in both maps. A player who walks or jumps onto its tile from above takes hold and climbs down; a tile of the opening with no ladder is a fall.

In the editor each opening is outlined in both views (blue down, yellow up). The 3D view draws the shaft, cuts the ground, and shows the other map as last saved: all of the map below, and of the map above what lies within 3 tiles of an opening. The 2D view names the map an opening leads to. The **Surroundings** tick hides the other map.

Without an opening, height decides. **Down:** a pit deeper than half the distance between the grounds drops the player into the lower map on the matching tile. **Up:** a ladder or stair reaching half that distance brings them up into the upper map on the matching tile. In a room with a ceiling, only the ceiling's height counts up, so nothing inside the room crosses up except through an opening. From inside such a room, the map above is not drawn past the room's walls below its ceiling.

Fall damage counts the whole drop, so a fall into a tall room can knock the party out. Give the drop a stair, ladder or water, or turn fall damage off for the map. A falling body stops gaining speed at 55 metres a second (about 1.5 tiles a frame).

Saving keeps both maps in step: a map set as Below gets this one as its Above, with the same openings.

### Custom openings

A custom opening is a doorway in a wall, a floor or a ceiling that leads to a place on the same map or on another map, at any height: a vent halfway up a wall, a hatch into another building, a hole in the floor that drops you out of the sky. Make one in **Beyond the Border › Custom Openings**:

1. Put the cursor on a tile and click **Add custom opening**.
2. In the new card, pick its **Side**: **North wall**, **East wall**, **South wall**, **West wall**, **Floor** or **Ceiling** of that tile.
3. Under **Leads to**, pick the **Map** (**This map** or another), the tile (**Across**, **Down**) and the **Side** it comes out of there. Or click **Pick on the map…** and click the tile in the map picker, which also lists the maps: no need to open the other map to find the spot. **Pick on this map…** does the same for this end. A tile picked on the edge of a map takes the wall on that edge.
4. Save the map.

The 3D map view shows the other side through the opening, as the game does: the other map as last saved.

Each card also has:

- **Bottom at (tiles)** (**Height** for a floor or ceiling): **Automatic** is the ground of the tile (a wide wall opening's, the lowest along it); a ceiling's is the room's height. Type a number to raise a wall opening off the floor.
- **Width (tiles)** and **Tall (tiles)** (**Length** for a floor or ceiling). A wall opening is 3.5 tiles tall by default, room for a character.
- **Shape**: **Round**, **Square** or **Triangle**.
- **Glow**: the colour of the opening's surface and sparks.
- **Show the portal**: on by default, the glowing swirl and sparks. Off, the opening is plain: it shows the other side through it and nothing else.
- **Animation on arrival**: a Database animation played on whoever comes out.
- **Sound going through**: a sound effect played as you go through. **None** plays nothing, even when the leader carries the opening gun (the gun's own sounds are for the openings it makes).
- **Both ways**: on by default. Saving writes the other end into the other map, leading back here. An opening to another place on the same map leads back without a second card.

What happens going through:

- **Into a wall**: walk into it; you walk out of the other end, facing away from its wall. Come out of a raised wall opening and you drop to the floor.
- **Into a floor**: step onto it and fall in. Out of a ceiling, you fall at the speed you went in; out of a floor, you are thrown up as fast as you fell (a walk in throws you about a jump high). A floor opening under a ceiling opening makes a fall without end.
- **Into a ceiling**: jump into it.

The whole party goes along. Another map an opening leads to is built ahead while you are on this one, so you go into it with no fade; the map you left stays built for the way back. Arriving before it is built, you wait at the opening for it (a few seconds at most). The 3D editor view draws each opening where it is.

### Opening guns (the Stargate Gun)

An opening gun makes two linked openings in play. The Demo's **Stargate Gun** lies a few tiles north of the start in the Reactor Room; picking it up equips it as an accessory.

With it equipped by the party leader on a 3D map:

- **F** (a gamepad's right trigger) opens the blue end where you aim, and **G** (the left trigger) the orange one. In third and first person you aim with the camera: look down at the floor to open the floor, at a wall to open the wall, up at a room's ceiling to open the ceiling. In the other views the shot goes straight ahead to the first wall.
- Hold **Shift** to open the end standing upright right in front of you, wherever you stand, wall or not.

Each end leads to the other once both are open, on one map or across two. Firing again moves that end. The ends are saved with the game.

Each end shows what is on the other side, under its swirl. Walk, fall or jump in and you come out of the other end turned the way it faces: in by a north wall and out of a west one, you walk out heading east, and in third and first person the camera turns with you. Fall into a floor end and out of a wall one, and you are thrown out of the wall as fast as you fell; walk into a wall end and out of a floor one, and you rise out of the floor. Vehicles drive and flying craft fly through ends in walls, keeping their speed.

Any weapon or armor can be an opening gun: turn on **Database › Weapons** (or **Armors**) **› Opening Gun** and set its **Reach** (tiles), **Width** and **Tall**, the **Glow** of each end, **Shot sound**, **Going through sound**, **Shot animation**, **Going through animation** and **Portal animation**, the animation played over each end (the Demo's gun plays a stargate portal made in the Forge).

## Time of day

The map's ambient light sets the time of day, and a sun follows it. Use the **Lighting** tool's **Day**, **Dusk** and **Night** presets.

- At dusk the sun sinks to 18 degrees and turns amber. At night it becomes a dim, pale-blue moon, as high as the sun, that still casts shadows.
- With a sky image, the sky and shiny reflections darken and tint with the time.
- Lamps, fires and Glow materials keep their own light. Indoor maps (no sun, no sky) are unchanged.
- Untick a sun's **Follows time of day** to keep its light fixed.

A sun is directional: its position and radius set how far its light reaches, and its yaw and pitch aim it like a spotlight (yaw 0 shines south; pitch −40 shines down at 40 degrees). A level sun (pitch 0, as the Sun preset makes it) stands 50 degrees up, and at yaw 0 it shines mostly east, so shadows fall to the side in views facing north or south. The brightest sun casts shadows around the player; shade also loses part of the ambient, so it reads clearly but never goes black.

## Screen filter

**Screen Layers › Screen Filter** lays one look over the map's whole picture while the game is played: CRT TV, CCTV camera, VHS tape, Old film, Night vision, Black and white, Sepia, Glitch or Pixelated. It works on 2D and 3D maps alike. **Strength** runs from a hint of the look to all of it, **Show REC, camera number and clock** writes a security camera's text on the picture (the number is the map's own and the clock is the computer's), and **Shown** lets you gate the filter behind a Switch and/or Variable condition.

Pictures and the timer are under the filter. Windows, messages and menus are not. While **Screen Layers** is open, the editor's 2D and 3D map views preview the filter live (use the eye button on **Screen Filter** to toggle the preview). A battle on its own screen is drawn without it, and a battle fought on the map keeps it.

## Particles

**Tools > Particles** (also a slot of the Build bar's Objects group) puts particles on a 3D map: fireflies, smoke, steam, fire, embers, sparkles, floating dust, rain, snow, falling leaves, petals, bubbles, or a picture of your own. Turn on the 3D view, pick one, then click the map. A click on a roof or a model places it there, so smoke can stand on a chimney.

- Every emitter wears a ring while the tool is open. Click a ring to select it, drag it to move it, press Delete to remove it. Hold Shift while placing to place several.
- The settings change it while it plays. **Color**, **Change color** (a second color it turns to), **Amount**, **Size**, **Opacity** and **Height** are at the top. Untick **On** to keep it without showing it. **Reset** brings back the type's own settings.
- **Movement:** whether it rises, falls or floats in place, how far, how wide and in what shape it spreads, its speed, how long each particle lives, its sway, and the wind (in tiles over a particle's life; a negative number blows west or north).
- **Look:** size at the start and end of a life, size variety, stretch, spin, random angle, twinkle. **Glow** adds its light to what is behind it. **Lit by the map** makes it follow the map's ambient light, its sun and nearby point lights.

### Your own pictures

Pick **Your Picture**, or select any particles and click **Picture**. Choose an image from `img/particles`, or **Import from computer…** to copy one there. A PNG with a transparent background works best. The picture shows its own colors while **Color** is white; any other color tints it.

Under **Picture Frames**, **Sharp pixels** keeps pixel art crisp. For a sheet of several frames, set its **Columns** and **Rows**: it plays at **Frames a second**, and at 0 each particle keeps one frame, so one sheet can hold several different leaves. If the image is missing when the game runs, the type's own shape is drawn and the game goes on.

Particles are drawn on 3D maps only, and are kept in the map's `MapNNN.r3d.json` file.

## Animation layers

**Show Animation** has a **Layer**, which says what the animation covers:

| Choice | Where it plays |
|---|---|
| **Automatic** | Where the note tag of its event says. Without one: over everything on a flat map, just in front of its target on a 3D map. |
| **Over everything (layer 8)** | Nothing on the map covers it. |
| **Over characters, under overhead tiles (layer 3.5)** | Treetops, roofs and other overhead tiles cover it. |
| **On the floor, under characters (layer 2)** | Characters stand on top of it. |
| **Another layer number** | 0 is the ground, 3 the characters, 4 the overhead tiles, 8 over everything. |

A layer chosen in the command wins over the note tag. The tag, `<animation z: 2>` or `<animation over>` in an event's Note, covers every animation played on that event.

On a 3D map, an Effekseer animation between layers 0 and 3 lies on the ground, and characters that are 3D models stand on it too. Sheet, HDR and full-screen animations still show over them.

## Trigger range

**Action Button**, **Player Touch** and **Event Touch** have a **Range (tiles)** under the trigger. At 0, they work as in RPG Maker. Above 0:
- **Player Touch and Event Touch** start when the player and the event come within that many tiles, measured from the event's middle (on a 3D map, height counts too).
- **Action Button** starts when the player presses the button within range, facing the event.

A touch page with a range starts once, and again only after the player has gone out of range and come back. If another event is running, it starts as soon as that one ends, if the player is still near. A page that turns a self switch on, and so shows another such page, doesn't start the new page until the player leaves and returns.

## Sitting on furniture

Any model can be a seat. In **Database › 3D Models** choose it, open **Rig** and pick **Furniture seat**. Drag the Seat point to the cushion, add hands and feet if they should rest somewhere, and click **Save seat**. **+** adds another seat, for a bench or a sofa.

On the map, the player faces a free seat and presses the action button to sit, and moves to stand up. To have a person already seated, put the event on a tile beside the chair and tick **Sits down** in the event page's Options.

## Event size

An event's **Size** (Event Editor › **Size**: W, H, Auto) is its footprint, centered on the event. Triggers, the action button and collision count every tile, and an event of even size stands on the tile edge at its middle. **Auto**, for an event shown as a 3D model, takes the tiles the model covers at its size and facing. Type a size by hand for, say, an event across a three-tile doorway.

Maps saved by older versions count footprints right and down from the event's tile; the editor converts them when it opens them.

## Character and face sheets

### 8-direction character sheets

A file in `img/characters` whose name contains `[8D]` (for example `$Hero[8D].png`) is cut as eight blocks of 3 × 4 frames, whatever its `$` says. Block 0 walks (rows down, left, right, up); block 1 holds its diagonals (down-left, down-right, up-left, up-right); block 2 is the dash and block 3 its diagonals.

A character set to block 0 dashes on block 2 and uses the block to its right for diagonals; blocks 2 and 4 do the same. Blocks 1, 3, 5, 6 and 7 show as picked. The player, followers and events all use it; the player steps diagonally when **Database › System 1 › Options › Diagonal movement** is on. Sheets without the tag are cut as in MZ. **Forge › 3D Character Builder › Export Sprite Sheet** makes one.

### Face sets with frames

A file in `img/faces` named with its frame count, `Name[4F].png` (or `Name[F4]`), holds each of its eight faces that many frames wide. With four frames the sheet is 16 faces across and 2 down; frame k of face i is in column (i % 4) × 4 + k. This follows **Database › System 2 › Multi-frame Sheets ([NF])**, on by default.

**Show Text** has a **Frames** choice under the face, shown only for such a picture:

- **Talk** (default): the mouth follows the message's letters at the pace of speech, shut for spaces, punctuation and m, b, p, widest for a. Frame 0 is the mouth at rest, the last frame widest.
- **Play once**: plays the frames when the face appears and holds the last, for a face that sweeps into an expression.
- **Loop** and **Still**.

Other windows, custom interfaces, the battle HUD and the editor's pickers show the first frame. A plugin that draws faces its own way will cut such a sheet wrongly. The 3D Character Builder makes these sheets ([Faces with frames](CHARACTER-BUILDER.md#faces-with-frames)).

## Vehicles

### Riding the Demo motorcycle

North Haven (Map005) has five rideable motorcycles near its northwest corner, at **(20, 9)**, **(30, 9)**, **(21, 16)**, **(31, 17)** and **(22, 23)**, facing south. The Motorcycle entrance in the Reactor Room (Map001, event 24) brings the player to **(25, 2)**, just north of them. Start a new playtest after changing project data.

With the default keys:

- **Enter** (Confirm) beside a bike mounts it. Seated, Enter talks to nearby characters.
- **Up** accelerates; **Down** brakes, then reverses if held; **Left** and **Right** steer; **Space** (Jump) hops.
- **Escape** (Cancel) brakes and dismounts once slow enough and there is room. On foot it opens the menu; a separately bound Menu button opens it while riding.

Your own Confirm, Cancel, movement and Jump bindings apply when set.

The bikes are Starting Positions of the Motorcycle type on the Vehicles page (the five here and one on Open Road: Forest). The type uses the Ninja motorcycle model, sized to the starting party, whose model file binds the wheels, seat, hands, feet and a carved Steering part.

### Authoring vehicles

1. Open **Database › Vehicles** and click **+ Add Vehicle**.
2. Choose its kind and image. Tick **3D** to choose a model instead of a sprite; switching back keeps both.
3. Adjust movement and handling. **Rideable** and **Movement** decide whether and where it can be ridden.
4. In **Starting Position**, click the location button, choose a map and tile, then the facing. A 3D map shows in 3D (drag to turn, right-drag to move, scroll to zoom); **Top Down** is the flat view.

The vehicle shows in both editor views without an event: an orange marker covering its Length (one tile in 2D), listed under **Vehicles (Database)** in the map's Events list ("Vehicle 1 · Motorcycle · Unit 3"). Drag it to move its start; Undo puts it back. Double-click it to open its entry. Resizing a map with an anchor moves the starts with it.

Vehicles work on 2D and 3D maps; give a vehicle a character sprite for 2D.

**Crash damage.** Under **Movement**, **Damaged above** is the speed (tiles a second) a hit has to be over to hurt the vehicle, and **Damage at top speed** the share of its HP that a hit at its top speed takes; slower hits take less. Another vehicle that is hit is hurt by its own two numbers. 0% is never hurt. A ground vehicle whose HP runs out blows up, is left as a wreck, and the party is put out beside it; Recover All mends it. Glancing off a wall does no damage, and a vehicle with no class has no HP to lose.

**Riding together.** In a car, as many party members as it has Seats ride with the leader; only the rest take a vehicle of their own nearby. Those past the last seat placed on the model ride unseen.

**Several of one vehicle.** **+ Add Another** under Starting Position adds a copy with its own start and facing; **Delete** removes a row (deleting the first row moves the next row's vehicle up; with no other row the vehicle is left unplaced). Each copy is its own vehicle in the game (place, condition, equipment), named in commands as "Motorcycle 2".

**Where the rider sits.** In **Database › 3D Models**, choose **Vehicle rider** in the **Rig** tool. The model shows see-through. Click a dot (Seat, Left and Right grip, Left and Right footrest) and drag its arrows, or type its **X**, **Y** and **Z**; **Mirror sides** moves the other side's dot with it. **+** adds a passenger seat and the seat list switches between seats; followers sit in the passenger seats in party order, and those past the last seat ride unseen. Click **Save rider**. Without seats a rider is seated by the model's shape and kind.

**Which end is the front.** Models from the Prop Builder name their front. For another model, set the front and back marks in the model picker when you choose it on the Vehicles page: the vehicle drives and flies from the back mark toward the front mark.

**Rider.** **Automatic** seats the rider when the model has a seat, otherwise as the type does (a tank, airship or shuttle keeps its rider inside). **On the seat** and **Inside the vehicle** force one. A figure whose rig lacks named hips, arms and legs stands in the seat.

**Flying vehicles.** A vehicle whose **Travel** is **Air** flies. Where the camera looks down on it (top-down, isometric, fixed views) it keeps its **Flight height** over the ground; **Space** raises it and **Ctrl** lowers it. With the camera behind it (third or first person) and **Free flight** ticked, it hovers and flies:

| | Keyboard and mouse | Controller |
| --- | --- | --- |
| Throttle | **W** | Left stick forward |
| Brake, then reverse while hovering | **S** | Left stick back, left trigger |
| Steer | Mouse: move the aim cursor | Right stick |
| Roll in flight, turn while hovering | **A**, **D** | Left stick across |
| Rise, come down | **Space**, **Ctrl** or **C** | RB, LB |

The mouse moves an aim cursor on screen and the craft turns toward it: the further the cursor is from the middle, the faster it turns, and it keeps turning until the cursor is brought back. Every turn eases in and out. Slow, it hovers and stays level. Past about a third of its top speed it flies: it banks into its turns, and let go of A and D it rolls back level. Hold the nose up for a loop, or a roll for a barrel roll. Diving gains speed; climbing loses it. Reverse needs a **Reverse** speed in its handling.

- It flies on into a neighboring map over the border, at its height, as a vehicle drives on, and up or down into a map set over or under this one (**Beyond the Border › Above and Below**).
- It lands where it comes down slow and level, and crashes (stops, level, throttle closed) where it hits the ground steep, fast or on its side. **Escape** closes the throttle, sets it down and gets off.

**Ceiling** is the highest it flies over the ground, **Climb** how fast Space and Ctrl raise and lower it, **Pitch rate** and **Roll rate** how fast it turns in flight, and **Invert pitch** turns the right stick round. The shuttle kind flies freely by default; the airship keeps its height. In a web build, prefer **C**: browsers close the tab on Ctrl+W.

**Airplanes.** The **Airplane** type (or any flying vehicle with **Needs speed to fly** ticked) does not hover. Its **Steering** is on the keys, and the mouse only aims its guns:

| | Keyboard | Controller |
| --- | --- | --- |
| Nose down, nose up (**Invert pitch** swaps them) | **W**, **S** | Left stick |
| Bank into a turn | **A**, **D** | Left stick |
| Throttle up, throttle down | **Shift**, **Ctrl** | RB, LB |
| Aim the guns | Mouse | Right stick |
| Eject | **Escape**, twice | The cancel button, twice |

Set **Steering** to **Mouse** for the keys of the other flying vehicles. Any flying type can use either.

- **Taking off:** it rolls on its wheels, where **W** is the throttle and **S** the brake. Pull back on **S** once it passes its **Takeoff speed**. Leave it room: the sample jets need about 40 tiles of runway.
- **Stalling:** a steep climb and hard turns cost speed. Under its **Stall speed** the wings no longer carry it: a warning sounds, the Flight HUD's speed turns red, the nose drops and it falls until a dive gives it its speed back.
- **Landing:** come in level and gently, a little above the stall speed, then hold **S** to brake. **Escape** gets out once it stands still. A hard or steep touch damages it by how fast it hit.
- **Crashing:** what it flies into in the air destroys it, however slow it was, and so does a hard enough crash on the ground. **A deadly crash kills** says who dies: the pilot (the rest of the party goes on from where it was boarded, or the game is over when nobody is left) or the whole party. The craft is back, whole, when the map is entered again.
- **Ejecting:** with **Ejection seat** ticked, pressing **Escape** twice in the air throws the pilot out under a parachute, steered with the walking keys. The empty craft flies on and crashes. In a battle in the air, that battle is lost. A craft shot down can still be left, with one press, before it blows up.
- **Buildings:** the pilots of other airplanes fly round what is built higher than they fly, or over it where its roof is near.
- **Landing gear:** a model with the animations `Gear up` and `Gear down` folds and lowers it by itself.

**Space and open sky.** A map marked as space (`"space": true` in its 3D settings) has no gravity, no ground to meet and no ceiling. A map with no ground (`"noGround": true`) keeps gravity but has nothing to land on: a sky between a landscape and space. Nobody gets off on either. Between two maps set over each other in **Beyond the Border › Above and Below**, a level marked as open sky (`"sky": true`) has nothing between them: the other map is drawn whole, and the craft flies into it without a fade. On a map with no ground a placed model's **Lift** can go below 0, so a planet can hang under an orbit; seen from a map below, models under the floor of the map above are not drawn.

In the sample project, fly the Shuttle up from Open Road: Lake: through **Sky**, a map of clouds, and on into **Orbit**, over a planet among asteroids, where the Raider waits. Flying back down brings it home. The planet, asteroids and clouds are props from the Prop Builder's **Space** section.

**Guns, enemy craft and dogfights.** In free flight a vehicle fires its weapons while the left mouse button (a controller's right trigger) is held, toward the aim cursor, with the normal battle damage of its attack. Craft that meet push apart, and both take damage by how fast they met: head-on at full speed, about a third of their HP.

When an enemy craft takes off, a battle on the map begins, fought in the air as an Action battle while you fly; in a project whose map battles are Classic or Tactical it is still fought this way. Every enemy down is a victory with the pilots' EXP, gold and drops. If your craft is shot down it explodes and the battle is lost: Game Over, or the battle's lose branch where it allows losing. Flying more than 150 tiles from every enemy for three seconds, or off the map over its border or into a map above or below, escapes a battle that allows escape.

- **Weapons:** equip them on the vehicle in **Database › Vehicles** like any equipment. A weapon's **Action and First Person Battles** card sets its fire rate, spread, magazine, reload and projectile (bolts, bullets, arrows or rockets, each its own speed), its **Range** how far its shots reach, and its attack **Animation** the sound of each shot.
- **Hardpoints:** where each weapon is mounted and fires from. In **Database › 3D Models › Rig › Vehicle rider**, switch to **Hardpoints**, add one with **+**, move it with the arrows and choose its **Slot**: the equipment slot of the vehicle's class whose weapon goes there. The weapon's 3D model is drawn at its hardpoint. Without hardpoints, the vehicle's weapons fire from either side of the nose. Vehicles from the Prop Builder come with their hardpoints.
- **Enemy craft:** place a flying vehicle as an event and set its **In battle** row to **Enemy**, choosing the enemy that pilots it. It takes off when the player flies within 120 tiles and dogfights. Its HP, EXP, gold and drops are its pilot's. On a map whose battles only an event starts, it waits for that event.
- **Wingmen:** set the row to **Ally** instead. It takes off when a battle in the air begins and fights for the player. Every pilot picks its own target, and shots pass through their own side. **Change Unit Side** swaps sides in play, so one airfield can serve either team.

The sample project's Shuttle and Raider use the **Shuttle** class (two weapon slots and an engine) and carry **Railgun Cannons**; the Raider waits in Orbit.

**Ironwing Airfield** is reached by the tunnel at the south end of Open Road: Forest. Climb into the lead jet of either hangar for a match of ten against ten; the event commands of the two lead jets run it. The jets, the MRAPs and the tanks were made in the Assembly Builder.

**An event as a vehicle.** In the Event Editor's top band, **Vehicle** makes the event a vehicle of the Vehicles page (**None** removes it) and **Heading** sets its facing. A page with no picture wears the vehicle's own. OK boards it; an event with commands of its own is boarded by **Get On Reactor Vehicle**, so its commands still run. A Starting Position and a vehicle event are the two ways to put a vehicle on a map; use one, not both, for one vehicle.

**Boat, Ship and Airship.** The Vehicles page also edits RPG Maker's originals. They keep native movement and commands, can take a model, class, equipment, traits and skills, and keep their starting positions in **Database › System 1**.

**Cancel** in the Database restores vehicle records and class trait edits together.

### A vehicle's interface

**Interface**, under **General** in Database › Vehicles, picks what is drawn over the map while the vehicle is ridden: the system's flight HUD, none, or an interface from Database › User Interfaces (Flight or Overlay). Its stock layouts include **Motorcycle HUD**, **Tank Combat HUD** and **Car Dashboard HUD** to start from.

Text there can use `{vehicle.name}`, `{vehicle.speed}`, `{vehicle.topSpeed}`, `{vehicle.throttle}`, `{vehicle.hp}`, `{vehicle.maxHp}`, `{vehicle.altitude}`, `{vehicle.compass}`, `{vehicle.riders}` and `{vehicle.seats}`. Gauges can show the vehicle's HP, MP, TP, speed, throttle or altitude.

### Riding and travel

- Confirm boards a nearby vehicle; Cancel brakes and dismounts.
- A ridden vehicle goes with the player on **Transfer Player** and stays parked where it is left. Its position and condition survive saving. A transfer to a map without riding parks it at the arrival point and puts the player on foot.
- Starting positions apply to new games; a saved parked position wins.
- **Followers ride too.** When the leader gets on a ground vehicle on a 3D map, each follower takes the nearest free vehicle within 20 tiles and rides behind along the leader's path (unseen if none is near). They follow over borders and transfers, and park where they stand when the leader gets off. A follower under an order, or hidden, takes none.

**Into water.** Where water is deeper than a ground vehicle wades (0.45 tiles by default), the ride ends: the rider is left in the water and the vehicle sinks to the bed and stays there. To recover it, board it where it lies (wade, or dive with Dash) and drive it along the bed at a walk, engine silent, unable to jump, until the water is shallow enough. It leaves only where the bed leads out; a lake with cliff banks keeps it.

### Vehicle event commands

In the **Reactor** tab:

- **Get On Reactor Vehicle** boards the nearest vehicle, this event, the Boat, Ship or Airship, a Vehicles page vehicle, or a vehicle event of the map.
- **Get Off Reactor Vehicle**.
- **Set Vehicle Location** moves any vehicle (Boat, Ship, Airship, Vehicles page vehicles and copies, the map's vehicle events) to any map. A vehicle event on a map not yet entered can be moved only on its own map. A ridden vehicle is not moved.

Stock RPG Maker vehicle commands keep their meaning. Scripts can call `ReactorVehicles.sunk(vehicle)` and `setLocation`; the runtime sends `vehicleSink` when one sinks.

### Vehicle classes and equipment

A vehicle can take a **Class**, initial level and starting equipment. The class supplies parameter curves, skills, traits and weapon and armor permissions; the vehicle's own traits and skills add to them. Set traits on the class, or on the vehicle when it has none.

Equipment works as for actors: the class's [Equipment Slots](#class-equipment-slots) set the slots and **Traits › Equip Weapon / Equip Armor** allow types. On a class with no slot list, **Seal Equip** disables a slot and **Slot Type › Dual Wield** adds a second weapon slot. **Types** holds the shared categories. Each placed vehicle has its own HP, equipment and states.

### Vehicles in battle

**Tactical battles** keep the party on land vehicles. A mounted unit moves the vehicle's range (its or its class's `<move: N>` note, or 0.4 tiles per tile-per-second of top speed, from 4 to 12) and climbs nothing. **Dismount** and **Mount** each take the unit's move. Members who rode with the leader keep its passenger seats, as many as its **Seats** allow. A passenger goes where the vehicle goes and can't be struck while it stands. On its turn it can act from there, **Dismount** to a cell beside it, or **Drive** when nobody does. **Mount** beside a driven vehicle with a free seat takes that seat. When the battle ends the leader rides on and others retake the nearest vehicle; if the leader is on foot, vehicles stay put.

**Classic battles** keep the party aboard, each vehicle with a crew: the driver, and the members who rode with it in its passenger seats, as many as its **Seats** allow. Members with no seat start on foot.
- **The driver's turn** has a command named after the vehicle, with its attack and its skills. They use the vehicle's own strength, MP and TP. Its attack and physical skills fire bolts from the model's hardpoints, or from two guns at its nose. **Attack** and the skill commands are the driver's own.
- **Dismount** puts anyone aboard on foot at their own place. **Mount** seats someone on foot in a vehicle with a free seat. **Drive** lets a passenger take an empty driver's seat. Each is free: the same member then chooses an action.
- **A small vehicle** (one that fits a member's place, such as a motorcycle) stands where its driver does. Its driver rides it up to what they strike. Anyone else aboard keeps their seat, and close-up attacks aren't offered to them.
- **A larger vehicle** stands side on behind the party's line, its crew in their seats (hidden if they ride inside). Nobody aboard leaves it: close-up attacks aren't offered, and enemies strike the vehicle instead of the crew.
- **A wrecked vehicle** puts its crew on foot.

When the battle ends, everyone rides as they did before it.

**Seats** (Database › Vehicles › General) is how many ride, driver included. **Automatic** counts the driver plus each passenger seat placed on the model. On the map, members past the last placed seat ride unseen.

**Vehicle boxes.** In **Database › User Interfaces**, an **Actor Panel** with **Shows: Vehicles the party rides** has a box for each vehicle, with its HP, MP and TP. **From vehicle**, **Every** and **At most** say which vehicles a box shows (At most 0 shows all), so several boxes can share them, and **Rows from the bottom up** grows a box upward. The Demo's Battle HUD puts the 1st and 2nd vehicles in boxes beside the party's, and the rest at the screen's two ends (3rd, 5th and so on at the left; 4th, 6th and so on at the right), stacking upward.

Action and First Person battles, and boats or aircraft in Tactical battles, put the party on foot.

**Rider and vehicle are two targets.** A single-target action hits one: the player chooses for their own heals and revivals; enemies strike whichever has the smaller share of HP left (the rider on a tie). Area actions hit both. A rider **Inside the vehicle** is shielded until the vehicle is wrecked. At 0 HP a vehicle is a wreck: its rider is put on foot, and a revival restores it. After a won battle wrecks stand again at 1 HP, unless **System 1 › Battles › The fallen get up after a win** is off. **Recover All** for the party mends its vehicles on the map. A unit's panel shows its vehicle's HP under its own, and on the map the vehicle's bar sits over its rider's.

**The fallen.** A party member who falls lies on the ground (out of the saddle) until revived; in a Battle Room, where it stood. An enemy on the map lies a moment, then fades; on the battle screen it follows its Collapse setting.

### Vehicle sound

**Sound** sets optional **Idle**, **Acceleration** and **Slowdown** loops from `audio/bgs`, and a BGM. Engine loops play at BGS volume alongside the map's ambient sound, with pitch and volume following speed; missing Acceleration or Slowdown clips use Idle. The older `sounds.engine` sound effect is an idle fallback, cleared by choosing **None** for Idle. With no BGM, the music is left alone.

**Effects** holds optional sound effects: **Start** and **Stop** for all vehicles, and **Impact**, **Landing**, **Scrape** and **Skid** for Reactor vehicles.

### Preparing vehicle models from a shell

These scripts use the runtime's own fit checks and take `--check` to preview without writing:

```sh
node editor/build-scripts/make-vehicle.cjs <project> --name Motorcycle --kind motorcycle --model Vehicles/kawashaki_ninja_h2 --fit
node editor/build-scripts/place-vehicle.cjs <project> <mapId> --vehicle 1 --at x,y --face e --key motorcycle
node editor/build-scripts/validate-vehicles.cjs <project>
```

`make-vehicle.cjs --fit` creates the type and fits the rider. `carve-part.cjs` separates steering geometry when a model needs it; run `make-vehicle.cjs --id N --reguess` afterwards to attach the hands and steering to that part. `place-vehicle.cjs` adds a vehicle event to a map.

### Class equipment slots

In **Database › Classes › Equipment Slots**, add a slot and pick its type. Drag a slot by its grip (or use the arrow keys on it) to reorder; **×** deletes. A new class starts with Weapon, Shield, Head, Body and Accessory. A type added under **Types** belongs to no class until you add it here. Changing a class's slots moves its actors' and vehicles' starting equipment with each slot's type.

```json
{ "id": 11, "name": "Motorcycle", "rrEquipSlots": [1, 2, 3, 4, 5, 6] }
```

`rrEquipSlots` in `data/Classes.json` lists each slot's equipment type id in order (ids are positions in `System.json` › `equipTypes`). A type listed twice is two slots, so `[1, 3, 3, 4]` is Weapon, Head, Head, Body. Actors and vehicles hold one item id per slot in `equips`, in the same order. **Change Equipment** fills the first slot of its type.

A class without `rrEquipSlots` has one slot per type, with Dual Wield turning the second into a weapon. A class with a list ignores Dual Wield; list Weapon twice instead. A **Slot Type** trait that picks a layout (**Types › Slot Layouts**) replaces the list while it applies.

## Data reference

### Where things live

| Part | File | Editor |
| --- | --- | --- |
| 3D switch | `<3d>` in the map note | Map Properties › 3D |
| Screen filter (2D and 3D maps) | `MapNNN.json` › `screenFilter`: `{ type, strength, camera, switch, when }`; `type` is `crt`, `cctv`, `vhs`, `film`, `nightVision`, `mono`, `sepia`, `glitch` or `pixel`, `strength` 0 to 100, `camera: true` writes REC, the camera number and the clock; optional `switch` and `when: { variable, op, value }` conditions | Screen Layers › Screen Filter |
| Terrain, elevation | `MapNNN.r3d.json` › `terrain`, `terrainWidth`, `elevation` | Build bar › Terrain (elevation: file only) |
| Room, sky, steep ground | `MapNNN.r3d.json` › `room` | Build bar › Terrain › Room and Sky; Ground › Whole map |
| Ground types | `MapNNN.r3d.json` › `ground.types` | Build bar › Terrain › Ground, Path |
| Biomes | `data/Biomes.json` | Build bar › Terrain › Biome |
| Pieces | `MapNNN.r3d.json` › `pieces` | Build bar |
| Structures | `3d/Structures/*.json`; stamps in `MapNNN.r3d.json` › `structures` | Database › Structures; Blueprint slot |
| Materials | `img/materials/*.png` | Build bar swatches |
| Particle pictures | `img/particles/*.png` | Tools > Particles |
| Water, rivers | `MapNNN.r3d.json` › `water` | Build bar › Terrain › Pour, River |
| Past the border, neighbors, maps above and below | `MapNNN.r3d.json` › `surround` | Build bar › Terrain › Beyond the Border |
| Foliage, wind | `MapNNN.r3d.json` › `foliage` | Build bar › Foliage |
| Placed models | `MapNNN.r3d.json` › `props` | Build bar › Models (Placement › Scatter lays many along a drag) |
| Lights, time of day | `MapNNN.r3d.json` › `lights`, `lighting` | Lighting tool |
| Physics (gravity, jump, fall damage, swimming, battle climbing) | `System.json` › `reactorPhysics`; per map `MapNNN.r3d.json` › `physics` | Database › System 2 › Physics (3D maps), Swimming (3D maps); Map Properties › Physics |
| Keys and gamepad buttons | `System.json` › `reactorControls` (absent until changed) | Database › Controls |
| Model variants | `3d/<model>/model.json` › `variants`; chosen by `variant` in a model spec or `variant(Name)` in an `<r3d>` note | Database › 3D Models › Variants; the Variant row wherever a model is chosen |
| Events | `MapNNN.json` › `events` | Event tool |
| Event size | `MapNNN.r3d.json` › `eventSize[id] = [w, h]`, `eventSizeAnchor: "center"`; `eventSizeAuto[id]` is Auto's measurement | Event Editor › Size |
| Vehicles | `data/ReactorVehicles.json` (optional); `traits`; `model.json` › `vehicle`, `parts`; an event's `rrVehicle` | Database › Vehicles; Event Editor › Vehicle |
| Class equipment slots | `data/Classes.json` › `rrEquipSlots` | Database › Classes › Equipment Slots |
| Battle settings of a record | `rrBattle` on skills, items, weapons, armors, states, actors, classes, enemies ([Battle modes](BATTLE-MODES.md#a-records-battle-settings)) | The record's **Combat** section |
| An armor that is a parachute | `data/Armors.json` › `rrParachute: true` | Database › Armors › Parachute |
| An armor's grapple | `data/Armors.json` › `rrGrapple`: `{ range, height, uses, cooldown, cost: "move" \| "action", moveCost }` | Database › Armors › Grapple |
| An opening gun | `rrOpeningGun` on a weapon or armor: `{ range, fire, through, fireAnimation, throughAnimation }` (sounds as `{ name, volume, pitch, pan }`), or `<Opening Gun>` in its note; its two ends in the save (`$gameSystem._rrGunOpenings`) | Database › Weapons or Armors › Opening Gun |

### Pieces

```json
{ "id": 12, "kind": "wall", "x": 30, "y": 49, "z": 0, "rot": 0, "material": "Stone", "group": 2 }
```

| Kind | What it is |
| --- | --- |
| `wall` | A storey tall |
| `block` | A one-tile cube |
| `floor` | A slab |
| `pillar` | A post or column |
| `stair`, `ramp` | Rises one tile across the cell toward its `rot`; a wider stair is stairs side by side |
| `roof` | A one-cell gable |
| `doorway` | A lintel only; the whole cell is the opening. Lay two side by side for a door. |
| `window` | A sill and a header |
| `glass` | A pane |
| `fence` | Joins its neighbors |
| `ladder` | One level of rails and rungs on one side of the cell. A stack at one cell is one ladder, climbed by walking into it; nothing stands on it. |
| `door` | See [Door and window fields](#door-and-window-fields) |
| `rock` | A shape drawn as rock |
| Shapes | `box`, `wedge`, `pyramid`, `prism`, `hull`, `spike`, `cylinder`, `capsule`, `tube`, `cone`, `dome`, `sphere`, `dish`, `fin`, `arch`, `tunnel`, `ring` |

| Field | Meaning |
| --- | --- |
| `x`, `y` | The cell |
| `z` | Height of the piece's foot in tiles, up to 240. Whole levels, or any quarter tile for a floor, block or shape. |
| `rot` | Quarter turns clockwise seen from above; `0` rises or faces south |
| `height` | For a wall, glass, pillar, doorway, window or fence: 0.5 to 40 tiles in quarters (default 5; a fence 1.5). An opening keeps its size; the wall above reaches the top. |
| `material` | A name under `img/materials` without extension, or `""` for plain grey |
| `thick` | A pillar's thickness, 0.1 to 1 (default 0.4) |
| `rise` | A roof's ridge over its eaves, 0.25 to 6 in quarters (default 1, a 45° gable) |
| `tint` | `#rrggbb` over the material; white or absent leaves it unchanged |
| `finish` | `mirror`, `chrome`, `polished`, `glossy` or `gold`. A `surface` (`reflect`, `gloss`, `metal`, `tint`, `texture`, as on a model) overrides it. |
| `group` | Pieces of one building share a number (optional) |

**Shapes** take `size: [w, h, d]` in tiles (the cell is the footprint's middle), `angle` in degrees and optional `tilt` and `roll`, and stand at any quarter tile. A turned shape rests on its lowest corner. Shape settings (see `Reactor3D.SHAPE_PARAMS`):

- `sides` (3-32) and `taper` (top width as a fraction of the bottom; 0 a point, 1 straight) for `hull` (default 8 and 0.8) and `spike` (6 and 0), which are sided prisms fitted to their box. A `fin` is a swept plate with a tip `taper` wide (0.4).
- `sweep` in degrees for a `cylinder`, `tube` or `ring` that goes part way round; the opening faces forward.
- `thick` for a `tube` or `ring` wall, as a fraction of its half width (a rail is 0.04).

A `capsule` is a column with domed ends and a `dish` a shallow bowl. A shape blocks the cells its solid part covers as a wall of its height; a tube, ring, arch or tunnel blocks only its walls. Steps up to 0.75 tile are walked, so a deck 0.7 tall needs no stair.

**Rocks** take `rough` (0-1, default 0.5), `cap` (the material of tops and ledges, or `"ground"` for the ground there) and `tint` (sides only). A rock's image is laid from all three sides by world position, and one standing on the ground reaches a tile into it.

### Material files

Optional companions beside a material's image: `<Name>_normal.png` (OpenGL convention, green up), `<Name>_rough.png` (white is rough) and `<Name>.json`:

```json
{ "scale": 4.5, "gloss": 0.35, "reflect": 0.5, "normalStrength": 1.2 }
```

| Field | Meaning |
| --- | --- |
| `scale` | Tiles one repeat covers (default 1 on a piece, 5 on a rock) |
| `gloss` | 0-1, how smooth its smoothest parts are |
| `reflect` | 0-1, how much sky they mirror at a glancing angle |
| `normalStrength` | 0-3, how deep the relief reads |

### Door and window fields

```json
{ "kind": "door", "x": 52, "y": 30, "z": 0, "rot": 0, "material": "Wood", "width": 3,
  "style": "plank", "hinge": "left", "swing": "away", "opens": "locked",
  "lock": { "item": 4 }, "message": "It's locked.",
  "sound": { "open": { "name": "door-open-02", "volume": 80, "pitch": 95 } },
  "frame": "Wood", "tag": "inn.front" }
```

A door hangs in a doorway (or a gap in a fence) across `width` cells (1-6), from its own cell east when `rot` is 0, south for 1, west for 2, north for 3. `rot` is the way its front faces.

| Field | Values |
| --- | --- |
| `style` | `plank` (default), `panelled`, `arched` (the wall comes down over its arched head), `double` (two leaves), `gate` (fence high) or `sliding` (armored sci-fi sliding bulkhead leaves; two leaves at width 2 or more, using `door-futuristic-01`/`02` by default). Three cells wide or more hangs two leaves. |
| `hinge` | `left` (default) or `right` |
| `swing` | `away` (default: away from whoever opens it), `in` (always away from the front) or `out` (always toward it) |
| `opens` | `auto` (default), `action` or `locked` |
| `lock` | `{ "switch": n }` or `{ "item": n }`; a switch wins over an item |
| `message` | Shown at a locked door (default `It's locked.`; `""` for none) |
| `sound` | `open`, `close`, `locked`, each `{ name, volume, pitch }`. Defaults `door-open-01`, `door-close-01`, `door-locked-01` (a gate: `gate-open-01`, `door-close-02`). An empty name is silence. |
| `frame` | The casing's material (default: the door's) |
| `tag` | A name for scripts |

`validate-map.cjs` reports anything standing in a doorway's opening (a rail, a sill, a shape) as "something crosses doorway at x,y".

```json
{ "kind": "window", "x": 40, "y": 12, "z": 0, "rot": 2, "material": "Stone",
  "frame": { "style": "cottage", "material": "Wood", "shutters": "#3f5f3a", "closed": false, "flowerBox": true } }
```

`style` is `cottage` (six small panes a cell), `two` (a sash bar), `arched` or `plain`. `rot` points outside: the sill and lintel stand out on that face, open shutters fold back against the wall, and the flower box hangs under the sill. `shutters` is their color and `closed` shuts them.

### Built structures

```json
{
  "name": "Shed", "size": [10, 8], "storey": 5, "height": 2,
  "pieces": [
    { "kind": "floor", "x": 4, "y": 5, "material": "Wood" },
    { "kind": "wall", "x": 3, "y": 2, "z": 1, "rot": 1, "material": "Stone" },
    { "kind": "cylinder", "x": 6, "y": 2, "z": 0.5, "size": [2, 3, 2], "angle": 30 }
  ],
  "lights": [{ "type": "point", "x": 5.5, "y": 4.5, "height": 2.5, "radius": 4, "color": "#ffcc88" }]
}
```

- `size`: the plot in tiles. `height`: its floors, of `storey` levels each.
- `pieces`: map piece fields in plot cells, without `id` or `group`.
- `lights`, `surfaces`: the map's light and [media surface](MEDIA-SURFACES.md) rows, in plot coordinates.
- `props`: placed models in plot cells, as the map's `props` rows.
- `water`: sheets with box and mask in plot cells and `level` above the ground.
- `spots`, `events`: people (see [People at spots](#people-at-spots)).
- `description`: the note typed when saving.

A stamp moves everything to its corner and turns it with the stamp (cells and facings by quarter turns, shapes by `angle`, lights and screens about the plot).

### Structure plans

```json
{
  "name": "Cottage", "size": [14, 10], "storey": 5,
  "materials": { "wall": "Stone", "inner": "Plaster", "floor": "Wood", "wet": "Stone", "roof": "RoofTile", "stair": "Wood" },
  "floors": [
    { "rooms": { "hall": [1, 1, 6, 8], "kitchen": [8, 1, 12, 8] },
      "doors": [["hall", "outside", 3], ["hall", "kitchen", 3]],
      "wet": ["kitchen"] },
    { "rooms": { "landing": [1, 1, 6, 8], "bedroom": [8, 1, 12, 8] },
      "doors": [["landing", "bedroom", 3]] }
  ],
  "stairs": [{ "floor": 0, "from": [5, 7], "dir": "north", "width": 1 }],
  "roof": { "pitch": 2 },
  "windows": { "every": 6, "width": 2 }
}
```

- `rooms`: `[x0, y0, x1, y1]`, inclusive, in plan cells. Walls grow on cells beside a room that no room claims, so leave one cell between rooms and one around the building. The rest of `size` is open ground; a floor with no rooms builds nothing.
- `doors`: `[roomA, roomB, width]`, centered on the shared wall, or `[roomA, roomB, width, at]` with `at` the position along the wall (x for an east-west wall, y for north-south). `"outside"` is the wall facing open ground, tried south, north, east, west; a fifth entry names the side: `["hall", "outside", 3, 5, "east"]`. Doors cut through walls of any thickness.
- `windows` on a floor: `[[x, y], ...]` extra outer-wall cells with a window.
- `stairs`: `from` is the bottom step, `dir` the way it climbs, one cell per tile of rise. The floor above is left open over it.
- `roof`: ramps step up `pitch` rows from each eave (default 6) with a flat top, gables closed with blocks; `overhang` 0 to 1 tile (default 1). `style: "flat"` is a flat top with a parapet. `style: "shed"` is one slope rising `pitch` levels toward `high` (`north` by default). `{ pitch: null }` builds no roof.
- `windows` on the plan: a pair every `every` cells along the outside, never beside a door; `every: 0` for hand-placed only. `frame`, `shutters` and `flowerBox` frame them in `materials.frame`: `"windows": { "every": 6, "width": 2, "frame": "cottage", "shutters": "#3f5f3a", "flowerBox": true }`. `flowerBox` is on the ground floor, or `"all"` floors; `frame: false` for none. Every window gets a pane of `materials.glass` (default `Glass`).
- Floor is laid under rooms, doorways and walls, with a ceiling over each top-floor room.
- Doors: outside ones `plank`, inner ones `panelled`, all `"auto"`, in `materials.door` (default `Wood`) with a `materials.frame` casing. `"door": { ... }` on the plan sets all doors; an object at the end of a door entry sets one: `["hall", "outside", 3, 5, "south", { "opens": "locked", "lock": { "switch": 7 } }]`. `false` there, or `"doors": false` on the plan, leaves open doorways.
- Room materials: `"materials": { "hall": { "floor": "Stone", "wall": "Wood" } }` on a floor. The wall applies to inner walls touching the room (the first room that sets one wins), never the outer wall.

A stamped plan is recorded as `structures: [{ group, plan, x, y, rot, scale }]`.

#### Plans of plans

A plan can be made of other plans, so a hamlet is one file and a city is districts of hamlets:

```json
{
  "name": "Hamlet", "size": [64, 48], "storey": 5, "floors": [],
  "materials": { "path": "Sand" },
  "parts": [
    { "name": "north", "plan": "Cottage.json", "at": [4, 4], "rot": 0 },
    { "name": "east",  "plan": "Cottage.json", "at": [40, 6], "rot": 1 }
  ],
  "paths": [[9, 16, 10, 31], [9, 23, 45, 24]],
  "spots": { "start": [9, 20], "well": [27, 20] }
}
```

- `parts`: other files under `3d/Structures` at corner `at`, turned `rot` quarter turns, grown by `scale`. A part's own `materials` lie over the plan's, so one cottage can be stone here and timber there. A stamped plan of parts moves and turns as one building.
- `paths`: paved strips `[x0, y0, x1, y1]` in the `path` material, or a fifth entry naming one.
- `shapes`: `[{ kind, at: [x, y], z, size: [w, h, d], angle, tilt, roll, offset: [ox, oy], sides, taper, material }]`. `at` is the cell under the middle and `offset` nudges it (−0.5 to 0.5 tiles); `z` is in quarter tiles; `material` defaults to the wall's. A quarter turn of the plan adds 90° to `angle` and turns the offset. See [Pieces](#pieces) for the shape settings. A tower is a `cylinder` five across and eight tall with a `dome` at `z` 8; a tent a `cone`; a corridor a `tunnel` with an `arch` at each end; a ship hull segments end to end with capsule engines and fins rolled flat for wings.
- `effects`: `[{ name, type, at: [x, y], z, ... }]`: a `screen` (media on a wall: `facing`, `width`, `height`, and `media` from `movies/` or `img/pictures`), a `light` (`color`, `radius`, `intensity`) or an `animation` (a database animation id, looped on a parallel event). Stamps write them tied to the building's group.
- `spots`: named cells. A stamped building keeps them as map cells prefixed by part name (`north.bed`), so a story can say "the innkeeper stands at `inn.counter`". A plan of parts is walked from its `start` spot.

#### People at spots

```json
"spots": { "desk": [52, 25] },
"events": [{ "spot": "desk", "name": "Steward", "template": "villager", "direction": 2 }]
```

`template` names a file in `3d/Structures/events` holding an ordinary RPG Maker event (its pages are used, not its id or position). Stamping puts the event at the spot with `<structure:N><spot:name>` in its note. It moves and turns with the building and is removed with it. Your edits to its pages survive a re-stamp, because the event is found by its tag. A part's events keep the part's prefix (`north.table`).

### Water sheets

```json
{ "x0": 8, "y0": 30, "x1": 20, "y1": 40, "level": 0.4, "material": "Water" }
```

A sheet covers cells `x0..x1, y0..y1` (inclusive) at height `level`, with a `mask` of its wet cells. `material` is an image under `img/materials`. Optional `reflect`, `gloss` (0-1) and `tint` (`#rrggbb`) set its mirror. The swim depth is `reactorPhysics.swimDepth`.

A river adds a `path` and `flow`:

```json
{ "x0": 20, "y0": 140, "x1": 120, "y1": 175, "mask": "…", "material": "Water",
  "path": [[25.5, 170.5, -4.91], [60.5, 172.5, -5.2], [110.3, 155.8, -5.6], [112.7, 154.2, -13.94]],
  "flow": 1, "level": -4.91 }
```

`path` is the center line, upstream first, in tiles (a cell's middle is x + 0.5), with the surface height at each point; the surface follows them smoothly. `flow` (0-4, default 1) scales the current. `level` is the path's highest point.

### Terrain, room and ground

- `terrain`: (w+1)×(h+1) corner heights, blended bilinearly. `terrainWidth` is the map width the grid was made for, so it can be refitted after a resize.
- `elevation`: one whole number per tile. It adds to `terrain`. `build-structure.cjs` levels a building's pad itself.

```json
"room": { "floor": "!Grass-01", "cliff": "Rock", "cliffSlope": 40, "cliffTint": "#a99f93" }
```

`room` holds `height`; `floor`, `walls` and `ceiling` (pictures in `img/parallaxes`), with `floorTint` and `floorScale`; `sky`, drifting by `skyScrollX` and `skyScrollY` pixels a frame (optional `skyUnlit: true` keeps space skies at full brightness regardless of low indoor ambient light); and the steep ground: `cliff` (an image in `img/materials`; default `Rock` when present, `""` for off), `cliffSlope` (10-80 degrees, default 40) and `cliffTint` (multiplied in, as a rock's `tint`).

```json
"ground": { "types": [ { "name": "Beach", "material": "Sand", "tint": "#e8866a", "scale": 4, "bare": true, "paint": "0x812 9x3 5" } ] }
```

A ground type has a `material` (with its companions), `tint`, `scale` (tiles per repeat; default the material's own, else 4), `bare` (nothing grows) and `paint`, a level 0-9 per cell in the run format below.

`data/Biomes.json`: `{ "biomes": [ { name, base, grounds, cliffTint, palette, water } ] }`.

### Surround

```json
"surround": { "style": "continue", "distance": 160, "rough": 0.5, "edges": { "south": "ocean" } }
```

| Field | Meaning |
| --- | --- |
| `style` | `continue`, `ocean`, `mountains`, `plateau`, `void` or `none` |
| `edges` | A different style for `north`, `east`, `south` or `west` |
| `distance` | Reach in tiles, 24-320 (default 160, or 96 on weak graphics) |
| `rough` | 0-1, how hilly |
| `seed` | Which hills |
| `level` | The sea's surface (default: the lowest water at the border, else just under the lowest ground) |
| `height` | The mountains' height |
| `drop` | The plateau's fall and the void's depth |
| `haze` | 0-1, how far the far land fades into the sky |
| `neighbors` | The map past each side |
| `levels` | Maps above and below, with their openings |
| `openings` | Custom openings (below) |

```json
"surround": { "style": "continue", "neighbors": { "north": { "map": 7 }, "east": { "map": 9, "shift": 12 } } }
```

`shift` defaults to 0.

```json
"surround": { "style": "none", "openings": [
  { "id": "vent", "x": 12, "y": 4, "z": 6, "side": "north", "w": 2, "h": 3.5, "color": "#46e0d0", "animation": 96,
    "to": { "map": 3, "x": 8, "y": 20, "side": "ceiling" } } ] }
```

| Field | Meaning |
| --- | --- |
| `id` | Its name; the other end on another map has the same one |
| `x`, `y` | The tile it is on |
| `side` | `floor`, `ceiling`, `north`, `east`, `south` or `west` |
| `z` | Its bottom (a wall's), floor or ceiling height in tiles; left out: the tile's ground, a ceiling's room height |
| `w`, `h` | Width, and height (a wall's) or length (a floor's or ceiling's) in tiles |
| `color`, `animation` | Its glow, and the Database animation played on arrival |
| `oneWay` | `true`: no way back is made |
| `to` | Where it leads: `map`, `x`, `y`, `side`, and `z` as above |

### Foliage data

```json
"foliage": {
  "wind": { "dir": 30, "strength": 0.6, "gust": 1 },
  "layers": [
    { "kind": "grass", "density": "0x812 4x6 7x3", "height": 0.8, "colour": "#4a7a30", "tip": "#b9c862", "vary": 0.25, "seed": 1 }
  ],
  "bushes": [ { "x": 41.5, "y": 30.2, "size": 2, "colour": "#3f6b2b", "bloom": "#f3c6dc", "tall": 1.2, "seed": 7 } ]
}
```

A layer is one `kind` (`grass`, `flowers`, `fern`, `reeds`, `bulbs`, `tendrils`, `crystals`) over the whole map. `density` is a level 0-9 per cell, row by row, as runs: `0x812` is 812 cells at 0, `4x6` six cells at 4, a bare `7` one cell at 7; trailing zeros are left off. Blades are not stored; the runtime grows them by a seeded scatter.

Optional layer fields (leave one out for the kind's own look): `height` (tiles, up to 12), `colour` and `tip` (root and tip, as seen in daylight), `vary` (how much clumps differ), `seed`, `width` and `lean` (1 is the kind's own), `colours` (petal colors for `flowers` and `bulbs`; for `crystals`, each shard's color, dark at the root and pale at the point), `glow` (0-1).

A bush stands at `x`, `y` (tiles), `size` wide (0.4-8); `tall` makes it taller than wide and `bloom` adds blossom. `wind` blows toward `dir` degrees (0 east, 90 south) at `strength` (0-2), with `gust` rolling over it. Draw distance is `Reactor3D.FOLIAGE_LOD`.

### Lighting

`lighting.ambient` and `lighting.ambientColour` set the time of day. A sun in `lights` has `yaw` and `pitch`; `"daylight": "fixed"` stops it following the time.

### Vehicle data

- Copies from **+ Add Another** are the record's `copies`: `{ id, startMapId, startX, startY, startDirection }`. The first vehicle's identity is `0:<vehicle ID>`; a copy's `0:<vehicle ID + 10000 * (id - 1)>`.
- Rider points: `model.json` › `vehicle` › `seats[0]` with `seat`, `handL`, `handR`, `footL`, `footR`, each `{ "at": [x, y, z] }` in model space.
- A vehicle event: `rrVehicle: { type, yaw }`.
- Wading depth: `handling.wade` (0.45 tiles).
- **Get On Reactor Vehicle** stores `nearest`, `this`, `boat`, `ship`, `airship`, `0:<number>` or an event number. **Set Vehicle Location** stores a map's vehicle event as `<mapId>:<eventId>`.
- `data/ReactorVehicles.json` holds Reactor vehicle types and placements; a project without them needs no file.

## Command-line tools

These scripts read and write a project's files with the game's own rules. Run them as `node editor/build-scripts/<script>` from the RPG Reactor folder. With `--check` they report and write nothing.

| Script | What it does |
| --- | --- |
| `build-character.cjs --list <what>`, `--from <folder> --set <field>=<value> --out <folder>` | Lists the Character Builder's choices; makes a person, or a changed copy of one, with its `.glb`, `character.json` and `model.json` |
| `validate-map.cjs <project> <mapId>` | Reports pieces off the map, materials with no image, models inside buildings, unreachable rooms, uneven ground under buildings, anything crossing a doorway, river courses that leave the map, run uphill or have no wet cell, and piece, triangle, model and light counts |
| `build-structure.cjs <project> <mapId> <plan.json> <x> <y> [--check]` | Stamps a plan, levelling the ground and moving models off it, and reports which rooms are reachable from the front door |
| `save-structure.cjs <project> <mapId> <x0> <y0> <x1> <y1> <name> [--events] [--note "text"] [--force] [--check]` | Saves a box of a map as a structure |
| `carve-river.cjs <project> <mapId> <course.json> [--width 3] [--depth 1] [--flow 1] [--material Water] [--check]` | Lays a river and its channel |
| `paint-ground.cjs <project> <mapId> <spec.json> [--check]` | Paints ground types by rule |
| `make-ground-materials.cjs <project> [--force] [--only Name,Name] [--size 256]` | Writes ground materials, with `_rough` maps for sheen grounds (Alien-Crystal, Alien-Chitin) |
| `paint-foliage.cjs <project> <mapId> <spec.json> [--check]` | Paints plants and bushes by rule |
| `make-vehicle.cjs`, `carve-part.cjs`, `place-vehicle.cjs`, `validate-vehicles.cjs` | See [Preparing vehicle models from a shell](#preparing-vehicle-models-from-a-shell) |
| `battle-tags-to-fields.cjs <project>` | Lists battle note tags; `--write` moves them into `rrBattle` fields |

A room reported `MISS` means the plan has a door into a wall or a stair that lands nowhere: fix the plan, not the pieces.

**River course:** `[[x, y], ...]`; if every point has a level (`[[x, y, level], ...]`), those heights are kept.

**Ground spec:** `types` and `fill` jobs, each with `type`, `level`, `where` (`rect`, `polygon` or `all`) and optional `rules` (`maxSlope`, `minSlope`, `minHeight`, `maxHeight`, `nearWater`, `awayFromWater`, `nearPieces`, `awayFromPieces`, `noise`). A beach:

```json
{ "type": "Beach", "where": { "all": true }, "rules": { "nearWater": 3 } }
```

**Foliage spec:** fills (`kind`, `level`, `where`, and `rules`: `maxSlope`, `awayFromPieces`, `nearPieces`, `awayFromWater`, `nearWater`, `noise`), scattered bushes (`where`, `count`, `size` [min, max], `spacing`, `rules`) and the wind. The script's header has the full format.

## Limits

- Vehicles cannot be ridden on 3D looping maps or first-person 3D maps (2D looping maps work), and there is no in-game vehicle equipment menu.
- A neighboring map's events and lights do not run until the party enters it. Events never leave a map by Set Movement Route, and nobody crosses a border during a battle on the map.
- Through an opening to a map above or below, the other map's placed models and events are not shown, and it is lit by the current map. Nobody changes map that way while an event runs, during a battle on the map, or while riding.
- Structure plans have no furniture or hip roofs, and a transfer always lands on a building's ground floor.
