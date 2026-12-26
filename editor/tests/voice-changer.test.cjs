'use strict';
// The Voiceover Studio's voice changer (owner, 2026-12-16: "if I recorded my voice with the mic, and all the emotion
// and inflections, can it change my voice to one of the voices I pick"): MioCodec through the Forge's audio engine.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editor = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(editor, file), 'utf8');

test('MioCodec is a pack of its own, downloaded when wanted, from our mirror first', () => {
    const Models = require('../src/forge/ForgeModels.js');
    const pack = Models.pack('voice-mio');
    assert.ok(pack); assert.equal(pack.ship, false);
    const manifest = JSON.parse(read('libs/audiocpp/voice-mio-files.json'));
    assert.equal(manifest.family, 'miocodec');
    assert.equal(manifest.files.length, 1);
    assert.match(manifest.files[0].sha256, /^[0-9a-f]{64}$/);
    const urls = pack.urls(manifest, manifest.files[0]);
    assert.match(urls[0], /^https:\/\/rpgreactor\.org\/downloads\/models\/audio\.cpp-gguf\/[0-9a-f]{40}\/miocodec-25hz-44khz-v2-q8_0\.gguf$/);
});

test('the engine knows the voice changer: family miocodec, task vc, native only', () => {
    const engine = read('src/forge/AudioEngine.js');
    assert.match(engine, /mio: \{ pack: 'voice-mio', family: 'miocodec', task: 'vc', web: false \}/);
});

test('the studio changes a recorded or opened line into a chosen voice, from the line itself, one conversion at a time', () => {
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /static revoiceTargets\(\) \{ return \['', 'omni', 'real', 'file'\]; \}/);
    // The voice to become is described as Text to Speech's is (its own settings), accent and voice number too.
    assert.match(studio, /_revoiceOmni\(\) \{ return \{ instruct: voOmniInstruct\(this\.revoice\.omni\), seed: this\.revoice\.omni\.seed \}; \}/);
    assert.match(studio, /data-revoice-omni="\$\{key\}"/);
    assert.match(studio, /_revoiceWanted\(\) \{ return this\.source !== 'speech' && !!this\.revoice\.target && this\._revoiceReady\(\); \}/, 'not for Text to Speech');
    assert.match(studio, /RRAudioEngine\.run\('mio', \{ audio: line, voice_ref: sample \}\)/);
    assert.match(studio, /const run = \(this\._converting \|\| Promise\.resolve\(\)\)\.catch\(\(\) => \{\}\)\.then\(\(\) => this\._convertNow\(\)\);/, 'queued');
    assert.match(studio, /if \(this\._converted && this\._converted\.key === key\) return true;/, 'made once per take and voice');
    // The take stays the line as said (Play Original); the voice is made from the changed one.
    assert.match(studio, /const base = this\._revoiceWanted\(\) && this\._converted && this\._converted\.serial === this\._takeSerial \? this\._converted : this\.take;/);
    // A setting marks the voice out of date; Change Voice makes it (owner, 2026-12-16: no button said how to make one).
    assert.match(studio, /click\('\.rr-vo-revoice-go', \(\) => this\._revoiceAndPlay\(\)\);/);
    assert.ok(!/this\._saveConfig\(\); this\._revoiceAndPlay\(\);/.test(studio), 'no setting remakes the voice by itself');
    assert.match(studio, /this\._takeSerial\+\+; this\._converted = null;/, 'a new take is changed again');
    assert.match(studio, /<div class="rr-vo-revoice"\$\{this\.source === 'speech' \? ' hidden' : ''\}>/);
    // Laid out as Text to Speech's pane: the voice changer picked from a list at its top, its notice under it.
    assert.match(studio, /<span class="rr-vo-engine-label">\$\{t\('Voice changer'\)\}<\/span><div class="rr-mg-picker rr-vo-changer-picker">/);
    assert.match(studio, /const VO_CHANGERS = \[/);
    assert.match(studio, /querySelector\('\[data-pane="speech"\] \.rr-vo-model'\)/, 'the Text to Speech notice is its own');
});

// Accents (owner, 2026-12-16): no voice changer kept the delivery and changed the accent; IndexTTS saying the line
// again, the recording guiding its feeling, was the one picked by ear. Its words come from Cohere Transcribe 2 Nano.
test('the accent changer: IndexTTS and Cohere Transcribe packs, from our mirror first', () => {
    const Models = require('../src/forge/ForgeModels.js');
    for (const [id, file, family, mirror] of [['voice-itts', 'voice-itts-files.json', 'index_tts2', 'audio\\.cpp-gguf'], ['asr-cohere', 'asr-cohere-files.json', 'cohere_asr2', 'audio\\.cpp-gguf']]) {
        const pack = Models.pack(id), manifest = JSON.parse(read('libs/audiocpp/' + file));
        assert.ok(pack); assert.equal(pack.ship, false);
        assert.equal(manifest.family, family);
        assert.match(manifest.files[0].sha256, /^[0-9a-f]{64}$/);
        assert.match(pack.urls(manifest, manifest.files[0])[0], new RegExp(`^https://rpgreactor\\.org/downloads/models/${mirror}/[0-9a-f]{40}/`));
    }
});

test('a model is offered only where the engine build has its family', () => {
    const engine = read('src/forge/AudioEngine.js');
    assert.match(engine, /itts: \{ pack: 'voice-itts', family: 'index_tts2', task: 'tts', web: false,/);
    assert.match(engine, /asr: \{ pack: 'asr-cohere', family: 'cohere_asr2', task: 'asr', web: false \}/);
    assert.match(engine, /if \(!RRForgeModels\.available\(pack\) \|\| !Engine\.builds\(id\)\) return null;/, 'never started with a family it lacks');
    for (const platform of ['linux-x64', 'win32-x64', 'darwin-arm64', 'darwin-x64']) {
        const manifest = JSON.parse(read(`libs/audiocpp/engine-${platform}.json`));
        assert.ok(Array.isArray(manifest.families) && manifest.families.includes('miocodec'), platform);
        if (manifest.families.includes('index_tts2')) assert.ok(manifest.families.includes('cohere_asr2'), `${platform}: the accent changer needs both`);
    }
});

test('the accent changer hears the words once per take, lets them be corrected, and speaks them with the recording as the guide', () => {
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /\{ id: 'itts', title: 'IndexTTS 2\.5', pack: 'voice-itts', extra: \['asr'\],/);
    assert.match(studio, /RRAudioEngine\.run\('asr', \{ audio: line, options: \{ audio_chunk_mode: 'none' \} \}\)/);
    assert.match(studio, /RRAudioEngine\.run\('itts', \{ text: this\._words\.text, voice_ref: sample, audio: line, seed: this\._ittsTake \|\| 1, options: \{ language, emotion_alpha: String\(this\.revoice\.delivery\) \} \}\)/);
    assert.match(studio, /const VO_ITTS_DELIVERY = \[\[1, 'Full'\], \[0\.5, 'Half'\], \[0\.25, 'A little'\], \[0, 'None'\]\];/);
    assert.match(studio, /delivery: VO_ITTS_DELIVERY\.some\(\(\[v\]\) => v === rv\.delivery\) \? rv\.delivery : 0\.25,/, 'A little by default');
    assert.match(studio, /this\.revoice = \{ changer: 'mio', language: '', delivery: 0\.25,/, 'fresh studio starts at A little');
    assert.match(studio, /if \(!this\._words \|\| this\._words\.serial !== this\._takeSerial \|\| !this\._words\.text\)/, 'heard again for a new take or cleared Spoken words');
    assert.match(studio, /this\._words = text \? \{ serial: this\._takeSerial, text, language: voGuessLanguage\(text\) \} : null;/, 'clearing Spoken words resets _words so Change Voice re-transcribes');
    assert.match(studio, /if \(!ok\) return;/, 'failed conversion does not silently play the original recording');
    assert.match(studio, /class="rr-input rr-vo-revoice-words"/);
    assert.match(studio, /const VO_ITTS_LANGUAGES = \{ en: 'English', zh: 'Chinese', ja: 'Japanese', es: 'Spanish', ar: 'Arabic' \};/);
});

// OmniVoice's foreign accents measured as native English (2026-12-16): real speakers instead, and OmniVoice keeps its native ones.
test('real accented voices: v2 single-bundle pack (CC0 + CC-BY-4.0) with dynamic multi-speaker picker', () => {
    const Models = require('../src/forge/ForgeModels.js'), pack = Models.pack('voice-accents');
    const manifest = JSON.parse(read('libs/audiocpp/voice-accents-files.json'));
    assert.ok(pack); assert.equal(pack.ship, false);
    assert.equal(manifest.version, 'v2');
    assert.ok(manifest.files.some(f => f.path === 'voices.json'), 'catalog present');
    assert.ok(manifest.files.some(f => f.path === 'voices.bin' && f.size > 10_000_000), 'bundled Opus audio present');
    for (const f of manifest.files) assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.match(pack.urls(manifest, manifest.files[0])[0], /^https:\/\/rpgreactor\.org\/downloads\/models\/accent-voices\/v2\//);
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.ok(!/VO_OMNI\[key\]\.filter/.test(studio), 'every OmniVoice accent stays offered (owner: nothing taken away)');
    assert.match(studio, /if \(id === 'itts' \|\| this\.revoice\.target === 'real'\) \{ const voices = RRForgeModels\.pack\('voice-accents'\);/, 'downloaded with the changer, and always with IndexTTS');
    assert.match(studio, /if \(id === 'itts' && !this\.revoice\.target\) this\.revoice\.target = 'real';/, 'the accent changer opens on the real voices');
    assert.match(studio, /data-revoice-real="speaker"/, 'multi-speaker selector present');
    assert.match(studio, /rr-vo-revoice-random/, 'random speaker button present');
    assert.match(studio, /_readRealSpeakerBytes\(pack, cat, voice\)/, 'reads byte slice from voices.bin or legacy file');
    // Verify voCleanReal handles speaker number clamping and legacy accent aliases (hindi -> indian, mandarin -> chinese)
    const clean = new Function(studio.match(/const VO_REAL_ACCENTS = \[[\s\S]*?\n\];/)[0] + '\n' + studio.match(/function voCleanReal[\s\S]*?\n\}/)[0] + '\nreturn voCleanReal;')();
    assert.deepEqual(clean({ accent: 'hindi', gender: 'male', speaker: 4 }), { accent: 'indian', gender: 'male', speaker: 4 });
    assert.deepEqual(clean({ accent: 'mandarin', gender: 'female', speaker: 10 }), { accent: 'chinese', gender: 'female', speaker: 10 });
    assert.deepEqual(clean({ accent: 'british', gender: 'female', speaker: 0 }), { accent: 'british', gender: 'female', speaker: 1 });
    // Verify VO_REAL_ACCENTS is sorted alphabetically and every accent + speaker UI term is translated in all 17 non-English locales.
    const accents = new Function(studio.match(/const VO_REAL_ACCENTS = \[[\s\S]*?\n\];/)[0] + '\nreturn VO_REAL_ACCENTS;')();
    const names = accents.map(([, n]) => n);
    assert.deepEqual(names, names.slice().sort((a, b) => a.localeCompare(b, 'en')), 'VO_REAL_ACCENTS sorted alphabetically');
    const vm = require('node:vm');
    const sb = { window: { addEventListener() {}, dispatchEvent() {} }, document: { documentElement: { lang: '', dir: '', setAttribute() {} }, addEventListener() {}, querySelectorAll: () => [], body: null }, localStorage: { getItem: () => null, setItem() {} }, CustomEvent: class {}, console };
    sb.window.document = sb.document; sb.window.localStorage = sb.localStorage;
    const textCatalog = vm.runInNewContext(read('src/I18nReviewedTranslations.js') + '\n' + read('src/I18nManager.js') + '\nRR_TEXT_TRANSLATIONS;', sb);
    const locales = Object.keys(textCatalog);
    assert.equal(locales.length, 17);
    for (const key of [...names, 'Speaker', 'Speaker {n}', 'Random Speaker', 'REC', 'Twenties', 'Bright', 'Deep', 'Export To Folder…', 'License', 'Real named speakers across 30 accents. Speaks English, Chinese, Japanese, Spanish and Arabic.', 'Playing the voice sample.']) {
        for (const loc of locales) assert.ok(textCatalog[loc][key], `missing ${loc} translation for ${key}`);
    }
});

test('Text to Speech offers IndexTTS 2.5 with real named accented speakers', () => {
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /const VO_ENGINES = \[[\s\S]*?\{ id: 'itts', title: 'IndexTTS 2\.5', pack: 'voice-itts', extra: \['voice-accents'\],/);
    assert.match(studio, /data-tts-real="accent"/, 'TTS real accent selector');
    assert.match(studio, /data-tts-real="gender"/, 'TTS real gender selector');
    assert.match(studio, /data-tts-real="speaker"/, 'TTS real speaker selector');
    assert.match(studio, /rr-vo-tts-real-from/, 'TTS speaker detail & license slot');
    assert.match(studio, /rr-vo-tts-real-hear/, 'TTS Hear the Voice button');
    assert.match(studio, /rr-vo-tts-real-random/, 'TTS Random Speaker button');
    assert.ok(!/rr-vo-revoice-again|rr-vo-tts-itts-again/.test(studio), 'no separate Try Another Take button; Change Voice / Generate make a fresh take');
    assert.match(studio, /if \(this\.revoice\.changer === 'itts' && this\._converted && this\._converted\.key === this\._revoiceKey\(\)\)/, 'pressing Change Voice again generates a new IndexTTS take');
    assert.match(studio, /if \(this\._engine\(\) === 'itts'\) \{ await this\._speakItts\(marks\); return; \}/, 'TTS dispatches to _speakItts');
    assert.match(studio, /RRAudioEngine\.run\('itts', \{ text: piece\.text, voice_ref: sample, seed: this\.itts\.seed \|\| 1, options: \{ language \} \}\)/, 'TTS runs IndexTTS without mic audio');
});

// Owner, 2026-12-16: pressing buttons while a voice was being made played the old voice with the new one on top.
test('only the latest request plays, and starting a sound stops every other', () => {
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /const ticket = this\._playTicket = \(this\._playTicket \|\| 0\) \+ 1;/, 'Play takes a ticket');
    assert.match(studio, /if \(!this\._shown \|\| ticket !== this\._playTicket\) return;\n\s+this\._stop\(\);/, 'a later Play wins, and what started meanwhile is stopped');
    assert.match(studio, /_stop\(\) \{\n\s+if \(this\._sampleNode\) \{/, 'Stop stops Hear the Voice too');
    assert.match(studio, /if \(run !== this\._revoiceRun\) return; \/\/ a later request plays its own voice/, 'a queued Change Voice does not play over the next');
});

test('reference WAV cache lives in OS cache dir outside project folders and prunes LRU', () => {
    const os = require('node:os');
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /static revoiceCacheDir\(\.\.\.parts\)/, 'shared cache dir helper exists');
    assert.match(studio, /VoiceoverStudio\.pruneRevoiceCache\(cacheDir\)/, 'cache is pruned after writes');
    assert.ok(!studio.includes("this._dir('revoice', `ref-real-"), 'real speaker WAVs are not written into project revoice folder');

    const vm = require('node:vm');
    const VoiceoverStudio = vm.runInNewContext(studio + '\n;VoiceoverStudio;', { window: {}, require, process, console });
    const cacheDir = VoiceoverStudio.revoiceCacheDir();
    assert.ok(cacheDir.includes('voice-ref'), 'cache dir is dedicated to voice-ref');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-vo-cache-'));
    try {
        for (let i = 1; i <= 5; i++) {
            const p = path.join(tmp, `ref-real-british-male-0${i}.wav`);
            fs.writeFileSync(p, 'RIFF');
            const t = new Date(Date.now() - (10 - i) * 10000);
            fs.utimesSync(p, t, t);
        }
        fs.writeFileSync(path.join(tmp, 'line.wav'), 'RIFF');
        const removed = VoiceoverStudio.pruneRevoiceCache(tmp, 3);
        assert.equal(removed, 2, 'prunes oldest 2 of 5 ref WAVs');
        const kept = fs.readdirSync(tmp).sort();
        assert.deepEqual(kept, [
            'line.wav',
            'ref-real-british-male-03.wav',
            'ref-real-british-male-04.wav',
            'ref-real-british-male-05.wav'
        ]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
