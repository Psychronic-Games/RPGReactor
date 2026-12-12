'use strict';
/**
 * Pre-release audit regression tests for Forge Shell, ForgeDesigns,
 * HelperThreads, RandomPartsMenu, ProjectTools, PopoutBridge, DetachedWindow,
 * and ProjectController unsaved-work guards.
 */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const readSrc = rel => fs.readFileSync(path.join(editorRoot, 'src', rel), 'utf8');

function fakeTarget() {
    const listeners = [];
    const capOf = opt => !!(typeof opt === 'boolean' ? opt : opt && opt.capture);
    return {
        listeners,
        addEventListener(type, listener, options) {
            const cap = capOf(options);
            if (listeners.some(l => l.type === type && l.listener === listener && l.cap === cap)) return;
            listeners.push({ type, listener, cap, once: !!(options && options.once) });
        },
        removeEventListener(type, listener, options) {
            const cap = capOf(options);
            const idx = listeners.findIndex(l => l.type === type && l.listener === listener && l.cap === cap);
            if (idx >= 0) listeners.splice(idx, 1);
        },
        fire(type, event = {}) {
            for (const entry of listeners.slice()) {
                if (entry.type !== type) continue;
                if (entry.once) {
                    const idx = listeners.indexOf(entry);
                    if (idx >= 0) listeners.splice(idx, 1);
                }
                entry.listener(event);
            }
        }
    };
}

function makeAttrElement(initial = {}) {
    const attrs = new Map(Object.entries(initial));
    return {
        attrs,
        getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: k => attrs.delete(k)
    };
}

function makeBridgeWorld(extra = {}) {
    const mainDoc = Object.assign(fakeTarget(), {
        body: { children: [], appendChild(node) { this.children.push(node); return node; }, append(...nodes) { this.children.push(...nodes); } },
        documentElement: makeAttrElement({ 'data-theme': 'dark', lang: 'en', dir: 'ltr' }),
        head: { appendChild() {} },
        hasFocus() { return true; },
        visibilityState: 'visible'
    });
    class Document {}
    Object.defineProperty(Document.prototype, 'activeElement', { configurable: true, get() { return null; } });
    Document.prototype.getElementById = () => null;
    Document.prototype.querySelector = () => null;
    Document.prototype.querySelectorAll = () => [];
    Object.setPrototypeOf(mainDoc, Document.prototype);

    const win = fakeTarget();
    const observers = [];
    class FakeMutationObserver {
        constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
        observe(target, options) { this.target = target; this.options = options; }
        disconnect() { this.disconnected = true; }
        trigger() { if (!this.disconnected) this.cb([]); }
    }

    const ctx = { window: win, document: mainDoc, Document, console, MutationObserver: FakeMutationObserver, ...extra };
    win.window = win;
    vm.createContext(ctx);
    vm.runInContext(readSrc('utils/PopoutBridge.js'), ctx);

    const makeChild = (name) => {
        const doc = Object.assign(fakeTarget(), {
            name,
            title: name,
            focused: false,
            visibilityState: 'visible',
            activeElement: null,
            body: { children: [], appendChild(node) { this.children.push(node); return node; }, append(...nodes) { this.children.push(...nodes); } },
            documentElement: makeAttrElement(),
            head: { appendChild() {} },
            hasFocus() { return this.focused; },
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => []
        });
        const cw = fakeTarget();
        cw.document = doc;
        doc.defaultView = cw;
        return cw;
    };

    return { bridge: win.RRPopoutBridge, win, mainDoc, makeChild, observers };
}

function loadForgeManager(globals = {}) {
    const src = readSrc('forge/ForgeManager.js')
        .replace(/^[\s\S]*?(class ForgeManager)/m, (whole, head) =>
            whole.slice(0, whole.indexOf(head)).replace(/new [A-Za-z0-9_.]+\(\)/g, 'null') + head);
    const ctx = {
        window: Object.assign(fakeTarget(), { I18n: null }),
        document: { body: { children: [], appendChild(n) { this.children.push(n); return n; } } },
        console: { log() {}, warn() {}, error() {} },
        ...globals
    };
    ctx.window.document = ctx.document;
    vm.createContext(ctx);
    const ForgeManager = vm.runInContext(`${src}\nForgeManager;`, ctx);
    return { ForgeManager, ctx };
}

// ---------------------------------------------------------------------------
// 1. Double-close deadlock on Forge pop-out holding work
// ---------------------------------------------------------------------------

test('1a. ForgeManager.requestClose guards against re-entry while confirm dialog is in flight', async () => {
    let resolveConfirm;
    let confirmCalls = 0;
    const { ForgeManager } = loadForgeManager({
        RRDialog: {
            confirm: () => {
                confirmCalls++;
                return new Promise(r => { resolveConfirm = r; });
            }
        }
    });
    const forge = new ForgeManager({});
    let closes = 0;
    forge.workspaceModal = { style: { display: 'flex' } };
    forge.activeToolId = 'project-tools';
    forge.projectTools = { holdsWork: () => true };
    forge.close = () => { closes++; forge.workspaceModal.style.display = 'none'; };

    const p1 = forge.requestClose();
    const p2 = forge.requestClose();
    assert.equal(confirmCalls, 1, 'second requestClose reuses in-flight confirmation instead of opening a second dialog');
    assert.equal(p1, p2);
    resolveConfirm(true);
    assert.deepEqual(await Promise.all([p1, p2]), [true, true]);
    assert.equal(closes, 1);
});

test('1b. PopoutBridge.focusedChild never returns an asleep window even while in preferred stack', async () => {
    const { bridge, mainDoc, makeChild } = makeBridgeWorld();
    const child = makeChild('forge');
    child.document.focused = true;
    bridge.attach(child);

    let routedWhileAsleep = null;
    await bridge.inPopout(async () => {
        bridge.setAsleep(child, true);
        mainDoc.body.appendChild({ dialog: 'after-sleep' });
        routedWhileAsleep = { main: mainDoc.body.children.length, child: child.document.body.children.length };
    }, child);

    assert.deepEqual(routedWhileAsleep, { main: 1, child: 0 }, 'dialogs go to main window once preferred pop-out is asleep');
});

test('1c. DetachedWindow closeFromFrame guards against re-entrant close events', async () => {
    let resolveClose;
    let closeCalls = 0;
    const main = Object.assign(new EventEmitter(), { x: 0, y: 0, width: 1280, height: 720 });
    const childDoc = { readyState: 'complete', title: 'Forge', documentElement: { style: {}, classList: { add() {}, toggle() {} } }, body: { style: {}, appendChild() {} }, createElement: () => ({ addEventListener() {}, dataset: {}, querySelectorAll: () => [] }) };
    const win = Object.assign(new EventEmitter(), {
        x: 0, y: 0, width: 900, height: 600,
        window: { document: childDoc },
        setMinimumSize() {}, resizeTo() {}, moveTo() {}, show() {}, hide() {}, focus() {}, close() {}, setAlwaysOnTop() {}
    });
    const part = { textContent: 'Forge', ownerDocument: childDoc, querySelector: () => null, querySelectorAll: () => [], insertBefore() {}, appendChild() {}, setAttribute() {}, removeAttribute() {} };
    const overlay = { style: { display: 'flex' }, classList: { add() {}, remove() {} }, querySelector: () => ({ style: { cssText: '' }, querySelector: () => part }) };
    const world = {
        document: { getElementById: () => overlay, body: { appendChild() {} } },
        localStorage: { getItem: () => null, setItem() {} },
        nw: { Window: { get: () => main, open: (_p, _o, cb) => cb(win) }, Screen: { Init() {}, screens: [{ work_area: { x: 0, y: 0, width: 1920, height: 1080 } }] } },
        RRPopoutBridge: { dressLike: () => Promise.resolve(), attach() {}, setAsleep() {}, inPopout: async fn => fn() },
        setTimeout: fn => { fn(); return 1; }, clearTimeout() {}
    };
    world.window = world;
    vm.runInNewContext(readSrc('utils/DetachedWindow.js'), world);
    const api = world.RRDetachedWindow.create({
        overlayId: 'forge', panelSelector: '.p', headerSelector: '.h', titleSelector: '.t', page: 'p.html',
        minWidth: 500, minHeight: 400, storageKey: 's', popoutKey: 'k', poppedClass: 'pop', gripClass: 'g',
        isOpen: () => true,
        closeFromFrame: () => { closeCalls++; return new Promise(r => { resolveClose = r; }); }
    });
    api.open(overlay);
    await Promise.resolve();
    win.emit('close');
    win.emit('close');
    assert.equal(closeCalls, 1, 'second native close event ignored while first close confirmation is in flight');
    resolveClose();
    await Promise.resolve();
});

// ---------------------------------------------------------------------------
// 2. ProjectController.confirmUnsavedChanges checks ForgeManager._holdsWork()
// ---------------------------------------------------------------------------

test('2. ProjectController.confirmUnsavedChanges asks about Forge held work on project scope', async () => {
    let discardAnswer = false;
    let asked = 0;
    const forgeManager = {
        _holdsWork: () => true,
        _confirmDiscard: async () => { asked++; return discardAnswer; }
    };
    const win = { reactor: { forgeManager }, addEventListener() {}, removeEventListener() {} };
    const ProjectController = vm.runInNewContext(`${readSrc('ProjectController.js')}\nProjectController;`, {
        window: win, console: { log() {}, warn() {}, error() {} }, require, process
    });
    const pc = new ProjectController({}, { data: {}, isDirty: () => false }, {});
    pc.currentProject = { path: '/p', name: 'P', maps: [] };

    // Map scope should NOT prompt for Forge project-level work.
    assert.equal(await pc.confirmUnsavedChanges('map'), true);
    assert.equal(asked, 0);

    // Project scope with Cancel stops the project close/switch/quit.
    discardAnswer = false;
    assert.equal(await pc.confirmUnsavedChanges('project'), false);
    assert.equal(asked, 1);

    // Project scope with Discard allows proceeding.
    discardAnswer = true;
    assert.equal(await pc.confirmUnsavedChanges('project'), true);
    assert.equal(asked, 2);
});

// ---------------------------------------------------------------------------
// 3. Language switch (including Arabic RTL) & pop-out title/tooltips
// ---------------------------------------------------------------------------

test('3a. PopoutBridge.dressLike dynamically syncs data-theme, lang, and dir (including Arabic RTL)', async () => {
    const { bridge, mainDoc, makeChild, observers } = makeBridgeWorld();
    const child = makeChild('forge');
    await bridge.dressLike(child.document);

    assert.equal(child.document.documentElement.getAttribute('lang'), 'en');
    assert.equal(child.document.documentElement.getAttribute('dir'), 'ltr');
    assert.deepEqual(Array.from(observers[0].options.attributeFilter), ['data-theme', 'lang', 'dir', 'data-rr-still']);

    mainDoc.documentElement.setAttribute('lang', 'ar');
    mainDoc.documentElement.setAttribute('dir', 'rtl');
    mainDoc.documentElement.setAttribute('data-theme', 'light');
    observers[0].trigger();
    assert.equal(child.document.documentElement.getAttribute('lang'), 'ar');
    assert.equal(child.document.documentElement.getAttribute('dir'), 'rtl');
    assert.equal(child.document.documentElement.getAttribute('data-theme'), 'light');

    mainDoc.documentElement.removeAttribute('dir');
    observers[0].trigger();
    assert.equal(child.document.documentElement.getAttribute('dir'), null);
});

test('3b. ForgeManager._relabelWorkspace and _renderWorkspace sync pop-out document.title, dock, header, tooltips, aria-label', () => {
    let lang = 'ar';
    let dockRefreshes = 0;
    const win = Object.assign(fakeTarget(), {
        I18n: { t: k => `${lang}:${k}`, tText: s => `${lang}:${s}` }
    });
    const mainDoc = {};
    const popoutDoc = { title: 'Old Title' };
    const { ForgeManager } = loadForgeManager({
        window: win,
        document: mainDoc,
        RRDetachedWindow: { refreshDock: () => { dockRefreshes++; } }
    });
    const forge = new ForgeManager({});
    const titleEl = { textContent: '' };
    const headerEl = { textContent: '' };
    const closeAttrs = new Map();
    const closeEl = { setAttribute: (k, v) => closeAttrs.set(k, v) };
    const itemName = { textContent: '' };
    const itemAttrs = new Map();
    const itemEl = {
        dataset: { toolId: 'project-tools' },
        querySelector: sel => (sel === '.rr-forge-sidebar-name' ? itemName : null),
        setAttribute: (k, v) => itemAttrs.set(k, v)
    };
    forge.activeToolId = 'project-tools';
    forge.workspaceModal = {
        ownerDocument: popoutDoc,
        style: { display: 'flex' },
        querySelector: sel => ({
            '.rr-modal-title': titleEl,
            '.rr-forge-tools-header': headerEl,
            '.rr-forge-close': closeEl
        }[sel] || null),
        querySelectorAll: () => [itemEl]
    };

    forge._relabelWorkspace();
    assert.equal(titleEl.textContent, 'ar:menu.forge | ar:menu.projectTools');
    assert.equal(popoutDoc.title, 'ar:menu.forge | ar:menu.projectTools');
    assert.equal(headerEl.textContent, 'ar:forge.tools');
    assert.equal(closeAttrs.get('aria-label'), 'ar:Close');
    assert.equal(itemName.textContent, 'ar:menu.projectTools');
    assert.equal(itemAttrs.get('title'), 'ar:forge.projectTools.description');
    assert.equal(dockRefreshes, 1);
});

test('3c. DetachedWindow updates window control tooltips and dock labels on rr-language-changed', async () => {
    let lang = 'en';
    const winEvents = fakeTarget();
    const buttons = {
        pin: { dataset: { window: 'pin' }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } },
        minimize: { dataset: { window: 'minimize' }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } },
        fit: { dataset: { window: 'fit' }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } }
    };
    const controlsBox = {
        className: 'rr-window-controls',
        querySelector: sel => {
            const m = /data-window="([^"]+)"/.exec(sel);
            return m ? buttons[m[1]] : null;
        },
        addEventListener() {}
    };
    const header = {
        ownerDocument: { createElement: () => controlsBox },
        querySelector: sel => (sel === '.rr-window-controls' ? controlsBox : null),
        querySelectorAll: () => [],
        appendChild() {}
    };
    const part = { textContent: 'Forge' };
    const panel = { style: { cssText: '' }, querySelector: sel => (sel === '.h' ? header : part) };
    const overlay = {
        style: { display: 'flex' },
        classList: { add() {}, remove() {} },
        querySelector: sel => (sel === '.rr-window-controls' ? controlsBox : panel)
    };
    const main = Object.assign(new EventEmitter(), { x: 0, y: 0, width: 1280, height: 720 });
    const childDoc = {
        readyState: 'complete', title: 'Forge',
        documentElement: { style: {}, classList: { add() {}, toggle() {} } },
        body: { style: {}, appendChild() {} },
        createElement: () => ({ addEventListener() {}, dataset: {} })
    };
    const nwWin = Object.assign(new EventEmitter(), {
        x: 0, y: 0, width: 900, height: 600, window: { document: childDoc },
        setMinimumSize() {}, resizeTo() {}, moveTo() {}, show() {}, hide() {}, focus() {}, close() {}, setAlwaysOnTop() {}
    });
    let dockEl = null;
    const mainDoc = {
        getElementById: id => (id === 'forge' ? overlay : null),
        createElement: () => {
            dockEl = { id: '', attrs: {}, style: {}, innerHTML: '', isConnected: true, ownerDocument: mainDoc, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, remove() {} };
            return dockEl;
        },
        body: { appendChild() {} }
    };
    const world = Object.assign(winEvents, {
        document: mainDoc,
        I18n: { tText: s => `${lang}:${s}`, t: k => `KEY:${k}` },
        localStorage: { getItem: () => null, setItem() {} },
        nw: { Window: { get: () => main, open: (_p, _o, cb) => cb(nwWin) }, Screen: { Init() {}, screens: [{ work_area: { x: 0, y: 0, width: 1920, height: 1080 } }] } },
        RRPopoutBridge: { dressLike: () => Promise.resolve(), attach() {}, setAsleep() {} },
        setTimeout: fn => { queueMicrotask(fn); return 1; }, clearTimeout() {}
    });
    world.window = world;
    vm.runInNewContext(readSrc('utils/DetachedWindow.js'), world);
    const api = world.RRDetachedWindow.create({
        overlayId: 'forge', panelSelector: '.p', headerSelector: '.h', titleSelector: '.t', page: 'p.html',
        minWidth: 500, minHeight: 400, storageKey: 's', popoutKey: 'k', poppedClass: 'pop', gripClass: 'g',
        isOpen: () => true
    });
    api.open(overlay);
    await new Promise(r => setImmediate(r));
    assert.equal(buttons.minimize.title, 'en:Minimize');
    assert.equal(dockEl.attrs['aria-label'], 'en:Open windows');

    lang = 'ja';
    winEvents.fire('rr-language-changed');
    await new Promise(r => setImmediate(r));
    assert.equal(buttons.minimize.title, 'ja:Minimize');
    assert.equal(buttons.fit.title, 'ja:Fill this monitor');
    assert.equal(dockEl.attrs['aria-label'], 'ja:Open windows');
    assert.match(dockEl.innerHTML, /ja:Windows/);
});

// ---------------------------------------------------------------------------
// 4. DetachedWindow.dock() & ForgeManager._createWorkspace() bypass hijacked appendChild
// ---------------------------------------------------------------------------

test('4. DetachedWindow.dock and ForgeManager._createWorkspace append to main body even when a pop-out is focused', async () => {
    const { bridge, mainDoc, makeChild } = makeBridgeWorld();
    const dbPopout = makeChild('database');
    dbPopout.document.focused = true;
    bridge.attach(dbPopout);

    // Verify PopoutBridge really hijacks normal document.body.appendChild to dbPopout.
    mainDoc.body.appendChild({ normalDialog: true });
    assert.equal(dbPopout.document.body.children.length, 1);
    assert.equal(mainDoc.body.children.length, 0);

    // 4a. ForgeManager._createWorkspace must land on mainDoc.body, NOT dbPopout.
    const createdNodes = [];
    mainDoc.createElement = () => {
        const el = {
            id: '', className: '', style: {}, innerHTML: '',
            querySelector: () => ({ addEventListener() {} })
        };
        createdNodes.push(el);
        return el;
    };
    const { ForgeManager } = loadForgeManager({ document: mainDoc });
    const forge = new ForgeManager({});
    forge._createWorkspace();
    assert.equal(mainDoc.body.children.length, 1, 'workspaceModal appended to main document.body');
    assert.equal(dbPopout.document.body.children.length, 1, 'workspaceModal NOT hijacked into focused pop-out');

    // 4b. DetachedWindow.dock() must land on mainDoc.body, NOT dbPopout.
    const main = Object.assign(new EventEmitter(), { x: 0, y: 0, width: 1280, height: 720 });
    const childDoc = {
        readyState: 'complete', title: 'Forge',
        documentElement: { style: {}, classList: { add() {}, toggle() {} } },
        body: { style: {}, appendChild() {} },
        createElement: () => ({ addEventListener() {}, dataset: {} })
    };
    const nwWin = Object.assign(new EventEmitter(), {
        x: 0, y: 0, width: 900, height: 600, window: { document: childDoc },
        setMinimumSize() {}, resizeTo() {}, moveTo() {}, show() {}, hide() {}, focus() {}, close() {}, setAlwaysOnTop() {}
    });
    const overlay = {
        id: 'docked-forge', style: { display: 'none' },
        classList: { add() {}, remove() {} },
        querySelector: () => ({ style: { cssText: '' }, querySelector: () => null })
    };
    mainDoc.getElementById = () => overlay;
    const world = {
        addEventListener() {},
        document: mainDoc,
        localStorage: { getItem: () => null, setItem() {} },
        nw: { Window: { get: () => main, open: (_p, _o, cb) => cb(nwWin) }, Screen: { Init() {}, screens: [{ work_area: { x: 0, y: 0, width: 1920, height: 1080 } }] } },
        RRPopoutBridge: { dressLike: () => Promise.resolve(), attach() {}, detach() {}, setAsleep() {} },
        setTimeout: fn => { fn(); return 1; }, clearTimeout() {}
    };
    world.window = world;
    vm.runInNewContext(readSrc('utils/DetachedWindow.js'), world);
    const api = world.RRDetachedWindow.create({
        overlayId: 'docked-forge', panelSelector: '.p', headerSelector: '.h', titleSelector: '.t', page: 'p.html',
        minWidth: 500, minHeight: 400, storageKey: 's', popoutKey: 'k', poppedClass: 'pop', gripClass: 'g',
        dockedEvent: 'rr-forge-docked', isOpen: () => false
    });
    api.open(overlay);
    await Promise.resolve();
    api.dock({ windowGone: true });
    assert.equal(mainDoc.body.children.at(-1), overlay, 'dock() returns overlay to main document.body');
    assert.equal(dbPopout.document.body.children.length, 1, 'dock() does not append overlay into focused pop-out');
});

// ---------------------------------------------------------------------------
// 5. PopoutBridge deduplicates INPUT_EVENTS and cleans up { once: true } listeners
// ---------------------------------------------------------------------------

test('5. PopoutBridge deduplicates listeners and cleans up { once: true } listeners on fire or removal', () => {
    const { bridge, mainDoc, makeChild } = makeBridgeWorld();
    const baseCount = bridge.recordedCount();
    const child1 = makeChild('c1');
    const child2 = makeChild('c2');
    bridge.attach(child1);

    // Duplicate registration should not add a second recorded entry.
    let dupHits = 0;
    const dupFn = () => { dupHits++; };
    mainDoc.addEventListener('click', dupFn);
    mainDoc.addEventListener('click', dupFn);
    assert.equal(bridge.recordedCount(), baseCount + 1, 'duplicate listener recorded once');
    mainDoc.removeEventListener('click', dupFn);
    assert.equal(bridge.recordedCount(), baseCount, 'single removeEventListener clears it completely');

    // { once: true } fires once across main + child1, cleans up from recorded, and does not replay to child2.
    let onceHits = 0;
    const onceFn = () => { onceHits++; };
    mainDoc.addEventListener('pointerup', onceFn, { once: true });
    assert.equal(bridge.recordedCount(), baseCount + 1);
    child1.document.fire('pointerup');
    mainDoc.fire('pointerup');
    assert.equal(onceHits, 1, 'once listener fires only once across all windows');
    assert.equal(bridge.recordedCount(), baseCount, 'once listener removed from recorded after firing');

    bridge.attach(child2);
    child2.document.fire('pointerup');
    assert.equal(onceHits, 1, 'fired once listener is never replayed to future pop-outs');

    // removeEventListener with original listener removes an unfired { once: true } listener.
    let removedHits = 0;
    const remFn = () => { removedHits++; };
    mainDoc.addEventListener('keydown', remFn, { once: true });
    mainDoc.removeEventListener('keydown', remFn, { once: true });
    assert.equal(bridge.recordedCount(), baseCount);
    mainDoc.fire('keydown');
    child1.document.fire('keydown');
    child2.document.fire('keydown');
    assert.equal(removedHits, 0, 'removeEventListener with original reference removes wrapped once listener');
});

// ---------------------------------------------------------------------------
// 6. ForgeManager modal keyboard trap (enter / leave / dispose)
// ---------------------------------------------------------------------------

test('6. ForgeManager calls _rrModalKeys.enter on open, leave on close, and dispose on rr-forge-docked', () => {
    const win = fakeTarget();
    const events = [];
    const trap = {
        enter: () => events.push('enter'),
        leave: () => events.push('leave'),
        dispose: () => events.push('dispose')
    };
    win.RRKeyboardNavigation = {
        modal: el => { el._rrModalKeys = trap; return trap; }
    };
    const makeEl = () => ({
        id: '', className: '', style: {}, innerHTML: '',
        querySelector: () => ({ textContent: '', setAttribute() {}, addEventListener() {}, innerHTML: '' }),
        querySelectorAll: () => [],
        remove: () => events.push('remove')
    });
    const { ForgeManager } = loadForgeManager({
        window: win,
        document: { createElement: makeEl, body: { appendChild() {} } }
    });
    const forge = new ForgeManager({});
    forge._renderWorkspace = () => {};

    forge._open('project-tools');
    assert.deepEqual(events, ['enter']);

    forge.close();
    assert.deepEqual(events, ['enter', 'leave']);

    // Reopen then simulate rr-forge-docked (native window gone): dispose before remove, then re-enter.
    forge._open('project-tools');
    win.fire('rr-forge-docked');
    assert.deepEqual(events, ['enter', 'leave', 'enter', 'dispose', 'remove', 'enter']);
});

// ---------------------------------------------------------------------------
// 7. Wayland (KWin) minimized pop-out raise via open()
// ---------------------------------------------------------------------------

test('7. DetachedWindow.open() calls raise() so KWin Wayland un-minimizes an already-popped window', async () => {
    const execCalls = [];
    const main = Object.assign(new EventEmitter(), { x: 0, y: 0, width: 1280, height: 720 });
    const childDoc = {
        readyState: 'complete', title: 'Forge',
        documentElement: { style: {}, classList: { add() {}, toggle() {} } },
        body: { style: {}, appendChild() {} },
        createElement: () => ({ addEventListener() {}, dataset: {} })
    };
    const nwWin = Object.assign(new EventEmitter(), {
        x: 0, y: 0, width: 900, height: 600, window: { document: childDoc },
        setMinimumSize() {}, resizeTo() {}, moveTo() {}, show() {}, hide() {}, focus() {}, minimize() {}, restore() {}, close() {}, setAlwaysOnTop() {}
    });
    const overlay = {
        style: { display: 'flex' },
        classList: { add() {}, remove() {} },
        querySelector: sel => (sel === '.p' ? { style: { cssText: '' }, querySelector: () => ({ textContent: 'Forge', ownerDocument: childDoc, querySelectorAll: () => [], querySelector: () => null, appendChild() {} }) } : null)
    };
    const fakeRequire = mod => {
        if (mod === 'child_process') {
            return { execFile: (cmd, args, _opts, cb) => { execCalls.push([cmd, args]); cb(null, 'int32 1'); } };
        }
        return require(mod);
    };
    const world = {
        require: fakeRequire,
        process: { platform: 'linux', pid: process.pid, env: { WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'KDE' } },
        document: { getElementById: () => overlay, body: { appendChild() {} } },
        localStorage: { getItem: () => null, setItem() {} },
        nw: { App: { fullArgv: [], manifest: {} }, Window: { get: () => main, open: (_p, _o, cb) => cb(nwWin) }, Screen: { Init() {}, screens: [{ work_area: { x: 0, y: 0, width: 1920, height: 1080 } }] } },
        RRPopoutBridge: { dressLike: () => Promise.resolve(), attach() {}, setAsleep() {} },
        setTimeout: fn => { fn(); return 1; }, clearTimeout() {}
    };
    world.window = world;
    vm.runInNewContext(readSrc('utils/DetachedWindow.js'), world);
    const api = world.RRDetachedWindow.create({
        overlayId: 'forge', panelSelector: '.p', headerSelector: '.h', titleSelector: '.t', page: 'p.html',
        minWidth: 500, minHeight: 400, storageKey: 's', popoutKey: 'k', poppedClass: 'pop', gripClass: 'g',
        isOpen: () => true
    });
    api.open(overlay);
    await new Promise(r => setImmediate(r));
    execCalls.length = 0;

    api.minimize();
    assert.equal(api.isMinimized(), true);
    api.open(overlay);
    assert.equal(api.isMinimized(), false);
    assert.ok(execCalls.some(([cmd, args]) => cmd === 'dbus-send' && args.includes('org.kde.kwin.Scripting.loadScript')),
        'open() on an already-popped window triggers KWin raise script on Wayland');
});

// ---------------------------------------------------------------------------
// 8. DetachedWindow.startDrag pointercancel cleanup & maximized resize grip
// ---------------------------------------------------------------------------

test('8. DetachedWindow cleans up drag on pointercancel and skips pointer capture when maximized', async () => {
    const doc = fakeTarget();
    const header = Object.assign(fakeTarget(), { querySelector: () => ({}), querySelectorAll: () => [], appendChild() {} });
    const panel = {
        style: { cssText: '' },
        getBoundingClientRect: () => ({ left: 10, top: 20, width: 600, height: 500 }),
        querySelector: sel => (sel === '.h' ? header : { textContent: 'Forge' })
    };
    const overlay = {
        style: { display: 'flex' },
        classList: { add() {}, remove() {} },
        querySelector: sel => (sel === '.p' ? panel : null)
    };
    doc.getElementById = () => overlay;

    // 8a. In-page drag cleans up on pointercancel.
    const webWorld = {
        document: doc,
        innerWidth: 1280, innerHeight: 720,
        localStorage: { getItem: () => null, setItem() {} },
        addEventListener() {}
    };
    webWorld.window = webWorld;
    vm.runInNewContext(readSrc('utils/DetachedWindow.js'), webWorld);
    const webApi = webWorld.RRDetachedWindow.create({
        overlayId: 'forge', panelSelector: '.p', headerSelector: '.h', titleSelector: '.t', page: 'p.html',
        minWidth: 400, minHeight: 300, storageKey: 's', popoutKey: 'k', floatingClass: 'f', poppedClass: 'pop', gripClass: 'g',
        isOpen: () => true
    });
    webApi.install(overlay);
    const beforeCount = doc.listeners.length;
    header.fire('pointerdown', { button: 0, clientX: 50, clientY: 50, target: { closest: () => null }, preventDefault() {} });
    assert.equal(doc.listeners.length, beforeCount + 3, 'move, up, and cancel listeners registered');
    doc.fire('pointercancel');
    assert.equal(doc.listeners.length, beforeCount, 'all drag listeners removed on pointercancel');

    // 8b. Maximized pop-out resize grip does not preventDefault or call setPointerCapture.
    const grips = [];
    const main = Object.assign(new EventEmitter(), { x: 0, y: 0, width: 1280, height: 720 });
    const childDoc = Object.assign(fakeTarget(), {
        readyState: 'complete', title: 'Forge',
        documentElement: { style: {}, classList: { add() {}, toggle() {} } },
        body: { style: {}, appendChild(el) { if (el && el.dataset && el.dataset.edge) grips.push(el); } },
        createElement: () => Object.assign(fakeTarget(), { dataset: {}, captured: 0, setPointerCapture() { this.captured++; } })
    });
    const nwWin = Object.assign(new EventEmitter(), {
        x: 0, y: 0, width: 900, height: 600, window: { document: childDoc },
        setMinimumSize() {}, resizeTo() {}, moveTo() {}, show() {}, hide() {}, focus() {}, maximize() {}, restore() {}, close() {}, setAlwaysOnTop() {}
    });
    const popWorld = {
        document: { getElementById: () => overlay, body: { appendChild() {} } },
        localStorage: { getItem: () => null, setItem() {} },
        nw: { Window: { get: () => main, open: (_p, _o, cb) => cb(nwWin) }, Screen: { Init() {}, screens: [{ work_area: { x: 0, y: 0, width: 1920, height: 1080 } }] } },
        RRPopoutBridge: { dressLike: () => Promise.resolve(), attach() {}, setAsleep() {} },
        setTimeout: fn => { fn(); return 1; }, clearTimeout() {}
    };
    popWorld.window = popWorld;
    vm.runInNewContext(readSrc('utils/DetachedWindow.js'), popWorld);
    const popApi = popWorld.RRDetachedWindow.create({
        overlayId: 'forge', panelSelector: '.p', headerSelector: '.h', titleSelector: '.t', page: 'p.html',
        minWidth: 400, minHeight: 300, storageKey: 's', popoutKey: 'k', poppedClass: 'pop', gripClass: 'g',
        isOpen: () => true
    });
    popApi.open(overlay);
    await new Promise(r => setImmediate(r));
    assert.ok(grips.length > 0);
    assert.equal(popApi.toggleFit(), true, 'pop-out enters maximized state');
    let prevented = false;
    grips[0].fire('pointerdown', { button: 0, pointerId: 1, screenX: 10, screenY: 10, preventDefault() { prevented = true; } });
    assert.equal(grips[0].captured, 0, 'no setPointerCapture while maximized');
    assert.equal(prevented, false, 'no preventDefault while maximized');
});

// ---------------------------------------------------------------------------
// 9, 10, 11, 12. RRForgeDesigns security, case-insensitive move, thumbnail preservation, Web base64 & flush
// ---------------------------------------------------------------------------

test('9-12. RRForgeDesigns prevents traversal, preserves case-insensitive moves & thumbnails, handles Uint8Array picture & Web flush', async () => {
    global.rrEscapeHtml = s => String(s);
    global.RRDialog = { confirm: async () => true, prompt: async () => '' };
    const D = require('../src/forge/ForgeDesigns.js');
    const t = s => s;

    // 9. folderName sanitization & path traversal rejection
    assert.equal(D.folderName('..'), '');
    assert.equal(D.folderName('.'), '');
    assert.equal(D.folderName('...Hero.v2...'), 'Hero.v2');
    assert.equal(D.folderName('a\x00b\x1fc'), 'abc');
    assert.equal(D.folderName('../escape'), 'escape');

    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-designs-audit-'));
    try {
        assert.throws(() => D.dir(base, '..'), /Invalid design path segment/);
        assert.throws(() => D.dir(base, '../outside'), /Invalid design path segment/);
        assert.throws(() => D.dir(base, 'a/b'), /Invalid design path segment/);
        await assert.rejects(() => D.save(base, '', '../evil', { a: 1 }, null, null, t), /Invalid design path segment/);
        assert.throws(() => D.read(base, '..', 'secret'), /Invalid design path segment/);
        await assert.rejects(() => D.remove(base, '', '../evil', t), /Invalid design path segment/);

        // 10a. Moving with picture == null preserves existing .png thumbnail
        const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
        assert.equal(await D.save(base, 'Alpha', 'Chair', { v: 1 }, pngBytes, null, t), true);
        assert.equal(await D.save(base, 'Beta', 'Chair', { v: 2 }, null, { group: 'Alpha', name: 'Chair' }, t), true);
        assert.equal(fs.existsSync(path.join(base, 'Alpha', 'Chair.json')), false);
        assert.equal(fs.existsSync(path.join(base, 'Alpha', 'Chair.png')), false);
        assert.deepEqual(fs.readFileSync(path.join(base, 'Beta', 'Chair.png')), pngBytes, 'thumbnail moved intact when picture is null');

        // 10b. Case-insensitive move (same ino/dev via symlink/hardlink or win32/darwin) does not delete freshly saved file
        // Simulate case-insensitive move by hard-linking or loading in a win32 sandbox
        const winCtx = {
            require,
            Buffer,
            process: { platform: 'win32' },
            RRDialog: { confirm: async () => true },
            rrEscapeHtml: s => String(s),
            window: {}
        };
        winCtx.window = winCtx;
        vm.createContext(winCtx);
        vm.runInContext(readSrc('forge/ForgeDesigns.js'), winCtx);
        const DWin = winCtx.RRForgeDesigns;
        // On Linux fs, simulate case-insensitive dir by making 'group' and 'Group' point to same inode via hardlink check,
        // and test win32 case-insensitive path comparison directly:
        const fakeFiles = new Map();
        const normKey = f => path.resolve(f).toLowerCase();
        const ciFs = {
            existsSync: f => fakeFiles.has(normKey(f)),
            mkdirSync: () => {},
            writeFileSync: (f, d) => fakeFiles.set(normKey(f), d),
            readFileSync: f => fakeFiles.get(normKey(f)),
            rmSync: f => fakeFiles.delete(normKey(f))
        };
        const ciCtx = {
            require: m => (m === 'fs' ? ciFs : require(m)),
            Buffer,
            process: { platform: 'win32' },
            RRDialog: { confirm: async () => true },
            rrEscapeHtml: s => String(s),
            window: {}
        };
        ciCtx.window = ciCtx;
        vm.createContext(ciCtx);
        vm.runInContext(readSrc('forge/ForgeDesigns.js'), ciCtx);
        await ciCtx.RRForgeDesigns.save(base, 'bridge', 'Chair', { v: 1 }, pngBytes, null, t);
        await ciCtx.RRForgeDesigns.save(base, 'Bridge', 'Chair', { v: 2 }, null, { group: 'bridge', name: 'Chair' }, t);
        assert.ok(ciFs.existsSync(path.join(base, 'Bridge', 'Chair.json')), 'case-only group rename must not delete saved JSON');
        assert.ok(ciFs.existsSync(path.join(base, 'Bridge', 'Chair.png')), 'case-only group rename must not delete saved PNG');
        assert.equal(JSON.parse(ciFs.readFileSync(path.join(base, 'Bridge', 'Chair.json'))).v, 2);

        // 11. picture() handles Web Uint8Array (even without Buffer) and catches readFileSync errors
        const webPicCtx = {
            require: m => (m === 'fs' ? {
                existsSync: () => true,
                readFileSync: f => {
                    if (f.endsWith('broken.png')) throw new Error('not preloaded');
                    return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
                }
            } : require(m)),
            Uint8Array,
            ArrayBuffer,
            TextEncoder,
            btoa: s => Buffer.from(s, 'binary').toString('base64'),
            window: {}
        };
        webPicCtx.window = webPicCtx;
        vm.createContext(webPicCtx);
        vm.runInContext(readSrc('forge/ForgeDesigns.js'), webPicCtx);
        assert.equal(webPicCtx.RRForgeDesigns.picture('/proj/a.png'), 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'));
        assert.equal(webPicCtx.RRForgeDesigns.picture('/proj/broken.png'), '', 'readFileSync error returns empty string instead of throwing');

        // 12. save() and remove() await RPGReactorHost.flush() in Web mode
        let flushes = 0;
        const prevHost = globalThis.RPGReactorHost;
        globalThis.RPGReactorHost = { mode: 'web', flush: async () => { flushes++; } };
        try {
            await D.save(base, '', 'WebItem', { ok: true }, null, null, t);
            assert.equal(flushes, 1, 'save() flushes in Web mode');
            await D.remove(base, '', 'WebItem', t);
            assert.equal(flushes, 2, 'remove() flushes in Web mode');
        } finally {
            if (prevHost === undefined) delete globalThis.RPGReactorHost; else globalThis.RPGReactorHost = prevHost;
        }
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// 13. ForgeManager.onProjectChanged resets designGroup on Forge tools
// ---------------------------------------------------------------------------

test('13. ForgeManager.onProjectChanged resets designGroup and _openedDesign on Forge tools', () => {
    const { ForgeManager } = loadForgeManager();
    const forge = new ForgeManager({});
    forge.propBuilder = { projectPath: '/projA', _openedDesign: { group: 'Bosses', name: 'Statue' }, designGroup: 'Bosses', detach() {} };
    forge.animationGenerator = { projectPath: '/projA', _openedDesign: { group: 'FX', name: 'Boom' }, designGroup: 'FX', detach() {} };

    forge.onProjectChanged();
    assert.equal(forge.propBuilder.designGroup, '');
    assert.equal(forge.propBuilder._openedDesign, null);
    assert.equal(forge.animationGenerator.designGroup, '');
    assert.equal(forge.animationGenerator._openedDesign, null);
});

// ---------------------------------------------------------------------------
// 14. ProjectTools: Web async read fallback, dotted image names, save refreshes, scrollable list
// ---------------------------------------------------------------------------

test('14. ProjectTools handles Web async reads, dotted image names, post-save refreshes, and scrollable list', async () => {
    const ProjectTools = require('../src/forge/ProjectTools/ProjectTools.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pt-audit-'));
    const prevWindow = global.window;
    const prevDialog = global.RRDialog;
    const prevDocument = global.document;
    try {
        fs.mkdirSync(path.join(root, 'data'), { recursive: true });
        fs.mkdirSync(path.join(root, 'forge', 'tools'), { recursive: true });
        fs.mkdirSync(path.join(root, 'img', 'sv_enemies'), { recursive: true });
        fs.writeFileSync(path.join(root, 'forge', 'tools', 'Tool1.html'), '<h1>hi</h1>', 'utf8');
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        fs.writeFileSync(path.join(root, 'img', 'sv_enemies', 'boss.v2.png'), png);
        fs.writeFileSync(path.join(root, 'img', 'evil.js'), 'bad', 'utf8');
        fs.writeFileSync(path.join(root, 'data', 'Tilesets.json'), JSON.stringify([null, { id: 1, name: 'Field' }]), 'utf8');
        fs.writeFileSync(path.join(root, 'data', 'System.json'), JSON.stringify({ versionId: 1, gameTitle: 'Game' }), 'utf8');

        const posted = [];
        const frameWin = { postMessage: m => posted.push(m) };
        let titleRefreshes = 0;
        let tilesetRefreshes = 0;
        global.window = { I18n: null, addEventListener() {}, removeEventListener() {} };
        global.RRDialog = { confirm: async () => true, alert: async () => {} };

        const db = {
            dataFiles: [['tilesets', 'Tilesets.json'], ['system', 'System.json']],
            data: { tilesets: [null, { id: 1, name: 'Field' }], system: { versionId: 1, gameTitle: 'Game' } },
            savedState: { tilesets: 's1', system: 's2' },
            dataGeneration: 0,
            mutationGeneration: 0,
            serialize: v => JSON.stringify(v),
            captureSavedState(k) { this.savedState[k] = this.serialize(this.data[k]); },
            saveJSON: async (p, file, data) => {
                fs.writeFileSync(path.join(p, 'data', file), JSON.stringify(data, null, 2));
                return true;
            }
        };
        const controller = {
            currentProject: { path: root, name: 'Game' },
            databaseManager: db,
            captureProjectOwnership: () => ({ project: { path: root, name: 'Game' } }),
            verifyProjectOwnership: () => {},
            updateWindowTitle: () => { titleRefreshes++; },
            refreshTilesetSurfaces: async () => { tilesetRefreshes++; }
        };

        const pt = new ProjectTools();
        pt.projectController = controller;
        pt._syncProjectPath();
        pt.frame = { contentWindow: frameWin };

        // 14a. Dotted image name (boss.v2 -> boss.v2.png) works; evil.js still refused.
        pt._handleImage({ path: 'sv_enemies/boss.v2' });
        assert.equal(posted.at(-1).ok, true);
        assert.equal(posted.at(-1).dataUrl, 'data:image/png;base64,' + png.toString('base64'));
        pt._handleImage({ path: 'evil.js' });
        assert.equal(posted.at(-1).ok, false);

        // 14b. _handleSave refreshes window title and tileset surfaces on Tilesets.json.
        pt._sendInit();
        await pt._handleSave({ file: 'Tilesets.json', data: [null, { id: 1, name: 'Updated Field' }] });
        assert.equal(posted.at(-1).ok, true);
        assert.equal(titleRefreshes, 1, 'updateWindowTitle called after save');
        assert.equal(tilesetRefreshes, 1, 'refreshTilesetSurfaces called after Tilesets.json save');

        // 14c. _renderList uses scrollable container styling (overflow-y: auto; flex: 1; min-height: 0;).
        const listEl = { appendChild() {} };
        const rootEl = { innerHTML: '', querySelector: () => listEl };
        global.document = { createElement: () => ({ style: {}, className: '', textContent: '', setAttribute() {}, appendChild() {}, addEventListener() {} }) };
        pt.root = rootEl;
        pt._renderList();
        assert.match(rootEl.innerHTML, /overflow-y:\s*auto/);
        assert.match(rootEl.innerHTML, /flex:\s*1/);
        assert.match(rootEl.innerHTML, /min-height:\s*0/);

        // 14d. Web mode async fallback via fs.readFileAsync for unpreloaded HTML tool and image.
        const origLoad = Module._load;
        const webFs = {
            existsSync: p => fs.existsSync(p),
            realpathSync: p => fs.realpathSync(p),
            statSync: p => fs.statSync(p),
            lstatSync: null,
            openSync: null,
            readFileSync: () => { throw new Error('Web project file is not preloaded for synchronous access'); },
            readFileAsync: async (p, enc) => {
                const buf = fs.readFileSync(p);
                return enc ? buf.toString(enc) : new Uint8Array(buf);
            }
        };
        Module._load = function(request, parent, isMain) {
            if (request === 'fs') return webFs;
            return origLoad.call(this, request, parent, isMain);
        };
        try {
            const webPt = new ProjectTools();
            webPt.projectController = controller;
            webPt._syncProjectPath();
            const webPosted = [];
            webPt.frame = { contentWindow: { postMessage: m => webPosted.push(m) } };

            await webPt._handleImage({ path: 'sv_enemies/boss.v2' });
            assert.equal(webPosted.at(-1).ok, true, 'Web mode _handleImage falls back to readFileAsync');
            assert.equal(webPosted.at(-1).dataUrl, 'data:image/png;base64,' + png.toString('base64'));

            const mounted = [];
            webPt.root = { innerHTML: '', style: { cssText: '' }, appendChild(n) { mounted.push(n); } };
            await webPt._openTool({ name: 'Tool1', relPath: 'forge/tools/Tool1.html' });
            assert.ok(webPt.frame && webPt.frame.srcdoc === '<h1>hi</h1>', 'Web mode _openTool falls back to readFileAsync');
            webPt._closeTool();
        } finally {
            Module._load = origLoad;
        }
    } finally {
        if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
        if (prevDialog === undefined) delete global.RRDialog; else global.RRDialog = prevDialog;
        if (prevDocument === undefined) delete global.document; else global.document = prevDocument;
        fs.rmSync(root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// 15. HelperThreads worker pool resilience
// ---------------------------------------------------------------------------

test('15. HelperThreads handles worker exit, mid-spawn failure cleanup, and mid-loop start() throws', () => {
    function loadHelperWithWorkers(makeWorker) {
        const fakeRequire = mod => {
            if (mod === 'worker_threads') return { Worker: makeWorker };
            if (mod === 'os') return { availableParallelism: () => 5, totalmem: () => 32e9 };
            return require(mod);
        };
        const ctx = {
            require: fakeRequire,
            process: { versions: { node: process.versions.node }, env: {} },
            Atomics,
            Int32Array,
            SharedArrayBuffer,
            setTimeout,
            clearTimeout,
            console,
            globalThis: {}
        };
        ctx.globalThis = ctx;
        vm.createContext(ctx);
        vm.runInContext(readSrc('forge/HelperThreads.js'), ctx);
        return ctx.RRHelperThreads;
    }

    // 15a. Mid-spawn throw terminates already-spawned workers instead of leaking them.
    let spawned = 0;
    let terminated = 0;
    const T1 = loadHelperWithWorkers(function FakeWorker() {
        spawned++;
        if (spawned === 3) throw new Error('spawn failed');
        const w = new EventEmitter();
        w.unref = () => {};
        w.terminate = async () => { terminated++; };
        return w;
    });
    assert.equal(T1.pool(), null);
    assert.equal(terminated, 2, 'already-spawned workers terminated when worker #3 threw');

    // 15b. Unexpected worker exit clears the pool (and signals activeDone).
    const workers = [];
    const T2 = loadHelperWithWorkers(function FakeWorker() {
        const w = new EventEmitter();
        w.unref = () => {};
        w.terminated = false;
        w.terminate = async () => { w.terminated = true; };
        w.postMessage = () => {};
        workers.push(w);
        return w;
    });
    const pool = T2.pool();
    assert.equal(pool.length, 4);
    const run = T2.start('mod.js', 'paint', k => ({ k }), {});
    // Simulate unexpected worker exit before wait():
    workers[0].emit('exit', 1);
    assert.equal(T2._pool, undefined, 'pool cleared on unexpected worker exit');
    assert.equal(workers.every(w => w.terminated), true, 'all sibling workers terminated');
    assert.equal(run.wait(), false, 'wait() returns false immediately without waiting 60s');

    // 15c. jobOf throwing on first item re-arms idle timer; throwing after partial postMessage closes pool.
    const workers3 = [];
    const T3 = loadHelperWithWorkers(function FakeWorker() {
        const w = new EventEmitter();
        w.unref = () => {};
        w.terminated = false;
        w.terminate = async () => { w.terminated = true; };
        w.postMessage = () => {};
        workers3.push(w);
        return w;
    });
    T3.pool();
    assert.throws(() => T3.start('mod.js', 'paint', () => { throw new Error('bad job 0'); }, {}), /bad job 0/);
    assert.ok(T3._idle, 'idle timer re-armed when jobOf threw before posting');
    assert.ok(T3._pool, 'pool kept alive when nothing was posted');

    assert.throws(() => T3.start('mod.js', 'paint', k => {
        if (k === 1) throw new Error('bad job 1');
        return { k };
    }, {}), /bad job 1/);
    assert.equal(T3._pool, undefined, 'pool closed when start() threw after partial dispatch');
    assert.equal(workers3.every(w => w.terminated), true);
    T3.close();
});

// ---------------------------------------------------------------------------
// 16. RandomPartsMenu listener cleanup & Escape handling
// ---------------------------------------------------------------------------

test('16. RandomPartsMenu disposes/prunes ownerDocument listeners and Escape closes only an open menu', () => {
    const Menu = require('../src/forge/RandomPartsMenu.js');
    const doc = fakeTarget();

    function makeWidget() {
        const toggle = Object.assign(fakeTarget(), { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
        const menu = Object.assign(fakeTarget(), { hidden: true, innerHTML: '' });
        const el = {
            isConnected: true,
            ownerDocument: doc,
            querySelector: sel => (sel === '.rr-random-parts-toggle' ? toggle : menu)
        };
        return { el, toggle, menu };
    }

    // Mount #1 then disconnect it and mount #2: #1's listeners are auto-pruned.
    const w1 = makeWidget();
    const dispose1 = Menu.bind(w1.el, () => {});
    assert.equal(typeof dispose1, 'function');
    assert.equal(doc.listeners.length, 2, 'click + keydown attached');

    w1.el.isConnected = false;
    const w2 = makeWidget();
    const dispose2 = Menu.bind(w2.el, () => {});
    assert.equal(doc.listeners.length, 2, 'disconnected mount #1 pruned; no listener accumulation');

    // Escape when menu is CLOSED must NOT preventDefault or stopPropagation (lets Forge close).
    let prevented = false, stopped = false;
    doc.fire('keydown', { key: 'Escape', preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
    assert.equal(prevented, false);
    assert.equal(stopped, false);

    // Open the menu, press Escape: closes menu AND prevents/stops propagation in capture phase so Forge stays open.
    w2.toggle.fire('click', { stopPropagation() {} });
    assert.equal(w2.menu.hidden, false);
    const keyListener = doc.listeners.find(l => l.type === 'keydown');
    assert.equal(keyListener.cap, true, 'keydown registered in capture phase ahead of Forge modal handler');
    doc.fire('keydown', { key: 'Escape', preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
    assert.equal(w2.menu.hidden, true);
    assert.equal(prevented, true);
    assert.equal(stopped, true);

    // Explicit dispose removes all document listeners.
    dispose2();
    assert.equal(doc.listeners.length, 0);
});
