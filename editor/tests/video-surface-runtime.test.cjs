const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..', '..');
const runtimePath = path.join(root, 'runtime', 'reactor_media_surfaces.js');
const mainSource = fs.readFileSync(path.join(root, 'runtime', 'reactor_main.js'), 'utf8');
const source = fs.readFileSync(runtimePath, 'utf8');
const runtime = require(runtimePath);

test('movie paths stay relative to movies and allow only supported video files', () => {
    assert.equal(runtime.sanitizeMoviePath('cinematics/intro.webm'), 'cinematics/intro.webm');
    assert.equal(runtime.sanitizeMoviePath('chapter 1/Arrival.MP4'), 'chapter 1/Arrival.MP4');
    for (const unsafe of [
        '../secret.mp4', 'clips/../../secret.webm', '/tmp/movie.mp4',
        'C:\\movie.mp4', 'https://example.test/movie.mp4', 'javascript:alert(1).webm',
        'clip.avi', 'movies\\clip.mp4', 'clips/\x00hidden.mp4'
    ]) {
        assert.equal(runtime.sanitizeMoviePath(unsafe), null, unsafe);
    }
    assert.equal(runtime.movieUrl('chapter 1/Arrival.mp4'), 'movies/chapter%201/Arrival.mp4');
    assert.equal(runtime.sanitizeMoviePath('clips/100% #1?.mp4'), 'clips/100% #1?.mp4');
    assert.equal(runtime.movieUrl('clips/100% #1?.mp4'), 'movies/clips/100%25%20%231%3F.mp4');
    assert.equal(runtime.sanitizeMoviePath('clips/%2e%2e/safe.mp4'), 'clips/%2e%2e/safe.mp4');
    assert.equal(runtime.movieUrl('clips/%2e%2e/safe.mp4'), 'movies/clips/%252e%252e/safe.mp4');
});

test('show arguments normalize to a plain, bounded descriptor', () => {
    const descriptor = runtime.normalizeShowArgs({
        surfaceId: '7', file: 'screens/status.webm', target: 'this event',
        width: '640', height: '360', opacity: '128', audio: 'true', volume: '25',
        playbackRate: '1.5', rotationX: '10', rotationY: '-20', rotationZ: '30',
        corners: JSON.stringify([[0, 0], [600, 5], [620, 355], [-10, 350]]),
        loop: 'false', scanlines: 'true', wait: 'true', layer: 'above', depth: '2'
    }, { eventId: () => 12 });
    assert.equal(descriptor.id, 7);
    assert.equal(descriptor.target, 'event');
    assert.equal(descriptor.eventId, 12);
    assert.equal(descriptor.opacity, 128 / 255);
    assert.equal(descriptor.muted, false);
    assert.equal(descriptor.volume, 0.25);
    assert.equal(descriptor.layer, 5);
    assert.equal(descriptor.customCorners, true);
    assert.deepEqual(descriptor.corners[2], { x: 620, y: 355 });
    assert.equal(descriptor.loop, false);
    assert.equal(descriptor.wait, true);
    assert.equal(descriptor.waitReleased, false);
    assert.equal(descriptor.loop, false, 'wait normalizes looping playback to one completion');
    assert.doesNotThrow(() => JSON.stringify(descriptor));
    assert.equal(Object.values(descriptor).some(value => typeof value === 'function'), false);

    assert.equal(runtime.normalizeShowArgs({ id: 1, file: '../x.mp4' }), null);
    assert.equal(runtime.normalizeShowArgs({ id: 1.2, file: 'x.mp4' }), null);
    assert.equal(runtime.normalizeShowArgs({ id: 1, file: 'x.mp4', target: 'event' }), null);
    assert.equal(runtime.normalizeShowArgs({ id: 1, file: 'x.mp4', playbackRate: 0 }), null);
});

test('runtime accepts the editor command payload shape', () => {
    const descriptor = runtime.normalizeShowArgs({
        id: 17, target: 'thisEvent', movie: 'cutscenes/arrival.webm', mapId: 4,
        eventId: 0, x: 123.5, y: 222.25, z: -3, width: 512, height: 288,
        opacity: 190, loop: false, muted: false, volume: 72, playbackRate: 1.25,
        placementMode: '3d', corners: [
            { x: 1, y: 2 }, { x: 501, y: 5 },
            { x: 490, y: 280 }, { x: 9, y: 275 }
        ],
        rotationX: 12, rotationY: -34, rotationZ: 6,
        layer: 3, depth: 4.5, cullingDistance: 60, scanlines: 0.35, wait: true
    }, { eventId: () => 8 });
    assert.equal(descriptor.target, 'event');
    assert.equal(descriptor.eventId, 8);
    assert.equal(descriptor.file, 'cutscenes/arrival.webm');
    assert.equal(descriptor.cullDistance, 60);
    assert.equal(descriptor.scanlines, 0.35);
    assert.equal(descriptor.scaleX, 1);
    assert.equal(descriptor.scaleY, 1);
    assert.equal(descriptor.mapId, 0, 'map identity is runtime-owned');
});

test('2D corners are local offsets and command units are unambiguous', () => {
    const descriptor = runtime.normalizeShowArgs({
        id: 1, file: 'panel.mp4', target: 'screen', x: 408, y: 312,
        width: 400, height: 200, corners: [
            { x: -200, y: -100 }, { x: 200, y: -100 },
            { x: 200, y: 100 }, { x: -200, y: 100 }
        ], opacity: 1, volume: 1, scaleX: 2, scaleY: 0.5
    });
    assert.deepEqual(descriptor.corners[0], { x: -200, y: -100 });
    assert.equal(descriptor.x, 408);
    assert.equal(descriptor.y, 312);
    assert.equal(descriptor.opacity, 1 / 255);
    assert.equal(descriptor.volume, 0.01);
    assert.equal(descriptor.scaleX, 2);
    assert.equal(descriptor.scaleY, 0.5);
    assert.equal(runtime.normalizeShowArgs({ id: 2, file: 'alpha.webm', alpha: 1 }).opacity, 1);

    const restored = runtime.normalizeShowArgs(JSON.parse(JSON.stringify(descriptor)));
    assert.equal(restored.opacity, 1 / 255, 'persisted normalized values are not normalized twice');
    assert.equal(restored.volume, 0.01);

    const owner = Object.create(runtime.VideoSurfaceOwner.prototype);
    owner.descriptor = descriptor;
    assert.deepEqual(owner.transformedCorners(), [
        { x: -400, y: -50 }, { x: 400, y: -50 },
        { x: 400, y: 50 }, { x: -400, y: 50 }
    ]);
    let position;
    owner.pixiContainer = {
        visible: false,
        position: { set: (x, y) => { position = [x, y]; } }
    };
    descriptor.cullDistance = 1;
    owner.updatePixiPosition();
    assert.deepEqual(position, [408, 312], 'the anchor is translated once, independently of local corners');
    assert.equal(owner.pixiContainer.visible, true);
});

test('transform keeps identity and media while updating runtime transform fields', () => {
    const shown = runtime.normalizeShowArgs({ id: 3, file: 'nested/panel.mp4', width: 320, height: 180 });
    shown.mapId = 9;
    shown.generation = 44;
    const transformed = runtime.normalizeTransformArgs({
        id: 3, x: 8, y: 12, width: 400, rotationY: 25, alpha: 0.5,
        cullDistance: 300, scanlines: true
    }, shown);
    assert.equal(transformed.file, shown.file);
    assert.equal(transformed.mapId, 9);
    assert.equal(transformed.generation, 44);
    assert.equal(transformed.x, 8);
    assert.equal(transformed.width, 400);
    assert.deepEqual(transformed.corners, [
        { x: -200, y: -90 }, { x: 200, y: -90 },
        { x: 200, y: 90 }, { x: -200, y: 90 }
    ]);
    assert.equal(runtime.normalizeTransformArgs({ id: 4, x: 1 }, shown), null);

    const warped = runtime.normalizeTransformArgs({
        id: 3, x0: -1, y0: -2, x1: 3, y1: -4,
        x2: 5, y2: 6, x3: -7, y3: 8
    }, shown);
    assert.deepEqual(warped.corners, [
        { x: -1, y: -2 }, { x: 3, y: -4 }, { x: 5, y: 6 }, { x: -7, y: 8 }
    ]);
});

test('manager stores descriptors only, uses stable generations, and stop removes them', () => {
    const previousMap = global.$gameMap;
    const map = { _mapId: 6, mapId() { return this._mapId; } };
    global.$gameMap = map;
    const manager = new runtime.VideoSurfaceManager();
    const first = manager.show({ id: 2, file: 'one.webm', wait: true }, null);
    assert.equal(first.generation, 1);
    const serialized = JSON.parse(JSON.stringify(map[runtime.STORE_KEY]));
    assert.equal(serialized.mapId, 6);
    assert.equal(serialized.surfaces['2'].file, 'one.webm');
    assert.equal(source.includes('map[STORE_KEY] = store'), true);

    const second = manager.show({ id: 2, file: 'two.mp4' }, null);
    assert.equal(second.generation, 2);
    assert.equal(Object.keys(map[runtime.STORE_KEY].surfaces).length, 1);
    assert.equal(map[runtime.STORE_KEY].surfaces['2'].file, 'two.mp4');
    assert.equal(manager.stop({ id: 2 }), true);
    assert.equal(map[runtime.STORE_KEY].surfaces['2'], undefined);
    global.$gameMap = previousMap;
});

test('replacement and transfer release waits while same-map suspension preserves them', () => {
    const previousMap = global.$gameMap;
    const map = { _mapId: 4, mapId() { return this._mapId; } };
    global.$gameMap = map;
    const manager = new runtime.VideoSurfaceManager();
    manager._spriteset = {};
    const interpreter = {
        _waitMode: '',
        setWaitMode(mode) { this._waitMode = mode; }
    };
    const first = manager.show({ id: 1, file: 'loop.webm', loop: true, wait: true }, interpreter);
    assert.equal(interpreter._waitMode, runtime.WAIT_MODE);
    manager.show({ id: 1, file: 'replacement.webm' }, null);
    assert.equal(interpreter._waitMode, '');
    assert.equal(interpreter._reactorVideoSurfaceWait, null);

    const looping = manager.descriptor(1);
    manager.armWait(interpreter, looping);
    manager.ended(looping.id, looping.generation);
    assert.equal(interpreter._waitMode, runtime.WAIT_MODE,
        'a looping surface waits for an explicit stop or replacement');
    manager.releaseWaiters(looping.id, looping.generation);

    const active = manager.descriptor(1);
    manager.armWait(interpreter, active);
    manager.stop(1);
    assert.equal(interpreter._waitMode, '');

    const third = manager.show({ id: 1, file: 'third.mp4', wait: true }, interpreter);
    const cleanupCalls = [];
    manager._owners.set(1, {
        generation: third.generation,
        cleanup(reason) {
            cleanupCalls.push(reason);
        }
    });
    manager.teardownRuntime('suspend');
    assert.deepEqual(cleanupCalls, ['suspend']);
    assert.equal(interpreter._waitMode, runtime.WAIT_MODE);
    assert.equal(manager.descriptor(1).waitReleased, false,
        'same-map renderer suspension preserves the event wait');
    manager.teardownRuntime('transfer');
    assert.equal(interpreter._waitMode, '');
    assert.equal(manager.descriptor(1).waitReleased, true);
    global.$gameMap = previousMap;
});

test('active map spritesets can arm pending owners and terminal flags survive save loading', () => {
    const previousMap = global.$gameMap;
    const map = { _mapId: 8, mapId() { return this._mapId; } };
    global.$gameMap = map;
    const manager = new runtime.VideoSurfaceManager();
    manager._spriteset = {};
    const interpreter = { _waitMode: '', setWaitMode(mode) { this._waitMode = mode; } };
    const descriptor = manager.show({ id: 9, file: 'pending.webm', wait: true }, interpreter);
    assert.equal(manager._owners.size, 0, 'Node has no DOM owner');
    assert.equal(manager.isWaiting(interpreter), true, 'renderer initialization may still be pending');
    descriptor.ended = true;
    descriptor.waitReleased = true;
    const loaded = runtime.normalizeShowArgs(JSON.parse(JSON.stringify(descriptor)));
    assert.equal(loaded.ended, true);
    assert.equal(loaded.waitReleased, true);
    global.$gameMap = previousMap;
});

test('wait is never armed without an active map spriteset', () => {
    const previousMap = global.$gameMap;
    global.$gameMap = { _mapId: 3, mapId() { return this._mapId; } };
    const manager = new runtime.VideoSurfaceManager();
    const interpreter = { _waitMode: '', setWaitMode(mode) { this._waitMode = mode; } };
    const descriptor = manager.show({ id: 3, file: 'pending.mp4', wait: true }, interpreter);
    assert.equal(descriptor.wait, false);
    assert.equal(descriptor.waitReleased, true);
    assert.equal(interpreter._waitMode, '');
    assert.equal(manager._waiters.size, 0);
    assert.equal(manager.show({ id: 4, file: 'bad.mp4', target: 'thisEvent' }, interpreter), null);
    global.$gameMap = previousMap;
});

test('terminal runtime reset clears stale singleton waiter references before save data replacement', () => {
    const manager = new runtime.VideoSurfaceManager();
    const interpreter = {
        _waitMode: runtime.WAIT_MODE,
        _reactorVideoSurfaceWait: { mapId: 99, id: 4, generation: 2 }
    };
    manager._waiters.set('4:2', new Set([interpreter]));
    manager.teardownRuntime('reset');
    assert.equal(manager._waiters.size, 0);
    assert.equal(interpreter._waitMode, '');
    assert.equal(interpreter._reactorVideoSurfaceWait, null);
    assert.match(source, /DataManager\.createGameObjects = function\(\)/);
});

test('backend selection supports Three world/above transitions and failed-3D PIXI fallback', () => {
    const previousThree = global.THREE;
    global.THREE = {};
    const owner = Object.create(runtime.VideoSurfaceOwner.prototype);
    owner.mapWants3D = () => true;
    owner.spriteset = { _reactor3d: { scene: {} } };
    const world = runtime.normalizeShowArgs({ id: 1, file: 'world.mp4', target: 'map', layer: 3 });
    const above = runtime.normalizeTransformArgs({ id: 1, layer: 5 }, world);
    assert.equal(owner.desiredBackend(world), 'three');
    assert.equal(owner.attachmentKeyFor(world), 'three:world');
    owner.backend = 'three';
    owner.attachmentKey = 'three:world';
    assert.equal(owner.needsRecreate(above), true);
    owner.spriteset = { _reactor3dFailed: true };
    assert.equal(owner.desiredBackend(world), 'pixi');
    assert.equal(owner.attachmentKeyFor(world), 'pixi:map');
    assert.equal(owner.desiredBackend({ ...world, target: 'screen' }), 'pixi');

    assert.match(source, /descriptor\.layer >= 5/);
    assert.match(source, /aboveBillboardsGroup/);
    assert.match(source, /createReactor3DSprite\(state\.viewport, scene\)/);
    global.THREE = previousThree;
});

test('Transform backend recreation preserves generation and active wait state', () => {
    const previousMap = global.$gameMap;
    const previousThree = global.THREE;
    global.THREE = {};
    global.$gameMap = { _mapId: 10, mapId() { return this._mapId; } };
    const manager = new runtime.VideoSurfaceManager();
    manager._spriteset = {};
    const interpreter = { _waitMode: '', setWaitMode(mode) { this._waitMode = mode; } };
    const descriptor = manager.show({ id: 6, file: 'pass.mp4', wait: true, layer: 3 }, interpreter);
    const calls = [];
    manager._owners.set(6, {
        generation: descriptor.generation,
        needsRecreate: next => next.layer >= 5,
        captureCurrentTime: next => { next.currentTime = 9.5; calls.push('capture'); },
        cleanup: reason => calls.push(reason)
    });
    manager.createOwner = next => { calls.push(['create', next.generation, next.currentTime]); return null; };
    const transformed = manager.transform({ id: 6, layer: 5 });
    assert.equal(transformed.generation, descriptor.generation);
    assert.equal(interpreter._waitMode, runtime.WAIT_MODE);
    assert.equal(transformed.waitReleased, false);
    assert.deepEqual(calls, ['capture', 'recreate', ['create', descriptor.generation, 9.5]]);
    global.$gameMap = previousMap;
    global.THREE = previousThree;
});

test('autoplay policy rejection remains pending and retries without failing the descriptor', async () => {
    const failures = [];
    let plays = 0;
    const owner = Object.create(runtime.VideoSurfaceOwner.prototype);
    Object.assign(owner, {
        cleaned: false, id: 2, generation: 7,
        manager: {
            isCurrent: () => true,
            failed: (...args) => failures.push(args)
        },
        video: {
            play() {
                plays++;
                if (plays === 1) return Promise.reject(Object.assign(new Error('gesture required'), {
                    name: 'NotAllowedError'
                }));
                return Promise.resolve();
            }
        }
    });
    owner.play();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(owner.awaitingGesture, true);
    assert.equal(failures.length, 0);
    owner.retryPlayback();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(plays, 2);
    assert.equal(owner.awaitingGesture, false);
    assert.equal(failures.length, 0);
});

test('lifecycle cleanup is deterministic and idempotent with private resources', () => {
    const calls = [];
    const owner = Object.create(runtime.VideoSurfaceOwner.prototype);
    Object.assign(owner, {
        cleaned: false, id: 5, generation: 8, listeners: [{
            target: { removeEventListener: (...args) => calls.push(['listener', ...args]) },
            type: 'ended', callback() {}, options: undefined
        }],
        descriptor: { id: 5 },
        manager: {
            descriptor: () => null,
            releaseWaiters: (...args) => calls.push(['release', ...args])
        },
        pixiMesh: {
            geometry: { destroy: () => calls.push(['pixiGeometryDestroy']) },
            destroy: () => calls.push(['pixiMeshDestroy'])
        },
        video: {
            pause: () => calls.push(['pause']),
            removeAttribute: name => calls.push(['removeAttribute', name]),
            load: () => calls.push(['load']),
            set src(value) { calls.push(['src', value]); }
        },
        audioSourceNode: { disconnect: () => calls.push(['audioDisconnect']) },
        gainNode: { disconnect: () => calls.push(['gainDisconnect']) },
        threeGeometry: { dispose: () => calls.push(['geometryDispose']) },
        threeMaterial: { dispose: () => calls.push(['materialDispose']) },
        threeTexture: { dispose: () => calls.push(['textureDispose']) }
    });
    owner.cleanup('stop');
    const count = calls.length;
    owner.cleanup('stop');
    assert.equal(calls.length, count);
    assert.equal(calls.filter(call => call[0] === 'pause').length, 1);
    assert.equal(calls.filter(call => call[0] === 'audioDisconnect').length, 1);
    assert.equal(calls.filter(call => call[0] === 'geometryDispose').length, 1);
    assert.equal(calls.filter(call => call[0] === 'pixiGeometryDestroy').length, 1);
    assert.deepEqual(calls.at(-1), ['release', 5, 8, 'stop']);
});

test('same-map owner suspension persists currentTime without terminal waiter release', () => {
    const releases = [];
    const descriptor = { id: 8, currentTime: 0 };
    const owner = Object.create(runtime.VideoSurfaceOwner.prototype);
    Object.assign(owner, {
        cleaned: false, id: 8, generation: 3, descriptor, listeners: [],
        manager: {
            descriptor: () => descriptor,
            releaseWaiters: (...args) => releases.push(args)
        },
        video: {
            currentTime: 42.25,
            pause() {}, removeAttribute() {}, load() {}, set src(value) {}
        }
    });
    owner.cleanup('suspend');
    assert.equal(descriptor.currentTime, 42.25);
    assert.deepEqual(releases, []);
});

test('runtime registers isolated commands and uses native PIXI v8 and Three APIs', () => {
    for (const command of ['ShowVideoSurface', 'TransformVideoSurface', 'StopVideoSurface']) {
        assert.match(source, new RegExp(`registerCommand\\(PLUGIN_NAME, "${command}"`));
    }
    assert.match(source, /const PLUGIN_NAME = "RPGReactor"/);
    assert.match(source, /new PIXI\.VideoSource\(/);
    assert.match(source, /new PIXI\.Texture\(\{ source:/);
    assert.match(source, /new PIXI\.PerspectiveMesh\(/);
    assert.match(source, /new THREE\.VideoTexture\(/);
    assert.match(source, /scene\.modelsGroup/);
    assert.match(source, /forceSinglePass: true/);
    assert.match(source, /geometry\.destroy\(\)/);
    assert.match(source, /WebAudio\._context/);
    assert.match(source, /WebAudio\._masterGainNode/);
    assert.doesNotMatch(source, /Texture\.from\(/);
    assert.doesNotMatch(source, /Assets\./);
    assert.doesNotMatch(source, /command261|PSYCHRONIC_VideoOverlay/);
});

test('main loads video surfaces in the required compatibility order', () => {
    const pictures = mainSource.indexOf('"js/reactor_picture_extensions.js"');
    const surfaces = mainSource.indexOf('"js/reactor_media_surfaces.js"');
    const mv = mainSource.indexOf('"js/reactor_mv_compat.js"');
    assert.ok(pictures >= 0 && surfaces > pictures && mv > surfaces);
});

test('surfaces accept still images and route them from img/pictures', () => {
    assert.equal(runtime.sanitizeMoviePath('posters/launch.png'), 'posters/launch.png');
    assert.equal(runtime.sanitizeMoviePath('decals/Rust.JPG'), 'decals/Rust.JPG');
    assert.equal(runtime.sanitizeMoviePath('signs/neon.webp'), 'signs/neon.webp');
    assert.equal(runtime.sanitizeMoviePath('anim/loop.gif'), null, 'gif stays out');
    assert.equal(runtime.sanitizeMoviePath('../poster.png'), null);

    assert.equal(runtime.isImageFile('posters/launch.png'), true);
    assert.equal(runtime.isImageFile('clips/intro.webm'), false);
    assert.equal(runtime.pictureUrl('signs/big neon.png'), 'img/pictures/signs/big%20neon.png');
});

test('an image surface never arms a wait: a still has no completion', () => {
    const descriptor = runtime.normalizeShowArgs({
        id: 3, file: 'posters/launch.png', target: 'map', wait: 'true', loop: 'true'
    }, null);
    assert.ok(descriptor, 'image files normalize like movies');
    assert.equal(descriptor.wait, false, 'wait is disarmed for a still');
    assert.equal(descriptor.waitReleased, true, 'and reads as already released');

    const movie = runtime.normalizeShowArgs({
        id: 3, file: 'clips/intro.webm', target: 'map', wait: 'true'
    }, null);
    assert.equal(movie.wait, true, 'movies keep their wait semantics');
});

test('the image owner path skips playback machinery and gates on decode', () => {
    // Source-level guards: the owner branches media creation on the file,
    // marks itself started without touching video playback, and refuses to
    // build a texture from an undecoded image.
    assert.match(source, /this\.isImage = isImageFile\(descriptor\.file\);/);
    assert.match(source, /if \(this\.isImage\) this\.createImage\(\);\n\s+else this\.createVideo\(\);/);
    assert.match(source, /if \(this\.isImage && !this\.imageReady\(\)\) \{/);
    assert.match(source, /ImageManager\.loadPicture/);
    assert.match(source, /new THREE\.CanvasTexture\(this\.imageSource\(\)\)/);
    assert.match(source, /new PIXI\.CanvasSource\(\{ resource: canvas \}\)/);
    assert.match(source, /if \(this\.isImage \|\| !video\) return;/, 'updateAudio skips stills');
});

test('a still asks the picture loader for its own extension, so a JPG is not looked up as a PNG', () => {
    const asked = [];
    global.ImageManager = { loadPicture: name => { asked.push(name); return { isReady: () => false }; } };
    try {
        const manager = { failed() {}, ready() {} };
        for (const file of ['SS-Origins-Poster.jpg', 'posters/launch.webp', 'wall.PNG', 'crate.jpeg']) {
            new runtime.VideoSurfaceOwner(manager, { id: 1, generation: 1, file, target: 'map' }, null);
        }
        assert.deepEqual(asked, ['SS-Origins-Poster.jpg', 'posters/launch.webp', 'wall', 'crate.jpeg'],
            'only the implied .png is dropped; every other format keeps its extension');
    } finally {
        delete global.ImageManager;
    }
});

test('map decorations seed a map once and remain addressable by normal transform and stop commands', () => {
    const previous=global.$gameMap;global.$gameMap={mapId:()=>7};
    try {
        const manager=new runtime.VideoSurfaceManager();
        manager.seedMapSurfaces({reactor3d:{mediaSurfaces:[{id:81,movie:'wall.png',x:4,y:6,z:3,target:'map',wait:true}]}});
        assert.equal(manager.descriptor(81).file,'wall.png');assert.equal(manager.descriptor(81).wait,false);
        manager.transform({id:81,z:5});assert.equal(manager.descriptor(81).z,5);
        manager.stop({id:81});assert.equal(manager.descriptor(81),null);
        manager.teardownRuntime('suspend');assert.equal(manager.descriptor(81),null);
        manager.seedMapSurfaces({});assert.equal(manager.descriptor(81),null);
    } finally {global.$gameMap=previous;}
});

test('media surface runtime names retain identical legacy APIs and serialized command contracts', () => {
    assert.equal(globalThis.RPGReactorMediaSurfaces, runtime);
    assert.equal(globalThis.RPGReactorVideoSurfaces, runtime);
    assert.equal(runtime.MediaSurfaceOwner, runtime.VideoSurfaceOwner);
    assert.equal(runtime.MediaSurfaceManager, runtime.VideoSurfaceManager);
    assert.equal(runtime.STORE_KEY, '_reactorVideoSurfaces');
    assert.equal(runtime.WAIT_MODE, 'reactorVideoSurface');
    const vm = require('node:vm'), commands = new Map();
    vm.runInNewContext(source, {PluginManager:{registerCommand(plugin, name, callback){commands.set(`${plugin}:${name}`, callback);}}});
    assert.deepEqual([...commands.keys()], ['RPGReactor:ShowVideoSurface','RPGReactor:TransformVideoSurface','RPGReactor:StopVideoSurface']);
});

test('3D corner shapes survive sparse transforms and saved descriptors without changing legacy rectangles', () => {
    const quad=[{x:-.7,y:-.8},{x:.5,y:-.5},{x:.5,y:.5},{x:-.5,y:.5}];
    const args={id:1,file:'display.png',target:'map',worldCorners:JSON.stringify(quad)};
    const original=runtime.normalizeShowArgs(args);assert.deepEqual(original.worldCorners,quad);
    assert.deepEqual(runtime.normalizeShowArgs(JSON.parse(JSON.stringify(original))).worldCorners,quad);
    const changed=runtime.normalizeTransformArgs({id:1,opacity:100},original);assert.deepEqual(changed.worldCorners,quad);
    changed.worldCorners[0].x=2;assert.equal(original.worldCorners[0].x,-.7);
    assert.equal(runtime.normalizeTransformArgs({id:1,worldCorners:null},original).worldCorners,undefined);
    for(const invalid of [[],[{}, {}, {}, {}],'broken'])assert.equal(runtime.normalizeShowArgs({...args,worldCorners:invalid}),null);
    const legacy=runtime.normalizeShowArgs({id:1,file:'display.png',corners:quad});assert.equal(legacy.worldCorners,undefined);
});

test('3D media geometry pins UV corners to their own vertices and leaves legacy geometry untouched', () => {
    const points=[],position={setXYZ(i,x,y,z){points[i]=[x,y,z];}},calls=[];
    const geometry={getAttribute:()=>position,computeVertexNormals(){calls.push('normals');},computeBoundingBox(){calls.push('box');},computeBoundingSphere(){calls.push('sphere');}};
    assert.equal(runtime.applyWorldCorners(geometry,null,4,2),geometry);assert.equal(calls.length,0);
    runtime.applyWorldCorners(geometry,[{x:-.7,y:-.8},{x:.5,y:-.5},{x:.5,y:.5},{x:-.5,y:.5}],4,2);
    assert.deepEqual(points,[[-2.8,1.6,0],[2,1,0],[-2,-1,0],[2,-1,0]]);assert.equal(position.needsUpdate,true);assert.deepEqual(calls,['normals','box','sphere']);
});

test('3D media surfaces support horizontal cylindrical curve (-360..360) with center anchored at z=0', () => {
    const flat = runtime.normalizeShowArgs({ id: 1, file: 'Warp-Drive-01.mp4', width: 960, height: 360 });
    assert.equal(flat.curve, 0);
    const curved = runtime.normalizeShowArgs({ id: 2, file: 'Warp-Drive-01.mp4', width: 960, height: 360, curve: 44 });
    assert.equal(curved.curve, 44);
    const updated = runtime.normalizeTransformArgs({ id: 2, curve: -60 }, curved);
    assert.equal(updated.curve, -60);
    assert.equal(runtime.normalizeShowArgs({ id: 3, file: 'Warp-Drive-01.mp4', curve: 500 }), null, 'rejects out-of-range curve');
    const MediaSurfaceEditor = require(path.join(__dirname, '..', 'src', 'event', 'commands', 'MediaSurfaceEditor.js'));
    const parsed = MediaSurfaceEditor.parse({ code: 357, parameters: ['RPGReactor', 'ShowVideoSurface', '', { id: 1, movie: 'Warp-Drive-01.mp4', target: 'map', width: 960, height: 360, curve: 44 }] }, 'ShowVideoSurface');
    assert.equal(parsed.curve, 44);
    const built = MediaSurfaceEditor.build('ShowVideoSurface', parsed);
    assert.equal(built.parameters[3].curve, 44);
    const flatBuilt = MediaSurfaceEditor.build('ShowVideoSurface', Object.assign({}, parsed, { curve: 0 }));
    assert.equal('curve' in flatBuilt.parameters[3], false, 'omits default curve=0 from serialized commands');
});

test('a video off screen stops uploading frames and uploads the current one when it returns', () => {
    const descriptor = runtime.normalizeShowArgs({ id: 3, file: 'panel.mp4', target: 'screen', x: 100, y: 100, width: 100, height: 50 });
    const owner = Object.create(runtime.VideoSurfaceOwner.prototype);
    owner.descriptor = descriptor;
    let frames = 0;
    owner.videoSource = { autoUpdate: true, updateFrame: () => frames++ };
    const parent = { worldTransform: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } };
    let position;
    owner.pixiContainer = { visible: true, parent, position: { set: (x, y) => { position = [x, y]; } } };
    owner.updatePixiPosition();
    assert.deepEqual(position, [100, 100]);
    assert.equal(owner.videoSource.autoUpdate, true, 'on screen keeps uploading');
    assert.equal(frames, 0);
    parent.worldTransform.tx = -5000;
    owner.updatePixiPosition();
    assert.equal(owner.videoSource.autoUpdate, false, 'off screen waits');
    assert.equal(owner.pixiContainer.visible, true, 'visibility is untouched without a cull distance');
    parent.worldTransform.tx = -150;
    owner.updatePixiPosition();
    assert.equal(owner.videoSource.autoUpdate, true, 'within the margin uploads again');
    assert.equal(frames, 1, 'the frame showing now goes up at once');
    // A zoomed-out parent brings a far surface into view.
    descriptor.x = 3000;
    parent.worldTransform = { a: 0.25, b: 0, c: 0, d: 0.25, tx: 0, ty: 0 };
    owner.updatePixiPosition();
    assert.equal(owner.videoSource.autoUpdate, true);
    parent.worldTransform = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    owner.updatePixiPosition();
    assert.equal(owner.videoSource.autoUpdate, false);
    // A container culled by its own distance never uploads; an image surface has no video source.
    descriptor.x = -5000;
    descriptor.cullDistance = 1;
    parent.worldTransform = { a: 0.01, b: 0, c: 0, d: 0.01, tx: 0, ty: 0 };
    owner.updatePixiPosition();
    assert.equal(owner.pixiContainer.visible, false);
    assert.equal(owner.videoSource.autoUpdate, false);
    owner.videoSource = null;
    assert.doesNotThrow(() => owner.updatePixiPosition());
});

test('muted surfaces playing one file the same way share one video and one 3D texture; the last to leave stops it', () => {
    const manager = new runtime.MediaSurfaceManager();
    const descriptor = (id, extra = {}) => ({ id, file: 'screens/static.webm', muted: true, loop: true, playbackRate: 1, currentTime: 0, ...extra });
    const owner = d => ({ descriptor: d });
    const video = { currentTime: 3 };
    const a = owner(descriptor(1)), b = owner(descriptor(2)), c = owner(descriptor(3));
    const entry = manager.shareVideo(a, video);
    assert.ok(entry && entry.video === video && entry.owner === a);
    assert.equal(manager.shareVideo(owner(descriptor(9)), {}), null, 'one entry per key');
    // Until its opener has placed it, a new video reads 0: what counts is where the opener is taking it (after the
    // menu every screen comes back asking for the same saved time).
    a.descriptor.currentTime = 37.2; video.currentTime = 0;
    assert.equal(manager.joinVideo(owner(descriptor(13, { currentTime: 37.2 }))), entry, 'rejoins a video still on its way to that time');
    assert.equal(manager.joinVideo(owner(descriptor(14, { currentTime: 12 }))), null, 'but not one going elsewhere');
    for (const user of [...entry.users]) if (user !== a) entry.users.delete(user);
    a.descriptor.currentTime = 0; video.currentTime = 3; entry.placed = true;
    assert.equal(manager.joinVideo(b), entry);
    assert.equal(manager.joinVideo(c), entry);
    assert.equal(manager.joinVideo(owner(descriptor(4, { muted: false }))), null, 'a surface with sound keeps its own (volumes differ)');
    assert.equal(manager.joinVideo(owner(descriptor(5, { loop: false }))), null, 'another loop setting');
    assert.equal(manager.joinVideo(owner(descriptor(6, { playbackRate: 2 }))), null, 'another speed');
    assert.equal(manager.joinVideo(owner(descriptor(7, { file: 'other.webm' }))), null, 'another file');
    assert.equal(manager.joinVideo(owner(descriptor(8, { currentTime: 40 }))), null, 'asked to start elsewhere');
    assert.equal(manager.joinVideo(owner(descriptor(10, { currentTime: 3.2 }))), entry, 'a save of the shared time rejoins it');
    entry.users.delete(manager.joinVideo(owner(descriptor(11))) && [...entry.users].pop());

    let made = 0, disposed = 0;
    const savedThree = global.THREE;
    global.THREE = { VideoTexture: class { constructor(v) { this.image = v; made++; } dispose() { disposed++; } } };
    try {
        const t1 = manager.sharedThreeTexture(entry, a), t2 = manager.sharedThreeTexture(entry, b);
        assert.equal(t1, t2); assert.equal(made, 1, 'one texture, one upload a frame');
        manager.releaseThreeTexture(entry, a); assert.equal(disposed, 0);
        manager.releaseThreeTexture(entry, b); assert.equal(disposed, 1, 'released with its last screen');
    } finally { global.THREE = savedThree; }

    for (const user of [...entry.users]) if (user !== a && user !== b && user !== c) entry.users.delete(user);
    assert.equal(manager.leaveVideo(entry, a), false, 'others still show it');
    assert.ok(entry.owner !== a, 'another surface takes it over');
    assert.equal(manager.leaveVideo(entry, b), false);
    assert.equal(manager.leaveVideo(entry, c), true, 'the last one stops it');
    assert.equal(manager.joinVideo(owner(descriptor(12))), null, 'and it is no longer offered');
    manager.shareVideos = false;
    assert.equal(manager.shareVideo(a, video), null, 'the kill switch');
});

test('a surface leaving a shared video does not stop it for the others', () => {
    const calls = [];
    const video = { pause: () => calls.push('pause'), removeAttribute() {}, load: () => calls.push('load'), set src(v) { calls.push('src'); }, removeEventListener() {} };
    const manager = new runtime.MediaSurfaceManager();
    Object.assign(manager, { descriptor: () => null, releaseWaiters() {} });
    const make = id => Object.assign(Object.create(runtime.VideoSurfaceOwner.prototype), { cleaned: false, id, generation: 1, listeners: [], descriptor: { id, file: 'a.webm', muted: true, loop: true, playbackRate: 1 }, manager });
    const first = make(1), second = make(2);
    first.video = video; first.shared = manager.shareVideo(first, video);
    second.video = video; second.shared = manager.joinVideo(second);
    const pixiCalls = [];
    first.videoSource = { resource: video, _onPlayStart() {} };
    first.pixiTexture = { destroy: () => pixiCalls.push(first.videoSource.resource) };
    first.cleanup('stop');
    assert.deepEqual(calls, [], 'the element plays on');
    assert.deepEqual(pixiCalls, [null], 'PIXI was let go of the element before its source was destroyed');
    second.cleanup('stop');
    assert.ok(calls.includes('pause') && calls.includes('src'), 'the last surface stops and empties it');
});
