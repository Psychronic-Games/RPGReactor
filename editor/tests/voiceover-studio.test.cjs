'use strict';
// The Forge's Voiceover Studio (2026-12-11): the voice changer, recipes, text to speech and Save As.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const D = require('../src/forge/VoiceoverStudio/VoiceDSP.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

/** A voice-like test signal: glottal pulses gliding 110 to 150 Hz through three formants. */
function voice(rate = 48000, seconds = 2) {
    const n = rate * seconds, x = new Float32Array(n);
    const res = (f, bw) => { const r = Math.exp(-Math.PI * bw / rate); return { c: 2 * r * Math.cos(2 * Math.PI * f / rate), r2: -r * r, y1: 0, y2: 0 }; };
    const formants = [res(700, 90), res(1200, 110), res(2600, 160)];
    let phase = 0;
    for (let i = 0; i < n; i++) {
        phase += (110 + 40 * i / n) / rate;
        let e = 0; if (phase >= 1) { phase -= 1; e = 1; }
        let y = 0; for (const r of formants) { const v = e + r.c * r.y1 + r.r2 * r.y2; r.y2 = r.y1; r.y1 = v; y += v; }
        x[i] = y * 0.02;
    }
    return x;
}
const median = f0 => { const v = [...f0].filter(z => z > 0).sort((a, b) => a - b); return v[v.length >> 1]; };
/** The strongest frequency between 300 and 1600 Hz in a stretch of the middle: the first formant. */
function firstFormant(x, rate) {
    let best = 0, at = 0;
    for (let f = 300; f < 1600; f += 20) {
        let re = 0, im = 0;
        for (let i = 0; i < 8192; i++) { const w = 2 * Math.PI * f * i / rate; re += x[i + 20000] * Math.cos(w); im += x[i + 20000] * Math.sin(w); }
        if (re * re + im * im > best) { best = re * re + im * im; at = f; }
    }
    return at;
}

test('pitch is tracked, and moved an octave either way without moving the formants or the length', () => {
    const rate = 48000, x = voice(rate);
    assert.ok(Math.abs(median(D.trackPitch(x, rate).f0) - 130) < 4);
    for (const [semitones, want] of [[12, 260], [-12, 65]]) {
        const y = D.transform(x, rate, { pitch: semitones });
        assert.ok(Math.abs(median(D.trackPitch(y, rate).f0) - want) < want * 0.04, `pitch ${semitones}`);
        assert.ok(Math.abs(y.length - x.length) < rate * 0.01);
        assert.ok(Math.abs(firstFormant(y, rate) - firstFormant(x, rate)) <= 60, 'the formant stays');
    }
});

test('size moves the formants and keeps the pitch; speed changes the length only', () => {
    const rate = 48000, x = voice(rate), f1 = firstFormant(x, rate);
    const bigger = D.transform(x, rate, { size: 6 }), smaller = D.transform(x, rate, { size: -6 });
    assert.ok(firstFormant(bigger, rate) < f1 * 0.8 && firstFormant(smaller, rate) > f1 * 1.2);
    for (const y of [bigger, smaller]) assert.ok(Math.abs(median(D.trackPitch(y, rate).f0) - 130) < 6);
    const fast = D.transform(x, rate, { speed: 1.5 });
    assert.ok(Math.abs(fast.length / x.length - 1 / 1.5) < 0.02);
    assert.ok(Math.abs(median(D.trackPitch(fast, rate).f0) - 130) < 6);
});

test('settings and recipes from anywhere are cleaned; presets are valid settings', () => {
    const s = D.clean({ pitch: 99, size: 'x', speed: 0.1, metal: -3, unknown: 5 });
    assert.equal(s.pitch, 24); assert.equal(s.size, 0); assert.equal(s.speed, 0.5); assert.equal(s.metal, 0); assert.ok(!('unknown' in s));
    assert.ok(D.isPlain(D.clean({})));
    for (const p of D.PRESETS) assert.deepEqual(D.clean(p.settings), D.clean(D.clean(p.settings)), p.id);
    assert.equal(new Set(D.PRESETS.map(p => p.id)).size, D.PRESETS.length);
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const clean = new Function('RRVoiceDSP', src.match(/const VO_REAL_ACCENTS = \[[\s\S]*?\n\];/)[0] + '\n' + src.match(/function voCleanReal[\s\S]*?\n\}/)[0] + '\n'
        + src.match(/const VO_ITTS_LANGUAGES = [^\n]*\n/)[0] + src.match(/function voCleanItts[\s\S]*?\n\}/)[0] + '\n'
        + src.match(/const VO_SPEAKERS = [\s\S]*?\n\];/)[0] + '\n' + src.match(/const VO_LANGUAGES = [^\n]*\n/)[0] + 'const VO_SPEAKER_IDS = new Set(VO_SPEAKERS.flatMap(g => g.voices.map(v => v[0])));\n'
        + src.match(/const VO_OMNI = \{[\s\S]*?\n\};/)[0] + '\n' + src.match(/const VO_OMNI_CHARACTERS = \[[\s\S]*?\n\];/)[0] + '\n' + src.match(/function voCleanOmni[\s\S]*?\n\}\n/)[0]
        + src.match(/function voCleanRecipe\(raw\) \{[\s\S]*?\n\}/)[0] + '\nreturn voCleanRecipe;')(D);
    const r = clean({ settings: { pitch: -40 }, script: 7, speaker: 'nobody', speakerSpeed: 9 });
    assert.equal(r.settings.pitch, -24); assert.equal(r.script, ''); assert.equal(r.speaker, 'am_michael'); assert.equal(r.speakerSpeed, 2);
    assert.equal(r.language, '');
    assert.equal(clean({ language: 'j' }).language, 'j');
    assert.equal(clean({ language: 'toString' }).language, '');
    const ri = clean({ engine: 'itts', itts: { real: { accent: 'british', gender: 'male', speaker: 3 }, language: 'en', seed: 5 } });
    assert.equal(ri.engine, 'itts');
    assert.deepEqual(ri.itts, { real: { accent: 'british', gender: 'male', speaker: 3 }, language: 'en', seed: 5 });
});

test('trim and level', () => {
    const rate = 1000, x = new Float32Array(3000); for (let i = 1000; i < 2000; i++) x[i] = Math.sin(i) * 0.5;
    const t = D.trim(x, rate, 0.02, 0.05);
    assert.ok(t.length >= 1000 && t.length <= 1110);
    const l = D.level(Float32Array.from([0.1, -0.2]), 0, 0.8);
    assert.ok(Math.abs(Math.abs(l[1]) - 0.8) < 1e-6);
});

test('the tool is in the Forge and the Workshop, and its speech runs on a worker that closes its sentence splitter', () => {
    const forge = read('src/forge/ForgeManager.js');
    assert.match(forge, /id: 'voiceover-studio',[\s\S]*?ctor: \(\) => new VoiceoverStudio\(\),\s*getter: 'voiceoverStudio'/);
    assert.match(read('src/steam/WorkshopItems.js'), /voice: \{ tag: 'Voice', label: 'Voice',[^}]*folder: \['forge', 'voiceover_studio', 'designs'\], tool: 'voiceover-studio'/);
    const index = read('index.html');
    for (const file of ['src/forge/ForgeSaveAs.js', 'src/forge/VoiceoverStudio/VoiceDSP.js', 'src/forge/VoiceoverStudio/VoiceoverStudio.js']) assert.ok(index.includes(`<script src="${file}"></script>`), file);
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    assert.match(worker, /splitter\.push\(text\);\s*splitter\.close\(\);/);
    assert.match(worker, /const LIBS = new URL\('\.\.\/\.\.\/\.\.\/libs\/kokoro\/', import\.meta\.url\)\.href;[\s\S]*env\.wasmPaths = LIBS;/);
    for (const file of ['kokoro.web.js', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'libs', 'kokoro', file)), file);
    const tool = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(tool, /builder: 'voice', version: VO_DESIGN_VERSION, recipe: this\.designRecipe\(\)/);
    assert.match(tool, /if \(!data \|\| typeof data !== 'object' \|\| data\.builder !== 'voice'\) throw/);
});

test('Save As writes inside the chosen folder only; the model and effect tools export to a folder', () => {
    const S = require('../src/forge/ForgeSaveAs.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-saveas-'));
    try {
        const written = S.writeFiles(dir, [{ name: 'Hero/Hero.glb', data: Buffer.from('glb') }, { name: 'Hero/thumbnail.png', data: Buffer.from('png') }]);
        assert.equal(written.length, 2);
        assert.equal(fs.readFileSync(path.join(dir, 'Hero', 'Hero.glb'), 'utf8'), 'glb');
        assert.throws(() => S.writeFiles(dir, [{ name: '../escape.txt', data: 'x' }]));
        assert.equal(S.withExtension('/a/line', '.ogg'), '/a/line.ogg');
        assert.equal(S.withExtension('/a/line.OGG', '.ogg'), '/a/line.OGG');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const character = read('src/forge/Character3D/Character3DBuilder.js');
    assert.match(character, /const folder = path\.join\(outside \|\| this\._charactersDir\(\), name\)/);
    assert.match(character, /if \(outside\) return true;\s*window\.dispatchEvent\(new CustomEvent\('rr-models-changed'/);
    const prop = read('src/forge/Props/PropBuilder.js');
    assert.match(prop, /const folder = path\.join\(outside \|\| this\._propsDir\(\), name\)/);
    assert.match(prop, /if \(outside\) \{ this\._status\(this\._t\('Saved to \{path\}\.'/);
    assert.match(read('src/forge/EffekseerGenerator/EffekseerGenerator.js'), /const effectsDir = outside \|\| path\.join\(project\.path, 'effects'\);/);
    for (const [file, cls] of [['src/forge/Character3D/Character3DBuilder.js', 'rr-c3d-save-to'], ['src/forge/Props/PropBuilder.js', 'rr-prop-save-to'], ['src/forge/EffekseerGenerator/EffekseerGenerator.js', 'rr-efk-export-to']]) {
        assert.match(read(file), new RegExp(`(?:q|querySelector)\\('\\.${cls}'\\)\\?\\.addEventListener\\('click', \\(\\) => RRForgeSaveAs\\.folder\\(`), file);
    }
});

test('live microphone waveform level responds smoothly to speech and Record pane wires the live canvas', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const voLiveLevel = new Function(src.match(/function voLiveLevel\(samples\) \{[\s\S]*?\n\}/)[0] + '\nreturn voLiveLevel;')();
    assert.deepEqual(voLiveLevel(null), { peak: 0, rms: 0, level: 0 });
    assert.deepEqual(voLiveLevel(new Float32Array(64)), { peak: 0, rms: 0, level: 0 });
    const quiet = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.2) * 0.05);
    const loud = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.2) * 0.5);
    const hot = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.2) * 0.95);
    const q = voLiveLevel(quiet), l = voLiveLevel(loud), h = voLiveLevel(hot);
    assert.ok(q.level > 0.1 && q.level < l.level, `quiet speech animates visibly (${q.level} < ${l.level})`);
    assert.ok(l.level > 0.7 && l.level <= 1, `normal speech fills the monitor (${l.level})`);
    assert.ok(h.peak >= 0.9 && h.level === 1, `loud peaks clamp cleanly (${h.peak}, ${h.level})`);
    assert.match(src, /<canvas class="rr-vo-live-wave"/);
    assert.match(src, /this\._drawLiveWave\(levels, history, true, elapsed\)/);
    assert.match(src, /liveCanvas\.classList\.add\('is-recording'\)/);
    assert.match(src, /liveCanvas\.classList\.remove\('is-recording'\)/);
    assert.match(src, /class="rr-btn-chip rr-vo-play-voice"/);
    assert.match(src, /class="rr-btn-chip rr-vo-save-take"/);
    assert.match(src, /class="rr-vo-loop"/);
    assert.match(src, /class="rr-btn-chip rr-vo-params-random"/);
    assert.match(src, /class="rr-btn-chip rr-vo-params-reset"/);
    assert.match(src, /click\('\.rr-vo-play-voice', \(\) => this\._play\('voice'\)\);/);
    assert.match(src, /click\('\.rr-vo-save-take', \(\) => this\._save\(true, 'take'\)\);/);
    assert.match(src, /volume: this\.settings\.volume/, 'Randomize preserves user Volume');
    assert.match(src, /_swapLiveVoice\(buffer, at\)/, 'live crossfade morphing during playback');
    assert.match(src, /this\._saveSlot\(this\.source\);\n\s+this\.source = b\.dataset\.source;\n\s+this\._loadSlot\(this\.source\);/, 'source tabs isolate takes and stop playback on switch');
    assert.match(src, /class="rr-vo-recordings-bar"/, 'compact Recordings bar present');
    assert.match(src, /class="rr-select rr-vo-rec-folder"/, 'Recordings folder selector present');
    assert.match(src, /class="rr-input rr-vo-rec-search"/, 'searchable Recordings dropdown present');
    assert.match(src, /class="rr-btn-chip rr-vo-rec-open-folder"/, 'open recordings folder button present');
    assert.match(src, /this\._addRecording\(samples, decoded\.sampleRate\);/, 'new recordings saved to history');
    assert.match(src, /data-rec-open=/, 'per-recording OS show-in-folder action present');
    assert.match(src, /data-rec-rename=/, 'recording rename action present');
    assert.match(src, /data-rec-move=/, 'recording move-to-folder action present');
    assert.match(src, /_pickMoveFolder\(rec\)/, 'move-to-folder picker lists existing folders + new folder option');
    assert.match(src, /_recFileStem\(rec\)/, 'human-readable truncated recording WAV filename helper present');
    assert.match(src, /_syncRecordingFile\(rec/, 'recording WAV file stays synced with clip name/description and folder');
    assert.match(src, /data-rec-delete=/, 'individual recording delete button present');
});
