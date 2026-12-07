# RPG Reactor 0.99.8.3

## Highlights

A rebuilt Sound Effect Generator, a 3D Models page that animates parts with a click and undoes every change, long coats and robes that swing as characters move, new button behaviors for your own menus, and an Effekseer preview you can pause and scrub. Saves now survive a crash, every event command and Database page was checked through to the game, and flying, riding and map borders are smoother.

## Pictures

![Your own title screen](../media/releases/0.99.8.3/01-title-screen.jpg)

A title screen built in User Interfaces: a Discord logo fitted inside its box and an Exit Game button that closes the game.

![Sound Effect Generator, rebuilt](../media/releases/0.99.8.3/02-sound-effect-generator.jpg)

146 sounds to start from, up to four layers, seamless loops, and a picture of the tone over time beside the waveform.

![3D Models](../media/releases/0.99.8.3/03-3d-models.jpg)

Animate a part with a click, place effects that follow it, and undo every change. The monitor arm from the Demo's reactor room.

![New button behaviors](../media/releases/0.99.8.3/04-user-interfaces.jpg)

Exit Game, Open link, Play sound, Show or hide a node and Copy to clipboard, and a font for every text chosen from your fonts folder.

![Scrub through an Effekseer effect](../media/releases/0.99.8.3/05-effekseer-scrubber.jpg)

Pause the preview, step a frame at a time or drag to any frame; the marks are the animation's sound and flash timings. Thanks to Xehanort88.

![Flying up out of the Lake](../media/releases/0.99.8.3/06-flying-up.jpg)

The Shuttle climbs into the sky above the Lake, the Pass and its road down in the valley below.

## New
- **3D Models shows what Character Builder models cost:** their triangles, draw calls and textures, where it said the cost could not be read.
- **Lighter characters at a distance:** characters made in the Character Builder (their bodies, faces and hair) are drawn with fewer triangles when they are small on screen, and the soft second layer of their hair is left out far away. A street of villagers draws about half the triangles it did, with no difference to see.
- **Dress As › From Model** lists models rigged in Database › 3D Models (Carol, Jolt, Max and others were missing), and its search box matches the editor's theme. A whole taken outfit replaces the character's clothing; taking only some parts (boots, gloves, sleeves, trousers) puts them on over it. An outfit you discard no longer stays in the gallery.
- **Rigged models stand naturally:** a model rigged in Database › 3D Models that has no idle animation of its own now stands with its arms at its sides, breathing, instead of holding the pose it was modelled in with its arms out.
- **Sound Effect Generator, rebuilt:**
  - **146 sounds to start from in 13 sections**, with a search: Interface, Pickups & Rewards, Combat, Weapons & Sci-Fi, Magic, Movement, Doors & Machines, Vehicles, Nature & Ambience, Creatures & Voices, Alarms & Signals, Instruments. Vehicles has 21: engines idling, starting, revving and shutting down, a horn, tire screech, a truck, a boat, a helicopter, a propeller plane, a train, a hover engine, and a spaceship's engine, takeoff, landing, thrusters and warp.
  - **Layers:** a sound can be up to four sounds played together, each starting when you choose (a landing is a roar, a falling whine and a thud). ＋ beside any sound in the list adds it as a layer.
  - **Loops:** tick Loop to bake a seamless loop for an engine, wind, rain or a hum, and use the Rev slider to hear it sped up and slowed down the way a vehicle plays its engine.
  - **Easier to shape:** the sound plays each time you finish a change; Quick Shape buttons say what they do (Shorter, Longer, Darker, Brighter, Punchier, Grittier, Roomier…); you can drag the dots on the Envelope, Pitch and Filter pictures; every slider says what each end sounds like, and the ones that do nothing for the current sound are greyed out; Make variations gives eight sounds near yours to listen to and take; Undo and Redo.
  - **New ways to make a sound:** FM (bells, metal, engines, robots), white, pink and brown noise, echo, bit crush, tremolo shapes, and Square Duty now changes the tone.
  - **Tone over time:** a picture of which pitches are loud at each moment, beside the waveform, with a line that follows the playback.
  - **End Level:** a sound can stop short at a loudness you choose instead of always fading to silence; drag the envelope's last dot up.
  - Slider values are larger and can be typed. Sliders for times and pitches give fine control at the low end. Every sound starts at full volume, bakes at the loudness its Volume slider asks for and never clips; Randomize leaves Volume where you set it. OGG is the default format. Section headers match the rest of the app.
- **Audio Player:** type part of a name in the new search box and the list narrows to the tracks that match, in whichever tab you are on. Its tabs now match the rest of the editor.
- **Event commands, more.** Transfer Player can read its map and position from variables, and Get Location Info can look where a character stands. A battle goal shows the wording you typed. Spawn Unit can stand a unit on an upper floor. The 3D commands all offer followers and props. A light switched by its tag follows the last command. A video that does not loop goes away when it ends. Paste Page asks first. The editor offers to raise the number of switches or variables when an event uses one past it.
- **Interfaces and models, more.** A Quests button on the stock main menu, and a Quest Log scene for any button. Stock interfaces' words follow the Terms page. Copying a motion copies all its parts. A Spin's Speed and Per tile add. New controls: an effect's "Hide when seen from behind", a swing's Phase, a video's Volume.
- **Battles on the map, more.** Your own Victory screen shows after a battle on the map. Magic Reflection works in every mode and Counter Attack in Tactical. Confused units attack the side their state names. A one-turn stun costs one turn whichever side applies it. Enemy Appear brings in troop members marked Appear Halfway. In Action, Support members heal and revive, idle members follow the leader, a sealed or costly attack is refused, a dodge pressed while walking hops, and a gamepad can use the hotbar. Look speed and Invert look are on the Controls page.
- **Vehicles, more.** A flying craft levels and hovers during a message and arrives facing the way a transfer says. Large craft collide with their whole body in both flying modes, stop under roofs, and land wherever the whole body fits. A craft destroyed outside a battle ends the game. An enemy craft holds off after a dogfight until you fly clear. A parked vehicle follows a start moved in the editor.
- **Lights and buildings.** A torch attached to a character sits on them in 3D, and a light lands where you click. 2D maps show lights in the editor as the game draws them. New light options: Show the source and Turn with the carrier; a Wind Gust slider for grass. Counters, ladders, bushes and damage floors work inside placed 2D buildings.
- **Heavy 3D models made light.** Optimize has a new choice, Rebuild with a new texture, for models the other choices could barely reduce (most generated and scanned models): it cuts them to about a tenth of their triangles and repaints their picture so they look the same in play. The Demo's two heaviest props are rebuilt this way: on a laptop with integrated graphics its first room draws about a third more pictures a second at Medium. The 3D Models page also says what a heavy model costs of a frame.
- **Fill holes in a 3D model.** Optimize, and importing a model, have a new choice, Fill holes in the mesh: each gap where a generated model's surface is missing gets a patch in the colour beside it. With "Do not reduce" it is the only change.
- **3D Models: an activity log.** Saves, repairs and optimizations are listed at the foot of the page, each result with its numbers on lines of their own, and can be scrolled back through.
- **3D Models: Undo, and Cancel that means it.** Every change the page saves can be undone and redone (Ctrl+Z, Ctrl+Y, or the buttons over the activity log, which say what they will undo), and the Database's Cancel now puts each model back as it was when the Database opened.
- **Effects follow what they sit on.** An effect's Follows is a box: ticked, it moves with the part under it (a screen on a swinging arm), wherever you put it, with no placing again. A new effect starts on the model where you are looking.
- **3D Models: animating a part.** Click a part (or press + under Animations) and choose Swing, Spin, Bob or Poses; it is made at once and every change is saved as you make it, with no Save buttons. The pivot is a yellow dot to drag, snapping to the part's centre, top, bottom and sides. A new part asks for its name, the rest of a carved model is called "Rest of the model", and the effect type for Database animations is called "Particle effect".
- **3D Models: choosing a part's triangles.** Besides the box, a Circle and a Lasso: drag the lasso round, or click its corners one at a time. Changing an animation's Type now sticks, and an effect placed on a part before that part was carved follows it.
- **Motion editor: motions start at rest, and end as you choose.** A motion that plays once begins with a Rest card and the time it takes to reach the first pose, so it moves into the pose instead of starting there and going back. **Then** chooses its end: back to rest, or stay in the last pose (an arm extending, a door opening). Every step's seconds can be typed straight onto its card.
- **Replacing a model's file keeps it on your maps.** A model is its folder: put a new file in it (another format or another name) and everything placed with that model shows the new one, in the editor and the game.
- **Simpler model folders.** Each 3D model is one folder under `3d/` with its model file, pictures and settings side by side; the `source` and `textures` folders inside are gone. Older projects keep working as they are.
- **The whole motion library in 3D Models.** The Animations list shows every library motion by group: add one with a click, or all of them at once.
- **3D Models shows a model in its own light.** It no longer takes the light of the map open in the editor, so a dark room no longer darkens the preview.
- **Toe markers for rigs.** Mark the ball of each foot and walking and running feet stay straight instead of turning out. Auto-place finds them.
- **A tidier Rig panel**, at the top left of the preview, away from the model.
- **Converting a model to GLB works with "Do not reduce"**, keeps its rig (bound again to the new mesh for you), and keeps its normals, normal map and roughness.
- **Long coats, skirts and robes swing.** Save rig finds clothing that hangs from the hips and gives it chains that sway as the character moves, blow in the map's wind and stay outside the legs. Carol's and Fleagus's coats in the Demo use it.
- **Better automatic rig weights.** A hand no longer drags the coat beside it; the rig measures through the body, not through the air.
- **User Interfaces: Exit Game** is a new button behavior that closes the game.
- **User Interfaces: Open link** is a new button behavior that opens a web page in the player's browser, such as your Discord invite or store page.
- **User Interfaces: Play sound** and **Show or hide a node** are new button behaviors: play a sound effect or change the music, and make tabs and panels that open and close.
- **User Interfaces: Copy to clipboard** is a new button behavior: a friend code or an invite link the player can paste, with text codes like \V[1].
- **User Interfaces: choose a font** for text, buttons and lists from your project's fonts folder; the game font is the default, and the editor's preview now draws with it.
- **Effekseer preview: pause and scrub.** On Database › Animations, an Effekseer animation's preview can pause, step a frame at a time and be dragged to any frame, with its sound and flash timings marked along the bar; the frame number shown is the one SE & Flash Timings takes, and **+ Add** starts at it. Thanks to Xehanort88.
- **HDR effects: a finer bloom on request.** An HDR effect's settings can ask for `bloom.downsample: "high"`, so thin bright rays stay thin instead of blooming into thick bands. Thanks to Xehanort88.

## Fixes
- **Number keys in plugins:** a plugin that listens for the number keys (Sang Hendrix's Action Combat: 9 for its debug view, 1 to 3 for its skill slots) now sees each press.
- **The browser editor updates at once:** after a new version is put on a web server, a browser that had opened the editor before uses the new version straight away instead of its old copies of the page, the maps and the database (the 0.99.8.2 Shuttle was missing in such a browser).
- **The browser editor's zip extracts whole:** a web panel's Extract that stops partway through the large web zip no longer leaves out the editor's styles, scripts and pictures.
- **Pop-out windows:** a preview in the Database or another pop-out window keeps playing while it covers the editor. Pop-out windows no longer stay above other programs when you switch away from RPG Reactor, and they minimize and come back with the editor. Thanks to Xehanort88.
- **3D battles:** skinned characters no longer fill the console with a texture unit warning at every frame, and draw a little more efficiently. Thanks to Xehanort88.
- **A cleaner console:** a game that does not use Steam no longer shows a "Failed to load resource" error for its Steam settings file when it starts.
- **Tactical battles, choosing a facing:** the arrow keys, W A S D and the mouse now turn the unit at the end of its turn, and Enter or a click ends it (they did nothing there, which left the battle waiting). A gold arrow on the ground shows which way the unit will face.
- **Flying vehicles collide with their whole body:** a large craft such as the Shuttle no longer flies its nose or sides through houses, towers or other things taller than it flies; it stops against them and can back away.
- **Tactical battles begun in the air:** a craft whose body was inside a building when the battle began is moved to the nearest place it fits, instead of being stuck in the wall.
- **Doors:** a door inside a building no longer opens when someone walks by outside the building.
- **Saves that survive a crash:** a save is written whole before it replaces the last one, and the previous save is kept beside it and loaded if the newer one was damaged. Saves missing from the save list come back at the next start.
- **Web games keep their own saves:** each new project gets its own Game ID, so two games made from the same template no longer share save slots in a browser.
- **What a load brings back:** the floor you stood on (a roof, a bridge, an upper storey) after the game was updated; animations, held poses and lights that events set going on models; each map's own ambient light and changed lights; the cells units stood on in a battle; wrecked vehicles, which lie wrecked and get up when the battle is won.
- **The editor saves everything with Ctrl+S and Playtest:** the plugin list and unsaved 3D Models work included. A damaged 3D map file no longer stops the whole project saving, and the message names it; so does the message for a database file that cannot be read.
- **Building:** an effect's HDR look ships with it when unused files are left out; builds no longer copy the whole project into the system's temporary folder; plugins added in the Plugin Manager get every parameter; the error screen names the plugin file that stopped the game.
- **Repeat on a motion that stays at its end:** a placed model whose motion is set to stay at its end now plays it forward and then in reverse at the same speed, again and again, when Repeat is ticked, instead of playing it once.
- **No more walking into models:** a placed model that is a closed shell (a console, a cabinet, a crate) is solid all the way through, so you can no longer walk into it from behind, and a model placed between grid lines blocks evenly on every side.
- **Event commands, checked end to end.** Every event command was followed from its dialog to the game, and about forty joins that were wrong are fixed. In the game: Remove Unit, Start Battle on Map, battle goals, Open Quest Log, Character Creation, Get Off Vehicle, Play Model Animation after a pose that stays, Scoped Wait, Play 3D Effect, Transform Light and Change Tileset. In the editor: loops made by the Loop dialog can no longer be broken by adding or deleting a row, Show Choices keeps each choice's commands, unticking Else asks first, and the command list shows what the game will really do.
- **Database, checked end to end.** Every Database page was followed to the game. The serious ones: opening another project with the Database window open could write one project's database into the other; editing a later Show Text box in a common event deleted the commands after it; the Delete key cleared records without asking. Also fixed: Special Effect: Escape, items with no target and enemy attack animations in battles on the map; records that point at something deleted now say "(Missing)" where they showed the first entry; traits keep the decimals of a percent; Switches & Variables finds uses in movement routes and Reactor's own commands.
- **Database, more.** The newer skill scopes (One Ally or Enemy, All Allies but User and the others) work in battles on the map. An animation's flashes, Hide Target and offset play in a Battle Room and in battles on the map. Changing an equipment slot layout moves every actor's starting equipment with it. Tileset 3D shapes are kept until OK or Apply, and Cancel discards them. The Database asks before an undo or a paste that would take other records with it. Enable Message Skip works. A common event can have no trigger switch. The Tilesets page has a Note box, and the Battles card two new options.
- **3D Models and User Interfaces, checked end to end.** 3D Models: a pose keeps its keyframes through an undo; Repeat is saved for clips; a library motion can be switched to the model's own clip; deleting a part takes its animations with it. User Interfaces: a Load interface lists the autosave and starts an online game as the stock screen does; Skip Title Screen holds on the way back to the title; a title interface opens on Continue when there is a save; "All items" lists no hidden items; a reference to something deleted says "(Missing)".
- **Battles and vehicles, checked end to end.** Action: the player no longer slides across the map when hit while moving; a battle started by an event no longer runs double speed with the fire button held, and you can jump in it; Guard counts Guard Effect. Tactical: no facing prompt after the winning blow; enemies use their weapon's reach and their items; damage floors no longer hurt the whole party for the leader's steps. Every map battle: a win stays a win when its page moves the party on; the battle's own troop names its music. Battle screen: a sequence's Defeat Battler makes the enemy fall; a script error in a sequence no longer swallows the skill. Vehicles: no getting out mid-dogfight; Gather Followers no longer hangs with followers on their own vehicles; a vehicle's states wear off.
- **Maps, checked end to end.** In a built game, 3D props no longer slide onto the grid after Continue, and they play their animations on every map. Change Tileset updates a 3D map at once. Resizing a map from the top or left moves placed buildings and the links to neighbouring maps and floors with it. Painting the same tile twice no longer pushes out the tiles beneath. Moving a stamped building keeps event commands pointed at its models and doors. Map Properties no longer resets the floor's tint.
- **Vehicles, seen in play.** A label now says which key boards or leaves a vehicle, and why a landing was refused. Flying craft are stopped by trees, rocks and other placed models. Support party members heal before the first blow.
- **An effect on a model no longer flashes beside it.** On machines where automatic quality changes often, an effect such as the Demo's reactor core could show a short way off for a moment and snap back. Looping effects also stopped asking the graphics card for a read-back every time they start over, which caused small hitches on integrated graphics.
- **System 2.** Choosing a Graphics Backend no longer changes the width of the other Advanced Settings fields.
- **FBX models.** An FBX that carries its pictures inside the file, as Meshy exports do, showed as a black shape. It now shows its texture, shades smoothly with its own normals, and uses its normal, roughness and metal maps.
- **3D Models: an effect's handles work.** The arrows, rings and size handles on an effect in the preview can be grabbed and dragged again, as can the effect itself. The card's Effect, Offset, Rotate and Scale tabs now look like the app's other tabs.
- **FBX and OBJ models draw both sides**, so a coat, cape or leaf no longer vanishes when seen from behind.
- **Clothing stays outside the body.** Coat and robe tails keep clear of the legs, hips and feet as characters run, kneel and sit.
- **A model converted to GLB shows straight away** when you click it again in 3D Models.
- **Clothing stays outside the body in every pose**, all of it rather than only the points it swings on, and lies on the floor instead of sinking through it.
- **Clothing draws over anything that pokes a little way through it**, so a boot or a knee no longer shows through a coat.
- **A lined coat's lining stays inside**, and the body under clothing is hidden only where the clothing really covers it.
- **Clothing floats in water**, trailing behind a swimmer instead of bunching up.
- **Coats ride on the legs**, following a kick, so a swimmer's legs stay under the coat.
- **The Hamstring Stretch motion works on rigged models**, not only on Character Builder characters.
- **A rigged character's back follows the chest**, not the arms, when the model's coat is open: no more hump when a character in a long coat runs.
- **A rider's coat hangs over the legs on a vehicle** instead of the legs passing through it.
- **No more phantom vehicles**: a vehicle parked on one map no longer shows up floating on the maps next to it.
- **Flying over a map border is smoother**: the shuttle no longer stops for a moment at the border.
- **Flying up into the sky**, the neighboring maps stay down on the ground instead of showing up high in the distance.
- **User Interfaces: the Add Node menu** matches the editor's theme.
- **Effekseer preview: Align to Bottom and the offset.** The preview now puts an Effekseer effect where the game does: on the target's middle, or its feet with Align to Bottom, moved by the offset in screen pixels. Thanks to Xehanort88.
- **User Interfaces: pictures fit their box.** A new Image fits its picture inside its box, and a picture larger than the box chosen for an image at Actual size is fitted, instead of showing only its top-left corner.
