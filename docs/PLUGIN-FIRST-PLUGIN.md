# Your First Plugin

A game plugin is a plain `.js` file in your project's `js/plugins/` folder. This page walks you through writing one, turning it on and testing it.

The plugin's header is a comment block that the Plugin Manager reads, the same kind RPG Maker MZ uses. Its code can use everything RPG Reactor adds: the 3D world through `Reactor3D`, battle and world events through `ReactorEvents`, custom interfaces, quests, vehicles, online play and Steam. Existing MZ and MV plugins run too.

## 1. Create the file

Create `js/plugins/MyFirstPlugin.js`:

```js
/*:
 * @target Reactor
 * @plugindesc Doubles the gold dropped by every enemy.
 * @author Your Name
 *
 * @param multiplier
 * @text Gold multiplier
 * @type number
 * @decimals 1
 * @min 0
 * @default 2.0
 *
 * @help
 * Multiplies the gold the party earns from battles.
 * Set the multiplier in the plugin parameters.
 */
(() => {
    "use strict";
    const PLUGIN_NAME = "MyFirstPlugin";
    const params = PluginManager.parameters(PLUGIN_NAME);
    const multiplier = Number(params.multiplier || 2);

    const _Game_Troop_goldTotal = Game_Troop.prototype.goldTotal;
    Game_Troop.prototype.goldTotal = function() {
        return Math.round(_Game_Troop_goldTotal.call(this) * multiplier);
    };
})();
```

`@target` says what the plugin is written for:

- `@target Reactor`: RPG Reactor only.
- `@target MZ Reactor`: RPG Reactor and RPG Maker MZ.
- `@target MZ`: RPG Maker MZ.

[Writing Plugins](PLUGIN-DEVELOPMENT.md) has the full list.

## 2. Turn it on

1. Open **Plugins › Plugin Manager**. The **Game Plugins** tab lists every plugin in `js/plugins/`.
2. Tick your plugin and set its parameters.
3. Drag it to where you want it in the load order.
4. Click **Save Changes**. This writes the list to `js/reactor_plugins.js`.

The plugin's details show what it is written for, read from `@target`.

## 3. Playtest

1. Press **Ctrl+R** to playtest.
2. In the game window, press **F8** to open the developer tools, and check the console for errors.

To see which runtime build is running, type `RPG_REACTOR_RUNTIME_REVISION` in the console.

## Good habits

- Wrap the plugin in a function that runs at once (`(() => { ... })();`), so its variables stay its own.
- When you replace a method, call the one you replaced (`_original.call(this, ...)`). Other plugins that change the same method then keep working.
- To react to something that happened (damage dealt, a battle ending, a door opening), listen to [`ReactorEvents`](RUNTIME-EVENTS.md) instead of replacing engine methods.
- A plugin that should also run in RPG Maker checks for RPG Reactor first:

```js
if (Utils.REACTOR_NAME === "Reactor") {
    ReactorEvents.on("battleEnd", ({ result, escaped }) => {
        console.log("Battle finished:", result, escaped ? "(escaped)" : "");
    });
}
```

## Next

- [Parameters & Plugin Commands](PLUGIN-PARAMETERS-AND-COMMANDS.md): settings the Plugin Manager edits, and commands for events.
- [Reactor Globals](PLUGIN-GLOBALS.md): the objects RPG Reactor adds for plugins.
- [Plugin API Reference](PLUGIN-API.md): every function and command meant for plugins, generated from the source code.
