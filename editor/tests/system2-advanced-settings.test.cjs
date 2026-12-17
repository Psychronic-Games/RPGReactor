'use strict';
// The project's Animation Frame Rate (owner, 2026-12-16: RPG Maker's 15 fps "looks really laggy"): Database › System 2 ›
// Advanced Settings sets how fast the Database's animations play; none set keeps RPG Maker's 15 for imported games,
// and new projects start at 30.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('the game plays an animation at the project\'s rate, RPG Maker\'s 15 with none set', () => {
    const source = read('runtime/reactor_sprites.js');
    const a = source.indexOf('Sprite_AnimationMV.FRAME_RATES'), b = source.indexOf('};', source.indexOf('Sprite_AnimationMV.prototype.setupRate', a)) + 2;
    assert.ok(a > 0 && b > a, 'the rate code');
    const rateFor = advanced => {
        const window = { $dataSystem: { advanced } };
        const context = { window, $dataSystem: window.$dataSystem, Sprite_AnimationMV: function() {} };
        context.Sprite_AnimationMV.prototype = {};
        vm.runInNewContext(source.slice(a, b), context);
        const sprite = Object.create(context.Sprite_AnimationMV.prototype);
        sprite.setupRate();
        return sprite._rate;
    };
    assert.equal(rateFor(undefined), 4, 'no advanced block: a picture every 4 frames, 15 fps');
    assert.equal(rateFor({}), 4);
    assert.equal(rateFor({ animationFps: 20 }), 3);
    assert.equal(rateFor({ animationFps: 30 }), 2);
    assert.equal(rateFor({ animationFps: 60 }), 1);
    assert.equal(rateFor({ animationFps: 45 }), 4, 'a rate not offered is RPG Maker\'s');
    assert.equal(rateFor({ animationFps: '30' }), 2, 'as text too');
});

test('System 2 offers the choice, and new projects start at 30', () => {
    const db = read('editor/src/database/DatabaseSystem2Editor.js');
    assert.match(db, /label: 'Animation Frame Rate', field: 'animationFps', type: 'select'/);
    assert.match(db, /advField === 'animationFps' \? parseFloat/, 'kept as a number');
    assert.match(read('editor/src/ProjectManager.js'), /windowOpacity: 192,\s*animationFps: 30\s*\}/, 'a blank new project');
    assert.equal(JSON.parse(read('template/Demo/data/System.json')).advanced.animationFps, 30, 'the Demo, which new projects copy');
});

test('System 2 chooses the Main and Number Font from the project\'s fonts folder', t => {
    const os = require('node:os');
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-sys2-fonts-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    fs.mkdirSync(path.join(project, 'fonts'));
    for (const name of ['b.woff', 'A.ttf', 'c.otf', 'notes.txt']) fs.writeFileSync(path.join(project, 'fonts', name), 'x');
    fs.mkdirSync(path.join(project, 'fonts', 'sub.ttf'));
    const source = read('editor/src/database/DatabaseSystem2Editor.js');
    const context = { require, window: {}, console };
    vm.runInNewContext(source + '\nthis.DatabaseSystem2Editor = DatabaseSystem2Editor;', context);
    const editor = new context.DatabaseSystem2Editor(null, { getCurrentProject: () => ({ path: project }) }, null, null);
    assert.deepEqual(Array.from(editor.projectFonts()), ['A.ttf', 'b.woff', 'c.otf'], 'font files only, by name');
    assert.deepEqual(Array.from(editor.fontOptions('b.woff'), o => o[0]), ['', 'A.ttf', 'b.woff', 'c.otf']);
    const missing = editor.fontOptions('gone.ttf');
    assert.equal(missing.at(-1)[0], 'gone.ttf', 'a font set before and not in the folder is kept');
    assert.match(missing.at(-1)[1], /not in the fonts folder/);
    assert.match(source, /label: 'Main Font', field: 'mainFontFilename', type: 'select', font: true/);
    assert.match(source, /label: 'Number Font', field: 'numberFontFilename', type: 'select', font: true/);
});
