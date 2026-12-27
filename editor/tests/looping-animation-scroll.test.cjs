'use strict';
// Regression tests for looping map animations drifting in the player's walking
// direction (Star Shift Rebellion's Moletown smoke/flag/banner events, both 2D
// and 3D maps, at 60 Hz and high-refresh FramePacing).
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource } = require('./helpers/runtime-source.cjs');

const core = runtimeSource('reactor_core.js');
const managers = runtimeSource('reactor_managers.js');
const sprites = runtimeSource('reactor_sprites.js');

const between = (source, from, to) => {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, 'found ' + from);
    return source.slice(start, end);
};

test('2D flat map FramePacing locks looping animations & balloons (even on invisible events) in all 4 directions', () => {
    for (const [label, stepX, stepY] of [
        ['east', 0.0625, 0],
        ['west', -0.0625, 0],
        ['south', 0, 0.0625],
        ['north', 0, -0.0625]
    ]) {
        let now = 0;
        const tw = 48, th = 48;
        const player = { _realX: 20, _realY: 20, _jumpCount: 0, _reactorAir: 0 };
        const ev = {
            _realX: 22, _realY: 18, _jumpCount: 0, _reactorAir: 0,
            screenX() { return Math.floor((this._realX - $gameMap._displayX) * tw + tw / 2); },
            screenY() { return Math.floor((this._realY - $gameMap._displayY) * th + th); }
        };
        const $gameMap = {
            mapId: () => 612, _events: [null, ev], _vehicles: [],
            _displayX: 10, _displayY: 10,
            displayX() { return this._displayX; }, displayY() { return this._displayY; },
            tileWidth: () => tw, tileHeight: () => th,
            width: () => 60, height: () => 50,
            isLoopHorizontal: () => false, isLoopVertical: () => false,
            _parallaxX: 0, _parallaxY: 0, parallaxOx: () => 0, parallaxOy: () => 0
        };

        // Invisible event sprite (like Moletown's img="" or "!$Invisible" banner/smoke events)
        const targetSprite = { _character: ev, visible: false, x: ev.screenX(), y: ev.screenY(), height: 48 };
        // Target-anchored MV looping animation (position 1 = center, -24 Y offset)
        const animSprite = {
            _animation: { position: 1 }, _targets: [targetSprite],
            x: targetSprite.x, y: targetSprite.y - 24
        };
        // Screen-space animation (position 3) must NOT be shifted
        const screenAnim = {
            _animation: { position: 3 }, _targets: [targetSprite],
            x: 480, y: 360
        };
        // Balloon using RPG Reactor's `_target` property
        const balloonSprite = {
            _target: targetSprite,
            x: targetSprite.x, y: targetSprite.y - 48
        };
        const tilemap = { origin: { x: $gameMap._displayX * tw, y: $gameMap._displayY * th } };
        const spriteset = {
            _reactor3d: null,
            _characterSprites: [targetSprite],
            _animationSprites: [animSprite, screenAnim],
            _balloonSprites: [balloonSprite],
            _tilemap: tilemap,
            _parallax: null
        };

        function Scene_Map() {}
        const sceneObject = Object.assign(new Scene_Map(), { _spriteset: spriteset, isStarted: () => true });
        const samples = [];
        const app = {
            stage: { renderGroup: { childrenToUpdate: {}, renderGroupChildren: [] } },
            renderer: {},
            render() {
                const dispX = tilemap.origin.x / tw;
                const dispY = tilemap.origin.y / th;
                const expectedX = Math.floor((ev._realX - dispX) * tw + tw / 2);
                const expectedY = Math.floor((ev._realY - dispY) * th + th);
                samples.push({
                    t: now,
                    dispX, dispY,
                    animDx: animSprite.x - expectedX,
                    animDy: animSprite.y - (expectedY - 24),
                    balloonDx: balloonSprite.x - expectedX,
                    balloonDy: balloonSprite.y - (expectedY - 48),
                    screenX: screenAnim.x,
                    screenY: screenAnim.y
                });
            }
        };
        const Graphics = {
            width: 960, height: 720, _app: app,
            _fpsCounter: { startTick() {}, endTick() {} },
            _canRender() { return true; },
            _lastWatchdogSweep: Infinity,
            frameCount: 0
        };
        const SceneManager = {
            _scene: sceneObject, _smoothDeltaTime: 1, _elapsedTime: 0, trueSpeed: true,
            isSceneChanging: () => false, catchException(e) { throw e; },
            updateInputData() {}, updateEffekseer() {}, changeScene() {},
            updateScene() {
                // Exact Scene_Map.update order:
                // 1) Spriteset_Map.update() places sprites + tilemap + animations at current displayX/Y
                tilemap.origin.x = $gameMap._displayX * tw;
                tilemap.origin.y = $gameMap._displayY * th;
                targetSprite.x = ev.screenX();
                targetSprite.y = ev.screenY();
                animSprite.x = targetSprite.x;
                animSprite.y = targetSprite.y - 24;
                balloonSprite.x = targetSprite.x;
                balloonSprite.y = targetSprite.y - 48;
                Graphics.FramePacing.posed(spriteset);
                // 2) updateMain() moves player and scrolls the map AFTER spriteset placed everything
                player._realX += stepX;
                player._realY += stepY;
                $gameMap._displayX += stepX;
                $gameMap._displayY += stepY;
            }
        };
        const context = {
            Graphics, SceneManager, Scene_Map, $gameMap, $gamePlayer: player,
            PIXI: { __reactorFlushTextureUploads() {}, __reactorPendingTextureUploads: () => 0 },
            performance: { now: () => now }, console, Math, Float64Array,
            ReactorProfiler: { _active: false },
            window: { PIXI: null, Sprite_Animation: null }
        };
        vm.runInNewContext(between(core, 'Graphics._reactorBeforeRender = ', '\n//-----------------------------------------------------------------------------\n/**\n * The in-game frame profiler'), context);
        vm.runInNewContext(between(managers, 'SceneManager.update = function', 'SceneManager.terminate = function'), context);
        vm.runInNewContext(between(managers, 'SceneManager.updateMain = function', 'SceneManager.updateInputData = function'), context);
        Graphics.FramePacing.enabled = true;
        Graphics._tickHandler = dt => SceneManager.update(dt);

        const interval = 1000 / 144;
        let last = 0;
        for (let i = 1; now < 3000; i++) {
            now = i * interval;
            const dt = (now - last) / (1000 / 60);
            last = now;
            const preTargetX = targetSprite.x, preTargetY = targetSprite.y;
            const preAnimX = animSprite.x, preAnimY = animSprite.y;
            Graphics._onTick(dt);
            // Restore puts animations and hidden targets back where the update left them (when no update ran)
            if (Graphics.frameCount > 1) {
                assert.equal(screenAnim.x, 480);
                assert.equal(screenAnim.y, 360);
                assert.ok(Number.isFinite(targetSprite.x) && Number.isFinite(targetSprite.y));
            }
            void preTargetX; void preTargetY; void preAnimX; void preAnimY;
        }
        const steady = samples.filter(s => s.t >= 2000);
        assert.ok(steady.length > 50, label + ': drew paced frames');
        for (const s of steady) {
            assert.equal(s.animDx, 0, `${label}: anim drifted X by ${s.animDx} px`);
            assert.equal(s.animDy, 0, `${label}: anim drifted Y by ${s.animDy} px`);
            assert.equal(s.balloonDx, 0, `${label}: balloon drifted X by ${s.balloonDx} px`);
            assert.equal(s.balloonDy, 0, `${label}: balloon drifted Y by ${s.balloonDy} px`);
            assert.equal(s.screenX, 480, `${label}: screen anim should stay fixed`);
            assert.equal(s.screenY, 360, `${label}: screen anim should stay fixed`);
        }
    }
});

test('3D map FramePacing shifts target-anchored animations & prevents Direct WebGPU skipUnchangedPixi', () => {
    let now = 0;
    const vector = (x, y, z) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
    const quaternion = () => ({ x: 0, y: 0, z: 0, w: 1, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } });
    const camera = { position: vector(0, 10, 10), quaternion: quaternion(), fov: 45, updateProjectionMatrix() {}, updateMatrixWorld() {} };
    const player = { _realX: 0, _realY: 5, _jumpCount: 0, _reactorAir: 0 };
    const ev = { _realX: 4, _realY: 5, _jumpCount: 0, _reactorAir: 0 };
    const project = (cam, out) => {
        out.x = 480 + (ev._realX - cam.position.x) * 96;
        out.y = 360;
        return out;
    };
    const targetSprite = {
        _character: ev,
        visible: false, // 3D billboard / invisible event (not in FramePacing._sprites!)
        x: 480 + 4 * 96,
        y: 360,
        reactor3DScreenPoint(cam, out) { return project(cam, out); }
    };
    const animSprite = {
        _animation: { position: 1 },
        _targets: [targetSprite],
        x: targetSprite.x,
        y: targetSprite.y - 24
    };
    const state = { viewport: { camera: () => camera }, scene: { _modelInstances: new Map() } };
    const spriteset = {
        _reactor3d: state,
        _characterSprites: [targetSprite],
        _animationSprites: [animSprite],
        _balloonSprites: [],
        _tilemap: { origin: { x: 0, y: 0 } },
        drawReactor3D() {}
    };
    function Scene_Map() {}
    const sceneObject = Object.assign(new Scene_Map(), { _spriteset: spriteset, isStarted: () => true });
    const $gameMap = {
        mapId: () => 596, _events: [null, ev], _vehicles: [],
        _displayX: 0, _displayY: 0,
        displayX: () => 0, displayY: () => 0, tileWidth: () => 48, tileHeight: () => 48,
        width: () => 40, height: () => 30, isLoopHorizontal: () => false, isLoopVertical: () => false
    };

    const composites = [];
    const app = {
        stage: { renderGroup: { childrenToUpdate: {}, renderGroupChildren: [] } },
        renderer: {},
        render() {
            const expectedX = 480 + (ev._realX - camera.position.x) * 96;
            composites.push({
                t: now,
                camX: camera.position.x,
                animDx: animSprite.x - expectedX,
                targetDx: targetSprite.x - expectedX
            });
        }
    };
    const Graphics = {
        width: 960, height: 720, _app: app,
        _fpsCounter: { startTick() {}, endTick() {} },
        _canRender() { return true; },
        _lastWatchdogSweep: Infinity,
        frameCount: 0
    };
    const SceneManager = {
        _scene: sceneObject, _smoothDeltaTime: 1, _elapsedTime: 0, trueSpeed: true,
        isSceneChanging: () => false, catchException(e) { throw e; },
        updateInputData() {}, updateEffekseer() {}, changeScene() {},
        updateScene() {
            player._realX += 0.0625;
            camera.position.x = player._realX;
            const p = project(camera, {});
            targetSprite.x = p.x;
            targetSprite.y = p.y;
            animSprite.x = p.x;
            animSprite.y = p.y - 24;
        }
    };
    const context = {
        Graphics, SceneManager, Scene_Map, $gameMap, $gamePlayer: player,
        // Direct WebGPU active! Without pacing._animCount === 0 guard, intermediate refreshes would skip app.render()!
        Reactor3D: { isWebGPU: () => true, WebGPU: { _directOwner: {} } },
        PIXI: { __reactorFlushTextureUploads() {}, __reactorPendingTextureUploads: () => 0 },
        performance: { now: () => now }, console, Math, Float64Array,
        ReactorProfiler: { _active: false },
        window: { PIXI: null, Sprite_Animation: null }
    };
    vm.runInNewContext(between(core, 'Graphics._reactorBeforeRender = ', '\n//-----------------------------------------------------------------------------\n/**\n * The in-game frame profiler'), context);
    vm.runInNewContext(between(managers, 'SceneManager.update = function', 'SceneManager.terminate = function'), context);
    vm.runInNewContext(between(managers, 'SceneManager.updateMain = function', 'SceneManager.updateInputData = function'), context);
    Graphics.FramePacing.enabled = true;
    Graphics._tickHandler = dt => SceneManager.update(dt);

    const interval = 1000 / 144;
    let last = 0;
    for (let i = 1; now < 3000; i++) {
        now = i * interval;
        const dt = (now - last) / (1000 / 60);
        last = now;
        Graphics._onTick(dt);
        // After restore(), anim and hidden target are back to the tick's camera projection
        const tickX = 480 + (ev._realX - camera.position.x) * 96;
        assert.ok(Math.abs(animSprite.x - tickX) < 1e-9, 'anim restored after composite');
        assert.ok(Math.abs(targetSprite.x - tickX) < 1e-9, 'hidden target restored after composite');
    }
    const steady = composites.filter(c => c.t >= 2000);
    // At 144 Hz over 1 second, ~144 composites must occur (NOT skipped on intermediate frames!)
    assert.ok(steady.length > 130, `Direct WebGPU must composite PIXI on intermediate frames while 2D animations are active (got ${steady.length})`);
    for (const c of steady) {
        assert.ok(Math.abs(c.animDx) < 1e-9, `3D anim drifted by ${c.animDx} px`);
        assert.ok(Math.abs(c.targetDx) < 1e-9, `3D hidden target drifted by ${c.targetDx} px`);
    }
});

test('Spriteset_Base.updateAnimations re-syncs animations sorted before their target (e.g. <animation z: 4> on z=5 event)', () => {
    const fnSrc = between(sprites, 'Spriteset_Base.prototype.updateAnimations = function()', '\nSpriteset_Base.prototype.processAnimationRequests');
    function Spriteset_Base() {}
    const ctx = {
        Spriteset_Base,
        Graphics: { frameCount: 10 },
        window: {}
    };
    vm.runInNewContext(fnSrc, ctx);

    const target = { x: 100, y: 200, z: 5, height: 48 };
    const anim = {
        z: 4, // sorts BEFORE target in _tilemap.children!
        x: 0,
        y: 0,
        isPlaying() { return true; },
        updatePosition() {
            this.x = target.x;
            this.y = target.y - target.height / 2;
        }
    };
    // Simulate child cascade when anim.z < target.z:
    // 1) anim.updatePosition() runs first while target still holds previous frame's (100, 200)
    anim.updatePosition();
    assert.equal(anim.x, 100);
    // 2) target.updatePosition() runs next after map scrolled 3 px east
    target.x = 97;
    target.y = 200;
    // 3) Spriteset_Base.updateAnimations() runs after child cascade
    const ss = Object.assign(new Spriteset_Base(), {
        _animationSprites: [anim],
        processAnimationRequests() {},
        removeAnimation() {}
    });
    ss.updateAnimations();
    assert.equal(anim.x, 97, 'animation position re-synced to this tick target.x');
    assert.equal(anim.y, 176, 'animation position re-synced to this tick target.y');
});

test('Sprite_AnimationMV._rrPrimeFirstFrame applies 3D and fit scale immediately on restart', () => {
    const fnSrc = between(sprites, 'Sprite_AnimationMV.prototype._rrPrimeFirstFrame = function()', '\nSprite_AnimationMV.prototype.setupDuration');
    function Sprite_AnimationMV() {}
    const ctx = { Sprite_AnimationMV };
    vm.runInNewContext(fnSrc, ctx);

    let positioned = false;
    let primedFrame = null;
    const sp = Object.assign(new Sprite_AnimationMV(), {
        _delay: 0,
        _animation: { frames: [[[0, 0, 0]]] },
        scale: { x: 1, y: 1 },
        isReady: () => true,
        updatePosition() { positioned = true; },
        reactor3DScale: () => 2.25,
        reactorFitScale: () => 0.8,
        updateAllCellSprites(frame) { primedFrame = frame; }
    });
    sp._rrPrimeFirstFrame();
    assert.equal(positioned, true);
    assert.deepEqual(primedFrame, [[0, 0, 0]]);
    assert.ok(Math.abs(sp.scale.x - 1.8) < 1e-9);
    assert.ok(Math.abs(sp.scale.y - 1.8) < 1e-9);
});
