'use strict';
// VisuStella's Events and Movement Core keeps the list of the map's events on the map, so a save wrote every event
// twice. The list is emptied, by the plugin's own method, as the save is collected; the plugin makes it again.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_managers.js'), 'utf8');
const between = (from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} is in reactor_managers.js`);
    return source.slice(start, end);
};

/** DataManager.saveGame over a stand-in map; `written` holds the text of each save. */
function load({ plugin = true, info } = {}) {
    const written = [];
    const map = { _events: [null, { id: 1 }, { id: 2 }] };
    if (plugin) {
        map.events = function() { return this._eventCache || (this._eventCache = this._events.filter(event => !!event)); };
        map.clearEventCache = function() { this._eventCache = undefined; };
    }
    const DataManager = {
        _globalInfo: [],
        makeSaveContents: () => ({ map }),
        makeSavefileInfo: () => (info ? info(map) : {}),
        saveGlobalInfo: () => Promise.resolve()
    };
    const StorageManager = { saveObject: (name, contents) => { written.push(JSON.stringify(contents)); return Promise.resolve(); } };
    vm.runInNewContext(between('DataManager.saveGame = function', 'DataManager.loadGame = function')
        + between('DataManager.makeSavename = function', 'DataManager.selectSavefileForNewGame'),
        { DataManager, StorageManager, console, Promise, Array, String });
    DataManager.makeSavename = id => 'file' + id;
    return { DataManager, map, written };
}

test('a save holds each event of the map once, and the game goes on with the same events', async () => {
    const { DataManager, map, written } = load();
    const events = [...map.events()];
    await DataManager.saveGame(1);
    assert.deepEqual(JSON.parse(written[0]), { map: { _events: [null, { id: 1 }, { id: 2 }] } });
    assert.deepEqual(map.events(), events);
    assert.ok(map.events().every((event, i) => event === events[i]), 'the very same events, not copies');
});

test('the list filled again by a plugin\'s save info is left out too', async () => {
    const { DataManager, written } = load({ info: map => ({ events: map.events().length }) });
    await DataManager.saveGame(1);
    assert.equal('_eventCache' in JSON.parse(written[0]).map, false);
});

test('switched off, without the plugin, or with a list of another make, a save is as it was', async () => {
    const off = load();
    off.DataManager.SAVE_EVENTS_ONCE = false;
    off.map.events();
    await off.DataManager.saveGame(1);
    assert.equal(JSON.parse(off.written[0]).map._eventCache.length, 2);

    const plain = load({ plugin: false });
    await plain.DataManager.saveGame(1);
    assert.deepEqual(JSON.parse(plain.written[0]), { map: { _events: [null, { id: 1 }, { id: 2 }] } });

    const other = load({ plugin: false });
    other.map._eventCache = [1];
    await other.DataManager.saveGame(1);
    assert.deepEqual(JSON.parse(other.written[0]).map._eventCache, [1], 'no method to empty it, so it is kept');
});
