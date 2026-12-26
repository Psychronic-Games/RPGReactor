'use strict';
// Fixed wings (a type's `flight.fixedWing`; the plane kind): it rolls on its wheels, leaves the ground at its takeoff
// speed with the nose pulled up, falls nose down when slower than its stall speed until it is fast enough again, and
// lands where it comes down gently and level. A pilot on the Ally side flies for the player.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { driveWorld, floor } = require('./helpers/vehicles-drive-world.cjs');
const { boardWorld, bike, BIKE_MODEL } = require('./helpers/vehicles-board-world.cjs');

const PLANE = { kind: 'plane', handling: { speed: 40 }, flight: { takeoffSpeed: 20, stallSpeed: 14, ceiling: 200 } };
const plane = () => { const w = driveWorld(Object.assign(floor({ width: 400, height: 400 }), { at: [200, 390], yaw: 0, type: PLANE })); w.Input._pollGamepads = () => {}; w.run(2); return w; };
const keys = (w, held) => { for (const k of ['up', 'down', 'left', 'right', 'jump', 'shift', 'control']) w.keys[k] = !!held[k]; };
const fly = (w, values) => Object.assign(w.drive(), { air: 1, fly: 1, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, sink: 0, wp: 0, wy: 0, wr: 0 }, values);

test('it does not rise standing still: it takes off once it has rolled to its takeoff speed and the nose is pulled up', () => {
    const w = plane(), d = w.drive();
    keys(w, { jump: true }); w.run(120);
    assert.ok(!d.air && d.alt < 0.05 && d.v === 0, 'Jump alone does nothing: ' + d.alt);
    keys(w, { up: true, jump: true });
    let rolled = 0;
    while (!d.air && rolled++ < 900) w.run(1);
    assert.ok(d.air && d.v >= 20 && d.v < 23, 'off the ground at its takeoff speed: ' + d.v);
    w.run(60);
    assert.ok(d.alt > 2 && d.fy > 0.1, 'climbing: ' + d.alt);
});

test('slower than its stall speed it drops its nose and falls, and flies again once a dive gives it its speed back', () => {
    const w = plane(), d = fly(w, { alt: 90, v: 15, thr: 0 });
    keys(w, {}); w.run(120);
    assert.equal(d.warn, 2, 'stalled');
    assert.ok(d.fy < -0.2 && d.alt < 90, 'nose down, falling: ' + d.fy + ' ' + d.alt);
    let ticks = 0;
    keys(w, { up: true }); while (d.warn === 2 && ticks++ < 600) w.run(1);
    assert.ok(d.v >= 14 && d.alt > 40, 'its speed back with height to spare: ' + d.v + ' at ' + d.alt);
    keys(w, { shift: true, down: true }); w.run(90);
    assert.ok(d.fy > 0 && d.alt > 20, 'pulled out of the dive: ' + d.alt);
});

test('a gentle, level touch is a landing it rolls out from; a dive into the ground is a crash that says how hard', () => {
    const w = plane(), hits = [];
    w.ReactorVehicles.Drive.crashed = (event, speed) => hits.push(speed);
    const d = fly(w, { alt: 3, v: 18, thr: 0.45, fy: -0.09 });
    keys(w, {}); let ticks = 0; while (d.air && ticks++ < 400) w.run(1);
    assert.ok(!d.air && d.v > 10 && !hits.length, 'down and rolling: ' + d.v);
    keys(w, { down: true }); w.run(300); keys(w, {});
    assert.ok(Math.abs(d.v) <= 2, 'braked: ' + d.v);
    fly(w, { alt: 12, v: 35, thr: 1, fy: -0.7, fz: -0.71 }); w.run(60);
    assert.equal(hits.length, 1); assert.ok(hits[0] > 0.7, 'a share of its top speed: ' + hits[0]);
    assert.equal(d.v, 0);
});

test('the numbers are the type\'s own, never over its top speed, and only the plane has them unasked', () => {
    const { ReactorVehicles, Reactor3D } = plane(), V = Reactor3D.Vehicles;
    assert.ok(ReactorVehicles);
    const made = V.typeOf({ kind: 'plane', handling: { speed: 30 }, flight: { takeoffSpeed: 55 } }).flight;
    assert.deepEqual([made.fixedWing, made.takeoffSpeed, made.stallSpeed], [true, 30, 11]);
    assert.equal(V.typeOf({ kind: 'shuttle' }).flight.fixedWing, false);
    assert.equal(V.typeOf({ kind: 'plane', flight: { fixedWing: false } }).flight.fixedWing, false);
});

test('a battle in the air of two teams: the wingman takes off for it, hunts the enemy, and their shots spare their own side', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_vehicles_combat.js'), 'utf8');
    const type = id => ({ id, name: 'Jet ' + id, kind: 'plane', classId: 1, handling: { speed: 40 }, flight: { takeoffSpeed: 20, stallSpeed: 14 }, model: { name: BIKE_MODEL, file: 'test-bike', size: 9 } });
    const w = boardWorld({ width: 400, height: 400, action: true, types: [null, type(1), type(2)],
        vehicles: [bike(31, 200, 300, { type: 1, yaw: 0 }), bike(32, 200, 120, { type: 2, yaw: 180 }, { rrUnit: { team: 'enemy', record: 'enemy', id: 1 } }), bike(33, 220, 300, { type: 1, yaw: 0 }, { rrUnit: { team: 'ally', record: 'enemy', id: 1 } })],
        prepare(map, ctx) { vm.runInContext(source, ctx, { filename: 'reactor_vehicles_combat.js' }); } });
    vm.runInContext('Math.random = () => 0.5;', w);
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.stand(202, 300, 4); assert.equal(w.board(31), true); w.run(2);
    const C = w.ReactorVehicles.Combat, pilot = id => w.vehicle(id)._rrPilot;
    C.WAKE = 1; w.run(5);
    assert.equal(pilot(33).mode, 0, 'no battle: the wingman stays where it is');
    assert.ok(w.$gameFight.start({ mode: 'action', canLose: true }) > 0); w.run(5);
    assert.equal(pilot(33).roll, 1, 'it rolls first'); assert.ok(pilot(33).alt < 0.1);
    w.run(600);
    assert.equal(pilot(33).roll, 0, 'and is in the air: ' + pilot(33).alt);
    const craft = id => C.crafts().find(c => c.event === w.vehicle(id));
    assert.equal(craft(33).foe, craft(32), 'it hunts the enemy'); assert.equal(craft(32).foe, craft(33), 'who hunts it, the player being on the ground');
    // A bolt of the wingman's through the player's craft goes on.
    const hp = craft(31).battler.hp; for (let t = 0; t < 40 && !C.last.fired; t++) w.run(120);
    assert.equal(craft(31).battler.hp, hp, 'nobody shot at the craft on the ground');
    assert.ok(C.last.fired > 0, 'the two fought');
});
