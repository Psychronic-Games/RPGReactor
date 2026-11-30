'use strict';
// What reactor_vehicles_combat.js tells a HUD (the Flight HUD, reactor_ui.js): the player's hits and kills as counts
// that only grow (`Combat.feedback`), and the ridden craft's guns (`Combat.playerGuns`: each muzzle's weapon, rounds
// left, magazine, reload done, spread), out of a battle as in one, read into one record made once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { boardWorld, bike, BIKE_MODEL } = require('./helpers/vehicles-board-world.cjs');

const combatSource = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_vehicles_combat.js'), 'utf8');
const shuttle = (id, extra) => Object.assign({ id, name: 'Shuttle ' + id, kind: 'shuttle', medium: 'air', classId: 1, flight: { height: 20 },
    handling: { speed: 30 }, model: { name: BIKE_MODEL, file: 'test-bike', size: 9 } }, extra || {});
const PLAYER = 31, ENEMY = 32;

/** The player's shuttle at (200, 300) heading north, nose on to a sleeping enemy at (200, 260) (as vehicles-combat's `dogfight`). */
function dogfight() {
    const w = boardWorld({ width: 400, height: 400, types: [null, shuttle(1), shuttle(2)],
        vehicles: [bike(PLAYER, 200, 300, { type: 1, yaw: 0 }), bike(ENEMY, 200, 260, { type: 2, yaw: 180 }, { rrUnit: { team: 'enemy', record: 'enemy', id: 1 } })],
        prepare(map, ctx) { vm.runInContext(combatSource, ctx, { filename: 'reactor_vehicles_combat.js' }); ctx.ReactorVehicles.Combat.WAKE = 1; } });
    vm.runInContext('Math.random = () => 0.5;', w);
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.stand(202, 300, 4);
    assert.equal(w.board(PLAYER), true, 'aboard');
    w.run(2);
    w.C = w.ReactorVehicles.Combat;
    w.craft = id => w.C.crafts().find(c => c.event === w.vehicle(id));
    w.pad = values => { w.Input.padAnalog = Object.assign({ lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 }, values || {}); };
    w.pad();
    return w;
}

test('a hit and a kill by the player\'s bolts are counted for a HUD, outside a battle', () => {
    const w = dogfight();
    assert.deepEqual({ ...w.C.feedback }, { hits: 0, kills: 0 });
    w.pad({ rt: 1 }); w.run(1); w.pad({ rt: 0 }); w.run(40);
    assert.deepEqual({ ...w.C.feedback }, { hits: 1, kills: 0 }, 'one bolt, one hit');
    // (Shot at, the enemy wakes and flies off: its last HP is taken by a first bolt in another world.)
    const k = dogfight();
    k.craft(ENEMY).battler.setHp(1);
    k.pad({ rt: 1 }); k.run(1); k.pad({ rt: 0 }); k.run(40);
    assert.deepEqual({ ...k.C.feedback }, { hits: 1, kills: 1 }, 'its last HP: a kill');
});

test('the ridden craft\'s guns: each muzzle\'s rounds left and its reload done, read into one record', () => {
    const w = dogfight();
    const view = w.C.newGunsView(), same = w.C.playerGuns(view);
    assert.equal(same, view, 'filled in place');
    assert.equal(view.n, 2, 'two muzzles at the nose');
    assert.deepEqual([view.on[0], view.on[1], view.magazine[0], view.left[0], view.reload[0], view.firing], [1, 1, 0, 0, 0, false], 'no weapon: the defaults, no magazine');
    // A magazine of 3 and a reload of 30 ticks on each gun (as a weapon's card gives them).
    const craft = w.craft(PLAYER);
    for (let i = 0; i < 2; i++) Object.assign(craft.gunsBy[i], { magazine: 3, reload: 30 });
    w.C.playerGuns(view);
    assert.deepEqual([view.left[0], view.left[1]], [3, 3]);
    w.pad({ rt: 1 });
    let reloading = -1;
    for (let t = 0; t < 120 && reloading < 0; t++) { w.run(1); w.C.playerGuns(view); if (view.reload[0] > 0 || view.reload[1] > 0) reloading = t; }
    assert.ok(reloading >= 0, 'a gun ran dry and reloads');
    assert.equal(view.firing, true);
    const gun = view.reload[0] > 0 ? 0 : 1, start = view.reload[gun];
    assert.equal(view.left[gun], 0, 'reloading: no round left');
    w.pad({ rt: 0 });
    w.run(10); w.C.playerGuns(view);
    assert.ok(view.reload[gun] > start && view.reload[gun] < 1, 'the reload goes on: ' + start + ' to ' + view.reload[gun]);
    w.run(40); w.C.playerGuns(view);
    assert.deepEqual([view.reload[gun], view.left[gun]], [0, 3], 'reloaded: a full magazine');
});
