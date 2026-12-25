'use strict';
// PIXI takes an idle loaded picture off the graphics card, and keeps a canvas there until destroy(). Plugins drop
// windows and text sprites without it, so each battle left its canvases on the card: a bitmap's canvas goes by the
// picture's rule now.
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const core = runtimeSource('reactor_core.js');

function load() {
    class HTMLCanvasElement { constructor() { this.width = 32; this.height = 16; } }
    class HTMLImageElement extends Object { constructor() { super(); this.width = 32; this.height = 16; } }
    class BaseTexture { constructor(resource) { this.source = { resource, label: '', autoGarbageCollect: false }; } }
    const context = { console, PIXI: { BaseTexture }, HTMLCanvasElement, Bitmap: function Bitmap() {} };
    const start = core.indexOf('Bitmap.IDLE_CANVASES_LEAVE_CARD = true;');
    const end = core.indexOf('\n};', core.indexOf('Bitmap.prototype._createBaseTexture = function', start)) + 3;
    assert.ok(start >= 0 && end > start, 'the switch stands before _createBaseTexture');
    vm.runInNewContext(core.slice(start, end), context);
    context.Bitmap.prototype._updateScaleMode = () => {};
    const make = resource => { const b = new context.Bitmap(); b._createBaseTexture(resource); return b._baseTexture.source; };
    return { Bitmap: context.Bitmap, make, HTMLCanvasElement, HTMLImageElement };
}

test('a bitmap\'s canvas may leave the card when idle, and a switch keeps it there', () => {
    const { Bitmap, make, HTMLCanvasElement } = load();
    const source = make(new HTMLCanvasElement());
    assert.equal(source.autoGarbageCollect, true);
    assert.equal(source.label, 'canvas 32x16');
    Bitmap.IDLE_CANVASES_LEAVE_CARD = false;
    assert.equal(make(new HTMLCanvasElement()).autoGarbageCollect, false);
});

test('what is not a canvas keeps the rule PIXI gave it', () => {
    const { make, HTMLImageElement } = load();
    assert.equal(make(new HTMLImageElement()).autoGarbageCollect, false);
});
