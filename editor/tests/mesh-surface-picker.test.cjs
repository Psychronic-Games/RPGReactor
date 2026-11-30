// The surface picker: a triangle tree over a model that answers ray crossings,
// inside/outside, and "the middle of the flesh under this ray" quickly enough
// to snap a dragged rig marker on every pointer move.
const test = require('node:test');
const { cpuMicros, withinBudget } = require('./helpers/timing.cjs');
const assert = require('node:assert');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
global.self = global;
global.window = global;
require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
const THREE = global.THREE;
const { build, MeshSurfacePicker } = require(path.join(repoRoot, 'editor', 'src', 'database', 'MeshSurfacePicker.js'));

test('a ray through a box enters at its front, leaves at its back, and the flesh point is the middle', () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
    box.position.set(1, 2, 3);
    const root = new THREE.Group(); root.add(box);
    const picker = build(root, THREE);
    assert.equal(picker.count, 12, 'twelve triangles');
    const hits = picker.raycast(1, 2, 0, 0, 0, 1);
    assert.equal(hits.length, 2, 'in and out');
    assert.ok(Math.abs(hits[0].t - 2.9) < 1e-5 && hits[0].front, 'the front face first, facing the ray');
    assert.ok(Math.abs(hits[1].t - 3.1) < 1e-5 && !hits[1].front, 'the back face next, facing away');
    const flesh = picker.pickFlesh(1, 2, 0, 0, 0, 1, 1);
    assert.deepEqual(flesh.point.map(n => +n.toFixed(6)), [1, 2, 3], 'the middle of the box');
    assert.ok(Math.abs(flesh.thickness - 0.2) < 1e-5);
    assert.equal(picker.raycast(1, 2, 0, 0, 0, -1).length, 0, 'nothing behind the origin');
});

test('too thick to be a limb, or an open sheet, snaps just under the entry instead of far inside', () => {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 2));
    const picker = build(slab, THREE);
    const shallow = picker.pickFlesh(0, 0, -5, 0, 0, 1, 0.5);
    assert.ok(Math.abs(shallow.point[2] - (-1 + 0.01)) < 1e-6, 'a centimetre in from the front face');
    assert.equal(shallow.exit, null);
    const sheet = build(new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), THREE);
    const onSheet = sheet.pickFlesh(0.2, 0.3, 4, 0, 0, -1, 1);
    assert.ok(onSheet && Math.abs(onSheet.point[2] - (0 - 0.01)) < 1e-6, 'through the sheet by the inset');
});

test('inside answers by crossing parity along three axes, so a stray open seam does not decide', () => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12));
    ball.position.set(0.3, 0.2, 0.1);
    const picker = build(ball, THREE);
    assert.ok(picker.inside(0.3, 0.2, 0.1), 'the centre');
    assert.ok(picker.inside(0.3, 0.55, 0.1), 'near the top, still in');
    assert.ok(!picker.inside(0.3, 0.9, 0.1), 'above it');
    assert.ok(!picker.inside(2, 2, 2), 'far away');
    // A sheet beside the ball adds one crossing on one axis; the vote holds.
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(3, 3));
    sheet.position.set(0.3, 0.2, 2);
    const root = new THREE.Group(); root.add(ball.clone(), sheet);
    const both = build(root, THREE);
    assert.ok(both.inside(0.3, 0.2, 0.1), 'inside despite the sheet');
    assert.ok(!both.inside(0.3, 0.2, 1), 'outside despite the sheet');
});

test('a skinned mesh is read as posed and the tree stays fast on a large mesh', tc => {
    // A tall box skinned to one bone, then the bone slid sideways.
    const geometry = new THREE.BoxGeometry(0.2, 1, 0.2, 1, 40, 1);
    const count = geometry.getAttribute('position').count;
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(count * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const bone = new THREE.Bone();
    const skinned = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
    skinned.add(bone);
    skinned.bind(new THREE.Skeleton([bone]));
    bone.position.x = 2;
    skinned.updateMatrixWorld(true);
    bone.updateMatrixWorld(true);
    skinned.skeleton.update();
    const picker = build(skinned, THREE);
    assert.ok(picker.inside(2, 0, 0), 'the box moved with its bone');
    assert.ok(!picker.inside(0, 0, 0), 'and left its rest place');
    const big = new THREE.Mesh(new THREE.SphereGeometry(1, 400, 200));
    const started = cpuMicros();
    const large = build(big, THREE);
    const built = (cpuMicros() - started) / 1000;
    assert.ok(large.count > 150000, `${large.count} triangles`);
    const t = cpuMicros();
    for (let i = 0; i < 200; i++) large.raycast(-3, 0.001 * i, 0.002 * i, 1, 0, 0);
    const perRay = (cpuMicros() - t) / 1000 / 200;
    withinBudget(tc, perRay, 2, `a ray through ${large.count} triangles took ${perRay.toFixed(2)}ms`);
    withinBudget(tc, built, 3000, `built in ${built.toFixed(0)}ms`);
});

test('an empty object yields no picker and an empty tree answers nothing', () => {
    assert.equal(build(new THREE.Group(), THREE), null);
    const empty = new MeshSurfacePicker(new Float32Array(0));
    assert.deepEqual(empty.raycast(0, 0, 0, 1, 0, 0), []);
    assert.equal(empty.pickFlesh(0, 0, 0, 1, 0, 0, 1), null);
});

test('a dragged point keeps to the crossing nearest its own depth: a seat inside a closed cabin is not pulled onto the roof', () => {
    // A cabin: a closed shell, with a seat block inside it.
    const root = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.6));
    seat.position.set(0, -0.6, 0);
    root.add(shell, seat);
    const picker = build(root, THREE);
    const { nearestCrossing } = require(path.join(repoRoot, 'editor', 'src', 'database', 'MeshSurfacePicker.js'));
    // Straight down from 5 above: the roof at 4 (t), the seat's top at 5.4, its bottom at 5.8, the floor at 6.
    const hits = picker.raycast(0.1, 5, 0.17, 0, -1, 0); // (off the middle: a ray down a diagonal meets both its triangles)
    assert.deepEqual(hits.map(h => +h.t.toFixed(4)), [4, 5.4, 5.8, 6]);
    assert.equal(+nearestCrossing(hits, 5.3, 0.3).t.toFixed(4), 5.4, 'a dot by the seat lands on the seat, not the roof');
    assert.equal(+nearestCrossing(hits, 4.1, 0.3).t.toFixed(4), 4, 'a dot on the roof stays on the roof');
    assert.equal(nearestCrossing(hits, 4.8, 0.3), null, 'a dot in the cabin\'s air, far from any surface, slides at its own depth');
    assert.equal(nearestCrossing([], 1, 1), null);
});
