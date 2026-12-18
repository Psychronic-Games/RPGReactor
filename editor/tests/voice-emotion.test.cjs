'use strict';
// The Voiceover Studio's emotions and timeline: an emotion changes only its part of the take, by what it says, and
// fades at its edges; marks in a line to speak become those parts; the waveforms have a playhead, a time and seeking.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../src/forge/VoiceoverStudio/VoiceDSP.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const rate = 24000;

/** Glottal pulses at a steady 130 Hz through three formants: a voice-like test signal. */
function voice(seconds) {
    const n = rate * seconds, x = new Float32Array(n);
    const res = (f, bw) => { const r = Math.exp(-Math.PI * bw / rate); return { c: 2 * r * Math.cos(2 * Math.PI * f / rate), r2: -r * r, y1: 0, y2: 0 }; };
    const formants = [res(700, 90), res(1200, 110), res(2600, 160)];
    let phase = 0;
    for (let i = 0; i < n; i++) {
        phase += 130 / rate;
        let e = 0; if (phase >= 1) { phase -= 1; e = 1; }
        let y = 0; for (const r of formants) { const v = e + r.c * r.y1 + r.r2 * r.y2; r.y2 = r.y1; r.y1 = v; y += v; }
        x[i] = y * 0.02;
    }
    return x;
}
/** The median pitch of a stretch's voiced frames (0 when none): a few frames breath confuses do not move it. */
const pitchIn = (y, a, b) => { const v = [...D.trackPitch(y.slice(Math.round(a * rate), Math.round(b * rate)), rate).f0].filter(f => f > 0).sort((p, q) => p - q); return v.length ? v[v.length >> 1] : 0; };
const loudness = (y, a, b) => { let s = 0, n = 0; for (let i = Math.round(a * rate); i < Math.round(b * rate); i++) { s += y[i] * y[i]; n++; } return Math.sqrt(s / n); };

test('an emotion changes its own part of the take, by what it says, and nothing else', () => {
    const x = voice(3);
    assert.deepEqual(D.transform(x, rate, {}, []), D.transform(x, rate, {}), 'no moments: the voice as before');
    const happy = D.transform(x, rate, {}, [{ start: 1, end: 2, emotion: 'happy', strength: 1 }]);
    assert.ok(Math.abs(pitchIn(happy, 0.2, 0.8) - 130) < 2, 'before');
    assert.ok(Math.abs(pitchIn(happy, 1.2, 1.7) - 130 * Math.pow(2, 3 / 12)) < 2, 'during: three semitones up');
    assert.ok(Math.abs(pitchIn(happy, 2.3, 2.7) - 130) < 2, 'after');
    const sad = D.transform(x, rate, {}, [{ start: 1, end: 2, emotion: 'sad', strength: 1 }]);
    assert.ok(Math.abs(sad.length / rate - (2 + 1 / 0.78)) < 0.03, 'slower in its part only');
    assert.ok(Math.abs(pitchIn(sad, 1.4, 2.1) - 130 * Math.pow(2, -3.5 / 12)) < 2, 'three and a half semitones down');
    assert.ok(loudness(sad, 1.4, 2.1) < loudness(sad, 0.2, 0.8) * 0.75, 'softer');
    // Half strength over the voice's own pitch: the halves add up.
    const shout = D.transform(x, rate, { pitch: 5 }, [{ start: 0.5, end: 1.5, emotion: 'shout', strength: 0.5 }]);
    assert.ok(Math.abs(pitchIn(shout, 0.7, 1.3) - 130 * Math.pow(2, 7.25 / 12)) < 2.5);
    // Twice as strong: twice the change.
    const doubled = D.transform(x, rate, {}, [{ start: 1, end: 2, emotion: 'happy', strength: 2 }]);
    assert.ok(Math.abs(pitchIn(doubled, 1.25, 1.65) - 130 * Math.pow(2, 6 / 12)) < 3);
});

test('emotions may overlap, and add up where they do', () => {
    const both = D.emotionAt([{ start: 0, end: 2, emotion: 'angry', strength: 1 }, { start: 1, end: 3, emotion: 'sad', strength: 1 }], 1.5);
    assert.equal(both.pitch, 1.5 - 3.5);
    assert.ok(Math.abs(both.expression - 1.5 * 0.45) < 1e-9);
    assert.equal(D.cleanMoments([{ start: 0, end: 2, emotion: 'angry' }, { start: 1, end: 3, emotion: 'sad' }]).length, 2, 'both kept');
});

test('breath is the voice\'s own whisper: no pitch, no hiss, silence stays silent', () => {
    const x = voice(2);
    for (let i = 0; i < rate * 0.5; i++) x[i] = 0;
    const w = D.transform(x, rate, { breath: 1 });
    assert.equal(pitchIn(w, 0.7, 1.8), 0, 'no pitch left');
    assert.equal(loudness(w, 0, 0.4), 0, 'silence');
    const bright = y => { let hi = 0, all = 0, prev = 0; for (let i = rate * 0.7; i < rate * 1.8; i++) { const d = y[i] - prev; prev = y[i]; hi += d * d; all += y[i] * y[i]; } return hi / all; };
    // A whisper is brighter than the voice (no buzz to tilt it down; OmniVoice's own whisper centres near 3.5 kHz,
    // its speaking voice near 650 Hz), but shaped by the mouth, never flat hiss (white noise scores 2; the first
    // Breath, plain noise, was heard as static). The effect before 2026-12-12 kept the voice's darkness and was not
    // heard as a whisper.
    assert.ok(bright(w) > bright(x) * 1.5, `brighter than the voice (${bright(w).toFixed(3)} against ${bright(x).toFixed(3)})`);
    assert.ok(bright(w) < 1.2, `not flat hiss (${bright(w).toFixed(3)}; white noise 2)`);
    assert.ok(Math.abs(loudness(w, 0.7, 1.8) / loudness(x, 0.7, 1.8) - 1) < 0.25, 'about as loud');
});

test('emotions fade in and out at their edges, and moments from anywhere are made safe', () => {
    const m = [{ start: 1, end: 2, emotion: 'happy', strength: 1 }];
    assert.equal(D.emotionAt(m, 0.5).pitch, 0);
    assert.equal(D.emotionAt(m, 1.5).pitch, 3);
    assert.ok(Math.abs(D.emotionAt(m, 1).pitch - 1.5) < 1e-9, 'half way in at the edge');
    assert.equal(D.emotionAt(m, 2 + D.EMOTION_FADE).pitch, 0);
    assert.deepEqual(D.cleanMoments([{ start: 2, end: 3, emotion: 'sad', strength: 7 }, { start: 0, end: 1, emotion: 'angry' }, { start: 1, end: 1, emotion: 'sad' }, { emotion: 'giddy', start: 0, end: 1 }, null]),
        [{ start: 0, end: 1, emotion: 'angry', strength: 1 }, { start: 2, end: 3, emotion: 'sad', strength: D.EMOTION_MAX }]);
    assert.deepEqual(D.cleanMoments('nope'), []);
    for (const e of D.EMOTIONS) assert.ok(read('src/forge/VoiceoverStudio/VoiceoverStudio.js').includes(`${e.id}: '#`), `${e.id} has a colour`);
});

test('pitch marks fall once per period even where a period has two near-equal peaks (lowered voices without fry)', () => {
    // Pulses at 120 Hz, each followed 0.45 of a period later by one almost as strong: snapping to the strongest sample
    // jumps between the two from period to period.
    const n = rate * 1, x = new Float32Array(n), period = rate / 120;
    for (let p = 0; p * period < n - 400; p++) {
        const at = Math.round(p * period), echo = Math.round(at + 0.45 * period);
        const ring = (start, amp) => { for (let i = 0; i < 160 && start + i < n; i++) x[start + i] += amp * Math.exp(-i / 30) * Math.sin(2 * Math.PI * 650 * i / rate); };
        ring(at, 1); ring(echo, 0.97 + 0.06 * ((p * 7919) % 3 - 1));
    }
    const marks = D.pitchMarks(x, rate, D.trackPitch(x, rate)).filter(m => m.voiced);
    let uneven = 0, count = 0;
    for (let i = 2; i < marks.length; i++) { const a = marks[i].at - marks[i - 1].at, b = marks[i - 1].at - marks[i - 2].at; uneven += Math.abs(Math.log(a / b)); count++; }
    assert.ok(count > 50);
    assert.ok(uneven / count < 0.02, `marks ${(100 * uneven / count).toFixed(1)}% uneven period to period`);
});

test('the voice reports where the take lands in it (for the emotions drawn on the voice)', () => {
    const x = voice(2), timing = {};
    D.transform(x, rate, { speed: 2 }, [], timing);
    assert.ok(Math.abs(timing.toOut(1) - 0.5) < 1e-9 && Math.abs(timing.toIn(0.5) - 1) < 1e-9);
    const sad = {}, moments = [{ start: 0.5, end: 1.5, emotion: 'sad', strength: 1 }];
    const y = D.transform(x, rate, {}, moments, sad);
    assert.ok(Math.abs(sad.toOut(0.4) - 0.4) < 0.01, 'before the moment: unmoved');
    assert.ok(Math.abs(sad.toOut(2) - y.length / rate) < 0.01, 'the end at the end');
    assert.ok(Math.abs(sad.toIn(sad.toOut(1.2)) - 1.2) < 0.005, 'there and back');
});

test('speech runs on several workers on a bigger computer, one on a small one, and comes back in order', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const plan = new Function('cores', 'memoryGb', src.match(/static speechPlan\(cores = 2, memoryGb = 8\) \{([\s\S]*?)\n    \}/)[1]);
    assert.deepEqual(plan(32, 8), { workers: 3, threads: 2 });
    assert.deepEqual(plan(12, 8), { workers: 3, threads: 2 });
    assert.deepEqual(plan(8, 8), { workers: 2, threads: 2 });
    assert.deepEqual(plan(8, 4), { workers: 2, threads: 2 });
    assert.deepEqual(plan(4, 8), { workers: 1, threads: 2 });
    assert.deepEqual(plan(2, 2), { workers: 1, threads: 1 });
    const sentences = new Function('text', src.match(/static sentences\(text\) \{([\s\S]*?)\n    \}/)[1]);
    assert.deepEqual(sentences('One. Two! 三。四？ Five'), ['One.', 'Two!', '三。', '四？', 'Five']);
    assert.match(src, /const k = i % workers\.length, j = Math\.floor\(i \/ workers\.length\)/, 'dealt out in turn, put back in order');
    assert.match(src, /if \(this\._speech\) \{ this\._speech\.close\(\);/, 'let go with the studio');
    assert.match(read('src/forge/VoiceoverStudio/SpeechWorker.js'), /transformersEnv\.backends\.onnx\.wasm\.numThreads = threads;/);
    assert.match(src, /if \(!this\._gpuFailed && await VoiceoverStudio\.speechGpu\(\)\)[\s\S]*?device: 'webgpu', dtype: 'fp32'[\s\S]*?catch \(error\) \{[\s\S]*?this\._gpuFailed = true;[\s\S]*?return this\._speechPool\(cpu\);/, 'on the graphics card when it can, the processor when not');
    assert.match(src, /!adapter \|\| adapter\.isFallbackAdapter\) return false;[\s\S]*?swiftshader/, 'not on a software adapter');
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    assert.match(worker, /const DEVICE = params\.get\('device'\) \|\| 'wasm', DTYPE = params\.get\('dtype'\) \|\| 'fp32';/);
    assert.ok(JSON.parse(read('libs/kokoro/model-files.json')).files.some(f => f.path === 'onnx/model.onnx' && f.size === 325532232), 'the full-precision model the card needs');
    assert.ok(!/enable-features=Vulkan/.test(read('RPGReactor.sh')), 'not on the editor itself: Chromium on Wayland cannot draw through Vulkan (stuck at the splash on the desktop)');
});

test('on Linux the graphics card speaks through a windowless helper process, the editor itself untouched', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(src, /else if \(!this\._gpuFailed && VoiceoverStudio\.helperPossible\(\)\) gpuPlans\.push\(\{[^}]*helper: true \}\);/);
    assert.match(src, /process\.platform === 'linux' && !!process\.env\.DISPLAY/);
    assert.match(src, /spawn\(process\.execPath, \[`--user-data-dir=\$\{profile\}`, '--ozone-platform=x11', '--enable-unsafe-webgpu', '--enable-features=Vulkan', app\]/, 'the switches go to the helper only');
    assert.ok(src.includes('"window":{"show":false}'), 'no window');
    assert.match(src, /if \(m\.type === 'hello' && m\.token === token\)/, 'only the helper it started may talk to it');
    assert.match(src, /fs\.chmodSync\(socketPath, 0o600\)/);
    const page = read('src/forge/VoiceoverStudio/speech-helper.html');
    assert.match(page, /socket\.on\('close', \(\) => nw\.App\.quit\(\)\);/, 'it goes when the studio does');
    assert.match(page, /send\(\{ type: 'hello', token: process\.env\.RR_HELPER_TOKEN \}\)/);
    assert.match(page, /new Worker\(`src\/forge\/VoiceoverStudio\/SpeechWorker\.js\?\$\{process\.env\.RR_HELPER_QUERY/);
    assert.ok(!/enable-features=Vulkan/.test(read('package.json')), 'never on the editor');
});

test('marks in a line to speak become its parts, by id or by the name shown', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const body = src.match(/static parseMarks\(script, translate = s => s, keep = null\) \{([\s\S]*?)\n    \}/)[1];
    const parse = new Function('RRVoiceDSP', 'script', 'translate', 'keep', body);
    const run = (script, translate = s => s, keep = null) => parse(D, script, translate, keep);
    assert.deepEqual(run('[happy] Good morning! [SAD] It is gone. [normal] Anyway.'), {
        parts: [{ text: 'Good morning!', emotion: 'happy' }, { text: 'It is gone.', emotion: 'sad' }, { text: 'Anyway.', emotion: null }], unknown: []
    });
    assert.deepEqual(run('Plain line.'), { parts: [{ text: 'Plain line.', emotion: null }], unknown: [] });
    assert.deepEqual(run('[giddy] Wheee').unknown, ['giddy']);
    assert.equal(run('[giddy] Wheee').parts[0].text, 'Wheee', 'an unknown mark is left out of the speech');
    assert.equal(run('[triste] Se fue.', s => (s === 'Sad' ? 'Triste' : s)).parts[0].emotion, 'sad', 'the name in the editor\'s language');
    // OmniVoice's own sounds stay in the words; its [whisper] part is whispered by the model, not by the effect.
    const omni = run('Ha [laughter] that was close. [whisper] Quiet now. [normal] Done.', s => s, new Set(['laughter', 'sigh']));
    assert.deepEqual(omni.parts, [{ text: 'Ha [laughter] that was close.', emotion: null }, { text: 'Quiet now.', emotion: 'whisper' }, { text: 'Done.', emotion: null }]);
    assert.deepEqual(omni.unknown, []);
    assert.match(src, /emotion === 'whisper' \? voOmniInstruct\(\{ \.\.\.this\.omni, whisper: true \}\)/);
    assert.match(src, /p\.emotion !== 'whisper' && \{ start: bounds\[i\]/, 'no effect laid over a part the model already whispered');
});

test('an emotion edited plays from just before it, not from the start; the Whisper emotion leaves the pitch alone', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(src, /this\._playFromTake = picked \? Math\.max\(0, picked\.start - 0\.4\) : null;/);
    assert.match(src, /const at = this\._toVoice\(from\)[\s\S]*?this\._play\('voice', at > 0 && at < length - 0\.05 \? at : 0\)/);
    const whisper = D.EMOTIONS.find(e => e.id === 'whisper').change;
    assert.deepEqual(Object.keys(whisper).sort(), ['breath', 'volume'], 'no pitch, expression or pace change');
    // The whisper has no pitch: on a 220 Hz voice it holds no 220 Hz peak above its neighbours.
    const rate = 24000, x = new Float32Array(rate);
    for (let i = 0; i < x.length; i++) x[i] = 0.4 * (Math.sin(2 * Math.PI * 220 * i / rate) + 0.5 * Math.sin(2 * Math.PI * 440 * i / rate) + 0.3 * Math.sin(2 * Math.PI * 660 * i / rate));
    let seed = 9; const w = D.whisper(x, rate, () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff));
    const power = f => { let re = 0, im = 0; for (let i = 4000; i < 20000; i++) { re += w[i] * Math.cos(2 * Math.PI * f * i / rate); im += w[i] * Math.sin(2 * Math.PI * f * i / rate); } return re * re + im * im; };
    const at440 = power(440), around = (power(400) + power(480) + power(420) + power(460)) / 4;
    assert.ok(at440 < around * 4, `no harmonic left in the whisper (440 Hz ${at440.toExponential(1)} against ${around.toExponential(1)} around)`);
});

test('the studio: one Play, Play Original by the take, a playhead and time on both waveforms, emotions from marks', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.ok(!src.includes("t('Play Take')"));
    assert.match(src, /rr-vo-play-voice[^\n]*t\('Play Voice'\)/);
    assert.match(src, /rr-vo-play-take[^\n]*t\('Play Original'\)/);
    assert.match(src, /class="rr-vo-time" data-wave="take"/);
    assert.match(src, /class="rr-vo-time" data-wave="voice"/);
    assert.match(src, /node\.start\(0, offset\)/, 'plays from the playhead');
    assert.match(src, /const sizes = setInterval\(/, 'redrawn at the size shown');
    assert.match(src, /parts: marks\.parts\.map\(p => p\.text\)/);
    assert.match(src, /start: bounds\[i\] \/ spoken\.rate, end: bounds\[i \+ 1\] \/ spoken\.rate/);
    assert.match(src, /RRVoiceDSP\.transform\(samples, rate, s, moments, timing\)/);
    assert.match(src, /moments: this\.moments[, }]/, 'kept in the config');
    assert.match(src, /if \(down\.on\.part === 'body'\)[\s\S]*?else if \(down\.on\.part === 'start'\)/, 'a moment is moved by its bar and resized by its edges');
    assert.match(src, /if \(seconds > 0 && wave === 'voice'\) \{\s*const x = s => Math\.min\(w, Math\.max\(0, this\._toVoice\(s\)/, 'emotions are drawn on the voice, where they are heard');
    assert.match(src, /if \(wave !== 'voice' \|\| !this\._bars\) return null;/, 'and dragged there');
    assert.ok(src.indexOf('rr-vo-wave-voice" data-wave') < src.indexOf('class="rr-vo-emotions"'), 'the Emotion row under the voice');
    assert.match(src, /this\.moments\.push\(made\);/, 'a new moment is laid over others, not cut into them');
    assert.match(src, /if \(this\.take && this\._spokenKey === key\) \{ this\._play\('voice', 0\);/, 'an unchanged line is played again, not spoken again');
    assert.match(src, /_warmSpeech\(\) \{/);
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    assert.match(worker, /bounds\.push\(at\);/);
    assert.match(worker, /self\.postMessage\(\{ type: 'spoken', id: message\.id, rate, data, bounds \}/);
});

test('long text on the graphics card: long sentences cut short, broken ones caught, no NaN let through', () => {
    const D = require('../src/forge/VoiceoverStudio/VoiceDSP.js');
    const src = fs.readFileSync(path.join(__dirname, '../src/forge/VoiceoverStudio/VoiceoverStudio.js'), 'utf8');
    const shortPieces = new Function('sentence', 'limit = 140', src.match(/static shortPieces\(sentence, limit = 140\) \{([\s\S]*?)\n    \}/)[1]);
    // A 223-character sentence of the news article that came out as noise on the card (2026-12-12).
    const long = 'Imre Krizmanic, a Student List member of the Parliamentary Committee on Environmental Protection, said large quantities of highly polluting, toxic and carcinogenic substances could have contaminated the air, water and soil.';
    const pieces = shortPieces(long);
    assert.ok(pieces.length >= 2 && pieces.every(p => p.length <= 141), JSON.stringify(pieces));
    assert.equal(pieces.join(' '), long, 'nothing lost or doubled');
    assert.ok(pieces[0].endsWith(','), 'cut after a comma');
    assert.deepEqual(shortPieces('Short and sweet.'), ['Short and sweet.']);
    assert.ok(shortPieces('word '.repeat(80).trim()).every(p => p.length <= 141), 'no comma: cut between words');

    assert.equal(D.broken(new Float32Array([0.2, -0.9, 1.2])), false);
    assert.equal(D.broken(new Float32Array([0.2, 23.13])), true, 'far past full scale');
    assert.equal(D.broken(new Float32Array([0.2, NaN])), true);
    const clean = new Float32Array([0.5, -0.5]);
    assert.equal(D.sanitize(clean), clean, 'a sound take is left as it is');
    assert.deepEqual([...D.sanitize(new Float32Array([NaN, 3, -Infinity, 0.25]))], [0, 1, -1, 0.25]);
    // A NaN in the take must not silence the voice after it.
    const rate = 24000, take = new Float32Array(rate);
    for (let i = 0; i < take.length; i++) take[i] = 0.3 * Math.sin(i * 2 * Math.PI * 140 / rate);
    take[100] = NaN;
    const voice = D.transform(take, rate, D.PRESETS[0].settings || {}, [], {});
    assert.ok(voice.every(Number.isFinite), 'no NaN in the voice');
    assert.match(src, /RRVoiceDSP\.broken\(pieces\[i\]\)[\s\S]*?this\._processorSpeech\(\)\.ask/, 'a broken sentence is spoken again on the processor');
});

test('the waveform ruler keeps its numbers apart at any length', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/forge/VoiceoverStudio/VoiceoverStudio.js'), 'utf8');
    const rrWaveRuler = new Function(src.match(/function rrWaveRuler[\s\S]*?\n}\n/)[0] + '\nreturn rrWaveRuler;')();
    for (const [seconds, width] of [[1, 300], [8, 900], [60, 1160], [432, 400], [432, 1160], [240, 700]]) {
        const r = rrWaveRuler(seconds, width);
        assert.ok(r.label / seconds * width >= 60 || r.label >= seconds, `${seconds} s on ${width} px: numbers ${r.label} s apart`);
        assert.ok(r.label / r.step >= 3 && Number.isInteger(Math.round(r.label / r.step)));
    }
    assert.equal(rrWaveRuler(432, 1160).text(90), '1:30');
    assert.equal(rrWaveRuler(8, 900).text(2), '2s');
});

test('OmniVoice in the studio: voices in its own words, the characters the owner liked, the default where it runs well', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/forge/VoiceoverStudio/VoiceoverStudio.js'), 'utf8');
    const grab = re => src.match(re)[0];
    const env = new Function(grab(/const VO_OMNI = \{[\s\S]*?\n\};/) + '\n' + grab(/const VO_OMNI_CHARACTERS = \[[\s\S]*?\n\];/) + '\n' + grab(/function voCleanOmni[\s\S]*?\n}\n/)
        + grab(/function voOmniInstruct[\s\S]*?\n}\n/) + grab(/function voReadWav[\s\S]*?\n}\n/) + '\nreturn { VO_OMNI, VO_OMNI_CHARACTERS, voCleanOmni, voOmniInstruct, voReadWav };')();
    // Every word is one OmniVoice knows (audio.cpp prompt_builder.cpp).
    const known = new Set(['male', 'female', 'child', 'teenager', 'young adult', 'middle-aged', 'elderly', 'very low pitch', 'low pitch', 'moderate pitch', 'high pitch', 'very high pitch',
        'american accent', 'british accent', 'australian accent', 'chinese accent', 'canadian accent', 'indian accent', 'korean accent', 'portuguese accent', 'russian accent', 'japanese accent']);
    for (const list of Object.values(env.VO_OMNI)) for (const [id] of list) assert.ok(id === '' || known.has(id), id);
    const spy = env.VO_OMNI_CHARACTERS.find(c => c.id === 'spy');
    assert.equal(env.voOmniInstruct(env.voCleanOmni(spy.voice)), 'female, young adult, whisper', 'the whisper the owner called perfect');
    assert.equal(env.voOmniInstruct(env.voCleanOmni(env.VO_OMNI_CHARACTERS.find(c => c.id === 'villain').voice)), 'male, middle-aged, very low pitch, british accent');
    const odd = env.voCleanOmni({ gender: 'robot', age: 'elderly', seed: -4, whisper: 'yes', character: 'nobody' });
    assert.deepEqual([odd.gender, odd.age, odd.seed, odd.whisper, odd.character], ['', 'elderly', 1, false, 'hero'], 'a shared voice from anywhere made safe');
    // The engine's WAV (16-bit) read back.
    const wav = Buffer.alloc(44 + 8); wav.write('RIFF', 0); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(24000, 24); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(8, 40); [0, 16384, -16384, 32767].forEach((v, i) => wav.writeInt16LE(v, 44 + i * 2));
    const read = env.voReadWav(new Uint8Array(wav));
    assert.equal(read.rate, 24000); assert.deepEqual([...read.samples].map(v => +v.toFixed(3)), [0, 0.5, -0.5, 1]);
    assert.match(src, /return omniRuns && RRAudioEngine\.nativeAvailable\(\) \? 'omni' : 'kokoro';/, 'OmniVoice the default where its native engine runs, Kokoro elsewhere');
    assert.match(src, /engine: source\.engine === 'omni'[\s\S]*?omni: voCleanOmni\(source\.omni\)/, 'saved voices keep the engine and the OmniVoice voice');
    assert.match(src, /seed: this\.omni\.seed/, 'one seed: one voice across a line\'s pieces');
});

test('OmniVoice answers that come out broken (drifted, or mostly silent) are asked for again with more steps', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const { voOmniBroken, voNoDrift } = new Function(src.match(/function voOmniBroken[\s\S]*?\n}\n/)[0] + src.match(/function voNoDrift[\s\S]*?\n}\n/)[0] + 'return { voOmniBroken, voNoDrift };')();
    const rate = 24000, speech = new Float32Array(rate * 2);
    let seed = 5; const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    for (let i = 0; i < speech.length; i++) speech[i] = 0.3 * Math.sin(2 * Math.PI * 180 * i / rate) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * i / rate)) + 0.02 * noise();
    assert.equal(voOmniBroken(speech, rate), false, 'speech');
    const whisper = speech.map(() => 0.15 * noise());
    assert.equal(voOmniBroken(whisper, rate), false, 'a whisper is not broken');
    const drifted = speech.map((v, i) => (i > rate ? -0.15 + 0.005 * noise() : v));
    assert.equal(voOmniBroken(drifted, rate), true, 'drifted off zero');
    const silent = speech.map((v, i) => (i > rate * 0.4 ? 0.001 * noise() : v));
    assert.equal(voOmniBroken(silent, rate), true, 'mostly silent');
    const fixed = voNoDrift(speech.map(v => v - 0.1), rate);
    let tail = 0; for (let i = rate; i < fixed.length; i++) tail += fixed[i]; assert.ok(Math.abs(tail / rate) < 0.01, 'drift taken out');
    assert.match(src, /for \(const steps of \[null, '48', '64'\]\)[\s\S]*?if \(!voOmniBroken\(wav\.samples, wav\.rate\)\) break;/);
});
