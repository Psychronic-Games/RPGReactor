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
        assert.notDeepEqual(F.uniforms(type, 100), none, type);
    }
    assert.equal(F.normalize({ type: 'crt' }).strength, 100);
    assert.equal(F.normalize({ type: 'crt', strength: 900 }).strength, 100);
    assert.equal(F.normalize({ type: 'crt', strength: 'x' }).strength, 100);
});

test('Screen Layers offers every look the game has, and Map Properties no longer carries the form', () => {
    const offered = RRMapImageLayers.SCREEN_FILTERS.map(f => f.value);
    assert.deepEqual(offered, Object.keys(game().ReactorScreenFilter.TYPES));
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
    const map = { screenFilter: { type: 'hologram', depth: 3 } };
    session.bind(map);
    assert.equal(RRMapImageLayers.isKnownScreenFilter(session.screenFilter().type), false);
    assert.deepEqual(map, { screenFilter: { type: 'hologram', depth: 3 } });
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
