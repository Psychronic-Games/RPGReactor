'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const propsDir = path.join(editorRoot, 'src', 'forge', 'Props');
const THREE = require(path.join(editorRoot, 'node_modules', 'three'));
global.THREE = THREE;

const Catalog = require(path.join(propsDir, 'PropCatalog.js'));
const Model = require(path.join(propsDir, 'PropModel.js'));
const Furniture = require(path.join(propsDir, 'FurnitureProp.js'));
const Vehicle = require(path.join(propsDir, 'VehicleProp.js'));
const Gun = require(path.join(propsDir, 'GunProp.js'));
const Space = require(path.join(propsDir, 'SpaceProp.js'));
const SpacePaint = require(path.join(propsDir, 'SpacePaint.js'));
const Span = require(path.join(propsDir, 'SpanProp.js'));
const SpriteSheet = require(path.join(propsDir, 'PropSpriteSheet.js'));
const WorkshopItems = require(path.join(editorRoot, 'src', 'steam', 'WorkshopItems.js'));
const WorkshopProjects = require(path.join(editorRoot, 'src', 'steam', 'WorkshopProjects.js'));
const WorkshopPlugins = require(path.join(editorRoot, 'src', 'steam', 'WorkshopPlugins.js'));

function scratch(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-forge-audit-props-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function makePropBuilder(extra = {}) {
    const win = Object.assign({
        RRPropModel: Model,
        RRPropCatalog: Catalog,
        RRFlagDesign: require(path.join(propsDir, 'FlagDesign.js')),
        RRFlagProp: require(path.join(propsDir, 'FlagProp.js')),
        RRPictureProp: require(path.join(propsDir, 'PictureProp.js')),
        RRFramedProp: require(path.join(propsDir, 'FramedProp.js')),
        RRPropCloth: require(path.join(propsDir, 'PropCloth.js')),
        RRPropSpriteSheet: SpriteSheet,
        dispatchEvent: () => {},
    }, extra.window || {});
    const ctx = Object.assign({
        THREE,
        console,
        Buffer,
        require,
        setTimeout,
        clearTimeout,
        requestAnimationFrame: extra.raf || (fn => 1),
        cancelAnimationFrame: extra.caf || (() => {}),
        URL: extra.URL || { revokeObjectURL: () => {}, createObjectURL: () => 'blob:mock' },
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        sessionStorage: { getItem: () => null, setItem: () => {} },
        rrEscapeHtml: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        RRPropModel: Model,
        RRPropCatalog: Catalog,
        RRFlagDesign: win.RRFlagDesign,
        RRFlagProp: win.RRFlagProp,
        RRPictureProp: win.RRPictureProp,
        RRFramedProp: win.RRFramedProp,
        RRPropCloth: win.RRPropCloth,
        window: win,
    }, extra.globals || {});
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(propsDir, 'PropBuilder.js'), 'utf8') + '\nglobalThis.PropBuilder = PropBuilder;', ctx);
    return { Builder: ctx.PropBuilder, ctx, window: win };
}

function makeWorkshopTool(extra = {}) {
    const win = Object.assign({
        RRWorkshopItems: WorkshopItems,
        RRWorkshopProjects: WorkshopProjects,
        RRWorkshopPlugins: WorkshopPlugins,
        RRForgeDesigns: extra.RRForgeDesigns || { picture: f => 'data:image/png;base64,AAAA' },
    }, extra.window || {});
    const ctx = Object.assign({
        console,
        Buffer,
        require,
        setTimeout,
        clearTimeout,
        Date,
        window: win,
        RRWorkshopItems: WorkshopItems,
        RRWorkshopProjects: WorkshopProjects,
        RRWorkshopPlugins: WorkshopPlugins,
        RRForgeDesigns: win.RRForgeDesigns,
        rrEscapeHtml: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    }, extra.globals || {});
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(editorRoot, 'src', 'forge', 'Workshop', 'WorkshopTool.js'), 'utf8') + '\nglobalThis.ForgeWorkshop = ForgeWorkshop;', ctx);
    return { ForgeWorkshop: ctx.ForgeWorkshop, ctx, window: win };
}

test('Finding 1: panel-gating sliders trigger _renderPanel on commit without disrupting drag', () => {
    const { Builder } = makePropBuilder();
    const b = new Builder();
    let renders = 0;
    b._renderPanel = () => { renders++; };
    b._syncSliders = () => {};
    b._queueRebuild = () => {};
    b._commit = () => {};

    const gating = [
        ['shine', 0.5],
        ['craters', 0.5],
        ['count', 5],
        ['lights.count', 3],
        ['banners.count', 6],
        ['design.field.count', 4],
        ['design.field.rows', 3],
        ['design2.field.rows', 2],
        ['cloth.height', 1.2],
        ['cloth.width', 1.5],
        ['marks.text', 'HI'],
    ];

    for (const [p, val] of gating) {
        renders = 0;
        b._onInput({ target: { dataset: { path: p }, type: 'range', value: String(val), tagName: 'INPUT' } }, false);
        assert.equal(renders, 0, `${p} must not re-render mid-drag`);
        b._onInput({ target: { dataset: { path: p }, type: 'range', value: String(val), tagName: 'INPUT' } }, true);
        assert.equal(renders, 1, `${p} must re-render on commit`);
    }

    // Non-gating slider should not re-render on commit
    renders = 0;
    b._onInput({ target: { dataset: { path: 'wind.gust' }, type: 'range', value: '0.4', tagName: 'INPUT' } }, true);
    assert.equal(renders, 0, 'non-gating slider does not re-render panel');
});

test('Finding 2: Sci-fi TV and Sci-fi Console animate screens via DisplayMotion instead of blank dark grids', () => {
    const sciTv = Furniture.build(Furniture.normalize({ form: 'tv', style: 'scifi', screen: true, animateScreen: true, screenStyle: 'status' }));
    assert.ok(sciTv.parts.some(p => p.name.startsWith('Live display ')), 'Sci-fi TV must attach live telemetry display');
    assert.ok(sciTv.clips.length > 0, 'Sci-fi TV must emit telemetry animation clip');

    const sciConsole = Furniture.build(Furniture.normalize({ form: 'console', style: 'scifi', screen: true, animateScreen: true, screens: 2, screenStyle: 'status' }));
    const liveParts = sciConsole.parts.filter(p => p.name.startsWith('Live display '));
    assert.equal(liveParts.length, 2, 'Sci-fi Console must attach live telemetry to each screen');
    assert.ok(sciConsole.clips.length > 0, 'Sci-fi Console must emit telemetry animation clip');

    // Sci-fi fridge has a small non-animated holo strip (not in liveScreens): its screen picture should NOT blank out to a dark grid
    const sciFridge = Furniture.build(Furniture.normalize({ form: 'fridge', style: 'scifi', screen: true, animateScreen: true, screenStyle: 'status' }));
    const fridgeTex = sciFridge.textures['furniture-screen.png'];
    assert.ok(fridgeTex, 'Sci-fi fridge has screen texture');
    // Check that pixels below py=100 contain non-grid artwork colors (e.g. bar chart [37,125,149] at x=80,y=100 => px=160,py=200)
    let brightPixels = 0;
    for (let py = 120; py < 460; py += 4) {
        for (let px = 60; px < 960; px += 4) {
            const idx = (py * fridgeTex.width + px) * 4;
            if (fridgeTex.data[idx + 1] > 100) brightPixels++;
        }
    }
    assert.ok(brightPixels > 50, 'Non-live sci-fi fridge screen must render static artwork, not a blank grid');
});

test('Finding 3: Meter, degree, and integer sliders use proper format instead of %', () => {
    const { Builder } = makePropBuilder();
    const b = new Builder();

    // Furniture: medBed (recline), sofa (seats), bookshelf (shelves), cabinet (sections), desk (drawers), console (deckAngle, screens, hardware, keyRows)
    const furnChecks = [
        ['medBed', 'details', 'recline', 'deg'],
        ['sofa', 'details', 'seats', 'int'],
        ['bookshelf', 'details', 'shelves', 'int'],
        ['cabinet', 'details', 'sections', 'int'],
        ['desk', 'details', 'drawers', 'int'],
        ['console', 'details', 'deckAngle', 'deg'],
        ['console', 'details', 'screens', 'int'],
        ['console', 'details', 'hardware', 'int'],
        ['console', 'details', 'keyRows', 'int'],
    ];
    for (const [form, tab, sliderPath, fmt] of furnChecks) {
        b.recipe = Furniture.fromPreset(form);
        const html = Catalog.UI.furniture.panel.call(b, tab);
        assert.match(html, new RegExp(`data-path="${sliderPath}"[^>]*data-format="${fmt}"`), `Furniture ${form}.${sliderPath} should use format="${fmt}"`);
    }

    // Vehicle: width/height/length (m), axles (int), surfaceSeed (int), spokes (int), salvageSeed (int)
    b.recipe = Vehicle.fromPreset('compact');
    let html = Catalog.UI.vehicle.panel.call(b, 'shape');
    for (const p of ['width', 'height', 'length']) assert.match(html, new RegExp(`data-path="${p}"[^>]*data-format="m"`), `Vehicle ${p} should use format="m"`);
    assert.match(html, /data-path="axles"[^>]*data-format="int"/);
    html = Catalog.UI.vehicle.panel.call(b, 'look');
    assert.match(html, /data-path="surfaceSeed"[^>]*data-format="int"/);
    html = Catalog.UI.vehicle.panel.call(b, 'details');
    assert.match(html, /data-path="spokes"[^>]*data-format="int"/);

    b.recipe = Vehicle.fromPreset('warBus');
    html = Catalog.UI.vehicle.panel.call(b, 'details');
    assert.match(html, /data-path="salvageSeed"[^>]*data-format="int"/);

    // Gun: gripRibs (int)
    b.recipe = Gun.normalize({ preset: 'pistol' });
    html = Catalog.UI.gun.panel.call(b, 'parts');
    assert.match(html, /data-path="gripRibs"[^>]*data-format="int"/);

    // Accessory: pockets (int), vents (int)
    require(path.join(editorRoot, 'src', 'forge', 'Character3D', 'CharacterMarks.js'));
    require(path.join(editorRoot, 'src', 'forge', 'Character3D', 'CharacterProps.js'));
    const Accessory = require(path.join(propsDir, 'AccessoryProp.js'));
    b.recipe = Accessory.normalize({ accessory: { id: 'backpack' } });
    html = Catalog.UI.accessory.panel.call(b);
    assert.match(html, /data-path="accessory\.pockets"[^>]*data-format="int"/);
    b.recipe = Accessory.normalize({ accessory: { id: 'jetpack' } });
    html = Catalog.UI.accessory.panel.call(b);
    assert.match(html, /data-path="accessory\.vents"[^>]*data-format="int"/);
});

test('Finding 4: Historic vehicles emit valid runtime seat posture "seated"', () => {
    for (const form of ['carriage', 'oxcart', 'wagon']) {
        const res = Vehicle.build(Vehicle.fromPreset(form), {}, { textureSize: 64 });
        const seats = res.sidecarExtra?.vehicle?.seats || [];
        assert.ok(seats.length > 0, `${form} must emit seats`);
        for (const s of seats) assert.equal(s.posture, 'seated', `${form} seat posture must be "seated"`);
    }
});

test('Finding 5: Picture loading across all prop kinds, missing-image error caching, and Workshop staging/importing', async t => {
    // 5a: PropBuilder._recipePictures collects from all picture-using prop kinds
    const { Builder } = makePropBuilder();
    const b = new Builder();
    const pics = r => Array.from(b._recipePictures(r));
    assert.deepEqual(pics({ kind: 'picture', image: 'sign' }), ['sign']);
    assert.deepEqual(pics({ kind: 'flag', design: { field: { layout: 'image' }, image: 'bg', layers: [{ source: 'picture', image: 'crest' }] } }).sort(), ['bg', 'crest']);
    assert.deepEqual(pics({ kind: 'span', banners: { alternate: true }, design: { field: { layout: 'solid' }, layers: [{ source: 'picture', image: 'a' }] }, design2: { field: { layout: 'image' }, image: 'b', layers: [] } }).sort(), ['a', 'b']);
    assert.deepEqual(pics({ kind: 'shield', design: { field: { layout: 'solid' }, layers: [{ source: 'picture', image: 'lion' }] } }), ['lion']);
    assert.deepEqual(pics({ kind: 'container', marks: { image: 'label' }, display: { mode: 'picture', image: 'screen' } }).sort(), ['label', 'screen']);
    assert.deepEqual(pics({ kind: 'vehicle', insignia: { layers: [{ source: 'picture', image: 'decal' }] } }), ['decal']);
    assert.deepEqual(pics({ kind: 'planet', texture: 'picture', picture: 'earth' }), ['earth']);
    assert.deepEqual(pics({ kind: 'garment', garment: { pattern: 'emblem', emblemPicture: 'e1', mark: { shape: 'picture', picture: 'm1' } } }).sort(), ['e1', 'm1']);
    assert.deepEqual(pics({ kind: 'accessory', accessory: { mark: { shape: 'picture', picture: 'badge' } } }), ['badge']);

    // 5b: _loadImage surfaces error on missing file and caches failure against slider-drag spam
    let lookupCount = 0;
    const statuses = [];
    const { Builder: B2 } = makePropBuilder({
        window: { RRAssetFiles: { imageUrlFor: () => { lookupCount++; return ''; } } }
    });
    const b2 = new B2();
    b2.projectController = { currentProject: { path: '/fake' } };
    b2._status = (text, kind) => statuses.push([text, kind]);
    assert.equal(await b2._loadImage('missing_pic'), false);
    assert.equal(lookupCount, 1);
    assert.equal(statuses.length, 1);
    assert.equal(statuses[0][1], 'error');
    // Subsequent drag call does not retry or spam
    assert.equal(await b2._loadImage('missing_pic'), false);
    assert.equal(lookupCount, 1, 'failed image is cached and not retried on drag');
    // Force retry (e.g. on save()) tries again
    assert.equal(await b2._loadImage('missing_pic', { force: true }), false);
    assert.equal(lookupCount, 2, 'force option retries lookup');

    // 5c: WorkshopItems stages & imports multi-picture prop kinds + guards missing design.picture
    const root = scratch(t), stageDir = scratch(t);
    const propsFolder = path.join(root, 'forge', 'prop_3d', 'props');
    const picFolder = path.join(root, 'img', 'pictures');
    fs.mkdirSync(propsFolder, { recursive: true });
    fs.mkdirSync(picFolder, { recursive: true });
    fs.writeFileSync(path.join(picFolder, 'flagbg.png'), Buffer.from([137, 80, 78, 71, 1, 1]));
    fs.writeFileSync(path.join(picFolder, 'crest.png'), Buffer.from([137, 80, 78, 71, 2, 2]));
    const flagJson = path.join(propsFolder, 'Royal Flag.json');
    fs.writeFileSync(flagJson, JSON.stringify({
        builder: 'prop3d', version: 1,
        recipe: { kind: 'flag', design: { field: { layout: 'image' }, image: 'flagbg', layers: [{ source: 'picture', image: 'crest' }] } }
    }));
    // Pass a deleted/missing design.picture path to verify stage() does not throw ENOENT
    const staged = WorkshopItems.stage(stageDir, root, { kind: 'prop3d', group: '', name: 'Royal Flag', file: flagJson, picture: path.join(propsFolder, 'deleted.png') });
    assert.equal(staged.previewPath, '', 'missing design.picture is safely ignored');
    const readBack = WorkshopItems.readItem(staged.contentPath);
    assert.ok(!(readBack instanceof Error), readBack.message);
    assert.equal(readBack.pictures.length, 2, 'both flag pictures are carried');

    // Import into a clean second project
    const destProj = scratch(t);
    const imported = WorkshopItems.importItem(destProj, readBack);
    assert.equal(imported.name, 'Royal Flag');
    assert.ok(fs.existsSync(path.join(destProj, 'img', 'pictures', 'flagbg.png')));
    assert.ok(fs.existsSync(path.join(destProj, 'img', 'pictures', 'crest.png')));

    // Import into a project where 'crest.png' already exists with different bytes -> renamed and recipe remapped
    const collideProj = scratch(t);
    fs.mkdirSync(path.join(collideProj, 'img', 'pictures'), { recursive: true });
    fs.writeFileSync(path.join(collideProj, 'img', 'pictures', 'crest.png'), Buffer.from([137, 80, 78, 71, 9, 9]));
    const imported2 = WorkshopItems.importItem(collideProj, readBack);
    const savedRec = JSON.parse(fs.readFileSync(path.join(collideProj, 'forge', 'prop_3d', 'props', 'Workshop', imported2.name + '.json'), 'utf8'));
    assert.equal(savedRec.recipe.design.layers[0].image, 'crest 2', 'colliding picture renamed and recipe remapped');
    assert.ok(fs.existsSync(path.join(collideProj, 'img', 'pictures', 'crest 2.png')));
});

test('Finding 6 & 10: PropBuilder.save() clears stale sidecar keys, keeps user keys & vehicle seats, and flushes Web host', async t => {
    const proj = scratch(t);
    let flushes = 0;
    const dialog = { confirm: async () => true };
    const { Builder } = makePropBuilder({
        window: {
            RPGReactorHost: { flush: async () => { flushes++; } },
            RRDialog: dialog,
        },
        globals: {
            RRDialog: dialog,
        }
    });
    const b = new Builder();
    b.projectController = { currentProject: { path: proj } };
    b.name = 'SharedProp';
    b._png = async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    // Pre-seed model.json with stale PropBuilder keys + user-authored custom key
    const propDir = path.join(proj, '3d', 'Props', 'SharedProp');
    fs.mkdirSync(propDir, { recursive: true });
    const sidecarFile = path.join(propDir, 'model.json');
    fs.writeFileSync(sidecarFile, JSON.stringify({
        transform: { offset: [0, 0, 0], scale: 2 },
        customUserKey: 'keep-me',
        vehicle: { forward: '+z', seats: [{ posture: 'seated', seat: { at: [0, 1, 0] } }], hardpoints: [{ name: 'hp1' }] },
        effects: [{ type: 'light' }],
        wear: { part: 'Head' },
        rig: { template: 'blade' },
        parts: { door: {} },
        pivots: { Steering: [0, 0, 0] },
        span: { tiles: 3 },
        animations: [{ type: 'glow' }],
    }));

    // Export a plain chair over SharedProp -> stale PropBuilder keys cleared, user key & transform.scale kept
    b.recipe = Furniture.fromPreset('chair');
    await b.save();
    assert.equal(flushes, 1, 'save() awaits RPGReactorHost.flush()');
    const afterChair = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.equal(afterChair.customUserKey, 'keep-me');
    assert.equal(afterChair.transform.scale, 2);
    for (const stale of ['vehicle', 'effects', 'wear', 'rig', 'parts', 'pivots', 'span', 'animations']) {
        assert.equal(Object.hasOwn(afterChair, stale), false, `stale key "${stale}" must be removed`);
    }

    // Re-seed hand-edited vehicle seats/hardpoints and export a vehicle over it -> user seats & hardpoints preserved
    fs.writeFileSync(sidecarFile, JSON.stringify({
        vehicle: {
            seatsEdited: true,
            hardpointsEdited: true,
            seats: [{ posture: 'seated', seat: { at: [0.1, 0.9, 0.2] } }],
            hardpoints: [{ name: 'turret' }]
        },
        span: { tiles: 4 }
    }));
    b.recipe = Vehicle.fromPreset('compact');
    await b.save();
    const afterCar = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.deepEqual(afterCar.vehicle.seats[0].seat.at, [0.1, 0.9, 0.2], 'user-authored seat preserved');
    assert.deepEqual(afterCar.vehicle.hardpoints, [{ name: 'turret' }], 'user-authored hardpoints preserved');
    assert.equal(Object.hasOwn(afterCar, 'span'), false, 'stale non-vehicle key removed');
});

test('Finding 7: PropModel.sidecar() merges sidecarExtra.animations with result.clips', () => {
    const extraAnims = [{ name: 'Charge lights', type: 'glow', part: 'Charge lights', trigger: 'always' }];
    const result = {
        parts: [{ positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), index: Uint32Array.of(0, 1, 2) }],
        clips: [{ name: 'Wave' }],
        sidecarExtra: { animations: extraAnims, rig: { template: 'gun' } },
    };
    const sc = Model.sidecar(result);
    assert.equal(sc.animations.length, 2, 'both sidecarExtra and clip animations must be kept');
    assert.equal(sc.animations[0].type, 'glow');
    assert.equal(sc.animations[1].type, 'clip');
    assert.equal(sc.animations[1].clip, 'Wave');
    assert.equal(extraAnims.length, 1, 'original sidecarExtra.animations must not be mutated');
});

test('Finding 8: Toggling Colors in turn on Bunting changes materialLayout so preview rebuilds', () => {
    const { Builder } = makePropBuilder();
    const b = new Builder();
    const rOn = Span.normalize({ banners: { shape: 'bunting', count: 6, alternate: true } });
    const rOff = Span.normalize({ banners: { shape: 'bunting', count: 6, alternate: false } });
    const resOn = Span.build(rOn, {}, { textureSize: 64 });
    const resOff = Span.build(rOff, {}, { textureSize: 64 });
    const layoutOf = res => b._structure(res).replace(/:-?[\d.]+(?=;|\|)/g, '');
    assert.notEqual(layoutOf(resOn), layoutOf(resOff), 'bunting vertexColors toggle must change layout');

    // Also verify occlusionTexture & occlusionTexCoord affect layout
    const basePart = { name: 'P', positions: Float32Array.of(0, 0, 0), index: Uint32Array.of(0) };
    const mkRes = extra => ({ kind: 'test', bones: [{ head: [0, 0, 0] }], parts: [Object.assign({}, basePart, extra)] });
    assert.notEqual(layoutOf(mkRes({})), layoutOf(mkRes({ occlusionTexture: 'ao.png' })));
    assert.notEqual(layoutOf(mkRes({ occlusionTexture: 'ao.png', occlusionTexCoord: 0 })), layoutOf(mkRes({ occlusionTexture: 'ao.png', occlusionTexCoord: 1 })));
});

test('Finding 9: _swapTextures() updates sheenColorMap alongside map on resolution upgrade', () => {
    const { Builder } = makePropBuilder();
    const b = new Builder();
    const oldTex = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4, THREE.RGBAFormat);
    let disposed = false;
    oldTex.dispose = () => { disposed = true; };
    const mat = { map: oldTex, sheenColorMap: oldTex, needsUpdate: false };
    b._view = {
        textures: new Map([['cloth.png@0', { data: oldTex.image.data, texture: oldTex }]]),
        meshes: [{ material: mat }],
    };
    b._swapTextures({ textures: { 'cloth.png': { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4) } } });
    assert.equal(disposed, true, 'old texture disposed on resize');
    assert.notEqual(mat.map, oldTex, 'map updated to new texture');
    assert.equal(mat.sheenColorMap, mat.map, 'sheenColorMap updated to match new texture');
    assert.equal(mat.needsUpdate, true);
});

test('Finding 10: Web Editor fallbacks for _importPictureFile (no fs.promises) and WorkshopPlugins (no lstatSync)', async t => {
    const proj = scratch(t);
    let flushed = 0;
    const realFs = require('fs');
    const webFs = {
        mkdirSync: realFs.mkdirSync.bind(realFs),
        existsSync: realFs.existsSync.bind(realFs),
        writeFileSync: realFs.writeFileSync.bind(realFs),
        readdirSync: realFs.readdirSync.bind(realFs),
        statSync: realFs.statSync.bind(realFs),
        readFileSync: realFs.readFileSync.bind(realFs),
        // Intentionally NO fs.promises and NO fs.lstatSync!
    };
    const { Builder } = makePropBuilder({
        window: {
            RPGReactorHost: { flush: async () => { flushed++; } },
            RRAssetFiles: {
                IMAGE_EXTENSIONS: ['.png', '.jpg', '.webp'],
                listImageReferences: () => [],
            }
        },
        globals: {
            require: id => (id === 'fs' ? webFs : require(id)),
        }
    });
    const b = new Builder();
    b.projectController = { currentProject: { path: proj } };
    const name = await b._importPictureFile({ name: 'hero.png', arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }, proj);
    assert.equal(name, 'hero');
    assert.equal(flushed, 1, '_importPictureFile awaits flush() in web mode');
    assert.ok(fs.existsSync(path.join(proj, 'img', 'pictures', 'hero.png')));

    // WorkshopPlugins without lstatSync
    const pDir = path.join(proj, 'js', 'plugins');
    fs.mkdirSync(pDir, { recursive: true });
    fs.writeFileSync(path.join(pDir, 'Sample.js'), '/*: @plugindesc Test @author Dev */\nconsole.log(1);');
    const pluginsCtx = { require: id => (id === 'fs' ? webFs : require(id)), module: { exports: {} }, exports: {} };
    vm.createContext(pluginsCtx);
    vm.runInContext(fs.readFileSync(path.join(editorRoot, 'src', 'steam', 'WorkshopPlugins.js'), 'utf8'), pluginsCtx);
    const listed = pluginsCtx.module.exports.listPlugins(proj);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].name, 'Sample');
});

test('Finding 11: Path traversal rejected in PropBuilder._folderName() and SpaceProp.exportToProject()', async t => {
    const { Builder } = makePropBuilder();
    const b = new Builder();
    for (const bad of ['', '   ', '.', '..', '...', ' .. ', '../..', '\x00\x01']) {
        assert.equal(b._folderName(bad), '', `_folderName(${JSON.stringify(bad)}) must return empty`);
    }
    assert.equal(b._folderName('..hidden..'), 'hidden');
    assert.equal(b._folderName('foo\x00bar\n'), 'foobar');
    assert.equal(b._folderName('Hero Sword 2.0'), 'Hero Sword 2.0');

    const proj = scratch(t);
    await assert.rejects(() => Space.exportToProject(proj, '..', Space.normalizeAsteroid({})), /needs a name/);
    await assert.rejects(() => Space.exportToProject(proj, '.', Space.normalizeAsteroid({})), /needs a name/);
});

test('Finding 12: FurnitureProp floorLamp keywords is a valid search string', () => {
    const lamp = Catalog.TYPES.find(t => t.id === 'furniture-floorLamp');
    assert.ok(lamp, 'floorLamp catalog entry exists');
    assert.equal(typeof lamp.keywords, 'string');
    assert.ok(!lamp.keywords.includes('[object Object]'), 'floorLamp keywords must not contain [object Object]');
    assert.match(lamp.keywords, /lamp/i);
});

test('Finding 13: PropBuilder.holdsWork() guards export/save, and PropSpriteSheet aborts cleanly on detach', async () => {
    const { Builder } = makePropBuilder();
    const b = new Builder();
    assert.equal(b.holdsWork(), false);
    b._exporting = true;
    assert.equal(b.holdsWork(), true);
    b._exporting = false;
    b._saving = true;
    assert.equal(b.holdsWork(), true);
    b._saving = false;

    // Test PropSpriteSheet.render aborts cleanly if builder._view is cleared during async loopAction / breathe
    let tickCalls = 0, drawCalls = 0, lightsDisposed = 0;
    const origDispose = THREE.Light.prototype.dispose;
    const mockRenderer = {
        domElement: { style: { visibility: '' } },
        getPixelRatio: () => 1,
        setPixelRatio: () => {},
        getSize: v => v.set(100, 100),
        setSize: () => {},
        getClearAlpha: () => 0,
        setClearColor: () => {},
        toneMappingExposure: 1,
    };
    const mockScene = { add: () => {}, remove: () => {} };
    b._view = {
        renderer: mockRenderer,
        scene: mockScene,
        key: { castShadow: true },
        floor: { visible: true },
        blob: { visible: true },
        wall: { visible: true },
        group: new THREE.Group(),
        meshes: [{}],
        loop: 123,
    };
    b._result = { parts: [{ positions: Float32Array.of(0, 0, 0, 1, 1, 0, 0, 1, 0), index: Uint32Array.of(0, 1, 2) }], clips: [], bones: [{ name: 'Prop', head: [0, 0, 0], parent: -1 }] };
    b._tick = () => { tickCalls++; };
    b._draw = () => { drawCalls++; };
    b._pose = () => {};
    b._shownBox = () => new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
    // Simulate detach mid-render by providing a moving prop whose _bake detaches the builder
    b._result.cloth = { setup: {}, grid: { count: 1 } };
    b._bake = async () => { b._view = null; return { times: Float32Array.of(0, 1), T: [], Q: [] }; };
    global.RRCharacterSpriteSheet = { pixelsPerMeter: () => 24 };
    global.RRPropModel = Model;
    try {
        await assert.rejects(() => SpriteSheet.render(b, { directions: 1, frames: 1 }), err => err && err.code === 'EXPORT_ABORTED');
        assert.equal(b._exporting, false, '_exporting reset in finally after abort');
        assert.equal(tickCalls, 0, 'must not restart _tick after detach');
        assert.equal(drawCalls, 0, 'must not call _draw after detach');
    } finally {
        delete global.RRCharacterSpriteSheet;
        THREE.Light.prototype.dispose = origDispose;
        assert.equal(lightsDisposed, 0);
    }
});

test('Finding 14: PropBuilder disposes stage/unused textures/caches on switch & detach; SpacePaint.Rows cleans up timers', () => {
    const cancelled = [];
    const revoked = [];
    const { Builder } = makePropBuilder({
        caf: id => cancelled.push(id),
        URL: { revokeObjectURL: u => revoked.push(u) },
    });
    const b = new Builder();

    // Verify _pruneTextures disposes unused textures while preserving bound ones
    let oldDisposed = false, activeDisposed = false;
    const oldTex = { dispose: () => { oldDisposed = true; } };
    const activeTex = { dispose: () => { activeDisposed = true; } };
    b._view = {
        textures: new Map([['old@0', { texture: oldTex }], ['active@0', { texture: activeTex }]]),
        meshes: [{ material: { map: activeTex } }],
    };
    b._pruneTextures();
    assert.equal(oldDisposed, true, 'unused texture disposed');
    assert.equal(activeDisposed, false, 'active texture kept');
    assert.equal(b._view.textures.size, 1);

    // Verify detach disposes floor, blob, wall (NOT shared blob.material.map!), cancels _pending, revokes blob URL, clears caches
    const disposed = [];
    const track = name => ({ dispose: () => disposed.push(name) });
    let sharedBlobTexDisposed = false;
    b._pending = 42;
    b.cache = { heavy: new Uint8Array(10) };
    b._minis.set('k', { sig: 's', url: 'data:...' });
    b.root = { querySelector: sel => (sel === '.rr-c3d-export img' ? { src: 'blob:http://local/abc' } : null) };
    b._view = {
        loop: 10, frame: 11,
        clock: { dispose: () => disposed.push('clock') },
        resize: { disconnect: () => disposed.push('resize') },
        group: { remove: () => {} },
        meshes: [], bones: [],
        textures: new Map([['active@0', { texture: track('tex') }]]),
        floor: { geometry: track('floor.geo'), material: track('floor.mat') },
        blob: { geometry: track('blob.geo'), material: { map: { dispose: () => { sharedBlobTexDisposed = true; } }, dispose: () => disposed.push('blob.mat') } },
        wall: { geometry: track('wall.geo'), material: track('wall.mat') },
        renderer: { dispose: () => disposed.push('renderer'), forceContextLoss: () => disposed.push('loss') },
    };
    b.detach();
    assert.ok(cancelled.includes(42), '_pending RAF cancelled');
    assert.deepEqual(revoked, ['blob:http://local/abc'], 'preview blob URL revoked');
    assert.equal(Object.keys(b.cache).length, 0, 'cache cleared on detach');
    assert.equal(b._minis.size, 0, '_minis cleared on detach');
    for (const k of ['floor.geo', 'floor.mat', 'blob.geo', 'blob.mat', 'wall.geo', 'wall.mat', 'tex', 'renderer']) {
        assert.ok(disposed.includes(k), `${k} disposed on detach`);
    }
    assert.equal(sharedBlobTexDisposed, false, 'shared Character3DBuilder.blobTexture() must NOT be disposed');

    // SpacePaint.Rows.close() clears _idle timer and resets _pool
    SpacePaint.Rows._idle = setTimeout(() => {}, 60000);
    let terminated = false;
    SpacePaint.Rows._pool = [{ terminate: async () => { terminated = true; } }];
    SpacePaint.Rows.close();
    assert.equal(SpacePaint.Rows._idle, null);
    assert.equal(SpacePaint.Rows._pool, undefined);
    assert.equal(terminated, true);
});

test('Finding 15: WorkshopTool project-switch/detach/plugin-icon/open-poll fixes & WorkshopProjects copyInto encrypted stock regex', async t => {
    const { ForgeWorkshop } = makeWorkshopTool();
    const w = new ForgeWorkshop();
    w.projectPath = '/projA';
    w._pictureChoice = { 'prop3d//Hero': 'forge/workshop-pictures/hero.jpg' };
    w.selected = { kind: 'prop3d', group: '', name: 'Hero' };

    // Project switch clears _pictureChoice and selected
    w._render = () => {};
    w.renderInto({ innerHTML: '' }, { currentProject: { path: '/projB' } });
    assert.equal(w._pictureChoice, null, '_pictureChoice cleared on project switch');
    assert.equal(w.selected, null, 'selected cleared on project switch');

    // detach clears _progressHide and cancels open poll when not targeting active tool
    w._progressHide = setTimeout(() => {}, 60000); w._progressHide.unref?.();
    w._openPollTimer = setTimeout(() => {}, 60000); w._openPollTimer.unref?.();
    w._openPollTarget = 'prop-builder';
    w._openPollForge = { activeToolId: 'steam-workshop' };
    w.detach();
    assert.equal(w._progressHide, null, '_progressHide cleared in detach');
    assert.equal(w._openPollTimer, null, '_openPollTimer cancelled in detach when not switching to target');

    // _loadPluginDefaultPicture draws the decoded plugin icon onto _pluginCanvas
    let drawnImage = null;
    const { ForgeWorkshop: FW2 } = makeWorkshopTool({
        globals: {
            Image: class MockImage {
                set src(v) { this._src = v; }
                async decode() { this.naturalWidth = 64; this.naturalHeight = 64; }
            }
        }
    });
    const w2 = new FW2();
    w2._pluginCanvas = (plugin, img) => { drawnImage = img; return { toDataURL: () => 'data:image/jpeg;base64,ICON' }; };
    const url = await w2._loadPluginDefaultPicture({ kind: 'plugin', name: 'MyTool', scope: 'editor', picture: '/fake/icon.png' });
    assert.equal(url, 'data:image/jpeg;base64,ICON');
    assert.ok(drawnImage && drawnImage.naturalWidth === 64, 'plugin icon decoded and passed to _pluginCanvas');

    // WorkshopProjects.copyInto skips stock-hashed .rpgmvp / .rpgmvo / .rpgmvm matching collect()
    const itemDir = scratch(t), destDir = path.join(scratch(t), 'Out');
    fs.mkdirSync(path.join(itemDir, 'data'), { recursive: true });
    fs.mkdirSync(path.join(itemDir, 'img', 'pictures'), { recursive: true });
    fs.mkdirSync(path.join(itemDir, 'audio', 'bgm'), { recursive: true });
    fs.writeFileSync(path.join(itemDir, 'data', 'System.json'), '{}');
    const stockBytes = Buffer.from('stock-encrypted-content');
    const customBytes = Buffer.from('custom-encrypted-content');
    fs.writeFileSync(path.join(itemDir, 'img', 'pictures', 'stock.rpgmvp'), stockBytes);
    fs.writeFileSync(path.join(itemDir, 'audio', 'bgm', 'stock.rpgmvo'), stockBytes);
    fs.writeFileSync(path.join(itemDir, 'audio', 'bgm', 'custom.rpgmvm'), customBytes);
    const stockHash = require('crypto').createHash('sha256').update(stockBytes).digest('hex').slice(0, 20);
    WorkshopProjects.useStockHashes({ [stockHash]: true });
    t.after(() => WorkshopProjects.useStockHashes({}));
    const copied = WorkshopProjects.copyInto({ folder: itemDir }, destDir);
    assert.equal(fs.existsSync(path.join(destDir, 'img', 'pictures', 'stock.rpgmvp')), false, 'stock .rpgmvp excluded by copyInto');
    assert.equal(fs.existsSync(path.join(destDir, 'audio', 'bgm', 'stock.rpgmvo')), false, 'stock .rpgmvo excluded by copyInto');
    assert.equal(fs.existsSync(path.join(destDir, 'audio', 'bgm', 'custom.rpgmvm')), true, 'custom .rpgmvm copied by copyInto');
    assert.equal(copied.files, 2);
});

test('Finding 16: FurnitureProp crafted and joined forms build cleanly without dead pre-clear geometry', () => {
    for (const form of ['medBed', 'tv', 'wallPanel', 'bookshelf', 'floorLamp', 'throne']) {
        const res = Furniture.build(Furniture.fromPreset(form), {}, { textureSize: 64 });
        assert.ok(res.parts.length > 0, `${form} builds parts`);
        assert.ok(res.triangles > 0, `${form} builds triangles`);
    }
});
