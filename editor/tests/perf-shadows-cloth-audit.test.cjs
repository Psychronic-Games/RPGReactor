"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..", "..");
const THREE = require("./helpers/three.cjs");
globalThis.THREE = THREE;
const Reactor3D = require(path.join(repoRoot, "runtime", "reactor_3d.js"));
require(path.join(repoRoot, "runtime", "reactor_3d_lighting.js"));
require(path.join(repoRoot, "runtime", "reactor_3d_models.js"));
require(path.join(repoRoot, "runtime", "reactor_3d_effects.js"));
require(path.join(repoRoot, "runtime", "reactor_3d_vehicles.js"));

test("sun shadow shader uses smooth outward normal on facesLight models and gates rrSunDynBounds to cascade 0", () => {
    assert.equal(Reactor3D.SUN_SHADOW_SMOOTH_BACK, true);
    const glslWeak = Reactor3D.lightGlsl(true, 1);
    const glslFull = Reactor3D.lightGlsl(true, 5);
    for (const glsl of [glslWeak, glslFull]) {
        assert.match(glsl, /vec3 rrSunSmoothN = vec3\(0\.0\);/);
        assert.match(glsl, /#ifdef RR_SUN_SMOOTH_BACK[\s\S]*smoothstep\(0\.0, 0\.14, rrNdl\)[\s\S]*n = rrSunSmoothN;/);
    }
    assert.match(glslWeak, /c > 0 \|\| \(s\.x >= rrSunDynBounds\.x/, "cascade 1 dynamic shadows are not clipped by cascade 0 bounds");
    assert.match(glslWeak, /if \(c > 0\) \{\n\t\tfloat u = u0 \+ s\.x \* rrSunShadowBias\.z;/, "weak tier uses 1 hardware-filtered tap on far cascade");
    assert.ok(Reactor3D.GeometryDetail.NEAR_SHADOW_DIST > 0, "close skinned casters avoid coarsest silhouette LOD mismatch");
});

test("Vehicles.clothColliders produces astride capsules for motorcycles and support planes for seated vehicles", () => {
    const bike = new THREE.Group();
    bike.userData.glbSize = { x: 0.9, y: 1.2, z: 2.3 };
    const bikeBlock = {
        kind: "motorcycle",
        f: [0, 0, 1],
        left: [1, 0, 0],
        seats: [{
            posture: "astride",
            seat: { at: [0, 0.8, -0.2] },
            handL: { at: [0.35, 1.0, 0.5] },
            handR: { at: [-0.35, 1.0, 0.5] },
            footL: { at: [0.28, 0.35, -0.05] },
            footR: { at: [-0.28, 0.35, -0.05] }
        }]
    };
    const astride = Reactor3D.Vehicles.clothColliders(bike, bikeBlock, 0);
    assert.ok(astride);
    assert.equal(astride.posture, "astride");
    assert.equal(astride.capsules.length, 5, "tank, raised saddle/tail, mid-rear body/fairing, rear wheel, and engine capsules");
    assert.equal(astride.planes.length, 0);
    assert.strictEqual(Reactor3D.Vehicles.clothColliders(bike, bikeBlock, 0), astride, "cached per vehicle & seat");

    const car = new THREE.Group();
    car.userData.glbSize = { x: 2.0, y: 1.5, z: 4.5 };
    const carBlock = {
        kind: "car",
        f: [0, 0, 1],
        left: [1, 0, 0],
        seats: [{
            posture: "seated",
            seat: { at: [0.4, 0.55, 0.0] },
            handL: { at: [0.6, 0.95, 0.5] },
            handR: { at: [0.2, 0.95, 0.5] }
        }]
    };
    const seated = Reactor3D.Vehicles.clothColliders(car, carBlock, 0);
    assert.ok(seated);
    assert.equal(seated.posture, "seated");
    assert.equal(seated.planes.length, 4, "seat pan, backrest, and cabin side wall support planes");
    assert.equal(seated.capsules.length, 1, "front dash/console capsule");
});

test("ClothChains vehicle collision keeps cloth particles above seated pan and outside motorcycle saddle", () => {
    const C = Reactor3D.ClothChains;
    assert.equal(C.VEHICLE_COLLISION, true);
    const point = new THREE.Vector3(0, 0.2, -0.3);
    const above = new THREE.Vector3(0, 0.9, -0.2);
    const chain = { points: [above, point], clearance: [[], []] };
    // Seated plane at y = 0.6 with normal +Y
    const sim = {
        water: false, ground: 0, scale: 1,
        _vehCapCount: 0, _vehPlaneCount: 1,
        _vehPlaneData: new Float64Array([0, 1, 0, 0.6]),
        _vehAstride: false, _vehUpX: 0, _vehUpY: 1, _vehUpZ: 0
    };
    C._collideFast(chain, 1, sim, null, 0, 0, 0, 0, 0, 1, 0, false);
    assert.ok(point.y >= 0.6 - 1e-6, "cloth stays above seat pan plane (got " + point.y + ")");

    // Astride motorcycle saddle capsule centered at (0, 0.6, -0.3) with radius 0.35
    const pBike = new THREE.Vector3(0, 0.55, -0.3);
    const chainBike = { points: [new THREE.Vector3(0, 1.0, -0.2), pBike], clearance: [[], []] };
    const simBike = {
        water: false, ground: 0, scale: 1,
        _vehCapCount: 1, _vehPlaneCount: 0,
        _vehCapData: new Float64Array([0, 0.6, -0.1, 0, 0, -0.5, 1 / 0.25, 0.35, 0.6, 0.6]),
        _vehAstride: true, _vehUpX: 0, _vehUpY: 1, _vehUpZ: 0
    };
    C._collideFast(chainBike, 1, simBike, null, 0, 0, 0, 0, 0, 1, 0, false);
    const distFromAxis = Math.hypot(pBike.x - 0, pBike.y - 0.6);
    assert.ok(distFromAxis >= 0.35 - 1e-4 && pBike.y > 0.6, "cloth drapes up and outside motorcycle saddle (y=" + pBike.y + ", r=" + distFromAxis + ")");
});

test("universal performance switches and parked vehicle checks are active", () => {
    assert.equal(Reactor3D.HalfLight.MIN_LOCAL_LIGHTS, 4);
    assert.equal(Reactor3D.HalfLight.EXACT_MAX_DIST, 36);
    assert.equal(Reactor3D.WEAK_SIMPLE_SPECULAR, true);
    assert.equal(Reactor3D.ChunkedGround.DISTANCE_LOD, true);
    assert.equal(Reactor3D.ShaderWarmup.PASS_SKIP_SETTLED, true);
    assert.ok(Reactor3D.StillCrowd.WEAK_MIN_SHARE > 0);
    assert.equal(Reactor3D.SolidField.MOST_CELLS, 600000);
    assert.equal(Reactor3D.SHADER_SPECIALIZE, true);
    assert.equal(Reactor3D.WEAK_SUN_ONE_TAP, true);
    assert.equal(Reactor3D.WEAK_SUN_ONLY_OUTDOOR, true);
    assert.equal(Reactor3D.HalfLight.WEAK_EXACT_EDGES, false);
    assert.equal(Reactor3D.DepthFirst.SKIP_DENSE_GROUND, true);
    // Sleeping AI pilot (mode === 0) counts as parked for StillParts
    assert.equal(Reactor3D.StillParts.parked({ _rrVehicle: 5, _rrBoarded: false, _rrPilot: { mode: 0 } }), true);
    assert.equal(Reactor3D.StillParts.parked({ _rrVehicle: 5, _rrBoarded: false, _rrPilot: { mode: 1 } }), false);
    // mapShaderFeatures specializes unused map systems cleanly
    const prevMap = globalThis.$dataMap;
    const prevWeak = Reactor3D.isWeakGpu;
    try {
        Reactor3D.isWeakGpu = () => true;
        globalThis.$dataMap = { reactor3d: { lights: [{ type: "sun" }, { type: "point" }] } };
        Reactor3D._mapShaderMeta = null;
        const feat = Reactor3D.mapShaderFeatures({});
        assert.equal(feat.levelCut, false, "single-level map omits injectLevelCut");
        assert.equal(feat.waterVol, false, "dry map omits injectWaterVolume");
        assert.equal(feat.lightGrid, false, "few-light map omits LightGrid on weak GPU");
        assert.equal(feat.lightVolume, false, "few-light dry map omits LightVolume on weak GPU");
        assert.equal(feat.sunOnlyShadow, true, "sunlit outdoor map omits 6-face rrShadowAt on weak GPU");
        const sunOnlyGlsl = Reactor3D.lightGlsl(true, 1, true);
        assert.doesNotMatch(sunOnlyGlsl, /rrShadowAt\(/, "sunOnlyShadow omits 6-face cubemap lookup");
        assert.match(sunOnlyGlsl, /rrSunShadowAt\(/, "sunOnlyShadow retains 2-cascade sun shadow");
        // Verify flat ground shader compiles cleanly on both weak and full tiers when ground types are painted
        assert.ok(Reactor3D.GROUND_FLAT_MAP_GLSL.includes("//RR_GROUND_TYPES"));
        assert.ok(Reactor3D.GROUND_NOCLIFF_MAP_GLSL.includes("vec3 rrGN = normalize(vRRGroundN);"), "non-cliff ground declares rrGN for full-tier groundTypesBodyGLSL");
        // Wave 7 & 8 universal switches & behaviors
        assert.equal(Reactor3D.SKIP_UNUSED_VERTEX_FACE, true);
        assert.equal(Reactor3D.Reflections.WEAK_STATIC_CAPTURE, true);
        assert.equal(Reactor3D.Reflections.UPDATES_PER_FACE, 2);
        assert.equal(Reactor3D.GeometryDetail.MIN_DETAIL_EVERY, 3);
        assert.equal(Reactor3D.GeometryDetail.FULL_DENSE_FLOOR, 2.5);
        assert.equal(Reactor3D.UNIVERSAL_IDLE_STRIDE, true);
        assert.equal(Reactor3D.StillParts.MOVING_CHECK_EVERY, 4);
        assert.equal(Reactor3D.StillParts.STILL_EVERY, 32);
        // Full tier keeps lightGrid whenever lightVolume is active (LightVolume.glsl & MODEL_SPECULAR_GLSL depend on LightGrid)
        Reactor3D.isWeakGpu = () => false;
        Reactor3D._mapShaderMeta = null;
        const fullFeat = Reactor3D.mapShaderFeatures({});
        assert.equal(fullFeat.lightVolume, true, "full tier keeps LightVolume active");
        assert.equal(fullFeat.lightGrid, true, "lightGrid stays enabled whenever lightVolume is enabled");
        // Glowing water + few local lights (e.g. Map 12 Open Road: Lake) enables BOTH lightVolume and lightGrid on weak tier too
        Reactor3D.isWeakGpu = () => true;
        globalThis.$dataMap = { reactor3d: { lights: [{ type: "sun" }, { type: "point" }], water: [{ glow: 1 }], surround: { levels: { below: { map: 1 } } } } };
        Reactor3D._mapShaderMeta = null;
        const lakeFeat = Reactor3D.mapShaderFeatures({});
        assert.equal(lakeFeat.lightVolume, true, "glowing water enables LightVolume on weak tier");
        assert.equal(lakeFeat.lightGrid, true, "glowing water keeps LightGrid enabled so LightVolume.glsl compiles cleanly");
        const lakeGlsl = Reactor3D.LightVolume.glsl(Reactor3D.LightGrid.gridGlsl(Reactor3D.lightGlsl(true, 1, lakeFeat.sunOnlyShadow)));
        assert.match(lakeGlsl, /vec3 rrLitBy\b/, "LightVolume.glsl declares rrLitBy when LightGrid is present");
        assert.match(lakeGlsl, /vec3 rrWaterShone\b/, "LightVolume.glsl declares rrWaterShone when LightGrid is present");
        // Large 512x512 map keeps 64x64 chunks (8x8 = 64 specs) so flat interior chunks collapse to 2-tri flat planes
        const plan = Reactor3D.MapScene.prototype.groundPlaneChunkPlan.call({ _terrainMap: { width: 512, height: 512 } }, 512, 512, 0);
        assert.equal(plan.specs.length, 64, "512x512 map partitions into 64 64x64 chunks");
        // HalfLight.upsampleProgram on weak GPU omits heavy lighting GLSL AND does not paint magenta rims
        Reactor3D.isWeakGpu = () => true;
        const weakUp = Reactor3D.HalfLight.upsampleProgram({}, false, false, false).material.fragmentShader;
        assert.doesNotMatch(weakUp, /rrLightAtTexel\(/, "weak bilateral upsample omits full-res rrLightAtTexel");
        assert.doesNotMatch(weakUp, /vec3\(1\.0, 0\.0, 1\.0\)/, "weak bilateral upsample never outputs debug magenta rims");
        assert.doesNotMatch(weakUp, /rrLightGrid/, "weak bilateral upsample omits LightGrid sampler/code");
        // Full tier upsample keeps full-res exact edge fallback
        Reactor3D.isWeakGpu = () => false;
        const fullUp = Reactor3D.HalfLight.upsampleProgram({}, false, false, false).material.fragmentShader;
        assert.match(fullUp, /rrLightAtTexel\(/, "full-tier upsample retains exact edge fallback");
        // Wave 9 lossless universal switches & shader features
        assert.equal(Reactor3D.HalfLight.FAST_SRGB, true);
        assert.doesNotMatch(weakUp, /pow\(/, "HalfLight fast exact-to-8-bit sRGB eliminates transcendental pow()");
        assert.doesNotMatch(weakUp, /textureGather/, "HalfLight stays 100% WebGL2 GLSL ES 3.00 compatible");
        assert.equal(Reactor3D.GeometryDetail.HEAVY_TRIANGLES, 500000);
        // SolidField single-cell fast path produces identical heightfield cell marks
        const sf = Reactor3D.SolidField;
        const fakeMap = { width: 16, height: 16, data: new Int16Array(16 * 16 * 6) };
        sf.reset(fakeMap);
        const triGeo = new THREE.BufferGeometry();
        triGeo.setAttribute("position", new THREE.Float32BufferAttribute([
            2.1, 3.0, 2.1,
            2.2, 3.5, 2.1,
            2.1, 3.2, 2.2
        ], 3));
        sf.work({ g: triGeo, matrix: new THREE.Matrix4(), at: 0 }, Infinity);
        assert.ok(Math.abs(sf.topAt(2.15, 2.15) - 3.5) < 1e-4, "SolidField single-cell fast path records exact maxY");
        // SharpUpscale GLSL ES 3.00 conversion replaces every gl_FragColor assignment
        const casSrc = Reactor3D.SharpUpscale.FRAGMENT.cas.join("\n").replace(/gl_FragColor = ([^;]+);/g, "finalColor = ($1) * uColor;");
        assert.doesNotMatch(casSrc, /\bgl_FragColor\b/, "SharpUpscale cas converts all gl_FragColor assignments for PIXI GLSL 3.00");
        // Wave 10 map-crossing smoothness: connected maps share canonical shader features so seamless
        // border & level crossings never invalidate customProgramCacheKey() or stall Viewport.render
        Reactor3D.isWeakGpu = () => true;
        globalThis.$dataMap = { reactor3d: { lights: [{ type: "sun" }], surround: { neighbors: { east: { map: 12 } } } } };
        Reactor3D._mapShaderMeta = null;
        const passFeat = Reactor3D.mapShaderFeatures({});
        assert.equal(passFeat.levelCut, true, "connected neighbor map keeps levelCut for shader cache identity across borders");
        assert.equal(passFeat.waterVol, true, "connected neighbor map keeps waterVol for shader cache identity across borders");
        assert.equal(passFeat.lightGrid, true, "connected neighbor map keeps lightGrid for shader cache identity across borders");
        assert.equal(passFeat.lightVolume, true, "connected neighbor map keeps lightVolume for shader cache identity across borders");
        assert.equal(passFeat.sunOnlyShadow, false, "connected neighbor map keeps full shadow shader across indoor/outdoor borders");
    } finally {
        globalThis.$dataMap = prevMap;
        Reactor3D.isWeakGpu = prevWeak;
        Reactor3D._mapShaderMeta = null;
    }
});

test("Wave 10 map-crossing smoothness: warmup budgets, program dedup, StillParts fast merge, StillGroup pose cache, and effect caches", async () => {
    const W = Reactor3D.ShaderWarmup;
    assert.ok(W.MAX_IN_FLIGHT > 0 && W.MAX_IN_FLIGHT <= 6, "live in-flight shader compiles are capped universally");
    assert.ok(W.UNSEEN_MAX_IN_FLIGHT > 0 && W.UNSEEN_MAX_IN_FLIGHT <= 24, "unseen arrival compiles are capped so FXC backlog never spills into live play");
    assert.equal(W.LIVE_COMPILES_PER_FRAME, 2);
    assert.ok(W.QUIET_WAIT_MS >= 150 && W.QUIET_WAIT_MS <= 1000, "readSoon waits for fast compile waves without deadlocking linked meshes for seconds");
    assert.ok(W.UPLOAD_BYTES_PER_FRAME <= 4 * 1024 * 1024 && W.LIVE_UPLOAD_MS > 0, "live texture upload budget is paced by bytes and wall-clock ms");
    assert.equal(Reactor3D.DENSE_TRIANGLES, 8000);
    assert.equal(Reactor3D.DENSE_SAMPLES, 12000);

    // compileGuarded deduplicates _inFlight across multiple materials sharing one compiling WebGLProgram
    const sharedProg = { ready: false, isReady() { return this.ready; } };
    const propsMap = new Map();
    const fakeR = {
        info: { programs: [sharedProg] },
        properties: { get: m => propsMap.get(m) || (propsMap.set(m, {}), propsMap.get(m)) },
        compile(mesh) {
            for (const m of [].concat(mesh.material)) this.properties.get(m).currentProgram = sharedProg;
            return new Set([].concat(mesh.material));
        }
    };
    const m1 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const m2 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const prevReadEarly = W.readEarly;
    W.readEarly = false;
    try {
        const beforeFlight = W.inFlightFor(fakeR);
        const p1 = W.compileGuarded(fakeR, m1, {}, {});
        const after1 = W.inFlightFor(fakeR);
        const p2 = W.compileGuarded(fakeR, m2, {}, {});
        const after2 = W.inFlightFor(fakeR);
        assert.equal(after1, beforeFlight + 1, "first compiling material increments inFlight");
        assert.equal(after2, after1, "second material sharing the same compiling program reuses its poll promise without bumping inFlight");
        sharedProg.ready = true;
        await Promise.all([p1, p2]);
        assert.equal(W.inFlightFor(fakeR), beforeFlight, "inFlight returns to baseline once linked");
    } finally {
        W.readEarly = prevReadEarly;
    }

    // StillParts.merge direct-index fast path preserves vertex positions, UVs, and indices; indexHash shares across array clones
    const g1 = new THREE.BoxGeometry(1, 2, 3);
    const g2 = new THREE.BoxGeometry(1, 2, 3);
    const matA = new THREE.Matrix4().makeTranslation(3, 0, -2);
    const matB = new THREE.Matrix4().makeTranslation(-1, 4, 1);
    const merged = Reactor3D.StillParts.merge([
        { geometry: g1, matrix: matA, tint: null, own: false, row: -1, alpha: -1 },
        { geometry: g2, matrix: matB, tint: null, own: false, row: -1, alpha: -1 }
    ], false);
    assert.equal(merged.attributes.position.count, g1.attributes.position.count + g2.attributes.position.count);
    assert.equal(merged.index.count, g1.index.count + g2.index.count);
    const cloneIdxAttr = new THREE.BufferAttribute(g1.index.array, 1);
    assert.equal(Reactor3D.StillParts.indexHash(cloneIdxAttr), Reactor3D.StillParts.indexHash(g1.index), "indexHash matches across cloned BufferAttributes sharing a TypedArray");

    // StillGroup.hold caches pose and updates when transformed
    const grp = new THREE.Group();
    Reactor3D.StillGroup.hold(grp);
    grp.updateMatrix();
    assert.equal(grp.matrix.elements[12], 0);
    grp.position.set(5, 2, -3);
    grp.updateMatrix();
    assert.equal(grp.matrix.elements[12], 5);
    assert.equal(grp.matrix.elements[13], 2);
    assert.equal(grp.matrix.elements[14], -3);

    // effectAnchorNode caches lookup and invalidates on child change; effectLight caches frozen prop roots
    const prop = new THREE.Group();
    const part = new THREE.Group();
    part.name = "lamp-head";
    part.position.set(0, 2, 0);
    prop.add(part);
    prop.position.set(10, 0, 12);
    prop.updateMatrixWorld(true);
    prop.matrixAutoUpdate = false;
    assert.strictEqual(Reactor3D.effectAnchorNode(prop, "lamp-head"), part);
    assert.strictEqual(Reactor3D.effectAnchorNode(prop, "lamp-head"), part, "anchor cache hit");
    const fx = { name: "glow", anchor: { part: "lamp-head", offset: [0, 0, 0] }, light: Reactor3D.readEffectLight({ type: "point", radius: 6, intensity: 1 }) };
    const l1 = Reactor3D.effectLight(prop, fx, "p1:glow");
    const l2 = Reactor3D.effectLight(prop, fx, "p1:glow");
    assert.ok(l1 && l2 && Math.abs(l1.height - 2) < 1e-4 && Math.abs(l2.height - 2) < 1e-4);
    part.position.set(0, 5, 0);
    part.updateMatrixWorld(true);
    const l3 = Reactor3D.effectLight(prop, fx, "p1:glow");
    assert.ok(Math.abs(l3.height - 5) < 1e-4, "effectLight invalidates cache when anchor part matrixWorld moves");
});

test("Wave 11 & 12 universal CPU wins: LateShaderChecks non-blocking, SkeletonUpdates Float64 cache & direct multiply, StillGroup on modelsGroup/lightBodies, compileTarget proxy, and sameColourNumbers", () => {
    // 1. LateShaderChecks defers unready programs and pauses while ShaderWarmup._inFlight > 0
    const LC = Reactor3D.LateShaderChecks;
    const W = Reactor3D.ShaderWarmup;
    assert.ok(LC.PER_FRAME <= 2, "LateShaderChecks paces playtest link checks without bunching stalls");
    let linkCalls = 0;
    const unreadyProg = { program: {}, isReady: () => false };
    const readyProg = { program: {}, isReady: () => true };
    const fakeRenderer = {
        __rrLateShaderChecks: true,
        info: { programs: [unreadyProg, readyProg] },
        getContext: () => ({ LINK_STATUS: 0x8B82, getProgramParameter() { linkCalls++; return true; } })
    };
    const prevInFlight = W._inFlight;
    const prevDelay = LC.DELAY_MS;
    const prevFrame = LC._frame;
    try {
        LC.DELAY_MS = 0;
        LC._frame = -99;
        W._inFlight = 2;
        LC.tick(fakeRenderer);
        assert.equal(linkCalls, 0, "LateShaderChecks pauses while ShaderWarmup has in-flight compiles");
        W._inFlight = 0;
        LC._frame = -98;
        LC.tick(fakeRenderer);
        assert.equal(linkCalls, 1, "LateShaderChecks skips unready program without sync stall and checks ready program");
        assert.equal(fakeRenderer.__rrLateChecks.waiting.length, 1, "unready program stays queued for later");
    } finally {
        W._inFlight = prevInFlight;
        LC.DELAY_MS = prevDelay;
        LC._frame = prevFrame;
    }

    // 2. SkeletonUpdates Float64 pose cache hits on rotated bones and produces exact Float32Array bone matrices
    const root = new THREE.Bone(), child = new THREE.Bone();
    root.add(child);
    root.rotation.set(0.37, 1.13, -0.49);
    child.position.set(0, 1.75, 0.25);
    child.rotation.set(-0.21, 0.64, 0.12);
    root.updateMatrixWorld(true);
    const skel = new THREE.Skeleton([root, child]);
    skel.computeBoneTexture();
    Reactor3D.SkeletonUpdates.install(skel);
    skel.update();
    assert.ok(skel.__rrPaletteCache.pose instanceof Float64Array, "pose snapshot uses Float64Array matching Matrix4.elements");
    const ver1 = skel.boneTexture.version;
    const fastOut = skel.boneMatrices.slice();
    skel.update();
    assert.equal(skel.boneTexture.version, ver1, "rotated unchanged skeleton hits cache without re-uploading boneTexture");
    THREE.Skeleton.prototype.update.call(skel);
    for (let i = 0; i < fastOut.length; i++) {
        assert.ok(Math.abs(fastOut[i] - skel.boneMatrices[i]) <= 1e-6, `boneMatrices[${i}] matches Three.js Skeleton.update`);
    }

    // 3. ShaderWarmup._compileTarget strips heavy scene meshes down to visible lights + fog/env
    const heavyScene = new THREE.Scene();
    const amb = new THREE.AmbientLight(0xffffff, 1);
    const dir = new THREE.DirectionalLight(0xffffff, 1);
    const modelsGrp = new THREE.Group();
    modelsGrp.name = "character-models";
    for (let i = 0; i < 10; i++) modelsGrp.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const foliageGrp = new THREE.Group();
    foliageGrp.name = "foliage";
    const staticGrp = new THREE.Group();
    Reactor3D.StillGroup.holdStatic(staticGrp);
    heavyScene.add(amb, dir, modelsGrp, foliageGrp, staticGrp);
    heavyScene.fog = new THREE.Fog(0x112233, 1, 100);
    const proxy = W._compileTarget({ compile: THREE.WebGLRenderer.prototype.compile }, heavyScene);
    assert.notStrictEqual(proxy, heavyScene, "returns lightweight proxy for heavy scenes on real WebGLRenderer");
    assert.equal(proxy.children.length, 2, "proxy carries only the 2 visible lights");
    assert.strictEqual(proxy.fog, heavyScene.fog, "proxy preserves scene fog");
    assert.strictEqual(amb.parent, heavyScene, "proxy never reparents scene lights");
    proxy.children = [];

    // 4. StillParts.sameColourNumbers matches colourNumbers across all 51 slots including __reactorSelfLit/__reactorGhost/__reactorLit
    const SP = Reactor3D.StillParts;
    const mat = new THREE.MeshBasicMaterial({ color: 0x336699 });
    mat.__reactorLit = true;
    const buf = new Float64Array(64);
    const count = SP.colourNumbers(mat, buf);
    assert.equal(count, 51, "colourNumbers writes 51 entries");
    const snap = Float64Array.from(buf.subarray(0, count));
    assert.equal(SP.sameColourNumbers(mat, snap, 0), true, "unchanged material matches");
    mat.__reactorSelfLit = true;
    assert.equal(SP.sameColourNumbers(mat, snap, 0), false, "detects __reactorSelfLit change at index 48");
    mat.__reactorSelfLit = false;
    mat.__reactorGhost = true;
    assert.equal(SP.sameColourNumbers(mat, snap, 0), false, "detects __reactorGhost change at index 49");
    mat.__reactorGhost = false;
    mat.__reactorLit = false;
    assert.equal(SP.sameColourNumbers(mat, snap, 0), false, "detects __reactorLit change at index 50");

    // 5. modelsGroup and lightBodies are wrapped by StillGroup.hold
    const fakeMapScene = { _scene: new THREE.Scene() };
    const mg = Reactor3D.MapScene.prototype.modelsGroup.call(fakeMapScene);
    assert.equal(mg.__rrStill, true, "character-models group is held by StillGroup.hold");
    const lb = Reactor3D.MapScene.prototype.lightBodies.call(fakeMapScene);
    assert.equal(lb.group.__rrStill, true, "light-bodies group is held by StillGroup.hold");

    // 6. Wave 13: Geometry.build zero-tile array elevation fast path & urgent readSoon queueing when !quiet()
    const map19Like = { width: 4, height: 4, data: new Array(4 * 4 * 4).fill(0), reactor3d: { elevation: new Array(16).fill(2) } };
    const built = Reactor3D.Geometry.build(map19Like, { elevationAt: () => { throw new Error("should not call elevationAt for dense array"); } });
    assert.equal(built.groups.length, 0);
    assert.equal(built.surface.length, 16);
    assert.equal(built.surface[5], 2, "dense array elevation copies directly into surface without Object.keys allocation");

    const origToRead = W._toRead.slice(), origScheduled = W._readScheduled;
    try {
        W._toRead.length = 0;
        W._readScheduled = true;
        const pNorm = { program: {}, getUniforms() {}, getAttributes() {} };
        const pUrg = { program: {}, getUniforms() {}, getAttributes() {} };
        W.readSoon(pNorm, false);
        W.readSoon(pUrg, true);
        assert.strictEqual(W._toRead[0], pUrg, "urgent program jumps to the front of _toRead instead of stalling behind FXC compiles");
        assert.strictEqual(W._toRead[1], pNorm);
    } finally {
        W._toRead.length = 0;
        W._toRead.push(...origToRead);
        W._readScheduled = origScheduled;
    }
});

test("Wave 14 architectural simplification: rigid leaf freeze, out-of-view rig hold, StillGroup worldGen, skinned-only InstanceCull, and deferred 3D rayProps", () => {
    // 1. prepareModelInstance freezes pure rigid non-animated child meshes while keeping animated joints/parts/clip targets active
    const root = new THREE.Group();
    const rigidMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    rigidMesh.name = "Fuselage_geo";
    const partMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    partMesh.name = "Mesh_1";
    partMesh.userData.parts = ["rudder"];
    const clipMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    clipMesh.name = "Spinner";
    const bone = new THREE.Bone();
    bone.name = "Spine";
    root.add(rigidMesh, partMesh, clipMesh, bone);
    const fakeClip = { name: "idle", duration: 1, tracks: [{ name: "Spinner.quaternion" }] };
    const binding = Reactor3D.prepareModelInstance(root, [fakeClip]);
    assert.ok(binding && binding.root, "prepareModelInstance returns binding");
    assert.equal(rigidMesh.matrixAutoUpdate, false, "pure rigid child mesh has matrixAutoUpdate frozen");
    assert.equal(partMesh.matrixAutoUpdate, true, "part-targeted mesh keeps matrixAutoUpdate");
    assert.equal(clipMesh.matrixAutoUpdate, true, "clip-targeted mesh keeps matrixAutoUpdate");
    assert.equal(bone.matrixAutoUpdate, true, "bone keeps matrixAutoUpdate");

    // 2. StillGroup.hold bumps __rrWorldGen and holdModelMatrices holds inner binding.root for out-of-view moving characters
    const grp = new THREE.Group();
    Reactor3D.StillGroup.hold(grp);
    grp.updateMatrix();
    const gen0 = grp.__rrWorldGen | 0;
    grp.position.set(4, 0, 0);
    grp.updateMatrix();
    assert.ok((grp.__rrWorldGen | 0) > gen0, "StillGroup.hold increments __rrWorldGen on transform change");

    const charObj = new THREE.Group();
    const inner = new THREE.Group();
    const childBone = new THREE.Bone();
    childBone.position.set(1, 2, 3);
    inner.add(childBone);
    charObj.add(inner);
    grp.add(charObj);
    charObj.userData.rrShadowCasts = false;
    const holder = { stillNow: false, poseHeld: true, sampled: false, binding: { root: inner }, rules: [{}] };
    const ch = {};
    Reactor3D.holdModelMatrices(holder, ch, charObj);
    assert.equal(inner.__rrPoseHeld, true, "out-of-view non-shadow-casting moving character holds inner rig");
    holder.poseHeld = false;
    holder.sampled = true;
    Reactor3D.holdModelMatrices(holder, ch, charObj);
    assert.equal(inner.__rrPoseHeld, false, "re-entering view immediately releases inner rig hold");

    // 3. InstanceCull caches skinned roots on group._rrSkinnedList
    const cullScene = new THREE.Scene();
    const cg = new THREE.Group();
    cg.name = "character-models";
    cullScene.add(cg);
    cullScene.userData.rrModelsGroup = cg;
    const staticProp = new THREE.Group();
    staticProp.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const skinnedRoot = new THREE.Group();
    const skMesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    skinnedRoot.add(skMesh);
    cg.add(staticProp, skinnedRoot);
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    cam.position.set(0, 2, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    Reactor3D.InstanceCull.hide(cullScene, cam);
    assert.ok(Array.isArray(cg._rrSkinnedList), "InstanceCull caches skinned model list on modelsGroup");
    assert.equal(cg._rrSkinnedList.length, 1, "skinned list contains only the SkinnedMesh root, skipping static props");
    assert.strictEqual(cg._rrSkinnedList[0], skinnedRoot);

    // 4. Static source invariants for Wave 14 simplifications
    const fightAction = fs.readFileSync(path.join(repoRoot, "runtime/reactor_fight_action.js"), "utf8");
    assert.match(fightAction, /WAIT_MS:\s*15000/, "HullWorker wait timeout avoids dumping healthy worker jobs onto main thread");
    assert.match(fightAction, /_pumpCopy\(\)/, "HullWorker batches model snapshots within per-tick budget");
    assert.match(fightAction, /const bLow = body\.ground - 0\.5, bHigh = body\.top \+ 0\.5;/, "A.rayProps rejects by 3D vertical Y-slab before building deferred hulls");

    const mapSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_objects_map.js"), "utf8");
    assert.match(mapSrc, /Game_Map\.PROP_REST = 60;/, "static map props rest between 60-tick beats");
    assert.match(mapSrc, /setupStartingMapEvent = function\(\) \{\s*\n\s*const events = this\._authoredEventsList\(\);/, "setupStartingMapEvent scans only authored events");

    const fxSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_effects.js"), "utf8");
    assert.match(fxSrc, /this\._reads\.size >= 1/, "EffectMeasure caps concurrent PBO readbacks to 1");
});

test("Wave 15 bang-for-buck simplification: skip 2D prop sprites on 3D maps, detach hidden model sprites, stamp-based syncCharacterModels, and weak-GPU shadow sizing", () => {
    // 1. Weak-tier shadow atlas sunSize reduced to 512 (56% less depth fillrate) and dynamicTriangles tuned to 140k
    assert.equal(Reactor3D.SHADOW_QUALITY.weak.sunSize, 512, "weak tier uses 512px sun cascades");
    assert.equal(Reactor3D.SHADOW_QUALITY.weak.dynamicTriangles, 140000, "weak tier caps dynamic shadow triangles at 140k");
    assert.equal(Reactor3D.SHADOW_QUALITY.full.sunSize, 1024, "full tier keeps crisp 1024px sun cascades");

    // 2. Source invariants for 2D PIXI overhead stripping and zero-Set syncCharacterModels
    const spritesSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_sprites.js"), "utf8");
    assert.match(spritesSrc, /Spriteset_Map\.SKIP_3D_PROP_SPRITES = true;/, "3D maps skip creating 2D Sprite_Character objects for synthetic 3D props");
    assert.match(spritesSrc, /if \(this\._reactor3d && sprite\._rrDrawnByModel && !sprite\.visible/, "invisible 3D-model sprites detach from PIXI display tree");
    assert.match(spritesSrc, /const rippleEvents = typeof \$gameMap\._authoredEventsList === "function"/, "water ripples skip synthetic static 3D props");

    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    assert.match(modelsSrc, /if \(seenCount !== this\._modelInstances\.size\)/, "syncCharacterModels uses O(1) integer live-stamp instead of per-frame Set hashing");

    const winSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_windows.js"), "utf8");
    assert.match(winSrc, /Window\.SKIP_CLOSED_UPDATE && !this\.visible && this\._openness <= 0/, "Window_Base.update skips idle tone/open/dimmer work on closed hidden windows");
});

test("Wave 16 ShaderWarmup completeness & arrival pipelining: monotonic _picsSeq, already-linked _inFlight fix, bucket-cached bind bypass, unseen pipelining", () => {
    const W = Reactor3D.ShaderWarmup;
    // 1. Monotonic _picsSeq prevents frame-1 picturesReady()=false from caching permanently across hide() calls
    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /this\._picsFrame = this\._picsSeq = \(\(this\._picsSeq \| 0\) \+ 1\) \|\| 1;/, "hide() uses monotonic _picsSeq instead of resetting _picsFrame back to 1 every frame");
    assert.match(r3dSrc, /if \(!createdProgram\)/, "compileGuarded fast-path handles already-linked cached programs without bumping _inFlight");

    // 2. programBucketKey groups sibling materials sharing a compiled WebGLProgram
    const m1 = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const m2 = new THREE.MeshBasicMaterial({ color: 0x112233 });
    const m3 = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });
    const meshA = new THREE.Mesh(new THREE.BoxGeometry(), m1);
    const meshB = new THREE.Mesh(new THREE.BoxGeometry(), m2);
    const meshC = new THREE.Mesh(new THREE.BoxGeometry(), m3);
    const k1 = W.programBucketKey(m1, meshA, 2, "srgb", null, 15, "");
    const k2 = W.programBucketKey(m2, meshB, 2, "srgb", null, 15, "");
    const k3 = W.programBucketKey(m3, meshC, 2, "srgb", null, 15, "");
    assert.equal(k1, k2, "materials with identical shader features share the same program bucket key");
    assert.notEqual(k1, k3, "transparent flag produces a distinct program bucket key");

    // 3. Unseen arrival pipelining does not stall on readsOwed() while behind dark loading screen
    const prevUnseen = W.unseenUntil;
    const prevToRead = W._toRead;
    const prevStarted = W._startedThisFrame;
    const prevFlight = W._inFlight;
    const fakeRen = { extensions: { has: () => true } };
    try {
        W._toRead = [{}];
        W._startedThisFrame = 0;
        W._inFlight = 0;
        W.unseenUntil = performance.now() + 5000;
        assert.equal(W.canStart(fakeRen, { priority: "main", serial: false }), true, "unseen arrival pipelines new shader compiles without stalling on readsOwed()");
        W.unseenUntil = 0;
        assert.equal(W.canStart(fakeRen, { priority: "main", serial: false }), false, "live gameplay still respects readsOwed() to avoid mid-frame uniform-read stalls");
    } finally {
        W.unseenUntil = prevUnseen;
        W._toRead = prevToRead;
        W._startedThisFrame = prevStarted;
        W._inFlight = prevFlight;
    }

    // 4. Arrival active-work guard and LayeredParts.warmNow fog/pacing guard
    const worldSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_world.js"), "utf8");
    assert.match(worldSrc, /WARM_STALL_ACTIVE_MS:\s*12000/, "Arrival uses extended stall ceiling while shaders/textures are actively compiling");
    assert.match(worldSrc, /WARM_COMPILES:\s*16/, "Arrival starts up to 16 shaders per unseen frame");

    const spritesSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_sprites.js"), "utf8");
    assert.match(spritesSrc, /const stallMs = activeWork \? \(A\.WARM_STALL_ACTIVE_MS \|\| 12000\) : \(A\.WARM_STALL_MS \|\| 0\);/, "updateReactor3DWarm does not prematurely abort arrival while work is active");

    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    assert.match(modelsSrc, /if \(Reactor3D\.Arrival && Reactor3D\.Arrival\.pacing\) return;/, "LayeredParts.warmNow skips during Arrival.pacing to avoid compiling duplicate fog-less skinned shaders");
    assert.match(modelsSrc, /scene\.fog = target\.fog \|\| null;/, "LayeredParts.warmNow mirrors target scene fog");

    // 5. SolidField.work handles GPU-uploaded geometries whose CPU attribute arrays were dropped (`array = null`)
    const SF = Reactor3D.SolidField;
    assert.ok(SF && typeof SF.work === "function", "SolidField.work is exposed");
    const fakeMap = { width: 16, height: 16, data: new Array(16 * 16 * 6).fill(0) };
    SF.reset(fakeMap);
    const droppedGeo = new THREE.BoxGeometry(2, 4, 2);
    droppedGeo.computeBoundingBox();
    droppedGeo.attributes.position.array = null;
    if (droppedGeo.index) droppedGeo.index.array = null;
    const mat4 = new THREE.Matrix4().makeTranslation(5, 3, 5);
    assert.equal(SF.work({ g: droppedGeo, matrix: mat4, at: 0 }, Infinity), true, "SolidField.work completes without crashing on dropped CPU buffer arrays");
    assert.equal(SF.inside(5, 3, 5), false, "SolidField.work never fills giant multi-cell AABB walls when CPU array is released");

    // 6. litMaterial preserves |body key on boarded event vehicles and always attaches rrFightStump/rrCutBody uniforms
    const vehMat = new THREE.MeshBasicMaterial();
    vehMat.__reactorModel = true;
    vehMat.userData = { rrCutBody: { value: 1 } };
    Reactor3D.litMaterial(vehMat);
    const keyParked = vehMat.customProgramCacheKey();
    assert.ok(keyParked.includes("|body"), "parked map-event vehicle uses |body shader specialization");
    // Simulate boarding via cutawayMarkRide (rrCutBody -> 2, rrCutWas = 1, rrCutRides = 1)
    vehMat.userData.rrCutWas = 1;
    vehMat.userData.rrCutRides = 1;
    vehMat.userData.rrCutBody.value = 2;
    assert.ok(vehMat.customProgramCacheKey().includes("|body"), "boarded map-event vehicle keeps |body key without switching to |sightline");
    const fakeShader = {
        uniforms: {},
        vertexShader: "void main() { #include <begin_vertex>\n #include <project_vertex> }",
        fragmentShader: "varying vec3 vRRWorldPos;\nvoid main() { #include <map_fragment>\n #include <opaque_fragment> }"
    };
    vehMat.onBeforeCompile(fakeShader, null);
    assert.ok(fakeShader.uniforms.rrFightStump && fakeShader.uniforms.rrFightStump.value >= 1e8, "|body compile still attaches rrFightStump=1e9 so cached |sightline programs never read 0 and discard pixels");
    assert.ok(fakeShader.uniforms.rrCutBody && fakeShader.uniforms.rrCutBody.value === 2, "|body compile still attaches rrCutBody uniform holder");
});

test("Wave 17 universal smoothness & bug fixes: sky lock, pivot-SLERP tires, astride tail colliders, StillParts rigid-frozen merge, ShaderWarmup unread guard, BattleRoomView raycast & HandGrip", () => {
    // 1. Sky dome locks matrixWorld to camera.position inside StillGroup.holdStatic belowGroup
    const skyScene = new THREE.Scene();
    const below = new THREE.Group();
    Reactor3D.StillGroup.holdStatic(below);
    skyScene.add(below);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 8, 6), new THREE.MeshBasicMaterial());
    dome.matrixAutoUpdate = false;
    dome.updateMatrix();
    dome.userData.rrSkyDome = true;
    dome.userData.sky = { driftX: 0, driftY: 0, frame: null };
    below.add(dome);
    skyScene.userData.rrSkyDome = dome;
    skyScene.updateMatrixWorld(true);
    const fakeCam = new THREE.PerspectiveCamera(60, 1.5, 0.1, 500);
    fakeCam.position.set(42.5, 11.2, -18.7);
    fakeCam.updateMatrixWorld(true);
    Reactor3D.MapScene.prototype.updateSky.call({ _sky: dome }, fakeCam, 10);
    assert.ok(Math.abs(dome.matrixWorld.elements[12] - 42.5) < 1e-6 && Math.abs(dome.matrixWorld.elements[13] - 11.2) < 1e-6 && Math.abs(dome.matrixWorld.elements[14] - (-18.7)) < 1e-6,
        "updateSky updates dome.matrixWorld even inside StillGroup.holdStatic(belowGroup)");

    // 2. Boarded vehicles always sample at stride 1 in animationDue (never drop wheel travel ticks)
    const vehHolder = { object: new THREE.Group(), posedOnce: true, stillNow: false };
    assert.equal(Reactor3D.animationDue(vehHolder, { _rrVehicle: 1, _rrBoarded: true }, vehHolder.object, fakeCam), true,
        "boarded vehicle always returns true from animationDue");

    // 3. prepareModelInstance marks rigid frozen leaves with __rrRigidFrozen so StillParts.plan merges them
    const propRoot = new THREE.Group();
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    leaf.name = "BodyShell";
    propRoot.add(leaf);
    Reactor3D.prepareModelInstance(propRoot, []);
    assert.equal(leaf.matrixAutoUpdate, false);
    assert.equal(leaf.__rrRigidFrozen, true, "frozen rigid leaf carries __rrRigidFrozen so StillParts merges it");

    // 4. Astride vehicle clothColliders samples actual raised rear tail mesh geometry
    const sportBike = new THREE.Group();
    sportBike.userData.glbSize = { x: 2.57, y: 1.41, z: 1.04 };
    // Add a raised rear tail cowl mesh reaching y = 1.38 behind seat at x = +0.334 (forward = -x)
    const tailGeo = new THREE.BoxGeometry(0.9, 0.4, 0.45);
    tailGeo.translate(0.9, 1.18, 0); // top sits at y = 1.38
    sportBike.add(new THREE.Mesh(tailGeo, new THREE.MeshBasicMaterial()));
    const sportBlock = {
        kind: "motorcycle", f: [-1, 0, 0], left: [0, 0, 1],
        seats: [{ posture: "astride", seat: { at: [0.334, 1.02, 0] }, handL: { at: [-0.45, 1.05, 0.37] }, handR: { at: [-0.45, 1.05, -0.37] }, footL: { at: [0.31, 0.49, 0.29] }, footR: { at: [0.31, 0.49, -0.29] } }]
    };
    const sportCols = Reactor3D.Vehicles.clothColliders(sportBike, sportBlock, 0);
    assert.equal(sportCols.capsules.length, 5);
    const tailCap = sportCols.capsules[1];
    assert.ok(tailCap.b[1] + tailCap.r >= 1.38, "rear tail capsule top (" + (tailCap.b[1] + tailCap.r).toFixed(3) + ") covers actual raised sportbike tail cowl (1.38)");

    // 5. Universal GeometryDetail & authored LOD thresholds (close-up crispness preserved)
    assert.equal(Reactor3D.GeometryDetail.MIN_INDICES, 9000);
    assert.equal(Reactor3D.GeometryDetail.SKINNED_MIN_INDICES, 9000);
    assert.equal(Reactor3D.LOD_TRIANGLES_PER_PIXEL, 1.0);
    assert.equal(Reactor3D.WEAK_LOD_BUDGET_SCALE, 0.75);

    // 6. Source checks for FramePacing pivot-SLERP, ShaderWarmup unread-program guard, BattleRoomView sync shadows & coarsest-LOD raycast, HandGrip cooldown
    const coreSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_core.js"), "utf8");
    assert.match(coreSrc, /ud\.__rrPivotLocal/, "FramePacing.swapPoses uses exact pivot-preserving SLERP for spinning wheels/rotors");
    assert.match(coreSrc, /_skyDrift/, "FramePacing smoothly interpolates sky drift between 60 Hz logic ticks");

    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /if \(createdProgram && Reactor3D\.cacheUniformArrays\)/, "compileGuarded stamps lazy uniforms on newly created WebGLPrograms immediately");
    assert.match(r3dSrc, /c\.__rrWarmSig !== (ex|\(extra \| 0\))/, "ShaderWarmup._sceneSig detects unwarmed frustum holders entering view");

    const battleSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_battle_room.js"), "utf8");
    assert.match(battleSrc, /if\(shadowOpts!==false&&this\.world\.renderShadows\)/, "BattleRoomView keeps shadows synchronous with light packing to prevent battle shadow flicker");
    assert.match(battleSrc, /st\.levels\[st\.levels\.length-1\]/, "BattleRoomView raycasts eye blockers against coarsest GeometryDetail LOD");
    assert.match(battleSrc, /still&&dFrame<30/, "BattleRoomView holds stationary eye-blocker raycast cache for 30 frames");

    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    assert.match(modelsSrc, /\(grip\.heldAt - grip\.solvedAt\) < 120/, "HandGrip throttles repeat 3D voxel solves while gripping the same object");
});

test("Wave 18 universal fixes: model.rig.bin guard, enclosed convoy hiding, seated auto-IK, ground vehicle weapons, air convoy & AI eject", () => {
    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    const followersSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_objects_followers.js"), "utf8");
    const riderSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_rider.js"), "utf8");
    const vehiclesSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_vehicles.js"), "utf8");
    const combatSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_vehicles_combat.js"), "utf8");
    const fightSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_fight.js"), "utf8");
    const veh3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_vehicles.js"), "utf8");

    assert.match(modelsSrc, /existsSync\(path\.join\(base, binUrl\)\)/, "loadModelSidecar checks fs.existsSync before fetching model.rig.bin");
    assert.match(followersSrc, /V\.riderInside\(rideEv\)/, "Game_Follower.isTransparent hides convoy followers inside enclosed rider:inside vehicles");
    assert.match(riderSrc, /state\.seatedAuto/, "Rider synthesizes seated leg/arm IK and roof tuck when footL/handL are absent");
    assert.match(vehiclesSrc, /AIR_CONVOY_REACH/, "Convoy.form supports multi-aircraft party boarding");
    assert.match(combatSrc, /AI_EJECT_HP/, "AI pilots eject with parachutes at low HP");
    assert.match(combatSrc, /hasAliveAllyAir/, "Ejecting does not end air dogfight in defeat while allies remain alive");
    assert.match(fightSrc, /allyAirAlive/, "Game_Fight.checkOutcome preserves air dogfight while ally flyers are alive");
    assert.match(combatSrc, /Combat\.isArmed/, "Armed ground vehicles (tanks, motorcycles) can aim and fire");
    assert.match(veh3dSrc, /applyTurretYaw/, "Tanks rotate turret nodes smoothly toward camera aim");
});

test("Wave 19 universal quality & headroom fixes: close-up LOD quality floor, seated cabin cloth lock, tunnel camera snap, and SKIP_SETTLED sig invalidation", () => {
    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    const feelSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_vehicles_feel.js"), "utf8");
    const coreSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_core.js"), "utf8");
    const mapSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_objects_map.js"), "utf8");

    assert.match(modelsSrc, /distance < closeDist \* 0\.65/, "pickLod enforces LOD0 close-up quality floor so close vehicles never deform");
    assert.match(modelsSrc, /const rideSeatedCabin = !!\(ride && !rideAstride\)/, "ClothChains locks seated cabin cloth to 100% cabin air and disables slipstream wind");
    assert.match(modelsSrc, /Math\.abs\(lodEye\.x - kept\.eyeX\)/, "syncCharacterModels uses spatial-dirty hysteresis for settled static props & parked vehicles");
    assert.match(r3dSrc, /this\._sigFrame = -1;\s*\n\s*slot\.sig = (this\._sceneSig|sceneSig)/, "ShaderWarmup saves slot.sig cleanly without stale _sceneSig cache");
    assert.match(r3dSrc, /if \(onlyHolders\)/, "ShaderWarmup.hide incrementally inspects only newly visible/changed holders without re-walking settled scenes");
    assert.match(r3dSrc, /function snap\(\)/, "Reactor3D.Camera exposes snap() for instant opening/tunnel cuts");
    assert.match(feelSrc, /Feel\.snap = function/, "ReactorVehicles.Feel exposes snap() for instant vehicle opening cuts");
    assert.match(coreSrc, /cut\(\)\s*\{/, "FramePacing exposes cut() to avoid 1-frame teleport interpolation smear");
    assert.match(mapSrc, /Reactor3D\.Camera\.snap\(\)/, "arriveByOpening calls Camera.snap(), Feel.snap(), and FramePacing.cut()");

    // Functional check: shuttle/tank/airship seats without explicit posture default to "seated", never "astride"
    const shuttleBlock = Reactor3D.Vehicles.read({ vehicle: { forward: "+z", seats: [{ seat: { at: [0.23, 0.69, 0.98] } }] } }, { min: [-3, 0, -4], max: [3, 1.6, 4] }, "shuttle");
    assert.equal(shuttleBlock.seats[0].posture, "seated", "shuttle seat 0 defaults to seated posture, never astride");
    const shuttleObj = new THREE.Group();
    shuttleObj.userData.glbSize = { x: 6, y: 1.6, z: 8 };
    const shuttleCols = Reactor3D.Vehicles.clothColliders(shuttleObj, shuttleBlock, 0);
    assert.equal(shuttleCols.posture, "seated", "shuttle clothColliders uses seated posture");
    assert.equal(shuttleCols.planes.length, 4, "shuttle clothColliders builds 4 cabin support planes, not giant astride capsules");
    assert.equal(shuttleCols.capsules.length, 0, "shuttle without grips builds zero astride capsules");

    const surroundSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_surround.js"), "utf8");
    assert.match(surroundSrc, /const canSkip = still \|\| \(weak && nearest > 18\);/, "Openings.prepareViews never skips moving full-GPU portals");
});

test("Wave 20 architectural pre-warming, SolidField binary/session cache, and deep audit cleanup", () => {
    // 1. SolidField binary serialize/hydrate round-trip + fingerprint validation
    const SF = Reactor3D.SolidField;
    const mapA = { width: 12, height: 10, data: new Array(12 * 10 * 6).fill(0), reactor3d: { pieces: [{ x: 1, y: 2, z: 0 }], props: [{ x: 4, y: 5, size: 3 }] } };
    SF._memCache.clear();
    SF.reset(mapA);
    SF.top[17] = 6.25;
    SF.under[17] = 3.5;
    SF.foot[17] = 1;
    SF.maxTop = 6.25;
    SF.ready = true;
    const bytes = SF.serialize();
    assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 32, "SolidField.serialize emits compact binary buffer");
    // Fingerprint mismatch must reject stale cache
    const mapChanged = { width: 12, height: 10, data: mapA.data, reactor3d: { pieces: [{ x: 1, y: 2, z: 0 }], props: [{ x: 9, y: 5, size: 3 }] } };
    assert.equal(SF.hydrate(mapChanged, bytes), false, "SolidField.hydrate rejects cache when map geometry fingerprint changes");
    // Matching map hydrates cleanly in <1ms and marks _baked = true
    SF._memCache.clear();
    SF.reset(mapA);
    assert.equal(SF.hydrate(mapA, bytes), true, "SolidField.hydrate restores matching binary cache");
    assert.equal(SF._baked, true);
    assert.equal(SF.ready, true);
    assert.ok(Math.abs(SF.top[17] - 6.25) < 1e-5 && Math.abs(SF.under[17] - 3.5) < 1e-5 && SF.foot[17] === 1 && Math.abs(SF.maxTop - 6.25) < 1e-5);
    assert.equal(SF.BUDGET_GROUND, 0.25, "SolidField.BUDGET_GROUND matches active ground budget");

    // 2. Boot/Title ShaderPrewarm API & Scene_Title lifecycle hooks
    assert.ok(Reactor3D.ShaderPrewarm && typeof Reactor3D.ShaderPrewarm.begin === "function" && typeof Reactor3D.ShaderPrewarm.tick === "function" && typeof Reactor3D.ShaderPrewarm.cancel === "function", "Reactor3D.ShaderPrewarm exposes begin/tick/cancel");
    const scenesSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_scenes.js"), "utf8");
    assert.match(scenesSrc, /Reactor3D\.ShaderPrewarm\.begin\(\)/, "Scene_Title.start initiates async shader pre-warming");
    assert.match(scenesSrc, /Reactor3D\.ShaderPrewarm\.tick\(\)/, "Scene_Title.update drives non-blocking shader pre-warm slices");
    assert.match(scenesSrc, /Reactor3D\.ShaderPrewarm\.cancel\(\)/, "Scene_Title.terminate cancels pending title pre-warm immediately");

    // 3. Audit cleanup invariants across core runtime modules
    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /_sigHash\(scene, extra\)/, "ShaderWarmup splits O(1) _sigHash from _collectUnwarmed so passHide never clobbers hide()");
    assert.match(r3dSrc, /_collectUnwarmed\(scene, extra/, "ShaderWarmup._collectUnwarmed walks without per-frame closure allocations");
    assert.match(r3dSrc, /if \(cg && cg\.visible\) walk\.each\(cg, installSkel\)/, "SkeletonUpdates.prepare walks character-models instead of entire scene");

    const lightSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_lighting.js"), "utf8");
    assert.match(lightSrc, /Reactor3D\.Levels\.cutUniforms\(\)/, "litMaterial !feat.levelCut fallback uses real Levels.cutUniforms()");
    assert.match(lightSrc, /if \(this\.__rrLvlClip\) shader\.uniforms\.rrLvlClip = this\.__rrLvlClip;/, "litMaterial preserves real __rrLvlClip uniform");
    assert.match(lightSrc, /state\.lastSpillCount !== count/, "LightGrid skips redundant spill() when no lights changed");

    const mapSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_objects_map.js"), "utf8");
    assert.match(mapSrc, /\(frame - memo\.frame\) < 16/, "Game_Map.events() memoizes across unchanged frames with a 16-frame stride");
    assert.match(mapSrc, /if \(!fireA && !fireB\) return;/, "Game_Player.updateOpeningGun checks triggers before allocating equips()");

    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    assert.match(modelsSrc, /object\.userData\.rrFarHidden = true;/, "FarFigure syncs rrFarHidden so ClosedMouth skips far-figure bodies");
    assert.match(modelsSrc, /if \(root\.__rrHasSkins === false\) return 0;/, "BareBones skips rigid non-skinned props in O(1)");
});

test("Stabilization invariants: map-owned video effects, rigid reflection probe bounds, and clean flight border crossing", () => {
    // 1. Video effects strictly enforce map ownership so neighbor/below-level props never leak onto active map
    const fxSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_effects.js"), "utf8");
    assert.match(fxSrc, /if \(curMapId && character\._mapId && character\._mapId !== curMapId\) return;/, "spawnVideoEffect ignores characters from other maps");
    assert.match(fxSrc, /if \(curMapId && character\._mapId && character\._mapId !== curMapId\) return false;/, "adoptVideoEffect ignores characters from other maps");
    assert.match(fxSrc, /if \(curMapId && character && character\._mapId && character\._mapId !== curMapId\) continue;/, "updateModelEffects skips video effects on neighbor-map characters");

    // 2. Reflection probe uses rigid rest-pose bounds + reach hysteresis instead of animated Box3.setFromObject
    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /Reactor3D\.MIRROR_REACH_HYSTERESIS = 2\.5;/, "reflectionProbe applies hysteresis around MIRROR_REACH");
    assert.match(r3dSrc, /Reactor3D\._stableProbeBounds = function/, "reflectionProbe computes rigid rest-pose bounds so animated sub-parts never orbit the probe");
    const obj = { position: { x: 79.5, y: 21.24, z: 50.5 }, scale: { x: 1, y: 1, z: 1 }, userData: { glbSize: { x: 19, y: 4.15, z: 8.6 } } };
    const b1 = Reactor3D._stableProbeBounds(obj, new THREE.Box3(), new THREE.Vector3(), new THREE.Sphere());
    const b2 = Reactor3D._stableProbeBounds(obj, new THREE.Box3(), new THREE.Vector3(), new THREE.Sphere());
    assert.deepEqual(b1, b2, "_stableProbeBounds returns identical rigid center and reach across frames");
    assert.equal(b1.ox, 0);
    assert.ok(Math.abs(b1.oy - 2.075) < 1e-6);

    // 3. Flight border crossing: open-neighbor samples excluded from bodyInside/hullMet, player._x synced before leaveByBorder,
    // fade fallback preserves flight speed/heading, and N.mainBusy never starves neighbor staging while riding
    const driveSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_vehicles_drive.js"), "utf8");
    assert.match(driveSrc, /if \(nbrs && \(\(px < 0 && nbrs\.west\)/, "bodyInside skips out-of-bounds ground samples across open neighbor borders");
    assert.match(driveSrc, /if \(nbrs && \(\(x < 0 && nbrs\.west\)/, "hullMet skips out-of-bounds terrain samples across open neighbor borders");
    assert.match(driveSrc, /player\._x = tx < 0 \? 0 : tx >= map\.width\(\) \? map\.width\(\) - 1 : tx;/, "flightTick syncs player._x before leaveByBorder when crossing outside");
    assert.match(driveSrc, /else if \(flownV === flownV\) \{ d\.v = flownV; \}/, "fade border crossing preserves flight speed");
    const surroundSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_surround.js"), "utf8");
    assert.match(surroundSrc, /const riding = !!\(root\.\$gamePlayer && \(root\.\$gamePlayer\._rrFree \|\| root\.\$gamePlayer\._reactorRiding\)\);\s*if \(riding\) return false;/, "Neighbors.mainBusy never lets background shader warmup starve neighbor staging while riding");

    // 4. SolidField excludes non-solid foliage/water/sky/StillCrowd meshes and never fills multi-cell AABBs when CPU arrays were dropped
    const vehSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_vehicles.js"), "utf8");
    assert.match(vehSrc, /object\.name\.startsWith\("foliage:"\)/, "SolidField.gather excludes non-solid foliage meshes");
    assert.match(vehSrc, /mesh\.userData\.water \|\| mesh\.userData\.rrSkyDome \|\| mesh\.userData\.rrStillCrowd/, "SolidField.gather excludes water, sky dome, and StillCrowd merged meshes");
    assert.match(vehSrc, /if \(!canReadTris\) return true;/, "SolidField.work skips geometries without CPU vertex arrays instead of filling giant AABB walls");
});

test("Wave 22 universal fixes: roof cutaway guard, warmup quiet-wait & upload pipeline, StillCrowd unseen cap, and sub-pixel holder culling", () => {
    const lightSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_lighting.js"), "utf8");
    assert.match(lightSrc, /abs\(rrModelFaceN\.y\) >= 0\.55 && vRRWorldPos\.y <= rrCutFocus\.y \+ 0\.5/, "placed-model cutaway never cuts walkable upward-facing roofs/floors");
    assert.match(lightSrc, /float rrStop = rrCutBattle > 0\.5 \?/, "battle sightline distance uses rrStop in shader without pushing rrCutFocus.y below roofs");
    assert.match(lightSrc, /vRRWorldPos\.y >= rrLineY - 0\.6/, "placed-model cutaway skips low parapets/curbs underneath the camera sightline");
    assert.doesNotMatch(lightSrc, /focus\[1\] \+= dy \* on/, "updateCutaway never pushes rrCutFocus.y downward into roofs during battle");

    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /UPLOAD_BYTES_PER_FRAME: 4 \* 1024 \* 1024,/, "ShaderWarmup restores 4 MB/frame upload throughput");
    assert.doesNotMatch(r3dSrc, /clock - this\._pumpHeldAt < 600/, "ShaderWarmup.pump never stalls texture uploads for 600 ms behind compiling shaders");
    assert.match(r3dSrc, /QUIET_WAIT_MS: 400,/, "ShaderWarmup.QUIET_WAIT_MS prevents 8.5s deadlocks on already-linked meshes");
    assert.match(r3dSrc, /PRIORITY_QUIET_WAIT_MS: 150,/, "Priority/weapon/party programs drain even faster when another shader compiles");
    assert.match(r3dSrc, /UNSEEN_START_BUDGET_MS: (16|20|32),/, "Unseen arrival warming caps per-frame compile start time to avoid >1s main-thread freezes");
    assert.match(r3dSrc, /MIN_SHARE: 0\.0006,/, "FrustumCullHolders culls sub-pixel distant small props");

    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    assert.match(modelsSrc, /UNSEEN_BUDGET: (?:24000|120000),/, "StillCrowd caps unseen vertex copies per tick instead of Infinity");

    const battleSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_battle_room.js"), "utf8");
    assert.match(battleSrc, /object\.__rrPriority = true;/, "BattleRoomView marks battlers and held weapons as priority warmup meshes");
});

test("Wave 23 universal pass: large-map active foliage sifting, SolidField op-counted slicing, Neighbors pacing, adoption pacing, and settled static-group skip", () => {
    const folSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_foliage.js"), "utf8");
    assert.match(folSrc, /R\.FOLIAGE_ACTIVE_SIFT_MIN = 48;/, "Large active maps sift distant foliage chunks instead of streaming 800+ unseen chunks");
    assert.match(folSrc, /waiting > \(R\.FOLIAGE_ACTIVE_SIFT_MIN \|\| 48\)/, "updateFoliageFrame sifts active maps over FOLIAGE_ACTIVE_SIFT_MIN");

    const vehSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_vehicles.js"), "utf8");
    assert.match(vehSrc, /if \(ops >= 512\)/, "SolidField.work checks deadline by rasterized cell ops so large triangles never spike frames");
    assert.match(vehSrc, /BUDGET: 1\.2,/, "SolidField flying budget stays tight during transitions");

    const surSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_surround.js"), "utf8");
    assert.match(surSrc, /BUDGET_MS: 1\.5,/, "Neighbors staging budget is tightened to 1.5 ms for smoother border crossings");
    assert.match(surSrc, /const maxMake = N\._dark \? 1e9 : 16;/, "Neighbors.settle slices prop Game_Event construction to 16 per frame");
    assert.match(surSrc, /N\._builtAt = Math\.max\(N\._builtAt \|\| 0, adoptFrame \+ 4\);/, "Neighbors.adopt enforces 4-frame post-crossing quiet period");

    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /if \(node\.name === "pieces" \|\| node\.name === "foliage"\)/, "ShaderWarmup._walkUnwarmed skips unchanged pieces/foliage subtrees on settled frames");
    assert.match(r3dSrc, /if \(age >= 0 && age <= 2\) return;/, "ShaderWarmup.pump yields during the first 3 adoption frames");

    const lightSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_lighting.js"), "utf8");
    assert.match(lightSrc, /if \(age >= 0 && age <= 4\) return true;/, "Reflections.idle holds shifted cubemap during the first 5 adoption frames");
});

test("Wave 24 universal stability: NW.js native F4 fullscreen, WebGL context-loss recovery, and battle room battleback suppression", () => {
    const coreSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_core.js"), "utf8");
    assert.match(coreSrc, /Graphics\._nwWindow = function\(\)/, "Graphics exposes NW.js window helper for borderless native fullscreen");
    assert.match(coreSrc, /win\.enterFullscreen\(\)/, "F4 fullscreen prefers native nw.Window enterFullscreen over DXGI-resetting DOM fullscreen");
    assert.match(coreSrc, /this\._contextLost = true;/, "Graphics tracks webglcontextlost and prevents default so WebGL can restore");
    assert.match(coreSrc, /this\._pendingCanvasResize = true;/, "Graphics defers PIXI renderer.resize while WebGL context is lost");

    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /onContextLost\(\)/, "ShaderWarmup clears in-flight compile/read counters on webglcontextlost");
    assert.match(r3dSrc, /onContextRestored\(\)/, "ShaderWarmup resets context generation and warm caches on webglcontextrestored");
    assert.match(r3dSrc, /material\.__rrWarmGen === this\._contextGen/, "ShaderWarmup invalidates prior-context warm stamps across surviving scenes");
    assert.match(r3dSrc, /if \(this\._contextGen !== ctxGen\) return;/, "compileGuarded ignores stale poll timers from before context loss");
    assert.match(r3dSrc, /this\._colourViews = new WeakMap\(\);/, "Reactor3D.onContextRestored drops stale colourOnly FBO wrappers");

    // Functional check: ShaderWarmup context-loss / restore cycle bumps generation and resets counters cleanly
    const W = Reactor3D.ShaderWarmup;
    const prevGen = W._contextGen;
    W._inFlight = 5;
    W._toRead.push({});
    W.onContextLost();
    assert.equal(W._inFlight, 0, "onContextLost zeroes _inFlight");
    assert.equal(W._toRead.length, 0, "onContextLost clears _toRead");
    W.onContextRestored();
    assert.equal(W._contextGen, prevGen + 1, "onContextRestored increments _contextGen");
    assert.ok(W.unseenUntil > 0, "onContextRestored grants an unseen parallel-compile window");

    // Source checks for Battle Room battleback suppression (no Grassland.png 404s)
    const spritesSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_sprites.js"), "utf8");
    assert.match(spritesSrc, /Sprite_Battleback\.prototype\.isBattleRoom = function\(\)/, "Sprite_Battleback exposes isBattleRoom check");
    assert.match(spritesSrc, /if \(this\.isBattleRoom && this\.isBattleRoom\(\)\) \{\s*return "";/, "Sprite_Battleback returns empty battleback names for Battle Room troops");
    const mvSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_mv_compat.js"), "utf8");
    assert.match(mvSrc, /Sprite_Battleback\.prototype\.isBattleRoom\(\)/, "MV battleback shim respects Battle Room suppression");
    const bpSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_battle_presentation.js"), "utf8");
    assert.match(bpSrc, /const roomTroop=!!\(cfg&&cfg\.type==='room'/, "ImageManager.loadBattleback1/2 skips loading battlebacks for configured Battle Room troops");
});

test("Wave 25 universal fixes: F4 buffer stability, Airfield warmup IPC/FXC pacing, StillCrowd local-space borders, Shadows.shift, and nested map VRAM cleanup", () => {
    const coreSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_core.js"), "utf8");
    assert.match(coreSrc, /this\._lastCanvasStoreW !== this\._width/, "Graphics._updateCanvas skips redundant PIXI renderer.resize when backing store is unchanged");
    assert.match(coreSrc, /if \(this\._effekseerCanvas\.width !== this\._width\)/, "Graphics._updateEffekseerCanvas skips redundant WebGL drawing buffer reallocation");

    const r3dSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d.js"), "utf8");
    assert.match(r3dSrc, /UNSEEN_MAX_IN_FLIGHT: 3,/, "ShaderWarmup caps unseen FXC compiles to 3 so ANGLE does not stall");
    assert.match(r3dSrc, /const pollGap = now >= this\.unseenUntil \? 20 : 16;/, "ShaderWarmup throttles program.isReady IPC polling even during unseen arrival");
    assert.match(r3dSrc, /trueRad < 3\.5 && depth > trueRad \* 4/, "FrustumCullHolders never screen-size culls large trees/buildings");

    const modelsSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_models.js"), "utf8");
    assert.match(modelsSrc, /slot = this\.append\(pool, geometry, localM\);/, "StillCrowd bakes vertices in pool.parent local space so border crossings never offset pooled trees");
    assert.match(modelsSrc, /mesh\.matrixWorld\.copy\(parent\.matrixWorld\)/, "StillCrowd syncs pool mesh world matrix to parent before draw");
    assert.match(modelsSrc, /minShareSq > 0 && sp\.radius < 3\.5/, "StillCrowd never screen-size culls large trees/buildings");
    assert.match(modelsSrc, /text\.indexOf\('"' \+ entry\.name \+ '"'\)/, "ModelUse.sweep matches quoted model names instead of raw dialogue substrings");
    assert.match(modelsSrc, /R\._variantTextures\.delete\(vKey\)/, "ModelUse.release disposes variant textures of evicted models");

    const lightSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_lighting.js"), "utf8");
    assert.match(lightSrc, /SUN_SHADOW_WIDE = \{ from: 30, to: 14,/, "SUN_SHADOW_WIDE widens altitude hysteresis to stop flight cascade flip-flop");
    assert.match(lightSrc, /shift\(offset, newScene\)/, "Shadows.shift carries valid sun cascades seamlessly across border crossings");

    const surSrc = fs.readFileSync(path.join(repoRoot, "runtime/reactor_3d_surround.js"), "utf8");
    assert.match(surSrc, /if \(R\.Shadows && R\.Shadows\.shift\) R\.Shadows\.shift\(cross\.offset, scene\._scene\);/, "Neighbors.adopt shifts sun shadow cascades alongside reflections");
    assert.match(surSrc, /if \(nextWanted\.indexOf\(otherId\) < 0\)\s*\{\s*O\.removeBody\(otherId\);/, "Openings.adopt immediately releases previous opening worlds not connected to the entered map");
    assert.match(surSrc, /for \(const t of O\._viewTargets\.values\(\)\)/, "Openings disposes unused portal render targets on maps without openings");

    // Functional check: Shadows.shift shifts cascade pose & column-3 matrix accurately
    const S = Reactor3D.Shadows;
    const prevSun = S._sun;
    try {
        const m = new Float32Array([
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            10, 20, 30, 1
        ]);
        const newSceneObj = { name: "new-scene" };
        S._sun = {
            scene: { name: "old-scene" },
            cascades: [{ valid: true, pose: { right: [1, 0, 0], up: [0, 1, 0], dir: [0, 0, 1], a: 100, b: 50, c: 200 }, matrix: m, want: {} }]
        };
        S.shift({ x: 40, y: 0, z: -60 }, newSceneObj);
        assert.equal(S._sun.scene, newSceneObj);
        assert.equal(S._sun.cascades[0].pose.a, 60);
        assert.equal(S._sun.cascades[0].pose.c, 260);
        assert.equal(S._sun.cascades[0].matrix[12], 50);
        assert.equal(S._sun.cascades[0].matrix[14], -30);
        assert.equal(S._sun.cascades[0].want, null);
    } finally {
        S._sun = prevSun;
    }
});
