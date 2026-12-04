'use strict';
// The map audit's fixes for tiles, placed models and structures (2026-12-03): what a stroke stacks, what a
// re-laid building keeps, what a captured person carries, what the Passage view marks, and the code that went.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const src = path.join(repoRoot, 'editor', 'src');
const read = p => fs.readFileSync(path.resolve(repoRoot, p), 'utf8');
// Values made inside a vm context are another realm's: compare them as data.
const plain = value => JSON.parse(JSON.stringify(value));

global.RRTilesetSheets = require(path.join(src, 'utils', 'TilesetSheets.js'));
const MapEditor = require(path.join(src, 'MapEditor.js'));
const MapHistory = require(path.join(src, 'utils', 'MapHistory.js'));
const S2D = require(path.join(src, 'utils', 'Structure2D.js'));
const SC = require(path.join(src, 'utils', 'StructureCapture.js'));

//-----------------------------------------------------------------------------
// Tiles

/** A map editor on a one-row map with the B tab's tiles picked (`selection`: palette cells). */
function painter(width, selection) {
    const data = new Array(width * 6).fill(0);
    const map = { id: 1, width, height: 1, data, tilesetId: 1 };
    const palette = { currentLayer: 'B', selectedTiles: selection, tilesetTextures: {}, clearSelection() {} };
    const editor = new MapEditor({ currentMap: map, TILE_WIDTH: 48, TILE_HEIGHT: 48, currentTileset: { flags: [] }, isHigherTile: () => false,
        isA2DecorationKind: () => false, updateTiles() {}, renderMap() {}, pauseLazyLoading() {}, resumeLazyLoading() {} }, palette);
    editor.layerMode = 'auto';
    const cell = x => [0, 1, 2, 3].map(z => map.data[z * width + x]);
    return { editor, map, cell };
}

test('automatic layers: the same tile painted again changes nothing', () => {
    const { editor, map, cell } = painter(3, [{ x: 1, y: 0, layer: 'B' }]);
    // A fence and a sign already stand on cell 0.
    map.data[2 * 3] = 50; map.data[3 * 3] = 60;
    editor.beginEditState();
    for (const x of [0, 1, 0, 1, 0]) editor.paintTile(x, 0);
    editor.commitEditState();
    assert.deepEqual(cell(0), [0, 50, 60, 1], 'one copy on top; the fence and the sign are still under it');
    // And in a later stroke, and with the rectangle drawn twice.
    editor.beginEditState();
    editor.paintTile(0, 0);
    editor.paintRectangle({ x: 0, y: 0 }, { x: 1, y: 0 });
    editor.paintRectangle({ x: 0, y: 0 }, { x: 1, y: 0 });
    editor.commitEditState();
    assert.deepEqual(cell(0), [0, 50, 60, 1]);
    assert.deepEqual(cell(1), [0, 0, 0, 1]);
});

test('automatic layers: a 2x1 brush dragged a cell at a time leaves no stray tile underneath', () => {
    const { editor, map, cell } = painter(4, [{ x: 1, y: 0, layer: 'B' }, { x: 2, y: 0, layer: 'B' }]);
    map.data[3 * 4 + 1] = 77;
    editor.beginEditState();
    for (const x of [0, 1, 2]) editor.paintTile(x, 0);
    editor.commitEditState();
    assert.deepEqual([0, 1, 2, 3].map(cell), [[0, 0, 0, 1], [0, 0, 77, 1], [0, 0, 0, 1], [0, 0, 0, 2]],
        'each cell holds what stood there before the stroke and the stroke\'s last tile');
    // A second stroke with another tile does stack: that is what painting over is.
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 3, y: 0, layer: 'B' }];
    editor.beginEditState();
    editor.paintTile(0, 0);
    editor.commitEditState();
    assert.deepEqual(cell(0), [0, 0, 1, 3]);
});

test('Ctrl+Z in the middle of a stroke takes back that stroke, not the one before it', () => {
    const main = read('editor/src/main.js');
    const found = /history\.register\('tiles', \{ object: mapEditor,[\s\S]*?settle: (\(\) => \{[^\n]*\}),\n/.exec(main);
    assert.ok(found, 'the tiles history is registered with a settle');
    const { editor, cell } = painter(3, [{ x: 1, y: 0, layer: 'B' }]);
    // eslint-disable-next-line no-new-func
    const settle = new Function('mapEditor', `return ${found[1]};`)(editor);
    const history = new MapHistory({});
    history.register('tiles', { object: editor, settle });
    editor.beginEditState(); editor.paintTile(0, 0); editor.commitEditState();
    assert.equal(editor.undoStack.length, 1);
    // A second stroke, still held down.
    editor.beginEditState(); editor.isDrawing = true; editor.paintTile(1, 0);
    editor.undo();
    assert.equal(editor.isDrawing, false, 'the stroke ended');
    assert.equal(editor.activeEditState, null);
    assert.deepEqual([cell(0), cell(1)], [[0, 0, 0, 1], [0, 0, 0, 0]], 'the stroke being drawn went; the earlier one stays');
    assert.equal(editor.undoStack.length, 1);
    editor.redo();
    assert.deepEqual(cell(1), [0, 0, 0, 1], 'and it comes back with Redo');
});

test('the tileset picker lists the F and G sheets', () => {
    const context = { RRTilesetSheets: global.RRTilesetSheets };
    vm.createContext(context);
    vm.runInContext(read('editor/src/TilesetPicker.js') + '\nglobalThis.TilesetPicker = TilesetPicker;', context);
    assert.deepEqual(plain(context.TilesetPicker.SHEETS), ['A1', 'A2', 'A3', 'A4', 'A5', 'B', 'C', 'D', 'E', 'F', 'G']);
    const names = new Array(11).fill(''); names[10] = 'Only-G';
    assert.equal(context.TilesetPicker.coverSheet({ tilesetNames: names }), 'Only-G', 'a tileset with only a G sheet still has a cover');
    assert.match(read('editor/src/TilesetPicker.js'), /TilesetPicker\.SHEETS\.map\(\(sheet, index\) => \(\{ sheet, name: names\[index\] \}\)\)/);
});

test('a map whose tileset is missing shows the fallback tileset in the palette, not the previous map\'s', async () => {
    const tilesets = [null, { id: 1, name: 'First', tilesetNames: ['', '', '', '', '', 'First_B'] }, { id: 2, name: 'Second', tilesetNames: ['', '', '', '', '', 'Second_B'] }];
    const context = { console: { warn() {}, error() {}, log() {} }, RRJson: { parse: text => JSON.parse(String(text)) }, document: { getElementById: () => null } };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(read('editor/src/TilesetPaletteViewer.js') + '\nglobalThis.TilesetPaletteViewer = TilesetPaletteViewer;', context);
    const make = list => {
        const viewer = Object.create(context.TilesetPaletteViewer.prototype);
        Object.assign(viewer, { projectPath: '/p', path, fs: { existsSync: () => true, readFileSync: () => JSON.stringify(list), statSync() { throw new Error('none'); } },
            _loadedTilesetId: null, _loadedPicturesKey: null, tilesetTextures: {}, selectedTiles: [], currentLayer: 'B' });
        viewer.refreshTileMetrics = () => {};
        viewer.renderSelectionInfo = () => {};
        viewer.renderCurrentLayer = () => { viewer.drawn = (viewer.drawn || 0) + 1; };
        viewer.loadTilesetImages = async () => { viewer.tilesetTextures = { B: viewer.currentTileset.tilesetNames[5] }; };
        return viewer;
    };
    const viewer = make(tilesets);
    await viewer.loadTilesetForMap({ id: 1, tilesetId: 2 });
    assert.equal(viewer.tilesetTextures.B, 'Second_B');
    viewer.selectedTiles = [{ x: 0, y: 0, layer: 'B' }];
    await viewer.loadTilesetForMap({ id: 2, tilesetId: 9 });
    assert.equal(viewer.currentTileset.name, 'First', 'the first tileset there is: what TilemapManager.commitLoadedMap draws the map with');
    assert.equal(viewer.tilesetTextures.B, 'First_B');
    assert.equal(viewer.selectedTiles.length, 0, 'a selection made on the other tileset is let go');
    assert.match(read('editor/src/TilemapManager.js'), /tileset = this\.databaseManager\.getTilesets\(\)\[0\];/);
    // No tileset at all: an empty palette.
    const bare = make([null]);
    bare.tilesetTextures = { B: 'Second_B' }; bare._loadedTilesetId = 2;
    await bare.loadTilesetForMap({ id: 3, tilesetId: 4 });
    assert.deepEqual(plain(bare.tilesetTextures), {});
    assert.equal(bare.drawn, 1, 'and it is drawn empty');
});

//-----------------------------------------------------------------------------
// Buildings

function builderContext() {
    const ctx = {
        console, require, Buffer, setTimeout, clearTimeout, module: { exports: {} },
        document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, querySelectorAll: () => [] },
        CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
        rrEscapeHtml: text => String(text)
    };
    ctx.window = ctx;
    ctx.Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), ctx);
    vm.runInNewContext(read('editor/src/utils/StructurePlan.js'), ctx);
    ctx.RRStructurePlan = ctx.RRStructurePlan || ctx.module.exports;
    vm.runInNewContext(read('editor/src/utils/StructureCapture.js'), ctx);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js') + '\n;globalThis.PieceBuilderManager = PieceBuilderManager;', ctx);
    return ctx;
}

/** A hut at (10, 12) with two doors, two models and a villager who wears a model, stands a tile up and covers 2 x 3 tiles. */
function hamlet(E) {
    const map = { id: 3, width: 40, height: 40, events: [null], reactor3d: { version: 1, mode: '3d' } };
    const pieces = [];
    let id = 1;
    const put = p => pieces.push(Object.assign({ id: id++, z: 0, rot: 0, material: 'Stone' }, p));
    for (let x = 10; x <= 14; x++) put({ kind: 'floor', x, y: 12, material: 'Wood' });
    for (let x = 10; x <= 14; x++) put({ kind: 'wall', x, y: 13, z: 1 });
    put({ kind: 'door', x: 11, y: 14, z: 1, rot: 2, material: 'Wood', style: 'plank', opens: 'locked', tag: 'front' });
    put({ kind: 'door', x: 13, y: 14, z: 1, rot: 2, material: 'Wood', style: 'plank', opens: 'auto', tag: 'side' });
    E.restorePieces(map, pieces);
    E.addProp(map, { name: 'Map-Objects/Tree-01', x: 10, y: 14, size: 6 });
    E.addProp(map, { name: 'Map-Objects/Barrel', x: 14, y: 14, size: 1 });
    map.events.push({ id: 1, name: 'Villager', note: '', x: 12, y: 12, pages: [{ image: { direction: 4, characterName: '', characterIndex: 0 }, list: [{ code: 0, indent: 0, parameters: [] }] }] });
    map.reactor3d.events = { 1: { 0: { name: 'People/Villager', ext: '.glb', size: 2 } } };
    map.reactor3d.eventZ = { 1: 1 };
    E.setEventSize(map, 1, [2, 3]);
    return map;
}

/** The hamlet's hut captured (with its people) and laid on an empty map as building 1 at (3, 4). */
function laidHut() {
    const ctx = builderContext(), E = ctx.RRMapElevation, SP = ctx.RRStructurePlan;
    const source = hamlet(E);
    const result = ctx.RRStructureCapture.capture(source, E.pieces(source).map(p => p.id), { E, name: 'Hut', events: true });
    const plan = plain(result.plan);
    const map = { id: 4, width: 30, height: 30, events: [null], reactor3d: { version: 1, mode: '3d' } };
    const manager = new ctx.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    manager.resolvePlan = () => null;
    manager.loadEventTemplate = name => { const found = result.templates.find(t => t.name === name); return found ? plain(found.event) : null; };
    manager.announce = () => {}; manager.refreshStatus = () => {}; manager._syncPanel = () => {}; manager._ghostChanged = () => {}; manager._clearFoliage = () => null;
    assert.equal(manager._lay(map, plan, { group: 1, plan: 'Hut.json', x: 3, y: 4, rot: 0, scale: 1 }), true);
    return { ctx, E, SP, source, result, plan, map, manager };
}

test('a building laid again keeps the numbers of its models and its door pieces', () => {
    const { E, plan, map, manager } = laidHut();
    const doors = () => plain(E.pieces(map).filter(p => p.kind === 'door').map(p => [p.tag, p.id]).sort());
    const models = () => plain(E.props(map).filter(p => p.structure === 1).map(p => [p.name, p.id]).sort());
    const doorsBefore = doors(), modelsBefore = models();
    assert.equal(doorsBefore.length, 2); assert.equal(modelsBefore.length, 2);
    // The map gains a piece and a model of its own, numbered after the building's.
    E.restorePieces(map, E.pieces(map).concat([{ id: 500, kind: 'wall', x: 25, y: 25, z: 1, rot: 0, material: 'Stone' }]));
    const own = E.addProp(map, { name: 'Map-Objects/Rock', x: 25, y: 26, size: 1 });
    // Moved, then turned a quarter: the same numbers each time.
    assert.equal(manager._lay(map, plan, { group: 1, plan: 'Hut.json', x: 8, y: 9, rot: 0, scale: 1 }), true);
    assert.deepEqual(doors(), doorsBefore, 'a door\'s lock and what a script said of it are kept by its number');
    assert.deepEqual(models(), modelsBefore, 'a command that names a model still finds it');
    assert.equal(manager._lay(map, plan, { group: 1, plan: 'Hut.json', x: 8, y: 9, rot: 1, scale: 1 }), true);
    assert.deepEqual(doors(), doorsBefore);
    assert.deepEqual(models(), modelsBefore);
    const ids = E.pieces(map).map(p => p.id);
    assert.equal(new Set(ids).size, ids.length, 'no two pieces share a number');
    assert.equal(E.pieces(map).some(p => p.id === 500), true);
    assert.equal(E.propById(map, own).name, 'Map-Objects/Rock');
    assert.equal(new Set(E.props(map).map(p => p.id)).size, E.props(map).length);
});

test('a captured person keeps its model, height and size through a stamp, and loses them with the building', () => {
    const { E, SP, result, map, manager } = laidHut();
    assert.deepEqual(plain(result.templates[0].event.reactor3d), { models: { 0: { name: 'People/Villager', ext: '.glb', size: 2 } }, z: 1, size: [2, 3] });
    const person = map.events.find(event => event && event.name === 'Villager');
    assert.ok(person, 'the stamp made the villager');
    assert.equal('reactor3d' in person, false, 'the records are the map\'s, not the event\'s');
    assert.deepEqual(plain(map.reactor3d.events[person.id]), { 0: { name: 'People/Villager', ext: '.glb', size: 2 } });
    assert.equal(map.reactor3d.eventZ[person.id], 1);
    assert.deepEqual(plain(E.eventSizeEntry(map, person.id)), [2, 3]);
    // Removed and undone: the step puts the records back with the event.
    const saved = manager._snapshot(map, { effects: true, events: true });
    assert.equal(SP.removeGroupEvents(map, 1), 1);
    assert.equal(map.reactor3d.events, undefined, 'no model left for the next event given that number');
    assert.equal(map.reactor3d.eventZ, undefined);
    assert.equal(E.eventSizeEntry(map, person.id), null);
    manager._restoreStructureEvents(map, JSON.parse(saved.events));
    assert.equal(map.events[person.id].name, 'Villager');
    assert.deepEqual(plain(SP.eventRecords(map, person.id)), { models: { 0: { name: 'People/Villager', ext: '.glb', size: 2 } }, z: 1, size: [2, 3] });
    // An event made in a number that had records left over starts clean.
    const stale = { id: 5, width: 10, height: 10, events: [null], reactor3d: { version: 1, events: { 1: { 0: { name: 'Old' } } }, eventZ: { 1: 3 } } };
    SP.placeEvents(stale, 2, [{ key: 'guard', name: 'Guard', template: '', direction: 2, at: [1, 1] }], () => null);
    assert.equal(stale.events[1].name, 'Guard');
    assert.equal(stale.reactor3d.events, undefined);
    assert.equal(stale.reactor3d.eventZ, undefined);
});

test('a stamped building whose plan is gone can still be moved, with what it brought', () => {
    const { E, map, manager } = laidHut();
    manager.structures = () => [];
    manager.selectedGroup = 1;
    const person = map.events.find(event => event && event.name === 'Villager');
    const before = { bounds: plain(E.pieceGroupBounds(map, 1)), person: [person.x, person.y], models: plain(E.props(map).map(p => [p.id, p.x, p.y])), doors: plain(E.pieces(map).filter(p => p.kind === 'door').map(p => p.id)) };
    assert.equal(manager.moveSelectedTo(before.bounds.x0 + 5, before.bounds.y0 + 2), true);
    assert.deepEqual(plain(E.pieceGroupBounds(map, 1)), { x0: before.bounds.x0 + 5, y0: before.bounds.y0 + 2, x1: before.bounds.x1 + 5, y1: before.bounds.y1 + 2 });
    assert.deepEqual([E.structureOf(map, 1).x, E.structureOf(map, 1).y], [3 + 5, 4 + 2], 'its record follows');
    assert.deepEqual([person.x, person.y], [before.person[0] + 5, before.person[1] + 2], 'and its people');
    assert.deepEqual(plain(E.props(map).map(p => [p.id, p.x, p.y])), before.models.map(([id, x, y]) => [id, x + 5, y + 2]), 'and its models');
    assert.deepEqual(plain(E.pieces(map).filter(p => p.kind === 'door').map(p => p.id)), before.doors);
    manager.undo();
    assert.deepEqual(plain(E.pieceGroupBounds(map, 1)), before.bounds, 'one step back');
    const back = map.events.find(event => event && event.name === 'Villager');
    assert.deepEqual([back.x, back.y], before.person);
    assert.deepEqual(plain(E.props(map).map(p => [p.id, p.x, p.y])), before.models);
});

//-----------------------------------------------------------------------------
// Placed models

function propsContext() {
    const context = { console, JSON, Math, Number, String, Array, Object, RegExp, Map, Set };
    context.window = context;
    context.document = { addEventListener() {}, removeEventListener() {} };
    context.ModelPropsPreview2D = class { constructor() {} };
    vm.createContext(context);
    vm.runInContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInContext(read('editor/src/ModelPropsManager.js') + '\nwindow.ModelPropsManager = ModelPropsManager;', context);
    const manager = new context.ModelPropsManager(null);
    manager.render = () => {};
    manager._syncPanel = () => {};
    return { context, manager, E: context.RRMapElevation };
}

test('the picker\'s size and turn survive choosing a new model', () => {
    const { context, manager } = propsContext();
    context.ModelGraphicPicker = class { show(current, done) { done({ name: 'Map-Objects/Tree-02', ext: '.glb', file: '', size: 2.8, yaw: 45, pitch: 10, roll: 5 }); } };
    manager.model = { name: 'Map-Objects/Tree-01', ext: '.glb', file: '' };
    manager.fields.z = 3;
    manager.openModelPicker();
    assert.equal(manager.model.name, 'Map-Objects/Tree-02');
    assert.deepEqual([manager.fields.size, manager.fields.yaw, manager.fields.pitch, manager.fields.roll], [2.8, 45, 10, 5]);
    assert.equal(manager.fields.z, 0, 'what the last model was given beside that still starts over');
});

test('a click with a pixel of movement leaves a free-placed model where it is; a tile\'s drag moves it a whole tile', () => {
    const { manager, E } = propsContext();
    const map = { id: 1, width: 20, height: 20, note: '<3d>' };
    const id = E.addProp(map, { name: 'Props/crate', x: 3.37, y: 5.62 });
    manager.currentMap = map;
    manager.active = true;
    manager.tilemapManager = { TILE_WIDTH: 48, TILE_HEIGHT: 48, container: {} };
    manager.select = selected => { manager.selectedId = selected; };
    manager.propAtPoint = () => manager.prop(id);
    const at = (x, y) => ({ data: { button: 0, originalEvent: {}, getLocalPosition: () => ({ x, y }) } });
    const down = [3.37 * 48 + 24, 5.62 * 48 + 24];
    manager._pointerDown(at(down[0], down[1]), {});
    manager._pointerMove(at(down[0] + 1, down[1] - 1), {});
    manager._pointerUp();
    assert.deepEqual([manager.prop(id).x, manager.prop(id).y], [3.37, 5.62], 'not snapped to the grid');
    assert.equal(manager._undo.length, 0, 'and a click is not an undo step');
    manager._pointerDown(at(down[0], down[1]), {});
    manager._pointerMove(at(down[0] + 30, down[1]), {});
    assert.equal(manager.prop(id).x, 4.37, 'past half a tile it goes one whole tile from where it stood');
    manager._pointerMove(at(down[0] + 48 * 2, down[1] - 48), {});
    manager._pointerUp();
    assert.deepEqual([manager.prop(id).x, manager.prop(id).y], [5.37, 4.62]);
    assert.equal(manager._undo.length, 1, 'the whole drag is one step');
    manager.undo();
    assert.deepEqual([manager.prop(id).x, manager.prop(id).y], [3.37, 5.62]);
});

test('the Passage view skips walk-through models and marks under one lifted a tile', async () => {
    const { context, E } = propsContext();
    vm.runInContext(read('editor/src/TilemapManager.js') + '\nwindow.TilemapManager = TilemapManager;', context);
    const T = context.TilemapManager;
    context.Reactor3D = { normalizeModelSpec: spec => (spec && spec.name ? spec : null), blockedTilesFor: (template, sidecar, spec, direction, x, y) => [{ x: Math.round(x), y: Math.round(y) }] };
    const map = { id: 1, width: 20, height: 20, note: '<3d>', events: [] };
    E.addProp(map, { name: 'Props/crate', x: 1, y: 1 });
    E.addProp(map, { name: 'Props/curtain', x: 2, y: 1, passable: true });
    E.addProp(map, { name: 'Props/sign', x: 3, y: 1, z: 1 });
    E.addProp(map, { name: 'Props/lamp', x: 4, y: 1, z: 1.5 });
    const placed = T.modelPlacements(map);
    assert.deepEqual(plain(placed.map(entry => entry.spec.name)), ['Props/crate', 'Props/sign', 'Props/lamp'], 'one set to be walked through is no body');
    // The game's rule: a walker is 1.5 tiles tall, so a model's feet must be that high to clear him.
    assert.equal(T.modelBlocksWalker(0, { size: 2 }), true);
    assert.equal(T.modelBlocksWalker(1, { size: 2 }), true, 'lifted a tile, it is still in the way');
    assert.equal(T.modelBlocksWalker(1.5, { size: 2 }), false);
    assert.equal(T.modelBlocksWalker(-3, { size: 2 }), false, 'sunk wholly under the ground');
    assert.equal(T.modelBlocksWalker(-3, { size: 2 }, { userData: { glbSize: { x: 1, y: 4, z: 1 } } }), false);
    assert.equal(T.modelBlocksWalker(-1, { size: 2 }, { userData: { glbSize: { x: 1, y: 4, z: 1 } } }), true, 'its top still stands out of the ground');
    assert.match(read('runtime/reactor_3d_models.js'), /return za < zb \+ hb - 1e-6 && zb < za \+ ha - 1e-6;/);
    // Drawn: one red fill for each model in the way.
    const drawn = [];
    context.PIXI = { Graphics: class { constructor() { this.cells = []; } rect(x, y) { this.cells.push([Math.round(x / 48), Math.round(y / 48)]); return this; } fill() { return this; } } };
    context.RREventPreviewModels = { templateFor: async () => ({ userData: { reactorSidecar: null } }) };
    const tilemap = Object.create(T.prototype);
    Object.assign(tilemap, { currentMap: map, _passageGeneration: 1, projectController: null });
    tilemap._drawModelPassage({ parent: {}, addChildAt: fill => drawn.push(fill.cells) }, 48, 48);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(drawn.map(cells => cells[0]).sort(), [[1, 1], [3, 1]], 'the crate and the sign a tile up; not the curtain, not the lamp above head height');
    assert.match(read('editor/src/ModelPropsManager.js'), /if \(!prop \|\| prop\.passable \|\| typeof RREventPreviewModels === 'undefined'/, 'the selected model\'s red footprint follows');
});

test('the copied model does not cross into another project', () => {
    const { context, manager } = propsContext();
    context.ModelPropsManager.clipboard = { name: 'Props/crate', size: 2 };
    manager.onProjectChanged();
    assert.equal(context.ModelPropsManager.clipboard, null);
});

//-----------------------------------------------------------------------------
// 2D structures

const plan2D = surfaces => ({ dimension: '2d', size: [2, 2], baked: { below: 'structures/Hut-a-below', over: '', cells: { '0,0': 2 } }, surfaces });

test('a 2D structure\'s surfaces keep their numbers, clear of the map\'s own and of event commands', () => {
    const command = id => ({ code: 357, indent: 0, parameters: ['RPGReactor', 'ShowVideoSurface', 'Show Media Surface', { id }] });
    const map = { id: 1, width: 10, height: 10,
        events: [null, { id: 1, pages: [{ list: [command(2), command('7'), { code: 0, indent: 0, parameters: [] }] }] }],
        reactor3d: { version: 1, mediaSurfaces: [{ id: 1, target: 'map', movie: 'own', x: 1, y: 1 }] } };
    const plans = { 'Hut.json': plan2D([{ id: 1, target: 'map', movie: 'a', x: 0, y: 0 }, { id: 2, target: 'map', movie: 'b', x: 1, y: 0 }]) };
    S2D.add(map, 'Hut.json', 3, 3);
    S2D.add(map, 'Hut.json', 6, 6);
    assert.equal(S2D.apply(map, file => plans[file]), true);
    const ids = () => map.reactor3d.mediaSurfaces.filter(row => row.structure2d).map(row => [row.structure2d, row.movie, row.id]);
    const first = ids();
    assert.deepEqual(first, [[1, 'a', 8], [1, 'b', 9], [2, 'a', 10], [2, 'b', 11]], 'above the map\'s surface 1 and the commands\' 2 and 7');
    assert.equal(S2D.apply(map, file => plans[file]), false, 'a second apply changes nothing');
    assert.deepEqual(ids(), first);
    // The map gains a surface of its own, and the first structure is taken off: the others keep theirs.
    map.reactor3d.mediaSurfaces.unshift({ id: 20, target: 'map', movie: 'own2', x: 2, y: 2 });
    S2D.remove(map, 1);
    S2D.apply(map, file => plans[file]);
    assert.deepEqual(ids(), [[2, 'a', 10], [2, 'b', 11]]);
    // A number an event command has since taken is given up for a new one.
    map.events[1].pages[0].list.unshift(command(10));
    S2D.apply(map, file => plans[file]);
    assert.deepEqual(ids(), [[2, 'a', 21], [2, 'b', 11]]);
});

test('deleting a 2D structure takes it off the maps that are not open, rows and all', () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-map-audit-'));
    try {
        fs.mkdirSync(path.join(project, 'data'));
        const map = { width: 10, height: 10, data: [], events: [null], rrImageLayers: [{ name: 'own', layer: 'ground' }] };
        const plans = { 'Hut.json': plan2D([]), 'Barn.json': plan2D([]) };
        S2D.add(map, 'Hut.json', 3, 3);
        S2D.add(map, 'Barn.json', 6, 6);
        S2D.apply(map, file => plans[file]);
        assert.equal(map.rrImageLayers.length, 3);
        fs.writeFileSync(path.join(project, 'data', 'Map001.json'), JSON.stringify(map));
        fs.writeFileSync(path.join(project, 'data', 'Map002.json'), JSON.stringify({ width: 4, height: 4, data: [], events: [null] }));
        const context = { console, require, RRStructure2D: S2D, document: { addEventListener() {} } };
        context.window = context;
        vm.createContext(context);
        vm.runInContext(read('editor/src/Structure2DWorkshop.js') + '\nglobalThis.Structure2DWorkshop = Structure2DWorkshop;', context);
        // The Hut's record is deleted: its plan is gone from the Database, its file from the list of files kept.
        delete plans['Hut.json'];
        const changed = context.Structure2DWorkshop.updateMaps(project, null, file => plans[file] || null, null, ['Hut.json']);
        assert.equal(changed, 1);
        const after = JSON.parse(fs.readFileSync(path.join(project, 'data', 'Map001.json'), 'utf8'));
        assert.deepEqual(after.rrStructures2D.map(row => row.file), ['Barn.json'], 'its row is dropped');
        assert.deepEqual(after.rrImageLayers.map(layer => layer.name), ['own', 'structures/Hut-a-below'], 'its picture goes; the map\'s own and the barn\'s stay');
        assert.deepEqual(after.rrImageLayers.map(layer => layer.structure2d || 0), [0, 2]);
        assert.deepEqual(after.rrPassage, { '6,6': 2 });
        // Without a deletion a missing plan only stops drawing: the row stays (the plan may come back).
        const kept = { width: 10, height: 10, rrStructures2D: [{ id: 1, file: 'Hut.json', at: [1, 1] }] };
        S2D.apply(kept, () => null);
        assert.equal(kept.rrStructures2D.length, 1);
        assert.equal(S2D.forget(kept, ['Hut.json']), 1);
        assert.equal('rrStructures2D' in kept, false);
    } finally { fs.rmSync(project, { recursive: true, force: true }); }
    const db = read('editor/src/DatabaseManager.js');
    assert.match(db, /gone\.push\(file\);/);
    assert.match(db, /if \(written2D\.length \|\| gone\.length\) this\.follow2DStructures\(projectPath, written2D, directory, trim, gone\);/);
    assert.match(db, /Structure2DWorkshop\.updateMaps\(projectPath, null, Structure2DWorkshop\.planOfFrom\(this\), tilemap, gone\);/);
});

//-----------------------------------------------------------------------------
// Dead code

test('the code nothing called is gone', () => {
    const mapEditor = read('editor/src/MapEditor.js');
    for (const name of ['beginElevationState', 'commitElevationState', 'activeElevationState', 'notifyElevationChanged', 'recalcCount', 'updateCount']) {
        assert.equal(mapEditor.includes(name), false, `MapEditor.js: ${name}`);
    }
    assert.equal(/kind === 'elevation'|kind: 'elevation'/.test(mapEditor), false, 'no height steps in the tile history');
    assert.equal(typeof MapEditor.prototype.mapElevation, 'undefined');
    assert.equal(/tilesetId: map\.tilesetId, flips/.test(mapEditor), false, 'a copied area carries no tileset number');
    assert.equal(/'Height'/.test(read('editor/src/main.js').split('registerMapHistory() {')[1].split('\n    }\n')[0]), false, 'no "Height" step label');
    assert.equal(/static readSharedFile\(/.test(read('editor/src/ReactorClipboard.js')), false);
    const props = read('editor/src/ModelPropsManager.js');
    assert.equal(/libraryModels|this\.recent\b/.test(props), false);
    void SC;
});
