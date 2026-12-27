/**
 * Mobile & touch screen UI: the editor's touch layout (TouchUIManager with the real OptionsManager, TilemapManager
 * and MapHistory code) and the game's on-screen controls (ReactorTouchControls with the real Input and TouchInput).
 * tests/smoke/nw-touch-ui.cjs drives both with real fingers.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const TouchUI = require('../src/utils/TouchUIManager.js');
const { createDocument } = require('./helpers/card-dom.cjs');
const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

/** A window with listeners in the order they were added, as a browser calls them. */
function fakeWindow(document, store = new Map()) {
    const listeners = [];
    return {
        document, store,
        matchMedia: () => ({ matches: false }),
        navigator: { maxTouchPoints: 0 },
        innerWidth: 1280,
        localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) },
        addEventListener: (type, handler) => listeners.push([type, handler]),
        dispatchEvent(event) { this.fire(event.type, event); return true; },
        /** Whether the event would have gone on to PIXI and the map's tools. */
        fire(type, given = {}) {
            let through = true;
            const event = Object.assign({ stopImmediatePropagation() { through = false; } }, given, { type });
            for (const [name, handler] of listeners) if (name === type) handler(event);
            return through;
        }
    };
}

/** The editor page as far as the touch layout goes. */
function editorPage() {
    const { document } = createDocument();
    document.body = document.createElement('body');
    for (const [id, parent] of [['editor-ui', null], ['canvas-container', 'editor-ui']]) {
        const element = document.createElement('div');
        element.id = id;
        (parent ? document.getElementById(parent) : document.body).appendChild(element);
        const own = document.getElementById;
        document.getElementById = wanted => wanted === id ? element : own.call(document, wanted);
    }
    return document;
}

/** The real OptionsManager over the page's window. */
function optionsManager(win) {
    const document = { getElementById: () => null, documentElement: { setAttribute() {}, removeAttribute() {}, hasAttribute: () => false }, addEventListener() {}, readyState: 'loading' };
    const context = vm.createContext({ console, window: win, document, localStorage: win.localStorage, CustomEvent: class { constructor(type, init) { Object.assign(this, init, { type }); } } });
    return vm.runInContext(read('editor', 'src', 'OptionsManager.js') + '\nnew OptionsManager();', context);
}

test('the touch layout: on for touch devices, or as chosen', () => {
    const desktop = { matchMedia: () => ({ matches: false }), navigator: { maxTouchPoints: 0 }, innerWidth: 1440 };
    const phone = { matchMedia: () => ({ matches: true }), navigator: { maxTouchPoints: 5 }, innerWidth: 390 };
    assert.equal(TouchUI.shouldActivate('auto', desktop), false);
    assert.equal(TouchUI.shouldActivate('auto', phone), true);
    assert.equal(TouchUI.shouldActivate('on', desktop), true);
    assert.equal(TouchUI.shouldActivate('off', phone), false);
});

test('Options saves the touch layout in the settings record, and the next start reads it from there', () => {
    const document = editorPage(), win = fakeWindow(document);
    const manager = new TouchUI.TouchUIManager({ window: win, document });
    win.RRTouchUI = { instance: manager };
    manager.init();
    assert.equal(manager.isActive(), false);

    const options = optionsManager(win);
    assert.equal(options.getTouchUIMode(), 'auto');
    assert.equal(options.setTouchUIMode('on'), 'on');
    assert.equal(manager.isActive(), true, 'applied at once');
    assert.equal(JSON.parse(win.store.get('rr-settings')).touchUI, 'on');
    assert.deepEqual([...win.store.keys()], ['rr-settings'], 'one record, so the two cannot disagree');

    const next = new TouchUI.TouchUIManager({ window: fakeWindow(document, win.store), document });
    assert.equal(next.getMode(), 'on');
    options.setTouchUIMode('off');
    assert.equal(new TouchUI.TouchUIManager({ window: fakeWindow(document, win.store), document }).getMode(), 'off');
});

test('the quick bar and the drawer live in the project screen, so the welcome screen has neither', () => {
    const document = editorPage(), win = fakeWindow(document);
    const manager = new TouchUI.TouchUIManager({ window: win, document, mode: 'on' });
    manager.init();
    const host = document.getElementById('editor-ui');
    assert.equal(manager.barEl.parentNode, host);
    assert.equal(manager.backdropEl.parentNode, host);
    assert.equal(manager.barEl.querySelectorAll('.rr-touch-bar-btn').length, 8);
    manager.toggleDrawer();
    assert.equal(document.body.classList.contains('rr-touch-drawer-open'), true);
    manager.setMode('off');
    assert.equal(document.body.classList.contains('rr-touch-ui'), false);
    assert.equal(document.body.classList.contains('rr-touch-drawer-open'), false);
});

test('the touch layout stands under every window, and its Database rules name what the page has', () => {
    const css = read('editor', 'css', 'styles.css'), html = read('editor', 'index.html');
    const zOf = selector => {
        const at = css.indexOf('\n' + selector + ' {');
        assert.ok(at >= 0, selector);
        return Number(/z-index:\s*(\d+)/.exec(css.slice(at, css.indexOf('}', at)))[1]);
    };
    const windows = Number(/#database-viewer \{[^}]*z-index:\s*(\d+)/.exec(css)[1]);
    for (const selector of ['.rr-touch-bar', '.rr-touch-drawer-backdrop', 'body.rr-touch-ui #sidebar']) {
        assert.ok(zOf(selector) < windows, `${selector} is under the Database`);
    }
    assert.doesNotMatch(css, /#database-modal|\.database-sidebar|\.database-container/);
    for (const name of ['database-content', 'database-navigation']) {
        assert.match(css, new RegExp(`:is\\(html\\.rr-web, body\\.rr-touch-ui\\) \\.${name} \\{`));
        assert.match(html, new RegExp(`class="${name}"`));
    }
});

/** A 50 x 50 map of 48 px tiles in an 800 x 600 panel, with TilemapManager's own zoom and scroll code. */
function pinchWorld() {
    const document = editorPage(), win = fakeWindow(document);
    const container = document.getElementById('canvas-container');
    container.getBoundingClientRect = () => ({ left: 100, top: 50, width: 800, height: 600 });
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    const context = vm.createContext({ console, document, window: win, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0 });
    const Tilemap = vm.runInContext(read('editor', 'src', 'TilemapManager.js') + '\nTilemapManager;', context);
    const scale = { x: 1, y: 1, set(x, y) { this.x = x; this.y = y; } };
    const zooms = [];
    const tilemap = Object.assign(Object.create(Tilemap.prototype), {
        TILE_SIZE: 48, TILE_WIDTH: 48, TILE_HEIGHT: 48, currentMap: { width: 50, height: 50 },
        container: { x: -400, y: -400, scale }, onZoomChange: value => zooms.push(value),
        requestRender() {}, applyViewportCrop() {}, updateScrollbars() {}, pauseLazyLoading() {}, resumeLazyLoading() {},
        usesVirtualViewport: () => false, scheduleVirtualViewportRefresh() {}, neighborReach: () => ({ left: 0, top: 0, right: 0, bottom: 0 })
    });
    const calls = [];
    win.reactor = {
        // As in the editor: the page's own field is never filled in; ProjectController has the map.
        tilemapManager: null,
        projectController: { getTilemapManager: () => tilemap },
        mapHistory: { mark: () => 'mark', backTo: mark => calls.push(['backTo', mark]), settle() {} },
        eventManager: { isDragging: false, resetMapClickTracking() { calls.push(['clicks']); } }
    };
    const manager = new TouchUI.TouchUIManager({ window: win, document, mode: 'on' });
    manager.init();
    const finger = (type, pointerId, clientX, clientY, more) => win.fire(type, Object.assign({ pointerId, clientX, clientY, pointerType: 'touch', target: canvas }, more));
    return { win, manager, tilemap, zooms, calls, finger, container, canvas };
}

test('two fingers zoom the real map about the point between them', () => {
    const { tilemap, zooms, calls, finger } = pinchWorld();
    assert.equal(finger('pointerdown', 1, 400, 350), true, 'one finger is the map tools\' own');
    assert.equal(finger('pointerdown', 2, 600, 350), false, 'the second is not');
    assert.deepEqual(calls, [['backTo', 'mark'], ['clicks']], 'what the first finger drew is taken back');
    // The point of the map between the fingers, in map pixels.
    const under = () => ({ x: (400 - tilemap.container.x) / tilemap.container.scale.x, y: (300 - tilemap.container.y) / tilemap.container.scale.y });
    const before = under();
    for (let step = 1; step <= 10; step++) {
        assert.equal(finger('pointermove', 1, 400 - step * 10, 350), false);
        assert.equal(finger('pointermove', 2, 600 + step * 10, 350), false);
    }
    assert.ok(Math.abs(tilemap.container.scale.x - 2) < 0.03, `twice as far apart, twice the size: ${tilemap.container.scale.x}`);
    assert.equal(Number.isInteger(Math.round(tilemap.container.scale.x * 48 * 1e6) / 1e6), true, 'a tile is a whole number of pixels');
    assert.ok(Math.abs(under().x - before.x) < 3 && Math.abs(under().y - before.y) < 3, 'about the point between them');
    assert.equal(zooms.at(-1), tilemap.container.scale.x, 'the zoom readout follows');
});

test('two fingers scroll the map, no further than its edge, and none paints until all are up', () => {
    const { win, tilemap, finger } = pinchWorld();
    finger('pointerdown', 1, 400, 350);
    finger('pointerdown', 2, 500, 350);
    finger('pointermove', 1, 430, 370);
    finger('pointermove', 2, 530, 370);
    assert.ok(Math.abs(tilemap.container.x - -370) <= 6 && Math.abs(tilemap.container.y - -380) <= 6, `${tilemap.container.x}, ${tilemap.container.y}`);
    for (let step = 0; step < 40; step++) {
        finger('pointermove', 1, 430 + step * 40, 370);
        finger('pointermove', 2, 530 + step * 40, 370);
    }
    assert.ok(tilemap.container.x <= 60, `held to the edge: ${tilemap.container.x}`);
    assert.equal(tilemap._viewportGestures, 1);
    finger('pointerup', 1, 0, 0);
    assert.equal(finger('pointermove', 2, 10, 10), false, 'the finger left over does not paint');
    finger('pointerup', 2, 0, 0);
    assert.equal(tilemap._viewportGestures, 0);
    assert.equal(finger('pointerdown', 3, 400, 350), true, 'the next finger is the tools\' again');
    win.reactor.mapEditor3D = { enabled: true };
    finger('pointerup', 3, 0, 0);
    finger('pointerdown', 4, 400, 350);
    assert.equal(finger('pointerdown', 5, 500, 350), true, 'the 3D view has its own camera');
});

test('MapHistory.backTo takes back what the first finger did, in any tool, and keeps every tool\'s Redo', () => {
    const MapHistory = require('../src/utils/MapHistory.js');
    const tool = () => ({ undoStack: [], redoStack: [],
        act(step) { this.undoStack.push(step); this.redoStack = []; },
        undo() { this.redoStack.push(this.undoStack.pop()); }, redo() { this.undoStack.push(this.redoStack.pop()); } });
    const tiles = tool(), terrain = tool(), announced = [];
    const history = new MapHistory({ onStep: step => announced.push(step.kind) });
    let stroke = null;
    history.register('tiles', { object: tiles, settle: () => { if (stroke) tiles.act(stroke); stroke = null; } });
    history.register('terrain', { object: terrain });
    tiles.act('t1'); terrain.act('g1'); terrain.act('g2'); tiles.act('t2');
    history.undo(); history.undo();
    announced.length = 0;
    const stands = () => JSON.stringify([history.undoList, history.redoList, tiles.undoStack, tiles.redoStack, terrain.undoStack, terrain.redoStack]);
    const before = stands();

    history.backTo(history.mark());
    assert.equal(stands(), before, 'nothing done, nothing undone');
    for (const act of [() => { stroke = 'still being drawn'; }, () => tiles.act('t3'), () => terrain.act('g3')]) {
        const mark = history.mark();
        act();
        history.backTo(mark);
        assert.equal(stands(), before);
    }
    assert.deepEqual(announced, []);
    history.redo(); history.redo();
    assert.deepEqual([[...tiles.undoStack], [...terrain.undoStack]], [['t1', 't2'], ['g1', 'g2']], 'and Redo goes on from there');
});

/** The game's real input files on a phone, with the scene the test puts up. */
function game({ mobile = true } = {}) {
    const dom = createDocument(), { document } = dom;
    document.body = document.createElement('body');
    const heard = {};
    const listen = (type, handler) => { (heard[type] = heard[type] || []).push(handler); };
    document.addEventListener = listen;
    const ctx = vm.createContext({
        console, document,
        window: Object.assign(dom.window, { matchMedia: () => ({ matches: false }), addEventListener: listen, removeEventListener() {}, navigator: {} }),
        navigator: { userAgent: 'iPhone', maxTouchPoints: 5, getGamepads: () => pads },
        Utils: { isMobileDevice: () => mobile, isOptionValid: () => false, canPlayOgg: () => true, canPlayM4a: () => true },
        Graphics: { pageToCanvasX: x => x, pageToCanvasY: y => y, isInsideCanvas: () => true },
        ConfigManager: { touchUI: true }, $dataSystem: null, SceneManager: { _scene: null }
    });
    const pads = [];
    vm.runInContext('globalThis.globalThis = globalThis; function Scene_Boot() {} function Scene_Title() {}', ctx);
    vm.runInContext(read('runtime', 'reactor_features.js'), ctx);
    vm.runInContext(read('runtime', 'reactor_core_io.js'), ctx);
    vm.runInContext('Input.initialize(); TouchInput.initialize();', ctx);
    const controls = ctx.ReactorTouchControls;
    const title = () => { ctx.$dataSystem = ctx.$dataSystem || {}; ctx.SceneManager._scene = vm.runInContext('new Scene_Title()', ctx); controls.refresh(); };
    const part = selector => controls._root.querySelector(selector);
    const button = action => controls._root.querySelectorAll('.rr-touch-buttons button').find(each => each.dataset.action === action);
    const press = (element, type, pointerId, clientX = 0, clientY = 0) =>
        element.dispatchEvent({ type, pointerId, clientX, clientY, preventDefault() {}, stopPropagation() {} });
    /** A touch event as the document hears it. */
    const touch = (type, target, touches) => {
        const event = { type, target, touches, changedTouches: [{ target, pageX: 5, pageY: 5 }], preventDefault() {} };
        for (const handler of heard[type] || []) handler(event);
    };
    const blur = () => { for (const handler of heard.blur) handler({}); };
    const frame = () => { ctx.Input.update(); ctx.TouchInput.update(); };
    return { ctx, controls, title, part, button, press, touch, blur, frame, pads, Input: ctx.Input, TouchInput: ctx.TouchInput };
}

test('the controls wait for the database and the player\'s options, then follow both', () => {
    const { ctx, controls, title } = game();
    controls.refresh();
    assert.equal(controls._root, null, 'no scene yet');
    ctx.SceneManager._scene = vm.runInContext('new Scene_Boot()', ctx);
    controls.refresh();
    assert.equal(controls._root, null, 'the boot scene is still loading');
    title();
    assert.ok(controls._root);

    for (const [what, off, on] of [
        ['Touch UI in the options', () => { ctx.ConfigManager.touchUI = false; }, () => { ctx.ConfigManager.touchUI = true; }],
        ['the Reactor Feature', () => { ctx.$dataSystem.rrFeatures = { mobileTouchControls: false }; }, () => { ctx.$dataSystem.rrFeatures = {}; }],
        ['rrTouchUI', () => { ctx.$dataSystem.rrTouchUI = 'off'; }, () => { delete ctx.$dataSystem.rrTouchUI; }]
    ]) {
        off(); controls.refresh();
        assert.equal(controls._root, null, `${what} takes them away`);
        on(); controls.refresh();
        assert.ok(controls._root, `${what} brings them back`);
    }
    ctx.ConfigManager._rrTouchUiFixed = true;
    ctx.ConfigManager.touchUI = false;
    assert.equal(controls.shouldEnable(), true, 'an MV game\'s touchUI is no choice of the player\'s');

    const saved = game();
    saved.ctx.ConfigManager.touchUI = false;
    saved.title();
    assert.equal(saved.controls._root, null, 'a saved "off" holds from the start');
    const desktop = game({ mobile: false });
    desktop.title();
    assert.equal(desktop.controls._root, null);
    desktop.ctx.$dataSystem.rrTouchUI = 'always';
    desktop.controls.refresh();
    assert.ok(desktop.controls._root);
});

test('the D-pad keeps its finger through the dead zone, and only that one', () => {
    const { controls, title, part, press, Input } = game();
    assert.deepEqual(Array.from(controls.directionsForOffset(4, 3, 12)), []);
    assert.deepEqual(Array.from(controls.directionsForOffset(0, -40, 12)), ['up']);
    assert.deepEqual(Array.from(controls.directionsForOffset(30, 30, 12)), ['right', 'down']);
    title();
    const pad = part('.rr-touch-dpad');
    pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
    const held = () => ['up', 'down', 'left', 'right'].filter(name => Input.isPressed(name));

    press(pad, 'pointerdown', 7, 66, 66);
    assert.deepEqual(held(), [], 'landed in the middle');
    press(pad, 'pointermove', 7, 120, 66);
    assert.deepEqual(held(), ['right']);
    press(pad, 'pointermove', 7, 66, 66);
    assert.deepEqual(held(), []);
    press(pad, 'pointermove', 7, 10, 66);
    assert.deepEqual(held(), ['left'], 'across the middle');
    press(pad, 'pointerdown', 8, 66, 120);
    press(pad, 'pointerup', 8, 66, 120);
    assert.deepEqual(held(), ['left'], 'a second finger changes nothing');
    press(pad, 'pointerup', 7, 10, 66);
    assert.deepEqual(held(), []);
    press(pad, 'pointermove', 7, 10, 66);
    assert.deepEqual(held(), [], 'lifted');
});

test('a touch on the controls is no tap on the game and no two-finger cancel', () => {
    const { ctx, controls, title, part, button, touch, frame, TouchInput } = game();
    title();
    const canvas = ctx.document.createElement('canvas'), pad = part('.rr-touch-dpad'), ok = button('ok');
    const state = () => [TouchInput.isTriggered(), TouchInput.isCancelled(), TouchInput.isReleased(), TouchInput.isPressed()];
    touch('touchstart', pad, [{ target: pad }]);
    touch('touchstart', ok, [{ target: pad }, { target: ok }]);
    touch('touchmove', pad, [{ target: pad }, { target: ok }]);
    touch('touchend', ok, [{ target: pad }]);
    frame();
    assert.deepEqual(state(), [false, false, false, false]);
    touch('touchstart', canvas, [{ target: pad }, { target: canvas }]);
    frame();
    assert.deepEqual(state(), [true, false, false, true], 'a tap on the game with a thumb on the D-pad');
    touch('touchstart', canvas, [{ target: pad }, { target: canvas }, { target: canvas }]);
    frame();
    assert.equal(TouchInput.isCancelled(), true, 'two fingers on the game still cancel');
    controls.unmount();
    touch('touchstart', canvas, [{ target: canvas }, { target: canvas }]);
    frame();
    assert.equal(TouchInput.isCancelled(), true);
});

test('keyboard, gamepad and on-screen button hold a name each on its own', () => {
    const { title, button, press, frame, pads, Input } = game();
    title();
    const ok = button('ok');
    Input._onKeyDown({ keyCode: 13, preventDefault() {} });
    press(ok, 'pointerdown', 1);
    press(ok, 'pointerup', 1);
    assert.equal(Input.isPressed('ok'), true, 'the key still holds it');
    press(ok, 'pointerdown', 1);
    Input._onKeyUp({ keyCode: 13 });
    assert.equal(Input.isPressed('ok'), true, 'the finger still holds it');
    pads.push({ index: 0, connected: true, buttons: [{ pressed: true }], axes: [0, 0] });
    Input._gamepadSeen = true;
    frame();
    pads[0].buttons[0].pressed = false;
    frame();
    assert.equal(Input.isPressed('ok'), true, 'the finger outlasts the pad too');
    press(ok, 'pointercancel', 1);
    assert.equal(Input.isPressed('ok'), false);
});

test('losing focus lets go and puts the knob and buttons back; a capture that throws is survived', () => {
    const { title, part, button, press, blur, Input } = game();
    title();
    const pad = part('.rr-touch-dpad'), ok = button('ok'), knob = pad.children[0], rest = 'rgba(15,18,24,0.44)';
    pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 132, height: 132 });
    pad.setPointerCapture = ok.setPointerCapture = () => { throw new Error('NotFoundError'); };
    press(pad, 'pointerdown', 1, 130, 66);
    press(ok, 'pointerdown', 2);
    assert.equal(Input.isPressed('right') && Input.isPressed('ok'), true);
    assert.ok(knob.style.transform);
    assert.notEqual(ok.style.background, rest);
    blur();
    assert.equal(Input.isPressed('right') || Input.isPressed('ok'), false);
    assert.equal(knob.style.transform, '');
    assert.equal(ok.style.background, rest);
    press(pad, 'pointerdown', 3, 0, 66);
    assert.equal(Input.isPressed('left'), true, 'and the pad works again');
});

test('the controls themselves keep clear of a notch', () => {
    const source = read('runtime', 'reactor_core_io.js');
    for (const [side, count] of [['left', 1], ['right', 1], ['bottom', 2]]) {
        assert.equal(source.split(`${side}:calc(18px + env(safe-area-inset-${side}, 0px))`).length - 1, count, side);
    }
});
