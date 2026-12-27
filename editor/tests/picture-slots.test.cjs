/**
 * A picture's sprite is made when the picture is first shown. Making all the
 * slots as a scene starts cost a battle about 0.1 s in a game with VisuStella's
 * Message Core, which builds a text window for each Sprite_Picture
 * (2026-12-23). These pin what a plugin can rely on: every id keeps its place,
 * the sprite is there in the frame of Show Picture, and it starts out empty.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const runtime = path.resolve(__dirname, '..', '..', 'runtime');
const sprites = fs.readFileSync(path.join(runtime, 'reactor_sprites.js'), 'utf8');
const objects = fs.readFileSync(path.join(runtime, 'reactor_objects.js'), 'utf8');
const screenFx = fs.readFileSync(path.join(runtime, 'reactor_screen_fx.js'), 'utf8');

const between = (text, from, to) => {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} .. ${to}`);
    return text.slice(start, end);
};

function world({ battle = false, count = 100 } = {}) {
    class Node {
        constructor() { this.children = []; this.parent = null; }
        setFrame() {}
        addChild(c) { return this.addChildAt(c, c.parent === this ? this.children.length - 1 : this.children.length); }
        addChildAt(c, i) { if (c.parent) c.parent.removeChild(c); c.parent = this; this.children.splice(i, 0, c); return c; }
        removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parent = null; return c; }
    }
    function Sprite() { this.initialize(...arguments); }
    Sprite.prototype = Object.create(Node.prototype);
    Sprite.prototype.initialize = function() { this.children = []; this.parent = null; this.visible = true; };
    Sprite.prototype.update = function() { for (const c of this.children) if (c.update) c.update(); };
    Sprite.prototype.destroy = function() { this.destroyed = true; };
    const made = [];
    function Sprite_Picture() { this.initialize(...arguments); }
    Sprite_Picture.prototype = Object.create(Sprite.prototype);
    Sprite_Picture.prototype.initialize = function(id) {
        Sprite.prototype.initialize.call(this);
        this._pictureId = id;
        this.shownWhenMade = !!this.picture();
        this.updates = 0;
        made.push(id);
    };
    Sprite_Picture.prototype.picture = function() { return context.$gameScreen.picture(this._pictureId); };
    Sprite_Picture.prototype.update = function() { this.updates++; this.visible = !!this.picture(); };
    function Game_Screen() { this._pictures = []; }
    Game_Screen.prototype.maxPictures = () => count;
    function Game_Picture() {}
    Game_Picture.prototype.show = function(name) { this._name = name; };
    function Spriteset_Base() { this.children = []; }
    Spriteset_Base.prototype = Object.create(Sprite.prototype);
    Spriteset_Base.prototype.pictureContainerRect = () => ({});
    const context = vm.createContext({
        console, PIXI: { Container: Node }, Sprite, Sprite_Picture, Spriteset_Base, Game_Screen, Game_Picture,
        SceneManager: { _scene: null }, $gameParty: { inBattle: () => battle }
    });
    context.$gameScreen = new Game_Screen();
    vm.runInContext(between(sprites, 'function Sprite_PictureSlot()', '//---'), context);
    vm.runInContext(between(sprites, 'Spriteset_Base.PICTURE_SLOTS = true;', 'Spriteset_Base.prototype.pictureContainerRect'), context);
    vm.runInContext(between(objects, 'Game_Screen.prototype.picture = ', 'Game_Screen.prototype.clearFade'), context);
    vm.runInContext(between(objects, 'Game_Screen.prototype.showPicture = ', '// prettier-ignore\nGame_Screen.prototype.movePicture'), context);
    const spriteset = new Spriteset_Base();
    const update = () => { for (const c of [...spriteset._pictureContainer.children]) c.update(); };
    return { context, spriteset, made, update, screen: context.$gameScreen, start() { spriteset.createPictures(); context.SceneManager._scene = { _spriteset: spriteset }; } };
}
const ids = w => w.spriteset._pictureContainer.children.map(c => c._pictureId);

test('a scene starts with every place kept and no picture sprite made', () => {
    const w = world();
    w.start();
    w.update();
    assert.deepEqual(w.made, []);
    assert.deepEqual(ids(w), Array.from({ length: 100 }, (_, i) => i + 1));
    const slot = w.spriteset._pictureContainer.children[6];
    assert.equal(slot.visible, false);
    assert.equal(slot.picture(), undefined);
    assert.equal(slot._pictureName, '');
    slot.updatePosition();
});

test('a picture already on screen has its sprite from the start', () => {
    const w = world();
    w.screen.showPicture(3, 'a');
    w.start();
    assert.deepEqual(w.made, [3]);
    assert.equal(w.spriteset._pictureContainer.children[2].shownWhenMade, true);
});

for (const battle of [false, true]) {
    test(`Show Picture has the sprite in place at once, made empty, ${battle ? 'in battle' : 'on a map'}`, () => {
        const w = world({ battle });
        w.start();
        w.screen.showPicture(7, 'a');
        const sprite = w.spriteset._pictureContainer.children.find(p => p._pictureId === 7);
        assert.ok(sprite instanceof w.context.Sprite_Picture);
        assert.equal(sprite.shownWhenMade, false, 'as when a scene made them all at its start');
        assert.equal(w.screen.picture(7)._name, 'a', 'the picture is still there');
        assert.deepEqual(ids(w), Array.from({ length: 100 }, (_, i) => i + 1));
        w.update();
        assert.equal(sprite.updates, 1);
        assert.equal(sprite.visible, true);
        w.screen._pictures[w.screen.realPictureId(7)] = null;
        w.screen.showPicture(7, 'b');
        assert.deepEqual(w.made, [7], 'an erased picture keeps its sprite');
    });
}

test('a picture put on screen without Show Picture is caught by the update, in the same frame', () => {
    const w = world();
    w.start();
    w.screen._pictures[9] = { _name: 'x' };
    w.spriteset._pictureContainer.children[8].update();
    const sprite = w.spriteset._pictureContainer.children[8];
    assert.ok(sprite instanceof w.context.Sprite_Picture);
    assert.equal(sprite.updates, 1);
});

test('a list of the picture sprites and anything hung on the slot follow the sprite', () => {
    const w = world();
    w.start();
    const container = w.spriteset._pictureContainer;
    w.spriteset._rrPictureSprites = [...container.children];
    const label = new w.context.Sprite();
    container.children[4].addChild(label);
    w.screen.showPicture(5, 'a');
    assert.equal(w.spriteset._rrPictureSprites[4], container.children[4]);
    assert.equal(label.parent, container.children[4]);
    assert.match(screenFx, /filter\(c => c instanceof Sprite_Picture \|\| c instanceof Sprite_PictureSlot\)/);
});

test('a sprite that fails to be made leaves its picture on screen', () => {
    const w = world();
    w.start();
    w.context.Sprite_Picture.prototype.initialize = () => { throw new Error('no'); };
    assert.throws(() => w.screen.showPicture(2, 'a'), /no/);
    assert.equal(w.screen.picture(2)._name, 'a');
});

test('the switch makes every sprite at the start', () => {
    const w = world({ count: 100 });
    w.context.Spriteset_Base.PICTURE_SLOTS = false;
    w.start();
    assert.equal(w.made.length, 100);
});
