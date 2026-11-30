'use strict';
// Database › 3D Models plays a model's spin and pose rules on a preview built the way the game builds one: the
// base transform (model.json `transform`) on first, then the carve. A part's pivot is in the space that transform
// makes; carved before it, the preview put every pivot off by the offset, and Shuttle One's lift fans (offset 0.148
// along the model) turned about a point beside their hubs, wobbling round it, while the game spun them in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
global.self = global;
global.window = global;
require(path.join(root, 'runtime', 'libs', 'three.js'));
const THREE = global.THREE;
const Reactor3D = require(path.join(root, 'runtime', 'reactor_3d.js'));
global.Reactor3D = Reactor3D;
const Editor = require(path.join(root, 'editor', 'src', 'database', 'Database3DEditor.js'));

// A body and, beside it, a fan disc around (1, 0.5, 0) in the file's own space, its mesh recentred under the root.
function toyModel() {
    const object = new THREE.Group();
    const ring = [];
    for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2, b = (i + 1) / 6 * Math.PI * 2;
        ring.push(1, 0.5, 0, 1 + 0.3 * Math.cos(a), 0.5, 0.3 * Math.sin(a), 1 + 0.3 * Math.cos(b), 0.5, 0.3 * Math.sin(b));
    }
    const body = [-1, 0, -1, 0, 0, 1, 0, 1, 0];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(body.concat(ring)), 3));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.position.set(0.1, 0, 0);
    object.add(mesh);
    return object;
}

const offset = [0, 0, -0.15];
// The pivot as the Prop Builder writes it and the game reads it: the hub where the transform puts it.
const sidecar = {
    transform: { offset },
    parts: [{ name: 'Fan', pivot: [1.1, 0.5, -0.15], meshes: { 0: [[1, 6]] } }],
    animations: [{ name: 'Rotor', type: 'spin', trigger: 'always', part: 'Fan', axis: 'y', speed: 1080 }]
};

function hubAfterSpin(object) {
    const binding = Reactor3D.prepareModelInstance(object);
    const rules = Reactor3D.readModelAnimationRules(sidecar);
    const fan = () => { let found = null; object.traverse(node => { if (node.name === 'Fan') found = node; }); return found; };
    const hub = () => { object.updateMatrixWorld(true); return new THREE.Vector3(1, 0.5, 0).applyMatrix4(fan().matrixWorld); };
    const before = hub();
    for (let frame = 1; frame <= 7; frame++) Reactor3D.applyModelAnimation(binding, rules, { frame, moving: false, distance: 0, scale: 1, action: null });
    return { before, after: hub() };
}

test('the preview carves after the base transform, as the game does, so a fan spins about its own hub', () => {
    // The editor's own steps, in its order: the transform's place, turn and size (_baseShape), then the carve.
    const self = { rawTransform: sidecar.transform, _transformWork: null };
    assert.deepEqual(Editor.prototype._baseShape.call(self), { offset, rotate: [0, 0, 0], scale: 1 });
    const editor = toyModel();
    Reactor3D.applyModelTransform(editor, Editor.prototype._baseShape.call(self));
    Reactor3D.carveModelParts(editor, Reactor3D.readModelParts(sidecar));
    Reactor3D.applyPivotOverrides(editor, Reactor3D.readModelPivots(sidecar));
    const spun = hubAfterSpin(editor);
    assert.ok(spun.before.distanceTo(new THREE.Vector3(1.1, 0.5, -0.15)) < 1e-6, 'the hub where the game draws it');
    assert.ok(spun.after.distanceTo(spun.before) < 1e-6, `the hub stays put while the fan turns (moved ${spun.after.distanceTo(spun.before)})`);

    // Carved first and transformed after, as the preview was: the pivot misses the offset and the hub circles.
    const old = toyModel();
    Reactor3D.carveModelParts(old, Reactor3D.readModelParts(sidecar));
    Reactor3D.applyModelTransform(old, Reactor3D.readModelTransform(sidecar));
    const wobble = hubAfterSpin(old);
    assert.ok(wobble.after.distanceTo(wobble.before) > 0.05, 'the old order wobbled the fan round a point beside it');
});

test('the page builds its instance, and measures a part for a pivot preset, in that order', () => {
    const source = fs.readFileSync(path.join(root, 'editor', 'src', 'database', 'Database3DEditor.js'), 'utf8');
    const rebuild = source.slice(source.indexOf('    _rebuildInstance() {'), source.indexOf('    /** End everything owned by the selected model'));
    const placed = rebuild.indexOf('Reactor3D.applyModelTransform(object, this._baseShape());');
    assert.ok(placed > 0, 'the transform goes on the new instance');
    assert.ok(placed < rebuild.indexOf('Reactor3D.carveModelParts(object'), 'before the carve');
    assert.ok(placed < rebuild.indexOf('Reactor3D.applyModelRig(object, rig);'), 'and before a rig, as the game does');
    const bounds = source.slice(source.indexOf('    _partBounds(part) {'), source.indexOf('    /** Overlay tinting the selected triangles'));
    assert.match(bounds, /Reactor3D\.applyModelTransform\(scratch, this\._baseShape\(\)\);\n            this\._object = scratch;/);
});
