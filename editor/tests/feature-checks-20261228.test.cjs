'use strict';
// Runtime 20261228.1: four things of 0.99.8.7 that did not work as meant.
//   events that rest       a walk that ends mid-pose, a page that turns, a plugin's own update
//   mirrors on WebGPU      the renderer is given back its target after the reflection is drawn
//   an interface layer     closed by its button: stays closed through the menu, opens when asked for again
//   a video layer          goes on from where it was after the menu
const { fakeRenderer } = require('./helpers/fake-renderer.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { followerWorld } = require('./helpers/follower-world.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');

// ---------------------------------------------------------------------------------------------------------------
// Events that rest
// ---------------------------------------------------------------------------------------------------------------

const image = { characterName: 'Actor1', characterIndex: 0, direction: 2, pattern: 1, tileId: 0 };
const pageOf = extra => Object.assign({ conditions: { actorId: 1, actorValid: false, itemId: 1, itemValid: false, selfSwitchCh: 'A', selfSwitchValid: false,
    switch1Id: 1, switch1Valid: false, switch2Id: 1, switch2Valid: false, variableId: 1, variableValid: false, variableValue: 0 },
    directionFix: false, image, list: [{ code: 0, indent: 0, parameters: [] }], moveFrequency: 3, moveRoute: { list: [{ code: 0 }], repeat: true, skippable: false, wait: false },
    moveSpeed: 4, moveType: 0, priorityType: 1, stepAnime: false, through: false, trigger: 0, walkAnime: true }, extra);
const npc = (id, ...pages) => ({ id, name: 'E' + id, note: '', x: 20 + id, y: 20, pages });

/** The map alone, tick by tick, as Game_Map.update runs its events. */
function town(events) {
    const ctx = followerWorld({ events });
    const run = code => vm.runInContext(code, ctx);
    return { run, ctx, tick(times = 1) { for (let i = 0; i < times; i++) run('Graphics.frameCount++; $gameMap.updateEvents();'); } };
}

test('an event whose scripted walk has ended comes to stand at once, not a step a second', () => {
    const map = town([npc(1, pageOf()), npc(2, pageOf())]);
    map.tick(130);
    map.run('$gameMap.event(1).moveStraight(2); $gameMap.event(1)._pattern = 3; $gameMap.event(1)._animationCount = 0;');
    let frames = 0;
    while (frames < 400 && !map.run('!$gameMap.event(1).isMoving() && $gameMap.event(1).isOriginalPattern()')) { map.tick(); frames++; }
    assert.ok(frames < 60, `standing after ${frames} frames`);
});

test('an event that rested moves on the frame after its page turns to one with a stepping animation', () => {
    const turned = pageOf({ stepAnime: true });
    turned.conditions = Object.assign({}, turned.conditions, { switch1Valid: true, switch1Id: 5 });
    const map = town([npc(1, pageOf(), turned), npc(2, pageOf())]);
    map.tick(130);
    map.run('$gameSwitches._data[5] = true; $gameMap.event(1).refresh();');
    assert.equal(map.run('$gameMap.event(1)._stepAnime'), true);
    let frames = 0;
    while (frames < 400 && map.run('$gameMap.event(1).isOriginalPattern()')) { map.tick(); frames++; }
    assert.ok(frames < 40, `first step after ${frames} frames`);
});

test('standing events rest in a plain game; a plugin that changed how events update has every update', () => {
    const plain = town([npc(1, pageOf())]);
    plain.run('PluginManager.setup([]); updates = 0; $gameMap.event(1).update = function() { updates++; return Game_Event.prototype.update.call(this); };');
    plain.tick(121);
    assert.ok(plain.run('updates') <= 4, `the engine's own events rest: ${plain.run('updates')} of 121`);

    const modded = town([npc(1, pageOf())]);
    // As the game does it: the engine notes its own steps, then the plugins load.
    modded.run(`PluginManager.setup([]); updates = 0;
        { const base = Game_Event.prototype.update; Game_Event.prototype.update = function() { updates++; base.call(this); }; }`);
    modded.tick(121);
    assert.equal(modded.run('updates'), 121);
});

// ---------------------------------------------------------------------------------------------------------------
// Mirrors on WebGPU
// ---------------------------------------------------------------------------------------------------------------

test('a room with a mirror: after the reflection the renderer has its own target and draw function back, and draws again next frame, and the party stands in the glass', () => {
    const kept = { THREE: global.THREE, SceneManager: global.SceneManager };
    require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
    const T = global.THREE;
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const sn = R.WebGPU.SceneNodes, mirror = R.WebGPU.PlanarMirror;
    const names = ['_ready', 'mirrors', 'mirrorGain'];
    const before = Object.fromEntries(names.map(name => [name, sn[name]])), panels = R.mirrorPanels, had = Object.assign({}, mirror);
    try {
        if (!T.RenderTarget) T.RenderTarget = T.WebGLRenderTarget;
        const slot = () => ({ on: { value: 0 }, mat: { value: new T.Matrix4() }, plane: { value: new T.Vector4() }, rect: { value: new T.Vector4() } });
        Object.assign(sn, { _ready: true, mirrors: [slot(), slot(), slot(), slot()], mirrorGain: { value: 1 } });
        Object.assign(mirror, { _enabled: true, _capturing: false });
        const glass = new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial());
        glass.updateMatrixWorld(true);
        const list = [{ normal: new T.Vector3(0, 0, 1), d: 0, area: 4, box: new T.Box3(new T.Vector3(-1, -1, -0.1), new T.Vector3(1, 1, 0.1)) }];
        list.flatShare = 1;
        R.mirrorPanels = () => list;
        const scene = new T.Scene(), camera = new T.PerspectiveCamera(50, 16 / 9, 0.1, 100);
        camera.position.set(0, 0, 5);
        camera.updateMatrixWorld(true);
        global.SceneManager = { _scene: { _spriteset: { _reactor3d: { scene: { scene: () => scene, mirrorCandidates: () => [glass] } } } } };
        const screen = { screen: true }, own = () => {}, copies = [];
        const backend = { get: texture => ({ texture }), device: { createCommandEncoder: () => ({ copyTextureToTexture: (...copy) => copies.push(copy), finish: () => ({}) }), queue: { submit() {} } } };
        const renderer = fakeRenderer(T, { target: screen, backend });
        renderer.setRenderObjectFunction(own);
        for (let frame = 1; frame <= 2; frame++) {
            const before = renderer.drawn.length;
            mirror.update(renderer, scene, camera);
            assert.ok(renderer.drawn.length > before, 'the reflection is drawn every frame');
            assert.ok(renderer.drawn.every(draw => draw.target && draw.target !== screen), 'into a picture of its own');
            assert.equal(renderer.getRenderTarget(), screen, 'the scene is drawn to the screen again');
            assert.equal(renderer.getRenderObjectFunction(), own);
            assert.equal(mirror._capturing, false);
            assert.ok(mirror.active(), 'and the glass shows it');
        }
        // Seen through the player's own eyes the party is hidden, but the glass shows it; a far crowd it leaves out.
        const party = new T.Object3D(), crowd = new T.Object3D(), seen = [];
        party.visible = false;
        Object.assign(global.SceneManager._scene._spriteset._reactor3d.scene, { mirrorOnlyHidden: () => [party], mirrorHidden: () => [crowd] });
        renderer.onRender = () => { seen.push([party.visible, crowd.visible]); };
        mirror.update(renderer, scene, camera);
        assert.ok(seen.length && seen.every(([shown, left]) => shown && !left), 'the party in the glass, the crowd not');
        assert.deepEqual([party.visible, crowd.visible], [false, true], 'and both are as they were for the eye itself');
    } finally {
        Object.assign(sn, before);
        R.mirrorPanels = panels;
        Object.assign(mirror, had);
        global.THREE = kept.THREE;
        global.SceneManager = kept.SceneManager;
    }
});

// ---------------------------------------------------------------------------------------------------------------
// The screen's effects over a WebGPU world, which is a canvas of its own behind PIXI's
// ---------------------------------------------------------------------------------------------------------------

/** A 3D map drawn behind the stage: PIXI's renderer, the spriteset and the world's canvas, as far as WebGPU.Stage asks. */
function stagedMap(run) {
    const names = ['Graphics', 'SceneManager', 'ColorFilter', 'PIXI'], kept = names.map(name => global[name]);
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js')), W = R.WebGPU, Stage = W.Stage;
    const had = Object.assign({}, Stage), owner = W._directOwner;
    try {
        class ColorFilter {
            constructor(keep = 1, r = 0, g = 0, b = 0) { this.enabled = true; this.matrix = [keep, 0, 0, 0, r, 0, keep, 0, 0, g, 0, 0, keep, 0, b, 0, 0, 0, 1, 0]; }
        }
        const background = { alpha: 0, laid: [0, 0, 0], color: { setValue(v) { background.laid = v; } } };
        const pixi = { background, state: { mode: '', setBlendMode(mode) { this.mode = mode; } } };
        const canvas = { style: {} }, viewport = { _webgpu: true, _canvas: canvas }, scene3d = {};
        class Matrix {
            identity() { return Object.assign(this, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }); }
            applyInverse(p, out) { return out.set((p.x - this.tx) / this.a, (p.y - this.ty) / this.d); }
        }
        class Point { set(x, y) { this.x = x; this.y = y; return this; } }
        // Where the world's picture would stand in the stage: with the spriteset.
        const pass = { directWebGPU: true, sprite: { getGlobalTransform: m => Object.assign(m, { a: spriteset.zoom, d: spriteset.zoom, tx: spriteset.x, ty: spriteset.y }) } };
        const toned = new ColorFilter();
        const spriteset = { x: 0, y: 0, zoom: 1, filters: [], _baseColorFilter: toned, _baseSprite: { filters: [toned] }, _reactor3dBelow: pass, _reactor3d: { viewport, scene: scene3d },
            createReactor3DSprite() { pass.directWebGPU = !this._rrWorldInStage; }, drawReactor3D() {} };
        const scene = { _spriteset: spriteset, filters: [] };
        global.ColorFilter = ColorFilter;
        global.SceneManager = { _scene: scene };
        global.PIXI = { Matrix, Point };
        global.Graphics = { _app: { renderer: pixi }, _realScale: 2, width: 100, height: 50, _compositing: false };
        W._directOwner = spriteset;
        Object.assign(Stage, { _composites: 0, _neededAt: -Infinity, _blended: false, _watched: null, _laid: undefined, _at: 0 });
        run({ W, Stage, ColorFilter, background, pixi, canvas, viewport, spriteset, scene });
    } finally {
        Object.assign(Stage, had);
        W._directOwner = owner;
        names.forEach((name, i) => { if (kept[i] === undefined) delete global[name]; else global[name] = kept[i]; });
    }
}

test('a fade, a flash, a shake and a zoom reach the 3D world on WebGPU, and a room drawn after them leaves them there', () => {
    stagedMap(({ W, Stage, ColorFilter, background, canvas, viewport, spriteset, scene }) => {
        Stage.beforeComposite();
        assert.equal(background.alpha, 0, 'nothing over the world');
        // A flash on the spriteset, under a half faded screen.
        spriteset.filters = [new ColorFilter(0.5, 0.5, 0, 0)];
        scene.filters = [new ColorFilter(0.5)];
        Stage.beforeComposite();
        assert.equal(background.alpha, 0.75);
        assert.deepEqual(background.laid, [0.25, 0, 0]);
        W.ensureDirectComposite(viewport, spriteset);
        assert.equal(background.alpha, 0.75, 'the world drawn between two composites does not take the fade away');
        spriteset.x = 7;
        Stage.beforeComposite();
        assert.equal(canvas.style.transform, 'matrix(1, 0, 0, 1, 14, 0)', 'at the size the game is shown at');
        assert.equal(canvas.style.clipPath, 'polygon(-14.00px 0.00px, 186.00px 0.00px, 186.00px 100.00px, -14.00px 100.00px)', 'and cut at the edge of the game');
        Object.assign(spriteset, { zoom: 2, x: -10 });
        Stage.beforeComposite();
        assert.equal(canvas.style.transform, 'matrix(2, 0, 0, 2, -20, 0)', 'a zoom of the screen');
        spriteset.filters = scene.filters = [];
        Object.assign(spriteset, { zoom: 1, x: 0 });
        Stage.beforeComposite();
        assert.equal(background.alpha, 0);
        assert.equal(canvas.style.transform, '');
    });
});

test('an Add or Multiply picture, or a blur, has the WebGPU world under it in the same picture, for as long as it is there', () => {
    stagedMap(({ Stage, pixi, spriteset }) => {
        const composite = mode => {
            Stage.beforeComposite();
            global.Graphics._compositing = true;
            pixi.state.setBlendMode(mode);
            global.Graphics._compositing = false;
        };
        composite('normal');
        composite('normal');
        assert.ok(!spriteset._rrWorldInStage);
        assert.equal(pixi.state.mode, 'normal', 'PIXI sets its blend modes as before');
        composite('add');
        composite('normal');
        assert.equal(spriteset._rrWorldInStage, true);
        for (let i = 0; i < Stage.HOLD; i++) composite('normal');
        assert.equal(spriteset._rrWorldInStage, false, 'behind the stage again once nothing asks for it');
        spriteset.filters = [{ enabled: true }];
        composite('normal');
        assert.equal(spriteset._rrWorldInStage, true, 'a filter that is more than a colour');
    });
});

test('a room\'s background colour comes out as it was set, and tinted with the screen', () => {
    const { WebGPU } = require(path.join(repoRoot, 'runtime', 'reactor_3d.js')), sn = WebGPU.SceneNodes;
    const kept = [sn.tone, sn.toneActive], linear = v => ((v / 255 + 0.055) / 1.055) ** 2.4;
    const shown = () => { const c = WebGPU.encodeBackground({ r: linear(0x17), g: linear(0x1a), b: linear(0x21), a: 1 }); return [c.r, c.g, c.b].map(v => Math.round(v * 255)); };
    try {
        sn.tone = { value: { x: 0, y: 0, z: 0, w: 0 } };
        sn.toneActive = { value: 0 };
        assert.deepEqual(shown(), [0x17, 0x1a, 0x21]);
        sn.tone.value = { x: -1, y: 0.2, z: 0, w: 0 };
        sn.toneActive.value = 1;
        assert.deepEqual(shown(), [0, 0x1a + 51, 0x21]);
    } finally { [sn.tone, sn.toneActive] = kept; }
});

test('what is seen through in a bundled group is drawn with the other transparent things, after the sky', () => {
    const { WebGPU } = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    // three's own walk of a scene, as far as bundled groups go.
    const bundles = new Map(), data = new Map();
    const drawing = {
        _bundleDepth: 0,
        pushRenderItem(list, object, geometry, material, groupOrder, z) { list.push(object.name + ' ' + z); },
        project(object, camera, groupOrder, list, clipping) {
            if (!object.visible) return;
            if (object.isMesh && (this._bundleDepth > 0 || !object.away)) this.pushRenderItem(list, object, null, object.material, groupOrder, camera.x, null, clipping);
            if (object.isBundleGroup) {
                const bundle = renderer._bundles.get(object), kept = data.get(bundle);
                if (kept.version !== object.version) {
                    kept.version = object.version;
                    kept.list = [];
                    this._bundleDepth++;
                    for (const child of object.children) this.project(child, camera, groupOrder, kept.list, clipping);
                    this._bundleDepth--;
                }
                list.push('bundle: ' + kept.list.join(', '));
                return;
            }
            for (const child of object.children) this.project(child, camera, groupOrder, list, clipping);
        }
    };
    const renderer = {
        drawingPipeline: drawing,
        _bundles: { get(group) { if (!bundles.has(group)) { bundles.set(group, {}); data.set(bundles.get(group), {}); } return bundles.get(group); } },
        _bundleNeedsUpdate: (group, kept) => kept.version !== group.version,
        backend: { get: bundle => data.get(bundle) }
    };
    const node = (name, over, children = []) => { const made = { name, visible: true, children, ...over }; for (const child of children) child.parent = made; return made; };
    const mesh = (name, transparent, children) => node(name, { isMesh: true, material: { transparent } }, children);
    const roof = mesh('roof', false), cloud = mesh('cloud', true, [roof]), holder = node('holder', {}, [cloud]);
    const group = node('props', { isBundleGroup: true, version: 1 }, [mesh('rock', false), holder]);
    const scene = node('scene', {}, [group, mesh('sky', false)]);
    const drawn = x => { const list = []; drawing.project(scene, { x }, 0, list, null); return list; };
    WebGPU.Bundles.keepSolid(renderer);
    WebGPU.Bundles.keepSolid(renderer);
    assert.deepEqual(drawn(1), ['bundle: rock 1, roof 1', 'cloud 1', 'sky 1']);
    assert.deepEqual(drawn(2), ['bundle: rock 1, roof 1', 'cloud 2', 'sky 2'], 'the bundle is replayed, the cloud sorted anew');
    assert.deepEqual(cloud.children, [roof]);
    holder.visible = false;
    assert.deepEqual(drawn(3), ['bundle: rock 1, roof 1', 'sky 3'], 'hidden since');
    holder.visible = true;
    cloud.material = { transparent: false };
    group.version = 2;
    assert.deepEqual(drawn(4), ['bundle: rock 4, cloud 4, roof 4', 'sky 4'], 'solid now');
});

test('a WebGPU map that stands still draws its stage again while fog drifts, a cursor pulses or a plugin draws', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_core.js'), 'utf8');
    const block = source.slice(source.indexOf('Graphics._stageStill = function'), source.indexOf('/**', source.indexOf('Graphics._drawsAnew = function')));
    class TilingSprite {} class Window {} class Tilemap {} class ColorFilter {}
    const group = { _onRenderContainers: [], instructionSet: { instructions: [], instructionSize: 0 }, renderGroupChildren: [] };
    const Graphics = { changed: false, _frameChanged() { return this.changed; }, _app: { stage: { renderGroup: group } } };
    new Function('Graphics', 'TilingSprite', 'Window', 'Tilemap', 'ColorFilter', block)(Graphics, TilingSprite, Window, Tilemap, ColorFilter);
    const fog = Object.assign(new TilingSprite(), { globalDisplayStatus: 7, tilePosition: { x: 0, y: 0 }, origin: { x: 0, y: 0 } });
    const menu = Object.assign(new Window(), { globalDisplayStatus: 7, _windowskin: null, active: false, openness: 255, _cursorRect: { width: 40 } });
    group._onRenderContainers = [fog, menu, Object.assign(new Tilemap(), { globalDisplayStatus: 7 })];
    assert.equal(Graphics._stageStill(), true);
    fog.origin.x = 3;
    assert.equal(Graphics._stageStill(), false, 'the fog has drifted');
    fog.origin.x = 0;
    menu.active = true;
    assert.equal(Graphics._stageStill(), false, 'the cursor pulses');
    menu.active = false;
    group._onRenderContainers.push({ globalDisplayStatus: 7 });
    assert.equal(Graphics._stageStill(), false, 'something a plugin draws as it is shown');
    group._onRenderContainers.pop();
    group.instructionSet = { instructions: [{ renderPipeId: 'filter', filterEffect: { filters: [{ enabled: true }] } }], instructionSize: 1 };
    assert.equal(Graphics._stageStill(), false, 'a filter that may move by itself');
    group.instructionSet.instructionSize = 0;
    Graphics.changed = true;
    assert.equal(Graphics._stageStill(), false);
});

// ---------------------------------------------------------------------------------------------------------------
// Interface and video layers
// ---------------------------------------------------------------------------------------------------------------

/** The layers' module among stand-ins for the map, PIXI, a video element and the interface overlay of reactor_ui.js. */
function layersGame(layers) {
    const switches = {}, videos = [];
    class Node {
        constructor() { this.children = []; this.scale = { x: 1, y: 1 }; this.visible = true; this.alpha = 1; }
        addChild(child) { child.parent = this; this.children.push(child); return child; }
        removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }
        destroy() {}
    }
    function Spriteset_Map() { this._baseSprite = new Node(); this.createTilemap(); }
    Spriteset_Map.prototype.createTilemap = function() { this._tilemap = new Node(); };
    Spriteset_Map.prototype.update = function() {};
    Spriteset_Map.prototype.destroy = function() {};
    function Game_Map() {}
    Object.assign(Game_Map.prototype, { setup(id) { this.id = id; }, requestRefresh() {}, mapId() { return this.id; }, tileWidth: () => 48, tileHeight: () => 48, width: () => 20, height: () => 15,
        displayX: () => 0, displayY: () => 0, isLoopHorizontal: () => false, isLoopVertical: () => false });
    const ui = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_ui.js'), 'utf8');
    const from = ui.indexOf('    ReactorUI.createOverlay = function('), to = ui.indexOf('\n    };\n', ui.indexOf('        overlay.update();\n        return overlay;', from)) + 7;
    const context = vm.createContext({
        console, Spriteset_Map, Game_Map, Graphics: { width: 816, height: 624, frameCount: 0 }, SceneManager: { _scene: {} },
        $gameSwitches: { value: id => !!switches[id] }, $gameVariables: { value: () => 0 }, $gameMap: new Game_Map(), $dataMap: { rrImageLayers: layers },
        $dataUserInterfaces: [null, { id: 1 }],
        PIXI: { Container: Node, Sprite: Node, Texture: class { destroy() {} }, VideoSource: class { constructor(o) { this.resource = o.resource; } update() {} destroy() {} } },
        document: { createElement() {
            const video = { currentTime: 0, ended: false, paused: true, readyState: 4, plays: 0, refuse: false, pause() { this.paused = true; }, load() {}, removeAttribute() {},
                play() { this.plays++; if (video.refuse) return { catch(no) { no({ name: 'NotAllowedError' }); } }; if (this.ended) { this.ended = false; this.currentTime = 0; } this.paused = false; return null; } };
            videos.push(video);
            return video;
        } }
    });
    vm.runInContext(`window = globalThis;
        function Scene_ReactorUI() {}
        for (const name of ["refreshNodeLayouts", "updateConditions", "createNodes"]) Scene_ReactorUI.prototype[name] = () => {};
        ReactorUI = { normalizeInterface: record => Object.assign({ openTransition: "none", closeTransition: "none", transitionDuration: 1 }, record), evaluateCondition: () => window.recordShown !== false };
        ${ui.slice(from, to)}
        ${fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_image_layers.js'), 'utf8')}`, context);
    const game = {
        context, videos,
        setSwitch(id, value) { switches[id] = value; context.$gameMap.requestRefresh(); },
        enter(id) { if (game.spriteset) game.spriteset.destroy(); context.$gameMap.setup(id); game.spriteset = new Spriteset_Map(); game.update(); },
        /** The menu or a battle and back: the spriteset is taken down and built again. */
        menu() { game.spriteset.destroy(); game.spriteset = new Spriteset_Map(); game.update(); },
        update(times = 1) { for (let i = 0; i < times; i++) game.spriteset.update(); },
        overlay: index => game.spriteset._rrImageLayers.layers[index].uiOverlay,
        open: index => game.spriteset._rrImageLayers.layers[index].uiOverlay._visibilityAlpha > 0
    };
    return game;
}

test('an interface layer closed by its button stays closed through the menu, and opens when its switch asks for it again', () => {
    const game = layersGame([{ kind: 'ui', interfaceId: 1, switch: 3 }, { kind: 'ui', interfaceId: 1 }]);
    game.setSwitch(3, true);
    game.enter(1);
    assert.deepEqual([game.open(0), game.open(1)], [true, true]);
    game.overlay(0).runAction({ type: 'close' });
    game.overlay(1).runAction({ type: 'close' });
    game.update();
    assert.deepEqual([game.open(0), game.open(1)], [false, false]);
    game.menu();
    assert.deepEqual([game.open(0), game.open(1)], [false, false], 'the menu does not open what the player closed');
    game.setSwitch(3, false); game.update(2);
    game.setSwitch(3, true); game.update(2);
    assert.deepEqual([game.open(0), game.open(1)], [true, false], 'the switch opens its own layer again');
    game.enter(2);
    assert.deepEqual([game.open(0), game.open(1)], [true, true], 'another map, or this one entered anew, opens both');
});

test('an interface layer closed by its button opens again when the interface\'s own condition fails and then holds', () => {
    const game = layersGame([{ kind: 'ui', interfaceId: 1 }]);
    game.enter(1);
    game.overlay(0).runAction({ type: 'closeAll' });
    game.update();
    assert.equal(game.open(0), false);
    game.context.recordShown = false; game.update();
    game.context.recordShown = true; game.update(2);
    assert.equal(game.open(0), true);
});

test('a video layer goes on from where it was after the menu, one that ended stays ended, and a new visit starts over', () => {
    const game = layersGame([{ kind: 'video', movie: 'rain.webm' }, { kind: 'video', movie: 'intro.webm', loop: false }]);
    game.enter(1);
    const [rain, intro] = game.videos;
    rain.currentTime = 12.5;
    Object.assign(intro, { currentTime: 8, ended: true, paused: true });
    game.menu();
    const [, , rain2, intro2] = game.videos;
    assert.deepEqual([rain2.currentTime, rain2.plays], [12.5, 1]);
    assert.deepEqual([intro2.currentTime, intro2.plays], [8, 0], 'held on its last picture, not played again');
    game.enter(1);
    const [, , , , rain3, intro3] = game.videos;
    assert.deepEqual([rain3.currentTime, rain3.plays, intro3.currentTime, intro3.plays], [0, 1, 0, 1]);
});

test('a video with sound that the browser would not start yet is asked again until it plays', () => {
    const game = layersGame([{ kind: 'video', movie: 'rain.webm', muted: false }]);
    const create = game.context.document.createElement;
    game.context.document.createElement = () => { const video = create(); video.refuse = true; return video; };
    game.enter(1);
    const video = game.videos[0];
    game.update(60);
    assert.ok(video.plays >= 2 && video.plays <= 4, `asked ${video.plays} times in a second`);
    video.refuse = false;
    game.update(60);
    const plays = video.plays;
    assert.equal(video.paused, false);
    game.update(120);
    assert.equal(video.plays, plays, 'and left alone once it plays');
});

// ---------------------------------------------------------------------------------------------------------------
// The 3D Renderer setting
// ---------------------------------------------------------------------------------------------------------------

test('a project set to WebGL2 goes on finding the graphics backend its machine runs best on', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_main.js'), 'utf8');
    const block = source.slice(source.indexOf('const ReactorBackend = {'), source.indexOf('// (the end of ReactorBackend)'));
    const looks = (manifest, args) => {
        const nw = { App: { manifest, fullArgv: args } }, process = { platform: 'win32', env: {} };
        const B = new Function('nw', 'process', 'require', 'navigator', 'location', block + '\nreturn ReactorBackend;')(nw, process, require, { gpu: {} }, { search: '' });
        let looked = false;
        B.read = () => { looked = true; return { gpus: {} }; };
        B.probe = () => '';
        B.boot();
        return looked;
    };
    assert.equal(looks({}, []), false, 'WebGPU: the backend it needs is left alone');
    assert.equal(looks({ reactorRenderer3d: 'webgl' }, []), true, 'the choice in the project, as a finished game has it');
    assert.equal(looks({}, ['--rr-renderer=webgl']), true, 'the choice as the editor passes it');
    assert.equal(looks({ reactorRenderer3d: 'webgl' }, ['--rr-renderer=webgpu']), false, 'one asked for at the command line is it');
});

// ---------------------------------------------------------------------------------------------------------------
// The frame pacing and the renderer it watches
// ---------------------------------------------------------------------------------------------------------------

test('a flat game is paced by the frames PIXI draws, not by the idle WebGPU device the title screen made ready', async () => {
    const core = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_core.js'), 'utf8');
    const source = core.slice(core.indexOf('Graphics.GpuPace = {'), core.indexOf('\nGraphics._onTick = function'));
    let fences = 0, asked = 0, clock = 5000;
    // PIXI's card never reaches a marker: it is behind. The WebGPU queue is empty: always done.
    const gl = { SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, fenceSync: () => ({ id: ++fences }), flush() {}, getSyncParameter: () => 4, deleteSync() {}, isContextLost: () => false };
    const WebGPU = { _preinit: { device: { queue: { onSubmittedWorkDone: () => { asked++; return Promise.resolve(); } } } }, _deviceLost: false, _drawnAt: -Infinity };
    const Pace = new Function('Graphics', 'Reactor3D', 'performance', source + '\nreturn Graphics.GpuPace;')(
        { _app: { renderer: { gl } } }, { isWebGPU: () => true, WebGPU }, { now: () => clock });
    const tick = async () => { clock += 16; const held = Pace.behind(clock); if (!held) Pace.mark(); await Promise.resolve(); return held; };
    await tick(); await tick();
    assert.equal(fences, 2, 'the WebGL frames are marked');
    assert.equal(asked, 0, 'the idle device is not asked');
    assert.equal(await tick(), true, 'two frames owed: the tick waits for the card');

    WebGPU._drawnAt = clock;
    await tick();
    assert.equal(asked, 1, 'a 3D world is drawn: its own queue is watched');
    WebGPU._drawnAt = Pace._begunAt + 1;
    clock += 5 * Pace.WGPU_DRAWN_MS;
    assert.ok(Pace.wgpuDevice(), 'also after a frame that took seconds, on a slow machine');
    Pace.begun(clock);
    assert.equal(Pace.wgpuDevice(), null, 'and no longer once a menu or a flat map has taken its place');
});

test('a WebGPU viewport says when it draws, and a portrait does not', () => {
    const view = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    const render = view.slice(view.indexOf('Reactor3D.Viewport.prototype.render = function'), view.indexOf('Reactor3D.Viewport.prototype.renderGuest = function'));
    assert.match(render, /if \(this\._webgpu\) \{[\s\S]*?prepareFrame[^\n]*return;\n\s*Reactor3D\.WebGPU\._drawnAt = performance\.now\(\);/);
    const gpu = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_webgpu.js'), 'utf8');
    assert.equal(gpu.match(/_drawnAt/g).length, 1, 'set by the viewport alone');
});
