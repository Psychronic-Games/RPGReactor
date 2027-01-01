'use strict';
// Vehicle rider, one of the Rig tool's kinds (Database › 3D Models): a rider's dots (the seat, the two grips, the two
// footrests), which are the first seat of the model's `vehicle` block that the game seats a rider by. They bind
// nothing, so a vehicle keeps its carved parts; left and right mirror across the vehicle's own middle.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ModelRigger = require('../src/database/ModelRigger.js');
const Editor = require('../src/database/Database3DEditor.js');
const RRVehicles = require('../src/event/VehicleSetup.js');
const root = path.join(__dirname, '..', '..');
const plain = value => JSON.parse(JSON.stringify(value));

test('the rider is a marker-only kind of five dots, listed with the others', () => {
    const rider = ModelRigger.TEMPLATES.rider;
    assert.ok(rider && rider.markersOnly && rider.vehicle);
    assert.deepStrictEqual(rider.markers.map(marker => marker.key), ['seat', 'handL', 'handR', 'footL', 'footR']);
    assert.deepStrictEqual(rider.markers.map(marker => marker.mirror || ''), ['', 'handR', 'handL', 'footR', 'footL']);
    assert.ok(rider.markers.every(marker => marker.surface), 'each lands on the surface under the pointer');
    assert.deepStrictEqual(rider.bones({}), [], 'nothing is bound');
    const listed = ModelRigger.templates();
    assert.deepStrictEqual(listed.filter(entry => entry.vehicle).map(entry => entry.id), ['rider', 'sitter'], 'a rider, and someone on furniture');
    assert.strictEqual(listed.find(entry => entry.id === 'rider').bones, false);
    assert.strictEqual(listed.find(entry => entry.id === 'humanoid').vehicle, false);
});

test('with only a size to go by, the dots start along the longer side, a pair either side of the middle', () => {
    for (const [size, long, wide] of [[{ x: 4, y: 2, z: 1 }, 0, 2], [{ x: 1, y: 2, z: 4 }, 2, 0]]) {
        const m = ModelRigger.defaultMarkers(size, 'rider');
        assert.strictEqual(m.seat[wide], 0, 'the seat on the middle line');
        assert.ok(m.handL[long] > m.seat[long], 'the grips ahead of the seat');
        assert.strictEqual(m.handL[wide], -m.handR[wide]);
        assert.strictEqual(m.footL[wide], -m.footR[wide]);
        assert.ok(m.footL[1] < m.seat[1] && m.seat[1] < m.handL[1], 'rests below the seat, grips above');
    }
    const links = ModelRigger.previewLinks(ModelRigger.defaultMarkers({ x: 4, y: 2, z: 1 }, 'rider'), 'rider');
    assert.strictEqual(links.length, 4, 'a stick figure: the seat to each hand and each foot');
});

test('a dot\'s twin is across the vehicle\'s own middle, whichever way its file faces', () => {
    const mirror = (self, point) => Editor.prototype._rigMirrorPoint.call(self, point);
    // A motorcycle whose front is along x: left and right are across z.
    assert.deepStrictEqual(mirror({ _rigTemplate: 'rider', _riderLeft: [0, 0, 1] }, { x: -0.46, y: 1.05, z: 0.38 }), [-0.46, 1.05, -0.38]);
    assert.deepStrictEqual(mirror({ _rigTemplate: 'rider', _riderLeft: [-1, 0, 0] }, { x: 0.3, y: 1, z: 2 }), [-0.3, 1, 2]);
    // No left known, and every other template: across x, as a body is.
    assert.deepStrictEqual(mirror({ _rigTemplate: 'rider', _riderLeft: null }, { x: 0.3, y: 1, z: 2 }), [-0.3, 1, 2]);
    assert.deepStrictEqual(mirror({ _rigTemplate: 'humanoid', _riderLeft: [0, 0, 1] }, { x: 0.3, y: 1, z: 2 }), [-0.3, 1, 2]);
});

test('saving sets the five points on the first seat and keeps everything else the block says', () => {
    const block = { forward: '-x', stand: { lean: 10, side: 'left' }, wheels: [{ part: 'Mesh_0009.rip' }],
        seats: [{ posture: 'astride', seat: { at: [0.334, 1.02, 0] }, handL: { at: [-0.458, 1.054, 0.377], part: 'Steering' }, handR: { at: [-0.456, 1.051, -0.375], part: 'Steering' },
            footL: { at: [0.309, 0.489, 0.29] }, footR: { at: [0.309, 0.489, -0.29] } }, { posture: 'pillion' }],
        guessed: ['seats', 'wheels', 'controls'] };
    const before = plain(block);
    const out = Editor.withRiderMarkers(block, { seat: [0.3, 1.0004, 0], handL: [-0.29, 1.1111, 0.2314], handR: [-0.29, 1.1111, -0.2314], footL: [0.3, 0.5, 0.3], footR: [0.3, 0.5, -0.3] });
    assert.deepStrictEqual(block, before, 'the block handed in is left as it was');
    assert.deepStrictEqual(out.seats[0].handL, { at: [-0.29, 1.111, 0.231], part: 'Steering' }, 'rounded to a thousandth; the part a hand rides is kept');
    assert.deepStrictEqual(out.seats[0].seat, { at: [0.3, 1, 0] });
    assert.strictEqual(out.seats[0].posture, 'astride');
    assert.deepStrictEqual(out.seats[1], { posture: 'pillion' }, 'another seat is not touched');
    assert.deepStrictEqual(out.guessed, ['wheels', 'controls'], 'the seat is no longer one the game guessed');
    assert.deepStrictEqual([out.forward, out.stand, out.wheels], [before.forward, before.stand, before.wheels]);
    // A marker that is no place is left as the file had it; the last guess gone takes the list with it.
    const partly = Editor.withRiderMarkers({ seats: [{ seat: { at: [1, 1, 1] } }], guessed: ['seats'] }, { seat: [NaN, 0, 0], handL: [1, 2, 3] });
    assert.deepStrictEqual(partly, { seats: [{ seat: { at: [1, 1, 1] }, handL: { at: [1, 2, 3] } }] });
    // A model with no block yet gets one of just the seat.
    assert.deepStrictEqual(Editor.withRiderMarkers(undefined, { seat: [0, 1, 0] }), { seats: [{ seat: { at: [0, 1, 0] } }] });
});

test('written through the shared model merge, the file keeps its other keys, in their places', () => {
    const text = '{\n  "animations": [],\n  "surface": {"reflect":1},\n  "vehicle": {"forward":"-x","seats":[{"seat":{"at":[0,1,0]}}],"guessed":["seats"]},\n  "parts": [\n    {"name":"Steering","pivot":[0,1,0],"meshes":{"3":[[0,4]]}}\n  ]\n}\n';
    const sidecar = JSON.parse(text);
    const merged = JSON.parse(RRVehicles.mergeModel(text, Editor.withRiderMarkers(sidecar.vehicle, { seat: [0.1, 1.2, 0] })));
    assert.deepStrictEqual(Object.keys(merged), ['animations', 'surface', 'vehicle', 'parts']);
    assert.deepStrictEqual(merged.vehicle, { forward: '-x', seats: [{ seat: { at: [0.1, 1.2, 0] } }] });
    assert.deepStrictEqual(merged.parts, sidecar.parts);
});

test('every model opens the Rig tool on the full list of kinds; a skeleton on a model with carved parts is refused at Save, and said in the bar', () => {
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DEditor.js'), 'utf8');
    const enter = source.slice(source.indexOf('    enterRigMode(faceOnly = false) {'), source.indexOf('    /** Whether the dots are a piece of furniture'));
    assert.doesNotMatch(enter, /Remove carved parts before rigging/, 'the tool is not refused for carved parts');
    assert.match(enter, /this\._rigTemplate = saved \|\| \(this\._hasRiderSeat\('furniture'\) \? 'sitter' : this\._hasRiderSeat\(\) \? 'rider' : \(this\._rigTemplate \|\| 'humanoid'\)\);/, 'it opens on the kind the model already has');
    const bar = source.slice(source.indexOf('    renderRigBar() {'), source.indexOf('    /**', source.indexOf('    renderRigBar() {') + 10));
    assert.match(bar, /for \(const entry of ModelRigger\.templates\(\)\) \{\s+const option = document\.createElement\('option'\);/, 'no kind is left out of the list for any model');
    assert.match(bar, /bind\.disabled = carved;/);
    // What needs the model uncarved: a kind that binds a skeleton, on a model with carved parts.
    const needs = (template, parts) => Editor.prototype._rigNeedsUncarved.call({ _rigTemplate: template, customParts: parts });
    assert.deepStrictEqual(['humanoid', 'vehicle', 'rider', 'blade', 'gun'].map(kind => needs(kind, [{ name: 'Steering' }])), [true, true, false, false, false]);
    assert.deepStrictEqual(['humanoid', 'vehicle', 'rider'].map(kind => needs(kind, [])), [false, false, false]);
    // A seat in the model's file is what makes it open on the rider.
    const seat = sidecar => Editor.prototype._hasRiderSeat.call({ _sidecarObject: () => sidecar });
    assert.strictEqual(seat({ vehicle: { seats: [{ seat: { at: [0, 1, 0] } }] } }), true);
    assert.strictEqual(seat({ vehicle: { forward: 'x' } }), false);
    assert.strictEqual(seat({ furniture: { seats: [{ seat: { at: [0, 1, 0] } }] } }), false, 'a chair is no vehicle');
    assert.strictEqual(seat({ animations: [] }), false);
    assert.strictEqual(seat(null), false);
    // The kind a rider is guessed as: the Vehicles record that wears the model, else a motorcycle.
    const kind = (self) => Editor.prototype._vehicleKind.call(self);
    const records = [null, { id: 1, kind: 'tank', model: { name: 'Vehicles/Consul' } }, { id: 2, model: { name: 'Vehicles/Bike' } }];
    const self = (name, sidecar) => ({ selectedName: name, databaseManager: { data: { vehicles: records } }, _sidecarObject: () => sidecar });
    assert.strictEqual(kind(self('Vehicles/Consul', null)), 'tank');
    assert.strictEqual(kind(self('Vehicles/Bike', null)), 'motorcycle', 'a record with no kind is a motorcycle');
    assert.strictEqual(kind(self('Props/Cart', { vehicle: { forward: 'x' } })), 'motorcycle');
    assert.strictEqual(kind(self('Props/Cart', null)), '');
});

test('a rider\'s dot snaps to nothing, Alt moves one side, and its place can be typed', () => {
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DEditor.js'), 'utf8');
    const drag = source.slice(source.indexOf('    _dragRigMarker(key, clientX, clientY, modifiers) {'), source.indexOf('    /** Whether a rider\'s dot takes its twin along'));
    // (Any snap pulled a seat meant for inside a closed cabin out onto its canopy.)
    assert.match(drag, /const snapped = riding \? null\n/);
    assert.match(drag, /if \(riding\) \{ this\._setRiderPoint\(key, \[local\.x, local\.y, local\.z\], modifiers\); return; \}/);
    assert.doesNotMatch(source, /_rigNearbyCrossing/);
    assert.strictEqual(Editor.prototype._rigRiding.call({ _rigFaceMode: false, _rigTemplate: 'rider' }), true);
    assert.strictEqual(Editor.prototype._rigRiding.call({ _rigFaceMode: false, _rigTemplate: 'humanoid' }), false);
    // Typed: the point moves there, its twin across the vehicle's middle, and neither is a guess any more.
    const vec = at => ({ x: at[0], y: at[1], z: at[2], fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; } });
    const sphere = at => ({ position: vec(at), getObjectByName: () => null });
    let unsaved = 0;
    const self = {
        _rigFaceMode: false, _rigTemplate: 'rider', _riderLeft: [0, 0, 1],
        _rigMarkers: { seat: [0, 1, 0], handL: [0.5, 1, 0.3], handR: [0.5, 1, -0.3], footL: [0, 0.3, 0.3], footR: [0, 0.3, -0.3] },
        _rigMarkerMeshes: {}, _rigGuessed: new Set(['handL', 'handR', 'seat']),
        _refreshUnsaved: () => unsaved++, _placeRigLabel() {}, _refreshRigMarkerFit() {}, _refreshRigBones() {}
    };
    for (const key of Object.keys(self._rigMarkers)) self._rigMarkerMeshes[key] = sphere(self._rigMarkers[key]);
    Object.setPrototypeOf(self, Editor.prototype);
    self._setRiderPoint('handL', [0.6, 0.9, 0.4]);
    assert.deepStrictEqual(self._rigMarkers.handL, [0.6, 0.9, 0.4]);
    assert.deepStrictEqual(self._rigMarkers.handR.map(n => +n.toFixed(6)), [0.6, 0.9, -0.4], 'the twin across the vehicle\'s middle');
    assert.deepStrictEqual([self._rigMarkerMeshes.handR.position.x, self._rigMarkerMeshes.handR.position.z].map(n => +n.toFixed(6)), [0.6, -0.4]);
    assert.deepStrictEqual([...self._rigGuessed], ['seat']);
    assert.strictEqual(unsaved, 1);
    self._setRiderPoint('seat', [0, NaN, 0]);
    assert.deepStrictEqual(self._rigMarkers.seat, [0, 1, 0], 'a number that is no number moves nothing');
    const bar = source.slice(source.indexOf('    renderRigBar() {'), source.indexOf('    /**', source.indexOf('    renderRigBar() {') + 10));
    assert.match(bar, /fields\.className = 'r3d-rider-fields';/);
    assert.match(bar, /riding \? 'Drag the arrows to move a point\.' : 'Drag the markers onto the joints\.'/);
    assert.doesNotMatch(source, /The model shows see-through, and a dot keeps/, 'no paragraph of help');
});

test('Mirror sides: on, a dot takes its twin along (Alt moves one side); off, every dot moves alone, for the rest of the session', () => {
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DEditor.js'), 'utf8');
    const was = Editor.riderMirror;
    assert.strictEqual(was, true, 'on at first');
    try {
        assert.strictEqual(Editor.prototype._riderMirrors(), true);
        assert.strictEqual(Editor.prototype._riderMirrors({ altKey: true }), false, 'Alt moves one side');
        const vec = at => ({ x: at[0], y: at[1], z: at[2], fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; } });
        const self = {
            _rigFaceMode: false, _rigTemplate: 'rider', _riderLeft: [0, 0, 1],
            _rigMarkers: { seat: [0, 1, 0], handL: [0.5, 1, 0.3], handR: [0.5, 1, -0.3], footL: [0, 0.3, 0.3], footR: [0, 0.3, -0.3] },
            _rigMarkerMeshes: {}, _rigGuessed: null, _refreshUnsaved() {}, _placeRigLabel() {}, _refreshRigMarkerFit() {}, _refreshRigBones() {}
        };
        for (const key of Object.keys(self._rigMarkers)) self._rigMarkerMeshes[key] = { position: vec(self._rigMarkers[key]), getObjectByName: () => null };
        Object.setPrototypeOf(self, Editor.prototype);
        Editor.riderMirror = false;
        assert.strictEqual(Editor.prototype._riderMirrors(), false);
        self._setRiderPoint('handL', [0.7, 1.1, 0.35]);
        assert.deepStrictEqual(self._rigMarkers.handL, [0.7, 1.1, 0.35]);
        assert.deepStrictEqual(self._rigMarkers.handR, [0.5, 1, -0.3], 'the right grip stays where it was');
    } finally {
        Editor.riderMirror = was;
    }
    const bar = source.slice(source.indexOf('    renderRigBar() {'), source.indexOf('    /**', source.indexOf('    renderRigBar() {') + 10));
    assert.match(bar, /box\.checked = Database3DEditor\.riderMirror !== false;/);
    assert.match(bar, /box\.addEventListener\('change', \(\) => \{ Database3DEditor\.riderMirror = box\.checked; \}\);/);
    assert.match(bar, /words\.textContent = this\._t\('Mirror sides'\);/);
    // The bar is the app's banded panel: a header band, a body whose actions are rows (Reset among them), and a foot
    // with Remove rig on its far side from Close | Save (owner, 2026-12-05: the buttons looked clunky).
    assert.match(bar, /head\.className = 'lit-section-header r3d-rig-head';/);
    assert.match(bar, /body\.className = 'r3d-rig-body';/);
    assert.match(bar, /tools\.appendChild\(action\('r3d-rig-reset', 'undo', this\._t\('Reset markers'\)/);
    assert.match(bar, /foot\.appendChild\(button\('r3d-rig-remove', this\._t\('Remove rig'\)/);
    // The numbers are the Database's own fields in the app's stepper, not a bar-wide button rule's tall buttons.
    assert.match(bar, /input\.className = 'database-field-value r3d-rider-axis';/);
    const css = fs.readFileSync(path.join(root, 'editor/css/styles.css'), 'utf8');
    assert.doesNotMatch(css, /\.r3d-rig-bar button \{/, 'no rule for every button in the bar: it reached the steppers\' arrows');
    assert.match(css, /\.r3d-rig-action \{/, 'the actions: rows');
    assert.match(css, /\.r3d-rig-foot > button \{/, 'the foot\'s buttons: one rule of their own');
});

test('placing a rider, the model shows see-through, and leaving puts each material back exactly', () => {
    global.self = global;
    global.window = global;
    require(path.join(root, 'runtime', 'libs', 'three.js'));
    const THREE = global.THREE;
    const object = new THREE.Group();
    const hull = new THREE.MeshBasicMaterial({ opacity: 0.8, transparent: false });
    const glass = new THREE.MeshBasicMaterial({ opacity: 0.4, transparent: true, depthWrite: false });
    const marker = new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9 });
    object.add(new THREE.Mesh(new THREE.BufferGeometry(), [hull, glass]));
    object.add(new THREE.Mesh(new THREE.BufferGeometry(), hull));
    const dots = new THREE.Group();
    dots.userData.__reactorOverlay = true;
    dots.add(new THREE.Mesh(new THREE.BufferGeometry(), marker));
    object.add(dots);
    const self = Object.setPrototypeOf({ _object: object }, Editor.prototype);
    self._applySeeThrough();
    assert.deepStrictEqual([hull.transparent, +hull.opacity.toFixed(6), hull.depthWrite], [true, +(0.8 * Editor.SEE_THROUGH).toFixed(6), false], 'faint once, though two meshes share it');
    assert.strictEqual(+glass.opacity.toFixed(6), +(0.4 * Editor.SEE_THROUGH).toFixed(6));
    assert.deepStrictEqual([marker.opacity, marker.transparent], [0.9, true], 'the dots are not faded');
    self._applySeeThrough();
    assert.strictEqual(+hull.opacity.toFixed(6), +(0.8 * Editor.SEE_THROUGH).toFixed(6), 'a second call fades nothing twice');
    self._restoreSeeThrough();
    assert.deepStrictEqual([hull.transparent, hull.opacity, hull.depthWrite], [false, 0.8, true]);
    assert.deepStrictEqual([glass.transparent, glass.opacity, glass.depthWrite], [true, 0.4, false]);
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DEditor.js'), 'utf8');
    assert.match(source, /    _disposeRigVisuals\(\) \{\n        this\._restoreSeeThrough\(\);/, 'put back whenever the rig\'s dots go (Close, another kind, another model)');
    assert.match(source, /        this\._buildRigSurface\(\);\n        if \(this\._rigRiding\(\)\) \{\n            this\._buildRiderSeatDots\(group, radius\);\n            this\._buildHardpointDots\(group, radius\);\n            this\._applySeeThrough\(\);/);
});

test('the Vehicles page keeps the model picker\'s front marks, and the editor turns a vehicle by them as the game does', () => {
    const VehicleEditor = require('../src/database/DatabaseVehicleEditor.js');
    const picked = { name: 'Props/Shuttle One', file: 'Shuttle One', ext: '.glb', size: 15, scale: 1, yaw: 0, pitch: 0, roll: 0, texture: '',
        faces: { front: [0.1, 1, 2.4], back: [0.1, 1, -2.6], left: [1.3, 1, 0] } };
    const kept = VehicleEditor.modelValue(picked);
    assert.deepStrictEqual(kept.faces, picked.faces, 'the marks are the vehicle\'s');
    assert.notStrictEqual(kept.faces.front, picked.faces.front, 'copied, not shared with the picker');
    assert.strictEqual('yaw' in kept, false, 'the picker\'s turn is still not a vehicle setting');
    assert.strictEqual('faces' in VehicleEditor.modelValue({ ...picked, faces: {} }), false, 'no marks, no faces');
    assert.strictEqual('faces' in VehicleEditor.modelValue({ ...picked, faces: { front: [0, 'x', 1] } }), false);
    const EventEditor = require('../src/event/EventEditor.js');
    // Front and back marked: the way from the back mark to the front one, before anything the file says.
    assert.deepStrictEqual(EventEditor.vehicleFront({ vehicle: { forward: '-z' } }, { faces: picked.faces }), [0, 0, 1]);
    assert.deepStrictEqual(EventEditor.vehicleFront(null, { faces: { front: [-2, 0.5, 0] } }).map(n => +n.toFixed(6)), [-1, 0, 0], 'the front alone: from the middle');
    assert.deepStrictEqual(EventEditor.vehicleFront({ vehicle: { forward: '-z' } }, { faces: {} }), [0, 0, -1], 'no marks: the file');
});

test('a model picked in the Database\'s own window shows at once: the picker\'s close is watched in the window it opened in', () => {
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DBindings.js'), 'utf8');
    const watch = source.slice(source.indexOf('    function whenPickerCloses(modal, then) {'), source.indexOf('    function attachRow('));
    assert.match(watch, /const body = \(modal && modal\.ownerDocument && modal\.ownerDocument\.body\) \|\| document\.body;/);
    assert.strictEqual((source.match(/whenPickerCloses\(picker\._modal, sync\);/g) || []).length, 2, 'the 3D Model row and the graphic slot both');
    assert.doesNotMatch(source, /watcher\.observe\(document\.body/);
});

// A stand-in editor placing a rider: five dots (or `markers`), no screen, the real methods.
function riderEditor(markers, extra = {}) {
    global.self = global;
    global.window = global;
    require(path.join(root, 'runtime', 'libs', 'three.js'));
    const THREE = global.THREE;
    const self = Object.assign({
        _rigFaceMode: false, _rigTemplate: 'rider', _riderLeft: [1, 0, 0], _rigGuessed: null,
        _rigMarkers: markers || { seat: [0.5, 1.1, 1.1], handL: [0.3, 1.1, 1.4], handR: [-0.3, 1.1, 1.4], footL: [0.2, 0.6, 1.3], footR: [-0.2, 0.6, 1.3] },
        _rigMarkerMeshes: {}, _rigGroup: new THREE.Group(),
        _refreshUnsaved() {}, _placeRigLabel() {}, _refreshRigMarkerFit() {}, _refreshRigBones() {}, _syncRiderArrows() {}, _syncRiderFields() {}
    }, extra);
    for (const key of Object.keys(self._rigMarkers)) { const mesh = new THREE.Mesh(); mesh.position.fromArray(self._rigMarkers[key]); self._rigMarkerMeshes[key] = mesh; }
    return { self: Object.setPrototypeOf(self, Editor.prototype), THREE };
}

test('a rider\'s arrow moves its point along that axis alone, through anything; the twin follows only with Mirror sides', () => {
    const was = Editor.riderMirror;
    try {
        const { self, THREE } = riderEditor();
        const hold = { key: 'handL', seat: 0, start: new THREE.Vector3(0.3, 1.1, 1.4), grab: { axis: 'y', travel: () => -0.25 } };
        self._dragRiderArrow(hold, 10, 20, {});
        assert.deepStrictEqual(self._rigMarkers.handL.map(n => +n.toFixed(6)), [0.3, 0.85, 1.4], 'down 0.25, x and z as they were');
        assert.deepStrictEqual(self._rigMarkers.handR.map(n => +n.toFixed(6)), [-0.3, 0.85, 1.4], 'the twin across the vehicle\'s middle');
        assert.strictEqual(self._riderPoint, 'handL', 'the fields show the point the arrows moved');
        Editor.riderMirror = false;
        self._dragRiderArrow({ ...hold, grab: { axis: 'z', travel: () => 0.5 } }, 10, 20, {});
        assert.deepStrictEqual(self._rigMarkers.handL.map(n => +n.toFixed(6)), [0.3, 1.1, 1.9]);
        assert.deepStrictEqual(self._rigMarkers.handR.map(n => +n.toFixed(6)), [-0.3, 0.85, 1.4], 'alone with Mirror sides off');
        // Held for another seat (the seat changed under the drag), an arrow moves nothing.
        self._dragRiderArrow({ ...hold, seat: 1 }, 10, 20, {});
        assert.deepStrictEqual(self._rigMarkers.handL.map(n => +n.toFixed(6)), [0.3, 1.1, 1.9]);
    } finally {
        Editor.riderMirror = was;
    }
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DEditor.js'), 'utf8');
    assert.match(source, /this\._riderArrows = RRAxisArrows3D\.create\(THREE, Math\.max\(0\.04, this\._previewSpan\(\) \* 0\.12\), 'rider-point-arrows'\);/, 'the app\'s own arrows, sized as Face points\' are');
    assert.match(source, /} else if \(mode === 'riderarrow'\) \{\n                this\._dragRiderArrow\(this\._riderArrowHold, event\.clientX, event\.clientY, event\);/);
});

test('a rider\'s dot dragged slides across the view at its own depth, never onto the canopy', () => {
    const { self, THREE } = riderEditor();
    self._rigSurfacePoint = () => { throw new Error('no snap onto the surface'); };
    self._rigHeldMiddlePoint = () => { throw new Error('no snap onto a middle'); };
    let anchor = null;
    self._cameraPlanePoint = (x, y, at) => { anchor = at.clone(); return new THREE.Vector3(0.6, 1.0, at.z); };
    self._object = new THREE.Group();
    self._rigMarkerMeshes.seat.updateMatrixWorld();
    self._dragRigMarker('seat', 5, 5, {});
    assert.deepStrictEqual(anchor.toArray(), [0.5, 1.1, 1.1], 'the plane through the dot itself');
    assert.deepStrictEqual(self._rigMarkers.seat.map(n => +n.toFixed(6)), [0.6, 1, 1.1]);
});

test('seats: a passenger added beside the last, given a grip, removed, and all of them written back in order', () => {
    const { self } = riderEditor();
    const driver = self._rigMarkers;
    self._riderSeats = [{ from: 0, markers: driver }, { from: 1, markers: { seat: [-0.5, 1.1, 1.1] } }];
    self._riderSeatIndex = 0;
    self._buildRigVisuals = () => {};
    self.renderRigBar = () => {};
    self._chooseRiderSeat(1);
    assert.strictEqual(self._rigMarkers, self._riderSeats[1].markers, 'its points are the dots');
    assert.deepStrictEqual(self._rigMarkerDefinitions().map(marker => marker.key), ['seat'], 'a passenger has its seat alone until given more');
    self._addRiderSeat();
    assert.strictEqual(self._riderSeatIndex, 2);
    assert.deepStrictEqual(self._rigMarkers, { seat: [-1.1, 1.1, 1.1] }, 'RIDER_SEAT_STEP to the right of the last seat');
    self._addRiderPoint('handL');
    assert.deepStrictEqual(self._rigMarkers.handL, [-1.3, 1.1, 1.4], 'as far from its seat as the driver\'s grip is from the driver\'s');
    self._chooseRiderSeat(1);
    self._removeRiderSeat();
    assert.strictEqual(self._riderSeatIndex, 0);
    assert.strictEqual(self._riderSeats.length, 2);
    self._removeRiderSeat();
    assert.strictEqual(self._riderSeats.length, 2, 'the driver\'s seat stays');
    const block = { forward: '+z', seats: [{ posture: 'astride', seat: { at: [0, 1, 0] }, handL: { at: [0, 1, 1], part: 'Steering' } }, { posture: 'pillion', seat: { at: [9, 9, 9] } }, { seat: { at: [1, 1, 1] } }], guessed: ['seats'] };
    const out = Editor.withRiderSeats(block, self._riderSeats);
    assert.strictEqual(out.seats.length, 2, 'the removed passenger is gone');
    assert.deepStrictEqual(out.seats[0].handL, { at: [0.3, 1.1, 1.4], part: 'Steering' }, 'a point keeps its other keys');
    assert.strictEqual(out.seats[0].posture, 'astride');
    assert.deepStrictEqual(out.seats[1], { seat: { at: [-1.1, 1.1, 1.1] }, handL: { at: [-1.3, 1.1, 1.4] } }, 'the new seat, with nothing of the removed one');
    assert.strictEqual('guessed' in out, false);
    assert.deepStrictEqual(block.seats.length, 3, 'the block handed in is left as it was');
    // Read back as the bar reads a file: the passenger's own points, nothing guessed for it.
    assert.deepStrictEqual(Editor.riderSeatPoints(out.seats[1]), { seat: [-1.1, 1.1, 1.1], handL: [-1.3, 1.1, 1.4] });
    assert.deepStrictEqual(Editor.riderSeatPoints({ seat: { at: [1, 'x', 0] }, footR: { part: 'Peg' } }), {});
    // The bar's file reading: every seat in the file, the driver's from the game's reading.
    const reading = Object.setPrototypeOf({ _riderMarkers: () => ({ seat: [0, 1, 0] }), _riderLeft: [1, 0, 0],
        _sidecarObject: () => ({ vehicle: { seats: [{ seat: { at: [0, 1, 0] } }, { seat: { at: [0.4, 1, -1] }, footL: { at: [0.5, 0.4, -0.8] } }, { posture: 'pillion' }] } }) }, Editor.prototype);
    assert.deepStrictEqual(reading._riderSeatList(true), [
        { from: 0, markers: { seat: [0, 1, 0] } },
        { from: 1, markers: { seat: [0.4, 1, -1], footL: [0.5, 0.4, -0.8] } },
        { from: 2, markers: { seat: [-0.2, 1, -1] } }
    ], 'a seat the file gives no place starts beside the one before');
    assert.deepStrictEqual(reading._riderSeatList(false), [{ from: 0, markers: { seat: [0, 1, 0] } }]);
});

test('the rider\'s X, Y and Z are filled once the bar holds them, and its arrows keep a size on screen', () => {
    const source = fs.readFileSync(path.join(root, 'editor/src/database/Database3DEditor.js'), 'utf8');
    const start = source.indexOf('    renderRigBar() {'), bar = source.slice(start, source.indexOf('\n    }\n', start));
    const attached = bar.indexOf('bar.appendChild(body);'), filled = bar.lastIndexOf('this._syncRiderFields();');
    assert.ok(attached > 0 && filled > attached, 'filled after the body is in the bar (a rebuild, as Save rider\'s, left them blank)');
    assert.match(source, /this\._riderArrows\.root\.scale\.setScalar\(Database3DEditor\.RIDER_ARROW_PX \* perPixelWorld/);
    const arrows = fs.readFileSync(path.join(root, 'editor/src/utils/AxisArrows3D.js'), 'utf8');
    assert.match(arrows, /arrows\.length \* shown \* 1\.2/, 'picked at the size drawn');
});

test('hardpoints: added beside the nose, given a slot, moved by an arrow, removed, written with the seats; the day\'s guns read as hardpoints', () => {
    const { self, THREE } = riderEditor();
    self._riderSeats = [{ from: 0, markers: self._rigMarkers }];
    self._riderBox = { min: [-1.6, 0, -3.6], max: [1.6, 1.6, 3.6] };
    self._riderForward = [0, 0, 1];
    self._buildRigVisuals = () => {};
    self.renderRigBar = () => {};
    self._refreshHardpointDots = () => {};
    self.selectedName = 'Props/Shuttle One';
    // The class of the Vehicles record that wears this model gives the slots, named by System › equipTypes.
    global.RREquipSlots = { resolve: (manager, project, record) => (record.classId === 11 ? [1, 1, 6] : [1]) };
    self.databaseManager = {
        data: { vehicles: [null, { id: 1, classId: 2, model: { name: 'Vehicles/Bike' } }, { id: 3, classId: 11, model: { name: 'Props/Shuttle One' } }] },
        getSystem: () => ({ equipTypes: ['', 'Weapon', 'Shield', 'Head', 'Body', 'Accessory', 'Engine'] }),
        getClass: id => ({ id })
    };
    try {
        assert.deepStrictEqual(self._hardpointSlotChoices(), [{ slot: 0, label: '1: Weapon' }, { slot: 1, label: '2: Weapon' }, { slot: 2, label: '3: Engine' }]);
        self._hardpoints = Editor.readHardpoints({ guns: [{ at: [0.3, 0.5, 1] }, { at: 'x' }] });
        assert.deepStrictEqual(self._hardpoints, [{ from: { key: 'guns', index: 0 }, slot: null, at: [0.3, 0.5, 1] }], 'an old gun is a hardpoint with no slot');
        self._addHardpoint();
        assert.strictEqual(self._hardpointIndex, 1);
        assert.strictEqual(self._riderTab, 'hardpoints');
        assert.deepStrictEqual(self._hardpoints[1], { from: null, slot: 0, at: [-1.44, 0.8, 2.16] }, 'the first slot; beside the nose, on the other side from the first');
        self._setHardpointSlot(1, 2);
        // Its arrow moves it along one axis.
        self._hardpointDots = [{ index: 1, sphere: new THREE.Mesh(), label: new THREE.Sprite() }];
        self._dragRiderArrow({ hardpoint: 1, start: new THREE.Vector3(-1.44, 0.8, 2.16), grab: { axis: 'x', travel: () => 0.24 } }, 0, 0, {});
        assert.deepStrictEqual(self._hardpoints[1].at.map(n => +n.toFixed(6)), [-1.2, 0.8, 2.16]);
        assert.deepStrictEqual(self._hardpointDots[0].sphere.position.toArray().map(n => +n.toFixed(6)), [-1.2, 0.8, 2.16], 'its dot follows');
        self._addHardpoint();
        self._removeHardpoint();
        assert.strictEqual(self._hardpoints.length, 2);
        assert.strictEqual(self._hardpointIndex, 1);
        const block = { forward: '+z', seats: [{ seat: { at: [0, 1, 0] } }], guns: [{ at: [0.3, 0.5, 1], note: 'kept' }] };
        const out = Editor.withRiderSeats(block, self._riderSeats, self._hardpoints);
        assert.strictEqual('guns' in out, false, 'guns gives way to hardpoints');
        assert.deepStrictEqual(out.hardpoints, [{ note: 'kept', at: [0.3, 0.5, 1] }, { slot: 2, at: [-1.2, 0.8, 2.16] }], 'other keys kept; no slot, none written');
        assert.strictEqual(out.seats.length, 1);
        assert.deepStrictEqual(Editor.readHardpoints(out), [
            { from: { key: 'hardpoints', index: 0 }, slot: null, at: [0.3, 0.5, 1] },
            { from: { key: 'hardpoints', index: 1 }, slot: 2, at: [-1.2, 0.8, 2.16] }
        ], 'read back');
        assert.strictEqual('hardpoints' in Editor.withRiderSeats(out, self._riderSeats, []), false, 'none left, no key');
        assert.deepStrictEqual(Editor.withRiderSeats(out, self._riderSeats).hardpoints, out.hardpoints, 'not given, left as the file has them');
        // No Vehicles record wears the model: six numbered slots.
        self.selectedName = 'Props/Other';
        assert.deepStrictEqual(self._hardpointSlotChoices().map(choice => choice.slot), [0, 1, 2, 3, 4, 5]);
    } finally {
        delete global.RREquipSlots;
    }
    const check = fs.readFileSync(path.join(root, 'editor/src/utils/VehicleCheck.js'), 'utf8');
    assert.match(check, /hardpoints: \['slot', 'at'\]/);
    assert.doesNotMatch(check, /guns: \['at'\]/);
});
