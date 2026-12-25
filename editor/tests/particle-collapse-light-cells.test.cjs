'use strict';
// A particle death cuts the battler into thousands of cells in the frame it dies in. Each was a PIXI.Texture on its
// source's list, a WeakRef and a FinalizationRegistry entry apiece. A light cell carries the same fields without that.
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const sprites = runtimeSource('reactor_sprites.js');

function load(options = {}) {
    let uid = 0;
    const PIXI = { uid: () => ++uid };
    class Texture {
        constructor({ source, frame }) {
            this._events = {}; this._eventsCount = 0; this.uid = PIXI.uid('texture'); this.uvs = {};
            this.frame = frame; this.orig = frame; this._source = source; this.rotate = 0; this.destroyed = false;
            source.heard++; this.updateUvs();
        }
        get source() { return this._source; }
        updateUvs() {
            const { width, height } = this._source, f = this.frame;
            Object.assign(this.uvs, { x0: f.x / width, y0: f.y / height, x2: (f.x + f.width) / width, y2: (f.y + f.height) / height });
        }
        destroy() { this._source.off++; this.destroyed = true; }
    }
    class Particle {
        constructor(texture) {
            assert.ok(texture instanceof Texture, 'handed the texture alone, not an options object');
            Object.assign(this, { texture, anchorX: 0, anchorY: 0, alpha: 1 });
        }
    }
    Texture.WHITE = new Texture({ source: { width: 1, height: 1, heard: 0, off: 0 }, frame: { x: 0, y: 0, width: 1, height: 1 } });
    const drawn = [];
    class Container { constructor() { this.children = []; } addChild(c) { this.children.push(c); } destroy() { this.gone = true; } }
    class ParticleContainer { constructor(o) { this.moves = o.dynamicProperties; this.list = []; } addParticle(p) { this.list.push(p); } }
    const target = { destroy(all) { this.gone = all; } };
    Object.assign(PIXI, { Texture, Particle, Container, ParticleContainer, RenderTexture: { create: () => target } });
    class Rectangle { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } }
    const Graphics = { app: { renderer: { render(o) { if (options.fails) throw new Error('lost'); drawn.push(o); } } } };
    const context = { PIXI, Rectangle, Graphics, console: { warn() {} }, Sprite_Enemy: function() {} };
    const start = sprites.indexOf('/**\n * True cuts a battler into light cells'), end = sprites.indexOf('Sprite_Enemy.prototype.createParticleCollapse = ');
    assert.ok(start > 0 && end > start, 'the cells stand before createParticleCollapse');
    vm.runInNewContext(sprites.slice(start, end), context);
    return { Enemy: context.Sprite_Enemy, Texture, drawn, target };
}

const sheet = () => ({ width: 100, height: 50, heard: 0, off: 0 });

test('a light cell is the same texture, without a place on its source\'s list', () => {
    const { Enemy, Texture } = load();
    const source = sheet();
    const cell = Enemy.particleCollapseCell(source, 10, 20, 4, 3);
    assert.equal(source.heard, 0);
    Enemy.LIGHT_COLLAPSE_CELLS = false;
    const plain = Enemy.particleCollapseCell(source, 10, 20, 4, 3);
    assert.equal(source.heard, 1, 'the switch builds an ordinary texture');
    assert.ok(cell instanceof Texture);
    assert.equal(cell.source, source);
    for (const key of ['x0', 'y0', 'x2', 'y2']) assert.equal(cell.uvs[key], plain.uvs[key], key);
    for (const key of ['x', 'y', 'width', 'height']) assert.equal(cell.frame[key], plain.frame[key], key);
    assert.equal(cell.orig, cell.frame);
    assert.notEqual(cell.uid, Enemy.particleCollapseCell(source, 0, 0, 4, 4).uid);
    cell.destroy();
    assert.equal(cell.destroyed, true);
    assert.equal(source.off, 0, 'nothing to take off the list');
});

test('a particle turns about its middle', () => {
    const { Enemy } = load();
    const particle = Enemy.particleCollapseParticle(Enemy.particleCollapseCell(sheet(), 0, 0, 4, 4));
    assert.equal(particle.anchorX, 0.5);
    assert.equal(particle.anchorY, 0.5);
});

const battle = (...types) => ({ _enemySprites: types.map(type => ({ _enemy: { collapseType: () => type } })) });

test('a battle with a particle death draws both layers once, off the screen', () => {
    const { Enemy, drawn, target } = load();
    Enemy.warmParticleCollapse(battle(0, 1, 2, 3, 7, 8));
    Enemy.warmParticleCollapse(null);
    const room = battle(4);
    room._enemySprites[0]._reactorRoomKey = 'enemy:0';
    Enemy.warmParticleCollapse(room);
    assert.equal(drawn.length, 0, 'no enemy here goes in particles');
    Enemy.warmParticleCollapse(battle(0, 5));
    Enemy.warmParticleCollapse(battle(4));
    assert.equal(drawn.length, 1);
    assert.equal(drawn[0].target, target);
    assert.equal(target.gone, true);
    const layers = drawn[0].container.children;
    assert.equal(layers.length, 2);
    assert.deepEqual(layers.map(l => !!l.moves.rotation), [true, false], 'the shards turn, the sparks do not');
    assert.ok(layers.every(l => l.list.length === 1));
});

test('a warm-up that fails or is off leaves the battle alone', () => {
    const broken = load({ fails: true });
    broken.Enemy.warmParticleCollapse(battle(4));
    const off = load();
    off.Enemy.WARM_PARTICLE_COLLAPSE = false;
    off.Enemy.warmParticleCollapse(battle(4));
    assert.equal(off.drawn.length, 0);
});

test('the collapse cuts light cells and the battle warms up before its fade', () => {
    const create = sprites.slice(sprites.indexOf('Sprite_Enemy.prototype.createParticleCollapse = '), sprites.indexOf('Sprite_Enemy.prototype.particleCollapseAlphaMap = '));
    assert.match(create, /particleCollapseCell\(source, frameX \+ x, frameY \+ y, w, h\)/);
    assert.doesNotMatch(create, /new PIXI\.(Texture|Particle)\(/);
    const scenes = runtimeSource('reactor_scenes.js');
    const start = scenes.slice(scenes.indexOf('Scene_Battle.prototype.start = '), scenes.indexOf('Scene_Battle.prototype.update = '));
    assert.match(start, /warmParticleCollapse\(this\._spriteset\);\s*this\.startFadeIn/);
});
