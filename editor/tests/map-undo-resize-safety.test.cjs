const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');

// Editor sources that read shared utils expect them as globals, the way
// index.html loads them. Prepend rather than stub so the tests exercise the
// real table.
const sharedUtilSource = fs.readFileSync(
    path.join(editorRoot, 'src', 'utils', 'TilesetSheets.js'), 'utf8');

function loadClass(file, className) {
    const source = fs.readFileSync(path.join(editorRoot, 'src', file), 'utf8');
    return vm.runInNewContext(`${sharedUtilSource}\n${source}\n${className};`, {
        console, process, require, nw: {}, window: {},
        document: { createElement: () => ({ style: {}, getContext: () => null }), getElementById: () => null }
    });
}

const MapEditor = loadClass('MapEditor.js', 'MapEditor');

function editorWithMap(width, height) {
    const editor = Object.create(MapEditor.prototype);
    editor.undoStack = [];
    editor.redoStack = [];
    editor.maxUndoSteps = 50;
    editor.tilemapManager = {
        currentMap: { width, height, data: new Array(width * height * 6).fill(0) },
        renderMap() {}
    };
    editor.regionManager = null;
    editor.notifyUndoStateChange = () => { editor.notified = (editor.notified || 0) + 1; };
    return editor;
}

test('an undo snapshot taken before a resize is discarded, not restored', () => {
    const editor = editorWithMap(20, 15);
    // A paint on the 20x15 map.
    editor.undoStack.push(new Array(20 * 15 * 6).fill(7));

    // Map Properties resizes the map; data is replaced at the new size.
    editor.tilemapManager.currentMap.width = 10;
    editor.tilemapManager.currentMap.height = 10;
    editor.tilemapManager.currentMap.data = new Array(10 * 10 * 6).fill(0);

    editor.undo();

    const map = editor.tilemapManager.currentMap;
    assert.equal(map.data.length, 10 * 10 * 6,
        'restoring the old-sized array would leave data and dimensions disagreeing');
    assert.equal(map.data.every(value => value === 0), true, 'the resized map is untouched');
    assert.equal(editor.undoStack.length, 0, 'the stale snapshot is dropped');
});

test('a redo snapshot from before a resize is discarded too', () => {
    const editor = editorWithMap(8, 8);
    editor.redoStack.push(new Array(30 * 30 * 6).fill(3));

    editor.redo();

    assert.equal(editor.tilemapManager.currentMap.data.length, 8 * 8 * 6);
    assert.equal(editor.redoStack.length, 0);
});

test('same-size history still works exactly as before', () => {
    const editor = editorWithMap(6, 4);
    const painted = new Array(6 * 4 * 6).fill(0);
    painted[0] = 42;

    editor.undoStack.push(painted.slice());
    editor.undo();
    assert.equal(editor.tilemapManager.currentMap.data[0], 42, 'a valid snapshot is restored');
    assert.equal(editor.redoStack.length, 1, 'and the current state became redoable');

    editor.redo();
    assert.equal(editor.tilemapManager.currentMap.data[0], 0, 'redo returns to the newer state');
});

test('a mixed stack keeps only the snapshots that still fit', () => {
    const editor = editorWithMap(5, 5);
    const good = new Array(5 * 5 * 6).fill(1);
    editor.undoStack.push(new Array(9 * 9 * 6).fill(0), good.slice(), new Array(2 * 2 * 6).fill(0));

    editor.dropStaleUndoStates();
    assert.equal(editor.undoStack.length, 1);
    assert.equal(editor.undoStack[0].length, 5 * 5 * 6);
});

test('a resize step keeps the strokes beneath it, checked at the size they were made at (issue 112)', () => {
    const editor = editorWithMap(4, 4);
    const old = new Array(3 * 3 * 6).fill(5), now = new Array(4 * 4 * 6).fill(6);
    editor.undoStack.push(old, { kind: 'resize', token: 't', below: { width: 3, height: 3 } }, now);
    assert.equal(editor.dropStaleUndoStates(), false, 'nothing is stale');
    assert.equal(editor.undoStack.length, 3);
    editor.undoStack.push(new Array(9 * 9 * 6).fill(0));
    editor.undoStack.unshift(new Array(4 * 4 * 6).fill(0));
    assert.equal(editor.dropStaleUndoStates(), true);
    assert.equal(JSON.stringify(editor.undoStack.map(state => state.kind || state.length)), JSON.stringify([3 * 3 * 6, 'resize', 4 * 4 * 6]),
        'above the step the map\'s size, beneath it the old one');
});

test('Resize Map is one Undo step of the map\'s history: the whole map back, then forward (issue 112)', async () => {
    const MapHistory = require(path.join(editorRoot, 'src', 'utils', 'MapHistory.js'));
    const ProjectController = loadClass('ProjectController.js', 'ProjectController');
    const controller = Object.create(ProjectController.prototype);
    const small = { id: 2, width: 3, height: 3, data: new Array(3 * 3 * 6).fill(1), events: [null, { id: 1, x: 2, y: 2 }], reactor3d: { heights: [1] } };
    const large = { id: 2, width: 4, height: 4, data: new Array(4 * 4 * 6).fill(1), events: [null, { id: 1, x: 3, y: 3 }], reactor3d: { heights: [2] } };
    const opened = [];
    const tilemap = {
        currentMap: JSON.parse(JSON.stringify(large)), savedMapState: 'on disk', savedSidecarState: 'sidecar on disk',
        cancelPendingMapLoad() {}, renderMap() {},
        async loadMapObject(map) { opened.push(map.width); this.currentMap = map; this.savedMapState = 'loaded'; return true; }
    };
    const paint = editorWithMap(4, 4);
    paint.tilemapManager = tilemap;
    paint.projectController = controller;
    const events = { undoStack: [], redoStack: [], undo() { this.redoStack.push(this.undoStack.pop()); }, redo() { this.undoStack.push(this.redoStack.pop()); } };
    const system = { startMapId: 2, startX: 3, startY: 3 };
    const statuses = [], kept = [];
    const history = new MapHistory();
    Object.assign(controller, {
        tilemapManager: tilemap, mapEditor: paint, eventManager: events, _mapLoadRequest: 0, _tt: text => text,
        databaseManager: { data: { system }, mutationGeneration: 0 }, uiManager: { updateStatus: text => statuses.push(text) },
        highlightCurrentMap() {}, refreshMap3DView() {}
    });
    const builder = { undoStack: [{ piece: 1 }], redoStack: [], undo() {}, redo() {} };
    // As main.js does when the map opens again: the tiles' and events' steps stay, the others go.
    controller.onMapLoaded = () => { kept.push(controller._keepMapHistory); if (controller._keepMapHistory) history.keepOnly(['tiles', 'events']); };
    globalThis.window = { reactor: { mapHistory: history } };
    try {
        history.register('tiles', { object: paint });
        history.register('events', { object: events });
        history.register('builder', { object: builder });
        // Before the resize: an event moved, then a stroke.
        events.undoStack.push({ moved: 'before' });
        const stroke = new Array(3 * 3 * 6).fill(9);
        paint.undoStack.push(stroke);
        // Map Properties resizes; the map opens again keeping the two histories, and the resize is a step.
        history.keepOnly(['tiles', 'events']);
        controller.recordMapResizeStep({
            before: JSON.stringify(small), below: { width: 3, height: 3 },
            starts: controller.collectSystemStartReferences(system, 2), offsetX: 1, offsetY: 1
        });
        assert.equal(builder.undoStack.length, 0, 'the builder\'s steps were on the old map');
        assert.equal(JSON.stringify(history.undoList), JSON.stringify(['events', 'tiles', 'tiles']));
        events.undoStack.push({ moved: 'after' });

        assert.equal(history.undo(), true, 'Ctrl+Z: the event moved after the resize');
        assert.equal(history.undo(), true, 'Ctrl+Z: the resize');
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual([tilemap.currentMap.width, tilemap.currentMap.reactor3d.heights[0]], [3, 1], 'the old map, its 3D data with it');
        assert.deepEqual(kept, [true], 'opening it again keeps the histories');
        assert.equal(tilemap.savedMapState, 'on disk', 'unsaved: the file holds the resized map');
        assert.deepEqual([system.startX, system.startY], [2, 2], 'the start position moves back');
        assert.equal(history.undo(), true, 'Ctrl+Z: the stroke from before the resize');
        assert.equal(paint.redoStack.length, 2);
        assert.equal(history.undo(), true, 'Ctrl+Z: the event moved before it');
        assert.equal(events.undoStack.length, 0);

        // Forward again, in order.
        assert.equal(history.redo(), true);
        assert.equal(history.redo(), true, 'the stroke');
        assert.equal(history.redo(), true, 'the resize');
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual([tilemap.currentMap.width, tilemap.currentMap.events[1].x], [4, 3]);
        assert.deepEqual([system.startX, system.startY], [3, 3]);
        assert.equal(paint.undoStack.at(-1).kind, 'resize');
        assert.equal(history.redo(), true, 'the event moved after it');
        assert.equal(history.canRedo(), false);

        // Undone again, then the map changed outside the history: the redo is refused and stays.
        history.undo(); history.undo();
        await new Promise(resolve => setImmediate(resolve));
        tilemap.currentMap.data[0] = 7;
        assert.equal(history.redo(), false);
        assert.equal(tilemap.currentMap.width, 3, 'a redo over newer work is not done');
        assert.deepEqual(opened, [3, 4, 3]);
        assert.deepEqual(statuses, ['The resize was undone.', 'The resize was redone.', 'The resize was undone.']);
    } finally {
        delete globalThis.window;
    }
});

test('the shared clipboard file is written atomically for other instances', () => {
    // A whole-map envelope is large; a truncate-in-place write can be read
    // mid-flight by a second editor and break the paste.
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'ReactorClipboard.js'), 'utf8');
    const at = source.indexOf('static writeSharedFile(');
    const body = source.slice(at, source.indexOf('static readSharedFileDetailed(', at));
    assert.match(body, /RRWriteFileAtomicSync/, 'the atomic helper is used when available');
    assert.match(body, /renameSync/, 'guarded on the fs actually supporting rename');
});
