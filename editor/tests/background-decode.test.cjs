'use strict';
// Pictures unpacked by the image worker before their first draw (Bitmap._decodeInBackground).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = path.resolve(__dirname, '..', '..', 'runtime');
const core = fs.readFileSync(path.join(runtime, 'reactor_core.js'), 'utf8');
const slice = (text, from, to) => {
    const start = text.indexOf(from), end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return text.slice(start, end);
};

function game() {
    let now = 0;
    const timers = [], jobs = [];
    const context = {
        performance: { now: () => now }, Math, Set, Promise, Infinity,
        setTimeout: (run, ms) => { timers.push({ run, at: now + ms }); return timers.length; },
        clearTimeout: id => { if (id) timers[id - 1].run = null; },
        PIXI: { TextureSource: class {}, glUploadImageResource: { upload(source) { context.uploads.push(source.resource); return 'up'; } } },
        Reactor3D: {
            isMap3D: map => !!map.flat3d,
            ImageWorker: { bitmap: (image, options) => new Promise((resolve, reject) => jobs.push({ image, options, resolve, reject })) }
        },
        SceneManager: { _scene: { isStarted: () => false } }, navigator: { hardwareConcurrency: 4 }, Scene_Battle: class { isStarted() { return this.started; } }, $dataMap: null, _isV8Pixi: true, uploads: [],
        Bitmap: function() {}
    };
    vm.createContext(context);
    const B = context.Bitmap;
    B._isAnimatedImage = () => false;
    B.textureLimit = () => 4096;
    vm.runInContext(slice(core, 'Bitmap.prototype._onLoad = function', 'Bitmap.prototype._updateAnimatedImage = function'), context);
    vm.runInContext(slice(fs.readFileSync(path.join(runtime, 'libs', 'pixi_compat.js'), 'utf8'),
        '    if (_isV8Pixi && PIXI.glUploadImageResource', '    // -------------------------------------------------------------------------'), context);
    B.prototype._revokeObjectUrl = function() {};
    B.prototype._createBaseTexture = function(source) { this._baseTexture = { source: { resource: source } }; };
    B.prototype._callLoadListeners = function() { this.told = (this.told || 0) + 1; };
    const load = (width = 1024, height = 512, url = 'img/pictures/a.png', cached = false) => {
        const bitmap = new B();
        bitmap._url = url;
        bitmap._loadingState = 'loading';
        bitmap._image = { naturalWidth: width, naturalHeight: height, onload: cached ? null : () => {} };
        bitmap._onLoad();
        return bitmap;
    };
    const decoded = (width = 1024, height = 512) => ({ width, height, closed: 0, close() { this.closed++; } });
    const advance = ms => { now += ms; for (const timer of timers) if (timer.run && timer.at <= now) { const run = timer.run; timer.run = null; run(); } };
    return { B, context, jobs, load, decoded, advance };
}
const settled = () => new Promise(resolve => setImmediate(resolve));

test('a picture counts as loading until it is unpacked; its first upload takes the pixels and lets them go', async () => {
    const { B, context, jobs, load, decoded } = game();
    const bitmap = load(), pixels = decoded();
    assert.equal(bitmap._loadingState, 'loading');
    assert.equal(bitmap.told, undefined);
    assert.equal(jobs[0].options.premultiplyAlpha, 'premultiply');
    jobs[0].resolve(pixels);
    await settled();
    assert.equal(bitmap._loadingState, 'loaded');
    assert.equal(bitmap.told, 1);
    const source = bitmap._baseTexture.source;
    assert.equal(source.resource, bitmap._image, 'whoever asks for the picture gets the <img>');
    assert.equal(context.PIXI.glUploadImageResource.upload(source), 'up');
    context.PIXI.glUploadImageResource.upload(source);
    assert.deepEqual(context.uploads, [pixels, bitmap._image], 'later uploads read the <img>');
    assert.equal(pixels.closed, 1);
    assert.equal(B._decodeBytes, 0);
});

test('a worker that fails, is late or answers for another size leaves the picture loaded as before', async () => {
    const { B, jobs, load, decoded, advance } = game();
    const failed = load(), wrong = load(), late = load();
    jobs[0].reject(new Error('no'));
    const other = decoded(10, 10), slow = decoded();
    jobs[1].resolve(other);
    await settled();
    for (const bitmap of [failed, wrong]) {
        assert.equal(bitmap._loadingState, 'loaded');
        assert.equal(bitmap._baseTexture.source.__rrDecoded, undefined);
    }
    assert.equal(other.closed, 1);
    assert.equal(late._loadingState, 'loading');
    advance(B.DECODE_PATIENCE_MS);
    assert.equal(late._loadingState, 'loaded');
    jobs[2].resolve(slow);
    await settled();
    assert.equal(slow.closed, 1);
    assert.equal(late.told, 1);
    assert.equal(B._decodeBytes, 0);
});

test('an answer for a load that was started again or given up is dropped', async () => {
    const { jobs, load, decoded } = game();
    const again = load(), givenUp = load(), first = decoded(), second = decoded();
    again._image = { naturalWidth: 0, naturalHeight: 0, onload() {} };
    givenUp._image.onload = null;
    jobs[0].resolve(first);
    jobs[1].resolve(second);
    await settled();
    assert.equal(again._loadingState, 'loading');
    assert.equal(givenUp._loadingState, 'loading');
    assert.equal(first.closed + second.closed, 2);
});

test('what is not worth it or not safe loads at once: small, vector, oversized, 3D maps, a wrapped _onLoad, the switch', () => {
    const { B, context, jobs, load } = game();
    load(64, 64);
    load(1024, 512, 'img/pictures/a.svg');
    load(5000, 100);
    context.$dataMap = { flat3d: true };
    load();
    context.$dataMap = {};
    B.BACKGROUND_DECODE = false;
    load();
    B.BACKGROUND_DECODE = true;
    const own = B.prototype._onLoad;
    B.prototype._onLoad = function() { own.call(this); this.after = this._baseTexture.source; };
    assert.ok(load().after);
    B.prototype._onLoad = own;
    context.navigator.hardwareConcurrency = 1;
    load();
    context.navigator.hardwareConcurrency = 2;
    const scene = context.SceneManager._scene;
    context.SceneManager._scene = new context.Scene_Battle();
    load();
    assert.equal(jobs.length, 0);
    context.SceneManager._scene.started = true;
    load(1024, 511);
    assert.equal(jobs.length, 0, 'a running scene keeps a smaller picture on time');
    load();
    assert.equal(jobs.length, 1, 'a large picture shown in the middle of a battle');
    jobs.length = 0;
    context.SceneManager._scene = scene;
    load();
    assert.equal(jobs.length, 1);
});

test('a file the browser still had is ready at once in a running scene, and unpacked first while a scene is set up', () => {
    const { context, jobs, load } = game();
    let started = true;
    context.SceneManager._scene = { isStarted: () => started };
    assert.equal(load(1024, 512, 'a.png', true)._loadingState, 'loaded');
    started = false;
    assert.equal(load(1024, 512, 'a.png', true)._loadingState, 'loading');
    assert.equal(jobs.length, 1);
});

test('unpacked pixels nobody draws are let go, and there is a limit to how many are held', async () => {
    const { B, jobs, load, decoded, advance } = game();
    B.DECODE_HELD_BYTES = 1024 * 512 * 4 * 2;
    const pixels = [decoded(), decoded()];
    load(); load();
    assert.equal(load()._loadingState, 'loaded', 'the third is loaded as before');
    jobs.forEach((job, i) => job.resolve(pixels[i]));
    await settled();
    assert.equal(B._decodeBytes, B.DECODE_HELD_BYTES);
    advance(B.DECODE_HELD_MS);
    assert.deepEqual(pixels.map(p => p.closed), [1, 1]);
    assert.equal(B._decodeBytes, 0);
    assert.equal(load()._loadingState, 'loading');
});
