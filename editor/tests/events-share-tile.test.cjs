/**
 * Several events on one tile. The game keeps a list per tile (Game_Map.eventsXy); the editor lets a tile
 * have more than one, shows the one a click takes with a count, and lists them all in the tile's menu.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(editorRoot, file), 'utf8');
const MapElevation = require(path.join(editorRoot, 'src', 'utils', 'MapElevation.js'));

class Text {
    constructor(options) { this.text = options.text; this.anchor = { set() {} }; }
    destroy() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}
const timers = [];

function manager(events) {
    const EventManager = vm.runInNewContext(`${read('src/EventManager.js')}\nEventManager;`, {
        console: { log() {}, debug() {}, warn() {}, error() {} }, RRMapElevation: MapElevation, PIXI: { Text },
        setTimeout: action => timers.push(action)
    });
    const m = Object.create(EventManager.prototype);
    m.currentMap = { width: 20, height: 12, events: [null, ...events] };
    m.tilemapManager = { TILE_WIDTH: 48, TILE_HEIGHT: 48, container: {} };
    m.labelResolution = () => 1;
    m.selectedEvent = null;
    m.undoStack = []; m.redoStack = []; m.maxUndoSteps = 50;
    m.dragOffset = { x: 0, y: 0 };
    for (const name of ['notifyUndoStateChange', 'notifyEventSelected', 'updateSelectionHighlight', 'updateEditingHighlight', 'updateEventListSelection', 'updateEventSpriteBorder', 'movePreviewWith']) m[name] = () => {};
    m.eventSprites = new Map(events.map(event => {
        const marker = { x: 0, y: 0, visible: true, children: [], addChild(child) { child.parent = this; this.children.push(child); } };
        return [event.id, { x: event.x * 48, y: event.y * 48, _rrMarker: marker }];
    }));
    return m;
}
const at = (id, x, y) => ({ id, x, y, name: `EV00${id}` });
const shown = m => [...m.eventSprites].filter(([, sprite]) => sprite._rrMarker.visible).map(([id, sprite]) => [id, ...sprite._rrMarker.children.map(child => child.text)]);

test('of the events on a tile the selected one answers, else the last', () => {
    const m = manager([at(1, 3, 4), at(2, 3, 4), at(3, 8, 8)]);
    assert.equal(m.getEventAt(3, 4).id, 2);
    m.selectEvent(m.currentMap.events[1]);
    assert.equal(m.getEventAt(3, 4).id, 1);
    m.selectEvent(m.currentMap.events[3]);
    assert.equal(m.getEventAt(3, 4).id, 2);
    assert.equal(m.getEventAt(0, 0), undefined);
    // One standing on the tile comes before a sized one that reaches over it, selected or not.
    MapElevation.setEventSize(m.currentMap, 3, [3, 3]);
    m.currentMap.events[1].x = 9; m.currentMap.events[1].y = 8;
    assert.equal(m.getEventAt(9, 8).id, 1);
    assert.equal(m.getEventAt(7, 8).id, 3);
});

test('a shared tile shows the one a click takes, with how many there are', () => {
    const m = manager([at(1, 3, 4), at(2, 3, 4), at(3, 8, 8)]);
    m._syncSharedTiles();
    assert.deepEqual(shown(m), [[2, '×2'], [3]]);
    m.selectEvent(m.currentMap.events[1]);
    assert.deepEqual(shown(m), [[1, '×2'], [3]]);
    m._syncSharedTiles();
    assert.deepEqual(shown(m), [[1, '×2'], [3]], 'the count is written once');
});

test('a drag goes onto a tile with an event and off it again', () => {
    const m = manager([at(1, 3, 4), at(2, 8, 8)]);
    const pointer = (x, y) => ({ data: { getLocalPosition: () => ({ x: x * 48, y: y * 48 }) } });
    m.selectEvent(m.currentMap.events[1]);
    m.startDragging(m.currentMap.events[1], pointer(3, 4));
    m.updateDrag(pointer(8, 8));
    assert.deepEqual([m.currentMap.events[1].x, m.currentMap.events[1].y], [8, 8]);
    assert.deepEqual(shown(m), [[1, '×2']]);
    m.updateDrag(pointer(9, 8));
    assert.deepEqual(shown(m), [[1], [2]], 'the one passed over is seen again');
    assert.equal(m.undoStack.length, 1, 'one step for the drag');
});

test('the menu of a shared tile lists its events; picking one selects it and opens the menu on it', () => {
    const m = manager([at(1, 3, 4), at(2, 3, 4), at(3, 8, 8)]);
    assert.equal(m._buildSharedTileSubmenu(5, 6, 8, 8, m.currentMap.events[3]), null, 'a tile with one event has no list');
    const list = m._buildSharedTileSubmenu(5, 6, 3, 4, m.currentMap.events[2]);
    assert.deepEqual(Array.from(list, item => item.label), ['001: EV001', '✓ 002: EV002']);
    const opened = [];
    m.showContextMenu = (...args) => opened.push(args);
    list[0].action();
    assert.equal(m.selectedEvent.id, 1);
    assert.equal(opened.length, 0, 'not before the menu it was picked in has closed');
    timers.splice(0).forEach(run => run());
    assert.deepEqual(opened, [[5, 6, 3, 4, m.currentMap.events[1]]]);
});

test('New Event is offered on a tile that has one', () => {
    const m = manager([at(1, 3, 4)]);
    const edited = [];
    m.editEvent = (event, session) => edited.push([event.id, event.x, event.y, session.isNew]);
    m.createNewEvent(3, 4);
    assert.deepEqual(edited, [[2, 3, 4, true]]);
    assert.match(read('src/EventManager.js'), /eventCtx\.newEvent'\), shortcut: eventAtPos \? '' : 'Enter', action: createEventAction, enabled: true/);
});

test('3D: events in one place answer with the selected one, a floor apart each with its own', () => {
    const MapEditor3D = vm.runInNewContext(`${read('src/MapEditor3D.js')}\nMapEditor3D;`, { console, window: {} });
    const view = Object.create(MapEditor3D.prototype), first = at(1, 3, 4), second = at(2, 3, 4);
    const mesh = (event, y) => ({ userData: { event, box: { position: { y } } } });
    const low = mesh(first, 0.5), same = mesh(second, 0.5);
    let selectedEvent = first;
    view.eventManager = () => ({ selectedEvent });
    view.pickables = [low, same];
    assert.equal(view.sharedMarker(same), low);
    same.userData.box.position.y = 3.5;
    assert.equal(view.sharedMarker(same), same);
    selectedEvent = null;
    assert.equal(view.sharedMarker(low), low);
});

test('the game runs every event of a tile', () => {
    const source = fs.readFileSync(path.join(editorRoot, '..', 'runtime', 'reactor_objects_map.js'), 'utf8');
    const body = /Game_Map\.prototype\.eventsXy = function\(x, y\) \{[\s\S]*?\n\};/.exec(source)[0];
    const Game_Map = vm.runInNewContext(`function Game_Map() {}\n${body}\nGame_Map;`);
    const map = new Game_Map(), event = (id, x, y) => ({ id, pos: (a, b) => a === x && b === y });
    map.events = () => [event(1, 3, 4), event(2, 3, 4), event(3, 8, 8)];
    assert.deepEqual(map.eventsXy(3, 4).map(found => found.id), [1, 2]);
});
