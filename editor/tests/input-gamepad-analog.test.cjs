'use strict';
// A pad's sticks and triggers as values (reactor_core_io.js `Input.padAnalog`): a free-flying vehicle steers by
// how far a stick is pushed and opens its throttle by how far a trigger is pulled.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const slice = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to));

function input() {
    const io = runtimeSource('reactor_core_io.js');
    const box = {};
    vm.runInNewContext('const Input = {}; this.Input = Input;' + slice(io, 'Input._updateGamepadState = function(gamepad) {', '\nInput._updateDirection = function'), box);
    box.Input._gamepadStates = [];
    return box.Input;
}
const pad = (index, axes, lt, rt) => ({ index, axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: false, value: i === 6 ? lt : i === 7 ? rt : 0 })) });

test('a stick past its dead zone reads from 0 at the zone to 1 pushed full, and a trigger as far as it is pulled', () => {
    const Input = input(), a = Input.padAnalog;
    Input._updateGamepadState(pad(0, [0.1, -1, 0.575, 0.15], 0, 0.5));
    assert.equal(a.lx, 0, 'inside the dead zone');
    assert.equal(a.ly, -1, 'pushed full forward');
    assert.ok(Math.abs(a.rx - 0.5) < 1e-9, 'half way past the zone: ' + a.rx);
    assert.equal(a.ry, 0, 'at the zone');
    assert.ok(Math.abs(a.rt - (0.5 - 0.15) / 0.85) < 1e-9);
    assert.equal(a.lt, 0);
});

test('with two pads the stronger push of each counts', () => {
    const Input = input(), a = Input.padAnalog;
    Input._updateGamepadState(pad(0, [0.5, 0, 0, 0], 0, 0));
    Input._updateGamepadState(pad(1, [-1, 0, 0, 0], 0, 0));
    assert.equal(a.lx, -1);
});

test('a poll starts the values from nothing, so a pad let go or unplugged reads 0', () => {
    const io = runtimeSource('reactor_core_io.js'), poll = slice(io, 'Input._pollGamepads = function() {', '\nInput._updateGamepadState = function');
    assert.match(poll, /analog\.lx = analog\.ly = analog\.rx = analog\.ry = analog\.lt = analog\.rt = 0;/);
    assert.ok(poll.indexOf('analog.lx = analog.ly') < poll.indexOf('navigator.getGamepads()'), 'before the pads are read');
});
