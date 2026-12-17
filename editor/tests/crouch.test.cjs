'use strict';
// Crouching on 3D maps (owner, 2026-12-16: "the ability for characters to crouch too", on Ctrl as most games have it):
// the Crouch keys, the state, the speed, the model's states and the Database's settings.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(repoRoot, p), 'utf8');

function sandbox(system = {}, map3D = true) {
    const pressed = new Set(), triggered = new Set();
    const context = { console, Math, JSON, Number, Object, Array, Set, $dataSystem: system, $dataMap: { reactor3d: {} },
        Input: { keyMapper: { 13: 'ok', 32: 'ok', 17: 'control', 27: 'escape' }, gamepadMapper: { 0: 'ok', 2: 'shift' },
            isPressed: name => pressed.has(name), isTriggered: name => triggered.has(name) },
        Reactor3D: { isMap3D: () => map3D, TERRAIN_SLOPE_LIMIT: 0.75 } };
    context.window = context; context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(read('runtime/reactor_controls.js'), context);
    vm.runInContext(read('runtime/reactor_physics.js'), context);
    return Object.assign(context, { pressed, triggered });
}

test('on a 3D map Ctrl and R3 crouch, and leaving gives them back exactly', () => {
    const c = sandbox();
    c.ReactorControls.setField3D(true);
    assert.equal(c.Input.keyMapper[17], 'crouch');
    assert.equal(c.Input.gamepadMapper[11], 'crouch');
    assert.equal(c.Input.keyMapper[32], 'jump', 'Jump as before');
    c.ReactorControls.setField3D(false);
    assert.equal(c.Input.keyMapper[17], 'control', 'Ctrl does what it did');
    assert.equal(c.Input.gamepadMapper[11], undefined, 'R3 had nothing');
    assert.equal(c.Input.keyMapper[32], 'ok');
    const flat = sandbox({}, false);
    flat.ReactorControls.setField3D(true);
    assert.equal(flat.Input.keyMapper[17], 'control', 'a flat map does not crouch');
    const off = sandbox({ reactorPhysics: { crouch: false } });
    off.ReactorControls.setField3D(true);
    assert.equal(off.Input.keyMapper[17], 'control', 'crouching off: Ctrl stays itself');
    assert.equal(off.Input.keyMapper[32], 'jump');
    const own = sandbox({ reactorControls: { crouchKeys: [67], crouchButtons: [] } });
    own.ReactorControls.setField3D(true);
    assert.equal(own.Input.keyMapper[67], 'crouch', 'the project\'s own crouch key');
    assert.equal(own.Input.keyMapper[17], 'control');
});

test('a key map put in place whole keeps the crouch keys, and one written back is put back', () => {
    const c = sandbox();
    c.ReactorControls.setField3D(true);
    c.ReactorControls.relay('keys', { 13: 'ok', 17: 'control', 32: 'ok' });
    assert.equal(c.ReactorControls._saved.keys[17], 'control', 'what the new map gave is what it goes back to');
    c.Input.keyMapper[17] = 'control';
    c.$gameTemp = null;
    c.Scene_Map = function() {};
    const scene = Object.create(c.Scene_Map.prototype);
    c.ReactorControls.isField3D = () => true;
    assert.equal(c.ReactorControls.checkField3D(scene), true, 'noticed');
    assert.equal(c.Input.keyMapper[17], 'crouch', 'put back');
    c.ReactorControls.setField3D(false);
    assert.equal(c.Input.keyMapper[17], 'control');
});

test('the player crouches while Crouch is held, or from press to press, only on its feet; it walks slower and never dashes', () => {
    const c = sandbox();
    const player = { _reactorAir: 0, isInVehicle: () => false };
    c.pressed.add('crouch');
    assert.equal(c.ReactorPhysics.updateCrouch(player, true), true);
    assert.equal(c.ReactorPhysics.updateCrouch(player, false), false, 'no input (an event, a scene): it stands');
    player._reactorSwim = true;
    assert.equal(c.ReactorPhysics.updateCrouch(player, true), false, 'not in deep water');
    player._reactorSwim = false; player._reactorOnLadder = true;
    assert.equal(c.ReactorPhysics.updateCrouch(player, true), false, 'not on a ladder');
    player._reactorOnLadder = false; player._reactorAir = 1;
    assert.equal(c.ReactorPhysics.updateCrouch(player, true), false, 'not in the air (a jump stands it up)');
    player._reactorAir = 0;
    c.pressed.clear();
    assert.equal(c.ReactorPhysics.updateCrouch(player, true), false, 'let go: up');

    const t = sandbox({ reactorPhysics: { crouchToggle: true } });
    const p2 = { _reactorAir: 0, isInVehicle: () => false };
    t.triggered.add('crouch');
    assert.equal(t.ReactorPhysics.updateCrouch(p2, true), true, 'pressed: down');
    t.triggered.clear();
    assert.equal(t.ReactorPhysics.updateCrouch(p2, true), true, 'stays down');
    t.triggered.add('crouch');
    assert.equal(t.ReactorPhysics.updateCrouch(p2, true), false, 'pressed again: up');

    const physics = read('runtime/reactor_physics.js');
    assert.match(physics, /if \(this\._rrCrouch\) return Math\.max\(1, speed \+ Math\.log2\(ReactorPhysics\.settings\(\)\.crouchSpeed \/ 100\)\);/, 'at the crouched speed (50%: a step down)');
    assert.match(physics, /return !this\._reactorSwim && !this\._rrCrouch && _isDashing\.apply\(this, arguments\);/);
    assert.match(physics, /ReactorPhysics\.updateCrouch\(this, free\);/, 'read each frame in the player\'s update');
    assert.equal(c.ReactorPhysics.settings().crouchSpeed, 50);
});

test('the model crouches: Crouching still, Walking crouched moving, the motion library\'s where the model has none', () => {
    const models = read('runtime/reactor_3d_models.js');
    assert.match(models, /"riding", "crouching", "crouchWalking", "action"\]\.indexOf\(raw\.trigger\)/, 'a crouch trigger is not taken for Always');
    assert.match(models, /crouching: Reactor3D\.isCrouching\(character\),/);
    assert.match(models, /\(moving \? pick\("crouchWalking"\) \|\| pick\("crouching"\) : pick\("crouching"\)\)/);
    assert.match(read('runtime/reactor_3d_motions.js'), /\{ state: 'crouching', id: 'crouch', name: 'Crouch' \}, \{ state: 'crouchWalking', id: 'crouchWalk', name: 'Crouch Walk' \}/);
    assert.match(read('runtime/reactor_3d_effects.js'), /"climbing", "crouching", "crouchWalking", "idle"\]/, 'effects too');
});

test('the Database sets it: Crouch keys in Controls, crouching in the Physics card', () => {
    const editor = read('editor/src/database/DatabaseControlsEditor.js');
    assert.match(editor, /static DEFAULT_CROUCH_KEYS = \[17\];/);
    assert.match(editor, /static DEFAULT_CROUCH_BUTTONS = \[11\];/);
    assert.match(editor, /crouchRow\('key', controls\.crouchKeys/);
    assert.match(editor, /crouchRow\('pad', controls\.crouchButtons/);
    assert.match(editor, /class="rr-controls-crouchon"/);
    assert.match(editor, /data-field="crouchSpeed" min="10" max="100"/);
    assert.match(editor, /class="database-field-value rr-controls-crouchmode"/);
    assert.equal(JSON.stringify(read('runtime/reactor_controls.js').match(/DEFAULT_CROUCH_KEYS = (\[[^\]]*\])/)[1]), JSON.stringify('[17]'), 'the same default in the game');
});
