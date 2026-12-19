/**
 * Mobile & Touch Screen Alternate UI (Editor TouchUIManager + OptionsManager +
 * Runtime ReactorTouchControls virtual D-pad & action buttons).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const TouchUI = require('../src/utils/TouchUIManager.js');
const { createDocument } = require('./helpers/card-dom.cjs');

test('TouchUIManager activates on coarse/mobile viewports, supports auto/on/off modes, drawer toggle, and pinch math', () => {
    const desktopWin = {
        matchMedia: () => ({ matches: false }),
        navigator: { maxTouchPoints: 0 },
        innerWidth: 1440
    };
    const phoneWin = {
        matchMedia: () => ({ matches: true }),
        navigator: { maxTouchPoints: 5 },
        innerWidth: 390
    };

    assert.equal(TouchUI.shouldActivate('auto', desktopWin), false);
    assert.equal(TouchUI.shouldActivate('auto', phoneWin), true);
    assert.equal(TouchUI.shouldActivate('on', desktopWin), true);
    assert.equal(TouchUI.shouldActivate('off', phoneWin), false);

    assert.equal(TouchUI.pinchZoomFactor(100, 200, 1), 2);
    assert.equal(TouchUI.pinchZoomFactor(100, 10, 1, 0.25, 4), 0.25);
    assert.equal(TouchUI.pinchZoomFactor(100, 900, 1, 0.25, 4), 4);

    // Full DOM lifecycle with drawer toggle and quick bar.
    const dom = createDocument();
    dom.document.body = dom.document.createElement('body');
    const bag = new Map();
    const fakeWin = Object.assign(dom.window, {
        matchMedia: () => ({ matches: false }),
        navigator: { maxTouchPoints: 0 },
        innerWidth: 1280,
        localStorage: { getItem: k => bag.get(k) ?? null, setItem: (k, v) => bag.set(k, v) },
        reactor: { uiManager: { setDrawTool() {}, handleToolbarAction() {} } }
    });
    const mgr = new TouchUI.TouchUIManager({ window: fakeWin, document: dom.document, mode: 'auto' });
    mgr.init();
    assert.equal(mgr.isActive(), false);
    assert.equal(dom.document.body.classList.contains('rr-touch-ui'), false);

    mgr.setMode('on');
    assert.equal(mgr.isActive(), true);
    assert.equal(dom.document.body.classList.contains('rr-touch-ui'), true);
    assert.ok(mgr.barEl, 'quick bar is created when touch UI activates');
    assert.equal(mgr.barEl.querySelectorAll('.rr-touch-bar-btn').length, 8);

    mgr.toggleDrawer();
    assert.equal(dom.document.body.classList.contains('rr-touch-drawer-open'), true);
    mgr.setMode('off');
    assert.equal(mgr.isActive(), false);
    assert.equal(dom.document.body.classList.contains('rr-touch-drawer-open'), false);
});

test('runtime ReactorTouchControls maps D-pad offsets, handles multi-touch Input state, and respects ReactorFeatures', () => {
    const featuresSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_features.js'), 'utf8');
    const coreIoSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_core_io.js'), 'utf8');
    const dom = createDocument();
    dom.document.body = dom.document.createElement('body');
    const ctx = {
        console,
        Math,
        window: Object.assign(dom.window, {
            matchMedia: () => ({ matches: true }),
            addEventListener() {},
            removeEventListener() {}
        }),
        document: Object.assign(dom.document, {
            addEventListener() {},
            removeEventListener() {}
        }),
        navigator: { userAgent: 'iPhone', maxTouchPoints: 5 },
        Utils: { isMobileDevice: () => true, isOptionValid: () => false, canPlayOgg: () => true, canPlayM4a: () => true },
        Graphics: { pageToCanvasX: x => x, pageToCanvasY: y => y },
        ConfigManager: { touchUI: true },
        $dataSystem: {}
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(featuresSrc, ctx);
    vm.runInContext(coreIoSrc, ctx);

    const tc = ctx.ReactorTouchControls;
    assert.ok(tc, 'ReactorTouchControls is exported');
    assert.equal(tc.shouldEnable(), true);

    // D-pad deadzone, 4-way, and 8-way diagonals.
    assert.deepEqual(Array.from(tc.directionsForOffset(4, 3, 12)), []);
    assert.deepEqual(Array.from(tc.directionsForOffset(40, 0, 12)), ['right']);
    assert.deepEqual(Array.from(tc.directionsForOffset(-40, 0, 12)), ['left']);
    assert.deepEqual(Array.from(tc.directionsForOffset(0, -40, 12)), ['up']);
    assert.deepEqual(Array.from(tc.directionsForOffset(30, 30, 12)), ['right', 'down']);

    // Multi-touch: holding D-pad right (pointer 1) + tapping A/ok (pointer 2) works concurrently.
    ctx.Input.clear();
    tc.setPointerActions(1, ['right']);
    tc.setPointerActions(2, ['ok']);
    assert.equal(ctx.Input._currentState.right, true);
    assert.equal(ctx.Input._currentState.ok, true);
    tc.releasePointer(2);
    assert.equal(ctx.Input._currentState.ok, false);
    assert.equal(ctx.Input._currentState.right, true, 'releasing button keeps D-pad held');
    tc.releasePointer(1);
    assert.equal(ctx.Input._currentState.right, false);

    // Mount creates D-pad + 4 action buttons in DOM.
    tc.mount();
    assert.ok(tc._root);
    assert.ok(tc._root.querySelector('.rr-touch-dpad'));
    assert.equal(tc._root.querySelectorAll('.rr-touch-buttons button').length, 4);
    tc.unmount();
    assert.equal(tc._root, null);

    // Feature toggle off disables controls cleanly.
    ctx.$dataSystem = { rrFeatures: { mobileTouchControls: false } };
    assert.equal(tc.shouldEnable(), false);
    ctx.$dataSystem = { rrTouchUI: 'off' };
    assert.equal(tc.shouldEnable(), false);
});
