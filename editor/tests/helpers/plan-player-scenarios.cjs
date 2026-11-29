'use strict';
// Scheduled-playback scenarios for WebAudio and the BGM plan player, shared by
// tests/bgm-plan-player.test.cjs (node, over tests/helpers/offline-audio-model.cjs)
// and tests/smoke/plan-player-offline (NW.js, over Chromium's own
// OfflineAudioContext). Each one renders at 48 kHz and returns what was
// rendered beside what the mixing rules say it should be, frame by frame.
//
// Every fixture is synthetic: tones and noise written here, quantised to
// 16 bits as a WAV piece would be. mixPlan() is the reference the plan player
// is held to: the clip-mixing rules, implemented directly and sample by sample.

const RATE = 48000;

/** Deterministic noise, so a run is the same everywhere. */
function random(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** `channels` of tone plus noise, `frames` long, at 16-bit resolution. */
function tone(frames, channels, seed) {
    const next = random(seed);
    return Array.from({ length: channels }, (_, c) => {
        const data = new Float32Array(frames);
        const f1 = 110 * (c + 1) + seed;
        const f2 = 731 + 37 * c + seed;
        for (let i = 0; i < frames; i++) {
            const x = 0.35 * Math.sin((2 * Math.PI * f1 * i) / RATE) + 0.15 * Math.sin((2 * Math.PI * f2 * i) / RATE) + 0.1 * (next() - 0.5);
            data[i] = Math.round(x * 32767) / 32768;
        }
        return data;
    });
}

const SHAPES = {
    sqrt: g => Math.sqrt(g),
    sin: g => 0.5 * (1 + Math.cos(Math.PI * (1 - g))),
    square: g => g * g
};

/** Linear interpolation through [x, y] points, held flat outside them. */
function interp(x, xs, ys) {
    if (x <= xs[0]) return ys[0];
    for (let i = 1; i < xs.length; i++) {
        if (x <= xs[i]) return xs[i] > xs[i - 1] ? ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]) : ys[i];
    }
    return ys[ys.length - 1];
}

/**
 * The plan mixed by its rules, `frames` long, as [left, right]. `pieces` maps
 * a file name to its channels. A clip may carry `enter` (test only): clip
 * frames before it are left silent, which is what entering part-way must
 * reproduce for the frames that are heard.
 */
function mixPlan(plan, pieces, frames) {
    const span = plan.loop ? plan.loop.end : frames;
    const out = [new Float64Array(span), new Float64Array(span)];
    for (const c of plan.clips) {
        const data = pieces[c.file];
        const length = data[0].length;
        const loop = plan.files[c.file].loop;
        let n = Math.min(c.logical + c.tail, span - c.start);
        if (n <= 0 || c.offset >= length) continue;
        if (!loop) n = Math.min(n, length - c.offset);
        const channels = data.length;
        const used = channels === 1 ? 1 : channels - (channels % 2);
        const points = c.gain_points;
        for (let k = c.enter || 0; k < n; k++) {
            let position = c.offset + k;
            if (loop && position >= loop[1]) position = loop[0] + ((position - loop[0]) % (loop[1] - loop[0]));
            let env = 1;
            if (c.fade_in > 0 && k < c.fade_in) env = k / c.fade_in;
            if (c.tail_full > 0 && c.logical < n && c.fade_shape !== 'none' && k >= c.logical) {
                const g = Math.min(1, Math.max(0, 1 - (k - c.logical) / Math.max(1, c.tail_full - 1)));
                env *= SHAPES[c.fade_shape] ? SHAPES[c.fade_shape](g) : g;
            }
            let left = 0;
            let right = 0;
            for (let i = 0; i < used; i++) {
                let gain = (c.gains && Number.isFinite(c.gains[i]) ? c.gains[i] : 1) * c.volume;
                if (points) gain *= interp(k, points.map(p => p[0] * plan.rate), points.map(p => p[1][i]));
                const value = data[i][position] * gain;
                if (channels === 1) { left += value; right += value; } else if (i % 2 === 0) left += value; else right += value;
            }
            out[0][c.start + k] += left * env;
            out[1][c.start + k] += right * env;
        }
    }
    if (!plan.loop || frames <= span) return out.map(channel => channel.slice(0, frames));
    const start = plan.loop.start;
    return out.map(channel => {
        const long = new Float64Array(frames);
        long.set(channel);
        for (let f = span; f < frames; f++) long[f] = channel[start + ((f - span) % (span - start))];
        return long;
    });
}

/** A clip as the lab writes one, with defaults for what a test leaves out. */
function clip(fields) {
    return Object.assign({ offset: 0, tail: 0, tail_full: 0, fade_in: 0, gains: [1, 1], volume: 1, fade_shape: 'linear', gain_points: null }, fields);
}

/**
 * The runtime's WebAudio and AudioManager, built from their source over
 * `context`, with every audio file read from `fixtures` (url -> channels)
 * instead of the disk. Nothing global is touched: timers are recorded, not run
 * (each with the context time it was set at; clearTimeout marks it cleared).
 * options.globals replaces any of the globals below; options.decodeDelay (or a
 * function of the url giving one) makes a file decode that many context
 * seconds after it was asked for, once the caller runs loads.due(now), instead
 * of at once.
 */
function buildRuntime(sources, context, fixtures = {}, options = {}) {
    const timers = [];
    const globals = {
        Utils: { encodeURI: s => s, hasEncryptedAudio: () => false, isLocal: () => true, canPlayOgg: () => true },
        Graphics: { frameCount: 0 },
        console,
        setTimeout: (fn, ms) => timers.push({ fn, ms, at: context.currentTime, id: timers.length + 1 }),
        clearTimeout: id => { const timer = timers[id - 1]; if (timer) timer.cleared = true; },
        setInterval: undefined,
        clearInterval: () => {},
        XMLHttpRequest: undefined,
        VorbisDecoder: undefined,
        $gameMap: undefined,
        $dataMap: null,
        $dataSystem: null,
        $gameTroop: undefined
    };
    Object.assign(globals, options.globals || {});
    const names = Object.keys(globals);
    // eslint-disable-next-line no-new-func
    const factory = new Function(...names, sources.webAudio + '\n' + sources.audioManager + '\nreturn { WebAudio: WebAudio, AudioManager: AudioManager };');
    const { WebAudio, AudioManager } = factory(...names.map(name => globals[name]));
    WebAudio._context = context;
    WebAudio._masterVolume = 1;
    WebAudio._masterGainNode = context.createGain();
    WebAudio._masterGainNode.connect(context.destination);
    const pending = [];
    const loads = {
        pending,
        /** Decodes every file whose delay is up, and runs its load listeners as _onDecode would. */
        due(now) {
            for (let i = 0; i < pending.length; i++) {
                const load = pending[i];
                if (load.at > now) continue;
                pending.splice(i--, 1);
                if (load.generation !== load.audio._loadGeneration) continue;
                fill(load.audio, context, load.data);
                load.audio._onLoad();
            }
        }
    };
    WebAudio.prototype._startLoading = function() {
        const data = fixtures[this._url];
        if (!data) {
            this._isError = true;
            return;
        }
        const delay = typeof options.decodeDelay === 'function' ? options.decodeDelay(this._url) : options.decodeDelay;
        if (delay > 0) {
            pending.push({ audio: this, data, at: context.currentTime + delay, generation: this._loadGeneration });
            return;
        }
        fill(this, context, data);
    };
    const decoded = (data, chunks) => {
        const audio = Object.create(WebAudio.prototype);
        audio.clear();
        fill(audio, context, data, chunks);
        return audio;
    };
    return { WebAudio, AudioManager, timers, decoded, loads };
}

/** Puts decoded audio into a WebAudio, split into chunks of the given lengths. */
function fill(audio, context, data, chunks) {
    const lengths = chunks || [data[0].length];
    audio._buffers = [];
    audio._totalTime = 0;
    let at = 0;
    for (const length of lengths) {
        const buffer = context.createBuffer(data.length, length, context.sampleRate);
        for (let c = 0; c < data.length; c++) buffer.copyToChannel(data[c].subarray(at, at + length), c);
        audio._buffers.push(buffer);
        audio._totalTime += buffer.duration;
        at += length;
    }
    audio._isLoaded = true;
    audio._loadedSize = 1;
    audio._decodedSize = 1;
    audio._updateLoopTimes();
}

const silent = frames => [new Float64Array(frames), new Float64Array(frames)];

/** Adds `mix` into `into` from frame `at`. */
function place(into, mix, at) {
    for (let c = 0; c < 2; c++) {
        for (let f = 0; f < mix[c].length && at + f < into[c].length; f++) into[c][at + f] += mix[c][f];
    }
}

/** The spec a plan clip becomes, as the plan player builds it. */
function clipSpec(plan, c, destination, clock, start, enter) {
    const info = plan.files[c.file];
    return {
        destination, clock, rate: plan.rate, start, enter: enter || 0,
        cut: Math.min(c.logical + c.tail, Infinity), offset: c.offset, loop: info.loop || null, frames: info.frames,
        fadeIn: c.fade_in, logical: c.logical, tailFull: c.tail_full, shape: c.fade_shape,
        gains: c.gains, volume: c.volume, gainPoints: c.gain_points
    };
}

const scenarios = [];

scenarios.push({
    name: 'a voice starts on its frame and reads straight across chunk edges, a loop and pitch',
    frames: 8000,
    async run({ context, sources }) {
        const { WebAudio, decoded } = buildRuntime(sources, context);
        const data = tone(3000, 2, 3);
        const chunked = decoded(data, [1000, 700, 1300]);
        const whole = decoded(data);
        const at = frame => WebAudio.frameTime(frame, RATE);
        const destination = context.destination;
        const expected = silent(this.frames);
        const expect = (outFrame, count, position) => {
            for (let k = 0; k < count; k++) {
                for (let c = 0; c < 2; c++) expected[c][outFrame + k] += data[c][position(k)];
            }
        };
        chunked.scheduleVoice({ destination, when: at(500), offset: 900 / RATE, until: at(2000) });
        expect(500, 1500, k => 900 + k);
        chunked.scheduleVoice({ destination, when: at(2300), offset: 2800 / RATE });
        expect(2300, 200, k => 2800 + k);
        chunked.scheduleVoice({ destination, when: at(2700), offset: 1000 / RATE, until: at(4700), loopStart: 1200 / RATE, loopEnd: 2100 / RATE });
        expect(2700, 2000, k => (1000 + k < 2100 ? 1000 + k : 1200 + ((1000 + k - 1200) % 900)));
        chunked.scheduleVoice({ destination, when: at(5000), offset: 800 / RATE, until: at(5500), pitch: 2 });
        expect(5000, 500, k => 800 + 2 * k);
        whole.scheduleVoice({ destination, when: at(6000), offset: 100 / RATE, until: at(6400), pitch: 2 });
        expect(6000, 400, k => 100 + 2 * k);
        whole.scheduleVoice({ destination, when: at(6600), offset: 2500 / RATE, until: at(7900), loopStart: 1000 / RATE, loopEnd: 2999 / RATE });
        expect(6600, 1300, k => (2500 + k < 2999 ? 2500 + k : 1000 + ((2500 + k - 1000) % 1999)));
        return { rendered: await context.startRendering(), expected };
    }
});

const ENVELOPE_PLAN = {
    rate: RATE,
    loop: null,
    files: {
        noise: { path: 'noise.wav', frames: 4000, channels: 2, rate: RATE, loop: null }
    },
    clips: [
        clip({ file: 'noise', start: 0, offset: 0, logical: 900, tail: 500, tail_full: 800, fade_in: 300, gains: [0.5, 0.8], volume: 0.9 }),
        clip({ file: 'noise', start: 1500, offset: 1000, logical: 200, tail: 400, tail_full: 400, fade_in: 600 }),
        clip({ file: 'noise', start: 2200, offset: 2000, logical: 100, tail: 300, tail_full: 300, fade_shape: 'sqrt' }),
        clip({ file: 'noise', start: 2700, offset: 500, logical: 50, tail: 200, tail_full: 250, fade_shape: 'sin' }),
        clip({ file: 'noise', start: 3100, offset: 3000, logical: 80, tail: 300, tail_full: 300, fade_shape: 'square' }),
        clip({ file: 'noise', start: 3500, offset: 3500, logical: 100, tail: 100, tail_full: 100, fade_shape: 'none' }),
        clip({ file: 'noise', start: 3800, offset: 3900, logical: 400, tail: 0 })
    ]
};

scenarios.push({
    name: 'a clip envelope lands frame for frame: fade-in, tails cut short, overlapping, curved and none',
    frames: 5000,
    async run({ context, sources }) {
        const { WebAudio, decoded } = buildRuntime(sources, context);
        const data = tone(4000, 2, 11);
        const audio = decoded(data);
        const epoch = 480;
        const clock = WebAudio.frameClock(epoch, RATE);
        for (const c of ENVELOPE_PLAN.clips) audio.scheduleClip(clipSpec(ENVELOPE_PLAN, c, context.destination, clock, c.start));
        const expected = silent(this.frames);
        place(expected, mixPlan(ENVELOPE_PLAN, { noise: data }, this.frames - epoch), epoch);
        return { rendered: await context.startRendering(), expected };
    }
});

scenarios.push({
    name: 'a clip entered part-way carries on its source, fade-in, tail and gain points from that frame',
    frames: 9000,
    async run({ context, sources }) {
        const { WebAudio, decoded } = buildRuntime(sources, context);
        const data = tone(4000, 2, 17);
        const audio = decoded(data);
        const plan = {
            rate: RATE,
            loop: null,
            files: { noise: { path: 'noise.wav', frames: 4000, channels: 2, rate: RATE, loop: [1000, 3000] } },
            clips: [
                clip({ file: 'noise', start: 0, offset: 0, logical: 900, tail: 700, tail_full: 800, fade_in: 600, gains: [0.7, 1], enter: 250 }),
                clip({ file: 'noise', start: 2000, offset: 100, logical: 600, tail: 900, tail_full: 900, enter: 1000 }),
                clip({ file: 'noise', start: 4000, offset: 2500, logical: 3000, tail: 500, tail_full: 600, enter: 1700 }),
                clip({ file: 'noise', start: 6000, offset: 0, logical: 2500, tail: 0, enter: 777,
                    gain_points: [[0.01, [1, 0.25]], [0.03, [0.2, 1]], [0.04, [0.6, 0.6]]] })
            ]
        };
        const epoch = 256;
        const clock = WebAudio.frameClock(epoch, RATE);
        for (const c of plan.clips) audio.scheduleClip(clipSpec(plan, c, context.destination, clock, c.start, c.enter));
        const expected = silent(this.frames);
        place(expected, mixPlan(plan, { noise: data }, this.frames - epoch), epoch);
        return { rendered: await context.startRendering(), expected };
    }
});

scenarios.push({
    name: 'a looping file wraps at its loop points, and several channels fold to stereo',
    frames: 9000,
    async run({ context, sources }) {
        const { WebAudio, decoded } = buildRuntime(sources, context);
        const pieces = { looped: tone(2000, 2, 23), six: tone(1500, 6, 29), mono: tone(1000, 1, 31), three: tone(1000, 3, 37) };
        const plan = {
            rate: RATE,
            loop: null,
            files: {
                looped: { path: 'looped.wav', frames: 2000, channels: 2, rate: RATE, loop: [500, 1500] },
                six: { path: 'six.wav', frames: 1500, channels: 6, rate: RATE, loop: null },
                mono: { path: 'mono.wav', frames: 1000, channels: 1, rate: RATE, loop: null },
                three: { path: 'three.wav', frames: 1000, channels: 3, rate: RATE, loop: null }
            },
            clips: [
                clip({ file: 'looped', start: 0, offset: 1200, logical: 2600, tail: 400, tail_full: 400 }),
                clip({ file: 'looped', start: 3100, offset: 1900, logical: 1500, tail: 0 }),
                clip({ file: 'six', start: 4700, offset: 0, logical: 1400, tail: 100, tail_full: 100, gains: [1, 0.9, 0.8, 0.7, 0.6, 0.5], volume: 0.8,
                    gain_points: [[0, [1, 1, 0, 0, 0.5, 0.5]], [0.01, [0, 0, 1, 1, 0.5, 0.5]], [0.02, [0.3, 0.3, 0.3, 0.3, 1, 1]]] }),
                clip({ file: 'mono', start: 6300, offset: 0, logical: 1000, tail: 0, volume: 0.6 }),
                clip({ file: 'three', start: 7500, offset: 0, logical: 1000, tail: 0, gains: [1, 0.5, 1] })
            ]
        };
        const epoch = 384;
        const clock = WebAudio.frameClock(epoch, RATE);
        for (const c of plan.clips) decoded(pieces[c.file]).scheduleClip(clipSpec(plan, c, context.destination, clock, c.start));
        const expected = silent(this.frames);
        place(expected, mixPlan(plan, pieces, this.frames - epoch), epoch);
        return { rendered: await context.startRendering(), expected };
    }
});

/** A looping plan: tails cross loop.start and loop.end, and one long clip loops natively right through. */
const LOOP_PLAN = {
    format: 'reactor/music-plan',
    version: 1,
    rate: RATE,
    length: 7000,
    loop: { start: 2000, end: 7000 },
    files: {
        line: { path: 'pieces/line.wav', frames: 6000, channels: 2, rate: RATE, loop: null },
        bed: { path: 'pieces/bed.wav', frames: 3000, channels: 2, rate: RATE, loop: [1000, 3000] }
    },
    clips: [
        clip({ file: 'line', start: 0, offset: 0, logical: 2500, tail: 1000, tail_full: 1000, fade_in: 200 }),
        clip({ file: 'line', start: 3000, offset: 1000, logical: 3500, tail: 800, tail_full: 800 }),
        clip({ file: 'bed', start: 500, offset: 0, logical: 20000, tail: 0, gains: [0.5, 0.5] }),
        clip({ file: 'line', start: 6500, offset: 0, logical: 400, tail: 500, tail_full: 600, volume: 0.7 })
    ]
};
const LOOP_PIECES = { line: tone(6000, 2, 41), bed: tone(3000, 2, 43) };
const loopFixtures = () => ({ 'audio/test/pieces/line.wav': LOOP_PIECES.line, 'audio/test/pieces/bed.wav': LOOP_PIECES.bed });

/** Renders LOOP_PLAN through the plan player; `step` drives it in small steps through suspend(). */
async function renderLoopPlan({ context, sources }, frames, step) {
    const { AudioManager } = buildRuntime(sources, context, loopFixtures());
    const lookahead = step ? step.lookahead : frames / RATE;
    AudioManager.BGM_PLAN_LOOKAHEAD = lookahead;
    AudioManager.playBgmPlan('test', { data: JSON.parse(JSON.stringify(LOOP_PLAN)) });
    const epoch = AudioManager._bgmPlan.epochFrame;
    if (step) {
        for (let t = step.every; t < frames / RATE; t += step.every) {
            context.suspend(t).then(() => {
                AudioManager.updateBgmPlan();
                context.resume();
            });
        }
    }
    const rendered = await context.startRendering();
    const expected = silent(frames);
    place(expected, mixPlan(LOOP_PLAN, LOOP_PIECES, frames - epoch), epoch);
    return { rendered, expected, epoch, AudioManager };
}

scenarios.push({
    name: 'a plan plays to loop.end, then replays its window with tails crossing both edges',
    frames: 4800 + 7000 + 3 * 5000,
    async run(env) {
        return renderLoopPlan(env, this.frames, null);
    }
});

scenarios.push({
    name: 'scheduling a looping plan a little at a time gives the same output as all at once',
    frames: 4800 + 7000 + 3 * 5000,
    async run(env) {
        return renderLoopPlan(env, this.frames, { lookahead: 0.05, every: 0.02 });
    }
});

const LINE_PLAN = {
    version: 1,
    rate: RATE,
    length: 9000,
    loop: null,
    files: { line: { path: 'line.wav', frames: 6000, channels: 2, rate: RATE, loop: null } },
    clips: [
        clip({ file: 'line', start: 0, offset: 0, logical: 3000, tail: 600, tail_full: 600 }),
        clip({ file: 'line', start: 2800, offset: 2000, logical: 4000, tail: 2000, tail_full: 2400 }),
        clip({ file: 'line', start: 6000, offset: 0, logical: 3000, tail: 0 })
    ]
};
const LINE_PIECES = { line: tone(6000, 2, 47) };

scenarios.push({
    name: 'a fade-out mid-plan ramps the plan to silence and then stops it',
    frames: 4800 + 9000,
    async run({ context, sources }) {
        const { AudioManager } = buildRuntime(sources, context, { 'audio/line/line.wav': LINE_PIECES.line });
        AudioManager.BGM_PLAN_LOOKAHEAD = 0.05;
        AudioManager.playBgmPlan('line', { data: LINE_PLAN });
        const epoch = AudioManager._bgmPlan.epochFrame;
        const marks = {};
        for (let t = 0.02; t < this.frames / RATE; t += 0.02) {
            context.suspend(t).then(() => {
                if (!marks.fadeFrame && context.currentTime >= 0.16) {
                    marks.fadeFrame = Math.round(context.currentTime * RATE);
                    AudioManager.fadeOutBgm(0.05);
                    marks.saved = AudioManager.saveBgm();
                }
                AudioManager.updateBgmPlan();
                if (marks.fadeFrame && !marks.stoppedAt && !AudioManager._bgmPlan) marks.stoppedAt = context.currentTime;
                context.resume();
            });
        }
        const rendered = await context.startRendering();
        const expected = silent(this.frames);
        place(expected, mixPlan(LINE_PLAN, LINE_PIECES, this.frames - epoch), epoch);
        const fadeFrames = 0.05 * RATE;
        for (let f = marks.fadeFrame; f < this.frames; f++) {
            const g = Math.max(0, 1 - (f - marks.fadeFrame) / fadeFrames);
            expected[0][f] *= g;
            expected[1][f] *= g;
        }
        return { rendered, expected, marks };
    }
});

scenarios.push({
    name: 'a plan without a loop ends by itself at its length',
    frames: 4800 + 9000 + 1200,
    async run({ context, sources }) {
        const { AudioManager } = buildRuntime(sources, context, { 'audio/line/line.wav': LINE_PIECES.line });
        AudioManager.BGM_PLAN_LOOKAHEAD = 0.05;
        const marks = {};
        AudioManager.playBgmPlan('line', { data: LINE_PLAN });
        const epoch = AudioManager._bgmPlan.epochFrame;
        for (let t = 0.02; t < this.frames / RATE; t += 0.02) {
            context.suspend(t).then(() => {
                AudioManager.updateBgmPlan();
                if (!marks.endedAt && !AudioManager._bgmPlan) marks.endedAt = context.currentTime;
                context.resume();
            });
        }
        const rendered = await context.startRendering();
        const expected = silent(this.frames);
        place(expected, mixPlan(LINE_PLAN, LINE_PIECES, 9000), epoch);
        marks.planEnd = (epoch + 9000) / RATE;
        return { rendered, expected, marks };
    }
});

scenarios.push({
    name: 'stopBgm part-way through cuts the plan at the next render quantum',
    frames: 4800 + 9000,
    async run({ context, sources }) {
        const { AudioManager } = buildRuntime(sources, context, { 'audio/line/line.wav': LINE_PIECES.line });
        AudioManager.BGM_PLAN_LOOKAHEAD = 0.05;
        AudioManager.playBgmPlan('line', { data: LINE_PLAN });
        const epoch = AudioManager._bgmPlan.epochFrame;
        const marks = {};
        for (let t = 0.02; t < this.frames / RATE; t += 0.02) {
            context.suspend(t).then(() => {
                if (!marks.stopFrame && context.currentTime >= 0.18) {
                    marks.stopFrame = Math.round(context.currentTime * RATE);
                    AudioManager.stopBgm();
                }
                AudioManager.updateBgmPlan();
                context.resume();
            });
        }
        const rendered = await context.startRendering();
        const expected = silent(this.frames);
        place(expected, mixPlan(LINE_PLAN, LINE_PIECES, 9000), epoch);
        for (let f = marks.stopFrame; f < this.frames; f++) { expected[0][f] = 0; expected[1][f] = 0; }
        return { rendered, expected, marks };
    }
});

scenarios.push({
    name: 'playAt and stopAt play one object on the clock through its own volume, fade and pan',
    frames: 5000,
    async run({ context, sources }) {
        const { WebAudio, decoded } = buildRuntime(sources, context);
        const data = tone(3000, 2, 53);
        const at = frame => WebAudio.frameTime(frame, RATE);
        const first = decoded(data);
        first.volume = 0.5;
        first.playAt(at(1000), 200 / RATE, { duration: 1000 / RATE });
        const second = decoded(data);
        second.playAt(at(2500), 0, { loop: { start: 1000 / RATE, end: 1600 / RATE } });
        second.stopAt(at(4300));
        const expected = silent(this.frames);
        for (let k = 0; k < 1000; k++) for (let c = 0; c < 2; c++) expected[c][1000 + k] += 0.5 * data[c][200 + k];
        for (let k = 0; k < 1800; k++) {
            const p = k < 1600 ? k : 1000 + ((k - 1000) % 600);
            for (let c = 0; c < 2; c++) expected[c][2500 + k] += data[c][p];
        }
        return { rendered: await context.startRendering(), expected };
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

module.exports = { RATE, scenarios, compare, mixPlan, tone, clip, buildRuntime, silent, LOOP_PLAN, LINE_PLAN };
