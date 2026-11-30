const assert = require('node:assert/strict');
const { runtimeSource } = require('./helpers/runtime-source.cjs');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ModelOfflineAudioContext } = require('./helpers/offline-audio-model.cjs');
const { RATE, scenarios, compare, buildRuntime, tone, LOOP_PLAN } = require('./helpers/plan-player-scenarios.cjs');

// Scheduled playback (WebAudio.scheduleVoice / scheduleClip / playAt) and the
// BGM plan player, rendered offline at 48 kHz and held to the clip-mixing rules
// frame by frame. Node has no OfflineAudioContext, so these run over a model of
// one (helpers/offline-audio-model.cjs); tests/smoke/plan-player-offline runs
// the same scenarios on Chromium's.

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
        assert.ok(worst < TOLERANCE, `rendered differs from the mixing rules by ${worst} at frame ${at}`);
        // Something was heard: a comparison of two silences proves nothing.
        const loud = result.expected[0].some(v => Math.abs(v) > 0.05);
        assert.ok(loud, 'the expected mix is not silent');
        if (result.marks && result.marks.saved) {
            assert.equal(result.marks.saved.plan, undefined, 'a plan fading out saves as stopped music');
        }
        if (result.marks && result.marks.planEnd) {
            assert.ok(result.marks.endedAt >= result.marks.planEnd, 'the plan ends no earlier than its length');
            assert.ok(result.marks.endedAt < result.marks.planEnd + 0.05, 'and is let go soon after');
        }
    });
}

/** The plan player over a model context, for checks that need no render. */
function player(fixtures = {}) {
    const context = new ModelOfflineAudioContext(2, RATE, RATE);
    return { context, ...buildRuntime(sources, context, fixtures) };
}

const planFixtures = () => ({
    'audio/test/pieces/line.wav': tone(6000, 2, 1),
    'audio/test/pieces/bed.wav': tone(3000, 2, 2)
});
const plan = () => JSON.parse(JSON.stringify(LOOP_PLAN));

test('a plan is read by its shape, whatever its format names, and refused for what it cannot play', () => {
    const { AudioManager } = player();
    assert.equal(AudioManager.BGM_PLAN_FORMAT, 'reactor/music-plan');
    assert.equal(AudioManager.bgmPlanProblem(plan()), '');
    const other = Object.assign(plan(), { format: 'some-tool/plan' });
    assert.equal(AudioManager.bgmPlanProblem(other), '', 'another format id with the right shape still plays');
    const broken = (change) => { const p = plan(); change(p); return AudioManager.bgmPlanProblem(p); };
    assert.match(broken(p => { p.version = 2; }), /version 2/);
    assert.match(broken(p => { p.files.line.path = '../../save/file1.rmmzsave'; }), /outside the plan's folder/);
    assert.match(broken(p => { p.files.line.path = 'C:/Windows/x.wav'; }), /outside the plan's folder/);
    assert.match(broken(p => { p.files.line.path = '/etc/x.wav'; }), /outside the plan's folder/);
    assert.match(broken(p => { p.files.line.rate = 44100; }), /44100 Hz/);
    assert.match(broken(p => { p.clips[0].file = 'missing'; }), /names no file/);
    assert.match(broken(p => { p.clips[1].start = -5; }), /no start/);
    assert.match(broken(p => { p.loop = { start: 9, end: 9 }; }), /loop/);
    assert.match(broken(p => { p.files.bed.loop = [3000, 1000]; }), /loop/);
    assert.equal(AudioManager.bgmPlanProblem(null), 'not a plan');
});

test('a plan that would not load is reported through checkErrors with a retry, and plays nothing', () => {
    const { AudioManager } = player();
    const errors = [];
    AudioManager.throwLoadError = source => errors.push(source.url);
    const quiet = console.error;
    console.error = () => {};
    try {
        AudioManager.playBgmPlan('test', { data: Object.assign(plan(), { version: 9 }) });
    } finally {
        console.error = quiet;
    }
    AudioManager.checkErrors();
    assert.deepEqual(errors, ['audio/test/plan.json']);
    assert.equal(AudioManager._bgmPlan.started, false);
});

test('every file decodes before the first clip is scheduled', async () => {
    const fixtures = planFixtures();
    const { AudioManager, WebAudio } = player();
    // Loading held back: nothing decodes until the test says so.
    const pending = [];
    WebAudio.prototype._startLoading = function() { pending.push(this); };
    AudioManager.playBgmPlan('test', { data: plan() });
    assert.equal(pending.length, 2);
    const finish = audio => {
        const data = fixtures[audio._url];
        const context = WebAudio._context;
        const buffer = context.createBuffer(2, data[0].length, RATE);
        data.forEach((channel, c) => buffer.copyToChannel(channel, c));
        audio._buffers = [buffer];
        audio._totalTime = buffer.duration;
        audio._isLoaded = true;
        audio._loadedSize = audio._decodedSize = 1;
        audio._onLoad();
    };
    const settle = () => new Promise(resolve => setImmediate(resolve));
    finish(pending[0]);
    await settle();
    assert.equal(AudioManager._bgmPlan.started, false, 'one file of two is not enough');
    // A first part decoded is not the whole file.
    pending[1]._buffers = [WebAudio._context.createBuffer(2, 10, RATE)];
    pending[1]._isLoaded = true;
    pending[1]._loadedSize = 100;
    pending[1]._decodedSize = 40;
    pending[1]._onLoad();
    await settle();
    assert.equal(AudioManager._bgmPlan.started, false, 'a partial decode is not enough');
    finish(pending[1]);
    await settle();
    assert.equal(AudioManager._bgmPlan.started, true);
    assert.ok(AudioManager._bgmPlan.voices.length > 0);
});

test('a plan sits beside the BGM slot: stop, fade, save, replay, ME duck and the volume option all reach it', () => {
    const { AudioManager } = player(planFixtures());
    AudioManager.playBgmPlan('test', { data: plan(), volume: 80 });
    const state = AudioManager._bgmPlan;
    assert.ok(state.started);
    assert.equal(AudioManager._bgmBuffer, null);
    assert.equal(AudioManager._currentBgm, null);
    const level = () => state.bus.gain.gain.value;
    assert.equal(level(), 0.8);
    AudioManager.bgmVolume = 50;
    assert.equal(level(), 0.4, 'the BGM volume option scales the plan');
    AudioManager._meBuffer = null;
    AudioManager.createBuffer = () => ({ play() {}, addStopListener() {}, destroy() {}, volume: 1, pitch: 1, pan: 0 });
    AudioManager.playMe({ name: 'Fanfare', volume: 90, pitch: 100, pan: 0 });
    assert.equal(level(), 0.4 * AudioManager.BGM_SEQUENCE_ME_DUCK, 'an ME ducks it');
    AudioManager.stopMe();
    assert.equal(level(), 0.4, 'and the duck lifts');

    const saved = AudioManager.saveBgm();
    assert.deepEqual(JSON.parse(JSON.stringify(saved)), { name: '', volume: 80, pitch: 100, pan: 0, pos: 0, plan: 'test' });
    // Replaying while it plays leaves it alone: no restart, no fade dip.
    AudioManager.replayBgm(saved);
    assert.equal(AudioManager._bgmPlan, state);
    assert.equal(state.bus.fade.gain._events.length, 0, 'no fade written over a plan left playing');

    AudioManager.stopBgm();
    assert.equal(AudioManager._bgmPlan, null);
    assert.ok(state.voices.length === 0 && state.bus === null, 'stopping lets go of every node');
    // Replaying the saved music starts it again, from its first frame, fading in.
    AudioManager._planData = plan();
    const original = AudioManager.playBgmPlan;
    AudioManager.playBgmPlan = function(key, options) { return original.call(this, key, Object.assign({ data: plan() }, options)); };
    AudioManager.replayBgm(saved);
    const again = AudioManager._bgmPlan;
    assert.ok(again && again !== state && again.started);
    // From its first frame: the first clip committed is the one at plan frame 0.
    assert.ok(Math.abs(again.voices[0].when - again.clock(0)) < 1e-9);
    assert.equal(again.volume, 80);
    assert.ok(again.bus.fade.gain._events.some(e => e.type === 'ramp' && e.value === 1), 'a restarted plan fades in');

    // Ordinary BGM replaces it.
    AudioManager.createBuffer = () => ({ play() {}, destroy() {}, fadeIn() {}, isPlaying: () => true, volume: 1, pitch: 1, pan: 0 });
    AudioManager.playBgm({ name: 'Field', volume: 90, pitch: 100, pan: 0 });
    assert.equal(AudioManager._bgmPlan, null);
});

test('a fade-out requested while the plan loads stops it without it ever starting', () => {
    const { AudioManager, WebAudio } = player();
    WebAudio.prototype._startLoading = function() {};
    AudioManager.playBgmPlan('test', { data: plan() });
    AudioManager.fadeOutBgm(1);
    assert.equal(AudioManager.isBgmPlanPlaying(), false);
    WebAudio._context.currentTime = 2;
    AudioManager.updateBgmPlan();
    assert.equal(AudioManager._bgmPlan, null);
});

test('bgmPlanInfo reports decoded lengths against the plan and the memory they take', () => {
    const fixtures = planFixtures();
    fixtures['audio/test/pieces/bed.wav'] = tone(2990, 2, 2);
    const { AudioManager } = player(fixtures);
    AudioManager.playBgmPlan('test', { data: plan() });
    const info = AudioManager.bgmPlanInfo();
    assert.equal(info.contextRate, RATE);
    assert.equal(info.decodedBytes, (6000 + 2990) * 2 * 4);
    assert.deepEqual(info.files.map(f => [f.name, f.decodedFrames, f.matches]), [['line', 6000, true], ['bed', 2990, false]]);
});

test('frameTime lands every frame on itself under round-up, the way Web Audio places an event', () => {
    const { WebAudio } = player();
    for (const frame of [1, 3, 4800, 2485487, 3335488, 8385351, 123456789, 2 ** 31 + 17]) {
        const time = WebAudio.frameTime(frame, RATE);
        assert.equal(Math.ceil(time * RATE), frame, 'ceil at ' + frame);
        assert.equal(Math.round(time * RATE), frame, 'round at ' + frame);
        assert.ok(frame - time * RATE < 1e-5, 'and close');
    }
});

test('play() is untouched by scheduled playback', () => {
    // The scheduled methods are new; play/_startPlaying/_startSourceNode keep
    // their bodies, so the immediate path behaves as it always has.
    const body = name => {
        const start = core.indexOf('WebAudio.prototype.' + name + ' = function');
        return core.slice(start, core.indexOf('\n};', start));
    };
    assert.doesNotMatch(body('play'), /scheduleVoice|playAt/);
    assert.doesNotMatch(body('_startPlaying'), /scheduleVoice/);
    assert.doesNotMatch(body('_startSourceNode'), /scheduleVoice/);
});
