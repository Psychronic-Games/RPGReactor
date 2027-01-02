'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');

test('three_webgpu.js offline bundle exports WebGPURenderer, NodeMaterials, BatchedMesh, and TSL', () => {
    const bundlePath = path.join(repoRoot, 'runtime', 'libs', 'three_webgpu.js');
    assert.ok(fs.existsSync(bundlePath), 'runtime/libs/three_webgpu.js must exist');
    const prevThree = global.THREE;
    const prevTsl = global.THREE_TSL;
    try {
        delete require.cache[require.resolve(bundlePath)];
        require(bundlePath);
        assert.equal(global.THREE.REVISION, '188', 'WebGPU bundle matches pinned Three.js r188');
        assert.equal(typeof global.THREE.WebGPURenderer, 'function');
        assert.equal(typeof global.THREE.WebGLRenderer, 'function', 'unified bundle also keeps WebGLRenderer for editor preview panels');
        assert.equal(typeof global.THREE.WebGLPMREMGenerator, 'function', 'unified bundle exports WebGLPMREMGenerator for WebGLRenderer previews and Forge tools');
        assert.equal(typeof global.THREE.WebGPUPMREMGenerator, 'function', 'unified bundle exports WebGPUPMREMGenerator for WebGPURenderer');
        const fakeWebGL = { isWebGLRenderer: true, extensions: { get: () => null }, capabilities: { isWebGL2: true, maxTextureSize: 4096 } };
        const fakeWebGPU = { isWebGPURenderer: true };
        assert.ok(new global.THREE.PMREMGenerator(fakeWebGL) instanceof global.THREE.WebGLPMREMGenerator, 'PMREMGenerator dispatches WebGLRenderer to WebGLPMREMGenerator');
        assert.ok(new global.THREE.PMREMGenerator(fakeWebGPU) instanceof global.THREE.WebGPUPMREMGenerator, 'PMREMGenerator dispatches WebGPURenderer to WebGPUPMREMGenerator');
        assert.equal(typeof global.THREE.MeshBasicNodeMaterial, 'function');
        assert.equal(typeof global.THREE.SpriteNodeMaterial, 'function');
        assert.equal(typeof global.THREE.PointsNodeMaterial, 'function');
        assert.equal(typeof global.THREE.BatchedMesh, 'function');
        assert.equal(typeof global.THREE.TSL.Fn, 'function');
        assert.equal(typeof global.THREE.TSL.texture, 'function');
        assert.equal(typeof global.THREE.TSL.uniformArray, 'function');
        assert.equal(global.THREE_TSL, global.THREE.TSL);
    } finally {
        global.THREE = prevThree;
        global.THREE_TSL = prevTsl;
    }
});

test('Reactor3D.WebGPU backend preference resolution and automatic WebGL2 fallback', async () => {
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    assert.ok(R.WebGPU, 'Reactor3D.WebGPU extension loads automatically with reactor_3d.js');
    assert.equal(R.WEBGPU_LIB_URL, 'js/libs/three_webgpu.js');
    assert.equal(typeof R.isWebGPU, 'function');
    assert.equal(typeof R.rendererBackend, 'function');

    // In Node (no navigator.gpu), probeAdapter returns null and records fallback reason
    const adapter = await R.WebGPU.probeAdapter();
    assert.equal(adapter, null);
    assert.ok(R.WebGPU._fallbackReason, 'records clear fallback reason when navigator.gpu is absent');

    // Editor context defaults to WebGPU (File > Options > 3D Renderer) and obeys explicit WebGL2 opt-out
    const prevWin = global.window;
    const prevStorage = global.localStorage;
    try {
        global.window = { reactor: { projectController: {} } };
        global.localStorage = { getItem: () => null };
        assert.equal(R.WebGPU.resolvePreference(), 'webgpu');
        global.localStorage = { getItem: (k) => (k === 'rr.editorRenderer3d' ? 'webgl' : null) };
        assert.equal(R.WebGPU.resolvePreference(), 'webgl');
    } finally {
        global.window = prevWin;
        global.localStorage = prevStorage;
    }

    // System 2 / manifest reactorRenderer3d === 'webgl' switches game mode to WebGL2
    const prevSys = global.$dataSystem;
    try {
        global.$dataSystem = { advanced: { renderer3d: 'webgl' } };
        assert.equal(R.WebGPU.resolvePreference(), 'webgl');
        global.$dataSystem = { advanced: { renderer3d: 'webgpu' } };
        assert.equal(R.WebGPU.resolvePreference(), 'auto');
    } finally {
        global.$dataSystem = prevSys;
    }

    // URL query override (?r3d=webgl / ?r3d=webgpu) takes precedence
    const prevLoc = global.location;
    try {
        global.location = { search: '?r3d=webgl' };
        assert.equal(R.WebGPU.resolvePreference(), 'webgl');
        global.location = { search: '?r3d=webgpu' };
        assert.equal(R.WebGPU.resolvePreference(), 'webgpu');
    } finally {
        global.location = prevLoc;
    }

    // Software fallback WebGPU adapter is cleanly rejected in favor of WebGL2
    const prevNav = global.navigator;
    try {
        Object.defineProperty(global, 'navigator', {
            configurable: true,
            value: {
                userAgent: 'Windows',
                gpu: { requestAdapter: async () => ({ isFallbackAdapter: true }) }
            }
        });
        const sw = await R.WebGPU.probeAdapter();
        assert.equal(sw, null);
        assert.match(R.WebGPU._fallbackReason, /software fallback/i);
    } finally {
        Object.defineProperty(global, 'navigator', { configurable: true, value: prevNav });
    }
});

test('WebGPU integration invariants across core runtime files', () => {
    const mainSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_main.js'), 'utf8');
    assert.match(mainSrc, /"js\/reactor_3d_webgpu\.js"/, 'reactor_main.js boots reactor_3d_webgpu.js');
    assert.match(mainSrc, /!forceWebGL && typeof navigator !== "undefined" && navigator\.gpu/, 'ReactorBackend skips --use-angle=gl relaunch when WebGPU is available');

    const coreSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_core.js'), 'utf8');
    assert.match(coreSrc, /backgroundAlpha: wantsWebGPUAlpha \? 0 : 1/, 'PixiJS allocates alpha buffer only when WebGPU direct compositing is eligible');
    assert.match(coreSrc, /let mode = isWebGPU \? "WebGPU"/, 'F2 FPS counter reports WebGPU mode when active');
    assert.match(coreSrc, /Graphics\.webgpuBackendName\s*=\s*function/, 'F2 FPS counter reports Dawn with the native backend (e.g., Dawn (Direct3D 12))');

    const mediaSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_media_surfaces.js'), 'utf8');
    assert.match(mediaSrc, /!gl \|\| typeof gl\.getError !== "function"/, 'watchVideoImport safely skips WebGL getError check on WebGPU GPUCanvasContext');

    const wgpuSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_webgpu.js'), 'utf8');
    assert.match(wgpuSrc, /this\._directOwner/, 'setDirectComposite tracks owner to prevent stale Spriteset teardown from blanking new maps');
    assert.match(wgpuSrc, /for \(const vid of st\.videos\)/, 'prepareScene drives VideoTexture.update() explicitly on WebGPU');
    assert.match(wgpuSrc, /this\._lvlBoxes\[i\]\.set\(bx\[i \* 4\], bx\[i \* 4 \+ 1\], bx\[i \* 4 \+ 2\], bx\[i \* 4 \+ 3\]\)/, 'WebGPU SceneNodes.sync unpacks flat Float32Array rrLvlBox and rrLvlBand coordinates for multi-level openings in Game and Editor');
    assert.match(wgpuSrc, /const isFastDynNode = \(m, origM(?:, isDynH)?\) => !!\(m && \(m\.__rrIsSky/, 'WebGPU prepareScene re-registers adopted level and neighbor Sky/Water/Effect/Blend materials into st.dynamic and GroundSlope/PieceAtlas into st.worldDynamic');
    assert.match(wgpuSrc, /this\.folFade = gUni\(new T\.Vector4\(26\.0, 72\.0, 1\.0, 0\.08\)\);/, 'WebGPU foliage vertex shader syncs world-space blade fade and rank thinning to FOLIAGE_LOD');
    assert.match(wgpuSrc, /this\.encodeSRGB = gUni\(1\.0\);/, 'WebGPU SceneNodes provides direct-to-swapchain sRGB toggle');
    assert.match(wgpuSrc, /renderer\.outputColorSpace = root\.THREE\.LinearSRGBColorSpace/, 'WebGPU sets outputColorSpace to LinearSRGBColorSpace so needsFrameBufferTarget is false (zero extra 1080p blit pass)');
    assert.match(wgpuSrc, /this\._bushColorNode = Fn\(/, 'WebGPU shares singleton bush position and color nodes across all maps');
    assert.match(wgpuSrc, /_attachFastObserver\(mat\)/, 'WebGPU enables NodeMaterialObserver static-refresh fast path (obs.hasNode = false + __rrDynVer tracking) on shared materials');
    assert.match(wgpuSrc, /obj\.static = true;/, 'WebGPU marks static world chunks, batches, foliage, bushes, and StillInstances obj.static = true to bypass per-frame NodeMaterialObserver.equals() overhead');
    assert.match(wgpuSrc, /st\.worldDynamic\.add\(origM\)/, 'WebGPU separates static world GroundSlope/PieceAtlas dynamic syncs from per-frame dynamic effects/videos');
    assert.match(wgpuSrc, /const dirtyGroups = this\._dirtyGroupsScratch \|\| \(this\._dirtyGroupsScratch = \[\]\);/, 'WebGPU prepareScene tracks per-group child counts with zero-alloc scratch array to scan only changed groups on live streaming frames');
    assert.match(wgpuSrc, /if \(obj\.name !== "still-crowd"\) this\.enqueueGeom\(st, obj\.geometry, obj\);/, 'WebGPU warmup skips pre-uploading mutable StillCrowd geometries before append');
    assert.match(wgpuSrc, /Clear grass blades over multi-level openings/, 'WebGPU foliage vertex shader clears grass blades over ladder and hatch openings');
    assert.match(wgpuSrc, /this\._lvlCutFn\s*=/, 'WebGPU TSL materials support multi-level opening ground/ceiling cutouts');
    assert.match(wgpuSrc, /__rrEffectQuadUniforms/, 'WebGPU TSL materials implement screen-space Effekseer 3D depth quads (Editor + Game)');
    assert.match(wgpuSrc, /this\._shineFn\s*=/, 'WebGPU TSL materials implement PBR metallic reflections and sun specular highlights');
    assert.match(wgpuSrc, /__rrWaterUniforms/, 'WebGPU TSL materials implement smooth depth-graded reflective water shader');
    assert.match(wgpuSrc, /mapOf\(src\)/, 'WebGPU material cache normalizes untextured maps to null to prevent periodic shader recompilations');
    assert.match(wgpuSrc, /this\.waterBox\s*=\s*(?:TSL\.uniformArray|gArr)\(/, 'WebGPU underwater fog clips rays against bounded waterBox[4] footprints');
    assert.match(wgpuSrc, /shineSurfaceMap\.isDataArrayTexture/, 'WebGPU shine shader handles LayeredParts DataArrayTexture rrSurfaceMap via .depth()');
    assert.match(wgpuSrc, /layers\.glow && layers\.table\.image/, 'WebGPU LayeredParts emissive masks rowE glow with rowF glow-sheet texture');
    assert.match(wgpuSrc, /__rrOpeningUniforms/, 'WebGPU supports live tunnel/portal opening views via TSL viewportUV');
    assert.match(wgpuSrc, /__rrFxStreakUniforms/, 'WebGPU renders instanced vehicle gun bolts and explosion puffs');
    assert.match(wgpuSrc, /object\.userData\.rrSkyDome/, 'WebGPU recognizes rrSkyDome so updateSky() tints dark/night skies live');
    assert.match(wgpuSrc, /_archetypes:\s*new Map\(\)/, 'WebGPU shares singleton MaterialReferenceNode colorNodes across standard materials');
    assert.match(wgpuSrc, /Warmup:\s*\{/, 'WebGPU pre-compiles off-frustum pipelines asynchronously via compileAsync priority queue');
    assert.match(wgpuSrc, /archFace\s*=\s*hasNorm\.select\(smoothstep/, 'WebGPU attenuates point/spot lights behind opaque floor and wall normals without darkening normal-less bushes');
    assert.match(wgpuSrc, /this\.roomBounds\s*=/, 'WebGPU clips indoor volumetric light haze against box-room floor/wall bounds');
    assert.match(wgpuSrc, /TSL\.renderGroup/, 'WebGPU SceneNodes uses shared renderGroup to eliminate per-object global uniform uploads');
    assert.match(wgpuSrc, /_layeredArchetypes:\s*new Map\(\)/, 'WebGPU shares LayeredParts and StillParts-look archetypes across characters and vehicles');
    assert.match(wgpuSrc, /_groundArchetypes:\s*new Map\(\)/, 'WebGPU shares groundSlope terrain archetypes across all map and neighbor ground chunks');
    assert.match(wgpuSrc, /_pieceAtlasArchetypes:\s*new Map\(\)/, 'WebGPU shares PieceAtlas archetypes with live rrPieceMaps texture-array swapping');
    assert.match(wgpuSrc, /_foliagePosNode:\s*null/, 'WebGPU shares singleton foliage position and color nodes across grass chunks');
    assert.match(wgpuSrc, /hasActiveLvlCuts\(\)/, 'WebGPU omits Discard() from single-level opaque shaders to preserve Hardware Early-Z');
    assert.match(wgpuSrc, /R\.LayeredParts\.WARM\s*=\s*false/, 'WebGPU disables WebGL2 offscreen LayeredParts.warm() stalls');
    assert.match(wgpuSrc, /R\.InstanceCull\.hide\(scene, cam\)/, 'WebGPU sun shadow pass frustum-culls skinned characters against the shadow camera');
    assert.match(wgpuSrc, /EnvProbe:\s*\{/, 'WebGPU captures real-world CubeRenderTarget environment reflections via dual-target GPU blit');
    assert.match(wgpuSrc, /TSL\.cubeTexture\(/, 'WebGPU water and metallic shine sample live CubeRenderTarget environment probe');
    assert.match(wgpuSrc, /mat\.__rrGroundSlope\s*=\s*groundSlope/, 'WebGPU ground archetypes live-sync shift/place frames across neighbor border crossings');
    assert.match(wgpuSrc, /warmArrival\(renderer, scene, camera/, 'WebGPU time-slices texture, geometry buffer, and async pipeline warmup behind transition fades');

    const efxSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_effects.js'), 'utf8');
    assert.match(efxSrc, /Math\.ceil\(drawW \/ bucket\) \* bucket/, 'EffekseerScene uses grow-only bucketed scratch canvas (64px weak WebGPU, 256px otherwise) + uvScale to eliminate per-frame GPU texture churn');

    assert.match(coreSrc, /const skipUnchangedPixi = isDirectWgpu &&/, 'Direct WebGPU skips redundant 1080p PixiJS clears on draw-only intermediate frames and idle 2D HUD ticks');

    assert.match(wgpuSrc, /PlanarMirror:\s*\{/, 'WebGPU supports lazy dual-target planar mirror reflections (e.g. Mirror Room)');
    assert.match(wgpuSrc, /if \(inLoading\(\)\) \{[\s\S]{0,600}renderer\.initTexture\(array\);[\s\S]{0,200}array\.image\.data = null;/, 'WebGPU LayeredParts.sendLayers uploads full arrays behind dark loading screens and frees CPU array data');
    assert.match(wgpuSrc, /dev\.queue\.writeTexture\(/, 'WebGPU LayeredParts.sendLayers streams multi-layer DataArrayTexture slices directly via queue.writeTexture and generates mipmaps once');
    assert.match(wgpuSrc, /_globalWarmedPipes:\s*new Set\(\)/, 'WebGPU Warmup deduplicates compiled GPURenderPipelines globally across all maps and battles');
    assert.match(wgpuSrc, /Loop\(\{ start: int\(0\), end: int\(sn\.GRID_ROWS \|\| 4\), name: "row", type: "int", condition: "<" \}, \(\{ row \}\)/, 'WebGPU clustered LightGrid uses a flat 4x4 loop (up to 16 lights/cell) with early sentinel Break and single evalLocalLight call site');
    assert.match(wgpuSrc, /this\.lightGridActive\.value = this\._gridOverflow \? 0\.0 : 1\.0;/, 'WebGPU LightGrid falls back automatically on cell overflow so no light is ever dropped with rectangular grid-edge artifacts');
    assert.match(wgpuSrc, /const matDirty = !!scene\.__rrMatDirty;/, 'WebGPU prepareScene detects late material.map video/texture bindings on the next frame');
    assert.match(wgpuSrc, /If\(coatVec\.x\.greaterThan\(float\(0\.001\)\)/, 'WebGPU PBR shine skips redundant clearcoat cubemap fetch when coat factor is 0');
    assert.match(wgpuSrc, /const lightCap =[\s\S]*?weakGpu \? Math\.min\(this\.MAX_LIGHTS, 32\) : this\.MAX_LIGHTS/, 'WebGPU distance-sorts and tier-caps dynamic lights up to 64 lights for huge cities');
    assert.match(wgpuSrc, /this\.lightGridTex = gridTex;/, 'WebGPU builds 32x32 XZ clustered LightGrid DataTexture for O(1) fragment lighting in multi-light rooms and cities');
    assert.match(wgpuSrc, /if \(localCount > 4 && this\.lightGridTex\)/, 'WebGPU activates clustered LightGrid automatically when >4 local lights are present');
    assert.match(wgpuSrc, /if \(tex\.isDataArrayTexture && \(tex\.image\.depth \|\| 1\) > 1/, 'WebGPU live warmup skips synchronous initTexture on giant multi-layer DataArrayTextures');
    assert.match(wgpuSrc, /const linRgb = sn\.encodeSRGB\.greaterThan\(float\(0\.5\)\)\.select\(baseH, pow\(baseH, vec3\(2\.2\)\)\);/, 'WebGPU volumetric light haze outputs display-space soft glow directly when encodeSRGB is active and cancels gamma on linear RTs');
    assert.match(wgpuSrc, /if \(R\.isWeakGpu && R\.isWeakGpu\(\)\) \{\s*this\._size = 1024; this\._span = 112;/, 'WebGPU scales split static/dynamic shadow map resolutions cleanly on weak GPUs');
    assert.match(wgpuSrc, /const t = \(ed\.view && ed\.view\.target\) \|\| ed\.target;/, 'WebGPU Shadows focuses on mapEditor3D.view.target in the 3D Editor');
    assert.match(wgpuSrc, /edDist > 75 \? 240 : 144/, 'WebGPU Shadows uses wide 2-tier Editor shadow frustum hysteresis so smooth zooming avoids per-notch shadow re-bakes');
    assert.match(wgpuSrc, /const fwdLead = \(!inEditor && altTier > 0\) \? \(effSpan \* 0\.14\) : 0;\s*const targetX = fx \+ fwdX \* fwdLead;\s*const targetZ = fz \+ fwdZ \* fwdLead;/, 'WebGPU Shadows centers in-game 360-degree static frustum around player on foot and expands cleanly with altitude in flight');
    assert.match(wgpuSrc, /if \(pud\.reactorRidden \|\| pud\.reactorPlayer \|\| pud\.reactorShadowCaster === "dynamic"\) return true;/, 'WebGPU Shadows routes ridden/moving rigid vehicles into the per-frame dynamic shadow map');
    assert.match(wgpuSrc, /renderer\.__rrBundlesFlushHooked/, 'WebGPU flushes opaque GPURenderBundles before non-bundled opaques and transparents (tunnel openings, portals, haze)');
    assert.match(wgpuSrc, /if \(name === ""\) return !!\(grp && grp\.userData && grp\.userData\.rrBelowGroup\);/, 'WebGPU Bundles never bundles arbitrary unnamed editor UI groups (eventGroup/grid/hover/plot)');
    assert.match(wgpuSrc, /else if \(object\.isMesh && !object\.__rrPipeTimedOut && !object\.__rrNoWaitPipe[\s\S]*?(?:!WGPU\.isEditor\(\)|!isEdRO)/, 'WebGPU renderObject live safety net never gates Line/LineSegments shaft outlines, timed-out/speech meshes, or 3D Editor overlays');
    assert.match(wgpuSrc, /this\.fogLinearColor = gUni\(/, 'WebGPU SceneNodes provides universal outdoor horizon distance fog and explicit linear THREE.Fog uniforms');
    assert.match(wgpuSrc, /_sampleSkyHorizon\(skyMesh\)/, 'WebGPU SceneNodes samples sky dome horizon band color automatically for outdoor distance fog');
    assert.match(wgpuSrc, /dm\.isShadowPassMaterial = true;/, 'WebGPU shadow pass uses authentic Three.js r188 ShadowPassMaterial (depth-only, zero colorNode read-write hazard)');
    assert.match(wgpuSrc, /_dynTarget:\s*null/, 'WebGPU splits sun shadows into cached wide forward-biased static depth (0 ms/frame steady-state) + crisp dynamic character depth');
    assert.match(wgpuSrc, /mat\.vertexColors = false;\s*mat\.__rrVertexColors = !!src\.vertexColors;\s*mat\.opacityNode = this\._oneFloat/, 'WebGPU upgraded NodeMaterials disable built-in setupDiffuseColor vertexColor/opacity double-multiplication');
    assert.match(wgpuSrc, /const hasNorm = nLen2\.greaterThan\(float\(1e-6\)\);/, 'WebGPU lighting handles normal-less meshes (e.g. bushes) without normalize(0) NaN or back-face darkening');
    assert.match(wgpuSrc, /this\._skyVertexNode = Fn\(\(\) => \{[\s\S]{0,260}0\.99999/, 'WebGPU sky dome projects to infinite far-plane depth so 160-tile sky sphere never clips distant skyscrapers or terrain');
    assert.match(wgpuSrc, /this\._skyColorNode = Fn\(\(\) =>/, 'WebGPU shares singleton sky dome colorNode across all maps');
    assert.match(wgpuSrc, /if \(!mat\.__rrIsSky && src\.color && mat\.color\) mat\.color\.copy\(src\.color\);/, 'WebGPU syncDynamicProps preserves updateSky() live daylight tint on sky domes');
    assert.match(wgpuSrc, /this\._waterArchetypes \|\| \(this\._waterArchetypes = new Map\(\)\)/, 'WebGPU shares water TSL archetypes via materialReference across all lakes and rivers');
    assert.match(wgpuSrc, /this\._white1x1 = w;/, 'WebGPU uses 1x1 white fallback texture so untextured and textured meshes share the same ubershader pipeline');
    assert.match(wgpuSrc, /this\._dummyArr1x1 = da;/, 'WebGPU pads unused LayeredParts slots with 1x1x1 DataArrayTexture so all NPC outfits collapse into minimal ubershaders');
    assert.match(wgpuSrc, /const gGroups = hasSplatG \? Math\.ceil\(gCount \/ 4\) : 0;/, 'WebGPU GroundSlope buckets terrain shaders by 4-layer splat groups instead of per-count forks');
    assert.match(wgpuSrc, /if \(\(obj\.layers\.mask & 1\) === 0\) return;/, 'WebGPU Warmup.enqueue skips layer-disabled meshes (light-bodies replaced by LightHaze, pooled originals)');
    assert.match(wgpuSrc, /const lv = R\.levelsOf\(root\.\$dataMap\);/, 'WebGPU hasActiveLvlCuts detects multi-level maps upfront at Frame 0 so Levels.update never triggers mid-game shader recompilation');
    assert.match(wgpuSrc, /stFast\.effectQuads/, 'WebGPU prepareFrame keeps Effekseer quad UV/rect uniforms frame-locked on intermediate 144Hz refreshes');
    const fxSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_effects.js'), 'utf8');
    assert.match(fxSrc, /if \(!floor && camera\.coordinateSystem === 2001\)/, 'EffekseerScene converts WebGPU [0, 1] projectionMatrix to WebGL1 [-1, +1] NDC Z before drawing');
    assert.match(wgpuSrc, /for \(let p = obj; p; p = p\.parent\) if \(!p\.visible\) return;/, 'WebGPU Warmup.enqueue skips hidden ghost/batched/feeder meshes');
    assert.match(wgpuSrc, /if \(!unseen && !hasUrgent\)\s*\{\s*if \(this\._inFlight > 0\) return;/, 'WebGPU paces non-urgent live compileAsync while allowing gated streaming meshes to pre-warm off-thread immediately');
    assert.match(wgpuSrc, /this\._envRenderFn = \(object, scene, cam/, 'WebGPU EnvProbe restricts 128px cube captures to sky dome / indoor room shell to avoid rgba8unorm terrain/building shader compiles');
    assert.match(wgpuSrc, /if \(R\.isWeakGpu && R\.isWeakGpu\(\)\) this\._shadowFn = this\._shadowFnFast;/, 'WebGPU uses 1-tap fast shadow sampling automatically on weak GPUs');
    assert.match(wgpuSrc, /R\.SkeletonUpdates\.still\(drawSh\)/, 'WebGPU shadow pass wraps render in SkeletonUpdates.still() to avoid duplicate bone matrix scans');
    assert.match(wgpuSrc, /groundSlope\.cliff\.isTexture && !groundSlope\.noCliff/, 'WebGPU ground archetypes strip cliff texture bindings and triplanar math on flat chunks');
    assert.match(wgpuSrc, /const wnReady = float\(0\.0\)\.toVar\(\)/, 'WebGPU terrain splat computes edge noise lazily only on border pixels (0.004 < wVal < 0.996)');
    assert.match(wgpuSrc, /mat\._rrCoatVec = new T\.Vector2\(shineSpec && shineSpec\.coat \? shineSpec\.coat\.factor : 0/, 'WebGPU standard archetypes fold clearcoat into hasShine to cut shader pipeline permutations');
    assert.match(wgpuSrc, /const maxInFlight = unseen \? \(weakWarm \? 8 : 16\) : 4;[\s\S]{0,600}const maxBatch = unseen \? Math\.min\(most \|\| 4, maxInFlight - this\._inFlight\) : 1;/, 'WebGPU dark arrival paces compileAsync batches (8 weak / 16 full concurrently off-thread) while live frames cap to 1 to prevent stacking stalls');
    assert.match(wgpuSrc, /If\(lvlCutFnG\(positionWorld, normalWorld, mLvlClip\)\.greaterThan\(float\(0\.5\)\), \(\) => \{ Discard\(\); \}\);/, 'WebGPU GroundSlope wires _lvlCutFn return value into If(...).greaterThan(0.5) so TSL never dead-code-eliminates multi-level openings');
    assert.match(wgpuSrc, /renderer\._getShadowNodes = function\(material\)/, 'WebGPU bypasses Three.js _getShadowNodes during depth-only sun/spot shadow passes so cloth _clothPosNode never triggers TSL TextureNode errors');
    assert.match(wgpuSrc, /cur\.map !== this\._white1x1/, 'WebGPU prepareScene never writes the 1x1 white fallback texture back onto orig.map (preventing cache-miss NodeMaterial rebuilds)');
    assert.match(wgpuSrc, /object\.__rrStreamGate && !object\.__rrStreamRevealed/, 'WebGPU time-slices post-arrival streaming sub-world mesh reveals after off-thread ImageBitmap decode finishes');
    assert.match(wgpuSrc, /const morphId = morphCount > 0 && morphPos\[0\] \? \(morphPos\[0\]\.id \+ ":" \+ morphCount\) : "0";/, 'WebGPU Warmup.pipeKeyOf keys distinct morphed character geometries so all party blendshape pipelines compile behind the fade');
    assert.match(wgpuSrc, /predecodeImage\(img, singleUse, blob\)/, 'WebGPU pre-decodes HTMLImageElement/Blob textures off-thread via createImageBitmap to eliminate 40-105 ms main-thread PNG decode stalls');
    assert.match(wgpuSrc, /depthOrArrayLayers: img\.depth/, 'WebGPU uploads multi-layer !flipY DataArrayTextures in a single queue.writeTexture call instead of looping depth times');
    assert.match(wgpuSrc, /if \(!\(tex && tex\.__rrUnbundled\) && !sharedAlive\)/, 'WebGPU skips invalidating static/character RenderBundles when unbundled Effekseer or shared-pool textures are disposed');
    const mSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_models.js'), 'utf8');
    assert.match(mSrc, /Reactor3D\._ensureHolderSkeletons = function/, 'syncCharacterModels always populates holder.skeletons so __rrAnimSeq increments and actors never freeze in running pose when stopping');
    assert.match(wgpuSrc, /const seq = \(sk && sk\.__rrAnimSeq !== undefined\) \? \(sk\.__rrAnimSeq \| 0\) : gFrame;/, 'WebGPU __rrCharBundle falls back to gFrame when a skeleton lacks __rrAnimSeq so rigged characters never freeze');
    assert.match(wgpuSrc, /isStaticWorldObj\(/, 'WebGPU prepareScene only marks genuinely immutable static world geometry obj.static = true, never dynamic character-models/vehicles/animated props');
    assert.match(wgpuSrc, /if \(!ok \|\| \(skels\.length === 0 && !isStaticRigid\) \|\| visCount < 1\) continue;/, 'WebGPU _applyCharBundles strictly bundles skinned characters or provably stationary non-animated rigid props so MonitorArm and vehicles never freeze');
    assert.match(wgpuSrc, /this\._depthMat = makeDepthMat\(T\.BackSide, "RRSunShadowMaterial"\)/, 'WebGPU shadow depth material uses THREE.BackSide (matching WebGL2) to prevent front-face self-shadow acne squares on curved character heads');
    assert.match(wgpuSrc, /this\._depthMatDouble = makeDepthMat\(T\.DoubleSide, "RRSunShadowMaterialDouble"\)/, 'WebGPU keeps a DoubleSide depth material for thin static planes while skinned characters cast BackSide');
    assert.match(wgpuSrc, /_updateSpotShadows\(renderer, scene, camera, staticOnly, isInterRefresh, fpAnyMoved\)/, 'WebGPU renders local spotlight shadows (2x2 atlas) for moving monitor arms, torches, and headlights');
    assert.match(wgpuSrc, /const spotDepthTex = WGPU\.Shadows\.spotDepthTexture\(\);/, 'WebGPU evalLocalLight samples the 2x2 spotlight shadow atlas with hardware PCF');
    assert.match(mSrc, /if \(isPlayer\) return true;/, 'Player idle animation and cloth stay at full 60Hz logic + 144Hz FramePacing SLERP without 15/30Hz choppiness');
    assert.doesNotMatch(mSrc, /if \(steps < 4\) \{ this\._reapplyAll\(sim\); return; \}/, 'ClothChains relies on built-in chain._settled fast-sleep instead of throttling stationary cloth to 15Hz slow-motion');
    assert.match(wgpuSrc, /const mainBatching = !!\(R\.DrawBatches && typeof R\.DrawBatches\.hasMore === "function" && R\.DrawBatches\.hasMore\(scene\)\);/, 'WebGPU DrawBatches streaming scopes hasMore(scene) so neighbor/level streaming never unbundles the main scene');
    assert.match(wgpuSrc, /LightHaze:\s*\{/, 'WebGPU instances volumetric point/spot light haze bodies into 1-2 hardware-instanced draw calls');
    assert.match(wgpuSrc, /cInst\.name = "wgpu-light-cores";/, 'WebGPU instances additive light-core sprites into 1 hardware-instanced billboard draw call');
    assert.match(wgpuSrc, /const poseSig = me/, 'WebGPU fast observer tracks full 3D rigid transform signature so all non-skinned rigid meshes run with obj.static = true');
    assert.match(wgpuSrc, /if \(obj\.receiveShadow\) obj\.receiveShadow = false;/, 'WebGPU normalizes unused receiveShadow and tangent attributes to prevent NodeBuilder cache splitting');
    assert.match(wgpuSrc, /renderer\.__rrRoHooked = true;/, 'WebGPU renderObject safety net upgrades late-attached raw materials before WebGPURenderer can compile wasted legacy pipelines');
    assert.match(wgpuSrc, /this\._hasSceneMirrors\(scene, camera\)/, 'WebGPU pre-warms rgba8unorm RT archetypes only when planar mirrors are present');
    assert.match(wgpuSrc, /this\.prewarmShadows\(renderer\)/, 'WebGPU pre-warms shadow-depth pipelines in parallel with arrival screen pipelines');
    assert.match(wgpuSrc, /if \(obj\.isSkinnedMesh\) obj\.renderOrder = -3\.1;/, 'WebGPU orders opaque foreground characters and props ahead of terrain (-2) and foliage (-1) for Hardware Early-Z');
    assert.match(wgpuSrc, /if \(!gAttrs \|\| !gAttrs\.position \|\| !gAttrs\.position\.count\) return;/, 'WebGPU warmup skips empty or position-less geometries');
    const dispSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_core_display.js'), 'utf8');
    assert.match(dispSrc, /Skip marking hidden 2D tilemap layers dirty on 3D maps/, '3D maps skip invisible 2D tilemap animation repaints');
    assert.match(coreSrc, /if \(skipUnchangedPixi\) \{\s*for \(const hook of this\._reactorBeforeRender\)/, 'Direct WebGPU runs before-render hooks even when skipping unchanged intermediate PixiJS clears');
    const bpSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_presentation.js'), 'utf8');
    assert.match(bpSrc, /room\.view\.isWebGPU\?\.\(\)\)\{\s*if\(ss\._blackScreen\)ss\._blackScreen\.visible=false;/, 'Classic Battle hides _blackScreen, claims GUEST_SLOT direct compositing, and warms pipelines behind battle fade on WebGPU');
    const brSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    assert.match(brSrc, /useOverlayEffects\(\)/, 'BattleRoomView renders Reactor Core and battle skill Effekseer animations via Graphics.effekseer overlay on WebGPU');
    assert.match(brSrc, /if\(plane\.__rrOrigMat\)plane\.__rrOrigMat\.map=media\.texture;.*this\.scene\.__rrMatDirty=true/, 'BattleRoomView mirrors late-bound video textures onto __rrOrigMat and flags scene.__rrMatDirty');

    const worldSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_world.js'), 'utf8');
    assert.match(worldSrc, /mat\.userData\.rrPieceAtlasUniforms\s*=\s*u/, 'PieceAtlas exposes rrPieceMaps and UV/triplanar uniforms for WebGPU');
    assert.match(worldSrc, /!m\.isMeshBasicMaterial && !m\.isMeshBasicNodeMaterial/, 'PieceAtlas accepts WebGPU MeshBasicNodeMaterial');
    assert.match(worldSrc, /ripples\.group\.name = "water-ripples"/, 'Water ripples mount on dynamic modelsGroup rather than invalidating static piecesGroup');
    assert.match(worldSrc, /const td = b && typeof b\.get === "function" \? b\.get\(texture\) : null;\s*if \(td && td\.texture\)/, 'groundLayers detects existing WebGPU GPUTextures so addLayerUpdate uploads only the newly packed layer');
    assert.match(worldSrc, /_markWebGpuGroupDirty\(parent\)/, 'DrawBatches.build/drop marks the root-level scene child __rrGroupDirty so WebGPU discovers depth-3+ level/neighbor batches immediately');
    assert.match(worldSrc, /const needAlbedo = lp\.albedoCount !== lp\.list\.length;/, 'DrawBatches.flushScene never defers initial LayeredPieces albedo sync onto the 1x1 white placeholder');
    assert.match(worldSrc, /if \(size >= 10\) \{ waiting = true; break; \}/, 'Arrival stage 5 prioritizes party, landmarks, and nearby models (<=56 tiles) while streaming distant small NPCs smoothly on proximity');
    assert.match(worldSrc, /if \(job\.stage === 0\) \{\s*[\s\S]*?this\.pacing = true;/, 'Arrival sets pacing = true at Stage 0 so near-player models load at full parallel speed while distant NPCs defer');
    assert.match(worldSrc, /hasMore\(threeScene\)\s*\{/, 'DrawBatches exposes hasMore(threeScene) so on-demand renderers and scoped WebGPU bundles check pending batch/texture work');
    assert.match(worldSrc, /_getCacheWorker\(\)/, 'LayeredPieces uses an OffscreenCanvas Web Worker to decode and readback atlas pixels off the main thread');
    const sprSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_sprites.js'), 'utf8');
    assert.match(sprSrc, /if \(isWebGPU && job\.wgpuPreDone\) \{[\s\S]*?if \(warmup\) warmup\.unseenUntil = 0;\s*return true;\s*\}/, 'WebGPU clears ShaderWarmup.unseenUntil immediately when arrival warmup completes so FrameBudget activates on frame 1');
    assert.match(sprSrc, /SceneManager\._elapsedTime = 0;\s*SceneManager\._smoothDeltaTime = 1;/, 'Arrival completion resets SceneManager catch-up accumulator so frame 1 never runs 4x catch-up ticks');

    assert.match(wgpuSrc, /const explicitDirty = !!ch\.__rrGroupDirty;/, 'WebGPU prepareScene immediately rescans groups flagged __rrGroupDirty without waiting for periodic deep scans');
    assert.match(wgpuSrc, /csig \+= hc \* 997 \+ h\.children\[0\]\.id \* 17 \+ h\.children\[hc - 1\]\.id \* 37;/, 'WebGPU prepareScene tracks per-holder deep child ID signatures so same-count swaps are discovered without re-traversing all 1,600+ meshes');

    const r3dSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    assert.match(worldSrc, /REGION_FOLIAGE:\s*48/, 'DrawBatches caps instanced foliage batch regions at 48x48 to balance low draw calls with sharp distance-rank culling');
    assert.match(worldSrc, /MAX_LAYERS:\s*64/, 'LayeredPieces packs up to 64 distinct piece materials per atlas matching WebGPU UBO capacity');
    assert.match(worldSrc, /isColorGlass\(mesh\)/, 'DrawBatches merges untextured transparent tinted glass windows into one RGBA vertex-colored super-batch per region');
    assert.match(worldSrc, /if \(job\.models && !job\.modelsStarted\)/, 'Arrival kicks off async GLB model fetches at Stage 0 in parallel with terrain and piece laying');
    assert.match(r3dSrc, /FULL_INST_FLOOR:\s*6\.0/, 'GeometryDetail.updatePersistent measures nearest-instance depth and applies smooth LODs to pooled rigid StillInstances');
    assert.match(r3dSrc, /_popHighestPriority\(\)/, 'GeometryDetail schedules LOD simplification across a parallel multi-worker pool prioritized by instanced triangle impact');
    const surrSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_surround.js'), 'utf8');
    assert.match(surrSrc, /N\.parseJsonPairAsync = function/, 'Neighbors offloads multi-MB map and sidecar JSON.parse to a background Web Worker');
    assert.match(r3dSrc, /FULL_FOLIAGE_PROP_FLOOR:\s*2\.5/, 'GeometryDetail applies gentle seam-preserving LOD floor to dense rigid cutout foliage props on full GPUs');
    assert.match(r3dSrc, /const distBoost = objDepth >= 18 \? Math\.min\(2\.8, objDepth \/ 18\) : 1;/, 'GeometryDetail scales distant opaque instanced LOD budget smoothly with depth across weak and full GPUs');
    assert.match(r3dSrc, /Reactor3D\.renderScene\(this\._renderer, scene, camera\)/, 'WebGPU viewport renders through Reactor3D.renderScene for frustum culling');
    assert.match(r3dSrc, /level\.geometry\.attributes = \{\};/, 'GeometryDetail.release detaches shared vertex attributes before disposing so WebGPU Geometries.onDispose keeps source vertex buffers intact');
    assert.match(r3dSrc, /g\.userData\.rrLodLevel = true;/, 'GeometryDetail.lay tags shared LOD geometries so releaseModelInstance never strips or disposes them');
    assert.match(r3dSrc, /detail\.updatePersistent\(scene, camera, height\)/, 'WebGPU runs persistent hysteresis GPU LOD (GeometryDetail.updatePersistent) with zero per-frame bindGroup churn');
    assert.match(r3dSrc, /if \(!camera \|\| !camera\.isPerspectiveCamera\) return;/, 'attachGroundChunkLod skips swapping geo.index during orthographic shadow passes');
    assert.match(r3dSrc, /const chunk = this\._deferGroundChunks \? Math\.min\(baseChunk, 32\) : baseChunk;/, 'Deferred neighbor ground chunks slice to 32x32 to keep live streaming slices under ~1.5 ms');
    assert.match(r3dSrc, /const ox = me \? me\[12\] : 0/, 'attachGroundChunkLod measures world-space chunk distance including neighbor matrixWorld offset');
    assert.match(r3dSrc, /Watertight perimeter fan/, 'chunked ground LOD stitches perimeter edges to 1-tile resolution to prevent T-junction sky cutouts');

    const folSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_foliage.js'), 'utf8');
    assert.match(folSrc, /const liveNeighbor = !!\(this\._rrBody && !\(R\.ShaderWarmup/, 'addFoliage queues all chunks on live neighbor bodies instead of synchronously building 10-25 chunks in one frame');

    const surroundSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_surround.js'), 'utf8');
    assert.match(surroundSrc, /mesh\.updateMatrixWorld\(true\);\s*mesh\.matrixAutoUpdate = false;/, 'addSurround updates world matrix before locking matrixAutoUpdate for neighbor maps');
    assert.match(surroundSrc, /if \(mat\._rrLvlClip\) mat\._rrLvlClip\.set\(/, 'Levels.applyClip pushes directly to WebGPU _rrLvlClip instead of polling every frame');
    assert.match(surroundSrc, /if \(!N\._dark && R\.FrameBudget\) R\.FrameBudget\.spend\("neighbors", elapsed\);/, 'Neighbors.addBody accounts build time against FrameBudget so background tasks yield on neighbor-creation frames');
    assert.match(surroundSrc, /if \(!isWebGPU && R\.GeometryDetail\) portalLods = R\.GeometryDetail\.begin/, 'Openings.prepareViews skips WebGL-only GeometryDetail.begin/end thrashing on WebGPU');
    assert.match(surroundSrc, /O\.PLAIN_VIEW_REACH = 160;/, 'Openings extends plain tunnel/doorway view reach to 160 tiles');
    assert.match(surroundSrc, /end\.plain && body\.scene && body\.scene\._scene/, 'Openings renders live 3D plain tunnel views as soon as the target scene exists');
    assert.match(surroundSrc, /if \(limit > 1 && targetsReady && sameIds && !still\)/, 'Openings.prepareViews round-robins multi-portal renders (1 portal/frame) to prevent tripling scene render cost');
    assert.match(surroundSrc, /\(scene\._fadeOpacity \| 0\) >= 250/, 'Neighbors.dark only bursts while the screen is opaque black, never choking visible fade-ins');
    assert.match(surroundSrc, /body\.scene\._neighborAt = body\.at \|\| null;/, 'Neighbors.settle passes world-space _neighborAt offset so distant neighbor NPCs are never misread as nearby');

    assert.match(wgpuSrc, /if \(sceneChanged\) this\._staticSettled = !\(R\.DrawBatches && typeof R\.DrawBatches\.hasMore === "function" && R\.DrawBatches\.hasMore\(\)\);/, 'WGPU.Shadows marks static shadows settled on scene change once arrival DrawBatches finish so neighbor batches do not force re-bakes');

    const objMapSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_objects_map.js'), 'utf8');
    assert.match(objMapSrc, /const ev = this\.event\(\);\s*return ev && ev\.pages \? ev\.pages\[this\._pageIndex\] : undefined;/, 'Game_Event.page safely handles missing events on edited maps or resumed playtest checkpoints');

    const vehSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_vehicles.js'), 'utf8');
    assert.match(vehSrc, /const cross = rawCross && !rawCross\.opening \? rawCross : null;/, 'tunnel opening transitions reset convoy rider altitude instead of carrying previous map elevation');

    const uiSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_ui.js'), 'utf8');
    assert.match(uiSrc, /if \(!p \|\| p\._vehicleType !== "reactor" \|\| !p\._rrFree \|\| !d\) return null;/, 'Vehicle HUD supports both aircraft and freely driven ground vehicles (motorcycles, tanks, cars)');

    const spritesSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_sprites.js'), 'utf8');
    assert.match(spritesSrc, /directWebGPU/, 'Spriteset_Map supports zero-copy WebGPU direct compositing');
    assert.match(spritesSrc, /if \(this\._blackScreen\) this\._blackScreen\.visible = false;/, 'Spriteset_Map hides opaque _blackScreen under direct WebGPU compositing');

    const modelsSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_models.js'), 'utf8');
    assert.match(modelsSrc, /pool\.geometry\.setDrawRange\(0, pool\.indices\)/, 'StillCrowd uses native single-draw indexed range on WebGPU');
    assert.match(modelsSrc, /if \(m && m\.__rrSrcMat\) m = m\.__rrSrcMat;/, 'StillParts unwraps upgraded WebGPU NodeMaterials to their source material for merging and pooling');
    assert.match(modelsSrc, /if \(group\.colour && !unseen && !isWebGPU\)/, 'StillParts skips WebGL-only group.warming on WebGPU so StillCrowd pools vehicles immediately');
    assert.match(modelsSrc, /sub\.userData\.rrSharedGeo = true;/, 'carveModelParts tags cached carved sub-geometries so releaseModelInstance never strips or disposes them');
    assert.match(modelsSrc, /geometry\.__rrCarveCache/, 'carveModelParts caches carved BufferGeometries across identical vehicle instances for shared GPU buffers and hardware instancing');
    assert.match(modelsSrc, /if \(pool\.hasVehicle\) \{\s*if \(!staleVeh\)/, 'StillInstances validates parked-vehicle pools every tick with zero-allocation Map scan for instant dissolution on boarding');
    assert.match(modelsSrc, /const maxBuilds = unseen \? (?:8|64|Infinity) : (?:3|4|6);/, 'StillInstances paces pool builds smoothly without stalling either arrival or live play');
    assert.match(modelsSrc, /if \(c\.__rrCullHide && !f\) continue;/, 'modelsGroup skips updateMatrixWorld recursion on off-screen roots hidden by InstanceCull');
    assert.match(modelsSrc, /if \(pool\.sent \|\| \(Reactor3D\.isWebGPU && Reactor3D\.isWebGPU\(\)\)\)/, 'StillCrowd.append always flags WebGPU attribute/index updates so newly added vehicles never render invisible');
    assert.match(modelsSrc, /Recreate mesh on WebGPU so Three\.js r188 RenderObject gets fresh vertexBuffers/, 'StillCrowd.reserve recreates mesh cleanly on WebGPU when growing buffer capacity');
    assert.match(modelsSrc, /kept\.holder\.scene === this && this\._modelInstances\.get\(kept\.key\) === kept\.holder/, 'syncCharacterModels rejects stale _rrPropSkip holders from previous MapScenes so parked vehicles and props never turn invisible after battles/menus/transfers');
    assert.match(modelsSrc, /holder\._rrRemoved = true;\s*if \(holder\.character\)/, 'MapScene.clear marks all holders _rrRemoved and clears stale _rrPropSkip/_rrCrowd caches on their characters');
    assert.match(modelsSrc, /if \(pool\.parent\) \{ pool\.parent\.updateWorldMatrix\(true, false\); mesh\.matrixWorld\.copy\(pool\.parent\.matrixWorld\); \}/, 'StillCrowd.makeMesh keeps matrixWorldAutoUpdate enabled and initializes matrixWorld from pool.parent before frustum culling');
    assert.match(modelsSrc, /WGPU_START_VERTICES:\s*16384/, 'StillCrowd spatially buckets WebGPU pools by 64x64 cells with lean VRAM start size and hardware frustum culling');
    assert.match(modelsSrc, /async preloadPixels\(parts\)/, 'FarFigure offloads 128x128 texture downsampling to the LayeredParts worker off the main thread');
    assert.match(modelsSrc, /if \(want && !stand\.material\.__rrFarDrawn && !isWebGPU\)/, 'FarFigure activates immediately on WebGPU and fixes onAfterRender prototype check on WebGL2');
    assert.match(wgpuSrc, /const foot = attribute\("aBushFoot", "vec4"\);/, 'WebGPU shared bush shader anchors gentle wind sway to per-bush aBushFoot.xz/w instead of world elevation');
    assert.match(modelsSrc, /CELL_SIZE:\s*64/, 'StillInstances uses 64x64 pooling cells to balance low draw calls with accurate near-vs-far instanced LODs');
    assert.match(modelsSrc, /Reactor3D\.measureSkinnedMinY = function/, 'groundAnimatedTemplate uses zero-alloc Y-only strided measureSkinnedMinY instead of 12 full Box3 CPU skinning passes');
    assert.match(modelsSrc, /Reactor3D\.trickleMapModels = function/, '3D maps with Arrival use paced trickleMapModels instead of a 1.2s Promise.all preloadMapModels stampede');
    assert.match(modelsSrc, /if \(renderer && renderer\.isWebGPURenderer\)/, 'LayeredParts.sendLayers uses a clean single-upload WebGPU path without throwing on WebGL2 renderer.properties');
    assert.match(modelsSrc, /object\.matrixWorldAutoUpdate = !\(held && object\.parent && object\.parent\.__rrStill\) && !object\.__rrFullyPooled;/, 'Held stationary and fully-pooled models disable matrixWorldAutoUpdate to skip Three.js traversal');
    assert.match(modelsSrc, /let rigidList = group\._rrRigidList;/, 'InstanceCull hierarchically frustum-culls rigid multi-mesh model roots before Three.js scene traversal');
    assert.match(modelsSrc, /kept\.until = tick \+ baseSpan \+ \(\(kept\.seed \|\| 0\) % \d+\);/, 'Static prop wakeups are staggered by seed to prevent periodic updateMain CPU spikes');
    assert.match(modelsSrc, /if \(!renderer \|\| renderer\.isWebGPURenderer \|\| typeof THREE === "undefined"\) return;/, 'warmLoadedTemplates skips synchronous WebGL compile/initTexture stall on WebGPU');
    assert.match(modelsSrc, /cell\.name = "static-props:" \+ cellKey;/, 'StaticPropCells mounts settled rigid props and StillInstances pools into unified 64x64 static-props:cx,cz RenderBundle cells');
    assert.match(modelsSrc, /if \(!activelyMoving && !isParty\) holder\.skipIdleBlend = true;/, 'Stationary non-party NPCs skip FramePacing pose interpolation via skipIdleBlend while player and visible party keep 144Hz SLERP');
    assert.match(modelsSrc, /if \(holder\.matricesHeld && holder\.stillNow && holder\.sampled === false && shown/, 'holdModelMatrices fast-exits in O(1) for already-held stationary models');
    assert.match(modelsSrc, /chain\._settled = !colChanged && maxVelSq < 1e-9;/, 'ClothChains uses velocity-based chain._settled fast-sleep with cached local quaternion re-apply instead of 15Hz throttling');
    assert.match(modelsSrc, /const resizeSmall = \(width > 0 && height > 0 && width <= 256/, 'LayeredParts.pixels paces and downscales live createImageBitmap calls to eliminate main-thread decode spikes');

    assert.match(wgpuSrc, /const hasUv = \(!object \|\| !object\.isPoints\) && \(!geomAttrs \|\| !!geomAttrs\.uv\);/, 'WebGPU standard archetype gates map/UV sampling on hasUv to avoid AttributeNode uv warnings on untextured/Points geometries');
    assert.match(wgpuSrc, /_collectSharedBinds\(ro\)/, 'WebGPU fast observer and RenderBundle replay deduplicate SHARED uniform updates by exact NodeUniformsGroup binding identity (zero hash collisions across shaders/trees/foliage)');
    assert.match(wgpuSrc, /renderObject\.__rrObsData \|\| \(renderObject\.__rrObsData = this\.getRenderObjectData/, 'WebGPU fast observer caches RenderObjectData directly on renderObject to eliminate WeakMap.get overhead');
    assert.match(wgpuSrc, /Bundles:\s*\{\s*enabled:\s*true,\s*MAX_MESHES:\s*(?:128|256)/, 'WebGPU Bundles enables native GPURenderBundle replay across static ground, pieces, neighbors, levels, static-props, and characters');
    assert.match(wgpuSrc, /renderer\.__rrBundleHooked/, 'WebGPU renderer hooks _renderBundle for O(1) pure-static and stationary character bundle replay via backend.addBundle');
    assert.match(wgpuSrc, /renderer\.backend\.__rrUboDispHooked/, 'WebGPU backend tracks destroyed UniformBuffers so GPURenderBundles always invalidate before submit');
    assert.match(wgpuSrc, /renderer\.backend\.__rrTexDispHooked/, 'WebGPU backend tracks destroyed textures so GPURenderBundles always invalidate before submit');
    assert.match(wgpuSrc, /rd\.__rrIdxRef === idx && rd\.__rrIdxVer === idxVer/, 'WebGPU fast observer tracks geometry.index identity and version so in-place index swaps (GroundChunkLod, GeometryDetail, MapEditor3D) always upload new GPUBuffers before setIndexBuffer');
    assert.match(wgpuSrc, /configureRenderer\(renderer\)/, 'WebGPU shares unified configureRenderer(renderer) between playtest Viewport and 3D Map Editor');
    assert.match(wgpuSrc, /if \(gFrameS > 0 && this\._lastSyncFrame === gFrameS && this\._lastSyncScene === scene/, 'SceneNodes.sync fast-paths intermediate 144Hz refreshes');
    assert.match(wgpuSrc, /const isInterRefresh = !sceneChanged && !staticOnly && gFrameSh > 0 && this\._lastShadowLogicFrame === gFrameSh/, 'Shadows.update skips redundant dynamic shadow passes on stationary intermediate 144Hz refreshes while syncing when actors move');

    assert.match(surroundSrc, /const nMap = record && record\.map;\s*if \(nMap && nMap\.width > 0 && nMap\.height > 0\) group\.userData\.rrNeighborBounds/, 'Neighbors.attach stamps rrNeighborBounds safely using record.map without ReferenceError');
    assert.match(surroundSrc, /if \(!N\._dark && !\(scene\._pendingUnrelays && scene\._pendingUnrelays\.length\)\s*&& N\._settledFrame > 0/, 'Neighbors.update fast-skips stationary settled logic ticks');
    assert.match(surroundSrc, /scene\._rrOpeningsGroup = O\.group;/, 'Openings mounts custom-openings on root scene so belowGroup stays pure-static for RenderBundle replay');

    assert.match(r3dSrc, /this\._skyGroup\.name = "sky-dome";/, 'MapScene mounts sky dome in dedicated sky-dome group so static terrain groups bundle cleanly');
    assert.match(r3dSrc, /if \(this\._scene && this\._scene\._rrStaticPropCells\)/, 'MapScene.setPass toggles unified static-props cells alongside character-models');
    assert.match(r3dSrc, /if \(state\.valid && gFrameSk > 0 && state\.gFrame === gFrameSk && \(!fpSk \|\| !fpSk\._anyPoseMoved\)/, 'SkeletonUpdates skips unchanged intermediate 144Hz skeleton scans in O(1)');

    const winSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_windows.js'), 'utf8');
    assert.match(winSrc, /if \(this\._showCount <= 0 && this\.contentsOpacity <= 0 && !this\._opening && !this\._closing\) return;/, 'Window_MapName.update fast-exits once faded out');

    const battleSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    assert.match(battleSrc, /viewport\.isWebGPU\?\.\(\)/, 'BattleRoomView shares the WebGPU viewport directly');

    // Editor System 2, ProjectManager, PlaytestManager, OptionsManager, and MapEditor3D WebGPU integration
    const sys2Src = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'database', 'DatabaseSystem2Editor.js'), 'utf8');
    assert.match(sys2Src, /field:\s*'renderer3d'/, 'Database > System 2 exposes 3D Renderer setting');
    assert.match(sys2Src, /value:\s*adv\.renderer3d === 'webgl' \? 'webgl' : 'webgpu'/, 'System 2 3D Renderer defaults to WebGPU');

    const pmSrc = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'ProjectManager.js'), 'utf8');
    assert.match(pmSrc, /projectRenderer3D\(projectPath\)/, 'ProjectManager reads System.json advanced.renderer3d');
    assert.match(pmSrc, /packageData\.reactorRenderer3d = 'webgl'/, 'ProjectManager persists WebGL2 opt-out in package.json');

    const playtestSrc = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'PlaytestManager.js'), 'utf8');
    assert.match(playtestSrc, /'--rr-renderer=webgpu'/, 'PlaytestManager passes --rr-renderer=webgpu and omits --use-angle=gl in WebGPU mode');

    const optSrc = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'OptionsManager.js'), 'utf8');
    assert.match(optSrc, /rr\.editorRenderer3d/, 'File > Options exposes Editor 3D Renderer setting');

    const mapEdSrc = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'MapEditor3D.js'), 'utf8');
    assert.match(mapEdSrc, /prepareWebGPU\(\)/, 'MapEditor3D supports native WebGPU rendering with automatic WebGL2 fallback');
    assert.match(mapEdSrc, /libs\/three_webgpu\.js/, 'MapEditor3D loads unified three_webgpu.js when WebGPU is enabled');
    assert.match(mapEdSrc, /Reactor3D\.WebGPU\.configureRenderer\(this\.renderer\)/, 'MapEditor3D configures WebGPU via shared configureRenderer (LinearSRGBColorSpace + encodeSRGB + RenderBundles, preventing double-gamma white haze)');
    assert.match(mapEdSrc, /R3\.WebGPU\.Bundles\.beginMainPass\(scene, renderer\)/, 'MapEditor3D enables native Dawn GPURenderBundle replay in renderMainPass');
    assert.match(mapEdSrc, /if \(Reactor3D\.DrawBatches\.hasMore\?\.\(\)\) this\.requestRender\(\);/, 'MapEditor3D schedules follow-up renders whenever DrawBatches still has pending batch or texture work');

    // Walking position smoothness (FramePacing), border/level tree transforms (StaticPropCells/Neighbors),
    // and cross-map WebGPU NodeBuilderCache invariance
    assert.match(coreSrc, /if \(this\._alphaFrame !== fc\)/, 'FramePacing.alpha() clamps monotonically within each logic tick to prevent backward snaps');
    assert.match(coreSrc, /if \(holder\.skipIdleBlend\)\s*\{\s*const rc = this\._rootOnlyCache/, 'FramePacing.capturePoses() still captures root transform when skipIdleBlend skips bone blending');
    assert.match(coreSrc, /rt\.__rrFpMoved = false;[\s\S]*?rt\.updateMatrixWorld\?\.\(false\);/, 'FramePacing.swapPoses() re-publishes live matrixWorld on restore so alpha===1 refreshes never draw stale intermediate poses');

    assert.match(modelsSrc, /cell\.name = "static-props:" \+ cellKey;\s*cell\.matrixAutoUpdate = false;\s*cell\.matrixWorldAutoUpdate = true;/, 'StaticPropCells cells keep matrixWorldAutoUpdate=true so neighbor/level shifts move instanced trees');
    assert.match(modelsSrc, /syncWorld\(scRoot\)/, 'StaticPropCells.syncWorld updates world matrices and bumps bundle/UBO generations on map shifts');
    assert.match(modelsSrc, /if \(node\.__rrHeld && node\.parent\)[\s\S]*?node\.__rrHeldUnder\.copy\(node\.parent\.matrixWorld\)/, 'StaticPropCells.syncWorld force-walks held static models (Shuttle/trees/props with matrixWorldAutoUpdate=false) so neighbor maps never pollute adjacent maps');
    assert.match(surroundSrc, /body\.group\.matrixWorldAutoUpdate = true;\s*body\.group\.updateWorldMatrix\(true, true, true\);/, 'Neighbors.reseat forces updateWorldMatrix through stilled neighbor groups across multi-hop crossings');
    assert.match(surroundSrc, /for \(; body\._propScan < map\.events\.length && made < maxMake; body\._propScan\+\+\)/, 'Neighbors.settle counts created props instead of sparse empty holes so neighbors settle before crossings');

    assert.match(wgpuSrc, /renderer\.lighting\.enabled = false;/, 'configureRenderer disables Three.js built-in lighting so NodeManager.getCacheKey stays invariant across maps');
    assert.match(wgpuSrc, /renderer\._nodes\.getFogNode = \(\) => null;/, 'configureRenderer nulls Three.js fogNode/environmentNode and pins nodeBuilderCache across map crossings');
    assert.match(wgpuSrc, /rd\.__rrWorldGen === wGen/, 'WebGPU fast observer tracks __rrWorldGen so shifted static/bundled meshes re-upload modelWorldMatrix');
    assert.match(wgpuSrc, /const doFullScan = st\.frame === 1 \|\| matDirty \|\| lvlCutActivated;/, 'Materials.prepareScene performs one initial full scan instead of 4 consecutive traversals');

    // Encounter shatter WebGPU compositing, off-thread decode/compileAsync gating, GroundSlope unification,
    // speech morph safety, and fast freeze-free WebGPU battle entry
    assert.match(coreSrc, /if \(c3d && c3d\.width > 0 && c3d\.height > 0 && !vp\._detached\)\s*\{\s*bitmap\.context\.drawImage\(c3d, 0, 0, width, height\);/, 'Bitmap.snap composites #reactor3dCanvas onto snapshot before Pixi stage extraction so encounter shatter shows the live 3D world on WebGPU');
    assert.match(spritesSrc, /SceneManager\._scene\._shatterLayer && SceneManager\._scene\._shatterLayer\.visible/, 'Spriteset_Map.drawReactor3D skips wasted 3D renders behind the opaque encounter shatter layer');

    const scenesSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_scenes.js'), 'utf8');
    assert.match(scenesSrc, /ReactorBattlePresentation\.preloadBattleModels\(true\)/, 'Scene_Map.launchBattle starts priority battle model preloading during the encounter shatter animation');
    assert.match(scenesSrc, /const black = new PIXI\.Graphics\(\)\.rect\(0, 0, width, height\)\.fill\(0x000000\);/, 'startShatterEffect uses a lightweight PIXI.Graphics fill instead of allocating an 8MB 1920x1080 canvas texture');

    assert.match(wgpuSrc, /const hasLvlCut = !!\(isLit && !\(object && object\.isSkinnedMesh\)/, 'SkinnedMesh characters never fork shader archetypes on map hasLvlCut');
    assert.match(wgpuSrc, /const gArchKey = \(hasSplatG \? 1 : 0\) \| \(hasVCG \? \(isVC4G \? 4 : 2\) : 0\)/, 'GroundSlope uses dynamic TSL splat loop + unified cliff band so all maps and neighbors share one terrain shader');
    assert.match(wgpuSrc, /const srcBlob = blob \|\| \(R\.ImageWorker && R\.ImageWorker\.blobs && R\.ImageWorker\.blobs\.get\(img\)\) \|\| null;/, 'predecodeImage only calls createImageBitmap on Blobs (off-thread) and falls back to async img.decode() for HTMLImageElements');
    assert.match(wgpuSrc, /if \(totalTargets < 6\)/, 'syncMorphGuard never stashes small jaw/lip-sync morph targets (<6) and invalidates cached RenderObjects + bundles on restore');
    assert.match(wgpuSrc, /if \(object && !renderer\._compilationPromises && !WGPU\._inPortraitPass && !\(material && material\.isShadowPassMaterial\)[\s\S]*?const wpk = object\.__rrWaitPipe;/, 'Streaming neighbor/level/opening-world/still-parts and uncompiled live meshes gate draw behind off-thread compileAsync without blocking compileAsync or portrait passes');

    const speechSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_speech.js'), 'utf8');
    assert.match(speechSrc, /geometry\.__rrMorphActive = true;/, 'reactor_3d_speech marks synthetic mouth/cavity morphs active so syncMorphGuard never stashes speech lip-sync');

    assert.match(modelsSrc, /this\.WebGPU\.paintBattler\(vp, \{ scene, camera, size, bitmap: state\.bitmap \}\);/, 'actorFaceBitmap renders 3D party/enemy HUD portraits directly on WebGPU instead of spawning a fallback WebGLRenderer');
    assert.match(battleSrc, /const BATCH = 8;/, 'BattleRoomView.build filters distant in-place props and time-slices mounting in batches of 8');

    assert.match(bpSrc, /try\{ss\.updateActors\?\.\(\);\}catch\(_\)\{\}/, 'P.createRoom binds Sprite_Actor battlers before pre-mounting so all party actors and carried weapons warm behind the dark battle fade');
    assert.match(bpSrc, /q\.onSubmittedWorkDone\(\)/, 'P.createRoom flushes the hidden warm battle render on Dawn queue behind the dark fade before Scene_Battle.start');

    // Shadows (light-space texel snap, 144Hz FramePacing sync, RR_SUN_SMOOTH_BACK, 9-tap Gaussian PCF, polygonOffset),
    // WebGPU TSL Cloth anti-clipping (packed vec4 rrCloth4 <=7 vertex buffers, 37x1 DataTexture, fast re-attach skip),
    // and zero-hitch streaming/caching (shared GPUTexture pool, off-thread ImageBitmap fetch, per-bundle ref invalidation)
    assert.match(wgpuSrc, /_aimSnapped\(cam, tx, ty, tz, dx, dy, dz, pull, texel\)/, 'Shadows snap static and dynamic cameras in light-space texels to prevent diagonal crawling and back-and-forth jutting');
    assert.match(wgpuSrc, /polygonOffset = true;[\s\S]*?polygonOffsetFactor = side === T\.DoubleSide \? 1\.5 : 0\.5;[\s\S]*?polygonOffsetUnits = side === T\.DoubleSide \? 2\.0 : 0\.75;/, 'Shadow depth material uses hardware polygonOffset and BackSide culling without detaching character shadows from feet');
    assert.match(wgpuSrc, /this\._depthMat = makeDepthMat\(T\.BackSide, "RRSunShadowMaterial"\);/, 'Shadow depth material uses THREE.BackSide on closed meshes and SkinnedMeshes (matching WebGL2)');
    assert.match(wgpuSrc, /rrBack\.assign\(smoothstep\(float\(0\.0\), float\(0\.22\), rrNdl\)\);/, 'WebGPU shadowFn applies RR_SUN_SMOOTH_BACK rolloff and slope-scaled outward normal bias on curved character/model surfaces');
    assert.match(wgpuSrc, /_getClothPosNode\(\)/, 'WebGPU TSL implements GPU cloth capsule push + vehicle plane push via _getClothPosNode');
    assert.match(wgpuSrc, /_getClothDepthNode\(\)/, 'WebGPU TSL implements covered-body depth push in WebGPU [0,1] NDC via _getClothDepthNode');
    assert.match(modelsSrc, /const hasPacked4 = isWebGPU && !!geometry\.getAttribute\("rrCloth4"\);/, 'ClothChains._dress packs rrCloth/rrClear/rrCover/rrClothLayer into one vec4 rrCloth4 (<=7 vertex buffers) and skips redundant re-computation on map transitions');
    assert.match(modelsSrc, /const wTex = new THREE\.DataTexture\(wData, 37, 1, THREE\.RGBAFormat, THREE\.FloatType\);/, 'ClothChains packs per-character capsules, planes, and depth scale into a 37x1 RGBA Float DataTexture for shared WebGPU TSL cloth shaders');
    assert.match(wgpuSrc, /if \(vid\.__rrLastVidTime === ct\) continue;/, 'Materials.prepareScene gates VideoTexture.update() on decoded currentTime advances to avoid redundant copyExternalImageToTexture storms');
    assert.match(wgpuSrc, /tu\._rrImgPool = urlImgPool;/, 'WebGPU textureUtils shares ref-counted GPUTextures across cloned static IMG textures (room walls/floors, terrain, neighbors)');
    assert.match(wgpuSrc, /fetch\(srcUrl\)\.then\(r => \(r && r\.ok \? r\.blob\(\) : null\)\)\.then\(b => \(b \? createImageBitmap\(b, decodeOpts\) : \(canDirectImg \? createImageBitmap\(img, decodeOpts\) : null\)\)\)/, 'predecodeImage decodes local HTMLImageElements off-thread via fetch -> createImageBitmap with direct ImageBitmap fallback for revoked blob URLs');
    assert.match(wgpuSrc, /const resToBundles = renderer\.__rrResToBundles \|\| \(renderer\.__rrResToBundles = new WeakMap\(\)\);/, 'WebGPU bundle hook tracks exact UniformBuffer/Texture -> BundleGroup references so unrelated disposals never wipe live GPURenderBundles');
    assert.match(wgpuSrc, /if \(obj\.isInstancedMesh && \(obj\.count \| 0\) <= 0\) return;/, 'Warmup.enqueue skips 0-count InstancedMeshes until populated so they never bypass async compilation');
    assert.match(wgpuSrc, /(?:let|const) isStreaming = !exemptLiveGate && \(obj\.name === "still-parts" \|\| isStillInst \|\| isSubWorld/, 'Warmup.enqueue gates still-instances and static-props:* onto off-thread compileAsync while exempting party meshes');
    assert.match(wgpuSrc, /renderer\.backend\.__rrAttrDispHooked/, 'WebGPU backend hooks destroyAttribute and registers vertex/index buffers per GPURenderBundle so destroyed attribute GPUBuffers never trigger black-screen submit errors');
    assert.match(wgpuSrc, /typeof ro\.getVertexBuffers === "function"/, 'registerBundleRefs tracks every vertex and index BufferAttribute bound into each GPURenderBundle');
    assert.match(wgpuSrc, /\(!inArrival && st\.frame > 2\)/, 'Warmup.enqueue gates post-arrival uncompiled non-party meshes onto off-thread compileAsync without gating main-scene arrival meshes');
    assert.match(wgpuSrc, /queuedPipes: new Set\(\)/, 'Warmup tracks active queuedPipes separately from warmedPipes so DrawBatches mesh replacement can never deadlock waitPipe');
    assert.match(wgpuSrc, /da\.minFilter = T\.LinearFilter;\s*da\.magFilter = T\.LinearFilter;/, 'WebGPU _dummyArr1x1 uses LinearFilter to match real LayeredParts filtering GPUBindGroupLayout');
    assert.match(wgpuSrc, /const gSkinU8 = gTri\.clone\(\);/, 'Warmup.warmArrival pre-warms Uint8Array skinIndex shadow pipeline for GLB characters');
    assert.match(wgpuSrc, /const fpAnyMoved = !!\(typeof root\.Graphics !== "undefined" && root\.Graphics && root\.Graphics\.FramePacing && root\.Graphics\.FramePacing\._anyPoseMoved\);/, 'Dynamic character shadow map tracks 144 Hz FramePacing actor movement without frame-lag jumps');
    assert.match(surroundSrc, /if \(body && !N\._dark\) N\._builtAt = frame;/, 'Levels.update paces L.add, N.stage, and N.settle across separate frames to avoid 30+ ms hitch spikes');
    assert.match(spritesSrc, /if \(isWebGPU && job\.wgpuPreDone\) \{[\s\S]*?if \(warmup\) warmup\.unseenUntil = 0;/, 'WebGPU arrival clears ShaderWarmup.unseenUntil before entering live play so live FrameBudget/prepareCache activate immediately');
    assert.match(worldSrc, /_getCacheWorker\(\)/, 'LayeredPieces.prepareCache offloads PNG decode/resize/flipY/getImageData into an OffscreenCanvas Web Worker to eliminate 250-470 ms main-thread readback stalls');
    assert.match(worldSrc, /hasMore\(threeScene\)/, 'DrawBatches.hasMore supports per-scene queries so background neighbor/level batching never disables main-scene GPURenderBundles');
    assert.match(wgpuSrc, /const mainBatching = !!\(R\.DrawBatches && typeof R\.DrawBatches\.hasMore === "function" && R\.DrawBatches\.hasMore\(scene\)\);/, 'Bundles.beginMainPass scopes DrawBatches pauses to pieces/foliage and streaming sub-groups instead of unbundling the entire scene');

    // Weak-GPU WebGPU scaling, motorcycle shadow lock, async queue pacing, Early-Z bundle sort, and LightGrid top-8
    assert.match(coreSrc, /\(element\._rrLogicalWidth \|\| element\.width\) \* this\._realScale/, 'Graphics._centerElement sizes CSS from logical viewport dimensions so scaled WebGPU canvases fill 100% of the window');
    assert.match(coreSrc, /wgpuDev\.queue\.onSubmittedWorkDone\(\)\.then/, 'Graphics.GpuPace uses async WebGPU onSubmittedWorkDone() pacing to prevent Dawn/D3D12 multi-second drain stalls');
    assert.match(wgpuSrc, /const ridingNow = !!\(pObj && \(pObj\._rrRide \|\| rideDrive \|\| pObj\._reactorRiding\)\);/, 'WGPU.Shadows tracks _rrRide/_rrDrive for smooth per-frame vehicle shadows and static shadow refresh on board/dismount');
    assert.match(wgpuSrc, /bundles\.sort\(\(a, b\) => bundleOrder\(a\) - bundleOrder\(b\)\);/, 'WebGPU executes foreground character and prop GPURenderBundles before background walls/floors/terrain for Early-Z');
    assert.match(wgpuSrc, /this\.GRID_ROWS = 4;/, 'WebGPU LightGrid keeps 16 local lights/cell (4 rows) on all GPU tiers with per-cell 254 fallback to prevent rectangular cell-overflow shadow artifacts');
    assert.match(wgpuSrc, /if \(slot >= maxSlots\) \{[\s\S]*?overflow = true;[\s\S]*?break;/, 'WebGPU LightGrid falls back cleanly on cell overflow on all GPU tiers instead of silently dropping lights');
    assert.match(wgpuSrc, /WGPU\.Warmup\._lastTimeoutFrame = curToFrame;/, 'WebGPU renderObject rate-limits timed-out pipeline fallbacks to at most one unique pipeline per frame');
    assert.match(surroundSrc, /if \(scene\._scene\) scene\._scene\.__rrAdopted = true;/, 'Seamless map adoption marks adopted scenes for post-adoption async pipeline warmup gating');
    assert.match(coreSrc, /if \(this\._nwArgvSet === undefined\)/, 'Utils.isOptionValid caches nw.App.argv once per process instead of running synchronous IPC on gameplay ticks');
    assert.match(wgpuSrc, /_globalWarmedRtPipes: new Set\(\)/, 'WebGPU Warmup tracks off-thread rgba8unorm render-target pipelines so PlanarMirror never triggers synchronous DXC stalls');
    assert.match(wgpuSrc, /WGPU\.PlanarMirror && WGPU\.PlanarMirror\._capturing[\s\S]*?_rtWarmQueue\.push/, 'WebGPU renderObject gates uncompiled PlanarMirror rgba8unorm meshes onto async compileAsync');
    assert.match(objMapSrc, /Game_Map\._startingStamp/, 'Game_Map.isAnyEventStarting caches per-tick authored-event scan invalidated on start/clearStartingFlag');
    assert.match(wgpuSrc, /Silhouette:\s*\{[\s\S]*?stencilFunc = T\.NotEqualStencilFunc/, 'WebGPU Silhouette draws stencil-masked X-Ray character silhouettes behind solid scenery without self-occlusion');
    assert.match(r3dSrc, /const useSpringArm = resolved\.mode === "thirdPerson" && !resolved\.eye && Reactor3D\.OCCLUSION_STYLE !== "cutaway";/, 'Third-person camera uses Spring-Arm collision in default silhouette mode');

    // Invisible player/slow arrival fix, Airfield tree persistence, bundle/cull safety, and dynamic shadow culling
    assert.match(wgpuSrc, /_isPartyMesh\(obj\)[\s\S]*?ud\.reactorPlayer \|\| ud\.reactorParty/, 'WebGPU Warmup never gates player or party meshes invisible behind __rrWaitPipe');
    assert.match(wgpuSrc, /_waitingByPipe: new Map\(\)/, 'WebGPU Warmup tracks all meshes sharing a pipeKey and releases every waiting mesh and owning bundle together');
    assert.match(wgpuSrc, /object\.__rrPipeTimedOut = true;/, 'renderObject never re-gates a timed-out mesh in an infinite __rrWaitPipe loop');
    assert.match(wgpuSrc, /if \(isSubWorld && !isStillInst && !inArrival && st\.frame > 2 && !exemptLiveGate\)/, 'Warmup never stream-gates already-decoded StillInstances pools so pooled trees never vanish mid-flight');
    assert.match(wgpuSrc, /const instHidden = R\.InstanceCull && typeof R\.InstanceCull\.hide === "function" \? R\.InstanceCull\.hide\(scene, cam\) : null;/, 'WGPU.Shadows._renderDepthPass frustum-culls off-box character models in both static and dynamic shadow passes');
    assert.match(modelsSrc, /const pooledInCell = !!\(holder\._rrInStaticCell && object\.__rrFullyPooled\);/, 'syncCharacterModels never ejects StillInstances-pooled props out of static-props cells during flight');
    assert.match(r3dSrc, /if \(isWebGPU && object\.isBundleGroup\) return true;/, 'SmallCull never hides meshes inside active WebGPU GPURenderBundles');
    assert.match(r3dSrc, /if \(targetGeo\.attributes\.tangent && srcGeo && \(!srcGeo\.attributes \|\| !srcGeo\.attributes\.tangent\)\)/, 'GeometryDetail.updatePersistent strips stray tangent attributes on WebGPU LODs so LOD swaps never alter pipeKey');

    // Psychronic speech lip-sync / zero blink-out, WebGPU 3D tactical portraits, unbundled tactical overlays, 60fps battle lifebars, and tactical shadows
    const tacSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_fight_tactical.js'), 'utf8');
    assert.match(speechSrc, /const original = \(mesh\.userData && mesh\.userData\.__rrLodSrc\) \|\| mesh\.geometry;/, 'reactor_3d_speech builds lip morphs from un-decimated source geometry rather than a GeometryDetail LOD');
    assert.match(speechSrc, /mesh\.__rrNoWaitPipe = true;/, 'reactor_3d_speech marks lip-morph meshes __rrNoWaitPipe so speaking NPCs never blink out on WebGPU');
    assert.match(wgpuSrc, /if \(rootObj\.userData && rootObj\.userData\.__rrSpeaking\) continue;/, 'WebGPU Bundles unbundle actively speaking characters so MorphNode lip-sync updates live every frame');
    assert.match(wgpuSrc, /object\.__rrDrawnMain = true;[\s\S]*?WGPU\.Warmup\._globalWarmedPipes\.add\(pkDrawn\);/, 'renderObject records drawn main-pass pipeKeys in _globalWarmedPipes so already-drawn characters never blink out on LOD swap');
    assert.match(wgpuSrc, /this\._inPortraitPass = true;/, 'WGPU.paintBattler disables warmup gating and map spot shadows during offscreen 3D portrait capture');
    assert.match(uiSrc, /R\.WebGPU\.paintBattler\(viewport, \{ scene: entry\.scene, camera: entry\.camera, size: drawn, context: scratch \}\)/, 'ReactorUI.FightPortraits renders 3D enemy and ally portraits natively on WebGPU via paintBattler');
    assert.match(tacSrc, /function tacticalOverlayGroup\(scene\)/, 'Tactical battle tile marks, path cursor, unit rings, and facing arrow mount in an unbundled tactical-overlays group');
    assert.match(coreSrc, /const fightActive = !!\(typeof \$gameFight !== "undefined" && \$gameFight && \$gameFight\.isActive && \$gameFight\.isActive\(\)\);/, 'Graphics._onTick never skips 2D PIXI renders during active on-map battles so lifebars and HUD stay locked to 3D refresh rate');
});

test('System 2 and Options warn concisely when Vulkan or OpenGL is paired with WebGPU on Windows', () => {
    const sys2Src = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'database', 'DatabaseSystem2Editor.js'), 'utf8');
    const optSrc = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'OptionsManager.js'), 'utf8');
    const wgpuSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_webgpu.js'), 'utf8');

    const DatabaseSystem2Editor = require(path.join(repoRoot, 'editor', 'src', 'database', 'DatabaseSystem2Editor.js'));
    assert.match(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgpu', 'vulkan'), /Vulkan disables WebGPU on Windows/i);
    assert.match(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgpu', 'gl'), /OpenGL disables WebGPU on Windows/i);
    assert.equal(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgpu', 'auto'), '');
    assert.equal(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgpu', 'd3d11'), '');
    assert.equal(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgpu', 'd3d11on12'), '');
    assert.equal(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgl', 'vulkan'), '');
    assert.equal(DatabaseSystem2Editor.graphicsCompatibilityWarning('webgl', 'gl'), '');

    assert.match(sys2Src, /class="sys2-graphics-warning"/, 'System 2 renders a live graphics compatibility warning container');
    assert.match(sys2Src, /if \(advField === 'graphicsBackend' \|\| advField === 'renderer3d'\) syncGraphicsWarning\(\);/, 'System 2 updates graphics compatibility warning when either dropdown changes');
    assert.match(optSrc, /class="rr-opt-note rr-opt-graphics-warning"/, 'Options renders a live graphics compatibility warning container');
    assert.match(optSrc, /syncEditorGraphicsWarning\(\)/, 'Options updates graphics compatibility warning when either dropdown changes');
    assert.match(wgpuSrc, /\^--use-angle=\(gl\|vulkan\)\$/i, 'WebGPU adapter probe reports --use-angle=vulkan/gl specifically when fallback occurs');
});

test('WebGPU singleton fallback textures cannot be disposed by caller cleanup and zero-vertex draws are guarded', () => {
    const wgpuSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_webgpu.js'), 'utf8');
    assert.match(wgpuSrc, /w\.userData = \{ shared: true, rrSingleton: true \};\s*w\.dispose = function\(\) \{\};\s*this\._white1x1 = w;/, '_white1x1 is marked shared and disposal-proof so MapEditor3D.disposeOwnPictures never destroys it out from under active GPUBindGroups');
    assert.match(wgpuSrc, /da\.userData = \{ shared: true, rrSingleton: true \};\s*da\.dispose = function\(\) \{\};\s*this\._dummyArr1x1 = da;/, '_dummyArr1x1 is marked shared and disposal-proof');
    assert.match(wgpuSrc, /geometry\.drawRange && geometry\.drawRange\.count <= 0/, 'renderObject skips zero-vertex drawRange draws before Dawn emits a vertex-count-0 warning');
});
