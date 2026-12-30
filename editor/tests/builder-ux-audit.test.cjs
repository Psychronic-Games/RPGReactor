// End-to-end human workflow & regression tests for the 3D builder UX audit,
// Indoor Hallway/Vault carving, and Pyramid 3D rooms.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

global.self = global;
global.window = global;
const repo = path.resolve(__dirname, '..', '..');
require(path.join(repo, 'runtime/libs/three.js'));
const R = require(path.join(repo, 'runtime/reactor_3d.js'));
global.Reactor3D = R;
require(path.join(repo, 'runtime/reactor_3d_world.js'));
require(path.join(repo, 'runtime/reactor_3d_foliage.js'));
const E = require(path.join(repo, 'editor/src/utils/MapElevation.js'));
const T = require(path.join(repo, 'editor/src/utils/MapTunnels.js'));
const F = require(path.join(repo, 'editor/src/utils/MapFoliage.js'));
global.RRMapElevation = E;
global.RRMapTunnels = T;
global.RRMapFoliage = F;

const makeMap = (w = 40, h = 40) => ({
    id: 1,
    width: w,
    height: h,
    note: '<3d>',
    data: new Array(w * h * 6).fill(0),
    reactor3d: { version: 1, mode: '3d', width: w, height: h, elevation: new Array(w * h).fill(0) }
});

test('Pyramid 3D room shape builds valid inward-facing geometry (full apex and frustum+cap) and round-trips through MapElevation', () => {
    assert.ok(R.ROOM_SHAPES.includes('pyramid'));
    assert.equal(R.normalizeRoomShape('pyramid'), 'pyramid');
    assert.equal(R.normalizeRoomShape('PYRAMID'), 'pyramid');

    const map = makeMap(20, 20);
    E.setRoom(map, { height: 12, shape: 'pyramid', floor: '!Floor', walls: '!Wall', ceiling: '!Ceil' });
    assert.equal(E.room(map).shape, 'pyramid');
    assert.equal(R.roomFor(map).shape, 'pyramid');

    // Full pyramid (4 triangular sloped walls meeting at apex (10, 12, 10))
    const full = R.buildPyramidRoomGeometry('walls', 10, 10, 20, 20, 12, { ySplit: 12, repeatU: 4, repeatV: 1 });
    assert.equal(full.index.count, 12, 'full pyramid has 4 triangular faces (12 indices)');
    const nrm = full.attributes.normal.array;
    const pos = full.attributes.position.array;
    // Check every face normal points INWARD toward (10, 0, 10)
    for (let f = 0; f < 4; f++) {
        const i = f * 4 * 3;
        const fx = (pos[i] + pos[i + 3]) * 0.5, fz = (pos[i + 2] + pos[i + 5]) * 0.5;
        const dotIn = nrm[i] * (10 - fx) + nrm[i + 2] * (10 - fz);
        assert.ok(dotIn > 0, `face ${f} normal points inward (dot=${dotIn.toFixed(3)})`);
        assert.ok(nrm[i + 1] < 0, `face ${f} sloped normal tilts downward into room`);
    }
    full.dispose();

    // Truncated pyramid frustum + separate ceiling cap
    const walls = R.buildPyramidRoomGeometry('walls', 10, 10, 20, 20, 12, { ySplit: 12 * 0.72, repeatU: 4, repeatV: 1 });
    const cap = R.buildPyramidRoomGeometry('cap', 10, 10, 20, 20, 12, { ySplit: 12 * 0.72, repeatU: 2, repeatV: 1 });
    assert.equal(walls.index.count, 24, 'truncated frustum has 4 quad faces (24 indices)');
    assert.equal(cap.index.count, 12, 'pyramid cap has 4 triangular faces (12 indices)');
    walls.dispose();
    cap.dispose();
});

test('Indoor Hallway and Vault carving produce flat crisp walls, rectangular rooms, and walkable corridors', () => {
    const map = makeMap(50, 50);
    T.set(map, { material: 'Stone', tint: '#b8b2a8', profile: 'hall', runs: [] });

    // Carve an L-shaped hallway + rectangular room at y=0
    const hall1 = T.dig(map, E, [[10, 25], [26, 25]], { width: 4, height: 5, slope: 0, rough: 0.8, twists: 0.8, profile: 'hall' }).run;
    assert.equal(hall1.profile, 'hall');
    assert.equal(hall1.rough, 0, 'hallway forces zero roughness');
    const hall2 = T.dig(map, E, [[26, 25], [26, 12]], { width: 4, height: 5, slope: 0, profile: 'hall' }).run;
    const room = T.dig(map, E, [[32, 12]], { room: true, width: 8, height: 5, depth: 6, profile: 'hall' }).run;
    assert.equal(room.profile, 'hall');
    assert.equal(room.depth, 6);

    const frame = R.solidRockFrameFor(map);
    // Inside hallway center: strictly positive; outside flat wall by 0.25 tiles: strictly negative (crisp wall!).
    assert.ok(R.solidRockField(frame, 18, 2, 25) > 1.5, 'inside hallway center is open');
    assert.ok(R.solidRockField(frame, 18, 2, 25 + 1.8) > 0, 'just inside flat hallway wall is open');
    assert.ok(R.solidRockField(frame, 18, 2, 25 + 2.2) < 0, 'just outside flat hallway wall is solid');
    // Flat ceiling: open at y = 4.8, solid at y = 5.2 (same across full width — NOT arched!).
    assert.ok(R.solidRockField(frame, 18, 4.8, 25 + 1.7) > 0, 'corner near flat ceiling stays open');
    assert.ok(R.solidRockField(frame, 18, 5.2, 25) < 0, 'above flat ceiling is solid');
    // Rectangular room corners (width 8 -> +-4 in X, depth 6 -> +-3 in Z): crisp rectangle, not circle!
    assert.ok(R.solidRockField(frame, 32 + 3.6, 2, 12 + 2.6) > 0, 'rectangular room corner is carved open');
    assert.ok(R.solidRockField(frame, 32 + 4.3, 2, 12) < 0, 'outside room X wall is solid');
    assert.ok(R.solidRockField(frame, 32, 2, 12 + 3.3) < 0, 'outside room Z wall is solid');

    // Vault profile: vertical walls up to ~58% height, arched ceiling above
    const vaultMap = makeMap(40, 40);
    T.set(vaultMap, { material: 'Stone', profile: 'vault', runs: [] });
    T.dig(vaultMap, E, [[10, 20], [30, 20]], { width: 6, height: 6, rough: 0, profile: 'vault' });
    const vf = R.solidRockFrameFor(vaultMap);
    assert.ok(R.solidRockField(vf, 20, 2.5, 20 + 2.7) > 0, 'vault lower wall is vertical and open');
    assert.ok(R.solidRockField(vf, 20, 5.6, 20) > 0, 'vault crown center is open');
    assert.ok(R.solidRockField(vf, 20, 5.6, 20 + 2.7) < 0, 'vault upper corner curves inward');
});

test('MapElevation.setPiece keeps Round Floors (cylinder shapes) intact when placing walls or pillars on the same cell', () => {
    const map = makeMap(20, 20);
    const roundFloorId = E.setPiece(map, { kind: 'cylinder', x: 5, y: 5, z: 0, size: [6, 0.25, 6], material: 'Stone' });
    assert.ok(roundFloorId > 0);
    const pillarId = E.setPiece(map, { kind: 'pillar', x: 5, y: 5, z: 0, material: 'Marble' });
    assert.ok(pillarId > 0 && pillarId !== roundFloorId);
    const rockId = E.setPiece(map, { kind: 'rock', x: 5, y: 5, z: 0, size: [2, 2, 2], offset: [0.25, 0], material: 'Rock' });
    assert.ok(rockId > 0 && rockId !== roundFloorId && rockId !== pillarId);
    const all = E.pieces(map);
    assert.equal(all.length, 3, 'round floor, pillar, and offset rock all coexist on (5, 5, 0)');
    // Deduplicating an identical shape returns the existing id without adding a 4th piece
    const dupId = E.setPiece(map, { kind: 'cylinder', x: 5, y: 5, z: 0, size: [6, 0.25, 6], material: 'Stone' });
    assert.equal(dupId, roundFloorId);
    assert.equal(E.pieces(map).length, 3);
});

const vm = require('node:vm');

function loadEditorClass(relPath, className) {
    const code = fs.readFileSync(path.join(repo, relPath), 'utf8');
    const ctx = vm.createContext(Object.assign(Object.create(global), {
        window: global,
        self: global,
        document: global.document || {
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() {},
            getElementById() { return null; },
            querySelectorAll() { return []; }
        },
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        console,
        Math,
        JSON,
        Object,
        Array,
        Set,
        Map,
        Number,
        String,
        Boolean,
        Date,
        performance,
        THREE: global.THREE,
        Reactor3D: R,
        RRMapElevation: E,
        RRMapTunnels: T,
        RRMapFoliage: F,
        RRMapGround: global.RRMapGround
    }));
    vm.runInContext(code + `\nthis.__out = ${className};`, ctx);
    return ctx.__out;
}

test('Alien Violet biome base ground allows its bulbs to grow, Volcanic->Temperate resets water, Path/River undo cleanly, and MapFoliage.eraseAll clears in one pass', () => {
    const G = require(path.join(repo, 'editor/src/utils/MapGround.js'));
    global.RRMapGround = G;
    const TerrainManager = loadEditorClass('editor/src/TerrainManager.js', 'TerrainManager');
    const map = makeMap(20, 20);
    E.setRoom(map, { height: 4, floor: '!Floor' });
    const tm = new TerrainManager({ getTilemapManager: () => ({ currentMap: map }) });
    tm.applyBiome('alienViolet');
    // Alien Violet's Crystal crust base must allow its seeded bulbs to grow (bare: false)
    assert.equal(R.foliageCellOpen(map, 10, 10, 'bulbs'), 0, 'Alien Violet bulbs are open and render on its base ground');
    assert.equal(R.foliageCellOpen(map, 10, 10, 'crystals'), 0);

    // Volcanic -> Temperate resets water tint back to depth blue ('')
    E.restoreWater(map, [{ x0: 2, y0: 2, x1: 6, y1: 6, level: 0, look: {} }]);
    tm.applyBiome('volcanic');
    assert.equal(E.water(map)[0].colour, '#ff4a10');
    tm.applyBiome('temperate');
    assert.ok(!E.water(map)[0].colour, 'switching Volcanic -> Temperate clears lava-red water tint');

    // Path stroke: single undo step removes BOTH road paint AND auto-created road ground type; Esc cancels curve with zero orphan!
    const mPath = makeMap(20, 20);
    E.setRoom(mPath, { height: 4, floor: '!Floor' });
    const tmPath = new TerrainManager({ getTilemapManager: () => ({ currentMap: mPath }) });
    tmPath.setMode('path');
    tmPath.pathShape = 'curve';
    assert.equal(G.types(mPath).length, 0);
    tmPath.beginStroke({ x: 4, y: 4 });
    assert.equal(G.types(mPath).length, 1, 'curve created road type');
    tmPath.cancelPath();
    assert.equal(G.types(mPath).length, 0, 'canceling curve with Esc leaves zero orphaned ground type');
    tmPath.pathShape = 'brush';
    tmPath.beginStroke({ x: 4, y: 4 });
    tmPath.endStroke();
    assert.equal(G.types(mPath).length, 1);
    assert.equal(tmPath.undoStack.length, 1, 'path stroke + auto-created ground type is a single undo step');
    tmPath.undo();
    assert.equal(G.types(mPath).length, 0, 'single Ctrl+Z removes road AND its auto-created ground type');

    // River undo: Ctrl+Z pops the last river point instead of undoing terrain behind it
    tmPath.setMode('river');
    tmPath._river = { points: [{ x: 3, y: 3 }, { x: 8, y: 8 }] };
    assert.equal(tmPath.canUndo(), true);
    tmPath.undo();
    assert.equal(tmPath._river.points.length, 1, 'Ctrl+Z pops last pending river point');

    // `[` / `]` brush sizing works across Terrain modes
    tmPath.setMode('raise');
    const r0 = tmPath.radius;
    tmPath.adjustBrushSize(1);
    assert.ok(tmPath.radius > r0, 'adjustBrushSize increases terrain radius');

    // Single-pass eraseAll clears all layers and bushes with zero halo stragglers
    const m2 = makeMap(20, 20);
    F.paint(m2, 'grass', 10, 10, { radius: 3, strength: 1, level: 9 });
    F.paint(m2, 'flowers', 10, 10, { radius: 3, strength: 1, level: 9 });
    F.addBush(m2, { x: 10, y: 10, size: 1.6 });
    assert.ok(F.hasFoliage(m2));
    const reg = F.eraseAll(m2, 10, 10, 4);
    assert.ok(reg, 'eraseAll returned touched region');
    assert.equal(F.hasFoliage(m2), false, 'eraseAll completely cleared all layers and bushes with zero halo stragglers');
});

test('PieceBuilderManager fixes: 2nd-storey wall over 1st-storey window does not carve below, stair on floor is click-selectable, R turns rocks & shapes cleanly, updateSelected skips no-op', () => {
    global.document = global.document || { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, getElementById() { return null; }, querySelectorAll() { return []; } };
    const PieceBuilderManager = require(path.join(repo, 'editor/src/PieceBuilderManager.js'));
    const map = makeMap(20, 20);
    const pm = new PieceBuilderManager({ getTilemapManager: () => ({ currentMap: map }) });
    pm.activate();
    pm.setMode('place');

    // 1. Place a 1st-storey window at (5, 5, 0) height 5, then target its TOP (top: true, faceCell: null, z: 5) with wall
    E.setPiece(map, { kind: 'window', x: 5, y: 5, z: 0, height: 5, material: 'Brick' });
    pm.setKind('wall');
    pm.setLevel(5);
    const carvedTop = pm.wallUnder({ x: 5, y: 5, z: 5, height: 5, top: true, faceCell: null });
    assert.equal(carvedTop, null, 'clicking TOP of 1st-storey window never carves into the 1st storey');

    // 2. Floor at (6, 6, 0) + Stair at (6, 6, 0): clicking the stair selects the STAIR, not the floor underneath!
    const floorId = E.setPiece(map, { kind: 'floor', x: 6, y: 6, z: 0, material: 'Stone' });
    const stairId = E.setPiece(map, { kind: 'stair', x: 6, y: 6, z: 0, material: 'Wood' });
    const picked = pm.pieceAtTarget({ x: 6, y: 6, z: 0, height: 0.6 });
    assert.equal(picked?.id, stairId, 'clicking a stair standing on a floor selects the stair, not the floor');
    assert.notEqual(picked?.id, floorId);

    // 3. No-op updateSelected returns false and does not push a phantom undo entry
    pm.selected = stairId;
    const undoBefore = pm.undoStack.length;
    const changed = pm.updateSelected({ x: 6, y: 6 }, true);
    assert.equal(changed, false, 'unchanged updateSelected returns false');
    assert.equal(pm.undoStack.length, undoBefore, 'unchanged updateSelected pushes zero undo entries');

    // 4. R rotation on Ramp (wedge) folds into angle (rot: 0) and R rotation on Rock with rockVary still rotates ~90 deg
    pm.setKind('wedge');
    pm.rot = 1;
    const ramp = pm.pieceFor({ x: 2, y: 2, z: 0 });
    assert.equal(ramp.rot, 0, 'ramp rot folded into angle');
    assert.equal(ramp.angle, 90, 'ramp angle reflects 90 deg R turn');

    pm.setKind('rock');
    pm.rockVary = true;
    pm.rot = 0;
    const rock0 = pm.pieceFor({ x: 2, y: 2, z: 0, seed: 7 });
    pm.rot = 1;
    const rock90 = pm.pieceFor({ x: 2, y: 2, z: 0, seed: 7 });
    const diff = ((rock90.angle - rock0.angle) % 360 + 360) % 360;
    assert.equal(diff, 90, `rock with rockVary rotates by 90 deg on R (got ${rock0.angle} -> ${rock90.angle})`);
});

test('MapEditor3D acceptsFlyKey allows WASD when sliders/checkboxes have focus, and canPaint includes 2D eraserMode', () => {
    const MapEditor3D = loadEditorClass('editor/src/MapEditor3D.js', 'MapEditor3D');
    const ed = Object.create(MapEditor3D.prototype);
    ed.isEnabled = () => true;
    assert.equal(ed.acceptsFlyKey({ key: 'w', target: { tagName: 'INPUT', type: 'range' } }), true, 'range slider does not kill WASD');
    assert.equal(ed.acceptsFlyKey({ key: 'w', target: { tagName: 'INPUT', type: 'checkbox' } }), true, 'checkbox does not kill WASD');
    assert.equal(ed.acceptsFlyKey({ key: 'w', target: { tagName: 'INPUT', type: 'text' } }), false, 'text input still blocks WASD');
    assert.equal(ed.acceptsFlyKey({ key: 'w', target: { tagName: 'INPUT', type: 'number' } }), false, 'number input still blocks WASD');
    assert.equal(ed.acceptsFlyKey({ key: 'ArrowRight', target: { tagName: 'INPUT', type: 'range' } }), false, 'arrow keys still adjust focused range slider');

    ed.currentMap = () => ({ id: 1 });
    ed.mapEditor = () => ({ enabled: true, eraserMode: true, tilesetPaletteViewer: { selectedTiles: [] } });
    assert.equal(ed.canPaint(), true, '2D eraser works in 3D view even when no tiles are selected');
});
