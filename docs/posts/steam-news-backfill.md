# Steam news backfill

The website news posts (rpgreactor.org/news), rewritten for Steam's event tool (Steam cannot backdate, so each opens with its real date; only the five newest, 15 to 18 and 14, were posted): no itch.io, no download links,
titles say "Updated", links only to GitHub and rpgreactor.org docs. Body text is Steam BBCode.
`[img]name[/img]` = upload that picture from `~/.cache/rr-tests/steam-news/img/<slug>/` into the event.
Cover = the 800x450 event cover made from the named picture (`~/.cache/rr-tests/steam-news/covers/`).

Dates are the website's (Pacific).

---

## 1. RPG Reactor Alpha 0.9: The First Public Alpha
- Date: 2026-06-15 07:00 · Type: News · Cover: rpg-reactor-0-9-released/01.jpg
- Subtitle: A new open-source RPG editor and runtime
- Summary: The first public alpha of RPG Reactor: a new editor and a PixiJS 8 core for RPG Maker-style projects.

```
[i]RPG Reactor's first public alpha arrived on June 15, 2026.[/i]

[img]01.jpg[/img]

RPG Reactor is a new open-source RPG editor and runtime built for RPG Maker-style projects, and is a reaction to RPG Maker, hence the name. It has a modernized foundation: a new editor, updated tooling, and a PixiJS 8-based core script.

The goal is simple: keep the familiar RPG Maker workflow, but push beyond RPG Maker's current limits.

RPG Reactor currently supports opening existing projects and running them through the new Reactor core. It is generally backwards compatible with RPG Maker-style projects, but this is still Alpha software, so not every plugin, project, or edge case has been tested yet.

[h2]Current Alpha notes[/h2]
[list]
[*]Opening projects works.
[*]Creating a brand-new project does not currently work.
[*]The included working project is The Star Shift Freelancers Project.
[*]This first build is for Windows, but RPG Reactor is designed to work on Windows, Mac, and Linux.
[/list]

[h2]What RPG Reactor is aiming to improve[/h2]
[list]
[*]Modern PixiJS 8 rendering instead of the older RPG Maker renderer.
[*]A new editor built for faster iteration.
[*]Better project tooling and deployment options.
[*]Built-in asset creation tools through Forge.
[*]More flexible event, database, map, audio, and plugin workflows.
[*]A path toward features RPG Maker does not currently offer out of the box.
[/list]

This is an early Alpha, but it works, and it is already far enough along to start sharing with the community. If you are interested in the future of RPG Maker-style development, open the included project and see where RPG Reactor is headed.

Also if you'd like to work together to make the project better than ever, let me know, I'm game.

Created by Psychronic. Developed with the help of Claude Code/Codex/OpenCode. MIT License.
Source: [url=https://github.com/Psychronic-Games/RPGReactor]github.com/Psychronic-Games/RPGReactor[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 2. RPG Reactor Updated to 0.94.1
- Date: 2026-07-05 21:33 · Type: Regular Update · Cover: rpg-reactor-0-94-1-released/reactor-960.jpg
- Subtitle: The Forge: make your own game assets inside the editor
- Summary: Native Effekseer effects built inside the editor, 21 sci-fi instruments, a physical attack pack and more Forge generators.

```
[i]This update arrived on July 5, 2026.[/i]

[img]reactor-960.jpg[/img]

RPG Reactor 0.94.1 is here. The headline this update is the Forge, the set of in-editor generators for making your own game assets without leaving the editor and without external tools.

[h2]Effekseer Animation Generator[/h2]
You can now build native Effekseer particle effects (.efkefc) entirely inside RPG Reactor. Pick a recipe, turn the sliders, watch the live 3D preview, and export straight into your project. No Effekseer editor required.

[h2]What's new in 0.94.1[/h2]
[list]
[*][b]21 sci-fi interface instruments, rebuilt in true 3D.[/b] Orbital Survey lets you build your own solar system with per-planet sizes and custom planet textures. Starship Analysis draws a parametric wireframe ship with tracking callouts. There's a Reactor Core, Circular Gauge, Bar Meter, a segmented 3D Battery with drain/fill/short patterns, Behavior Matrix, Flight Prediction, and a living Composite Waveform oscilloscope. Every instrument rotates properly in 3D and takes your own text, so one recipe can mean whatever your game needs it to mean.
[*][b]A 10-recipe Physical attack pack[/b] for battle effects: Slash, Bite, Punch, Impale, Claw Rake, Crush, Arrow Hit, Parry, Whip Crack, and Blood with adjustable splatter patterns and full color control.
[*][b]New Energy spells and symbols:[/b] Energy Boost, Energy Column, Binding Circle, Hex Forcefield, four Christian Cross variants (Latin, Orthodox, Greek, Celtic), and jagged Ice Shards.
[/list]
Everything supports layers, keyframes, custom textures, randomize, and presets. If you can describe the effect you want, you can probably assemble it here in a few minutes.

[h2]The Forge keeps growing[/h2]
The same idea runs through the whole Forge: generate assets, preview them live, save them into your project.
[list]
[*][b]Animation Generator:[/b] 80+ procedural 2D animations with layered composition and keyframe timelines, exported as bake-ready sprite sheets.
[*][b]Character Generator:[/b] procedural Outfit Forge and Hair Forge tools that produce RPG Maker-style walking-sheet parts with live 4-direction previews.
[/list]
More generators and more recipes are on the way. If there's an asset type you keep buying or hand-drawing that you'd rather generate, tell us in the comments.

[h2]Fixes worth mentioning[/h2]
[list]
[*][b]Map editing:[/b] MZ-style tile-layer dimming. Select layer 1 through 4 and the other layers fade, so you always know which layer you're painting. Layer erasing and imported-map autotile handling got fixes too.
[*][b]Playtest:[/b] launching and relaunching playtests is reliable now, with proper profile isolation on Windows and a clean runtime layout in packaged builds.
[*]All new Forge content is localized across the editor's 18 languages.
[/list]

[h2]On RPG Maker compatibility[/h2]
The direction is unchanged: RPG Reactor aims to run your existing MV and MZ projects and plugins on its modern PIXI 8 runtime, even mixed in one project, while the editor and Forge move things forward in ways the original tools can't. 0.94.1 brings a large batch of MV runtime fixes, with more to come.

Source and full notes are on [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.94.1]GitHub[/url]. If something breaks, a screenshot plus your console output (F12) is the fastest way to get it fixed.

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 3. RPG Reactor Updated to 0.96.0
- Date: 2026-07-27 19:01 · Type: Regular Update · Cover: rpg-reactor-0-96-0-released/worlds-960.jpg
- Subtitle: Your maps can be 3D now
- Summary: Tag a map with <3d> and the same map renders in three dimensions, and you can build straight into the 3D view.

```
[i]This update arrived on July 27, 2026.[/i]

[img]worlds-960.jpg[/img]

RPG Reactor 0.96 is here, and your maps can be 3D now.

RPG Reactor is an open source editor and game engine that reads and writes RPG Maker MV and MZ projects. Open a project you already have, keep your plugins, keep your data.

[h2]Your existing maps, in 3D[/h2]
Tag a map with "<3d>" in its note and that same map renders in three dimensions. Ground lies flat, walls and buildings stand up, characters stay as 2D sprites on the same grid. Events, passability and movement all work exactly as before, and your map files are never touched.

You can build in it too. Tick the 3D box in the map editor and orbit, pan, zoom and paint straight into the 3D view, with the brush, autotiles and undo you already use.

[h2]More room to work[/h2]
Two new tileset sheets, F and G, giving you 512 extra tiles. They use tile numbers RPG Maker leaves empty, so importing an existing project can never clash with them.

[h2]Where 3D is going[/h2]
It's early days, and it's all opt in per map, so 2D projects are unaffected.

Full notes on [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.96.0]GitHub[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 4. RPG Reactor Updated to 0.98.3: Rig It Yourself
- Date: 2026-08-23 17:41 · Type: Regular Update · Cover: rpg-reactor-0-98-3-released/starship-960.jpg
- Subtitle: A complete 3D rigging workflow inside the editor
- Summary: Import a static model, place a few joint markers, press Bind. Plus 2D and 3D mixed per actor, 3D battlers, and smoother loading.

```
[i]This update arrived on August 23, 2026.[/i]

[img]starship-960.jpg[/img]

RPG Reactor 0.98.3 is here, and this is a major update for 3D.

RPG Reactor is an open-source RPG editor and runtime designed to work with RPG Maker-style projects. The goal is not to throw away the workflow or project you already have. Reactor builds new functionality on top of it. Bring your RPG Maker project with you, then start adding things RPG Maker was never built to do.

[h2]Rig 3D characters inside Reactor[/h2]
0.98.3 adds a complete 3D rigging workflow directly to the editor. Import a static 3D model, position a handful of joint markers, press Bind, and Reactor generates the rig and skin weights for you.

No Blender rigging workflow. No Mixamo round-trip. Just import, rig, animate, and keep working.

Rig templates are included for:
[list]
[*]Humanoids
[*]Quadrupeds
[*]Plants and trees
[*]Vehicles
[/list]
Once a model is bound, its skeleton works with Reactor's pose and animation system. The new Preset Motions library includes walking, running, breathing, jumping, swimming, weapon attacks, aiming, guarding, quadruped movement, vehicle motion, and more.

Models that already contain animations work too. Embedded GLB animation clips appear directly in Reactor's animation panel, where they can be previewed and brought into the project.

[h2]Mix 2D and 3D[/h2]
3D is no longer limited to map events. Actors can independently use 2D or 3D assets for their:
[list]
[*]Map character
[*]Face portrait
[*]Side-view battler
[/list]
Enemies can also render as live 3D battlers, and weapons, armor, and items can be connected to 3D models.

Keep traditional painted portraits in a 3D world. Mix 2D characters with 3D enemies. Or build the whole game in 3D.

Reactor stores its additional database information in a sidecar file alongside the normal RPG Maker data files, so it can expand what your project can do while keeping the familiar project structure intact.

[h2]3D without the stutter[/h2]
Models now load during scene transitions, shaders and textures are prepared before the map appears, and heavy GLB parsing and texture decoding run away from the main game thread. Rigging data moved from large JSON structures into a compact binary format. When the map appears, your models are already there and ready to go.

[h2]More in 0.98.3[/h2]
[list]
[*][b]More audio formats:[/b] OGG, MP3, WAV, and FLAC throughout Reactor, with improved audio pickers and deployment compression options.
[*][b]Better editor workflow:[/b] improved dialogs, event controls, image pickers, responsiveness, map rendering, and full Level 1-999 class parameter curves.
[*][b]PixiJS 8.20[/b] in the editor and runtime, with continued testing against plugin-heavy RPG Maker MV projects.
[/list]

[h2]Keep your project. Add more to it.[/h2]
That's the point of RPG Reactor: open your RPG Maker-style project and start experimenting with a modernized runtime, new editor tools, 3D characters, 3D battlers, built-in rigging, expanded media support, and more.

Source code and issue tracking: [url=https://github.com/Psychronic-Games/RPGReactor]github.com/Psychronic-Games/RPGReactor[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 5. RPG Reactor Updated to 0.98.4: Build the World, Not Just the Map
- Date: 2026-08-30 21:25 · Type: Regular Update · Cover: rpg-reactor-0-98-4-released/warlord-960.jpg
- Subtitle: 3D worlds that act, scoped waits, a real dialogue editor and custom menus
- Summary: Height as a real coordinate, models that place like tiles, collision that hugs the mesh, video on models, a dialogue editor with live preview, and custom UI.

```
[i]This update arrived on August 30, 2026.[/i]

[img]warlord-960.jpg[/img]

RPG Reactor is an open source editor and engine for making RPGs. It opens RPG Maker MZ and MV projects as-is: same files, same database, same plugins, no conversion. Everything Reactor adds is stored in side files, so RPG Maker can still open the same project like nothing happened. If you know RPG Maker, you already know this editor.

0.98.3 let you rig and animate 3D models without ever leaving the editor. 0.98.4 puts them in your world and makes that world act. This is a big update, so here is all of it.

[h2]3D worlds[/h2]
Your maps stop being flat pictures.
[list]
[*]Height is a real coordinate. Every event and prop has a Z in tiles: set it in the Event Editor, drag it with 3D arrows, and collision is by vertical overlap, so a catwalk overhead blocks nobody walking under it.
[*]3D models place like map tiles: a ghost preview follows the cursor, every placement is one Ctrl+Z from undone, and a transform card gives offset, rotation, and per-axis scale as live sliders.
[*]Collision hugs the actual mesh. Players stand next to the console instead of a tile away, and a big model turning sweeps only the arc its body really covers.
[*]A Passage toggle shows every blocked cell and edge exactly the way the game reads them, in 2D and 3D. No more invisible walls.
[*]3D maps are built inside a room (floor, walls, ceiling) and draw with true depth everywhere.
[*]Camera modes including third person and first person, switchable in play with the Change 3D Camera command.
[*]Light pools and beams lie flat on the ground as real 3D shapes, and beams stop at walls.
[/list]

[h2]3D models, effects, and video[/h2]
Models are not decorations, they are working machines.
[list]
[*]The whole model is poseable from the moment it is imported; carve named sub-parts only when a piece needs to move on its own.
[*]Effects anchor to parts and live inside the 3D scene, at real depth, hidden behind walls and characters.
[*]Effects can be video surfaces: a real video playing on the model, for animated screens on consoles and monitors.
[*]Effects play by state (on demand, while moving, while idle, always) and loop without gaps.
[*]Placed props run their animations and effects in the map editor's 3D view.
[*]A one-click optimizer compacts textures, skin data, and duplicate geometry with no visible change. Grab a model, drop it in, it is game-ready.
[/list]

[h2]Events and commands[/h2]
Your world keeps moving while the player does.
[list]
[*]Scoped Wait: a background wait that never freezes the player. Hold a script until animations finish, a duration passes, a switch flips, or a variable compares true.
[*]Background waits run on their own and ride in saves.
[*]Play Model Animation commands queue, so one event fires a whole sequence (a tank raises its cannon, fires, recoils).
[*]New command Transform 3D Model: ease any model to a new offset, rotation, and scale over time.
[*]Move routes gain Rise, Descend, Set Height, Face Ceiling, Face Ground, Stand Up, and Rotate.
[/list]

[h2]Messages[/h2]
Writing dialogue finally has a real editor.
[list]
[*]Show Text edits a whole conversation as one strip of boxes: add, remove, reorder, no silent four-line cutoff.
[*]A live miniature of the box renders under the text field with your project's own window skin, face, name box, colors, icons and font. What you see is what the player gets.
[*]Overflow marking is pixel-identical to the game.
[*]A right-click text-code menu and a reference panel that knows vanilla codes, your plugins' codes, and your own.
[/list]

[h2]Custom user interfaces[/h2]
[list]
[*]A new User Interfaces tab: capture the menus your project already shows and turn them into an editable visual draft.
[*]Typed lists, actor data bindings, gauges, and display-only HUDs.
[*]Seven stock menu baselines with seven safe replacement roles.
[/list]

[h2]Database[/h2]
The unglamorous stuff that saves you hours, much of it straight from GitHub issues.
[list]
[*]Referenced By: right-click any database entry to see every record that points at it. Finally answer "can I delete this?"
[*]Conditional Branch is RPG Maker's familiar four-tab dialog, with Reactor's own input conditions on a fifth tab.
[*]Enemy AI actions can require several conditions at once, including states the target does NOT have.
[*]Enemies get their own Max TP, and Add State can set its own duration per skill.
[*]Editor-only display names for database entries.
[/list]

[h2]Audio, editor and performance[/h2]
[list]
[*]The full audio browser everywhere: cover art, folders, search, preview, native loop points.
[*]System sounds can draw from a pool of takes with pitch variation.
[*]Clicking outside a dialog never closes it anymore.
[*]New Project is a proper dialog with a template choice.
[*]Fullscreen renders at your monitor's native resolution, and 3D games do less work per frame.
[/list]

Your RPG Maker skills carry over on day one. Most of the database work this cycle came straight from GitHub issues, so keep them coming: [url=https://github.com/Psychronic-Games/RPGReactor/issues]GitHub issues[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 6. RPG Reactor Updated to 0.98.5: Battle Rooms and Action Sequences
- Date: 2026-09-06 19:36 · Type: Regular Update · Cover: rpg-reactor-0-98-5-released/cover.jpg
- Subtitle: Battles on your maps, visual choreography, lighting and quests
- Summary: Use a map as a battle arena, author battle choreography on a timeline, place real lights, and track quests.

```
[i]This update arrived on September 6, 2026.[/i]

[img]cover.jpg[/img]

[h2]Battle Rooms and visual Action Sequences[/h2]
[list]
[*][b]Use a map as a battle arena.[/b] Troops can pick a Battle Room or a conventional battleback. Room Setup gives draggable formations, inherited map cameras, and per-troop camera overrides.
[*][b]Author choreography in its own database section.[/b] Action Sequences combines a step list, timeline, 2D/3D preview, movement, battler motions, sound, animations, camera cues and weapon presentation.
[*][b]Start with a working punch.[/b] Unarmed Punch runs into range, strikes, and returns home, and its steps are reusable building blocks.
[*][b]Assign actions where they belong:[/b] skills, items, weapon attacks, actor defaults and enemy defaults.
[*][b]Stage the camera.[/b] Cinematic framing eases toward the acting battler, follows the impact, and returns to the overview.
[*][b]3D enemies:[/b] choose a 2D graphic or 3D model, with sharper previews.
[/list]

[h2]Lighting, models and media[/h2]
[list]
[*]Place native map lights with a visual Lighting tool: point, spot and beam fixtures, ambient controls, flicker, pulse and twelve presets.
[*]Lights illuminate 3D surfaces with shadows for static geometry and moving characters.
[*]Media Surfaces: place images or videos directly on the map, including walls and ceilings. Move, rotate, scale and warp corners.
[*]Author model eyes, mouth and lip points. Speak 3D Dialogue plays voice with audio-driven lip movement.
[*]Optimize existing models, inspect rendering cost, and use distance levels.
[/list]

[h2]Quests, interfaces, audio and creator tools[/h2]
[list]
[*]A Quests database and in-game log: categories, objectives, visibility and completion rules, event commands and save-backed progress. Import definitions from VisuStella, Yanfly and GS.
[*]More UI authoring: Actor Panel contents, state icons, circular gauges and Main Menu formation.
[*]Map music sequences: arrange tracks, silence and layered randomized palettes.
[*]Playtest checkpoints resume recent battles and map transfers from the title screen.
[/list]

[h2]Compatibility and polish[/h2]
[list]
[*]Fixes across 11 existing 2D template projects, from fog scrolling to vehicle visibility.
[*]More MV compatibility for large plugin stacks.
[*]Safer saving in synced folders, and event placement that always sticks.
[*]New labels and help translated across all 17 non-English languages.
[/list]

Full notes on [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.98.5]GitHub[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 7. RPG Reactor Updated to 0.98.6: Sequences That Hold, Aim and Fight
- Date: 2026-09-13 21:09 · Type: Regular Update · Cover: rpg-reactor-0-98-6-released/cover.jpg
- Subtitle: Battle sequences pose limbs, hold weapons, aim guns and throw
- Summary: Sequences pose a model's own limbs, hold weapons by their handles, aim at the target and keep the camera on the action. Rigging gains hands.

```
[i]This update arrived on September 13, 2026.[/i]

[img]cover.jpg[/img]

0.98.5 put battle choreography in the editor. 0.98.6 makes it fight for real. Sequences now pose a model's own limbs, hold weapons by their handles, aim guns at the target, throw grenades and med-kits, and keep the camera on the action. Rigging gains hands. And the Demo ships a full 3D battle built on all of it.

Everything here is optional: an existing project keeps its battles exactly as they are until you opt in.

[h2]One sequence, five phases[/h2]
An Action Sequence is one step list divided into Prepare, Movement, Execute, Return and Finish. A skill, item, weapon, class, actor or enemy picks one sequence and inherits whatever it does not provide from the next record down the chain. Adding a step opens a grouped, searchable picker.

[h2]Pose the model itself[/h2]
A Motion step can pose a rigged model's parts. Click the arm, drag its rings, and the pose holds until a later step moves it. A part can aim at the target on its own, so a tank turret turns to whoever it is shooting. Models that bring their own skeleton, like a Mixamo character, pose their real bones.

[h2]Weapons held right[/h2]
A weapon bound to a 3D model is read by its own shape: blade or barrel out, handle in the fist. Set a gun to be held with both hands and aimed, and the arms do the rest: a rifle shoulders with the off hand on the forestock, a pistol goes out at arm's length, and the shot leaves the muzzle. Items and weapons can be thrown to allies or enemies with arcs and spin.

[h2]A camera that watches the fight[/h2]
Cinematic cuts follow the action every frame. A projectile rides in the shot with its target ahead of it, a charge is framed from the side, and the hit frames the targets. A hit knocks a 3D battler back, the damage blink is a white flash, and battlers cast shadows in rooms.

[h2]Hands on the rig[/h2]
The humanoid rig now marks the palm and the base and tip of all five fingers on each hand. Zoom toward the pointer until a fingertip fills the view, and a dragged marker snaps into the middle of the finger, so it is right from every angle.

FBX, OBJ, STL, 3MF, USDZ and DXF models keep their materials and textures, and Optimize converts any of them to a GLB.

Thank you to all the contributors who have found bugs, added features and merged fixes into the project. It will keep getting better and better!

Full notes on [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.98.6]GitHub[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 8. RPG Reactor Updated to 0.98.7: Build in the World
- Date: 2026-09-20 18:25 · Type: Regular Update · Cover: docs/steam/screenshots/04-builder-blueprint.jpg
- Subtitle: A builder in your hands: pieces, shapes, blueprints, terrain and water
- Summary: Press Build and place floors, walls, stairs and roofs right in the 3D view. Sixteen shapes, blueprints, terrain brushes and poured water.

```
[i]This update arrived on September 20, 2026.[/i]

[img]04-builder-blueprint.jpg[/img]

RPG Reactor is an open-source game engine and editor that runs your RPG Maker MZ and MV projects as-is, then adds what RPG Maker never had. Same data files, same plugins, no conversion.

The last update put 3D models on the map. This one puts a builder in your hands.

[h2]Build in the map, not in a form[/h2]
Press Build and a bar appears along the bottom of the 3D view: floor, wall, doorway, window, glass, stairs, ramp, roof, pillar, fence, block. Pick one, a ghost follows your cursor and snaps to what is already there, click to place. Drag for a row, hold Ctrl for a room. R turns the piece, Q and E take you up and down a level, the hammer knocks anything off, and Ctrl+Z takes it all back. Every piece wears a material you choose from swatches, and any tileable image you drop into the project is a material.

Press Select and anything you built is yours again: paint it, move it, turn it, delete it. Drag a box around a whole house and move the house.

[h2]Shapes[/h2]
Sixteen shapes join the pieces: boxes, wedges, prisms, hulls, spikes, cylinders, capsules, tubes, cones, domes, spheres, dishes, fins, arches, tunnels and rings. Name a material Glass and it is translucent. End one with Glow and it lights itself. A starship corridor is a tunnel. A radar is a dish on a spike.

[h2]Blueprints[/h2]
A building you like is a blueprint. Database > Structures lists them as cards, and every one is a plain JSON file: rooms, doors, windows, stairs, roof, the people standing in it, the screens on its walls. Stamp a blueprint anywhere and the whole thing arrives at once, people included. Blueprints can hold other blueprints, so a hamlet is a plan of cottages and the paths between them.

[h2]Ground and water[/h2]
Terrain brushes raise, lower, smooth and flatten rolling ground straight in the 3D view. Water is poured, not painted: point at a hollow, click, and the water rises to the rim, with waves, a shore, and shallows you can wade through.

[h2]Walk inside[/h2]
Step under a roof and it lifts away, along with any floor above you. A wall between the camera and your party goes see-through, so nobody vanishes behind a partition. Climb the stairs and you are on the second floor.

[h2]Lights and screens where you build[/h2]
Lighting and Media Surfaces now dock beside the map, and the build bar opens them with its own Light and Screen slots. A new Sun light throws one set of long shadows over the whole map.

[h2]Also this update[/h2]
Four new ways for an enemy to die: Ash, Ember, Wisp and Shatter. A held weapon can be drawn behind its holder. Enemy action conditions can name several states. Music sequences have a library. And a long list of fixes, two of them from the community.

Open the demo, walk into the manor, and climb the stairs. Then build your own.
Source on [url=https://github.com/Psychronic-Games/RPGReactor]GitHub[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 9. RPG Reactor Updated to 0.98.8: Bring Your Old Games, Build With Mirrors
- Date: 2026-09-27 19:02 · Type: Regular Update · Cover: rpg-reactor-0-98-8-released/cover.jpg
- Subtitle: Import RPG Maker 2000 to VX Ace, custom battle HUDs, jumping, swimming and real mirrors
- Summary: Old RPG Maker games come with you, your own screens and battle HUD, jumping, swimming and ladders, and chrome and real mirrors.

```
[i]This update arrived on September 27, 2026.[/i]

[img]cover.jpg[/img]

Your RPG Maker 2000, 2003, XP, VX and VX Ace games can now come with you. 0.98.8 imports them into Reactor, gives you your own battle HUD and menus, and fills the 3D world with jumping, swimming, ladders, chrome and real mirrors.

[h2]Import any RPG Maker game[/h2]
[list]
[*]File > Import Project turns a 2000, 2003, XP, VX or VX Ace game into a new Reactor project, and never touches the original.
[*]Maps, events, the database, tilesets, window skins, graphics, audio and fonts all come across, packed games included.
[*]Each engine keeps its own rules: 2003 battle math, XP's pacing, VX's equipment, Ace's parallaxes and text codes.
[*]Ruby becomes JavaScript: event scripts and damage formulas translate, and over 110 popular scripts come back as plugins with your settings.
[*]Quests from journal scripts become Reactor quests.
[/list]

[h2]Your own screens and battle HUD[/h2]
[list]
[*]Items, Skills, Equipment, Shop and Name Input can each be a screen you design.
[*]A battle HUD of your own: faces that shake when hit, HP, MP, TP and ATB meters, state icons and a cursor over the target, 3D models included.
[*]Your own battle command list, including commands that run a common event.
[*]Text Input fields for passwords, codes and names.
[/list]

[h2]Jump, swim and climb[/h2]
[list]
[*]Jump with Space, with gravity, jump height and fall damage you set (Earth, Mars, the Moon or your own).
[*]Swim and dive in deep water and climb out onto the bank.
[*]Climb ladders, and have your followers climb after you.
[*]Rigged characters walk, run, breathe, jump, swim and climb on their own.
[/list]

[h2]Build your world[/h2]
[list]
[*]Build a structure on its own plot, floor by floor, then stamp it onto as many maps as you like.
[*]Paint floor plans room by room and watch them rise in 3D.
[*]Pour water, mercury, tar, lava or slime, in any color.
[*]A true Sun that casts long shadows from wherever you hang it.
[/list]

[h2]Chrome, gold and real mirrors[/h2]
Walk up to a mirror and see yourself in it. Give any 3D model a chrome, gold, glossy or polished surface and it reflects the world around it. Two facing mirrors reflect each other, and lakes mirror the sky and shore through their ripples.

[h2]Also[/h2]
[list]
[*]Quests get an on-screen tracker and rewards.
[*]Set every key and gamepad button on a new Controls page.
[*]The editor fits a 1366x768 screen, and saving writes only what changed.
[/list]

Import an old game, or open the demo, climb the skyscraper and look down at the lake. Found a bug or have an idea? Open an issue on [url=https://github.com/Psychronic-Games/RPGReactor/issues]GitHub[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 10. RPG Reactor Updated to 0.99.0: Fight on the Map, Ride Out of Town
- Date: 2026-10-11 17:05 · Type: Regular Update · Cover: rpg-reactor-0-99-0-released/worlds-960.jpg
- Subtitle: Tactical, Action and First Person battles, vehicles and one seamless world
- Summary: Battles that play right where your party stands, vehicles you ride and fight from, maps that join into one world, and a landscape builder.

```
[i]This update arrived on October 11, 2026.[/i]

[img]worlds-960.jpg[/img]

Battles no longer have to leave the map. 0.99.0 adds Tactical, Action and First Person battles that play right where your party stands, vehicles you ride and fight from, maps that join into one seamless world, and a 3D builder full of rocks, rivers, grass and doors that open.

Everything here is optional: a 2D project stays a 2D project until you switch a map to 3D, and Classic battles play exactly as they did.

[h2]Battles on the map[/h2]
[list]
[*][b]Tactical battles:[/b] pick a unit, see where it can move, and attack with range, flanking, cover, height and line of sight, with a forecast before you confirm.
[*][b]Action battles in real time:[/b] aim and fire, chain blade combos, dodge, guard, lock on and swap weapons.
[*][b]First Person battles[/b] look through the leader's eyes with the weapon in view.
[*]A cinematic camera films the fight: over the shoulder on an aim, a cut on the hit, slow motion on a kill.
[*]Each mode has its own HUD, and every HUD is yours to restyle.
[*]Map events keep running during the fight, so the story can happen mid-battle.
[/list]

[h2]Vehicles you ride and fight from[/h2]
[list]
[*]Author vehicles in the Database: a sprite or a 3D model, engine sounds, even a class with stats and skills.
[*]Park a row of motorcycles and your followers take the others and ride behind you.
[*]Ride into a Tactical or Classic battle and fight from the saddle.
[*]Ride into deep water and the vehicle sinks. Walk it out along the bottom to get it back.
[/list]

[h2]One seamless world[/h2]
[list]
[*]Choose the map past each border and walk or ride straight into it, with no fade.
[*]Neighboring maps stand on the horizon, so the mountains ahead are the real ones.
[*]The demo adds the Open Road: five joined maps from a forest road to a high lake.
[/list]

[h2]Build a landscape[/h2]
[list]
[*]Stack rocks like bricks and they melt into cliffs with ledges and cracks.
[*]Lay a river and it carves its channel and pours over a drop as a waterfall.
[*]Paint grass, flowers, ferns, reeds and bushes that sway in the wind and part around the player.
[*]Hang doors that open as people walk up or stay locked until a switch or an item.
[/list]

[h2]And more[/h2]
[list]
[*]Jump at a ledge and the character grabs the edge and pulls up, and the party follows.
[*]Model variants, hands that grip their weapons, and riders that sit in the seat.
[*]Drag event commands to reorder them, with undo and redo.
[*]Games keep their real speed on slow computers, with Auto, High, Medium and Low quality in Options.
[*]RPG Maker 2000 and 2003 imports find their RTP on their own.
[*]Pack a web build into a few archives, for hosts that limit how many files a game may have.
[/list]

Open the demo, talk to Rhea Voss in North Haven to try every battle mode, then take a motorcycle out the east lane and keep riding. Found a bug or have an idea? Open an issue on [url=https://github.com/Psychronic-Games/RPGReactor/issues]GitHub[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 11. RPG Reactor Updated to 0.99.2: Centaurs, Sci-Fi Looks, Roads and 3D to Sprites
- Date: 2026-10-25 22:37 · Type: Regular Update · Cover: rpg-reactor-0-99-2-released/01.jpg
- Subtitle: New looks, species and creatures, roads, and 3D to sprite sheet
- Summary: One-click sci-fi looks, centaurs and more species, rebuilt creatures and vehicles, painted roads, and sprite sheets exported from 3D.

```
[i]This update arrived on October 25, 2026.[/i]

0.99.2 is here! The 3D builders got a huge round of new looks, species and creatures, your maps get roads, and anything you build in 3D can now become a sprite sheet for your 2D game.

[img]01.jpg[/img]
[b]Ready-to-wear looks.[/b] Dress your hero in one click: a space marine with a sealed visor, an astronaut, starship crew, a neon Glow runner or a street samurai. Cyberware, wasteland gear, tattoos and clothing that really hangs and folds are all in there too.

[img]02.jpg[/img]
[b]Centaurs and more.[/b] Meet the new centaur, plus insectfolk with compound eyes, the two-headed Hydrata, catfolk and werewolves, all wearing the same outfits as everyone else.

[img]03.jpg[/img]
[b]Eagles, bats and big cats.[/b] The rebuilt bald eagle glides on spread wings, joined by rebuilt bats, lions and tigers.

[img]04.jpg[/img]
[b]Rebuilt vehicles.[/b] Motorcycles and trucks with real wheels, doors and headlights, and body styles you tune with a few sliders.

[img]05.jpg[/img]
[b]Trees in bloom.[/b] Oaks, cherry blossoms and weeping willows that change with the seasons and sway in the wind.

[img]06.jpg[/img]
[b]Sprite sheets from 3D.[/b] Export a walking character with six frames per step, or a tree that sways in eight frames, ready for your 2D maps.

[img]07.jpg[/img]
[b]Paint roads.[/b] Drag the Path tool to lay dirt roads, cobblestone or paving that follow the hills through your village.

[img]08.jpg[/img]
[b]Search everything.[/b] Type a word in the new toolbar Search to find maps, events, switches and database entries, one click away.

Also new: Reactor Features (switch off any Reactor addition when a plugin does the job), items that can't be sold, enemy stat variance and random drops, sprites you can rotate, flip and mirror from events, HDR effects, and much more.

Full notes on [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.2]GitHub[/url]. Tell us what you build!

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 12. RPG Reactor Updated to 0.99.4: Online Worlds and In-Game Character Creation
- Date: 2026-10-29 20:02 · Type: Regular Update · Cover: rpg-reactor-0-99-4-released/01.jpg
- Subtitle: Multiplayer games, character creation for players, and avatar voice
- Summary: Deploy multiplayer games with accounts, chat and persistent characters, and let players create their own characters.

```
[i]This update arrived on October 29, 2026.[/i]

Since our last update, we've added:

[img]01.jpg[/img]
[b]Online worlds.[/b] Deploy multiplayer games with accounts, chat, persistent characters and shared world state.

[img]02.jpg[/img]
[b]In-game character creation.[/b] Let players choose and customize their characters in single-player or online games.

[img]03.jpg[/img]
[b]Avatar voice.[/b] Proximity voice, with character mouths moving as players speak.

[img]04.jpg[/img]
[b]More character controls.[/b] New exercise and resting poses, adjustable body bounce, skin finishes and smoother live sliders.

[img]05.jpg[/img]
[b]More props and clothing.[/b] Refined materials and construction, medical and Wasteland props, and a seven-seat minivan with working doors.

Plus export and editor fixes: improved model previews, complete Structures editing, corrected multi-frame walking sheets and events that stay aligned while the map scrolls.

Full notes: [url=https://rpgreactor.org/docs/release-notes/0-99-4]release notes[/url] · [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.4]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 13. RPG Reactor Updated to 0.99.5: Shared Battles, Character Groups, Moving Menus
- Date: 2026-11-01 22:55 · Type: Regular Update · Cover: rpg-reactor-0-99-5-released/01.jpg
- Subtitle: Battles and parties online, whole towns from the Forge, animated menus
- Summary: Join other players' battles, form parties, generate whole groups of characters, and bring pictures and motion into your interfaces.

```
[i]This update arrived on November 1, 2026.[/i]

Since our last update, we've added:

[img]01.jpg[/img]
[b]Faster battles.[/b] Classic battles in a Battle Room are drawn the way maps are, and every battle shows its real frame rate.

[img]02.jpg[/img]
[b]Battles and parties online.[/b] Join another player's battle on any side, watch it, or challenge them to a duel. Form a party with its own chat, follow a friend and share switches.

[img]03.jpg[/img]
[b]Character Groups.[/b] Describe a town, an army or a whole people and the Forge makes every member, with sheets, battlers and portraits.

[img]04.jpg[/img]
[b]Pictures and motion in User Interfaces.[/b] Fill boxes, buttons, lists and gauges with pictures, play animation frames, and make any element float, pulse, spin, sway or fade.

[img]05.jpg[/img]
[b]Faster on weak and strong computers.[/b] Automatic quality lowers only what a computer is short of, draws at full resolution where there is room, and makes crowds and maps far lighter. F2 shows the real frame rate and the graphics device.

[b]A tidier editor.[/b] Even Database columns, pop-out windows that pin, minimize and resize from any edge, and translations in all 17 languages.

Full notes: [url=https://rpgreactor.org/docs/release-notes/0-99-5]release notes[/url] · [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.5]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 14. RPG Reactor Updated to 0.99.6: Faster Games, Your Own Server, Stacked Maps
- Date: 2026-11-16 09:26 · Type: Regular Update · Cover: rpg-reactor-0-99-6-released/01.jpg
- Subtitle: Performance, an admin page for online games, and stacked maps
- Summary: Smoother games on low-end and high-end hardware, an admin page for your online game, and maps stacked above and below each other.

```
[i]This update arrived on November 16, 2026.[/i]

Since our last update, we've added:

[img]01.jpg[/img]
[b]Improved performance and optimization.[/b] Games run faster and smoother on low-end and high-end hardware alike. Maps open without the long first freeze, battles no longer stutter, and the frame rate matches your monitor. Each computer picks its fastest graphics backend on its own, or you choose: Direct3D 11, Direct3D 11 on 12, OpenGL or Vulkan.

[img]02.jpg[/img]
[b]Run your own online game.[/b] Every online game you deploy comes with an admin page that looks like the editor: who is playing, accounts, the characters players have made, bans and settings.

[img]03.jpg[/img]
[b]Talk to your players, in 18 languages.[/b] Read the chat live and write to everyone or to one player. A player who is away reads your message the next time they play.

[img]04.jpg[/img]
[b]Your web game, straight from your server.[/b] A Web build can be one small page that shows the game from your own server, so a host's size limits no longer apply. Deploys send only the files that changed, so an update is quick.

[img]05.jpg[/img]
[b]Maps above and below.[/b] Put a map under a map and one over it: a cellar under a house, the floors of a tower, a room beneath a town. You see through the openings, and fall or climb through them with no loading screen. Ladders are climbed hand over hand, and wide ones let you move side to side.

[img]06.jpg[/img]
[b]Characters with more life.[/b] Faces talk in the message window, their mouths following the words. The battle camera swoops to whoever is acting, and a finishing blow plays in slow motion. Character Groups dress a whole town from a picture catalog and can make every member a 3D model.

[img]07.jpg[/img]
[b]Battles your way.[/b] Each troop can have its own battle mode, players choose how often the camera cuts in, and 3D characters fight Tactical battles on 2D maps.

[img]08.jpg[/img]
[b]A better editor.[/b] The Audio Player is a window of its own that stays open while you work. Music loops at its tagged loop points (contributed by Xehanort88). The Loop command counts and repeats, and a game can open with your splash screen.

Full notes: [url=https://rpgreactor.org/docs/release-notes/0-99-6]release notes[/url] · [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.6]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 15. Welcome to rpgreactor.org
- Date: 2026-11-22 15:24 · Type: News · Cover: docs/steam/art/main_capsule.png
- Subtitle: Developer docs and the full Engine API Reference in one place
- Summary: The new home of RPG Reactor's documentation, from your first plugin to the battle systems, plus a complete Engine API Reference.

```
[i]Originally posted on November 22, 2026.[/i]

[img]main_capsule.png[/img]

Welcome to the new home of RPG Reactor, the open-source RPG editor and engine. [url=https://rpgreactor.org]rpgreactor.org[/url] brings everything together in one place:
[list]
[*][url=https://rpgreactor.org/docs]Developer documentation[/url], from [url=https://rpgreactor.org/docs/getting-started]getting started[/url] and your first plugin to the battle systems
[*]A complete [url=https://rpgreactor.org/docs/api]Engine API Reference[/url], generated from the runtime source
[*]The [url=https://rpgreactor.org/docs/plugin-development/plugin-api-reference]Plugin API Reference[/url]
[*]A gallery of the editor, the Forge and the Reactor One demo
[/list]
For questions, show-and-tell and plugin help, join us on the [url=https://rpgcatalyst.com]RPG Catalyst forums[/url].

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 16. RPG Reactor Updated to 0.99.7
- Date: 2026-11-22 21:00 · Type: Regular Update · Cover: rpg-reactor-0-99-7-released/01.jpg
- Subtitle: 2D structures, pickers with previews, editor plugins and Steam features
- Summary: Build 2D structures and place them from the tile palette, set passability per side, extend the editor with plugins, and share on the Steam Workshop.

```
[i]This update arrived on November 22, 2026.[/i]

Since our last update, we've added:

[img]01.jpg[/img]
[b]Build 2D structures.[/b] Put together a house, a ship or a ruin from any mix of tilesets, pictures and videos on a plot of its own, then use it on any 2D map. Videos are placed and resized right on the plot, and the whole structure moves a tile at a time when it needs more room.

[img]02.jpg[/img]
[b]Place them from the tile palette.[/b] The new S tab shows your structures with a picture of each: click one, then click the map. Click a placed one to move it, copy it or open it for editing. Change a structure once and every map it stands on follows.

[img]03.jpg[/img]
[b]Passability your way.[/b] Mark each cell blocked, open or walk-underneath, or block just one side of it, like a fence or a ledge. The game honours it from both directions.

[img]04.jpg[/img]
[b]Pickers that show what you are choosing.[/b] Tilesets, pictures and videos are chosen from pickers with previews, not from lists of names.

[img]05.jpg[/img]
[b]Pick a place on the map itself.[/b] Transfer Player, starting positions and more open the map to click on, in 3D or from above, with search and wheel zoom, however large the map.

[img]06.jpg[/img]
[b]Editor plugins.[/b] Plugins can now change the editor itself for your project: a menu entry, a panel beside the map, a step when you save. Game plugins can be written for RPG Reactor alone, too. See the [url=https://rpgreactor.org/docs/plugin-development]plugin development guide[/url].

[img]07.jpg[/img]
[b]Our own effects, and Steam.[/b] Every battle effect and sound in the sample project is now made with RPG Reactor's own generators. Share your project, characters, props, animations, effects and sounds on the Steam Workshop, earn achievements in the editor, and give your own game Steam achievements.

[img]08.jpg[/img]
[b]Smoother and tidier.[/b] 3D maps wait behind the loading spinner until they are ready on weak graphics, then play smoothly. V-Sync is on by default, the editor moves to NW.js 0.120, and more of the editor wears its theme.

Full notes: [url=https://rpgreactor.org/docs/release-notes/0-99-7]release notes[/url] · [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.7]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 17. RPG Reactor Updated to 0.99.8.5, and Coming to Steam!
- Date: 2026-12-19 09:45 · Type: Regular Update · Cover: rpg-reactor-0-99-8-5-released/01-voiceover-studio.jpg
- Subtitle: Voices, music mixing, an icon generator, elevators, and Steam on January 21
- Summary: 522 accented voices, a music mix rack, offline pixel-art icons, walkable elevators, 3D fog and big-project organizing. On Steam January 21, 2027.

```
[i]This update arrived on December 19, 2026.[/i]

RPG Reactor is coming to Steam on January 21, 2027!

[img]01-voiceover-studio.jpg[/img]
[b]522 real accented speakers and live voice shaping.[/b] Record from your microphone with a live waveform and turn your delivery, or Text to Speech, into 522 named real speakers across 30 accents. Loop the line while you shape the Voice Map and hear it change as you go, and keep your takes in real folders.
[previewyoutube=Vwgvd3YdZNo;full][/previewyoutube]

[img]02-music-generator.jpg[/img]
[b]Mix, shape and organize your music.[/b] The Music Generator grows to 36 RPG styles, adds a Takes Organizer so no generation is lost, and a live Mix & Effects rack: Auto-Level, 3-band EQ, filters, Speed and Pitch, stereo width, seamless-looping reverb and 10 presets.

[img]03-icon-generator.jpg[/img]
[b]Draw pixel-art icons offline.[/b] The new Forge > Icon Generator makes 32×32 icons from a few words on your own computer. Flip or rotate them, then drag them into any empty slot of your project's IconSet, or save them as PNG and share them on the Workshop.

[img]04-prop-elevator.jpg[/img]
[b]Walkable 3D elevators and rigged props.[/b] The Prop Builder adds an Elevator in futuristic, modern, classic and industrial styles, with walkable cabins, button panels, lighting and animated doors. Doors, chests, drawers, cabinets, levers and fans across the catalog now come with bones and animations.

[img]06-doors-and-fog.jpg[/img]
[b]3D Map Fog, one-step doors and shaped openings.[/b] Per-map 3D fog with a live editor preview, animated doors cut in a single step in Database > 3D Models, round, square or triangular Custom Openings, any tileset tile as a 3D material, and crouching with Ctrl on 3D maps.

[img]07-database-organization.jpg[/img]
[b]Organize big projects.[/b] Sort and group Database entries, switches, variables and map events into editor-only folders, add Custom Extra Resource Pools such as Stamina or Rage, and find or replace references across the Database and every map, with a preview first.

[img]08-workshop-categories.jpg[/img]
[b]Steam Workshop by category.[/b] Browse and share projects, characters, props, animations, effects, sounds, voices, music, icons, game plugins and editor plugins, each in its own place.

Smoother 3D on laptops: up to 60 fps with vsync on Intel Iris Xe, shorter first-launch pauses, and quicker Character and Prop Builder previews.

Thanks to our contributors Xehanort88, jeltedeproft and puranjanhz32-hue for 3D Map Fog, resource pools, folders and sorting, reference tracking, Common Event Hooks, Custom Quick Events, enemy items and much more.

Full notes: [url=https://rpgreactor.org/docs/release-notes/0-99-8-5]release notes[/url] · [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.5]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 18. RPG Reactor Updated to 0.99.8.6
- Date: 2026-12-21 09:14 · Type: Major Update · Cover: rpg-reactor-0-99-8-6-released/01-assembly-builder-3d.jpg
- Subtitle: The Assembly Builder, a visual event graph, pitched roofs and the Workshop inside the editor
- Summary: Kitbash your own 3D models from 177 parts and export them as sprite sheets, see events as a graph, and browse the Workshop without leaving the editor.

```
RPG Reactor comes to Steam on January 21, 2027!

[img]01-assembly-builder-3d.jpg[/img]
[b]Build your own models in the Assembly Builder.[/b] The new Forge > 2D/3D Assembly Builder kitbashes vehicles, mechs, creatures, buildings, furniture and props from 177 mid-poly parts across 13 categories. Start from one of 16 templates or a blank canvas, nest parts into a rig of parent and child bones, add your own PBR textures, and bring in a .glb file or any saved prop or character. Image → 3D Quick Sculpt turns a picture into a shape to build with.

[img]02-assembly-builder-sprites.jpg[/img]
[b]From 3D model to animated sprite sheet in one click.[/b] Every assembly gets 10 RPG poses made for it automatically: Idle, Walk, Run, Attack, Guard, Cast, Jump, Hit, Victory and Down. Export it as a rigged 3D GLB model, or as an animated 2D sprite sheet in 8 directions, 4 directions or as a side-view battler. Share your assemblies in the new Assemblies category of the Steam Workshop.

[img]04-prop-structures-salvage.jpg[/img]
[b]Futuristic cities and wasteland salvage.[/b] The 2D/3D Prop Builder adds Buildings & Structures: 10 skyscraper types with 8 crowns, domes, curved railway and maglev tracks, pools, water pipes, dumpsters, streetlights and holo-billboards. Wasteland & Salvage grows to 18 detailed post-apocalyptic and cyberpunk props.

[img]05-event-node-editor.jpg[/img]
[b]See your events as a graph.[/b] The Visual Event Node Editor switches any event page between List View and a node graph, with colored cards, wires for branches, choices and loops, drag layout, zoom and Auto Layout. It changes nothing in the event data, so you can switch back and forth freely.

[img]06-tileset-3d-walls-roofs.jpg[/img]
[b]3D walls, pitched roofs and wall heights.[/b] Pair any wall tile with a flat or pitched roof in Database > Tilesets > 3D Shape, pair A3 and A4 tiles in one click, raise walls up to 512 tiles, and paint the height of each wall cell right on the map.

[img]07-steam-workshop-browse.jpg[/img]
[b]The Steam Workshop, inside the editor.[/b] Search, filter, subscribe to and import Workshop items without leaving RPG Reactor, and listen to Music, Sound and Voice items before you take them.

Also new: File > Recent Projects; flip and rotate buttons for the tile brush; right-click picking, copying and pasting on a single map layer; state flashes such as Frozen, and a warning flash before an enemy acts; sharper eyes, hair and skin plus 6 new Everyday garments in the Character Builder; and download progress bars in the Music Generator and Voiceover Studio.

Smoother 3D: no more random stutters while walking or crossing between maps, faster switching between large 3D maps in the editor, and much smaller hitches when flying the Shuttle across connected maps.

Thanks to our contributors Xehanort88 (state and enemy flashes, map layer picking, flip and rotate buttons, Recent Projects) and jeltedeproft (the Visual Event Node Editor).

Full notes: [url=https://rpgreactor.org/docs/release-notes/0-99-8-6]release notes[/url] · [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.6]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```

---

## 19. RPG Reactor Updated to 0.99.8.7
- Date: 2026-12-27 · Type: Regular Update · Cover: 04-assembly-builder-214-parts.jpg · Status: published 2026-12-27 18:30 PT, https://store.steampowered.com/news/app/4817110/view/268690734545112019
- Subtitle: A faster WebGPU 3D renderer, stackable screen filters, planes to fly and 214 Assembly Builder parts
- Summary: A modern, faster WebGPU renderer, 18 screen filters you can stack, pixel-precise tiles, aircraft and dogfights, and a touch-friendly editor.

```
RPG Reactor comes to Steam on January 21, 2027!

[img]01-webgpu-ironwing-airfield.jpg[/img]
[b]A modern, faster 3D renderer, and a city to try it in.[/b] 3D maps, battle rooms and the 3D map editor now run on WebGPU, for higher performance and more room for characters, effects and action on screen. 2D games run faster in this update too. Where WebGPU isn't available, RPG Reactor switches to WebGL2 by itself. See it in the Demo's new Ironwing Airfield: fly planes that need takeoff speed, stall, roll and loop, eject by parachute, and fight a 10 v 10 dogfight with wingmen at your side. Back on the ground, drive any parked car in the city with your party along for the ride.

[img]02-screen-layers-filters.jpg[/img]
[b]Give your game a look with 18 screen filters.[/b] CRT TV, VHS tape, Game Boy, PS1, Hologram, Thermal, Night vision, Underwater, Horror and more. Stack them in the new Screen Layers panel with images, video overlays and clickable interfaces, drag them into order, turn them on with switches or variables, and see it all live in the editor.

[img]03-subgrid-tile-rotation.jpg[/img]
[b]Put tiles exactly where you want them.[/b] Place tiles on the full grid, at 1/2 or 1/4 of a tile, or to the single pixel. You can also flip and rotate autotiles now, and they still join up with their neighbors.

[img]04-assembly-builder-214-parts.jpg[/img]
[b]214 parts in the Assembly Builder.[/b] Every older part has been redrawn in finer detail, and there are new aircraft, tank, truck, car and city parts to kitbash with. Your saved designs pick up the new detail automatically.

[img]05-character-builder-creatures.jpg[/img]
[b]Better creatures in the Character Builder.[/b] Horns, wings and tails now grow naturally out of the body, demons and dragons get veined leather wings, and beastfolk and animals have thicker fur.

[img]08-mobile-touch-ui.jpg[/img]
[b]Make games on a touchscreen.[/b] Turn on the new Touch UI for a quick bar, slide-over panels and pinch zoom in the editor, plus an on-screen D-pad and action buttons in your game.

[b]Smarter, livelier battles.[/b] New options you can turn on per project: Enemy Levels, enemies that think up to three turns ahead, hit animations for normal, critical, drained, absorbed and blocked hits, and animations that fit the size of their target.

Also new: Forge > MV/MZ Generator, which links your generator folders to make faces, walking sheets and battlers right in the editor; crash damage for vehicles; subtitles for 3D dialogue; saving in the background; faster battles; and native-speaker reviews of the Traditional Chinese, Russian, Korean, Thai and Indonesian translations.

Thanks to our contributors jeltedeproft, Xehanort88, puranjanhz32-hue, angting-ai, johnprox, ReuHomi, Thakonkert and Rifkiend.

Full notes: [url=https://github.com/Psychronic-Games/RPGReactor/releases/tag/v0.99.8.7]GitHub[/url]

[b]Wishlist and follow RPG Reactor on Steam[/b] to hear about every update, and Steam will let you know the day it launches.
```
