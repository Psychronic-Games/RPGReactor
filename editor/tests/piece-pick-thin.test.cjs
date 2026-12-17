'use strict';
// Select and Eraser take the piece that was clicked, even a thin one inside its cell:
// a ladder's rungs stand a hair from the wall they climb (owner, 2026-12-16: on the
// Reactor room's ladder at (2, 8), a click on the rungs selected the wall at (1, 8)).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const THREE = require('./helpers/three.cjs');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'MapEditor3D.js'), 'utf8');
const body = /\n    (pieceTargetAt\(clientX, clientY, options = \{\}\) \{[\s\S]*?\n    \})\n/.exec(source);
assert.ok(body, 'pieceTargetAt found in MapEditor3D.js');
const pieceTargetAt = new Function('THREE', 'Reactor3D', 'RRMapElevation', 'return function ' + body[1])(
    THREE, { pieceBaseAt: () => 0 }, { PIECE_MAX_LEVEL: 240 });

/** The target for a click whose ray struck a piece face at `point` with `normal`. */
function targetFor(point, normal, mode = 'select') {
    const view = {
        currentMap: () => ({ width: 20, height: 20 }),
        mapScene: {}, camera: {},
        canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) },
        _raycaster: { setFromCamera() {}, ray: { intersectPlane: () => null } },
        raycastMapMeshes: () => ({ point: new THREE.Vector3(...point), object: { userData: { pieces: true } }, triangle: 0 }),
        triangleNormal: () => new THREE.Vector3(...normal),
        pieceManager: () => ({ mode, level: 0 }),
    };
    return pieceTargetAt.call(view, 50, 50, mode === 'build' ? {} : { erase: true });
}

test('a click on the face of a ladder against a wall is the ladder\'s cell, not the wall\'s', () => {
    // The ladder at (2, 8) climbs west against the wall at (1, 8); its rungs face east at x 2.14.
    const t = targetFor([2.14, 1.5, 8.5], [1, 0, 0]);
    assert.deepEqual([t.x, t.y, t.z], [2, 8, 1]);
    // A rail's side (facing north or south) inside the cell is the ladder's cell too.
    const rail = targetFor([2.5, 0.4, 8.14], [0, 0, -1]);
    assert.deepEqual([rail.x, rail.y], [2, 8]);
});

test('a wall\'s face is still its own cell, from either side, and placing goes beyond it', () => {
    assert.equal(targetFor([2, 1.5, 8.5], [1, 0, 0]).x, 1, 'east face of the wall at x 1');
    assert.equal(targetFor([2, 1.5, 8.5], [-1, 0, 0]).x, 2, 'west face of a wall at x 2');
    assert.equal(targetFor([2, 1.5, 8.5], [1, 0, 0], 'build').x, 2, 'placing beside the wall at x 1');
});

test('a top struck is the level under it: a rung\'s as well as a block\'s', () => {
    assert.equal(targetFor([2.5, 3.29, 8.1], [0, 1, 0]).z, 3, 'a low rung of level 3');
    assert.equal(targetFor([2.5, 3.79, 8.1], [0, 1, 0]).z, 3, 'a high rung of level 3');
    assert.equal(targetFor([4.5, 4, 4.5], [0, 1, 0]).z, 3, 'the top of a block at level 3');
});
