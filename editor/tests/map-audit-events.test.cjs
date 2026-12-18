'use strict';
// The map audit's findings on events, lights and the 3D view's reading of the map (2026-12-03).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { motorcycle, event } = require('./helpers/vehicles-board-world.cjs');
const { runtimeRoot } = require('./helpers/runtime-source.cjs');
const R = require(path.join(runtimeRoot, 'reactor_3d.js'));
const EventManager = require('../src/EventManager.js');
const MapEditor3D = require('../src/MapEditor3D.js');
const LightingManager = require('../src/LightingManager.js');
const MapLights = require('../src/utils/MapLights.js');
const TileTransforms = require('../src/utils/TileTransforms.js');
const setup = require('../src/event/VehicleSetup.js');

const src = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));
const types = () => [null, motorcycle({ classId: 1, startMapId: 1, startX: 10, startY: 10, startDirection: 6, sheet: { characterName: 'Vehicle', characterIndex: 0 } })];

/** Globals set for one test and put back after it. */
function withGlobals(values, run) {
    const previous = {};
    for (const key of Object.keys(values)) { previous[key] = global[key]; global[key] = values[key]; }
    const restore = () => { for (const key of Object.keys(previous)) { if (previous[key] === undefined) delete global[key]; else global[key] = previous[key]; } };
    let result;
    try { result = run(); } catch (error) { restore(); throw error; }
    if (result && typeof result.then === 'function') return result.finally(restore);
    restore();
    return result;
}

/** An Event Manager on a map, with its drawing stubbed out. */
function managerOn(map) {
    const manager = Object.create(EventManager.prototype);
    manager.currentMap = map;
    manager.undoStack = []; manager.redoStack = []; manager.maxUndoSteps = 50;
    manager.notifyUndoStateChange = () => {};
    manager.renderEvents = () => {}; manager.renderEventPreviews = () => {}; manager.selectEvent = () => {};
    manager._restoreEventSelection = () => {};
    manager.projectController = {};
    return manager;
}

/** A stand-in element: keeps its children and listeners, answers any selector with another of itself. */
function element() {
    const found = {};
    return {
        style: {}, children: [], listeners: {}, classList: { add() {}, remove() {} },
        append(...nodes) { this.children.push(...nodes); }, appendChild(node) { this.children.push(node); return node; },
        replaceChildren(...nodes) { this.children = nodes; },
        addEventListener(type, handler) { this.listeners[type] = handler; },
        querySelector(selector) { return found[selector] || (found[selector] = element()); },
        remove() { this.removed = true; },
        set innerHTML(value) { this._html = value; }, get innerHTML() { return this._html || ''; }
    };
}

test('the 3D context menu on a Database vehicle opens its Database entry and never the event menu', () => {
    const map = { id: 1, width: 40, height: 30, events: [null] }, catalog = types(), opened = [];
    const listeners = {};
    return withGlobals({
        window: { addEventListener() {}, reactor: { databaseManager: { data: { vehicles: catalog } }, openDatabase: type => opened.push(type),
            databaseEditorUI: { navigateToDatabaseEntry: (type, id) => opened.push([type, id]) } } },
        Reactor3D: R, EventManager, RRVehicles: setup
    }, () => {
        const picked = EventManager.startingVehicles(map)[0], view = Object.create(MapEditor3D.prototype);
        assert.ok(picked && picked._rrDatabaseVehicle);
        view.inputSurface = { addEventListener: (type, handler) => { listeners[type] = handler; } };
        view.installFlyKeys = () => {};
        view.attachInput();
        view.canSelectEvents = () => true; view.canEditPieces = () => false; view.canEditProps = () => false;
        view.eventAt = () => ({ userData: { event: picked } }); view.select = () => picked;
        view.onEventContextMenu = () => assert.fail('a vehicle placement gets no event menu (its Copy and Delete would act on a made-up event)');
        view.onMapContextMenu = () => assert.fail('nor the empty tile menu');
        listeners.contextmenu({ preventDefault() {}, clientX: 5, clientY: 5 });
        assert.deepEqual(opened, ['vehicles', ['vehicles', 1]]);
        // An ordinary event still gets its menu.
        const plain = { id: 3, x: 2, y: 2 }, menus = [];
        view.eventAt = () => ({ userData: { event: plain } }); view.select = () => plain;
        view.onEventContextMenu = (event, x, y) => menus.push([event.id, x, y]);
        listeners.contextmenu({ preventDefault() {}, clientX: 7, clientY: 8 });
        assert.deepEqual(menus, [[3, 7, 8]]);
    });
});

test('a Transfer quick event has no graphic and is stepped on even when a chest sheet exists; Treasure keeps its chest', () => {
    const sheets = ['Actor1', '!Chest', '!Door1'];
    return withGlobals({ RRAssetFiles: { listImageReferences: () => sheets, basename: name => name } }, () => {
        const manager = managerOn({ id: 1, width: 20, height: 15, events: [null] });
        manager.projectController = { currentProject: { path: '/project' } };
        assert.deepEqual(manager.quickEventAssetDefaults('transfer'), {});
        assert.deepEqual(manager.quickEventAssetDefaults('inn'), {}, "an inn's keeper is the author's pick, not a chest");
        const made = manager.buildQuickEvent('transfer', 3, 4, { ...manager.quickEventAssetDefaults('transfer'), destination: { mapId: 2, x: 1, y: 1 } });
        assert.equal(made.pages[0].image.characterName, '');
        assert.equal(made.pages[0].priorityType, 0, 'below characters');
        assert.equal(made.pages[0].trigger, 1, 'Player Touch');
        assert.equal(manager.quickEventAssetDefaults('treasure').characterName, '!Chest');
        assert.equal(manager.quickEventAssetDefaults('door').characterName, '!Door1');
        const chest = manager.buildQuickEvent('treasure', 5, 5, { ...manager.quickEventAssetDefaults('treasure'), rewardKind: 'gold', amount: 10 });
        assert.equal(chest.pages[0].image.characterName, '!Chest');
        assert.equal(chest.pages[0].priorityType, 1);
        assert.equal(chest.pages[0].trigger, 0);
    });
});

test('a new event on a number with leftover sidecar data starts clean, in its own undo step', () => {
    const map = { id: 1, width: 20, height: 15, events: [null], reactor3d: { version: 1, mode: '3d',
        events: { 1: { 0: { name: 'Barrel' } }, 2: { 0: { name: 'Crate' } } }, eventZ: { 1: 2.5 }, eventSize: { 1: [2, 2] }, eventPreviews: { 1: 0 } } };
    const modal = element(), content = element();
    let options = null;
    return withGlobals({ document: { getElementById: id => (id === 'event-editor-modal' ? modal : id === 'event-editor-content' ? content : null) },
        RRMapElevation: require('../src/utils/MapElevation.js') }, () => {
        const manager = managerOn(map);
        manager.eventEditor = { isOpen: () => false, showEventEditor: (host, event, given) => { options = given; } };
        manager.updateEditingHighlight = () => {};
        const draft = { id: 1, name: 'EV001', note: '', pages: [{}], x: 4, y: 4 };
        manager.editEvent(draft, { isNew: true, map });
        assert.equal(options.onCommit(draft, copy(draft), {}), true);
        assert.equal(map.events[1], draft);
        assert.equal(map.reactor3d.events[1], undefined, 'the model the last event 1 wore is gone');
        assert.deepEqual(map.reactor3d.events[2], { 0: { name: 'Crate' } }, "another event's is kept");
        assert.equal(map.reactor3d.eventZ, undefined);
        assert.equal(map.reactor3d.eventPreviews, undefined);
        assert.equal(map.reactor3d.eventSize?.[1], undefined);
        assert.equal(manager.undoStack.length, 1, 'one step: making the event');
        manager.undo();
        assert.equal(map.events[1] ?? null, null);
        assert.deepEqual(map.reactor3d.events[1], { 0: { name: 'Barrel' } }, 'undo puts the map back as it was, leftovers and all');
        assert.equal(map.reactor3d.eventZ[1], 2.5);
    });
});

test('deleting an event detaches its light where it stood, and undo restores the link', () => {
    const carried = { id: 'light1', type: 'point', x: 0.25, y: -1, height: 1, attach: { event: 2 } };
    const other = { id: 'light2', type: 'point', x: 0, y: 0, height: 1, attach: { event: 1 } };
    const map = { id: 1, width: 20, height: 15, events: [null, event(1, 3, 3), event(2, 6, 8)], reactor3d: { version: 1, lights: [carried, other] } };
    const manager = managerOn(map);
    manager.deleteEvent(map.events[2]);
    assert.equal(map.events[2], null);
    assert.equal(carried.attach, null, 'the next event numbered 2 does not glow');
    assert.deepEqual([carried.x, carried.y], [6.75, 7.5], 'it stays where its carrier held it');
    assert.deepEqual(other.attach, { event: 1 });
    assert.equal(manager.undoStack.length, 1, 'no step of its own');
    manager.undo();
    assert.equal(map.events[2].id, 2);
    assert.deepEqual(map.reactor3d.lights[0].attach, { event: 2 });
    assert.deepEqual([map.reactor3d.lights[0].x, map.reactor3d.lights[0].y], [0.25, -1]);
    manager.redo();
    assert.equal(map.reactor3d.lights[0].attach, null);
    assert.deepEqual([map.reactor3d.lights[0].x, map.reactor3d.lights[0].y], [6.75, 7.5]);
    manager.undo();
    // A cut pasted back on its map keeps its number, and its light.
    return withGlobals({ window: undefined }, async () => {
        manager.cutEvent(map.events[2]);
        assert.equal(map.reactor3d.lights[0].attach, null);
        manager.selectedTileX = 10; manager.selectedTileY = 10;
        await manager.pasteEvent(10, 10);
        assert.equal(map.events[2].x, 10);
        assert.deepEqual(map.reactor3d.lights[0].attach, { event: 2 });
        assert.deepEqual([map.reactor3d.lights[0].x, map.reactor3d.lights[0].y], [0.25, -1]);
        manager.undo();
        assert.equal(map.reactor3d.lights[0].attach, null, 'undoing the paste lets go again');
    });
});

test('an event-move undo leaves a vehicle start changed since untouched and writes no vehicles file; a vehicle-drag undo restores it', async () => {
    const catalog = types(), map = { id: 1, width: 40, height: 30, events: [null, event(1, 14, 10)] }, writes = [];
    const database = { data: { vehicles: catalog }, saveJSON: async (dir, file, data) => writes.push([file, copy(data)]) };
    await withGlobals({ window: { reactor: { databaseManager: database, projectController: { currentProject: { path: '/project' } } } },
        Reactor3D: R, EventManager, RRVehicles: setup }, async () => {
        const manager = managerOn(map);
        // An event is moved (one undo step), then the vehicle's start is changed in the Database.
        manager.saveState();
        map.events[1].x = 15;
        catalog[1].startX = 22; catalog[1].startY = 7;
        manager.undo(); await new Promise(resolve => setImmediate(resolve));
        assert.equal(map.events[1].x, 14, 'the event is back');
        assert.deepEqual([catalog[1].startX, catalog[1].startY], [22, 7], 'the Database start is not reverted');
        assert.equal(writes.length, 0, 'and no vehicles file is written');
        manager.redo(); await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual([catalog[1].startX, catalog[1].startY], [22, 7]);
        assert.equal(writes.length, 0);
        // A drag of the placement on the map is the step that puts it back.
        const placed = EventManager.startingVehicles(map)[0];
        manager.saveState();
        assert.equal(manager.moveVehicleStart(placed, 30, 12), true);
        manager.undo(); await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual([catalog[1].startX, catalog[1].startY], [22, 7]);
        assert.equal(writes.at(-1)[1][1].startX, 22, 'saved');
        manager.redo(); await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual([catalog[1].startX, catalog[1].startY], [30, 12]);
        // Moved to another map in the Database since: the step leaves it there.
        catalog[1].startMapId = 2; catalog[1].startX = 3;
        manager.undo(); await new Promise(resolve => setImmediate(resolve));
        assert.equal(catalog[1].startX, 3);
    });
});

test('a quick event made in the 3D view on a raised floor stands on it', () => {
    const map = { id: 1, width: 20, height: 15, events: [null] }, stood = [];
    const body = element();
    const pick = { x: 4, y: 5, height: 2.5 }, view = { lastPick: pick };
    return withGlobals({ document: { createElement: () => element(), body },
        window: { RRBattleSetup: { standEvent: (manager, made, tile) => { stood.push([made.id, made.x, made.y, tile]); return 2.5; } } } }, () => {
        const manager = managerOn(map);
        manager.projectController = { mapEditor3D: view };
        manager.databaseManager = { getSystem: () => ({ currencyUnit: 'G' }) };
        manager.getEventAt = () => null;
        manager.showQuickEventDialog('transfer', 4, 5);
        const dialog = body.children[0].children[0];
        // The pointer moves on before Create is pressed: the event stands where it was asked for.
        view.lastPick = { x: 9, y: 9, height: 0 };
        dialog.querySelector('.quick-event-create').listeners.click();
        assert.equal(map.events[1].name, 'Transfer');
        assert.deepEqual(stood, [[1, 4, 5, pick]]);
        assert.equal(body.children[0].removed, true, 'the dialog closes');
    });
});

test("the 2D preview's lift follows the game's rule: none for an object sheet, else the project's own or 6", () => {
    const shift = EventManager.characterShiftY;
    assert.equal(shift('Actor1', {}), 6);
    assert.equal(shift('$BigMonster', {}), 6, 'a single-character sheet is no object');
    assert.equal(shift('!Door1', {}), 0);
    assert.equal(shift('$!Gate', {}), 0, 'the "!" may follow the "$"');
    assert.equal(shift('!$Gate', {}), 0);
    assert.equal(shift('Imported/!Chest', {}), 0, "a folder is not part of the sheet's name");
    assert.equal(shift('Actor1', { rrCharacterShiftY: 4 }), 4, 'an imported VX game keeps its 4');
    assert.equal(shift('Actor1', { rrCharacterShiftY: 0 }), 0);
    assert.equal(shift('!Door1', { rrCharacterShiftY: 4 }), 0);
    assert.equal(shift('Actor1', null), 6);
    // The game's own rule, called: the same answers.
    const managers = fs.readFileSync(path.join(runtimeRoot, 'reactor_managers.js'), 'utf8');
    const rule = managers.match(/ImageManager\.isObjectCharacter = function\(filename\) \{[\s\S]*?\n\};/)[0];
    const game = vm.runInNewContext(`const ImageManager = {}; const Utils = { extractFileName: name => name.split('/').pop() };\n${rule}\nImageManager;`);
    for (const name of ['Actor1', '$BigMonster', '!Door1', '$!Gate', '!$Gate', 'Imported/!Chest']) {
        assert.equal(shift(name, {}) === 0, !!game.isObjectCharacter(name), name);
    }
    assert.match(src('EventManager.js'), /const shift = EventManager\.characterShiftY\(image\.characterName, window\.reactor\?\.databaseManager\?\.data\?\.system\);/);
});

test('the search hears map and event changes: its listeners are on the document, where they are dispatched', () => {
    const heard = { document: {}, window: {} }, invalidated = [];
    const windowStub = { addEventListener: (type, handler) => { heard.window[type] = handler; }, reactor: { eventManager: { currentMap: { id: 7 } } } };
    const documentStub = { readyState: 'complete', getElementById: () => null, addEventListener: (type, handler) => { heard.document[type] = handler; } };
    vm.runInNewContext(src('GlobalSearch.js'), { window: windowStub, document: documentStub, console, setTimeout });
    const search = windowStub.rrGlobalSearch;
    assert.ok(search, 'installed');
    search.index.invalidate = key => invalidated.push(key);
    for (const name of ['rr-events-changed', 'rr-map-edited']) {
        assert.equal(typeof heard.document[name], 'function', name);
        assert.equal(heard.window[name], undefined, name + ' does not bubble to the window');
        heard.document[name]({});
    }
    assert.deepEqual(invalidated, ['map:7', 'map:7']);
});

test('event numbers stop below 10000, where the placed models begin', () => {
    const map = { id: 1, width: 20, height: 15, events: [null] };
    for (let id = 1; id < 9999; id++) map.events[id] = { id, x: 0, y: 0, pages: [] };
    const alerts = [];
    return withGlobals({ RRDialog: { alert: text => alerts.push(text) } }, () => {
        const manager = managerOn(map);
        manager.getEventAt = () => null;
        assert.equal(manager.getNextEventId(), 9999);
        map.events[9999] = { id: 9999, x: 0, y: 0, pages: [] };
        assert.equal(manager.getNextEventId(), 0, 'none left: 10000 is a placed model');
        manager.editEvent = () => assert.fail('no event window opens');
        assert.equal(manager.createNewEvent(5, 5), null);
        const quick = manager.buildQuickEvent('inn', 6, 6, {});
        assert.equal(manager.commitQuickEvent(quick), false);
        assert.equal(map.events.length, 10000);
        assert.equal(map.events[0], null);
        assert.equal(alerts.length, 2, 'and the author is told');
    });
});

test('a preview-page choice is an undo step', () => {
    const map = { id: 1, width: 20, height: 15, events: [null, event(1, 3, 3)] };
    const manager = managerOn(map);
    assert.equal(manager.setEventPreview(map.events[1], 0), true);
    assert.equal(map.reactor3d.eventPreviews[1], 0);
    assert.equal(manager.undoStack.length, 1);
    manager.setEventPreview(map.events[1], 0);
    assert.equal(manager.undoStack.length, 1, 'choosing what is already shown adds none');
    manager.undo();
    assert.equal(map.reactor3d?.eventPreviews, undefined);
    manager.redo();
    assert.equal(map.reactor3d.eventPreviews[1], 0);
    manager.setEventPreview(map.events[1], null);
    assert.equal(map.reactor3d.eventPreviews, undefined);
    manager.undo();
    assert.equal(map.reactor3d.eventPreviews[1], 0);
});

test("a new light never reuses a deleted light's id, and a rename rewrites the map's light commands in its undo step", () => {
    const map = { id: 1, width: 20, height: 15, events: [null] };
    assert.deepEqual([MapLights.add(map, {}).id, MapLights.add(map, {}).id, MapLights.add(map, {}).id], ['light1', 'light2', 'light3']);
    MapLights.remove(map, 'light3');
    assert.equal(MapLights.add(map, {}).id, 'light4', 'not light3 again');
    MapLights.remove(map, 'light1');
    assert.equal(MapLights.add(map, {}).id, 'light5', 'nor a gap lower down');
    // The last light removed: the number is still kept, in plain data the file holds.
    for (const light of MapLights.list(map).slice()) MapLights.remove(map, light.id);
    assert.equal(map.reactor3d.lightSerial, 5);
    assert.equal(copy(map.reactor3d).lightSerial, 5);
    assert.equal(MapLights.add(map, {}).id, 'light6');
    // A file from before the counter: numbered past the highest present.
    const old = { id: 2, width: 5, height: 5, reactor3d: { version: 1, lights: [{ id: 'light1' }, { id: 'lamp' }, { id: 'light7' }] } };
    assert.equal(MapLights.add(old, {}).id, 'light8');
    assert.equal(MapLights.duplicate(old, 'lamp').id, 'light9');

    // Rename: Switch Light and Transform Light commands that name the id follow it.
    const command = (name, target) => ({ code: 357, indent: 0, parameters: ['RPGReactor', name, name, { target, state: 'on' }] });
    const list = [command('LightSwitch', 'light6'), command('TransformLight', 'light6'), command('LightSwitch', '#light6'), command('LightSwitch', 'light60'),
        { code: 357, indent: 0, parameters: ['Other', 'LightSwitch', '', { target: 'light6' }] }, command('AmbientLight', 'light6')];
    map.events = [null, { id: 1, x: 0, y: 0, pages: [{ list }] }];
    const targets = () => list.map(entry => entry.parameters[3].target);
    return withGlobals({ RRMapLights: MapLights }, () => {
        const tool = Object.create(LightingManager.prototype);
        tool.projectController = { tilemapManager: { currentMap: map } };
        tool._undo = []; tool._redo = []; tool.selectedId = 'light6';
        tool._changed = () => {}; tool.syncHistoryButtons = () => {}; tool._end3DDrag = () => {}; tool._flashStatus = () => {};
        tool._renameSelected({ value: 'porch', classList: { add() {} } });
        assert.equal(tool.selectedId, 'porch');
        assert.ok(MapLights.get(map, 'porch'));
        assert.deepEqual(targets(), ['porch', 'porch', '#light6', 'light60', 'light6', 'light6'], 'a tag, another id, another plugin and the ambient command are left');
        assert.equal(tool._undo.length, 1, 'one step');
        tool.undo();
        assert.ok(MapLights.get(map, 'light6'));
        assert.deepEqual(targets(), ['light6', 'light6', '#light6', 'light60', 'light6', 'light6']);
        tool.redo();
        assert.ok(MapLights.get(map, 'porch'));
        assert.deepEqual(targets().slice(0, 2), ['porch', 'porch']);
        tool.undo();
        assert.deepEqual(targets().slice(0, 2), ['light6', 'light6']);
        // The renamed light's old number is not handed on either.
        tool.redo();
        assert.equal(MapLights.add(map, {}).id, 'light7');
        // A plain step still travels as before.
        tool.selectedId = 'light7';
        tool.removeSelected();
        tool.undo();
        assert.ok(MapLights.get(map, 'light7'));
    });
});

test('the "reload lights" notice does not show for an unsaved map with fewer lights than the file', () => {
    const lights = [{ id: 'light1' }, { id: 'light2' }, { id: 'light3' }];
    const map = { id: 1, width: 5, height: 5, reactor3d: { version: 1, lights: copy(lights) } };
    return withGlobals({ RRMapLights: MapLights }, () => {
        const tilemap = { currentMap: map, savedSidecarState: JSON.stringify(map.reactor3d) };
        const tool = Object.create(LightingManager.prototype);
        tool.projectController = { tilemapManager: tilemap };
        tool._noticeHost = element();
        tool._el = () => element();
        tool._k = key => key;
        tool._diskLights = () => ({ lights: copy(lights), lighting: null });
        // A light deleted here and not saved: the file has more, and they are not offered back.
        MapLights.remove(map, 'light3');
        tool._syncDiskNotice();
        assert.equal(tool._noticeHost.style.display, 'none');
        assert.equal(tool._noticeHost.children.length, 0);
        // Saved: the file and the session agree.
        tilemap.savedSidecarState = JSON.stringify(map.reactor3d);
        tool._diskLights = () => ({ lights: copy(map.reactor3d.lights), lighting: null });
        tool._syncDiskNotice();
        assert.equal(tool._noticeHost.style.display, 'none');
        // The file gained lights behind a session that has not touched its own: offered, as before.
        tool._diskLights = () => ({ lights: copy(lights), lighting: null });
        tool._syncDiskNotice();
        assert.equal(tool._noticeHost.style.display, 'flex');
        assert.equal(tool._noticeHost.children.length, 2);
    });
});

test('3D Passage honours side-only marks (17 to 30) and turned tiles', () => {
    const TilemapManager = vm.runInNewContext(`${src('TilemapManager.js')}\nTilemapManager;`, { console, RRTileTransforms: TileTransforms, window: {} });
    const width = 4, height = 2, data = new Array(width * height * 6).fill(0);
    const tile = 20, flags = [];
    flags[tile] = 4; // blocks its right side
    assert.equal(TileTransforms.canTransform(tile), true);
    for (let x = 0; x < width; x++) data[(0 * height + 0) * width + x] = tile;
    const map = { id: 1, tilesetId: 1, width, height, data, rrPassage: { '2,0': 17 + 8, '3,0': 2, '0,1': 1 },
        rrTileFlips: { [TileTransforms.key(1, 0, 0)]: TileTransforms.FLIP_H } };
    return withGlobals({ TilemapManager, RRTileTransforms: TileTransforms, Reactor3D: { roomFor: () => null, isMap3D: () => true } }, () => {
        const view = Object.create(MapEditor3D.prototype);
        view.projectController = { tilemapManager: { currentTileset: { flags } } };
        const passage = view.passageTiles(map);
        assert.equal(passage.read(0, 0), 4, 'the tile as drawn blocks its right');
        assert.equal(passage.read(1, 0), 2, 'mirrored, its left');
        assert.equal(passage.read(2, 0), 9, 'a mark of 16 + sides blocks those sides, whatever the tile says');
        assert.equal(passage.read(3, 0), 15);
        assert.equal(passage.read(0, 1), 0, 'marked open');
        assert.equal(passage.read(1, 1), 15, 'no tile');
        // Turning a tile is a change the view redraws for.
        const before = passage.signature;
        map.rrTileFlips = {};
        assert.notEqual(view.passageTiles(map).signature, before);
    });
});

test('the lifted-event height grid starts from the ground the event stands on', () => {
    const map = { id: 1, width: 10, height: 10, events: [null] }, added = [], asked = [];
    class BufferGeometry { setAttribute(name, attribute) { this[name] = attribute; } }
    const THREE = { BufferGeometry, BufferAttribute: class { constructor(array) { this.array = array; } },
        LineSegments: class { constructor(geometry) { this.geometry = geometry; this.userData = {}; } }, LineBasicMaterial: class {} };
    // The tile's painted height is 1; sculpted land and a floor put the ground there at 3.
    const Reactor = { eventZAt: () => 2, elevationAt: () => 1, groundHeightAt: (mapData, x, y) => { asked.push([x, y]); return 3; } };
    return withGlobals({ THREE, Reactor3D: Reactor }, () => {
        const view = Object.create(MapEditor3D.prototype);
        view.currentMap = () => map;
        view.mapScene = { scene: () => ({ add: object => added.push(object) }) };
        view.gridVisible = true;
        view.selected = { userData: { event: { id: 1, x: 4, y: 5 } } };
        view.syncGridLevel();
        assert.deepEqual(asked, [[4.5, 5.5]], "asked at the tile's centre, as the event is placed");
        const points = Array.from(added[0].geometry.position.array);
        assert.ok(Math.abs(points[1] - 5.02) < 1e-5, 'the grid lies at the ground plus the lift');
        const column = points.slice(-6);
        assert.ok(Math.abs(column[1] - 3) < 1e-5, 'and its corner posts start on that ground');
        assert.ok(Math.abs(column[4] - 5.02) < 1e-5);
        // A model: the ground under where it stands, off the grid or not.
        asked.length = 0; added.length = 0;
        view.selected = null; view.selectedPropId = 9;
        view.propsManager = () => ({ prop: () => ({ id: 9, x: 2.25, y: 6.5, z: 1 }) });
        view.syncGridLevel();
        assert.deepEqual(asked, [[2.75, 7]]);
        assert.ok(Math.abs(added[0].geometry.position.array[1] - 4.02) < 1e-5);
    });
});

test('in the 3D view a model that did not load is a marker box that can be picked and deleted', async () => {
    const map = { id: 1, width: 10, height: 10, events: [null] };
    const prop = { id: 4, name: 'Gone', ext: '.glb', file: 'Gone', x: 3, y: 2, z: 0, size: 2, scale: 1.5, direction: 2 };
    class Object3D {
        constructor() { this.children = []; this.userData = {}; this.position = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
            this.scale = { x: 1, y: 1, z: 1, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }; this.rotation = { x: 0, y: 0, z: 0 }; }
        add(child) { this.children.push(child); child.parent = this; }
        remove(child) { this.children = this.children.filter(entry => entry !== child); }
        traverse(visit) { visit(this); for (const child of this.children) child.traverse(visit); }
        updateMatrix() {}
        updateMatrixWorld() {}
    }
    const disposed = [];
    class Geometry { translate(x, y, z) { this.lift = y; } dispose() { disposed.push(this); } }
    const THREE = { Group: Object3D, Mesh: class extends Object3D { constructor(geometry, material) { super(); this.geometry = geometry; this.material = material; } },
        LineSegments: class extends Object3D { constructor(geometry, material) { super(); this.geometry = geometry; this.material = material; } },
        BoxGeometry: Geometry, EdgesGeometry: Geometry, MeshBasicMaterial: class { dispose() {} }, LineBasicMaterial: class { dispose() {} },
        Box3: class { makeEmpty() { this._empty = true; return this; } isEmpty() { return this._empty !== false; } setFromObject(object) { this.of = object; this._empty = false; return this; } } };
    const Reactor = { normalizeModelSpec: spec => (spec && spec.name ? { ...spec } : null), groundHeightAt: () => 1.5 };
    const asked = [];
    await withGlobals({ THREE, Reactor3D: Reactor, window: { RRMapElevation: { props: () => [prop] } }, ModelPropsManager: { specOf: entry => ({ name: entry.name, ext: entry.ext, file: entry.file, size: entry.size, scale: entry.scale }) },
        RREventPreviewModels: { templateFor: async (project, spec) => { asked.push(spec.name); return null; },
            disposeInstance: object => object.traverse(node => node.geometry?.dispose?.()) } }, async () => {
        const view = Object.create(MapEditor3D.prototype);
        const scene = new Object3D();
        view.mapScene = { scene: () => scene };
        view.projectController = { currentProject: { path: '/project' } };
        view.currentMap = () => map;
        view.rebuildIsCurrent = () => true;
        view.requestRender = () => {};
        view.selectPropRings = () => {}; view.disposeEffectPlays = () => {};
        view.buildProps(map, 1);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(asked, ['Gone']);
        const marker = view.propObject(4);
        assert.ok(marker, 'something stands for the model');
        assert.equal(marker.userData.missingModel, true);
        assert.equal(marker.children[0].userData.propId, 4, 'every part of it names the prop, as a loaded model does');
        assert.deepEqual([marker.position.x, marker.position.y, marker.position.z], [3.5, 1.5, 2.5], "on the ground at the prop's place");
        assert.deepEqual([marker.scale.x, marker.scale.y, marker.scale.z], [3, 3, 3], 'the size its footprint has: size times scale');
        assert.equal(marker.geometry.lift, 0.5, 'standing on the ground, not sunk in it');
        assert.ok(marker.userData.pickBox && marker.userData.pickBox.of === marker, 'the Models tool can pick it (propAt tests this box)');
        assert.equal(marker.userData.propIdentity, MapEditor3D.propIdentity(prop), 'and a move re-poses it in place');
        // Deleted: the next build leaves nothing of it.
        view.disposeProps();
        assert.equal(view.propGroup, null);
        assert.ok(disposed.length >= 1);
    });
});
