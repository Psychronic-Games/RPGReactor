'use strict';
// Fades rendered, not just recorded: scenarios shared by
// tests/webaudio-fade-render.test.cjs (node, over tests/helpers/offline-audio-model.cjs)
// and tests/smoke/fade-render-offline (NW.js, over Chromium's own
// OfflineAudioContext). Each plays a track through the real AudioManager and
// WebAudio at 48 kHz, fades it part-way through, and returns what was rendered
// beside what the fade should sound like, frame by frame.
//
// What they guard: cancelAndHoldAtTime adds an event only when a ramp is under
// way, so a fade-out written after it on a param that is merely holding a
// value ramps from the event before -- for a track's fade stage, the one made
// when it started -- and the level drops at once instead of falling from
// where it is.

const { RATE, tone, buildRuntime, silent } = require('./plan-player-scenarios.cjs');

const TRACK = tone(48000, 2, 71); // 1 s

const settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

/** The runtime over `context` with one BGM file, `T`. */
function fadeRuntime(context, sources) {
    return buildRuntime(sources, context, { 'audio/bgm/T.ogg': TRACK });
}

/** `TRACK` from frame 0, each frame times `envelope(t)`. */
function expectedTrack(frames, envelope) {
    const out = silent(frames);
    for (let f = 0; f < frames; f++) {
        const g = envelope(f / RATE);
        for (let c = 0; c < 2; c++) out[c][f] = TRACK[c][f % TRACK[0].length] * g;
    }
    return out;
}

/** Runs `act(runtime)` at the first render quantum at or after `time`, and returns that context time. */
function at(context, time, act) {
    const mark = { time: null };
    context.suspend(time).then(async () => {
        mark.time = context.currentTime;
        act();
        await settle();
        context.resume();
    });
    return mark;
}

const scenarios = [];

scenarios.push({
    name: 'Fade Out BGM part-way through a track falls from full level, not from a level it was never at',
    frames: 36000,
    async run({ context, sources }) {
        const { AudioManager } = fadeRuntime(context, sources);
        AudioManager.playBgm({ name: 'T', volume: 100, pitch: 100, pan: 0 });
        const FADE = 0.2;
        const mark = at(context, 0.3, () => AudioManager.fadeOutBgm(FADE));
        const rendered = await context.startRendering();
        const t0 = mark.time;
        const expected = expectedTrack(this.frames, t => (t < t0 ? 1 : Math.max(0, 1 - (t - t0) / FADE)));
        return { rendered, expected, marks: { fadeAt: t0, fade: FADE, levelBefore: 1 } };
    }
});

scenarios.push({
    name: 'Fade Out BGM during a fade-in goes down from where the fade-in had reached',
    frames: 24000,
    async run({ context, sources }) {
        const { AudioManager } = fadeRuntime(context, sources);
        AudioManager.playBgm({ name: 'T', volume: 100, pitch: 100, pan: 0 });
        const IN = 0.4;
        const OUT = 0.2;
        AudioManager.fadeInBgm(IN);
        const mark = at(context, 0.2, () => AudioManager.fadeOutBgm(OUT));
        const rendered = await context.startRendering();
        const t0 = mark.time;
        const level = t0 / IN;
        const expected = expectedTrack(this.frames, t => (t < t0 ? t / IN : Math.max(0, level * (1 - (t - t0) / OUT))));
        return { rendered, expected, marks: { fadeAt: t0, fade: OUT, levelBefore: level } };
    }
});

scenarios.push({
    name: 'the master fade-out (a hidden mobile page) falls from the master volume it holds',
    frames: 36000,
    async run({ context, sources }) {
        const { AudioManager, WebAudio } = fadeRuntime(context, sources);
        WebAudio._resetVolume();
        AudioManager.playBgm({ name: 'T', volume: 100, pitch: 100, pan: 0 });
        const FADE = 0.25;
        const mark = at(context, 0.3, () => WebAudio._fadeOut(FADE));
        const rendered = await context.startRendering();
        const t0 = mark.time;
        const expected = expectedTrack(this.frames, t => (t < t0 ? 1 : Math.max(0, 1 - (t - t0) / FADE)));
        return { rendered, expected, marks: { fadeAt: t0, fade: FADE, levelBefore: 1 } };
    }
});

/** Largest difference between what was rendered and what was expected, and where. */
function compare(rendered, expected) {
    let worst = 0;
    let at = -1;
    for (let c = 0; c < 2; c++) {
        const got = rendered.getChannelData(c);
        for (let f = 0; f < got.length; f++) {
            const d = Math.abs(got[f] - expected[c][f]);
            if (d > worst) { worst = d; at = f; }
        }
    }
    return { worst, at };
}

/** The gain the render shows on frame `frame`: rendered over the track itself (both channels' largest sample). */
function levelAt(rendered, frame) {
    let best = 0;
    let level = 0;
    for (let c = 0; c < 2; c++) {
        const source = Math.abs(TRACK[c][frame % TRACK[0].length]);
        if (source > best) {
            best = source;
            level = rendered.getChannelData(c)[frame] / TRACK[c][frame % TRACK[0].length];
        }
    }
    return level;
}

module.exports = { RATE, scenarios, compare, levelAt };
