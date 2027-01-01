'use strict';
// The game's 3D view after its WebGPU device is lost: runtime/reactor_3d_webgpu.js, "Device Loss".
// The real thing, on a graphics card: smoke/nw-device-loss.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '..', '..', 'runtime', 'reactor_3d_webgpu.js');
const settle = () => new Promise(resolve => setImmediate(resolve));

/** The WebGPU backend over a pretend card: `card.adapter` false offers none, `card.fails` renderers do not start. */
function load() {
    const card = { adapter: true, fails: 0, made: [], waits: [] };
    const node = () => ({ style: { cssText: '' }, parentNode: null });
    const body = { children: [], appendChild(n) { n.parentNode = body; body.children.push(n); }, removeChild(n) { n.parentNode = null; body.children.splice(body.children.indexOf(n), 1); },
        replaceChild(a, b) { body.removeChild(a); body.children[body.children.indexOf(b)] = a; a.parentNode = body; b.parentNode = null; } };
    class WebGPURenderer {
        constructor({ canvas }) {
            this.canvas = canvas; this.disposed = 0; card.made.push(this);
            const device = {}; device.lost = new Promise(resolve => { device.lose = message => resolve({ message, reason: 'unknown' }); });
            this.backend = { isWebGPUBackend: true, device };
        }
        async init() { if (card.fails > 0) { card.fails--; throw new Error('not yet'); } }
        dispose() { this.disposed++; this.backend.device.lose('destroyed'); }
        setPixelRatio() {} setClearColor() {}
    }
    const quiet = { info() {}, warn() {}, error(...a) { throw new Error(a.join(' ')); } };
    const Reactor3D = { Viewport: function() {}, contextRestoredHandlers: [], EXTENSIONS: [] };
    const context = { Reactor3D, console: quiet, performance, setImmediate, THREE: { WebGPURenderer, TSL: {} },
        document: { createElement: node, body }, navigator: { userAgent: 'Linux', gpu: { requestAdapter: async () => (card.adapter ? { info: {}, features: [] } : null) } },
        setTimeout: (run, ms) => { card.waits.push(ms); setImmediate(run); } };
    context.window = context.globalThis = context;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    const W = Reactor3D.WebGPU;
    W.configureRenderer = () => {};
    Reactor3D.Viewport.prototype.resize = function() { this.resized = (this.resized || 0) + 1; };
    return { card, body, Reactor3D, W };
}

async function started(env) {
    env.W._preinit = await env.W.makeRenderer();
    env.Reactor3D._activeBackend = 'webgpu';
    const viewport = env.Reactor3D._viewport = new env.Reactor3D.Viewport();
    viewport._initializeWebGPU();
    return viewport;
}
const until = async (check, turns = 400) => { for (let i = 0; i < turns && !check(); i++) await settle(); assert.ok(check(), 'waited too long'); };

test('a lost device is replaced: the view draws with a new renderer in the old canvas\'s place', async () => {
    const env = load(), view = await started(env), { W, card, body } = env, first = card.made[0];
    view._canvas.style.cssText = 'z-index: 0; display: block';
    let told = 0;
    env.Reactor3D.contextRestoredHandlers.push(() => { told++; assert.equal(view._renderer, card.made[1], 'told once the new renderer is in place'); });
    first.backend.device.lose('driver reset');
    await until(() => W._recoveries === 1);
    assert.equal(W._deviceLost, false);
    assert.equal(view._renderer, card.made[1]);
    assert.equal(W._preinit.renderer, card.made[1]);
    assert.equal(view._canvas.style.cssText, 'z-index: 0; display: block');
    assert.deepEqual(body.children, [view._canvas], 'one canvas on the page');
    assert.equal(told, 1);
    assert.equal(first.disposed, 1);
    await settle();
    assert.equal(W._deviceLost, false, 'the old renderer let go of is no new loss');
    assert.equal(card.made.length, 2);
});

test('it waits for an adapter, longer each time, and a renderer that does not start leaves nothing on the page', async () => {
    const env = load(), view = await started(env), { W, card, body } = env;
    card.adapter = false; card.fails = 0;
    card.made[0].backend.device.lose('update');
    await until(() => card.waits.length >= 7);
    assert.deepEqual(card.waits.slice(0, 7), [250, 500, 1000, 2000, 5000, 5000, 5000]);
    assert.equal(W._deviceLost, true);
    card.fails = 1; card.adapter = true;
    await until(() => W._recoveries === 1);
    assert.equal(card.made.length, 3);
    assert.deepEqual(body.children, [view._canvas]);
});

test('a device lost again before it is in place is replaced too', async () => {
    const env = load(), view = await started(env), { W, card } = env, make = W.makeRenderer;
    W.makeRenderer = async function() { const made = await make.call(this); if (card.made.length === 2) { made.device.lose('again'); await settle(); } return made; };
    card.made[0].backend.device.lose('reset');
    await until(() => card.made.length === 3 && !W._deviceLost && !W._recovering);
    assert.equal(view._renderer, card.made[2]);
});

test('devices lost over and over are waited for at the longest wait', () => {
    const { W } = load(), last = W.RECOVER_WAITS[W.RECOVER_WAITS.length - 1];
    W._losses = [1000, 2000, 3000];
    assert.equal(W.recoverWait(0, 4000), 0);
    W._losses.push(3500);
    assert.equal(W.recoverWait(0, 4000), last);
    assert.equal(W.recoverWait(0, 4000 + W.LOSS_WINDOW_MS), 0, 'forgotten after a while');
});

test('what was drawn once on the old device is owed again, and a portrait asked for meanwhile is drawn on the new one', async () => {
    const env = load(), view = await started(env), { W, card, Reactor3D } = env, scene = {}, object = { __rrWaitPipe: 'a' }, layered = { albedoCount: 4, detailDirty: false };
    Reactor3D.DrawBatches = { _scenes: new Set([{ _layeredPieces: layered }]) };
    Object.assign(W.Shadows, { _lastScene: scene, _spotLastScene: scene, _staticX: 3 });
    Object.assign(W.EnvProbe, { _lastScene: scene, _capturedCount: 6 });
    W.Warmup._waitingByPipe.set('a', new Set([object])); W.Warmup._compilingPipes.add('a'); W.Warmup._inFlight = 2;
    card.adapter = false;
    card.made[0].backend.device.lose('sleep');
    await until(() => W._deviceLost);
    const state = { scene: {}, camera: {} }, drawn = [];
    assert.equal(W.paintBattler(view, state), false);
    W.paintBattler = (viewport, one) => { drawn.push(one, viewport._renderer); return true; };
    card.adapter = true;
    await until(() => W._recoveries === 1);
    assert.deepEqual(drawn, [state, card.made[1]]);
    assert.equal(W.Shadows._lastScene, null); assert.equal(W.Shadows._spotLastScene, null); assert.equal(W.Shadows._staticX, 1e9);
    assert.equal(W.EnvProbe._capturedCount, 0);
    assert.equal(object.__rrWaitPipe, null); assert.equal(W.Warmup._compilingPipes.size, 0); assert.equal(W.Warmup._inFlight, 0);
    assert.deepEqual(layered, { albedoCount: 0, detailDirty: true });
});

test('three.js is not called loaded while its WebGPU renderer starts', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_3d.js'), 'utf8');
    const body = /Reactor3D\.isLoaded = function\(\) \{([\s\S]*?)\n\};/.exec(source)[1];
    const loaded = (three, WebGPU) => new Function('THREE', body).call({ WebGPU }, three);
    assert.equal(loaded({}, { _starting: true }), false);
    assert.equal(loaded({}, { _starting: false }), true);
    assert.equal(loaded({}, undefined), true);
    assert.equal(loaded(undefined, undefined), false);
});

test('WebGPU OOM pauses draws, suppresses cascading invalid-buffer spam, backs off recovery, and guards popErrorScope', async () => {
    const { W } = load();
    const listeners = {};
    let origErrors = 0, lostCalls = 0, prevented = 0, loseDevice;
    const device = {
        lost: new Promise(resolve => { loseDevice = msg => resolve({ message: msg, reason: 'unknown' }); }),
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        popErrorScope() {
            const err = new Error('Instance dropped in popErrorScope');
            err.name = 'OperationError';
            return Promise.reject(err);
        },
        createShaderModule() {
            return {
                getCompilationInfo() {
                    const err = new Error('Instance dropped error in getCompilationInfo');
                    err.name = 'OperationError';
                    return Promise.reject(err);
                }
            };
        }
    };
    const renderer = {
        onError() { origErrors++; }
    };
    W.watchDevice(renderer, device, () => { lostCalls++; });

    // popErrorScope and shader module getCompilationInfo must resolve cleanly instead of leaking unhandled rejections
    const scoped = await device.popErrorScope();
    assert.equal(scoped, null);
    const compInfo = await device.createShaderModule({}).getCompilationInfo();
    assert.ok(compInfo && compInfo.messages && compInfo.messages.length === 0);

    // First OOM trips __rrOom, _deviceLost, longest recovery wait, and triggers lost() once
    const ev1 = { error: { constructor: { name: 'GPUOutOfMemoryError' }, message: 'vkAllocateMemory failed with VK_ERROR_OUT_OF_DEVICE_MEMORY' }, preventDefault() { prevented++; } };
    listeners.uncapturederror.forEach(fn => fn(ev1));
    assert.equal(renderer.__rrOom, true);
    assert.equal(W._deviceLost, true);
    assert.equal(lostCalls, 1);
    assert.equal(prevented, 1);
    assert.equal(W.prepareFrame(renderer, {}, {}), false);
    assert.equal(W.recoverWait(0, performance.now()), W.RECOVER_WAITS[W.RECOVER_WAITS.length - 1], 'OOM immediately uses longest backoff');

    // Cascading [Invalid Buffer] errors on both device and renderer.onError are silenced
    const ev2 = { error: { constructor: { name: 'GPUValidationError' }, message: '[Invalid Buffer (unlabeled)] is invalid due to a previous error.' }, preventDefault() { prevented++; } };
    listeners.uncapturederror.forEach(fn => fn(ev2));
    renderer.onError({ api: 'WebGPU', type: 'GPUValidationError', message: '[Invalid CommandBuffer]', originalEvent: ev2 });
    assert.equal(origErrors, 0);
    assert.equal(prevented, 3);

    // Subsequent device.lost resolution does not double-trigger recovery
    loseDevice('VK_ERROR_OUT_OF_DEVICE_MEMORY');
    await settle();
    assert.equal(lostCalls, 1);

    // Tier 1 entered Low-VRAM mode automatically on the first OOM
    assert.equal(W._lowVram, true);
    assert.equal(W._bitmapLruMax, 16);
    assert.equal(W.EnvProbe._enabled, false);
    assert.equal(W.PlanarMirror._enabled, false);
    assert.ok(W.Shadows._size <= 512 && W.Shadows._dynSize <= 512 && W.Shadows._spotSize <= 512);
});

test('Tier 2 WebGPU OOM in Low-VRAM mode automatically falls back to WebGL2 with clean session URL', async () => {
    const env = load();
    const { W } = env;
    // Simulate a second OOM on a Low-VRAM device in the game runtime (not Editor)
    const replaced = [];
    const store = new Map();
    const closedImgs = [];
    W._bitmapLru = [{ __rrBitmap: { close() { closedImgs.push(1); } } }];
    W.enterLowVramMode();
    assert.equal(closedImgs.length, 1, 'enterLowVramMode closes cached ImageBitmaps');
    assert.equal(W._bitmapLru.length, 0);

    // Verify URL helper preserves ?test and strips previous r3d/webgpu params
    assert.equal(
        W.buildWebGLFallbackUrl('chrome-extension://abc/index.html?test&r3d=webgpu&webgpu=1#map'),
        'chrome-extension://abc/index.html?test&r3d=webgl#map'
    );
    assert.equal(W.buildWebGLFallbackUrl('about:blank'), '');

    // Trigger Tier 2 OOM on a second renderer -> calls fallbackToWebGLOnOom instead of retrying WebGPU forever
    const listeners = {};
    let lostCalls = 0;
    const device2 = {
        lost: new Promise(() => {}),
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); }
    };
    const origFallback = W.fallbackToWebGLOnOom.bind(W);
    W.fallbackToWebGLOnOom = reason => {
        replaced.push(reason);
        store.set(W.OOM_SESSION_KEY, '1');
        return origFallback(reason);
    };
    W.watchDevice({}, device2, () => { lostCalls++; });
    listeners.uncapturederror.forEach(fn => fn({
        error: { constructor: { name: 'GPUOutOfMemoryError' }, message: 'VK_ERROR_OUT_OF_DEVICE_MEMORY' },
        preventDefault() {}
    }));
    assert.equal(replaced.length, 1, 'second OOM in Low-VRAM mode triggers automatic WebGL2 fallback');
    assert.equal(lostCalls, 0, 'does not spin-retry WebGPU once Tier 2 fallback fires');
    assert.equal(W._oomFallbackTriggered, true);
    assert.equal(store.get(W.OOM_SESSION_KEY), '1');
});

test('Editor parks WebGPU immediately on Playtest and switches to WebGL2 on repeated OOM', () => {
    const mapEdSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'MapEditor3D.js'), 'utf8');
    assert.match(mapEdSrc, /if \(this\._webgpuOomFallback\) return false;/, 'wantsWebGPU honors session WebGPU OOM fallback to WebGL2');
    assert.match(mapEdSrc, /const fallbackToWebGL = isOom && \(WGPU\._oomCount > 1 \|\| this\._webgpuOomFallback\);/, 'Editor recoverDevice escalates repeated OOM to WebGL2');
    assert.match(mapEdSrc, /const parkDelay = this\._isWebGPU \? 0 :/, 'Editor WebGPU parks immediately when Playtest claims the GPU');
    assert.match(mapEdSrc, /Reactor3D\.WebGPU\.flushTransientVram\(\)/, 'Editor park flushes WebGPU transient VRAM caches');
});

test('WebGPU OOM fallback snapshots active map state into sessionStorage and resumes straight into Scene_Map', () => {
    const store = new Map();
    const sessionStorage = {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: k => store.delete(k)
    };
    let extracted = null, gotoTarget = null, afterLoadCalls = 0, beforeSaveCalls = 0;
    const Scene_Map = function Scene_Map() {};
    const Scene_Title = function Scene_Title() {};
    const Scene_Boot = function Scene_Boot() {};
    const $gameSystem = {
        _saveCount: 3,
        onBeforeSave() { beforeSaveCalls++; this._saveCount++; },
        onAfterLoad() { afterLoadCalls++; }
    };
    const DataManager = {
        makeSaveContents() { return { mapId: 21, x: 55, y: 66 }; },
        createGameObjects() {},
        extractSaveContents(c) { extracted = c; },
        correctDataErrors() {}
    };
    const JsonEx = { stringify: JSON.stringify, parse: JSON.parse };
    const SceneManager = { _scene: new Scene_Map(), goto(sc) { gotoTarget = sc; } };
    const Reactor3D = { Viewport: function() {}, contextRestoredHandlers: [], EXTENSIONS: [] };
    const context = {
        Reactor3D, sessionStorage, DataManager, JsonEx, SceneManager, Scene_Map, Scene_Title, Scene_Boot,
        $gameSystem, $gameMap: { mapId: () => 21 }, $gameParty: { isAllDead: () => false },
        console: { info() {}, warn() {}, error() {} }, performance, setImmediate
    };
    context.window = context.globalThis = context;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    const W = Reactor3D.WebGPU;

    // Captures state without incrementing saveCount
    assert.equal(W.captureResumeState(), true);
    assert.equal(beforeSaveCalls, 1);
    assert.equal($gameSystem._saveCount, 3, 'saveCount is preserved across OOM snapshot');
    assert.ok(store.has(W.OOM_RESUME_KEY));

    // One-shot resume restores state straight into Scene_Map and clears sessionStorage key
    assert.equal(W.tryResumeFromOomFallback(), true);
    assert.equal(store.has(W.OOM_RESUME_KEY), false, 'one-shot resume clears key so reload loops are impossible');
    assert.equal(extracted.mapId, 21);
    assert.equal(extracted.x, 55);
    assert.equal(gotoTarget, Scene_Map);
    assert.equal(afterLoadCalls, 1);
    assert.equal(W.tryResumeFromOomFallback(), false, 'second call is a no-op');

    // Scene_Boot wires tryResumeFromOomFallback ahead of Title Screen
    const scenesSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_scenes.js'), 'utf8');
    assert.match(scenesSrc, /Reactor3D\.WebGPU\.tryResumeFromOomFallback\(\)/);
});

test('SceneManager.onReject ignores dropped WebGPU popErrorScope rejections without crashing the game', () => {
    const mgrPath = path.join(__dirname, '..', '..', 'runtime', 'reactor_managers.js');
    const source = fs.readFileSync(mgrPath, 'utf8');
    let fatalErrors = 0, prevented = 0, warnings = 0;
    const scope = {
        SceneManager: { onError() { fatalErrors++; } },
        console: { warn() { warnings++; } }
    };
    vm.runInNewContext(source.slice(source.indexOf('SceneManager.onReject ='), source.indexOf('SceneManager.onUnload =')), scope);
    const err = new Error('Instance dropped in popErrorScope');
    err.name = 'OperationError';
    scope.SceneManager.onReject({ reason: err, preventDefault() { prevented++; } });
    const err2 = new Error('Instance dropped error in getCompilationInfo');
    err2.name = 'OperationError';
    scope.SceneManager.onReject({ reason: err2, preventDefault() { prevented++; } });
    assert.equal(fatalErrors, 0);
    assert.equal(prevented, 2);
    assert.equal(warnings, 2);

    // Other OperationErrors still surface as real errors
    const other = new Error('IndexedDB transaction failed');
    other.name = 'OperationError';
    scope.SceneManager.onReject({ reason: other, preventDefault() { prevented++; } });
    assert.equal(fatalErrors, 1);
});
