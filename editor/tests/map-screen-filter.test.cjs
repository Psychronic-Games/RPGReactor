'use strict';
// Screen Layers > Screen Filter: the setting on the map (MapNNN.json > screenFilter),
// the Screen Layers session/panel controls that write it, the filter the game lays over
// the map's picture (runtime/reactor_screen_fx.js), and Direct WebGPU compositing fallback.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const runtime = read('runtime/reactor_screen_fx.js');
const section = runtime.slice(runtime.indexOf('// Map screen filters (Screen Layers > Screen Filter)'));
const html = read('editor/index.html');
const spritesSrc = read('runtime/reactor_sprites.js');
const i18nSrc = read('editor/src/I18nManager.js');
const RRMapImageLayers = require('../src/MapImageLayersEditor.js');

function game() {
    class Filter { constructor(options) { this.resources = { rrScreen: { uniforms: {} } }; this.options = options; } destroy() { this.destroyed = true; } }
    class Bitmap { constructor(w, h) { this.width = w; this.height = h; this.drawn = []; } clear() { this.drawn = []; } drawCircle() {} drawText(text) { this.drawn.push(text); } destroy() { this.destroyed = true; } }
    class Sprite { constructor(bitmap) { this.bitmap = bitmap; } destroy() { this.destroyed = true; } }
    function Spriteset_Map() { this.filters = ['colour']; this.children = []; }
    Spriteset_Map.prototype = { update() {}, destroy() { this.gone = true; }, addChild(c) { this.children.push(c); }, removeChild(c) { this.children.splice(this.children.indexOf(c), 1); } };
    const context = { PIXI: { Filter, GlProgram: { from: o => o }, defaultFilterVert: 'vert' }, Bitmap, Sprite, Spriteset_Map, Graphics: { width: 816, height: 624 },
        $dataMap: {}, $gameMap: { mapId: () => 4 }, console, Float32Array };
    vm.createContext(context);
    vm.runInContext(section, context);
    return context;
}

test('a map without a screen filter gets no filter', () => {
    const g = game(), set = new g.Spriteset_Map();
    for (const setting of [undefined, null, {}, { type: 'nothing' }, { type: 'constructor' }, { type: 'crt', strength: 0 }]) {
        g.$dataMap.screenFilter = setting; set.update();
        assert.deepEqual([...set.filters], ['colour'], JSON.stringify(setting));
        assert.equal(set.children.length, 0);
    }
});

test('the filter runs before the colour filter, follows the map and leaves with the spriteset', () => {
    const g = game(), set = new g.Spriteset_Map();
    g.$dataMap = { screenFilter: { type: 'crt', strength: 50 } };
    set.update();
    const crt = set.filters[0];
    assert.equal(set.filters.length, 2);
    assert.equal(set.filters[1], 'colour', 'a fade covers the filter\'s own noise');
    const time = crt.resources.rrScreen.uniforms.uTime;
    set.update();
    assert.equal(set.filters[0], crt, 'made once, not each frame');
    assert.ok(crt.resources.rrScreen.uniforms.uTime > time);
    g.$dataMap = { screenFilter: { type: 'cctv', strength: 100, camera: true } };
    set.update();
    assert.ok(crt.destroyed);
    assert.equal(set.filters.length, 2);
    assert.equal(set.children.length, 1);
    assert.ok(set.children[0].bitmap.drawn.includes('REC') && set.children[0].bitmap.drawn.includes('CAM 04'));
    const camera = set.children[0], bitmap = camera.bitmap;
    set.destroy();
    assert.ok(set.gone && camera.destroyed && bitmap.destroyed);
    assert.deepEqual([...set.filters], ['colour']);
});

test('strength runs from an unchanged picture to the full look', () => {
    const { ReactorScreenFilter: F } = game();
    for (const type of Object.keys(F.TYPES)) {
        const none = F.uniforms(type, 0);
        assert.deepEqual([...none.uShape, ...none.uLook], [0, 0, 0, 0, 0, 0, 0, 0], type);
        assert.deepEqual([...none.uColour], [0, 1, 1, 0], type);
        assert.deepEqual([...none.uTint].slice(0, 3), [1, 1, 1], type);
        assert.deepEqual([...none.uFx, ...none.uFx2], [0, 0, 0, 0, 0, 0, 0, 0], type);
        assert.notDeepEqual(F.uniforms(type, 100), none, type);
    }
    assert.equal(F.normalize({ type: 'crt' }).strength, 100);
    assert.equal(F.normalize({ type: 'crt', strength: 900 }).strength, 100);
    assert.equal(F.normalize({ type: 'crt', strength: 'x' }).strength, 100);
});

test('Screen Layers offers every look the game has in alphabetical order, and Map Properties no longer carries the form', () => {
    const offered = RRMapImageLayers.SCREEN_FILTERS.map(f => f.value);
    const runtimeKeys = Object.keys(game().ReactorScreenFilter.TYPES);
    assert.deepEqual(offered.slice().sort(), runtimeKeys.slice().sort(), 'editor offers every runtime filter');
    const choices = RRMapImageLayers.screenFilterChoices();
    const labels = choices.map(c => c.label);
    const sorted = labels.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    assert.deepEqual(labels, sorted, 'dropdown choices are sorted alphabetically by label');
    assert.equal(html.includes('id="map-screen-filter-select"'), false, 'Screen Filter moved out of Map Properties');
    assert.match(i18nSrc, /RR_I18N_STRINGS\["en"\], \{"menu\.imageLayers": "Screen Layers"/, 'tool renamed to Screen Layers');
});

test('Screen Layers session writes, drags, undoes, redoes and clears screenFilter', () => {
    const session = new RRMapImageLayers.Session();
    const map = {};
    session.bind(map);

    assert.equal(session.setScreenFilter(null), false, 'clearing when empty is a no-op');
    assert.deepEqual(map, {});

    assert.equal(session.setScreenFilter({ type: 'cctv', strength: 100, camera: true }), true);
    assert.deepEqual(map.screenFilter, { type: 'cctv', strength: 100, camera: true });
    assert.equal(session.undoStack.length, 1);

    // Dragging strength coalesces into one undo step
    assert.equal(session.setScreenFilter({ type: 'cctv', strength: 75, camera: true }, 'screenFilter-strength'), true);
    assert.equal(session.setScreenFilter({ type: 'cctv', strength: 40, camera: true }, 'screenFilter-strength'), true);
    session.endGesture('screenFilter-strength');
    assert.deepEqual(map.screenFilter, { type: 'cctv', strength: 40, camera: true });
    assert.equal(session.undoStack.length, 2, 'drag is one step');

    // Undo and redo restore prior filter cleanly
    session.undo();
    assert.deepEqual(map.screenFilter, { type: 'cctv', strength: 100, camera: true });
    session.undo();
    assert.equal('screenFilter' in map, false);
    session.redo();
    assert.deepEqual(map.screenFilter, { type: 'cctv', strength: 100, camera: true });

    // Clearing removes screenFilter from map
    assert.equal(session.setScreenFilter(null), true);
    assert.equal('screenFilter' in map, false);
});

test('a look this editor does not know survives binding untouched', () => {
    const session = new RRMapImageLayers.Session();
    const map = { screenFilter: { type: 'unknownFutureFilter', depth: 3 } };
    session.bind(map);
    assert.equal(RRMapImageLayers.isKnownScreenFilter(session.screenFilter().type), false);
    assert.deepEqual(map, { screenFilter: { type: 'unknownFutureFilter', depth: 3 } });
});

test('WebGPU 3D maps disable Direct WebGPU while a screenFilter is active and re-sync on seamless crossing', () => {
    assert.match(spritesSrc, /const directWebGPU = webgpu && modelsInWorld && !wantsLights && !wantsScreenFilter;/);
    const g = game(), set = new g.Spriteset_Map();
    let rebuilt = 0;
    const viewport = { isWebGPU: () => true };
    set._reactor3d = { viewport, scene: {} };
    set._reactor3dBelow = { directWebGPU: true };
    set.createReactor3DSprite = () => {
        rebuilt++;
        set._reactor3dBelow.directWebGPU = !(g.$dataMap && g.$dataMap.screenFilter && g.$dataMap.screenFilter.type);
    };
    g.$dataMap = { screenFilter: { type: 'crt', strength: 80 } };
    set.update();
    assert.equal(rebuilt, 1, 'switches off directWebGPU when crossing into filtered map');
    assert.equal(set._reactor3dBelow.directWebGPU, false);
    g.$dataMap = {};
    set.update();
    assert.equal(rebuilt, 2, 'restores directWebGPU when crossing into unfiltered map');
    assert.equal(set._reactor3dBelow.directWebGPU, true);
});

test('editor live preview filter table & uniforms match runtime ReactorScreenFilter identically', () => {
    const { ReactorScreenFilter: F } = game();
    const plain = v => JSON.parse(JSON.stringify(v));
    assert.deepEqual(RRMapImageLayers.SCREEN_FILTER_TYPES, plain(F.TYPES));
    for (const type of Object.keys(F.TYPES)) {
        for (const strength of [0, 45, 100]) {
            assert.deepEqual(RRMapImageLayers.screenFilterUniforms(type, strength), plain(F.uniforms(type, strength)), `${type}@${strength}`);
        }
    }
    const id = RRMapImageLayers.screenFilterColorMatrix(RRMapImageLayers.screenFilterUniforms('crt', 0));
    assert.deepEqual(id, [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
    const nv = RRMapImageLayers.screenFilterColorMatrix(RRMapImageLayers.screenFilterUniforms('nightVision', 100));
    assert.ok(nv[6] > nv[1] && nv[6] > nv[11], 'night vision boosts green luminance channel');
    assert.equal(RRMapImageLayers.screenFilterAnimated({ type: 'crt', strength: 100 }), true);
    assert.equal(RRMapImageLayers.screenFilterAnimated({ type: 'mono', strength: 100 }), false);
    assert.equal(RRMapImageLayers.screenFilterAnimated({ type: 'mono', strength: 100, camera: true }), true);
    // New filter batch coverage: animated vs static + negative/astral color matrix inversion
    for (const k of ['thermal', 'hologram', 'underwater', 'heatHaze', 'horror']) {
        assert.equal(RRMapImageLayers.screenFilterAnimated({ type: k, strength: 100 }), true, `${k} is animated`);
    }
    for (const k of ['gameboy', 'ps1', 'dream', 'astral']) {
        assert.equal(RRMapImageLayers.screenFilterAnimated({ type: k, strength: 100 }), false, `${k} is static`);
    }
    const astralMat = RRMapImageLayers.screenFilterColorMatrix(RRMapImageLayers.screenFilterUniforms('astral', 100));
    assert.ok(astralMat[0] < 0 && astralMat[4] > 0.5, 'astral inverts RGB channels in SVG matrix');
});

test('MapImageLayersManager previews screen filters live in 2D and 3D views and cleans up on hide/close', () => {
    const MapImageLayersManager = require('../src/MapImageLayersManager.js');
    const prevPIXI = global.PIXI, prevDoc = global.document, prevReq = global.requestAnimationFrame, prevCan = global.cancelAnimationFrame, prevRR = global.RRMapImageLayers;
    const makeEl = (tag) => {
        const el = {
            tagName: tag.toUpperCase(), id: '', className: '', style: {}, children: [], attrs: {},
            parentElement: null, clientWidth: 816, clientHeight: 624, width: 0, height: 0,
            setAttribute(k, v) { this.attrs[k] = v; },
            appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
            append(...cs) { for (const c of cs) this.appendChild(c); },
            insertBefore(c, before) {
                c.parentElement = this;
                const idx = this.children.indexOf(before);
                if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c);
                return c;
            },
            removeChild(c) { const idx = this.children.indexOf(c); if (idx >= 0) this.children.splice(idx, 1); c.parentElement = null; },
            remove() { if (this.parentElement) this.parentElement.removeChild(this); },
            get firstChild() { return this.children[0] || null; },
            querySelector(sel) {
                if (sel === '#map-3d-canvas') return this.children.find(c => c.id === 'map-3d-canvas') || null;
                return null;
            },
            getContext() {
                return {
                    clearRect() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, fillRect() {}, fillText() {},
                    rect() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
                    createLinearGradient() { return { addColorStop() {} }; },
                    createRadialGradient() { return { addColorStop() {} }; }
                };
            }
        };
        return el;
    };
    const stage = { filters: null, filterArea: null, children: [], addChild(c) { this.children.push(c); }, removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } };
    let renders = 0;
    const tm = { currentMap: { id: 7, width: 20, height: 15, screenFilter: { type: 'cctv', strength: 80, camera: true } }, app: { stage, screen: { width: 816, height: 624 } }, requestRender() { renders++; } };
    global.RRMapImageLayers = RRMapImageLayers;
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};
    global.document = { hidden: false, createElement: makeEl, createElementNS: (_ns, tag) => makeEl(tag), querySelector: () => null };
    global.PIXI = {
        defaultFilterVert: 'v',
        GlProgram: { from: o => o },
        Filter: class { constructor(opts) { this.resources = { rrScreen: { uniforms: { uTime: 0, uShape: new Float32Array(4), uLook: new Float32Array(4), uColour: new Float32Array(4), uTint: new Float32Array(4), uFx: new Float32Array(4), uFx2: new Float32Array(4) } } }; this.opts = opts; } destroy() { this.destroyed = true; } },
        Texture: { from: c => ({ source: { update() {} }, canvas: c }) },
        Sprite: class { constructor(t) { this.texture = t; } destroy() { this.destroyed = true; } }
    };
    try {
        const mgr = new MapImageLayersManager({ tilemapManager: tm }, null);
        mgr.panel = makeEl('div');
        mgr.session.bind(tm.currentMap);

        // 2D preview
        mgr.syncScreenFilter();
        assert.equal(stage.filters.length, 1, '2D PIXI filter attached to stage');
        assert.equal(stage.children.length, 1, '2D camera HUD sprite added to stage');
        assert.ok(renders > 0);
        const filter = stage.filters[0];

        // Strength update mutates uniforms in place (no filter rebuild)
        mgr.setScreenFilter({ type: 'cctv', strength: 40, camera: true }, 'screenFilter-strength', false);
        assert.equal(stage.filters[0], filter, 'reuses filter instance while dragging');

        // Eye toggle hides preview cleanly
        mgr._screenFilterHidden = true;
        mgr.syncScreenFilter();
        assert.equal(stage.filters, null, '2D filter removed when hidden');
        assert.equal(stage.children.length, 0, '2D camera sprite removed when hidden');
        assert.equal(filter.destroyed, true);

        // 3D preview
        mgr._screenFilterHidden = false;
        const host = makeEl('div'), canvas3d = makeEl('canvas'), input3d = makeEl('div');
        canvas3d.id = 'map-3d-canvas'; input3d.id = 'map-3d-input';
        host.append(canvas3d, input3d);
        mgr.view3DSurface = () => input3d;
        mgr.syncScreenFilter();
        assert.equal(canvas3d.style.filter, 'url(#rr-screen-filter-fx)', '3D canvas gets SVG color matrix filter');
        assert.ok(host.children.some(c => c.className === 'rr-image-layer-filter-overlay'), '3D overlay canvas mounted');
        assert.ok(host.children.some(c => c.id === 'rr-screen-filter-svg'), 'SVG filter defs mounted');

        // Teardown removes 3D filter + overlay cleanly
        mgr._clearScreenFilterPreview();
        assert.equal(canvas3d.style.filter, '', '3D canvas filter cleared');
        assert.equal(host.children.some(c => c.className === 'rr-image-layer-filter-overlay'), false);
        assert.equal(host.children.some(c => c.id === 'rr-screen-filter-svg'), false);
    } finally {
        global.PIXI = prevPIXI; global.document = prevDoc; global.requestAnimationFrame = prevReq; global.cancelAnimationFrame = prevCan; global.RRMapImageLayers = prevRR;
    }
});

test('Screen Filter switch & variable conditions gate runtime rendering and Direct WebGPU switching live', () => {
    const g = game(), set = new g.Spriteset_Map();
    const switches = {}, vars = {};
    g.$gameSwitches = { value: id => !!switches[id] };
    g.$gameVariables = { value: id => Number(vars[id] || 0) };
    let rebuilt = 0;
    set._reactor3d = { viewport: { isWebGPU: () => true }, scene: {} };
    set._reactor3dBelow = { directWebGPU: true };
    set.createReactor3DSprite = () => {
        rebuilt++;
        set._reactor3dBelow.directWebGPU = !set._rrScreenFilter;
    };

    g.$dataMap = {
        screenFilter: { type: 'nightVision', strength: 90, camera: true, switch: 5, when: { variable: 2, op: '>=', value: 3 } }
    };
    set.update();
    assert.deepEqual([...set.filters], ['colour'], 'off while switch & variable fail');
    assert.equal(set.children.length, 0);
    assert.equal(set._reactor3dBelow.directWebGPU, true, 'keeps Direct WebGPU while condition is false');

    switches[5] = true;
    set.update();
    assert.deepEqual([...set.filters], ['colour'], 'still off while variable < 3');

    vars[2] = 3;
    set.update();
    assert.equal(set.filters.length, 2, 'filter turns on when both switch and variable pass');
    assert.equal(set.children.length, 1, 'camera HUD appears when condition passes');
    assert.equal(set._reactor3dBelow.directWebGPU, false, 'switches off Direct WebGPU when filter turns on');
    assert.equal(rebuilt, 1);

    vars[2] = 2;
    set.update();
    assert.deepEqual([...set.filters], ['colour'], 'filter tears down when variable drops below threshold');
    assert.equal(set.children.length, 0);
    assert.equal(set._reactor3dBelow.directWebGPU, true, 'restores Direct WebGPU when condition turns off');
    assert.equal(rebuilt, 2);
});

test('Screen Layers editor normalizes & describes Screen Filter conditions and preserves them across undo/redo', () => {
    const names = RRMapImageLayers.namesFrom({ switches: ['', 'Power Out'], variables: ['', '', 'Alert Level'] });
    const session = new RRMapImageLayers.Session(), map = {};
    session.bind(map);
    session.setScreenFilter({ type: 'cctv', strength: 80, camera: true, switch: 1, when: { variable: 2, op: '>=', value: 4 } });
    assert.deepEqual(map.screenFilter, { type: 'cctv', strength: 80, camera: true, switch: 1, when: { variable: 2, op: '>=', value: 4 } });
    const plain = s => s.replace(/[\u2066-\u2069]/g, '');
    assert.deepEqual(RRMapImageLayers.screenFilterConditionWords(map.screenFilter, names).map(plain), [
        'While Power Out is ON',
        'While Alert Level is at least 4'
    ]);
    session.undo();
    assert.equal('screenFilter' in map, false);
    session.redo();
    assert.deepEqual(map.screenFilter.when, { variable: 2, op: '>=', value: 4 });
});

test('Screen Filter layers stack in order in runtime and split post-filter Above Characters image layers cleanly', () => {
    const g = game(), set = new g.Spriteset_Map();
    const switches = {}, vars = {};
    g.$gameSwitches = { value: id => !!switches[id] };
    g.$gameVariables = { value: id => Number(vars[id] || 0) };
    set._baseSprite = { filters: null, children: [], addChild(c) { this.children.push(c); }, removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } };
    set.children = [set._baseSprite];
    set.getChildIndex = c => set.children.indexOf(c);
    set.addChildAt = (c, i) => set.children.splice(i, 0, c);

    // Two stacked Screen Filters (crt below, vhs above gated by switch 1)
    g.$dataMap = {
        rrImageLayers: [
            { name: 'Fog', layer: 'over', fit: 'repeat' },
            { kind: 'filter', filter: 'crt', strength: 80 },
            { kind: 'filter', filter: 'vhs', strength: 60, switch: 1, camera: true }
        ]
    };
    set.update();
    assert.equal(set.filters.length, 2, 'only active crt filter + colour filter on spriteset');
    assert.equal(set._baseSprite.filters, null, 'no image layer above filter -> mounts on spriteset');
    assert.equal(set._rrScreenFilters.length, 1);

    // Enable switch 1: both filters stack bottom-to-top and camera HUD appears
    switches[1] = true;
    set.update();
    assert.equal(set._rrScreenFilters.length, 2, 'both crt and vhs active');
    assert.equal(set.filters.length, 3, 'crt, vhs, colour on spriteset');
    assert.equal(set.filters[0], set._rrScreenFilters[0]);
    assert.equal(set.filters[1], set._rrScreenFilters[1]);
    assert.equal(set.filters[2], 'colour');
    assert.ok(set._rrCameraSprite, 'camera HUD shown when any active filter has camera: true');

    // Add an Above Characters overlay image layer ABOVE both filters -> filters move to _baseSprite so top image stays crisp
    g.$dataMap.rrImageLayers.push({ name: 'HUDFrame', layer: 'over', fit: 'fill' });
    set.update();
    assert.deepEqual([...set.filters], ['colour'], 'spriteset keeps only colour filter');
    assert.equal(set._baseSprite.filters.length, 2, 'both filters mount on _baseSprite below post-filter image layer');
    assert.equal(g.ReactorScreenFilter.activeTopIndex(g.$dataMap), 2);
    assert.equal(g.ReactorScreenFilter.hasActive(g.$dataMap), true);
});

test('Screen Filter layers reorder with Above Characters image layers, migrate legacy screenFilter on edit with undo, and preview stacked in 2D & 3D', () => {
    const R = require('../../runtime/reactor_image_layers.js');
    const prevR = global.ReactorImageLayers;
    global.ReactorImageLayers = R;
    try {
        // Legacy map.screenFilter surfaces in Session without mutating untouched map, migrates on edit, undoes cleanly
        const legacyMap = { screenFilter: { type: 'crt', strength: 80 } };
        const session = new RRMapImageLayers.Session();
        session.bind(legacyMap);
        assert.equal(session.layers().length, 1);
        assert.equal(RRMapImageLayers.isFilter(session.layers()[0]), true);
        assert.equal('rrImageLayers' in legacyMap, false, 'untouched legacy map is not mutated on bind');
        const legacyId = session.idOf(session.layers()[0]);
        assert.equal(session.change(legacyId, { strength: 50 }), true);
        assert.equal('screenFilter' in legacyMap, false, 'legacy property removed on first edit');
        assert.deepEqual(legacyMap.rrImageLayers, [{ kind: 'filter', filter: 'crt', layer: 'over', strength: 50 }]);
        session.undo();
        assert.equal('rrImageLayers' in legacyMap, false);
        assert.deepEqual(legacyMap.screenFilter, { type: 'crt', strength: 80 });

        // Reordering a Screen Filter layer past an Above Characters image layer and another Screen Filter
        const map = {
            rrImageLayers: [
                { name: 'Fog', layer: 'over', fit: 'repeat' },
                { kind: 'filter', filter: 'crt' },
                { name: 'Frame', layer: 'over', fit: 'fill' },
                { kind: 'filter', filter: 'sepia', strength: 50 }
            ]
        };
        session.bind(map);
        const listed = RRMapImageLayers.order(session.layers());
        assert.deepEqual(listed, [3, 2, 1, 0], 'top-to-bottom order mixes over image layers and filter layers');
        const crtId = session.idOf(map.rrImageLayers[1]);
        assert.equal(session.canMove(crtId, -1), true, 'filter can move up past Frame');
        assert.equal(session.canMove(crtId, 1), true, 'filter can move down past Fog');
        assert.equal(session.move(crtId, -1), true);
        assert.deepEqual(map.rrImageLayers.map(l => l.filter || l.name), ['Fog', 'Frame', 'crt', 'sepia']);
    } finally {
        global.ReactorImageLayers = prevR;
    }

    // Stacked 2D & 3D live preview with per-layer ordering in 3D view
    const MapImageLayersManager = require('../src/MapImageLayersManager.js');
    const prevPIXI = global.PIXI, prevDoc = global.document, prevReq = global.requestAnimationFrame, prevCan = global.cancelAnimationFrame, prevRR = global.RRMapImageLayers;
    const makeEl = (tag) => ({
        tagName: tag.toUpperCase(), id: '', className: '', style: {}, children: [], attrs: {},
        parentElement: null, clientWidth: 816, clientHeight: 624, width: 0, height: 0,
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
        append(...cs) { for (const c of cs) this.appendChild(c); },
        insertBefore(c, before) {
            c.parentElement = this;
            const idx = this.children.indexOf(before);
            if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c);
            return c;
        },
        removeChild(c) { const idx = this.children.indexOf(c); if (idx >= 0) this.children.splice(idx, 1); c.parentElement = null; },
        remove() { if (this.parentElement) this.parentElement.removeChild(this); },
        get firstChild() { return this.children[0] || null; },
        querySelector(sel) {
            if (sel === '#map-3d-canvas') return this.children.find(c => c.id === 'map-3d-canvas') || null;
            return null;
        },
        getContext() {
            return {
                clearRect() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, fillRect() {}, fillText() {},
                rect() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
                createLinearGradient() { return { addColorStop() {} }; },
                createRadialGradient() { return { addColorStop() {} }; }
            };
        }
    });
    const stage = { filters: null, filterArea: null, children: [], addChild(c) { this.children.push(c); }, removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } };
    const stackedMap = {
        id: 9, width: 20, height: 15,
        rrImageLayers: [
            { name: 'Fog', layer: 'over', fit: 'repeat' },
            { kind: 'filter', filter: 'crt', strength: 90 },
            { name: 'Mid', layer: 'over', fit: 'fill' },
            { kind: 'filter', filter: 'sepia', strength: 70 },
            { name: 'TopHUD', layer: 'over', fit: 'fill' }
        ]
    };
    const tm = { currentMap: stackedMap, app: { stage, screen: { width: 816, height: 624 } }, requestRender() {} };
    global.RRMapImageLayers = RRMapImageLayers;
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};
    global.document = { hidden: false, createElement: makeEl, createElementNS: (_ns, tag) => makeEl(tag), querySelector: () => null };
    global.PIXI = {
        defaultFilterVert: 'v',
        GlProgram: { from: o => o },
        Filter: class { constructor(opts) { this.resources = { rrScreen: { uniforms: { uTime: 0, uShape: new Float32Array(4), uLook: new Float32Array(4), uColour: new Float32Array(4), uTint: new Float32Array(4), uFx: new Float32Array(4), uFx2: new Float32Array(4) } } }; this.opts = opts; } destroy() { this.destroyed = true; } },
        Texture: { from: c => ({ source: { update() {} }, canvas: c }) },
        Sprite: class { constructor(t) { this.texture = t; } destroy() { this.destroyed = true; } }
    };
    try {
        const mgr = new MapImageLayersManager({ tilemapManager: tm }, null);
        mgr.panel = makeEl('div');
        mgr.session.bind(stackedMap);

        // 2D preview stacks 2 PIXI filters
        mgr.syncScreenFilter();
        assert.equal(stage.filters.length, 2, '2D preview stacks both filter layers');

        // 3D preview chains SVG filters per layer depth and lifts TopHUD above the filter overlay
        const host = makeEl('div'), canvas3d = makeEl('canvas'), input3d = makeEl('div');
        canvas3d.id = 'map-3d-canvas'; input3d.id = 'map-3d-input';
        const fogEl = makeEl('div'), midEl = makeEl('div'), topEl = makeEl('div');
        host.append(canvas3d, fogEl, midEl, topEl, input3d);
        mgr._screen = [
            { element: fogEl, index: 0 },
            { element: midEl, index: 2 },
            { element: topEl, index: 4 }
        ];
        mgr.view3DSurface = () => input3d;
        mgr.syncScreenFilter();
        assert.equal(canvas3d.style.filter, 'url(#rr-screen-filter-fx-0) url(#rr-screen-filter-fx-1)');
        assert.equal(fogEl.style.filter, 'url(#rr-screen-filter-fx-0) url(#rr-screen-filter-fx-1)');
        assert.equal(fogEl.style.zIndex, '5');
        assert.equal(midEl.style.filter, 'url(#rr-screen-filter-fx-1)');
        assert.equal(midEl.style.zIndex, '5');
        assert.equal(topEl.style.filter, '', 'image layer above all screen filters stays unfiltered');
        assert.equal(topEl.style.zIndex, '7', 'image layer above all screen filters sits above filter overlay');

        mgr._clearScreenFilterPreview();
        assert.equal(topEl.style.zIndex, '');
        assert.equal(canvas3d.style.filter, '');
    } finally {
        global.PIXI = prevPIXI; global.document = prevDoc; global.requestAnimationFrame = prevReq; global.cancelAnimationFrame = prevCan; global.RRMapImageLayers = prevRR;
    }
});

test('Screen Layers uses shared searchable showImagePicker for images & videos, and supports stackable Video Overlay and User Interface layers', () => {
    const R = require('../../runtime/reactor_image_layers.js');
    const MapImageLayersManager = require('../src/MapImageLayersManager.js');
    const prevR = global.ReactorImageLayers, prevRR = global.RRMapImageLayers, prevReactor = global.reactor, prevDoc = global.document;
    global.ReactorImageLayers = R;
    global.RRMapImageLayers = RRMapImageLayers;
    try {
        // 1. Video and UI layer models: defaults omitted in stored form, full round-trip, reordering with Screen Filters
        const vid = RRMapImageLayers.make('video', 'fx/rain.webm');
        assert.deepEqual(vid, { kind: 'video', movie: 'fx/rain.webm', layer: 'over' });
        const ui = RRMapImageLayers.make('ui', 4);
        assert.deepEqual(ui, { kind: 'ui', interfaceId: 4, layer: 'over' });

        const map = {
            rrImageLayers: [
                { kind: 'video', movie: 'fx/rain.webm', layer: 'over', fit: 'cover', blendMode: 1, opacity: 180 },
                { kind: 'filter', filter: 'crt', layer: 'over' },
                { kind: 'ui', interfaceId: 4, layer: 'over', interactive: true, switch: 2 }
            ]
        };
        const session = new RRMapImageLayers.Session();
        session.bind(map);
        assert.deepEqual(RRMapImageLayers.order(session.layers()), [2, 1, 0]);
        const uiId = session.idOf(map.rrImageLayers[2]);
        assert.equal(session.canMove(uiId, 1), true, 'UI layer can move below Screen Filter');
        assert.equal(session.move(uiId, 1), true);
        assert.deepEqual(map.rrImageLayers.map(l => l.kind), ['video', 'ui', 'filter']);
        session.undo();
        assert.deepEqual(map.rrImageLayers.map(l => l.kind), ['video', 'filter', 'ui']);

        const names = RRMapImageLayers.namesFrom({ switches: ['', '', 'Show HUD'], variables: [] }, [{ id: 4, name: 'Cockpit HUD' }]);
        const uiRow = RRMapImageLayers.rowLines(map.rrImageLayers[2], names, true);
        assert.equal(uiRow.title, 'Cockpit HUD');
        assert.equal(uiRow.warning, '', 'UI layers are supported on 3D maps');
        assert.equal(RRMapImageLayers.note3D(map.rrImageLayers[0], true), null, 'Video overlays are supported on 3D maps');

        // 2. Runtime post-filter detection recognizes video & UI layers placed above Screen Filters
        const g = game(), set = new g.Spriteset_Map();
        set._baseSprite = { filters: null, children: [], addChild(c) { this.children.push(c); }, removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); } };
        g.$dataMap = { rrImageLayers: [{ kind: 'filter', filter: 'crt' }, { kind: 'ui', interfaceId: 4, layer: 'over' }] };
        set.update();
        assert.equal(set._baseSprite.filters.length, 1, 'UI layer above filter triggers _baseSprite filter host');
        g.$dataMap = { rrImageLayers: [{ kind: 'filter', filter: 'crt' }, { kind: 'video', movie: 'rain.webm', layer: 'over' }] };
        set.update();
        assert.equal(set._baseSprite.filters.length, 1, 'Video layer above filter triggers _baseSprite filter host');

        // 3. Shared searchable showImagePicker is invoked for both pictures and videos
        const calls = [];
        global.reactor = {
            databaseEditorUI: {
                showImagePicker(title, files, onPick, getUrl, current, opts) {
                    calls.push({ title, files, current, opts, sampleUrl: getUrl(files[0]) });
                    onPick(files[0]);
                }
            }
        };
        const db = { getSystem: () => ({}), getUserInterfaces: () => [{ id: 4, name: 'Cockpit HUD' }] };
        const mgr = new MapImageLayersManager({ tilemapManager: { currentMap: map } }, db);
        mgr.files = () => ['Sky', 'Fog'];
        mgr.urlOf = name => `file:///proj/img/parallaxes/${name}.png`;
        mgr.movieFiles = () => ['fx/rain.webm', 'intro.mp4'];
        mgr.movieUrlOf = name => `file:///proj/movies/${name}`;
        let pickedPic = '', pickedVid = '';
        mgr._choosePicture(null, 'Fog', true, name => { pickedPic = name; });
        mgr._chooseMovie(null, 'intro.mp4', name => { pickedVid = name; });
        assert.equal(pickedPic, 'Sky');
        assert.equal(pickedVid, 'fx/rain.webm');
        assert.equal(calls.length, 2);
        assert.equal(calls[0].opts.mediaType, undefined);
        assert.match(calls[0].opts.note, /pixels/);
        assert.equal(calls[1].opts.mediaType, 'video');
        assert.equal(calls[1].sampleUrl, 'file:///proj/movies/fx/rain.webm');
    } finally {
        global.ReactorImageLayers = prevR; global.RRMapImageLayers = prevRR; global.reactor = prevReactor; global.document = prevDoc;
    }
});

test('Runtime interactive map UI layer handles button clicks without popping Scene_Map and blocks map touch on buttons only', () => {
    const uiSrc = read('runtime/reactor_ui.js');
    assert.match(uiSrc, /_Scene_Map_isMapTouchOk/, 'Scene_Map.isMapTouchOk hooked for interactive map UI layers');
    assert.match(uiSrc, /ReactorImageLayers\.hitsInteractiveUI/, 'checks interactive UI hit test before walking');
    assert.match(uiSrc, /action\.type === "close" \|\| action\.type === "closeAll"/, 'close action dismisses map UI layer without popping Scene_Map');
});

test('MapImageLayersManager renders live User Interface preview canvas on 2D and 3D maps and stacks with Screen Filters', () => {
    const R = require('../../runtime/reactor_image_layers.js');
    const MapImageLayersManager = require('../src/MapImageLayersManager.js');
    const prevR = global.ReactorImageLayers, prevRR = global.RRMapImageLayers, prevReactor = global.reactor, prevDoc = global.document;
    global.ReactorImageLayers = R;
    global.RRMapImageLayers = RRMapImageLayers;
    const makeEl = (tag) => ({
        tagName: tag.toUpperCase(), id: '', className: '', style: {}, children: [], attrs: {},
        parentElement: null, clientWidth: 816, clientHeight: 624, width: 0, height: 0,
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
        insertBefore(c, before) {
            c.parentElement = this;
            const idx = this.children.indexOf(before);
            if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c);
            return c;
        },
        removeChild(c) { const idx = this.children.indexOf(c); if (idx >= 0) this.children.splice(idx, 1); c.parentElement = null; },
        remove() { if (this.parentElement) this.parentElement.removeChild(this); },
        querySelector() { return null; },
        getContext() { return { clearRect() {} }; }
    });
    const container = makeEl('div'); container.id = 'canvas-container';
    global.document = {
        hidden: false,
        createElement: makeEl,
        getElementById: id => (id === 'canvas-container' ? container : null),
        querySelector: () => null
    };
    const drawn = [];
    const rawUi = { id: 4, name: 'Cockpit HUD', nodes: [{ id: 1, type: 'box', x: 10, y: 10, width: 200, height: 80 }] };
    global.reactor = {
        databaseEditorUI: {
            userInterfaceEditor: {
                skin: null,
                loadSkin() { this.skinLoaded = true; },
                loadGameFont() { this.fontLoaded = true; },
                normalizeInterface(rec) { rec._normalized = true; return rec; },
                drawRecordInto(ctx, rec) { drawn.push({ ctx, rec }); }
            }
        }
    };
    try {
        const map = { id: 1, width: 20, height: 15, rrImageLayers: [{ kind: 'ui', interfaceId: 4, layer: 'over', opacity: 204 }] };
        const db = { getSystem: () => ({ advanced: { screenWidth: 816, screenHeight: 624 } }), getUserInterfaces: () => [rawUi] };
        const mgr = new MapImageLayersManager({ tilemapManager: { currentMap: map } }, db);
        mgr.syncScreen();
        assert.equal(container.children.length, 1, 'mounts UI preview canvas in 2D map container');
        const canvas = container.children[0];
        assert.equal(canvas.tagName, 'CANVAS');
        assert.equal(canvas.className, 'rr-image-layer-screen is-ui');
        assert.equal(canvas.width, 816);
        assert.equal(canvas.height, 624);
        assert.equal(canvas.style.opacity, String(204 / 255));
        assert.equal(drawn.length, 1, 'drew UI record via drawRecordInto');
        assert.equal(drawn[0].rec.id, 4);
        assert.equal(rawUi._normalized, undefined, 'does not mutate database UI record');

        // Hiding the layer via Eye removes the UI preview canvas cleanly
        const id = mgr.session.idOf(map.rrImageLayers[0]);
        mgr.session.setHidden(id, true);
        mgr.syncScreen();
        assert.equal(container.children.length, 0, 'hidden UI layer removes preview canvas');
    } finally {
        global.ReactorImageLayers = prevR; global.RRMapImageLayers = prevRR; global.reactor = prevReactor; global.document = prevDoc;
    }
});

test('DatabaseUserInterfaceEditor.drawRecordInto renders buttons, inputs, boxes, text, gauges, lists, images and HUD nodes across real project interfaces', () => {
    const makeCtx = () => ({
        canvas: { width: 816, height: 624, ownerDocument: null },
        globalAlpha: 1, fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 1,
        shadowColor: '', shadowBlur: 0, imageSmoothingEnabled: true, globalCompositeOperation: 'source-over',
        save() {}, restore() {}, scale() {}, translate() {}, rotate() {}, transform() {},
        clearRect() {}, fillRect() {}, strokeRect() {}, beginPath() {}, closePath() {},
        moveTo() {}, lineTo() {}, arc() {}, arcTo() {}, ellipse() {}, quadraticCurveTo() {},
        rect() {}, clip() {}, setTransform() {}, setLineDash() {}, stroke() {}, fill() {},
        fillText() {}, strokeText() {}, drawImage() {},
        createLinearGradient() { return { addColorStop() {} }; },
        createRadialGradient() { return { addColorStop() {} }; },
        measureText: t => ({ width: String(t || '').length * 8 })
    });
    const ctxObj = {
        window: {}, globalThis: {}, console, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, WeakMap, RegExp, Date, Error,
        document: { createElement: () => ({ width: 816, height: 624, getContext: () => makeCtx() }) },
        performance: { now: () => 0 }, Image: class { set src(_v) {} }, require
    };
    ctxObj.window = ctxObj; ctxObj.globalThis = ctxObj;
    vm.createContext(ctxObj);
    for (const file of [
        'editor/src/utils/AssetFiles.js',
        'editor/src/utils/InterfaceFit.js',
        'editor/src/utils/FightLook.js',
        'editor/src/utils/FightHud.js',
        'editor/src/utils/ActionHud.js',
        'editor/src/utils/VictoryHud.js',
        'editor/src/database/DatabaseUserInterfaceEditor.js'
    ]) {
        vm.runInContext(read(file), ctxObj);
    }
    const Editor = vm.runInContext('DatabaseUserInterfaceEditor', ctxObj);
    const demoDir = path.join(root, 'template/Demo');
    const data = {
        system: JSON.parse(read('template/Demo/data/System.json')),
        actors: JSON.parse(read('template/Demo/data/Actors.json')),
        classes: JSON.parse(read('template/Demo/data/Classes.json')),
        skills: JSON.parse(read('template/Demo/data/Skills.json')),
        items: JSON.parse(read('template/Demo/data/Items.json')),
        weapons: JSON.parse(read('template/Demo/data/Weapons.json')),
        armors: JSON.parse(read('template/Demo/data/Armors.json')),
        enemies: JSON.parse(read('template/Demo/data/Enemies.json')),
        troops: JSON.parse(read('template/Demo/data/Troops.json')),
        userInterfaces: JSON.parse(read('template/Demo/data/UserInterfaces.json'))
    };
    const uiEd = new Editor({ data, getSystem: () => data.system }, { getCurrentProject: () => ({ path: demoDir }) }, null, null);
    const drawnTypes = new Set();
    for (const fn of ['drawSurface', 'drawText', 'drawImageNode', 'drawGaugeNode', 'drawListNode', 'drawBattleWindowNode', 'drawFightNode', 'drawVictoryNode', 'drawActionNode']) {
        const orig = uiEd[fn].bind(uiEd);
        uiEd[fn] = function(node, rect) { drawnTypes.add(node.type); return orig(node, rect); };
    }
    for (const raw of data.userInterfaces) {
        if (!raw || !(raw.nodes && raw.nodes.length)) continue;
        const rec = uiEd.normalizeInterface(JSON.parse(JSON.stringify(raw)));
        uiEd.drawRecordInto(makeCtx(), rec);
    }
    // Also verify input node type renders through drawRecordInto
    const inputRec = uiEd.normalizeInterface({ id: 99, name: 'Input Test', mode: 'scene', nodes: [{ id: 1, type: 'input', x: 20, y: 20, width: 200, height: 48, placeholder: 'Name' }] });
    uiEd.drawRecordInto(makeCtx(), inputRec);
    for (const required of ['box', 'button', 'text', 'image', 'gauge', 'list', 'input', 'battleWindow', 'actionVitals', 'flightReticle']) {
        assert.ok(drawnTypes.has(required), `drawRecordInto renders ${required} nodes`);
    }
});

test('2D PIXI stacking filters UI below Underwater and lifts UI above Underwater into post-filter host; 3D Underwater adds SVG wave displacement', async () => {
    const R = require('../../runtime/reactor_image_layers.js');
    const MapImageLayersManager = require('../src/MapImageLayersManager.js');
    const prevR = global.ReactorImageLayers, prevRR = global.RRMapImageLayers, prevPIXI = global.PIXI, prevDoc = global.document, prevReq = global.requestAnimationFrame, prevCan = global.cancelAnimationFrame, prevReactor = global.reactor;
    const makeNode = () => ({
        children: [], filters: null, filterArea: null, parent: null, scale: { x: 1, y: 1 }, x: 0, y: 0,
        position: { set(x, y) { this.x = x; this.y = y; } },
        addChild(c) { c.parent = this; this.children.push(c); return c; },
        removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; },
        destroy() { this.destroyed = true; }
    });
    const makeEl = (tag) => ({
        tagName: tag.toUpperCase(), id: '', className: '', style: {}, children: [], attrs: {},
        parentElement: null, clientWidth: 816, clientHeight: 624, width: 0, height: 0,
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
        append(...cs) { for (const c of cs) this.appendChild(c); },
        insertBefore(c, before) {
            c.parentElement = this;
            const idx = this.children.indexOf(before);
            if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c);
            return c;
        },
        removeChild(c) { const idx = this.children.indexOf(c); if (idx >= 0) this.children.splice(idx, 1); c.parentElement = null; },
        remove() { if (this.parentElement) this.parentElement.removeChild(this); },
        get firstChild() { return this.children[0] || null; },
        querySelector(sel) {
            if (sel === '#map-3d-canvas') return this.children.find(c => c.id === 'map-3d-canvas') || null;
            return null;
        },
        getContext() {
            return {
                clearRect() {}, save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, fillRect() {}, fillText() {},
                rect() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
                createLinearGradient() { return { addColorStop() {} }; },
                createRadialGradient() { return { addColorStop() {} }; }
            };
        }
    });
    const stage = makeNode(), container = makeNode(), imageOver = makeNode(), imageBack = makeNode(), imageGround = makeNode(), imageSame = makeNode();
    stage.addChild(container);
    container.addChild(imageOver);
    const map = {
        id: 5, width: 20, height: 15,
        rrImageLayers: [
            { kind: 'ui', interfaceId: 4, layer: 'over' },
            { kind: 'filter', filter: 'underwater', layer: 'over' }
        ]
    };
    const tm = {
        currentMap: map, TILE_WIDTH: 48, TILE_HEIGHT: 48, _mapLoadGeneration: 1,
        container, layers: { imageBack, imageGround, imageSame, imageOver },
        app: { stage, screen: { width: 816, height: 624 }, renderer: { screen: { width: 816, height: 624 } } },
        requestRender() {}
    };
    global.ReactorImageLayers = R;
    global.RRMapImageLayers = RRMapImageLayers;
    global.requestAnimationFrame = () => 1;
    global.cancelAnimationFrame = () => {};
    global.document = { hidden: false, createElement: makeEl, createElementNS: (_ns, tag) => makeEl(tag), getElementById: () => null, querySelector: () => null };
    global.PIXI = {
        Container: class { constructor() { return makeNode(); } },
        Sprite: class { constructor(tex) { const n = makeNode(); n.texture = tex; return n; } },
        Texture: { from: c => ({ source: { update() {} }, canvas: c }) },
        defaultFilterVert: 'v',
        GlProgram: { from: o => o },
        Filter: class { constructor(opts) { this.resources = { rrScreen: { uniforms: { uTime: 0, uShape: new Float32Array(4), uLook: new Float32Array(4), uColour: new Float32Array(4), uTint: new Float32Array(4), uFx: new Float32Array(4), uFx2: new Float32Array(4) } } }; this.opts = opts; } destroy() { this.destroyed = true; } }
    };
    global.reactor = { databaseEditorUI: { userInterfaceEditor: { skin: {}, normalizeInterface: x => x, drawRecordInto() {} } } };
    try {
        const db = { getSystem: () => ({ advanced: { screenWidth: 816, screenHeight: 624 } }), getUserInterfaces: () => [{ id: 4, name: 'HUD', nodes: [] }] };
        const mgr = new MapImageLayersManager({ tilemapManager: tm }, db);
        mgr.panel = makeEl('div');
        mgr.session.bind(map);

        // Case 1: UI below Underwater -> UI lives inside imageOver (inside tm.container), Underwater filter covers stage (filtering UI!)
        await mgr.drawFlat(tm);
        mgr.syncScreenFilter();
        assert.equal(imageOver.children.length, 1, 'UI sprite sits inside tm.layers.imageOver below Underwater');
        assert.equal(stage.filters.length, 1, 'Underwater filter covers stage including UI');
        assert.ok(!mgr._postFilter2D, 'no post-filter host needed when UI is below filter');

        // Case 2: Move UI above Underwater -> UI moves to _postFilter2D on stage, Underwater filter moves to tm.container (keeping UI crisp!)
        const uiId = mgr.session.idOf(map.rrImageLayers[0]);
        assert.equal(mgr.session.move(uiId, -1), true);
        await mgr.drawFlat(tm);
        mgr.syncScreenFilter();
        assert.equal(imageOver.children.length, 0, 'UI sprite removed from filtered imageOver');
        assert.equal(mgr._postFilter2D.children.length, 1, 'UI sprite placed in post-filter host above filter');
        assert.equal(stage.filters, null, 'stage itself is unfiltered so post-filter UI stays crisp');
        assert.equal(container.filters.length, 1, 'Underwater filter mounts on tm.container below post-filter UI');

        // Case 3: 3D Underwater filter adds SVG feTurbulence + feDisplacementMap for liquid ripples
        const host = makeEl('div'), canvas3d = makeEl('canvas'), input3d = makeEl('div');
        canvas3d.id = 'map-3d-canvas'; input3d.id = 'map-3d-input';
        host.append(canvas3d, input3d);
        mgr.view3DSurface = () => input3d;
        mgr.syncScreenFilter();
        const svg = host.children.find(c => c.id === 'rr-screen-filter-svg');
        const filterEl = svg.children[0].children[0];
        const tags = filterEl.children.map(c => c.tagName);
        assert.ok(tags.includes('FETURBULENCE') && tags.includes('FEDISPLACEMENTMAP'), '3D Underwater SVG filter includes wave displacement');
        mgr._clearScreenFilterPreview();
    } finally {
        global.ReactorImageLayers = prevR; global.RRMapImageLayers = prevRR; global.PIXI = prevPIXI; global.document = prevDoc;
        global.requestAnimationFrame = prevReq; global.cancelAnimationFrame = prevCan; global.reactor = prevReactor;
    }
});

test('drag-and-drop moveTo reorders layers across arbitrary distances in the same depth group in one undo step', () => {
    const R = require('../../runtime/reactor_image_layers.js');
    const prevR = global.ReactorImageLayers;
    global.ReactorImageLayers = R;
    try {
        const a = { name: 'Fog', layer: 'over', fit: 'repeat' };
        const g = { name: 'Ground', layer: 'ground' };
        const f = { kind: 'filter', filter: 'underwater', layer: 'over' };
        const u = { kind: 'ui', interfaceId: 2, layer: 'over' };
        const map = { rrImageLayers: [a, g, f, u] };
        const session = new RRMapImageLayers.Session();
        session.bind(map);
        const idFog = session.idOf(a), idGround = session.idOf(g), idWater = session.idOf(f), idUi = session.idOf(u);

        assert.equal(session.canMoveTo(idUi, idGround), false, 'cannot drag across depth groups');
        assert.equal(session.canMoveTo(idUi, idFog), true, 'can drag UI below Fog within over depth');
        assert.equal(session.moveTo(idUi, idFog, 'after'), true);
        assert.deepEqual(map.rrImageLayers.map(l => l.name || l.filter || l.kind), ['ui', 'Ground', 'Fog', 'underwater']);
        assert.equal(session.undoStack.length, 1, 'drag-drop is one undo step');
        session.undo();
        assert.deepEqual(map.rrImageLayers.map(l => l.name || l.filter || l.kind), ['Fog', 'Ground', 'underwater', 'ui']);
    } finally {
        global.ReactorImageLayers = prevR;
    }
});
