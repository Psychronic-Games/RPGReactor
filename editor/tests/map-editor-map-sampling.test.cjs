const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
require(path.join(editorRoot, 'src', 'utils', 'TilesetSheets.js'));
require(path.join(editorRoot, 'src', 'utils', 'TileTransforms.js'));
const MapEditor = require(path.join(editorRoot, 'src', 'MapEditor.js'));

function makeMap(width, height, valueAt = () => 0) {
    const layerSize = width * height;
    const data = new Array(layerSize * 6);
    for (let layer = 0; layer < 6; layer++) {
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                data[layer * layerSize + y * width + x] = valueAt(layer, x, y);
            }
        }
    }
    return { width, height, data, tilesetId: 3 };
}

function makeDataEditor(map = null) {
    return new MapEditor({ container: null, currentMap: map }, { currentLayer: 'A', selectedTiles: [] });
}

test('right-drag map sampling captures all six planes in either direction', () => {
    const map = makeMap(4, 3, (layer, x, y) => layer * 100 + y * 4 + x);
    const editor = makeDataEditor(map);

    const stamp = editor.captureMapStamp(map, { x: 2, y: 2 }, { x: 1, y: 0 });

    assert.equal(stamp.width, 2);
    assert.equal(stamp.height, 3);
    assert.deepEqual(stamp.data.slice(0, 6), [1, 2, 5, 6, 9, 10]);
    assert.deepEqual(stamp.data.slice(30, 36), [501, 502, 505, 506, 509, 510]);
});

test('map stamps copy zeros, shadows, and regions while clipping at map edges', () => {
    const source = makeMap(2, 2, (layer, x, y) => layer * 10 + y * 2 + x);
    source.data[0] = 0;
    source.data[4 * 4] = 15;
    source.data[5 * 4] = 42;
    const editor = makeDataEditor(source);
    const stamp = editor.captureMapStamp(source, { x: 0, y: 0 }, { x: 1, y: 1 });
    const target = makeMap(3, 3, () => 999);

    const result = editor.applyMapStamp(target, stamp, { x: 2, y: 2 });
    const layerSize = target.width * target.height;

    assert.equal(result.changed, true);
    assert.equal(target.data[2 + 2 * target.width], 0, 'transparent source cells clear visual layers');
    assert.equal(target.data[4 * layerSize + 2 + 2 * target.width], 15, 'shadow masks are copied');
    assert.equal(target.data[5 * layerSize + 2 + 2 * target.width], 42, 'region IDs are copied');
    assert.equal(target.data[1 + 2 * target.width], 999, 'cells left of the clipped destination stay unchanged');
    assert.equal(result.visualUpdates.length, 5);
    assert.equal(result.regionUpdates.length, 1);
});

test('one sampled-map stamp is one undoable edit across every layer', () => {
    const map = makeMap(3, 2, () => 0);
    const tileUpdates = [];
    let regionUpdates = 0;
    let renders = 0;
    const tilemapManager = {
        container: null,
        currentMap: map,
        updateTiles: updates => tileUpdates.push(...updates),
        renderMap: () => { renders++; }
    };
    const editor = new MapEditor(tilemapManager, { currentLayer: 'A', selectedTiles: [] });
    editor.regionManager = {
        enabled: true,
        updateRegionCells: updates => { regionUpdates += updates.length; },
        renderRegions: () => { regionUpdates++; }
    };
    editor.notifyUndoStateChange = () => {};
    editor.mapStamp = {
        width: 1,
        height: 1,
        tilesetId: 3,
        data: [10, 20, 30, 40, 15, 99]
    };

    editor.beginEditState();
    editor.paintMapStamp(1, 1);
    editor.commitEditState();

    assert.equal(editor.undoStack.length, 1);
    assert.equal(tileUpdates.length, 5);
    assert.equal(regionUpdates, 1);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(layer => map.data[layer * 6 + 4]), [10, 20, 30, 40, 15, 99]);

    editor.undo();
    assert.deepEqual(map.data, new Array(36).fill(0));
    // The undo redraws the five tile and shadow cells the stamp changed, not the whole map
    // (a whole redraw restarted the water and the parallax); the region cell goes through its overlay.
    assert.equal(renders, 0);
    assert.equal(tileUpdates.length, 10);
    assert.deepEqual(tileUpdates.slice(5).map(u => [u.x, u.y, u.layer]), [[1, 1, 0], [1, 1, 1], [1, 1, 2], [1, 1, 3], [1, 1, 4]]);
    assert.equal(regionUpdates, 2);

    editor.redo();
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(layer => map.data[layer * 6 + 4]), [10, 20, 30, 40, 15, 99]);
    assert.equal(editor.undoStack.length, 1);
    assert.equal(renders, 0);
});

test('right-drag selects a stamp without touching undo, then left-click places it', () => {
    class FakeDisplayObject {
        constructor() { this.children = []; this.visible = true; this.parent = null; }
        addChild(child) { child.parent = this; this.children.push(child); return child; }
        removeChildren() { const children = this.children; this.children = []; return children; }
        removeChild(child) { this.children = this.children.filter(item => item !== child); }
        destroy() {}
    }
    class FakeGraphics extends FakeDisplayObject {
        clear() { return this; }
        rect() { return this; }
        fill() { return this; }
        stroke() { return this; }
    }
    class FakeContainer extends FakeDisplayObject {
        constructor() { super(); this.handlers = new Map(); }
        on(name, handler) { this.handlers.set(name, handler); }
        off(name, handler) { if (this.handlers.get(name) === handler) this.handlers.delete(name); }
    }
    const previousPixi = global.PIXI;
    global.PIXI = { Graphics: FakeGraphics, Container: FakeContainer };
    try {
        const container = new FakeContainer();
        const map = makeMap(4, 3, (layer, x, y) => layer * 100 + y * 4 + x);
        const updates = [];
        const tilemapManager = {
            container,
            currentMap: map,
            TILE_WIDTH: 48,
            TILE_HEIGHT: 48,
            pauseLazyLoading() {},
            resumeLazyLoading() {},
            updateTiles(changes) { updates.push(...changes); }
        };
        const palette = {
            currentLayer: 'A',
            selectedTiles: [],
            clearSelection() { this.selectedTiles = []; },
            setEnabled() {}
        };
        const editor = new MapEditor(tilemapManager, palette);
        editor.createMapStampPreviewTexture = () => null;
        editor.notifyUndoStateChange = () => {};
        editor.setupMapInteraction();

        const pointer = (button, x, y) => ({
            data: {
                button,
                originalEvent: { button, shiftKey: false, preventDefault() {} },
                getLocalPosition: () => ({ x: x * 48 + 4, y: y * 48 + 4 })
            },
            stopPropagation() {}
        });
        container.handlers.get('rightdown')(pointer(2, 0, 0));
        container.handlers.get('pointermove')(pointer(2, 1, 1));
        container.handlers.get('pointerup')(pointer(2, 1, 1));

        assert.equal(editor.mapStamp.width, 2);
        assert.equal(editor.mapStamp.height, 2);
        assert.equal(editor.undoStack.length, 0, 'sampling does not create history');

        container.handlers.get('pointerdown')(pointer(0, 2, 1));
        container.handlers.get('pointerup')(pointer(0, 2, 1));
        assert.equal(editor.undoStack.length, 1);
        assert.ok(updates.length > 0);

        // A rectangle or ellipse released past the map's edge reaches the edge (it drew nothing before).
        const shapes = [];
        editor.paintRectangle = (start, end) => shapes.push(['rectangle', start, end]);
        editor.paintCircle = (start, end) => shapes.push(['circle', start, end]);
        for (const [tool, release] of [['rectangle', 'pointerupoutside'], ['circle', 'pointerupoutside'], ['rectangle', 'pointerup']]) {
            editor.currentTool = tool;
            editor.isDrawing = true;
            editor.drawStart = { x: 1, y: 1 };
            container.handlers.get(release)(pointer(0, 9, -3));
            assert.deepEqual(shapes.pop(), [tool, { x: 1, y: 1 }, { x: 3, y: 0 }], `${tool} on ${release}`);
            assert.equal(editor.isDrawing, false);
        }
        editor.currentTool = 'rectangle';
        editor.isDrawing = true;
        editor.drawStart = { x: 1, y: 1 };
        container.handlers.get('pointerupoutside')(pointer(2, 9, 9));
        assert.equal(shapes.length, 0, 'a right button released outside is no shape\'s end');
    } finally {
        global.PIXI = previousPixi;
    }
});

test('Escape lets go of whatever is held', () => {
    // Every selection in the map workspace was sticky: a tile picked from the
    // palette, an area lifted with a right-drag, an event clicked on. The only
    // way out of any of them was to pick something else, so there was no way to
    // simply stop painting — and a held stamp keeps painting on the next click
    // whether that was still wanted or not.
    const fs = require('node:fs');
    const main = fs.readFileSync(path.join(editorRoot, 'src', 'main.js'), 'utf8');
    assert.match(main, /installEscapeToDeselect\(\)/);
    assert.match(main, /event\.key !== 'Escape'/);

    const release = main.slice(main.indexOf('    releaseMapSelection() {'));
    const body = release.slice(0, release.indexOf('\n    }'));
    // Ordered, so one press does one thing, most surprising first.
    assert.ok(body.indexOf('mapStamp') < body.indexOf('selectedEvent'),
        'the stamp goes first — carrying one is the easiest to do by accident');
    assert.ok(body.indexOf('selectedEvent') < body.indexOf('selectedTiles'),
        'then the event, then the tile');
    assert.match(body, /selectedTileX/, 'Escape also drops an outlined empty-cell target');

    // A dialog or a text field owns Escape while it is up.
    assert.match(main, /target\.tagName === 'INPUT'/);
    assert.match(main, /modal-overlay/);

    // The ghost under the cursor is drawn on hover and redrawn on the next
    // move, so dropping the selection alone left the last tile sitting on the
    // map until the mouse twitched.
    assert.match(body, /hideTilePreview\?\.\(\)/, 'the hover ghost goes too');
    assert.match(body, /clearPreview\?\.\(\)/);
});

test('deselecting an event takes its highlight with it', () => {
    // `selectEvent(null)` cleared the selection but left the yellow square on
    // the map, so the cell an event used to be on stayed marked.
    const fs = require('node:fs');
    const events = fs.readFileSync(path.join(editorRoot, 'src', 'EventManager.js'), 'utf8');
    const select = events.slice(events.indexOf('    selectEvent(event) {'));
    const body = select.slice(0, select.indexOf('\n    }'));
    assert.match(body, /this\.selectedTileX = null;/);
    assert.match(body, /this\.selectedTileY = null;/);
});

/** An editor over a one-row map: grass, then a tree on grass, then a turned sign on a path on grass. */
function makeLayeredEditor() {
    const GRASS = 2816, PATH = 2816 + 5 * 48, TREE = 48, SIGN = 300;
    const cells = [[GRASS, 0, 0, 0], [GRASS, 0, 0, TREE], [GRASS, PATH, SIGN, 0]];
    const map = makeMap(3, 1, (layer, x) => cells[x][layer] || 0);
    map.rrTileFlips = { '2,0,2': 5 };
    const editor = makeDataEditor(map);
    const palette = editor.tilesetPaletteViewer;
    palette.tabs = [];
    palette.selectLayer = tab => { palette.tabs.push(tab); palette.currentLayer = tab; palette.selectedTiles = []; };
    palette.clearSelection = () => { palette.selectedTiles = []; };
    editor.clearPreview = () => {};
    editor.hideTilePreview = () => {};
    editor.createMapStampPreviewTexture = () => null;
    const pick = (x, to = x) => { editor.mapSampleDrag = { start: { x, y: 0 }, current: { x: to, y: 0 } }; editor.finishMapSampling(); };
    return { map, editor, palette, pick, GRASS, PATH, TREE, SIGN };
}

test('a right-click picks the topmost tile, not the terrain under it', () => {
    const { editor, palette, pick, TREE, SIGN } = makeLayeredEditor();
    pick(1);
    assert.deepEqual(palette.selectedTiles, [{ x: 0, y: 6, layer: 'B' }], 'the tree');
    assert.equal(editor.getBaseTileIdFromPalettePosition(0, 6, 'B'), TREE);
    assert.deepEqual(palette.tabs, ['B'], 'on its own tab');
    assert.equal(editor.mapStamp, null);
    pick(2);
    assert.equal(palette.currentLayer, 'C');
    assert.equal(editor.getBaseTileIdFromPalettePosition(palette.selectedTiles[0].x, palette.selectedTiles[0].y, 'C'), SIGN);
    assert.equal(editor.currentBrushFlip(), 5, 'turned as it lies on the map');
    pick(0);
    assert.deepEqual(palette.selectedTiles, [{ x: 0, y: 0, layer: 'A2', tileId: 2816 }], 'bare grass is still grass');
    assert.equal(editor.currentBrushFlip(), 0);
});

test('with a layer chosen, a right-click picks that layer\'s tile and no other', () => {
    const { editor, palette, pick, GRASS, PATH } = makeLayeredEditor();
    editor.layerMode = 0;
    pick(1);
    assert.equal(palette.selectedTiles[0].tileId, GRASS);
    editor.layerMode = 1;
    pick(2);
    assert.equal(palette.selectedTiles[0].tileId, PATH);
    const held = palette.selectedTiles, notes = [], previous = global.window;
    global.window = { reactor: { uiManager: { showMapNote: text => notes.push(text) } } };
    try { pick(1); } finally { if (previous === undefined) delete global.window; else global.window = previous; }
    assert.equal(palette.selectedTiles, held, 'an empty cell of the layer keeps what is in hand');
    assert.equal(editor.mapStamp, null);
    assert.deepEqual(notes, ['There is no tile on Layer 2 here.']);
});

test('with a layer chosen, a right-drag copies, lays and cuts that layer alone', () => {
    const { map, editor, pick, GRASS, PATH, TREE, SIGN } = makeLayeredEditor();
    editor.tilemapManager.updateTiles = () => {};
    editor.notifyUndoStateChange = () => {};
    editor.layerMode = 2;
    pick(1, 2);
    assert.equal(editor.mapStamp.only, 2);
    assert.deepEqual(editor.mapStamp.data, [0, 0, 0, 0, 0, SIGN, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(editor.mapStamp.flips, { '1,0,2': 5 });
    const at = x => [0, 1, 2, 3].map(z => map.data[z * 3 + x]);
    const result = editor.applyMapStamp(map, editor.mapStamp, { x: 0, y: 0 });
    assert.deepEqual(result.visualUpdates, [{ x: 1, y: 0, layer: 2 }]);
    assert.deepEqual(at(1), [GRASS, 0, SIGN, TREE], 'the other layers stay');
    assert.equal(map.rrTileFlips['1,0,2'], 5);
    editor.copyPickedArea(true);
    assert.deepEqual([at(1), at(2)], [[GRASS, 0, 0, TREE], [GRASS, PATH, 0, 0]], 'Ctrl+X lifts that layer only');
    editor.layerMode = 'auto';
    pick(1, 2);
    assert.equal('only' in editor.mapStamp, false, 'Auto-Select Layer copies every layer, as before');
});

test('a right-click on the map takes the keyboard from the list or field used last', () => {
    const handlers = {};
    const editor = makeDataEditor(makeMap(2, 2));
    editor.tilemapManager.container = { on: (name, fn) => { handlers[name] = fn; }, off() {} };
    editor.createPreviewLayer = editor.hideTilePreview = editor.showMapSampleSelection = () => {};
    editor.tilemapManager.TILE_WIDTH = editor.tilemapManager.TILE_HEIGHT = 48;
    editor.setupMapInteraction();
    const previous = global.document;
    let blurred = 0;
    global.document = { body: {}, activeElement: { blur: () => { blurred++; } } };
    try {
        handlers.rightdown({ data: { getLocalPosition: () => ({ x: 4, y: 4 }), originalEvent: { preventDefault() {} } }, stopPropagation() {} });
    } finally { if (previous === undefined) delete global.document; else global.document = previous; }
    assert.equal(blurred, 1);
    assert.deepEqual(editor.mapSampleDrag.start, { x: 0, y: 0 });
});

test('a right-click on the Regions tab picks the region under the cell', () => {
    const map = makeMap(3, 2, (layer, x, y) => layer === 5 ? (x === 2 && y === 1 ? 17 : 0) : 2048);
    const editor = makeDataEditor(map);
    const picked = [];
    editor.regionManager = { selectRegion: id => picked.push(id) };
    editor.tilesetPaletteViewer = { currentLayer: 'R' };
    let autotile = 0;
    editor.selectPickedTile = () => { autotile++; return true; };
    editor.clearPreview = () => {};
    editor.mapSampleDrag = { start: { x: 2, y: 1 }, current: { x: 2, y: 1 } };
    editor.finishMapSampling();
    editor.mapSampleDrag = { start: { x: 0, y: 0 }, current: { x: 0, y: 0 } };
    editor.finishMapSampling();
    assert.deepEqual(picked, [17, 0], 'the region there, and 0 (the eraser) where there is none');
    assert.equal(autotile, 0, 'no tile is picked behind the Regions tab');
    editor.tilesetPaletteViewer.currentLayer = 'A';
    editor.mapSampleDrag = { start: { x: 2, y: 1 }, current: { x: 2, y: 1 } };
    editor.finishMapSampling();
    assert.equal(autotile, 1, 'on a tile tab the tile is picked as before');
});
