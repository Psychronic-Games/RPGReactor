'use strict';
// Long lists and large asset folders: what a click may read (an effects folder of 30,000 files held up every
// step onto an HDR animation, and a missing effect read the whole folder twice).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const src = file => path.join(__dirname, '..', 'src', file);
const AssetFiles = require(src('utils/AssetFiles.js'));

function withFolder(files, run) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-large-'));
    try {
        for (const [name, text] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
            fs.writeFileSync(path.join(root, name), text);
        }
        return run(root);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
/** The folders `run` lists. */
function foldersRead(run) {
    const read = [], own = fs.readdirSync;
    fs.readdirSync = function(dir) { read.push(String(dir)); return own.apply(this, arguments); };
    try { return { result: run(), read }; } finally { fs.readdirSync = own; }
}

test('a name that is not there as written is looked for on its own way only', () => {
    const files = { 'Pack/Sub/Fire Storm.efkefc': '', 'fire storm.efkefc': '', 'Pack/fire storm/x.efkefc': '' };
    for (let i = 0; i < 40; i++) files[`Pack/T${i}/t.png`] = files[`Other${i}/t.png`] = '';
    withFolder(files, root => {
        const { result, read } = foldersRead(() => AssetFiles.find(root, 'pack/sub/FIRE storm', ['.efkefc']));
        // (On a disk that ignores case the file is found as asked, and no folder is read.)
        assert.equal(result.name.toLowerCase(), 'pack/sub/fire storm');
        assert.ok(read.length <= 3, `${read.length} folders read`);
        const missing = foldersRead(() => AssetFiles.find(root, 'Pack/Sub/Nowhere', ['.efkefc']));
        assert.equal(missing.result, null);
        assert.ok(missing.read.length <= 3, `${missing.read.length} folders read`);
        assert.equal(AssetFiles.find(root, 'Sub/Fire Storm', ['.efkefc']), null, 'a name without its folder is not found');
    });
});

test('encrypted pictures and mixed extensions are still found whatever their case', () => {
    withFolder({ 'Set/Hero.png_': 'x', 'Set/Tune.OGG': 'x', 'Set/a.b.png': 'x' }, root => {
        assert.equal(AssetFiles.find(root, 'set/hero', ['.png']).name.toLowerCase(), 'set/hero');
        assert.equal(AssetFiles.find(root, 'SET/A.B', ['.png']).name.toLowerCase(), 'set/a.b');
    });
});

test('the index keeps its order', () => {
    withFolder({ 'b10.png': '', 'b2.png': '', 'B1.png': '', 'a/z.png': '', 'a/Z2.png': '', 'c/1.png': '', 'é.png': '', 'e.png': '' }, root => {
        assert.deepEqual(AssetFiles.listNames(root, ['.png']), ['a/z', 'a/Z2', 'B1', 'b2', 'b10', 'c/1', 'e', 'é']);
    });
});

/** _mountHdrSettings on a project folder, with the panel's own code left out. */
function mountHdr(root, animations) {
    const code = fs.readFileSync(src('database/DatabaseAnimationEditor.js'), 'utf8');
    const Editor = new Function('require', 'RRAssetFiles', 'RRHdrSettingsPanel', 'RRHdrSidecar', 'document', 'window',
        `${code}\nreturn DatabaseAnimationEditor;`);
    let options = null, destroyed = false;
    const Panel = { mount: (_host, given) => { options = given; return { destroy() { destroyed = true; } }; }, pending: () => [] };
    const Model = require(src('database/HdrSidecarModel.js'));
    const host = { style: {} }, document = { getElementById: () => host, addEventListener() {} };
    const Class = Editor(require, AssetFiles, Panel, Model, document, { addEventListener() {} });
    const editor = Object.create(Class.prototype);
    Object.assign(editor, { projectManager: { getCurrentProject: () => ({ path: root }) }, databaseManager: { data: { animations } }, _hdrDrafts: new Map() });
    editor._mountHdrSettings(animations[1], () => {});
    return { editor, options, destroyed: () => destroyed };
}
const sidecar = (grade, intensity) => JSON.stringify({ version: 1, gradeInput: 'hdr', grade, fallback: 'x',
    bloom: { intensity, sizes: [0.3, 1, 2, 10, 30, 64], tints: [1, 1, 1, 1, 1, 1], radiusScale: 1 } });

test('showing an HDR animation reads no other folder, and the other effects a little later', async () => {
    const files = { 'effects/A-hdr.efkefc': '', 'effects/A-hdr.hdr.json': sidecar('g', 1), 'effects/P/B-hdr.efkefc': '', 'effects/P/B-hdr.hdr.json': sidecar('g', 2), 'effects/Plain.efkefc': '' };
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-hdr-'));
    try {
        for (const [name, text] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
            fs.writeFileSync(path.join(root, name), text);
        }
        const animations = [null, ...['A-hdr', 'P/B-hdr', 'Plain', 'Gone', 'P/B-hdr'].map((effectName, i) => ({ id: i + 1, effectName }))];
        const { result, read } = foldersRead(() => mountHdr(root, animations));
        assert.deepEqual(read, []);
        const { options } = result;
        assert.deepEqual(options.effectNames().sort(), ['P/B-hdr', 'Plain'], 'the names come when asked for, without the effect itself');
        const others = await new Promise(done => options.others(done));
        assert.deepEqual(others.map(o => [o.name, o.sidecar.bloom.intensity]), [['P/B-hdr', 2]]);
        // A file written since is read again.
        const file = path.join(root, 'effects/P/B-hdr.hdr.json');
        fs.writeFileSync(file, sidecar('g', 31));
        assert.equal((await new Promise(done => options.others(done)))[0].sidecar.bloom.intensity, 31);
        // Settings edited and not saved stand in for the file.
        result.editor._hdrDrafts.set(file, { working: { edited: true } });
        assert.deepEqual((await new Promise(done => options.others(done)))[0].sidecar, { edited: true });
        // Left before it was done: never told.
        let told = false;
        options.others(() => { told = true; })();
        await new Promise(done => setTimeout(done, 250));
        assert.equal(told, false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

/** The preview's length measuring, on an effect that lives `life` ticks of `cost` ms. */
function measuringPreview(life, cost) {
    const code = fs.readFileSync(src('database/DatabaseAnimationEditor.js'), 'utf8');
    const part = code.slice(code.indexOf('        const PRIMER_SEED = 1;'), code.indexOf('        // A new handle of this play, its seed fixed'))
        + code.slice(code.indexOf('        // `sliced`: a few milliseconds at a time'), code.indexOf('        const updateCounter = () => {'));
    let clock = 0;
    const timers = [], log = { updates: 0, stopped: 0, shown: 0 };
    const pass = { left: 0, get exists() { return this.left > 0; }, stop() { this.left = 0; log.stopped++; }, setRandomSeed() {} };
    const effekseerContext = { play() { pass.left = life; return pass; }, update() { log.updates++; clock += cost; if (pass.left) pass.left--; } };
    const api = new Function('effekseerContext', 'effect', 'applyHandleParams', 'performance', 'setTimeout', 'clearTimeout', 'updateCounter', 'syncControls',
        `let handle = null, lengthFrames = 0, lengthOpen = false, lengthStale = true;\n${part}
        return { measureLength, finishMeasuring, dropMeasuring, get state() { return { lengthFrames, lengthOpen, lengthStale, measuring: !!measuring }; } };`)(
        effekseerContext, { isLoaded: true }, () => {}, { now: () => clock }, run => timers.push(run) && run, run => { const i = timers.indexOf(run); if (i >= 0) timers.splice(i, 1); },
        () => { log.shown++; }, () => {});
    return { api, log, timers, now: () => clock };
}

test('the length of an effect is measured in short slices, and at once where a play needs it', () => {
    const whole = measuringPreview(300, 0.5);
    whole.api.measureLength();
    assert.deepEqual(whole.api.state, { lengthFrames: 300, lengthOpen: false, lengthStale: false, measuring: false });

    const sliced = measuringPreview(300, 0.5);
    sliced.api.measureLength(true);
    let slices = 1, longest = sliced.now();
    while (sliced.timers.length) { const from = sliced.now(); sliced.timers.shift()(); longest = Math.max(longest, sliced.now() - from); slices++; }
    assert.deepEqual(sliced.api.state, whole.api.state);
    assert.ok(slices > 10 && longest <= 7, `${slices} slices, the longest ${longest} ms`);
    assert.equal(sliced.log.shown, 1);
    assert.equal(sliced.log.updates, whole.log.updates);

    const asked = measuringPreview(300, 0.5);
    asked.api.measureLength(true);
    asked.api.finishMeasuring();
    assert.deepEqual(asked.api.state, whole.api.state);
    assert.equal(asked.timers.length, 0);

    // Left behind: the pass is stopped and nothing goes on.
    const left = measuringPreview(300, 0.5);
    left.api.measureLength(true);
    left.api.dropMeasuring();
    assert.equal(left.timers.length, 0);
    assert.equal(left.log.stopped, 1);
    assert.equal(left.api.state.lengthStale, true);

    // An effect without an end: open, after 250 ms of work or 1800 ticks.
    for (const cost of [0.5, 0.01]) {
        const endless = measuringPreview(1e9, cost);
        endless.api.measureLength(true);
        while (endless.timers.length) endless.timers.shift()();
        assert.equal(endless.api.state.lengthOpen, true);
        assert.equal(endless.api.state.lengthFrames, cost === 0.5 ? 500 : 1800);
    }
});

test('a flash section that starts hidden draws its pictures when it is shown', () => {
    const Section = require(src('database/TargetFlashSection.js'));
    const drawn = [];
    const section = Object.create(Section.prototype);
    Object.assign(section, { element: { style: { display: 'none' } }, _captions: { *[Symbol.iterator]() { drawn.push(1); throw new Error('drawing'); } } });
    section._refresh();
    assert.equal(drawn.length, 0);
    assert.throws(() => section.setVisible(true), /drawing/);
    const code = fs.readFileSync(src('database/TargetFlashSection.js'), 'utf8');
    assert.match(code, /if \(timing\.hidden\) this\.element\.style\.display = 'none';[\s\S]{0,80}this\._build\(\);\s*this\.set\(null\);/);
    assert.match(fs.readFileSync(src('database/DatabaseAnimationEditor.js'), 'utf8'), /new TargetFlashSection\([\s\S]{0,900}hidden: true\s*\}\);/);
});
