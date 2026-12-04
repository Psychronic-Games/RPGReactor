# Battle modes

RPG Reactor has two kinds of battle. **Classic** is the separate battle screen of RPG Maker: front or side view, turn-based or time progress, with battlebacks or a Battle Room. **Tactical**, **Action** and **First Person** battles happen on the map itself, with its events still running. This page covers choosing a mode, setting up a battle on the map, and everything on-map battles read from the Database, events and plugins.

| Mode | Where | How it plays |
| --- | --- | --- |
| Classic | The battle screen; the map stops | Battle command windows, turn-based or time progress |
| Tactical | The map | Turns on a grid: move, then act |
| Action | The map | Real time: walk, attack, dodge, guard |
| First Person | The map | Action seen through the leader's eyes |

In an on-map battle every unit is a character on the map with a Database battler behind it. Damage, skills, items, states, rewards and the If Win / If Escape / If Lose branches use the stock battle rules, so the same Database works in every mode. A game can use all four modes and switch between them. On-map battles save and load mid-battle.

For how Classic battles look (Battle Rooms, cameras, Action Sequences), see [Battle presentation](BATTLE-PRESENTATION.md). For where battle modes are heading, see [Battle modes: design notes](DESIGN-BATTLE-MODES.md).

## Choosing the mode

Set the mode for the whole game, then override it where you need to:

| Where | Set in | Stored as |
| --- | --- | --- |
| The game | **Database › System 1 › Battles › Battle mode** | `System.json › reactorBattle.mode` |
| A map | **Battle Setup › Battle mode**, or a note tag on the map | `<battle mode: tactical>` in the map's Note; a 3D map's `MapNNN.r3d.json › battle.mode` |
| A troop | **Database › Troops › Battle Mode** | `Troops.json › [id].reactorBattle.mode` |
| During play | The **Change Battle Mode** command (the whole game, this map, or the next battle) | `$gameSystem._rrBattle` (saved with the game) |

The mode is one of `classic`, `tactical`, `action` or `firstPerson`. The first place that names a mode wins, in this order:

1. The next-battle setting of a Change Battle Mode command.
2. The troop's mode.
3. This map: a Change Battle Mode command for this map, then the map's Note tag, then its 3D sidecar.
4. The game: a Change Battle Mode command for the whole game, then **Database › System 1**.
5. Otherwise, Classic.

When **Database › Reactor Features › On-Map Battles** is off, every battle is Classic.

Battle Processing and random encounters on a map whose mode is on-map fight on the map. If Win, If Escape and If Lose follow the result as usual.

## Setting up a battle on the map

**Battle Setup** is a card beside the map where you place units by clicking and choose when the battle starts. To set up a first battle:

1. Open **Database › System 1 › Battles** and choose **Tactical**, **Action** or **First Person** as the **Battle mode**.
2. Click **Save and open Battle Setup**. This saves and closes the Database, so a map must be open. You can also right-click a tile in Event mode and choose **Battle Setup**.
3. In the card, choose **Enemies**, click an enemy, then click empty tiles on the map. Choose **Ally** to place allies who fight beside the party, or **Bystander** for a unit on neither side. You do not place the party: it fights where it stands.
4. Under **Starts**, choose when the battle begins (see [How a battle starts](#how-a-battle-starts)).
5. Click **Play this battle**. The editor saves the project and starts a new game on this map, title skipped, with the party where the battle would begin. The map's own rule then starts the battle.

While Battle Setup is open, placed units stand on the map as their models or characters, colored by side, with a faint preview under the pointer. **R** (or the card's facing arrows) turns the selected unit, dragging moves it, right-click removes it, and **Esc** stops placing. Each change is one undo step. The line at the foot of the card says whether **Play this battle** will start a battle, with buttons to fix what stands in the way.

A placed unit is an ordinary event with its **In battle** row filled in (see [Units](#units)). It has no picture of its own: it wears whatever its Database record is bound to, in the editor and in the game, on 2D and 3D maps.

Skills, items and weapons work as they are. To tune them for on-map battles, open their **Combat** section (see [A record's battle settings](#a-records-battle-settings)).

## How a battle starts

A map starts its battle by itself in one of three ways. Set it in **Battle Setup › Starts**, which writes a tag in the map's Note:

| Starts | Note tag | What happens |
| --- | --- | --- |
| When the party comes near | `<battle trigger: N>` | The battle starts when the leader comes within N tiles (1 to 50) of an enemy unit it can see. |
| When the map opens | `<battle trigger: open>` | The battle starts as soon as the party is on the map, once per visit, against every unit on it. |
| When an event says so | `<battle trigger: 0>` | The map never starts a battle itself. Its events do, with **Start Battle on Map** or Battle Processing. |

With no tag, a map starts its battle when the party comes within 6 tiles, unless one of its events has a Start Battle on Map command. Then it waits for its events. A 3D map's sidecar (`battle.trigger`) is read only when the Note has no trigger tag.

**Who fights.** A unit joins when it stands within the start distance of a party member who can see it. Any unit within 3 tiles of a unit that joins comes with it, so a group is fought whole. Units that come into range while the battle runs join it.

**The map's own battle.** A battle the map starts has the goal Defeat every enemy and can be escaped. Losing it is Game Over unless the map's Note has `<battle lose: continue>`.

**When a battle waits.** The map does not start a battle while an event runs, a message is open, the party is transferring, in a vehicle, in the air, swimming or moved by a route, or while encounters are disabled. It also waits after a battle: the enemies that were in it start nothing until the leader has once been out of their reach. A map does not start an Action or First Person battle by itself while the player is using touch.

**On a Classic map.** Placed enemies work there too. Walking up to them opens the battle screen against them, as a troop made for that battle (at most eight, the nearest first). Placing enemies never changes a map's mode.

**After a battle.** Enemies placed on the map that fell in a battle that was not lost stay off the map when it is entered again, in every mode. To bring one back, tick **Comes back** on the event's In battle row, or on its enemy (**Database › Enemies › Combat › Behavior**). The event's setting wins over the enemy's.

**Leaving the map.** Transfer Player to another spot on the same map keeps the battle, each party member on its own cell. A transfer to another map ends the battle as an escape, unless it was started with **Start Battle on Map** set to keep it. A kept battle ends as an escape when another battle starts.

## A record's battle settings

Each record page in the Database has one **Combat** section, with these groups:

| Group | Settings | Records |
| --- | --- | --- |
| **Targeting** / **Behavior** | Target range, area of effect and line of sight; AI behavior; enemy appearance on the map | Skills, items and weapons for targeting; actors and enemies for behavior; enemies for appearance |
| **Tactical Battles** | Move range per turn and Climb; movement bonuses and penalties | Actors, classes and enemies; weapons, armor and states |
| **Action and First Person Battles** | Projectile, attack rate, magazine, reload, spread and combo; hotbar cooldown | Weapons; skills and items |

Each group's **Automatic** button resets only that group's fields. The section opens by itself when the project fights in a way one of its groups is for, or when the record sets a value in it. Folded, its title line says what the record sets. If you fold or open it by hand, the editor remembers.

### Targeting

**Target range** is how far away a target can be, as a minimum and maximum in tiles. Attack and physical skills can choose **Uses equipped weapon's range**: each actor may hold a different weapon, so the Database shows it as one choice. Choose **Custom range** to enter distances. Choosing the weapon's range again clears only the range override.

**Area of effect** sets the shape of the area hit. The skill or item's Scope still decides who can be affected.

- A circle, square or cross has a **Radius** in tiles.
- A line or cone has a **Length**.
- Single-target, user-only and whole-side effects have no size.

Editing the default radius or length creates an area override. Physical skills can also take the weapon's area. The **Automatic** option shows the real default, even while a custom shape is selected.

The grid in this group is the **Tactical targeting preview**. When the record takes its settings from a weapon, the grid says **Preview without an equipped weapon**: in play, the actor's equipped weapon supplies the distances and area.

The grid shows Tactical distances. Action reads the same targeting settings with ranged reach multiplied by 2.5. Melee weapons use their Action settings' reach. Tactical **Move range** and **Climb** do not set real-time movement speed or the map's jump height. Stats, damage, traits, equipment and Action Sequences are the same in every mode.

### Defaults

Range, area and line of sight come from the record itself, else from the equipped weapon (for Attack and physical skills aimed at enemies), else from these defaults:

| Setting | Default |
| --- | --- |
| Move range, Climb | 4, 1 |
| Attack | Reach 1. Bows, guns, crossbows and launchers 2-5; rifles and cannons 2-7; pistols 1-4. |
| One enemy | Reach 1-4 |
| All enemies | Reach 1-4, a circle of 2 |
| One ally | Reach 0-3 |
| All allies | A circle of 3 around the user |

### The `rrBattle` object

A record keeps its battle settings in `rrBattle`. A key is there only while the record sets it. The Combat section writes this object, and a script can write the same thing:

```json
"rrBattle": {
  "range": { "min": 2, "max": 6 },
  "area": { "shape": "cone", "size": 3 },
  "los": false,
  "move": 5, "jump": 2,
  "ai": "ranged",
  "fireRate": 2.5, "magazine": 10, "reload": 1.6, "spread": 1.5, "combo": 4,
  "projectile": "rocket",
  "cooldown": 6,
  "character": { "name": "Monster", "index": 3 }
}
```

| Key | On | Meaning |
| --- | --- | --- |
| `range` | Skills, items, weapons | Reach in tiles. `min` left out is 1. |
| `area` | Skills, items, weapons | `shape`: `self`, `single`, `circle`, `square`, `line`, `cone`, `cross` or `all`. `size` for a circle, square, line, cone or cross. |
| `los` | Skills, items, weapons | `false`: needs no line of sight. |
| `move`, `jump` | Actors, classes, enemies; weapons, armors, states | Move range and Climb. Set on a unit; added (may be negative) by equipment and states. |
| `ai` | Actors, enemies | `aggressive`, `ranged` or `support`. |
| `fireRate` | Weapons | Shots or swings per second (Action and First Person). |
| `magazine` | Weapons | Shots in the magazine. |
| `reload` | Weapons | Seconds to reload. |
| `spread` | Weapons | Degrees of spread. |
| `combo` | Weapons | Swings in a combo. |
| `projectile` | Weapons | `bullet`, `arrow`, `bolt`, `rocket` or `none`. |
| `cooldown` | Skills, items | Seconds on the hotbar (Action and First Person). |
| `character` | Enemies | Its picture on the map: a character sheet's `name` and the `index` (0 to 7) of the character on it. |

An enemy without `character` stands as the 3D model bound to it. Without one, it stands as its battler picture; a creature drawn high above its own shadow stands just over it. Without either, it is a plain figure in its side's color.

To change a setting in a running game, give the record a new object:

```js
$dataSkills[5].rrBattle = { ...$dataSkills[5].rrBattle, range: { min: 1, max: 3 } };
```

A value changed in place (`$dataSkills[5].rrBattle.range.max = 3`) is not seen by a running game.

### Note tags

Tags in a record's Note are read too, for notes typed by hand and imported games. A tag counts only where the record does not set the same thing in `rrBattle`.

| Tag | Same as |
| --- | --- |
| `<range: N>`, `<range: MIN-MAX>` | `range` |
| `<area: SHAPE>`: `self`, `single`, `circle N`, `square N`, `line N`, `cone N`, `cross N` or `all` | `area` |
| `<los: no>` | `los: false` |
| `<move: N>`, `<jump: N>` | `move`, `jump` |
| `<ai: PRESET>`: `aggressive`, `ranged` or `support` | `ai` |
| `<fire rate: N>`, `<magazine: N>`, `<reload: N>`, `<spread: N>`, `<combo: N>` | `fireRate`, `magazine`, `reload`, `spread`, `combo` |
| `<projectile: TYPE>`: `bullet`, `arrow`, `bolt`, `rocket` or `none` | `projectile` |
| `<cooldown: N>` | `cooldown` |
| `<unit character: Name, index>` | `character` |

The Combat section shows a record's tags as its settings. Your first change in a group moves that group's tags into `rrBattle`. A tag that one of the project's enabled plugins also reads stays in the Note for that plugin (for example `<cooldown: N>` with Yanfly's Skill Cooldowns). The group writes the setting, which the game reads first, and the row says the tag stays.

To convert a whole project, run `node editor/build-scripts/battle-tags-to-fields.cjs <project folder>`. It lists every tag it would move and every tag it leaves for a plugin. Add `--write` to move them.

`<PTBS>` blocks from the PSYCHRONIC_PTBS plugin are read as the same settings.

## Tactical

In a Tactical battle the player orders the party's actors; every other unit decides for itself.

**Turn order** is set in **Database › System 1 › Battles › Turn order**, or per battle on Start Battle on Map:

- **Team turns** (the default): pick any of your units that has not acted, in any order. **End Turn** passes to the other side.
- **Initiative order**: units act one at a time, by Agility.

### Taking a turn

1. Select a unit. Its move range shows.
2. Press OK on a cell to walk there, or on the unit's own cell to stay.
3. Choose **Attack**, **Skills**, **Items** or **Wait** (or **End Turn**). The action shows its range, and the cursor shows where it lands with a forecast. A valid target under the cursor shows the hit chance above its head.
4. Press OK to confirm.
5. Choose which way the unit faces: the arrow keys or W A S D turn it (hold one to keep turning), or point the mouse where it should look. A gold arrow points the way it faces, and a yellow row marks that side. Press OK or click to end its turn. A long vehicle turns only where it has room; when it has none, the banner says so.

Cancel steps back one level and undoes the move until the unit acts; while choosing a facing after Wait, it goes back to the menu. Shift goes to the next unit or target. Left and Right on the command menu turn the unit before it acts. The mouse hovers and clicks; on touch, tap and then tap again.

A unit that covers several tiles (a vehicle, a large monster) moves by the tile under its middle: the cursor shows every tile its body will cover there. Point anywhere its body could go and the cursor takes the nearest place it can stop.

### Damage, height and cover

- A blow from the side deals 120% of the damage; from behind, 150%. Change both in **Database › System 1 › Battles**: **Hit from the side** and **Hit from behind**. Which way a unit faces is chosen as its turn ends; turn that off with **Choose which way a unit faces as its turn ends**, and units then face the nearest enemy.
- Each level of height between attacker and target adds or takes 10%, up to 30%.
- Half cover (a counter, a low wall, a bush) leaves 75% of the hit chance; full cover 50%. Cover counts from two tiles away, and not for an action that needs no line of sight. From two levels up, half cover does not count.
- A blow from beside the target lands only within 2 levels of height.
- A weapon that shoots (reach 2 or more) reaches one tile further for every two levels its user stands above the target, up to three tiles. Change this in **Database › System 1 › Battles**: **Height reach** (levels up per extra tile) and **Most extra reach** (0 turns it off). A weapon, skill or item can set its own in its Combat section; an attack skill takes its weapon's.
- A skill's Repeats and Attack Times+ land as in a Classic battle.

**Line of sight.** On a 2D map, a cell nobody can walk onto hides what is behind it, unless it is water or a counter. A 3D map adds its walls, rocks, hills and closed doors, and its models where their mesh is (a line passes under a tree's crown).

### The other side's turn

Units that decide for themselves never pass a turn. With nothing worth using, they close in, take cover, or keep watch if they can shoot. Units set to `ranged` or `support` stay behind the ones that close in, and shooters take high ground that gives them a shot.

**Enemy turn speed** (**Database › System 1 › Battles**) sets how those units play. It is what a new player starts with; players change it in the battle menu's **Options**.

- **Normal**: one at a time, each watched.
- **Fast**: units that only move walk together.
- **Skip to my turn**: everything plays quickly except a decisive blow.

Hold the dash key to double the pace of anything the battle plays by itself. **Auto**, offered when three or more of your units are still to act, plays the rest of your turn by each unit's AI setting.

### Large battles

There is no limit on the number of units. **Database › System 1 › Starting Party › Max Battle Members** (`System.json › maxBattleMembers`) sets how many party members fight and follow, in every battle mode. Without it, a party plugin's limit applies, then an older `reactorBattle.partySize`, then 4.

Large battles speed themselves up:

- A battle that has had more than 24 units standing plays at the Fast pace until it ends.
- At the Fast pace with more than 16 units standing, units that decide for themselves act at the same time where their actions do not meet. A blow that would fell a party member or badly hurt the leader is still shown on its own.
- With 17 to 20 units standing, actions played side by side run their Action Sequences at double speed; above 20 they play quickly.

### Levels, roofs and big units

A cell can hold more than one place to stand: the ground under an eave and the eave, a room and its roof, a path and the bridge over it. Each is its own cell to move to, and two units may share a cell at different levels.

- The path preview shows the climb.
- **Ctrl** moves the cursor to the cell's next level. The mouse takes the level its pointer meets.
- A roof the cursor or a unit is on stays whole in the view. Cells on a roof the camera cannot see from its angle show through it as flat marks, and the view turns to show the cursor's cell when the cursor goes there.
- A unit event raised onto a roof or a deck in the map editor starts the battle standing on it.

**Big units.** An event with a size covers every cell of it. It blocks them all, is hit once by an area, and moves only where all of it fits.

**Overwatch.** A unit whose attack reaches two tiles or more can end its turn on watch. The first enemy that steps into its reach and sight takes one attack at 70% of the hit chance. While a unit keeps watch, only a walk that comes under that watch is played one at a time; the rest of the side still moves together.

### Climbing and falling

A unit climbs a wall too high to pull itself onto, without a ladder, up to the climb height. A ladder or a mantle costs extra move. The settings are in **Database › System 2 › Physics**:

| Setting | Default | Meaning |
| --- | --- | --- |
| **Battlers climb walls without a ladder** | | Allows climbing bare walls. |
| **Highest wall climbed** | 6 tiles | The climb height. |
| **Climb cost** | 0.75 | Move points per tile climbed, never less than a mantle. |
| **Safe fall** | | Falls up to this height do no harm. |
| **Damage per tile beyond** | | Share of max HP lost for each tile past the safe fall. |
| **Long falls in battles** | Hurt past the safe fall | Or: unhurt; or no deeper than the safe fall. |
| **Lethal jumps** | Ask first | What happens when a fall would leave the unit with no HP. |

A unit jumps down any height, over an eave or a ledge if one is in the way. The path preview shows the HP a fall will cost in red under the move cost. A fall that would leave the unit with no HP is marked **Fatal fall**. **Lethal jumps** decides what happens then:

- **Ask first**: a Jump / Stay question before the move. Stay leaves the unit where it was, with its move unspent.
- **Allowed without asking**.
- **Not allowed**: the move is not offered.

A unit that takes a fatal fall is knocked out on landing. Units that decide for themselves never take one, and they weigh what any fall costs. The question and its answers are battle words in **Database › Terms** (`fallAsk`, `fallYes`, `fallNo`, `fallLethal`).

### Grapple

An armor whose **Grapple** section is on (**Database › Armors**) lets its wearer pull itself up to a roof edge or ledge in sight. Only actors wear one; units that decide for themselves use theirs too.

| Setting | Meaning |
| --- | --- |
| **Reach**, **Highest edge** | How far and how high the grapple reaches. |
| **Uses per battle** | 0 means no limit. |
| **Cooldown** | In turns. |
| **Costs** | Move points, or the action (the move is free and the turn ends on arriving). |
| **Shot**, **Hook bites**, **Pull** | Sounds for each beat of the grapple. |

To use it:

- Edges the grapple reaches show in the move range in teal. Taking one fires the line, pulls the wearer up and climbs onto the top. The unit may walk on with the move it has left.
- While choosing a move, **G** shows only the edges the grapple reaches, with the cursor on the nearest. Press G again or Cancel to see the whole move range. The unit's menu also has **Grapple**, before it moves.
- The next-unit key steps through the edges. A click near one takes it, even where the battle has opened that roof. The cursor's cost reads *Grapple* on an edge.

The wearer stows the carried weapon, aims, fires the line, and is pulled up and over. The cinematic camera films each beat when it is set to Some actions or Every action. A wearer whose model carries the Character Builder's **Grappler** (Accessories › Bags and tools) fires from its barrel; any other wearer's line leaves the right hand.

### Vehicles

A party that rides vehicles into a Tactical battle fights from them. A mounted unit moves the vehicle's range and has **Dismount** in its menu. **Attack** lists both attacks, each named by who makes it and with what ("Fleagus: Short Sword", "Shuttle: Railgun Cannons"), when the vehicle is armed (a weapon, or an attack skill of its own), and **Skills** lists the vehicle's skills after the unit's own. A unit on foot beside a free vehicle, a land vehicle or a parked aircraft, has **Mount**. A vehicle can be struck, wrecked and revived. See [Authoring vehicles](AUTHORING.md#authoring-vehicles).

A unit on an aircraft flies. It moves over buildings and walls, and in the move step **Ctrl** (or Ctrl with the mouse wheel) picks the height of the cell it moves to, a few tiles a step. Left and Right turn it in the air. Blows from beside reach it only from about its own height. **Dismount** in the air sets the aircraft down on the ground under it first. A unit other than the leader still flying when the battle ends lands and gets off.

**Standing on a vehicle.** A vehicle whose body covers at least two cells both ways (an aircraft such as the Shuttle, not a motorcycle) has a deck: its top is a place to stand while the battle lasts, whether it is parked or flying. Units reach it with a grapple, which takes hold of its edge as it does a roof's, or climb onto it where it stands low. Whoever stands on it is carried as it moves, turned with it as it turns, and raised and lowered with it, and can fight from up there. Stepping off its edge is a fall. When the vehicle is wrecked, those on it fall to the ground and take a fall's damage; when the battle ends, they are put on the ground beside it.

### Camera and buildings

On a 3D map the battle uses an isometric camera and gives the map's camera back at the end. To keep the map's own camera, set **Tactical view** to **The map's own camera** in **Database › System 1 › Battles** (`reactorBattle.view: "map"`) or on Start Battle on Map. On a 2D map the screen follows the cursor and the acting unit.

A building opens only when the selected unit under your control is inside a room. Leaving the room, or selecting a unit outside, closes it again. Roofs and grapple edges stay selectable, and scenery can still move out of the way.

### Tactical controls

Rebind these in **Database › Controls › Tactical Battles**. They apply only while a Tactical battle runs.

| Action | Name in `System.json` | Keyboard | Gamepad |
| --- | --- | --- | --- |
| Turn the view left / right | `viewLeft`, `viewRight` | Q / E, Page Up / Page Down | LB / RB |
| Move the view | `panUp`, `panDown`, `panLeft`, `panRight` | W A S D | |
| Next level of a cell | `level` | Ctrl, Alt | R3 |
| Back to the unit | `unit` | Tab | L3 |
| Next unit or target | `skip` | Shift | X |
| Grapple | `grapple` | G | |

The wheel zooms, in any phase, from about a third of the usual distance to three and a half times it, and the mouse at the screen's edge pans. While a large unit such as an aircraft acts, the view stands back far enough to show its whole body, until the wheel is turned. A project that walks with W A S D keeps those keys for the cursor. Bindings are stored as `reactorControls.tacticalKeys` (key code to action) and `reactorControls.tacticalButtons` (gamepad button to action).

### Terrain cost

The **Set Terrain Cost** command (plugin command `RPGReactor` / `SetTerrainCost`, arguments `type` (region or terrain), `id`, `cost`) makes a region or terrain tag blocked (0), slow (2 or more) or normal (1).

## Action and First Person

An Action battle has no turns. The player walks, dashes and jumps as on the map and attacks in real time; every other unit decides for itself. First Person is the same battle seen through the leader's eyes, with the weapon in view, whatever camera the map has. The map's camera returns when the battle ends.

### Controls

| Action | Mouse and keyboard | Gamepad |
| --- | --- | --- |
| Attack | Left button, or F | RT |
| Aim (less spread; over the shoulder or down the sights) | Right button, or G | LT |
| Dodge | C | B |
| Guard | V | RB |
| Reload | R | Y |
| Next weapon | Q, or the wheel | LB |
| Lock on | Tab | R3 |
| Skills and items | 1 to 8 | |
| Menu | Escape | |

A gun fires where the crosshair points while the button is held. A blade chains its combo one click at a time. A guard raised just as a blow lands turns it aside and staggers the attacker. Lock-on tips the view up or down to a target on another level.

In third and first person the crosshair is the middle of the screen, and the mouse is the camera: the battle takes it when it starts and gives it back for a message, the menu and the end. If the mouse gets away (another window, the browser), a line says "Click to take the mouse" and the next click takes it back. The line's text is `reactorBattle.terms.takeMouse`. Look speed and direction are `reactorControls.lookSensitivity` and `lookInvert`.

In isometric and top-down views, and on 2D maps, the weapon points at the mouse pointer.

### Weapons

A weapon's type name decides how it attacks. Pistol, rifle, gun, shotgun, cannon, launcher, bow and crossbow shoot; every other type swings. To change that, or to set attack rate, magazine, reload, spread, combo and projectile, open the weapon's **Action and First Person Battles** group. Skills and items set their hotbar cooldown in the same group. See [A record's battle settings](#a-records-battle-settings).

A shot carries 2.5 times the weapon's Tactical range. Every hit uses the stock battle math:

- A gun deals about one attack's damage per second of held fire.
- A combo's steps deal 0.5, 0.6 and then a whole attack.
- The party takes 0.85 of each blow.

### How units fight

Units notice an opponent in front of them within 9 tiles, or beside them within 3. They close in or keep their distance by their `ai` setting, flash as they wind up, strike, and rest. At most three wind up on one opponent at a time.

The leader opens the fight. The party's other members hold back until the leader attacks, or aims a skill or item at the other side. A member that is struck fights back at once, and all of them come to a leader under half its HP.

A blow at arm's length lands only on someone within about a tile and a half of the striker's height, so nobody is struck through the roof they stand on. A unit that fights hand to hand climbs after a target above it where a ledge, a ladder or a climbable wall is within reach. A unit that shoots backs off until it can see its target. Jumping against a wall too high to mantle climbs it, up to the climb height. A unit's own fall past the safe fall costs it the same share of max HP as in Tactical (**Long falls in battles**).

For hooks, states and a Survive goal, a turn passes every 4 seconds. Goals, hooks, sides and the Win / Escape / Lose branches work as in Tactical.

**Escaping.** A battle that can be escaped is escaped by running. Once an enemy has come within 15 tiles, the leader must get more than 15 tiles from every enemy and stay there for a second and a half.

## Units

The party's battle members are units. The leader is the player; the others are followers, who move on their own during the fight. An event becomes a unit through its **In battle** row in the event editor: side, Database record and move range. This is stored as `rrUnit` on the event. Battle Setup fills in this row for you.

Imported or hand-written data can also make a unit, with:

- A note tag on the event: `<unit: enemy 5>`, `<unit: actor 3>`, `<unit: ally 2>` (actor 2 on the allies' side), `<unit: ally enemy 4>`, `<unit: neutral>`. Add `move N` for the move range (default 4).
- A `<unit: …>` comment on the event's current page.
- A PSYCHRONIC_PTBS comment: `PTBS_Actor: X`, `PTBS_PartyActor: X`, `PTBS_Enemy: Y`.

The event editor shows a tagged unit in its In battle row like any other. Changing the row stores it there and removes the tag.

A unit event keeps its pages, triggers and move routes, but stops wandering on its own while it fights. An event that should fight only after a switch is turned on needs one page with that switch condition and the In battle row: while no page shows, it is not a unit.

The side belongs to the event and is the same on every page. A page change changes how the event looks and acts, not whose side it is on; use **Change Unit Side** for that. On a 3D map, a unit event with no model of its own wears the model the Database binds to its record.

### The fallen

A party member who falls lies where it fell until it is revived, and so does an ally an event stands for. An enemy goes as its **Collapse Effect** says:

| Collapse Effect | On the map |
| --- | --- |
| Corpse | Falls and stays for the battle. Anyone can walk over it, and it gets up if revived. |
| No Disappear | Stays standing. |
| Instant | Gone at once. |
| Any other | Falls, lies a moment and fades. |

A felled unit falls away from the blow: away from the attacker, or outward from the middle of a blast. With **Physics › Ragdoll** enabled, rigged 3D bodies collapse with loose limbs and stop simulating once settled. Otherwise they lie in a resting pose. Revival restores normal animation and weapon handling. Bodies leave the map when the battle ends.

After a win, the party's fallen get up with 1 HP, unless **The fallen get up after a win** (**Database › System 1 › Battles**) is off.

A party member added during a battle joins it on a cell beside the leader.

## How on-map battles look

**HUD.** A Tactical battle shows the acting unit at the lower left, the unit under the cursor at the lower right (with the forecast while aiming) and the turn order across the top. The Tactical HUD is its own record, separate from the Classic Battle HUD. To change it, choose **Stock Layout › Tactical Battle** in **Database › User Interfaces**, then **Use As › Tactical Battle**. Action and First Person have their own records the same way (**Action Battle**, **First Person Battle**); their HUD hides while a message or the battle's results are shown. See [User interfaces](DESIGN-USER-INTERFACES.md).

**Action Sequences.** Actions on the map play the same Action Sequence a Classic battle would play for that skill, weapon, class or actor. A unit never leaves its cell: moves change where it is drawn, and it is back on its cell when the action ends.

- A move to the target stops where the unit's reach (its arm and the weapon in it) meets the target's body. Two units already closer than that do not close in: the attacker steps half a pace back and strikes from there.
- Steps forward, back and aside are half length, along the line to the target. A screen position means the unit's own cell.
- A skill's Repeats land a few frames apart, each with its own damage number. A sequence that lands its own hits lands one per **Apply Action Effect** step.
- On a 3D map a thrown or fired model flies through the scene, and a plain shot is a tracer. Animations play at the muzzle and where the shot struck.
- An action with no sequence plays a built-in one by kind: melee, ranged, magic, item, recovery or area.
- Camera steps drive the battle's cinematic camera.

**Cinematic camera.** In a Tactical battle the camera moves down from the map view for short shots: a sweep at the start, over the shoulder on an aim, a cut to the target on the hit, the round followed on a long shot, slow motion on a kill. Letterbox bars come in and the HUD fades while a shot plays. OK or Cancel skips a shot. On a 2D map the shots are pans and zooms. An Action Sequence with Camera steps uses those instead of the automatic shots. Set it in **Database › System 1 › Battles › Cinematic camera**:

- **Off**.
- **Some actions** (the default): long shots, area attacks and kills are filmed; other actions only lean the map view toward them.
- **Every action**.

**Slow motion on kills** can be turned off there too.

**Weapons in hand.** A unit with a 3D model carries its equipped weapon between actions: a blade low at its side, a pistol lowered, a long gun in both hands. Taking aim brings a gun onto the line to the target. A sequence's weapon steps (Show, Move, Hide) hold it as in a Battle Room, and Hide eases back to the carry.

## Commands

The event command picker's **Reactor** tab has these under **Battles on the Map**. Each is also a plugin command of `RPGReactor`.

| Command | Plugin command | What it does |
| --- | --- | --- |
| Change Battle Mode | `ChangeBattleMode` | Sets the mode for the whole game, this map, or the next battle. **As set** clears it. |
| Start Battle on Map | `StartMapBattle` | Starts a battle here. See below. |
| Change Battle Goal | `ChangeBattleGoal` | Gives the running battle a new goal, checked at once. |
| Change Unit Side | `ChangeUnitSide` | Makes an event (0 is the event running the command) fight as an ally, an enemy or a bystander from now on: at once in a running battle, and in later battles on this map. **As set** gives back its own side. A bystander with no Database record cannot be made to fight. |
| Spawn Unit | `SpawnUnit` | Adds an actor or enemy as a new unit at a cell, next to an event, or at the cell in two variables. It can look like an existing event. **How many** places up to 99, the others on the nearest free tiles. **Stays on the map after the battle** keeps them there, through leaving the map and coming back. |
| Remove Unit | `RemoveUnit` | Takes a unit out of the battle and off the map, or leaves it as a bystander. No reward. |
| End Battle on Map | `EndMapBattle` | Ends the battle as a win (with rewards), an escape or a loss. |
| Set Terrain Cost | `SetTerrainCost` | See [Terrain cost](#terrain-cost). |

**Start Battle on Map** sets:

- **Who fights**: a troop, or the map's units. A troop's members appear around the party when the map has no enemy units of its own.
- The turn order and the goal.
- What leaving the map does: end the battle as an escape, or keep it for the party's return.
- **Pause this event until the battle ends**: holds the event's next commands until the battle is over, and can store the result in a variable (0 win, 1 escape, 2 lose). Without it, the event carries on while the battle runs.

The music is the game's battle BGM; set it with Change Battle BGM.

**Goals.** A goal decides what wins: defeat every enemy, survive N turns, defeat one unit, a switch is ON, or a variable is at least a value. A switch or variable goal is met the moment any event sets it, so your own conditions (reach a place, talk to someone, hold out until a counter fills) can be goals. The party falling loses the battle under every goal.

**Troop pages.** A battle against a troop (from Battle Processing, an encounter, or Start Battle on Map naming a troop) runs that troop's battle event pages between actions, as the battle screen does. The conditions and spans are the same: turn ending, turn A + B * X, an enemy's HP by its place in the troop, an actor's HP, a switch. Turn 0 is the start of the battle and turn 1 its first round. In Action and First Person a turn passes every 4 seconds.

**Battle Processing waits.** A battle started by Battle Processing holds the map's event interpreter, so touch, action and autorun events wait until it ends; parallel events and hooks still run. If events should be able to interrupt a battle, start it with Start Battle on Map, which does not wait unless you ask it to.

## Battle hooks

A battle hook is an event page that runs when something happens in a battle. To make one, set **In a battle, runs when** under the page's **Conditions** in the event page editor. The page runs when its moment comes, if its other conditions hold. Its trigger is not used, and it is never the page the event shows. The battle waits while a hook runs, and for any message, choice or event the map is running.

| Moment | Options |
| --- | --- |
| Battle starts | |
| Turn starts / Turn ends | A turn number (0 for every turn), and a side |
| Unit defeated | Any unit, an ally, an enemy, or this event |
| A unit enters an area | A region |

A hook is stored as `rrFightHook` on the page. It can also be written as a comment on the page's first line:

```
<fight hook: turnStart turn=2 team=enemy>
```

| Hook | Keys |
| --- | --- |
| `battleStart` | |
| `turnStart`, `turnEnd` | `turn` (0: every turn), `team` (`any`, `ally`, `enemy`) |
| `unitDefeated` | `unit`: `any`, `ally`, `enemy`, `this`, or an event ID |
| `unitEnters` | `team`, and either `region` or a rectangle `x0`, `y0`, `x1`, `y1` |

## Scripts and plugins

`$gameFight` is the battle on the map:

| Method | Returns or does |
| --- | --- |
| `isActive()` | Whether a battle is running. |
| `turn()` | The current turn. |
| `units({ team, alive })` | The units, filtered by side and by whether they are standing. |
| `unitOfEvent(id)` | The unit an event is. |
| `spawn({...})` | Adds a unit, as Spawn Unit does. |
| `objective()`, `setObjective({...})` | Reads or changes the goal. |
| `setEventSide(eventId, team)` | Changes an event's side, as Change Unit Side does. |
| `end(result)` | Ends the battle: 0 win, 1 escape, 2 lose. |
| `resultOf(serial)` | The result of a battle by its serial number. |

`ReactorFight.resolveMode(troopId)` returns the mode the next battle against a troop would use. `ReactorFight.changeMode(mode, scope)` does what Change Battle Mode does (`scope`: `game`, `map` or `next`).

The [runtime events](RUNTIME-EVENTS.md) feed reports `mapBattleStart`, `mapBattleTurnStart`, `unitDefeated` and `mapBattleEnd`.

Plugins that patch `Scene_Battle` or `BattleManager` keep working in Classic battles (see [Limits](#limits)).

## Reference

### Game settings

**Database › System 1 › Battles** writes `System.json › reactorBattle`. A key is stored only when it differs from the default.

| Key | Field | Values |
| --- | --- | --- |
| `mode` | **Battle mode** | `classic` (default), `tactical`, `action`, `firstPerson` |
| `turns` | **Turn order** | `team` (default) or `initiative` |
| `view` | **Tactical view** | `map` keeps the map's own camera; isometric when left out |
| `cinematic` | **Cinematic camera**, **Slow motion on kills** | `{ "level": "some", "slowMotion": true, "skip": true }`; `level` is `off`, `some` or `every` |
| `pace` | **Enemy turn speed** | `normal` (default), `fast`, `skip` |
| `heightReach` | **Height reach**, **Most extra reach** | `{ "levels": 2, "most": 3 }`; levels 1 to 10, most 0 to 50 |
| `reviveAfterBattle` | **The fallen get up after a win** | `false` keeps them down |
| `terms.takeMouse` | | The "Click to take the mouse" line |

The **Classic battles** rows in the same section (**Screen**, **Turns**) are the stock `optSideView` and `battleSystem`.

### Map tags

| Tag in the map's Note | Sidecar key | Meaning |
| --- | --- | --- |
| `<battle mode: x>` | `battle.mode` | The map's own mode. |
| `<battle trigger: N>`, `<battle trigger: open>`, `<battle trigger: 0>` | `battle.trigger` | When the map starts its battle. See [How a battle starts](#how-a-battle-starts). |
| `<battle lose: continue>` | | A battle the map starts can be lost without Game Over. |

### Launch options for playtests

These work only in a playtest:

| Option | Does |
| --- | --- |
| `playat=<mapId>,<x>,<y>,<direction>` | Starts a new game, title skipped, with the party on that tile. **Play this battle** uses it. |
| `fight` | Starts a battle on the first map the game opens, in the game's on-map mode (Tactical for a Classic game), against the map's units or the Database's test troop. A map that starts its own battle keeps it. |
| `fightat=<mapId>,<x>,<y>` | As `fight`, with the title skipped and the party on that tile. |
| `fightmode=<mode>` | With `fight`: `tactical`, `action` or `firstPerson`. |

## Limits

- First Person needs a 3D map. On a 2D map it plays as Action.
- Only actors can wear a grapple.
- A unit drawn as a sprite holds no weapon.
- These Action Sequence steps do not play on the map: Set Home, Hold Sprite Pose, Scrolling Plane, and the battle status, log and background steps.
- Plugins that patch `Scene_Battle` or `BattleManager` do not run during an on-map battle.
