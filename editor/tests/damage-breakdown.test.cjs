/**
 * Damage Breakdown: runtime/reactor_damage_breakdown.js on the shipped battle objects. Off by default and only in a
 * playtest; it watches the calculation the game makes, so the damage and the dice are the same with it.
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

/** One plugin's source, noted as PluginManager notes it. */
function world({ on = true, playtest = true, plugins = {}, enemy = {} } = {}) {
    const w = fightWorld({ prepare: ctx => vm.runInContext(read('reactor_features.js'), ctx) });
    w.Utils.isOptionValid = name => playtest && name === 'test';
    w.SceneManager.updateMain = () => {};
    w.document = { addEventListener() {} };
    w.$dataSystem.rrFeatures = on ? { damageBreakdown: true } : {};
    vm.runInContext(read('reactor_battle_feed.js'), w);
    vm.runInContext(read('reactor_damage_breakdown.js'), w, { filename: 'reactor_damage_breakdown.js' });
    w.B = w.ReactorDamageBreakdown;
    w.B.draw = () => {};
    w.B.note();
    for (const [name, source] of Object.entries(plugins)) {
        vm.runInContext('{' + source + '}', w, { filename: name });
        w.B.note(name);
    }
    w.ReactorBattleFeed.install();
    w.B.install();
    Object.assign(w.$dataEnemies[1], enemy);
    w.enemy = new w.Game_Enemy(1, 0, 0);
    w.$gameTroop._enemies = [w.enemy];
    w.$gameParty._inBattle = w.$gameTroop._inBattle = true;
    w.hero = w.$gameParty.battleMembers()[0];
    w.hit = (damage = {}, skill = {}) => {
        Object.assign(w.$dataSkills[1], skill);
        Object.assign(w.$dataSkills[1].damage, damage);
        const action = new w.Game_Action(w.hero);
        action.setSkill(1);
        action.apply(w.enemy);
        return w.B.records[w.B.records.length - 1];
    };
    return w;
}
const shown = record => Array.from(record.parts, part => Array.from(part.steps, step => step.label + ' ' + Math.round(step.after * 100) / 100));
const rate = (code, dataId, value) => ({ code, dataId, value });

test('the feature is registered in both tables, off by default', () => {
    const record = Features.FEATURES.find(feature => feature.id === 'damageBreakdown');
    assert.equal(record.flag, 'rrFeatures.damageBreakdown');
    assert.equal(record.default, false);
    assert.match(read('reactor_features.js'), /damageBreakdown: \["rrFeatures\.damageBreakdown", false\]/);
    assert.match(read('reactor_managers.js'), /ReactorDamageBreakdown\.note\(Utils\.extractFileName\(filename\)\)/);
});

test('off, or outside a playtest, no method is touched', () => {
    for (const options of [{ on: false }, { playtest: false }]) {
        const w = fightWorld({ prepare: ctx => vm.runInContext(read('reactor_features.js'), ctx) });
        w.Utils.isOptionValid = name => options.playtest !== false && name === 'test';
        w.$dataSystem.rrFeatures = { damageBreakdown: options.on !== false };
        vm.runInContext(read('reactor_damage_breakdown.js'), w);
        const methods = () => Object.values(w.Game_Action.prototype).concat(Object.values(w.Game_Battler.prototype));
        const before = methods();
        w.ReactorDamageBreakdown.install();
        assert.deepEqual(methods().map((method, index) => method === before[index]).filter(same => !same), []);
        assert.equal(w.ReactorEvents.listenerCount('hpChanged'), 0);
    }
});

test('the steps of a hit, without those that changed nothing, and what HP it took', () => {
    const w = world({ enemy: { params: [600, 0, 30, 5, 5, 5, 10, 5], traits: [rate(22, 0, 1), rate(11, 1, 1.5), rate(23, 6, 0.5)] } });
    const record = w.hit({ formula: '100', elementId: 1 });
    assert.deepEqual(shown(record), [['Formula 100', 'Element 150', 'Physical damage rate 75']]);
    assert.equal(record.parts[0].steps[0].note, '100');
    assert.deepEqual({ ...record.parts[0].change }, { before: 600, after: 525 });
    assert.equal(w.B.title(record), 'Ren → Slime · Attack');
    assert.equal(w.B.outcome(record), 'Hit, HP 600 → 525');
});

test('critical, variance, guard and rounding are steps of their own', () => {
    const w = world({ enemy: { params: [9000, 0, 30, 5, 5, 5, 10, 5] } });
    w.Game_Action.prototype.itemCri = () => 1;
    w.enemy.isGuard = () => true;
    const record = w.hit({ formula: '101', critical: true, variance: 20 });
    const labels = Array.from(record.parts[0].steps, step => step.label);
    assert.deepEqual(labels.filter(label => !['Variance', 'Rounded'].includes(label)), ['Formula', 'Critical', 'Guard']);
    assert.equal(record.outcome, 'Critical');
    const steps = record.parts[0].steps;
    assert.equal(steps[steps.length - 1].after, 9000 - w.enemy.hp, 'the last step is what the enemy lost');
    for (let i = 1; i < steps.length; i++) assert.equal(steps[i].before, steps[i - 1].after, 'no gap between two steps');
});

test('healing and overkill say how much there was to take or give', () => {
    const w = world();
    let record = w.hit({ formula: '500' });
    assert.ok(w.B.rows(record).some(row => row[0] === 'Only this much was left' && row[1] === '60'));
    w.enemy = new w.Game_Enemy(1, 0, 0);
    w.enemy.setHp(50);
    record = w.hit({ type: 3, formula: '40' });
    assert.ok(w.B.rows(record).some(row => row[0] === 'Only this much was missing' && row[1] === '-10'));
});

test('drain and a second effect: both resources, and what the user got', () => {
    const w = world({ enemy: { params: [60, 30, 30, 5, 5, 5, 10, 5] } });
    w.hero.setHp(100);
    const record = w.hit({ type: 5, formula: '500', secondary: { effect: 'damage', basis: 'rate', rate: 1 } });
    assert.deepEqual(shown(record)[0], ['Formula 500', 'No more than is left 60']);
    assert.deepEqual(Array.from(record.parts, part => part.resource), ['HP', 'MP']);
    assert.equal(record.parts[1].steps[0].label, 'Share of the first effect');
    assert.deepEqual(Array.from(record.others, other => ({ ...other })), [{ battler: 'Ren', resource: 'HP', before: 100, after: 160 }]);
});

test('what plugins change is shown with the plugins that touched that method', () => {
    const w = world({
        enemy: { params: [9000, 0, 30, 5, 5, 5, 10, 5], traits: [rate(22, 0, 1), rate(11, 1, 2)] },
        plugins: {
            // Battle Core's way: the calculation replaced, in the engine's order, with a rule of its own.
            Core: `Game_Action.prototype.makeDamageValue = function(target, critical) {
                let value = this.evalDamageFormula(target) * this.calcElementRate(target) * target.pdr * 1.3;
                value = this.applyVariance(value, 0);
                return Math.round(this.applyGuard(value, target));
            };`,
            Echo: `const make = Game_Action.prototype.makeDamageValue;
                Game_Action.prototype.makeDamageValue = function(target, critical) { return make.call(this, target, critical) + 10; };`,
            Barrier: `const execute = Game_Action.prototype.executeHpDamage;
                Game_Action.prototype.executeHpDamage = function(target, value) { execute.call(this, target, value - 25); };`,
            Unrelated: 'Game_Action.prototype.somethingElse = function() {};'
        }
    });
    const record = w.hit({ formula: '100', elementId: 1 }), steps = record.parts[0].steps;
    assert.deepEqual(shown(record)[0], ['Formula 100', 'Element 200', 'Changed in the calculation 260', 'Changed in the calculation 270', 'Changed as it was taken 245']);
    assert.deepEqual([...steps[2].by], ['Core', 'Echo']);
    assert.deepEqual([...steps[4].by], ['Barrier']);
    assert.equal(w.enemy.hp, 9000 - 245);
});

test('a multiplier put where guarding is worked out is not called Guard; rounding there is only rounding', () => {
    const boost = factor => ({
        enemy: { params: [90000, 0, 30, 5, 5, 5, 10, 5] },
        plugins: { Boost: `const guard = Game_Action.prototype.applyGuard;
            Game_Action.prototype.applyGuard = function(damage, target) { return Math.round(guard.call(this, damage, target) * ${factor}); };` }
    });
    let w = world(boost(2.5));
    assert.deepEqual(shown(w.hit({ formula: '100' })), [['Formula 100', 'Changed after the variance 250']]);
    assert.deepEqual([...w.B.records[0].parts[0].steps[1].by], ['Boost']);
    w.enemy.isGuard = () => true;
    assert.deepEqual(shown(w.hit({ formula: '100' })), [['Formula 100', 'Guard, and plugins after it 125']]);
    w = world({ enemy: { params: [90000, 0, 30, 5, 5, 5, 10, 5] }, plugins: { Core: `Game_Action.prototype.applyGuard = function(damage, target) { return Math.round(damage) / (target.isGuard() ? 2 * target.grd : 1); };` } });
    w.enemy.isGuard = () => true;
    assert.deepEqual(shown(w.hit({ formula: '7931.18' }))[0].slice(0, 2), ['Formula 7931.18', 'Guard 3965.5']);
    w = world(boost(1));
    const rounded = w.hit({ formula: '100.4' });
    assert.deepEqual(shown(rounded), [['Formula 100.4', 'Rounded 100']]);
    assert.ok(w.B.rows(rounded).some(row => row[0] === 'Rounded' && row[1] === '100'));
});

test('a damage limit is guessed at, many plugins are counted, a second hit gets a heading', () => {
    const plugins = {};
    for (const name of ['A', 'B', 'C', 'D', 'E']) plugins[name] = `const execute = Game_Action.prototype.executeHpDamage;
        Game_Action.prototype.executeHpDamage = function(target, value) { execute.call(this, target, Math.min(value, 9999)); };`;
    const w = world({ enemy: { params: [90000, 30, 30, 5, 5, 5, 10, 5] }, plugins });
    const record = w.hit({ formula: '20000', secondary: { effect: 'damage', basis: 'rate', rate: 1 } }), rows = w.B.rows(record).map(row => row[0]);
    assert.ok(rows.includes('Changed as it was taken (damage limit?)'));
    assert.ok(rows.includes('by one or more of: E, D, C, B and 1 more'));
    assert.ok(rows.includes('Then, MP:'));
});

test('a calculation that leaves a rate out is not blamed on a plugin', () => {
    const w = world({
        enemy: { params: [9000, 0, 30, 5, 5, 5, 10, 5], traits: [rate(22, 0, 1), rate(11, 1, 2), rate(23, 6, 0.5)] },
        plugins: { Core: `Game_Action.prototype.makeDamageValue = function(target) {
            const value = this.evalDamageFormula(target);
            this.calcElementRate(target);
            return this.applyGuard(this.applyVariance(value * target.pdr, 0), target);
        };` }
    });
    assert.deepEqual(shown(w.hit({ formula: '100', elementId: 1 })), [['Formula 100', 'Physical damage rate 50']]);
});

test('a miss is listed; an action that does nothing to HP or MP is not; an enemy trying a move out is not', () => {
    const w = world();
    w.hit({ type: 0 });
    assert.equal(w.B.records.length, 0);
    const idea = new w.Game_Action(w.hero);
    idea.setSkill(1);
    idea.makeDamageValue(w.enemy, false);
    assert.equal(w.B.records.length, 0);
    w.Game_Action.prototype.itemHit = () => 0;
    assert.equal(w.hit({ type: 1 }).outcome, 'Missed');
});

test('the same hit with and without it: the same damage from the same dice', () => {
    const play = on => {
        const w = world({ on, enemy: { params: [9000, 0, 30, 5, 5, 5, 10, 5] } });
        w.rolls = 0;
        vm.runInContext('{ let seed = 7; Math.random = () => { rolls++; seed = seed * 16807 % 2147483647; return seed / 2147483647; }; }', w);
        for (let i = 0; i < 20; i++) w.hit({ formula: 'a.atk * 4 - b.def * 2', variance: 20, critical: true });
        assert.ok(w.enemy.hp < 9000 && w.rolls > 20);
        return [w.enemy.hp, w.rolls];
    };
    assert.deepEqual(play(true), play(false));
});

test('only the last fifty are kept, and print writes them as text', () => {
    const w = world({ enemy: { params: [9000, 0, 30, 5, 5, 5, 10, 5] } });
    for (let i = 0; i < 55; i++) w.hit({ formula: '1' });
    assert.equal(w.B.records.length, 50);
    const lines = [];
    w.console = { log: text => lines.push(text) };
    w.B.print(2);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^Ren → Slime · Attack\nHit, HP \d+ → \d+\n {2}Chances: hit 100%\n {2}Formula: 1 = 1$/);
});
