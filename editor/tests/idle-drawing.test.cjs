/**
 * What does not change on screen costs nothing to draw again: an object shown and
 * hidden between two draws leaves the draw list alone, a sprite whose frame is
 * the same tells its texture nothing, and a filter with nothing to do rests.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const PIXI = require('pixi.js');
const { runtimeSource, runtimeRoot } = require('./helpers/runtime-source.cjs');

const compat = fs.readFileSync(path.join(runtimeRoot, 'libs', 'pixi_compat.js'), 'utf8');
const sprites = fs.readFileSync(path.join(runtimeRoot, 'reactor_sprites.js'), 'utf8');
const between = (text, from, to) => {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} .. ${to}`);
    return text.slice(start, end);
};

// PIXI's own containers and render groups; only the list itself is written down instead of drawn.
function stage() {
    const RenderGroupSystem = class extends PIXI.RenderGroupSystem {};
    const own = PIXI.RenderGroupSystem.prototype;
    for (const name of ['_updateCachedRenderGroups', '_updateRenderGroups']) RenderGroupSystem.prototype[name] = own[name];
    const Container = class extends PIXI.Container {};
    Object.defineProperty(Container.prototype, 'visible', Object.getOwnPropertyDescriptor(PIXI.Container.prototype, 'visible'));
    const start = compat.indexOf("(function() {\n    if (typeof PIXI === \"undefined\" || !PIXI.Container || !PIXI.RenderGroupSystem) return;");
    const block = compat.slice(start, compat.indexOf('\n})();', start) + 6);
    assert.ok(start >= 0 && block.includes('rrDeferVisibility'));
    const fake = { Container, RenderGroupSystem };
    vm.runInNewContext(block, { PIXI: fake, Set, Object, String });
    const system = new RenderGroupSystem({ renderPipes: { batch: { upload() {} } } });
    const root = new Container();
    root.enableRenderGroup();
    const drawn = { lists: 0, shown: [] };
    system._updateRenderables = () => {};
    system._buildInstructions = group => { drawn.lists++; drawn.shown = group.root.children.filter(c => c.visible).map(c => c.label); };
    const add = label => { const c = new Container(); c.label = label; root.addChild(c); return c; };
    const draw = () => {
        drawn.lists = 0;
        system._updateCachedRenderGroups(root.renderGroup, null);
        system._updateRenderGroups(root.renderGroup);
        return drawn.lists;
    };
    return { PIXI: fake, root, add, draw, drawn };
}

test('shown and hidden again before the next draw builds no new list; a real change does', () => {
    const s = stage();
    const a = s.add('a'), b = s.add('b');
    b.visible = false;
    assert.equal(s.draw(), 1);
    assert.deepEqual(s.drawn.shown, ['a']);
    for (let i = 0; i < 3; i++) {
        b.visible = true;
        b.visible = false;
        assert.equal(s.draw(), 0, 'flipped and back');
    }
    b.visible = true;
    a.visible = false;
    assert.equal(s.draw(), 1);
    assert.deepEqual(s.drawn.shown, ['b']);
    s.PIXI.rrDeferVisibility = false;
    a.visible = true;
    a.visible = false;
    assert.equal(s.draw(), 1, 'off: every write counts, as in PIXI');
});

test('what the draw itself shows or hides is never taken for unchanged', () => {
    // A window shows its contents from onRender as it opens. Noted like any other write, the contents hidden
    // again and shown later stayed as they were first drawn: a message box with no face or text (20261111.2).
    const s = stage();
    const windowNode = s.add('window'), contents = s.add('contents'), other = s.add('other');
    let byDraw = null;
    windowNode.onRender = () => { if (byDraw !== null) contents.visible = byDraw; };
    // Every order of: written before the draw, written by the draw, and a list that is built anyway.
    const choices = [null, true, false];
    let seed = 7;
    const pick = list => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
    for (let step = 0; step < 600; step++) {
        const before = pick(choices);
        byDraw = pick(choices);
        if (before !== null) contents.visible = before;
        if (pick([true, false])) other.visible = !other.visible;
        s.draw();
        assert.deepEqual(s.drawn.shown, [windowNode, contents, other].filter(c => c.visible).map(c => c.label), `step ${step}`);
    }
});

test('a sprite whose frame is the same tells its texture nothing', () => {
    const core = runtimeSource('reactor_core.js');
    class Texture {
        constructor(o) { Object.assign(this, o, { _updateID: 0, updates: 0 }); }
        update() { this.updates++; }
        destroy() { this.destroyed = true; }
    }
    class Rectangle { constructor(x = 0, y = 0, width = 0, height = 0) { Object.assign(this, { x, y, width, height }); } }
    const context = { PIXI: { Texture, TextureSource: class {} }, Rectangle, Math };
    vm.createContext(context);
    vm.runInContext('function Sprite() {}\n' + between(core, 'Sprite.QUIET_SAME_FRAME = ', '\n};\n') + '\n};\nthis.Sprite = Sprite;', context);
    const sprite = Object.assign(new context.Sprite(), {
        texture: new Texture({ source: {}, frame: new Rectangle(0, 0, 1, 1) }), pivot: {},
        _frame: new Rectangle(0, 0, 32, 32), _bitmap: { baseTexture: { width: 96, height: 96, source: {} } }
    });
    sprite._refresh();
    const own = sprite.texture;
    const said = () => [own._updateID, own.updates];
    let [id, updates] = said();
    sprite._refresh();
    sprite._refresh();
    assert.equal(sprite.texture, own);
    assert.deepEqual(said(), [id, updates], 'the same frame');
    sprite._frame.x = 32;
    sprite._refresh();
    assert.deepEqual(said(), [id + 1, updates + 1], 'a new frame');
    assert.equal(own.frame.x, 32);
    [id, updates] = said();
    context.Sprite.QUIET_SAME_FRAME = false;
    sprite._refresh();
    assert.deepEqual(said(), [id + 1, updates], 'off: told every time');
});

function filterWorld() {
    class RGBSplitFilter { constructor() { this.enabled = true; this.red = [0, 0]; this.green = [0, 0]; this.blue = { x: 0, y: 0 }; } }
    class MotionBlurFilter { constructor() { this.enabled = true; this.velocity = { x: 0, y: 0 }; } }
    class ZoomBlurFilter { constructor() { this.enabled = true; this.strength = 0; } }
    class GlowFilter { constructor() { this.enabled = true; this.strength = 0; } }
    const context = { PIXI: { TextureSource: class {}, filters: { RGBSplitFilter, MotionBlurFilter, ZoomBlurFilter, GlowFilter } } };
    vm.createContext(context);
    vm.runInContext('function Spriteset_Base() {}\n' + between(sprites, 'Spriteset_Base.REST_IDLE_FILTERS = ', 'Spriteset_Base.prototype.update = ') +
        'this.Spriteset_Base = Spriteset_Base;', context);
    return { Base: context.Spriteset_Base, ...context.PIXI.filters };
}

test('an impact filter is off while its values change nothing, however an effect starts', () => {
    const w = filterWorld();
    const split = new w.RGBSplitFilter(), blur = new w.MotionBlurFilter(), zoom = new w.ZoomBlurFilter(), glow = new w.GlowFilter();
    const host = { filters: [split, blur, zoom, glow] };
    w.Base.restIdleFilters(host);
    w.Base.restIdleFilters(host);
    const on = () => host.filters.map(f => f.enabled);
    assert.deepEqual(on(), [false, false, false, true], 'a filter it does not know keeps running');
    split.green = [0, 3];
    blur.velocity.y = -2;
    zoom.strength = 0.1;
    assert.deepEqual(on(), [true, true, true, true]);
    blur.enabled = false;
    assert.equal(blur.enabled, false, 'a plugin\'s own "off" wins');
    blur.enabled = true;
    split.green = [0, 0];
    blur.velocity.y = 0;
    zoom.strength = 0;
    assert.deepEqual(on(), [false, false, false, true]);
    w.Base.REST_IDLE_FILTERS = false;
    assert.deepEqual(on(), [true, true, true, true], 'off: they run all the time');
});

test('a filter with drawing code of its own is left alone, and so is an object without filters', () => {
    const w = filterWorld();
    const own = new w.ZoomBlurFilter();
    own.apply = () => {};
    w.Base.restIdleFilters({ filters: [own] });
    assert.equal(own.enabled, true);
    assert.doesNotThrow(() => { w.Base.restIdleFilters(undefined); w.Base.restIdleFilters({}); w.Base.restIdleFilters({ filters: null }); });
});

test('the spriteset and every battler ask once, at their first update', () => {
    assert.match(between(sprites, 'Spriteset_Base.prototype.update = ', '\n};'), /if \(!this\._rrIdleFiltersKnown\) \{\s*this\._rrIdleFiltersKnown = true;\s*Spriteset_Base\.restIdleFilters\(this\._baseSprite\);/);
    assert.match(between(sprites, 'Sprite_Battler.prototype.update = ', '\n};'), /Spriteset_Base\.restIdleFilters\(this\._distortionSprite\);/);
});
