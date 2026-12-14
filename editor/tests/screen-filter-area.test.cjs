'use strict';
// Opti_Prime (itch.io, 2026-12-10; OPEN-ITEMS B5): with Hendrix 3D Light and Shadow, roofs were cut about 60 px
// before the screen's right edge and some 20 px before the bottom, wherever the player stood. Hendrix gives the
// tilemap's upper layer its filters and a filter area of the screen, (0, 0, width, height), in screen coordinates
// as RPG Maker's PIXI takes it; v8 takes a filter area in the layer's own coordinates and the layer sits a tile's
// margin up and left of the screen, so the filtered area was moved by that much. The runtime turns a screen
// rectangle into the container's own before v8's code runs; a window's rectangle, already made local, is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_core_display.js'), 'utf8');
const start = source.indexOf('(function installScreenFilterArea() {');
const end = source.indexOf('})();', start) + 5;

function install() {
    class Point { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
    class Rectangle { constructor(x = 0, y = 0, w = 0, h = 0) { this.x = x; this.y = y; this.width = w; this.height = h; } }
    // v8's own: the rectangle taken as local, the world transform applied (a translation and scale here).
    class FilterSystem { _calculateFilterArea(instruction, bounds) { const a = instruction.filterEffect.filterArea, m = instruction.container.worldTransform;
        bounds.x = a.x * m.a + m.tx; bounds.y = a.y * m.d + m.ty; bounds.width = a.width * m.a; bounds.height = a.height * m.d; } }
    const PIXI = { FilterSystem, CanvasFilterSystem: undefined, Point };
    vm.runInNewContext(source.slice(start, end), { PIXI, Rectangle, Math, isFinite, Infinity });
    return { system: new FilterSystem(), Rectangle };
}
const transform = (tx, ty, s = 1) => ({ a: s, b: 0, c: 0, d: s, tx, ty, applyInverse(p, out) { out.x = (p.x - tx) / s; out.y = (p.y - ty) / s; return out; } });

test('a filter area is read in screen coordinates, as RPG Maker\'s PIXI read it', () => {
    assert.ok(start > 0 && end > start);
    const { system, Rectangle } = install();
    // Hendrix's upper layer: 62 px left of and 24 px above the screen, a screen-sized filter area.
    const area = new Rectangle(0, 0, 1366, 768), bounds = {};
    system._calculateFilterArea({ filterEffect: { filterArea: area }, container: { worldTransform: transform(-62, -24) } }, bounds);
    assert.deepEqual(bounds, { x: 0, y: 0, width: 1366, height: 768 }, 'the screen, not the screen moved by the layer');
    assert.deepEqual({ ...area }, { x: 0, y: 0, width: 1366, height: 768 }, 'the plugin\'s rectangle is put back as it was');
    // A scaled container: still the screen.
    system._calculateFilterArea({ filterEffect: { filterArea: area }, container: { worldTransform: transform(10, 20, 2) } }, bounds);
    assert.deepEqual(bounds, { x: 0, y: 0, width: 1366, height: 768 });
    // A window's client area, already made local (Window._localizeFilterArea): v8's reading, unchanged.
    const local = new Rectangle(4, 6, 100, 50); Object.defineProperty(local, '__rrLocal', { value: true });
    system._calculateFilterArea({ filterEffect: { filterArea: local }, container: { worldTransform: transform(200, 300) } }, bounds);
    assert.deepEqual(bounds, { x: 204, y: 306, width: 100, height: 50 });
    assert.match(source, /if \(!filterArea\.__rrLocal\) Object\.defineProperty\(filterArea, "__rrLocal"/);
});
