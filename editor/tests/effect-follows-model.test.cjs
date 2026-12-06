/**
 * Database > 3D Models: an effect the author set to follow the whole model stays there.
 * The Follows list writes a marker (`anchor.wholeModel`) into model.json when "the model's
 * origin" is chosen; without the marker an origin anchor is an old file's, and is moved onto
 * the carved part that contains it, as before.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const ctx = { console, module: { exports: {} }, require, process, setTimeout, performance: { now: () => 0 } };
ctx.globalThis = ctx; ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'runtime', 'libs', 'three.js'), 'utf8'), ctx);
const THREE = ctx.THREE || ctx.module.exports;
global.THREE = THREE;
const Editor = require('../src/database/Database3DEditor.js');

/** A model with one carved part, a unit box named Turret around the origin. */
function fixture() {
    const e = new Editor({}, { currentProject: {} });
    const object = new THREE.Group();
    const turret = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    turret.name = 'Turret';
    turret.userData.parts = [{ name: 'Turret', pivot: [0, 0, 0] }];
    object.add(turret);
    e._object = object;
    e.customParts = [{ name: 'Turret' }];
    e._modelSpan = () => 1;
    e._anchorNode = name => object.getObjectByName(name);
    return e;
}

test('the marker is written only when the author picks the model\'s origin', () => {
    const offset = [0.1, 0.2, 0];
    assert.deepEqual(Editor.followAnchor('', offset, { part: 'Turret', offset }), { part: '', offset, wholeModel: true }, 'from a part to the origin');
    assert.deepEqual(Editor.followAnchor('Turret', offset, { part: '', offset, wholeModel: true }), { part: 'Turret', offset }, 'a part never carries it');
    assert.deepEqual(Editor.followAnchor('', offset, { part: '', offset }), { part: '', offset }, 'nothing chosen: an old file gains nothing');
    assert.deepEqual(Editor.followAnchor('', offset, { part: '', offset, wholeModel: true }), { part: '', offset, wholeModel: true }, 'chosen before: kept');
    // Moving the dot keeps what the effect follows and chooses nothing.
    assert.deepEqual(Editor.followAnchor('', offset, { part: '', offset, wholeModel: true }, true), { part: '', offset, wholeModel: true });
    assert.deepEqual(Editor.followAnchor('', offset, { part: '', offset }, true), { part: '', offset });
    assert.equal(Editor.followsWholeModel({ part: 'Turret', offset, wholeModel: true }), false);
    assert.equal(Editor.followsWholeModel({ part: '', offset, wholeModel: 1 }), false, 'only the marker as it is written');
});

test('an old file\'s origin anchor inside a carved part moves onto the part, as before', () => {
    const e = fixture();
    const work = { name: 'Lamp', anchor: { part: '', offset: [0, 0, 0] } };
    e._healAnchorBinding(work);
    assert.equal(work.anchor.part, 'Turret');
    assert.equal('wholeModel' in work.anchor, false);
});

test('an anchor the author set to follow the whole model is left where it is', () => {
    const e = fixture();
    const work = { name: 'Lamp', anchor: { part: '', offset: [0, 0, 0], wholeModel: true } };
    e._healAnchorBinding(work);
    assert.deepEqual(work.anchor, { part: '', offset: [0, 0, 0], wholeModel: true });
    // The pass over every effect (after a part is carved) leaves it too, and saves nothing for it.
    e.rawEffects = [work];
    e.saveRules = () => { throw new Error('nothing changed, nothing to save'); };
    e._healAllAnchorBindings();
    assert.equal(work.anchor.part, '');
});

/** A base with an arm on it, the arm turned, and a screen at the arm's tip: each its own carved part. */
function armFixture() {
    const e = new Editor({}, { currentProject: {} });
    const object = new THREE.Group();
    const piece = (name, size, at) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial());
        mesh.name = name;
        mesh.position.set(...at);
        mesh.userData.parts = [{ name, pivot: at }];
        object.add(mesh);
        return mesh;
    };
    piece('Base', [4, 1, 4], [0, 0.5, 0]);
    const arm = piece('Arm', [0.5, 3, 0.5], [0, 2.5, 0]);
    arm.rotation.z = 0.3;
    e._object = object;
    e._anchorNode = name => object.getObjectByName(name);
    return { e, object, arm };
}
const where = (e, anchor) => {
    const frame = (anchor.part && e._anchorNode(anchor.part)) || e._object;
    frame.updateWorldMatrix(true, false);
    return frame.localToWorld(new THREE.Vector3(...anchor.offset));
};

test('Follows ticked: an effect rides the part it sits on, and stays exactly where it is', () => {
    const { e } = armFixture();
    // Placed on the whole model (as an effect placed before the arm was carved), up on the arm.
    const work = { anchor: { part: '', offset: [0.1, 3.2, 0.1] } };
    const before = where(e, work.anchor);
    e._rebindEffect(work, false);
    assert.equal(work.anchor.part, 'Arm', 'the arm, the smallest part that holds it');
    assert.ok(where(e, work.anchor).distanceTo(before) < 0.002, 'not moved');
    // Just off the arm's side (a light in front of a screen): the nearest part within reach.
    const light = { anchor: { part: '', offset: [0.7, 3, 0] } };
    e._rebindEffect(light, false);
    assert.equal(light.anchor.part, 'Arm');
    // Unticked: the whole model, marked so, still where it was.
    e._rebindEffect(work, true);
    assert.deepEqual([work.anchor.part, work.anchor.wholeModel], ['', true]);
    assert.ok(where(e, work.anchor).distanceTo(before) < 0.002);
    // Far from every part: nothing to ride.
    assert.equal(e._partUnder(new THREE.Vector3(30, 0, 0)), '');
});

test('the Follows row is a checkbox, and a move of the effect rides what it is moved onto', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'database', 'Database3DEditor.js'), 'utf8');
    assert.doesNotMatch(source, /class="r3d-fx-part"/, 'no list of part names to choose from');
    assert.match(source, /<input type="checkbox" class="r3d-fx-ride"\$\{riding \? ' checked' : ''\}>/);
    assert.match(source, /q\('\.r3d-fx-ride'\)\.addEventListener\('change', event => \{\n\s*this\._rebindEffect\(work, !event\.target\.checked\);/);
    assert.match(source, /if \(!Database3DEditor\.followsWholeModel\(work\.anchor\)\) this\._rebindEffect\(work, false\);/, 'a drag of the dot');
    assert.match(source, /if \(moved && this\._effectWork && !Database3DEditor\.followsWholeModel\(this\._effectWork\.anchor\)\) this\._rebindEffect\(this\._effectWork, false\);/, 'a drag of its arrows');
    assert.match(source, /if \(whole\) work\.anchor\.wholeModel = true;\n\s*return true;/, 'placed on the model, an effect left with the whole model stays so');
    assert.match(source, /const anchor = this\._newEffectAnchor\(\) \|\| \{ part: '', offset: \[0, 0, 0\] \};/, 'a new effect starts on the model in view');
});
