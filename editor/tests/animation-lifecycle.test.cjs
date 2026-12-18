'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const runtime = name => fs.readFileSync(path.join(__dirname, '../../runtime/reactor_' + name + '.js'), 'utf8');
const sprites = runtime('sprites');
const TF = require('../../runtime/reactor_target_flash.js');

function method(name) {
    const i = sprites.indexOf('    ' + name + '(');
    assert.ok(i >= 0);
    return sprites.slice(i, sprites.indexOf('\n    },', i) + 7);
}

test('optional scene preload failure is quiet, required playback and retry still report failures', () => {
    const errors = [], callbacks = [];
    const layer = vm.runInNewContext('({' + method('load') + method('preload') + '})', {
        EffectManager: { makeUrl: n => n, onError: n => errors.push(n), PRELOAD_WAIT_MS: 200 },
        Graphics: {}, performance
    });
    Object.assign(layer, { cache: new Map(), deadlines: new Map(), loadErrors: new Map(),
        ensureContext: () => ({ loadEffect(url, scale, ok, fail) { callbacks.push(fail); return {}; } }) });
    layer.preload('x');
    layer.deadlines.set('x', -1);
    callbacks.shift()();
    assert.deepEqual(errors, []);
    assert.equal(layer.deadlines.size, 0);
    layer.preload('x');
    layer.load('x');
    callbacks.shift()();
    layer.load('x');
    callbacks.shift()();
    assert.deepEqual(errors, ['x','x']);
    layer.preload('x');
    layer.load('x', () => errors.push('handled'));
    callbacks.shift()();
    assert.deepEqual(errors, ['x','x','handled']);
    layer.ensureContext = () => ({ loadEffect(url, scale, ok, fail) { fail(); return {}; } });
    assert.equal(layer.preload('sync'), false);
    assert.equal(layer.cache.size, 0);
    layer.ensureContext = () => ({ loadEffect() { throw Error('decode'); } });
    assert.equal(layer.preload('throws'), false);
    assert.throws(() => layer.load('throws'), /decode/);
    assert.equal(layer.loadErrors.size, 0);
});

test('picker unregisters each context before losing GL and closes only once', () => {
    const guard = require('../src/utils/EffekseerStateGuard.js');
    const Picker = require('../src/event/AnimationPicker.js');
    const calls = [];
    global.effekseer = { releaseContext(ctx) { calls.push(ctx.__rrStateGuard ? 'registered' : 'release'); } };
    try {
        for (let i = 0; i < 20; i++) {
            const ctx = { setRestorationOfStatesFlag() {} };
            guard.attach(ctx);
            const picker = Object.assign(Object.create(Picker.prototype), { _effekseerContext: ctx });
            picker._releasePreviewContext();
            picker._releasePreviewContext();
        }
        assert.equal(guard._entries.size, 0);
        assert.deepEqual(calls, Array(20).fill('release'));
    } finally { delete global.effekseer; }
});

test('late picker callbacks release the old preview without playing over its replacement', async () => {
    const released = [], loads = [], timers = [];
    const context = {
        require, console, queueMicrotask, clearTimeout(t) { if (t) t.off = true; },
        setTimeout(run, ms) { const t = { run, ms }; timers.push(t); return t; }, window: { _effekseerReady: true },
        RRAssetFiles: { find: () => ({ absolutePath: 'example.efkefc' }) },
        RRHdrPreview: { release() {}, load(ctx, gl, url, scale, ok, fail) {
            loads.push({ ctx, ok, fail });
            if (loads.length === 3) ok();
            return { isLoaded: true };
        } },
        effekseer: {
            createContext: () => ({ init() {}, setRestorationOfStatesFlag() {}, play() { assert.fail('stale preview'); } }),
            releaseContext(ctx) { released.push(ctx); }
        }
    };
    const source = fs.readFileSync(path.join(__dirname, '../src/event/AnimationPicker.js'), 'utf8');
    const Picker = vm.runInNewContext(source + '\nAnimationPicker', context);
    const picker = Object.assign(Object.create(Picker.prototype), {
        projectController: { getCurrentProject: () => ({ path: '.' }) }, _loadGeneration: 0
    });
    const open = () => {
        const button = { style: {}, addEventListener() {} };
        picker._setupEffekseerPreview({ getContext: () => ({}) }, { effectName: 'example' },
            ++picker._loadGeneration, button, button, {});
    };
    open(); picker._cleanup(); open();
    assert.equal(released.length, 0);
    loads[0].ok();
    assert.equal(picker._effekseerContext, loads[1].ctx);
    picker._cleanup();
    loads[1].fail();
    open(); picker._cleanup();
    await Promise.resolve();
    assert.deepEqual(released, loads.map(l => l.ctx));
    // A load that never reports back keeps its WebGL context only until the deadline, and a callback after that changes nothing.
    assert.ok(timers.every(t => t.off), 'a load that reported leaves no timer running');
    open(); picker._cleanup();
    assert.equal(released.length, 3);
    const late = timers.at(-1);
    assert.ok(late.ms > 15000, 'past the loader\'s own fallback');
    late.run();
    assert.equal(released.length, 4);
    loads[3].ok(); late.run();
    assert.equal(released.length, 4);
});

test('room releases individual effects once, after handle stop or late load, never after context deletion', () => {
    const Room = require('../../runtime/reactor_battle_room.js');
    global.THREE = { Vector3: class {} };
    global.effekseer = {};
    const events = [];
    global.Reactor3D = { GpuEffects: { loaded(e) { e.loading--; }, restoreDefault() {} } };
    try {
        let ok, fail;
        const entry = { loading: 0, context: { _makeContextCurrent() {},
            loadEffect(url, scale, done, error) { ok = done; fail = error; return { isLoaded: true }; },
            releaseEffect(effect) { assert.ok(effect); events.push('release'); } } };
        const room = Object.assign(Object.create(Room.prototype), { effectContext: entry, effectPlays: new Map(),
            assets: { animation: () => ({ effectName: 'test' }), effectUrl: () => 'url' }, releaseContext() {} });
        const queue = id => { room.queueEffect(id, {}, {}); return room.effectPlays.get(id); };
        const a = queue(1);
        ok();
        a.handle = { stop() { events.push('stop'); } };
        room.stopEffect(a);
        room.stopEffect(a);
        assert.deepEqual(events, ['stop', 'release']);
        const b = queue(2);
        room.stopEffect(b);
        assert.equal(events.length, 2);
        ok();
        const c = queue(3);
        fail();
        room.stopEffect(c);
        const d = queue(4);
        room.stopEffect(d);
        entry.released = true;
        ok();
        assert.equal(entry.loading, 0);
        assert.deepEqual(events, ['stop', 'release', 'release']);
        entry.released = false;
        room.effectPlays.clear();
        for (let i = 0; i < 100; i++) {
            const play = queue(i);
            if (i % 2) ok();
            room.stopEffect(play);
            room.effectPlays.delete(i);
            if (!(i % 2)) ok();
        }
        assert.equal(entry.loading, 0);
        assert.equal(events.filter(e => e === 'release').length, 102);
    } finally { delete global.THREE; delete global.effekseer; delete global.Reactor3D; }
});

test('an unrelated cue does not reapply a blink or a white flash at cleanup', () => {
    const source = runtime('battle_presentation');
    const start = source.indexOf('P.extendAdapter=function');
    const P = {sequenceVisuals: () => ({cue: () => true, cleanup() {}})};
    vm.runInNewContext(source.slice(start, source.indexOf('\n    };', start) + 7), {
        P, root: {}, B: {selectTargets: () => [{}], commandDefaults: () => ({})}
    });
    const sprite = {opacity: 0, getBlendColor: () => [255,255,255,100], setBlendColor(v) { this.blend = v; }};
    const adapter = P.extendAdapter({cleanup() {}}, {manager: {}, targets: [], subject: {}, roles: {},
        homes: {}, saved: new Map(), ss: {findTargetSprite: () => sprite}});
    adapter.cue({type: 'animation'}, 0);
    sprite.opacity = 255;
    adapter.cleanup(false);
    assert.equal(sprite.opacity, 255);
    assert.equal(sprite.blend, undefined);
});

/** The real sequence adapter over one battler sprite; every step goes to it. */
function sequenceAdapters() {
    const source = runtime('battle_presentation'), start = source.indexOf('P.extendAdapter=function');
    const P = {sequenceVisuals: () => ({cue: () => false, pose() {}, cleanup() {}}), gameCue: () => null};
    vm.runInNewContext(source.slice(start, source.indexOf('\n    };', start) + 7), {
        P, root: {ReactorTargetFlash: TF}, B: {selectTargets: () => [{}], commandDefaults: () => ({})}
    });
    const sprite = {opacity: 255, tone: [0,0,0,0], blend: [0,0,0,0], x: 0, y: 0, scale: {x: 1, y: 1},
        getColorTone() { return this.tone.slice(); }, setColorTone(v) { this.tone = [...v]; },
        getBlendColor() { return this.blend.slice(); }, setBlendColor(v) { this.blend = [...v]; }};
    const open = () => P.extendAdapter({cleanup() {}, pose() {}, cue() {}}, {manager: {}, targets: [], subject: {}, roles: {},
        homes: {}, saved: new Map(), ss: {findTargetSprite: () => sprite}});
    const play = (adapter, step) => { adapter.cue({duration: 1, space: 'battler', ...step}, 0); adapter.pose(null, 9); };
    return {sprite, open, play};
}
const poison = {type: 'tint', red: 0, green: 100, blue: 0, gray: 0}, anger = {...poison, red: 90, green: 0};

test('two sequences on one battler give its colour back whichever ends first', () => {
    for (const olderFirst of [true, false]) {
        const {sprite, open, play} = sequenceAdapters(), state = open(), action = open();
        play(state, poison);
        play(action, anger);
        (olderFirst ? state : action).cleanup();
        assert.deepEqual(sprite.tone, olderFirst ? [90,0,0,0] : [0,100,0,0], 'the one still playing keeps its colour');
        (olderFirst ? action : state).cleanup();
        assert.deepEqual(sprite.tone, [0,0,0,0]);
    }
    // Three, the middle one first.
    const {sprite, open, play} = sequenceAdapters(), all = [open(), open(), open()];
    sprite.tone = [5,5,5,0];
    for (const adapter of all) play(adapter, poison);
    for (const i of [1, 0, 2]) all[i].cleanup();
    assert.deepEqual(sprite.tone, [5,5,5,0]);
});

test('a sequence that begins during a blink, a fade-in or a flash does not put that moment back', () => {
    for (const effect of ['blink', 'appear']) {
        const {sprite, open, play} = sequenceAdapters(), adapter = open();
        Object.assign(sprite, {_effectType: effect, opacity: 0});
        play(adapter, {type: 'opacity', opacity: 80});
        sprite._effectType = null;
        adapter.cleanup();
        assert.equal(sprite.opacity, 255, effect);
    }
    const a = sequenceAdapters(), whiten = a.open();
    Object.assign(a.sprite, {_effectType: 'whiten', blend: [255,255,255,120]});
    a.play(whiten, {type: 'whiten'});
    whiten.cleanup();
    assert.deepEqual(a.sprite.blend, [0,0,0,0]);
    const b = sequenceAdapters(), flashed = b.open();
    const animation = {_targets: [b.sprite], _flashColor: [255,0,0,200], _flashDuration: 5};
    TF.stockFrame(animation);
    b.play(flashed, {type: 'whiten'});
    TF.clearStock(animation);
    flashed.cleanup();
    assert.deepEqual(b.sprite.blend, [0,0,0,0]);
    // A look that is the battler's own comes back as it was.
    const c = sequenceAdapters(), own = c.open();
    Object.assign(c.sprite, {opacity: 120, blend: [0,0,80,60]});
    c.play(own, {type: 'opacity', opacity: 10}); c.play(own, {type: 'whiten'});
    own.cleanup();
    assert.equal(c.sprite.opacity, 120);
    assert.deepEqual(c.sprite.blend, [0,0,80,60]);
});

test('an enemy that died or left during a sequence is not drawn again when it ends', () => {
    for (const [dead, hidden, after] of [[true, false, 0], [false, true, 0], [false, false, 255]]) {
        const {sprite, open, play} = sequenceAdapters(), adapter = open();
        play(adapter, {type: 'opacity', opacity: 0});
        sprite._battler = {isEnemy: () => true, isDead: () => dead, isHidden: () => hidden};
        adapter.cleanup();
        assert.equal(sprite.opacity, after);
    }
});

test('a stock flash is cleared from a target that does not report the colour it was given', () => {
    const shown = [], anchor = {setBlendColor(v) { shown.push(v); }, getBlendColor: () => [0,0,0,0]};
    const animation = {_targets: [anchor], _flashColor: [255,0,0,200], _flashDuration: 3};
    TF.stockFrame(animation);
    TF.finishTargets(animation);
    assert.deepEqual(shown.at(-1), [0,0,0,0]);
    // One whose colour was changed since keeps that change.
    const sprite = {blend: [0,0,0,0], setBlendColor(v) { this.blend = v; }, getBlendColor() { return this.blend; }};
    const other = {_targets: [sprite], _flashColor: [255,0,0,200], _flashDuration: 3};
    TF.stockFrame(other);
    sprite.setBlendColor([255,255,255,128]);
    TF.finishTargets(other);
    assert.deepEqual(sprite.blend, [255,255,255,128]);
});

test('the anchor of a battler on the map loses its tint with the animation', () => {
    const source = runtime('fight_stage').replace(/\r\n/g, '\n');
    const cut = name => { const at = source.indexOf('    Stage.' + name + ' = function('); return source.slice(at, source.indexOf('\n    };\n', at) + 7); };
    const picture = {blend: [0,0,0,0], setBlendColor(v) { this.blend = [...v]; }, getBlendColor() { return this.blend; }};
    // As the engine's: a sprite reports a colour of its own, which an anchor's is not.
    class Sprite { getBlendColor() { return [0,0,0,0]; } }
    const Stage = {_hidden: new Map(), holderOf: () => null};
    vm.runInNewContext(cut('anchorFor') + cut('anchorFlash'), {Stage, Sprite});
    const {anchor} = Stage.anchorFor({}, 'body', undefined, null, {_effectsContainer: {addChild() {}}, findTargetSprite: () => picture});
    const animation = {_targets: [anchor], _flashColor: [255,0,0,200], _flashDuration: 3};
    TF.stockFrame(animation);
    assert.deepEqual(picture.blend, [255,0,0,200]);
    TF.finishTargets(animation);
    assert.deepEqual(picture.blend, [0,0,0,0]);
});

test('a target shown by someone else during Hide Target is shown afterwards, and an MV plugin removing the sheet lets go', () => {
    const target = {_hidden: true, hide() { this._hidden = true; }, show() { this._hidden = false; }};
    const sheet = {_targets: [target], _hidingDuration: 5};
    TF.hideTargets(sheet);
    target.show();
    TF.hideTargets(sheet);
    TF.finishTargets(sheet);
    assert.equal(target._hidden, false);

    const mv = runtime('mv_compat').replace(/\r\n/g, '\n'), start = mv.indexOf('P.remove = function() {');
    const P = {};
    vm.runInNewContext(mv.slice(start, mv.indexOf('\n            };\n', start) + 15), {P, ReactorTargetFlash: TF});
    const removed = Object.assign(Object.create(P), {_targets: [target], _hidingDuration: 5, parent: {removeChild: () => true}});
    TF.hideTargets(removed);
    removed.remove();
    const next = {_targets: [target], _hidingDuration: 1};
    TF.hideTargets(next);
    TF.finishTargets(next);
    assert.equal(target._hidden, false, 'no owner is left behind to keep it hidden');
});

test('Extend passes a sheet\'s flash to an Effekseer animation, which outlives the sheet', () => {
    const target = {setHitFlash(flash, owner) { this.owner = owner; }, clearHitFlash(owner) { if (this.owner === owner) this.owner = null; }, hitFlashOwner() { return this.owner; }};
    const extend = {mode: 'invert', retrigger: 'extend'}, color = [255,255,255,255];
    const sheet = {_targets: [target], _animation: {frames: [[]]}, _duration: 8, _flashDuration: 0};
    TF.beginAnimation(sheet, color, 20, extend);
    target.setHitFlash({}, sheet);
    const effect = {_targets: [target], _animation: {effectName: 'x'}, _flashDuration: 0};
    TF.beginAnimation(effect, color, 30, extend);
    assert.ok(effect._targetFlash?.duration > 20);
    assert.ok(!sheet._targetFlash);
});

test('the preview layer plays an effect whose load reports back at once', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/utils/AnimationPreviewLayer.js'), 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf('        _startEffekseer('), body = source.slice(start, source.indexOf('\n        }\n', start) + 11);
    for (const sync of [true, false]) {
        let later = null, played = 0;
        const env = {require, console, Date, requestAnimationFrame: () => 1,
            RRHdrPreview: {load(c, g, p, s, ok) { if (sync) ok(); else later = ok; return {isLoaded: true}; }}};
        const handle = {exists: true, setLocation() {}, setRotation() {}, setScale() {}, setSpeed() {}};
        const layer = {fx: {effects: new Map(), waiters: new Map(), ctx: {play() { played++; return handle; }, _makeContextCurrent() {}}},
            _ensureEffekseer: () => true, fxCanvas: {style: {}}, _hdrView() {}, _finish() {}, _drawFrame() {}, _resize() {},
            generation: 1, workspaceActive: true, transform: {rotate: [0,0,0], scale: [1,1,1]}};
        vm.runInNewContext('({' + body + '})', env)._startEffekseer.call(layer, {effectName: 'x', soundTimings: [], flashTimings: []}, '.', 1);
        later?.();
        assert.equal(played, 1, sync ? 'at once' : 'later');
        assert.equal(layer.fx.waiters.size, 0);
    }
});
