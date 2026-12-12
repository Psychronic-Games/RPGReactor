// An RPG Maker MV or MZ project still on RPG Maker's runtime is offered the Reactor runtime when it opens,
// with a backup of the whole project first (zip or folder copy beside it, or none); kept, it is not asked again.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const repoRoot = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

function projectManager() {
    const ProjectManager = vm.runInNewContext(`${read('src/ProjectManager.js')}\nProjectManager;`, {
        RRJson: require('../src/utils/JsonFiles.js'), console, process, require, nw: {}
    });
    const pm = new ProjectManager();
    pm.fs = fs;
    pm.path = path;
    return pm;
}

/** An MV project as RPG Maker leaves it, in a folder of its own under a fresh parent. */
function mvProject(core = 'rpg_core.js') {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-runtime-upgrade-'));
    const project = path.join(parent, 'My Game');
    const write = (rel, data) => { fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true }); fs.writeFileSync(path.join(project, rel), data); };
    write('Game.rpgproject', 'RPGMV 1.6.2');
    write('index.html', '<script src="js/main.js"></script>');
    write(`js/${core}`, '// core');
    write('js/main.js', '// main');
    write('js/plugins.js', 'var $plugins = [];');
    write('js/libs/pixi.js', '// pixi');
    write('data/System.json', JSON.stringify({ gameTitle: 'Ünïcode Game' }));
    write('data/Map001.json', '{"a":1}'.repeat(5000));
    write('img/pictures/sky.png', Buffer.alloc(4096, 7));
    write('.rpgreactor.lock', '{}');
    return { parent, project };
}

/** The entries of a zip by name, inflated, read through its central directory. */
function readZip(file) {
    const data = fs.readFileSync(file);
    const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = data.readUInt16LE(end + 10);
    let at = data.readUInt32LE(end + 16);
    const entries = {};
    for (let i = 0; i < count; i++) {
        const method = data.readUInt16LE(at + 10), size = data.readUInt32LE(at + 20), nameLength = data.readUInt16LE(at + 28);
        const crc = data.readUInt32LE(at + 16), offset = data.readUInt32LE(at + 42);
        const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8');
        const localNameLength = data.readUInt16LE(offset + 26), localExtra = data.readUInt16LE(offset + 28);
        const body = data.subarray(offset + 30 + localNameLength + localExtra, offset + 30 + localNameLength + localExtra + size);
        const content = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
        assert.equal(zlib.crc32(content) >>> 0, crc, `${name} checksum`);
        entries[name] = { content, method };
        at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    }
    return entries;
}

test('an MV or MZ project on RPG Maker\'s corescript needs the Reactor runtime; a Reactor one does not', () => {
    const pm = projectManager();
    const mv = mvProject();
    const mz = mvProject('rmmz_core.js');
    assert.equal(pm.needsReactorRuntime(mv.project), true);
    assert.equal(pm.needsReactorRuntime(mz.project), true);
    fs.writeFileSync(path.join(mz.project, 'index.html'), '<script src="js/reactor_main.js"></script>');
    assert.equal(pm.needsReactorRuntime(mz.project), false, 'its index loads the Reactor runtime');
    fs.rmSync(path.join(mv.project, 'js', 'rpg_core.js'));
    assert.equal(pm.needsReactorRuntime(mv.project), false, 'no corescript: nothing to offer');
    fs.rmSync(mv.parent, { recursive: true, force: true });
    fs.rmSync(mz.parent, { recursive: true, force: true });
});

test('the zip backup holds the whole project under its folder name, beside it, without the editor lock', async () => {
    const pm = projectManager();
    const { parent, project } = mvProject();
    const steps = [];
    const result = await pm.backupProject(project, 'zip', { onProgress: step => steps.push(step) });
    assert.equal(result.ok, true, result.error);
    assert.match(path.basename(result.path), /^My Game backup \d{4}-\d{2}-\d{2}\.zip$/);
    assert.equal(path.dirname(result.path), parent);
    const entries = readZip(result.path);
    const names = Object.keys(entries).sort();
    assert.equal(names.length, 9);
    assert.ok(names.every(name => name.startsWith('My Game/')));
    assert.ok(!names.includes('My Game/.rpgreactor.lock'));
    assert.equal(entries['My Game/data/Map001.json'].content.toString(), '{"a":1}'.repeat(5000));
    assert.equal(entries['My Game/data/Map001.json'].method, 8, 'text is compressed');
    assert.equal(entries['My Game/img/pictures/sky.png'].method, 0, 'a picture is stored as it is');
    assert.deepEqual(entries['My Game/img/pictures/sky.png'].content, Buffer.alloc(4096, 7));
    assert.equal(steps.length, 9);
    assert.equal(steps.at(-1).bytesDone, steps.at(-1).bytes);
    fs.rmSync(parent, { recursive: true, force: true });
});

test('the folder backup copies the project beside it; a second backup the same day takes the next name', async () => {
    const pm = projectManager();
    const { parent, project } = mvProject();
    const first = await pm.backupProject(project, 'folder');
    const second = await pm.backupProject(project, 'folder');
    assert.match(path.basename(first.path), /^My Game \(backup \d{4}-\d{2}-\d{2}\)$/);
    assert.match(path.basename(second.path), /^My Game \(backup \d{4}-\d{2}-\d{2} 2\)$/);
    assert.equal(fs.readFileSync(path.join(first.path, 'js', 'rpg_core.js'), 'utf8'), '// core');
    assert.equal(fs.existsSync(path.join(first.path, '.rpgreactor.lock')), false);
    fs.rmSync(parent, { recursive: true, force: true });
});

test('a stopped backup leaves nothing behind', async () => {
    const pm = projectManager();
    const { parent, project } = mvProject();
    for (const kind of ['zip', 'folder']) {
        let asked = 0;
        const result = await pm.backupProject(project, kind, { shouldStop: () => ++asked > 3 });
        assert.deepEqual({ ...result }, { ok: false, stopped: true });
    }
    assert.deepEqual(fs.readdirSync(parent), ['My Game']);
    fs.rmSync(parent, { recursive: true, force: true });
});

/** Just enough of a document for the dialog: elements, attributes, listeners, clicks. */
function fakeDocument() {
    const listeners = [];
    const byId = new Map();
    const element = tag => {
        const el = {
            tagName: tag.toUpperCase(), children: [], parent: null, attributes: {}, style: {}, listeners: {},
            textContent: '', hidden: false, disabled: false, checked: false, isConnected: true,
            set id(value) { this._id = value; byId.set(value, this); }, get id() { return this._id; },
            setAttribute(name, value) { this.attributes[name] = String(value); },
            getAttribute(name) { return this.attributes[name] ?? null; },
            append(...nodes) { for (const node of nodes) this.appendChild(node); },
            appendChild(node) { node.parent = this; this.children.push(node); return node; },
            remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; },
            addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
            click() {
                if (this.disabled) return;
                if (this.type === 'radio') this.checked = true;
                for (const fn of this.listeners.click || []) fn({ detail: 1 });
            },
            focus() { doc.activeElement = this; }
        };
        return el;
    };
    const doc = {
        body: element('body'), activeElement: null,
        createElement: element,
        addEventListener: (type, fn) => listeners.push(fn),
        removeEventListener: (type, fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
        byId: id => byId.get(id),
        open: () => doc.body.children.length > 0
    };
    // The radios of one group: checking one clears the others.
    const createElement = doc.createElement;
    doc.createElement = tag => {
        const el = createElement(tag);
        if (tag === 'input') {
            const click = el.click;
            el.click = function () { for (const other of byId.values()) if (other.type === 'radio' && other.name === this.name) other.checked = false; click.call(this); };
        }
        return el;
    };
    return doc;
}

function loadDialog(doc) {
    const root = { document: doc, I18n: null, RRKeyboardNavigation: null };
    vm.runInNewContext(read('src/RuntimeUpgradeDialog.js'), { globalThis: root, window: root, module: undefined });
    return root.RRRuntimeUpgradeDialog;
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('keeping RPG Maker\'s runtime closes the offer without touching anything', async () => {
    const doc = fakeDocument();
    let ran = false;
    const answer = loadDialog(doc).show({ projectName: 'My Game', engine: 'RPG Maker MV', upgrade: async () => { ran = true; return { ok: true }; } });
    await tick();
    assert.equal(doc.byId('rr-runtime-upgrade-keep').textContent, 'Keep the RPG Maker MV Runtime');
    doc.byId('rr-runtime-upgrade-keep').click();
    assert.deepEqual({ ...await answer }, { upgraded: false });
    assert.equal(ran, false);
    assert.equal(doc.open(), false);
});

test('upgrading runs the chosen backup; a failure keeps the dialog open with its reason', async () => {
    const doc = fakeDocument();
    const asked = [];
    let fail = true;
    const answer = loadDialog(doc).show({
        projectName: 'My Game', engine: 'RPG Maker MZ',
        upgrade: async (backup, report) => { asked.push(backup); report(0.5, 'half'); return fail ? { ok: false, error: 'disk full' } : { ok: true, archivedTo: 'x.zip' }; }
    });
    await tick();
    assert.equal(doc.byId('rr-runtime-upgrade-zip').checked, true, 'the zip is the default');
    doc.byId('rr-runtime-upgrade-run').click();
    await tick();
    assert.equal(doc.open(), true);
    assert.ok(JSON.stringify(doc.body.children[0], (key, value) => key === 'parent' ? undefined : value).includes('disk full'));
    doc.byId('rr-runtime-upgrade-folder').click();
    fail = false;
    doc.byId('rr-runtime-upgrade-run').click();
    const result = await answer;
    assert.equal(result.upgraded, true);
    assert.equal(result.result.archivedTo, 'x.zip');
    assert.deepEqual(asked, ['zip', 'folder']);
});

test('Stop during a backup is passed to the work, and the offer stays open', async () => {
    const doc = fakeDocument();
    let release;
    const answer = loadDialog(doc).show({
        projectName: 'My Game', engine: 'RPG Maker MV',
        upgrade: (backup, report, stopped) => new Promise(resolve => { release = () => resolve(stopped() ? { ok: false, stopped: true } : { ok: true }); })
    });
    await tick();
    doc.byId('rr-runtime-upgrade-run').click();
    await tick();
    assert.equal(doc.byId('rr-runtime-upgrade-keep').textContent, 'Stop');
    assert.equal(doc.byId('rr-runtime-upgrade-run').disabled, true);
    doc.byId('rr-runtime-upgrade-keep').click();
    release();
    await tick();
    assert.equal(doc.open(), true, 'a stopped backup asks again');
    assert.equal(doc.byId('rr-runtime-upgrade-keep').textContent, 'Keep the RPG Maker MV Runtime');
    doc.byId('rr-runtime-upgrade-keep').click();
    assert.equal((await answer).upgraded, false);
});

test('opening a project asks before its database is read; a kept runtime is remembered, the Build menu asks again', () => {
    const controller = read('src/ProjectController.js');
    assert.match(controller, /async populateProjectUI\(\) \{[\s\S]{0,300}await this\._offerRuntimeUpgrade\(\);[\s\S]{0,200}refreshReactorRuntime/);
    assert.match(controller, /if \(!options\.fromMenu && this\._runtimeUpgradeDeclined\(project\.path\)\) return false;/);
    assert.match(controller, /if \(!options\.fromMenu\) this\._runtimeUpgradeDeclined\(project\.path, true\);/);
    assert.match(controller, /async installReactorRuntime\(\) \{[\s\S]{0,900}pm\.needsReactorRuntime\?\.\(projectPath\)[\s\S]{0,120}this\._offerRuntimeUpgrade\(\{ fromMenu: true \}\)/);
    assert.match(read('index.html'), /<script src="src\/RuntimeUpgradeDialog\.js"><\/script>/);
});
