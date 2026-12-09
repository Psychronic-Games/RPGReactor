'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const c3dDir = path.resolve(__dirname, '../src/forge/Character3D');
const readC3D = file => fs.readFileSync(path.join(c3dDir, file), 'utf8');
const mkTmp = t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-audit-char-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
};

// ── 1. Browser Worker & CharacterModel Fit guard ────────────────────────────
test('1. CharacterPreviewBrowserEntry imports CharacterCyberwear, CharacterFit, and CreatureMouth in order', () => {
    const imports = [];
    const scope = {
        importScripts(...files) { imports.push(...files); },
        Map, Set, URL, performance, Promise
    };
    scope.self = scope;
    vm.runInNewContext(readC3D('CharacterPreviewBrowserEntry.js'), scope, { filename: 'CharacterPreviewBrowserEntry.js' });
    const idx = name => imports.indexOf(name);
    for (const name of ['CharacterCyberwear.js', 'CharacterFit.js', 'CreatureMouth.js']) {
        assert.ok(idx(name) > -1, `${name} must be imported`);
    }
    assert.ok(idx('CharacterCyberwear.js') < idx('CharacterWardrobe.js'), 'CharacterCyberwear before CharacterWardrobe');
    assert.ok(idx('CharacterFit.js') < idx('CharacterWardrobe.js'), 'CharacterFit before CharacterWardrobe');
    assert.ok(idx('CreatureForms.js') < idx('CreatureMouth.js') && idx('CreatureMouth.js') < idx('CreatureBody.js'), 'CreatureMouth between CreatureForms and CreatureBody');
});

test('1b. CharacterModel guards Fit.covered when Fit is absent', () => {
    const src = readC3D('CharacterModel.js');
    assert.match(src, /if\s*\(\s*r\.anatomy\.detail\s*&&\s*Fit\s*&&\s*outfit\.parts\?\.length\s*\)/);
    assert.match(src, /Fit\s*&&\s*Fit\.covered\(/);
});

// ── 2. Non-quadruped CreatureForms Attack clip name case ────────────────────
test('2. CreatureForms.sidecar names the attack action rule lowercase "attack" targeting clip "Attack"', () => {
    const Forms = require(path.join(c3dDir, 'CreatureForms.js'));
    for (const form of ['arthropod', 'worm', 'avian', 'bat', 'reptile', 'aquatic']) {
        const sc = Forms.sidecar({ form, clips: [{ name: 'Idle' }, { name: 'Attack' }, { name: 'Fly' }, { name: 'Swim' }] });
        const attack = sc.animations.find(a => a.clip === 'Attack');
        assert.ok(attack, `${form} has Attack clip rule`);
        assert.equal(attack.name, 'attack', `${form} action rule name is lowercase "attack"`);
        assert.equal(attack.trigger, 'action');
        assert.equal(attack.type, 'clip');
    }
});

// ── 3. Slimefolk battle animations & CharacterPoses.savedModel ──────────────
test('3. SlimeBody.sidecar wires battle animations and CharacterPoses.savedModel ignores slime plan', () => {
    const Slime = require(path.join(c3dDir, 'SlimeBody.js'));
    const Poses = require(path.join(c3dDir, 'CharacterPoses.js'));
    const sc = Slime.sidecar({});
    assert.equal(sc.rig, null);
    assert.ok(sc.surface && sc.surface.reflect > 0);
    const byName = new Map(sc.animations.map(a => [a.name, a]));
    assert.deepEqual(byName.get('Idle'), { name: 'Idle', type: 'clip', trigger: 'idle', clip: 'Idle' });
    assert.deepEqual(byName.get('Walk'), { name: 'Walk', type: 'clip', trigger: 'moving', clip: 'Walk' });
    assert.deepEqual(byName.get('attack'), { name: 'attack', type: 'clip', trigger: 'action', clip: 'Attack' });
    assert.deepEqual(byName.get('damage'), { name: 'damage', type: 'clip', trigger: 'action', clip: 'Hit' });
    assert.deepEqual(byName.get('dead'), { name: 'dead', type: 'clip', trigger: 'action', clip: 'Death' });

    // Slimefolk has a LeftArm bone; savedModel must still return null so humanoid clips/rig are never injected.
    const slimeLike = { plan: 'slime', bones: [{ name: 'Root', parent: -1, head: [0, 0, 0] }, { name: 'LeftArm', parent: 0, head: [0.2, 1, 0] }], parts: [] };
    assert.equal(Poses.savedModel(slimeLike, 'useful'), null);
});

// Helper to load Character3DBuilder class in a clean VM context with injectable stubs.
function loadBuilderEnv(overrides = {}) {
    const flushed = [];
    const env = {
        console, Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, RegExp, Error, TypeError,
        Uint8Array, Uint32Array, Float32Array, Int32Array, ArrayBuffer, Buffer, Promise, CustomEvent: function (t, d) { this.type = t; this.detail = d?.detail; },
        btoa: str => Buffer.from(str, 'binary').toString('base64'),
        setTimeout, clearTimeout,
        requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0),
        cancelAnimationFrame: id => clearTimeout(id),
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
        rrEscapeHtml: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        RRWriteFileAtomicSync: (io, target, data) => io.writeFileSync(target, data),
        require,
        process,
        RPGReactorHost: { flush: async () => { flushed.push(Date.now()); } },
        dispatchEvent: () => {},
        RRHumanBody: {
            ANCESTRY: ['african', 'asian', 'caucasian'],
            PEOPLES: [{ id: 'mixed', label: 'Mixed' }, { id: 'nordic', label: 'Nordic' }],
            sexOf: r => (r && r.gender < 0.5 ? 'female' : 'male'),
            normalizeRecipe: r => Object.assign({ plan: 'human', gender: 0.5, headSize: 1, shapes: {}, morph: {}, anatomy: { detail: false }, ancestry: { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 } }, r || {}),
            naturalRecipe: r => Object.assign({ plan: 'human', gender: 0.5, headSize: 1, shapes: {}, morph: {}, anatomy: { detail: false }, ancestry: { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 } }, r || {})
        },
        RRCharacterModel: {
            normalize: r => Object.assign({ plan: 'human', species: 'human', gender: 0.5, headSize: 1, shapes: {}, morph: { earsAway: 0, earHoles: 0 }, anatomy: { detail: false }, bodyHair: { fur: 0, length: 1, pattern: 'natural', regions: {} }, skinPattern: { eyeshadow: '' }, ancestry: { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 }, outfit: [], props: [], features: {}, eyes: { size: 1, pupilSize: 1 }, hair: { style: 'short', brows: { style: 'natural', height: 0 } } }, r || {}),
            fitsProp: () => true,
            build: () => ({ parts: [], bones: [], height: 1.7, textures: {}, clips: [] }),
            toGlb: async () => new Uint8Array([1, 2, 3, 4])
        },
        RRCharacterProps: { PROPS: [], BY_ID: new Map() },
        RRCharacterWardrobe: { PRESETS: [], GARMENTS: [], BY_ID: new Map() },
        RRCharacterSpecies: { SPECIES: [{ id: 'human', label: 'Human', group: 'Common', recipe: {} }], BY_ID: new Map(), FEATURES: {} },
        RRRandomPartsMenu: { icon: () => '', html: () => '', bind: () => {}, load: () => new Set(['body']), save: () => {}, render: () => {} },
        ...overrides
    };
    env.window = env;
    env.globalThis = env;
    vm.runInNewContext(readC3D('Character3DBuilder.js'), env, { filename: 'Character3DBuilder.js' });
    return { env, Character3DBuilder: env.Character3DBuilder, flushed };
}

// ── 4. Overwriting exported model with different body plan ──────────────────
test('4. _writeModel replaces stale body-plan animations/rig and deletes stale model.rig.bin', async t => {
    const projectDir = mkTmp(t);
    const folder = path.join(projectDir, '3d', 'Characters', 'Hero');
    fs.mkdirSync(folder, { recursive: true });
    // Pretend Hero was previously exported as a Humanoid with rig, rig.bin, custom pose, and 3D Models scale.
    fs.writeFileSync(path.join(folder, 'model.json'), JSON.stringify({
        scale: 1.25,
        rig: { template: 'humanoid', bones: [] },
        creature: { form: 'old' },
        animations: [
            { name: 'attack', type: 'clip', trigger: 'action', clip: 'Sword Swing' },
            { name: 'WavePose', type: 'pose', trigger: 'action', pose: {} }
        ]
    }));
    fs.writeFileSync(path.join(folder, 'model.rig.bin'), Buffer.from([7, 8, 9]));

    const { Character3DBuilder } = loadBuilderEnv({
        RRCharacterModel: {
            normalize: r => r,
            build: () => ({
                plan: 'slime', parts: [], bones: [], height: 1.0, textures: {}, clips: [],
                sidecar: {
                    rig: null,
                    surface: { reflect: 0.45 },
                    animations: [{ name: 'attack', type: 'clip', trigger: 'action', clip: 'Attack' }]
                }
            }),
            toGlb: async () => new Uint8Array([0x67, 0x6c, 0x54, 0x46])
        },
        RRCharacterPoses: { savedModel: () => null }
    });
    const b = new Character3DBuilder();
    b.pack = {};
    b.recipe = { plan: 'slime', species: 'slimefolk' };
    b.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    b._thumbnail = () => null;
    b._paintSkinNow = async () => null;

    const ok = await b._writeModel('Hero', () => true);
    assert.equal(ok, true);
    const saved = JSON.parse(fs.readFileSync(path.join(folder, 'model.json'), 'utf8'));
    assert.equal(saved.scale, 1.25, 'unrelated 3D Models metadata preserved');
    assert.equal(saved.rig, null, 'stale humanoid rig replaced with slime rig: null');
    assert.equal('creature' in saved, false, 'stale creature field removed');
    assert.deepEqual(saved.animations, [
        { name: 'attack', type: 'clip', trigger: 'action', clip: 'Attack' },
        { name: 'WavePose', type: 'pose', trigger: 'action', pose: {} }
    ], 'stale humanoid clip replaced while custom pose rule preserved');
    assert.equal(fs.existsSync(path.join(folder, 'model.rig.bin')), false, 'stale model.rig.bin deleted');
});

// ── 5. Path traversal, case-only rename, png preserve, WebHost base64, flush ─
test('5. _folderName, Groups.normalize, saveDesign case-only rename/png preserve, _toBase64, and host flush', async t => {
    const projectDir = mkTmp(t);
    const { Character3DBuilder, flushed } = loadBuilderEnv({
        RRDialog: { confirm: async () => true, prompt: async () => 'NewName' }
    });
    const b = new Character3DBuilder();
    b.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    b.root = { querySelector: () => null };
    b._status = () => {};
    b._renderDesignGroups = () => {};

    // Path traversal & control chars & leading/trailing dots
    assert.equal(b._folderName('..'), '');
    assert.equal(b._folderName('.'), '');
    assert.equal(b._folderName('...'), '');
    assert.equal(b._folderName('../secret\x00name...'), 'secretname');
    assert.equal(b._folderName('  .Hero.  '), 'Hero');

    const Groups = require(path.join(c3dDir, 'CharacterGroups.js'));
    assert.equal(Groups.normalize({ name: '..' }).name, Groups.DEFAULT.name);
    assert.equal(Groups.normalize({ name: '...\x07...' }).name, Groups.DEFAULT.name);
    assert.equal(Groups.normalize({ name: '..Guards..' }).name, 'Guards');

    // WebHost Uint8Array base64 (not comma-separated bytes!)
    const u8 = new Uint8Array([137, 80, 78, 71]);
    assert.equal(b._toBase64(u8), Buffer.from(u8).toString('base64'));
    assert.equal(b._toBase64(Buffer.from(u8)), Buffer.from(u8).toString('base64'));

    // Move design between groups when _thumbnail() is null -> preserves .png and flushes host
    const heroesDir = b._designsDir('Heroes');
    fs.mkdirSync(heroesDir, { recursive: true });
    fs.writeFileSync(path.join(heroesDir, 'Ada.json'), JSON.stringify({ recipe: {} }));
    fs.writeFileSync(path.join(heroesDir, 'Ada.png'), Buffer.from([1, 2, 3, 4]));
    b.name = 'Ada';
    b.designGroup = 'Mages';
    b._openedDesign = { group: 'Heroes', name: 'Ada' };
    b._thumbnail = () => null;
    const flushesBefore = flushed.length;
    await b.saveDesign();
    assert.ok(fs.existsSync(path.join(b._designsDir('Mages'), 'Ada.json')), 'moved json exists');
    assert.deepEqual(fs.readFileSync(path.join(b._designsDir('Mages'), 'Ada.png')), Buffer.from([1, 2, 3, 4]), 'preserved png when thumbnail is null');
    assert.equal(fs.existsSync(path.join(heroesDir, 'Ada.json')), false, 'old group json removed');
    assert.ok(flushed.length > flushesBefore, 'RPGReactorHost.flush called on saveDesign');

    // Case-only group rename (Mages -> mages) must NOT delete old group files
    b._openedDesign = { group: 'Mages', name: 'Ada' };
    b.designGroup = 'mages';
    await b.saveDesign();
    assert.ok(fs.existsSync(path.join(b._designsDir('Mages'), 'Ada.json')), 'case-only group rename did not delete original file');

    // Delete design calls flush
    const beforeDel = flushed.length;
    await b._deleteDesign('Mages', 'Ada');
    assert.ok(flushed.length > beforeDel, 'RPGReactorHost.flush called on _deleteDesign');
});

// ── 6. Web Editor guards (_syncHeldPreview, _computeOutfitImport, OutfitTransfer)
test('6. Web Editor fallbacks when fs.promises / process.versions.node / fs.mkdtempSync are absent', async t => {
    const { Character3DBuilder } = loadBuilderEnv({
        process: {},
        require: mod => {
            if (mod === 'fs') return { readFileSync: () => new Uint8Array([1, 2, 3, 4]), existsSync: () => true };
            if (mod === 'path') return path;
            return require(mod);
        }
    });
    const b = new Character3DBuilder();
    await assert.rejects(() => b._computeOutfitImport({}, {}, {}, [], () => {}), /desktop editor/i);

    // _syncHeldPreview falls back to fs.readFileAsync when fs.promises is missing
    let readAsyncCalled = false;
    let readModelCalled = false;
    const env2 = loadBuilderEnv({
        require: mod => {
            if (mod === 'fs') return { readFileAsync: async () => { readAsyncCalled = true; return new Uint8Array([1, 2, 3, 4]); } };
            if (mod === 'path') return path;
            return require(mod);
        },
        ModelGraphicPicker: { resolveModelFile: () => ({ filePath: '/virtual/sword.glb' }) },
        Reactor3D: {
            readModelAsync: async () => { readModelCalled = true; return { userData: {}, traverse: () => {}, removeFromParent: () => {} }; },
            readHeldRig: () => ({ grip: [0, 0, 0] }),
            heldShape: () => null
        }
    });
    const b2 = new env2.Character3DBuilder();
    b2.root = {};
    b2._view = { heldRequest: 0, bones: [], boneDefs: [] };
    b2.projectController = { getCurrentProject: () => ({ path: '/virtual' }) };
    b2._heldName = 'Sword';
    b2._heldModels = () => [{ name: 'Sword', ext: '.glb', sidecar: {} }];
    b2._attachHeldPreview = () => {};
    b2._draw = () => {};
    b2._status = () => {};
    await b2._syncHeldPreview();
    assert.equal(readAsyncCalled, true, '_syncHeldPreview used fs.readFileAsync without fs.promises');
    assert.equal(readModelCalled, true);

    // CharacterOutfitTransfer keepPrepared / removeProject guard missing fs.mkdtempSync
    const transferEnv = {
        console, Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Error, TypeError,
        Uint8Array, Uint32Array, Float32Array, Int32Array, ArrayBuffer, Buffer, Promise,
        RRHumanBody: {}, RRCharacterOutfit: {}, RRCharacterSimplify: {},
        require: mod => mod === 'fs' ? { mkdirSync: () => {}, existsSync: () => false } : mod === 'path' ? path : require(mod.startsWith('.') ? path.join(c3dDir, mod) : mod)
    };
    transferEnv.window = transferEnv;
    vm.runInNewContext(readC3D('CharacterOutfitTransfer.js'), transferEnv, { filename: 'CharacterOutfitTransfer.js' });
    const T = transferEnv.RRCharacterOutfitTransfer;
    await assert.rejects(
        () => T.keepPrepared({ GARMENTS: [] }, { state: 'prepared', outfit: {}, picture: { width: 1, height: 1 }, file: '/p/a.glb', projectPath: '/p', label: 'Coat' }),
        /desktop editor/i
    );
    assert.throws(() => T.removeProject({ GARMENTS: [] }, '/p', 'project:Coat'), /desktop editor/i);
});

// ── 7. Sprite Sheet workspace fixes ─────────────────────────────────────────
test('7. CharacterSpriteSheet posesFor, CLIPS, merRock hide/restore, expression restore, Chibi hide for Slime, busy before dialog, blob revoke', () => {
    const Sheet = require(path.join(c3dDir, 'CharacterSpriteSheet.js'));
    const Merfolk = require(path.join(c3dDir, 'MerfolkBody.js'));
    const Centaur = require(path.join(c3dDir, 'CharacterCentaur.js'));
    const Slime = require(path.join(c3dDir, 'SlimeBody.js'));
    const Creature = require(path.join(c3dDir, 'CreatureBody.js'));

    // Resolve walk/run/attack clips for each body plan's pose IDs
    const pick = (ids, clip) => Sheet.resolveClip(clip, id => ids.has(id));
    const merIds = new Set(Merfolk.POSES.map(p => p.id));
    assert.equal(pick(merIds, 'walk'), 'glide');
    assert.equal(pick(merIds, 'run'), 'swimFast');

    const cenIds = new Set(Centaur.POSES.map(p => p.id));
    assert.equal(pick(cenIds, 'walk'), 'walk');
    assert.equal(pick(cenIds, 'run'), 'trot');

    const slimeIds = new Set(Slime.POSES.map(p => p.id));
    assert.equal(pick(slimeIds, 'walk'), 'walk');
    assert.equal(pick(slimeIds, 'run'), 'walk');
    assert.equal(pick(slimeIds, 'attack'), 'attack');
    assert.equal(pick(slimeIds, 'hit'), 'hit');
    assert.equal(pick(slimeIds, 'dead'), 'death');

    const birdIds = new Set(Creature.posesFor({ morphology: 'avian', kind: 'bird' }).map(p => p.id));
    assert.equal(pick(birdIds, 'walk'), 'crawl');
    assert.equal(pick(birdIds, 'run'), 'fly');
    assert.equal(pick(birdIds, 'attack'), 'attack');

    const fishIds = new Set(Creature.posesFor({ morphology: 'aquatic', kind: 'shark' }).map(p => p.id));
    assert.notEqual(pick(fishIds, 'walk'), 'idle');
    assert.notEqual(pick(fishIds, 'run'), 'idle');
    assert.equal(pick(fishIds, 'attack'), 'attack');

    // Source checks for merRock visibility restore, expression restore, Slime Chibi guard, busy-before-dialog, blob revoke, host flush
    const src = readC3D('CharacterSpriteSheet.js');
    assert.match(src, /if\s*\(view\.merRock\)\s*view\.merRock\.visible\s*=\s*false/);
    assert.match(src, /if\s*\(view\.merRock\s*&&\s*saved\.merRock\s*!==\s*null\)\s*view\.merRock\.visible\s*=\s*saved\.merRock/);
    assert.match(src, /setExpression\(builder,\s*saved\.expression\)/);
    assert.match(src, /const plan = builder\.recipe\?\.plan \|\| builder\._result\?\.plan/);
    assert.match(src, /plan !== 'human'/);
    assert.ok(src.indexOf("panel.dataset.busy = '1';") < src.indexOf('RRDialog.prompt'), 'busy set before prompt/confirm dialogs');
    assert.match(src, /URL\.revokeObjectURL\(img\.src\)/);
    assert.match(src, /RPGReactorHost\?\.flush\?\.\(\)/);
});

// ── 8. Forge UI, state & switching bugs ─────────────────────────────────────
test('8. Character3DBuilder UI/state/switching fixes, BodyArtPanel Tail hide, Model.random species preservation, Groups.Tool no-project & openInBuilder', () => {
    let lastTimeoutWait = null;
    const { env, Character3DBuilder } = loadBuilderEnv({
        setTimeout: (fn, ms) => { lastTimeoutWait = ms; return 1; },
        clearTimeout: () => {},
        RRCharacterCentaur: { fitsProp: id => id !== 'harness', SLIDERS: [{ key: 'size', natural: [0.7, 1.1] }] },
        RRMerfolkBody: { LENGTH: { natural: [1.05, 1.5] } },
        RRCharacterProps: { PROPS: [{ id: 'glasses', label: 'Glasses', group: 'Face' }, { id: 'harness', label: 'Harness', group: 'Body' }], BY_ID: new Map() }
    });
    const b = new Character3DBuilder();

    // _pumpThumbs passes `wait` to setTimeout
    b._thumbQueue = [{ key: 'a', sig: 's' }];
    b._pumpThumbs(275);
    assert.equal(lastTimeoutWait, 275, '_pumpThumbs uses wait parameter');

    // add-garment / add-prop keeps this.folded intact
    b.folded = { 'Body:Torso': true };
    b._replace = () => {};
    b._onClick({
        preventDefault: () => {},
        target: { closest: () => ({ dataset: { act: 'add-garment', id: 'tshirt' }, isConnected: true }) }
    });
    assert.deepEqual(b.folded, { 'Body:Torso': true }, 'add-garment does not clear folded state');

    // Ancestry slider clears ancestry.people
    b.recipe = env.RRCharacterModel.normalize({ ancestry: { people: 'nordic', african: 0.2, asian: 0.2, caucasian: 0.6 } });
    b._set('ancestry.african', 0.8);
    assert.equal(b.recipe.ancestry.people, undefined, 'moving ancestry slider clears ancestry.people');

    // Generate Group button hidden state toggles in _renderPanel
    const crowdBtn = { hidden: false };
    const dummyPanel = { scrollTop: 0, innerHTML: '', querySelectorAll: () => [] };
    b.root = {
        querySelector: sel => sel === '.rr-c3d-crowd' ? crowdBtn : sel === '.rr-c3d-panel' ? dummyPanel : { innerHTML: '', disabled: false },
        querySelectorAll: () => []
    };
    b._tabs = () => [['species', 'Species']];
    b._tabGroups = () => [{ id: 'species', label: 'Species', tabs: [['species', 'Species']] }];
    b._speciesTab = () => '';
    b._cardify = () => {};
    b._syncSliders = () => {};
    b._refreshThumbs = () => {};
    b._randomPartList = () => [];
    b._randomKey = () => 'k';
    b.recipe = { plan: 'slime', species: 'slimefolk', bodyHair: { fur: 0 }, morph: { earsAway: 0 }, skinPattern: { eyeshadow: '' } };
    b._renderPanel();
    assert.equal(crowdBtn.hidden, true, 'Generate Group hidden for Slimefolk');
    b.recipe = { plan: 'human', species: 'human', bodyHair: { fur: 0 }, morph: { earsAway: 0 }, skinPattern: { eyeshadow: '' } };
    b._renderPanel();
    assert.equal(crowdBtn.hidden, false, 'Generate Group visible for Human');
    b.recipe = { plan: 'quadruped', kind: 'dog', bodyHair: { fur: 0 }, morph: { earsAway: 0 }, skinPattern: { eyeshadow: '' } };
    b._renderPanel();
    assert.equal(crowdBtn.hidden, true, 'Generate Group hidden for Non-humanoid');

    // Dependent panel re-renders when bodyHair.fur crosses 0 or morph.earsAway crosses 0.6
    b.recipe = env.RRCharacterModel.normalize({ plan: 'human', bodyHair: { fur: 0, length: 1, pattern: 'natural', regions: {} }, morph: { earsAway: 0, earHoles: 0 }, skinPattern: { eyeshadow: '' } });
    b._queueRebuild = () => {};
    b._commit = () => {};
    let panelRenders = 0;
    const origRender = b._renderPanel.bind(b);
    b._renderPanel = () => { panelRenders++; origRender(); };
    b._renderPanel();
    panelRenders = 0;
    b._onInput({ target: { type: 'range', value: '0.5', dataset: { path: 'bodyHair.fur' }, isConnected: true } }, false);
    b._onInput({ target: { type: 'range', value: '0.5', dataset: { path: 'bodyHair.fur' }, isConnected: true } }, true);
    assert.equal(panelRenders, 1, 'panel re-rendered when bodyHair.fur crossed 0');

    panelRenders = 0;
    b._onInput({ target: { type: 'range', value: '0.8', dataset: { path: 'morph.earsAway' }, isConnected: true } }, false);
    b._onInput({ target: { type: 'range', value: '0.8', dataset: { path: 'morph.earsAway' }, isConnected: true } }, true);
    assert.equal(panelRenders, 1, 'panel re-rendered when morph.earsAway crossed 0.6');

    // Centaur props tab filters out harness via RRCharacterCentaur.fitsProp
    let offeredProps = null;
    b._loadOutfitEmblems = () => {};
    b._heldModels = () => [];
    b._addPicker = (id, label, list) => { if (id === 'prop') offeredProps = list; return ''; };
    b._section = () => '';
    b.recipe = env.RRCharacterModel.normalize({ plan: 'human', species: 'centaur', props: [] });
    b._propsTab();
    assert.deepEqual(offeredProps.map(p => p.id), ['glasses'], 'harness filtered out for Centaur');

    // needsExtreme detects extreme bounds across headSize, morph, anatomy, features, slime
    assert.equal(Character3DBuilder.needsExtreme({ plan: 'human', headSize: 1.8 }), true);
    assert.equal(Character3DBuilder.needsExtreme({ plan: 'human', morph: { eyeWide: 2.0 } }), true);
    assert.equal(Character3DBuilder.needsExtreme({ plan: 'human', anatomy: { detail: true, nippleProjection: 5 } }), true);
    assert.equal(Character3DBuilder.needsExtreme({ plan: 'human', features: { wings: { type: 'feathered', size: 2.4 } } }), true);
    assert.equal(Character3DBuilder.needsExtreme({ plan: 'slime', size: 2.2 }), true);
    assert.equal(Character3DBuilder.needsExtreme({ plan: 'slime', size: 1.0, eyes: { size: 1.0 } }), false);

    // BodyArtPanel hides Tail picker for Merfolk & Centaur
    const artEnv = Object.assign({}, env, {
        RRCharacterBodyArt: { LIMBS: [], CYBER_STYLES: [], EYE_STYLES: [], FACE_STUDS: [], FACE_PLATES: [], SIDES: [], CYBER_BY_ID: new Map(), MAX_LIMBS: 4 },
        RRCharacterBodyArtMotifs: { MOTIFS: [], BY_ID: new Map() }
    });
    artEnv.window = artEnv;
    vm.runInNewContext(readC3D('CharacterBodyArtPanel.js'), artEnv, { filename: 'CharacterBodyArtPanel.js' });
    const featuresAsked = [];
    const artHost = {
        recipe: { species: 'merfolk' },
        _t: s => s,
        _section: () => '',
        _select: () => '',
        _bodyFeature: key => { featuresAsked.push(key); return ''; }
    };
    const emptyArt = { limbs: [], eye: { side: 'none' }, face: { studs: 'none', plate: 'none' } };
    artEnv.Character3DBuilder.prototype._artCyber.call(artHost, emptyArt);
    assert.deepEqual(featuresAsked, ['wings', 'horns', 'ears'], 'Merfolk hides Tail picker in BodyArt cybernetics');
    featuresAsked.length = 0;
    artHost.recipe.species = 'centaur';
    artEnv.Character3DBuilder.prototype._artCyber.call(artHost, emptyArt);
    assert.deepEqual(featuresAsked, ['wings', 'horns', 'ears'], 'Centaur hides Tail picker in BodyArt cybernetics');
    featuresAsked.length = 0;
    artHost.recipe.species = 'human';
    artEnv.Character3DBuilder.prototype._artCyber.call(artHost, emptyArt);
    assert.deepEqual(featuresAsked, ['tail', 'wings', 'horns', 'ears'], 'Human shows Tail picker in BodyArt cybernetics');

    // CharacterModel.random preserves Angel halo and non-human signature eye colors
    const Model = require(path.join(c3dDir, 'CharacterModel.js'));
    const angel = Model.random(42, { species: 'angel' });
    assert.ok(angel.props.some(p => p.id === 'halo'), 'random Angel preserves signature halo prop');
    assert.equal(angel.eyes.color, '#5aa8e8', 'random Angel preserves signature eye color');
    const alien = Model.random(42, { species: 'alien' });
    assert.equal(alien.eyes.color, '#0a0a0e', 'random Alien preserves signature eye color');
    const vampire = Model.random(42, { species: 'vampire' });
    assert.equal(vampire.eyes.color, '#9c2936', 'random Vampire preserves signature eye color');

    // CharacterGroups.Tool.renderInto shows empty message immediately without project, and openInBuilder syncs extreme & history
    const Groups = require(path.join(c3dDir, 'CharacterGroups.js'));
    const tool = new Groups.Tool();
    const container = { innerHTML: '' };
    tool.renderInto(container, { getCurrentProject: () => null });
    assert.match(container.innerHTML, /Open a project to use Forge tools\./);
    assert.equal(tool._wait, undefined, 'no 60s wait interval started when no project is open');

    const prevReactor = globalThis.reactor, prevC3D = globalThis.Character3DBuilder;
    try {
        let openedTool = null;
        const real = { _committed: 'old', _undo: ['x'], _redo: ['y'] };
        globalThis.Character3DBuilder = Object.assign(function () {}, { needsExtreme: Character3DBuilder.needsExtreme });
        globalThis.reactor = { forgeManager: { character3dBuilder: real, openTool: id => { openedTool = id; } } };
        tool.openInBuilder({ name: 'Giant', recipe: { plan: 'human', headSize: 1.9 } });
        assert.equal(openedTool, 'character-3d-builder');
        assert.equal(real.extreme, true, 'openInBuilder detects extreme bounds');
        assert.equal(real._committed, JSON.stringify(real.recipe), 'openInBuilder syncs _committed when _view is null');
        assert.deepEqual(real._undo, []);
        assert.deepEqual(real._redo, []);
    } finally {
        globalThis.reactor = prevReactor;
        globalThis.Character3DBuilder = prevC3D;
    }
});

// ── 9. WebGL / Worker / Memory lifecycle leaks ──────────────────────────────
test('9. detach() cleans workers/overlays/timers even with view==null, Cloth.dispose(), Clothes bitmap.close(), Atlas memo rollback', async () => {
    const events = [];
    const { Character3DBuilder } = loadBuilderEnv({
        clearTimeout: id => events.push('clearTimeout:' + id),
        cancelAnimationFrame: id => events.push('cancelRAF:' + id),
        RRCharacterCloth: { dispose: () => events.push('cloth.dispose') }
    });
    const b = new Character3DBuilder();
    b._view = null;
    b._shadeTimer = 99;
    b._scrollFrame = 77;
    b._talk = { stop: () => events.push('talk.stop') };
    b._worker = { terminate: () => events.push('worker.terminate') };
    b._skinWorkerRef = { terminate: () => events.push('skin.terminate') };
    b._shapeWorkerRef = { terminate: () => events.push('shape.terminate') };
    b._liveFailed = true;
    b.root = {
        querySelector: sel => sel === '.rr-c3d-spriteview'
            ? { _close: () => events.push('spriteview.close') }
            : sel === '.rr-c3d-gen'
                ? { _dispose: () => events.push('gen.dispose'), remove: () => events.push('gen.remove') }
                : null
    };
    b.detach();
    for (const expected of ['clearTimeout:99', 'cancelRAF:77', 'talk.stop', 'spriteview.close', 'gen.dispose', 'gen.remove', 'worker.terminate', 'skin.terminate', 'shape.terminate', 'cloth.dispose']) {
        assert.ok(events.includes(expected), `detach() performed ${expected} even when view was null`);
    }
    assert.equal(b._liveFailed, false, 'detach() resets _liveFailed');

    // With view present, floor, blob, merRock are disposed
    const disposed = [];
    const mkMesh = label => ({ geometry: { dispose: () => disposed.push(label + '.geo') }, material: { dispose: () => disposed.push(label + '.mat') } });
    b._view = {
        frame: 1, loop: 2, textures: new Map(), scene: { remove: () => disposed.push('merRock.remove') },
        floor: mkMesh('floor'), blob: mkMesh('blob'), merRock: mkMesh('merRock'),
        renderer: { dispose: () => disposed.push('renderer'), forceContextLoss: () => {} }
    };
    b._clearModel = () => {};
    b._dropHeldPreview = () => {};
    b.detach();
    for (const expected of ['floor.geo', 'floor.mat', 'blob.geo', 'blob.mat', 'merRock.remove', 'merRock.geo', 'merRock.mat']) {
        assert.ok(disposed.includes(expected), `detach() disposed ${expected}`);
    }

    // CharacterCloth exports dispose()
    const Cloth = require(path.join(c3dDir, 'CharacterCloth.js'));
    assert.equal(typeof Cloth.dispose, 'function');
    Cloth.dispose();

    // CharacterClothes.preload closes every ImageBitmap
    let closedBitmaps = 0;
    const clothesEnv = {
        console, Map, Set, Array, Object, Uint8Array, Uint16Array, Int16Array, Uint32Array, Float32Array, Uint8ClampedArray, Promise,
        createImageBitmap: async () => ({ width: 2, height: 2, close: () => { closedBitmaps++; } }),
        OffscreenCanvas: function () { return { getContext: () => ({ drawImage: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(16) }) }) }; },
        RRHumanBody: { DATA_PATH: 'data' },
        fetch: async url => {
            if (url.endsWith('clothes.json')) {
                const zero = [0, 0];
                return {
                    json: async () => ({
                        garments: {
                            g1: { texture: 'g1.png', layout: { refs: zero, weights: zero, offsets: zero, anchor: zero, source: zero, uv: zero, index: zero, region: zero, hidden: zero } }
                        }
                    })
                };
            }
            if (url.endsWith('clothes.bin')) return { arrayBuffer: async () => new ArrayBuffer(0) };
            return { blob: async () => ({}) };
        }
    };
    clothesEnv.window = clothesEnv;
    vm.runInNewContext(readC3D('CharacterClothes.js'), clothesEnv, { filename: 'CharacterClothes.js' });
    await clothesEnv.RRCharacterClothes.preload({}, 'data');
    assert.equal(closedBitmaps, 1, 'CharacterClothes.preload closes every decoded ImageBitmap');

    // CharacterAtlas rolls back memo.anId and memo.shoe when postMessage / Threads throws
    const atlasSrc = readC3D('CharacterAtlas.js');
    assert.match(atlasSrc, /touched\.push\(\[memo,\s*memo\.anId\]\)/);
    assert.match(atlasSrc, /for\s*\(const\s*\[memo,\s*prev\]\s*of\s*touched\)\s*memo\.anId\s*=\s*prev/);
    assert.match(atlasSrc, /touched\.push\(\[memo,\s*memo\.shoe\]\)/);
    assert.match(atlasSrc, /for\s*\(const\s*\[memo,\s*prev\]\s*of\s*touched\)\s*memo\.shoe\s*=\s*prev/);
});

// ── 10. CharacterControls & CharacterGameWorker ─────────────────────────────
test('10. CharacterControls enforces plan against quadruped, calls dressFor(female), and filters presets for Merfolk/Centaur', () => {
    const Controls = require(path.join(c3dDir, 'CharacterControls.js'));
    const Wardrobe = require(path.join(c3dDir, 'CharacterWardrobe.js'));

    // Enforces plan: 'human' when rules.species is 'human' even if recipe sends plan: 'quadruped'
    const quad = Controls.enforce({ plan: 'quadruped', kind: 'dog', species: 'human' }, { species: 'human' });
    assert.equal(quad.plan, 'human');
    assert.equal(quad.species, 'human');

    // Enforces plan: 'human' if recipe tries plan: 'slime' when only human allowed
    const fakeSlime = Controls.enforce({ plan: 'slime', species: 'slimefolk' }, { species: 'human' });
    assert.equal(fakeSlime.plan, 'human');
    assert.equal(fakeSlime.species, 'human');

    // Merfolk-only and Centaur-only rules filter out presets whose items would all be stripped
    const merOpts = Controls.tabs({ species: 'merfolk' }).find(t => t.id === 'outfit').controls[0].options.map(o => o.id);
    assert.equal(merOpts.includes('summerdress'), false, 'Merfolk is not offered Summer dress');
    assert.equal(merOpts.includes('generatedSwimmer'), false, 'Merfolk is not offered Swimmer');
    assert.ok(merOpts.includes('casual'), 'Merfolk is offered Casual (top survives)');

    const cenOpts = Controls.tabs({ species: 'centaur' }).find(t => t.id === 'outfit').controls[0].options.map(o => o.id);
    assert.equal(cenOpts.includes('mage'), false, 'Centaur is not offered Mage (robe+sash+shoes all stripped)');
    assert.equal(cenOpts.includes('summerdress'), false, 'Centaur is not offered Summer dress');
    assert.ok(cenOpts.includes('casual'), 'Centaur is offered Casual');

    // Slimefolk-only rules offer no Outfit tab
    assert.equal(Controls.tabs({ species: 'slimefolk' }).some(t => t.id === 'outfit'), false);

    // All-species rules still expose all presets
    assert.equal(Controls.tabs({ species: 'all' }).find(t => t.id === 'outfit').controls[0].options.length, Wardrobe.PRESETS.length);

    // Merfolk with blocked-only outfit gets re-dressed with compatible garments when anatomy is off
    const merDressed = Controls.enforce({ species: 'merfolk', gender: 0.1, outfit: [{ id: 'dress' }] }, { species: 'merfolk', anatomy: false });
    assert.ok(merDressed.outfit.length > 0, 'Merfolk with stripped outfit gets dressed');
    assert.equal(merDressed.outfit.some(i => i.id === 'dress'), false);
    assert.equal(merDressed.outfit.some(i => i.id === 'jeans'), false);

    // CharacterGameWorker serializes concurrent build messages on a promise queue
    const workerSrc = readC3D('CharacterGameWorker.js');
    assert.match(workerSrc, /let pending = Promise\.resolve\(\)/);
    assert.match(workerSrc, /pending = pending\.then\(\(\) => build\(message\)/);
});
