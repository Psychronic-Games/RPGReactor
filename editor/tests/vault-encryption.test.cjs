'use strict';
// Deploy › Encrypt data, 3D models and effects: what the build writes (vault-encryption.js) and what the game reads
// back through every way a page asks for a file (game-vault.js).
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { Worker } = require('node:worker_threads');

const editorRoot = path.resolve(__dirname, '..');
const vault = require(path.join(editorRoot, 'build-scripts', 'vault-encryption.js'));
const KEY = crypto.createHash('sha256').update('test').digest();

function runBuild(workerData) {
    return new Promise((resolve, reject) => {
        const logs = [];
        const worker = new Worker(path.join(editorRoot, 'build-scripts', 'build-worker.js'), { workerData });
        worker.on('message', message => {
            if (message.type === 'log') logs.push(message.message);
            if (message.type === 'done') resolve({ ...message, logs });
        });
        worker.on('error', reject);
    });
}

/** A page of the game with `files` behind it, the reader installed: { root, asked }. */
function page(files, extra = {}, script = vault.readerScript(KEY)) {
    const base = 'https://game.test/play/';
    const read = url => { const name = decodeURIComponent(new URL(url, base).href.slice(base.length).split('?')[0]); return files[name]; };
    class Xhr {
        open(method, url, async = true) { this.url = url; this.async = async; this.readyState = 1; }
        overrideMimeType(type) { this.mime = type; }
        send() { this.file = read(this.url); this.readyState = 4; this.status = this.file ? 200 : 404; }
        get responseType() { return this.type || ''; }
        set responseType(value) { if (this.async === false) throw new Error('InvalidAccessError'); this.type = value; }
        get response() { return this.type === 'arraybuffer' ? new Uint8Array(this.file).buffer : this.responseText; }
        get responseText() {
            if (this.type && this.type !== 'text') throw new Error('InvalidStateError');
            return /x-user-defined/.test(this.mime || '') ? [...this.file].map(b => String.fromCharCode(b < 128 ? b : 0xf700 + b)).join('') : Buffer.from(this.file).toString('utf8');
        }
        get responseURL() { return new URL(this.url, base).href; }
    }
    const context = { URL, Response, Blob, TextDecoder, Uint8Array, document: { baseURI: base }, XMLHttpRequest: Xhr,
        fetch: async url => { const file = read(url.url || url); return new Response(file || null, { status: file ? 200 : 404 }); }, ...extra };
    context.self = context;
    vm.createContext(context);
    vm.runInContext(script, context);
    return context;
}

test('the cipher is ChaCha20 as OpenSSL has it, at every length around a block', () => {
    for (const length of [0, 1, 63, 64, 65, 127, 128, 5000]) {
        const bytes = crypto.randomBytes(length);
        const sealed = vault.seal(bytes, KEY, 'data/A.json');
        assert.equal(sealed.length, length + 20);
        assert.deepEqual(Buffer.from(page({}).__rrVault.open(new Uint8Array(sealed))), bytes, `${length} bytes`);
    }
});

test('the same file is encrypted the same way twice, and another file under another nonce', () => {
    const bytes = Buffer.from('same');
    assert.deepEqual(vault.seal(bytes, KEY, 'data/A.json'), vault.seal(bytes, KEY, 'data/A.json'));
    assert.notDeepEqual(vault.seal(bytes, KEY, 'data/A.json').subarray(8, 20), vault.seal(bytes, KEY, 'data/B.json').subarray(8, 20));
});

test('XMLHttpRequest hands over the file as text, bytes, JSON, and when it blocks', () => {
    const text = '{"name":"Zoë 魔塔"}', bytes = crypto.randomBytes(300);
    const root = page({ 'data/A.json': vault.seal(Buffer.from(text), KEY, 'a'), '3d/M/M.glb': vault.seal(bytes, KEY, 'm'), 'data/Plain.json': Buffer.from(text), 'js/x.json': Buffer.from('js') });
    const get = (url, type, async) => { const xhr = new root.XMLHttpRequest(); xhr.open('GET', url, ...(async === undefined ? [] : [async])); if (type) xhr.responseType = type; xhr.send(); return xhr; };
    assert.equal(get('data/A.json').responseText, text);
    assert.equal(get('data/A.json').response, text);
    assert.equal(get('data/A.json', '', false).responseText, text, 'a blocking request');
    assert.equal(get('data/A.json', 'json').response.name, 'Zoë 魔塔');
    const model = get('3d/M/M.glb?v=2', 'arraybuffer');
    assert.equal(model.responseType, 'arraybuffer');
    assert.deepEqual(Buffer.from(model.response), bytes);
    assert.equal(model.response, model.response, 'one object, as the browser gives');
    assert.equal(get('data/Plain.json').responseText, text, 'a file without the mark is as it is');
    assert.equal(get('js/x.json').responseText, 'js', 'other folders are not touched');
    const early = new root.XMLHttpRequest();
    early.responseType = 'arraybuffer';
    early.open('GET', '3d/M/M.glb');
    early.send();
    assert.deepEqual(Buffer.from(early.response), bytes, 'the type may be asked for before open()');
    early.open('GET', 'js/x.json');
    early.send();
    assert.equal(Buffer.from(early.response).toString(), 'js', 'a request used again for a plain file');
});

test('fetch hands over the file, and a missing one as missing', async () => {
    const root = page({ '3d/A b/m.json': vault.seal(Buffer.from('{"a":1}'), KEY, 'a') });
    assert.deepEqual(await (await root.fetch('3d/A%20b/m.json')).json(), { a: 1 });
    assert.equal((await root.fetch('3d/none.json')).status, 404);
});

test('a worker made from a script in memory reads the files too', async () => {
    const made = [];
    const NodeUrl = class extends URL {}; NodeUrl.createObjectURL = blob => { made.push(blob); return 'blob:x'; }; NodeUrl.revokeObjectURL = () => {};
    const root = page({}, { URL: NodeUrl });
    root.URL.createObjectURL(new Blob(['self.ran = typeof __rrVault.open;'], { type: 'text/javascript' }));
    root.URL.createObjectURL(new Blob(['picture'], { type: 'image/png' }));
    assert.equal(await made[1].text(), 'picture');
    const files = { 'data/A.json': vault.seal(Buffer.from('secret'), KEY, 'a') };
    const worker = { URL, Response, TextDecoder, Uint8Array, fetch: async url => new Response(files[url.replace('https://game.test/play/', '')]) };
    worker.self = worker;
    vm.createContext(worker);
    vm.runInContext(await made[0].text(), worker);
    assert.equal(worker.ran, 'function');
    assert.equal(await (await worker.fetch('https://game.test/play/data/A.json')).text(), 'secret');
});

test('a build encrypts data, models and effects under their own names, and the desktop reads them from disk', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-vault-'));
    try {
        const project = path.join(root, 'project');
        const files = { 'package.json': '{"name":"g","main":"index.html"}', 'index.html': '<!DOCTYPE html>\n<html>\n<head>\n<title>x</title></head><body><script src="js/a.js"></script></body></html>',
            'data/System.json': '{"gameTitle":"Safe"}', 'data/Map001.json': '{"width":3}', '3d/Hero/Hero.glb': 'glTF model', '3d/Hero/turn.mp4': 'video', 'effects/Fire.efkefc': 'effect', 'js/a.js': '1' };
        for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true }); fs.writeFileSync(path.join(project, name), text); }
        const result = await runBuild({ projectPath: project, projectName: 'Safe', platforms: ['web'], outputDir: path.join(root, 'out'), nwVersion: '9.9.9', editorNwVersion: '9.9.9',
            runtimeSource: 'download', appRoot: path.join(root, 'editor'), assetEncryption: { images: true, audio: false, files: true, keyText: '' } });
        assert.equal(result.success, true, result.logs.join('\n'));
        const game = path.join(root, 'out', 'Safe-web'), at = name => path.join(game, name);
        for (const name of ['data/System.json', 'data/Map001.json', '3d/Hero/Hero.glb', 'effects/Fire.efkefc']) assert.ok(vault.isSealed(fs.readFileSync(at(name))), name);
        for (const name of ['3d/Hero/turn.mp4', 'js/a.js']) assert.equal(fs.readFileSync(at(name), 'utf8'), files[name], name);
        for (const name of Object.keys(files)) assert.equal(fs.readFileSync(path.join(project, name), 'utf8'), files[name], `the project keeps ${name}`);
        const html = fs.readFileSync(at('index.html'), 'utf8');
        assert.ok(html.indexOf('js/reactor_vault.js') > html.indexOf('<head>') && html.indexOf('js/reactor_vault.js') < html.indexOf('js/a.js'), 'the reader is the first script');

        const diskFs = { ...fs, promises: { ...fs.promises } };
        page({}, { require: name => (name === 'fs' ? diskFs : require(name)), process, Buffer }, fs.readFileSync(at('js/reactor_vault.js'), 'utf8'));
        const system = JSON.parse(diskFs.readFileSync(at('data/System.json'), 'utf8'));
        assert.equal(system.hasEncryptedImages, true, 'the pictures\' key is inside the encrypted file');
        assert.equal(diskFs.readFileSync(at('3d/Hero/Hero.glb')).toString(), 'glTF model');
        assert.equal(await diskFs.promises.readFile(at('data/Map001.json'), { encoding: 'utf8' }), '{"width":3}');
        assert.equal(await new Promise((done, fail) => diskFs.readFile(at('data/Map001.json'), 'utf8', (error, text) => (error ? fail(error) : done(text)))), '{"width":3}');
        assert.throws(() => diskFs.readFileSync(at('data/None.json')), /ENOENT/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('the deploy dialog offers it, and remembers it without the key', () => {
    assert.ok(fs.readFileSync(path.join(editorRoot, 'src', 'BuildManager.js'), 'utf8').includes('id="build-encrypt-files"'));
    const prefs = require(path.join(editorRoot, 'src', 'DeploymentAssetPreferences.js'));
    const store = new Map(), storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
    prefs.saveEncryption({ files: true, keyText: 'secret' }, storage);
    assert.deepEqual({ ...prefs.loadEncryption(storage) }, { images: false, audio: false, files: true, keyText: '' });
});
