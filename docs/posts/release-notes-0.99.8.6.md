# RPG Reactor 0.99.8.6

## RPG Reactor is coming to Steam

RPG Reactor has a page on Steam: **[RPG Reactor on Steam](https://store.steampowered.com/app/4817110/RPG_Reactor/)**. Adding it to your wishlist is the simplest way to support development and help the engine reach more game makers. Thank you for following along!

## What's New in 0.99.8.6

- **Forge › 2D/3D Assembly Builder (3D Models + Animated 2D Sprite Sheets):** build custom vehicles, mechs, creatures, buildings, furniture, battle bots, and props from **177 modular mid-poly parts** across 13 categories and **16 starter templates**, with hierarchical parent/child bone rigging, custom PBR textures, 3-tab model import (`.glb`, Saved 3D Props, Saved 3D Characters), Image → 3D Quick Sculpt, an automatic **10-clip RPG pose suite**, and one-click export to both **rigged 3D GLB models** and **animated 2D sprite sheets** (`8 directions [8D]`, `4 directions`, and `Side-view battlers`).
- **Forge › 2D/3D Prop Builder — Buildings & Structures + Wasteland & Salvage Overhaul:** 12 new futuristic city/infrastructure forms (10 skyscraper archetypes, domes, curved railway & maglev tracks with curve-following ballast UVs, pools, water pipes, dumpsters, holo-billboards) and 18 upgraded post-apocalyptic & cyberpunk salvage props.
- **2D/3D Character Builder & Audio Generator Polish:** procedural iris/limbal eyes, anisotropic strand hair with root-color & gloss controls, skin micro-normals, 6 new Everyday garments and 3 outfit presets, plus inline download progress bars in Music Generator and Voiceover Studio.
- **Visual Event Node Editor (PR #145) & Target Flash on States / Enemy About-to-Act (PR #146):** visualize and edit any event page as an interactive node graph without changing MZ JSON data, and configure persistent state flashes (`Frozen`, etc.) and enemy pre-action telegraph flashes.
- **Tileset 3D Walls, Pitched Roofs & Per-Cell Map Wall Heights:** pair any wall and roof tile across A1–A5 and B–G, auto-pair A3/A4 in one click, choose **Flat or Pitched** roofs, set wall heights up to **512** tiles, and paint per-cell wall heights on the map.
- **In-App Steam Workshop Browse, Audio Auditioning & Assemblies:** search, filter, subscribe, and audition **Music**, **Sound**, and **Voice** items inside the editor, and share or download custom assemblies in the new **Assemblies** category.
- **Map Editor Workflow Upgrades (PR #147 & Studio Polish):** `File › Recent Projects`, flip/rotate brush buttons under the tileset palette (`X`, `Y`, `Z`, `Shift+Z`), accurate single-layer right-click picking & copy/paste/cut, an Existing-Folder Picker across Database & Events, smooth cursor-anchored zoom in User Interfaces › Layout, accurate Troop Battle UI previews, and classic 3px accent-strip studio chrome.
- **Dramatically Smoother 3D Roaming, Map Transitions, Shuttle Flights & Large Map Loading:** eliminated random mid-walk and cross-map micro-stutters, fixed ladder follower drops/clipping and prop back-face collision, sped up large 3D map editor switching, and cut high-speed multi-map streaming hitches by over 60%.

## Pictures

![2D/3D Assembly Builder — Modular 3D Kitbashing Studio](../media/releases/0.99.8.6/01-assembly-builder-3d.jpg)

Build custom 3D models from 177 modular mid-poly parts across 13 categories with live transform gizmos, hierarchical bone parenting, custom PBR textures, and color-coded XYZ controls.

![2D/3D Assembly Builder — Animated 2D Sprite Sheet Export](../media/releases/0.99.8.6/02-assembly-builder-sprites.jpg)

Export any custom 3D assembly straight to an animated 2D sprite sheet (`8 directions [8D]`, `4 directions`, or `Side-view battler`) driven by an automatic 10-pose RPG animation suite (`Idle`, `Walk`, `Run`, `Attack`, `Guard`, `Cast`, `Jump`, `Hit`, `Victory`, `Down`).

![2D/3D Assembly Builder — 16 Mid-Poly Starter Templates](../media/releases/0.99.8.6/03-assembly-showcase.jpg)

Jump right in with 16 starter templates spanning mechs, dragons, starships, sci-fi command consoles, rovers, castles, medieval workshops, and fantasy sky galleons — or start from a blank canvas.

![2D/3D Prop Builder — Futuristic Buildings, Structures & Wasteland Salvage](../media/releases/0.99.8.6/04-prop-structures-salvage.jpg)

Design futuristic cities and cyberpunk wastelands with 10 skyscraper archetypes, domes, curved train tracks, pools, street props, and 18 upgraded salvage/clutter props.

![Visual Event Node Editor](../media/releases/0.99.8.6/05-event-node-editor.jpg)

Toggle any event page between **List View** and the lossless **Node Editor** (PR #145) with colored category cards, branch/choice/loop wires, drag layout, zoom, Auto Layout, and empty-branch `+` insertion.

![Tileset 3D Walls, Pitched Roofs & Per-Cell Heights](../media/releases/0.99.8.6/06-tileset-3d-walls-roofs.jpg)

Pair any wall tile with a **Flat or Pitched** 3D roof in **Database › Tilesets › 3D Shape**, use one-click **Auto-pair A3 / A4**, set custom wall heights up to **512** tiles, and paint per-cell wall heights on the map.

![Steam Workshop — In-App Browse, Audio Auditioning & Assemblies](../media/releases/0.99.8.6/07-steam-workshop-browse.jpg)

Browse, subscribe, and audition Music, Sound, and Voice creations in-app, and share custom kitbashed models in the new **Assemblies** category.

## New

- **Forge › 2D/3D Assembly Builder:** a modular "adult LEGO" kitbasher with **177 mid-poly parts** across 13 categories, **16 starter templates** with visual thumbnails, unified 3-tab **Import Model…** (`.glb`, Saved 3D Props, Saved 3D Characters with skeletons preserved), **Image → 3D Quick Sculpt** (Relief, Extrude, Lathe), object-local PBR materials with color-reactive swatch previews and custom texture/normal upload, drag-and-drop layer reordering & parent/child bone nesting, opposite-phase `stride` / `stride_opp` limbs, automatic 10-clip RPG pose generation, live animated 2D sprite sheet export, zero-rebuild GPU live-transform fast paths, reliable `Ctrl+Z` / `Ctrl+Y` undo/redo, gizmo toggle / `Esc` deselect, and full Steam Workshop **Assemblies** support.
- **Forge › 2D/3D Prop Builder Expansions:** added **Buildings & Structures** (12 customizable forms including 10 skyscraper archetypes with 8 crowns, geodesic/ribbed domes, curved railway & maglev tracks with curve-following UVs, swimming pools, water pipes, dumpsters, streetlights, holo-billboards, and planters) and overhauled **Wasteland & Salvage** to 18 detailed post-apocalyptic and cyberpunk props. Renamed **3D Prop Builder → 2D/3D Prop Builder** and **3D Assembly Builder → 2D/3D Assembly Builder** across all 18 languages.
- **2D/3D Character Builder Visual & Wardrobe Upgrades:** procedural iris/limbal eyes with normal map, anisotropic strand hair with root-color and gloss controls + 512px wispy card atlas, skin micro-normals with studio rim/softbox lighting, 6 new Everyday garments and 3 outfit presets, and crisp header/body/footer clothing card framing.
- **Inline Download Progress Bars:** Music Generator and Voiceover Studio model dropdowns now show a compact progress bar right beneath the download button while downloading local models.
- **File › Recent Projects & Tileset Flip/Rotate Buttons (PR #147):** open any of your last ten projects in one click (with unsaved-changes prompts and missing-folder cleanup), and flip or rotate the active 2D tile brush using buttons right under the tileset palette (`X`, `Y`, `Z`, `Shift+Z`).
- **Target Flash on States & Enemy About-to-Act (PR #146):** configure **Flash While Active** on States (with priority ordering beneath hit flashes and a `Frozen` preset) and **Enemy About to Act** pre-action telegraph flashes in **Database › System 1**.
- **Visual Event Node Editor (PR #145):** toggle **Event Editor › Contents** between **List View** and **Node Editor** for a lossless node-graph view of `page.list` with colored category headers, curved parallel edges, Auto Layout, zoom, and empty-branch `+` insertion.
- **In-App Steam Workshop Browse, Subscribe & Audio Auditioning:** browse, search, filter by Forge category (including **Assemblies**), subscribe, import directly to your project, and audition **Music**, **Sound**, and **Voice** creations with **▶ Play / ■ Stop** inside the refreshed Workshop UI.
- **Tileset 3D Walls, Pitched Roofs & Per-Cell Map Wall Heights:** pair any wall and roof tile across A1–A5 and B–G, one-click **Auto-pair A3 / A4**, custom wall heights up to **512** tiles, **Flat / Pitched** roof geometry, an upgraded 3D Preview & Wall/Roof inspector, and per-cell **Wall height** painting in the **O (3D Objects)** map tab.
- **Existing-Folder Picker, UI Layout Smooth Zoom & Troop Battle UI Accuracy:** pick existing folders from a dropdown (or right-click submenu on map events), zoom **Database › User Interfaces › Layout** smoothly with **`Ctrl/Alt` + Scroll** (`10%–800%`) and middle-mouse pan, preview exact battle modes and bound HUDs in **Database › Troops › Show Battle UI**, and enjoy classic 3px accent-strip chrome across Event Model Panel, Tilesets, and Enemy Equipment.

## Fixes

- **2D Map Right-Click Layer Picking & Shortcuts (PR #147):** right-clicking a 2D map now picks the tile on the chosen layer (or the topmost tile under Auto-Select Layer, preserving its flip/rotation) instead of always picking terrain; single-layer right-drag copies, pastes, and cuts that layer alone; right-clicking moves keyboard focus back to the map so `X`/`Y`/`Z` and tool keys work immediately; and terrain autotiles explain why they cannot be rotated.
- **Faster Large 3D Map Editor Loading:** non-blocking worker rock-chunk streaming on map switches, outgoing-map render pauses, parallel material/image loading, deferred reflection/mirror/neighbor warmup, off-thread `ImageBitmap` decoding across all GPU tiers, and paced `ShaderWarmup`.
- **High-Speed Vehicle & Multi-Map 3D Streaming Smoothness:** cut 6-map Shuttle flight hitches across dense connected 3D maps (`dtMax` 116.6 ms → 44.5 ms, ≥50 ms hitches 12 → 0, mid-flight synchronous shader links 7 → 0) via incremental piece indexing/chunking, sliced terrain/water/ground-layer packing, coalesced `LayeredPieces` texture arrays, vehicle-aware neighbor staging, and async shader pre-warming.
- **3D Roaming, Map Transitions, Ladder Followers & Model Collision:** eliminated random mid-walk and cross-map micro-stutters (openings, clear/fogged transitions, `scene.environment` checks, cubemap mipmap stalls, ladder clip baking), fixed followers dropping off ladders or clipping alcove walls, and fixed symmetric dense-model collision masking on props like terminals.
- **Classic Battle Room & Vehicle Dual-Cannon Projectiles (`20261219.4`):** shared shader cache and light uniforms with exploration maps, Early-Z/Effekseer pass budgeting, static world matrix freezing, and fixed motorcycle dual-cannon bolts and dynamic Battle Room transforms under `matrixWorldAutoUpdate = false`.
- **Web Editor 3D Models:** added full `fs.promises` and `fs.constants` support to `WebHost.js` and fixed an LOD callback reference in `EventPreviewModels.js` so 3D models no longer render as green cubes in browser builds.
- **Leaner Editor Builds & Bounded Voiceover Cache:** stripped transient Demo caches during editor staging and moved Voiceover Studio's speaker reference WAV cache to a bounded shared OS cache directory.

## Contributors

Thank you to **Xehanort88** (PR #146 Target Flash on States & Enemy About-to-Act; PR #147 2D map layer picking, flip/rotate buttons & focus, and `File › Recent Projects`) and **jeltedeproft** (PR #145 Visual Event Node Editor).

See the [full changelog](../../changelog/0.99.8.6.md) for every technical detail.
