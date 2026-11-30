'use strict';
// RPG Reactor's save names: <name>.rrsave on disk and rrsave.<gameId>.<name> on the web (runtime/reactor_managers.js,
// StorageManager). Saves under RPG Maker MZ's names (.rmmzsave, rmmzsave.<gameId>.<name>) are still read while they
// are the only copy, and the next save of that name replaces them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const workspaceRoot = path.resolve(__dirname, '..', '..');

function scratch(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-saves-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir + path.sep;
}

function forage() {
    const items = new Map();
    return {
        items,
        getItem: key => Promise.resolve(items.has(key) ? items.get(key) : null),
        setItem: (key, value) => { items.set(key, value); return Promise.resolve(value); },
        removeItem: key => { items.delete(key); return Promise.resolve(); },
        keys: () => Promise.resolve([...items.keys()])
    };
}

/** StorageManager from the runtime, saving into `dir` (local) or a fake localforage (web). */
function storage(dir, { local = true, mvCompat = false } = {}) {
    const source = fs.readFileSync(path.join(workspaceRoot, 'runtime', 'reactor_managers.js'), 'utf8');
    const start = source.indexOf('function StorageManager()');
    const end = source.indexOf('//-----------------------------------------------------------------------------\n// FontManager', start);
    const context = { console, require, setTimeout, Utils: { isNwjs: () => local }, localforage: forage(), $dataSystem: { advanced: { gameId: 7 } } };
    vm.runInNewContext(source.slice(start, end), context);
    const SM = context.StorageManager;
    SM.fileDirectoryPath = () => dir;
    if (mvCompat) {
        const compat = fs.readFileSync(path.join(workspaceRoot, 'runtime', 'reactor_mv_compat.js'), 'utf8');
        const from = compat.indexOf('    function installStorageManagerCompatibility()');
        const to = compat.indexOf('\n    function installInterpreterCompatibility()', from);
        vm.runInNewContext(`(function() { const global = globalThis; const mvGameSemantics = false; ${compat.slice(from, to)}; installStorageManagerCompatibility(); })()`, context);
    }
    return { SM, forage: context.localforage };
}

const exists = (dir, name) => fs.existsSync(dir + name);

test('a new save is <name>.rrsave', async t => {
    const dir = scratch(t), { SM } = storage(dir);
    await SM.saveZip('file1', 'one');
    assert.deepEqual(fs.readdirSync(dir), ['file1.rrsave']);
    assert.equal(await SM.loadZip('file1'), 'one');
});

test('a save under MZ\'s name is read, and the next save replaces it', async t => {
    const dir = scratch(t), { SM } = storage(dir);
    fs.writeFileSync(dir + 'file2.rmmzsave', 'old');
    fs.writeFileSync(dir + 'config.rmmzsave', 'options');
    assert.equal(SM.exists('file2'), true);
    assert.equal(await SM.loadZip('file2'), 'old');
    await SM.saveZip('file2', 'new');
    assert.ok(exists(dir, 'file2.rrsave') && !exists(dir, 'file2.rmmzsave'));
    assert.equal(await SM.loadZip('file2'), 'new');
    assert.equal(await SM.loadZip('config'), 'options', 'the others stay as they were until saved');
});

test('with both names the RPG Reactor copy is read; deleting a save deletes both', async t => {
    const dir = scratch(t), { SM } = storage(dir);
    fs.writeFileSync(dir + 'file3.rmmzsave', 'stale');
    fs.writeFileSync(dir + 'file3.rrsave', 'current');
    assert.equal(await SM.loadZip('file3'), 'current');
    SM.remove('file3');
    assert.equal(SM.exists('file3'), false);
    assert.deepEqual(fs.readdirSync(dir), []);
});

test('a plugin\'s own filePath that keeps MZ\'s name is left to it', async t => {
    const dir = scratch(t), { SM } = storage(dir);
    SM.filePath = saveName => dir + saveName + '.rmmzsave';
    await SM.saveZip('file4', 'kept');
    assert.deepEqual(fs.readdirSync(dir), ['file4.rmmzsave']);
});

test('in an MZ game under the MV compatibility layer an old save still moves to the new name', async t => {
    const dir = scratch(t), { SM } = storage(dir, { mvCompat: true });
    fs.writeFileSync(dir + 'file5.rmmzsave', 'old');
    assert.equal(await SM.loadZip('file5'), 'old');
    await SM.saveZip('file5', 'new');
    assert.deepEqual(fs.readdirSync(dir), ['file5.rrsave']);
});

test('on the web: rrsave.<gameId>.<name>, the MZ key read while it is the only copy and dropped on the next save', async t => {
    const { SM, forage } = storage(scratch(t), { local: false });
    forage.items.set('rmmzsave.7.file1', 'old');
    await SM.updateForageKeys();
    assert.equal(SM.exists('file1'), true);
    assert.equal(await SM.loadZip('file1'), 'old');
    await SM.saveZip('file1', 'new');
    assert.equal(forage.items.get('rrsave.7.file1'), 'new');
    assert.equal(forage.items.has('rmmzsave.7.file1'), false);
    await SM.remove('file1');
    assert.equal(SM.exists('file1'), false);
});
