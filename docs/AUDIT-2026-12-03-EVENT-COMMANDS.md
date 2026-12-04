# Event commands audit, 2026-12-03

The first area of the pre-release audit: every event command, followed from its dialog in the editor to what the game does with it, and the Event Editor around the dialogs. Five read-only reviewers each read one slice; every finding below was then checked against the code before anything was changed.

Nothing here was tried in the running editor or game. The fixes are covered by tests (`editor/tests/event-command-audit.test.cjs` and the existing event tests).

## Fixed

**In the game (runtime 20261203.5)**

- **Remove Unit** left on "This event" in a common event no longer removes the party leader.
- **Start Battle on Map** on a troop page no longer starts a map battle under the battle screen and hangs the page.
- **A "defeat this unit" goal** that names an event which is not a unit (or was deleted) is now won by defeating everyone, where the battle could never end.
- **Open Quest Log** and **Character Creation** no longer open during a battle, which restarted the battle. Open Quest Log does nothing when quests are off.
- **Character Creation** sets its switch even when creation is off, so the event that tests it is not misled.
- **Get Off Reactor Vehicle** now gets the party off the boat, ship or airship too (Get On could board them, Get Off could not leave them).
- **Play Model Animation:** after an animation that stays posed ("Gear up", "Doors open"), the next one plays. Before, nothing ever played on that model again.
- **Scoped Wait, "Last action":** no longer waits the full 60 seconds because some prop on the map has a repeating animation.
- **Play 3D Effect:** an effect asked for where no model could play it no longer goes off later, on the next map, on another model.
- **Transform Light:** a second command on the same light keeps what the first one set (colour, then intensity, used to lose the colour).
- **Change Tileset** naming a deleted tileset does nothing, where it stopped the game with an error.

**In the editor**

- **Made loops** ("a number of times", "while a variable", "for each value"): a command can no longer be added among the rows the loop is built from, where it ran one time too many or broke the loop; and the exit check of a "while a variable" loop can no longer be deleted on its own, which left a loop that never ends.
- **Show Choices:** clearing a middle choice no longer hands its commands to the next choice and deletes that one's own.
- **Conditional Branch:** unticking Else asks before deleting the commands under it (map events; see 22).
- **Control Switches / Control Variables:** the range's second number can be typed normally (typing 35 after a start of 20 gave 205). Random takes its two numbers in either order.
- **Get Location Info:** switching to Variable no longer saves variable 0 (the game then read tile 0, 0).
- **Battle Processing:** a troop number with no troop behind it is shown as missing, where the list showed troop 1 and saved another.
- **Set Event Location** no longer shows values left over from the last command edited.
- **Show Battle Animation:** the enemy list is greyed out while Entire Troop is ticked.
- **Movement route:** double-clicking Set Height opens its own box, not the raw script.
- **Command list text** shows a stored 0 as 0 (weather, wait, tint, shake, picture moves said 60 frames), a missing Wait as no wait, and Select Item with no type as a key item, all as the game treats them. Change Battle Mode's reset line says the map goes back to its own mode, which is what happens.
- **Light commands:** with Reset ticked, Duration and Wait are greyed out and the list no longer shows frames (the game resets at once).
- **Play 3D Effect** lists only the effects the game will play by name. **Change 3D Camera** keeps an event that is not on the open map. **Quest Objective / Reward** keeps a number the quest no longer has, where reopening changed it to All. **Get On Reactor Vehicle** greys out its two options for the boat, ship and airship.
- **Event Editor:** a model's turn keeps its decimals (22.5 became 23 on the next save); folded blocks stay folded after an edit above them; double-clicking If Win / If Escape / If Lose under Start Battle on Map opens that command; copy, cut and paste work with Caps Lock on; the Inn quick event has the empty rows to add commands to.

## Decided by the owner, 2026-12-03 (runtime 20261203.6)

All done as recommended, except 17 and 18, which stay as they are.

1. **Switch and variable numbers past the maximum:** when an event that names one is stored, the editor offers to raise the maximum.
2. **A goal's "Shown as" text** is what the player sees as the goal (battle menu, the "New goal" banner, the HUD line). Blank keeps the game's own wording.
3. **Spawn Unit** stores the floor of the tile picked on the map, and has a Height field beside the tile.
4. **Transfer Player** has a Direct / Variables choice, with three variable fields.
5. **Get Location Info** has a third choice, Character.
6. **Troop pages** no longer offer the eleven commands that only act on the map.
7. **The 3D commands** all offer followers and the map's props as targets.
8. **Switch Light:** the last command wins; a tag switched after one of its lights takes that light with it.
9. **Change 3D Camera:** a pitch the command gives is used, whatever the mouse did before.
10. **A video with Loop off** is removed when it ends.
11. **Play Model Animation** on something with no model queues nothing and does not wait.
12. **Transform 3D Model** moves, turns and sizes a model drawn flat on a 2D map. Written from the code; not seen running.
13. **The eleven Reactor commands** read as a line each in the command list.
14. **Paste Page** asks before replacing a page that has commands.
15. **The Event Model card:** a model moved with it while the Event Editor is open stays where it was put on OK.
16. **Culling Distance** says its unit: tiles from the camera on a 3D map, pixels past the screen edge on a 2D one.
17. *(Left.)* Battle Sequence Skip, Battle Room Camera and Set Vehicle Location's heading stay for scripts and plugins.
18. *(Left.)* The page settings our RPG Maker 2000/2003 and XP importers write (translucent, spin, timing, fixed graphic, legacy item) stay unshown. MV/MZ projects never have them.

## Left to do, no decision needed

19. **About ten dialogs show the first entry when the stored one was deleted** (Change State, Skill, Class, Name, Nickname, Profile, Equipment, Tileset, Enemy Transform, Shop). OK keeps the deleted number, so nothing is lost, but the dialog misleads. Each needs a "(Missing)" choice.
20. **Some dialogs share element ids**, so clicking a label can tick a box in another, hidden dialog (Change Weapons / Armors "Include equipment"; Change HP and others once opened from both a map event and a common event).
21. **Dead code to delete:** `LoopEditor.buildLoop` / `parseLoop`, `RRMessageBoxes.collectOne` / `sameHeader`, the old branches of `MessageCommandEditor.show`, `SetMovementRouteEditor._labeledRange`, `acceptsCommand` in the three picture editors, `MediaSurfaceEditor.parseCommand` / `buildCommand` / `discoverMovies`, `EventEditor._eventSize`, `EventCollapsePreferences.clearProject`, the `VideoSurfaceEditor.js` shim, two unreachable branches in `EventCommandList.js`. Several are used only by tests.
22. **The Common Event and Troop editors have their own copies of the command wiring.** The parts read matched, but not all of it was read; the new Else question is in map events only.

## Reported but not confirmed

Not checked against both ends; listed so they are not lost.

- Conditional Branch "Vehicle" lists only boat, ship and airship, not vehicles from the Vehicles page.
- A Show Text with no text may leave its face and name for a following Show Choices.
- Spawn Unit for a deleted enemy may leave an invisible, blocking event.
- Follower Orders "Go to a tile" with Wait, when the tile cannot be reached.
- Change Enemy Equipment / Items list 8 enemy slots outside a troop page; a map battle can have more.
- Priority "Above characters (sorted by Y)" in 3D.
- Lights with no name in the map file are not offered by the light commands.
- Tint, Flash, Shake and Rotate number boxes do not limit typed values.
