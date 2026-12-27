'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');

function loadWebGpuRuntime() {
    const bundlePath = path.join(repoRoot, 'runtime', 'libs', 'three_webgpu.js');
    const r3dPath = path.join(repoRoot, 'runtime', 'reactor_3d.js');
    const litPath = path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js');
    const worldPath = path.join(repoRoot, 'runtime', 'reactor_3d_world.js');
    const wgpuPath = path.join(repoRoot, 'runtime', 'reactor_3d_webgpu.js');
    delete require.cache[require.resolve(bundlePath)];
    delete require.cache[require.resolve(r3dPath)];
    delete require.cache[require.resolve(litPath)];
    delete require.cache[require.resolve(worldPath)];
    delete require.cache[require.resolve(wgpuPath)];
    require(bundlePath);
    const R = require(r3dPath);
    require(litPath);
    require(worldPath);
    require(wgpuPath);
    return { THREE: global.THREE, R, WGPU: R.WebGPU };
}

function makeFakeWgslRenderer(THREE) {
    if (typeof global.GPUShaderStage === 'undefined') {
        global.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
    }
    return {
        isWebGPURenderer: true,
        coordinateSystem: THREE.WebGPUCoordinateSystem,
        outputColorSpace: THREE.LinearSRGBColorSpace,
        toneMapping: THREE.NoToneMapping,
        toneMappingExposure: 1,
        contextNode: new THREE.ContextNode(),
        library: new THREE.StandardNodeLibrary(),
        lighting: { getNode: () => null },
        clippingContext: { unionClippingCount: 0, intersectionPlanes: [], unionPlanes: [], cacheKey: '' },
        clippingPlanes: [],
        localClippingEnabled: false,
        shadowMap: { enabled: false },
        debug: { diagnostics: false },
        hasCompatibility: () => false,
        getMaxAnisotropy: () => 1,
        getOutputColorSpace: () => THREE.LinearSRGBColorSpace,
        getRenderTarget: () => null,
        getMRT: () => null,
        hasFeature: () => false,
        backend: {
            isWebGPUBackend: true,
            compatibilityMode: false,
            hasFeature: () => false,
            utils: {
                getTextureSampleData: () => ({ primarySamples: 1 })
            },
            coordinateSystem: THREE.WebGPUCoordinateSystem
        }
    };
}

test('3D tile geometry builds billboard mountain groups with offsets and uvBounds for upright A2 and B tiles', () => {
    const { R } = loadWebGpuRuntime();
    const width = 6;
    const height = 6;
    const data = new Array(width * height * 6).fill(0);
    const setCell = (x, y, z, tileId) => {
        data[(z * height + y) * width + x] = tileId;
    };
    // Fill ground (z=0) with grass A2 autotile (2816), plus upright mountain A2 tiles (3008) on z=1 and upright B tiles (10) on z=2.
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            setCell(x, y, 0, 2816);
        }
    }
    setCell(1, 2, 1, 3008);
    setCell(2, 2, 1, 3008);
    setCell(3, 2, 1, 3008);
    setCell(2, 3, 2, 10);

    const flags = new Array(8192).fill(0);
    // Mark mountain autotile kind (3008) and B tile (10) impassable so uprightPredicate treats them as upright billboards.
    flags[3008] = 0x0f;
    flags[10] = 0x0f;

    const mapData = { width, height, tilesetId: 1, data };
    const tilesets = [null, { id: 1, name: 'World', tilesetNames: ['', 'World_A2', '', '', '', 'World_B', '', '', ''], flags }];

    const prevTilesets = global.$dataTilesets;
    try {
        global.$dataTilesets = tilesets;
        R.setClassification({
            tilesets: {
                1: {
                    [R.classKey(3008)]: R.CLASS_FOLIAGE,
                    [R.classKey(10)]: R.CLASS_UPRIGHT
                }
            }
        });
        const built = R.Geometry.build(mapData, {
            tileSize: 48,
            elevationAt: (x, y) => R.elevationAt(mapData, x, y),
            isUpright: R.uprightPredicate(1, flags),
            isAuthored: tileId => R.isClassified(1, tileId),
            isScenery: R.sceneryPredicate(1),
            isFoliage: R.foliagePredicate(1),
            isPanel: R.panelPredicate(1),
            isAbove: R.abovePredicate(flags),
            standInFor: tileId => R.standInFor(1, tileId),
            topFaceFor: tileId => R.topFaceFor(1, tileId),
            sceneryHeightFor: tileId => R.sceneryHeightFor(1, tileId),
            wallHeightAt: (x, y) => R.wallHeightAt(mapData, x, y),
            roofStyleFor: tileId => R.roofStyleFor(1, tileId),
            declaredAt: tileId => R.objectAt(1, tileId)
        });
        assert.ok(built && Array.isArray(built.groups) && built.groups.length > 0, 'map builds tile groups');
        const bbGroups = built.groups.filter(g => g.billboard);
        assert.ok(bbGroups.length >= 2, `Expected multiple billboard groups (A2 + B), got ${bbGroups.length}`);
        const mountainGroup = bbGroups.find(g => g.setNumber === 1 && g.positions.length > 0);
        assert.ok(mountainGroup, 'A2 sheet (set 1) produces billboard mountain geometry');
        assert.ok(mountainGroup.offsets && mountainGroup.offsets.length === (mountainGroup.positions.length / 3) * 2,
            'billboard mountains supply per-vertex offset attribute');
        assert.ok(mountainGroup.bounds && mountainGroup.bounds.length === (mountainGroup.positions.length / 3) * 4,
            'billboard mountains supply per-vertex uvBounds attribute');
    } finally {
        global.$dataTilesets = prevTilesets;
    }
});

test('WebGPU upgrades 2D-in-3D billboard mountains, uvBounds clamp, TransparentPixels, and compiles valid WGSL', () => {
    const prevThree = global.THREE;
    const prevTsl = global.THREE_TSL;
    try {
        const { THREE, R, WGPU } = loadWebGpuRuntime();
        WGPU.SceneNodes.init();

        const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;

        // 1. Blended billboard tile pass (like Infernis Prime mountains)
        const srcBlend = R.billboardMaterial(tex, false);
        R.clampToTile(srcBlend, 'reactor3d-billboard-clamped');
        R.litMaterial(srcBlend);
        R.TransparentPixels.install(srcBlend);

        // 2. Opaque-core billboard pass with edgeHinged=true
        const srcCore = R.billboardMaterial(tex, true);
        srcCore.transparent = false;
        srcCore.depthWrite = true;
        srcCore.alphaTest = 1.0;
        R.clampToTile(srcCore, 'reactor3d-billboard-clamped');
        R.litMaterial(srcCore);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]), 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
        geo.setAttribute('offset', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0.5, 0, -0.5, 1]), 2));
        geo.setAttribute('uvBounds', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1]), 4));
        const meshBlend = new THREE.Mesh(geo, srcBlend);
        const meshCore = new THREE.Mesh(geo, srcCore);

        const upBlend = WGPU.Materials.upgrade(srcBlend, meshBlend);
        const upCore = WGPU.Materials.upgrade(srcCore, meshCore);

        assert.ok(upBlend && upBlend.isNodeMaterial, 'blended tile billboard upgrades to NodeMaterial');
        assert.ok(upCore && upCore.isNodeMaterial, 'opaque-core tile billboard upgrades to NodeMaterial');
        assert.equal(upBlend.__rrIsTileBillboard, true);
        assert.equal(upCore.__rrIsTileBillboard, true);
        assert.equal(upBlend._rrFootScale, 1.0, 'non-edge-hinged billboard keeps footwardScale = 1');
        assert.equal(upCore._rrFootScale, 0.0, 'edge-hinged billboard sets footwardScale = 0');
        assert.ok(upBlend.positionNode && upBlend.vertexNode, 'billboard attaches positionNode and upright-depth vertexNode');
        assert.equal(upBlend._rrFlags.z, 0.0005, 'TransparentPixels enables 0.0005 alpha discard on blended tile pass');
        assert.equal(upCore._rrFlags.z, 1.0, 'opaqueCore keeps alphaTest = 1.0');

        // Verify SceneNodes.sync propagates Reactor3D.BILLBOARD_TILT
        const prevTilt = R.BILLBOARD_TILT;
        R.BILLBOARD_TILT = 0.25;
        WGPU.SceneNodes.sync(null, null);
        assert.equal(WGPU.SceneNodes.billboardTilt.value, 0.25, 'SceneNodes.sync updates billboardTilt from Reactor3D.BILLBOARD_TILT');
        R.BILLBOARD_TILT = prevTilt;

        // Verify real Three.js WGSLNodeBuilder compilation produces valid WGSL with offset expansion + uvBounds clamp
        const TSL = THREE.TSL;
        const fakeRenderer = makeFakeWgslRenderer(THREE);
        // Use lightweight tone/light stubs to avoid uniformArray size limits without full WebGPUBackend
        WGPU.Materials._archetypes.clear();
        WGPU.Materials._lightFn = () => TSL.vec3(1.0, 1.0, 1.0);
        WGPU.Materials._shadowFn = () => TSL.float(1.0);
        WGPU.Materials._toneFn = rgb => rgb;
        WGPU.Materials._lvlCutFn = null;
        WGPU.Materials._shineFn = null;
        WGPU.Materials._cache.delete(srcBlend);

        const upCompile = WGPU.Materials.upgrade(srcBlend, meshBlend);
        meshBlend.material = upCompile;
        const builder = new THREE.WGSLNodeBuilder(meshBlend, fakeRenderer);
        builder.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
        builder.scene = new THREE.Scene();
        builder.build();
        assert.ok(builder.vertexShader && builder.vertexShader.length > 200, 'billboard vertex WGSL compiled');
        assert.ok(builder.fragmentShader && builder.fragmentShader.length > 200, 'billboard fragment WGSL compiled');
        assert.match(builder.vertexShader, /\boffset\s*:\s*vec2<f32>/, 'vertex WGSL binds offset attribute');
        assert.match(builder.vertexShader, /\buvBounds\s*:\s*vec4<f32>/, 'vertex WGSL passes uvBounds attribute');
        assert.match(builder.fragmentShader, /clamp\(/, 'fragment WGSL clamps tile UV to uvBounds');
    } finally {
        global.THREE = prevThree;
        global.THREE_TSL = prevTsl;
    }
});

test('WebGPU straight-depth 2D character sprite billboards sync depth params and animated belowGroup avoids static bundling', () => {
    const prevThree = global.THREE;
    const prevTsl = global.THREE_TSL;
    try {
        const { THREE, R, WGPU } = loadWebGpuRuntime();
        WGPU.SceneNodes.init();

        const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
        tex.needsUpdate = true;

        // Straight-depth 2D character sprite material (matching syncCharacterBillboards)
        const srcChar = new THREE.MeshBasicMaterial({
            map: tex,
            transparent: true,
            depthTest: true,
            depthWrite: true,
            alphaTest: 0.35,
            side: THREE.DoubleSide
        });
        R.straightenBillboardDepth(srcChar);
        R.litMaterial(srcChar);

        const charGeo = new THREE.PlaneGeometry(1, 1);
        charGeo.translate(0, 0.5, 0);
        const charMesh = new THREE.Mesh(charGeo, srcChar);

        const scene = new THREE.Scene();
        const charGroup = new THREE.Group();
        charGroup.name = 'character-billboards';
        charGroup.add(charMesh);
        scene.add(charGroup);

        // 2D-in-3D tile belowGroup with paired opaqueCore + transparent blend + animated A1 tiles
        const belowGroup = new THREE.Group();
        belowGroup.userData.rrBelowGroup = true;
        const animGeo = new THREE.BufferGeometry();
        animGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
        animGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
        animGeo.setAttribute('uvBounds', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1]), 4));
        animGeo.userData.__rrAnimatedUv = true;

        const mOpaque = new THREE.MeshBasicMaterial({ map: tex, transparent: false, alphaTest: 1.0, side: THREE.DoubleSide });
        const mBlend = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
        const mAnim = new THREE.MeshBasicMaterial({ map: tex, transparent: false, alphaTest: 1.0, side: THREE.DoubleSide });
        belowGroup.add(new THREE.Mesh(animGeo, mOpaque), new THREE.Mesh(animGeo, mBlend), new THREE.Mesh(animGeo, mAnim));
        scene.add(belowGroup);

        WGPU.Materials.prepareScene(scene);

        const upChar = charMesh.material;
        assert.ok(upChar && upChar.isNodeMaterial, 'character billboard upgrades to NodeMaterial');
        assert.equal(upChar.__rrIsStraightDepth, true);
        assert.ok(upChar.vertexNode, 'straight-depth character billboard attaches vertexNode');
        assert.strictEqual(upChar.userData.rrDepthLift, srcChar.userData.rrDepthLift,
            'upgraded material shares rrDepthLift uniform holder so _updateCharacterBillboard updates take effect');

        // Mutating holder.object.material.userData (as _updateCharacterBillboard does) syncs into _rrDepthParams
        upChar.userData.rrDepthLift.value = 1.25;
        upChar.userData.rrDepthShiftX.value = -0.15;
        upChar.userData.rrDepthShiftZ.value = 0.45;
        const prevDynVer = upChar.__rrDynVer | 0;
        WGPU.Materials.prepareScene(scene);
        assert.equal(upChar._rrDepthParams.x, 1.25);
        assert.equal(upChar._rrDepthParams.y, -0.15);
        assert.equal(upChar._rrDepthParams.z, 0.45);
        assert.ok((upChar.__rrDynVer | 0) > prevDynVer, 'updating depth params bumps __rrDynVer for fast observer');

        // Animated A1 tile mesh inside belowGroup must not be locked static
        for (const child of belowGroup.children) {
            assert.notEqual(child.static, true, 'animated A1 tile mesh must not be marked obj.static = true');
        }

        // Bundles must skip bundling a 2D-in-3D belowGroup with transparent/animated tiles
        WGPU.Bundles.beginMainPass(scene, null);
        assert.notEqual(belowGroup.isBundleGroup, true,
            '2D-in-3D belowGroup with transparent blend passes / animated A1 tiles must not freeze in a static RenderBundle');
        WGPU.Bundles.endMainPass();
    } finally {
        global.THREE = prevThree;
        global.THREE_TSL = prevTsl;
    }
});

test('2D-in-3D zoom seam guards: T-junction stitching, stacked-layer polygonOffset, and editor fitCameraDepth', () => {
    const prevThree = global.THREE;
    const prevTsl = global.THREE_TSL;
    try {
        const { THREE, R, WGPU } = loadWebGpuRuntime();
        WGPU.SceneNodes.init();

        // 1. A5 road tile (1544) next to an A2 autotile ground (2816) stitches the shared edge midpoint
        //    at (1, 0, 0.5) so no subpixel T-junction crack opens while zooming in and out.
        const mapData = {
            width: 2,
            height: 1,
            data: [
                2816, 1544, // layer 0: A2 autotile west, A5 road east
                0, 3344,    // layer 1: stacked road overlay on east cell
                0, 0,
                0, 0
            ]
        };
        const built = R.Geometry.build(mapData, { elevationAt: () => 0 });
        const roadGroup = built.groups.find(g => g.setNumber === 4 && g.layer === 0);
        assert.ok(roadGroup, 'A5 road tile builds in set 4 layer 0');
        let hasMidpoint = false;
        for (let i = 0; i < roadGroup.positions.length; i += 3) {
            if (roadGroup.positions[i] === 1 && roadGroup.positions[i + 1] === 0 && roadGroup.positions[i + 2] === 0.5) {
                hasMidpoint = true;
                break;
            }
        }
        assert.ok(hasMidpoint, 'A5 road tile bordering an A2 autotile includes shared midpoint vertex (1, 0, 0.5)');

        // 2. Stacked flat ground layers (layer > 0) receive matching hardware polygonOffset on both
        //    opaqueCore and blend pass, and WebGPU upgrade preserves it with distinct Warmup pipe keys.
        const fakeBmp = { width: 768, height: 768, canvas: { width: 768, height: 768 } };
        const fakeBitmaps = [fakeBmp, fakeBmp, fakeBmp, fakeBmp, fakeBmp];
        const mapScene = new R.MapScene(mapData, fakeBitmaps, { tileSize: 48, flags: [] });
        const layer1Mats = mapScene._materials.filter(m => m.polygonOffset === true);
        assert.ok(layer1Mats.length >= 2, 'layer 1 flat tile opaqueCore and blend pass both receive polygonOffset');
        for (const m of layer1Mats) {
            assert.equal(m.polygonOffsetFactor, -1);
            assert.equal(m.polygonOffsetUnits, -2);
            const up = WGPU.Materials.upgrade(m, null);
            assert.equal(up.polygonOffset, true, 'WebGPU upgrade preserves polygonOffset');
            assert.equal(up.polygonOffsetFactor, -1);
            assert.equal(up.polygonOffsetUnits, -2);
        }

        // 3. fitCameraDepth accepts explicit mapData (editor mode without $dataMap) and MapEditor3D calls it on applyCamera.
        const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 500);
        R.fitCameraDepth(cam, 120, { width: 200, height: 230 });
        assert.ok(cam.near >= 2.0, `zoomed-out editor near plane scales up (got ${cam.near})`);
        const edSrc = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'MapEditor3D.js'), 'utf8');
        assert.match(edSrc, /Reactor3D\.fitCameraDepth\(this\.camera,\s*this\.view\.distance,\s*this\.currentMap\(\)\)/,
            'MapEditor3D.applyCamera fits camera depth planes when zooming in and out');
    } finally {
        global.THREE = prevThree;
        global.THREE_TSL = prevTsl;
    }
});
