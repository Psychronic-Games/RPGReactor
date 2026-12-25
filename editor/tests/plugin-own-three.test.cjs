const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// A plugin that loads its own three.js (Sang Hendrix's 3D Light and Shadow: r149) and the engine's r188, side by
// side: the global THREE is the engine's, the plugin sees its own (Opti_Prime on itch.io, 2026-12-09).
const runtime = path.resolve(__dirname, '../../runtime');
const managers = fs.readFileSync(path.join(runtime, 'reactor_managers.js'), 'utf8');
const block = managers.slice(managers.indexOf('PluginManager.ownThree = {'), managers.indexOf('\nPluginManager.onError ='));

const HENDRIX_LIKE = `
const ready = !!window['THREE'];
// As the plugin is written (obfuscated): its file's name in pieces, 'three.min.' among them.
const threePath = () => ['js', 'libs', 'three.min.' + 'js'].join('/');
if (!ready) { const script = document.createElement('script'); script.src = 'js/libs/th' + 'ree.min.js'; }
globalThis.seen = () => [THREE && THREE.REVISION, window['THREE'] && window['THREE'].REVISION, window.setTimeout === setTimeout || typeof window.setTimeout];
globalThis.readyAtLoad = ready;`;

function game(files) {
    const blobs = new Map();
    const c = vm.createContext({
        Proxy, Reflect, WeakMap, Object, String,
        Reactor3D: { THREE_REVISION: '188' },
        document: { currentScript: null, baseURI: 'chrome-extension://game/index.html', createElement: () => ({}) },
        XMLHttpRequest: class { open(_m, url) { this.url = url; } overrideMimeType() {} send() { this.status = files[this.url] === undefined ? 404 : 200; this.responseText = files[this.url] || ''; } },
        Blob: class { constructor(parts) { this.text = parts.join(''); } },
        URL: Object.assign(function(url, base) { return new URL(url, base); }, { createObjectURL: blob => { const id = 'blob:' + (blobs.size + 1); blobs.set(id, blob.text); return id; } }),
        setTimeout
    });
    vm.runInContext('var window = globalThis; var PluginManager = {};\n' + block, c);
    // A script running: document.currentScript is it while it runs, as in the page.
    const run = (text, script = {}) => { c.document.currentScript = script; try { vm.runInContext(text, c); } finally { c.document.currentScript = null; } };
    return { c, blobs, run, own: c.PluginManager.ownThree };
}

test('a plugin that names THREE but loads no three.js of its own is loaded as it is, and THREE stays a plain global', () => {
    const { c, own } = game({ 'js/plugins/Uses.js': 'Reactor3D.something(THREE);' });
    assert.equal(own.scriptUrl('js/plugins/Uses.js'), null);
    assert.equal(own.scriptUrl('js/plugins/Missing.js'), null);
    assert.equal(own.installed, false);
    vm.runInContext('THREE = { REVISION: "188" };', c);
    assert.equal(Object.getOwnPropertyDescriptor(c, 'THREE').value.REVISION, '188', 'no accessor where no plugin needs one');
});

test('a plugin with its own three.js sees its copy; the global THREE is only ever the engine\'s, in either order', () => {
    for (const engineFirst of [false, true]) {
        const { c, blobs, run, own } = game({ 'js/plugins/Hendrix.js': HENDRIX_LIKE });
        const url = own.scriptUrl('js/plugins/Hendrix.js');
        assert.match(url, /^blob:/);
        assert.match(blobs.get(url), /^with \(PluginManager\.ownThree\.scope\(\)\) \{/);
        assert.match(blobs.get(url), /\/\/# sourceURL=chrome-extension:\/\/game\/js\/plugins\/Hendrix\.js\n$/, 'stack traces name the plugin');
        run(blobs.get(url), { src: url });
        assert.equal(c.readyAtLoad, false, 'at load the plugin finds no three.js and loads its own');

        const engine = () => run('globalThis.THREE = { REVISION: "188" };', { _rrThree: true });
        const plugin = () => run('(globalThis).THREE = {};', {});
        if (engineFirst) engine();
        plugin();
        // A three.js build fills the object it assigned after assigning it: the copy is kept by reference.
        own.plugin.REVISION = '149';
        if (!engineFirst) {
            assert.equal(vm.runInContext('typeof THREE', c), 'undefined', 'the engine\'s 3D does not take the plugin\'s copy for its own');
            assert.deepEqual([...c.seen()], ['149', '149', true]);
            engine();
        }
        assert.equal(vm.runInContext('THREE.REVISION', c), '188');
        assert.equal(vm.runInContext('window.THREE.REVISION', c), '188');
        assert.deepEqual([...c.seen()], ['149', '149', true], 'the plugin, by THREE and by window.THREE, and window\'s own functions still callable');
    }
});

test('the engine\'s three.js load is the one the global THREE takes, and its release is the one Reactor3D names', () => {
    const three = fs.readFileSync(path.join(runtime, 'libs', 'three.js'), 'utf8');
    const r3d = fs.readFileSync(path.join(runtime, 'reactor_3d.js'), 'utf8');
    const revision = /Reactor3D\.THREE_REVISION = "(\d+)"/.exec(r3d)[1];
    assert.match(three, new RegExp('REVISION = "' + revision + '"'));
    assert.match(r3d, /script\.src = this\.LIB_URL;[\s\S]{0,200}script\._rrThree = true;/);
    assert.match(managers, /script\.src = this\.ownThree\.scriptUrl\(url\) \|\| url;/);
});

test('on the desktop the plugins are searched on disk, without a request; one that is not there is asked for', () => {
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'own-three-'));
    try {
        fs.mkdirSync(path.join(dir, 'js', 'plugins'), { recursive: true });
        const put = (name, text) => fs.writeFileSync(path.join(dir, 'js', 'plugins', name), text);
        put('Plain.js', 'const three = 3;');
        put('Uses.js', 'Reactor3D.something(THREE);');
        put('A B é.js', HENDRIX_LIKE + '// é');
        const { c, blobs, own } = game({ 'js/plugins/Packed.js': HENDRIX_LIKE });
        const asked = [], request = own.readSource;
        own.readSource = url => { asked.push(url); return request.call(own, url); };
        Object.assign(c, { Utils: { isNwjs: () => true }, process: { mainModule: { filename: path.join(dir, 'index.html') } }, require, decodeURIComponent });
        assert.equal(own.scriptUrl('js/plugins/Plain.js'), null);
        assert.equal(own.scriptUrl('js/plugins/Uses.js'), null);
        const url = own.scriptUrl('js/plugins/' + encodeURIComponent('A B é') + '.js');
        assert.ok(blobs.get(url).includes(HENDRIX_LIKE + '// é'), 'wrapped with its text whole');
        assert.deepEqual(asked, []);
        assert.match(own.scriptUrl('js/plugins/Packed.js'), /^blob:/);
        assert.deepEqual(asked, ['js/plugins/Packed.js']);
        own.READ_FROM_DISK = false;
        assert.equal(own.scriptUrl('js/plugins/Plain.js'), null);
        assert.equal(asked.length, 2);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
