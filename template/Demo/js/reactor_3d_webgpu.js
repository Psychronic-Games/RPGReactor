//=============================================================================
// reactor_3d_webgpu.js — RPG Reactor WebGPU Renderer & TSL Material System
//
// Universal WebGPU 3D renderer backend with automatic WebGL2 fallback.
//
// Architecture:
//   - PixiJS 8 stays on WebGL2 for 100% RPG Maker MV/MZ plugin, VisuStella
//     filter, and in-scene Effekseer compatibility.
//   - Three.js 3D runs natively on THREE.WebGPURenderer (Dawn D3D12/Vulkan/Metal)
//     bundled in js/libs/three_webgpu.js (pinned three@0.188.0 + TSL).
//   - Full 3D maps and Battle Rooms composite zero-copy directly on the GPU
//     (#reactor3dCanvas at z-index 0 behind transparent #gameCanvas at z-index 1).
//   - Sandwiched 2.5D maps fall back cleanly to canvas compositing.
//   - If WebGPU is unavailable, disabled (?r3d=webgl / --rr-renderer=webgl),
//     running under --use-angle=gl, software-only, or fails init, Reactor3D
//     automatically loads js/libs/three.js and uses the WebGL2 backend.
//=============================================================================
(function(root) {
    "use strict";

    const R = root.Reactor3D || (typeof require === "function" ? require("./reactor_3d.js") : null);
    if (!R) return;

    R.WEBGPU_LIB_URL = "js/libs/three_webgpu.js";
    /**
     * Backend selection policy:
     *   "auto"   — probe hardware WebGPU first; fall back automatically to WebGL2.
     *   "webgpu" — prefer WebGPU (still falls back to WebGL2 if hardware unavailable).
     *   "webgl"  — force WebGL2.
     */
    R.preferredBackend = R.preferredBackend || "auto";
    R._activeBackend = R._activeBackend || "webgl";

    R.isWebGPU = function() {
        return this._activeBackend === "webgpu";
    };

    R.rendererBackend = function() {
        return this._activeBackend || "webgl";
    };

    //-------------------------------------------------------------------------
    // Backend Preference, Hardware Probe & Pre-Initialization
    //-------------------------------------------------------------------------

    const WGPU = {
        _adapterInfo: null,
        _preinit: null,
        _deviceLost: false,
        _fallbackReason: null,
        _guardsInstalled: false,

        /** Whether we are inside the RPG Reactor Editor (which keeps WebGL2 unless opted in). */
        isEditor() {
            return typeof window !== "undefined" && !!(window.reactor && window.reactor.projectController);
        },

        /** Resolve explicit user/CLI/query/project override, or R.preferredBackend ("auto"). */
        resolvePreference() {
            // 1. URL query (?r3d=webgpu|webgl or ?webgpu=1|0)
            try {
                if (typeof location !== "undefined" && location.search) {
                    const q = String(location.search);
                    const m = /[?&]r3d=(webgpu|webgl|auto)\b/i.exec(q);
                    if (m) return m[1].toLowerCase();
                    if (/[?&]webgpu=1\b/i.test(q)) return "webgpu";
                    if (/[?&]webgpu=0\b/i.test(q)) return "webgl";
                }
            } catch (e) { /* no location */ }
            // 2. NW.js CLI args (--rr-renderer=webgpu|webgl|auto)
            try {
                if (typeof nw !== "undefined" && nw.App && Array.isArray(nw.App.fullArgv)) {
                    for (const arg of nw.App.fullArgv) {
                        const m = /^--rr-renderer=(webgpu|webgl|auto)$/i.exec(String(arg));
                        if (m) return m[1].toLowerCase();
                    }
                }
            } catch (e) { /* not NW.js */ }
            // 3. Editor's own File > Options > 3D Renderer setting (WebGPU by default)
            if (this.isEditor()) {
                try {
                    const ed = typeof localStorage !== "undefined" && localStorage.getItem
                        ? String(localStorage.getItem("rr.editorRenderer3d") || "").toLowerCase() : "";
                    if (ed === "webgl") return "webgl";
                } catch (e) { /* storage disabled */ }
                return "webgpu";
            }
            // 4. Project's Database > System 2 > 3D Renderer (manifest reactorRenderer3d or $dataSystem.advanced.renderer3d)
            try {
                if (typeof nw !== "undefined" && nw.App && nw.App.manifest && nw.App.manifest.reactorRenderer3d === "webgl") {
                    return "webgl";
                }
            } catch (e) { /* no manifest */ }
            try {
                if (typeof root.$dataSystem !== "undefined" && root.$dataSystem && root.$dataSystem.advanced
                    && root.$dataSystem.advanced.renderer3d === "webgl") {
                    return "webgl";
                }
            } catch (e) { /* no system data yet */ }
            // 5. localStorage preference
            try {
                if (typeof localStorage !== "undefined" && localStorage.getItem) {
                    const saved = String(localStorage.getItem("rr_renderer_backend") || "").toLowerCase();
                    if (saved === "webgpu" || saved === "webgl" || saved === "auto") return saved;
                }
            } catch (e) { /* storage disabled */ }
            return String(R.preferredBackend || "auto").toLowerCase();
        },

        /** Probe for a real hardware WebGPU adapter (rejecting software fallback adapters). */
        async probeAdapter() {
            if (typeof navigator === "undefined" || !navigator.gpu || typeof navigator.gpu.requestAdapter !== "function") {
                this._fallbackReason = "navigator.gpu unavailable";
                return null;
            }
            try {
                const isWin = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
                const adapter = await navigator.gpu.requestAdapter(isWin ? undefined : { powerPreference: "high-performance" });
                if (!adapter) {
                    this._fallbackReason = "no WebGPU adapter (e.g. --use-angle=gl or unsupported driver)";
                    return null;
                }
                if (adapter.isFallbackAdapter) {
                    this._fallbackReason = "software fallback WebGPU adapter rejected";
                    return null;
                }
                const info = adapter.info || (typeof adapter.requestAdapterInfo === "function"
                    ? await adapter.requestAdapterInfo().catch(() => ({})) : {});
                this._adapterInfo = {
                    vendor: String(info.vendor || ""),
                    architecture: String(info.architecture || ""),
                    device: String(info.device || ""),
                    description: String(info.description || ""),
                    preferredFormat: typeof navigator.gpu.getPreferredCanvasFormat === "function"
                        ? navigator.gpu.getPreferredCanvasFormat() : "bgra8unorm",
                    limits: adapter.limits || {},
                    features: adapter.features ? Array.from(adapter.features) : []
                };
                return adapter;
            } catch (error) {
                this._fallbackReason = String(error && error.message ? error.message : error);
                return null;
            }
        },

        /** Load a classic script URL once, resolving true on load, false on error. */
        loadScript(url) {
            return new Promise(resolve => {
                if (typeof document === "undefined") { resolve(false); return; }
                const script = document.createElement("script");
                script.type = "text/javascript";
                script.src = url;
                script.async = false;
                script._rrThree = true;
                script.onload = () => resolve(typeof root.THREE !== "undefined");
                script.onerror = () => resolve(false);
                document.body.appendChild(script);
            });
        },

        /** Load the WebGL2 fallback Three.js bundle cleanly. */
        async loadWebGLFallback(reason) {
            R._activeBackend = "webgl";
            if (reason) {
                this._fallbackReason = reason;
                console.info("RPG Reactor 3D backend: WebGL2 fallback (" + reason + ")");
            }
            if (typeof root.THREE !== "undefined" && typeof root.THREE.WebGLRenderer === "function") {
                return true;
            }
            const ok = await this.loadScript(R.LIB_URL);
            if (!ok) {
                console.error("Reactor3D: could not load " + R.LIB_URL + ". 3D maps will fall back to the 2D tilemap.");
                R._unsupportedReason = "three.js failed to load";
            }
            return ok;
        },

        /**
         * Primary entry point invoked by Reactor3D.ensureLoaded().
         * Probes hardware WebGPU, loads three_webgpu.js, pre-initializes WebGPURenderer,
         * and automatically falls back to three.js + WebGL2 on any failure.
         */
        async ensureLoaded() {
            if (R.isLoaded()) {
                if (R.isWebGPU() && this._preinit) return true;
                if (!R.isWebGPU()) return true;
            }
            const pref = this.resolvePreference();
            if (pref === "webgl" || typeof document === "undefined") {
                return this.loadWebGLFallback(pref === "webgl" ? "selected WebGL2" : "");
            }
            const adapter = await this.probeAdapter();
            if (!adapter) {
                return this.loadWebGLFallback(this._fallbackReason || "no hardware WebGPU adapter");
            }
            // Load pinned Three.js r188 WebGPU + TSL bundle
            const loaded = await this.loadScript(R.WEBGPU_LIB_URL);
            if (!loaded || typeof root.THREE === "undefined" || typeof root.THREE.WebGPURenderer !== "function" || !root.THREE.TSL) {
                try { delete root.THREE; delete root.THREE_TSL; } catch (e) { root.THREE = undefined; }
                return this.loadWebGLFallback("three_webgpu.js unavailable");
            }
            // Pre-create and async-initialize the WebGPURenderer now while still async
            // so Viewport construction and MapScene building remain 100% synchronous!
            let canvas = null, renderer = null;
            try {
                canvas = document.createElement("canvas");
                canvas.id = "reactor3dCanvas";
                canvas.width = (typeof Graphics !== "undefined" && Graphics.width) || 1280;
                canvas.height = (typeof Graphics !== "undefined" && Graphics.height) || 720;
                canvas.style.position = "absolute";
                canvas.style.zIndex = "0";
                canvas.style.pointerEvents = "none";
                canvas.style.display = "none";
                document.body.appendChild(canvas);

                const isWin = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
                renderer = new root.THREE.WebGPURenderer({
                    canvas,
                    antialias: false,
                    alpha: true,
                    ...(isWin ? {} : { powerPreference: "high-performance" })
                });
                await renderer.init();

                const isNativeWebGPU = !!(renderer.backend && renderer.backend.isWebGPUBackend);
                if (!isNativeWebGPU) {
                    throw new Error("Three WebGPURenderer fell back to internal WebGL backend");
                }
                const device = renderer.backend.device || null;
                if (device && device.lost && typeof device.lost.then === "function") {
                    device.lost.then(info => {
                        this._deviceLost = true;
                        console.warn("RPG Reactor WebGPU device lost:", info && info.message ? info.message : info);
                    });
                }
                this._preinit = { canvas, renderer, device };
                this._deviceLost = false;
                R._activeBackend = "webgpu";
                this.installGuards();
                const label = [this._adapterInfo.vendor, this._adapterInfo.architecture, this._adapterInfo.description]
                    .filter(Boolean).join(" ") || "hardware GPU";
                console.info("RPG Reactor 3D backend: WebGPU (" + label + ", " + this._adapterInfo.preferredFormat + ")");
                return true;
            } catch (error) {
                try { if (renderer && renderer.dispose) renderer.dispose(); } catch (e) { /* ignore */ }
                try { if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas); } catch (e) { /* ignore */ }
                try { delete root.THREE; delete root.THREE_TSL; } catch (e) { root.THREE = undefined; }
                return this.loadWebGLFallback("WebGPURenderer init failed: " + (error && error.message ? error.message : error));
            }
        },

        //---------------------------------------------------------------------
        // WebGL-Only Subsystem Guards (Activated ONLY When WebGPU Is Active)
        //---------------------------------------------------------------------
        installGuards() {
            if (this._guardsInstalled) return;
            this._guardsInstalled = true;

            // Shim WebGL-only Three shader-lib namespaces so legacy ShaderMaterial builders
            // construct cleanly before WGPU.Materials.upgrade() converts them to TSL NodeMaterials.
            const T = root.THREE;
            if (T) {
                if (!T.UniformsLib) {
                    T.UniformsLib = {
                        fog: {
                            fogDensity: { value: 0.00025 },
                            fogNear: { value: 1 },
                            fogFar: { value: 2000 },
                            fogColor: { value: new T.Color(0xffffff) }
                        }
                    };
                }
                if (!T.UniformsUtils) {
                    T.UniformsUtils = {
                        clone(src) {
                            const dst = {};
                            if (!src) return dst;
                            for (const k in src) {
                                const u = src[k];
                                const v = u && u.value;
                                dst[k] = { value: v && typeof v.clone === "function" ? v.clone() : (Array.isArray(v) ? v.slice() : v) };
                            }
                            return dst;
                        },
                        merge(list) {
                            const out = {};
                            for (const item of list || []) Object.assign(out, this.clone(item));
                            return out;
                        }
                    };
                }
                if (!T.ShaderLib) {
                    T.ShaderLib = {
                        sprite: {
                            uniforms: { diffuse: { value: new T.Color(0xffffff) }, opacity: { value: 1 }, map: { value: null }, uvTransform: { value: new T.Matrix3() }, rotation: { value: 0 }, center: { value: new T.Vector2(0.5, 0.5) } },
                            vertexShader: "",
                            fragmentShader: ""
                        }
                    };
                }
            }

            // Disable WebGL2-only UBO, sampler-pinning, deferred split, occlusion queries, and GLSL chunks
            if (R.SceneUniformBlock) R.SceneUniformBlock.enabled = false;
            if (R.PinnedSamplers) R.PinnedSamplers.enabled = false;
            if (R.HalfLight) R.HalfLight.enabled = false;
            if (R.HalfHaze) {
                R.HalfHaze.enabled = false;
                R.HalfHaze.enableMapFog = function() {};
                R.HalfHaze.take = function() { return null; };
                R.HalfHaze.warmAhead = function() {};
            }
            if (R.LightCores) {
                R.LightCores.enabled = false;
                R.LightCores.take = function() { return null; };
            }
            if (R.Halo) R.Halo.enabled = false;
            if (R.DepthFirst) R.DepthFirst.enabled = false;
            if (R.WaterSight) R.WaterSight.enabled = false;
            if (R.IntegerSort) R.IntegerSort.byProgram = false;
            // StillCrowd uses its native WebGPU single-draw indexed pool path (no gl.drawElements hook);
            // only CasterCrowd (WebGL2 shadow multi-draw) is disabled on WebGPU.
            if (R.CasterCrowd) R.CasterCrowd.enabled = false;
            if (R.MipBias) R.MipBias.install = function() {};
            if (R.GpuTimer) {
                R.GpuTimer.enabled = false;
                R.GpuTimer.begin = function() {};
                R.GpuTimer.end = function() {};
            }
            if (R.Shadows) {
                // Prevent WebGL-only shadow atlas & mid-pass onBeforeRender depth draws on WebGPU;
                // WebGPU renders its own clean directional sun shadows via WGPU.Shadows.
                R.Shadows.unbindFrom = function() {};
                R.Shadows.appliesTo = function() { return false; };
                R.Shadows.render = function() {};
                R.Shadows.update = function() {};
                R.Shadows.claim = function() {};
            }
            if (R.LightVolume) {
                R.LightVolume.enabled = false;
                R.LightVolume.update = function() {};
                R.LightVolume.frame = function() {};
            }
            if (R.LightGrid) {
                R.LightGrid.enabled = false;
                R.LightGrid.update = function() {};
            }
            if (R.Reflections) {
                // Keep reflections clean until WebGPU CubeRenderTarget is validated
                R.Reflections.enabled = function() { return false; };
                R.Reflections.update = function() {};
                R.Reflections.takeOwed = function() {};
            }
            if (R.Mirrors) {
                R.Mirrors.enabled = false;
                R.Mirrors.update = function() {};
            }
            if (typeof R.prepareMirrors === "function") {
                R.prepareMirrors = function() {};
            }
            if (R.SceneUniformBlock) {
                R.SceneUniformBlock.enabled = false;
            }
            if (R.ShaderWarmup) {
                // WebGPU compiles pipelines asynchronously via Dawn/Tint; bypass WebGL KHR_parallel_shader_compile
                // and raw gl.texSubImage2D banded streaming hooks.
                R.ShaderWarmup.enabled = false;
                R.ShaderWarmup.isReady = function() { return true; };
                R.ShaderWarmup.warmScene = function() { return true; };
                R.ShaderWarmup.passHide = function() { return 0; };
                R.ShaderWarmup.passRestore = function() {};
                R.ShaderWarmup.hide = function() { return null; };
                R.ShaderWarmup.show = function() {};
                R.ShaderWarmup.step = function() {};
                R.ShaderWarmup.begin = function() {};
            }
            if (R.ProgramCache) {
                R.ProgramCache.keep = function() {};
            }
            if (R.LayeredParts) {
                // WebGPU uses shared LayeredParts archetypes + Warmup; disable WebGL2's offscreen warmNow(template)
                // which compiles raw un-upgraded WebGL materials into a 4x4 WebGLRenderTarget (caused 179 ms spikes!).
                R.LayeredParts.WARM = false;
                R.LayeredParts.warm = function() { return Promise.resolve(); };
                // Paced WebGPU DataArrayTexture upload via WebGPURenderer.initTexture + direct queue.writeTexture.
                // Behind dark loading screens (Arrival.pacing / inactive Scene_Map), uploads full arrays within LOAD_LAYER_MS
                // so NPC textures finish BEFORE fade-in instead of trickling into live gameplay. During live gameplay,
                // multi-layer arrays stream 1 layer/frame via direct queue.writeTexture and generate mipmaps ONCE at the end
                // (eliminating N separate generateMipmaps GPU stalls!), and always frees array.image.data afterwards.
                let _lpSendFrame = -1;
                R.LayeredParts.sendLayers = async function(renderer, viewport, array, slice) {
                    if (!array || !array.image || !array.image.data) return slice;
                    const { width, height, depth } = array.image;
                    const frameNow = () => (typeof Graphics !== "undefined" && Graphics) ? (Graphics.refreshCount || Graphics.frameCount || 0) : 0;
                    const inLoading = () => {
                        const A = R.Arrival, sc = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
                        return !!(A && A.pacing) || (typeof Scene_Map !== "undefined" && sc instanceof Scene_Map && !sc._active);
                    };
                    array.userData = array.userData || {};
                    if (renderer && typeof renderer.initTexture === "function") {
                        if (inLoading()) {
                            if (typeof this.moreThisFrame === "function" && !this.moreThisFrame(slice) && typeof this.nextFrame === "function") {
                                await this.nextFrame();
                                slice = performance.now();
                            }
                            array.userData.rrLayersLeft = 0;
                            if (typeof array.clearLayerUpdates === "function") array.clearLayerUpdates();
                            array.needsUpdate = true;
                            try { renderer.initTexture(array); } catch (e) { /* uploads on first draw */ }
                            if (array.image) array.image.data = null;
                        } else {
                            const bigTex = (width * height) >= 1024 * 1024;
                            const paceFrames = (width * height) >= 2048 * 2048 ? 3 : (bigTex ? 2 : 1);
                            const backend = renderer.backend;
                            const dev = backend && backend.device;
                            const layerBytes = width * height * 4;
                            array.userData.rrLayersLeft = depth - 1;
                            try {
                                if (depth > 1 && dev && typeof backend.get === "function") {
                                    // Layer 0: allocate GPUTexture storage and upload slice 0
                                    while ((frameNow() - _lpSendFrame) < paceFrames && typeof this.nextFrame === "function") {
                                        await this.nextFrame();
                                        slice = performance.now();
                                    }
                                    _lpSendFrame = frameNow();
                                    if (typeof array.clearLayerUpdates === "function") array.clearLayerUpdates();
                                    if (typeof array.addLayerUpdate === "function") array.addLayerUpdate(0);
                                    array.needsUpdate = true;
                                    try { renderer.initTexture(array); } catch (e) {}
                                    const texData = backend.get(array);
                                    const gpuTex = texData && texData.texture;
                                    if (gpuTex) {
                                        for (let layer = 1; layer < depth; layer++) {
                                            if (!array.image || !array.image.data) break;
                                            if (!inLoading() && typeof this.nextFrame === "function") {
                                                await this.nextFrame();
                                                slice = performance.now();
                                            }
                                            _lpSendFrame = frameNow();
                                            const src = array.image.data;
                                            const view = new Uint8Array(src.buffer, src.byteOffset + layer * layerBytes, layerBytes);
                                            dev.queue.writeTexture(
                                                { texture: gpuTex, mipLevel: 0, origin: { x: 0, y: 0, z: layer } },
                                                view,
                                                { offset: 0, bytesPerRow: width * 4, rowsPerImage: height },
                                                { width, height, depthOrArrayLayers: 1 }
                                            );
                                            array.userData.rrLayersLeft = depth - 1 - layer;
                                        }
                                        // Generate mipmaps ONCE after all layers are uploaded (instead of depth separate GPU passes!)
                                        if (texData.mipmapLayers) texData.mipmapLayers.clear();
                                        if (array.generateMipmaps && typeof backend.generateMipmaps === "function") {
                                            try { backend.generateMipmaps(array); } catch (e) {}
                                        }
                                    } else {
                                        // Fallback if GPU texture was not materialized yet
                                        if (typeof array.clearLayerUpdates === "function") array.clearLayerUpdates();
                                        array.needsUpdate = true;
                                        try { renderer.initTexture(array); } catch (e) {}
                                    }
                                } else {
                                    while ((frameNow() - _lpSendFrame) < paceFrames && typeof this.nextFrame === "function") {
                                        await this.nextFrame();
                                        slice = performance.now();
                                    }
                                    _lpSendFrame = frameNow();
                                    if (typeof array.clearLayerUpdates === "function") array.clearLayerUpdates();
                                    array.needsUpdate = true;
                                    try { renderer.initTexture(array); } catch (e) { /* uploads on first draw */ }
                                }
                            } finally {
                                array.userData.rrLayersLeft = 0;
                                if (array.image) array.image.data = null;
                            }
                        }
                    }
                    if (!inLoading() && typeof this.nextFrame === "function") {
                        await this.nextFrame();
                        slice = performance.now();
                    }
                    return slice;
                };
            }
            if (R.GpuEffects) {
                // Effekseer WASM is WebGL-only; keep Effekseer on its WebGL1 overlay canvas under WebGPU.
                R.GpuEffects.available = function() { return false; };
            }
            // Replace WebGL-only GLSL ShaderMaterial builders on WebGPU with clean NodeMaterials
            this.installMaterialHooks();
        },

        //---------------------------------------------------------------------
        // Direct Compositing State (Zero-Copy #reactor3dCanvas Behind PixiJS)
        //---------------------------------------------------------------------
        _directOwner: null,

        setDirectComposite(viewport, active, owner) {
            if (active) {
                if (owner) this._directOwner = owner;
            } else {
                // During Scene_Map -> Scene_Map transitions (ladders, tunnels, transfers),
                // the new spriteset activates direct compositing BEFORE the old spriteset
                // destroys itself. Only tear down if this caller still owns the composite!
                if (owner && this._directOwner && this._directOwner !== owner) return;
                this._directOwner = null;
            }
            const app = typeof Graphics !== "undefined" ? Graphics._app : null;
            const pixi = app && app.renderer;
            if (pixi && pixi.background) {
                const targetAlpha = active ? 0 : 1;
                if (pixi.background.alpha !== targetAlpha) {
                    pixi.background.alpha = targetAlpha;
                }
            }
            const targetSs = (owner && owner._blackScreen) ? owner
                : (typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene._spriteset);
            if (targetSs && targetSs._blackScreen) targetSs._blackScreen.visible = !active;
            if (viewport && viewport._canvas) {
                viewport._canvas.style.display = active ? "" : "none";
                viewport._detached = !active;
                if (active && typeof Graphics !== "undefined" && Graphics._centerElement) {
                    Graphics._centerElement(viewport._canvas);
                }
            }
        },

        /** Lightweight per-frame assertion keeping direct WebGPU compositing alive across transitions. */
        ensureDirectComposite(viewport, owner) {
            if (owner) this._directOwner = owner;
            const app = typeof Graphics !== "undefined" ? Graphics._app : null;
            const pixi = app && app.renderer;
            if (pixi && pixi.background && pixi.background.alpha !== 0) pixi.background.alpha = 0;
            if (owner && owner._blackScreen && owner._blackScreen.visible) owner._blackScreen.visible = false;
            if (viewport && viewport._canvas && viewport._canvas.style.display === "none") {
                viewport._canvas.style.display = "";
                viewport._detached = false;
                if (typeof Graphics !== "undefined" && Graphics._centerElement) {
                    Graphics._centerElement(viewport._canvas);
                }
            }
        },

        //---------------------------------------------------------------------
        // Shared Live Scene TSL Uniforms & Light Data
        //---------------------------------------------------------------------
        SceneNodes: {
            _ready: false,
            MAX_LIGHTS: 64,
            GRID_SIZE: 32,
            init() {
                if (this._ready || typeof root.THREE === "undefined" || !root.THREE.TSL) return this._ready;
                const T = root.THREE, TSL = T.TSL;
                // Bind all scene-wide uniforms into TSL.renderGroup so Three.js WebGPU uploads ONE shared
                // GPU buffer per render pass instead of duplicating 30+ uniforms x 300+ draw calls every frame!
                const rg = TSL.renderGroup || null;
                const gUni = v => { const u = TSL.uniform(v); return rg && u.setGroup ? u.setGroup(rg) : u; };
                const gArr = (arr, type) => { const u = TSL.uniformArray(arr, type); return rg && u.setGroup ? u.setGroup(rg) : u; };
                this.ambient = gUni(new T.Vector3(1, 1, 1));
                this.keyDir = gUni(new T.Vector3(0.3, 0.9, 0.3));
                this.keyIsSun = gUni(0.0);
                this.keyColor = gUni(new T.Vector3(0, 0, 0));
                this.lightCount = gUni(0);
                this.sunLightCount = gUni(0);
                // 64 dynamic lights packed into shared renderGroup TSL uniformArrays (pos+reach, color+kind, aim+cone)
                // + 32x32 XZ clustered LightGrid DataTexture (8 local lights/cell -> O(1) fragment lighting for big cities!)
                const posArr = [], colArr = [], aimArr = [];
                for (let i = 0; i < this.MAX_LIGHTS; i++) {
                    posArr.push(new T.Vector4(0, 0, 0, 1));
                    colArr.push(new T.Vector4(0, 0, 0, 0));
                    aimArr.push(new T.Vector4(0, -1, 0, 0));
                }
                this._posArr = posArr;
                this._colArr = colArr;
                this._aimArr = aimArr;
                this.lightPos = gArr(posArr, "vec4");
                this.lightColor = gArr(colArr, "vec4");
                this.lightAim = gArr(aimArr, "vec4");
                const gs = this.GRID_SIZE;
                this.GRID_ROWS = 4; // 4 rows x 4 RGBA channels = 16 local lights per cell (0-cost early break on 255)
                this._gridData = new Uint8Array(gs * gs * this.GRID_ROWS * 4);
                this._gridData.fill(255);
                this._gridCounts = new Uint8Array(gs * gs);
                this._gridHash = "";
                this._gridOverflow = false;
                const gridTex = new T.DataTexture(this._gridData, gs, gs * this.GRID_ROWS, T.RGBAFormat, T.UnsignedByteType);
                gridTex.minFilter = T.NearestFilter;
                gridTex.magFilter = T.NearestFilter;
                gridTex.generateMipmaps = false;
                gridTex.flipY = false;
                gridTex.colorSpace = T.NoColorSpace || "";
                gridTex.needsUpdate = true;
                this.lightGridTex = gridTex;
                this.lightGridActive = gUni(0.0);
                // (minX, minZ, GRID_SIZE / spanX, GRID_SIZE / spanZ)
                this.lightGridOrigin = gUni(new T.Vector4(0, 0, 1, 1));
                // Fog & multi-box water volumes (up to 4 bounded water sheets, matching WATER_VOLUME_GLSL)
                this.fogColor = gUni(new T.Vector3(0, 0, 0));
                this.fogDensity = gUni(0.0);
                // Explicit linear THREE.Fog (mode=2) OR automatic universal outdoor atmospheric horizon haze (mode=1)
                // fogLinear = (near, far, maxAlpha, mode)
                this.fogLinearColor = gUni(new T.Vector3(0.42, 0.58, 0.78));
                this.fogLinear = gUni(new T.Vector4(65.0, 205.0, 0.80, 0.0));
                this.MAX_WATER_VOLS = 4;
                const wBoxes = [], wFogs = [], wLevels = [];
                for (let i = 0; i < this.MAX_WATER_VOLS; i++) {
                    wBoxes.push(new T.Vector4(0, 0, 0, 0));
                    wFogs.push(new T.Vector4(0.08, 0.25, 0.42, 0.0));
                    wLevels.push(-1e6);
                }
                this._waterBoxes = wBoxes;
                this._waterFogs = wFogs;
                this._waterLevels = wLevels;
                this.waterCount = gUni(0);
                this.waterBox = gArr(wBoxes, "vec4");
                this.waterFog = gArr(wFogs, "vec4");
                this.waterLevel = gArr(wLevels, "float");
                this.waterMaxLevel = gUni(-1e6);
                // Cutaway roof/box & level sky window cuts (for multi-level maps like Reactor Room)
                this.cutTop = gUni(1e9);
                this.cutBox = gUni(new T.Vector4(-1e9, -1e9, 1e9, 1e9));
                this.lvlCutY = gUni(1e9);
                this.lvlCutMode = gUni(0.0);
                this.MAX_LVL_CUTS = (R.Levels && R.Levels.CUTS) || 8;
                const lvlBoxes = [], lvlBands = [];
                for (let i = 0; i < this.MAX_LVL_CUTS; i++) {
                    lvlBoxes.push(new T.Vector4(0, 0, 0, 0));
                    lvlBands.push(new T.Vector4(0, 0, 0, 0));
                }
                this._lvlBoxes = lvlBoxes;
                this._lvlBands = lvlBands;
                this.lvlCount = gUni(0);
                this.lvlBox = gArr(lvlBoxes, "vec4");
                this.lvlBand = gArr(lvlBands, "vec4");
                // Indoor box-room bounds (clips volumetric light haze against room floor/walls so lights never poke outside)
                this.roomClip = gUni(0.0);
                this.roomBounds = gUni(new T.Vector4(0, 0, 1e6, 1e6));
                this.lvlOver = gUni(new T.Vector2(1e9, 0));
                this.lvlRoom = gUni(new T.Vector4(-1e9, -1e9, 1e9, 1e9));
                this.lvlRock = gUni(new T.Vector2(1e9, -1e9));
                // Time & screen tone (applied directly in zero-copy WebGPU output)
                this.time = gUni(0.0);
                // Foliage blade fade/thinning (near, far, scale, transitionBand) synced to FOLIAGE_LOD
                this.folFade = gUni(new T.Vector4(26.0, 72.0, 1.0, 0.08));
                // Direct-to-swapchain sRGB output toggle (1.0 on swapchain -> needsFrameBufferTarget=false, 0.0 on offscreen RTs)
                this.encodeSRGB = gUni(1.0);
                this.tone = gUni(new T.Vector4(0, 0, 0, 0));
                this.toneActive = gUni(0.0);
                this.envProbeActive = gUni(0.0);
                // Planar mirror slots (lazy-rendered ONLY on maps with flat mirror walls like Mirror Room; 0 ms otherwise)
                this.mirrorOn0 = gUni(0.0);
                this.mirrorPlane0 = gUni(new T.Vector4(0, 1, 0, -1e6));
                this.mirrorMat0 = gUni(new T.Matrix4());
                this.mirrorOn1 = gUni(0.0);
                this.mirrorPlane1 = gUni(new T.Vector4(0, 1, 0, -1e6));
                this.mirrorMat1 = gUni(new T.Matrix4());
                // Sun shadow projection matrices + split static/dynamic shadow maps
                this.sunShadowMatrix = gUni(new T.Matrix4());
                this.sunShadowEnabled = gUni(0.0);
                this.sunDynMatrix = gUni(new T.Matrix4());
                this.sunDynEnabled = gUni(0.0);
                this.sunShade = gUni(0.0);
                this.sunShadowBias = gUni(0.0008);
                this.sunShadowNormalOffset = gUni(0.09);
                this.sunDynNormalOffset = gUni(0.05);
                this._frustum = new T.Frustum();
                this._projMat = new T.Matrix4();
                this._lightSphere = new T.Sphere();
                this._ready = true;
                return true;
            },

            sync(scene, camera) {
                if (!this._ready && !this.init()) return;
                const u = typeof R.lightUniforms === "function" ? R.lightUniforms() : null;
                const gFrameS = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const rawLcS = (u && u.rrLightCount && u.rrLightCount.value) | 0;
                // On intermediate 144 Hz refreshes (same 60 Hz logic frame & scene), lights/ambient/fog/cutaway/levels
                // are unchanged — only advance shader time and return in O(1)!
                if (gFrameS > 0 && this._lastSyncFrame === gFrameS && this._lastSyncScene === scene
                    && this._lastSyncLightCount === rawLcS
                    && !(R.Arrival && R.Arrival.pacing) && !(WGPU.Warmup && WGPU.Warmup._busy)) {
                    const tNow = typeof performance !== "undefined" ? performance.now() * 0.001 : Date.now() * 0.001;
                    this.time.value = tNow;
                    return;
                }
                this._lastSyncFrame = gFrameS;
                this._lastSyncScene = scene;
                this._lastSyncLightCount = rawLcS;
                if (u) {
                    const amb = u.rrAmbient && u.rrAmbient.value;
                    if (amb) this.ambient.value.set(amb[0], amb[1], amb[2]);
                    const kl = u.rrKeyLight && u.rrKeyLight.value;
                    const kc = u.rrKeyColor && u.rrKeyColor.value;
                    if (kc) this.keyColor.value.set(kc[0], kc[1], kc[2]);
                    // In RPG Reactor, rrKeyLight[3] === 0 for a directional sun when rrKeyColor is non-zero.
                    const hasSun = !!(kc && (kc[0] + kc[1] + kc[2]) > 0.001 && kl && (kl[3] || 0) < 0.5);
                    if (kl) {
                        const kLen = Math.hypot(kl[0], kl[1], kl[2]) || 1;
                        this.keyDir.value.set(kl[0] / kLen, kl[1] / kLen, kl[2] / kLen);
                        this.keyIsSun.value = hasSun ? 1.0 : 0.0;
                    } else {
                        this.keyIsSun.value = 0.0;
                    }
                    const rawCount = Math.min(this.MAX_LIGHTS, (u.rrLightCount && u.rrLightCount.value) | 0);
                    const lp = u.rrLightPos && u.rrLightPos.value;
                    const lc = u.rrLightColor && u.rrLightColor.value;
                    const la = u.rrLightAim && u.rrLightAim.value;
                    let packed = 0, sunCount = 0;
                    if (lp && lc && la && rawCount > 0) {
                        const weakGpu = !!(R.isWeakGpu && R.isWeakGpu());
                        const lightCap = weakGpu ? Math.min(this.MAX_LIGHTS, 32) : this.MAX_LIGHTS;
                        const suns = this._sunCands || (this._sunCands = []);
                        suns.length = 0;
                        const writeLight = idx => {
                            const o = idx * 4;
                            const lx = lp[o], ly = lp[o + 1], lz = lp[o + 2], lr = lp[o + 3];
                            const cr = lc[o], cg = lc[o + 1], cb = lc[o + 2], kind = lc[o + 3];
                            this._posArr[packed].set(lx, ly, lz, lr);
                            this._colArr[packed].set(cr, cg, cb, kind);
                            let ax = la[o], ay = la[o + 1], az = la[o + 2];
                            if (kind > 2.5) {
                                const al = Math.hypot(ax, ay, az) || 1;
                                ax /= al; ay /= al; az /= al;
                            }
                            this._aimArr[packed].set(ax, ay, az, la[o + 3]);
                            packed++;
                        };
                        if (rawCount <= lightCap) {
                            // Fast deterministic path (<= 64 lights — 99% of maps): pack all active lights WITHOUT
                            // camera-frustum culling or heap allocations! The 32x32 XZ LightGrid already culls per pixel
                            // on GPU, and keeping the packed set view-independent prevents 360-degree camera rotation
                            // from rebuilding LightGrid and re-uploading lightGridTex every few frames!
                            const localIdx = this._localIdx || (this._localIdx = new Int32Array(this.MAX_LIGHTS));
                            let localN = 0;
                            for (let i = 0; i < rawCount; i++) {
                                const o = i * 4;
                                if (lc[o] + lc[o + 1] + lc[o + 2] <= 0.0005) continue;
                                if (lc[o + 3] > 2.5) suns.push(i);
                                else localIdx[localN++] = i;
                            }
                            for (let s = 0; s < suns.length && packed < lightCap; s++) {
                                writeLight(suns[s]);
                                sunCount++;
                            }
                            for (let k = 0; k < localN && packed < lightCap; k++) writeLight(localIdx[k]);
                        } else {
                            let frustum = null;
                            if (camera && camera.projectionMatrix && camera.matrixWorldInverse) {
                                this._projMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
                                this._frustum.setFromProjectionMatrix(this._projMat);
                                frustum = this._frustum;
                            }
                            const sp = this._lightSphere;
                            const camPos = camera && camera.position;
                            const locals = this._localCands || (this._localCands = []);
                            locals.length = 0;
                            for (let i = 0; i < rawCount; i++) {
                                const o = i * 4;
                                const cr = lc[o], cg = lc[o + 1], cb = lc[o + 2], kind = lc[o + 3];
                                if (cr + cg + cb <= 0.0005) continue;
                                const lx = lp[o], ly = lp[o + 1], lz = lp[o + 2], lr = lp[o + 3];
                                if (kind > 2.5) {
                                    suns.push(i);
                                    continue;
                                }
                                if (frustum) {
                                    sp.center.set(lx, ly, lz);
                                    sp.radius = Math.max(lr, 0.5) + 1.0;
                                    let inView = frustum.intersectsSphere(sp);
                                    if (!inView && R.extraViewFrustums && R.extraViewFrustums.length) {
                                        const ex = R.extraViewFrustums;
                                        for (let ei = 0; ei < ex.length; ei++) {
                                            if (ex[ei].intersectsSphere(sp)) { inView = true; break; }
                                        }
                                    }
                                    if (!inView) continue;
                                }
                                let score = 0;
                                if (camPos) {
                                    const dx = lx - camPos.x, dy = ly - camPos.y, dz = lz - camPos.z;
                                    const rSafe = Math.max(lr, 1.0);
                                    score = (dx * dx + dy * dy + dz * dz) / (rSafe * rSafe);
                                }
                                locals.push({ i, score });
                            }
                            for (let s = 0; s < suns.length && packed < lightCap; s++) {
                                writeLight(suns[s]);
                                sunCount++;
                            }
                            const localRoom = lightCap - packed;
                            if (locals.length > localRoom) locals.sort((a, b) => a.score - b.score);
                            const takeLocals = Math.min(locals.length, localRoom);
                            for (let k = 0; k < takeLocals; k++) writeLight(locals[k].i);
                        }
                    }
                    this.sunLightCount.value = sunCount;
                    this.lightCount.value = packed;
                    // Build 32x32 XZ clustered LightGrid (up to 16 local lights per cell, exact cone/cylinder XZ bounds
                    // for spot/beam lights, and automatic overflow fallback so no cell ever drops a light).
                    const localCount = packed - sunCount;
                    if (localCount > 4 && this.lightGridTex) {
                        const bounds = this._gridBounds || (this._gridBounds = new Float32Array(this.MAX_LIGHTS * 4));
                        let hash = (Math.imul(sunCount, 31) + packed) | 0;
                        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
                        for (let i = sunCount; i < packed; i++) {
                            const p = this._posArr[i], c = this._colArr[i], a = this._aimArr[i];
                            const r = Math.max(p.w, 0.5) + 0.25, kind = c.w;
                            let lx0, lx1, lz0, lz1;
                            if (kind > 1.5) {
                                // Beam cylinder: exact XZ AABB along aim axis
                                const bw = Math.max(a.w, 0.25) + 0.5;
                                lx0 = Math.min(p.x, p.x + a.x * r) - bw; lx1 = Math.max(p.x, p.x + a.x * r) + bw;
                                lz0 = Math.min(p.z, p.z + a.z * r) - bw; lz1 = Math.max(p.z, p.z + a.z * r) + bw;
                            } else if (kind > 0.5) {
                                // Spot cone: exact 3D cone cap XZ AABB (cuts horizontal/angled spot footprint 60-75%)
                                const cosA = Math.max(0, Math.min(1, a.w));
                                const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
                                const rx = r * sinA * Math.sqrt(Math.max(0, 1 - a.x * a.x));
                                const rz = r * sinA * Math.sqrt(Math.max(0, 1 - a.z * a.z));
                                lx0 = Math.min(p.x, p.x + a.x * r - rx) - 0.5; lx1 = Math.max(p.x, p.x + a.x * r + rx) + 0.5;
                                lz0 = Math.min(p.z, p.z + a.z * r - rz) - 0.5; lz1 = Math.max(p.z, p.z + a.z * r + rz) + 0.5;
                            } else {
                                lx0 = p.x - r; lx1 = p.x + r; lz0 = p.z - r; lz1 = p.z + r;
                            }
                            const bo = i * 4;
                            bounds[bo] = lx0; bounds[bo + 1] = lx1; bounds[bo + 2] = lz0; bounds[bo + 3] = lz1;
                            if (lx0 < minX) minX = lx0; if (lz0 < minZ) minZ = lz0;
                            if (lx1 > maxX) maxX = lx1; if (lz1 > maxZ) maxZ = lz1;
                            hash = (Math.imul(hash, 31) + Math.round(lx0 * 2)) | 0;
                            hash = (Math.imul(hash, 31) + Math.round(lx1 * 2)) | 0;
                            hash = (Math.imul(hash, 31) + Math.round(lz0 * 2)) | 0;
                            hash = (Math.imul(hash, 31) + Math.round(lz1 * 2)) | 0;
                        }
                        if (hash !== this._gridHash) {
                            this._gridHash = hash;
                            const gs = this.GRID_SIZE, maxSlots = (this.GRID_ROWS || 4) * 4;
                            const spanX = Math.max(4.0, maxX - minX);
                            const spanZ = Math.max(4.0, maxZ - minZ);
                            const invX = gs / spanX, invZ = gs / spanZ;
                            this.lightGridOrigin.value.set(minX, minZ, invX, invZ);
                            const data = this._gridData, counts = this._gridCounts;
                            data.fill(255);
                            counts.fill(0);
                            const rowBytes = gs * gs * 4;
                            let overflow = false;
                            for (let i = sunCount; i < packed; i++) {
                                const bo = i * 4;
                                const x0 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo] - minX) * invX)));
                                const x1 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo + 1] - minX) * invX)));
                                const z0 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo + 2] - minZ) * invZ)));
                                const z1 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo + 3] - minZ) * invZ)));
                                for (let gz = z0; gz <= z1; gz++) {
                                    const rowBase = gz * gs;
                                    for (let gx = x0; gx <= x1; gx++) {
                                        const cell = rowBase + gx;
                                        const slot = counts[cell];
                                        if (slot >= maxSlots) { overflow = true; continue; }
                                        counts[cell] = slot + 1;
                                        const row = slot >> 2;
                                        data[row * rowBytes + cell * 4 + (slot & 3)] = i;
                                    }
                                }
                            }
                            this._gridOverflow = overflow;
                            if (!overflow) this.lightGridTex.needsUpdate = true;
                        }
                        this.lightGridActive.value = this._gridOverflow ? 0.0 : 1.0;
                    } else {
                        this.lightGridActive.value = 0.0;
                    }
                    let shade = (u.rrSunShade && u.rrSunShade.value) || 0;
                    if (shade <= 0 && hasSun && amb && (R.SUN_SHADE || 0) > 0) {
                        const sunAvg = (kc[0] + kc[1] + kc[2]) / 3;
                        const ambAvg = (amb[0] + amb[1] + amb[2]) / 3;
                        if (sunAvg > 0 && ambAvg > 0) shade = R.SUN_SHADE * Math.min(1, (1.5 * sunAvg) / ambAvg);
                    }
                    this.sunShade.value = shade;
                }
                // Indoor box-room bounds for volumetric light haze clipping (prevents light spheres/cones poking below floor or through outer walls)
                const ed = (!(typeof root.$gamePlayer !== "undefined" && root.$gamePlayer) && root.reactor && root.reactor.mapEditor3D) ? root.reactor.mapEditor3D : null;
                const dm = ed ? (typeof ed.currentMap === "function" ? ed.currentMap() : ed.mapData)
                    : (typeof root.$dataMap !== "undefined" ? root.$dataMap : null);
                const r3m = dm && dm.reactor3d;
                if (dm && r3m && r3m.room && !r3m.terrain && dm.width > 0 && dm.height > 0) {
                    this.roomClip.value = 1.0;
                    this.roomBounds.value.set(0, 0, dm.width, dm.height);
                } else {
                    this.roomClip.value = 0.0;
                    this.roomBounds.value.set(-1e6, -1e6, 1e6, 1e6);
                }
                // Fog from Three scene (explicit Exp2 or Linear) OR universal outdoor atmospheric horizon haze
                const f = scene && scene.fog;
                if (f && f.isFogExp2 && f.density > 0) {
                    this.fogColor.value.set(f.color.r, f.color.g, f.color.b);
                    this.fogDensity.value = f.density;
                    this.fogLinear.value.set(0, 1, 0, 0);
                } else if (f && f.isFog && f.far > f.near) {
                    this.fogDensity.value = 0;
                    this.fogLinearColor.value.set(f.color.r, f.color.g, f.color.b);
                    this.fogLinear.value.set(f.near, f.far, 1.0, 2.0);
                } else {
                    this.fogDensity.value = 0;
                    const isSpace = !!(r3m && r3m.space);
                    const skyMesh = (scene && scene.userData && scene.userData.rrSkyMesh)
                        || (ed && ed.mapScene && ed.mapScene._sky) || null;
                    const hasSky = !isSpace && this.roomClip.value < 0.5
                        && (!!R._skyFollows || !!(skyMesh && skyMesh.visible));
                    if (hasSky) {
                        const baseLin = this._sampleSkyHorizon(skyMesh);
                        const day = typeof R.daylight === "function" ? R.daylight() : null;
                        const skyL = (day && day.skyLinear) ? day.skyLinear : [1, 1, 1];
                        this.fogLinearColor.value.set(
                            Math.min(1, baseLin[0] * skyL[0]),
                            Math.min(1, baseLin[1] * skyL[1]),
                            Math.min(1, baseLin[2] * skyL[2])
                        );
                        if (ed && ed.view) {
                            const edDist = Math.max(12, Number(ed.view.distance) || 24);
                            this.fogLinear.value.set(
                                Math.max(120.0, edDist * 2.2),
                                Math.max(360.0, edDist * 5.0),
                                0.62,
                                1.0
                            );
                        } else {
                            // Gently extend horizon fog when flying high so aerial views stay sweeping while hiding distant pop-in
                            let altBoost = 0;
                            if (camera && camera.position && dm && typeof R.groundHeightAt === "function" && root.$gamePlayer) {
                                const gy = R.groundHeightAt(dm, root.$gamePlayer._realX || 0, root.$gamePlayer._realY || 0) || 0;
                                altBoost = Math.max(0, Math.min(120, (camera.position.y - gy) - 10));
                            }
                            this.fogLinear.value.set(115.0 + altBoost * 1.4, 360.0 + altBoost * 1.8, 0.72, 1.0);
                        }
                    } else {
                        this.fogLinear.value.set(0, 1, 0, 0);
                    }
                }
                // Cutaway roof box
                const cut = R._cutawayUniforms;
                if (cut && cut.rrCutTop && cut.rrCutBox) {
                    this.cutTop.value = cut.rrCutTop.value;
                    const b = cut.rrCutBox.value;
                    if (b) {
                        if (b.isVector4) this.cutBox.value.copy(b);
                        else this.cutBox.value.set(b[0], b[1], b[2], b[3]);
                    }
                } else {
                    this.cutTop.value = 1e9;
                }
                // Multi-level opening & sky window cuts (Reactor3D.Levels.cutUniforms)
                const lc = R.Levels && typeof R.Levels.cutUniforms === "function" ? R.Levels.cutUniforms() : null;
                if (lc && lc.rrLvlCount && lc.rrLvlBox && lc.rrLvlBand) {
                    const n = Math.min(this.MAX_LVL_CUTS, lc.rrLvlCount.value | 0);
                    this.lvlCount.value = n;
                    const bx = lc.rrLvlBox.value, bd = lc.rrLvlBand.value;
                    for (let i = 0; i < n; i++) {
                        if (bx) {
                            if (bx[i] && bx[i].isVector4) this._lvlBoxes[i].copy(bx[i]);
                            else if (bx.length >= i * 4 + 4) this._lvlBoxes[i].set(bx[i * 4], bx[i * 4 + 1], bx[i * 4 + 2], bx[i * 4 + 3]);
                        }
                        if (bd) {
                            if (bd[i] && bd[i].isVector4) this._lvlBands[i].copy(bd[i]);
                            else if (bd.length >= i * 4 + 4) this._lvlBands[i].set(bd[i * 4], bd[i * 4 + 1], bd[i * 4 + 2], bd[i * 4 + 3]);
                        }
                    }
                    if (lc.rrLvlOver && lc.rrLvlOver.value) {
                        const ov = lc.rrLvlOver.value;
                        if (ov.isVector2) this.lvlOver.value.copy(ov);
                        else this.lvlOver.value.set(ov[0], ov[1]);
                    } else {
                        this.lvlOver.value.set(1e9, 0);
                    }
                    if (lc.rrLvlRoom && lc.rrLvlRoom.value) {
                        const rm = lc.rrLvlRoom.value;
                        if (rm.isVector4) this.lvlRoom.value.copy(rm);
                        else this.lvlRoom.value.set(rm[0], rm[1], rm[2], rm[3]);
                    } else {
                        this.lvlRoom.value.set(-1e9, -1e9, 1e9, 1e9);
                    }
                    if (lc.rrLvlRock && lc.rrLvlRock.value) {
                        const rk = lc.rrLvlRock.value;
                        if (rk.isVector2) this.lvlRock.value.copy(rk);
                        else this.lvlRock.value.set(rk[0], rk[1]);
                    } else {
                        this.lvlRock.value.set(1e9, -1e9);
                    }
                } else {
                    this.lvlCount.value = 0;
                    this.lvlOver.value.set(1e9, 0);
                    this.lvlRoom.value.set(-1e9, -1e9, 1e9, 1e9);
                    this.lvlRock.value.set(1e9, -1e9);
                }
                // Water volumes (up to 4 bounded X/Z water sheets — prevents elevated ponds/waterfalls from tinting outside terrain!)
                const wv = R._waterVolumeUniforms;
                if (wv && wv.rrWaterCount && wv.rrWaterCount.value > 0 && wv.rrWaterBox && wv.rrWaterLevel && wv.rrWaterFog) {
                    const wc = Math.min(this.MAX_WATER_VOLS, wv.rrWaterCount.value | 0);
                    this.waterCount.value = wc;
                    const wb = wv.rrWaterBox.value;
                    const wl = wv.rrWaterLevel.value;
                    const wf = wv.rrWaterFog.value;
                    let maxL = -1e6;
                    for (let i = 0; i < wc; i++) {
                        if (wb && wb[i]) {
                            if (wb[i].isVector4) this._waterBoxes[i].copy(wb[i]);
                            else this._waterBoxes[i].set(wb[i][0], wb[i][1], wb[i][2], wb[i][3]);
                        }
                        const lv = (wl && i < wl.length) ? Number(wl[i]) : -1e6;
                        this._waterLevels[i] = lv;
                        if (lv > maxL) maxL = lv;
                        const o = i * 4;
                        if (wf && o + 3 < wf.length) {
                            this._waterFogs[i].set(wf[o], wf[o + 1], wf[o + 2], wf[o + 3]);
                        } else {
                            this._waterFogs[i].set(0.08, 0.25, 0.42, 0.0);
                        }
                    }
                    this.waterMaxLevel.value = maxL;
                } else {
                    this.waterCount.value = 0;
                    this.waterMaxLevel.value = -1e6;
                }
                // Screen tone from RPG Maker $gameScreen (for zero-copy direct compositing)
                if (typeof root.$gameScreen !== "undefined" && root.$gameScreen && typeof root.$gameScreen.tone === "function") {
                    const t = root.$gameScreen.tone();
                    if (t && t.length >= 4) {
                        this.tone.value.set(t[0] / 255, t[1] / 255, t[2] / 255, t[3] / 255);
                        this.toneActive.value = (Math.abs(t[0]) + Math.abs(t[1]) + Math.abs(t[2]) + Math.abs(t[3])) > 0.001 ? 1.0 : 0.0;
                    }
                } else {
                    this.tone.value.set(0, 0, 0, 0);
                    this.toneActive.value = 0.0;
                }
                // Sync foliage fade/rank-thinning distances with FOLIAGE_LOD & Quality.foliageReach()
                if (this.folFade && R.FOLIAGE_LOD) {
                    const fl = (R.isWeakGpu && R.isWeakGpu()) ? R.FOLIAGE_LOD.weak : R.FOLIAGE_LOD.full;
                    const reach = (R.Quality && typeof R.Quality.foliageReach === "function") ? R.Quality.foliageReach() : 1;
                    const share = (R.Quality && typeof R.Quality.foliageShare === "function") ? R.Quality.foliageShare() : 1;
                    const farF = Math.max(16, (fl.far || 72) * reach);
                    const nearF = Math.max(10, Math.min(farF - 8, (fl.near || 26) * reach));
                    const scaleF = Math.max(0.1, (fl.scale || 1) * share);
                    this.folFade.value.set(nearF, farF, scaleF, 0.08);
                }
                this.time.value = (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
            },

            /** Sample the average linear RGB of a sky dome texture's horizon band ONCE and cache on the texture. */
            _sampleSkyHorizon(skyMesh) {
                const fallback = [0.42, 0.58, 0.78];
                const mat = skyMesh && skyMesh.material;
                const tex = mat && mat.map;
                if (!tex) return fallback;
                if (tex.__rrHorizonLin) return tex.__rrHorizonLin;
                const img = tex.image;
                if (!img || !img.width || !img.height || (img.tagName === "IMG" && !img.complete)) return fallback;
                try {
                    const c = this._horCanvas || (this._horCanvas = (typeof document !== "undefined" ? document.createElement("canvas") : null));
                    if (!c) return fallback;
                    c.width = 16; c.height = 1;
                    const ctx = c.getContext("2d", { willReadFrequently: true });
                    if (!ctx) return fallback;
                    // Sample the horizon band just above the equator (y = 0.48..0.54) so haze matches the sky meeting terrain
                    const sy = Math.floor(img.height * 0.48);
                    const sh = Math.max(1, Math.floor(img.height * 0.08));
                    ctx.drawImage(img, 0, sy, img.width, sh, 0, 0, 16, 1);
                    const px = ctx.getImageData(0, 0, 16, 1).data;
                    let lr = 0, lg = 0, lb = 0;
                    for (let i = 0; i < 64; i += 4) {
                        lr += Math.pow(px[i] / 255, 2.2);
                        lg += Math.pow(px[i + 1] / 255, 2.2);
                        lb += Math.pow(px[i + 2] / 255, 2.2);
                    }
                    lr /= 16; lg /= 16; lb /= 16;
                    // Slight atmospheric desaturation/softening so cloud contrast never creates harsh tinting
                    const lum = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
                    const out = [
                        Math.max(0.02, Math.min(0.95, lr * 0.82 + lum * 0.18)),
                        Math.max(0.02, Math.min(0.95, lg * 0.82 + lum * 0.18)),
                        Math.max(0.02, Math.min(0.95, lb * 0.82 + lum * 0.18))
                    ];
                    tex.__rrHorizonLin = out;
                    return out;
                } catch (e) {
                    tex.__rrHorizonLin = fallback;
                    return fallback;
                }
            }
        },

        //---------------------------------------------------------------------
        // WebGPU Seamless Split Static + Dynamic Sun Shadow Pipeline
        // - In-Game Static (1536px / 144 tiles, forward-biased +37 tiles -> ~109 tiles ahead, wide 15% dissolve):
        //   trees, buildings, rocks, bushes, parked vehicles. Re-baked ONLY on map change, >26-tile travel,
        //   sun shift, or arrival settle -> 0.00 ms/frame steady-state!
        // - In-Game Dynamic (768px / 52 tiles, forward-biased +12 tiles -> ~38 tiles ahead):
        //   skinned characters & actively moving vehicles (<0.4 ms).
        // - 3D Editor: centered directly on `mapEditor3D.view.target` with zoom-adaptive span (88..240 tiles),
        //   casting ALL static + character/event shadows seamlessly at every zoom level!
        //---------------------------------------------------------------------
        Shadows: {
            _target: null,
            _dynTarget: null,
            _camera: null,
            _dynCamera: null,
            _depthMat: null,
            _size: 1536,
            _span: 160,
            _curSpan: 160,
            _dynSize: 768,
            _dynSpan: 56,
            _curDynSpan: 56,
            _frame: 0,
            _lastStaticFrame: -100,
            _lastDynFrame: -100,
            _lastScene: null,
            _staticX: 1e9,
            _staticY: 1e9,
            _staticZ: 1e9,
            _staticSpan: 0,
            _staticDx: 0,
            _staticDy: 1,
            _staticDz: 0,
            _staticBatchGen: -1,
            _staticInstGen: -1,
            _staticEdHash: -1,
            _dynX: 1e9,
            _dynZ: 1e9,
            _bakedStaticThisFrame: false,
            _enabled: true,

            ensure() {
                if (this._target && this._dynTarget) return true;
                const T = root.THREE;
                if (!T || !T.RenderTarget || !T.DepthTexture) return false;
                if (R.isWeakGpu && R.isWeakGpu()) {
                    this._size = 1024; this._span = 112;
                    this._dynSize = 512; this._dynSpan = 40;
                }
                this._curSpan = this._span;
                this._curDynSpan = this._dynSpan;
                const makeDepthTarget = (size, name) => {
                    const dt = new T.DepthTexture(size, size);
                    dt.name = name;
                    dt.minFilter = T.LinearFilter;
                    dt.magFilter = T.LinearFilter;
                    dt.compareFunction = T.LessEqualCompare;
                    return new T.RenderTarget(size, size, {
                        count: 0,
                        depthBuffer: true,
                        stencilBuffer: false,
                        depthTexture: dt
                    });
                };
                if (!this._target) this._target = makeDepthTarget(this._size, "RR Sun Static Depth");
                if (!this._dynTarget) this._dynTarget = makeDepthTarget(this._dynSize, "RR Sun Dynamic Depth");
                const halfS = this._span * 0.5;
                this._camera = new T.OrthographicCamera(-halfS, halfS, halfS, -halfS, 1, 420);
                if (T.WebGPUCoordinateSystem !== undefined) this._camera.coordinateSystem = T.WebGPUCoordinateSystem;
                this._camera.updateProjectionMatrix();
                const halfD = this._dynSpan * 0.5;
                this._dynCamera = new T.OrthographicCamera(-halfD, halfD, halfD, -halfD, 1, 240);
                if (T.WebGPUCoordinateSystem !== undefined) this._dynCamera.coordinateSystem = T.WebGPUCoordinateSystem;
                this._dynCamera.updateProjectionMatrix();
                // Authentic Three.js r188 ShadowPassMaterial (`isShadowPassMaterial = true`): pure depth-only pass,
                // zero colorNode copying, zero depth read/write hazard, and minimal pipeline count.
                const TSL = T.TSL;
                this._depthMat = new T.NodeMaterial();
                this._depthMat.colorNode = TSL ? TSL.vec4(0, 0, 0, 1) : null;
                this._depthMat.isShadowPassMaterial = true;
                this._depthMat.name = "RRSunShadowMaterial";
                this._depthMat.blending = T.NoBlending;
                this._depthMat.fog = false;
                if (WGPU.Materials && WGPU.Materials._attachFastObserver) WGPU.Materials._attachFastObserver(this._depthMat);
                const self = this;
                this._staticRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    if (object.castShadow === true && !self.isDynamicCaster(object)) {
                        self._activeRenderer.renderObject(object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId);
                    }
                };
                this._dynRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    if (object.castShadow === true && self.isDynamicCaster(object)) {
                        self._activeRenderer.renderObject(object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId);
                    }
                };
                this._allRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    if (object.castShadow === true) {
                        self._activeRenderer.renderObject(object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId);
                    }
                };
                return true;
            },

            /** True for skinned characters and actively moving vehicles/props; false for static trees, buildings, rocks, bushes, and parked vehicles. */
            isDynamicCaster(obj) {
                if (!obj) return false;
                if (obj.isSkinnedMesh) return true;
                const ud = obj.userData;
                if (ud && (ud.rrStillInstances || ud.rrStillParts || ud.rrBatch || ud.pieces
                    || ud.rrBushChunk !== undefined || ud.reactorShadowCaster === "static")) return false;
                let p = obj;
                for (let d = 0; d < 5 && p; d++, p = p.parent) {
                    const pud = p.userData;
                    if (pud && pud.rrHolder) return !pud.rrHolder.stillNow;
                    if (p.name === "pieces" || p.name === "foliage") return false;
                }
                return false;
            },

            depthTexture() {
                return this._target ? this._target.depthTexture : null;
            },

            dynDepthTexture() {
                return this._dynTarget ? this._dynTarget.depthTexture : null;
            },

            _focusOf(camera) {
                let fx = camera.position.x, fy = 0, fz = camera.position.z, used = false, inEditor = false, edDist = 24, ed = null;
                if (typeof root.$gamePlayer !== "undefined" && root.$gamePlayer) {
                    const px = root.$gamePlayer._realX || 0, pz = root.$gamePlayer._realY || 0;
                    if (Math.hypot(px - camera.position.x, pz - camera.position.z) < 75) {
                        fx = px; fz = pz;
                        if (typeof R.groundHeightAt === "function" && root.$dataMap) {
                            fy = R.groundHeightAt(root.$dataMap, fx, fz) || 0;
                        }
                        used = true;
                    }
                }
                if (!used && root.reactor && root.reactor.mapEditor3D) {
                    ed = root.reactor.mapEditor3D;
                    const t = (ed.view && ed.view.target) || ed.target;
                    if (t) {
                        fx = (t.x || 0) + 0.5;
                        fy = t.y || 0;
                        fz = (t.z || 0) + 0.5;
                        edDist = Math.max(8, Number(ed.view && ed.view.distance) || 24);
                        inEditor = true;
                        used = true;
                    }
                }
                const fwd = this._tmpFwd || (this._tmpFwd = new root.THREE.Vector3());
                camera.getWorldDirection(fwd);
                const hLen = Math.hypot(fwd.x, fwd.z);
                const fwdX = hLen > 1e-4 ? fwd.x / hLen : 0;
                const fwdZ = hLen > 1e-4 ? fwd.z / hLen : 0;
                if (!used) {
                    fx = camera.position.x + fwd.x * 16;
                    fy = Math.max(0, camera.position.y + fwd.y * 16);
                    fz = camera.position.z + fwd.z * 16;
                }
                return { fx, fy, fz, fwdX, fwdZ, inEditor, edDist, ed };
            },

            _renderDepthPass(renderer, scene, cam, target, renderFn, cullDynamic) {
                const hidden = [];
                const hideNode = node => { if (node && node.visible) { node.visible = false; hidden.push(node); } };
                const ud = scene.userData;
                if (ud) {
                    hideNode(ud.rrLightBodies);
                    hideNode(ud.rrSkyMesh);
                }
                const st = WGPU.Materials._sceneState.get(scene);
                if (st && st.noShadow && st.noShadow.length) {
                    for (let i = 0; i < st.noShadow.length; i++) hideNode(st.noShadow[i]);
                }
                for (let i = 0, ch = scene.children; i < ch.length; i++) {
                    const c = ch[i];
                    if (!c || !c.visible) continue;
                    const nm = c.name || "";
                    const cud = c.userData;
                    if (nm === "sky" || nm === "water" || nm === "lights"
                        || (cullDynamic && nm !== "character-models")
                        || (cud && (cud.rrSky || cud.rrLightBodies || cud.water || cud.rrWater || cud.reactorEffectQuad))) {
                        hideNode(c);
                    }
                }
                const prevOverride = scene.overrideMaterial;
                const prevTarget = renderer.getRenderTarget();
                const prevBg = scene.background;
                const prevAuto = scene.matrixWorldAutoUpdate;
                const prevRenderObjFn = typeof renderer.getRenderObjectFunction === "function" ? renderer.getRenderObjectFunction() : null;
                const instHidden = R.InstanceCull && typeof R.InstanceCull.hide === "function" ? R.InstanceCull.hide(scene, cam) : null;
                try {
                    if (prevAuto) { scene.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false; }
                    scene.overrideMaterial = this._depthMat;
                    scene.background = null;
                    this._activeRenderer = renderer;
                    if (typeof renderer.setRenderObjectFunction === "function" && renderFn) {
                        renderer.setRenderObjectFunction(renderFn);
                    }
                    renderer.setRenderTarget(target);
                    renderer.clearDepth();
                    const drawSh = () => renderer.render(scene, cam);
                    if (R.SkeletonUpdates && typeof R.SkeletonUpdates.still === "function") R.SkeletonUpdates.still(drawSh);
                    else drawSh();
                    return true;
                } catch (error) {
                    this._enabled = false;
                    console.warn("RPG Reactor WebGPU shadow pass disabled:", error);
                    return false;
                } finally {
                    if (typeof renderer.setRenderObjectFunction === "function") renderer.setRenderObjectFunction(prevRenderObjFn);
                    this._activeRenderer = null;
                    scene.matrixWorldAutoUpdate = prevAuto;
                    if (instHidden && R.InstanceCull && typeof R.InstanceCull.show === "function") R.InstanceCull.show(instHidden);
                    for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
                    scene.overrideMaterial = prevOverride;
                    scene.background = prevBg;
                    renderer.setRenderTarget(prevTarget);
                }
            },

            update(renderer, scene, camera, staticOnly) {
                this._bakedStaticThisFrame = false;
                const sn = WGPU.SceneNodes;
                if (!this._enabled || !renderer || !scene || !camera || !(sn.keyIsSun.value > 0.5) || !(sn.sunShade.value > 0.001)) {
                    sn.sunShadowEnabled.value = 0;
                    sn.sunDynEnabled.value = 0;
                    return;
                }
                if (!this.ensure()) { sn.sunShadowEnabled.value = 0; sn.sunDynEnabled.value = 0; return; }
                const gFrameSh = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const sceneChanged = this._lastScene !== scene;
                // On intermediate 144 Hz refreshes (same 60 Hz logic frame & scene), neither static nor dynamic
                // casters moved — keep existing shadow maps active in O(1)!
                if (!sceneChanged && !staticOnly && gFrameSh > 0 && this._lastShadowLogicFrame === gFrameSh && this._lastInEditor === false) {
                    sn.sunShadowEnabled.value = 1;
                    sn.sunDynEnabled.value = this._lastDynOk ? 1 : 0;
                    return;
                }
                this._frame++;

                const { fx, fy, fz, fwdX, fwdZ, inEditor, edDist, ed } = this._focusOf(camera);
                this._lastInEditor = inEditor;
                if (!inEditor && gFrameSh > 0) this._lastShadowLogicFrame = gFrameSh;
                const dir = sn.keyDir.value;
                const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
                const dx = dir.x / len, dy = Math.max(0.18, dir.y / len), dz = dir.z / len;

                // Center static shadow frustum around the player (80 tiles in ALL 360° directions) so rotating the
                // camera NEVER shifts the frustum or triggers full-world static shadow re-bakes!
                // In the 3D Editor, use 2 wide zoom tiers (144 / 240 tiles) + 25% pan threshold so smooth zooming
                // and panning NEVER re-bakes 1,000+ prop shadows on every wheel notch!
                const effSpan = inEditor
                    ? (edDist > 75 ? 240 : 144)
                    : this._span;
                const targetX = fx;
                const targetZ = fz;

                const batchGen = (R.DrawBatches && R.DrawBatches._buildGen) | 0;
                const instGen = (R.StillInstances && R.StillInstances._buildGen) | 0;
                const edHash = inEditor && ed
                    ? (((ed.propGroup && ed.propGroup.children.length) | 0) * 1009 + ((ed.eventGroup && ed.eventGroup.children.length) | 0))
                    : 0;
                const staticTexel = effSpan / this._size;
                sn.sunShadowNormalOffset.value = staticTexel * 1.35;
                const moveThresh = inEditor ? (effSpan * 0.25) : (effSpan * 0.22);
                const staticMoved = Math.hypot(targetX - this._staticX, targetZ - this._staticZ) > moveThresh
                    || Math.abs(fy - this._staticY) > 16.0
                    || Math.abs(effSpan - this._staticSpan) > 1.0;
                const sunMoved = (dx * this._staticDx + dy * this._staticDy + dz * this._staticDz) < 0.9992;
                const edChanged = inEditor && (this._frame - this._lastStaticFrame) >= 12
                    && (edHash !== this._staticEdHash || batchGen !== this._staticBatchGen || instGen !== this._staticInstGen);
                // Re-bake static shadows once after initial arrival DrawBatches finish forming, on a quiet frame
                // (never re-bake purely for StillInstances pooling — pooled instances sit at identical world positions!).
                const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? root.Graphics.frameCount : 0;
                const quietForSettle = !(R.Neighbors && gFrame > 0 && R.Neighbors._builtAt === gFrame);
                const arrivalSettle = !inEditor && !this._staticSettled && quietForSettle && (this._frame - this._lastStaticFrame) >= 50
                    && (batchGen !== this._staticBatchGen);
                const needStatic = sceneChanged || staticMoved || sunMoved || edChanged || arrivalSettle;

                if (needStatic) {
                    const sx = Math.round(targetX / staticTexel) * staticTexel;
                    const sz = Math.round(targetZ / staticTexel) * staticTexel;
                    const cam = this._camera;
                    if (root.THREE.WebGPUCoordinateSystem !== undefined) cam.coordinateSystem = root.THREE.WebGPUCoordinateSystem;
                    const pull = Math.max(165, Math.min(260, (camera.position.y - fy) + 125));
                    const farPlane = Math.max(420, pull * 2.4);
                    if (Math.abs(this._curSpan - effSpan) > 0.5 || Math.abs(cam.far - farPlane) > 10) {
                        const halfS = effSpan * 0.5;
                        cam.left = -halfS; cam.right = halfS; cam.top = halfS; cam.bottom = -halfS;
                        cam.far = farPlane;
                        cam.updateProjectionMatrix();
                        this._curSpan = effSpan;
                    }
                    cam.position.set(sx + dx * pull, fy + dy * pull, sz + dz * pull);
                    cam.lookAt(sx, fy, sz);
                    cam.updateMatrixWorld();
                    sn.sunShadowMatrix.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
                    const passFn = inEditor ? this._allRenderFn : this._staticRenderFn;
                    if (this._renderDepthPass(renderer, scene, cam, this._target, passFn, false)) {
                        if (sceneChanged) this._staticSettled = !(R.DrawBatches && typeof R.DrawBatches.hasMore === "function" && R.DrawBatches.hasMore());
                        else if (arrivalSettle) this._staticSettled = true;
                        this._lastScene = scene;
                        this._lastStaticFrame = this._frame;
                        this._staticX = sx; this._staticY = fy; this._staticZ = sz;
                        this._staticSpan = effSpan;
                        this._staticDx = dx; this._staticDy = dy; this._staticDz = dz;
                        this._staticBatchGen = batchGen;
                        this._staticInstGen = instGen;
                        this._staticEdHash = edHash;
                        this._bakedStaticThisFrame = true;
                        sn.sunShadowEnabled.value = 1;
                    } else {
                        sn.sunShadowEnabled.value = 0;
                        sn.sunDynEnabled.value = 0;
                        return;
                    }
                    if (inEditor) {
                        sn.sunDynEnabled.value = 0;
                        return;
                    }
                    // Never stack both static and dynamic shadow passes in the same live frame; dynamic refreshes on the next frame (or immediately during arrival/sceneChanged)!
                    if (staticOnly || !sceneChanged) return;
                } else {
                    sn.sunShadowEnabled.value = 1;
                }

                if (inEditor) {
                    sn.sunDynEnabled.value = 0;
                    return;
                }
                if (staticOnly) return;

                // Dynamic shadow pass (characters + moving vehicles ONLY): centered 56-tile 360° frustum (28 tiles in
                // every direction) so orbiting the camera in place never shifts the frustum or spikes shadow passes.
                const dynTexel = this._dynSpan / this._dynSize;
                sn.sunDynNormalOffset.value = dynTexel * 1.35;
                const dSx = Math.round(fx / dynTexel) * dynTexel;
                const dSz = Math.round(fz / dynTexel) * dynTexel;
                const dynMoved = Math.hypot(dSx - this._dynX, dSz - this._dynZ) > dynTexel * 1.5;
                const playerMoving = !!(root.$gamePlayer && ((root.$gamePlayer.isMoving && root.$gamePlayer.isMoving()) || root.$gamePlayer._rrFree > 0));
                const dynActive = dynMoved || playerMoving;
                const dynAge = this._frame - this._lastDynFrame;
                const weakGpu = !!(R.isWeakGpu && R.isWeakGpu());
                const movePace = weakGpu ? 4 : 2;
                const idlePace = weakGpu ? 90 : 45;
                const needDyn = sceneChanged || (dynActive && dynAge >= movePace) || (!dynActive && dynAge >= idlePace);
                if (needDyn) {
                    const dCam = this._dynCamera;
                    if (root.THREE.WebGPUCoordinateSystem !== undefined) dCam.coordinateSystem = root.THREE.WebGPUCoordinateSystem;
                    const dPull = Math.max(90, Math.min(170, (camera.position.y - fy) + 80));
                    dCam.position.set(dSx + dx * dPull, fy + dy * dPull, dSz + dz * dPull);
                    dCam.lookAt(dSx, fy, dSz);
                    dCam.updateMatrixWorld();
                    sn.sunDynMatrix.value.multiplyMatrices(dCam.projectionMatrix, dCam.matrixWorldInverse);
                    if (this._renderDepthPass(renderer, scene, dCam, this._dynTarget, this._dynRenderFn, true)) {
                        this._lastDynFrame = this._frame;
                        this._dynX = dSx; this._dynZ = dSz;
                        this._lastDynOk = true;
                        sn.sunDynEnabled.value = 1;
                    } else {
                        this._lastDynOk = false;
                        sn.sunDynEnabled.value = 0;
                    }
                } else {
                    sn.sunDynEnabled.value = this._lastDynOk !== false ? 1 : 0;
                }
            }
        },

        //---------------------------------------------------------------------
        // WebGPU Environment Cube Probe (Real-World Reflections for Water & Vehicles)
        // Uses separate _renderTarget (RenderAttachment only) -> GPU copy -> _sampleTarget (TextureBinding only)
        // so there is NEVER a WebGPU read/write synchronization hazard, and stays 0.00 ms/frame steady-state!
        //---------------------------------------------------------------------
        EnvProbe: {
            _renderTarget: null,
            _sampleTarget: null,
            _camera: null,
            _size: 128,
            _face: 0,
            _capturedCount: 0,
            _frame: 0,
            _lastScene: null,
            _lastX: 1e9,
            _lastY: 1e9,
            _lastZ: 1e9,
            _capturing: false,
            _enabled: true,

            ensure() {
                if (this._sampleTarget && this._renderTarget) return true;
                const T = root.THREE;
                if (!T || !T.CubeRenderTarget || !T.CubeCamera) return false;
                this._renderTarget = new T.CubeRenderTarget(this._size, {
                    generateMipmaps: false,
                    minFilter: T.LinearFilter,
                    magFilter: T.LinearFilter
                });
                this._sampleTarget = new T.CubeRenderTarget(this._size, {
                    generateMipmaps: true,
                    minFilter: T.LinearMipmapLinearFilter,
                    magFilter: T.LinearFilter
                });
                this._camera = new T.CubeCamera(0.4, 300, this._renderTarget);
                // Render ONLY sky dome (outdoors: 1 draw call!) or room shell (indoors: ~6 draws) into the 128px
                // reflection cube: eliminates 100% of rgba8unorm terrain/PieceAtlas/building DXC shader compiles
                // and drops all 6 cube faces to <0.5 ms total behind arrival fades while preserving crisp sky & room reflections!
                const self = this;
                this._envRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    const oUd = object.userData;
                    const isSkyObj = object.name === "sky" || !!(oUd && (oUd.sky || oUd.rrSky || oUd.rrSkyDome));
                    const isRoomShell = !!(oUd && oUd.roomPiece && oUd.roomPiece !== "sky" && WGPU.SceneNodes && WGPU.SceneNodes.roomClip && WGPU.SceneNodes.roomClip.value > 0.5);
                    if (!isSkyObj && !isRoomShell) return;
                    self._activeRenderer.renderObject(object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId);
                };
                return true;
            },

            texture() {
                return this._sampleTarget ? this._sampleTarget.texture : null;
            },

            /** Capture 1 environment cube face (sky dome, clouds, mountains, trees, buildings) and copy to _sampleTarget. */
            update(renderer, scene, camera, forceFace) {
                const sn = WGPU.SceneNodes;
                if (!this._enabled || this._capturing || !renderer || !scene || !camera) return;
                if (!this.ensure()) return;
                this._frame++;
                if (this._lastScene !== scene) {
                    this._lastScene = scene;
                    this._face = 0;
                    this._capturedCount = 0;
                    this._lastX = 1e9;
                    sn.envProbeActive.value = 0.0;
                }
                let px = camera.position.x, py = Math.max(camera.position.y, 2.5), pz = camera.position.z;
                if (typeof root.$gamePlayer !== "undefined" && root.$gamePlayer) {
                    px = root.$gamePlayer._realX || px;
                    pz = root.$gamePlayer._realY || pz;
                    if (typeof R.groundHeightAt === "function" && root.$dataMap) {
                        py = (R.groundHeightAt(root.$dataMap, px, pz) || 0) + 2.2;
                    }
                }
                const moved = Math.hypot(px - this._lastX, py - this._lastY, pz - this._lastZ) > 80.0;
                const initialFilling = this._capturedCount < 6;
                // Capture all 6 faces behind arrival fade (or paced 1 face every 8 live frames if still filling,
                // skipping frames that just baked static shadows), then stay 0.00 ms/frame idle unless >80 tiles!
                if (!forceFace) {
                    if (WGPU.Shadows && WGPU.Shadows._bakedStaticThisFrame) return;
                    if (initialFilling) {
                        if ((this._frame % 8) !== 0) return;
                    } else {
                        if (!moved) return;
                        if ((this._frame % 30) !== 0) return;
                    }
                }
                const cube = this._camera;
                if (cube.coordinateSystem !== renderer.coordinateSystem && typeof cube.updateCoordinateSystem === "function") {
                    cube.coordinateSystem = renderer.coordinateSystem;
                    cube.updateCoordinateSystem();
                }
                cube.position.set(px, py, pz);
                cube.updateMatrixWorld(true);

                // Hide water, haze, light-bodies, character-models, foliage, and Effekseer quads during capture
                const hidden = [];
                const hideNode = node => { if (node && node.visible) { node.visible = false; hidden.push(node); } };
                const ud = scene.userData;
                if (ud) hideNode(ud.rrLightBodies);
                const st = WGPU.Materials._sceneState.get(scene);
                if (st && st.noEnv && st.noEnv.length) {
                    for (let i = 0; i < st.noEnv.length; i++) hideNode(st.noEnv[i]);
                }
                for (let i = 0, ch = scene.children; i < ch.length; i++) {
                    const c = ch[i];
                    if (!c || !c.visible) continue;
                    const nm = c.name || "";
                    const cud = c.userData;
                    if (nm === "water" || nm === "lights" || nm === "character-models" || nm === "foliage"
                        || (cud && (cud.rrFoliageGroup || cud.rrLightBodies || cud.water || cud.rrWater || cud.reactorEffectQuad))) {
                        hideNode(c);
                    }
                }
                const face = this._face;
                const faceCam = cube.children[face];
                const prevTarget = renderer.getRenderTarget();
                const prevFace = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
                const prevMip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
                const prevEnvOn = sn.envProbeActive.value;
                const prevRenderObjFn = typeof renderer.getRenderObjectFunction === "function" ? renderer.getRenderObjectFunction() : null;
                const instHidden = R.InstanceCull && typeof R.InstanceCull.hide === "function" ? R.InstanceCull.hide(scene, faceCam) : null;
                this._capturing = true;
                try {
                    // Ensure _sampleTarget GPU texture exists before copying into it
                    if (typeof renderer.initTexture === "function") renderer.initTexture(this._sampleTarget.texture);
                    // Disable sampling during probe render (also zero hazard since _renderTarget is never bound as TextureBinding!)
                    sn.envProbeActive.value = 0.0;
                    this._renderTarget.texture.mipmapsAutoUpdate = false;
                    this._activeRenderer = renderer;
                    if (typeof renderer.setRenderObjectFunction === "function" && this._envRenderFn) {
                        renderer.setRenderObjectFunction(this._envRenderFn);
                    }
                    renderer.setRenderTarget(this._renderTarget, face, 0);
                    renderer.render(scene, faceCam);
                    // GPU-to-GPU blit of the rendered cube face into _sampleTarget (0.005 ms, zero hazard)
                    const backend = renderer.backend;
                    const dev = backend && backend.device;
                    const srcData = backend && typeof backend.get === "function" ? backend.get(this._renderTarget.texture) : null;
                    const dstData = backend && typeof backend.get === "function" ? backend.get(this._sampleTarget.texture) : null;
                    if (dev && srcData && srcData.texture && dstData && dstData.texture) {
                        const enc = dev.createCommandEncoder({ label: "rrEnvProbeCopy" });
                        enc.copyTextureToTexture(
                            { texture: srcData.texture, mipLevel: 0, origin: { x: 0, y: 0, z: face } },
                            { texture: dstData.texture, mipLevel: 0, origin: { x: 0, y: 0, z: face } },
                            { width: this._size, height: this._size, depthOrArrayLayers: 1 }
                        );
                        dev.queue.submit([enc.finish()]);
                        if (face === 5 && typeof backend.generateMipmaps === "function") {
                            backend.generateMipmaps(this._sampleTarget.texture);
                        }
                    }
                    this._face = (face + 1) % 6;
                    if (this._capturedCount < 6) this._capturedCount++;
                    if (this._face === 0) {
                        this._lastX = px; this._lastY = py; this._lastZ = pz;
                    }
                    sn.envProbeActive.value = this._capturedCount >= 6 ? 1.0 : prevEnvOn;
                } catch (error) {
                    this._enabled = false;
                    sn.envProbeActive.value = 0.0;
                    console.warn("RPG Reactor WebGPU EnvProbe disabled:", error);
                } finally {
                    if (typeof renderer.setRenderObjectFunction === "function") renderer.setRenderObjectFunction(prevRenderObjFn);
                    this._activeRenderer = null;
                    this._capturing = false;
                    if (instHidden && R.InstanceCull && typeof R.InstanceCull.show === "function") R.InstanceCull.show(instHidden);
                    for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
                    renderer.setRenderTarget(prevTarget, prevFace, prevMip);
                }
            }
        },

        //---------------------------------------------------------------------
        // Native WebGPU Planar Mirrors (Zero-Hazard Dual-Target Blit, Lazy-Only)
        //---------------------------------------------------------------------
        PlanarMirror: {
            _enabled: true,
            _capturing: false,
            _size: 512,
            _render: [null, null],
            _sample: [null, null],
            _cams: [null, null],
            _dummyTex: null,

            sampleTexture(slot) {
                const T = root.THREE;
                if (!this._sample[slot] && T) {
                    if (!this._dummyTex) {
                        const d = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, T.RGBAFormat);
                        d.needsUpdate = true;
                        this._dummyTex = d;
                    }
                    const rt = new T.RenderTarget(this._size, this._size, {
                        depthBuffer: false,
                        stencilBuffer: false,
                        minFilter: T.LinearFilter,
                        magFilter: T.LinearFilter,
                        generateMipmaps: false,
                        colorSpace: T.SRGBColorSpace
                    });
                    this._sample[slot] = rt;
                }
                return this._sample[slot] ? this._sample[slot].texture : this._dummyTex;
            },

            _ensureSlot(slot) {
                const T = root.THREE;
                if (!T || !T.RenderTarget) return false;
                if (!this._render[slot]) {
                    this._render[slot] = new T.RenderTarget(this._size, this._size, {
                        depthBuffer: true,
                        stencilBuffer: false,
                        minFilter: T.LinearFilter,
                        magFilter: T.LinearFilter,
                        generateMipmaps: false,
                        colorSpace: T.SRGBColorSpace
                    });
                }
                if (!this._sample[slot]) this.sampleTexture(slot);
                if (!this._cams[slot]) {
                    const c = new T.PerspectiveCamera(50, 1, 0.1, 400);
                    c.layers.mask = 1;
                    this._cams[slot] = c;
                }
                return true;
            },

            update(renderer, scene, camera) {
                const sn = WGPU.SceneNodes;
                if (!sn || !sn._ready) return;
                if (!this._enabled || this._capturing || WGPU.EnvProbe._capturing || !renderer || !scene || !camera || !camera.isPerspectiveCamera) {
                    sn.mirrorOn0.value = 0.0;
                    sn.mirrorOn1.value = 0.0;
                    return;
                }
                const ss = typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene._spriteset;
                const ms = ss && ss._reactor3d && ss._reactor3d.scene;
                if (!ms || typeof ms.scene !== "function" || ms.scene() !== scene || typeof ms.mirrorCandidates !== "function") {
                    sn.mirrorOn0.value = 0.0;
                    sn.mirrorOn1.value = 0.0;
                    return;
                }
                const raw = ms.mirrorCandidates(camera);
                if (!raw || !raw.length) {
                    sn.mirrorOn0.value = 0.0;
                    sn.mirrorOn1.value = 0.0;
                    return;
                }
                const T = root.THREE;
                const S = this._scratch || (this._scratch = {
                    camPos: new T.Vector3(), normal: new T.Vector3(), point: new T.Vector3(),
                    view: new T.Vector3(), look: new T.Vector3(), target: new T.Vector3(),
                    rot: new T.Matrix4(), nMat: new T.Matrix3(), box: new T.Box3(),
                    plane: new T.Plane(), clip: new T.Vector4(), q: new T.Vector4(),
                    frustum: new T.Frustum(), vp: new T.Matrix4(), bias: new T.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
                });
                camera.updateMatrixWorld(true);
                S.camPos.setFromMatrixPosition(camera.matrixWorld);
                S.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
                S.frustum.setFromProjectionMatrix(S.vp);

                const planes = [];
                for (let i = 0; i < raw.length; i++) {
                    const obj = raw[i];
                    if (!obj || !obj.visible || (obj.userData && (obj.userData.water || obj.userData.rrMirrorPlane))) continue;
                    const panels = typeof R.mirrorPanels === "function" ? R.mirrorPanels(obj) : null;
                    if (!panels || !panels.length) continue;
                    if (obj.userData.pieceChunk === undefined && panels.flatShare < (R.MIRROR_FLAT_SHARE || 0.5)) continue;
                    S.nMat.getNormalMatrix(obj.matrixWorld);
                    for (let j = 0; j < panels.length; j++) {
                        const pnl = panels[j];
                        const n = pnl.normal.clone().applyMatrix3(S.nMat).normalize();
                        const p = pnl.normal.clone().multiplyScalar(pnl.d).applyMatrix4(obj.matrixWorld);
                        const side = S.camPos.clone().sub(p).dot(n);
                        if (side <= 0.05) continue;
                        const wb = S.box.copy(pnl.box).applyMatrix4(obj.matrixWorld);
                        if (!S.frustum.intersectsBox(wb)) continue;
                        const d = n.dot(p);
                        // Deduplicate coplanar panels across adjacent wall chunks
                        let dup = false;
                        for (let k = 0; k < planes.length; k++) {
                            if (planes[k].n.dot(n) > 0.995 && Math.abs(planes[k].d - d) < 0.25) {
                                planes[k].area += pnl.area || 1;
                                dup = true;
                                break;
                            }
                        }
                        if (!dup) planes.push({ n, p, d, side, area: pnl.area || 1, score: (pnl.area || 1) / Math.max(1.0, side) });
                    }
                }
                if (!planes.length) {
                    sn.mirrorOn0.value = 0.0;
                    sn.mirrorOn1.value = 0.0;
                    return;
                }
                planes.sort((a, b) => b.score - a.score);
                const count = Math.min(2, planes.length);

                const prevTarget = renderer.getRenderTarget();
                const prevFace = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
                const prevMip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
                const prevM0 = sn.mirrorOn0.value, prevM1 = sn.mirrorOn1.value;
                this._capturing = true;
                try {
                    sn.mirrorOn0.value = 0.0;
                    sn.mirrorOn1.value = 0.0;
                    const backend = renderer.backend;
                    const dev = backend && backend.device;
                    for (let slot = 0; slot < count; slot++) {
                        if (!this._ensureSlot(slot)) continue;
                        const pl = planes[slot];
                        const cam = this._cams[slot];
                        S.rot.extractRotation(camera.matrixWorld);
                        S.view.subVectors(pl.p, S.camPos).reflect(pl.n).negate().add(pl.p);
                        S.look.set(0, 0, -1).applyMatrix4(S.rot).add(S.camPos);
                        S.target.subVectors(pl.p, S.look).reflect(pl.n).negate().add(pl.p);
                        cam.position.copy(S.view);
                        cam.up.set(0, 1, 0).applyMatrix4(S.rot).reflect(pl.n);
                        cam.lookAt(S.target);
                        cam.fov = camera.fov;
                        cam.aspect = camera.aspect;
                        cam.near = camera.near;
                        cam.far = camera.far;
                        cam.updateProjectionMatrix();
                        cam.updateMatrixWorld(true);
                        const matU = slot === 0 ? sn.mirrorMat0.value : sn.mirrorMat1.value;
                        matU.copy(S.bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
                        // Oblique near-plane clipping in WebGPU [0, 1] NDC so geometry behind the mirror plane is hardware-clipped
                        S.plane.setFromNormalAndCoplanarPoint(pl.n, pl.p).applyMatrix4(cam.matrixWorldInverse);
                        S.clip.set(S.plane.normal.x, S.plane.normal.y, S.plane.normal.z, S.plane.constant);
                        const e = cam.projectionMatrix.elements;
                        S.q.set(
                            (Math.sign(S.clip.x) + e[8]) / e[0],
                            (Math.sign(S.clip.y) + e[9]) / e[5],
                            -1.0,
                            (1.0 + e[10]) / e[14]
                        );
                        const dotQ = S.clip.dot(S.q);
                        if (Math.abs(dotQ) > 1e-5) {
                            // Map mirror plane to z_ndc = 0 (WebGPU near) and far corner q to z_ndc = 1 (WebGPU far)
                            const sc = 1.0 / dotQ;
                            e[2] = S.clip.x * sc;
                            e[6] = S.clip.y * sc;
                            e[10] = S.clip.z * sc + 0.002;
                            e[14] = S.clip.w * sc;
                            cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
                        }
                        if (typeof renderer.initTexture === "function") renderer.initTexture(this._sample[slot].texture);
                        renderer.setRenderTarget(this._render[slot]);
                        renderer.render(scene, cam);
                        const srcData = backend && typeof backend.get === "function" ? backend.get(this._render[slot].texture) : null;
                        const dstData = backend && typeof backend.get === "function" ? backend.get(this._sample[slot].texture) : null;
                        if (dev && srcData && srcData.texture && dstData && dstData.texture) {
                            const enc = dev.createCommandEncoder({ label: "rrMirrorCopy" + slot });
                            enc.copyTextureToTexture(
                                { texture: srcData.texture, mipLevel: 0, origin: { x: 0, y: 0, z: 0 } },
                                { texture: dstData.texture, mipLevel: 0, origin: { x: 0, y: 0, z: 0 } },
                                { width: this._size, height: this._size, depthOrArrayLayers: 1 }
                            );
                            dev.queue.submit([enc.finish()]);
                        }
                        if (slot === 0) {
                            sn.mirrorPlane0.value.set(pl.n.x, pl.n.y, pl.n.z, pl.d);
                            sn.mirrorOn0.value = 1.0;
                        } else {
                            sn.mirrorPlane1.value.set(pl.n.x, pl.n.y, pl.n.z, pl.d);
                            sn.mirrorOn1.value = 1.0;
                        }
                    }
                    if (count < 2) sn.mirrorOn1.value = 0.0;
                } catch (err) {
                    this._enabled = false;
                    sn.mirrorOn0.value = 0.0;
                    sn.mirrorOn1.value = 0.0;
                    console.warn("RPG Reactor WebGPU PlanarMirror disabled:", err);
                } finally {
                    if (typeof renderer.setRenderObjectFunction === "function") renderer.setRenderObjectFunction(prevRenderObjFn);
                    this._activeRenderer = null;
                    this._capturing = false;
                    renderer.setRenderTarget(prevTarget, prevFace, prevMip);
                    if (this._enabled === false) { sn.mirrorOn0.value = 0.0; sn.mirrorOn1.value = 0.0; }
                    else if (count === 0) { sn.mirrorOn0.value = prevM0; sn.mirrorOn1.value = prevM1; }
                }
            }
        },

        //---------------------------------------------------------------------
        // Modular TSL Material Compiler (Replaces 21 GLSL onBeforeCompile Hooks)
        //---------------------------------------------------------------------
        Materials: {
            _cache: new WeakMap(),
            _archetypes: new Map(),
            _layeredArchetypes: new Map(),
            _groundArchetypes: new Map(),
            _pieceAtlasArchetypes: new Map(),
            _foliagePosNode: null,
            _foliageColorNode: null,
            _bushPosNode: null,
            _bushColorNode: null,
            _srgbOutFn: null,
            /**
             * Enable Three.js r188's NodeMaterialObserver static-refresh fast path on shared TSL materials:
             * Because our global per-frame uniforms live in SceneNodes' shared renderGroup (updated once per
             * render via SHARED) and mediumpModelViewMatrix = cameraViewMatrix * modelWorldMatrix on GPU,
             * clearing obs.hasNode = false lets Three.js skip updateBefore, geometries.updateForRender,
             * nodes.updateForRender, bindings.updateForRender, and queue.writeBuffer on every unchanged mesh
             * while still refreshing immediately on matrix moves, LOD swaps, dynamic property edits (__rrDynVer),
             * texture version bumps, or video frames!
             */
            _collectSharedBinds(ro) {
                if (!ro || typeof ro.getBindings !== "function") return null;
                const bgs = ro.getBindings();
                if (!bgs || !bgs.length) return null;
                let list = null;
                for (let i = 0, l = bgs.length; i < l; i++) {
                    const bg = bgs[i];
                    const bs = bg && bg.bindings;
                    if (!bs) continue;
                    for (let j = 0, bl = bs.length; j < bl; j++) {
                        const b = bs[j];
                        if (b && (b.isNodeUniformsGroup === true || b.isNodeUniformBuffer === true)
                            && b.groupNode && b.groupNode.shared === true) {
                            if (!list) list = [b];
                            else if (list.indexOf(b) < 0) list.push(b);
                        }
                    }
                }
                return list;
            },
            _attachFastObserver(mat) {
                if (!mat || mat.__rrFastObs) return;
                mat.__rrFastObs = true;
                mat.__rrDynVer = 0;
                const T = root.THREE;
                const baseSetup = T && T.NodeMaterial && T.NodeMaterial.prototype.setupObserver;
                if (typeof baseSetup !== "function") return;
                const needsShared = (obs, rd, ro, rid) => {
                    let sb = rd.__rrSharedBinds;
                    if (sb === undefined) {
                        sb = WGPU.Materials._collectSharedBinds(ro);
                        if (sb) rd.__rrSharedBinds = sb;
                    }
                    if (!sb) {
                        if (obs.renderId !== rid) { obs.renderId = rid; return 1; }
                        return 0;
                    }
                    if (sb.length === 1) {
                        if (sb[0].__rrUpdatedRid !== rid) {
                            sb[0].__rrUpdatedRid = rid;
                            obs.renderId = rid;
                            return 1;
                        }
                        return 0;
                    }
                    let dirty = false;
                    for (let i = 0, l = sb.length; i < l; i++) {
                        if (sb[i].__rrUpdatedRid !== rid) { sb[i].__rrUpdatedRid = rid; dirty = true; }
                    }
                    if (dirty) { obs.renderId = rid; return 1; }
                    return 0;
                };
                const markShared = (rd, rid) => {
                    const sb = rd.__rrSharedBinds;
                    if (!sb) return;
                    for (let i = 0, l = sb.length; i < l; i++) sb[i].__rrUpdatedRid = rid;
                };
                mat.setupObserver = function(builder) {
                    const obs = baseSetup.call(this, builder);
                    if (!obs) return obs;
                    obs.hasNode = false;
                    const origNR = obs.needsRefresh;
                    obs.needsRefresh = function(renderObject, nodeFrame) {
                        const m = renderObject.material;
                        const o = renderObject.object;
                        if (m) {
                            const rd = renderObject.__rrObsData || (renderObject.__rrObsData = this.getRenderObjectData(renderObject));
                            if (m.__rrHasArrTex === undefined) {
                                m.__rrHasArrTex = !!(m._rrPieceMaps || m._rrPieceUvTex || m._rrLTable || m._rrGArray || m._rrGSplat);
                            }
                            const ren = nodeFrame.renderer;
                            const outT = ren._renderTarget !== null ? ren._renderTarget : null;
                            const attrs = renderObject._geometries && renderObject._geometries.attributes;
                            const dispVer = attrs ? (attrs.disposeVersion | 0) : 0;
                            const g = renderObject.geometry;
                            const gId = g ? g.id : 0;
                            const idx = m.wireframe ? renderObject.getIndex() : (g ? g.index : null);
                            const idxVer = idx ? (idx.version | 0) : 0;
                            const ga = g && g.attributes;
                            const pos = ga ? ga.position : null;
                            const attrVer = ((pos ? pos.version : 0) + (ga && ga.normal ? ga.normal.version : 0)
                                + (ga && ga.color ? ga.color.version : 0) + (ga && ga.uv ? ga.uv.version : 0)) | 0;
                            const dynVer = m.__rrDynVer | 0;
                            const rid = nodeFrame.renderId;
                            // Ultra-fast O(1) static & static-bundle path: integer/ref checks, ZERO WeakMap.get(), ZERO matrixWorld math!
                            // Tracks idx ref/ver, pos/attr versions, and exact shared NodeUniformsGroup binding identity!
                            if (o && rd.__rrStaticOk && (o.static || (renderObject.bundle && renderObject.bundle.static))) {
                                if (rd.__rrOutT === outT && rd.__rrDispVer === dispVer && rd.__rrDynVer === dynVer
                                    && rd.__rrGeoId === gId && rd.__rrIdxRef === idx && rd.__rrIdxVer === idxVer
                                    && rd.__rrPosRef === pos && rd.__rrAttrVer === attrVer) {
                                    const mapTex = m.map;
                                    const mapOk = !mapTex || (rd.__rrMapId === mapTex.id && rd.__rrMapVer === mapTex.version);
                                    if (mapOk && (!m.__rrHasArrTex || rd.__rrArrVer === (((m._rrPieceMaps ? m._rrPieceMaps.version : 0) + (m._rrPieceUvTex ? m._rrPieceUvTex.version : 0) + (m._rrLTable ? m._rrLTable.version : 0) + (m._rrGArray ? m._rrGArray.version : 0) + (m._rrGSplat ? m._rrGSplat.version : 0)) | 0))
                                        && (!o.isInstancedMesh || (rd.__rrInstCnt === o.count && rd.__rrInstVer === (o.instanceMatrix ? o.instanceMatrix.version : 0) && rd.__rrInstColVer === (o.instanceColor ? o.instanceColor.version : 0)))) {
                                        return needsShared(this, rd, renderObject, rid);
                                    }
                                }
                            }
                            const me = o && o.matrixWorld ? o.matrixWorld.elements : null;
                            const poseSig = me
                                ? (me[0] + me[4] * 2.1 + me[5] * 3.3 + me[8] * 5.7 + me[10] * 7.1 + me[12] * 11.3 + me[13] * 13.7 + me[14] * 17.9)
                                : 0;
                            const instSig = (o && o.isInstancedMesh)
                                ? ((o.count * 31) ^ (o.instanceMatrix ? (o.instanceMatrix.version << 4) : 0) ^ (o.instanceColor ? (o.instanceColor.version << 9) : 0))
                                : 0;
                            const mapTex = m.map;
                            const arrVer = m.__rrHasArrTex
                                ? (((m._rrPieceMaps ? m._rrPieceMaps.version : 0) + (m._rrPieceUvTex ? m._rrPieceUvTex.version : 0) + (m._rrLTable ? m._rrLTable.version : 0) + (m._rrGArray ? m._rrGArray.version : 0) + (m._rrGSplat ? m._rrGSplat.version : 0)) | 0)
                                : 0;
                            const v = dynVer
                                ^ (gId << 1)
                                ^ (idxVer << 3)
                                ^ (attrVer << 6)
                                ^ instSig
                                ^ (mapTex ? ((mapTex.id * 37 + mapTex.version) << 2) : 0)
                                ^ (m.__rrHasArrTex ? ((((m._rrPieceMaps ? m._rrPieceMaps.id : 0) * 31 + (m._rrLTable ? m._rrLTable.id : 0) * 17 + (m._rrGArray ? m._rrGArray.id : 0) * 13 + arrVer) << 5)) : 0);
                            if (o && o.isSkinnedMesh) {
                                const sk = o.skeleton;
                                const heldSkin = !!(sk && sk.__rrPaletteCache && sk.__rrPaletteCache.held);
                                const boneVer = (sk && sk.boneTexture) ? (sk.boneTexture.version | 0) : 0;
                                const animSeq = (sk && sk.__rrAnimSeq !== undefined)
                                    ? (sk.__rrAnimSeq | 0)
                                    : (typeof root.Graphics !== "undefined" ? (root.Graphics.frameCount | 0) : -1);
                                const mi = o.morphTargetInfluences;
                                let morphSig = 0;
                                if (mi && mi.length) {
                                    for (let k = 0, ml = mi.length; k < ml; k++) {
                                        const mv = mi[k];
                                        if (mv !== 0) morphSig += mv * (k + 1.37);
                                    }
                                }
                                const bonesSame = rd.__rrSkinReady && rd.__rrOutT === outT
                                    && rd.__rrDispVer === dispVer
                                    && rd.__rrIdxRef === idx && rd.__rrPosRef === pos
                                    && (heldSkin || rd.__rrAnimSeq === animSeq)
                                    && rd.__rrBoneVer === boneVer && rd.__rrMorph === morphSig;
                                if (bonesSame && rd.__rrFastSig === v && rd.__rrPose === poseSig) {
                                    return needsShared(this, rd, renderObject, rid);
                                }
                                if (rd.__rrOutT !== outT || rd.__rrDispVer !== dispVer) rd.__rrSharedBinds = undefined;
                                rd.__rrFastSig = v;
                                rd.__rrPose = poseSig;
                                rd.__rrAnimSeq = animSeq;
                                rd.__rrBoneVer = boneVer;
                                rd.__rrMorph = morphSig;
                                rd.__rrOutT = outT;
                                rd.__rrDispVer = dispVer;
                                rd.__rrIdxRef = idx;
                                rd.__rrIdxVer = idxVer;
                                rd.__rrPosRef = pos;
                                rd.__rrAttrVer = attrVer;
                                rd.__rrSkinReady = true;
                                markShared(rd, rid);
                                this.renderId = rid;
                                return 2;
                            }
                            if (rd.__rrRigidReady && rd.__rrOutT === outT && rd.__rrDispVer === dispVer
                                && rd.__rrIdxRef === idx && rd.__rrPosRef === pos
                                && rd.__rrFastSig === v && rd.__rrPose === poseSig) {
                                return needsShared(this, rd, renderObject, rid);
                            }
                            if (rd.__rrOutT !== outT || rd.__rrDispVer !== dispVer) rd.__rrSharedBinds = undefined;
                            rd.__rrFastSig = v;
                            rd.__rrPose = poseSig;
                            rd.__rrOutT = outT;
                            rd.__rrDispVer = dispVer;
                            rd.__rrDynVer = dynVer;
                            rd.__rrGeoId = gId;
                            rd.__rrIdxRef = idx;
                            rd.__rrIdxVer = idxVer;
                            rd.__rrPosRef = pos;
                            rd.__rrAttrVer = attrVer;
                            rd.__rrMapId = mapTex ? mapTex.id : 0;
                            rd.__rrMapVer = mapTex ? mapTex.version : 0;
                            rd.__rrArrVer = arrVer;
                            if (o && o.isInstancedMesh) {
                                rd.__rrInstCnt = o.count;
                                rd.__rrInstVer = o.instanceMatrix ? o.instanceMatrix.version : 0;
                                rd.__rrInstColVer = o.instanceColor ? o.instanceColor.version : 0;
                            }
                            rd.__rrRigidReady = true;
                            rd.__rrStaticOk = !!(o && (o.static || (renderObject.bundle && renderObject.bundle.static)));
                            markShared(rd, rid);
                            this.renderId = rid;
                            return 2;
                        }
                        return origNR.call(this, renderObject, nodeFrame);
                    };
                    return obs;
                };
            },
            _bushPosNode: null,
            _lightFn: null,
            _shadowFn: null,
            _shadowFnFast: null,
            _toneFn: null,

            /** Build reusable TSL lighting, shadow, and tone-grade functions once. */
            ensureFunctions() {
                if (this._lightFn) return true;
                if (!WGPU.SceneNodes.init()) return false;
                // Ensure the sun shadow DepthTexture exists BEFORE building _shadowFn/_shadowFnFast so
                // shaders ALWAYS bind the real depth texture instead of compiling out shadow sampling!
                WGPU.Shadows.ensure();
                const TSL = root.THREE.TSL;
                const sn = WGPU.SceneNodes;
                const { Fn, vec2, vec3, vec4, float, int, Loop, If, Break, Continue,
                    dot, max, min, clamp, smoothstep, sqrt, length, mix, normalize,
                    exp, texture, positionWorld, normalWorld } = TSL;

                // Dynamic lighting evaluation matching RPG Reactor's LIGHT_GLSL (ambient + up to 64 sun/beam/spot/point
                // lights + 32x32 XZ clustered LightGrid for O(1) fragment lighting in multi-light rooms & cities
                // + back-face floor/wall occlusion so lights underneath floors or behind walls never bleed through)
                const evalLocalLight = Fn(([idx, worldPos, n, useFace, hasNorm]) => {
                    const contrib = vec3(0.0, 0.0, 0.0).toVar();
                    const lp = sn.lightPos.element(idx);
                    const lc = sn.lightColor.element(idx);
                    const la = sn.lightAim.element(idx);
                    const d = worldPos.sub(lp.xyz);
                    const rMax = max(lp.w, float(0.001));
                    const d2 = dot(d, d);
                    const r2 = rMax.mul(rMax);
                    If(d2.lessThan(r2), () => {
                        const dist = sqrt(max(d2, float(1e-6)));
                        const fall = max(float(0.0), float(1.0).sub(dist.div(rMax))).toVar();
                        fall.mulAssign(fall);
                        If(lc.w.greaterThan(float(1.5)), () => {
                            // Beam light: cylindrical projection along aim axis
                            const t = dot(d, la.xyz);
                            If(t.greaterThanEqual(float(0.0)).and(t.lessThanEqual(rMax)), () => {
                                const perp = length(d.sub(la.xyz.mul(t)));
                                fall.assign(smoothstep(la.w, la.w.mul(0.35), perp).mul(sqrt(max(float(0.0), float(1.0).sub(t.div(rMax))))));
                            }).Else(() => {
                                fall.assign(float(0.0));
                            });
                        }).ElseIf(lc.w.greaterThan(float(0.5)), () => {
                            // Spot light: soft rimmed cone
                            const cone = dot(d.div(dist), la.xyz);
                            fall.mulAssign(smoothstep(la.w, mix(la.w, float(1.0), float(0.35)), cone));
                        });
                        If(fall.greaterThan(float(0.0001)), () => {
                            const toLight = d.negate().div(dist);
                            const nl = dot(n, toLight);
                            const archFace = hasNorm.select(smoothstep(float(-0.12), float(0.08), nl), float(1.0));
                            const modelFace = float(0.3).add(float(0.7).mul(clamp(nl.add(0.5).div(1.5), float(0.0), float(1.0))));
                            contrib.assign(lc.rgb.mul(fall).mul(mix(archFace, modelFace, useFace)));
                        });
                    });
                    return contrib;
                });

                const gridTexNode = texture(sn.lightGridTex);
                const gridSizeInt = int(sn.GRID_SIZE);
                this._lightFn = Fn(([worldPos, worldNormal, useFace, archSun, sunVis]) => {
                    const total = vec3(sn.ambient).toVar();
                    // Safe normal: meshes without a normal attribute (e.g. bushes, leaf cards) pass worldNormal = (0,0,0).
                    // Never normalize(vec3(0)) -> NaN; normal-less meshes receive omnidirectional light matching WebGL2.
                    const nLen2 = dot(worldNormal, worldNormal);
                    const hasNorm = nLen2.greaterThan(float(1e-6));
                    const nSafe = hasNorm.select(worldNormal.mul(TSL.inverseSqrt(max(nLen2, float(1e-6)))), vec3(0.0, 1.0, 0.0));
                    const n = TSL.frontFacing.select(nSafe, nSafe.negate());

                    // 1. Directional sun lights (packed first at [0 .. sunLightCount - 1])
                    const sunShaded = float(0.0).toVar();
                    const sunCnt = int(sn.sunLightCount);
                    If(sunCnt.greaterThan(int(0)), () => {
                        Loop({ start: int(0), end: sunCnt, type: "int", condition: "<" }, ({ i }) => {
                            const lp = sn.lightPos.element(i);
                            const lc = sn.lightColor.element(i);
                            const la = sn.lightAim.element(i);
                            const d = worldPos.sub(lp.xyz);
                            const rMax = max(lp.w, float(0.001));
                            const hDist = length(vec2(d.x, d.z));
                            const fall = smoothstep(rMax, rMax.mul(0.6), hDist);
                            If(fall.greaterThan(float(0.0)), () => {
                                const sDot = dot(n, la.xyz);
                                // Match WebGL2 LIGHT_GLSL: only flat architectural pieces (archSun > 0.5) apply SUN_FACING;
                                // terrain, rocks, bushes, grass, and models get full sun (models wrap via modelSun).
                                const archSF = hasNorm.select(smoothstep(float(0.0), float(0.1), sDot), float(1.0));
                                const rrSF = mix(float(1.0), archSF, archSun);
                                const sv = i.equal(int(0)).select(rrSF.mul(sunVis), rrSF);
                                If(i.equal(int(0)), () => {
                                    sunShaded.assign(fall.mul(float(1.0).sub(sv)));
                                });
                                const modelSun = float(0.3).add(float(0.7).mul(clamp(sDot.add(0.5).div(1.5), float(0.0), float(1.0))));
                                total.addAssign(lc.rgb.mul(fall).mul(sv).mul(mix(float(1.0), modelSun, useFace)));
                            });
                        });
                    });

                    // 2. Local point / spot / beam lights: O(1) 32x32 XZ clustered LightGrid when > 4 local lights,
                    //    or direct loop when <= 4 local lights (zero grid overhead on simple outdoor maps).
                    const count = int(sn.lightCount);
                    If(count.greaterThan(sunCnt), () => {
                        If(sn.lightGridActive.greaterThan(float(0.5)), () => {
                            const gx = int(TSL.floor(worldPos.x.sub(sn.lightGridOrigin.x).mul(sn.lightGridOrigin.z)));
                            const gz = int(TSL.floor(worldPos.z.sub(sn.lightGridOrigin.y).mul(sn.lightGridOrigin.w)));
                            const inGrid = gx.greaterThanEqual(int(0)).and(gx.lessThan(gridSizeInt))
                                .and(gz.greaterThanEqual(int(0))).and(gz.lessThan(gridSizeInt));
                            If(inGrid, () => {
                                // Flat 4-row x 4-channel loop (up to 16 local lights/cell): ONE evalLocalLight call site
                                // with immediate Break() on sentinel 255 so sparse cells still exit after 1 texelFetch.
                                Loop({ start: int(0), end: int(sn.GRID_ROWS || 4), name: "row", type: "int", condition: "<" }, ({ row }) => {
                                    const cell = gridTexNode.load(TSL.ivec2(gx, gz.add(row.mul(gridSizeInt))));
                                    const done = int(0).toVar();
                                    Loop({ start: int(0), end: int(4), name: "ch", type: "int", condition: "<" }, ({ ch }) => {
                                        const raw = ch.equal(int(0)).select(cell.x,
                                            ch.equal(int(1)).select(cell.y,
                                                ch.equal(int(2)).select(cell.z, cell.w)));
                                        const li = int(raw.mul(255.0).add(0.5));
                                        If(li.greaterThanEqual(int(250)), () => { done.assign(int(1)); Break(); });
                                        total.addAssign(evalLocalLight(li, worldPos, n, useFace, hasNorm));
                                    });
                                    If(done.greaterThan(int(0)), () => { Break(); });
                                });
                            });
                        }).Else(() => {
                            Loop({ start: sunCnt, end: count, type: "int", condition: "<" }, ({ i }) => {
                                total.addAssign(evalLocalLight(i, worldPos, n, useFace, hasNorm));
                            });
                        });
                    });

                    // 3. Ambient sky occlusion inside sun shadows (exact match to WebGL2 rrSunShade * rrSunShaded)
                    If(sn.sunShadowEnabled.greaterThan(float(0.5)), () => {
                        total.subAssign(sn.ambient.mul(sn.sunShade.mul(sunShaded)));
                    });
                    // 4. Model sky ambient falloff (exact match to WebGL2 MODEL_SKY_FALLOFF = 0.12)
                    If(useFace.greaterThan(float(0.001)), () => {
                        total.subAssign(sn.ambient.mul(useFace.mul(float(0.12)).mul(float(1.0).sub(n.y))));
                    });
                    return max(total, vec3(0.0));
                });

                // 4-tap hardware-PCF split static (80-tile) + dynamic (32-tile) sun shadow visibility in [0, 1]
                const depthTex = WGPU.Shadows.depthTexture();
                const dynDepthTex = WGPU.Shadows.dynDepthTexture();
                this._shadowFn = Fn(([worldPos, worldNormal]) => {
                    const visOut = float(1.0).toVar();
                    if (depthTex) {
                        If(sn.sunShadowEnabled.greaterThan(float(0.5)), () => {
                            const nLen2 = dot(worldNormal, worldNormal);
                            const nRaw = nLen2.greaterThan(float(1e-6))
                                .select(worldNormal.mul(TSL.inverseSqrt(max(nLen2, float(1e-6)))), sn.keyDir);
                            const nOff = dot(nRaw, sn.keyDir).lessThan(float(0.0)).select(nRaw.negate(), nRaw);
                            // 1. Static shadow map (trees, buildings, rocks, bushes, parked vehicles)
                            const qPos = worldPos.add(nOff.mul(sn.sunShadowNormalOffset));
                            const clip = sn.sunShadowMatrix.mul(vec4(qPos, 1.0));
                            const ndc = clip.xyz.div(max(clip.w, float(1e-5)));
                            const suv = vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5)));
                            const edge = min(min(suv.x, float(1.0).sub(suv.x)), min(suv.y, float(1.0).sub(suv.y)));
                            const inBounds = edge.greaterThan(float(0.005))
                                .and(ndc.z.greaterThan(float(0.0)))
                                .and(ndc.z.lessThan(float(1.0)));
                            If(inBounds, () => {
                                const o = float(1.15 / WGPU.Shadows._size);
                                const zRef = ndc.z.sub(sn.sunShadowBias);
                                const s0 = texture(depthTex, suv.add(vec2(o.negate(), o.negate()))).compare(zRef);
                                const s1 = texture(depthTex, suv.add(vec2(o, o.negate()))).compare(zRef);
                                const s2 = texture(depthTex, suv.add(vec2(o.negate(), o))).compare(zRef);
                                const s3 = texture(depthTex, suv.add(vec2(o, o))).compare(zRef);
                                const vis = s0.add(s1).add(s2).add(s3).mul(0.25);
                                const fade = smoothstep(float(0.005), float(0.15), edge);
                                visOut.assign(mix(float(1.0), vis, fade));
                            });
                            // 2. Dynamic shadow map (skinned characters & moving vehicles, forward-biased crisp frustum)
                            if (dynDepthTex) {
                                If(sn.sunDynEnabled.greaterThan(float(0.5)).and(visOut.greaterThan(float(0.01))), () => {
                                    const dqPos = worldPos.add(nOff.mul(sn.sunDynNormalOffset));
                                    const dClip = sn.sunDynMatrix.mul(vec4(dqPos, 1.0));
                                    const dNdc = dClip.xyz.div(max(dClip.w, float(1e-5)));
                                    const dUv = vec2(dNdc.x.mul(0.5).add(0.5), float(0.5).sub(dNdc.y.mul(0.5)));
                                    const dEdge = min(min(dUv.x, float(1.0).sub(dUv.x)), min(dUv.y, float(1.0).sub(dUv.y)));
                                    const dIn = dEdge.greaterThan(float(0.005))
                                        .and(dNdc.z.greaterThan(float(0.0)))
                                        .and(dNdc.z.lessThan(float(1.0)));
                                    If(dIn, () => {
                                        const doff = float(1.0 / WGPU.Shadows._dynSize);
                                        const dzRef = dNdc.z.sub(sn.sunShadowBias);
                                        const d0 = texture(dynDepthTex, dUv.add(vec2(doff.negate(), doff.negate()))).compare(dzRef);
                                        const d1 = texture(dynDepthTex, dUv.add(vec2(doff, doff.negate()))).compare(dzRef);
                                        const d2 = texture(dynDepthTex, dUv.add(vec2(doff.negate(), doff))).compare(dzRef);
                                        const d3 = texture(dynDepthTex, dUv.add(vec2(doff, doff))).compare(dzRef);
                                        const dVis = d0.add(d1).add(d2).add(d3).mul(0.25);
                                        const dFade = smoothstep(float(0.005), float(0.14), dEdge);
                                        visOut.assign(min(visOut, mix(float(1.0), dVis, dFade)));
                                    });
                                });
                            }
                        });
                    }
                    return visOut;
                });

                // 1-tap hardware-PCF split static + dynamic sun shadow visibility for swaying grass, water, & weak GPUs
                this._shadowFnFast = Fn(([worldPos, worldNormal]) => {
                    const visOut = float(1.0).toVar();
                    if (depthTex) {
                        If(sn.sunShadowEnabled.greaterThan(float(0.5)), () => {
                            const qPos = worldPos.add(sn.keyDir.mul(sn.sunShadowNormalOffset));
                            const clip = sn.sunShadowMatrix.mul(vec4(qPos, 1.0));
                            const ndc = clip.xyz.div(max(clip.w, float(1e-5)));
                            const suv = vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5)));
                            const edge = min(min(suv.x, float(1.0).sub(suv.x)), min(suv.y, float(1.0).sub(suv.y)));
                            const inBounds = edge.greaterThan(float(0.005))
                                .and(ndc.z.greaterThan(float(0.0)))
                                .and(ndc.z.lessThan(float(1.0)));
                            If(inBounds, () => {
                                const zRef = ndc.z.sub(sn.sunShadowBias);
                                const vis = texture(depthTex, suv).compare(zRef);
                                const fade = smoothstep(float(0.005), float(0.15), edge);
                                visOut.assign(mix(float(1.0), vis, fade));
                            });
                            if (dynDepthTex) {
                                If(sn.sunDynEnabled.greaterThan(float(0.5)).and(visOut.greaterThan(float(0.01))), () => {
                                    const dqPos = worldPos.add(sn.keyDir.mul(sn.sunDynNormalOffset));
                                    const dClip = sn.sunDynMatrix.mul(vec4(dqPos, 1.0));
                                    const dNdc = dClip.xyz.div(max(dClip.w, float(1e-5)));
                                    const dUv = vec2(dNdc.x.mul(0.5).add(0.5), float(0.5).sub(dNdc.y.mul(0.5)));
                                    const dEdge = min(min(dUv.x, float(1.0).sub(dUv.x)), min(dUv.y, float(1.0).sub(dUv.y)));
                                    const dIn = dEdge.greaterThan(float(0.005))
                                        .and(dNdc.z.greaterThan(float(0.0)))
                                        .and(dNdc.z.lessThan(float(1.0)));
                                    If(dIn, () => {
                                        const dzRef = dNdc.z.sub(sn.sunShadowBias);
                                        const dVis = texture(dynDepthTex, dUv).compare(dzRef);
                                        const dFade = smoothstep(float(0.005), float(0.14), dEdge);
                                        visOut.assign(min(visOut, mix(float(1.0), dVis, dFade)));
                                    });
                                });
                            }
                        });
                    }
                    return visOut;
                });
                if (R.isWeakGpu && R.isWeakGpu()) this._shadowFn = this._shadowFnFast;

                // Exponential fog + bounded multi-volume underwater ray-box absorption + RPG Maker screen tone
                this._toneFn = Fn(([rgb, worldPos]) => {
                    const out = vec3(rgb).toVar();
                    // Bounded underwater volume absorption (exact TSL port of WATER_VOLUME_GLSL:
                    // intersects the submerged sight-ray segment A..B against each water box [x0, z0, x1, z1]
                    // so elevated ponds/waterfalls NEVER fog terrain or characters outside their X/Z footprint!)
                    const wCount = int(sn.waterCount);
                    If(wCount.greaterThan(int(0)), () => {
                        const camP = TSL.cameraPosition;
                        Loop({ start: int(0), end: wCount, type: "int", condition: "<" }, ({ i }) => {
                            const wLvl = sn.waterLevel.element(i);
                            const yc = camP.y.sub(wLvl);
                            const yp = worldPos.y.sub(wLvl);
                            If(yc.lessThan(float(0.0)).or(yp.lessThan(float(0.0))), () => {
                                const wFog = sn.waterFog.element(i);
                                If(wFog.w.greaterThan(float(0.0)), () => {
                                    const ptA = vec3(camP).toVar();
                                    const ptB = vec3(worldPos).toVar();
                                    If(yc.greaterThanEqual(float(0.0)), () => {
                                        const tEnter = yc.div(max(yc.sub(yp), float(1e-5)));
                                        ptA.assign(mix(camP, worldPos, clamp(tEnter, float(0.0), float(1.0))));
                                    });
                                    If(yp.greaterThanEqual(float(0.0)), () => {
                                        const tExit = yc.div(min(yc.sub(yp), float(-1e-5)));
                                        ptB.assign(mix(camP, worldPos, clamp(tExit, float(0.0), float(1.0))));
                                    });
                                    // Clip ray segment A..B horizontally against waterBox [x0, z0, x1, z1]
                                    const box = sn.waterBox.element(i);
                                    const dxRaw = ptB.x.sub(ptA.x);
                                    const dzRaw = ptB.z.sub(ptA.z);
                                    const dx = TSL.abs(dxRaw).lessThan(float(1e-5)).select(float(1e-5), dxRaw);
                                    const dz = TSL.abs(dzRaw).lessThan(float(1e-5)).select(float(1e-5), dzRaw);
                                    const loX = box.x.sub(ptA.x).div(dx);
                                    const hiX = box.z.sub(ptA.x).div(dx);
                                    const loZ = box.y.sub(ptA.z).div(dz);
                                    const hiZ = box.w.sub(ptA.z).div(dz);
                                    const tMinX = min(loX, hiX), tMaxX = max(loX, hiX);
                                    const tMinZ = min(loZ, hiZ), tMaxZ = max(loZ, hiZ);
                                    const tIn = max(float(0.0), max(tMinX, tMinZ));
                                    const tOut = min(float(1.0), min(tMaxX, tMaxZ));
                                    const span = max(float(0.0), tOut.sub(tIn));
                                    If(span.greaterThan(float(0.0)), () => {
                                        const subLen = length(ptB.sub(ptA)).mul(span);
                                        const wf = float(1.0).sub(exp(subLen.mul(wFog.w).negate()));
                                        out.assign(mix(out, wFog.xyz, clamp(wf, float(0.0), float(0.88))));
                                    });
                                });
                            });
                        });
                    });
                    // Exponential distance fog (matching Three FogExp2)
                    If(sn.fogDensity.greaterThan(float(0.0)), () => {
                        const dist = length(worldPos.sub(TSL.cameraPosition));
                        const f = sn.fogDensity.mul(dist);
                        const factor = float(1.0).sub(exp(f.mul(f).negate()));
                        out.assign(mix(out, sn.fogColor, clamp(factor, 0.0, 1.0)));
                    });
                    // Explicit linear THREE.Fog (mode=2) OR automatic outdoor atmospheric horizon haze (mode=1)
                    If(sn.fogLinear.w.greaterThan(float(0.5)), () => {
                        const dist = length(worldPos.sub(TSL.cameraPosition));
                        const t = clamp(dist.sub(sn.fogLinear.x).div(max(sn.fogLinear.y.sub(sn.fogLinear.x), float(1.0))), float(0.0), float(1.0));
                        const smoothT = t.mul(t).mul(float(3.0).sub(t.mul(2.0)));
                        const curve = sn.fogLinear.w.greaterThan(float(1.5)).select(t, smoothT);
                        out.assign(mix(out, sn.fogLinearColor, curve.mul(sn.fogLinear.z)));
                    });
                    // Screen tone ($gameScreen.tone(): rgb offset + grayscale) — skipped via uniform branch when neutral
                    If(sn.toneActive.greaterThan(float(0.5)), () => {
                        const gray = dot(out, vec3(0.299, 0.587, 0.114));
                        out.assign(mix(out, vec3(gray), clamp(sn.tone.w, 0.0, 1.0)));
                        out.addAssign(sn.tone.xyz);
                    });
                    const clamped = clamp(out, vec3(0.0), vec3(1.0)).toVar();
                    // Direct-to-swapchain IEC sRGB OETF (eliminates Three.js's extra 1080p offscreen RenderTarget + blit pass!)
                    If(sn.encodeSRGB.greaterThan(float(0.5)), () => {
                        const lo = clamped.mul(12.92);
                        const hi = TSL.pow(max(clamped, vec3(0.00001)), vec3(1.0 / 2.4)).mul(1.055).sub(0.055);
                        const sel = TSL.step(vec3(0.0031308), clamped);
                        clamped.assign(mix(lo, hi, sel));
                    });
                    return clamped;
                });

                // Standalone direct-to-swapchain sRGB helper for shaders that bypass _toneFn (sky, openings, effects)
                this._srgbOutFn = Fn(([rgb]) => {
                    const c = clamp(rgb, vec3(0.0), vec3(1.0)).toVar();
                    If(sn.encodeSRGB.greaterThan(float(0.5)), () => {
                        const lo = c.mul(12.92);
                        const hi = TSL.pow(max(c, vec3(0.00001)), vec3(1.0 / 2.4)).mul(1.055).sub(0.055);
                        const sel = TSL.step(vec3(0.0031308), c);
                        c.assign(mix(lo, hi, sel));
                    });
                    return c;
                });

                // Real-world CubeRenderTarget environment reflection (sky clouds, mountains, trees, buildings)
                // with seamless analytic sky/horizon/studio fallback while initial 6 faces fill or if disabled.
                WGPU.EnvProbe.ensure();
                const envCubeTex = WGPU.EnvProbe.texture();
                this._envFn = Fn(([refDir, roughness]) => {
                    const r = normalize(refDir);
                    const ry = r.y;
                    const width = max(float(0.08), roughness.mul(0.6));
                    const horizon = exp(ry.mul(ry).negate().div(width.mul(width)).mul(0.693147));
                    const skyZenith = vec3(0.28, 0.48, 0.82);
                    const skyHoriz = vec3(0.76, 0.84, 0.94);
                    const groundCol = vec3(0.18, 0.21, 0.16);
                    const upMix = clamp(ry, float(0.0), float(1.0));
                    const dnMix = clamp(ry.negate(), float(0.0), float(1.0));
                    const outdoorSky = mix(skyHoriz, skyZenith, TSL.pow(upMix, float(0.65)));
                    const outdoorEnv = mix(outdoorSky, groundCol, TSL.pow(dnMix, float(0.55))).add(skyHoriz.mul(horizon.mul(0.35)));
                    const studioEnv = sn.ambient.mul(float(0.28).add(upMix.mul(0.72)).add(horizon.mul(1.8)));
                    const ambLum = clamp(dot(sn.ambient, vec3(0.299, 0.587, 0.114)), float(0.08), float(1.2));
                    const skyTint = sn.ambient.mul(0.65).add(sn.keyColor.mul(0.35));
                    const fallback = max(mix(studioEnv, outdoorEnv.mul(max(skyTint, vec3(ambLum))), sn.keyIsSun), studioEnv.mul(0.55));
                    if (!envCubeTex) return fallback;
                    const outEnv = vec3(fallback).toVar();
                    If(sn.envProbeActive.greaterThan(float(0.5)), () => {
                        const sampled = TSL.cubeTexture(envCubeTex, r, clamp(roughness.mul(5.0), float(0.0), float(6.0))).rgb;
                        outEnv.assign(sampled);
                    });
                    return outEnv;
                });

                // PBR metallic & glossy shine response (matches Reactor3D.injectShine: Karis GGX environment BRDF +
                // sun/key GGX specular lobe + optional clearcoat + planar mirror reflection slots)
                const envFnRef = this._envFn;
                const mirrorTex0 = WGPU.PlanarMirror.sampleTexture(0);
                const mirrorTex1 = WGPU.PlanarMirror.sampleTexture(1);
                this._shineFn = Fn(([worldPos, worldNormal, albedo, litRgb, shineVec, shineTint, shineAlbedo, coatVec, shadowVis]) => {
                    const viewDir = normalize(TSL.cameraPosition.sub(worldPos));
                    const nRaw = normalize(worldNormal);
                    const n = dot(nRaw, viewDir).lessThan(float(0.0)).select(nRaw.negate(), nRaw);
                    const ndv = clamp(dot(n, viewDir), float(0.0001), float(1.0));
                    const refDir = TSL.reflect(viewDir.negate(), n);
                    const rough = clamp(shineVec.y, float(0.0525), float(1.0));
                    const metal = clamp(shineVec.z, float(0.0), float(1.0));
                    const envCol = envFnRef(refDir, rough).toVar();
                    If(sn.mirrorOn0.greaterThan(float(0.5)), () => {
                        const d0 = TSL.abs(dot(worldPos, sn.mirrorPlane0.xyz).sub(sn.mirrorPlane0.w));
                        const f0m = dot(n, sn.mirrorPlane0.xyz);
                        If(d0.lessThan(float(0.35)).and(f0m.greaterThan(float(0.9))), () => {
                            const p0 = sn.mirrorMat0.mul(vec4(worldPos, float(1.0)));
                            const uv0 = p0.xy.div(max(p0.w, float(0.0001)));
                            const mUv0 = clamp(vec2(uv0.x, float(1.0).sub(uv0.y)), vec2(0.002), vec2(0.998));
                            envCol.assign(texture(mirrorTex0, mUv0).rgb);
                        });
                    });
                    If(sn.mirrorOn1.greaterThan(float(0.5)), () => {
                        const d1 = TSL.abs(dot(worldPos, sn.mirrorPlane1.xyz).sub(sn.mirrorPlane1.w));
                        const f1m = dot(n, sn.mirrorPlane1.xyz);
                        If(d1.lessThan(float(0.35)).and(f1m.greaterThan(float(0.9))), () => {
                            const p1 = sn.mirrorMat1.mul(vec4(worldPos, float(1.0)));
                            const uv1 = p1.xy.div(max(p1.w, float(0.0001)));
                            const mUv1 = clamp(vec2(uv1.x, float(1.0).sub(uv1.y)), vec2(0.002), vec2(0.998));
                            envCol.assign(texture(mirrorTex1, mUv1).rgb);
                        });
                    });
                    const out = vec3(litRgb).toVar();

                    // Sun / key directional GGX specular highlight (skipped on indoor maps without a sun; sn.keyDir pre-normalized on CPU)
                    const ggxSpec = float(0.0).toVar();
                    const f5 = float(0.0).toVar();
                    If(sn.keyIsSun.greaterThan(float(0.5)), () => {
                        const halfV = normalize(sn.keyDir.add(viewDir));
                        const ndl = max(dot(n, sn.keyDir), float(0.0));
                        const ndh = max(dot(n, halfV), float(0.0));
                        const vdh = max(dot(viewDir, halfV), float(0.0));
                        const a = max(rough.mul(rough), float(0.002));
                        const a2 = a.mul(a);
                        const denom = ndh.mul(ndh).mul(a2.sub(1.0)).add(1.0);
                        const ggxD = a2.div(max(denom.mul(denom).mul(3.14159265), float(1e-6)));
                        const ggxV = float(0.5).div(max(ndl.mul(sqrt(ndv.mul(ndv).mul(float(1.0).sub(a2)).add(a2)))
                            .add(ndv.mul(sqrt(ndl.mul(ndl).mul(float(1.0).sub(a2)).add(a2)))), float(1e-5)));
                        ggxSpec.assign(min(ggxD.mul(ggxV).mul(ndl), float(4.0)).mul(shadowVis));
                        f5.assign(TSL.pow(float(1.0).sub(vdh), float(5.0)));
                    });
                    const keyCol = max(sn.keyColor, vec3(0.0));
                    const fresV = TSL.pow(float(1.0).sub(ndv), float(5.0));

                    If(shineAlbedo.greaterThan(float(0.5)), () => {
                        // Author PBR metallic/roughness response (vehicles, shuttle, armor, weapons)
                        const f0 = mix(vec3(0.04), albedo, metal).mul(shineTint);
                        // Karis analytical GGX DFG environment BRDF approximation
                        const dfgX = rough.mul(-1.0).add(1.0);
                        const dfgY = rough.mul(-0.0275).add(0.0425);
                        const dfgZ = rough.mul(-0.572).add(1.04);
                        const dfgW = rough.mul(0.022).sub(0.04);
                        const a004 = min(dfgX.mul(dfgX), exp(ndv.mul(-9.28).mul(0.693147))).mul(dfgX).add(dfgY);
                        const fabX = a004.mul(-1.04).add(dfgZ);
                        const fabY = a004.mul(1.04).add(dfgW);
                        const envTerm = envCol.mul(f0.mul(fabX).add(vec3(fabY)));
                        const specF = f0.add(vec3(1.0).sub(f0).mul(f5));
                        const specTerm = keyCol.mul(specF.mul(ggxSpec));
                        const basePbr = litRgb.mul(float(1.0).sub(metal)).add(envTerm).add(specTerm);
                        out.assign(basePbr);
                        // Optional clearcoat over metallic paint (guarded so non-clearcoated materials skip the 2nd cubemap fetch!)
                        If(coatVec.x.greaterThan(float(0.001)), () => {
                            const coatF = coatVec.x.mul(float(0.04).add(fresV.mul(0.96)));
                            const coatEnv = envFnRef(refDir, clamp(coatVec.y, float(0.0525), float(1.0)));
                            out.assign(basePbr.mul(float(1.0).sub(coatF)).add(coatEnv.mul(coatF)));
                        });
                    }).Else(() => {
                        // Gloss / lacquer / mirror glaze over textured surface
                        const f0s = mix(float(0.04), float(1.0), metal);
                        const fres = f0s.add(float(1.0).sub(f0s).mul(fresV));
                        const refl = envCol.mul(shineTint);
                        const amp = clamp(shineVec.x.mul(fres), float(0.0), float(1.0));
                        const keep = clamp(shineVec.w, float(0.0), float(1.0));
                        const mir = mix(litRgb, refl, amp.mul(float(1.0).sub(keep)));
                        const glaze = clamp(refl.mul(refl).mul(refl).mul(1.6).mul(amp).mul(keep), vec3(0.0), vec3(1.0));
                        const sunGlint = keyCol.mul(shineTint).mul(ggxSpec.mul(shineVec.x).mul(f0s));
                        out.assign(mir.add(glaze).sub(mir.mul(glaze)).add(sunGlint));
                    });
                    return out;
                });

                // Multi-level opening cutout (matches Reactor3D.injectLevelCut in WebGL2:
                // discards horizontal ground/ceiling inside ladder/hatch openings, outside-room rock, and above-ceiling clutter)
                this._lvlCutFn = Fn(([worldPos, worldNormal, lvlClip]) => {
                    const Discard = TSL.Discard, abs = TSL.abs, camPos = TSL.cameraPosition;
                    const cut = float(0.0).toVar();
                    // Outside-room rock under an upper map
                    const inRock = worldPos.y.greaterThan(sn.lvlRock.x).and(worldPos.y.lessThan(sn.lvlRock.y))
                        .and(worldPos.x.lessThan(sn.lvlRoom.x).or(worldPos.z.lessThan(sn.lvlRoom.y))
                            .or(worldPos.x.greaterThan(sn.lvlRoom.z)).or(worldPos.z.greaterThan(sn.lvlRoom.w)));
                    If(inRock, () => { cut.assign(float(1.0)); });
                    // Closed-room level body clipping (rrLvlClip: floor, top, mode)
                    If(lvlClip.z.notEqual(float(0.0)), () => {
                        const mode = lvlClip.z;
                        const clipIn = mode.greaterThan(float(1.5)).and(worldPos.y.greaterThanEqual(lvlClip.x)).and(worldPos.y.lessThanEqual(lvlClip.y))
                            .or(mode.greaterThan(float(0.5)).and(mode.lessThan(float(1.5))).and(worldPos.y.lessThanEqual(lvlClip.y)))
                            .or(mode.lessThan(float(-0.5)).and(worldPos.y.greaterThanEqual(lvlClip.x)));
                        If(clipIn, () => {
                            const inOpen = float(0.0).toVar();
                            const nCuts = int(sn.lvlCount);
                            TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                const lb = sn.lvlBox.element(i);
                                const inside = worldPos.x.greaterThan(lb.x).and(worldPos.z.greaterThan(lb.y))
                                    .and(worldPos.x.lessThan(lb.z)).and(worldPos.z.lessThan(lb.w));
                                If(inside, () => { inOpen.assign(float(1.0)); });
                            });
                            If(inOpen.lessThan(float(0.5)), () => { cut.assign(float(1.0)); });
                        });
                        If(mode.lessThan(float(-0.5)).or(mode.greaterThan(float(1.5))), () => {
                            If(camPos.y.greaterThan(lvlClip.x).and(worldPos.y.lessThan(lvlClip.x)), () => {
                                const wt = lvlClip.x.sub(camPos.y).div(worldPos.y.sub(camPos.y));
                                const hx = camPos.x.add(worldPos.x.sub(camPos.x).mul(wt));
                                const hz = camPos.z.add(worldPos.z.sub(camPos.z).mul(wt));
                                const ok = float(0.0).toVar();
                                const nCuts = int(sn.lvlCount);
                                TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                    const lb = sn.lvlBox.element(i);
                                    const hit = hx.greaterThan(lb.x.sub(0.08)).and(hz.greaterThan(lb.y.sub(0.08)))
                                        .and(hx.lessThan(lb.z.add(0.08))).and(hz.lessThan(lb.w.add(0.08)));
                                    If(hit, () => { ok.assign(float(1.0)); });
                                });
                                If(ok.lessThan(float(0.5)), () => { cut.assign(float(1.0)); });
                            });
                        });
                        If(mode.greaterThan(float(0.5)), () => {
                            If(camPos.y.lessThan(lvlClip.y).and(worldPos.y.greaterThan(lvlClip.y)), () => {
                                const wt = lvlClip.y.sub(camPos.y).div(worldPos.y.sub(camPos.y));
                                const hx = camPos.x.add(worldPos.x.sub(camPos.x).mul(wt));
                                const hz = camPos.z.add(worldPos.z.sub(camPos.z).mul(wt));
                                const ok = float(0.0).toVar();
                                const nCuts = int(sn.lvlCount);
                                TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                    const lb = sn.lvlBox.element(i);
                                    const hit = hx.greaterThan(lb.x.sub(0.08)).and(hz.greaterThan(lb.y.sub(0.08)))
                                        .and(hx.lessThan(lb.z.add(0.08))).and(hz.lessThan(lb.w.add(0.08)));
                                    If(hit, () => { ok.assign(float(1.0)); });
                                });
                                If(ok.lessThan(float(0.5)), () => { cut.assign(float(1.0)); });
                            });
                        });
                    });
                    // Ground & ceiling flat-surface openings (ladders, hatches, stairwells)
                    If(sn.lvlCount.greaterThan(int(0)), () => {
                        const isFlat = abs(worldNormal.y).greaterThanEqual(float(0.5));
                        const nCuts = int(sn.lvlCount);
                        TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                            const lb = sn.lvlBox.element(i);
                            const inside = worldPos.x.greaterThan(lb.x).and(worldPos.z.greaterThan(lb.y))
                                .and(worldPos.x.lessThan(lb.z)).and(worldPos.z.lessThan(lb.w));
                            If(inside.and(isFlat), () => {
                                const bd = sn.lvlBand.element(i);
                                const hitGround = worldPos.y.greaterThan(bd.x).and(worldPos.y.lessThan(bd.y));
                                const hitCeil = worldPos.y.greaterThan(bd.z).and(worldPos.y.lessThan(bd.w));
                                If(hitGround.or(hitCeil), () => { cut.assign(float(1.0)); });
                            });
                        });
                        If(worldPos.y.greaterThan(sn.lvlOver.x), () => {
                            const near = float(0.0).toVar();
                            TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                const lb = sn.lvlBox.element(i);
                                const pad = sn.lvlOver.y;
                                const hit = worldPos.x.greaterThan(lb.x.sub(pad)).and(worldPos.z.greaterThan(lb.y.sub(pad)))
                                    .and(worldPos.x.lessThan(lb.z.add(pad))).and(worldPos.z.lessThan(lb.w.add(pad)));
                                If(hit, () => { near.assign(float(1.0)); });
                            });
                            If(near.lessThan(float(0.5)), () => { cut.assign(float(1.0)); });
                        });
                    });
                    If(cut.greaterThan(float(0.5)), () => { Discard(); });
                    return float(0.0);
                });

                return true;
            },

            /** Whether the active scene has multi-level openings/rock clipping (false on single-level maps -> enables Early-Z). */
            hasActiveLvlCuts() {
                const sn = WGPU.SceneNodes;
                if (sn._ready && (sn.lvlCount.value > 0 || sn.lvlRock.value.y > sn.lvlRock.value.x)) return true;
                if (typeof root.$dataMap !== "undefined" && root.$dataMap && typeof R.levelsOf === "function") {
                    const lv = R.levelsOf(root.$dataMap);
                    if (lv && lv !== R.NO_LEVELS && (lv.above || lv.below)) return true;
                }
                return false;
            },

            /** Normalized primary texture lookup (always null instead of undefined so cache keys never mismatch). */
            mapOf(src) {
                if (!src) return null;
                if (src.map) return src.map;
                if (src.isShaderMaterial && src.uniforms && src.uniforms.map) return src.uniforms.map.value || null;
                return null;
            },

            /**
             * Upgrade a standard/custom Reactor3D material into a cached TSL NodeMaterial.
             * Preserves all dynamic properties (color, opacity, side, blending, depthWrite, alphaTest, map).
             */
            upgrade(src, object) {
                if (!src) return src;
                if (src.isNodeMaterial) return src;
                if (!this.ensureFunctions()) return src;

                const geomAttrs = object && object.geometry && object.geometry.attributes ? object.geometry.attributes : null;
                const hasUv = (!object || !object.isPoints) && (!geomAttrs || !!geomAttrs.uv);
                const cached = this._cache.get(src);
                const stamp = (src.userData && src.userData.rrStamp) || 0;
                const srcMap = this.mapOf(src);
                if (cached && cached.stamp === stamp && cached.map === srcMap && (!cached.node.__rrNeedsUv || hasUv)) {
                    this.syncDynamicProps(src, cached.node);
                    return cached.node;
                }

                const T = root.THREE, TSL = T.TSL;
                const sn = WGPU.SceneNodes;
                const { Fn, vec2, vec3, vec4, float, int, If, Discard, mix, clamp, dot,
                    max, min, abs, sin, cos, pow, smoothstep, texture, uv, attribute,
                    positionLocal, positionWorld, normalWorld, vertexColor, uniform } = TSL;

                // Points or Sprite materials use dedicated NodeMaterial subclasses
                let mat;
                if (object && object.isPoints) {
                    mat = new T.PointsNodeMaterial();
                } else if (object && object.isSprite) {
                    mat = new T.SpriteNodeMaterial();
                } else {
                    mat = new T.MeshBasicNodeMaterial();
                }

                // Copy core Three material state & preserve legacy uniforms/userData aliases
                mat.side = src.side;
                mat.transparent = !!src.transparent;
                mat.opacity = src.opacity !== undefined ? src.opacity : 1;
                // Keep mat.alphaTest = 0 on upgraded NodeMaterials (colorNode already discards via mFlags.z / alphaCut);
                // otherwise Three.js r188 _getShadowNodes() pulls material.colorNode.a (which samples our shadow depthTexture!)
                // into the shadow pass, causing a WebGPU simultaneous read/write depth hazard and full shader recompiles.
                mat.alphaTest = 0;
                mat.__rrAlphaTest = src.alphaTest || 0;
                mat.depthTest = src.depthTest !== undefined ? src.depthTest : true;
                mat.depthWrite = src.depthWrite !== undefined ? src.depthWrite : true;
                mat.blending = src.blending !== undefined ? src.blending : T.NormalBlending;
                if (src.forceSinglePass) mat.forceSinglePass = true;
                // IMPORTANT: Keep mat.vertexColors = false and mat.opacityNode = 1.0 on our upgraded NodeMaterials!
                // Three.js r188 NodeMaterial.setupDiffuseColor() multiplies colorNode by vertexColor() AGAIN when
                // mat.vertexColors === true (squaring vertex colors -> turning bushes and shaded props nearly black!)
                // and multiplies diffuseColor.a by materialOpacity AGAIN when mat.opacityNode === null.
                // Our colorNode already applies both vertex colors (before fog/tone) and opacity directly.
                mat.vertexColors = false;
                mat.__rrVertexColors = !!src.vertexColors;
                mat.opacityNode = this._oneFloat || (this._oneFloat = TSL.float(1.0));
                mat.fog = false; // Handled in our TSL toneFn so fog matches WebGL2 & sky behavior
                if (src.color && mat.color) mat.color.copy(src.color);
                if (src.map) mat.map = src.map;
                if (src.uniforms) mat.uniforms = src.uniforms;
                if (src.userData) mat.userData = src.userData;
                // Preserve Reactor3D material role flags so StillParts / StillCrowd pooling and
                // lighting checks work identically on WebGPU without dropping static mesh merging.
                mat.__rrSrcMat = src;
                if (src.__reactorModel) mat.__reactorModel = src.__reactorModel;
                if (src.__reactorLit) mat.__reactorLit = src.__reactorLit;
                if (src.__reactorSelfLit) mat.__reactorSelfLit = src.__reactorSelfLit;
                if (src.__reactorPieces) mat.__reactorPieces = src.__reactorPieces;
                if (src.__reactorGhost) mat.__reactorGhost = src.__reactorGhost;
                if (src.__reactorBillboard) mat.__reactorBillboard = src.__reactorBillboard;
                if (src.__reactorWater) mat.__reactorWater = src.__reactorWater;
                if (src.polygonOffset) {
                    mat.polygonOffset = true;
                    mat.polygonOffsetFactor = src.polygonOffsetFactor;
                    mat.polygonOffsetUnits = src.polygonOffsetUnits;
                }

                const ud = src.userData || {};
                const isHaze = !!ud.rrHaze;
                const isCoreInst = !!(ud.rrCoreInst && geomAttrs && geomAttrs.rrCorePosSize);
                const isFxStreak = !!(src.isShaderMaterial && geomAttrs && geomAttrs.rrHead && geomAttrs.rrTail && geomAttrs.rrTint);
                const isFxPuff = !!(src.isShaderMaterial && geomAttrs && geomAttrs.rrPlace && geomAttrs.rrState);
                const isEffectQuad = !!((object && object.userData && object.userData.reactorEffectQuad)
                    || (src.isShaderMaterial && src.uniforms && src.uniforms.rectMin && src.uniforms.rectSize && src.uniforms.uvScale && src.uniforms.map));
                const isOpening = !!(src.isShaderMaterial && src.uniforms && (src.uniforms.rrFlare || src.uniforms.rrView));
                const isSky = !!(object && (object.name === "sky" || (object.userData && (object.userData.sky || object.userData.rrSky || object.userData.rrSkyDome)) || (ud && ud.rrSkyWindow)));
                const isLit = !!src.__reactorLit && !src.__reactorSelfLit && !isSky && !isHaze && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening;
                const isPieces = !!src.__reactorPieces;
                const isWater = !!(ud && (ud.rrWater || ud.rrWaveTime || src.__reactorWater));
                const isFoliage = !!(ud && ud.rrFoliage);
                const isBush = !!((ud && ud.rrBush) || (object && object.name === "foliage:bushes"));
                const pieceAtlasU = (src.__reactorLayeredPieces && ud && ud.rrPieceAtlasUniforms && ud.rrPieceAtlasUniforms.rrPieceMaps) ? ud.rrPieceAtlasUniforms : null;
                const isPieceAtlas = !!(pieceAtlasU || (src.__rrPieceAtlas && ud.rrPieceMaps));
                const layers = ud && ud.rrLayers && ud.rrLayers.table ? ud.rrLayers : null;
                const groundSlope = src.__reactorGroundSlope || null;

                // Dedicated TSL Volumetric Light Haze (lightBodyMaterial + HalfHaze.Instanced: shared singleton colorNodes
                // + forceSinglePass so 20+ light bodies share ONE NodeBuilder/PSO and render in a single draw pass!)
                if (isHaze && (src.uniforms || (geomAttrs && geomAttrs.rrColour))) {
                    const isInstHaze = !!(geomAttrs && geomAttrs.rrColour && geomAttrs.rrStrength);
                    mat.blending = T.AdditiveBlending;
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    if (!isInstHaze) {
                        mat._rrHazeCol = (src.uniforms && src.uniforms.colour && src.uniforms.colour.value) ? src.uniforms.colour.value.clone() : new T.Color(1, 1, 1);
                        mat._rrHazeParams = new T.Vector2(
                            src.uniforms && src.uniforms.strength ? Number(src.uniforms.strength.value) || 0.3 : 0.3,
                            src.uniforms && src.uniforms.alongFade ? Number(src.uniforms.alongFade.value) : 1.0
                        );
                        mat.__rrHazeShared = true;
                    }
                    const buildHazeNode = inst => Fn(() => {
                        const wp = positionWorld;
                        If(sn.roomClip.greaterThan(float(0.5)), () => {
                            const outRoom = wp.y.lessThan(float(-0.05))
                                .or(wp.x.lessThan(sn.roomBounds.x.sub(0.05)))
                                .or(wp.z.lessThan(sn.roomBounds.y.sub(0.05)))
                                .or(wp.x.greaterThan(sn.roomBounds.z.add(0.05)))
                                .or(wp.z.greaterThan(sn.roomBounds.w.add(0.05)));
                            If(outRoom, () => { Discard(); });
                        });
                        const hCol = inst ? TSL.varying(attribute("rrColour", "vec3")) : TSL.materialReference("_rrHazeCol", "color");
                        const hParams = inst ? null : TSL.materialReference("_rrHazeParams", "vec2");
                        const hStr = inst ? TSL.varying(attribute("rrStrength", "float")) : hParams.x;
                        const hFade = inst ? TSL.varying(attribute("rrAlongFade", "float")) : hParams.y;
                        const alongT = clamp(positionLocal.y.negate(), float(0.0), float(1.0));
                        const toEyeVec = TSL.cameraPosition.sub(wp);
                        const dist = TSL.length(toEyeVec);
                        const toEye = toEyeVec.div(max(dist, float(1e-4)));
                        const facing = abs(dot(TSL.normalize(normalWorld), toEye));
                        // Smooth Gaussian-like radial falloff (pow 2.4) + soft floor-contact fade inside indoor rooms
                        // so volumetric light spheres read as natural atmospheric light instead of hard dome shells.
                        const soft = pow(max(facing, float(1e-4)), float(2.4));
                        const along = float(1.0).sub(alongT.mul(hFade));
                        const floorSoft = sn.roomClip.greaterThan(float(0.5))
                            .select(TSL.smoothstep(float(-0.02), float(0.45), wp.y), float(1.0));
                        const fogAtten = sn.fogDensity.greaterThan(float(0.0))
                            .select(TSL.exp(sn.fogDensity.mul(dist).mul(sn.fogDensity.mul(dist)).negate()), float(1.0));
                        const a = clamp(hStr.mul(soft).mul(along).mul(along).mul(floorSoft).mul(fogAtten), float(0.0), float(1.0));
                        // When rendering directly to swapchain (encodeSRGB > 0.5) skip the legacy sRGB-cancel pow(2.2)
                        // so additive light haze feathers smoothly to 0 in display space; keep pow(2.2) for linear RTs.
                        const baseH = clamp(vec3(hCol.r, hCol.g, hCol.b).mul(a), vec3(0.0), vec3(1.0));
                        const linRgb = sn.encodeSRGB.greaterThan(float(0.5)).select(baseH, pow(baseH, vec3(2.2)));
                        return vec4(linRgb, a);
                    })();
                    if (isInstHaze) {
                        if (!this._hazeInstColorNode) this._hazeInstColorNode = buildHazeNode(true);
                        mat.colorNode = this._hazeInstColorNode;
                    } else {
                        if (!this._hazeColorNode) this._hazeColorNode = buildHazeNode(false);
                        mat.colorNode = this._hazeColorNode;
                    }
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Hardware-Instanced Light-Core Billboards (collapses 20-64 Sprite light cores into 1 draw call!)
                if (isCoreInst) {
                    mat.blending = T.AdditiveBlending;
                    mat.transparent = true;
                    mat.depthTest = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    if (!mat.map && typeof R.roundLightTexture === "function") mat.map = R.roundLightTexture();
                    if (!this._coreInstVertexNode) {
                        this._coreInstVertexNode = Fn(() => {
                            const ps = attribute("rrCorePosSize", "vec4");
                            const mvCenter = TSL.cameraViewMatrix.mul(vec4(ps.xyz, float(1.0)));
                            const mvPos = vec4(mvCenter.xy.add(positionLocal.xy.mul(ps.w)), mvCenter.z, float(1.0));
                            return TSL.cameraProjectionMatrix.mul(mvPos);
                        })();
                    }
                    if (!this._coreInstColorNode) {
                        const mMap = TSL.materialReference("map", "texture");
                        this._coreInstColorNode = Fn(() => {
                            const ps = TSL.varying(attribute("rrCorePosSize", "vec4"));
                            If(sn.roomClip.greaterThan(float(0.5)), () => {
                                const outRoom = ps.y.lessThan(float(-0.05))
                                    .or(ps.x.lessThan(sn.roomBounds.x.sub(0.05)))
                                    .or(ps.z.lessThan(sn.roomBounds.y.sub(0.05)))
                                    .or(ps.x.greaterThan(sn.roomBounds.z.add(0.05)))
                                    .or(ps.z.greaterThan(sn.roomBounds.w.add(0.05)));
                                If(outRoom, () => { Discard(); });
                            });
                            const cCol = TSL.varying(attribute("rrColour", "vec3"));
                            const cOp = TSL.varying(attribute("rrOpacity", "float"));
                            const tex = mMap;
                            const dist = TSL.length(TSL.cameraPosition.sub(ps.xyz));
                            const fogAtten = sn.fogDensity.greaterThan(float(0.0))
                                .select(TSL.exp(sn.fogDensity.mul(dist).mul(sn.fogDensity.mul(dist)).negate()), float(1.0));
                            const a = clamp(tex.a.mul(cOp).mul(fogAtten), float(0.0), float(1.0));
                            const baseC = clamp(vec3(cCol.r, cCol.g, cCol.b).mul(tex.rgb).mul(a), vec3(0.0), vec3(1.0));
                            const linRgb = sn.encodeSRGB.greaterThan(float(0.5)).select(baseC, pow(baseC, vec3(2.2)));
                            return vec4(linRgb, a);
                        })();
                    }
                    mat.vertexNode = this._coreInstVertexNode;
                    mat.colorNode = this._coreInstColorNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated screen-space Effekseer 3D depth-quad shader (EffekseerScene.quadFor: used in both Editor & Game)
                if (isEffectQuad && src.uniforms && src.uniforms.map && src.uniforms.map.value && src.uniforms.map.value.isTexture) {
                    const effMap = src.uniforms.map.value;
                    const uRectMin = uniform(src.uniforms.rectMin && src.uniforms.rectMin.value ? src.uniforms.rectMin.value.clone() : new T.Vector2(0, 0));
                    const uRectSize = uniform(src.uniforms.rectSize && src.uniforms.rectSize.value ? src.uniforms.rectSize.value.clone() : new T.Vector2(1, 1));
                    const uUvScale = uniform(src.uniforms.uvScale && src.uniforms.uvScale.value ? src.uniforms.uvScale.value.clone() : new T.Vector2(1, 1));
                    const uFlip = uniform(src.uniforms.flip ? Number(src.uniforms.flip.value) || 0 : 0);
                    const effTexNode = texture(effMap, vec2(0.0, 0.0));
                    mat.transparent = true;
                    mat.depthTest = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    mat.__rrEffectQuadUniforms = { uRectMin, uRectSize, uUvScale, uFlip, texNode: effTexNode };
                    mat.colorNode = Fn(() => {
                        // viewportUV is top-down (0=top, 1=bottom); convert to GL bottom-up to match rectMin/rectSize
                        const fragGL = vec2(TSL.viewportUV.x, float(1.0).sub(TSL.viewportUV.y));
                        const effUV = fragGL.sub(uRectMin).div(max(uRectSize, vec2(1e-5)));
                        const outOfBounds = effUV.x.lessThan(float(0.0)).or(effUV.y.lessThan(float(0.0)))
                            .or(effUV.x.greaterThan(float(1.0))).or(effUV.y.greaterThan(float(1.0)));
                        If(outOfBounds, () => { Discard(); });
                        const sampleY = uFlip.greaterThan(float(0.5)).select(float(1.0).sub(effUV.y), effUV.y);
                        const c = effTexNode.sample(vec2(effUV.x, sampleY).mul(uUvScale));
                        If(c.a.lessThanEqual(float(0.002)), () => { Discard(); });
                        return vec4(this._srgbOutFn(c.rgb), c.a);
                    })();
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL instanced vehicle weapon bolts, muzzle flashes, & sparks (reactor_vehicles_combat.js buildFx)
                if (isFxStreak) {
                    const uCover = uniform(src.uniforms && src.uniforms.uCover ? Number(src.uniforms.uCover.value) : 0.8);
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    mat.blending = T.CustomBlending;
                    mat.blendEquation = T.AddEquation;
                    mat.blendSrc = T.OneFactor;
                    mat.blendDst = T.OneMinusSrcAlphaFactor;
                    if (src.uniforms) mat.uniforms = src.uniforms;
                    mat.__rrFxStreakUniforms = { uCover };
                    const pg = TSL.positionGeometry;
                    const rrHead = attribute("rrHead", "vec4");
                    const rrTail = attribute("rrTail", "vec4");
                    const rrTint = attribute("rrTint", "vec4");
                    // View-space billboard stretched from head to tail (exact TSL port of parts.streak)
                    const aPos = TSL.cameraViewMatrix.mul(vec4(rrHead.xyz, float(1.0))).xyz;
                    const bPos = TSL.cameraViewMatrix.mul(vec4(rrTail.xyz, float(1.0))).xyz;
                    const eye = TSL.normalize(aPos.add(bPos));
                    const wayRaw = bPos.sub(aPos);
                    const way = wayRaw.sub(eye.mul(dot(wayRaw, eye)));
                    const len = TSL.length(way);
                    const along = len.greaterThan(float(1e-4)).select(way.div(max(len, float(1e-4))), TSL.normalize(TSL.cross(eye, vec3(0.0, 1.0, 0.01))));
                    const side = TSL.normalize(TSL.cross(eye, along));
                    const wide = max(rrHead.w, aPos.z.negate().mul(0.0011));
                    const reach = wide.mul(7.0);
                    const atView = mix(aPos, bPos, pg.y).add(along.mul(pg.y.mul(2.0).sub(1.0).mul(reach))).add(side.mul(pg.x.mul(reach)));
                    mat.vertexNode = TSL.cameraProjectionMatrix.mul(vec4(atView, float(1.0)));
                    const vAt = TSL.varying(vec2(pg.x.mul(reach), pg.y.mul(len).add(pg.y.mul(2.0).sub(1.0).mul(reach))));
                    const vLong = TSL.varying(len);
                    const vWide = TSL.varying(wide);
                    const vTint = TSL.varying(rrTint.rgb);
                    const vPower = TSL.varying(rrTail.w);
                    mat.colorNode = Fn(() => {
                        const t = vLong.greaterThan(float(1e-4)).select(clamp(vAt.y.div(max(vLong, float(1e-4))), float(0.0), float(1.0)), float(0.0));
                        const thin = float(1.0).sub(t.mul(0.78));
                        const distSeg = TSL.length(vec2(vAt.x, vAt.y.sub(t.mul(vLong))));
                        const d = distSeg.div(max(vWide.mul(thin), float(1e-5)));
                        const fade = pow(max(float(1.0).sub(t), float(0.0001)), float(1.35));
                        const core = TSL.exp(d.mul(d).mul(-0.9));
                        const halo = TSL.exp(d.mul(-0.95)).mul(0.75);
                        const edge = float(1.0).sub(smoothstep(float(4.6), float(6.8), distSeg.div(max(vWide, float(1e-5)))));
                        const light = core.add(halo).mul(fade).mul(edge).mul(vPower);
                        const hotMix = clamp(core.mul(1.25).mul(float(1.0).sub(t.mul(0.6))), float(0.0), float(1.0));
                        const col = mix(vTint, vec3(1.0, 0.98, 0.92), hotMix);
                        const a = clamp(light, float(0.0), float(1.0));
                        If(a.lessThan(float(0.004)), () => { Discard(); });
                        return vec4(this._srgbOutFn(col.mul(light)), a.mul(uCover));
                    })();
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL instanced vehicle explosion fire & smoke puffs (reactor_vehicles_combat.js buildFx)
                if (isFxPuff) {
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    mat.blending = T.CustomBlending;
                    mat.blendEquation = T.AddEquation;
                    mat.blendSrc = T.OneFactor;
                    mat.blendDst = T.OneMinusSrcAlphaFactor;
                    const pg = TSL.positionGeometry;
                    const rrPlace = attribute("rrPlace", "vec4");
                    const rrState = attribute("rrState", "vec4");
                    const aView = TSL.cameraViewMatrix.mul(vec4(rrPlace.xyz, float(1.0)));
                    const qOff = vec2(pg.x, pg.y.mul(2.0).sub(1.0));
                    const pView = vec4(aView.x.add(qOff.x.mul(rrPlace.w).mul(0.6)), aView.y.add(qOff.y.mul(rrPlace.w).mul(0.6)), aView.z, float(1.0));
                    mat.vertexNode = TSL.cameraProjectionMatrix.mul(pView);
                    const vAt = TSL.varying(qOff);
                    const vState = TSL.varying(rrState);
                    mat.colorNode = Fn(() => {
                        const t = vState.y;
                        const r = TSL.length(vAt);
                        const n = sin(vAt.x.mul(5.2).add(vState.x.mul(3.7))).mul(cos(vAt.y.mul(5.2).sub(t.mul(2.4)))).mul(0.28)
                            .add(sin(vAt.x.mul(10.5).sub(vAt.y.mul(7.1))).mul(0.14));
                        const body = float(1.0).sub(smoothstep(float(0.25), float(1.0), r.add(n)));
                        const a = body.mul(smoothstep(float(0.0), float(0.04), t)).mul(float(1.0).sub(smoothstep(float(0.45), float(1.0), t))).mul(mix(float(0.62), float(0.95), vState.z));
                        If(a.lessThan(float(0.004)), () => { Discard(); });
                        const hot = vState.z.mul(clamp(float(1.25).sub(t.mul(2.3)).add(n.mul(1.2)).sub(r.mul(0.35)), float(0.0), float(1.0)));
                        const f1 = mix(vec3(0.55, 0.05, 0.01), vec3(1.0, 0.36, 0.05), smoothstep(float(0.05), float(0.4), hot));
                        const f2 = mix(f1, vec3(1.0, 0.82, 0.35), smoothstep(float(0.35), float(0.72), hot));
                        const fire = mix(f2, vec3(1.0, 0.97, 0.86), smoothstep(float(0.72), float(1.0), hot));
                        const smoke = mix(vec3(0.04), vec3(0.24, 0.23, 0.22), clamp(float(0.45).add(n).add(vAt.y.mul(0.25)).add(t.mul(0.15)), float(0.0), float(1.0)));
                        const burn = smoothstep(float(0.02), float(0.35), hot);
                        return vec4(this._srgbOutFn(mix(smoke, fire.mul(1.25), burn).mul(a)), a.mul(float(1.0).sub(burn.mul(0.25))));
                    })();
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Portal / Tunnel Opening Shader (matches reactor_3d_surround.js Openings)
                if (isOpening && src.uniforms) {
                    if (!this._dummy1x1) {
                        const d = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
                        d.needsUpdate = true;
                        this._dummy1x1 = d;
                    }
                    const viewTex = (src.uniforms.rrView && src.uniforms.rrView.value && src.uniforms.rrView.value.isTexture) ? src.uniforms.rrView.value : this._dummy1x1;
                    const viewTexNode = texture(viewTex, TSL.viewportUV);
                    const uViewOn = uniform(src.uniforms.rrViewOn ? Number(src.uniforms.rrViewOn.value) || 0 : 0);
                    const uPlain = uniform(src.uniforms.rrPlain ? Number(src.uniforms.rrPlain.value) || 0 : 0);
                    const uLinked = uniform(src.uniforms.rrLinked ? Number(src.uniforms.rrLinked.value) || 0 : 0);
                    const uFlare = uniform(src.uniforms.rrFlare ? Number(src.uniforms.rrFlare.value) || 0 : 0);
                    const uViewMix = uniform(src.uniforms.rrViewMix ? Number(src.uniforms.rrViewMix.value) : 0.74);
                    const uPCol = uniform(src.uniforms.rrColor && src.uniforms.rrColor.value ? src.uniforms.rrColor.value.clone() : new T.Color(1, 0.85, 0.6));
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    mat.uniforms = src.uniforms;
                    mat.__rrOpeningUniforms = { uViewOn, uPlain, uLinked, uFlare, uViewMix, uPCol, viewTexNode };
                    mat.colorNode = Fn(() => {
                        const p = uv().mul(2.0).sub(1.0);
                        const r = TSL.length(p);
                        const farCol = vec3(0.0, 0.0, 0.0).toVar();
                        If(uViewOn.greaterThan(float(0.5)), () => {
                            farCol.assign(viewTexNode.rgb);
                        });
                        const outCol = vec4(0.0, 0.0, 0.0, 0.0).toVar();
                        If(uPlain.greaterThan(float(0.5)), () => {
                            // Plain tunnel/doorway opening: shows live 3D far-map view when ready, or a subtle dark
                            // recessed tunnel mouth (never a flat beige wall!) during the brief moment before target loads.
                            If(uViewOn.greaterThan(float(0.5)), () => {
                                outCol.assign(vec4(farCol.add(vec3(uFlare.mul(0.6))), float(1.0)));
                            }).Else(() => {
                                const edgeV = smoothstep(float(0.0), float(0.25), uv().y);
                                const shade = mix(vec3(0.02, 0.025, 0.03), vec3(0.05, 0.06, 0.075), edgeV);
                                outCol.assign(vec4(shade.add(vec3(uFlare.mul(0.3))), float(1.0)));
                            });
                        }).Else(() => {
                            // Swirling colored portal opening
                            const edge = float(1.0).sub(smoothstep(float(0.82), float(1.0), r));
                            If(edge.lessThan(float(0.01)), () => { Discard(); });
                            const rim = smoothstep(float(0.68), float(0.92), r).mul(edge);
                            const swirl = float(0.5).add(sin(r.mul(10.0).sub(sn.time.mul(3.2))).mul(0.5));
                            const col = mix(vec3(uPCol.r, uPCol.g, uPCol.b).mul(0.3), vec3(uPCol.r, uPCol.g, uPCol.b).mul(1.6), clamp(swirl.mul(0.55).add(rim), float(0.0), float(1.0)))
                                .add(vec3(rim.mul(0.35).add(uFlare.mul(0.8)))).toVar();
                            const alpha = edge.mul(mix(float(0.3), float(0.95), max(rim, swirl.mul(uLinked)))).mul(mix(float(0.45), float(1.0), uLinked)).add(uFlare.mul(edge).mul(0.3)).toVar();
                            If(uViewOn.greaterThan(float(0.5)), () => {
                                const inner = edge.mul(float(1.0).sub(rim)).mul(float(1.0).sub(uFlare.mul(0.5)));
                                col.assign(mix(col, farCol, inner.mul(uViewMix)));
                                alpha.assign(max(alpha, inner));
                            });
                            outCol.assign(vec4(col, clamp(alpha, float(0.0), float(1.0))));
                        });
                        return vec4(this._srgbOutFn(outCol.rgb), outCol.a);
                    })();
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Water Shader (shared _waterArchetypes via materialReference: 1 compiled pipeline
                // shared across all lakes/rivers/ponds instead of compiling per water body!)
                if (isWater && (ud.rrWaterLook || ud.rrWaterForm || src.__reactorWater)) {
                    const geomAttrs = object && object.geometry && object.geometry.attributes ? object.geometry.attributes : null;
                    const hasDepth = !!(geomAttrs && geomAttrs.rrDepth);
                    const hasEdge = !!(geomAttrs && geomAttrs.rrEdge);
                    const hasFlow = !!(geomAttrs && geomAttrs.rrFlow);
                    const hasRapid = !!(geomAttrs && geomAttrs.rrRapid);
                    const hasWMap = !!(src.map && src.map.isTexture);
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    mat._rrWLook = ud.rrWaterLook ? ud.rrWaterLook.clone() : new T.Vector4(0.45, 0.12, 0, 0);
                    mat._rrWTint = ud.rrWaterTint ? ud.rrWaterTint.clone() : new T.Color(1, 1, 1);
                    mat._rrWCol = ud.rrWaterColour ? ud.rrWaterColour.clone() : new T.Vector4(0, 0, 0, 0);
                    mat._rrWForm = ud.rrWaterForm ? ud.rrWaterForm.clone() : new T.Vector4(0.6, 1, 0, 0);
                    mat._rrWGlow = ud.rrWaterGlow ? ud.rrWaterGlow.clone() : new T.Vector4(0, 0, 0, 0);
                    mat.__rrWaterUniforms = {
                        uWLook: { value: mat._rrWLook },
                        uWTint: { value: mat._rrWTint },
                        uWCol: { value: mat._rrWCol },
                        uWForm: { value: mat._rrWForm },
                        uWGlow: { value: mat._rrWGlow }
                    };

                    const waterKey = (hasDepth ? 1 : 0) | (hasEdge ? 2 : 0) | (hasFlow ? 4 : 0) | (hasRapid ? 8 : 0) | (hasWMap ? 16 : 0);
                    const waterArchetypes = this._waterArchetypes || (this._waterArchetypes = new Map());
                    let waterArch = waterArchetypes.get(waterKey);
                    if (!waterArch) {
                        const mRef = TSL.materialReference;
                        const uWLook = mRef("_rrWLook", "vec4");
                        const uWTint = mRef("_rrWTint", "color");
                        const uWCol = mRef("_rrWCol", "vec4");
                        const uWForm = mRef("_rrWForm", "vec4");
                        const uWGlow = mRef("_rrWGlow", "vec4");
                        const mWMap = hasWMap ? mRef("map", "texture") : null;

                        const pg = TSL.positionGeometry;
                        const aDepth = hasDepth ? attribute("rrDepth", "float") : float(1.0);
                        const aEdge = hasEdge ? attribute("rrEdge", "float") : float(1.0);
                        const aFlow = hasFlow ? attribute("rrFlow", "vec2") : vec2(0.16, 0.07);
                        const aRapid = hasRapid ? attribute("rrRapid", "float") : float(0.0);
                        const amp1 = float(hasFlow ? 0.022 : 0.032).mul(uWForm.y);
                        const amp2 = float(hasFlow ? 0.014 : 0.020).mul(uWForm.y);
                        const pace = mix(float(0.25), float(1.0), clamp(uWForm.y, float(0.0), float(1.0)));
                        const ph1 = pg.x.mul(0.9).add(pg.z.mul(0.45)).sub(sn.time.mul(1.1).mul(pace));
                        const ph2 = pg.x.mul(-0.35).add(pg.z.mul(0.8)).sub(sn.time.mul(1.7).mul(pace));
                        const calm = smoothstep(float(0.0), float(0.8), aDepth);
                        const lift = sin(ph1).mul(amp1).add(sin(ph2).mul(amp2));
                        const wDx = cos(ph1).mul(amp1.mul(0.45)).add(cos(ph2).mul(amp2.mul(-0.2)));
                        const wDz = cos(ph1).mul(amp1.mul(0.22)).add(cos(ph2).mul(amp2.mul(0.45)));

                        const posNode = vec3(pg.x, pg.y.add(lift.mul(calm)), pg.z);
                        const vDepth = TSL.varying(aDepth);
                        const vEdge = TSL.varying(aEdge);
                        const vFlow = TSL.varying(aFlow);
                        const vRapid = TSL.varying(aRapid);
                        const vWaveN = TSL.varying(TSL.normalize(vec3(wDx.mul(calm).negate(), float(1.0), wDz.mul(calm).negate())));
                        const vSwell = TSL.varying(lift.div(max(amp1.add(amp2), float(0.0001))).mul(calm));

                        const lightFnW = this._lightFn;
                        const shadowFnW = this._shadowFnFast || this._shadowFn;
                        const toneFnW = this._toneFn;

                        const colNode = Fn(() => {
                            const wp = positionWorld;
                            const viewVec = TSL.cameraPosition.sub(wp);
                            const viewDist = TSL.length(viewVec);
                            const viewDir = viewVec.div(max(viewDist, float(1e-4)));
                            const farFade = smoothstep(float(25.0), float(80.0), viewDist);

                            // Dual-phase scrolling flow/wind ripple & brightness detail
                            const cycle = sn.time.mul(0.35);
                            const phaseA = TSL.fract(cycle);
                            const phaseB = TSL.fract(cycle.add(0.5));
                            const fade = abs(float(1.0).sub(phaseA.mul(2.0)));
                            const flowSpeed = TSL.length(vFlow);
                            const run = vec2(vFlow.x, vFlow.y.negate()).mul(1.6);
                            const wBase = vec2(wp.x, wp.z.negate());
                            const wA = wBase.mul(0.55).sub(run.mul(phaseA));
                            const wB = wBase.mul(0.55).sub(run.mul(phaseB)).add(vec2(0.37, 0.61));

                            const bright = float(0.5).toVar();
                            if (mWMap) {
                                const sA = mWMap.sample(wA).rgb;
                                const sB = mWMap.sample(wB).rgb;
                                const running = mix(sA, sB, fade);
                                const lum = dot(running, vec3(0.3, 0.59, 0.11));
                                bright.assign(clamp(float(0.5).add(lum.sub(0.5).mul(2.0)), float(0.0), float(1.0)));
                            }

                            // Multi-directional fine crossing ripple trains for crisp water shimmer
                            const along = flowSpeed.greaterThan(float(0.01)).select(run.div(max(flowSpeed.mul(1.6), float(0.001))), vec2(1.0, 0.0));
                            const across = vec2(along.y.negate(), along.x);
                            const k1 = along.mul(3.8).add(across.mul(1.7));
                            const k2 = along.mul(2.3).sub(across.mul(3.6));
                            const k3 = along.mul(6.4).add(across.mul(5.1));
                            const rA = k1.mul(cos(dot(k1, wBase.sub(run.mul(phaseA)))).mul(0.45))
                                .add(k2.mul(cos(dot(k2, wBase.sub(run.mul(phaseA))).add(1.7)).mul(0.35)))
                                .add(k3.mul(cos(dot(k3, wBase.sub(run.mul(phaseA))).add(0.4)).mul(0.20)));
                            const rB = k1.mul(cos(dot(k1, wBase.sub(run.mul(phaseB)).add(vec2(0.71, 0.29)))).mul(0.45))
                                .add(k2.mul(cos(dot(k2, wBase.sub(run.mul(phaseB)).add(vec2(0.71, 0.29))).add(1.7)).mul(0.35)))
                                .add(k3.mul(cos(dot(k3, wBase.sub(run.mul(phaseB)).add(vec2(0.71, 0.29))).add(0.4)).mul(0.20)));
                            const ripScale = float(0.35).add(smoothstep(float(0.1), float(1.2), flowSpeed).mul(0.65));
                            const ripple = mix(rA, rB, fade).mul(vec2(1.0, -1.0)).mul(ripScale);

                            const waveN = TSL.normalize(mix(
                                vWaveN.add(vec3(ripple.x.negate(), float(0.0), ripple.y.negate()).mul(float(0.055).mul(uWForm.y))),
                                vec3(0.0, 1.0, 0.0),
                                farFade
                            ));

                            // Depth-graded liquid color (shallow green-teal -> deep blue-green, or custom colour)
                            const deepness = smoothstep(float(0.05), float(1.1), vDepth);
                            const shallow = uWCol.w.greaterThan(float(0.5)).select(uWCol.rgb.mul(0.5), vec3(0.10, 0.16, 0.12));
                            const deep = uWCol.w.greaterThan(float(0.5)).select(uWCol.rgb.mul(0.22), vec3(0.015, 0.055, 0.085));
                            const tint = mix(shallow, deep, deepness);
                            const body = tint.mul(float(0.72).add(bright.mul(0.56)));

                            // Sun glint & smooth sky-horizon-zenith Fresnel reflection
                            const sunDir = TSL.normalize(mix(vec3(0.12, 0.55, -0.83), TSL.normalize(sn.keyDir), sn.keyIsSun));
                            const halfV = TSL.normalize(sunDir.add(viewDir));
                            const ndh = max(dot(waveN, halfV), float(0.0));
                            const glint = pow(ndh, float(220.0)).mul(1.3).add(pow(ndh, float(42.0)).mul(0.14));
                            const fresnel = float(0.03).add(pow(float(1.0).sub(max(dot(waveN, viewDir), float(0.0))), float(5.0)).mul(0.97));

                            const refDir = TSL.reflect(viewDir.negate(), waveN);
                            const refUp = clamp(refDir.y, float(0.0), float(1.0));
                            const skyCol = mix(vec3(0.42, 0.56, 0.70), vec3(0.15, 0.30, 0.52), pow(refUp, float(0.75))).toVar();
                            const wEnvTex = WGPU.EnvProbe.texture();
                            if (wEnvTex) {
                                If(sn.envProbeActive.greaterThan(float(0.5)), () => {
                                    const probeDir = vec3(refDir.x, max(refDir.y, float(0.01)), refDir.z);
                                    skyCol.assign(TSL.cubeTexture(wEnvTex, probeDir, clamp(uWLook.y.mul(4.0), float(0.0), float(5.0))).rgb);
                                });
                            }
                            const reflCol = skyCol.mul(vec3(uWTint.r, uWTint.g, uWTint.b));

                            const baseMir = min(uWLook.x.div(0.45), float(1.0)).mul(fresnel).mul(0.88);
                            const floorMir = pow(smoothstep(float(0.45), float(1.0), uWLook.x), float(1.5))
                                .mul(mix(float(0.75), float(0.95), float(1.0).sub(uWLook.y)));
                            const mirShare = clamp(floorMir.add(float(1.0).sub(floorMir).mul(baseMir)), float(0.0), float(0.94));

                            const bodyCol = body.toVar();
                            const shore = float(1.0).sub(smoothstep(float(0.02), float(0.22), vDepth));
                            const lace = shore.mul(smoothstep(float(0.35), float(0.7), bright.add(shore.mul(0.35))))
                                .mul(smoothstep(float(-0.02), float(0.03), vDepth)).mul(float(1.0).sub(uWCol.w));
                            const rapidFoam = clamp(vRapid.mul(0.75).mul(smoothstep(float(0.5), float(0.85), bright)), float(0.0), float(1.0));
                            const foam = clamp(max(rapidFoam, lace.mul(0.7)), float(0.0), float(1.0));
                            bodyCol.assign(mix(bodyCol, vec3(0.55, 0.60, 0.62), foam));

                            const wSunVis = shadowFnW(wp, vec3(0.0, 1.0, 0.0));
                            const litTerm = lightFnW(wp, vec3(0.0, 1.0, 0.0), float(0.0), float(0.0), wSunVis);
                            const litBody = bodyCol.mul(litTerm);
                            const reflFinal = sn.envProbeActive.greaterThan(float(0.5)).select(reflCol, reflCol.mul(litTerm));
                            const lit = mix(litBody, reflFinal, clamp(mirShare.add(0.22), float(0.0), float(0.90)).mul(float(1.0).sub(foam.mul(0.85)))).toVar();
                            lit.addAssign(vec3(glint.mul(0.65).mul(wSunVis)).mul(float(1.0).sub(uWForm.z)));
                            If(uWGlow.w.greaterThan(float(0.001)), () => {
                                const pulse = float(0.65).add(vSwell.mul(0.2)).add(bright.mul(0.3));
                                lit.addAssign(uWGlow.rgb.mul(uWGlow.w.mul(pulse).mul(float(1.0).sub(mirShare.mul(0.5)))));
                            });

                            const baseOp = mix(float(0.35), float(0.94), deepness);
                            const clearX = uWForm.x.div(0.6);
                            const through = clamp(float(1.0).sub(baseOp).mul(clearX), float(0.0), float(1.0));
                            const op = max(float(1.0).sub(through), max(min(fresnel, float(0.85)), max(foam, mirShare)));
                            const alpha = clamp(op.mul(smoothstep(float(0.0), float(0.3), vDepth)).mul(vEdge), float(0.0), float(1.0));

                            const surfPos = vec3(wp.x, max(wp.y, sn.waterMaxLevel.add(0.05)), wp.z);
                            return vec4(toneFnW(lit, surfPos), alpha);
                        })();
                        waterArch = { posNode, colNode };
                        waterArchetypes.set(waterKey, waterArch);
                    }
                    mat.positionNode = waterArch.posNode;
                    mat.colorNode = waterArch.colNode;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Lazy 1x1 fallback textures so untextured standard meshes & 1..3-class LayeredParts share ONE ubershader pipeline!
                if (!this._white1x1) {
                    const w = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
                    w.colorSpace = T.SRGBColorSpace;
                    w.needsUpdate = true;
                    this._white1x1 = w;
                }
                if (!this._dummyArr1x1) {
                    const da = new T.DataArrayTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, 1);
                    da.minFilter = T.NearestFilter;
                    da.magFilter = T.NearestFilter;
                    da.generateMipmaps = false;
                    da.needsUpdate = true;
                    this._dummyArr1x1 = da;
                }

                // Shared Sky Dome Archetype (1 compiled pipeline for EVERY map & neighbor sky dome, infinite far-plane depth!)
                if (isSky) {
                    if (!this._skyVertexNode) {
                        this._skyVertexNode = Fn(() => {
                            const clip = TSL.cameraProjectionMatrix.mul(TSL.modelViewMatrix).mul(vec4(TSL.positionLocal, 1.0));
                            return vec4(clip.x, clip.y, clip.w.mul(float(0.99999)), clip.w);
                        })();
                    }
                    if (!this._skyColorNode) {
                        const mRef = TSL.materialReference;
                        const mCol = mRef("color", "color");
                        const mOp = mRef("opacity", "float");
                        const mMap = mRef("map", "texture");
                        const mSkyWin = mRef("_rrSkyWin", "float");
                        this._skyColorNode = Fn(() => {
                            If(mSkyWin.greaterThan(float(0.5)), () => {
                                const skyDir = positionWorld.sub(TSL.cameraPosition);
                                const open = float(0.0).toVar();
                                If(skyDir.y.greaterThan(float(0.0001)), () => {
                                    const nCuts = int(sn.lvlCount);
                                    TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                        const sb = sn.lvlBox.element(i);
                                        const bd = sn.lvlBand.element(i);
                                        const st = bd.y.sub(TSL.cameraPosition.y).div(skyDir.y);
                                        const shx = TSL.cameraPosition.x.add(skyDir.x.mul(st));
                                        const shz = TSL.cameraPosition.z.add(skyDir.z.mul(st));
                                        const inside = st.greaterThan(float(0.0))
                                            .and(shx.greaterThan(sb.x)).and(shz.greaterThan(sb.y))
                                            .and(shx.lessThan(sb.z)).and(shz.lessThan(sb.w));
                                        If(inside, () => { open.assign(float(1.0)); });
                                    });
                                });
                                If(open.lessThan(float(0.5)), () => { Discard(); });
                            });
                            const tex = mMap;
                            const rgb = vec3(mCol.r, mCol.g, mCol.b).mul(tex.rgb);
                            const gray = dot(rgb, vec3(0.299, 0.587, 0.114));
                            const skyCol = mix(rgb, vec3(gray), clamp(sn.tone.w, float(0.0), float(1.0))).add(sn.tone.xyz);
                            return vec4(this._srgbOutFn(skyCol), mOp.mul(tex.a));
                        })();
                    }
                    if (!mat.map) mat.map = this._white1x1;
                    mat._rrSkyWin = ud && ud.rrSkyWindow ? (Number(ud.rrSkyWindow.value) || 0) : 0;
                    mat.__rrIsSky = true;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.vertexNode = this._skyVertexNode;
                    mat.colorNode = this._skyColorNode;
                    this.syncDynamicProps(src, mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Shared Ubershader Standard Archetype Fast-Path (95%+ of all buildings, props, trees, vehicles, walls, billboards):
                // Collapsed to 5 core bits (lit, VC, discard, surf2D, em2D) via _white1x1 & uniform flags so ALL matte,
                // shiny, emissive, untextured, hit-flash, and cutaway props share ~4 compiled pipelines across the ENTIRE game!
                if (!layers && !isPieceAtlas && !groundSlope && !isSky && !isWater && !isHaze && !isFoliage && !isBush
                    && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening && !src.isShaderMaterial) {
                    const selfLit = !!src.__reactorSelfLit;
                    const litActive = isLit && !selfLit;
                    const hasVC = !!src.vertexColors;
                    const isVC4 = !!(hasVC && geomAttrs && geomAttrs.color && geomAttrs.color.itemSize >= 4);
                    const hasAlphaTest = (src.alphaTest || 0) > 0;
                    const useFaceVal = (litActive && R.facesLight && R.facesLight(src)) ? 1.0 : 0.0;

                    // Resolve PBR shine / metallic finish
                    const rawShine = (litActive && typeof R.shineOf === "function") ? R.shineOf(src) : null;
                    let shineSpec = null;
                    if (rawShine && rawShine.vector && rawShine.vector.x > 0) {
                        shineSpec = {
                            vec: rawShine.vector,
                            tint: rawShine.tint || new T.Color(1, 1, 1),
                            albedo: (rawShine.albedo && typeof rawShine.albedo === "object") ? (rawShine.albedo.value || 0) : (rawShine.albedo || 0),
                            surfaceMap: (ud && ud.rrSurfaceMap && ud.rrSurfaceMap.isTexture) ? ud.rrSurfaceMap : null,
                            coat: (ud && ud.rrClearcoat && ud.rrClearcoat.factor > 0) ? ud.rrClearcoat : null
                        };
                    } else if (litActive && (src.isMeshStandardMaterial || src.isMeshPhysicalMaterial)
                        && ((src.metalness || 0) > 0.05 || (src.roughness !== undefined && src.roughness < 0.7))) {
                        shineSpec = {
                            vec: new T.Vector4(1.0, src.roughness !== undefined ? src.roughness : 0.5, src.metalness || 0.0, 0.0),
                            tint: new T.Color(1, 1, 1),
                            albedo: 1,
                            surfaceMap: (src.metalnessMap && src.metalnessMap.isTexture) ? src.metalnessMap
                                : ((src.roughnessMap && src.roughnessMap.isTexture) ? src.roughnessMap : null),
                            coat: (src.clearcoat > 0) ? { factor: src.clearcoat, roughness: src.clearcoatRoughness || 0.1 } : null
                        };
                    }
                    const hasSurf2D = !!(hasUv && shineSpec && shineSpec.surfaceMap && !shineSpec.surfaceMap.isDataArrayTexture);
                    const emMap2D = (hasUv && ud && ud.rrEmissiveMap && ud.rrEmissiveMap.isTexture && !ud.rrEmissiveMap.isDataArrayTexture) ? ud.rrEmissiveMap : null;
                    const hasEm2D = !!emMap2D;
                    const hasCutaway = !!(isLit && isPieces);
                    const hasLvlCut = !!(isLit && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                    // Single discard bit preserves Hardware Early-Z on all opaque meshes without forking cutaway/alpha/lvlCut!
                    const hasDiscard = !!(hasAlphaTest || hasCutaway || hasLvlCut);

                    const archKey = (litActive ? 1 : 0) | (hasVC ? (isVC4 ? 4 : 2) : 0)
                        | (hasDiscard ? 8 : 0) | (hasSurf2D ? 16 : 0) | (hasEm2D ? 32 : 0)
                        | (hasUv ? 0 : 64);

                    let sharedColorNode = this._archetypes.get(archKey);
                    if (!sharedColorNode) {
                        const mRef = TSL.materialReference;
                        const mCol = mRef("color", "color");
                        const mOp = mRef("opacity", "float");
                        const mMap = hasUv ? mRef("map", "texture") : null;
                        const mBlend = mRef("_rrBlend", "vec4");
                        const mEmissive = mRef("_rrEmissive", "vec3");
                        const mLvlClip = hasDiscard ? mRef("_rrLvlClip", "vec3") : null;
                        const mFlags = mRef("_rrFlags", "vec4");
                        const mShineVec = litActive ? mRef("_rrShineVec", "vec4") : null;
                        const mShineTint = litActive ? mRef("_rrShineTint", "vec3") : null;
                        const mCoatVec = litActive ? mRef("_rrCoatVec", "vec2") : null;
                        const mSurfMap = hasSurf2D ? mRef("_rrSurfMap", "texture") : null;
                        const mEmMap = hasEm2D ? mRef("_rrEmMap", "texture") : null;
                        const lightFnS = this._lightFn, shadowFnS = this._shadowFn, toneFnS = this._toneFn;
                        const lvlCutFnS = this._lvlCutFn, shineFnS = this._shineFn;

                        sharedColorNode = Fn(() => {
                            if (hasDiscard) {
                                if (mLvlClip && lvlCutFnS) {
                                    lvlCutFnS(positionWorld, normalWorld, mLvlClip);
                                }
                                const wp = positionWorld;
                                const cutHit = mFlags.y.greaterThan(float(0.25))
                                    .and(wp.y.greaterThan(sn.cutTop))
                                    .and(wp.x.greaterThanEqual(sn.cutBox.x))
                                    .and(wp.z.greaterThanEqual(sn.cutBox.y))
                                    .and(wp.x.lessThanEqual(sn.cutBox.z))
                                    .and(wp.z.lessThanEqual(sn.cutBox.w));
                                If(cutHit, () => { Discard(); });
                            }
                            const base = vec4(mCol.r, mCol.g, mCol.b, mOp).toVar();
                            if (hasVC) {
                                if (isVC4) {
                                    const vc4 = attribute("color", "vec4");
                                    base.rgb.mulAssign(vc4.rgb);
                                    base.a.mulAssign(vc4.a);
                                } else {
                                    base.rgb.mulAssign(vertexColor().rgb);
                                }
                            }
                            if (hasUv && mMap) {
                                const tex = mMap;
                                base.rgb.mulAssign(tex.rgb);
                                base.a.mulAssign(tex.a);
                            }
                            if (hasDiscard) {
                                If(mFlags.z.greaterThan(float(0.0001)).and(base.a.lessThan(mFlags.z)), () => { Discard(); });
                            }
                            const litRgb = base.rgb.toVar();
                            const shVal = float(1.0).toVar();
                            if (litActive) {
                                shVal.assign(shadowFnS(positionWorld, normalWorld));
                                const archFlagS = mFlags.y.greaterThan(float(0.75)).select(float(1.0), float(0.0));
                                const lightTerm = lightFnS(positionWorld, normalWorld, mFlags.x, archFlagS, shVal);
                                litRgb.mulAssign(lightTerm);
                                if (shineFnS) {
                                    If(mShineVec.x.greaterThan(float(0.001)), () => {
                                        const sVec = vec4(mShineVec).toVar();
                                        if (hasSurf2D) {
                                            const surf = mSurfMap.rgb;
                                            sVec.y.assign(clamp(sVec.y.mul(surf.g), float(0.02), float(1.0)));
                                            sVec.z.assign(clamp(sVec.z.mul(surf.b), float(0.0), float(1.0)));
                                        }
                                        litRgb.assign(shineFnS(positionWorld, normalWorld, base.rgb, litRgb, sVec, mShineTint, mFlags.w, mCoatVec, shVal));
                                    });
                                }
                            }
                            if (hasEm2D) {
                                litRgb.addAssign(mEmissive.mul(mEmMap.rgb));
                            } else {
                                litRgb.addAssign(mEmissive);
                            }
                            litRgb.assign(mix(litRgb, mBlend.rgb, clamp(mBlend.a, float(0.0), float(1.0))));
                            const finalRgb = toneFnS(litRgb, positionWorld);
                            return vec4(finalRgb, base.a);
                        })();
                        this._archetypes.set(archKey, sharedColorNode);
                    }

                    if (hasUv && !mat.map) mat.map = this._white1x1;
                    mat.__rrNeedsUv = hasUv;
                    const initClipS = src.__rrLvlClip && src.__rrLvlClip.value;
                    mat._rrBlend = new T.Vector4(0, 0, 0, 0);
                    mat._rrEmissive = new T.Vector3(0, 0, 0);
                    if (hasDiscard) mat._rrLvlClip = initClipS ? new T.Vector3(initClipS[0], initClipS[1], initClipS[2]) : new T.Vector3(0, 0, 0);
                    mat._rrFlags = new T.Vector4(useFaceVal, isPieces ? (src.__reactorRock ? 0.5 : 1.0) : 0.0, src.alphaTest || 0, shineSpec ? shineSpec.albedo : 0);
                    if (litActive) {
                        mat._rrShineVec = shineSpec ? shineSpec.vec.clone() : new T.Vector4(0, 0.5, 0, 0);
                        mat._rrShineTint = shineSpec ? new T.Vector3(shineSpec.tint.r, shineSpec.tint.g, shineSpec.tint.b) : new T.Vector3(1, 1, 1);
                        mat._rrCoatVec = new T.Vector2(shineSpec && shineSpec.coat ? shineSpec.coat.factor : 0, shineSpec && shineSpec.coat ? (shineSpec.coat.roughness || 0.1) : 0.1);
                        if (hasSurf2D) mat._rrSurfMap = shineSpec.surfaceMap;
                    }
                    if (hasEm2D) mat._rrEmMap = emMap2D;
                    mat.colorNode = sharedColorNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.__rrHasLvlCut = hasLvlCut;
                    this.syncDynamicProps(src, mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Shared Ubershader LayeredParts & StillParts-Look Archetype (Characters, NPCs, Battle Bots, & Vehicles):
                // Collapsed from 17 bits to 4 core bits (hasBaseArr, lit, VC, discard, surf2D) by padding unused base/surf
                // slots with _dummyArr1x1 and gating shine/glow/cut via _rrLFlags -> ALL NPC outfits share ~2 pipelines!
                if (layers && layers.table && layers.base && !isPieceAtlas && !groundSlope
                    && !isSky && !isWater && !isHaze && !isFoliage && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening) {
                    const selfLitL = !!src.__reactorSelfLit;
                    const litActiveL = isLit && !selfLitL;
                    const rawClsL = layers.classes !== undefined ? (layers.classes | 0) : layers.base.length;
                    const nClsL = Math.max(0, Math.min(4, Math.min(rawClsL, layers.base.length)));
                    const hasBaseArr = nClsL > 0;
                    const hasCutL = !!layers.cut;
                    const hasGlowL = !!(layers.glow && layers.table.image && layers.table.image.width >= 6 && hasBaseArr);
                    const hasVCL = !!src.vertexColors;
                    const isVC4L = !!(hasVCL && geomAttrs && geomAttrs.color && geomAttrs.color.itemSize >= 4);
                    const hasAlphaL = (src.alphaTest || 0) > 0;
                    const useFaceL = (litActiveL && R.facesLight && R.facesLight(src)) ? 1.0 : 0.0;

                    const rawShineL = (litActiveL && typeof R.shineOf === "function") ? R.shineOf(src) : null;
                    let shineSpecL = null;
                    if (rawShineL && rawShineL.vector && rawShineL.vector.x > 0) {
                        shineSpecL = {
                            vec: rawShineL.vector,
                            tint: rawShineL.tint || new T.Color(1, 1, 1),
                            albedo: (rawShineL.albedo && typeof rawShineL.albedo === "object") ? (rawShineL.albedo.value || 0) : (rawShineL.albedo || 0),
                            surfaceMap: (ud && ud.rrSurfaceMap && ud.rrSurfaceMap.isTexture) ? ud.rrSurfaceMap : null,
                            coat: (ud && ud.rrClearcoat && ud.rrClearcoat.factor > 0) ? ud.rrClearcoat : null
                        };
                    }
                    const hasShineL = !!shineSpecL;
                    const hasSurfArrL = !!(shineSpecL && shineSpecL.surfaceMap && shineSpecL.surfaceMap.isDataArrayTexture);
                    const hasSurf2DL = !!(shineSpecL && shineSpecL.surfaceMap && !shineSpecL.surfaceMap.isDataArrayTexture);
                    const hasLvlCutL = !!(isLit && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                    const hasDiscardL = !!(hasCutL || hasAlphaL || hasLvlCutL);

                    const lArchKey = (hasBaseArr ? 1 : 0) | (litActiveL ? 2 : 0)
                        | (hasVCL ? (isVC4L ? 8 : 4) : 0) | (hasDiscardL ? 16 : 0) | (hasSurf2DL ? 32 : 0);

                    let sharedLayeredNode = this._layeredArchetypes.get(lArchKey);
                    if (!sharedLayeredNode) {
                        const mRef = TSL.materialReference;
                        const mCol = mRef("color", "color");
                        const mOp = mRef("opacity", "float");
                        const mBlend = mRef("_rrBlend", "vec4");
                        const mLvlClip = hasDiscardL ? mRef("_rrLvlClip", "vec3") : null;
                        const mFlags = mRef("_rrFlags", "vec4");
                        // _rrLFlags = (hasSurfArr, hasGlow, hasCut, hasShine)
                        const mLFlags = mRef("_rrLFlags", "vec4");
                        const mTable = mRef("_rrLTable", "texture");
                        const mBases = hasBaseArr ? [
                            mRef("_rrLBase0", "texture"), mRef("_rrLBase1", "texture"),
                            mRef("_rrLBase2", "texture"), mRef("_rrLBase3", "texture")
                        ] : null;
                        const mShineVec = litActiveL ? mRef("_rrShineVec", "vec4") : null;
                        const mShineTint = litActiveL ? mRef("_rrShineTint", "vec3") : null;
                        const mCoatVec = litActiveL ? mRef("_rrCoatVec", "vec2") : null;
                        const mSurf = (litActiveL && (hasBaseArr || hasSurf2DL)) ? mRef("_rrLSurf", "texture") : null;
                        const lightFnL = this._lightFn, shadowFnL = this._shadowFn, toneFnL = this._toneFn;
                        const lvlCutFnL = this._lvlCutFn, shineFnL = this._shineFn;
                        const needsUvL = hasBaseArr || hasSurf2DL;

                        sharedLayeredNode = Fn(() => {
                            if (hasDiscardL && mLvlClip && lvlCutFnL) {
                                lvlCutFnL(positionWorld, normalWorld, mLvlClip);
                            }
                            const base = vec4(mCol.r, mCol.g, mCol.b, mOp).toVar();
                            if (hasVCL) {
                                if (isVC4L) {
                                    const vc4 = attribute("color", "vec4");
                                    base.rgb.mulAssign(vc4.rgb);
                                    base.a.mulAssign(vc4.a);
                                } else {
                                    base.rgb.mulAssign(vertexColor().rgb);
                                }
                            }
                            const row = int(attribute("rrLayer", "float").add(0.5));
                            const rowA = hasBaseArr ? mTable.load(TSL.ivec2(int(0), row)) : null;
                            const rowD = (hasDiscardL || litActiveL) ? mTable.load(TSL.ivec2(int(3), row)) : null;
                            const rowE = mTable.load(TSL.ivec2(int(4), row));
                            const uv0 = needsUvL ? uv() : null;
                            if (hasBaseArr) {
                                const texCol = vec4(1.0, 1.0, 1.0, 1.0).toVar();
                                If(rowA.x.greaterThanEqual(float(-0.5)), () => {
                                    const slice = int(rowA.x.add(0.5));
                                    const cls = rowE.w;
                                    If(cls.lessThan(float(0.5)), () => {
                                        texCol.assign(mBases[0].sample(uv0).depth(slice));
                                    }).ElseIf(cls.lessThan(float(1.5)), () => {
                                        texCol.assign(mBases[1].sample(uv0).depth(slice));
                                    }).ElseIf(cls.lessThan(float(2.5)), () => {
                                        texCol.assign(mBases[2].sample(uv0).depth(slice));
                                    }).Else(() => {
                                        texCol.assign(mBases[3].sample(uv0).depth(slice));
                                    });
                                });
                                base.rgb.mulAssign(texCol.rgb);
                                base.a.mulAssign(texCol.a);
                            }
                            if (hasDiscardL) {
                                If(mLFlags.z.greaterThan(float(0.5)).and(base.a.lessThan(rowD.z)), () => { Discard(); });
                                If(mFlags.z.greaterThan(float(0.0001)).and(base.a.lessThan(mFlags.z)), () => { Discard(); });
                            }
                            const litRgb = base.rgb.toVar();
                            const shVal = float(1.0).toVar();
                            if (litActiveL) {
                                shVal.assign(shadowFnL(positionWorld, normalWorld));
                                const lightTerm = lightFnL(positionWorld, normalWorld, mFlags.x, float(0.0), shVal);
                                litRgb.mulAssign(lightTerm);
                                if (shineFnL) {
                                    If(mLFlags.w.greaterThan(float(0.5)), () => {
                                        const rowC = mTable.load(TSL.ivec2(int(2), row));
                                        const sVec = (hasBaseArr ? vec4(mShineVec) : vec4(rowC)).toVar();
                                        if (hasBaseArr) {
                                            If(rowC.x.greaterThan(float(0.0)), () => { sVec.assign(rowC); });
                                        }
                                        If(sVec.x.greaterThan(float(0.001)), () => {
                                            if (hasSurf2DL) {
                                                const surf = mSurf.rgb;
                                                sVec.y.assign(clamp(sVec.y.mul(surf.g), float(0.02), float(1.0)));
                                                sVec.z.assign(clamp(sVec.z.mul(surf.b), float(0.0), float(1.0)));
                                            } else if (hasBaseArr) {
                                                If(mLFlags.x.greaterThan(float(0.5)).and(rowA.z.greaterThanEqual(float(-0.5))), () => {
                                                    const sSlice = int(rowA.z.add(0.5));
                                                    const surfArr = mSurf.sample(uv0).depth(sSlice).rgb;
                                                    sVec.y.assign(clamp(sVec.y.mul(surfArr.g), float(0.02), float(1.0)));
                                                    sVec.z.assign(clamp(sVec.z.mul(surfArr.b), float(0.0), float(1.0)));
                                                });
                                            }
                                            const cVec = hasBaseArr
                                                ? mCoatVec
                                                : vec2(mCoatVec.x.mul(rowD.x), max(mCoatVec.y, rowD.y));
                                            litRgb.assign(shineFnL(positionWorld, normalWorld, base.rgb, litRgb, sVec, mShineTint, mFlags.w, cVec, shVal));
                                        });
                                    });
                                }
                            }
                            const glowRgb = vec3(rowE.rgb).toVar();
                            if (hasBaseArr) {
                                If(mLFlags.y.greaterThan(float(0.5)), () => {
                                    const rowF = mTable.load(TSL.ivec2(int(5), row));
                                    If(rowF.x.greaterThanEqual(float(-0.5)), () => {
                                        const gSlice = int(rowF.x.add(0.5));
                                        const gCls = rowF.y;
                                        const gTex = vec3(1.0).toVar();
                                        If(gCls.lessThan(float(0.5)), () => {
                                            gTex.assign(mBases[0].sample(uv0).depth(gSlice).rgb);
                                        }).ElseIf(gCls.lessThan(float(1.5)), () => {
                                            gTex.assign(mBases[1].sample(uv0).depth(gSlice).rgb);
                                        }).ElseIf(gCls.lessThan(float(2.5)), () => {
                                            gTex.assign(mBases[2].sample(uv0).depth(gSlice).rgb);
                                        }).Else(() => {
                                            gTex.assign(mBases[3].sample(uv0).depth(gSlice).rgb);
                                        });
                                        glowRgb.mulAssign(gTex);
                                    });
                                });
                            }
                            litRgb.addAssign(glowRgb);
                            litRgb.assign(mix(litRgb, mBlend.rgb, clamp(mBlend.a, float(0.0), float(1.0))));
                            const finalRgb = toneFnL(litRgb, positionWorld);
                            return vec4(finalRgb, base.a);
                        })();
                        this._layeredArchetypes.set(lArchKey, sharedLayeredNode);
                    }

                    const initClipL = src.__rrLvlClip && src.__rrLvlClip.value;
                    mat._rrBlend = new T.Vector4(0, 0, 0, 0);
                    if (hasDiscardL) mat._rrLvlClip = initClipL ? new T.Vector3(initClipL[0], initClipL[1], initClipL[2]) : new T.Vector3(0, 0, 0);
                    mat._rrFlags = new T.Vector4(useFaceL, 0.0, src.alphaTest || 0, shineSpecL ? shineSpecL.albedo : 0);
                    mat._rrLFlags = new T.Vector4(hasSurfArrL ? 1.0 : 0.0, hasGlowL ? 1.0 : 0.0, hasCutL ? 1.0 : 0.0, hasShineL ? 1.0 : 0.0);
                    mat._rrLTable = layers.table;
                    if (hasBaseArr) {
                        for (let bi = 0; bi < 4; bi++) mat["_rrLBase" + bi] = (bi < nClsL && layers.base[bi]) ? layers.base[bi] : this._dummyArr1x1;
                    }
                    if (litActiveL) {
                        mat._rrShineVec = shineSpecL ? shineSpecL.vec.clone() : new T.Vector4(0, 0.5, 0, 0);
                        mat._rrShineTint = shineSpecL ? new T.Vector3(shineSpecL.tint.r, shineSpecL.tint.g, shineSpecL.tint.b) : new T.Vector3(1, 1, 1);
                        mat._rrCoatVec = new T.Vector2(shineSpecL && shineSpecL.coat ? shineSpecL.coat.factor : 0, shineSpecL && shineSpecL.coat ? (shineSpecL.coat.roughness || 0.1) : 0.1);
                        if (hasSurf2DL) mat._rrLSurf = shineSpecL.surfaceMap;
                        else if (hasBaseArr) mat._rrLSurf = hasSurfArrL ? shineSpecL.surfaceMap : this._dummyArr1x1;
                    }
                    mat.colorNode = sharedLayeredNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.__rrHasLvlCut = hasLvlCutL;
                    this.syncDynamicProps(src, mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Shared GroundSlope Terrain Archetype Fast-Path (All Map & Neighbor Ground Chunks):
                // Bucketed by splat groups (ceil(gCount/4): 0..4) instead of exact gCount (0..16) so maps with 3, 4, 5, 6
                // painted ground types share ONE compiled terrain pipeline across borders and neighbors!
                if (groundSlope && src.map && src.map.isTexture && !layers && !isPieceAtlas && !isSky && !isWater
                    && !isHaze && !isFoliage && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening && !src.isShaderMaterial) {
                    const selfLitG = !!src.__reactorSelfLit;
                    const litActiveG = isLit && !selfLitG;
                    const hasSplatG = !!(groundSlope.ground && groundSlope.ground.splat && groundSlope.ground.array && groundSlope.ground.info && (groundSlope.ground.count | 0) > 0);
                    const gCount = hasSplatG ? Math.min(16, groundSlope.ground.count | 0) : 0;
                    const gGroups = hasSplatG ? Math.ceil(gCount / 4) : 0;
                    const hasCliffG = !!(groundSlope.cliff && groundSlope.cliff.isTexture && !groundSlope.noCliff);
                    const hasVCG = !!src.vertexColors;
                    const isVC4G = !!(hasVCG && geomAttrs && geomAttrs.color && geomAttrs.color.itemSize >= 4);
                    const hasLvlCutG = !!(isLit && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                    const useFaceG = (litActiveG && R.facesLight && R.facesLight(src)) ? 1.0 : 0.0;

                    const gArchKey = gGroups | (hasCliffG ? 8 : 0) | (hasVCG ? (isVC4G ? 32 : 16) : 0)
                        | (litActiveG ? 64 : 0) | (hasLvlCutG ? 128 : 0);

                    let sharedGroundNode = this._groundArchetypes.get(gArchKey);
                    if (!sharedGroundNode) {
                        const mRef = TSL.materialReference;
                        const mCol = mRef("color", "color");
                        const mMap = mRef("map", "texture");
                        const mLvlClip = hasLvlCutG ? mRef("_rrLvlClip", "vec3") : null;
                        const mFlags = litActiveG ? mRef("_rrFlags", "vec4") : null;
                        const mGSplat = hasSplatG ? mRef("_rrGSplat", "texture") : null;
                        const mGArray = hasSplatG ? mRef("_rrGArray", "texture") : null;
                        const mGInfo = hasSplatG ? mRef("_rrGInfo", "texture") : null;
                        const mGFrame = hasSplatG ? mRef("_rrGFrame", "vec4") : null;
                        const mGSize = hasSplatG ? mRef("_rrGSize", "vec3") : null;
                        const mGCliff = hasCliffG ? mRef("_rrGCliff", "texture") : null;
                        const mGBand = hasCliffG ? mRef("_rrGBand", "vec2") : null;
                        const mGTint = hasCliffG ? mRef("_rrGTint", "vec3") : null;
                        const lightFnG = this._lightFn, shadowFnG = this._shadowFn, toneFnG = this._toneFn, lvlCutFnG = this._lvlCutFn;

                        sharedGroundNode = Fn(() => {
                            if (hasLvlCutG && mLvlClip && lvlCutFnG) {
                                lvlCutFnG(positionWorld, normalWorld, mLvlClip);
                            }
                            const base = vec4(mCol.r, mCol.g, mCol.b, float(1.0)).toVar();
                            if (hasVCG) {
                                if (isVC4G) {
                                    const vc4 = attribute("color", "vec4");
                                    base.rgb.mulAssign(vc4.rgb);
                                    base.a.mulAssign(vc4.a);
                                } else {
                                    base.rgb.mulAssign(vertexColor().rgb);
                                }
                            }
                            const tex = vec4(mMap).toVar();
                            if (hasSplatG) {
                                const gInX = positionWorld.x.sub(mGFrame.x);
                                const gInZ = positionWorld.z.sub(mGFrame.y);
                                const gAtX = gInX.add(mGFrame.z);
                                const gAtZ = gInZ.add(mGFrame.w);
                                const suv = vec2(gInX.div(mGSize.x), gInZ.div(mGSize.y));
                                const gHash = p => TSL.fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
                                const gNoise = p => {
                                    const i = TSL.floor(p), f0 = TSL.fract(p);
                                    const f = f0.mul(f0).mul(float(3.0).sub(f0.mul(2.0)));
                                    return mix(
                                        mix(gHash(i), gHash(i.add(vec2(1.0, 0.0))), f.x),
                                        mix(gHash(i.add(vec2(0.0, 1.0))), gHash(i.add(vec2(1.0, 1.0))), f.x),
                                        f.y
                                    );
                                };
                                const gAtXZ = vec2(gAtX, gAtZ);
                                const wn = float(0.5).toVar();
                                const wnReady = float(0.0).toVar();
                                for (let gk = 0; gk < gGroups; gk++) {
                                    const wk = mGSplat.sample(suv).depth(int(gk));
                                    for (let ch = 0; ch < 4; ch++) {
                                        const gi = gk * 4 + ch;
                                        const wVal = ch === 0 ? wk.x : (ch === 1 ? wk.y : (ch === 2 ? wk.z : wk.w));
                                        If(float(gi + 0.5).lessThan(mGSize.z).and(wVal.greaterThan(float(0.004))), () => {
                                            const info1 = mGInfo.load(TSL.ivec2(int(gi), int(1)));
                                            If(info1.x.greaterThan(float(0.5)), () => {
                                                const blend = float(1.0).toVar();
                                                If(wVal.lessThan(float(0.996)), () => {
                                                    If(wnReady.lessThan(float(0.5)), () => {
                                                        wn.assign(gNoise(gAtXZ.mul(0.9)).mul(0.65).add(gNoise(gAtXZ.mul(3.7)).mul(0.35)));
                                                        wnReady.assign(float(1.0));
                                                    });
                                                    const edgeW = wVal.add(wn.sub(0.5).mul(1.6).mul(wVal).mul(float(1.0).sub(wVal)));
                                                    blend.assign(smoothstep(float(0.38), float(0.62), edgeW));
                                                });
                                                If(blend.greaterThan(float(0.004)), () => {
                                                    const info0 = mGInfo.load(TSL.ivec2(int(gi), int(0)));
                                                    const gUv = vec2(gAtX.mul(info0.w), gAtZ.mul(info0.w));
                                                    const tc = mGArray.sample(gUv).depth(int(info1.y.add(0.5)));
                                                    tex.rgb.assign(mix(tex.rgb, tc.rgb.mul(info0.rgb), blend));
                                                });
                                            });
                                        });
                                    }
                                }
                            }
                            if (hasCliffG) {
                                const steep = float(1.0).sub(clamp(normalWorld.y, float(0.0), float(1.0)));
                                const rockMix = smoothstep(mGBand.x, mGBand.y, steep);
                                If(rockMix.greaterThan(float(0.005)), () => {
                                    const scale = float(0.25);
                                    const wp = positionWorld;
                                    const wn = abs(normalWorld);
                                    const wSum = max(wn.x.add(wn.y).add(wn.z), float(1e-4));
                                    const cx = mGCliff.sample(vec2(wp.z.mul(scale), wp.y.mul(scale))).rgb;
                                    const cy = mGCliff.sample(vec2(wp.x.mul(scale), wp.z.mul(scale))).rgb;
                                    const cz = mGCliff.sample(vec2(wp.x.mul(scale), wp.y.mul(scale))).rgb;
                                    const cliffCol = cx.mul(wn.x.div(wSum)).add(cy.mul(wn.y.div(wSum))).add(cz.mul(wn.z.div(wSum))).mul(mGTint);
                                    tex.rgb.assign(mix(tex.rgb, cliffCol, rockMix));
                                });
                            }
                            base.rgb.mulAssign(tex.rgb);
                            base.a.mulAssign(tex.a);
                            const litRgb = base.rgb.toVar();
                            if (litActiveG) {
                                const shVal = shadowFnG(positionWorld, normalWorld);
                                const lightTerm = lightFnG(positionWorld, normalWorld, mFlags.x, float(0.0), shVal);
                                litRgb.mulAssign(lightTerm);
                            }
                            return vec4(toneFnG(litRgb, positionWorld), base.a);
                        })();
                        this._groundArchetypes.set(gArchKey, sharedGroundNode);
                    }

                    const initClipG = src.__rrLvlClip && src.__rrLvlClip.value;
                    if (hasLvlCutG) mat._rrLvlClip = initClipG ? new T.Vector3(initClipG[0], initClipG[1], initClipG[2]) : new T.Vector3(0, 0, 0);
                    if (litActiveG) mat._rrFlags = new T.Vector4(useFaceG, 0.0, 0.0, 0.0);
                    if (hasSplatG) {
                        const g = groundSlope.ground;
                        mat._rrGSplat = g.splat;
                        mat._rrGArray = g.array;
                        mat._rrGInfo = g.info;
                        mat._rrGFrame = new T.Vector4(
                            groundSlope.shift ? groundSlope.shift.x : 0,
                            groundSlope.shift ? groundSlope.shift.z : 0,
                            groundSlope.place ? groundSlope.place.x : 0,
                            groundSlope.place ? groundSlope.place.z : 0
                        );
                        mat._rrGSize = new T.Vector3((g.size ? g.size.x : g.width) || 1, (g.size ? g.size.y : g.height) || 1, gCount);
                    }
                    mat.__rrGroundSlope = groundSlope;
                    if (hasCliffG) {
                        const b0Val = groundSlope.band ? groundSlope.band.x : 0.25;
                        const b1Val = groundSlope.band ? groundSlope.band.y : 0.45;
                        const ct = groundSlope.tint || { x: 1, y: 1, z: 1 };
                        mat._rrGCliff = groundSlope.cliff;
                        mat._rrGBand = new T.Vector2(b0Val, Math.max(b1Val, b0Val + 0.02));
                        mat._rrGTint = new T.Vector3(ct.x, ct.y, ct.z);
                    }
                    mat.colorNode = sharedGroundNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.__rrHasLvlCut = hasLvlCutG;
                    this.syncDynamicProps(src, mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Shared PieceAtlas Archetype Fast-Path (All Building/Wall/Roof/Rock PieceAtlas Chunks):
                // Supports live-swapping DataArrayTexture (rrPieceMaps), per-layer UV repeat/offset (rrPieceUvXform),
                // and triplanar rock projection (rrPieceTriScale) while collapsing all piece chunks into ONE shared pipeline!
                const initPieceMaps = pieceAtlasU ? pieceAtlasU.rrPieceMaps.value : (ud && ud.rrPieceMaps);
                if (isPieceAtlas && initPieceMaps && initPieceMaps.isDataArrayTexture && !layers && !groundSlope
                    && !isSky && !isWater && !isHaze && !isFoliage && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening) {
                    const selfLitP = !!src.__reactorSelfLit;
                    const litActiveP = isLit && !selfLitP;
                    const isTriP = !!src.__reactorTriplanar;
                    const hasVCP = !!src.vertexColors;
                    const isVC4P = !!(hasVCP && geomAttrs && geomAttrs.color && geomAttrs.color.itemSize >= 4);
                    const hasAlphaP = (src.alphaTest || 0) > 0;
                    const hasCutawayP = !!(isLit && isPieces);
                    const hasLvlCutP = !!(isLit && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                    const recvShadowP = !!litActiveP;
                    const useFaceP = (litActiveP && R.facesLight && R.facesLight(src)) ? 1.0 : 0.0;

                    const pArchKey = (litActiveP ? 1 : 0) | (hasVCP ? 2 : 0) | (isVC4P ? 4 : 0) | (hasAlphaP ? 8 : 0)
                        | (hasCutawayP ? 16 : 0) | (hasLvlCutP ? 32 : 0) | (recvShadowP ? 64 : 0) | (isTriP ? 128 : 0);

                    let sharedPieceNode = this._pieceAtlasArchetypes.get(pArchKey);
                    if (!sharedPieceNode) {
                        const mRef = TSL.materialReference;
                        const mCol = mRef("color", "color");
                        const mOp = mRef("opacity", "float");
                        const mLvlClip = hasLvlCutP ? mRef("_rrLvlClip", "vec3") : null;
                        const mFlags = mRef("_rrFlags", "vec4");
                        const mPieceMaps = mRef("_rrPieceMaps", "texture");
                        const mPieceUvTex = mRef("_rrPieceUvTex", "texture");
                        const lightFnP = this._lightFn, shadowFnP = this._shadowFn, toneFnP = this._toneFn, lvlCutFnP = this._lvlCutFn;

                        sharedPieceNode = Fn(() => {
                            if (hasLvlCutP && mLvlClip && lvlCutFnP) {
                                lvlCutFnP(positionWorld, normalWorld, mLvlClip);
                            }
                            if (hasCutawayP) {
                                const wp = positionWorld;
                                const cutHit = mFlags.y.greaterThan(float(0.5))
                                    .and(wp.y.greaterThan(sn.cutTop))
                                    .and(wp.x.greaterThanEqual(sn.cutBox.x))
                                    .and(wp.z.greaterThanEqual(sn.cutBox.y))
                                    .and(wp.x.lessThanEqual(sn.cutBox.z))
                                    .and(wp.z.lessThanEqual(sn.cutBox.w));
                                If(cutHit, () => { Discard(); });
                            }
                            const base = vec4(mCol.r, mCol.g, mCol.b, mOp).toVar();
                            if (hasVCP) {
                                if (isVC4P) {
                                    const vc4 = attribute("color", "vec4");
                                    base.rgb.mulAssign(vc4.rgb);
                                    base.a.mulAssign(vc4.a);
                                } else {
                                    base.rgb.mulAssign(vertexColor().rgb);
                                }
                            }
                            const layer = int(attribute("rrPieceLayer", "float").add(0.5));
                            if (isTriP) {
                                const triS = mPieceUvTex.load(TSL.ivec2(layer, int(1))).x;
                                const ng = TSL.normalize(normalWorld);
                                const tw0 = pow(abs(ng), vec3(4.0));
                                const tw = tw0.div(max(tw0.x.add(tw0.y).add(tw0.z), float(1e-4)));
                                const tp = positionWorld.mul(triS);
                                const tx = mPieceMaps.sample(vec2(tp.z, float(1.0).sub(tp.y))).depth(layer);
                                const ty = mPieceMaps.sample(vec2(tp.x, float(1.0).sub(tp.z))).depth(layer);
                                const tz = mPieceMaps.sample(vec2(tp.x, float(1.0).sub(tp.y))).depth(layer);
                                const tex = tx.mul(tw.x).add(ty.mul(tw.y)).add(tz.mul(tw.z));
                                base.rgb.mulAssign(tex.rgb);
                                base.a.mulAssign(tex.a);
                            } else {
                                const ux = mPieceUvTex.load(TSL.ivec2(layer, int(0)));
                                const pUvRaw = uv().mul(ux.xy).add(ux.zw);
                                // PieceAtlas pre-flips canvas rows vertically for WebGL2 DataArrayTexture (v=0 bottom);
                                // invert v for WebGPU DataArrayTexture (v=0 top) so roofs, siding, & windows orient identically.
                                const pUv = vec2(pUvRaw.x, float(1.0).sub(pUvRaw.y));
                                const tex = mPieceMaps.sample(pUv).depth(layer);
                                base.rgb.mulAssign(tex.rgb);
                                base.a.mulAssign(tex.a);
                            }
                            if (hasAlphaP) {
                                If(base.a.lessThan(mFlags.z), () => { Discard(); });
                            }
                            const litRgb = base.rgb.toVar();
                            if (litActiveP) {
                                const shVal = recvShadowP ? shadowFnP(positionWorld, normalWorld) : float(1.0);
                                const archFlagP = isTriP ? float(0.0) : mFlags.y;
                                const lightTerm = lightFnP(positionWorld, normalWorld, mFlags.x, archFlagP, shVal);
                                litRgb.mulAssign(lightTerm);
                            }
                            return vec4(toneFnP(litRgb, positionWorld), base.a);
                        })();
                        this._pieceAtlasArchetypes.set(pArchKey, sharedPieceNode);
                    }

                    const initClipP = src.__rrLvlClip && src.__rrLvlClip.value;
                    if (hasLvlCutP) mat._rrLvlClip = initClipP ? new T.Vector3(initClipP[0], initClipP[1], initClipP[2]) : new T.Vector3(0, 0, 0);
                    mat._rrFlags = new T.Vector4(useFaceP, isPieces ? 1.0 : 0.0, src.alphaTest || 0, 0.0);
                    mat._rrPieceMaps = initPieceMaps;
                    const maxLayers = (ud && ud.rrPieceAtlasMax) || 64;
                    const uvData = new Float32Array(maxLayers * 2 * 4);
                    for (let i = 0; i < maxLayers; i++) {
                        uvData[i * 4] = 1; uvData[i * 4 + 1] = 1;
                        uvData[(maxLayers + i) * 4] = 1 / (R.ROCK_UV || 2);
                    }
                    const uvTex = new T.DataTexture(uvData, maxLayers, 2, T.RGBAFormat, T.FloatType);
                    uvTex.magFilter = uvTex.minFilter = T.NearestFilter;
                    uvTex.generateMipmaps = false;
                    uvTex.needsUpdate = true;
                    mat._rrPieceUvTex = uvTex;
                    mat.__rrPieceUvData = uvData;
                    mat.__rrPieceAtlasMax = maxLayers;
                    mat.__rrPieceAtlasU = pieceAtlasU;
                    mat.__rrPieceStamp = -1;
                    mat.colorNode = sharedPieceNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.__rrHasLvlCut = hasLvlCutP;
                    this.syncDynamicProps(src, mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Per-material live uniform wrappers so runtime edits update without recompiling WGSL
                const uColor = uniform(src.color ? src.color.clone() : new T.Color(1, 1, 1));
                const uOpacity = uniform(src.opacity !== undefined ? src.opacity : 1);
                const uBlendColor = uniform(new T.Vector4(0, 0, 0, 0));
                const uEmissive = uniform(new T.Vector3(0, 0, 0));
                const uSkyWindow = isSky ? uniform(ud && ud.rrSkyWindow ? Number(ud.rrSkyWindow.value) || 0 : 0) : null;
                if (isSky) mat.__rrIsSky = true;
                const initClip = src.__rrLvlClip && src.__rrLvlClip.value;
                const uLvlClip = isLit ? uniform(initClip ? new T.Vector3(initClip[0], initClip[1], initClip[2]) : new T.Vector3(0, 0, 0)) : null;
                mat.__rrUniforms = { uColor, uOpacity, uBlendColor, uEmissive, uSkyWindow, uLvlClip };

                // Shared Foliage Archetype Fast-Path (All Instanced Grass/Foliage Chunks across maps share ONE pipeline + 1-tap shadow)
                if (isFoliage && object && object.geometry && object.geometry.attributes && object.geometry.attributes.aFolBase) {
                    const fOwn = ud.rrFoliage;
                    mat._rrFolRoot = fOwn.rrFolRoot && fOwn.rrFolRoot.value ? fOwn.rrFolRoot.value.clone() : new T.Color(0.15, 0.35, 0.12);
                    mat._rrFolTip = fOwn.rrFolTip && fOwn.rrFolTip.value ? fOwn.rrFolTip.value.clone() : new T.Color(0.35, 0.62, 0.22);
                    if (!this._foliagePosNode) {
                        const pg = TSL.positionGeometry;
                        this._foliagePosNode = Fn(() => {
                            const aBase = attribute("aFolBase", "vec4");
                            const aShape = attribute("aFolShape", "vec4");
                            const aTint = attribute("aFolTint", "vec4");
                            const t = clamp(pg.y, float(0.0), float(1.0));
                            const side = pg.x;
                            const which = pg.z;
                            const wBase = TSL.modelWorldMatrix.mul(vec4(aBase.xyz, float(1.0))).xyz;
                            const dist = TSL.length(wBase.sub(TSL.cameraPosition));
                            // Match WebGL2 rank-based distance thinning (aShape.w is sorted thinning rank in [0, 1])
                            const keep = sn.folFade.z.mul(float(1.0).sub(smoothstep(sn.folFade.x, sn.folFade.y, dist)));
                            const grow = clamp(keep.sub(aShape.w).div(max(sn.folFade.w, float(0.001))), float(0.0), float(1.0)).toVar();
                            // Clear grass blades over multi-level openings (ladders, hatches, stairwells) in the vertex shader
                            If(sn.lvlCount.greaterThan(int(0)), () => {
                                const nCuts = int(sn.lvlCount);
                                TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                    const lb = sn.lvlBox.element(i);
                                    const bd = sn.lvlBand.element(i);
                                    const inOpen = wBase.x.greaterThan(lb.x).and(wBase.z.greaterThan(lb.y))
                                        .and(wBase.x.lessThan(lb.z)).and(wBase.z.lessThan(lb.w))
                                        .and(wBase.y.greaterThan(bd.x.sub(0.5))).and(wBase.y.lessThan(bd.y.add(0.5)));
                                    If(inOpen, () => { grow.assign(float(0.0)); });
                                });
                            });
                            const outP = vec3(aBase.xyz).toVar();
                            If(grow.greaterThan(float(0.001)), () => {
                                const jit = TSL.fract(sin(which.add(1.0).mul(127.1).add(aTint.w.mul(311.7))).mul(43758.5453));
                                const yaw = aBase.w.add(which.mul(2.39996)).add(jit.sub(0.5).mul(0.8));
                                const dirX = cos(yaw), dirZ = sin(yaw);
                                const acrossX = dirZ.negate(), acrossZ = dirX;
                                const h = aShape.x.mul(grow).mul(float(0.7).add(jit.mul(0.6)));
                                const w = aShape.y.mul(grow).mul(pow(max(float(1.0).sub(t), float(0.001)), float(0.75)));
                                const lean = aShape.z.mul(float(0.75).add(jit.mul(0.5)));
                                const spread = float(0.05).add(jit.mul(0.07));
                                const sway = sin(sn.time.mul(2.3).add(aTint.w).add(aBase.x.mul(0.37)).add(aBase.z.mul(0.29)))
                                    .mul(0.18).mul(t).mul(t).mul(h);
                                const px = aBase.x.add(dirX.mul(spread)).add(acrossX.mul(side.mul(w).mul(0.5)))
                                    .add(dirX.mul(lean.mul(t).mul(t).mul(h))).add(sway);
                                const py = aBase.y.add(t.mul(h).mul(float(1.0).sub(lean.mul(t).mul(0.25))));
                                const pz = aBase.z.add(dirZ.mul(spread)).add(acrossZ.mul(side.mul(w).mul(0.5)))
                                    .add(dirZ.mul(lean.mul(t).mul(t).mul(h)));
                                outP.assign(vec3(px, py, pz));
                            });
                            return outP;
                        })();
                        const folLight = float(R.FOLIAGE_LIGHT || 1.15);
                        const lightFnFol = this._lightFn;
                        const shadowFnFol = this._shadowFnFast || this._shadowFn;
                        const toneFnFol = this._toneFn;
                        const mFolRoot = TSL.materialReference("_rrFolRoot", "color");
                        const mFolTip = TSL.materialReference("_rrFolTip", "color");
                        const vFolT = TSL.varying(clamp(pg.y, float(0.0), float(1.0)));
                        const vFolSide = TSL.varying(clamp(abs(pg.x), float(0.0), float(1.0)));
                        const vFolTint = TSL.varying(attribute("aFolTint", "vec4").rgb);
                        this._foliageColorNode = Fn(() => {
                            const t = vFolT;
                            const sideShade = float(0.8).add(float(0.2).mul(float(1.0).sub(vFolSide)));
                            const col = mix(vec3(mFolRoot.r, mFolRoot.g, mFolRoot.b), vec3(mFolTip.r, mFolTip.g, mFolTip.b), t)
                                .mul(vFolTint).mul(float(0.32).add(t.mul(0.68))).mul(folLight).mul(sideShade);
                            const folVis = shadowFnFol(positionWorld, vec3(0.0, 1.0, 0.0));
                            const lit = col.mul(lightFnFol(positionWorld, vec3(0.0, 1.0, 0.0), float(0.0), float(0.0), folVis));
                            return vec4(toneFnFol(lit, positionWorld), float(1.0));
                        })();
                    }
                    mat.positionNode = this._foliagePosNode;
                    mat.colorNode = this._foliageColorNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                } else if (isBush) {
                    // Shared Bush Archetype Fast-Path (ALL bush chunks across ALL maps share ONE compiled pipeline!)
                    // Matches WebGL BUSH_BODY 1:1 using per-bush aBushFoot (xz = bush root, w = 0..1 sway weight)
                    // so elevated bushes never over-sway or twist around their center axis.
                    if (!this._bushPosNode) {
                        this._bushPosNode = Fn(() => {
                            const p = positionLocal.toVar();
                            const foot = attribute("aBushFoot", "vec4");
                            const phase = TSL.fract(sin(dot(vec2(foot.x, foot.z), vec2(127.1, 311.7))).mul(43758.5453)).mul(6.2832);
                            const windAmp = float(0.45);
                            const swayB = float(0.5).add(sin(sn.time.mul(1.3).add(phase)).mul(0.5)).mul(windAmp).mul(foot.w);
                            const rustleX = sin(sn.time.mul(2.7).add(p.y.mul(3.0)).add(phase)).mul(0.012).mul(foot.w).mul(windAmp);
                            const rustleZ = cos(sn.time.mul(2.3).add(p.x.mul(3.0))).mul(0.012).mul(foot.w).mul(windAmp);
                            p.x.addAssign(swayB.mul(0.05).add(rustleX));
                            p.z.addAssign(swayB.mul(0.035).add(rustleZ));
                            return p;
                        })();
                        const mMapB = TSL.materialReference("map", "texture");
                        const mCutB = TSL.materialReference("_rrBushCut", "float");
                        const lightFnB = this._lightFn;
                        const shadowFnB = this._shadowFnFast || this._shadowFn;
                        const toneFnB = this._toneFn;
                        const upN = vec3(0.0, 1.0, 0.0);
                        this._bushColorNode = Fn(() => {
                            const vc = vertexColor();
                            const tex = mMapB;
                            const a = tex.a;
                            If(mCutB.greaterThan(float(0.001)).and(a.lessThan(mCutB)), () => { Discard(); });
                            const baseRgb = vc.rgb.mul(tex.rgb);
                            const sh = shadowFnB(positionWorld, upN);
                            const lit = baseRgb.mul(lightFnB(positionWorld, upN, float(0.0), float(0.0), sh));
                            return vec4(toneFnB(lit, positionWorld), a);
                        })();
                    }
                    if (!mat.map) mat.map = this._white1x1;
                    mat._rrBushCut = src.alphaTest || 0;
                    mat.__rrAlphaTest = src.alphaTest || 0;
                    mat.positionNode = this._bushPosNode;
                    mat.colorNode = this._bushColorNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Albedo sampling node (handles standard map, ShaderMaterial uniforms, & vertex colors;
                // LayeredParts, PieceAtlas, and GroundSlope are handled by their shared archetypes above)
                const sampleAlbedo = Fn(() => {
                    const out = vec4(uColor.r, uColor.g, uColor.b, uOpacity).toVar();
                    if (src.vertexColors) {
                        const colorAttr = geomAttrs && geomAttrs.color;
                        if (colorAttr && colorAttr.itemSize >= 4) {
                            const vc4 = attribute("color", "vec4");
                            out.rgb.mulAssign(vc4.rgb);
                            out.a.mulAssign(vc4.a);
                        } else {
                            const vc = vertexColor();
                            out.rgb.mulAssign(vc.rgb);
                        }
                    }
                    if (src.map && src.map.isTexture) {
                        const tex = texture(src.map);
                        out.rgb.mulAssign(tex.rgb);
                        out.a.mulAssign(tex.a);
                    } else if (src.isShaderMaterial && src.uniforms) {
                        const uMap = src.uniforms.map && src.uniforms.map.value;
                        if (uMap && uMap.isTexture) {
                            const tex = texture(uMap, uv());
                            out.rgb.mulAssign(tex.rgb);
                            out.a.mulAssign(tex.a);
                        }
                        const uCol = (src.uniforms.color || src.uniforms.colour || src.uniforms.rrColor || src.uniforms.uColor);
                        if (uCol && uCol.value && uCol.value.isColor) {
                            out.rgb.mulAssign(vec3(uCol.value.r, uCol.value.g, uCol.value.b));
                        }
                    }
                    return out;
                });

                // Fragment color + lighting + PBR metallic shine + cutaway + fog + screen tone node
                // Uniform-parameterized flags prevent redundant WGSL shader/PSO forks across materials!
                const selfLit = !!src.__reactorSelfLit;
                const useFace = uniform(isLit && R.facesLight && R.facesLight(src) ? 1.0 : 0.0);
                const uCutMask = uniform(isPieces ? 1.0 : 0.0);
                const lightFn = this._lightFn;
                const shadowFn = this._shadowFn;
                const toneFn = this._toneFn;
                const lvlCutFn = this._lvlCutFn;
                const shineFn = this._shineFn;
                const hasAlphaTest = (src.alphaTest || 0) > 0;
                const alphaCut = hasAlphaTest ? uniform(src.alphaTest) : null;

                // Resolve PBR shine / metallic finish (Reactor3D.shineOf or native MeshStandardMaterial metalness/roughness)
                const rawShine = (isLit && !selfLit && typeof R.shineOf === "function") ? R.shineOf(src) : null;
                let shineSpec = null;
                if (rawShine && rawShine.vector && rawShine.vector.x > 0) {
                    shineSpec = {
                        vec: rawShine.vector,
                        tint: rawShine.tint || new T.Color(1, 1, 1),
                        albedo: (rawShine.albedo && typeof rawShine.albedo === "object") ? (rawShine.albedo.value || 0) : (rawShine.albedo || 0),
                        surfaceMap: (ud && ud.rrSurfaceMap && ud.rrSurfaceMap.isTexture) ? ud.rrSurfaceMap : null,
                        coat: (ud && ud.rrClearcoat && ud.rrClearcoat.factor > 0) ? ud.rrClearcoat : null
                    };
                } else if (isLit && !selfLit && (src.isMeshStandardMaterial || src.isMeshPhysicalMaterial)
                    && ((src.metalness || 0) > 0.05 || (src.roughness !== undefined && src.roughness < 0.7))) {
                    shineSpec = {
                        vec: new T.Vector4(1.0, src.roughness !== undefined ? src.roughness : 0.5, src.metalness || 0.0, 0.0),
                        tint: new T.Color(1, 1, 1),
                        albedo: 1,
                        surfaceMap: (src.metalnessMap && src.metalnessMap.isTexture) ? src.metalnessMap
                            : ((src.roughnessMap && src.roughnessMap.isTexture) ? src.roughnessMap : null),
                        coat: (src.clearcoat > 0) ? { factor: src.clearcoat, roughness: src.clearcoatRoughness || 0.1 } : null
                    };
                }
                const uShineVec = shineSpec ? uniform(shineSpec.vec.clone()) : null;
                const uShineTint = shineSpec ? uniform(new T.Vector3(shineSpec.tint.r, shineSpec.tint.g, shineSpec.tint.b)) : null;
                const uShineAlbedo = shineSpec ? uniform(shineSpec.albedo) : null;
                const uCoatVec = shineSpec ? uniform(new T.Vector2(shineSpec.coat ? shineSpec.coat.factor : 0, shineSpec.coat ? shineSpec.coat.roughness : 0.1)) : null;
                const shineSurfaceMap = shineSpec ? shineSpec.surfaceMap : null;

                const hasLvlCutF = !!(isLit && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                const hasCutawayF = !!(isLit && isPieces);
                mat.__rrHasLvlCut = hasLvlCutF;
                if (isSky) {
                    // Push sky dome to infinite far plane depth (ndc.z = 0.99999) matching WebGL2's gl_Position.z = gl_Position.w * 0.99999,
                    // so the 160-tile sky sphere NEVER depth-clips skyscrapers, mountains, or terrain beyond 160 tiles!
                    if (!this._skyVertexNode) {
                        this._skyVertexNode = Fn(() => {
                            const clip = TSL.cameraProjectionMatrix.mul(TSL.modelViewMatrix).mul(vec4(TSL.positionLocal, 1.0));
                            return vec4(clip.x, clip.y, clip.w.mul(float(0.99999)), clip.w);
                        })();
                    }
                    mat.vertexNode = this._skyVertexNode;
                }
                mat.colorNode = Fn(() => {
                    // Multi-level ground/ceiling opening cutouts (only emitted when active -> preserves Hardware Early-Z on single-level terrain!)
                    if (hasLvlCutF && uLvlClip && lvlCutFn) {
                        lvlCutFn(positionWorld, normalWorld, uLvlClip);
                    }
                    // Roof / interior cutaway discard (only emitted for architectural pieces -> preserves Hardware Early-Z on terrain!)
                    if (hasCutawayF) {
                        const wp = positionWorld;
                        const cutHit = uCutMask.greaterThan(float(0.5))
                            .and(wp.y.greaterThan(sn.cutTop))
                            .and(wp.x.greaterThanEqual(sn.cutBox.x))
                            .and(wp.z.greaterThanEqual(sn.cutBox.y))
                            .and(wp.x.lessThanEqual(sn.cutBox.z))
                            .and(wp.z.lessThanEqual(sn.cutBox.w));
                        If(cutHit, () => { Discard(); });
                    }
                    const base = sampleAlbedo().toVar();
                    if (hasAlphaTest) {
                        If(base.a.lessThan(alphaCut), () => { Discard(); });
                    }
                    if (isSky) {
                        // Upstairs sky shown through ceiling openings only (rrSkyWindow > 0.5)
                        if (uSkyWindow) {
                            If(uSkyWindow.greaterThan(float(0.5)), () => {
                                const skyDir = positionWorld.sub(TSL.cameraPosition);
                                const open = float(0.0).toVar();
                                If(skyDir.y.greaterThan(float(0.0001)), () => {
                                    const nCuts = int(sn.lvlCount);
                                    TSL.Loop({ start: int(0), end: nCuts, type: "int", condition: "<" }, ({ i }) => {
                                        const sb = sn.lvlBox.element(i);
                                        const bd = sn.lvlBand.element(i);
                                        const st = bd.y.sub(TSL.cameraPosition.y).div(skyDir.y);
                                        const shx = TSL.cameraPosition.x.add(skyDir.x.mul(st));
                                        const shz = TSL.cameraPosition.z.add(skyDir.z.mul(st));
                                        const inside = st.greaterThan(float(0.0))
                                            .and(shx.greaterThan(sb.x)).and(shz.greaterThan(sb.y))
                                            .and(shx.lessThan(sb.z)).and(shz.lessThan(sb.w));
                                        If(inside, () => { open.assign(float(1.0)); });
                                    });
                                });
                                If(open.lessThan(float(0.5)), () => { Discard(); });
                            });
                        }
                        // Sky dome: apply screen tone only, no lighting or distance fog
                        const gray = dot(base.rgb, vec3(0.299, 0.587, 0.114));
                        const skyCol = mix(base.rgb, vec3(gray), clamp(sn.tone.w, 0.0, 1.0)).add(sn.tone.xyz);
                        return vec4(this._srgbOutFn(skyCol), base.a);
                    }
                    const litRgb = base.rgb.toVar();
                    const shVal = float(1.0).toVar();
                    if (isLit && !selfLit) {
                        shVal.assign(shadowFn(positionWorld, normalWorld));
                        const archFlagF = (isPieces && !src.__reactorRock) ? float(1.0) : float(0.0);
                        const lightTerm = lightFn(positionWorld, normalWorld, useFace, archFlagF, shVal);
                        litRgb.mulAssign(lightTerm);
                    }
                    // PBR metallic reflections, Fresnel gloss, & sun specular highlights
                    if (shineSpec && shineFn) {
                        const sVec = vec4(uShineVec).toVar();
                        if (shineSurfaceMap && !shineSurfaceMap.isDataArrayTexture) {
                            const surf = texture(shineSurfaceMap, uv()).rgb;
                            sVec.y.assign(clamp(sVec.y.mul(surf.g), float(0.02), float(1.0)));
                            sVec.z.assign(clamp(sVec.z.mul(surf.b), float(0.0), float(1.0)));
                        }
                        litRgb.assign(shineFn(positionWorld, normalWorld, base.rgb, litRgb, sVec, uShineTint, uShineAlbedo, uCoatVec, shVal));
                    }
                    const emMap = ud && ud.rrEmissiveMap && ud.rrEmissiveMap.isTexture && !ud.rrEmissiveMap.isDataArrayTexture ? ud.rrEmissiveMap : null;
                    if (emMap) litRgb.addAssign(uEmissive.mul(texture(emMap, uv()).rgb));
                    else litRgb.addAssign(uEmissive);
                    // Blend color (hit flash / status tint)
                    litRgb.assign(mix(litRgb, uBlendColor.rgb, clamp(uBlendColor.a, 0.0, 1.0)));
                    const finalRgb = toneFn(litRgb, positionWorld);
                    return vec4(finalRgb, base.a);
                })();

                this._attachFastObserver(mat);
                this.syncDynamicProps(src, mat);
                this._cache.set(src, { node: mat, stamp, map: srcMap });
                return mat;
            },

            syncDynamicProps(src, mat) {
                if (!src || !mat) return;
                if (mat.__rrHazeShared && src.uniforms) {
                    if (src.uniforms.colour && src.uniforms.colour.value && mat._rrHazeCol) mat._rrHazeCol.copy(src.uniforms.colour.value);
                    if (mat._rrHazeParams) {
                        if (src.uniforms.strength) mat._rrHazeParams.x = Number(src.uniforms.strength.value) || 0;
                        if (src.uniforms.alongFade) mat._rrHazeParams.y = Number(src.uniforms.alongFade.value) || 0;
                    }
                    return;
                }
                if (mat.__rrHazeUniforms && src.uniforms) {
                    const hu = mat.__rrHazeUniforms;
                    if (src.uniforms.colour && src.uniforms.colour.value) hu.uHazeCol.value.copy(src.uniforms.colour.value);
                    if (src.uniforms.strength) hu.uHazeStr.value = Number(src.uniforms.strength.value) || 0;
                    if (src.uniforms.alongFade) hu.uHazeFade.value = Number(src.uniforms.alongFade.value) || 0;
                    return;
                }
                if (mat.__rrEffectQuadUniforms && src.uniforms) {
                    const eu = mat.__rrEffectQuadUniforms;
                    if (src.uniforms.rectMin && src.uniforms.rectMin.value) eu.uRectMin.value.copy(src.uniforms.rectMin.value);
                    if (src.uniforms.rectSize && src.uniforms.rectSize.value) eu.uRectSize.value.copy(src.uniforms.rectSize.value);
                    if (src.uniforms.uvScale && src.uniforms.uvScale.value) eu.uUvScale.value.copy(src.uniforms.uvScale.value);
                    if (src.uniforms.flip) eu.uFlip.value = Number(src.uniforms.flip.value) || 0;
                    if (eu.texNode && src.uniforms.map && src.uniforms.map.value && src.uniforms.map.value.isTexture && eu.texNode.value !== src.uniforms.map.value) {
                        eu.texNode.value = src.uniforms.map.value;
                    }
                    return;
                }
                if (mat.__rrWaterUniforms && src.userData) {
                    const wu = mat.__rrWaterUniforms, ud = src.userData;
                    if (ud.rrWaterLook) wu.uWLook.value.copy(ud.rrWaterLook);
                    if (ud.rrWaterTint) wu.uWTint.value.copy(ud.rrWaterTint);
                    if (ud.rrWaterColour) wu.uWCol.value.copy(ud.rrWaterColour);
                    if (ud.rrWaterForm) wu.uWForm.value.copy(ud.rrWaterForm);
                    if (ud.rrWaterGlow) wu.uWGlow.value.copy(ud.rrWaterGlow);
                    return;
                }
                if (mat.__rrOpeningUniforms && src.uniforms) {
                    const ou = mat.__rrOpeningUniforms, su = src.uniforms;
                    if (su.rrViewOn) ou.uViewOn.value = Number(su.rrViewOn.value) || 0;
                    if (su.rrPlain) ou.uPlain.value = Number(su.rrPlain.value) || 0;
                    if (su.rrLinked) ou.uLinked.value = Number(su.rrLinked.value) || 0;
                    if (su.rrFlare) ou.uFlare.value = Number(su.rrFlare.value) || 0;
                    if (su.rrViewMix) ou.uViewMix.value = Number(su.rrViewMix.value);
                    if (su.rrColor && su.rrColor.value) ou.uPCol.value.copy(su.rrColor.value);
                    if (ou.viewTexNode && su.rrView && su.rrView.value && su.rrView.value.isTexture && ou.viewTexNode.value !== su.rrView.value) {
                        ou.viewTexNode.value = su.rrView.value;
                    }
                    return;
                }
                if (mat.__rrFxStreakUniforms && src.uniforms && src.uniforms.uCover) {
                    mat.__rrFxStreakUniforms.uCover.value = Number(src.uniforms.uCover.value);
                    return;
                }
                if (mat.__rrShared) {
                    let dynChanged = false;
                    if (mat.__rrIsSky && src.userData && src.userData.rrSkyWindow) {
                        const nv = Number(src.userData.rrSkyWindow.value) || 0;
                        if (mat._rrSkyWin !== nv) { mat._rrSkyWin = nv; dynChanged = true; }
                    }
                    if (mat.__rrGroundSlope) {
                        const gs = mat.__rrGroundSlope;
                        if (mat._rrGFrame) {
                            const sx = gs.shift ? gs.shift.x : 0, sz = gs.shift ? gs.shift.z : 0;
                            const px = gs.place ? gs.place.x : 0, pz = gs.place ? gs.place.z : 0;
                            if (mat._rrGFrame.x !== sx || mat._rrGFrame.y !== sz || mat._rrGFrame.z !== px || mat._rrGFrame.w !== pz) {
                                mat._rrGFrame.set(sx, sz, px, pz);
                                dynChanged = true;
                            }
                        }
                        if (gs.ground) {
                            if (gs.ground.splat && mat._rrGSplat !== gs.ground.splat) { mat._rrGSplat = gs.ground.splat; dynChanged = true; }
                            if (gs.ground.array && mat._rrGArray !== gs.ground.array) { mat._rrGArray = gs.ground.array; dynChanged = true; }
                            if (gs.ground.info && mat._rrGInfo !== gs.ground.info) { mat._rrGInfo = gs.ground.info; dynChanged = true; }
                        }
                        if (gs.cliff && mat._rrGCliff !== gs.cliff) { mat._rrGCliff = gs.cliff; dynChanged = true; }
                    }
                    if (mat.__rrPieceAtlasU) {
                        const pu = mat.__rrPieceAtlasU;
                        if (pu.rrPieceMaps && pu.rrPieceMaps.value && mat._rrPieceMaps !== pu.rrPieceMaps.value) {
                            mat._rrPieceMaps = pu.rrPieceMaps.value;
                            dynChanged = true;
                        }
                        const uvArr = pu.rrPieceUvXform && pu.rrPieceUvXform.value;
                        const triArr = pu.rrPieceTriScale && pu.rrPieceTriScale.value;
                        const pStamp = (uvArr && uvArr.__rrStamp) || 0;
                        if (uvArr && mat.__rrPieceUvData && mat.__rrPieceStamp !== pStamp) {
                            mat.__rrPieceStamp = pStamp;
                            const maxL = mat.__rrPieceAtlasMax || 64;
                            const dst = mat.__rrPieceUvData;
                            const copyLen = Math.min(maxL * 4, uvArr.length);
                            for (let k = 0; k < copyLen; k++) dst[k] = uvArr[k];
                            if (triArr) {
                                const triLen = Math.min(maxL, triArr.length);
                                for (let k = 0; k < triLen; k++) dst[(maxL + k) * 4] = triArr[k];
                            }
                            if (mat._rrPieceUvTex) mat._rrPieceUvTex.needsUpdate = true;
                            dynChanged = true;
                        }
                    }
                    // updateSky() writes daylight().skyLinear directly onto mat.color (the live mesh.material.color),
                    // so never overwrite mat.color from src.color on sky domes!
                    if (!mat.__rrIsSky && src.color && mat.color) mat.color.copy(src.color);
                    mat.opacity = src.opacity !== undefined ? src.opacity : 1;
                    mat.transparent = !!src.transparent;
                    mat.depthWrite = src.depthWrite !== undefined ? src.depthWrite : true;
                    mat.side = src.side;
                    if (mat._rrLvlClip) {
                        const lc = (mat.__rrLvlClip && mat.__rrLvlClip.value) || (src.__rrLvlClip && src.__rrLvlClip.value);
                        const lx = lc ? lc[0] : 0, ly = lc ? lc[1] : 0, lz = lc ? lc[2] : 0;
                        if (mat._rrLvlClip.x !== lx || mat._rrLvlClip.y !== ly || mat._rrLvlClip.z !== lz) {
                            mat._rrLvlClip.set(lx, ly, lz);
                            dynChanged = true;
                        }
                    }
                    const udS = src.userData;
                    if (udS) {
                        if (udS.rrBlend && udS.rrBlend.value && mat._rrBlend) {
                            const b = udS.rrBlend.value;
                            const bx = b.isVector4 ? b.x : (b.length >= 4 ? b[0] : 0);
                            const by = b.isVector4 ? b.y : (b.length >= 4 ? b[1] : 0);
                            const bz = b.isVector4 ? b.z : (b.length >= 4 ? b[2] : 0);
                            const bw = b.isVector4 ? b.w : (b.length >= 4 ? b[3] : 0);
                            if (mat._rrBlend.x !== bx || mat._rrBlend.y !== by || mat._rrBlend.z !== bz || mat._rrBlend.w !== bw) {
                                mat._rrBlend.set(bx, by, bz, bw);
                                dynChanged = true;
                            }
                        }
                        if (udS.rrEmissive && mat._rrEmissive) {
                            const em = udS.rrEmissive.value || udS.rrEmissive;
                            const ex = em.isColor ? em.r : (em.isVector3 ? em.x : 0);
                            const ey = em.isColor ? em.g : (em.isVector3 ? em.y : 0);
                            const ez = em.isColor ? em.b : (em.isVector3 ? em.z : 0);
                            if (mat._rrEmissive.x !== ex || mat._rrEmissive.y !== ey || mat._rrEmissive.z !== ez) {
                                mat._rrEmissive.set(ex, ey, ez);
                                dynChanged = true;
                            }
                        }
                    }
                    if (dynChanged) mat.__rrDynVer = ((mat.__rrDynVer || 0) + 1) | 0;
                    return;
                }
                if (!mat.__rrUniforms) return;
                const u = mat.__rrUniforms;
                // updateSky() writes daylight().skyLinear directly onto mat.color (the live mesh.material.color),
                // so sky domes read mat.color; other materials read src.color.
                if ((mat.__rrIsSky || u.uSkyWindow) && mat.color) u.uColor.value.copy(mat.color);
                else if (src.color) u.uColor.value.copy(src.color);
                u.uOpacity.value = src.opacity !== undefined ? src.opacity : 1;
                mat.opacity = u.uOpacity.value;
                mat.transparent = !!src.transparent;
                mat.depthWrite = src.depthWrite !== undefined ? src.depthWrite : true;
                mat.side = src.side;
                if (u.uLvlClip) {
                    const lc = (mat.__rrLvlClip && mat.__rrLvlClip.value) || (src.__rrLvlClip && src.__rrLvlClip.value);
                    if (lc) u.uLvlClip.value.set(lc[0], lc[1], lc[2]);
                    else u.uLvlClip.value.set(0, 0, 0);
                }
                const ud = src.userData;
                if (ud) {
                    if (u.uSkyWindow && ud.rrSkyWindow) {
                        u.uSkyWindow.value = Number(ud.rrSkyWindow.value) || 0;
                    }
                    if (ud.rrBlend && ud.rrBlend.value) {
                        const b = ud.rrBlend.value;
                        if (b.isVector4) u.uBlendColor.value.copy(b);
                        else if (b.length >= 4) u.uBlendColor.value.set(b[0], b[1], b[2], b[3]);
                    }
                    if (ud.rrEmissive) {
                        const em = ud.rrEmissive.value || ud.rrEmissive;
                        if (em.isColor) u.uEmissive.value.set(em.r, em.g, em.b);
                        else if (em.isVector3) u.uEmissive.value.copy(em);
                    }
                }
            },

            _dynamicEntries: new Set(),
            _sceneState: new WeakMap(),

            /** Fast incremental scene preparation: avoids traversing thousands of static meshes every frame. */
            prepareScene(scene) {
                if (!scene || typeof scene.traverse !== "function") return;
                let st = this._sceneState.get(scene);
                if (!st) {
                    st = { frame: 0, lastChildren: -1, lastSubCount: -1, lastPrepFrame: -1, hadLvlCuts: false, groupCounts: new WeakMap(), childSigs: new WeakMap(), dynamic: new Set(), effectQuads: new Set(), worldDynamic: new Set(), videos: new Set(), noShadow: [], noEnv: [], noShadowSet: new WeakSet(), noEnvSet: new WeakSet(), warmPriority: [], warmQueue: [], warmedPipes: new Set(), texQueue: [], warmedTex: new WeakSet(), geomQueue: [], warmedGeom: new WeakSet() };
                    this._sceneState.set(scene, st);
                }
                const gFrameP = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const childCount = scene.children ? scene.children.length : 0;
                // On intermediate 144 Hz FramePacing refreshes (same Graphics.frameCount), no new meshes/materials
                // were added — skip group-signature scanning completely unless explicitly flagged dirty!
                if (st.frame > 4 && gFrameP > 0 && st.lastPrepFrame === gFrameP && !scene.__rrMatDirty && childCount === st.lastChildren) {
                    return;
                }
                st.lastPrepFrame = gFrameP;
                st.frame++;
                const nowLvlCuts = this.hasActiveLvlCuts();
                const lvlCutActivated = nowLvlCuts && !st.hadLvlCuts;
                if (lvlCutActivated) st.hadLvlCuts = true;
                // Track per-group and per-holder signatures so adding 1 model, foliage chunk, or StillParts mesh
                // only traverses THAT specific child (~5 meshes) instead of all 1,600+ meshes in character-models!
                const checkDeep = st.frame <= 4 || (st.frame % 180) === 0;
                const dirtyGroups = this._dirtyGroupsScratch || (this._dirtyGroupsScratch = []);
                dirtyGroups.length = 0;
                for (let i = 0; i < childCount; i++) {
                    const ch = scene.children[i];
                    if (!ch) continue;
                    const explicitDirty = !!ch.__rrGroupDirty;
                    if (explicitDirty) ch.__rrGroupDirty = false;
                    const cc = ch.children ? ch.children.length : 0;
                    const shallowSig = cc > 0 ? (cc * 31 + ch.children[0].id * 7 + ch.children[cc - 1].id * 13) : 0;
                    const prevG = st.groupCounts.get(ch);
                    const isLargeGroup = cc > 16;
                    if (!prevG) {
                        st.groupCounts.set(ch, { s: shallowSig });
                        if (isLargeGroup && ch.children) {
                            for (let j = 0; j < cc; j++) {
                                const g = ch.children[j];
                                if (g) st.childSigs.set(g, -1);
                            }
                        }
                        dirtyGroups.push(ch);
                    } else if (explicitDirty) {
                        prevG.s = shallowSig;
                        dirtyGroups.push(ch);
                    } else if (isLargeGroup && (prevG.s !== shallowSig || checkDeep)) {
                        prevG.s = shallowSig;
                        for (let j = 0; j < cc; j++) {
                            const g = ch.children[j];
                            if (!g) continue;
                            const gc = g.children ? g.children.length : 0;
                            let csig = gc;
                            if (gc > 0) {
                                csig += g.children[0].id * 7 + g.children[gc - 1].id * 13;
                                if (checkDeep) {
                                    for (let k = 0; k < gc; k++) {
                                        const h = g.children[k];
                                        if (h && h.children && h.children.length) {
                                            const hc = h.children.length;
                                            csig += hc * 997 + h.children[0].id * 17 + h.children[hc - 1].id * 37;
                                        }
                                    }
                                }
                            }
                            const prevC = st.childSigs.get(g);
                            if (prevC === undefined || (checkDeep ? prevC !== csig : (prevC & 0xffff) !== (gc & 0xffff))) {
                                st.childSigs.set(g, checkDeep ? csig : ((prevC || 0) & ~0xffff) | (gc & 0xffff));
                                dirtyGroups.push(g);
                            }
                        }
                    } else if (prevG.s !== shallowSig || checkDeep) {
                        let dSig = shallowSig;
                        if (checkDeep && ch.children) {
                            for (let j = 0; j < cc; j++) {
                                const g = ch.children[j];
                                if (g && g.children && g.children.length) {
                                    const gc = g.children.length;
                                    dSig += gc * 31 + g.children[0].id * 7 + g.children[gc - 1].id * 13;
                                }
                            }
                        }
                        if (prevG.s !== shallowSig || (checkDeep && prevG.d !== dSig)) {
                            prevG.s = shallowSig;
                            if (checkDeep) prevG.d = dSig;
                            dirtyGroups.push(ch);
                        }
                    }
                }
                // Always upgrade any ShaderMaterials in light-body / effects groups immediately so
                // dynamically spawned lights or effects never reach WebGPURenderer as raw GLSL.
                const lightBodies = scene.userData && scene.userData.rrLightBodies;
                if (lightBodies && lightBodies.children) {
                    for (let i = 0; i < lightBodies.children.length; i++) {
                        const lb = lightBodies.children[i];
                        if (lb && lb.material && !lb.material.isNodeMaterial) {
                            const orig = lb.__rrOrigMat || lb.material;
                            lb.__rrOrigMat = orig;
                            const upgraded = this.upgrade(orig, lb);
                            if (upgraded) {
                                lb.material = upgraded;
                                st.dynamic.add(orig);
                            }
                        }
                    }
                }
                const matDirty = !!scene.__rrMatDirty;
                if (matDirty) scene.__rrMatDirty = false;
                st.lastChildren = childCount;
                const doFullScan = st.frame <= 4 || matDirty || lvlCutActivated;
                if (doFullScan || dirtyGroups.length) {
                    if (doFullScan) {
                        st.lastChildren = childCount;
                        st.noShadow.length = 0;
                        st.noEnv.length = 0;
                        st.noShadowSet = new WeakSet();
                        st.noEnvSet = new WeakSet();
                    }
                    const addNoShadow = o => { if (!st.noShadowSet.has(o)) { st.noShadowSet.add(o); st.noShadow.push(o); } };
                    const addNoEnv = o => { if (!st.noEnvSet.has(o)) { st.noEnvSet.add(o); st.noEnv.push(o); } };
                    const visitObj = obj => {
                        if (!obj || !obj.material) return;
                        const oUd = obj.userData;
                        if (obj.name === "sky" || (oUd && (oUd.sky || oUd.rrSky || oUd.rrSkyDome))) {
                            if (scene.userData && obj.visible && !(oUd && oUd.rrSkyWindow && oUd.rrSkyWindow.value > 0.5)) {
                                scene.userData.rrSkyMesh = obj;
                            }
                        }
                        // Freeze local matrix composition on static world chunks (ground, pieces, foliage) that never move locally
                        if (obj.matrixAutoUpdate && oUd && (oUd.roomPiece || oUd.pieceChunk || oUd.rrFoliageChunk)
                            && !oUd.sky && !oUd.rrSky && !oUd.rrSkyDome) {
                            obj.updateMatrix();
                            obj.matrixAutoUpdate = false;
                        }
                        const oNm = obj.name || (obj.parent && obj.parent.name) || "";
                        const isMicroFace = (oNm === "Brows" || oNm === "Eyes" || oNm === "Lips" || oNm === "Lenses" || oNm === "Facial_hair" || oNm === "Facial_hair_soft" || oNm === "Hair_soft" || oNm === "Garment_fasteners" || oNm === "Body_art" || oNm === "foliage:grass");
                        const isNoEnvObj = !!(oUd && (oUd.water || oUd.rrWater || oUd.reactorEffectQuad || oUd.rrHaze || oUd.rrFoliageChunk));
                        if (isNoEnvObj) addNoEnv(obj);
                        const isNoShadowObj = !!(obj.castShadow === false || isMicroFace || (oUd && (oUd.water || oUd.rrWater || oUd.rrSky || oUd.rrFoliageChunk || oUd.reactorEffectQuad || oUd.rrHaze || oUd.rrFarFigure || oUd.rrSurroundOwn)));
                        const isDynamicHolder = !!(obj.isSkinnedMesh || (oUd && oUd.rrLayeredParts));
                        const isFastDynNode = (m, origM) => !!(m && (m.__rrIsSky || m.__rrHazeShared || m.__rrHazeUniforms || m.__rrWaterUniforms || m.__rrEffectQuadUniforms || m.__rrOpeningUniforms || m.__rrFxStreakUniforms || (m.__rrUniforms && m.__rrUniforms.uSkyWindow) || (isDynamicHolder && origM && origM.userData && origM.userData.rrBlend)));
                        const isWorldDynNode = m => !!(m && (m.__rrGroundSlope || m.__rrPieceAtlasU));
                        const registerDyn = (m, origM) => {
                            if (m && m.__rrEffectQuadUniforms) st.effectQuads.add(origM);
                            if (isFastDynNode(m, origM)) st.dynamic.add(origM);
                            else if (isWorldDynNode(m)) st.worldDynamic.add(origM);
                        };
                        // Our WebGPU TSL shaders evaluate shadowFn directly inside colorNode and never use Three.js's
                        // built-in receiveShadow node or GLTF tangent vectors; normalizing both eliminates 50%+ of
                        // duplicate NodeBuilderState compiles and keeps InstancedMesh attributes <= MAX_VERTEX_BUFFERS!
                        if (obj.receiveShadow) obj.receiveShadow = false;
                        if (obj.geometry && obj.geometry.attributes && obj.geometry.attributes.tangent) {
                            obj.geometry.deleteAttribute("tangent");
                        }
                        const isStaticWorldObj = () => {
                            if (oUd && (oUd.roomPiece || oUd.pieceChunk || oUd.rrBatch || oUd.rrFoliageChunk || oUd.rrStillInstances)) return true;
                            for (let p = obj.parent; p; p = p.parent) {
                                const pn = p.name;
                                if (pn === "character-models" || pn === "model-props" || pn === "editor-events") return false;
                                if (p.parent === scene) {
                                    return pn === "" || pn === "pieces" || pn === "ground" || pn === "room" || pn === "foliage"
                                        || pn === "still-instances" || pn.indexOf("static-props:") === 0
                                        || pn.indexOf("neighbor:") === 0 || pn.indexOf("level:") === 0;
                                }
                            }
                            return false;
                        };
                        const markStaticMesh = m => {
                            if (!obj.static && m && m.__rrFastObs && !m.__rrIsSky && !obj.isSkinnedMesh
                                && obj.name !== "still-crowd" && !(m.map && m.map.isVideoTexture)
                                && !(obj.geometry && obj.geometry.morphAttributes && obj.geometry.morphAttributes.position && obj.geometry.morphAttributes.position.length)
                                && isStaticWorldObj()) {
                                obj.static = true;
                            }
                        };
                        if (Array.isArray(obj.material)) {
                            let allTrans = obj.material.length > 0;
                            for (let i = 0; i < obj.material.length; i++) {
                                const cur = obj.material[i];
                                const orig = obj.__rrOrigMats ? obj.__rrOrigMats[i] : cur;
                                if (!obj.__rrOrigMats) obj.__rrOrigMats = obj.material.slice();
                                if (cur && cur.isNodeMaterial && cur.map && orig && orig !== cur && orig.map !== cur.map) {
                                    orig.map = cur.map;
                                }
                                if (orig && orig.map && orig.map.isVideoTexture) {
                                    st.videos.add(orig.map);
                                    st.dynamic.add(orig);
                                }
                                const needsLvl = !!(nowLvlCuts && cur && cur.isNodeMaterial && cur.__rrHasLvlCut === false && orig && orig.__reactorLit);
                                const needsSplat = !!(cur && cur.isNodeMaterial && !cur._rrGSplat && orig && orig.__reactorGroundSlope && orig.__reactorGroundSlope.ground && (orig.__reactorGroundSlope.ground.count | 0) > 0);
                                if (needsLvl || needsSplat) {
                                    this._cache.delete(orig);
                                }
                                if (cur && cur.isNodeMaterial && !needsLvl && !needsSplat) {
                                    const entry = this._cache.get(orig);
                                    const stamp = (orig && orig.userData && orig.userData.rrStamp) || 0;
                                    const origMap = this.mapOf(orig);
                                    if (entry && entry.node === cur && entry.stamp === stamp && entry.map === origMap) {
                                        registerDyn(cur, orig);
                                        if (!(cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent)) allTrans = false;
                                        continue;
                                    }
                                }
                                const upgraded = this.upgrade(orig, obj);
                                if (upgraded && obj.material[i] !== upgraded) obj.material[i] = upgraded;
                                registerDyn(upgraded, orig);
                                const mCheck = upgraded || cur;
                                if (!(mCheck && (mCheck.__rrWaterUniforms || mCheck.__rrHazeUniforms || mCheck.__rrEffectQuadUniforms || mCheck.__rrOpeningUniforms || mCheck.__rrFxStreakUniforms || mCheck.transparent))) allTrans = false;
                            }
                            if (isNoShadowObj || allTrans) addNoShadow(obj);
                            WGPU.Warmup.enqueue(st, obj);
                        } else {
                            const cur = obj.material;
                            const orig = obj.__rrOrigMat || cur;
                            if (!obj.__rrOrigMat && !orig.isNodeMaterial) obj.__rrOrigMat = orig;
                            if (cur && cur.isNodeMaterial && cur.map && orig && orig !== cur && orig.map !== cur.map) {
                                orig.map = cur.map;
                            }
                            if (orig && orig.map && orig.map.isVideoTexture) {
                                st.videos.add(orig.map);
                                st.dynamic.add(orig);
                            }
                            const needsLvl = !!(nowLvlCuts && cur && cur.isNodeMaterial && cur.__rrHasLvlCut === false && orig && orig.__reactorLit);
                            const needsSplat = !!(cur && cur.isNodeMaterial && !cur._rrGSplat && orig && orig.__reactorGroundSlope && orig.__reactorGroundSlope.ground && (orig.__reactorGroundSlope.ground.count | 0) > 0);
                            if (needsLvl || needsSplat) {
                                this._cache.delete(orig);
                            }
                            if (cur && cur.isNodeMaterial && !needsLvl && !needsSplat) {
                                const entry = this._cache.get(orig);
                                const stamp = (orig && orig.userData && orig.userData.rrStamp) || 0;
                                const origMap = this.mapOf(orig);
                                if (entry && entry.node === cur && entry.stamp === stamp && entry.map === origMap) {
                                    registerDyn(cur, orig);
                                    markStaticMesh(cur);
                                    if (isNoShadowObj || cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent) {
                                        addNoShadow(obj);
                                    }
                                    WGPU.Warmup.enqueue(st, obj);
                                    return;
                                }
                            }
                            const upgraded = this.upgrade(orig, obj);
                            if (upgraded && obj.material !== upgraded) obj.material = upgraded;
                            registerDyn(upgraded, orig);
                            const mCheck = upgraded || cur;
                            markStaticMesh(mCheck);
                            if (mCheck && !mCheck.transparent && obj.renderOrder === 0
                                && !(oUd && (oUd.roomPiece || oUd.sky || oUd.rrSky || oUd.rrSkyDome || oUd.rrFoliageChunk || oUd.water || oUd.rrWater || oUd.rrHaze || oUd.reactorEffectQuad))) {
                                if (obj.isSkinnedMesh) obj.renderOrder = -3.1;
                                else if (mCheck.__reactorModel || (oUd && oUd.rrStillParts)) obj.renderOrder = -4;
                            }
                            if (isNoShadowObj || (mCheck && (mCheck.__rrWaterUniforms || mCheck.__rrHazeUniforms || mCheck.__rrEffectQuadUniforms || mCheck.__rrOpeningUniforms || mCheck.__rrFxStreakUniforms || mCheck.transparent))) {
                                addNoShadow(obj);
                            }
                            WGPU.Warmup.enqueue(st, obj);
                        }
                    };
                    if (doFullScan) scene.traverse(visitObj);
                    else for (let di = 0; di < dirtyGroups.length; di++) dirtyGroups[di].traverse(visitObj);
                }
                for (const orig of st.dynamic) {
                    const entry = this._cache.get(orig);
                    if (entry && entry.node) this.syncDynamicProps(orig, entry.node);
                }
                // GroundSlope & PieceAtlas materials (typically 2-4 entries total, O(1) stamp checks):
                // sync every frame so DataArrayTexture swaps propagate before the very next WebGPU submit!
                for (const orig of st.worldDynamic) {
                    const entry = this._cache.get(orig);
                    if (entry && entry.node) this.syncDynamicProps(orig, entry.node);
                }
                // Drive VideoTexture.update() explicitly on WebGPU: WebGPUBackend does not call texture.update()
                // on VideoTextures (unlike WebGLBackend), and pullVideoFrames cancels requestVideoFrameCallback.
                for (const vid of st.videos) {
                    if (vid && typeof vid.update === "function") vid.update();
                }
            }
        },

        installMaterialHooks() {
            // Ensure Graphics.GpuPace skips WebGL fenceSync when WebGPU is active
            if (typeof Graphics !== "undefined" && Graphics.GpuPace) {
                Graphics.GpuPace.enabled = false;
            }
            // WebGPU LightHaze natively instances light-core sprites via TSL; disable WebGL LightCores GLSL batcher
            if (R.LightCores) R.LightCores.enabled = false;
        },

        //---------------------------------------------------------------------
        // Time-Sliced Async Pipeline Pre-Warmer (Eliminates Camera-Rotation Stutters)
        //---------------------------------------------------------------------
        Warmup: {
            _seen: new WeakSet(),
            _done: new WeakSet(),
            _globalWarmedPipes: new Set(),
            _shadowPreWarmed: false,
            _rtPreWarmed: false,
            _rt1x1: null,
            _inFlight: 0,
            get _busy() { return this._inFlight > 0; },
            set _busy(v) { if (!v) this._inFlight = 0; },
            pipeKeyOf(obj) {
                const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
                if (!m || !m.isNodeMaterial) return null;
                const g = obj.geometry;
                const attrs = g && g.attributes;
                const morphPos = g && g.morphAttributes && g.morphAttributes.position;
                const morphNrm = g && g.morphAttributes && g.morphAttributes.normal;
                const morphCount = morphPos ? morphPos.length : 0;
                const morphId = morphCount > 0 && morphPos[0] ? (morphPos[0].id + ":" + morphCount) : "0";
                const hasMorphNrm = !!(morphNrm && morphNrm.length);
                const vcSize = attrs && attrs.color ? attrs.color.itemSize : 0;
                const hasNormal = !!(attrs && attrs.normal);
                const hasUV = !!(attrs && attrs.uv);
                const usesUV1 = !!(m._rrLTable || m._rrGArray);
                const hasUV1 = usesUV1 && !!(attrs && attrs.uv1);
                const skinT = (obj.isSkinnedMesh && attrs && attrs.skinIndex && attrs.skinIndex.array)
                    ? attrs.skinIndex.array.constructor.name[4] : "";
                const layerT = (attrs && attrs.rrLayer && attrs.rrLayer.array)
                    ? attrs.rrLayer.array.constructor.name[4] : "";
                const mapF = m.map ? (m.map.magFilter + "," + m.map.minFilter + "," + m.map.wrapS + "," + m.map.wrapT) : "";
                return (m.colorNode ? m.colorNode.id : 0) + "|" + (m.vertexNode ? m.vertexNode.id : 0) + "|" + (m.positionNode ? m.positionNode.id : 0)
                    + "|" + m.side + "|" + (m.transparent ? 1 : 0) + "|" + (m.depthWrite ? 1 : 0) + "|" + (m.depthTest ? 1 : 0)
                    + "|" + (m.polygonOffset ? 1 : 0) + "|" + m.blending + "|" + (((m.alphaTest || m.__rrAlphaTest || 0) > 0) ? 1 : 0)
                    + "|" + (obj.isSkinnedMesh ? 1 : 0) + skinT + "|" + layerT + "|" + (obj.isInstancedMesh ? 1 : 0)
                    + "|" + (obj.isPoints ? 1 : 0) + "|" + (obj.isSprite ? 1 : 0)
                    + "|" + morphId + "|" + (hasMorphNrm ? 1 : 0) + "|" + vcSize
                    + "|" + (hasNormal ? 1 : 0) + "|" + (hasUV ? 1 : 0) + "|" + (hasUV1 ? 1 : 0) + "|" + mapF;
            },
            enqueueTex(st, tex) {
                if (!st || !tex || !tex.isTexture || tex.isRenderTargetTexture || tex.isVideoTexture) return;
                if (!tex.image || st.warmedTex.has(tex)) return;
                // Skip DataArrayTextures whose backing data was already uploaded and freed
                if (tex.isDataArrayTexture && !tex.image.data) return;
                // Kick off non-blocking off-thread ImageBitmap decode so copyExternalImageToTexture takes ~1 ms instead of 40-105 ms!
                if (tex.image.tagName === "IMG") {
                    WGPU.predecodeImage(tex.image, false);
                }
                st.warmedTex.add(tex);
                st.texQueue.push(tex);
            },
            enqueueGeom(st, geom) {
                if (!st || !geom || !geom.attributes || st.warmedGeom.has(geom)) return;
                st.warmedGeom.add(geom);
                st.geomQueue.push(geom);
            },
            uploadGeom(renderer, geom) {
                const attrs = renderer && renderer._attributes;
                if (!attrs || typeof attrs.update !== "function" || !geom) return;
                try {
                    if (geom.index && geom.index.array && geom.index.count > 0) attrs.update(geom.index, 2); // AttributeType.INDEX
                    const glods = geom.userData && geom.userData.rrGroundLods;
                    if (glods) {
                        if (glods.full && glods.full.array && glods.full.count > 0) attrs.update(glods.full, 2);
                        if (glods.half && glods.half.array && glods.half.count > 0) attrs.update(glods.half, 2);
                        if (glods.quarter && glods.quarter.array && glods.quarter.count > 0) attrs.update(glods.quarter, 2);
                    }
                    const map = geom.attributes;
                    for (const k in map) {
                        const a = map[k];
                        if (a && a.array) attrs.update(a, 1); // AttributeType.VERTEX
                    }
                } catch (e) { /* uploads on first draw */ }
            },
            enqueue(st, obj) {
                if (!st || !obj || !obj.isMesh || !obj.geometry || this._seen.has(obj)) return;
                // Skip layer-disabled meshes (light-bodies replaced by LightHaze, pooled StillInstances originals)
                // and hidden container groups so we NEVER waste DXC compiles on meshes that are never drawn!
                if ((obj.layers.mask & 1) === 0) return;
                for (let p = obj; p; p = p.parent) if (!p.visible) return;
                const gAttrs = obj.geometry.attributes;
                if (!gAttrs || !gAttrs.position || !gAttrs.position.count) return;
                if (obj.name !== "still-crowd") this.enqueueGeom(st, obj.geometry);
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                for (let i = 0; i < mats.length; i++) {
                    const m = mats[i];
                    if (!m) continue;
                    this.enqueueTex(st, m.map);
                    this.enqueueTex(st, m._rrSurfMap);
                    this.enqueueTex(st, m._rrEmMap);
                    this.enqueueTex(st, m._rrLTable);
                    this.enqueueTex(st, m._rrLBase0);
                    this.enqueueTex(st, m._rrLBase1);
                    this.enqueueTex(st, m._rrLBase2);
                    this.enqueueTex(st, m._rrLBase3);
                    this.enqueueTex(st, m._rrLSurf);
                    this.enqueueTex(st, m._rrGSplat);
                    this.enqueueTex(st, m._rrGArray);
                    this.enqueueTex(st, m._rrGInfo);
                    this.enqueueTex(st, m._rrGCliff);
                    this.enqueueTex(st, m._rrPieceMaps);
                    this.enqueueTex(st, m._rrPieceUvTex);
                }
                const pk = this.pipeKeyOf(obj);
                if (!pk) return;
                this._seen.add(obj);
                // Session-global pipeline dedup: once a GPURenderPipeline archetype is compiled on this WebGPU
                // device, Dawn caches it across every map and battle — never re-compile it on subsequent maps!
                if (!this._globalWarmedPipes.has(pk) && !st.warmedPipes.has(pk)) {
                    st.warmedPipes.add(pk);
                    obj.__rrWarmPipeKey = pk;
                    st.warmPriority.push(obj);
                }
            },
            pending(scene) {
                const st = scene ? WGPU.Materials._sceneState.get(scene) : null;
                if (!st) return false;
                const envPending = !!(WGPU.EnvProbe && WGPU.EnvProbe._enabled
                    && (WGPU.EnvProbe._lastScene !== scene || WGPU.EnvProbe._capturedCount < 6));
                const bmpPending = (WGPU._pendingBitmaps | 0) > 0;
                return this._inFlight > 0 || st.warmPriority.length > 0 || envPending || bmpPending;
            },
            /** Time-sliced async pipeline pre-compilation behind dark transition fade screens (zero wire-buffer flooding!). */
            warmArrival(renderer, scene, camera, budgetMs) {
                if (!renderer || !scene || !camera) return true;
                WGPU.SceneNodes.sync(scene, camera);
                if (WGPU.LightHaze) WGPU.LightHaze.sync(scene);
                WGPU.Materials.prepareScene(scene);
                const st = WGPU.Materials._sceneState.get(scene);
                if (!st) return true;
                const start = performance.now();
                const limit = budgetMs || 24.0;
                // Do NOT flood Chromium's fixed-size WebGPU wire ring buffer with hundreds of speculative
                // initTexture/uploadGeom calls while Dawn's GPU thread is compiling DXC shaders (that saturated the
                // wire buffer and turned 700ms compiles into 4,900ms freezes!). Images already decode off-thread via
                // img.decode() in enqueueTex, and visible buffers/textures upload automatically on first draw.
                if (st.texQueue && st.texQueue.length) st.texQueue.length = 0;
                if (st.geomQueue && st.geomQueue.length) st.geomQueue.length = 0;
                // Launch all unique map ubershader pipelines in ONE parallel off-thread compileAsync wave!
                if (st.warmPriority && st.warmPriority.length) {
                    this.step(renderer, scene, camera, true);
                }
                // Pre-bake static + dynamic sun shadow maps behind dark transition fade so frame 1 renders with zero compile hitch!
                if (WGPU.Shadows && WGPU.Shadows._lastScene !== scene && (performance.now() - start) < limit) {
                    WGPU.Shadows.update(renderer, scene, camera, false);
                }
                // Session-global pre-warm of RRSunShadowMaterial (ONLY on sunlit maps!) and rgba8unorm RT archetypes
                // (ONLY on maps with portals/openings/mirrors!) so indoor New Game startup never stalls compiling unused pipelines!
                const needShadowWarm = !this._shadowPreWarmed && WGPU.SceneNodes && WGPU.SceneNodes.keyIsSun && WGPU.SceneNodes.keyIsSun.value > 0.5;
                const needRtWarm = !this._rtPreWarmed && (
                    (scene._rrOpeningsGroup && scene._rrOpeningsGroup.children && scene._rrOpeningsGroup.children.length > 0)
                    || (WGPU.SceneNodes && (WGPU.SceneNodes.mirrorOn0.value > 0.5 || WGPU.SceneNodes.mirrorOn1.value > 0.5))
                );
                if ((needShadowWarm || needRtWarm) && !this._busy
                    && (!st.warmPriority || !st.warmPriority.length)
                    && typeof renderer.compileAsync === "function" && (performance.now() - start) < limit) {
                    const T = root.THREE;
                    const wavePs = [];
                    const prevRT = renderer.getRenderTarget();
                    if (needShadowWarm && WGPU.Shadows && WGPU.Shadows.ensure() && WGPU.Shadows._depthMat) {
                        this._shadowPreWarmed = true;
                        try {
                            const shScene = new T.Scene();
                            const gTri = new T.BufferGeometry();
                            gTri.setAttribute("position", new T.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
                            gTri.setAttribute("normal", new T.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
                            const mDummy = new T.Mesh(gTri, WGPU.Shadows._depthMat);
                            const iDummy = new T.InstancedMesh(gTri, WGPU.Shadows._depthMat, 2);
                            shScene.add(mDummy, iDummy);
                            const gSkin = gTri.clone();
                            gSkin.setAttribute("skinIndex", new T.BufferAttribute(new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4));
                            gSkin.setAttribute("skinWeight", new T.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4));
                            const bone = new T.Bone();
                            const sDummy = new T.SkinnedMesh(gSkin, WGPU.Shadows._depthMat);
                            sDummy.add(bone);
                            sDummy.bind(new T.Skeleton([bone]));
                            shScene.add(sDummy);
                            // Also warm morphed SkinnedMesh shadow pipeline so NPCs with facial/outfit blendshapes never stall dynamic shadows!
                            const gMorphSkin = gSkin.clone();
                            gMorphSkin.morphAttributes.position = [new T.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]), 3)];
                            const boneM = new T.Bone();
                            const msDummy = new T.SkinnedMesh(gMorphSkin, WGPU.Shadows._depthMat);
                            msDummy.morphTargetInfluences = [0];
                            msDummy.add(boneM);
                            msDummy.bind(new T.Skeleton([boneM]));
                            shScene.add(msDummy);
                            renderer.setRenderTarget(WGPU.Shadows._target);
                            const pSh = renderer.compileAsync(shScene, WGPU.Shadows._camera, shScene);
                            if (pSh && typeof pSh.then === "function") {
                                wavePs.push(pSh.catch(() => {}).finally(() => {
                                    try { gTri.dispose(); gSkin.dispose(); gMorphSkin.dispose(); iDummy.dispose(); } catch (_) {}
                                }));
                            }
                        } catch (_) {}
                    }
                    if (needRtWarm) {
                        const rtCands = [];
                        const seenRt = new Set();
                        scene.traverse(o => {
                            if (rtCands.length >= 6 || !o || !o.isMesh || !o.visible || !o.geometry || !o.material || o.isSkinnedMesh) return;
                            const m = Array.isArray(o.material) ? o.material[0] : o.material;
                            if (!m || !m.isNodeMaterial || m.__rrHazeShared || m.__rrOpeningUniforms) return;
                            if (!(o.userData && (o.userData.roomPiece || o.userData.pieceChunk || o.userData.rrBatch || o.userData.rrStillInstances || m.__reactorLit))) return;
                            const k = (m.colorNode ? m.colorNode.id : 0) + "|" + (m.side | 0) + "|" + (m.transparent ? 1 : 0) + "|" + (o.isInstancedMesh ? 1 : 0);
                            if (seenRt.has(k)) return;
                            seenRt.add(k);
                            rtCands.push(o);
                        });
                        if (rtCands.length) {
                            this._rtPreWarmed = true;
                            try {
                                if (!this._rt1x1 && T && T.RenderTarget) {
                                    this._rt1x1 = new T.RenderTarget(2, 2, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false });
                                }
                                if (this._rt1x1) {
                                    renderer.setRenderTarget(this._rt1x1);
                                    for (let ri = 0; ri < rtCands.length; ri++) {
                                        const pr = renderer.compileAsync(rtCands[ri], camera, scene);
                                        if (pr && typeof pr.then === "function") wavePs.push(pr.catch(() => {}));
                                    }
                                }
                            } catch (_) {}
                        }
                    }
                    renderer.setRenderTarget(prevRT);
                    if (wavePs.length) {
                        this._inFlight += wavePs.length;
                        for (let wi = 0; wi < wavePs.length; wi++) {
                            wavePs[wi].finally(() => { this._inFlight = Math.max(0, this._inFlight - 1); });
                        }
                    }
                }
                // Pre-capture sky/room EnvProbe cube faces ONLY after main pipelines settle, paced 2 faces/tick
                // within budget so arrival never stalls 300+ ms synchronously on top of compileAsync!
                if (!this._busy && (!st.warmPriority || !st.warmPriority.length)) {
                    let envF = 0;
                    while (WGPU.EnvProbe && WGPU.EnvProbe._enabled
                        && (WGPU.EnvProbe._lastScene !== scene || WGPU.EnvProbe._capturedCount < 6)
                        && envF < 2 && (performance.now() - start) < limit) {
                        WGPU.EnvProbe.update(renderer, scene, camera, true);
                        envF++;
                    }
                }
                return !this.pending(scene);
            },
            /** Pre-compile unique pipeline archetypes off-thread via renderer.compileAsync, then go completely idle (0 ms/frame). */
            step(renderer, scene, camera, unseen) {
                if (!renderer || !scene || !camera) return;
                const st = WGPU.Materials._sceneState.get(scene);
                if (!st) return;
                // On live frames (!unseen), ONLY kick off non-blocking off-thread IMG.decode() and tiny buffer prep —
                // NEVER call synchronous renderer.initTexture() (GPUQueue.writeTexture blocks Chromium's WebGPU IPC
                // for 24-72 ms on large 512x512/2048x2048 textures, even for off-screen neighbor/behind-camera assets!).
                // Three.js uploads each texture lazily on the exact frame a visible mesh enters the frustum.
                if (!unseen) {
                    const tStart = performance.now();
                    if (st.texQueue && st.texQueue.length) {
                        let dCount = 0;
                        while (st.texQueue.length && dCount < 4 && (performance.now() - tStart) < 0.3) {
                            const tex = st.texQueue.shift();
                            if (!tex || !tex.image) continue;
                            if (tex.isDataArrayTexture && (tex.image.depth || 1) > 1 && ((tex.image.width || 0) * (tex.image.height || 0) * (tex.image.depth || 1)) > 1500000) continue;
                            if (tex.image.tagName === "IMG" && !tex.image.__rrDecoded && typeof tex.image.decode === "function") {
                                tex.image.__rrDecoded = true;
                                tex.image.decode().catch(() => {});
                                dCount++;
                            }
                        }
                    }
                    if (st.geomQueue && st.geomQueue.length) {
                        let gCount = 0;
                        while (st.geomQueue.length && gCount < 2 && (performance.now() - tStart) < 0.5) {
                            this.uploadGeom(renderer, st.geomQueue.shift());
                            gCount++;
                        }
                    }
                }
                // Only run speculative compileAsync behind dark arrival/loading screens (unseen === true):
                // on Windows D3D12 Dawn, speculative live compileAsync blocks the GPU process DXC thread and freezes
                // Viz SwapBuffers for ~250 ms; with our collapsed ubershaders pre-compiled during arrival, live frames
                // hit already-cached pipelines with zero speculative stalls!
                if (!unseen || typeof renderer.compileAsync !== "function") return;
                if (!st.warmPriority || !st.warmPriority.length) return;
                if (this._inFlight >= 16) return;
                const queue = st.warmPriority;
                const start = performance.now();
                // Time-slice JS NodeBuilder AST generation to ~36 ms/frame (up to 3 per rAF, 16 total in-flight
                // concurrently on Dawn's multi-threaded DXC worker pool) so the UI/fade NEVER freezes for 500 ms
                // while all unique shaders still compile in parallel off-thread!
                const budgetMs = 36.0;
                const maxBatch = Math.min(3, 16 - this._inFlight);
                const camPos = camera && camera.position;
                let count = 0;
                while (queue.length && count < maxBatch && (count === 0 || (performance.now() - start) < budgetMs)) {
                    const obj = queue.shift();
                    if (!obj || !obj.parent || !obj.geometry || !obj.material || this._done.has(obj)) continue;
                    // Skip hidden objects or ones whose ancestor is hidden
                    let vis = obj.visible, inSubMap = false, p = obj.parent;
                    while (vis && p) {
                        if (!p.visible) vis = false;
                        if (p.name && (p.name.startsWith("neighbor:") || p.name.startsWith("level:") || p.name.startsWith("opening-world:"))) inSubMap = true;
                        p = p.parent;
                    }
                    if (!vis || (!unseen && inSubMap)) {
                        this._seen.delete(obj);
                        if (obj.__rrWarmPipeKey) {
                            st.warmedPipes.delete(obj.__rrWarmPipeKey);
                            obj.__rrWarmPipeKey = null;
                        }
                        continue;
                    }
                    // Skip compiling unique high-morph facial submeshes (52+ blendshapes) for distant NPCs >75 tiles away during arrival
                    const mPos = obj.geometry.morphAttributes && obj.geometry.morphAttributes.position;
                    if (mPos && mPos.length > 0 && camPos && obj.matrixWorld) {
                        const me = obj.matrixWorld.elements;
                        const d2 = (me[12] - camPos.x) * (me[12] - camPos.x) + (me[14] - camPos.z) * (me[14] - camPos.z);
                        if (d2 > 75 * 75) {
                            this._seen.delete(obj);
                            if (obj.__rrWarmPipeKey) {
                                st.warmedPipes.delete(obj.__rrWarmPipeKey);
                                obj.__rrWarmPipeKey = null;
                            }
                            continue;
                        }
                    }
                    if (obj.__rrWarmPipeKey) this._globalWarmedPipes.add(obj.__rrWarmPipeKey);
                    this._done.add(obj);
                    const prevCulled = obj.frustumCulled;
                    obj.frustumCulled = false;
                    try {
                        const pr = renderer.compileAsync(obj, camera, scene);
                        if (pr && typeof pr.then === "function") {
                            this._inFlight++;
                            pr.catch(() => {}).finally(() => {
                                obj.frustumCulled = prevCulled;
                                this._inFlight = Math.max(0, this._inFlight - 1);
                            });
                        } else {
                            obj.frustumCulled = prevCulled;
                        }
                        count++;
                    } catch (err) {
                        obj.frustumCulled = prevCulled;
                    }
                }
            }
        },

        /**
         * WebGPU Volumetric Light Haze Instancing: collapses 20-64 individual point-light glow spheres and
         * spotlight cones in `light-bodies` into 1-2 hardware-instanced draw calls using `_hazeInstColorNode`.
         * Individual meshes stay on disabled layer 0 so `syncVolumeLights` keeps authoritative `.visible` state.
         */
        LightHaze: {
            _mat: null,
            _coreMat: null,
            _tmpMat: null,
            _buildGeo(shape, cap) {
                const T = root.THREE;
                const g = new T.BufferGeometry();
                if (shape.attributes.position) g.setAttribute("position", shape.attributes.position.clone());
                if (shape.attributes.normal) g.setAttribute("normal", shape.attributes.normal.clone());
                if (shape.index) g.setIndex(shape.index.clone());
                g.setAttribute("rrColour", new T.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
                g.setAttribute("rrStrength", new T.InstancedBufferAttribute(new Float32Array(cap), 1));
                g.setAttribute("rrAlongFade", new T.InstancedBufferAttribute(new Float32Array(cap), 1));
                return g;
            },
            _buildCoreGeo(cap) {
                const T = root.THREE;
                const g = new T.PlaneGeometry(1, 1);
                g.setAttribute("rrCorePosSize", new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
                g.setAttribute("rrColour", new T.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
                g.setAttribute("rrOpacity", new T.InstancedBufferAttribute(new Float32Array(cap), 1));
                return g;
            },
            _baseMat() {
                if (this._mat) return this._mat;
                const T = root.THREE;
                const m = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide });
                m.userData.rrHaze = true;
                m.forceSinglePass = true;
                return (this._mat = m);
            },
            _baseCoreMat() {
                if (this._coreMat) return this._coreMat;
                const T = root.THREE;
                const m = new T.MeshBasicMaterial({
                    color: 0xffffff,
                    map: typeof R.roundLightTexture === "function" ? R.roundLightTexture() : null,
                    transparent: true,
                    depthTest: true,
                    depthWrite: false,
                    blending: T.AdditiveBlending,
                    side: T.DoubleSide
                });
                m.userData.rrCoreInst = true;
                m.forceSinglePass = true;
                return (this._coreMat = m);
            },
            sync(scene) {
                const T = root.THREE;
                if (!T || !scene || !scene.userData) return;
                const group = scene.userData.rrLightBodies;
                if (!group || !group.visible || !group.children || group.children.length < 3) return;
                // Light bodies only update on 60 Hz logic ticks (syncVolumeLights); skip redundant re-packing
                // and version bumps on intermediate 144 Hz refreshes so light haze stays cached at NONE (0)!
                const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                if (gFrame > 0 && group.__rrHazeSyncFrame === gFrame && group.__rrHazeSyncLen === group.children.length) return;
                group.__rrHazeSyncFrame = gFrame;
                group.__rrHazeSyncLen = group.children.length;
                const sphereShape = R._sphereBody, coneShape = R._coneBody;
                const ch = group.children;
                const spheres = this._spheres || (this._spheres = []);
                const cones = this._cones || (this._cones = []);
                const cores = this._cores || (this._cores = []);
                spheres.length = 0; cones.length = 0; cores.length = 0;
                for (let i = 0, n = ch.length; i < n; i++) {
                    const obj = ch[i];
                    if (!obj || !obj.visible) continue;
                    if (obj.isSprite && obj.userData && obj.userData.rrLightCore) {
                        cores.push(obj);
                        continue;
                    }
                    if (!obj.isMesh || obj.isInstancedMesh) continue;
                    const g = obj.geometry;
                    if (g !== sphereShape && g !== coneShape) continue;
                    const orig = obj.__rrOrigMat || (obj.material && obj.material.__rrSrcMat) || obj.material;
                    if (!orig || !orig.userData || !orig.userData.rrBodyHaze || !orig.uniforms) continue;
                    if (g === sphereShape) spheres.push(obj);
                    else cones.push(obj);
                }
                const st = group.__rrWgpuHaze || (group.__rrWgpuHaze = { sphere: null, cone: null, core: null, sig: "" });
                const packKind = (list, shape, slot, order) => {
                    if (list.length < 3) {
                        for (let i = 0; i < list.length; i++) list[i].layers.enable(0);
                        if (st[slot]) st[slot].visible = false;
                        return;
                    }
                    let inst = st[slot];
                    if (!inst || inst.instanceMatrix.count < list.length) {
                        if (inst) {
                            if (inst.parent) inst.parent.remove(inst);
                            try { inst.geometry.dispose(); inst.dispose(); } catch (_) {}
                        }
                        const cap = Math.max(16, list.length * 2);
                        inst = new T.InstancedMesh(this._buildGeo(shape, cap), this._baseMat(), cap);
                        inst.name = "wgpu-light-haze-" + slot;
                        inst.frustumCulled = false;
                        inst.renderOrder = order;
                        inst.userData.rrHaze = true;
                        inst.userData.rrWgpuLightHaze = true;
                        group.add(inst);
                        group.__rrGroupDirty = true;
                        st[slot] = inst;
                    }
                    inst.visible = true;
                    inst.count = list.length;
                    const mat4 = this._tmpMat || (this._tmpMat = new T.Matrix4());
                    const cAttr = inst.geometry.attributes.rrColour;
                    const sAttr = inst.geometry.attributes.rrStrength;
                    const fAttr = inst.geometry.attributes.rrAlongFade;
                    const cArr = cAttr.array, sArr = sAttr.array, fArr = fAttr.array;
                    let dirty = inst.__rrLastCnt !== list.length;
                    inst.__rrLastCnt = list.length;
                    for (let i = 0; i < list.length; i++) {
                        const obj = list[i];
                        if ((obj.layers.mask & 1) !== 0) obj.layers.disable(0);
                        mat4.compose(obj.position, obj.quaternion, obj.scale);
                        const im = inst.instanceMatrix.array, me = mat4.elements, off = i * 16;
                        for (let k = 0; k < 16; k++) {
                            if (im[off + k] !== me[k]) { im[off + k] = me[k]; dirty = true; }
                        }
                        const orig = obj.__rrOrigMat || (obj.material && obj.material.__rrSrcMat) || obj.material;
                        const u = orig.uniforms;
                        const col = u.colour && u.colour.value;
                        const r = col ? col.r : 1, g = col ? col.g : 1, b = col ? col.b : 1;
                        const s = u.strength ? Number(u.strength.value) || 0 : 0;
                        const f = u.alongFade ? Number(u.alongFade.value) || 0 : 0;
                        const i3 = i * 3;
                        if (cArr[i3] !== r || cArr[i3 + 1] !== g || cArr[i3 + 2] !== b || sArr[i] !== s || fArr[i] !== f) {
                            cArr[i3] = r; cArr[i3 + 1] = g; cArr[i3 + 2] = b;
                            sArr[i] = s; fArr[i] = f;
                            dirty = true;
                        }
                    }
                    if (dirty) {
                        inst.instanceMatrix.needsUpdate = true;
                        cAttr.needsUpdate = true;
                        sAttr.needsUpdate = true;
                        fAttr.needsUpdate = true;
                    }
                };
                if (sphereShape) packKind(spheres, sphereShape, "sphere", 11);
                if (coneShape) packKind(cones, coneShape, "cone", 12);
                // Pack visible light-core sprites (>= 3) into ONE hardware-instanced billboard draw call!
                if (cores.length < 3) {
                    for (let i = 0; i < cores.length; i++) cores[i].layers.enable(0);
                    if (st.core) st.core.visible = false;
                } else {
                    let cInst = st.core;
                    if (!cInst || cInst.instanceMatrix.count < cores.length) {
                        if (cInst) {
                            if (cInst.parent) cInst.parent.remove(cInst);
                            try { cInst.geometry.dispose(); cInst.dispose(); } catch (_) {}
                        }
                        const cap = Math.max(16, cores.length * 2);
                        cInst = new T.InstancedMesh(this._buildCoreGeo(cap), this._baseCoreMat(), cap);
                        cInst.name = "wgpu-light-cores";
                        cInst.frustumCulled = false;
                        cInst.renderOrder = 13;
                        cInst.userData.rrWgpuLightCores = true;
                        cInst.userData.rrHaze = true;
                        group.add(cInst);
                        group.__rrGroupDirty = true;
                        st.core = cInst;
                    }
                    cInst.visible = true;
                    cInst.count = cores.length;
                    const psAttr = cInst.geometry.attributes.rrCorePosSize;
                    const colAttr = cInst.geometry.attributes.rrColour;
                    const opAttr = cInst.geometry.attributes.rrOpacity;
                    const psArr = psAttr.array, colArr = colAttr.array, opArr = opAttr.array;
                    let cDirty = cInst.__rrLastCnt !== cores.length;
                    cInst.__rrLastCnt = cores.length;
                    for (let i = 0; i < cores.length; i++) {
                        const sp = cores[i];
                        if ((sp.layers.mask & 1) !== 0) sp.layers.disable(0);
                        const p = sp.position, sz = sp.scale ? sp.scale.x : 0.7;
                        const orig = sp.__rrOrigMat || (sp.material && sp.material.__rrSrcMat) || sp.material;
                        const col = orig && orig.color;
                        const r = col ? col.r : 1, g = col ? col.g : 1, b = col ? col.b : 1;
                        const op = orig && orig.opacity !== undefined ? orig.opacity : 1;
                        const i4 = i * 4, i3 = i * 3;
                        if (psArr[i4] !== p.x || psArr[i4 + 1] !== p.y || psArr[i4 + 2] !== p.z || psArr[i4 + 3] !== sz
                            || colArr[i3] !== r || colArr[i3 + 1] !== g || colArr[i3 + 2] !== b || opArr[i] !== op) {
                            psArr[i4] = p.x; psArr[i4 + 1] = p.y; psArr[i4 + 2] = p.z; psArr[i4 + 3] = sz;
                            colArr[i3] = r; colArr[i3 + 1] = g; colArr[i3 + 2] = b;
                            opArr[i] = op;
                            cDirty = true;
                        }
                    }
                    if (cDirty) {
                        psAttr.needsUpdate = true;
                        colAttr.needsUpdate = true;
                        opAttr.needsUpdate = true;
                        if (cInst.instanceMatrix) cInst.instanceMatrix.version++;
                    }
                }
                spheres.length = 0; cones.length = 0; cores.length = 0;
            }
        },

        /**
         * Native WebGPU GPURenderBundle Manager: turns compact static opaque world container groups
         * (room, pieces, ground, foliage) into native Dawn GPURenderBundles during the main color pass
         * so 10-36 static draw calls replay via ONE C++ passEncoder.executeBundles() call instead of
         * per-mesh JS renderObject / setPipeline / setBindGroup / setVertexBuffer / drawIndexed loops!
         */
        Bundles: {
            enabled: true,
            MAX_MESHES: 128,
            MAX_TRIS: 750000,
            _active: [],
            _eligibleNames: { "": 1, pieces: 1, ground: 1, room: 1, foliage: 1, "still-instances": 1 },
            _isEligibleName(name) {
                return !!(this._eligibleNames[name]
                    || name.indexOf("neighbor:") === 0
                    || name.indexOf("level:") === 0
                    || name.indexOf("static-props:") === 0
                    || name.indexOf("still-instances:") === 0);
            },
            _applyCharBundles(scene, dispChanged, gFrame) {
                // Per-character dynamic GPURenderBundles inside character-models:
                // Each rigged character (2-24 meshes sharing boneTexture & object buffers updated in-place via
                // queue.writeBuffer) replays via ONE Dawn executeBundles() call instead of 3-6 full JS renderObject IPCs!
                let cg = scene._rrModelsGroup;
                if (!cg || cg.parent !== scene) cg = scene._rrModelsGroup = scene.getObjectByName("character-models") || (scene.userData && scene.userData.rrModelsGroup);
                if (!cg || !cg.visible || !cg.children || !cg.children.length) return;
                const cGen = ((cg._rrSigGen | 0) ^ (cg.children.length << 12));
                // O(1) fast reuse across intermediate 144 Hz refreshes (same logic frame & modelsGroup signature)
                if (!dispChanged && scene._rrCharBundleCached && scene._rrCharBundleGen === cGen
                    && gFrame > 0 && scene._rrCharBundleFrame === gFrame) {
                    const cached = scene._rrCharBundleCached;
                    for (let i = 0, n = cached.length; i < n; i++) {
                        const r = cached[i];
                        if (r && r.visible && r.parent === cg) {
                            r.isBundleGroup = true;
                            r.static = false;
                            r.__rrPureStatic = false;
                            r.__rrCharBundle = true;
                            this._active.push(r);
                        }
                    }
                    return;
                }
                scene._rrCharBundleGen = cGen;
                scene._rrCharBundleFrame = gFrame;
                const found = scene._rrCharBundleCached || (scene._rrCharBundleCached = []);
                found.length = 0;
                const stack = this._stack || (this._stack = []);
                const ch = cg.children;
                for (let i = 0, n = ch.length; i < n; i++) {
                    const rootObj = ch[i];
                    if (!rootObj || !rootObj.visible || rootObj.isMesh || !rootObj.children || !rootObj.children.length) continue;
                    // Never bundle procedurally rule-animated props (e.g. MonitorArmExtend, steering/wheel rules):
                    // their child matrices animate every frame while rootObj.matrixWorld stays stationary!
                    const rHold = rootObj.userData && rootObj.userData.rrHolder;
                    if (rHold && rHold.rules && rHold.rules.length > 0) continue;
                    let visCount = 0, rigidCount = 0, ok = true;
                    let sig = rootObj.children.length * 1009;
                    const skels = rootObj.__rrCharSkels || (rootObj.__rrCharSkels = []);
                    skels.length = 0;
                    const morphs = rootObj.__rrCharMorphs || (rootObj.__rrCharMorphs = []);
                    morphs.length = 0;
                    stack.length = 0;
                    for (let k = rootObj.children.length - 1; k >= 0; k--) stack.push(rootObj.children[k]);
                    while (stack.length) {
                        const node = stack.pop();
                        if (!node || !node.visible) continue;
                        if (node.isMesh) {
                            if ((node.layers.mask & 1) === 0) continue;
                            if (node.isPoints || node.isSprite) { ok = false; break; }
                            if (node.isSkinnedMesh) {
                                if (!(node.skeleton && node.skeleton.boneTexture)) { ok = false; break; }
                                if (skels.indexOf(node.skeleton) < 0) skels.push(node.skeleton);
                            } else {
                                rigidCount++;
                            }
                            if (node.morphTargetInfluences && node.morphTargetInfluences.length) morphs.push(node.morphTargetInfluences);
                            const m = node.material;
                            if (!m || Array.isArray(m) || m.__rrIsSky || m.__rrOpeningUniforms
                                || (m.map && m.map.isVideoTexture)) { ok = false; break; }
                            const g = node.geometry;
                            if (!g || !g.attributes || !g.attributes.position) continue;
                            visCount++;
                            if (visCount > 24) { ok = false; break; }
                            const mult = node.isInstancedMesh ? (node.count | 0) : 1;
                            sig = ((sig * 31) ^ node.id ^ (g.id << 2) ^ (m.id << 5)
                                ^ ((g.drawRange ? g.drawRange.count : 0) & 0xffff)
                                ^ (mult << 7)) | 0;
                        } else if (node.children && node.children.length) {
                            for (let k = node.children.length - 1; k >= 0; k--) stack.push(node.children[k]);
                        }
                    }
                    stack.length = 0;
                    // Strictly bundle SKINNED characters only (skels.length > 0): non-skinned rigid hierarchies
                    // (animated props, moving vehicles, doors) animate via child matrices and must NEVER freeze!
                    if (!ok || skels.length === 0 || visCount < 1) continue;
                    rootObj.__rrHasRigidChild = rigidCount > 0;
                    if (dispChanged || rootObj.__rrBundleDirty || rootObj.__rrBundleSig !== sig) {
                        rootObj.__rrBundleDirty = false;
                        rootObj.__rrBundleSig = sig;
                        rootObj.__rrCharDoneOnce = false;
                        rootObj.version = ((rootObj.version | 0) + 1) | 0;
                    }
                    rootObj.isBundleGroup = true;
                    rootObj.static = false;
                    rootObj.__rrPureStatic = false;
                    rootObj.__rrCharBundle = true;
                    found.push(rootObj);
                    this._active.push(rootObj);
                }
            },
            beginMainPass(scene, renderer) {
                this._active.length = 0;
                if (!this.enabled || !scene || !scene.children) return;
                const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const dispVer = ((renderer && renderer._attributes ? (renderer._attributes.disposeVersion | 0) : 0)
                    ^ ((WGPU._bufDisposeGen | 0) << 12)) | 0;
                // Ultra-fast O(1) intermediate 144 Hz refresh reuse (same logic frame, same disposeVersion, not dirty):
                // re-enables both static scene bundles AND per-character bundles in 2 tiny flat loops!
                if (gFrame > 0 && scene._rrBundleFastFrame === gFrame && scene._rrBundleDispVer === dispVer
                    && !scene.__rrMatDirty && scene._rrBundleCached) {
                    const cached = scene._rrBundleCached;
                    let anyFastDirty = false;
                    for (let i = 0, n = cached.length; i < n; i++) {
                        if (cached[i] && cached[i].__rrBundleDirty) { anyFastDirty = true; break; }
                    }
                    if (!anyFastDirty) {
                        for (let i = 0, n = cached.length; i < n; i++) {
                            const grp = cached[i];
                            if (grp && grp.visible && grp.parent === scene) {
                                grp.isBundleGroup = true;
                                grp.static = true;
                                this._active.push(grp);
                            }
                        }
                        const cCached = scene._rrCharBundleCached;
                        const cg = scene._rrModelsGroup;
                        if (cCached && cg && cg.visible) {
                            for (let i = 0, n = cCached.length; i < n; i++) {
                                const r = cCached[i];
                                if (r && r.visible && r.parent === cg && !r.__rrBundleDirty) {
                                    r.isBundleGroup = true;
                                    r.static = false;
                                    r.__rrPureStatic = false;
                                    r.__rrCharBundle = true;
                                    this._active.push(r);
                                }
                            }
                        }
                        return;
                    }
                }
                // Never bundle while DrawBatches or Warmup are actively mutating groups
                if ((R.DrawBatches && typeof R.DrawBatches.hasMore === "function" && R.DrawBatches.hasMore())
                    || (WGPU.Warmup && WGPU.Warmup._busy)) return;
                const dispChanged = scene._rrBundleDispVer !== undefined && scene._rrBundleDispVer !== dispVer;
                const bGen = ((R.DrawBatches && R.DrawBatches._buildGen) | 0) ^ (((R.StillInstances && R.StillInstances._buildGen) | 0) << 8) ^ (scene.children.length << 16) ^ (dispVer << 20);
                // O(1) fast reuse across steady logic ticks (re-scan only every 15 logic ticks or on buildGen/disposeVersion change!)
                if (!dispChanged && scene._rrBundleCached && scene._rrBundleGen === bGen && !scene.__rrMatDirty
                    && (gFrame < 0 || (gFrame - (scene._rrBundleFrame | 0)) < 15 && gFrame >= (scene._rrBundleFrame | 0))) {
                    const cached = scene._rrBundleCached;
                    let anyDirty = false;
                    for (let i = 0, n = cached.length; i < n; i++) {
                        if (cached[i] && cached[i].__rrBundleDirty) { anyDirty = true; break; }
                    }
                    if (!anyDirty) {
                        for (let i = 0, n = cached.length; i < n; i++) {
                            const grp = cached[i];
                            if (grp && grp.visible && grp.parent === scene) {
                                grp.isBundleGroup = true;
                                grp.static = true;
                                this._active.push(grp);
                            }
                        }
                        this._applyCharBundles(scene, false, gFrame);
                        scene._rrBundleFastFrame = gFrame;
                        return;
                    }
                }
                scene._rrBundleDispVer = dispVer;
                scene._rrBundleGen = bGen;
                scene._rrBundleFrame = gFrame;
                scene._rrBundleFastFrame = gFrame;
                const found = scene._rrBundleCached || (scene._rrBundleCached = []);
                found.length = 0;
                const ch = scene.children;
                for (let i = 0, n = ch.length; i < n; i++) {
                    const grp = ch[i];
                    if (!grp || !grp.visible || !grp.children || grp.children.length < 1) continue;
                    const gName = grp.name || "";
                    if (!this._isEligibleName(gName)) continue;
                    const isStillCell = gName === "still-instances"
                        || gName.indexOf("still-instances:") === 0
                        || gName.indexOf("static-props:") === 0;
                    const maxTris = isStillCell ? 2500000 : this.MAX_TRIS;
                    const minVis = isStillCell ? 1 : 3;
                    let visCount = 0, tris = 0, ok = true, pureStatic = true;
                    let sig = grp.children.length * 1009;
                    const stack = this._stack || (this._stack = []);
                    stack.length = 0;
                    for (let k = grp.children.length - 1; k >= 0; k--) stack.push(grp.children[k]);
                    while (stack.length) {
                        const node = stack.pop();
                        if (!node || !node.visible) continue;
                        if (node.isMesh) {
                            if ((node.layers.mask & 1) === 0) continue;
                            if (node.isSkinnedMesh || node.isPoints || node.isSprite) { ok = false; break; }
                            if (node.isInstancedMesh && (node.count | 0) <= 0) continue;
                            const m = node.material;
                            if (!m || Array.isArray(m) || m.__rrIsSky || m.__rrOpeningUniforms
                                || (m.map && m.map.isVideoTexture)) { ok = false; break; }
                            if (m.__rrWaterUniforms || m.__rrHazeUniforms || m.__rrEffectQuadUniforms) {
                                pureStatic = false;
                            }
                            const g = node.geometry;
                            if (!g || !g.attributes || !g.attributes.position) continue;
                            visCount++;
                            if (visCount > this.MAX_MESHES) { ok = false; break; }
                            const baseT = Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
                            const mult = node.isInstancedMesh ? (node.count | 0) : 1;
                            tris += baseT * mult;
                            if (tris > maxTris) { ok = false; break; }
                            sig = ((sig * 31) ^ node.id ^ (g.id << 2) ^ (m.id << 5)
                                ^ (g.index ? (g.index.id << 3) : 0)
                                ^ ((g.drawRange ? g.drawRange.count : 0) & 0xffff)
                                ^ (mult << 7) ^ ((m.__rrDynVer | 0) << 11)) | 0;
                        } else if (node.children && node.children.length) {
                            for (let k = node.children.length - 1; k >= 0; k--) stack.push(node.children[k]);
                        }
                    }
                    stack.length = 0;
                    if (!ok || visCount < minVis) continue;
                    // If ANY GPU vertex/index/instance attribute buffer was disposed since the last bundle check
                    // (e.g. StillInstances pool grow, DrawBatches merge, LOD swap, or neighbor unload) or group was
                    // explicitly marked dirty, force bundle re-recording so executeBundles() NEVER references a destroyed GPUBuffer!
                    if (dispChanged || grp.__rrBundleDirty || grp.__rrBundleSig !== sig) {
                        grp.__rrBundleDirty = false;
                        grp.__rrBundleSig = sig;
                        grp.version = ((grp.version | 0) + 1) | 0;
                    }
                    grp.isBundleGroup = true;
                    grp.static = true;
                    grp.__rrPureStatic = pureStatic;
                    found.push(grp);
                    this._active.push(grp);
                }
                this._applyCharBundles(scene, dispChanged, gFrame);
            },
            endMainPass() {
                const list = this._active;
                for (let i = 0, n = list.length; i < n; i++) list[i].isBundleGroup = false;
                list.length = 0;
            }
        },

        /** Called once per frame before WebGPURenderer.render(scene, camera). */
        prepareFrame(renderer, scene, camera) {
            if (this._deviceLost) return false;
            const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
            // O(1) intermediate 144 Hz refresh fast-path: when same 60 Hz logic frame & scene, no warmup/mirrors/dirty
            // flags active, and EnvProbe already settled, only advance shader time!
            if (gFrame > 0 && this._lastPrepFrame === gFrame && this._lastPrepScene === scene
                && !scene.__rrMatDirty && (!this.Warmup || !this.Warmup._busy)
                && (!this.SceneNodes || (this.SceneNodes.mirrorOn0.value < 0.5 && this.SceneNodes.mirrorOn1.value < 0.5))
                && (!this.EnvProbe || !this.EnvProbe._enabled || (this.EnvProbe._lastScene === scene && this.EnvProbe._capturedCount >= 6))
                && !(R.Arrival && R.Arrival.pacing)) {
                if (this.SceneNodes && this.SceneNodes.time) {
                    this.SceneNodes.time.value = typeof performance !== "undefined" ? performance.now() * 0.001 : Date.now() * 0.001;
                }
                // Always keep Effekseer quad UV/rect uniforms frame-locked with EffekseerScene.render on 144Hz refreshes!
                const stFast = this.Materials._sceneState.get(scene);
                if (stFast && stFast.effectQuads && stFast.effectQuads.size) {
                    for (const src of stFast.effectQuads) {
                        const entry = this.Materials._cache.get(src);
                        if (entry && entry.node) this.Materials.syncDynamicProps(entry.node, src);
                    }
                }
                return true;
            }
            this._lastPrepFrame = gFrame;
            this._lastPrepScene = scene;
            this.SceneNodes.sync(scene, camera);
            if (this.LightHaze) this.LightHaze.sync(scene);
            this.Materials.prepareScene(scene);
            this.Warmup.step(renderer, scene, camera, false);
            this.Shadows.update(renderer, scene, camera, false);
            this.EnvProbe.update(renderer, scene, camera, false);
            this.PlanarMirror.update(renderer, scene, camera);
            return true;
        },

        /**
         * Shared WebGPU renderer configuration used by BOTH the in-game Viewport and the 3D Map Editor:
         * - Direct-to-swapchain LinearSRGBColorSpace (avoids double sRGB white haze + eliminates extra 1080p blit RT!)
         * - setRenderTarget hook keeping SceneNodes.encodeSRGB synced (1.0 on swapchain, 0.0 on offscreen RTs)
         * - renderObject safety net (skips 0-count InstancedMesh & empty-index geometry, upgrades late non-NodeMaterials)
         * - _renderBundle O(1) pure-static & per-character Dawn GPURenderBundle replay
         * - backend.destroyUniformBuffer generation tracking for safe bundle invalidation
         */
        /**
         * Off-thread ImageBitmap pre-decoder for HTMLImageElements (and optional GLB Blobs):
         * Chromium's WebGPU copyExternalImageToTexture decodes raw HTMLImageElements synchronously on the main
         * thread (40-105 ms per 2048x2048 / 2400x2400 PNG/JPG!). Decoding off-thread into an ImageBitmap via
         * createImageBitmap() turns GPU upload into ~1-2 ms without mutating tex.image!
         */
        predecodeImage(img, singleUse, blob) {
            if (!img || typeof createImageBitmap !== "function") return;
            if (img.__rrBitmap) {
                // Touch MRU position so active room/battle textures are never evicted
                if (!singleUse && this._bitmapLru) {
                    const idx = this._bitmapLru.indexOf(img);
                    if (idx >= 0 && idx < this._bitmapLru.length - 1) {
                        this._bitmapLru.splice(idx, 1);
                        this._bitmapLru.push(img);
                    }
                }
                return;
            }
            if (img.__rrBitmapPending) return;
            if (!blob && (img.tagName !== "IMG" || !img.complete)) return;
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            if (!blob && w < 128 && h < 128) return;
            if (w * h > 4096 * 4096) return;
            img.__rrBitmapPending = true;
            if (singleUse) img.__rrSingleUse = true;
            this._pendingBitmaps = (this._pendingBitmaps | 0) + 1;
            const src = blob || img;
            createImageBitmap(src, { premultiplyAlpha: "none", colorSpaceConversion: "none" }).then(bmp => {
                img.__rrBitmapPending = false;
                this._pendingBitmaps = Math.max(0, (this._pendingBitmaps | 0) - 1);
                if (!bmp) return;
                if (img.__rrUploadedOnce && singleUse) {
                    try { bmp.close(); } catch (_) {}
                    return;
                }
                img.__rrBitmap = bmp;
                if (!singleUse) {
                    const lru = this._bitmapLru || (this._bitmapLru = []);
                    lru.push(img);
                    while (lru.length > 48) {
                        const old = lru.shift();
                        if (old && old.__rrBitmap && old !== img) {
                            try { old.__rrBitmap.close(); } catch (_) {}
                            old.__rrBitmap = null;
                        }
                    }
                }
            }, () => {
                img.__rrBitmapPending = false;
                this._pendingBitmaps = Math.max(0, (this._pendingBitmaps | 0) - 1);
            });
        },

        configureRenderer(renderer) {
            if (!renderer || typeof root.THREE === "undefined") return;
            if ("outputColorSpace" in renderer) {
                renderer.outputColorSpace = root.THREE.LinearSRGBColorSpace || root.THREE.SRGBColorSpace;
            }
            if ("toneMapping" in renderer) renderer.toneMapping = root.THREE.NoToneMapping;
            if (!renderer.__rrRtHooked && typeof renderer.setRenderTarget === "function") {
                const origSetRT = renderer.setRenderTarget.bind(renderer);
                renderer.setRenderTarget = function(rt) {
                    if (WGPU.SceneNodes && WGPU.SceneNodes.encodeSRGB) {
                        WGPU.SceneNodes.encodeSRGB.value = rt ? 0.0 : 1.0;
                    }
                    return origSetRT.apply(this, arguments);
                };
                renderer.__rrRtHooked = true;
            }
            if (!renderer.__rrRoHooked && typeof renderer.renderObject === "function") {
                const origRO = renderer.renderObject.bind(renderer);
                renderer.renderObject = function(object, scene, camera, geometry, material, group, lightsNode, clippingContext, passId) {
                    if (object && object.isInstancedMesh && (object.count | 0) <= 0) return;
                    if (geometry && geometry.index && (geometry.index.count | 0) <= 0) return;
                    if (material && !material.isNodeMaterial && !material.isShadowPassMaterial) {
                        const up = WGPU.Materials.upgrade(material, object);
                        if (up) {
                            if (Array.isArray(object.material)) {
                                if (!object.__rrOrigMats) object.__rrOrigMats = object.material.slice();
                                const idx = object.material.indexOf(material);
                                if (idx >= 0) object.material[idx] = up;
                            } else {
                                if (!object.__rrOrigMat) object.__rrOrigMat = material;
                                object.material = up;
                            }
                            material = up;
                            if (object.receiveShadow) object.receiveShadow = false;
                            if (geometry && geometry.attributes && geometry.attributes.tangent) geometry.deleteAttribute("tangent");
                        }
                    }
                    return origRO(object, scene, camera, geometry, material, group, lightsNode, clippingContext, passId);
                };
                renderer.__rrRoHooked = true;
            }
            if (!renderer.__rrBundleHooked && typeof renderer._renderBundle === "function") {
                const origRB = renderer._renderBundle.bind(renderer);
                const replayFast = function(self, bg, rc, rb, rbd) {
                    const list = bg.__rrBundleShared;
                    const rid = self._nodes.nodeFrame.renderId;
                    for (let k = 0, kl = list.length; k < kl; k += 2) {
                        const bind = list[k];
                        if (bind.__rrUpdatedRid !== rid) {
                            bind.__rrUpdatedRid = rid;
                            const ro = list[k + 1];
                            if (ro) {
                                self._nodes.updateBefore(ro);
                                self._nodes.updateForRender(ro);
                                self._bindings.updateSharedForRender(ro);
                                self._nodes.updateAfter(ro);
                            }
                        }
                    }
                    self.backend.addBundle(rc, rb);
                };
                const buildSharedList = function(bg, rbd) {
                    if (rbd && rbd.renderObjects && rbd.renderObjects.length > 0) {
                        const ros = rbd.renderObjects;
                        const seen = new Set();
                        const list = [];
                        for (let i = 0, l = ros.length; i < l; i++) {
                            const ro = ros[i];
                            const sb = WGPU.Materials._collectSharedBinds(ro);
                            if (!sb) continue;
                            for (let j = 0, bl = sb.length; j < bl; j++) {
                                const b = sb[j];
                                if (!seen.has(b)) { seen.add(b); list.push(b, ro); }
                            }
                        }
                        bg.__rrBundleShared = list;
                    }
                };
                renderer._renderBundle = function(bundle, sceneRef, lightsNode) {
                    const bg = bundle && bundle.bundleGroup;
                    if (bg && bg.__rrPureStatic) {
                        const rc = this._currentRenderContext;
                        const rb = this._bundles.get(bg, bundle.camera, rc);
                        const rbd = this.backend.get(rb);
                        if (rbd && !this._bundleNeedsUpdate(bg, rbd) && rbd.renderObjects && rbd.renderObjects.length > 0 && bg.__rrBundleShared) {
                            replayFast(this, bg, rc, rb, rbd);
                            return;
                        }
                        const res = origRB(bundle, sceneRef, lightsNode);
                        buildSharedList(bg, rbd);
                        return res;
                    }
                    if (bg && bg.__rrCharBundle) {
                        const rc = this._currentRenderContext;
                        const rb = this._bundles.get(bg, bundle.camera, rc);
                        const rbd = this.backend.get(rb);
                        const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                        const skels = bg.__rrCharSkels;
                        let animSig = 0;
                        if (skels) {
                            for (let si = 0, sn = skels.length; si < sn; si++) {
                                const sk = skels[si];
                                const seq = (sk && sk.__rrAnimSeq !== undefined) ? (sk.__rrAnimSeq | 0) : gFrame;
                                animSig = ((animSig * 31) ^ seq) | 0;
                            }
                        }
                        const me = bg.matrixWorld ? bg.matrixWorld.elements : null;
                        const poseSig = me ? (me[0] + me[4] * 1.9 + me[5] * 3.1 + me[8] * 5.3 + me[10] * 7.3 + me[12] * 11.7 + me[13] * 13.9 + me[14] * 17.3) : 0;
                        const morphs = bg.__rrCharMorphs;
                        let morphSig = 0;
                        if (morphs && morphs.length) {
                            for (let mi = 0, mn = morphs.length; mi < mn; mi++) {
                                const arr = morphs[mi];
                                for (let k = 0, kl = arr.length; k < kl; k++) if (arr[k] !== 0) morphSig += arr[k] * (mi * 13 + k + 1.37);
                            }
                        }
                        const animChanged = bg.__rrCharAnimSig !== animSig;
                        const rootStill = bg.__rrCharDoneOnce && bg.__rrBundleShared && !bg.__rrFpMoved
                            && bg.__rrCharPoseSig === poseSig && bg.__rrCharMorphSig === morphSig
                            && (!bg.__rrHasRigidChild || !animChanged)
                            && (!bg.userData || !bg.userData.__rrFlashing);
                        if (rootStill && rbd && !this._bundleNeedsUpdate(bg, rbd) && rbd.renderObjects && rbd.renderObjects.length > 0) {
                            if (animChanged && skels) {
                                for (let si = 0, sn = skels.length; si < sn; si++) {
                                    const sk = skels[si];
                                    if (!sk) continue;
                                    sk.update();
                                    if (sk.boneTexture && this._textures) this._textures.updateTexture(sk.boneTexture);
                                }
                                bg.__rrCharAnimSig = animSig;
                            }
                            bg.__rrCharFrame = gFrame;
                            replayFast(this, bg, rc, rb, rbd);
                            return;
                        }
                        const res = origRB(bundle, sceneRef, lightsNode);
                        if (!bg.__rrBundleShared || !bg.__rrCharDoneOnce) buildSharedList(bg, rbd);
                        bg.__rrCharFrame = gFrame;
                        bg.__rrCharAnimSig = animSig;
                        bg.__rrCharPoseSig = poseSig;
                        bg.__rrCharMorphSig = morphSig;
                        bg.__rrCharDoneOnce = true;
                        return res;
                    }
                    return origRB(bundle, sceneRef, lightsNode);
                };
                renderer.__rrBundleHooked = true;
            }
            if (renderer.backend && !renderer.backend.__rrUboDispHooked
                && typeof renderer.backend.destroyUniformBuffer === "function") {
                const origDestroyUbo = renderer.backend.destroyUniformBuffer.bind(renderer.backend);
                renderer.backend.destroyUniformBuffer = function(ub) {
                    WGPU._bufDisposeGen = ((WGPU._bufDisposeGen | 0) + 1) | 0;
                    return origDestroyUbo(ub);
                };
                renderer.backend.__rrUboDispHooked = true;
            }
            if (renderer.backend && !renderer.backend.__rrTexDispHooked
                && typeof renderer.backend.destroyTexture === "function") {
                const origDestroyTex = renderer.backend.destroyTexture.bind(renderer.backend);
                renderer.backend.destroyTexture = function(tex, isDefault) {
                    if (!(tex && tex.__rrUnbundled)) {
                        WGPU._bufDisposeGen = ((WGPU._bufDisposeGen | 0) + 1) | 0;
                    }
                    return origDestroyTex(tex, isDefault);
                };
                renderer.backend.__rrTexDispHooked = true;
            }
            // Universal WebGPU texture-upload fast paths (Playtest, Battle Rooms, & 3D Map Editor):
            // 1. Substitute off-thread pre-decoded ImageBitmap in _copyImageToTexture (40-105 ms -> ~1-2 ms!)
            // 2. Single-call queue.writeTexture for multi-layer !flipY DataArrayTexture/Data3DTexture
            //    (eliminates N-iteration full-buffer WebIDL serialization that stalled MorphNode/LayeredParts 294-412 ms!)
            const tu = renderer.backend && renderer.backend.textureUtils;
            if (tu && !tu.__rrFastUpload) {
                tu.__rrFastUpload = true;
                if (typeof tu._copyImageToTexture === "function") {
                    const origCopyImg = tu._copyImageToTexture.bind(tu);
                    tu._copyImageToTexture = function(image, textureGPU, textureDescriptorGPU, originDepth, flipY, premultiplyAlpha, mipLevel) {
                        const bmp = image && image.__rrBitmap;
                        if (bmp) {
                            try {
                                const r = origCopyImg(bmp, textureGPU, textureDescriptorGPU, originDepth, flipY, premultiplyAlpha, mipLevel);
                                image.__rrUploadedOnce = true;
                                if (image.__rrSingleUse && (!mipLevel || mipLevel === 0)) {
                                    image.__rrBitmap = null;
                                    try { bmp.close(); } catch (_) {}
                                }
                                return r;
                            } catch (_) {
                                // Closed or detached bitmap: fall back cleanly to original HTMLImageElement
                                image.__rrBitmap = null;
                            }
                        } else if (image && image.tagName === "IMG") {
                            image.__rrUploadedOnce = true;
                        }
                        return origCopyImg(image, textureGPU, textureDescriptorGPU, originDepth, flipY, premultiplyAlpha, mipLevel);
                    };
                }
                if (typeof tu.updateTexture === "function") {
                    const origUpdTex = tu.updateTexture.bind(tu);
                    tu.updateTexture = function(texture, options) {
                        if (texture && (texture.isDataArrayTexture || texture.isData3DTexture) && !texture.flipY
                            && options && options.image && options.image.data && options.image.depth > 1
                            && !(texture.mipmaps && texture.mipmaps.length > 0)) {
                            const backend = this.backend;
                            const device = backend && backend.device;
                            const td = backend && backend.get ? backend.get(texture) : null;
                            const desc = td && td.textureDescriptorGPU;
                            if (device && td && td.texture && desc) {
                                const img = options.image;
                                const data = img.data;
                                const bpt = this._getBytesPerTexel(desc.format);
                                const bpr = img.width * bpt;
                                const layerBytes = bpr * img.height;
                                if (texture.layerUpdates && texture.layerUpdates.size > 0) {
                                    if (td.mipmapLayers === undefined) td.mipmapLayers = new Set();
                                    for (const layerIndex of texture.layerUpdates) {
                                        const slice = new Uint8Array(data.buffer, data.byteOffset + layerBytes * layerIndex, layerBytes);
                                        device.queue.writeTexture(
                                            { texture: td.texture, mipLevel: 0, origin: { x: 0, y: 0, z: layerIndex } },
                                            slice,
                                            { offset: 0, bytesPerRow: bpr, rowsPerImage: img.height },
                                            { width: img.width, height: img.height, depthOrArrayLayers: 1 }
                                        );
                                        td.mipmapLayers.add(layerIndex);
                                    }
                                    texture.clearLayerUpdates();
                                    td.version = texture.version;
                                    return;
                                }
                                device.queue.writeTexture(
                                    { texture: td.texture, mipLevel: 0, origin: { x: 0, y: 0, z: 0 } },
                                    data,
                                    { offset: 0, bytesPerRow: bpr, rowsPerImage: img.height },
                                    { width: img.width, height: img.height, depthOrArrayLayers: img.depth }
                                );
                                if (td.mipmapLayers !== undefined) td.mipmapLayers.clear();
                                td.version = texture.version;
                                return;
                            }
                        }
                        return origUpdTex(texture, options);
                    };
                }
            }
        },

        /** Offscreen WebGPU paint for 3D UI battler/model portraits (replaces _paintBattlerCanvas). */
        paintBattler(viewport, state) {
            if (!viewport || !viewport._renderer || !state || !state.scene || !state.camera) return false;
            if (this._deviceLost) return false;
            try {
                const renderer = viewport._renderer;
                const canvas = viewport._canvas;
                const prevW = canvas.width, prevH = canvas.height;
                const size = Math.max(16, state.size | 0);
                this.Materials.prepareScene(state.scene);
                renderer.setSize(size, size, false);
                renderer.setClearColor(0x000000, 0);
                renderer.render(state.scene, state.camera);
                const context = state.bitmap && state.bitmap.context;
                if (context) {
                    context.clearRect(0, 0, size, size);
                    context.drawImage(canvas, 0, 0, size, size);
                    if (state.bitmap.baseTexture && state.bitmap.baseTexture.update) {
                        state.bitmap.baseTexture.update();
                    }
                }
                if (prevW > 0 && prevH > 0) renderer.setSize(prevW, prevH, false);
                return true;
            } catch (error) {
                return false;
            }
        }
    };

    //-------------------------------------------------------------------------
    // Viewport WebGPU Methods
    //-------------------------------------------------------------------------

    R.Viewport.prototype.isWebGPU = function() {
        return !!this._webgpu;
    };

    R.Viewport.prototype.attachToPage = function() {
        if (this._canvas) {
            this._canvas.style.display = "";
            this._detached = false;
            if (typeof Graphics !== "undefined" && Graphics._centerElement) {
                Graphics._centerElement(this._canvas);
            }
        }
    };

    R.Viewport.prototype._initializeWebGPU = function() {
        const pre = WGPU._preinit;
        if (!pre || !pre.renderer || !pre.canvas) {
            throw new Error("Reactor3D WebGPU renderer was not pre-initialized");
        }
        this._webgpu = true;
        this._shared = false;
        this._canvas = pre.canvas;
        this._renderer = pre.renderer;
        this._scale = Math.min(1, Math.max(0.25, R.renderScale || 1));
        this._generation = 1;
        this._width = 0;
        this._height = 0;
        this._renderer.setPixelRatio(1);
        this._renderer.setClearColor(0x000000, 0);
        WGPU.configureRenderer(this._renderer);
        this.resize();
    };

    R.WebGPU = WGPU;

    if (typeof module !== "undefined" && module.exports) {
        module.exports = WGPU;
    }
})(typeof globalThis !== "undefined" ? globalThis : this);
