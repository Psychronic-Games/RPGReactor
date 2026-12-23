//=============================================================================
// reactor_hit_animations.js - animations that depend on how a hit went
//
// Database > Reactor Features > Hit Animations (off by default). Two things:
//
//   Outcome animations  When an action deals its damage, a second animation
//                       plays on the target at that moment, chosen by what
//                       happened: a hit, a critical hit, a drain, damage the
//                       target absorbed, or damage a barrier took whole.
//   Critical attack     The attack animation shown in place of the usual one
//                       when the attack is going to be critical.
//
// Skills, items, weapons and enemies carry their own, System.json the
// project's, all as the same record (only what is set is stored):
//
//   rrHitAnimations: { hit, critical, drain, absorb, barrier, attackCritical }
//
// An element has one for the hits a target absorbs, in System.json beside the
// list of names, which stays a plain list because plugins read it:
//
//   rrElements: { "2": { rrHitAnimations: { absorb: 58 } } }
//
// The first that names an animation wins: the skill or item, then the enemy,
// then the weapon, then (an absorbed hit) the element, then the project's. A
// weapon counts only for an action that shows the normal attack's animation.
// Battles on the battle screen only. docs/BATTLE-PRESENTATION.md,
// "Animations by the result of a hit".
//
// Why the critical is rolled early: an attack's animation plays before the
// hit is decided, so for a critical to look different it has to be known by
// then. It is rolled with the game's own chance (itemCri) and handed to the
// hit, which rolls it no second time, so the chance stays what it was. The
// chance to hit is not asked early: plugins spend a dodge charge each time
// it is, so a critical attack animation can still end in a miss.
//=============================================================================

(function(root) {
    "use strict";

    const HA = root.ReactorHitAnimations = root.ReactorHitAnimations || {};

    HA.OUTCOMES = ["hit", "critical", "drain", "absorb", "barrier"];
    // An outcome with no animation anywhere shows this one's instead.
    const ELSE = { critical: "hit", drain: "hit" };

    // Working state of the action under way. None of it is kept on a battler
    // or an action, which are both written into save files.
    let rolls = new WeakMap(); // action -> Map(target -> will it be critical)
    let handed = null; // the roll the hit being applied has to use
    const barrierHits = new WeakSet();
    const shown = new WeakMap(); // target -> { frame, ids } it was shown last

    HA.on = function() {
        return typeof ReactorFeatures !== "undefined" && ReactorFeatures.on("hitAnimations");
    };

    /** The animation a record (or $dataSystem) names for a key, or 0. */
    HA.idOf = function(record, key) {
        const own = record && record.rrHitAnimations;
        const id = own && typeof own === "object" ? Math.floor(Number(own[key])) : 0;
        return id > 0 ? id : 0;
    };

    /** The weapon of the swing under way (VisuStella counts them in _activeWeaponSlot), or null. */
    HA.weaponOf = function(subject) {
        const weapons = subject.weapons ? subject.weapons() : [];
        const slot = subject.isActor() ? subject._activeWeaponSlot || 0 : 0;
        return weapons[slot] || weapons[0] || null;
    };

    //-------------------------------------------------------------------------
    // Outcome animations

    /** What a hit came to: one of OUTCOMES, or null (a miss, an evasion, immunity, a recovery). */
    HA.outcomeOf = function(action, target, result) {
        const barrier = barrierHits.has(target);
        barrierHits.delete(target);
        if (!result.used || !result.isHit() || result.dodged) return null;
        if (!(action.item().damage.type > 0) || action.isRecover()) return null;
        const amount = result.hpDamage || result.mpDamage;
        if (amount < 0) return "absorb";
        if (!amount) return barrier ? "barrier" : null;
        if (result.drain) return "drain";
        return result.critical ? "critical" : "hit";
    };

    /** An element's settings, or null. */
    HA.elementRecord = function(elementId) {
        return ($dataSystem.rrElements && $dataSystem.rrElements[elementId]) || null;
    };

    /**
     * The settings of the elements of a hit the target absorbed, the one it absorbs most first; between equals
     * the action's own order stands. An element plugin's elements count, as elements() is what it replaces.
     */
    HA.absorbedElementRecords = function(action, target) {
        if (!$dataSystem.rrElements || !action.elements) return [];
        const absorbed = target.getAbsorbedElements ? target.getAbsorbedElements() : []; // VisuStella's own
        const taken = id => {
            const rate = target.elementRate(id);
            return absorbed.includes(id) ? -Math.abs(rate) : rate;
        };
        return [...new Set(action.elements())]
            .map(id => ({ record: HA.elementRecord(id), id }))
            .filter(entry => entry.record)
            .map(entry => ({ record: entry.record, taken: taken(entry.id) }))
            .sort((a, b) => a.taken - b.taken)
            .map(entry => entry.record);
    };

    HA.outcomeAnimationId = function(action, outcome, target) {
        const subject = action.subject();
        const item = action.item();
        const sources = [
            item,
            subject.isEnemy() ? subject.enemy() : null,
            item.animationId < 0 ? HA.weaponOf(subject) : null,
            ...(outcome === "absorb" ? HA.absorbedElementRecords(action, target) : []),
            $dataSystem
        ];
        for (let key = outcome; key; key = ELSE[key]) {
            for (const source of sources) {
                const id = HA.idOf(source, key);
                if (id) return id;
            }
        }
        return 0;
    };

    HA.playOn = function(target, animationId) {
        if (!$dataAnimations[animationId]) return;
        // The battle does not wait for it: VisuStella has a request of its own for that, the engine's says so.
        if ($gameTemp.requestFauxAnimation) {
            $gameTemp.requestFauxAnimation([target], animationId, false, false);
            return;
        }
        $gameTemp.requestAnimation([target], animationId, false);
        const request = ($gameTemp._animationQueue || []).at(-1);
        if (request && request.animationId === animationId) request.rrNoWait = true;
    };

    /** Whether a target is shown an animation already this frame: hits that land together look like one, not a pile. */
    function alreadyShown(target, animationId) {
        let last = shown.get(target);
        if (!last || last.frame !== Graphics.frameCount) shown.set(target, (last = { frame: Graphics.frameCount, ids: new Set() }));
        if (last.ids.has(animationId)) return true;
        last.ids.add(animationId);
        return false;
    }

    HA.onActionApplied = function(event) {
        if (!HA.on() || !(SceneManager._scene instanceof Scene_Battle) || !event.action.item()) return;
        const outcome = HA.outcomeOf(event.action, event.target, event.result);
        const id = outcome ? HA.outcomeAnimationId(event.action, outcome, event.target) : 0;
        if (id && !alreadyShown(event.target, id)) HA.playOn(event.target, id);
    };

    //-------------------------------------------------------------------------
    // Critical attack animation

    /** The animation a critical attack of `subject` shows, or 0 for the usual one. */
    HA.criticalAttackId = function(subject) {
        const weapon = HA.weaponOf(subject);
        if (subject.isEnemy()) {
            const own = HA.idOf(subject.enemy(), "attackCritical");
            if (own) return own;
            // An enemy given an attack animation of its own does not show its weapon's, critical or not.
            const shown = subject.attackAnimationId1 ? subject.attackAnimationId1() : 0;
            if (weapon && weapon.animationId > 0 && shown > 0 && shown !== weapon.animationId) return 0;
        }
        return HA.idOf(weapon, "attackCritical") || HA.idOf($dataSystem, "attackCritical");
    };

    /** Rolls a hit's critical once: a second animation before the same hit goes by the same roll. */
    HA.rollCritical = function(action, target) {
        if (!rolls.has(action)) rolls.set(action, new Map());
        const own = rolls.get(action);
        if (!own.has(target)) own.set(target, Math.random() < action.itemCri(target));
        return own.get(target);
    };

    function takeRoll(action, target) {
        const own = rolls.get(action);
        if (!own || !own.has(target)) return null;
        const critical = own.get(target);
        own.delete(target);
        return { action, target, critical };
    }

    /** The targets the attack is about to hit critically, when it has an animation for that. */
    function criticalTargets(subject, targets, animationId) {
        const action = BattleManager._action;
        const item = action && action.subject() === subject ? action.item() : null;
        if (!$dataAnimations[animationId] || !item || item.animationId >= 0 || !(item.damage.type > 0)) return [];
        return targets.filter(target => HA.rollCritical(action, target));
    }

    //-------------------------------------------------------------------------
    // Preload

    /** The elements the battle's actions carry: their own, a plugin's note tags' and the battlers' attack elements. */
    function elementsOf(records) {
        const elements = new Set();
        for (const battler of [...$gameParty.battleMembers(), ...$gameTroop.members()]) {
            for (const id of battler.attackElements()) elements.add(id);
        }
        for (const record of records) {
            if (!record || !record.damage) continue;
            const tagged = DataManager.getActionObjectElements ? DataManager.getActionObjectElements(record) : [];
            for (const id of [record.damage.elementId, ...(record.damage.elementIds || []), ...tagged]) elements.add(id);
        }
        return elements;
    }

    /** Every animation this can show in the battle about to start (EffectManager.battleAnimationIds). */
    HA.battleAnimationIds = function() {
        if (!HA.on()) return [];
        const records = new Set([$dataSystem]);
        for (const actor of $gameParty.battleMembers()) {
            for (const record of [...actor.weapons(), ...actor.skills(), $dataSkills[actor.attackSkillId()]]) records.add(record);
        }
        for (const item of $gameParty.items()) records.add(item);
        for (const enemy of $gameTroop.members()) {
            const data = enemy.enemy();
            records.add(data).add($dataSkills[enemy.attackSkillId()]);
            for (const weapon of enemy.weapons ? enemy.weapons() : []) records.add(weapon);
            for (const row of data.actions) records.add($dataSkills[row.skillId]);
        }
        for (const id of elementsOf(records)) records.add(HA.elementRecord(id));
        const ids = new Set();
        for (const record of records) {
            for (const key of [...HA.OUTCOMES, "attackCritical"]) ids.add(HA.idOf(record, key));
        }
        ids.delete(0);
        return [...ids];
    };

    //-------------------------------------------------------------------------
    // Installed once the project's plugins are in, over whatever they made of
    // these methods. Each asks HA.on() first, so off is the method as it was.

    HA.install = function() {
        if (HA._installed) return;
        HA._installed = true;
        ReactorEvents.on("actionApplied", HA.onActionApplied);

        const apply = Game_Action.prototype.apply;
        Game_Action.prototype.apply = function(target) {
            if (!HA.on()) return apply.apply(this, arguments);
            const outer = handed;
            handed = takeRoll(this, target);
            barrierHits.delete(target);
            try {
                return apply.apply(this, arguments);
            } finally {
                handed = outer;
            }
        };

        const itemCri = Game_Action.prototype.itemCri;
        Game_Action.prototype.itemCri = function(target) {
            if (handed && handed.action === this && handed.target === target) {
                // Used once: a plugin that repeats part of a hit asks again and rolls for itself.
                const critical = handed.critical;
                handed = null;
                return critical ? 1 : 0;
            }
            return itemCri.apply(this, arguments);
        };

        const showAttackAnimation = Window_BattleLog.prototype.showAttackAnimation;
        Window_BattleLog.prototype.showAttackAnimation = function(subject, targets) {
            const id = HA.on() ? HA.criticalAttackId(subject) : 0;
            const critical = id ? criticalTargets(subject, targets, id) : [];
            if (critical.length === 0) return showAttackAnimation.apply(this, arguments);
            this.showNormalAnimation(critical, id, false);
            const others = targets.filter(target => !critical.includes(target));
            if (others.length > 0) showAttackAnimation.call(this, subject, others);
        };

        // A roll no hit took (its target fell, or another stood in) must not reach a later action.
        const endAction = Window_BattleLog.prototype.endAction;
        Window_BattleLog.prototype.endAction = function() {
            rolls = new WeakMap();
            return endAction.apply(this, arguments);
        };

        // A barrier (VisuMZ_3_AntiDmgBarriers) lowers the damage before there is a result, and the result does
        // not say so: the methods it calls when one acts do.
        for (const name of Object.keys(Game_Battler.prototype)) {
            if (!/^onAntiDamage\w+Barrier$/.test(name)) continue;
            const acted = Game_Battler.prototype[name];
            if (typeof acted !== "function") continue;
            Game_Battler.prototype[name] = function() {
                barrierHits.add(this);
                return acted.apply(this, arguments);
            };
        }
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
