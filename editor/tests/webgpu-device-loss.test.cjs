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
