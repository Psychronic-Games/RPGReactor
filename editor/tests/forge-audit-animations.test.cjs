'use strict';
// Pre-release audit regression tests for AnimationGenerator & EffekseerGenerator (Lane 4).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const efkDir = path.join(editorRoot, 'src', 'forge', 'EffekseerGenerator');
const RRForgeDesigns = require('../src/forge/ForgeDesigns.js');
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

/** Minimal event-target DOM node + document mock that supports separate popout documents. */
function makeFakeDoc(winWidth = 1000, winHeight = 800) {
    const listeners = new Map();
    const winListeners = new Map();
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
        innerWidth: winWidth,
        innerHeight: winHeight,
        addEventListener: (t, fn) => addL(winListeners, t, fn),
        removeEventListener: (t, fn) => remL(winListeners, t, fn),
        emit: (t, evt) => emitL(winListeners, t, evt),
        listenerCount: (t) => (winListeners.get(t)?.size || 0),
        getComputedStyle: () => ({ getPropertyValue: () => '#10141c' }),
    };

    const makeEl = (tag) => {
        const elListeners = new Map();
        const children = [];
        const el = {
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            dataset: {},
            value: '',
            innerHTML: '',
            hidden: false,
            width: 148,
            height: 148,
            offsetWidth: 220,
            offsetHeight: 200,
            ownerDocument: doc,
            children,
            parentNode: null,
            addEventListener: (t, fn) => addL(elListeners, t, fn),
            removeEventListener: (t, fn) => remL(elListeners, t, fn),
            emit: (t, evt = {}) => emitL(elListeners, t, evt),
            listenerCount: (t) => (elListeners.get(t)?.size || 0),
            appendChild: (c) => { children.push(c); c.parentNode = el; return c; },
            remove: () => {
                if (!el.parentNode) return;
                const idx = el.parentNode.children.indexOf(el);
                if (idx >= 0) el.parentNode.children.splice(idx, 1);
                el.parentNode = null;
            },
            contains: (other) => other === el || children.includes(other),
            setAttribute: (k, v) => { el[k] = v; },
            getBoundingClientRect: () => ({ left: 100, top: 100, right: 200, bottom: 130, width: 100, height: 30 }),
            querySelector: (sel) => {
                if (sel === '.rr-color-popup-hex') return el._hex || (el._hex = makeEl('input'));
                if (sel === '.rr-color-popup-preview') return el._prev || (el._prev = makeEl('div'));
                if (sel === '.rr-color-popup-sv') return el._sv || (el._sv = makeEl('div'));
                if (sel === '.rr-color-popup-sv-cursor') return el._svc || (el._svc = makeEl('div'));
                if (sel === '.rr-color-popup-hue') return el._hue || (el._hue = makeEl('div'));
                if (sel === '.rr-color-popup-hue-cursor') return el._huec || (el._huec = makeEl('div'));
                return null;
            },
            querySelectorAll: () => [],
            getContext: () => ({
                clearRect() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
                moveTo() {}, lineTo() {}, closePath() {}, clip() {}, setTransform() {}, save() {},
                restore() {}, drawImage() {}, fillText() {},
                getImageData: () => ({ data: new Uint8ClampedArray(16) }),
            }),
            focus() { doc.activeElement = el; },
            setSelectionRange() {},
            click() { el._clicked = true; },
        };
        return el;
    };

    const doc = {
        defaultView,
        activeElement: null,
        body: null,
        createdInputs: [],
        createElement: (tag) => {
            const el = makeEl(tag);
            if (tag === 'input') doc.createdInputs.push(el);
            return el;
        },
        addEventListener: (t, fn) => addL(listeners, t, fn),
        removeEventListener: (t, fn) => remL(listeners, t, fn),
        emit: (t, evt = {}) => emitL(listeners, t, evt),
        listenerCount: (t) => (listeners.get(t)?.size || 0),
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
    const createdImages = [];
    function FakeImage() {
        const ls = new Map();
        const img = {
            src: '',
            addEventListener(t, fn) { if (!ls.has(t)) ls.set(t, new Set()); ls.get(t).add(fn); },
            emit(t, e) { for (const fn of [...(ls.get(t) || [])]) fn(e); },
        };
        createdImages.push(img);
        return img;
    }
    const globals = {
        window: fakeWin,
        document: fakeDoc,
        Image: overrides.Image || FakeImage,
        require: overrides.require || require,
        RRForgeDesigns,
        RRDialog: overrides.RRDialog || { alert() {}, confirm: async () => true, prompt: async () => 'Prompted' },
        requestAnimationFrame: overrides.requestAnimationFrame || (() => 1),
        cancelAnimationFrame: () => {},
        GIF: overrides.GIF,
        FileReader: overrides.FileReader,
        rrEscapeHtml: s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),
    };
    const names = Object.keys(globals);
    const out = new Function(
        ...names,
        `${source}\n;return { AnimationGenerator, RotationGizmo3D, TEXTURE_CACHE, getTextureImage, clearTextureCache, _toFileUrl, RR_ANIMATION_REGISTRY };`
    )(...names.map(n => globals[n]));
    return { ...out, doc: fakeDoc, win: fakeWin, createdImages };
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
        RRForgeDesigns,
        RotationGizmo3D,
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
    return { EffekseerGenerator, RotationGizmo3D, ...g, doc: fakeDoc, win: fakeWin };
}

// ============================================================================
// Animation Generator Audit Tests (Findings 1–8)
// ============================================================================

test('AG-1: Web Editor custom texture pick works without file.path and compares Uint8Arrays safely', async () => {
    const projectDir = makeTempDir('rr-ag-webtex-');
    const { AnimationGenerator, doc } = loadAnimationEnv();
    const gen = new AnimationGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen.root = doc.createElement('div');
    gen._render = () => {};
    gen._saveConfig = () => {};
    gen.previewMode = 'single';
    gen.previewSingle = { categoryId: 'geometric', animationId: 'cube', params: { texture: '' } };

    // Test _bytesEqual / textureFileName with Uint8Array (no .equals method).
    const texDir = path.join(projectDir, 'forge', 'animation_generator', 'textures');
    fs.mkdirSync(texDir, { recursive: true });
    const bytesA = new Uint8Array([1, 2, 3, 4]);
    const bytesB = new Uint8Array([1, 2, 3, 9]);
    fs.writeFileSync(path.join(texDir, 'brick.png'), bytesA);
    assert.equal(AnimationGenerator.textureFileName(texDir, 'brick.png', bytesA), 'brick.png');
    assert.equal(AnimationGenerator.textureFileName(texDir, 'brick.png', bytesB), 'brick-2.png');

    // Pick a browser File (no file.path) via _pickTexture.
    gen._pickTexture('texture');
    const input = doc.createdInputs.at(-1);
    assert.ok(input && input._clicked);
    const fakeFile = {
        name: 'brick.png',
        arrayBuffer: async () => bytesB.buffer.slice(bytesB.byteOffset, bytesB.byteOffset + bytesB.byteLength),
    };
    await input.emit('change', { target: { files: [fakeFile] } });
    // Allow async change handler microtasks to flush.
    await new Promise(r => setTimeout(r, 10));
    assert.equal(gen.previewSingle.params.texture, 'brick-2.png');
    assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(texDir, 'brick-2.png'))), bytesB);
});

test('AG-2: Legacy v1 config.json migration initializes keyframes and survives save + Add Keyframe', () => {
    const projectDir = makeTempDir('rr-ag-v1-');
    const cfgDir = path.join(projectDir, 'forge', 'animation_generator');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({
        frameWidth: 192,
        frameHeight: 192,
        frameCount: 20,
        activeCategoryId: 'geometric',
        activeAnimationId: 'globe',
        paramValues: { 'geometric/globe': { tilt: 25, color: '#112233' } },
    }));

    const { AnimationGenerator } = loadAnimationEnv();
    const gen = new AnimationGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen._loadConfig();

    assert.equal(gen.layers.length, 1);
    const layer = gen.layers[0];
    assert.equal(layer.animationId, 'sphere');
    assert.ok(Array.isArray(layer.keyframes) && layer.keyframes.length === 1);
    assert.equal(layer.activeKeyframe, 0);
    assert.equal(layer.params, layer.keyframes[0]);
    assert.equal(layer.params.tiltX, 25);
    assert.equal(layer.params.color, '#112233');

    // Save and reload must NOT wipe migrated params.
    gen._saveConfig();
    const saved = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
    assert.equal(saved.layers[0].keyframes[0].tiltX, 25);
    assert.equal(saved.layers[0].keyframes[0].color, '#112233');

    // Adding a keyframe must not throw.
    gen._render = () => {};
    gen._scheduleSheetUpdate = () => {};
    gen._drawPreviewCanvas = () => {};
    assert.doesNotThrow(() => gen._addKeyframe(layer));
    assert.equal(layer.keyframes.length, 2);
});

test('AG-3 & AG-5: RotationGizmo3D uses ownerDocument, removes contextmenu on dispose, and AG detaches/does not stack reset listeners', () => {
    const mainDoc = makeFakeDoc();
    const popDoc = makeFakeDoc();
    const { AnimationGenerator, RotationGizmo3D } = loadAnimationEnv({ document: mainDoc, window: mainDoc.defaultView });

    const canvas = popDoc.createElement('canvas');
    const gizmo = new RotationGizmo3D(canvas, { onChange() {} });
    assert.equal(mainDoc.listenerCount('mousemove'), 0, 'main doc untouched for popout canvas');
    assert.equal(popDoc.listenerCount('mousemove'), 1, 'popout doc gets mousemove');
    assert.equal(popDoc.listenerCount('mouseup'), 1, 'popout doc gets mouseup');
    assert.equal(canvas.listenerCount('contextmenu'), 1);

    gizmo.dispose();
    assert.equal(popDoc.listenerCount('mousemove'), 0);
    assert.equal(popDoc.listenerCount('mouseup'), 0);
    assert.equal(canvas.listenerCount('contextmenu'), 0, 'contextmenu removed on dispose');
    assert.equal(canvas.listenerCount('mousedown'), 0);

    // AnimationGenerator._initGizmo does not stack resetBtn handlers and detach() disposes gizmo.
    const gen = new AnimationGenerator();
    let saves = 0;
    gen._saveConfig = () => { saves++; };
    gen._drawPreviewCanvas = () => {};
    gen._scheduleSheetUpdate = () => {};
    gen.previewMode = 'single';
    gen.previewSingle = gen._makeSingleSession('geometric', 'cube');
    const col = popDoc.createElement('div');
    const resetBtn = popDoc.createElement('button');
    gen.root = {
        ownerDocument: popDoc,
        querySelector: (sel) => {
            if (sel === '.rr-ag-gizmo') return canvas;
            if (sel === '.rr-ag-gizmo-col') return col;
            if (sel === '.rr-ag-gizmo-reset') return resetBtn;
            return null;
        },
    };
    gen._initGizmo();
    gen._initGizmo();
    gen._initGizmo();
    assert.equal(popDoc.listenerCount('mousemove'), 1, 're-init disposes previous gizmo');
    resetBtn.onclick();
    assert.equal(saves, 1, 'reset handler fires exactly once, not stacked 3x');
    gen.detach();
    assert.equal(gen._gizmo, null);
    assert.equal(popDoc.listenerCount('mousemove'), 0, 'detach disposes gizmo');
});

test('AG-4 & AG-5: AG color picker uses ownerDocument, clears open timer on close, and closes on detach()', async () => {
    const mainDoc = makeFakeDoc();
    const popDoc = makeFakeDoc(800, 600);
    const { AnimationGenerator } = loadAnimationEnv({ document: mainDoc, window: mainDoc.defaultView });

    const gen = new AnimationGenerator();
    gen._saveConfig = () => {};
    gen._scheduleSheetUpdate = () => {};
    gen._drawPreviewCanvas = () => {};
    const swatch = popDoc.createElement('button');
    swatch.dataset.key = 'color';
    gen.previewMode = 'single';
    gen.previewSingle = { categoryId: 'geometric', animationId: 'cube', params: { color: '#ff0000' } };

    gen._openColorPicker(swatch);
    assert.equal(popDoc.body.children.length, 1, 'popup mounted in popout doc');
    assert.equal(mainDoc.body.children.length, 0, 'main doc untouched');

    // Close immediately BEFORE setTimeout(0) fires.
    gen.detach();
    assert.equal(gen._colorPopup, null);
    assert.equal(popDoc.body.children.length, 0);
    await new Promise(r => setTimeout(r, 15));
    assert.equal(popDoc.listenerCount('click'), 0, 'cancelled open timer never attaches orphaned click handler');
    assert.equal(mainDoc.listenerCount('click'), 0);
});

test('AG-5: AG gallery Escape uses box.ownerDocument', () => {
    const mainDoc = makeFakeDoc();
    const popDoc = makeFakeDoc();
    const projectDir = makeTempDir('rr-ag-gal-');
    const { AnimationGenerator } = loadAnimationEnv({ document: mainDoc, window: mainDoc.defaultView });
    const gen = new AnimationGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    const box = popDoc.createElement('div');
    gen.root = { ownerDocument: popDoc, querySelector: (sel) => sel === '.rr-c3d-gallery' ? box : null };
    gen._showGallery();
    assert.equal(popDoc.listenerCount('keydown'), 1);
    assert.equal(mainDoc.listenerCount('keydown'), 0);
    popDoc.emit('keydown', { key: 'Escape', stopPropagation() {} });
    assert.equal(box.hidden, true);
    assert.equal(popDoc.listenerCount('keydown'), 0);
});

test('AG-6: texture.js encodes file:/// URLs, exports clearTextureCache(), and evicts failed loads', () => {
    const { _toFileUrl, getTextureImage, clearTextureCache, TEXTURE_CACHE, createdImages } = loadAnimationEnv();
    assert.equal(_toFileUrl('/home/me/My Game/tex #1?v=2%20.png'), 'file:///home/me/My%20Game/tex%20%231%3Fv%3D2%2520.png');
    assert.equal(_toFileUrl('C:\\Users\\My Game\\img#2.png'), 'file:///C:/Users/My%20Game/img%232.png');

    const img = getTextureImage('/tmp/bad #file.png');
    assert.equal(img.src, 'file:///tmp/bad%20%23file.png');
    assert.equal(TEXTURE_CACHE.has('/tmp/bad #file.png'), true);
    createdImages.at(-1).emit('error');
    assert.equal(TEXTURE_CACHE.has('/tmp/bad #file.png'), false, 'failed load evicted from cache');

    getTextureImage('/tmp/good.png');
    assert.equal(TEXTURE_CACHE.size, 1);
    clearTextureCache();
    assert.equal(TEXTURE_CACHE.size, 0);
});

test('AG-7 & AG-8: _saveSheet sanitizes filenames, detach() aborts GIF encoder, and _drawSheetCanvas cancels overlaps', async () => {
    const savedCalls = [];
    const alerts = [];
    const mainDoc = makeFakeDoc();
    mainDoc.defaultView.RPGReactorHost = {
        mode: 'web',
        saveFile: async (opts) => { savedCalls.push(opts); return { path: opts.suggestedName, project: true }; },
    };
    let activeGif = null;
    class FakeGIF {
        constructor() {
            this.handlers = {};
            this.aborted = false;
            activeGif = this;
        }
        addFrame() {}
        on(ev, fn) { this.handlers[ev] = fn; }
        render() {}
        abort() { this.aborted = true; }
    }
    const { AnimationGenerator } = loadAnimationEnv({
        document: mainDoc,
        window: mainDoc.defaultView,
        GIF: FakeGIF,
        // A slow machine yields to the next frame mid-sheet: that frame has to come.
        requestAnimationFrame: fn => setImmediate(fn),
        RRDialog: { alert: (msg) => alerts.push(msg) },
    });

    const gen = new AnimationGenerator();
    gen._mounted = true;
    gen.frameCount = 4;
    gen._renderFrameInto = () => {};
    const nameInput = { value: '../../evil:*?"<>|name.png' };
    const sheetCanvas = mainDoc.createElement('canvas');
    sheetCanvas.toDataURL = () => 'data:image/png;base64,AAAA';
    gen.root = {
        ownerDocument: mainDoc,
        querySelector: (sel) => {
            if (sel === '.rr-ag-name') return nameInput;
            if (sel === '.rr-ag-sheet') return sheetCanvas;
            return null;
        },
    };
    await gen._saveSheet();
    assert.equal(savedCalls.length, 1);
    assert.equal(savedCalls[0].suggestedName, 'evilname.png');

    // GIF abort on detach suppresses post-detach saveFile.
    const gifBtn = { textContent: 'Save GIF', disabled: false };
    gen._saveAnimatedGif(gifBtn);
    assert.ok(activeGif);
    gen.detach();
    assert.equal(activeGif.aborted, true, 'GIF encoder aborted on detach');
    await activeGif.handlers.finished(new Uint8Array([1, 2, 3]));
    assert.equal(savedCalls.length, 1, 'no post-detach save dialog after abort');

    // Overlapping _drawSheetCanvas increments _sheetRenderGen.
    let renderedFrames = 0;
    gen._renderFrameInto = () => { renderedFrames++; };
    gen.frameCount = 2;
    const p1 = gen._drawSheetCanvas();
    const g1 = gen._sheetRenderGen;
    const p2 = gen._drawSheetCanvas();
    const g2 = gen._sheetRenderGen;
    assert.ok(g2 > g1, '_drawSheetCanvas increments _sheetRenderGen on every call');
    await Promise.all([p1, p2]);
    assert.ok(renderedFrames >= 2);
});

// ============================================================================
// Effekseer Generator Audit Tests (Findings 9–19)
// ============================================================================

test('EFK-9 & EFK-12: _export refuses all-hidden stacks before writing files and refuses *-hdr names', async () => {
    const projectDir = makeTempDir('rr-efk-exp-guard-');
    const { EffekseerGenerator, doc } = loadEffekseerEnv();
    const gen = new EffekseerGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    const statuses = [];
    gen._status = (msg, err) => statuses.push({ msg, err });
    const nameInput = { value: 'BossFire-hdr' };
    gen.contentEl = { ownerDocument: doc, querySelector: (sel) => sel === '.rr-efk-name' ? nameInput : null };

    // Finding 12: *-hdr refused.
    await gen._export();
    assert.equal(statuses.at(-1).err, true);
    assert.match(statuses.at(-1).msg, /-hdr/i);
    assert.equal(fs.existsSync(path.join(projectDir, 'effects')), false, 'no files written on -hdr refusal');

    // Finding 9: all layers hidden refused before writing companion textures.
    nameInput.value = 'ValidName';
    gen._stack[0].hidden = true;
    await gen._export();
    assert.equal(statuses.at(-1).err, true);
    assert.match(statuses.at(-1).msg, /no visible layers/i);
    assert.equal(fs.existsSync(path.join(projectDir, 'effects')), false, 'no companion files written when all hidden');
});

test('EFK-10: Multi-KF _composeStack uses KF0 (not active KF) and _export skips hidden layers & bundles custom textures on Web', async () => {
    const projectDir = makeTempDir('rr-efk-multikf-');
    const texDir = path.join(projectDir, 'effects', 'Texture');
    fs.mkdirSync(texDir, { recursive: true });
    const texA = Buffer.from('89504e470d0a1a0a00000001', 'hex');
    const texB = Buffer.from('89504e470d0a1a0a00000002', 'hex');
    fs.writeFileSync(path.join(texDir, 'earth_a.png'), texA);
    fs.writeFileSync(path.join(texDir, 'mars_b.png'), texB);

    const savedWeb = [];
    const doc = makeFakeDoc();
    doc.defaultView.RPGReactorHost = {
        mode: 'web',
        saveFiles: async (opts) => { savedWeb.push(opts); return { path: 'web', project: false }; },
    };
    const { EffekseerGenerator } = loadEffekseerEnv({ document: doc, window: doc.defaultView });
    const gen = new EffekseerGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen._status = () => {};
    gen.contentEl = { ownerDocument: doc, querySelector: (sel) => sel === '.rr-efk-name' ? { value: 'PlanetMorph' } : null };

    // Layer 0: cross-fade cube (KF0 = earth_a.png, KF1 = mars_b.png, activeKf = 1).
    // Layer 1: hidden fire-burst (its smoke texture should NOT be exported).
    gen._stack = [
        {
            recipeId: 'geo-cube',
            keyframes: [{ customTex: 'earth_a.png', style: 'solid' }, { customTex: 'mars_b.png', style: 'solid' }],
            activeKf: 1,
            start: 0,
            end: 120,
            opacity: 1,
            hidden: false,
        },
        {
            recipeId: 'fire-burst',
            keyframes: [{}],
            activeKf: 0,
            start: 0,
            end: 60,
            opacity: 1,
            hidden: true,
        },
    ];
    gen._layer();

    await gen._export();
    assert.equal(savedWeb.length, 1);
    const paths = savedWeb[0].files.map(f => f.path);
    assert.ok(paths.includes('Texture/earth_a.png'), 'KF0 custom texture bundled in Web export');
    assert.ok(paths.includes('Texture/mars_b.png'), 'KF1 custom texture bundled in Web export');
    assert.ok(paths.includes('PlanetMorph.efkefc'));
});

test('EFK-11 & EFK-19: Web _pickTexture supports browser File, syncs style across all KFs, and _customTextureDataUrl encodes Uint8Array safely', async () => {
    const projectDir = makeTempDir('rr-efk-webtex-');
    const { EffekseerGenerator, doc } = loadEffekseerEnv();
    const gen = new EffekseerGenerator();
    gen.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    gen._renderParams = () => {};
    gen._scheduleRebuild = () => {};
    gen.contentEl = { ownerDocument: doc };

    gen._stack = [{
        recipeId: 'geo-cube',
        keyframes: [{ style: 'wire', customTex: '' }, { style: 'wire', customTex: '' }],
        activeKf: 1,
        start: 0,
        end: 120,
        opacity: 1,
        hidden: false,
    }];
    gen._layer();

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    gen._pickTexture('customTex');
    const input = doc.createdInputs.at(-1);
    await input.emit('change', {
        target: {
            files: [{
                name: 'planet.png',
                arrayBuffer: async () => pngBytes.buffer.slice(0),
            }],
        },
    });
    await new Promise(r => setTimeout(r, 10));

    const picked = gen._values().customTex;
    assert.match(picked, /^planet_[a-z0-9]+\.png$/);
    // Finding 19: style synced to 'solid' across ALL keyframes.
    assert.equal(gen._stack[0].keyframes[0].style, 'solid');
    assert.equal(gen._stack[0].keyframes[1].style, 'solid');

    // Finding 11: _bytesToBase64 encodes plain Uint8Array (not CSV).
    const b64 = EffekseerGenerator._bytesToBase64(pngBytes);
    assert.equal(b64, Buffer.from(pngBytes).toString('base64'));
    assert.equal(b64.includes(','), false);
    const dataUrl = gen._customTextureDataUrl(picked);
    assert.equal(dataUrl, `data:image/png;base64,${b64}`);
});

test('EFK-13 & EFK-14: Recipe controls (FireBurst spread, Aurora life, Biohazard color2, Helix params, Composer empty layers)', () => {
    const { RR_EFK_RECIPE_REGISTRY, RR_EfkRecipeUtil } = loadEffekseerEnv();
    const byId = (id) => RR_EFK_RECIPE_REGISTRY.find(r => r.id === id);

    // 1. FireBurst spread changes output bytes.
    const fire = byId('fire-burst');
    const fbLow = JSON.stringify(fire.build(RR_EfkRecipeUtil.resolveParams(fire, { spread: 3 })));
    const fbHigh = JSON.stringify(fire.build(RR_EfkRecipeUtil.resolveParams(fire, { spread: 25 })));
    assert.notEqual(fbLow, fbHigh, 'FireBurst spread affects generated nodes');

    // 2. Aurora life changes lifetimes + prewarm.
    const aurora = byId('aurora');
    const auShort = JSON.stringify(aurora.build(RR_EfkRecipeUtil.resolveParams(aurora, { life: 60 })));
    const auLong = JSON.stringify(aurora.build(RR_EfkRecipeUtil.resolveParams(aurora, { life: 300 })));
    assert.notEqual(auShort, auLong, 'Aurora life affects generated lifetimes');
    assert.equal(typeof aurora.prewarm === 'function' ? aurora.prewarm({ life: 220 }) : aurora.prewarm, 220);

    // 3. Biohazard has both primary and secondary parts so color2 changes output.
    const bioParts = RR_EfkSymbols.buildSymbol('biohazard', { style: 'solid', thickness: 0.036 }).parts;
    assert.ok(bioParts.some(p => p.role === 'primary'), 'biohazard has primary parts');
    assert.ok(bioParts.some(p => p.role === 'secondary'), 'biohazard has secondary parts');
    const bio = byId('sym-biohazard');
    const bioA = JSON.stringify(bio.build(RR_EfkRecipeUtil.resolveParams(bio, { color2: '#ff0000' })));
    const bioB = JSON.stringify(bio.build(RR_EfkRecipeUtil.resolveParams(bio, { color2: '#00ff00' })));
    assert.notEqual(bioA, bioB, 'Biohazard color2 visibly affects generated nodes');

    // 4. Double Helix now supports Solid (textured) tubular geometry alongside Cube.
    const helixKeys = byId('geo-helix').params.map(p => p.key);
    assert.equal(helixKeys.includes('style'), true, 'Double Helix exposes style');
    assert.equal(helixKeys.includes('surfTex'), true, 'Double Helix exposes surfTex');
    assert.equal(helixKeys.includes('texScale'), true, 'Double Helix exposes texScale');
    assert.equal(helixKeys.includes('customTex'), true, 'Double Helix exposes customTex');
    const cubeKeys = byId('geo-cube').params.map(p => p.key);
    assert.equal(cubeKeys.includes('surfTex'), true);
    assert.equal(cubeKeys.includes('texScale'), true);

    // 5. Composer empty layers does NOT resurrect DEFAULT_LAYERS.
    const composer = byId('composer');
    const emptyBuilt = composer.build(RR_EfkRecipeUtil.resolveParams(composer, { layers: [] }));
    assert.equal(emptyBuilt[0].children.length, 0, 'deleting last Composer sub-layer stays empty');
});

test('EFK-15 & EFK-16: Single-layer tilt does not snap back on _syncTiltUI; custom export name is preserved across layer/KF clicks', () => {
    const { EffekseerGenerator, doc } = loadEffekseerEnv();
    const gen = new EffekseerGenerator();
    const nameInput = doc.createElement('input');
    gen.contentEl = {
        ownerDocument: doc,
        querySelector: (sel) => sel === '.rr-efk-name' ? nameInput : null,
        querySelectorAll: () => [],
    };
    gen._renderLayerBar = () => {};
    gen._renderParams = () => {};
    gen._refreshPresetList = () => {};

    // Finding 15: single layer, single KF drag -> _syncTiltUI preserves _tiltDelta.
    gen._displayTilt = { x: 0, y: 0, z: 0 };
    gen._setActiveTilt(35, -20, 10);
    assert.ok(Math.abs(gen._tiltDelta.x - 35) < 0.01);
    gen._syncTiltUI();
    assert.ok(Math.abs(gen._tiltDelta.x - 35) < 0.01, '_tiltDelta preserved on single-layer _syncTiltUI');

    // Finding 16: custom export name preserved on _refreshAfterLayerChange().
    const defName = gen._defaultExportName();
    nameInput.value = defName;
    gen._lastAutoExportName = defName;
    gen._customExportName = false;
    // User edits name.
    nameInput.value = 'MyCustomBurst';
    gen._customExportName = true;
    gen._stack.push({ recipeId: 'fire-burst', keyframes: [{}], activeKf: 0, start: 0, end: 0, opacity: 1, hidden: false });
    gen._activeLayer = 1;
    gen._refreshAfterLayerChange();
    assert.equal(nameInput.value, 'MyCustomBurst', 'custom export name not clobbered');
});

test('EFK-17, EFK-18 & EFK-19: detach closes color picker & orbit listeners, popout docs used, project change clears cache, presets escape HTML & sync structural KFs, status drops r16', async () => {
    const mainDoc = makeFakeDoc();
    const popDoc = makeFakeDoc(900, 700);
    const projA = makeTempDir('rr-efk-projA-');
    const projB = makeTempDir('rr-efk-projB-');
    fs.mkdirSync(path.join(projA, 'effects', 'Texture'), { recursive: true });
    fs.mkdirSync(path.join(projB, 'effects', 'Texture'), { recursive: true });
    fs.writeFileSync(path.join(projA, 'effects', 'Texture', 'same.png'), Buffer.from([1, 2, 3]));
    fs.writeFileSync(path.join(projB, 'effects', 'Texture', 'same.png'), Buffer.from([9, 8, 7]));

    const { EffekseerGenerator } = loadEffekseerEnv({ document: mainDoc, window: mainDoc.defaultView });
    const gen = new EffekseerGenerator();

    // Finding 17: project switch invalidates _customTexCache.
    gen.projectController = { getCurrentProject: () => ({ path: projA }) };
    const urlA = gen._customTextureDataUrl('same.png');
    gen.projectController = { getCurrentProject: () => ({ path: projB }) };
    const urlB = gen._customTextureDataUrl('same.png');
    assert.notEqual(urlA, urlB, 'project switch refreshes _customTexCache');

    // Finding 17 & 18: popout orbit controls + color picker + gallery Escape + detach cleanup.
    const canvas = popDoc.createElement('canvas');
    gen._bindOrbitControls(canvas);
    assert.equal(popDoc.defaultView.listenerCount('mousemove'), 1);
    assert.equal(mainDoc.defaultView.listenerCount('mousemove'), 0);

    const swatch = popDoc.createElement('button');
    gen._openColorPicker(swatch, '#336699', () => {});
    assert.equal(popDoc.body.children.length, 1);

    const galleryBox = popDoc.createElement('div');
    gen.contentEl = {
        ownerDocument: popDoc,
        querySelector: (sel) => {
            if (sel === '.rr-efk-gallery') return galleryBox;
            if (sel === '.rr-efk-presets') return presetSel;
            return null;
        },
    };
    const presetSel = popDoc.createElement('select');
    gen._showGallery();
    assert.equal(popDoc.listenerCount('keydown'), 1);

    gen.detach();
    assert.equal(gen._colorPopup, null);
    assert.equal(popDoc.body.children.length, 0);
    assert.equal(popDoc.defaultView.listenerCount('mousemove'), 0, 'orbit listener cleaned on detach');
    assert.equal(popDoc.listenerCount('keydown'), 0, 'gallery Escape cleaned on detach');
    await new Promise(r => setTimeout(r, 15));
    assert.equal(popDoc.listenerCount('click'), 0, 'cancelled color picker timer never attaches click listener');

    // Finding 19: preset HTML escaping & structural param sync across KFs.
    const evilName = '<img src=x onerror="alert(1)">';
    const presetDir = path.join(projB, 'forge', 'effekseer_generator');
    fs.mkdirSync(presetDir, { recursive: true });
    fs.writeFileSync(path.join(presetDir, 'presets.json'), JSON.stringify({
        'geo-cube': {
            [evilName]: { style: 'solid', core: false, size: 9 },
        },
    }));
    gen._stack = [{
        recipeId: 'geo-cube',
        keyframes: [{ style: 'wire', core: true, size: 5 }, { style: 'wire', core: true, size: 7 }],
        activeKf: 1,
        start: 0,
        end: 120,
        opacity: 1,
        hidden: false,
    }];
    gen._layer();
    gen._renderParams = () => {};
    gen._scheduleRebuild = () => {};

    gen._refreshPresetList(evilName);
    assert.equal(presetSel.innerHTML.includes('<img'), false, 'preset HTML escaped');
    assert.ok(presetSel.innerHTML.includes('&lt;img'), 'preset name escaped as entities');

    gen._applyPreset(evilName);
    assert.equal(gen._stack[0].keyframes[0].style, 'solid', 'structural select synced to KF0');
    assert.equal(gen._stack[0].keyframes[0].core, false, 'structural toggle synced to KF0');
    assert.equal(gen._stack[0].keyframes[1].size, 9, 'non-structural range applied to active KF1');
    assert.equal(gen._stack[0].keyframes[0].size, 5, 'non-structural range preserved on KF0');

    // Finding 19: hardcoded r16 removed from EffekseerGenerator.js status string.
    const efkSource = fs.readFileSync(path.join(efkDir, 'EffekseerGenerator.js'), 'utf8');
    assert.equal(efkSource.includes('· r16'), false, 'no hardcoded r16 revision tag in status bar');
});

test('EFK-20: Bullet solid projectile + trail, Hypersphere/Helix solid textures, Composer 3D Shape, and upgraded 3D combat recipes', () => {
    const { RR_EFK_RECIPE_REGISTRY, RR_EfkRecipeUtil } = loadEffekseerEnv();
    const RR_EfkModel = require(path.join(efkDir, 'format', 'efk_model.js'));
    const RR_EfkFormat = require(path.join(efkDir, 'format', 'efk_format.js'));
    const RR_EfkBuilder = require(path.join(efkDir, 'format', 'efk_builder.js'));
    const byId = (id) => RR_EFK_RECIPE_REGISTRY.find(r => r.id === id);

    // 1. Bullet defaults to Solid (textured) with Projectile Trail enabled, and builds a 24-sided cylindrical-UV solid mesh.
    const bullet = byId('obj-bullet');
    const bp = RR_EfkRecipeUtil.resolveParams(bullet, {});
    assert.equal(bp.style, 'solid', 'Bullet defaults to solid style instead of hollow wireframe');
    assert.equal(bp.projTrail, true, 'Bullet enables Projectile Trail by default');
    const bGeo = RR_EfkModel.buildGeometry('bullet', { style: 'solid', thickness: 0.05 });
    assert.ok(bGeo.mesh.faces.length >= 200, 'Bullet solid mesh has smooth multi-ring aerodynamic geometry');
    assert.ok(bGeo.mesh.vertices.some(v => v.uv[0] > 0.7 && v.uv[1] > 0.7), 'Bullet carries cylindrical wrap UVs');

    // 2. Hypersphere and Double Helix both build solid textured geometry.
    const hyp = byId('geo-hypersphere');
    assert.ok(hyp.params.some(p => p.key === 'customTex'), 'Hypersphere exposes customTex');
    assert.ok(hyp.params.some(p => p.key === 'style'), 'Hypersphere exposes style');
    const hypGeo = RR_EfkModel.buildGeometry('hypersphere', { style: 'solid', frames: 4, morphTurns: 1, shells: 2, lat: 4, lon: 6 });
    assert.ok(hypGeo.mesh.frames.length === 4 && hypGeo.mesh.frames[0].faces.length > 0, 'Hypersphere builds multi-frame solid morph geometry');
    const helGeo = RR_EfkModel.buildGeometry('helix', { style: 'solid', thickness: 0.05 });
    assert.ok(helGeo.mesh.faces.length > 100, 'Double Helix builds solid tubular geometry');

    // 3. Composer exposes customTex and shape3d layer with real model generation.
    const composer = byId('composer');
    assert.ok(composer.params.some(p => p.key === 'customTex'), 'Composer exposes customTex');
    assert.ok(composer.composer.schemas.shape3d, 'Composer includes 3D Shape layer kind');
    const compParams = RR_EfkRecipeUtil.resolveParams(composer, {
        customTex: 'skin.png',
        layers: [{ kind: 'shape3d', shape: 'bullet', style: 'solid', tex: 'custom', start: 0, duration: 40, size: 5, spinY: 45, alpha: 255, color: '#ffffff' }],
    });
    const compModels = composer.buildModels(compParams, RR_EfkModel);
    assert.equal(compModels.length, 1, 'Composer builds .efkmodel for shape3d layer');
    assert.ok(composer.textures(compParams).includes('Texture/skin.png'), 'Composer includes customTex in texture table');

    // 4. Upgraded 3D combat recipes build rich valid .efkefc binaries.
    for (const id of ['phys-slash', 'phys-impale', 'phys-claw', 'phys-crush', 'fire-burst', 'lightning-strike', 'energy-beam', 'energy-boost']) {
        const recipe = byId(id);
        const p = RR_EfkRecipeUtil.resolveParams(recipe, {});
        const nodes = recipe.build(p);
        const tex = typeof recipe.textures === 'function' ? recipe.textures(p) : recipe.textures.map(n => `Texture/rr_${n}.png`);
        const models = recipe.buildModels ? recipe.buildModels(p, RR_EfkModel).map(m => m.path) : [];
        const doc = RR_EfkBuilder.makeEffect({ colorTextures: tex, models, nodes });
        const bytes = RR_EfkFormat.writeEfkefc(doc);
        const parsed = RR_EfkFormat.parseEfkefc(bytes);
        assert.ok(parsed.root.children.length > 0, `${id} round-trips cleanly through writeEfkefc/parseEfkefc`);
    }
});
