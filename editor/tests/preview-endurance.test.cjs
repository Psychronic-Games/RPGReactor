'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const guard = require('../src/utils/EffekseerStateGuard.js');
const noop = () => {};

// Load only the methods under test so no DOM or real GPU context is required.
function fixture() {
    const events = new Map(), frames = new Map();
    let next = 0, playing = true;
    const window = {
        reactor: { playtestManager: { ownsGpu: () => playing } },
        addEventListener(type, fn) {
            if (!events.has(type)) events.set(type, new Set());
            events.get(type).add(fn);
        },
        removeEventListener(type, fn) { events.get(type).delete(fn); }
    };
    const env = { window, RREffekseerStateGuard: guard, effekseer: { releaseContext: noop }, clearTimeout,
        requestAnimationFrame(fn) { frames.set(++next, fn); return next; },
        cancelAnimationFrame(id) { frames.delete(id); } };
    return {
        events, frames,
        tick() {
            const fn = frames.get(next);
            frames.delete(next);
            fn(1);
        },
        wake() {
            playing = false;
            for (const fn of events.get('rr-playtest-state')) fn();
        },
        method(file, name, indent = 4) {
            const src = fs.readFileSync(path.join(__dirname, '../src', file + '.js'), 'utf8');
            const prefix = '\n' + ' '.repeat(indent);
            const start = src.indexOf(prefix + name + '(');
            assert.ok(start >= 0, name);
            const end = src.indexOf(prefix + '}', start + 1);
            return vm.runInNewContext('({' + src.slice(start, end + prefix.length + 1) + '})', env)[name];
        }
    };
}

test('100 model and layer teardowns release drag handlers and private context guards', () => {
    const { method, events } = fixture();
    const file = 'database/Database3DEditor';
    const bind = method(file, '_bindPreviewInput'), dispose = method(file, '_disposePreview');
    const close = method('utils/AnimationPreviewLayer', 'dispose', 8);
    let gizmos = 0;
    for (let i = 0; i < 100; i++) {
        const editor = { _clearModelPreview: noop, _disposeRigVisuals: noop, _releaseAllTemplates: noop,
            _disposeEffectGizmo() { gizmos++; }, _disposeMotionGizmo() { gizmos++; },
            _dropThumbRenderer: noop, _disposeEffectQuad: noop, _stopVideoPreview: noop };
        const canvas = { parentElement: { querySelector: noop }, addEventListener: noop };
        bind.call(editor, canvas);
        bind.call(editor, canvas);
        assert.equal(events.get('pointermove').size, 1);
        dispose.call(editor);
        const ctx = { setRestorationOfStatesFlag: noop };
        guard.attach(ctx);
        assert.equal(guard._entries.size, 1);
        close.call({ stop: noop, fx: {ctx}, wrap: {} });
    }
    // The editor outlives its preview: handles kept on the scene thrown away would not be added to the next one.
    assert.equal(gizmos, 200);
    assert.equal(events.get('pointermove').size, 0);
    assert.equal(events.get('pointerup').size, 0);
    assert.equal(guard._entries.size, 0);
});

for (const [name, start, end] of [['AnimationGenerator', '_startPlayback', 'detach'],
    ['EffekseerGenerator', '_startLoop', '_teardownPreview']]) {
    test(name + ' wakes the live preview only after 100 playtest closures', () => {
        const { method, events, frames, tick, wake } = fixture();
        const file = 'forge/' + name + '/' + name;
        const open = method(file, start), close = method(file, end);
        for (let i = 0; i <= 100; i++) {
            const editor = { root: {}, _mounted: true, _generation: 1, _gl: {}, _efkContext: {},
                _flushRetired: noop, _retireEffect: noop, contentEl: {querySelector: noop},
                _closeColorPicker: noop, _flushPendingSave: noop };
            open.call(editor, {});
            tick();
            assert.equal(events.get('rr-playtest-state').size, 1);
            if (i < 100) close.call(editor);
        }
        wake();
        assert.equal(events.get('rr-playtest-state').size, 0);
        assert.equal(frames.size, 1);
    });
}
