'use strict';
// Map Properties > Screen Filter: the setting on the map (MapNNN.json > screenFilter), the form that writes it and
// the filter the game lays over the map's picture (runtime/reactor_screen_fx.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const runtime = read('runtime/reactor_screen_fx.js');
const section = runtime.slice(runtime.indexOf('// Map screen filters (Map Properties > Screen Filter)'));
const html = read('editor/index.html');
const controller = read('editor/src/ProjectController.js');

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

test('Map Properties offers every look the game has', () => {
    const select = html.slice(html.indexOf('id="map-screen-filter-select"'), html.indexOf('</select>', html.indexOf('id="map-screen-filter-select"')));
    const offered = [...select.matchAll(/<option value="(\w+)"/g)].map(m => m[1]);
    assert.deepEqual(offered, Object.keys(game().ReactorScreenFilter.TYPES));
});

/** The two form methods, run on stand-in fields. */
function form() {
    const from = controller.indexOf('    populateScreenFilterForm(mapData) {');
    const to = controller.indexOf('    /** This map\'s own gravity', from);
    const fields = {}, offered = Object.keys(game().ReactorScreenFilter.TYPES);
    const field = id => fields[id] || (fields[id] = { style: {} });
    let value = '';
    Object.defineProperties(field('map-screen-filter-select'), {
        value: { get: () => value, set: v => { value = v; } },
        selectedIndex: { get: () => (value === '' ? 0 : offered.indexOf(value) < 0 ? -1 : offered.indexOf(value) + 1) }
    });
    const Form = vm.runInNewContext(`(class { ${controller.slice(from, to)} })`, { document: { getElementById: field }, Number, String });
    return { form: new Form(), field };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('the form writes, changes and clears the setting', () => {
    const { form: f, field } = form(), map = {};
    f.populateScreenFilterForm(map);
    assert.equal(field('map-screen-filter-options').style.display, 'none');
    f.applyScreenFilterForm(map);
    assert.deepEqual(map, {}, 'OK on an untouched form adds nothing');
    const select = field('map-screen-filter-select');
    select.value = 'cctv'; select.onchange();
    assert.equal(field('map-screen-filter-options').style.display, 'block');
    f.applyScreenFilterForm(map);
    assert.deepEqual(plain(map), { screenFilter: { type: 'cctv', strength: 100, camera: true } }, 'CCTV starts with its writing on');
    f.populateScreenFilterForm(map);
    field('map-screen-filter-strength').value = '40'; field('map-screen-filter-strength').oninput();
    f.applyScreenFilterForm(map);
    assert.deepEqual(plain(map), { screenFilter: { type: 'cctv', strength: 40, camera: true } });
    select.value = ''; select.onchange();
    f.applyScreenFilterForm(map);
    assert.deepEqual(map, {});
});

test('a look this editor does not know survives OK', () => {
    const { form: f } = form(), map = { screenFilter: { type: 'hologram', depth: 3 } };
    f.populateScreenFilterForm(map);
    f.applyScreenFilterForm(map);
    assert.deepEqual(map, { screenFilter: { type: 'hologram', depth: 3 } });
});
