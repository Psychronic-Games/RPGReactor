/**
 * A picture does not keep alive the textures cut from it. Plugins make windows
 * that never enter a scene (VisuStella's Message Core measures picture text with
 * one for each picture) and drop them; the window image, which lives for the
 * whole game, kept them all, and every map change was slower than the last.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const v8 = require('node:v8');
const vm = require('node:vm');
const PIXI = require('pixi.js');

const compat = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'libs', 'pixi_compat.js'), 'utf8');
const start = compat.indexOf('(function() {\n    if (typeof PIXI === "undefined" || !PIXI.TextureSource || !PIXI.Texture || typeof WeakRef');
assert.ok(start >= 0, 'the block is where it was');
const block = compat.slice(start, compat.indexOf('\n})();', start) + 6);
const load = () => vm.runInThisContext(`(function(PIXI) { ${block} })`)(PIXI);

const cut = (source, x = 0) => new PIXI.Texture({ source, frame: new PIXI.Rectangle(x, 0, 16, 16), dynamic: true });
const picture = () => new PIXI.TextureSource({ width: 64, height: 64 });
const inList = source => { const l = source._events.resize; return !l ? 0 : Array.isArray(l) ? l.length : 1; };

test('PIXI itself keeps a dropped texture in the list of its source', () => {
    const source = picture();
    for (let i = 0; i < 5; i++) cut(source);
    assert.equal(inList(source), 5);
});

test('textures hear a resize in the order they came, once each, until they leave', () => {
    load();
    load(); // once only, however often the layer is loaded
    const source = picture();
    const a = cut(source), b = cut(source, 16), c = cut(source, 32);
    assert.equal(inList(source), 1, 'the source listens once');
    assert.equal(PIXI.rrTexturesOf(source), 3);
    const heard = [];
    for (const [name, texture] of [['a', a], ['b', b], ['c', c]]) texture.on('update', () => heard.push(name));
    source.resize(128, 64);
    assert.deepEqual(heard, ['a', 'b', 'c']);
    assert.equal(b.uvs.x0, 16 / 128, 'and place their corners anew');
    heard.length = 0;
    b.destroy();
    source.resize(32, 64);
    assert.deepEqual(heard, ['a', 'c']);
    assert.equal(PIXI.rrTexturesOf(source), 2);
    // One that destroys another as it is told.
    heard.length = 0;
    a.on('update', () => c.destroy());
    source.resize(64, 64);
    assert.deepEqual(heard, ['a']);
});

test('a texture given another source listens to that one only', () => {
    const one = picture(), two = picture();
    const texture = cut(one);
    texture.source = two;
    assert.deepEqual([PIXI.rrTexturesOf(one), PIXI.rrTexturesOf(two)], [0, 1]);
    let heard = 0;
    texture.on('update', () => heard++);
    one.resize(8, 8);
    assert.equal(heard, 0);
    two.resize(8, 8);
    assert.equal(heard, 1);
    // pixi_compat gives a canvas texture an update of its own after it began to listen.
    texture.update = function() { return PIXI.Texture.prototype.update.apply(this, arguments); };
    texture.destroy();
    assert.equal(PIXI.rrTexturesOf(two), 0);
});

test('other listeners, and a source that is destroyed, are as in PIXI', () => {
    const source = picture();
    const heard = [];
    const context = { name: 'card' };
    const card = function() { heard.push(this.name); };
    source.on('resize', card, context);
    const texture = cut(source);
    source.resize(8, 8);
    assert.deepEqual(heard, ['card']);
    source.off('resize', card, context);
    source.resize(16, 16);
    assert.deepEqual(heard, ['card']);
    assert.equal(PIXI.rrTexturesOf(source), 1);
    source.destroy();
    assert.equal(PIXI.rrTexturesOf(source), 0);
    assert.doesNotThrow(() => texture.destroy());
});

test('a dropped texture is collected and leaves the list; a held one stays', async () => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    const source = picture();
    const held = cut(source);
    (() => { for (let i = 0; i < 500; i++) cut(source); })();
    assert.equal(PIXI.rrTexturesOf(source), 501);
    for (let i = 0; i < 20 && PIXI.rrTexturesOf(source) > 1; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        gc();
    }
    assert.equal(PIXI.rrTexturesOf(source), 1);
    let heard = 0;
    held.on('update', () => heard++);
    source.resize(8, 8);
    assert.equal(heard, 1);
});

test('off: PIXI\'s own list', () => {
    PIXI.rrWeakTextureLists = false;
    const source = picture();
    const a = cut(source);
    cut(source);
    assert.equal(inList(source), 2);
    a.destroy();
    assert.equal(inList(source), 1);
    PIXI.rrWeakTextureLists = true;
});
