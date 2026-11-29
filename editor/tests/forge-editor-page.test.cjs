'use strict';
// The editor page's script order for the Forge builders: each module after the ones it needs. These lived in the
// Character Builder and Prop Builder sweeps, where a check that reads index.html made a two-minute sweep run again for
// any script tag added anywhere on the page (2026-11-28). Here they cost a few milliseconds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'forge', 'Character3D');

// From character-3d-cloth.test.cjs.
test('the builder page loads the cloth before the model', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const at = name => html.indexOf('src/forge/Character3D/' + name + '.js');
    assert.ok(at('CharacterCloth') > 0 && at('CharacterCloth') < at('CharacterModel'));
});

// From character-3d-model-b.test.cjs.
test('the editor page loads each module after the ones it needs', () => {
    const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(page.indexOf('src/utils/ColorPopover.js') > 0 && page.indexOf('src/utils/ColorPopover.js') < page.indexOf('src/forge/Character3D/Character3DBuilder.js'), 'the color picker is loaded before the builder');
    // Props comes before Wardrobe: the garment-detail and Recon construction modules between them build with its meshes at load.
    const order = ['HumanTargets', 'HumanBody', 'CharacterOutfit', 'CharacterAtlas', 'CharacterProps', 'CharacterWardrobe', 'CharacterSkin', 'CharacterSpecies', 'CharacterHair', 'CreatureBody', 'CharacterGlb', 'CharacterShading', 'CharacterDetail', 'CharacterModel', 'Character3DBuilder'];
    const at = order.map(name => page.indexOf(`src/forge/Character3D/${name}.js`));
    assert.ok(at.every(i => i > 0), 'every module is loaded');
    assert.deepEqual(at.slice().sort((a, b) => a - b), at);
});

// From character-3d-model-c.test.cjs.
test('every module a builder file needs is on the page before it (in the editor, require resolves elsewhere)', () => {
    const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const rel = 'src/forge/Character3D/';
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
        if (file === 'CharacterPreviewBrowserEntry.js') {
            const client = fs.readFileSync(path.join(dir, 'CharacterPreviewBrowser.js'), 'utf8');
            assert.ok(client.includes(file), 'the preview client loads its dedicated worker entry');
            assert.equal(page.includes(rel + file), false, 'the worker entry never executes on the page');
            continue;
        }
        if (file === 'CharacterGameWorker.js' || file === 'CharacterControls.js') {
            const game = fs.readFileSync(path.join(dir, 'CharacterGameWorker.js'), 'utf8');
            assert.ok(game.includes('CharacterControls.js'), 'the in-game builder loads its controls');
            assert.equal(page.includes(rel + file), false, 'the in-game builder runs in a game, never on the editor page');
            continue;
        }
        if (file === 'CharacterPreviewTextures.js') {
            const browser = fs.readFileSync(path.join(dir, 'CharacterPreviewBrowserEntry.js'), 'utf8');
            const desktop = fs.readFileSync(path.join(dir, 'CharacterPreviewWorker.cjs'), 'utf8');
            assert.ok(browser.includes(file) && desktop.includes(file), 'both worker entries load their texture reducer');
            assert.equal(page.includes(rel + file), false, 'worker texture reductions do not load on the page');
            continue;
        }
        const at = page.indexOf(rel + file);
        assert.ok(at > 0, file + ' is loaded');
        for (const m of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/require\('\.\/([A-Za-z0-9]+)\.js'\)/g)) {
            const need = page.indexOf(rel + m[1] + '.js');
            assert.ok(need > 0 && need < at, `${file} needs ${m[1]}.js loaded before it`);
        }
    }
});

// From prop-nature-20261024.test.cjs.
test('the editor page loads the Nature files before the builder', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), at = f => html.indexOf(`src/forge/Props/${f}.js`);
    const order = ['PropModel', 'NatureKit', 'NatureTexture', 'TreeConstruction', 'PlantConstruction', 'RockConstruction', 'AlienFlora', 'NatureProp', 'PropBuilder'].map(at);
    order.forEach(i => assert.ok(i > 0));
    assert.deepEqual(order, order.slice().sort((a, b) => a - b));
    assert.ok(html.indexOf('src/utils/QuadricDecimator.js') < order[1], 'the decimator first');
});

// From prop-builder.test.cjs.
test('the Prop Builder is on the Forge sidebar and loaded by the editor page', () => {
    const forge = fs.readFileSync(path.join(root, 'src', 'forge', 'ForgeManager.js'), 'utf8');
    assert.match(forge, /id: 'prop-builder'[\s\S]*?new PropBuilder\(\)/);
    const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const order = ['PropCloth.js', 'PropMesh.js', 'PropCatalog.js', 'FlagDesign.js', 'FlagProp.js', 'PropModel.js', 'FramedProp.js', 'PictureProp.js', 'PropBuilder.js'].map(f => page.indexOf(`src/forge/Props/${f}`));
    order.forEach(i => assert.ok(i > 0));
    assert.deepEqual(order, order.slice().sort((a, b) => a - b), 'loaded in order');
    assert.ok(page.indexOf('src/forge/Character3D/CharacterGlb.js') < order[0], 'after the GLB writer');
    const paint=page.indexOf('src/forge/Props/PropPaint.js'),marks=page.indexOf('src/forge/Character3D/CharacterMarks.js');
    assert.ok(paint>0&&paint<marks&&marks<page.indexOf('src/forge/Character3D/CharacterAtlas.js'),'shared print sampling loads before character and prop cloth');
});

// From character-nonhumanoid.test.cjs.
test('the editor page loads the creature forms', () => {
    assert.ok(fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('Character3D/CreatureForms.js'));
});

// From character-3d-merfolk.test.cjs, whose GLB test pins the clip list below: the game's half, read from the runtime.
test('the merfolk\'s clips are names the game plays by themselves for idle, walking, swimming and treading', () => {
    const clips = ['Idle', 'Walk', 'Swim', 'Swim fast', 'Tread', 'Sit', 'Lie', 'Rest'];
    const R = {}, runtime = fs.readFileSync(path.join(root, '..', 'runtime', 'reactor_3d_models.js'), 'utf8');
    const block = runtime.slice(runtime.indexOf('Reactor3D.CLIP_STATE_NAMES = {'), runtime.indexOf('};', runtime.indexOf('Reactor3D.CLIP_STATE_NAMES = {')) + 2);
    require('node:vm').runInNewContext('var Reactor3D = R; ' + block, { R });
    for (const state of ['idle', 'walking', 'swimming', 'treading']) assert.ok(clips.some(name => R.CLIP_STATE_NAMES[state].includes(name.toLowerCase())), state + ' has its clip');
});
