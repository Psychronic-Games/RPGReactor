/**
 * Forge › Music Generator › Mix & Effects DSP (`window.RRMusicDSP`).
 *
 * Non-destructive mastering and creative effects for generated music:
 * - Live real-time Web Audio graph while auditioning (zero-click parameter updates).
 * - Matching OfflineAudioContext renderer for Save to Project, Save As, and Save Music,
 *   preserving seamless loop boundaries (including reverb/filter tail pre-roll).
 */
(function (root) {
    'use strict';

    const DEFAULTS = Object.freeze({
        volume: 0,       // dB (-18..+12)
        normalize: false,// auto-level to consistent RPG BGM loudness (-14 dBFS RMS)
        speed: 1,        // tape speed / pitch multiplier (0.65..1.40)
        bass: 0,         // low-shelf at 160 Hz, dB (-12..+12)
        mid: 0,          // peaking at 1200 Hz, dB (-12..+12)
        treble: 0,       // high-shelf at 5000 Hz, dB (-12..+12)
        lowpass: 0,      // muffle % (0 = 20 kHz bypass .. 100 = 350 Hz)
        highpass: 0,     // thin % (0 = 20 Hz bypass .. 100 = 1400 Hz)
        reverb: 0,       // wet mix % (0..100)
        reverbSize: 45,  // room decay % (0..100 -> 0.6..4.2 s)
        width: 100,      // stereo width % (0 = mono, 100 = normal, 200 = wide)
        fadeIn: 0,       // seconds (0..8)
        fadeOut: 0       // seconds (0..8, applied when not looping)
    });

    const RANGES = Object.freeze({
        volume:     [-18, 12, 0.5],
        speed:      [0.65, 1.40, 0.01],
        bass:       [-12, 12, 0.5],
        mid:        [-12, 12, 0.5],
        treble:     [-12, 12, 0.5],
        lowpass:    [0, 100, 1],
        highpass:   [0, 100, 1],
        reverb:     [0, 100, 1],
        reverbSize: [0, 100, 1],
        width:      [0, 200, 5],
        fadeIn:     [0, 8, 0.2],
        fadeOut:    [0, 8, 0.2]
    });

    const PRESETS = [
        { id: 'original',   name: 'Original',            mix: {} },
        { id: 'balanced',   name: 'Game BGM Level',      mix: { normalize: true } },
        { id: 'warm',       name: 'Warm & Full',         mix: { bass: 2.5, mid: -1, treble: -1.5, reverb: 12, reverbSize: 30, width: 108 } },
        { id: 'bright',     name: 'Bright & Punchy',     mix: { bass: 1.5, mid: 1, treble: 3, width: 112 } },
        { id: 'underwater', name: 'Underwater / Muffled',mix: { lowpass: 72, bass: 1.5, reverb: 30, reverbSize: 60, width: 115 } },
        { id: 'distant',    name: 'Behind a Door',       mix: { lowpass: 76, highpass: 24, volume: -4, reverb: 22, reverbSize: 45, width: 45 } },
        { id: 'radio',      name: 'Retro Radio',         mix: { highpass: 70, lowpass: 54, mid: 3.5, width: 0 } },
        { id: 'cavern',     name: 'Cavern Reverb',       mix: { reverb: 45, reverbSize: 80, bass: 1, lowpass: 15, width: 125 } },
        { id: 'dreamy',     name: 'Slowed & Dreamy',     mix: { speed: 0.86, lowpass: 20, reverb: 35, reverbSize: 70, width: 115 } },
        { id: 'urgent',     name: 'Urgent / Frantic',    mix: { speed: 1.12, bass: 1, treble: 1.5, width: 108 } }
    ];

    function clamp(v, lo, hi, step, def) {
        const n = Number(v);
        if (!Number.isFinite(n)) return def;
        const c = Math.min(hi, Math.max(lo, n));
        return Math.round(c / step) * step;
    }

    function clean(raw) {
        const s = raw && typeof raw === 'object' ? raw : {};
        const out = { normalize: s.normalize === true };
        for (const [key, [lo, hi, step]] of Object.entries(RANGES)) {
            out[key] = Number(clamp(s[key] !== undefined ? s[key] : DEFAULTS[key], lo, hi, step, DEFAULTS[key]).toFixed(4));
        }
        return out;
    }

    /** True when every setting is at its neutral default (export can bypass DSP entirely). */
    function isNeutral(raw, loops = false) {
        const m = clean(raw);
        if (m.normalize) return false;
        if (m.volume !== 0 || m.speed !== 1 || m.bass !== 0 || m.mid !== 0 || m.treble !== 0) return false;
        if (m.lowpass !== 0 || m.highpass !== 0 || m.reverb !== 0 || m.width !== 100) return false;
        if (m.fadeIn > 0) return false;
        if (!loops && m.fadeOut > 0) return false;
        return true;
    }

    /** Match a mix object to a built-in preset id, or 'custom'. */
    function matchPreset(raw) {
        const m = clean(raw);
        for (const p of PRESETS) {
            const pm = clean(p.mix);
            let same = true;
            for (const key of Object.keys(DEFAULTS)) {
                if (key === 'reverbSize' && m.reverb === 0 && pm.reverb === 0) continue;
                if (Math.abs((m[key] === true ? 1 : m[key] === false ? 0 : m[key]) - (pm[key] === true ? 1 : pm[key] === false ? 0 : pm[key])) > 1e-3) {
                    same = false; break;
                }
            }
            if (same) return p.id;
        }
        return 'custom';
    }

    const dbToGain = db => Math.pow(10, db / 20);
    const lowpassHz = pct => (pct <= 0 ? 20000 : Math.round(20000 * Math.pow(350 / 20000, Math.min(100, Math.max(0, pct)) / 100)));
    const highpassHz = pct => (pct <= 0 ? 20 : Math.round(20 * Math.pow(1400 / 20, Math.min(100, Math.max(0, pct)) / 100)));
    const semitonesForSpeed = speed => 12 * Math.log2(Math.max(0.1, speed || 1));

    /**
     * Compute auto-level multiplier for consistent RPG BGM loudness (~ -14 dBFS RMS),
     * capped so transient peaks are not over-compressed.
     */
    function autoLevelGain(buffer) {
        if (!buffer || !buffer.length || !buffer.numberOfChannels) return 1;
        let sumSq = 0, count = 0, peak = 0;
        const stride = buffer.length > 48000 ? 4 : 1;
        for (let c = 0; c < buffer.numberOfChannels; c++) {
            const ch = buffer.getChannelData(c);
            for (let i = 0; i < ch.length; i += stride) {
                const v = ch[i], a = v < 0 ? -v : v;
                if (a > peak) peak = a;
                sumSq += v * v;
                count++;
            }
        }
        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        if (rms < 1e-6 || peak < 1e-6) return 1;
        const targetRms = 0.1995; // -14 dBFS
        let gain = targetRms / rms;
        const peakCap = 1.15 / peak; // soft limiter handles brief peaks above 0.95
        gain = Math.min(gain, peakCap);
        return Math.min(4.0, Math.max(0.25, gain));
    }

    // Procedural stereo reverb impulse response cache keyed by sampleRate + quantized size.
    const irCache = new Map();
    function makeReverbIR(ctx, sizePct) {
        const rate = ctx.sampleRate || 44100;
        const q = Math.round(Math.min(100, Math.max(0, sizePct)) / 5) * 5;
        const cacheKey = `${rate}:${q}`;
        if (irCache.has(cacheKey)) return irCache.get(cacheKey);
        const seconds = 0.6 + (q / 100) * 3.2;
        const len = Math.max(1, Math.round(rate * seconds));
        const ir = ctx.createBuffer(2, len, rate);
        // Deterministic Mulberry32 PRNG so live preview and export match identically.
        let seed = 0x9e3779b9 ^ (q * 2654435761);
        const rand = () => {
            seed = (seed + 0x6d2b79f5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
        };
        const preDelay = Math.min(Math.floor(len * 0.1), Math.round(rate * (0.010 + (q / 100) * 0.018)));
        const attack = Math.min(len - preDelay, Math.round(rate * 0.025));
        // One-pole high-pass (~120 Hz) coefficient to keep reverb tail free of muddy sub-rumble.
        const hpAlpha = Math.exp(-2 * Math.PI * 120 / rate);
        for (let c = 0; c < 2; c++) {
            const dst = ir.getChannelData(c);
            let lp1 = 0, lp2 = 0, hpPrevX = 0, hpPrevY = 0;
            let chEnergy = 0;
            for (let i = preDelay; i < len; i++) {
                const rel = i - preDelay;
                const t = rel / Math.max(1, len - preDelay);
                // Smooth exponential room decay (-60 dB by the end of the tail) with soft onset ramp.
                const env = Math.exp(-6.9 * t) * (rel < attack ? rel / Math.max(1, attack) : 1);
                // Progressive 2-pole air absorption: highs roll off smoothly into a warm velvet tail (no hiss/static).
                const cutoff = 5200 * Math.pow(0.14, t);
                const lpAlpha = Math.exp(-2 * Math.PI * cutoff / rate);
                const noise = rand();
                lp1 = lp1 * lpAlpha + noise * (1 - lpAlpha);
                lp2 = lp2 * lpAlpha + lp1 * (1 - lpAlpha);
                const hp = hpAlpha * (hpPrevY + lp2 - hpPrevX);
                hpPrevX = lp2; hpPrevY = hp;
                const v = hp * env;
                dst[i] = v;
                chEnergy += v * v;
            }
            // True L2 energy normalization: convolution of unit-RMS audio with h[n] has RMS = sqrt(sum(h[n]^2)).
            // Target 0.58 RMS so even 100% wet reverb never boosts loudness or clips.
            const scale = chEnergy > 0 ? 0.58 / Math.sqrt(chEnergy) : 0;
            for (let i = preDelay; i < len; i++) dst[i] *= scale;
        }
        if (irCache.size > 32) irCache.clear();
        irCache.set(cacheKey, ir);
        return ir;
    }

    /**
     * Build the Web Audio mastering & effects chain on `ctx` (real-time AudioContext or OfflineAudioContext).
     * Returns `{ input, output, update(nextMix, nextAutoGain), dispose() }`.
     */
    function createLiveGraph(ctx, rawMix, autoGain = 1) {
        const m = clean(rawMix);
        // Input gain forces explicit stereo so Mid/Side stereo width works cleanly for both mono & stereo sources.
        const input = ctx.createGain();
        input.channelCount = 2;
        input.channelCountMode = 'explicit';
        input.channelInterpretation = 'speakers';

        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.Q.value = 0.707;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.707;
        const bass = ctx.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 160;
        const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1200; mid.Q.value = 0.9;
        const treble = ctx.createBiquadFilter(); treble.type = 'highshelf'; treble.frequency.value = 5000;

        // Mid/Side Stereo Width matrix: L' = same*L + cross*R, R' = cross*L + same*R.
        const splitter = ctx.createChannelSplitter(2);
        const merger = ctx.createChannelMerger(2);
        const gLL = ctx.createGain(), gRL = ctx.createGain(), gLR = ctx.createGain(), gRR = ctx.createGain();

        // Reverb wet/dry parallel bus.
        const dry = ctx.createGain();
        const wet = ctx.createGain();
        const convolver = ctx.createConvolver();
        convolver.normalize = false;
        let lastSizeQ = -1;

        const master = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -0.3;
        limiter.knee.value = 1.0;
        limiter.ratio.value = 20.0;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.08;

        // Wire main serial EQ -> M/S width -> dry/wet reverb -> master -> safety limiter.
        input.connect(hp);
        hp.connect(lp);
        lp.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(splitter);
        splitter.connect(gLL, 0); gLL.connect(merger, 0, 0);
        splitter.connect(gRL, 1); gRL.connect(merger, 0, 0);
        splitter.connect(gLR, 0); gLR.connect(merger, 0, 1);
        splitter.connect(gRR, 1); gRR.connect(merger, 0, 1);

        merger.connect(dry); dry.connect(master);
        merger.connect(convolver); convolver.connect(wet); wet.connect(master);
        master.connect(limiter);

        const isOffline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
        const set = (param, val) => {
            if (isOffline) param.value = val;
            else param.setTargetAtTime(val, ctx.currentTime, 0.015);
        };

        const update = (nextRaw, nextAuto = 1) => {
            const nm = clean(nextRaw);
            const ag = nm.normalize && Number.isFinite(nextAuto) && nextAuto > 0 ? nextAuto : 1;
            set(input.gain, ag);
            set(hp.frequency, highpassHz(nm.highpass));
            set(lp.frequency, lowpassHz(nm.lowpass));
            set(bass.gain, nm.bass);
            set(mid.gain, nm.mid);
            set(treble.gain, nm.treble);
            const w = nm.width / 100;
            const same = 0.5 * (1 + w), cross = 0.5 * (1 - w);
            set(gLL.gain, same); set(gRR.gain, same);
            set(gRL.gain, cross); set(gLR.gain, cross);

            const wetAmt = nm.reverb / 100;
            const sizeQ = Math.round(nm.reverbSize / 5) * 5;
            if (wetAmt > 0 && sizeQ !== lastSizeQ) {
                convolver.buffer = makeReverbIR(ctx, sizeQ);
                lastSizeQ = sizeQ;
            } else if (lastSizeQ < 0) {
                // Keep a tiny silent buffer attached until reverb is enabled so ConvolverNode never warns.
                convolver.buffer = ctx.createBuffer(2, 2, ctx.sampleRate || 44100);
                lastSizeQ = -2;
            }
            set(dry.gain, 1 - wetAmt * 0.65);
            set(wet.gain, wetAmt * 0.9);
            set(master.gain, dbToGain(nm.volume));
        };

        update(m, autoGain);

        const dispose = () => {
            for (const n of [input, hp, lp, bass, mid, treble, splitter, gLL, gRL, gLR, gRR, merger, dry, convolver, wet, master, limiter]) {
                try { n.disconnect(); } catch (_) {}
            }
        };

        return { input, output: limiter, update, dispose };
    }

    /** Apply smooth cosine fade-in / fade-out and soft peak protection in-place on an AudioBuffer. */
    function applyFadesAndSoftClip(buffer, fadeInSec, fadeOutSec, loops) {
        const rate = buffer.sampleRate, len = buffer.length;
        const inSamples = Math.min(Math.floor(len * 0.45), Math.max(0, Math.round((fadeInSec || 0) * rate)));
        const outSamples = !loops ? Math.min(Math.floor(len * 0.45), Math.max(0, Math.round((fadeOutSec || 0) * rate))) : 0;
        for (let c = 0; c < buffer.numberOfChannels; c++) {
            const ch = buffer.getChannelData(c);
            if (inSamples > 1) {
                for (let i = 0; i < inSamples; i++) ch[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / inSamples);
            }
            if (outSamples > 1) {
                const start = len - outSamples;
                for (let i = 0; i < outSamples; i++) ch[start + i] *= 0.5 + 0.5 * Math.cos(Math.PI * i / outSamples);
            }
            // Transparent soft limiter above 0.96 so exported files never hard-clip.
            for (let i = 0; i < len; i++) {
                const v = ch[i], a = v < 0 ? -v : v;
                if (a > 0.96) ch[i] = Math.sign(v) * (0.96 + 0.03 * Math.tanh((a - 0.96) / 0.03));
            }
        }
        return buffer;
    }

    /**
     * Render a looped/finished track object `{ buffer, start, end, loops, startSample, endSample, found }`
     * through `mix` via OfflineAudioContext, scaling loop points for speed and pre-rolling reverb/filter
     * tails so seamless loops remain seamless after processing.
     */
    async function render(looped, rawMix) {
        if (!looped || !looped.buffer) return looped;
        const m = clean(rawMix);
        if (isNeutral(m, !!looped.loops)) return looped;
        const src = looped.buffer, rate = src.sampleRate;
        const speed = m.speed;
        const startSample = looped.startSample !== undefined ? looped.startSample : Math.round((looped.start || 0) * rate);
        const endSample = looped.endSample !== undefined ? looped.endSample : Math.round((looped.end || src.duration) * rate);
        const outLen = Math.max(1, Math.round(src.length / speed));
        const outStart = Math.min(outLen - 1, Math.max(0, Math.round(startSample / speed)));
        const outEnd = Math.min(outLen, Math.max(outStart + 1, Math.round(endSample / speed)));
        const autoGain = m.normalize ? autoLevelGain(src) : 1;

        if (typeof OfflineAudioContext === 'undefined') {
            // Pure-JS fallback for headless test environments without Web Audio OfflineAudioContext.
            const out = new AudioBuffer({ length: outLen, sampleRate: rate, numberOfChannels: Math.max(2, src.numberOfChannels) });
            const gain = dbToGain(m.volume) * autoGain;
            const w = m.width / 100, same = 0.5 * (1 + w), cross = 0.5 * (1 - w);
            const srcL = src.getChannelData(0), srcR = src.numberOfChannels > 1 ? src.getChannelData(1) : srcL;
            const dstL = out.getChannelData(0), dstR = out.getChannelData(1);
            for (let i = 0; i < outLen; i++) {
                const pos = i * speed, i0 = Math.min(src.length - 1, Math.floor(pos)), i1 = Math.min(src.length - 1, i0 + 1), f = pos - i0;
                const l = (srcL[i0] + (srcL[i1] - srcL[i0]) * f) * gain;
                const r = (srcR[i0] + (srcR[i1] - srcR[i0]) * f) * gain;
                dstL[i] = same * l + cross * r;
                dstR[i] = cross * l + same * r;
            }
            applyFadesAndSoftClip(out, m.fadeIn, m.fadeOut, !!looped.loops);
            return Object.assign({}, looped, { buffer: out, start: outStart / rate, end: outEnd / rate, startSample: outStart, endSample: outEnd });
        }

        const hasTail = m.reverb > 0 || m.lowpass > 0 || m.highpass > 0 || m.bass !== 0 || m.mid !== 0 || m.treble !== 0;
        const isPureLoop = !!looped.loops && outStart === 0;
        const isIntroLoop = !!looped.loops && outStart > 0;
        const loopLen = outEnd - outStart;
        const preRoll = isPureLoop && hasTail ? Math.min(outLen, Math.round(rate * (m.reverb > 0 ? 4.0 : 0.25))) : 0;
        const extraLoop = isIntroLoop && hasTail ? Math.min(loopLen, Math.round(rate * (m.reverb > 0 ? 4.0 : 0.25))) : 0;
        const renderLen = outLen + preRoll + extraLoop;

        const offline = new OfflineAudioContext(2, renderLen, rate);
        const graph = createLiveGraph(offline, m, autoGain);
        graph.output.connect(offline.destination);

        const node = offline.createBufferSource();
        node.buffer = src;
        node.playbackRate.value = speed;
        if (looped.loops) {
            node.loop = true;
            node.loopStart = startSample / rate;
            node.loopEnd = endSample / rate;
        }
        node.connect(graph.input);
        if (preRoll > 0) {
            // Start inside the loop at (outLen - preRoll) so sample `preRoll` lands cleanly at loop sample 0.
            const srcOffset = ((outLen - preRoll) % outLen) * speed / rate;
            node.start(0, srcOffset);
        } else {
            node.start(0, 0);
        }

        const rendered = await offline.startRendering();
        graph.dispose();

        let out;
        if (preRoll > 0) {
            out = new AudioBuffer({ length: outLen, sampleRate: rate, numberOfChannels: 2 });
            for (let c = 0; c < 2; c++) out.getChannelData(c).set(rendered.getChannelData(c).subarray(preRoll, preRoll + outLen));
        } else if (extraLoop > 0) {
            // Copy steady-state wrapped loop tail into [outStart, outStart + extraLoop), tapering cleanly at its tail end
            // so both the loop-back jump (outEnd -> outStart) and the tail handoff are completely click-free.
            out = new AudioBuffer({ length: outLen, sampleRate: rate, numberOfChannels: 2 });
            const taper = Math.min(Math.round(rate * 0.05), Math.floor(extraLoop / 2));
            for (let c = 0; c < 2; c++) {
                const r = rendered.getChannelData(c), dst = out.getChannelData(c);
                dst.set(r.subarray(0, outLen));
                for (let i = 0; i < extraLoop; i++) {
                    const rem = extraLoop - i;
                    const k = taper > 0 && rem < taper ? rem / taper : 1;
                    dst[outStart + i] = r[outStart + i] * (1 - k) + r[outEnd + i] * k;
                }
            }
        } else {
            out = rendered;
        }

        applyFadesAndSoftClip(out, m.fadeIn, m.fadeOut, !!looped.loops);
        return Object.assign({}, looped, {
            buffer: out,
            start: outStart / rate,
            end: outEnd / rate,
            startSample: outStart,
            endSample: outEnd
        });
    }

    const RRMusicDSP = {
        DEFAULTS,
        RANGES,
        PRESETS,
        clean,
        isNeutral,
        matchPreset,
        dbToGain,
        lowpassHz,
        highpassHz,
        semitonesForSpeed,
        autoLevelGain,
        makeReverbIR,
        createLiveGraph,
        applyFadesAndSoftClip,
        render
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = RRMusicDSP;
    if (root) root.RRMusicDSP = RRMusicDSP;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : null);
