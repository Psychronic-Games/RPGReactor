const { source3D } = require('./helpers/runtime-3d-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const read = relativePath => fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

require(path.join(editorRoot, 'src', 'utils', 'MapElevation.js'));
const Elevation = globalThis.RRMapElevation;

test('the room is written to the sidecar only when it says something', () => {
    const map = { id: 7, width: 3, height: 2, note: '' };
    assert.equal(Elevation.setRoom(map, { height: 4 }), false);
    assert.equal(map.reactor3d, undefined);

    assert.equal(Elevation.setRoom(map, { height: 6 }), true);
    assert.deepEqual(map.reactor3d.room, { height: 6, floor: '', walls: '', ceiling: '', sky: '', skyScrollX: 0, skyScrollY: 0 });
    assert.equal(map.reactor3d.mode, '3d');

    assert.equal(Elevation.setRoom(map, { height: 6, walls: ' Wall ' }), true);
    assert.equal(map.reactor3d.room.walls, 'Wall');
    assert.deepEqual(Elevation.room(map), { height: 6, floor: '', walls: 'Wall', ceiling: '', sky: '', skyScrollX: 0, skyScrollY: 0 });

    // Back to defaults drops the room, so an untouched map does not keep a file.
    assert.equal(Elevation.setRoom(map, { height: 4 }), true);
    assert.equal('room' in map.reactor3d, false);
});

test('room heights are whole tiles inside the allowed range', () => {
    assert.equal(Elevation.clampRoomHeight('abc'), Elevation.ROOM_DEFAULT_HEIGHT);
    assert.equal(Elevation.clampRoomHeight(0), Elevation.ROOM_MIN_HEIGHT);
    assert.equal(Elevation.clampRoomHeight(999), Elevation.ROOM_MAX_HEIGHT);
    assert.equal(Elevation.clampRoomHeight(3.6), 4);
});

test('the 3D switch writes the note and lifts a downgraded sidecar', () => {
    const map = { id: 1, width: 2, height: 2, note: 'keep me', reactor3d: { version: 1, mode: '2d' } };
    assert.equal(Elevation.setMode3D(map, true), true);
    assert.match(map.note, /<3d>/);
    assert.match(map.note, /^keep me/);
    assert.equal(map.reactor3d.mode, '3d');
    assert.equal(Elevation.setMode3D(map, true), false);
    assert.equal(Elevation.setMode3D(map, false), true);
    assert.equal(map.note, 'keep me');
});

test('a sidecar holding only a room survives a save', () => {
    const writes = [];
    const fakeFs = {
        existsSync: () => false,
        unlinkSync: () => { throw new Error('should not delete'); },
        writeFileSync: (file, data) => writes.push({ file, data })
    };
    const map = { id: 2, width: 2, height: 2, note: '<3d>' };
    Elevation.setRoom(map, { height: 4, floor: 'Floor' });
    assert.equal(Elevation.save(fakeFs, path, '/project', map), true);
    assert.equal(writes.length, 1);
    assert.equal(JSON.parse(writes[0].data).room.floor, 'Floor');
});

test('the runtime builds the room from the sidecar with inward-facing walls', () => {
    const runtime = source3D();
    assert.match(runtime, /Reactor3D\.roomFor = function\(mapData\)/);
    assert.match(runtime, /Reactor3D\.roomImageNames = function\(mapData\)/);
    assert.match(runtime, /this\.addRoom\(Reactor3D\.roomFor\(mapData\), loadParallax, tileSize, mapData\.width, mapData\.height\)/);
    assert.match(runtime, /side: THREE\.FrontSide/);
    assert.match(runtime, /texture\.wrapS = THREE\.RepeatWrapping/);
    // A late load must not lay a piece into a scene that was rebuilt since.
    assert.match(runtime, /this\._build = \(this\._build \|\| 0\) \+ 1;/);
    assert.match(runtime, /if \(this\._scene && this\._build === build\) \{\s*this\.addRoomPiece/);
    assert.equal(runtime.includes('Reactor3D.ROOM_MAX_HEIGHT = 512'), true);
    assert.equal(Elevation.ROOM_MAX_HEIGHT, 512);
});

test('the editor loads the room images; Map Properties edits the switch, the Build bar the room', () => {
    const editor3d = read('editor/src/MapEditor3D.js');
    assert.match(editor3d, /Reactor3D\.roomImageNames\(mapData\)/);

    const controller = read('editor/src/ProjectController.js');
    assert.match(controller, /populateMap3DForm\(mapData\)/);
    assert.match(controller, /this\.noteWithout3D\(noteText\)/);
    assert.match(controller, /\/<3d>\/i\.test\(noteText\)/);
    assert.equal((controller.match(/this\.saveMap3DSettings\(mapData, room, wants3D, (false|was3D)\)/g) || []).length, 2);
    assert.match(controller, /this\.tilemapManager\?\.loadMapSidecar\?\.\(map\)/);
    // The room never reaches Map###.json.
    const properties = controller.slice(0, controller.indexOf('    async copyMap('));
    assert.doesNotMatch(properties, /mapData\.reactor3d\s*=/);
    // Clipboard copies may attach sidecar data in memory; paste serializes it separately.
    assert.match(controller, /delete newMapData\.reactor3d/);

    const html = read('editor/index.html');
    for (const key of ['mapProps.threeD', 'mapProps.map3D', 'mapProps.choose']) {
        assert.equal(html.includes(`data-i18n="${key}"`), true, key);
    }
    // How tall the map is (Height, Z) is asked in Map Properties again (owner, 2026-11-13), beside Width (X) and Length (Y);
    // it is the room's height, the same number as the Build bar's.
    assert.equal(html.includes('data-i18n="mapProps.roomHeight"'), true);
    assert.match(html, /id="map-3d-room-height"/); assert.match(html, /mapProps\.width">Width:<\/span> \(X\)/); assert.match(html, /mapProps\.height">Length:<\/span> \(Y\)/);
    assert.match(controller, /document\.getElementById\('map-3d-room-height'\)\?\.value/);
    // The room's pictures are set on the map, live: Build bar › Terrain › Room and Sky.
    for (const key of ['mapProps.parallaxFloor', 'mapProps.parallaxWalls', 'mapProps.parallaxCeiling', 'mapProps.roomHint']) {
        assert.equal(html.includes(`data-i18n="${key}"`), false, key);
    }
    // The floor, its tint and scale, then the walls and the ceiling.
    assert.match(read('editor/src/BuildHotbar.js'), /tile\('floor', 'Floor'\)[\s\S]{0,900}?rr-build-floortint[\s\S]{0,600}?rr-build-floorscale[\s\S]{0,300}?tile\('walls', 'Walls'\) \+ tile\('ceiling', 'Ceiling'\)/);
});

test('the map audio choice goes through the audio picker', () => {
    const controller = read('editor/src/ProjectController.js');
    assert.match(controller, /openMapAudioPicker\(type\)/);
    assert.match(controller, /bgm: this\.mapAudioChoice\(audio\.bgm, 100\)/);
    assert.match(controller, /bgs: this\.mapAudioChoice\(audio\.bgs, 80\)/);
    assert.doesNotMatch(controller, /playMapAudioPreview|map-bgm-select|populateAudioDropdown/);
});

test('room shape supports rectangular box, round dome, and round cylinder with box omitted by default', () => {
    assert.deepEqual(Elevation.ROOM_SHAPES, ['box', 'dome', 'cylinder', 'pyramid']);
    assert.equal(Elevation.ROOM_DEFAULT_SHAPE, 'box');
    assert.equal(Elevation.normalizeRoomShape('dome'), 'dome');
    assert.equal(Elevation.normalizeRoomShape(' CYLINDER '), 'cylinder');
    assert.equal(Elevation.normalizeRoomShape('invalid'), 'box');

    const map = { id: 16, width: 20, height: 20, note: '' };
    // Box is default: omitted so untouched maps stay unchanged.
    assert.equal(Elevation.setRoom(map, { height: 4, shape: 'box' }), false);
    assert.equal(map.reactor3d, undefined);

    // Non-default dome shape persists even at default height 4.
    assert.equal(Elevation.setRoom(map, { height: 4, shape: 'dome', walls: '!Arena-Dome' }), true);
    assert.equal(map.reactor3d.room.shape, 'dome');
    assert.equal(Elevation.room(map).shape, 'dome');

    // Switching to cylinder updates cleanly; returning to default box + empty surfaces drops room.
    assert.equal(Elevation.setRoom(map, { height: 12, shape: 'cylinder', walls: '!Arena-Dome' }), true);
    assert.equal(map.reactor3d.room.shape, 'cylinder');
    assert.equal(Elevation.setRoom(map, { height: 4, shape: 'box' }), true);
    assert.equal('room' in map.reactor3d, false);
});

test('Map Properties, Build bar, and runtime wire round dome and cylinder rooms', () => {
    const html = read('editor/index.html');
    assert.match(html, /id="map-3d-room-shape"/);
    assert.match(html, /value="dome"/);
    assert.match(html, /value="cylinder"/);

    const controller = read('editor/src/ProjectController.js');
    assert.match(controller, /document\.getElementById\('map-3d-room-shape'\)/);
    assert.match(controller, /const shape = shapeInput \|\| room\.shape \|\| 'box'/);

    const hotbar = read('editor/src/BuildHotbar.js');
    assert.match(hotbar, /rr-build-roomshape/);
    assert.match(hotbar, /setRoomLook\(\{\s*shape:\s*event\.target\.value/);

    const terrain = read('editor/src/TerrainManager.js');
    assert.match(terrain, /shape:\s*room\.shape\s*\|\|\s*'box'/);

    const runtime = source3D();
    assert.match(runtime, /Reactor3D\.ROOM_SHAPES = \["box", "dome", "cylinder", "pyramid"\]/);
    assert.match(runtime, /Reactor3D\.buildRoundRoomGeometry = function/);

    // Execute Reactor3D.buildRoundRoomGeometry directly with a lightweight THREE stub and verify inward normals + valid UVs.
    const vm = require('node:vm');
    class FakeBufferAttribute { constructor(arr, itemSize) { this.array = arr; this.itemSize = itemSize; this.count = arr.length / itemSize; } }
    class FakeBufferGeometry {
        constructor() { this.attributes = {}; this.index = null; }
        setAttribute(name, attr) { this.attributes[name] = attr; }
        setIndex(idx) { this.index = idx; }
        computeBoundingSphere() {}
    }
    const sandbox = {
        THREE: { BufferGeometry: FakeBufferGeometry, BufferAttribute: FakeBufferAttribute, Float32BufferAttribute: FakeBufferAttribute },
        window: {},
        Math, Number, Array, Float32Array, Uint16Array, Uint32Array
    };
    const fnStart = runtime.indexOf('Reactor3D.ROOM_SHAPES =');
    const fnEnd = runtime.indexOf('Reactor3D.MapScene.prototype.addRoomPiece =');
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'found round room helper block in runtime/reactor_3d.js');
    vm.runInNewContext(`const Reactor3D = { MapScene: { prototype: {} } };\n${runtime.slice(fnStart, fnEnd)}\nwindow.Reactor3D = Reactor3D;`, sandbox);
    const R3D = sandbox.window.Reactor3D;

    assert.equal(R3D.normalizeRoomShape('dome'), 'dome');
    assert.equal(R3D.normalizeRoomShape('cylinder'), 'cylinder');
    assert.equal(R3D.normalizeRoomShape('weird'), 'box');

    // Dome shell: inward normals point back toward (cx, cz), all vertices finite, UVs in [0, 1]
    const dome = R3D.buildRoundRoomGeometry('dome', 10, 12, 20, 16, { radialSegments: 24, rings: 12 });
    const pos = dome.attributes.position.array;
    const nrm = dome.attributes.normal.array;
    const uv = dome.attributes.uv.array;
    assert.ok(pos.length > 0 && dome.index.length > 0);
    for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        const nx = nrm[i], ny = nrm[i + 1], nz = nrm[i + 2];
        assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
        assert.ok(y >= -0.15 && y <= 16 + 1e-4);
        const rx = x - 10, rz = z - 12;
        if (Math.hypot(rx, rz) > 0.5) {
            assert.ok(rx * nx + rz * nz < 0, 'dome normal must point inward toward room center');
        }
    }
    for (let i = 0; i < uv.length; i++) {
        assert.ok(uv[i] >= -1e-6 && uv[i] <= 1 + 1e-6, 'dome UV in [0,1]');
    }

    // Cylinder shell: constant radius and strictly inward horizontal normals
    const cyl = R3D.buildRoundRoomGeometry('cylinder', 5, 6, 14, 10, { radialSegments: 24 });
    const cPos = cyl.attributes.position.array;
    const cNrm = cyl.attributes.normal.array;
    for (let i = 0; i < cPos.length; i += 3) {
        const rx = cPos[i] - 5, rz = cPos[i + 2] - 6;
        assert.ok(Math.abs(Math.hypot(rx, rz) - 14) < 1e-3);
        assert.ok(rx * cNrm[i] + rz * cNrm[i + 2] < -13.9, 'cylinder normal points inward');
    }

    // Elliptical tight-fit dome touches cardinal edges (cx ± rx, cz ± rz) cleanly
    const oval = R3D.buildRoundRoomGeometry('dome', 32, 28, 32, 34, { radiusZ: 28, radialSegments: 32, rings: 8 });
    const oPos = oval.attributes.position.array;
    let maxZ = -Infinity, minZ = Infinity;
    for (let i = 0; i < oPos.length; i += 3) {
        if (oPos[i + 2] > maxZ) maxZ = oPos[i + 2];
        if (oPos[i + 2] < minZ) minZ = oPos[i + 2];
    }
    assert.ok(Math.abs(maxZ - 56) < 0.05 && Math.abs(minZ - 0) < 0.05, 'tight-fit oval dome touches south & north map edges');

    // Circular floor & ceiling discs
    const floorDisc = R3D.buildRoundRoomGeometry('disc', 10, 12, 20, 16, { y: 0, faceDown: false, radialSegments: 24 });
    assert.equal(floorDisc.attributes.normal.array[1], 1);
    const ceilDisc = R3D.buildRoundRoomGeometry('disc', 10, 12, 20, 16, { y: 16, faceDown: true, radialSegments: 24 });
    assert.equal(ceilDisc.attributes.normal.array[1], -1);
});

test('HalfHaze renders full-res natively on discrete GPUs and uses bilateral depth matching when active; sun cascade 1 uses 4-tap PCF', () => {
    const runtime = source3D();
    assert.match(runtime, /HalfHaze\s*=\s*\{[\s\S]{0,600}?WEAK_ONLY:\s*true/);
    assert.match(runtime, /smallPick/);
    const lighting = read('runtime/reactor_3d_lighting.js');
    assert.doesNotMatch(lighting, /if \(c > 0\) return texture\(rrSunShadowMap, vec3\(coord\.xy, float\(c\), refZ\)\)/);
});

test('3D Builder Floor tool supports Round circular floor slabs and Spawn Unit uses map picker in Common Events', () => {
    const hotbar = read('editor/src/BuildHotbar.js');
    assert.match(hotbar, /rr-build-fshape/);
    assert.match(hotbar, /rr-build-fdiam/);
    const pbm = read('editor/src/PieceBuilderManager.js');
    assert.match(pbm, /setFloorShape\(/);
    assert.match(pbm, /piece\.kind = 'cylinder'/);

    const FightCommandEditor = require('../src/event/commands/FightCommandEditor.js');
    const calls = [];
    const origTPE = global.TransferPlayerEditor;
    const origSetup = global.RRBattleSetup;
    global.RRBattleSetup = { pickTile: () => { calls.push('live'); return Promise.resolve({ x: 1, y: 1 }); } };
    global.TransferPlayerEditor = class {
        showMapPicker(opts) {
            calls.push(opts);
            opts.onConfirm({ mapId: 16, x: 35, y: 34 });
        }
    };
    try {
        const ed = new FightCommandEditor(null);
        ed.projectController = { tilemapManager: { currentMapId: 15 } };
        return ed.pickTile(null, { x: 35, y: 34, scope: 'common' }, { map: { id: 15 } }).then(picked => {
            assert.deepEqual(picked, { x: 35, y: 34, mapId: 16 }, 'the map picked comes back with the tile');
            assert.equal(calls.length, 1);
            assert.equal(calls[0].thisMapOnly, false, 'Common Event Spawn Unit opens full map tree picker instead of hiding behind Database');
        });
    } finally {
        if (origTPE === undefined) delete global.TransferPlayerEditor; else global.TransferPlayerEditor = origTPE;
        if (origSetup === undefined) delete global.RRBattleSetup; else global.RRBattleSetup = origSetup;
    }
});
