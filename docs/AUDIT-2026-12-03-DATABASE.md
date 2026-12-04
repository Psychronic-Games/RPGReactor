# Database audit, 2026-12-03

The second area of the pre-release audit: every Database page, each field followed to where the game reads it, and the Database window itself (loading, saving, Cancel, copy and paste, Change Maximum). Six read-only reviewers each read one slice; each finding was checked against the code before anything was changed.

Part two, the 3D Models page and the User Interfaces page, is at the end of this page.

Nothing here was tried in the running editor or game. The fixes are covered by `editor/tests/database-audit.test.cjs` and the existing Database tests.

## Fixed

**Data loss**

- **Opening another project while the Database window was open.** Pressing Cancel in the Database afterwards put the first project's whole database into the second, and the next save wrote it into the second project's files. The Database now closes when the project changes, and never puts back a copy taken from other data.
- **Common events: editing the second or later box of a run of Show Text boxes** deleted the commands after the run and doubled the first box.
- **The Delete key on a record list** cleared the selected records with no question (a whole list after Select All). It now asks, as the Delete button does.
- **Tilesets:** copy, paste, duplicate and clear now carry all of a tileset's 3D data (objects, roofs, stand-ins), not only its per-tile shapes. Lowering the maximum removes the 3D data of the tilesets it removes, so a tileset made at that number later does not inherit it.
- **A record list whose file was missing:** New made record 0, which the game can never reach.

**Common Event and Troop pages (the fixes the map Event Editor got earlier today)**

- Unticking Else asks before deleting the commands under it; ticking Else adds the empty row to type into.
- The exit check of a made loop no longer opens as an ordinary condition.
- A Set Movement Route added to a common event shows its steps at once.
- Troop pages no longer offer Set Movement Route, Show Balloon Icon or Battle Processing, which do nothing or break in a battle.
- A troop page's Conditions dialog keeps an enemy place or actor that no longer exists, where OK moved the condition to the first one.

**Records that point at something deleted**

- An actor's class, a class's learnable skill, and a trait's state, skill or type are shown as "(Missing)" when they are gone. Before, the list showed the first entry, and for traits and learnable skills any small edit then saved that first entry.
- In the game, an actor whose class was deleted takes the first class, where the game stopped with an error.

**In the game (runtime 20261203.7)**

- **Special Effect: Escape** in a battle on the map takes the unit out of the battle. Before, the unit stood on the map for the rest of the fight, neither alive nor defeated.
- **A skill or item with no target** (Scope: None) in an Action battle is used without needing an enemy in reach, and no longer lands on that enemy.
- **Enemies' "Normal Attack" animation** in battles on the map is the enemy's own Attack Animation, where every enemy played Animation 1.
- **"All Allies but User"** used from a Reactor menu no longer lands on the user.
- **Action sequences:** a Common Event step whose event was deleted is skipped, where it cancelled the whole action and the hit never landed.
- **Vehicle guns** read a weapon's range from its note tag too, as its card shows it.
- **EXP curve** with Acceleration B at 0 no longer divides by zero. The slider's minimum is 1.
- The Tactical AI no longer treats "Add State: Normal Attack" as an instant kill when choosing what to do.

**In the editor**

- **Traits** keep the decimals of a percent (0.5% showed as 1% and was then saved as 1%).
- **Switches & Variables "Used in"** now finds uses in movement routes, Battle Processing by variable, script operands and Reactor's own commands. Lowering the maximum says how many of the removed numbers events still use.
- **Action Sequences:** a new Apply Action Effect step lands on the targets (it defaulted to the attacker); the step list names the real group.
- **Animations:** pasting a sound-only timing into an Effekseer animation no longer adds a flash; a cell's scale can be 0; the preview shows screen flashes and Hide Target as such.
- **Skills and Items:** the Element field counts a multi-element note tag only when the plugin that reads it is on. The hint for Scope: None says what happens.
- **Terms:** an empty field says "(empty)", since the game shows nothing for it (it said "(default)").
- **Character Creation** keeps a ticked actor on its list after the actor's name is cleared.
- **A class added by raising the maximum** has the standard equipment slots, like a new class.

## Decided by the owner, 2026-12-03 (runtime 20261203.8)

All done as recommended except 15. None of it has been seen in the running editor or game.

1. **Title and Main Menu.** While the title screen or main menu is a User Interface, the Title Screen card (System 1), the Menu Commands ticks (System 2) and the command words only those screens show (Terms) are greyed, with a line naming the interface and a link to it. Item, Skill and Game End stay editable: battles still use those words.
2. **Troop pages in battles on the map:** an enemy number in a troop page's commands is that troop's own member, as the page shows it; "entire troop" is that troop only. A hidden or removed member does not shift the others.
3. **The newer scopes in battles on the map** (One Ally or Enemy, One Enemy or Ally, All Allies or All Enemies, All Allies but User, the random any-side ones) land on who the battle screen lets them land on, in Tactical and in Action, with range defaults taken from the nearest stock scope. In Tactical the random ones land on everyone in the area, as Tactical already treats "random enemies".
4. **A change on the map while the Database has unapplied edits** (a start position, a facing) writes only that change. Two other outside writes still save the whole System file: adding a music sequence from outside the Database, and changing the switch or variable maximum.
5. **Ctrl+Z on a Database list** asks first when records on the page were edited after the step being undone.
6. **Pasting several rows on a searched list** names the numbers that will be replaced and asks. A paste that does not fit says so (it said the clipboard was not compatible).
7. **Tileset 3D shapes** are saved on OK and Apply, and Cancel discards them. The open 3D map still follows each edit, Cancel and undo. A playtest saves them, as it saves every unapplied Database edit.
8. **Equipment slot layouts:** changing a layout, or which layout a class or actor uses, moves the starting equipment of every actor, vehicle and battle-test member with its slots. Not covered: a Slot Type trait deleted or pasted on the Vehicles page, and turning the Equipment Slot Layouts feature on or off.
9. **Animations in a Battle Room and in battles on the map:** target flash, screen flash, Hide Target, offset and the centre-of-screen and centre-of-targets settings are played. Drawing code written from reading; it needs a look in a running game.
10. **Enable Message Skip** now does what the stock option does: a key press ends a pause written into a message. (The audit described it wrongly as stopping held-key fast-forward.)
11. **Reactor Features that are off:** with On-Map Battles off, the Battles card's mode and on-map rows are greyed with the reason, and the on-map battle commands are not offered; with Quests off, the quest commands are not offered.
12. **Quest objectives and rewards:** moving or removing a row that event commands name (in common events, troops and the open map) asks first.
13. **The Targeting card and Speed** say which battles read them: area, minimum range and height reach are Tactical only; Speed is the battle screen's turn order.
14. **Tileset tab B's first tile** takes no flags but its star; a stored flag there is cleared when the tileset is opened.
15. *(Not done.)* Bush on autotiles. The stock tilesets are not consistent: 6 kinds leave the edge shapes clear and 15 set all of them, including every water kind. There is no single stock rule to copy.
16. **Common event trigger switch:** 0 is allowed and means no switch; a switch past the maximum (here and in a troop page's conditions) offers the higher maximum.
17. **Paste** goes after the selection in map events too, as in common events and troop pages.
18. **A class with its own EXP table** (imported projects) shows the table in the EXP Curve dialog, with "Use the formula instead".
19. **Two new ticks on the Battles card:** Show control hints, and Cinematics can be skipped.
20. **The Tilesets page has a Note box.**

## Left to do, no decision needed

21. **"Referenced by" misses some places** that name a record (an enemy's skill condition on a state, Control Variables reading an item count, User Interface buttons, a vehicle's class, Start Battle on Map's troop), so it can say nothing uses a record that is in use.
22. **Previews that differ from the game:** the Effekseer preview's offset is about three times too far and upside down for Y, does not play on the target and ignores Align Bottom; the sequence preview's "Weapon Attack" animation follows a different rule from the game; a sequence's Show Animation offset and scale are ignored in map battles.
23. **Double-clicking a When, Else or If Win row** in a common event or troop page does nothing, where the map editor opens the command it belongs to.
24. **Several pages write small defaults into the System file just by being opened**, so Cancel asks about changes nobody made (System 2, the Title dialog, Types, Terms, Music Sequences).
25. **Smaller mismatches:** a sealed slot hides its starting equipment; the editor and game decide Dual Wield slightly differently; Generate Curve rewrites a short curve on opening; class slot note tags are read without their plugin; Pictures Limit accepts numbers under 100 that the game ignores; sequence Picture steps set to Move show fields the game ignores.
26. **Dead code to delete:** the Database's status messages go nowhere (22 call sites); `copyListEntry`, `pasteListEntry`, `DatabaseManager.deleteEntry`, `getUserInterface`, `hasMusicSequences`, `DatabaseSystem1Editor.openBattles`, `RREquipSlots.cleanLayout`, `ActionElements.isNormalAttack`, an unreachable branch of the curve dialog.

## Reported but not confirmed

- Records whose id differs from their place in the file (hand-edited data) would open and clear the wrong slot.
- Counter Attack and Magic Reflection look absent from battles on the map.
- The Action hotbar takes the first 8 skills, then items; an actor with 8 skills may never see an item.
- Changing the Game ID may orphan existing saves.
- Cancelling the Battle Test dialog still stores the test party.
- A quest reward's amount accepts a negative number.
- Removing animation frames leaves timings on their old frame numbers.

## Part two: the 3D Models page and the User Interfaces page

Two more read-only reviewers, one page each, the same way. Fixed in runtime 20261203.9; tests in `editor/tests/database-audit-part2.test.cjs`. Nothing was tried in the running editor or game.

### Fixed: 3D Models

- **A pose's keyframes and its Repeat** were lost by Ctrl+Z, or by clicking another part and back; the next "Update animation" then removed them from the model's file.
- **Repeat on a clip, swing, spin or bob** was never saved: it looped in the preview and played once in the game. The Repeat row for a clip played while jumping could never appear.
- **A Motion-library animation could not be switched to one of the file's own clips**: the game went on playing the library motion.
- **Adding a library motion in place of another** while an animation was open on the card made "Update animation" overwrite a different animation.
- **Deleting a part** left its animations and its pivot behind; the next part made took the same name and inherited them.

### Fixed: User Interfaces

- **A Load interface** now lists the autosave when autosave is on (it kept the setting from the day the record was made), and a load through it starts an online game's connection and fades the map in, as the stock Load screen does.
- **Skip Title Screen** holds on the way back to the title (Game End, a game over) when the title is an interface.
- **A title interface** opens on Continue when there is a save, has a black screen behind it (the last map showed through), and is not swapped for the stock title by Esc.
- **An inventory list set to "All items"** no longer shows Hidden Item A and B.
- **A reference to something deleted** (an interface, a common event, an actor, a skill type) is shown as "(Missing)". Before, the list showed its first entry, and the next edit of any field saved that entry.
- **"Add from capture"** keeps what New Game, Continue, To Title and Formation do (they became buttons that did nothing, or lost what the stock ones do).
- **Switching a Battle Window between Actor Command and Party Command** clears the rows made for the other one.
- **Changing Presentation** is a step Undo takes back, with the screens the record stood in for.

### Decided by the owner, 2026-12-03 (runtime 20261203.10)

All twelve done as recommended. None has been seen in the running editor or game.

21. **Quests in the main menu.** A button can open the Quest Log, and the stock Main Menu interface has a Quests button after Formation when quests are on and "Show in the main menu" is ticked. A stored stock menu gains it once. The button is only built while quests show: turned off later, it hides and leaves an empty row.
22. **A record a screen uses** shows what the game will do: a role System points at that the record cannot fill is marked, with the notice and a button to make it so. Pasting a screen over a bound record carries the roles onto it.
23. **Controls on a map overlay or battle HUD:** the page says they cannot be used there and greys their Action, Sound and Navigation fields. This holds for every presentation but a full-screen one.
24. **Playtest on the User Interfaces page** is an Apply, and its tooltip says so.
25. **Stock interfaces' words follow Terms live**, through a new text code (`\TERM[command,6]` and the like) that any label can use. A stored record's label is switched to the code only where it still equals the Terms word, so the Demo's Title and Main Menu, whose words differ from its Terms, keep theirs until Stock Layout is applied again. A blank term now shows nothing there, as on the stock windows (it used to fall back to the English word).
26. **Call User Interface** lists only screens and map overlays; a stored HUD or Victory record is kept as its own choice.
27. **A motion with several parts** is copied, pasted and duplicated whole.
28. **Part names are matched exactly** when another part's name starts the same way ("part-1" and "part-10"). This also applies to a model file whose node "Arm" has a child "Arm_0": once such an animation is saved again it turns at the "Arm" node, which can move its pivot.
29. **The animation card's Duration** is the real length.
30. **The animation card** asks before dropping its changes, and OK and Apply save them.
31. **A Spin's Speed and Per tile add.** An existing spin made on the card with Per tile above 0 kept the default Speed of 90 unseen: it now also turns 90° a second. No bundled project has one.
32. **Three new controls:** an effect's "Hide when seen from behind", a swing's or bob's Phase, a video's Volume. A rule of a type the page cannot make keeps its own name and is not offered for saving.

### Left to do, no decision needed

- "Preview party" on the User Interfaces page is saved into the game's data though it is editor-only; a button's highlight colour setting is saved and never read.
- F9 checkpoint resume is lost when the title is an interface.
- Rule types the page cannot make (`glow`, `drive`) are labelled "Spin" in its list.

### Reported but not confirmed

- An EXP gauge at max level prints "1/1" where the stock status shows dashes.
- A Save, Shop or Name screen bound to a record with no save list, goods list or input opens a screen that cannot do its job, with no warning.
- A rig whose weights no longer match after the model file is replaced is skipped silently.
- A hardpoint's slot number on a vehicle model probably breaks when equipment slots are reordered.
