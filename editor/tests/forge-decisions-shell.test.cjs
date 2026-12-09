'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const ProjectTools = require(path.join(editorRoot, 'src', 'forge', 'ProjectTools', 'ProjectTools.js'));
const ForgeDesigns = require(path.join(editorRoot, 'src', 'forge', 'ForgeDesigns.js'));

const ARRAY_FILES = [
    'Actors.json', 'Classes.json', 'Skills.json', 'Items.json', 'Weapons.json',
    'Armors.json', 'Enemies.json', 'Troops.json', 'States.json', 'Animations.json',
    'Tilesets.json', 'CommonEvents.json'
];

function makeMiniDom() {
    const forgeListeners = [];
    const forgeWindow = {
        addEventListener(type, fn) { if (type === 'message') forgeListeners.push(fn); },
        removeEventListener(type, fn) {
            if (type !== 'message') return;
            const idx = forgeListeners.indexOf(fn);
            if (idx >= 0) forgeListeners.splice(idx, 1);
        }
    };
    const forgeDoc = { defaultView: forgeWindow };

    function makeNode(tag) {
        const listeners = new Map();
        const node = {
            tagName: String(tag || 'DIV').toUpperCase(),
            className: '',
            textContent: '',
            innerHTML: '',
            style: { cssText: '' },
            attrs: {},
            children: [],
            parentNode: null,
            ownerDocument: forgeDoc,
            contentWindow: { postMessage() {} },
            setAttribute(k, v) { this.attrs[k] = String(v); },
            getAttribute(k) { return this.attrs[k]; },
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            click() {
                const fns = listeners.get('click') || [];
                return fns.map(fn => fn({ target: node }));
            },
            appendChild(child) {
                child.parentNode = this;
                child.ownerDocument = this.ownerDocument;
                this.children.push(child);
                return child;
            },
            removeChild(child) {
                const idx = this.children.indexOf(child);
                if (idx >= 0) this.children.splice(idx, 1);
                child.parentNode = null;
                return child;
            },
            querySelector(sel) {
                if (sel === '#pt-list') {
                    const list = makeNode('div');
                    this._listNode = list;
                    return list;
                }
                return null;
            },
            findButtonByText(label) {
                if (this.tagName === 'BUTTON' && this.textContent === label) return this;
                for (const c of this.children) {
                    const found = c.findButtonByText(label);
                    if (found) return found;
                }
                return null;
            }
        };
        return node;
    }

    return {
        forgeDoc,
        forgeListeners,
        document: { createElement: (tag) => makeNode(tag) },
        root: makeNode('div')
    };
}

function makeProjectToolsHarness() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pt-decisions-'));
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
    fs.writeFileSync(path.join(root, 'tools', 'SampleTool.html'), '<h1>Sample</h1>', 'utf8');

    const systemData = {
        versionId: 1,
        gameTitle: 'Decisions Test',
        partyMembers: [1],
        switches: ['', 'IntroDone'],
        variables: ['', 'Score']
    };
    fs.writeFileSync(path.join(root, 'data', 'System.json'), JSON.stringify(systemData, null, 2), 'utf8');
    for (const file of ARRAY_FILES) {
        fs.writeFileSync(
            path.join(root, 'data', file),
            JSON.stringify([null, { id: 1, name: `Initial ${file}` }], null, 2),
            'utf8'
        );
    }

    const posted = [];
    const confirmCalls = [];
    const alertCalls = [];
    const state = { confirmAnswer: true };

    const previousWindow = global.window;
    const previousDialog = global.RRDialog;
    const previousDocument = global.document;
    const previousEscape = globalThis.rrEscapeHtml;

    global.window = {
        addEventListener() {},
        removeEventListener() {},
        I18n: null,
        RRWriteFileAtomicSync: require(path.join(editorRoot, 'src', 'utils', 'FsAtomic.js'))
    };
    global.RRDialog = {
        confirm: async (message, options) => {
            confirmCalls.push({ message, options });
            return typeof state.confirmAnswer === 'function'
                ? state.confirmAnswer(message, options)
                : state.confirmAnswer;
        },
        alert: async (message, options) => {
            alertCalls.push({ message, options });
        }
    };
    globalThis.rrEscapeHtml = require(path.join(editorRoot, 'src', 'utils', 'HtmlEscape.js'));

    const sandbox = { require, window: global.window, nw: {}, console: { error() {} }, process };
    const loadClass = name => vm.runInNewContext(
        fs.readFileSync(path.join(editorRoot, 'src', `${name}.js`), 'utf8') + `\n${name}`,
        sandbox
    );
    const DatabaseManager = loadClass('DatabaseManager');
    const ProjectController = loadClass('ProjectController');

    const db = new DatabaseManager();
    db.projectPath = root;
    for (const [key, file] of db.dataFiles) {
        const full = path.join(root, 'data', file);
        if (fs.existsSync(full)) {
            db.data[key] = JSON.parse(fs.readFileSync(full, 'utf8'));
        }
    }
    db.captureSavedState();

    const controller = Object.create(ProjectController.prototype);
    Object.assign(controller, {
        currentProject: { path: root, name: 'Decisions Test' },
        projectLoaded: true,
        projectManager: { fs, path },
        databaseManager: db,
        projectLockPath: path.join(root, '.rpgreactor.lock'),
        projectLockToken: 'c'.repeat(64)
    });
    fs.writeFileSync(controller.projectLockPath, JSON.stringify({
        app: 'RPG Reactor',
        pid: process.pid,
        token: controller.projectLockToken,
        openedAt: new Date().toISOString()
    }));

    const frameWindow = { postMessage: (msg) => posted.push(msg) };
    const tool = new ProjectTools();
    tool.projectController = controller;
    tool._syncProjectPath();
    tool.frame = { contentWindow: frameWindow };

    return {
        root, tool, db, controller, posted, confirmCalls, alertCalls, state,
        send: (msg) => tool._onToolMessage({ source: frameWindow, data: msg }),
        last: () => posted[posted.length - 1],
        cleanup() {
            if (previousWindow === undefined) delete global.window; else global.window = previousWindow;
            if (previousDialog === undefined) delete global.RRDialog; else global.RRDialog = previousDialog;
            if (previousDocument === undefined) delete global.document; else global.document = previousDocument;
            if (previousEscape === undefined) delete globalThis.rrEscapeHtml; else globalThis.rrEscapeHtml = previousEscape;
            fs.rmSync(root, { recursive: true, force: true });
        }
    };
}

// ---------------------------------------------------------------------------
// Decision 1: Project Tools "Back to tools" discard confirmation
// ---------------------------------------------------------------------------

test('Decision 1: Back to tools asks for discard confirmation and keeps tool open on cancel', async () => {
    const h = makeProjectToolsHarness();
    const dom = makeMiniDom();
    global.document = dom.document;
    try {
        h.tool.root = dom.root;
        h.tool._openTool({ name: 'SampleTool', relPath: 'tools/SampleTool.html' });
        assert.equal(h.tool.holdsWork(), true);
        assert.equal(dom.forgeListeners.length, 1);

        const backBtn = dom.root.findButtonByText('Back to tools');
        assert.ok(backBtn, 'Back to tools button must exist');

        // Cancel discard: tool remains mounted and active.
        const mountedFrame = h.tool.frame;
        h.state.confirmAnswer = false;
        const [cancelPromise] = backBtn.click();
        assert.equal(await cancelPromise, false);

        assert.equal(h.confirmCalls.length, 1);
        assert.equal(h.confirmCalls[0].message, 'Discard the unsaved changes in Project Tools?');
        assert.deepEqual(h.confirmCalls[0].options, {
            title: 'Unsaved Changes',
            ok: 'Discard Changes',
            danger: true
        });
        assert.equal(h.tool.holdsWork(), true);
        assert.equal(h.tool.frame, mountedFrame);
        assert.equal(h.tool.activeTool.relPath, 'tools/SampleTool.html');
        assert.equal(dom.forgeListeners.length, 1);

        // Confirm discard: tool closes cleanly and list view renders.
        h.state.confirmAnswer = true;
        const [confirmPromise] = backBtn.click();
        assert.equal(await confirmPromise, true);

        assert.equal(h.confirmCalls.length, 2);
        assert.equal(h.tool.holdsWork(), false);
        assert.equal(h.tool.frame, null);
        assert.equal(h.tool.activeTool, null);
        assert.equal(dom.forgeListeners.length, 0);
        assert.match(dom.root.innerHTML, /id="pt-list"/);
    } finally {
        h.cleanup();
    }
});

test('Decision 1: Back to tools translates prompt, skips confirm when idle, and deduplicates pending dialogs', async () => {
    const h = makeProjectToolsHarness();
    const dom = makeMiniDom();
    global.document = dom.document;
    try {
        global.window.I18n = {
            t: (key) => (key === 'menu.projectTools' ? 'Herramientas del proyecto' : key),
            tText: (text) => ({
                'Discard the unsaved changes in': 'Descartar cambios en',
                'Unsaved Changes': 'Cambios sin guardar',
                'Discard Changes': 'Descartar',
                'Back to tools': 'Volver'
            }[text] || text)
        };

        h.tool.root = dom.root;
        h.tool._openTool({ name: 'SampleTool', relPath: 'tools/SampleTool.html' });

        let resolveConfirm;
        h.state.confirmAnswer = () => new Promise((res) => { resolveConfirm = res; });

        const first = h.tool._confirmAndBack();
        const second = h.tool._confirmAndBack();
        assert.equal(h.confirmCalls.length, 1, 'overlapping clicks share one confirmation');
        assert.equal(h.confirmCalls[0].message, 'Descartar cambios en Herramientas del proyecto?');
        assert.deepEqual(h.confirmCalls[0].options, {
            title: 'Cambios sin guardar',
            ok: 'Descartar',
            danger: true
        });

        // If detached while confirm is open, resolving true does not re-render a stale list.
        h.tool.detach();
        dom.root.innerHTML = 'detached-marker';
        resolveConfirm(true);
        assert.equal(await first, false);
        assert.equal(await second, false);
        assert.equal(dom.root.innerHTML, 'detached-marker');

        // When holdsWork() is false, _confirmAndBack does not prompt.
        const before = h.confirmCalls.length;
        assert.equal(await h.tool._confirmAndBack(), true);
        assert.equal(h.confirmCalls.length, before);
        assert.match(dom.root.innerHTML, /id="pt-list"/);
    } finally {
        h.cleanup();
    }
});

// ---------------------------------------------------------------------------
// Decision 2: Delete empty design group folder on last design removal / move
// ---------------------------------------------------------------------------

test('Decision 2: ForgeDesigns.remove removes an empty group directory but keeps non-empty groups and base', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-designs-dec2-'));
    const previousDialog = global.RRDialog;
    const previousEscape = globalThis.rrEscapeHtml;
    let answer = true;
    global.RRDialog = { confirm: async () => answer };
    globalThis.rrEscapeHtml = require(path.join(editorRoot, 'src', 'utils', 'HtmlEscape.js'));
    const t = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? v[k] : _));

    try {
        // Group with two designs: deleting one keeps the group directory.
        await ForgeDesigns.save(base, 'Dungeon', 'Torch', { v: 1 }, Buffer.from([1, 2]), null, t);
        await ForgeDesigns.save(base, 'Dungeon', 'Barrel', { v: 1 }, Buffer.from([3, 4]), null, t);
        assert.equal(fs.existsSync(path.join(base, 'Dungeon')), true);

        assert.equal(await ForgeDesigns.remove(base, 'Dungeon', 'Torch', t), true);
        assert.equal(fs.existsSync(path.join(base, 'Dungeon')), true, 'non-empty group folder must stay');
        assert.deepEqual(ForgeDesigns.groups(base), ['Dungeon']);

        // Cancelled delete keeps the last design and its folder.
        answer = false;
        assert.equal(await ForgeDesigns.remove(base, 'Dungeon', 'Barrel', t), false);
        assert.equal(fs.existsSync(path.join(base, 'Dungeon', 'Barrel.json')), true);
        assert.equal(fs.existsSync(path.join(base, 'Dungeon')), true);

        // Deleting the last design removes the now-empty group directory.
        answer = true;
        assert.equal(await ForgeDesigns.remove(base, 'Dungeon', 'Barrel', t), true);
        assert.equal(fs.existsSync(path.join(base, 'Dungeon')), false, 'empty group folder must be deleted');
        assert.deepEqual(ForgeDesigns.groups(base), []);

        // Group with a stray non-design file must not be deleted even after its last design is removed.
        await ForgeDesigns.save(base, 'KeepMe', 'Lamp', { v: 1 }, null, null, t);
        fs.writeFileSync(path.join(base, 'KeepMe', 'readme.txt'), 'keep', 'utf8');
        assert.equal(await ForgeDesigns.remove(base, 'KeepMe', 'Lamp', t), true);
        assert.equal(fs.existsSync(path.join(base, 'KeepMe')), true, 'folder with other files must not be deleted');

        // Deleting the last ungrouped design must never remove base itself.
        await ForgeDesigns.save(base, '', 'LooseChair', { v: 1 }, Buffer.from([5]), null, t);
        assert.equal(await ForgeDesigns.remove(base, '', 'LooseChair', t), true);
        assert.equal(fs.existsSync(base), true, 'base directory must never be deleted');
    } finally {
        if (previousDialog === undefined) delete global.RRDialog; else global.RRDialog = previousDialog;
        if (previousEscape === undefined) delete globalThis.rrEscapeHtml; else globalThis.rrEscapeHtml = previousEscape;
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('Decision 2: ForgeDesigns.save removes old empty group folder when moving the last design out', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-designs-move-'));
    const previousDialog = global.RRDialog;
    const previousEscape = globalThis.rrEscapeHtml;
    global.RRDialog = { confirm: async () => true };
    globalThis.rrEscapeHtml = require(path.join(editorRoot, 'src', 'utils', 'HtmlEscape.js'));
    const t = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? v[k] : _));

    try {
        // Move last design from GroupA -> GroupB: GroupA should be deleted.
        await ForgeDesigns.save(base, 'GroupA', 'Hero', { v: 1 }, Buffer.from([9, 9]), null, t);
        assert.deepEqual(ForgeDesigns.groups(base), ['GroupA']);

        assert.equal(
            await ForgeDesigns.save(base, 'GroupB', 'Hero', { v: 2 }, null, { group: 'GroupA', name: 'Hero' }, t),
            true
        );
        assert.equal(fs.existsSync(path.join(base, 'GroupA')), false, 'emptied old group folder must be deleted');
        assert.deepEqual(ForgeDesigns.groups(base), ['GroupB']);
        assert.equal(fs.existsSync(path.join(base, 'GroupB', 'Hero.png')), true);

        // Move last design from GroupB -> No Group (''): GroupB should be deleted, base kept.
        assert.equal(
            await ForgeDesigns.save(base, '', 'Hero', { v: 3 }, null, { group: 'GroupB', name: 'Hero' }, t),
            true
        );
        assert.equal(fs.existsSync(path.join(base, 'GroupB')), false, 'emptied group folder must be deleted when moved to root');
        assert.deepEqual(ForgeDesigns.groups(base), []);
        assert.deepEqual(ForgeDesigns.names(base, ''), ['Hero']);
        assert.equal(fs.existsSync(base), true);

        // Moving from root ('') into a group must never remove base.
        assert.equal(
            await ForgeDesigns.save(base, 'GroupC', 'Hero', { v: 4 }, null, { group: '', name: 'Hero' }, t),
            true
        );
        assert.equal(fs.existsSync(base), true);
        assert.deepEqual(ForgeDesigns.groups(base), ['GroupC']);

        // Moving one of two designs out of GroupC keeps GroupC intact.
        await ForgeDesigns.save(base, 'GroupC', 'Villain', { v: 1 }, null, null, t);
        assert.equal(
            await ForgeDesigns.save(base, 'GroupD', 'Hero', { v: 5 }, null, { group: 'GroupC', name: 'Hero' }, t),
            true
        );
        assert.equal(fs.existsSync(path.join(base, 'GroupC')), true, 'non-empty old group folder must stay');
        assert.deepEqual(ForgeDesigns.groups(base), ['GroupC', 'GroupD']);
    } finally {
        if (previousDialog === undefined) delete global.RRDialog; else global.RRDialog = previousDialog;
        if (previousEscape === undefined) delete globalThis.rrEscapeHtml; else globalThis.rrEscapeHtml = previousEscape;
        fs.rmSync(base, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Decision 3: Project Tools minimal DB save invariants
// ---------------------------------------------------------------------------

test('Decision 3: array DB files reject empty arrays and non-null index 0 without writing memory or disk', async () => {
    const h = makeProjectToolsHarness();
    try {
        h.send({ type: 'reactor:ready' });

        for (const file of ARRAY_FILES) {
            const diskBefore = fs.readFileSync(path.join(h.root, 'data', file), 'utf8');
            const memBefore = JSON.stringify(h.db.data);

            for (const bad of [[], [{ id: 1, name: 'NoNull0' }], [null, 42], [null, []], {}]) {
                await h.send({ type: 'reactor:save', file, data: bad });
                const reply = h.last();
                assert.equal(reply.type, 'reactor:saved');
                assert.equal(reply.file, file);
                assert.equal(reply.ok, false, `expected ${file} to reject ${JSON.stringify(bad)}`);
                assert.ok(reply.error && reply.error.length > 0, 'invalid payload should return a clear error');
            }

            assert.equal(fs.readFileSync(path.join(h.root, 'data', file), 'utf8'), diskBefore, `${file} disk untouched`);
            assert.equal(JSON.stringify(h.db.data), memBefore, `${file} memory untouched`);
        }

        assert.equal(h.confirmCalls.length, 0, 'invalid payloads are rejected before confirmation prompt');

        // Minimal valid 1-based array table ([null]) is accepted.
        await h.send({ type: 'reactor:save', file: 'Enemies.json', data: [null] });
        assert.equal(h.last().ok, true);
        assert.deepEqual(h.db.data.enemies, [null]);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(h.root, 'data', 'Enemies.json'), 'utf8')), [null]);

        // MapInfos.json is also covered by _validateDatabasePayload invariants.
        assert.throws(() => h.tool._validateDatabasePayload('MapInfos.json', []), /Invalid MapInfos\.json/);
        assert.throws(() => h.tool._validateDatabasePayload('MapInfos.json', [{ id: 1 }]), /Invalid MapInfos\.json/);
        assert.doesNotThrow(() => h.tool._validateDatabasePayload('MapInfos.json', [null]));
        assert.doesNotThrow(() => h.tool._validateDatabasePayload('MapInfos.json', [null, { id: 1, name: 'Map001' }]));
    } finally {
        h.cleanup();
    }
});

test('Decision 3: System.json requires object with partyMembers, switches, and variables arrays', async () => {
    const h = makeProjectToolsHarness();
    try {
        h.send({ type: 'reactor:ready' });
        const sysPath = path.join(h.root, 'data', 'System.json');
        const diskBefore = fs.readFileSync(sysPath, 'utf8');
        const memBefore = JSON.stringify(h.db.data.system);

        const invalidSystems = [
            [],
            {},
            { gameTitle: 'Missing all three' },
            { partyMembers: [1], switches: [''] },
            { partyMembers: [1], variables: [''] },
            { switches: [''], variables: [''] },
            { partyMembers: '1', switches: [''], variables: [''] },
            { partyMembers: [1], switches: {}, variables: [''] },
            { partyMembers: [1], switches: [''], variables: null }
        ];

        for (const bad of invalidSystems) {
            await h.send({ type: 'reactor:save', file: 'System.json', data: bad });
            const reply = h.last();
            assert.equal(reply.ok, false, `expected System.json to reject ${JSON.stringify(bad)}`);
            assert.match(reply.error, /System\.json/);
        }

        assert.equal(h.confirmCalls.length, 0, 'invalid System.json payloads must not prompt');
        assert.equal(fs.readFileSync(sysPath, 'utf8'), diskBefore, 'System.json disk untouched');
        assert.equal(JSON.stringify(h.db.data.system), memBefore, 'System.json memory untouched');

        // Valid System.json succeeds and writes to memory + disk.
        const validSystem = {
            versionId: 1,
            gameTitle: 'Updated Title',
            partyMembers: [1, 2],
            switches: ['', 'IntroDone', 'BossDefeated'],
            variables: ['', 'Score', 'Gold']
        };
        await h.send({ type: 'reactor:save', file: 'System.json', data: validSystem });
        assert.equal(h.last().ok, true);
        assert.equal(h.db.data.system.gameTitle, 'Updated Title');
        assert.deepEqual(h.db.data.system.partyMembers, [1, 2]);
        const onDisk = JSON.parse(fs.readFileSync(sysPath, 'utf8'));
        assert.equal(onDisk.gameTitle, 'Updated Title');
        assert.deepEqual(onDisk.switches, ['', 'IntroDone', 'BossDefeated']);
        assert.deepEqual(onDisk.variables, ['', 'Score', 'Gold']);
    } finally {
        h.cleanup();
    }
});
