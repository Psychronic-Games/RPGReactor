// Decisions 5 and 6 of the 2026-12-03 map audit: a Gust slider for the foliage wind, and the ladders, bushes,
// counters and damage floors of a placed 2D structure, kept per cell on the map (rrTileFlags) and read by the game.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(repoRoot, p), 'utf8');
const S = require('../src/utils/Structure2D.js');
const plain = value => JSON.parse(JSON.stringify(value));

/** A 3 x 2 plot: a counter tile (7) at 1,0 with a ladder decoration (9) over it, a bush (8) at 2,1, plain floor (5) elsewhere. */
function innPlan() {
    const plan = S.newPlan('Inn', 3, 2, 1);
    const tiles = plan.layers[0].tiles, W = 3, H = 2;
    for (let i = 0; i < W * H; i++) tiles[i] = 5;
    tiles[0 * W + 1] = 7;
    tiles[2 * W * H + 0 * W + 1] = 9;
    tiles[1 * W + 2] = 8;
    return plan;
}
const FLAGS = []; FLAGS[5] = 0; FLAGS[7] = 0x80 | 0x0f; FLAGS[8] = 0x40; FLAGS[9] = 0x20 | 0x10; FLAGS[6] = 0x100 | 0x1000;
const flagsOf = id => (id === 1 ? FLAGS : null);

test('a structure\'s tiles say where its ladders, bushes, counters and damage floors are', () => {
    const plan = innPlan();
    assert.deepEqual(S.tileFlags(plan, flagsOf), { '1,0': 0x80 | 0x20, '2,1': 0x40 }, 'every tile of the cell counts; passability and terrain bits are not kept');
    plan.passage['1,0'] = 'O';
    assert.equal(S.tileFlags(plan, flagsOf)['1,0'], 0x80 | 0x20, 'a passability mark does not take the counter away');
    assert.deepEqual(S.tileFlags(plan, () => null), {}, 'a tileset that is gone says nothing');
});

test('a bake keeps the flags through normalize and trim; an older bake has none', () => {
    const plan = innPlan();
    plan.baked = { below: 'structures/Inn-1-below', over: '', cells: S.cells(plan, flagsOf), flags: Object.assign({ 'x': 5, '0,1': 0x0f }, S.tileFlags(plan, flagsOf)) };
    const again = S.normalize(JSON.parse(JSON.stringify(Object.assign({ name: 'Inn', size: [3, 2] }, S.trim(S.normalize(plan), {})))));
    assert.deepEqual(again.baked.flags, { '1,0': 0x80 | 0x20, '2,1': 0x40 }, 'nonsense and other bits dropped');
    const old = S.normalize({ name: 'Old', size: [1, 1], layers: [], baked: { below: 'structures/Old-1-below', over: '', cells: { '0,0': 2 } } });
    assert.equal('flags' in old.baked, false);
    assert.equal('flags' in S.trim(old, {}).baked, false);
});

test('apply writes a placed structure\'s flags beside its passage cells, and takes them away with it', () => {
    const plan = innPlan();
    plan.baked = { below: 'structures/Inn-1-below', over: '', cells: S.cells(plan, flagsOf), flags: S.tileFlags(plan, flagsOf) };
    const plans = { 'Inn.json': S.normalize(plan) };
    const planOf = file => plans[file] || null;
    const map = { width: 6, height: 5 };
    S.add(map, 'Inn.json', 2, 3);
    assert.equal(S.apply(map, planOf), true);
    assert.deepEqual(map.rrTileFlags, { '3,3': 0x80 | 0x20, '4,4': 0x40 });
    assert.equal(map.rrPassage['3,3'], 2, 'the counter still blocks');
    assert.equal(S.apply(map, planOf), false, 'applying again changes nothing');
    // A second one half off the map: its cells outside are cut, an overlap is either's.
    S.add(map, 'Inn.json', 4, 4);
    S.apply(map, planOf);
    assert.deepEqual(map.rrTileFlags, { '3,3': 0x80 | 0x20, '4,4': 0x40, '5,4': 0x80 | 0x20 });
    // The structure deleted in the Database: forget, then apply, as the editor does.
    assert.equal(S.forget(map, ['Inn.json']), 2);
    assert.equal(S.apply(map, planOf), true);
    assert.equal(map.rrTileFlags, undefined);
    assert.equal(map.rrPassage, undefined);
});

test('a structure baked before the flags were kept: nothing written, unless apply is handed the tilesets', () => {
    const plan = innPlan();
    plan.baked = { below: 'structures/Inn-1-below', over: '', cells: S.cells(plan, flagsOf) };
    const plans = { 'Inn.json': S.normalize(plan) };
    const map = { width: 6, height: 5 };
    S.add(map, 'Inn.json', 0, 0);
    S.apply(map, file => plans[file] || null);
    assert.equal(map.rrTileFlags, undefined);
    assert.ok(map.rrPassage);
    assert.equal(S.apply(map, file => plans[file] || null, flagsOf), true, 'the flags alone are a change the map is saved for');
    assert.deepEqual(map.rrTileFlags, { '1,0': 0x80 | 0x20, '2,1': 0x40 });
});

/** The game's own functions out of runtime/reactor_objects_map.js, on a map of bare tiles. */
function gameMap($dataMap, tileFlags = [], tilesAt = () => []) {
    const source = read('runtime/reactor_objects_map.js');
    const take = name => {
        const m = source.match(new RegExp('Game_Map\\.prototype\\.' + name + ' = function\\([^)]*\\) \\{[\\s\\S]*?\\n\\};'));
        assert.ok(m, name + ' is in reactor_objects_map.js');
        return m[0];
    };
    function Game_Map() {}
    Game_Map.prototype.tilesetFlags = () => tileFlags;
    Game_Map.prototype.layeredTiles = tilesAt;
    Game_Map.prototype.isValid = (x, y) => x >= 0 && y >= 0 && x < $dataMap.width && y < $dataMap.height;
    vm.runInNewContext(['checkLayeredTilesFlags', 'isLadder', 'isBush', 'isCounter', 'isDamageFloor'].map(take).join('\n'), { Game_Map, $dataMap, Number });
    return new Game_Map();
}

test('the game answers counter, ladder, bush and damage floor from the map\'s rrTileFlags too', () => {
    const map = gameMap({ width: 6, height: 5, rrTileFlags: { '3,3': 0x80 | 0x20, '4,4': 0x40, '0,0': 0x100 } });
    assert.equal(map.checkLayeredTilesFlags(3, 3, 0x80), true);
    assert.equal(map.isCounter(3, 3), true);
    assert.equal(map.isLadder(3, 3), true);
    assert.equal(map.isBush(3, 3), false, 'only the bits the cell has');
    assert.equal(map.isBush(4, 4), true);
    assert.equal(map.isDamageFloor(0, 0), true);
    assert.equal(map.isCounter(2, 3), false, 'and only that cell');
    assert.equal(map.isCounter(4, 4), false);
});

test('a map without rrTileFlags reads its tiles as before', () => {
    const tiles = (x, y) => (x === 1 && y === 1 ? [7] : [5]);
    for (const data of [{ width: 4, height: 4 }, { width: 4, height: 4, rrTileFlags: null }, { width: 4, height: 4, rrTileFlags: { '2,2': 'x' } }]) {
        const map = gameMap(data, FLAGS, tiles);
        assert.equal(map.isCounter(1, 1), true, 'a counter tile of the map itself');
        assert.equal(map.isCounter(2, 2), false);
        assert.equal(map.isLadder(1, 1), false);
        assert.equal(map.isBush(0, 0), false);
        assert.equal(map.isDamageFloor(3, 3), false);
    }
});

test('the wind\'s gust is written only when it is not the default, and the foliage panel has its slider', () => {
    const context = { console, JSON, Math, Object, Array, Number, String, Set, Map, Uint8Array,
        document: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }, CustomEvent: class {} };
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/utils/MapFoliage.js'), context);
    const F = context.RRMapFoliage;
    const map = { id: 3, width: 10, height: 8, data: [], reactor3d: { version: 1, mode: '3d' } };
    F.addBush(map, { x: 3, y: 3, size: 1, seed: 1 });
    F.setWind(map, { gust: 1 });
    assert.equal(map.reactor3d.foliage.wind, undefined, 'the default gust is not stored');
    F.setWind(map, { gust: 1.6 });
    assert.deepEqual(plain(map.reactor3d.foliage.wind), { gust: 1.6 });
    assert.equal(F.wind(map).gust, 1.6);
    F.setWind(map, { gust: 1 });
    assert.equal(map.reactor3d.foliage.wind, undefined, 'back at the default it goes');
    // The game's range and default, which the slider follows.
    const runtime = read('runtime/reactor_3d_foliage.js');
    assert.match(runtime, /R\.WIND_DEFAULT = \{ dir: 30, strength: 0\.6, gust: 1 \};/);
    assert.match(runtime, /gust: clamp\(num\(wind\.gust, R\.WIND_DEFAULT\.gust\), 0, 2\)/);
    const bar = read('editor/src/BuildHotbar.js');
    assert.match(bar, /range\('rr-build-fwindgust', tt\('Wind Gust'\), wind\.gust, 0, 2, 0\.05, pct\(wind\.gust\)\)/);
    assert.match(bar, /windRange\('rr-build-fwindgust', 'gust', pct\);/);
});
