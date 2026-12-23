/**
 * In battle, writing a switch, a variable or TP the value it already has is not
 * a change. VisuStella's Battle Core writes its damage and healing variables
 * after every hit, and its Skills & States Core answers each write by
 * recalculating every battler: half of all recalculations of a hit in a game
 * with 134 plugins (2026-12-23). These pin that a real change still counts, that
 * maps are as before, and that each switch gives RPG Maker's behaviour back.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const objects = runtimeSource('reactor_objects.js');
const between = (from, to) => {
    const start = objects.indexOf(from);
    const end = objects.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} .. ${to}`);
    return objects.slice(start, end);
};

function world(inBattle = true) {
    const context = {
        $dataSystem: { switches: Array(10), variables: Array(10) },
        $gameMap: { refreshes: 0, requestRefresh() { this.refreshes++; } },
        $gameParty: { inBattle: () => inBattle }
    };
    vm.createContext(context);
    vm.runInContext(
        between('function Game_Switches() {', 'function Game_SelfSwitches() {') +
        'function Game_BattlerBase() {}\n' +
        between('Game_BattlerBase.QUIET_SAME_TP = ', '\n};') + '\n};\n' +
        'this.Switches = Game_Switches; this.Variables = Game_Variables; this.Battler = Game_BattlerBase;', context);
    for (const type of [context.Switches, context.Variables]) {
        const real = type.prototype.onChange;
        type.prototype.onChange = function() { this.changes = (this.changes || 0) + 1; real.call(this); };
    }
    context.Battler.prototype.refresh = function() { this.refreshes++; };
    context.battler = Object.assign(new context.Battler(), { _tp: 20, refreshes: 0 });
    context.changesOf = (type, writes) => {
        const store = new context[type]();
        const seen = [];
        for (const [id, value] of writes) {
            const before = store.changes || 0;
            store.setValue(id, value);
            seen.push((store.changes || 0) - before);
        }
        return { seen, store };
    };
    return context;
}

const list = [1];
const variableWrites = [[3, 0], [3, 5], [3, 5], [3, 5.9], [3, 6], [4, 'a'], [4, 'a'], [4, 'b'], [5, list], [5, list], [3, '6']];

test('an unchanged variable in battle tells the map only; every real change counts', () => {
    const w = world();
    const { seen, store } = w.changesOf('Variables', variableWrites);
    assert.deepEqual(seen, [0, 1, 0, 0, 1, 1, 0, 1, 1, 1, 1]);
    assert.equal(store.value(3), '6');
    assert.equal(w.$gameMap.refreshes, variableWrites.length, 'event pages are still looked at after each write');
});

test('an unchanged switch in battle tells the map only', () => {
    const w = world();
    const { seen, store } = w.changesOf('Switches', [[2, false], [2, true], [2, true], [2, false], [2, 1], [2, 1]]);
    assert.deepEqual(seen, [0, 1, 0, 1, 1, 1], 'a value that is not true or false counts as a change');
    assert.equal(store.value(2), true);
    assert.equal(w.$gameMap.refreshes, 6);
});

test('on a map, and with the switches off, every write counts', () => {
    const every = n => Array(n).fill(1);
    assert.deepEqual(world(false).changesOf('Variables', variableWrites).seen, every(variableWrites.length));
    const w = world();
    w.Switches.QUIET_SAME_VALUE = w.Variables.QUIET_SAME_VALUE = false;
    assert.deepEqual(w.changesOf('Variables', variableWrites).seen, every(variableWrites.length));
    assert.deepEqual(w.changesOf('Switches', [[2, true], [2, true]]).seen, every(2));
});

test('TP set to what it is recalculates nothing in battle', () => {
    const gains = (w, values) => values.map(tp => {
        const before = w.battler.refreshes;
        w.battler.setTp(tp);
        return w.battler.refreshes - before;
    });
    const w = world();
    assert.deepEqual(gains(w, [20, 25, 25, 0, 0]), [0, 1, 0, 1, 0]);
    assert.equal(w.battler._tp, 0);
    assert.deepEqual(gains(world(false), [20, 25, 25]), [1, 1, 1], 'outside battle as before');
    const off = world();
    off.Battler.QUIET_SAME_TP = false;
    assert.deepEqual(gains(off, [20, 25, 25]), [1, 1, 1]);
});
