'use strict';
// A flying craft and placed models (runtime/reactor_vehicles_drive.js, `modelsInside`), in the driving world of
// vehicles-drive.test.cjs: a solid prop (a tree, a tower) is in a craft's way as a building is. Its body cannot be
// flown through at the craft's height in free flight or with the camera looking down, it is flown over with
// clearance, a press to get off and a descent by hand over one are refused and said once, a walk-through prop
// and a prop whose model failed to load are in nobody's way, and a craft that starts inside one flies out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld, floor } = require('./helpers/vehicles-drive-world.cjs');

const CAMERAS = ['thirdPerson', 'topDown'];
const keys = (w, held) => { for (const k of ['up', 'down', 'left', 'right', 'jump', 'shift', 'control']) w.keys[k] = !!held[k]; };

/**
 * A craft four tiles each way by three at (200, 200) heading north, `height` over the ground, and the props of
 * `props` stood in the map, each a box two tiles square and as tall as its `size` (12 unless said).
 */
function fly(props, { camera = 'thirdPerson', height = 8, yaw = 0, wide = 2 } = {}) {
    const map = floor({ width: 400, height: 400 });
    map.sidecar.props = props.map((prop, i) => Object.assign({ id: i + 1, name: 'tower' + (i + 1), size: 12 }, prop));
    const w = driveWorld(Object.assign(map, { at: [200, 200], yaw, camera, type: { kind: 'shuttle', medium: 'air', flight: { height } },
        prepare: (data, ctx) => { ctx.Reactor3D.installPropHooks(); ctx.Reactor3D.installProps(data); } }));
    w.Input._pollGamepads = () => {};
    if (!w.loadedWorld) { w.ReactorVehicles.SLOW = 1; w.ReactorVehicles.surfacePassable = (type, x, y) => w.$gameMap.isValid(x, y); }
    for (const prop of map.sidecar.props) w.model(prop.name, w.boxModel(wide, prop.size, wide), '', '');
    const e = w.vehicle();
    e._rrBodyL = 4; e._rrBodyW = 3;
    // Up to its height (the camera looking down holds it there by itself).
    keys(w, { jump: true }); w.run(camera === 'topDown' ? 5 : Math.ceil(height / 6 * 60) + 10); keys(w, {});
    if (camera !== 'topDown') w.run(20);
    return w;
}
const prop = (w, n) => w.$gameMap._events[w.Reactor3D.PROP_EVENT_BASE + n];
/** Forward for `ticks`: W in free flight, the camera's forward looking down. */
function ahead(w, ticks) {
    w.Reactor3D.Camera.held.add('forward'); w.keys.up = true;
    w.run(ticks);
    w.Reactor3D.Camera.held.delete('forward'); w.keys.up = false;
}
/** The press to get off, kept: what became of it within `ticks`. */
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

test('the world: a prop stands as a solid model three tiles square and as tall as its size', () => {
    const w = fly([{ x: 200, y: 180 }]), R = w.Reactor3D, tower = prop(w, 1);
    const shape = R.eventBody(tower);
    assert.equal(shape.model, true);
    assert.deepEqual([shape.w, shape.h], [3, 3]);
    assert.equal(R.characterHeightTiles(tower), 12);
    assert.ok(w.drive().alt > 7, 'the craft is up: ' + w.drive().alt);
});

test('a tall solid model in the way stops a craft, in free flight and with the camera looking down', () => {
    for (const camera of CAMERAS) {
        // Its tiles are 199 to 201 across and 179 to 181 down: under the craft's left side as it comes north.
        const w = fly([{ x: 198, y: 180 }], { camera });
        ahead(w, 400);
        const at = w.where();
        // Its nose, four tiles ahead of its middle, stops at the tower's near side (y 182).
        assert.ok(at.y > 185.9, camera + ': its nose is not in the tower: ' + at.y);
        assert.ok(at.y < 190, camera + ': having flown up to it: ' + at.y);
        // The same flight with nothing there goes on.
        const open = fly([], { camera });
        ahead(open, 400);
        assert.ok(open.where().y < 170, camera + ': open sky: ' + open.where().y);
    }
});

test('a craft with clearance flies over a model, and over small things under its hull', () => {
    for (const camera of CAMERAS) {
        // Twelve tiles tall, and the craft at sixteen.
        const w = fly([{ x: 200, y: 180 }], { camera, height: 16 });
        assert.ok(w.drive().alt > 15, camera + ': up: ' + w.drive().alt);
        ahead(w, 400);
        assert.ok(w.where().y < 170, camera + ': over the tower: ' + w.where().y);
        // A rock two tiles tall under a craft at eight does not hold it.
        const low = fly([{ x: 200, y: 190, size: 2 }], { camera });
        ahead(low, 400);
        assert.ok(low.where().y < 170, camera + ': over the rock: ' + low.where().y);
    }
});

test('a press to get off and a descent by hand over a model are refused, each said once', () => {
    for (const camera of CAMERAS) {
        // A statue three tiles tall under its belly, a tile ahead of its middle.
        const statue = [{ x: 200, y: 199, size: 3 }];
        const press = getOff(fly(statue, { camera }), 400);
        assert.ok(!press.landed && !press.kept, camera + ': the press is refused and let go: ' + JSON.stringify(press));
        assert.equal(press.told, 1, camera + ': said once');
        assert.ok(press.alt > 7, camera + ': it stays up: ' + press.alt);
        const hand = comeDown(fly(statue, { camera }), 400);
        assert.ok(!hand.landed && hand.told === 1, camera + ': by hand it does not set down on it, said once: ' + JSON.stringify(hand));
        assert.ok(hand.alt >= 3 - 0.75 - 0.11 && hand.alt < 3.2, camera + ': it stops over the statue: ' + hand.alt);
        // Beside it (its tiles end at 201; the craft's side is at 203.5 moved over), both land.
        for (const act of [getOff, comeDown]) {
            const beside = fly([{ x: 195, y: 199, size: 3 }], { camera }), landed = act(beside, 400);
            assert.ok(landed.landed && landed.told === 0, camera + ': beside it, it lands: ' + JSON.stringify(landed));
        }
    }
});

test('a walk-through prop and a prop whose model failed to load are in nobody\'s way', () => {
    for (const camera of CAMERAS) {
        const passable = fly([{ x: 200, y: 199, size: 3, passable: true }, { x: 200, y: 180, passable: true }], { camera });
        const landed = getOff(passable, 400);
        assert.ok(landed.landed && landed.told === 0, camera + ': it lands on a walk-through prop: ' + JSON.stringify(landed));
        const through = fly([{ x: 200, y: 180, passable: true }], { camera });
        ahead(through, 400);
        assert.ok(through.where().y < 170, camera + ': and flies through one: ' + through.where().y);

        const make = () => {
            const w = fly([{ x: 200, y: 199, size: 3 }, { x: 200, y: 180 }], { camera }), R = w.Reactor3D;
            for (const name of ['tower1', 'tower2']) R._glbCache[R.modelCacheKey(name, '', '')] = { promise: null, template: null, failed: true };
            w.Graphics.frameCount++;
            assert.equal(R.eventBody(prop(w, 1)), R.BODY_NONE);
            w.run(40);                      // what was listed of them runs out
            return w;
        };
        const failed = getOff(make(), 400);
        assert.ok(failed.landed && failed.told === 0, camera + ': it lands where a failed model is not drawn: ' + JSON.stringify(failed));
        const gone = make();
        ahead(gone, 400);
        assert.ok(gone.where().y < 170, camera + ': and flies where one is not: ' + gone.where().y);
    }
});

test('a craft that starts inside a model flies out of it, and not back in', () => {
    for (const camera of CAMERAS) {
        // The tower stands under its middle: it is in it as the ride begins.
        const w = fly([{ x: 200, y: 200 }], { camera });
        assert.ok(w.drive().alt < 11, camera + ': inside the tower\'s height: ' + w.drive().alt);
        ahead(w, 200);
        assert.ok(w.where().y < 185, camera + ': it flies out: ' + w.where().y);
        // Backed at it again, its tail stops at the tower. (Looking down, the back key turns it round: not asked.)
        if (camera === 'topDown') continue;
        keys(w, {}); w.run(120);
        const from = w.where().y;
        w.Reactor3D.Camera.held.add('back'); w.keys.down = true;
        w.run(600);
        w.Reactor3D.Camera.held.delete('back'); w.keys.down = false;
        assert.ok(w.where().y > from + 0.5 || from > 205.9, camera + ': it backs: ' + from + ' to ' + w.where().y);
        assert.ok(w.where().y < 194.2, camera + ': and its tail stays out of the tower: ' + w.where().y);
    }
});

test('a craft wholly inside a wide model flies out of it on any heading', () => {
    // A block twelve tiles square and as tall: the craft is in it from nose to tail, and across the tiles' lines.
    for (const camera of CAMERAS) {
        for (const yaw of [0, 33, 90, 147, 235]) {
            const w = fly([{ x: 200.3, y: 199.6 }], { camera, yaw, wide: 12 });
            assert.ok(w.Reactor3D.eventBody(prop(w, 1)).w >= 12, 'a wide body');
            const from = w.where();
            ahead(w, 300);
            const to = w.where(), gone = Math.hypot(to.x - from.x, to.y - from.y);
            assert.ok(gone > 30, camera + ' heading ' + yaw + ': it flies out: ' + gone + ' tiles');
        }
    }
});

test('a model that moves is met where it is now, and one that is erased is gone', () => {
    const w = fly([{ x: 200, y: 180 }]), tower = prop(w, 1);
    ahead(w, 400);
    assert.ok(w.where().y > 185.9, 'stopped at it: ' + w.where().y);
    tower.erase();
    ahead(w, 300);
    assert.ok(w.where().y < 170, 'erased, it is flown through: ' + w.where().y);
});

test('the cost: only the models near the craft are measured, and a hover asks nothing', () => {
    const far = [];
    for (let i = 0; i < 40; i++) far.push({ x: 20 + i * 9, y: 20 + (i % 5) * 70, size: 6 });
    const w = fly([{ x: 200, y: 190 }, { x: 207, y: 203, size: 3 }].concat(far.filter(p => Math.abs(p.x - 200) > 30 || Math.abs(p.y - 200) > 30)));
    ahead(w, 5);
    assert.equal(w.Drive.modelsNear(), 2, 'the two beside it, of forty');
    // Hovering where it is, the two are listed again twice a second and no other body is asked for.
    keys(w, {}); w.run(200);
    const R = w.Reactor3D, real = R.eventBody, near = [prop(w, 1), prop(w, 2)];
    let asked = 0, others = 0;
    R.eventBody = function(event) { if (near.includes(event)) asked++; else others++; return real.apply(this, arguments); };
    try { w.run(120); } finally { R.eventBody = real; }
    assert.equal(others, 0, 'no far model\'s body is asked for');
    assert.ok(asked <= 2 * 5, 'the near ones at most every thirty ticks: ' + asked);
});
