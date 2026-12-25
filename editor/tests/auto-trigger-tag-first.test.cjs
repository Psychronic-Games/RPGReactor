'use strict';
/**
 * Auto skill triggers read the tag before the cost.
 *
 * The shipped shim runs in a vm over a stand-in for VisuMZ_3_AutoSkillTriggers
 * (a pass asks canUse of every skill, then looks for the tag, then rolls a
 * chance) and for the kinds of plugin that sit around it: one that wraps the
 * pass and scans the skills a second time, one that gives enemies a trigger
 * list of their own, one that refunds a cost inside canUse. With the shim the
 * same skills fire in the same order with the same random numbers; only the
 * number of real canUse calls drops.
 */
const assert = require('node:assert/strict');
const { runtimeSource } = require('./helpers/runtime-source.cjs');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const objects = runtimeSource('reactor_objects.js');
const start = objects.indexOf('Game_Battler.AUTO_TRIGGER_TAG_FIRST = true;');
const shim = objects.slice(start, objects.indexOf('\n};\n', start) + 4);

const skill = (id, note, extra = {}) => ({ id, note, cost: 1, ...extra });

function world({ patterns, extended = true, plugin = true } = {}) {
    const ctx = vm.createContext({ console });
    vm.runInContext(`
        function Game_BattlerBase() {}
        function Game_Battler() {}
        Game_Battler.prototype = Object.create(Game_BattlerBase.prototype);
        function Game_Actor() {}
        Game_Actor.prototype = Object.create(Game_Battler.prototype);
        function Game_Enemy() {}
        Game_Enemy.prototype = Object.create(Game_Battler.prototype);
        var $dataSkills = [null];
        var DataManager = { isSkill: item => !!item && $dataSkills.includes(item) };
        var log = { canUse: [], fired: [], rolls: 0, refunds: 0 };
        var seed = 7;
        var roll = () => { log.rolls++; seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        Game_BattlerBase.prototype.isEnemy = function() { return this instanceof Game_Enemy; };
        // Parameters are getters on the prototype, and need a battler behind them.
        Object.defineProperty(Game_BattlerBase.prototype, 'mhp', { get: function() { return this._states.map(() => 1).length + 100; }, configurable: true });
        Object.defineProperty(Game_Actor.prototype, 'constructAutoSkillTriggerCount', { get: function() { return this._states.length; }, configurable: true });
        Game_BattlerBase.prototype.canUse = function(item) {
            log.canUse.push(this.name + ':' + item.id);
            // A scripted cost that asks about another skill of the same battler.
            if (item.needs) return this.canUse($dataSkills[item.needs]);
            return this.mp >= item.cost;
        };
        Game_Battler.prototype.skills = function() { return this._skills.map(id => $dataSkills[id]); };
        Game_Enemy.prototype.enemy = function() { return this._data; };
    `, ctx);
    if (plugin) vm.runInContext(`
        var VisuMZ = { AutoSkillTriggers: { RegExp: {} } };
        for (const key of ['ATTACK', 'GUARD', 'ALLYDEATH']) {
            VisuMZ.AutoSkillTriggers.RegExp[key] = new RegExp('<AUTO TRIGGER:[ ]' + key + '>', 'i');
            VisuMZ.AutoSkillTriggers.RegExp[key + '_CHANCE'] = new RegExp('<AUTO TRIGGER[ ](\\\\d+)%:[ ]' + key + '>', 'i');
        }
        Game_Battler.prototype.processAutoSkillTrigger = function(key) {
            for (const skill of this.skills()) {
                if (!skill) continue;
                if (!this.canUse(skill)) continue;
                let hit = false;
                if (skill.note.match(VisuMZ.AutoSkillTriggers.RegExp[key])) hit = true;
                else if (skill.note.match(VisuMZ.AutoSkillTriggers.RegExp[key + '_CHANCE'])) hit = roll() < Number(RegExp.$1) / 100;
                if (hit) this.constructAutoSkillTrigger(skill);
            }
        };
        Game_Battler.prototype.constructAutoSkillTrigger = function(skill) {
            // Queueing asks the battle's own questions, of skills with no tag too.
            log.fired.push(this.name + ':' + skill.id + ':' + this.canUse($dataSkills[1]));
        };
    `, ctx);
    if (patterns) vm.runInContext(patterns, ctx);
    if (plugin && extended) vm.runInContext(`
        // An extension around the pass: its own scan first, an enemy's own list, then the plugin's pass.
        const basePass = Game_Battler.prototype.processAutoSkillTrigger;
        Game_Battler.prototype.processAutoSkillTrigger = function(key) {
            const regex = VisuMZ.AutoSkillTriggers.RegExp[key];
            if (this.skills().some(s => s && s.note && this.canUse(s) && regex.test(s.note))) { /* found: the plugin's pass fires it */ }
            const own = this.isEnemy() ? this.enemy().autoTriggers[key] : null;
            if (own) {
                for (const id of own) if (this.canUse($dataSkills[id])) log.fired.push(this.name + ':own:' + id);
                return;
            }
            if (key === 'ALLYDEATH') {
                for (const s of this.skills()) if (s._elementDeathRequire && this.canUse(s)) log.fired.push(this.name + ':death:' + s.id);
            }
            return basePass.call(this, key);
        };
    `, ctx);
    vm.runInContext(shim, ctx);
    ctx.$dataSkills.push(
        skill(1, ''), skill(2, '<AUTO TRIGGER: ATTACK>'), skill(3, 'plain\n<Some Other Tag>'), skill(4, '<Auto Trigger 50%: Attack>'),
        skill(5, '<AUTO TRIGGER: GUARD>', { cost: 99 }), skill(6, '', { needs: 3 }), skill(7, '<AUTO TRIGGER: ATTACK>', { needs: 3 }),
        skill(8, '', { _elementDeathRequire: [2] }), skill(9, 'x'), skill(10, 'y')
    );
    const make = (Klass, name, skills, more = {}) => Object.assign(new ctx[Klass](), { name, mp: 10, _skills: skills }, more);
    return { ctx, log: ctx.log, make };
}

function round(w, battlers) {
    for (let turn = 0; turn < 6; turn++) for (const b of battlers) for (const key of ['ATTACK', 'GUARD', 'ALLYDEATH']) b.processAutoSkillTrigger(key);
    return { fired: [...w.log.fired], rolls: w.log.rolls, asked: w.log.canUse.length };
}
const party = w => [
    w.make('Game_Actor', 'A', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    w.make('Game_Actor', 'B', [1, 3, 6, 9, 10]),
    w.make('Game_Enemy', 'E', [1, 2, 9], { _data: { autoTriggers: {} } }),
    w.make('Game_Enemy', 'F', [1, 9], { _data: { autoTriggers: { ATTACK: [3] } } })
];

for (const extended of [true, false]) {
    test(`the same skills fire, in the same order, with the same rolls${extended ? ', under an extension that wraps the pass' : ''}`, () => {
        const before = world({ extended });
        const expected = round(before, party(before));
        const after = world({ extended });
        assert.equal(after.ctx.Game_Battler.installAutoTriggerTagFirst(), true);
        assert.equal(after.ctx.Game_Battler.installAutoTriggerTagFirst(), false, 'a second boot does not wrap twice');
        const got = round(after, party(after));
        assert.deepEqual(got.fired, expected.fired);
        assert.equal(got.rolls, expected.rolls);
        assert.ok(expected.fired.length > 10 && expected.rolls > 5, 'the stand-in does fire and roll');
        assert.ok(got.asked < expected.asked / 2, `${got.asked} real canUse calls against ${expected.asked}`);
    });
}

test('what is not the pass asking about an untagged skill is answered for real', () => {
    const w = world();
    w.ctx.Game_Battler.installAutoTriggerTagFirst();
    const [a, b, e, f] = party(w);
    assert.equal(a.canUse(w.ctx.$dataSkills[3]), true, 'outside a pass');
    w.log.canUse.length = 0;
    a.processAutoSkillTrigger('ATTACK');
    // 7 is tagged; its cost asks about 3, which has no tag: a real answer, or 7 would not fire.
    assert.ok(w.log.fired.some(x => x.startsWith('A:7:')));
    assert.ok(w.log.canUse.includes('A:3'));
    // Queueing asked about skill 1 and got the real answer.
    assert.ok(w.log.fired.every(x => x.endsWith(':true')));
    // An enemy with a trigger list of its own is not answered early; one with an empty list is.
    w.log.canUse.length = 0;
    f.processAutoSkillTrigger('ATTACK');
    assert.deepEqual([...w.log.canUse], ['F:9', 'F:3'], 'the scan asks about the untagged skill, then the enemy\'s own list about its skill');
    assert.ok(w.log.fired.includes('F:own:3'));
    w.log.canUse.length = 0;
    e.processAutoSkillTrigger('ATTACK');
    assert.deepEqual([...w.log.canUse], ['E:2', 'E:2', 'E:1'], 'the tagged skill twice (both scans), then the queueing question');
    // A skill an extension marked at boot counts as tagged.
    w.log.fired.length = 0;
    a.processAutoSkillTrigger('ALLYDEATH');
    assert.deepEqual([...w.log.fired], ['A:death:8']);
});

test('a plugin that wraps canUse afterwards, and one that asks about another battler, still get real answers', () => {
    const w = world();
    w.ctx.Game_Battler.installAutoTriggerTagFirst();
    const [a, b] = party(w);
    const inner = w.ctx.Game_BattlerBase.prototype.canUse;
    w.ctx.Game_BattlerBase.prototype.canUse = function(item) {
        // The way a cost refund works: change, ask, put back.
        this.mp += 5;
        try { return inner.call(this, item) && (this === b || b.canUse(w.ctx.$dataSkills[9])); } finally { this.mp -= 5; }
    };
    a.processAutoSkillTrigger('ATTACK');
    assert.equal(a.mp, 10);
    assert.ok(w.log.canUse.includes('B:9'), 'another battler is asked for real');
    assert.ok(w.log.fired.some(x => x.startsWith('A:2:')));
});

test('the switch asks canUse first again, and a pass that throws leaves no early answers behind', () => {
    const w = world();
    w.ctx.Game_Battler.installAutoTriggerTagFirst();
    const [a] = party(w);
    w.ctx.Game_Battler.AUTO_TRIGGER_TAG_FIRST = false;
    a.processAutoSkillTrigger('GUARD');
    assert.equal(w.log.canUse.filter(x => x === 'A:9').length, 2, 'both scans ask about an untagged skill');
    w.ctx.Game_Battler.AUTO_TRIGGER_TAG_FIRST = true;
    a.constructAutoSkillTrigger = () => { throw new Error('stop'); };
    assert.throws(() => a.processAutoSkillTrigger('ATTACK'), /stop/);
    w.log.canUse.length = 0;
    assert.equal(a.canUse(w.ctx.$dataSkills[9]), true);
    assert.deepEqual([...w.log.canUse], ['A:9']);
});

test('installing reads no parameter off a bare prototype', () => {
    const w = world();
    assert.throws(() => w.ctx.Game_BattlerBase.prototype.mhp, /reading 'map'/, 'the stand-in getter does need a battler');
    assert.equal(w.ctx.Game_Battler.installAutoTriggerTagFirst(), true);
    const a = w.make('Game_Actor', 'A', [1, 2], { _states: [1] });
    assert.equal(a.mhp, 101, 'the getter is left as it was');
});

test('inert without the plugin, and with patterns that are not all trigger tags', () => {
    const none = world({ plugin: false });
    const canUse = none.ctx.Game_BattlerBase.prototype.canUse;
    assert.equal(none.ctx.Game_Battler.installAutoTriggerTagFirst(), false);
    assert.equal(none.ctx.Game_BattlerBase.prototype.canUse, canUse);
    const odd = world({ patterns: 'VisuMZ.AutoSkillTriggers.RegExp.ODD = /<COUNTER: (.*)>/i;' });
    assert.equal(odd.ctx.Game_Battler.installAutoTriggerTagFirst(), false);
});

test('every boot path that reaches a battle installs it', () => {
    const read = name => fs.readFileSync(path.join(repoRoot, 'runtime', name), 'utf8');
    const boot = read('reactor_scenes.js');
    const at = boot.indexOf('Scene_Boot.prototype.start = function');
    assert.match(boot.slice(at, boot.indexOf('\n};\n', at)), /\n    Game_Battler\.installAutoTriggerTagFirst\(\);\n/);
    for (const name of ['reactor_fight_flow.js', 'reactor_ui.js']) {
        assert.match(read(name), /Game_Battler\.installSlipElementShim\(\);\n\s*if \(typeof Game_Battler === "function"\) Game_Battler\.installAutoTriggerTagFirst\(\);/, name);
    }
});
