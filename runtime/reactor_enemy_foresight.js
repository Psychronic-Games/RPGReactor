//=============================================================================
// reactor_enemy_foresight.js - enemies that think ahead
//
// Off unless Database > Reactor Features > Enemies Think Ahead is on, and then
// only for an enemy whose Thinks Ahead strength (rrForesight, 0 to 100) is
// above 0. It plays on the battle screen (turn-based or time-based, and the
// plugins that order turns their own way); the battles on the map have an AI
// of their own.
//
// Just before such an enemy acts:
//   1. Its moves are the action pattern rows whose conditions hold now, each
//      with every target it could be aimed at. A row rated 9 is always taken
//      when it holds, even one that came to hold in the middle of the round;
//      the others only decide between moves that look alike.
//   2. What each move would do is asked of the game's own rules (hit chance,
//      critical chance, damage), so whatever a plugin adds to those counts.
//   3. Those answers are corrected by what the battle has shown so far.
//   4. Short fights are played out on those numbers alone, and the move that
//      leaves the enemy's side best off is used.
//
// The questions are the slow part. They are asked a little per frame while
// nothing is happening in the battle, and kept until a battler changes. If
// thinking fails or takes too long, the enemy keeps the action it already had.
//
// The strength is how often it thinks: 50 is every other action, by chance.
//
// What the imagined fights leave out: counters and automatic skills, boost
// points, cooldowns, moves that change the turn order, summons,
// transformations and troop events. Shields, barriers and scripted effects
// count only once the battle has shown what they do.
//
//   ReactorForesight.strength(enemy)   0 to 100; a plugin may replace it
//   ReactorForesight.last              the latest decision, for looking at
//=============================================================================

(function(root) {
    "use strict";

    const R = root.ReactorForesight = root.ReactorForesight || {};

    /** Rounds each imagined fight looks ahead. Three did best: one sees too little, and at six the errors add up. */
    R.ROUNDS = 3;
    /** Imagined fights per decision, shared among the moves. */
    R.FIGHTS = 200;
    /** Work per frame while the battle waits for the player or for the next action. */
    R.IDLE_MS = 1.5;
    /** Work per frame while the enemy's own turn waits for its decision. */
    R.TURN_MS = 4;
    /** On a slow PC, a wait this long is finished faster: more work per frame, and a quarter of the fights... */
    R.HURRY_AFTER_MS = 200;
    R.HURRY_MS = 20;
    /** ...and after this much work, the enemy acts without an answer. */
    R.MAX_WORK_MS = 600;
    /** How many of an actor's skills an imagined actor picks from. */
    R.ACTOR_ATTACKS = 3;
    R.ACTOR_HEALS = 2;
    /** What a decided fight's ending may move: how late it came, and what it cost the side still standing. */
    R.LATE = 0.1;
    R.DEARLY = 0.3;
    /**
     * What a point of rating is worth. Small on purpose: where the imagined fights
     * see no real difference, as between moves that work by a plugin's script,
     * the ratings still decide.
     */
    R.RATING_POINT = 0.01;
    /** The rating that is not a choice. */
    R.ALWAYS = 9;

    R.last = null;

    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

    //-------------------------------------------------------------------------
    // Who thinks

    /** The feature is on, and this game decides the battle (a shared battle's guest plays what its host reports). */
    R.on = function() {
        if (typeof ReactorFeatures === "undefined" || !ReactorFeatures.on("enemyForesight")) return false;
        return !(typeof ReactorOnlineClassic !== "undefined" && ReactorOnlineClassic.mirror);
    };

    R.strength = function(enemy) {
        const data = enemy && enemy.isEnemy() ? enemy.enemy() : null;
        // VisuMZ_3_BattleAI's Gambit style goes down the list in the order it was written: a script, not a choice.
        if (data && typeof enemy.aiStyle === "function" && String(enemy.aiStyle()).trim().toLowerCase() === "gambit") return 0;
        const value = Math.round(Number(data && data.rrForesight));
        return value > 0 ? Math.min(100, value) : 0;
    };

    //-------------------------------------------------------------------------
    // Asking the game's rules without changing the battle
    //
    // A damage formula may do more than answer (`a.gainTp(5); 500 + a.mat`), and
    // so may a plugin's own steps. Both battlers' values and the variables are
    // put back after each question.

    const isPlain = value => {
        const proto = Object.getPrototypeOf(value);
        return proto === null || Object.getPrototypeOf(proto) === null;
    };
    function copyValue(value) {
        if (Array.isArray(value)) return value.slice();
        if (value && typeof value === "object" && isPlain(value)) return Object.assign({}, value);
        return value;
    }
    function sameValue(now, then) {
        if (now === then) return true;
        if (!now || !then || typeof now !== "object" || typeof then !== "object") return now !== now && then !== then;
        const keys = Object.keys(then);
        return Array.isArray(now) === Array.isArray(then) && keys.length === Object.keys(now).length && keys.every(key => Object.is(now[key], then[key]));
    }
    function remember(battler) {
        const kept = new Map();
        // The trait cache some plugins keep is only ever added to.
        for (const key of Object.keys(battler)) if (key !== "_cache") kept.set(key, [battler[key], copyValue(battler[key])]);
        return kept;
    }
    function putBack(battler, kept) {
        for (const key of Object.keys(battler)) if (key !== "_cache" && !kept.has(key)) delete battler[key];
        for (const [key, [value, copy]] of kept) {
            if (battler[key] !== value) battler[key] = value;
            // Changed in place: the same list, holding what it held.
            if (value !== copy && !sameValue(value, copy)) {
                if (Array.isArray(value)) value.splice(0, value.length, ...copy);
                else {
                    for (const inner of Object.keys(value)) if (!(inner in copy)) delete value[inner];
                    Object.assign(value, copy);
                }
            }
        }
    }
    /** Runs `ask` and leaves the battlers, and the game's variables, as they were. */
    R.unchanged = function(battlers, ask) {
        // The result of the last action is an object of its own, and it still shows on screen.
        const parts = battlers.concat(battlers.map(battler => battler._result).filter(result => result));
        const kept = parts.map(part => [part, remember(part)]);
        const data = typeof $gameVariables !== "undefined" && $gameVariables && $gameVariables._data;
        const variables = Array.isArray(data) ? data.slice() : null;
        try {
            return ask();
        } finally {
            for (const [part, values] of kept) putBack(part, values);
            if (variables && !sameValue(data, variables)) data.splice(0, data.length, ...variables);
        }
    };

    // An enemy only counts on an actor's element rates once its troop has seen
    // them, where a battle AI plugin keeps such a record (VisuMZ_3_BattleAI's
    // Learn Knowledge). Null: nothing is hidden.
    R.unknownElementRate = function(action, target) {
        if (action.subject().isActor() === target.isActor()) return null;
        const unit = target.opponentsUnit();
        if (typeof unit.hasElementAIKnowledge !== "function") return null;
        const unknown = action.elements().some(id => id > 0 && !unit.hasElementAIKnowledge(id, target));
        if (!unknown) return null;
        const plugin = typeof VisuMZ !== "undefined" && VisuMZ.BattleAI && VisuMZ.BattleAI.Settings;
        const rate = Number(plugin && plugin.General && plugin.General.UnknownElementRate);
        return Number.isFinite(rate) ? rate : 1;
    };

    const flat = value => value;

    /** What a use of the action does to one target on average: hit chance, HP and MP taken (below 0: given). */
    R.measure = function(action, target) {
        const item = action.item(), subject = action.subject();
        return R.unchanged(subject === target ? [subject] : [subject, target], () => {
            const out = { hit: 1, hp: 0, mp: 0, drain: false };
            out.hit = Math.max(0, Math.min(1, action.itemHit(target) * (1 - action.itemEva(target))));
            const type = item.damage ? item.damage.type : 0;
            if (type > 0) {
                const unknown = R.unknownElementRate(action, target);
                action.applyVariance = flat;
                if (unknown !== null) action.calcElementRate = () => unknown;
                try {
                    let value = action.makeDamageValue(target, false);
                    const critical = item.damage.critical ? Math.max(0, Math.min(1, action.itemCri(target))) : 0;
                    if (critical > 0.02 && value !== 0) value += (action.makeDamageValue(target, true) - value) * critical;
                    // VisuMZ_1_BattleCore's limit, applied where it deals the damage.
                    if (typeof action.applyDamageCaps === "function") value = action.applyDamageCaps(value);
                    if (type % 2 === 1) out.hp = value; else out.mp = value;
                    out.drain = type === 5;
                } finally {
                    delete action.applyVariance;
                    delete action.calcElementRate;
                }
            }
            for (const effect of item.effects || []) {
                if (effect.code === 11) out.hp -= (target.mhp * effect.value1 + effect.value2) * target.rec;
                else if (effect.code === 12) out.mp -= (target.mmp * effect.value1 + effect.value2) * target.rec;
            }
            const repeats = action.numRepeats();
            out.hp = (Number(out.hp) || 0) * repeats;
            out.mp = (Number(out.mp) || 0) * repeats;
            return out;
        });
    };

    //-------------------------------------------------------------------------
    // Answers, kept until something they depend on changes

    let answers = new WeakMap();
    /** Everything a battler's numbers usually hang on, cheap enough to ask every frame. */
    function stampOf(battler) {
        const equips = battler._equips || (battler._rrEquips && battler._rrEquips.slots) || [];
        let worn = "";
        for (const entry of equips) worn += (entry ? entry._itemId || entry.itemId || 0 : 0) + ",";
        return (battler._level || battler._enemyId || 0) + "|" + (battler._states || []).join() + "|" + (battler._buffs || []).join()
            + "|" + (battler._paramPlus || []).join() + "|" + worn;
    }
    function knowledgeStamp() {
        const known = $gameTroop._aiKnowledge && $gameTroop._aiKnowledge.elementRates;
        return known ? JSON.stringify(known) : "";
    }
    const NEEDS_POOLS = /\b(?:hp|mp|tp|hpRate|mpRate|tpRate|_hp|_mp|_tp)\b/;

    function answerFor(action, target, round) {
        const subject = action.subject(), item = action.item();
        let own = answers.get(subject);
        if (!own) answers.set(subject, own = new Map());
        const key = (action.isItem() ? "i" : "s") + item.id;
        let byTarget = own.get(key);
        if (!byTarget) own.set(key, byTarget = new WeakMap());
        let stamp = round + "/" + stampOf(subject) + "/" + stampOf(target);
        if (item.damage && NEEDS_POOLS.test(item.damage.formula)) stamp += "/" + [subject._hp, subject._mp, subject._tp, target._hp, target._mp, target._tp].join();
        const held = byTarget.get(target);
        if (held && held.stamp === stamp) return { answer: held.answer, asked: false };
        const answer = R.measure(action, target);
        byTarget.set(target, { stamp, answer });
        return { answer, asked: true };
    }

    //-------------------------------------------------------------------------
    // Learning from what really happened
    //
    // The rules are asked what a hit does, but a plugin may step in when it
    // lands: a shield, a last stand, a state that kills by script. So each action
    // is compared with what was expected of it, and the next expectation of the
    // same kind moves towards what was seen. Forgotten when the battle ends.

    let seen = null, watched = null;
    const freshMemory = () => ({ moves: new Map(), targets: new WeakMap(), extras: new Map() });
    const moveKey = (subject, key) => (subject.isActor() ? "a" + subject.actorId() : "e" + subject.enemyId()) + key;
    const blend = (old, value) => (old === undefined ? value : (old + value) / 2);

    /** The damage to expect after what this battle has shown. */
    function corrected(subject, target, key, hp) {
        if (!seen || hp < 0 || subject.isActor() === target.isActor()) return hp;
        const own = seen.moves.get(moveKey(subject, key)), known = own && own.get(target);
        if (hp > 0 && known !== undefined) return hp * known;
        // Another move on the same target: the reason may be the target's or the move's, so half way.
        if (hp > 0) return hp * Math.sqrt(seen.targets.has(target) ? seen.targets.get(target) : 1);
        const extra = seen.extras.get(moveKey(subject, key));
        return extra ? extra.sum / extra.count : hp;
    }

    /** An action begins: what it was expected to do, and everybody's HP. */
    R.watch = function(subject, action) {
        watched = null;
        if (!subject || !action || !action.item() || action.isForRandom() || !action.isForOpponent()) return;
        const key = (action.isItem() ? "i" : "s") + action.item().id;
        const own = answers.get(subject), asked = own && own.get(key);
        if (!asked) return;
        const expected = new Map();
        for (const target of subject.opponentsUnit().aliveMembers()) {
            const held = asked.get(target);
            if (held && held.answer.hp >= 0) expected.set(target, { hp: held.answer.hp, before: target.hp });
        }
        watched = { subject, key: moveKey(subject, key), expected, struck: new Set() };
    };
    R.struck = function(action, target) {
        const expected = watched && action.subject() === watched.subject ? watched.expected.get(target) : null;
        if (expected && (target.result().isHit() || target.hp < expected.before)) watched.struck.add(target);
    };
    /** ...and ends: what it did. */
    R.learn = function(subject) {
        const watch = watched;
        watched = null;
        if (!watch || watch.subject !== subject || !seen) return;
        for (const target of watch.struck) {
            const expected = watch.expected.get(target);
            if (!expected) continue;
            const lost = Math.max(0, expected.before - target.hp);
            if (expected.hp <= 0) {
                const extra = seen.extras.get(watch.key) || { sum: 0, count: 0 };
                extra.sum += lost; extra.count++;
                seen.extras.set(watch.key, extra);
                continue;
            }
            let own = seen.moves.get(watch.key);
            if (!own) seen.moves.set(watch.key, own = new WeakMap());
            const share = Math.min(3, lost / expected.hp);
            // A fallen target took at least this much: that never lowers an expectation.
            const learnt = old => (target.hp > 0 ? blend(old, share) : Math.max(old === undefined ? 1 : old, share));
            own.set(target, learnt(own.get(target)));
            seen.targets.set(target, learnt(seen.targets.get(target)));
        }
    };

    //-------------------------------------------------------------------------
    // What states and buffs mean in an imagined fight

    const BUFF_STEP = 0.25;

    function traitEffects(state) {
        const effect = { fatal: state.id === 1, stun: state.restriction >= 4, regen: 0, deals: 1, takes: 1 };
        for (const trait of state.traits || []) {
            if (trait.code === 22 && trait.dataId === 7) effect.regen += trait.value;
            else if (trait.code === 21 && (trait.dataId === 2 || trait.dataId === 4)) effect.deals *= trait.value;
            else if (trait.code === 21 && (trait.dataId === 3 || trait.dataId === 5)) effect.takes /= Math.max(0.1, trait.value);
            else if (trait.code === 23 && (trait.dataId === 6 || trait.dataId === 7)) effect.takes *= trait.value;
            else if (trait.code === 62 && trait.dataId === 1) effect.takes *= 0.5;
        }
        const turns = state.autoRemovalTiming ? Math.max(1, ((Number(state.minTurns) || 1) + (Number(state.maxTurns) || 1)) / 2) : 99;
        return effect.fatal || effect.stun || effect.regen || effect.deals !== 1 || effect.takes !== 1 ? Object.assign(effect, { turns }) : null;
    }

    /** The states and buffs a use may leave, with each target's chance of it. */
    function lasting(action, targets, size) {
        const list = [], item = action.item(), subject = action.subject();
        const add = (effect, chance) => {
            const chances = new Float64Array(size);
            for (const [index, target] of targets) chances[index] = chance(target);
            list.push(Object.assign({ chances }, effect));
        };
        const addState = (id, chance) => {
            const state = $dataStates[id], effect = state && traitEffects(state);
            if (!effect) return;
            add(effect, target => (target.isStateResist(id) ? 0 : chance * (action.isCertainHit() ? 1 : target.stateRate(id) * action.lukEffectRate(target))));
        };
        for (const effect of item.effects || []) {
            if (effect.code === 21) {
                if (effect.dataId > 0) addState(effect.dataId, effect.value1);
                else for (const id of subject.attackStates()) addState(id, effect.value1 * subject.attackStatesRate(id));
            } else if (effect.code === 31 || effect.code === 32) {
                const step = effect.code === 31 ? BUFF_STEP : -BUFF_STEP, turns = Math.max(1, effect.value1);
                const base = { stun: false, regen: 0, deals: 1, takes: 1, turns };
                if (effect.dataId === 2 || effect.dataId === 4) base.deals = 1 + step;
                else if (effect.dataId === 3 || effect.dataId === 5) base.takes = 1 - step;
                else continue;
                add(base, target => (effect.code === 31 ? 1 : target.debuffRate(effect.dataId)));
            }
        }
        return list;
    }

    //-------------------------------------------------------------------------
    // The table: every battler and move as plain numbers

    function reachOf(action, units) {
        const mine = action.subject().isActor() ? 0 : 1;
        if (action.isForUser()) return [action.subject()];
        if (action.isForAnyone() || action.isForRandomAny()) return units[0].concat(units[1]);
        return units[action.isForOpponent() ? 1 - mine : mine];
    }

    /** One move as numbers. A generator: each question to the game is a place to stop for this frame. */
    function* moveOf(battler, object, board) {
        const action = new Game_Action(battler), isItem = DataManager.isItem(object);
        if (isItem) action.setItem(object.id); else action.setSkill(object.id);
        const reach = reachOf(action, board.units);
        const move = {
            key: (isItem ? "i" : "s") + object.id, object, isItem,
            mp: isItem ? 0 : battler.skillMpCost(object), tp: isItem ? 0 : battler.skillTpCost(object), tpGain: Number(object.tpGain) || 0,
            all: action.isForAll() && !action.isForUser(), random: action.isForRandom() ? Math.max(1, action.numTargets()) : 0,
            self: action.isForUser(), aimed: action.needsSelection(), both: action.isForAnyone() || action.isForRandomAny(),
            harms: action.isForOpponent(), fallen: action.isForDeadFriend(),
            revives: (object.effects || []).some(effect => effect.code === 22 && effect.dataId === battler.deathStateId()),
            hit: new Float64Array(board.size), hp: new Float64Array(board.size), change: new Float64Array(board.size), drain: false, leaves: []
        };
        const targets = [];
        for (const target of reach) {
            const index = board.all.indexOf(target);
            if (index < 0) continue;
            targets.push([index, target]);
            const { answer, asked } = answerFor(action, target, board.stamp);
            move.hit[index] = answer.hit; move.hp[index] = corrected(battler, target, move.key, answer.hp); move.change[index] = answer.mp;
            move.drain = move.drain || answer.drain;
            if (asked) yield;
        }
        move.leaves = lasting(action, targets, board.size);
        move.heals = !move.harms && (move.revives || targets.some(([index]) => move.hp[index] < 0));
        yield;
        return move;
    }

    /** What an imagined actor picks from: its strongest attacks and best heals of those it can use now. */
    function* actorMoves(actor, board) {
        const attacks = [], heals = [], seen = new Set(), enemies = board.units[1];
        const skills = [$dataSkills[actor.attackSkillId()]].concat(actor.skills());
        for (const skill of skills) {
            if (!skill || seen.has(skill.id) || !(skill.damage.type > 0 || (skill.effects || []).some(effect => effect.code === 11 || effect.code === 22))) continue;
            seen.add(skill.id);
            const usable = actor.canUse(skill);
            yield;
            if (!usable) continue;
            const action = new Game_Action(actor);
            action.setSkill(skill.id);
            const harms = action.isForOpponent() && (skill.damage.type === 1 || skill.damage.type === 5);
            const targets = harms ? enemies : action.isForUser() ? [actor] : action.isForOpponent() ? [] : board.units[0];
            if (!targets.length) continue;
            const { answer } = answerFor(action, targets[0], board.stamp);
            const worth = corrected(actor, targets[0], "s" + skill.id, answer.hp) * answer.hit * (action.isForAll() ? targets.length : action.isForRandom() ? Math.max(1, action.numTargets()) : 1);
            if (harms && worth > 0) attacks.push({ skill, worth });
            else if (!harms && (worth < 0 || (skill.effects || []).some(effect => effect.code === 22 && effect.dataId === actor.deathStateId()))) heals.push({ skill, worth: -worth });
            yield;
        }
        const best = (list, count) => list.sort((a, b) => b.worth - a.worth).slice(0, count).map(entry => entry.skill);
        const moves = [];
        for (const skill of best(attacks, R.ACTOR_ATTACKS).concat(best(heals, R.ACTOR_HEALS))) moves.push(yield* moveOf(actor, skill, board));
        return moves;
    }

    // Turn, HP, MP and TP conditions are followed through an imagined fight.
    // The others (states, switches, the party's level) stay as they are now.
    const FOLLOWED = [1, 2, 3, 7];
    function rowsOf(enemy, moves) {
        const rows = [];
        for (const pattern of enemy.rrActionPatterns()) {
            const object = enemy.rrPatternObject(pattern);
            const move = object && moves.find(entry => entry.object === object);
            if (!move || move.isItem) continue;
            const conditions = Array.isArray(pattern.conditions) ? pattern.conditions
                : [{ type: pattern.conditionType, param1: pattern.conditionParam1, param2: pattern.conditionParam2 }];
            const followed = [];
            let holds = true;
            for (const condition of conditions) {
                if (!condition) holds = false;
                else if (FOLLOWED.includes(condition.type)) followed.push(condition);
                else if (!enemy.meetsActionCondition(condition.type, condition.param1, condition.param2, pattern, condition)) holds = false;
            }
            // Barred for another reason than its cost (sealed, a cooldown).
            if (holds && move.mp <= enemy.mp && move.tp <= enemy.tp && !enemy.canUse(object)) holds = false;
            if (holds) rows.push({ rating: pattern.rating, move, conditions: followed });
        }
        return rows;
    }

    function* enemyMoves(enemy, board) {
        const moves = [];
        for (const pattern of enemy.rrActionPatterns()) {
            const object = enemy.rrPatternObject(pattern);
            if (!object || !object.scope || moves.some(move => move.object === object)) continue;
            moves.push(yield* moveOf(enemy, object, board));
        }
        return moves;
    }

    /** The living battlers and all they can do. */
    function* boardOf() {
        const party = $gameParty.battleMembers().filter(member => member.isAppeared()), troop = $gameTroop.members().filter(member => member.isAppeared());
        const all = party.concat(troop), size = all.length;
        const board = { all, size, party: party.length, units: [party, troop], stamp: $gameTroop.turnCount() + "/" + knowledgeStamp(), moves: [], rows: [], spread: [] };
        for (const battler of all) {
            const active = battler.isAlive();
            const moves = !active ? [] : battler.isActor() ? yield* actorMoves(battler, board) : yield* enemyMoves(battler, board);
            board.moves.push(moves);
            board.rows.push(battler.isActor() || !active ? [] : rowsOf(battler, moves));
            // How far below the best rating a row is still picked: RPG Maker's 2, or a battle AI plugin's own.
            board.spread.push(battler.isEnemy() && typeof battler.aiRatingVariance === "function" ? Math.max(0, Number(battler.aiRatingVariance()) || 0) : 2);
        }
        board.mhp = Float64Array.from(all, battler => Math.max(1, battler.mhp));
        board.mmp = Float64Array.from(all, battler => battler.mmp);
        board.mtp = Float64Array.from(all, battler => battler.maxTp());
        board.agi = Float64Array.from(all, battler => battler.agi);
        board.tgr = Float64Array.from(all, battler => Math.max(0.001, battler.tgr));
        board.turn = $gameTroop.turnCount();
        return board;
    }

    //-------------------------------------------------------------------------
    // The imagined fight, on numbers only

    function stateOf(board) {
        const { all, size } = board;
        const state = { hp: new Float64Array(size), mp: new Float64Array(size), tp: new Float64Array(size), stun: new Float64Array(size), effects: all.map(() => []), turn: board.turn };
        all.forEach((battler, i) => {
            state.hp[i] = battler.hp; state.mp[i] = battler.mp; state.tp[i] = battler.tp;
            if (battler.canMove() || !battler.isAlive()) return;
            // Held now: until the longest of the states that hold it ends.
            for (const id of battler._states || []) {
                const held = $dataStates[id];
                if (held && held.restriction >= 4) state.stun[i] = Math.max(state.stun[i], held.autoRemovalTiming ? battler._stateTurns[id] || 1 : 99);
            }
        });
        return state;
    }
    function restart(state, from) {
        state.hp.set(from.hp); state.mp.set(from.mp); state.tp.set(from.tp); state.stun.set(from.stun);
        for (const list of state.effects) list.length = 0;
        state.turn = from.turn;
    }

    function pickTarget(board, state, from, to) {
        let sum = 0;
        for (let j = from; j < to; j++) if (state.hp[j] > 0) sum += board.tgr[j];
        let roll = Math.random() * sum;
        for (let j = from; j < to; j++) {
            if (state.hp[j] <= 0) continue;
            roll -= board.tgr[j];
            if (roll <= 0) return j;
        }
        return -1;
    }
    function rateOf(state, index, kind) {
        let rate = 1;
        for (const effect of state.effects[index]) rate *= effect.of[kind];
        return rate;
    }

    function strike(board, state, user, move, target) {
        if (target < 0) return;
        if (state.hp[target] <= 0) {
            if (move.fallen && move.revives) state.hp[target] = Math.min(board.mhp[target], Math.max(1, -move.hp[target]));
            return;
        }
        if (move.fallen || Math.random() >= move.hit[target]) return;
        let value = move.hp[target];
        if (value > 0) value *= rateOf(state, user, "deals") * rateOf(state, target, "takes") * (0.9 + Math.random() * 0.2);
        const before = state.hp[target];
        state.hp[target] = Math.min(board.mhp[target], Math.max(0, before - value));
        if (move.drain && before > state.hp[target]) state.hp[user] = Math.min(board.mhp[user], state.hp[user] + before - state.hp[target]);
        if (move.change[target]) state.mp[target] = Math.min(board.mmp[target], Math.max(0, state.mp[target] - move.change[target]));
        if (state.hp[target] <= 0) { state.stun[target] = 0; state.effects[target].length = 0; return; }
        for (const effect of move.leaves) {
            if (Math.random() >= effect.chances[target]) continue;
            if (effect.fatal) { state.hp[target] = 0; state.stun[target] = 0; state.effects[target].length = 0; return; }
            if (effect.stun) state.stun[target] = Math.max(state.stun[target], effect.turns);
            if (!effect.regen && effect.deals === 1 && effect.takes === 1) continue;
            const running = state.effects[target].find(entry => entry.of === effect);
            if (running) running.turns = effect.turns; else state.effects[target].push({ of: effect, turns: effect.turns });
        }
    }

    function act(board, state, user, move, target) {
        state.mp[user] -= move.mp;
        state.tp[user] = Math.min(board.mtp[user], state.tp[user] - move.tp + move.tpGain);
        if (move.self) { strike(board, state, user, move, user); return; }
        const isActor = user < board.party;
        let onParty = move.harms !== isActor;
        if (move.both && target >= 0) onParty = target < board.party;
        const anySide = move.both && target < 0;
        const from = anySide || onParty ? 0 : board.party, to = !anySide && onParty ? board.party : board.size;
        if (move.all) { for (let j = from; j < to; j++) if (state.hp[j] > 0 || move.fallen) strike(board, state, user, move, j); return; }
        if (move.random) { for (let i = 0; i < move.random; i++) strike(board, state, user, move, pickTarget(board, state, from, to)); return; }
        if (target < 0 || (state.hp[target] <= 0 && !move.fallen)) target = move.fallen ? target : pickTarget(board, state, from, to);
        strike(board, state, user, move, target);
    }

    const affords = (state, user, move) => move.mp <= state.mp[user] && move.tp <= state.tp[user];

    /** An imagined player: heals who is under half, otherwise hits where it does the most, and finishes who it can. */
    function actorActs(board, state, user) {
        const moves = board.moves[user];
        let low = -1, lowRate = 1, fallen = -1;
        for (let j = 0; j < board.party; j++) {
            if (state.hp[j] <= 0) { fallen = j; continue; }
            const rate = state.hp[j] / board.mhp[j];
            if (rate < lowRate) { lowRate = rate; low = j; }
        }
        let best = null, at = -1, top = 0.2;
        if (lowRate < 0.45 || fallen >= 0) for (const move of moves) {
            if (!move.heals || !affords(state, user, move)) continue;
            if (move.fallen) { if (fallen >= 0 && move.revives && top < 0.6) { best = move; at = fallen; top = 0.6; } continue; }
            let worth = 0;
            for (let j = move.all ? 0 : low; j >= 0 && j < (move.all ? board.party : low + 1); j++) {
                if (state.hp[j] > 0 && (!move.self || j === user)) worth += Math.min(-move.hp[j], board.mhp[j] - state.hp[j]) / board.mhp[j];
            }
            if (worth > top) { best = move; at = move.all || move.self ? -1 : low; top = worth; }
        }
        if (!best) {
            top = 0;
            for (const move of moves) {
                if (!move.harms || !affords(state, user, move)) continue;
                let worth = 0, aim = -1;
                for (let j = board.party; j < board.size; j++) {
                    if (state.hp[j] <= 0) continue;
                    const damage = move.hp[j] * move.hit[j];
                    const each = Math.min(damage, state.hp[j]) / board.mhp[j] + (damage >= state.hp[j] ? 0.5 : 0);
                    if (move.all) worth += each; else if (each > worth) { worth = each; aim = j; }
                }
                worth *= (move.random || 1) * (0.8 + Math.random() * 0.4);
                if (worth > top) { best = move; at = aim; top = worth; }
            }
        }
        if (best) act(board, state, user, best, at);
    }

    function rowHolds(board, state, user, row) {
        if (!affords(state, user, row.move)) return false;
        for (const { type, param1, param2 } of row.conditions) {
            if (type === 1) {
                if (param2 ? !(state.turn > 0 && state.turn >= param1 && state.turn % param2 === param1 % param2) : state.turn !== param1) return false;
                continue;
            }
            const rate = type === 2 ? state.hp[user] / board.mhp[user]
                : type === 3 ? (board.mmp[user] > 0 ? state.mp[user] / board.mmp[user] : 0) : (board.mtp[user] > 0 ? state.tp[user] / board.mtp[user] : 0);
            if (rate < param1 || rate > param2) return false;
        }
        return true;
    }
    /** Every enemy after the first move, the thinking one too, goes by its ratings. */
    function enemyActs(board, state, user) {
        const rows = board.rows[user], spread = board.spread[user];
        let top = 0;
        for (const row of rows) if (row.rating > top && rowHolds(board, state, user, row)) top = row.rating;
        const weigh = row => (row.rating >= top - spread && rowHolds(board, state, user, row) ? row.rating - top + spread + 1 : 0);
        let sum = 0;
        for (const row of rows) sum += weigh(row);
        let roll = Math.random() * sum;
        for (const row of rows) {
            const weight = weigh(row);
            if (!weight) continue;
            roll -= weight;
            if (roll <= 0) { act(board, state, user, row.move, -1); return; }
        }
    }

    /** -1: the party has fallen, 1: the troop has, 0: neither. */
    function outcome(board, state) {
        let party = false, troop = false;
        for (let j = 0; j < board.size; j++) if (state.hp[j] > 0) { if (j < board.party) party = true; else troop = true; }
        return !party ? -1 : !troop ? 1 : 0;
    }
    /**
     * How good it is for the troop, about -1 to 1: who stands counts, then how
     * much life they have. A fight the troop loses anyway is better lost late and
     * dearly, so it still has a best move, and one it wins better won soon.
     */
    function worthOf(board, state, round) {
        const over = outcome(board, state), late = (round / R.ROUNDS) * R.LATE;
        const sides = [0, 0];
        for (let j = 0; j < board.size; j++) if (state.hp[j] > 0) sides[j < board.party ? 0 : 1] += 0.35 + 0.65 * state.hp[j] / board.mhp[j];
        const lead = sides[1] / (board.size - board.party) - sides[0] / board.party;
        if (!over) return lead * 0.8;
        return over < 0 ? 1 - late - (1 - lead) * R.DEARLY : late - 1 + (1 + lead) * R.DEARLY;
    }

    function playOut(board, state, orders, option) {
        let first = true;
        for (let round = 0; round < R.ROUNDS; round++) {
            let order = orders[round];
            if (!order) {
                order = board.all.map((battler, i) => i).filter(i => state.hp[i] > 0);
                const speed = order.reduce((list, i) => { list[i] = board.agi[i] + Math.random() * (5 + board.agi[i] / 4); return list; }, []);
                order.sort((a, b) => speed[b] - speed[a]);
            }
            for (const user of order) {
                if (first) { first = false; act(board, state, user, option.move, option.target); }
                else if (state.hp[user] <= 0 || state.stun[user] > 0) continue;
                else if (user < board.party) actorActs(board, state, user);
                else enemyActs(board, state, user);
                if (outcome(board, state)) return worthOf(board, state, round);
            }
            for (let j = 0; j < board.size; j++) {
                if (state.hp[j] <= 0) continue;
                if (state.stun[j] > 0) state.stun[j]--;
                const running = state.effects[j];
                for (let i = running.length - 1; i >= 0; i--) {
                    if (running[i].of.regen) state.hp[j] = Math.min(board.mhp[j], Math.max(1, state.hp[j] + running[i].of.regen * board.mhp[j]));
                    if (--running[i].turns <= 0) running.splice(i, 1);
                }
            }
            state.turn++;
        }
        return worthOf(board, state, R.ROUNDS);
    }

    //-------------------------------------------------------------------------
    // Deciding

    /** Turn conditions as this turn has them: the engine's count adds one, for enemies that choose before the turn begins. */
    function inThisTurn(enemy, ask) {
        const turn = $gameTroop.turnCount();
        if (BattleManager.isTpb() || enemy.turnCount() !== turn + 1) return ask();
        enemy.turnCount = () => turn;
        try { return ask(); } finally { delete enemy.turnCount; }
    }

    /**
     * The pattern rows that hold at this moment; only those rated 9 where there are any.
     * Asked at the enemy's own action, because one may have come to hold since the round
     * began: the attack a charge was for, after the charge.
     */
    R.rows = function(enemy) {
        const rows = inThisTurn(enemy, () => enemy.rrActionPatterns().filter(pattern => enemy.rrPatternObject(pattern) && enemy.isActionValid(pattern)));
        const always = rows.filter(row => row.rating >= R.ALWAYS);
        return always.length ? always : rows;
    };

    const actionFor = (enemy, row) => {
        const action = new Game_Action(enemy);
        action.setEnemyAction(row);
        return action;
    };

    /** The moves open to the enemy now, each with every target it may be aimed at. */
    R.options = function(enemy, board, rows) {
        const own = board.all.indexOf(enemy), options = [];
        if (own < 0) return options;
        for (const row of rows) {
            const object = enemy.rrPatternObject(row), move = board.moves[own].find(entry => entry.object === object);
            if (!move || options.some(option => option.move === move)) continue;
            if (!move.aimed) { options.push({ move, target: -1, row, sum: 0, fights: 0 }); continue; }
            // Asked of the action, so a plugin's own targeting conditions hold.
            const sides = new Set();
            for (const target of actionFor(enemy, row).itemTargetCandidates()) {
                const index = board.all.indexOf(target);
                if (index < 0 || (move.all && sides.has(target.isActor()))) continue;
                sides.add(target.isActor());
                options.push({ move, target: index, row, sum: 0, fights: 0 });
            }
        }
        return options;
    };

    /** Who acts from here on, by place on the board: this turn from the thinking enemy, and the next where a plugin already knows it. */
    function ordersFrom(enemy, board) {
        const places = list => (Array.isArray(list) ? list.map(battler => board.all.indexOf(battler)).filter(index => index >= 0) : []);
        const own = board.all.indexOf(enemy);
        const queued = BattleManager.isTpb() ? [] : places(BattleManager._actionBattlers);
        const next = places(BattleManager._otb_actionBattlersNext);
        if (!BattleManager.isTpb()) return [[own].concat(queued), next.length ? next : null];
        const rest = board.all.map((battler, i) => i).filter(i => i !== own).sort((a, b) => board.agi[b] - board.agi[a]);
        return [[own].concat(rest)];
    }

    /** How a move has done so far. */
    R.standing = option => (option.fights ? option.sum / option.fights : -1) + option.row.rating * R.RATING_POINT;

    function* think(enemy, hurried) {
        const rows = R.rows(enemy);
        // One move and nobody to aim it at: used as it is, with nothing to work out.
        if (rows.length === 1 && !actionFor(enemy, rows[0]).needsSelection()) {
            const only = { move: { object: enemy.rrPatternObject(rows[0]) }, target: -1, row: rows[0], sum: 0, fights: 0 };
            return { board: null, chosen: only, options: [only] };
        }
        if (!rows.length) return null;
        const board = yield* boardOf();
        let options = R.options(enemy, board, rows);
        if (!options.length) return null;
        const all = options.slice(), orders = ordersFrom(enemy, board), start = stateOf(board), state = stateOf(board);
        const stages = Math.ceil(Math.log2(options.length));
        // Each stage gives the moves still in it an equal share, and drops the worse half.
        for (let stage = 0; stage < stages; stage++) {
            const share = Math.max(2, Math.floor(R.FIGHTS / (hurried() ? 4 : 1) / stages / options.length));
            for (let i = 0; i < share; i++) {
                for (const option of options) {
                    restart(state, start);
                    option.sum += playOut(board, state, orders, option);
                    option.fights++;
                }
                yield;
            }
            options.sort((a, b) => R.standing(b) - R.standing(a));
            options = options.slice(0, Math.ceil(options.length / 2));
        }
        return { board, chosen: options[0], options: all };
    }

    /** The whole decision at once, for a test or a plugin that cannot wait: { chosen: { move, target }, options, board }, or null. */
    R.decide = function(enemy) {
        const job = { steps: think(enemy, () => false) };
        work(job, Infinity);
        return job.result;
    };

    /** Runs a generator for up to `limit` ms; true when it has finished. */
    function work(job, limit) {
        const until = now() + limit;
        do {
            const step = job.steps.next();
            if (step.done) { job.result = step.value; return true; }
        } while (now() < until);
        return false;
    }

    function take(action, decision) {
        const { row, target } = decision.chosen;
        action.clearPlannedTargets();
        action.clear();
        action.setEnemyAction(row);
        if (target >= 0) action.setTargetBattler(decision.board.all[target]);
    }

    /** An action it does not think about: still a move rated 9 where one holds now. */
    function keepSetPiece(enemy, action) {
        const rows = R.rows(enemy);
        if (!rows.length || rows[0].rating < R.ALWAYS || rows.some(row => enemy.rrPatternObject(row) === action.item())) return;
        take(action, { board: null, chosen: { row: rows[Math.randomInt(rows.length)], target: -1 } });
    }

    let job = null, ready = null;

    /** At an enemy's turn: true while the battle must wait for its decision. Each action is thought about once. */
    R.holds = function(subject) {
        if (!subject || !subject.isEnemy() || !R.on()) return false;
        const action = subject.currentAction();
        if (!action || !action.item() || action._forcing || action._forceAction || action._rrForesight || subject.isConfused() || !subject.canMove()) return false;
        if (!job || job.action !== action) {
            const strength = R.strength(subject);
            if (Math.random() * 100 >= strength) {
                action._rrForesight = true;
                try {
                    if (strength > 0) keepSetPiece(subject, action);
                } catch (error) {
                    console.error("Enemies Think Ahead: the enemy keeps its ordinary action.", error);
                }
                return false;
            }
            const started = now();
            job = { action, steps: think(subject, () => now() - started > R.HURRY_AFTER_MS), started, frames: 0, worked: 0 };
        }
        let done = false;
        const before = now();
        job.frames++;
        try {
            done = work(job, before - job.started > R.HURRY_AFTER_MS ? R.HURRY_MS : R.TURN_MS);
            job.worked += now() - before;
            if (done && job.result) take(action, job.result);
        } catch (error) {
            console.error("Enemies Think Ahead: the enemy keeps its ordinary action.", error);
            job.failed = true;
        }
        if (!done && !job.failed && job.worked < R.MAX_WORK_MS) return true;
        const result = job.result;
        R.last = {
            enemy: subject.name(), decided: !!result && !job.failed, frames: job.frames, ms: job.worked, wait: now() - job.started,
            action: action.item() ? action.item().name : "",
            options: result ? result.options.map(option => ({
                name: option.move.object.name, target: option.target < 0 ? "" : result.board.all[option.target].name(),
                worth: option.fights ? option.sum / option.fights : 0, fights: option.fights
            })) : []
        };
        action._rrForesight = true;
        job = null;
        return false;
    };

    // Between actions and while the player chooses, the numbers are asked ahead
    // of time. Never while an action plays: a plugin may be counting its hits.
    R.watching = () => R.on() && $gameTroop.aliveMembers().some(enemy => R.strength(enemy) > 0);

    const QUIET = ["start", "input", "turn"];
    R.prepare = function() {
        if (job || !$gameParty.inBattle() || !QUIET.includes(BattleManager._phase) || !R.watching()) return;
        let stamp = $gameTroop.turnCount() + "/" + knowledgeStamp();
        for (const battler of BattleManager.allBattleMembers()) stamp += "/" + stampOf(battler) + (battler.isAlive() ? "" : "x");
        if (!ready || ready.stamp !== stamp) ready = { stamp, steps: boardOf(), done: false };
        if (ready.done) return;
        try {
            ready.done = work(ready, R.IDLE_MS);
        } catch (error) {
            // The same question at the enemy's turn says what went wrong.
            ready.done = true;
        }
    };

    R.reset = function() {
        job = null; ready = null; watched = null; answers = new WeakMap(); seen = freshMemory(); R.last = null;
    };

    //-------------------------------------------------------------------------
    // Installed when the game starts, over whichever plugin runs the turns

    R.install = function() {
        if (R._installed || typeof BattleManager === "undefined") return;
        R._installed = true;
        const processTurn = BattleManager.processTurn;
        BattleManager.processTurn = function() {
            if (R.holds(this._subject)) return;
            processTurn.apply(this, arguments);
        };
        const update = BattleManager.update;
        BattleManager.update = function() {
            update.apply(this, arguments);
            R.prepare();
        };
        const startAction = BattleManager.startAction;
        BattleManager.startAction = function() {
            if (R.watching()) R.watch(this._subject, this._subject && this._subject.currentAction());
            return startAction.apply(this, arguments);
        };
        const endAction = BattleManager.endAction;
        BattleManager.endAction = function() {
            R.learn(this._subject);
            return endAction.apply(this, arguments);
        };
        const apply = Game_Action.prototype.apply;
        Game_Action.prototype.apply = function(target) {
            const result = apply.apply(this, arguments);
            if (watched) R.struck(this, target);
            return result;
        };
        const startBattle = BattleManager.startBattle;
        BattleManager.startBattle = function() {
            R.reset();
            startBattle.apply(this, arguments);
        };
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
