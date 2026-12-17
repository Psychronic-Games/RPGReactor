'use strict';
// Forge › Icon Generator (owner, 2026-12-16): pixel-art icons from words with Solstice 62M, downloaded when wanted,
// written into the project's IconSet without touching any other icon, or saved one by one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const editor = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(editor, file), 'utf8');

test('the model is a download of its own, from our mirror, the converted encoder from nowhere else', () => {
    const Models = require('../src/forge/ForgeModels.js');
    const pack = Models.pack('icons-solstice');
    assert.ok(pack, 'the pack');
    assert.equal(pack.ship, false, 'never in an editor package');
    const manifest = JSON.parse(read('libs/icons/icons-solstice-files.json'));
    assert.deepEqual(manifest.files.map(f => f.path).sort(), ['encoder.onnx', 'model.onnx', 'tokenizer.json', 'tokenizer_config.json']);
    for (const f of manifest.files) { assert.ok(f.size > 0 && /^[0-9a-f]{64}$/.test(f.sha256), f.path); }
    const encoder = manifest.files.find(f => f.path === 'encoder.onnx');
    assert.equal(encoder.ours, true);
    assert.deepEqual(pack.urls(manifest, encoder), [`https://rpgreactor.org/downloads/models/solstice-62m-pixel-art/${manifest.revision}/encoder.onnx`], 'our mirror only');
    const model = manifest.files.find(f => f.path === 'model.onnx');
    assert.equal(pack.urls(manifest, model).length, 2, 'the model falls back to Hugging Face');
    assert.match(read('../.gitignore'), /^\/editor\/libs\/icons\/solstice\/$/m);
});

test('the tool is in the Forge, and its worker samples as the model does', () => {
    assert.match(read('src/forge/ForgeManager.js'), /id: 'icon-generator',\s*nameKey: 'menu\.iconGenerator',[\s\S]{0,200}ctor: \(\) => new IconGenerator\(\)/);
    assert.match(read('index.html'), /<script src="src\/forge\/IconGenerator\/IconGenerator\.js"><\/script>/);
    const worker = read('src/forge/IconGenerator/IconWorker.js');
    assert.match(worker, /const TEMPLATE = 'pixel art, 32px, ';/, 'the prompt template it was trained with');
    assert.match(worker, /const t0 = 1 - step \/ STEPS, t1 = 1 - \(step \+ 1\) \/ STEPS;[\s\S]{0,300}for \(let i = 0; i < x\.length; i\+\+\) x\[i\] \+= dt \* v\[i\];/, 'Euler steps from t = 1 to 0');
    assert.match(worker, /w: new Tensor\('float32', new Float32Array\(count\)\.fill\(guidance\), \[count\]\)/, 'guidance as the student takes it');
    assert.match(worker, /ortEnv\.wasm\.wasmPaths = new URL\('\.\.\/\.\.\/\.\.\/libs\/kokoro\/', import\.meta\.url\)\.href;/, 'the runtime files libs/kokoro already ships');
    assert.ok(fs.statSync(path.join(editor, 'libs/icons/icon-runtime.js')).size < 2 * 1048576, 'a small bundle');
});

test('putting an icon in the IconSet changes that cell alone: every other pixel, soft edges too, stays as it was', () => {
    global.window = global.window || {};
    const { IconGenerator } = require('../src/forge/IconGenerator/IconGenerator.js');
    const { PNG } = require('pngjs');
    const g = new IconGenerator();
    g._sheet = IconGenerator.blankSheet(512, 64);
    // A soft edge elsewhere on the sheet: a canvas, premultiplying alpha, would have changed its colour.
    const at = (7 * 512 + 40) * 4;
    g._sheet.data.set([201, 77, 13, 37], at);
    const icon = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < icon.length; i += 4) icon.set([10, 200, 30, 255], i);
    assert.equal(g._cellUsed(17), false);
    const before = g._setCell(17, icon);
    assert.equal(before.every(v => v === 0), true, 'what was there comes back for Undo');
    const written = PNG.sync.read(PNG.sync.write(g._sheet));
    assert.deepEqual([...written.data.subarray(at, at + 4)], [201, 77, 13, 37], 'the soft pixel exactly as it was');
    g._sheet = written;
    assert.equal(g._cellUsed(17), true);
    assert.equal(g._cellUsed(16), false);
    assert.deepEqual([...g._cellPixels(17).subarray(0, 4)], [10, 200, 30, 255]);
    g._grow();
    assert.equal(g._sheet.height, 96, 'a full sheet grows a row');
    assert.deepEqual([...g._sheet.data.subarray(at, at + 4)], [201, 77, 13, 37]);
    const source = read('src/forge/IconGenerator/IconGenerator.js');
    assert.match(source, /fs\.writeFileSync\(file, PNG\.sync\.write\(this\._sheet\)\);/, 'written from the exact pixels');
    assert.doesNotMatch(source, /toDataURL\('image\/png'\)\.split\(','\)\[1\];\s*const file = this\._iconSetPath\(\)/, 'never through a canvas');
});

test('its name and description are in every language', () => {
    const strings = read('src/I18nManager.js');
    for (const key of ['menu.iconGenerator', 'forge.iconGenerator.description']) assert.equal((strings.match(new RegExp(`"${key.replace('.', '\\.')}": "`, 'g')) || []).length, 18, key);
});

test('the model is chosen from a list, and the IconSet is shown as large as fits', () => {
    const { IconGenerator, IG_MODELS } = require('../src/forge/IconGenerator/IconGenerator.js');
    assert.ok(IG_MODELS.length >= 1 && IG_MODELS.every(m => m.id && m.pack && m.title && m.note), 'a list, with room for more');
    assert.ok(IG_MODELS.some(m => m.pack === 'icons-solstice'));
    const g = new IconGenerator();
    g._sheet = { width: 512, height: 512 };
    const at = room => { g.root = { querySelector: s => (s === '.rr-ig-sheet-wrap' ? { clientWidth: room + 14 } : null) }; return g._zoomNow(); };
    assert.equal(at(400), 1, 'never below 1');
    assert.equal(at(640), 1);
    assert.equal(at(800), 1.5, 'cells of 48 px for a laptop');
    assert.equal(at(1100), 2);
    assert.equal(at(1700), 3);
    assert.equal(at(4000), 4, 'at most 4');
    g.zoom = 3; assert.equal(at(400), 3, 'a zoom chosen is kept');
    const source = read('src/forge/IconGenerator/IconGenerator.js');
    assert.match(source, /on\('\.rr-ig-results', 'dragstart'/, 'an icon dragged');
    assert.match(source, /on\('\.rr-ig-sheet', 'drop'[\s\S]{0,400}this\._put\(\)/, 'and dropped onto a cell, put there');
    assert.doesNotMatch(source, /new ResizeObserver/, 'nothing reaches one in the Forge window: a size check');
});

test('the picked icon flips and turns, and turning back gives it back', () => {
    const { igTransform } = require('../src/forge/IconGenerator/IconGenerator.js');
    const icon = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < icon.length; i++) icon[i] = (i * 37 + 11) % 256;
    const px = (a, x, y) => Array.from(a.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 4));
    assert.deepEqual(px(igTransform(icon, 'h'), 0, 5), px(icon, 31, 5), 'across');
    assert.deepEqual(px(igTransform(icon, 'v'), 3, 0), px(icon, 3, 31), 'upside down');
    assert.deepEqual(px(igTransform(icon, 'cw'), 31, 0), px(icon, 0, 0), 'a quarter right: the top left goes top right');
    assert.deepEqual(px(igTransform(icon, 'ccw'), 0, 31), px(icon, 0, 0), 'a quarter left: the top left goes bottom left');
    assert.deepEqual(igTransform(igTransform(icon, 'h'), 'h'), icon);
    assert.deepEqual(igTransform(igTransform(icon, 'cw'), 'ccw'), icon);
    let four = icon; for (let i = 0; i < 4; i++) four = igTransform(four, 'cw');
    assert.deepEqual(four, icon);
});

test('a kept icon holds the icon itself, and one from the Workshop is checked before it opens', () => {
    const { igCleanRecipe } = require('../src/forge/IconGenerator/IconGenerator.js');
    const { PNG } = require('pngjs');
    const png = new PNG({ width: 32, height: 32 });
    for (let i = 0; i < png.data.length; i++) png.data[i] = i % 251;
    const base64 = PNG.sync.write(png).toString('base64');
    const r = igCleanRecipe({ model: 'solstice', prompt: 'iron key', seed: 7, guidance: 4, png: base64 });
    assert.ok(r); assert.deepEqual(Array.from(r.pixels), Array.from(png.data), 'every pixel as kept');
    assert.equal(r.prompt, 'iron key'); assert.equal(r.seed, 7);
    assert.equal(igCleanRecipe({ png: 'not a png' }), null);
    assert.equal(igCleanRecipe({ png: PNG.sync.write(new PNG({ width: 48, height: 48 })).toString('base64') }), null, 'only a 32x32 icon');
    assert.equal(igCleanRecipe({ png: 'A'.repeat(70000) }), null, 'no oversized record');
    assert.equal(igCleanRecipe({ model: 'other', png: base64 }).model, null, 'a model this editor lacks is dropped');
});

test('Remove clears a cell in the file, every other cell kept, and Undo puts it back', t => {
    const os = require('node:os');
    const { IconGenerator } = require('../src/forge/IconGenerator/IconGenerator.js');
    const { PNG } = require('pngjs');
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-icon-remove-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    fs.mkdirSync(path.join(project, 'img', 'system'), { recursive: true });
    const sheet = new PNG({ width: 512, height: 64 });
    for (let i = 0; i < sheet.data.length; i++) sheet.data[i] = 1 + (i % 250);
    const file = path.join(project, 'img', 'system', 'IconSet.png');
    fs.writeFileSync(file, PNG.sync.write(sheet));
    global.window = { dispatchEvent() {} }; global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
    t.after(() => { delete global.window; delete global.CustomEvent; });
    const g = new IconGenerator();
    g.projectPath = project; g._sheet = PNG.sync.read(fs.readFileSync(file)); g.cell = 18;
    g._drawSheet = () => {}; g._status = () => {}; g.root = null;
    g._clearCell();
    let back = PNG.sync.read(fs.readFileSync(file));
    for (let c = 0; c < 32; c++) {
        const x0 = (c % 16) * 32, y0 = Math.floor(c / 16) * 32;
        const alpha = back.data[((y0 + 5) * 512 + x0 + 5) * 4 + 3];
        if (c === 18) assert.equal(alpha, 0, 'cleared'); else assert.equal(alpha, sheet.data[((y0 + 5) * 512 + x0 + 5) * 4 + 3], 'cell ' + c + ' kept');
    }
    g._undoPut();
    back = PNG.sync.read(fs.readFileSync(file));
    assert.ok(Buffer.compare(back.data, sheet.data) === 0, 'put back exactly');
});

test('an icon already in the IconSet flips and turns in place, only its cell written, and Undo puts it back', t => {
    const os = require('node:os');
    const { IconGenerator, igTransform } = require('../src/forge/IconGenerator/IconGenerator.js');
    const { PNG } = require('pngjs');
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-icon-flip-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    fs.mkdirSync(path.join(project, 'img', 'system'), { recursive: true });
    const sheet = new PNG({ width: 512, height: 64 });
    for (let i = 0; i < sheet.data.length; i++) sheet.data[i] = 1 + ((i * 7) % 250);
    const file = path.join(project, 'img', 'system', 'IconSet.png');
    fs.writeFileSync(file, PNG.sync.write(sheet));
    global.window = { dispatchEvent() {} }; global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
    t.after(() => { delete global.window; delete global.CustomEvent; });
    const g = new IconGenerator();
    g.projectPath = project; g._sheet = PNG.sync.read(fs.readFileSync(file));
    g._drawSheet = () => {}; g._status = () => {}; g.root = null;
    const drawn = { prompt: 'key', seed: 1, pixels: new Uint8ClampedArray(32 * 32 * 4).fill(9) };
    g.results = [drawn]; g.picked = 0;
    g.cell = 20; g.focus = 'cell';
    const before = g._cellPixels(20);
    assert.ok(g._current().cell, 'the clicked cell is the icon worked on');
    g._turn('h');
    const after = PNG.sync.read(fs.readFileSync(file));
    for (let c = 0; c < 32; c++) {
        const x0 = (c % 16) * 32, y0 = Math.floor(c / 16) * 32, at = ((y0 + 3) * 512 + x0 + 2) * 4;
        if (c !== 20) assert.equal(after.data[at], sheet.data[at], 'cell ' + c + ' kept');
    }
    g._sheet = after;
    assert.deepEqual(Array.from(g._cellPixels(20)), Array.from(igTransform(before, 'h')), 'flipped across, in the file');
    assert.deepEqual(Array.from(drawn.pixels.slice(0, 4)), [9, 9, 9, 9], 'the icon picked on the left untouched');
    g._undoPut();
    assert.ok(Buffer.compare(PNG.sync.read(fs.readFileSync(file)).data, sheet.data) === 0, 'Undo: the file as it was');
    g.focus = 'result';
    assert.equal(g._current(), drawn, 'a pick on the left is worked on again');
    g.focus = 'cell'; g.cell = 40;
    assert.equal(g._current(), drawn, 'an empty cell leaves the pick worked on');
});
