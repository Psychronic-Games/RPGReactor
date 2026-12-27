/**
 * Sub-Grid / Pixel-Snapped Fine Placement of Tiles:
 * - RRSubgridTiles snap math, decal normalization, stamp placement, hit testing, and removal
 * - The real MapEditor and TilemapManager: placement, preview, erasure, undo/redo, map resize, map picture, ReactorFeatures gating
 * - The runtime Tilemap: the full paint and the overlay over painted chunks, looping maps, neighboring maps, feature-off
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

    // Tiles that cannot stand off the grid are left out: empty, the unallocated band, past A5, autotiles.
    for (const [tileId, ok] of [[0, false], [1, true], [1023, true], [1024, false], [1535, false], [1536, true], [1663, true], [1664, false], [2048, false]]) {
        assert.equal(SubgridTiles.isPlaceable(tileId), ok, String(tileId));
        assert.equal(SubgridTiles.normalizeDecal({ tileId, x: 0, y: 0 }) !== null, ok, String(tileId));
    }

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

const TileTransforms = require('../src/utils/TileTransforms.js');
const TilesetSheets = require('../src/utils/TilesetSheets.js');
const { loadRuntimeTilemap, makeTilemap, PIXI } = require('./helpers/runtime-tilemap.cjs');
const plain = value => JSON.parse(JSON.stringify(value));

function loadClass(file, name, extra = {}) {
    const context = vm.createContext(Object.assign({ console, PIXI, RRSubgridTiles: SubgridTiles, RRTileTransforms: TileTransforms,
        RRTilesetSheets: TilesetSheets, ReactorFeatures, document: { getElementById: () => null, querySelector: () => null } }, extra));
    context.globalThis = context;
    return vm.runInContext(`${fs.readFileSync(path.join(editorRoot, 'src', file), 'utf8')}\n${name};`, context);
}

/** The real map editor on the real tilemap manager's drawing, with the palette's own kind of entries ({ x, y, layer }). */
function makeEditor(picked, { currentLayer = 'B', size = 48, system = {} } = {}) {
    const select = { value: 'grid', disabled: false };
    const document = { getElementById: id => (id === 'map-snap-mode' ? select : null), querySelector: () => null };
    const MapEditor = loadClass('MapEditor.js', 'MapEditor', { document });
    const Manager = loadClass('TilemapManager.js', 'TilemapManager');
    const map = { id: 1, width: 10, height: 10, data: new Array(600).fill(0) };
    const manager = Object.create(Manager.prototype);
    const sheet = { source: new PIXI.TextureSource({ width: 768, height: 768 }) };
    Object.assign(manager, {
        TILE_SIZE: size, TILE_WIDTH: size, TILE_HEIGHT: size, TILE_ID_A5: 1536, TILE_ID_A1: 2048, currentMap: map,
        currentTileset: { flags: [] }, databaseManager: { getSystem: () => system }, textureCache: {},
        tilesetTextures: new Array(9).fill(sheet), layers: { decalsLower: new PIXI.Container(), decalsUpper: new PIXI.Container() },
        pauseLazyLoading() {}, resumeLazyLoading() {}, requestRender() {}
    });
    const handlers = {};
    const container = { on: (name, fn) => { handlers[name] = fn; }, off() {}, addChild() {}, removeChild() {} };
    const editor = new MapEditor(manager, { currentLayer, selectedTiles: picked, tilesetTextures: {} });
    manager.container = container;
    editor.setupMapInteraction();
    editor.currentTool = 'pencil';
    editor.painted = [];
    editor.paintTile = (x, y) => editor.painted.push([x, y]);
    const event = (x, y) => ({ data: { button: 0, originalEvent: {}, getLocalPosition: () => ({ x, y }) }, stopPropagation() {} });
    return { editor, manager, map, select, system,
        press: (x, y) => { handlers.pointerdown(event(x, y)); handlers.pointerup(event(x, y)); },
        hover: (x, y) => handlers.pointermove(event(x, y)) };
}

test('a press lays the palette pick at the snapped pixel; undo, redo and the eraser follow', () => {
    // Palette column 9, row 1 of B is on the sheet's right half: tile 137. Its star flag puts it over the characters.
    const { editor, manager, map, press } = makeEditor([{ x: 9, y: 1, layer: 'B' }]);
    manager.currentTileset.flags[137] = 0x10;
    editor.setSnapMode('quarter');
    press(65, 40);
    assert.deepEqual(plain(map.rrTileDecals), [{ id: 1, tileId: 137, x: 60, y: 36, layer: 1 }]);
    assert.equal(manager.layers.decalsUpper.children.length, 1);
    const [sprite] = manager.layers.decalsUpper.children;
    assert.deepEqual([sprite.x, sprite.y, sprite.texture.frame.x, sprite.texture.frame.y], [84, 60, 9 * 48, 48]);

    editor.undo();
    assert.equal('rrTileDecals' in map, false);
    assert.equal(sprite.destroyed, true, 'a sprite taken off the map is let go');
    editor.redo();
    assert.equal(map.rrTileDecals.length, 1);

    editor.eraserMode = true;
    press(70, 45);
    assert.equal('rrTileDecals' in map, false);
    editor.undo();
    assert.equal(map.rrTileDecals.length, 1);
    assert.deepEqual(editor.painted, [], 'the grid was never touched');
});

test('every normal sheet and A5 resolve to their tile; the merged A tab uses each tile\'s own sheet', () => {
    for (const [layer, currentLayer, x, y, tileId] of [['B', 'B', 1, 0, 1], ['C', 'C', 0, 0, 256], ['E', 'E', 15, 15, 1023], ['A5', 'A', 7, 15, 1663]]) {
        const { editor, map, press } = makeEditor([{ x, y, layer }], { currentLayer });
        editor.setSnapMode('half');
        press(30, 30);
        assert.equal(map.rrTileDecals?.[0].tileId, tileId, layer);
    }
});

test('autotiles, copied areas, regions, 3D objects, the shadow pen and the shape tools stay on the grid', () => {
    const grid = (setUp, picked = [{ x: 1, y: 0, layer: 'B' }], options) => {
        const made = makeEditor(picked, options);
        made.editor.setSnapMode('half');
        assert.equal(made.editor.isSubgridActive(), true);
        setUp?.(made.editor);
        made.press(30, 30);
        assert.equal('rrTileDecals' in made.map, false);
        return made.editor;
    };
    assert.deepEqual(grid(null, [{ x: 0, y: 0, layer: 'A2' }], { currentLayer: 'A' }).painted, [[0, 0]], 'autotile');
    assert.deepEqual(grid(null, [{ x: 0, y: 0, layer: 'A4' }, { x: 0, y: 1, layer: 'A5' }], { currentLayer: 'A' }).painted, [[0, 0]], 'a pick holding one');
    assert.deepEqual(grid(e => { e.mapStamp = { width: 1, height: 1, data: [0, 0, 0, 0, 0, 0] }; }).painted, [[0, 0]], 'copied area');
    assert.deepEqual(grid(null, undefined, { currentLayer: 'R' }).painted, [[0, 0]], 'region');
    assert.deepEqual(grid(e => { e.eraserMode = true; }, undefined, { currentLayer: 'R' }).painted, [[0, 0]], 'region eraser');
    assert.deepEqual(grid(e => { e.beginEditState = () => {}; }, undefined, { currentLayer: 'O' }).painted, [[0, 0]], '3D object');
    assert.deepEqual(grid(e => { e.shadowPenMode = true; }).painted, [[0, 0]], 'shadow pen');
    let filled = 0;
    grid(e => { e.currentTool = 'fill'; e.fillArea = () => { filled++; }; });
    assert.equal(filled, 1);
});

test('a turned block is laid out turned, as the grid\'s pencil lays it, and keeps its place around an empty tile', () => {
    // Two across, one down: 1 2 / 9 10.
    const picked = [[1, 0], [2, 0], [1, 1], [2, 1]].map(([x, y]) => ({ x, y, layer: 'B' }));
    const { editor, map, press } = makeEditor(picked);
    editor.setSnapMode('half');
    const layout = () => Object.fromEntries(map.rrTileDecals.map(d => [d.tileId, [d.x, d.y, d.flip || 0]]));
    press(30, 30);
    assert.deepEqual(layout(), { 1: [24, 24, 0], 2: [72, 24, 0], 9: [24, 72, 0], 10: [72, 72, 0] });
    editor.undo();
    editor.transformBrush('flipH');
    press(30, 30);
    assert.deepEqual(layout(), { 1: [72, 24, 1], 2: [24, 24, 1], 9: [72, 72, 1], 10: [24, 72, 1] });
    editor.undo();
    editor.transformBrush('flipH');
    editor.transformBrush('rotateCW');
    press(30, 30);
    const turned = TileTransforms.rotateCW(0);
    assert.deepEqual(layout(), { 1: [72, 24, turned], 2: [72, 72, turned], 9: [24, 24, turned], 10: [24, 72, turned] });

    const corner = makeEditor([{ x: 0, y: 0, layer: 'B' }, { x: 1, y: 0, layer: 'B' }]);
    corner.editor.setSnapMode('half');
    corner.press(30, 30);
    assert.deepEqual(plain(corner.map.rrTileDecals), [{ id: 1, tileId: 1, x: 72, y: 24, layer: 0 }], 'B\'s first tile is empty');
});

test('the hover preview stands where the press lays the tile, and shows what the eraser takes', () => {
    const { editor, map, press, hover } = makeEditor([{ x: 1, y: 0, layer: 'B' }, { x: 2, y: 0, layer: 'B' }]);
    const preview = () => editor.tilePreviewContainer.children.filter(c => c instanceof PIXI.Sprite).map(c => [c.x - 24, c.y - 24]);
    editor.setSnapMode('quarter');
    hover(65, 40);
    assert.equal(editor.tilePreviewContainer.visible, true);
    assert.deepEqual(preview(), [[60, 36], [108, 36]]);
    hover(75, 40);
    assert.deepEqual(preview(), [[72, 36], [120, 36]], 'it moves inside one cell');
    editor.transformBrush('flipH');
    const shown = editor.tilePreviewContainer.children.filter(c => c instanceof PIXI.Sprite);
    assert.deepEqual(shown.map(c => [c.x - 24, c.scale.x]), [[120, -1], [72, -1]], 'turned with the brush');
    press(75, 40);
    assert.deepEqual(plain(map.rrTileDecals.map(d => [d.x, d.y])), [[120, 36], [72, 36]]);

    // Random mode lays one tile of the pick, the one the preview shows.
    editor.randomMode = true;
    hover(200, 200);
    assert.equal(preview().length, 1);
    const [ghost] = editor.tilePreviewContainer.children;
    press(200, 200);
    const laid = map.rrTileDecals.at(-1);
    assert.equal(map.rrTileDecals.length, 3);
    assert.equal(ghost.destroyed || ghost.texture.frame.x === laid.tileId * 48, true);

    editor.eraserMode = true;
    hover(130, 50);
    assert.deepEqual([editor.tilePreviewContainer.visible, editor.tilePreviewContainer.children.length], [true, 1], 'an outline of the tile under the pointer');
    hover(400, 400);
    assert.equal(editor.tilePreviewContainer.visible, false);
});

test('switching the feature off puts the snap choice on Grid and takes the tiles off the view, and on brings them back', () => {
    const { editor, manager, map, select, system, press } = makeEditor([{ x: 1, y: 0, layer: 'B' }]);
    editor.setSnapMode('pixel');
    press(65, 41);
    assert.deepEqual([map.rrTileDecals[0].x, map.rrTileDecals[0].y], [65, 41]);
    system.rrFeatures = { subgridTiles: false };
    editor.syncSubgridFeature();
    assert.deepEqual([select.value, select.disabled, editor.isSubgridActive()], ['grid', true, false]);
    assert.equal(manager.layers.decalsLower.children.length, 0);
    assert.equal(map.rrTileDecals.length, 1, 'the map keeps them');
    system.rrFeatures = {};
    editor.syncSubgridFeature();
    assert.deepEqual([select.disabled, manager.layers.decalsLower.children.length], [false, 1]);

    const read = file => fs.readFileSync(path.join(editorRoot, 'src', file), 'utf8');
    for (const file of ['main.js', 'DatabaseEditorUI.js', 'database/DatabaseFeaturesEditor.js']) assert.match(read(file), /syncSubgridFeature/, file);
});

test('selecting a layer dims the sub-grid tiles that belong to the others', () => {
    const { manager } = makeEditor([]);
    const alphas = mode => { manager.setLayerDimming(mode); return [manager.layers.decalsLower.alpha, manager.layers.decalsUpper.alpha].map(a => a === 1); };
    assert.deepEqual(['auto', 0, 1, 2, 3].map(alphas), [[true, true], [true, false], [true, false], [false, true], [false, true]]);
});

test('the map picture holds the sub-grid tiles, each over the tiles of its own layer', async () => {
    const { manager, map, system } = makeEditor([]);
    map.data[0] = 5;                       // a lower tile
    map.data[1] = 6;                       // a star tile
    map.rrTileDecals = [{ id: 1, tileId: 20, x: 12, y: 36, layer: 1, flip: 1 }, { id: 2, tileId: 30, x: 7, y: 0, layer: 0 }];
    const drawn = [];
    Object.assign(manager, {
        projectPath: '/p', path: path.posix, fs: { existsSync: () => true, readFileSync: () => '' },
        loadTilesetImagesForPreview: async () => [], drawTileToCanvas: (ctx, id, x, y, images, size, flip) => drawn.push([id, x * size, y * size, flip || 0])
    });
    manager.databaseManager.getTileset = () => ({ flags: [0, 0, 0, 0, 0, 0, 0x10] });
    const Manager = loadClass('TilemapManager.js', 'TilemapManager', { RRJson: { parse: () => map } });
    const canvas = { getContext: () => ({ fillRect() {} }) };
    const draw = () => Manager.prototype.renderMapToCanvas.call(manager, 1, canvas, { includeEvents: false });
    assert.equal(await draw(), true);
    assert.deepEqual(drawn, [[5, 0, 0, 0], [30, 7, 0, 0], [6, 48, 0, 0], [20, 12, 36, 1]]);
    drawn.length = 0;
    system.rrFeatures = { subgridTiles: false };
    await draw();
    assert.deepEqual(drawn.map(d => d[0]), [5, 6]);
});

test('resizing a map moves its sub-grid tiles, drops and counts the ones left outside, and undo puts them back', () => {
    const list = [{ id: 1, tileId: 5, x: 12, y: 36, layer: 0 }, { id: 2, tileId: 6, x: 400, y: 36, layer: 1, flip: 3 }];
    assert.deepEqual(SubgridTiles.resize(list, 12, 12, 2, 1, 48).map(d => [d.id, d.x, d.y]), [[1, 108, 84], [2, 496, 84]]);
    assert.deepEqual(SubgridTiles.resize(list, 4, 4, 0, 0, 48).map(d => d.id), [1]);
    assert.deepEqual(SubgridTiles.resize(list, 10, 10, -1, 0, 48).map(d => [d.id, d.x]), [[1, -36], [2, 352]], 'one half over the edge stays');
    assert.deepEqual(SubgridTiles.resize(list, 10, 10, 1, 0, 32).map(d => d.x), [44], 'by the project\'s own tile size');

    const ProjectController = loadClass('ProjectController.js', 'ProjectController', { window: {} });
    const controller = Object.create(ProjectController.prototype);
    controller.tilemapManager = { TILE_SIZE: 48 };
    const map = { id: 1, width: 10, height: 10, data: new Array(600).fill(0), events: [null], rrTileDecals: list };
    assert.equal(controller.analyzeMapResize(map, 4, 4).tilesLost, 1, 'the warning counts it');
    assert.equal(controller.analyzeMapResize(map, 12, 12).tilesLost, 0);
    const before = controller.resizeStepMap(JSON.stringify(map), { id: 1, width: 4, height: 4, rrTileDecals: [list[0]], note: 'kept' });
    assert.deepEqual([before.rrTileDecals.length, before.note], [2, 'kept']);
    const bare = controller.resizeStepMap(JSON.stringify({ ...map, rrTileDecals: undefined }), { id: 1, width: 4, height: 4, rrTileDecals: list });
    assert.equal('rrTileDecals' in bare, false);
});

// ------------------------------------------------------------------------------------------------- the game

const DECALS = [
    { id: 1, tileId: 10, x: 100, y: 50, layer: 0, flip: 3 },
    { id: 2, tileId: 1600, x: 203, y: 121, layer: 1 },
    { id: 3, tileId: 30, x: 5000, y: 5000, layer: 0 }
];

/** The decals a frame shows, from the full paint or from the overlay's meshes: where each is drawn in the view. */
function shownDecals(tilemap) {
    const out = { lower: [], upper: [] };
    for (const side of ['lower', 'upper']) {
        const combined = tilemap[`_${side}Layer`], decals = tilemap._rrChunks && tilemap._rrChunks.decals;
        let positions, count, x = combined.x, y = combined.y;
        if (tilemap._rrChunks) {
            const part = decals && decals[side];
            if (!part || !part.mesh.visible) continue;
            ({ positions } = part.quads); ({ count } = part);
            x += decals[`${side}Root`].x; y += decals[`${side}Root`].y;
        } else {
            const { _v8Quads: quads, _v8Mesh: mesh } = combined.children[0];
            if (!quads || !mesh.visible) continue;
            ({ positions } = quads); count = quads.used;
        }
        for (let n = 0; n < count; n++) {
            const at = [positions[n * 8] + x, positions[n * 8 + 1] + y];
            if (at[0] > -48 && at[1] > -48 && at[0] < tilemap.width && at[1] < tilemap.height) out[side].push(at);
        }
        out[side].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    }
    return out;
}

function gameMap({ width = 20, height = 15, loop = false, chunks = true, decals = DECALS } = {}) {
    const context = loadRuntimeTilemap();
    context.Tilemap.ChunkPaint.enabled = chunks;
    const tilemap = makeTilemap(context, { width, height, data: new Array(width * height * 6).fill(0) });
    tilemap.width = 816;
    tilemap.height = 624;
    tilemap.horizontalWrap = tilemap.verticalWrap = loop;
    tilemap.setTileDecals(decals);
    const step = (x, y) => { tilemap.origin.x = x; tilemap.origin.y = y; context.Graphics.frameCount++; tilemap.update(); return shownDecals(tilemap); };
    return { context, tilemap, step };
}

test('in the game a map with sub-grid tiles still paints in chunks, and shows them where the full paint does', () => {
    const chunked = gameMap(), full = gameMap({ chunks: false });
    for (const [x, y] of [[0, 0], [30, 10], [61, 47], [144, 96], [0, 0]]) {
        const got = chunked.step(x, y);
        assert.deepEqual(got, full.step(x, y), `${x},${y}`);
        assert.deepEqual(got, { lower: 100 - x > -48 && 50 - y > -48 ? [[100 - x, 50 - y]] : [], upper: [[203 - x, 121 - y]] });
        assert.equal(chunked.context.$reactorTilemapStats.chunked, true);
    }
    // They stand over every block of their layer, whichever was made last, and are not made again to scroll.
    const { lowerRoot, decals } = chunked.tilemap._rrChunks, order = lowerRoot.parent.children;
    assert.ok(order.indexOf(decals.lowerRoot) > order.indexOf(lowerRoot));
    const paint = chunked.tilemap._rrPaintDecals;
    let paints = 0;
    chunked.tilemap._rrPaintDecals = function() { paints++; return paint.apply(this, arguments); };
    for (let x = 0; x < 200; x += 5) chunked.step(x, 0);
    assert.equal(paints, 0);
    chunked.tilemap.setTileDecals([DECALS[0]]);
    assert.deepEqual(chunked.step(0, 0), { lower: [[100, 50]], upper: [] }, 'given another list, it shows that');
    chunked.tilemap.setTileDecals(null);
    assert.deepEqual(chunked.step(0, 0), { lower: [], upper: [] });
    chunked.context.Tilemap.ChunkPaint.enabled = false;
    chunked.step(0, 0);
    assert.equal(decals.lowerRoot.destroyed, true, 'leaving the chunks takes the overlay with them');
});

test('a map without sub-grid tiles gets no overlay', () => {
    const { tilemap, step } = gameMap({ decals: null });
    step(0, 0);
    assert.ok(tilemap._rrChunks);
    assert.ok(tilemap._rrChunks.decals === null);
});

test('a looping map smaller than the screen repeats them in every copy of itself it shows', () => {
    const options = { width: 5, height: 4, loop: true, decals: [{ tileId: 10, x: 230, y: 20, layer: 0 }] };
    const chunked = gameMap(options), full = gameMap({ ...options, chunks: false });
    for (const [x, y] of [[0, 0], [100, 50], [239, 191]]) {
        const want = [];
        for (let cy = -2; cy < 8; cy++) for (let cx = -2; cx < 8; cx++) {
            const at = [230 + cx * 240 - x, 20 + cy * 192 - y];
            if (at[0] > -48 && at[1] > -48 && at[0] < 816 && at[1] < 624) want.push(at);
        }
        assert.ok(want.length >= 12);
        assert.deepEqual(full.step(x, y).lower, want, `full ${x},${y}`);
        assert.deepEqual(chunked.step(x, y).lower, want, `chunks ${x},${y}`);
    }
    // A big one shows both sides of its seam.
    const big = gameMap({ width: 30, height: 30, loop: true, decals: [{ tileId: 10, x: 10, y: 10, layer: 0 }, { tileId: 11, x: 1430, y: 10, layer: 0 }] });
    assert.deepEqual(big.step(1200, 0).lower, [[230, 10], [250, 10]]);
});

test('the game keeps only tiles that can stand off the grid, none with the feature off, and draws them on neighboring maps', () => {
    const { context, tilemap } = gameMap();
    tilemap.setTileDecals([0, 1, 1023, 1024, 1535, 1536, 1663, 1664, 2048].map(tileId => ({ tileId, x: 0, y: 0 })).concat(null, { tileId: 5, x: 'no', y: 0 }));
    assert.deepEqual(plain(tilemap._rrTileDecals).map(d => d.tileId), [1, 1023, 1536, 1663]);
    context.ReactorFeatures = { on: id => id !== 'subgridTiles' };
    tilemap.setTileDecals(DECALS);
    assert.ok(tilemap._rrTileDecals === null);

    const sprites = fs.readFileSync(path.join(repoRoot, 'runtime/reactor_sprites.js'), 'utf8');
    const start = sprites.indexOf('Spriteset_Map.prototype.createNeighborTilemap = function');
    const given = [];
    const world = { Spriteset_Map: function() {}, $dataTilesets: [null, { tilesetNames: [], flags: [] }], $dataMap: {},
        $gameMap: { tileWidth: () => 48, tileHeight: () => 48 }, ImageManager: {}, Reactor3D: { Neighbors: { offsetOf: () => null } },
        Tilemap: function() { this.setData = this.setTileFlips = this.setBitmaps = () => {}; this.setTileDecals = list => given.push(list); } };
    vm.runInNewContext(sprites.slice(start, sprites.indexOf('\n};', start) + 3), world);
    world.Spriteset_Map.prototype.createNeighborTilemap.call({ _baseSprite: { children: [], addChildAt() {} } }, { tilesetId: 1, data: [], rrTileDecals: DECALS }, { map: 2 }, 'east');
    assert.deepEqual(given, [DECALS]);
});

test('the palette snap bar hides on non-tile tabs and disables off-grid buttons when inapplicable', () => {
    const { editor, system } = makeEditor([{ x: 1, y: 1, layer: 'B' }], { currentLayer: 'B' });
    // Eligible: B tile with Pencil
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: true, onTileTab: true, applicable: true, reasonKey: null });

    // Ineligible: A1-A4 autotile on tab A
    editor.tilesetPaletteViewer.currentLayer = 'A';
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 0, y: 0, layer: 'A2' }];
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: true, onTileTab: true, applicable: false, reasonKey: 'toolbar.snap.hint.autotiles' });

    // Eligible: A5 tile on tab A
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 1, y: 0, layer: 'A5' }];
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: true, onTileTab: true, applicable: true, reasonKey: null });

    // Ineligible: shape tool on B
    editor.tilesetPaletteViewer.currentLayer = 'B';
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 1, y: 1, layer: 'B' }];
    editor.setTool('rectangle');
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: true, onTileTab: true, applicable: false, reasonKey: 'toolbar.snap.hint.shapeTool' });

    // Ineligible: F/G extended sheets
    editor.setTool('pencil');
    editor.tilesetPaletteViewer.currentLayer = 'F';
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: true, onTileTab: true, applicable: false, reasonKey: 'toolbar.snap.hint.sheetsOnly' });

    // Hidden: non-tile tabs (Regions, 3D Objects, Structures)
    editor.tilesetPaletteViewer.currentLayer = 'R';
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: true, onTileTab: false, applicable: false, reasonKey: null });

    // Hidden: feature disabled in Database > Reactor Features
    editor.tilesetPaletteViewer.currentLayer = 'B';
    system.rrFeatures = { subgridTiles: false };
    assert.deepEqual(plain(editor.subgridContextStatus()), { featureOn: false, onTileTab: true, applicable: false, reasonKey: null });
});
