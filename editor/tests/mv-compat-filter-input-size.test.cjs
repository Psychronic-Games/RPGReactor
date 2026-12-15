// A plugin's own filter `apply` measures its input as PIXI v5 did. Template "Isolated issue", 2026-12-14: Sang Hendrix's
// 3D Light and Shadow cut a tile out of a tree where another tree stood in front of it, in the game only. Its cover
// filter places a mask in vTextureCoord from `input.width`; v8's pooled texture says its frame's size there, while
// vTextureCoord runs over the whole (power-of-two) texture, so the mask came out scaled down.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const compat = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_mv_compat.js'), 'utf8');

function bridge() {
    const start = compat.indexOf('            const runWithV5InputSize = function(input, run) {');
    const end = compat.indexOf('            Object.setPrototypeOf(MVCompatFilter, OriginalFilter);', start);
    assert.ok(start >= 0 && end > start, 'the apply bridge is locatable');
    class OriginalFilter { apply(manager, input, output, clear) { manager.applyFilter(this, input, output, clear); } }
    function MVCompatFilter() { this.resources = {}; this.uniforms = {}; }
    MVCompatFilter.prototype = Object.create(OriginalFilter.prototype);
    MVCompatFilter.prototype.constructor = MVCompatFilter;
    const context = { OriginalFilter, MVCompatFilter, Object };
    vm.runInNewContext(compat.slice(start, end), context);
    return { OriginalFilter, MVCompatFilter };
}

/** A v8 pooled texture: a 128 by 128 source, a 100 by 100 frame; width and height are the frame's. */
function pooled() {
    const texture = { source: { width: 128, height: 128 }, frame: { width: 100, height: 100 } };
    Object.setPrototypeOf(texture, { get width() { return this.frame.width; }, get height() { return this.frame.height; } });
    return texture;
}

test("a filter's own apply sees the input's whole size, as v5 sized it, and only while it runs", () => {
    const { MVCompatFilter } = bridge();
    const filter = new MVCompatFilter();
    const input = pooled();
    let seen = null, drawn = null;
    filter.apply = function(manager, from, output, clear) {
        seen = [from.width, from.height, this === filter];
        manager.applyFilter(this, from, output, clear);
    };
    filter.apply({ applyFilter: (self, from) => { drawn = from; } }, input, 'out', true);
    assert.deepEqual(seen, [128, 128, true]);
    assert.equal(drawn, input, 'drawn with the same texture');
    assert.deepEqual([input.width, input.height], [100, 100], 'the texture says its frame again afterwards');
    assert.equal(Object.getOwnPropertyNames(input).includes('width'), false);
});

test('a filter without its own apply, and a subclass prototype, keep the plain behaviour', () => {
    const { MVCompatFilter, OriginalFilter } = bridge();
    const plain = new MVCompatFilter();
    assert.equal(plain.apply, OriginalFilter.prototype.apply);
    // ES5: MyFilter.prototype.apply = ... stays a plain method on the prototype.
    function MyFilter() { MVCompatFilter.call(this); }
    MyFilter.prototype = Object.create(MVCompatFilter.prototype);
    const method = function(manager, input) { this.seen = input.width; };
    MyFilter.prototype.apply = method;
    assert.equal(Object.getOwnPropertyDescriptor(MyFilter.prototype, 'apply').value, method);
    const mine = new MyFilter();
    mine.apply(null, pooled());
    assert.equal(mine.seen, 100);
    // A texture already the size of its source is left alone.
    const filter = new MVCompatFilter();
    const exact = { source: { width: 64, height: 32 }, width: 64, height: 32 };
    filter.apply = function(manager, input) { this.seen = [input.width, input.height]; };
    filter.apply(null, exact);
    assert.deepEqual(filter.seen, [64, 32]);
});
