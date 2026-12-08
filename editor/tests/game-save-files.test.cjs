'use strict';
// The pre-release audit of saving (2026-12-06): how a desktop game writes and reads its save files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const managers = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_managers.js'), 'utf8');
const slice = (from, to) => {
    const start = managers.indexOf(from), end = managers.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return managers.slice(start, end);
};

/** The runtime's StorageManager and the save list's DataManager parts, on a real folder. */
function loadStorage(dir) {
    const context = { require, console: { warn() {}, log() {} }, Promise, JSON, Date, String, Number, Object, Math, Array, Error };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(repoRoot, 'runtime', 'libs', 'pako.min.js'), 'utf8'), context);
    context.Utils = { isNwjs: () => true };
    context.JsonEx = { stringify: JSON.stringify, parse: JSON.parse };
    context.StorageManager = {};
    context.DataManager = { maxSavefiles: () => 20, makeSavename: id => 'file' + id, PLAYTEST_CHECKPOINT_ID: 'checkpoint', LEGACY_PLAYTEST_CHECKPOINT_ID: 99 };
    vm.runInContext(slice('StorageManager.isLocalMode = function', 'StorageManager.fileDirectoryPath = function'), context);
    vm.runInContext(slice('DataManager.loadGlobalInfo = function', 'DataManager.isGlobalInfoLoaded = function'), context);
    vm.runInContext(slice('DataManager.savefileExists = function', 'DataManager.loadGame = function'), context);
    const SM = context.StorageManager;
    SM.isLocalMode = () => true;
    SM.fileDirectoryPath = () => dir + path.sep;
    SM.filePath = name => path.join(dir, name + '.rrsave');
    return context;
}

async function withDir(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-game-saves-'));
    try { return await run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a save is written beside the old one and put in its place; the old one is kept and read when the new one cannot be', async () => {
    await withDir(async dir => {
        const { StorageManager: SM } = loadStorage(dir);
        await SM.saveObject('file1', { gold: 10 });
        await SM.saveObject('file1', { gold: 20 });
        assert.deepEqual(await SM.loadObject('file1'), { gold: 20 });
        assert.deepEqual(fs.readdirSync(dir).sort(), ['file1.rrsave', 'file1.rrsave_'], 'no temp file left, the previous save kept');
        // Cut short (a power cut emptied it, or half of it is there): the previous save comes back.
        fs.writeFileSync(path.join(dir, 'file1.rrsave'), '');
        assert.deepEqual(await SM.loadObject('file1'), { gold: 10 });
        fs.writeFileSync(path.join(dir, 'file1.rrsave'), 'eJzLSM3JyQcABiwCFQ=='.slice(0, 7));
        assert.deepEqual(await SM.loadObject('file1'), { gold: 10 });
        // Gone between the two renames: the previous save comes back.
        fs.rmSync(path.join(dir, 'file1.rrsave'));
        assert.deepEqual(await SM.loadObject('file1'), { gold: 10 });
        // With no previous copy the error stands.
        await assert.rejects(SM.loadObject('file2'));
    });
});

test('a write that fails leaves the last save as it was', async () => {
    await withDir(async dir => {
        const { StorageManager: SM } = loadStorage(dir);
        await SM.saveObject('file1', { gold: 10 });
        SM.fsFlush = () => { throw new Error('disk full'); };
        await assert.rejects(SM.saveObject('file1', { gold: 20 }));
        assert.deepEqual(await SM.loadObject('file1'), { gold: 10 });
        assert.ok(!fs.readdirSync(dir).some(name => name.endsWith('.tmp')), 'the half-written file is removed');
    });
});

test('save files missing from a lost or damaged save list are listed again from the saves themselves', async () => {
    await withDir(async dir => {
        const context = loadStorage(dir), { StorageManager: SM, DataManager: DM } = context;
        context.$dataSystem = { gameTitle: 'Haven' };
        await SM.saveObject('file1', { system: { _framesOnSave: 60 * 3725 } });
        await SM.saveObject('file3', { system: { _framesOnSave: 60 } });
        fs.writeFileSync(path.join(dir, 'global.rrsave'), 'not a save list');
        const saved = [];
        SM.saveObject = (name, value) => { saved.push([name, JSON.parse(JSON.stringify(value))]); return Promise.resolve(); };
        DM.loadGlobalInfo();
        for (let i = 0; i < 50 && !DM._globalInfo; i++) await new Promise(resolve => setTimeout(resolve, 5));
        assert.equal(DM._globalInfo[1].playtime, '01:02:05');
        assert.equal(DM._globalInfo[1].title, 'Haven');
        assert.equal(DM._globalInfo[3].playtime, '00:00:01');
        assert.equal(DM._globalInfo[2], undefined);
        assert.equal(saved.length, 1, 'the rebuilt list is written');
        assert.equal(saved[0][0], 'global');
        assert.equal(saved[0][1][1].title, 'Haven');
    });
});
