'use strict';
// Runtime 20261228.4: where another battle engine runs the actions (VisuMZ_1_BattleCore), the battlers it moves on
// the flat screen walk there on a battle room's floor. They struck from their places before.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../runtime/reactor_battle_presentation.js'), 'utf8');

/** A room seen from a height: `camera.x` tiles to the side, floor `horizon` pixels down the screen at its far end. */
function battle({ scripts = ['VisuMZ_1_BattleCore'], settings = {}, base = {} } = {}) {
    const warned = [];
    const context = vm.createContext({
        console: { warn: (...args) => warned.push(args.join(' ')) }, PluginManager: { _scripts: scripts }, DataManager: {}, Scene_Boot: function() {}, Scene_Battle: function() {},
        ReactorBattleData: { empty: () => Object.assign({ version: 1 }, base) }, BattleManager: {},
        PIXI: { Point: class { constructor(x, y) { this.x = x; this.y = y; } } }
    });
    vm.runInContext(source, context);
    const camera = { x: 0 }, HORIZON = 100;
    const room = {
        settings, map: { width: 30, height: 20 }, camera,
        project: p => ({ x: (p.x - camera.x) * 40, y: HORIZON + p.y * 20 - (p.z || 0) * 40 }),
        pick: (x, y) => y < HORIZON ? null : { x: x / 40 + camera.x, y: (y - HORIZON) / 20, z: 0 }
    };
    context.BattleManager._spriteset = { _reactorRoom: room };
    const P = context.ReactorBattlePresentation;
    const sprite = { _reactorRoomPosition: { x: 20, y: 10, z: 0, facing: -90, layer: 1 }, _offsetX: 0, _offsetY: 0, _targetOffsetX: 0, _targetOffsetY: 0, _movementDuration: 0 };
    /** Sprite_Battler.startMove and updateMove, with what the room does in an update. */
    const move = (x, y, duration) => { Object.assign(sprite, { _targetOffsetX: x, _targetOffsetY: y, _movementDuration: duration }); if (!duration) { sprite._offsetX = x; sprite._offsetY = y; } };
    const step = () => {
        const d = sprite._movementDuration;
        if (d > 0) { sprite._offsetX = (sprite._offsetX * (d - 1) + sprite._targetOffsetX) / d; sprite._offsetY = (sprite._offsetY * (d - 1) + sprite._targetOffsetY) / d; sprite._movementDuration--; }
        return P.walkInRoom(sprite, room);
    };
    return { P, room, sprite, camera, move, step, warned };
}
const near = (actual, x, y, message) => assert.ok(Math.abs(actual.x - x) < 1e-6 && Math.abs(actual.y - y) < 1e-6, `${message}: ${actual.x}, ${actual.y}`);

test('a battler walks on the floor to where its flat sprite goes, and back to its own place', () => {
    const { P, sprite, move, step } = battle();
    assert.equal(step(), sprite._reactorRoomPosition, 'at rest it stands in its place');
    move(-400, -60, 10);
    let last = 20;
    for (let i = 0; i < 10; i++) { const at = step(); assert.ok(at.x < last, 'nearer at every update'); last = at.x; }
    near(step(), 10, 7, 'beside the enemy');
    assert.equal(sprite._reactorRoomPosition.x, 20, 'its own place is kept');
    const screen = P.roomScreenPosition(sprite);
    assert.deepEqual([Math.round(screen.x), Math.round(screen.y)], [400, 240], 'numbers and animations follow it');
    assert.equal(step().facing, -90);
    move(0, 0, 10);
    for (let i = 0; i < 10; i++) step();
    assert.equal(step(), sprite._reactorRoomPosition);
    assert.equal(sprite._reactorRoomWalk, null);
});

test('a second move goes on from where the first one was', () => {
    const { move, step } = battle();
    move(-400, 0, 10);
    for (let i = 0; i < 5; i++) step();
    const half = step().x;
    move(-200, 60, 5);
    const next = step();
    assert.ok(Math.abs(next.x - half) < 1.5, `no jump: ${half} to ${next.x}`);
    for (let i = 0; i < 5; i++) step();
    near(step(), 15, 13, 'at the second move\'s end');
});

test('a camera that moves on the way does not carry the battler along', () => {
    const { camera, move, step } = battle();
    move(-400, 0, 10);
    for (let i = 0; i < 10; i++) { step(); camera.x += .7; }
    near(step(), 10, 10, 'where the move was sent');
});

test('put somewhere at once, above the floor\'s far end, or past a wall, it stays on the map\'s floor', () => {
    const { move, step } = battle();
    move(-120, 0, 0); near(step(), 17, 10, 'at once');
    move(0, -900, 4); for (let i = 0; i < 5; i++) step();
    const far = step(); assert.ok(far.y >= 0 && far.y < 10, 'as far as the floor goes: ' + far.y);
    move(4000, 0, 0); near(step(), 29, 10, 'at the wall');
});

test('a jump and a float lift it', () => {
    const { sprite, step } = battle();
    sprite._battler = { isBattlerGrounded: () => false }; sprite._jumpHeight = 60; sprite._floatHeight = 20;
    assert.equal(step().z, 2);
    sprite._battler.isBattlerGrounded = () => true;
    assert.equal(step(), sprite._reactorRoomPosition);
});

test('Reactor\'s own battles are as they were, and `battlerMoves` switches it either way', () => {
    const walked = options => { const { sprite, move, step } = battle(options); move(-400, 0, 0); return step() !== sprite._reactorRoomPosition; };
    assert.equal(walked({ scripts: ['Other'] }), false);
    assert.equal(walked(), true);
    assert.equal(walked({ settings: { battlerMoves: false } }), false);
    assert.equal(walked({ base: { battlerMoves: false } }), false);
    assert.equal(walked({ base: { battlerMoves: false }, settings: { battlerMoves: true } }), true);
    assert.equal(walked({ scripts: [], settings: { battlerMoves: true } }), true);
});
