# Resource Pools

RPG Maker MZ gives every battler three resource pools: HP, MP and TP. RPG Reactor lets you turn MP or TP off for a whole project, for example in a game with no magic or one where TP means nothing. This page covers that, how to shorten the trait picker to match, and the planned support for extra pools such as Stamina or Rage.

## Turning MP or TP off

1. Open **Database › System 1 › Resource Pools**.
2. Untick **Use MP** or **Use TP**. Both are ticked by default.
3. Save the database.

If you renamed a pool in Terms, the tick shows that name too, for example *Use MP (Mana)*. HP cannot be turned off. While TP is off, **Display TP** in **System 1 › Options** is greyed out.

### In the game

While a pool is off:

- Skills cost nothing in that pool. A skill priced in it stays usable, and no cost is shown.
- TP is not gained (from damage, regeneration or skill and item use) and stays at 0.
- The pool's gauge is left out of the stock menu, skill, status and battle windows, and the gauges below move up. This includes the RPG Maker 2000/2003 window styles and MV windows.
- The battle log does not write MP or TP damage lines.
- Reactor menus and battle HUDs remove the pool's gauge, label, number and custom parts, and move the parts below up. A panel drawn over its own picture keeps its slots where they are.
- The tactical HUD shows no gauge for it. In the action HUD, the remaining gauge takes the row.

What stays the same:

- Battlers still have `mp`, `mmp` and `tp`. Damage formulas, events and plugins that read them keep working.
- Item effects that recover MP or give TP still work on items that have them. The editor flags these instead (see below).

### In the editor

- **Skills › Invocation** and **Items › Invocation** hide the **MP Cost**, **TP Cost** and **TP Gain** fields while their pool is off. A record that still stores a value there keeps the field, with its label in the warning colour, marked *(off)*, saying the value is ignored.
- **Effects › Recover** leaves out the MP Recovery and TP Gain rows, unless the effect being edited is one of them.
- UI editor previews show skill costs as the game will.
- Pool fields use the project's Terms abbreviation: with MP renamed to *KI*, **MP Cost** reads **KI Cost**. The game's windows, HUDs and battle log already read Terms, so a rename shows everywhere.

## Shortening the trait list

**Database › System 1 › Trait List** has a tick for every trait, grouped like the trait picker's tabs (Rates, Param, Attack, Skill, Equip, Other). A tab's own tick switches its whole group.

- Unticked traits are left out of the trait picker, and so is any tab whose traits are all unticked.
- A trait already on a record keeps its row when you edit it.
- A new trait starts on the first trait that is shown.

The list only shortens the picker. The game ignores it, and traits already on records keep working.

## Reference

### Data

Both keys are in `data/System.json` and exist only while something is turned off, so a project that never uses them is unchanged.

| Key | Value |
| --- | --- |
| `rrPoolsOff` | `["mp"]`, `["tp"]` or `["mp", "tp"]` |
| `rrHiddenTraits` | The trait codes unticked in **Trait List** |

### For plugin developers

Check whether a pool is on with `Game_BattlerBase.isPoolOn(key)`, or from a window with `this.isPoolHidden(key)` (`Window_Base.prototype.isPoolHidden`). `key` is `"mp"` or `"tp"`.

These functions change their behaviour while a pool is off:

| Function | While the pool is off |
| --- | --- |
| `Game_BattlerBase.prototype.skillMpCost`, `skillTpCost` | Return 0 |
| `Game_Battler.prototype.initTp`, `chargeTpByDamage`, `regenerateTp`, `Game_Action.prototype.applyItemUserEffect` | Give no TP |
| `Window_StatusBase.prototype.placeBasicGauges`, `Window_BattleStatus.prototype.basicGaugesY` | Leave the gauge out and move the rest up |
| `Window_BattleLog.prototype.displayMpDamage`, `displayTpDamage` | Write nothing |
| `drawActorMp`, `drawActorTp`, `drawGaugeArea` (MV windows, `reactor_mv_compat.js`) | Draw nothing; the gauge area uses the no-TP layout |
| `ReactorUI.actorPanelLayout` (`reactor_ui.js`) | Remove the pool's parts from menus and battle HUDs |
| `ReactorFightHud.unitLayout`, `ReactorActionHud.vitalsLayout` | Show no gauge |

Every skill list gets its cost from `skillMpCost` and `skillTpCost`, so a plugin that draws costs through them follows the setting.

Plugins that draw HP, MP and TP with their own sprites, such as the VisuStella Battle Core and Core Engine gauges, do not read this setting. Hide MP or TP through that plugin's own settings.

## Planned: extra pools

Extra pools are not built yet. This section describes the plan so you know what is coming.

A project will define its own pools, such as Stamina, Rage, Ammo, Heat or Focus, on a **Database › Resource Pools** page, stored in `System.json` as `rrPools`:

```json
{
  "id": "rage",
  "name": "Rage",
  "abbr": "RG",
  "max": { "kind": "fixed", "value": 100 },
  "color": ["#c0392b", "#e67e22"],
  "start": "empty",
  "regen": { "perTurn": 0, "percent": false },
  "onDamage": 0,
  "keepAfterBattle": false,
  "show": { "battle": true, "menu": false },
  "classes": []
}
```

- **`max`** is a fixed number, a share of a parameter (for example 50% of Max MP), or a formula.
- **`start`** is `full`, `empty` or a percentage, applied at battle start unless `keepAfterBattle` is on.
- **`regen`** and **`onDamage`** refill the pool each turn or when HP is lost.
- **`classes`** limits the pool to some classes; empty means everyone. Enemies get it through a note tag such as `<pool rage: 50>`.

Planned uses:

- **Skill costs** in any pool, several per skill, stored as `rrCosts: [{ "pool": "rage", "amount": 30 }]` beside MZ's `mpCost` and `tpCost`.
- **Damage formulas**: `a.pool('rage')`, `a.poolMax('rage')` and `a.poolRate('rage')`, and a pool damage type.
- **Traits** for pool max, regeneration, cost rate, charge rate and keeping the pool after battle, on a **Pools** tab of the trait picker. MZ ignores them on export.
- **Display**: gauges in stock windows and in Reactor menus and HUDs (`pool:<id>`), and a `\PL[rage]` text code.
- **Saves**: pool values are saved with each battler. Older saves load with every pool at its start value.
- **Plugins**: when VisuStella Skills & States Core or a similar plugin handles skill costs, Reactor will leave costs to it and still offer `a.pool()`. The importer will convert recognised cost note tags, such as `<Rage Cost: 20>` (YEP) and `<Cost: 20 Rage>` (VisuStella), when the project has a pool of that name.

The first version is planned to cover one pool with storage, start value and per-turn regeneration, one extra skill cost, a battle gauge and `a.pool(id)` in formulas. Traits, effects, pool damage, menus, the importer and plugin settings come after.
