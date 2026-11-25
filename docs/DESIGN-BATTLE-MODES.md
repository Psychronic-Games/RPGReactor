# Battle modes: design notes

How RPG Reactor's battle modes are put together, what is built, and what is planned. To set up and play battles, see [Battle modes](BATTLE-MODES.md).

## The design

The goal is several kinds of combat in one game (tactical, action, first person), switched by an event command, on 2D and 3D maps, and simple to set up in the editor. A battle on the map must be able to use the whole map and event toolset.

**Two kinds of battle.** **Classic** is the separate battle screen (`Scene_Battle`). **Tactical**, **Action** and **First Person** take place on the map. A game may use all of them and switch between them.

**Classic stays as it is.** Turn-based, active time progress and wait time progress battles keep `Scene_Battle`, with battlebacks or a Battle Room. Plugins that patch `Scene_Battle`, `BattleManager` or the battle windows keep working there.

**One framework under the three on-map modes.** Units, battlers, damage, skills, items and states from the Database, victory, defeat and escape, rewards, goals, hooks, commands, and saving mid-battle are written once. Tactical, Action and First Person differ only in turn structure, camera and input, each a driver on the shared framework.

**The battle happens on the live map.** There is no separate scene and the map does not freeze. The battle is a state object, `$gameFight`, beside `$gameMap`, and `Scene_Map` keeps running. Everything the map does keeps working during a fight:

- Map events keep running: parallel and autorun events, touch and action triggers, page conditions, switches, variables, move routes and common events.
- The 3D world is the battlefield: terrain and elevation give height, walls and rocks give cover, doors open and close, and water can be waded or swum.
- Scripted battles use ordinary event commands mid-fight.

**Units are events and party members.** A unit is a party member, an event bound to a Database record, or a unit spawned during the battle. Each has a real `Game_Actor` or `Game_Enemy` behind it. Party units use the party's own actors, so damage and states carry over after the battle. An event that is a unit stays an ordinary event, with its pages, move routes and triggers.

**Shared outcomes.** Victory, defeat, escape, rewards, level-ups and the Battle Processing branches behave the same in every mode, Classic included. A mode supplies only how the fight runs.

**Existing tactical maps keep working.** Maps and Database notes made for the PSYCHRONIC_PTBS plugin are read: its unit comments and its `<PTBS>` skill blocks.

## Where the code lives

| File | Part |
| --- | --- |
| `runtime/reactor_fight.js` | The framework: modes, units, outcomes, goals, hooks, commands |
| `runtime/reactor_fight_flow.js` | How a battle on the map starts, and who is in it |
| `runtime/reactor_fight_tactical.js` | Tactical battles |
| `runtime/reactor_fight_action.js` | Action and First Person battles |
| `runtime/reactor_fight_stage.js` | Action Sequences on the map |
| `runtime/reactor_fight_camera.js` | The cinematic camera |
| `runtime/reactor_fight_menu.js` | The battle menu |
| `runtime/reactor_fight_classic.js` | Placed enemies on a Classic map |

## What is built

- The mode switch for the game, a map, a troop and the next battle. See [Choosing the mode](BATTLE-MODES.md#choosing-the-mode).
- Battle Setup, for placing units and choosing when a battle starts. See [Setting up a battle on the map](BATTLE-MODES.md#setting-up-a-battle-on-the-map).
- Battles that start on sight, when the map opens, or from events, on on-map and Classic maps. See [How a battle starts](BATTLE-MODES.md#how-a-battle-starts).
- Per-record targeting, movement and weapon settings. See [A record's battle settings](BATTLE-MODES.md#a-records-battle-settings).
- Tactical battles: team or initiative turns, height, cover, facing, overwatch, levels and roofs, climbing, falls, grapples, vehicles and large battles. See [Tactical](BATTLE-MODES.md#tactical).
- Action and First Person battles, on 3D maps and (as Action) on 2D maps. See [Action and First Person](BATTLE-MODES.md#action-and-first-person).
- Event commands, goals, troop pages and battle hooks. See [Commands](BATTLE-MODES.md#commands) and [Battle hooks](BATTLE-MODES.md#battle-hooks).
- A scripting interface and runtime events for plugins. See [Scripts and plugins](BATTLE-MODES.md#scripts-and-plugins).
- Battles shared between online players. See [Shared battles](DESIGN-ONLINE.md#shared-battles).

## Planned

- **Switching characters** in Action and First Person battles: the player takes control of another party member.
- **More goals:** reach an area, protect a unit, and a time limit. Until then, a switch goal covers these.
- **More hooks:** a unit's HP falls below a percentage, a unit leaves an area, a unit stands next to this event, the goal changes.
- **More commands:** Move Unit, Unit Waits / Ends Turn, and Focus Camera on Unit.
- **More AI presets.**
- **A terrain cost brush** in the editor. Until then, use the Set Terrain Cost command.
- **2D Action with pixel movement**, controller tuning, and accessibility options such as slowing time and automatic targeting.
- **Destructible scenery.**
- **Tutorials** for each mode in the Demo.
