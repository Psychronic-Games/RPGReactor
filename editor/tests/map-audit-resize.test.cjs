// The map audit's resize, delete and Map Properties fixes (2026-12-03): what a resize moves and drops besides
// tiles and events, what deleting a map leaves in the others, and what Map Properties OK keeps.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const src = file => path.join(root, 'editor', 'src', file);
const R = require(path.join(root, 'runtime/reactor_3d.js'));
const E = require(src('utils/MapElevation.js'));
const G = require(src('utils/MapGround.js'));
const F = require(src('utils/MapFoliage.js'));
const S = require(src('utils/Structure2D.js'));
const plain = value => JSON.parse(JSON.stringify(value));
const controllerSource = fs.readFileSync(src('ProjectController.js'), 'utf8');

function edges() {
    const context = { console, Reactor3D: R, RRMapElevation: E, document: { readyState: 'complete', getElementById: () => null }, module: { exports: {} } };
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(src('utils/MapEdges.js'), 'utf8'), context);
    return context.RRMapEdges;
}

/** A ProjectController with the editor's globals a resize reads; `extra` adds or replaces some. */
function controller(extra = {}) {
    const asked = [];
    const store = new Map();
    const context = Object.assign({
        console, process, require, nw: {},
        RRMapElevation: E, RRStructure2D: S,
        Structure2DWorkshop: { planOfFrom: db => file => ((db?.data?.structures || []).find(e => e && e.file === file) || {}).plan || null },
        RRDialog: { confirm: async (message, options) => { asked.push({ message, options }); return true; }, alert: async () => {} },
        localStorage: { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, String(value)) }
    }, extra);
    const ProjectController = vm.runInNewContext(`${controllerSource}\nProjectController;`, context);
    const instance = Object.create(ProjectController.prototype);
    instance.getSelectedMapResizeAnchor = () => instance.anchor || 'top-left';
    return { instance, ProjectController, asked, store };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rr-map-audit-'));

test('a resize with an offset moves placed 2D structures, placed pictures and their passability, and drops what is outside (T4)', async () => {
    const { instance } = controller();
    const plan = S.normalize({ name: 'Hut', size: [2, 2], layers: [], baked: { below: 'structures/Hut-a-below', over: 'structures/Hut-a-over', cells: { '0,0': 2, '1,1': 1 } } });
    instance.databaseManager = { data: { structures: [{ file: 'Hut.json', plan }] } };
    const map = { id: 3, width: 4, height: 4, data: new Array(4 * 4 * 6).fill(0), events: [null],
        rrStructures2D: [{ id: 1, file: 'Hut.json', at: [0, 0] }, { id: 2, file: 'Hut.json', at: [2, 2] }],
        rrImageLayers: [{ name: 'Sign', layer: 'over', fit: 'place', at: [1, 0] }, { name: 'Fog', layer: 'over', fit: 'fill' }] };
    S.apply(map, file => (file === 'Hut.json' ? plan : null));
    assert.deepEqual(plain(map.rrPassage), { '0,0': 2, '1,1': 1, '2,2': 2, '3,3': 1 });
    // 4x4 to 3x3 about the bottom right corner: everything moves one tile up and left.
    instance.anchor = 'bottom-right';
    const mapData = Object.assign({}, map, { width: 3, height: 3 });
    assert.equal(await instance.applyMapResize(mapData, map, 3, 3), true);
    assert.deepEqual(plain(mapData.rrStructures2D), [{ id: 1, file: 'Hut.json', at: [-1, -1] }, { id: 2, file: 'Hut.json', at: [1, 1] }],
        'a structure still partly on the map stays, at its moved tile');
    assert.deepEqual(plain(mapData.rrPassage), { '0,0': 1, '1,1': 2, '2,2': 1 }, 'cells move with the tiles; the one off the map goes');
    const layers = plain(mapData.rrImageLayers);
    assert.deepEqual(layers.find(layer => layer.name === 'Sign').at, [0, -1], 'the author\'s own placed picture moves too');
    assert.equal(layers.find(layer => layer.name === 'Fog').at, undefined);
    assert.deepEqual(layers.filter(layer => layer.structure2d === 2).map(layer => layer.at), [[1, 1], [1, 1]]);

    // A structure left wholly outside goes, with its pictures and cells; with no plan at hand the stored ones are moved as they are.
    const bare = controller().instance;
    const other = { id: 3, width: 2, height: 2, rrStructures2D: [{ id: 1, file: 'Gone.json', at: [0, 0] }, { id: 2, file: 'Gone.json', at: [3, 3] }],
        rrImageLayers: [{ name: 'a', fit: 'place', at: [0, 0], structure2d: 1 }, { name: 'b', fit: 'place', at: [3, 3], structure2d: 2 }],
        rrPassage: { '0,0': 2, '3,3': 2 } };
    assert.equal(bare.resizeMapStructures2D(other, 2, 2, 1, 1), true);
    assert.deepEqual(plain(other.rrStructures2D), [{ id: 1, file: 'Gone.json', at: [1, 1] }]);
    assert.deepEqual(plain(other.rrImageLayers), [{ name: 'a', fit: 'place', at: [1, 1], structure2d: 1 }]);
    assert.deepEqual(plain(other.rrPassage), { '1,1': 2 });
});

test('neighbor shifts, a level\'s place and openings follow the offset, and the linked maps\' way back is rewritten (T5, R6)', () => {
    const Edges = edges();
    const map = { id: 1, width: 12, height: 9, reactor3d: { version: 1, width: 10, height: 8, surround: { style: 'none',
        neighbors: { north: { map: 2, shift: 3 }, west: { map: 3 }, east: 4 },
        levels: { below: { map: 5, gap: 6, x: 2, y: 1, openings: [{ x: 4, y: 4, w: 1, h: 2 }] } } } } };
    assert.equal(E.resizeSidecar(map, 10, 8, 2, 1), true);
    const surround = plain(map.reactor3d.surround);
    assert.deepEqual(surround.neighbors, { north: { map: 2, shift: 5 }, west: { map: 3, shift: 1 }, east: { map: 4, shift: 1 } },
        'north and south run along x, east and west along y');
    assert.deepEqual(surround.levels.below, { map: 5, gap: 6, x: 4, y: 2, openings: [{ x: 6, y: 5, w: 1, h: 2 }] });
    assert.equal(Object.keys(map.reactor3d).includes('_rrFittedTo'), false, 'the fitted mark is not saved');

    const dir = tmp();
    try {
        fs.mkdirSync(path.join(dir, 'data'));
        const file = name => path.join(dir, 'data', name);
        for (const id of ['002', '003', '005']) fs.writeFileSync(file(`Map${id}.json`), '{}');
        // As the maps stood before the resize: each names map 1 back.
        fs.writeFileSync(file('Map002.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { south: { map: 1, shift: -3 } } } }));
        fs.writeFileSync(file('Map003.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { east: { map: 1 } } } }));
        fs.writeFileSync(file('Map005.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', levels: { above: { map: 1, gap: 6, x: -2, y: -1, openings: [{ x: 2, y: 3, w: 1, h: 2 }] } } } }));
        const linked = Array.from(Edges.linkBack(fs, path, dir, map)).sort();
        assert.deepEqual(linked, [2, 3, 5]);
        const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8')).surround;
        assert.deepEqual(read('Map002.r3d.json').neighbors, { south: { map: 1, shift: -5 } });
        assert.deepEqual(read('Map003.r3d.json').neighbors, { east: { map: 1, shift: -1 } });
        assert.deepEqual(read('Map005.r3d.json').levels.above, { map: 1, gap: 6, x: -4, y: -2, openings: [{ x: 2, y: 3, w: 1, h: 2 }] },
            'the opening comes out at the same tile of the map under');
        assert.deepEqual(Array.from(Edges.linkBack(fs, path, dir, map)), [], 'saved again: nothing more to write');
        // A map resized from the tree while another is open is saved with `linkBack`: the same way back is written.
        fs.writeFileSync(file('Map003.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { east: { map: 1 } } } }));
        globalThis.RRMapEdges = Edges;
        try { assert.equal(E.save(fs, path, dir, map, { linkBack: true }), true); } finally { delete globalThis.RRMapEdges; }
        assert.deepEqual(read('Map003.r3d.json').neighbors, { east: { map: 1, shift: -1 } });
        assert.match(controllerSource, /elevation\.save\(fs, path, this\.currentProject\.path, target, \{\s+linkBack: true,/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a changed Shift is mirrored into a neighbor that names this map back, and only then (R6)', () => {
    const Edges = edges();
    const dir = tmp();
    try {
        fs.mkdirSync(path.join(dir, 'data'));
        const file = name => path.join(dir, 'data', name);
        for (const id of ['002', '003']) fs.writeFileSync(file(`Map${id}.json`), '{}');
        fs.writeFileSync(file('Map002.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { south: { map: 1, shift: -3 } } } }));
        fs.writeFileSync(file('Map003.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { west: { map: 9, shift: 2 } } } }));
        const map = { id: 1, width: 10, height: 8, reactor3d: { surround: { style: 'none', neighbors: { north: { map: 2, shift: 7 }, east: { map: 3, shift: 4 } } } } };
        assert.deepEqual(Array.from(Edges.linkBack(fs, path, dir, map)), [2]);
        assert.deepEqual(JSON.parse(fs.readFileSync(file('Map002.r3d.json'), 'utf8')).surround.neighbors, { south: { map: 1, shift: -7 } });
        assert.deepEqual(JSON.parse(fs.readFileSync(file('Map003.r3d.json'), 'utf8')).surround.neighbors, { west: { map: 9, shift: 2 } }, 'another map\'s side is left alone');
        // The Shift taken away again.
        delete map.reactor3d.surround.neighbors.north.shift;
        assert.deepEqual(Array.from(Edges.linkBack(fs, path, dir, map)), [2]);
        assert.deepEqual(JSON.parse(fs.readFileSync(file('Map002.r3d.json'), 'utf8')).surround.neighbors, { south: { map: 1 } });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a resize that drops an event removes what the sidecar kept for it and the light it carried (U3)', async () => {
    const { instance, asked } = controller();
    const map = { id: 4, width: 4, height: 3, data: new Array(4 * 3 * 6).fill(0),
        events: [null, { id: 1, name: 'Sign', x: 0, y: 0, pages: [] }, { id: 2, name: 'Lamp', x: 3, y: 2, pages: [] }],
        reactor3d: { version: 1, width: 4, height: 3,
            events: { 1: { 0: { name: 'Sign.glb' } }, 2: { 0: { name: 'Lamp.glb' } } }, eventZ: { 2: 3 }, eventSize: { 1: [2, 1], 2: [2, 2] },
            eventSizeAuto: { 2: [2, 2, 0, 0] }, eventPreviews: { 2: 'x' },
            lights: [{ id: 1, type: 'point', x: 0, y: 0, attach: { event: 2 } }, { id: 2, type: 'point', x: 0.5, y: 0, attach: { event: 1 } }, { id: 3, type: 'point', x: 1, y: 1 }] } };
    const mapData = Object.assign({}, map, { width: 2, height: 2 });
    assert.equal(await instance.applyMapResize(mapData, map, 2, 2), true);
    assert.equal(asked.length, 1, 'the loss is asked about once');
    assert.equal(mapData.events[2], null);
    const sidecar = plain(mapData.reactor3d);
    assert.deepEqual(sidecar.events, { 1: { 0: { name: 'Sign.glb' } } });
    assert.deepEqual(sidecar.eventSize, { 1: [2, 1] });
    for (const field of ['eventZ', 'eventSizeAuto', 'eventPreviews']) assert.equal(field in sidecar, false, `${field} is gone with its only event`);
    assert.deepEqual(sidecar.lights.map(light => light.id), [2, 3], 'the light the lost event carried is gone; the others stay');
});

test('the resize confirmation names the starting positions a shrink leaves outside the map (U7)', async () => {
    const { instance, asked } = controller();
    instance.databaseManager = { data: {
        system: { startMapId: 7, startX: 3, startY: 2, boat: { startMapId: 7, startX: 0, startY: 0 }, ship: { startMapId: 2, startX: 9, startY: 9 }, airship: { startMapId: 7, startX: 1, startY: 2 } },
        vehicles: [null, { name: 'Cart', startMapId: 7, startX: 3, startY: 0 }] } };
    const map = { id: 7, width: 4, height: 3, data: new Array(4 * 3 * 6).fill(0), events: [null] };
    const analysis = instance.analyzeMapResize(map, 2, 2, 'top-left');
    assert.deepEqual(plain(analysis.startsOutside), [{ name: 'Player', x: 3, y: 2 }, { name: 'Airship', x: 1, y: 2 }, { name: 'Cart', x: 3, y: 0 }]);
    assert.deepEqual(plain(instance.analyzeMapResize(map, 6, 5, 'center').startsOutside), [], 'a larger map leaves none outside');
    // Nothing else is lost: the question is still asked, and the starts stay where they were.
    const mapData = Object.assign({}, map, { width: 2, height: 2 });
    assert.equal(await instance.applyMapResize(mapData, map, 2, 2), true);
    assert.equal(asked.length, 1);
    assert.match(asked[0].message, /Starting positions left outside the map: 3/);
    assert.match(asked[0].message, /- Player \(3, 2\)/);
    assert.doesNotMatch(asked[0].message, /mapResize\.cropWarning|discard/);
    assert.deepEqual([instance.databaseManager.data.system.startX, instance.databaseManager.data.system.startY], [3, 2]);
});

test('deleting a map takes it out of the other maps\' surroundings and out of the 3D-view memory (Q4)', () => {
    const { instance, store } = controller();
    const dir = tmp();
    try {
        fs.mkdirSync(path.join(dir, 'data'));
        const file = name => path.join(dir, 'data', name);
        fs.writeFileSync(file('Map001.r3d.json'), JSON.stringify({ version: 1, lights: [{ x: 1, y: 1 }], surround: { style: 'ocean', neighbors: { north: { map: 2, shift: 3 }, east: { map: 3 } }, levels: { below: { map: 2, gap: 5 } } } }));
        fs.writeFileSync(file('Map003.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { south: 2 } } }));
        fs.writeFileSync(file('Map004.r3d.json'), JSON.stringify({ version: 1, surround: { style: 'none', neighbors: { west: { map: 3 } } } }));
        const untouched = fs.readFileSync(file('Map004.r3d.json'), 'utf8');
        instance.currentProject = { path: dir, maps: [null, { id: 1 }, null, { id: 3 }, { id: 4 }] };
        const open = { id: 1, reactor3d: JSON.parse(fs.readFileSync(file('Map001.r3d.json'), 'utf8')) };
        instance.tilemapManager = { currentMap: open, sidecarState() { return JSON.stringify(this.currentMap.reactor3d); } };
        instance.tilemapManager.savedSidecarState = instance.tilemapManager.sidecarState();
        instance.refreshMap3DView = () => { instance.refreshed = true; };
        store.set(instance.map3DViewMemoryKey(), JSON.stringify({ 1: true, 2: true }));

        assert.deepEqual(Array.from(instance.unlinkDeletedMaps([2])).sort(), [1, 3]);
        const one = JSON.parse(fs.readFileSync(file('Map001.r3d.json'), 'utf8'));
        assert.deepEqual(one.surround, { style: 'ocean', neighbors: { east: { map: 3 } } });
        assert.deepEqual(one.lights, [{ x: 1, y: 1 }]);
        assert.deepEqual(JSON.parse(fs.readFileSync(file('Map003.r3d.json'), 'utf8')).surround, { style: 'none' }, 'a bare id counts');
        assert.equal(fs.readFileSync(file('Map004.r3d.json'), 'utf8'), untouched);
        assert.deepEqual(plain(open.reactor3d.surround), { style: 'ocean', neighbors: { east: { map: 3 } } }, 'the open map in memory too');
        assert.equal(instance.tilemapManager.savedSidecarState, instance.tilemapManager.sidecarState(), 'and it stays saved');
        assert.equal(instance.refreshed, true);
        assert.deepEqual(JSON.parse(store.get(instance.map3DViewMemoryKey())), { 1: true });
        assert.match(controllerSource, /unlinkSync\(sidecarPath\);[\s\S]{0,700}this\.unlinkDeletedMaps\(mapIdsToDelete\)/, 'deleteMap calls it once the files are gone');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('undoing a resize keeps the properties set since; only the resize goes back (Q5)', () => {
    const { instance } = controller();
    const before = { id: 2, name: 'Old', tilesetId: 1, note: '', width: 3, height: 3, data: [1], events: [null, { id: 1, x: 2, y: 2 }], bgmSequence: { enabled: true },
        rrPassage: { '2,2': 2 }, reactor3d: { version: 1, width: 3, height: 3, elevation: [1], room: { height: 4 }, physics: { gravity: 2 } } };
    const now = { id: 2, name: 'New', tilesetId: 5, note: '<3d>', width: 4, height: 4, data: [2], events: [null, { id: 1, x: 3, y: 3 }], autoplayBgm: true, _private: 1,
        reactor3d: { version: 1, width: 4, height: 4, elevation: [2], room: { height: 9, floorTint: '#aabbcc' }, camera: { mode: 'thirdPerson' }, mode: '3d' } };
    const map = plain(instance.resizeStepMap(JSON.stringify(before), now));
    assert.deepEqual([map.name, map.tilesetId, map.note, map.autoplayBgm], ['New', 5, '<3d>', true], 'what Map Properties set stays');
    assert.equal('bgmSequence' in map, false, 'and what it took off stays off');
    assert.equal('_private' in map, false);
    assert.deepEqual([map.width, map.height, map.data, map.events[1].x, map.rrPassage], [3, 3, [1], 2, { '2,2': 2 }], 'the size and what is laid out by it go back');
    assert.deepEqual(map.reactor3d, { version: 1, width: 3, height: 3, elevation: [1], room: { height: 9, floorTint: '#aabbcc' }, camera: { mode: 'thirdPerson' }, mode: '3d' },
        'the sidecar goes back but for the room, camera, physics and mode');
    assert.match(controllerSource, /openMapObject\(this\.resizeStepMap\(target, tilemap\.currentMap\)\)/);
});

test('Get Location Info moves with the content, and troop pages are scanned for transfers (Q7)', () => {
    const { instance } = controller();
    const events = [null, { id: 1, pages: [{ list: [
        { code: 285, parameters: [4, 0, 0, 2, 3] }, { code: 285, parameters: [4, 0, 1, 7, 8] }, { code: 285, parameters: [4, 0, 2, 0, 0] },
        { code: 203, parameters: [0, 0, 1, 1, 0] }, { code: 203, parameters: [0, 1, 5, 6, 0] }] }] }];
    assert.equal(instance.shiftEventLocationCommands(events, 2, 1), 2);
    assert.deepEqual(plain(events[1].pages[0].list.map(command => command.parameters)),
        [[4, 0, 0, 4, 4], [4, 0, 1, 7, 8], [4, 0, 2, 0, 0], [0, 0, 3, 2, 0], [0, 1, 5, 6, 0]], 'only direct designation');

    const dir = tmp();
    try {
        instance.currentProject = { path: dir, maps: [] };
        instance.databaseManager = { data: { commonEvents: [], troops: [null, { id: 1, pages: [{ list: [{ code: 201, parameters: [0, 7, 3, 4, 0, 0] }, { code: 201, parameters: [0, 8, 1, 1, 0, 0] }] }] }] } };
        const report = instance.scanProjectForMapReferences(7);
        assert.equal(report.references.length, 1);
        assert.deepEqual(plain(report.sources), [{ kind: 'troops', count: 1 }]);
        instance.applyMapReferenceOffsets(report.references, 2, 1);
        assert.deepEqual(plain(instance.databaseManager.data.troops[1].pages[0].list[0].parameters), [0, 7, 5, 5, 0, 0]);
        assert.match(instance.describeMapReferenceUpdate(report, 2, 1), /- Troops: 1/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Map Properties OK keeps the floor\'s tint and scale, a hand-written mode and the camera\'s focus (R1, R8, R9)', () => {
    const values = { 'map-3d-room-height': '6', 'map-3d-camera-select': 'thirdPerson' };
    const { instance } = controller({ document: { getElementById: id => (id in values ? { value: values[id] } : null) } });
    const map = { id: 2, width: 3, height: 2, note: '<3d>', reactor3d: { version: 1, mode: '2d', width: 3, height: 2,
        room: { height: 4, floor: 'Stone', floorTint: '#aabbcc', floorScale: 2 }, camera: { mode: 'thirdPerson', focus: 'event', eventId: 3 } } };
    instance.currentEditingMap = map;
    const room = instance.readMap3DForm();
    assert.deepEqual([room.height, room.floor, room.floorTint, room.floorScale], [6, 'Stone', '#aabbcc', 2]);
    instance.saveMap3DSettings(map, room, true, true);
    assert.deepEqual(plain(map.reactor3d.room), { height: 6, floor: 'Stone', walls: '', ceiling: '', sky: '', skyScrollX: 0, skyScrollY: 0, floorTint: '#aabbcc', floorScale: 2 });
    assert.equal(map.reactor3d.mode, '2d', 'a map already 3D keeps the mode its sidecar spells out');
    assert.deepEqual(plain(map.reactor3d.camera), { mode: 'thirdPerson', focus: 'event', eventId: 3 });
    // Ticking 3D on a map that was not 3D brings the sidecar up with it; a missing mode is filled in.
    instance.saveMap3DSettings(map, room, true, false);
    assert.equal(map.reactor3d.mode, '3d');
    delete map.reactor3d.mode;
    instance.saveMap3DSettings(map, room, true, true);
    assert.equal(map.reactor3d.mode, '3d');
});

test('the camera\'s focus and event are read and kept; "auto" is not stored (R9)', () => {
    const map = { id: 1, width: 2, height: 2, reactor3d: { version: 1, camera: { mode: 'fixed', focus: 'event', eventId: 4 } } };
    assert.deepEqual(E.camera(map), { mode: 'fixed', pitch: null, yaw: null, distance: null, fov: null, focus: 'event', eventId: 4 });
    assert.equal(E.setCamera(map, { mode: 'fixed', pitch: '', yaw: '', distance: '', fov: '' }), false, 'the form\'s values change nothing');
    assert.equal(E.setCamera(map, { mode: 'isometric', pitch: '', yaw: '', distance: '', fov: '' }), true);
    assert.deepEqual(map.reactor3d.camera, { mode: 'isometric', focus: 'event', eventId: 4 });
    assert.equal(E.setCamera(map, { mode: 'fixed', focus: 'auto' }), true);
    assert.equal(map.reactor3d.camera, undefined, 'the stock view again');
    assert.deepEqual(E.camera({ reactor3d: { camera: { mode: 'topDown' } } }), { mode: 'topDown', pitch: null, yaw: null, distance: null, fov: null }, 'a camera with no focus reads as before');
});

test('a sidecar recorded at another size is refitted with its ground paint and foliage (R4)', () => {
    // Painted on a 4x3 map: tile 1,1.
    const map = { id: 1, width: 4, height: 3, reactor3d: { version: 1, mode: '3d' } };
    E.ensure(map);
    G.addType(map, { material: 'Grass' });
    G.paint(map, 0, 1.5, 1.5, { radius: 0.5, strength: 1, level: 9 });
    F.paint(map, 'grass', 1.5, 1.5, { radius: 0.5, strength: 1, level: 9 });
    F.addBush(map, { x: 3.5, y: 2.5, size: 1, seed: 1 });
    map.reactor3d.objects = { 0: [0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0] };
    map.reactor3d.props = [{ id: 1, name: 'a', x: 3.5, y: 2.5 }];
    const ground = Array.from(G.levelsOf(map, 0)), grass = Array.from(F.decode(map.reactor3d.foliage.layers[0].density, 12));
    assert.ok(ground[1 * 4 + 1] > 0 && grass[1 * 4 + 1] > 0, 'the fixture paints tile 1,1');
    const cells = (levels, w, h) => { const out = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (levels[y * w + x]) out.push(`${x},${y}:${levels[y * w + x]}`); return out; };
    const groundCells = cells(ground, 4, 3), grassCells = cells(grass, 4, 3);
    // The map made 6x3 outside the editor, the sidecar read back as the file has it.
    const wide = { id: 1, width: 6, height: 3, reactor3d: plain(map.reactor3d) };
    E.ensure(wide);
    assert.deepEqual([wide.reactor3d.width, wide.reactor3d.height, wide.reactor3d.elevation.length], [6, 3, 18]);
    assert.deepEqual(cells(Array.from(G.levelsOf(wide, 0)), 6, 3), groundCells, 'every painted tile is where it was');
    assert.deepEqual(cells(Array.from(F.decode(wide.reactor3d.foliage.layers[0].density, 18)), 6, 3), grassCells);
    assert.equal(wide.reactor3d.objects[0][1 * 6 + 1], 7);
    // Made 2x2: what is past the new edge goes.
    const small = { id: 1, width: 2, height: 2, reactor3d: plain(map.reactor3d) };
    E.ensure(small);
    assert.deepEqual(cells(Array.from(G.levelsOf(small, 0)), 2, 2), groundCells.filter(cell => /^[01],[01]:/.test(cell)));
    assert.equal(small.reactor3d.props, undefined);
    assert.equal(small.reactor3d.foliage.bushes, undefined);

    // A resize made in Map Properties has fitted the sidecar already: `ensure` after it does not fit it again.
    const turned = { id: 1, width: 3, height: 4, reactor3d: plain(map.reactor3d) };
    E.resizeSidecar(turned, 4, 3, 0, 1);
    const after = cells(Array.from(G.levelsOf(turned, 0)), 3, 4);
    E.ensure(turned);
    assert.deepEqual(cells(Array.from(G.levelsOf(turned, 0)), 3, 4), after);
    assert.deepEqual([turned.reactor3d.width, turned.reactor3d.height], [3, 4]);
    assert.equal(turned.reactor3d._rrFittedTo, undefined);
});

test('a sidecar that says only "no ground" or "mode 2d" survives a save (R8)', () => {
    const dir = tmp();
    try {
        fs.mkdirSync(path.join(dir, 'data'));
        const file = id => path.join(dir, 'data', `Map00${id}.r3d.json`);
        const save = map => E.save(fs, path, dir, map);
        assert.equal(save({ id: 1, width: 2, height: 2, reactor3d: { version: 1, mode: '3d', noGround: true } }), true);
        assert.equal(JSON.parse(fs.readFileSync(file(1), 'utf8')).noGround, true);
        assert.equal(save({ id: 2, width: 2, height: 2, note: '<3d>', reactor3d: { version: 1, mode: '2d' } }), true);
        assert.equal(JSON.parse(fs.readFileSync(file(2), 'utf8')).mode, '2d');
        assert.equal(save({ id: 3, width: 2, height: 2, reactor3d: { version: 1, mode: '3d', billboardTilt: 0.5 } }), true);
        assert.equal(JSON.parse(fs.readFileSync(file(3), 'utf8')).billboardTilt, 0.5);
        // A sidecar with nothing to say is still cleared.
        fs.writeFileSync(file(4), '{}');
        assert.equal(save({ id: 4, width: 2, height: 2, reactor3d: { version: 1, mode: '3d' } }), true);
        assert.equal(fs.existsSync(file(4)), false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a tileset save builds the 3D view again (R5)', async () => {
    const { instance } = controller();
    let rebuilt = 0;
    instance.tilemapManager = { currentMap: { id: 1, tilesetId: 2 } };
    instance.databaseManager = { data: { tilesets: [null, null, { id: 2 }] } };
    instance.mapEditor3D = { isEnabled: () => true };
    instance.refreshMap3DView = () => { rebuilt++; };
    assert.equal(await instance.refreshTilesetSurfaces(2), true);
    assert.equal(rebuilt, 1);
    assert.equal(await instance.refreshTilesetSurfaces(9), false, 'another tileset is not this map\'s');
    instance.mapEditor3D = { isEnabled: () => false };
    await instance.refreshTilesetSurfaces(2);
    assert.equal(rebuilt, 1, 'nothing to build while the view is 2D');
});

test('Map Properties lists a tileset or troop that is gone as missing and keeps it (Q8)', () => {
    const options = () => { const list = []; return { options: list, selectedIndex: -1, _value: '',
        appendChild(option) { option.value = String(option.value); list.push(option); },
        set value(v) { this.selectedIndex = list.findIndex(option => option.value === String(v)); },
        get value() { return this.selectedIndex >= 0 ? list[this.selectedIndex].value : ''; } }; };
    const { instance } = controller({ document: { createElement: () => ({ style: {} }) } });
    const select = options();
    select.appendChild({ value: 2, textContent: '0002: Outside' });
    assert.equal(instance.selectTilesetOption(select, 7, true), '7');
    assert.equal(select.options[select.selectedIndex].textContent, '0007: (missing)');
    const fresh = options();
    fresh.appendChild({ value: 2, textContent: '0002: Outside' });
    assert.equal(instance.selectTilesetOption(fresh, 7), '2', 'a new map still falls back to the first tileset');
    assert.match(controllerSource, /selectTilesetOption\(document\.getElementById\('map-tileset-select'\), mapData\.tilesetId \|\| 1, !this\.isCreatingNewMap\)/);
    assert.match(controllerSource, /troopSelect\.value !== String\(encounter\.troopId\)[\s\S]{0,400}\(missing\)/);
});
