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
 */
(function(root) {
    'use strict';
    const VoiceDSP = {};
    VoiceDSP.PITCH_RATE = 16000;
    VoiceDSP.HOP_SECONDS = 0.01;
    VoiceDSP.MIN_F0 = 50;
    VoiceDSP.MAX_F0 = 900;
    VoiceDSP.YIN_THRESHOLD = 0.15;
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
     * The pitch marks: one per period where voiced (snapped to the period's strongest peak), one per UNVOICED_PERIOD
     * elsewhere. `[{ at (sample), period (samples), voiced, f0 }]`.
     */
    VoiceDSP.pitchMarks = function(samples, rate, track) {
        const marks = [], n = samples.length, unvoiced = Math.max(16, Math.round(VoiceDSP.UNVOICED_PERIOD * rate));
        const f0At = t => { const i = Math.min(track.f0.length - 1, Math.max(0, Math.round(t / track.hop))); return track.f0[i]; };
        let t = 0;
        while (t < n) {
            const f = f0At(t);
            if (f > 0) {
                const period = rate / f, reach = Math.floor(period * 0.25);
                let best = Math.round(t), peak = -1;
                for (let j = Math.max(0, Math.round(t) - reach); j <= Math.min(n - 1, Math.round(t) + reach); j++) {
                    const v = Math.abs(samples[j]);
                    if (v > peak) { peak = v; best = j; }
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
        const length = Math.max(1, Math.round(samples.length * stretch));
        const out = new Float32Array(length), weight = new Float32Array(length);
        if (!marks.length) return out;
        let ts = marks[0].at * stretch, k = 0;
        while (ts < length) {
            const ta = ts / stretch;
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

    /** A seeded random number source (the same take and settings always give the same sound). */
    function random(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296); }; }

    /** Breath, grit, growl and metal, sample by sample. */
    VoiceDSP.colour = function(samples, rate, settings) {
        const out = Float32Array.from(samples), rand = random(0x5eed);
        if (settings.breath > 0) {
            // Noise shaped to the voice's own loudness, brightened (a breathy, half-whispered voice).
            const k = Math.exp(-1 / (0.012 * rate)); let env = 0, prev = 0;
            for (let i = 0; i < out.length; i++) {
                env = Math.max(Math.abs(samples[i]), env * k);
                const white = rand() * 2 - 1, bright = white - prev; prev = white;
                out[i] = out[i] * (1 - 0.5 * settings.breath) + bright * env * 1.1 * settings.breath;
            }
        }
        if (settings.growl > 0) {
            // A rough, uneven flutter in loudness at 25 to 60 Hz: a rasp from the throat.
            let phase = 0, rateHz = 40, jitter = 0;
            for (let i = 0; i < out.length; i++) {
                if (i % 256 === 0) { jitter = jitter * 0.7 + (rand() - 0.5) * 0.6; rateHz = 25 + 35 * rand(); }
                phase += 2 * Math.PI * rateHz / rate;
                const flutter = 0.5 + 0.5 * Math.sin(phase + jitter * 3);
                out[i] *= 1 - settings.growl * 0.85 * flutter;
            }
        }
        if (settings.grit > 0) {
            const drive = 1 + settings.grit * 14, norm = Math.tanh(drive);
            for (let i = 0; i < out.length; i++) out[i] = out[i] * (1 - settings.grit) + settings.grit * Math.tanh(out[i] * drive) / norm;
        }
        if (settings.metal > 0) {
            // Ring modulation: a robot's or an alien's ring.
            const w = 2 * Math.PI * settings.metalTone / rate;
            for (let i = 0; i < out.length; i++) out[i] = out[i] * (1 - settings.metal) + settings.metal * out[i] * Math.sin(w * i) * 1.4;
        }
        return out;
    };

    /**
     * The take as the voice: size, then pitch, expression, wobble and speed, then colour. Returns a new Float32Array
     * at the same rate. `track` may be passed in (it depends only on the take after the size step).
     */
    VoiceDSP.transform = function(samples, rate, raw) {
        const settings = VoiceDSP.clean(raw);
        const formant = Math.pow(2, -settings.size / 12); // a bigger voice: formants down, so played slower
        const resized = VoiceDSP.resample(samples, formant, rate);
        const track = VoiceDSP.trackPitch(resized, rate);
        const mean = VoiceDSP.averagePitch(track) || 120;
        const pitch = Math.pow(2, settings.pitch / 12);
        // The pitch after resizing is the take's times `formant`; the target is the take's times `pitch`.
        const base = pitch / formant, wobbleDepth = settings.wobble;
        const scaleAt = (mark, seconds) => {
            const shaped = mean * Math.pow(mark.f0 / mean, settings.expression); // pitch about the average
            const vibrato = wobbleDepth > 0 ? Math.pow(2, wobbleDepth * Math.sin(2 * Math.PI * settings.wobbleRate * seconds) / 12) : 1;
            return base * (shaped / mark.f0) * vibrato;
        };
        const plainPitch = settings.pitch === 0 && settings.expression === 1 && settings.wobble === 0 && settings.size === 0 && settings.speed === 1;
        const stretch = formant / settings.speed; // back to the take's length, then the speed
        const shifted = plainPitch ? Float32Array.from(samples) : VoiceDSP.psola(resized, rate, track, stretch, scaleAt);
        return VoiceDSP.colour(shifted, rate, settings);
    };

    /** The take without its quiet start and end (below `threshold` of its peak), leaving `pad` seconds of each. */
    VoiceDSP.trim = function(samples, rate, threshold = 0.02, pad = 0.05) {
        let peak = 0;
        for (const v of samples) peak = Math.max(peak, Math.abs(v));
        if (!peak) return Float32Array.from(samples);
        const limit = peak * threshold, keep = Math.round(pad * rate);
        let a = 0, b = samples.length - 1;
        while (a < b && Math.abs(samples[a]) < limit) a++;
        while (b > a && Math.abs(samples[b]) < limit) b--;
        return samples.slice(Math.max(0, a - keep), Math.min(samples.length, b + keep + 1));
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
