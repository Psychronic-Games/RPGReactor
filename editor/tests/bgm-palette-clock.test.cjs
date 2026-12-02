const assert = require('node:assert/strict');
const { runtimeSource } = require('./helpers/runtime-source.cjs');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ModelOfflineAudioContext } = require('./helpers/offline-audio-model.cjs');
const { RATE, scenarios, compare, paletteRuntime, HANDOVER_LAYERS } = require('./helpers/palette-clock-scenarios.cjs');

// BGM palettes on the audio clock: layers start together, every hand-over is
// written on the context clock ahead of time, and the frame loop only keeps
// the books. Rendered offline at 48 kHz through the real AudioManager and
// WebAudio over a model OfflineAudioContext (helpers/offline-audio-model.cjs),
// and held frame by frame to the palette rules written out directly
// (helpers/palette-clock-scenarios.cjs). tests/smoke/palette-clock-offline runs
// the same scenarios on Chromium's own OfflineAudioContext.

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

const results = new Map();
async function rendered(scenario) {
    if (!results.has(scenario.name)) {
        const context = new ModelOfflineAudioContext(2, scenario.frames, RATE);
        results.set(scenario.name, await scenario.run({ context, sources }));
    }
    return results.get(scenario.name);
}

for (const scenario of scenarios) {
    test(scenario.name, async () => {
        const result = await rendered(scenario);
        const { worst, at } = compare(result.rendered, result.expected);
        assert.ok(worst < TOLERANCE, `rendered differs from the palette rules by ${worst} at frame ${at}`);
        assert.ok(result.expected[0].some(v => Math.abs(v) > 0.05), 'the expected mix is not silent');
        // The same output one frame early or late is nowhere near: this is what
        // makes the comparison a statement about frames.
        for (const shift of [-1, 1]) {
            const off = compare(result.rendered, result.expected, shift);
            assert.ok(off.worst > 0.01, `a one-frame shift (${shift}) would differ by only ${off.worst}`);
        }
        // Every track the runtime committed went to the frame the rules give it.
        const placed = result.marks.placed.map(list => list.map(draw => draw.file + '@' + draw.frame));
        // (Draws committed past the end of the render are ahead of what was mixed.)
        for (const commit of result.marks.commits.filter(c => c.frame < scenario.frames)) {
            assert.ok(placed[commit.layer].includes(commit.name + '@' + commit.frame),
                `layer ${commit.layer} committed ${commit.name} at frame ${commit.frame}, not a frame the rules give it`);
        }
    });
}

test('the first draws are decoded before any layer sounds, and all start on one frame', async () => {
    const result = await rendered(scenarios[0]);
    const { start, commits } = result.marks;
    const first = commits.filter(c => c.frame === start);
    assert.deepEqual(first.map(c => c.layer).sort(), [0, 1], 'both layers began on the palette start frame');
    // 30 ms decode, then the 50 ms start lead.
    assert.ok(start / RATE >= 0.03 + 0.05, 'nothing started before the first draws had decoded');
    const got = result.rendered.getChannelData(0);
    for (let f = 0; f < start; f++) assert.equal(got[f], 0, 'silent until the start frame, frame ' + f);
    assert.notEqual(got[start + 1], 0);
});

test('a draw is committed to the clock long before its frame: decoded while the one before it plays', async () => {
    const result = await rendered(scenarios[0]);
    const later = result.marks.commits.filter(c => c.frame > result.marks.start);
    assert.ok(later.length >= 10, 'many hand-overs were rendered: ' + later.length);
    for (const commit of later) {
        const lead = commit.frame / RATE - commit.at;
        assert.ok(lead > 0.05, `${commit.name} at frame ${commit.frame} was committed only ${lead.toFixed(3)} s ahead`);
    }
});

test('the frame loop\'s rate and stalls change nothing that is heard', async () => {
    const smooth = await rendered(scenarios[0]);
    const rough = await rendered(scenarios[1]);
    assert.equal(rough.marks.start, smooth.marks.start, 'the same start frame: the first decode is what starts a palette');
    const a = smooth.rendered.getChannelData(0);
    const b = rough.rendered.getChannelData(1 - 1);
    let worst = 0;
    for (let f = 0; f < a.length; f++) worst = Math.max(worst, Math.abs(a[f] - b[f]));
    assert.equal(worst, 0, 'bit for bit the same output with updates every 50 ms and a 100 ms stall');
});

test('the palette end: nothing starts after it, and the next entry follows its fade-out', async () => {
    const result = await rendered(scenarios[2]);
    const { end, commits, advancedAt } = result.marks;
    assert.ok(commits.every(c => c.frame < end), 'no draw was committed at or past the end frame');
    assert.ok(advancedAt >= end / RATE + 0.05, 'the silence that follows began after the fade-out');
    const got = result.rendered.getChannelData(0);
    const quiet = Math.ceil((end / RATE + 0.05) * RATE) + 1;
    // The tail that began before the end rings on past it, by its own ramp.
    const crossing = result.marks.placed[1].find(d => d.releaseAt < end && d.releaseAt + d.span * RATE > end);
    assert.ok(crossing, 'the scenario has a tail crossing the end');
    const tailEnd = Math.ceil(crossing.cutTime * RATE);
    for (let f = Math.max(quiet, tailEnd); f < got.length; f++) assert.equal(got[f], 0, 'silent after the fade, frame ' + f);
});

test('a late draw is late only in what was missed: it enters part-way and the next draw keeps its frame', async () => {
    const result = await rendered(scenarios[3]);
    const { lateB, enterFrame, commits } = result.marks;
    assert.ok(enterFrame > lateB.frame + 0.1 * RATE, 'the first B decoded well after its frame');
    const after = commits.filter(c => c.frame > lateB.frame);
    assert.ok(after.length >= 2, 'the layer went on past the late draw');
    const placed = result.marks.placed[0];
    const b = placed.find(d => d.file === 'B' && d.frame === lateB.frame);
    const next = placed[placed.indexOf(b) + 1];
    assert.equal(after[0].frame, next.frame, 'the draw after it is on the frame it would have had anyway');
});

test('Fade Out BGM: the sequence goes quiet within its fade and is let go', async () => {
    const result = await rendered(scenarios[4]);
    const { fadeAt, fade, stoppedAt } = result.marks;
    assert.ok(fadeAt > 0 && stoppedAt >= fadeAt + fade, 'stopped once the fade was done');
    const got = result.rendered.getChannelData(0);
    for (let f = Math.ceil((fadeAt + fade) * RATE); f < got.length; f++) assert.equal(got[f], 0, 'silent after the fade, frame ' + f);
});

/**
 * The runtime over a model context whose clock the test moves by hand: no
 * render, so it is quick, and the books can be read at any moment.
 */
function manual(entries, decodeDelay = 0.03) {
    const context = new ModelOfflineAudioContext(2, RATE, RATE);
    const runtime = paletteRuntime({ context, sources }, entries, decodeDelay);
    const at = t => {
        context.currentTime = t;
        runtime.loads.due(t);
    };
    const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    const step = async t => {
        at(t);
        await settle();
        runtime.AudioManager.updateBgmSequence();
        await settle();
    };
    return Object.assign(runtime, { context, at, settle, step });
}

const paletteWith = fields => Object.assign({ type: 'palette', duration: 0, fadeIn: 0, fadeOut: 0.04, layers: HANDOVER_LAYERS }, fields);

test('palettes take the clock path only with an audio context and the scheduled API', () => {
    const { AudioManager, WebAudio } = manual([paletteWith({})]);
    assert.equal(AudioManager._bgmSequenceUsesClock(), true);
    const playAt = WebAudio.prototype.playAt;
    WebAudio.prototype.playAt = undefined;
    assert.equal(AudioManager._bgmSequenceUsesClock(), false, 'a WebAudio without playAt keeps the frame path');
    WebAudio.prototype.playAt = playAt;
    const context = WebAudio._context;
    WebAudio._context = null;
    assert.equal(AudioManager._bgmSequenceUsesClock(), false, 'no audio context, no clock');
    WebAudio._context = context;
});

test('the next draw loads while the current one plays, and is ducked and levelled like it', async () => {
    const rt = manual([paletteWith({})]);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    const state = AudioManager._bgmSequence;
    assert.equal(state.palette.clock, true);
    assert.equal(state.palette.started, false, 'waiting for the first draws');
    assert.equal(state.buffers.length, 2, 'both first draws are loading');
    await rt.step(0.04);
    assert.equal(state.palette.started, true);
    const start = state.palette.startTime;
    await rt.step(start + 0.001);
    const layer = state.palette.layers[0];
    assert.equal(layer.buffer.name, 'A', 'layer one is sounding A');
    assert.equal(layer.queue.length, 1, 'and has B queued behind it');
    const next = layer.queue[0];
    assert.equal(next.buffer.name, 'B');
    assert.equal(next.committed, false, 'still decoding');
    AudioManager.playMe({ name: '', volume: 90, pitch: 100, pan: 0 });
    AudioManager._meBuffer = { destroy() {}, isPlaying: () => true, isError: () => false };
    AudioManager._duckBgmSequence(AudioManager.BGM_SEQUENCE_ME_DUCK);
    assert.equal(next.buffer.volume, 0.25, 'a queued draw is ducked with the rest');
    AudioManager._duckBgmSequence(1);
    AudioManager._meBuffer = null;
    AudioManager.bgmVolume = 50;
    assert.equal(next.buffer.volume, 0.5, 'and follows the BGM volume option');
    assert.equal(layer.buffer.volume, 0.5);
    AudioManager.bgmVolume = 100;
    await rt.step(start + 0.05);
    assert.equal(next.committed, true, 'committed once decoded');
    assert.equal(next.buffer._rrStartAt, rt.WebAudio.frameTime(next.frame, RATE), 'to its own frame');
    assert.ok(next.frame / RATE - rt.context.currentTime > 0.3, 'a third of a second before it is due');
    AudioManager.stopBgm();
    assert.equal(AudioManager._bgmSequence, null);
    assert.ok(state.buffers.every(b => b._rrRetired), 'stop lets go of the queued draws too');
});

test('a replay fade-in asked while the first draws load is the one they open with', async () => {
    const rt = manual([paletteWith({ fadeIn: 0.01 })]);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    AudioManager.fadeInBgm(2);
    await rt.step(0.04);
    const palette = AudioManager._bgmSequence.palette;
    const buffer = AudioManager._bgmSequence.buffers[0];
    const gain = buffer._fadeGainNode.gain;
    const t = palette.startTime;
    assert.equal(gain.valueAt(t), 0, 'shut on the start frame');
    assert.ok(Math.abs(gain.valueAt(t + 0.2) - 0.1) < 1e-9, 'a tenth of the way up 0.2 s into its two seconds, not its own 0.01 s');
    // A Fade In BGM while sounding keeps the hand-over it has to make.
    await rt.step(t + 0.1);
    AudioManager.fadeInBgm(0.05);
    const release = buffer._rrReleaseAt;
    assert.ok(Math.abs(gain.valueAt(t + 0.1 + 0.05) - 1) < 1e-9, 'up by the end of the new fade');
    assert.ok(gain.valueAt(release + buffer._rrReleaseFade - 1e-4) < 0.01, 'and still down to silence by its release end');
});

test('a single-shot palette moves on from its draw\'s hand-over frame, the other layers fading from that frame', async () => {
    const entries = [
        { type: 'palette', single: true, duration: 0, fadeIn: 0, fadeOut: 0.04, layers: [
            { volume: 100, pitch: 100, pan: 0, pool: [{ type: 'track', name: 'C', tail: 0.05 }] },
            { volume: 100, pitch: 100, pan: 0, pool: [{ type: 'track', name: 'A', tail: 0 }] }
        ] },
        { type: 'silence', duration: 5 }
    ];
    const rt = manual(entries);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    const state = AudioManager._bgmSequence;
    await rt.step(0.04);
    const palette = state.palette;
    const handOver = rt.WebAudio.frameTime(palette.startFrame + Math.round(0.2 * RATE), RATE);
    await rt.step(palette.startTime + 0.01);
    const other = palette.layers[1].buffer;
    assert.equal(other.name, 'A');
    assert.equal(palette.layers[0].queue.length, 0, 'a single-shot draws nothing more');
    await rt.step(handOver + 0.012);
    assert.equal(state.index, 1, 'moved on');
    assert.equal(other._rrReleaseAt, handOver, 'the other layer fades from the hand-over frame, not from the frame that noticed');
    assert.equal(other._rrReleaseFade, 0.05);
});

test('a palette ending into an entry that fades in hands over on its end frame', async () => {
    const entries = [paletteWith({ duration: 0.5 }), { type: 'track', name: 'D', fadeIn: 0.2 }];
    const rt = manual(entries);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    const state = AudioManager._bgmSequence;
    await rt.step(0.04);
    const palette = state.palette;
    const end = rt.WebAudio.frameTime(palette.endFrame, RATE);
    for (let t = palette.startTime; t < end; t += 1 / 60) await rt.step(t);
    const sounding = palette.layers.map(layer => layer.buffer).filter(Boolean);
    assert.ok(sounding.length >= 1);
    for (const buffer of sounding) assert.equal(buffer._rrReleaseAt, end, buffer.name + ' fades from the end frame');
    await rt.step(end + 0.01);
    assert.equal(state.index, 1, 'the track entry has begun');
    assert.equal(state.palette, null);
    for (const buffer of sounding) assert.ok(state.retiring.some(item => item.buffer === buffer), buffer.name + ' rides out its fade');
});

test('a weighted random layer on the clock still follows its weights and never repeats a pick', async () => {
    const layers = [{ volume: 100, pitch: 100, pan: 0, pool: [
        { type: 'track', name: 'D', weight: 3 }, { type: 'track', name: 'C', weight: 1 }, { type: 'track', name: 'B', weight: 0 }
    ] }];
    const rt = manual([{ type: 'palette', duration: 0, fadeIn: 0, fadeOut: 0, layers }], 0.001);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    const names = [];
    const layer = () => AudioManager._bgmSequence.palette.layers[0];
    for (let t = 0.002; t < 40; t += 0.05) {
        await rt.step(t);
        if (layer().buffer && names[names.length - 1] !== layer().buffer) names.push(layer().buffer);
    }
    const picks = names.map(b => b.name);
    assert.ok(picks.length > 100, 'many draws: ' + picks.length);
    for (let i = 1; i < picks.length; i++) assert.notEqual(picks[i], picks[i - 1], 'no repeat at ' + i);
    assert.ok(!picks.includes('B'), 'a weight of 0 is never drawn while others can be');
});

test('an entry marked once is skipped on later passes, with its palette on the clock', async () => {
    const entries = [
        { type: 'palette', once: true, duration: 0.3, fadeIn: 0, fadeOut: 0, layers: [
            { volume: 100, pitch: 100, pan: 0, pool: [{ type: 'track', name: 'C' }] }] },
        { type: 'palette', duration: 0.3, fadeIn: 0, fadeOut: 0, layers: [
            { volume: 100, pitch: 100, pan: 0, pool: [{ type: 'track', name: 'D' }] }] }
    ];
    const rt = manual(entries, 0.001);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    const heard = [];
    let seen = null;
    for (let t = 0.002; t < 3; t += 1 / 60) {
        await rt.step(t);
        const state = AudioManager._bgmSequence;
        if (state && state.palette && state.palette !== seen) {
            seen = state.palette;
            heard.push(state.index);
        }
    }
    assert.ok(heard.length >= 5, 'several passes: ' + heard.join(','));
    assert.deepEqual(heard, [0].concat(heard.slice(1).map(() => 1)), 'the once-entry played on the first pass only');
});

test('the clock path leaves no timer, listener or buffer behind once the sequence stops', async () => {
    const rt = manual([paletteWith({})]);
    const { AudioManager } = rt;
    AudioManager.playBgm(rt.bgm);
    await rt.step(0.04);
    await rt.step(0.2);
    const state = AudioManager._bgmSequence;
    const all = state.buffers.slice();
    AudioManager.stopBgm();
    for (const buffer of all) {
        assert.equal(buffer._sourceNodes.length, 0, buffer.name + ' has no sources left');
        assert.equal(buffer._loadListeners.length, 0);
    }
    assert.equal(rt.loads.pending.filter(load => load.generation === load.audio._loadGeneration).length, 0, 'no decode is waited for');
});

test('a Fade Out BGM that runs past a stem\'s end replaces the palette\'s earlier stop', () => {
    const AudioManager = {};
    new Function('AudioManager', slice(managers, 'AudioManager._releaseBgmSequenceBuffer = function', 'AudioManager._sweepBgmSequenceRetiring'))(AudioManager);
    const stops = [];
    const buffer = { _rrStartAt: 0, _totalTime: 24, _pitch: 1, fadeOutAt() {}, stopAt: time => stops.push(time) };
    AudioManager._releaseBgmSequenceBuffer(buffer, 20, 2);    // the palette's end: faded out by 22
    AudioManager._releaseBgmSequenceBuffer(buffer, 19, 5);    // Fade Out BGM over 5 s: it would end past the file's 24
    assert.deepEqual(stops, [22, 24], 'the fade plays to the file\'s end, not cut at 22');
});
