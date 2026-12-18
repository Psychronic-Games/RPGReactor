'use strict';
// Forge model packs: shipped with a package or downloaded once by the tool that needs them, from our server first and
// the model's home second, each file checked against its pack's manifest; the editor build can leave a pack out.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const Models = require('../src/forge/ForgeModels.js');

const editor = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(editor, file), 'utf8');

test('the speech pack: one full-precision model for the processor and the graphics card, and its 54 voices, pinned', () => {
    const pack = Models.pack('speech');
    const manifest = Models.manifest(pack, editor);
    assert.match(manifest.revision, /^[0-9a-f]{40}$/);
    const files = manifest.files.map(f => f.path);
    assert.ok(files.includes('onnx/model.onnx'));
    assert.ok(!files.some(f => /model_(quantized|fp16|q4)/.test(f)), 'no second model');
    assert.equal(files.filter(f => f.startsWith('voices/')).length, 54);
    for (const f of manifest.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path);
    const mirrors = pack.urls(manifest, manifest.files[0]);
    assert.match(mirrors[0], /^https:\/\/rpgreactor\.org\/downloads\/models\/kokoro-82m-v1\.0\/[0-9a-f]{40}\/config\.json$/, 'our server first');
    assert.match(mirrors[1], /^https:\/\/huggingface\.co\//, 'the model\'s home second');
});

test('a pack missing from the package is downloaded once, from the first mirror that gives each file whole and right', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-models-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-models-home-'));
    const saved = { XDG_DATA_HOME: process.env.XDG_DATA_HOME, LOCALAPPDATA: process.env.LOCALAPPDATA };
    process.env.XDG_DATA_HOME = home; process.env.LOCALAPPDATA = home;
    const files = { 'a.json': Buffer.from('{"x":1}'), 'sub/b.bin': crypto.randomBytes(70000) };
    const manifest = { revision: 'r1', files: Object.entries(files).map(([p, d]) => ({ path: p, size: d.length, sha256: crypto.createHash('sha256').update(d).digest('hex') })) };
    fs.mkdirSync(path.join(root, 'libs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'libs', 'test.json'), JSON.stringify(manifest));
    const served = [];
    const server = http.createServer((req, res) => {
        served.push(req.url);
        const [, mirror, ...rest] = req.url.split('/'), name = rest.join('/');
        if (mirror === 'bad') { res.end(Buffer.from('not the file')); return; } // the right length is not even close
        if (!files[name]) { res.statusCode = 404; res.end(); return; }
        res.end(files[name]);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const pack = { id: 'test', name: 'Test', manifest: 'libs/test.json', shipped: 'libs/test', urls: (m, e) => [`${base}/bad/${e.path}`, `${base}/good/${e.path}`] };
    try {
        assert.equal(Models.status(pack, root).installed, false);
        assert.equal(Models.status(pack, root).missingBytes, 7 + 70000);
        const progress = [];
        const got = await Models.download(pack, { root, onProgress: p => progress.push(p.done) });
        assert.deepEqual(got, { files: 2, bytes: 70007 });
        assert.equal(progress[progress.length - 1], 70007);
        assert.ok(served.some(u => u.startsWith('/bad/')) && served.some(u => u.startsWith('/good/')), 'the bad mirror was tried, then the good');
        assert.ok(Models.status(pack, root).installed);
        assert.equal(Models.locate(pack, 'sub/b.bin', root), path.join(Models.userDir(pack), 'sub', 'b.bin'));
        assert.ok(fs.readFileSync(Models.locate(pack, 'sub/b.bin', root)).equals(files['sub/b.bin']));
        assert.ok(!fs.readdirSync(path.join(Models.userDir(pack), 'sub')).some(f => f.endsWith('.part')));
        // Shipped wins over downloaded.
        fs.mkdirSync(path.join(root, 'libs', 'test'), { recursive: true });
        fs.writeFileSync(path.join(root, 'libs', 'test', 'a.json'), files['a.json']);
        assert.equal(Models.locate(pack, 'a.json', root), path.join(root, 'libs', 'test', 'a.json'));
        // A second download has nothing to do.
        served.length = 0;
        assert.deepEqual(await Models.download(pack, { root }), { files: 0, bytes: 0 });
        assert.equal(served.length, 0);
    } finally {
        server.close();
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
        fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true });
    }
});

test('no model comes with the editor: every pack is downloaded by its tool, and the build has no choice of them', () => {
    // Owner, 2026-12-16: the speech model was the one pack a build could include; now none is ("rather than bloating
    // the filesize"): the Voiceover Studio and the Music Generator download what is chosen.
    const Models = require('../src/forge/ForgeModels.js');
    assert.deepEqual(Models.PACKS.filter(p => p.ship !== false).map(p => p.id), [], 'none ships');
    const worker = read('build-scripts/dist-editor-worker.js');
    assert.match(worker, /for \(const pack of ForgeModels\.PACKS\.filter\(p => p\.ship === false\)\) fs\.rmSync\(ForgeModels\.shippedDir\(pack, stageRoot\)/, 'a copy in the checkout is left out of the package');
    assert.ok(!/modelSuffix|-no-\$\{p\.id\}/.test(worker), 'no -no-speech in the name');
    const dialog = read('src/DistEditorManager.js');
    assert.doesNotMatch(dialog, /data-model-pack|includeModels|rr\.dist\.modelPack/, 'Build › Editor has no Include: Speech model');
    assert.match(read('index.html'), /<script src="src\/forge\/ForgeModels\.js"><\/script>/);
    assert.match(read('../.gitignore'), /^\/editor\/libs\/kokoro\/model\/$/m);
});

test('the Voiceover Studio picks its voice model as the Music Generator does: OmniVoice recommended, each downloaded or deleted there', () => {
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /const VO_RECOMMENDED = 'omni';/);
    assert.match(studio, /\{ id: 'omni', title: 'OmniVoice', pack: 'voice-omni'/);
    assert.match(studio, /\{ id: 'itts', title: 'IndexTTS 2\.5', pack: 'voice-itts'/);
    assert.match(studio, /\{ id: 'kokoro', title: 'Kokoro', pack: 'speech'/);
    assert.match(studio, /<div class="rr-mg-picker rr-vo-engine-picker">\$\{this\._renderEnginePicker\(\)\}<\/div>/);
    assert.match(studio, /data-vo-get="\$\{e\.id\}"[\s\S]{0,200}\$\{t\('Download'\)\}/);
    assert.match(studio, /data-vo-delete="\$\{e\.id\}"/);
    assert.match(studio, /const get = e\.target\.closest\('\[data-vo-get\]'\); if \(get\) \{ e\.stopPropagation\(\); this\._openEnginePicker\(false\); this\._setEngine\(get\.dataset\.voGet\); this\._getModel\(\); return; \}/);
    assert.doesNotMatch(studio, /Kokoro: quick, built in|Kokoro is quicker and comes with the editor/, 'Kokoro is no longer said to come with the editor');
});

test('the Voiceover Studio offers the download, and its worker reads the downloaded files before the mirrors', () => {
    const studio = read('src/forge/VoiceoverStudio/VoiceoverStudio.js');
    assert.match(studio, /class="rr-vo-model" hidden/);
    assert.match(studio, /const packs = this\._engine\(\) === 'kokoro' \? \[RRForgeModels\.pack\('speech'\)\] : this\._modelStatus\(\)\.packs;[\s\S]*?await RRForgeModels\.download\(pack,/);
    assert.match(studio, /if \(m\.type === 'file'\) \{[\s\S]*?RRForgeModels\.locate\(RRForgeModels\.pack\('speech'\), m\.path\)/);
    const worker = read('src/forge/VoiceoverStudio/SpeechWorker.js');
    assert.match(worker, /const local = await remoteFetch\(LIBS \+ 'model\/' \+ file, init\);[\s\S]*?const downloaded = await askStudio\(file\);[\s\S]*?for \(const base of await mirrorList\(\)\)/);
    assert.match(worker, /https:\/\/rpgreactor\.org\/downloads\/models\/kokoro-82m-v1\.0\//);
});
