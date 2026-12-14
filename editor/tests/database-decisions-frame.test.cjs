// The owner's decisions on the Database audit (2026-12-03): the parts that live in the Database's frame.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const src = (...parts) => path.join(editorRoot, 'src', ...parts);
const read = (...parts) => fs.readFileSync(src(...parts), 'utf8');
const runtime = name => fs.readFileSync(path.join(editorRoot, '..', 'runtime', name), 'utf8');

function manager(ui) {
    const written = {};
    const sandbox = { console, JSON, Math, Object, Array, Number, String, window: { reactor: { databaseEditorUI: ui } } };
    const DatabaseManager = vm.runInNewContext(read('DatabaseManager.js') + '\nDatabaseManager;', sandbox);
    const db = Object.create(DatabaseManager.prototype);
    Object.assign(db, {
        fs: {}, path, savedState: {}, dataFiles: [['system', 'System.json'], ['vehicles', 'ReactorVehicles.json']],
        data: { system: { gameTitle: 'Old', startMapId: 1, startX: 0, startY: 0, versionId: 1 }, vehicles: [null, { id: 1 }] },
        _writeFileAtomic: (_fs, file, text) => { written[path.basename(file)] = JSON.parse(text); }
    });
    if (ui) ui.databaseManager = db;
    return { db, written };
}

test('a save from outside the Database writes only what it is for while the Database has unapplied edits', async () => {
    const ui = { adoptSaved() {} };
    const { db, written } = manager(ui);
    ui._dataSnapshot = JSON.stringify(db.data);
    // An unapplied edit in the Database, then a start position set on the map.
    db.data.system.gameTitle = 'UNAPPLIED';
    Object.assign(db.data.system, { startMapId: 5, startX: 7, startY: 9 });
    assert.equal(await db.saveJSON('/p', 'System.json', db.data.system, { only: ['startMapId', 'startX', 'startY', 'boat', 'ship', 'airship'] }), true);
    assert.equal(written['System.json'].gameTitle, 'Old', 'the unapplied title is not written');
    assert.deepEqual([written['System.json'].startMapId, written['System.json'].startX, written['System.json'].startY], [5, 7, 9]);
    assert.equal(db.data.system.gameTitle, 'UNAPPLIED', 'and stays in the Database, unapplied');
    const baseline = JSON.parse(ui._dataSnapshot).system;
    assert.equal(baseline.gameTitle, 'Old', 'Cancel still takes the title back');
    assert.equal(baseline.startMapId, 5, 'and keeps the start position');
    assert.notEqual(db.savedState.system, db.serialize(db.data.system), 'the Database still counts as changed');
    // Another file's save stamps System with a new version: the stamp alone is written.
    assert.equal(await db.saveJSON('/p', 'ReactorVehicles.json', db.data.vehicles), true);
    assert.equal(written['System.json'].gameTitle, 'Old');
    assert.equal(written['System.json'].versionId, db.data.system.versionId);
});

test('with no Database window open a System save writes everything, as before', async () => {
    const { db, written } = manager(null);
    db.data.system.gameTitle = 'New';
    assert.equal(await db.saveJSON('/p', 'System.json', db.data.system, { only: ['startDirection'] }), true);
    assert.equal(written['System.json'].gameTitle, 'New');
    const events = read('EventManager.js');
    assert.match(events, /saveJSON\(currentProject\.path, 'System\.json', systemData, \{ only: \['startDirection'\] \}\)/);
    assert.match(events, /saveJSON\(projectPath, 'System\.json', systemData, \{ only: \['startMapId', 'startX', 'startY', 'boat', 'ship', 'airship'\] \}\)/);
});

test('the Database list: undo asks when records were edited since, and a paste over hidden rows asks', () => {
    const ui = read('DatabaseEditorUI.js');
    assert.match(ui, /taken\.after = JSON\.stringify\(this\.databaseManager\.data\[type\]\)/);
    assert.match(ui, /if \(now !== pending\.after\) \{/);
    assert.match(ui, /Records on this page were edited after the step being undone\. Undo discards those edits too\./);
    assert.match(ui, /if \(copiedEntries\.length > 1 && String\(searchInput\?\.value \|\| ''\)\.trim\(\)\) \{/);
    assert.match(ui, /There is not room after this row for the \{count\} copied records\. Raise the maximum first\./);
});

test('quest rows named by event commands are counted before one is moved or removed', () => {
    const DatabaseQuestEditor = vm.runInNewContext(read('database', 'DatabaseQuestEditor.js') + '\nDatabaseQuestEditor;', { console, window: {} });
    const row = (name, args) => ({ code: 357, indent: 0, parameters: ['RPGReactor', name, '', args] });
    const db = { data: {
        commonEvents: [null, { id: 1, list: [row('QuestObjective', { questId: '3', objective: '2' }), row('QuestObjective', { questId: '3', objective: 'all' }), row('QuestObjective', { questId: '4', objective: '2' })] }],
        troops: [null, { id: 1, pages: [{ list: [row('QuestReward', { questId: 3, reward: 1 })] }] }]
    } };
    const map = { events: [null, { id: 1, pages: [{ list: [row('QuestObjective', { questId: 3, objective: 3 })] }] }] };
    assert.equal(DatabaseQuestEditor.rowReferences(db, map, 3, 'objectives', [2, 3]), 2);
    assert.equal(DatabaseQuestEditor.rowReferences(db, null, 3, 'objectives', [2, 3]), 1);
    assert.equal(DatabaseQuestEditor.rowReferences(db, map, 3, 'rewards', [1]), 1);
    assert.equal(DatabaseQuestEditor.rowReferences(db, map, 3, 'objectives', [1]), 0);
});

test('a common event may have no switch; a switch past the maximum offers the higher maximum', () => {
    const common = read('database', 'DatabaseCommonEventEditor.js');
    assert.match(common, /switchInput\.min = 0;/);
    assert.match(common, /Number\.isInteger\(typed\) && typed >= 0 \? typed : 1/);
    assert.match(common, /SwitchVariablePicker\.offerMaximum\('switch', this\.currentEvent\.switchId,/);
    assert.match(read('database', 'DatabaseTroopEditor.js'), /SwitchVariablePicker\.offerMaximum\('switch', page\.conditions\.switchId,/);
    assert.match(read('event', 'SwitchVariablePicker.js'), /static async offerMaximum\(kind, id, databaseManager, projectController\)/);
    assert.match(runtime('reactor_objects_map.js'), /commonEvent\.switchId === 0/, 'the game runs a common event with switch 0');
});

test('Enable Message Skip ends a wait written into a message; a paste lands above the selection', () => {
    const windows = runtime('reactor_windows.js');
    const wait = windows.slice(windows.indexOf('Window_Message.prototype.updateWait = function'));
    assert.match(wait.slice(0, 700), /\$dataSystem\.optMessageSkip && this\.isTriggered\(\)\) \{\n\s*this\._waitCount = 0;/);
    const list = read('event', 'EventCommandList.js');
    // Above the selection since 2026-12-13 (owner: as in RPG Maker; it went below).
    assert.match(list, /const insertIndex = EventCommandList\.insertAboveIndex\(page\.list, selected\);/);
    assert.match(read('MapEditor3D.js'), /manager\.projectPath === projectPath \? manager\.data\?\.tileset3d : null/, 'the open 3D map draws the Database\'s copy of the 3D tile data');
});
