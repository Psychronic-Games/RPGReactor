/**
 * Editor-only Folders & Sorting (Database.folders.json sidecar, DatabaseManager
 * persistence/dirty-tracking/pruning, DatabaseSwitchVariableNames, and EventManager
 * per-map event list organization).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const EditorFolders = require('../src/utils/EditorFolders.js');
const { createDocument } = require('./helpers/card-dom.cjs');

test('EditorFolders store CRUD, normalization, renaming, pruning, and grouping/sorting', () => {
    let store = EditorFolders.create();
    assert.equal(EditorFolders.isEmpty(store), true);
    assert.equal(EditorFolders.mapSectionKey(3), 'map:3');
    assert.equal(EditorFolders.mapSectionKey(0), null);

    store = EditorFolders.set(store, 'items', 1, '  Consumables  ');
    store = EditorFolders.set(store, 'items', 2, 'Key Items');
    store = EditorFolders.set(store, 'items', 3, 'Consumables');
    store = EditorFolders.set(store, 'map:1', 5, 'NPCs');
    assert.equal(EditorFolders.isEmpty(store), false);
    assert.equal(EditorFolders.get(store, 'items', 1), 'Consumables');
    assert.deepEqual(EditorFolders.foldersIn(store, 'items'), ['Consumables', 'Key Items']);

    // Rename folder merges/renames cleanly.
    store = EditorFolders.renameFolder(store, 'items', 'Key Items', 'Quest');
    assert.deepEqual(EditorFolders.foldersIn(store, 'items'), ['Consumables', 'Quest']);

    // Prune drops entries above new maximum.
    store = EditorFolders.prune(store, 'items', 2);
    assert.equal(EditorFolders.get(store, 'items', 3), '');
    assert.equal(EditorFolders.get(store, 'items', 1), 'Consumables');

    // Clearing every entry in a section cleans up the empty section.
    store = EditorFolders.setMany(store, 'items', [1, 2], '');
    assert.equal(Object.hasOwn(store.sections, 'items'), false);

    // groupAndSort: by ID, by Name, by Folder, and folder filter.
    const items = [
        { id: 1, name: 'Zephyr', folder: 'Wind' },
        { id: 2, name: 'Apple', folder: '' },
        { id: 3, name: 'Breeze', folder: 'Wind' },
        { id: 4, name: 'Ember', folder: 'Fire' }
    ];
    const opts = { getId: x => x.id, getName: x => x.name, getFolder: x => x.folder };

    assert.deepEqual(EditorFolders.groupAndSort(items, { ...opts, sortBy: 'id' }).items.map(x => x.id), [1, 2, 3, 4]);
    assert.deepEqual(EditorFolders.groupAndSort(items, { ...opts, sortBy: 'name' }).items.map(x => x.name), ['Apple', 'Breeze', 'Ember', 'Zephyr']);

    const grouped = EditorFolders.groupAndSort(items, { ...opts, sortBy: 'folder' });
    assert.equal(grouped.groups.length, 3);
    assert.deepEqual(grouped.groups.map(g => g.folder), ['Fire', 'Wind', '']);
    assert.deepEqual(grouped.groups[1].items.map(x => x.id), [1, 3]);

    assert.deepEqual(EditorFolders.groupAndSort(items, { ...opts, folderFilter: 'Wind' }).items.map(x => x.id), [1, 3]);
    assert.deepEqual(EditorFolders.groupAndSort(items, { ...opts, folderFilter: EditorFolders.UNASSIGNED }).items.map(x => x.id), [2]);
});

test('DatabaseManager persists Database.folders.json only when non-empty and tracks dirty state', async () => {
    const dbSrc = fs.readFileSync(path.join(editorRoot, 'src/DatabaseManager.js'), 'utf8');
    const DatabaseManager = vm.runInNewContext(`${dbSrc}\nDatabaseManager;`, {
        console,
        globalThis: { RREditorFolders: EditorFolders },
        window: {},
        RRJson: {
            parse: text => JSON.parse(text),
            read: (fsMod, filePath) => JSON.parse(fsMod.readFileSync(filePath, 'utf8'))
        },
        require
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-folders-'));
    try {
        fs.mkdirSync(path.join(tmpDir, 'data'));
        const db = new DatabaseManager();
        db.fs = fs;
        db.path = path;
        db.data.editorFolders = await db.loadEditorFolders(tmpDir);
        db.captureSavedState('editorFolders');
        assert.deepEqual(Array.from(db.getDirtyKeys()), []);

        // Saving empty folders creates no sidecar file on disk.
        assert.equal(await db.saveEditorFolders(tmpDir), true);
        const sidecar = path.join(tmpDir, 'data', EditorFolders.FILENAME);
        assert.equal(fs.existsSync(sidecar), false);

        // Assigning a folder marks dirty, saves atomically, and reloads cleanly.
        db.setEntryFolder('skills', 4, 'Fire Magic');
        db.setEntryFolder('map:2', 1, 'Doors');
        assert.ok(db.getDirtyKeys().includes('editorFolders'));
        assert.equal(await db.saveEditorFolders(tmpDir), true);
        assert.equal(fs.existsSync(sidecar), true);
        assert.deepEqual(Array.from(db.getDirtyKeys()), []);

        const reloaded = await db.loadEditorFolders(tmpDir);
        assert.equal(EditorFolders.get(reloaded, 'skills', 4), 'Fire Magic');
        assert.equal(EditorFolders.get(reloaded, 'map:2', 1), 'Doors');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('DatabaseSwitchVariableNames filters, sorts, groups by folder, and assigns folders in DOM', () => {
    const dom = createDocument();
    const svSrc = fs.readFileSync(path.join(editorRoot, 'src/database/DatabaseSwitchVariableNames.js'), 'utf8');
    const pickerStub = {
        matches: (id, label, query) => {
            const q = String(query || '').trim().toLowerCase();
            return !q || String(id).includes(q) || String(label || '').toLowerCase().includes(q);
        }
    };
    dom.window.addEventListener = () => {};
    dom.window.removeEventListener = () => {};
    const DatabaseSwitchVariableNames = vm.runInNewContext(`${svSrc}\nDatabaseSwitchVariableNames;`, {
        window: dom.window,
        document: dom.document,
        console,
        globalThis: { RREditorFolders: EditorFolders },
        SwitchVariablePicker: pickerStub
    });

    let folderStore = EditorFolders.create();
    folderStore = EditorFolders.set(folderStore, 'switches', 2, 'Quests');
    folderStore = EditorFolders.set(folderStore, 'switches', 3, 'Battle');

    const system = {
        switches: ['', 'Zebra Flag', 'Alpha Quest', 'Beta Boss'],
        variables: ['', 'Score', 'Gold']
    };
    const detail = dom.document.createElement('div');
    detail.ownerDocument = dom.document;
    // Patch createDocumentFragment if missing on card-dom document
    if (!dom.document.createDocumentFragment) {
        dom.document.createDocumentFragment = () => dom.document.createElement('div');
    }
    // Patch insertAdjacentHTML + replaceChildren + scrollIntoView + append on Element prototype
    const sample = dom.document.createElement('div');
    const ElemProto = Object.getPrototypeOf(sample);
    if (!ElemProto.insertAdjacentHTML) ElemProto.insertAdjacentHTML = function() {};
    if (!ElemProto.replaceChildren) {
        ElemProto.replaceChildren = function(...nodes) {
            this.childNodes.length = 0;
            for (const n of nodes) if (n) this.appendChild(n);
        };
    }
    if (!ElemProto.append) {
        ElemProto.append = function(...nodes) {
            for (const n of nodes) if (n) this.appendChild(n);
        };
    }
    if (!ElemProto.scrollIntoView) ElemProto.scrollIntoView = function() {};

    const editor = {
        _tt: t => t,
        _markDatabaseMutation: () => {},
        _detailCleanups: [],
        databaseManager: {
            getSystem: () => system,
            getEntryFolder: (sec, id) => EditorFolders.get(folderStore, sec, id),
            setEntryFolder: (sec, id, f) => { folderStore = EditorFolders.set(folderStore, sec, id, f); },
            getSectionFolders: sec => EditorFolders.foldersIn(folderStore, sec)
        }
    };

    DatabaseSwitchVariableNames.show(detail, editor, 'switch', 1);

    // Sort by name puts Alpha Quest (#2) first.
    const sortSel = detail.querySelector('.rr-db-sv-sort');
    assert.ok(sortSel);
    sortSel.value = 'name';
    sortSel.dispatchEvent({ type: 'change', bubbles: true });
    const rowsByName = [...detail.querySelectorAll('.rr-db-sv-row')].map(r => Number(r.dataset.id));
    assert.deepEqual(rowsByName, [2, 3, 1]);

    // Sort by folder renders collapsible folder headers: Battle, Quests, Uncategorized.
    sortSel.value = 'folder';
    sortSel.dispatchEvent({ type: 'change', bubbles: true });
    const headers = [...detail.querySelectorAll('.rr-db-sv-folder-header')].map(h => h.dataset.folder);
    assert.deepEqual(headers, ['Battle', 'Quests', '__none__']);

    // Filter to Quests shows only switch #2.
    const folderSel = detail.querySelector('.rr-db-sv-folder-filter');
    folderSel.value = 'Quests';
    folderSel.dispatchEvent({ type: 'change', bubbles: true });
    const filteredRows = [...detail.querySelectorAll('.rr-db-sv-row')].map(r => Number(r.dataset.id));
    assert.deepEqual(filteredRows, [2]);
});

test('EventManager.updateEventsList filters, sorts, and groups per-map events by folder', () => {
    const dom = createDocument();
    const emSrc = fs.readFileSync(path.join(editorRoot, 'src/EventManager.js'), 'utf8');
    const EventManager = vm.runInNewContext(`${emSrc}\nEventManager;`, {
        window: dom.window,
        document: dom.document,
        console,
        globalThis: { RREditorFolders: EditorFolders }
    });

    const section = dom.document.createElement('div');
    const ElemProto = Object.getPrototypeOf(section);
    if (!ElemProto.insertBefore) {
        ElemProto.insertBefore = function(child, ref) {
            child.parentNode = this;
            const idx = this.childNodes.indexOf(ref);
            if (idx >= 0) this.childNodes.splice(idx, 0, child);
            else this.childNodes.push(child);
            return child;
        };
    }
    section.id = 'events-section';
    const list = dom.document.createElement('div');
    list.id = 'events-list';
    section.appendChild(list);
    dom.document.body = dom.document.createElement('body');
    dom.document.body.appendChild(section);
    dom.document.getElementById = id => (id === 'events-section' ? section : (id === 'events-list' ? list : null));

    let folderStore = EditorFolders.create();
    folderStore = EditorFolders.set(folderStore, 'map:1', 1, 'NPCs');
    folderStore = EditorFolders.set(folderStore, 'map:1', 3, 'Doors');

    const em = Object.create(EventManager.prototype);
    em.currentMap = {
        id: 1,
        events: [
            null,
            { id: 1, name: 'Villager', x: 1, y: 1, pages: [] },
            { id: 2, name: 'Chest', x: 2, y: 2, pages: [] },
            { id: 3, name: 'Inn Door', x: 3, y: 3, pages: [] }
        ]
    };
    em.selectedEvent = null;
    em.unitSide = () => null;
    em.updateEventListSelection = () => {};
    em.databaseManager = {
        getEntryFolder: (sec, id) => EditorFolders.get(folderStore, sec, id),
        setEntryFolder: (sec, id, f) => { folderStore = EditorFolders.set(folderStore, sec, id, f); },
        getSectionFolders: sec => EditorFolders.foldersIn(folderStore, sec)
    };
    EventManager.startingVehicles = () => [];

    em.updateEventsList();
    assert.deepEqual([...list.querySelectorAll('.event-list-item')].map(el => Number(el.dataset.eventId)), [1, 2, 3]);

    // Sort by folder renders Doors, NPCs, Uncategorized headers.
    const sortSel = section.querySelector('.rr-ev-sort');
    sortSel.value = 'folder';
    sortSel.dispatchEvent({ type: 'change', bubbles: true });
    const headers = [...list.querySelectorAll('.event-folder-header')].map(h => h.dataset.folder);
    assert.deepEqual(headers, ['Doors', 'NPCs', '__none__']);

    // Filter to NPCs shows only event #1.
    const folderSel = section.querySelector('.rr-ev-folder-filter');
    folderSel.value = 'NPCs';
    folderSel.dispatchEvent({ type: 'change', bubbles: true });
    assert.deepEqual([...list.querySelectorAll('.event-list-item')].map(el => Number(el.dataset.eventId)), [1]);

    // Search filters by name too.
    folderSel.value = '';
    folderSel.dispatchEvent({ type: 'change', bubbles: true });
    const search = section.querySelector('.rr-ev-search');
    search.value = 'chest';
    search.dispatchEvent({ type: 'input', bubbles: true });
    assert.deepEqual([...list.querySelectorAll('.event-list-item')].map(el => Number(el.dataset.eventId)), [2]);
});
