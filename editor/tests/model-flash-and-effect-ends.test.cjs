'use strict';
// A hit flash on a model runs whatever else the model does; what loops on a model ends when the model is taken off a
// map that goes on; a shot's materials are shared, shot after shot; a Battle Room figure wears the flash and the glow
// its battler has; and the effects drawn in the 3D scene slow with the battle.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');
const R = require(path.join(root, 'runtime', 'reactor_3d.js'));
global.self = global; global.window = global;
require(path.join(root, 'runtime', 'libs', 'three.js'));
const THREE = global.THREE;
const text = name => fs.readFileSync(path.join(root, 'runtime', 'reactor_' + name + '.js'), 'utf8').replace(/\r\n/g, '\n');

async function onMap(run) {
    const saved = { graphics: global.Graphics, map: global.$dataMap, loadModel: R.loadModel, sidecar: R.loadModelSidecar };
    const template = new THREE.Group();
    template.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial({ color: 0x336699 })));
    template.userData.glbSize = { x: 1, y: 2, z: 1 };
    try {
        global.Graphics = { frameCount: 1, width: 816, height: 624 };
        global.$dataMap = { width: 20, height: 20, events: [null, { id: 1, pages: [{}] }],
            reactor3d: { events: { 1: { 0: { name: 'FlashCrate', size: 2 } } } } };
        R.loadModel = () => Promise.resolve(template);
        R.loadModelSidecar = () => Promise.resolve(null);
        const scene = Object.create(R.MapScene.prototype);
        Object.assign(scene, { _scene: new THREE.Scene(), _materials: [], _mapData: global.$dataMap });
        const crate = { _eventId: 1, _pageIndex: 0, _x: 3, _y: 4, _realX: 3, _realY: 4, _direction: 2,
            event() { return $dataMap.events[1]; }, eventId() { return 1; }, direction() { return 2; },
            isMoving: () => false, isTransparent: () => false, isDashing: () => false };
        const sync = list => { Graphics.frameCount++; scene.syncCharacterModels(list || [crate]); };
        sync();
        await new Promise(resolve => setImmediate(resolve));
        sync();
        const holder = scene._modelInstances.get('e1');
        assert.ok(holder && holder.object, 'the crate stands on the map');
        await run({ scene, crate, holder, sync });
    } finally {
        global.Graphics = saved.graphics; global.$dataMap = saved.map;
        R.loadModel = saved.loadModel; R.loadModelSidecar = saved.sidecar;
        for (const key of Object.keys(R._glbCache)) if (R._glbCache[key] && R._glbCache[key].template === template) delete R._glbCache[key];
    }
}

test('a flash on a model with no animation and no effect of its own is shown, fades and ends', () => onMap(({ holder, sync }) => {
    for (let i = 0; i < 40; i++) sync();   // It stands still: its syncs are strided from here.
    const color = () => { let found = null; holder.object.traverse(child => { if (child.material) found = child.material.color.getHex(); }); return found; };
    const plain = color();
    holder.flash = { color: [255, 0, 0, 255], duration: 6, t: 0 };
    const seen = new Set();
    for (let i = 0; i < 7; i++) { sync(); seen.add(color()); }
    assert.ok(seen.size > 4, 'every frame of it is a colour of its own');
    assert.equal(holder.flash, null, 'over after its frames');
    assert.equal(color(), plain);
}));

test('what loops on an erased event ends with it; what was played once goes to its end and lets go there', () => onMap(({ holder, sync }) => {
    const saved = { stop: R.EffekseerScene.stop, manager: global.SceneManager, media: global.RPGReactorMediaSurfaces };
    const stopped = [], videos = [];
    const container = { kids: new Set(), removeChild(child) { this.kids.delete(child); child.parent = null; } };
    const place = child => { child.parent = container; container.kids.add(child); return child; };
    const play = (name, loop) => ({ effect: { name }, loop, fx3d: { name }, standIn: place({}), character: {},
        sprite: place({ destroyed: false, destroy() { this.destroyed = true; } }) });
    try {
        R.EffekseerScene.stop = fx => { stopped.push(fx.name); };
        global.SceneManager = { _scene: { _spriteset: { removeAnimation(sprite) { container.removeChild(sprite); sprite.destroy(); } } } };
        global.RPGReactorMediaSurfaces = { manager: { stop: ({ id }) => videos.push(id) } };
        const fire = play('fire', true), blast = play('blast', false);
        holder.anchored = [fire, blast];
        holder.effects = [{ name: 'screen', type: 'video', trigger: 'always' }, { name: 'clip', type: 'video', trigger: 'action' }];
        holder.videos = { screen: 'v1', clip: 'v2' };
        sync([]);
        assert.deepEqual(stopped, ['fire']);
        assert.equal(fire.sprite.destroyed, true);
        assert.equal(blast.sprite.destroyed, false, 'the blast of an event erased at once is seen to its end');
        assert.deepEqual(videos, ['v1']);
        SceneManager._scene._spriteset.removeAnimation(blast.sprite);
        assert.deepEqual(stopped, ['fire', 'blast']);
        assert.equal(container.kids.size, 0, 'nothing of either is left');
    } finally {
        R.EffekseerScene.stop = saved.stop; global.SceneManager = saved.manager; global.RPGReactorMediaSurfaces = saved.media;
    }
}));

test('two hundred shots of one model keep one set of materials on the map', async () => {
    const source = text('fight_stage');
    const cut = name => { const at = source.indexOf('    Stage.' + name + ' = function('); return source.slice(at, source.indexOf('\n    };\n', at) + 7); };
    const template = new THREE.Group();
    template.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    template.userData.glbSize = { x: 1, y: 1, z: 1 };
    const group = new THREE.Group(), scene = { _materials: [], _modelsGroup: group, modelsGroup: () => group };
    const reactor = Object.assign(Object.create(R), { loadModel: () => Promise.resolve(template), loadModelSidecar: () => Promise.resolve(null) });
    const Stage = { mapScene: () => scene, projectileSpec: () => ({ name: 'Arrow', size: 1 }) };
    vm.runInNewContext(cut('makeBody') + cut('dropBody'), { Stage, THREE, Promise, reactor3d: () => reactor, number: value => Number(value) || 0 });
    for (let i = 0; i < 200; i++) {
        const body = Stage.makeBody({ iconSource: 'model' }, null, null);
        await Promise.resolve(); await Promise.resolve(); await new Promise(resolve => setImmediate(resolve));
        assert.ok(body.object, 'it flies');
        Stage.dropBody(body);
    }
    assert.equal(scene._materials.length, 1);
    assert.equal(group.children.length, 0);
});

test('a Battle Room figure wears an actor\'s stock flash and an enemy\'s glow as it collapses', () => {
    const context = { ReactorBattleData: require('../src/battle/BattleData.js'), DataManager: { isDatabaseLoaded: () => true },
        THREE: { AdditiveBlending: 2, NormalBlending: 1 } };
    vm.runInNewContext(text('battle_presentation'), context);
    const P = context.ReactorBattlePresentation;
    const material = { opacity: 1, transparent: false, blending: 1, userData: {} }, mesh = { material };
    const object = { visible: true, traverse(fn) { fn(this); fn(mesh); } }, battler = { isAppeared: () => true, isDead: () => false };
    const wears = () => ({ ...material.userData.rrBlend.value });
    // Sprite_Actor takes the flash; what is drawn is its _mainSprite, whose own colour stays clear.
    const main = { color: [0, 0, 0, 0], blendMode: 'normal', getBlendColor() { return this.color; } };
    const actor = { _mainSprite: main, opacity: 255, blendMode: 'normal', color: [255, 0, 0, 255], getBlendColor() { return this.color; } };
    P.mirrorSpriteLook(actor, battler, { object });
    assert.deepEqual(wears(), { x: 1, y: 0, z: 0, w: 1 });
    main.color = [0, 0, 255, 255];
    P.mirrorSpriteLook(actor, battler, { object });
    assert.deepEqual(wears(), { x: 0, y: 0, z: 1, w: 1 }, 'a step\'s colour on the picture itself comes first');
    main.color = actor.color = [0, 0, 0, 0];
    P.mirrorSpriteLook(actor, battler, { object });
    assert.equal(wears().w, 0);
    // The engine's sprite is given 1 and answers "add".
    const source = text('core_display'), at = source.indexOf('const _MZ_BLEND_NUM_TO_STR');
    const normal = vm.runInNewContext(source.slice(at, source.indexOf('\n};\n', source.indexOf('_normalizeBlendMode = function', at)) + 4) + '\n_normalizeBlendMode');
    const enemy = { opacity: 64, _effectType: 'collapse', blendMode: normal(1), getBlendColor: () => [255, 128, 128, 128] };
    P.mirrorSpriteLook(enemy, battler, { object });
    assert.equal(material.blending, 2);
    enemy.blendMode = normal(0);
    P.mirrorSpriteLook(enemy, battler, { object });
    assert.equal(material.blending, 1);
});

test('effects drawn in the 3D scene step with the battle\'s speed, as those on the overlay do', () => {
    const source = text('3d_effects'), start = source.indexOf('    update(step) {\n        try {\n            for (const entry of this._runtime');
    const G = vm.runInNewContext('({ restoreDefault() {}, _runtime: new Map(),\n' + source.slice(start, source.indexOf('\n    },\n', start) + 7) + '})');
    const context = () => ({ stepped: 0, _makeContextCurrent() {}, update(frames) { this.stepped += frames || 1; } });
    const room = context(), overlay = context();
    G._runtime.set({}, { disposed: false, gl: { isContextLost: () => false }, context: room });
    const managers = text('managers'), from = managers.indexOf('SceneManager.updateEffekseer = function() {');
    const SceneManager = { isGameActive: () => true };
    vm.runInNewContext(managers.slice(from, managers.indexOf('\n};\n', from) + 4), { SceneManager, Graphics: { effekseer: overlay }, Reactor3D: { GpuEffects: G } });
    SceneManager.updateEffekseer();
    assert.deepEqual([overlay.stepped, room.stepped], [1, 1]);
    // As Scene_Battle's and the fight director's wrappers slow it.
    const update = overlay.update;
    overlay.update = function(frames) { return update.call(this, (frames || 1) * 0.4); };
    SceneManager.updateEffekseer();
    assert.deepEqual([overlay.stepped, room.stepped], [1.4, 1.4]);
});
