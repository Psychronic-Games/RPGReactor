'use strict';
// The number and operator keys RPG Maker 2003's Key Input reads (runtime/reactor_objects_legacy.js, `rrDigit0`-`9`,
// `rrPlus` ...) are kept apart from Input's own state: in `_currentState` the second name a key turned on was the
// newest button of its frame, and Input.isTriggered of the game's own name for it never came true. Hendrix Action
// Combat MZ's '9' (its debug view) and '1' to '3' (its skill slots) did nothing under Reactor.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const runtime = path.join(__dirname, '..', '..', 'runtime');

/** The runtime's own Input (reactor_core_io.js) and the legacy file over it, on stand-ins for the game classes. */
function world() {
    const ctx = vm.createContext({ console, document: { addEventListener() {} }, window: { addEventListener() {} }, navigator: { getGamepads: () => [] } });
    const io = fs.readFileSync(path.join(runtime, 'reactor_core_io.js'), 'utf8');
    const start = io.indexOf('function Input()'), end = io.indexOf('function TouchInput()');
    vm.runInContext(io.slice(start, end), ctx, { filename: 'reactor_core_io.js' });
    vm.runInContext(['Game_CharacterBase', 'Game_Interpreter', 'Game_Character', 'Game_Event', 'Game_Map', 'Game_Player', 'Game_Actor', 'Game_Variables']
        .map(name => `function ${name}() {}`).join('\n') + '\nSceneManager = {}; ColorManager = {}; FontManager = {};', ctx);
    vm.runInContext(fs.readFileSync(path.join(runtime, 'reactor_objects_legacy.js'), 'utf8'), ctx, { filename: 'reactor_objects_legacy.js' });
    vm.runInContext('Input.initialize();', ctx);
    return ctx;
}

test('a number key a plugin maps is triggered once; the old Key Input still reads it as a number key', () => {
    const w = world();
    const Input = w.Input;
    Input.clear();
    Input.keyMapper[57] = '9';
    const frame = () => Input.update();
    Input._onKeyDown({ keyCode: 57, preventDefault() {} });
    frame();
    assert.equal(Input.isTriggered('9'), true, 'the plugin\'s own name is the newest button');
    assert.deepEqual(Object.keys(Input._currentState).filter(k => Input._currentState[k]), ['9'], 'nothing of Reactor\'s own beside it');
    const interpreter = new w.Game_Interpreter();
    assert.equal(interpreter.rrKeyInputCheck([10], false), 19, 'Key Input: 9 is code 19, pressed this frame');
    frame();
    assert.equal(Input.isTriggered('9'), false);
    assert.equal(interpreter.rrKeyInputCheck([10], false), 0, 'pressed once');
    assert.equal(interpreter.rrKeyInputCheck([10], true), 19, 'held');
    Input._onKeyUp({ keyCode: 57 });
    frame();
    assert.equal(interpreter.rrKeyInputCheck([10], true), 0);
    Input._onKeyDown({ keyCode: 107, preventDefault() {} });
    frame();
    assert.equal(interpreter.rrKeyInputCheck([20], false), 20, 'the keypad + is code 20');
    Input.clear();
    assert.equal(interpreter.rrKeyInputCheck([20], true), 0, 'cleared with Input');
});
