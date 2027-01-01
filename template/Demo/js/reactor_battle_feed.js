//=============================================================================
// reactor_battle_feed.js - what ReactorEvents can only tell from outside
//
// Most battle events are sent from inside the engine's own methods. Some facts
// are not to be had there, because battle plugins replace those methods
// outright: VisuMZ_1_SkillsStatesCore pays a skill's cost its own way,
// VisuMZ_0_CoreEngine ends an action its own way. So these few are watched from
// outside, over whatever the plugins left, once they have all loaded:
//
//   - why a battler changed: the `source` of hpChanged, mpChanged, tpChanged,
//     battlerDied, battlerRevived, stateAdded and stateRemoved;
//   - costPaid: what a skill really cost its user;
//   - battlerTurnStart, battlerTurnEnd: one battler's own turn;
//   - actionEnd, when the plugins' endAction did not send it.
//
// Nothing here changes what happens. Every method runs as it did, with the same
// arguments and the same answer. docs/RUNTIME-EVENTS.md describes the events.
//=============================================================================

(function(root) {
    "use strict";

    const F = root.ReactorBattleFeed = root.ReactorBattleFeed || {};

    /** The battler whose own turn it is, as the last battlerTurnStart said, or null. */
    F.turnOf = null;
    /** Set by the engine's own endAction when it sent actionEnd; read by the watch around it. */
    F.actionEndSent = false;

    /** Puts `make(original)` in place of `owner[name]`, where the owner has that method itself. */
    function over(owner, name, make) {
        if (!owner || !Object.prototype.hasOwnProperty.call(owner, name) || typeof owner[name] !== "function") return;
        owner[name] = make(owner[name]);
    }

    /** Every battler class that has `name` itself: a plugin may give actors or enemies their own. */
    function overBattlers(name, make) {
        for (const owner of [Game_BattlerBase, Game_Battler, Game_Actor, Game_Enemy]) over(owner.prototype, name, make);
    }

    //-------------------------------------------------------------------------
    // Why something changed

    const cause = (kind, describe) => original => function() {
        // An actor's own version calling the one it inherits is still the same cause.
        const now = ReactorEvents.cause;
        if (now && now.kind === kind && now.of === this) return original.apply(this, arguments);
        return ReactorEvents.during(Object.assign({ kind }, describe && describe.apply(this, arguments)), () => {
            ReactorEvents.cause.of = this;
            return original.apply(this, arguments);
        });
    };

    function ofAction() {
        return { subject: this.subject(), action: this, item: this.item() };
    }

    /** Event commands that change a battler, and those that run a maker's own code: Change HP, MP, TP, State (party and troop), Script, Plugin Command. */
    F.COMMANDS = [311, 312, 313, 326, 331, 332, 333, 342, 355, 356, 357];

    //-------------------------------------------------------------------------
    // What a skill cost

    /** Whether this is a battler of the game, and not a copy a plugin made to try something out. */
    F.isReal = function(battler) {
        if (battler.isActor()) return $gameActors._data[battler.actorId()] === battler || $gameParty.allMembers().includes(battler);
        return $gameTroop.members().includes(battler);
    };

    function amounts(battler) {
        const now = { hp: battler.hp, mp: battler.mp, tp: battler.tp, gold: $gameParty.gold(), pools: {} };
        for (const def of Game_BattlerBase.customPools()) {
            if (battler.hasPool(def.id)) now.pools[def.id] = battler.pool(def.id);
        }
        return now;
    }

    const paying = original => function(skill) {
        const now = ReactorEvents.cause; // "cost" already: the inherited version, called by a class's own.
        if (now && now.kind === "cost" && now.of === this) return original.apply(this, arguments);
        if (!ReactorEvents.listenerCount("costPaid") || !F.isReal(this)) return original.apply(this, arguments);
        const before = amounts(this);
        const answer = original.apply(this, arguments);
        const after = amounts(this);
        const pools = {};
        for (const id of Object.keys(before.pools)) {
            if (before.pools[id] !== after.pools[id]) pools[id] = before.pools[id] - after.pools[id];
        }
        const hp = before.hp - after.hp, mp = before.mp - after.mp, tp = before.tp - after.tp, gold = before.gold - after.gold;
        if (hp || mp || tp || gold || Object.keys(pools).length) {
            ReactorEvents.emit("costPaid", { battler: this, item: skill, hp, mp, tp, gold, pools });
        }
        return answer;
    };

    //-------------------------------------------------------------------------
    // One battler's own turn

    /**
     * The endAction that is running: { subject, over }, or null. A plugin's own version may end the battler's turn,
     * or even start the next one, before it returns; actionEnd still comes first.
     */
    let ending = null;

    function settle() {
        const end = ending;
        if (!end) return;
        ending = null;
        if (!F.actionEndSent) {
            F.actionEndSent = true;
            ReactorEvents.emit("actionEnd", { subject: end.subject });
        }
        if (end.over) F.endTurnOf(end.subject);
    }

    F.startTurnOf = function(battler) {
        if (!battler || battler === F.turnOf) return;
        settle();
        F.endTurnOf(F.turnOf);
        F.turnOf = battler;
        ReactorEvents.emit("battlerTurnStart", { battler, turn: $gameTroop.turnCount() });
    };

    F.endTurnOf = function(battler) {
        if (!battler || battler !== F.turnOf) return;
        if (ending && ending.subject === battler && !F.actionEndSent) {
            ending.over = true;
            return;
        }
        F.turnOf = null;
        ReactorEvents.emit("battlerTurnEnd", { battler, turn: $gameTroop.turnCount() });
    };

    //-------------------------------------------------------------------------
    // Installed when the game starts, over every plugin

    F.install = function() {
        if (F._installed || typeof BattleManager === "undefined") return;
        F._installed = true;

        over(Game_Action.prototype, "apply", cause("action", ofAction));
        over(Game_Action.prototype, "applyGlobal", cause("action", ofAction));
        overBattlers("paySkillCost", cause("cost", function(skill) { return { subject: this, item: skill }; }));
        overBattlers("paySkillCost", paying);
        overBattlers("regenerateAll", cause("regeneration"));
        overBattlers("onTurnEnd", cause("turnEnd"));
        overBattlers("executeFloorDamage", cause("floor"));
        for (const code of F.COMMANDS) over(Game_Interpreter.prototype, "command" + code, cause("event"));

        over(BattleManager, "startBattle", original => function() {
            F.turnOf = null;
            return original.apply(this, arguments);
        });
        over(BattleManager, "processTurn", original => function() {
            const subject = this._subject;
            F.startTurnOf(subject);
            const finished = !!subject && !subject.currentAction();
            const answer = original.apply(this, arguments);
            // MV's own flow goes straight on to the next battler without endBattlerActions.
            if (F.turnOf === subject && (finished || this._subject !== subject)) F.endTurnOf(subject);
            return answer;
        });
        over(BattleManager, "startAction", original => function() {
            // A forced action starts without processTurn.
            F.startTurnOf(this._subject);
            return original.apply(this, arguments);
        });
        over(BattleManager, "endBattlerActions", original => function(battler) {
            const answer = original.apply(this, arguments);
            F.endTurnOf(battler);
            return answer;
        });
        over(BattleManager, "endAction", original => function() {
            F.actionEndSent = false;
            ending = this._subject ? { subject: this._subject, over: false } : null;
            try {
                return original.apply(this, arguments);
            } finally {
                settle();
            }
        });
        over(BattleManager, "endBattle", original => function() {
            settle();
            F.endTurnOf(F.turnOf);
            return original.apply(this, arguments);
        });
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
