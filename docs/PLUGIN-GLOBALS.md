# Reactor Globals for Plugins

RPG Reactor keeps all of RPG Maker MZ's globals (`$gameParty`, `Game_Actor`, `Scene_Map`, `PluginManager` and the rest) and adds its own. This page lists the ones a plugin can use.

For details, see the [Plugin API Reference](PLUGIN-API.md), which covers each function meant for plugins. The [Engine API Reference](https://rpgreactor.org/docs/api) lists everything in the runtime.

## Which engine is running

| Name | Value |
|---|---|
| `Utils.REACTOR_NAME` | `"Reactor"`. Check it before using anything from RPG Reactor in a plugin that also runs in RPG Maker. |
| `Utils.RPGMAKER_NAME` | Always `"MZ"`, so plugins written for several RPG Maker versions take their MZ path. |
| `RPG_REACTOR_RUNTIME_REVISION` | The runtime's build stamp, for example `"20261122.1"`. |

## RPG Reactor's systems

| Name | Defined in | What it is |
|---|---|---|
| `ReactorEvents` | `reactor_core.js` | Notifications of what happens in battles, on doors and in vehicles. Listen to them instead of replacing methods. See [Runtime Events](RUNTIME-EVENTS.md). |
| `Reactor3D` | `reactor_3d.js` | 3D maps: the view, models, lighting, effects, elevation. |
| `ReactorUI` | `reactor_ui.js` | Custom interfaces made in **Database › User Interfaces**. |
| `ReactorQuests` | `reactor_quests.js` | Quests and their progress. |
| `ReactorVehicles` | `reactor_vehicles.js` | Vehicles and driving. |
| `ReactorOnline` | `reactor_online.js` | Online worlds: the connection, the players, what they share. |
| `ReactorSteam` | `reactor_steam.js` | Steam achievements and stats for a game on Steam. See [Putting your game on Steam](STEAM-FOR-GAMES.md). |
| `ReactorText` | `reactor_text.js` | The words of RPG Reactor's own screens in the game's language. `ReactorText.t("Sign in")` gives them; the language is **Database › Terms › Game Language**, and a plugin adds words to one with `Object.assign(ReactorText.table("ja"), { "My words": "私の言葉" })`. |
| `ReactorFeatures` | `reactor_features.js` | Which of RPG Reactor's built-in features are turned on in this project. See [Reactor Features](REACTOR-FEATURES.md). |

## Staying compatible

- A plugin written for RPG Reactor says `@target Reactor`. One that should also run in RPG Maker says `@target MZ Reactor` and checks `Utils.REACTOR_NAME === "Reactor"` before using these globals.
- Functions whose names start with `_` are internal and can change between releases. Use the functions in the [Plugin API Reference](PLUGIN-API.md).
- Named, ordered hooks (in place of replacing methods) and version requirements are planned. See the [Plugin API Roadmap](DESIGN-PLUGIN-API.md).
