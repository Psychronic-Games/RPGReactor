'use strict';
// Common Event Hooks (System.json > rrCommonEventHooks, gated by ReactorFeatures
// commonEventHooks): editor registry, DatabaseReferenceFinder integration, and
// runtime execution across battle, combat, death, menu, save, and shop moments.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const CommonEventHooks = require('../src/database/CommonEventHooks.js');
const DatabaseReferenceFinder = require('../src/database/DatabaseReferenceFinder.js');
const ReactorFeatures = require('../src/ReactorFeatures.js');

function createRuntime() {
    const context = { console, Math: Object.assign(Object.create(Math), { randomInt: max => Math.floor(max * Math.random()) }), JSON, Set, Object, Array, Number, String };
    vm.createContext(context);
    vm.runInContext('Number.prototype.clamp = function(a, b) { return Math.min(Math.max(this, a), b); };', context);
    for (const file of [
        'reactor_features.js',
        'reactor_objects.js',
        'reactor_objects_interpreter.js',
        'reactor_objects_actions.js',
        'reactor_objects_battlers.js'
    ]) {
        vm.runInContext(
            fs.readFileSync(path.join(repoRoot, 'runtime', file), 'utf8'),
            context,
            { filename: file }
        );
    }
    const log = [];
    vm.runInContext(`
        var Utils = { isOptionValid: () => false };
        var ReactorEvents = { emit() {}, _dying: new WeakSet(), noteFatal() {}, causeOfDeath: () => null };
        var ImageManager = { loadFace() {}, loadPicture() {} };
        var $dataSystem = { switches: ['', 'S1'], variables: ['', 'V1', 'V2'], rrCommonEventHooks: {} };
        var $dataCommonEvents = [null];
        var $gameSystem = {};
        var $gameTemp = new Game_Temp();
        var $gameSwitches = new Game_Switches();
        var $gameVariables = new Game_Variables();
        var $gameMap = { mapId: () => 1, refreshIfNeeded() {}, requestRefresh() {} };
        var $gameParty = { inBattle: () => true };
        var $gameTroop = { members: () => [] };
    `, Object.assign(context, { __log: log }));
    return { context, log };
}

test('CommonEventHooks registry keeps System.json clean and validates keys', () => {
    const system = {};
    assert.equal(CommonEventHooks.get(system, 'preBattle'), 0);
    assert.equal(CommonEventHooks.set(system, 'unknownHook', 5), false);
    assert.equal(Object.hasOwn(system, 'rrCommonEventHooks'), false);

    assert.equal(CommonEventHooks.set(system, 'preBattle', 3), true);
    assert.equal(CommonEventHooks.set(system, 'onCritical', 7), true);
    assert.deepEqual(CommonEventHooks.all(system), { preBattle: 3, onCritical: 7 });
    assert.deepEqual(system.rrCommonEventHooks, { preBattle: 3, onCritical: 7 });

    // Clearing every hook removes rrCommonEventHooks completely.
    assert.equal(CommonEventHooks.set(system, 'preBattle', 0), true);
    assert.equal(CommonEventHooks.set(system, 'onCritical', 0), true);
    assert.equal(Object.hasOwn(system, 'rrCommonEventHooks'), false);
    assert.deepEqual(CommonEventHooks.all(system), {});
});

test('DatabaseReferenceFinder lists System Common Event Hooks on Referenced by', () => {
    const system = { partyMembers: [], rrCommonEventHooks: { preBattle: 2, openShop: 5 } };
    const finder = new DatabaseReferenceFinder({
        data: { commonEvents: [null, { id: 1, name: 'A', list: [] }, { id: 2, name: 'B', list: [] }] },
        getSystem: () => system
    });
    const refs = finder.findReferences('commonEvents', 2);
    assert.equal(refs.length, 1);
    assert.equal(refs[0].type, 'system');
    assert.equal(refs[0].where, 'Common Event Hooks');
});

test('ReactorFeatures commonEventHooks toggle hides the editor card and disables runtime hooks', () => {
    const system = { rrCommonEventHooks: { preBattle: 1 } };
    assert.equal(ReactorFeatures.on('commonEventHooks', system), true);
    ReactorFeatures.set('commonEventHooks', false, system);
    assert.equal(ReactorFeatures.on('commonEventHooks', system), false);

    const { context } = createRuntime();
    context.$dataSystem.rrCommonEventHooks = { preBattle: 1 };
    context.$dataCommonEvents[1] = {
        id: 1,
        list: [
            { code: 121, indent: 0, parameters: [1, 1, 0] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };

    // Off: nothing runs.
    context.$dataSystem.rrFeatures = { commonEventHooks: false };
    assert.equal(context.ReactorCommonEventHooks.run('preBattle'), false);
    assert.equal(context.$gameSwitches.value(1), false);

    // On: runs and flips switch 1.
    context.$dataSystem.rrFeatures = {};
    assert.equal(context.ReactorCommonEventHooks.run('preBattle'), true);
    assert.equal(context.$gameSwitches.value(1), true);
});

test('ReactorCommonEventHooks executes Common Events with context, guards re-entrancy, and reserves post-battle hooks', () => {
    const { context, log } = createRuntime();
    context.$dataSystem.rrCommonEventHooks = {
        onCritical: 1,
        postBattle: 2,
        preDeath: 3,
        postDeath: 4
    };
    context.$dataCommonEvents[1] = {
        id: 1,
        list: [
            { code: 122, indent: 0, parameters: [1, 1, 1, 0, 1, 0, 0] }, // V1 += 1
            { code: 355, indent: 0, parameters: ['__log.push($gameTemp._rrHookContext.hook); ReactorCommonEventHooks.run("onCritical");'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };
    context.$dataCommonEvents[2] = { id: 2, list: [{ code: 0, indent: 0, parameters: [] }] };
    context.$dataCommonEvents[3] = {
        id: 3,
        list: [
            { code: 355, indent: 0, parameters: ['__log.push("pre:" + $gameTemp._rrHookContext.battler._states.length);'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };
    context.$dataCommonEvents[4] = {
        id: 4,
        list: [
            { code: 355, indent: 0, parameters: ['__log.push("post:" + $gameTemp._rrHookContext.battler._states.length);'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };

    // Re-entrant call inside onCritical is ignored; V1 increments exactly once.
    assert.equal(context.ReactorCommonEventHooks.run('onCritical', { extra: true }), true);
    assert.equal(context.$gameVariables.value(1), 1);
    assert.deepEqual(log, ['onCritical']);
    assert.equal(context.$gameTemp._rrHookContext, undefined, 'hook context cleaned up after run');

    // Reserve queues common event id onto $gameTemp.
    assert.equal(context.ReactorCommonEventHooks.reserve('postBattle'), true);
    assert.equal(context.$gameTemp.retrieveCommonEvent().id, 2);

    // preDeath runs before clearStates(); postDeath runs after clearStates().
    log.length = 0;
    const battler = Object.create(context.Game_BattlerBase.prototype);
    battler._hp = 10;
    battler._states = [5, 8];
    battler._stateTurns = {};
    battler._buffs = [0, 0, 0, 0, 0, 0, 0, 0];
    battler._buffTurns = [0, 0, 0, 0, 0, 0, 0, 0];
    battler.die();
    assert.deepEqual(log, ['pre:2', 'post:0']);
});

test('Game_Action.apply fires onCritical, onEvade, and onMiss hooks appropriately', () => {
    const { context, log } = createRuntime();
    context.$dataSystem.rrCommonEventHooks = { onCritical: 1, onEvade: 2, onMiss: 3 };
    for (const [id, tag] of [[1, 'CRIT'], [2, 'EVADE'], [3, 'MISS']]) {
        context.$dataCommonEvents[id] = {
            id,
            list: [
                { code: 355, indent: 0, parameters: [`__log.push(${JSON.stringify(tag)});`] },
                { code: 0, indent: 0, parameters: [] }
            ]
        };
    }

    const makeAction = ({ hit, eva, cri }) => {
        const subject = {
            clearResult() {},
            cri,
            isActor: () => true,
            actorId: () => 1,
            setLastTarget() {}
        };
        const result = {
            clear() { this.used = false; this.missed = false; this.evaded = false; this.critical = false; this.dodged = false; },
            isHit() { return this.used && !this.missed && !this.evaded; }
        };
        const target = {
            result: () => result,
            cev: 0,
            isActor: () => false,
            index: () => 0
        };
        const action = Object.create(context.Game_Action.prototype);
        action.subject = () => subject;
        action.item = () => ({ damage: { type: 1, critical: true }, effects: [] });
        action.testApply = () => true;
        action.itemHit = () => hit;
        action.itemEva = () => eva;
        action.isPhysical = () => true;
        action.isDrain = () => false;
        action.makeDamageValue = () => 10;
        action.executeDamage = () => {};
        action.executeSecondaryDamage = () => {};
        action.applyItemEffect = () => {};
        action.applyItemUserEffect = () => {};
        action.updateLastTarget = () => {};
        return { action, target };
    };

    // Critical hit
    let pair = makeAction({ hit: 1, eva: 0, cri: 1 });
    pair.action.apply(pair.target);
    // Evade
    pair = makeAction({ hit: 1, eva: 1, cri: 0 });
    pair.action.apply(pair.target);
    // Miss
    pair = makeAction({ hit: 0, eva: 0, cri: 0 });
    pair.action.apply(pair.target);

    assert.deepEqual(log, ['CRIT', 'EVADE', 'MISS']);
});

test('BattleManager and Scene_Menu/Save/Shop wire all lifecycle hook points', () => {
    const managers = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_managers.js'), 'utf8');
    for (const key of ['preBattle', 'preAction', 'postAction', 'preVictory', 'postVictory', 'preDefeat', 'postBattle']) {
        assert.ok(managers.includes(`"${key}"`), `reactor_managers.js wires ${key}`);
    }
    // postVictory must be reserved BEFORE postBattle, both after clearCommonEventReservation.
    const endBattle = managers.slice(managers.indexOf('BattleManager.endBattle = function'), managers.indexOf('BattleManager.updateBattleEnd = function'));
    assert.ok(endBattle.indexOf('clearCommonEventReservation()') < endBattle.indexOf('reserve("postVictory")'));
    assert.ok(endBattle.indexOf('reserve("postVictory")') < endBattle.indexOf('reserve("postBattle")'));

    const scenes = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_scenes.js'), 'utf8');
    for (const key of ['openMainMenu', 'openSaveMenu', 'onSave', 'openShop']) {
        assert.ok(scenes.includes(`"${key}"`), `reactor_scenes.js wires ${key}`);
    }
    assert.ok(scenes.includes('fromSubMenu'), 'Scene_Menu skips openMainMenu when returning from a sub-menu');

    // On-Map Battles, Custom UI, and MV-compat also wire hooks.
    const fight = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_fight.js'), 'utf8');
    for (const key of ['preBattle', 'preAction', 'postAction', 'preVictory', 'preDefeat', 'postVictory', 'postBattle']) {
        assert.ok(fight.includes(`"${key}"`), `reactor_fight.js wires ${key}`);
    }
    const ui = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_ui.js'), 'utf8');
    for (const key of ['openMainMenu', 'openSaveMenu', 'onSave', 'openShop']) {
        assert.ok(ui.includes(`"${key}"`), `reactor_ui.js wires ${key}`);
    }
    const mv = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_mv_compat.js'), 'utf8');
    assert.ok(mv.includes('ReactorCommonEventHooks.run("postAction"'), 'reactor_mv_compat.js wires postAction');
});

test('multi-frame hooks finish via updatePending, menus do not leak $gameMessage, preDeath can save a battler, and chained deaths fire per battler', () => {
    const { context, log } = createRuntime();
    context.$gameMessage = {
        _texts: [],
        isBusy() { return this._texts.length > 0; },
        add(text) { this._texts.push(text); },
        setFaceImage() {}, setFacePlay() {}, setBackground() {}, setPositionType() {}, setSpeakerName() {},
        clear() { this._texts.length = 0; }
    };
    context.Graphics = { frameCount: 0 };
    context.SceneManager = { _scene: { _messageWindow: null }, isSceneChanging: () => false };

    // 1. Menu scene with no _messageWindow: runs pre-message commands immediately, defers Show Text + post commands without leaking $gameMessage.
    context.$dataSystem.rrCommonEventHooks = { onSave: 1, preBattle: 2, preDeath: 3, postDeath: 4 };
    context.$dataCommonEvents[1] = {
        id: 1,
        list: [
            { code: 355, indent: 0, parameters: ['__log.push("beforeMsg");'] },
            { code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] },
            { code: 401, indent: 0, parameters: ['Saved!'] },
            { code: 355, indent: 0, parameters: ['__log.push("afterMsg");'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };
    context.$gameParty = { inBattle: () => false };
    assert.equal(context.ReactorCommonEventHooks.run('onSave'), true);
    assert.deepEqual(log, ['beforeMsg']);
    assert.equal(context.$gameMessage.isBusy(), false, '$gameMessage must not leak in a scene without Window_Message');
    assert.equal(context.ReactorCommonEventHooks.hasPending(false), true);
    // Returning to map ticks updatePending -> shows message, then once message clears, finishes afterMsg.
    context.SceneManager._scene = { _messageWindow: {} };
    context.ReactorCommonEventHooks.updatePending(false);
    assert.deepEqual(context.$gameMessage._texts, ['Saved!']);
    context.$gameMessage.clear();
    context.ReactorCommonEventHooks.updatePending(false);
    assert.deepEqual(log, ['beforeMsg', 'afterMsg']);
    assert.equal(context.ReactorCommonEventHooks.hasPending(false), false);

    // 2. Waiting battle hook finishes after Wait counts down.
    log.length = 0;
    context.$gameParty = { inBattle: () => true };
    context.$dataCommonEvents[2] = {
        id: 2,
        list: [
            { code: 355, indent: 0, parameters: ['__log.push("step1");'] },
            { code: 230, indent: 0, parameters: [2] },
            { code: 355, indent: 0, parameters: ['__log.push("step2");'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };
    context.ReactorCommonEventHooks.run('preBattle');
    assert.deepEqual(log, ['step1']);
    assert.equal(context.ReactorCommonEventHooks.hasPending(true), true);
    context.ReactorCommonEventHooks.updatePending(true);
    context.ReactorCommonEventHooks.updatePending(true);
    context.ReactorCommonEventHooks.updatePending(true);
    assert.deepEqual(log, ['step1', 'step2']);
    assert.equal(context.ReactorCommonEventHooks.hasPending(true), false);

    // 3. preDeath saving a battler (restoring HP > 0) aborts death and prevents adding deathStateId.
    log.length = 0;
    context.$dataCommonEvents[3] = {
        id: 3,
        list: [
            { code: 355, indent: 0, parameters: ['const b = $gameTemp._rrHookContext.battler; __log.push("pre:" + b.name); if (b.saveMe) b._hp = 1; if (b.chainTarget) b.chainTarget.die();'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };
    context.$dataCommonEvents[4] = {
        id: 4,
        list: [
            { code: 355, indent: 0, parameters: ['__log.push("post:" + $gameTemp._rrHookContext.battler.name);'] },
            { code: 0, indent: 0, parameters: [] }
        ]
    };
    const makeBattler = (name, extra = {}) => Object.assign(Object.create(context.Game_BattlerBase.prototype), {
        name,
        _hp: 10,
        _states: [5],
        _stateTurns: {},
        _buffs: [0, 0, 0, 0, 0, 0, 0, 0],
        _buffTurns: [0, 0, 0, 0, 0, 0, 0, 0],
        deathStateId: () => 1,
        isRestricted: () => false,
        sortStates() {},
        onRestrict() {}
    }, extra);

    const saved = makeBattler('Hero', { saveMe: true });
    saved.addNewState(1);
    assert.equal(saved._hp, 1);
    assert.deepEqual(saved._states, [5], 'saved battler keeps states and does not gain deathStateId');
    assert.deepEqual(log, ['pre:Hero'], 'postDeath skipped when preDeath saved the battler');

    // 4. Chained death: killing a second distinct battler inside preDeath still fires the second battler's hooks.
    log.length = 0;
    const victimB = makeBattler('B');
    const victimA = makeBattler('A', { chainTarget: victimB });
    victimA.die();
    assert.deepEqual(log, ['pre:A', 'pre:B', 'post:B', 'post:A']);
});
