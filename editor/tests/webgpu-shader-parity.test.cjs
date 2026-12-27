'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');

function loadFullWebGpuRuntime() {
    const files = [
        path.join(repoRoot, 'runtime', 'libs', 'three_webgpu.js'),
        path.join(repoRoot, 'runtime', 'reactor_3d.js'),
        path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'),
        path.join(repoRoot, 'runtime', 'reactor_3d_world.js'),
        path.join(repoRoot, 'runtime', 'reactor_3d_surround.js'),
        path.join(repoRoot, 'runtime', 'reactor_battle_room.js'),
        path.join(repoRoot, 'runtime', 'reactor_3d_webgpu.js')
    ];
    for (const f of files) delete require.cache[require.resolve(f)];
    require(files[0]);
    const R = require(files[1]);
    require(files[2]);
    require(files[3]);
    require(files[4]);
    require(files[5]);
    require(files[6]);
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
            utils: { getTextureSampleData: () => ({ primarySamples: 1 }) },
            coordinateSystem: THREE.WebGPUCoordinateSystem
        }
    };
}

function compileWgsl(THREE, fakeR, obj) {
    const b = new THREE.WGSLNodeBuilder(obj, fakeR);
    b.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    b.scene = new THREE.Scene();
    b.build();
    assert.ok(b.vertexShader && b.vertexShader.length > 100, `VS compiled for ${obj.name}`);
    assert.ok(b.fragmentShader && b.fragmentShader.length > 100, `FS compiled for ${obj.name}`);
    return { vs: b.vertexShader, fs: b.fragmentShader };
}

test('All ported WebGL shaders upgrade cleanly and compile to valid WGSL on WebGPU', () => {
    const prevThree = global.THREE;
    const prevTsl = global.THREE_TSL;
    try {
        const { THREE, R, WGPU } = loadFullWebGpuRuntime();
        const TSL = THREE.TSL;
        WGPU.SceneNodes.init();
        // Stub multi-light/shadow uniformArray loops for offline WGSLNodeBuilder compile without GPUDevice
        WGPU.Materials.upgrade(new THREE.MeshBasicMaterial(), null);
        WGPU.Materials._archetypes.clear();
        WGPU.Materials._lightFn = () => TSL.vec3(1.0, 1.0, 1.0);
        WGPU.Materials._shadowFn = () => TSL.float(1.0);
        WGPU.Materials._shadowFnFast = () => TSL.float(1.0);
        WGPU.Materials._toneFn = rgb => rgb;
        WGPU.Materials._lvlCutFn = null;
        WGPU.Materials._shineFn = null;

        const fakeR = makeFakeWgslRenderer(THREE);
        const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;

        // 1. Triplanar rocks / unbatched pieces
        {
            const m = new THREE.MeshBasicMaterial({ map: tex });
            R.triplanarMaterial(m, 4);
            R.litMaterial(m);
            const obj = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m);
            obj.name = 'triplanar-rock';
            const up = WGPU.Materials.upgrade(m, obj);
            assert.equal(up._rrTriScale, 0.25);
            obj.material = up;
            const { fs } = compileWgsl(THREE, fakeR, obj);
            assert.match(fs, /textureSample/, 'triplanar fragment shader samples texture');
        }

        // 2. Additive-blended light pool (applyAdditiveFog -> _addToneFn)
        {
            const m = new THREE.MeshBasicMaterial({
                map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
            });
            m.onBeforeCompile = R.applyAdditiveFog;
            const obj = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
            obj.name = 'additive-light-pool';
            const up = WGPU.Materials.upgrade(m, obj);
            assert.equal(up.blending, THREE.AdditiveBlending);
            obj.material = up;
            compileWgsl(THREE, fakeR, obj);
        }

        // 3. Water Glow Haze (Reactor3D.waterHazeMaterial)
        {
            const shared = { colour: { value: new THREE.Color(0x00ffaa) }, strength: { value: 0.7 } };
            const m = R.waterHazeMaterial(shared, 0.08, 0.5);
            const g = new THREE.PlaneGeometry(2, 2);
            g.setAttribute('rrDepth', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 1]), 1));
            const obj = new THREE.Mesh(g, m);
            obj.name = 'water-haze';
            const up = WGPU.Materials.upgrade(m, obj);
            assert.ok(up.__rrWaterHazeUniforms, 'routes to dedicated waterHaze TSL shader (not light-body haze)');
            shared.strength.value = 0.9;
            WGPU.Materials.syncDynamicProps(m, up);
            assert.equal(up.__rrWaterHazeUniforms.uStr.value, 0.9);
            obj.material = up;
            compileWgsl(THREE, fakeR, obj);
        }

        // 4. Waterfall Curtain (Reactor3D.fallMaterial)
        {
            const m = R.fallMaterial(tex, { colour: '#2288cc' }, 4, null);
            const g = new THREE.PlaneGeometry(2, 4);
            g.setAttribute('rrCurtain', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
            g.setAttribute('rrFallUv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 4, 2, 4]), 2));
            const obj = new THREE.Mesh(g, m);
            obj.name = 'waterfall-curtain';
            const up = WGPU.Materials.upgrade(m, obj);
            assert.equal(up.__rrFallSync, true, 'routes to dedicated waterfall TSL shader (not flat river)');
            obj.material = up;
            const { vs } = compileWgsl(THREE, fakeR, obj);
            assert.match(vs, /rrCurtain/, 'waterfall vertex WGSL binds rrCurtain');
            assert.match(vs, /rrFallUv/, 'waterfall vertex WGSL binds rrFallUv');
        }

        // 5. Waterfall Foot Foam (Reactor3D.foamMaterial)
        {
            const m = R.foamMaterial(tex, { colour: '#2288cc' }, null);
            const g = new THREE.PlaneGeometry(2, 2);
            g.setAttribute('rrFoamUv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
            const obj = new THREE.Mesh(g, m);
            obj.name = 'waterfall-foam';
            const up = WGPU.Materials.upgrade(m, obj);
            assert.equal(up.__rrFoamSync, true, 'routes to dedicated waterfall foam TSL shader');
            obj.material = up;
            const { vs } = compileWgsl(THREE, fakeR, obj);
            assert.match(vs, /rrFoamUv/, 'foam vertex WGSL binds rrFoamUv');
        }

        // 6. Waterfall Spray & Mist (Reactor3D.fallSprayMaterial)
        {
            const fall = { half: 1.5, top: 5, bottom: 0, dx: 0, dz: 1 };
            const foot = { x: 4, y: 0, z: 6, radius: 2 };
            const g = R.fallSprayGeometry(fall, foot);
            const m = R.fallSprayMaterial(fall, foot, { colour: '#2288cc' }, null);
            const obj = new THREE.Points(g, m);
            obj.name = 'waterfall-spray';
            const up = WGPU.Materials.upgrade(m, obj);
            assert.ok(up.__rrFallSprayUniforms, 'routes to dedicated fallSpray PointsNodeMaterial');
            obj.material = up;
            const { vs } = compileWgsl(THREE, fakeR, obj);
            assert.match(vs, /rrSeed/, 'spray vertex WGSL binds rrSeed');
        }

        // 7. Portal / Opening Sparks (Reactor3D.Openings.sparks)
        {
            const pts = R.Openings.sparks('#44aaff', 2, 3, 'circle');
            pts.name = 'opening-sparks';
            const origMat = pts.material;
            const up = WGPU.Materials.upgrade(origMat, pts);
            assert.ok(up.__rrOpeningSparksUniforms, 'routes to dedicated opening sparks shader (not portal plane)');
            origMat.uniforms.rrFlare.value = 0.8;
            WGPU.Materials.syncDynamicProps(origMat, up);
            assert.equal(up.__rrOpeningSparksUniforms.uFlare.value, 0.8);
            pts.material = up;
            compileWgsl(THREE, fakeR, pts);
        }

        // 8. 3D Battle Room Shatter Fragments & Shards
        {
            const preset = {
                shardLife: 40, waveSpread: 10, burst: 2.5, gravity: 0.05, hold: 1.2,
                settle: 25, fadePower: 1.5, tint: [0.8, 0.9, 1.0], tintStrength: 0.4,
                glint: 0.5, buoyancy: 0.04, curl: 0.3, curlFrequency: 0.2
            };
            const fm = global.ReactorBattleRoomView.fragmentMaterial(THREE, preset, new THREE.Vector3(0, 1, 0), null, 0);
            const fg = new THREE.BufferGeometry();
            fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
            fg.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1]), 3));
            fg.setAttribute('aCentre', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
            fg.setAttribute('aAxis', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
            fg.setAttribute('aNormal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
            fg.setAttribute('aSpin', new THREE.BufferAttribute(new Float32Array([0.1, 0.1, 0.1]), 1));
            fg.setAttribute('aDelay', new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 1));
            fg.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array([1, 2, 3]), 1));
            const fObj = new THREE.Mesh(fg, fm);
            fObj.name = 'battle-shatter-fragments';
            const upF = WGPU.Materials.upgrade(fm, fObj);
            assert.ok(upF.__rrBattleFragUniforms, 'battle fragments upgrade to TSL shader');
            fm.uniforms.uTime.value = 12;
            WGPU.Materials.syncDynamicProps(fm, upF);
            assert.equal(upF.__rrBattleFragUniforms.uTime.value, 12);
            fObj.material = upF;
            const { vs: fvs } = compileWgsl(THREE, fakeR, fObj);
            assert.match(fvs, /aCentre/, 'fragment vertex WGSL binds aCentre');

            const sm = global.ReactorBattleRoomView.shardMaterial(THREE, preset, false, new THREE.Vector3(0, 1, 0));
            const sg = new THREE.BufferGeometry();
            sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 1, 1, 0]), 3));
            sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 0.5, 0.2, 1, 0.5, 0.2]), 3));
            sg.setAttribute('aDelay', new THREE.BufferAttribute(new Float32Array([0, 2]), 1));
            sg.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array([1, 2]), 1));
            sg.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array([1, 1]), 1));
            const sObj = new THREE.Points(sg, sm);
            sObj.name = 'battle-shatter-shards';
            const upS = WGPU.Materials.upgrade(sm, sObj);
            assert.ok(upS.__rrBattleShardUniforms, 'battle shards upgrade to TSL PointsNodeMaterial');
            sm.uniforms.uTime.value = 18;
            WGPU.Materials.syncDynamicProps(sm, upS);
            assert.equal(upS.__rrBattleShardUniforms.uTime.value, 18);
            sObj.material = upS;
            compileWgsl(THREE, fakeR, sObj);
        }
    } finally {
        global.THREE = prevThree;
        global.THREE_TSL = prevTsl;
    }
});
