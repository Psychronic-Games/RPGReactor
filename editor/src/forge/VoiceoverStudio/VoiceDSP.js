/*
 * The Voiceover Studio's voice changer: plain sample arithmetic, no browser needed (tests run it in Node).
 *
 * A take (mono Float32Array at `rate`) becomes another voice in two steps:
 *  1. Size: the take is resampled by the formant factor, which moves its pitch and its formants (the shape of the
 *     throat and mouth: what tells a child from a giant) together and changes its length.
 *  2. Pitch and speed: pitch-synchronous overlap-add (PSOLA) cuts the result into one-period grains at each pitch
 *     mark and lays them closer or further apart. That moves the pitch to its target without moving the formants
 *     again, and sets the length. Unvoiced sound (s, f, breath) is laid down grain for grain at its own spacing.
 * Pitch is tracked with YIN (de Cheveigné and Kawahara, 2002) on a 16 kHz copy, every 10 ms.
 * Expression scales each moment's pitch about the take's average (0: one note, a robot; 2: twice as sung), and
 * Wobble adds vibrato. Then the colour: breath, grit, growl and metal, done here sample by sample; filters, echo,
 * room and chorus are the effect chain's (VoiceoverStudio.renderEffects), on the Web Audio graph.
 * Emotion: parts of the take (moments, in the take's seconds) can carry an emotion (EMOTIONS) at a strength. Each is a
 * change on top of the voice's settings (higher or lower, more or less pitch movement, faster or slower, louder or
 * softer, breath, grit, trembling) that fades in and out over EMOTION_FADE seconds at its edges.
 */
(function(root) {
    'use strict';
    const VoiceDSP = {};
    VoiceDSP.PITCH_RATE = 16000;
    VoiceDSP.HOP_SECONDS = 0.01;
    VoiceDSP.MIN_F0 = 50;
    VoiceDSP.MAX_F0 = 900;
    VoiceDSP.YIN_THRESHOLD = 0.25; // 0.15 heard a pitch in 23% of an OmniVoice take; 0.25 cleaner pitch changes on its deep voices, Kokoro unharmed (2026-12-12)
    /** Grains of unvoiced sound: this long apart (seconds). */
    VoiceDSP.UNVOICED_PERIOD = 0.008;

    /** The settings a voice is made of, with their ranges and resting values. Shared with the tool's sliders and recipes. */
    VoiceDSP.SETTINGS = {
        pitch: { min: -24, max: 24, value: 0, step: 0.5 },        // semitones
        size: { min: -12, max: 12, value: 0, step: 0.5 },         // semitones of formant: + bigger (lower), - smaller
        speed: { min: 0.5, max: 2, value: 1, step: 0.05 },        // 2 = twice as fast
        expression: { min: 0, max: 2, value: 1, step: 0.05 },    // pitch movement about the average
        wobble: { min: 0, max: 1, value: 0, step: 0.05 },         // vibrato depth (up to a semitone)
        wobbleRate: { min: 2, max: 12, value: 5.5, step: 0.5 },   // Hz
        breath: { min: 0, max: 1, value: 0, step: 0.05 },
        grit: { min: 0, max: 1, value: 0, step: 0.05 },
        growl: { min: 0, max: 1, value: 0, step: 0.05 },
        metal: { min: 0, max: 1, value: 0, step: 0.05 },
        metalTone: { min: 30, max: 400, value: 110, step: 5 },    // Hz
        bass: { min: -18, max: 18, value: 0, step: 1 },           // dB
        presence: { min: -18, max: 18, value: 0, step: 1 },
        air: { min: -18, max: 18, value: 0, step: 1 },
        radio: { min: 0, max: 1, value: 0, step: 0.05 },
        chorus: { min: 0, max: 1, value: 0, step: 0.05 },
        echo: { min: 0, max: 1, value: 0, step: 0.05 },
        echoTime: { min: 0.05, max: 0.8, value: 0.22, step: 0.01 },
        room: { min: 0, max: 1, value: 0, step: 0.05 },
        roomSize: { min: 0.2, max: 4, value: 1.2, step: 0.1 },
        volume: { min: -24, max: 12, value: 0, step: 0.5 }         // dB after levelling
    };

    /** A voice's settings, every one present and inside its range (a recipe from elsewhere may lack some or hold anything). */
    VoiceDSP.clean = function(raw) {
        const out = {}, source = raw && typeof raw === 'object' ? raw : {};
        for (const [key, range] of Object.entries(VoiceDSP.SETTINGS)) {
            const n = Number(source[key]);
            out[key] = Number.isFinite(n) ? Math.min(range.max, Math.max(range.min, n)) : range.value;
        }
        return out;
    };

    /** Whether the settings leave the voice as it is (no pitch, size, speed or colour change). */
    VoiceDSP.isPlain = settings => Object.entries(VoiceDSP.SETTINGS).every(([key, range]) => settings[key] === range.value);

    /** `samples` read at fractional `position` (cubic, edges held). */
    function sampleAt(samples, position) {
        const i = Math.floor(position), f = position - i, n = samples.length;
        const a = samples[Math.max(0, Math.min(n - 1, i - 1))], b = samples[Math.max(0, Math.min(n - 1, i))];
        const c = samples[Math.max(0, Math.min(n - 1, i + 1))], d = samples[Math.max(0, Math.min(n - 1, i + 2))];
        return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
    }

    /** A simple low-pass, run forward and back (no delay), so resampling down does not fold high sound into low. */
    function lowpass(samples, cutoff, rate) {
        const out = Float32Array.from(samples), k = Math.exp(-2 * Math.PI * cutoff / rate);
        for (let pass = 0; pass < 2; pass++) {
            let y = 0;
            for (let i = 0; i < out.length; i++) { y = (1 - k) * out[i] + k * y; out[i] = y; }
            y = 0;
            for (let i = out.length - 1; i >= 0; i--) { y = (1 - k) * out[i] + k * y; out[i] = y; }
        }
        return out;
    }

    /** `samples` played `factor` times as fast: shorter, with pitch and formants up by that much. */
    VoiceDSP.resample = function(samples, factor, rate) {
        if (Math.abs(factor - 1) < 1e-6) return Float32Array.from(samples);
        const source = factor > 1 && rate ? lowpass(samples, 0.45 * rate / factor, rate) : samples;
        const length = Math.max(1, Math.floor(samples.length / factor)), out = new Float32Array(length);
        for (let i = 0; i < length; i++) out[i] = sampleAt(source, i * factor);
        return out;
    };

    /**
     * The pitch every HOP_SECONDS: `{ hop (samples at `rate`), f0: Float32Array (Hz, 0 where unvoiced) }`. YIN on a
     * 16 kHz copy; a frame also counts as unvoiced when it is quiet (below a fiftieth of the loudest frame).
     */
    VoiceDSP.trackPitch = function(samples, rate) {
        const R = VoiceDSP.PITCH_RATE, ratio = rate / R;
        const low = ratio > 1 ? VoiceDSP.resample(samples, ratio, rate) : samples;
        const lowRate = ratio > 1 ? R : rate;
        const hop = Math.max(1, Math.round(VoiceDSP.HOP_SECONDS * lowRate));
        const tauMin = Math.floor(lowRate / VoiceDSP.MAX_F0), tauMax = Math.ceil(lowRate / VoiceDSP.MIN_F0);
        const W = tauMax, frames = Math.max(1, Math.ceil(low.length / hop));
        const f0 = new Float32Array(frames), energy = new Float32Array(frames), d = new Float32Array(tauMax + 1);
        let loudest = 0;
        for (let f = 0; f < frames; f++) {
            const start = f * hop - (W >> 1);
            let e = 0;
            for (let j = 0; j < W; j++) { const v = low[start + j] || 0; e += v * v; }
            energy[f] = e; if (e > loudest) loudest = e;
        }
        for (let f = 0; f < frames; f++) {
            if (energy[f] < loudest / 2500 || energy[f] === 0) continue;
            const start = f * hop - (W >> 1);
            // The difference function and its cumulative mean normalised form.
            d[0] = 1;
            let sum = 0, found = -1;
            for (let tau = 1; tau <= tauMax; tau++) {
                let s = 0;
                for (let j = 0; j < W; j++) { const a = low[start + j] || 0, b = low[start + j + tau] || 0, x = a - b; s += x * x; }
                sum += s;
                d[tau] = sum > 0 ? s * tau / sum : 1;
            }
            for (let tau = tauMin; tau <= tauMax; tau++) {
                if (d[tau] < VoiceDSP.YIN_THRESHOLD) {
                    while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
                    found = tau; break;
                }
            }
            if (found < 0) continue;
            // Parabolic interpolation about the dip.
            const a = d[found - 1] ?? d[found], b = d[found], c = d[found + 1] ?? d[found], den = a - 2 * b + c;
            const tau = found + (den !== 0 ? 0.5 * (a - c) / den : 0);
            f0[f] = lowRate / tau;
        }
        // Single voiced or unvoiced frames between their opposites are taken for errors.
        for (let f = 1; f < frames - 1; f++) {
            if (f0[f] > 0 && f0[f - 1] === 0 && f0[f + 1] === 0) f0[f] = 0;
            else if (f0[f] === 0 && f0[f - 1] > 0 && f0[f + 1] > 0) f0[f] = Math.sqrt(f0[f - 1] * f0[f + 1]);
        }
        // An octave jump against both neighbours is folded back.
        for (let f = 1; f < frames - 1; f++) {
            const p = f0[f - 1], n = f0[f + 1], v = f0[f];
            if (v > 0 && p > 0 && n > 0) {
                const around = Math.sqrt(p * n);
                if (v > around * 1.8) f0[f] = v / 2; else if (v < around / 1.8) f0[f] = v * 2;
            }
        }
        return { hop: hop * (rate / lowRate), f0 };
    };

    /** The average pitch of the voiced frames (geometric mean), or 0 when none is voiced. */
    VoiceDSP.averagePitch = function(track) {
        let sum = 0, n = 0;
        for (const v of track.f0) if (v > 0) { sum += Math.log(v); n++; }
        return n ? Math.exp(sum / n) : 0;
    };

    /**
     * The pitch marks: one per period where voiced, one per UNVOICED_PERIOD elsewhere. `[{ at (sample), period
     * (samples), voiced, f0 }]`. A voiced mark goes on the period's highest point of a copy low-passed just above the
     * voice's average pitch, where the fundamental alone is left and each period has one clear peak; snapping to the
     * strongest peak of the sound itself jumped between a period's two or three similar peaks (marks 5.5% uneven
     * period to period on a spoken take), and grains laid that unevenly sound rough, like vocal fry, when lowered.
     */
    VoiceDSP.pitchMarks = function(samples, rate, track) {
        const marks = [], n = samples.length, unvoiced = Math.max(16, Math.round(VoiceDSP.UNVOICED_PERIOD * rate));
        const f0At = t => { const i = Math.min(track.f0.length - 1, Math.max(0, Math.round(t / track.hop))); return track.f0[i]; };
        const mean = VoiceDSP.averagePitch(track) || 120;
        const guide = lowpass(samples, Math.min(0.45 * rate, Math.max(120, mean * 1.4)), rate);
        let t = 0;
        while (t < n) {
            const f = f0At(t);
            if (f > 0) {
                const period = rate / f, reach = Math.floor(period * 0.3);
                let best = Math.round(t), peak = -Infinity;
                for (let j = Math.max(0, Math.round(t) - reach); j <= Math.min(n - 1, Math.round(t) + reach); j++) {
                    if (guide[j] > peak) { peak = guide[j]; best = j; }
                }
                // The snap may not walk backwards past the previous mark.
                const prev = marks.length ? marks[marks.length - 1].at : -Infinity;
                const at = best > prev + period * 0.5 ? best : Math.round(t);
                marks.push({ at, period, voiced: true, f0: f });
                t = at + period;
            } else {
                marks.push({ at: Math.round(t), period: unvoiced, voiced: false, f0: 0 });
                t += unvoiced;
            }
        }
        return marks;
    };

    /**
     * PSOLA: `samples` with each voiced moment's pitch multiplied by `scaleAt(mark, outSeconds)` and the whole made
     * `stretch` times as long. Hann grains two periods wide; the sum is divided by the windows' sum, so a grain laid
     * close to its neighbours does not come out louder.
     */
    VoiceDSP.psola = function(samples, rate, track, stretch, scaleAt) {
        const marks = VoiceDSP.pitchMarks(samples, rate, track);
        // `stretch` is a number, or a time map (VoiceDSP.timeMap) when the speed changes along the take.
        const map = typeof stretch === 'number' ? null : stretch;
        const length = map ? map.length : Math.max(1, Math.round(samples.length * stretch));
        const toIn = map ? map.toIn : ts => ts / stretch;
        const out = new Float32Array(length), weight = new Float32Array(length);
        if (!marks.length) return out;
        let ts = map ? map.toOut(marks[0].at) : marks[0].at * stretch, k = 0;
        while (ts < length) {
            const ta = toIn(ts);
            while (k + 1 < marks.length && Math.abs(marks[k + 1].at - ta) <= Math.abs(marks[k].at - ta)) k++;
            const m = marks[k], half = Math.max(2, Math.round(m.period)), centre = Math.round(ts);
            for (let j = -half; j <= half; j++) {
                const o = centre + j, s = m.at + j;
                if (o < 0 || o >= length || s < 0 || s >= samples.length) continue;
                const w = 0.5 + 0.5 * Math.cos(Math.PI * j / half);
                out[o] += samples[s] * w; weight[o] += w;
            }
            const scale = m.voiced ? Math.max(0.1, scaleAt(m, ts / rate)) : 1;
            ts += Math.max(2, m.period / scale);
        }
        for (let i = 0; i < length; i++) if (weight[i] > 1e-3) out[i] /= Math.max(1, weight[i]); else out[i] = 0;
        return out;
    };

    /**
     * The voice whispered: soft noise through the shape of the mouth, slice by slice. Each 25 ms slice (Hann, half
     * overlapping) gets its spectral envelope by linear prediction (autocorrelation, Levinson-Durbin, order about one
     * per kHz plus four) from the slice pre-emphasised, and noise run through that all-pole filter at the slice's own
     * loudness: the words stay, the pitch and the voice's darkness go (a whisper's sound centres near 3.5 kHz, as
     * OmniVoice's own does; the effect before 2026-12-12 kept the voice's 650 Hz and was not heard as a whisper). Noise at the voice's loudness (the first Breath) was heard as static; the phases of a
     * Fourier transform scrambled (the second) as distortion.
     */
    VoiceDSP.WHISPER_EMPHASIS = 0.95;
    VoiceDSP.whisper = function(samples, rate, rand) {
        const n = samples.length, out = new Float32Array(n);
        const size = Math.max(64, Math.round(0.025 * rate)) & ~1, hop = size >> 1, order = Math.min(40, Math.round(rate / 1000) + 4);
        const win = new Float64Array(size);
        for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / size);
        const frame = new Float64Array(size), r = new Float64Array(order + 1), a = new Float64Array(order + 1), tmp = new Float64Array(order + 1);
        const warm = 2 * order, y = new Float64Array(size + warm);
        const noise = () => (rand() * 2 - 1) * 1.7320508; // unit power
        for (let start = -hop; start < n; start += hop) {
            // Pre-emphasised (1 - 0.95 z^-1) before the envelope is read: the voice's downward tilt comes from its buzz,
            // which a whisper has none of, so the whisper keeps the mouth's shape but not the voice's darkness.
            let target = 0; // the slice's own loudness, which its whisper keeps
            for (let i = 0; i < size; i++) { const s = start + i, v = s >= 0 && s < n ? samples[s] : 0, p = s - 1 >= 0 && s - 1 < n ? samples[s - 1] : 0; frame[i] = (v - VoiceDSP.WHISPER_EMPHASIS * p) * win[i]; target += (v * win[i]) ** 2; }
            for (let k = 0; k <= order; k++) { let sum = 0; for (let i = k; i < size; i++) sum += frame[i] * frame[i - k]; r[k] = sum; }
            if (r[0] <= 1e-10) continue;
            r[0] *= 1.0001; // a little white floor keeps the filter steady
            // A broad envelope, not the harmonics: lag-windowed (60 Hz of smoothing), so a high voice's harmonics do
            // not come through as a buzz in the whisper (heard: "doesn't really sound like a whisper").
            for (let k = 1; k <= order; k++) r[k] *= Math.exp(-0.5 * Math.pow(2 * Math.PI * 60 * k / rate, 2));
            // Levinson-Durbin: the predictor a[1..order] and the leftover error.
            a.fill(0); a[0] = 1; let err = r[0];
            for (let m = 1; m <= order; m++) {
                let acc = r[m]; for (let j = 1; j < m; j++) acc += a[j] * r[m - j];
                const k = -acc / err; tmp.set(a);
                for (let j = 1; j < m; j++) a[j] = tmp[j] + k * tmp[m - j];
                a[m] = k; err *= 1 - k * k;
                if (err <= 0) { err = 1e-12; break; }
            }
            y.fill(0);
            for (let i = 0; i < size + warm; i++) {
                let v = noise(); for (let j = 1; j <= order; j++) v -= a[j] * (i - j >= 0 ? y[i - j] : 0);
                y[i] = v;
            }
            let made = 0; for (let i = 0; i < size; i++) made += (y[i + warm] * win[i]) ** 2;
            const gain = made > 0 ? Math.sqrt(target / made) : 0;
            for (let i = 0; i < size; i++) { const s = start + i; if (s >= 0 && s < n) out[s] += gain * y[i + warm] * win[i]; }
        }
        // A whisper has little below 300 Hz (no voice to make it) and its air higher up: a gentle high-pass, loudness kept.
        const k = Math.exp(-2 * Math.PI * 300 / rate);
        let prevIn = 0, prevOut = 0, before = 0, after = 0;
        for (let i = 0; i < n; i++) { const v = out[i]; before += v * v; const o = k * (prevOut + v - prevIn); prevIn = v; prevOut = o; out[i] = o; after += o * o; }
        if (after > 0) { const g = Math.sqrt(before / after); for (let i = 0; i < n; i++) out[i] *= g; }
        return out;
    };

    /** A seeded random number source (the same take and settings always give the same sound). */
    function random(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296); }; }

    /**
     * Breath, grit, growl and metal, sample by sample. `extraAt(seconds)`, when given, adds to breath, grit and growl
     * along the sound ({breath, grit, growl}: an emotion's), read every 256 samples.
     */
    VoiceDSP.colour = function(samples, rate, settings, extraAt) {
        const out = Float32Array.from(samples), rand = random(0x5eed);
        const amounts = key => {
            if (!extraAt) return null;
            const a = new Float32Array(Math.ceil(out.length / 256) + 1);
            for (let b = 0; b < a.length; b++) a[b] = Math.min(1, Math.max(0, settings[key] + (extraAt(b * 256 / rate)[key] || 0)));
            return a;
        };
        const breath = amounts('breath'), growl = amounts('growl'), grit = amounts('grit');
        const most = (a, base) => (a ? a.reduce((m, v) => Math.max(m, v), 0) : base);
        if (most(breath, settings.breath) > 0) {
            // The voice and its own whisper, blended: breathy at a little, a whisper at all of it.
            const airy = VoiceDSP.whisper(samples, rate, rand);
            for (let i = 0; i < out.length; i++) {
                const amount = breath ? breath[i >> 8] : settings.breath;
                out[i] = out[i] * (1 - amount) + airy[i] * amount;
            }
        }
        if (most(growl, settings.growl) > 0) {
            // A rough, uneven flutter in loudness at 25 to 60 Hz: a rasp from the throat.
            let phase = 0, rateHz = 40, jitter = 0;
            for (let i = 0; i < out.length; i++) {
                if (i % 256 === 0) { jitter = jitter * 0.7 + (rand() - 0.5) * 0.6; rateHz = 25 + 35 * rand(); }
                phase += 2 * Math.PI * rateHz / rate;
                const flutter = 0.5 + 0.5 * Math.sin(phase + jitter * 3);
                out[i] *= 1 - (growl ? growl[i >> 8] : settings.growl) * 0.85 * flutter;
            }
        }
        if (most(grit, settings.grit) > 0) {
            for (let i = 0; i < out.length; i++) {
                const amount = grit ? grit[i >> 8] : settings.grit; if (amount <= 0) continue;
                const drive = 1 + amount * 14;
                out[i] = out[i] * (1 - amount) + amount * Math.tanh(out[i] * drive) / Math.tanh(drive);
            }
        }
        if (settings.metal > 0) {
            // Ring modulation: a robot's or an alien's ring.
            const w = 2 * Math.PI * settings.metalTone / rate;
            for (let i = 0; i < out.length; i++) out[i] = out[i] * (1 - settings.metal) + settings.metal * out[i] * Math.sin(w * i) * 1.4;
        }
        return out;
    };

    /** How long an emotion takes to come in and to go (seconds), centred on each edge of its moment. */
    VoiceDSP.EMOTION_FADE = 0.12;

    /**
     * Emotions a part of the take can carry, as changes over the voice's own settings at full strength: pitch
     * (semitones, added), expression and speed (multiplied), volume (dB, added), breath, grit, growl and wobble (added),
     * wobbleRate (Hz, used where the voice has no wobble of its own). `name` is shown (translated).
     */
    VoiceDSP.EMOTIONS = [
        { id: 'happy', name: 'Happy', change: { pitch: 3, expression: 1.6, speed: 1.1, volume: 2 } },
        { id: 'excited', name: 'Excited', change: { pitch: 5, expression: 1.9, speed: 1.2, volume: 4 } },
        { id: 'calm', name: 'Calm', change: { pitch: -1, expression: 0.6, speed: 0.88, volume: -2 } },
        { id: 'sad', name: 'Sad', change: { pitch: -3.5, expression: 0.45, speed: 0.78, volume: -5, breath: 0.25 } },
        { id: 'angry', name: 'Angry', change: { pitch: 1.5, expression: 1.5, speed: 1.12, volume: 6, grit: 0.45, growl: 0.15 } },
        { id: 'scared', name: 'Scared', change: { pitch: 4.5, expression: 1.4, speed: 1.18, wobble: 0.6, wobbleRate: 7, breath: 0.3 } },
        { id: 'whisper', name: 'Whisper', change: { volume: -6, breath: 1 } }, // no pitch or pace change: a whisper has no pitch to move
        { id: 'shout', name: 'Shout', change: { pitch: 4.5, expression: 1.4, speed: 1.05, volume: 8, grit: 0.35 } }
    ];
    /** How strong a moment's emotion can be made: twice its own changes. */
    VoiceDSP.EMOTION_MAX = 2;
    const EMOTION_BY_ID = new Map(VoiceDSP.EMOTIONS.map(e => [e.id, e]));

    /** Moments from anywhere made safe: known emotions, start before end, strength 0 to EMOTION_MAX, in time order, at most 200. They may overlap. */
    VoiceDSP.cleanMoments = function(raw) {
        if (!Array.isArray(raw)) return [];
        return raw.filter(m => m && EMOTION_BY_ID.has(m.emotion) && Number.isFinite(Number(m.start)) && Number.isFinite(Number(m.end)))
            .map(m => ({ start: Math.max(0, Number(m.start)), end: Number(m.end), emotion: m.emotion, strength: Math.min(VoiceDSP.EMOTION_MAX, Math.max(0, Number.isFinite(Number(m.strength)) ? Number(m.strength) : 1)) }))
            .filter(m => m.end - m.start > 0.01)
            .sort((a, b) => a.start - b.start).slice(0, 200);
    };

    /**
     * The emotions' change at `seconds` of the take: `{pitch, expression, speed, volume, breath, grit, growl, wobble,
     * wobbleRate}`, nothing changed where no moment reaches (pitch 0, expression and speed 1...). Overlapping moments
     * add up (angry and sad at once).
     */
    VoiceDSP.emotionAt = function(moments, seconds) {
        const out = { pitch: 0, expression: 1, speed: 1, volume: 0, breath: 0, grit: 0, growl: 0, wobble: 0, wobbleRate: 0 };
        const fade = VoiceDSP.EMOTION_FADE;
        for (const m of moments) {
            if (seconds < m.start - fade / 2 || seconds > m.end + fade / 2) continue;
            const rise = Math.min(1, Math.max(0, (seconds - m.start + fade / 2) / fade));
            const fall = Math.min(1, Math.max(0, (m.end + fade / 2 - seconds) / fade));
            const w = Math.min(rise, fall) * m.strength, c = EMOTION_BY_ID.get(m.emotion).change;
            out.pitch += w * (c.pitch || 0);
            out.volume += w * (c.volume || 0);
            for (const key of ['breath', 'grit', 'growl', 'wobble']) out[key] += w * (c[key] || 0);
            out.expression *= Math.pow(c.expression || 1, w);
            out.speed *= Math.pow(c.speed || 1, w);
            if (c.wobbleRate && w > 0) out.wobbleRate = c.wobbleRate;
        }
        return out;
    };

    /**
     * A time map for a take whose speed changes along it: `stretchAt(inputSample)` is how many output samples each
     * input sample becomes. `{ length, toOut(inputSample), toIn(outputSample) }`, linear between 5 ms steps.
     */
    VoiceDSP.timeMap = function(inputLength, rate, stretchAt) {
        const step = Math.max(1, Math.round(rate * 0.005)), n = Math.ceil(inputLength / step) + 1;
        const outAt = new Float64Array(n + 1);
        for (let k = 0; k < n; k++) outAt[k + 1] = outAt[k] + step * stretchAt(k * step);
        const toOut = i => { const k = Math.min(n - 1, Math.max(0, Math.floor(i / step))); return outAt[k] + (i - k * step) * (outAt[k + 1] - outAt[k]) / step; };
        const length = Math.max(1, Math.round(toOut(inputLength)));
        let hint = 0;
        const toIn = o => {
            if (o < outAt[hint]) hint = 0;
            while (hint < n - 1 && outAt[hint + 1] <= o) hint++;
            const span = outAt[hint + 1] - outAt[hint];
            return hint * step + (span > 0 ? (o - outAt[hint]) / span * step : 0);
        };
        return { length, toOut, toIn };
    };

    /**
     * The take as the voice: size, then pitch, expression, wobble and speed, then colour. Returns a new Float32Array
     * at the same rate. `moments` (the take's emotions, in its seconds) change those along the take. `timing`, when
     * given, is filled with `toOut(takeSeconds)` and `toIn(outputSeconds)`: where a moment of the take lands in the voice.
     */
    /**
     * Samples a speech model can be trusted with: anything not a number made silent and the rest held to ±1. A single
     * NaN running through the filters turns everything after it into NaN (a 7-minute take on the graphics card,
     * 2026-12-12: silent from 4:20). Returns the array itself when it is already sound.
     */
    VoiceDSP.sanitize = function(samples) {
        let bad = false;
        for (let i = 0; i < samples.length; i++) { const v = samples[i]; if (!(v >= -1 && v <= 1)) { bad = true; break; } }
        if (!bad) return samples;
        const out = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) { const v = samples[i]; out[i] = v !== v ? 0 : v > 1 ? 1 : v < -1 ? -1 : v; }
        return out;
    };
    /** Whether a model's sentence came out broken: not a number somewhere, or far past full scale (23× measured). */
    VoiceDSP.broken = function(samples) {
        for (let i = 0; i < samples.length; i++) { const v = samples[i]; if (!(v >= -1.5 && v <= 1.5)) return true; }
        return false;
    };

    VoiceDSP.transform = function(samples, rate, raw, moments, timing) {
        samples = VoiceDSP.sanitize(samples);
        const settings = VoiceDSP.clean(raw);
        const feel = VoiceDSP.cleanMoments(moments);
        const formant = Math.pow(2, -settings.size / 12); // a bigger voice: formants down, so played slower
        const resized = VoiceDSP.resample(samples, formant, rate);
        const track = VoiceDSP.trackPitch(resized, rate);
        const mean = VoiceDSP.averagePitch(track) || 120;
        const pitch = Math.pow(2, settings.pitch / 12);
        // The pitch after resizing is the take's times `formant`; the target is the take's times `pitch`.
        const base = pitch / formant, wobbleDepth = settings.wobble;
        if (!feel.length) {
            const scaleAt = (mark, seconds) => {
                const shaped = mean * Math.pow(mark.f0 / mean, settings.expression); // pitch about the average
                const vibrato = wobbleDepth > 0 ? Math.pow(2, wobbleDepth * Math.sin(2 * Math.PI * settings.wobbleRate * seconds) / 12) : 1;
                return base * (shaped / mark.f0) * vibrato;
            };
            const plainPitch = settings.pitch === 0 && settings.expression === 1 && settings.wobble === 0 && settings.size === 0 && settings.speed === 1;
            const stretch = formant / settings.speed; // back to the take's length, then the speed
            if (timing) { const k = plainPitch ? 1 : settings.speed; timing.toOut = s => s / k; timing.toIn = s => s * k; }
            const shifted = plainPitch ? Float32Array.from(samples) : VoiceDSP.psola(resized, rate, track, stretch, scaleAt);
            return VoiceDSP.colour(shifted, rate, settings);
        }
        // With emotions: a resized sample i is the take's second i * formant / rate.
        const takeSeconds = i => i * formant / rate;
        const map = VoiceDSP.timeMap(resized.length, rate, i => formant / (settings.speed * VoiceDSP.emotionAt(feel, takeSeconds(i)).speed));
        const scaleAt = (mark, seconds) => {
            const e = VoiceDSP.emotionAt(feel, takeSeconds(mark.at));
            const shaped = mean * Math.pow(mark.f0 / mean, settings.expression * e.expression);
            const depth = wobbleDepth + e.wobble, wobbleRate = settings.wobble > 0 || !e.wobbleRate ? settings.wobbleRate : e.wobbleRate;
            const vibrato = depth > 0 ? Math.pow(2, depth * Math.sin(2 * Math.PI * wobbleRate * seconds) / 12) : 1;
            return base * Math.pow(2, e.pitch / 12) * (shaped / mark.f0) * vibrato;
        };
        const shifted = VoiceDSP.psola(resized, rate, track, map, scaleAt);
        if (timing) { timing.toOut = s => map.toOut(s * rate / formant) / rate; timing.toIn = s => map.toIn(s * rate) * formant / rate; }
        // Colour and loudness go by the output's time: back to the take's through the map.
        const atOutput = seconds => VoiceDSP.emotionAt(feel, takeSeconds(map.toIn(seconds * rate)));
        const coloured = VoiceDSP.colour(shifted, rate, settings, atOutput);
        for (let b = 0; b < coloured.length; b += 256) {
            const gain = Math.pow(10, atOutput(b / rate).volume / 20);
            if (gain !== 1) for (let i = b; i < Math.min(coloured.length, b + 256); i++) coloured[i] *= gain;
        }
        return coloured;
    };

    /** The take without its quiet start and end (below `threshold` of its peak), leaving `pad` seconds of each. */
    VoiceDSP.trim = function(samples, rate, threshold = 0.02, pad = 0.05) {
        const [start, end] = VoiceDSP.trimRange(samples, rate, threshold, pad);
        return start === 0 && end === samples.length ? Float32Array.from(samples) : samples.slice(start, end);
    };
    /** Where trim cuts: `[start, end)` in samples. */
    VoiceDSP.trimRange = function(samples, rate, threshold = 0.02, pad = 0.05) {
        let peak = 0;
        for (const v of samples) peak = Math.max(peak, Math.abs(v));
        if (!peak) return [0, samples.length];
        const limit = peak * threshold, keep = Math.round(pad * rate);
        let a = 0, b = samples.length - 1;
        while (a < b && Math.abs(samples[a]) < limit) a++;
        while (b > a && Math.abs(samples[b]) < limit) b--;
        return [Math.max(0, a - keep), Math.min(samples.length, b + keep + 1)];
    };

    /** The take levelled to a peak of `peak`, then `db` louder or softer. */
    VoiceDSP.level = function(samples, db = 0, peak = 0.89) {
        let top = 0;
        for (const v of samples) top = Math.max(top, Math.abs(v));
        const gain = top > 0 ? peak / top * Math.pow(10, db / 20) : 1, out = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
        return out;
    };

    /**
     * Voices to start from: where each sits on the Voice Map (pitch across, size up and down) and its colour.
     * `name` is shown (translated); the settings are a recipe like any other.
     */
    VoiceDSP.PRESETS = [
        { id: 'natural', name: 'Natural', settings: {} },
        { id: 'child', name: 'Child', settings: { pitch: 7, size: -5, speed: 1.05, expression: 1.3 } },
        { id: 'fairy', name: 'Fairy', settings: { pitch: 12, size: -8, expression: 1.4, chorus: 0.35, air: 6, room: 0.25 } },
        { id: 'higher', name: 'Higher Voice', settings: { pitch: 5, size: -3 } },
        { id: 'lower', name: 'Lower Voice', settings: { pitch: -5, size: 3 } },
        { id: 'elder', name: 'Elder', settings: { pitch: -2, size: 1, speed: 0.9, wobble: 0.25, wobbleRate: 6.5, breath: 0.2, air: -4 } },
        { id: 'giant', name: 'Giant', settings: { pitch: -9, size: 8, speed: 0.85, bass: 6, room: 0.45, roomSize: 2.5 } },
        { id: 'ogre', name: 'Ogre', settings: { pitch: -7, size: 6, growl: 0.45, grit: 0.25, bass: 5 } },
        { id: 'demon', name: 'Demon', settings: { pitch: -12, size: 6, growl: 0.35, grit: 0.4, chorus: 0.4, room: 0.4, roomSize: 3 } },
        { id: 'robot', name: 'Robot', settings: { expression: 0, metal: 0.6, metalTone: 90, grit: 0.15, presence: 4 } },
        { id: 'android', name: 'Android', settings: { pitch: 2, expression: 0.3, metal: 0.25, metalTone: 220, chorus: 0.2 } },
        { id: 'alien', name: 'Alien', settings: { pitch: 4, size: -6, metal: 0.45, metalTone: 300, wobble: 0.5, wobbleRate: 9 } },
        { id: 'ghost', name: 'Ghost', settings: { pitch: 2, breath: 0.6, wobble: 0.3, echo: 0.35, echoTime: 0.35, room: 0.6, roomSize: 3.5, bass: -8 } },
        { id: 'radio', name: 'Radio', settings: { radio: 1, grit: 0.15 } },
        { id: 'announcer', name: 'Announcer', settings: { pitch: -2, size: 1, bass: 4, presence: 5, room: 0.3, roomSize: 2 } },
        { id: 'cave', name: 'Cave Echo', settings: { echo: 0.45, echoTime: 0.3, room: 0.55, roomSize: 3.5 } },
        { id: 'crowd', name: 'Crowd of One', settings: { chorus: 1, room: 0.3 } }
    ];

    if (typeof module !== 'undefined' && module.exports) module.exports = VoiceDSP;
    root.RRVoiceDSP = VoiceDSP;
})(typeof window !== 'undefined' ? window : globalThis);
