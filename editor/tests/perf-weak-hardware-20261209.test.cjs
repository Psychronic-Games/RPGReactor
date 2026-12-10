'use strict';
/**
 * Focused regression tests for the 2026-12-09 weak-hardware runtime optimizations
 * (runtime 20261209.4): kill switches, LightVolume channel masking, LayeredPieces
 * cross-material array batching, DoorBatch & DoorRest stationary skip, weak-tier
 * terrain/rock/LOD thresholds, lazy SceneWalk holds, FrustumCullHolders, static prop
 * holding, and yielded-tick FPSCounter duration reset.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const readRuntime = name => fs.readFileSync(path.join(repoRoot, 'runtime', name), 'utf8');

global.self = global;
global.window = global;
require(path.join(repoRoot, 'runtime/libs/three.js'));
const THREE = global.THREE;
const R = require(path.join(repoRoot, 'runtime/reactor_3d.js'));

test('LightVolume.SKIP_EMPTY_CHANNELS keeps rrVolumeOn = 1 while masking unused flicker/pulse channels', () => {
    const V = R.LightVolume;
    const savedSkip = V.SKIP_EMPTY_CHANNELS;
    const savedAlways = V.ALWAYS;
    const savedSupported = V._supported;
    V.ALWAYS = true;
    V._supported = true;
    const u = R.lightUniforms();
    V.uniforms();
    try {
        assert.equal(V.SKIP_EMPTY_CHANNELS, true, 'enabled by default');
        assert.ok(u.rrVolumeMask && typeof u.rrVolumeMask.value === 'number', 'rrVolumeMask integer uniform exists');
        const glsl = V.glsl('uniform uint rrLightGridSpill;\nvec3 sum = rrAmbient;\nif (!grid && rrLightGridEnabled != 0) { grid = true; mask = rrLightGridSpill; }\n\treturn sum;\n}');
        assert.match(glsl, /uniform int rrVolumeMask;/);
        assert.match(glsl, /if \(\(rrVolumeMask & 1\) != 0\)/);
        assert.match(glsl, /if \(\(rrVolumeMask & 2\) != 0\)/);

        const stubTex = { texture: { isTexture: true } };
        const fakeRegion = { origin: [0, 0, 0], dims: [8, 8, 8], key: '0,0,0/8,8,8' };
        const fakeFront = {
            static: stubTex, flicker: stubTex, pulse: stubTex,
            region: fakeRegion, regionKey: fakeRegion.key, water: false,
            signature: 'sig0/0,0,0/8,8,8', base: 'sig0/0,0,0/8,8,8',
            want: { statics: [], flickers: [], pulses: [], signature: 'sig0' }
        };
        const fakeRenderer = { capabilities: { isWebGL2: true }, extensions: { has: () => true } };
        const fakeMapScene = {};
        V._records.clear();
        V._scene = fakeMapScene;
        V._generation = R.contextGeneration;
        V._front = fakeFront;
        V._back = null;
        V._focus = { x: 0, y: 0, groundY: 0 };
        const origRegion = V.region;
        const origDesired = V.desired;
        const origWater = R.WaterLight.describe;
        V.region = () => fakeRegion;
        V.desired = () => fakeFront.want;
        R.WaterLight.describe = () => null;
        try {
            V.frameStatic(fakeRenderer, fakeMapScene, null, V._focus);
            assert.equal(u.rrVolumeOn.value, 1, 'rrVolumeOn stays 1 when volume is active');
            assert.equal(u.rrVolumeMask.value, 0, 'unused flicker and pulse channels masked out');

            fakeFront.want.flickers = [{ id: 'f1', key: 'k', shadow: 'none', packed: { col: [1, 1, 1] } }];
            V._records.set('f1', { id: 'f1', key: 'k', shadow: 'none', flicker: 1, present: V._frame, index: 0 });
            V.frameStatic(fakeRenderer, fakeMapScene, null, V._focus);
            assert.equal(u.rrVolumeMask.value, 1, 'flicker bit set when flicker lights exist');

            fakeFront.want.pulses = [{ id: 'p1', key: 'k', shadow: 'none', packed: { col: [1, 1, 1] } }];
            V._records.set('p1', { id: 'p1', key: 'k', shadow: 'none', flicker: 1, radius: 3, present: V._frame, index: 1 });
            V.frameStatic(fakeRenderer, fakeMapScene, null, V._focus);
            assert.equal(u.rrVolumeMask.value, 3, 'both flicker and pulse bits set');

            V.SKIP_EMPTY_CHANNELS = false;
            fakeFront.want.flickers = [];
            fakeFront.want.pulses = [];
            V.frameStatic(fakeRenderer, fakeMapScene, null, V._focus);
            assert.equal(u.rrVolumeMask.value, 3, 'kill switch disables channel masking');
        } finally {
            V.region = origRegion;
            V.desired = origDesired;
            R.WaterLight.describe = origWater;
        }
    } finally {
        V._front = null;
        V._records.clear();
        V.SKIP_EMPTY_CHANNELS = savedSkip;
        V.ALWAYS = savedAlways;
        V._supported = savedSupported;
    }
});

test('Quality.detailMaps and SharpUpscale.activeMode step down on weak tier without affecting strong tier', () => {
    const Q = R.Quality;
    const SU = R.SharpUpscale;
    const savedTier = R.tier;
    const savedG = Q.g;
    const savedMode = SU.mode;
    try {
        R.tier = () => 'weak';
        Q.g = Q.DETAIL_MAPS_CUT - 1;
        assert.equal(Q.detailMaps(), true, 'detail maps stay on below cut');
        Q.g = Q.DETAIL_MAPS_CUT;
        assert.equal(Q.detailMaps(), false, 'detail maps turn off at weak cut');

        SU.mode = 'cas';
        Q.g = SU.WEAK_CRISP_AT - 1;
        assert.equal(SU.activeMode(), 'cas');
        Q.g = SU.WEAK_CRISP_AT;
        assert.equal(SU.activeMode(), 'crisp', 'weak tier switches CAS to 1-tap crisp at low quality');

        R.tier = () => 'strong';
        Q.g = 6;
        assert.equal(Q.detailMaps(), true, 'strong GPU keeps detail maps');
        assert.equal(SU.activeMode(), 'cas', 'strong GPU keeps CAS');
    } finally {
        R.tier = savedTier;
        Q.g = savedG;
        SU.mode = savedMode;
    }
});

test('SceneWalk.hold stays eager by default and supports lazy hold when requested', () => {
    const W = R.SceneWalk;
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
    const origGather = W.gather;
    let calls = 0;
    W.gather = function() { calls++; return origGather.apply(this, arguments); };
    try {
        const eager = W.hold(scene);
        assert.equal(calls, 1, 'default hold(scene) gathers eagerly');
        W.release(eager);

        calls = 0;
        const lazy = W.hold(scene, true);
        assert.equal(calls, 0, 'lazy hold defers gather when no reader asks');
        const list = W.list(scene);
        assert.equal(calls, 1, 'first list() inside lazy hold triggers one gather');
        assert.ok(list && list.count >= 2);
        W.list(scene);
        assert.equal(calls, 1, 'subsequent list() reuses gathered list');
        W.release(lazy);
    } finally {
        W.gather = origGather;
    }
});

test('FrustumCullHolders hides offscreen holders with margin and respects its kill switch', () => {
    const F = R.FrustumCullHolders;
    assert.ok(F && F.enabled === true, 'FrustumCullHolders exists and is enabled');
    const scene = new THREE.Scene();
    const models = new THREE.Group();
    models.name = 'character-models';
    const near = new THREE.Group();
    near.position.set(0, 0, -5);
    near.userData.glbSize = { x: 1, y: 2, z: 1 };
    const farBehind = new THREE.Group();
    farBehind.position.set(0, 0, 50);
    farBehind.userData.glbSize = { x: 1, y: 2, z: 1 };
    models.add(near, farBehind);
    // FrustumCullHolders activates at >= 8 holders.
    for (let i = 0; i < 7; i++) {
        const g = new THREE.Group();
        g.position.set(0, 0, -6 - i);
        g.userData.glbSize = { x: 1, y: 2, z: 1 };
        models.add(g);
    }
    scene.add(models);
    scene.updateMatrixWorld(true);

    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    cam.position.set(0, 0, 0);
    cam.lookAt(0, 0, -10);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const hidden = F.begin(scene, cam);
    assert.equal(hidden, 1, 'one far-behind holder culled');
    assert.equal(near.visible, true, 'in-frustum holder stays visible');
    assert.equal(farBehind.visible, false, 'far-behind holder is culled');
    F.end();
    assert.equal(farBehind.visible, true, 'end() restores culled holders');

    F.enabled = false;
    try {
        assert.equal(F.begin(scene, cam), 0, 'kill switch disables holder frustum culling');
    } finally {
        F.enabled = true;
    }
});

test('DoorBatch merges shut doors into a single draw and unmerges cleanly when opened or disabled', () => {
    const DB = R.DoorBatch;
    assert.ok(DB && DB.enabled === true, 'DoorBatch is enabled by default');
    const mat = new THREE.MeshStandardMaterial({ color: 0x885522 });
    const makeLeaf = x => {
        const g = new THREE.BoxGeometry(1, 2, 0.2).toNonIndexed();
        const count = g.attributes.position.count;
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
        const mesh = new THREE.Mesh(g, mat);
        mesh.position.set(x, 1, 0);
        return mesh;
    };
    const host = new THREE.Group();
    const l1 = makeLeaf(0), l2 = makeLeaf(4);
    host.add(l1, l2);
    const d1 = { angle: 0, leaves: [{ mesh: l1 }] };
    const d2 = { angle: 0, leaves: [{ mesh: l2 }] };
    const mapScene = { _doorGroup: host, _doors: [d1, d2], _scene: new THREE.Scene() };
    mapScene._scene.add(host);

    DB.rebuild(mapScene);
    assert.ok(mapScene._doorBatchMeshes && mapScene._doorBatchMeshes.length === 1, 'two shut doors merge into 1 batch mesh');
    assert.equal(l1.parent, mapScene._doorRestingGroup, 'shut leaf 1 moved to hidden resting group');
    assert.equal(l2.parent, mapScene._doorRestingGroup, 'shut leaf 2 moved to hidden resting group');

    // Opening door 1 releases it back to live geometry (leaving 1 lone shut leaf, also live).
    d1.angle = 0.5;
    DB.rebuild(mapScene);
    assert.equal(l1.parent, host, 'opening door returns to live door group');
    assert.equal(l1.visible, true);

    d1.angle = 0;
    DB.rebuild(mapScene);
    assert.equal(mapScene._doorBatchMeshes.length, 1);

    DB.enabled = false;
    try {
        DB.rebuild(mapScene);
        assert.equal(mapScene._doorBatchMeshes, null, 'kill switch disposes batch meshes');
        assert.equal(l1.parent, host, 'kill switch restores leaf 1');
        assert.equal(l2.parent, host, 'kill switch restores leaf 2');
        assert.equal(l1.visible, true);
        assert.equal(l2.visible, true);
    } finally {
        DB.enabled = true;
    }
});

test('LayeredPieces exposes syncDetail, dispose, flat Float32Array uniforms, and kill switch', () => {
    const LP = R.LayeredPieces;
    assert.ok(LP && LP.enabled === true, 'LayeredPieces is enabled by default');
    assert.equal(typeof LP.syncDetail, 'function');
    assert.equal(typeof LP.dispose, 'function');
    const fakeScene = {};
    const state = LP.stateOf(fakeScene);
    assert.ok(state && state.uniforms.rrPieceDetParams.value instanceof Float32Array, 'detail params use flat Float32Array');
    assert.ok(state.uniforms.rrPieceTriScale.value instanceof Float32Array, 'triplanar scales use flat Float32Array');
    LP.syncDetail(false);
    assert.equal(state.uniforms.rrPieceDetailOn.value, 0, 'syncDetail(false) disables detail maps live');
    LP.syncDetail(true);
    assert.equal(state.uniforms.rrPieceDetailOn.value, 1, 'syncDetail(true) enables detail maps live');
    LP.dispose(fakeScene);
    assert.equal(fakeScene._layeredPieces, null, 'dispose clears mapScene state');
});

test('Weak-tier terrain, rock, and LOD switches have expected defaults', () => {
    assert.equal(R.ChunkedGround.enabled, true);
    assert.equal(R.ChunkedGround.WEAK_STEP, 1);
    assert.equal(R.WEAK_ROCK_STEP, 1.0);
    assert.equal(R.GeometryDetail.WEAK_MIN_INDICES, 9000);
    assert.equal(R.GeometryDetail.WEAK_SKINNED_MIN_INDICES, 9000);
    assert.equal(R.CoveredFloor.OPAQUE_FLOOR_MATERIAL, true);
    assert.equal(R.DoorRest.STATIONARY_SKIP, true);
    assert.equal(R.ClothChains.FAST_STEP, true);
    assert.equal(R.ClothChains.QUALITY_SCALE, true);
    assert.equal(R.StillParts.CHECK_STRIDE, true);
    assert.equal(R.holdStaticProps, true);
    assert.equal(R.holdWornUnsampled, true);
    assert.equal(R.STATIC_PROP_EVERY, 12);
    assert.equal(R.CACHE_MODEL_SPEC, true);
    assert.equal(R.IDLE_ANIM_STRIDE, 4);
    assert.equal(R.TRIPLANAR_FAST, true);
    assert.equal(R.WATER_DETAIL_CULL, 70);
});

test('Graphics.FrameLimit.wait and Graphics.GpuPace.behind clear stale FPSCounter.duration on yielded ticks', () => {
    const coreSrc = readRuntime('reactor_core.js');
    const displaySrc = readRuntime('reactor_core_display.js');
    const spritesSrc = readRuntime('reactor_sprites.js');
    assert.match(coreSrc, /this\.skipped\+\+; if \(typeof Graphics !== "undefined" && Graphics\._fpsCounter\) Graphics\._fpsCounter\.duration = 0;/);
    assert.match(coreSrc, /this\.waited\+\+;\s*if \(typeof Graphics !== "undefined" && Graphics\._fpsCounter\) Graphics\._fpsCounter\.duration = 0;/);
    assert.match(displaySrc, /Tilemap\.SKIP_HIDDEN_V8_SYNC = true;/);
    assert.match(displaySrc, /Window\.SKIP_CLOSED_UPDATE = true;/);
    assert.match(displaySrc, /ColorFilter\.SCENE_PASS_STRIDE = 8;/);
    assert.match(spritesSrc, /Sprite_Character\.FAST_3D_SKIP = true;/);
    assert.match(spritesSrc, /Sprite_Picture\.FAST_EMPTY_SKIP = true;/);
    assert.match(spritesSrc, /Spriteset_Base\.HIDE_EMPTY_PICTURES = true;/);
    assert.match(spritesSrc, /Spriteset_Map\.HIDE_IDLE_WEATHER = true;/);
    assert.match(spritesSrc, /Spriteset_Map\.CULL_STILL_STRIDE = 6;/);
});

test('ClothChains re-applies solved bone quaternions when a step is skipped by QUALITY_SCALE or FAST_STEP', () => {
    const CC = R.ClothChains;
    const bone = { quaternion: new THREE.Quaternion(0, 0, 0, 1) };
    const saved = new Float32Array([-0.45, 0.02, -0.01, 0.892]);
    const chain = { bones: [bone], _lastQuats: saved };
    const sim = { chains: [chain], meshes: [], _pushedOnce: true, frame: 100 };
    const savedC = R.Quality.c;
    const origSpecOf = CC.specOf;
    CC.specOf = () => ({ height: 1.8, stiffness: 0.5 });
    R.Quality.c = 5;
    try {
        const binding = { cloth: sim };
        // Animation reset the bone back to identity before step() is called on a skipped stride frame.
        bone.quaternion.set(0, 0, 0, 1);
        CC.step(binding, { frame: 101 });
        assert.ok(Math.abs(bone.quaternion.x - (-0.45)) < 1e-5, 'stride skip re-applies solved cloth quaternion instead of leaving identity');
        assert.ok(Math.abs(bone.quaternion.w - 0.892) < 1e-5);

        bone.quaternion.set(0, 0, 0, 1);
        R.Quality.c = 0;
        CC.step(binding, { frame: 100 });
        assert.ok(Math.abs(bone.quaternion.x - (-0.45)) < 1e-5, 'zero-step skip re-applies solved cloth quaternion');
    } finally {
        CC.specOf = origSpecOf;
        R.Quality.c = savedC;
    }
});

test('ReactorVehicles.Feel lays the vehicle camera on catch-up ticks while FramePacing is active', () => {
    const feelSrc = readRuntime('reactor_vehicles_feel.js');
    assert.match(feelSrc, /const pacingActive = typeof Graphics !== "undefined" && Graphics && Graphics\.FramePacing && Graphics\.FramePacing\._active;/);
    assert.match(feelSrc, /if \(!pacingActive && typeof SceneManager !== "undefined" && SceneManager && typeof SceneManager\.isFinalUpdateOfFrame === "function"\s*&& !SceneManager\.isFinalUpdateOfFrame\(\)\) return placed;/);
});

test('holdModelMatrices propagates ancestor neighbor offset into matrixWorld when holding a static prop', () => {
    const rootScene = new THREE.Scene();
    const neighbor = new THREE.Group();
    neighbor.name = 'neighbor:east';
    neighbor.position.set(200, 0, 0);
    const subScene = new THREE.Scene();
    const models = new THREE.Group();
    models.name = 'character-models';
    const tree = new THREE.Group();
    tree.position.set(31.34, 5, 15.4);
    models.add(tree);
    subScene.add(models);
    neighbor.add(subScene);
    rootScene.add(neighbor);
    // Deliberately do NOT call rootScene.updateMatrixWorld(true) first — simulates a model loaded after neighbor stilling.
    const holder = { stillNow: true, sampled: false, poseHeld: true, binding: null, rules: null, effects: null, matricesHeld: false };
    R.holdModelMatrices(holder, {}, tree);
    assert.equal(holder.matricesHeld, true);
    assert.ok(Math.abs(tree.matrixWorld.elements[12] - 231.34) < 1e-4, 'neighbor +200 offset is baked into held tree matrixWorld');
    assert.equal(tree.matrixWorldAutoUpdate, true, 'held models keep matrixWorldAutoUpdate true so border reseats propagate');
    // Crossing a border moves the parent group to -200: the held tree must follow.
    neighbor.position.set(-200, 0, 0);
    rootScene.updateMatrixWorld(false);
    assert.ok(Math.abs(tree.matrixWorld.elements[12] - (-168.66)) < 1e-4, 'held tree follows parent neighbor group after border reseat');
});

test('DoorBatch meshes keep matrixWorldAutoUpdate true and follow a border crossing offset', () => {
    const DB = R.DoorBatch;
    const mat = new THREE.MeshStandardMaterial({ color: 0x885522 });
    const makeLeaf = x => {
        const g = new THREE.BoxGeometry(1, 2, 0.2).toNonIndexed();
        const count = g.attributes.position.count;
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
        const mesh = new THREE.Mesh(g, mat);
        mesh.position.set(x, 1, 0);
        return mesh;
    };
    const root = new THREE.Scene();
    const neighbor = new THREE.Group();
    neighbor.name = 'neighbor:west';
    const subScene = new THREE.Scene();
    const host = new THREE.Group();
    const l1 = makeLeaf(10), l2 = makeLeaf(14);
    host.add(l1, l2);
    subScene.add(host);
    neighbor.add(subScene);
    root.add(neighbor);
    const mapScene = { _doorGroup: host, _doors: [{ angle: 0, leaves: [{ mesh: l1 }] }, { angle: 0, leaves: [{ mesh: l2 }] }], _scene: subScene };
    DB.rebuild(mapScene);
    assert.equal(mapScene._doorBatchMeshes.length, 1);
    const bm = mapScene._doorBatchMeshes[0];
    assert.equal(bm.matrixWorldAutoUpdate, true, 'door batch mesh keeps matrixWorldAutoUpdate true');
    neighbor.position.set(-200, 0, 0);
    root.updateMatrixWorld(true);
    assert.equal(bm.matrixWorld.elements[12], -200, 'door batch mesh shifts to -200 when map moves to neighbor:west');
});

test('A batch built in a neighbour world that stands still is drawn at its offset, not at the map played (owner, 2026-12-09)', () => {
    // Reactor3D.Neighbors.still: every place in a standing world held (matrixAutoUpdate off) after one forced walk.
    const root = new THREE.Scene();
    const neighbor = new THREE.Group();
    neighbor.name = 'neighbor:west';
    neighbor.position.set(-120, 0, 0);
    const subScene = new THREE.Scene();
    const pieces = new THREE.Group();
    pieces.name = 'pieces';
    subScene.add(pieces);
    neighbor.add(subScene);
    root.add(neighbor);
    root.updateMatrixWorld(true);
    neighbor.traverse(o => { o.matrixAutoUpdate = false; });
    const material = new THREE.MeshBasicMaterial();
    const chunk = x => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material); mesh.position.set(x, 0, 5); mesh.updateMatrix(); mesh.matrixAutoUpdate = false; pieces.add(mesh); return mesh; };
    const members = [chunk(10), chunk(12)];
    root.updateMatrixWorld();
    const batch = { key: 'test', parent: pieces, material, layered: false, mode: -1, members, mesh: null, dirty: true };
    R.DrawBatches.build(batch, null, null);
    assert.ok(batch.mesh, 'the batch is made');
    assert.equal(batch.mesh.matrixWorld.elements[12], -120, 'the batch stands where its world does');
    root.updateMatrixWorld();
    assert.equal(batch.mesh.matrixWorld.elements[12], -120, 'and stays there through the frame walk of a still world');
});

test('EffekseerScene and Sprite_Animation place anchored handles immediately on spawn so catch-up ticks never emit at (0,0,0)', () => {
    const effectsSrc = readRuntime('reactor_3d_effects.js');
    const spritesSrc = readRuntime('reactor_sprites.js');
    assert.match(effectsSrc, /sprite\._reactorFxPlay = play;/);
    assert.match(effectsSrc, /this\.EffekseerScene\.sync\(play, holder, effect, entry\.axes, entry\.rotate\);/);
    assert.match(spritesSrc, /const fxPlay = this\._reactorFxPlay;\s*if \(fxPlay && fxPlay\.placed && this\._handle\)/);

    const calls = [];
    const fakeHandle = {
        exists: true,
        setLocation(x, y, z) { calls.push(['loc', x, y, z]); },
        setScale(x, y, z) { calls.push(['scale', x, y, z]); },
        setRotation(x, y, z) { calls.push(['rot', x, y, z]); }
    };
    const holderObj = new THREE.Group();
    holderObj.position.set(24.5, 0, 14.5);
    holderObj.userData.glbSize = { x: 4, y: 20, z: 4 };
    holderObj.updateMatrixWorld(true);
    const play = {
        done: false,
        animation: { scale: 100 },
        sprite: { _handle: fakeHandle },
        world: new THREE.Vector3(),
        scale: [1, 1, 1],
        rotation: [0, 0, 0],
        placed: false
    };
    R.EffekseerScene.sync(play, { object: holderObj }, { anchor: { part: '', offset: [0, 10, 0] } }, [1, 1, 1], [0, 0, 0]);
    assert.equal(play.placed, true);
    assert.ok(calls.some(c => c[0] === 'loc' && Math.abs(c[1] - 24.5) < 1e-4 && Math.abs(c[2] - 10) < 1e-4 && Math.abs(c[3] - 14.5) < 1e-4), 'sync pushes anchor location to live handle immediately');
});
