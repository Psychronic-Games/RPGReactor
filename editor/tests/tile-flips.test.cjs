/**
 * Turned tiles (a map's `rrTileFlips`).
 *
 * The orientation maths (utils/TileTransforms.js), the runtime's own copies of it, and the map
 * editor's bookkeeping: what a paint step, a pasted area, an undo and a save do to the table.
 * Everything runs from the shipped source.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
// Loading the module also defines the global the editor's classes look for.
const TT = require(path.join(editorRoot, 'src', 'utils', 'TileTransforms.js'));
const MapEditor = require(path.join(editorRoot, 'src', 'MapEditor.js'));
const read = file => fs.readFileSync(path.join(repoRoot, file), 'utf8');

const ALL = [0, 1, 2, 3, 4, 5, 6, 7];

test('the eight orientations: four quarter turns of the tile and of its mirror image', () => {
    const seen = new Set();
    for (const start of [0, TT.flipH(0)]) {
        let state = start;
        for (let k = 0; k < 4; k++) { seen.add(state); state = TT.rotateCW(state); }
        assert.equal(state, start, 'four quarter turns come home');
    }
    assert.equal(seen.size, 8);
    assert.equal(TT.rotateCW(TT.rotateCW(0)), TT.flipV(TT.flipH(0)), 'half a turn is both mirrors');
    for (const s of ALL) {
        assert.equal(TT.rotateCCW(TT.rotateCW(s)), s);
        assert.equal(TT.flipH(TT.flipH(s)), s);
        assert.equal(TT.apply(s, 'flipV'), TT.flipV(s));
    }
    assert.equal(TT.apply(3, 'nothing'), 3);
});

test('a turned tile shows the corner its orientation puts there', () => {
    // Top-left, top-right, bottom-right, bottom-left of the cell, as points of the tile.
    assert.deepEqual(TT.sourceCorners(0), [0, 0, 1, 0, 1, 1, 0, 1]);
    assert.deepEqual(TT.sourceCorners(TT.flipH(0)), [1, 0, 0, 0, 0, 1, 1, 1]);
    assert.deepEqual(TT.sourceCorners(TT.rotateCW(0)), [0, 1, 0, 0, 1, 0, 1, 1], 'turned clockwise, the tile\'s bottom-left is at the top-left');
    for (const s of ALL) {
        const { mirror, quarters } = TT.asMirrorAndTurns(s);
        let back = mirror ? TT.flipH(0) : 0;
        for (let k = 0; k < quarters; k++) back = TT.rotateCW(back);
        assert.equal(back, s, 'the sprite form (mirror, then turns) is the same orientation');
    }
});

test('passage follows the picture', () => {
    // 1 down, 2 left, 4 right, 8 up.
    assert.equal(TT.passageBits(2, TT.flipH(0)), 4, 'a wall on the left is on the right once mirrored');
    assert.equal(TT.passageBits(2, TT.rotateCW(0)), 8, 'and on top once turned clockwise');
    assert.equal(TT.passageBits(0x10 | 1, TT.flipV(0)), 0x10 | 8, 'the other flag bits are left alone');
    // Against the geometry, for every orientation: the wall is on the side whose middle shows the tile's walled side.
    const middle = { 1: [0.5, 1], 2: [0, 0.5], 4: [1, 0.5], 8: [0.5, 0] };
    for (const s of ALL) for (const bit of [1, 2, 4, 8]) {
        assert.deepEqual(TT.sourcePoint(s, ...middle[TT.passageBits(bit, s)]), middle[bit], `orientation ${s}, side ${bit}`);
    }
});

test('all visible tiles (ordinary tiles and autotiles) can turn; empty cells do not', () => {
    assert.equal(TT.canTransform(0), false);
    assert.equal(TT.canTransform(9), true, 'B');
    assert.equal(TT.canTransform(1536), true, 'A5');
    assert.equal(TT.canTransform(2048), true, 'A1 autotile');
    assert.equal(TT.canTransform(5000), true, 'A3/A4 wall autotile');
});

test('a block turns as one picture', () => {
    let cell = { x: 2, y: 1, w: 3, h: 2 };
    for (let i = 0; i < 4; i++) cell = TT.moveCell('rotateCW', cell.x, cell.y, cell.w, cell.h);
    assert.deepEqual(cell, { x: 2, y: 1, w: 3, h: 2 });
    assert.deepEqual(TT.moveCell('rotateCW', 0, 1, 3, 2), { x: 0, y: 0, w: 2, h: 3 }, 'the bottom-left goes to the top-left');
    // placeCell lays a block out in an orientation; it agrees with turning the block step by step.
    for (const [op, bits] of [['flipH', TT.flipH(0)], ['flipV', TT.flipV(0)], ['rotateCW', TT.rotateCW(0)], ['rotateCCW', TT.rotateCCW(0)]]) {
        for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++) assert.deepEqual(TT.placeCell(bits, x, y, 3, 2), TT.moveCell(op, x, y, 3, 2), op);
    }

    const stamp = { width: 3, height: 2, data: new Array(36).fill(0), flips: { '2,1,0': 1 }, tilesetId: 7 };
    stamp.data[0] = 5; stamp.data[5] = 9;          // layer 0: tile 5 at (0,0), tile 9 at (2,1)
    stamp.data[6] = 2048;                           // layer 1: an autotile at (0,0)
    stamp.data[4 * 6] = 1;                          // a shadow in the top-left quarter of (0,0)
    stamp.data[5 * 6 + 2] = 42;                     // region 42 at (2,0)
    const turned = TT.transformStamp(stamp, 'rotateCW');
    assert.equal(turned.width, 2);
    assert.equal(turned.height, 3);
    assert.equal(turned.tilesetId, 7);
    assert.deepEqual(turned.data.slice(0, 6), [0, 5, 0, 0, 9, 0], 'tiles moved');
    assert.equal(turned.data[6 + 1], 2048, 'the autotile moved');
    assert.deepEqual(turned.flips, { '1,0,0': TT.rotateCW(0), '1,0,1': TT.rotateCW(0), '0,2,0': TT.rotateCW(1) }, 'every tile in the block (including autotiles) turned with the block');
    assert.equal(turned.data[4 * 6 + 1], 2, 'the shadow quarter is now the top-right');
    assert.equal(turned.data[5 * 6 + 1 + 2 * 2], 42, 'the region moved');
    let home = stamp;
    for (let i = 0; i < 4; i++) home = TT.transformStamp(home, 'rotateCW');
    assert.deepEqual(home.data, stamp.data);
    assert.deepEqual(home.flips, stamp.flips);
    assert.deepEqual(TT.transformStamp(TT.transformStamp(stamp, 'flipH'), 'flipH').flips, stamp.flips);
});

test('the table: read, write, resize, prune', () => {
    let flips = TT.write(null, 3, 4, 2, 5);
    assert.deepEqual(flips, { '3,4,2': 5 });
    assert.equal(TT.read(flips, 3, 4, 2), 5);
    assert.equal(TT.read(flips, 3, 4, 1), 0);
    assert.equal(TT.read(null, 0, 0, 0), 0);
    flips = TT.write(flips, 3, 4, 2, 0);
    assert.deepEqual(flips, {}, 'writing 0 removes the entry');

    const table = { '0,0,0': 1, '4,4,3': 2, '2,2,1': 4 };
    assert.deepEqual(TT.resize(table, 4, 4, 1, 1), { '1,1,0': 1, '3,3,1': 4 }, 'cells move by the offset; one that leaves is dropped');
    assert.equal(TT.resize({ '9,9,0': 1 }, 4, 4), null, 'an empty table is no table');

    const data = new Array(3 * 3 * 6).fill(0);
    data[0] = 9;                    // (0,0) layer 0: ordinary
    data[9 + 4] = 2048;             // (1,1) layer 1: autotile
    const pruned = TT.prune({ '0,0,0': 1, '1,1,1': 2, '2,2,0': 4, '7,7,0': 1 }, data, 3, 3);
    assert.deepEqual(pruned, { '0,0,0': 1, '1,1,1': 2 }, 'entries under empty cells or outside the map are dropped; ordinary and autotile entries are kept');
});

// ---------------------------------------------------------------------------------------------- runtime

/** A function's text from a runtime file, by the name it is assigned to. */
function runtimeFunction(source, name) {
    const start = source.indexOf(`${name} = function`);
    assert.ok(start >= 0, `${name} is in the runtime`);
    const end = source.indexOf('\n};', start);
    return source.slice(start, end + 3);
}

test('the runtime\'s own maths are the editor\'s', () => {
    const display = read('runtime/reactor_core_display.js');
    const Tilemap = {};
    vm.runInNewContext(['Tilemap.rrFlipCorners', 'Tilemap.rrFlipAsSprite', 'Tilemap.rrFlipPassage'].map(n => runtimeFunction(display, n)).join('\n'), { Tilemap });
    for (const s of ALL) {
        assert.deepEqual(Array.from(Tilemap.rrFlipCorners(s)), TT.sourceCorners(s), `corners ${s}`);
        assert.deepEqual({ ...Tilemap.rrFlipAsSprite(s) }, TT.asMirrorAndTurns(s), `sprite form ${s}`);
        for (let flag = 0; flag < 32; flag++) assert.equal(Tilemap.rrFlipPassage(flag, s), TT.passageBits(flag, s));
    }
    assert.equal(read('template/Demo/js/reactor_core_display.js'), display, 'the bundled project carries the same runtime');
});

test('the game keeps one byte a layer cell, and none for a map without turned tiles', () => {
    const display = read('runtime/reactor_core_display.js');
    const Tilemap = function() {};
    // (The runtime's own Number.prototype.mod, defined in the context the functions run in.)
    vm.runInNewContext('Number.prototype.mod = function(n) { return ((this % n) + n) % n; };\n'
        + ['Tilemap.prototype.setTileFlips', 'Tilemap.prototype._rrReadTileFlip'].map(n => runtimeFunction(display, n)).join('\n'), { Tilemap });
    const map = new Tilemap();
    map._mapWidth = 4; map._mapHeight = 3;
    map.setTileFlips(undefined);
    assert.equal(map._rrTileFlips, null);
    map.setTileFlips({});
    assert.equal(map._rrTileFlips, null);
    map.setTileFlips({ '1,2,3': 5, '9,9,0': 1, '0,0,7': 1, '2,2,0': 0, 'junk': 3 });
    assert.equal(map._rrTileFlips.length, 4 * 3 * 4);
    assert.equal(map._rrReadTileFlip(1, 2, 3), 5);
    assert.equal(map._rrReadTileFlip(1, 2, 2), 0);
    assert.equal(map._rrReadTileFlip(-3, 2, 3), 0, 'outside the map');
    assert.equal(map._needsRepaint, true);
    map.horizontalWrap = true;
    assert.equal(map._rrReadTileFlip(5, 2, 3), 5, 'a looping map wraps as its tiles do');
});

test('the game\'s mesh draws a turned tile by its corners, and the chunk recorder carries the orientation', () => {
    const display = read('runtime/reactor_core_display.js');
    const Tilemap = { Layer: { V8_ATLAS_SHEETS: 16 } };
    vm.runInNewContext([runtimeFunction(display, 'Tilemap.rrFlipCorners'), runtimeFunction(display, 'Tilemap.Layer._writeV8Quad')].join('\n'), { Tilemap });
    const atlas = { width: 1024, height: 1024, rw: new Array(16).fill(768), rh: new Array(16).fill(768), ox: new Array(16).fill(0), oy: new Array(16).fill(0), shadowX: 0, shadowY: 0 };
    const quad = flip => {
        const positions = new Float32Array(8), uvs = new Float32Array(8);
        Tilemap.Layer._writeV8Quad(atlas, positions, uvs, 0, 5, 48, 96, 10, 20, 48, 48, flip);
        return { positions: Array.from(positions), uvs: Array.from(uvs) };
    };
    const plain = quad(0), [left, top, right, , , bottom] = plain.uvs;
    assert.deepEqual(quad(undefined), plain, 'every other rect is written as before');
    for (const s of [1, 2, 3, 4, 5, 6, 7]) {
        const turned = quad(s), corners = TT.sourceCorners(s);
        assert.deepEqual(turned.positions, plain.positions, 'the cell stays where it is');
        for (let i = 0; i < 8; i += 2) {
            assert.equal(turned.uvs[i], corners[i] ? right : left);
            assert.equal(turned.uvs[i + 1], corners[i + 1] ? bottom : top);
        }
    }

    const R = { ChunkRecorder: null };
    const recorderSource = display.slice(display.indexOf('Tilemap.ChunkRecorder = function'), display.indexOf('Tilemap.ChunkRecorder.prototype.clear'));
    vm.runInNewContext(recorderSource, { Tilemap: R, Float32Array });
    const recorder = new R.ChunkRecorder({ _rrPaintAnim: 2 });
    recorder.addRect(5, 0, 0, 0, 0, 48, 48, 5);
    recorder.addRect(5, 0, 0, 0, 0, 48, 48);
    assert.equal(recorder.rects[7] & 15, 2, 'the water\'s movement keeps the low bits');
    assert.equal(recorder.rects[7] >> 4, 5, 'the orientation rides above them');
    assert.equal(recorder.rects[15] >> 4, 0);
    assert.match(display, /rects\[at \+ 6\], rects\[at \+ 7\] >> 4\);\s*\n\s*if \(rects\[at \+ 7\] & 15\) animCount\+\+;/);
});

/**
 * A Game_Map over one cell (3,4) whose four layers are `cell` (layer 0 first), with the runtime's
 * stock checkPassage, or one a plugin put in its place, and Reactor's shim installed over it.
 */
function passageMap({ replace = null } = {}) {
    const display = read('runtime/reactor_core_display.js'), objects = read('runtime/reactor_objects_map.js');
    const Tilemap = { TILE_ID_A1: 2048 }, Game_Map = function() {};
    const context = { Tilemap, Game_Map, $dataMap: null, Number, Object };
    vm.runInNewContext([runtimeFunction(display, 'Tilemap.rrFlipPassage'), runtimeFunction(objects, 'Game_Map.prototype.checkPassage'),
        runtimeFunction(objects, 'Game_Map.installTurnedTileShim')].join('\n'), context);
    if (replace) Game_Map.prototype.checkPassage = replace;
    assert.equal(Game_Map.installTurnedTileShim(), true);
    assert.equal(Game_Map.installTurnedTileShim(), false, 'installed once however often boot runs');
    const flags = []; flags[9] = 2; flags[20] = 0x10 | 2; flags[2048] = 2; flags[1536] = 0;
    const state = { cell: [1536, 0, 0, 9], eventTiles: [] };
    Game_Map.prototype.tilesetFlags = () => flags;
    Game_Map.prototype.tileId = function(x, y, z) { return x === 3 && y === 4 ? state.cell[z] : 0; };
    Game_Map.prototype.allTiles = function() { const c = state.cell; return state.eventTiles.concat([c[3], c[2], c[1], c[0]]); };
    const map = new Game_Map();
    const blocked = () => [1, 2, 4, 8].filter(bit => !map.checkPassage(3, 4, bit));
    return { context, state, map, blocked, flags };
}

test('in the game a turned tile blocks the sides its picture shows blocked', () => {
    const { context, state, map, blocked, flags } = passageMap();
    assert.deepEqual(blocked(), [2], 'no table: the tile as drawn');
    context.$dataMap = { rrTileFlips: { '3,4,3': TT.flipH(0) } };
    assert.deepEqual(blocked(), [4], 'mirrored: the wall is on the right');
    context.$dataMap = { rrTileFlips: { '3,4,3': TT.rotateCW(0) } };
    assert.deepEqual(blocked(), [8]);
    assert.equal(Object.prototype.hasOwnProperty.call(map, 'tilesetFlags'), false, 'the map is left as it was found');
    assert.equal(flags[9], 2, 'and the tileset\'s own flags are never written');
    context.$dataMap = { rrTileFlips: { '3,4,0': TT.flipH(0) } };
    assert.deepEqual(blocked(), [2], 'an entry for another layer of the cell is not this tile\'s');
    state.cell = [1536, 0, 0, 2048];
    context.$dataMap = { rrTileFlips: { '3,4,3': TT.flipH(0) } };
    assert.deepEqual(blocked(), [4], 'a turned autotile also mirrors its directional passage');
    state.cell = [1536, 0, 0, 0]; state.eventTiles = [9];
    assert.deepEqual(blocked(), [2], 'a tile event\'s tile is not the map\'s');
});

test('a plugin that replaces the passage check outright still sees turned tiles turned', () => {
    // VisuMZ_0_CoreEngine's shape: its own loop over allTiles and tilesetFlags, never calling the original.
    let calls = 0;
    const coreEngineLike = function(x, y, bit) {
        calls++;
        const flags = this.tilesetFlags();
        for (const tile of this.allTiles(x, y)) {
            const flag = flags[tile];
            if ((flag & 16) !== 0) continue;
            if ((flag & bit) === 0) return true;
            if ((flag & bit) === bit) return false;
        }
        return false;
    };
    const { context, blocked } = passageMap({ replace: coreEngineLike });
    assert.deepEqual(blocked(), [2]);
    context.$dataMap = { rrTileFlips: { '3,4,3': TT.flipH(0) } };
    assert.deepEqual(blocked(), [4], 'the plugin\'s own check, handed the turned flags');
    assert.equal(calls, 8, 'and it is the plugin\'s check that answers, every time');
    assert.match(read('runtime/reactor_scenes.js'), /Game_Battler\.installSlipElementShim\(\);[\s\S]{0,400}?Game_Map\.installTurnedTileShim\(\);/,
        'installed in Scene_Boot.start, after every plugin has loaded');
    for (const file of ['runtime/reactor_fight_flow.js', 'runtime/reactor_ui.js']) {
        assert.match(read(file), /Game_Map\.installTurnedTileShim\(\)/, `${file}: the boot paths that skip the stock start install it too`);
    }
});

test('a plugin that wraps the painting hooks with fewer arguments still paints turned tiles turned', () => {
    const display = read('runtime/reactor_core_display.js');
    const Tilemap = function() {};
    Tilemap.isVisibleTile = id => id > 0;
    Tilemap.isAutotile = id => id >= 2048;
    Tilemap.isTileA5 = id => id >= 1536 && id < 2048;
    vm.runInNewContext('Number.prototype.mod = function(n) { return ((this % n) + n) % n; };\n' + ['Tilemap.prototype.setTileFlips', 'Tilemap.prototype._rrReadTileFlip',
        'Tilemap.prototype._addSpot', 'Tilemap.prototype._addSpotTile', 'Tilemap.prototype._addTile',
        'Tilemap.prototype._addNormalTile'].map(n => runtimeFunction(display, n)).join('\n'), { Tilemap });
    // VisuMZ_0_CoreEngine's shape: three arguments on, nothing more.
    const stock = Tilemap.prototype._addSpotTile;
    Tilemap.prototype._addSpotTile = function(tileId, dx, dy) { return stock.call(this, tileId, dx, dy); };

    const rects = [];
    const layer = { addRect: (...args) => rects.push(args) };
    const map = new Tilemap();
    Object.assign(map, { tileWidth: 48, tileHeight: 48, _lowerLayer: layer, _upperLayer: layer, _mapWidth: 4, _mapHeight: 4,
        _readMapData(x, y, z) { return x === 1 && y === 1 ? [0, 9, 0, 10][z] || 0 : 0; },
        _addShadow() {}, _isTableTile() { return false; }, _isOverpassPosition() { return false; }, _isHigherTile() { return false; } });
    map.setTileFlips({ '1,1,1': 5, '1,1,3': 2 });
    map._addSpot(0, 0, 1, 1);
    assert.deepEqual(rects.map(r => [r.length, r[7]]), [[7, undefined], [8, 5], [8, 2]].slice(1), 'each tile carries its own orientation through the wrapper');
    rects.length = 0;
    map._addNormalTile(layer, 9, 0, 0);
    assert.deepEqual(rects.map(r => r.length), [7], 'a tile painted outside _addSpot is as drawn');
    map.setTileFlips(null);
    map._addSpot(0, 0, 1, 1);
    assert.deepEqual(rects.slice(1).map(r => r.length), [7, 7], 'a map without the table paints exactly as before');
});

// ---------------------------------------------------------------------------------------------- the map editor

function makeMap(width, height) {
    return { id: 1, width, height, data: new Array(width * height * 6).fill(0), tilesetId: 3 };
}

/** A MapEditor over a map, with a palette that holds the given tile ids in a row and draws nothing. */
function makeEditor(map, ids = [9]) {
    const updates = [];
    const tilemap = { container: null, currentMap: map, updateTiles: list => updates.push(...list), requestRender() {} };
    const palette = { currentLayer: 'B', selectedTiles: ids.map((id, i) => ({ x: i, y: 0, layer: 'B', id })) };
    const editor = new MapEditor(tilemap, palette);
    editor.getBaseTileIdFromPalettePosition = x => palette.selectedTiles.find(t => t.x === x)?.id || 0;
    editor.updateTilePreview = () => {};
    return { editor, updates, palette };
}

/** What a paint tool does to the tiles, without the tool: write `id` on `layer` of each cell. */
function stroke(editor, cells, id, layer, { painted = cells } = {}) {
    const map = editor.tilemapManager.currentMap;
    editor.beginEditState();
    for (const [x, y] of cells) map.data[(layer * map.height + y) * map.width + x] = id;
    editor.reconcileFlips(painted.map(([x, y]) => `${x},${y}`), editor.flipBrush());
    editor.commitEditState();
}

test('X, Y and Z turn the palette brush; picking another tile starts unturned', () => {
    const map = makeMap(4, 4);
    const { editor, palette } = makeEditor(map);
    assert.equal(editor.currentBrushFlip(), 0);
    assert.equal(editor.transformBrush('flipH'), true);
    assert.equal(editor.currentBrushFlip(), TT.flipH(0));
    editor.transformBrush('rotateCW');
    assert.equal(editor.currentBrushFlip(), TT.rotateCW(TT.flipH(0)));
    palette.selectedTiles = [{ x: 3, y: 0, layer: 'B', id: 11 }];
    assert.equal(editor.currentBrushFlip(), 0, 'a new pick is as drawn');
    editor.transformBrush('flipV');
    editor.eraserMode = true;
    assert.equal(editor.transformBrush('flipV'), false, 'the eraser has nothing to turn');
    editor.eraserMode = false;
    palette.selectedTiles = [];
    assert.equal(editor.transformBrush('flipH'), false, 'nor has an empty hand');
    palette.selectedTiles = [{ x: 0, y: 0 }];
    palette.currentLayer = 'R';
    assert.equal(editor.transformBrush('flipH'), false, 'regions do not turn');
});

test('a turned block of palette tiles is laid out turned', () => {
    const map = makeMap(6, 6);
    const { editor, palette } = makeEditor(map, [9, 10, 11]);
    const offsets = () => palette.selectedTiles.map(tile => { const o = editor.brushOffset(tile, palette.selectedTiles, 0, 0); return `${o.x},${o.y}`; });
    assert.deepEqual(offsets(), ['0,0', '1,0', '2,0']);
    editor.transformBrush('flipH');
    assert.deepEqual(offsets(), ['2,0', '1,0', '0,0'], 'mirrored: the row runs the other way');
    editor.transformBrush('flipH');
    editor.transformBrush('rotateCW');
    assert.deepEqual(offsets(), ['0,0', '0,1', '0,2'], 'turned clockwise: the row runs down');
});

test('the rectangle, circle and fill tools lay a turned block as the pencil does', () => {
    const map = makeMap(6, 6);
    const { editor, palette } = makeEditor(map, [9, 10, 11]);
    const laid = () => { const p = editor.brushPattern(palette.selectedTiles); return { size: [p.width, p.height], cells: [0, 1, 2].map(i => palette.selectedTiles.indexOf(p.at(...(p.width > 1 ? [i, 0] : [0, i])))) }; };
    assert.deepEqual(laid(), { size: [3, 1], cells: [0, 1, 2] });
    editor.transformBrush('flipH');
    assert.deepEqual(laid(), { size: [3, 1], cells: [2, 1, 0] }, 'mirrored');
    editor.transformBrush('flipH');
    editor.transformBrush('rotateCW');
    assert.deepEqual(laid(), { size: [1, 3], cells: [0, 1, 2] }, 'turned: one column, three rows');
});

test('a paint step gives the brush\'s orientation to the tile it laid, and only to it', () => {
    const map = makeMap(4, 4);
    const { editor, updates } = makeEditor(map);
    map.data[0] = 1536;                                             // ground under (0,0)
    editor.transformBrush('flipH');
    stroke(editor, [[0, 0], [1, 0]], 9, 3);
    assert.deepEqual(map.rrTileFlips, { '0,0,3': 1, '1,0,3': 1 }, 'the laid tile is mirrored; the ground under it is not');
    assert.ok(updates.some(u => u.x === 0 && u.y === 0 && u.layer === 3), 'and the cell is drawn again, turned');

    // The same tile, unturned, over a mirrored one: tile ids do not change, the orientation does.
    editor.transformBrush('flipH');
    assert.equal(editor.currentBrushFlip(), 0);
    stroke(editor, [[0, 0]], 9, 3);
    assert.deepEqual(map.rrTileFlips, { '1,0,3': 1 });
    assert.equal(editor.undoStack.length, 2, 'which is an edit of its own');

    // A different tile over the mirrored one, unturned: the entry goes with the tile it described.
    editor.palette = null;
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 0, y: 0, layer: 'B', id: 20 }];
    stroke(editor, [[1, 0]], 20, 3);
    assert.equal(map.rrTileFlips, undefined, 'an empty table leaves the map without the field');
});

test('a tile pushed to another layer of its cell keeps its orientation; an erased one loses it', () => {
    const map = makeMap(3, 3);
    const { editor } = makeEditor(map);
    const plane = 9;
    map.data[3 * plane] = 9;
    map.rrTileFlips = { '0,0,3': 5 };
    // Another tile lands on top and the old one moves down a layer, as stacking does.
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 0, y: 0, layer: 'B', id: 20 }];
    editor.beginEditState();
    map.data[2 * plane] = 9;
    map.data[3 * plane] = 20;
    editor.reconcileFlips(['0,0'], editor.flipBrush());
    editor.commitEditState();
    assert.deepEqual(map.rrTileFlips, { '0,0,2': 5 }, 'it moved with its tile, and the new tile is as drawn');

    editor.eraserMode = true;
    editor.beginEditState();
    map.data[2 * plane] = 0;
    editor.reconcileFlips(null, editor.flipBrush());
    editor.commitEditState();
    assert.equal(map.rrTileFlips, undefined);
});

test('an autotile painted over a turned tile clears the entry at commit, whatever path drew it', () => {
    const map = makeMap(3, 3);
    const { editor } = makeEditor(map);
    map.data[0] = 9;
    map.rrTileFlips = { '0,0,0': 2 };
    editor.beginEditState();
    map.data[0] = 2048;
    editor.commitEditState();                                       // no paint wrapper ran: the commit settles it
    assert.equal(map.rrTileFlips, undefined);
});

test('undo and redo take the orientations with the tiles', () => {
    const map = makeMap(3, 3);
    const { editor } = makeEditor(map);
    editor.transformBrush('rotateCW');
    stroke(editor, [[1, 1]], 9, 3);
    const turned = { '1,1,3': TT.rotateCW(0) };
    assert.deepEqual(map.rrTileFlips, turned);
    assert.deepEqual(Object.keys(editor.undoStack[0]).length, 54, 'the history entry still compares as its tiles');

    editor.undo();
    assert.equal(map.rrTileFlips, undefined);
    assert.equal(map.data[3 * 9 + 4], 0);
    editor.redo();
    assert.deepEqual(map.rrTileFlips, turned);
    assert.equal(map.data[3 * 9 + 4], 9);
    editor.undo();
    editor.redo();
    assert.deepEqual(map.rrTileFlips, turned, 'and again');
});

test('a copied area carries its orientations, turns as one picture, and pastes them', () => {
    const map = makeMap(5, 4);
    const { editor } = makeEditor(map);
    const plane = 20;
    map.data[3 * plane + 0] = 9;                                    // (0,0)
    map.data[3 * plane + 1] = 9;                                    // (1,0), mirrored
    map.data[3 * plane + 3 * 5 + 4] = 9;                            // (4,3), upside down, away from everything
    map.rrTileFlips = { '1,0,3': 1, '4,3,3': 2 };

    const stamp = editor.captureMapStamp(map, { x: 0, y: 0 }, { x: 1, y: 0 });
    assert.deepEqual(stamp.flips, { '1,0,3': 1 }, 'keyed from the copy\'s own corner');
    editor.mapStamp = stamp;
    editor.createMapStampPreviewTexture = () => null;
    assert.equal(editor.transformBrush('flipH'), true);
    assert.deepEqual(editor.mapStamp.flips, { '1,0,3': 1 }, 'mirrored: the plain tile is now on the right, mirrored, and the mirrored one on the left, plain');

    editor.beginEditState();
    editor.paintMapStamp(2, 2);
    editor.commitEditState();
    assert.equal(map.data[3 * plane + 2 * 5 + 2], 9);
    assert.deepEqual(map.rrTileFlips, { '1,0,3': 1, '4,3,3': 2, '3,2,3': 1 }, 'pasted with its orientations, and kept through the commit');

    // Pasting plain tiles over turned ones takes the old orientation away.
    editor.mapStamp = editor.captureMapStamp(map, { x: 0, y: 0 }, { x: 0, y: 0 });
    editor.beginEditState();
    editor.paintMapStamp(3, 2);
    editor.commitEditState();
    assert.deepEqual(map.rrTileFlips, { '1,0,3': 1, '4,3,3': 2 });
    editor.undo();
    assert.deepEqual(map.rrTileFlips, { '1,0,3': 1, '4,3,3': 2, '3,2,3': 1 });
});

test('the paint tools settle orientations themselves, and cost nothing on a map without any', () => {
    const map = makeMap(4, 4);
    const { editor } = makeEditor(map);
    let reconciled = 0;
    const real = editor.reconcileFlips.bind(editor);
    editor.reconcileFlips = (...args) => { reconciled++; return real(...args); };
    // A stand-in for the tool's own work: the wrapped method still runs first.
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'MapEditor.js'), 'utf8');
    for (const name of ['paintTile', 'paintRectangle', 'paintCircle', 'fillArea']) {
        assert.match(source, new RegExp(`\\n    ${name}\\(`), `${name} is still a method of the class`);
        assert.notEqual(MapEditor.prototype[name].toString().indexOf('reconcileFlips'), -1, `${name} settles orientations when it finishes`);
    }
    editor.paintTile(-1, -1);
    assert.equal(reconciled, 0, 'nothing turned on the map or in hand: the step is exactly what it was');
    editor.transformBrush('flipH');
    editor.paintTile(-1, -1);
    assert.equal(reconciled, 1);
    assert.equal(editor.activeEditState, null, 'a step outside a stroke leaves no stroke behind');
});

test('saving writes only the entries that still mean something; resizing moves them', () => {
    const tilemapSource = fs.readFileSync(path.join(editorRoot, 'src', 'TilemapManager.js'), 'utf8');
    const Manager = vm.runInNewContext(tilemapSource + '\nTilemapManager', { console, RRTileTransforms: TT, document: { getElementById: () => null } });
    const manager = Object.create(Manager.prototype);
    const map = makeMap(3, 3);
    map.data[0] = 9;
    map.rrTileFlips = { '0,0,0': 1, '1,1,0': 2 };
    const saved = manager.getPersistedMapData(map);
    assert.deepEqual(saved.rrTileFlips, { '0,0,0': 1 });
    assert.deepEqual(map.rrTileFlips, { '0,0,0': 1, '1,1,0': 2 }, 'the open map is not touched by saving');
    map.rrTileFlips = { '1,1,0': 2 };
    assert.equal('rrTileFlips' in manager.getPersistedMapData(map), false, 'no empty table in the file');

    manager.currentMap = { rrTileFlips: { '2,1,3': 6 } };
    assert.equal(manager.tileFlipAt(2, 1, 3), 6);
    assert.equal(manager.tileFlipAt(2, 1, 0), 0);
    manager.currentMap = {};
    assert.equal(manager.tileFlipAt(2, 1, 3), 0);
    assert.deepEqual(Array.from(manager.rectUvs({ sx: 48, sy: 96, w: 48, h: 48 }, 768, 768, TT.flipH(0))),
        [96 / 768, 96 / 768, 48 / 768, 96 / 768, 48 / 768, 144 / 768, 96 / 768, 144 / 768], 'the editor\'s mesh takes the mirrored corners');

    const controller = fs.readFileSync(path.join(editorRoot, 'src', 'ProjectController.js'), 'utf8');
    assert.match(controller, /RRTileTransforms\.resize\(sourceMap\.rrTileFlips, newWidth, newHeight, offsetX, offsetY\)/);
    const html = fs.readFileSync(path.join(editorRoot, 'index.html'), 'utf8');
    assert.ok(html.indexOf('src/utils/TileTransforms.js') > 0 && html.indexOf('src/utils/TileTransforms.js') < html.indexOf('src/TilemapManager.js'));
});

test('autotile rotation/flip: runtime _addAutotile remaps quadrants and preserves turned shapes on mapStamp paste', () => {
    const display = read('runtime/reactor_core_display.js');
    const Tilemap = function() {};
    Tilemap.FLOOR_AUTOTILE_TABLE = [[[2, 4], [1, 4], [2, 3], [1, 3]]];
    Tilemap.WALL_AUTOTILE_TABLE = [[[2, 2], [1, 2], [2, 1], [1, 1]]];
    Tilemap.WATERFALL_AUTOTILE_TABLE = [[[2, 0], [1, 0], [2, 1], [1, 1]]];
    Tilemap.getAutotileKind = id => Math.floor((id - 2048) / 48);
    Tilemap.getAutotileShape = id => (id - 2048) % 48;
    Tilemap.isTileA1 = id => id >= 2048 && id < 2816;
    Tilemap.isTileA2 = id => id >= 2816 && id < 4352;
    Tilemap.isTileA3 = id => id >= 4352 && id < 5888;
    Tilemap.isTileA4 = id => id >= 5888 && id < 8192;
    vm.runInNewContext(runtimeFunction(display, 'Tilemap.prototype._addAutotile'), { Tilemap });

    const rects = [];
    const layer = { addRect: (...args) => rects.push(args) };
    const tm = new Tilemap();
    Object.assign(tm, { tileWidth: 48, tileHeight: 48, animationFrame: 0, _isTableTile: () => false });
    tm._rrSpotFlip = TT.rotateCW(0); // 90 deg CW (bits = 5)
    tm._addAutotile(layer, 4352, 0, 0);
    assert.equal(rects.length, 4);
    // Quadrant 0 (0,0) -> (24,0), Quadrant 1 (24,0) -> (24,24), Quadrant 2 (0,24) -> (0,0), Quadrant 3 (24,24) -> (0,24)
    assert.deepEqual(rects.map(r => [r[3], r[4], r[7]]), [[24, 0, 5], [24, 24, 5], [0, 0, 5], [0, 24, 5]]);

    // MapEditor: pasting a rotated 2x1 autotile wall mapStamp clusters both rotated wall cells cleanly
    const map = makeMap(5, 5);
    const { editor } = makeEditor(map);
    const wBase = 4352;
    // Two connected horizontal walls (left cap 11 = open R, right cap 14 = open L) rotated 90 deg CW -> 1x2 vertical wall
    const horizWall = { width: 2, height: 1, data: [wBase + 11, wBase + 14, ...new Array(10).fill(0)], flips: null };
    const rotWall = TT.transformStamp(horizWall, 'rotateCW');
    assert.equal(rotWall.width, 1);
    assert.equal(rotWall.height, 2);
    assert.deepEqual(rotWall.flips, { '0,0,0': TT.rotateCW(0), '0,1,0': TT.rotateCW(0) });
    editor.mapStamp = rotWall;
    editor.beginEditState();
    editor.paintMapStamp(2, 1);
    editor.commitEditState();
    assert.equal(map.data[1 * 5 + 2], wBase + 11, 'top cell of rotated vertical wall keeps its rotated cap shape');
    assert.equal(map.data[2 * 5 + 2], wBase + 14, 'bottom cell of rotated vertical wall keeps its rotated cap shape');
    assert.equal(map.rrTileFlips['2,1,0'], TT.rotateCW(0));
    assert.equal(map.rrTileFlips['2,2,0'], TT.rotateCW(0));

    // MapEditor: brushTurnProblem allows single autotiles
    editor.mapStamp = null;
    editor.tilesetPaletteViewer.currentLayer = 'A';
    editor.tilesetPaletteViewer.selectedTiles = [{ x: 0, y: 0, layer: 'A3', tileId: wBase + 12 }];
    assert.equal(editor.brushTurnProblem(), null);
    assert.equal(editor.transformBrush('rotateCW'), true);

    // Fresh palette autotile (A2 mountain) rotated 90 deg CW clusters just like normal orientation, rotated!
    const mMap = makeMap(6, 6);
    for (let i = 0; i < 36; i++) mMap.data[i] = 2816; // grass on layer 0
    const mEd = new MapEditor({
        TILE_SIZE: 48, TILE_WIDTH: 48, TILE_HEIGHT: 48, TILE_ID_A5: 1536, TILE_ID_A1: 2048,
        currentMap: mMap, currentTileset: { flags: [] },
        isA2DecorationKind: () => true, updateTiles() {}, requestRender() {}, isHigherTile: () => false
    }, { currentLayer: 'A', selectedTiles: [{ x: 4, y: 2, layer: 'A2' }] });
    mEd.updateTilePreview = () => {};
    mEd.transformBrush('rotateCW'); // flip = 5 (90 deg CW)
    // Paint a 2x2 rotated mountain cluster at (2,2)..(3,3) one click at a time:
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]]) {
        mEd.lastPaintedTile = { x: -1, y: -1, quadrant: -1 };
        mEd.beginEditState(); mEd.paintTile(x, y); mEd.commitEditState();
    }
    const shapeAt = (x, y) => (mMap.data[36 + y * 6 + x] - 2048) % 48;
    // Under 90 deg CW: screen TL=(2,2) gets source BL corner (40), TR=(3,2) gets source TL (34),
    // screen BL=(2,3) gets source BR corner (38), BR=(3,3) gets source TR (36)!
    assert.equal(shapeAt(2, 2), 40, 'rotated 2x2 cluster screen top-left uses source BL outer corner');
    assert.equal(shapeAt(3, 2), 34, 'rotated 2x2 cluster screen top-right uses source TL outer corner');
    assert.equal(shapeAt(2, 3), 38, 'rotated 2x2 cluster screen bottom-left uses source BR outer corner');
    assert.equal(shapeAt(3, 3), 36, 'rotated 2x2 cluster screen bottom-right uses source TR outer corner');
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]]) {
        assert.equal(mMap.rrTileFlips[`${x},${y},1`], TT.rotateCW(0));
    }
    // Painting an unrotated mountain next to the rotated cluster at (4,2) stays isolated (46) rather than opening a broken seam
    mEd.brushFlip = 0;
    mEd.lastPaintedTile = { x: -1, y: -1, quadrant: -1 };
    mEd.beginEditState(); mEd.paintTile(4, 2); mEd.commitEditState();
    assert.equal(shapeAt(4, 2), 46, 'unrotated neighbor stays isolated from rotated cluster');
    assert.equal(shapeAt(3, 2), 34, 'rotated cluster keeps its corner intact');
});

test('rectangle/circle drawPreviewTile applies active brush rotation/flip to preview sprites', () => {
    const map = makeMap(6, 6);
    const { editor } = makeEditor(map, [9]);
    const added = [];
    class FakeSprite {
        constructor(tex) { this.texture = tex; this.x = 0; this.y = 0; this.scale = { x: 1, y: 1 }; this.rotation = 0; this.alpha = 1; this.anchor = { x: 0, y: 0, set(ax, ay) { this.x = ax; this.y = ay; } }; }
    }
    const prevPixi = global.PIXI;
    try {
        global.PIXI = { Sprite: FakeSprite };
        editor.tilemapManager.TILE_WIDTH = 48;
        editor.tilemapManager.TILE_HEIGHT = 48;
        editor.previewGraphics = { rect() {}, fill() {} };
        editor.previewLayer = { addChild: child => added.push(child) };
        editor.tilesetPaletteViewer.tilesetTextures = { B: {} };
        editor.getTileTextureFromPalette = () => ({ id: 'tex9' });
        editor.transformBrush('rotateCW');
        editor.drawPreviewTile(2, 3, { x: 0, y: 0, layer: 'B' }, 'B', null);
        assert.equal(added.length, 1);
        assert.equal(added[0].x, 2 * 48 + 24);
        assert.equal(added[0].y, 3 * 48 + 24);
        assert.equal(added[0].anchor.x, 0.5);
        assert.equal(added[0].rotation, Math.PI / 2);
    } finally {
        if (prevPixi === undefined) delete global.PIXI;
        else global.PIXI = prevPixi;
    }
});
