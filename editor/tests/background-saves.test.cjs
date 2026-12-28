'use strict';
// Saves compressed and written off the main thread (StorageManager.saveJsonInBackground): never at the cost of a save.
// The kill test's child loads this file for its helpers alone.
const test = process.env.RR_SAVE_CHILD ? () => {} : require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..', '..');

/** The runtime's StorageManager on a real folder. `disk` replaces functions of `fs`; `extra` adds globals. */
function loadStorage(dir, disk = {}, extra = {}) {
    const managers = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_managers.js'), 'utf8');
    const start = managers.indexOf('StorageManager.isLocalMode = function'), end = managers.indexOf('StorageManager.fileDirectoryPath = function');
    assert.ok(start >= 0 && end > start);
    const calls = [];
    const watched = new Proxy(fs, {
        get(target, name) {
            if (disk[name]) return disk[name];
            return typeof target[name] === 'function' ? (...args) => { calls.push(name); return target[name](...args); } : target[name];
        }
    });
    const context = Object.assign({
        require: name => name === 'fs' ? watched : require(name), setTimeout, clearTimeout,
        console: { warn() {}, log() {} }, Promise, JSON, Object, Map, Set, Error, String
    }, extra);
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(repoRoot, 'runtime', 'libs', 'pako.min.js'), 'utf8'), context);
    context.Utils = { isNwjs: () => true };
    context.JsonEx = { stringify: JSON.stringify, parse: JSON.parse };
    context.StorageManager = {};
    vm.runInContext(managers.slice(start, end), context);
    const SM = context.StorageManager;
    SM.fileDirectoryPath = () => dir + path.sep;
    SM.filePath = name => path.join(dir, name + '.rrsave');
    return { SM, context, calls };
}

async function withDir(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-background-saves-'));
    try { return await run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const read = (dir, name) => { const { SM } = loadStorage(dir); return SM.loadObject(name); };
const files = dir => fs.readdirSync(dir).sort();
/** Until the save's background work has begun. */
const begun = async SM => { for (let i = 0; i < 20 && !SM._pendingSaves.length; i++) await null; assert.ok(SM._pendingSaves.length); };
const big = n => ({ n, text: Array.from({ length: 20000 }, (_, i) => 'é漢' + (i * 7919) % 1000) });

test('a save is compressed and flushed off the main thread and reads back whole, in the engine\'s own format', async () => {
    await withDir(async dir => {
        const { SM, context, calls } = loadStorage(dir);
        await SM.saveObject('file1', big(1));
        await SM.saveObject('file1', big(2));
        assert.ok(!calls.includes('writeFileSync') && !calls.includes('fsyncSync'), 'nothing written or flushed on the main thread');
        assert.equal(calls.filter(name => name === 'fsync').length, 2);
        assert.deepEqual(files(dir), ['file1.rrsave', 'file1.rrsave_']);
        const text = fs.readFileSync(path.join(dir, 'file1.rrsave'), 'utf8');
        assert.equal(context.pako.inflate(text, { to: 'string' }), JSON.stringify(big(2)), 'what RPG Maker MZ itself would read');
        assert.deepEqual(await read(dir, 'file1'), big(2));
    });
});

test('saves asked for together land in order, each with what it held when asked', async () => {
    await withDir(async dir => {
        const { SM } = loadStorage(dir);
        const order = [], state = { gold: 1 };
        const first = SM.saveObject('file1', state).then(() => order.push('first'));
        state.gold = 2;
        const second = SM.saveObject('file1', state).then(() => order.push('second'));
        const list = SM.saveObject('global', [1]).then(() => order.push('list'));
        state.gold = 3;
        await Promise.all([first, second, list]);
        assert.deepEqual(order, ['first', 'second', 'list']);
        assert.deepEqual(await SM.loadObject('file1'), { gold: 2 });
        fs.rmSync(path.join(dir, 'file1.rrsave'));
        assert.deepEqual(await SM.loadObject('file1'), { gold: 1 }, 'the one before is the backup');
    });
});

test('a load, a look or a delete right after a save finds it on the disk', async () => {
    await withDir(async dir => {
        const { SM } = loadStorage(dir);
        const saving = SM.saveObject('file1', big(5));
        await begun(SM);
        assert.equal(SM.localFileExists('file2'), false);
        assert.equal(SM.isSavePending('file1'), true, 'another name does not hurry it');
        assert.equal(SM.localFileExists('file1'), true);
        assert.equal(SM.isSavePending('file1'), false);
        await saving;
        const again = SM.saveObject('file1', big(6));
        await begun(SM);
        assert.deepEqual(await SM.loadObject('file1'), big(6));
        await again;
        const last = SM.saveObject('file1', big(7));
        await begun(SM);
        SM.removeLocalFile('file1');
        await last;
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal(fs.existsSync(path.join(dir, 'file1.rrsave')), false, 'a deleted save does not come back');
        assert.ok(!files(dir).some(name => name.endsWith('.tmp')), files(dir).join());
    });
});

test('closing the game finishes the open saves, whichever step they are at', async () => {
    for (const step of ['open', 'writeFile', 'fsync', 'close']) {
        await withDir(async dir => {
            let quits = 0, reached;
            const atStep = new Promise(resolve => { reached = resolve; });
            const held = [];
            const nw = { App: { quit: () => { quits++; } } };
            // The step is asked for and does not answer before the player closes the game.
            const { SM } = loadStorage(dir, { [step]: (...args) => { held.push(() => fs[step](...args)); reached(); } }, { nw });
            fs.writeFileSync(path.join(dir, 'file1.rrsave'), 'old');
            const saving = SM.saveObject('file1', big(8));
            const next = SM.saveObject('global', [8]);
            await atStep;
            assert.equal(fs.readFileSync(path.join(dir, 'file1.rrsave'), 'utf8'), 'old', `${step}: the old save is untouched until the new one is whole`);
            nw.App.quit();
            assert.equal(quits, 1);
            assert.equal(SM._pendingSaves.length, 0);
            assert.deepEqual(await read(dir, 'file1'), big(8), step);
            assert.deepEqual(await read(dir, 'global'), [8], step);
            await Promise.all([saving, next]);
            // What the background work still does afterwards changes nothing and leaves nothing behind.
            for (const go of held) go();
            // (A busy machine takes longer than the 60 ms over its files: waited for, up to five seconds.)
            const until = Date.now() + 5000;
            do await new Promise(resolve => setTimeout(resolve, 60)); while (files(dir).some(name => name.endsWith('.tmp')) && Date.now() < until);
            assert.deepEqual(await read(dir, 'file1'), big(8), step);
            assert.ok(!files(dir).some(name => name.endsWith('.tmp')), step + ': ' + files(dir).join());
        });
    }
});

test('a save asked for in the same instant as a close, a reload or a load is there, with its list entry', async () => {
    for (const way of ['quit', 'reload', 'load']) {
        await withDir(async dir => {
            const left = [];
            const nw = { App: { quit: () => left.push('quit') } }, chrome = { runtime: { reload: () => left.push('reload') } };
            const { SM, context } = loadStorage(dir, {}, { nw, chrome });
            // As in a VisuStella game: the step is known to be the engine's from the first read on.
            vm.runInContext('StorageManager.jsonToZip = function(json) { return new Promise(resolve => resolve(pako.deflate(json, { to: "string", level: 1 }))); };', context);
            await SM.loadObject('config').catch(() => null);
            await SM.saveObject('file1', big(1));
            const saving = SM.saveObject('file1', big(2)).then(() => SM.saveObject('global', [2]));
            if (way === 'load') {
                assert.deepEqual(await SM.loadObject('file1'), big(2));
                await saving;
                return;
            }
            if (way === 'quit') nw.App.quit(); else chrome.runtime.reload();
            assert.deepEqual(left, [way]);
            assert.deepEqual(await read(dir, 'file1'), big(2), way);
            await saving;
            assert.deepEqual(await read(dir, 'global'), [2], way);
        });
    }
});

test('reloading the game finishes open saves, and lets the save list follow, before it goes', () => {
    const managers = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_managers.js'), 'utf8');
    const start = managers.indexOf('SceneManager.reloadGame = function');
    const steps = [], timers = [];
    let open = true;
    const context = { SceneManager: {}, Utils: { isNwjs: () => true }, chrome: { runtime: { reload: () => steps.push('reload') } },
        StorageManager: { closeSaves: () => { steps.push('close'); return open; } }, setTimeout: run => timers.push(run) };
    vm.runInNewContext(managers.slice(start, managers.indexOf('SceneManager.showDevTools', start)), context);
    context.SceneManager.reloadGame();
    assert.deepEqual(steps, ['close']);
    timers[0]();
    assert.deepEqual(steps, ['close', 'reload']);
    open = false;
    context.SceneManager.reloadGame();
    assert.deepEqual(steps, ['close', 'reload', 'close', 'reload']);
});

test('a background step that fails is made up for on the spot; when that fails too the last save stands', async () => {
    const fails = (...args) => args[args.length - 1](new Error('disk trouble'));
    for (const step of ['open', 'writeFile', 'fsync']) {
        await withDir(async dir => {
            const { SM } = loadStorage(dir, { [step]: fails });
            await SM.saveObject('file1', big(1));
            await SM.saveObject('file1', big(2));
            assert.deepEqual(await read(dir, 'file1'), big(2), step);
            await new Promise(resolve => setTimeout(resolve, 30));
            assert.deepEqual(files(dir), ['file1.rrsave', 'file1.rrsave_'], step);
        });
    }
    await withDir(async dir => {
        const good = loadStorage(dir).SM;
        await good.saveObject('file1', big(1));
        const { SM } = loadStorage(dir, { fsync: fails, fsyncSync: () => { throw new Error('disk full'); } });
        await assert.rejects(SM.saveObject('file1', big(2)), /disk full/);
        assert.deepEqual(await read(dir, 'file1'), big(1));
        await new Promise(resolve => setTimeout(resolve, 30));
        assert.deepEqual(files(dir), ['file1.rrsave']);
    });
    // The new file cannot take its place (a virus scanner holds it): the old one is put back.
    await withDir(async dir => {
        await loadStorage(dir).SM.saveObject('file1', big(1));
        const { SM } = loadStorage(dir, { renameSync: (from, to) => { if (from.endsWith('.tmp')) throw new Error('held'); fs.renameSync(from, to); } });
        await assert.rejects(SM.saveObject('file1', big(2)), /held/);
        assert.deepEqual(await read(dir, 'file1'), big(1));
        assert.ok(!files(dir).some(name => name.endsWith('.tmp')));
    });
});

test('a whole save is under its own name at every step of the swap; a disk without hard links swaps as before', async () => {
    for (const links of [true, false]) {
        await withDir(async dir => {
            const missing = [], file = path.join(dir, 'file1.rrsave');
            const look = name => (...args) => { const done = fs[name](...args); if (!fs.existsSync(file)) missing.push(name); return done; };
            const { SM } = loadStorage(dir, { unlinkSync: look('unlinkSync'), renameSync: look('renameSync'),
                linkSync: links ? look('linkSync') : () => { throw new Error('EPERM'); } });
            for (let n = 1; n <= 3; n++) await SM.saveObject('file1', big(n));
            assert.deepEqual(missing, links ? [] : ['renameSync', 'renameSync']);
            assert.deepEqual(files(dir), ['file1.rrsave', 'file1.rrsave_']);
            assert.deepEqual(await SM.loadObject('file1'), big(3));
            fs.writeFileSync(file, '');
            assert.deepEqual(await SM.loadObject('file1'), big(2), 'the one before is still the backup');
        });
    }
    // Only the backup is left (a kill of an older engine): it stays until the new save is in place.
    await withDir(async dir => {
        const file = path.join(dir, 'file1.rrsave');
        await loadStorage(dir).SM.saveObject('file1', big(1));
        fs.renameSync(file, file + '_');
        const { SM } = loadStorage(dir, { renameSync: () => { throw new Error('held'); } });
        await assert.rejects(SM.saveObject('file1', big(2)));
        assert.ok(fs.existsSync(file + '_'));
    });
});

test('a background step that never answers does not hold the save for ever', async () => {
    await withDir(async dir => {
        const { SM } = loadStorage(dir, { writeFile() {} });
        SM.BACKGROUND_SAVE_PATIENCE_MS = 40;
        await SM.saveObject('file1', big(3));
        assert.deepEqual(await read(dir, 'file1'), big(3));
    });
});

test('a plugin\'s own save step is used; one that only writes the engine\'s compression out again is recognised', async () => {
    const plain = async (dir, change) => {
        const made = loadStorage(dir);
        change(made.SM, made.context);
        await made.SM.saveObject('file1', { gold: 7 });
        await made.SM.saveObject('file1', { gold: 8 });
        return made.calls.includes('writeFileSync');
    };
    await withDir(async dir => {
        const seen = [];
        assert.equal(await plain(dir, SM => { const old = SM.saveToLocalFile; SM.saveToLocalFile = function(name, zip) { seen.push(name); return old.call(this, name, zip); }; }), true);
        assert.deepEqual(seen, ['file1', 'file1']);
        assert.equal(await plain(dir, SM => { SM.BACKGROUND_SAVES = false; }), true);
        // Wraps the engine's: called for every save, and for nothing else.
        let wrapped = 0;
        assert.equal(await plain(dir, SM => { const old = SM.jsonToZip; SM.jsonToZip = function(json) { wrapped++; return old.call(this, json); }; }), true);
        assert.equal(wrapped, 2);
        const written = body => (SM, context) => { vm.runInContext(`StorageManager.jsonToZip = function(json) { return new Promise((resolve, reject) => { try { ${body} } catch (e) { reject(e); } }); };`, context); };
        assert.equal(await plain(dir, written('const zip = pako.deflate(json, { to: "string", level: 1 }); if (zip.length >= 50000) { } resolve(zip);')), false);
        assert.deepEqual(await read(dir, 'file1'), { gold: 8 });
        assert.equal(await plain(dir, written('resolve("key" + pako.deflate(json, { to: "string", level: 1 }));')), true, 'an own format is kept');
        assert.ok(fs.readFileSync(path.join(dir, 'file1.rrsave'), 'utf8').startsWith('key'));
    });
});

test('a game killed at any moment of saving still has a whole save, never older than the last one it was told of', async () => {
    const child = `
        const { loadStorage } = require(${JSON.stringify(__filename)});
        const { SM } = loadStorage(process.argv[1]);
        const big = ${big};
        (async () => { for (let n = 1; ; n++) { await SM.saveObject('file1', big(n)); process.stdout.write(n + '\\n'); } })();`;
    await Promise.all([90, 130, 170, 210, 250, 290].map(ms => withDir(async dir => {
        const game = spawn(process.execPath, ['-e', child, dir], { stdio: ['ignore', 'pipe', 'inherit'], env: Object.assign({}, process.env, { NODE_TEST_CONTEXT: '', NODE_OPTIONS: '', RR_SAVE_CHILD: '1' }) });
        let told = '';
        const first = new Promise(resolve => game.stdout.on('data', data => { told += data; resolve(); }));
        const gone = new Promise(resolve => game.on('close', resolve));
        await first;
        await new Promise(resolve => setTimeout(resolve, ms));
        game.kill('SIGKILL');
        await gone;
        const last = Number(told.trim().split('\n').pop());
        const save = await read(dir, 'file1');
        assert.ok(save.n >= last, `${save.n} read, ${last} was done`);
        assert.deepEqual(save, big(save.n));
    })));
});

module.exports = { loadStorage };
