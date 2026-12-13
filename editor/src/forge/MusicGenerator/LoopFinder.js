/**
 * Finds where a generated track loops seamlessly: a start after its opening and an end before its fade-out, a whole
 * number of bars apart, where the music around the two sounds most alike. Played from the start to the end and back
 * again, the end leads into the start as the song itself would go on. This is how game-music loop tools find loop
 * points; it changes no note (owner, 2026-12-12: "you didn't even notice that the track ended because it starts from
 * the end in a seamless loop"). Repainting the seam with Stable Audio's inpainting was tried first and left a
 * near-silent gap where the seam was, and a click at the file's edges (measured).
 *
 * Measured on four Stable Audio 3 takes (45 s, 140-150 BPM): the tempo found within 0.1 BPM of the one asked for,
 * the intro and fade-out left out, and the jump from end to start no larger than the music's own changes from one
 * moment to the next (spectral change 15-29 against a median of 15-22 within each track).
 *
 *   RRLoopFinder.find(channels: Float32Array[], rate, { bpm (a hint, or 0), seconds (the loop length wanted, or 0) })
 *     -> { start, end (samples), bpm, bars, match } or null when no steady stretch is long enough.
 */
(function(root) {
    'use strict';

    const HOP = 512, SIZE = 2048, BANDS = 48;

    /** In-place radix-2 FFT of re/im (length a power of two). */
    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
            for (let i = 0; i < n; i += len) {
                let cr = 1, ci = 0;
                for (let k = 0; k < len / 2; k++) {
                    const a = i + k, b = a + len / 2;
                    const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                    const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
                }
            }
        }
    }

    /** The track as frames of log band energies (BANDS bands spaced evenly in log frequency, 40 Hz up) and each frame's loudness. */
    function analyse(mono, rate) {
        const frames = Math.max(0, Math.floor((mono.length - SIZE) / HOP) + 1);
        const window = new Float32Array(SIZE); for (let i = 0; i < SIZE; i++) window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1));
        const edges = []; const lo = Math.log(40), hi = Math.log(Math.min(16000, rate / 2));
        for (let b = 0; b <= BANDS; b++) edges.push(Math.max(1, Math.min(SIZE / 2, Math.round(Math.exp(lo + (hi - lo) * b / BANDS) * SIZE / rate))));
        const bands = new Float32Array(frames * BANDS), loud = new Float32Array(frames);
        const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
        for (let f = 0; f < frames; f++) {
            const at = f * HOP; let energy = 0;
            for (let i = 0; i < SIZE; i++) { const v = mono[at + i]; re[i] = v * window[i]; im[i] = 0; energy += v * v; }
            loud[f] = Math.sqrt(energy / SIZE);
            fft(re, im);
            for (let b = 0; b < BANDS; b++) {
                let sum = 0; const from = edges[b], to = Math.max(edges[b] + 1, edges[b + 1]);
                for (let k = from; k < to; k++) sum += Math.hypot(re[k], im[k]);
                bands[f * BANDS + b] = Math.log1p(10 * sum / (to - from));
            }
        }
        return { frames, bands, loud, fps: rate / HOP };
    }

    /** Seconds per beat from the onsets (autocorrelation), near the hint when one is given. */
    function tempo(a, hint) {
        const { frames, bands, fps } = a, onset = new Float32Array(frames);
        for (let f = 1; f < frames; f++) { let s = 0; for (let b = 0; b < BANDS; b++) s += Math.max(0, bands[f * BANDS + b] - bands[(f - 1) * BANDS + b]); onset[f] = s; }
        let mean = 0; for (const v of onset) mean += v; mean /= Math.max(1, frames);
        for (let f = 0; f < frames; f++) onset[f] -= mean;
        const score = lag => { let s = 0; for (let f = lag; f < frames; f++) s += onset[f] * onset[f - lag]; return s; };
        const near = bpm => !hint || [hint, hint / 2, hint * 2].some(h => Math.abs(bpm - h) <= h * 0.06);
        let best = null;
        for (let lag = Math.ceil(fps * 60 / 200); lag <= Math.floor(fps * 60 / 60); lag++) {
            if (!near(60 * fps / lag)) continue;
            const s = score(lag); if (!best || s > best.s) best = { lag, s };
        }
        if (!best) return { beat: hint ? 60 / hint : 0.5, onset };
        // Between frames: a parabola through the peak and its neighbours.
        const a1 = score(best.lag - 1), c1 = score(best.lag + 1), den = a1 - 2 * best.s + c1;
        let lag = best.lag + (den ? 0.5 * (a1 - c1) / den : 0), beat = lag / fps;
        if (hint && Math.abs(120 / beat - hint) < Math.abs(60 / beat - hint)) beat /= 2;
        if (!hint && 60 / beat < 90) beat /= 2; // with no tempo given, the faster reading: 150 BPM, not 75
        return { beat, onset };
    }

    function find(channels, rate, { bpm = 0, seconds = 0, cutWeight = 0.5, pool = 20 } = {}) {
        const length = channels[0].length, mono = new Float32Array(length);
        for (const c of channels) for (let i = 0; i < length; i++) mono[i] += c[i] / channels.length;
        const a = analyse(mono, rate), { frames, bands, loud, fps } = a;
        const total = length / rate;
        if (frames < fps * 8) return null;
        const { beat, onset } = tempo(a, bpm), bar = beat * 4, step = beat * fps;
        // The beat's phase: where the onsets fall on the grid most.
        let phase = 0, phaseScore = -Infinity;
        for (let p = 0; p < step; p++) { let s = 0; for (let f = p; f < frames; f += step) s += onset[Math.round(f)] || 0; if (s > phaseScore) { phaseScore = s; phase = p; } }
        // A steady level: the middle of the track's loudness; the loop starts and ends where the music is at least near it.
        const sorted = Array.from(loud.subarray(Math.floor(frames * 0.3), Math.floor(frames * 0.7))).sort((x, y) => x - y);
        const steady = sorted[Math.floor(sorted.length / 2)] || 0;
        const half = Math.round(fps), at = t => Math.round(t * fps);
        const loudAt = t => { let s = 0, n = 0; for (let f = Math.max(0, at(t) - half); f < Math.min(frames, at(t) + half); f++) { s += loud[f]; n++; } return n ? s / n : 0; };
        const distance = (s, e) => {
            const fs = at(s) - half, fe = at(e) - half;
            if (fs < 0 || fe + 2 * half > frames) return Infinity;
            let d = 0;
            for (let k = 0; k < 2 * half; k++) for (let b = 0; b < BANDS; b++) { const v = bands[(fs + k) * BANDS + b] - bands[(fe + k) * BANDS + b]; d += v * v; }
            return Math.sqrt(d / (2 * half * BANDS));
        };
        const want = seconds > 0 ? Math.min(seconds, total * 0.8) : total * 0.6;
        // The cut itself: how much the sound changes from just before the end to the start, against how much it
        // changes from one frame to the next anywhere in the track (the median).
        const frameChange = (f1, f2) => { let d = 0; for (let b = 0; b < BANDS; b++) { const v = bands[f1 * BANDS + b] - bands[f2 * BANDS + b]; d += v * v; } return Math.sqrt(d / BANDS); };
        const changes = []; for (let f = 1; f < frames; f += 4) changes.push(frameChange(f, f - 1));
        changes.sort((x, y) => x - y);
        const usual = changes[Math.floor(changes.length / 2)] || 1;
        const cut = (s, e) => { const fe = at(e) - 1, fs = at(s); return fe >= 0 && fs < frames && fe < frames ? frameChange(fe, fs) / usual : Infinity; };
        const all = [];
        for (let s = phase / fps; s < total * 0.5; s += beat) {
            if (s < 1 || loudAt(s) < 0.6 * steady) continue;
            for (let bars = 1; s + bars * bar < total - 1.2; bars++) {
                const e = s + bars * bar, len = e - s;
                if (len < Math.min(want * 0.75, total * 0.4) || len > want * 1.3) continue;
                if (loudAt(e) < 0.6 * steady) continue;
                // Close to the length wanted counts a little; how alike the two places sound counts most.
                const d = distance(s, e) * (1 + 0.15 * Math.abs(len - want) / want);
                all.push({ d, s, e, bars });
            }
        }
        if (!all.length) return null;
        // Of the places that sound most alike around the cut, the one whose cut changes the sound least.
        all.sort((x, y) => x.d - y.d);
        let best = null;
        for (const c of all.slice(0, pool)) { c.score = c.d + cutWeight * cut(c.s, c.e); if (!best || c.score < best.score) best = c; }
        // To the sample: the end moved (within 5 ms) to where the waveform lines up best with the start.
        let start = Math.round(best.s * rate), end = Math.round(best.e * rate);
        const w = Math.round(rate * 0.02), reach = Math.round(rate * 0.005);
        let shift = 0, score = -Infinity;
        for (let k = -reach; k <= reach; k++) {
            if (end + k + w > length || end + k < 0) continue;
            let dot = 0, n1 = 0, n2 = 0;
            for (let i = 0; i < w; i++) { const p = mono[start + i], q = mono[end + k + i]; dot += p * q; n1 += p * p; n2 += q * q; }
            const c = dot / (Math.sqrt(n1 * n2) + 1e-12);
            if (c > score) { score = c; shift = k; }
        }
        end += shift;
        return { start, end, bpm: 60 / beat, bars: best.bars, match: best.d };
    }

    const api = { find, analyse, tempo, fft };
    root.RRLoopFinder = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
