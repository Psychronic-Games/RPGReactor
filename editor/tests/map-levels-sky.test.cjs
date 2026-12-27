'use strict';
// Open sky between two maps (`surround.levels.<side>.sky`): no ground anywhere between them (a sky map over a
// landscape, space over the sky). The map there is built whole and flown into without a break where the middle
// of the gap is passed (runtime/reactor_3d_surround.js); the camera is not held under its ground.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const R = require(path.join(root, 'runtime/reactor_3d.js'));
const plain = value => JSON.parse(JSON.stringify(value));
const map = levels => ({ width: 120, height: 120, reactor3d: { room: { height: 30 }, surround: { levels } } });

test('an open-sky level is read as such, and only `sky: true` makes one', () => {
    assert.deepEqual(plain(R.normalizeLevels({ above: { map: 14, gap: 100, x: -60, y: -60, sky: true } })), { above: { map: 14, gap: 100, x: -60, y: -60, sky: true } });
    assert.deepEqual(plain(R.normalizeLevels({ above: { map: 14, sky: 'yes' } })), { above: { map: 14, gap: 0 } });
});

test('its crossing is half way up the gap, as a level with no opening', () => {
    const data = map({ above: { map: 14, gap: 100, sky: true } });
    const above = R.levelsOf(data).above;
    assert.equal(above.sky, true);
    const rise = R.levelRise(data, 'above', above);
    assert.equal(rise, 30 + R.LEVEL_FLOOR + 100, 'the lower map\'s top, the floor and the gap');
    assert.equal(R.levelMiddle(data, 'above', above, undefined, true), rise / 2);
    assert.equal(R.levelExit(data, 10, 10, rise / 2 - 1), null, 'under the middle: still here');
    assert.equal(R.levelExit(data, 10, 10, rise / 2 + 1).mapId, 14, 'past it: the map over');
});

test('the levels read again when only `sky` changes', () => {
    const data = map({ above: { map: 14, gap: 100 } });
    assert.equal(R.levelsOf(data).above.sky, undefined);
    data.reactor3d.surround.levels.above.sky = true;
    assert.equal(R.levelsOf(data).above.sky, true);
});

test('under an open sky the camera is not held under the map over\'s ground', () => {
    const camera = { position: { y: 500 }, lookAt() {}, updateMatrixWorld() {} };
    assert.equal(R.clearCameraLevel(camera, { x: 0, y: 0, z: 0 }, map({ above: { map: 14, gap: 100, sky: true } })), false);
    assert.equal(camera.position.y, 500);
    assert.equal(R.clearCameraLevel(camera, { x: 0, y: 0, z: 0 }, map({ above: { map: 14, gap: 100, openings: [{ x: 1, y: 1, w: 2, h: 2 }] } })), true, 'through openings, as before');
});

test('a placed model goes below height 0 only on a map with no ground, and a map over keeps those to itself', () => {
    const fs = require('node:fs');
    const lift = (sidecar, z) => R.normalizeProp({ name: 'Props/Orbit Planet', x: 1, y: 1, z }, { width: 10, height: 10, reactor3d: sidecar }).z;
    assert.equal(lift({ space: true }, -500), -500, 'in space: a planet under the orbit');
    assert.equal(lift({ noGround: true }, -40), -40, 'under an open sky');
    assert.equal(lift({}, -40), 0, 'on the ground: no lower than it');
    assert.equal(lift({ space: true }, -900), -R.PROP_MAX_LIFT);
    const Elevation = require(path.join(root, 'editor/src/utils/MapElevation.js'));
    const placed = Elevation.normalizeProp({ id: 1, name: 'Props/Orbit Planet', x: 1, y: 1, z: -500 }, { width: 10, height: 10, reactor3d: { space: true } });
    assert.equal(placed.z, -500, 'the editor keeps it too');
    assert.equal(Elevation.normalizeProp({ id: 1, name: 'P', x: 1, y: 1, z: -5 }, { width: 10, height: 10, reactor3d: {} }).z, 0);
    const surround = fs.readFileSync(path.join(root, 'runtime/reactor_3d_surround.js'), 'utf8');
    assert.match(surround, /if \(body\.side === "above" && event\.reactorProp && L\.pastCrossing\(map, event\.reactorProp\)\) continue;/,
        'a map above does not stand what hangs past its crossing down: from beneath it would show under the map played');
    const upper = { width: 240, height: 240, reactor3d: { room: { height: 30 }, surround: { levels: { below: { map: 12, gap: 200, sky: true } } } } };
    const middle = R.levelMiddle(upper, 'below', R.levelsOf(upper).below, undefined, true);
    assert.equal(R.Levels.pastCrossing(upper, { z: middle + 5 }), false, 'a cloud under its floor but over the crossing shows from below');
    assert.equal(R.Levels.pastCrossing(upper, { z: middle - 5 }), true);
    assert.equal(R.Levels.pastCrossing({ reactor3d: {} }, { z: -1 }), true, 'with no map under: its floor');
    assert.match(surround, /fromSpace = body\.side === "below" && !!\(played && played\.reactor3d && played\.reactor3d\.space\)/, 'from space, a map below stands no models');
});

test('in a battle in the air the camera stays the flight\'s', () => {
    const feel = require('node:fs').readFileSync(path.join(root, 'runtime/reactor_vehicles_feel.js'), 'utf8');
    assert.match(feel, /fight\.isHere\(\) && !fight\._air;/);
});

test('Map Properties keeps an open sky through a save, writes it into the map over or under, and has its checkbox', () => {
    const fs = require('node:fs'), os = require('node:os'), vm = require('node:vm');
    const context = { console, Reactor3D: R, document: { readyState: 'complete', getElementById: () => null }, module: { exports: {} } };
    context.globalThis = context; vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(root, 'editor/src/utils/MapEdges.js'), 'utf8'), context);
    const E = context.RRMapEdges;
    const surround = { style: 'none', levels: { above: { map: 14, gap: 100, x: -60, y: -60, sky: true } } };
    const view = E.read({ id: 12, width: 120, height: 120, reactor3d: { surround } });
    assert.equal(view.levels.above.sky, true);
    const saved = E.patch(surround, { levels: { above: Object.assign({}, view.levels.above, { gap: 110 }) } });
    assert.deepEqual(plain(saved.levels.above), { map: 14, gap: 110, x: -60, y: -60, sky: true }, 'a change to the gap keeps the open sky');
    assert.equal('sky' in E.patch(saved, { levels: { above: Object.assign({}, view.levels.above, { sky: false }) } }).levels.above, false, 'unticked: gone');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-sky-'));
    try {
        fs.mkdirSync(path.join(dir, 'data'));
        fs.writeFileSync(path.join(dir, 'data', 'Map014.json'), '{}');
        fs.writeFileSync(path.join(dir, 'data', 'Map014.r3d.json'), JSON.stringify({ version: 1 }));
        assert.deepEqual(plain(E.linkBack(fs, path, dir, { id: 12, reactor3d: { surround } })), [14]);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'Map014.r3d.json'), 'utf8')).surround.levels.below, { map: 12, gap: 100, x: 60, y: 60, sky: true });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const bar = fs.readFileSync(path.join(root, 'editor/src/BuildHotbar.js'), 'utf8');
    assert.match(bar, /class="rr-build-lsky" data-side="\$\{side\}"/);
    assert.ok(bar.includes("tt('Open sky')"));
});

test('a map handed over as a level shows its models by the same rule, and shows them again when played', () => {
    const L = R.Levels, base = R.PROP_EVENT_BASE;
    const holder = () => ({ object: { visible: true } });
    const held = new Map([['e' + (base + 1), holder()], ['e' + (base + 2), holder()], ['e3', holder()]]);
    const map = { events: { [base + 1]: { reactorProp: { z: -500 } }, [base + 2]: { reactorProp: { z: 20 } }, 3: {} } };
    const scene = { _modelInstances: held }, was = global.$dataMap;
    try {
        global.$dataMap = { reactor3d: {} };
        L.shade(scene, 'above', map);
        assert.deepEqual([...held.values()].map(h => h.object.visible), [false, true, true], 'over the map played: not what hangs under its floor');
        global.$dataMap = { reactor3d: { space: true } };
        L.shade(scene, 'below', map);
        assert.deepEqual([...held.values()].map(h => h.object.visible), [false, false, true], 'under a map in space: no models, events kept');
        L.shade(scene, null, map);
        assert.deepEqual([...held.values()].map(h => h.object.visible), [true, true, true], 'played again: all back');
    } finally { global.$dataMap = was; }
});

test('flown out of a battle in the air over a border or a level, the battle is escaped where it can be, then the crossing follows', () => {
    const fs = require('node:fs'), vm = require('node:vm');
    const source = fs.readFileSync(path.join(root, 'runtime/reactor_objects_map.js'), 'utf8');
    const start = source.indexOf('Game_Player.prototype.fightHolds = function() {'), end = source.indexOf('\n};\n', start) + 3;
    const run = fight => {
        const context = { Game_Player: function() {}, $gameFight: fight };
        vm.createContext(context);
        vm.runInContext(source.slice(start, end), context);
        return context.Game_Player.prototype.fightHolds.call({});
    };
    let retreats = 0;
    const fight = extra => Object.assign({ isHere: () => true, canRetreat: () => true, commandRetreat: () => { retreats++; }, _air: { craft: 1 } }, extra);
    assert.equal(run(null), false, 'no battle: free to go');
    assert.equal(run(fight()), true, 'held while the battle ends');
    assert.equal(retreats, 1, 'an escape is asked for');
    run(fight({ canRetreat: () => false })); run(fight({ _air: null })); run(fight({ _ending: true }));
    assert.equal(retreats, 1, 'not where it cannot be escaped, on the ground, or already ending');
    assert.equal((source.match(/if \(this\.fightHolds\(\)\) return false;/g) || []).length, 3, 'the border, the level and a custom opening all ask, after finding their exit');
});

test('under open sky only the map played draws a sky, and near a crossing the two meet half and half', () => {
    const L = R.Levels;
    const material = () => ({ transparent: false, opacity: 1, needsUpdate: false, userData: { rrSkyWindow: { value: 1 } } });
    const sky = { visible: true, material: material(), position: { set(x, y, z) { this.at = [x, y, z]; } }, updateMatrix() {} };
    const data = map({ above: { map: 14, gap: 100, sky: true } }), level = R.levelsOf(data).above;
    const middle = R.levelMiddle(data, 'above', level, undefined, true);
    const body = { scene: { _sky: sky }, offset: { x: 60, z: 60 }, rise: 130 };
    assert.equal(L.skyBlend(body, data, 'above', level, undefined, { x: 0, y: middle - L.BLEND - 1, z: 0 }), 1);
    assert.equal(sky.visible, false, 'far from the crossing: the other map\'s sky is not drawn');
    assert.equal(L.skyBlend(body, data, 'above', level, undefined, { x: 0, y: middle, z: 0 }), 0.5, 'at the middle: half');
    assert.equal(sky.visible, true);
    assert.equal(sky.material.userData.rrSkyWindow.value, 0, 'seen whole, not through openings');
    assert.deepEqual(sky.position.at, [-60, middle - 130, -60], 'stood round the eye');
    const mine = { material: material() };
    L.fade(mine, 0.7);
    assert.equal(mine.material.transparent, true); assert.equal(mine.material.opacity, 0.7);
    L.fade(mine, 1);
    assert.equal(mine.material.transparent, false, 'whole again away from the crossing');
    const fs = require('node:fs');
    assert.match(fs.readFileSync(path.join(root, 'runtime/reactor_3d.js'), 'utf8'), /float rrPole = smoothstep\(0\.62, 0\.93, abs\(normalize\(vRRSkyAt - cameraPosition\)\.y\)\);/, 'the sky picture\'s pinched poles are blended away');
});

test('the flight sights stand over the map\'s picture, also after a map is entered while flying', () => {
    const feel = require('node:fs').readFileSync(path.join(root, 'runtime/reactor_vehicles_feel.js'), 'utf8');
    assert.match(feel, /kids\.indexOf\(sights\.ring\) < kids\.indexOf\(map\)/);
    assert.match(feel, /scene\.addChildAt\(sights\.ring/);
    assert.match(feel, /isMoving\(\)\)\) \{ showSights\(false\); return unclear\(\); \}/, 'hidden while a battle on the ground has the camera');
});

test('a level below hides models far outside its openings and restores them when played again', () => {
    const L = R.Levels, base = R.PROP_EVENT_BASE;
    const holder = () => ({ object: { visible: true } });
    const held = new Map([
        ['e' + (base + 1), holder()],
        ['e' + (base + 2), holder()],
        ['e5', holder()]
    ]);
    const data = {
        events: {
            [base + 1]: { reactorProp: { x: 3, y: 8, z: 0, size: 3 } },
            [base + 2]: { reactorProp: { x: 35, y: 30, z: 0, size: 12 } },
            5: { x: 40, y: 25 }
        }
    };
    const scene = { _modelInstances: held }, was = global.$dataMap;
    try {
        global.$dataMap = { reactor3d: {} };
        L.shade(scene, 'below', data, [{ x: 2, y: 7, w: 3, h: 3 }]);
        assert.deepEqual([...held.values()].map(h => h.object.visible), [true, false, false], 'near-opening prop stays visible, distant underground prop and event hide');
        L.shade(scene, null, data);
        assert.deepEqual([...held.values()].map(h => h.object.visible), [true, true, true], 'all models restored on return to the map');
    } finally { global.$dataMap = was; }
});
