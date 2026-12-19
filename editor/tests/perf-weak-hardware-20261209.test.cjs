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
    assert.equal(R.WEAK_ROCK_STEP, 0);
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

test('20261210.5 smoothness & map-load switches: per-target SKIP_SETTLED, unseen budgets, static shadow warmup, serial warmNow gate', () => {
    const W = R.ShaderWarmup;
    assert.equal(W.SKIP_SETTLED, true, 'SKIP_SETTLED re-enabled with per-target/material dirty checks');
    assert.equal(W.SERIAL_RECOMPILES_PER_FRAME, 1, 'serial drivers pace live recompiles to 1/frame');
    assert.equal(W.READ_BUDGET_MS, 4, 'live readSoon time-capped to avoid stacked getProgramParameter stalls');
    assert.equal(W.UNSEEN_UPLOAD_BYTES_PER_FRAME, 32 * 1024 * 1024, 'dark-screen arrival uploads use 32 MB/frame budget');
    assert.equal(typeof W.drainUnseenReads, 'function', 'drainUnseenReads helper exposed');
    assert.equal(R.Arrival.BUDGET_MS, 32, 'dark-screen piece laying budget raised to 32 ms');
    assert.equal(R.Arrival.SKIP_NEIGHBORS_WARM, true, 'neighbor streaming deferred during unseen arrival draws');
    assert.equal(R.ModelJoins.ARRIVAL_BUDGET, 32, 'dark-screen model joins use 32 ms budget');
    assert.equal(R.LayeredPieces.CACHE_LAYERS, true, 'LayeredPieces caches resampled layer bytes per image');
    assert.equal(R.DrawBatches.UNSEEN_BUILD_MS, 24, 'DrawBatches coalesces faster during unseen arrival');
    assert.equal(R.Shadows.warmStaticDepth, true, 'static shadow depth shaders warm before baking static rows');
    assert.equal(R.LayeredParts.WARM_ON_SERIAL, false, 'LayeredParts.warmNow skipped on serial drivers');

    // Verify per-target SKIP_SETTLED catches a renderTarget switch (e.g. HalfLight split.albedo) immediately
    const props = new Map();
    const compiles = [];
    let activeTarget = { id: 'main' };
    const r = {
        extensions: { has: name => name === 'KHR_parallel_shader_compile' },
        properties: { get: t => props.get(t) || (props.set(t, {}), props.get(t)) },
        getRenderTarget: () => activeTarget,
        compile(mesh) {
            compiles.push(mesh.material);
            for (const m of [].concat(mesh.material)) this.properties.get(m).currentProgram = { isReady: () => false };
            return new Set([].concat(mesh.material));
        },
        compileAsync() { return Promise.resolve(); }
    };
    const scene = new THREE.Scene();
    const matA = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), matA);
    scene.add(mesh);
    r.properties.get(matA).currentProgram = { isReady: () => true, __rrUniformsRead: true };
    r.properties.get(matA).__version = matA.version;
    assert.equal(W.hide(r, scene, {}), null, 'main target settles');
    // HalfLight swaps material and switches to split.albedo target on the very next draw
    const matUnlit = new THREE.MeshBasicMaterial();
    mesh.material = matUnlit;
    activeTarget = { id: 'albedo' };
    const held = W.hide(r, scene, {});
    assert.ok(held && held.includes(mesh), 'new renderTarget triggers full scan immediately instead of skipping');
    W.show(held);
    assert.ok(compiles.includes(matUnlit), 'swapped unlit material queued for compile on frame 0');
});

test('20261210.6 weak-hardware throughput & smoothness switches have expected defaults and behaviors', () => {
    const displaySrc = readRuntime('reactor_core_display.js');
    const windowsSrc = readRuntime('reactor_windows.js');
    const spritesSrc = readRuntime('reactor_sprites.js');
    assert.match(displaySrc, /Window\.HIDE_CLOSED_CONTAINER = true;/);
    assert.match(windowsSrc, /Window_MapName\.HIDE_FADED = true;/);
    assert.match(spritesSrc, /Spriteset_Map\.CULL_WALK_STRIDE = 4;/);

    assert.equal(R.ShaderWarmup.SETTLED_STRIDE, 60);
    assert.equal(R.SmallCull.MODELS_ONLY, true);
    assert.equal(R.SmallCull.CACHE_MOVE, 0.35);
    assert.equal(R.GeometryDetail.COMPACT_SHAPED, true);
    assert.equal(R.GeometryDetail.COMPACT_WEAK_MIN_VERTICES, 4096);
    assert.equal(R.GeometryDetail.CLOTH_LEVELS, false);
    assert.equal(R.SkeletonUpdates.MAIN_EPOCH, true);
    assert.equal(R.StillGroup.SKIP_STATIC_WALK, true);
    assert.equal(R.EmptyPass.FAST_SKIP, true);
    assert.equal(R.DoorRest.GRID_CULL, true);
    assert.equal(R.DoorRest.NEAR_ONLY_LOOP, true);
    assert.equal(R.StillParts.SKIP_WAITING_CHECK, true);
    assert.equal(R.StillParts.STRIDE_RESTING, true);
    assert.equal(R.BILLBOARD_FAST_SKIP, true);
    assert.equal(R.GROUND_DETAIL_SYNC, true);
    assert.equal(R.LightVolume.REGION_STEP_WEAK, 16);
    assert.equal(R.BUSH_WEAK_CARDS, 0.55);
    assert.equal(R.FOLIAGE_WEAK_GRASS, true);
    assert.equal(R.FOLIAGE_WEAK_FERN, true);
    assert.equal(R.FOLIAGE_CULL_MOVE, 0.5);

    // GeometryDetail.drawn compacts simplified levels of shaped sources when COMPACT_SHAPED is true
    const GD = R.GeometryDetail;
    const savedQueue = GD._compactQueue.slice();
    const savedTier = R.tier;
    GD._compactQueue.length = 0;
    R.tier = () => 'weak';
    try {
        const src = new THREE.BufferGeometry();
        src.setAttribute('position', new THREE.BufferAttribute(new Float32Array(5000 * 3), 3));
        src.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(5000 * 3), 3)];
        const lvlGeo = new THREE.BufferGeometry();
        lvlGeo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
        const level = { geometry: lvlGeo, whole: false, compact: null, compactAsked: false };
        GD.drawn({ source: src, dead: false }, level);
        assert.equal(GD._compactQueue.length, 1, 'shaped source simplified level is queued for compaction on weak tier');

        GD._compactQueue.length = 0;
        GD.COMPACT_SHAPED = false;
        const level2 = { geometry: lvlGeo, whole: false, compact: null, compactAsked: false };
        GD.drawn({ source: src, dead: false }, level2);
        assert.equal(GD._compactQueue.length, 0, 'COMPACT_SHAPED=false preserves legacy skip for shaped sources');
    } finally {
        GD.COMPACT_SHAPED = true;
        GD._compactQueue.length = 0;
        GD._compactQueue.push(...savedQueue);
        R.tier = savedTier;
    }

    // StillGroup.holdStatic skips unchanged static subtree walks and re-runs on child add or force
    const root = new THREE.Scene();
    const grp = new THREE.Group();
    const child = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    child.matrixAutoUpdate = false;
    let childWalks = 0;
    const origChildUpd = child.updateMatrixWorld.bind(child);
    child.updateMatrixWorld = function(f) { childWalks++; return origChildUpd(f); };
    grp.add(child);
    R.StillGroup.holdStatic(grp);
    root.add(grp);
    root.updateMatrixWorld(true);
    const afterFirst = childWalks;
    root.updateMatrixWorld(false);
    root.updateMatrixWorld(false);
    assert.equal(childWalks, afterFirst, 'holdStatic skips unchanged child matrix walks');
    const child2 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    grp.add(child2);
    root.updateMatrixWorld(false);
    assert.ok(childWalks > afterFirst, 'holdStatic updates children when a child is added');

    // syncMaterialDetails propagates detail-map toggle to rrGroundDetailOn uniform
    R._groundDetailOn = { value: 1 };
    R._detailsLastOn = undefined;
    const savedDM = R.Quality.detailMaps;
    try {
        R.Quality.detailMaps = () => false;
        R.syncMaterialDetails();
        assert.equal(R._groundDetailOn.value, 0, 'syncMaterialDetails disables ground detail when Quality.detailMaps() is false');
        R.Quality.detailMaps = () => true;
        R.syncMaterialDetails();
        assert.equal(R._groundDetailOn.value, 1, 'syncMaterialDetails re-enables ground detail when Quality.detailMaps() is true');
    } finally {
        R.Quality.detailMaps = savedDM;
        R._detailsLastOn = undefined;
    }
});

test('20261210.7 Low-preset static+blob shadows and weak-GPU static cube-map / single-bounce mirrors', () => {
    const F = R.Reflections, M = R.Mirrors, S = R.Shadows, B = R.BlobShadows, Q = R.Quality;
    assert.equal(F.WEAK_STATIC_CAPTURE, true);
    assert.equal(F.WEAK_SIZE, 64);
    assert.equal(M.WEAK_SINGLE_BOUNCE, true);
    assert.equal(M.WEAK_MAX_PLANES_LOW, 1);
    assert.equal(M.WEAK_MAX_PLANES_MED, 2);
    assert.equal(M.WEAK_SCALE, 0.75);
    assert.equal(M.WEAK_WATER_MIRRORS, false);
    assert.equal(Q.LOW_MIRRORS, true);
    assert.equal(S.STATIC_ONLY_ON_LOW, true);
    assert.equal(S.STATIC_LOW_RECENTER, 0.35);
    assert.equal(S.STATIC_LOW_SUN_SPAN, 48);
    assert.equal(B.enabled, true);
    assert.equal(B.ONLY_WITHOUT_DYNAMIC, true);

    // Weak GPU static cube-map: enabled while wanted, idles permanently once _ready
    const savedWeak = R.isWeakGpu, savedWanted = F.wanted, savedReady = F._ready;
    R.isWeakGpu = () => true;
    try {
        F.wanted = true;
        F._ready = false;
        assert.equal(F.enabled(), true, 'weak GPU enables static cube-map capture');
        assert.equal(F._captureSize(), 64, 'weak GPU uses 64px static cube-map');
        assert.equal(F.idle(), false, 'captures initial 6 faces before ready');
        F._ready = true;
        assert.equal(F.idle(), true, 'idles permanently once 6 static faces are captured');
        F.WEAK_STATIC_CAPTURE = false;
        assert.equal(F.enabled(), false, 'WEAK_STATIC_CAPTURE=false disables weak GPU capture');
    } finally {
        F.WEAK_STATIC_CAPTURE = true;
        F.wanted = savedWanted;
        F._ready = savedReady;
        R.isWeakGpu = savedWeak;
    }

    // Quality.mirrors() stays on at Low on weak GPUs when LOW_MIRRORS & WEAK_SINGLE_BOUNCE are true
    const savedG = Q.g;
    R.isWeakGpu = () => true;
    try {
        Q.g = 6;
        assert.equal(Q.mirrors(), true, 'Low enables single-bounce mirrors on weak GPU');
        Q.LOW_MIRRORS = false;
        assert.equal(Q.mirrors(), false, 'LOW_MIRRORS=false restores Low mirror cut');
    } finally {
        Q.LOW_MIRRORS = true;
        Q.g = savedG;
        R.isWeakGpu = savedWeak;
    }

    // Shadows._publish handles a single-cascade sun (STATIC_LOW_SUN_SPAN) cleanly without throwing
    const savedSun = S._sun, savedAtlas = S._atlas;
    try {
        S._atlas = { size: 256, band: 768 };
        S._sun = {
            candidate: { index: 0 },
            cascades: [{ span: 48, valid: true, dynValid: false, hasDyn: false, matrix: new Float32Array(16), bias: 0.01, pose: { dir: [0.3, 0.9, 0.3] } }]
        };
        const u = R.lightUniforms();
        S._publish(u);
        assert.equal(u.rrSunShadowInfo.value[3], 1, 'single static sun cascade publishes bitmask 1');
        assert.equal(u.rrSunShadowInfo.value[2], 0, 'no dynamic sun cascade in static-only mode');
        assert.ok(Math.abs(u.rrSunShadowTexel.value[0] - 48 / 768) < 1e-5);
        assert.equal(u.rrSunShadowTexel.value[1], u.rrSunShadowTexel.value[0], 'second texel falls back safely to cascade 0');
    } finally {
        S._sun = savedSun;
        S._atlas = savedAtlas;
    }

    // BlobShadows places instanced discs for dynamic characters when dynamic shadows are off, and hides when on
    const savedStaticOnly = S.staticOnly, savedActive = S._active, savedHeld = S.held;
    try {
        S._active = true; S.held = false; S.staticOnly = true;
        assert.equal(B.active(), true, 'BlobShadows active during static-only Low shadows');
        const scene = new THREE.Scene();
        const charObj = new THREE.Group();
        charObj.position.set(10, 0, 12);
        charObj.userData = { glbSize: { x: 1, y: 2, z: 1 }, reactorShadowCaster: 'dynamic' };
        const propObj = new THREE.Group();
        propObj.position.set(14, 0, 12);
        propObj.userData = { glbSize: { x: 2, y: 2, z: 2 }, reactorShadowCaster: 'static' };
        const mapScene = {
            _scene: scene,
            _modelInstances: new Map([
                ['c1', { object: charObj, character: { _reactorAir: 0 }, cameraBaseY: 0 }],
                ['p1', { object: propObj, character: { _reactorAir: 0 }, cameraBaseY: 0 }]
            ])
        };
        B.sync(mapScene);
        assert.ok(mapScene._blobShadowMesh && mapScene._blobShadowMesh.visible, 'blob shadow mesh created and visible');
        assert.equal(mapScene._blobShadowMesh.count, 1, 'draws blob for dynamic character only when static shadows are active');

        S.staticOnly = false;
        const savedQSh = Q.shadows;
        Q.shadows = () => true;
        try {
            B.sync(mapScene);
            assert.equal(mapScene._blobShadowMesh.visible, false, 'BlobShadows hides automatically when dynamic shadow maps are active');
        } finally { Q.shadows = savedQSh; }
        B.dispose(mapScene);
        assert.equal(mapScene._blobShadowMesh, null, 'dispose clears blob shadow mesh');
    } finally {
        S.staticOnly = savedStaticOnly;
        S._active = savedActive;
        S._held = savedHeld;
        S.held = savedHeld;
    }
});

test('20261215.1 gameplay regression guards: no propEvery animation freeze, no white wall flash, no foliage early return, and _sceneSig replacement detection', () => {
    // 1. Foliage vertex shader must not early-return inside #include <begin_vertex>, which left varyings uninitialized and stretched barrier triangles
    const folMat = R.foliageMaterial({ kind: 'flowers', colour: '#44aa44', tip: '#88dd88' });
    const folShader = {
        uniforms: {},
        vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
        fragmentShader: '#include <common>\nvoid main() {\n#include <color_fragment>\n}'
    };
    folMat.onBeforeCompile(folShader);
    const mainBody = folShader.vertexShader.split('void main()')[1] || '';
    assert.ok(!/gl_Position\s*=\s*vec4\(2\.0/.test(mainBody), 'foliage vertex main() must not write early clip-out gl_Position');
    assert.ok(!/\breturn\s*;/.test(mainBody), 'foliage vertex main() must not early-return before varyings initialize');

    // 2. Party characters must never be throttled by IDLE_ANIM_STRIDE even at Q.c >= 5
    const Q = R.Quality;
    const savedC = Q.c, savedFrame = global.Graphics ? global.Graphics.frameCount : undefined;
    const hadGraphics = 'Graphics' in global;
    const savedPlayer = global.$gamePlayer;
    const hadPlayer = '$gamePlayer' in global;
    const savedParty = R.partyCharacter;
    try {
        Q.c = 5;
        const player = { isMoving: () => false };
        const follower = { isMoving: () => false, _isFollower: true };
        const npc = { isMoving: () => false };
        global.$gamePlayer = player;
        R.partyCharacter = c => c === player || !!(c && c._isFollower);
        const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
        cam.position.set(0, 2, 4);
        cam.lookAt(0, 1, 0);
        cam.updateMatrixWorld(true);
        cam.updateProjectionMatrix();
        const obj = new THREE.Group();
        obj.userData = { glbSize: { x: 1, y: 2, z: 1 } };

        let followerSamples = 0, npcSamples = 0;
        const followerHolder = { stillNow: true, posedOnce: false };
        const npcHolder = { stillNow: true, posedOnce: false };
        for (let f = 1; f <= 12; f++) {
            global.Graphics = { frameCount: f };
            if (R.animationDue(followerHolder, follower, obj, cam)) followerSamples++;
            if (R.animationDue(npcHolder, npc, obj, cam)) npcSamples++;
        }
        assert.equal(followerSamples, 6, 'party follower keeps Q.partyStride()=2 (never throttled to IDLE_ANIM_STRIDE=4) when standing still at Q.c=5');
        assert.equal(npcSamples, 3, 'standing-still non-party NPC uses IDLE_ANIM_STRIDE=4 at Q.c=5');
    } finally {
        Q.c = savedC;
        R.partyCharacter = savedParty;
        if (hadGraphics) global.Graphics.frameCount = savedFrame; else delete global.Graphics;
        if (hadPlayer) global.$gamePlayer = savedPlayer; else delete global.$gamePlayer;
    }

    // 3. _rrPropSkip in syncCharacterModels must NEVER skip animated models (holder.rules / holder.effects) or moving NPCs at propEvery = 2 (c4) or 3 (c5)
    const modelsSrc = readRuntime('reactor_3d_models.js');
    assert.match(modelsSrc, /!\(kept\.holder\.rules && kept\.holder\.rules\.length\) && !\(kept\.holder\.effects && kept\.holder\.effects\.length\)/,
        '_rrPropSkip excludes models with animation rules or effects so gcd(propEvery, animationStride) > 1 never freezes animations');
    assert.match(modelsSrc, /!\(character\.isMoving && character\.isMoving\(\)\)/,
        '_rrPropSkip never skips moving characters');

    // 4. materialTexture marks loading Bitmaps with rrPending so streamed wall chunks wait in ShaderWarmup instead of flashing solid white 0xffffff
    const W = R.ShaderWarmup;
    const fakeScene = { _textures: [], _materialTextures: {} };
    let ready = false;
    const listeners = [];
    const fakeImg = { width: 64, height: 64, complete: true };
    const fakeBitmap = {
        isReady: () => ready,
        isError: () => false,
        addLoadListener: fn => listeners.push(fn),
        get canvas() { return ready ? fakeImg : null; }
    };
    const tex = R.MapScene.prototype.materialTexture.call(fakeScene, 'brick_wall', () => fakeBitmap);
    assert.ok(tex && tex.userData.rrPending === true, 'unloaded materialTexture sets rrPending = true');
    const texProps = new WeakMap();
    const fakeRenderer = {
        properties: { get(obj) { let p = texProps.get(obj); if (!p) texProps.set(obj, p = {}); return p; } },
        initTexture(t) { this.properties.get(t).__webglInit = true; this.properties.get(t).__version = t.version; }
    };
    const wallMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff });
    assert.equal(W.picturesReady(fakeRenderer, wallMat), false, 'ShaderWarmup holds wall mesh while Bitmap is still loading off disk');
    ready = true;
    for (const fn of listeners) fn();
    assert.equal(tex.userData.rrPending, undefined, 'fill() clears rrPending once Bitmap finishes loading');
    assert.equal(W.picturesReady(fakeRenderer, wallMat), false, 'ShaderWarmup queues newly loaded texture for GPU upload before showing');
    W.pump(fakeRenderer);
    assert.equal(W.picturesReady(fakeRenderer, wallMat), true, 'ShaderWarmup releases wall mesh once texture image is uploaded to GPU');

    // 5. ShaderWarmup._sceneSig detects 1-for-1 mesh replacements, DrawBatches._buildGen increments, and character-models child swaps
    const scene = new THREE.Scene();
    const pieces = new THREE.Group();
    pieces.name = 'pieces';
    const m1 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    pieces.add(m1);
    const chars = new THREE.Group();
    chars.name = 'character-models';
    const holderGroup = new THREE.Group();
    chars.add(holderGroup);
    scene.add(pieces);
    scene.add(chars);

    const sig0 = W._sceneSig(scene, 0);
    const m2 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    pieces.remove(m1);
    pieces.add(m2);
    const sig1 = W._sceneSig(scene, 0);
    assert.notEqual(sig1, sig0, '1-for-1 child mesh replacement in a group changes _sceneSig');

    const bodyA = new THREE.Group();
    holderGroup.add(bodyA);
    const sig2 = W._sceneSig(scene, 0);
    assert.notEqual(sig2, sig1, 'async GLB load into visible character holder changes _sceneSig');

    const bodyB = new THREE.Group();
    holderGroup.remove(bodyA);
    holderGroup.add(bodyB);
    const sig3 = W._sceneSig(scene, 0);
    assert.notEqual(sig3, sig2, '1-for-1 character model swap inside visible holder changes _sceneSig');

    R.DrawBatches._buildGen = ((R.DrawBatches._buildGen || 0) + 1) | 0;
    const sig4 = W._sceneSig(scene, 0);
    assert.notEqual(sig4, sig3, 'DrawBatches._buildGen increment changes _sceneSig');
});

test('readGlbClips parses LINEAR, STEP, and CUBICSPLINE tracks without dropping linear clips', () => {
    // Regression test for Elija.glb linear Walk/Run clips dropped when `picked` was block-scoped inside CUBICSPLINE.
    const times = new Float32Array([0, 0.5]);
    const linRot = new Float32Array([0, 0, 0, 1, 0, 0.7071, 0, 0.7071]);
    const cubicPos = new Float32Array([
        0, 0, 0,  1, 2, 3,  0, 0, 0,
        0, 0, 0,  4, 5, 6,  0, 0, 0
    ]);
    const totalBytes = times.byteLength + linRot.byteLength + cubicPos.byteLength;
    const bin = new Uint8Array(totalBytes);
    let off = 0;
    bin.set(new Uint8Array(times.buffer), off); const offTimes = off; off += times.byteLength;
    bin.set(new Uint8Array(linRot.buffer), off); const offLin = off; off += linRot.byteLength;
    bin.set(new Uint8Array(cubicPos.buffer), off); const offCubic = off;
    const json = {
        bufferViews: [
            { buffer: 0, byteOffset: offTimes, byteLength: times.byteLength },
            { buffer: 0, byteOffset: offLin, byteLength: linRot.byteLength },
            { buffer: 0, byteOffset: offCubic, byteLength: cubicPos.byteLength }
        ],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR' },
            { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' },
            { bufferView: 2, componentType: 5126, count: 6, type: 'VEC3' }
        ],
        animations: [
            {
                name: 'Walk',
                samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }],
                channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }]
            },
            {
                name: 'Hop',
                samplers: [{ input: 0, output: 2, interpolation: 'CUBICSPLINE' }],
                channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }]
            }
        ]
    };
    const clips = R.readGlbClips(json, bin, [{ name: 'LeftUpLeg' }]);
    assert.equal(clips.length, 2, 'both LINEAR and CUBICSPLINE clips are returned');
    assert.equal(clips[0].name, 'Walk');
    assert.equal(clips[0].tracks.length, 1);
    assert.equal(clips[0].tracks[0].name, 'LeftUpLeg.quaternion');
    assert.equal(clips[0].tracks[0].values.length, 8);
    assert.equal(clips[1].name, 'Hop');
    assert.equal(clips[1].tracks.length, 1);
    assert.equal(clips[1].tracks[0].name, 'LeftUpLeg.position');
    assert.deepEqual(Array.from(clips[1].tracks[0].values), [1, 2, 3, 4, 5, 6]);
    assert.equal(R.HalfHaze.WEAK_REUSE_EVERY, undefined, 'HalfHaze does not skip redraws with autoClear active');
});

test('20261216.6 regression guards: custom opening matrix, pooled Effekseer target texture, and VSync GpuPace', () => {
    const surroundSrc = readRuntime('reactor_3d_surround.js');
    const effectsSrc = readRuntime('reactor_3d_effects.js');
    const coreSrc = readRuntime('reactor_core.js');
    // 1. Custom openings compute their transform matrix on build and never freeze at identity before updateMatrix.
    assert.match(surroundSrc, /mesh\.rotation\.set\(at\.rx,\s*at\.ry,\s*0,\s*"YXZ"\);\s*mesh\.updateMatrix\(\);/);
    assert.doesNotMatch(surroundSrc, /if \(open >= 1 && mesh\.matrixAutoUpdate\) mesh\.matrixAutoUpdate = false;/);
    // 2. EffekseerScene.stop and GpuEffects.bindQuad never dispose pooled WebGLRenderTarget textures.
    assert.match(effectsSrc, /if \(quad\.texture && !quad\.texture\.isRenderTargetTexture\) quad\.texture\.dispose\(\);/);
    assert.match(effectsSrc, /if \(target\.width !== source\.width \|\| target\.height !== source\.height\)/);
    // 3. GpuPace does not arm under monitor VSync.
    assert.match(coreSrc, /if \(fl && \(\(fl\.spare && fl\.spare\(\)\) \|\| \(fl\.vsync && fl\.vsync\(\)\)\)\) return false;/);
    // 4. GeometryDetail does not coerce lean characters or cutout hair on High.
    assert.equal(R.GeometryDetail.WEAK_DETAIL_FLOOR, undefined);
    assert.equal(R.FarParts.WEAK_SOFT_HAIR_HEIGHT, undefined);
    // 5. BlobShadows attaches under mapScene.belowGroup() so it never redraws on a cleared depth in the "above" pass.
    const below = new THREE.Group(), scene = new THREE.Scene();
    scene.add(below);
    const fakeMapScene = { _scene: scene, belowGroup: () => below };
    const blobMesh = R.BlobShadows._ensureMesh(fakeMapScene);
    assert.equal(blobMesh.parent, below, 'BlobShadows mesh lives under belowGroup(), not directly under _scene');
    R.BlobShadows.dispose(fakeMapScene);
});

test('20261216.11 model video effects respawn when returning through a seamless custom opening', () => {
    const savedSurfaces = global.RPGReactorMediaSurfaces;
    const savedSpawn = R.spawnVideoEffect;
    const spawned = [];
    const activeIds = new Set();
    try {
        global.RPGReactorMediaSurfaces = {
            manager: {
                descriptor: id => activeIds.has(id) ? { id } : null
            }
        };
        R.spawnVideoEffect = function(effect, character, holder) {
            spawned.push(effect.name);
            const id = 900123;
            activeIds.add(id);
            (holder.videos || (holder.videos = {}))[effect.name] = id;
        };
        const holder = {
            effects: [{ name: 'Static Video', type: 'video', trigger: 'always', video: { file: 'static.mp4', width: 16, height: 9, loop: true } }],
            videos: { 'Static Video': 900123 },
            videosAsked: { 'Static Video': true }
        };
        // Simulate returning to Map 1 after Game_Map.setup wiped the media store (activeIds empty, stale holder.videos present)
        R.updateTriggeredEffects(holder, { eventId: () => 6 }, {});
        assert.deepEqual(spawned, ['Static Video'], 'stale holder.videos id is cleared and video effect respawns');
        assert.equal(holder.videos['Static Video'], 900123);
        // Once live in the store, subsequent updates must not respawn it again
        R.updateTriggeredEffects(holder, { eventId: () => 6 }, {});
        assert.equal(spawned.length, 1, 'live video effect is not respawned once present in store');
    } finally {
        R.spawnVideoEffect = savedSpawn;
        if (savedSurfaces === undefined) delete global.RPGReactorMediaSurfaces;
        else global.RPGReactorMediaSurfaces = savedSurfaces;
    }
});

test('20261219.4 classic battle startup, Early-Z, Effekseer quad/FBO, and weak-GPU LOD regression guards', () => {
    const r3d = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    const lighting = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8');
    const effects = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_effects.js'), 'utf8');
    const surround = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_surround.js'), 'utf8');
    const battleRoom = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    const scenes = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_scenes.js'), 'utf8');

    assert.match(battleRoom, /this\.uniforms = \(this\.view && R\.lightUniforms\) \? R\.lightUniforms\(\) : \{/);
    assert.match(battleRoom, /if \(this\.view && R\.lightUniforms\) \{[\s\S]{0,200}R\.litMaterial\(material\);[\s\S]{0,80}return;/);
    assert.match(r3d, /Reactor3D\.ProgramCache = \{/);
    assert.match(r3d, /if \(checked > 0 && allReady\) return Promise\.resolve\(\);/);
    assert.match(r3d, /const csMismatch = !!\(passCs && props && props\.outputColorSpace !== undefined && props\.outputColorSpace !== passCs\);/);
    assert.match(r3d, /WEAK_SHADOW_TEXEL_ERROR:\s*1\.5/);
    assert.match(r3d, /WEAK_FOLIAGE_PROP_FLOOR:\s*1\.75/);
    assert.match(r3d, /const idxCount = state\.source && state\.source\.index \? state\.source\.index\.count : 0;/);
    assert.match(r3d, /const noLoose = \(object\.isSkinnedMesh && idxCount < this\.SKINNED_MIN_INDICES\) \|\| isRigidCutout;/);
    assert.match(r3d, /if \(beforeProgs > 0 && renderer\.info\.programs\.length === beforeProgs && this\._startedThisFrame > 0\) this\._startedThisFrame--;/);
    assert.match(lighting, /if \(!material\.__rrDissolving && !\(dissolve\.value > -1e8\)\) return;/);
    assert.match(surround, /quad\.mesh\.visible = !!\(visible && fx\.ready === true && passOk\);/);
    assert.match(effects, /if \(this\._reactorInScene \|\| !this\._handle\) return;/);
    assert.match(effects, /reuseTargets:\s*true/);
    assert.match(effects, /play\._lastPose = new Float64Array\(19\)/);
    assert.match(effects, /const samples = \(Reactor3D\.isWeakGpu && Reactor3D\.isWeakGpu\(\)\) \? 0 : gl\.getParameter\(gl\.SAMPLES\);/);
    assert.match(effects, /Math\.max\(target\.width, W\)/);
    assert.match(battleRoom, /R\.LightGrid\.update\(this\.uniforms,gridFocus\)/);
    assert.doesNotMatch(battleRoom, /R\.LightGrid\.pack/);
    assert.match(battleRoom, /R\.LightVolume\.observe\(lights,seen,gridFocus\)/);
    assert.match(battleRoom, /R\.LightVolume\.frame\(this\.renderer,this\.world,this\.map,gridFocus\)/);
    assert.match(battleRoom, /this\._sharedMedia\|\|=new Map\(\)/);
    assert.match(battleRoom, /R\.EffekseerScene\.screenRect\(this\.camera,play\.world,radius,size\.width,size\.height,budget,32\)/);
    assert.match(scenes, /const mesh = new PIXI\.Mesh\(\{ geometry, texture: tex \}\);/);
    const models = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_models.js'), 'utf8');
    assert.match(models, /animState\.riding = false;\s*animState\.inputs = undefined;\s*animState\.travel = undefined;\s*animState\.seek = false;/);
});
