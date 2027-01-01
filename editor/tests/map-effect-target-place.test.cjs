'use strict';
// Runtime 20270101.2: on a 3D map an animation or a balloon stays on an event whose own sprite is never shown (no
// graphic, or drawn by its model) while the map scrolls. Such a sprite is updated only every few updates.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const source = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_sprites.js'), 'utf8').replace(/\r\n/g, '\n');

function cut(head) {
    const from = source.indexOf(head), to = source.indexOf('\n};', from) + 3;
    assert.ok(from > 0 && to > from, head);
    return source.slice(from, to);
}

/** The runtime's Spriteset_Map.update and what it calls for the effects, over stand-ins for the rest. */
function load() {
    const Spriteset_Map = function() {}, Spriteset_Base = function() {}, Sprite_Character = function() {};
    const Graphics = { frameCount: 0 };
    const world = { camera: 0 };
    Sprite_Character.FAST_3D_SKIP = true;
    Sprite_Character.prototype = {
        children: [], visible: false,
        update() { this.updatePosition(); },
        updatePosition() { this.placed = (this.placed || 0) + 1; this.x = this._character.at - world.camera; },
        catchUpSkips: () => true,
    };
    new Function('Spriteset_Map', 'Spriteset_Base', 'Sprite_Character', 'Graphics', [
        cut('Sprite_Character.throttleModelSprites = function() {'),
        cut('Spriteset_Map.prototype.updateReactor3DEffectTargets = function() {'),
        cut('Spriteset_Map.prototype.update = function() {'),
    ].join('\n'))(Spriteset_Map, Spriteset_Base, Sprite_Character, Graphics);
    Sprite_Character.throttleModelSprites();
    const event = (at, visible = false) => {
        const sprite = new Sprite_Character();
        sprite.visible = visible;
        sprite._character = { at, characterName: () => '', tileId: () => 0 };
        return sprite;
    };
    const map = new Spriteset_Map();
    Object.assign(map, { _reactor3d: {}, _characterSprites: [], _animationSprites: [], _balloonSprites: [] });
    for (const name of ['updateReactor2DCamera', 'updateTilemap', 'updateReactor3D', 'updateReactorLighting2D', 'updateTileset',
        'updateParallax', 'updateShadow', 'updateWeather', 'updateAnimations', 'updateBalloons', 'updateOffscreenCulling', 'updateParkedWindows']) map[name] = () => {};
    map.updateReactor3DCamera = () => { world.camera += 3; };
    // The child update: every character's sprite, then the effects read their targets.
    map.seen = [];
    Spriteset_Base.prototype.update = function() {
        for (const sprite of this._characterSprites) sprite.update();
        this.seen.push(this._characterSprites.map(sprite => sprite.x + world.camera));
    };
    return { map, event, frame: () => { Graphics.frameCount++; map.update(); } };
}

test('an animation on an event without a graphic follows the scrolling 3D map in every frame', () => {
    const { map, event, frame } = load(), host = event(500);
    map._characterSprites = [host];
    map._animationSprites = [{ _targets: [host] }];
    for (let i = 0; i < 12; i++) frame();
    assert.deepEqual(map.seen.map(places => places[0]), Array(12).fill(500));
});

test('so does a balloon, and an animation with several targets', () => {
    const { map, event, frame } = load(), a = event(100), b = event(200), c = event(300);
    map._characterSprites = [a, b, c];
    map._animationSprites = [{ _targets: [a, b] }];
    map._balloonSprites = [{ _target: c }];
    for (let i = 0; i < 9; i++) frame();
    assert.deepEqual(map.seen, Array(9).fill([100, 200, 300]));
});

test('events that carry nothing still sit most updates out', () => {
    const { map, event, frame } = load(), host = event(500), idle = event(900);
    map._characterSprites = [host, idle];
    map._animationSprites = [{ _targets: [host] }];
    for (let i = 0; i < 16; i++) frame();
    assert.ok(idle.placed <= 5, `${idle.placed} of 16`);
});

test('a shown sprite is placed by its own update only, and a flat map is left alone', () => {
    const { map, event, frame } = load(), shown = event(400, true), hidden = event(500);
    map._characterSprites = [shown];
    map._animationSprites = [{ _targets: [shown, hidden, {}] }];
    for (let i = 0; i < 6; i++) frame();
    assert.equal(shown.placed, 6);
    map._reactor3d = null;
    const before = hidden.placed;
    frame();
    assert.equal(hidden.placed, before);
});
