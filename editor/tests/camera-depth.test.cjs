'use strict';
// The camera's depth range follows its distance (runtime/reactor_3d.js, Reactor3D.fitCameraDepth): the Tactical view
// zoomed out some 300 tiles with a near plane of 0.1 spent the depth buffer's precision, and wall tops a hair under
// their roofs showed through in stripes (the owner, 2026-11-29). Close, it is the stock 0.1 to 500.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

global.self = global; global.window = global;
require(path.resolve(__dirname, '..', '..', 'runtime/libs/three.js'));
const THREE = global.THREE;
const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));

test('the near plane moves out with the camera\'s distance and back for a close view; the far one holds what is past the focus', () => {
    const camera = new THREE.PerspectiveCamera(15, 16 / 9, 0.1, 500);
    R.fitCameraDepth(camera, 294);
    assert.ok(camera.near > 5 && camera.near < 7, 'about 6 tiles out at 294: ' + camera.near);
    assert.ok(camera.far >= 470, 'the far plane past the focus: ' + camera.far);
    // The projection matches the planes (the depth effects read them from the camera).
    const m = camera.projectionMatrix.elements;
    assert.ok(Math.abs(m[14] / (m[10] - 1) - camera.near) < 1e-6, 'projection rebuilt');
    R.fitCameraDepth(camera, 0);
    assert.deepEqual([camera.near, camera.far], [R.CAMERA_NEAR, R.CAMERA_FAR], 'a close view: the stock range');
    R.fitCameraDepth(camera, 3);
    assert.equal(camera.near, R.CAMERA_NEAR, 'nothing moves for an ordinary third-person distance');
    // A small change leaves the projection alone.
    R.fitCameraDepth(camera, 294);
    const before = camera.projectionMatrix.elements.slice();
    R.fitCameraDepth(camera, 296);
    assert.deepEqual(camera.projectionMatrix.elements.slice(), before);
});
