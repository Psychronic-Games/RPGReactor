'use strict';
// What the WebGPU renderer lets go of and does not send twice: runtime/reactor_3d_webgpu.js, DrawRecords and Sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DYNAMIC = 35048;
function load() {
    const Reactor3D = { Viewport: function() {}, contextRestoredHandlers: [], EXTENSIONS: [] };
    const context = { Reactor3D, console, performance, setTimeout, THREE: { TSL: {}, DynamicDrawUsage: DYNAMIC }, document: {}, navigator: {} };
    context.window = context.globalThis = context;
    const file = path.join(__dirname, '..', '..', 'runtime', 'reactor_3d_webgpu.js');
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    return Reactor3D.WebGPU;
}

test('a draw whose mesh left every scene is let go of after a while, and its program is kept', () => {
    const { DrawRecords } = load(), all = new Set(), pipes = new Map();
    const scene = { isScene: true, userData: {} }, gone = { isScene: true, userData: { rrSceneGone: true } };
    const record = parent => {
        const made = { scene, object: { parent, userData: {} }, dispose() { all.delete(made); } };
        all.add(made);
        pipes.set(made, { pipeline: { usedTimes: 1, vertexProgram: { usedTimes: 1 }, fragmentProgram: { usedTimes: 1 } } });
        return made;
    };
    const stays = record(scene), left = record(null), late = record(gone), back = record(null);
    const renderer = { _objects: { _renderObjects: all }, _pipelines: pipes };
    DrawRecords.step(renderer, 1000);
    assert.equal(all.size, 4, 'nothing goes at first sight');
    back.object.parent = scene;
    DrawRecords.step(renderer, 1000 + DrawRecords.LEFT_MS - 1);
    assert.equal(all.size, 4);
    for (let i = 0; i < 3; i++) DrawRecords.step(renderer, 1001 + DrawRecords.LEFT_MS);
    assert.deepEqual([...all], [stays, back]);
    for (const one of [left, late]) assert.equal(pipes.get(one).pipeline.usedTimes, 2, 'the program outlives the draw');
});

test('a list or an attribute the GPU already holds is not sent again', () => {
    const { Sends } = load(), held = new Map(), sent = [], updated = [];
    const get = key => held.get(key) || (held.set(key, { buffer: {}, version: 0 }), held.get(key));
    const backend = { isWebGPUBackend: true, get, updateBinding(b) { sent.push(b); } };
    const attributes = { has: a => held.has(a), get, update(a) { updated.push(a); get(a).version = a.version; } };
    Sends.install({ backend, _attributes: attributes });
    const list = new Float32Array(8), one = { isNodeUniformBuffer: true, updateRanges: [], buffer: list }, two = { isNodeUniformBuffer: true, updateRanges: [], buffer: list };
    const frame = () => { sent.length = 0; backend.updateBinding(one); backend.updateBinding(two); return sent.length; };
    assert.equal(frame(), 2, 'each copy once');
    assert.equal(frame(), 0);
    list[3] = 7;
    assert.equal(frame(), 2, 'a change reaches every copy');
    assert.equal(frame(), 0);
    held.get(one).buffer = {};
    assert.equal(frame(), 1, 'a new buffer is filled');
    const attribute = { usage: DYNAMIC, version: 0 };
    attributes.update(attribute); attributes.update(attribute);
    assert.equal(updated.length, 1);
    attribute.version++;
    attributes.update(attribute);
    assert.equal(updated.length, 2);
});
