'use strict';
// Tileset tiles worn as materials (owner, 2026-12-16): picked from the material grid's Tileset tab, kept as
// `tile:<sheet>:<x>,<y>,<w>,<h>`, cut from img/tilesets by the runtime and the editor, never shown as that text.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
const Popup = require(path.join(repoRoot, 'editor', 'src', 'utils', 'MaterialPopup.js'));

test('a tile material\'s name reads back to its sheet and square, and nothing else reads as one', () => {
    const name = Reactor3D.tileMaterialName('Outside_B', 96, 48, 48, 48);
    assert.equal(name, 'tile:Outside_B:96,48,48,48');
    assert.deepEqual(Reactor3D.tileMaterial(name), { sheet: 'Outside_B', x: 96, y: 48, w: 48, h: 48 });
    for (const other of ['Stone', '', 'tile:', 'tile:A:1,2,3', 'tile:../x:0,0,48,48', 'tile:A:0,0,0,48']) assert.equal(Reactor3D.tileMaterial(other), null, other);
    // The editor's grid reads the same names the runtime does.
    assert.deepEqual(Popup.tileOf(name), Reactor3D.tileMaterial(name));
    assert.equal(Popup.tileName('Outside_B', 96, 48, 48, 48), name);
    assert.equal(Popup.label(name), 'Outside_B · 3, 2', 'shown by sheet, column and row');
    assert.equal(Popup.label('Stone'), 'Stone');
});

test('the game cuts the tile out of its sheet once the sheet has loaded, and asks for no normal map or settings', () => {
    const drawn = [];
    const savedDocument = globalThis.document, savedImages = globalThis.ImageManager;
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: (...args) => drawn.push(args.slice(1)) }) }) };
    const listeners = [];
    const sheet = { _image: { id: 'sheet' }, ready: false, isReady() { return this.ready; }, isError: () => false, addLoadListener: fn => listeners.push(fn) };
    const asked = [];
    globalThis.ImageManager = { loadBitmap: (folder, file) => { asked.push(folder + file); return null; }, loadTileset: file => { asked.push('tileset ' + file); return sheet; } };
    try {
        const bitmap = Reactor3D.defaultMaterialLoader('tile:Outside_B:96,48,48,48');
        assert.deepEqual(asked, ['tileset Outside_B'], 'the sheet, not img/materials');
        assert.equal(bitmap.isReady(), false, 'waits for the sheet');
        let told = 0;
        bitmap.addLoadListener(() => told++);
        sheet.ready = true;
        listeners.forEach(fn => fn(sheet));
        assert.equal(bitmap.isReady(), true);
        assert.equal(told, 1);
        assert.deepEqual(drawn, [[96, 48, 48, 48, 0, 0, 48, 48]], 'its square of the sheet, at its own size');
        assert.equal(bitmap.canvas.width, 48);
        assert.equal(Reactor3D.materialSettingsExist('tile:Outside_B:96,48,48,48'), false);
    } finally {
        globalThis.document = savedDocument;
        globalThis.ImageManager = savedImages;
    }
    const world = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_world.js'), 'utf8');
    assert.match(world, /Reactor3D\.isMaterialCompanion\(name\) \|\| Reactor3D\.tileMaterial\(name\)/, 'no normal or roughness map is looked for');
    assert.match(world, /Reactor3D\.tileMaterial\(name\) \? THREE\.NearestFilter : THREE\.LinearFilter/, 'pixel art stays sharp up close');
});

test('autotiles are offered as their seamless middles, one per autotile', () => {
    const a2 = Popup.autotiles('A2', { width: 768, height: 576 });
    assert.equal(a2.length, 32);
    assert.deepEqual(a2[0], { x: 24, y: 72, w: 48, h: 48 }, 'a floor kind: the middle of the block under its swatch');
    assert.deepEqual(a2[9], { x: 96 + 24, y: 144 + 72, w: 48, h: 48 });
    const a3 = Popup.autotiles('A3', { width: 768, height: 384 });
    assert.equal(a3.length, 32);
    assert.deepEqual(a3[0], { x: 24, y: 24, w: 48, h: 48 }, 'a wall kind: the middle of its block');
    const a4 = Popup.autotiles('A4', { width: 768, height: 720 });
    assert.equal(a4.length, 48);
    assert.deepEqual(a4[8], { x: 24, y: 144 + 24, w: 48, h: 48 }, 'A4\'s second row is a wall kind, under the first row\'s three tiles');
    assert.deepEqual(a4[16], { x: 24, y: 240 + 72, w: 48, h: 48 });
});

test('the material in use shows a tile as its picture and its label, never as the stored text', () => {
    Popup.knowSheet('Outside_B', 'file:///p/img/tilesets/Outside_B.png', 768, 768);
    const html = Popup.tile({ value: 'tile:Outside_B:96,48,48,48', blank: 'Plain' });
    assert.match(html, /background-image:url\('file:\/\/\/p\/img\/tilesets\/Outside_B\.png'\)/);
    assert.match(html, /background-size:1600% 1600%/);
    assert.match(html, /background-position:13\.33\d*% 6\.66\d*%/);
    assert.match(html, /<span class="rr-material-tile-name is-tile">Outside_B · 3, 2<\/span>/);
    assert.doesNotMatch(html, /is-plain/);
});

test('the editor offers the map\'s sheets and loads tile materials from them', () => {
    const read = file => fs.readFileSync(path.join(repoRoot, 'editor', 'src', file), 'utf8');
    const bar = read('BuildHotbar.js'), view = read('MapEditor3D.js');
    assert.match(bar, /tilesets: this\.tileSheets\(\)/, 'every material grid of the Build bar has the Tileset tab');
    assert.match(view, /if \(tileOf\(name\)\) continue;/, 'no companions asked for');
    assert.match(view, /this\.loadSheetImage\(tile\.sheet\)\.then/);
    assert.match(view, /RRMaterialPopup\?\.knowSheet\?\.\(name, image\.src/);
    const strings = read('I18nManager.js');
    assert.equal((strings.match(/"Materials": "/g) || []).length, 17, 'Materials in every language');
    assert.match(read('I18nReviewedTranslations.js'), /"Tileset"/, 'Tileset: the reviewed translation');
});
