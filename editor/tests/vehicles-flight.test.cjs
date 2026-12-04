'use strict';
// Free flight (runtime/reactor_vehicles_drive.js `flightTick`): a flying type on a 3D map with the camera behind it
// hovers and flies as an aircraft. W (or Up, the left stick forward) opens the throttle and S (Down, the left stick
// back, the left trigger) closes it, then backs away while it hovers; Jump (RB) rises and Ctrl or C (LB) comes down;
// the mouse moves an aim cursor the craft turns toward, as in Freelancer, and the right stick steers as it does; A and
// D (the left stick across) roll it in flight and turn it while it hovers. Every turn eases in and out, and let go it
// comes back level. The drawn heading, pitch and lean are the nose and top it keeps.
const test = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld, floor, DEG } = require('./helpers/vehicles-drive-world.cjs');

const SHUTTLE = { kind: 'shuttle', medium: 'air', flight: { height: 20 } };
const fly = (extra) => {
    const w = driveWorld(Object.assign(floor({ width: 400, height: 400 }), { at: [200, 200], yaw: 0, type: SHUTTLE }, extra || {}));
    // The pads are the test's: nothing polls them away.
    w.Input._pollGamepads = () => {};
    return w;
};
const keys = (w, held) => { for (const k of ['up', 'down', 'left', 'right', 'jump', 'shift', 'control']) w.keys[k] = !!held[k]; };
/** A pad's sticks and triggers as Input.padAnalog holds them (left out: 0). */
// (The world's Input is a stand-in: the real one's padAnalog is reactor_core_io.js's, tested in input-gamepad-analog.)
const pad = (w, values) => { const a = w.Input.padAnalog || (w.Input.padAnalog = {}); for (const k of ['lx', 'ly', 'rx', 'ry', 'lt', 'rt']) a[k] = (values && values[k]) || 0; };

/** The nose and the top the drawn heading, pitch and lean give (`attitude`'s Euler YXZ of (-pitch, PI - yaw, lean)). */
function drawnAxes(yaw, pitch, lean) {
    const a = Math.PI - yaw, b = -pitch, c = lean;
    const sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sc = Math.sin(c), cc = Math.cos(c);
    return { f: [cb * sa, -sb, cb * ca], u: [-sc * ca + cc * sb * sa, cc * cb, sc * sa + cc * sb * ca] };
}
const close = (a, b, eps) => a.every((v, i) => Math.abs(v - b[i]) <= eps);

/** Up from the ground with Jump, then W to top speed, level. */
function cruise(w, height) {
    keys(w, { jump: true });
    w.run(Math.ceil(height / 6 * 60));
    keys(w, { up: true });
    w.run(150);
    keys(w, {});
    w.run(30);
}

test('a shuttle starts on the ground, rises with Jump, holds its height, and comes down with Ctrl', () => {
    const w = fly();
    w.run(5);
    const d = w.drive();
    assert.equal(d.fly, 1, 'free flight with the camera behind it');
    assert.ok(d.alt < 0.05, 'on the ground: ' + d.alt);
    keys(w, { jump: true });
    w.run(60);
    assert.ok(Math.abs(d.alt - 6) < 0.3, 'six tiles a second: ' + d.alt);
    keys(w, {});
    w.run(60);
    assert.ok(Math.abs(d.alt - 6) < 0.3, 'held there: ' + d.alt);
    assert.ok(Math.abs(d.pitch) < 0.02 && Math.abs(d.roll) < 0.02, 'level');
    keys(w, { control: true });
    w.run(120);
    assert.ok(d.alt < 0.05 && !d.air, 'down on the ground again: ' + d.alt);
});

test('C comes down as Ctrl does, and the pad\'s shoulder buttons rise and come down', () => {
    const w = fly();
    const d = w.drive();
    keys(w, { jump: true }); w.run(60); keys(w, {});
    w.Reactor3D.Camera.held.add('descend');
    w.run(30);
    w.Reactor3D.Camera.held.delete('descend');
    assert.ok(Math.abs(d.alt - 3) < 0.3, 'down three: ' + d.alt);
    w.Input._gamepadStates = [[]]; w.Input._gamepadStates[0][5] = true;
    w.run(30);
    w.Input._gamepadStates = [];
    assert.ok(Math.abs(d.alt - 6) < 0.3, 'RB up three: ' + d.alt);
});

test('hovering, D turns it to the right where it hangs', () => {
    const w = fly();
    keys(w, { jump: true }); w.run(60);
    const x = w.where().x, y = w.where().y;
    keys(w, { right: true }); w.run(30);
    const yaw = w.where().yaw;
    assert.ok(yaw > 20 && yaw < 60, 'turned right (clockwise from north): ' + yaw);
    assert.ok(Math.hypot(w.where().x - x, w.where().y - y) < 0.01, 'in place');
});

test('W opens the throttle and it flies level along its nose at its top speed; S closes it', () => {
    const w = fly();
    cruise(w, 12);
    const d = w.drive(), top = w.type().handling.speed;
    assert.ok(d.v > top * 0.9, 'near top speed: ' + d.v);
    assert.ok(d.fs > 0.99, 'flying, not hovering');
    const y0 = w.where().y, alt0 = d.alt;
    w.run(60);
    assert.ok(y0 - w.where().y > top * 0.8, 'north along its nose: ' + (y0 - w.where().y));
    assert.ok(Math.abs(d.alt - alt0) < 0.5, 'level: ' + alt0 + ' to ' + d.alt);
    keys(w, { down: true }); w.run(120, () => d.v < 1); keys(w, {});
    assert.ok(Math.abs(d.v) < 1, 'slowed to a hover: ' + d.v);
});

test('S held with the throttle shut backs a hovering shuttle away, at its reverse speed', () => {
    const w = fly();
    keys(w, { jump: true }); w.run(30);
    const y0 = w.where().y, d = w.drive(), reverse = w.type().handling.reverse;
    keys(w, { down: true }); w.run(120); keys(w, {});
    assert.ok(Math.abs(d.v + reverse) < 0.01, 'backing at ' + reverse + ': ' + d.v);
    assert.ok(w.where().y - y0 > 2, 'south, tail first: ' + (w.where().y - y0));
    assert.ok(Math.abs(w.where().yaw) < 1 || Math.abs(w.where().yaw - 360) < 1, 'still facing north');
});

test('the right stick held up flies a loop: nose up, upside down over the top, and round to level', () => {
    const w = fly();
    cruise(w, 30);
    const d = w.drive(), alt0 = d.alt;
    let up = 0, inverted = false, highest = alt0;
    keys(w, { up: true }); pad(w, { ry: -1 });
    for (let t = 0; t < 600; t++) {
        w.run(1);
        up = Math.max(up, d.fy); highest = Math.max(highest, d.alt);
        if (d.uy < -0.9) inverted = true;
        if (inverted && d.fy < 0.05 && d.fy > -0.05 && d.uy > 0.9) break;
    }
    pad(w, {});
    assert.ok(up > 0.99, 'the nose straight up on the way: ' + up);
    assert.ok(inverted, 'upside down over the top');
    assert.ok(d.uy > 0.9, 'level again');
    assert.ok(highest > alt0 + 10, 'it climbed: ' + (highest - alt0));
    assert.ok(d.alt > 0, 'above the ground');
});

test('D held at speed rolls it right round, and it comes out on its heading', () => {
    const w = fly();
    cruise(w, 30);
    const d = w.drive(), yaw0 = w.where().yaw;
    let inverted = false, rightDown = false;
    keys(w, { right: true, up: true });
    for (let t = 0; t < 240; t++) {
        w.run(1);
        const ry = d.fz * d.ux - d.fx * d.uz;
        if (!inverted && ry < -0.5) rightDown = true;
        if (d.uy < -0.95) inverted = true;
        if (inverted && d.uy > 0.98) break;
    }
    assert.ok(rightDown, 'the right wing went down first');
    assert.ok(inverted, 'upside down half way');
    assert.ok(d.uy > 0.98, 'and upright again');
    let turned = w.where().yaw - yaw0; turned = ((turned + 540) % 360) - 180;
    assert.ok(Math.abs(turned) < 25, 'about its heading: ' + turned);
});

test('what is drawn is the nose and the top it keeps, through a loop and a roll', () => {
    const w = fly();
    cruise(w, 40);
    const d = w.drive(), e = w.vehicle();
    keys(w, { right: true, up: true }); pad(w, { ry: -1 });
    for (let t = 0; t < 200; t++) {
        w.run(1);
        const got = drawnAxes(e._rrYaw, e._rrPitch, e._rrLean);
        assert.ok(close(got.f, [d.fx, d.fy, d.fz], 1e-6) && close(got.u, [d.ux, d.uy, d.uz], 1e-6), 'tick ' + t);
    }
    pad(w, {});
    assert.ok(e._rrFlyLift > 0, 'turned about its middle');
});

test('a dive into the ground at speed is a crash: stopped, level, the throttle closed', () => {
    const w = fly();
    cruise(w, 15);
    const d = w.drive();
    keys(w, { up: true }); pad(w, { ry: 1 });
    w.run(240, () => d.v === 0);
    pad(w, {});
    assert.equal(d.v, 0, 'stopped');
    assert.equal(d.thr, 0);
    assert.ok(Math.abs(d.alt) < 0.05, 'on the ground: ' + d.alt);
    assert.ok(d.uy > 0.99, 'level');
});

test('it climbs no higher than its ceiling over the ground', () => {
    const w = fly({ type: { kind: 'shuttle', medium: 'air', flight: { height: 20, ceiling: 12 } } });
    keys(w, { jump: true });
    w.run(240);
    assert.ok(w.drive().alt <= 12 + 1e-9, 'held at 12: ' + w.drive().alt);
});

test('invertPitch turns the right stick round: pushed up it dips the nose', () => {
    const w = fly({ type: { kind: 'shuttle', medium: 'air', flight: { invertPitch: true } } });
    cruise(w, 30);
    pad(w, { ry: -1 }); w.run(20); pad(w, {});
    assert.ok(w.drive().fy < -0.2, 'nose down: ' + w.drive().fy);
});

test('the mouse moves the aim cursor and the craft turns toward it, faster the further out, smoothly', () => {
    const w = fly();
    cruise(w, 30);
    const look = w.Reactor3D.Camera.look, aim = w.Drive.aim, d = w.drive(), yaw0 = w.where().yaw;
    // 11 degrees of look: half way to the cursor's edge.
    for (let t = 0; t < 11; t++) { look.yaw = ((look.yaw || 0) + 1) % 360; w.run(1); }
    assert.ok(Math.abs(aim.x - 0.5) < 1e-9 && aim.y === 0, 'half way right: ' + aim.x);
    const rates = [];
    for (let t = 0; t < 60; t++) { w.run(1); rates.push(d.wy); }
    assert.ok(rates.every((r, i) => i === 0 || r >= rates[i - 1] - 1e-12), 'the turn comes in without a jump');
    const half = (0.5 - 0.06) / 0.94 * 90 * DEG;
    assert.ok(Math.abs(rates[59] - half) < half * 0.02, 'and settles at its share of the full rate: ' + rates[59]);
    let turned = w.where().yaw - yaw0; turned = ((turned + 540) % 360) - 180;
    assert.ok(turned > 20, 'turned right, the cursor left where it is: ' + turned);
    for (let t = 0; t < 11; t++) { look.yaw = (look.yaw - 1 + 360) % 360; w.run(1); }
    assert.ok(Math.abs(aim.x) < 1e-9, 'back in the middle');
    w.run(60);
    assert.ok(Math.abs(d.wy) < 0.01, 'and the turn eases out: ' + d.wy);
    assert.ok(Math.abs(d.roll) < 0.05, 'level again: ' + d.roll);
});

test('turning, it banks into the turn, and let go of a roll it comes back level', () => {
    const w = fly();
    cruise(w, 30);
    const d = w.drive();
    w.Drive.aim.x = 1;
    w.run(90);
    assert.ok(d.roll > 12 * DEG, 'banked right into a right turn: ' + d.roll / DEG);
    w.Drive.aim.x = 0;
    keys(w, { left: true }); w.run(40); keys(w, {});
    assert.ok(Math.abs(d.roll) > 30 * DEG, 'rolled');
    w.run(150);
    assert.ok(Math.abs(d.roll) < 3 * DEG && d.uy > 0.99, 'level again: ' + d.roll / DEG);
});

test('the left stick forward is the throttle and back, or the left trigger, the brake', () => {
    const w = fly();
    keys(w, { jump: true }); w.run(30); keys(w, {});
    pad(w, { ly: -1 }); w.run(150); pad(w, {});
    const d = w.drive(), top = w.type().handling.speed;
    assert.ok(d.v > top * 0.9, 'near top speed: ' + d.v);
    pad(w, { lt: 1 }); w.run(150, () => d.v < 1); pad(w, {});
    assert.ok(d.v < 1, 'braked: ' + d.v);
});

test('in space it keeps its speed in a climb, meets no ground and no ceiling, and nobody gets off', () => {
    const map = floor({ width: 400, height: 400 });
    map.sidecar.space = true;
    const w = driveWorld(Object.assign(map, { at: [200, 200], yaw: 0, type: SHUTTLE }));
    w.Input._pollGamepads = () => {};
    const d = w.drive();
    keys(w, { up: true }); w.run(200); keys(w, {});
    const v0 = d.v;
    pad(w, { ry: -1 }); w.run(25); pad(w, {});
    assert.ok(d.fy > 0.3, 'nose up: ' + d.fy);
    w.run(60);
    assert.ok(Math.abs(d.v - v0) < 0.5, 'no speed lost climbing: ' + v0 + ' to ' + d.v);
    keys(w, { control: true }); w.run(600); keys(w, {});
    assert.ok(d.alt < -10 || d.alt > 60, 'past where a ground or a ceiling would be: ' + d.alt);
    w.press('cancel'); w.$gamePlayer._rrDrive.leave = 'ok'; w.run(2);
    assert.equal(d.leave, '', 'no getting off in space');
});

test('an airship keeps its height (no free flight), Jump raises it and Ctrl lowers it', () => {
    const w = fly({ type: { kind: 'airship', medium: 'air', flight: { height: 8 } } });
    w.run(5);
    const d = w.drive();
    assert.equal(d.fly, 0);
    assert.equal(d.alt, 8);
    keys(w, { jump: true }); w.run(60);
    assert.ok(Math.abs(d.alt - 14) < 0.2, 'up six: ' + d.alt);
    keys(w, { control: true }); w.run(30);
    assert.ok(Math.abs(d.alt - 11) < 0.2, 'down three: ' + d.alt);
});

test('with the camera looking down, a shuttle keeps a height Jump and Ctrl change, as an airship does', () => {
    const w = fly({ camera: 'topDown' });
    w.run(5);
    assert.equal(w.drive().fly, 0);
    assert.equal(w.drive().alt, 20);
});

test('the front, back and side marks of a vehicle\'s model are kept with its type', () => {
    const w = fly();
    const marks = { front: [0, 0.5, -2], back: [0, 0.5, 2] };
    const type = w.Reactor3D.Vehicles.typeOf(Object.assign({}, w.record, { model: Object.assign({}, w.record.model, { faces: marks }) }));
    assert.deepEqual(JSON.parse(JSON.stringify(type.model.faces)), marks);
    assert.equal(type.flight.free, true);
    assert.equal(type.flight.ceiling, 60);
});

test('flown over a border with a map built past it, it crosses as its middle does, its height going with it', () => {
    const w = driveWorld(Object.assign(floor({ width: 60, height: 240 }), { at: [30, 225], yaw: 0, type: SHUTTLE }));
    const N = w.Reactor3D.Neighbors || (w.Reactor3D.Neighbors = {});
    N.stands = side => side === 'north';
    const asked = [];
    w.$gamePlayer.leaveByBorder = (d, reach) => { asked.push({ d, reach: reach || 0, y: w.$gamePlayer._realY, height: w.drive().crossFly }); return true; };
    cruise(w, 8);
    assert.equal(asked.length, 0, 'still on the map after the climb and the run-up');
    w.run(900, () => asked.length > 0);
    assert.equal(asked.length, 1, 'crossed');
    assert.equal(asked[0].d, 8, 'north');
    assert.equal(asked[0].reach, 0, 'from where its middle is');
    assert.ok(asked[0].y < -0.5, 'past the edge: ' + asked[0].y);
    assert.ok(Math.abs(asked[0].height - 8) < 1, 'at its height: ' + asked[0].height);
});

test('flown square into a side whose map past it is not built, it asks to cross there (with a fade); a closed side holds it', () => {
    const w = driveWorld(Object.assign(floor({ width: 60, height: 240 }), { at: [30, 225], yaw: 0, type: SHUTTLE }));
    const N = w.Reactor3D.Neighbors || (w.Reactor3D.Neighbors = {});
    N.stands = () => false;
    const asked = [];
    let exists = false;
    w.$gamePlayer.leaveByBorder = (d, reach) => { asked.push({ d, reach }); return exists; };
    cruise(w, 8);
    w.run(900);
    assert.ok(asked.length > 0 && asked.every(a => a.d === 8 && a.reach > 0), 'asked north, by its length');
    assert.ok(w.$gamePlayer._realY >= 0 && w.$gamePlayer._realY < 0.5, 'held at the edge: ' + w.$gamePlayer._realY);
    exists = true; asked.length = 0;
    w.run(1);
    assert.equal(asked.length, 1, 'and crosses when there is a map');
});

test('flown up past the middle of the gap to the map over this one, it goes on into that map at its height', () => {
    const map = floor({ width: 60, height: 60 });
    map.sidecar.surround = { levels: { above: { map: 2, gap: 40, x: 0, y: 0 } } };
    const w = driveWorld(Object.assign(map, { at: [30, 30], yaw: 0, type: { kind: 'shuttle', medium: 'air', flight: { height: 5, ceiling: 100 } } }));
    w.Input._pollGamepads = () => {};
    if (!w.$dataMapInfos) w.$dataMapInfos = [null, { id: 1 }];
    if (!w.$dataMapInfos[2]) w.$dataMapInfos[2] = { id: 2, name: 'Over' };
    const asked = [];
    const reserve = w.$gamePlayer.reserveTransfer;
    w.$gamePlayer.reserveTransfer = function(mapId) { asked.push({ mapId, alt: w.drive().alt, fall: w.drive().crossFall }); return reserve.apply(this, arguments); };
    const middle = w.Reactor3D.levelMiddle(w.$dataMap, 'above', w.Reactor3D.levelsOf(w.$dataMap).above, undefined, true);
    assert.ok(middle > 15 && middle < 30, 'the middle of the gap: ' + middle);
    keys(w, { jump: true });
    w.run(600, () => asked.length > 0);
    keys(w, {});
    assert.equal(asked.length > 0 && asked[0].mapId, 2, 'into the map over');
    assert.ok(Math.abs(asked[0].alt - middle) < 0.5, 'as it passed the middle: ' + asked[0].alt);
});

test('over a map with no ground it flies below where a ground would be, still under gravity in a climb, and nobody gets off', () => {
    const climb = flag => {
        const map = floor({ width: 400, height: 400 });
        map.sidecar[flag] = true;
        const w = driveWorld(Object.assign(map, { at: [200, 200], yaw: 0, type: SHUTTLE }));
        w.Input._pollGamepads = () => {};
        const d = w.drive();
        keys(w, { control: true }); w.run(300); keys(w, {});
        const low = d.alt;
        keys(w, { up: true }); w.run(200); keys(w, {});
        pad(w, { ry: -1 }); w.run(25); pad(w, {});
        // The throttle shut, so nothing tops the speed up: what it loses is the brake's, and gravity's where there is any.
        d.thr = 0; w.run(30);
        return { w, d, low, v: d.v };
    };
    const sky = climb('noGround'), space = climb('space');
    assert.ok(sky.low < -20 && sky.d.air, 'down past height 0, still flying: ' + sky.low);
    assert.ok(sky.v < space.v - 0.5, 'the same climb is slower under gravity than in space: ' + sky.v + ' against ' + space.v);
    sky.w.$gamePlayer._rrDrive.leave = 'ok'; sky.w.run(2);
    assert.equal(sky.d.leave, '', 'no getting off with no ground');
});

test('a long craft flies its whole body, not its middle: its side stops at a tower its middle passes beside, and it backs away', () => {
    // The owner, 2026-12-03: the Shuttle (fifteen tiles by nine) flew its nose and sides through North Haven's houses
    // and its fountain; only the tile under its middle was asked.
    const tower = (x, y) => (x >= 203 && x <= 204 && y >= 186 && y <= 190 ? 8 : 0);
    const flyBy = long => {
        const w = fly(floor({ width: 400, height: 400, ground: tower }));
        if (long) { const e = w.vehicle(); e._rrBodyL = 5; e._rrBodyW = 3; }
        keys(w, { jump: true }); w.run(20); keys(w, {}); w.run(20);
        const d = w.drive();
        keys(w, { up: true }); w.run(120); keys(w, {}); w.run(60);
        return { w, d, y: w.where().y };
    };
    const narrow = flyBy(false);
    assert.ok(narrow.y < 180, 'its middle a tile and more off the tower, a narrow body passes it: ' + narrow.y);
    const long = flyBy(true);
    assert.ok(long.y > 186 + 5 - 0.5, 'three tiles to each side, it stops with its side short of the tower: ' + long.y);
    // Backing away from it is never refused.
    const before = long.y;
    keys(long.w, { down: true }); long.w.run(180); keys(long.w, {});
    assert.ok(long.w.where().y > before + 0.5, 'it backs away: ' + before + ' to ' + long.w.where().y);
});
