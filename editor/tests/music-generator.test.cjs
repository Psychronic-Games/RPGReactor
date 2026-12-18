'use strict';
// Forge › Music Generator and the audio engine it runs: models chosen by the user and downloaded when chosen (never in
// a package), requests shaped for each model, loops cross-faded, and the engine native where installed, the browser
// build (WebGPU) otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const editor = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(editor, file), 'utf8');

/** The Music Generator class, loaded without a browser (its page code only runs when rendered). */
function loadGenerator(window = {}) {
    const fn = new Function('window', 'rrEscapeHtml', 'sfxSafeFileName', 'require', read('src/forge/MusicGenerator/MusicGenerator.js') + '\nreturn MusicGenerator;');
    return fn(window, s => s, s => s, require);
}
/** Enough of AudioBuffer for the loop. */
class FakeBuffer {
    constructor({ length, sampleRate, numberOfChannels }) { this.length = length; this.sampleRate = sampleRate; this.numberOfChannels = numberOfChannels; this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length)); }
    getChannelData(c) { return this.data[c]; }
    get duration() { return this.length / this.sampleRate; }
}

test('the user chooses the model; the music models are downloaded when chosen and never put in a package', () => {
    const Generator = loadGenerator();
    assert.deepEqual(Generator.MODELS.map(m => m.id), ['sa3', 'sa3m', 'ace', 'mrt2', 'mrt3', 'acem', 'hm', 'mm3', 'yue2']);
    assert.ok(Generator.STYLES.length >= 16 && Generator.STYLES.every(s => s.prompt && s.bpm && s.seconds));
    const Models = require('../src/forge/ForgeModels.js');
    const music = ['music-sa3', 'music-sa3m', 'music-ace', 'music-yue2', 'music-mrt2', 'music-mrt3', 'music-acem', 'music-hm', 'music-mm3'];
    for (const id of [...music, 'voice-omni', 'audio-engine']) assert.equal(Models.pack(id).ship, false, id);
    for (const id of [...music, 'voice-omni']) {
        const manifest = Models.manifest(Models.pack(id), editor);
        for (const entry of manifest.files) {
            assert.match(entry.sha256, /^[0-9a-f]{64}$/, `${id} ${entry.path}`);
            const urls = Models.pack(id).urls(manifest, entry);
            assert.match(urls[0], /^https:\/\/rpgreactor\.org\/downloads\/models\/[\w.-]+\/[0-9a-f]{40}\//, `${id}: our server first`);
            assert.match(urls[1], new RegExp(`^https://huggingface\\.co/${entry.repo || manifest.repo}/resolve/[0-9a-f]{40}/`));
        }
    }
    // YuE2 is a folder: its settings files sit in a subfolder the engine reads from the folder given.
    assert.ok(Models.manifest(Models.pack('music-yue2'), editor).files.some(f => f.path === 'sidecars/yue2-qwen.tiktoken'));
    assert.match(read('src/forge/AudioEngine.js'), /yue2: \{ pack: 'music-yue2', family: 'yue2', task: 'gen', web: false, folder: true \}/);
    assert.match(read('libs/audiocpp/engine-linux-x64.json'), /yue2/, 'the engine is built with YuE2');
    const engine = JSON.parse(read('libs/audiocpp/engine-linux-x64.json'));
    assert.equal(engine.files[0].executable, true);
    assert.ok(fs.statSync(path.join(editor, 'libs/audiocpp/web/audiocpp_cli.wasm')).size > 1e6, 'the browser engine ships with the editor');
    assert.match(read('build-scripts/dist-editor-worker.js'), /if \(name !== 'web' && fs\.statSync/, 'packaging keeps it');
});

test('requests: Stable Audio hears the tempo in its description; ACE-Step gets tempo, key and lyrics as options', () => {
    const Generator = loadGenerator(), g = new Generator();
    Object.assign(g, { model: 'sa3', prompt: 'calm village theme', bpm: 90, seconds: 30, loopMode: 'off' });
    assert.deepEqual(g._request(7), { text: 'calm village theme, 90 BPM', duration_seconds: 30, seed: 7 });
    g.loopMode = 'loop';
    assert.equal(g._request(7).duration_seconds, 51, 'a loop is cut from inside a take half as long again');
    Object.assign(g, { model: 'ace', prompt: 'power ballad', bpm: 120, keyscale: 'D minor', instrumental: false, lyrics: '[verse] hold the line', seconds: 300, loopMode: 'off' });
    assert.deepEqual(g._request(3), { text: 'power ballad', duration_seconds: 240, seed: 3, lyrics: '[verse] hold the line', options: { bpm: '120', keyscale: 'D minor', use_cot_caption: 'false' } });
    g.instrumental = true;
    assert.equal(g._request(3).lyrics, '[Instrumental]');
});

/** A made-up track: a quiet 4 s opening, then a 4-bar phrase at `bpm` (kick, snare, a bass line) repeated, then a 5 s fade. */
function madeTrack(bpm, rate = 22050) {
    const beat = 60 / bpm, phrase = 16 * beat, seconds = 4 + phrase * 4 + 5, n = Math.round(seconds * rate);
    const x = new Float32Array(n);
    let seed = 3; const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    const notes = [55, 55, 65.4, 73.4, 55, 82.4, 73.4, 65.4, 55, 55, 49, 55, 65.4, 73.4, 98, 82.4];
    for (let i = 0; i < n; i++) {
        const t = i / rate, inLoop = t - 4;
        let v = 0.05 * Math.sin(2 * Math.PI * 220 * t) * Math.min(1, t / 4) * 0.3;
        if (inLoop >= 0) {
            const b = inLoop / beat, k = b % 1, which = Math.floor(b) % 16;
            if (Math.floor(b) % 2 === 0) v += 0.6 * Math.sin(2 * Math.PI * 60 * k * beat) * Math.exp(-k * beat * 30);       // kick
            else v += 0.3 * noise() * Math.exp(-k * beat * 25);                                                                // snare
            v += 0.25 * Math.sin(2 * Math.PI * notes[which] * t);                                                               // bass
        }
        const fade = Math.min(1, Math.max(0, (seconds - t) / 5));
        x[i] = v * (t > seconds - 5 ? fade : 1);
    }
    return { x, rate, beat, phrase, seconds };
}

test('a seamless loop is found inside the take: after its opening, before its fade, whole bars, the cut where the music goes on', () => {
    const F = require('../src/forge/MusicGenerator/LoopFinder.js');
    for (const bpm of [140, 96]) {
        const { x, rate, beat } = madeTrack(bpm);
        const r = F.find([x], rate, { bpm });
        assert.ok(r, `${bpm} BPM: a loop`);
        assert.ok(Math.abs(r.bpm - bpm) < 1.5, `tempo ${r.bpm.toFixed(1)} for ${bpm}`);
        const start = r.start / rate, end = r.end / rate, bars = (end - start) / (4 * beat);
        assert.ok(start >= 4 - beat, `starts after the opening (${start.toFixed(2)} s)`);
        assert.ok(end <= x.length / rate - 4, `ends before the fade (${end.toFixed(2)} s)`);
        assert.ok(Math.abs(bars - Math.round(bars)) < 0.02, `whole bars (${bars.toFixed(3)})`);
        // The phrase is 4 bars: a loop of whole phrases lands where the music repeats itself.
        assert.equal(Math.round(bars) % 4, 0, `${Math.round(bars)} bars: whole phrases`);
    }
    // Without a tempo: found from the track.
    const { x, rate } = madeTrack(140);
    assert.ok(Math.abs(F.find([x], rate, {}).bpm - 140) < 1.5);
    // Too short for a loop: none, and the generator blends the end into the start instead.
    assert.equal(F.find([new Float32Array(rate * 3)], rate, {}), null);
});

test('the generator plays and saves the loop: only the loop, or the opening and then the loop, written where the game reads it', () => {
    const Generator = loadGenerator({ RRLoopFinder: require('../src/forge/MusicGenerator/LoopFinder.js') }), g = new Generator();
    global.AudioBuffer = FakeBuffer;
    try {
        const { x, rate } = madeTrack(140), buffer = new FakeBuffer({ length: x.length, sampleRate: rate, numberOfChannels: 1 });
        buffer.getChannelData(0).set(x);
        Object.assign(g, { takes: [{ buffer }], picked: 0, bpm: 140, seconds: 30, loopMode: 'loop' });
        const L = g._loopedTake(), P = L.found;
        assert.ok(P, 'a loop found');
        assert.equal(L.buffer.length, P.end - P.start, 'only the loop');
        assert.equal(L.start, 0);
        const y = L.buffer.getChannelData(0);
        assert.ok(Math.abs(y[0] - x[P.start]) < 1e-6, 'it starts at the loop');
        assert.ok(Math.abs(y[y.length - 1] - x[P.start - 1]) < 1e-3, 'and its last sample leads into its first, as the take did');
        g.loopMode = 'intro';
        const I = g._loopedTake();
        assert.equal(I.buffer.length, P.end, 'the opening and the loop');
        assert.equal(I.startSample, P.start);
        g.loopMode = 'off';
        assert.equal(g._loopedTake().buffer, buffer);
    } finally { delete global.AudioBuffer; }
    // Saved with the loop: FLAC and OGG comments, a WAV sampler chunk; the game reads all three.
    const X = require('../src/forge/SoundEffectGenerator/AudioExport.js');
    const small = { length: 6000, numberOfChannels: 2, sampleRate: 1000, getChannelData: () => new Float32Array(6000).map((_, i) => Math.sin(i / 5) * 0.5) };
    const flac = Buffer.from(X.encodeFlac(small, { start: 1000, length: 4000 }));
    assert.ok(flac.includes('LOOPSTART=1000') && flac.includes('LOOPLENGTH=4000'));
    const wav = Buffer.from(X.encodeWav(small, { start: 1000, length: 4000 }));
    const smpl = wav.indexOf('smpl');
    assert.ok(smpl > 0 && wav.readUInt32LE(smpl + 8 + 44) === 1000 && wav.readUInt32LE(smpl + 8 + 48) === 5000);
    assert.ok(Buffer.from(X.opusTags(undefined, ['LOOPSTART=1', 'LOOPLENGTH=2'])).includes('LOOPLENGTH=2'));
});

test('controls: how closely it follows the description, safe to experimental, who sings; only what was moved is sent', () => {
    const Generator = loadGenerator(), g = new Generator();
    Object.assign(g, { model: 'sa3', prompt: 'cave', bpm: '', seconds: 30 });
    assert.equal(g._request(1).options, undefined, 'the model\'s own settings: nothing sent');
    g.tune.sa3.follow = 75;
    assert.deepEqual(g._request(1).options, { guidance_scale: '1.75' }, '75%: half way from its own 1 to 2.5');
    g.tune.sa3.follow = 0;
    assert.deepEqual(g._request(1).options, { guidance_scale: '0.4' });
    g.tune.sa3.follow = 50;
    assert.equal(g._request(1).options, undefined, '50% is the model\'s own: nothing sent');
    const sa3 = Generator.MODELS[0];
    assert.ok(sa3.follow.max <= 2.5, 'past 2.5 Stable Audio squashes and clips (measured)');
    for (const m of Generator.MODELS) for (const key of ['follow', 'wild']) if (m[key]) { assert.equal(Generator.valueAt(50, m[key]), m[key].value, `${m.id} ${key}: 50% is its own`); assert.equal(Generator.valueAt(0, m[key]), m[key].min); assert.equal(Generator.valueAt(100, m[key]), m[key].max); assert.ok(m[key].min < m[key].value && m[key].value < m[key].max, `${m.id} ${key}: room both ways`); }
    assert.equal(sa3.wild, undefined, 'Stable Audio has no safe-to-experimental setting');
    Object.assign(g, { model: 'ace', prompt: 'rock anthem', instrumental: false, lyrics: '[verse] go', vocals: 'female' });
    g.tune.ace = { follow: 75, wild: 100 };
    const r = g._request(2);
    assert.equal(r.text, 'rock anthem, female vocals');
    assert.equal(r.options.lm_guidance_scale, '3'); assert.equal(r.options.lm_temperature, '1.3');
    g.prompt = 'rock anthem with a gritty male singer';
    assert.equal(g._request(2).text, 'rock anthem with a gritty male singer', 'a description that names the voice is left alone');
});

test('takes are kept with the project (FLAC) and styles of the user\'s own can be saved and searched', () => {
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /RRAudioExport\.encodeOffThread\(take\.buffer, 'flac'\)/);
    assert.match(src, /this\._dir\('takes', 'takes\.json'\)/);
    assert.match(src, /_writeTakeList\(\)[\s\S]*?fs\.rmSync/, 'a removed take\'s file goes too');
    const Generator = loadGenerator(), g = new Generator();
    g._t = s => s;
    g.myStyles = [{ id: 'my-1', name: 'Swamp Boss', prompt: 'murky bayou blues boss fight, slide guitar', bpm: 100, seconds: 60, keyscale: '' }];
    g.search = 'bayou';
    let html = g._renderStyles();
    assert.ok(html.includes('Swamp Boss') && !html.includes('data-style="battle"'), 'found by its description');
    g.search = 'cyber';
    html = g._renderStyles();
    assert.ok(html.includes('data-style="cyber"') && !html.includes('Swamp Boss'));
    const X = require('../src/forge/SoundEffectGenerator/AudioExport.js');
    assert.ok(X.FORMATS.some(f => f.id === 'flac' && f.extension === '.flac'), 'FLAC in every Forge format list');
});

test('the engine: native where installed (a hidden server on a private socket), the browser build otherwise', () => {
    const src = read('src/forge/AudioEngine.js');
    assert.match(src, /Engine\.formFor = function\(modelId\) \{\s*return Engine\.nativeAvailable\(\) && !\(Engine\.forceWeb && Engine\.MODELS\[modelId\]\.web\) \? 'native' : 'web';/);
    assert.match(src, /ace: \{ pack: 'music-ace', family: 'ace_step', task: 'gen', web: false \}/, 'ACE-Step\'s 6 GB is beyond the browser build');
    assert.match(src, /spawn\(binary, \['--config', configPath, '--no-ui', '--log-file', logPath\]/, 'its progress log read for the stage a take is at');
    assert.match(src, /fs\.chmodSync\(address\.socket, 0o600\)/);
    assert.match(src, /if \(started\.backend === 'cpu'\) throw error;[\s\S]*?Engine\.start\(\{ backend: 'cpu' \}\)/, 'the card failing, the processor');
    assert.match(src, /for \(const gpu of \['metal', 'vulkan'\]\)/, 'Metal on a Mac, Vulkan elsewhere');
    global.window = undefined;
    const Engine = require('../src/forge/AudioEngine.js');
    assert.deepEqual(Engine.commandLine('sa3', { text: 'cave', duration_seconds: 20, seed: 4, options: { bpm: '80' } }).filter((_, i, a) => !['--threads'].includes(a[i - 1]) && a[i] !== '--threads'),
        ['--task', 'gen', '--family', 'stable_audio', '--model', '/model.gguf', '--backend', 'webgpu', '--out', '/out.wav', '--text', 'cave', '--duration-seconds', '20', '--seed', '4', '--request-option', 'bpm=80']);
    assert.equal(Engine.binaryName('win32'), 'audiocpp_server.exe');
    assert.equal(Engine.binaryName('darwin'), 'audiocpp_server');
    const workflow = fs.readFileSync(path.join(editor, '..', '.github/workflows/build-audio-engine.yml'), 'utf8');
    for (const artifact of ['audio-engine-linux-x64', 'audio-engine-win32-x64', 'audio-engine-darwin-${{ matrix.arch }}']) assert.ok(workflow.includes(`name: ${artifact}`), `the build names its files as Models.platform() does: ${artifact}`);
    const worker = read('src/forge/AudioEngineWorker.js');
    assert.match(worker, /self\.postMessage\(\{ type: 'chunk', offset, length \}\)/, 'the model comes in pieces (a 1.35 GB file handed over whole crashed NW.js)');
    assert.match(worker, /adapter\.features\.has\('shader-f16'\)/);
});

test('the tool is in the Forge, its scripts load, and its text is translated', () => {
    assert.match(read('src/forge/ForgeManager.js'), /id: 'music-generator',[\s\S]*?ctor: \(\) => new MusicGenerator\(\),\s*getter: 'musicGenerator'/);
    const index = read('index.html');
    for (const file of ['src/forge/ForgeModels.js', 'src/forge/AudioEngine.js', 'src/forge/MusicGenerator/MusicGenerator.js']) assert.ok(index.includes(`<script src="${file}"></script>`), file);
    const i18n = read('src/I18nManager.js');
    assert.equal((i18n.match(/'menu\.musicGenerator': '/g) || []).length, 18);
    assert.equal((i18n.match(/'forge\.musicGenerator\.description': '/g) || []).length, 18);
    assert.ok(!/\.slice\(0, \d+\) \+ '…'/.test(read('src/forge/MusicGenerator/MusicGenerator.js')), 'no text cut short with …');
});

test('the model is picked from a list with Download or Delete beside each; YuE2 sings lyrics in a style', () => {
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /data-get="\$\{o\.id\}"/, 'Download beside a model not on this computer');
    assert.match(src, /data-delete="\$\{o\.id\}"/, 'Delete beside one that is');
    assert.match(src, /await RRDialog\.confirm\(this\._t\('Delete \{name\} from this computer\?/, 'Delete asks first');
    assert.match(read('src/forge/ForgeModels.js'), /Models\.remove = function\(pack\) \{\s*const dir = Models\.userDir\(pack\);/, 'only the user\'s models folder');
    const Generator = loadGenerator(), g = new Generator();
    Object.assign(g, { model: 'yue2', prompt: 'synthwave metal, heavy guitars', bpm: 150, lyrics: '[verse] Through the neon rain', vocals: 'male', seed: 4, seconds: 60, loopMode: 'off', instrumental: false });
    const r = g._request(4);
    assert.deepEqual(r, { text: '[verse] Through the neon rain', lyrics: '[verse] Through the neon rain', seed: 4,
        options: { style: 'synthwave metal, heavy guitars, 150 BPM, male vocals', cot: 'off', semantic_max_tokens: '1500', semantic_min_tokens: '1350' } }, 'a minute: 1500 tokens (measured: exactly 60.0 s)');
    g.loopMode = 'loop';
    assert.equal(g._request(4).options.semantic_max_tokens, String(Math.round((60 * 1.5 + 6) * 25)), 'a loop is cut from a longer take, as with the others');
    g.seconds = 240;
    assert.equal(g._request(4).options.semantic_max_tokens, '9000', 'never past its own 6 minutes');
    // Instrumental: the add-on's engine model, [instrumental] for lyrics, the music planned first, no voice words.
    Object.assign(g, { instrumental: true, seconds: 30, loopMode: 'off' });
    assert.equal(g._engineModel(), 'yue2i');
    assert.deepEqual(g._request(5), { text: '[instrumental]', lyrics: '[instrumental]', seed: 5,
        options: { style: 'synthwave metal, heavy guitars, 150 BPM', cot: 'full', semantic_max_tokens: '750', semantic_min_tokens: '675' } });
    g.instrumental = false; assert.equal(g._engineModel(), 'yue2');
    // Its own sliders: the semantic stage's guidance and temperature, sent only when moved.
    g.tune.yue2 = { follow: 90, wild: 25 };
    const tuned = g._request(6).options;
    assert.equal(tuned.guidance_scale, '2.2'); assert.equal(tuned.semantic_temperature, '0.8');
    g.tune.yue2 = {};
    assert.deepEqual(Object.keys(new Generator().tune).sort(), Generator.MODELS.map(m => m.id).sort(), 'a place for every model\'s settings (Medium and YuE2 had none: their sliders did not take)');
    const engine = read('src/forge/AudioEngine.js');
    assert.match(engine, /yue2i: \{ pack: 'music-yue2', family: 'yue2'[\s\S]*?'yue2\.ar_lora': 'lora\/ar_lora_inst_v3abc\.bf16\.safetensors'/, 'the add-on, loaded by the engine for instrumentals');
    const Models = require('../src/forge/ForgeModels.js'), pack = Models.pack('music-yue2'), manifest = Models.manifest(pack, editor);
    const addon = manifest.files.find(f => f.path === 'lora/ar_lora_inst_v3abc.bf16.safetensors');
    assert.ok(addon, 'downloaded with the model');
    assert.match(pack.urls(manifest, addon)[1], /^https:\/\/huggingface\.co\/Mothersuperior\/YuE2-instrumental-cot-full-loras\/resolve\/[0-9a-f]{40}\//, 'from its own repository');
    Object.assign(g, { model: 'sa3m', prompt: 'cave', bpm: '', seconds: 20, loopMode: 'off' });
    assert.deepEqual(g._request(2), { text: 'cave', duration_seconds: 20, seed: 2 }, 'Medium is asked like Small');
});

test('a take shows how far along it is (an estimate learned here, moved on by the engine\'s stages) and can be cancelled', () => {
    const Generator = loadGenerator();
    assert.equal(Generator.stageFloor('yue2.semantic.tokens'), 0.72, 'YuE2 planned: most of the time is behind it');
    assert.equal(Generator.stageFloor('yue2.vae_decode.latent_frames'), 0.93);
    assert.equal(Generator.stageFloor(''), 0);
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /this\._generating \? this\._cancel\(\) : this\._generate\(\)/, 'Generate becomes Cancel while it runs');
    assert.match(src, /onFallback: \(\) => \{ onCard = false;/, 'the estimate and the note change when the processor takes over');
    assert.match(src, /Math\.min\(0\.97,/, 'never full before it is done');
    assert.match(src, /MusicGenerator\.stageFloor\(RRAudioEngine\.stage\(logMark\)\)/, 'only this take\'s stages move the bar (the last take\'s put the next at 93%)');
    // The engine's log read from a mark: an earlier take's stages do not count.
    const fs2 = require('node:fs'), os = require('node:os'), path2 = require('node:path');
    global.window = undefined; const Engine = require('../src/forge/AudioEngine.js');
    const log = path2.join(fs2.mkdtempSync(path2.join(os.tmpdir(), 'rr-stage-')), 'engine.log');
    fs2.writeFileSync(log, '[TIMING ts=1] yue2.vae_decode.latent_frames 3748\n'); Engine.logPath = log;
    const mark = Engine.logMark();
    assert.equal(Engine.stage(0), 'yue2.vae_decode.latent_frames');
    assert.equal(Engine.stage(mark), '', 'nothing yet for the new take');
    fs2.appendFileSync(log, '[TIMING ts=2] yue2.semantic.tokens 1500\n');
    assert.equal(Engine.stage(mark), 'yue2.semantic.tokens');
    fs2.rmSync(path2.dirname(log), { recursive: true, force: true });
    assert.match(read('src/forge/AudioEngine.js'), /child\.kill\('SIGKILL'\)/, 'a busy engine ignored the polite signal and ran on');
    assert.match(read('src/forge/AudioEngine.js'), /sweepOrphans\(base\);\s*const child = spawn/, 'engines left by an editor that is gone are ended');
    // A model larger than the card's free memory: what fits stays on the card, the rest in system memory (187 s for
    // MiniMax with 5.2 GB free, against over 25 minutes on the processor, 2026-12-12); temp files in the cache, not /tmp.
    assert.match(read('src/forge/AudioEngine.js'), /GGML_VK_ALLOW_SYSMEM_FALLBACK: '1'/);
    assert.match(read('src/forge/AudioEngine.js'), /TMPDIR: tmp[^\n]*\n[^\n]*spawn\(binary, [^\n]*env \}\)|spawn\(binary, [^\n]*\{ stdio: 'ignore', windowsHide: true, env \}/);
    assert.match(read('src/forge/AudioEngine.js'), /if \(Engine\.cancelled\) \{ Engine\.cancelled = false; throw new Error\('cancelled'\); \}\s*if \(started\.backend === 'cpu'\) throw error;/, 'a cancel is never taken for the card failing');
});

test('the progress estimate learns pace from loaded takes and loading apart (a quick load made the next bar start near full)', () => {
    const store = {}; global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
    try {
        const Generator = loadGenerator(), g = new Generator(); g.model = 'yue2'; g.instrumental = false; g.lyrics = '[verse] go';
        g._learnSpeed(5800, 20, true, false);                       // a session's first take: 20 s of music in 5.8 s, load and all
        g._loadedModel = 'yue2';
        const next = g._expected(20, true);
        assert.ok(next > 4000 && next < 8000, `the next 20 s take is expected to take about as long (${Math.round(next)} ms), not a moment`);
        g._learnSpeed(5000, 20, true, true);                        // a loaded take: its pace
        assert.ok(Math.abs(g._expected(20, true) - 5000) < 800);
    } finally { delete global.localStorage; }
});

test('the models added from audio.cpp main: each asked the way its notes say', async () => {
    const Generator = loadGenerator(), g = new Generator();
    const Engine = read('src/forge/AudioEngine.js');
    for (const [id, family] of [['mrt2', 'magenta_realtime_2'], ['mrt3', 'magenta_realtime_3'], ['acem', 'ace_music'], ['hm', 'heartmula'], ['mm3', 'minimax_music3']]) {
        assert.match(Engine, new RegExp(`${id}: \\{ pack: 'music-${id}', family: '${family}'`), id);
        assert.match(read('libs/audiocpp/engine-linux-x64.json'), new RegExp(family), `the engine is built with ${family}`);
    }
    Object.assign(g, { prompt: 'dark synthwave, distorted guitars', bpm: '', seconds: 20, loopMode: 'off', lyrics: '[verse] Hold the line', vocals: 'male' });
    g.model = 'mrt2';
    assert.deepEqual(g._request(1), { text: 'dark synthwave, distorted guitars', seed: 1, options: { duration_sec: '20' } }, 'Magenta: a style and a length');
    g.model = 'acem'; g.instrumental = false;
    assert.deepEqual(g._request(1), { text: 'dark synthwave, distorted guitars, male vocals', seed: 1, options: { duration_sec: '20', lyrics: '[verse] Hold the line' } });
    g.instrumental = true;
    assert.deepEqual(g._request(1), { text: 'dark synthwave, distorted guitars, instrumental', seed: 1, options: { duration_sec: '20' } }, 'ACE-Music: no lyrics is its instrumental');
    g.model = 'hm'; g.instrumental = false;
    assert.deepEqual(g._request(1), { text: '[verse] Hold the line', lyrics: '[verse] Hold the line', seed: 1, options: { duration_sec: '20', tags: 'dark synthwave, distorted guitars, male vocals' } }, 'HeartMuLa: lyrics and tags');
    // HeartMuLa always sings: "[instrumental]" for lyrics came out as sung nonsense (owner, 2026-12-12). Instrumental
    // ticked changes nothing, and with no lyrics the take is not started.
    g.instrumental = true;
    assert.equal(g._sings(), true, 'HeartMuLa sings with Instrumental ticked: the box is hidden for it');
    assert.deepEqual(g._request(1).lyrics, '[verse] Hold the line');
    const gen = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(gen, /id: 'hm'[^\n]*songsOnly: true/);
    assert.match(gen, /instrumental\.hidden = !info\.lyrics \|\| !!info\.songsOnly/);
    for (const lyrics of ['', '[instrumental]', '[verse]\n[chorus]']) {
        let said = ''; const h = new Generator(); Object.assign(h, { model: 'hm', prompt: 'synthwave', lyrics, _status: m => { said = m; } });
        await h._generate();
        assert.match(said, /HeartMuLa always sings/, `no take started for lyrics ${JSON.stringify(lyrics)}: tags alone are sung as words`);
    }
    assert.doesNotMatch(gen, /heartmula'\) \{[^\n]*\[instrumental\]/);
    g.model = 'acem'; assert.equal(g._sings(), false, 'other song models still play instrumentals');
    g.model = 'mm3'; g.instrumental = true;
    assert.deepEqual(g._request(1), { text: 'dark synthwave, distorted guitars, instrumental', seed: 1, options: { duration_sec: '20', lyrics: '[instrumental]' } }, 'MiniMax: lyrics are required; [instrumental] made an instrumental (measured)');
    g.model = 'mrt3'; g.tune.mrt3 = { follow: 100 };
    assert.equal(g._request(1).options.guidance_scale, '3');
});

test('the model picker marks the recommended model (Stable Audio 3 Medium, owner 2026-12-12)', () => {
    const Generator = loadGenerator(), g = new Generator();
    const html = g._renderPicker();
    const marked = [...html.matchAll(/data-model="(\w+)"[\s\S]*?<\/div>\s*<div class="rr-mg-option-state"/g)].filter(m => m[0].includes('rr-mg-recommended')).map(m => m[1]);
    assert.deepEqual(marked, ['sa3m'], 'one model carries the tag');
    assert.match(read('css/styles.css'), /\.rr-mg-recommended \{[^}]*background: var\(--color-accent-bright\)/);
});

test('saving music or a voice: a Quality slider beside Format for OGG and MP3 (lossless WAV and FLAC need none)', () => {
    const Generator = loadGenerator(), g = new Generator();
    assert.equal(g.quality, 8, 'music starts at Opus 128 kbps, MP3 192 kbps');
    g.format = 'flac'; assert.equal(g._lossless(), true); g.format = 'ogg'; assert.equal(g._lossless(), false);
    for (const file of ['src/forge/MusicGenerator/MusicGenerator.js', 'src/forge/VoiceoverStudio/VoiceoverStudio.js']) {
        const src = read(file);
        assert.match(src, /class="rr-(mg|vo)-quality" min="1" max="10"/, file);
        assert.match(src, /exporter\.encode\(buffer, format\.id, this\.quality/, `${file}: saved at the quality chosen`);
    }
    const X = require('../src/forge/SoundEffectGenerator/AudioExport.js');
    assert.equal(X.bitrateFor('ogg', 8), 128); assert.equal(X.bitrateFor('mp3', 8), 192);
});

test('Save Music keeps the chosen take with its settings; Open brings both back (and the Workshop shares it)', () => {
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /class="rr-btn-chip rr-mg-keep"/);
    assert.match(src, /class="rr-btn-chip rr-mg-open"/);
    assert.match(src, /builder: 'music', version: MG_DESIGN_VERSION/);
    assert.match(src, /async openDesign\(group, name\)/, 'the Workshop opens an added piece through openDesign');
    const Generator = loadGenerator(), g = new Generator();
    g.takes = [{ id: 'take-x1', model: 'yue2', prompt: 'calm town', seed: 42, buffer: null }]; g.picked = 0; g.bpm = 96;
    const r = g.designRecipe();
    assert.equal(r.model, 'yue2'); assert.equal(r.prompt, 'calm town'); assert.equal(r.seed, 42); assert.equal(r.bpm, 96); assert.equal(r.audio, 'take-x1.flac');
});

test('album art: chosen or dropped on a take, kept beside it, written into saved files and carried by a kept piece', () => {
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /class="rr-mg-take-cover/);
    assert.match(src, /exporter\.encode\(buffer, format\.id, this\.quality, lame, loop, cover, \{ seamless: !!looped\.loops \}\)/);
    assert.match(src, /'drop'/);
    const Generator = loadGenerator(), g = new Generator();
    g.takes = [{ id: 'take-x1', model: 'sa3', prompt: 'p', seed: 1, cover: { file: 'take-x1.jpg', width: 900, height: 900 } }]; g.picked = 0;
    assert.equal(g.designRecipe().cover, 'take-x1.jpg');
    const Items = require('../src/steam/WorkshopItems.js');
    assert.equal(Items.textureName('take-x1.jpg', 'music'), 'take-x1.jpg');
});

test('a kept piece is the finished track: saved as exported (loop cut, loop points, album art) and never cut again', () => {
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /encodeOffThread\(looped\.buffer, 'flac', loop, this\._coverBytes\(take\)\)/, 'the exported track, lossless');
    const Generator = loadGenerator(), g = new Generator();
    const buffer = new FakeBuffer({ length: 48000, sampleRate: 48000, numberOfChannels: 2 });
    g.takes = [{ id: 'take-k1', buffer, finished: { loops: true, start: 12000, end: 46000 } }]; g.picked = 0; g.loopMode = 'loop';
    const looped = g._loopedTake();
    assert.equal(looped.buffer, buffer, 'played and saved as it is');
    assert.equal(looped.startSample, 12000); assert.equal(looped.endSample, 46000); assert.equal(looped.loops, true);
    g.loopMode = 'off'; assert.equal(g._loopedTake().buffer, buffer, 'the loop setting does not touch it');
});

test('waveform timeline seeks accurately on click and drag, using the Forge window DPR and rAF', () => {
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /const left = r\.left \+ \(wave\.clientLeft \|\| 0\);\n\s+const width = wave\.clientWidth \|\| r\.width;/, 'uses exact inner canvas box');
    assert.match(src, /wave\.addEventListener\('pointermove'/, 'supports drag scrubbing and hover guide');
    assert.match(src, /wave\.addEventListener\('pointerup', endScrub/, 'plays from exact drag release point');
    assert.match(src, /if \(cache\.buffer !== buffer\) \{ this\._drawWave\(\); return; \}/, 'redraws if looped buffer changed');
    assert.match(src, /const raf = fn => \(\(this\.root && this\.root\.ownerDocument && this\.root\.ownerDocument\.defaultView\) \|\| window\)\.requestAnimationFrame\(fn\);/, 'ticks on the Forge window rAF');
    assert.match(src, /const ticket = this\._playTicket = \(this\._playTicket \|\| 0\) \+ 1;/, 'guards concurrent _play calls');
});

test('expanded default music styles: 36 categorized RPG styles with optimized prompts and 17-locale translations', () => {
    const vm = require('node:vm');
    const Generator = loadGenerator(), g = new Generator();
    g._t = s => s;
    assert.ok(Generator.STYLES.length >= 36, `expected >= 36 styles, got ${Generator.STYLES.length}`);
    const ids = new Set(Generator.STYLES.map(s => s.id));
    assert.equal(ids.size, Generator.STYLES.length, 'every style id is unique');
    for (const req of ['battle', 'boss', 'scifi-battle', 'overworld', 'town', 'village', 'tavern', 'desert', 'snow', 'ocean', 'ruins', 'volcano', 'stealth', 'steampunk', 'chiptune', 'retro-16bit', 'lofi', 'eastern', 'sacred', 'campfire', 'carnival', 'gameover']) {
        assert.ok(ids.has(req), `style present: ${req}`);
    }
    for (const s of Generator.STYLES) {
        assert.ok(s.category && s.name && s.prompt, `${s.id} has category, name and prompt`);
        assert.ok(s.prompt.split(',').length >= 5, `${s.id} has rich comma-separated musical descriptors`);
        assert.doesNotMatch(s.prompt, /\bfor a fantasy RPG\b|\bfor an RPG\b/i, `${s.id} avoids narrative filler`);
    }
    // Category headers render and search matches name, category, and prompt.
    const full = g._renderStyles();
    for (const cat of ['Combat & Action', 'Towns & Exploration', 'Dungeons & Atmosphere', 'Sci-Fi & Retro', 'Story & Fanfares']) {
        assert.ok(full.includes(cat), `renders category header: ${cat}`);
    }
    g.search = 'chiptune';
    assert.ok(g._renderStyles().includes('data-style="chiptune"'));
    g.search = 'sci-fi & retro';
    const byCat = g._renderStyles();
    assert.ok(byCat.includes('data-style="lofi"') && !byCat.includes('data-style="tavern"'), 'category search filters cleanly');

    // All 30 new Music Generator style/organizer strings exist in all 17 reviewed locales.
    const sb = { globalThis: {} };
    vm.runInNewContext(read('src/I18nReviewedTranslations.js'), sb);
    const locales = sb.globalThis.RR_REVIEWED_TRANSLATIONS.text;
    assert.equal(Object.keys(locales).length, 17);
    for (const key of ['Combat & Action', 'Towns & Exploration', 'Dungeons & Atmosphere', 'Sci-Fi & Retro', 'Story & Fanfares',
        'Stealth', 'Tavern', 'Desert', 'Snow & Tundra', 'Ocean Voyage', 'Eastern Temple', 'Sacred Shrine',
        'Ancient Ruins', 'Volcano', 'Steampunk', 'Chiptune (8-Bit)', 'Retro RPG (16-Bit)', 'Lo-Fi Chill',
        'Campfire Rest', 'Carnival', 'Game Over', 'Search takes…', 'No takes match.', 'Open takes folder',
        'Rename take', 'Move take to folder:', 'Delete this take? This cannot be undone.', 'Take {n}']) {
        for (const [loc, map] of Object.entries(locales)) assert.ok(typeof map[key] === 'string' && map[key].length > 0, `${loc}: missing ${key}`);
    }
});

test('music takes organizer: real OS folders, readable #N filenames, move/rename/search/explorer, legacy migration & unlimited retention', async () => {
    const os = require('node:os');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-mg-takes-'));
    const shown = [], opened = [];
    const Generator = loadGenerator({ nw: { Shell: { showItemInFolder: p => shown.push(p), openItem: p => opened.push(p) } } });
    // Minimal real FLAC header for 44100 Hz, 441000 samples (10.0 s) so header duration parsing works without AudioContext.
    const X = require('../src/forge/SoundEffectGenerator/AudioExport.js');
    const sampleBuf = { length: 44100, numberOfChannels: 1, sampleRate: 44100, getChannelData: () => new Float32Array(44100) };
    const flacBytes = Buffer.from(X.encodeFlac(sampleBuf));
    try {
        const takesDir = path.join(tmp, 'forge', 'music_generator', 'takes');
        fs.mkdirSync(takesDir, { recursive: true });
        // Seed 15 legacy flat takes (> old cap of 12) + album art on the first one.
        const legacy = [];
        for (let i = 0; i < 15; i++) {
            const id = `take-leg${i}`;
            fs.writeFileSync(path.join(takesDir, id + '.flac'), flacBytes);
            const entry = { id, file: id + '.flac', model: 'sa3m', prompt: i === 0 ? 'Heroic castle fanfare with brass and strings' : `Theme number ${i}`, seed: 100 + i, ms: 1200, backend: 'vulkan' };
            if (i === 0) {
                fs.writeFileSync(path.join(takesDir, id + '.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
                entry.cover = { file: id + '.jpg', width: 256, height: 256 };
            }
            legacy.push(entry);
        }
        fs.writeFileSync(path.join(takesDir, 'takes.json'), JSON.stringify(legacy, null, 2));

        global.sfxWriteFileAtomicSync = (fsMod, target, buf) => fsMod.writeFileSync(target, buf);
        global.URL = global.URL || {};
        const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL;
        URL.createObjectURL = () => 'blob:test';
        URL.revokeObjectURL = () => {};
        try {
            const g = new Generator();
            g._t = s => s;
            g.projectController = { getCurrentProject: () => ({ path: tmp }) };
            g._syncProjectPath();
            g._audio = { decodeAudioData: async () => new FakeBuffer({ length: 44100, sampleRate: 44100, numberOfChannels: 1 }) };
            await g._loadTakes();

            assert.equal(g.takes.length, 15, 'all 15 takes preserved (no 12-take cap)');
            assert.equal(g.takes[0].num, 15, 'chronological numbering assigns newest highest #N');
            assert.equal(g.takes[14].num, 1, 'oldest legacy take gets #1');
            assert.ok(Math.abs(g.takes[1].seconds - 1.0) < 0.01, 'FLAC header duration parsed without decoding every take');
            assert.ok(g.takes[0].buffer, 'active take decoded on load');
            assert.equal(g.takes[5].buffer, null, 'non-active takes stay lazy until picked');
            assert.match(g.takes[0].file, /^#15 Heroic castle fanfare.*\.flac$/, 'legacy take-*.flac migrated to readable #N filename');
            assert.ok(fs.existsSync(path.join(takesDir, g.takes[0].file)), 'migrated FLAC exists on disk');
            assert.equal(g.takes[0].cover.file, g.takes[0].file.replace(/\.flac$/, '.jpg'), 'cover jpg renamed alongside FLAC');
            assert.ok(fs.existsSync(path.join(takesDir, g.takes[0].cover.file)), 'migrated cover exists on disk');
            assert.equal(g.designRecipe(g.takes[0]).cover, 'take-leg0.jpg', 'designRecipe stays compatible with Workshop MG_COVER_NAME');

            // Move take #15 into a nested subfolder on disk: Act 1/Castles
            g._applyTakeFolder(g.takes[0], 'Act 1/Castles');
            g._writeTakeList();
            assert.equal(g.takes[0].folder, 'Act 1/Castles');
            assert.ok(g.takes[0].file.startsWith('Act 1/Castles/#15 '), 'file moved into real OS subfolder');
            assert.ok(fs.existsSync(path.join(takesDir, 'Act 1', 'Castles', path.basename(g.takes[0].file))), 'FLAC exists inside real subfolder');
            assert.ok(fs.existsSync(path.join(takesDir, 'Act 1', 'Castles', path.basename(g.takes[0].cover.file))), 'cover JPG moved alongside FLAC');

            // Rename take #15 and verify files rename inside the subfolder.
            g.takes[0].name = 'Royal Hall Entrance';
            g._syncTakeFile(g.takes[0]);
            g._writeTakeList();
            assert.equal(g.takes[0].file, 'Act 1/Castles/#15 Royal Hall Entrance.flac');
            assert.ok(fs.existsSync(path.join(takesDir, 'Act 1', 'Castles', '#15 Royal Hall Entrance.flac')));
            assert.ok(fs.existsSync(path.join(takesDir, 'Act 1', 'Castles', '#15 Royal Hall Entrance.jpg')));

            // Folder and search filtering
            g.takeFolder = 'Act 1/Castles';
            assert.equal(g._filteredTakes('').length, 1);
            assert.equal(g._filteredTakes('royal')[0].id, 'take-leg0');
            assert.equal(g._filteredTakes('nonexistent').length, 0);
            g.takeFolder = '__all__';
            assert.equal(g._filteredTakes('#15').length, 1);
            assert.equal(g._filteredTakes('Theme number 7').length, 1);

            // Open in OS Explorer / file manager
            const revealed = g._openTakeFolder('take-leg0');
            assert.equal(revealed, path.join(takesDir, 'Act 1', 'Castles', '#15 Royal Hall Entrance.flac'));
            assert.equal(shown[0], revealed);
            g.takeFolder = 'Act 1/Castles';
            const openedFolder = g._openTakeFolder();
            assert.equal(openedFolder, path.join(takesDir, 'Act 1', 'Castles'));
            assert.equal(opened[0], openedFolder);

            // Persist & reload preserves folders, custom names, and real subfolder paths.
            const g2 = new Generator();
            g2._t = s => s;
            g2.projectController = { getCurrentProject: () => ({ path: tmp }) };
            g2._syncProjectPath();
            g2._audio = g._audio;
            await g2._loadTakes();
            assert.equal(g2.takes.length, 15);
            assert.deepEqual(g2._allTakeFolders(), ['Act 1/Castles']);
            assert.equal(g2.takes[0].name, 'Royal Hall Entrance');
            assert.equal(g2.takes[0].file, 'Act 1/Castles/#15 Royal Hall Entrance.flac');
        } finally {
            delete global.sfxWriteFileAtomicSync;
            URL.createObjectURL = origCreate;
            URL.revokeObjectURL = origRevoke;
        }
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('Mix & Effects (MusicDSP): presets, auto-level, stereo width, speed-scaled loop points, fades, soft-clip & live wiring', async () => {
    const vm = require('node:vm');
    const DSP = require('../src/forge/MusicGenerator/MusicDSP.js');
    assert.equal(DSP.isNeutral(DSP.DEFAULTS), true);
    assert.equal(DSP.matchPreset(DSP.DEFAULTS), 'original');
    assert.equal(DSP.matchPreset({ reverb: 45, reverbSize: 80, bass: 1, lowpass: 15, width: 125 }), 'cavern');
    assert.equal(DSP.matchPreset({ volume: 3 }), 'custom');
    // Reverb IR L2 norm per channel must stay <= 0.65 (preventing convolution overload/static/distortion).
    const fakeCtx = { sampleRate: 44100, createBuffer: (ch, len, rate) => new FakeBuffer({ numberOfChannels: ch, length: len, sampleRate: rate }) };
    for (const sz of [0, 30, 60, 100]) {
        const ir = DSP.makeReverbIR(fakeCtx, sz);
        for (let c = 0; c < 2; c++) {
            const ch = ir.getChannelData(c);
            let e = 0; for (let i = 0; i < ch.length; i++) e += ch[i] * ch[i];
            const rmsGain = Math.sqrt(e);
            assert.ok(rmsGain > 0.5 && rmsGain < 0.65, `IR size ${sz} ch${c} convolution RMS gain ${rmsGain.toFixed(4)} must be ~0.58`);
        }
    }
    assert.equal(DSP.lowpassHz(0), 20000);
    assert.ok(DSP.lowpassHz(100) <= 360 && DSP.lowpassHz(50) > 1500 && DSP.lowpassHz(50) < 4000);
    assert.equal(DSP.highpassHz(0), 20);
    assert.ok(DSP.highpassHz(100) >= 1350);
    assert.ok(Math.abs(DSP.semitonesForSpeed(2) - 12) < 1e-6);

    // Auto-level brings quiet tracks up and keeps loud tracks safe.
    global.AudioBuffer = FakeBuffer;
    try {
        const quiet = new FakeBuffer({ length: 10000, sampleRate: 10000, numberOfChannels: 2 });
        for (let i = 0; i < 10000; i++) { quiet.getChannelData(0)[i] = 0.05 * Math.sin(i * 0.1); quiet.getChannelData(1)[i] = -0.05 * Math.sin(i * 0.1); }
        const gain = DSP.autoLevelGain(quiet);
        assert.ok(gain > 2.5 && gain <= 4.0, `quiet track boosted smoothly (${gain.toFixed(2)}x)`);

        // Neutral mix returns the original looped track untouched.
        const looped = { buffer: quiet, start: 0.2, end: 0.8, loops: true, startSample: 2000, endSample: 8000 };
        assert.equal(await DSP.render(looped, DSP.DEFAULTS), looped, 'neutral mix bypasses rendering');

        // Speed 1.25x scales buffer length and loop points, width 0% collapses L/R to mono, soft-clip caps > 1.0.
        const loud = new FakeBuffer({ length: 10000, sampleRate: 10000, numberOfChannels: 2 });
        for (let i = 0; i < 10000; i++) { loud.getChannelData(0)[i] = 0.8; loud.getChannelData(1)[i] = 0.2; }
        const res = await DSP.render({ buffer: loud, start: 0.2, end: 0.8, loops: false, startSample: 2000, endSample: 8000 }, { speed: 1.25, width: 0, volume: 12, fadeIn: 0.1, fadeOut: 0.1 });
        assert.equal(res.buffer.length, 8000, '1.25x speed shortens 10000 -> 8000 samples');
        assert.equal(res.startSample, 1600); assert.equal(res.endSample, 6400);
        const lMid = res.buffer.getChannelData(0)[4000], rMid = res.buffer.getChannelData(1)[4000];
        assert.ok(Math.abs(lMid - rMid) < 1e-5, 'width 0% renders mono (L == R)');
        assert.ok(lMid <= 0.991, `soft-clipper prevents digital clipping (${lMid.toFixed(4)})`);
        assert.ok(res.buffer.getChannelData(0)[0] < 1e-4 && res.buffer.getChannelData(0)[7999] < 0.05, 'fade-in and fade-out applied when not looping');

        // Looping track skips fade-out so seamless loop never dips at its end.
        const resLoop = await DSP.render({ buffer: loud, start: 0, end: 1, loops: true, startSample: 0, endSample: 10000 }, { volume: 0, fadeOut: 0.5, width: 50 });
        assert.ok(resLoop.buffer.getChannelData(0)[9999] > 0.3, 'looping track ignores fadeOut');
    } finally { delete global.AudioBuffer; }

    // MusicGenerator integration, live speed playhead tracking, index.html loading, and 17-locale coverage.
    assert.ok(read('index.html').includes('<script src="src/forge/MusicGenerator/MusicDSP.js"></script>'));
    const src = read('src/forge/MusicGenerator/MusicGenerator.js');
    assert.match(src, /RRMusicDSP\.createLiveGraph\(this\._audio, this\.mix, autoGain\)/);
    assert.match(src, /await RRMusicDSP\.render\(rawLooped, this\.mix\)/);
    const Generator = loadGenerator({ RRMusicDSP: DSP }), g = new Generator();
    g._t = s => s;
    const html = g._renderMixSection();
    for (const ctrl of ['volume', 'speed', 'width', 'bass', 'mid', 'treble', 'lowpass', 'highpass', 'reverb', 'reverbSize', 'fadeIn', 'fadeOut']) {
        assert.ok(html.includes(`data-mix="${ctrl}"`), `control rendered: ${ctrl}`);
    }
    g._audio = { currentTime: 12 };
    assert.ok(Math.abs(g._headAt({ offset: 5, startedAt: 10, speed: 1.5, duration: 60, node: { loop: false }, looped: { loops: false } }) - 8) < 1e-6, 'playhead advances at live speed');

    const sb = { globalThis: {} };
    vm.runInNewContext(read('src/I18nReviewedTranslations.js'), sb);
    for (const key of ['Mix & Effects', 'Mix preset', 'Auto-Level (BGM)', 'Speed / Pitch', 'Stereo Width', 'Muffle', 'Thin', 'Reverb', 'Room Size', 'Fade In', 'Fade Out', 'Underwater / Muffled', 'Behind a Door', 'Retro Radio', 'Cavern Reverb', 'Slowed & Dreamy', 'Urgent / Frantic']) {
        for (const [loc, map] of Object.entries(sb.globalThis.RR_REVIEWED_TRANSLATIONS.text)) assert.ok(typeof map[key] === 'string' && map[key].length > 0, `${loc}: missing ${key}`);
    }
});
