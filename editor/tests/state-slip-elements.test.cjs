'use strict';
/**
 * Slip elements: the elements a state's damage over time is made of.
 *
 * The shipped methods run in a vm - regenerateHp / regenerateMp, the slip
 * element helpers, Game_Action.makeSlipAction and the slip shim - over a
 * stand-in battler. The element rules are either the runtime's own
 * calcElementRate (Maximum, no absorption) or a stand-in for
 * VisuMZ_1_ElementStatusCore's, which replaces calcElementRate outright and
 * reads elements(), isRecover(), subject() and the item's note; and the
 * stored slip is a stand-in for VisuMZ_1_SkillsStatesCore's
 * onRegenerateCustomStateDamageOverTime.
 */
const assert = require('node:assert/strict');
const { runtimeSource } = require('./helpers/runtime-source.cjs');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = relative => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
const objects = runtimeSource('reactor_objects.js');

/** One `X = function(...) {...};` block out of the runtime, by its opening line. */
function block(marker) {
    const start = objects.indexOf(marker);
    assert.notEqual(start, -1, `runtime is missing: ${marker}`);
    return objects.slice(start, objects.indexOf('\n};\n', start) + 4);
}

const BLOCKS = [
    'Game_Battler.prototype.regenerateHp = function',
    'Game_Battler.prototype.maxSlipDamage = function',
    'Game_Battler.prototype.regenerateMp = function',
    'Game_Battler.prototype.slipElementIds = function',
    'Game_Battler.prototype.slipElementSubject = function',
    'Game_Battler.prototype.slipElementRate = function',
    'Game_Battler.prototype.slipStateRegenRate = function',
    'Game_Battler.prototype.slipElementRegenAdjust = function',
    'Game_Battler.installSlipElementShim = function',
    'Game_Action.makeSlipAction = function',
    'Game_Action.prototype.calcElementRate = function',
    'Game_Action.prototype.elementsMaxRate = function',
    'Game_Action.prototype.isRecover = function',
    'Game_Action.prototype.checkDamageType = function'
];

const HRG = 7;
const MRG = 8;
const trait = (dataId, value) => ({ code: 22, dataId, value });

/**
 * The shipped methods over a stand-in battler: element rates and absorbed
 * elements per battler, states by id, hrg / mrg as the trait sum of its
 * states plus `extraHrg` (equipment, a class), and a log of gains.
 */
function world(dataStates, options = {}) {
    function Game_Action(subject) { this._subjectStandIn = subject; }
    function Game_Battler(name, opts = {}) {
        this.name = name;
        this.mhp = opts.mhp ?? 1000;
        this.mmp = opts.mmp ?? 200;
        this.hp = opts.hp ?? this.mhp;
        this.mp = opts.mp ?? this.mmp;
        this._rates = opts.rates || {};
        this._absorb = opts.absorb || [];
        this._states = opts.states || [];
        this._extraHrg = opts.extraHrg || 0;
        this._extraMrg = opts.extraMrg || 0;
        this.gains = [];
    }
    Game_Battler.prototype.states = function() { return this._states.map(id => dataStates[id]); };
    Game_Battler.prototype.elementRate = function(id) { return id in this._rates ? this._rates[id] : 1; };
    Game_Battler.prototype.getAbsorbedElements = function() { return this._absorb.slice(); };
    Game_Battler.prototype.gainHp = function(value) { this.gains.push(['hp', value]); this.hp += value; };
    Game_Battler.prototype.gainMp = function(value) { this.gains.push(['mp', value]); this.mp += value; };
    Object.defineProperty(Game_Battler.prototype, 'hrg', {
        get() { return this.states().reduce((sum, s) => sum + s.traits.filter(t => t.code === 22 && t.dataId === HRG).reduce((r, t) => r + t.value, 0), this._extraHrg); }
    });
    Object.defineProperty(Game_Battler.prototype, 'mrg', {
        get() { return this.states().reduce((sum, s) => sum + s.traits.filter(t => t.code === 22 && t.dataId === MRG).reduce((r, t) => r + t.value, 0), this._extraMrg); }
    });
    const context = {
        Game_Action,
        Game_Battler,
        Game_BattlerBase: { TRAIT_XPARAM: 22 },
        $dataStates: dataStates,
        $dataSystem: { optSlipDeath: !!options.slipDeath },
        Number, Array, Math, console
    };
    vm.runInNewContext(BLOCKS.map(block).join('\n'), context);
    return context;
}

/**
 * VisuMZ_1_ElementStatusCore's calcElementRate as this project configures
 * it: Multiply ruling by default, `<Multi-Element Rule: x>` read from the
 * item's note, absorption flips the sign unless the action recovers, then
 * the user's dealt-rate bonus. It replaces calcElementRate outright and
 * reads the action's own elements(), isRecover(), subject() and item().
 */
function installElementPlugin(Game_Action) {
    Game_Action.prototype.calcElementRate = function(target) {
        const elements = this.elements();
        if (!elements.length) return 1;
        const absorbed = this.isRecover() ? [] : target.getAbsorbedElements();
        const ruleTag = /<MULTI-ELEMENT RULE:\s*(\w+)>/i.exec(this.item().note || '');
        const rule = ruleTag ? ruleTag[1].toLowerCase() : 'multiply';
        let rate;
        if (rule === 'max' || rule === 'maximum') {
            rate = Math.max(...elements.map(id => target.elementRate(id) * (absorbed.includes(id) ? -1 : 1)));
        } else {
            let sign = 1;
            rate = 1;
            for (const id of elements) {
                if (absorbed.includes(id)) sign = -1;
                rate *= target.elementRate(id);
            }
            rate *= sign;
        }
        const dealt = this.subject().dealtRate || 1;
        return Math.sign(rate || 1) * Math.abs(rate) * dealt;
    };
}

const FIRE = 2;
const ICE = 3;
const POISON = 9;

function states() {
    return [
        null,
        { id: 1, name: 'Plain Poison', note: '', traits: [trait(HRG, -0.1)] },
        { id: 2, name: 'Burn', note: '', traits: [trait(HRG, -0.1)], slipElementIds: [FIRE] },
        { id: 3, name: 'Frostfire', note: '', traits: [trait(HRG, -0.1)], slipElementIds: [FIRE, ICE] },
        { id: 4, name: 'Frostfire (Max)', note: '<Multi-Element Rule: Max>', traits: [trait(HRG, -0.1)], slipElementIds: [FIRE, ICE] },
        { id: 5, name: 'Holy Regen', note: '', traits: [trait(HRG, 0.05)], slipElementIds: [FIRE] },
        { id: 6, name: 'Mana Burn', note: '', traits: [trait(MRG, -0.1)], slipElementIds: [FIRE] },
        { id: 7, name: 'Venom (JS slip)', note: '', traits: [], slipElementIds: [POISON] },
        { id: 8, name: 'Empty list', note: '', traits: [trait(HRG, -0.1)], slipElementIds: [] },
        { id: 9, name: 'Stray ids', note: '', traits: [trait(HRG, -0.1)], slipElementIds: [0, -1, FIRE, FIRE] }
    ];
}

test('a state without slip elements regenerates exactly as before, for every Demo state', () => {
    const demo = JSON.parse(read('template/Demo/data/States.json'));
    let checked = 0;
    for (const state of demo) {
        if (!state) continue;
        assert.equal(state.slipElementIds, undefined, `${state.name}: the Demo has no slip elements`);
        for (const mhp of [1, 7, 333, 1000, 9999]) {
            const ctx = world(demo);
            const battler = new ctx.Game_Battler('A', { mhp, mmp: mhp, states: [state.id], rates: { 1: 2, 2: 0, 3: -1 } });
            const hrg = battler.hrg;
            const mrg = battler.mrg;
            battler.regenerateHp();
            battler.regenerateMp();
            const expectedHp = Math.max(Math.floor(mhp * hrg), -battler.maxSlipDamage.call({ hp: mhp }));
            const hpGain = battler.gains.find(g => g[0] === 'hp');
            const mpGain = battler.gains.find(g => g[0] === 'mp');
            assert.equal((hpGain ? hpGain[1] : 0) + 0, expectedHp + 0, `${state.name} hp at ${mhp}`);
            assert.equal((mpGain ? mpGain[1] : 0) + 0, Math.floor(mhp * mrg) + 0, `${state.name} mp at ${mhp}`);
            checked++;
        }
    }
    assert.ok(checked > 40, `checked ${checked}`);
});

test('with the runtime\'s own rules a slip element scales only that state\'s share', () => {
    // Binary-exact rates: 0.05 - 0.1 - 0.1 is not -0.15 in floating point, and the
    // stock formula floors that to one more point of damage on its own.
    const exact = [null, { id: 1, note: '', traits: [trait(HRG, -0.125)] }, { id: 2, note: '', traits: [trait(HRG, -0.125)], slipElementIds: [FIRE] }];
    const mixed = world(exact);
    // Burn (-12.5%, Fire) beside plain poison (-12.5%) and +6.25% regeneration from equipment.
    const battler = new mixed.Game_Battler('A', { states: [1, 2], extraHrg: 0.0625, rates: { [FIRE]: 2 } });
    battler.regenerateHp();
    assert.deepEqual(battler.gains, [['hp', -313]], '-125 plain, -250 Burn at Fire x2, +62.5 equipment: -312.5, floored as stock floors');

    const ctx = world(states());

    const resistant = new ctx.Game_Battler('B', { states: [2], rates: { [FIRE]: 0.5 } });
    resistant.regenerateHp();
    assert.deepEqual(resistant.gains, [['hp', -50]]);

    const immune = new ctx.Game_Battler('C', { states: [2], rates: { [FIRE]: 0 } });
    immune.regenerateHp();
    assert.deepEqual(immune.gains, [], 'a rate of 0 cancels the tick');

    const max = new ctx.Game_Battler('D', { states: [3], rates: { [FIRE]: 2, [ICE]: 0.5 } });
    max.regenerateHp();
    assert.deepEqual(max.gains, [['hp', -200]], 'two elements: the stock rule is Maximum');
});

test('stray ids, repeats and an empty list are ignored', () => {
    const ctx = world(states());
    const battler = new ctx.Game_Battler('A', { states: [8], rates: { [FIRE]: 2 } });
    battler.regenerateHp();
    assert.deepEqual(battler.gains, [['hp', -100]], 'an empty list is no element');
    assert.deepEqual([...battler.slipElementIds(9)], [FIRE]);
    assert.deepEqual([...battler.slipElementIds(1)], []);
    assert.deepEqual([...battler.slipElementIds(999)], [], 'an unknown state has no elements');
});

test('an element plugin\'s rules apply: multiply, absorb, a ruling from the state\'s note', () => {
    const ctx = world(states());
    installElementPlugin(ctx.Game_Action);

    const both = new ctx.Game_Battler('A', { states: [3], rates: { [FIRE]: 2, [ICE]: 1.5 } });
    both.regenerateHp();
    assert.deepEqual(both.gains, [['hp', -300]], 'Multiply: 2 x 1.5');

    const absorbs = new ctx.Game_Battler('B', { hp: 500, states: [2], rates: { [FIRE]: 1 }, absorb: [FIRE] });
    absorbs.regenerateHp();
    assert.deepEqual(absorbs.gains, [['hp', 100]], 'absorbing Fire turns Burn into healing');

    const absorbsOne = new ctx.Game_Battler('C', { hp: 500, states: [3], rates: { [FIRE]: 1, [ICE]: 2 }, absorb: [FIRE] });
    absorbsOne.regenerateHp();
    assert.deepEqual(absorbsOne.gains, [['hp', 200]], 'Multiply: one absorbed element flips the whole product');

    const ruled = new ctx.Game_Battler('D', { states: [4], rates: { [FIRE]: 2, [ICE]: 1.5 } });
    ruled.regenerateHp();
    assert.deepEqual(ruled.gains, [['hp', -200]], '<Multi-Element Rule: Max> in the state\'s note is honoured');

    const regen = new ctx.Game_Battler('E', { hp: 500, states: [5], rates: { [FIRE]: 2 }, absorb: [FIRE] });
    regen.regenerateHp();
    assert.deepEqual(regen.gains, [['hp', 50]], 'healing over time is healing: not absorbed, not rated');
    const weakRegen = new ctx.Game_Battler('E2', { hp: 500, states: [5], rates: { [FIRE]: 2 } });
    weakRegen.regenerateHp();
    assert.deepEqual(weakRegen.gains, [['hp', 50]], 'a Fire weakness does not double a Fire regeneration either');
    const mixed = new ctx.Game_Battler('E3', { hp: 500, states: [2, 5], rates: { [FIRE]: 2 } });
    mixed.regenerateHp();
    assert.deepEqual(mixed.gains, [['hp', -150]], 'beside it, Burn is still rated: -200 + 50');

    const mana = new ctx.Game_Battler('F', { states: [6], rates: { [FIRE]: 0.5 } });
    mana.regenerateMp();
    assert.deepEqual(mana.gains, [['mp', -10]], 'MP regeneration carries the elements too');
});

test('the slip carries the bonuses of whoever applied the state, when a plugin records it', () => {
    const ctx = world(states());
    installElementPlugin(ctx.Game_Action);
    const caster = new ctx.Game_Battler('Caster');
    caster.dealtRate = 1.5;
    const battler = new ctx.Game_Battler('A', { states: [2] });
    assert.equal(battler.slipElementSubject(2), battler, 'nobody recorded: the battler itself');
    battler.getStateOrigin = () => caster;
    battler.regenerateHp();
    assert.deepEqual(battler.gains, [['hp', -150]]);
    battler.getStateOrigin = () => null;
    assert.equal(battler.slipElementSubject(2), battler, 'an origin that is gone falls back to the battler');
});

test('the slip action holds the state\'s elements and nothing else', () => {
    const ctx = world(states());
    ctx.Game_Action.prototype.elements = function() { return [1, 99]; };
    const subject = { name: 'S' };
    const state = states()[3];
    const action = ctx.Game_Action.makeSlipAction(subject, state, [FIRE, ICE], 'hp');
    assert.deepEqual([...action.elements()], [FIRE, ICE], 'not the prototype\'s, which looks at the subject');
    assert.equal(action.subject(), subject, 'a subject outside the party and troop still answers');
    assert.equal(action.item().note, state.note);
    assert.equal(action.item().damage.type, 1);
    assert.deepEqual([...action.item().damage.elementIds], [FIRE, ICE]);
    assert.equal(action.isRecover(), false);
    assert.equal(ctx.Game_Action.makeSlipAction(subject, state, [FIRE], 'mp').item().damage.type, 2, 'MP damage');
    assert.equal(ctx.Game_Action.makeSlipAction(subject, state, [FIRE], 'mp').isRecover(), false);
    assert.equal('elementIds' in ctx.Game_Action.makeSlipAction(subject, state, [FIRE], 'hp').item().damage, false, 'one element: elementId only');
});

test('slip that kills still stops at 1 HP unless the system allows slip death', () => {
    const ctx = world(states());
    const battler = new ctx.Game_Battler('A', { hp: 50, states: [2], rates: { [FIRE]: 3 } });
    battler.regenerateHp();
    assert.deepEqual(battler.gains, [['hp', -49]]);
    const lethal = world(states(), { slipDeath: true });
    const dies = new lethal.Game_Battler('B', { hp: 50, states: [2], rates: { [FIRE]: 3 } });
    dies.regenerateHp();
    assert.deepEqual(dies.gains, [['hp', -50]]);
});

/** A stand-in for SkillsStatesCore's stored slip and the method that spends it. */
function installStoredSlip(Game_Battler) {
    Game_Battler.prototype.stateData = function(id) {
        this._stateData = this._stateData || {};
        return (this._stateData[id] = this._stateData[id] || {});
    };
    Game_Battler.prototype.getStateData = function(id, key) { return this.stateData(id)[key]; };
    Game_Battler.prototype.setStateData = function(id, key, value) { this.stateData(id)[key] = value; };
    Game_Battler.prototype.onRegenerateCustomStateDamageOverTime = function(state) {
        const hp = this.getStateData(state.id, 'slipHp') || 0;
        if (hp !== 0) this.gainHp(Math.max(hp, -this.maxSlipDamage()));
        const mp = this.getStateData(state.id, 'slipMp') || 0;
        if (mp !== 0) this.gainMp(mp);
        const tp = this.getStateData(state.id, 'slipTp') || 0;
        if (tp !== 0) this.gains.push(['tp', tp]);
    };
}

test('a plugin\'s stored slip is scaled for the tick and put back, TP untouched', () => {
    const ctx = world(states());
    installElementPlugin(ctx.Game_Action);
    assert.equal(ctx.Game_Battler.installSlipElementShim(), false, 'nothing to wrap without the plugin');
    installStoredSlip(ctx.Game_Battler);
    // A plugin between the two, the way DA_StackingStates multiplies by stacks: it must see the scaled value.
    const seen = [];
    const inner = ctx.Game_Battler.prototype.onRegenerateCustomStateDamageOverTime;
    ctx.Game_Battler.prototype.onRegenerateCustomStateDamageOverTime = function(state) {
        seen.push(this.getStateData(state.id, 'slipHp'));
        return inner.call(this, state);
    };
    assert.equal(ctx.Game_Battler.installSlipElementShim(), true);
    assert.equal(ctx.Game_Battler.installSlipElementShim(), false, 'a second boot does not wrap twice');

    const battler = new ctx.Game_Battler('A', { states: [7], rates: { [POISON]: 1.5 } });
    battler.setStateData(7, 'slipHp', -120);
    battler.setStateData(7, 'slipMp', -10);
    battler.setStateData(7, 'slipTp', -5);
    battler.onRegenerateCustomStateDamageOverTime(battler.states()[0]);
    assert.deepEqual(battler.gains, [['hp', -180], ['mp', -15], ['tp', -5]]);
    assert.deepEqual(seen, [-180]);
    assert.equal(battler.getStateData(7, 'slipHp'), -120, 'the stored value stays unscaled');
    assert.equal(battler.getStateData(7, 'slipMp'), -10);

    // Resistances change between ticks: the next tick uses the new rate.
    battler.gains = [];
    battler._absorb = [POISON];
    battler.onRegenerateCustomStateDamageOverTime(battler.states()[0]);
    assert.deepEqual(battler.gains, [['hp', 180], ['mp', 15], ['tp', -5]], 'absorbed: the stored damage heals');

    // A stored heal is healing: neither absorbed nor rated.
    battler.gains = [];
    battler.setStateData(7, 'slipHp', 40);
    battler.setStateData(7, 'slipMp', 0);
    battler.onRegenerateCustomStateDamageOverTime(battler.states()[0]);
    assert.deepEqual(battler.gains, [['hp', 40], ['tp', -5]], 'a stored heal is healing: left as it is');
    assert.equal(battler.getStateData(7, 'slipHp'), 40);
});

test('the stored slip is put back even when the tick throws, and states without elements pass straight through', () => {
    const ctx = world(states());
    installStoredSlip(ctx.Game_Battler);
    ctx.Game_Battler.prototype.onRegenerateCustomStateDamageOverTime = function() { throw new Error('boom'); };
    ctx.Game_Battler.installSlipElementShim();
    const battler = new ctx.Game_Battler('A', { states: [7, 1], rates: { [POISON]: 2 } });
    battler.setStateData(7, 'slipHp', -100);
    assert.throws(() => battler.onRegenerateCustomStateDamageOverTime(battler.states()[0]), /boom/);
    assert.equal(battler.getStateData(7, 'slipHp'), -100);

    const plain = world(states());
    installStoredSlip(plain.Game_Battler);
    plain.Game_Battler.installSlipElementShim();
    const other = new plain.Game_Battler('B', { states: [1], rates: { [POISON]: 2 } });
    other.setStateData(1, 'slipHp', -100);
    other.onRegenerateCustomStateDamageOverTime(other.states()[0]);
    assert.deepEqual(other.gains, [['hp', -100]]);
    assert.equal(other.getStateData(1, 'slipMp'), undefined, 'nothing written for a state without elements');
});

test('every boot path installs the slip shim after the plugins have loaded', () => {
    assert.match(read('runtime/reactor_scenes.js'), /Scene_Base\.prototype\.start\.call\(this\);\n[\s\S]{0,400}?Game_Battler\.installSlipElementShim\(\);/);
    for (const name of ['reactor_fight_flow.js', 'reactor_ui.js']) {
        const source = read(`runtime/${name}`);
        const at = source.indexOf('Scene_Boot.prototype.start = function() {');
        assert.notEqual(at, -1, name);
        const body = source.slice(at, source.indexOf('\n    };', at));
        assert.match(body, /Game_Battler\.installSlipElementShim\(\)/, `${name}: a start that skips the stock one installs the shim`);
    }
});

function loadActionElements() {
    const context = { window: {}, globalThis: undefined, module: undefined, console };
    context.globalThis = context;
    vm.runInNewContext(read('editor/src/database/ActionElements.js') + '\n;globalThis.__ActionElements = ActionElements;', context);
    return context.__ActionElements;
}

test('a state stores its slip elements as a plain list, and nothing when there are none', () => {
    const ActionElements = loadActionElements();
    const state = { id: 4, name: 'Poison', traits: [] };
    ActionElements.writeState(state, [9, 2, 9, 0, -1]);
    assert.deepEqual([...state.slipElementIds], [9, 2], 'chosen order, no repeats, no 0 or -1');
    ActionElements.writeState(state, [2]);
    assert.deepEqual([...state.slipElementIds], [2], 'one element is still a list: a state has no single-element field');
    ActionElements.writeState(state, []);
    assert.equal('slipElementIds' in state, false, 'cleared, the state is saved exactly as before');
    assert.equal(ActionElements.summary(['', 'Fire', 'Ice'], ActionElements.stateDamage(state), ''), 'None', 'no element reads None, never Normal Attack');
    state.slipElementIds = [2, 1];
    assert.equal(ActionElements.summary(['', 'Fire', 'Ice'], ActionElements.stateDamage(state), ''), 'Ice, Fire');
    const html = ActionElements.fieldHtml('state', 4, ['', 'Fire'], ActionElements.stateDamage(state), '', 'Tip');
    assert.match(html, /data-elements-kind="state" data-elements-id="4"/);
    assert.match(html, /title="Tip"/, 'the field takes its own tooltip');
    assert.match(ActionElements.fieldHtml('skill', 1, ['', 'Fire'], { elementId: 1 }, ''), /title="Choose the elements this action carries\."/, 'a skill keeps its tooltip');
});

test('the States editor shows the field beside [SV] Overlay and saves through the state writer', () => {
    const source = read('editor/src/database/DatabaseStateEditor.js');
    assert.match(source, /<label>\$\{tt\('\[SV\] Overlay'\)\}<\/label>[\s\S]{0,800}?<label>\$\{tt\('Slip Damage Elements'\)\}<\/label>\s*\$\{slipElementField\}/);
    assert.match(source, /ActionElements\.fieldHtml\('state', state\.id, elementNames, ActionElements\.stateDamage\(state\), ''/);
    assert.match(source, /ActionElements\.bindTriggers\(container, \{[\s\S]{0,300}?listOnly: true,[\s\S]{0,300}?this\.updateSlipElements\(parseInt\(id\), ids\)/);
    assert.match(source, /updateSlipElements\(stateId, ids\) \{[\s\S]{0,200}?ActionElements\.writeState\(state, ids\);[\s\S]{0,100}?this\.databaseManager\.updateState\(stateId, state\);/);
    const picker = read('editor/src/database/ActionElements.js');
    assert.match(picker, /const normal = listOnly \? null :/, 'a list-only field has no Normal Attack row');
    assert.match(picker, /const none = listOnly \? null :/, 'and no None row');
    assert.match(picker, /entry\.badge\.textContent = !listOnly && /, 'and no First badge: a state has no elementId for it to name');
});

test('the Multi-Element Rule is read and written as Element Status Core reads it', () => {
    const ActionElements = loadActionElements();
    // The plugin's elementRateRuling: the first tag, its synonyms, anything else is its own setting.
    assert.equal(ActionElements.ruleFromNote(''), '');
    assert.equal(ActionElements.ruleFromNote('<Multi-Element Rule: Multiply>'), 'multiply');
    assert.equal(ActionElements.ruleFromNote('<multi-element rule: highest>'), 'max');
    assert.equal(ActionElements.ruleFromNote('<MULTI-ELEMENT RULE: avg>'), 'average');
    assert.equal(ActionElements.ruleFromNote('<Multi-Element Rule: sum>\n<Multi-Element Rule: min>'), 'additive', 'only the first tag counts');
    assert.equal(ActionElements.ruleFromNote('<Multi-Element Rule: sideways>'), '', 'a word the plugin does not know is its setting');

    const note = '<Negative State>\n<stack: 5>';
    const set = ActionElements.writeRuleToNote(note, 'max');
    assert.equal(set, '<Negative State>\n<stack: 5>\n<Multi-Element Rule: Maximum>', 'appended on its own line');
    assert.equal(ActionElements.ruleFromNote(set), 'max');
    const changed = ActionElements.writeRuleToNote(set, 'average');
    assert.equal(changed, '<Negative State>\n<stack: 5>\n<Multi-Element Rule: Average>', 'replaced, not added twice');
    assert.equal(ActionElements.writeRuleToNote(changed, ''), note, 'Default removes the tag and its line: the note is back exactly as it was');
    assert.equal(ActionElements.writeRuleToNote(note, ''), note, 'Default on a note without a tag changes nothing');
    assert.equal(ActionElements.writeRuleToNote('a\n', ''), 'a\n', 'a note that ends in a newline keeps it');
    assert.equal(ActionElements.writeRuleToNote('<Multi-Element Rule: max>', ''), '');
    assert.equal(ActionElements.writeRuleToNote('a\n<Multi-Element Rule: max>\nb', ''), 'a\nb', 'a tag line in the middle goes with its line ending');
    assert.equal(ActionElements.writeRuleToNote('a <Multi-Element Rule: max> b', ''), 'a  b', 'a tag inside a line goes, the line stays');
    assert.equal(ActionElements.writeRuleToNote('', 'multiply'), '<Multi-Element Rule: Multiply>');
    assert.equal(ActionElements.writeRuleToNote('a\r\nb', 'min'), 'a\r\nb\r\n<Multi-Element Rule: Minimum>', 'a CRLF note stays CRLF');
    const mixed = 'a\r\nb\nc';
    assert.equal(ActionElements.writeRuleToNote(ActionElements.writeRuleToNote(mixed, 'max'), ''), mixed, 'a note with mixed line endings round-trips untouched');
    assert.equal(ActionElements.writeRuleToNote('<Multi-Element Rule: max>\n<JS HP Slip Damage>\n</JS HP Slip Damage>\n<Multi-Element Rule: sum>', 'multiply'),
        '<JS HP Slip Damage>\n</JS HP Slip Damage>\n<Multi-Element Rule: Multiply>', 'every old tag goes, so no dead second tag is left');
    for (const rule of ActionElements.MULTI_RULES) {
        assert.equal(ActionElements.ruleFromNote(ActionElements.writeRuleToNote('', rule.key)), rule.key, `${rule.label} round-trips through the plugin's own words`);
    }

    const plugin = rule => ({ name: 'VisuMZ_1_ElementStatusCore', status: true, parameters: { 'ElementRules:struct': JSON.stringify({ 'MultiRule:str': rule }) } });
    assert.equal(ActionElements.projectRule(plugin('multiply')), 'multiply');
    assert.equal(ActionElements.projectRule(plugin('min')), 'min');
    assert.equal(ActionElements.projectRule(plugin('average')), 'average');
    assert.equal(ActionElements.projectRule(plugin('Minimum')), 'max', 'the plugin compares the select value exactly; anything else takes its default branch');
    assert.equal(ActionElements.projectRule({ parameters: { 'ElementRules:struct': 'not json' } }), 'max', 'unreadable falls back to the plugin\'s own default branch');
    assert.equal(ActionElements.projectRule(null), 'max');
});

test('the dropdown appears only with Element Status Core enabled, and edits the Note', () => {
    const source = read('editor/src/database/DatabaseStateEditor.js');
    assert.match(source, /plugin\.name === 'VisuMZ_1_ElementStatusCore' && plugin\.status === true/, 'enabled, not merely listed');
    assert.match(source, /if \(elementPlugin\) \{[\s\S]{0,400}?ActionElements\.ruleFromNote\(state\.note\)/);
    assert.match(source, /\$\{slipElementField\}\s*<\/span>\s*<\/div>\$\{slipRuleRow\}/, 'the row sits under the slip elements');
    assert.match(source, /<label>\$\{tt\('Multi-Element Rule'\)\}<\/label>/);
    assert.match(source, /const next = ActionElements\.writeRuleToNote\(note\.value, select\.value\);[\s\S]{0,160}?if \(next === note\.value\) return;\s*note\.value = next;\s*note\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\);/,
        'a choice goes through the Note\'s own change listener, so it is saved like a typed note; an unchanged note is not saved again');
    assert.match(source, /note\.addEventListener\('input', \(\) => \{[\s\S]{0,200}?ActionElements\.ruleFromNote\(note\.value\)/, 'typing a tag moves the dropdown');
    assert.doesNotMatch(source, /<select class="database-field-value" data-slip-rule-state-id="\$\{state\.id\}" title="[^"]*"[^>\n]*data-(field|state-id)=/, 'the generic field listener does not also save it');
    assert.match(source, /<select class="database-field-value" data-slip-rule-state-id="\$\{state\.id\}" title="\$\{this\.escapeHTML\(tt\('How two or more slip elements combine/);
});
