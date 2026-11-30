# Writing Plugins

RPG Reactor runs two kinds of plugin: game plugins, which change the game, and editor plugins, which add to the editor. This page covers both, with an example of each from the Demo.

New to plugins? Start with [Your First Plugin](PLUGIN-FIRST-PLUGIN.md), then read [Parameters & Plugin Commands](PLUGIN-PARAMETERS-AND-COMMANDS.md), [Reactor Globals](PLUGIN-GLOBALS.md) and the [Plugin API Reference](PLUGIN-API.md).

## The two kinds

The Plugin Manager has a tab for each kind:

| | Game plugins | Editor plugins |
|---|---|---|
| What they change | The game the player plays | RPG Reactor's editor, for one project |
| Where they live | `js/plugins/Name.js` | `js/editor-plugins/Name.js`, with its own files (icon, pictures) in `js/editor-plugins/Name/` |
| Their list | `js/reactor_plugins.js` (**Plugin Manager › Game Plugins**) | `js/reactor_editor_plugins.js` (**Plugin Manager › Editor Plugins**) |
| When they run | Each time the game starts, and in playtests | Each time the project opens in the editor, and again when the list is saved |
| In a game build | Yes | Never |

Both kinds are plain JavaScript files with the same header (`@plugindesc`, `@author`, `@param`, `@command`, `@help`). The Plugin Manager shows their descriptions, help and parameters the same way. There is no build step.

## Game plugins

### RPG Maker plugins

MZ plugins run unchanged. MV plugins run through RPG Reactor's MV compatibility layer. Drop a plugin from either into `js/plugins` and turn it on in the Plugin Manager.

`Utils.RPGMAKER_NAME` is always `"MZ"`, so plugins written for several RPG Maker versions take their MZ path.

### What a plugin is written for: `@target`

A plugin's `@target` line says what it is written for. The Plugin Manager shows it beside the author, and warns when a plugin is on the wrong tab.

| `@target` | What it is |
|---|---|
| `Reactor` | A game plugin written for RPG Reactor. It can use what RPG Maker does not have: 3D maps and lighting, models, Battle Rooms, tactical and action battles, vehicles, online play, Steam. `RPGReactor` means the same. |
| `MZ` | An RPG Maker MZ plugin. RPG Reactor runs it unchanged. |
| `MZ Reactor` | Written for both: it works the MZ way, and uses RPG Reactor's features when it finds them. |
| `MV` | An RPG Maker MV plugin, run through the MV compatibility layer. |
| `ReactorEditor` | An editor plugin (see [Editor plugins](#editor-plugins)). |

A plugin written for RPG Reactor can check that it is running in RPG Reactor, so it fails cleanly if someone copies it into an RPG Maker project:

```js
/*:
 * @target Reactor
 * @plugindesc What it does.
 */
(() => {
    // Copied into an RPG Maker project by mistake, it says so instead of failing halfway.
    if (typeof Reactor3D === 'undefined') {
        console.warn('MyPlugin is written for RPG Reactor.');
        return;
    }
    // ...
})();
```

`globalThis.RPG_REACTOR_RUNTIME_REVISION` names the runtime build, for example `"20261122.1"`.

### What a game plugin can call

The [Plugin API Reference](PLUGIN-API.md) has each function's parameters, and RPG Reactor's plugin commands with their arguments.

| Area | Functions |
|---|---|
| Lighting on a 3D map | `Reactor3D.setMapAmbient({ intensity, color }, frames)`, or `Reactor3D.setMapAmbient(null)` to return to the map's own light; `Reactor3D.switchLight(target, 'on' \| 'off' \| 'toggle')`; `Reactor3D.transformLight(target, values, frames)`. `target` is a light's id or a `#tag` (a light named `lamp #village` has the tag `village`). |
| Models | `Reactor3D.transformModel(character, { offset, rotate, scale }, frames)`, `Reactor3D.playModelAnimation(character, name, options)` |
| Ground | `Reactor3D.deriveElevation(mapData, flags, options)`, `Reactor3D.stairAt(mapData, x, y)` |
| Characters | `character.reactorIsWalking()` |
| Vehicles | `ReactorVehicles.Drive.state()` |
| Battles on the map | `$gameFight.commandVehicleAttack()` |
| Steam | `ReactorSteam.available()`, `ReactorSteam.unlock(apiName)`, `ReactorSteam.stat(name)`, `ReactorSteam.setStat(name, value)`. See [Putting your game on Steam](STEAM-FOR-GAMES.md). |
| Watching a battle | `ReactorEvents`. See [Runtime Events](RUNTIME-EVENTS.md). |

RPG Reactor's own event commands are plugin commands of the plugin `RPGReactor` (for example `AmbientLight`, `LightSwitch`, `QuestSet`, `SteamAchievement`). A plugin can run one the way an event does:

```js
PluginManager.callCommand(interpreter, 'RPGReactor', 'LightSwitch', { target: '#village', state: 'on' });
```

A `Reactor` namespace, named and ordered hooks in place of aliasing, and the `@reactorVersion` and `@orderAfter` annotations are planned. See the [Plugin API Roadmap](DESIGN-PLUGIN-API.md).

### Example: RR_DayNight

The Demo includes `template/Demo/js/plugins/RR_DayNight.js` (`@target Reactor`), turned off. It runs an in-game clock that moves a 3D map's ambient light through night, dawn, day and dusk, and turns on the lamps of one tag at night.

- The clock is saved with the game.
- An event can read and set the hour through a variable.
- It has three plugin commands: Set Hour, Pause Clock and Resume Clock.
- Copied into an RPG Maker project, it says it needs RPG Reactor and does nothing.

To try it, turn it on in **Plugin Manager › Game Plugins** and playtest a 3D map. North Haven's lamps are tagged `village`.

## Editor plugins

An editor plugin adds to the editor without changing the editor's source: a menu entry, a toolbar button, a panel over the map, or something done when a map opens or the project is saved. It belongs to its project, in `js/editor-plugins/` beside the game's plugins, and runs when that project opens.

Anything a plugin brings with it (an icon, pictures) goes in a folder named after it, `js/editor-plugins/Name/`. The plugins folder then holds one script per plugin and nothing else.

### The header

```js
/*:
 * @target ReactorEditor
 * @plugindesc What it adds to the editor.
 * @author You
 *
 * @param Some Setting
 * @type boolean
 * @default true
 *
 * @help
 * How to use it.
 */
```

### The interface: `ReactorEditor`

A plugin asks `ReactorEditor.plugin(name)` for its context once, then adds to the editor through it:

```js
const plugin = ReactorEditor.plugin('MyPlugin');   // its context; the name is the file's
plugin.parameters                                  // as the Plugin Manager saved them (strings)

plugin.addMenuItem({ label: 'Do Something', action: () => { /* ... */ } });   // under the Plugins menu

const button = plugin.addToolbarButton({           // on the main toolbar, in a Plugins group before the Forge's
    title: 'My Tool', icon: 'icon.svg',            // an SVG (or PNG) in js/editor-plugins/MyPlugin/, a URL, or SVG markup
    action: () => panel.toggle()
});
button.setActive(true);                            // highlighted like the toolbar's own buttons

const panel = plugin.addPanel({                    // a panel over the map's corner, with the editor's panel header
    id: 'main', title: 'My Panel', icon: 'icon.svg',
    render(body, panel) { body.textContent = 'Hello'; },
    onToggle: open => button.setActive(open)
});
plugin.file('picture.png')                         // a file in js/editor-plugins/MyPlugin/, as a URL the editor can load
panel.open(); panel.close(); panel.toggle(); panel.refresh();

plugin.on('projectOpened', detail => {});          // also: mapLoaded, beforeSave, saved, playtest, projectClosing
plugin.onDispose(() => {});                        // the project closes, or the list is saved again
plugin.notify('Done.');                            // a short message in the editor's own dialog

ReactorEditor.project        // { path, name }
ReactorEditor.database       // the database as the editor holds it: read it; change it through the Database
ReactorEditor.currentMap()   // the map open in the editor
ReactorEditor.version        // 1
```

Whatever a plugin adds through its context (menu entries, toolbar buttons, panels, listeners) is removed when the project closes. Anything else it changes, it must undo in `onDispose`.

A plugin's errors are caught and written to the editor's console (**Help › Developer Tools**), so they do not stop the editor.

### Example: RR_MapStats

The Demo includes `template/Demo/js/editor-plugins/RR_MapStats.js` in its Editor Plugins list. Turn it on there to see it.

- It puts a button with its own icon (`RR_MapStats/icon.svg`) on the main toolbar, and an entry under **Plugins**.
- Either one opens a panel over the map's corner that counts the map's events, building pieces, 3D models, lights and media surfaces.
- It counts again when a map opens or the project is saved.

Change the SVG, a label or what it counts, then save the file and save the Editor Plugins list. The editor shows the change at once, with no rebuild.

### Planned

Event commands of a plugin's own in the event editor, pages in the Database, Forge tools, and a folder of editor plugins shared by every project.

## Safety

Plugins of both kinds are code with full access: a game plugin during a playtest, an editor plugin in the editor. Turn on only plugins you trust.

- A project opened from the Steam Workshop has its game plugins turned off, and never carries editor plugins.
- A game build never includes `js/editor-plugins/` or `js/reactor_editor_plugins.js`.

## Testing

- **Game plugins:** playtest and press **F8** to open the console. A change to a plugin file shows at the next playtest.
- **Editor plugins:** open the editor's console with **Help › Developer Tools**. Saving the Editor Plugins list runs the plugins again, so you don't need to reopen the project.
