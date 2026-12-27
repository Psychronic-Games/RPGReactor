'use strict';
// Text to speech in the languages Kokoro v1.0 was trained on: the speech model ships with the editor, Spanish, French,
// Italian, Brazilian Portuguese and Hindi are read through eSpeak NG the way misaki (Kokoro's trainer) reads them, and
// a speaker is only handed a line in a script it can read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// Made by misaki 0.7.4's EspeakG2P (Python, eSpeak NG 1.52 from espeakng_loader) on 2026-12-12.
const MISAKI = [
    ["e", "Hola, ¿cómo estás?", "ˈola, ¿kˈomo estˈas?"],
    ["e", "Bienvenido al reactor. ¡Cuidado con la puerta!", "bjˌembenˈiðo al rˌeaktˈoɾ. ¡kwiðˈaðo kon la pwˈeɾta!"],
    ["e", "El niño tiene 25 años y vive en Madrid.", "el nˈiɲo tjˈene βˌAntiθˈinko ˈaɲos i βˈiβe en maðɾˈid."],
    ["e", "Chocolate, mucho; \"dijo él\" (otra vez)…", "ʧˌokolˈate, mˈuʧo; \"dˈixo ˈel\" (ˈotɾa βˈeθ)…"],
    ["f", "Bonjour, comment allez-vous ?", "bɔ̃ʒˈuʁ, kɔmˌɑ̃ alˈevˈu ?"],
    ["f", "Le réacteur est prêt. C'est l'heure!", "lə ʁeaktˈœʁ ɛ pʁˈɛ. sɛ lˈœʁ!"],
    ["f", "Il a 25 ans et habite à Paris.", "il a vɛ̃tsˈɛ̃k ˈɑ̃z e abˈit a paʁˈi."],
    ["f", "Œuvre, garçon, « citation » ; fin.", "ˈœvʁ, ɡaʁsˈɔ̃, “ sitasjˈɔ̃ ” ; fˈɛ̃."],
    ["i", "Ciao, come stai?", "ʧˈao, kˌome stˈaj?"],
    ["i", "Il reattore è pronto. Attenzione!", "il reatːˈore e prˈonto. atːenʦiˈone!"],
    ["i", "Ha 25 anni e vive a Roma.", "a ventiʧˈinkwe ˈannɪ e vˈive a rˈoma."],
    ["i", "Gnocchi, sciarpa, città.", "ɲˈokːɪ, ʃˈarpa, ʧitːˈa."],
    ["p", "Olá, tudo bem?", "olˈa, tˈudʊ bˈAŋ?"],
    ["p", "O reator está pronto. Cuidado!", "ʊ xˌeatˈoɾ estˌa prˈoŋtʊ. kˌuɪdˈadʊ!"],
    ["p", "Ele tem 25 anos e mora em São Paulo.", "ˌely tAŋ vˈiŋʧyisˈiŋkw ˈɐ̃nʊz i mˈɔɾæ ˈAŋ sɐ̃ʊ̃ pˈWlʊ."],
    ["p", "Coração, pão, mãe; ótimo!", "kˌoɾasˈɐ̃ʊ̃, pˈɐ̃ʊ̃, mˈɐ̃y; ˈɔʧimʊ!"],
    ["h", "नमस्ते, आप कैसे हैं?", "nəmˈʌsteː, ˌaːp kˈɛːseː hɛ̃?"],
    ["h", "रिएक्टर तैयार है। सावधान!", "ɾɪˈeːkʈəɾ tɛːjˈaːɾ hɛː sˌaːʋdʰˈaːn!"],
    ["h", "वह 25 साल का है।", "ʋˌəh pˈʌcːis sˈaːl kaː hɛː"]
];

test('eSpeak languages come out as misaki writes them for Kokoro', async () => {
    const { phonemizeEspeak } = await import(pathToFileURL(path.join(root, 'src/forge/VoiceoverStudio/g2p/espeak.js')).href);
    for (const [language, text, expected] of MISAKI) assert.equal(await phonemizeEspeak(text, language), expected, text);
    await assert.rejects(phonemizeEspeak('hello', 'a'), /No eSpeak language/);
});

test('the eSpeak pack holds only the five dictionaries Kokoro reads through it', () => {
    const pack = read('libs/kokoro/espeak/espeak-ng.mjs');
    const dicts = [...pack.matchAll(/espeak-ng-data\/(\w+)_dict"/g)].map(m => m[1]).sort();
    assert.deepEqual(dicts, ['es', 'fr', 'hi', 'it', 'pt']);
    assert.ok(fs.statSync(path.join(root, 'libs/kokoro/espeak/espeak-ng.data')).size < 2 * 1048576);
});

test('the model and every voice are a pinned pack, and the worker reads the editor\'s copy before any server', () => {
    const manifest = JSON.parse(read('libs/kokoro/model-files.json'));
    assert.match(manifest.revision, /^[0-9a-f]{40}$/);
    const files = manifest.files.map(f => f.path);
    for (const file of ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx']) assert.ok(files.includes(file), file);
    for (const entry of manifest.files) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.path);
    const voices = files.filter(f => f.startsWith('voices/')).map(f => f.slice(7, -4)).sort();
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const listed = [...studio.match(/const VO_SPEAKERS = [\s\S]*?\n\];/)[0].matchAll(/\['([a-z]{2}_\w+)', '/g)].map(m => m[1]).sort();
    assert.equal(listed.length, 54);
    assert.deepEqual(listed, voices, 'every speaker in the list ships, and every shipped voice is listed');
    assert.match(read('../.gitignore'), /^\/editor\/libs\/kokoro\/model\/$/m);
    assert.match(read('build-scripts/dist-editor-worker.js'), /await fetchForgeModels\(/);
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    assert.match(worker, /if \(!url\.startsWith\(REMOTE\)\) return remoteFetch\(input, init\);[\s\S]*?remoteFetch\(LIBS \+ 'model\/' \+ file, init\)/);
    for (const letter of ['e', 'f', 'h', 'i', 'p']) assert.ok(worker.includes(`'${letter}'`), letter);
    assert.match(worker, /j: async text => \(await import\('\.\/g2p\/ja\.js'\)\)\.phonemizeJapanese\(text\)/);
    assert.match(worker, /z: async text => \(await import\('\.\/g2p\/zh\.js'\)\)\.phonemizeChinese\(text\)/);
});

test('a size probe of a model file is answered from the manifest, without fetching or copying the file', async () => {
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    const body = worker.match(/self\.fetch = (async \(input, init\) => \{[\s\S]*?\n\});\ntransformersEnv/)[1];
    const used = [];
    const REMOTE = 'https://huggingface.co/m/resolve/main/';
    const fetchFile = new Function('REMOTE', 'LIBS', 'params', 'remoteFetch', 'askStudio', 'mirrorList', 'modelFiles', `return ${body}`)(REMOTE, 'libs/',
        new URLSearchParams(''), async url => { used.push(url); return { ok: false }; }, async file => { used.push(file); return new ArrayBuffer(4); }, async () => [],
        async () => ({ files: [{ path: 'onnx/model.onnx', size: 325532232 }] }));
    const probe = { headers: new Headers({ Range: 'bytes=0-0' }) };
    const size = await fetchFile(REMOTE + 'onnx/model.onnx', probe);
    assert.equal(size.status, 206);
    assert.equal(size.headers.get('Content-Range'), 'bytes 0-0/325532232');
    assert.equal((await fetchFile(REMOTE + 'generation_config.json', probe)).status, 404);
    assert.deepEqual(used, []);
    assert.equal((await (await fetchFile(REMOTE + 'onnx/model.onnx', {})).arrayBuffer()).byteLength, 4);
    assert.deepEqual(used, ['libs/model/onnx/model.onnx', 'onnx/model.onnx'], 'the editor\'s copy, then the downloaded one');
});

test('any speaker reads any of the languages; Automatic goes by the line, then the speaker', () => {
    const src = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    const tables = src.match(/const VO_LANGUAGES = [\s\S]*?\n\];/)[0];
    const body = src.match(/static resolveLanguage\(text, voice, chosen = ''\) \{([\s\S]*?)\n    \}/)[1];
    const resolve = new Function('text', 'voice', 'chosen', tables + body);
    const lang = (text, voice, chosen = '') => resolve(text, voice, chosen).language;
    assert.equal(lang('Hello there.', 'af_heart'), 'a');
    assert.equal(lang('Hello there.', 'bm_george'), 'b');
    assert.equal(lang('¿Dónde está?', 'ef_dora'), 'e');
    assert.equal(lang('Hello there.', 'jf_alpha'), 'a', 'a Japanese speaker reads Latin letters as English');
    assert.equal(lang('こんにちは、世界', 'af_heart'), 'j', 'an English speaker reads Japanese, in its accent');
    assert.equal(lang('你好，世界', 'af_heart'), 'z');
    assert.equal(lang('漢字', 'jm_kumo'), 'j', 'hanzi alone are Japanese for a Japanese speaker');
    assert.equal(lang('नमस्ते', 'ef_dora'), 'h');
    assert.equal(lang('Hello there.', 'ef_dora', 'a'), 'a', 'a chosen language wins');
    assert.equal(lang('漢字', 'af_heart', 'j'), 'j');
    assert.deepEqual(resolve('こんにちは', 'af_heart', 'e').values, { other: 'Japanese' });
    for (const line of ['안녕하세요', 'Привет', 'مرحبا', 'สวัสดี', 'Γειά σου']) assert.match(resolve(line, 'af_heart', '').phrase, /^Text to speech reads English/, line);
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    assert.match(worker, /a: text => phonemizeEnglish\(text, 'a'\)/);
    assert.match(worker, /String\(message\.language \|\| voice\.charAt\(0\)\)/);
    assert.match(read('libs/kokoro/kokoro.web.js'), /export\{[\w$]+ as KokoroTTS,[\w$]+ as TextSplitterStream,[\w$]+ as env,[\w$]+ as phonemize,[\w$]+ as transformersEnv\}/, 'the English phonemizer is exported');
    assert.match(worker, /self\.fetch = async [\s\S]*?\n\};\ntransformersEnv\.fetch = self\.fetch;/, 'Transformers.js looks for the model where the worker does');
});
