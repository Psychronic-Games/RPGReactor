// The Models tool in the 3D map view: a click that only selects is no undo step, a model turned with the
// rings keeps a click box that matches it, and Ctrl+V pastes with the 3D view off.
//
// MapEditor3D, MapEditor's shared history and the models tool run for real, with three.js and the runtime;
// only the DOM and the 2D stage are stood in for.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
global.self = global; global.window = global;
require(path.join(repoRoot, 'runtime/libs/three.js'));
const R = require(path.join(repoRoot, 'runtime/reactor_3d.js'));
global.Reactor3D = global.Reactor3D || R;
require(path.join(repoRoot, 'editor/src/utils/MapElevation.js'));
const MapEditor = require(path.join(repoRoot, 'editor/src/MapEditor.js'));
const ModelPropsManager = require(path.join(repoRoot, 'editor/src/ModelPropsManager.js'));
global.ModelPropsManager = ModelPropsManager;
const MapEditor3D = require(path.join(repoRoot, 'editor/src/MapEditor3D.js'));

/** A map with one model on it, the models tool on it, and the map editor whose history the models share. */
function stage({ shared = true } = {}) {
    const map = { id: 3, width: 20, height: 15, reactor3d: { version: 1 } };
    globalThis.RRMapElevation.addProp(map, { name: 'Props/crate', x: 4, y: 5 });
    const mapEditor = Object.create(MapEditor.prototype);
    Object.assign(mapEditor, { tilemapManager: { currentMap: map }, undoStack: [], redoStack: [{ kind: 'props', mapId: 3, data: '[]' }], maxUndoSteps: 100 });
    const manager = Object.create(ModelPropsManager.prototype);
    Object.assign(manager, { currentMap: map, _undo: [], _redo: ['later'], projectController: { mapEditor: shared ? mapEditor : null } });
    const editor = Object.create(MapEditor3D.prototype);
    editor.propsManager = () => manager;
    return { map, mapEditor, manager, editor };
}

test('a press on a model that moves nothing leaves no undo step, and keeps the redo', () => {
    const { mapEditor, manager, editor } = stage();
    const redo = mapEditor.redoStack;
    const hold = editor.holdPropsUndo(manager);
    assert.equal(mapEditor.undoStack.length, 1, 'the step is taken at the press, so an undo mid-drag still works');
    editor.finishPropDrag({ propHold: true, propUndo: hold });
    assert.equal(mapEditor.undoStack.length, 0, 'a click that only selected is no step');
    assert.equal(mapEditor.redoStack, redo, 'nor does it throw away what Redo had');

    // A press that moved the model keeps its one step, holding where the model stood.
    const moved = editor.holdPropsUndo(manager);
    manager.elevation().updateProp(manager.currentMap, 1, { x: 7 });
    editor.finishPropDrag({ propHold: true, propUndo: moved });
    assert.equal(mapEditor.undoStack.length, 1);
    assert.equal(JSON.parse(mapEditor.undoStack[0].data)[0].x, 4);
    assert.equal(mapEditor.redoStack.length, 0);

    // An undo during the drag took the step already: the release takes nothing more.
    const undone = editor.holdPropsUndo(manager);
    mapEditor.undoStack.pop();
    editor.finishPropDrag({ propHold: true, propUndo: undone });
    assert.equal(mapEditor.undoStack.length, 1);
});

test('without a shared history, the models tool drops its own idle step', () => {
    const { manager, editor } = stage({ shared: false });
    editor.finishPropDrag({ propHold: true, propUndo: editor.holdPropsUndo(manager) });
    assert.deepEqual(manager._undo, []);
    assert.deepEqual(manager._redo, ['later']);
});

test('every press on a model, ring, arrow or size cube takes its step through the hold', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'editor/src/MapEditor3D.js'), 'utf8');
    assert.equal((source.match(/this\.pointer\.propUndo = this\.holdPropsUndo\(manager\);/g) || []).length, 4);
});

test('a model turned with the rings keeps a click box that matches it', () => {
    const { manager, editor } = stage();
    // A long, thin model: a quarter turn swaps its reach along x and z.
    const object = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 0.5), new THREE.MeshBasicMaterial());
    object.position.set(4.5, 0, 5.5);
    object.traverse(node => { node.userData.propId = 1; });
    object.userData.pickBox = new THREE.Box3().setFromObject(object);
    editor.propGroup = new THREE.Group();
    editor.propGroup.add(object);
    editor.selectedPropId = 1;
    editor.syncPropRings = () => {};
    global.RRPoseRings3D = { drag: () => 90 };
    try {
        editor.dragPropRing({ axis: 'yaw' }, 0, 0);
    } finally {
        delete global.RRPoseRings3D;
    }
    assert.equal(manager.prop(1).yaw, 90);
    const now = new THREE.Box3().setFromObject(object);
    assert.ok(now.max.z - now.min.z > 3, 'the model now reaches along z');
    assert.ok(object.userData.pickBox.equals(now), 'and its click box with it');
});

test('Ctrl+V pastes a model with the 3D view off, at the tile under the flat map pointer', () => {
    const map = { width: 20, height: 15 };
    const rect = { left: 100, top: 50, width: 960, height: 720, right: 1060, bottom: 770 };
    const pointer = { client: { x: 100 + 5 * 48 + 10, y: 50 + 3 * 48 + 30 } };
    // The stage is scrolled two tiles right and one down, at full zoom.
    const tm = { currentMap: map, TILE_WIDTH: 48, TILE_HEIGHT: 48,
        app: { canvas: { getBoundingClientRect: () => rect }, renderer: { screen: { width: 960, height: 720 }, events: { pointer } } },
        container: { toLocal: p => ({ x: p.x + 2 * 48, y: p.y + 48 }) } };
    const pasted = [];
    const manager = { active: true, selectedId: null, pasteAt(x, y) { pasted.push([x, y]); this.selectedId = 9; return 9; } };
    const editor = Object.create(MapEditor3D.prototype);
    Object.assign(editor, { enabled: false, projectController: { getTilemapManager: () => tm } });
    editor.propsManager = () => manager;
    editor.selectProp = () => {};

    assert.equal(editor.handleClipboardKey('v'), true);
    assert.deepEqual(pasted.pop(), [7, 4], 'the tile under the pointer');

    // The pointer off the map's canvas: the middle of what the view shows.
    pointer.client = { x: 20, y: 20 };
    assert.equal(editor.handleClipboardKey('v'), true);
    assert.deepEqual(pasted.pop(), [12, 8]);

    // Scrolled so the view's middle is off the map: kept on it.
    tm.container.toLocal = p => ({ x: p.x + 30 * 48, y: p.y });
    editor.handleClipboardKey('v');
    assert.deepEqual(pasted.pop(), [19, 7]);

    // No stage to read: the map's middle.
    tm.app = null;
    editor.handleClipboardKey('v');
    assert.deepEqual(pasted.pop(), [10, 7]);
});
