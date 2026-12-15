'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const charDir = path.join(root, 'editor', 'src', 'forge', 'Character3D');
const propDir = path.join(root, 'editor', 'src', 'forge', 'Props');

function loadCharacterModules() {
    require(path.join(root, 'editor', 'src', 'utils', 'QuadricDecimator.js'));
    for (const name of [
        'HumanTargets', 'FaceFieldData', 'HeadMeshData', 'HumanBody', 'CharacterHeadMesh',
        'CharacterHeadSwap', 'CharacterDrape', 'CharacterOutfit', 'CharacterFabric', 'CharacterWear',
        'CharacterMarks', 'CharacterAtlas', 'CharacterClothes', 'CharacterSimplify',
        'CharacterOutfitTransfer', 'CharacterPowerArmor', 'CharacterWasteland',
        'ConstructionSurface', 'ConstructionPatterns', 'CharacterCyberGear', 'CharacterProps',
        'CharacterGarmentDetails', 'CharacterReconConstruction', 'CharacterWardrobe',
        'CharacterSpecies', 'CharacterBodyArtMotifs', 'CharacterBodyArt', 'CharacterSkin',
        'CharacterBodyMods', 'CharacterHair', 'CreatureGear', 'CreatureArthropods',
        'CreatureFlyers', 'CreatureReptiles', 'CreatureForms', 'CreatureBody', 'CharacterGlb',
        'CharacterShading', 'CharacterDetail', 'CharacterPoses', 'MerfolkBody',
        'CharacterCentaur', 'CharacterCloth', 'CharacterExpressions', 'SlimeBody'
    ]) {
        const f = path.join(charDir, name + '.js');
        if (fs.existsSync(f)) require(f);
    }
    return {
        Model: require(path.join(charDir, 'CharacterModel.js')),
        Body: require(path.join(charDir, 'HumanBody.js')),
        Hair: require(path.join(charDir, 'CharacterHair.js')),
        Skin: require(path.join(charDir, 'CharacterSkin.js')),
        Wardrobe: require(path.join(charDir, 'CharacterWardrobe.js')),
        Swap: require(path.join(charDir, 'CharacterHeadSwap.js')),
        Taken: require(path.join(charDir, 'CharacterOutfitTransfer.js'))
    };
}

test('CharacterModel stage cache reuses HeadSwap, Wardrobe, and Skin across preview edits without mutating cached bones', async () => {
    const { Model, Body, Skin, Wardrobe, Swap } = loadCharacterModules();
    const pack = await Body.loadPack();
    const opts = { quality: 'preview', atlasSize: 256, skinSize: 256, hairBudget: 0.4 };
    const cache = {};
    const base = Model.normalize({
        gender: 0.3, height: 0.5,
        outfit: [{ id: 'shirt' }, { id: 'pants' }, { id: 'boots' }, { id: 'coat' }],
        hair: { style: 'centerPartLong', color: '#332211' }
    });

    let swapCalls = 0, skinCalls = 0, wardrobeCalls = 0;
    const origFinish = Swap.finish, origPaint = Skin.paint, origWBuild = Wardrobe.build;
    Swap.finish = function(...a) { swapCalls++; return origFinish.apply(this, a); };
    Skin.paint = function(...a) { skinCalls++; return origPaint.apply(this, a); };
    Wardrobe.build = function(...a) { wardrobeCalls++; return origWBuild.apply(this, a); };
    try {
        // 1. Cold build populates stage caches
        const r0 = Model.build(pack, base, cache, opts);
        assert.equal(swapCalls, 1);
        assert.equal(skinCalls, 1);
        assert.equal(wardrobeCalls, 1);
        assert.ok(cache._headSwapCache, 'HeadSwap cache populated for shirt+coat character');

        // 2. Warm height change in preview reuses HeadSwap (0 Swap.finish calls) and moves Head up cleanly
        const r1 = Model.build(pack, { ...base, height: 0.8 }, cache, opts);
        assert.equal(swapCalls, 1, 'height change in preview reuses cached HeadSwap');
        assert.equal(skinCalls, 1, 'height change does not repaint skin');
        const h0 = r0.parts.find(p => p.name === 'Head'), h1 = r1.parts.find(p => p.name === 'Head');
        assert.ok(h1.positions[1] > h0.positions[1] + 0.05, 'cached Head translates upward with taller height');

        // 3. Warm outfit change after height change still reuses HeadSwap (refitOverClothes)
        const r2 = Model.build(pack, { ...base, height: 0.8, outfit: [{ id: 'tunic' }, { id: 'pants' }, { id: 'boots' }] }, cache, opts);
        assert.equal(swapCalls, 1, 'below-face outfit change reuses cached HeadSwap');
        assert.ok(r2.parts.some(p => p.name === 'Head' && p.headSwap));

        // 4. Hair style change skips Wardrobe and skips Skin.paint (MakeHuman scalp discarded under HeadSwap)
        const preW = wardrobeCalls, preS = skinCalls;
        Model.build(pack, { ...base, height: 0.8, outfit: [{ id: 'tunic' }, { id: 'pants' }, { id: 'boots' }], hair: { ...base.hair, style: 'ponytail' } }, cache, opts);
        assert.equal(wardrobeCalls, preW, 'hair change reuses cached Wardrobe');
        assert.equal(skinCalls, preS, 'hair change under HeadSwap does not repaint discarded MakeHuman scalp');

        // 5. Save quality never uses preview frame approximation on changed body
        const preSaveSwap = swapCalls;
        Model.build(pack, { ...base, height: 0.9 }, cache, { quality: 'save', atlasSize: 256, skinSize: 256, hairBudget: 0.4, shade: false });
        assert.equal(swapCalls, preSaveSwap + 1, 'save quality runs fresh HeadSwap when body changed');
    } finally {
        Swap.finish = origFinish;
        Skin.paint = origPaint;
        Wardrobe.build = origWBuild;
    }
});

test('Character3DBuilder enables live _fastShape for non-face body sliders on HeadSwap and tints Head with Body', () => {
    const scope = {
        window: {
            RRHeadMesh: require(path.join(charDir, 'CharacterHeadMesh.js')),
            RRHumanBody: require(path.join(charDir, 'HumanBody.js'))
        },
        console
    };
    vm.runInNewContext(fs.readFileSync(path.join(charDir, 'Character3DBuilder.js'), 'utf8'), scope);
    const C3D = scope.window.Character3DBuilder;
    const b = Object.create(C3D.prototype);
    let fastStarted = 0;
    Object.assign(b, {
        recipe: { plan: 'human', species: 'human', shapes: {}, head: null, features: {} },
        pack: {},
        _view: { meshes: [{}, {}] },
        _result: { plan: 'human', built: { shaped: new Float32Array(3) }, parts: [{ name: 'Body' }, { name: 'Head', headSwap: true }] },
        _fastStart() { fastStarted++; return { result: this._result }; },
        _shapeWorker() { return { postMessage() {} }; }
    });
    assert.equal(b._fastShape('shapes.noseLength'), false, 'face sliders stay on full off-page build');
    assert.equal(b._fastShape('ancestry.eastAsian'), false, 'ancestry sliders stay on full off-page build');
    assert.equal(b._fastShape(), false, 'missing path stays conservative');
    assert.equal(b._fastShape('gender'), true, 'gender uses live fast-shape on HeadSwap for instant body feedback');
    assert.equal(b._fastShape('age'), true, 'age uses live fast-shape on HeadSwap');
    assert.equal(b._fastShape('headSize'), true, 'headSize uses live fast-shape on HeadSwap');
    assert.equal(b._fastShape('height'), true, 'height uses live fast-shape on HeadSwap');
    assert.equal(b._fastShape('weight'), true, 'weight uses live fast-shape on HeadSwap');
    assert.equal(b._fastShape('shapes.waist'), true, 'body shapes use live fast-shape on HeadSwap');
    assert.equal(fastStarted, 1);

    // Weak-GPU preview options retain crisp 1024 atlasSize and default 1024 skinSize (Stage 1 quickOutfit uses 256px)
    b._weak = true;
    assert.equal(b._buildOptions().skinSize, undefined, 'weak GPU previews keep default 1024 skinSize');
    assert.equal(b._buildOptions().atlasSize, 1024, 'weak GPU previews keep crisp 1024 atlasSize');
    b._weak = false;
    assert.equal(b._buildOptions().skinSize, undefined, 'strong GPU previews keep default skinSize');
    assert.equal(b._buildOptions().atlasSize, undefined, 'strong GPU previews keep default atlasSize');

    // _tintSkin tints both Body (meshes[0]) and Head (headSwap skin part)
    const THREE = require(path.join(root, 'editor', 'node_modules', 'three'));
    scope.THREE = THREE;
    const bodyMat = { color: new THREE.Color('#ffffff'), userData: {} };
    const headMat = { color: new THREE.Color('#ffffff'), userData: {} };
    const clothMat = { color: new THREE.Color('#ffffff'), userData: {} };
    const b2 = Object.create(C3D.prototype);
    Object.assign(b2, {
        recipe: { plan: 'human' },
        cache: { skinKey: 'k1' },
        _result: {
            recipe: { skin: '#d8a888' },
            parts: [{ name: 'Body', kind: 'skin' }, { name: 'Head', kind: 'skin', headSwap: true }, { name: 'Shirt', kind: 'cloth' }]
        },
        _view: { meshes: [{ material: bodyMat }, { material: headMat }, { material: clothMat }] },
        _draw() {}
    });
    assert.equal(b2._tintSkin('#6c5444'), true);
    assert.equal(bodyMat.userData.tinted, true);
    assert.equal(headMat.userData.tinted, true);
    assert.equal(clothMat.userData.tinted, undefined);
    assert.ok(Math.abs(bodyMat.color.r - headMat.color.r) < 1e-6);
});

test('CharacterOutfitTransfer.nearestTriangle and rayHits match scalar math across repeated stamped queries', () => {
    const Taken = require(path.join(charDir, 'CharacterOutfitTransfer.js'));
    const P = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
    const faces = new Uint32Array([0, 1, 2, 1, 3, 2]);
    const grid = Taken.triangleGrid(P, faces, 0.5);
    const hit1 = Taken.nearestTriangle(grid, [0.25, 0.25, 0.2], 0.5);
    const hit2 = Taken.nearestTriangle(grid, [0.75, 0.75, -0.1], 0.5);
    assert.equal(hit1.t, 0);
    assert.ok(Math.abs(hit1.d - 0.2) < 1e-6);
    assert.equal(hit2.t, 1);
    assert.ok(Math.abs(hit2.d - 0.1) < 1e-6);
    const rays = Taken.rayHits(grid, [0.25, 0.25, -0.5], [0, 0, 1], 0, 1.0);
    assert.equal(rays.length, 1);
    assert.ok(Math.abs(rays[0].s - 0.5) < 1e-6);
});

test('PropPreviewWorker createPacker fast Uint32Array checksum detects edits and shares unchanged buffers', () => {
    const { createPacker, unpack } = require(path.join(propDir, 'PropPreviewWorker.cjs'));
    const pack = createPacker(), store = new Map();
    const pos = new Float32Array([1, 2, 3, 4, 5, 6]);
    const p1 = pack({ positions: pos });
    assert.equal(p1.fresh.length, 1);
    const u1 = unpack(p1, store, globalThis);
    const p2 = pack({ positions: pos });
    assert.equal(p2.fresh.length, 0, 'unchanged typed array is shared by reference');
    const u2 = unpack(p2, store, globalThis);
    assert.strictEqual(u2.positions, u1.positions);
    pos[5] = 99;
    const p3 = pack({ positions: pos });
    assert.equal(p3.fresh.length, 1, 'in-place element edit invalidates checksum');
});

test('PropBuilder pre-seeds heavy slow kinds and FlagProp builds cleanly at quick 512 and full 1024', () => {
    const scope = {
        window: { sessionStorage: { getItem: () => null }, RRPropModel: { normalize: r => r }, RRPropCatalog: { ui() {} }, RRFlagProp: { FORMS: [] }, RRFlagDesign: { LAYOUTS: [], SHAPES: [] } },
        sessionStorage: { getItem: () => null },
        RRPropModel: { normalize: r => r },
        RRPropCatalog: { ui() {} },
        RRFlagProp: { FORMS: [] },
        RRFlagDesign: { LAYOUTS: [], SHAPES: [] },
        console
    };
    vm.runInNewContext(fs.readFileSync(path.join(propDir, 'PropBuilder.js'), 'utf8'), scope);
    const pb = new scope.window.PropBuilder();
    for (const k of ['vehicle', 'garment', 'planet', 'moon', 'nature', 'asteroid', 'shield', 'container']) {
        assert.ok(pb._slowKinds.has(k), `heavy kind ${k} is pre-seeded off-page`);
    }
    const Flag = require(path.join(propDir, 'FlagProp.js'));
    const f512 = Flag.build({ kind: 'flag' }, {}, { textureSize: 512 });
    const f1024 = Flag.build({ kind: 'flag' }, {}, { textureSize: 1024 });
    assert.equal(f512.textures['cloth.png'].width, 512);
    assert.equal(f1024.textures['cloth.png'].width, 1024);
});

test('Character3DBuilder defers thumbnails during live builds and debounces weak-GPU non-fast range drags', async () => {
    const scope = {
        window: { innerWidth: 1000, innerHeight: 800, RRHumanBody: require(path.join(charDir, 'HumanBody.js')) },
        RRHumanBody: require(path.join(charDir, 'HumanBody.js')),
        console, setTimeout, clearTimeout, CSS: { escape: s => s }
    };
    vm.runInNewContext(fs.readFileSync(path.join(charDir, 'Character3DBuilder.js'), 'utf8'), scope);
    const C3D = scope.window.Character3DBuilder;
    const b = Object.create(C3D.prototype);
    let thumbBuilt = 0, rebuilds = 0;
    const tile = { dataset: { thumb: 'dress:shirt' }, innerHTML: '', getBoundingClientRect: () => ({ left: 10, right: 90, top: 10, bottom: 90, width: 80, height: 80 }) };
    const panel = { getBoundingClientRect: () => ({ top: 0, bottom: 200, left: 0, right: 200 }), querySelectorAll: () => [tile] };
    Object.assign(b, {
        recipe: { plan: 'human', species: 'human', shapes: {}, bodyHair: {}, morph: {}, skinPattern: {}, outfit: [] },
        cache: {}, _thumbs: new Map(), _thumbQueue: [], _thumbEpoch: 0, _lastChange: 0,
        _view: {}, _result: { plan: 'human', parts: [] }, pack: {}, _weak: true,
        _liveJob: { busy: true, owed: false },
        root: { isConnected: true, querySelector: () => panel, querySelectorAll: () => [tile] },
        _project: () => ({ path: '/project' }),
        _storedThumb: async () => null,
        _makeThumb: async () => { thumbBuilt++; return 'data:image/webp;base64,OK'; },
        _storeThumb() {},
        _set() {}, _syncSliders() {}, _commit() {}, _fastShape: () => false,
        _queueRebuild() { rebuilds++; }
    });
    b._wantThumb('dress', 'shirt');
    await new Promise(r => setTimeout(r, 60));
    assert.equal(thumbBuilt, 0, 'thumbnail worker does not start while live build is busy');
    b._stopThumbs();

    // Non-fast range drag on weak GPU debounces instead of queueing immediately on the first pixel
    const ev = { target: { type: 'range', value: '0.3', dataset: { path: 'shapes.noseLength' } } };
    b._onInput(ev, false);
    assert.equal(rebuilds, 0, 'uncommitted non-fast drag on weak GPU is debounced');
    assert.ok(b._dragDebounce, 'debounce timer armed');
    b._onInput(ev, true);
    assert.equal(rebuilds, 1, 'committed release flushes immediately');
    assert.equal(b._dragDebounce, 0, 'debounce timer cleared on commit');
});

test('HeadSwap seamShade aligns with post-UV-split Head vertices with zero neck gap across fresh, cached preview, and AO shading', async () => {
    const { Model, Body } = loadCharacterModules();
    const pack = await Body.loadPack();
    const opts = { quality: 'preview', atlasSize: 256, skinSize: 256, hairBudget: 0.4 };
    const cache = {};
    const packToBody = new Map();
    for (let i = 0; i < pack.body.source.length; i++) if (!packToBody.has(pack.body.source[i])) packToBody.set(pack.body.source[i], i);

    const assertZeroGap = (label, res) => {
        const body = res.parts[0];
        const head = res.parts.find(p => p.headSwap && p.name === 'Head');
        assert.ok(head && head.seamShade, `${label}: HeadSwap part with seamShade present`);
        const ss = head.seamShade, nHead = head.positions.length / 3;
        assert.equal(ss.fade.length, nHead, `${label}: seamShade.fade matches post-split Head vertex count`);
        let pinned = 0, maxGap = 0;
        for (let i = 0; i < nHead; i++) {
            if (ss.fade[i] < 0.999) continue;
            const s0 = ss.offsets[i], s1 = ss.offsets[i + 1];
            if (s1 - s0 !== 1 || ss.weights[s0] < 0.999) continue;
            const bv = packToBody.get(ss.vertices[s0]);
            if (bv === undefined) continue;
            pinned++;
            const d = Math.hypot(
                head.positions[i * 3] - body.positions[bv * 3],
                head.positions[i * 3 + 1] - body.positions[bv * 3 + 1],
                head.positions[i * 3 + 2] - body.positions[bv * 3 + 2]
            );
            if (d > maxGap) maxGap = d;
        }
        assert.ok(pinned >= 80, `${label}: expected >=80 pinned neck-ring vertices, got ${pinned}`);
        assert.ok(maxGap < 1e-4, `${label}: expected <0.1mm neck gap, got ${(maxGap * 1000).toFixed(4)}mm`);

        // AO seam blend matches body colors at pinned neck vertices without NaNs
        const shaded = res.parts.map(p => Object.assign({}, p, p.colors ? { colors: Float32Array.from(p.colors) } : {}));
        Model.shade(shaded, pack);
        const sBody = shaded[0], sHead = shaded.find(p => p.headSwap && p.name === 'Head');
        let maxAoDiff = 0;
        for (let i = 0; i < nHead; i++) {
            assert.ok(Number.isFinite(sHead.colors[i * 3]), `${label}: finite shaded head color`);
            if (ss.fade[i] < 0.999) continue;
            const s0 = ss.offsets[i], s1 = ss.offsets[i + 1];
            if (s1 - s0 !== 1 || ss.weights[s0] < 0.999) continue;
            const bv = packToBody.get(ss.vertices[s0]);
            if (bv === undefined) continue;
            const diff = Math.max(
                Math.abs(sHead.colors[i * 3] - sBody.colors[bv * 3]),
                Math.abs(sHead.colors[i * 3 + 1] - sBody.colors[bv * 3 + 1]),
                Math.abs(sHead.colors[i * 3 + 2] - sBody.colors[bv * 3 + 2])
            );
            if (diff > maxAoDiff) maxAoDiff = diff;
        }
        assert.ok(maxAoDiff < 1e-4, `${label}: AO mismatch at neck seam ${maxAoDiff}`);
    };

    const rFresh = Model.build(pack, Model.normalize({ gender: 0, height: 0.5 }), cache, opts);
    assertZeroGap('fresh female', rFresh);
    const rCached = Model.build(pack, Model.normalize({ gender: 0, height: 0.8 }), cache, opts);
    assertZeroGap('cached height preview', rCached);
    const rClothed = Model.build(pack, Model.normalize({ gender: 0, height: 0.8, outfit: [{ id: 'shirt' }, { id: 'jeans' }, { id: 'boots' }] }), cache, opts);
    assertZeroGap('clothed with boots', rClothed);
});

test('Wardrobe atlas cache skips repaint when adding non-cut boots and wardrobe LRU hits on toggling back', async () => {
    const { Model, Body, Wardrobe } = loadCharacterModules();
    const Atlas = require(path.join(charDir, 'CharacterAtlas.js'));
    const pack = await Body.loadPack();
    const opts = { quality: 'preview', atlasSize: 256, skinSize: 256, hairBudget: 0.4 };
    const cache = {};
    let atlasCalls = 0, wardrobeCalls = 0;
    const origLayout = Atlas.layout, origBuild = Wardrobe.build;
    Atlas.layout = function(...a) { atlasCalls++; return origLayout.apply(this, a); };
    Wardrobe.build = function(...a) { wardrobeCalls++; return origBuild.apply(this, a); };
    try {
        Model.build(pack, Model.normalize({ gender: 0, outfit: [{ id: 'shirt' }, { id: 'jeans' }] }), cache, opts);
        assert.equal(atlasCalls, 1, 'initial shirt+jeans paints outfit atlas once');

        // Adding boots does not change any cut entry in shirt+jeans -> atlas is reused!
        Model.build(pack, Model.normalize({ gender: 0, outfit: [{ id: 'shirt' }, { id: 'jeans' }, { id: 'boots' }] }), cache, opts);
        assert.equal(atlasCalls, 1, 'adding boots to shirt+jeans does not repaint outfit.png');

        // Switching to tshirt+jeans+boots paints new atlas
        Model.build(pack, Model.normalize({ gender: 0, outfit: [{ id: 'tshirt' }, { id: 'jeans' }, { id: 'boots' }] }), cache, opts);
        assert.equal(atlasCalls, 2, 'switching shirt -> tshirt repaints outfit.png');

        // Switching back to shirt+jeans+boots hits _wardrobeLru (0 Wardrobe.build, 0 Atlas.layout)
        const preW = wardrobeCalls, preA = atlasCalls;
        Model.build(pack, Model.normalize({ gender: 0, outfit: [{ id: 'shirt' }, { id: 'jeans' }, { id: 'boots' }] }), cache, opts);
        assert.equal(wardrobeCalls, preW, 'toggling back to recent outfit hits wardrobe LRU');
        assert.equal(atlasCalls, preA, 'toggling back does not repaint atlas');

        // quickOutfit on an already-cached full outfit serves the full cached outfit directly (quickOutfit falsy)
        const rFullHit = Model.build(pack, Model.normalize({ gender: 0, outfit: [{ id: 'shirt' }, { id: 'jeans' }, { id: 'boots' }] }), cache, { ...opts, quickOutfit: true });
        assert.ok(!rFullHit.quickOutfit, 'quickOutfit bypasses draft when full outfit is already cached in LRU');
        assert.equal(wardrobeCalls, preW, 'quickOutfit full-LRU hit does not rebuild wardrobe');

        // quickOutfit on an uncached outfit produces a fast draft flagged quickOutfit: true without poisoning full LRU
        const rDraft = Model.build(pack, Model.normalize({ gender: 0, outfit: [{ id: 'gown' }] }), cache, { ...opts, quickOutfit: true });
        assert.equal(rDraft.quickOutfit, true, 'uncached quickOutfit returns draft result');
        assert.ok(rDraft.parts.some(p => p.texture === 'outfit.png'), 'quickOutfit draft renders clothed garment parts');
    } finally {
        Atlas.layout = origLayout;
        Wardrobe.build = origBuild;
    }
});
