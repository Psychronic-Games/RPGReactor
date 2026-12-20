// The Tilesets page decisions of the Database audit of 2026-12-03: 3D shapes wait for OK and Apply,
// the empty tile takes no flags, and the page has a Note box.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const src = (...parts) => path.join(editorRoot, 'src', ...parts);
const read = (...parts) => fs.readFileSync(src(...parts), 'utf8');
const tilesetSource = read('database', 'DatabaseTilesetEditor.js');

/** The page's class in a sandbox with the given `document` and `window`. */
function loadEditor(sandbox = {}) {
    return vm.runInNewContext(`${tilesetSource}\nDatabaseTilesetEditor;`, { console, window: {}, document: {}, ...sandbox });
}

/** The text of one method, from its opening line to the next method's comment or opening line. */
function methodBody(source, opening) {
    const start = source.indexOf(opening);
    assert.ok(start >= 0, `${opening} exists`);
    const next = source.indexOf('\n    }\n', start);
    return source.slice(start, next);
}

test('a 3D edit on the Tilesets page stays in memory until OK or Apply', () => {
    const events = [];
    const Editor = loadEditor({
        window: { RRTileset3DClass: {} },
        document: { dispatchEvent: event => events.push(event.type) },
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
    });
    const editor = Object.create(Editor.prototype);
    let marked = 0;
    Object.assign(editor, {
        fs: { existsSync: () => { throw new Error('the file is not looked at'); } },
        path: require('node:path'),
        projectPath: '/project',
        currentTileset: { id: 3 },
        databaseManager: {
            getTileset3D: () => ({}),
            saveTileset3D: () => { throw new Error('an edit does not write Tilesets.r3d.json'); }
        },
        parentEditor: { _markDatabaseMutation: () => { marked++; } },
        _writeFileAtomic: () => { throw new Error('an edit does not write a file'); }
    });
    editor.saveTileset3DFile();
    assert.equal(marked, 1, 'the Database counts the edit as a change');
    assert.deepEqual(events, ['rr-tileset-3d-saved'], 'the open 3D map is still told of each edit');

    const body = methodBody(tilesetSource, '    saveTileset3DFile() {');
    assert.doesNotMatch(body, /databaseManager\.saveTileset3D\(/);
});

test('the whole save writes the 3D shapes when they changed, and tells the open 3D map', () => {
    const manager = read('DatabaseManager.js');
    assert.match(manager, /if \(!unchanged\('tileset3d'\) && !await this\.saveTileset3D\(projectPath\)\)/);
    const save = manager.slice(manager.indexOf('    async saveTileset3D(projectPath) {'), manager.indexOf('    editorNamesModule() {'));
    assert.match(save, /_writeFileAtomic\([^\n]+\n\s+this\.captureSavedState\('tileset3d'\);[\s\S]+new CustomEvent\('rr-tileset-3d-saved'/);
    // The unsaved-changes question reads this list.
    assert.match(manager, /this\.serialize\(this\.data\.tileset3d \|\| null\) !== this\.savedState\.tileset3d\) \{\s+dirty\.push\('tileset3d'\);/);
});

test('Cancel and the list\'s undo put the 3D shapes back on the open 3D map', () => {
    const DatabaseEditorUI = require(src('DatabaseEditorUI.js'));
    const ui = Object.create(DatabaseEditorUI.prototype);
    const before = { tilesets: [null, { id: 1 }], tileset3d: { tilesets: {} } };
    ui.databaseManager = { data: { tilesets: [null, { id: 1 }], tileset3d: { tilesets: { 1: { 1536: 'upright' } } } }, dataGeneration: 1 };
    ui._dataSnapshot = JSON.stringify(before);
    ui._dataSnapshotGeneration = 1;
    const events = [];
    const held = { document: globalThis.document, CustomEvent: globalThis.CustomEvent };
    globalThis.document = { dispatchEvent: event => events.push(event.type) };
    globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
    try {
        ui.revertDatabaseSnapshot();
    } finally {
        if (held.document === undefined) delete globalThis.document; else globalThis.document = held.document;
        if (held.CustomEvent === undefined) delete globalThis.CustomEvent; else globalThis.CustomEvent = held.CustomEvent;
    }
    assert.deepEqual(ui.databaseManager.data.tileset3d, { tilesets: {} }, 'the un-Applied shape is gone');
    assert.deepEqual(events, ['rr-tileset-saved', 'rr-tileset-3d-saved']);

    const source = read('DatabaseEditorUI.js');
    const undo = source.slice(source.indexOf('        const performUndo = '), source.indexOf('        this._snapshotForUndo = snapshotForUndo;'));
    assert.match(undo, /if \(type === 'tilesets' [^\n]+\n\s+document\.dispatchEvent\(new CustomEvent\('rr-tileset-saved'[^\n]+\n[^\n]*\n\s+document\.dispatchEvent\(new CustomEvent\('rr-tileset-3d-saved'/);
});

test('the empty tile (B\'s first) is a plain star and refuses every other flag', () => {
    const Editor = loadEditor();
    const bush = 0x40, ladder = 0x20, counter = 0x80, damage = 0x100;
    for (const flag of [0x00, 0x0F, 0x10 | bush, 0x10 | ladder, 0x10 | counter, 0x10 | damage, 0x10 | (3 << 12), 0x0F | bush | (7 << 12)]) {
        assert.equal(Editor.keepEmptyTileStar(0, flag), 0x10, `0x${flag.toString(16)}`);
    }
    assert.equal(Editor.keepEmptyTileStar(1, 0x0F | bush | (3 << 12)), 0x0F | bush | (3 << 12), 'every other tile is free');

    const stored = [0x10 | bush | (2 << 12), 0x40];
    assert.equal(Editor.normalizeEmptyTile(stored), true);
    assert.deepEqual(stored, [0x10, 0x40], 'only the empty tile is touched');
    assert.equal(Editor.normalizeEmptyTile(stored), false, 'nothing to do the second time');

    // A click on it does nothing but say why, before any mode's edit is worked out.
    const click = tilesetSource.slice(tilesetSource.indexOf('    handleCompactCanvasClick('), tilesetSource.indexOf("            case 'passability':"));
    assert.match(click, /if \(tileIndex === 0\) \{\s+this\.noteEmptyTile\(\);\s+return;\s+\}/);
    assert.match(tilesetSource, /tt\('This is the empty tile: it stays a star and takes no other flags\.'\)/);
});

test('opening a tileset with flags on the empty tile clears them without counting as an edit', () => {
    const Editor = loadEditor();
    const DatabaseEditorUI = require(src('DatabaseEditorUI.js'));
    const tileset = { id: 1, name: 'Outside', flags: [0x10 | 0x40 | (3 << 12), 0, 0x0F] };
    const data = { tilesets: [null, tileset] };
    const manager = {
        data,
        savedState: { tilesets: JSON.stringify(data.tilesets) },
        serialize: value => JSON.stringify(value),
        captureSavedState(key) { this.savedState[key] = this.serialize(this.data[key]); }
    };
    const ui = Object.create(DatabaseEditorUI.prototype);
    ui.databaseManager = manager;
    ui._dataSnapshot = JSON.stringify(data);
    const editor = Object.create(Editor.prototype);
    editor.parentEditor = ui;

    assert.equal(editor.clearEmptyTileFlags(tileset, { onView: true }), true);
    assert.equal(tileset.flags[0], 0x10);
    assert.equal(manager.savedState.tilesets, JSON.stringify(data.tilesets), 'not unsaved work');
    assert.equal(ui._dataSnapshot, JSON.stringify(data), 'and nothing for Cancel to ask about');
    assert.equal(editor.clearEmptyTileFlags(tileset, { onView: true }), false);

    const open = methodBody(tilesetSource, '    initializeCompactUI(container, tileset) {');
    assert.match(open, /this\.clearEmptyTileFlags\(tileset, \{ onView: true \}\);/);
});

test('the Tilesets page has a Note box that writes the record\'s note', () => {
    assert.match(tilesetSource, /<div class="rr-db-fold-header[^"]*" data-section-key="note"[^>]*>\s*<h4[^>]*>\$\{tt\('Note'\)\}<\/h4>/);
    assert.match(tilesetSource, /<textarea class="database-field-value" id="compact-tileset-note-input"[^>]* data-field="note"[^>]*>\$\{rrEscapeHtml\(tileset\.note \|\| ''\)\}<\/textarea>/);

    const listeners = {};
    const element = id => ({ addEventListener: (type, handler) => { listeners[`${id}:${type}`] = handler; } });
    const Editor = loadEditor({
        document: {
            getElementById: id => (id === 'compact-tileset-note-input' ? element(id) : null),
            querySelectorAll: () => []
        }
    });
    const editor = Object.create(Editor.prototype);
    editor.currentTileset = { id: 1, name: 'Outside', note: '' };
    editor.setupCompactEventListeners();
    listeners['compact-tileset-note-input:input']({ target: { value: '<fog: 2>\nsecond line' } });
    assert.equal(editor.currentTileset.note, '<fog: 2>\nsecond line');
});
