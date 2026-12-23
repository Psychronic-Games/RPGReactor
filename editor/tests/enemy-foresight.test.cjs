/**
 * Enemies Think Ahead: runtime/reactor_enemy_foresight.js on the shipped battle
 * objects (fightWorld), and the strength on the Enemies page. Off by default, so
 * a project that never turns it on plays as before.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const { fightWorld } = require('./helpers/fight-world.cjs');
const Features = require('../src/ReactorFeatures.js');

const read = name => fs.readFileSync(path.join(repoRoot, 'runtime', name), 'utf8');
const featuresSource = read('reactor_features.js'), foresightSource = read('reactor_enemy_foresight.js');

const row = (skillId, rating = 5, extra = {}) => Object.assign({ skillId, rating, conditionType: 0, conditionParam1: 0, conditionParam2: 0 }, extra);

/** Two actors against one thinking enemy whose skills are `skills` ({ id: fields over Attack }) and patterns `actions`. */
function world({ on = true, strength = 100, skills = {}, actions = [row(1)], params = [400, 50, 30, 5, 5, 5, 10, 5] } = {}) {
    const w = fightWorld({ prepare: ctx => vm.runInContext(featuresSource, ctx) });
    w.$dataSystem.rrFeatures = on ? { enemyForesight: true } : {};
    for (const [id, fields] of Object.entries(skills)) {
        const base = JSON.parse(JSON.stringify(w.$dataSkills[1]));
        w.$dataSkills[id] = Object.assign(base, { id: Number(id), name: 'Skill ' + id, hitType: 0 }, fields, { damage: Object.assign(base.damage, fields.damage) });
    }
    Object.assign(w.$dataEnemies[1], { rrForesight: strength, actions, params });
    vm.runInContext(foresightSource, w, { filename: 'reactor_enemy_foresight.js' });
    w.R = w.ReactorForesight;
    w.$gameTroop._enemies = [new w.Game_Enemy(1, 0, 0)];
    w.$gameParty._inBattle = w.$gameTroop._inBattle = true;
    w.BattleManager._phase = 'turn';
    w.BattleManager._actionBattlers = [];
    w.R.reset();
    w.enemy = w.$gameTroop._enemies[0];
    w.party = w.$gameParty.battleMembers();
    return w;
}
const HIT = formula => ({ damage: { type: 1, formula } });
const chosen = w => { const answer = w.R.decide(w.enemy); return answer && answer.chosen; };
/** The enemy holding skill 1, at its turn. */
function atTurn(w) {
    const action = new w.Game_Action(w.enemy);
    action.setSkill(1);
    w.enemy._actions = [action];
    return action;
}

test('the feature is registered in both tables, off by default', () => {
    const record = Features.FEATURES.find(feature => feature.id === 'enemyForesight');
    assert.equal(record.flag, 'rrFeatures.enemyForesight');
    assert.equal(record.default, false);
    assert.match(featuresSource, /enemyForesight: \["rrFeatures\.enemyForesight", false\]/);
    assert.match(read('reactor_main.js'), /"js\/reactor_enemy_foresight\.js"/);
    assert.match(read('reactor_scenes.js'), /installTurnedTileShim\(\);[^}]*ReactorForesight\.install\(\)/, 'installed at boot, after the plugins');
});

test('off, or at strength 0, an enemy keeps the action it has', () => {
    for (const setup of [{ on: false }, { strength: 0 }, { strength: undefined }]) {
        const w = world(Object.assign({ skills: { 3: HIT('9999') }, actions: [row(1), row(3)] }, setup));
        if (!('strength' in setup) || setup.strength === 0) w.$dataEnemies[1].rrForesight = setup.strength === 0 ? 0 : 100;
        else delete w.$dataEnemies[1].rrForesight;
        const action = atTurn(w);
        assert.equal(w.R.holds(w.enemy), false);
        assert.equal(action.item().id, 1);
        assert.equal(w.R.last, null, 'nothing was thought about');
    }
});

test('strength is 0 to 100, and none for an actor', () => {
    const w = world();
    for (const [stored, value] of [[50, 50], [250, 100], [-5, 0], ['30', 30], [undefined, 0], ['x', 0]]) {
        w.$dataEnemies[1].rrForesight = stored;
        assert.equal(w.R.strength(w.enemy), value);
    }
    assert.equal(w.R.strength(w.party[0]), 0);
    w.$dataEnemies[1].rrForesight = 100;
    w.enemy.aiStyle = () => 'gambit';
    assert.equal(w.R.strength(w.enemy), 0, 'a list played in order is a script');
    w.enemy.aiStyle = () => 'classic';
    assert.equal(w.R.strength(w.enemy), 100);
});

test('asking what a move would do changes nothing', () => {
    const w = world({ skills: { 3: HIT('a.gainTp(5); b.addState(1); v[1] = 7; b._buffs[2] = 2; a.mark = 1; 100') } });
    const action = new w.Game_Action(w.enemy);
    action.setSkill(3);
    const target = w.party[0], before = JSON.stringify([w.enemy, target, w.$gameVariables._data]);
    const buffs = target._buffs;
    const answer = w.R.measure(action, target);
    assert.equal(answer.hp, 100);
    assert.equal(answer.hit, 1);
    assert.equal(JSON.stringify([w.enemy, target, w.$gameVariables._data]), before);
    assert.equal(target._buffs, buffs, 'the same list, holding what it held');
    assert.ok(!('applyVariance' in Object.assign({}, action)));
});

test('its moves are the patterns that hold now, once for every target', () => {
    const w = world({
        skills: { 3: { scope: 2 }, 4: { mpCost: 999 }, 5: {}, 6: { scope: 11 } },
        actions: [row(1), row(3), row(4), row(5, 5, { conditionType: 2, conditionParam1: 0, conditionParam2: 0.2 }), row(6)]
    });
    const options = () => Array.from(w.R.decide(w.enemy).options, option => option.move.object.id + '@' + option.target).sort();
    assert.deepEqual(options(), ['1@0', '1@1', '3@-1', '6@-1'], 'too dear and not low enough are left out');
    w.enemy.setHp(40);
    assert.ok(options().includes('5@0'));
});

test('a row rated 9 is no choice: it is used without playing anything out', () => {
    const w = world({ skills: { 3: { scope: 2 }, 4: HIT('9999') }, actions: [row(3, 9), row(4)] });
    const answer = w.R.decide(w.enemy);
    assert.equal(answer.chosen.move.object.id, 3);
    assert.equal(answer.chosen.fights, 0);
    w.$dataEnemies[1].actions = [];
    assert.equal(w.R.decide(w.enemy), null, 'nothing holds, so the ordinary action stands');
});

test('a charge and its big attack: the attack follows in the same round, at any strength', () => {
    const charged = { conditionType: 4, conditionParam1: 2 };
    for (const strength of [100, 1]) {
        const w = world({ strength, skills: { 3: { scope: 2 }, 4: HIT('9999') }, actions: [row(1), row(3, 9, charged), row(4)] });
        w.$dataStates[2] = Object.assign({}, w.$dataStates[1], { id: 2, name: 'Charged', restriction: 0 });
        const play = () => { const action = atTurn(w); while (w.R.holds(w.enemy)); return action.item().id; };
        assert.notEqual(play(), 3, 'not charged yet');
        w.enemy.addState(2);
        for (let i = 0; i < 20; i++) assert.equal(play(), 3, 'chosen as Attack when the round began, the big attack now');
    }
    const w = world({ strength: 0, skills: { 3: { scope: 2 } }, actions: [row(1), row(3, 9)] });
    atTurn(w);
    assert.equal(w.R.holds(w.enemy), false);
    assert.equal(w.enemy.currentAction().item().id, 1, 'at 0 it is left to the game');
});

test('a turn condition is read for the turn being played', () => {
    const w = world({ skills: { 3: {}, 4: {} }, actions: [row(3, 5, { conditionType: 1, conditionParam1: 2, conditionParam2: 0 }), row(4, 5, { conditionType: 1, conditionParam1: 3, conditionParam2: 0 })] });
    w.$gameTroop._turnCount = 2;
    assert.ok(w.R.decide(w.enemy).options.every(option => option.move.object.id === 3), 'turn 2, not turn 3');
    assert.equal(Object.hasOwn(w.enemy, 'turnCount'), false);
});

test('it takes the kill, and heals when that saves it', () => {
    let w = world({ skills: { 3: HIT('90') }, actions: [row(1), row(3)], params: [2000, 50, 12, 5, 5, 5, 10, 5] });
    w.party[1].setHp(80);
    const kill = chosen(w);
    assert.equal(kill.move.object.id, 3);
    assert.equal(kill.target, 1, 'the one it can finish');
    w = world({ skills: { 3: { scope: 11, damage: { type: 3, formula: '900' } } }, actions: [row(1), row(3, 4)], params: [1500, 50, 12, 5, 5, 5, 10, 5] });
    w.enemy.setHp(300);
    assert.equal(chosen(w).move.object.id, 3);
});

test('between moves that look alike, the rating decides', () => {
    const skills = { 3: { damage: { type: 0, formula: '0' }, scope: 11 }, 4: { damage: { type: 0, formula: '0' }, scope: 11 }, 5: { damage: { type: 0, formula: '0' }, scope: 11 } };
    const w = world({ skills, actions: [row(3, 2), row(4, 8), row(5, 2)], params: [90000, 50, 1, 900, 5, 900, 10, 5] });
    for (let i = 0; i < 10; i++) assert.equal(chosen(w).move.object.id, 4);
});

/** The enemy uses a skill whose real effect is `effect(target)`. */
function use(w, skillId, target, effect) {
    const action = new w.Game_Action(w.enemy);
    action.setSkill(skillId);
    w.R.watch(w.enemy, action);
    target.result().used = true;
    effect(target);
    w.R.struck(action, target);
    w.R.learn(w.enemy);
}
const expectation = (w, skillId, target) => {
    const board = w.R.decide(w.enemy).board;
    return board.moves[board.all.indexOf(w.enemy)].find(move => move.object.id === skillId).hp[board.all.indexOf(target)];
};

test('it learns from what its moves really did, until the battle ends', () => {
    const w = world({ skills: { 3: HIT('100'), 4: { damage: { type: 0, formula: '0' } } }, actions: [row(3), row(4)] });
    const target = w.party[0];
    assert.equal(expectation(w, 3, target), 100);
    use(w, 3, target, battler => battler.setHp(battler.hp - 10)); // a shield took the rest
    assert.equal(Math.round(expectation(w, 3, target)), 10);
    assert.equal(expectation(w, 3, w.party[1]), 100, 'nothing seen there yet');
    use(w, 4, target, battler => battler.setHp(0)); // a state that kills by script
    target.setHp(target.mhp);
    assert.ok(expectation(w, 4, w.party[1]) > 100, 'a move without damage that killed is worth something');
    w.R.reset();
    assert.equal(expectation(w, 3, target), 100);
    assert.equal(expectation(w, 4, target), 0);
});

test('a miss teaches nothing', () => {
    const w = world({ skills: { 3: HIT('100') }, actions: [row(3)] });
    assert.equal(w.R.decide(w.enemy).options.length, 2);
    use(w, 3, w.party[0], target => { target.result().missed = true; });
    assert.equal(expectation(w, 3, w.party[0]), 100);
});

test('its turn waits a few frames, then plays the decision, once', () => {
    const w = world({ skills: { 3: HIT('9999') }, actions: [row(1), row(3)] });
    w.R.TURN_MS = 0;
    const action = atTurn(w);
    let frames = 0;
    while (w.R.holds(w.enemy)) assert.ok(++frames < 5000);
    assert.ok(frames > 3, 'one piece of work a frame');
    assert.equal(action.item().id, 3);
    assert.ok(w.party.includes(action.makeTargets()[0]));
    assert.equal(w.R.last.decided, true);
    w.R.last = null;
    assert.equal(w.R.holds(w.enemy), false);
    assert.equal(w.R.last, null, 'the same action is not thought about twice');
});

test('a forced action, a confused enemy and an online guest are left alone', () => {
    const w = world({ skills: { 3: HIT('9999') }, actions: [row(1), row(3)] });
    atTurn(w)._forcing = true;
    assert.equal(w.R.holds(w.enemy), false);
    atTurn(w);
    w.enemy.isConfused = () => true;
    assert.equal(w.R.holds(w.enemy), false);
    delete w.enemy.isConfused;
    w.ReactorOnlineClassic = { mirror: true };
    assert.equal(w.R.holds(w.enemy), false);
    assert.equal(w.R.last, null);
});

test('when thinking fails or takes too long, the enemy keeps its ordinary action', () => {
    const w = world({ skills: { 3: HIT('9999') }, actions: [row(1), row(3)] });
    const quiet = w.console;
    w.console = { error() {} };
    w.R.options = () => { throw new Error('a plugin'); };
    let action = atTurn(w);
    while (w.R.holds(w.enemy));
    assert.equal(action.item().id, 1);
    assert.equal(w.R.last.decided, false);
    w.console = quiet;
    w.R.reset();
    w.R.MAX_WORK_MS = w.R.TURN_MS = 0;
    action = atTurn(w);
    assert.equal(w.R.holds(w.enemy), false);
    assert.equal(action.item().id, 1);
});

test('half strength thinks about half the time', () => {
    const w = world({ strength: 50, skills: { 3: { scope: 11 } }, actions: [row(1), row(3)] });
    w.R.FIGHTS = 8;
    let thought = 0;
    for (let i = 0; i < 300; i++) { atTurn(w); w.R.last = null; while (w.R.holds(w.enemy)); if (w.R.last) thought++; }
    assert.ok(thought > 100 && thought < 200, `thought ${thought} of 300`);
});

test('installed, it holds the turn back and otherwise calls what was there', () => {
    const w = world({ skills: { 3: HIT('9999') }, actions: [row(1), row(3)] });
    const calls = [];
    for (const name of ['processTurn', 'update', 'startAction', 'endAction', 'startBattle']) w.BattleManager[name] = function(...args) { calls.push([name, ...args]); return name; };
    w.R.install();
    w.R.install();
    w.R.TURN_MS = 0;
    w.BattleManager._subject = w.enemy;
    atTurn(w);
    w.BattleManager.processTurn();
    assert.equal(calls.length, 0, 'waiting');
    while (!calls.length) w.BattleManager.processTurn();
    assert.deepEqual(calls.splice(0), [['processTurn']]);
    w.BattleManager._subject = w.party[0];
    w.BattleManager.processTurn();
    w.BattleManager.update(true);
    assert.equal(w.BattleManager.startAction(), 'startAction');
    assert.equal(w.BattleManager.endAction(), 'endAction');
    w.BattleManager.startBattle();
    assert.deepEqual(calls.map(call => call[0]), ['processTurn', 'update', 'startAction', 'endAction', 'startBattle']);
    assert.equal(calls[1][1], true);
});

test('Enemies page: the strength shows only with the feature on, and is stored from 1 to 100', () => {
    const ctx = { console, window: { ReactorFeatures: Features, I18n: null }, document: {} };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(repoRoot, 'editor/src/database/DatabaseEnemyEditor.js'), 'utf8') + '\nthis.Editor = DatabaseEnemyEditor;', ctx);
    const editor = Object.create(ctx.Editor.prototype), enemy = { id: 1, rrForesight: 40 };
    let system = {};
    editor.databaseManager = { getSystem: () => system, getEnemy: () => enemy, updateEnemy() {} };
    editor.escapeHTML = String;
    assert.equal(editor.foresightHTML(enemy), '');
    system = { rrFeatures: { enemyForesight: true } };
    assert.match(editor.foresightHTML(enemy), /data-field="rrForesight"/);
    assert.match(editor.foresightHTML(enemy), /value="40"/);
    for (const [typed, stored] of [['75', 75], ['300', 100], ['0', undefined], ['-4', undefined], ['', undefined]]) {
        editor.updateEnemyField(1, 'rrForesight', typed);
        assert.equal(enemy.rrForesight, stored);
    }
    assert.equal('rrForesight' in enemy, false, 'off leaves nothing in the data');
});
