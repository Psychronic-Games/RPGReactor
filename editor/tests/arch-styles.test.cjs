'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '../..');

function loadRuntime() {
    class MapScene { clear() {} }
    const ctx = { console, Math, Number, Array, Object, Set, Map, WeakMap, String, RegExp, JSON, Float32Array, Uint16Array, Uint32Array, isFinite, parseInt, Reactor3D: { MapScene } };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'runtime/reactor_3d_world.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(REPO, 'runtime/reactor_3d_lighting.js'), 'utf8'), ctx);
    return ctx.Reactor3D;
}

const MapElevation = require(path.join(REPO, 'editor/src/utils/MapElevation.js'));

test('arch and tunnel support round, angular, pointed, and flat styles in runtime and editor', () => {
    const R = loadRuntime();
    assert.deepEqual(Array.from(R.ARCH_STYLES), ['round', 'angular', 'pointed', 'flat']);
    assert.deepEqual(MapElevation.ARCH_STYLES, ['round', 'angular', 'pointed', 'flat']);

    for (const kind of ['arch', 'tunnel']) {
        for (const style of R.ARCH_STYLES) {
            const raw = { kind, x: 5, y: 5, z: 0, rot: 0, size: [6, 5, 1], material: 'Stone', style };
            const normRt = R.normalizePiece(raw);
            const normEd = MapElevation.normalizePiece(raw);
            if (style === 'round') {
                assert.equal(normRt.style, undefined);
                assert.equal(normEd.style, undefined);
            } else {
                assert.equal(normRt.style, style);
                assert.equal(normEd.style, style);
            }
            assert.equal(R.shapeParams(normRt).style, style);

            const out = { positions: [], normals: [], uvs: [], colors: [], indices: [] };
            R.emitPiece(normRt, 0, out);
            assert.ok(out.positions.length > 0 && out.positions.every(Number.isFinite), `${kind}/${style} emits finite geometry`);
            assert.ok(out.indices.length > 0, `${kind}/${style} emits indexed triangles`);
        }
    }
});

test('archRoofAt and shapeHolds honor distinct opening profiles across arch styles', () => {
    const R = loadRuntime();
    // At shoulder corner du = 0.25: flat is highest (0.86), angular is cleanly chamfered above round
    const rRound = R.archRoofAt(0.25, 'round');
    const rAngular = R.archRoofAt(0.25, 'angular');
    const rPointed = R.archRoofAt(0.25, 'pointed');
    const rFlat = R.archRoofAt(0.25, 'flat');
    assert.ok(rFlat > rAngular && rAngular > rRound, `expected flat(${rFlat}) > angular(${rAngular}) > round(${rRound}) at shoulder`);
    assert.ok(R.archRoofAt(0, 'pointed') > R.archRoofAt(0, 'round'), 'pointed apex rises higher than semicircle');

    // Verify lighting/camera shapeHolds matches opening at shoulder (x=5.5 + 0.25*10 = 8.0, y = 0.80 * 10 = 8.0)
    const map = { width: 16, height: 16, reactor3d: { elevation: new Array(256).fill(0) } };
    const roundArch = R.normalizePiece({ kind: 'arch', x: 5, y: 5, z: 0, size: [10, 10, 1], material: 'Stone', style: 'round' });
    const flatArch = R.normalizePiece({ kind: 'arch', x: 5, y: 5, z: 0, size: [10, 10, 1], material: 'Stone', style: 'flat' });
    assert.equal(R.shapeHolds(map, roundArch, 8.0, 8.0, 5.5, 0), true, 'round arch is solid at upper shoulder');
    assert.equal(R.shapeHolds(map, flatArch, 8.0, 8.0, 5.5, 0), false, 'flat portal is open at upper shoulder');
});
