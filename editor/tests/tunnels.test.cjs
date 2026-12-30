// Solid rock and the tunnels dug through it: what is dug can be walked from end to end, what is not cannot be entered.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

global.self = global; global.window = global;
const repo = path.resolve(__dirname, '..', '..');
require(path.join(repo, 'runtime/libs/three.js'));
const R = require(path.join(repo, 'runtime/reactor_3d.js'));
global.Reactor3D = R;
const T = require(path.join(repo, 'editor/src/utils/MapTunnels.js'));
const E = require(path.join(repo, 'editor/src/utils/MapElevation.js'));

const filled = (size = 60) => {
    const map = { id: 1, width: size, height: size, data: [], reactor3d: { version: 1, mode: '3d', width: size, height: size, elevation: new Array(size * size).fill(0) } };
    T.set(map, { material: 'Rock', runs: [] });
    return map;
};
const floorAt = (map, p) => R.pieceBaseAt(map, Math.floor(p[0]), Math.floor(p[1]));
/** Walk a run's middle a cell at a time, as a character does; the first place that stops it, or null. */
const stopped = (map, run) => {
    let [x, y] = run.points[0].map(Math.floor), near = floorAt(map, run.points[0]);
    for (const p of run.points) {
        while (x !== Math.floor(p[0]) || y !== Math.floor(p[1])) {
            const nx = x + Math.sign(Math.floor(p[0]) - x), ny = nx === x ? y + Math.sign(Math.floor(p[1]) - y) : y;
            if (R.terrainBlocks(map, x, y, nx, ny, near)) return [x, y, nx, ny, near];
            x = nx; y = ny; near = R.groundHeightAt(map, x + 0.5, y + 0.5, near);
        }
    }
    return null;
};
const options = { width: 5, height: 5, slope: -0.14, twists: 0.6, rough: 0.6, seed: 3 };

test('a tunnel dug down through solid rock is walked from end to end, and the rock beside it is not entered', () => {
    const map = filled();
    const { run } = T.dig(map, E, [[6, 30], [54, 30]], options);
    assert.ok(run.points.at(-1)[2] < -5, `it went down (${run.points.at(-1)[2]})`);
    assert.equal(stopped(map, run), null);
    const [x, y] = run.points[24].map(Math.floor), near = floorAt(map, run.points[24]);
    let out = y, height = near;
    while (out < 59 && !R.terrainBlocks(map, x, out, x, out + 1, height)) { out++; height = R.groundHeightAt(map, x + 0.5, out + 0.5, height); }
    assert.ok(out - y < 7, `the wall stands within its width (${out - y} cells from the middle)`);
});

test('nothing is meshed for rock with nothing dug through it', () => {
    const map = filled();
    const built = () => { const plan = R.rockChunkPlan(map, R.piecesOf(map), null); return plan.chunks.reduce((n, c) => n + R.rockChunkBuckets(c.reaching, c.box, plan.floor).reduce((k, b) => k + b.positions.length / 9, 0), 0); };
    assert.equal(built(), 0);
    T.dig(map, E, [[10, 10], [20, 10]], options);
    assert.ok(built() > 500);
});

test('a tunnel dug across another meets its floor, and both are still walked', () => {
    const map = filled();
    const first = T.dig(map, E, [[6, 30], [54, 30]], { ...options, twists: 0 }).run;
    const second = T.dig(map, E, [[30, 8], [30, 52]], { ...options, twists: 0, slope: 0 }).run;
    assert.ok(Math.abs(T.nearest(first, 30, 30).floor - T.nearest(second, 30, 30).floor) < 0.8);
    assert.equal(stopped(map, first), null);
    assert.equal(stopped(map, second), null);
});

test('a room is walked across, and a change writes a new rock so that undo is the old one', () => {
    const map = filled();
    const before = T.get(map);
    T.dig(map, E, [[5, 5], [15, 5]], options);
    const room = T.dig(map, E, [[30, 30]], { ...options, width: 24, height: 10 });
    assert.notEqual(T.get(map), before);
    assert.equal(before.runs.length, 0);
    assert.equal(stopped(map, { points: [[22, 30], [38, 30]] }), null);
    T.remove(map, room.index);
    assert.ok(R.groundHeightAt(map, 30.5, 30.5, 0) > 5, 'filled in again');
});

test('a tunnel is bent where it is pulled, and moves with the map when that is resized', () => {
    const map = filled();
    const { index, run } = T.dig(map, E, [[6, 30], [54, 30]], { ...options, twists: 0 });
    const bent = T.update(map, E, index, { points: T.bend(run, [30, 30], 0, 10) }).run;
    assert.ok(bent.points[24][1] > 38 && bent.points[0][1] === 30 && bent.points.at(-1)[1] === 30);
    assert.equal(stopped(map, bent), null);
    T.resize(map, 5, 0);
    assert.equal(T.runs(map)[0].points[0][0], 11);
});

test('a stretched oval room is walked end-to-end and connectOpening links a custom opening smoothly', () => {
    const map = filled(80);
    const cavern = T.dig(map, E, [[20, 40], [34, 40]], { ...options, room: true, width: 12, height: 8, slope: 0 }).run;
    assert.equal(cavern.room, true);
    assert.equal(stopped(map, cavern), null);
    const opening = { id: 'east-mouth', x: 79, y: 37, z: 6, side: 'east', w: 6, h: 5.5 };
    const link = T.connectOpening(map, E, opening, { width: 6, height: 5.5, rough: 0.4, twists: 0.1, seed: 5 });
    assert.ok(link && link.run.points.length >= 2);
    assert.equal(link.run.points[0][2], 6, 'mouth floor is pinned to opening.z');
    assert.equal(stopped(map, link.run), null, 'connected opening tunnel is walkable');
});

test('MapEditor3D Open Roof slices sloped ceilings and View dropdown switches Overview/Inside/Walk cleanly', () => {
    const MapEditor3D = require(path.join(repo, 'editor/src/MapEditor3D.js'));
    const map = { id: 20, width: 20, height: 10, reactor3d: { version: 1, elevation: new Array(200).fill(0), terrain: new Array(21 * 11).fill(0), terrainWidth: 20, pieces: [{ id: 1, kind: 'rock', x: 5, y: 5, z: 0, size: [4, 12, 4] }] } };
    // Slope terrain from y=2 on the west to y=20 on the east.
    for (let y = 0; y <= 10; y++) for (let x = 0; x <= 20; x++) map.reactor3d.terrain[y * 21 + x] = 2 + x * 0.9;
    const ed = Object.create(MapEditor3D.prototype);
    ed.storeyCut = -1;
    ed.viewMode = 'overview';
    ed.currentMap = () => map;
    ed.requestRender = () => {};
    ed.syncStoreyCutControl = () => {};
    ed.syncViewModeControl = () => {};
    const gd = ed.groundCutData(map);
    assert.ok(gd && gd.texture && gd.uniform[3] > 15, 'heightmap encodes full slope span');
    // At x=2 (ground ~3.8), y=12 is ceiling -> cut away; at x=18 (ground ~18.2), y=21 is lower wall -> kept!
    assert.equal(ed.cutAway({ point: { x: 2, y: 12, z: 5 }, object: { userData: { pieces: true } } }), true);
    assert.equal(ed.cutAway({ point: { x: 18, y: 21, z: 5 }, object: { userData: { pieces: true } } }), false);
    assert.equal(ed.cutAway({ point: { x: 18, y: 26, z: 5 }, object: { userData: { pieces: true } } }), true);
    ed.view = { yaw: 90, pitch: 34, distance: 80, target: { x: 4, y: 10, z: 4 } };
    ed.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    ed.applyCamera = () => { R.aimCamera(ed.camera, ed.view.target, { yaw: ed.view.yaw, pitch: ed.view.pitch, distance: ed.view.distance }); };
    ed.setViewMode('inside');
    assert.equal(ed.viewMode, 'inside');
    assert.equal(ed.view.distance, 7);
    ed.setViewMode('walk');
    assert.equal(ed.viewMode, 'walk');
    assert.equal(ed.view.distance, MapEditor3D.WALK_DISTANCE);
    assert.equal(ed.seatPivot(), false, 'seatPivot never overrides Walk mode');
    const startFoot = ed._walkFootY;
    // Walk east up the sloped floor (+X when yaw=90): feet climb smoothly with terrain and eye stays at foot + WALK_EYE_HEIGHT.
    ed.walkStep(2, 0, 0);
    assert.ok(ed._walkFootY > startFoot + 1.2, `walk climbs sloped terrain (${startFoot} -> ${ed._walkFootY})`);
    assert.ok(Math.abs(ed.view.target.y - (ed._walkFootY + MapEditor3D.WALK_EYE_HEIGHT)) < 1e-6);
    assert.equal(ed.view.distance, MapEditor3D.WALK_DISTANCE);
    // Returning to Overview restores the original overview camera even after Inside -> Walk.
    ed.setViewMode('overview');
    assert.equal(ed.viewMode, 'overview');
    assert.equal(ed.view.distance, 80);
});

test('tunnels dig uphill, multi-grade 3D profiles, and support raising/lowering room and tunnel floor height', () => {
    const map = filled(80);
    // Dig diagonally uphill with positive slope (+0.25) from (10, 40) to (40, 20): floor climbs smoothly and stays walkable.
    const uphill = T.dig(map, E, [[10, 40], [40, 20]], { ...options, twists: 0, slope: 0.25 }).run;
    assert.ok(uphill.points.at(-1)[2] > 7, `uphill tunnel climbs (${uphill.points.at(-1)[2]})`);
    assert.equal(stopped(map, uphill), null, 'uphill diagonal tunnel is walkable');
    // Multi-grade free-dig 3D profile: flat -> uphill -> plateau in one stroke.
    const profile = [[10, 60, 0], [20, 60, 0], [35, 60, 4.5], [48, 60, 4.5]];
    const multi = T.dig(map, E, profile, { ...options, twists: 0, followHeights: true }).run;
    assert.equal(multi.points[0][2], 0);
    assert.ok(Math.abs(multi.points.at(-1)[2] - 4.5) < 0.1, `multi-grade tunnel reaches plateau (${multi.points.at(-1)[2]})`);
    assert.equal(stopped(map, multi), null, 'multi-grade 3D tunnel is walkable');
    // Raising a room's startFloor elevates the whole room cleanly.
    const room = T.dig(map, E, [[62, 60]], { ...options, room: true, width: 10, height: 6, startFloor: 2 });
    assert.equal(room.run.points[0][2], 2);
    const raised = T.update(map, E, room.index, { startFloor: 7 }).run;
    assert.equal(raised.points[0][2], 7);
});

test('solidRock floor and outer rock sheet clip cleanly to the curved cave wall contour with zero jutting corners', () => {
    const map = filled(40);
    T.dig(map, E, [[8, 20], [32, 20]], { ...options, width: 6, height: 6, slope: 0.15, twists: 0.3 });
    const frame = R.solidRockFrameFor(map);
    // Floor clipped to inside tunnels (f >= -0.18): every vertex stays inside/tucked at wall, never jutting into solid rock.
    const rawFloor = new THREE.PlaneGeometry(40, 40, 40, 40);
    rawFloor.rotateX(-Math.PI / 2);
    rawFloor.translate(20, 0, 20);
    const fPos = rawFloor.attributes.position.array;
    for (let i = 0; i < fPos.length; i += 3) fPos[i + 1] = R.terrainHeightAt(map, fPos[i], fPos[i + 2]);
    const clippedFloor = R.clipGroundToSolidRock(rawFloor, map);
    assert.ok(clippedFloor.index.count > 0 && clippedFloor.index.count < 40 * 40 * 6, 'floor is trimmed to tunnels only');
    const cp = clippedFloor.attributes.position.array;
    for (let i = 0; i < cp.length; i += 3) {
        const f = R.solidRockField(frame, cp[i], cp[i + 1] + 0.12, cp[i + 2]);
        assert.ok(f >= -0.25, `floor vertex stays inside wall contour (got f=${f.toFixed(3)})`);
    }
    // Outer editor rock sheet clipped to f <= -0.12: zero dark rectangle vertices intrude onto the open cave floor!
    const rawSheet = new THREE.PlaneGeometry(40, 40, 40, 40);
    rawSheet.rotateX(-Math.PI / 2);
    rawSheet.translate(20, 0.05, 20);
    const sPos = rawSheet.attributes.position.array;
    for (let i = 0; i < sPos.length; i += 3) sPos[i + 1] = R.terrainHeightAt(map, sPos[i], sPos[i + 2]) + 0.05;
    const clippedSheet = R.clipGeometryByField(rawSheet, (x, y, z) => R.solidRockField(frame, x, y + 0.08, z), -0.12, false);
    assert.ok(clippedSheet.index.count > 0, 'outer rock sheet still marks undug rock');
    const sp = clippedSheet.attributes.position.array;
    for (let i = 0; i < sp.length; i += 3) {
        const f = R.solidRockField(frame, sp[i], sp[i + 1] + 0.08, sp[i + 2]);
        assert.ok(f <= -0.05, `rock sheet vertex never pokes onto open cave floor (got f=${f.toFixed(3)})`);
    }
});

test('multi-level crossing tunnels (overpass & self-crossing spiral): no rock wall blocks the lower path, solid rock bridge separates levels, and both paths walk end-to-end', () => {
    const map = filled(60);
    // 1. Lower tunnel running East-West at y = 0 (width 5, height 5 -> ceiling y = 5)
    const lower = T.dig(map, E, [[8, 30], [52, 30]], { ...options, width: 5, height: 5, slope: 0, twists: 0, rough: 0.25 }).run;
    assert.equal(lower.points[0][2], 0);
    assert.equal(lower.points.at(-1)[2], 0);

    // 2. Climbing tunnel starting at (30, 52) at y = 0, rising steadily at slope +0.38 so it reaches y ~ 8.36 when crossing (30, 30) OVER the lower tunnel!
    const upper = T.dig(map, E, [[30, 52], [30, 8]], { ...options, width: 5, height: 5, slope: 0.38, twists: 0, rough: 0.25 }).run;
    const crossPt = upper.points.find(p => Math.abs(p[1] - 30) < 0.75);
    assert.ok(crossPt && crossPt[2] > 7.0, `upper tunnel stays elevated over lower tunnel (got y=${crossPt?.[2]})`);

    // 3. Lower tunnel's terrain floor at the crossing (30, 30) must stay flat near y = 0 — ZERO rock/floor wall blocking the lower path!
    const lowerFloorAtCross = R.terrainHeightAt(map, 30.5, 30.5);
    assert.ok(Math.abs(lowerFloorAtCross) < 0.35, `lower tunnel floor stays unobstructed at crossing (got terrain=${lowerFloorAtCross.toFixed(3)})`);

    // 4. Solid rock SDF forms a true 3D overpass: open lower cavity -> solid rock bridge slab -> open upper cavity!
    const frame = R.solidRockFrameFor(map);
    const upperY = crossPt[2];
    assert.ok(R.solidRockField(frame, 30.5, 1.5, 30.5) > 0.5, 'lower tunnel cavity is open at crossing');
    assert.ok(R.solidRockField(frame, 30.5, 6.2, 30.5) < -0.2, 'solid rock bridge slab separates lower ceiling from upper floor');
    assert.ok(R.solidRockField(frame, 30.5, upperY + 1.5, 30.5) > 0.5, 'upper tunnel cavity is open over bridge');

    // 5. BOTH tunnels are 100% walkable end-to-end across the crossing!
    assert.equal(stopped(map, lower), null, 'lower tunnel walks cleanly underneath the overpass with zero wall blocking it');
    assert.equal(stopped(map, upper), null, 'upper tunnel walks cleanly over the bridge above the lower tunnel');

    // 6. Walking sideways off the upper bridge into the solid wall beside it (still above the lower tunnel!) is blocked!
    const upperFloorAtCross = R.groundHeightAt(map, 30.5, 30.5, upperY);
    assert.ok(Math.abs(upperFloorAtCross - upperY) < 0.6, `upper deck height matches upper tunnel (got ${upperFloorAtCross.toFixed(2)} vs ${upperY.toFixed(2)})`);
    assert.equal(R.terrainBlocks(map, 30, 30, 34, 30, upperFloorAtCross), true, 'solid rock beside upper bridge blocks sideways exit');

    // 7. Clipped base floor drops vertical heightmap-curtain triangles, and overpass floor strip covers the upper deck seamlessly!
    const rawFloor = new THREE.PlaneGeometry(60, 60, 60, 60);
    rawFloor.rotateX(-Math.PI / 2);
    rawFloor.translate(30, 0, 30);
    const fp = rawFloor.attributes.position.array;
    for (let i = 0; i < fp.length; i += 3) fp[i + 1] = R.terrainHeightAt(map, fp[i], fp[i + 2]);
    const clippedBase = R.clipGroundToSolidRock(rawFloor, map);
    const cPos = clippedBase.attributes.position.array, cIdx = clippedBase.index.array;
    for (let i = 0; i < cIdx.length; i += 3) {
        const ya = cPos[cIdx[i] * 3 + 1], yb = cPos[cIdx[i + 1] * 3 + 1], yc = cPos[cIdx[i + 2] * 3 + 1];
        assert.ok(Math.max(ya, yb, yc) - Math.min(ya, yb, yc) <= 2.05, 'no vertical curtain triangles remain in lower tunnel');
    }
    const overDeck = R.buildSolidRockOverpassFloor(map, 60, 60, 0);
    assert.ok(overDeck && overDeck.index.count > 0, 'overpass floor deck geometry built for upper bridge');
    clippedBase.dispose();
    overDeck.dispose();

    // 8. Self-crossing spiral (single run climbing in a loop over its own start) keeps the lower start unobstructed!
    const spiralMap = filled(60);
    const spiralPts = [[20, 30, 0], [35, 30, 2], [42, 42, 4.5], [30, 48, 6.5], [20, 40, 8], [20, 20, 9]];
    const spiral = T.dig(spiralMap, E, spiralPts, { ...options, width: 5, height: 5, twists: 0, rough: 0.2, followHeights: true }).run;
    assert.ok(Math.abs(R.terrainHeightAt(spiralMap, 20.5, 30.5)) < 0.35, 'self-crossing spiral keeps lower pass at y=0');
    assert.equal(stopped(spiralMap, spiral), null, 'self-crossing spiral tunnel is walkable from bottom start all the way over its own overpass');
});
