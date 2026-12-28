'use strict';

// What the WebGPU shaders were missing beside the WebGL2 ones, or did another way: the pieces' packed pictures and
// their relief, rocks batched after they were drawn, cliffs, cuts and dissolves, and values changed mid-game.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const runtime = name => path.join(repoRoot, 'runtime', name);

/** The runtime's 3D files on the WebGPU build of three, for one test. */
function withWebGpu(run) {
    const before = { THREE: global.THREE, THREE_TSL: global.THREE_TSL, Reactor3D: global.Reactor3D };
    const files = ['libs/three_webgpu.js', 'reactor_3d.js', 'reactor_3d_lighting.js', 'reactor_3d_world.js', 'reactor_3d_models.js', 'reactor_3d_webgpu.js'].map(runtime);
    try {
        for (const file of files) delete require.cache[require.resolve(file)];
        require(files[0]);
        const R = require(files[1]);
        for (const file of files.slice(2)) require(file);
        const THREE = global.THREE, W = R.WebGPU;
        W.SceneNodes.init();
        // A first material makes the shared functions; those that read the scene's light arrays need a device.
        W.Materials.upgrade(new THREE.MeshBasicMaterial(), null);
        for (const key of ['_archetypes', '_pieceAtlasArchetypes', '_groundArchetypes']) W.Materials[key].clear();
        const TSL = THREE.TSL;
        W.Materials._lightFn = () => TSL.vec3(1, 1, 1);
        W.Materials._shadowFn = W.Materials._shadowFnFast = () => TSL.float(1);
        W.Materials._toneFn = colour => colour;
        W.Materials._lvlCutFn = W.Materials._shineFn = null;
        return run({ THREE, R, W, M: W.Materials });
    } finally {
        for (const file of files) delete require.cache[require.resolve(file)];
        for (const [key, value] of Object.entries(before)) if (value === undefined) delete global[key]; else global[key] = value;
    }
}

/** The WGSL a mesh is drawn with, and how many buffers, textures and samplers its fragment stage binds. */
function wgsl(THREE, mesh) {
    if (typeof global.GPUShaderStage === 'undefined') global.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
    const renderer = {
        isWebGPURenderer: true, coordinateSystem: THREE.WebGPUCoordinateSystem, outputColorSpace: THREE.LinearSRGBColorSpace,
        toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, contextNode: new THREE.ContextNode(), library: new THREE.StandardNodeLibrary(),
        lighting: { getNode: () => null }, clippingContext: { unionClippingCount: 0, intersectionPlanes: [], unionPlanes: [], cacheKey: '' },
        clippingPlanes: [], localClippingEnabled: false, shadowMap: { enabled: false }, debug: { diagnostics: false },
        hasCompatibility: () => false, getMaxAnisotropy: () => 1, getOutputColorSpace: () => THREE.LinearSRGBColorSpace,
        getRenderTarget: () => null, getMRT: () => null, hasFeature: () => false,
        backend: { isWebGPUBackend: true, compatibilityMode: false, hasFeature: () => false, coordinateSystem: THREE.WebGPUCoordinateSystem,
            utils: { getTextureSampleData: () => ({ primarySamples: 1 }) } }
    };
    const builder = new THREE.WGSLNodeBuilder(mesh, renderer);
    builder.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    builder.scene = new THREE.Scene();
    builder.build();
    const fragment = builder.fragmentShader, count = pattern => (fragment.match(pattern) || []).length;
    return { fragment, vertex: builder.vertexShader, buffers: count(/var<uniform>/g), samplers: count(/: sampler(_comparison)?;/g), textures: count(/: texture_/g) };
}

const picture = THREE => {
    const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
};
const relief = THREE => ({ map: { value: picture(THREE) }, params: { value: new THREE.Vector4(1, 0, 0.5, 0) }, uvScale: { value: 1 }, triScale: { value: 0.5 }, maps: true, _hasTexture: false });
/** Stays inside what WebGPU promises every machine: 12 uniform buffers, 16 textures and 16 samplers a stage. */
function fits(shader, name) {
    assert.ok(shader.buffers <= 12, `${name}: ${shader.buffers} uniform buffers`);
    assert.ok(shader.textures <= 16 && shader.samplers <= 16, `${name}: ${shader.textures} textures, ${shader.samplers} samplers`);
}

test('a rock batched after WebGPU drew it is still laid as a rock, in the one layer its material has', () => withWebGpu(({ THREE, R, M }) => {
    const material = new THREE.MeshBasicMaterial({ map: picture(THREE), vertexColors: true, side: THREE.DoubleSide });
    material.__reactorPieces = material.__reactorRock = true;
    material.__reactorTriplanar = 0.2;
    R.litMaterial(material);
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3).fill(1), 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.pieces = true;
    mesh.userData.rrBatchCell = { x: 0, y: 0, sort: null };
    new THREE.Group().add(mesh);
    const LP = R.LayeredPieces, scene = {}, laid = { mode: LP.modeOf(mesh), key: R.DrawBatches.keyOf(mesh, scene), layer: LP.register(scene, material) };
    assert.equal(laid.mode, 2);
    mesh.material = M.upgrade(material, mesh);
    assert.notEqual(mesh.material, material);
    assert.equal(LP.modeOf(mesh), 2, 'its own way of laying its picture');
    assert.equal(R.DrawBatches.keyOf(mesh, scene), laid.key, 'the batch it was in');
    assert.equal(LP.register(scene, mesh.material), laid.layer, 'no second layer');
    assert.equal(scene._layeredPieces.list.length, 1);
}));

test('a piece\'s picture is packed from its file, not from the flipped copy its texture holds while it goes up', () => {
    const before = { THREE: global.THREE, Reactor3D: global.Reactor3D };
    try {
        for (const name of ['libs/three.js', 'reactor_3d.js', 'reactor_3d_world.js']) delete require.cache[require.resolve(runtime(name))];
        require(runtime('libs/three.js'));
        const R = require(runtime('reactor_3d.js'));
        require(runtime('reactor_3d_world.js'));
        const file = { tagName: 'IMG', width: 256, height: 256 }, flipped = { width: 256, height: 256, close() {} };
        const texture = new global.THREE.Texture(file);
        assert.equal(R.LayeredPieces.picture(texture), file);
        R.ShaderWarmup._held.set(texture.source, { image: file, bitmap: flipped, waiting: new Set([texture]) });
        texture.image = flipped;
        assert.equal(R.LayeredPieces.picture(texture), file);
        assert.equal(R.LayeredPieces.picture(null), null);
    } finally {
        global.THREE = before.THREE;
        global.Reactor3D = before.Reactor3D;
    }
});

test('packed pieces read their layers as they lie, with their relief once it is in', () => withWebGpu(({ THREE, R, M }) => {
    const LP = R.LayeredPieces, scene = {};
    for (const mode of [0, 2]) {
        const material = LP.materialFor(scene, mode), u = scene._layeredPieces.uniforms;
        const geometry = new THREE.BoxGeometry(1, 1, 1), count = geometry.attributes.position.count;
        geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
        geometry.setAttribute('rrPieceLayer', new THREE.BufferAttribute(new Float32Array(count), 1));
        const mesh = new THREE.Mesh(geometry, material);
        const drawn = mesh.material = M.upgrade(material, mesh), max = drawn.__rrPieceAtlasMax;
        const shader = wgsl(THREE, mesh);
        fits(shader, 'pieces ' + mode);
        assert.match(shader.fragment, /texture_2d_array/);
        assert.equal(drawn.__rrPieceUvData[(2 * max) * 4 + 3], 0, 'no relief before its pictures are in');
        u.rrPieceDetails.value = new THREE.DataArrayTexture(new Uint8Array(2 * 2 * 4), 2, 2, 1);
        u.rrPieceDetParams.value.set([1.2, 0.6, 0.4, 1], 0);
        u.rrPieceDetailOn.value = 1;
        u.rrPieceUvXform.value.__rrStamp = (u.rrPieceUvXform.value.__rrStamp || 0) + 1;
        const version = drawn.__rrDynVer | 0;
        M.syncDynamicProps(material, drawn);
        assert.equal(drawn._rrPieceDetails, u.rrPieceDetails.value);
        assert.deepEqual(Array.from(drawn.__rrPieceUvData.slice(2 * max * 4, 2 * max * 4 + 4)).map(v => +v.toFixed(3)), [1.2, 0.6, 0.4, 1]);
        assert.ok((drawn.__rrDynVer | 0) > version, 'the change is drawn');
        // Turned off in the options: the pictures stay, the relief goes.
        u.rrPieceDetailOn.value = 0;
        M.syncDynamicProps(material, drawn);
        assert.equal(drawn.__rrPieceUvData[(2 * max) * 4 + 3], 0);
    }
    const source = fs.readFileSync(runtime('reactor_3d_webgpu.js'), 'utf8');
    assert.match(source, /const pUv = uv\(\)\.mul\(ux\.xy\)\.add\(ux\.zw\);/, 'no turned v: the layers are packed bottom row first');
}));

test('a single piece takes its material\'s repeat, relief and sheen when its files are read', () => withWebGpu(({ THREE, R, M }) => {
    for (const rock of [false, true]) {
        const material = new THREE.MeshBasicMaterial({ map: picture(THREE) }), detail = relief(THREE);
        material.map.repeat.set(2, 3);
        material.__reactorPieces = true;
        material.userData.rrDetail = detail;
        if (rock) R.triplanarMaterial(material, 5);
        R.litMaterial(material);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material), drawn = mesh.material = M.upgrade(material, mesh);
        fits(wgsl(THREE, mesh), rock ? 'rock' : 'wall');
        assert.equal(drawn._rrDetailSet.w, 0);
        detail.uvScale.value = 0.5;
        detail.triScale.value = 0.25;
        detail.map.value = picture(THREE);
        detail.params.value.set(1.4, 0.6, 0.5, 1);
        const version = drawn.__rrDynVer | 0;
        M.syncDynamicProps(material, drawn);
        assert.deepEqual(drawn._rrDetailSet.toArray(), [1.4, 0.6, 0.5, 1]);
        assert.equal(drawn._rrDetailMap, detail.map.value);
        if (rock) assert.equal(drawn._rrTriScale, 0.25);
        else assert.deepEqual(drawn._rrMapFit.toArray(), [1, 1.5, 0, 0]);
        assert.ok((drawn.__rrDynVer | 0) > version);
        const settled = drawn.__rrDynVer | 0;
        M.syncDynamicProps(material, drawn);
        assert.equal(drawn.__rrDynVer | 0, settled, 'and nothing is drawn anew while it stands');
    }
}));

test('a floor\'s cliff arrives with its slope, tint, repeat and relief, and a flat chunk takes none', () => withWebGpu(({ THREE, R, M }) => {
    const cliff = picture(THREE), material = new THREE.MeshBasicMaterial({ map: picture(THREE) });
    R.litMaterial(material);
    const ground = material.__reactorGroundSlope = { cliff: null, detail: null, band: new THREE.Vector2(0.3, 0.5), tint: new THREE.Vector3(0.5, 0.6, 0.7), tiles: new THREE.Vector2(10, 12), ground: null };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material), drawn = mesh.material = M.upgrade(material, mesh);
    fits(wgsl(THREE, mesh), 'floor');
    assert.equal(drawn._rrGCliffSet.y, 0);
    ground.cliff = cliff;
    ground.detail = relief(THREE);
    ground.detail.params.value.set(1, 0.3, 0.5, 1);
    M.syncDynamicProps(material, drawn);
    assert.equal(drawn._rrGCliff, cliff);
    assert.deepEqual([drawn._rrGCliffSet.x, drawn._rrGCliffSet.y], [0.5, 1]);
    assert.deepEqual(drawn._rrGBand.toArray(), [0.3, 0.5]);
    assert.deepEqual(drawn._rrGTint.toArray(), [0.5, 0.6, 0.7]);
    assert.deepEqual(drawn._rrGTiles.toArray(), [10, 12]);
    if (drawn._rrGCliffRelief) assert.deepEqual(drawn._rrGCliffRelief.toArray(), [1, 0.3, 0.5, 1]);
    ground.noCliff = true;
    M.syncDynamicProps(material, drawn);
    assert.equal(drawn._rrGCliffSet.y, 0);
}));

test('a battle\'s cut and a dissolve reach a placed model, and a character\'s own body is never cut', () => withWebGpu(({ THREE, R, M }) => {
    const model = extra => {
        const material = new THREE.MeshBasicMaterial({ map: picture(THREE) });
        material.__reactorModel = true;
        material.userData = Object.assign({}, extra);
        R.litMaterial(material);
        return material;
    };
    const tree = model({ rrFightStump: { value: 1e9 }, rrCutBody: { value: 0 } });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), tree), drawn = mesh.material = M.upgrade(tree, mesh);
    assert.equal(drawn.__rrHasModelCut, true);
    const shader = wgsl(THREE, mesh);
    fits(shader, 'model');
    assert.match(shader.fragment, /discard/);
    tree.userData.rrFightStump.value = 1.5;
    M.syncDynamicProps(tree, drawn);
    assert.equal(drawn._rrCut.x, 1.5);

    assert.equal(M._wantsModelCut(model({ rrCutBody: { value: 1 } })), false);
    assert.equal(M._wantsModelCut(model({ rrCutBody: { value: 1 }, rrDissolve: { value: -1e9 } })), true, 'but it can dissolve');

    // One that begins to dissolve after it was drawn gets the shader that can.
    const body = model({ rrCutBody: { value: 1 } }), figure = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), body), first = figure.material = M.upgrade(body, figure);
    assert.equal(first.__rrHasModelCut, false);
    body.userData.rrDissolve = { value: 0.4 };
    M._touched.add(body);
    const state = { remade: M._remade }, scene = {};
    M.syncTouched(scene, state);
    assert.equal(first.__rrOutdated, true);
    assert.equal(scene.__rrMatDirty, true);
    const second = M.upgrade(body, figure);
    assert.equal(second.__rrHasModelCut, true);
    assert.equal(second._rrCut.z, 0.4);
}));

test('a flash or a fade written to a model reaches its shader and the group it is recorded in, whichever of its materials was written', () => withWebGpu(({ THREE, R, M }) => {
    const material = new THREE.MeshBasicMaterial({ map: picture(THREE) });
    material.__reactorModel = true;
    R.litMaterial(material);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material), drawn = mesh.material = M.upgrade(material, mesh), scene = { _rrBundleGen: 4 };
    material.color.setRGB(1, 0.2, 0.2);
    M._touched.add(material);
    M.syncTouched(scene, {});
    assert.ok(drawn.color.equals(material.color));
    assert.equal(scene._rrBundleGen, undefined, 'recorded again');
    drawn.opacity = 0.5;
    drawn.transparent = true;
    M._touched.add(drawn);
    M.syncTouched(scene, {});
    assert.deepEqual([material.opacity, material.transparent], [0.5, true]);
    assert.equal(M._touched.size, 0);
}));

test('the sight line, the party behind walls and the opened houses are handed to the WebGPU shaders', () => withWebGpu(({ R, W }) => {
    const sn = W.SceneNodes, value = v => ({ value: v }), F = R.CUTAWAY_FOCI, O = R.CUTAWAY_OPENINGS;
    const cut = { rrCutRadius: value(2), rrCutBattle: value(1), rrCutEye: value([1, 2, 3]), rrCutFocus: value([4, 5, 6]), rrGhostWidth: value(0.7),
        rrCutFocusCount: value(2), rrCutFoci: value(Float32Array.from([1, 2, 3, 7, 8, 9])), rrOpenCount: value(2), rrOpenFeet: value(1), rrOpenLow: value(0.5),
        rrOpenAll: value([0, 0, 9, 9]), rrOpenBox: value(Float32Array.from([0, 0, 4, 4, 5, 5, 9, 9])), rrOpenTop: value(Float32Array.from([2, 3])) };
    sn._updateCutaway(cut);
    assert.deepEqual([sn.cutRadius.value, sn.cutBattle.value, sn.cutFocusCount.value, sn.openCount.value], [2, 1, 2, 2]);
    assert.deepEqual(sn.cutParts.array[1].toArray().slice(0, 3), [7, 8, 9]);
    assert.deepEqual(sn.cutParts.array[F + 1].toArray(), [5, 5, 9, 9]);
    assert.deepEqual(sn.cutParts.array[F + O].toArray().slice(0, 2), [2, 3]);
    sn._updateCutaway(null);
    assert.deepEqual([sn.cutRadius.value, sn.openCount.value], [0, 0]);
}));

test('a model drawn on WebGPU gets materials of its own from its source, not from the upgrade it draws with', () => withWebGpu(({ THREE, R, M }) => {
    const source = new THREE.MeshBasicMaterial({ color: 0x336699 }), shared = source.clone();
    shared.__reactorModel = shared.__rrShared = true;
    shared.__rrSource = source;
    R.litMaterial(shared);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared), object = new THREE.Group();
    object.add(mesh);
    mesh.material = M.upgrade(shared, mesh);
    R.ownModelMaterials({ object });
    assert.notEqual(mesh.material, shared);
    assert.ok(!mesh.material.isNodeMaterial || !mesh.material.__rrSrcMat, 'a plain material, upgraded at its next draw');
}));

test('the 3D picture on a 2D layer keeps filling the screen when its resolution follows the frame rate', () => {
    const source = fs.readFileSync(runtime('reactor_sprites.js'), 'utf8'), start = source.indexOf('Spriteset_Map.prototype.updateReactor3DTexture = function');
    const body = source.slice(start, source.indexOf('\n};', start) + 3);
    const context = { Spriteset_Map: function() {}, Graphics: { width: 1280, height: 720 } };
    vm.runInNewContext(body, context);
    const drawn = [], pass = { surface: { width: 1280, height: 720 }, texture: { source: { updates: 0, update() { this.updates++; } } }, sprite: {},
        context: { clearRect: () => drawn.push('clear'), drawImage: image => drawn.push(image.width) } };
    const show = (width, height) => context.Spriteset_Map.prototype.updateReactor3DTexture(pass, { width, height });
    show(1280, 720);
    assert.deepEqual([drawn.splice(0), pass.sprite.width], [['clear', 1280], undefined]);
    show(960, 540);
    assert.deepEqual([pass.surface.width, pass.surface.height, pass.sprite.width, pass.sprite.height], [960, 540, 1280, 720]);
    assert.equal(pass.texture.source.updates, 2);
});
