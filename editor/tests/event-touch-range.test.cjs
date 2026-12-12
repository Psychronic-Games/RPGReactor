'use strict';
// A range for Action Button, Player Touch and Event Touch (owner, 2026-12-11: "Maybe we don't need proximity at all,
// maybe we just have number of tiles for player touch, event touch and action button"), counted up and down too on a
// 3D map ("5 tiles z-wise in 3d as well").
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const slice = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

function world({ threeD = false } = {}) {
    const map = runtimeSource('reactor_objects_map.js');
    const box = { running: false, transferring: false };
    vm.runInNewContext('function Game_Event() {} function Game_Player() {}\n'
        + 'Game_Event.prototype.isTriggerIn = function(t) { return t.includes(this._trigger); };\n'
        + 'Game_Player.prototype.startMapEvent = function(triggers) { return $gameMap.events().filter(e => e.isTriggerIn(triggers)).map(e => e.start()); };\n'
        + slice(map, 'Game_Event.prototype.checkEventTriggerAuto = function() {', 'Game_Event.prototype.update = function() {')
        + slice(map, '/** Facing within this of the way to an Action Button event', '\nGame_Player.prototype.triggerTouchAction'), box);
    box.Reactor3D = { isMap3D: () => threeD };
    box.$dataMap = {};
    box.$gamePlayer = Object.assign(Object.create(box.Game_Player.prototype), { _realX: 0, _realY: 0, _reactorGround: 0, isTransferring: () => box.transferring,
        canStartLocalEvents: () => true, direction() { return this._d || 2; } });
    const events = [];
    box.$gameMap = { deltaX: (a, b) => a - b, deltaY: (a, b) => a - b, isEventRunning: () => box.running, events: () => events, setupStartingEvent: () => events.some(e => e._starting) };
    const make = (trigger, range, x = 10, y = 10) => {
        const ev = Object.create(box.Game_Event.prototype);
        Object.assign(ev, { _realX: x, _realY: y, _reactorGround: 0, _trigger: trigger, _rrTouchRange: range, _starting: false, starts: 0 });
        ev.start = function() { this.starts++; this._starting = true; };
        events.push(ev);
        return ev;
    };
    const at = (x, y, ...list) => { box.$gamePlayer._realX = x; box.$gamePlayer._realY = y; for (const ev of list) ev.checkEventTriggerAuto(); };
    return { box, make, at };
}

test('Player Touch and Event Touch with a range start once within it, and again only after leaving', () => {
    const { make, at } = world();
    for (const trigger of [1, 2]) {
        const ev = make(trigger, 3);
        at(10, 14, ev); assert.equal(ev.starts, 0, 'four tiles off');
        at(10, 13, ev); assert.equal(ev.starts, 1, 'three tiles off');
        ev._starting = false;
        at(10, 11, ev); assert.equal(ev.starts, 1, 'still near');
        at(10, 20, ev); at(12, 12, ev); assert.equal(ev.starts, 2, 'out and back');
        ev._starting = false;
        // Straight across: three across and three down is 4.2 tiles.
        at(30, 30, ev); at(13, 13, ev); assert.equal(ev.starts, 2);
    }
});

test('a range waits while another event runs or a transfer is under way; with none, a touch is RPG Maker\'s own', () => {
    const { box, make, at } = world();
    const ev = make(1, 3), stock = make(1, 0);
    box.running = true; at(10, 11, ev); assert.equal(ev.starts, 0);
    box.running = false; box.transferring = true; at(10, 11, ev); assert.equal(ev.starts, 0);
    box.transferring = false; at(10, 11, ev); assert.equal(ev.starts, 1);
    at(10, 11, stock); assert.equal(stock.starts, 0, 'no range: started by a step, not by being near');
    // Stepped onto or bumped, a ranged touch page is left to its range (it ran twice); the stock one starts.
    ev._starting = false;
    box.$gamePlayer.startMapEvent([1, 2]);
    assert.deepEqual([ev.starts, stock.starts], [1, 1]);
    assert.equal(ev.isTriggerIn([1, 2]), true, 'outside the step checks it is a touch page, so it still turns to the player');
});

test('on a 3D map the range counts up and down too', () => {
    const { make, at } = world({ threeD: true });
    const ev = make(1, 5);
    ev._reactorLift = 4;
    at(10, 13, ev); assert.equal(ev.starts, 1, '3 across and 4 up is 5 tiles: within');
    ev._starting = false;
    ev._reactorLift = 4.5;
    at(10, 30, ev); at(10, 13, ev); assert.equal(ev.starts, 1, '3 across and 4.5 up is 5.4: out of it');
    ev._reactorLift = 3.9;
    at(10, 13, ev); assert.equal(ev.starts, 2);
});

test('Action Button with a range: the press starts the nearest within it in front of the player', () => {
    const { box, make } = world();
    const ahead = make(0, 4, 10, 13), behind = make(0, 4, 10, 7), far = make(0, 2, 10, 14);
    box.$gamePlayer._realX = 10; box.$gamePlayer._realY = 10; box.$gamePlayer._d = 2;
    assert.equal(box.$gamePlayer.startEventInRange(), true);
    assert.deepEqual([ahead.starts, behind.starts, far.starts], [1, 0, 0]);
    ahead._starting = false;
    box.$gamePlayer._d = 8;
    box.$gamePlayer.startEventInRange();
    assert.deepEqual([ahead.starts, behind.starts], [1, 1], 'turned round, the one behind');
});

test('a page\'s range is read with a limit, and a page saved with the Proximity trigger is Player Touch with its tiles', () => {
    const { box } = world();
    const G = box.Game_Event;
    assert.deepEqual([G.touchRangeOf({}), G.touchRangeOf({ rrTouchRange: 4 }), G.touchRangeOf({ rrTouchRange: 500 }), G.touchRangeOf({ rrTouchRange: -1 })], [0, 4, 99, 0]);
    assert.deepEqual([G.touchRangeOf({ trigger: 5, rrProximity: 5 }), G.touchRangeOf({ trigger: 5 })], [5, 3]);
    const map = runtimeSource('reactor_objects_map.js');
    assert.match(map, /if \(this\._trigger === 5\) this\._trigger = 1;/);
    const editor = fs.readFileSync(path.join(__dirname, '../src/event/EventPageEditor.js'), 'utf8');
    assert.doesNotMatch(editor, /event\.proximity/, 'no Proximity trigger');
    assert.match(editor, /class="trigger-range-tiles"/);
    assert.match(editor, /if \(!ranged\) delete page\.rrTouchRange;/);
});
