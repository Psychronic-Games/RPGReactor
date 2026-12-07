'use strict';
// The battles and vehicles audit of 2026-12-03 (docs/AUDIT-2026-12-03-BATTLES.md), the decisions about flying craft,
// on the ride's own file (runtime/reactor_vehicles_drive.js) in the driving world of vehicles-drive.test.cjs:
//   13  with the controls off a craft in free flight is held straight and level; the aim cursor is not carried
//       into a state the tick has not met; a transfer's facing is its heading, with the throttle closed, and a
//       border crossing keeps its nose, speed and throttle;
//   14  one body test for both flying paths: the whole rectangle, the inside of it where it comes down, what is
//       over it where it rises, its length along its model's front, and an eased return to its ceiling;
//   15  one landing rule for a press to get off and a descent by hand, said once when refused;
//   18  Brake and Step fly and ride as they are written.
const test = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld, floor, DEG } = require('./helpers/vehicles-drive-world.cjs');
const { boardWorld, bike, motorcycle } = require('./helpers/vehicles-board-world.cjs');

const SHUTTLE = { kind: 'shuttle', medium: 'air', flight: { height: 20 } };
const AIRSHIP = { kind: 'airship', medium: 'air', flight: { height: 8 } };
const copy = value => JSON.parse(JSON.stringify(value));
const fly = (extra) => {
    const w = driveWorld(Object.assign(floor({ width: 400, height: 400 }), { at: [200, 200], yaw: 0, type: SHUTTLE }, extra || {}));
    w.Input._pollGamepads = () => {};
    // What the ride asks of the world's own file (runtime/reactor_vehicles.js), which this world does not load:
    // the speed under which a vehicle is slow enough to leave, and the tiles a flying type may be over (all).
    if (!w.loadedWorld) { w.ReactorVehicles.SLOW = 1; w.ReactorVehicles.surfacePassable = (type, x, y) => w.$gameMap.isValid(x, y); }
    return w;
};
const keys = (w, held) => { for (const k of ['up', 'down', 'left', 'right', 'jump', 'shift', 'control']) w.keys[k] = !!held[k]; };
const turned = (from, to) => ((to - from + 540) % 360) - 180;
/** A craft's body as its model's outline would give it: half its length and half its width, in tiles. */
const body = (w, length, width) => { const e = w.vehicle(); e._rrBodyL = length; e._rrBodyW = width; };
/** Up with Jump, then W to speed, then hands off. */
function cruise(w, height) {
    keys(w, { jump: true }); w.run(Math.ceil(height / 6 * 60));
    keys(w, { up: true }); w.run(150);
    keys(w, {}); w.run(30);
}
/** How often the ground's height is read in each of `ticks` ticks. */
function reads(w, ticks) {
    const R = w.Reactor3D, real = R.groundHeightAt, per = [];
    let n = 0;
    R.groundHeightAt = function() { n++; return real.apply(this, arguments); };
    try { for (let t = 0; t < ticks; t++) { n = 0; w.run(1); per.push(n); } } finally { R.groundHeightAt = real; }
    return per;
}

//-----------------------------------------------------------------------------
// 13 A flying craft and events

test('13: with the controls off a craft in free flight holds its heading and its height, the cursor left off its middle, and nothing swings it when they come back', () => {
    const w = fly();
    cruise(w, 30);
    const d = w.drive(), aim = w.Drive.aim, yaw0 = w.where().yaw, alt0 = d.alt;
    assert.ok(d.thr > 0.9 && d.v > 15, 'flying at speed: ' + d.v);
    aim.x = 0.8; aim.y = -0.5;
    let most = 0;
    for (let t = 0; t < 120; t++) {
        w.Drive.tick(false);
        most = Math.max(most, Math.abs(turned(yaw0, w.where().yaw)));
        assert.ok(Math.abs(d.alt - alt0) < 0.25, 'tick ' + t + ': its height holds: ' + alt0 + ' to ' + d.alt);
    }
    assert.ok(most < 0.5, 'its heading holds: ' + most + ' degrees');
    assert.ok(Math.abs(d.pitch) < 0.01 && Math.abs(d.roll) < 0.01, 'level: ' + d.pitch + ', ' + d.roll);
    assert.equal(aim.x, 0, 'the cursor is back in its middle');
    assert.equal(aim.y, 0);
    assert.equal(d.thr, 0, 'the throttle eased shut');
    assert.ok(d.v < 15, 'and it slows toward a hover: ' + d.v);
    assert.ok(d.air > 0, 'still in the air');
    // The controls come back: nothing turns it.
    const yaw1 = w.where().yaw;
    w.run(30);
    assert.ok(Math.abs(turned(yaw1, w.where().yaw)) < 0.5, 'no swing: ' + turned(yaw1, w.where().yaw));
    assert.ok(Math.abs(d.wy) < 1e-3, 'no turn asked: ' + d.wy);
    // Left long enough, it hangs where it is, at its height.
    for (let t = 0; t < 600; t++) w.Drive.tick(false);
    assert.ok(Math.abs(d.v) < 0.01, 'hovering: ' + d.v);
    assert.ok(Math.abs(d.alt - alt0) < 0.25, 'at its height: ' + d.alt);
});

test('13: nose up or banked when the controls go off, it comes level and does not climb away or dive', () => {
    const w = fly();
    cruise(w, 30);
    const d = w.drive();
    w.Drive.aim.y = -1;                           // the nose up
    keys(w, { up: true }); w.run(40);
    assert.ok(d.fy > 0.3, 'climbing: ' + d.fy);
    keys(w, { up: true, right: true }); w.run(15); keys(w, {});
    assert.ok(Math.abs(d.roll) > 0.3, 'banked: ' + d.roll);
    for (let t = 0; t < 240; t++) w.Drive.tick(false);
    assert.ok(Math.abs(d.fy) < 0.02, 'the nose on the horizon: ' + d.fy);
    assert.ok(Math.abs(d.roll) < 0.05 && d.uy > 0.99, 'and level: ' + d.roll);
    const alt = d.alt;
    for (let t = 0; t < 120; t++) w.Drive.tick(false);
    assert.ok(Math.abs(d.alt - alt) < 0.1, 'holding its height: ' + alt + ' to ' + d.alt);
});

test('13: a press to get off still closes the throttle and brings it down with the controls on', () => {
    const w = fly();
    cruise(w, 6);
    const d = w.drive();
    d.leave = 'ok';
    w.run(600, () => !d.air);
    assert.ok(!d.air && d.alt < 0.05, 'down on the ground: ' + d.alt);
});

test('13: the aim cursor is the middle again when the tick meets a state it has not seen (a loaded save)', () => {
    const w = fly();
    cruise(w, 20);
    const aim = w.Drive.aim, p = w.$gamePlayer;
    aim.x = 0.7; aim.y = 0.3;
    // A save made in flight, loaded: the same numbers in another object.
    p._rrDrive = copy(p._rrDrive);
    assert.equal(p._rrDrive.fly, 1, 'saved in flight');
    const yaw0 = w.where().yaw;
    w.run(1);
    assert.deepEqual([aim.x, aim.y], [0, 0]);
    w.run(30);
    assert.ok(Math.abs(turned(yaw0, w.where().yaw)) < 0.5, 'and it flies on straight: ' + turned(yaw0, w.where().yaw));
    assert.equal(p._rrDrive.fly, 1, 'still flying');
    // A new ride begins with it in the middle too.
    aim.x = -0.4;
    w.Drive.board(w.vehicle());
    assert.equal(aim.x, 0);
});

test('13: a transfer on the same map gives a craft in free flight its facing, level, with the throttle closed', () => {
    const w = fly();
    cruise(w, 20);
    const p = w.$gamePlayer, d = w.drive();
    w.Drive.aim.x = 0.6;
    keys(w, { up: true }); w.run(30); keys(w, {});
    assert.ok(d.thr > 0.9 && Math.abs(d.roll) > 0.05, 'turning at open throttle');
    p.reserveTransfer(w.$gameMap.mapId(), 120, 120, 6, 0);
    p.performTransfer();
    assert.equal(d.thr, 0, 'the throttle closed');
    assert.equal(d.v, 0, 'at a standstill');
    assert.ok(Math.abs(d.fx - 1) < 1e-9 && Math.abs(d.fy) < 1e-9 && Math.abs(d.fz) < 1e-9, 'its nose east: ' + [d.fx, d.fy, d.fz]);
    assert.ok(Math.abs(d.uy - 1) < 1e-9, 'level');
    for (let t = 0; t < 120; t++) w.Drive.tick(false);    // the rest of the event
    assert.ok(Math.abs(turned(90, w.where().yaw)) < 0.01, 'facing east as the transfer says: ' + w.where().yaw);
    assert.ok(Math.hypot(p._realX - 120, p._realY - 120) < 0.01, 'and it has not flown away: ' + p._realX + ', ' + p._realY);
    assert.equal(d.thr, 0);
    // With no facing given it keeps its heading, and comes level with the throttle closed all the same.
    keys(w, { jump: true }); w.run(60); keys(w, { up: true }); w.run(60); keys(w, {});
    p.reserveTransfer(w.$gameMap.mapId(), 150, 150, 0, 0);
    p.performTransfer();
    w.run(5);
    assert.ok(Math.abs(turned(90, w.where().yaw)) < 0.01, 'still east: ' + w.where().yaw);
    assert.equal(d.thr, 0);
});

test('13: a route\'s turn command turns a craft in free flight', () => {
    const w = fly();
    keys(w, { jump: true }); w.run(40); keys(w, {});
    const p = w.$gamePlayer, d = w.drive();
    assert.equal(d.fly, 1);
    p.forceMoveRoute({ list: [{ code: 18, parameters: [] }, { code: 0 }], repeat: false, skippable: false, wait: false });   // Turn Right (east)
    w.run(10);
    assert.ok(Math.abs(turned(90, w.where().yaw)) < 0.01, 'east: ' + w.where().yaw);
    assert.ok(d.air > 0 && d.alt > 3, 'where it hung: ' + d.alt);
});

test('13: Transfer Player to another map lands a craft in free flight on the facing given, throttle closed; a border crossing keeps its nose, speed and throttle', () => {
    const make = () => {
        const w = boardWorld({ width: 60, height: 30, vehicles: [bike(31, 10, 10, { yaw: 0 })], types: [null, motorcycle({ kind: 'shuttle', medium: 'air', flight: { height: 5 } })] });
        w.stand(10, 11, 8);
        assert.equal(w.V.getOn(31, { instant: true }), true);
        // In flight, banked a little and nose up, at open throttle.
        const d = w.$gamePlayer._rrDrive, n = Math.hypot(0.2, 0.3, 1);
        Object.assign(d, { fly: 1, fx: 0.2 / n, fy: 0.3 / n, fz: -1 / n, ux: 0, uy: 1, uz: 0.3, thr: 0.8, v: 14 });
        return w;
    };
    // An event's transfer.
    const a = make(), away = copy(a.$dataMap);
    a.$gamePlayer.reserveTransfer(2, 20, 10, 6, 0);
    a.$dataMap = copy(away);
    a.$gamePlayer.performTransfer();
    a.V.resume();
    assert.ok(a.V.ridden(), 'still aboard');
    const da = a.$gamePlayer._rrDrive;
    assert.equal(da.thr, 0, 'the throttle closed');
    assert.equal(da.v, 0);
    assert.ok(Math.abs(da.fx - 1) < 1e-9 && Math.abs(da.fy) < 1e-9, 'its nose east, level: ' + [da.fx, da.fy, da.fz]);
    assert.ok(Math.abs(da.yaw - 90 * DEG) < 1e-9);
    // Flown over a border into the map built past it.
    const b = make(), db0 = b.$gamePlayer._rrDrive, nose = [db0.fx, db0.fy, db0.fz];
    Object.assign(db0, { crossV: 14, crossYaw: db0.yaw, crossSteer: 0, crossFly: 9 });
    b.$gamePlayer.reserveTransfer(2, 20, 29, 8, 2);
    b.Reactor3D.Neighbors.crossing = { from: 1, to: 2, side: 'north', offset: { x: 0, z: -30 } };
    b.$dataMap = copy(away);
    b.$gamePlayer.performTransfer();
    b.V.resume();
    const db = b.$gamePlayer._rrDrive;
    assert.equal(db.fly, 1, 'flying on');
    assert.equal(db.thr, 0.8, 'its throttle as it was');
    assert.equal(db.v, 14, 'its speed');
    assert.deepEqual([db.fx, db.fy, db.fz], nose, 'its nose');
});

test('13: over a border the craft arrives as far on as the updates it waited would have taken it, on its heading', () => {
    // (Owner, 2026-12-06: the shuttle hitched at each border. The transfer waits an update, and the ride does not tick in
    // the update it is made in: two updates, half a tile at 16 tiles a second, made up on arrival.)
    const w = boardWorld({ width: 60, height: 30, vehicles: [bike(31, 10, 10, { yaw: 0 })], types: [null, motorcycle({ kind: 'shuttle', medium: 'air', flight: { height: 5 } })] });
    w.stand(10, 11, 8);
    assert.equal(w.V.getOn(31, { instant: true }), true);
    const d = w.$gamePlayer._rrDrive;
    Object.assign(d, { fly: 1, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, thr: 0.8, v: 15 });
    // (The world's own clock: Graphics.frameCount counts the game's updates.)
    w.Graphics.frameCount = 500;
    {
        const yaw = 250 * DEG;
        Object.assign(d, { crossV: 15, crossYaw: yaw, crossSteer: 0, crossFly: 9, crossAt: 498 });
        w.$gamePlayer.reserveTransfer(2, 20, 20, 4, 2);
        w.Reactor3D.Neighbors.crossing = { from: 1, to: 2, side: 'west', offset: { x: -60, z: 0 } };
        w.$dataMap = JSON.parse(JSON.stringify(w.$dataMap));
        w.$gamePlayer.performTransfer();
        const p = w.$gamePlayer, step = 15 / 60 * 2;
        assert.ok(Math.abs(p._realX - (20 + Math.sin(yaw) * step)) < 1e-9 && Math.abs(p._realY - (20 - Math.cos(yaw) * step)) < 1e-9,
            'two updates on: ' + p._realX + ', ' + p._realY);
        const event = w.V.ridden();
        assert.ok(event && Math.abs(event._realX - p._realX) < 1e-9 && Math.abs(event._realY - p._realY) < 1e-9, 'the craft with it');
        assert.equal(d.crossAt, undefined, 'and the crossing is forgotten');
    }
});

//-----------------------------------------------------------------------------
// 14 One body test for both flying paths, with height

test('14: under a camera that looks down, a wide craft stops with its side short of a tower its middle passes beside, and turns no side into it', () => {
    const tower = (x, y) => (x >= 203 && x <= 204 && y >= 186 && y <= 190 ? 30 : 0);
    const flyBy = wide => {
        const w = fly(Object.assign(floor({ width: 400, height: 400, ground: tower }), { camera: 'topDown' }));
        if (wide) body(w, 5, 3);
        w.run(5);
        assert.equal(w.drive().fly, 0, 'not free flight');
        w.Reactor3D.Camera.held.add('forward');
        w.run(240);
        w.Reactor3D.Camera.held.delete('forward');
        return w;
    };
    const narrow = flyBy(false);
    assert.ok(narrow.where().y < 180, 'a narrow body passes it: ' + narrow.where().y);
    const wide = flyBy(true);
    assert.ok(wide.where().y > 186 + 5 - 0.5, 'three tiles to each side, it stops with its nose and side short of the tower: ' + wide.where().y);
    assert.ok(Math.abs(wide.where().x - 200.5) < 1e-6);
    // Where it hangs beside a wall, a turn that would swing its nose into the wall is not made.
    const w = fly(Object.assign(floor({ width: 400, height: 400, ground: x => (x >= 204 ? 30 : 0) }), { camera: 'topDown' }));
    body(w, 5, 3);
    w.run(5);
    const yaw0 = w.drive().yaw;
    w.Reactor3D.Camera.held.add('right');           // east on the screen: it turns where it hangs toward it
    w.run(120);
    w.Reactor3D.Camera.held.delete('right');
    const yaw = turned(yaw0 / DEG, w.where().yaw);
    assert.ok(yaw < 40, 'its nose, five tiles ahead, stays out of the wall three and a half tiles to its side: turned ' + yaw);
});

test('14: lowered to the ground, a craft driven at a house stops at it and is not put on its roof', () => {
    const house = (x, y) => (y <= 190 && y >= 186 && x >= 196 && x <= 204 ? 4 : 0);
    const w = fly(Object.assign(floor({ width: 400, height: 400, ground: house }), { camera: 'topDown', type: AIRSHIP }));
    const d = w.drive();
    keys(w, { control: true }); w.run(120); keys(w, {});
    assert.ok(!d.air && d.alt === 0, 'on the ground: ' + d.alt);
    w.Reactor3D.Camera.held.add('forward');
    w.run(300);
    w.Reactor3D.Camera.held.delete('forward');
    assert.equal(d.alt, 0, 'still on the ground');
    assert.ok(w.where().y > 191, 'short of the house: ' + w.where().y);
    assert.ok(w.where().y < 196, 'having driven up to it: ' + w.where().y);
});

test('14: a craft does not set down over a one-tile obstacle under its belly, in free flight or with the camera looking down', () => {
    // A hut one tile wide and three high, a tile and a half to the right of its middle and two ahead: inside its
    // rectangle (four tiles each way by three), touching no side of it.
    const hut = (x, y) => (x === 201 && y === 198 ? 3 : 0);
    for (const camera of ['thirdPerson', 'topDown']) {
        const w = fly(Object.assign(floor({ width: 400, height: 400, ground: hut }), { camera, type: { kind: 'shuttle', medium: 'air', flight: { height: 8 } } }));
        body(w, 4, 3);
        const d = w.drive();
        keys(w, { jump: true }); w.run(camera === 'topDown' ? 5 : 80); keys(w, {});
        assert.ok(d.alt > 7, camera + ': up: ' + d.alt);
        w.Drive.noLanding = 0;
        keys(w, { control: true }); w.run(240);
        assert.ok(d.alt >= 3 - 0.75 - 0.11, camera + ': it stops over the hut: ' + d.alt);
        assert.ok(d.alt < 3, camera + ': having come down to it: ' + d.alt);
        assert.equal(w.Drive.noLanding, 1, camera + ': and the player is told');
        // Once for the press: held on, nothing more is said.
        w.Drive.noLanding = 0;
        w.run(120);
        assert.equal(w.Drive.noLanding, 0, camera + ': once for the press');
        keys(w, {}); w.run(2);
        keys(w, { control: true }); w.run(10); keys(w, {});
        assert.equal(w.Drive.noLanding, 1, camera + ': and again for the next press');
        // Beside it there is room.
        const clear = fly(Object.assign(floor({ width: 400, height: 400, ground: (x, y) => (x === 206 && y === 198 ? 3 : 0) }), { camera, type: { kind: 'shuttle', medium: 'air', flight: { height: 8 } } }));
        body(clear, 4, 3);
        keys(clear, { jump: true }); clear.run(camera === 'topDown' ? 5 : 80);
        keys(clear, { control: true }); clear.run(240); keys(clear, {});
        assert.ok(!clear.drive().air && clear.drive().alt < 0.05, camera + ': down where nothing is under it: ' + clear.drive().alt);
    }
});

test('14: a climb under something built stops with the craft\'s top under it, over its middle or over its side only', () => {
    // A slab six tiles up: over its middle, and over its right side only.
    const slabs = { middle: [], side: [] };
    for (let y = 196; y <= 204; y++) { slabs.middle.push({ kind: 'block', x: 200, y, z: 6 }); slabs.side.push({ kind: 'block', x: 202, y, z: 6 }); }
    for (const where of ['middle', 'side']) {
        for (const camera of ['thirdPerson', 'topDown']) {
            const w = fly(Object.assign(floor({ width: 400, height: 400, pieces: slabs[where] }), { camera, type: { kind: 'shuttle', medium: 'air', flight: { height: 1 } } }));
            body(w, 4, 3);
            w.run(3);
            const d = w.drive(), tall = w.Drive.shape().height;
            assert.equal(w.ReactorPhysics.ceilingAbove(w.$dataMap, slabs[where][0].x, 200, 1), 6, 'the slab\'s underside');
            keys(w, { jump: true }); w.run(240); keys(w, {});
            assert.ok(d.alt + tall <= 6 + 1e-6, where + ', ' + camera + ': its top (' + tall + ' over its keel) stays under the slab: ' + d.alt);
            assert.ok(d.alt + tall > 6 - 0.11, where + ', ' + camera + ': having risen to it: ' + d.alt);
        }
    }
    // Under the sky it rises as it did.
    const open = fly();
    keys(open, { jump: true }); open.run(120); keys(open, {});
    assert.ok(open.drive().alt > 11, 'no roof, no stop: ' + open.drive().alt);
});

test('14: a craft\'s length is along its model\'s front, also where it is wider than it is long', () => {
    const half = model => {
        const w = boardWorld({ width: 60, height: 30, model, vehicles: [bike(31, 10, 10, { yaw: 0 })], types: [null, motorcycle({ kind: 'shuttle', medium: 'air', flight: { height: 5 } })] });
        w.stand(10, 11, 8);
        assert.equal(w.V.getOn(31, { instant: true }), true);
        w.run(3);
        const e = w.V.ridden();
        return { length: e._rrBodyL, width: e._rrBodyW };
    };
    // The test model's front is its -x. Long along it, as the motorcycle is; then twice as wide as it is long.
    const long = half([3.5, 1.2, 0.8]), wide = half([1.75, 1.2, 3.5]);
    assert.ok(long.length > 1.2 && long.width < 0.8, 'long: ' + JSON.stringify(long));
    assert.ok(wide.width > 1.2 && wide.length < wide.width - 0.5, 'wider than long, its length is still along its front: ' + JSON.stringify(wide));
    assert.ok(Math.abs(wide.width - long.length) < 1e-6, 'the same side, turned: ' + wide.width + ' and ' + long.length);
});

test('14: over its ceiling, the ground gone from under it, a craft comes down to it at its climb rate', () => {
    const plateau = (x, y) => (y >= 200 ? 10 : 0);
    const w = fly(Object.assign(floor({ width: 400, height: 400, ground: plateau }), { at: [200, 215], type: { kind: 'shuttle', medium: 'air', flight: { height: 20, ceiling: 12 } } }));
    const d = w.drive();
    keys(w, { jump: true }); w.run(200);
    assert.ok(Math.abs(d.alt - 22) < 0.01, 'at its ceiling over the plateau: ' + d.alt);
    keys(w, { up: true });
    let before = d.alt, most = 0, off = false;
    for (let t = 0; t < 400; t++) {
        w.run(1);
        most = Math.max(most, before - d.alt);
        before = d.alt;
        if (w.where().y < 199) off = true;
    }
    keys(w, {});
    assert.ok(off, 'it flew off the plateau');
    assert.ok(most <= 6 / 60 + 1e-9, 'never down more than its climb rate in a tick: ' + most);
    assert.ok(Math.abs(d.alt - 12) < 0.01, 'and it is at its ceiling over the low ground: ' + d.alt);
});

test('14: the body is not measured again while nothing of it changes, and once a step while it moves', () => {
    const w = fly();
    body(w, 7.5, 4.5);                             // the Shuttle: fifteen tiles by nine
    keys(w, { jump: true }); w.run(120); keys(w, {}); w.run(30);
    // The points of its outline: 17 gaps along each side and 10 across each end; and those inside it.
    const outline = 2 * (17 + 1 + 10 - 1), inside = (17 - 1) * (10 - 1);
    assert.equal(outline, 54);
    assert.equal(inside, 144);
    const sum = list => list.reduce((a, b) => a + b, 0);
    // Hovering: measured once in twenty ticks (it was twice a tick). What else a tick reads of the ground (the
    // ground under its middle, the game's own characters) is the least any tick reads.
    const hover = reads(w, 100), rest = Math.min(...hover);
    assert.ok(rest < 20, 'a tick that measures nothing reads little: ' + rest);
    assert.equal(hover.filter(n => n > rest).length, 5, 'five measures in a hundred ticks: ' + hover.join(' '));
    assert.equal(sum(hover) - 100 * rest, 5 * outline, 'of its outline each');
    // Flying level at speed: its outline once a step of a fifth of a tile (it was once more than that a tick).
    keys(w, { up: true }); w.run(150);
    const d = w.drive(), parts = Math.ceil(d.v / 60 / 0.2);
    assert.equal(parts, 2, 'two steps a tick at ' + d.v);
    const moving = reads(w, 50);
    keys(w, {});
    assert.ok(moving.every(n => n >= parts * outline && n <= parts * outline + rest + parts), 'two outlines a tick: ' + moving.join(' '));
    // Coming down where it hangs, the inside of it too, once a tick.
    d.thr = 0; w.run(300);
    assert.ok(Math.abs(d.v) < 0.01, 'hovering again: ' + d.v);
    keys(w, { control: true });
    w.run(2);
    const down = reads(w, 20);
    keys(w, {});
    assert.ok(down.every(n => n >= outline + inside && n <= outline + inside + rest + 1), 'one whole measure a tick: ' + down.join(' '));
});

//-----------------------------------------------------------------------------
// 15 "Get off" in the air

/** The press to get off, kept: answers what became of it within `ticks`. */
function getOff(w, ticks) {
    const d = w.drive();
    w.Drive.noLanding = 0;
    d.leave = 'ok';
    let told = 0;
    for (let t = 0; t < ticks; t++) {
        w.run(1);
        if (w.Drive.noLanding) { told++; w.Drive.noLanding = 0; }
        if (!d.air) break;
    }
    return { landed: !d.air, kept: d.leave === 'ok', told, alt: d.alt };
}
/** Flown down by hand: the same answers. */
function comeDown(w, ticks) {
    const d = w.drive();
    w.Drive.noLanding = 0;
    keys(w, { control: true });
    let told = 0;
    for (let t = 0; t < ticks; t++) {
        w.run(1);
        if (w.Drive.noLanding) { told++; w.Drive.noLanding = 0; }
        if (!d.air) break;
    }
    keys(w, {});
    return { landed: !d.air, told, alt: d.alt };
}

test('15: a Reactor craft lands where its body can rest, by the press to get off and by hand alike, whatever the tile\'s airship flag', () => {
    const hut = (x, y) => (x === 201 && y === 198 ? 3 : 0);
    for (const camera of ['thirdPerson', 'topDown']) {
        const make = (ground) => {
            const w = fly(Object.assign(floor({ width: 400, height: 400, ground }), { camera, type: { kind: 'shuttle', medium: 'air', flight: { height: 8 } } }));
            body(w, 4, 3);
            // No tile of this map lets an airship land: a Reactor craft does not ask.
            w.$gameMap.isAirshipLandOk = () => false;
            keys(w, { jump: true }); w.run(camera === 'topDown' ? 5 : 80); keys(w, {});
            assert.ok(w.drive().alt > 7, camera + ': up');
            return w;
        };
        // Open ground: both land.
        const press = getOff(make(null), 400), hand = comeDown(make(null), 400);
        assert.ok(press.landed && press.told === 0, camera + ': the press lands it: ' + JSON.stringify(press));
        assert.ok(hand.landed && hand.told === 0, camera + ': and so does the key: ' + JSON.stringify(hand));
        // A hut under its belly: neither lands, and each is said once.
        const over = make(hut), refused = getOff(over, 400);
        assert.ok(!refused.landed && !refused.kept, camera + ': the press is refused and let go: ' + JSON.stringify(refused));
        assert.equal(refused.told, 1, camera + ': said once');
        assert.ok(refused.alt > 7, camera + ': it stays up: ' + refused.alt);
        const byHand = comeDown(make(hut), 400);
        assert.ok(!byHand.landed && byHand.told === 1, camera + ': by hand it does not set down there either, said once: ' + JSON.stringify(byHand));
        // The same press again is asked, and said, again.
        assert.equal(getOff(over, 200).told, 1, camera + ': a new press is a new answer');
    }
});

test('15: the airship kind keeps RPG Maker\'s rule: it lands, by the press and by hand, only where the tile lets an airship land', () => {
    for (const free of [false, true]) {
        const make = (ok) => {
            const w = fly({ camera: free ? 'thirdPerson' : 'topDown', type: { kind: 'airship', medium: 'air', flight: { height: 8, free } } });
            w.$gameMap.isAirshipLandOk = () => ok;
            if (free) { keys(w, { jump: true }); w.run(80); keys(w, {}); } else w.run(5);
            assert.equal(w.drive().fly, free ? 1 : 0);
            assert.ok(w.drive().alt > 7, 'up: ' + w.drive().alt);
            return w;
        };
        const name = free ? 'free flight' : 'held height';
        const press = getOff(make(true), 400), hand = comeDown(make(true), 400);
        assert.ok(press.landed && press.told === 0, name + ': the press lands it on a landing tile: ' + JSON.stringify(press));
        assert.ok(hand.landed && hand.told === 0, name + ': and the key: ' + JSON.stringify(hand));
        const refused = getOff(make(false), 400), byHand = comeDown(make(false), 400);
        assert.ok(!refused.landed && !refused.kept && refused.told === 1, name + ': off a landing tile the press is refused, said once: ' + JSON.stringify(refused));
        assert.ok(!byHand.landed && byHand.told === 1, name + ': and by hand it hangs just over it, said once: ' + JSON.stringify(byHand));
        assert.ok(byHand.alt > 0.15 && byHand.alt < 0.45, name + ': just over the ground: ' + byHand.alt);
    }
});

test('15: a refused landing is the buzzer and the "no room" word, once for the press', () => {
    const hut = (x, y) => (x === 21 && y === 13 ? 3 : 0);
    const w = boardWorld(Object.assign(floor({ width: 60, height: 30, ground: hut }), { vehicles: [bike(31, 20, 15, { yaw: 0 })],
        types: [null, motorcycle({ kind: 'shuttle', medium: 'air', flight: { height: 5 } })] }));
    w.stand(20, 16, 8);
    assert.equal(w.V.getOn(31, { instant: true }), true);
    const e = w.V.ridden(), d = w.$gamePlayer._rrDrive;
    w.run(3);
    e._rrBodyL = 4; e._rrBodyW = 3;
    w.keys.jump = true; w.run(80); w.keys.jump = false;
    assert.ok(d.air > 0 && d.alt > 6, 'up: ' + d.alt);
    assert.equal(w.buzzes, 0);
    assert.equal(w.V.getOff(), true, 'the press is taken');
    w.run(30);
    assert.equal(d.leave, '', 'and let go: no room under it');
    assert.equal(w.buzzes, 1, 'the buzzer');
    const prompt = w.V.prompt();
    assert.ok(prompt && prompt.word === w.V.term('noRoom'), 'the word: ' + (prompt && prompt.word));
    w.run(200);
    assert.equal(w.buzzes, 1, 'once');
    assert.equal(w.V.prompt(), null, 'and the word runs out');
    assert.ok(d.air > 0 && w.V.ridden(), 'still aboard, in the air');
});

//-----------------------------------------------------------------------------
// 18 Brake and Step as written

test('18: a Brake under 0.8 s flies as it is written', () => {
    const lost = brake => {
        const w = fly({ type: { kind: 'shuttle', medium: 'air', flight: { height: 20 }, handling: { speed: 20, brake } } });
        cruise(w, 20);
        const d = w.drive();
        d.thr = 0;
        const v = d.v;
        w.run(1);
        return { per: v - d.v, d, w };
    };
    const quick = lost(0.2), slow = lost(2);
    assert.ok(Math.abs(quick.per - 20 / 0.2 / 60) < 1e-6, 'a fifth of a second from top speed: ' + quick.per + ' a tick');
    assert.ok(Math.abs(slow.per - 20 / 2 / 60) < 1e-6, 'two seconds: ' + slow.per);
    // The quickest the editor allows: it stops and stays stopped.
    const least = lost(0.1);
    least.w.run(30);
    assert.equal(least.d.v, 0, 'no overshoot: ' + least.d.v);
});

test('18: a Step of 0 climbs no step on the ground; a craft that flies still skims a rise', () => {
    const curb = x => (x >= 30 ? 0.3 : 0);
    const ground = step => {
        const w = driveWorld(Object.assign(floor({ width: 120, height: 20, ground: curb }), { at: [10, 10], yaw: 90, type: { handling: { step } } }));
        w.keys.up = true; w.run(200); w.keys.up = false;
        return w;
    };
    const none = ground(0), some = ground(0.5);
    assert.ok(none.where().x < 30 && none.drive().alt === 0, 'no step: stopped at a curb of 0.3: ' + none.where().x);
    assert.ok(none.drive().v === 0 || none.where().x < 30);
    assert.ok(some.where().x > 40 && some.drive().alt === 0.3, 'a step of 0.5 rides up it: ' + some.where().x);
    // On the level a type with no step is neither slowed nor sped up.
    const flat = step => { const w = driveWorld(Object.assign(floor({ width: 200, height: 20 }), { at: [10, 10], yaw: 90, type: { handling: { step } } })); w.keys.up = true; w.run(240); return w.drive().v; };
    assert.equal(flat(0), flat(0.75));
    // The shuttle's step is 0: hovering low it still goes over a rise in the ground, as it did.
    const w = driveWorld(Object.assign(floor({ width: 120, height: 40, ground: x => (x >= 30 ? 0.5 : 0) }), { at: [20, 20], yaw: 90, type: SHUTTLE }));
    w.Input._pollGamepads = () => {};
    assert.equal(w.type().handling.step, 0);
    keys(w, { jump: true }); w.run(3); keys(w, { up: true }); w.run(120); keys(w, {});
    assert.ok(w.where().x > 35, 'over the rise: ' + w.where().x);
});
