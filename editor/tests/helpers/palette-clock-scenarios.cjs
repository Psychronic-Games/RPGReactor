'use strict';
// BGM palettes on the audio clock: scenarios shared by
// tests/bgm-palette-clock.test.cjs (node, over tests/helpers/offline-audio-model.cjs)
// and tests/smoke/palette-clock-offline (NW.js, over Chromium's own
// OfflineAudioContext). Each one plays a palette through the real AudioManager
// and WebAudio, rendered at 48 kHz, with files that take a while to decode and
// a frame loop stepping at its own rate, and returns what was rendered beside
// what the palette rules say it should be, frame by frame.
//
// mixPalette() is the reference: the palette's hand-over rules written out
// directly, every draw placed on the frame the rules give it. Tone plus noise
// moves by about 0.1 between neighbouring frames, so output that matches the
// reference to 1e-5 has every join on its frame.

const { RATE, tone, buildRuntime, silent } = require('./plan-player-scenarios.cjs');

const LEAD = 1 / 1048576;
/** WebAudio.frameTime, restated: the reference must not borrow the code it checks. */
const frameTime = frame => (frame > 0 ? (frame - LEAD) / RATE : frame / RATE);

const FILES = {
    A: tone(19200, 2, 61), // 0.40 s
    B: tone(14400, 2, 62), // 0.30 s
    C: tone(12000, 2, 63), // 0.25 s
    D: tone(9600, 2, 64) // 0.20 s
};

/** One library entry holding `entries`, and the BGM object that plays it. */
function library(entries) {
    return {
        system: { reactorMusicSequences: [null, { id: 1, name: 'Test', sequence: { enabled: true, entries } }] },
        bgm: { name: '', volume: 100, pitch: 100, pan: 0, sequence: 'library:1' }
    };
}

/**
 * The runtime over `context`, every file decoding `decodeDelay` seconds after
 * it was asked for (or a function of the url giving the delay). Track commits are recorded as { layer, name, frame, at },
 * `at` being the context time the commit ran.
 */
function paletteRuntime({ context, sources }, entries, decodeDelay = 0.03) {
    const fixtures = {};
    for (const name of Object.keys(FILES)) fixtures['audio/bgm/' + name + '.ogg'] = FILES[name];
    const { system, bgm } = library(entries);
    const runtime = buildRuntime(sources, context, fixtures, { globals: { $dataSystem: system }, decodeDelay });
    const { AudioManager } = runtime;
    const commits = [];
    const commit = AudioManager._commitBgmSequenceDraw;
    AudioManager._commitBgmSequenceDraw = function(state, palette, layer, draw) {
        commits.push({ layer: palette.layers.indexOf(layer), name: draw.buffer.name, frame: draw.frame, at: context.currentTime });
        return commit.apply(this, arguments);
    };
    return Object.assign(runtime, { commits, bgm });
}

const settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

/**
 * Renders `frames` while files decode (checked every `decodeEvery` s) and the
 * frame loop runs updateBgmSequence every `updateEvery` s, except inside
 * `stall` ([from, to] seconds). `act(now, runtime)` runs at every update.
 */
async function drive(context, runtime, { frames, updateEvery = 1 / 60, decodeEvery = 0.005, stall = null, act = null }) {
    const { AudioManager, loads, timers } = runtime;
    const quantum = 128;
    const steps = new Map();
    const mark = (t, kind) => {
        const frame = Math.ceil((t * RATE) / quantum) * quantum;
        if (frame >= frames) return;
        const step = steps.get(frame) || { decode: false, update: false };
        step[kind] = true;
        steps.set(frame, step);
    };
    for (let t = decodeEvery; t < frames / RATE; t += decodeEvery) mark(t, 'decode');
    for (let t = updateEvery; t < frames / RATE; t += updateEvery) {
        if (stall && t >= stall[0] && t < stall[1]) continue;
        mark(t, 'update');
    }
    for (const [frame, step] of steps) {
        context.suspend(frame / RATE).then(async () => {
            const now = context.currentTime;
            loads.due(now);
            await settle();
            for (const timer of timers) {
                if (timer.cleared || timer.ran || timer.at + timer.ms / 1000 > now) continue;
                timer.ran = true;
                timer.fn();
            }
            if (step.update) {
                AudioManager.updateBgmSequence();
                if (act) act(now, runtime);
                await settle();
            }
            context.resume();
        });
    }
    AudioManager.playBgm(runtime.bgm);
    return context.startRendering();
}

/**
 * The palette rules, mixed directly. `layers` lists each layer's draws in the
 * order they are made ({ file, tail } or { silence }), as many as the render
 * needs; `start` is the frame they all begin on and `end` the palette's end
 * frame (Infinity without a duration). Returns the mix and, per layer, the
 * draws as placed: { file, frame, handOver, releaseAt, span, cut }.
 * `adjust(draw)` may change a placed draw before it is mixed.
 */
function mixPalette({ start, end = Infinity, fadeIn = 0, fadeOut = 0, layers, frames, adjust = null }) {
    const out = silent(frames);
    const placed = layers.map(draws => {
        const list = [];
        let cursor = start;
        for (const draw of draws) {
            if (!(cursor < end) || cursor >= frames) break;
            if (draw.silence !== undefined) {
                cursor += Math.round(draw.silence * RATE);
                continue;
            }
            const data = FILES[draw.file];
            const length = data[0].length;
            const fade = Number.isFinite(draw.tail) ? draw.tail : fadeOut;
            let handOver = cursor + length;
            let span = 0;
            if (fade > 0 && length / RATE > fade) {
                handOver = cursor + Math.round((length / RATE - fade) * RATE);
                span = fade;
            }
            let releaseAt = handOver;
            if (end <= handOver) {
                releaseAt = end;
                span = fadeOut;
            }
            list.push({ file: draw.file, frame: cursor, handOver, releaseAt, span, fadeIn, enter: cursor, cutTime: frameTime(releaseAt) + span });
            cursor = handOver;
        }
        return list;
    });
    for (const list of placed) {
        for (const draw of list) {
            if (adjust) adjust(draw);
            if (draw.removed) continue;
            const data = FILES[draw.file];
            const startTime = frameTime(draw.frame);
            const releaseTime = frameTime(draw.releaseAt);
            const fadeInLevel = t => (draw.fadeIn > 0 ? Math.min(1, Math.max(0, (t - startTime) / draw.fadeIn)) : 1);
            const envelope = t => {
                if (draw.hold && t >= draw.hold.at) {
                    const held = draw.hold.level;
                    return Math.max(0, held * (1 - (t - draw.hold.at) / draw.hold.span));
                }
                if (t < releaseTime || !(draw.span > 0)) return fadeInLevel(t);
                return Math.max(0, fadeInLevel(releaseTime) * (1 - (t - releaseTime) / draw.span));
            };
            draw.envelope = envelope;
            const last = Math.min(draw.frame + data[0].length, Math.ceil(draw.cutTime * RATE), frames);
            for (let f = Math.max(draw.enter, 0); f < last; f++) {
                const g = envelope(f / RATE);
                for (let c = 0; c < 2; c++) out[c][f] += data[c][f - draw.frame] * g;
            }
        }
    }
    return { mix: out, placed };
}

/** `count` draws walking a pool in order, as a sequential layer makes them. */
const walk = (pool, count) => Array.from({ length: count }, (_, i) => pool[i % pool.length]);

const scenarios = [];

const HANDOVER_LAYERS = [
    { volume: 100, pitch: 100, pan: 0, order: 'sequential', pool: [{ type: 'track', name: 'A', tail: 0.02 }, { type: 'track', name: 'B' }] },
    { volume: 100, pitch: 100, pan: 0, order: 'sequential', pool: [
        { type: 'track', name: 'C', tail: 0 }, { type: 'silence', duration: 0.015 }, { type: 'track', name: 'D', tail: 0 }
    ] }
];
const HANDOVER_DRAWS = [
    walk([{ file: 'A', tail: 0.02 }, { file: 'B' }], 12),
    walk([{ file: 'C', tail: 0 }, { silence: 0.015 }, { file: 'D', tail: 0 }], 18)
];
const handoverPalette = () => ({ type: 'palette', duration: 0, fadeIn: 0.01, fadeOut: 0.04, layers: HANDOVER_LAYERS });

async function renderHandovers(env, frames, timing) {
    const runtime = paletteRuntime(env, [handoverPalette()]);
    let start = null;
    const rendered = await drive(env.context, runtime, Object.assign({ frames }, timing, {
        act: (now, rt) => {
            const palette = rt.AudioManager._bgmSequence && rt.AudioManager._bgmSequence.palette;
            if (palette && palette.started && start === null) start = palette.startFrame;
        }
    }));
    const { mix, placed } = mixPalette({ start, fadeIn: 0.01, fadeOut: 0.04, layers: HANDOVER_DRAWS, frames });
    return { rendered, expected: mix, marks: { start, placed, commits: runtime.commits, firstDecode: 0.03 } };
}

scenarios.push({
    name: 'layers start together and every hand-over lands on its frame: by tail, by fade-out, end to end, across a silence',
    frames: 96000,
    async run(env) {
        return renderHandovers(env, this.frames, { updateEvery: 1 / 60 });
    }
});

scenarios.push({
    name: 'a slow, stalling frame loop moves no join',
    frames: 96000,
    async run(env) {
        return renderHandovers(env, this.frames, { updateEvery: 0.05, stall: [0.6, 0.7] });
    }
});

scenarios.push({
    name: 'the palette ends on its frame: every layer fades from it, a tail crossing it keeps its own ramp, nothing starts after it',
    frames: 48000,
    async run(env) {
        const palette = {
            type: 'palette', duration: 0.7, fadeIn: 0, fadeOut: 0.05,
            layers: [
                HANDOVER_LAYERS[0],
                { volume: 100, pitch: 100, pan: 0, pool: [{ type: 'track', name: 'C', tail: 0.12 }] }
            ]
        };
        const runtime = paletteRuntime(env, [palette, { type: 'silence', duration: 0.5 }]);
        let start = null;
        const marks = {};
        const rendered = await drive(env.context, runtime, {
            frames: this.frames,
            act: (now, rt) => {
                const state = rt.AudioManager._bgmSequence;
                if (state && state.palette && state.palette.started && start === null) start = state.palette.startFrame;
                if (state && state.index === 1 && !marks.advancedAt) marks.advancedAt = now;
            }
        });
        const end = start + Math.round(0.7 * RATE);
        const { mix, placed } = mixPalette({
            start, end, fadeOut: 0.05, frames: this.frames,
            layers: [walk([{ file: 'A', tail: 0.02 }, { file: 'B' }], 6), walk([{ file: 'C', tail: 0.12 }], 8)]
        });
        Object.assign(marks, { start, end, placed, commits: runtime.commits });
        return { rendered, expected: mix, marks };
    }
});

scenarios.push({
    name: 'a draw decoded after its frame enters part-way, in its place, and the next one is still on time',
    frames: 72000,
    async run(env) {
        const layers = [HANDOVER_LAYERS[0]];
        const palette = { type: 'palette', duration: 0, fadeIn: 0.01, fadeOut: 0.04, layers };
        // The first B takes half a second to decode, longer than A has left.
        let slow = true;
        const delay = url => {
            if (slow && url.endsWith('/B.ogg')) {
                slow = false;
                return 0.5;
            }
            return 0.03;
        };
        const runtime = paletteRuntime(env, [palette], delay);
        let start = null;
        const rendered = await drive(env.context, runtime, {
            frames: this.frames,
            act: (now, rt) => {
                const state = rt.AudioManager._bgmSequence;
                if (state && state.palette && state.palette.started && start === null) start = state.palette.startFrame;
            }
        });
        const lateB = runtime.commits.find(c => c.name === 'B');
        const enterFrame = Math.round(lateB.at * RATE);
        const { mix, placed } = mixPalette({
            start, fadeIn: 0.01, fadeOut: 0.04, frames: this.frames, layers: [walk([{ file: 'A', tail: 0.02 }, { file: 'B' }], 8)],
            adjust: draw => {
                if (draw.file === 'B' && draw.frame === lateB.frame) draw.enter = enterFrame;
            }
        });
        return { rendered, expected: mix, marks: { start, placed, commits: runtime.commits, lateB, enterFrame } };
    }
});

scenarios.push({
    name: 'Fade Out BGM during a hand-over ramps everything down without cutting a tail or starting the next draw',
    frames: 72000,
    async run(env) {
        const runtime = paletteRuntime(env, [handoverPalette()]);
        let start = null;
        const marks = { fadeAt: null };
        const FADE = 0.1;
        const rendered = await drive(env.context, runtime, {
            frames: this.frames,
            act: (now, rt) => {
                const state = rt.AudioManager._bgmSequence;
                if (state && state.palette && state.palette.started && start === null) start = state.palette.startFrame;
                // Just after layer one's second hand-over: B's tail and A's fade-in are both under way.
                if (start !== null && marks.fadeAt === null && now * RATE >= start + Math.round(0.38 * RATE) + Math.round(0.26 * RATE) + 100) {
                    marks.fadeAt = now;
                    rt.AudioManager.fadeOutBgm(FADE);
                }
                if (marks.fadeAt !== null && !rt.AudioManager._bgmSequence && !marks.stoppedAt) marks.stoppedAt = now;
            }
        });
        const fadeAt = marks.fadeAt;
        const { mix, placed } = mixPalette({
            start, fadeIn: 0.01, fadeOut: 0.04, layers: HANDOVER_DRAWS, frames: this.frames,
            adjust: draw => {
                const startTime = frameTime(draw.frame);
                const releaseTime = frameTime(draw.releaseAt);
                if (startTime > fadeAt) {
                    draw.removed = true;
                } else if (releaseTime > fadeAt) {
                    // Held where it is and ramped to silence: its own fade-in
                    // level at that moment, since its release had not begun.
                    const level = draw.fadeIn > 0 ? Math.min(1, Math.max(0, (fadeAt - startTime) / draw.fadeIn)) : 1;
                    draw.hold = { at: fadeAt, level, span: FADE };
                    draw.cutTime = fadeAt + FADE;
                }
            }
        });
        Object.assign(marks, { start, placed, commits: runtime.commits, fade: FADE });
        return { rendered, expected: mix, marks };
    }
});

/** Largest difference between what was rendered and what was expected, and where. */
function compare(rendered, expected, shift = 0) {
    let worst = 0;
    let at = -1;
    for (let c = 0; c < 2; c++) {
        const got = rendered.getChannelData(c);
        for (let f = 0; f < got.length; f++) {
            const want = f - shift >= 0 && f - shift < expected[c].length ? expected[c][f - shift] : 0;
            const d = Math.abs(got[f] - want);
            if (d > worst) { worst = d; at = f; }
        }
    }
    return { worst, at };
}

module.exports = { RATE, FILES, scenarios, compare, mixPalette, paletteRuntime, drive, library, walk, frameTime, HANDOVER_LAYERS };
