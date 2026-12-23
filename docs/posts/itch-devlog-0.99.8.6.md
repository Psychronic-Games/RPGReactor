# RPG Reactor 0.99.8.6: 2D/3D Assembly Builder, Futuristic City & Wasteland Props, Visual Event Node Editor, and Buttery-Smooth 3D Streaming

RPG Reactor 0.99.8.6 is out! Grab the latest source release on GitHub, try it right in your browser, or follow along here on itch.io. Here is what's new since 0.99.8.5.

**RPG Reactor is coming to Steam.** Its store page is live: [RPG Reactor on Steam](https://store.steampowered.com/app/4817110/RPG_Reactor/). If you would like to follow it there, a wishlist is the simplest way to help, and it helps the engine reach more game makers. Thank you for following along here!

![2D/3D Assembly Builder — Modular 3D Kitbashing Studio](../media/releases/0.99.8.6/01-assembly-builder-3d.jpg)

**Build anything in the new 2D/3D Assembly Builder.** Think of it as modular "adult LEGO" right inside the Forge: combine **177 mid-poly parts** across 13 categories (mechs, vehicles, hulls, wings, buildings, furniture, creatures, weapons, monitors, and props) with live transform gizmos, overlapping offsets, color-coded XYZ controls, custom PBR textures, hierarchical parent/child bone parenting (like a rotating turret with a recoiling barrel), **Import Model…** (`.glb`, Saved 3D Props, and Saved 3D Characters with skeletons kept intact), and **Image → 3D Quick Sculpt**.

![2D/3D Assembly Builder — Animated 2D Sprite Sheet Export](../media/releases/0.99.8.6/02-assembly-builder-sprites.jpg)

**One creation, both 3D models AND animated 2D sprite sheets.** Every rigged assembly automatically generates a full **10-pose RPG animation suite** (`Idle`, `Walk`, `Run`, `Attack`, `Guard`, `Cast`, `Jump`, `Hit`, `Victory`, `Down`), including alternating opposite-phase stride limbs — so you can export your custom mech, battle bot, dragon, or vehicle as a rigged 3D `.glb` **or** render it straight into an animated `8 directions [8D]`, `4 directions`, or `Side-view battler` 2D sprite sheet.

![2D/3D Assembly Builder — 16 Mid-Poly Starter Templates](../media/releases/0.99.8.6/03-assembly-showcase.jpg)

**16 starter templates out of the box.** Start from a blank canvas or customize pre-built templates spanning mechs (`V-Fin Ace Mecha`, `Bipedal Assault Mech`), creatures (`Ancient Sky Dragon`), starships (`Galactic Cruiser`, `Scythe Starfighter`), vehicles (`Cyber Rover`, `Cyberpunk Street Bike`, `Heavy Hover/Track Tank`), interiors (`Cyber Command Console`, `Medieval Alchemist Forge`), castles, and fantasy sky galleons — and share your creations in the brand-new **Assemblies** Steam Workshop category!

![2D/3D Prop Builder — Futuristic Buildings, Structures & Wasteland Salvage](../media/releases/0.99.8.6/04-prop-structures-salvage.jpg)

**Futuristic cities & dystopian salvage in the 2D/3D Prop Builder.** Now renamed **2D/3D Prop Builder** to reflect both 3D and 2D sprite output, it gains a dedicated **Buildings & Structures** section (10 futuristic skyscraper archetypes with 8 crowns, domes, curved railway & maglev tracks with curve-following UVs, swimming pools, water pipes, dumpsters, streetlights, and holo-billboards) alongside an 18-prop **Wasteland & Salvage** detail overhaul (burn barrels, leaking toxic drums, wrecked junk carts, smashed vending machines, crashed drones, broken neon signs, and cyberpunk e-waste).

![Visual Event Node Editor](../media/releases/0.99.8.6/05-event-node-editor.jpg)

**Visual Event Node Editor & Target Flashes.** Toggle any event page between **List View** and the new interactive **Node Editor** (PR #145) with colored category cards, branch/choice/loop wires, drag repositioning, zoom, Auto Layout, and empty-branch `+` insertion — while keeping standard MZ JSON as the single source of truth. In **Database › States** and **System 1** (PR #146), add persistent **Flash While Active** state effects (like `Frozen`) and **Enemy About to Act** telegraph flashes.

![Tileset 3D Walls, Pitched Roofs & Per-Cell Heights](../media/releases/0.99.8.6/06-tileset-3d-walls-roofs.jpg)

**Tileset 3D Walls, Pitched Roofs & Per-Cell Map Wall Heights.** Pair any wall tile (A1–A5, B–G) with any **Flat or Pitched** 3D roof in **Database › Tilesets › 3D Shape**, use one-click **Auto-pair A3 / A4**, set wall heights up to **512** tiles, and paint per-cell wall heights directly in the map editor's **O (3D Objects)** tab.

![Steam Workshop — In-App Browse, Audio Auditioning & Assemblies](../media/releases/0.99.8.6/07-steam-workshop-browse.jpg)

**In-App Steam Workshop Browse, Audio Auditioning & Assemblies.** Search, filter, subscribe, and preview **Music**, **Sound**, and **Voice** creations with **▶ Play / ■ Stop** right inside the editor — and browse or share custom creations in the new **Assemblies** category.

**Buttery-smooth 3D roaming, map transitions & high-speed vehicle flights:** eliminated random mid-walk and cross-map micro-stutters, fixed ladder followers dropping or clipping alcove walls, fixed prop back-face collision, sped up switching between large 3D maps in the editor, and cut 6-map high-speed Shuttle streaming hitches by over 60% (with zero ≥50 ms hitches and zero mid-flight synchronous shader links).

**And more:** `File › Recent Projects` (last 10 projects one click away), accurate 2D map right-click layer picking and single-layer copy/paste/cut, flip/rotate buttons (`X`, `Y`, `Z`, `Shift+Z`) under the tileset palette (PR #147), upgraded Character Builder eyes/hair/skin + 6 new Everyday garments, inline model download progress bars in Music Generator & Voiceover Studio, Existing-Folder Picker for Database & Events, smooth cursor-anchored zoom in User Interfaces › Layout, accurate Troop Battle UI previews, and fixed Web Editor 3D model loading.

**Thanks to our contributors:** **Xehanort88** (PR #146 Target Flash on States & Enemy About-to-Act; PR #147 2D map right-click layer picking, tile flip/rotate buttons & focus, and `File › Recent Projects`) and **jeltedeproft** (PR #145 Visual Event Node Editor).

[Read the full release notes and grab the 0.99.8.6 source release on GitHub](https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.6).
