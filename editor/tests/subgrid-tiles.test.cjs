/**
 * Sub-Grid / Pixel-Snapped Fine Placement of Tiles:
 * - RRSubgridTiles snap math, decal normalization, stamp placement, hit testing, and removal
 * - MapEditor sub-grid placement, erasure, undo/redo, and ReactorFeatures gating
 * - Runtime Tilemap.setTileDecals & _addTileDecals rendering (lower/upper layers, flip, wrap, and feature-off)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const SubgridTiles = require('../src/utils/SubgridTiles.js');
const ReactorFeatures = require('../src/ReactorFeatures.js');

test('RRSubgridTiles snaps coordinates at grid, half, quarter, and 1px steps', () => {
    assert.equal(SubgridTiles.snapStep('grid', 48), 48);
    assert.equal(SubgridTiles.snapStep('half', 48), 24);
    assert.equal(SubgridTiles.snapStep('quarter', 48), 12);
    assert.equal(SubgridTiles.snapStep('pixel', 48), 1);

    assert.equal(SubgridTiles.snapCoord(65, 'grid', 48), 48);
    assert.equal(SubgridTiles.snapCoord(65, 'half', 48), 48);
    assert.equal(SubgridTiles.snapCoord(75, 'half', 48), 72);
    assert.equal(SubgridTiles.snapCoord(65, 'quarter', 48), 60);
    assert.equal(SubgridTiles.snapCoord(65.4, 'pixel', 48), 65);
});

test('RRSubgridTiles manages rrTileDecals cleanly, supports stamps, hitTest, and deletes empty key', () => {
    const map = { id: 1, width: 10, height: 10, data: [] };
    assert.deepEqual(SubgridTiles.read(map), []);

    const added = SubgridTiles.addStamp(
        map,
        [{ tileId: 10, offsetX: 0, offsetY: 0 }, { tileId: 11, offsetX: 1, offsetY: 0 }],
        30, 50, 48,
        { flip: 2, layerFor: id => (id === 11 ? 1 : 0) }
    );
    assert.equal(added.length, 2);
    assert.deepEqual(added[0], { id: 1, tileId: 10, x: 30, y: 50, layer: 0, flip: 2 });
    assert.deepEqual(added[1], { id: 2, tileId: 11, x: 78, y: 50, layer: 1, flip: 2 });

    // Top-most overlapping decal is picked first by hitTest/removeAt.
    SubgridTiles.add(map, { tileId: 25, x: 34, y: 54, layer: 1 });
    const top = SubgridTiles.hitTest(map, 40, 60, 48);
    assert.equal(top.decal.tileId, 25);

    const removed1 = SubgridTiles.removeAt(map, 40, 60, 48);
    assert.equal(removed1.tileId, 25);
    assert.equal(map.rrTileDecals.length, 2);

    SubgridTiles.removeAt(map, 40, 60, 48);
    SubgridTiles.removeAt(map, 80, 60, 48);
    assert.equal(Object.hasOwn(map, 'rrTileDecals'), false, 'empty rrTileDecals is deleted');
});

test('MapEditor places, erases, undoes, and redoes sub-grid tiles and respects ReactorFeatures', () => {
    const mapEditorSrc = fs.readFileSync(path.join(editorRoot, 'src/MapEditor.js'), 'utf8');
    const MapEditor = vm.runInNewContext(`${mapEditorSrc}\nMapEditor;`, {
        console,
        window: {},
        globalThis: { RRSubgridTiles: SubgridTiles, ReactorFeatures }
    });

    let renderCount = 0;
    let editedCount = 0;
    const map = { id: 1, width: 10, height: 10, data: new Array(600).fill(0) };
    const editor = Object.create(MapEditor.prototype);
    editor.undoStack = [];
    editor.redoStack = [];
    editor.maxUndoSteps = 50;
    editor.layerMode = 'auto';
    editor.snapMode = 'grid';
    editor.brushFlip = 1;
    const flags = [];
    flags[12] = 0x10;
    editor.tilemapManager = {
        TILE_WIDTH: 48,
        TILE_HEIGHT: 48,
        currentMap: map,
        currentTileset: { flags },
        renderTileDecals: () => { renderCount++; }
    };
    editor.tilesetPaletteViewer = {
        selectedTiles: [{ tileId: 12, x: 0, y: 0 }]
    };
    editor.projectController = { databaseManager: { getSystem: () => ({}) } };
    editor.hideTilePreview = () => {};
    editor.notifyUndoStateChange = () => {};
    editor.notifyMapEdited = () => { editedCount++; };

    editor.setSnapMode('quarter');
    assert.equal(editor.snapMode, 'quarter');
    assert.equal(editor.isSubgridActive(), true);

    // Place a star tile at snapped quarter-tile coordinates (60, 36).
    assert.equal(editor.paintSubgridAt({ x: 65, y: 40 }), true);
    assert.equal(map.rrTileDecals.length, 1);
    assert.deepEqual(map.rrTileDecals[0], { id: 1, tileId: 12, x: 60, y: 36, layer: 1, flip: 1 });
    assert.equal(renderCount, 1);
    assert.equal(editedCount, 1);

    // Undo restores empty decals; Redo puts it back.
    editor.undo();
    assert.equal(Object.hasOwn(map, 'rrTileDecals'), false);
    editor.redo();
    assert.equal(map.rrTileDecals.length, 1);

    // Erase removes the decal and Undo brings it back.
    assert.equal(editor.eraseSubgridAt({ x: 70, y: 45 }), true);
    assert.equal(Object.hasOwn(map, 'rrTileDecals'), false);
    editor.undo();
    assert.equal(map.rrTileDecals.length, 1);

    // Turning subgridTiles feature off locks snapMode back to 'grid'.
    editor.projectController.databaseManager.getSystem = () => ({ rrFeatures: { subgridTiles: false } });
    editor.setSnapMode('pixel');
    assert.equal(editor.snapMode, 'grid');
    assert.equal(editor.isSubgridActive(), false);
});

test('runtime Tilemap.setTileDecals and _addTileDecals draw decals onto lower/upper layers with flips and respect ReactorFeatures', () => {
    const featuresSrc = fs.readFileSync(path.join(repoRoot, 'runtime/reactor_features.js'), 'utf8');
    const displaySrc = fs.readFileSync(path.join(repoRoot, 'runtime/reactor_core_display.js'), 'utf8');

    const ctx = {
        console,
        Rectangle: function() {},
        Point: function() {},
        PIXI: {
            Container: function() {}, Sprite: function() {}, Graphics: function() {},
            ObjectRenderer: function() {}, BatchRenderer: function() {}, TilingSprite: function() {},
            Rectangle: function() {}, Texture: {}, BaseTexture: {}, Filter: function() {},
            RenderTexture: {}, Matrix: function() {}, Point: function() {}, utils: {}
        },
        document: { createElement: () => ({ getContext: () => ({}) }) },
        window: {},
        $dataSystem: {}
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(featuresSrc, ctx);
    vm.runInContext(displaySrc, ctx);

    const drawn = [];
    const tilemap = Object.create(ctx.Tilemap.prototype);
    tilemap.tileWidth = 48;
    tilemap.tileHeight = 48;
    tilemap.width = 816;
    tilemap.height = 624;
    tilemap._margin = 20;
    tilemap._mapWidth = 20;
    tilemap._mapHeight = 15;
    tilemap.horizontalWrap = false;
    tilemap.verticalWrap = false;
    tilemap._lowerLayer = { name: 'lower' };
    tilemap._upperLayer = { name: 'upper' };
    tilemap._rrSpotFlip = 0;
    tilemap._addNormalTile = function(layer, tileId, dx, dy) {
        drawn.push({ layer: layer.name, tileId, dx, dy, flip: this._rrSpotFlip });
    };

    tilemap.setTileDecals([
        { id: 1, tileId: 10, x: 100, y: 50, layer: 0, flip: 3 },
        { id: 2, tileId: 20, x: 200, y: 120, layer: 1, flip: 0 },
        { id: 3, tileId: 30, x: 5000, y: 5000, layer: 0 } // off-screen -> culled
    ]);
    assert.equal(tilemap._rrTileDecals.length, 3);
    tilemap._addTileDecals(1, 0); // originX = 48, originY = 0
    assert.deepEqual(drawn, [
        { layer: 'lower', tileId: 10, dx: 52, dy: 50, flip: 3 },
        { layer: 'upper', tileId: 20, dx: 152, dy: 120, flip: 0 }
    ]);
    assert.equal(tilemap._rrSpotFlip, 0, 'flip state is restored after drawing decals');

    // When subgridTiles feature is off, setTileDecals ignores decals cleanly.
    ctx.$dataSystem = { rrFeatures: { subgridTiles: false } };
    tilemap.setTileDecals([{ id: 1, tileId: 10, x: 100, y: 50, layer: 0 }]);
    assert.equal(tilemap._rrTileDecals, null);
});
