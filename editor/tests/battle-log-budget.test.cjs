'use strict';
/**
 * The battle log spreads a long queue over several updates.
 *
 * The shipped functions run in a vm with a clock the test moves. The queued
 * methods stand in for VisuStella's Battle Core, whose methods each end by
 * calling for the next one; the stock ones do not.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_windows.js'), 'utf8');
const cut = (from, to) => {
    const start = source.indexOf(from);
    assert.ok(start >= 0, from);
    return source.slice(start, source.indexOf(to, start) + to.length);
};
const shipped = ['isBusy', 'update', 'updateWait', 'updateWaitCount', 'callNextMethod']
    .map(name => cut(`Window_BattleLog.prototype.${name} = function`, '\n};\n')).join('\n');

function world() {
    const clock = { now: 1000 };
    const ctx = vm.createContext({ performance: { now: () => clock.now }, clock });
    vm.runInContext(`
        function Window_BattleLog() { this._methods = []; this._waitCount = 0; this._waitMode = ''; this.ran = []; }
        ${cut('Window_BattleLog.QUEUE_BUDGET_MS =', ';')}
        ${shipped}
        Window_BattleLog.prototype.updateWaitMode = function() { return false; };
        Window_BattleLog.prototype.isFastForward = function() { return false; };
        Window_BattleLog.prototype.chained = function(id, cost) { this.ran.push(id); clock.now += cost; this.callNextMethod(); };
        Window_BattleLog.prototype.stock = function(id, cost) { this.ran.push(id); clock.now += cost; };
        Window_BattleLog.prototype.pause = function(count) { this._waitCount = count; };
        Window_BattleLog.prototype.breaks = function() { throw new Error('broken step'); };
        this.Log = Window_BattleLog;`, ctx);
    const log = new ctx.Log();
    const add = (name, ...params) => log._methods.push({ name, params });
    return { log, Log: ctx.Log, add };
}
const ids = n => Array.from({ length: n }, (_, i) => i);
/** Updates until the log is no longer busy; how many methods had run after each. */
function drain(log) {
    const steps = [];
    while (log.isBusy() && steps.length < 100) { log.update(); steps.push(log.ran.length); }
    return steps;
}

test('a long chain is spread over updates, every step once and in order', () => {
    const { log, add } = world();
    for (const i of ids(10)) add('chained', i, 1.5);
    assert.deepEqual(drain(log), [3, 6, 9, 10]);
    assert.deepEqual([...log.ran], ids(10));
});
test('a chain within the budget still runs in one update', () => {
    const { log, add } = world();
    for (const i of ids(20)) add('chained', i, 0.1);
    assert.deepEqual(drain(log), [20]);
});
test('every update runs at least one method, however long each takes', () => {
    const { log, add } = world();
    for (const i of ids(4)) add('chained', i, 50);
    assert.deepEqual(drain(log), [1, 2, 3, 4]);
});
test('the log stays busy while methods are left for the next update', () => {
    const { log, add } = world();
    add('chained', 0, 9);
    add('chained', 1, 9);
    log.update();
    assert.equal(!!log.isBusy(), true);
    log.update();
    assert.equal(!!log.isBusy(), false);
});
test('a wait in the queue holds as long as before', () => {
    const { log, add } = world();
    add('chained', 0, 1);
    add('pause', 3);
    add('chained', 1, 1);
    assert.deepEqual(drain(log), [1, 1, 1, 1, 2]);
});
test('stock methods, which do not call for the next, run one per update', () => {
    const { log, add } = world();
    for (const i of ids(3)) add('stock', i, 0);
    assert.deepEqual(drain(log), [1, 2, 3]);
});
test('a call from outside the update runs its chain through, also after a step that failed', () => {
    const { log, add } = world();
    add('breaks');
    assert.throws(() => log.update(), /broken step/);
    for (const i of ids(5)) add('chained', i, 9);
    log.callNextMethod();
    assert.deepEqual([...log.ran], ids(5));
});
test('0 works through the whole queue at once', () => {
    const { log, Log, add } = world();
    Log.QUEUE_BUDGET_MS = 0;
    for (const i of ids(10)) add('chained', i, 9);
    assert.deepEqual(drain(log), [10]);
});
