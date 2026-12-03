/**
 * The 2D map editor's smaller tools: random mode, copy, cut and paste of a picked area (Ctrl+C, X, V),
 * Go to Tile, the grid's major lines and the undo history's length. Run from the shipped source.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
require(path.join(editorRoot, 'src', 'utils', 'TileTransforms.js'));
const MapEditor = require(path.join(editorRoot, 'src', 'MapEditor.js'));
const shortcuts = require(path.join(editorRoot, 'src', 'utils', 'MapShortcuts.js'));
const read = file => fs.readFileSync(path.join(editorRoot, file), 'utf8');
const key = (k, extra = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...extra });

function makeMap(width, height) {
    return { id: 1, width, height, data: new Array(width * height * 6).fill(0), tilesetId: 3 };
}
function makeEditor(map, picks = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]) {
    const updates = [];
    const tilemap = { container: null, currentMap: map, updateTiles: list => updates.push(...list), requestRender() {} };
    const palette = { currentLayer: 'B', selectedTiles: picks.map(p => ({ ...p, layer: 'B' })) };
    const editor = new MapEditor(tilemap, palette);
    editor.isWallAutotile = () => false;
    return { editor, updates, palette };
}

test('D toggles random mode; Ctrl+G asks for a tile', () => {
    assert.deepEqual(shortcuts.resolve(key('d')), { type: 'toggle', action: 'random-mode' });
    assert.equal(shortcuts.resolve(key('d', { repeat: true })), null);
    assert.equal(shortcuts.resolve(key('d', { ctrlKey: true })), null, 'Ctrl+D stays the copy-and-paste of built pieces');
    assert.deepEqual(shortcuts.resolve(key('g', { ctrlKey: true })), { type: 'goto' });
    assert.deepEqual(shortcuts.resolve(key('G', { metaKey: true })), { type: 'goto' }, 'Caps Lock');
    assert.equal(shortcuts.resolve(key('g', { ctrlKey: true, repeat: true })), null, 'a held key asks once');
    assert.equal(shortcuts.resolve(key('g')), null);
    assert.equal(shortcuts.withKey('Random Mode', 'random-mode'), 'Random Mode (D)');
    const ui = read('src/UIManager.js');
    assert.match(ui, /case 'goto':\s*\n\s*reactor\?\.goToTile\?\.\(\);/);
    assert.match(ui, /action\.type !== 'zoom' && action\.type !== 'goto'/, 'Ctrl+G works from anywhere, as zoom does');
    assert.match(ui, /case 'random-mode': \{[\s\S]{0,200}mapEditor\.setRandomMode\(!mapEditor\.randomMode\)/);
});

test('random mode draws one of the pick for each cell, the same for the preview and the stroke', () => {
    const { editor, palette } = makeEditor(makeMap(8, 8));
    const picks = palette.selectedTiles;
    assert.equal(editor.paintsAtRandom(picks), false, 'off until turned on');
    editor.setRandomMode(true);
    assert.equal(editor.paintsAtRandom(picks), true);
    assert.equal(editor.paintsAtRandom([picks[0]]), false, 'one tile picked is just that tile');

    const draw = () => { const out = []; for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) out.push(editor.randomTileAt(picks, x, y).x); return out; };
    const first = draw();
    assert.deepEqual(draw(), first, 'a cell draws the same until the stroke ends');
    const counts = [0, 0, 0];
    for (const x of first) counts[x]++;
    assert.ok(counts.every(n => n > 80), `every picked tile turns up, roughly evenly: ${counts}`);

    // The stroke ends: the next one draws again.
    const map = editor.tilemapManager.currentMap;
    editor.beginEditState();
    map.data[0] = 5;
    editor.commitEditState();
    assert.notDeepEqual(draw(), first);

    // Shapes take the draw instead of the pick's pattern; off, the pattern is back.
    const pattern = editor.brushPattern(picks);
    assert.ok(picks.includes(editor.patternTileAt(picks, pattern, 0, 0, 3, 4)));
    assert.equal(editor.patternTileAt(picks, pattern, 1, 0, 3, 4), editor.randomTileAt(picks, 3, 4));
    editor.setRandomMode(false);
    assert.equal(editor.patternTileAt(picks, pattern, 1, 0, 3, 4), picks[1]);
});

test('random mode reaches every tool: pencil, preview, rectangle, circle and fill', () => {
    const source = read('src/MapEditor.js');
    assert.equal((source.match(/this\.patternTileAt\(selectedTiles, pattern, patternX, patternY, x, y\)/g) || []).length, 4,
        'the rectangle, the circle and both of their previews');
    assert.equal((source.match(/selectedTiles\.find\(t =>\s*\n\s*\(t\.x - patternMinX\)/g) || []).length, 0, 'no shape looks the pattern up by itself');
    assert.match(source, /const pick = !this\.eraserMode && this\.paintsAtRandom\(selectedTiles\) \? this\.randomTileAt\(selectedTiles, x, y\) : null;/, 'fill draws per cell');
    // The pencil and its preview paint the one drawn tile, and the pick is given back after.
    const randomWrap = source.indexOf("for (const name of ['paintTile', 'updateTilePreview'])");
    const flipWrap = source.indexOf('Every paint step ends by settling the orientation table');
    assert.ok(randomWrap > 0 && randomWrap < flipWrap, 'the pencil and its preview are wrapped, inside the orientation wrapper (which then sees one cell)');
    assert.ok(source.includes('if (editor.paintsAtRandom(tiles) && !editor.mapStamp) return [`${x},${y}`];'));
    const { editor, palette } = makeEditor(makeMap(4, 4));
    const picks = palette.selectedTiles;
    let seen = null;
    const wrapped = MapEditor.prototype.updateTilePreview;
    // The wrapper's inner call: what the step sees of the pick.
    editor.tilemapManager.currentMap = null;
    const probe = Object.create(editor);
    probe.tilesetPaletteViewer = palette;
    probe.randomMode = true;
    probe.lastPreviewTile = { x: -1, y: -1 };
    probe.tilePreviewContainer = { removeChildren() {}, visible: false, addChild() {} };
    // updateTilePreview reads the pick; record it by watching the palette's array through a getter.
    let reads = [];
    const real = palette.selectedTiles;
    Object.defineProperty(palette, 'selectedTiles', { configurable: true, get() { reads.push(this._v); return this._v; }, set(v) { this._v = v; } });
    palette.selectedTiles = real;
    try { wrapped.call(probe, 2, 3); } catch (error) { /* the preview has no canvas here; only the pick it saw matters */ }
    seen = reads.find(v => Array.isArray(v) && v.length === 1);
    assert.ok(seen && picks.includes(seen[0]), 'the step saw one tile of the pick');
    assert.equal(palette.selectedTiles, real, 'and the pick is whole again after it');
    assert.equal(probe._realSelection, null);
});

test('a right-drag pick, then Ctrl+X: the area is copied and lifted out, as one edit Undo puts back', () => {
    const map = makeMap(6, 5);
    const plane = 30;
    const at = (z, x, y) => z * plane + y * 6 + x;
    for (let y = 1; y <= 2; y++) for (let x = 1; x <= 3; x++) { map.data[at(0, x, y)] = 1536; map.data[at(3, x, y)] = 9; map.data[at(5, x, y)] = 7; }
    map.data[at(4, 2, 1)] = 5;
    map.data[at(3, 5, 4)] = 9;                                  // outside the area
    map.rrTileFlips = { '2,2,3': 1, '5,4,3': 2 };
    const before = map.data.slice();
    const { editor, updates } = makeEditor(map);
    editor.activateMapStamp = stamp => { editor.mapStamp = stamp; };
    editor.mapSampleDrag = { start: { x: 3, y: 2 }, current: { x: 1, y: 1 } };
    editor.finishMapSampling();
    assert.deepEqual(map.data, before, 'the pick alone takes nothing away');
    assert.equal(editor.undoStack.length, 0);

    assert.equal(editor.copyPickedArea(true), true);
    const clip = editor.constructor.tileClipboard;
    assert.equal(clip.width, 3);
    assert.equal(clip.height, 2);
    assert.equal(clip.data[3 * 6 + 0], 9, 'the clipboard holds what was there');
    assert.deepEqual(clip.flips, { '1,1,3': 1 }, 'turned tiles too');
    assert.equal(editor.mapStamp.width, 3, 'and the area stays in hand to be laid');
    for (let y = 1; y <= 2; y++) for (let x = 1; x <= 3; x++) for (let z = 0; z < 6; z++) assert.equal(map.data[at(z, x, y)], 0, `(${x},${y}) plane ${z} is empty`);
    assert.equal(map.data[at(3, 5, 4)], 9, 'outside the area nothing moves');
    assert.deepEqual(map.rrTileFlips, { '5,4,3': 2 }, 'the cut cells lose their orientations');
    assert.ok(updates.some(u => u.x === 2 && u.y === 1 && u.layer === 4), 'shadows are redrawn');
    assert.equal(editor.undoStack.length, 1, 'one edit');
    editor.copyPickedArea(true);
    assert.equal(editor.undoStack.length, 1, 'a second Ctrl+X lifts nothing more');
    editor.undo();
    assert.deepEqual(map.data, before);
    assert.deepEqual(map.rrTileFlips, { '2,2,3': 1, '5,4,3': 2 });
});

test('Ctrl+C keeps a picked area on the clipboard, and Ctrl+V puts it in hand again, on any map', () => {
    const plain = makeMap(4, 4);
    plain.data[0] = 9;
    const first = makeEditor(plain).editor;
    first.activateMapStamp = stamp => { first.mapStamp = stamp; };
    assert.equal(first.copyPickedArea(false), false, 'nothing in hand, nothing copied');
    first.mapSampleDrag = { start: { x: 0, y: 0 }, current: { x: 1, y: 1 } };
    first.finishMapSampling();
    assert.equal(first.copyPickedArea(false), true);
    assert.equal(plain.data[0], 9, 'a copy takes nothing away');
    assert.equal(first.undoStack.length, 0);

    const other = makeEditor(makeMap(5, 5)).editor;
    let laid = null;
    other.activateMapStamp = stamp => { laid = stamp; };
    assert.equal(other.pasteTileClipboard(), true);
    assert.equal(laid.width, 2);
    assert.equal(laid.data[0], 9);
    assert.notEqual(laid, other.constructor.tileClipboard, 'a copy of it: turning what is in hand leaves the clipboard as it was');
});

test('Shift + right-drag pans again, and the keys reach the tiles only on the flat map outside Event mode', () => {
    const tilemap = read('src/TilemapManager.js'), editor = read('src/MapEditor.js'), ui = read('src/UIManager.js');
    assert.doesNotMatch(tilemap + editor, /claimsShiftRightDrag/);
    assert.match(ui, /tiles\.copyPickedArea\(false\)/);
    assert.match(ui, /tiles\.copyPickedArea\(true\)/);
    assert.match(ui, /this\._clipboardKind === 'tiles' \? this\.tileClipboardEditor\(e\)/);
});

/** A TilemapManager with a map, a panel, and whatever options and system the test gives it. */
function tilemap({ width = 40, height = 30, majorGrid, system } = {}) {
    const window = { devicePixelRatio: 1, addEventListener() {}, reactor: majorGrid === undefined ? null : { optionsManager: { getMajorGrid: () => majorGrid } } };
    const host = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
    const PIXI = { Graphics: function() { this.rect = () => this; this.stroke = () => this; this.destroy = () => {}; } };
    const Manager = vm.runInNewContext(read('src/TilemapManager.js') + '\nTilemapManager', { console, window, PIXI, setTimeout, clearTimeout, document: { getElementById: () => host } });
    const manager = Object.create(Manager.prototype);
    manager.currentMap = { width, height };
    manager.TILE_SIZE = manager.TILE_WIDTH = manager.TILE_HEIGHT = 48;
    manager.databaseManager = { getSystem: () => system || null };
    manager.container = { x: 0, y: 0, scale: { x: 1, y: 1, set(x, y) { this.x = x; this.y = y; } }, addChild() {} };
    manager.app = { screen: { width: 800, height: 600 }, renderer: { resize(w, h) { manager.app.screen = { width: w, height: h }; } } };
    manager.usesVirtualViewport = () => false;
    manager.updateScrollbars = manager.scheduleVirtualViewportRefresh = manager.requestRender = () => {};
    return manager;
}

test('the grid\'s major lines: one game screen apart unless chosen otherwise', () => {
    // (Spread: the object comes from the sandbox, whose Object is not this one.)
    assert.deepEqual({ ...tilemap({ system: { advanced: { screenWidth: 1280, screenHeight: 800 } } }).majorGridSteps() }, { x: 26, y: 16 },
        'no options: a screen, in whole tiles');
    assert.deepEqual({ ...tilemap({ majorGrid: 'screen' }).majorGridSteps() }, { x: 17, y: 13 }, 'RPG Maker\'s 816 x 624 when the system says nothing');
    assert.deepEqual({ ...tilemap({ majorGrid: '10' }).majorGridSteps() }, { x: 10, y: 10 });
    assert.equal(tilemap({ majorGrid: 'off' }).majorGridSteps(), null);
    assert.match(read('src/TilemapManager.js'), /const major = this\.majorGridSteps\(\);\s*\n\s*if \(major\) \{/, 'drawn with the grid');
    assert.match(read('src/main.js'), /rr-major-grid-changed', \(\) => this\.projectController\?\.tilemapManager\?\.drawGrid\?\.\(\)\)/, 'and redrawn when the choice changes');
});

test('Go to Tile centres the flat map on the tile', () => {
    const manager = tilemap();
    assert.equal(manager.centerOnTile(20, 15), true);
    assert.equal(manager.container.x, 400 - 20.5 * 48);
    assert.equal(manager.container.y, 300 - 15.5 * 48);
    assert.ok(manager._gotoMarker, 'and outlines it for a moment');
    clearTimeout(manager._gotoMarker.timer);
    manager.centerOnTile(0, 0);
    assert.equal(manager.container.x, 0, 'a corner tile stops at the map edge');
    clearTimeout(manager._gotoMarker.timer);
    manager.currentMap = null;
    assert.equal(manager.centerOnTile(1, 1), false);

    const main = read('src/main.js');
    assert.match(main, /async goToTile\(\) \{[\s\S]{0,400}this\.mapEditor3D\?\.isEnabled\?\.\(\)/, 'not in the 3D view');
    assert.match(main, /getElementById\('map-goto'\)\?\.addEventListener\('click', \(\) => this\.goToTile\(\)\)/, 'the cursor readout opens it');
    const html = read('index.html');
    assert.match(html, /<button type="button" id="map-goto" class="map-info-item map-goto" title="Go to Tile \(Ctrl\+G\)"[^>]*>\(<span class="map-info-value" id="map-coordinates">--,--<\/span>\)<\/button>/);
});

test('the undo history is as long as Options says, 50 by default', () => {
    assert.equal(MapEditor.configuredUndoSteps(), 50, 'no options here');
    const { editor } = makeEditor(makeMap(4, 4));
    assert.equal(editor.maxUndoSteps, 50);
    editor.maxUndoSteps = 12;
    const map = editor.tilemapManager.currentMap;
    for (let i = 0; i < 30; i++) { editor.beginEditState(); map.data[0] = i + 1; editor.commitEditState(); }
    assert.equal(editor.undoStack.length, 12);
    const options = read('src/OptionsManager.js');
    assert.match(options, /Math\.min\(500, Math\.max\(10, value\)\)/, 'kept between 10 and 500');
    assert.ok(options.includes('return Number.isFinite(value) ? Math.min(500, Math.max(10, value)) : 50;'), '50 when nothing is stored');
    assert.doesNotMatch(options, /undoSteps: 50|majorGrid: 'screen'/, 'neither is written into the stored preferences until it is changed');
    assert.match(read('src/MapEditor.js'), /'rr-undo-steps-changed', event => \{\s*\n\s*this\.maxUndoSteps = /, 'a change applies at once');
});
