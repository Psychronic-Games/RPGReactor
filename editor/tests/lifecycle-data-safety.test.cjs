const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');

function loadClass(relativePath, className, globals = {}) {
    const source = fs.readFileSync(path.join(editorRoot, 'src', relativePath), 'utf8');
    return vm.runInNewContext(`${source}\n${className};`, {
        RRJson: require('../src/utils/JsonFiles.js'),
        console: { log() {}, debug() {}, warn() {}, error() {} },
        process,
        require,
        // The editor's themed dialog, answered by the test's own `alert` and `confirm` stand-ins.
        RRDialog: require('./helpers/dialog-stub.cjs').themedDialogFrom(globals),
        ...globals
    });
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

test('EventEditor isolates edits, Apply refreshes the cancel baseline, and OK commits once', () => {
    const modal = { style: {} };
    const document = {
        createElement: () => ({ style: {}, appendChild() {} }),
        getElementById: id => id === 'event-editor-modal' ? modal : null
    };
    const EventEditor = loadClass('event/EventEditor.js', 'EventEditor', {
        document,
        window: { addEventListener() {} },
        EventCommandList: class {}
    });
    const editor = new EventEditor(null, null, null);
    editor.createHeader = () => ({ style: {} });
    editor.createLeftColumn = () => ({ style: {} });
    editor.createRightColumn = () => ({ style: {} });
    editor.renderCurrentPage = () => {};
    const container = { style: {}, appendChild() {}, innerHTML: '', className: '' };
    const source = { id: 1, name: 'Before', pages: [{ list: [{ code: 0, parameters: [] }] }] };
    let commits = 0;

    editor.showEventEditor(container, source, {
        onCommit(target, committed) {
            commits++;
            editor._replaceObject(target, committed);
            return true;
        }
    });
    editor.currentEvent.name = 'Applied';
    editor.currentEvent.pages[0].list[0].parameters.push('working only');
    assert.equal(source.name, 'Before');
    assert.deepEqual(source.pages[0].list[0].parameters, []);

    assert.equal(editor.applyChanges(), true);
    assert.equal(commits, 1);
    assert.equal(source.name, 'Applied');
    editor.currentEvent.name = 'Cancelled after apply';
    editor.cancelChanges();
    assert.equal(source.name, 'Applied', 'Cancel preserves the most recently applied baseline');
    assert.equal(editor.currentEvent.name, 'Applied');

    editor.showEventEditor(container, source, {
        onCommit(target, committed) {
            commits++;
            editor._replaceObject(target, committed);
            return true;
        }
    });
    editor.currentEvent.name = 'OK';
    editor.saveAndClose();
    assert.equal(source.name, 'OK');
    assert.equal(commits, 2);
    assert.equal(modal.style.display, 'none');
});

test('EventManager commits editor changes with one undo snapshot and keeps cancelled new events detached', () => {
    const modal = { style: {} };
    const content = { innerHTML: '' };
    const document = { getElementById: id => ({
        'event-editor-modal': modal,
        'event-editor-content': content
    })[id] || null };
    const EventManager = loadClass('EventManager.js', 'EventManager', { document });
    const manager = Object.create(EventManager.prototype);
    manager.currentMap = { width: 10, height: 10, events: [null] };
    manager.databaseManager = {};
    manager.projectController = {};
    manager.undoStack = [];
    manager.redoStack = [];
    manager.maxUndoSteps = 50;
    manager.notifyUndoStateChange = () => {};
    manager.renderEvents = () => {};
    manager.eventEditor = {
        showEventEditor(_content, event, options) {
            this.event = event;
            this.options = options;
        }
    };

    const existing = { id: 1, name: 'Before', pages: [] };
    manager.currentMap.events[1] = existing;
    manager.editEvent(existing);
    assert.equal(manager.eventEditor.options.onCommit(existing, { id: 1, name: 'After', pages: [] }), true);
    assert.equal(existing.name, 'After');
    assert.equal(manager.undoStack.length, 1);
    assert.equal(manager.eventEditor.options.onCommit(existing, { id: 1, name: 'After', pages: [] }), true);
    assert.equal(manager.undoStack.length, 1, 'a no-op Apply does not duplicate the snapshot');
    manager.undo();
    assert.equal(manager.currentMap.events[1].name, 'Before');

    manager.currentMap.events = [null];
    manager.undoStack = [];
    const cancelled = manager.createNewEvent(2, 3);
    assert.equal(manager.currentMap.events.filter(Boolean).length, 0);
    manager.eventEditor.options.onCancel(cancelled);
    assert.equal(manager.currentMap.events.filter(Boolean).length, 0);
    assert.equal(manager.undoStack.length, 0);

    const committed = manager.createNewEvent(4, 5);
    assert.equal(manager.eventEditor.options.onCommit(committed, { ...committed, name: 'Created' }), true);
    assert.equal(manager.currentMap.events[committed.id], committed);
    assert.equal(committed.name, 'Created');
    assert.equal(manager.undoStack.length, 1);
});

test('the X button closes, asking first about unapplied edits; the backdrop never does', () => {
    const listeners = {};
    const closeButton = { addEventListener: (name, handler) => { listeners.close = handler; } };
    const modal = {
        style: {},
        addEventListener: (name, handler) => { listeners.backdrop = handler; }
    };
    const document = { getElementById: id => id === 'event-editor-modal' ? modal : closeButton };
    const EventManager = loadClass('EventManager.js', 'EventManager', { document });
    const manager = Object.create(EventManager.prototype);
    let cancellations = 0;
    manager.eventEditor = { requestClose: () => cancellations++, cancelChanges: () => { throw new Error('the X asks first'); } };
    manager.setupEventEditorModal();
    listeners.close();
    assert.equal(cancellations, 1, 'the X routes through the asking close');
    if (listeners.backdrop) listeners.backdrop({ target: modal });
    assert.equal(cancellations, 1, 'a click beside the dialog costs nothing');
});

test('ProjectManager rejects unsafe names and non-empty creation targets without modifying them', async () => {
    const ProjectManager = loadClass('ProjectManager.js', 'ProjectManager', { nw: {} });
    const manager = new ProjectManager();
    for (const name of ['', '.', '..', '../escape', 'nested/name', 'nested\\name', 'CON', 'trailing.']) {
        assert.equal(manager.isSafeProjectName(name), false, `${JSON.stringify(name)} is unsafe`);
    }
    assert.equal(manager.isSafeProjectName('Safe Project'), true);

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-project-target-'));
    const target = path.join(tempRoot, 'Existing');
    fs.mkdirSync(target);
    const sentinel = path.join(target, 'keep.txt');
    fs.writeFileSync(sentinel, 'keep');
    try {
        assert.equal(await manager.createNewProject(target, 'Existing'), false);
        assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep');
        assert.match(manager.lastCreateError, /not empty/);
        assert.equal(await manager.createNewProject(path.join(tempRoot, 'Safe Project'), '../escape'), false);
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('project locks are exclusive, recover stale owners, fail closed when malformed, and release by token', () => {
    const alerts = [];
    const ProjectController = loadClass('ProjectController.js', 'ProjectController', {
        nw: {},
        alert: message => alerts.push(message)
    });
    const uiManager = { updateStatus() {} };
    const first = new ProjectController({}, { data: {} }, uiManager);
    const second = new ProjectController({}, { data: {} }, uiManager);
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-project-lock-'));
    const lockPath = path.join(tempRoot, '.rpgreactor.lock');
    try {
        assert.equal(first.acquireProjectLock(tempRoot), true);
        const firstLock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        assert.match(firstLock.token, /^[a-f0-9]{64}$/);
        assert.equal(fs.statSync(lockPath).mode & 0o777, 0o600);
        assert.equal(second.acquireProjectLock(tempRoot), false, 'exclusive creation rejects a live owner');

        const replacement = { ...firstLock, token: 'a'.repeat(64) };
        fs.writeFileSync(lockPath, JSON.stringify(replacement), { mode: 0o600 });
        first.releaseProjectLock();
        assert.equal(fs.existsSync(lockPath), true, 'release cannot remove a lock with another token');

        fs.writeFileSync(lockPath, JSON.stringify({
            app: 'RPG Reactor',
            pid: 2147483647,
            token: 'b'.repeat(64),
            openedAt: new Date().toISOString()
        }), { mode: 0o600 });
        assert.equal(second.acquireProjectLock(tempRoot), true, 'a dead owner is recovered');
        assert.notEqual(JSON.parse(fs.readFileSync(lockPath, 'utf8')).token, 'b'.repeat(64));
        second.releaseProjectLock();

        fs.writeFileSync(lockPath, '{ malformed', { mode: 0o600 });
        assert.equal(first.acquireProjectLock(tempRoot), false);
        assert.equal(fs.readFileSync(lockPath, 'utf8'), '{ malformed');
        assert.ok(alerts.length >= 2);
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('a copy of an open project opens, while the original stays locked', () => {
    const ProjectController = loadClass('ProjectController.js', 'ProjectController', { nw: {}, alert() {} });
    const uiManager = { updateStatus() {} };
    const owner = new ProjectController({}, { data: {} }, uiManager);
    const other = new ProjectController({}, { data: {} }, uiManager);
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-project-copy-lock-'));
    const original = path.join(tempRoot, 'Quest');
    const copy = path.join(tempRoot, 'Quest copy');
    try {
        fs.mkdirSync(original);
        assert.equal(owner.acquireProjectLock(original), true);
        assert.equal(JSON.parse(fs.readFileSync(path.join(original, '.rpgreactor.lock'), 'utf8')).project, fs.realpathSync(original));
        // A file manager copies the folder with the open editor's lock inside.
        fs.cpSync(original, copy, { recursive: true });
        assert.equal(other.acquireProjectLock(original), false, 'the open project stays locked');
        assert.equal(other.acquireProjectLock(copy), true, 'its copy opens');
        const copyLock = JSON.parse(fs.readFileSync(path.join(copy, '.rpgreactor.lock'), 'utf8'));
        assert.equal(copyLock.token, other.projectLockToken);
        assert.equal(copyLock.project, fs.realpathSync(copy));
        assert.equal(fs.existsSync(path.join(original, '.rpgreactor.lock')), true, "the owner's lock is untouched");
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('project ownership snapshots fail when project identity or the write lock changes', () => {
    const ProjectController = loadClass('ProjectController.js', 'ProjectController', { nw: {} });
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-project-owner-'));
    const manager = { fs, path };
    const controller = new ProjectController(manager, { data: {} }, { updateStatus() {} });
    try {
        assert.equal(controller.acquireProjectLock(tempRoot), true);
        controller.currentProject = { path: tempRoot, name: 'Owned' };
        controller.projectLoaded = true;
        const snapshot = controller.captureProjectOwnership();
        assert.equal(controller.verifyProjectOwnership(snapshot, { requireWrite: true }), true);

        const original = controller.currentProject;
        controller.currentProject = { ...original };
        assert.throws(() => controller.verifyProjectOwnership(snapshot), /open project changed/i);
        controller.currentProject = original;

        const lock = JSON.parse(fs.readFileSync(controller.projectLockPath, 'utf8'));
        fs.writeFileSync(controller.projectLockPath, JSON.stringify({ ...lock, token: 'f'.repeat(64) }));
        assert.throws(() => controller.verifyProjectOwnership(snapshot, { requireWrite: true }), /lock changed/i);
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('FsAtomic uses random exclusive no-follow temp files, fsyncs, and cleans failed writes', () => {
    const writeAtomic = require(path.join(editorRoot, 'src', 'utils', 'FsAtomic.js'));
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-atomic-'));
    const destination = path.join(tempRoot, 'data.json');
    const opened = [];
    let fsyncs = 0;
    const wrappedFs = Object.create(fs);
    wrappedFs.openSync = (filePath, flags, mode) => {
        opened.push({ filePath, flags });
        return fs.openSync(filePath, flags, mode);
    };
    wrappedFs.fsyncSync = fd => { fsyncs++; fs.fsyncSync(fd); };
    try {
        writeAtomic(wrappedFs, destination, 'one', 'utf8');
        writeAtomic(wrappedFs, destination, 'two', 'utf8');
        assert.equal(fs.readFileSync(destination, 'utf8'), 'two');
        const tempOpens = opened.filter(entry => entry.filePath.includes('.tmp-rr-'));
        assert.equal(tempOpens.length, 2);
        assert.notEqual(tempOpens[0].filePath, tempOpens[1].filePath);
        for (const entry of tempOpens) {
            assert.ok((entry.flags & fs.constants.O_EXCL) !== 0);
            if (fs.constants.O_NOFOLLOW) assert.ok((entry.flags & fs.constants.O_NOFOLLOW) !== 0);
        }
        assert.ok(fsyncs >= 4, 'each write syncs its file and parent directory');
        assert.deepEqual(fs.readdirSync(tempRoot), ['data.json']);

        const failingFs = Object.create(fs);
        failingFs.renameSync = () => { throw new Error('rename failed'); };
        assert.throws(() => writeAtomic(failingFs, destination, 'bad', 'utf8'), /rename failed/);
        assert.deepEqual(fs.readdirSync(tempRoot), ['data.json']);
        assert.equal(fs.readFileSync(destination, 'utf8'), 'two');
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

// A Dropbox/OneDrive client, an antivirus scanner or the search indexer opens
// a file the instant it appears or changes, and Windows refuses to rename a
// file any other process holds without delete sharing. Playtesting a project
// inside a synced folder failed on System.json — which is rewritten on every
// save — with EPERM out of renameSync, losing the save for no better reason
// than a scan that would have finished microseconds later.
test('FsAtomic retries a rename held by a sync client or scanner', () => {
    const writeAtomic = require(path.join(editorRoot, 'src', 'utils', 'FsAtomic.js'));
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-atomic-lock-'));
    const destination = path.join(tempRoot, 'System.json');
    const lockedFor = failures => {
        const wrapped = Object.create(fs);
        let left = failures;
        wrapped.renameSync = (from, to) => {
            if (left-- > 0) {
                const error = new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`);
                error.code = 'EPERM';
                throw error;
            }
            return fs.renameSync(from, to);
        };
        return wrapped;
    };
    const litter = () => fs.readdirSync(tempRoot).filter(name => name.includes('.tmp-rr-'));
    try {
        writeAtomic(lockedFor(5), destination, 'saved', 'utf8');
        assert.equal(fs.readFileSync(destination, 'utf8'), 'saved');
        assert.deepEqual(litter(), [], 'a retried write leaves no temp file');

        // A lock that outlives the budget must still fail rather than write
        // in place: the previous good file is the thing being protected.
        const started = Date.now();
        assert.throws(
            () => writeAtomic(lockedFor(Infinity), destination, 'never', 'utf8'),
            error => error.code === 'EPERM' && /stayed locked by another program/.test(error.message)
        );
        const spent = Date.now() - started;
        assert.ok(spent >= 2000, `retries for the full budget, spent ${spent}ms`);
        assert.ok(spent < 6000, `gives up rather than hanging the editor, spent ${spent}ms`);
        assert.equal(fs.readFileSync(destination, 'utf8'), 'saved');
        assert.deepEqual(litter(), [], 'an abandoned write leaves no temp file');

        // Only a held handle is worth waiting on. Anything else — a full
        // disk, a cross-device path — fails immediately.
        const broken = Object.create(fs);
        broken.renameSync = () => { throw new Error('rename failed'); };
        const failedAt = Date.now();
        assert.throws(() => writeAtomic(broken, destination, 'bad', 'utf8'), /rename failed/);
        assert.ok(Date.now() - failedAt < 500, 'a non-lock error is not retried');
        assert.equal(fs.readFileSync(destination, 'utf8'), 'saved');
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('TilemapManager ignores a stale map load that completes after a newer map', async () => {
    const loads = new Map();
    const PIXI = {
        TextureStyle: { defaultOptions: {} },
        Assets: { load: url => loads.get(url).promise }
    };
    const TilemapManager = loadClass('TilemapManager.js', 'TilemapManager', { nw: {}, PIXI });
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-map-race-'));
    fs.mkdirSync(path.join(tempRoot, 'data'));
    const map = tilesetId => ({ width: 1, height: 1, tilesetId, data: new Array(6).fill(0), events: [null] });
    fs.writeFileSync(path.join(tempRoot, 'data', 'Map001.json'), JSON.stringify(map(1)));
    fs.writeFileSync(path.join(tempRoot, 'data', 'Map002.json'), JSON.stringify(map(2)));
    const databaseManager = {
        getTileset: id => ({ id, tilesetNames: [`Tileset${id}`] }),
        getTilesets: () => []
    };
    const manager = new TilemapManager({}, tempRoot, databaseManager);
    const url1 = manager.assetUrl(path.join(tempRoot, 'img', 'tilesets', 'Tileset1.png'));
    const url2 = manager.assetUrl(path.join(tempRoot, 'img', 'tilesets', 'Tileset2.png'));
    loads.set(url1, deferred());
    loads.set(url2, deferred());
    const rendered = [];
    manager.createTilemapContainer = () => { manager.container = { x: 0, y: 0 }; };
    manager.renderMap = () => rendered.push(manager.currentMap.id);
    manager.fitSmallMap = () => {};
    manager.applyViewportCrop = () => {};
    manager.updateCanvasWrapperSize = () => {};
    manager.updateScrollbars = () => {};
    try {
        const first = manager.loadMap(1);
        const second = manager.loadMap(2);
        loads.get(url2).resolve({ source: { style: {} } });
        assert.equal(await second, true);
        loads.get(url1).resolve({ source: { style: {} } });
        assert.equal(await first, false);
        assert.equal(manager.currentMap.id, 2);
        assert.deepEqual(rendered, [2]);
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('ProjectController stale map completion cannot update status, highlight, callback, or last-map state', async () => {
    const pending = new Map([[1, deferred()], [2, deferred()]]);
    const storage = new Map();
    const statuses = [];
    const ProjectController = loadClass('ProjectController.js', 'ProjectController', {
        nw: undefined,
        localStorage: {
            getItem: key => storage.get(key) || null,
            setItem: (key, value) => storage.set(key, value)
        }
    });
    const controller = new ProjectController({}, { data: {} }, { updateStatus: status => statuses.push(status) });
    controller.currentProject = { path: '/race', maps: [] };
    controller.tilemapManager = {
        currentMap: null,
        cancelPendingMapLoad() {},
        loadMap: id => pending.get(id).promise
    };
    const highlights = [];
    let callbacks = 0;
    controller.highlightCurrentMap = id => highlights.push(id);
    controller.onMapLoaded = () => callbacks++;

    const first = controller.loadMap(1, { skipDirtyCheck: true });
    const second = controller.loadMap(2, { skipDirtyCheck: true });
    pending.get(2).resolve(true);
    assert.equal(await second, true);
    pending.get(1).resolve(true);
    assert.equal(await first, false);
    assert.deepEqual(highlights, [2]);
    assert.equal(callbacks, 1);
    assert.equal(storage.get(controller.getLastMapStorageKey()), '2');
    assert.equal(statuses.includes('Map 1 loaded'), false);
});

function eventCommitHarness() {
    const elements = { 'event-editor-modal': { style: {} }, 'event-editor-content': { style: {}, appendChild() {} } };
    const document = { getElementById: id => elements[id] || null, createElement: () => ({ style: {}, appendChild() {} }) };
    const Reactor3D = {
        eventZAt: (map, id) => map?.reactor3d?.eventZ?.[id] || 0,
        setEventZ(map, id, z) { map.reactor3d ||= {}; map.reactor3d.eventZ ||= {}; if (z) map.reactor3d.eventZ[id] = z; else delete map.reactor3d.eventZ[id]; }
    };
    const EventEditor = loadClass('event/EventEditor.js', 'EventEditor', { document, Reactor3D, window: { addEventListener() {} }, EventCommandList: class {} });
    const EventManager = loadClass('EventManager.js', 'EventManager', { document });
    const manager = Object.create(EventManager.prototype);
    manager.currentMap = { id: 1, width: 32, height: 32, events: [null], reactor3d: { eventZ: {}, mediaSurfaces: [{ id: 9 }] } };
    manager.undoStack = []; manager.redoStack = []; manager.maxUndoSteps = 50;
    manager.notifyUndoStateChange = () => {};
    const renders = []; manager.renderEvents = () => renders.push(JSON.parse(JSON.stringify(manager.currentMap)));
    manager.eventEditor = new EventEditor(manager, null, null);
    const editor = manager.eventEditor;
    editor.createHeader = event => {
        for (const [axis, value] of [['x', event.x], ['y', event.y], ['z', editor.pendingZ ?? Reactor3D.eventZAt(manager.currentMap, event.id)]]) elements[`event-position-${axis}`] = { value: String(value) };
        return { style: {} };
    };
    editor.createLeftColumn = editor.createRightColumn = () => ({ style: {} });
    editor.renderCurrentPage = () => {};
    return { manager, editor, elements, renders };
}

test('OK inserts an untouched new event and closes; Apply inserts once and stays open', () => {
    const { manager, editor, elements } = eventCommitHarness();
    const first = manager.createNewEvent(4, 5);
    editor.saveAndClose();
    assert.equal(manager.currentMap.events[first.id], first);
    assert.equal(elements['event-editor-modal'].style.display, 'none');
    assert.equal(manager.undoStack.length, 1);
    const second = manager.createNewEvent(6, 7);
    editor.applyChanges();
    assert.equal(manager.currentMap.events[second.id], second);
    assert.equal(elements['event-editor-modal'].style.display, 'flex');
    editor.saveAndClose();
    assert.equal(manager.undoStack.length, 2, 'OK after Apply is not another insertion or undo record');
});

test('model-only event creation commits and refreshes after the sidecar is written', () => {
    const { manager, editor, renders } = eventCommitHarness();
    const event = manager.createNewEvent(4, 5);
    editor.pendingModels[0] = { name: 'Map-Objects/Door-01', size: 3, scale: 1 };
    editor.saveAndClose();
    assert.equal(manager.currentMap.events[event.id], event);
    assert.equal(renders.at(-1).reactor3d.events[event.id][0].name, 'Map-Objects/Door-01');
    manager.undo();
    assert.equal(manager.currentMap.events.filter(Boolean).length, 0);
    assert.equal(manager.currentMap.reactor3d.events, undefined);
    manager.redo();
    assert.equal(manager.currentMap.reactor3d.events[event.id][0].name, 'Map-Objects/Door-01');
});

test('elevation-only OK refreshes the model at the committed height and supports undo/redo', () => {
    const { manager, editor, elements, renders } = eventCommitHarness();
    const event = manager.createNewEvent(4, 5); editor.saveAndClose();
    manager.currentMap.reactor3d.eventZ[event.id] = 20;
    manager.editEvent(event);
    elements['event-position-z'].value = '0.5';
    editor.saveAndClose();
    assert.equal(renders.at(-1).reactor3d.eventZ[event.id], 0.5);
    assert.equal(manager.undoStack.length, 2);
    manager.undo(); assert.equal(manager.currentMap.reactor3d.eventZ[event.id], 20);
    manager.redo(); assert.equal(manager.currentMap.reactor3d.eventZ[event.id], 0.5);
    assert.deepEqual(manager.currentMap.reactor3d.mediaSurfaces, [{ id: 9 }]);
});

test('Cancel never restores stale elevation after moving an event or switching editing sessions', () => {
    const { manager, editor, elements } = eventCommitHarness();
    const first = manager.createNewEvent(4, 5);
    elements['event-position-z'].value = '20'; editor.saveAndClose();
    manager.currentMap.reactor3d.eventZ[first.id] = 0.5;
    manager.editEvent(first); editor.cancelChanges();
    assert.equal(manager.currentMap.reactor3d.eventZ[first.id], 0.5);
    const second = manager.createNewEvent(6, 7); editor.cancelChanges();
    assert.equal(manager.currentMap.reactor3d.eventZ[second.id], undefined);
    assert.equal(manager.currentMap.events[second.id], undefined);
});

test('a new event whose number was taken while its window was open is placed under the next free one', () => {
    const { manager, editor, elements } = eventCommitHarness();
    const event = manager.createNewEvent(4, 5);
    const takenId = event.id, takenName = event.name;
    editor.pendingModels[0] = { name: 'Map-Objects/Door-01' };
    elements['event-position-z'].value = '7';
    const occupier = { id: takenId, name: 'Occupied ID' };
    manager.currentMap.events[takenId] = occupier;
    editor.saveAndClose();
    assert.equal(elements['event-editor-modal'].style.display, 'none', 'OK is not refused in silence');
    assert.equal(manager.currentMap.events[takenId], occupier, 'the event that took the number is untouched');
    assert.notEqual(event.id, takenId);
    assert.equal(manager.currentMap.events[event.id], event);
    assert.notEqual(event.name, takenName, 'the default name follows the new number');
    assert.equal(manager.currentMap.reactor3d.eventZ[takenId], undefined, 'its height is not written under the taken number');
    assert.equal(manager.currentMap.reactor3d.eventZ[event.id], 7);
    assert.equal(manager.currentMap.reactor3d.events?.[takenId], undefined);
});

test('OK accepts X and Y fields that name a tile another event stands on, and leaves that event where it is', () => {
    const { manager, editor, elements } = eventCommitHarness();
    const first = manager.createNewEvent(4, 5); editor.saveAndClose();
    const second = manager.createNewEvent(6, 7); editor.saveAndClose();
    manager.editEvent(second);
    elements['event-position-x'].value = '4'; elements['event-position-y'].value = '5';
    editor.saveAndClose();
    assert.equal(elements['event-editor-modal'].style.display, 'none');
    assert.deepEqual([second.x, second.y, first.x, first.y], [4, 5, 4, 5]);
    assert.equal(manager.currentMap.events[first.id], first);
});

test('reusing a deleted event ID starts without orphaned model or elevation settings', () => {
    const { manager, editor } = eventCommitHarness();
    manager.currentMap.reactor3d.eventZ[1] = 20;
    manager.currentMap.reactor3d.events = { 1: { 0: { name: 'Old Model' } } };
    const event = manager.createNewEvent(4, 5);
    assert.equal(editor.pendingZ, 0);
    assert.equal(editor.pendingModels[0], null);
    editor.saveAndClose();
    assert.equal(manager.currentMap.events[event.id], event);
    assert.equal(manager.currentMap.reactor3d.eventZ[event.id], undefined);
    assert.equal(manager.currentMap.reactor3d.events, undefined);
    manager.undo();
    assert.equal(manager.currentMap.reactor3d.eventZ[1], 20, 'undo restores the prior sidecar exactly');
});

test('Save Project preserves map edits after a closed event inspector and across map switches', async () => {
    const { manager, editor, elements } = eventCommitHarness();
    const event = manager.createNewEvent(4, 5);
    elements['event-position-z'].value = '20'; editor.saveAndClose();
    const ProjectController = loadClass('ProjectController.js', 'ProjectController', {
        document: { getElementById: () => null }, window: { addEventListener() {} }
    });
    const saved = [];
    const controller = new ProjectController(
        { saveProject: async () => true },
        { data: {}, savedState: {}, saveAllData: async () => true },
        { updateStatus() {} }
    );
    controller.projectLoaded = true;controller.currentProject={path:'/project',maps:[]};
    controller.captureProjectSavedState=controller.updateWindowTitle=()=>{};
    controller.eventManager=manager;
    controller.tilemapManager={get currentMap(){return manager.currentMap;},saveMap(){saved.push(JSON.parse(JSON.stringify(manager.currentMap)));return true;}};
    for (const z of [0, 0.5]) {
        manager.currentMap.reactor3d.eventZ[event.id] = z;
        assert.equal(await controller.saveProject(),true);
        assert.equal(saved.at(-1).reactor3d.eventZ[event.id],z);
        assert.equal(editor.pendingZ,20,'the closed draft still has the old value');
    }
    manager.currentMap={id:2,width:32,height:32,events:[null,{id:1,name:'Different event',pages:[]}],reactor3d:{eventZ:{1:3}}};
    assert.equal(await controller.saveAll(),true);
    assert.equal(saved.at(-1).reactor3d.eventZ[1],3);
});

test('choosing a page model stays in the event draft until Apply or OK', () => {
    const { manager, editor } = eventCommitHarness();
    const EventPageEditor = loadClass('event/EventPageEditor.js','EventPageEditor');
    const pageEditor=Object.create(EventPageEditor.prototype);pageEditor.parentEditor=editor;
    const event=manager.createNewEvent(4,5);
    const before=JSON.stringify(manager.currentMap.reactor3d);
    pageEditor.setPageModelSpec(0,{name:'Map-Objects/Door-01',size:3});
    assert.equal(JSON.stringify(manager.currentMap.reactor3d),before);
    editor.cancelChanges();assert.equal(JSON.stringify(manager.currentMap.reactor3d),before);
    manager.editEvent(event);
    pageEditor.setPageModelSpec(0,{name:'Map-Objects/Door-01',size:3});
    editor.applyChanges();
    assert.equal(manager.currentMap.reactor3d.events[event.id][0].name,'Map-Objects/Door-01');
});
