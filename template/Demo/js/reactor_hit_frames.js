//=============================================================================
// reactor_hit_frames.js - the frames of an animation a hit lands on
//
// Database > Reactor Features > Hit Frames (off by default). An animation can
// mark the frames where its blows fall (Animations.json, `rrHitFrames`: an
// ascending list, counted as its sound timings are). An action showing it
// lands a target's first hit on the first mark, its second on the second, and
// hits past the last mark on the last one. How many hits there are, whom they
// reach and what they do is the action's own, as ever: only when they land.
//
// An action whose animation has no marks keeps its timing exactly, and so
// does an authored one (a VisuStella action sequence, a Reactor Action
// Sequence): there the author's own steps say when the hit falls. The project
// can let the marks decide in VisuStella's instead (System.json,
// `rrSequenceHits: "animation"`): see "Action sequences" below.
//
// Two ways a battle gets from the animation to the hits, both met here:
//
//   VisuStella Battle Core  queues them in the battle log: showAnimation, a
//       wait, then an actionEffect for each hit. Once the animation is asked
//       for, that stretch of the queue is replaced by `rrLandHits`, which
//       gives each actionEffect back to the queue on its frame. Only an
//       authored sequence's Action Set steps queue that stretch as well.
//   The engine's own  applies the next target whenever the battle is not
//       busy, and an animation playing keeps it busy. While hits are due on
//       marks, the marks are what it waits for.
//
// Battles on the battle screen only. docs/BATTLE-PRESENTATION.md, "Hit frames".
//=============================================================================

(function(root) {
    "use strict";

    const HF = root.ReactorHitFrames = root.ReactorHitFrames || {};

    HF.on = function() {
        return typeof ReactorFeatures !== "undefined" && ReactorFeatures.on("hitFrames");
    };

    /** Whether the marks, and not the steps, say when an authored sequence's hits land. */
    HF.marksLeadSequences = function() {
        return $dataSystem.rrSequenceHits === "animation";
    };

    /** An animation's marked frames, ascending; empty when it has none. */
    HF.marksOf = function(animation) {
        const own = animation && animation.rrHitFrames;
        if (!Array.isArray(own)) return [];
        return own.map(Number).filter(frame => Number.isInteger(frame) && frame >= 0).sort((a, b) => a - b);
    };

    /** The frame an animation's sprite is on, counted as its timings are; -1 before it starts. */
    HF.frameOf = function(sprite) {
        if (sprite._animation.frames) return sprite.currentFrameIndex();
        return sprite._started ? sprite._frameIndex : -1;
    };

    //-------------------------------------------------------------------------
    // A swing: the animations one showAnimation asked for, and the hits that go with them.

    /**
     * The swing `show()` starts, or null when it asks for no animation. The engine queues a request, whose sprite
     * is made later in the frame; VisuStella makes the sprites at once. `before`: the sprites playing already.
     */
    HF.startSwing = function(spriteset, show) {
        const queue = $gameTemp._animationQueue, asked = queue.length;
        const before = new Set(spriteset._animationSprites);
        show();
        const requests = queue.slice(asked);
        const ids = new Set(requests.map(request => request.animationId));
        for (const sprite of spriteset._animationSprites) {
            if (!before.has(sprite) && sprite._animation) ids.add(sprite._animation.id);
        }
        return ids.size > 0 ? { spriteset, requests, ids, before, sprites: [], hit: new Map() } : null;
    };

    /** The swing's animations on a target, in the order they were made; those over stay in the list. */
    function spritesOn(swing, target) {
        for (const sprite of swing.spriteset._animationSprites) {
            if (!swing.before.has(sprite) && !sprite._rrNoWait && !swing.sprites.includes(sprite)
                && sprite._animation && swing.ids.has(sprite._animation.id)) swing.sprites.push(sprite);
        }
        const own = swing.sprites.filter(sprite => (sprite.targetObjects || []).includes(target));
        // One who stands in for the target is not on the animation, and is hit when the first of them is.
        return own.length > 0 ? own : swing.sprites.slice(0, 1);
    }

    /** Whether a target's hit number `index` (from 0) of this swing is due. */
    HF.isDue = function(swing, target, index) {
        if (swing.requests.some(request => $gameTemp._animationQueue.includes(request))) return false;
        // The engine plays an action's animation once for each hit on a target: each hit goes with its own.
        const sprites = spritesOn(swing, target);
        const own = Math.min(index, sprites.length - 1);
        const sprite = sprites[own];
        if (!sprite || !sprite.isPlaying()) return true;
        const marks = HF.marksOf(sprite._animation);
        return marks.length > 0 && HF.frameOf(sprite) >= marks[Math.min(index - own, marks.length - 1)];
    };

    //-------------------------------------------------------------------------
    // VisuStella Battle Core: the battle log's queue

    // What may stand between one swing's wait and the hits: further swings of the same attack.
    const SWING_STEPS = ["performAction", "waitCount", "showAnimation", "waitForAnimation"];

    /**
     * The hits queued for a swing whose showAnimation just ran, taken out of `methods` and put behind `rrLandHits`.
     * Returns whether the queue was one of Battle Core's own; any other is left as it is. An unmarked swing's fixed
     * wait is kept too: it says when that hit lands.
     */
    HF.takeHits = function(methods, swing, marked = true) {
        const wait = methods[0];
        const first = methods.findIndex(method => method.name === "actionEffect");
        if (first < 1 || !wait) return false;
        const between = methods.slice(1, first);
        if (wait.name === "waitCount" ? first !== 1 || !marked : wait.name !== "waitForAnimation") return false;
        const further = between.filter(method => method.name === "showAnimation").length;
        if (between.length > 0 && (!further || between.some(method => !SWING_STEPS.includes(method.name)))) return false;

        let end = first;
        while (methods[end] && methods[end].name === "actionEffect") end++;
        const queued = methods.slice(first, end);
        const totals = new Map();
        for (const { params } of queued) totals.set(params[1], (totals.get(params[1]) || 0) + 1);
        // An attack that swings several times shares each target's hits out among its swings.
        const hits = [], rest = [], taken = new Map();
        for (const method of queued) {
            const target = method.params[1], index = taken.get(target) || 0;
            if (index < Math.ceil(totals.get(target) / (further + 1))) {
                taken.set(target, index + 1);
                hits.push({ method, target, index });
            } else {
                rest.push(method);
            }
        }
        methods.splice(first, end - first, ...rest);
        // The wait for the animation's end stays, behind the hits: what follows starts when it did before.
        if (wait.name === "waitCount") methods.shift();
        methods.unshift({ name: "rrLandHits", params: [swing, hits] });
        return true;
    };

    function installLog() {
        const Log = Window_BattleLog.prototype;

        const showAnimation = Log.showAnimation;
        Log.showAnimation = function() {
            const battle = HF.on() && SceneManager._scene instanceof Scene_Battle && (HF.marksLeadSequences() || !inSequence());
            if (!battle || !this._spriteset || !this._spriteset._animationSprites) return showAnimation.apply(this, arguments);
            const swing = HF.startSwing(this._spriteset, () => showAnimation.apply(this, arguments));
            const marked = !!swing && [...swing.ids].some(id => HF.marksOf($dataAnimations[id]).length > 0);
            // After a marked swing the attack's others land with their own swing too, marked or not.
            if (marked || (swing && this._rrHitSwings === BattleManager._action)) {
                if (HF.takeHits(this._methods, swing, marked)) this._rrHitSwings = BattleManager._action;
                else if (marked && !this.actionEffect) HF.stockSwing(swing);
            }
        };

        /** Gives back, one at a time, each hit whose frame has come, and waits for the others. */
        Log.rrLandHits = function(swing, hits) {
            if (hits.length === 0) return;
            const next = hits.findIndex(hit => HF.isDue(swing, hit.target, hit.index));
            if (next < 0) {
                this._rrHitWait = { swing, hits };
                this.setWaitMode("rrHitFrame");
                this._methods.unshift({ name: "rrLandHits", params: [swing, hits] });
                return;
            }
            const rest = hits.filter((hit, i) => i !== next);
            this._methods.unshift(hits[next].method, { name: "rrLandHits", params: [swing, rest] });
            this.callNextMethod();
        };

        const updateWaitMode = Log.updateWaitMode;
        Log.updateWaitMode = function() {
            if (this._waitMode !== "rrHitFrame") return updateWaitMode.apply(this, arguments);
            const { swing, hits } = this._rrHitWait;
            if (!hits.some(hit => HF.isDue(swing, hit.target, hit.index))) return true;
            this._waitMode = "";
            this._rrHitWait = null;
            return false;
        };
    }

    //-------------------------------------------------------------------------
    // Action sequences (VisuStella Battle Core), when the marks lead them
    //
    // The sequence still runs its own steps, once each and in order. Of an
    // Action Effect after a marked animation, a target's first hit waits for
    // the first mark, the second for the second; the wait step right before
    // an Action Effect ends early when that mark comes first, and what it had
    // left is waited after the last hit, so the rest starts no sooner than it
    // did. A hit the sequence reaches after its mark lands at once; hits past
    // the last mark land where the sequence has them.

    const BATTLE_CORE = "VisuMZ_1_BattleCore";
    const ACTION_EFFECT = "ActSeq_Mechanics_ActionEffect";
    // Steps a wait is never cut across: control flow and the end of the list by code, others by what they do.
    const CONTROL = new Set([0, 111, 112, 113, 115, 117, 118, 119, 411, 412, 413]);
    const APART = /^ActSeq_(Set_|Animation_|Projectile_)|WaitFor/;

    let sequence = null; // the marked animation a sequence showed last: { swing, action, interpreter, owed, ownWait, issued }
    let step = null; // the interpreter whose command is running

    /** Whether the action under way is an authored sequence. */
    function inSequence() {
        const log = BattleManager._logWindow;
        return !!log && !!log.isCustomActionSequence && log.isCustomActionSequence(BattleManager._action);
    }

    function currentSequence() {
        if (sequence && sequence.action !== BattleManager._action) sequence = null;
        return sequence;
    }

    /** Whether an Action Effect comes next in the list; `pastWaits`: or after more waits. */
    function effectAhead(interpreter, pastWaits) {
        for (let i = interpreter._index; interpreter._list && i < interpreter._list.length; i++) {
            const { code, parameters } = interpreter._list[i];
            if (CONTROL.has(code)) return false;
            if (code === 230 && !pastWaits) return false;
            if (code !== 357) continue;
            if (parameters[1] === ACTION_EFFECT && Utils.extractFileName(parameters[0]) === BATTLE_CORE) return true;
            if (APART.test(parameters[1]) && !(pastWaits && /WaitFor/.test(parameters[1]))) return false;
        }
        return false;
    }

    /** Whether a target's next hit has a mark of its own, and it has come. */
    function markCame(swing) {
        return swing.targets.some(target => {
            const index = swing.hit.get(target) || 0;
            return index < swing.marks && HF.isDue(swing, target, index);
        });
    }

    /** Puts the hits an Action Effect step just queued behind `rrLandHits`, those that have a mark of their own. */
    function holdHits(log, queued) {
        const { swing } = sequence;
        const methods = log._methods.splice(queued);
        const hits = [];
        for (const method of methods) {
            const target = method.params[1], index = swing.hit.get(target) || 0;
            swing.hit.set(target, index + 1);
            if (method.name === "actionEffect" && index < swing.marks) hits.push({ method, target, index });
            else log._methods.push(method);
        }
        if (hits.length > 0) log._methods.push({ name: "rrLandHits", params: [swing, hits] });
        sequence.issued = true;
    }

    function installSequences() {
        const Interpreter = Game_Interpreter.prototype;

        const executeCommand = Interpreter.executeCommand;
        Interpreter.executeCommand = function() {
            if (!HF.on() || !HF.marksLeadSequences() || !(SceneManager._scene instanceof Scene_Battle) || !inSequence()) {
                return executeCommand.apply(this, arguments);
            }
            const outer = step, log = BattleManager._logWindow, command = this.currentCommand();
            const effect = !!command && command.code === 357 && command.parameters[1] === ACTION_EFFECT;
            const queued = log._methods.length;
            step = this;
            try {
                return executeCommand.apply(this, arguments);
            } finally {
                step = outer;
                if (effect && currentSequence() && log._methods.length > queued) holdHits(log, queued);
            }
        };

        // Only an animation a step asks for counts: plugins show some of their own when a hit lands.
        const requestAnimation = Game_Temp.prototype.requestAnimation;
        Game_Temp.prototype.requestAnimation = function(targets) {
            const spriteset = step ? BattleManager._spriteset : null;
            if (!spriteset || !spriteset._animationSprites) return requestAnimation.apply(this, arguments);
            const swing = HF.startSwing(spriteset, () => requestAnimation.apply(this, arguments));
            if (!swing) return;
            swing.marks = Math.max(0, ...[...swing.ids].map(id => HF.marksOf($dataAnimations[id]).length));
            if (swing.marks > 0) {
                swing.targets = targets.slice();
                sequence = { swing, action: BattleManager._action, interpreter: step, owed: 0, ownWait: false, issued: false };
            } else if (sequence && sequence.swing.targets.some(target => targets.includes(target))) {
                sequence = null; // An unmarked one on the same targets: the steps say when again.
            }
        };

        const updateWait = Interpreter.updateWait;
        Interpreter.updateWait = function() {
            const own = sequence && currentSequence();
            if (!own || own.interpreter !== this) return updateWait.apply(this, arguments);
            const forAnimation = this._waitMode === "battleAnimation";
            if ((this._waitCount > 0 || forAnimation) && !own.repaying) {
                if (markCame(own.swing) && effectAhead(this, false)) {
                    own.owed += this._waitCount;
                    own.ownWait = own.ownWait || forAnimation;
                    this._waitCount = 0;
                    if (forAnimation) this._waitMode = "";
                }
            }
            if (updateWait.apply(this, arguments)) return true;
            if (!own.issued) return false;
            own.issued = false;
            if ((!own.owed && !own.ownWait) || effectAhead(this, true)) return false;
            // The last hit has landed: what was cut from the waits before it.
            own.repaying = true;
            if (own.owed > 0) this.wait(own.owed);
            if (own.ownWait) this.setWaitMode("battleAnimation");
            own.owed = 0;
            own.ownWait = false;
            return updateWait.apply(this, arguments);
        };
    }

    //-------------------------------------------------------------------------
    // The engine's own battle: the next target is applied whenever the battle is not busy

    let stock = null;

    HF.stockSwing = function(swing) {
        if (BattleManager._phase !== "action" || BattleManager._targets.length === 0) return;
        swing.action = BattleManager._action;
        for (const target of BattleManager._targets) swing.hit.set(target, (swing.hit.get(target) || 0) + 1);
        stock = swing;
    };

    /** The swing whose hits are still landing, or null. */
    function stockSwing() {
        if (stock && (BattleManager._phase !== "action" || BattleManager._action !== stock.action || BattleManager._targets.length === 0)) stock = null;
        return stock;
    }

    /** The place in BattleManager._targets of the first hit that is due, or -1. */
    function dueTarget(swing) {
        const targets = BattleManager._targets;
        const left = new Map();
        for (const target of targets) left.set(target, (left.get(target) || 0) + 1);
        const seen = new Set();
        return targets.findIndex(target => {
            if (seen.has(target)) return false;
            seen.add(target);
            return HF.isDue(swing, target, (swing.hit.get(target) || 0) - left.get(target));
        });
    }

    function installStock() {
        const isBusy = BattleManager.isBusy;
        BattleManager.isBusy = function() {
            const swing = stockSwing();
            if (!swing) return isBusy.apply(this, arguments);
            return $gameMessage.isBusy() || this._logWindow.isBusy() || this._spriteset.isAnyoneMoving() || dueTarget(swing) < 0;
        };

        const updateAction = BattleManager.updateAction;
        BattleManager.updateAction = function() {
            const swing = stockSwing();
            const next = swing ? dueTarget(swing) : 0;
            // The hits of one mark land together, whichever target comes first.
            if (next > 0) this._targets.unshift(...this._targets.splice(next, 1));
            return updateAction.apply(this, arguments);
        };
    }

    /** Once the project's plugins are in, over whatever they made of these methods. */
    HF.install = function() {
        if (HF._installed) return;
        HF._installed = true;
        installLog();
        if (Window_BattleLog.prototype.actionEffect) installSequences();
        else installStock();
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
