# Reactor Features

RPG Reactor adds many things that RPG Maker MZ does not have, and popular plugins (VisuStella, Yanfly, Galv, SRD, MOG and others) add many of the same things. When your project uses such a plugin, turn off RPG Reactor's version so the two don't conflict. This page covers the **Reactor Features** page, how a plugin checks a feature, and how a new feature is registered.

## Turning a feature off

1. Open **Database › Reactor Features** (in the System section). Each feature has a tick.
   - **Basic** lists the features most projects meet.
   - **Advanced** lists engine-level and compatibility switches.
2. Untick the feature you want off.

When an enabled plugin in your plugin list does the same job, the feature's row says **Provided by plugin:** with the plugin's name, and offers **Turn off Reactor's version**.

When a feature is off:

- its Database fields are hidden;
- the game behaves as MZ does;
- data already entered is kept, so turning the feature back on restores it.

## Checking a feature from a plugin

The game asks `ReactorFeatures.on(id)` before using a feature. It returns `true` unless the project turned the feature off. An id that is not in the list is always on.

```js
if (ReactorFeatures.on("quests")) {
    // RPG Reactor's quests are in use
}
```

## The features

| id | Tier | Flag (default) | In the game when off | In the editor when off | Plugins that do the same job |
|---|---|---|---|---|---|
| `classEquipSlots` | Basic | `rrFeatures.classEquipSlots` (on) | `Game_Actor.classEquipSlots` returns null, so actors get MZ's one slot per type | **Classes › Equipment Slots** card hidden; `RREquipSlots.classSlots` / `resolve` ignore `rrEquipSlots`, and `settle` gives no class a list | VisuMZ_1_ItemsEquipsCore, YEP_EquipCore |
| `quests` | Basic | `rrFeatures.quests` (on) | `ReactorQuests.quests()` and `ReactorQuests.find()` return nothing, which removes the menu command, the tracker and the log | Quests page left out of the sidebar | YEP_QuestJournal, GS_QuestSystem, Galv_QuestLog*, MOG_QuestSystem. VisuMZ_2_QuestSystem is not listed: **Database › Quests** writes into it. |
| `mapLighting2D` | Basic | `rrFeatures.mapLighting2D` (on) | `Spriteset_Map.updateReactorLighting2D` draws no flat lights | The Lighting tool stays, since it also places 3D lights | Community_Lighting*, TerraxLighting*, Terrax_Lighting*, KhasUltraLighting, OcRam_Lights, VisuMZ_2_LightingEffects |
| `unsellableItems` | Basic | `rrFeatures.unsellableItems` (on) | `Window_ShopSell.isEnabled` (`reactor_windows.js`) and `cannotSell` (`reactor_ui.js`, the custom-interface shop) ignore `rrNoSell`, so only MZ's price-0 rule greys an item out | The **Can't be sold** box beside **Price** on Items, Weapons and Armors hidden | VisuMZ_1_ItemsEquipsCore, YEP_ShopMenuCore |
| `enemyRanges` | Basic | `rrFeatures.enemyRanges` (on) | `Game_Enemy.rrRoll` returns null (base parameters, EXP and Gold) and `rrDropCount` returns 1 | **Stat Variance %**, the EXP and Gold maximum boxes, and each drop's **Qty** range hidden on Enemies | YEP_EnemyLevels, VisuMZ_3_EnemyLevels, YEP_ExtraEnemyDrops, VisuMZ_3_ExtraEnemyDrops |
| `spriteTransforms` | Basic | `rrFeatures.spriteTransforms` (on) | `Game_CharacterBase.reactorMirror`, `reactorFlip`, `reactorRotate` (and the 3D map's `reactorRotate`) and `Game_Event.reactorSetupPageImage` do nothing | Rotate, Mirror ON/OFF, Flip ON/OFF and Reset Image left out of **Set Movement Route**'s buttons; the event page's Mirror / Flip / Rotation row hidden | VisuMZ_1_EventsMoveCore, MOG_CharacterMotion |
| `animationFit` | Basic | `rrFeatures.animationFit` (off) | `Sprite_Animation.reactorFitsTarget` is false, so every animation keeps its own Scale | **Fit to Target** hidden on Animations; the size settings hidden under the tick | (none) |
| `commonEventHooks` | Basic | `rrFeatures.commonEventHooks` (on) | `ReactorCommonEventHooks.idFor` returns 0, so no lifecycle Common Event hooks run | **System 1 › Common Event Hooks** card hidden | VisuMZ_1_EventsMoveCore, YEP_CommonEventMenu, CGMZ_CommonEventTriggers* |
| `customResourcePools` | Basic | `rrFeatures.customResourcePools` (on) | `Game_BattlerBase.customPools` returns empty, so custom pool costs, regen, gauges and `\PL[id]` are inactive | Extra pools editor in **System 1 › Resource Pools** and custom pool cost inputs on Skills hidden | VisuMZ_1_SkillsStatesCore, YEP_SkillCore |
| `subgridTiles` | Basic | `rrFeatures.subgridTiles` (on) | `Tilemap.setTileDecals` ignores `$dataMap.rrTileDecals` so no sub-grid tile decals render | Map toolbar snap selector disabled (locks to standard Grid) | GALV_LayerGraphicsMZ |
| `mobileTouchControls` | Basic | `rrFeatures.mobileTouchControls` (on) | `ReactorTouchControls.shouldEnable` returns false, so no virtual touch gamepad overlay is attached | (none) | VirtualPad, GALV_ScreenButtonsMZ, MBS_MobileDirPad |
| `enemyEquipment` | Basic | `rrFeatures.enemyEquipment` (off) | `Game_Enemy.equips` and `equipSlots` return nothing and `changeEquip` refuses, so `weapons`, `armors`, parameters and traits include no equipment | **Equipment...** button and the **Equipment Bonus** and **Equipped Total** columns hidden on Enemies; **Change Enemy Equipment** left out of the command picker | (none) |
| `enemyItems` | Basic | `rrFeatures.enemyItems` (off) | `Game_Enemy.numItems` returns 0, `gainItem` refuses and `rrPatternItem` returns null, so an enemy holds nothing, an action pattern row that names an item is never valid, and an item a battler uses comes from the party as before (`rrOwnItemCount` returns null), and nothing carried drops (`rrLeftoverDrops` returns nothing) | **Items...** button and the **Type** choice in the action pattern dialog hidden on Enemies; **Change Enemy Items** left out of the command picker | (none) |
| `enemyLevels` | Basic | `rrFeatures.enemyLevels` (off) | `DataManager.bridgeEnemyLevels` leaves the enemies as they are, so a level comes only from a plugin, such as a `<Level: x>` note tag | **Level** hidden on Enemies | YEP_EnemyLevels. VisuMZ_0_CoreEngine and VisuMZ_3_EnemyLevels are not listed: they read the **Level** set here. |
| `enemyForesight` | Basic | `rrFeatures.enemyForesight` (off) | `ReactorForesight` does nothing, so every enemy picks its action by its patterns and ratings as before | **Thinks Ahead %** hidden on Enemies | (none) |
| `hitAnimations` | Basic | `rrFeatures.hitAnimations` (off) | `ReactorHitAnimations` plays no animation by the result of a hit, rolls no critical early, and adds nothing to a battle's preload | **Hit Animations** section hidden on Skills, Items, Weapons, Enemies and **System 1**, and the **Elements** page hidden | (none) |
| `hitFrames` | Basic | `rrFeatures.hitFrames` (off) | `ReactorHitFrames` reads no `rrHitFrames`, so hits land when the battle system lands them, and `rrSequenceHits` has no effect | **Hit Frames** box hidden on Animations, and the line comparing hits with hit frames on Skills and Items; the choice for VisuStella action sequences hidden under the tick | (none) |
| `damageBreakdown` | Basic | `rrFeatures.damageBreakdown` (off) | `ReactorDamageBreakdown.install` does nothing, so no damage method is watched. It does nothing outside a playtest either | (the tick is the only switch) | (none) |
| `mapBattles` | Advanced | `rrFeatures.mapBattles` (on) | `ReactorFight.resolveMode` and `modeInForce` return `classic` | Combat card (`RRTactics.createSection`) hidden on every page | SRPG_core*, AlphaABS*, Alpha_ABS*, QABS, MOG_ChronoEngine |
| `equipSlotLayouts` | Advanced | `rrFeatures.equipSlotLayouts` (on) | `Game_BattlerBase.slotLayout` returns null and `Game_Actor.fitEquipSlots` sees no layouts, so a Slot Type that picked a layout is Normal | **Types › Slot Layouts** section hidden; the Slot Type trait offers Normal and Dual Wield (a saved choice is kept, by number); `RREquipSlots.layouts` / `layoutFor` find none | VisuMZ_1_ItemsEquipsCore, YEP_EquipCore |
| `higherLimits` | Advanced | `rrHigherLimits` (off) | `Game_Party.rrHigherLimits` (maxItems, maxGold, the shop's digits) | (the tick is the only switch) | VisuMZ_0_CoreEngine, YEP_CoreEngine, YEP_BaseParamControl |
| `multiFrames` | Advanced | `rrMultiFrames` (on) | Character sheets are cut into MZ's three frames | (the tick is the only switch) | Galv_CharacterFrames*, GALV_CharacterFrames* |
| `skipTitle` | Advanced | `rrSkipTitle` (off) | The title screen shows as in MZ (`Scene_Boot` reads the flag) | (the tick is the only switch) | \*SkipTitle\*, \*TitleSkip\* |

In the plugin lists, `*` matches anything: `Galv_QuestLog*` matches every plugin whose name starts with `Galv_QuestLog`.


## Damage Breakdown

Turn on **Damage Breakdown** to see, in a playtest or a battle test, how each hit came to its number. A panel at the right of the game lists the steps of the newest hit and names the five before it:

- the chances to hit, evade and land a critical;
- the formula and its result, then each step that changed the value: element, the target's damage and recovery rates, critical, variance, guard, rounding;
- **Changed in the calculation**, **after the variance**, **before it landed**, **as it landed** or **as it was taken**: what plugins made of it, with the plugins that touched that method. When several did, the one responsible can't be told: the last four loaded are named and the rest counted. A plugin that changes several things at once shows as one step. Without a name, the engine did it, such as the rate of a timed hit;
- what the target really lost or gained, and any other HP or MP that moved during the hit, such as a drain.

Steps that changed nothing are left out. **Ctrl+F10** hides and shows the panel, and the game remembers it. The panel takes no clicks, and its words are English. In the console, `ReactorDamageBreakdown.print(5)` writes the last five, and `ReactorDamageBreakdown.records` holds the last 50.

It only watches: the damage is worked out once, by the game's own rules, as it is without the panel. Players never see it.

## Where the settings are stored

Each feature's flag is stored in `System.json` under `rrFeatures.<id>`, only while it differs from the default. A project that never opens the page keeps a clean `System.json`.

Three features use older flags of their own:

- `multiFrames` uses `rrMultiFrames`. It is on by default and stores `false` when unticked. With it on, `[NF]` and `[FN]` sheets are recognized; `rrMultiFrames: false` keeps three-frame slicing, and survives export, save and reopen.
- `skipTitle` uses `rrSkipTitle`. It is off by default and stores `true` when ticked.
- `higherLimits` uses `rrHigherLimits`. Its tick on this page is the only switch for it.

The compatibility rules for imported games are separate: they stay off unless an import turns them on.

## Features not on the page

These RPG Reactor features overlap with plugins but have no tick yet. They are always on.

| Feature | Where | Plugins in the same space |
|---|---|---|
| Follower trail and formation movement | `runtime/reactor_objects_followers.js` | VisuMZ_1_EventsMoveCore, YEP_FollowerControl-style plugins |
| 8-direction sheets and diagonal movement | `reactor_sprites.js` (`rrFacing8`) and followers | VisuMZ_1_EventsMoveCore, Galv_DiagonalMovement, QMovement |
| Speaker faces and name box | `reactor_speaker_face.js`, `rrNameBox` | VisuMZ_1_MessageCore, YEP_MessageCore |
| Controls and key remapping | `reactor_controls.js`, **Database › Controls** | YEP_KeyboardConfig, VisuMZ_1_OptionsCore |
| Image layers (parallax-mapping layers) | `reactor_image_layers.js` | OrangeOverlay, Galv_LayerGraphics* |
| Picture extensions | `reactor_picture_extensions.js` | VisuMZ_4_ExtraPictures-type plugins |
| 3D maps, physics (jump, fall, swim), Reactor vehicles | `reactor_3d*.js`, `reactor_physics.js`, `reactor_vehicles*.js` | MZ3D, Mode7 plugins. These are already opt-in per map or event. |
| Battle presentation and action sequences | `reactor_battle_presentation.js` | VisuMZ_1_BattleCore, YEP_BattleEngineCore, YEP_ActSeqPack* |
| Touch UI | `rrTouchUiOff` | (already has its own flag) |
| Random amounts on Change Gold / Items / Weapons / Armors (operand type 2) | `Game_Interpreter.operateValue` | Not part of `enemyRanges`: none of its plugins does this. MZ would read operand type 2 as a variable, so turning it off would turn an existing Random step into a variable read. |
| 2000/2003 and XP/VX compatibility rules | `rrLegacy*` in **System 2 › Compatibility**; `rrRgss*` (no tick, set by the XP/VX/VX Ace importers) | Off by default and turned on only by an import. They don't compete with plugins, so they are not on this page. |

## Adding a feature to the registry

This section is for people working on RPG Reactor itself. These files hold the registry:

| Part | File |
|---|---|
| Registry (labels, tiers, flags, defaults, plugin lists) | `editor/src/ReactorFeatures.js` |
| Game side (`ReactorFeatures.on(id)`) | `runtime/reactor_features.js` (loaded right after `reactor_core_io.js`) |
| The Database page | `editor/src/database/DatabaseFeaturesEditor.js` |
| Tests | `editor/tests/reactor-features.test.cjs` |

To add a feature:

1. Add a record to `FEATURES` in `editor/src/ReactorFeatures.js`:

   ```js
   {
       id: 'unsellableItems', tier: 'basic', flag: 'rrFeatures.unsellableItems', default: true,
       label: 'Unsellable Items',
       description: 'Items and equipment marked as not for sale.',
       plugins: ['VisuMZ_1_ItemsEquipsCore', 'YEP_ShopMenuCore']   // '*' matches anything: 'Galv_QuestLog*'
   }
   ```

   Add `pending: true` while the feature is still being built. The page leaves out a pending feature.
2. Add the same id, flag and default to `FLAGS` in `runtime/reactor_features.js`. A test fails when the two tables differ.
3. **Game:** where the feature acts, ask first. Treat a missing registry as the default, because some test harnesses load single runtime files without it.

   ```js
   if (typeof ReactorFeatures !== "undefined" && !ReactorFeatures.on("unsellableItems")) return /* MZ's behaviour */;
   ```

   Put one check at the feature's entry point: the function every other part asks. Examples: `Game_Actor.classEquipSlots`, `ReactorQuests.quests`, `ReactorFight.resolveMode`.
4. **Editor:** before drawing the feature's fields, ask `window.ReactorFeatures.on(id, databaseManager.getSystem())`, and skip the card or row when it is off. For a whole Database page, add `feature: '<id>'` to its entry in `DatabaseEditorUI.NAV_SECTIONS`, and the sidebar leaves the page out.
5. Put the label and description through `tText`, with translations in all 17 locales in an `I18nManager.js` block.
6. Remove `pending`, and add the feature's off case to `reactor-features.test.cjs`.
