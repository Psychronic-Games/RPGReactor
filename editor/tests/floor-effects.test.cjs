'use strict';
// Runtime 20270101.4: on a 3D map, an animation its event puts under the characters (<animation z: 2>) lies on the
// ground inside the scene, so characters that are models stand on it. Same picture, size and place as its sprite's.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const runtime = path.resolve(__dirname, '..', '..', 'runtime');
const Reactor3D = require(path.join(runtime, 'reactor_3d.js'));
const ReactorBattleData = require(path.join(runtime, 'reactor_battle_data.js'));
const Floor = Reactor3D.FloorEffects;

const target = { _character: {}, reactor3DScreenPoint() {} };
const map = { _reactor3d: { viewport: {}, camera: {} }, isScreenAnimation: animation => animation.displayType === 2 };
const circle = { id: 1, effectName: 'Circle', displayType: 0 };

test('only an Effekseer animation asked between the ground and the characters of a 3D map lies on the floor', () => {
    assert.equal(Floor.wanted(map, circle, 2, [target]), true);
    for (const z of [null, 0, -1, 3, 4, 8]) assert.equal(Floor.wanted(map, circle, z, [target]), false, `z ${z}`);
    assert.equal(Floor.wanted({ ...map, _reactor3d: null }, circle, 2, [target]), false, 'a flat map');
    assert.equal(Floor.wanted(map, { frames: [] }, 2, [target]), false, 'a sheet animation');
    assert.equal(Floor.wanted(map, { ...circle, displayType: 2 }, 2, [target]), false, 'a screen animation');
    assert.equal(Floor.wanted(map, { ...circle, effectName: 'Circle-hdr' }, 2, [target]), false, 'an HDR animation');
    assert.equal(Floor.wanted(map, circle, 2, []), false, 'nothing to lie under');
});

test('the effect is drawn over the whole screen exactly where its sprite\'s own square would put it', () => {
    const width = 1920, height = 1080, side = height * 2, at = { x: 700, y: 800 };
    const saved = {};
    const stub = (name, value) => { saved[name] = globalThis[name]; globalThis[name] = value; };
    const own = { lie: Floor.lie, pointOf: Reactor3D.pointOf, standingPlaceFor: Reactor3D.standingPlaceFor, characterGround: Reactor3D.characterGround };
    stub('Graphics', { width, height });
    stub('$dataMap', {});
    stub('$gameMap', { tileHeight: () => 48 });
    stub('Sprite_Animation', { effekseerViewportSide: h => h * 2, effekseerProjection: (h, s, mirror) => ReactorBattleData.effekseerProjection(s, s, h, 1, mirror) });
    Object.assign(Reactor3D, { pointOf: (camera, x, stand, out) => Object.assign(out, { x: 3, y: 0, z: 4 }), standingPlaceFor: () => ({}), characterGround: () => 1 });
    Floor.lie = () => {};
    try {
        const world = { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); }, divideScalar(n) { this.x /= n; this.y /= n; this.z /= n; } };
        const sprite = { _targets: [{ _character: { _realX: 2, _reactorLift: 2 }, reactor3DScreenPoint: () => at }], _mirror: true,
            _animation: { alignBottom: true, scale: 50, offsetX: 10, offsetY: -20 }, reactor3DScale: () => 2 };
        const play = { sprite, world, floor: { projection: new Array(16).fill(0), anchor: { x: 0, y: 0 } } };
        const floor = Floor.place(play, {}, width, height);
        assert.deepEqual([world.x, world.y, world.z], [3, 3, 4], 'on the ground, at the height the event is set to');
        assert.equal(floor.unit, 48);
        const project = (m, v) => [0, 1, 3].map(row => m[row] * v[0] + m[4 + row] * v[1] + m[8 + row] * v[2] + m[12 + row]);
        const square = Sprite_Animation.effekseerProjection(height, side, true);
        const cx = at.x + 10, cy = height - (at.y - 20);
        for (const point of [[0, 0, -10], [3, -2, -7], [-4, 5, -14]]) {
            const a = project(square, point), b = project(floor.projection, point);
            assert.ok(Math.abs(cx + a[0] / a[2] * side / 2 - (b[0] / b[2] + 1) / 2 * width) < 1e-6);
            assert.ok(Math.abs(cy + a[1] / a[2] * side / 2 - (b[1] / b[2] + 1) / 2 * height) < 1e-6);
        }
        assert.equal(floor.moved, true);
        assert.equal(Floor.place(play, {}, width, height).moved, false, 'standing still, its picture is kept');
    } finally {
        Floor.lie = own.lie; delete own.lie; Object.assign(Reactor3D, own);
        for (const name of Object.keys(saved)) { if (saved[name] === undefined) delete globalThis[name]; else globalThis[name] = saved[name]; }
    }
});
