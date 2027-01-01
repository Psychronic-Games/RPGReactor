'use strict';
// The 3D world builder (2026-12-09): a Build undo changes back only the lights and screens its own step took,
// brought or moved; a shape hammered away from its anchor cell is drawn again where it was anchored; Ctrl+Z
// while a curved road is clicked out takes off its last point; Flatten's Line and Rectangle reach the release.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const repoRoot = path.resolve(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(repoRoot, p), 'utf8');

require(path.join(repoRoot, 'runtime/libs/three.js'));
const R = require(path.join(repoRoot, 'runtime/reactor_3d.js'));
const quiet = { log() {}, warn() {}, error() {}, debug() {} };
const plain = value => JSON.parse(JSON.stringify(value));
const documentStub = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, getElementById: () => null };
class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }

function builderOn(map) {
    const context = { console: quiet, JSON, Math, Object, Array, Number, String, Set, Map, Reactor3D: R, document: documentStub, CustomEvent };
    context.window = context;
    context.reactor = { buildHotbar: { visible: true, flash() {}, hide() {} } };
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    vm.runInNewContext(read('editor/src/utils/StructurePlan.js'), context);
    vm.runInNewContext(read('editor/src/PieceBuilderManager.js') + '\nwindow.PieceBuilderManager = PieceBuilderManager;', context);
    const manager = new context.PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    return { manager, E: context.RRMapElevation };
}
function terrainOn(map) {
    const context = { console: quiet, setTimeout, clearTimeout, Reactor3D: R, Uint8Array, document: documentStub, CustomEvent };
    context.window = context;
    for (const file of ['MapElevation.js', 'MapFoliage.js', 'MapGround.js', 'MapHistory.js']) vm.runInNewContext(read('editor/src/utils/' + file), context);
    vm.runInNewContext(read('editor/src/TerrainManager.js') + '\nwindow.TerrainManager = TerrainManager;', context);
    const terrain = new context.TerrainManager({ getTilemapManager: () => ({ currentMap: map }) });
    return { terrain, E: context.RRMapElevation, G: context.RRMapGround, History: context.RRMapHistory };
}
const freshMap = (w = 20, h = 20) => ({ id: 1, width: w, height: h, data: new Array(w * h * 6).fill(0), events: [], reactor3d: { version: 1, mode: '3d', room: { floor: 'Grass' } } });
const lightsOf = map => plain((map.reactor3d.lights || []).map(light => [light.id, light.color]));

test('a Build undo puts back only the lights its step took or brought: a light edited or added since with the Lighting tool stays', () => {
    const map = freshMap(); const { manager } = builderOn(map);
    map.reactor3d.lights = [{ id: 'light1', x: 6.5, y: 6.5, height: 2, color: '#ffffff' }, { id: 'light2', x: 15.5, y: 15.5, height: 2, color: '#ffffff' }];
    // A right-click takes light1; then the Lighting tool recolours light2 and adds light3.
    assert.equal(manager.removeAt({ x: 6, y: 6, z: 0 }), true);
    assert.deepEqual(lightsOf(map), [['light2', '#ffffff']]);
    map.reactor3d.lights[0] = Object.assign({}, map.reactor3d.lights[0], { color: '#ff0000' });
    map.reactor3d.lights.push({ id: 'light3', x: 2.5, y: 2.5, height: 2, color: '#00ff00' });
    manager.undo();
    assert.deepEqual(lightsOf(map), [['light1', '#ffffff'], ['light2', '#ff0000'], ['light3', '#00ff00']], 'light1 back in its place; the edit and the new light kept');
    manager.redo();
    assert.deepEqual(lightsOf(map), [['light2', '#ff0000'], ['light3', '#00ff00']], 'the redo takes light1 again and nothing else');
    manager.undo();
    assert.deepEqual(lightsOf(map), [['light1', '#ffffff'], ['light2', '#ff0000'], ['light3', '#00ff00']]);
    // A hammer stroke takes two lights one by one: its undo brings both, and a screen edited since stays.
    map.reactor3d.mediaSurfaces = [{ id: 1, target: 'map', x: 18.5, y: 2.5, movie: 'a' }];
    manager.setMode('erase');
    manager.beginStroke({ x: 6, y: 6, z: 0 }); manager.paintAt({ x: 2, y: 2, z: 0 }); manager.endStroke();
    assert.deepEqual(lightsOf(map), [['light2', '#ff0000']]);
    map.reactor3d.mediaSurfaces[0].movie = 'b';
    manager.undo();
    assert.deepEqual(lightsOf(map), [['light1', '#ffffff'], ['light2', '#ff0000'], ['light3', '#00ff00']], 'both struck lights back');
    assert.equal(map.reactor3d.mediaSurfaces[0].movie, 'b', 'the screen edited since is as it was left');
});

test('a stamp\'s undo takes the stamp\'s own lights and leaves a light recoloured since alone', () => {
    const map = freshMap(30, 30); const { manager } = builderOn(map);
    const plan = { name: 'Hut', size: [3, 3], pieces: [{ kind: 'floor', x: 0, y: 0, z: 0 }], lights: [{ type: 'point', x: 1.5, y: 1.5, height: 2, color: '#ffaa00' }] };
    manager.structures = () => [{ file: 'Hut.json', name: 'Hut', plan }];
    manager.structure = 'Hut.json';
    map.reactor3d.lights = [{ id: 'light1', x: 20.5, y: 20.5, height: 2, color: '#ffffff' }];
    assert.equal(manager.stampAt(4, 4), true);
    assert.equal(map.reactor3d.lights.length, 2, 'the stamp brought its lamp');
    map.reactor3d.lights[0].color = '#0000ff';
    manager.undo();
    assert.deepEqual(lightsOf(map), [['light1', '#0000ff']], 'the lamp gone, the recoloured light kept');
    manager.redo();
    assert.equal(map.reactor3d.lights.length, 2);
    assert.equal(map.reactor3d.lights[0].color, '#0000ff');
});

test('a shape hammered away from its anchor is drawn again round its anchor, not only round the cell struck', () => {
    const map = freshMap(40, 40); const { manager, E } = builderOn(map);
    const regions = [];
    manager.announce = (terrain, region) => regions.push(region);
    E.setPiece(map, { kind: 'box', x: 14, y: 14, z: 0, rot: 0, size: [9, 2, 9], angle: 0 });
    assert.equal(E.pieces(map).length, 1);
    manager.setKind('wall');
    // Struck on its corner cell, four cells from the anchor (the piece in hand is a wall: a reach of one).
    assert.equal(manager.removeAt({ x: 18, y: 18, z: 0, height: 1 }), true);
    assert.equal(E.pieces(map).length, 0, 'taken wherever struck');
    const region = regions[regions.length - 1];
    assert.ok(region && region.x0 <= 14 && region.x1 >= 18 && region.y0 <= 14 && region.y1 >= 18, 'the redraw covers the anchor: ' + JSON.stringify(region));
    // The same from a hammer stroke, and from an erase Line.
    for (const line of [false, true]) {
        E.setPiece(map, { kind: 'box', x: 14, y: 14, z: 0, rot: 0, size: [9, 2, 9], angle: 0 });
        regions.length = 0;
        manager.setMode('erase'); manager.setEraseShape(line ? 'line' : 'brush');
        manager.beginStroke({ x: 18, y: 18, z: 0, height: 1 }); manager.endStroke();
        assert.equal(E.pieces(map).length, 0);
        const last = regions[regions.length - 1];
        assert.ok(last && last.x0 <= 14 && last.y0 <= 14, (line ? 'Line' : 'brush') + ': ' + JSON.stringify(last));
    }
});

test('Ctrl+Z while a curved road is clicked out takes off its last point and never brings back the road it undid', () => {
    const map = freshMap(40, 40); const { terrain, G, History } = terrainOn(map);
    // As in the editor: Ctrl+Z reaches the tool through the map's one history.
    const history = new History({});
    history.register('terrain', { object: terrain });
    terrain.setMode('path'); terrain.pathShape = 'curve'; terrain.pathWidth = 2; terrain.pathLevel = false;
    // A first road, laid.
    for (const p of [{ x: 2, y: 5 }, { x: 30, y: 5 }]) { terrain.beginStroke(p); terrain.endStroke(); }
    assert.equal(terrain.finishPath(), true);
    const firstRoad = () => G.levelsOf(map, 0)[5 * 40 + 16];
    assert.ok(firstRoad() >= 8);
    const steps = terrain.undoStack.length;
    // A second being clicked out: three points, then Ctrl+Z.
    for (const p of [{ x: 2, y: 20 }, { x: 15, y: 30 }, { x: 30, y: 20 }]) { terrain.beginStroke(p); terrain.endStroke(); }
    assert.ok(G.levelsOf(map, 0)[20 * 40 + 30] >= 8);
    terrain.undo();
    assert.equal(terrain._pathCurve.points.length, 2, 'the last point taken off');
    assert.equal(terrain.undoStack.length, steps, 'no step undone');
    terrain.hoverAt({ x: 25, y: 35 });
    assert.ok(firstRoad() >= 8, 'the first road is still there');
    terrain.redo();
    assert.equal(terrain._pathCurve.points.length, 2, 'Ctrl+Y waits while the curve is out');
    terrain.undo(); terrain.undo();
    assert.equal(terrain.pathPending(), false, 'the last point taken: the curve goes');
    assert.equal(G.levelsOf(map, 0)[30 * 40 + 15], 0, 'and nothing of it stays');
    terrain.undo();
    assert.equal(G.types(map).length, 0, 'with no curve out, Ctrl+Z undoes the road and the ground made for it');
});

test('Flatten\'s Rectangle and Line reach where the pointer let go, however short its last moves', () => {
    const run = (shape, moves) => {
        const map = freshMap(30, 30); const { terrain, E } = terrainOn(map);
        const grid = E.ensureTerrain(map);
        for (let z = 0; z <= 30; z++) for (let x = 0; x <= 30; x++) grid[z * 31 + x] = 1 + x * 0.1;
        // A wide brush: its spacing (a quarter of the radius) is a whole tile.
        terrain.setMode('flatten'); terrain.flattenShape = shape; terrain.flattenFrom = 'height'; terrain.flattenHeight = 3; terrain.radius = 4;
        terrain.beginStroke({ x: 5, y: 5 });
        for (const p of moves) terrain.paintAt(p);
        terrain.endStroke();
        return E.ensureTerrain(map);
    };
    // Rectangle: the last moves 0.4 and then 0.2 of a tile on, the last into the next cell: its far corner (11, 11) is level too.
    const rect = run('rect', [{ x: 9, y: 9 }, { x: 9.4, y: 9.4 }, { x: 9.6, y: 9.6 }]);
    assert.equal(rect[11 * 31 + 11], 3, 'the rectangle reaches the cell let go on');
    // Line: drawn on to x = 14.7 (its middle at 15.2), as wide as the brush (4): the corner at 19 is level too.
    const line = run('line', [{ x: 14, y: 5 }, { x: 14.7, y: 5 }]);
    assert.equal(line[5 * 31 + 19], 3, 'the line reaches the release point');
});
