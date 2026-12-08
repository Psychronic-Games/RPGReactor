'use strict';
// The pre-release audit of saving (2026-12-06): the editor's whole save and its database files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const editorRoot = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(editorRoot, relative), 'utf8');
const quiet = { log() {}, debug() {}, warn() {}, error() {}, info() {} };
const globals = () => ({ RRJson: require('../src/utils/JsonFiles.js'), console: quiet, process, require, nw: {} });

async function withProject(run) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-save-audit-'));
    fs.mkdirSync(path.join(root, 'data'));
    try { return await run(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('a database file missing when the project opened is not written empty by a save, unless it is edited', async () => {
    const DatabaseManager = vm.runInNewContext(`${read('src/DatabaseManager.js')}\nDatabaseManager;`, globals());
    await withProject(async root => {
        const data = path.join(root, 'data');
        // Every standard file but Actors (a sync still arriving).
        for (const name of ['System.json', ...DatabaseManager.RECORD_LISTS]) {
            if (name === 'Actors.json') continue;
            fs.writeFileSync(path.join(data, name), JSON.stringify(name === 'System.json' ? { gameTitle: 'Test', versionId: 1 } : [null]));
        }
        const manager = new DatabaseManager();
        manager.fs = fs; manager.path = path;
        assert.equal(await manager.loadAllData(root), true);
        assert.deepEqual([...manager.missingAtLoad], ['actors']);
        manager.data.items.push({ id: 1, name: 'Potion' });
        assert.equal(await manager.saveAllData(root), true);
        assert.equal(fs.existsSync(path.join(data, 'Actors.json')), false, 'not written empty');
        assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'Items.json'), 'utf8'))[1].name, 'Potion', 'the edit is saved');
        // Edited, it is the author's and is written.
        manager.data.actors.push({ id: 1, name: 'Hero' });
        assert.equal(await manager.saveAllData(root), true);
        assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'Actors.json'), 'utf8'))[1].name, 'Hero');
    });
    // A data folder with none of them is a new project's: written whole.
    await withProject(async root => {
        const manager = new DatabaseManager();
        manager.fs = fs; manager.path = path;
        assert.equal(await manager.loadAllData(root), true);
        assert.equal(manager.missingAtLoad.size, 0);
        assert.equal(await manager.saveAllData(root), true);
        assert.ok(fs.existsSync(path.join(root, 'data', 'Actors.json')));
    });
});

test('a database file that does not parse is named when the project fails to open', async () => {
    const DatabaseManager = vm.runInNewContext(`${read('src/DatabaseManager.js')}\nDatabaseManager;`, globals());
    await withProject(async root => {
        fs.writeFileSync(path.join(root, 'data', 'Troops.json'), '[null, {"id": 1,');
        const manager = new DatabaseManager();
        manager.fs = fs; manager.path = path;
        assert.equal(await manager.loadAllData(root), false);
        assert.match(manager.lastLoadError.message, /Troops\.json/);
    });
    assert.match(read('src/ProjectController.js'), /lastLoadError\?\.message/);
});

test('Ctrl+S and Playtest save the plugin list and the Database page\'s own work, and keep the model files they saved', async () => {
    const calls = [];
    const window = {
        addEventListener() {}, removeEventListener() {},
        reactor: {
            pluginManager: { isDirty: () => !calls.includes('plugins'), savePlugins: async ({ quiet }) => { calls.push(quiet ? 'plugins' : 'plugins-loud'); return true; } },
            databaseEditorUI: {
                pending: true,
                hasPendingPageWork() { return this.pending; },
                async savePendingPageWork() { calls.push('page'); this.pending = false; return true; },
                takeDatabaseSnapshot() { calls.push('snapshot'); },
                keepSavedPageFiles() { calls.push('keep'); }
            }
        }
    };
    const document = { activeElement: null, getElementById: id => (id === 'database-viewer' ? { classList: { contains: () => true } } : null) };
    const ProjectController = vm.runInNewContext(`${read('src/ProjectController.js')}\nProjectController;`, { ...globals(), window, document });
    const controller = new ProjectController(
        { saveProject: async () => { calls.push('project'); return true; } },
        { data: { system: {} }, isDirty: () => false, saveAllData: async () => { calls.push('database'); return true; } },
        { updateStatus() {} });
    controller.projectLoaded = true;
    controller.currentProject = { path: '/project', name: 'Test', maps: [] };
    controller.updateWindowTitle = () => {};
    assert.equal(controller.hasUnsavedChanges(), true, 'the exit prompt counts the page work and the plugin list');
    assert.equal(await controller.saveAll(), true);
    assert.deepEqual(calls, ['page', 'plugins', 'database', 'project', 'snapshot', 'keep']);
    assert.equal(controller.hasUnsavedChanges(), false);
    // A page that could not be saved stops the save.
    calls.length = 0;
    window.reactor.databaseEditorUI.pending = true;
    window.reactor.databaseEditorUI.savePendingPageWork = async () => false;
    controller.uiManager.showAlert = async () => calls.push('alert');
    assert.equal(await controller.saveAll(), false);
    assert.deepEqual(calls, ['alert']);
});

test('a new project gets a Game ID of its own, so its web saves are not another game\'s', async () => {
    const ProjectManager = vm.runInNewContext(`${read('src/ProjectManager.js')}\nProjectManager;`, globals());
    const manager = new ProjectManager();
    await withProject(async root => {
        fs.writeFileSync(path.join(root, 'data', 'System.json'), JSON.stringify({ gameTitle: 'Demo', advanced: { gameId: 45388004, fontSize: 26 } }));
        manager.updateCopiedTemplateProject(root, 'My Game', '0.99.8.3');
        const system = JSON.parse(fs.readFileSync(path.join(root, 'data', 'System.json'), 'utf8'));
        assert.notEqual(system.advanced.gameId, 45388004, 'not the template\'s');
        assert.match(String(system.advanced.gameId), /^\d{8}$/);
        assert.equal(system.advanced.fontSize, 26, 'the rest of its settings kept');
    });
    assert.match(String(manager.getStarterSystem('Blank').advanced.gameId), /^\d{8}$/, 'a blank project too (it was 0)');
});
