# RPG Reactor 0.99.8.7

## RPG Reactor is coming to Steam

RPG Reactor has a page on Steam: **[RPG Reactor on Steam](https://store.steampowered.com/app/4817110/RPG_Reactor/)**. Adding it to your wishlist is the simplest way to support development and help the engine reach more game makers. Thank you for following along!

## What's New in 0.99.8.7

- **Native WebGPU 3D Renderer & Engine Upgrades (PR #165):** Three.js r188 **WebGPU + TSL ubershaders** now drive 3D maps, Battle Rooms, and the 3D Map Editor by default (with automatic WebGL2 fallback), alongside **PixiJS 8.24.0**, **NW.js 0.122.0** (Chromium 159), and **Effekseer 1.80.8**.
- **Screen Layers & 18 Stackable Screen Filters (PR #166 + expansion):** renamed Image Layers → **Screen Layers** with accent-strip cards, drag-and-drop reordering, a searchable asset picker, Switch/Variable conditions, **18 live-previewed Screen Filters** (CRT TV, CCTV, VHS, Game Boy, PS1, Hologram, Thermal, Night Vision, Underwater, Heat Haze, Horror, and more), **Video Overlays**, and clickable **User Interface** map layers.
- **Sub-Grid Tile Placement & Rotated Autotiles (PR #142 + polish):** place tiles at **Grid, 1/2, 1/4, or 1 Pixel** precision from the new unified single-row **Tileset Palette footer**, with SVG Flip/Rotate controls and native clustering for rotated/flipped **A1–A4 autotiles** and B–E tiles.
- **Forge › MV/MZ Generator (PR #143) & Alternate Mobile/Touch UI (PR #144):** link RPG Maker MV/MZ generator folders inside Forge to compose and export Face, Walk, Downed, and Battler sheets, and edit/playtest with the responsive Touch quick bar and runtime virtual controls.
- **Airplanes, Living City, Assembly Builder (214 Parts) & Character Builder Upgrades:** fly stall-and-land aircraft in Ironwing Airfield's 10v10 dogfight, drive parked city cars with party passengers, configure vehicle crash damage, kitbash with **214 finely redrawn Assembly Builder parts**, and craft creatures with organic horns, veined leather wings, and thicker fur.
- **Database › Reactor Features & Localization (PRs #153–#164):** opt-in **Enemy Levels**, **Enemies Think Ahead** (3-turn lookahead AI), **Fit Animations to Target**, **Hit Animations**, **Hit Frames**, 9-position **Speak 3D Dialogue Subtitles**, faster 2D games/battles/saves, and native reviews across Traditional Chinese, Russian, Korean, Thai, and Indonesian.

## Pictures

![WebGPU 3D Renderer & Ironwing Airfield Living City](../media/releases/0.99.8.7/01-webgpu-ironwing-airfield.jpg)

Native **Three.js r188 WebGPU** rendering with automatic WebGL2 fallback, powering 3D maps, Battle Rooms, and the Demo's new **Ironwing Airfield & Living City**.

![Screen Layers, Stackable Screen Filters & Interactive UI Layers](../media/releases/0.99.8.7/02-screen-layers-filters.jpg)

Stack **18 live-previewed Screen Filters**, **Video Overlays**, **Image Layers**, and clickable **User Interfaces** in the redesigned **Screen Layers** sidebar with drag-and-drop reordering and Switch/Variable conditions.

![Sub-Grid Tile Placement, Unified Palette Footer & Rotated Autotiles](../media/releases/0.99.8.7/03-subgrid-tile-rotation.jpg)

Place tiles at **Grid, 1/2, 1/4, or 1 Pixel** precision (PR #142) from the single-row **Tileset Palette footer**, with SVG Flip/Rotate controls and native clustering for rotated/flipped autotiles.

![2D/3D Assembly Builder — 214 Redesigned Parts](../media/releases/0.99.8.7/04-assembly-builder-214-parts.jpg)

Every Assembly Builder part has been redrawn in finer detail alongside new aircraft, tank, truck, car, and city pieces — **214 parts in all**, with automatic upgrades for saved designs.

![2D/3D Character Builder — Organic Horns, Leather Wings & Thicker Fur](../media/releases/0.99.8.7/05-character-builder-creatures.jpg)

Character Builder horns, wings, and tails grow organically out of the body, demons and dragons gain veined leather wings, and animals feature thicker fur and refined silhouettes.

![Forge › MV/MZ Generator](../media/releases/0.99.8.7/06-forge-mvmz-generator.jpg)

Link existing RPG Maker MV/MZ generator folders in **Forge › MV/MZ Generator** (PR #143) to mix parts, recolor palettes, and export Face, Walk, Downed, and Side-View Battler sheets directly into your project.

![Database › Reactor Features — Enemy Levels, Lookahead AI & Hit Animations](../media/releases/0.99.8.7/07-reactor-features.jpg)

Opt in per project under **Database › Reactor Features** to **Enemy Levels**, **Enemies Think Ahead**, **Fit Animations to Target**, **Hit Animations**, and **Hit Frames**.

![Alternate Mobile & Touch UI](../media/releases/0.99.8.7/08-mobile-touch-ui.jpg)

Work and playtest on touchscreens with the **Alternate Mobile & Touch UI** (PR #144), featuring a dedicated quick bar, slide-over panels, pinch zoom, and runtime virtual D-pad & action controls.

## Contributors

Thank you to **jeltedeproft** (PRs #142, #143, #144), **Xehanort88** (PRs #155, #158, #159, #160, #165), **puranjanhz32-hue** (PRs #152, #153, #166), **angting-ai** (PRs #161, #163, #164), **johnprox** (PR #162), **ReuHomi** (PR #157), **Thakonkert** (PR #156), and **Rifkiend** (PR #154).

See the [full changelog](../../changelog/0.99.8.7.md) for every detail and bug fix.
