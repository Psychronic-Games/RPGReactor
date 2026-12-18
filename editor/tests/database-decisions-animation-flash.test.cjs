'use strict';
// Database audit, decision 9 (2026-12-03): what an animation record says besides its effect holds in a Battle Room
// (runtime/reactor_battle_room.js) and in a battle on the map (runtime/reactor_fight_stage.js) as on the flat battle
// screen (Sprite_Animation, runtime/reactor_sprites.js): its flash timings on the frame each is set for (on the
// target, on the screen, Hide Target), its Offset X and Y, and one effect with one set of sounds for an animation set
// to the centre of its targets or of the screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const THREE = require('./helpers/three.cjs');
const { fightWorld, event } = require('./helpers/fight-world.cjs');
const { runtimeRoot } = require('./helpers/runtime-source.cjs');

const source = file => fs.readFileSync(path.join(runtimeRoot, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-3, `${message}: ${a} is not ${b}`);

//---------------------------------------------------------------------------------------------------------------------
// The Battle Room.

/** What a flash or Hide Target acts on: the calls, in order. */
function look() {
    const calls = [];
    return { calls, setBlendColor: color => calls.push(['blend', ...color]), hide: () => calls.push(['hide']), show: () => calls.push(['show']) };
}

/** A room with three figures a tile apart, the real camera maths, and a queue that makes the play without a graphics card. */
function room(animations) {
    const scope = { THREE, Reactor3D: { GpuEffects: { restoreDefault() {} } }, effekseer: {}, document: {}, $gameScreen: { flashes: [], startFlash(color, duration) { this.flashes.push([color, duration]); } } };
    scope.Reactor3D.effectAnchorWorld = (object, effect, out) => out.copy(object.position).add(new THREE.Vector3(...effect.anchor.offset));
    vm.runInNewContext(source('reactor_battle_room.js'), scope);
    const view = Object.create(scope.ReactorBattleRoomView.prototype);
    const camera = new THREE.PerspectiveCamera(40, 816 / 624, 0.1, 100);
    camera.position.set(0, 2, 10); camera.lookAt(0, 1, 0); camera.updateMatrixWorld();
    const figure = x => ({ object: { position: new THREE.Vector3(x, 0, 0), rotation: { y: 0 }, userData: { glbSize: { x: 1, y: 2, z: 1 } } } });
    const sounds = [];
    Object.assign(view, {
        width: 816, height: 624, camera, sounds, screen: scope.$gameScreen,
        assets: { animation: id => animations[id], playSe: se => sounds.push(se.name) },
        models: new Map([['enemy:0', figure(-2)], ['enemy:1', figure(0)], ['enemy:2', figure(3.5)]]), billboards: new Map(), effectPlays: new Map(),
        queueEffect(id, owner, effect, transient) { this.effectPlays.set(id, { id, owner, effect, animation: this.assets.animation(effect.animation), world: new THREE.Vector3(), transient, age: 0 }); return true; },
        releaseContext() {}
    });
    return view;
}
const playOf = view => [...view.effectPlays.values()].at(-1);
/** Where a point is drawn, in pixels of the room's screen. */
const pixels = (view, world) => { const p = world.clone().project(view.camera); return { x: (p.x + 1) / 2 * view.width, y: (1 - p.y) / 2 * view.height }; };

test('in a room, a flash on the target starts on the frame it is set for, fades as on the battle screen, and the animation waits for it', () => {
    const view = room({ 1: { displayType: 0, soundTimings: [], flashTimings: [{ frame: 3, duration: 4, color: [255, 128, 0, 200] }] } });
    const target = look();
    assert.ok(view.playAnimationOn(['enemy:0'], 1, {}, [target]));
    const play = playOf(view);
    for (let frame = 0; frame < 3; frame++) view.advanceCue(play, 1);
    assert.deepEqual(target.calls, [], 'frames 0 to 2: nothing yet');
    view.advanceCue(play, 1);
    assert.deepEqual(target.calls, [['blend', 255, 128, 0, 150]], 'frame 3: the colour, a quarter faded (Sprite_Animation.updateFlash)');
    assert.equal(view.cueOver(play), false, 'not over while it flashes');
    for (let frame = 0; frame < 3; frame++) view.advanceCue(play, 1);
    assert.deepEqual(target.calls.map(call => call[4]), [150, 100, 50, 0], 'down to nothing in its four frames');
    view.advanceCue(play, 1);
    assert.equal(target.calls.length, 4, 'and no more after');
    assert.equal(view.cueOver(play), true);
    assert.deepEqual(view.screen.flashes, [], 'the screen did not flash');
});

test('in a room, a flash of the screen is the game\'s own, and Hide Target hides the figure\'s sprite for as long as it says', () => {
    const view = room({ 1: { displayType: 0, soundTimings: [{ frame: 0, se: { name: 'Bell' } }], flashTimings: [{ frame: 1, duration: 9, color: [255, 255, 255, 170], scope: 2 }, { frame: 2, duration: 3, color: [0, 0, 0, 0], scope: 3 }] } });
    const target = look();
    view.playAnimationOn(['enemy:1'], 1, {}, [target]);
    const play = playOf(view);
    view.advanceCue(play, 1);
    assert.deepEqual(view.screen.flashes, []);
    view.advanceCue(play, 1);
    assert.deepEqual(plain(view.screen.flashes), [[[255, 255, 255, 170], 9]], 'frame 1: $gameScreen.startFlash, once');
    assert.deepEqual(target.calls, [], 'the target is not tinted by a flash of the screen');
    for (let frame = 0; frame < 3; frame++) view.advanceCue(play, 1);
    assert.deepEqual(target.calls, [['hide'], ['hide'], ['show']], 'hidden from frame 2, back three frames on');
    assert.equal(view.cueOver(play), true);
    assert.deepEqual(view.sounds, ['Bell']);
    // Cut short while hidden and flashing: nobody is left that way.
    const cut = room({ 1: { displayType: 0, soundTimings: [], flashTimings: [{ frame: 0, duration: 30, color: [255, 0, 0, 255] }, { frame: 0, duration: 30, color: [0, 0, 0, 0], scope: 3 }] } });
    const left = look();
    cut.playAnimationOn(['enemy:1'], 1, {}, [left]);
    cut.advanceCue(playOf(cut), 1);
    cut.stopEffect(playOf(cut));
    assert.deepEqual(left.calls.slice(-2), [['show'], ['blend', 0, 0, 0, 0]]);
});

test('in a room, an animation set to the centre of its targets or of the screen is one effect with one set of sounds, placed there', () => {
    const sounds = [{ frame: 0, se: { name: 'Boom' } }, { frame: 2, se: { name: 'Crack' } }];
    const view = room({
        1: { displayType: 1, soundTimings: sounds, flashTimings: [{ frame: 1, duration: 2, color: [255, 255, 255, 255] }] },
        2: { displayType: 2, soundTimings: sounds, flashTimings: [] },
        3: { displayType: 1, alignBottom: true, soundTimings: [], flashTimings: [] }
    });
    const keys = ['enemy:0', 'enemy:1', 'enemy:2'], targets = [look(), look(), look()];
    assert.ok(view.playAnimationOn(keys, 1, {}, targets));
    assert.equal(view.effectPlays.size, 1, 'one effect for the three');
    const play = playOf(view);
    for (let frame = 0; frame < 4; frame++) view.advanceCue(play, 1);
    assert.deepEqual(view.sounds, ['Boom', 'Crack'], 'each sound once');
    assert.deepEqual(targets.map(target => target.calls.length), [2, 2, 2], 'its flash on every target');
    view.cueCentre(play);
    assert.deepEqual(play.world.toArray(), [0.5, 1, 0], 'the centre of the three, at mid-height');
    // The centre of the screen: the middle of the view, as deep as the targets are.
    view.effectPlays.clear();
    view.playAnimationOn(keys, 2, {}, targets);
    const screen = playOf(view);
    view.cueCentre(screen);
    const at = pixels(view, screen.world);
    near(at.x, 408, 'across'); near(at.y, 312, 'down');
    const depth = point => point.clone().project(view.camera).z;
    near(depth(screen.world), depth(new THREE.Vector3(0.5, 1, 0)), 'as deep as the centre of the targets');
    // Align Bottom: the centre of their feet.
    view.effectPlays.clear();
    view.playAnimationOn(keys, 3, {}, targets);
    view.cueCentre(playOf(view));
    assert.deepEqual(playOf(view).world.toArray(), [0.5, 0, 0]);
    // Each target (the default) is not grouped: the caller plays it once for each.
    view.effectPlays.clear();
    view.playAnimationOn(['enemy:0'], 1, {}, [look()]);
    const single = room({ 1: { displayType: 0, soundTimings: [], flashTimings: [] } });
    single.playAnimationOn(['enemy:0'], 1, {}, [look()]);
    assert.equal(playOf(single).group, undefined);
});

test('in a room, Offset X and Y move the effect that many pixels of the screen, Y down', () => {
    const view = room({});
    const world = new THREE.Vector3(-2, 1, 0), before = pixels(view, world);
    view.cueShift(world, 40, -25);
    const after = pixels(view, world);
    near(after.x - before.x, 40, 'to the right');
    near(after.y - before.y, -25, 'and up');
    const text = source('reactor_battle_room.js');
    assert.match(text, /if\(play\.transient&&\(a\.offsetX\|\|a\.offsetY\)\)this\.cueShift\(play\.world,a\.offsetX\|\|0,a\.offsetY\|\|0\);/, 'a battle animation\'s own offset, each frame it is placed');
    assert.match(text, /if\(play\.group\)this\.cueCentre\(play\);/);
    assert.match(text, /if\(play\.transient&&!this\.effectsPaused\)this\.advanceCue\(play,this\.effectsDelta\?\?1\);/, 'its timings run on the room\'s own clock');
});

test('a sequence\'s animation step plays a room animation once for each target, or once for them all, and hands it their sprites', () => {
    const text = source('reactor_battle_presentation.js');
    assert.match(text, /groups=record&&!record\.frames&&record\.displayType>0\?\[targetsList\]:targetsList\.map\(battler=>\[battler\]\)/);
    assert.match(text, /room\.playAnimationOn\(keys,step\.animationId,step\.animationTransform,looks\)/);
    assert.match(text, /const main=sprite\?\._mainSprite\|\|sprite;return sprite&&\{setBlendColor:color=>main\.setBlendColor\?\.\(color\),\.\.\.\(main\.setHitFlash\?\{setHitFlash:\(flash,owner\)=>main\.setHitFlash\(flash,owner\),clearHitFlash:owner=>main\.clearHitFlash\(owner\)\}:\{\}\),hide:\(\)=>sprite\.hide\?\.\(\),show:\(\)=>sprite\.show\?\.\(\)\}/, 'the blend colour and visibility P.mirrorSpriteLook gives the figure');
});

//---------------------------------------------------------------------------------------------------------------------
// A battle on the map.

/** One method of the battle screen's animation sprite, verbatim. */
function animationMethod(name) {
    const text = source('reactor_sprites.js'), head = `Sprite_Animation.prototype.${name} = function(`;
    const start = text.indexOf(head);
    assert.ok(start >= 0, name);
    return text.slice(start, text.indexOf('\n};\n', start) + 4);
}

/** The fight world with a map scene of stand-in sprites, and the battle screen's own timing and placing of an animation. */
function mapWorld() {
    const w = fightWorld({ events: [1, 2, 3].map(id => event(id, 2 + id * 2, 4, { note: `<unit: enemy ${id}>` })) });
    vm.runInContext(`
        Point = function(x, y) { this.x = x || 0; this.y = y || 0; };
        PIXI = { TextureSource: true };
        const flat = { apply: point => new Point(point.x, point.y), applyInverse: (point, out) => { out.x = point.x; out.y = point.y; return out; } };
        Sprite = function() { this.x = 0; this.y = 0; this.visible = true; this.parent = null; this.children = []; this.scale = { x: 1, y: 1 }; this.worldTransform = flat; this.calls = []; };
        Sprite.prototype.addChild = function(child) { child.parent = this; this.children.push(child); };
        Sprite.prototype.removeChild = function(child) { child.parent = null; this.children.splice(this.children.indexOf(child), 1); };
        Sprite.prototype.destroy = function() {};
        Sprite.prototype.setBlendColor = function(color) { this.calls.push(["blend", ...color]); };
        Sprite.prototype.hide = function() { this.visible = false; this.calls.push(["hide"]); };
        Sprite.prototype.show = function() { this.visible = true; this.calls.push(["show"]); };
        Sprite_Animation = function() { Sprite.call(this); this._frameIndex = 0; this._flashDuration = 0; this._flashColor = [0, 0, 0, 0]; this._maxTimingFrames = 0; this._playing = true; };
        Sprite_Animation.prototype = Object.create(Sprite.prototype);
        Sprite_Animation.prototype.setup = function(targets, animation) {
            this._targets = targets; this._animation = animation;
            for (const timing of animation.soundTimings.concat(animation.flashTimings)) this._maxTimingFrames = Math.max(this._maxTimingFrames, timing.frame);
        };
        Sprite_Animation.prototype.update = function() { this.updateMain(); this.updateFlash(); };
        Sprite_Animation.prototype.isPlaying = function() { return this._playing; };
        ${['updateMain', 'processSoundTimings', 'processFlashTimings', 'checkEnd', 'updateFlash', 'targetPosition', 'targetSpritePosition'].map(animationMethod).join('\n')}
        played = [];
        AudioManager.playSe = se => played.push(se.name);
        $gameScreen = { flashes: [], startFlash(color, duration) { this.flashes.push([color, duration]); } };
        spriteset = { _effectsContainer: new Sprite(), _animationSprites: [], pictures: new Map(),
            findTargetSprite(character) { if (!this.pictures.has(character)) this.pictures.set(character, new Sprite()); return this.pictures.get(character); },
            removeAnimation(sprite) { this._animationSprites.splice(this._animationSprites.indexOf(sprite), 1); } };
        SceneManager._scene = { _spriteset: spriteset };
        $dataAnimations = [null,
            { displayType: 0, offsetX: 0, offsetY: 0, soundTimings: [], flashTimings: [{ frame: 2, duration: 2, color: [255, 0, 0, 200] }, { frame: 3, duration: 2, color: [0, 0, 0, 0], scope: 3 }] },
            { displayType: 2, offsetX: 0, offsetY: 0, soundTimings: [{ frame: 0, se: { name: "Boom" } }], flashTimings: [{ frame: 1, duration: 5, color: [255, 255, 255, 255], scope: 2 }] },
            { displayType: 0, offsetX: 0, offsetY: 0, alignBottom: true, soundTimings: [], flashTimings: [] },
            { displayType: 1, offsetX: 12, offsetY: -7, soundTimings: [], flashTimings: [{ frame: 0, duration: 1, color: [0, 255, 0, 100] }] }];
    `, w);
    for (const file of ['reactor_target_flash.js', 'reactor_battle_data.js', 'reactor_battle_presentation.js', 'reactor_fight_stage.js']) vm.runInContext(source(file), w, { filename: file });
    return w;
}
/** One frame of the map's sprites: every animation, then the stage's anchors. */
const frame = w => { for (const sprite of [...w.spriteset._animationSprites]) sprite.update(); w.ReactorFight.Stage.updateAnchors(); };

test('on the map, a flash on the target and Hide Target reach the character\'s own sprite, on their frames', () => {
    const w = mapWorld(), S = w.ReactorFight.Stage, enemy = w.$gameMap.event(1), picture = w.spriteset.findTargetSprite(enemy);
    const entry = S.animate(enemy, 1, 'body');
    assert.ok(entry);
    assert.equal(entry.anchor.visible, false, 'the anchor itself stays unseen');
    frame(w); frame(w);
    assert.deepEqual(plain(picture.calls), [], 'frames 0 and 1: nothing yet');
    frame(w);
    assert.deepEqual(plain(picture.calls), [['blend', 255, 0, 0, 100]], 'frame 2: the flash, on the sprite the map draws');
    assert.equal(enemy.isTransparent(), false);
    frame(w);
    assert.deepEqual(plain(picture.calls.slice(1)), [['blend', 255, 0, 0, 0], ['hide']], 'frame 3: the flash out, the target hidden');
    assert.equal(enemy.isTransparent(), true, 'and its character transparent, which is what hides a model or a character a 3D map draws');
    frame(w);
    assert.deepEqual(plain(picture.calls.slice(3)), [['show']], 'two frames on it is back');
    assert.equal(enemy.isTransparent(), false);
    assert.equal(picture.visible, true);
});

test('on the map, a target cut short while hidden is back, a hidden character stays as it was, and a model takes the flash as its own', () => {
    const w = mapWorld(), S = w.ReactorFight.Stage, enemy = w.$gameMap.event(2), picture = w.spriteset.findTargetSprite(enemy);
    enemy.setTransparent(true);
    const entry = S.animate(enemy, 1, 'body');
    for (let i = 0; i < 4; i++) frame(w);
    assert.equal(picture.visible, false);
    entry.stop();
    frame(w);
    assert.equal(picture.visible, true, 'the sequence was skipped: shown again');
    assert.equal(enemy.isTransparent(), true, 'transparent before, transparent after');
    assert.equal(S._anchors.length, 0);
    // A unit drawn as a model: the model's own flash (Stage.flash's way), a frame of the animation's fade at a time.
    const holder = { object: {}, binding: {}, rules: [] };
    w.Reactor3D = { modelHolderFor: character => character === enemy ? holder : null };
    S.animate(enemy, 1, 'body');
    for (let i = 0; i < 3; i++) frame(w);
    assert.deepEqual(JSON.parse(JSON.stringify(holder.flash)), { color: [255, 0, 0, 100], duration: 1, t: 0 });
});

test('on the map, an animation set to the centre of the screen is started once for three characters, with one set of sounds', () => {
    const w = mapWorld(), S = w.ReactorFight.Stage, enemies = [1, 2, 3].map(id => w.$gameMap.event(id));
    assert.equal(S.animationForEach(w.$dataAnimations[1]), true);
    assert.equal(S.animationForEach(w.$dataAnimations[2]), false, 'the centre of the screen');
    assert.equal(S.animationForEach(w.$dataAnimations[4]), false, 'the centre of the targets');
    assert.equal(S.animationForEach({ frames: [], position: 3 }), false, 'a sheet animation on the screen');
    assert.equal(S.animationForEach({ frames: [], position: 1 }), true);
    const entry = S.animate(enemies[0], 2, 'body', undefined, enemies.slice(1));
    assert.equal(w.spriteset._animationSprites.length, 1, 'one animation');
    assert.equal(w.spriteset._animationSprites[0]._targets.length, 3, 'on the three of them');
    assert.equal(S._anchors.length, 3, 'each anchor follows its own character');
    for (let i = 0; i < 3; i++) frame(w);
    assert.deepEqual([...w.played], ['Boom'], 'its sound once');
    assert.equal(w.$gameScreen.flashes.length, 1, 'its flash of the screen once');
    const at = w.spriteset._animationSprites[0].targetPosition();
    assert.deepEqual([at.x, at.y], [408, 312]);
    entry.stop();
    frame(w);
    assert.equal(S._anchors.length, 0, 'all three anchors go with it');
    // The step that starts it asks which kind it is.
    const text = source('reactor_fight_stage.js');
    assert.match(text, /const each = Stage\.animationForEach\(\$dataAnimations\[id\]\)/);
    assert.match(text, /: \[Stage\.animate\(characters\[0\], id, whereOf\(characters\[0\]\), state\.struck\.get\(characters\[0\]\), characters\.slice\(1\)\)\];/);
    // The centre of the targets: one animation between them, moved by its offset; its flash on each.
    const group = S.animate(enemies[0], 4, 'body', undefined, enemies.slice(1)), sprite = w.spriteset._animationSprites[0];
    const middle = sprite.targetPosition(), anchors = sprite._targets;
    near(middle.x, anchors.reduce((sum, anchor) => sum + anchor.x, 0) / 3, 'between the three');
    frame(w);
    assert.deepEqual(enemies.map(enemy => w.spriteset.findTargetSprite(enemy).calls.length), [1, 1, 1]);
    group.stop();
});

test('on the map, the anchor on a whole body is as tall as the body: the middle by default, the feet with Align Bottom; a struck point stays a point', () => {
    const w = mapWorld(), S = w.ReactorFight.Stage, enemy = w.$gameMap.event(1), th = w.$gameMap.tileHeight();
    const middle = S.animate(enemy, 1, 'body'), feet = S.animate(enemy, 3, 'body'), struck = S.animate(enemy, 3, 'body', 0.9);
    const where = entry => { const at = entry.sprite.targetPosition(); return [at.x, at.y]; };
    const ground = S.screenOf(enemy._realX, enemy._realY, 0, {});
    assert.equal(middle.anchor.height, 1.5 * th, 'a character and a half tiles tall');
    assert.deepEqual(where(middle), [ground.x, ground.y - 0.75 * th], 'on its middle, where it played before');
    assert.deepEqual(where(feet), [ground.x, ground.y], 'Align Bottom: on its feet');
    assert.equal(struck.anchor.height, 0);
    assert.deepEqual(where(struck), [ground.x, Math.round(ground.y - 0.9 * th)], 'where the shot struck, whatever the animation says');
});
