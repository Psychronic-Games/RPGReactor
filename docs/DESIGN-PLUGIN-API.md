# Plugin API Roadmap (Proposal)

This page lists what RPG Reactor's plugin API offers now and what is proposed next. Everything proposed here is a plan, not a promise: names and details can change before it is built.

## Goals

1. A plugin says it is written for RPG Reactor and which engine version it needs.
2. A plugin changes engine behavior through named, ordered, removable hooks, and the editor and the runtime can say which plugin changed what.
3. Plugin authors get a reference that always matches the code.
4. Plugins stay plain JavaScript loaded by script tags, with no TypeScript toolchain, compile step or bundler in the engine. An author may write in TypeScript and build with its own compiler: `editor/types/reactor.d.ts` is generated from the runtime (see [Plugins in TypeScript](PLUGIN-DEVELOPMENT.md#plugins-in-typescript)). MZ and MV plugins run unchanged, and aliasing keeps working.

Plugins are trusted code with full access, as in MZ: there is no sandbox. `Utils.RPGMAKER_NAME` stays `"MZ"`, because plugins written for several engines branch on it.

## Built

- **`@target`.** The Plugin Manager reads it, shows what a plugin is written for, and warns about a game plugin on the Editor Plugins tab or an editor plugin on the Game Plugins tab. Values: `Reactor` (or `RPGReactor`), `MZ`, `MV`, `ReactorEditor`, and combinations such as `MZ Reactor`. See [Writing Plugins](PLUGIN-DEVELOPMENT.md).
- **Editor plugins.** `@target ReactorEditor` plugins in a project's `js/editor-plugins/` add menu entries, toolbar buttons, panels over the map, and code that runs at moments such as opening a map or saving. See [Writing Plugins](PLUGIN-DEVELOPMENT.md#editor-plugins).
- **Engine identity.** `Utils.REACTOR_NAME` is `"Reactor"`, and `RPG_REACTOR_RUNTIME_REVISION` names the runtime build.
- **Functions for plugins.** A set of functions is official for game plugins and events: lighting, models, ground, characters, vehicles, on-map battles and Steam.
- **Generated reference.** The [Plugin API Reference](PLUGIN-API.md) is written from the code: the official functions with their parameters and comments, RPG Reactor's plugin commands (checked against every registration in the runtime), and the editor plugin interface. A test fails when the page and the code differ.
- **Runtime events.** [`ReactorEvents`](RUNTIME-EVENTS.md) tells a plugin what happened in a battle, an on-map battle, a door or a vehicle, without replacing any method. The proposed hooks follow its rules.

Today, changing engine behavior still means replacing a prototype method, usually as an alias, with no declared order between plugins that change the same method. The editor can name which plugin replaced a method, but not what it changed or in what order.

## Proposed

### Header annotations

```js
/*:
 * @target MZ Reactor
 * @reactorVersion 0.99.3
 * @base RR_ShazMultiFog
 * @orderAfter RR_ShazMultiFog
 * @plugindesc Fog layers that follow the camera.
 * @author Someone
 */
```

| Annotation | Meaning |
| --- | --- |
| `@reactorVersion` | The oldest RPG Reactor version the plugin works on. |
| `@base` | A plugin that must be installed and turned on. |
| `@orderAfter` / `@orderBefore` | Load order relative to another plugin. |

The Plugin Manager would warn when `@reactorVersion` is newer than the editor's engine, a `@base` plugin is missing or off, or the list breaks an order rule, and offer to reorder. The warnings would be advice only: nothing would stop a project from running.

The runtime would add `Utils.REACTOR_VERSION` and `Reactor.requires(version, pluginName)`. A plugin calls `requires` when it loads; on an older engine it reports one clear error naming the plugin and both versions, instead of failing later on a missing method.

### The `Reactor` namespace

One global, defined in `reactor_core.js` so it loads before every plugin:

```js
Reactor.version        // "0.99.3"
Reactor.revision       // "20260930.12"
Reactor.requires(version, pluginName)
Reactor.events         // the existing ReactorEvents
Reactor.hooks          // see Hooks
Reactor.plugin(name)   // this plugin's parameters and header, as the Plugin Manager saved them
```

The existing globals (`ReactorEvents`, `Reactor3D`, `ReactorUI`, `ReactorQuests`) stay where they are. The namespace points at them, so code that uses them today keeps working.

### Hooks

```js
// Change what a method does.
const hook = Reactor.hooks.around("Game_Actor.prototype.gainExp", function(original, exp) {
    return original.call(this, Math.round(exp * 1.5));
}, { plugin: "DoubleXP" });

// Run code before or after it, without touching its result.
Reactor.hooks.before("Scene_Map.prototype.start", function() { /* ... */ }, { plugin: "MapIntro" });
Reactor.hooks.after("Game_Party.prototype.gainGold", function(result, amount) { /* ... */ }, { plugin: "GoldLog" });

hook.remove();
Reactor.hooks.list("Game_Actor.prototype.gainExp");   // [{ plugin, kind, priority }]
Reactor.hooks.report();                              // every hooked method, for the console
```

How hooks would behave:

- **Target.** A string, `"Class.prototype.method"` or `"Namespace.method"`. An unknown target throws when the hook is installed, naming the plugin.
- **Order.** Hooks run by `priority` (default 0), then in plugin load order. `around` hooks nest in that order; `before` hooks run before them and `after` hooks after.
- **Results.** Only `around` can change the arguments or the result. The return values of `before` and `after` are ignored.
- **Errors.** A `before` or `after` hook that throws is reported with its plugin's name and skipped. An `around` hook's error goes up to the caller, reported with its plugin's name.
- **Cost.** A method nobody hooks is untouched. A hooked method costs one extra call and a loop over its hooks.
- **Removal.** `remove()` takes one hook out. When the last one goes, the method is restored.
- **Aliases.** Hooks and ordinary aliases work together in load order. A plugin that aliased the method earlier runs inside the hook chain; one that aliases it later wraps the whole chain. A plugin that replaces the method without calling the original bypasses every hook; in a playtest, RPG Reactor would warn when that happens and name the hooks that stopped running.
- **Editor.** Because the target is a string, the editor's help could say which plugin hooks a method, and how.

Limit: hooks on static members of MZ's display classes (scenes, windows, sprites) would not be supported at first. `hooks.around` would reject them with a clear message. Hooks on their prototype methods would work.

### Registries

Some extension points suit registering something better than hooking a method. Each would get a `Reactor.register(kind, id, definition)` entry, built when a real plugin needs it:

| Kind | Replaces today's |
| --- | --- |
| `textCode` (`\X[n]` message and description codes) | Aliasing `Window_Base.prototype.processEscapeCharacter` / `convertEscapeCharacters` |
| `uiNode` (User Interfaces node types) | No plugin path today |
| `sequenceStep` (Action Sequence step types) | No plugin path today |

`PluginManager.registerCommand` stays the way to add plugin commands.

### Editor help and a plugin checker

- **JSDoc** on the `Reactor` namespace, `ReactorEvents` and the MZ classes, so VS Code can offer completion and type checking in plain `.js` plugins (with an optional `// @ts-check` line).
- **A plugin checker**, `node editor/build-scripts/check-plugin.cjs <plugin.js>`, and the same report in the Plugin Manager: the plugin's header, the hooks it installs, the methods it replaces, and any engine members it calls that do not exist.

### Order of work

1. The rest of the header: `@reactorVersion`, `@base`, `@orderAfter`, `@orderBefore`, their warnings, `Utils.REACTOR_VERSION` and `Reactor.requires`.
2. Hooks and the `Reactor` namespace.
3. The plugin checker.
4. Registries, one at a time, as plugins ask for them.

## Open questions

- Whether an `after` hook may replace the result, or only `around` can.
- Whether hooks cover the MV compatibility layer's classes at first.
