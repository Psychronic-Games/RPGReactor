const assert = require('node:assert/strict');
const { runtimeSource } = require('./helpers/runtime-source.cjs');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ModelOfflineAudioContext } = require('./helpers/offline-audio-model.cjs');
const { RATE, scenarios, compare, levelAt } = require('./helpers/fade-render-scenarios.cjs');

// Fade Out BGM and the master fade, rendered offline at 48 kHz through the
// real AudioManager and WebAudio over a model OfflineAudioContext whose
// cancelAndHoldAtTime follows the spec (helpers/offline-audio-model.cjs).
// tests/smoke/fade-render-offline runs the same scenarios on Chromium's own.

const repoRoot = path.resolve(__dirname, '..', '..');
const core = runtimeSource('reactor_core.js');
const managers = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_managers.js'), 'utf8');
const slice = (source, from, to) => {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, 'expected ' + from + ' before ' + to);
    return source.slice(start, end);
};
const sources = {
    webAudio: slice(core, 'function WebAudio() {', 'function Video() {'),
    audioManager: slice(managers, 'function AudioManager() {', 'function SoundManager() {')
};
const TOLERANCE = 1e-5;

for (const scenario of scenarios) {
    test(scenario.name, async () => {
        const context = new ModelOfflineAudioContext(2, scenario.frames, RATE);
        const result = await scenario.run({ context, sources });
        const { worst, at } = compare(result.rendered, result.expected);
        assert.ok(worst < TOLERANCE, `rendered differs from the fade by ${worst} at frame ${at}`);
        // The first frame of the fade is at the level just before it: no step.
        const first = Math.round(result.marks.fadeAt * RATE);
        const before = levelAt(result.rendered, first - 1);
        const after = levelAt(result.rendered, first);
        assert.ok(Math.abs(before - result.marks.levelBefore) < 1e-3, `level before the fade ${before}`);
        assert.ok(Math.abs(after - before) < 1e-3, `the fade starts with a step from ${before} to ${after}`);
        // And it is silent once the fade is over.
        const done = Math.ceil((result.marks.fadeAt + result.marks.fade) * RATE);
        const got = result.rendered.getChannelData(0);
        for (let f = done; f < got.length; f++) assert.equal(got[f], 0, 'silent after the fade, frame ' + f);
    });
}
