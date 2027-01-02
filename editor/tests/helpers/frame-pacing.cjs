'use strict';
// Graphics.FramePacing as the game runs it, for a test that asks which models are drawn between two updates.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { runtimeSource } = require('./runtime-source.cjs');

function framePacing() {
    const core = runtimeSource('reactor_core.js'), from = core.indexOf('Graphics._reactorBeforeRender = ');
    const to = core.indexOf('/**\n * The in-game frame profiler', from);
    assert.ok(from >= 0 && to > from, 'the frame pacing is in reactor_core.js');
    const context = { Graphics: { frameCount: 1 }, SceneManager: {}, console, Math, Float64Array, performance, window: {}, PIXI: {} };
    vm.runInNewContext(core.slice(from, to), context);
    return context.Graphics.FramePacing;
}

/** The model roots, of these holders, that are drawn between updates. */
function blendedRoots(holders) {
    const pacing = framePacing();
    pacing._captureSpriteset = { _reactor3d: { scene: { _modelInstances: new Map(holders.map((holder, i) => ['m' + i, holder])) } } };
    pacing.capturePoses();
    return Array.from(pacing._poseRoots);
}

module.exports = { framePacing, blendedRoots };
