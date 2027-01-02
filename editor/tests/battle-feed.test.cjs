/**
 * runtime/reactor_battle_feed.js: the battle events told from outside the plugins (why a battler changed, what a
 * skill cost, whose turn it is, the end of an action), on the shipped battle objects, with and without methods
 * replaced the way battle plugins replace them. The feed only watches: numbers and answers stay as they were.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const { fightWorld } = require('./helpers/fight-world.cjs');
const read = name => fs.readFileSync(path.join(repoRoot, 'runtime', name), 'utf8');

/** A classic battle of two actors against one Slime. `plugins` runs before the feed is installed, as a game's plugins do. */
function world(plugins = '') {
    const w = fightWorld();
    vm.runInContext(read('reactor_battle_feed.js'), w, { filename: 'reactor_battle_feed.js' });
    vm.runInContext(plugins, w, { filename: 'plugins' });
    w.$dataSkills[2].damage.type = 0;
    w.$gameTroop._enemies = [new w.Game_Enemy(1, 0, 0)];
    w.$gameParty._inBattle = w.$gameTroop._inBattle = true;
    w.BattleManager.initMembers();
    w.BattleManager._logWindow = new Proxy({}, { get: () => () => {} });
    w.BattleManager._statusWindow = new Proxy({}, { get: () => () => {} });
    w.ReactorBattleFeed.install();
    w.enemy = w.$gameTroop._enemies[0];
    w.hero = w.$gameParty.battleMembers()[0];
    w.log = [];
    for (const name of ['hpChanged', 'mpChanged', 'tpChanged', 'battlerDied', 'battlerRevived', 'stateAdded', 'stateRemoved',
        'costPaid', 'battlerTurnStart', 'battlerTurnEnd', 'actionStart', 'actionEnd', 'actionApplied', 'battleEnd']) {
        w.ReactorEvents.on(name, payload => w.log.push([name, payload]));
    }
    w.all = name => w.log.filter(entry => entry[0] === name).map(entry => entry[1]);
    w.names = () => w.log.map(entry => entry[0]);
    return w;
}
const attack = (w, by = w.hero, skillId = 1) => { const action = new w.Game_Action(by); action.setSkill(skillId); return action; };

test('a hit says who did it, with what, and a death knows its killer', () => {
    const w = world(), action = attack(w);
    w.enemy.setHp(10);
    action.apply(w.enemy);
    const hit = w.all('hpChanged').find(each => each.battler === w.enemy), died = w.all('battlerDied')[0];
    for (const source of [hit.source, died.source, w.all('stateAdded')[0].source]) {
        assert.equal(source.kind, 'action');
        assert.equal(source.subject, w.hero);
        assert.equal(source.action, action);
        assert.equal(source.item, w.$dataSkills[1]);
        assert.equal(source.parent, null);
    }
    assert.equal(w.ReactorEvents.cause, null, 'nothing is left behind');
});

test('what a plugin does around an action belongs to it, and a cause is put back after an error', () => {
    const w = world(`
        const apply = Game_Action.prototype.apply;
        Game_Action.prototype.apply = function(target) {
            apply.call(this, target);
            this.subject().gainHp(3);
            if (target.broken) throw new Error("a plugin has a bug");
        };`);
    attack(w).apply(w.enemy);
    assert.equal(w.all('hpChanged').find(each => each.battler === w.hero).source.kind, 'action');
    w.enemy.broken = true;
    assert.throws(() => attack(w).apply(w.enemy), /a plugin has a bug/);
    assert.equal(w.ReactorEvents.cause, null);
});

test('regeneration, the end of a turn, damage floors and event commands have their own kinds; a bare change has none', () => {
    const w = world(), kinds = () => w.all('hpChanged').map(each => each.source && each.source.kind);
    w.hero.setHp(100);
    Object.defineProperty(w.hero, 'hrg', { value: 0.1 });
    w.hero.onTurnEnd();
    const regeneration = w.all('hpChanged')[0].source;
    assert.equal(regeneration.kind, 'regeneration');
    assert.equal(regeneration.subject, null);
    assert.equal(regeneration.parent.kind, 'turnEnd');
    w.log.length = 0;
    w.hero.performMapDamage = () => {};
    w.hero.executeFloorDamage();
    new w.Game_Interpreter().command311([0, 1, 0, 0, 5, false]);
    w.hero.gainHp(-1);
    assert.deepEqual(kinds(), ['floor', 'event', null]);
});

test('costPaid tells what a skill took, whoever pays it, once', () => {
    const plain = world();
    Object.assign(plain.$dataSkills[1], { mpCost: 7, tpCost: 5 });
    plain.hero.setTp(20);
    plain.hero.useItem(plain.$dataSkills[1]);
    const paid = plain.all('costPaid');
    assert.equal(paid.length, 1);
    assert.equal(paid[0].battler, plain.hero);
    assert.equal(paid[0].item, plain.$dataSkills[1]);
    assert.deepEqual([paid[0].hp, paid[0].mp, paid[0].tp], [0, 7, 5]);
    plain.hero.useItem(plain.$dataSkills[2]);
    assert.equal(plain.all('costPaid').length, 1, 'a skill that costs nothing says nothing');

    // VisuStella's way: the method replaced outright, and an HP cost paid through gainHp. An actor's own version on top.
    const modded = world(`
        Game_BattlerBase.prototype.paySkillCost = function(skill) { this.gainHp(-12); this._mp -= 3; };
        Game_Actor.prototype.paySkillCost = function(skill) { Game_Battler.prototype.paySkillCost.call(this, skill); this._tp += 2; };`);
    modded.hero.setTp(10);
    modded.hero.useItem(modded.$dataSkills[1]);
    const cost = modded.all('costPaid');
    assert.equal(cost.length, 1);
    assert.deepEqual([cost[0].hp, cost[0].mp, cost[0].tp], [12, 3, -2]);
    const hp = modded.all('hpChanged')[0];
    assert.equal(hp.source.kind, 'cost');
    assert.equal(hp.source.subject, modded.hero);
    assert.equal(hp.source.parent, null);
});

test('a copy made to try a cost out pays nothing that is told; gold is part of the cost', () => {
    const w = world('const pay = Game_BattlerBase.prototype.paySkillCost; Game_BattlerBase.prototype.paySkillCost = function(skill) { pay.call(this, skill); if (!this.trial) $gameParty.loseGold(30); };');
    w.$dataSkills[1].mpCost = 7;
    w.$gameParty.gainGold(100);
    const trial = Object.assign(Object.create(Object.getPrototypeOf(w.hero)), w.hero, { trial: true });
    trial.paySkillCost(w.$dataSkills[1]);
    assert.equal(w.all('costPaid').length, 0);
    w.hero.paySkillCost(w.$dataSkills[1]);
    w.enemy._mp = 10;
    w.enemy.paySkillCost(w.$dataSkills[1]);
    assert.deepEqual(w.all('costPaid').map(paid => [paid.battler.name(), paid.mp, paid.gold]), [['Ren', 7, 30], ['Slime', 7, 30]]);
});

// VisuMZ_1_BattleCore's way: nobody dies while an action runs; the deaths come when it lets go.
const HELD = `
    const addable = Game_Battler.prototype.isStateAddable;
    Game_Battler.prototype.isStateAddable = function(stateId) { return !(this.held && stateId === 1) && addable.call(this, stateId); };`;

test('a death held back until the action is over still knows its killer, the one who took the last HP', () => {
    const w = world(HELD), other = w.$gameParty.battleMembers()[1];
    w.enemy.held = true;
    attack(w).apply(w.enemy);
    attack(w, other).apply(w.enemy);
    assert.equal(w.enemy.hp, 0);
    assert.equal(w.all('battlerDied').length, 0);
    w.enemy.held = false;
    w.enemy.refresh();
    for (const event of [w.all('battlerDied')[0], w.all('stateAdded').find(each => each.stateId === 1)]) {
        assert.equal(event.source.kind, 'action');
        assert.equal(event.source.subject, w.hero);
    }
    // Up again, and killed by something nobody knows: the old blow is not blamed.
    w.log.length = 0;
    w.enemy.removeState(1);
    w.enemy.addState(1);
    assert.equal(w.all('battlerDied')[0].source, null);
});

test('a plugin that refreshes a battler as its states are wiped does not make it die twice', () => {
    const w = world(`Game_BattlerBase.prototype.clearStates = function() {
        for (const id of (this._states || []).slice()) { this._states = this._states.filter(each => each !== id); if (id !== 1) this.refresh(); }
        this._states = []; this._stateTurns = {};
    };`), hooks = [];
    w.noteHook = name => hooks.push(name);
    vm.runInContext('ReactorCommonEventHooks.run = name => noteHook(name);', w);
    w.$dataStates[3] = { ...w.$dataStates[1], id: 3, name: 'Poison', restriction: 0, traits: [] };
    w.enemy._states = [3];
    w.enemy.setHp(10);
    attack(w).apply(w.enemy);
    assert.equal(w.all('battlerDied').length, 1);
    assert.equal(w.all('battlerDied')[0].source.subject, w.hero);
    assert.deepEqual(w.all('stateAdded').map(each => [each.stateId, each.source && each.source.kind]), [[1, 'action']]);
    assert.deepEqual(hooks.filter(name => /Death/.test(name)), ['preDeath', 'postDeath']);
    assert.deepEqual([...w.enemy._states], [1]);
});

test('healed before the death is let go: a later blow is the one', () => {
    const w = world(HELD);
    w.enemy.held = true;
    attack(w).apply(w.enemy);
    w.enemy.gainHp(20);
    w.enemy.held = false;
    w.enemy.gainHp(-20);
    assert.equal(w.all('battlerDied')[0].source, null);
});

test('custom resource pools are part of the cost', () => {
    const w = world();
    w.$dataSystem.rrPools = [{ id: 'rage', name: 'Rage', max: 50, start: 'full' }, { id: 'luck', name: 'Luck', max: 9, start: 'full' }];
    w.$dataSkills[1].rrCosts = [{ pool: 'rage', amount: 20 }];
    w.hero.useItem(w.$dataSkills[1]);
    const spent = w.hero.poolMax('rage') - w.hero.pool('rage');
    assert.ok(spent > 0, 'the pool was paid from');
    assert.deepEqual({ ...w.all('costPaid')[0].pools }, { rage: spent });
});

/** Runs the battle's turn phase until nobody is left to act. */
function play(w, battlers) {
    const B = w.BattleManager;
    B._actionBattlers = battlers.slice();
    B._phase = 'turn';
    for (let i = 0; i < 60; i++) {
        if (B._phase === 'action') B.updateAction();
        else {
            if (!B._subject) B._subject = B.getNextSubject();
            if (!B._subject) return;
            B.processTurn();
        }
    }
    assert.fail('the turn never ended');
}
const turnNames = ['battlerTurnStart', 'battlerTurnEnd', 'actionStart', 'actionEnd'];
const turns = w => w.log.filter(entry => turnNames.includes(entry[0]))
    .map(([name, payload]) => name + ':' + (payload.battler || payload.subject).name());

// VisuMZ_0_CoreEngine's endAction, which never calls the engine's.
const REPLACED = `
    BattleManager.endAction = function() {
        if (this._subject) this._logWindow.endAction(this._subject);
        this._phase = "turn";
        if (this._subject && this._subject.numActions() === 0) { this.endBattlerActions(this._subject); this._subject = null; }
    };`;

for (const [what, plugins] of [['the engine alone', ''], ['a plugin that replaces endAction', REPLACED]]) {
    test('each battler has one turn around its actions, and actionEnd comes once for each: ' + what, () => {
        const w = world(plugins);
        w.enemy.setHp(60);
        w.$dataSkills[1].damage.formula = '1';
        w.hero._actions = [attack(w), attack(w)];
        w.enemy._actions = [attack(w, w.enemy)];
        w.enemy._actions[0].setTarget(0);
        play(w, [w.hero, w.enemy]);
        const expected = ['battlerTurnStart:Ren', 'actionStart:Ren', 'actionEnd:Ren', 'actionStart:Ren', 'actionEnd:Ren', 'battlerTurnEnd:Ren',
            'battlerTurnStart:Slime', 'actionStart:Slime', 'actionEnd:Slime', 'battlerTurnEnd:Slime'];
        const seen = turns(w);
        // A replaced endAction ends the turn inside itself; actionEnd still comes first.
        assert.deepEqual(seen, expected);
        assert.equal(w.ReactorBattleFeed.turnOf, null);
    });
}

test('a battler with nothing to do has a turn too, and a battle that ends in one closes it first', () => {
    const w = world();
    w.hero._actions = [];
    play(w, [w.hero]);
    assert.deepEqual(turns(w).filter(name => name.startsWith('battlerTurn')), ['battlerTurnStart:Ren', 'battlerTurnEnd:Ren']);
    w.log.length = 0;
    w.ReactorBattleFeed.startTurnOf(w.hero);
    w.BattleManager.endBattle(0);
    assert.deepEqual(w.names().filter(name => /battle/.test(name)), ['battlerTurnStart', 'battlerTurnEnd', 'battleEnd']);
});

test("MV's own flow, which goes straight to the next battler, closes each turn", () => {
    const w = world(`
        BattleManager.processTurn = function() {
            const subject = this._subject, action = subject.currentAction();
            if (action) { action.prepare(); if (action.isValid()) this.startAction(); subject.removeCurrentAction(); }
            else { subject.onAllActionsEnd(); this._subject = this.getNextSubject(); }
        };
        BattleManager.endAction = function() {
            ReactorEvents.emit("actionEnd", { subject: this._subject });
            ReactorBattleFeed.actionEndSent = true;
            this._phase = "turn";
        };`);
    w.$dataSkills[1].damage.formula = '1';
    w.hero._actions = [attack(w)];
    w.enemy._actions = [attack(w, w.enemy)];
    w.enemy._actions[0].setTarget(0);
    play(w, [w.hero, w.enemy]);
    assert.deepEqual(turns(w), ['battlerTurnStart:Ren', 'actionStart:Ren', 'actionEnd:Ren', 'battlerTurnEnd:Ren',
        'battlerTurnStart:Slime', 'actionStart:Slime', 'actionEnd:Slime', 'battlerTurnEnd:Slime']);
});

test('the feed changes nothing: the same hit with and without it', () => {
    const run = installed => {
        const w = fightWorld();
        vm.runInContext(read('reactor_battle_feed.js'), w);
        if (installed) w.ReactorBattleFeed.install();
        const enemy = new w.Game_Enemy(1, 0, 0), hero = w.$gameParty.battleMembers()[0];
        const action = new w.Game_Action(hero);
        action.setSkill(1);
        w.$dataSkills[1].mpCost = 4;
        hero.useItem(w.$dataSkills[1]);
        const answer = action.apply(enemy);
        return [answer, hero.hp, hero.mp, enemy.hp, enemy.result().hpDamage];
    };
    assert.deepEqual(run(true), run(false));
});

test('it is installed at boot, after the plugins, and is in every build', () => {
    assert.match(read('reactor_scenes.js'), /ReactorForesight\.install\(\);[\s\S]{0,200}ReactorBattleFeed\.install\(\)/);
    assert.match(read('reactor_main.js'), /"js\/reactor_battle_feed\.js"/);
    for (const file of ['build.js', 'build-worker.js', 'dist-editor-worker.js']) {
        assert.match(fs.readFileSync(path.join(repoRoot, 'editor', 'build-scripts', file), 'utf8'), /'reactor_battle_feed\.js', 'reactor_damage_breakdown\.js'/, file);
    }
});
