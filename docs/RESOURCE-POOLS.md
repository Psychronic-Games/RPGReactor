# Resource Pools

RPG Maker MZ gives every battler three resource pools: HP, MP and TP. RPG Reactor lets you turn MP or TP off for a whole project, shorten the trait picker to match, and define extra resource pools such as Stamina or Rage.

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

## Extra resource pools

Projects can define extra battler resource pools (such as Stamina, Rage, Ammo, Heat or Focus) in **Database › System 1 › Resource Pools › Extra Resource Pools**, stored in `System.json` as `rrPools`:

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

- **`max`** is a fixed number (`{ "kind": "fixed", "value": 100 }`), a percentage of a parameter (`{ "kind": "param", "paramId": 1, "rate": 50 }`), or a formula (`{ "kind": "formula", "expr": "a.level * 10" }`).
- **`start`** is `"empty"`, `"full"`, or a percentage (`0` to `100`), applied on battle start, battle end, and Recover All unless `keepAfterBattle` is on.
- **`regen`** refills (or drains) the pool each turn (`perTurn`, flat or percent of max). **`onDamage`** adds a flat amount whenever the battler takes HP damage.
- **`classes`** limits the pool to specific class IDs; empty means every actor has it. Enemies opt in via the note tag `<pool id: max>` (for example `<pool rage: 50>`).
- **Skill costs**: set per-pool costs on **Database › Skills › Invocation**, stored as `rrCosts: [{ "pool": "rage", "amount": 30 }]` beside MZ's `mpCost` and `tpCost`.
- **Formulas and scripts**: every battler exposes `a.hasPool(id)`, `a.pool(id)`, `a.poolMax(id)`, `a.poolRate(id)`, `a.setPool(id, value)`, and `a.gainPool(id, delta)`.
- **Display**: stock windows place `"pool:<id>"` gauges using `Sprite_Gauge` according to `show.battle` and `show.menu`, `Window_SkillList` draws custom pool costs with the pool's abbreviation and primary color, and messages support `\PL[id]` (party leader) or `\PL[actorId:id]`.
- **Saves**: values are saved on each battler in `_rrPools`. Older saves lazily initialize any missing pool to its start value.
- **Plugin compatibility**: turning off **Custom Resource Pools** in **Database › Reactor Features** (`rrFeatures.customResourcePools`) hides the editor controls and makes `Game_BattlerBase.customPools()` return empty so skill-cost plugins can handle custom resources without interference.
