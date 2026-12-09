'use strict';
// Regression tests for Decision Fixer D:
// - Decision 2 caller: Group dropdown reset & refresh after deleting a design whose group folder vanished
// - Decision 9a: EffekseerGenerator preview projection matches ReactorBattleData.effekseerProjection
// - Decision 9b: Dynamic >192x192 5-column animation sheet cell sizing in DatabaseAnimationEditor & AnimationGenerator
//                + non-square save note + 15 fps (in-game) / 30 fps preview & GIF export toggle
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const editorRoot = path.join(repoRoot, 'editor');
const efkDir = path.join(editorRoot, 'src', 'forge', 'EffekseerGenerator');
const RRForgeDesigns = require(path.join(editorRoot, 'src', 'forge', 'ForgeDesigns.js'));
const ReactorBattleData = require(path.join(repoRoot, 'runtime', 'reactor_battle_data.js'));
const RR_EfkFormat = require(path.join(efkDir, 'format', 'efk_format.js'));
const RR_EfkBuilder = require(path.join(efkDir, 'format', 'efk_builder.js'));
const RR_EfkModel = require(path.join(efkDir, 'format', 'efk_model.js'));
const RR_EfkSymbols = require(path.join(efkDir, 'format', 'efk_symbols.js'));
const RR_EfkLayers = require(path.join(efkDir, 'layers.js'));
const RR_EfkTextures = {
    pngBytes: (name) => Buffer.from(`png:${name}`),
    userTextPngBytes: (text, mode) => Buffer.from(`txt:${mode}:${text}`),
};

globalThis.rrEscapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const tempDirs = [];
test.after(() => {
    for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
});

function makeTempDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function makeFakeDoc() {
    const docListeners = new Map();
    const winListeners = new Map();
    const byId = new Map();
    const addL = (map, type, fn) => {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(fn);
    };
    const remL = (map, type, fn) => {
        if (map.has(type)) map.get(type).delete(fn);
    };
    const emitL = (map, type, evt = {}) => {
        for (const fn of [...(map.get(type) || [])]) fn(evt);
    };
    const defaultView = {
        innerWidth: 1000,
        innerHeight: 800,
        addEventListener: (t, fn) => addL(winListeners, t, fn),
        removeEventListener: (t, fn) => remL(winListeners, t, fn),
        emit: (t, evt) => emitL(winListeners, t, evt),
    };
    const makeEl = (tag) => {
        const elListeners = new Map();
        const children = [];
        const drawCalls = [];
        const el = {
            tagName: tag.toUpperCase(),
            id: '',
            className: '',
            style: {},
            dataset: {},
            value: '',
            innerHTML: '',
            textContent: '',
            hidden: false,
            width: 192,
            height: 192,
            ownerDocument: doc,
            children,
            parentNode: null,
            _drawCalls: drawCalls,
            addEventListener: (t, fn) => addL(elListeners, t, fn),
            removeEventListener: (t, fn) => remL(elListeners, t, fn),
            emit: (t, evt = {}) => emitL(elListeners, t, evt),
            appendChild: (c) => { children.push(c); c.parentNode = el; if (c.id) byId.set(c.id, c); return c; },
            remove: () => {
                if (!el.parentNode) return;
                const idx = el.parentNode.children.indexOf(el);
                if (idx >= 0) el.parentNode.children.splice(idx, 1);
                el.parentNode = null;
            },
            setAttribute: (k, v) => { el[k] = v; },
            getBoundingClientRect: () => ({ left: 0, top: 0, right: el.width, bottom: el.height, width: el.width, height: el.height }),
            querySelector: () => null,
            querySelectorAll: () => [],
            toDataURL: () => 'data:image/png;base64,AAAA',
            getContext: () => ({
                imageSmoothingEnabled: false,
                filter: 'none',
                globalAlpha: 1,
                globalCompositeOperation: 'source-over',
                clearRect() {},
                fillRect() {},
                strokeRect() {},
                fillText() {},
                beginPath() {},
                moveTo() {},
                lineTo() {},
                stroke() {},
                save() {},
                restore() {},
                translate() {},
                rotate() {},
                scale() {},
                drawImage(...args) { drawCalls.push(args); },
                getImageData: (x, y, w, h) => {
                    if (typeof el._getImageData === 'function') return el._getImageData(x, y, w, h);
                    return { data: new Uint8ClampedArray(w * h * 4) };
                },
            }),
            click() { el._clicked = true; },
        };
        return el;
    };
    const doc = {
        defaultView,
        byId,
        createdInputs: [],
        createdCanvases: [],
        createElement: (tag) => {
            const el = makeEl(tag);
            if (tag === 'input') doc.createdInputs.push(el);
            if (tag === 'canvas') doc.createdCanvases.push(el);
            return el;
        },
        getElementById: (id) => byId.get(id) || null,
        registerById: (id, el) => { el.id = id; byId.set(id, el); return el; },
        addEventListener: (t, fn) => addL(docListeners, t, fn),
        removeEventListener: (t, fn) => remL(docListeners, t, fn),
        emit: (t, evt) => emitL(docListeners, t, evt),
    };
    doc.body = makeEl('body');
    return doc;
}

function loadAnimationEnv(overrides = {}) {
    const index = fs.readFileSync(path.join(editorRoot, 'index.html'), 'utf8');
    const files = [...index.matchAll(/src="(src\/forge\/AnimationGenerator\/[^"]+\.js)"/g)].map(m => m[1]);
    const source = files.map(f => fs.readFileSync(path.join(editorRoot, f), 'utf8')).join('\n;\n');
    const fakeDoc = overrides.document || makeFakeDoc();
    const fakeWin = overrides.window || fakeDoc.defaultView;
    const rafQueue = [];
    const globals = {
        window: fakeWin,
        document: fakeDoc,
        Image: overrides.Image || function() {},
        require: overrides.require || require,
        RRForgeDesigns: overrides.RRForgeDesigns || RRForgeDesigns,
        RRDialog: overrides.RRDialog || { alert() {}, confirm: async () => true, prompt: async () => '' },
        requestAnimationFrame: overrides.requestAnimationFrame || ((fn) => { rafQueue.push(fn); return rafQueue.length; }),
        cancelAnimationFrame: overrides.cancelAnimationFrame || (() => {}),
        GIF: overrides.GIF,
        FileReader: overrides.FileReader,
        rrEscapeHtml: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),
    };
    const names = Object.keys(globals);
    const out = new Function(
        ...names,
        `${source}\n;return { AnimationGenerator };`
    )(...names.map(n => globals[n]));
    return { ...out, doc: fakeDoc, win: fakeWin, rafQueue };
}

function loadEffekseerEnv(overrides = {}) {
    const fakeDoc = overrides.document || makeFakeDoc();
    const fakeWin = overrides.window || fakeDoc.defaultView;
    const recipesDir = path.join(efkDir, 'recipes');
    const g = {};
    new Function('RR_EfkFormat', 'RR_EfkBuilder',
        `${fs.readFileSync(path.join(recipesDir, 'registry.js'), 'utf8')}\n; this.RR_EFK_RECIPE_REGISTRY = RR_EFK_RECIPE_REGISTRY; this.RR_EfkRecipeUtil = RR_EfkRecipeUtil; this.buildEfkRecipeCategories = buildEfkRecipeCategories;`
    ).call(g, RR_EfkFormat, RR_EfkBuilder);
    for (const f of fs.readdirSync(recipesDir).filter(f => f !== 'registry.js' && f.endsWith('.js'))) {
        new Function('RR_EFK_RECIPE_REGISTRY', 'RR_EfkRecipeUtil', 'RR_EfkFormat', 'RR_EfkBuilder', 'RR_EfkModel', 'RR_EfkSymbols', 'RR_EfkLayers',
            fs.readFileSync(path.join(recipesDir, f), 'utf8'))(g.RR_EFK_RECIPE_REGISTRY, g.RR_EfkRecipeUtil, RR_EfkFormat, RR_EfkBuilder, RR_EfkModel, RR_EfkSymbols, RR_EfkLayers);
    }
    const gizmoSrc = fs.readFileSync(path.join(editorRoot, 'src', 'forge', 'AnimationGenerator', 'helpers', 'rotationGizmo3D.js'), 'utf8');
    const RotationGizmo3D = new Function('window', 'document', `${gizmoSrc}; return RotationGizmo3D;`)(fakeWin, fakeDoc);
    const globals = {
        ...g,
        RR_EfkFormat,
        RR_EfkBuilder,
        RR_EfkModel,
        RR_EfkSymbols,
        RR_EfkLayers,
        RR_EfkTextures,
        RRForgeDesigns: overrides.RRForgeDesigns || RRForgeDesigns,
        RotationGizmo3D,
        ReactorBattleData: 'ReactorBattleData' in overrides ? overrides.ReactorBattleData : ReactorBattleData,
        RRDialog: overrides.RRDialog || { alert() {}, confirm: async () => true, prompt: async () => '' },
        window: fakeWin,
        document: fakeDoc,
        require: overrides.require || require,
        rrEscapeHtml: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),
    };
    const EffekseerGenerator = new Function(
        ...Object.keys(globals),
        fs.readFileSync(path.join(efkDir, 'EffekseerGenerator.js'), 'utf8') + '; return EffekseerGenerator;'
    )(...Object.values(globals));
    return { EffekseerGenerator, doc: fakeDoc, win: fakeWin };
}

function loadDatabaseAnimationEditor(overrides = {}) {
    const fakeDoc = overrides.document || makeFakeDoc();
    const fakeWin = overrides.window || fakeDoc.defaultView;
    const src = fs.readFileSync(path.join(editorRoot, 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');
    const globals = {
        window: fakeWin,
        document: fakeDoc,
        Image: overrides.Image || function() {},
        require: overrides.require || require,
        RRAssetFiles: overrides.RRAssetFiles || { imageUrlFor: (root, name) => path.join(root, name + '.png') },
        ThemeColors: { resolve: (_k, fb) => fb },
        ReactorBattleData,
        RRDialog: overrides.RRDialog || { alert() {}, confirm: async () => true },
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
    };
    const DatabaseAnimationEditor = new Function(
        ...Object.keys(globals),
        `${src}\n;return DatabaseAnimationEditor;`
    )(...Object.values(globals));
    return { DatabaseAnimationEditor, doc: fakeDoc, win: fakeWin };
}

// ============================================================================
// Decision 2 caller: Group dropdown resets when deleted group vanishes on disk
// ============================================================================

test('D2-caller (EffekseerGenerator): deleting last design in a removed group resets designGroup and refreshes dropdown', async () => {
    const projectDir = makeTempDir('rr-efk-d2-');
    const designsDir = path.join(projectDir, 'forge', 'effekseer_generator', 'designs');
    fs.mkdirSync(path.join(designsDir, 'Boss'), { recursive: true });
    fs.writeFileSync(path.join(designsDir, 'Boss', 'Nova.json'), '{}');

    // Simulate RRForgeDesigns.remove pruning the now-empty group directory on disk.
    const designsApi = {
        ...RRForgeDesigns,
        remove: async (base, group, name) => {
            const gDir = path.join(base, group);
            fs.rmSync(path.join(gDir, name + '.json'), { force: true });
            if (group && fs.existsSync(gDir) && fs.readdirSync(gDir).length === 0) {
                fs.rmdirSync(gDir);
            }
            return true;
        },
    };
    const { EffekseerGenerator, doc } = loadEffekseerEnv({ RRForgeDesigns: designsApi });
    const gen = new EffekseerGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen.designGroup = 'Boss';
    gen._openedDesign = { group: 'Boss', name: 'Nova', typed: 'Nova' };

    const groupSelect = doc.createElement('select');
    const galleryBox = doc.createElement('div');
    gen.contentEl = {
        querySelector: (sel) => {
            if (sel === '.rr-efk-design-group') return groupSelect;
            if (sel === '.rr-efk-gallery') return galleryBox;
            return null;
        },
    };
    gen._renderDesignGroups();
    assert.equal(groupSelect.value, 'Boss');

    gen._showGallery();
    const deleteBtn = { dataset: { delete: 'Nova', group: 'Boss' }, closest: (s) => (s === '[data-delete]' ? deleteBtn : null) };
    galleryBox.onclick({ target: deleteBtn });
    await new Promise(r => setTimeout(r, 10));

    assert.equal(gen.designGroup, '', 'designGroup reset when deleted group folder no longer exists');
    assert.equal(gen._openedDesign, null);
    assert.equal(groupSelect.value, '', 'dropdown refreshed to No Group');
    assert.equal(groupSelect.innerHTML.includes('Boss'), false, 'deleted group removed from dropdown options');
});

test('D2-caller (AnimationGenerator): deleting last design in a removed group resets designGroup; keeps group when other designs remain', async () => {
    const projectDir = makeTempDir('rr-ag-d2-');
    const designsDir = path.join(projectDir, 'forge', 'animation_generator', 'designs');
    fs.mkdirSync(path.join(designsDir, 'Spells'), { recursive: true });
    fs.writeFileSync(path.join(designsDir, 'Spells', 'Fire.json'), '{}');
    fs.writeFileSync(path.join(designsDir, 'Spells', 'Ice.json'), '{}');

    const designsApi = {
        ...RRForgeDesigns,
        remove: async (base, group, name) => {
            const gDir = path.join(base, group);
            fs.rmSync(path.join(gDir, name + '.json'), { force: true });
            if (group && fs.existsSync(gDir) && fs.readdirSync(gDir).length === 0) {
                fs.rmdirSync(gDir);
            }
            return true;
        },
    };
    const { AnimationGenerator, doc } = loadAnimationEnv({ RRForgeDesigns: designsApi });
    const gen = new AnimationGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen.designGroup = 'Spells';

    const groupSelect = doc.createElement('select');
    const galleryBox = doc.createElement('div');
    gen.root = {
        ownerDocument: doc,
        querySelector: (sel) => {
            if (sel === '.rr-ag-design-group') return groupSelect;
            if (sel === '.rr-c3d-gallery') return galleryBox;
            return null;
        },
    };
    gen._renderDesignGroups();
    assert.equal(groupSelect.value, 'Spells');

    // Delete first design: 'Spells' still has 'Ice.json' so group stays selected.
    gen._showGallery();
    const delFire = { dataset: { delete: 'Fire', group: 'Spells' }, closest: (s) => (s === '[data-delete]' ? delFire : null) };
    galleryBox.onclick({ target: delFire });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(gen.designGroup, 'Spells', 'group stays selected while another design exists');
    assert.equal(groupSelect.value, 'Spells');

    // Delete last design: 'Spells' folder is gone, so designGroup resets to ''.
    const delIce = { dataset: { delete: 'Ice', group: 'Spells' }, closest: (s) => (s === '[data-delete]' ? delIce : null) };
    galleryBox.onclick({ target: delIce });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(gen.designGroup, '', 'designGroup reset once group folder is removed');
    assert.equal(groupSelect.value, '');
    assert.equal(groupSelect.innerHTML.includes('Spells'), false);
});

// ============================================================================
// Decision 9a: EffekseerGenerator preview camera projection
// ============================================================================

test('D9a: EffekseerGenerator.previewProjection matches ReactorBattleData.effekseerProjection (with and without global)', () => {
    const { EffekseerGenerator: WithRBD } = loadEffekseerEnv({ ReactorBattleData });
    const { EffekseerGenerator: WithoutRBD } = loadEffekseerEnv({ ReactorBattleData: undefined });

    for (const [w, h, screen] of [[720, 720, 624], [720, 720, 720], [720, 720, 1080], [960, 540, 1080]]) {
        const expected = ReactorBattleData.effekseerProjection(w, h, screen, h / screen);
        assert.deepEqual(WithRBD.previewProjection(w, h, screen), expected, `with RBD ${w}x${h}@${screen}`);
        assert.deepEqual(WithoutRBD.previewProjection(w, h, screen), expected, `fallback ${w}x${h}@${screen}`);
    }

    // Verify _renderFrame sends this projection using project screenHeight (not old -1.2 matrix).
    const gen = new WithRBD();
    let capturedProj = null;
    gen.projectController = { databaseManager: { getSystem: () => ({ advanced: { screenHeight: 624 } }) } };
    gen._gl = { viewport() {}, clearColor() {}, clear() {}, COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2 };
    gen._efkContext = {
        setProjectionMatrix: (m) => { capturedProj = m; },
        setCameraMatrix: () => {},
        beginDraw: () => {},
        endDraw: () => {},
    };
    gen._renderFrame({ width: 720, height: 720 }, null, () => 0);
    assert.deepEqual(capturedProj, ReactorBattleData.effekseerProjection(720, 720, 624, 720 / 624));
});

// ============================================================================
// Decision 9b: Dynamic >192x192 animation sheet cell sizing in DatabaseAnimationEditor
// ============================================================================

test('D9b (DatabaseAnimationEditor): sheetCellSize and usedSheetCells handle standard 192px and larger >192px 5-column sheets', () => {
    const { DatabaseAnimationEditor, doc } = loadDatabaseAnimationEditor();

    // sheetCellSize helper
    assert.equal(DatabaseAnimationEditor.sheetCellSize(960), 192);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(1280), 256);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(1920), 384);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(2560), 512);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(640), 128);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(961), 192);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(0), 192);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(-500), 192);
    assert.equal(DatabaseAnimationEditor.sheetCellSize(NaN), 192);

    // usedSheetCells auto-derives 256px cells for 1280x1536 (5 cols x 6 rows = 30 cells)
    const queriedRegions = [];
    const used256 = DatabaseAnimationEditor.usedSheetCells(1280, 1536, (x, y, w, h) => {
        queriedRegions.push({ x, y, w, h });
        return x === 4 * 256 && y === 5 * 256; // cell 29 (last cell of 30)
    });
    assert.equal(used256, 30);
    assert.equal(queriedRegions.length, 30);
    assert.deepEqual(queriedRegions[0], { x: 0, y: 0, w: 256, h: 256 });
    assert.deepEqual(queriedRegions[29], { x: 1024, y: 1280, w: 256, h: 256 });

    // Capped at 100 cells even if height has >20 rows (e.g., 22 rows of 256px = 5632px)
    const usedCap = DatabaseAnimationEditor.usedSheetCells(1280, 5632, () => true);
    assert.equal(usedCap, 100);

    // usedSheetCellsOfImage uses dynamic cell size from image naturalWidth
    const fakeImg = { naturalWidth: 1280, naturalHeight: 1024, width: 1280, height: 1024 };
    const origCreate = doc.createElement;
    doc.createElement = (tag) => {
        const el = origCreate(tag);
        if (tag === 'canvas') {
            el._getImageData = (x, y, w, h) => {
                const data = new Uint8ClampedArray(w * h * 4);
                // Put opaque pixel in cell 19 (col 4, row 3 => x=1024, y=768)
                if (x === 1024 && y === 768 && w === 256 && h === 256) data[3] = 255;
                return { data };
            };
        }
        return el;
    };
    assert.equal(DatabaseAnimationEditor.usedSheetCellsOfImage(fakeImg), 20);
});

test('D9b (DatabaseAnimationEditor): sprite sheet palette, frame preview, and hit-testing slice >192px sheets accurately and respect 100-cell split', async () => {
    const loadedImages = [];
    function FakeImage() {
        const img = {
            naturalWidth: 0,
            naturalHeight: 0,
            width: 0,
            height: 0,
            set src(v) {
                img._src = v;
                loadedImages.push(img);
                if (v.includes('Big256')) {
                    img.naturalWidth = img.width = 1280;  // 5 cols * 256
                    img.naturalHeight = img.height = 1536; // 6 rows * 256 = 30 cells
                } else if (v.includes('Huge384')) {
                    img.naturalWidth = img.width = 1920;  // 5 cols * 384
                    img.naturalHeight = img.height = 768;  // 2 rows * 384 = 10 cells
                } else if (v.includes('Giant512')) {
                    img.naturalWidth = img.width = 2560;   // 5 cols * 512
                    img.naturalHeight = img.height = 11264; // 22 rows -> capped at 20 rows (100 cells)
                }
                Promise.resolve().then(() => img.onload && img.onload());
            },
            get src() { return img._src; },
        };
        return img;
    }

    const doc = makeFakeDoc();
    const { DatabaseAnimationEditor } = loadDatabaseAnimationEditor({ document: doc, Image: FakeImage });

    const editor = new DatabaseAnimationEditor(
        { updateAnimation() {}, getSystem: () => ({}) },
        { getCurrentProject: () => ({ path: '/proj' }) },
        {},
        {}
    );
    editor._registerDetailCleanup = () => {};
    editor._drawPreviewBackground = () => {};
    editor._drawPreviewScreenFlash = () => {};
    editor._seedSpritePreviewFlash = () => {};
    editor._previewAnchor = () => ({ x: 480, y: 270 });

    // 1. Sprite sheet palette with 256px sheet 1 (30 cells) + 384px sheet 2 (10 cells)
    const paletteCanvas = doc.registerById('sprite-sheet-preview', doc.createElement('canvas'));
    const animation = {
        id: 1,
        animation1Name: 'Big256',
        animation2Name: 'Huge384',
        animation1Hue: 0,
        animation2Hue: 0,
        frames: [[[6, 0, 0, 100, 0, 0, 255, 0], [102, 0, 0, 100, 0, 0, 255, 0]]],
        timings: [],
    };
    editor.setupSpriteSheetPreview(animation);
    await new Promise(r => setTimeout(r, 15));

    // 30 cells + 10 cells = 40 cells * 72px = 2880px wide
    assert.equal(paletteCanvas.width, 40 * 72);
    assert.equal(paletteCanvas._drawCalls.length, 40);
    // Cell 6 of sheet 1: col=1, row=1 => srcX=256, srcY=256, sw=256, sh=256
    assert.deepEqual(paletteCanvas._drawCalls[6].slice(1, 5), [256, 256, 256, 256]);
    // Cell 2 of sheet 2 (index 32): col=2, row=0 => srcX=768, srcY=0, sw=384, sh=384
    assert.deepEqual(paletteCanvas._drawCalls[32].slice(1, 5), [768, 0, 384, 384]);

    // 2. Sheet 1 capped at 100 cells even when height has 22 rows (Giant512)
    paletteCanvas._drawCalls.length = 0;
    editor.setupSpriteSheetPreview({
        id: 2,
        animation1Name: 'Giant512',
        animation2Name: '',
        frames: [[]],
        timings: [],
    });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(paletteCanvas.width, 100 * 72, 'sheet 1 capped at 100 cells (patterns 0..99)');
    assert.deepEqual(paletteCanvas._drawCalls[99].slice(1, 5), [4 * 512, 19 * 512, 512, 512]);

    // 3. Frame preview renders pattern 6 from sheet 1 at 256x256 and pattern 102 from sheet 2 at 384x384
    const previewCanvas = doc.registerById('animation-preview-canvas', doc.createElement('canvas'));
    previewCanvas.width = 960;
    previewCanvas.height = 540;
    doc.registerById('animation-play-btn', doc.createElement('button'));
    doc.registerById('animation-stop-btn', doc.createElement('button'));
    doc.registerById('animation-frame-counter', doc.createElement('span'));
    doc.registerById('animation-frame-list', doc.createElement('div'));

    editor.setupSpriteAnimationPlayback(animation);
    await new Promise(r => setTimeout(r, 15));

    // Check drawImage calls on the preview canvas:
    // Pattern 6 -> sheet 1 (256x256), centered (-128, -128, 256, 256)
    // Pattern 102 -> sheet 2 (384x384), centered (-192, -192, 384, 384)
    const sheet1Draw = previewCanvas._drawCalls.find(c => c[0]._src?.includes('Big256'));
    const sheet2Draw = previewCanvas._drawCalls.find(c => c[0]._src?.includes('Huge384'));
    assert.ok(sheet1Draw, 'drew sheet 1 cell');
    assert.ok(sheet2Draw, 'drew sheet 2 cell');
    assert.deepEqual(sheet1Draw.slice(1), [256, 256, 256, 256, -128, -128, 256, 256]);
    assert.deepEqual(sheet2Draw.slice(1), [768, 0, 384, 384, -192, -192, 384, 384]);
});

// ============================================================================
// Decision 9b: AnimationGenerator >192 square save, non-square note, 15/30 fps
// ============================================================================

test('D9b (AnimationGenerator): square >192 saves cleanly with zero warning; non-square into img/animations shows non-blocking note', async () => {
    const projectDir = makeTempDir('rr-ag-d9b-');
    const alerts = [];
    const savedCalls = [];
    const doc = makeFakeDoc();
    doc.defaultView.RPGReactorHost = {
        mode: 'web',
        saveFile: async (opts) => { savedCalls.push(opts); return { path: opts.projectPath || opts.suggestedName, project: true }; },
    };
    const { AnimationGenerator } = loadAnimationEnv({
        document: doc,
        window: doc.defaultView,
        RRDialog: { alert: (msg, opts) => alerts.push({ msg, opts }) },
    });

    const gen = new AnimationGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen.frameCount = 4;
    gen._renderFrameInto = () => {};
    const nameInput = { value: 'HeroSlash' };
    const sheetCanvas = doc.createElement('canvas');
    gen.root = {
        ownerDocument: doc,
        querySelector: (sel) => {
            if (sel === '.rr-ag-name') return nameInput;
            if (sel === '.rr-ag-sheet') return sheetCanvas;
            return null;
        },
    };

    // Square >192 sizes: 256x256, 384x384, 512x512 -> ZERO warning
    for (const size of [192, 256, 384, 512]) {
        alerts.length = 0;
        gen.frameWidth = size;
        gen.frameHeight = size;
        await gen._saveSheet();
        assert.equal(alerts.length, 1);
        assert.equal(alerts[0].opts?.kind, undefined, `${size}x${size} has no warning kind`);
        assert.equal(alerts[0].msg.includes('non-square'), false, `${size}x${size} has no non-square note`);
    }

    // Non-square into img/animations/ -> saves cleanly AND includes non-blocking note
    alerts.length = 0;
    gen.frameWidth = 256;
    gen.frameHeight = 192;
    const prevSaves = savedCalls.length;
    await gen._saveSheet();
    assert.equal(savedCalls.length, prevSaves + 1, 'non-square save is NOT blocked');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].msg, /non-square/i);
    assert.match(alerts[0].msg, /width \/ 5/);
    assert.equal(alerts[0].opts?.kind, 'warning');

    // Static helper returns empty string outside img/animations/
    assert.equal(AnimationGenerator.nonSquareSheetWarning(256, 192, '/tmp/export/sheet.png'), '');
    assert.equal(AnimationGenerator.nonSquareSheetWarning(512, 512, '/proj/img/animations/sheet.png'), '');
    assert.ok(AnimationGenerator.nonSquareSheetWarning(256, 192, 'C:\\proj\\img\\animations\\sheet.png').includes('width / 5'));
});

test('D9b (AnimationGenerator): preview FPS defaults to 15 fps (in-game), toggles to 30 fps, persists in config, and drives playback + GIF delay', () => {
    const projectDir = makeTempDir('rr-ag-fps-');
    const gifFrames = [];
    class FakeGIF {
        addFrame(_img, opts) { gifFrames.push(opts.delay); }
        on() {}
        render() {}
        abort() {}
    }
    const { AnimationGenerator, doc, rafQueue } = loadAnimationEnv({ GIF: FakeGIF });

    const gen = new AnimationGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen._ensureFolders();
    assert.equal(gen.previewFps, 15, 'defaults to 15 fps (RPG Maker MV in-game speed)');

    // Playback timing at 15 fps (66.67ms per frame) vs 30 fps (33.33ms per frame)
    gen.root = doc.createElement('div');
    gen.frameCount = 10;
    gen.previewFrame = 0;
    gen.playing = true;
    gen._drawPreviewCanvas = () => {};
    gen._startPlayback();

    const stepRaf = (t) => rafQueue.at(-1)(t);
    stepRaf(0);
    stepRaf(40); // < 66.67ms at 15 fps -> should NOT advance
    assert.equal(gen.previewFrame, 0, 'at 15 fps, 40ms does not advance frame');
    stepRaf(70); // >= 66.67ms -> advances to 1
    assert.equal(gen.previewFrame, 1, 'at 15 fps, 70ms advances frame');

    // Switch to 30 fps
    gen.previewFps = 30;
    gen._lastTickTime = null;
    stepRaf(100);
    stepRaf(135); // >= 33.33ms at 30 fps -> advances to 2
    assert.equal(gen.previewFrame, 2, 'at 30 fps, 35ms advances frame');

    // Config persistence
    gen._saveConfig();
    const gen2 = new AnimationGenerator();
    gen2.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen2._loadConfig();
    assert.equal(gen2.previewFps, 30, 'previewFps persists across config save/load');

    // GIF export uses selected previewFps (15 -> 67ms, 30 -> 33ms) instead of hardcoded 24fps (42ms)
    const nameInput = { value: 'Spin' };
    gen.root = { ownerDocument: doc, querySelector: (s) => (s === '.rr-ag-name' ? nameInput : null) };
    gen._mounted = true;
    gen._renderFrameInto = () => {};
    gen.frameCount = 2;

    gen.previewFps = 15;
    gifFrames.length = 0;
    gen._saveAnimatedGif({ textContent: 'Save GIF', disabled: false });
    assert.deepEqual(gifFrames, [67, 67], '15 fps GIF uses 67ms frame delay');

    gen.previewFps = 30;
    gifFrames.length = 0;
    gen._saveAnimatedGif({ textContent: 'Save GIF', disabled: false });
    assert.deepEqual(gifFrames, [33, 33], '30 fps GIF uses 33ms frame delay');
});
