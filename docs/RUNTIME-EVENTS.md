# Runtime Events

`ReactorEvents` tells a plugin what happened in the game: in a battle, in a battle on the map, at a door on a 3D map, and in a vehicle. Listen to it instead of replacing engine methods when your plugin only needs to know that something happened. This page covers how to listen, how the feed behaves, and every event with its fields.

## Listening to an event

`ReactorEvents` is defined in `runtime/reactor_core.js`, which loads before every plugin, so you can subscribe when your plugin loads. In the console it is also `$reactorEvents`.

```js
const off = ReactorEvents.on("hpChanged", ({ battler, delta, before, after }) => {
    if (battler.isActor() && delta < 0) tally(battler, before - after);
});
// later
off();
```

Each event is sent from the one engine method that every route to it passes through. For example, every change of HP (a damage formula, the *Recover HP* effect, regeneration, drain, the *Change HP* event command, a script) goes through `Game_Battler.prototype.gainHp`, which sends `hpChanged`. A listener on `hpChanged` sees them all. A plugin that wraps several methods to count the same thing can miss a route, or record something after the death it was meant to describe.

## How the feed behaves

- **It changes nothing.** The events are extra statements inside the engine's own methods. Plugins that already wrap those methods run as before, and the MZ plugin API is unchanged.
- **Listeners observe, they don't decide.** Return values are ignored. Payloads and the battlers and actions in them are the engine's own objects, not frozen copies: treat them as read-only, because a change can affect later listeners or the game.
- **Synchronous, in subscription order.** `emit` returns after the last listener returns. For subscriptions made when plugins load, the order is the plugin load order.
- **Isolated.** A listener that throws is reported with `console.error` and skipped. The listeners after it still run, and the game continues.
- **Changes apply to the next event.** Subscribing or unsubscribing inside a listener takes effect from the next `emit`. The one in progress goes to the listeners as they were when it began.
- **Free while idle.** An event nobody listens to costs one property read.

## API

| Method | What it does |
|---|---|
| `ReactorEvents.on(name, listener)` | Subscribes. Returns a function that removes exactly this subscription. Throws `TypeError` if `listener` is not a function. |
| `ReactorEvents.once(name, listener)` | Subscribes for one delivery, and unsubscribes before the listener runs. Returns a function that unsubscribes early. |
| `ReactorEvents.off(name, listener)` | Removes one subscription. Does nothing for a listener that is not subscribed. |
| `ReactorEvents.emit(name, payload)` | Sends `payload` to every listener of `name`. The engine calls this. A plugin can send its own events: prefix their names (`myPlugin:thing`) so they can't collide with the engine's. |
| `ReactorEvents.listenerCount(name)` | How many listeners `name` has. |
| `ReactorEvents.cause` | Why things are changing right now: see [Why something changed](#why-something-changed). `null` when nothing known is going on. |
| `ReactorEvents.during(cause, work)` | Runs `work` at once and returns its answer. What changes in the meantime carries this cause. |
| `ReactorEvents.clear([name])` | Removes every listener of `name`, or of every event. For tests and reload tools; the engine never calls it. |

Every listener receives **one argument, a payload object**. New fields can be added to a payload later without breaking any listener.

## Why something changed

`hpChanged`, `mpChanged`, `tpChanged`, `battlerDied`, `battlerRevived`, `stateAdded` and `stateRemoved` carry a `source`: what the engine was doing when it happened, or `null` when it can't tell.

| Field | |
|---|---|
| `kind` | `string`: one of the kinds below, or a plugin's own |
| `subject` | `Game_Battler` or `null`: who did it |
| `action` | `Game_Action` or `null` |
| `item` | the skill or item, or `null` |
| `parent` | the source this one happened inside of, or `null` |

| `kind` | When |
|---|---|
| `action` | An action is applied to a target, with everything plugins do around it. `subject` is the user: for a counterattack the one who counters, for a reflected spell its caster. |
| `cost` | `subject` pays for the skill in `item` |
| `regeneration` | HP, MP or TP regeneration, and damage over time such as poison |
| `turnEnd` | A turn ends for the battler, and states and buffs wear off |
| `floor` | Damage floors |
| `event` | An event command: Change HP, MP, TP or State, for the party or the enemies, Script, and Plugin Command |

```js
ReactorEvents.on("battlerDied", ({ battler, source }) => {
    if (source && source.subject) credit(source.subject, battler);
});
```

- A death's `source`, in `battlerDied` and in the `stateAdded` of its state, is what took the last HP, also when a battle plugin holds the death back until the action is over (`VisuMZ_1_BattleCore`).
- Damage over time names nobody. Remember `source.subject` from `stateAdded` to know who poisoned whom.
- `source` covers what happens at once. Something a plugin delays until later frames has its own source, or none.
- A plugin can name its own cause. Prefix its kind:

```js
ReactorEvents.during({ kind: "myPlugin:thorns", subject: wearer }, () => attacker.gainHp(-5));
```

## Events

Each event names the engine method it is sent from. A test checks this list against the runtime source, so it lists every event the runtime sends.

**Battles.** These events come from the standard battle system. Some, such as `actionApplied` and `hpChanged`, also fire outside battle.

### `battleStart`

Sent at the end of `BattleManager.startBattle`. Every member is already in battle, and `$gameSystem.battleCount()` already counts this battle.

| Field | |
|---|---|
| `preemptive` | `boolean`: the party got a preemptive strike |
| `surprise` | `boolean`: the party was surprised |

### `battleEnd`

Sent at the end of `BattleManager.endBattle`.

| Field | |
|---|---|
| `result` | `0` victory, `1` escape or abort, `2` defeat (the engine's own result code) |
| `escaped` | `boolean`: true when the party escaped, either with the Escape command or because every member fled. False for an event's *Abort Battle*. It is the same flag the engine uses to call `$gameSystem.onBattleEscape()`. |

### `turnStart`

Sent at the end of `BattleManager.startTurn`, after `$gameTroop.increaseTurn()`.

| Field | |
|---|---|
| `turn` | `number`: `$gameTroop.turnCount()` for the turn that is starting |

### `turnEnd`

Sent at the end of `BattleManager.endTurn`.

| Field | |
|---|---|
| `turn` | `number`: `$gameTroop.turnCount()` for the turn that ended |

### `actionStart`

Sent at the end of `BattleManager.startAction`: after the subject has paid the action's cost and `applyGlobal` has run, and before the action reaches any target.

| Field | |
|---|---|
| `subject` | `Game_Battler`: who is acting |
| `action` | `Game_Action`: the engine's own instance |
| `targets` | `Game_Battler[]`: a **copy** of the target list. The engine empties its own list as it applies the action, so keep this copy if you need to know who was targeted. |

### `battlerTurnStart`

Sent when one battler's own turn begins, before it thinks or acts. In a battle system where the player picks the command when the actor's turn comes (Order Turn Battle), it is sent before the command window opens. A battler who can't act, or is made to act by *Force Action*, has a turn too.

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `turn` | `number`: `$gameTroop.turnCount()` |

### `battlerTurnEnd`

Sent when that turn is over: after the last of the battler's actions, and its states and buffs for the end of an action. Every `battlerTurnStart` is followed by one, also when the battle ends in the middle; then it comes before `battleEnd`. The fields are the same.

### `costPaid`

Sent after a battler paid for a skill, in and out of battle, when it cost anything. The amounts are what the battler really has less, whichever plugin decides the cost.

| Field | |
|---|---|
| `battler` | `Game_Battler`: who paid |
| `item` | the skill |
| `hp`, `mp`, `tp` | `number`: how much less of each. Negative if paying gave some back. |
| `gold` | `number`: how much gold the party paid for it |
| `pools` | `object`: how much less of each custom resource pool, by its id. Pools that did not change are left out. |

A copy of a battler that a plugin makes to try something out (can it afford two spells?) is not reported.

The engine takes MP and TP for a cost directly, so `mpChanged` and `tpChanged` are not sent for it. A plugin may pay through `gainHp`, `gainMp` or `gainTp`: then those are sent as well, with the source `cost`. Count one or the other.

### `actionEnd`

Sent at the start of `BattleManager.endAction`, before the engine may release the subject. For games made in MV, RPG Reactor replaces this method with MV's version, which sends the event too; a game gets one or the other, never both.

| Field | |
|---|---|
| `subject` | `Game_Battler`: who just finished acting |

`VisuMZ_0_CoreEngine` and some other plugins replace `BattleManager.endAction` without calling the original. Then the event is sent once their version has finished, so the subject may already have been released. `battlerTurnEnd` still comes after it.

### `actionApplied`

Sent at the end of `Game_Action.prototype.apply`, after `updateLastTarget`. It fires for **every** application, hits, misses and evasions alike, and outside battle too, since using an item from the menu goes through `apply`.

| Field | |
|---|---|
| `action` | `Game_Action`: the engine's own instance |
| `subject` | `Game_Battler`: `action.subject()` |
| `target` | `Game_Battler`: the battler this application was for (after substitution) |
| `result` | `Game_ActionResult`: **`target.result()`, live.** Read `missed`, `evaded`, `critical`, `hpDamage`, `mpDamage` and the added and removed states right away: the next `apply` on this target clears it. `isLanded()` is `isHit()` minus a hit that `dodged` turned aside, whose effects were skipped. |

A counterattack applies a new `Game_Action` whose subject is the counter-attacker. A reflected spell applies the original action back onto its own subject. Both go through `apply` and both send the event, so read `subject` and `target` rather than assuming the actor who chose the command.

### `hpChanged`

Sent at the end of `Game_Battler.prototype.gainHp`, after `setHp` has clamped the value and refreshed the battler.

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `delta` | `number`: the change that was **asked for**, signed. Negative is damage. |
| `before` | `number`: HP before |
| `after` | `number`: HP after, clamped to `[0, mhp]` |
| `source` | why: see [Why something changed](#why-something-changed), or `null` |

Every route that changes HP reaches `gainHp`: damage formulas (`executeHpDamage`), the *Recover HP* effect (`itemEffectRecoverHp`), regeneration (`regenerateHp`), drain (`gainDrainedHp`), the *Change HP* event command and `actor.gainHp(n)` in scripts. So this event sees all of them, for actors and enemies, in and out of battle.

- `|delta| - |after - before|` is the overkill or overheal. `delta` can be `0`.
- When the change kills, the death happens inside the call, so `battlerDied` arrives **before** the `hpChanged` that reports `after: 0`.
- It does **not** fire for a direct `setHp(n)`.

### `mpChanged`

Sent at the end of `Game_Battler.prototype.gainMp`. The same fields as `hpChanged`: `battler`, `delta`, `before`, `after`, `source`. Paying for a skill does not send it: see `costPaid`.

### `tpChanged`

Sent from two methods, told apart by the `silent` field:

- `Game_Battler.prototype.gainTp` sends `silent: false`. The change shows in the battle log and popups.
- `Game_Battler.prototype.gainSilentTp` sends `silent: true`. This covers regeneration (`regenerateTp`), TP charged by damage (`chargeTpByDamage`) and other changes the engine keeps out of the log. The TP still changed; only the display was skipped.

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `delta` | `number`: signed, as asked for |
| `before` | `number` |
| `after` | `number`: clamped to `[0, maxTp()]` |
| `silent` | `boolean`: which of the two methods sent it |
| `source` | why: see [Why something changed](#why-something-changed), or `null` |

### `battlerDied`

Sent at the end of `Game_BattlerBase.prototype.die`, after HP is `0` and states and buffs are cleared. It fires for actors and enemies, however the death happened: HP reaching zero, the death state added directly, or slip damage.

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `source` | why: see [Why something changed](#why-something-changed), or `null` |

- `die` is called while the death state is being added, so this event comes **before** the death state's `stateAdded`.
- One death sends one event, also when wiping a state refreshes the battler and asks for its death again.
- `die` clears the state list directly, so the states a death wipes do **not** send `stateRemoved`.

### `battlerRevived`

Sent at the end of `Game_BattlerBase.prototype.revive`. The engine calls `revive` whenever the death state is removed, and raises HP to `1` only if it was `0`. The event fires whether or not HP was raised: it means "the engine revived this battler", not "HP changed".

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `source` | why: see [Why something changed](#why-something-changed), or `null` |

### `stateAdded`

Sent from `Game_Battler.prototype.addState` when the state was added: after the turn count is reset and the action result has recorded it. It fires once for each **successful** `addState`, including re-adding a state the battler already has.

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `stateId` | `number` |
| `renewed` | `boolean`: `true` when the battler already had the state and only its turn count was reset; `false` when it was newly added |
| `source` | why: see [Why something changed](#why-something-changed), or `null` |

It does **not** fire when `isStateAddable` refuses (a dead battler, a resisted or restricted state, an unknown id), or when `addNewState` does not add the state after all. Plugins turn a state away there, for example an auto-life skill refusing death.

Code that reads the action result instead of listening gets the same answers from `Game_ActionResult`:

- `result.isStateRenewed(stateId)`: this event's `renewed`, decided the first time the action lands the state. A state that arrived new stays new if the same action lands it again, even though the second event says `renewed: true`.
- `result.isStateNewlyAdded(stateId)`: an added state that was not on the battler when it landed.
- `result.isStateBlocked(stateId)`: `addState` was asked for a known state and the battler ended up without it. A state the battler still has from before is never blocked, and a failed chance roll never reaches `addState`, so neither is listed.

### `stateRemoved`

Sent from `Game_Battler.prototype.removeState` when the state was present, after it is erased, the battler refreshed and the result recorded. Removal by turns (`removeStatesAuto`), by damage (`removeStatesByDamage`) and by restriction all go through `removeState`, so they send it.

| Field | |
|---|---|
| `battler` | `Game_Battler` |
| `stateId` | `number` |
| `source` | why: see [Why something changed](#why-something-changed), or `null` |

It does **not** fire for `clearStates()` (death, `recoverAll`, `escape`) or for a direct `eraseState`. Those bypass `removeState` in the engine.

**Battles on the map.** These events come from Tactical, Action and First Person battles (`reactor_fight*.js`). Units are numbered by their id in `$gameFight`.

### `mapBattleStart`

Sent when a battle starts on the map, after every unit has had `onBattleStart`.

| Field | |
|---|---|
| `serial` | `number`: this battle's number. `$gameFight.resultOf(serial)` gives its result once it ends. |
| `mode` | `string`: `"tactical"`, `"action"` or `"firstPerson"` |
| `mapId` | `number` |

### `mapBattleTurnStart`

Sent when a round begins.

| Field | |
|---|---|
| `turn` | `number`: the round that is starting, from 1 |

### `unitDefeated`

Sent when a unit falls.

| Field | |
|---|---|
| `unitId` | `number`: the unit's id in `$gameFight` |
| `eventId` | `number`: its event, or `0` for a party member |
| `team` | `string`: `"ally"` or `"enemy"` |
| `battler` | `Game_Battler`: the engine's own instance |

### `mapBattleEnd`

Sent when the battle has ended and its rewards (or defeat) are done.

| Field | |
|---|---|
| `serial` | `number` |
| `result` | `0` victory, `1` escape, `2` defeat, as in Battle Processing's branches |

### `fightTeamTurn`

Sent when a side's turn begins (team turns).

| Field | |
|---|---|
| `team` | `string`: `"ally"` or `"enemy"` |
| `turn` | `number` |

### `fightUnitTurn`

Sent when a unit becomes the active unit.

| Field | |
|---|---|
| `unitId` | `number` |
| `team` | `string` |
| `player` | `boolean`: the player gives this unit its orders |

### `fightMoveStart`

Sent when a unit starts walking.

| Field | |
|---|---|
| `unitId` | `number` |
| `path` | `[{x, y}]`: the cells it walks through, not counting its own |
| `long` | `boolean`: 5 cells or more |

### `fightMoveEnd`

Sent when it arrives.

| Field | |
|---|---|
| `unitId` | `number` |
| `x` | `number` |
| `y` | `number` |

### `fightGrapple`

Sent when a unit's route uses its grapple (an armor's Grapple section), as the move begins.

| Field | |
|---|---|
| `unitId` | `number` |

### `fightGrappleBeat`

Sent at each stage of a grapple in a Tactical battle, after `fightGrapple`: once per stage, in order.

| Field | |
|---|---|
| `unitId` | `number` |
| `phase` | `string`: `"aim"`, `"fly"` (the line goes out), `"tight"` (the hook bites and the slack is drawn in), `"pull"`, `"climb"` (over the edge), `"done"` |
| `start` | `{x, y, h}`: where the unit stood, in tiles (`h` is height) |
| `hook` | `{x, y, h}`: where the hook bites |
| `top` | `{x, y, h}`: the cell on top that it climbs onto |
| `hang` | `{x, y, h}`: where the pull leaves it hanging under the edge |

### `fightFall`

Sent on landing, when a fall from above the safe height cost a unit HP.

| Field | |
|---|---|
| `unitId` | `number` |
| `damage` | `number` |
| `defeated` | `boolean` |

### `fightAim`

Sent when an action is confirmed and about to play.

| Field | |
|---|---|
| `unitId` | `number` |
| `kind` | `string`: `"skill"` or `"item"` |
| `itemId` | `number` |
| `targetIds` | `number[]` |
| `cell` | `{x, y}` |
| `ranged` | `boolean`: a reach of 2 or more |
| `quick` | `boolean`: a quick action (an army's unit acting without a full sequence) |
| `side` | `boolean`: an action played alongside others. `fightFire` and `fightActionEnd` carry it too. |

### `fightFire`

Sent when the action starts to play, after any hold.

| Field | |
|---|---|
| `unitId` | `number` |
| `kind` | `string` |
| `itemId` | `number` |
| `targetIds` | `number[]` |
| `cell` | `{x, y}` |

### `fightImpact`

Sent when a result lands on a target, in every on-map mode.

| Field | |
|---|---|
| `unitId` | `number` |
| `targetId` | `number` |
| `damage` | `number` |
| `critical` | `boolean` |
| `missed` | `boolean` |
| `evaded` | `boolean` |
| `defeated` | `boolean` |
| `heal` | `boolean` |
| `hit` | `number`: the first hit landed by this call, from 1 |
| `hits` | `number`: the action's total hits |
| `overwatch` | `boolean`: a reaction shot from a unit on watch |

### `fightActionEnd`

Sent when the action has finished playing.

| Field | |
|---|---|
| `unitId` | `number` |

### `fightOverwatch`

Sent when a unit ends its turn on watch. The reaction shot's `fightAim`, `fightFire`, `fightImpact` and `fightActionEnd` carry `overwatch: true`.

| Field | |
|---|---|
| `unitId` | `number` |
| `team` | `string` |

### `fightUnitSpawned`

Sent when a unit joins, through Spawn Unit or as a troop member.

| Field | |
|---|---|
| `unitId` | `number` |
| `eventId` | `number` |
| `team` | `string` |

### `fightShot`

Sent when a shot leaves a weapon in an Action battle.

| Field | |
|---|---|
| `unitId` | `number` |
| `weaponId` | `number` |
| `projectile` | `string` |
| `from` | `{x, y, z}` |
| `to` | `{x, y, z}` |
| `targetId` | `number`: `0` when it hit nothing or is still in flight |

### `fightSwing`

Sent when a melee swing begins.

| Field | |
|---|---|
| `unitId` | `number` |
| `step` | `number` |
| `steps` | `number` |

### `fightReload`

Sent when a reload begins.

| Field | |
|---|---|
| `unitId` | `number` |
| `frames` | `number` |

### `fightDodge`

Sent when a dodge begins.

| Field | |
|---|---|
| `unitId` | `number` |

### `fightGuard`

Sent when a guard raised just in time turns a blow aside.

| Field | |
|---|---|
| `unitId` | `number` |
| `attackerId` | `number` |
| `perfect` | `boolean` |

### `fightAlert`

Sent when a unit notices an opponent, by sight or by being hit.

| Field | |
|---|---|
| `unitId` | `number` |
| `targetId` | `number` |

### `fightWindup`

Sent when a unit other than the player winds up an attack.

| Field | |
|---|---|
| `unitId` | `number` |
| `targetId` | `number` |
| `frames` | `number` |

**Doors.** These events come from doors on 3D maps (`reactor_3d_doors.js`).

### `doorOpened`

Sent when a door starts to open: someone walks up to an automatic door, presses OK at an action door, or a script calls `Reactor3D.Doors.open`.

| Field | |
|---|---|
| `mapId` | `number` |
| `id` | `number`: the door piece's id in the map's sidecar file |
| `tag` | `string`: the door's `tag`, or `""` |
| `by` | `Game_Character` or `null`: who opened it; `null` for a script |

### `doorClosed`

Sent when the door's leaves come to rest shut. The same fields as `doorOpened`; `by` is whoever last opened it.

**Furniture.** This event comes from seats on 3D maps (`reactor_3d_rider.js`).

### `characterSat`

Sent when someone sits on a seat: the player by the action button, or an event whose page has **Sits down** ticked.

| Field | |
|---|---|
| `character` | `Game_CharacterBase`: who sat |
| `eventId` | `number`: the event or prop that has the seat |
| `seat` | `number`: which of its seats, from `0` |

## Vehicle events

Vehicles (`reactor_vehicles.js`, `reactor_vehicles_drive.js`) send these events through `ReactorEvents` in the same way. Every payload has `vehicle` (the vehicle's identity, as `ReactorVehicles.idOf` gives it), `type` (its vehicle type id) and `eventId`.

| Event | When | Extra field |
|---|---|---|
| `vehicleGetOn` | The player boards | |
| `vehicleGetOff` | The ride ends | |
| `vehicleSink` | A ridden vehicle goes down in water deeper than it can wade | |
| `vehicleSplash` | It comes down in, or is driven into, such water | `depth` |
| `vehicleBump` | Something stops it at speed (`Drive.BUMP_FROM` or more) | `speed` |
| `vehicleLand` | It is back on the ground after being in the air | `fall`: the drop from its highest point |

## Example: battle statistics

A plugin that counts battle statistics by wrapping methods needs aliases on `Game_Action.prototype.apply`, `executeDamage`, `itemEffectRecoverHp`, `gainHp`, `regenerateHp`, `die`, `removeState`, `BattleManager.startBattle`, `endBattle` and more, some with flags so they don't count the same thing twice. With `ReactorEvents` it needs none:

```js
ReactorEvents.on("battleStart", () => {
    for (const actor of $gameParty.battleMembers()) actor.stats().battles++;
});

ReactorEvents.on("hpChanged", ({ battler, delta, before, after }) => {
    if (!battler.isActor() || !$gameParty.inBattle()) return;
    const realised = Math.abs(after - before);
    if (delta < 0) battler.stats().damageTaken += realised;
    else if (delta > 0) battler.stats().healingTaken += realised;
});

ReactorEvents.on("actionApplied", ({ subject, target, result }) => {
    if (!subject.isActor() || !result.isHit()) return;
    if (result.hpDamage > 0) subject.stats().damageDealt += result.hpDamage;
    if (result.hpDamage < 0) subject.stats().healingDealt -= result.hpDamage;
    if (target.isEnemy()) lastActorToHit.set(target, subject);
});

ReactorEvents.on("battlerDied", ({ battler }) => {
    if (battler.isActor()) { battler.stats().deaths++; return; }
    const killer = lastActorToHit.get(battler);
    if (killer) killer.stats().kills++;
});

ReactorEvents.on("battleEnd", ({ escaped }) => {
    if (!escaped) return;
    for (const actor of $gameParty.battleMembers()) actor.stats().escapes++;
});
```

Healing from the *Recover HP* effect and a whole-party escape are counted too, because the events come from the methods those routes reach.

## Limits

- **A plugin that replaces an event's method silences the event.** Most events are sent inside the engine's method. A plugin that wraps the method and calls the original still reaches it; one that rewrites the method without calling the original does not. `source`, `costPaid`, `battlerTurnStart`, `battlerTurnEnd` and `actionEnd` don't depend on that: `runtime/reactor_battle_feed.js` watches them from outside, once every plugin has loaded. To see which events your plugin list silences, listen to each one during a battle.
- **No priorities.** Listeners run in subscription order only. This is a notification feed, not a chain of filters.
- **No waiting.** A listener cannot hold a turn open while it plays an animation.
- **Not saved.** Subscriptions last as long as the game runs, like prototype changes. A listener added when the plugin loads stays for the whole session, through New Game and loading a save.
- **`emit` is not guarded.** A plugin can send an engine event name itself. Don't: prefix your own event names.

To make a 3D model speak or change its animation speed, use the `SpeakModel3D` and `SetModelAnimationSpeed` plugin commands in the [Plugin API Reference](PLUGIN-API.md).
