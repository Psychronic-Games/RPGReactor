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
        OOM_SESSION_KEY: "rr_webgpu_oom_fallback",
        OOM_RESUME_KEY: "rr_webgpu_oom_resume",
        _adapterInfo: null,
        _preinit: null,
        _deviceLost: false,
        _lowVram: false,
        _oomCount: 0,
        _oomFallbackTriggered: false,
        _bitmapLruMax: 96,
        _fallbackReason: null,
        _guardsInstalled: false,

        /** Whether we are inside the RPG Reactor Editor (which keeps WebGL2 unless opted in). */
        isEditor() {
            return typeof window !== "undefined" && !!(window.reactor && (window.reactor.projectController || window.reactor.mapEditor3D));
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
            // 1b. Earlier WebGPU out-of-VRAM fallback in this window session (beats automatic Playtest --rr-renderer=webgpu)
            if (!this.isEditor()) {
                try {
                    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem
                        && sessionStorage.getItem(this.OOM_SESSION_KEY) === "1") {
                        this._fallbackReason = "WebGPU ran out of GPU memory earlier this session";
                        return "webgl";
                    }
                } catch (e) { /* storage disabled */ }
            }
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

        /**
         * What stands behind something solid (Reactor3D.Sight), asked on WebGPU: after the view's own pass, a second one
         * with no colour draws each due box against the depth it left, an occlusion query round each. Not inside that
         * pass: three runs its recorded bundles, the walls among them, after everything else in it, so a box asked
         * there never had a wall before it. Answers are read when the card has them, never waited for.
         */
        Sight: {
            _device: null,
            _key: "",
            _free: [],
            failed: false,
            _make(device, format, samples, reversed) {
                this._device = device;
                this._key = format + "|" + samples + "|" + reversed;
                const most = R.Sight.BUDGET, stencil = /stencil/.test(format);
                const module = device.createShaderModule({ label: "rr-sight", code: `
                    @group(0) @binding(0) var<uniform> view : mat4x4f;
                    const corners = array<u32, 36>(0,1,2,2,1,3, 4,6,5,5,6,7, 0,4,1,1,4,5, 2,3,6,6,3,7, 0,2,4,4,2,6, 1,5,3,3,5,7);
                    @vertex fn main(@builtin(vertex_index) i : u32, @location(0) low : vec3f, @location(1) high : vec3f) -> @builtin(position) vec4f {
                        let c = corners[i];
                        return view * vec4f(select(low.x, high.x, (c & 1u) != 0u), select(low.y, high.y, (c & 2u) != 0u), select(low.z, high.z, (c & 4u) != 0u), 1.0);
                    }` });
                this._pipeline = device.createRenderPipeline({
                    label: "rr-sight", layout: "auto",
                    vertex: { module, entryPoint: "main", buffers: [{ arrayStride: 24, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }] }] },
                    primitive: { topology: "triangle-list", cullMode: "none" },
                    depthStencil: { format, depthWriteEnabled: false, depthCompare: reversed ? "greater-equal" : "less-equal" },
                    multisample: { count: samples }
                });
                this._stencil = stencil;
                this._boxes = device.createBuffer({ size: most * 24, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
                this._view = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
                this._bind = device.createBindGroup({ layout: this._pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this._view } }] });
                this._queries = device.createQuerySet({ type: "occlusion", count: most });
                this._resolve = device.createBuffer({ size: most * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
                this._free = [];
                this._data = new Float32Array(most * 6);
                this._matrix = new THREE.Matrix4();
                this._matrixData = new Float32Array(16);
            },
            ask(renderer, renderContext, depthView, due) {
                const S = R.Sight, backend = renderer.backend, device = backend.device, count = due.length;
                if (!count || this.failed || !device || !S.active()) { S.drop(); return; }
                try {
                    const format = backend.utils.getCurrentDepthStencilFormat(renderContext), samples = backend.utils.getSampleCountRenderContext(renderContext) || 1;
                    const reversed = renderer.reversedDepthBuffer === true;
                    if (!format) { S.drop(); return; }
                    if (this._device !== device || this._key !== format + "|" + samples + "|" + reversed) this._make(device, format, samples, reversed);
                    const camera = S._camera, batch = due.slice(), data = this._data;
                    due.length = 0;
                    for (let i = 0; i < count; i++) {
                        const r = batch[i];
                        S.box(r, data, i * 6);
                        r.query = batch;
                    }
                    this._matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
                    this._matrixData.set(this._matrix.elements);
                    device.queue.writeBuffer(this._view, 0, this._matrixData);
                    device.queue.writeBuffer(this._boxes, 0, data, 0, count * 6);
                    const attachment = { view: depthView, depthReadOnly: true };
                    if (this._stencil) attachment.stencilReadOnly = true;
                    const encoder = device.createCommandEncoder({ label: "rr-sight" });
                    const pass = encoder.beginRenderPass({ label: "rr-sight", colorAttachments: [], depthStencilAttachment: attachment, occlusionQuerySet: this._queries });
                    pass.setPipeline(this._pipeline);
                    pass.setBindGroup(0, this._bind);
                    pass.setVertexBuffer(0, this._boxes);
                    for (let i = 0; i < count; i++) { pass.beginOcclusionQuery(i); pass.draw(36, 1, 0, i); pass.endOcclusionQuery(); }
                    pass.end();
                    const back = this._free.pop() || device.createBuffer({ size: R.Sight.BUDGET * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
                    encoder.resolveQuerySet(this._queries, 0, count, this._resolve, 0);
                    encoder.copyBufferToBuffer(this._resolve, 0, back, 0, count * 8);
                    device.queue.submit([encoder.finish()]);
                    S.last.asked = count;
                    back.mapAsync(GPUMapMode.READ, 0, count * 8).then(() => {
                        const seen = new Uint32Array(back.getMappedRange(0, count * 8));
                        for (let i = 0; i < count; i++) if (batch[i].query === batch) { batch[i].query = null; S.answer(batch[i], seen[i * 2] !== 0 || seen[i * 2 + 1] !== 0); }
                        back.unmap();
                        if (this._device === device) this._free.push(back); else back.destroy();
                    }, () => { for (const r of batch) if (r.query === batch) r.query = null; });
                } catch (error) {
                    // Without answers everything in the view's cone is drawn, as it was.
                    this.failed = true;
                    S.drop();
                    console.warn("RPG Reactor: what is behind walls is drawn on this graphics card:", error);
                }
            }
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
                    let angleArg = "";
                    try {
                        const argv = (typeof nw !== "undefined" && nw.App && Array.isArray(nw.App.fullArgv) ? nw.App.fullArgv : [])
                            .concat(typeof nw !== "undefined" && nw.App && nw.App.manifest && typeof nw.App.manifest["chromium-args"] === "string"
                                ? nw.App.manifest["chromium-args"].split(/\s+/) : []);
                        for (const a of argv) {
                            const m = /^--use-angle=(gl|vulkan)$/i.exec(String(a));
                            if (m) { angleArg = m[1].toLowerCase(); break; }
                        }
                    } catch (e) { /* ignore */ }
                    this._fallbackReason = angleArg
                        ? "no WebGPU adapter (--use-angle=" + angleArg + " disables WebGPU on Windows)"
                        : "no WebGPU adapter (e.g. --use-angle=gl/vulkan or unsupported driver)";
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
            // Load pinned Three.js r188 WebGPU + TSL bundle. (Not loaded to anyone else until its renderer runs: `R.isLoaded`.)
            this._starting = true;
            try { return await this.start(); } finally { this._starting = false; }
        },

        async start() {
            const loaded = await this.loadScript(R.WEBGPU_LIB_URL);
            if (!loaded || typeof root.THREE === "undefined" || typeof root.THREE.WebGPURenderer !== "function" || !root.THREE.TSL) {
                try { delete root.THREE; delete root.THREE_TSL; } catch (e) { root.THREE = undefined; }
                return this.loadWebGLFallback("three_webgpu.js unavailable");
            }
            // Pre-create and async-initialize the WebGPURenderer now while still async
            // so Viewport construction and MapScene building remain 100% synchronous!
            try {
                this._preinit = await this.makeRenderer();
                this._deviceLost = false;
                R._activeBackend = "webgpu";
                this.installGuards();
                // Pre-compile shadow-depth pipelines off-thread during Title-Screen idle so New Game / Continue
                // never waits ~730 ms for cold DXC shadow pipeline compilation on the first 3D map!
                if (!this.isEditor() && this._preinit && this._preinit.renderer) {
                    const preRen = this._preinit.renderer;
                    setTimeout(() => {
                        if (this._preinit && this._preinit.renderer === preRen && !this._deviceLost
                            && this.Warmup && typeof this.Warmup.prewarmShadows === "function") {
                            try {
                                if (this.SceneNodes && !this.SceneNodes._ready) this.SceneNodes.init();
                                this.Warmup.prewarmShadows(preRen);
                            } catch (_) {}
                        }
                    }, 80);
                }
                const label = [this._adapterInfo.vendor, this._adapterInfo.architecture, this._adapterInfo.description]
                    .filter(Boolean).join(" ") || "hardware GPU";
                console.info("RPG Reactor 3D backend: WebGPU (" + label + ", " + this._adapterInfo.preferredFormat + ")");
                return true;
            } catch (error) {
                try { delete root.THREE; delete root.THREE_TSL; } catch (e) { root.THREE = undefined; }
                return this.loadWebGLFallback("WebGPURenderer init failed: " + (error && error.message ? error.message : error));
            }
        },

        /** A canvas on the page and a WebGPU renderer ready to draw into it: { canvas, renderer, device }. Throws, leaving nothing behind. */
        async makeRenderer() {
            let canvas = null, renderer = null;
            try {
                canvas = document.createElement("canvas");
                canvas.id = "reactor3dCanvas";
                canvas.width = (typeof Graphics !== "undefined" && Graphics.width) || 1280;
                canvas.height = (typeof Graphics !== "undefined" && Graphics.height) || 720;
                canvas._rrLogicalWidth = canvas.width;
                canvas._rrLogicalHeight = canvas.height;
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
                    stencil: true,
                    ...(isWin ? {} : { powerPreference: "high-performance" })
                });
                await renderer.init();
                if (!(renderer.backend && renderer.backend.isWebGPUBackend)) {
                    throw new Error("Three WebGPURenderer fell back to internal WebGL backend");
                }
                const device = renderer.backend.device || null;
                this.watchDevice(renderer, device, () => this.recover());
                return { canvas, renderer, device };
            } catch (error) {
                this.retire(renderer);
                try { if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas); } catch (e) { /* ignore */ }
                throw error;
            }
        },

        //---------------------------------------------------------------------
        // Device Loss (a driver reset or update, a crashed GPU process, sometimes sleep)
        //
        // A lost WebGPU device never comes back, unlike a WebGL context: everything on the card is made again on a new
        // one. three keeps what it sent by renderer, so a new renderer sends the same scene again by itself. What it
        // cannot send is what was let go of once uploaded (`resetDevice`, and the handlers a restored WebGL context
        // has) and what was drawn once and kept (shadow maps, the reflection cube).
        //---------------------------------------------------------------------
        /** Waits before each try at a new device (ms), the last repeated: a driver being replaced is away for seconds. */
        RECOVER_WAITS: [0, 250, 500, 1000, 2000, 5000],
        /** Devices lost this often within LOSS_WINDOW_MS are waited for at the longest wait: something on the map may be what kills them. */
        LOSS_MANY: 3,
        LOSS_WINDOW_MS: 60000,
        _losses: [],
        _recovering: null,
        _lostAgain: false,
        _starting: false,
        /** Pictures of models asked for while there was no device, drawn on the next one (`paintBattler`). */
        _owedPaints: new Set(),
        /** Devices replaced this session. */
        _recoveries: 0,

        /** Tell of `renderer`'s device going, unless it is let go of on purpose (`retire`). */
        watchDevice(renderer, device, lost) {
            if (!device) return;
            const self = this;
            let handled = false;
            const isOomError = (err, msg) => {
                const name = err && err.constructor ? err.constructor.name : "";
                return name === "GPUOutOfMemoryError"
                    || /VK_ERROR_OUT_OF_DEVICE_MEMORY|out of(?: device)? memory|GPUOutOfMemoryError/i.test(String(msg || (err && err.message) || ""));
            };
            const triggerLoss = (isOom, msg) => {
                if (renderer.__rrRetired || handled) return;
                handled = true;
                self._deviceLost = true;
                if (isOom) {
                    renderer.__rrOom = true;
                    self._oomCount = (self._oomCount | 0) + 1;
                    // Push straight to the longest recovery backoff so we do not spin-loop Vulkan allocations while VRAM is full.
                    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
                    for (let i = 0; i <= self.LOSS_MANY; i++) self._losses.push(now);
                    self._losses = self._losses.slice(-10);
                    if (!self._lowVram) {
                        self.enterLowVramMode();
                        console.warn(
                            "RPG Reactor WebGPU out of GPU memory (" + (msg || "VK_ERROR_OUT_OF_DEVICE_MEMORY")
                            + "). Shedding optional VRAM caches (Low-VRAM mode) and retrying WebGPU once."
                        );
                        lost();
                    } else if (!self.isEditor()) {
                        self.fallbackToWebGLOnOom(msg);
                    } else {
                        console.warn(
                            "RPG Reactor WebGPU still out of GPU memory in Low-VRAM mode (" + (msg || "VK_ERROR_OUT_OF_DEVICE_MEMORY")
                            + "). Handing off to Editor WebGL2 fallback."
                        );
                        lost();
                    }
                    return;
                } else {
                    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
                    const recent = self._losses.filter(at => now - at < self.LOSS_WINDOW_MS).length;
                    if (recent >= 1 && !self._lowVram) {
                        self.enterLowVramMode();
                        console.warn("RPG Reactor WebGPU device lost repeatedly (" + msg + "). Entering Low-VRAM mode for recovery.");
                    } else {
                        console.warn("RPG Reactor WebGPU device lost:", msg);
                    }
                }
                lost();
            };

            // Guard device.popErrorScope() and GPUShaderModule.getCompilationInfo() against unhandled
            // `OperationError: Instance dropped ...` rejections from Three.js r188 async pipeline/shader
            // scopes when Dawn drops the GPU process under OOM or reset.
            if (typeof device.popErrorScope === "function" && !device.__rrPopGuarded) {
                device.__rrPopGuarded = true;
                const origPop = device.popErrorScope.bind(device);
                device.popErrorScope = function() {
                    try {
                        const p = origPop();
                        return p && typeof p.catch === "function"
                            ? p.catch(err => {
                                const msg = String(err && err.message || err || "");
                                if (self._deviceLost || renderer.__rrRetired || renderer.__rrOom
                                    || /Instance dropped|valid external Instance|popErrorScope|device.*lost|destroyed/i.test(msg)) {
                                    return null;
                                }
                                throw err;
                            })
                            : p;
                    } catch (_) {
                        return Promise.resolve(null);
                    }
                };
            }
            if (typeof device.createShaderModule === "function" && !device.__rrShaderGuarded) {
                device.__rrShaderGuarded = true;
                const origCreateShaderModule = device.createShaderModule.bind(device);
                device.createShaderModule = function(desc) {
                    const mod = origCreateShaderModule(desc);
                    if (mod && typeof mod.getCompilationInfo === "function" && !mod.__rrCompGuarded) {
                        mod.__rrCompGuarded = true;
                        const origInfo = mod.getCompilationInfo.bind(mod);
                        mod.getCompilationInfo = function() {
                            try {
                                const p = origInfo();
                                return p && typeof p.catch === "function"
                                    ? p.catch(err => {
                                        const msg = String(err && err.message || err || "");
                                        if (self._deviceLost || renderer.__rrRetired || renderer.__rrOom
                                            || /Instance dropped|valid external Instance|getCompilationInfo|device.*lost|destroyed/i.test(msg)) {
                                            return { messages: [] };
                                        }
                                        throw err;
                                    })
                                    : p;
                            } catch (_) {
                                return Promise.resolve({ messages: [] });
                            }
                        };
                    }
                    return mod;
                };
            }

            // Intercept GPUOutOfMemoryError and suppress cascading [Invalid Buffer]/[Invalid Texture] floods
            // from a poisoned OOM device before Dawn finally drops it.
            if (typeof device.addEventListener === "function" && !device.__rrErrGuarded) {
                device.__rrErrGuarded = true;
                device.addEventListener("uncapturederror", event => {
                    const err = event && event.error;
                    const msg = err && err.message ? err.message : "";
                    if (renderer.__rrOom || renderer.__rrRetired) {
                        if (event && typeof event.preventDefault === "function") event.preventDefault();
                        return;
                    }
                    if (isOomError(err, msg)) {
                        if (event && typeof event.preventDefault === "function") event.preventDefault();
                        triggerLoss(true, msg);
                    }
                });
            }
            if (renderer && typeof renderer.onError === "function" && !renderer.__rrOnErrorWrapped) {
                renderer.__rrOnErrorWrapped = true;
                const origOnError = renderer.onError.bind(renderer);
                renderer.onError = function(info) {
                    const msg = info && info.message ? info.message : "";
                    const err = info && info.originalEvent && info.originalEvent.error;
                    if (renderer.__rrOom || renderer.__rrRetired) {
                        const ev = info && info.originalEvent;
                        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                        return;
                    }
                    if ((info && info.type === "GPUOutOfMemoryError") || isOomError(err, msg)) {
                        const ev = info && info.originalEvent;
                        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                        triggerLoss(true, msg);
                        return;
                    }
                    return origOnError(info);
                };
            }

            if (device.lost && typeof device.lost.then === "function") {
                device.lost.then(info => {
                    const msg = info && info.message ? info.message : info;
                    triggerLoss(isOomError(null, msg), msg);
                });
            }
        },

        /** A renderer done with: its device ending is no loss. */
        retire(renderer) {
            if (!renderer) return;
            renderer.__rrRetired = true;
            try { if (renderer.dispose) renderer.dispose(); } catch (e) { /* its device is gone already */ }
        },

        /** The wait before try number `attempt` (from 0) at a new device, by the losses noted at `now`. */
        recoverWait(attempt, now) {
            const waits = this.RECOVER_WAITS, last = waits.length - 1;
            const often = this._losses.filter(at => now - at < this.LOSS_WINDOW_MS).length > this.LOSS_MANY;
            return waits[often ? last : Math.min(attempt, last)];
        },

        /** Try for a hardware adapter until there is one and `make(attempt)` gives something; null when `wanted` says stop. */
        async nextDevice(make, wanted) {
            this._losses = this._losses.concat(performance.now()).slice(-10);
            for (let attempt = 0; wanted(); attempt++) {
                const wait = this.recoverWait(attempt, performance.now());
                if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
                if (!wanted()) break;
                if (!await this.probeAdapter()) continue;
                try {
                    const made = await make(attempt);
                    if (made) return made;
                } catch (error) {
                    console.warn("RPG Reactor WebGPU: no new device yet:", error && error.message ? error.message : error);
                }
            }
            return null;
        },

        /** Release decoded ImageBitmap cache and optional WebGPU render targets back to the GPU driver. */
        flushTransientVram() {
            const lru = this._bitmapLru;
            if (Array.isArray(lru) && lru.length) {
                for (let i = 0; i < lru.length; i++) {
                    const img = lru[i];
                    if (img && img.__rrBitmap) {
                        try { img.__rrBitmap.close(); } catch (_) {}
                        img.__rrBitmap = null;
                    }
                }
                lru.length = 0;
            }
            const sn = this.SceneNodes;
            const env = this.EnvProbe;
            if (env) {
                try { if (env._renderTarget && env._renderTarget.dispose) env._renderTarget.dispose(); } catch (_) {}
                try { if (env._sampleTarget && env._sampleTarget.dispose) env._sampleTarget.dispose(); } catch (_) {}
                env._renderTarget = null;
                env._sampleTarget = null;
                env._lastScene = null;
                env._capturedCount = 0;
                if (sn && sn.envProbeActive) sn.envProbeActive.value = 0.0;
            }
            const pm = this.PlanarMirror;
            if (pm) {
                pm.release();
            }
            const sh = this.Shadows;
            if (sh) {
                try { if (sh._target && sh._target.dispose) sh._target.dispose(); } catch (_) {}
                try { if (sh._dynTarget && sh._dynTarget.dispose) sh._dynTarget.dispose(); } catch (_) {}
                try { if (sh._spotTarget && sh._spotTarget.dispose) sh._spotTarget.dispose(); } catch (_) {}
                sh._target = null;
                sh._dynTarget = null;
                sh._spotTarget = null;
                sh._lastScene = sh._spotLastScene = null;
                sh._spotLastSig = "";
                sh._lastShadowLogicFrame = -1;
                sh._staticX = sh._staticY = sh._staticZ = 1e9;
                sh._lastDynOk = false;
            }
        },

        /** Tier 1 OOM defense: shed optional WebGPU VRAM caches, shrink shadow maps, and disable probe/mirror RTs. */
        enterLowVramMode() {
            this._lowVram = true;
            this._bitmapLruMax = 16;
            this.flushTransientVram();
            const sh = this.Shadows;
            if (sh) {
                sh._size = Math.min(sh._size || 1024, 512);
                sh._dynSize = Math.min(sh._dynSize || 640, 512);
                sh._spotSize = Math.min(sh._spotSize || 1024, 512);
                sh._spotTile = Math.min(sh._spotTile || 512, 256);
            }
            if (this.EnvProbe) this.EnvProbe._enabled = false;
            if (this.PlanarMirror) this.PlanarMirror._enabled = false;
        },

        /** Build a same-session reload URL with r3d=webgl preserved alongside existing query flags (?test, ?btest, etc.). */
        buildWebGLFallbackUrl(href) {
            const raw = String(href || "");
            if (!raw || /^about:/i.test(raw)) return "";
            try {
                const u = new URL(raw);
                u.searchParams.set("r3d", "webgl");
                u.searchParams.delete("webgpu");
                return u.toString();
            } catch (_) {
                const hashIdx = raw.indexOf("#");
                const beforeHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
                const hash = hashIdx >= 0 ? raw.slice(hashIdx) : "";
                const qIdx = beforeHash.indexOf("?");
                const base = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash;
                const params = qIdx >= 0
                    ? beforeHash.slice(qIdx + 1).split("&").filter(p => p && !/^(r3d|webgpu)=/i.test(p))
                    : [];
                params.push("r3d=webgl");
                return base + "?" + params.join("&") + hash;
            }
        },

        /**
         * Snapshot the active in-game state into ephemeral sessionStorage (no save files touched,
         * no saveCount increment) so a Tier 2 WebGPU -> WebGL2 fallback resumes right on the
         * player's current map and tile instead of dropping back to the Title Screen.
         */
        captureResumeState() {
            try {
                if (typeof sessionStorage === "undefined" || !sessionStorage.setItem) return false;
                if (typeof DataManager === "undefined" || typeof JsonEx === "undefined") return false;
                if (typeof $gameMap === "undefined" || !$gameMap || !($gameMap.mapId && $gameMap.mapId() > 0)) return false;
                if (typeof $gameSystem === "undefined" || !$gameSystem) return false;
                if (typeof $gameParty === "undefined" || !$gameParty || ($gameParty.isAllDead && $gameParty.isAllDead())) return false;
                if (typeof SceneManager !== "undefined" && SceneManager && SceneManager._scene) {
                    const sc = SceneManager._scene;
                    if ((typeof Scene_Title !== "undefined" && sc instanceof Scene_Title)
                        || (typeof Scene_Boot !== "undefined" && sc instanceof Scene_Boot)) {
                        return false;
                    }
                }
                const count = $gameSystem._saveCount;
                if (typeof $gameSystem.onBeforeSave === "function") $gameSystem.onBeforeSave();
                $gameSystem._saveCount = count;
                const contents = DataManager.makeSaveContents();
                if (typeof DataManager.leaveOutEventCopies === "function") DataManager.leaveOutEventCopies(contents);
                const json = JsonEx.stringify(contents);
                const packed = typeof LZString !== "undefined" && LZString && typeof LZString.compressToUTF16 === "function"
                    ? "lz:" + LZString.compressToUTF16(json)
                    : "raw:" + json;
                sessionStorage.setItem(this.OOM_RESUME_KEY, packed);
                return true;
            } catch (error) {
                console.warn("RPG Reactor WebGPU: could not snapshot active game state for seamless WebGL2 resume:", error);
                return false;
            }
        },

        /**
         * One-shot resume invoked from Scene_Boot after a Tier 2 WebGPU -> WebGL2 OOM switch:
         * restores the exact map, player position, party, switches, and BGM, skipping the Title Screen.
         */
        tryResumeFromOomFallback() {
            let packed = "";
            try {
                if (typeof sessionStorage === "undefined" || !sessionStorage.getItem) return false;
                packed = sessionStorage.getItem(this.OOM_RESUME_KEY) || "";
                if (!packed) return false;
                sessionStorage.removeItem(this.OOM_RESUME_KEY);
            } catch (_) {
                return false;
            }
            try {
                if (typeof DataManager === "undefined" || typeof JsonEx === "undefined" || typeof SceneManager === "undefined") return false;
                const json = packed.startsWith("lz:") && typeof LZString !== "undefined" && LZString && typeof LZString.decompressFromUTF16 === "function"
                    ? LZString.decompressFromUTF16(packed.slice(3))
                    : (packed.startsWith("raw:") ? packed.slice(4) : packed);
                if (!json) return false;
                const contents = JsonEx.parse(json);
                DataManager.createGameObjects();
                DataManager.extractSaveContents(contents);
                if (typeof DataManager.correctDataErrors === "function") DataManager.correctDataErrors();
                if (typeof Scene_Load !== "undefined" && Scene_Load.prototype && typeof Scene_Load.prototype.reloadMapIfUpdated === "function") {
                    Scene_Load.prototype.reloadMapIfUpdated.call({});
                }
                if (typeof $gameSystem !== "undefined" && $gameSystem && typeof $gameSystem.onAfterLoad === "function") {
                    $gameSystem.onAfterLoad();
                }
                if (typeof R !== "undefined" && R.ShaderPrewarm && typeof R.ShaderPrewarm.begin === "function") {
                    R.ShaderPrewarm.begin();
                }
                SceneManager.goto(Scene_Map);
                console.info("RPG Reactor: resumed active map seamlessly in WebGL2 after WebGPU out-of-VRAM fallback.");
                return true;
            } catch (error) {
                console.warn("RPG Reactor: could not resume active game state after WebGL2 fallback:", error);
                return false;
            }
        },

        /** Tier 2 OOM defense (Game Runtime): switch cleanly to WebGL2 for the rest of this session when VRAM stays full. */
        fallbackToWebGLOnOom(reason) {
            if (this._oomFallbackTriggered) return false;
            this._oomFallbackTriggered = true;
            const msg = String(reason || "VK_ERROR_OUT_OF_DEVICE_MEMORY");
            this._fallbackReason = "WebGPU out of GPU memory (" + msg + ")";
            try {
                if (typeof sessionStorage !== "undefined" && sessionStorage.setItem) {
                    sessionStorage.setItem(this.OOM_SESSION_KEY, "1");
                }
            } catch (_) {}
            const captured = this.captureResumeState();
            console.warn(
                "RPG Reactor WebGPU: still out of GPU memory in Low-VRAM mode (" + msg
                + ") — automatically switching to WebGL2" + (captured ? " and resuming your current map." : " for this session.")
            );
            try {
                if (typeof StorageManager !== "undefined" && StorageManager && typeof StorageManager.closeSaves === "function") {
                    StorageManager.closeSaves();
                }
            } catch (_) {}
            const nextUrl = typeof location !== "undefined" && location && location.href
                ? this.buildWebGLFallbackUrl(location.href) : "";
            if (nextUrl && typeof location.replace === "function") {
                try { location.replace(nextUrl); } catch (_) {}
            } else if (typeof location !== "undefined" && location && typeof location.reload === "function" && location.href && !/^about:/i.test(location.href)) {
                try { location.reload(); } catch (_) {}
            }
            return true;
        },

        /** The game's device was lost: a new one, and the view goes on with it. The game itself never stops for this. */
        recover() {
            // (The new device went as well, before it was in place.)
            if (this._recovering) { this._lostAgain = true; return this._recovering; }
            const run = async () => {
                this._lostAgain = false;
                let oomAttempts = 0;
                const made = await this.nextDevice(async () => {
                    try {
                        return await this.makeRenderer();
                    } catch (err) {
                        if (this._lowVram && !this.isEditor()) {
                            oomAttempts++;
                            const msg = String(err && err.message || err || "");
                            if (oomAttempts >= 2 || /VK_ERROR_OUT_OF_DEVICE_MEMORY|out of(?: device)? memory/i.test(msg)) {
                                this.fallbackToWebGLOnOom(msg);
                                return null;
                            }
                        }
                        throw err;
                    }
                }, () => this._deviceLost && !this._oomFallbackTriggered);
                if (made) this.adopt(made);
            };
            return (this._recovering = run()
                .catch(error => console.error("RPG Reactor WebGPU: the 3D view could not be brought back:", error))
                .then(() => {
                    this._recovering = null;
                    if (this._lostAgain && !this._oomFallbackTriggered) return this.recover();
                }));
        },

        /** Put a new renderer where the lost one was. */
        adopt(made) {
            const old = this._preinit, viewport = R._viewport;
            this._preinit = made;
            this._deviceLost = this._lostAgain;
            made.renderer.__rrRecovered = true;
            if (viewport && viewport._webgpu) {
                const from = viewport._canvas;
                if (from) {
                    made.canvas.style.cssText = from.style.cssText;
                    if (from.parentNode) from.parentNode.replaceChild(made.canvas, from);
                }
                this.resetDevice();
                viewport._useWebGPU(made);
            } else if (old && old.canvas && old.canvas.parentNode) {
                old.canvas.parentNode.removeChild(old.canvas);
            }
            if (old) this.retire(old.renderer);
            if (this._lowVram && made.renderer && typeof made.renderer.setPixelRatio === "function") {
                made.renderer.setPixelRatio(1);
            }
            this._recoveries++;
            for (const handler of R.contextRestoredHandlers || []) {
                try { handler(); } catch (error) { console.error("Reactor3D: device restore handler failed:", error); }
            }
            const owed = Array.from(this._owedPaints);
            this._owedPaints.clear();
            if (viewport && viewport._webgpu) for (const state of owed) this.paintBattler(viewport, state);
            // The stop is no measure of the machine: Auto quality looks again after a rest.
            if (R.Quality && typeof R.Quality.rest === "function") R.Quality.rest();
            console.info("RPG Reactor 3D backend: WebGPU is back on a new device");
        },

        /** What was drawn or compiled on the old device and kept is owed again; pictures let go of once sent are packed again. */
        resetDevice() {
            this._lastPrepFrame = -1;
            this._lastPrepScene = null;
            if (this.SceneNodes) this.SceneNodes._lastSyncFrame = -1;
            const shadows = this.Shadows;
            if (shadows) {
                shadows._lastScene = shadows._spotLastScene = null;
                shadows._spotLastSig = "";
                shadows._lastShadowLogicFrame = -1;
                shadows._staticX = shadows._staticY = shadows._staticZ = 1e9;
                shadows._lastDynOk = false;
            }
            if (this.EnvProbe) { this.EnvProbe._lastScene = null; this.EnvProbe._capturedCount = 0; }
            const warm = this.Warmup;
            if (warm) {
                // Compiles in flight never finish: whatever waits for one is let through and compiled as it is drawn.
                for (const waiting of warm._waitingByPipe.values()) for (const object of waiting) object.__rrWaitPipe = null;
                warm._waitingByPipe.clear();
                warm._compilingPipes.clear();
                warm._inFlight = 0;
                warm._shadowPreWarmed = warm._silPreWarmed = warm._rtPreWarmed = false;
            }
            const batches = R.DrawBatches;
            if (batches && batches._scenes) for (const mapScene of batches._scenes) {
                const layered = mapScene._layeredPieces;
                if (layered) { layered.albedoCount = 0; layered.detailDirty = true; }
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
            if (R.Sight) R.Sight.gpu = true;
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
        /** When a viewport last drew its world on WebGPU, by performance.now() (Graphics.GpuPace.wgpuDevice). */
        _drawnAt: -Infinity,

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
                this.Stage.leave(pixi, viewport);
            }
            const targetSs = (owner && owner._blackScreen) ? owner
                : (typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene._spriteset);
            if (targetSs && targetSs._blackScreen) targetSs._blackScreen.visible = !active;
            if (viewport && viewport._canvas) {
                viewport._canvas.style.display = active ? "" : "none";
                viewport._detached = !active;
                if (active && typeof Graphics !== "undefined" && Graphics._centerElement) {
                    if (Graphics.width > 0 && Graphics.height > 0) {
                        viewport._canvas._rrLogicalWidth = Graphics.width;
                        viewport._canvas._rrLogicalHeight = Graphics.height;
                    }
                    R.centerCanvas(viewport._canvas);
                }
            }
        },

        /** Lightweight per-frame assertion keeping direct WebGPU compositing alive across transitions. */
        ensureDirectComposite(viewport, owner) {
            if (owner) this._directOwner = owner;
            const app = typeof Graphics !== "undefined" ? Graphics._app : null;
            const pixi = app && app.renderer;
            // (A fade or a flash lies over the world as the clear colour: a room drawn after it was laid leaves it there.)
            if (pixi && pixi.background && pixi.background.alpha !== this.Stage._at) pixi.background.alpha = this.Stage._at;
            if (owner && owner._blackScreen && owner._blackScreen.visible) owner._blackScreen.visible = false;
            if (viewport && viewport._canvas && viewport._canvas.style.display === "none") {
                viewport._canvas.style.display = "";
                viewport._detached = false;
                if (typeof Graphics !== "undefined" && Graphics._centerElement) {
                    if (Graphics.width > 0 && Graphics.height > 0) {
                        viewport._canvas._rrLogicalWidth = Graphics.width;
                        viewport._canvas._rrLogicalHeight = Graphics.height;
                    }
                    R.centerCanvas(viewport._canvas);
                }
            }
        },

        //---------------------------------------------------------------------
        // The screen's effects on a world drawn behind the stage
        //
        // Composited directly, the world is a canvas of its own under PIXI's transparent one, and nothing PIXI does to
        // its stage reaches it: no fade, no flash, no shake, no filter, and a layer that adds its light to the picture
        // covers the world instead, for there is nothing under it to add to. Before each composite:
        //   fades and flashes   PIXI's clear colour lays the same colour over the world (nothing extra is drawn)
        //   a shake, a zoom     the world's canvas moves and scales as its picture in the stage would
        //   everything else     (Add, Multiply and Screen, filters on the screen, a hue) the world goes into the stage as
        //                       a picture for as long as it is needed, as on a map with a Screen Filter
        // The screen's tone is in the world's own shaders (SceneNodes.tone).
        //---------------------------------------------------------------------
        Stage: {
            /** Composites the world stays in the stage after the last one that needed it there. */
            HOLD: 90,
            /** Blend modes that need the picture under them: over a transparent canvas they cover the world, or do nothing. */
            READS_BACKDROP: new Set(["add", "add-npm", "multiply", "screen", "screen-npm", "min", "max"]),
            _composites: 0, _neededAt: -Infinity, _blended: false, _mark: "", _watched: null, _at: 0,
            _grade: { keep: 1, r: 0, g: 0, b: 0, lost: false },

            /** What the filters over the world make of it: `keep` of its light plus a colour, or `lost` where they do more than that. */
            grade(scene, spriteset, out = this._grade) {
                out.keep = 1; out.r = out.g = out.b = 0; out.lost = false;
                const base = spriteset._baseSprite;
                if (spriteset._tilemap) this._through(spriteset._tilemap.filters, out, null);
                if (base) this._through(base.filters, out, spriteset._baseColorFilter);
                this._through(spriteset.filters, out, null);
                this._through(scene.filters, out, null);
                return out;
            },
            _through(filters, out, toned) {
                if (!filters) return;
                for (let i = 0; i < filters.length; i++) {
                    const filter = filters[i];
                    if (!filter) continue;
                    const m = filter.matrix, color = typeof root.ColorFilter === "function" && filter instanceof root.ColorFilter && !!m && m.length === 20;
                    // (A colour filter that rests while it is neutral answers `enabled` only during a render.)
                    if ((color && filter._neutralSceneOwner ? filter._neutralRequestedEnabled : filter.enabled) === false) continue;
                    if (!color) { out.lost = true; continue; }
                    if (filter === toned) {
                        // The tone is the shaders'; a hue, a flash or a darkness given to the same filter is not.
                        const blend = filter._blendColor;
                        if (filter._hue || filter._rrLegacyTone || filter._hitFlashMatrix || (blend && blend[3] > 0) || (filter._brightness != null && filter._brightness !== 255)) out.lost = true;
                        continue;
                    }
                    const k = m[0];
                    if (m[6] !== k || m[12] !== k || m[1] || m[2] || m[3] || m[5] || m[7] || m[8] || m[10] || m[11] || m[13] || k < 0 || k > 1) { out.lost = true; continue; }
                    out.keep *= k;
                    out.r = out.r * k + m[4]; out.g = out.g * k + m[9]; out.b = out.b * k + m[14];
                }
            },

            /** Whether the next composite would lay the same colour over the world as the last one drawn. */
            still() {
                const scene = root.SceneManager && root.SceneManager._scene, spriteset = scene && scene._spriteset;
                return !spriteset || this._markOf(this.grade(scene, spriteset)) === this._mark;
            },
            _markOf(grade) { return grade.lost ? "lost" : grade.keep + "," + grade.r + "," + grade.g + "," + grade.b; },

            /** Before a composite (Graphics._reactorBeforeRender). */
            beforeComposite() {
                const scene = root.SceneManager && root.SceneManager._scene, spriteset = scene && scene._spriteset;
                const pixi = typeof Graphics !== "undefined" && Graphics._app && Graphics._app.renderer;
                if (!spriteset || !pixi) return;
                const live = spriteset._reactor3d, pass = spriteset._reactor3dBelow, room = spriteset._reactorRoom;
                const map = live && pass && live.viewport && live.viewport._webgpu ? live.viewport : null;
                const guest = !map && room && !room.disposed && room.view && room.view._webgpu ? room.view : null;
                if (!map && !guest) return;
                this._watch(pixi);
                const grade = this.grade(scene, spriteset), blended = this._blended;
                this._blended = false;
                this._composites++;
                if (grade.lost || blended) this._neededAt = this._composites;
                const inside = this._composites - this._neededAt < this.HOLD;
                if (map) {
                    if (inside !== !!spriteset._rrWorldInStage) {
                        spriteset._rrWorldInStage = inside;
                        if (inside === !!pass.directWebGPU) {
                            spriteset.createReactor3DSprite(map, live.scene);
                            if (inside) spriteset.drawReactor3D(live);
                        }
                    }
                } else if (inside !== !!guest._guestInStage) {
                    guest.setGuestInStage(inside);
                }
                if (Graphics._compositing) this._mark = this._markOf(grade);
                if (!WGPU._directOwner) return;
                this._lay(pixi, 1 - grade.keep, grade.r, grade.g, grade.b);
                this._shift(map || guest, map ? spriteset._reactor3dBelow && spriteset._reactor3dBelow.sprite : spriteset._reactorRoomSprite);
            },

            /** The clear colour: a premultiplied one, as the canvas holds its pixels. */
            _lay(pixi, alpha, r, g, b) {
                const ground = pixi.background, one = v => Math.max(0, Math.min(1, v)), at = this._at = one(alpha), key = r + "," + g + "," + b;
                if (this._laid !== key) {
                    this._laid = key;
                    ground.color.setValue([one(r), one(g), one(b)]);
                    ground.alpha = at;
                } else if (ground.alpha !== at) ground.alpha = at;
            },

            /**
             * The world's canvas as the stage holds its picture: moved by a shake, scaled by a screen zoom, turned by a
             * plugin's camera. `stand` is the display object the picture would be in. Nothing shows past the game's own edges.
             */
            _shift(viewport, stand) {
                const canvas = viewport && viewport._canvas;
                if (!canvas || !stand || stand.destroyed || typeof stand.getGlobalTransform !== "function") return;
                const m = this._at2D || (this._at2D = new PIXI.Matrix());
                stand.getGlobalTransform(m.identity(), false);
                const still = Math.abs(m.a - 1) < 1e-4 && Math.abs(m.d - 1) < 1e-4 && Math.abs(m.b) < 1e-4 && Math.abs(m.c) < 1e-4 && Math.abs(m.tx) < 0.01 && Math.abs(m.ty) < 0.01;
                const scale = Graphics._realScale || 1, moved = still ? "" : "matrix(" + [m.a, m.b, m.c, m.d, m.tx * scale, m.ty * scale].map(v => +v.toFixed(4)).join(", ") + ")";
                const key = moved && scale + moved;
                if ((canvas._rrShift || "") === key) return;
                let clip = "";
                if (moved && Math.abs(m.a * m.d - m.b * m.c) > 1e-6) {
                    const point = this._corner || (this._corner = new PIXI.Point()), w = Graphics.width, h = Graphics.height;
                    clip = "polygon(" + [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => {
                        point.set(x, y);
                        m.applyInverse(point, point);
                        return (point.x * scale).toFixed(2) + "px " + (point.y * scale).toFixed(2) + "px";
                    }).join(", ") + ")";
                }
                canvas.style.transformOrigin = moved ? "0 0" : "";
                canvas.style.transform = moved;
                canvas.style.clipPath = clip;
                canvas._rrShift = key;
            },

            /** Direct compositing begins or ends: nothing laid over the world, the canvas in its place. */
            leave(pixi, viewport) {
                if (this._laid !== undefined && this._laid !== "0,0,0") {
                    const alpha = pixi.background.alpha;
                    pixi.background.color.setValue([0, 0, 0]);
                    pixi.background.alpha = alpha;
                }
                this._laid = "0,0,0";
                this._at = 0;
                this._mark = "";
                const canvas = viewport && viewport._canvas;
                if (canvas && canvas._rrShift) {
                    canvas.style.transform = canvas.style.transformOrigin = canvas.style.clipPath = "";
                    canvas._rrShift = "";
                }
            },

            /** Note the blend modes a composite draws with, as PIXI sets them. */
            _watch(pixi) {
                const state = pixi.state;
                if (!state || state === this._watched || typeof state.setBlendMode !== "function") return;
                this._watched = state;
                const base = state.setBlendMode, stage = this;
                state.setBlendMode = function(mode) {
                    if (Graphics._compositing && stage.READS_BACKDROP.has(mode)) stage._blended = true;
                    return base.apply(this, arguments);
                };
            }
        },

        //---------------------------------------------------------------------
        // Shared Live Scene TSL Uniforms & Light Data
        //---------------------------------------------------------------------
        SceneNodes: {
            _ready: false,
            /** Reactor3D.cutawayUniforms, as the engine left them for this frame; null cuts nothing. */
            _updateCutaway(cut) {
                const radius = cut && cut.rrCutRadius ? Number(cut.rrCutRadius.value) || 0 : 0;
                this.cutRadius.value = radius;
                this.cutBattle.value = cut && cut.rrCutBattle ? Number(cut.rrCutBattle.value) || 0 : 0;
                if (radius > 0) {
                    this.cutEye.value.fromArray(cut.rrCutEye.value);
                    this.cutFocus.value.fromArray(cut.rrCutFocus.value);
                    this.ghostWidth.value = Number(cut.rrGhostWidth.value) || 0;
                    const count = this.cutFocusCount.value = Math.min(R.CUTAWAY_FOCI, cut.rrCutFocusCount.value | 0), from = cut.rrCutFoci.value;
                    for (let i = 0; i < count; i++) this.cutParts.array[i].set(from[i * 3], from[i * 3 + 1], from[i * 3 + 2], 0);
                }
                const open = this.openCount.value = cut && cut.rrOpenCount ? Math.min(R.CUTAWAY_OPENINGS, cut.rrOpenCount.value | 0) : 0;
                if (open > 0) {
                    this.openFeet.value = cut.rrOpenFeet.value | 0;
                    this.openLow.value = cut.rrOpenLow.value;
                    this.openAll.value.fromArray(cut.rrOpenAll.value);
                    const box = cut.rrOpenBox.value, top = cut.rrOpenTop.value;
                    for (let i = 0; i < open; i++) {
                        this.cutParts.array[R.CUTAWAY_FOCI + i].fromArray(box, i * 4);
                        this.cutParts.array[R.CUTAWAY_FOCI + R.CUTAWAY_OPENINGS + (i >> 2)].setComponent(i & 3, top[i]);
                    }
                }
            },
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
                this.keyAt = gUni(new T.Vector4(0.3, 0.9, 0.3, 0));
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
                // Keep all 4 rows (16 local lights/cell) on every GPU tier: the bounded 4x4 TSL loop
                // compiles fast in DXC with zero register spill and exits immediately on sentinel 255.
                this.GRID_ROWS = 4;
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
                this.cutGround = gUni(new T.Vector4(0, 0, 0, 0));
                const cgDummy = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
                cgDummy.minFilter = T.LinearFilter;
                cgDummy.magFilter = T.LinearFilter;
                cgDummy.generateMipmaps = false;
                cgDummy.needsUpdate = true;
                cgDummy.userData = { shared: true, rrSingleton: true };
                cgDummy.dispose = function() {};
                this._cutGroundTex = cgDummy;
                this.cutGroundTex = TSL.texture(cgDummy);
                // What stands between the eye and the party, and what a Tactical battle has opened (Reactor3D.cutawayUniforms)
                // One array for the lot, as a stage has twelve uniform buffers and each array takes one: who must not be
                // hidden (CUTAWAY_FOCI), the openings' boxes, then their heights four to a value (CUTAWAY_OPENINGS).
                const cutParts = [];
                for (let i = R.CUTAWAY_FOCI + R.CUTAWAY_OPENINGS + Math.ceil(R.CUTAWAY_OPENINGS / 4); i > 0; i--) cutParts.push(new T.Vector4());
                this.cutEye = gUni(new T.Vector3());
                this.cutFocus = gUni(new T.Vector3());
                this.cutParts = gArr(cutParts, "vec4");
                this.cutFocusCount = gUni(0, "int");
                this.cutRadius = gUni(0.0);
                this.cutBattle = gUni(0.0);
                this.ghostWidth = gUni(0.6);
                this.openCount = gUni(0, "int");
                this.openFeet = gUni(0, "int");
                this.openAll = gUni(new T.Vector4(-1e9, -1e9, 1e9, 1e9));
                this.openLow = gUni(-1e9);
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
                // 2D-in-3D billboard lean factor (0 = bolt upright, 1 = face camera pitch; synced from Reactor3D.BILLBOARD_TILT)
                this.billboardTilt = gUni(1.0);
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
                // The mirror pictures a draw reads: each slot's plane, lookup matrix and part of the shared picture
                // (WGPU.PlanarMirror), and what a reflection inside a reflection keeps of the light.
                this.mirrors = [];
                for (let i = 0; i < 4; i++) this.mirrors.push({ on: gUni(0.0), plane: gUni(new T.Vector4(0, 1, 0, -1e6)), mat: gUni(new T.Matrix4()), rect: gUni(new T.Vector4(0, 0, 1, 1)) });
                this.mirrorGain = gUni(1.0);
                // Sun shadow projection matrices + split static/dynamic shadow maps
                this.sunShadowMatrix = gUni(new T.Matrix4());
                this.sunShadowEnabled = gUni(0.0);
                this.sunDynMatrix = gUni(new T.Matrix4());
                this.sunDynEnabled = gUni(0.0);
                this.sunShade = gUni(0.0);
                this.sunShadowBias = gUni(0.00025);
                this.sunShadowNormalOffset = gUni(0.07);
                this.sunDynNormalOffset = gUni(0.035);
                // Local spotlight shadows: 2x2 atlas (up to 4 casting spotlights — moving monitor arms, torches, headlights)
                this.MAX_SPOT_SHADOWS = 4;
                this.spotShadowCount = gUni(0);
                this.spotShadowIdx = gUni(new T.Vector4(-1, -1, -1, -1));
                const spotMats = [];
                for (let i = 0; i < this.MAX_SPOT_SHADOWS; i++) spotMats.push(new T.Matrix4());
                this._spotShadowMats = spotMats;
                this.spotShadowMatrix = gArr(spotMats, "mat4");
                this._packedSrcIdx = new Int32Array(this.MAX_LIGHTS);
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
                if (this.billboardTilt) {
                    const bTilt = Number.isFinite(R.BILLBOARD_TILT) ? R.BILLBOARD_TILT : 1.0;
                    if (this.billboardTilt.value !== bTilt) this.billboardTilt.value = bTilt;
                }
                // Indoor box-room bounds (computed ahead of LightGrid so downward spotlights & room lights clamp to the room)
                const ed = (!(typeof root.$gamePlayer !== "undefined" && root.$gamePlayer) && root.reactor && root.reactor.mapEditor3D) ? root.reactor.mapEditor3D : null;
                const dm = ed ? (typeof ed.currentMap === "function" ? ed.currentMap() : ed.mapData)
                    : (typeof root.$dataMap !== "undefined" ? root.$dataMap : null);
                const r3m = dm && dm.reactor3d;
                const inBoxRoom = !!(dm && r3m && r3m.room && !r3m.terrain && dm.width > 0 && dm.height > 0);
                if (inBoxRoom) {
                    this.roomClip.value = 1.0;
                    this.roomBounds.value.set(0, 0, dm.width, dm.height);
                } else {
                    this.roomClip.value = 0.0;
                    this.roomBounds.value.set(-1e6, -1e6, 1e6, 1e6);
                }
                const hasBelowLevel = !!(inBoxRoom && r3m.surround && r3m.surround.levels && r3m.surround.levels.below
                    && Array.isArray(r3m.surround.levels.below.openings) && r3m.surround.levels.below.openings.length > 0);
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
                        this.keyAt.value.set(kl[0], kl[1], kl[2], kl[3] || 0);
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
                        // If a densely lit scene on a weak GPU overflowed the 16-light/cell LightGrid even after
                        // exact circle/cone culling, cap to the 16 nearest in-frustum lights so LightGrid stays 100%
                        // active (O(1) fragment lighting with zero grid-edge artifacts instead of 32-light brute-force!).
                        const lightCap = (weakGpu && !WGPU.isEditor() && this._weakOverflowScene === scene)
                            ? Math.min(this.MAX_LIGHTS, (this.GRID_ROWS || 4) * 4)
                            : (weakGpu ? Math.min(this.MAX_LIGHTS, 32) : this.MAX_LIGHTS);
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
                            if (this._packedSrcIdx) this._packedSrcIdx[packed] = idx;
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
                        const roomMinX = inBoxRoom ? -1.0 : -1e9;
                        const roomMaxX = inBoxRoom ? dm.width + 1.0 : 1e9;
                        const roomMinZ = inBoxRoom ? -1.0 : -1e9;
                        const roomMaxZ = inBoxRoom ? dm.height + 1.0 : 1e9;
                        let mapFloorY = -1.0;
                        if (!hasBelowLevel) {
                            const elev = dm && dm.reactor3d && Array.isArray(dm.reactor3d.elevation) ? dm.reactor3d.elevation : null;
                            if (elev) {
                                const nowF = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : 0;
                                if (dm.__rrMinFloorY === undefined || (WGPU.isEditor() && ((nowF - (dm.__rrMinFloorAt | 0)) > 60 || nowF < (dm.__rrMinFloorAt | 0)))) {
                                    let minE = 0;
                                    for (let ei = 0, en = elev.length; ei < en; ei++) {
                                        const v = elev[ei];
                                        if (v < minE) minE = v;
                                    }
                                    dm.__rrMinFloorY = minE;
                                    dm.__rrMinFloorAt = nowF;
                                }
                                mapFloorY = dm.__rrMinFloorY - 1.0;
                            }
                        }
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
                                // Spot cone: exact 3D cone cap XZ AABB, safely capped at the map's lowest floor plane for
                                // downward-pointing spotlights so high-reach ceiling cones don't project 60+ tiles underground.
                                const cosA = Math.max(0, Math.min(1, a.w));
                                const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
                                let rEff = r;
                                if (!hasBelowLevel && p.y > mapFloorY) {
                                    const maxDy = a.y * cosA + sinA * Math.sqrt(Math.max(0, 1 - a.y * a.y));
                                    if (maxDy < -0.05) {
                                        rEff = Math.min(r, Math.max(0.5, (p.y - mapFloorY) / (-maxDy)) + 0.5);
                                    }
                                }
                                const rx = rEff * sinA * Math.sqrt(Math.max(0, 1 - a.x * a.x));
                                const rz = rEff * sinA * Math.sqrt(Math.max(0, 1 - a.z * a.z));
                                lx0 = Math.min(p.x, p.x + a.x * rEff - rx) - 0.5; lx1 = Math.max(p.x, p.x + a.x * rEff + rx) + 0.5;
                                lz0 = Math.min(p.z, p.z + a.z * rEff - rz) - 0.5; lz1 = Math.max(p.z, p.z + a.z * rEff + rz) + 0.5;
                            } else {
                                lx0 = p.x - r; lx1 = p.x + r; lz0 = p.z - r; lz1 = p.z + r;
                            }
                            if (inBoxRoom) {
                                lx0 = Math.max(roomMinX, Math.min(roomMaxX, lx0));
                                lx1 = Math.max(roomMinX, Math.min(roomMaxX, lx1));
                                lz0 = Math.max(roomMinZ, Math.min(roomMaxZ, lz0));
                                lz1 = Math.max(roomMinZ, Math.min(roomMaxZ, lz1));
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
                            const order = this._gridOrder || (this._gridOrder = []);
                            order.length = 0;
                            for (let i = sunCount; i < packed; i++) {
                                const p = this._posArr[i], c = this._colArr[i];
                                const spotBonus = (c.w > 0.5 && c.w < 1.5) ? 4.0 : 1.0;
                                order.push({ i, prio: (c.x + c.y + c.z) * Math.max(1.0, p.w) * spotBonus });
                            }
                            if (order.length > maxSlots) order.sort((a, b) => b.prio - a.prio);
                            let overflow = false;
                            const cellW = spanX / gs, cellH = spanZ / gs;
                            for (let oi = 0; oi < order.length; oi++) {
                                const i = order[oi].i;
                                const bo = i * 4;
                                const x0 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo] - minX) * invX)));
                                const x1 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo + 1] - minX) * invX)));
                                const z0 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo + 2] - minZ) * invZ)));
                                const z1 = Math.max(0, Math.min(gs - 1, Math.floor((bounds[bo + 3] - minZ) * invZ)));
                                const lpC = this._posArr[i], lcC = this._colArr[i];
                                const isPt = lcC.w <= 0.5;
                                const pr = isPt ? (Math.max(lpC.w, 0.5) + 0.25) : 0;
                                const pr2 = pr * pr;
                                for (let gz = z0; gz <= z1; gz++) {
                                    let dz2 = 0;
                                    if (isPt) {
                                        const cz0 = minZ + gz * cellH, cz1 = cz0 + cellH;
                                        const dz = lpC.z < cz0 ? (cz0 - lpC.z) : (lpC.z > cz1 ? (lpC.z - cz1) : 0);
                                        dz2 = dz * dz;
                                        if (dz2 > pr2) continue;
                                    }
                                    const rowBase = gz * gs;
                                    for (let gx = x0; gx <= x1; gx++) {
                                        if (isPt) {
                                            const cx0 = minX + gx * cellW, cx1 = cx0 + cellW;
                                            const dx = lpC.x < cx0 ? (cx0 - lpC.x) : (lpC.x > cx1 ? (lpC.x - cx1) : 0);
                                            if (dx * dx + dz2 > pr2) continue;
                                        }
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
                            if (overflow && (R.isWeakGpu && R.isWeakGpu()) && !WGPU.isEditor() && (packed - sunCount) > maxSlots) {
                                this._weakOverflowScene = scene;
                                this._gridHash = "";
                            }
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
                // Cutaway roof box (flat storey cut OR terrain-following editor "Open Roof" cut)
                const cut = R._cutawayUniforms;
                if (cut && cut.rrCutTop && cut.rrCutBox) {
                    this.cutTop.value = cut.rrCutTop.value;
                    const b = cut.rrCutBox.value;
                    if (b) {
                        if (b.isVector4) this.cutBox.value.copy(b);
                        else this.cutBox.value.set(b[0], b[1], b[2], b[3]);
                    }
                    if (cut.rrCutGround && cut.rrCutGround.value) {
                        const g = cut.rrCutGround.value;
                        this.cutGround.value.set(g[0] || 0, g[1] || 0, g[2] || 0, g[3] || 0);
                        const gt = cut.rrCutGroundTex && cut.rrCutGroundTex.value && cut.rrCutGroundTex.value.isTexture ? cut.rrCutGroundTex.value : this._cutGroundTex;
                        if (this.cutGroundTex && this.cutGroundTex.value !== gt) this.cutGroundTex.value = gt;
                    } else {
                        this.cutGround.value.set(0, 0, 0, 0);
                        if (this.cutGroundTex && this.cutGroundTex.value !== this._cutGroundTex) this.cutGroundTex.value = this._cutGroundTex;
                    }
                } else {
                    this.cutTop.value = 1e9;
                    this.cutGround.value.set(0, 0, 0, 0);
                    if (this.cutGroundTex && this.cutGroundTex.value !== this._cutGroundTex) this.cutGroundTex.value = this._cutGroundTex;
                }
                this._updateCutaway(cut);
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
                // Drawn into PIXI's own stage instead, the world is toned there with everything else.
                if (WGPU._directOwner && typeof root.$gameScreen !== "undefined" && root.$gameScreen && typeof root.$gameScreen.tone === "function") {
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

            /** Sample the average linear RGB of a sky dome texture's horizon band ONCE asynchronously and cache on the image/texture. */
            _sampleSkyHorizon(skyMesh) {
                const fallback = [0.42, 0.58, 0.78];
                const mat = skyMesh && skyMesh.material;
                const tex = mat && mat.map;
                if (!tex) return fallback;
                if (tex.__rrHorizonLin) return tex.__rrHorizonLin;
                const img = tex.image;
                if (!img || !img.width || !img.height || (img.tagName === "IMG" && !img.complete)) return fallback;
                if (img.__rrHorizonLin) {
                    tex.__rrHorizonLin = img.__rrHorizonLin;
                    return tex.__rrHorizonLin;
                }
                const sampleCanvas = src => {
                    const c = this._horCanvas || (this._horCanvas = (typeof document !== "undefined" ? document.createElement("canvas") : null));
                    if (!c) return fallback;
                    c.width = 16; c.height = 1;
                    const ctx = c.getContext("2d", { willReadFrequently: true });
                    if (!ctx) return fallback;
                    if (src.width === 16 && src.height === 1) {
                        ctx.drawImage(src, 0, 0, 16, 1);
                    } else {
                        const sy = Math.floor(src.height * 0.48);
                        const sh = Math.max(1, Math.floor(src.height * 0.08));
                        ctx.drawImage(src, 0, sy, src.width, sh, 0, 0, 16, 1);
                    }
                    const px = ctx.getImageData(0, 0, 16, 1).data;
                    let lr = 0, lg = 0, lb = 0;
                    for (let i = 0; i < 64; i += 4) {
                        lr += Math.pow(px[i] / 255, 2.2);
                        lg += Math.pow(px[i + 1] / 255, 2.2);
                        lb += Math.pow(px[i + 2] / 255, 2.2);
                    }
                    lr /= 16; lg /= 16; lb /= 16;
                    const lum = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
                    return [
                        Math.max(0.02, Math.min(0.95, lr * 0.82 + lum * 0.18)),
                        Math.max(0.02, Math.min(0.95, lg * 0.82 + lum * 0.18)),
                        Math.max(0.02, Math.min(0.95, lb * 0.82 + lum * 0.18))
                    ];
                };
                // Never run synchronous 4K drawImage + getImageData (~30-40 ms) on a live crossing frame:
                // downscale the horizon strip off-thread via createImageBitmap and swap in once ready.
                if (typeof createImageBitmap === "function" && typeof setTimeout === "function") {
                    if (!img.__rrHorizonPending) {
                        img.__rrHorizonPending = true;
                        const sy = Math.floor(img.height * 0.48);
                        const sh = Math.max(1, Math.floor(img.height * 0.08));
                        const src = img.__rrBitmap || img;
                        setTimeout(() => {
                            try {
                                createImageBitmap(src, 0, sy, src.width || img.width, Math.min(sh, (src.height || img.height) - sy),
                                    { resizeWidth: 16, resizeHeight: 1, resizeQuality: "low" }).then(bmp => {
                                    try {
                                        const out = sampleCanvas(bmp);
                                        img.__rrHorizonLin = out;
                                        tex.__rrHorizonLin = out;
                                    } catch (_) { img.__rrHorizonLin = tex.__rrHorizonLin = fallback; }
                                    finally { try { if (bmp && bmp.close) bmp.close(); } catch (_) {} }
                                }, () => { img.__rrHorizonLin = tex.__rrHorizonLin = fallback; });
                            } catch (_) { img.__rrHorizonLin = tex.__rrHorizonLin = fallback; }
                        }, 120);
                    }
                    return fallback;
                }
                try {
                    const out = sampleCanvas(img.__rrBitmap || img);
                    img.__rrHorizonLin = out;
                    tex.__rrHorizonLin = out;
                    return out;
                } catch (e) {
                    img.__rrHorizonLin = tex.__rrHorizonLin = fallback;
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
            _size: 2048,
            _span: 160,
            _curSpan: 160,
            _dynSize: 1536,
            _dynSpan: 32,
            _curDynSpan: 32,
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
            _spotTarget: null,
            _spotCamera: null,
            _spotSize: 1024,
            _spotTile: 512,
            _spotLastScene: null,
            _spotLastSig: "",
            _spotLastFrame: -100,
            _bakedStaticThisFrame: false,
            _enabled: true,

            ensure() {
                if (this._target && this._dynTarget && this._spotTarget) return true;
                const T = root.THREE;
                if (!T || !T.RenderTarget || !T.DepthTexture) return false;
                if (R.isWeakGpu && R.isWeakGpu()) {
                    this._size = 1024; this._span = 112;
                    this._dynSize = 640; this._dynSpan = 28;
                    this._spotSize = 512; this._spotTile = 256;
                }
                if (WGPU._lowVram) {
                    this._size = Math.min(this._size || 1024, 512);
                    this._dynSize = Math.min(this._dynSize || 640, 512);
                    this._spotSize = Math.min(this._spotSize || 1024, 512);
                    this._spotTile = Math.min(this._spotTile || 512, 256);
                }
                this._curSpan = this._span;
                this._curDynSpan = this._dynSpan;
                const makeDepthTarget = (size, name) => {
                    const dt = new T.DepthTexture(size, size);
                    dt.name = name;
                    dt.minFilter = T.LinearFilter;
                    dt.magFilter = T.LinearFilter;
                    dt.compareFunction = T.LessEqualCompare;
                    dt.__rrUnbundled = true;
                    return new T.RenderTarget(size, size, {
                        count: 0,
                        depthBuffer: true,
                        stencilBuffer: false,
                        depthTexture: dt
                    });
                };
                if (!this._target) this._target = makeDepthTarget(this._size, "RR Sun Static Depth");
                if (!this._dynTarget) this._dynTarget = makeDepthTarget(this._dynSize, "RR Sun Dynamic Depth");
                if (!this._spotTarget) this._spotTarget = makeDepthTarget(this._spotSize, "RR Spot Shadow Atlas");
                const halfS = this._span * 0.5;
                this._camera = new T.OrthographicCamera(-halfS, halfS, halfS, -halfS, 1, 420);
                if (T.WebGPUCoordinateSystem !== undefined) this._camera.coordinateSystem = T.WebGPUCoordinateSystem;
                this._camera.updateProjectionMatrix();
                const halfD = this._dynSpan * 0.5;
                this._dynCamera = new T.OrthographicCamera(-halfD, halfD, halfD, -halfD, 1, 240);
                if (T.WebGPUCoordinateSystem !== undefined) this._dynCamera.coordinateSystem = T.WebGPUCoordinateSystem;
                this._dynCamera.updateProjectionMatrix();
                if (!this._spotCamera) {
                    this._spotCamera = new T.PerspectiveCamera(70, 1, 0.25, 30);
                    if (T.WebGPUCoordinateSystem !== undefined) this._spotCamera.coordinateSystem = T.WebGPUCoordinateSystem;
                }
                // Authentic Three.js r188 ShadowPassMaterial (`isShadowPassMaterial = true`): pure depth-only pass,
                // zero colorNode copying, zero depth read/write hazard, and minimal pipeline count.
                // Use BackSide for closed 3D meshes & SkinnedMeshes (matching WebGL2 reactor_3d_lighting.js:6867) so
                // curved character heads/bodies (e.g. Jolt Eagle's feathered head) NEVER self-shadow their own lit front
                // faces with blocky texel squares, and DoubleSide only for thin non-skinned DoubleSide static planes!
                const TSL = T.TSL;
                const makeDepthMat = (side, name) => {
                    const dm = new T.NodeMaterial();
                    dm.colorNode = TSL ? TSL.vec4(0, 0, 0, 1) : null;
                    dm.isShadowPassMaterial = true;
                    dm.name = name;
                    dm.side = side;
                    dm.blending = T.NoBlending;
                    dm.fog = false;
                    dm.polygonOffset = true;
                    // BackSide already shifts shadow depth to the rear surface of thin feet/ankles; use a gentle
                    // polygonOffset (0.5 / 0.75) so shadows meet character feet cleanly without Peter Panning.
                    dm.polygonOffsetFactor = side === T.DoubleSide ? 1.5 : 0.5;
                    dm.polygonOffsetUnits = side === T.DoubleSide ? 2.0 : 0.75;
                    if (WGPU.Materials && WGPU.Materials._attachFastObserver) WGPU.Materials._attachFastObserver(dm);
                    return dm;
                };
                this._depthMat = makeDepthMat(T.BackSide, "RRSunShadowMaterial");
                this._depthMatDouble = makeDepthMat(T.DoubleSide, "RRSunShadowMaterialDouble");
                const self = this;
                const pickDepthMat = (object, material) => {
                    if (object && !object.isSkinnedMesh) {
                        const origM = object.__rrOrigMat || (Array.isArray(object.__rrOrigMats) ? object.__rrOrigMats[0] : null);
                        const sideM = origM ? origM.side : (object.material && !Array.isArray(object.material) ? object.material.side : T.FrontSide);
                        if (sideM === T.DoubleSide) return self._depthMatDouble;
                    }
                    return material;
                };
                // Pick a sub-texel-exact GeometryDetail LOD for shadow depth passes WITHOUT mutating object.geometry
                // or invalidating main-pass GPURenderBundles (cuts 250k+ tri motorcycle/character dynamic shadows 5-8x!).
                const pickShadowGeo = (object, geometry, texelErr) => {
                    if (!object || !geometry || !R.GeometryDetail || !R.GeometryDetail._states) return geometry;
                    const ud = object.userData;
                    const srcGeo = (ud && ud.__rrLodSrc) || geometry;
                    const state = R.GeometryDetail._states.get(srcGeo);
                    if (!state || !state.levels || !state.levels.length || state.dead) return geometry;
                    const skinned = !!object.isSkinnedMesh;
                    const scale = R.GeometryDetail.scaleBound && object.matrixWorld ? R.GeometryDetail.scaleBound(object.matrixWorld.elements) : 1;
                    const maxModelErr = texelErr / Math.max(0.05, scale);
                    const curCnt = geometry.index ? geometry.index.count : 0;
                    let best = null;
                    for (let i = 0; i < state.levels.length; i++) {
                        const lv = state.levels[i];
                        if (!lv || lv.whole || !lv.geometry || !lv.geometry.index) continue;
                        if (skinned && lv.loose) continue;
                        if (lv.error <= maxModelErr) best = lv.geometry;
                    }
                    if (best && best.index && (curCnt === 0 || best.index.count < curCnt)) return best;
                    return geometry;
                };
                this._staticRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    if (object.castShadow === true && !self.isDynamicCaster(object)) {
                        if (object.__rrWaitPipe || (object.__rrStreamGate && !object.__rrStreamRevealed)) return;
                        const sGeo = pickShadowGeo(object, geometry, (self._curSpan || self._span || 112) / (self._size || 1024));
                        self._activeRenderer.renderObject(object, scene, cam, sGeo, pickDepthMat(object, material), group, lightsNode, clippingContext, passId);
                    }
                };
                this._dynRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    if (object.castShadow === true && self.isDynamicCaster(object)) {
                        if (object.__rrWaitPipe || (object.__rrStreamGate && !object.__rrStreamRevealed)) return;
                        const dynTex = (self._curDynSpan || self._dynSpan || 28) / (self._dynSize || 640);
                        const sGeo = pickShadowGeo(object, geometry, object.isSkinnedMesh ? dynTex * 0.65 : dynTex * 1.15);
                        self._activeRenderer.renderObject(object, scene, cam, sGeo, material, group, lightsNode, clippingContext, passId);
                    }
                };
                this._allRenderFn = (object, scene, cam, geometry, material, group, lightsNode, clippingContext, passId) => {
                    if (object.castShadow === true) {
                        const sGeo = pickShadowGeo(object, geometry, object.isSkinnedMesh ? 0.03 : 0.05);
                        self._activeRenderer.renderObject(object, scene, cam, sGeo, pickDepthMat(object, material), group, lightsNode, clippingContext, passId);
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
                    || ud.rrBushChunk !== undefined)) return false;
                for (let p = obj; p; p = p.parent) {
                    const pud = p.userData;
                    if (pud) {
                        if (pud.reactorRidden || pud.reactorPlayer || pud.reactorShadowCaster === "dynamic") return true;
                        if (pud.reactorShadowCaster === "static") return false;
                        if (pud.rrHolder) return !pud.rrHolder.stillNow;
                    }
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

            spotDepthTexture() {
                return this._spotTarget ? this._spotTarget.depthTexture : null;
            },

            /**
             * Universal WebGPU local spotlight shadows (2x2 atlas, up to 4 casting spotlights):
             * handles moving monitor arms, player torches, vehicle headlights, searchlights, and indoor/night spotlights.
             * Hides each spotlight's own carrier during its quadrant pass and skips re-rendering (0.00 ms) when still.
             */
            _updateSpotShadows(renderer, scene, camera, staticOnly, isInterRefresh, fpAnyMoved) {
                const sn = WGPU.SceneNodes;
                if (!this._enabled || !this._spotTarget || !this._spotCamera || !renderer || !scene || !camera || staticOnly) {
                    sn.spotShadowCount.value = 0;
                    sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    return;
                }
                const packedCount = sn.lightCount.value | 0;
                const sunCnt = sn.sunLightCount.value | 0;
                if (packedCount <= sunCnt) {
                    sn.spotShadowCount.value = 0;
                    sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    return;
                }
                const qShadow = (R.Quality && typeof R.Quality.shadowMode === "function") ? R.Quality.shadowMode() : "full";
                if (qShadow === "off") {
                    sn.spotShadowCount.value = 0;
                    sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    return;
                }
                const weakGpu = !!(R.isWeakGpu && R.isWeakGpu());
                const maxSlots = qShadow === "lite" ? (weakGpu ? 1 : 2) : (weakGpu ? 2 : (sn.MAX_SPOT_SHADOWS || 4));
                // Map raw light indices -> shadow candidates (for light.shadow !== false & carrier exclusion)
                const rawCands = R.Shadows && R.Shadows._candidates;
                const candMap = this._spotCandMap || (this._spotCandMap = new Map());
                candMap.clear();
                const hasRawCands = !!(rawCands && rawCands.length > 0);
                if (hasRawCands) {
                    for (let i = 0; i < rawCands.length; i++) {
                        const c = rawCands[i];
                        if (c) candMap.set(c.index, c);
                    }
                }
                const { fx, fy, fz } = this._focusOf(camera);
                const focusY = fy + 1.1;
                const picked = this._spotPicked || (this._spotPicked = []);
                picked.length = 0;
                const srcIdx = sn._packedSrcIdx;
                for (let p = sunCnt; p < packedCount; p++) {
                    const lc = sn._colArr[p];
                    if (!(lc.w > 0.5 && lc.w < 1.5)) continue; // spot lights only (kind === 1)
                    const brightness = lc.x + lc.y + lc.z;
                    if (brightness <= 0.02) continue;
                    const lp = sn._posArr[p];
                    const la = sn._aimArr[p];
                    const r = lp.w, cosHalf = la.w;
                    if (!(r > 0.5) || !(cosHalf > 0.08)) continue;
                    let carrier = null;
                    if (hasRawCands && srcIdx) {
                        const rc = candMap.get(srcIdx[p]);
                        if (!rc) continue; // shadow === false
                        carrier = rc.carrier || null;
                    }
                    const dx = focusY !== undefined ? (fx - lp.x) : 0;
                    const dy = focusY - lp.y;
                    const dz = fz - lp.z;
                    const dist = Math.hypot(dx, dy, dz);
                    if (dist > r + 10.0) continue;
                    // Rank highest: spotlights actively illuminating the player/party (inside cone + bright + close)
                    const invD = dist > 1e-4 ? 1.0 / dist : 0.0;
                    const coneDot = dist > 1e-4 ? ((dx * la.x + dy * la.y + dz * la.z) * invD) : 1.0;
                    const inCone = coneDot >= cosHalf ? 1.0 : Math.max(0.0, 1.0 - (cosHalf - coneDot) * 4.0);
                    const fallF = Math.max(0.0, 1.0 - dist / (r + 10.0));
                    const score = brightness * (0.25 + 1.5 * inCone) * (0.3 + fallF * fallF);
                    picked.push({ p, lp, la, r, cosHalf, carrier, score });
                }
                if (!picked.length) {
                    sn.spotShadowCount.value = 0;
                    sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    return;
                }
                if (picked.length > maxSlots) {
                    picked.sort((a, b) => b.score - a.score);
                    picked.length = maxSlots;
                }
                const nSlots = picked.length;
                // Deterministic slot order by packed index so caching signature doesn't oscillate between equal lights
                if (nSlots > 1) picked.sort((a, b) => a.p - b.p);
                const idxVec = sn.spotShadowIdx.value;
                idxVec.set(
                    nSlots > 0 ? picked[0].p : -1,
                    nSlots > 1 ? picked[1].p : -1,
                    nSlots > 2 ? picked[2].p : -1,
                    nSlots > 3 ? picked[3].p : -1
                );
                sn.spotShadowCount.value = nSlots;

                // Lightweight change signature: skip redrawing completely when lights & characters are still!
                const fightOn = !!(typeof root.$gameFight !== "undefined" && root.$gameFight && root.$gameFight.isActive && root.$gameFight.isActive());
                const playerMoving = fightOn || !!(root.$gamePlayer && ((root.$gamePlayer.isMoving && root.$gamePlayer.isMoving()) || root.$gamePlayer._rrFree > 0));
                let sig = nSlots + "|" + Math.round(fx * 20) + "," + Math.round(fy * 20) + "," + Math.round(fz * 20)
                    + "|" + ((R.DrawBatches && R.DrawBatches._buildGen) | 0);
                for (let s = 0; s < nSlots; s++) {
                    const it = picked[s], lp = it.lp, la = it.la;
                    sig += ";" + it.p + ":" + Math.round(lp.x * 50) + "," + Math.round(lp.y * 50) + "," + Math.round(lp.z * 50)
                        + "/" + Math.round(la.x * 200) + "," + Math.round(la.y * 200) + "," + Math.round(la.z * 200)
                        + "/" + Math.round(it.r * 10);
                }
                const sceneChanged = this._spotLastScene !== scene;
                const spotAge = this._frame - this._spotLastFrame;
                // Never run multi-quadrant spot shadow passes on intermediate 144 Hz refreshes (60 Hz moving / 30 Hz idle-arm)
                if (isInterRefresh) return;
                if (!sceneChanged && !playerMoving && sig === this._spotLastSig && spotAge < (weakGpu ? 30 : 12)) {
                    return;
                }
                if (!sceneChanged && !playerMoving && spotAge < (weakGpu ? 3 : 2)) {
                    return;
                }
                const weakSpotPace = qShadow === "lite" ? 4 : 3;
                if (weakGpu && !sceneChanged && spotAge < weakSpotPace) return;

                // Render all active spotlight quadrants into the 2x2 depth atlas
                const hidden = [];
                const hideNode = node => { if (node && node.visible) { node.visible = false; hidden.push(node); } };
                const ud = scene.userData;
                if (ud) { hideNode(ud.rrLightBodies); hideNode(ud.rrSkyMesh); }
                const st = WGPU.Materials._sceneState.get(scene);
                if (st && st.noShadow && st.noShadow.length) {
                    for (let i = 0; i < st.noShadow.length; i++) hideNode(st.noShadow[i]);
                }
                const inBoxRoom = sn.roomClip && sn.roomClip.value > 0.5;
                for (let i = 0, ch = scene.children; i < ch.length; i++) {
                    const c = ch[i];
                    if (!c || !c.visible) continue;
                    const nm = c.name || "";
                    const cud = c.userData;
                    if (nm === "sky" || nm === "water" || nm === "lights"
                        || (inBoxRoom && (nm.startsWith("level:") || nm.startsWith("neighbor:")))
                        || (cud && (cud.rrSky || cud.rrLightBodies || cud.water || cud.rrWater || cud.reactorEffectQuad))) {
                        hideNode(c);
                    }
                }
                const target = this._spotTarget;
                const cam = this._spotCamera;
                const tile = this._spotTile;
                const full = this._spotSize;
                const prevOverride = scene.overrideMaterial;
                const prevTarget = renderer.getRenderTarget();
                const prevBg = scene.background;
                const prevAuto = scene.matrixWorldAutoUpdate;
                const prevAutoClear = renderer.autoClear;
                const prevRenderObjFn = typeof renderer.getRenderObjectFunction === "function" ? renderer.getRenderObjectFunction() : null;
                try {
                    this._inDepthPass = true;
                    if (prevAuto) {
                        scene.updateMatrixWorld();
                        scene.matrixWorldAutoUpdate = false;
                    }
                    scene.overrideMaterial = this._depthMat;
                    scene.background = null;
                    this._activeRenderer = renderer;
                    if (typeof renderer.setRenderObjectFunction === "function") {
                        renderer.setRenderObjectFunction(this._allRenderFn);
                    }
                    // Clear full 2x2 depth atlas once before rendering each quadrant
                    target.viewport.set(0, 0, full, full);
                    target.scissor.set(0, 0, full, full);
                    target.scissorTest = false;
                    renderer.setRenderTarget(target);
                    renderer.clearDepth();
                    renderer.autoClear = false;
                    const drawSpot = () => {
                        for (let s = 0; s < nSlots; s++) {
                            const it = picked[s], lp = it.lp, la = it.la;
                            const qx = (s & 1) * tile;
                            const qy = (s >> 1) * tile;
                            const fovDeg = Math.min(155, Math.max(12, 2.0 * Math.acos(Math.max(0.08, Math.min(0.999, it.cosHalf))) * 180.0 / Math.PI));
                            const nearP = Math.max(0.22, Math.min(0.55, it.r * 0.025));
                            const farP = Math.max(nearP + 1.0, it.r);
                            cam.fov = fovDeg;
                            cam.aspect = 1.0;
                            cam.near = nearP;
                            cam.far = farP;
                            if (root.THREE.WebGPUCoordinateSystem !== undefined) cam.coordinateSystem = root.THREE.WebGPUCoordinateSystem;
                            cam.updateProjectionMatrix();
                            if (Math.abs(la.y) > 0.96) cam.up.set(0, 0, 1);
                            else cam.up.set(0, 1, 0);
                            cam.position.set(lp.x, lp.y, lp.z);
                            cam.lookAt(lp.x + la.x, lp.y + la.y, lp.z + la.z);
                            cam.updateMatrixWorld();
                            sn._spotShadowMats[s].multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
                            target.viewport.set(qx, qy, tile, tile);
                            target.scissor.set(qx, qy, tile, tile);
                            target.scissorTest = true;
                            const car = it.carrier;
                            const carWasVis = !!(car && typeof car.visible === "boolean" && car.visible);
                            if (carWasVis) car.visible = false;
                            try {
                                renderer.render(scene, cam);
                            } finally {
                                if (carWasVis) car.visible = true;
                            }
                        }
                    };
                    if (R.SkeletonUpdates && typeof R.SkeletonUpdates.still === "function") R.SkeletonUpdates.still(drawSpot);
                    else drawSpot();
                    this._spotLastScene = scene;
                    this._spotLastSig = sig;
                    if (!isInterRefresh) {
                        this._spotLastFrame = this._frame;
                        const gFS = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : 0;
                        if (gFS > 0) this._lastShadowRenderFrame = gFS;
                    }
                } catch (error) {
                    sn.spotShadowCount.value = 0;
                    sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    console.warn("RPG Reactor WebGPU spot shadow pass error:", error);
                } finally {
                    this._inDepthPass = false;
                    target.viewport.set(0, 0, full, full);
                    target.scissorTest = false;
                    renderer.autoClear = prevAutoClear;
                    if (typeof renderer.setRenderObjectFunction === "function") renderer.setRenderObjectFunction(prevRenderObjFn);
                    this._activeRenderer = null;
                    scene.matrixWorldAutoUpdate = prevAuto;
                    for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
                    scene.overrideMaterial = prevOverride;
                    scene.background = prevBg;
                    renderer.setRenderTarget(prevTarget);
                }
            },

            _focusOf(camera) {
                let fx = camera.position.x, fy = 0, fz = camera.position.z, used = false, inEditor = false, edDist = 24, ed = null;
                // During an active tactical battle, center shadow frustums and spotlight selection on the tactical
                // camera's arena target (not $gamePlayer standing on the sidelines 20-40 tiles away!).
                const fight = typeof root.$gameFight !== "undefined" ? root.$gameFight : null;
                if (fight && fight.isActive && fight.isActive() && fight.isTactical && fight.isTactical()) {
                    const tv = fight._tac && fight._tac.view;
                    if (tv && Number.isFinite(tv.x) && Number.isFinite(tv.y)) {
                        fx = tv.x + 0.5;
                        fz = tv.y + 0.5;
                        if (root.$dataMap) {
                            if (typeof R.terrainHeightAt === "function") fy = R.terrainHeightAt(root.$dataMap, fx, fz) || 0;
                            else if (typeof R.groundHeightAt === "function") fy = R.groundHeightAt(root.$dataMap, fx, fz) || 0;
                        }
                        used = true;
                    }
                }
                if (!used && typeof root.$gamePlayer !== "undefined" && root.$gamePlayer) {
                    const px = root.$gamePlayer._realX || 0, pz = root.$gamePlayer._realY || 0;
                    if (Math.hypot(px - camera.position.x, pz - camera.position.z) < 75) {
                        fx = px; fz = pz;
                        if (root.$dataMap) {
                            // Use base terrain height (not piece/skyscraper rooftop height!) so flying over city
                            // buildings never jumps fy by +30 tiles and triggers false static shadow map re-bakes!
                            if (typeof R.terrainHeightAt === "function") fy = R.terrainHeightAt(root.$dataMap, fx, fz) || 0;
                            else if (typeof R.groundHeightAt === "function") fy = R.groundHeightAt(root.$dataMap, fx, fz) || 0;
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
                // Frustum-cull off-box character-models roots for BOTH static and dynamic shadow passes so the tight
                // 28-tile dynamic shadow pass doesn't traverse 100+ distant NPCs/vehicles across large towns every frame!
                const instHidden = R.InstanceCull && typeof R.InstanceCull.hide === "function" ? R.InstanceCull.hide(scene, cam) : null;
                try {
                    this._inDepthPass = true;
                    if (prevAuto) {
                        scene.updateMatrixWorld();
                        scene.matrixWorldAutoUpdate = false;
                    }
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
                    this._inDepthPass = false;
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

            /** Snap an orthographic sun shadow camera in light-space (right, up) texels so angled sun shadows never crawl or jut back-and-forth while walking. */
            _aimSnapped(cam, tx, ty, tz, dx, dy, dz, pull, texel) {
                cam.position.set(tx + dx * pull, ty + dy * pull, tz + dz * pull);
                cam.lookAt(tx, ty, tz);
                cam.updateMatrixWorld();
                const e = cam.matrixWorld.elements;
                const rx = e[0], ry = e[1], rz = e[2];
                const ux = e[4], uy = e[5], uz = e[6];
                const uProj = tx * rx + ty * ry + tz * rz;
                const vProj = tx * ux + ty * uy + tz * uz;
                const du = Math.round(uProj / texel) * texel - uProj;
                const dv = Math.round(vProj / texel) * texel - vProj;
                const sx = tx + rx * du + ux * dv;
                const sy = ty + ry * du + uy * dv;
                const sz = tz + rz * du + uz * dv;
                cam.position.set(sx + dx * pull, sy + dy * pull, sz + dz * pull);
                cam.lookAt(sx, sy, sz);
                cam.updateMatrixWorld();
                return { sx, sz };
            },

            update(renderer, scene, camera, staticOnly) {
                this._bakedStaticThisFrame = false;
                const sn = WGPU.SceneNodes;
                const qShadow = (R.Quality && typeof R.Quality.shadowMode === "function") ? R.Quality.shadowMode() : "full";
                if (!this._enabled || qShadow === "off" || !renderer || !scene || !camera) {
                    sn.sunShadowEnabled.value = 0;
                    sn.sunDynEnabled.value = 0;
                    sn.spotShadowCount.value = 0;
                    sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    return;
                }
                if (!this.ensure()) {
                    sn.sunShadowEnabled.value = 0;
                    sn.sunDynEnabled.value = 0;
                    sn.spotShadowCount.value = 0;
                    return;
                }
                const gFrameSh = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const fpAnyMoved = !!(typeof root.Graphics !== "undefined" && root.Graphics && root.Graphics.FramePacing && root.Graphics.FramePacing._anyPoseMoved);
                const sceneChanged = this._lastScene !== scene;
                const isInterRefresh = !sceneChanged && !staticOnly && gFrameSh > 0 && this._lastShadowLogicFrame === gFrameSh && this._lastInEditor === false;
                if (!isInterRefresh) this._frame++;

                // Always evaluate local spotlight shadows (MonitorArms, torches, headlights) on indoor & outdoor maps!
                this._updateSpotShadows(renderer, scene, camera, staticOnly, isInterRefresh, fpAnyMoved);

                if (!(sn.keyIsSun.value > 0.5) || !(sn.sunShade.value > 0.001)) {
                    sn.sunShadowEnabled.value = 0;
                    sn.sunDynEnabled.value = 0;
                    if (!isInterRefresh && gFrameSh > 0) this._lastShadowLogicFrame = gFrameSh;
                    this._lastScene = scene;
                    return;
                }
                // On intermediate 144 Hz refreshes (same 60 Hz logic frame & scene): if NO character poses moved,
                // keep existing shadow maps active in O(1); if characters ARE smoothly interpolating via FramePacing,
                // update the lightweight dynamic character shadow map so ground shadows stay 100% locked to their feet!
                if (isInterRefresh && !fpAnyMoved) {
                    sn.sunShadowEnabled.value = 1;
                    sn.sunDynEnabled.value = this._lastDynOk ? 1 : 0;
                    return;
                }

                const { fx, fy, fz, fwdX, fwdZ, inEditor, edDist, ed } = this._focusOf(camera);
                this._lastInEditor = inEditor;
                if (!inEditor && gFrameSh > 0) this._lastShadowLogicFrame = gFrameSh;
                const dir = sn.keyDir.value;
                const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
                const dx = dir.x / len, dy = Math.max(0.18, dir.y / len), dz = dir.z / len;

                // Center static shadow frustum around the player (80 tiles in ALL 360° directions on foot) so
                // rotating the camera NEVER shifts the frustum or triggers full-world static shadow re-bakes.
                // When flying high (e.g. Fighter Jet / Shuttle), step up the static frustum span with hysteresis
                // and shift slightly forward along camera view so ground buildings never clip at ±80 tiles!
                const camAlt = Math.max(0, camera.position.y - fy);
                const pObj = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
                const rideDrive = pObj && pObj._rrDrive;
                const ridingNow = !!(pObj && (pObj._rrRide || rideDrive || pObj._reactorRiding));
                const playerAltRaw = rideDrive && Number.isFinite(rideDrive.alt)
                    ? rideDrive.alt
                    : (pObj && Number.isFinite(pObj._reactorAlt) ? pObj._reactorAlt : fy);
                const altAbove = Math.max(0, playerAltRaw - fy);
                const ridingAir = !!(ridingNow && ((rideDrive && rideDrive.fly > 0) || altAbove > 1.5));
                let altTier = this._staticAltTier | 0;
                if (!inEditor) {
                    if (altTier === 0 && camAlt > 18) altTier = 1;
                    else if (altTier === 1 && camAlt < 11) altTier = 0;
                    if (altTier === 1 && camAlt > 50) altTier = 2;
                    else if (altTier === 2 && camAlt < 38) altTier = 1;
                    this._staticAltTier = altTier;
                }
                const weakGpuS = !!(R.isWeakGpu && R.isWeakGpu());
                const effSpan = inEditor
                    ? (edDist > 75 ? 240 : 144)
                    : (altTier === 2 ? (weakGpuS ? 220 : 340) : (altTier === 1 ? (weakGpuS ? 176 : 256) : this._span));
                const fwdLead = (!inEditor && altTier > 0) ? (effSpan * 0.14) : 0;
                const targetX = fx + fwdX * fwdLead;
                const targetZ = fz + fwdZ * fwdLead;

                const batchGen = (R.DrawBatches && R.DrawBatches._buildGen) | 0;
                const instGen = (R.StillInstances && R.StillInstances._buildGen) | 0;
                const edHash = inEditor && ed
                    ? (((ed.propGroup && ed.propGroup.children.length) | 0) * 1009 + ((ed.eventGroup && ed.eventGroup.children.length) | 0))
                    : 0;
                const staticTexel = effSpan / this._size;
                sn.sunShadowNormalOffset.value = staticTexel * 1.15;
                const moveThresh = inEditor ? (effSpan * 0.25) : (effSpan * 0.22);
                const staticMoved = Math.hypot(targetX - this._staticX, targetZ - this._staticZ) > moveThresh
                    || Math.abs(fy - this._staticY) > 24.0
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
                // Re-bake static shadows once when boarding/dismounting a vehicle so parked vehicle shadows don't ghost on the ground.
                const ridingChanged = this._lastRiding !== undefined && this._lastRiding !== ridingNow;
                const needStatic = !isInterRefresh && (sceneChanged || staticMoved || sunMoved || edChanged || arrivalSettle || ridingChanged);

                if (needStatic) {
                    const cam = this._camera;
                    if (root.THREE.WebGPUCoordinateSystem !== undefined) cam.coordinateSystem = root.THREE.WebGPUCoordinateSystem;
                    const pull = Math.max(180, Math.min(480, (Math.max(camAlt, altAbove) / dy) + 145));
                    const farPlane = Math.max(460, pull * 2.3);
                    if (Math.abs(this._curSpan - effSpan) > 0.5 || Math.abs(cam.far - farPlane) > 10) {
                        const halfS = effSpan * 0.5;
                        cam.left = -halfS; cam.right = halfS; cam.top = halfS; cam.bottom = -halfS;
                        cam.far = farPlane;
                        cam.updateProjectionMatrix();
                        this._curSpan = effSpan;
                    }
                    const { sx, sz } = this._aimSnapped(cam, targetX, fy, targetZ, dx, dy, dz, pull, staticTexel);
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
                        this._lastRiding = ridingNow;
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
                    if (staticOnly) return;
                    // Avoid stacking BOTH the full static world shadow bake and dynamic character shadow pass on the
                    // exact same live frame on weak GPUs (especially on seamless indoor -> outdoor level crossings!).
                    if (weakGpuS && !sceneChanged) {
                        sn.sunDynEnabled.value = this._lastDynOk !== false ? 1 : 0;
                        return;
                    }
                    if (weakGpuS && sceneChanged && scene && scene.__rrAdopted) {
                        sn.sunDynEnabled.value = 0;
                        return;
                    }
                } else {
                    sn.sunShadowEnabled.value = 1;
                }

                if (inEditor) {
                    sn.sunDynEnabled.value = 0;
                    return;
                }
                if (staticOnly) return;

                // Dynamic shadow pass (skinned characters + moving/flying vehicles ONLY):
                // On foot: tight high-res 32-tile 360° frustum (~2.0 cm texels at 1536x1536).
                // In flight: center frustum on the aircraft's sun-projected ground shadow landing spot with wider
                // 64-tile span and altitude-scaled depth range so flying shadows stay 100% crisp and glide smoothly
                // every frame at any altitude (zero clipping or 5-FPS jumping!).
                const tacFight = !!(typeof root.$gameFight !== "undefined" && root.$gameFight && root.$gameFight.isActive && root.$gameFight.isActive() && root.$gameFight.isTactical && root.$gameFight.isTactical());
                const effDynSpan = ridingAir ? Math.max(this._dynSpan, 64) : (tacFight ? Math.max(this._dynSpan, 40) : this._dynSpan);
                const dynTexel = effDynSpan / this._dynSize;
                sn.sunDynNormalOffset.value = dynTexel * 1.15;
                const shadowRayLen = ridingAir ? Math.min(altAbove / dy, 260) : 0;
                const dynFocusX = fx - dx * shadowRayLen;
                const dynFocusZ = fz - dz * shadowRayLen;
                const playerMoving = tacFight || !!(pObj && ((pObj.isMoving && pObj.isMoving()) || pObj._rrFree > 0 || ridingNow));
                const dynMoved = Math.hypot(dynFocusX - this._dynX, dynFocusZ - this._dynZ) > dynTexel * 0.5
                    || Math.abs(effDynSpan - this._curDynSpan) > 0.5;
                const dynActive = dynMoved || playerMoving || fpAnyMoved;
                const dynAge = this._frame - this._lastDynFrame;
                const weakGpu = weakGpuS;
                // Always update dynamic character/vehicle shadows every logic frame while moving AND on FramePacing
                // intermediate refreshes (even on weak GPUs): throttling to movePace=2 caused motorcycle shadows to lag
                // 1+ tile behind and jump back and forth on the ground while FramePacing smoothly glided the bike!
                const movePace = 1;
                const idlePace = weakGpu ? 180 : 120;
                const needDyn = sceneChanged
                    || (isInterRefresh && fpAnyMoved)
                    || (!isInterRefresh && dynActive && dynAge >= movePace)
                    || (!isInterRefresh && !dynActive && dynAge >= idlePace);
                if (needDyn) {
                    const dCam = this._dynCamera;
                    if (root.THREE.WebGPUCoordinateSystem !== undefined) dCam.coordinateSystem = root.THREE.WebGPUCoordinateSystem;
                    const dPull = Math.max(100, Math.min(460, (Math.max(camAlt, altAbove) / dy) + 100));
                    const dFar = Math.max(240, dPull + 160);
                    if (Math.abs(this._curDynSpan - effDynSpan) > 0.5 || Math.abs(dCam.far - dFar) > 10) {
                        const halfD = effDynSpan * 0.5;
                        dCam.left = -halfD; dCam.right = halfD; dCam.top = halfD; dCam.bottom = -halfD;
                        dCam.far = dFar;
                        dCam.updateProjectionMatrix();
                        this._curDynSpan = effDynSpan;
                    }
                    const { sx: dSx, sz: dSz } = this._aimSnapped(dCam, dynFocusX, fy, dynFocusZ, dx, dy, dz, dPull, dynTexel);
                    sn.sunDynMatrix.value.multiplyMatrices(dCam.projectionMatrix, dCam.matrixWorldInverse);
                    if (this._renderDepthPass(renderer, scene, dCam, this._dynTarget, this._dynRenderFn, true)) {
                        if (!isInterRefresh) this._lastDynFrame = this._frame;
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
        // Planar mirrors. Which pictures a frame draws is the WebGL view's own plan (R.Mirrors.choose and plan): the
        // mirrors on screen, largest first, then the reflections inside them, each at the view's own pixels and only
        // the part its glass covers. A picture is drawn into one target, then copied to its tile of one shared
        // picture, which every material reads: never read and written in one draw, and one texture to bind.
        //
        // There were two pictures of 512 x 512 stretched over the view, given anew each frame to the walls with the
        // most glass for their distance: in a room of mirrors the wall ahead lost its own to the walls beside it, so
        // the party came and went in it and stood blurred (Mirror Room, owner, 2027-01-01).
        //---------------------------------------------------------------------
        PlanarMirror: {
            _enabled: true,
            _capturing: false,
            /** Side of a mirror's picture on a weak GPU, and how many it has. */
            WEAK_SIZE: 256,
            WEAK_SLOTS: 2,
            /** Tiles of the shared picture, across and down, on any other: two rows for the view's pictures, one for `_covers`. */
            COLS: 4,
            ROWS: 3,
            /** Most pictures a frame draws (a tile is free again once the picture that reads it is drawn). */
            MOST_DRAWS: 12,
            /** How many mirrors' whole pictures are drawn again each frame, in turn. */
            COVERS_A_FRAME: 2,
            /** Most rows of pixels in a picture. */
            MOST_HEIGHT: 1080,
            /** What a frame's mirror draws may take of the game's thread (ms): reflections inside reflections give way past it. */
            DRAWS_MS: 3.5,
            /** How long no mirror is seen before the pictures are let go of (ms). */
            REST_MS: 15000,
            _restSince: 0,
            _target: null,
            _atlas: null,
            _budget: 3,
            _drawMs: 0,
            _sinceBudget: 0,
            _slots: null,
            _lastScene: null,
            _lastCamSig: "",

            /** The shared picture every mirror material reads: a few pixels until a mirror is in sight. */
            sampleTexture() {
                const T = root.THREE;
                if (!this._atlas && T) this._atlas = new T.RenderTarget(4, 4, { depthBuffer: false, stencilBuffer: false,
                    minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, colorSpace: T.NoColorSpace });
                return this._atlas ? this._atlas.texture : null;
            },

            /** TSL: where `at` on a slot's glass is in the shared picture, nudged by `offset` (a ripple) within its tile. */
            lookup(slot, at, offset) {
                const TSL = root.THREE.TSL, { vec2, vec4, float, max, clamp } = TSL;
                const p = slot.mat.mul(vec4(at, float(1.0)));
                const uv = p.xy.div(max(p.w, float(0.0001)));
                const down = vec2(uv.x, float(1.0).sub(uv.y));
                // (Past a whole mirror's picture, `on` at 2: nothing there to read, and dark as the far end of a tunnel of mirrors.)
                return slot.rect.xy.add(clamp(offset ? down.add(offset) : down, vec2(0.002), vec2(0.998)).mul(slot.rect.zw));
            },

            /** TSL: 1 where a slot's picture holds `at`, 0 past the edge of a whole mirror's picture. */
            within(slot, at) {
                const TSL = root.THREE.TSL, { vec4, float, max } = TSL;
                const p = slot.mat.mul(vec4(at, float(1.0)));
                const off = TSL.abs(p.xy.div(max(p.w, float(0.0001))).sub(0.5));
                return slot.on.greaterThan(float(1.5)).and(max(off.x, off.y).greaterThan(float(0.5))).select(float(0.0), float(1.0));
            },

            active() {
                const sn = WGPU.SceneNodes;
                return !!(sn && sn.mirrors && sn.mirrors.some(slot => slot.on.value > 0.5));
            },

            off() {
                const sn = WGPU.SceneNodes;
                if (!sn || !sn.mirrors) return;
                for (const slot of sn.mirrors) slot.on.value = 0.0;
                sn.mirrorGain.value = 1.0;
            },

            release() {
                try { if (this._target) this._target.dispose(); } catch (_) {}
                try { if (this._atlas) this._resize(4, 4); } catch (_) {}
                this._target = null;
                this._slots = null;
                this._last = null;
                this._drawn = null;
                this.off();
            },

            /**
             * The shared picture at another size, made at once: every material names it, and until something is drawn
             * into it the GPU would be told to read the one just let go of, which drops the whole frame (a black screen).
             */
            _resize(width, height) {
                this._atlas.setSize(width, height);
                const renderer = R._viewport && R._viewport._renderer;
                if (renderer && renderer.isWebGPURenderer && !renderer.__rrRetired && typeof renderer.initRenderTarget === "function") renderer.initRenderTarget(this._atlas);
            },

            /** No mirror in sight: the pictures (100 MB of them at 1080p) are let go of once that has lasted. */
            _rest() {
                this.off();
                const now = performance.now();
                if (!this._target) return;
                if (!this._restSince) this._restSince = now;
                else if (now - this._restSince > this.REST_MS) { this._restSince = 0; this.release(); }
            },

            _ensure(width, height, cols, rows) {
                const T = root.THREE;
                if (!this._target) this._target = new T.RenderTarget(width, height, { depthBuffer: true, stencilBuffer: false,
                    minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, colorSpace: T.NoColorSpace });
                else if (this._target.width !== width || this._target.height !== height) this._target.setSize(width, height);
                this.sampleTexture();
                if (this._atlas.width !== width * cols || this._atlas.height !== height * rows) {
                    this._resize(width * cols, height * rows);
                    this._slots = null;
                    this._last = null;
                }
                this._cols = cols;
            },

            /** The map scene drawn, in the game or the editor; null for any other scene (a portrait, a battler). */
            _mapScene(scene) {
                const ss = typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene._spriteset;
                let ms = ss && ss._reactor3d && ss._reactor3d.scene;
                if (!ms && root.reactor && root.reactor.mapEditor3D) ms = root.reactor.mapEditor3D.mapScene;
                return ms && typeof ms.scene === "function" && ms.scene() === scene && typeof ms.mirrorCandidates === "function" ? ms : null;
            },

            update(renderer, scene, camera) {
                const sn = WGPU.SceneNodes, M = R.Mirrors;
                if (!sn || !sn._ready) return;
                const ms = this._enabled && !this._capturing && !WGPU.EnvProbe._capturing && M && renderer && scene && camera && camera.isPerspectiveCamera
                    ? this._mapScene(scene) : null;
                const frame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : 0;
                if (!ms || (ms._rrAdoptQuietUntil && frame > 0 && frame < ms._rrAdoptQuietUntil)) { this.off(); return; }
                const raw = ms.mirrorCandidates(camera);
                if (!raw || !raw.length) { M._chosen = null; this._rest(); return; }
                if (this._lastScene !== scene) {
                    this._lastScene = scene;
                    this._slots = null;
                    this._last = null;
                    this._lastCamSig = "";
                    this._drawn = null;
                }
                camera.updateMatrixWorld(true);
                const weak = !!(R.isWeakGpu && R.isWeakGpu());
                if (!weak && this._same(frame, camera)) return;
                // A water sheet's level, where it stands now.
                for (const object of raw) {
                    const level = object.userData.rrMirrorPlane && object.userData.water ? Number(object.userData.water.level) : NaN;
                    if (Number.isFinite(level) && object.matrixWorld) object.userData.rrMirrorPlane.point.set(0, level, 0).applyMatrix4(object.matrixWorld);
                }
                // A pane behind a wall shows nothing: a washroom's mirrors rooms away were drawn every frame, the whole
                // deck in them, ten times the work of the view itself (2026-12-31).
                const behind = R.Sight && R.Sight.boxBehind ? (object, index, box) => {
                    if (index < 0) return R.Sight.boxBehind(object, box, camera);
                    const keys = object.__rrPaneKeys || (object.__rrPaneKeys = []);
                    return R.Sight.boxBehind(keys[index] || (keys[index] = {}), box, camera);
                } : null;
                const full = !weak && (typeof R.tier !== "function" || R.tier() === "full");
                const needsSubject = raw.some(object => !object.userData.rrMirrorPlane);
                const planes = M.choose(camera, raw, needsSubject && ms.mirrorSubject ? ms.mirrorSubject() : null, weak, full ? R.MIRROR_PLANES : 2, behind);
                M._chosen = planes;
                if (!planes) { this._drawn = null; this._rest(); return; }
                this._restSince = 0;
                if (weak) this._updateWeak(renderer, scene, camera, ms, planes, frame);
                else this._updateFull(renderer, scene, camera, ms, planes, full);
            },

            /** Whether the pictures already show this moment: a refresh between two updates with nothing moved since. */
            _same(frame, camera) {
                const last = this._drawn || (this._drawn = { frame: -1, pose: new Float32Array(32) });
                const pacing = typeof root.Graphics !== "undefined" && root.Graphics ? root.Graphics.FramePacing : null;
                const world = camera.matrixWorld.elements, lens = camera.projectionMatrix.elements;
                let same = last.frame === frame && frame > 0 && this.active() && !!pacing && typeof pacing.movedNow === "function" && !pacing.movedNow();
                for (let i = 0; i < 16; i++) {
                    if (Math.abs(last.pose[i] - world[i]) > 1e-5 || Math.abs(last.pose[16 + i] - lens[i]) > 1e-5) same = false;
                    last.pose[i] = world[i]; last.pose[16 + i] = lens[i];
                }
                last.frame = frame;
                return same;
            },

            _updateFull(renderer, scene, camera, ms, planes, full) {
                const T = root.THREE, M = R.Mirrors;
                const size = renderer.getDrawingBufferSize(this._size || (this._size = new T.Vector2()));
                // (The tiles side by side stay within the widest texture every GPU has, 8192.)
                let height = Math.max(16, Math.min(this.MOST_HEIGHT, Math.round(size.y)));
                let width = Math.round(height * (camera.aspect || size.x / size.y));
                const widest = Math.floor(8192 / this.COLS);
                if (width > widest) { height = Math.max(16, Math.round(height * widest / width)); width = widest; }
                this._ensure(width, height, this.COLS, this.ROWS);
                const budget = full ? this._budgetNow() : 2;
                const deepest = full && planes.some(plane => plane.box) ? R.MIRROR_DEPTH + 1 : 1;
                this._capture(renderer, scene, camera, ms, planes, false, () => {
                    const top = M.plan(camera, planes, budget, deepest);
                    let drawn = 0;
                    const free = [];
                    for (let i = this.COLS * 2 - 1; i >= 0; i--) free.push(i);
                    const from = performance.now();
                    if (deepest > 1 && planes.length > 1) drawn += this._covers(renderer, scene, camera, planes);
                    else this._last = null;
                    const draw = node => {
                        for (const child of node.children) draw(child);
                        node.rect = null;
                        node.tile = free.length ? free.pop() : -1;
                        if (node.tile < 0) return;
                        this._read(node.children, R.MIRROR_BOUNCE_GAIN, node.plane, node.camera);
                        this._draw(renderer, scene, node, node.tile, node.area);
                        for (const child of node.children) if (child.tile >= 0) free.push(child.tile);
                        drawn++;
                    };
                    for (const node of top) draw(node);
                    this._read(top, 1);
                    if (drawn) this._weigh((performance.now() - from) / drawn);
                });
            },

            /** How many pictures this frame may draw: what DRAWS_MS holds at the going price, moved seldom so none comes and goes. */
            _budgetNow() {
                if (++this._sinceBudget >= 60 && this._drawMs > 0) {
                    this._sinceBudget = 0;
                    const fits = this.DRAWS_MS / this._drawMs;
                    if (fits < this._budget) this._budget = Math.max(2, Math.floor(fits));
                    else if (fits >= this._budget + 1.5) this._budget = Math.min(this.MOST_DRAWS, this._budget + 1);
                }
                return this._budget;
            },

            _weigh(ms) {
                const sample = Math.min(ms, 10);
                this._drawMs = this._drawMs > 0 ? this._drawMs + (sample - this._drawMs) * 0.05 : sample;
            },

            /**
             * What the next draw reads: `nodes`' pictures, one a slot; then, for a picture of `own` from `eye`, the whole
             * pictures of the other mirrors it shows (`_covers`).
             */
            _read(nodes, gain, own, eye) {
                const sn = WGPU.SceneNodes, slots = sn.mirrors;
                let used = 0;
                const give = (on, normal, d, matrix, rect) => {
                    const slot = slots[used++];
                    slot.on.value = on;
                    slot.plane.value.set(normal.x, normal.y, normal.z, d);
                    slot.mat.value.copy(matrix);
                    slot.rect.value.copy(rect);
                };
                for (const node of nodes) if (node.rect && used < slots.length) give(1.0, node.plane.normal, node.plane.d, node.matrix, node.rect);
                if (own && this._last) {
                    const T = root.THREE, M = R.Mirrors;
                    const S = this._feed || (this._feed = { at: new T.Vector3(), frustum: new T.Frustum(), matrix: new T.Matrix4() });
                    const same = (a, b) => a.normal.dot(b.normal) > 0.999 && Math.abs(a.d - b.d) < 0.05;
                    S.at.setFromMatrixPosition(eye.matrixWorld);
                    S.frustum.setFromProjectionMatrix(S.matrix.multiplyMatrices(eye.userData.rrPlainProjection || eye.projectionMatrix, eye.matrixWorldInverse));
                    for (const cover of this._last) {
                        if (used >= slots.length) break;
                        if (!cover.rect || same(cover, own) || S.at.dot(cover.normal) - cover.d <= 0.01) continue;
                        if (!S.frustum.intersectsBox(cover.box) || !M.beyond(cover.box, own)) continue;
                        if (nodes.some(node => node.rect && same(node.plane, cover))) continue;
                        give(2.0, cover.normal, cover.d, cover.matrix, cover.rect);
                    }
                }
                for (let i = used; i < slots.length; i++) slots[i].on.value = 0.0;
                sn.mirrorGain.value = gain;
            },

            /**
             * Each mirror's whole picture, small (`Mirrors.coverCamera`), a few a frame in turn: what a reflection too deep
             * to be drawn reads, as on WebGL (MIRROR_FEEDBACK). It holds the other mirrors' own, so each round adds a
             * reflection and two facing mirrors repeat without end. The room's capture stood there, a blur without people.
             */
            _covers(renderer, scene, camera, planes) {
                const T = root.THREE, M = R.Mirrors, held = this._last || [];
                const most = this.COLS * 2, next = [];
                for (const plane of M.largest(planes.filter(plane => plane.box), most)) {
                    let cover = held.find(old => old.normal.dot(plane.normal) > 0.999 && Math.abs(old.d - plane.d) < 0.05);
                    if (!cover) cover = { normal: plane.normal.clone(), d: plane.d, rect: null, matrix: new T.Matrix4(), camera: new T.PerspectiveCamera(), at: -1, place: -1 };
                    cover.plane = plane;
                    cover.box = plane.coverBox || plane.box;
                    next.push(cover);
                }
                const taken = new Set(next.map(cover => cover.place));
                for (const cover of next) if (cover.place < 0) { let place = 0; while (taken.has(place)) place++; cover.place = place; taken.add(place); }
                this._last = next;
                this._coverTurn = (this._coverTurn || 0) + 1;
                let drawn = 0;
                for (const cover of next.slice().sort((a, b) => a.at - b.at).slice(0, this.COVERS_A_FRAME)) {
                    const matrix = this._coverMatrix || (this._coverMatrix = new T.Matrix4());
                    const size = M.coverCamera(camera, cover.plane, cover.camera, matrix);
                    cover.at = this._coverTurn;
                    if (!size) continue;
                    const width = Math.min(this._target.width, size.width), height = Math.min(this._target.height >> 1, size.height);
                    this._read([], R.MIRROR_BOUNCE_GAIN, cover.plane, cover.camera);
                    // (A lens made for depth from -1 to 1: here it goes from 0 to 1.)
                    const cam = cover.camera, e = cam.projectionMatrix.elements;
                    if (renderer.coordinateSystem === T.WebGPUCoordinateSystem) for (let c = 2; c < 16; c += 4) e[c] = (e[c] + e[c + 1]) * 0.5;
                    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
                    cam.coordinateSystem = renderer.coordinateSystem;
                    cover.matrix.copy(matrix);
                    // Two to a tile, in the row below the view's own pictures.
                    const x = (cover.place % this.COLS) * this._target.width, y = 2 * this._target.height + Math.floor(cover.place / this.COLS) * (this._target.height >> 1);
                    this._render(renderer, scene, cover, width, height, x, y);
                    drawn++;
                }
                return drawn;
            },

            /**
             * A weak GPU's mirrors: two small pictures, one drawn a frame at most, a few times a second, each staying with
             * its wall, so dense rooms and ships do not double the frame's work.
             */
            _updateWeak(renderer, scene, camera, ms, planes, frame) {
                this._ensure(this.WEAK_SIZE, this.WEAK_SIZE, this.WEAK_SLOTS, 1);
                const T = root.THREE, M = R.Mirrors, slots = this._slots || (this._slots = []);
                const same = (slot, plane) => slot.plane.normal.dot(plane.normal) > 0.999 && Math.abs(slot.plane.d - plane.d) < 0.05;
                const wanted = planes.slice(0, this.WEAK_SLOTS);
                for (let i = 0; i < this.WEAK_SLOTS; i++) if (slots[i] && !wanted.some(plane => same(slots[i], plane))) slots[i] = null;
                for (const plane of wanted) {
                    const held = slots.find(slot => slot && same(slot, plane));
                    if (held) { held.plane = plane; continue; }
                    let free = 0;
                    while (slots[free]) free++;
                    slots[free] = { plane, tile: free, at: -999, rect: null, matrix: new T.Matrix4(), camera: new T.PerspectiveCamera(), depth: 1 };
                }
                const live = slots.filter(Boolean);
                let due = live;
                if (!WGPU.isEditor() && frame > 0) {
                    const p = camera.position, q = camera.quaternion, player = root.$gamePlayer || null;
                    const sig = [p.x * 50, p.y * 50, p.z * 50, q.x * 500, q.y * 500, q.z * 500, q.w * 500, player ? (player._realX || 0) * 20 : 0, player ? (player._realY || 0) * 20 : 0].map(Math.round).join();
                    const still = sig === this._lastCamSig, W = WGPU.Warmup;
                    this._lastCamSig = sig;
                    // Never two first pictures on one frame (a 200 ms spike coming up to a mirror), and no picture on a
                    // frame that compiled a shader or drew the lamps' shadows.
                    const fresh = live.find(slot => slot.at < 0);
                    if (fresh) due = [fresh];
                    else if ((W && W._lastLiveCompileFrame === frame) || (WGPU.Shadows && WGPU.Shadows._lastShadowRenderFrame === frame)) due = [];
                    else {
                        const warming = !!(W && ((W._rtWarmQueue && W._rtWarmQueue.length > 0) || (W._compilingRtPipes && W._compilingRtPipes.size > 0)));
                        const wait = still ? (warming ? 6 : 8) : 4;
                        const old = live.filter(slot => frame - slot.at >= wait || frame < slot.at).sort((a, b) => a.at - b.at);
                        due = old.slice(0, 1);
                    }
                }
                if (!due.length) { this._read(live, 1); return; }
                this._capture(renderer, scene, camera, ms, wanted, !WGPU.isEditor(), () => {
                    this._read([], 1);
                    for (const slot of due) {
                        if (!M.reflect(camera, slot.plane.normal, slot.plane.point, slot.camera, slot.matrix)) continue;
                        this._draw(renderer, scene, slot, slot.tile, null, WGPU.isEditor() || !slot.plane.box ? 0 : 36);
                        slot.at = frame;
                    }
                    this._read(live, 1);
                });
            },

            /** Run `draw` with the scene as a mirror sees it, then put everything back. */
            _capture(renderer, scene, camera, ms, planes, light, draw) {
                const M = R.Mirrors, previous = renderer.getRenderTarget();
                const face = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
                const mip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
                const objectFn = typeof renderer.getRenderObjectFunction === "function" ? renderer.getRenderObjectFunction() : null;
                this._capturing = true;
                // Who stands in the glass, as on WebGL (`Reactor3D.prepareMirrors`): the party hidden only from a
                // first-person eye is in its mirrors, a crowd past the nearest few is not, and no head leans through.
                const shown = typeof ms.mirrorOnlyHidden === "function" ? ms.mirrorOnlyHidden() : [];
                const hidden = [];
                const hide = object => { if (object && object.visible) { object.visible = false; hidden.push(object); } };
                let moved = null;
                for (const object of shown) object.visible = true;
                try {
                    for (const object of typeof ms.mirrorHidden === "function" ? ms.mirrorHidden(camera) : []) hide(object);
                    // What no water picture shows: the sheets and the grass, left out of every picture while one is drawn.
                    const water = planes.some(plane => !plane.box);
                    if (water) for (const mesh of ms._waterMeshes || []) hide(mesh);
                    if (water || light) for (const child of scene.children) {
                        const name = child.name || "", data = child.userData || {};
                        if ((water && (name === "water" || name === "foliage" || data.water || data.rrWater || data.rrFoliageGroup))
                            || (light && (name === "wgpu-light-haze" || name === "wgpu-light-cores" || name === "light-bodies"))) hide(child);
                    }
                    if (typeof ms.mirrorBodies === "function") moved = M.clearOfGlass(planes, ms.mirrorBodies());
                    draw();
                } catch (error) {
                    this._enabled = false;
                    console.warn("RPG Reactor WebGPU PlanarMirror disabled:", error);
                } finally {
                    if (moved) M.restoreBodies(moved);
                    for (const object of hidden) object.visible = true;
                    for (const object of shown) object.visible = false;
                    if (typeof renderer.setRenderObjectFunction === "function") renderer.setRenderObjectFunction(objectFn);
                    this._capturing = false;
                    renderer.setRenderTarget(previous, face, mip);
                    if (!this._enabled) this.off();
                }
            },

            /**
             * One picture: the scene from `node.camera` (an eye `Mirrors.reflect` placed), `area` of the view (-1 to 1, all of
             * it when null), into `tile`. Sets the node's lookup (`matrix`, `rect`). `reach`: how far past the glass it shows.
             */
            _draw(renderer, scene, node, tile, area, reach) {
                const T = root.THREE, M = R.Mirrors, cam = node.camera, target = this._target;
                const S = this._scratch || (this._scratch = { plane: new T.Plane(), clip: new T.Vector4(), q: new T.Vector4(),
                    bias: new T.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1) });
                const width = target.width, height = target.height;
                node.rect = null;
                const part = area ? M.pixelArea(area, width, height) : null;
                if (part && !(part.w > 0 && part.h > 0)) return;
                const w = part ? part.w : width, h = part ? part.h : height;
                // The view's own lens, narrowed to the part drawn.
                cam.coordinateSystem = renderer.coordinateSystem;
                cam.projectionMatrix.copy(cam.userData.rrPlainProjection);
                const e = cam.projectionMatrix.elements;
                if (reach > 0) {
                    const far = Math.min(cam.far, Math.max(reach, cam.position.dot(node.plane.normal) * -1 + node.plane.d + reach));
                    e[10] = -far / (far - cam.near); e[14] = -far * cam.near / (far - cam.near);
                }
                if (part) {
                    const cx = (2 * part.x + w) / width - 1, cy = (2 * part.y + h) / height - 1, sx = width / w, sy = height / h;
                    for (let c = 0; c < 16; c += 4) { e[c] = (e[c] - cx * e[c + 3]) * sx; e[c + 1] = (e[c + 1] - cy * e[c + 3]) * sy; }
                }
                node.matrix.copy(S.bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
                // The near plane laid on the glass (depth from 0 to 1 here): what stands behind it is not drawn.
                S.plane.setFromNormalAndCoplanarPoint(node.plane.normal, node.plane.point).applyMatrix4(cam.matrixWorldInverse);
                S.clip.set(S.plane.normal.x, S.plane.normal.y, S.plane.normal.z, S.plane.constant);
                S.q.set((Math.sign(S.clip.x) + e[8]) / e[0], (Math.sign(S.clip.y) + e[9]) / e[5], -1.0, (1.0 + e[10]) / e[14]);
                const dotQ = S.clip.dot(S.q);
                if (Math.abs(dotQ) > 1e-5) {
                    const k = 1.0 / dotQ;
                    e[2] = S.clip.x * k; e[6] = S.clip.y * k; e[10] = S.clip.z * k + 0.002; e[14] = S.clip.w * k;
                }
                cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
                this._render(renderer, scene, node, w, h, (tile % this._cols) * width, Math.floor(tile / this._cols) * height);
            },

            /** The scene from `node.camera` as it stands, `w` by `h` pixels, copied to `x`, `y` of the shared picture (`node.rect`). */
            _render(renderer, scene, node, w, h, x, y) {
                const T = root.THREE, cam = node.camera, target = this._target;
                renderer.initTexture(this._atlas.texture);
                target.viewport.set(0, 0, w, h);
                target.scissor.set(0, 0, w, h);
                renderer.setRenderTarget(target);
                // What the mirror's eye cannot see is left out of its picture, as on WebGL.
                const draw = () => {
                    const holders = R.FrustumCullHolders ? R.FrustumCullHolders.begin(scene, cam) : 0;
                    const bodies = R.InstanceCull ? R.InstanceCull.hide(scene, cam) : null;
                    try { renderer.render(scene, cam); } finally {
                        if (bodies) R.InstanceCull.show(bodies);
                        if (holders) R.FrustumCullHolders.end();
                    }
                };
                if (typeof R.withSkyAt === "function") R.withSkyAt(scene, cam.position, draw); else draw();
                const backend = renderer.backend, from = backend.get(target.texture), to = backend.get(this._atlas.texture);
                if (!from || !from.texture || !to || !to.texture) return;
                const encoder = backend.device.createCommandEncoder({ label: "rrMirrorCopy" });
                encoder.copyTextureToTexture({ texture: from.texture }, { texture: to.texture, origin: { x, y, z: 0 } }, { width: w, height: h, depthOrArrayLayers: 1 });
                backend.device.queue.submit([encoder.finish()]);
                node.rect = (node.rectKept || (node.rectKept = new T.Vector4())).set(x / this._atlas.width, y / this._atlas.height, w / this._atlas.width, h / this._atlas.height);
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
            _skyOutFn: null,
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
                                m.__rrHasArrTex = !!(m._rrPieceMaps || m._rrPieceUvTex || m._rrLTable || m._rrGArray || m._rrGSplat || m._rrClothTex);
                            }
                            const ren = nodeFrame.renderer;
                            const outT = ren._renderTarget !== null ? ren._renderTarget : null;
                            const attrs = renderObject._geometries && renderObject._geometries.attributes;
                            const dispVer = ((attrs ? (attrs.disposeVersion | 0) : 0) + (WGPU._drawnTexGen | 0)) | 0;
                            const g = renderObject.geometry;
                            const gId = g ? g.id : 0;
                            const idx = m.wireframe ? renderObject.getIndex() : (g ? g.index : null);
                            const idxVer = idx ? (idx.version | 0) : 0;
                            const ga = g && g.attributes;
                            const pos = ga ? ga.position : null;
                            const attrVer = ((pos ? pos.version : 0) + (ga && ga.normal ? ga.normal.version : 0)
                                + (ga && ga.color ? ga.color.version : 0) + (ga && ga.uv ? ga.uv.version : 0)
                                + (ga && ga.uvBounds ? ga.uvBounds.version : 0)) | 0;
                            const dynVer = m.__rrDynVer | 0;
                            const rid = nodeFrame.renderId;
                            // Ultra-fast O(1) static & static-bundle path: integer/ref checks, ZERO WeakMap.get(), ZERO matrixWorld math!
                            // Tracks idx ref/ver, pos/attr versions, map-shift worldGen, and exact shared NodeUniformsGroup binding identity!
                            const wGen = o ? (o.__rrWorldGen | 0) : 0;
                            if (o && rd.__rrStaticOk && (o.static || (renderObject.bundle && renderObject.bundle.static))) {
                                if (rd.__rrWorldGen === wGen && rd.__rrOutT === outT && rd.__rrDispVer === dispVer && rd.__rrDynVer === dynVer
                                    && rd.__rrGeoId === gId && rd.__rrIdxRef === idx && rd.__rrIdxVer === idxVer
                                    && rd.__rrPosRef === pos && rd.__rrAttrVer === attrVer) {
                                    const mapTex = m.map;
                                    const mapOk = !mapTex || (rd.__rrMapId === mapTex.id && rd.__rrMapVer === mapTex.version);
                                    if (mapOk && (!m.__rrHasArrTex || rd.__rrArrVer === (((m._rrPieceMaps ? m._rrPieceMaps.version : 0) + (m._rrPieceDetails ? m._rrPieceDetails.version : 0) + (m._rrPieceUvTex ? m._rrPieceUvTex.version : 0) + (m._rrLTable ? m._rrLTable.version : 0) + (m._rrGArray ? m._rrGArray.version : 0) + (m._rrGDetail ? m._rrGDetail.version : 0) + (m._rrGSplat ? m._rrGSplat.version : 0)) | 0))
                                        && (!o.isInstancedMesh || (rd.__rrInstCnt === o.count && rd.__rrInstVer === (o.instanceMatrix ? o.instanceMatrix.version : 0) && rd.__rrInstColVer === (o.instanceColor ? o.instanceColor.version : 0)))) {
                                        return needsShared(this, rd, renderObject, rid);
                                    }
                                }
                            }
                            const mapTex = m.map;
                            const mapUvSig = mapTex && mapTex.offset && mapTex.repeat
                                ? (mapTex.offset.x * 19.3 + mapTex.offset.y * 23.7 + mapTex.repeat.x * 29.1 + mapTex.repeat.y * 31.9)
                                : 0;
                            const me = o && o.matrixWorld ? o.matrixWorld.elements : null;
                            const poseSig = (me
                                ? (me[0] + me[4] * 2.1 + me[5] * 3.3 + me[8] * 5.7 + me[10] * 7.1 + me[12] * 11.3 + me[13] * 13.7 + me[14] * 17.9)
                                : 0) + mapUvSig;
                            const instSig = (o && o.isInstancedMesh)
                                ? ((o.count * 31) ^ (o.instanceMatrix ? (o.instanceMatrix.version << 4) : 0) ^ (o.instanceColor ? (o.instanceColor.version << 9) : 0))
                                : 0;
                            const arrVer = m.__rrHasArrTex
                                ? (((m._rrPieceMaps ? m._rrPieceMaps.version : 0) + (m._rrPieceDetails ? m._rrPieceDetails.version : 0) + (m._rrPieceUvTex ? m._rrPieceUvTex.version : 0) + (m._rrLTable ? m._rrLTable.version : 0) + (m._rrGArray ? m._rrGArray.version : 0) + (m._rrGDetail ? m._rrGDetail.version : 0) + (m._rrGSplat ? m._rrGSplat.version : 0) + (m._rrClothTex ? m._rrClothTex.version : 0)) | 0)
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
                            rd.__rrWorldGen = wGen;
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
                // + back-face floor/wall occlusion + native 2x2 spotlight shadow atlas PCF for moving monitor arms/torches!)
                const spotDepthTex = WGPU.Shadows.spotDepthTexture();
                const weakSpotPcf = !!(R.isWeakGpu && R.isWeakGpu());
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
                        const invDist = TSL.inverseSqrt(max(d2, float(1e-6)));
                        const dist = d2.mul(invDist);
                        const dirFromL = d.mul(invDist);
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
                            const cone = dot(dirFromL, la.xyz);
                            fall.mulAssign(smoothstep(la.w, mix(la.w, float(1.0), float(0.35)), cone));
                            if (spotDepthTex) {
                                If(fall.greaterThan(float(0.0001)).and(sn.spotShadowCount.greaterThan(int(0))), () => {
                                    const sIdx = int(-1).toVar();
                                    const fIdx = float(idx);
                                    If(fIdx.sub(sn.spotShadowIdx.x).abs().lessThan(float(0.25)), () => { sIdx.assign(int(0)); })
                                    .ElseIf(fIdx.sub(sn.spotShadowIdx.y).abs().lessThan(float(0.25)), () => { sIdx.assign(int(1)); })
                                    .ElseIf(fIdx.sub(sn.spotShadowIdx.z).abs().lessThan(float(0.25)), () => { sIdx.assign(int(2)); })
                                    .ElseIf(fIdx.sub(sn.spotShadowIdx.w).abs().lessThan(float(0.25)), () => { sIdx.assign(int(3)); });
                                    If(sIdx.greaterThanEqual(int(0)), () => {
                                        const toL = dirFromL.negate();
                                        const nOffS = hasNorm.select(dot(n, toL).lessThan(float(0.0)).select(n.negate(), n), toL);
                                        const qPos = worldPos.add(nOffS.mul(float(0.055)));
                                        const sClip = sn.spotShadowMatrix.element(sIdx).mul(vec4(qPos, 1.0));
                                        If(sClip.w.greaterThan(float(0.001)), () => {
                                            const sNdc = sClip.xyz.div(sClip.w);
                                            const inSpot = sNdc.z.greaterThan(float(0.0)).and(sNdc.z.lessThan(float(1.0)))
                                                .and(sNdc.x.abs().lessThan(float(0.995))).and(sNdc.y.abs().lessThan(float(0.995)));
                                            If(inSpot, () => {
                                                const qx = sIdx.equal(int(1)).or(sIdx.equal(int(3))).select(float(0.5), float(0.0));
                                                const qy = sIdx.greaterThanEqual(int(2)).select(float(0.5), float(0.0));
                                                const lu = clamp(sNdc.x.mul(0.5).add(0.5), float(0.003), float(0.997));
                                                const lv = clamp(float(0.5).sub(sNdc.y.mul(0.5)), float(0.003), float(0.997));
                                                const auv = vec2(qx.add(lu.mul(0.5)), qy.add(lv.mul(0.5)));
                                                const zRef = sNdc.z.sub(float(0.0007));
                                                if (weakSpotPcf) {
                                                    fall.mulAssign(texture(spotDepthTex, auv).compare(zRef));
                                                } else {
                                                    const so = float(0.85 / WGPU.Shadows._spotSize);
                                                    const c0 = texture(spotDepthTex, auv).compare(zRef).mul(0.36);
                                                    const c1 = texture(spotDepthTex, auv.add(vec2(so.negate(), so.negate()))).compare(zRef)
                                                        .add(texture(spotDepthTex, auv.add(vec2(so, so.negate()))).compare(zRef))
                                                        .add(texture(spotDepthTex, auv.add(vec2(so.negate(), so))).compare(zRef))
                                                        .add(texture(spotDepthTex, auv.add(vec2(so, so))).compare(zRef)).mul(0.16);
                                                    fall.mulAssign(c0.add(c1));
                                                }
                                            });
                                        });
                                    });
                                });
                            }
                        });
                        If(fall.greaterThan(float(0.0001)), () => {
                            const toLight = dirFromL.negate();
                            const nl = dot(n, toLight);
                            const archFace = hasNorm.select(smoothstep(float(-0.12), float(0.08), nl), float(1.0));
                            const modelFace = float(0.3).add(float(0.7).mul(clamp(nl.add(0.5).div(1.5), float(0.0), float(1.0))));
                            contrib.assign(lc.rgb.mul(fall).mul(mix(archFace, modelFace, useFace)));
                        });
                    });
                    return contrib;
                });

                // What a placed model loses (Reactor3D.injectCutaway, injectDissolve), 1 where the pixel goes: under a
                // dissolve's front, over a battle's cut (a tree in the way of its units), and thinned with an ordered
                // dither in the sight line to the party. `cut` is the material's own: cut height, body, dissolve front.
                this._modelCutFn = Fn(([wp, faceN, cut, pixel]) => {
                    const gone = float(0.0).toVar();
                    If(wp.y.lessThan(cut.z), () => { gone.assign(float(1.0)); });
                    If(cut.y.lessThan(float(0.5)), () => {
                        If(wp.y.greaterThan(cut.x), () => { gone.assign(float(1.0)); });
                        const walked = TSL.abs(faceN.y).greaterThanEqual(float(0.55)).and(wp.y.lessThanEqual(sn.cutFocus.y.add(0.5)));
                        If(sn.cutRadius.greaterThan(float(0.0)).and(wp.y.greaterThan(sn.cutFocus.y.sub(0.85))).and(walked.not()), () => {
                            const sight = sn.cutFocus.sub(sn.cutEye);
                            const far = length(sight);
                            const dir = sight.div(max(far, float(0.001)));
                            const toHere = wp.sub(sn.cutEye);
                            const along = dot(toHere, dir);
                            const stop = sn.cutBattle.greaterThan(float(0.5)).select(float(R.CUTAWAY_BATTLE_ROOM || 0.6), float(R.CUTAWAY_PARTY_ROOM || 3.5));
                            If(far.greaterThan(float(0.001)).and(along.greaterThan(float(0.0))).and(along.lessThan(far.sub(stop)))
                                .and(wp.y.greaterThanEqual(sn.cutEye.y.add(dir.y.mul(along)).sub(0.6))), () => {
                                const off = length(toHere.sub(dir.mul(along)));
                                const thin = float(1.0).sub(smoothstep(sn.cutRadius.mul(0.6), sn.cutRadius, off)).mul(0.92);
                                const px = TSL.floor(pixel), a = TSL.mod(px.x, float(2.0)), b = TSL.mod(px.y, float(2.0));
                                const c = TSL.mod(TSL.floor(px.x.mul(0.5)), float(2.0)), d = TSL.mod(TSL.floor(px.y.mul(0.5)), float(2.0));
                                const cell = (u, v) => u.mul(2.0).add(v.mul(float(3.0).sub(u.mul(4.0))));
                                const bayer = cell(a, b).mul(4.0).add(cell(c, d)).add(0.5).div(16.0);
                                If(thin.greaterThan(float(0.0)).and(bayer.lessThan(thin)), () => { gone.assign(float(1.0)); });
                            });
                        });
                    });
                    return gone;
                });

                // What a building's piece loses, the same way: the columns between the eye and whoever stands behind
                // them go to the see-through copy (`ghost` 1 draws only those), and a house a Tactical battle has opened
                // is cut at its floors.
                this._pieceCutFn = Fn(([wp, faceN, ghost]) => {
                    const inWay = float(0.0).toVar(), gone = float(0.0).toVar();
                    If(sn.cutRadius.greaterThan(float(0.0)), () => {
                        Loop({ start: int(0), end: int(sn.cutFocusCount), type: "int", condition: "<" }, ({ i }) => {
                            const f = sn.cutParts.element(i);
                            const walked = TSL.abs(faceN.y).greaterThanEqual(float(0.55)).and(wp.y.lessThanEqual(f.y.add(0.5)));
                            If(wp.y.greaterThan(f.y.sub(1.4)).and(walked.not()), () => {
                                const sight = f.xz.sub(sn.cutEye.xz);
                                const far = length(sight);
                                const dir = sight.div(max(far, float(0.001)));
                                const toHere = wp.xz.sub(sn.cutEye.xz);
                                const along = dot(toHere, dir);
                                If(far.greaterThan(float(0.001)).and(along.greaterThan(float(0.0))).and(along.lessThan(far.sub(0.3))), () => {
                                    const share = along.div(far), off = length(toHere.sub(dir.mul(along)));
                                    const lineY = sn.cutEye.y.add(f.y.sub(sn.cutEye.y).mul(share));
                                    If(off.lessThan(sn.ghostWidth.mul(share)).and(lineY.sub(1.0).lessThan(f.y.add(3.5))), () => {
                                        inWay.assign(float(1.0));
                                        Break();
                                    });
                                });
                            });
                        });
                    });
                    If(int(sn.openCount).greaterThan(int(0)).and(wp.y.greaterThan(sn.openLow)), () => {
                        const at = wp.xz.sub(faceN.xz.mul(0.02));
                        const inside = b => at.x.greaterThanEqual(b.x).and(at.y.greaterThanEqual(b.y)).and(at.x.lessThanEqual(b.z)).and(at.y.lessThanEqual(b.w));
                        If(inside(sn.openAll), () => {
                            const top = float(1e9).toVar();
                            const openBox = i => sn.cutParts.element(i.add(int(R.CUTAWAY_FOCI)));
                            const openTop = i => sn.cutParts.element(i.div(int(4)).add(int(R.CUTAWAY_FOCI + R.CUTAWAY_OPENINGS))).element(i.mod(int(4)));
                            Loop({ start: int(0), end: int(sn.openFeet), type: "int", condition: "<" }, ({ i }) => {
                                If(inside(openBox(i)), () => { top.assign(min(top, openTop(i))); });
                            });
                            If(top.lessThan(float(1e8)), () => {
                                Loop({ start: int(sn.openFeet), end: int(sn.openCount), type: "int", condition: "<" }, ({ i }) => {
                                    If(inside(openBox(i)), () => { top.assign(min(top, openTop(i))); });
                                });
                                If(wp.y.greaterThan(top), () => { gone.assign(float(1.0)); });
                            });
                        });
                    });
                    return max(gone, ghost.greaterThan(float(0.5)).select(float(1.0).sub(inWay), inWay));
                });

                // A model's normal as its light reads it: turned to the eye, so a double-sided leaf or cloth, or a file whose
                // faces are wound the other way, is lit from the side seen (Reactor3D.faceGlsl).
                this._faceNormalFn = Fn(([wp, n]) => dot(n, TSL.cameraPosition.sub(wp)).lessThan(float(0.0)).select(n.negate(), n));

                // That normal bent by a normal map's texel, on a surface with no tangents (Reactor3D.PERTURB_NORMAL_GLSL).
                this._bumpFn = Fn(([n, texel, at, scale]) => {
                    const q0 = TSL.dFdx(positionWorld), q1 = TSL.dFdy(positionWorld), st0 = TSL.dFdx(at), st1 = TSL.dFdy(at);
                    const q1p = TSL.cross(q1, n), q0p = TSL.cross(n, q0);
                    const t = q1p.mul(st0.x).add(q0p.mul(st1.x)), b = q1p.mul(st0.y).add(q0p.mul(st1.y));
                    const det = max(dot(t, t), dot(b, b));
                    const k = det.equal(float(0.0)).select(float(0.0), TSL.inverseSqrt(max(det, float(1e-30))));
                    const m = texel.mul(2.0).sub(1.0);
                    return normalize(t.mul(m.x.mul(scale.x).mul(k)).add(b.mul(m.y.mul(scale.y).mul(k))).add(n.mul(m.z)));
                });

                // A hair strand's two-lobe sheen over its light (Reactor3D.injectSurfaceGlow), the strand running as its
                // picture's v does.
                this._hairFn = Fn(([n0, at, tint, sunVis]) => {
                    const h = R.HAIR_SHEEN, q0 = TSL.dFdx(positionWorld), q1 = TSL.dFdy(positionWorld), s0 = TSL.dFdx(at), s1 = TSL.dFdy(at);
                    const v = normalize(TSL.cameraPosition.sub(positionWorld));
                    const n = dot(n0, v).lessThan(float(0.0)).select(n0.negate(), n0);
                    const turn = s0.x.mul(s1.y).sub(s1.x.mul(s0.y)).lessThan(float(0.0)).select(float(-1.0), float(1.0));
                    const along = q1.mul(s0.x).sub(q0.mul(s1.x)).mul(turn);
                    const flat = along.sub(n.mul(dot(along, n))), size = dot(flat, flat);
                    const strand = flat.mul(TSL.inverseSqrt(max(size, float(1e-20))));
                    const lit = sn.keyIsSun.greaterThan(float(0.5)).and(dot(sn.keyColor, sn.keyColor).greaterThan(float(0.0)));
                    const light = lit.select(vec3(sn.keyColor).mul(sunVis), vec3(sn.ambient).mul(0.6));
                    const half = normalize(sn.keyDir.add(v));
                    const lobe = (shift, sharp) => {
                        const d = dot(normalize(strand.add(n.mul(shift))), half);
                        return TSL.pow(sqrt(max(float(0.0), float(1.0).sub(d.mul(d)))), float(sharp));
                    };
                    const facing = clamp(dot(n, sn.keyDir).mul(0.5).add(0.5), float(0.0), float(1.0));
                    const sheen = mix(vec3(1.0), tint, float(0.5)).mul(lobe(h.shift, h.sharp).mul(h.primary)).add(tint.mul(lobe(-h.shift, h.soft).mul(h.secondary)));
                    return light.mul(facing).mul(sheen).mul(size.greaterThan(float(1e-14)).select(float(1.0), float(0.0)));
                });

                // A person's clothes: the ambient shaped, the weave's relief and a small highlight on it (Reactor3D.injectCloth).
                this._clothFn = Fn(([bent, n0, lit, smooth, map, mean, sunVis]) => {
                    const c = R.CLOTH, away = TSL.cameraPosition.sub(positionWorld).toVar(), dist = TSL.length(away).toVar(), v = away.div(max(dist, float(1e-4))).toVar();
                    const patches = clamp(dist.div(c.far), float(0.3), float(1.0)).mul(c.patches);
                    const sun = sn.keyIsSun.greaterThan(float(0.5)).select(vec3(sn.keyColor).mul(sunVis), vec3(0.0)).toVar();
                    const n1 = normalize(n0), n = dot(n1, v).lessThan(float(0.0)).select(n1.negate(), n1).toVar();
                    const to = normalize(v.add(vec3(0.45, 0.8, 0.0))).toVar(), relief = dot(bent.sub(n), to).toVar();
                    const d = clamp(dot(n, to), float(0.0), float(1.0)).toVar();
                    const e = float(1.0).sub(clamp(dot(n, v), float(0.0), float(1.0))).toVar();
                    const g = clamp(d.add(relief.mul(c.bend)), float(0.0), float(1.0));
                    const g2 = g.mul(g).toVar(), g4 = g2.mul(g2).toVar(), g8 = g4.mul(g4).toVar();
                    const a = dot(sn.ambient, vec3(0.333)).toVar(), share = a.div(max(a.add(dot(sun, vec3(0.333))), float(1e-4)));
                    const shine = smooth.mul(c.glint).mul(float(1.0).sub(map.y).mul(c.gloss).add(1.0)).mul(map.x).mul(g8).mul(g8);
                    return lit.mul(mix(float(1.0), d.mul(d).mul(c.range).add(c.low), share))
                        .mul(clamp(relief.mul(c.relief).add(1.0), float(0.3), float(2.2))).mul(mix(float(1.0), map.x, float(c.cavity)))
                        .mul(mean.sub(map.y).mul(patches).add(1.0))
                        .add(vec3(sn.ambient).add(sun).mul(shine.add(e.mul(e).mul(e).mul(c.edge))));
                });

                // A material's own relief and sheen (Reactor3D.DETAIL_FUNCTIONS_GLSL): the way to the key light, one
                // projection's normal-map texel laid onto the surface, and its colour shaded by the two.
                this._toKey = at => sn.keyAt.w.greaterThan(float(0.5)).select(normalize(sn.keyAt.xyz.sub(at)), normalize(sn.keyAt.xyz));
                this._detailAxis = (texel, n, axis, strength) => {
                    const t = texel.xyz.mul(2.0).sub(1.0), flat = t.xy.mul(strength), up = TSL.abs(t.z);
                    if (axis === 0) { const b = flat.add(n.zy); return vec3(up.mul(n.x), b.y, b.x); }
                    if (axis === 1) { const b = flat.add(n.xz); return vec3(b.x, up.mul(n.y), b.y); }
                    return vec3(flat.add(n.xy), up.mul(n.z));
                };
                this._detailShadeFn = Fn(([colour, ng, nd, rough, at, params]) => {
                    const v = normalize(TSL.cameraPosition.sub(at)), l = this._toKey(at);
                    const lg = max(dot(ng, l), float(0.0)), ln = max(dot(nd, l), float(0.0));
                    const out = vec3(colour).mul(ln.mul(0.55).add(0.45).div(lg.mul(0.55).add(0.45))).toVar();
                    const smooth = params.y.mul(float(1.0).sub(rough));
                    If(smooth.greaterThan(float(0.002)), () => {
                        const spec = TSL.pow(max(dot(nd, normalize(l.add(v))), float(0.0)), mix(float(8.0), float(64.0), smooth)).mul(ln);
                        const fres = TSL.pow(float(1.0).sub(max(dot(nd, v), float(0.0))), float(5.0)).mul(0.96).add(0.04);
                        const sky = vec3(sn.ambient).div(max(max(sn.ambient.x, max(sn.ambient.y, sn.ambient.z)), float(0.001)));
                        out.assign(mix(out, sky.mul(0.75), clamp(fres.mul(params.z).mul(smooth), float(0.0), float(0.6))));
                        out.addAssign(vec3(spec.mul(smooth).mul(0.4)));
                    });
                    return out;
                });
                // Laid from three sides by world place (`read(coords)` a texel, `at` in repeats, `w` the sides' shares).
                this._detailSides = (colour, read, at, n, w, params) => {
                    const turned = dot(n, TSL.cameraPosition.sub(positionWorld)).lessThan(float(0.0)).select(n.negate(), n).toVar();
                    const x = read(at.zy).toVar(), y = read(at.xz).toVar(), z = read(at.xy).toVar();
                    const sum = this._detailAxis(x, turned, 0, params.x).mul(w.x).add(this._detailAxis(y, turned, 1, params.x).mul(w.y))
                        .add(this._detailAxis(z, turned, 2, params.x).mul(w.z));
                    return this._detailShadeFn(colour, turned, normalize(sum), x.w.mul(w.x).add(y.w.mul(w.y)).add(z.w.mul(w.z)), positionWorld, params);
                };
                // On a flat face, by its picture's own coordinates: which way the face looks says how the picture was laid.
                this._detailFace = (colour, texel, n, params) => {
                    const a = TSL.abs(n), c = vec4(texel).toVar();
                    const bent = a.y.greaterThanEqual(a.x).and(a.y.greaterThanEqual(a.z)).select(this._detailAxis(c, n, 1, params.x),
                        a.x.greaterThanEqual(a.z).select(this._detailAxis(c, n, 0, params.x), this._detailAxis(c, n, 2, params.x)));
                    return this._detailShadeFn(colour, n, normalize(bent), c.w, positionWorld, params);
                };
                // The face's own facing, toward the eye, from the screen's derivatives (taken where every pixel runs).
                this._flatFace = () => {
                    const n = normalize(TSL.cross(TSL.dFdx(positionWorld), TSL.dFdy(positionWorld)));
                    return dot(n, TSL.cameraPosition.sub(positionWorld)).lessThan(float(0.0)).select(n.negate(), n);
                };

                // A variant's colour adjustment of a texel (Reactor3D.LOOK_GLSL).
                this._lookFn = Fn(([linear, lookA, lookB]) => {
                    const c = TSL.pow(max(linear, vec3(0.0)), vec3(1.0 / 2.2));
                    const hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), l = hi.add(lo).mul(0.5), d = hi.sub(lo);
                    const some = max(d, float(1e-5)), grey = d.lessThan(float(1e-5));
                    const s = grey.select(float(0.0), d.div(max(float(1.0).sub(TSL.abs(l.mul(2.0).sub(1.0))), float(1e-5))));
                    const h = grey.select(float(0.0), hi.equal(c.r).select(TSL.mod(c.g.sub(c.b).div(some).add(6.0), float(6.0)),
                        hi.equal(c.g).select(c.b.sub(c.r).div(some).add(2.0), c.r.sub(c.g).div(some).add(4.0))).div(6.0));
                    const rgb = (hue, sat, light) => {
                        const k = TSL.mod(vec3(0.0, 8.0, 4.0).add(hue.mul(12.0)), vec3(12.0));
                        return light.sub(sat.mul(min(light, float(1.0).sub(light))).mul(max(vec3(-1.0), min(min(k.sub(3.0), vec3(9.0).sub(k)), vec3(1.0)))));
                    };
                    const light = clamp(l.add(lookA.z.mul(lookA.z.greaterThan(float(0.0)).select(float(1.0).sub(l), l))), float(0.0), float(1.0));
                    const colored = mix(c, rgb(lookB.x, lookB.y, light), lookA.y);
                    const turned = clamp(rgb(TSL.fract(h.add(lookB.x).add(1.0)), clamp(s.mul(lookB.y), float(0.0), float(1.0)), l).mul(lookB.z), vec3(0.0), vec3(1.0));
                    return TSL.pow(max(lookA.x.lessThan(float(1.5)).select(colored, turned), vec3(0.0)), vec3(2.2));
                });

                // Per-model stylized shading (`model.json` -> `shading: "toon" | "ps2"`):
                //   1 = Anime Toon (2-band cel shading, cool-shifted cel shadows, Fresnel rim highlight,
                //       and zero-draw-call grazing silhouette ink contour).
                //   2 = PS2 Retro (crisp 4-step quantized lighting, 4x4 Bayer ordered color dithering,
                //       and subtle cool retro rim glint).
                this._stylizeFn = Fn(([litRgb, worldPos, worldN, mode]) => {
                    const out = vec3(litRgb).toVar();
                    If(mode.greaterThan(float(0.5)), () => {
                        const nLen2 = dot(worldN, worldN);
                        const nSafe = nLen2.greaterThan(float(1e-6)).select(worldN.mul(TSL.inverseSqrt(max(nLen2, float(1e-6)))), vec3(0.0, 1.0, 0.0));
                        const viewDir = normalize(TSL.cameraPosition.sub(worldPos));
                        const ndv = clamp(TSL.abs(dot(nSafe, viewDir)), float(0.0), float(1.0));
                        const lum = dot(out, vec3(0.299, 0.587, 0.114));
                        const keyDir = this._toKey(worldPos);
                        const ndl = dot(nSafe, keyDir).mul(0.5).add(0.5);
                        If(mode.lessThan(float(1.5)), () => {
                            const band = smoothstep(float(0.42), float(0.52), ndl);
                            const hi = smoothstep(float(0.84), float(0.91), ndl).mul(0.11);
                            const gain = mix(float(0.62), float(1.14), band).add(hi);
                            const shadeTint = mix(vec3(0.85, 0.88, 1.09), vec3(1.0, 1.0, 1.0), band);
                            const cel = out.mul(gain).mul(shadeTint).toVar();
                            const rim = TSL.pow(float(1.0).sub(ndv), float(3.2)).mul(smoothstep(float(0.30), float(0.65), ndl)).mul(0.32);
                            cel.addAssign(vec3(rim).mul(max(lum, float(0.25))));
                            const ink = smoothstep(float(0.11), float(0.26), ndv);
                            out.assign(cel.mul(mix(float(0.18), float(1.0), ink)));
                        }).Else(() => {
                            const qBand = TSL.floor(clamp(ndl, float(0.0), float(1.0)).mul(3.5).add(0.5)).div(3.5);
                            const retro = out.mul(mix(float(1.0), mix(float(0.58), float(1.18), qBand), float(0.65))).toVar();
                            const rim2 = TSL.pow(float(1.0).sub(ndv), float(3.5)).mul(0.14);
                            retro.addAssign(vec3(0.75, 0.88, 1.05).mul(rim2).mul(max(lum, float(0.2))));
                            const sp = TSL.mod(TSL.floor(TSL.screenCoordinate.xy), float(4.0));
                            const a = TSL.mod(sp, float(2.0));
                            const b = TSL.floor(sp.mul(0.5));
                            const cell = (u, v) => u.mul(2.0).add(v.mul(float(3.0).sub(u.mul(4.0))));
                            const bayer = cell(a.x, a.y).mul(4.0).add(cell(b.x, b.y)).add(0.5).div(16.0).sub(0.5);
                            out.assign(clamp(retro.add(vec3(bayer.div(26.0))), vec3(0.0), vec3(2.0)));
                        });
                    });
                    return out;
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
                    // (A model's is turned to the eye already: _faceNormalFn.)
                    const n = useFace.greaterThan(float(0.5)).or(TSL.frontFacing).select(nSafe, nSafe.negate());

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

                // 9-tap Gaussian hardware-PCF split static (2048px) + dynamic (1536px/32-tile) sun shadow visibility
                // with RR_SUN_SMOOTH_BACK smooth back-facing rolloff (eliminates blocky morphing self-shadow acne on
                // actors' backs!) and soft non-blocky ground shadows.
                const depthTex = WGPU.Shadows.depthTexture();
                const dynDepthTex = WGPU.Shadows.dynDepthTexture();
                this._shadowFn = Fn(([worldPos, worldNormal, useFace]) => {
                    const visOut = float(1.0).toVar();
                    if (depthTex) {
                        If(sn.sunShadowEnabled.greaterThan(float(0.5)), () => {
                            const nLen2 = dot(worldNormal, worldNormal);
                            const hasN = nLen2.greaterThan(float(1e-6));
                            const nRaw = hasN.select(worldNormal.mul(TSL.inverseSqrt(max(nLen2, float(1e-6)))), sn.keyDir);
                            const nFront = useFace.greaterThan(float(0.5)).or(TSL.frontFacing).select(nRaw, nRaw.negate());
                            // RR_SUN_SMOOTH_BACK (matching WebGL2 reactor_3d_lighting.js): on curved character/model
                            // surfaces (useFace > 0.5), smoothly roll shadow visibility to 0 on faces turned away from
                            // the sun and apply slope-scaled outward normal bias (zero blocky head/back-shadow acne!).
                            const rrBack = float(1.0).toVar();
                            const nOff = vec3(nRaw).toVar();
                            const nSlope = float(1.0).toVar();
                            If(useFace.greaterThan(float(0.5)).and(hasN), () => {
                                const rrNdl = dot(nFront, sn.keyDir);
                                rrBack.assign(smoothstep(float(0.0), float(0.22), rrNdl));
                                nSlope.assign(float(1.65).sub(clamp(rrNdl, float(0.0), float(1.0)).mul(0.85)));
                                nOff.assign(nFront);
                            }).Else(() => {
                                nOff.assign(dot(nRaw, sn.keyDir).lessThan(float(0.0)).select(nRaw.negate(), nRaw));
                            });
                            If(rrBack.lessThanEqual(float(0.001)), () => {
                                visOut.assign(float(0.0));
                            }).Else(() => {
                                // 1. Static shadow map (trees, buildings, rocks, bushes, parked vehicles)
                                const qPos = worldPos.add(nOff.mul(sn.sunShadowNormalOffset.mul(nSlope)));
                                const clip = sn.sunShadowMatrix.mul(vec4(qPos, 1.0));
                                const ndc = clip.xyz.div(max(clip.w, float(1e-5)));
                                const suv = vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5)));
                                const edge = min(min(suv.x, float(1.0).sub(suv.x)), min(suv.y, float(1.0).sub(suv.y)));
                                const inBounds = edge.greaterThan(float(0.005))
                                    .and(ndc.z.greaterThan(float(0.0)))
                                    .and(ndc.z.lessThan(float(1.0)));
                                If(inBounds, () => {
                                    const o = float(1.25 / WGPU.Shadows._size);
                                    const d = float(0.95 / WGPU.Shadows._size);
                                    const zRef = ndc.z.sub(sn.sunShadowBias);
                                    const sC = texture(depthTex, suv).compare(zRef).mul(0.20);
                                    const sN = texture(depthTex, suv.add(vec2(float(0.0), o.negate()))).compare(zRef)
                                        .add(texture(depthTex, suv.add(vec2(float(0.0), o))).compare(zRef))
                                        .add(texture(depthTex, suv.add(vec2(o.negate(), float(0.0)))).compare(zRef))
                                        .add(texture(depthTex, suv.add(vec2(o, float(0.0)))).compare(zRef)).mul(0.12);
                                    const sD = texture(depthTex, suv.add(vec2(d.negate(), d.negate()))).compare(zRef)
                                        .add(texture(depthTex, suv.add(vec2(d, d.negate()))).compare(zRef))
                                        .add(texture(depthTex, suv.add(vec2(d.negate(), d))).compare(zRef))
                                        .add(texture(depthTex, suv.add(vec2(d, d))).compare(zRef)).mul(0.08);
                                    const vis = sC.add(sN).add(sD);
                                    const fade = smoothstep(float(0.005), float(0.15), edge);
                                    visOut.assign(mix(float(1.0), vis, fade));
                                });
                                // 2. Dynamic shadow map (skinned characters & moving vehicles, crisp 32-tile frustum)
                                // Static ground/walls are never rendered into dynDepthTex, so ground pixels (useFace < 0.5)
                                // need zero normal offset and minimal depth bias — grounding shadows directly at feet!
                                if (dynDepthTex) {
                                    If(sn.sunDynEnabled.greaterThan(float(0.5)).and(visOut.greaterThan(float(0.01))), () => {
                                        const isCharD = useFace.greaterThan(float(0.5));
                                        const dqPos = isCharD.select(worldPos.add(nOff.mul(sn.sunDynNormalOffset.mul(nSlope))), worldPos);
                                        const dClip = sn.sunDynMatrix.mul(vec4(dqPos, 1.0));
                                        const dNdc = dClip.xyz.div(max(dClip.w, float(1e-5)));
                                        const dUv = vec2(dNdc.x.mul(0.5).add(0.5), float(0.5).sub(dNdc.y.mul(0.5)));
                                        const dEdge = min(min(dUv.x, float(1.0).sub(dUv.x)), min(dUv.y, float(1.0).sub(dUv.y)));
                                        const dIn = dEdge.greaterThan(float(0.005))
                                            .and(dNdc.z.greaterThan(float(0.0)))
                                            .and(dNdc.z.lessThan(float(1.0)));
                                        If(dIn, () => {
                                            const o2 = float(1.25 / WGPU.Shadows._dynSize);
                                            const d2 = float(0.95 / WGPU.Shadows._dynSize);
                                            const dzRef = dNdc.z.sub(isCharD.select(float(0.00018), float(0.00004)));
                                            const dcC = texture(dynDepthTex, dUv).compare(dzRef).mul(0.20);
                                            const dcN = texture(dynDepthTex, dUv.add(vec2(float(0.0), o2.negate()))).compare(dzRef)
                                                .add(texture(dynDepthTex, dUv.add(vec2(float(0.0), o2))).compare(dzRef))
                                                .add(texture(dynDepthTex, dUv.add(vec2(o2.negate(), float(0.0)))).compare(dzRef))
                                                .add(texture(dynDepthTex, dUv.add(vec2(o2, float(0.0)))).compare(dzRef)).mul(0.12);
                                            const dcD = texture(dynDepthTex, dUv.add(vec2(d2.negate(), d2.negate()))).compare(dzRef)
                                                .add(texture(dynDepthTex, dUv.add(vec2(d2, d2.negate()))).compare(dzRef))
                                                .add(texture(dynDepthTex, dUv.add(vec2(d2.negate(), d2))).compare(dzRef))
                                                .add(texture(dynDepthTex, dUv.add(vec2(d2, d2))).compare(dzRef)).mul(0.08);
                                            const dVis = dcC.add(dcN).add(dcD);
                                            const dFade = smoothstep(float(0.005), float(0.14), dEdge);
                                            visOut.assign(min(visOut, mix(float(1.0), dVis, dFade)));
                                        });
                                    });
                                }
                                visOut.mulAssign(rrBack);
                            });
                        });
                    }
                    return visOut;
                });

                // 1-tap hardware-PCF split static + dynamic sun shadow visibility for swaying grass, water, & weak GPUs
                this._shadowFnFast = Fn(([worldPos, worldNormal, useFace]) => {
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
                                    const isCharF = useFace.greaterThan(float(0.5));
                                    const dqPos = isCharF.select(worldPos.add(sn.keyDir.mul(sn.sunDynNormalOffset)), worldPos);
                                    const dClip = sn.sunDynMatrix.mul(vec4(dqPos, 1.0));
                                    const dNdc = dClip.xyz.div(max(dClip.w, float(1e-5)));
                                    const dUv = vec2(dNdc.x.mul(0.5).add(0.5), float(0.5).sub(dNdc.y.mul(0.5)));
                                    const dEdge = min(min(dUv.x, float(1.0).sub(dUv.x)), min(dUv.y, float(1.0).sub(dUv.y)));
                                    const dIn = dEdge.greaterThan(float(0.005))
                                        .and(dNdc.z.greaterThan(float(0.0)))
                                        .and(dNdc.z.lessThan(float(1.0)));
                                    If(dIn, () => {
                                        const dzRef = dNdc.z.sub(isCharF.select(float(0.00018), float(0.00004)));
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
                // Screen tone ($gameScreen.tone(): grayscale, then an rgb offset) — skipped via uniform branch when neutral.
                // On the encoded picture, whose steps are those of the 2D tone filter: added to linear light, a tint of 60
                // came out as 133. A picture for the scene's own use (a mirror, the surroundings) is toned where it is shown.
                const toneOf = shown => If(sn.toneActive.greaterThan(float(0.5)), () => {
                    const gray = dot(shown, vec3(0.2125, 0.7154, 0.0721));
                    shown.assign(clamp(mix(shown, vec3(gray), clamp(sn.tone.w, 0.0, 1.0)).add(sn.tone.xyz), vec3(0.0), vec3(1.0)));
                });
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
                    const clamped = clamp(out, vec3(0.0), vec3(1.0)).toVar();
                    // Direct-to-swapchain IEC sRGB OETF (eliminates Three.js's extra 1080p offscreen RenderTarget + blit pass!)
                    If(sn.encodeSRGB.greaterThan(float(0.5)), () => {
                        const lo = clamped.mul(12.92);
                        const hi = TSL.pow(max(clamped, vec3(0.00001)), vec3(1.0 / 2.4)).mul(1.055).sub(0.055);
                        const sel = TSL.step(vec3(0.0031308), clamped);
                        clamped.assign(mix(lo, hi, sel));
                        toneOf(clamped);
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

                // The sky's: encoded and toned, with no light and no fog.
                this._skyOutFn = Fn(([rgb]) => {
                    const c = vec3(this._srgbOutFn(rgb)).toVar();
                    If(sn.encodeSRGB.greaterThan(float(0.5)), () => { toneOf(c); });
                    return c;
                });

                // Additive-blended fog + sRGB helper (exact WebGPU port of Reactor3D.applyAdditiveFog:
                // attenuates additive light pools / cores toward black (0,0,0) instead of mixing toward fogColor)
                this._addToneFn = Fn(([rgb, worldPos]) => {
                    const out = vec3(rgb).toVar();
                    If(sn.fogDensity.greaterThan(float(0.0)), () => {
                        const dist = length(worldPos.sub(TSL.cameraPosition));
                        const f = sn.fogDensity.mul(dist);
                        out.mulAssign(exp(f.mul(f).negate()));
                    });
                    If(sn.fogLinear.w.greaterThan(float(0.5)), () => {
                        const dist = length(worldPos.sub(TSL.cameraPosition));
                        const t = clamp(dist.sub(sn.fogLinear.x).div(max(sn.fogLinear.y.sub(sn.fogLinear.x), float(1.0))), float(0.0), float(1.0));
                        const smoothT = t.mul(t).mul(float(3.0).sub(t.mul(2.0)));
                        const curve = sn.fogLinear.w.greaterThan(float(1.5)).select(t, smoothT);
                        out.mulAssign(float(1.0).sub(curve.mul(sn.fogLinear.z)));
                    });
                    return this._srgbOutFn(out);
                });

                // Real-world CubeRenderTarget environment reflection (sky clouds, mountains, trees, buildings)
                // with seamless analytic sky/horizon/studio fallback while initial 6 faces fill or if disabled.
                WGPU.EnvProbe.ensure();
                const envCubeTex = WGPU.EnvProbe.texture();
                this._envFn = Fn(([refDir, roughness]) => {
                    const r = normalize(refDir);
                    const outEnv = vec3(0.0).toVar();
                    const evalFallback = () => {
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
                        return max(mix(studioEnv, outdoorEnv.mul(max(skyTint, vec3(ambLum))), sn.keyIsSun), studioEnv.mul(0.55));
                    };
                    if (!envCubeTex) return evalFallback();
                    If(sn.envProbeActive.greaterThan(float(0.5)), () => {
                        const sampled = TSL.cubeTexture(envCubeTex, r, clamp(roughness.mul(5.0), float(0.0), float(6.0))).rgb;
                        outEnv.assign(sampled);
                    }).Else(() => {
                        outEnv.assign(evalFallback());
                    });
                    return outEnv;
                });

                // PBR metallic & glossy shine response (matches Reactor3D.injectShine: Karis GGX environment BRDF +
                // sun/key GGX specular lobe + optional clearcoat + planar mirror reflection slots)
                const envFnRef = this._envFn;
                const mirrorTex = WGPU.PlanarMirror.sampleTexture();
                this._shineFn = Fn(([worldPos, worldNormal, albedo, litRgb, shineVec, shineTint, shineAlbedo, coatVec, shadowVis]) => {
                    const viewDir = normalize(TSL.cameraPosition.sub(worldPos));
                    const nRaw = normalize(worldNormal);
                    const n = dot(nRaw, viewDir).lessThan(float(0.0)).select(nRaw.negate(), nRaw);
                    const ndv = clamp(dot(n, viewDir), float(0.0001), float(1.0));
                    const refDir = TSL.reflect(viewDir.negate(), n);
                    const rough = clamp(shineVec.y, float(0.0525), float(1.0));
                    const metal = clamp(shineVec.z, float(0.0), float(1.0));
                    const envCol = envFnRef(refDir, rough).toVar();
                    for (const slot of sn.mirrors) {
                        If(slot.on.greaterThan(float(0.5)), () => {
                            const off = TSL.abs(dot(worldPos, slot.plane.xyz).sub(slot.plane.w));
                            If(off.lessThan(float(0.35)).and(dot(n, slot.plane.xyz).greaterThan(float(0.9))).and(shineVec.y.lessThan(float(R.MIRROR_ROUGHEST))), () => {
                                envCol.assign(texture(mirrorTex, WGPU.PlanarMirror.lookup(slot, worldPos)).rgb.mul(sn.mirrorGain).mul(WGPU.PlanarMirror.within(slot, worldPos)));
                            });
                        });
                    }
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
                // returns 1.0 when horizontal ground/ceiling inside ladder/hatch openings, outside-room rock,
                // or above-ceiling clutter should be discarded; callers wrap with `If(lvlCutFn(...).greaterThan(0.5), Discard)`
                // so TSL always keeps the call in the active StackNode instead of dead-code eliminating it!)
                this._lvlCutFn = Fn(([worldPos, worldNormal, lvlClip]) => {
                    const abs = TSL.abs, camPos = TSL.cameraPosition;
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
                    return cut;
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
             * Shared TSL ClothChains post-skinning vertex push (exact WebGPU port of ClothChains._dress GLSL):
             * Runs inside NodeMaterial.setupPosition right after skinning(object), pushing cloth vertices out of
             * up to 16 body/vehicle capsules and 2 fairing planes read from each mesh's 37x1 Float DataTexture.
             */
            _getClothPosNode() {
                if (this._clothPosNode) return this._clothPosNode;
                const TSL = root.THREE && root.THREE.TSL;
                if (!TSL) return null;
                const { Fn, vec3, float, int, If, Loop, Break, dot, length, normalize, mix, clamp, min, max, smoothstep, attribute } = TSL;
                const mClothTex = TSL.materialReference("_rrClothTex", "texture");
                this._clothPosNode = Fn(() => {
                    const transformed = TSL.positionLocal.toVar();
                    const c4 = attribute("rrCloth4", "vec4");
                    const rrCloth = c4.x;
                    If(rrCloth.greaterThan(float(0.001)), () => {
                        const rrClear = c4.y;
                        const rrClothHeld = min(float(1.0), rrCloth.mul(3.0));
                        const meta0 = mClothTex.load(TSL.ivec2(int(32), int(0)));
                        const meta1 = mClothTex.load(TSL.ivec2(int(33), int(0)));
                        const axisP = meta0.xyz;
                        const capCount = int(meta0.w.add(0.5));
                        const axisU = meta1.xyz;
                        const clothKeep = meta1.w;
                        Loop({ start: int(0), end: int(16), type: "int", condition: "<" }, ({ i }) => {
                            If(i.greaterThanEqual(capCount), () => { Break(); });
                            const ca4 = mClothTex.load(TSL.ivec2(i, int(0)));
                            const cb4 = mClothTex.load(TSL.ivec2(i.add(int(16)), int(0)));
                            const ca = ca4.xyz;
                            const cb = cb4.xyz;
                            const axis = cb.sub(ca);
                            const along = clamp(dot(transformed.sub(ca), axis).div(max(dot(axis, axis), float(1e-8))), float(0.0), float(1.0));
                            const nearest = ca.add(axis.mul(along));
                            const away = transformed.sub(nearest);
                            const off = length(away);
                            const width = ca4.w;
                            If(cb4.w.greaterThan(float(0.5)), () => {
                                If(off.lessThan(width), () => {
                                    const radial = off.greaterThan(float(1e-5)).select(away.div(max(off, float(1e-5))), axisU);
                                    const upDot = dot(radial, axisU);
                                    const biased = upDot.lessThan(float(0.25))
                                        .select(radial.add(axisU.mul(float(0.45).sub(upDot))), radial.add(axisU.mul(0.20)));
                                    const pushDir = normalize(biased);
                                    const vehHeld = min(float(1.0), rrCloth.mul(4.5));
                                    transformed.assign(mix(transformed, nearest.add(pushDir.mul(width)), vehHeld));
                                });
                            }).Else(() => {
                                const reach = max(width, mix(width, rrClear.mul(0.97), clothKeep));
                                const room = width.mul(1.2);
                                If(off.lessThan(reach), () => {
                                    const radial = off.greaterThan(float(1e-5)).select(away.div(max(off, float(1e-5))), vec3(0.0, 0.0, 1.0));
                                    const rel = transformed.sub(axisP);
                                    const outward = rel.sub(axisU.mul(dot(rel, axisU)));
                                    const spread = length(outward);
                                    const outDir = spread.greaterThan(float(1e-5)).select(outward.div(max(spread, float(1e-5))), radial);
                                    const both = radial.add(outDir);
                                    const lift = dot(both, both).greaterThan(float(0.04)).select(normalize(both), outDir);
                                    const lifted = transformed.add(lift.mul(min(reach.sub(off).div(max(dot(lift, radial), float(0.35))), room)));
                                    const inside = float(1.0).sub(smoothstep(width.mul(0.6), width, off));
                                    const behind = smoothstep(float(0.1), float(-0.3), dot(radial, outDir));
                                    const overRaw = nearest.add(outDir.mul(reach)).sub(transformed);
                                    const over = overRaw.mul(min(float(1.0), room.mul(2.0).div(max(length(overRaw), float(1e-5)))));
                                    transformed.assign(mix(transformed, mix(lifted, transformed.add(over), inside.mul(behind)), rrClothHeld));
                                });
                            });
                        });
                        const plane0 = mClothTex.load(TSL.ivec2(int(34), int(0)));
                        If(dot(plane0.xyz, plane0.xyz).greaterThan(float(0.25)), () => {
                            const pd0 = dot(transformed, plane0.xyz).sub(plane0.w);
                            If(pd0.lessThan(float(0.0)), () => {
                                transformed.subAssign(plane0.xyz.mul(pd0.mul(rrClothHeld)));
                            });
                        });
                        const plane1 = mClothTex.load(TSL.ivec2(int(35), int(0)));
                        If(dot(plane1.xyz, plane1.xyz).greaterThan(float(0.25)), () => {
                            const pd1 = dot(transformed, plane1.xyz).sub(plane1.w);
                            If(pd1.lessThan(float(0.0)), () => {
                                transformed.subAssign(plane1.xyz.mul(pd1.mul(rrClothHeld)));
                            });
                        });
                    });
                    return transformed;
                })();
                return this._clothPosNode;
            },

            /** Shared TSL covered-body fragment depth bias (WebGPU NDC [0, 1] port of ClothChains rrCover gl_FragDepth). */
            _getClothDepthNode() {
                if (this._clothDepthNode) return this._clothDepthNode;
                const TSL = root.THREE && root.THREE.TSL;
                if (!TSL) return null;
                const { Fn, vec4, float, int, clamp, max, attribute } = TSL;
                const mClothTexD = TSL.materialReference("_rrClothTex", "texture");
                this._clothDepthNode = Fn(() => {
                    const vCover = TSL.varying(attribute("rrCloth4", "vec4").z);
                    const vView = TSL.varying(TSL.positionView);
                    const depthScale = mClothTexD.load(TSL.ivec2(int(36), int(0))).x;
                    const shift = vCover.greaterThan(float(0.0)).and(depthScale.greaterThan(float(0.0)))
                        .select(vCover.mul(depthScale).mul(1.15), float(0.0));
                    const rrDeep = TSL.cameraProjectionMatrix.mul(vec4(vView.xy, vView.z.sub(shift), float(1.0)));
                    return clamp(rrDeep.z.div(max(rrDeep.w, float(1e-5))), float(0.0), float(1.0));
                })();
                return this._clothDepthNode;
            },

            /**
             * Shared TSL 2D-in-3D tile/mountain/foliage billboard quad expansion & upright depth straightening
             * (exact WebGPU port of Reactor3D.billboardMaterial: expands `offset` attribute along camera right &
             * tilted billboard up, steps footward half a tile toward the camera unless edge-hinged, and writes
             * clip depth from the bolt-upright twin so leaning mountains/trees depth-order accurately).
             */
            _getBillboardNodes() {
                if (this._billboardNodes) return this._billboardNodes;
                const TSL = root.THREE && root.THREE.TSL;
                if (!TSL) return null;
                const sn = WGPU.SceneNodes;
                const { Fn, vec3, vec4, float, length, normalize, mix, max, attribute } = TSL;
                const mFootScale = TSL.materialReference("_rrFootScale", "float");
                const buildAxes = () => {
                    const camW = TSL.cameraWorldMatrix;
                    const bbRight = normalize(camW.mul(vec4(float(1.0), float(0.0), float(0.0), float(0.0))).xyz);
                    const camUp = normalize(camW.mul(vec4(float(0.0), float(1.0), float(0.0), float(0.0))).xyz);
                    const bbUp = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, sn.billboardTilt));
                    const toCam = camW.mul(vec4(float(0.0), float(0.0), float(1.0), float(0.0))).xyz;
                    const nearward = vec3(toCam.x, float(0.0), toCam.z);
                    const reach = length(nearward);
                    const footward = reach.greaterThan(float(0.0001))
                        .select(nearward.mul(float(0.5).mul(mFootScale).div(max(reach, float(0.0001)))), vec3(0.0, 0.0, 0.0));
                    return { bbRight, bbUp, footward };
                };
                const posNode = Fn(() => {
                    const { bbRight, bbUp, footward } = buildAxes();
                    const anchor = attribute("position", "vec3");
                    const off = attribute("offset", "vec2");
                    return anchor.add(footward).add(bbRight.mul(off.x)).add(bbUp.mul(off.y));
                })();
                const vertNode = Fn(() => {
                    const { bbRight, footward } = buildAxes();
                    const anchor = attribute("position", "vec3");
                    const off = attribute("offset", "vec2");
                    const clip = TSL.cameraProjectionMatrix.mul(TSL.modelViewMatrix.mul(vec4(TSL.positionLocal, float(1.0))));
                    const vertPos = anchor.add(footward).add(bbRight.mul(off.x)).add(vec3(0.0, 1.0, 0.0).mul(off.y));
                    const rrClip = TSL.cameraProjectionMatrix.mul(TSL.modelViewMatrix.mul(vec4(vertPos, float(1.0))));
                    const zOut = rrClip.z.div(max(rrClip.w, float(1e-6))).mul(clip.w);
                    return vec4(clip.x, clip.y, zOut, clip.w);
                })();
                this._billboardNodes = { posNode, vertNode };
                return this._billboardNodes;
            },

            /**
             * Shared TSL upright depth straightening for CPU-posed 2D character/event sprite billboards
             * (exact WebGPU port of Reactor3D.straightenBillboardDepth).
             */
            _getStraightDepthVertNode() {
                if (this._straightDepthVertNode) return this._straightDepthVertNode;
                const TSL = root.THREE && root.THREE.TSL;
                if (!TSL) return null;
                const { Fn, vec3, vec4, float, length, max } = TSL;
                const mDepth = TSL.materialReference("_rrDepthParams", "vec3");
                this._straightDepthVertNode = Fn(() => {
                    const pLoc = TSL.positionLocal;
                    const clip = TSL.cameraProjectionMatrix.mul(TSL.modelViewMatrix.mul(vec4(pLoc, float(1.0))));
                    const mw = TSL.modelWorldMatrix;
                    const rrRight = mw.mul(vec4(float(1.0), float(0.0), float(0.0), float(0.0))).xyz;
                    const rrLeanUp = mw.mul(vec4(float(0.0), float(1.0), float(0.0), float(0.0))).xyz;
                    const rrHeight = length(rrLeanUp);
                    const rrLeanDir = rrLeanUp.div(max(rrHeight, float(1e-6)));
                    const rrOrigin = mw.mul(vec4(float(0.0), float(0.0), float(0.0), float(1.0))).xyz;
                    const rrAnchor = rrOrigin.sub(rrLeanDir.mul(mDepth.x)).add(vec3(mDepth.y, float(0.0), mDepth.z));
                    const rrVertical = rrAnchor.add(rrRight.mul(pLoc.x)).add(vec3(0.0, 1.0, 0.0).mul(rrHeight.mul(pLoc.y).add(mDepth.x)));
                    const rrClip = TSL.cameraProjectionMatrix.mul(TSL.cameraViewMatrix.mul(vec4(rrVertical, float(1.0))));
                    const zOut = rrClip.z.div(max(rrClip.w, float(1e-6))).mul(clip.w);
                    return vec4(clip.x, clip.y, zOut, clip.w);
                })();
                return this._straightDepthVertNode;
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
                const clothOwn = (object && object.isSkinnedMesh && object.userData && object.userData.rrClothOwn && geomAttrs && geomAttrs.rrCloth4)
                    ? object.userData.rrClothOwn : null;
                const hasClothLayer = !!clothOwn;
                const hasClothCover = !!(clothOwn && object.userData.rrClothHasCover !== false);
                const cached = !clothOwn ? this._cache.get(src) : null;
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
                if (object && object.isSkinnedMesh) mat.shadowSide = T.BackSide;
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
                const isWaterHaze = !!(ud.rrHaze && src.uniforms && src.uniforms.rrLift && src.uniforms.rrWeight);
                const isHaze = !!(ud.rrHaze && !isWaterHaze);
                const isCoreInst = !!(ud.rrCoreInst && geomAttrs && geomAttrs.rrCorePosSize);
                const isFxStreak = !!(src.isShaderMaterial && geomAttrs && geomAttrs.rrHead && geomAttrs.rrTail && geomAttrs.rrTint);
                const isFxPuff = !!(src.isShaderMaterial && geomAttrs && geomAttrs.rrPlace && geomAttrs.rrState);
                const isEffectQuad = !!((object && object.userData && object.userData.reactorEffectQuad)
                    || (src.isShaderMaterial && src.uniforms && src.uniforms.rectMin && src.uniforms.rectSize && src.uniforms.uvScale && src.uniforms.map));
                const isOpeningSparks = !!(src.isShaderMaterial && src.uniforms && src.uniforms.rrHalf && src.uniforms.rrShape && src.uniforms.rrFlare && !src.uniforms.rrView);
                const isOpening = !!(src.isShaderMaterial && src.uniforms && !isOpeningSparks && (src.uniforms.rrFlare || src.uniforms.rrView));
                const isFallSpray = !!(src.isShaderMaterial && src.uniforms && src.uniforms.rrFoot && src.uniforms.rrAcross && src.uniforms.rrDrop);
                const isWaterFall = !!(src.__reactorWater && !isFallSpray && !!(geomAttrs && geomAttrs.rrCurtain && geomAttrs.rrFallUv));
                const isWaterFoam = !!(src.__reactorWater && !isFallSpray && !isWaterFall && (geomAttrs && geomAttrs.rrFoamUv));
                const isBattleFrag = !!(src.isShaderMaterial && src.uniforms && src.uniforms.uLife && src.uniforms.uWave && src.uniforms.uHold && src.uniforms.uSettle);
                const isBattleShard = !!(src.isShaderMaterial && src.uniforms && src.uniforms.uLife && src.uniforms.uBuoyancy && src.uniforms.uCurl && src.uniforms.uCurlFrequency);
                const isSky = !!(object && (object.name === "sky" || (object.userData && (object.userData.sky || object.userData.rrSky || object.userData.rrSkyDome)) || (ud && ud.rrSkyWindow)));
                const isLit = !!src.__reactorLit && !src.__reactorSelfLit && !isSky && !isHaze && !isWaterHaze && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening && !isOpeningSparks && !isFallSpray && !isBattleFrag && !isBattleShard;
                const isPieces = !!src.__reactorPieces;
                const isWater = !!(ud && !isWaterFall && !isWaterFoam && !isFallSpray && (ud.rrWater || ud.rrWaveTime || src.__reactorWater));
                const isFoliage = !!(ud && ud.rrFoliage);
                const isBush = !!((ud && ud.rrBush) || (object && object.name === "foliage:bushes"));
                const pieceAtlasU = (src.__reactorLayeredPieces && ud && ud.rrPieceAtlasUniforms && ud.rrPieceAtlasUniforms.rrPieceMaps) ? ud.rrPieceAtlasUniforms : null;
                const isPieceAtlas = !!(pieceAtlasU || (src.__rrPieceAtlas && ud.rrPieceMaps));
                const layers = ud && ud.rrLayers && ud.rrLayers.table ? ud.rrLayers : null;
                const groundSlope = src.__reactorGroundSlope || null;

                // Dedicated TSL Water Glow Haze (exact WebGPU port of Reactor3D.waterHazeMaterial)
                if (isWaterHaze) {
                    mat.blending = T.AdditiveBlending;
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.depthTest = true;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    const su = src.uniforms;
                    const uCol = uniform(su.colour && su.colour.value ? su.colour.value.clone() : new T.Color(1, 1, 1));
                    const uStr = uniform(su.strength ? Number(su.strength.value) || 0 : 0);
                    const uLift = uniform(Number(su.rrLift.value) || 0);
                    const uWeight = uniform(Number(su.rrWeight.value) || 0);
                    mat.__rrWaterHazeUniforms = { uCol, uStr, uLift, uWeight };
                    const hasD = !!(geomAttrs && geomAttrs.rrDepth);
                    const vDepthH = hasD ? TSL.varying(attribute("rrDepth", "float")) : float(1.0);
                    mat.positionNode = vec3(positionLocal.x, positionLocal.y.add(uLift), positionLocal.z);
                    mat.colorNode = Fn(() => {
                        const toEye = TSL.cameraPosition.sub(positionWorld);
                        const dist = TSL.length(toEye);
                        const ey = abs(toEye.y.div(max(dist, float(1e-4))));
                        const slant = min(float(1.0).div(max(ey, float(0.25))), float(2.0));
                        const fogAtten = sn.fogDensity.greaterThan(float(0.0))
                            .select(TSL.exp(sn.fogDensity.mul(dist).mul(sn.fogDensity.mul(dist)).negate()), float(1.0));
                        const a = TSL.sqrt(max(float(0.0), uStr.mul(uWeight).mul(slant).mul(smoothstep(float(0.0), float(0.6), vDepthH)))).mul(fogAtten);
                        const col = vec3(uCol.r, uCol.g, uCol.b).mul(a);
                        const outRgb = sn.encodeSRGB.greaterThan(float(0.5)).select(clamp(col, vec3(0.0), vec3(1.0)), pow(clamp(col, vec3(0.0), vec3(1.0)), vec3(2.2)));
                        return vec4(outRgb, clamp(a, float(0.0), float(1.0)));
                    })();
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Portal / Opening Rim Sparks (exact WebGPU port of Reactor3D.Openings.sparks)
                if (isOpeningSparks) {
                    mat.blending = T.AdditiveBlending;
                    mat.transparent = true;
                    mat.depthWrite = false;
                    const su = src.uniforms;
                    const uCol = uniform(su.rrColor && su.rrColor.value ? su.rrColor.value.clone() : new T.Color(1, 1, 1));
                    const uHalf = uniform(su.rrHalf && su.rrHalf.value ? su.rrHalf.value.clone() : new T.Vector2(1, 1));
                    const uFlare = uniform(su.rrFlare ? Number(su.rrFlare.value) || 0 : 0);
                    const uShape = uniform(su.rrShape ? Number(su.rrShape.value) || 0 : 0);
                    mat.__rrOpeningSparksUniforms = { uCol, uHalf, uFlare, uShape };
                    const lifeV = TSL.fract(positionLocal.y.add(sn.time.mul(float(0.35).add(positionLocal.z.mul(0.3)))));
                    const vFade = TSL.varying(float(1.0).sub(lifeV).mul(smoothstep(float(0.0), float(0.15), lifeV)));
                    mat.positionNode = Fn(() => {
                        const s = positionLocal;
                        const life = TSL.fract(s.y.add(sn.time.mul(float(0.35).add(s.z.mul(0.3)))));
                        const a = s.x.mul(6.2832).add(sn.time.mul(float(0.6).add(s.z)));
                        const ring = float(0.92).add(sin(sn.time.mul(2.0).add(s.y.mul(20.0))).mul(0.12)).add(uFlare.mul(0.3));
                        const d = vec2(cos(a), sin(a)).toVar();
                        const mid = vec2(0.0, 0.0).toVar();
                        If(uShape.greaterThan(float(1.5)), () => {
                            mid.assign(vec2(0.0, -0.382));
                            const t = float(1000.0).toVar();
                            If(d.y.lessThan(float(0.0)), () => { t.assign(min(t, mid.y.add(1.0).div(d.y.negate()))); });
                            const den = abs(d.x).mul(2.0).add(d.y);
                            If(den.greaterThan(float(0.0)), () => { t.assign(min(t, float(1.0).sub(mid.y).div(den))); });
                            d.mulAssign(t);
                        }).ElseIf(uShape.greaterThan(float(0.5)), () => {
                            d.divAssign(max(abs(d.x), abs(d.y)));
                        });
                        const o = mid.add(d.mul(ring));
                        return vec3(o.x.mul(uHalf.x), o.y.mul(uHalf.y), life.mul(float(0.5).add(uFlare)));
                    })();
                    mat.colorNode = Fn(() => {
                        const rgb = mix(vec3(uCol.r, uCol.g, uCol.b), vec3(1.0, 1.0, 1.0), float(0.45));
                        return vec4(this._srgbOutFn(rgb.mul(vFade)), vFade);
                    })();
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Waterfall Spray & Rising Mist (exact WebGPU port of Reactor3D.fallSprayMaterial)
                if (isFallSpray) {
                    mat.transparent = true;
                    mat.depthWrite = false;
                    const su = src.uniforms;
                    const uFoot = uniform(su.rrFoot && su.rrFoot.value ? su.rrFoot.value.clone() : new T.Vector3());
                    const uAcross = uniform(su.rrAcross && su.rrAcross.value ? su.rrAcross.value.clone() : new T.Vector2(1, 0));
                    const uHalf = uniform(su.rrHalf ? Number(su.rrHalf.value) || 0.5 : 0.5);
                    const uRadius = uniform(su.rrRadius ? Number(su.rrRadius.value) || 1 : 1);
                    const uDrop = uniform(su.rrDrop ? Number(su.rrDrop.value) || 1 : 1);
                    const uWGlow = uniform(su.rrWaterGlow && su.rrWaterGlow.value ? su.rrWaterGlow.value.clone() : new T.Vector4(0, 0, 0, 0));
                    mat.__rrFallSprayUniforms = { uWGlow };
                    const aSeed = attribute("rrSeed", "vec4");
                    const kindS = aSeed.z;
                    const periodS = kindS.lessThan(float(0.5)).select(float(1.1).add(aSeed.w.mul(0.7)), float(4.5).add(aSeed.w.mul(3.0)));
                    const tS = TSL.fract(sn.time.div(periodS).add(aSeed.x));
                    const aSpray = float(1.0).sub(tS).mul(smoothstep(float(0.0), float(0.08), tS)).mul(0.95);
                    const aMist = sin(tS.mul(3.14159)).mul(float(0.26).add(min(uDrop.mul(0.015), float(0.16))));
                    const vAlpha = TSL.varying(kindS.lessThan(float(0.5)).select(aSpray, aMist));
                    const vKind = TSL.varying(kindS);
                    const waterShine = float(R.WATER_SHINE || 1.6);
                    mat.positionNode = Fn(() => {
                        const s = attribute("rrSeed", "vec4");
                        const kind = s.z;
                        const period = kind.lessThan(float(0.5)).select(float(1.1).add(s.w.mul(0.7)), float(4.5).add(s.w.mul(3.0)));
                        const t = TSL.fract(sn.time.div(period).add(s.x));
                        const dir = vec2(cos(s.y), sin(s.y));
                        const span = TSL.fract(s.w.mul(7.31).add(s.x.mul(3.7))).mul(2.0).sub(1.0);
                        const start = vec2(uFoot.x, uFoot.z).add(uAcross.mul(span).mul(uHalf).mul(0.9));
                        const outP = vec3(uFoot).toVar();
                        If(kind.lessThan(float(0.5)), () => {
                            const outD = float(0.6).add(s.w.mul(1.3)).mul(float(1.0).add(min(uDrop.mul(0.04), float(0.8))));
                            const up = float(1.2).add(TSL.fract(s.x.mul(5.3)).mul(1.4)).add(min(uDrop.mul(0.07), float(1.8)));
                            outP.assign(vec3(start.x.add(dir.x.mul(outD).mul(t)), uFoot.y.add(up.mul(t)).sub(up.add(0.3).mul(t).mul(t)), start.y.add(dir.y.mul(outD).mul(t))));
                        }).Else(() => {
                            const spread = uRadius.mul(float(0.15).add(t.mul(0.85)));
                            outP.assign(vec3(start.x.add(dir.x.mul(spread)), uFoot.y.add(0.15).add(t.mul(float(0.9).add(min(uDrop.mul(0.22), float(3.5))))), start.y.add(dir.y.mul(spread))));
                        });
                        return outP;
                    })();
                    mat.colorNode = Fn(() => {
                        const white = vKind.lessThan(float(0.5)).select(vec3(0.93, 0.96, 0.97), vec3(0.84, 0.88, 0.90));
                        const col = mix(white, uWGlow.rgb, min(uWGlow.w.div(max(waterShine, float(0.01))), float(1.0)).mul(0.65));
                        return vec4(this._toneFn(col, positionWorld), vAlpha);
                    })();
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Waterfall Curtain (shared _fallArchetypes: exact WebGPU port of Reactor3D.fallMaterial)
                if (isWaterFall) {
                    const hasFMap = !!(src.map && src.map.isTexture);
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    mat.forceSinglePass = true;
                    mat._rrFallTint = ud.rrFallTint ? ud.rrFallTint.clone() : new T.Color(0.05, 0.1, 0.11);
                    mat._rrFallSpeed = Number(ud.rrFallSpeed) || 2.0;
                    mat._rrWGlow = ud.rrWaterGlow ? ud.rrWaterGlow.clone() : new T.Vector4(0, 0, 0, 0);
                    mat._rrWForm = ud.rrWaterForm ? ud.rrWaterForm.clone() : new T.Vector4(0.6, 1, 0, 0);
                    const initClipF = src.__rrLvlClip && src.__rrLvlClip.value;
                    mat._rrLvlClip = initClipF ? new T.Vector3(initClipF[0], initClipF[1], initClipF[2]) : new T.Vector3(0, 0, 0);
                    mat.__rrFallSync = true;
                    const fallArchs = this._fallArchetypes || (this._fallArchetypes = new Map());
                    let fallNode = fallArchs.get(hasFMap ? 1 : 0);
                    if (!fallNode) {
                        const mRef = TSL.materialReference;
                        const mTint = mRef("_rrFallTint", "color");
                        const mSpeed = mRef("_rrFallSpeed", "float");
                        const mGlow = mRef("_rrWGlow", "vec4");
                        const mForm = mRef("_rrWForm", "vec4");
                        const mLvlClip = mRef("_rrLvlClip", "vec3");
                        const mFMap = hasFMap ? mRef("map", "texture") : null;
                        const lightFnF = this._lightFn, shadowFnF = this._shadowFnFast || this._shadowFn, toneFnF = this._toneFn, lvlCutFnF = this._lvlCutFn;
                        fallNode = Fn(() => {
                            if (lvlCutFnF) {
                                If(lvlCutFnF(positionWorld, normalWorld, mLvlClip).greaterThan(float(0.5)), () => { Discard(); });
                            }
                            const vCurt = TSL.varying(attribute("rrCurtain", "vec2"));
                            const vFUv = TSL.varying(attribute("rrFallUv", "vec2"));
                            const rrT = sn.time.mul(mSpeed);
                            const rrL1 = float(0.5).toVar(), rrL2 = float(0.5).toVar(), rrL3 = float(0.5).toVar();
                            if (mFMap) {
                                const lumW = vec3(0.3, 0.59, 0.11);
                                rrL1.assign(dot(mFMap.sample(vec2(vFUv.x.mul(0.45), vFUv.y.mul(0.2).add(rrT.mul(0.2)))).rgb, lumW));
                                rrL2.assign(dot(mFMap.sample(vec2(vFUv.x.mul(0.9).add(0.31), vFUv.y.mul(0.33).add(rrT.mul(0.31)))).rgb, lumW));
                                rrL3.assign(dot(mFMap.sample(vec2(vFUv.x.mul(1.8).add(0.57), vFUv.y.mul(0.55).add(rrT.mul(0.47)))).rgb, lumW));
                            }
                            const rrN1 = clamp(float(0.5).add(rrL1.sub(0.5).mul(4.0)), float(0.0), float(1.0));
                            const rrN2 = clamp(float(0.5).add(rrL2.sub(0.5).mul(4.0)), float(0.0), float(1.0));
                            const rrN3 = clamp(float(0.5).add(rrL3.sub(0.5).mul(4.0)), float(0.0), float(1.0));
                            const rrX = vFUv.x.mul(3.1);
                            const rrRope = float(0.5).add(sin(rrX.mul(6.3).add(sin(rrX.mul(2.1)).mul(2.4)).add(sin(rrX.mul(0.7).add(sn.time.mul(0.3))))).mul(0.5));
                            const rrFine = float(0.5).add(sin(vFUv.x.mul(13.0).add(sin(vFUv.x.mul(5.3).add(1.7)).mul(1.8))).mul(0.5));
                            const rrDown = vCurt.y;
                            const rrBreak = smoothstep(float(0.04), float(0.55), rrDown);
                            const rrDensity = clamp(rrN1.mul(0.4).add(rrN2.mul(0.3)).add(rrN3.mul(0.2)).add(rrRope.mul(0.38)).add(rrFine.mul(0.12)).sub(0.42).add(rrBreak.mul(0.3)), float(0.0), float(1.0));
                            const rrWhite = smoothstep(float(0.42).sub(rrBreak.mul(0.2)), float(0.82).sub(rrBreak.mul(0.22)), rrDensity);
                            const rrLip = float(1.0).sub(smoothstep(float(0.0), float(0.07), rrDown));
                            const baseRgb = mix(vec3(mTint.r, mTint.g, mTint.b).mul(float(0.55).add(rrN2.mul(0.6))), vec3(0.42, 0.44, 0.45), rrWhite)
                                .add(vec3(0.2, 0.22, 0.21).mul(rrLip).mul(float(0.4).add(rrN3.mul(0.6))));
                            const rrRag = float(0.06).add(rrN3.mul(0.1)).add(rrN1.mul(0.06));
                            const rrSide = smoothstep(float(0.0), rrRag, vCurt.x).mul(smoothstep(float(1.0), float(1.0).sub(rrRag), vCurt.x));
                            const endFade = smoothstep(float(1.0), float(0.86), rrDown);
                            let alpha = clamp(float(0.16).add(rrDensity.mul(0.78)).add(rrLip.mul(0.6)), float(0.0), float(0.95)).mul(rrSide).mul(endFade);
                            alpha = max(alpha, float(0.92).mul(float(1.0).sub(smoothstep(float(0.12), float(0.4), rrDown))).mul(rrSide));
                            alpha = max(alpha, mForm.w.mul(0.9).mul(rrSide).mul(endFade));
                            const shV = shadowFnF(positionWorld, normalWorld, float(0.0));
                            const litRgb = baseRgb.mul(lightFnF(positionWorld, normalWorld, float(0.0), float(0.0), shV)).toVar();
                            const emit = mGlow.rgb.mul(mGlow.w.mul(float(0.55).add(rrDensity.mul(0.9))).mul(float(1.0).sub(rrWhite.mul(0.6))));
                            litRgb.addAssign(emit);
                            const rrOver = max(litRgb.r, max(litRgb.g, litRgb.b));
                            If(rrOver.greaterThan(float(1.0)).and(mGlow.w.greaterThan(float(0.001))), () => {
                                litRgb.assign(mix(litRgb.div(rrOver), vec3(1.0, 1.0, 1.0), min(rrOver.sub(1.0).mul(0.6), float(0.7))));
                            });
                            return vec4(toneFnF(litRgb, positionWorld), alpha);
                        })();
                        fallArchs.set(hasFMap ? 1 : 0, fallNode);
                    }
                    mat.colorNode = fallNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL Waterfall Foot Foam (shared _foamArchetypes: exact WebGPU port of Reactor3D.foamMaterial)
                if (isWaterFoam) {
                    const hasFoamMap = !!(src.map && src.map.isTexture);
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.forceSinglePass = true;
                    mat._rrWGlow = ud.rrWaterGlow ? ud.rrWaterGlow.clone() : new T.Vector4(0, 0, 0, 0);
                    const initClipFm = src.__rrLvlClip && src.__rrLvlClip.value;
                    mat._rrLvlClip = initClipFm ? new T.Vector3(initClipFm[0], initClipFm[1], initClipFm[2]) : new T.Vector3(0, 0, 0);
                    mat.__rrFoamSync = true;
                    const foamArchs = this._foamArchetypes || (this._foamArchetypes = new Map());
                    let foamNode = foamArchs.get(hasFoamMap ? 1 : 0);
                    if (!foamNode) {
                        const mRef = TSL.materialReference;
                        const mGlow = mRef("_rrWGlow", "vec4");
                        const mLvlClip = mRef("_rrLvlClip", "vec3");
                        const mFmMap = hasFoamMap ? mRef("map", "texture") : null;
                        const lightFnFm = this._lightFn, shadowFnFm = this._shadowFnFast || this._shadowFn, toneFnFm = this._toneFn, lvlCutFnFm = this._lvlCutFn;
                        foamNode = Fn(() => {
                            if (lvlCutFnFm) {
                                If(lvlCutFnFm(positionWorld, normalWorld, mLvlClip).greaterThan(float(0.5)), () => { Discard(); });
                            }
                            const vFoam = TSL.varying(attribute("rrFoamUv", "vec2"));
                            const rrP = vFoam.mul(2.0).sub(1.0);
                            const rrR = TSL.length(rrP);
                            const rrAngle = TSL.atan(rrP.y, rrP.x);
                            const rrLA = float(0.5).toVar(), rrLB = float(0.5).toVar();
                            if (mFmMap) {
                                const lumW = vec3(0.3, 0.59, 0.11);
                                rrLA.assign(dot(mFmMap.sample(vec2(rrAngle.mul(1.3), rrR.mul(1.6).sub(sn.time.mul(0.45)))).rgb, lumW));
                                rrLB.assign(dot(mFmMap.sample(vec2(rrAngle.mul(2.1).add(0.4), rrR.mul(2.3).sub(sn.time.mul(0.7)))).rgb, lumW));
                            }
                            const rrBright = clamp(float(0.5).add(rrLA.add(rrLB).mul(0.5).sub(0.5).mul(4.0)), float(0.0), float(1.0));
                            const ringD = rrR.sub(0.3).div(0.2);
                            const rrRing = TSL.exp(ringD.mul(ringD).negate());
                            const rrBoil = float(0.5).add(sin(rrR.mul(26.0).sub(sn.time.mul(3.1)).add(sin(rrAngle.mul(5.0).add(sn.time.mul(0.7))).mul(2.0))).mul(0.5));
                            const rrChurn = clamp(rrRing.mul(float(0.35).add(rrBright.mul(0.75))).add(smoothstep(float(0.5), float(0.95), rrBoil.mul(float(0.45).add(rrBright))).mul(float(1.0).sub(rrR)).mul(0.9)), float(0.0), float(1.0));
                            const alpha = rrChurn.mul(float(1.0).sub(smoothstep(float(0.5), float(1.0), rrR))).mul(0.88);
                            const shV = shadowFnFm(positionWorld, vec3(0.0, 1.0, 0.0), float(0.0));
                            const litRgb = vec3(0.42, 0.44, 0.45).mul(lightFnFm(positionWorld, vec3(0.0, 1.0, 0.0), float(0.0), float(0.0), shV)).toVar();
                            litRgb.addAssign(mGlow.rgb.mul(mGlow.w.mul(0.4).mul(float(0.7).add(rrBright.mul(0.6)))));
                            const rrOver = max(litRgb.r, max(litRgb.g, litRgb.b));
                            If(rrOver.greaterThan(float(1.0)).and(mGlow.w.greaterThan(float(0.001))), () => {
                                litRgb.assign(mix(litRgb.div(rrOver), vec3(1.0, 1.0, 1.0), min(rrOver.sub(1.0).mul(0.6), float(0.7))));
                            });
                            return vec4(toneFnFm(litRgb, positionWorld), alpha);
                        })();
                        foamArchs.set(hasFoamMap ? 1 : 0, foamNode);
                    }
                    mat.colorNode = foamNode;
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL 3D Battle Room Shatter Fragments (exact WebGPU port of BattleRoomView.fragmentMaterial)
                if (isBattleFrag) {
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.side = T.DoubleSide;
                    const su = src.uniforms;
                    const uTime = uniform(Number(su.uTime && su.uTime.value) || 0);
                    const uLife = uniform(Math.max(0.001, Number(su.uLife.value) || 1));
                    const uWave = uniform(Number(su.uWave.value) || 0);
                    const uBurst = uniform(Number(su.uBurst && su.uBurst.value) || 0);
                    const uGravity = uniform(Number(su.uGravity && su.uGravity.value) || 0);
                    const uHold = uniform(su.uHold ? Number(su.uHold.value) : 1);
                    const uFloor = uniform(su.uFloor ? Number(su.uFloor.value) : -1e9);
                    const uSettle = uniform(su.uSettle ? Number(su.uSettle.value) : 1e9);
                    const uFadePower = uniform(su.uFadePower ? Number(su.uFadePower.value) : 1);
                    const uCentre = uniform(su.uCentre && su.uCentre.value ? su.uCentre.value.clone() : new T.Vector3());
                    const uTint = uniform(su.uTint && su.uTint.value ? su.uTint.value.clone() : new T.Vector3(1, 1, 1));
                    const uTintStr = uniform(su.uTintStrength ? Number(su.uTintStrength.value) || 0 : 0);
                    const uGlint = uniform(su.uGlint ? Number(su.uGlint.value) : 0.45);
                    mat.__rrBattleFragUniforms = { uTime };
                    const turnRodrigues = (v, k, ang) => {
                        const ca = cos(ang), sa = sin(ang);
                        return v.mul(ca).add(TSL.cross(k, v).mul(sa)).add(k.mul(dot(k, v)).mul(float(1.0).sub(ca)));
                    };
                    const aDelay = attribute("aDelay", "float");
                    const aAxis = attribute("aAxis", "vec3");
                    const aNormal = attribute("aNormal", "vec3");
                    const aSpin = attribute("aSpin", "float");
                    const ageV = max(float(0.0), uTime.sub(aDelay.mul(uWave)));
                    const vRem = TSL.varying(clamp(float(1.0).sub(ageV.div(uLife)), float(0.0), float(1.0)));
                    const vCol = TSL.varying(vertexColor().rgb);
                    const rotN = turnRodrigues(aNormal, aAxis, aSpin.mul(ageV));
                    const vNormV = TSL.varying(TSL.normalize(TSL.modelViewMatrix.mul(vec4(rotN, float(0.0))).xyz));
                    mat.positionNode = Fn(() => {
                        const aCentre = attribute("aCentre", "vec3");
                        const aSeed = attribute("aSeed", "float");
                        const away = aCentre.sub(uCentre);
                        const reach = max(float(0.001), TSL.length(away));
                        const age = max(float(0.0), uTime.sub(aDelay.mul(uWave)));
                        const local = turnRodrigues(positionLocal, aAxis, aSpin.mul(age));
                        const thrown = pow(max(min(age, uSettle), float(1e-5)), uHold).mul(float(0.5).add(TSL.fract(aSeed.mul(0.0137)).mul(0.95)));
                        const mid = aCentre.add(away.div(reach).mul(uBurst).mul(thrown)).toVar();
                        mid.y.assign(max(uFloor, mid.y.sub(uGravity.mul(age).mul(age))));
                        return mid.add(local);
                    })();
                    const lightFnBF = this._lightFn, toneFnBF = this._toneFn;
                    const useLitBF = !!(src.defines && src.defines.RR_LIT !== undefined);
                    mat.colorNode = Fn(() => {
                        If(vRem.lessThanEqual(float(0.0)), () => { Discard(); });
                        const col = mix(vCol, uTint, uTintStr).toVar();
                        if (useLitBF && lightFnBF) {
                            col.mulAssign(lightFnBF(positionWorld, vec3(0.0, 1.0, 0.0), float(0.0), float(0.0), float(1.0)));
                        }
                        const facing = abs(TSL.normalize(vNormV).z);
                        col.addAssign(vec3(smoothstep(float(0.86), float(1.0), facing).mul(uGlint)));
                        return vec4(toneFnBF(col, positionWorld), pow(vRem, uFadePower));
                    })();
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Dedicated TSL 3D Battle Room Shatter Shards / Sparks (exact WebGPU port of BattleRoomView.shardMaterial)
                if (isBattleShard) {
                    mat.transparent = true;
                    mat.depthWrite = false;
                    const su = src.uniforms;
                    const uTime = uniform(Number(su.uTime && su.uTime.value) || 0);
                    const uLife = uniform(Math.max(0.001, Number(su.uLife.value) || 1));
                    const uBuoy = uniform(Number(su.uBuoyancy.value) || 0);
                    const uCurl = uniform(Number(su.uCurl.value) || 0);
                    const uCurlFreq = uniform(Number(su.uCurlFrequency.value) || 1);
                    const uFadePower = uniform(su.uFadePower ? Number(su.uFadePower.value) : 1);
                    const uTint = uniform(su.uTint && su.uTint.value ? su.uTint.value.clone() : new T.Vector3(1, 1, 1));
                    const uTintStr = uniform(su.uTintStrength ? Number(su.uTintStrength.value) || 0 : 0);
                    const uPeak = uniform(su.uPeak ? Number(su.uPeak.value) : 1);
                    const uCentre = uniform(su.uCentre && su.uCentre.value ? su.uCentre.value.clone() : new T.Vector3());
                    const uBurst = uniform(Number(su.uBurst && su.uBurst.value) || 0);
                    const uGravity = uniform(Number(su.uGravity && su.uGravity.value) || 0);
                    mat.__rrBattleShardUniforms = { uTime };
                    const aDelayS = attribute("aDelay", "float");
                    const ageS = uTime.sub(aDelayS);
                    const remRaw = clamp(float(1.0).sub(ageS.div(uLife)), float(0.0), float(1.0));
                    const vRemS = TSL.varying(ageS.greaterThan(float(0.0)).select(remRaw, float(0.0)));
                    const vColS = TSL.varying(vertexColor().rgb);
                    mat.positionNode = Fn(() => {
                        const aSeedS = attribute("aSeed", "float");
                        const p = positionLocal.toVar();
                        If(ageS.greaterThan(float(0.0)), () => {
                            const t = ageS.div(uLife);
                            p.y.addAssign(uBuoy.mul(ageS).mul(float(0.6).add(t.mul(0.8))));
                            p.x.addAssign(uCurl.mul(t).mul(sin(aSeedS.add(ageS.mul(uCurlFreq)))));
                            p.z.addAssign(uCurl.mul(t).mul(cos(aSeedS.mul(1.7).add(ageS.mul(uCurlFreq).mul(0.9)))));
                            If(uBurst.greaterThan(float(0.0)), () => {
                                const away = positionLocal.sub(uCentre);
                                p.addAssign(away.div(max(float(0.001), TSL.length(away))).mul(uBurst).mul(ageS).mul(float(0.5).add(TSL.fract(aSeedS.mul(0.0137)).mul(0.95))));
                                p.y.subAssign(uGravity.mul(ageS).mul(ageS));
                            });
                        });
                        return p;
                    })();
                    mat.colorNode = Fn(() => {
                        If(vRemS.lessThanEqual(float(0.0)), () => { Discard(); });
                        const col = mix(vColS, uTint, uTintStr);
                        const alpha = pow(vRemS, uFadePower).mul(uPeak);
                        return vec4(this._srgbOutFn(col), clamp(alpha, float(0.0), float(1.0)));
                    })();
                    this._attachFastObserver(mat);
                    this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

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
                    if (!mat.map) mat.map = this._white1x1;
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
                    if (src.blending === THREE.CustomBlending) {
                        mat.blending = T.CustomBlending;
                        mat.blendEquation = T.AddEquation;
                        mat.blendSrc = T.OneFactor;
                        mat.blendDst = T.OneMinusSrcAlphaFactor;
                    }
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
                        d.userData = { shared: true, rrSingleton: true };
                        d.dispose = function() {};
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
                            const hasLiveRefl = float(0.0).toVar();
                            const wEnvTex = WGPU.EnvProbe.texture();
                            if (wEnvTex) {
                                If(sn.envProbeActive.greaterThan(float(0.5)), () => {
                                    const probeDir = vec3(refDir.x, max(refDir.y, float(0.01)), refDir.z);
                                    skyCol.assign(TSL.cubeTexture(wEnvTex, probeDir, clamp(uWLook.y.mul(4.0), float(0.0), float(5.0))).rgb);
                                    hasLiveRefl.assign(float(1.0));
                                });
                            }
                            // Sharp real-world planar mirror reflection (trees, hills, vehicles, characters, sky) rippled by wave normals
                            const wMirTex = WGPU.PlanarMirror.sampleTexture();
                            const ripUv = waveN.xz.mul(float(0.035).add(uWLook.y.mul(0.1)));
                            If(uWLook.x.greaterThan(float(0.001)).and(viewDir.y.greaterThan(float(0.0))), () => {
                                for (const slot of sn.mirrors) {
                                    If(slot.on.greaterThan(float(0.5)).and(slot.plane.y.greaterThan(float(0.9)))
                                        .and(TSL.abs(wp.y.sub(slot.plane.w)).lessThan(float(0.4))), () => {
                                        skyCol.assign(texture(wMirTex, WGPU.PlanarMirror.lookup(slot, wp, ripUv)).rgb);
                                        hasLiveRefl.assign(float(1.0));
                                    });
                                }
                            });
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

                            const wSunVis = shadowFnW(wp, vec3(0.0, 1.0, 0.0), float(0.0));
                            const litTerm = lightFnW(wp, vec3(0.0, 1.0, 0.0), float(0.0), float(0.0), wSunVis);
                            const litBody = bodyCol.mul(litTerm);
                            const reflFinal = hasLiveRefl.greaterThan(float(0.5)).select(reflCol, reflCol.mul(litTerm));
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
                    // Shared process-lifetime fallback across all untextured NodeMaterials:
                    // never allow caller material cleanup (e.g. MapEditor3D.disposeOwnPictures)
                    // to destroy its GPUTexture out from under live GPUBindGroups!
                    w.userData = { shared: true, rrSingleton: true };
                    w.dispose = function() {};
                    this._white1x1 = w;
                }
                if (!this._dummyArr1x1) {
                    const da = new T.DataArrayTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, 1);
                    // Use LinearFilter (filtering sampler) to match real LayeredParts DataArrayTextures'
                    // GPUBindGroupLayout so 1..4-class outfits share ONE compiled GPURenderPipeline!
                    da.minFilter = T.LinearFilter;
                    da.magFilter = T.LinearFilter;
                    da.generateMipmaps = false;
                    da.needsUpdate = true;
                    da.userData = { shared: true, rrSingleton: true };
                    da.dispose = function() {};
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
                        const mWay = mRef("_rrSkyWay", "vec4"), mLay = mRef("_rrSkyLay", "vec4");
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
                            // A streaming sky is laid round the line of travel (Reactor3D.skyStreamUniforms; the GLSL beside it).
                            const dir = TSL.normalize(TSL.positionLocal).toVar();
                            const along = clamp(dot(dir, mWay.xyz), float(-0.99999), float(0.99999)).toVar();
                            const off = TSL.sqrt(float(1.0).sub(along.mul(along))).toVar();
                            const grain = max(TSL.length(TSL.dFdx(dir)), TSL.length(TSL.dFdy(dir))).div(off).toVar();
                            const tex = vec4(1.0).toVar();
                            If(mWay.w.greaterThan(float(0.5)), () => {
                                const side = vec3(TSL.cos(mWay.w.sub(float(1.0))), float(0.0), TSL.sin(mWay.w.sub(float(1.0)))).toVar();
                                const turn = TSL.atan(dot(dir, TSL.cross(side, mWay.xyz)), TSL.abs(dot(dir, side))).div(float(6.28318531)).mul(mLay.x);
                                const run = TSL.log(float(1.0).add(along).div(float(1.0).sub(along))).mul(float(0.5)).div(mLay.y).add(mLay.z);
                                const at = vec2(run, TSL.abs(TSL.mod(turn.add(float(0.5)), float(2.0)).sub(float(1.0)))).toVar();
                                const seen = mMap.sample(at).grad(vec2(grain.div(mLay.y), float(0.0)), vec2(float(0.0), grain.mul(mLay.x).div(float(6.28318531))));
                                tex.assign(mix(mMap.sample(at).level(float(12.0)), seen, TSL.smoothstep(float(0.04), float(0.4), off)));
                            }).Else(() => {
                                tex.assign(mMap);
                            });
                            const rgb = vec3(mCol.r, mCol.g, mCol.b).mul(tex.rgb);
                            return vec4(this._skyOutFn(rgb), mOp.mul(tex.a));
                        })();
                    }
                    if (!mat.map) mat.map = this._white1x1;
                    mat._rrSkyWin = ud && ud.rrSkyWindow ? (Number(ud.rrSkyWindow.value) || 0) : 0;
                    const stream = ud && ud.rrSkyStream;
                    mat._rrSkyWay = stream ? stream.way : this._skyStill || (this._skyStill = new T.Vector4(0, 0, -1, 0));
                    mat._rrSkyLay = stream ? stream.lay : this._skyStill;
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
                    const isTileBillboard = !!(src.__reactorBillboard && (!geomAttrs || !!geomAttrs.offset));
                    const isStraightDepth = !!(!isTileBillboard && src.__reactorStraightDepth);
                    const hasUvClamp = !!(hasUv && src.__reactorUvClamped && (!geomAttrs || !!geomAttrs.uvBounds));
                    const hasTriplanar = !!(hasUv && !hasUvClamp && src.__reactorTriplanar);
                    const isAdditive = (src.blending === T.AdditiveBlending);
                    const isSoftCard = !!(ud && ud.rrSoftCard);
                    const hasModelCut = this._wantsModelCut(src);
                    const hasLook = !!(hasUv && R.lookOf && R.lookOf(src));
                    // Relief and cavities from the file's own maps, on its first or second coordinates; a hair's sheen.
                    const second = !!(geomAttrs && geomAttrs.uv1), plainMap = t => !!(t && t.isTexture && !t.isDataArrayTexture);
                    const mapped = (map, uv1) => plainMap(map) && !ud.rrInspectionPbr ? (uv1 ? (second ? 2 : 0) : (hasUv && src.map ? 1 : 0)) : 0;
                    const bump = useFaceVal > 0.5 ? mapped(ud.rrNormalMap, ud.rrNormalUv1) : 0;
                    const cavity = litActive ? mapped(ud.rrOcclusionMap, ud.rrOcclusionUv1) : 0;
                    const isHair = !!(litActive && ud.rrHair && hasUv && src.map);
                    const isCloth = !!(litActive && R.clothKey && R.clothKey(src));
                    // A built piece's material: its repeat, and its relief and sheen (Reactor3D.injectMaterialDetail).
                    const detail = hasUv && src.map && !hasUvClamp && ud.rrDetail && ud.rrDetail.params ? ud.rrDetail : null;
                    const isFitted = !!(detail && !hasTriplanar && ud.rrDetailUv !== false);
                    const hasDetail = !!(detail && detail.maps && isLit);
                    const hasInvisibleCut = !!src.__rrInvisiblePixels;
                    const hasCutaway = !!(isLit && isPieces);
                    const hasLvlCut = !!(isLit && !(object && object.isSkinnedMesh) && (src.__rrLvlClip || (!src.__reactorModel && this.hasActiveLvlCuts())));
                    // Single discard bit preserves Hardware Early-Z on all opaque meshes without forking cutaway/alpha/lvlCut!
                    const hasDiscard = !!(hasAlphaTest || hasInvisibleCut || hasCutaway || hasLvlCut || hasClothLayer || hasModelCut);

                    const archKey = (litActive ? 1 : 0) | (hasVC ? (isVC4 ? 4 : 2) : 0)
                        | (hasDiscard ? 8 : 0) | (hasSurf2D ? 16 : 0) | (hasEm2D ? 32 : 0)
                        | (hasUv ? 0 : 64) | (hasClothLayer ? 128 : 0) | (hasUvClamp ? 256 : 0)
                        | (hasTriplanar ? 512 : 0) | (isAdditive ? 1024 : 0)
                        | (isSoftCard ? 2048 : 0) | (hasModelCut ? 4096 : 0) | (hasLook ? 8192 : 0) | (hasCutaway ? 16384 : 0)
                        | (bump << 15) | (cavity << 17) | (isHair ? 1 << 19 : 0)
                        | (isFitted ? 1 << 20 : 0) | (hasDetail ? 1 << 21 : 0) | (isCloth ? 1 << 22 : 0);

                    let sharedColorNode = this._archetypes.get(archKey);
                    if (!sharedColorNode) {
                        const mRef = TSL.materialReference;
                        const mCol = mRef("color", "color");
                        const mOp = mRef("opacity", "float");
                        const mMap = hasUv ? mRef("map", "texture") : null;
                        const mTriScale = hasTriplanar ? mRef("_rrTriScale", "float") : null;
                        const mBlend = mRef("_rrBlend", "vec4");
                        const mEmissive = mRef("_rrEmissive", "vec3");
                        const mLvlClip = hasDiscard ? mRef("_rrLvlClip", "vec3") : null;
                        const mFlags = mRef("_rrFlags", "vec4");
                        const mShineVec = litActive ? mRef("_rrShineVec", "vec4") : null;
                        const mShineTint = litActive ? mRef("_rrShineTint", "vec3") : null;
                        const mCoatVec = litActive ? mRef("_rrCoatVec", "vec2") : null;
                        const mCut = hasModelCut || hasCutaway ? mRef("_rrCut", "vec4") : null;
                        const mLookA = hasLook ? mRef("_rrLookA", "vec4") : null, mLookB = hasLook ? mRef("_rrLookB", "vec4") : null;
                        const mSurfMap = hasSurf2D ? mRef("_rrSurfMap", "texture") : null;
                        const mBump = bump ? mRef("_rrBumpMap", "texture") : null, mBumpScale = bump ? mRef("_rrBumpScale", "vec2") : null;
                        const mCavity = cavity ? mRef("_rrCavityMap", "texture") : null, mCavityScale = cavity ? mRef("_rrCavityScale", "float") : null;
                        const mCloth = isCloth ? mRef("_rrCloth", "float") : null;
                        const mFit = isFitted ? mRef("_rrMapFit", "vec4") : null;
                        const mDetail = hasDetail ? mRef("_rrDetailMap", "texture") : null, mDetailSet = hasDetail ? mRef("_rrDetailSet", "vec4") : null;
                        const mEmMap = hasEm2D ? mRef("_rrEmMap", "texture") : null;
                        const lightFnS = this._lightFn, shadowFnS = this._shadowFn, toneFnS = isAdditive ? this._addToneFn : this._toneFn;
                        const lvlCutFnS = this._lvlCutFn, shineFnS = this._shineFn;

                        sharedColorNode = Fn(() => {
                            if (hasClothLayer) {
                                const vCL = TSL.varying(attribute("rrCloth4", "vec4").w);
                                If(TSL.frontFacing.not().and(vCL.greaterThan(float(0.5))), () => { Discard(); });
                            }
                            if (hasDiscard) {
                                if (mLvlClip && lvlCutFnS) {
                                    If(lvlCutFnS(positionWorld, normalWorld, mLvlClip).greaterThan(float(0.5)), () => { Discard(); });
                                }
                                const wp = positionWorld;
                                const inCutBox = mFlags.y.greaterThan(float(0.25))
                                    .and(wp.x.greaterThanEqual(sn.cutBox.x))
                                    .and(wp.z.greaterThanEqual(sn.cutBox.y))
                                    .and(wp.x.lessThanEqual(sn.cutBox.z))
                                    .and(wp.z.lessThanEqual(sn.cutBox.w));
                                If(inCutBox, () => {
                                    const cutLim = sn.cutTop.toVar();
                                    If(sn.cutGround.w.greaterThan(float(0.0)), () => {
                                        const gUv = clamp(wp.xz.mul(sn.cutGround.xy), vec2(0.0), vec2(1.0));
                                        const gRg = sn.cutGroundTex.sample(gUv).rg;
                                        cutLim.addAssign(sn.cutGround.z.add(gRg.x.add(gRg.y.div(float(255.0))).mul(sn.cutGround.w)));
                                    });
                                    If(wp.y.greaterThan(cutLim), () => { Discard(); });
                                });
                            }
                            if (mCut) this._cutSeen(mCut, hasCutaway);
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
                                let tex;
                                const laid = mFit ? uv().mul(mFit.xy).add(mFit.zw) : uv();
                                if (hasUvClamp) {
                                    const vUvB = TSL.varying(attribute("uvBounds", "vec4"));
                                    tex = mMap.sample(clamp(uv(), vUvB.xy, vUvB.zw));
                                } else if (hasTriplanar && mTriScale) {
                                    const triW = pow(abs(TSL.normalize(normalWorld)), vec3(4.0));
                                    const triNorm = triW.div(max(triW.x.add(triW.y).add(triW.z), float(1e-4)));
                                    const triP = positionWorld.mul(mTriScale);
                                    tex = mMap.sample(triP.zy).mul(triNorm.x)
                                        .add(mMap.sample(triP.xz).mul(triNorm.y))
                                        .add(mMap.sample(triP.xy).mul(triNorm.z));
                                } else {
                                    tex = mFit ? mMap.sample(laid) : mMap;
                                }
                                base.rgb.mulAssign(hasLook ? this._lookFn(tex.rgb, mLookA, mLookB) : tex.rgb);
                                base.a.mulAssign(tex.a);
                                if (hasDetail) {
                                    const face = hasTriplanar ? null : this._flatFace().toVar();
                                    If(mDetailSet.w.greaterThan(float(0.5)), () => {
                                        if (hasTriplanar && mTriScale) {
                                            const n = TSL.normalize(normalWorld).toVar(), w0 = pow(abs(n), vec3(4.0));
                                            const w = w0.div(max(w0.x.add(w0.y).add(w0.z), float(1e-4)));
                                            base.rgb.assign(this._detailSides(base.rgb, c => mDetail.sample(c), positionWorld.mul(mTriScale), n, w, mDetailSet));
                                        } else base.rgb.assign(this._detailFace(base.rgb, mDetail.sample(laid), face, mDetailSet));
                                    });
                                }
                            }
                            if (hasDiscard) {
                                If(mFlags.z.greaterThan(float(0.0001)).and(base.a.lessThan(mFlags.z)), () => { Discard(); });
                            }
                            const litRgb = base.rgb.toVar();
                            const shVal = float(1.0).toVar();
                            if (litActive) {
                                const lightN = mFlags.x.greaterThan(float(0.5)).select(this._faceNormalFn(positionWorld, normalWorld), normalWorld).toVar();
                                if (bump) {
                                    const bumpAt = bump === 2 ? attribute("uv1", "vec2") : uv();
                                    lightN.assign(this._bumpFn(lightN, mBump.sample(bumpAt).xyz, bumpAt, mBumpScale));
                                }
                                shVal.assign(shadowFnS(positionWorld, lightN, mFlags.x));
                                const archFlagS = mFlags.y.greaterThan(float(0.75)).select(float(1.0), float(0.0));
                                const lightTerm = lightFnS(positionWorld, lightN, mFlags.x, archFlagS, shVal);
                                litRgb.mulAssign(lightTerm);
                                const surfaceAt = cavity ? mCavity.sample(cavity === 2 ? attribute("uv1", "vec2") : uv()).rg.toVar() : vec2(1.0);
                                if (cavity) litRgb.mulAssign(mix(float(1.0), surfaceAt.x, mCavityScale));
                                if (isCloth) litRgb.assign(this._clothFn(lightN, normalWorld, litRgb, mCloth, surfaceAt, cavity ? mCavity.sample(vec2(0.5)).level(float(12.0)).g : float(1.0), shVal));
                                if (isHair) litRgb.addAssign(this._hairFn(normalWorld, uv(), base.rgb, shVal));
                                if (shineFnS) {
                                    If(mShineVec.x.greaterThan(float(0.001)), () => {
                                        const sVec = vec4(mShineVec).toVar();
                                        if (hasSurf2D) {
                                            const surf = mSurfMap.rgb;
                                            sVec.y.assign(clamp(sVec.y.mul(surf.g), float(0.02), float(1.0)));
                                            sVec.z.assign(clamp(sVec.z.mul(surf.b), float(0.0), float(1.0)));
                                        }
                                        litRgb.assign(shineFnS(positionWorld, bump ? lightN : normalWorld, base.rgb, litRgb, sVec, mShineTint, mFlags.w, mCoatVec, shVal));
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
                            // A cloud bank's soft card fades as it is seen edge on (Reactor3D.injectSurfaceGlow).
                            if (isSoftCard) {
                                const cardN = TSL.normalize(TSL.cross(TSL.dFdx(positionWorld), TSL.dFdy(positionWorld)));
                                const facing = abs(TSL.dot(cardN, TSL.normalize(TSL.cameraPosition.sub(positionWorld))));
                                base.a.mulAssign(smoothstep(float(0.06), float(0.42), facing));
                            }
                            return vec4(finalRgb, base.a);
                        })();
                        this._archetypes.set(archKey, sharedColorNode);
                    }

                    if (hasUv && !mat.map) mat.map = this._white1x1;
                    if (hasTriplanar) mat._rrTriScale = Number(src.__reactorTriplanar) || 1.0;
                    if (detail) mat.__rrDetailOf = detail;
                    if (isFitted) mat._rrMapFit = new T.Vector4(1, 1, 0, 0);
                    if (hasDetail) { mat._rrDetailMap = detail.map.value; mat._rrDetailSet = new T.Vector4(1, 0, 0.5, 0); }
                    mat.__rrNeedsUv = hasUv;
                    const initClipS = src.__rrLvlClip && src.__rrLvlClip.value;
                    mat._rrBlend = new T.Vector4(0, 0, 0, 0);
                    mat._rrEmissive = new T.Vector3(0, 0, 0);
                    this._setCut(mat, src, hasModelCut);
                    if (bump) { mat._rrBumpMap = ud.rrNormalMap; mat._rrBumpScale = ud.rrNormalScale || new T.Vector2(1, 1); }
                    if (cavity) { mat._rrCavityMap = ud.rrOcclusionMap; mat._rrCavityScale = ud.rrOcclusionStrength != null ? ud.rrOcclusionStrength : 1; }
                    if (isCloth) mat._rrCloth = ud.rrCloth;
                    if (hasLook) { mat._rrLookA = new T.Vector4(); mat._rrLookB = new T.Vector4(); }
                    if (hasDiscard) mat._rrLvlClip = initClipS ? new T.Vector3(initClipS[0], initClipS[1], initClipS[2]) : new T.Vector3(0, 0, 0);
                    const alphaCutVal = (src.alphaTest || 0) > 0 ? src.alphaTest : (hasInvisibleCut ? 0.0005 : 0);
                    mat._rrFlags = new T.Vector4(useFaceVal, isPieces ? (src.__reactorRock ? 0.5 : 1.0) : 0.0, alphaCutVal, shineSpec ? shineSpec.albedo : 0);
                    if (litActive) {
                        mat._rrShineVec = shineSpec ? shineSpec.vec.clone() : new T.Vector4(0, 0.5, 0, 0);
                        mat._rrShineTint = shineSpec ? new T.Vector3(shineSpec.tint.r, shineSpec.tint.g, shineSpec.tint.b) : new T.Vector3(1, 1, 1);
                        mat._rrCoatVec = new T.Vector2(shineSpec && shineSpec.coat ? shineSpec.coat.factor : 0, shineSpec && shineSpec.coat ? (shineSpec.coat.roughness || 0.1) : 0.1);
                        if (hasSurf2D) mat._rrSurfMap = shineSpec.surfaceMap;
                    }
                    if (hasEm2D) mat._rrEmMap = emMap2D;
                    mat.colorNode = sharedColorNode;
                    if (isTileBillboard) {
                        const bbNodes = this._getBillboardNodes();
                        if (bbNodes) {
                            mat._rrFootScale = src.__reactorEdgeHinged ? 0.0 : 1.0;
                            mat.positionNode = bbNodes.posNode;
                            mat.vertexNode = bbNodes.vertNode;
                            mat.__rrIsTileBillboard = true;
                        }
                    } else if (isStraightDepth) {
                        const sdVert = this._getStraightDepthVertNode();
                        if (sdVert) {
                            const dl = ud.rrDepthLift ? (Number(ud.rrDepthLift.value) || 0) : 0;
                            const dx = ud.rrDepthShiftX ? (Number(ud.rrDepthShiftX.value) || 0) : 0;
                            const dz = ud.rrDepthShiftZ ? (Number(ud.rrDepthShiftZ.value) || 0) : 0;
                            mat._rrDepthParams = new T.Vector3(dl, dx, dz);
                            if (ud.rrDepthLift) mat.userData.rrDepthLift = ud.rrDepthLift;
                            if (ud.rrDepthShiftX) mat.userData.rrDepthShiftX = ud.rrDepthShiftX;
                            if (ud.rrDepthShiftZ) mat.userData.rrDepthShiftZ = ud.rrDepthShiftZ;
                            mat.vertexNode = sdVert;
                            mat.__rrIsStraightDepth = true;
                        }
                    }
                    if (clothOwn && clothOwn._wgpuTex) {
                        mat._rrClothTex = clothOwn._wgpuTex;
                        mat.positionNode = this._getClothPosNode();
                        if (hasClothCover) mat.depthNode = this._getClothDepthNode();
                        mat.__rrHasClothPush = true;
                    }
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.__rrHasLvlCut = hasLvlCut;
                    this.syncDynamicProps(src, mat);
                    if (!clothOwn) this._cache.set(src, { node: mat, stamp, map: srcMap });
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
                    const hasLvlCutL = !!(isLit && !(object && object.isSkinnedMesh) && (src.__rrLvlClip || (!src.__reactorModel && this.hasActiveLvlCuts())));
                    const hasModelCutL = this._wantsModelCut(src);
                    // A single-sided part's back faces go, as culling would have left them (LayeredParts.FRAGMENT_GLSL).
                    const hasSidesL = !!layers.sided;
                    const hasDiscardL = !!(hasCutL || hasAlphaL || hasLvlCutL || hasClothLayer || hasModelCutL || hasSidesL);
                    // Relief and cavities of the parts that have them, a layer each in the group's one array of maps.
                    const secondL = !!(geomAttrs && geomAttrs.uv1);
                    const detailArrL = !!(layers.detail && layers.detail.isDataArrayTexture);
                    const hasReliefL = !!(litActiveL && hasBaseArr && detailArrL && useFaceL > 0.5
                        && (ud.rrNormalMap === layers.detail || ud.rrOcclusionMap === layers.detail));

                    const hasClothL = !!(litActiveL && R.clothKey && R.clothKey(src));
                    const lArchKey = (hasBaseArr ? 1 : 0) | (litActiveL ? 2 : 0)
                        | (hasVCL ? (isVC4L ? 8 : 4) : 0) | (hasDiscardL ? 16 : 0) | (hasSurf2DL ? 32 : 0)
                        | (hasClothLayer ? 64 : 0) | (hasModelCutL ? 128 : 0)
                        | (hasSidesL ? 256 : 0) | (hasReliefL ? 512 : 0) | (hasBaseArr && secondL ? 1024 : 0)
                        | (hasClothL ? 2048 : 0);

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
                        const mCutL = hasModelCutL ? mRef("_rrCut", "vec4") : null;
                        const mBases = hasBaseArr ? [
                            mRef("_rrLBase0", "texture"), mRef("_rrLBase1", "texture"),
                            mRef("_rrLBase2", "texture"), mRef("_rrLBase3", "texture")
                        ] : null;
                        const mShineVec = litActiveL ? mRef("_rrShineVec", "vec4") : null;
                        const mShineTint = litActiveL ? mRef("_rrShineTint", "vec3") : null;
                        const mCoatVec = litActiveL ? mRef("_rrCoatVec", "vec2") : null;
                        const mSurf = (litActiveL && (hasBaseArr || hasSurf2DL)) ? mRef("_rrLSurf", "texture") : null;
                        const lightFnL = this._lightFn, shadowFnL = this._shadowFn, toneFnL = this._toneFn;
                        const lvlCutFnL = this._lvlCutFn, shineFnL = this._shineFn, stylizeFnL = this._stylizeFn;
                        const needsUvL = hasBaseArr || hasSurf2DL;

                        sharedLayeredNode = Fn(() => {
                            if (hasClothLayer) {
                                const vCL = TSL.varying(attribute("rrCloth4", "vec4").w);
                                If(TSL.frontFacing.not().and(vCL.greaterThan(float(0.5))), () => { Discard(); });
                            }
                            if (hasDiscardL && mLvlClip && lvlCutFnL) {
                                If(lvlCutFnL(positionWorld, normalWorld, mLvlClip).greaterThan(float(0.5)), () => { Discard(); });
                            }
                            if (mCutL) this._cutSeen(mCutL, false);
                            const row = int(attribute("rrLayer", "float").add(0.5));
                            const rowB = hasBaseArr || hasSidesL ? vec4(mTable.load(TSL.ivec2(int(1), row))).toVar() : null;
                            const marks = rowB ? int(rowB.w.add(0.5)) : null;
                            const marked = bit => marks.bitAnd(int(bit)).notEqual(int(0));
                            if (hasSidesL) {
                                If(marked(8).and(TSL.frontFacing.not()).or(marked(16).and(TSL.frontFacing)), () => { Discard(); });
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
                            const rowA = hasBaseArr ? mTable.load(TSL.ivec2(int(0), row)) : null;
                            const rowD = (hasDiscardL || litActiveL) ? mTable.load(TSL.ivec2(int(3), row)) : null;
                            const rowE = mTable.load(TSL.ivec2(int(4), row));
                            const uv0 = needsUvL ? uv() : null;
                            // A map's coordinates: the part's first, or its second where its row says so.
                            const mapUv = bit => (secondL ? marked(bit).select(attribute("uv1", "vec2"), uv0) : uv0);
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
                                const lightN = mFlags.x.greaterThan(float(0.5)).select(this._faceNormalFn(positionWorld, normalWorld), normalWorld).toVar();
                                if (hasReliefL) {
                                    const reliefAt = mapUv(1).toVar();
                                    const texel = rowA.y.greaterThanEqual(float(-0.5))
                                        .select(mSurf.sample(reliefAt).depth(int(max(rowA.y, float(0.0)).add(0.5))).xyz, vec3(0.5, 0.5, 1.0));
                                    const bent = this._bumpFn(lightN, texel, reliefAt, rowB.xy);
                                    lightN.assign(rowA.y.greaterThanEqual(float(-0.5)).select(bent, lightN));
                                }
                                shVal.assign(shadowFnL(positionWorld, lightN, mFlags.x));
                                const lightTerm = lightFnL(positionWorld, lightN, mFlags.x, float(0.0), shVal);
                                litRgb.mulAssign(lightTerm);
                                const surfaceAt = vec2(1.0, 1.0).toVar(), surfaceMean = float(1.0).toVar();
                                if (hasReliefL) {
                                    const cavityAt = mSurf.sample(mapUv(4)).depth(int(max(rowA.w, float(0.0)).add(0.5))).rg;
                                    surfaceAt.assign(rowA.w.greaterThanEqual(float(-0.5)).select(cavityAt, vec2(1.0)));
                                    if (hasClothL) surfaceMean.assign(rowA.w.greaterThanEqual(float(-0.5)).select(mSurf.sample(vec2(0.5)).depth(int(max(rowA.w, float(0.0)).add(0.5))).level(float(12.0)).g, float(1.0)));
                                    litRgb.mulAssign(mix(float(1.0), surfaceAt.x, rowB.z));
                                }
                                if (hasClothL) {
                                    If(rowD.w.greaterThan(float(0.0)), () => { litRgb.assign(this._clothFn(lightN, normalWorld, litRgb, rowD.w, surfaceAt, surfaceMean, shVal)); });
                                }
                                if (shineFnL) {
                                    If(mLFlags.w.greaterThan(float(0.5)), () => {
                                        const rowC = mTable.load(TSL.ivec2(int(2), row));
                                        // Each part its own: one that has none does not take the group's.
                                        const sVec = vec4(rowC).toVar();
                                        If(sVec.x.greaterThan(float(0.001)), () => {
                                            if (hasSurf2DL) {
                                                const surf = mSurf.rgb;
                                                sVec.y.assign(clamp(sVec.y.mul(surf.g), float(0.02), float(1.0)));
                                                sVec.z.assign(clamp(sVec.z.mul(surf.b), float(0.0), float(1.0)));
                                            } else if (hasBaseArr) {
                                                If(mLFlags.x.greaterThan(float(0.5)).and(rowA.z.greaterThanEqual(float(-0.5))), () => {
                                                    const sSlice = int(rowA.z.add(0.5));
                                                    const surfArr = mSurf.sample(mapUv(2)).depth(sSlice).rgb;
                                                    sVec.y.assign(clamp(sVec.y.mul(surfArr.g), float(0.02), float(1.0)));
                                                    sVec.z.assign(clamp(sVec.z.mul(surfArr.b), float(0.0), float(1.0)));
                                                });
                                            }
                                            const cVec = hasBaseArr
                                                ? vec2(rowD.x, max(rowD.y, float(0.0525)))
                                                : vec2(mCoatVec.x.mul(rowD.x), max(mCoatVec.y, rowD.y));
                                            litRgb.assign(shineFnL(positionWorld, hasReliefL ? lightN : normalWorld, base.rgb, litRgb, sVec, mShineTint, mFlags.w, cVec, shVal));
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
                            if (stylizeFnL) {
                                If(mFlags.y.greaterThan(float(0.5)), () => {
                                    litRgb.assign(stylizeFnL(litRgb, positionWorld, normalWorld, mFlags.y));
                                });
                            }
                            litRgb.assign(mix(litRgb, mBlend.rgb, clamp(mBlend.a, float(0.0), float(1.0))));
                            const finalRgb = toneFnL(litRgb, positionWorld);
                            return vec4(finalRgb, base.a);
                        })();
                        this._layeredArchetypes.set(lArchKey, sharedLayeredNode);
                    }

                    const initClipL = src.__rrLvlClip && src.__rrLvlClip.value;
                    mat._rrBlend = new T.Vector4(0, 0, 0, 0);
                    if (hasDiscardL) mat._rrLvlClip = initClipL ? new T.Vector3(initClipL[0], initClipL[1], initClipL[2]) : new T.Vector3(0, 0, 0);
                    mat._rrFlags = new T.Vector4(useFaceL, (ud && ud.rrShading) ? Number(ud.rrShading) : 0.0, src.alphaTest || 0, shineSpecL ? shineSpecL.albedo : 0);
                    mat._rrLFlags = new T.Vector4(hasSurfArrL ? 1.0 : 0.0, hasGlowL ? 1.0 : 0.0, hasCutL ? 1.0 : 0.0, hasShineL ? 1.0 : 0.0);
                    mat._rrLTable = layers.table;
                    this._setCut(mat, src, hasModelCutL);
                    if (hasBaseArr) {
                        for (let bi = 0; bi < 4; bi++) mat["_rrLBase" + bi] = (bi < nClsL && layers.base[bi]) ? layers.base[bi] : this._dummyArr1x1;
                    }
                    if (litActiveL) {
                        mat._rrShineVec = shineSpecL ? shineSpecL.vec.clone() : new T.Vector4(0, 0.5, 0, 0);
                        mat._rrShineTint = shineSpecL ? new T.Vector3(shineSpecL.tint.r, shineSpecL.tint.g, shineSpecL.tint.b) : new T.Vector3(1, 1, 1);
                        mat._rrCoatVec = new T.Vector2(shineSpecL && shineSpecL.coat ? shineSpecL.coat.factor : 0, shineSpecL && shineSpecL.coat ? (shineSpecL.coat.roughness || 0.1) : 0.1);
                        if (hasSurf2DL) mat._rrLSurf = shineSpecL.surfaceMap;
                        else if (hasBaseArr) mat._rrLSurf = hasSurfArrL ? shineSpecL.surfaceMap : (hasReliefL ? layers.detail : this._dummyArr1x1);
                    }
                    mat.colorNode = sharedLayeredNode;
                    if (clothOwn && clothOwn._wgpuTex) {
                        mat._rrClothTex = clothOwn._wgpuTex;
                        mat.positionNode = this._getClothPosNode();
                        if (hasClothCover) mat.depthNode = this._getClothDepthNode();
                        mat.__rrHasClothPush = true;
                    }
                    mat.__rrShared = true;
                    this._attachFastObserver(mat);
                    mat.__rrHasLvlCut = hasLvlCutL;
                    this.syncDynamicProps(src, mat);
                    if (!clothOwn) this._cache.set(src, { node: mat, stamp, map: srcMap });
                    return mat;
                }

                // Shared GroundSlope Terrain Archetype Fast-Path (All Map & Neighbor Ground Chunks):
                // Dynamic TSL splat loop (mGSize.w = gGroups) + unified cliff path (band=(2,3) when !hasCliffG)
                // collapses EVERY map and neighbor terrain (1..16 ground types, with or without cliffs) into ONE
                // compiled terrain pipeline across all borders and neighbors!
                if (groundSlope && src.map && src.map.isTexture && !layers && !isPieceAtlas && !isSky && !isWater
                    && !isHaze && !isFoliage && !isEffectQuad && !isFxStreak && !isFxPuff && !isOpening && !src.isShaderMaterial) {
                    const selfLitG = !!src.__reactorSelfLit;
                    const litActiveG = isLit && !selfLitG;
                    const hasSplatG = !!(groundSlope.ground && groundSlope.ground.splat && groundSlope.ground.array && groundSlope.ground.info && (groundSlope.ground.count | 0) > 0);
                    const gCount = hasSplatG ? Math.min(16, groundSlope.ground.count | 0) : 0;
                    const gGroups = hasSplatG ? Math.ceil(gCount / 4) : 0;
                    const hasVCG = !!src.vertexColors;
                    const isVC4G = !!(hasVCG && geomAttrs && geomAttrs.color && geomAttrs.color.itemSize >= 4);
                    const hasLvlCutG = !!(isLit && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                    const useFaceG = (litActiveG && R.facesLight && R.facesLight(src)) ? 1.0 : 0.0;

                    // A weak GPU keeps the plain cliff and paint, as on WebGL (Reactor3D.WEAK_FAST_GROUND).
                    const fullG = !(R.WEAK_FAST_GROUND !== false && R.isWeakGpu && R.isWeakGpu());
                    const gArchKey = (hasSplatG ? 1 : 0) | (hasVCG ? (isVC4G ? 4 : 2) : 0)
                        | (litActiveG ? 8 : 0) | (hasLvlCutG ? 16 : 0) | (fullG ? 32 : 0);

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
                        const mGFrame = mRef("_rrGFrame", "vec4");
                        // The cliff's repeat, 1 with its picture in, 1 with the grounds' relief on; the floor's tiles.
                        const mGCliffSet = mRef("_rrGCliffSet", "vec4"), mGTiles = mRef("_rrGTiles", "vec2");
                        const mGDetail = fullG && hasSplatG ? mRef("_rrGDetail", "texture") : null;
                        const mGCliffDetail = fullG ? mRef("_rrGCliffDetail", "texture") : null, mGCliffRelief = fullG ? mRef("_rrGCliffRelief", "vec4") : null;
                        const mGSize = hasSplatG ? mRef("_rrGSize", "vec4") : null;
                        const mGCliff = mRef("_rrGCliff", "texture");
                        const mGBand = mRef("_rrGBand", "vec2");
                        const mGTint = mRef("_rrGTint", "vec3");
                        const lightFnG = this._lightFn, shadowFnG = this._shadowFn, toneFnG = this._toneFn, lvlCutFnG = this._lvlCutFn;

                        sharedGroundNode = Fn(() => {
                            if (hasLvlCutG && mLvlClip && lvlCutFnG) {
                                If(lvlCutFnG(positionWorld, normalWorld, mLvlClip).greaterThan(float(0.5)), () => { Discard(); });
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
                            // The ground as the world is one map, and the shares of its three sides where it leans.
                            const gAt = positionWorld.sub(vec3(mGFrame.x, float(0.0), mGFrame.y)).add(vec3(mGFrame.z, float(0.0), mGFrame.w)).toVar();
                            const gN = TSL.normalize(normalWorld).toVar(), gW0 = pow(abs(gN), vec3(4.0));
                            const gW = gW0.div(max(gW0.x.add(gW0.y).add(gW0.z), float(1e-4))).toVar();
                            const leans = gW.x.add(gW.z).greaterThan(float(0.01));
                            if (fullG) {
                                If(leans, () => {
                                    tex.assign(mMap.sample(gAt.zy.div(mGTiles)).mul(gW.x).add(tex.mul(gW.y)).add(mMap.sample(gAt.xy.div(mGTiles)).mul(gW.z)));
                                });
                            }
                            if (hasSplatG) {
                                // Painted ground is shaded by how it faces the key light, so a slope reads (groundTypesBodyGLSL).
                                const gLean = TSL.normalize(this._toKey(positionWorld).add(vec3(0.45, 0.0, 0.35)));
                                const gShade = clamp(max(dot(gN, gLean), float(0.0)).mul(0.65).add(0.35).div(max(gLean.y, float(0.05)).mul(0.65).add(0.35)), float(0.5), float(1.25)).toVar();
                                const gInX = positionWorld.x.sub(mGFrame.x);
                                const gInZ = positionWorld.z.sub(mGFrame.y);
                                const gAtX = gInX.add(mGFrame.z);
                                const gAtZ = gInZ.add(mGFrame.w);
                                const suv = vec2(gInX.div(mGSize.x), gInZ.div(mGSize.y));
                                const gAtXZ = vec2(gAtX, gAtZ);
                                const wn = float(0.5).toVar();
                                const wnReady = float(0.0).toVar();
                                const nGrp = int(mGSize.w);
                                TSL.Loop({ start: int(0), end: nGrp, type: "int", condition: "<" }, ({ i: gk }) => {
                                    const wk = mGSplat.sample(suv).depth(gk);
                                    for (let ch = 0; ch < 4; ch++) {
                                        const gi = gk.mul(int(4)).add(int(ch));
                                        const wVal = ch === 0 ? wk.x : (ch === 1 ? wk.y : (ch === 2 ? wk.z : wk.w));
                                        If(float(gi).add(float(0.5)).lessThan(mGSize.z).and(wVal.greaterThan(float(0.004))), () => {
                                            const info1 = mGInfo.load(TSL.ivec2(gi, int(1)));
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
                                                    const info0 = mGInfo.load(TSL.ivec2(gi, int(0)));
                                                    const gUv = vec2(gAtX.mul(info0.w), gAtZ.mul(info0.w));
                                                    const slice = int(info1.y.add(0.5));
                                                    const tc = vec3(mGArray.sample(gUv).depth(slice).rgb).toVar();
                                                    If(leans, () => {
                                                        const at = gAt.mul(info0.w);
                                                        tc.assign(mGArray.sample(at.zy).depth(slice).rgb.mul(gW.x).add(tc.mul(gW.y)).add(mGArray.sample(at.xy).depth(slice).rgb.mul(gW.z)));
                                                    });
                                                    tc.mulAssign(info0.rgb.mul(gShade));
                                                    if (mGDetail) {
                                                        If(info1.z.greaterThan(float(0.5)).and(mGCliffSet.z.greaterThan(float(0.5))), () => {
                                                            const set = vec4(mGInfo.load(TSL.ivec2(gi, int(2)))).toVar(), relief = vec4(mGDetail.sample(gUv).depth(slice)).toVar();
                                                            tc.assign(this._detailShadeFn(tc, gN, TSL.normalize(this._detailAxis(relief, gN, 1, set.x)), relief.w, positionWorld, set));
                                                        });
                                                    }
                                                    tex.rgb.assign(mix(tex.rgb, tc, blend));
                                                });
                                            });
                                        });
                                    }
                                });
                            }
                            // Rock where it is steep, its edge wandering and the earth bare along it (Reactor3D.GROUND_SLOPE_MAP_GLSL).
                            const steep = float(1.0).sub(abs(gN.y));
                            const cliffAt = gAt.mul(mGCliffSet.x).toVar();
                            If(mGCliffSet.y.greaterThan(float(0.5)).and(steep.greaterThan(mGBand.x.sub(0.12))), () => {
                                const rock = mGCliff.sample(cliffAt.zy).rgb.mul(gW.x).add(mGCliff.sample(cliffAt.xz).rgb.mul(gW.y)).add(mGCliff.sample(cliffAt.xy).rgb.mul(gW.z)).toVar();
                                const edge = gNoise(gAt.xz.mul(0.3).add(gAt.y.mul(0.2))).mul(0.6).add(gNoise(gAt.xz.mul(1.6).sub(gAt.y.mul(0.7))).mul(0.4)).toVar();
                                const lum = dot(rock, vec3(0.299, 0.587, 0.114)).toVar();
                                if (mGCliffDetail) {
                                    If(mGCliffRelief.w.greaterThan(float(0.5)), () => {
                                        rock.assign(this._detailSides(rock, c => mGCliffDetail.sample(c), cliffAt, gN, gW, mGCliffRelief));
                                    });
                                }
                                const side = gN.x.mul(0.5).add(0.5).mul(0.2).add(0.6).add(gN.z.mul(0.5).add(0.5).mul(0.12));
                                rock.mulAssign(gN.y.greaterThan(float(0.0)).select(side.add(float(1.0).sub(side).mul(min(float(1.0), gN.y.mul(1.25)))), side.mul(gN.y.mul(0.5).add(1.0))));
                                rock.mulAssign(vec3(mGTint).mul(edge.mul(0.27).add(0.68)));
                                const cliff = smoothstep(mGBand.x, mGBand.y, steep.add(edge.sub(0.5).mul(0.16)).add(lum.sub(0.4).mul(0.1))).toVar();
                                const earth = cliff.mul(float(1.0).sub(cliff)).mul(4.0);
                                tex.rgb.assign(mix(tex.rgb, tex.rgb.mul(vec3(0.62, 0.52, 0.4)), earth.mul(0.55)));
                                tex.rgb.assign(mix(tex.rgb, rock, cliff));
                            });
                            base.rgb.mulAssign(tex.rgb);
                            base.a.mulAssign(tex.a);
                            const litRgb = base.rgb.toVar();
                            if (litActiveG) {
                                const shVal = shadowFnG(positionWorld, normalWorld, mFlags.x);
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
                        mat._rrGSize = new T.Vector4((g.size ? g.size.x : g.width) || 1, (g.size ? g.size.y : g.height) || 1, gCount, gGroups);
                    }
                    mat.__rrGroundSlope = groundSlope;
                    mat._rrGFrame = new T.Vector4(0, 0, 0, 0);
                    mat._rrGTiles = new T.Vector2(1, 1);
                    mat._rrGCliff = this._white1x1;
                    mat._rrGBand = new T.Vector2(2.0, 3.0);
                    mat._rrGTint = new T.Vector3(1, 1, 1);
                    mat._rrGCliffSet = new T.Vector4(0.5, 0, 0, 0);
                    if (fullG) {
                        mat._rrGDetail = this._dummyArr1x1;
                        mat._rrGCliffDetail = this._white1x1;
                        mat._rrGCliffRelief = new T.Vector4(1, 0, 0.5, 0);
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
                        const mCutP = hasCutawayP ? mRef("_rrCut", "vec4") : null;
                        const mPieceUvTex = mRef("_rrPieceUvTex", "texture");
                        const mPieceDetails = mRef("_rrPieceDetails", "texture");
                        const lightFnP = this._lightFn, shadowFnP = this._shadowFn, toneFnP = this._toneFn, lvlCutFnP = this._lvlCutFn;

                        sharedPieceNode = Fn(() => {
                            if (hasLvlCutP && mLvlClip && lvlCutFnP) {
                                If(lvlCutFnP(positionWorld, normalWorld, mLvlClip).greaterThan(float(0.5)), () => { Discard(); });
                            }
                            if (hasCutawayP) {
                                const wp = positionWorld;
                                const inCutBoxP = mFlags.y.greaterThan(float(0.5))
                                    .and(wp.x.greaterThanEqual(sn.cutBox.x))
                                    .and(wp.z.greaterThanEqual(sn.cutBox.y))
                                    .and(wp.x.lessThanEqual(sn.cutBox.z))
                                    .and(wp.z.lessThanEqual(sn.cutBox.w));
                                If(inCutBoxP, () => {
                                    const cutLimP = sn.cutTop.toVar();
                                    If(sn.cutGround.w.greaterThan(float(0.0)), () => {
                                        const gUvP = clamp(wp.xz.mul(sn.cutGround.xy), vec2(0.0), vec2(1.0));
                                        const gRgP = sn.cutGroundTex.sample(gUvP).rg;
                                        cutLimP.addAssign(sn.cutGround.z.add(gRgP.x.add(gRgP.y.div(float(255.0))).mul(sn.cutGround.w)));
                                    });
                                    If(wp.y.greaterThan(cutLimP), () => { Discard(); });
                                });
                                this._cutSeen(mCutP, true);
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
                            const relief = vec4(mPieceUvTex.load(TSL.ivec2(layer, int(2)))).toVar();
                            const faceP = isTriP ? null : this._flatFace().toVar();
                            if (isTriP) {
                                const triS = mPieceUvTex.load(TSL.ivec2(layer, int(1))).x;
                                const ng = TSL.normalize(normalWorld);
                                const tw0 = pow(abs(ng), vec3(4.0));
                                const tw = tw0.div(max(tw0.x.add(tw0.y).add(tw0.z), float(1e-4)));
                                const tp = positionWorld.mul(triS);
                                const tx = mPieceMaps.sample(tp.zy).depth(layer);
                                const ty = mPieceMaps.sample(tp.xz).depth(layer);
                                const tz = mPieceMaps.sample(tp.xy).depth(layer);
                                const tex = tx.mul(tw.x).add(ty.mul(tw.y)).add(tz.mul(tw.z));
                                base.rgb.mulAssign(tex.rgb);
                                base.a.mulAssign(tex.a);
                                If(relief.w.greaterThan(float(0.5)), () => {
                                    base.rgb.assign(this._detailSides(base.rgb, c => mPieceDetails.sample(c).depth(layer), tp, ng, tw, relief));
                                });
                            } else {
                                const ux = mPieceUvTex.load(TSL.ivec2(layer, int(0)));
                                // The layers are packed bottom row first, as a texture's v runs: read as they lie, here as on WebGL2.
                                const pUv = uv().mul(ux.xy).add(ux.zw);
                                const tex = mPieceMaps.sample(pUv).depth(layer);
                                base.rgb.mulAssign(tex.rgb);
                                base.a.mulAssign(tex.a);
                                If(relief.w.greaterThan(float(0.5)), () => {
                                    base.rgb.assign(this._detailFace(base.rgb, mPieceDetails.sample(pUv).depth(layer), faceP, relief));
                                });
                            }
                            if (hasAlphaP) {
                                If(base.a.lessThan(mFlags.z), () => { Discard(); });
                            }
                            const litRgb = base.rgb.toVar();
                            if (litActiveP) {
                                const shVal = recvShadowP ? shadowFnP(positionWorld, normalWorld, mFlags.x) : float(1.0);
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
                    if (hasCutawayP) this._setCut(mat, src);
                    const maxLayers = (ud && ud.rrPieceAtlasMax) || 64;
                    // A row each: the picture's repeat and place, a rock's scale, the relief's settings (its last 1 when it shows).
                    const uvData = new Float32Array(maxLayers * 3 * 4);
                    for (let i = 0; i < maxLayers; i++) {
                        uvData[i * 4] = 1; uvData[i * 4 + 1] = 1;
                        uvData[(maxLayers + i) * 4] = 1 / (R.ROCK_UV || 2);
                    }
                    const uvTex = new T.DataTexture(uvData, maxLayers, 3, T.RGBAFormat, T.FloatType);
                    uvTex.magFilter = uvTex.minFilter = T.NearestFilter;
                    uvTex.generateMipmaps = false;
                    uvTex.needsUpdate = true;
                    mat._rrPieceUvTex = uvTex;
                    mat._rrPieceDetails = this._dummyArr1x1;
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

                // Shared Foliage Archetype Fast-Path (All Instanced Grass/Foliage/Crystal Chunks across maps share ONE pipeline + 1-tap shadow)
                if (isFoliage && object && object.geometry && object.geometry.attributes && object.geometry.attributes.aFolBase) {
                    const fOwn = ud.rrFoliage;
                    mat._rrFolRoot = fOwn.rrFolRoot && fOwn.rrFolRoot.value ? fOwn.rrFolRoot.value.clone() : new T.Color(0.15, 0.35, 0.12);
                    mat._rrFolTip = fOwn.rrFolTip && fOwn.rrFolTip.value ? fOwn.rrFolTip.value.clone() : new T.Color(0.35, 0.62, 0.22);
                    mat._rrFolGlow = fOwn.rrFolGlow ? (Number(fOwn.rrFolGlow.value) || 0) : 0;
                    mat._rrFolMix = fOwn.rrFolMix ? (Number(fOwn.rrFolMix.value) || 0) : 0;
                    const cacheKey = typeof src.customProgramCacheKey === "function" ? String(src.customProgramCacheKey() || "") : "";
                    mat._rrFolCrystal = cacheKey.indexOf("crystals") >= 0 ? 1.0 : 0.0;
                    if (!this._foliagePosNode) {
                        const pg = TSL.positionGeometry;
                        const mFolCrystalPos = TSL.materialReference("_rrFolCrystal", "float");
                        this._foliagePosNode = Fn(() => {
                            const aBase = attribute("aFolBase", "vec4");
                            const aShape = attribute("aFolShape", "vec4");
                            const aTint = attribute("aFolTint", "vec4");
                            const t = clamp(pg.y, float(0.0), float(1.0));
                            const side = pg.x;
                            const isCryst = mFolCrystalPos.greaterThan(float(0.5));
                            const which = isCryst.select(TSL.floor(pg.z.mul(0.5)), pg.z);
                            const cross = isCryst.select(TSL.mod(pg.z, float(2.0)), float(0.0));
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
                                const lean = aShape.z.mul(float(0.75).add(jit.mul(0.5)));
                                const spread = float(0.05).add(jit.mul(0.07));
                                If(isCryst, () => {
                                    // Crystal shard: crossed cards wide at the shoulder, pointed at the tip, never swaying in wind
                                    const shoulder = t.lessThan(float(0.55))
                                        .select(float(0.5).add(t.mul(0.5 / 0.55)), float(1.0).sub(t).div(float(0.45)));
                                    const cw = aShape.y.mul(grow).mul(shoulder).mul(float(0.55).add(jit.mul(0.9)));
                                    const cardX = cross.lessThan(float(0.5)).select(acrossX, dirX);
                                    const cardZ = cross.lessThan(float(0.5)).select(acrossZ, dirZ);
                                    const off = spread.mul(which.greaterThan(float(0.5)).select(float(1.0), float(0.3))).add(which.mul(0.17));
                                    const px = aBase.x.add(dirX.mul(off)).add(cardX.mul(side.mul(cw).mul(0.5))).add(dirX.mul(lean.mul(t).mul(h).mul(0.6)));
                                    const py = aBase.y.add(t.mul(h));
                                    const pz = aBase.z.add(dirZ.mul(off)).add(cardZ.mul(side.mul(cw).mul(0.5))).add(dirZ.mul(lean.mul(t).mul(h).mul(0.6)));
                                    outP.assign(vec3(px, py, pz));
                                }).Else(() => {
                                    const w = aShape.y.mul(grow).mul(pow(max(float(1.0).sub(t), float(0.001)), float(0.75)));
                                    const sway = sin(sn.time.mul(2.3).add(aTint.w).add(aBase.x.mul(0.37)).add(aBase.z.mul(0.29)))
                                        .mul(0.18).mul(t).mul(t).mul(h);
                                    const px = aBase.x.add(dirX.mul(spread)).add(acrossX.mul(side.mul(w).mul(0.5)))
                                        .add(dirX.mul(lean.mul(t).mul(t).mul(h))).add(sway);
                                    const py = aBase.y.add(t.mul(h).mul(float(1.0).sub(lean.mul(t).mul(0.25))));
                                    const pz = aBase.z.add(dirZ.mul(spread)).add(acrossZ.mul(side.mul(w).mul(0.5)))
                                        .add(dirZ.mul(lean.mul(t).mul(t).mul(h)));
                                    outP.assign(vec3(px, py, pz));
                                });
                            });
                            return outP;
                        })();
                        const folLight = float(R.FOLIAGE_LIGHT || 0.4);
                        const folGlowGain = float(R.FOLIAGE_GLOW || 1.1);
                        const lightFnFol = this._lightFn;
                        const shadowFnFol = this._shadowFnFast || this._shadowFn;
                        const toneFnFol = this._toneFn;
                        const mFolRoot = TSL.materialReference("_rrFolRoot", "color");
                        const mFolTip = TSL.materialReference("_rrFolTip", "color");
                        const mFolGlow = TSL.materialReference("_rrFolGlow", "float");
                        const mFolMix = TSL.materialReference("_rrFolMix", "float");
                        const mFolCrystal = TSL.materialReference("_rrFolCrystal", "float");
                        const vFolT = TSL.varying(clamp(pg.y, float(0.0), float(1.0)));
                        const vFolSide = TSL.varying(clamp(abs(pg.x), float(0.0), float(1.0)));
                        const vFolCross = TSL.varying(TSL.mod(pg.z, float(2.0)));
                        const vFolTint = TSL.varying(attribute("aFolTint", "vec4").rgb);
                        this._foliageColorNode = Fn(() => {
                            const t = vFolT;
                            const sideShade = float(0.8).add(float(0.2).mul(float(1.0).sub(vFolSide)));
                            const baseMix = mix(vec3(mFolRoot.r, mFolRoot.g, mFolRoot.b), vec3(mFolTip.r, mFolTip.g, mFolTip.b), t).mul(vFolTint);
                            const col = baseMix.toVar();
                            If(mFolCrystal.greaterThan(float(0.5)), () => {
                                const shard = pow(max(vFolTint, vec3(0.0001)), vec3(2.2));
                                const mixedShard = mix(shard.mul(0.45), mix(shard, vec3(1.0), float(0.4)), t);
                                const cBase = mFolMix.greaterThan(float(0.5)).select(mixedShard, baseMix);
                                const faceGain = vFolCross.lessThan(float(0.5)).select(float(1.0), float(0.6)).mul(float(1.25).add(t.mul(0.5)));
                                col.assign(cBase.mul(faceGain));
                            });
                            col.mulAssign(float(0.32).add(t.mul(0.68)).mul(folLight).mul(sideShade));
                            const folVis = shadowFnFol(positionWorld, vec3(0.0, 1.0, 0.0), float(0.0));
                            const lit = col.mul(lightFnFol(positionWorld, vec3(0.0, 1.0, 0.0), float(0.0), float(0.0), folVis)).toVar();
                            If(mFolGlow.greaterThan(float(0.001)), () => {
                                const gAmt = clamp(mFolGlow.mul(t).mul(t), float(0.0), float(1.0));
                                lit.assign(mix(lit, max(lit, col.mul(folGlowGain)), gAmt));
                            });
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
                            const sh = shadowFnB(positionWorld, upN, float(0.0));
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
                const stylizeFn = this._stylizeFn;
                const shadingCode = (ud && ud.rrShading > 0) ? Number(ud.rrShading) : 0;
                const uShading = shadingCode > 0 ? uniform(shadingCode) : null;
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

                const hasLvlCutF = !!(isLit && !(object && object.isSkinnedMesh) && (src.__rrLvlClip || this.hasActiveLvlCuts()));
                const hasCutawayF = !!(isLit && isPieces);
                const hasModelCutF = this._wantsModelCut(src), uCutF = hasCutawayF || hasModelCutF ? uniform(this._setCut(mat, src, hasModelCutF)) : null;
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
                        If(lvlCutFn(positionWorld, normalWorld, uLvlClip).greaterThan(float(0.5)), () => { Discard(); });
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
                    if (uCutF) this._cutSeen(uCutF, hasCutawayF);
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
                        return vec4(this._skyOutFn(base.rgb), base.a);
                    }
                    const litRgb = base.rgb.toVar();
                    const shVal = float(1.0).toVar();
                    if (isLit && !selfLit) {
                        const lightN = useFace.greaterThan(float(0.5)).select(this._faceNormalFn(positionWorld, normalWorld), normalWorld).toVar();
                        shVal.assign(shadowFn(positionWorld, lightN, useFace));
                        const archFlagF = (isPieces && !src.__reactorRock) ? float(1.0) : float(0.0);
                        const lightTerm = lightFn(positionWorld, lightN, useFace, archFlagF, shVal);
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
                    if (uShading && stylizeFn) {
                        litRgb.assign(stylizeFn(litRgb, positionWorld, normalWorld, uShading));
                    }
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

            /** Whether a material is a placed model's that may lose pixels (_modelCutFn): never a character's own, but while it dissolves. */
            _wantsModelCut(src) {
                if (!src || !src.__reactorLit || !src.__reactorModel || src.__reactorPieces) return false;
                const d = src.userData || {}, body = d.rrCutBody ? d.rrCutBody.value : 0;
                if (d.rrDissolve) return true;
                return !(body === 1 || (body >= 2 && d.rrCutWas === 1));
            },
            /** The cut of a pixel already on its way (`cut`: height, body, dissolve front, ghost copy). Outside any branch: it takes derivatives. */
            _cutSeen(cut, piece) {
                const TSL = root.THREE.TSL, at = TSL.positionWorld;
                const face = TSL.normalize(TSL.cross(TSL.dFdx(at), TSL.dFdy(at))).toVar();
                const gone = piece ? this._pieceCutFn(at, face, cut.w) : this._modelCutFn(at, face, cut, TSL.screenCoordinate.xy);
                TSL.If(gone.greaterThan(TSL.float(0.5)), () => { TSL.Discard(); });
            },
            _setCut(mat, src, model) {
                mat.__rrHasModelCut = !!model;
                mat._rrCut = new root.THREE.Vector4(1e9, 0, -1e9, src.__reactorGhost ? 1 : 0);
                this._syncCut(src, mat);
                return mat._rrCut;
            },
            _syncCut(src, mat) {
                const cut = mat._rrCut, d = src.userData;
                if (!cut || !d) return false;
                const top = d.rrFightStump ? d.rrFightStump.value : 1e9, body = d.rrCutBody ? d.rrCutBody.value : 0, front = d.rrDissolve ? d.rrDissolve.value : -1e9;
                if (cut.x === top && cut.y === body && cut.z === front) return false;
                cut.set(top, body, front, cut.w);
                return true;
            },
            _syncLook(src, mat) {
                const look = mat._rrLookA && R.lookOf(src);
                if (!look || (mat._rrLookA.equals(look.a) && mat._rrLookB.equals(look.b))) return false;
                mat._rrLookA.copy(look.a);
                mat._rrLookB.copy(look.b);
                return true;
            },

            /** A floor's cliff (its picture once it is in, its slope, tint and repeat) and the relief of it and of the painted grounds. */
            _syncCliff(groundSlope, mat) {
                let changed = false;
                const cliff = groundSlope.cliff && groundSlope.cliff.isTexture && !groundSlope.noCliff && groundSlope.cliff.image ? groundSlope.cliff : null, detail = cliff && groundSlope.detail;
                const put = (name, x, y, z, w) => {
                    const v = mat[name];
                    if (v.x === x && v.y === y && (z === undefined || v.z === z) && (w === undefined || v.w === w)) return;
                    v.set(x, y, z, w);
                    changed = true;
                };
                const show = (name, texture) => { if (mat[name] !== texture) { mat[name] = texture; changed = true; } };
                const on = !R.GROUND_DETAIL_SYNC || !R.Quality || !R.Quality.detailMaps || R.Quality.detailMaps();
                put("_rrGCliffSet", detail && detail.triScale ? detail.triScale.value : 1 / (R.ROCK_UV || 2), cliff ? 1 : 0, on ? 1 : 0, 0);
                if (groundSlope.tiles) put("_rrGTiles", groundSlope.tiles.x || 1, groundSlope.tiles.y || 1);
                if (cliff) {
                    show("_rrGCliff", cliff);
                    if (groundSlope.band) put("_rrGBand", groundSlope.band.x, Math.max(groundSlope.band.y, groundSlope.band.x + 0.02));
                    if (groundSlope.tint) put("_rrGTint", groundSlope.tint.x, groundSlope.tint.y, groundSlope.tint.z);
                }
                if (mat._rrGCliffRelief) {
                    if (groundSlope.ground && groundSlope.ground.detail) show("_rrGDetail", groundSlope.ground.detail);
                    if (detail && detail.maps) {
                        show("_rrGCliffDetail", detail.map.value);
                        const p = detail.params.value;
                        put("_rrGCliffRelief", p.x, p.y, p.z, p.w);
                    } else put("_rrGCliffRelief", 1, 0, 0.5, 0);
                }
                return changed;
            },

            /** A piece material's repeat, relief and sheen: read from its files after the piece is laid. */
            _syncDetail(src, mat) {
                const detail = mat.__rrDetailOf, set = detail.params.value, map = src.map;
                let changed = false;
                if (mat._rrMapFit) {
                    const k = detail.uvScale.value, x = (map && map.repeat ? map.repeat.x : 1) * k, y = (map && map.repeat ? map.repeat.y : 1) * k;
                    const u = (map && map.offset ? map.offset.x : 0) * k, v = (map && map.offset ? map.offset.y : 0) * k, fit = mat._rrMapFit;
                    if (fit.x !== x || fit.y !== y || fit.z !== u || fit.w !== v) { fit.set(x, y, u, v); changed = true; }
                } else if (mat._rrTriScale !== undefined && mat._rrTriScale !== detail.triScale.value) { mat._rrTriScale = detail.triScale.value; changed = true; }
                if (mat._rrDetailSet) {
                    if (mat._rrDetailMap !== detail.map.value) { mat._rrDetailMap = detail.map.value; changed = true; }
                    if (!mat._rrDetailSet.equals(set)) { mat._rrDetailSet.copy(set); changed = true; }
                }
                return changed;
            },

            /**
             * Materials changed since the last frame (Reactor3D.touchMaterial): their values go to the shaders now, wherever
             * the mesh is drawn, and one that needs another shader for it (a body that begins to dissolve, a variant's first
             * colour) is made anew at the scene's next full pass.
             */
            _touched: new Set(),
            _remade: 0,
            PLAIN: ["opacity", "transparent", "depthWrite", "side"],
            syncTouched(scene, st) {
                if (this._touched.size) {
                    for (const material of this._touched) {
                        const src = material.__rrSrcMat || material, entry = this._cache.get(src), mat = entry && entry.node;
                        if (!mat) continue;
                        if ((mat.__rrHasModelCut === false && this._wantsModelCut(src))
                            || (mat.__rrShared && mat.__rrNeedsUv && mat._rrBlend && !mat._rrLTable && !mat._rrLookA !== !(R.lookOf && R.lookOf(src)))) {
                            this._cache.delete(src);
                            mat.__rrOutdated = true;
                            this._remade++;
                            continue;
                        }
                        const was = mat.__rrDynVer | 0, written = material === mat;
                        let changed = false;
                        // Whoever flashes or recolours a mesh writes the material it draws with; the other of the two follows.
                        const from = written ? mat : src, to = written ? src : mat;
                        if (from.color && to.color && !from.color.equals(to.color)) { to.color.copy(from.color); changed = true; }
                        for (const key of this.PLAIN) if (from[key] !== undefined && from[key] !== to[key]) { to[key] = from[key]; changed = true; }
                        if (written && mat.map !== src.map && mat.map !== this._white1x1) {
                            src.map = mat.map;
                            entry.map = this.mapOf(src);
                            changed = true;
                        }
                        this.syncDynamicProps(src, mat);
                        if (changed && (mat.__rrDynVer | 0) === was) mat.__rrDynVer = (was + 1) | 0;
                        if ((mat.__rrDynVer | 0) !== was) this._moved = true;
                    }
                    this._touched.clear();
                }
                if (this._moved) {
                    // A bundle that holds one of them is recorded again.
                    this._moved = false;
                    scene._rrBundleGen = scene._rrBundleFastFrame = undefined;
                }
                if (st.remade !== undefined && st.remade !== this._remade) scene.__rrMatDirty = true;
                st.remade = this._remade;
            },

            syncDynamicProps(src, mat) {
                if (!src || !mat) return;
                // Ultra-fast common path for regular shared character/prop materials (95% of st.dynamic entries):
                // skips 12 specialty effect/water/battle branch checks and avoids redundant writes when unchanged.
                if (mat.__rrShared && !mat.__rrFallSync && !mat.__rrFoamSync && !mat.__rrIsSky
                    && !mat.__rrGroundSlope && !mat.__rrPieceAtlasU && !mat.__rrDetailOf) {
                    let dynChanged = false;
                    if (src.color && mat.color && (mat.color.r !== src.color.r || mat.color.g !== src.color.g || mat.color.b !== src.color.b)) {
                        mat.color.copy(src.color);
                    }
                    const op = src.opacity !== undefined ? src.opacity : 1;
                    if (mat.opacity !== op) mat.opacity = op;
                    const tr = !!src.transparent;
                    if (mat.transparent !== tr) mat.transparent = tr;
                    const dw = src.depthWrite !== undefined ? src.depthWrite : true;
                    if (mat.depthWrite !== dw) mat.depthWrite = dw;
                    if (mat.side !== src.side) mat.side = src.side;
                    if (this._syncCut(src, mat)) dynChanged = true;
                    if (this._syncLook(src, mat)) dynChanged = true;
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
                        if (mat._rrDepthParams) {
                            const dl = udS.rrDepthLift ? (Number(udS.rrDepthLift.value) || 0) : 0;
                            const dx = udS.rrDepthShiftX ? (Number(udS.rrDepthShiftX.value) || 0) : 0;
                            const dz = udS.rrDepthShiftZ ? (Number(udS.rrDepthShiftZ.value) || 0) : 0;
                            if (mat._rrDepthParams.x !== dl || mat._rrDepthParams.y !== dx || mat._rrDepthParams.z !== dz) {
                                mat._rrDepthParams.set(dl, dx, dz);
                                dynChanged = true;
                            }
                        }
                    }
                    if (dynChanged) mat.__rrDynVer = ((mat.__rrDynVer || 0) + 1) | 0;
                    return;
                }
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
                if (mat.__rrWaterHazeUniforms && src.uniforms) {
                    const wh = mat.__rrWaterHazeUniforms, su = src.uniforms;
                    if (su.colour && su.colour.value) wh.uCol.value.copy(su.colour.value);
                    if (su.strength) wh.uStr.value = Number(su.strength.value) || 0;
                    return;
                }
                if (mat.__rrOpeningSparksUniforms && src.uniforms) {
                    const os = mat.__rrOpeningSparksUniforms, su = src.uniforms;
                    if (su.rrFlare) os.uFlare.value = Number(su.rrFlare.value) || 0;
                    if (su.rrColor && su.rrColor.value) os.uCol.value.copy(su.rrColor.value);
                    return;
                }
                if (mat.__rrFallSprayUniforms && src.uniforms && src.uniforms.rrWaterGlow && src.uniforms.rrWaterGlow.value) {
                    mat.__rrFallSprayUniforms.uWGlow.value.copy(src.uniforms.rrWaterGlow.value);
                    return;
                }
                if (mat.__rrBattleFragUniforms && src.uniforms && src.uniforms.uTime) {
                    mat.__rrBattleFragUniforms.uTime.value = Number(src.uniforms.uTime.value) || 0;
                    return;
                }
                if (mat.__rrBattleShardUniforms && src.uniforms && src.uniforms.uTime) {
                    mat.__rrBattleShardUniforms.uTime.value = Number(src.uniforms.uTime.value) || 0;
                    return;
                }
                if (mat.__rrShared) {
                    let dynChanged = false;
                    if (mat.__rrFallSync && src.userData) {
                        const udF = src.userData;
                        if (udF.rrFallTint && mat._rrFallTint && !mat._rrFallTint.equals(udF.rrFallTint)) { mat._rrFallTint.copy(udF.rrFallTint); dynChanged = true; }
                        if (udF.rrWaterGlow && mat._rrWGlow && !mat._rrWGlow.equals(udF.rrWaterGlow)) { mat._rrWGlow.copy(udF.rrWaterGlow); dynChanged = true; }
                        if (udF.rrWaterForm && mat._rrWForm && !mat._rrWForm.equals(udF.rrWaterForm)) { mat._rrWForm.copy(udF.rrWaterForm); dynChanged = true; }
                    }
                    if (mat.__rrFoamSync && src.userData && src.userData.rrWaterGlow && mat._rrWGlow && !mat._rrWGlow.equals(src.userData.rrWaterGlow)) {
                        mat._rrWGlow.copy(src.userData.rrWaterGlow);
                        dynChanged = true;
                    }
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
                            if (mat._rrGSize) {
                                const gx = (gs.ground.size ? gs.ground.size.x : gs.ground.width) || 1;
                                const gy = (gs.ground.size ? gs.ground.size.y : gs.ground.height) || 1;
                                const gc = Math.min(16, gs.ground.count | 0);
                                const gg = Math.ceil(gc / 4);
                                if (mat._rrGSize.x !== gx || mat._rrGSize.y !== gy || mat._rrGSize.z !== gc || mat._rrGSize.w !== gg) {
                                    mat._rrGSize.set(gx, gy, gc, gg);
                                    dynChanged = true;
                                }
                            }
                        }
                        if (this._syncCliff(gs, mat)) dynChanged = true;
                    }
                    if (mat.__rrPieceAtlasU) {
                        const pu = mat.__rrPieceAtlasU;
                        if (pu.rrPieceMaps && pu.rrPieceMaps.value && mat._rrPieceMaps !== pu.rrPieceMaps.value) {
                            mat._rrPieceMaps = pu.rrPieceMaps.value;
                            dynChanged = true;
                        }
                        const details = pu.rrPieceDetails && pu.rrPieceDetails.value;
                        if (details && details.image && details.image.width > 1 && mat._rrPieceDetails !== details) { mat._rrPieceDetails = details; dynChanged = true; }
                        const reliefs = pu.rrPieceDetParams && pu.rrPieceDetParams.value;
                        const showsRelief = !!(reliefs && pu.rrPieceDetailOn && pu.rrPieceDetailOn.value > 0.5 && mat._rrPieceDetails !== this._dummyArr1x1);
                        const uvArr = pu.rrPieceUvXform && pu.rrPieceUvXform.value;
                        const triArr = pu.rrPieceTriScale && pu.rrPieceTriScale.value;
                        const pStamp = (uvArr && uvArr.__rrStamp) || 0;
                        if (uvArr && mat.__rrPieceUvData && (mat.__rrPieceStamp !== pStamp || mat.__rrPieceRelief !== showsRelief)) {
                            mat.__rrPieceStamp = pStamp;
                            mat.__rrPieceRelief = showsRelief;
                            const maxL = mat.__rrPieceAtlasMax || 64;
                            const dst = mat.__rrPieceUvData;
                            const copyLen = Math.min(maxL * 4, uvArr.length);
                            for (let k = 0; k < copyLen; k++) dst[k] = uvArr[k];
                            if (triArr) {
                                const triLen = Math.min(maxL, triArr.length);
                                for (let k = 0; k < triLen; k++) dst[(maxL + k) * 4] = triArr[k];
                            }
                            if (reliefs) for (let k = 0, n = Math.min(maxL * 4, reliefs.length); k < n; k++) dst[maxL * 8 + k] = k % 4 === 3 && !showsRelief ? 0 : reliefs[k];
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
                    if (this._syncCut(src, mat)) dynChanged = true;
                    if (this._syncLook(src, mat)) dynChanged = true;
                    if (mat.__rrDetailOf && this._syncDetail(src, mat)) dynChanged = true;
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
                        if (mat._rrDepthParams) {
                            const dl = udS.rrDepthLift ? (Number(udS.rrDepthLift.value) || 0) : 0;
                            const dx = udS.rrDepthShiftX ? (Number(udS.rrDepthShiftX.value) || 0) : 0;
                            const dz = udS.rrDepthShiftZ ? (Number(udS.rrDepthShiftZ.value) || 0) : 0;
                            if (mat._rrDepthParams.x !== dl || mat._rrDepthParams.y !== dx || mat._rrDepthParams.z !== dz) {
                                mat._rrDepthParams.set(dl, dx, dz);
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
                this._syncCut(src, mat);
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
                    st = { frame: 0, lastChildren: -1, lastSubCount: -1, lastPrepFrame: -1, hadLvlCuts: false, groupCounts: new WeakMap(), childSigs: new WeakMap(), dynamic: new Set(), effectQuads: new Set(), worldDynamic: new Set(), videos: new Set(), noShadow: [], noEnv: [], noShadowSet: new WeakSet(), noEnvSet: new WeakSet(), warmPriority: [], warmQueue: [], warmedPipes: new Set(), queuedPipes: new Set(), texQueue: [], warmedTex: new WeakSet(), geomQueue: [], warmedGeom: new WeakSet() };
                    this._sceneState.set(scene, st);
                }
                const gFrameP = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const childCount = scene.children ? scene.children.length : 0;
                // On intermediate 144 Hz FramePacing refreshes (same Graphics.frameCount), no new meshes/materials
                // were added — skip group-signature scanning completely unless explicitly flagged dirty!
                if (st.frame > 1 && gFrameP > 0 && st.lastPrepFrame === gFrameP && !scene.__rrMatDirty && childCount === st.lastChildren) {
                    return;
                }
                st.lastPrepFrame = gFrameP;
                st.frame++;
                const nowLvlCuts = this.hasActiveLvlCuts();
                const lvlCutActivated = nowLvlCuts && !st.hadLvlCuts;
                if (lvlCutActivated) st.hadLvlCuts = true;
                // Track per-group and per-holder signatures so adding 1 model, foliage chunk, or StillParts mesh
                // only traverses THAT specific child (~5 meshes) instead of all 1,600+ meshes in character-models!
                const checkDeep = st.frame === 1 || (st.frame % 180) === 0;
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
                this.syncTouched(scene, st);
                const matDirty = !!scene.__rrMatDirty;
                if (matDirty) scene.__rrMatDirty = false;
                st.lastChildren = childCount;
                const doFullScan = st.frame === 1 || matDirty || lvlCutActivated;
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
                    const isFastDynNode = (m, origM, isDynH) => !!(m && (m.__rrIsSky || m.__rrIsStraightDepth || m.__rrHazeShared || m.__rrHazeUniforms || m.__rrWaterHazeUniforms || m.__rrWaterUniforms || m.__rrFallSync || m.__rrFoamSync || m.__rrFallSprayUniforms || m.__rrEffectQuadUniforms || m.__rrOpeningUniforms || m.__rrOpeningSparksUniforms || m.__rrFxStreakUniforms || m.__rrBattleFragUniforms || m.__rrBattleShardUniforms || (m.__rrUniforms && m.__rrUniforms.uSkyWindow) || (isDynH && origM && origM.userData && origM.userData.rrBlend)));
                    const isWorldDynNode = m => !!(m && (m.__rrGroundSlope || m.__rrPieceAtlasU || m.__rrDetailOf));
                    const registerDyn = (m, origM, isDynH) => {
                        if (m && origM) origM.__rrWgpuNode = m;
                        if (m && m.__rrEffectQuadUniforms) st.effectQuads.add(origM);
                        if (isFastDynNode(m, origM, isDynH)) st.dynamic.add(origM);
                        else if (isWorldDynNode(m)) st.worldDynamic.add(origM);
                    };
                    const isStaticWorldObj = (obj, oUd) => {
                        if (!obj.isMesh || obj.isLine || obj.isLineSegments || obj.isSprite || obj.isPoints) return false;
                        if (oUd && (oUd.__reactorOverlay || oUd.rrDoor)) return false;
                        if (oUd && (oUd.roomPiece || oUd.pieceChunk || oUd.rrBatch || oUd.rrFoliageChunk || oUd.rrStillInstances)) return true;
                        for (let p = obj.parent; p; p = p.parent) {
                            const pn = p.name || "";
                            if (pn === "character-models" || pn === "model-props" || pn === "editor-events"
                                || pn === "level-marks" || pn.indexOf("editor-") === 0) return false;
                            if (p.parent === scene) {
                                return (pn === "" && !!(p.userData && p.userData.rrBelowGroup))
                                    || pn === "pieces" || pn === "ground" || pn === "room" || pn === "foliage"
                                    || pn === "still-instances" || pn.indexOf("static-props:") === 0
                                    || pn.indexOf("neighbor:") === 0 || pn.indexOf("level:") === 0;
                            }
                        }
                        return false;
                    };
                    const markStaticMesh = (obj, oUd, m) => {
                        if (!obj.static && m && m.__rrFastObs && !m.__rrIsSky && !obj.isSkinnedMesh
                            && obj.name !== "still-crowd" && !(m.map && m.map.isVideoTexture)
                            && !(obj.geometry && obj.geometry.userData && obj.geometry.userData.__rrAnimatedUv)
                            && !(obj.geometry && obj.geometry.morphAttributes && obj.geometry.morphAttributes.position && obj.geometry.morphAttributes.position.length)
                            && isStaticWorldObj(obj, oUd)) {
                            obj.static = true;
                        }
                    };
                    const visitObj = obj => {
                        if (!obj || !obj.material) return;
                        // Ultra-fast O(1) exit for already-prepared unchanged single-material meshes when !doFullScan:
                        // skips string checks, syncMorphGuard, WeakMap lookups, and Warmup.enqueue completely!
                        const curTop = obj.material;
                        if (!doFullScan && !Array.isArray(curTop) && curTop.isNodeMaterial && obj.__rrPrepNode === curTop) {
                            const origTop = obj.__rrOrigMat || curTop;
                            if (obj.__rrPrepOrig === origTop && !curTop.__rrOutdated && !curTop.__rrHasClothPush
                                && !(nowLvlCuts && !obj.isSkinnedMesh && curTop.__rrHasLvlCut === false && origTop && origTop.__reactorLit)
                                && !(!curTop._rrGSplat && origTop && origTop.__reactorGroundSlope && origTop.__reactorGroundSlope.ground && (origTop.__reactorGroundSlope.ground.count | 0) > 0)
                                && !(obj.isSkinnedMesh && obj.userData && obj.userData.rrClothOwn)
                                && (((origTop && origTop.userData && origTop.userData.rrStamp) || 0) === obj.__rrPrepStamp)
                                && origTop.map === obj.__rrPrepMap) {
                                if (!WGPU.Warmup._seen.has(obj)) WGPU.Warmup.enqueue(st, obj);
                                return;
                            }
                        }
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
                        // Our WebGPU TSL shaders evaluate shadowFn directly inside colorNode and never use Three.js's
                        // built-in receiveShadow node or GLTF tangent vectors; normalizing both eliminates 50%+ of
                        // duplicate NodeBuilderState compiles and keeps InstancedMesh attributes <= MAX_VERTEX_BUFFERS!
                        if (obj.receiveShadow) obj.receiveShadow = false;
                        if (obj.geometry && obj.geometry.attributes && obj.geometry.attributes.tangent) {
                            obj.geometry.deleteAttribute("tangent");
                        }
                        if (obj.geometry) WGPU.syncMorphGuard(obj, obj.geometry);
                        // A mesh given another material since (an instance's own copy before a flash): that one is read from here.
                        if (Array.isArray(obj.material)) {
                            if (obj.__rrOrigMats) obj.material.forEach((m, i) => { if (m && !m.isNodeMaterial) obj.__rrOrigMats[i] = m; });
                        } else if (obj.__rrOrigMat && !obj.material.isNodeMaterial) {
                            obj.__rrOrigMat = obj.material;
                        }
                        if (Array.isArray(obj.material)) {
                            let allTrans = obj.material.length > 0;
                            for (let i = 0; i < obj.material.length; i++) {
                                const cur = obj.material[i];
                                const orig = obj.__rrOrigMats ? obj.__rrOrigMats[i] : cur;
                                if (!obj.__rrOrigMats) obj.__rrOrigMats = obj.material.slice();
                                if (cur && cur.isNodeMaterial && cur.map && cur.map !== this._white1x1 && orig && orig !== cur && orig.map !== cur.map) {
                                    orig.map = cur.map;
                                }
                                if (orig && orig.map && orig.map.isVideoTexture) {
                                    st.videos.add(orig.map);
                                    st.dynamic.add(orig);
                                }
                                const needsLvl = !!(nowLvlCuts && !obj.isSkinnedMesh && cur && cur.isNodeMaterial && cur.__rrHasLvlCut === false && orig && orig.__reactorLit);
                                const needsSplat = !!(cur && cur.isNodeMaterial && !cur._rrGSplat && orig && orig.__reactorGroundSlope && orig.__reactorGroundSlope.ground && (orig.__reactorGroundSlope.ground.count | 0) > 0);
                                const needsNew = !!(cur && cur.__rrOutdated);
                                const needsCloth = !!(obj.isSkinnedMesh && obj.userData && obj.userData.rrClothOwn && cur && cur.isNodeMaterial && !cur.__rrHasClothPush);
                                if (needsLvl || needsSplat || needsNew) {
                                    this._cache.delete(orig);
                                }
                                if (cur && cur.isNodeMaterial && !needsLvl && !needsSplat && !needsNew && !needsCloth) {
                                    if (cur.__rrHasClothPush) {
                                        this.syncDynamicProps(orig, cur);
                                        registerDyn(cur, orig, isDynamicHolder);
                                        if (!(cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent)) allTrans = false;
                                        continue;
                                    }
                                    const entry = this._cache.get(orig);
                                    const stamp = (orig && orig.userData && orig.userData.rrStamp) || 0;
                                    const origMap = this.mapOf(orig);
                                    if (entry && entry.node === cur && entry.map === origMap) {
                                        if (entry.stamp === stamp) {
                                            registerDyn(cur, orig, isDynamicHolder);
                                            if (!(cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent)) allTrans = false;
                                            continue;
                                        }
                                        // Shared ubershader archetypes evaluate color, opacity, blend, emissive, shine,
                                        // & alphaTest via live uniforms — when rrStamp bumps with no structural texture
                                        // change, sync uniforms in-place instead of rebuilding NodeMaterial & RenderObjects!
                                        const oUdM = orig && orig.userData;
                                        const emNow = !!(oUdM && oUdM.rrEmissiveMap && oUdM.rrEmissiveMap.isTexture && !oUdM.rrEmissiveMap.isDataArrayTexture);
                                        const sfNow = !!(oUdM && oUdM.rrSurfaceMap && oUdM.rrSurfaceMap.isTexture && !oUdM.rrSurfaceMap.isDataArrayTexture);
                                        if (cur.__rrShared && !cur._rrGSplat && !cur.__rrPieceAtlasU
                                            && (!!cur._rrEmMap === emNow) && (!!cur._rrSurfMap === sfNow)) {
                                            this.syncDynamicProps(orig, cur);
                                            entry.stamp = stamp;
                                            registerDyn(cur, orig, isDynamicHolder);
                                            if (!(cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent)) allTrans = false;
                                            continue;
                                        }
                                    }
                                }
                                const upgraded = this.upgrade(orig, obj);
                                if (upgraded && obj.material[i] !== upgraded) obj.material[i] = upgraded;
                                registerDyn(upgraded, orig, isDynamicHolder);
                                const mCheck = upgraded || cur;
                                if (!(mCheck && (mCheck.__rrWaterUniforms || mCheck.__rrHazeUniforms || mCheck.__rrEffectQuadUniforms || mCheck.__rrOpeningUniforms || mCheck.__rrFxStreakUniforms || mCheck.transparent))) allTrans = false;
                            }
                            if (isNoShadowObj || allTrans) addNoShadow(obj);
                            WGPU.Warmup.enqueue(st, obj);
                        } else {
                            const cur = obj.material;
                            const orig = obj.__rrOrigMat || cur;
                            if (!obj.__rrOrigMat && !orig.isNodeMaterial) obj.__rrOrigMat = orig;
                            if (cur && cur.isNodeMaterial && cur.map && cur.map !== this._white1x1 && orig && orig !== cur && orig.map !== cur.map) {
                                orig.map = cur.map;
                            }
                            if (orig && orig.map && orig.map.isVideoTexture) {
                                st.videos.add(orig.map);
                                st.dynamic.add(orig);
                            }
                            const needsLvl = !!(nowLvlCuts && !obj.isSkinnedMesh && cur && cur.isNodeMaterial && cur.__rrHasLvlCut === false && orig && orig.__reactorLit);
                            const needsSplat = !!(cur && cur.isNodeMaterial && !cur._rrGSplat && orig && orig.__reactorGroundSlope && orig.__reactorGroundSlope.ground && (orig.__reactorGroundSlope.ground.count | 0) > 0);
                            const needsNew = !!(cur && cur.__rrOutdated);
                            const needsCloth = !!(obj.isSkinnedMesh && obj.userData && obj.userData.rrClothOwn && cur && cur.isNodeMaterial && !cur.__rrHasClothPush);
                            if (needsLvl || needsSplat || needsNew) {
                                this._cache.delete(orig);
                            }
                            if (cur && cur.isNodeMaterial && !needsLvl && !needsSplat && !needsNew && !needsCloth) {
                                if (cur.__rrHasClothPush) {
                                    this.syncDynamicProps(orig, cur);
                                    registerDyn(cur, orig, isDynamicHolder);
                                    if (isNoShadowObj || cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent) {
                                        addNoShadow(obj);
                                    }
                                    WGPU.Warmup.enqueue(st, obj);
                                    return;
                                }
                                const entry = this._cache.get(orig);
                                const stamp = (orig && orig.userData && orig.userData.rrStamp) || 0;
                                const origMap = this.mapOf(orig);
                                if (entry && entry.node === cur && entry.map === origMap) {
                                    if (entry.stamp === stamp) {
                                        registerDyn(cur, orig, isDynamicHolder);
                                        markStaticMesh(obj, oUd, cur);
                                        obj.__rrPrepNode = cur; obj.__rrPrepOrig = orig; obj.__rrPrepStamp = stamp; obj.__rrPrepMap = orig ? orig.map : null;
                                        if (isNoShadowObj || cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent) {
                                            addNoShadow(obj);
                                        }
                                        WGPU.Warmup.enqueue(st, obj);
                                        return;
                                    }
                                    const oUdM = orig && orig.userData;
                                    const emNow = !!(oUdM && oUdM.rrEmissiveMap && oUdM.rrEmissiveMap.isTexture && !oUdM.rrEmissiveMap.isDataArrayTexture);
                                    const sfNow = !!(oUdM && oUdM.rrSurfaceMap && oUdM.rrSurfaceMap.isTexture && !oUdM.rrSurfaceMap.isDataArrayTexture);
                                    if (cur.__rrShared && !cur._rrGSplat && !cur.__rrPieceAtlasU
                                        && (!!cur._rrEmMap === emNow) && (!!cur._rrSurfMap === sfNow)) {
                                        this.syncDynamicProps(orig, cur);
                                        entry.stamp = stamp;
                                        registerDyn(cur, orig, isDynamicHolder);
                                        markStaticMesh(obj, oUd, cur);
                                        obj.__rrPrepNode = cur; obj.__rrPrepOrig = orig; obj.__rrPrepStamp = stamp; obj.__rrPrepMap = orig ? orig.map : null;
                                        if (isNoShadowObj || cur.__rrWaterUniforms || cur.__rrHazeUniforms || cur.__rrEffectQuadUniforms || cur.__rrOpeningUniforms || cur.__rrFxStreakUniforms || cur.transparent) {
                                            addNoShadow(obj);
                                        }
                                        WGPU.Warmup.enqueue(st, obj);
                                        return;
                                    }
                                }
                            }
                            const upgraded = this.upgrade(orig, obj);
                            if (upgraded && obj.material !== upgraded) obj.material = upgraded;
                            registerDyn(upgraded, orig, isDynamicHolder);
                            const mCheck = upgraded || cur;
                            markStaticMesh(obj, oUd, mCheck);
                            if (mCheck && mCheck.isNodeMaterial) {
                                obj.__rrPrepNode = mCheck;
                                obj.__rrPrepOrig = orig;
                                obj.__rrPrepStamp = (orig && orig.userData && orig.userData.rrStamp) || 0;
                                obj.__rrPrepMap = orig ? orig.map : null;
                            }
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
                    const node = orig.__rrWgpuNode;
                    if (node && !node.__rrOutdated) {
                        this.syncDynamicProps(orig, node);
                    } else {
                        const entry = this._cache.get(orig);
                        if (entry && entry.node) {
                            orig.__rrWgpuNode = entry.node;
                            this.syncDynamicProps(orig, entry.node);
                        }
                    }
                }
                // GroundSlope & PieceAtlas materials (typically 2-4 entries total, O(1) stamp checks):
                // sync every frame so DataArrayTexture swaps propagate before the very next WebGPU submit!
                for (const orig of st.worldDynamic) {
                    const node = orig.__rrWgpuNode;
                    if (node && !node.__rrOutdated) {
                        this.syncDynamicProps(orig, node);
                    } else {
                        const entry = this._cache.get(orig);
                        if (entry && entry.node) {
                            orig.__rrWgpuNode = entry.node;
                            this.syncDynamicProps(orig, entry.node);
                        }
                    }
                }
                // Drive VideoTexture.update() ONLY when the decoded video timestamp actually advanced:
                // WebGPUBackend does not auto-update VideoTextures, and calling vid.update() on every 144 Hz refresh
                // for 24-30 FPS monitor videos previously burned 479+ ms in redundant copyExternalImageToTexture calls!
                for (const vid of st.videos) {
                    if (!vid || typeof vid.update !== "function") continue;
                    const el = vid.image;
                    if (!el || el.readyState < 2 || el.paused) continue;
                    const ct = el.currentTime;
                    if (vid.__rrLastVidTime === ct) continue;
                    vid.__rrLastVidTime = ct;
                    vid.update();
                }
            }
        },

        installMaterialHooks() {
            // Graphics.GpuPace natively paces WebGPU via async device.queue.onSubmittedWorkDone() (never WebGL fenceSync),
            // preventing Dawn/D3D12 command queue saturation and multi-second stalls on integrated GPUs.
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
            _compilingPipes: new Set(),
            _waitingByPipe: new Map(),
            _globalWarmedRtPipes: new Set(),
            _compilingRtPipes: new Set(),
            _rtQueuedPipes: new Set(),
            _rtWarmQueue: [],
            _shadowPreWarmed: false,
            _silPreWarmed: false,
            _rtPreWarmed: false,
            _rt1x1: null,
            _inFlight: 0,
            _isPartyMesh(obj) {
                for (let p = obj; p; p = p.parent) {
                    const ud = p.userData;
                    if (!ud) continue;
                    if (ud.reactorPlayer || ud.reactorParty) return true;
                    if (ud.rrHolder && ud.rrHolder.character && R.partyCharacter && R.partyCharacter(ud.rrHolder.character)) return true;
                }
                return false;
            },
            _trackWait(obj, pk) {
                if (!obj || !pk) return;
                let set = this._waitingByPipe.get(pk);
                if (!set) { set = new Set(); this._waitingByPipe.set(pk, set); }
                set.add(obj);
            },
            _markOwnerBundleDirty(scene, obj) {
                let grp = obj;
                while (grp && grp.parent && grp.parent !== scene && grp.parent.name !== "character-models") grp = grp.parent;
                if (grp) grp.__rrBundleDirty = true;
            },
            _releasePipe(scene, wpk, primaryObj) {
                if (!wpk) return;
                this._compilingPipes.delete(wpk);
                this._globalWarmedPipes.add(wpk);
                if (primaryObj && primaryObj.__rrWaitPipe) {
                    primaryObj.__rrWaitPipe = null;
                    this._markOwnerBundleDirty(scene, primaryObj);
                }
                const set = this._waitingByPipe.get(wpk);
                if (set) {
                    this._waitingByPipe.delete(wpk);
                    for (const o of set) {
                        if (o && o.__rrWaitPipe === wpk) {
                            o.__rrWaitPipe = null;
                            this._markOwnerBundleDirty(scene, o);
                        }
                    }
                }
            },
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
                // Match Three.js RenderObject.getGeometryCacheKey() attribute layout exactly so two meshes
                // with different vertex buffer layouts (e.g. rrCloth4 / uv1 / uv2 / color format) NEVER
                // false-collide in _globalWarmedPipes and fall through to synchronous createRenderPipeline()!
                let attrKey = "";
                if (attrs) {
                    const names = Object.keys(attrs).sort();
                    for (let ai = 0; ai < names.length; ai++) {
                        const nm = names[ai], a = attrs[nm];
                        if (!a) continue;
                        attrKey += nm + (a.array ? a.array.constructor.name[4] : "") + (a.itemSize || 0) + (a.normalized ? "n" : "") + ",";
                    }
                }
                return (m.colorNode ? m.colorNode.id : 0) + "|" + (m.vertexNode ? m.vertexNode.id : 0)
                    + "|" + (m.positionNode ? m.positionNode.id : 0) + "|" + (m.depthNode ? m.depthNode.id : 0)
                    + "|" + m.side + "|" + (m.transparent ? 1 : 0) + "|" + (m.depthWrite ? 1 : 0) + "|" + (m.depthTest ? 1 : 0)
                    + "|" + (m.polygonOffset ? (m.polygonOffsetFactor + "," + m.polygonOffsetUnits) : "0") + "|" + m.blending + "|" + (((m.alphaTest || m.__rrAlphaTest || 0) > 0) ? 1 : 0)
                    + "|" + (obj.isSkinnedMesh ? 1 : 0)
                    + "|" + (obj.isInstancedMesh ? 1 : 0) + (obj.instanceColor ? "c" : "")
                    + "|" + (obj.isPoints ? 1 : 0) + "|" + (obj.isSprite ? 1 : 0)
                    + "|" + (m._rrClothTex ? 1 : 0) + (m._rrSurfMap ? 2 : 0) + (m._rrEmMap ? 4 : 0)
                    + "|" + morphId + "|" + (hasMorphNrm ? 1 : 0) + "|" + attrKey;
            },
            /** Whether a texture is on the GPU as it stands: its picture need not be decoded again. */
            onGpu(tex) {
                const textures = R._viewport && R._viewport._renderer && R._viewport._renderer._textures;
                const data = textures && textures.has && textures.has(tex) ? textures.get(tex) : null;
                return !!data && data.initialized === true && data.version === tex.version;
            },
            enqueueTex(st, tex) {
                if (!st || !tex || !tex.isTexture || tex.isRenderTargetTexture || tex.isVideoTexture) return;
                if (!tex.image || st.warmedTex.has(tex)) return;
                // Skip DataArrayTextures whose backing data was already uploaded and freed
                if (tex.isDataArrayTexture && !tex.image.data) return;
                // Kick off non-blocking off-thread ImageBitmap decode so copyExternalImageToTexture takes ~1 ms instead of 40-105 ms!
                if (tex.image.tagName === "IMG" && !this.onGpu(tex)) {
                    WGPU.predecodeImage(tex.image, false);
                }
                st.warmedTex.add(tex);
                st.texQueue.push(tex);
            },
            enqueueGeom(st, geom, obj) {
                if (!st || !geom || !geom.attributes || st.warmedGeom.has(geom)) return;
                st.warmedGeom.add(geom);
                st.geomQueue.push(geom, obj || null);
            },
            /**
             * Whether a mesh waiting to be sent ahead is still one the scene draws. A piece merged into a batch since
             * was let go of or stands hidden under it: sent anyway, North Haven kept 300 MB nobody drew (2027-01-01).
             */
            stillDrawn(obj, geom, scene) {
                if (!obj || obj.geometry !== geom) return false;
                for (let p = obj; p; p = p.parent) { if (!p.visible) return false; if (p === scene) return true; }
                return false;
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
                if (obj.isInstancedMesh && (obj.count | 0) <= 0) return;
                if (obj.name !== "still-crowd") this.enqueueGeom(st, obj.geometry, obj);
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                for (let i = 0; i < mats.length; i++) {
                    const m = mats[i];
                    if (!m) continue;
                    if (m.__rrNeedsUv && !m.map && WGPU.Materials._white1x1) m.map = WGPU.Materials._white1x1;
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
                    this.enqueueTex(st, m._rrPieceDetails);
                    this.enqueueTex(st, m._rrDetailMap);
                    this.enqueueTex(st, m._rrGDetail);
                    this.enqueueTex(st, m._rrGCliffDetail);
                    this.enqueueTex(st, m._rrPieceUvTex);
                }
                const pk = this.pipeKeyOf(obj);
                if (!pk) return;
                this._seen.add(obj);
                // Detect post-arrival streaming sub-world meshes (neighbor:/level:/static-props:/still-instances:/still-parts)
                // so BOTH uncompiled pipelines AND first-time texture uploads / BindGroup builds reveal smoothly
                // across frames (<= 2.5 ms/frame) after off-thread ImageBitmap decode finishes — never a 235 ms spike!
                // Note: opening-world:* bodies are rendered inside O.prepareViews with their own _sceneState and must
                // NEVER be gated behind __rrStreamGate or __rrWaitPipe (otherwise the far side of a tunnel renders empty!).
                const m0 = Array.isArray(obj.material) ? obj.material[0] : obj.material;
                let isSubWorld = false, isOpeningWorld = false, isStaticProp = false;
                for (let p = obj.parent; p; p = p.parent) {
                    if (p.name) {
                        if (p.name.startsWith("opening-world:")) { isOpeningWorld = true; break; }
                        if (p.name.startsWith("neighbor:") || p.name.startsWith("level:")) {
                            isSubWorld = true;
                            break;
                        }
                        if (p.name.startsWith("static-props:") || p.name.startsWith("still-instances:")) {
                            isStaticProp = true;
                            break;
                        }
                    }
                }
                const isParty = this._isPartyMesh(obj);
                const isStillInst = !!(obj.isInstancedMesh && obj.userData && obj.userData.rrStillInstances);
                const isMorphSpeech = !!(obj.__rrNoWaitPipe || (obj.geometry && obj.geometry.__rrMorphActive));
                const exemptLiveGate = WGPU.isEditor() || isOpeningWorld || isParty || isMorphSpeech
                    || !!(m0 && ((m0.__rrIsSky && !isSubWorld)
                    || m0.__rrEffectQuadUniforms || m0.__rrFxStreakUniforms || m0.__rrOpeningUniforms
                    || m0.__rrHazeShared || m0.__rrHazeUniforms))
                    || !!(obj.userData && (obj.userData.reactorEffectQuad || obj.userData.rrHaze || obj.userData.__reactorOverlay));
                const curSc = typeof root.SceneManager !== "undefined" && root.SceneManager ? root.SceneManager._scene : null;
                const r3State = curSc && curSc._spriteset && curSc._spriteset._reactor3d;
                const inArrival = !!(r3State && (r3State.arrival || r3State.warming)) || !!(R.Arrival && R.Arrival.pacing);
                // Gate streaming sub-world meshes (neighbor:/level:) AND uncompiled post-arrival non-party
                // meshes on off-thread compileAsync() so live gameplay NEVER calls synchronous createRenderPipeline(),
                // while NEVER setting __rrStreamGate on already-loaded static-props:* props promoted from character-models
                // (which otherwise locked all 64x64 static-props cells out of Dawn GPURenderBundles!).
                const adoptedLive = !!(st.scene && st.scene.__rrAdopted && !inArrival);
                const isMainWorldMesh = !isSubWorld && !isStaticProp && !!(obj.parent && (obj.parent.name === "ground" || obj.parent.name === "room" || obj.parent.name === "pieces"));
                const isStreaming = !exemptLiveGate && (obj.name === "still-parts" || isStillInst || isSubWorld || isStaticProp
                    || (!inArrival && st.frame > 2)
                    || (adoptedLive && !isMainWorldMesh));
                if (isSubWorld && !isStillInst && !inArrival && st.frame > 2 && !exemptLiveGate) {
                    obj.__rrStreamGate = true;
                    obj.__rrStreamSince = performance.now();
                }
                // Session-global pipeline dedup: once a GPURenderPipeline archetype is compiled on this WebGPU
                // device, Dawn caches it across every map and battle — never re-compile it on subsequent maps!
                if (!this._globalWarmedPipes.has(pk)) {
                    if (isStreaming) {
                        obj.__rrWaitPipe = pk;
                        obj.__rrWaitSince = performance.now();
                        this._trackWait(obj, pk);
                    }
                    const qPipes = st.queuedPipes || (st.queuedPipes = new Set());
                    if (!this._compilingPipes.has(pk) && !qPipes.has(pk)) {
                        st.warmedPipes.add(pk);
                        qPipes.add(pk);
                        obj.__rrWarmPipeKey = pk;
                        // Prioritize player/party, streaming gated meshes, and main-scene room/pieces/ground FIRST!
                        if (isParty || isStreaming || (!isSubWorld && obj.parent && (obj.parent.name === "pieces" || obj.parent.name === "room" || obj.parent.name === "ground"))) {
                            st.warmPriority.unshift(obj);
                        } else {
                            st.warmPriority.push(obj);
                        }
                    }
                } else if (obj.__rrWaitPipe) {
                    obj.__rrWaitPipe = null;
                }
            },
            pending(scene) {
                const st = scene ? WGPU.Materials._sceneState.get(scene) : null;
                if (!st) return false;
                const envPending = !!(WGPU.EnvProbe && WGPU.EnvProbe._enabled
                    && (WGPU.EnvProbe._lastScene !== scene || WGPU.EnvProbe._capturedCount < 6));
                const rtPending = !!(st.rtArrivalQueue && st.rtArrivalQueue.length > 0);
                const bmpPending = (WGPU._pendingBitmaps | 0) > 0;
                return this._inFlight > 0 || st.warmPriority.length > 0 || rtPending || envPending || bmpPending;
            },
            /** Whether `scene` actually has active planar mirrors on this GPU tier (EnvProbe only renders sky/room). */
            _hasSceneMirrors(scene, camera) {
                const pm = WGPU.PlanarMirror, M = R.Mirrors;
                if (!pm || !pm._enabled || !M || typeof M.choose !== "function") return false;
                const ms = pm._mapScene(scene);
                if (!ms || typeof ms.mirrorCandidates !== "function") return false;
                try {
                    const raw = ms.mirrorCandidates(camera);
                    if (!raw || !raw.length) return false;
                    const weak = !!(R.isWeakGpu && R.isWeakGpu());
                    const filtered = (weak && !R.WEAK_WATER_MIRRORS)
                        ? raw.filter(o => o && !(o.userData && o.userData.water))
                        : raw;
                    if (!filtered.length) return false;
                    camera.updateMatrixWorld(true);
                    const full = !weak && (typeof R.tier !== "function" || R.tier() === "full");
                    const needsSubject = filtered.some(o => !(o.userData && o.userData.rrMirrorPlane));
                    const planes = M.choose(camera, filtered, needsSubject && ms.mirrorSubject ? ms.mirrorSubject() : null, weak, full ? R.MIRROR_PLANES : 2, null);
                    return !!(planes && planes.length > 0);
                } catch (_) { return false; }
            },
            /** Session-global async pre-warm of shadow-depth pipelines (~1 ms sync, ~730 ms off-thread DXC). */
            prewarmShadows(renderer) {
                if (this._shadowPreWarmed || !renderer || typeof renderer.compileAsync !== "function") return;
                if (!WGPU.Shadows || !WGPU.Shadows.ensure() || !WGPU.Shadows._depthMat) return;
                const T = root.THREE;
                if (!T) return;
                this._shadowPreWarmed = true;
                const prevRT = renderer.getRenderTarget();
                try {
                    const shScene = new T.Scene();
                    const gTri = new T.BufferGeometry();
                    gTri.setAttribute("position", new T.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
                    gTri.setAttribute("normal", new T.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
                    const mDummy = new T.Mesh(gTri, WGPU.Shadows._depthMat);
                    const iDummy = new T.InstancedMesh(gTri, WGPU.Shadows._depthMat, 2);
                    shScene.add(mDummy, iDummy);
                    if (WGPU.Shadows._depthMatDouble) {
                        const mDummyD = new T.Mesh(gTri, WGPU.Shadows._depthMatDouble);
                        const iDummyD = new T.InstancedMesh(gTri, WGPU.Shadows._depthMatDouble, 2);
                        shScene.add(mDummyD, iDummyD);
                    }
                    const gSkin = gTri.clone();
                    gSkin.setAttribute("skinIndex", new T.BufferAttribute(new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4));
                    gSkin.setAttribute("skinWeight", new T.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4));
                    const bone = new T.Bone();
                    const sDummy = new T.SkinnedMesh(gSkin, WGPU.Shadows._depthMat);
                    sDummy.add(bone);
                    sDummy.bind(new T.Skeleton([bone]));
                    shScene.add(sDummy);
                    // Also warm Uint8Array skinIndex (GLB characters) so shadow pass never sync-compiles mid-walk!
                    const gSkinU8 = gTri.clone();
                    gSkinU8.setAttribute("skinIndex", new T.BufferAttribute(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4));
                    gSkinU8.setAttribute("skinWeight", new T.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4));
                    const boneU8 = new T.Bone();
                    const sDummyU8 = new T.SkinnedMesh(gSkinU8, WGPU.Shadows._depthMat);
                    sDummyU8.add(boneU8);
                    sDummyU8.bind(new T.Skeleton([boneU8]));
                    shScene.add(sDummyU8);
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
                        this._inFlight++;
                        pSh.catch(() => {}).finally(() => {
                            try { gTri.dispose(); gSkin.dispose(); gSkinU8.dispose(); gMorphSkin.dispose(); iDummy.dispose(); } catch (_) {}
                            this._inFlight = Math.max(0, this._inFlight - 1);
                        });
                    }
                } catch (_) {}
                renderer.setRenderTarget(prevRT);
            },
            /** Overlap shadow pipeline prewarm & ready ImageBitmap uploads with Arrival Stage 5 GLB loading
             *  without running heavy compileAsync waves that contend with GLB parse workers or compile pre-batch pieces. */
            warmStage5(renderer, scene, camera) {
                if (!renderer || !scene || !camera) return;
                if (!this._shadowPreWarmed) this.prewarmShadows(renderer);
                const st = WGPU.Materials._sceneState.get(scene);
                if (!st || !st.texQueue || !st.texQueue.length || typeof renderer.initTexture !== "function") return;
                const start = performance.now();
                let up = 0, scanned = 0, qLen = st.texQueue.length;
                while (scanned < qLen && up < 4 && (performance.now() - start) < 4.0) {
                    const tex = st.texQueue.shift();
                    scanned++;
                    if (!tex || !tex.image) continue;
                    if (tex.image.tagName === "IMG") {
                        if (tex.image.__rrUploadedOnce) continue;
                        if (tex.image.__rrBitmap) {
                            try { renderer.initTexture(tex); up++; } catch (_) {}
                        } else if (tex.image.__rrBitmapPending) {
                            st.texQueue.push(tex);
                        }
                    }
                }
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
                // Launch shadow-depth & silhouette pipelines immediately in parallel with screen pipelines (never serialize them behind warmPriority!).
                if (!this._shadowPreWarmed) this.prewarmShadows(renderer);
                if (!this._silPreWarmed && WGPU.Silhouette && typeof WGPU.Silhouette.prewarm === "function") {
                    const pSil = WGPU.Silhouette.prewarm(renderer, scene, camera);
                    if (pSil) {
                        this._silPreWarmed = true;
                        this._inFlight++;
                        pSil.catch(() => {}).finally(() => { this._inFlight = Math.max(0, this._inFlight - 1); });
                    }
                }
                // Upload already-predecoded ImageBitmap textures per arrival tick (zero main-thread decode,
                // zero wire-buffer flood!) so off-frustum 2400x2400 room walls/floors never stall mid-walk on camera turn!
                if (st.texQueue && st.texQueue.length && typeof renderer.initTexture === "function") {
                    let up = 0, scanned = 0, qLen = st.texQueue.length;
                    while (scanned < qLen && up < 6 && (performance.now() - start) < Math.min(10.0, limit)) {
                        const tex = st.texQueue.shift();
                        scanned++;
                        if (!tex || !tex.image) continue;
                        if (tex.image.tagName === "IMG") {
                            if (tex.image.__rrUploadedOnce) continue;
                            if (tex.image.__rrBitmap) {
                                try { renderer.initTexture(tex); up++; } catch (_) {}
                            } else if (tex.image.__rrBitmapPending) {
                                st.texQueue.push(tex);
                            }
                        }
                    }
                }
                if (st.geomQueue && st.geomQueue.length) st.geomQueue.length = 0;
                // Launch unique map ubershader pipelines in a paced off-thread compileAsync wave!
                if (st.warmPriority && st.warmPriority.length) {
                    this.step(renderer, scene, camera, true);
                }
                // Pre-warm rgba8unorm PlanarMirror RT pipelines ONLY on maps that actually have active planar mirrors
                // (EnvProbe only draws sky/room shell; non-mirrored maps save ~1.8 s and a 730 ms main-thread freeze!),
                // and drain them time-sliced (never 40 synchronous compileAsync calls in one blocking loop).
                if (!this._rtPreWarmed && !st.rtArrivalScanned && (!st.warmPriority || !st.warmPriority.length)
                    && typeof renderer.compileAsync === "function" && (performance.now() - start) < limit) {
                    st.rtArrivalScanned = true;
                    if (this._hasSceneMirrors(scene, camera)) {
                        const rtCands = [];
                        const seenRt = new Set();
                        scene.traverse(o => {
                            if (rtCands.length >= 40 || !o || !o.isMesh || !o.visible || !o.geometry || !o.material) return;
                            const m = Array.isArray(o.material) ? o.material[0] : o.material;
                            if (!m || !m.isNodeMaterial || m.__rrIsSky || m.__rrHazeShared || m.__rrOpeningUniforms || m.__rrEffectQuadUniforms) return;
                            const pkRt = this.pipeKeyOf(o);
                            if (!pkRt || seenRt.has(pkRt) || this._globalWarmedRtPipes.has(pkRt) || this._compilingRtPipes.has(pkRt)) return;
                            seenRt.add(pkRt);
                            rtCands.push({ obj: o, pk: pkRt });
                        });
                        if (rtCands.length) {
                            this._rtPreWarmed = true;
                            st.rtArrivalQueue = rtCands;
                        }
                    }
                }
                if (st.rtArrivalQueue && st.rtArrivalQueue.length && this._inFlight < 16
                    && typeof renderer.compileAsync === "function" && (performance.now() - start) < limit) {
                    const T = root.THREE;
                    if (!this._rt1x1 && T && T.RenderTarget) {
                        this._rt1x1 = new T.RenderTarget(2, 2, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false });
                    }
                    if (this._rt1x1) {
                        const prevRT = renderer.getRenderTarget();
                        renderer.setRenderTarget(this._rt1x1);
                        let fired = 0;
                        while (st.rtArrivalQueue.length && fired < 4 && this._inFlight < 16 && (fired === 0 || (performance.now() - start) < limit)) {
                            const item = st.rtArrivalQueue.shift();
                            if (!item || !item.obj || !item.obj.parent || this._globalWarmedRtPipes.has(item.pk) || this._compilingRtPipes.has(item.pk)) continue;
                            const cand = item.obj, pkRt = item.pk;
                            const prevCulledR = cand.frustumCulled;
                            cand.frustumCulled = false;
                            try {
                                const pr = renderer.compileAsync(cand, camera, scene);
                                if (pr && typeof pr.then === "function") {
                                    this._compilingRtPipes.add(pkRt);
                                    this._inFlight++;
                                    pr.catch(() => {}).finally(() => {
                                        cand.frustumCulled = prevCulledR;
                                        this._compilingRtPipes.delete(pkRt);
                                        this._globalWarmedRtPipes.add(pkRt);
                                        this._inFlight = Math.max(0, this._inFlight - 1);
                                    });
                                } else {
                                    cand.frustumCulled = prevCulledR;
                                    this._globalWarmedRtPipes.add(pkRt);
                                }
                            } catch (_) {
                                cand.frustumCulled = prevCulledR;
                            }
                            fired++;
                        }
                        renderer.setRenderTarget(prevRT);
                    }
                }
                // Pre-bake static + dynamic sun/spot shadow maps ONLY after shadow pipelines finish async compile!
                if (!this._busy && (!st.warmPriority || !st.warmPriority.length) && !(st.rtArrivalQueue && st.rtArrivalQueue.length)
                    && WGPU.Shadows && WGPU.Shadows._lastScene !== scene && (performance.now() - start) < limit) {
                    WGPU.Shadows.update(renderer, scene, camera, false);
                }
                // Pre-capture sky/room EnvProbe cube faces ONLY after main pipelines settle, paced 2 faces/tick
                // within budget so arrival never stalls 300+ ms synchronously on top of compileAsync!
                if (!this._busy && (!st.warmPriority || !st.warmPriority.length) && !(st.rtArrivalQueue && st.rtArrivalQueue.length)) {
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
            /**
             * The programs of a scene not shown yet, readied while another is (a battle's, in the second before it): one
             * mesh's at a time. True when all are.
             */
            ahead(renderer, scene, camera) {
                WGPU.Materials.prepareScene(scene);
                const st = WGPU.Materials._sceneState.get(scene);
                if (!st) return true;
                if (this._inFlight < 3) this.step(renderer, scene, camera, true, 1);
                return !st.warmPriority.length && !this._inFlight;
            },
            /** Pre-compile unique pipeline archetypes off-thread via renderer.compileAsync, then go completely idle (0 ms/frame). */
            step(renderer, scene, camera, unseen, most) {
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
                            const geom = st.geomQueue.shift(), obj = st.geomQueue.shift();
                            if (!this.stillDrawn(obj, geom, scene)) { st.warmedGeom.delete(geom); continue; }
                            this.uploadGeom(renderer, geom);
                            gCount++;
                        }
                    }
                }
                if (typeof renderer.compileAsync !== "function") return;
                // Drain off-thread rgba8unorm PlanarMirror pipeline compiles (prevents multi-second synchronous
                // DXC freezes whenever a player approaches reflective walls/consoles on dense maps!).
                if (!unseen && this._rtWarmQueue.length > 0 && this._inFlight < 4) {
                    const gFRt = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : 0;
                    const weakRt = !!(R.isWeakGpu && R.isWeakGpu());
                    const rtGap = weakRt ? 4 : 2;
                    const rtSpaced = this._lastRtWarmFrame === undefined || (gFRt - this._lastRtWarmFrame) >= rtGap || gFRt < this._lastRtWarmFrame;
                    if (rtSpaced) {
                        while (this._rtWarmQueue.length > 0) {
                            const item = this._rtWarmQueue.shift();
                            if (!item || !item.pk) continue;
                            this._rtQueuedPipes.delete(item.pk);
                            if (this._globalWarmedRtPipes.has(item.pk) || this._compilingRtPipes.has(item.pk)) continue;
                            const o = item.obj;
                            if (!o || !o.parent || !o.geometry || !o.material || !item.rt) continue;
                            this._compilingRtPipes.add(item.pk);
                            this._lastRtWarmFrame = gFRt;
                            this._lastLiveCompileFrame = gFRt;
                            const prevRT = renderer.getRenderTarget();
                            const prevCulled = o.frustumCulled;
                            o.frustumCulled = false;
                            try {
                                renderer.setRenderTarget(item.rt);
                                const pr = renderer.compileAsync(o, item.camera || camera, item.scene || scene);
                                renderer.setRenderTarget(prevRT);
                                if (pr && typeof pr.then === "function") {
                                    this._inFlight++;
                                    pr.catch(() => {}).finally(() => {
                                        o.frustumCulled = prevCulled;
                                        this._compilingRtPipes.delete(item.pk);
                                        this._globalWarmedRtPipes.add(item.pk);
                                        this._inFlight = Math.max(0, this._inFlight - 1);
                                    });
                                } else {
                                    o.frustumCulled = prevCulled;
                                    this._compilingRtPipes.delete(item.pk);
                                    this._globalWarmedRtPipes.add(item.pk);
                                }
                            } catch (_) {
                                renderer.setRenderTarget(prevRT);
                                o.frustumCulled = prevCulled;
                                this._compilingRtPipes.delete(item.pk);
                                this._globalWarmedRtPipes.add(item.pk);
                            }
                            // Never stack a second synchronous TSL NodeBuilder.build from warmPriority on the same frame!
                            return;
                        }
                    }
                }
                if (!st.warmPriority || !st.warmPriority.length) return;
                // Behind dark arrival screens (`unseen`): wave up to 3/frame (16 concurrently in-flight on Dawn DXC pool).
                // During live play (`!unseen`):
                // - Streaming gated meshes (`__rrWaitPipe` from neighbor:/level:/still-parts) launch compileAsync
                //   immediately (up to 4 in-flight) so they finish off-thread in ~150 ms with 0 ms SwapBuffers stall!
                // - Non-gated background objects trickle at most 1 every 30 frames.
                const hasUrgent = !unseen && st.warmPriority[0] && !!st.warmPriority[0].__rrWaitPipe;
                const gF = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : 0;
                const weakWarm = !!(R.isWeakGpu && R.isWeakGpu());
                if (!unseen && !hasUrgent) {
                    if (this._inFlight > 0) return;
                    if (this._lastLiveWarmFrame !== undefined && (gF - this._lastLiveWarmFrame) < 60) return;
                    const FB = R.FrameBudget;
                    if (FB && typeof FB.canRun === "function" && !FB.canRun("warmup", 4.0)) return;
                    this._lastLiveWarmFrame = gF;
                } else if (!unseen && this._lastLiveUrgentFrame !== undefined
                    && (gF - this._lastLiveUrgentFrame) < (weakWarm ? 3 : 2)
                    && this._inFlight > 0) {
                    return;
                } else if (!unseen && weakWarm && this._lastLiveUrgentFrame !== undefined
                    && (gF - this._lastLiveUrgentFrame) < 4) {
                    // On weak CPUs, avoid stacking a TSL compileAsync graph build onto a heavy frame unless
                    // the urgent warmup queue has already waited >= 4 frames (never starve into a timeout storm).
                    const FB = R.FrameBudget;
                    if (FB && typeof FB.canRun === "function" && !FB.canRun("warmup", 4.0)) return;
                }
                const maxInFlight = unseen ? (weakWarm ? 8 : 16) : 4;
                if (this._inFlight >= maxInFlight) return;
                if (!unseen && hasUrgent) this._lastLiveUrgentFrame = gF;
                const queue = st.warmPriority;
                const qPipes = st.queuedPipes || (st.queuedPipes = new Set());
                const start = performance.now();
                const budgetMs = unseen ? 22.0 : 4.0;
                const maxBatch = unseen ? Math.min(most || 4, maxInFlight - this._inFlight) : 1;
                const camPos = camera && camera.position;
                let count = 0, deferred = 0, maxDefer = queue.length;
                while (queue.length && count < maxBatch && deferred < maxDefer && (count === 0 || (performance.now() - start) < budgetMs)) {
                    const obj = queue.shift();
                    const queuedKey = obj && obj.__rrWarmPipeKey ? obj.__rrWarmPipeKey : null;
                    if (!obj || !obj.parent || !obj.geometry || !obj.material || this._done.has(obj)) {
                        // Release queuedKey so a replaced/merged mesh (e.g. DrawBatches replacing unbatched
                        // pieces with pieces/batch) NEVER leaves its pk stranded in warmedPipes/queuedPipes!
                        if (queuedKey) {
                            qPipes.delete(queuedKey);
                            st.warmedPipes.delete(queuedKey);
                            obj.__rrWarmPipeKey = null;
                        }
                        if (obj && obj.__rrWaitPipe && this._globalWarmedPipes.has(obj.__rrWaitPipe)) {
                            obj.__rrWaitPipe = null;
                        }
                        continue;
                    }
                    // If any texture on obj is ~5-10 ms away from finishing off-thread ImageBitmap decode, defer
                    // compileAsync (both during arrival AND for live gated streaming meshes!) so it uploads the
                    // ~1 ms ImageBitmap instead of triggering a 15-70 ms synchronous main-thread PNG decode!
                    if ((unseen || obj.__rrWaitPipe) && (obj.__rrBmpWait | 0) < 40) {
                        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                        let bmpWait = false;
                        for (let mi = 0; mi < mats.length && !bmpWait; mi++) {
                            const mm = mats[mi];
                            if (!mm) continue;
                            if ((mm.map && mm.map.image && mm.map.image.__rrBitmapPending)
                                || (mm._rrSurfMap && mm._rrSurfMap.image && mm._rrSurfMap.image.__rrBitmapPending)
                                || (mm._rrEmMap && mm._rrEmMap.image && mm._rrEmMap.image.__rrBitmapPending)
                                || (mm._rrGCliff && mm._rrGCliff.image && mm._rrGCliff.image.__rrBitmapPending)) {
                                bmpWait = true;
                            }
                        }
                        if (bmpWait) {
                            obj.__rrBmpWait = (obj.__rrBmpWait | 0) + 1;
                            queue.push(obj);
                            deferred++;
                            continue;
                        }
                    }
                    if (queuedKey) qPipes.delete(queuedKey);
                    // Skip hidden objects or ones whose ancestor is hidden; during live play only trickle staged
                    // neighbor:/level: worlds or gated streaming meshes (`__rrWaitPipe`).
                    let vis = obj.visible, inSubMap = !!obj.__rrWaitPipe, p = obj.parent;
                    while (vis && p) {
                        if (!p.visible) vis = false;
                        if (p.name && (p.name.startsWith("neighbor:") || p.name.startsWith("level:"))) inSubMap = true;
                        p = p.parent;
                    }
                    if (!vis || (!unseen && !inSubMap) || (obj.isInstancedMesh && (obj.count | 0) <= 0)) {
                        this._seen.delete(obj);
                        const dropKey = obj.__rrWarmPipeKey || obj.__rrWaitPipe || null;
                        if (obj.__rrWarmPipeKey) {
                            st.warmedPipes.delete(obj.__rrWarmPipeKey);
                            obj.__rrWarmPipeKey = null;
                        }
                        if (obj.__rrWaitPipe) obj.__rrWaitPipe = null;
                        // If another visible mesh is waiting on `dropKey`, hand off compilation to it immediately so
                        // `dropKey` is never stranded when its representative mesh goes off-screen or gets disposed!
                        if (dropKey && !this._globalWarmedPipes.has(dropKey) && !this._compilingPipes.has(dropKey)) {
                            const waitSet = this._waitingByPipe.get(dropKey);
                            if (waitSet) {
                                waitSet.delete(obj);
                                for (const alt of waitSet) {
                                    if (alt && alt.parent && alt.visible && alt.geometry && alt.material && !(alt.isInstancedMesh && (alt.count | 0) <= 0)) {
                                        st.warmedPipes.add(dropKey);
                                        qPipes.add(dropKey);
                                        alt.__rrWarmPipeKey = dropKey;
                                        this._done.delete(alt);
                                        queue.unshift(alt);
                                        break;
                                    }
                                }
                            }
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
                    const wpk = obj.__rrWarmPipeKey || obj.__rrWaitPipe || null;
                    if (wpk && (this._globalWarmedPipes.has(wpk) || this._compilingPipes.has(wpk))) {
                        if (this._globalWarmedPipes.has(wpk) && obj.__rrWaitPipe) {
                            obj.__rrWaitPipe = null;
                            let grp = obj;
                            while (grp && grp.parent && grp.parent !== scene && grp.parent.name !== "character-models") grp = grp.parent;
                            if (grp) grp.__rrBundleDirty = true;
                        }
                        this._done.add(obj);
                        continue;
                    }
                    if (wpk) this._compilingPipes.add(wpk);
                    this._done.add(obj);
                    const prevCulled = obj.frustumCulled;
                    obj.frustumCulled = false;
                    if (!unseen) this._lastLiveCompileFrame = gF;
                    try {
                        const pr = renderer.compileAsync(obj, camera, scene);
                        if (pr && typeof pr.then === "function") {
                            this._inFlight++;
                            pr.catch(() => {}).finally(() => {
                                obj.frustumCulled = prevCulled;
                                if (wpk) this._releasePipe(scene, wpk, obj);
                                this._inFlight = Math.max(0, this._inFlight - 1);
                            });
                        } else {
                            obj.frustumCulled = prevCulled;
                            if (wpk) this._releasePipe(scene, wpk, obj);
                        }
                        count++;
                    } catch (err) {
                        obj.frustumCulled = prevCulled;
                        if (wpk) this._releasePipe(scene, wpk, obj);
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
                        const cap = Math.max(64, list.length * 2);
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
                        const cap = Math.max(64, cores.length * 2);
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
            MAX_MESHES: 256,
            MAX_TRIS: 1500000,
            _active: [],
            _eligibleNames: { pieces: 1, ground: 1, room: 1, foliage: 1, "still-instances": 1 },
            _isEligibleName(name, grp) {
                if (name === "") return !!(grp && grp.userData && grp.userData.rrBelowGroup);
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
                // O(1) fast reuse across both intermediate 144 Hz refreshes AND steady logic ticks (re-scan every 15 ticks
                // or whenever modelsGroup signature / disposeVersion / dirty flag changes) so North Haven doesn't traverse
                // 100+ character-models roots on every single logic frame!
                if (!dispChanged && scene._rrCharBundleCached && scene._rrCharBundleGen === cGen
                    && gFrame > 0 && (gFrame - (scene._rrCharBundleFrame | 0)) < 15 && gFrame >= (scene._rrCharBundleFrame | 0)) {
                    const cached = scene._rrCharBundleCached;
                    let anyCharDirty = false;
                    for (let i = 0, n = cached.length; i < n; i++) {
                        const r = cached[i];
                        if (r && (r.__rrBundleDirty || (r.userData && r.userData.__rrSpeaking))) { anyCharDirty = true; break; }
                    }
                    if (!anyCharDirty) {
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
                    // Never bundle actively speaking characters so WebGPU MorphNode / lip-sync & mouth cavity update live on frame 0!
                    if (rootObj.userData && rootObj.userData.__rrSpeaking) continue;
                    // Never bundle procedurally rule-animated props (e.g. MonitorArmExtend, steering/wheel rules) or
                    // rotating tank turrets: their child matrices animate every frame while rootObj.matrixWorld stays stationary!
                    if (rootObj.__rrTurretInfo || rootObj.__rrTurretApplied) continue;
                    const rHold = rootObj.userData && rootObj.userData.rrHolder;
                    if (rHold && rHold.rules && rHold.rules.length > 0) continue;
                    // Reuse per-root mesh scan in O(1) for up to 60 logic ticks when hierarchy & dirty flags are unchanged,
                    // avoiding traversing 200+ character-models subtrees every 15 ticks on dense maps!
                    const prevScan = rootObj.__rrCharScan;
                    let visCount = 0, rigidCount = 0, ok = true, sig = 0;
                    const skels = rootObj.__rrCharSkels || (rootObj.__rrCharSkels = []);
                    if (prevScan && !dispChanged && !rootObj.__rrBundleDirty && prevScan.childLen === rootObj.children.length
                        && gFrame > 0 && (gFrame - prevScan.frame) < 60 && gFrame >= prevScan.frame) {
                        visCount = prevScan.visCount;
                        rigidCount = prevScan.rigidCount;
                        ok = prevScan.ok;
                        sig = prevScan.sig;
                    } else {
                        sig = rootObj.children.length * 1009;
                        skels.length = 0;
                        const morphs = rootObj.__rrCharMorphs || (rootObj.__rrCharMorphs = []);
                        morphs.length = 0;
                        const clothTexs = rootObj.__rrCharClothTexs || (rootObj.__rrCharClothTexs = []);
                        clothTexs.length = 0;
                        stack.length = 0;
                        for (let k = rootObj.children.length - 1; k >= 0; k--) stack.push(rootObj.children[k]);
                        while (stack.length) {
                            const node = stack.pop();
                            if (!node || !node.visible) continue;
                            if (node.isMesh) {
                                if ((node.layers.mask & 1) === 0) continue;
                                if (node.__rrWaitPipe) { ok = false; break; }
                                if (node.isPoints || node.isSprite) { ok = false; break; }
                                if (node.isSkinnedMesh) {
                                    if (!(node.skeleton && node.skeleton.boneTexture)) { ok = false; break; }
                                    if (skels.indexOf(node.skeleton) < 0) skels.push(node.skeleton);
                                } else {
                                    rigidCount++;
                                }
                                if (node.morphTargetInfluences && node.morphTargetInfluences.length) {
                                    if (node.geometry && node.geometry.__rrStashedMorphs) WGPU.syncMorphGuard(node, node.geometry);
                                    // Actively morphing face/mouth mesh: render unbundled so Three.js MorphNode updates cleanly every frame!
                                    let anyActiveInf = false;
                                    for (let mi = 0, ml = node.morphTargetInfluences.length; mi < ml; mi++) {
                                        const mv = node.morphTargetInfluences[mi];
                                        if (mv > 1e-4 || mv < -1e-4) { anyActiveInf = true; break; }
                                    }
                                    if (anyActiveInf) { ok = false; break; }
                                    morphs.push(node.morphTargetInfluences);
                                }
                                const m = node.material;
                                if (!m || Array.isArray(m) || m.__rrIsSky || m.__rrOpeningUniforms
                                    || (m.map && m.map.isVideoTexture)) { ok = false; break; }
                                if (m._rrClothTex && clothTexs.indexOf(m._rrClothTex) < 0) clothTexs.push(m._rrClothTex);
                                const g = node.geometry;
                                if (!g || !g.attributes || !g.attributes.position) continue;
                                visCount++;
                                if (visCount > 64) { ok = false; break; }
                                const mult = node.isInstancedMesh ? (node.count | 0) : 1;
                                sig = ((sig * 31) ^ node.id ^ (g.id << 2) ^ (m.id << 5)
                                    ^ ((g.drawRange ? g.drawRange.count : 0) & 0xffff)
                                    ^ (mult << 7)) | 0;
                            } else if (node.children && node.children.length) {
                                for (let k = node.children.length - 1; k >= 0; k--) stack.push(node.children[k]);
                            }
                        }
                        stack.length = 0;
                        rootObj.__rrCharScan = { childLen: rootObj.children.length, visCount, rigidCount, ok, sig, frame: gFrame };
                    }
                    // Bundle skinned characters (skels.length > 0) AND provably stationary non-animated multi-mesh
                    // rigid props/parked vehicles (reactorShadowCaster === "static" && not ridden/player) — never animated props/vehicles/doors!
                    const rUd = rootObj.userData;
                    const isStaticRigid = skels.length === 0 && visCount >= 3
                        && ((rHold && rHold.stillNow && !(rHold.rules && rHold.rules.length) && !(rHold.binding && rHold.binding.mixer))
                            || (rUd && rUd.reactorShadowCaster === "static" && !rUd.reactorRidden && !rUd.reactorPlayer));
                    if (!ok || (skels.length === 0 && !isStaticRigid) || visCount < 1) continue;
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
            /**
             * A bundle is for solid things only: bundles are drawn before everything outside them. What is seen through
             * (a cloud bank, a window pane, water, soft hair) recorded in one was covered by the sky where it leaves no
             * depth, and hid the sky behind its clear edges where it does. The seen-through meshes of a bundled group
             * are left out of its bundle and handed to the transparent pass, sorted with the others, as WebGL draws them.
             */
            keepSolid(renderer) {
                const drawing = renderer.drawingPipeline;
                if (!drawing || drawing.__rrSolidBundles || typeof drawing.project !== "function"
                    || typeof drawing.pushRenderItem !== "function" || !renderer._bundles || !renderer.backend) return;
                drawing.__rrSolidBundles = true;
                const project = drawing.project, push = drawing.pushRenderItem, none = [];
                let through = null;
                drawing.pushRenderItem = function(list, object, geometry, material, groupOrder, z, group, clipping) {
                    // (A mesh of several materials is never in a bundled group.)
                    if (through && this._bundleDepth > 0 && material.transparent === true && object.material === material) {
                        through.push(object, groupOrder);
                        return;
                    }
                    push.call(this, list, object, geometry, material, groupOrder, z, group, clipping);
                };
                drawing.project = function(object, camera, groupOrder, list, clipping) {
                    if (object.isBundleGroup !== true || !object.visible || this._bundleDepth > 0) {
                        return project.call(this, object, camera, groupOrder, list, clipping);
                    }
                    const bundle = renderer._bundles.get(object, camera, renderer._currentRenderContext);
                    if (!bundle.__rrThrough || renderer._bundleNeedsUpdate(object, renderer.backend.get(bundle))) bundle.__rrThrough = [];
                    const found = through = bundle.__rrThrough;
                    try {
                        project.call(this, object, camera, groupOrder, list, clipping);
                    } finally {
                        through = null;
                    }
                    for (let i = 0; i < found.length; i += 2) {
                        const mesh = found[i];
                        let up = mesh;
                        while (up && up !== object && up.visible) up = up.parent;
                        if (up !== object) continue; // hidden or taken away since
                        // Its children are in the bundle, or in this list themselves.
                        const children = mesh.children;
                        mesh.children = none;
                        try {
                            project.call(this, mesh, camera, found[i + 1], list, clipping);
                        } finally {
                            mesh.children = children;
                        }
                    }
                };
            },
            beginMainPass(scene, renderer) {
                this._active.length = 0;
                if (!this.enabled || !scene || !scene.children) return;
                const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
                const dispVer = ((WGPU._bufDisposeGen | 0)) | 0;
                // Ultra-fast O(1) intermediate 144 Hz refresh reuse (same logic frame, same disposeVersion, not dirty):
                // re-enables both static scene bundles AND per-character bundles in 2 tiny flat loops!
                if (gFrame > 0 && scene._rrBundleFastFrame === gFrame && scene._rrBundleDispVer === dispVer
                    && !scene.__rrMatDirty && !scene.__rrBundleDirty && scene._rrBundleCached) {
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
                const mainBatching = !!(R.DrawBatches && typeof R.DrawBatches.hasMore === "function" && R.DrawBatches.hasMore(scene));
                const dispChanged = scene._rrBundleDispVer !== undefined && scene._rrBundleDispVer !== dispVer;
                const bGen = ((R.DrawBatches && R.DrawBatches._buildGen) | 0) ^ (((R.StillInstances && R.StillInstances._buildGen) | 0) << 8) ^ (scene.children.length << 16) ^ (dispVer << 20);
                const effFrame = gFrame >= 0 ? gFrame : ((R.cullFrame | 0) || -1);
                // O(1) fast reuse across steady logic ticks (re-scan only every 60 ticks or on buildGen/disposeVersion change!)
                if (!dispChanged && scene._rrBundleCached && scene._rrBundleGen === bGen && !scene.__rrMatDirty && !scene.__rrBundleDirty
                    && (effFrame >= 0 && (effFrame - (scene._rrBundleFrame | 0)) < 60 && effFrame >= (scene._rrBundleFrame | 0))) {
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
                scene.__rrBundleDirty = false;
                scene._rrBundleDispVer = dispVer;
                scene._rrBundleGen = bGen;
                scene._rrBundleFrame = effFrame;
                scene._rrBundleFastFrame = gFrame;
                const nowB = typeof performance !== "undefined" ? performance.now() : Date.now();
                const found = scene._rrBundleCached || (scene._rrBundleCached = []);
                found.length = 0;
                const ch = scene.children;
                for (let i = 0, n = ch.length; i < n; i++) {
                    const grp = ch[i];
                    if (!grp || !grp.visible || !grp.children || grp.children.length < 1) continue;
                    const gName = grp.name || "";
                    if (!this._isEligibleName(gName, grp)) continue;
                    // Only skip pieces/foliage while the main scene itself has pending DrawBatches — keep ground,
                    // static-props, and characters bundled at full speed from frame 1!
                    if (mainBatching && (gName === "pieces" || gName === "foliage")) {
                        grp.__rrBundleDirty = true;
                        continue;
                    }
                    // Skip bundling a streaming neighbor:/level: sub-group while its own sub-scene still has pending DrawBatches
                    if ((gName.indexOf("neighbor:") === 0 || gName.indexOf("level:") === 0)
                        && grp.children[0] && R.DrawBatches && typeof R.DrawBatches.hasMore === "function"
                        && R.DrawBatches.hasMore(grp.children[0])) {
                        grp.__rrBundleDirty = true;
                        continue;
                    }
                    const isStillCell = gName === "still-instances"
                        || gName.indexOf("still-instances:") === 0
                        || gName.indexOf("static-props:") === 0;
                    const maxTris = isStillCell ? 2500000 : this.MAX_TRIS;
                    const maxMeshes = isStillCell ? 1024 : this.MAX_MESHES;
                    const minVis = isStillCell ? 1 : 3;
                    let visCount = 0, tris = 0, ok = true, pureStatic = true, hasMoving = false, hasWaiting = false;
                    let sig = grp.children.length * 1009;
                    const stack = this._stack || (this._stack = []);
                    stack.length = 0;
                    for (let k = grp.children.length - 1; k >= 0; k--) stack.push(grp.children[k]);
                    while (stack.length) {
                        const node = stack.pop();
                        if (!node || !node.visible) continue;
                        if (node.isLine || node.isLineSegments || node.isPoints || node.isSprite || (node.userData && node.userData.__reactorOverlay)) { ok = false; break; }
                        if (node.isMesh) {
                            if ((node.layers.mask & 1) === 0) continue;
                            if (node.__rrWaitPipe && WGPU.Warmup && WGPU.Warmup._globalWarmedPipes.has(node.__rrWaitPipe)) {
                                node.__rrWaitPipe = null;
                            }
                            if (node.__rrStreamGate && !node.__rrStreamRevealed) {
                                const nm0 = node.material;
                                const bmpPend = !!(nm0 && ((nm0.map && nm0.map.image && nm0.map.image.__rrBitmapPending)
                                    || (nm0._rrSurfMap && nm0._rrSurfMap.image && nm0._rrSurfMap.image.__rrBitmapPending)
                                    || (nm0._rrGCliff && nm0._rrGCliff.image && nm0._rrGCliff.image.__rrBitmapPending)));
                                // Off-screen meshes in a 64x64 static-props/neighbor/level cell never enter renderObject()
                                // to flip __rrStreamRevealed; release them once past the 2s timeout (and ImageBitmap decode
                                // is done) so the whole cell is never permanently deadlocked out of Dawn GPURenderBundles!
                                if (!bmpPend && (nowB - (node.__rrStreamSince || 0)) > 2000) {
                                    node.__rrStreamRevealed = true;
                                }
                            }
                            if (node.__rrWaitPipe || (node.__rrStreamGate && !node.__rrStreamRevealed)) { hasWaiting = true; continue; }
                            if (node.isSkinnedMesh) { ok = false; break; }
                            if (node.isInstancedMesh && (node.count | 0) <= 0) continue;
                            const m = node.material;
                            if (!m || Array.isArray(m) || m.__rrIsSky || m.__rrOpeningUniforms
                                || (m.map && m.map.isVideoTexture)) { ok = false; break; }
                            const g = node.geometry;
                            if (!g || !g.attributes || !g.attributes.position) continue;
                            if (gName === "" && grp.userData && grp.userData.rrBelowGroup
                                && (m.transparent || (g.userData && g.userData.__rrAnimatedUv))) {
                                ok = false; break;
                            }
                            if (node.userData && node.userData.rrDoor) {
                                pureStatic = false;
                                hasMoving = true;
                            }
                            if (m.__rrWaterUniforms || m.__rrHazeUniforms || m.__rrEffectQuadUniforms || (g.userData && g.userData.__rrAnimatedUv)) {
                                pureStatic = false;
                            }
                            visCount++;
                            if (visCount > maxMeshes) { ok = false; break; }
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
                    // While a streaming neighbor/level/static-props group still has meshes waiting on off-thread
                    // compileAsync, render it directly without thrashing GPURenderBundle creation every tick;
                    // record the GPURenderBundle once cleanly as soon as all its meshes finish compiling!
                    if (hasWaiting) {
                        grp.__rrBundleDirty = true;
                        continue;
                    }
                    // If ANY GPU vertex/index/instance attribute buffer was disposed since the last bundle check
                    // (e.g. StillInstances pool grow, DrawBatches merge, LOD swap, or neighbor unload) or group was
                    // explicitly marked dirty, force bundle re-recording so executeBundles() NEVER references a destroyed GPUBuffer!
                    if (dispChanged || grp.__rrBundleDirty || grp.__rrBundleSig !== sig) {
                        grp.__rrBundleDirty = false;
                        grp.__rrBundleSig = sig;
                        grp.version = ((grp.version | 0) + 1) | 0;
                    }
                    grp.isBundleGroup = true;
                    grp.static = !hasMoving;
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

        /**
         * Stencil-masked X-Ray Character Silhouette pass for WebGPU:
         * Sub-pass 1 marks visible player/party pixels with stencil=1 (depth <= scene, no color/depth write) so
         * unoccluded parts never self-occlude; Sub-pass 2 draws a crisp Fresnel-rim silhouette ONLY where the
         * character is strictly behind solid world geometry (depth > scene, stencil != 1, stencilZPass=Replace
         * so overlapping character limbs blend cleanly once per pixel). Zero world shader discard!
         */
        Silhouette: {
            _inPass: false,
            _maskMat: null,
            _xrayMat: null,
            _bladeMat: null, _crystalMat: null,
            _xrayColorNode: null,
            _maskClothDepthNode: null,
            _silScene: null,
            _proxies: new WeakMap(),
            _reversed: null,
            _makeMaskMat(rev, clothTex, hasDepth) {
                const T = root.THREE, TSL = T && T.TSL;
                const maskMat = new T.MeshBasicNodeMaterial();
                maskMat.colorWrite = false;
                maskMat.depthWrite = false;
                maskMat.depthTest = true;
                maskMat.depthFunc = rev ? T.GreaterEqualDepth : T.LessEqualDepth;
                maskMat.stencilWrite = true;
                maskMat.stencilFunc = T.AlwaysStencilFunc;
                maskMat.stencilRef = 1;
                maskMat.stencilZPass = T.ReplaceStencilOp;
                maskMat.stencilFail = T.KeepStencilOp;
                maskMat.stencilZFail = T.KeepStencilOp;
                maskMat.transparent = false;
                maskMat.side = T.DoubleSide;
                maskMat.polygonOffset = true;
                maskMat.polygonOffsetFactor = rev ? 4 : -4;
                maskMat.polygonOffsetUnits = rev ? 32 : -32;
                maskMat.fog = false;
                maskMat.toneMapped = false;
                maskMat.colorNode = TSL.vec4(0.0, 0.0, 0.0, 1.0);
                if (clothTex && WGPU.Materials && typeof WGPU.Materials._getClothPosNode === "function") {
                    maskMat._rrClothTex = clothTex;
                    maskMat.positionNode = WGPU.Materials._getClothPosNode();
                    if (hasDepth) {
                        if (!this._maskClothDepthNode) {
                            const { Fn, vec4, float, int, clamp, max, attribute } = TSL;
                            const mClothTexD = TSL.materialReference("_rrClothTex", "texture");
                            const eps = rev ? float(0.00005) : float(-0.00005);
                            this._maskClothDepthNode = Fn(() => {
                                const vCover = TSL.varying(attribute("rrCloth4", "vec4").z);
                                const vView = TSL.varying(TSL.positionView);
                                const depthScale = mClothTexD.load(TSL.ivec2(int(36), int(0))).x;
                                const shift = vCover.greaterThan(float(0.0)).and(depthScale.greaterThan(float(0.0)))
                                    .select(vCover.mul(depthScale).mul(1.15), float(0.0));
                                const rrDeep = TSL.cameraProjectionMatrix.mul(vec4(vView.xy, vView.z.sub(shift), float(1.0)));
                                return clamp(rrDeep.z.div(max(rrDeep.w, float(1e-5))).add(eps), float(0.0), float(1.0));
                            })();
                        }
                        maskMat.depthNode = this._maskClothDepthNode;
                    }
                }
                maskMat.__rrSilhouette = true;
                return maskMat;
            },
            _makeXrayMat(rev, clothTex) {
                const T = root.THREE;
                const xrayMat = new T.MeshBasicNodeMaterial();
                xrayMat.colorWrite = true;
                xrayMat.depthWrite = false;
                xrayMat.depthTest = true;
                xrayMat.depthFunc = rev ? T.LessDepth : T.GreaterDepth;
                xrayMat.stencilWrite = true;
                xrayMat.stencilFunc = T.NotEqualStencilFunc;
                xrayMat.stencilRef = 1;
                xrayMat.stencilZPass = T.ReplaceStencilOp;
                xrayMat.stencilFail = T.KeepStencilOp;
                xrayMat.stencilZFail = T.KeepStencilOp;
                xrayMat.transparent = true;
                xrayMat.blending = T.NormalBlending;
                xrayMat.side = T.FrontSide;
                xrayMat.polygonOffset = true;
                xrayMat.polygonOffsetFactor = rev ? 2 : -2;
                xrayMat.polygonOffsetUnits = rev ? 16 : -16;
                xrayMat.fog = false;
                xrayMat.toneMapped = false;
                xrayMat.colorNode = this._xrayColorNode;
                if (clothTex && WGPU.Materials && typeof WGPU.Materials._getClothPosNode === "function") {
                    xrayMat._rrClothTex = clothTex;
                    xrayMat.positionNode = WGPU.Materials._getClothPosNode();
                }
                xrayMat.__rrSilhouette = true;
                return xrayMat;
            },
            _ensure(renderer) {
                const T = root.THREE, TSL = T && T.TSL;
                if (!T || !TSL) return false;
                const rev = !!(renderer && renderer.reversedDepthBuffer === true);
                if (this._maskMat && this._xrayMat && this._reversed === rev) return true;
                this._reversed = rev;
                this._maskClothDepthNode = null;
                const vDir = TSL.normalize(TSL.cameraPosition.sub(TSL.positionWorld));
                const nW = TSL.normalize(TSL.normalWorld);
                const fresnel = TSL.pow(TSL.float(1.0).sub(TSL.clamp(TSL.abs(TSL.dot(nW, vDir)), TSL.float(0.0), TSL.float(1.0))), TSL.float(2.0));
                const col = TSL.mix(TSL.vec3(0.24, 0.56, 0.96), TSL.vec3(0.82, 0.95, 1.0), fresnel);
                const alpha = TSL.mix(TSL.float(0.30), TSL.float(0.78), fresnel);
                this._xrayColorNode = TSL.vec4(col, alpha);
                this._maskMat = this._makeMaskMat(rev, null, false);
                this._xrayMat = this._makeXrayMat(rev, null);
                if (!this._silScene) { this._silScene = new T.Scene(); this._silScene.matrixWorldAutoUpdate = false; }
                return true;
            },
            /** The pass's own context, kept as it ends (finishRender): three keeps the card's answers by it. */
            _context: null, _asked: null, _answers: null,
            /** The card's answer to the last question, once three has it. */
            _read(renderer) {
                if (!this._asked) return;
                const answers = renderer.backend.getOcclusionData(this._context).occluded;
                if (!answers || answers === this._answers) return;
                this._answers = answers;
                // A part not drawn yet (its program still compiling) is not among the hidden: the outline goes on being drawn.
                R.OutlineWatch.answer(this._asked.some(mesh => !answers.has(mesh)));
                this._asked = null;
            },
            _populateSil(scene, camera, turn, asked) {
                const ss = typeof root.SceneManager !== "undefined" && root.SceneManager && root.SceneManager._scene && root.SceneManager._scene._spriteset;
                const r3 = ss && ss._reactor3d;
                const ms = r3 && r3.scene;
                if (!ms || ms._scene !== scene || !ms._modelInstances) return false;
                if (r3.camera && r3.camera.eye) return false;
                const T = root.THREE;
                const rev = !!this._reversed;
                const silList = this._silScene.children;
                silList.length = 0;
                const playerHolder = ms._modelInstances.get("p");
                const playerObj = playerHolder && playerHolder.object;
                if (!playerObj || !playerObj.visible || !playerObj.parent) return false;
                const pe = playerObj.matrixWorld ? playerObj.matrixWorld.elements : null;
                const px = pe ? pe[12] : playerObj.position.x, pz = pe ? pe[14] : playerObj.position.z;
                const addHolder = (rootObj, drawXray) => {
                    rootObj.traverse(node => {
                        if (!node || !node.isMesh || !node.visible || node.isInstancedMesh || !node.geometry) return;
                        if ((node.layers.mask & 1) === 0) return;
                        if (node.userData && (node.userData.rrHaze || node.userData.reactorEffectQuad)) return;
                        const srcMat = Array.isArray(node.material) ? node.material[0] : node.material;
                        const clothTex = (srcMat && srcMat._rrClothTex) || null;
                        const hasDepth = !!(srcMat && srcMat.depthNode);
                        const skipXray = !drawXray || !!(srcMat && srcMat.transparent && !srcMat.depthWrite);
                        let pair = this._proxies.get(node);
                        const needRebuild = !pair || pair.geo !== node.geometry || pair.skinned !== !!node.isSkinnedMesh
                            || pair.rev !== rev || pair.clothTex !== clothTex || pair.hasDepth !== hasDepth
                            || (!skipXray && !pair.xray);
                        if (needRebuild) {
                            const mk = (mat, order) => {
                                const m = node.isSkinnedMesh ? new T.SkinnedMesh(node.geometry, mat) : new T.Mesh(node.geometry, mat);
                                m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
                                m.renderOrder = order;
                                m.__rrNoWaitPipe = true;
                                return m;
                            };
                            const mMat = clothTex ? this._makeMaskMat(rev, clothTex, hasDepth) : this._maskMat;
                            const xMat = skipXray ? null : (clothTex ? this._makeXrayMat(rev, clothTex) : this._xrayMat);
                            pair = {
                                geo: node.geometry, skinned: !!node.isSkinnedMesh, rev, clothTex, hasDepth,
                                mask: mk(mMat, 1), xray: xMat ? mk(xMat, 2) : null
                            };
                            this._proxies.set(node, pair);
                        }
                        const syncProxy = dst => {
                            dst.matrixWorld.copy(node.matrixWorld);
                            if (node.isSkinnedMesh && node.skeleton) {
                                dst.skeleton = node.skeleton;
                                dst.bindMatrix.copy(node.bindMatrix);
                                dst.bindMatrixInverse.copy(node.bindMatrixInverse);
                            }
                            dst.morphTargetInfluences = node.morphTargetInfluences;
                            dst.morphTargetDictionary = node.morphTargetDictionary;
                        };
                        syncProxy(pair.mask);
                        silList.push(pair.mask);
                        if (!skipXray && pair.xray) {
                            syncProxy(pair.xray);
                            pair.xray.occlusionTest = turn === 2;
                            if (asked && turn === 2) asked.push(pair.xray);
                            silList.push(pair.xray);
                        }
                    });
                };
                // Draw X-Ray silhouette ONLY for the player ("p"), while stamping stencil=1 for all nearby visible
                // party members and characters so walking past followers/NPCs NEVER triggers an X-Ray glow!
                addHolder(playerObj, true);
                return { ms, px, pz, addHolder, rev };
            },
            /** Pre-compile player/party silhouette mask & X-Ray pipelines off-thread behind arrival fades
             *  so live frame 1 never blocks 250-900 ms compiling 4 cold stencil/cloth shaders! */
            prewarm(renderer, scene, camera) {
                if (R.OCCLUSION_STYLE !== "silhouette" || !renderer || !scene || !camera || WGPU.isEditor()) return null;
                if (typeof renderer.compileAsync !== "function" || !this._ensure(renderer)) return null;
                const info = this._populateSil(scene, camera, 1, null);
                if (!info || !this._silScene.children.length) return null;
                for (const holder of info.ms._modelInstances.values()) {
                    const obj = holder && holder.object;
                    if (!obj || !obj.visible || !obj.parent) continue;
                    const ch = holder.character;
                    if (!ch || ch._eventId >= R.PROP_EVENT_BASE) continue;
                    if (ch === root.$gamePlayer) continue;
                    const oe = obj.matrixWorld ? obj.matrixWorld.elements : null;
                    const ox = oe ? oe[12] : obj.position.x, oz = oe ? oe[14] : obj.position.z;
                    if ((ox - info.px) * (ox - info.px) + (oz - info.pz) * (oz - info.pz) <= 144) info.addHolder(obj, false);
                }
                const prevRT = renderer.getRenderTarget();
                try {
                    renderer.setRenderTarget(null);
                    const p = renderer.compileAsync(this._silScene, camera, this._silScene);
                    renderer.setRenderTarget(prevRT);
                    return (p && typeof p.then === "function") ? p : Promise.resolve();
                } catch (_) {
                    renderer.setRenderTarget(prevRT);
                    return null;
                }
            },
            render(renderer, scene, camera) {
                if (R.OCCLUSION_STYLE !== "silhouette" || !renderer || !scene || !camera || WGPU.isEditor()) return;
                if (WGPU._inPortraitPass || (WGPU.PlanarMirror && WGPU.PlanarMirror._capturing)
                    || (WGPU.EnvProbe && WGPU.EnvProbe._capturing) || (WGPU.Shadows && WGPU.Shadows._inDepthPass)) return;
                if (renderer.getRenderTarget && renderer.getRenderTarget()) return;
                const ss = typeof root.SceneManager !== "undefined" && root.SceneManager && root.SceneManager._scene && root.SceneManager._scene._spriteset;
                const r3 = ss && ss._reactor3d;
                const ms = r3 && r3.scene;
                if (!ms || ms._scene !== scene || !ms._modelInstances) return;
                if (r3.camera && r3.camera.eye) return;
                if (!this._ensure(renderer)) return;
                this._read(renderer);
                const turn = R.OutlineWatch.turn(ms);
                if (!turn) return;
                const T = root.THREE;
                const silList = this._silScene.children, asked = [];
                const info = this._populateSil(scene, camera, turn, asked);
                if (!info) return;
                const { px, pz, addHolder, rev } = info;
                const playerHolder = ms._modelInstances.get("p");
                const playerObj = playerHolder && playerHolder.object;
                if (R.bladesBefore) R.bladesBefore(scene, camera, px, pz, blades => {
                    const bent = WGPU.Materials && WGPU.Materials._foliagePosNode;
                    if (!bent) return;
                    let mark = this._proxies.get(blades);
                    if (!mark || mark.rev !== rev) {
                        const crystal = blades.name === "foliage:crystals", key = crystal ? "_crystalMat" : "_bladeMat";
                        if (!this[key] || this[key].__rrRev !== rev) {
                            const mat = this[key] = this._makeMaskMat(rev, null, false);
                            mat.positionNode = bent; mat._rrFolCrystal = crystal ? 1 : 0; mat.__rrRev = rev;
                        }
                        const mesh = new T.Mesh(blades.geometry, this[key]);
                        mesh.matrixAutoUpdate = false; mesh.matrixWorldAutoUpdate = false; mesh.frustumCulled = false;
                        mesh.renderOrder = 1; mesh.__rrNoWaitPipe = true;
                        this._proxies.set(blades, mark = { rev, mesh });
                    }
                    mark.mesh.matrixWorld.copy(blades.matrixWorld);
                    silList.push(mark.mesh);
                });
                for (const holder of ms._modelInstances.values()) {
                    const obj = holder && holder.object;
                    if (!obj || obj === playerObj || !obj.visible || !obj.parent) continue;
                    const ch = holder.character;
                    if (!ch || ch._eventId >= R.PROP_EVENT_BASE) continue;
                    const oe = obj.matrixWorld ? obj.matrixWorld.elements : null;
                    const ox = oe ? oe[12] : obj.position.x, oz = oe ? oe[14] : obj.position.z;
                    const d2 = (ox - px) * (ox - px) + (oz - pz) * (oz - pz);
                    if (d2 <= 144 && R.OutlineWatch.before(camera, playerObj, obj)) addHolder(obj, false);
                }
                if (!silList.length) return;
                // Both mask (opaque, renderOrder 1) and xray (transparent, renderOrder 2) execute inside ONE
                // GPURenderPassEncoder with stencil cleared to 0 while preserving color & depth from the main pass!
                const prevAuto = renderer.autoClear, prevCol = renderer.autoClearColor, prevDep = renderer.autoClearDepth, prevStn = renderer.autoClearStencil;
                const prevClearStn = typeof renderer.getClearStencil === "function" ? renderer.getClearStencil() : 0;
                renderer.autoClear = true; renderer.autoClearColor = false; renderer.autoClearDepth = false; renderer.autoClearStencil = true;
                if (typeof renderer.setClearStencil === "function") renderer.setClearStencil(0);
                this._inPass = true;
                const drawSil = () => renderer.render(this._silScene, camera);
                try {
                    if (R.SkeletonUpdates && typeof R.SkeletonUpdates.still === "function") R.SkeletonUpdates.still(drawSil);
                    else drawSil();
                    if (asked.length && this._context) { this._asked = asked; R.OutlineWatch.asked(); }
                } catch (_) {
                    /* safe fallback if backend lost */
                } finally {
                    this._inPass = false;
                    silList.length = 0;
                    if (typeof renderer.setClearStencil === "function") renderer.setClearStencil(prevClearStn);
                    renderer.autoClear = prevAuto; renderer.autoClearColor = prevCol; renderer.autoClearDepth = prevDep; renderer.autoClearStencil = prevStn;
                }
            }
        },

        /**
         * The renderer keeps a record of every draw it ever set up, with its mesh, arrays and buffers, until the draw's
         * material is let go of: every map visited stayed in memory whole (2027-01-01, a third visit to one room held
         * 534 MB of geometry for the first's 63). A few records are looked at an update, round and round, and one whose
         * mesh has been out of every scene for LEFT_MS is let go of. A mesh that comes back is set up again as it is drawn;
         * the compiled program stays (`keepProgram`), so that costs no compile.
         */
        DrawRecords: {
            enabled: true,
            LEFT_MS: 5000,
            /** Records looked at an update, and let go of at most. */
            LOOKS: 24,
            FREES: 6,
            freed: 0,
            /** Whether a mesh stands in a scene that is still there. */
            inScene(object) {
                let top = object;
                while (top.parent) top = top.parent;
                return !!top.isScene && !top.userData.rrSceneGone;
            },
            /** A program kept for later maps still names the mesh and material it last drew: through them it held their map. Set again at its next draw. */
            unpin(state, record) {
                if (!state) return;
                for (const list of [state.updateNodes, state.updateBeforeNodes, state.updateAfterNodes]) {
                    for (const node of list || []) {
                        const held = node.reference;
                        if (held && (held === record.object || held === record.material) && held !== node.object && held !== node.material) node.reference = null;
                    }
                }
            },
            keepProgram(renderer, record) {
                const pipelines = renderer._pipelines;
                const pipeline = pipelines && pipelines.has(record) ? pipelines.get(record).pipeline : null;
                if (!pipeline || pipeline.__rrKept || !pipeline.vertexProgram || !pipeline.fragmentProgram) return;
                pipeline.__rrKept = true;
                pipeline.usedTimes++;
                pipeline.vertexProgram.usedTimes++;
                pipeline.fragmentProgram.usedTimes++;
            },
            /** A recording that left its scene: what every map shares (the light grid) kept a list of them all, and through it their maps. */
            stepBundles(renderer) {
                const bundles = renderer.__rrBundleGroups;
                if (!bundles || !bundles.size) return;
                let next = renderer.__rrBundleWalk ? renderer.__rrBundleWalk.next() : null;
                if (!next || next.done) { renderer.__rrBundleWalk = bundles.values(); next = renderer.__rrBundleWalk.next(); }
                if (!this.inScene(next.value)) renderer.__rrForgetBundle(next.value);
            },
            step(renderer, now = performance.now()) {
                if (this.enabled && renderer) this.stepBundles(renderer);
                const all = this.enabled && renderer && renderer._objects && renderer._objects._renderObjects;
                if (!all || !all.size) return;
                let freed = 0;
                for (let i = Math.min(this.LOOKS, all.size); i > 0 && freed < this.FREES; i--) {
                    let next = renderer.__rrRecordWalk ? renderer.__rrRecordWalk.next() : null;
                    if (!next || next.done) { renderer.__rrRecordWalk = all.values(); next = renderer.__rrRecordWalk.next(); if (next.done) return; }
                    const record = next.value;
                    // (A mesh drawn on its own, with no scene round it, is an engine's own sheet: never anybody's leftover.)
                    if (!record.scene || !record.scene.isScene || record.scene === record.object || this.inScene(record.object)) { record.__rrLeftAt = 0; continue; }
                    if (!record.__rrLeftAt) { record.__rrLeftAt = now; continue; }
                    if (now - record.__rrLeftAt < this.LEFT_MS) continue;
                    this.keepProgram(renderer, record);
                    record.dispose();
                    freed++;
                }
                this.freed += freed;
            }
        },

        /**
         * What the GPU already holds is not sent again. Each program has its own copy of the scene's lists (the lights,
         * the shadows' matrices), and three sent every one every frame: 111 of North Haven's 126 sends a frame carried
         * what was there already (2027-01-01). A list is compared with what was last sent of it, and its copies are
         * told apart by version. An instance or vertex list goes when it is marked changed, as WebGL has it, whatever
         * its usage says.
         */
        Sends: {
            enabled: true,
            _lists: new WeakMap(),
            /** How many times a list has changed since first seen; null for what cannot be compared. */
            version(array) {
                if (!ArrayBuffer.isView(array) || array.byteOffset % 4 || array.byteLength % 4) return null;
                let seen = this._lists.get(array);
                if (!seen) {
                    const live = new Uint32Array(array.buffer, array.byteOffset, array.byteLength / 4);
                    this._lists.set(array, seen = { live, sent: live.slice(), version: 1 });
                    return 1;
                }
                const live = seen.live, sent = seen.sent;
                for (let i = 0, n = live.length; i < n; i++) if (live[i] !== sent[i]) { sent.set(live); seen.version++; break; }
                return seen.version;
            },
            install(renderer) {
                const S = this, backend = renderer.backend, attributes = renderer._attributes;
                if (backend && backend.isWebGPUBackend && !backend.__rrSends && typeof backend.updateBinding === "function") {
                    backend.__rrSends = true;
                    const send = backend.updateBinding;
                    backend.updateBinding = function(binding) {
                        if (!S.enabled || !binding.isNodeUniformBuffer || binding.updateRanges.length) { binding.__rrSentTo = null; return send.call(this, binding); }
                        const array = binding.buffer, to = this.get(binding).buffer, version = S.version(array);
                        if (version !== null && binding.__rrSentTo === to && binding.__rrSentList === array && binding.__rrSentVersion === version) return undefined;
                        binding.__rrSentTo = to; binding.__rrSentList = array; binding.__rrSentVersion = version;
                        return send.call(this, binding);
                    };
                }
                if (attributes && !attributes.__rrSends && typeof attributes.update === "function") {
                    attributes.__rrSends = true;
                    const update = attributes.update;
                    attributes.update = function(attribute) {
                        if (S.enabled && attribute.usage === root.THREE.DynamicDrawUsage && this.has(attribute) && this.get(attribute).version === attribute.version) return undefined;
                        return update.apply(this, arguments);
                    };
                }
            }
        },

        /** Called once per frame before WebGPURenderer.render(scene, camera). */
        prepareFrame(renderer, scene, camera) {
            if (this._deviceLost || (renderer && (renderer.__rrOom || renderer.__rrRetired))) return false;
            const gFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : -1;
            // O(1) intermediate 144 Hz refresh fast-path: when same 60 Hz logic frame & scene, no mirrors/dirty
            // flags active, and EnvProbe already settled, only advance shader time!
            if (gFrame > 0 && this._lastPrepFrame === gFrame && this._lastPrepScene === scene
                && !scene.__rrMatDirty
                && !this.PlanarMirror.active()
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
                        if (entry && entry.node) this.Materials.syncDynamicProps(src, entry.node);
                    }
                }
                // Keep dynamic character/vehicle shadows frame-locked when FramePacing glides actors & motorcycles!
                const fpFast = typeof root.Graphics !== "undefined" && root.Graphics && root.Graphics.FramePacing;
                if (fpFast && fpFast._anyPoseMoved) {
                    this.Shadows.update(renderer, scene, camera, false);
                }
                return true;
            }
            this._lastPrepFrame = gFrame;
            this._lastPrepScene = scene;
            if (!renderer.__rrSends) { renderer.__rrSends = true; this.Sends.install(renderer); }
            this._streamRevealMs = 0;
            this._streamRevealCount = 0;
            this.SceneNodes.sync(scene, camera);
            if (this.LightHaze) this.LightHaze.sync(scene);
            this.Materials.prepareScene(scene);
            this.Warmup.step(renderer, scene, camera, false);
            this.Shadows.update(renderer, scene, camera, false);
            this.EnvProbe.update(renderer, scene, camera, false);
            this.PlanarMirror.update(renderer, scene, camera);
            this.DrawRecords.step(renderer);
            this.restBitmaps();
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
         * Off-thread image pre-decoder for WebGPU texture uploads:
         * - When a Blob is available (GLB embedded images), createImageBitmap(blob) decodes on Blink's
         *   background worker thread pool (~1-2 ms GPU upload vs 22-75 ms main-thread copyExternalImageToTexture!).
         * - For local HTMLImageElements (`blob:`, `chrome-extension:`, `http:`), fetch(img.src) -> blob ->
         *   createImageBitmap(blob) decodes PNG/JPG/WebP 100% off the main thread without blocking Chromium's
         *   render thread (eliminates 65-75 ms room/terrain PNG upload hitches!).
         */
        predecodeImage(img, singleUse, blob) {
            if (!img || img.__rrUploadedOnce) return;
            if (img.__rrBitmap) {
                img.__rrBitmapAt = performance.now();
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
            if (typeof createImageBitmap !== "function" || img.__rrBitmapPending) return;
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            if (w > 0 && h > 0 && w * h > 4096 * 4096) {
                if (img.tagName === "IMG" && img.complete && !img.__rrDecoded && typeof img.decode === "function") {
                    img.__rrDecoded = true;
                    img.decode().catch(() => {});
                }
                return;
            }
            const srcBlob = blob || (R.ImageWorker && R.ImageWorker.blobs && R.ImageWorker.blobs.get(img)) || null;
            const srcUrl = !srcBlob && img.tagName === "IMG" && typeof img.src === "string" ? img.src : "";
            const canFetch = !!(srcUrl && typeof fetch === "function"
                && (srcUrl.startsWith("chrome-extension:") || srcUrl.startsWith("http://") || srcUrl.startsWith("https://")));
            const canDirectImg = !!(img.tagName === "IMG" && img.complete && img.naturalWidth > 0);
            if (!srcBlob && !canFetch && !canDirectImg) {
                if (img.tagName === "IMG" && img.complete && !img.__rrDecoded && typeof img.decode === "function") {
                    img.__rrDecoded = true;
                    img.decode().catch(() => {});
                }
                return;
            }
            img.__rrBitmapPending = true;
            if (singleUse) img.__rrSingleUse = true;
            this._pendingBitmaps = (this._pendingBitmaps | 0) + 1;
            const finishBmp = bmp => {
                img.__rrBitmapPending = false;
                this._pendingBitmaps = Math.max(0, (this._pendingBitmaps | 0) - 1);
                if (!bmp) return;
                if (img.__rrUploadedOnce && singleUse) {
                    try { bmp.close(); } catch (_) {}
                    return;
                }
                img.__rrBitmap = bmp;
                img.__rrBitmapAt = performance.now();
                if (!singleUse) {
                    const lru = this._bitmapLru || (this._bitmapLru = []);
                    lru.push(img);
                    const maxBmp = this._bitmapLruMax || 96;
                    while (lru.length > maxBmp) {
                        const old = lru.shift();
                        if (old && old.__rrBitmap && old !== img) {
                            try { old.__rrBitmap.close(); } catch (_) {}
                            old.__rrBitmap = null;
                        }
                    }
                }
            };
            const failBmp = () => {
                img.__rrBitmapPending = false;
                this._pendingBitmaps = Math.max(0, (this._pendingBitmaps | 0) - 1);
                if (img.tagName === "IMG" && img.complete && !img.__rrDecoded && typeof img.decode === "function") {
                    img.__rrDecoded = true;
                    img.decode().catch(() => {});
                }
            };
            const decodeOpts = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
            if (srcBlob) {
                createImageBitmap(srcBlob, decodeOpts).then(finishBmp, failBmp);
            } else if (canFetch) {
                fetch(srcUrl).then(r => (r && r.ok ? r.blob() : null)).then(b => (b ? createImageBitmap(b, decodeOpts) : (canDirectImg ? createImageBitmap(img, decodeOpts) : null))).then(finishBmp, () => {
                    if (canDirectImg) createImageBitmap(img, decodeOpts).then(finishBmp, failBmp);
                    else failBmp();
                });
            } else {
                createImageBitmap(img, decodeOpts).then(finishBmp, failBmp);
            }
        },

        /** How long a decoded picture nothing asks for is kept once it is on the GPU, and when it has not been sent there (ms). */
        BITMAP_REST_MS: 20000,
        BITMAP_UNSENT_MS: 60000,

        /**
         * Decoded pictures let go of when nothing has asked for them a while: the last 96 stayed decoded for good, 300 MB
         * of a running game (2027-01-01). One wanted again is decoded again, off the thread.
         */
        restBitmaps(now = performance.now()) {
            if (now - (this._bitmapsLooked || 0) < 1000) return;
            this._bitmapsLooked = now;
            const lru = this._bitmapLru;
            if (!lru || !lru.length) return;
            let kept = 0;
            for (const img of lru) {
                if (img.__rrBitmap && now - (img.__rrBitmapAt || 0) > (img.__rrUploadedOnce ? this.BITMAP_REST_MS : this.BITMAP_UNSENT_MS)) {
                    try { img.__rrBitmap.close(); } catch (_) {}
                    img.__rrBitmap = null;
                    img.__rrUploadedOnce = false;
                    continue;
                }
                if (img.__rrBitmap) lru[kept++] = img;
            }
            lru.length = kept;
        },

        /** A linear background colour made what the screen takes: encoded, then toned as the shaders do it (`_toneFn`). */
        encodeBackground(color) {
            const sn = this.SceneNodes, one = v => Math.max(0, Math.min(1, v));
            for (const k of ["r", "g", "b"]) color[k] = one(color[k] <= 0.0031308 ? color[k] * 12.92 : 1.055 * Math.pow(color[k], 1 / 2.4) - 0.055);
            if (!(sn.toneActive && sn.toneActive.value > 0.5)) return color;
            const tone = sn.tone.value, gray = 0.2125 * color.r + 0.7154 * color.g + 0.0721 * color.b, keep = one(tone.w);
            color.r = one(color.r + (gray - color.r) * keep + tone.x);
            color.g = one(color.g + (gray - color.g) * keep + tone.y);
            color.b = one(color.b + (gray - color.b) * keep + tone.z);
            return color;
        },

        /**
         * Lazy Morph Target Guard: Three.js r188 RenderObject.getGeometryCacheKey() hashes every morph target's
         * unique BufferAttribute.id, forcing a brand-new ~220 ms DXC shader compile + Float32 DataArrayTexture per
         * character/NPC submesh even when all morphTargetInfluences are 0! Stash inactive heavy facial rigs (>= 6
         * targets, e.g. 52-target ARKit faces) so resting characters share the non-morphed SkinnedMesh pipeline,
         * never stashing small jaw/lip-sync rigs (<= 5 targets), and invalidate cached RenderObjects + GPURenderBundles
         * immediately when any morphTargetInfluences[k] becomes non-zero.
         */
        syncMorphGuard(object, geometry) {
            if (!geometry) return;
            const stashed = geometry.__rrStashedMorphs;
            if (stashed) {
                const mi = object && object.morphTargetInfluences;
                if (mi && mi.length) {
                    for (let i = 0, n = mi.length; i < n; i++) {
                        const v = mi[i];
                        if (v > 1e-4 || v < -1e-4) {
                            geometry.morphAttributes = stashed;
                            geometry.__rrStashedMorphs = null;
                            geometry.__rrMorphActive = true;
                            object.__rrNoWaitPipe = true;
                            // Invalidate Three.js r188 cached RenderObject + GPURenderBundle so MorphNode activates immediately without blinking out!
                            const mats = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : null;
                            if (mats) for (let k = 0; k < mats.length; k++) if (mats[k]) mats[k].needsUpdate = true;
                            for (let p = object.parent; p; p = p.parent) {
                                if (p.parent && p.parent.name === "character-models") {
                                    p.__rrBundleDirty = true;
                                    p.version = ((p.version | 0) + 1) | 0;
                                    break;
                                }
                            }
                            this._bufDisposeGen = ((this._bufDisposeGen | 0) + 1) | 0;
                            return;
                        }
                    }
                }
                return;
            }
            if (geometry.__rrMorphActive) return;
            const ma = geometry.morphAttributes;
            if (!ma) return;
            const totalTargets = (ma.position ? ma.position.length : 0) + (ma.normal ? ma.normal.length : 0) + (ma.color ? ma.color.length : 0);
            if (totalTargets < 6) {
                if (totalTargets > 0) geometry.__rrMorphActive = true;
                return;
            }
            const mi = object && object.morphTargetInfluences;
            if (mi && mi.length) {
                for (let i = 0, n = mi.length; i < n; i++) {
                    const v = mi[i];
                    if (v > 1e-4 || v < -1e-4) {
                        geometry.__rrMorphActive = true;
                        return;
                    }
                }
            }
            geometry.__rrStashedMorphs = ma;
            geometry.morphAttributes = {};
        },

        configureRenderer(renderer) {
            if (!renderer || typeof root.THREE === "undefined") return;
            if ("outputColorSpace" in renderer) {
                renderer.outputColorSpace = root.THREE.LinearSRGBColorSpace || root.THREE.SRGBColorSpace;
            }
            if ("toneMapping" in renderer) renderer.toneMapping = root.THREE.NoToneMapping;
            // All lighting, shadows, reflections, and fog are evaluated inside WGPU.SceneNodes TSL shaders
            // (MeshBasicNodeMaterial / PointsNodeMaterial / SpriteNodeMaterial). Disabling Three.js's built-in
            // lighting/fog/environment cache keys makes NodeManager.getCacheKey(scene, lightsNode) 100% invariant
            // across map scenes — eliminating 250-350 ms party/world NodeBuilder.build stalls on EVERY map crossing!
            if (renderer.lighting && "enabled" in renderer.lighting) {
                renderer.lighting.enabled = false;
            }
            if (renderer._nodes && !renderer._nodes.__rrCachePinned) {
                renderer._nodes.__rrCachePinned = true;
                renderer._nodes.getFogNode = () => null;
                renderer._nodes.getEnvironmentNode = () => null;
                if (typeof renderer._nodes.delete === "function") {
                    const origNodeDelete = renderer._nodes.delete.bind(renderer._nodes);
                    renderer._nodes.delete = function(object) {
                        if (object && object.isRenderObject) WGPU.DrawRecords.unpin(this.get(object).nodeBuilderState, object);
                        if (object && object.isRenderObject && this.nodeBuilderCache && this.nodeBuilderCache.size < 512) {
                            const data = this.get(object);
                            if (data && data.nodeBuilderState && data.nodeBuilderState.usedTimes <= 1) {
                                // Keep compiled WGSL NodeBuilderState pinned in nodeBuilderCache across map crossings!
                                data.nodeBuilderState.usedTimes = 2;
                            }
                        }
                        return origNodeDelete(object);
                    };
                }
            }
            // three notes for its inspector which scene was being drawn as each buffer and picture was made, and so held
            // every scene ever drawn. Nothing here reads that.
            const info = renderer.info;
            if (info && !info.__rrNoCreators && typeof info._createResource === "function") {
                info.__rrNoCreators = true;
                const create = info._createResource, none = [];
                info._createResource = function() {
                    const calls = this._calls;
                    this._calls = none;
                    try { return create.apply(this, arguments); } finally { this._calls = calls; }
                };
            }
            if (!renderer.__rrShNodeHooked && typeof renderer._getShadowNodes === "function") {
                const origGetShadowNodes = renderer._getShadowNodes.bind(renderer);
                const emptyShadowNodes = { colorNode: null, depthNode: null, positionNode: null };
                const TSLsh = root.THREE && root.THREE.TSL;
                const resetPosShadowNodes = { colorNode: null, depthNode: null, positionNode: TSLsh ? TSLsh.positionLocal : null };
                renderer._getShadowNodes = function(material) {
                    // During our depth-only sun/spot shadow passes:
                    // 1. Never copy material.colorNode (16-light/fog/shadow shader on transparent/alphaTest meshes)
                    // 2. Three.js copies `overrideMaterial.positionNode = material.positionNode` BEFORE calling
                    //    _getShadowNodes(); for cloth meshes (material.positionNode = _clothPosNode), returning
                    //    `positionNode: TSL.positionLocal` overwrites it cleanly so RRSunShadowMaterial never
                    //    evaluates `_rrClothTex` (which caused TSL TextureNode errors + 180 ms shadow compiles!).
                    if (WGPU.Shadows && WGPU.Shadows._inDepthPass) {
                        return (material && material.positionNode && material.positionNode.isNode)
                            ? resetPosShadowNodes : emptyShadowNodes;
                    }
                    return origGetShadowNodes(material);
                };
                renderer.__rrShNodeHooked = true;
            }
            if (!renderer.__rrSightHooked && R.Sight && renderer.backend && typeof renderer.backend.finishRender === "function") {
                const backend = renderer.backend, origFinish = backend.finishRender;
                backend.finishRender = function(renderContext) {
                    const due = R.Sight._due, asks = due.length > 0 && renderContext.camera === R.Sight._camera && !renderer.getRenderTarget()
                        && !(WGPU.Shadows && WGPU.Shadows._inDepthPass);
                    const data = asks ? this.get(renderContext) : null;
                    const depth = data && data.descriptor && data.descriptor.depthStencilAttachment;
                    const result = origFinish.apply(this, arguments);
                    if (WGPU.Silhouette._inPass) WGPU.Silhouette._context = renderContext;
                    if (depth && depth.view) WGPU.Sight.ask(renderer, renderContext, depth.view, due);
                    return result;
                };
                renderer.__rrSightHooked = true;
            }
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
            // The screen takes encoded colours, which the materials write themselves. A scene's plain background colour is
            // cleared by three in linear light, and came out far darker than it was set (a room's ground, the editor's backdrop).
            if (!renderer.__rrBgHooked && renderer._background && typeof renderer._background.update === "function") {
                const origBg = renderer._background.update;
                renderer._background.update = function(scene, renderList, renderContext) {
                    const result = origBg.apply(this, arguments);
                    const at = renderContext && renderContext.clearColorValue;
                    if (at && scene && scene.background && scene.background.isColor && !renderer.getRenderTarget()) WGPU.encodeBackground(at);
                    return result;
                };
                renderer.__rrBgHooked = true;
            }
            if (!renderer.__rrRoHooked && typeof renderer.renderObject === "function") {
                const origRO = renderer.renderObject.bind(renderer);
                const isEdRO = WGPU.isEditor();
                renderer.renderObject = function(object, scene, camera, geometry, material, group, lightsNode, clippingContext, passId) {
                    if (object && object.isInstancedMesh && object.count <= 0) return;
                    if (group && group.count <= 0) return;
                    if (geometry && ((geometry.index && geometry.index.count <= 0)
                        || (!geometry.index && geometry.attributes && geometry.attributes.position && geometry.attributes.position.count <= 0)
                        || (geometry.drawRange && geometry.drawRange.count <= 0))) return;
                    const markCurrentBundleDirty = () => {
                        const curB = renderer._currentRenderBundle;
                        const bg = curB && curB.bundleGroup;
                        if (bg) { bg.__rrBundleDirty = true; bg.version = ((bg.version | 0) + 1) | 0; }
                    };
                    if (object && !renderer._compilationPromises && !WGPU._inPortraitPass && !(material && material.isShadowPassMaterial) && !(WGPU.Shadows && WGPU.Shadows._inDepthPass)) {
                        const wpk = object.__rrWaitPipe;
                        if (wpk) {
                            const stW = scene ? WGPU.Materials._sceneState.get(scene) : null;
                            const qW = stW && (stW.queuedPipes || (stW.queuedPipes = new Set()));
                            const activeWait = WGPU.Warmup._compilingPipes.has(wpk) || !!(qW && qW.has(wpk));
                            const waitLimit = activeWait ? 6000 : 1500;
                            const rawTimedOut = (performance.now() - (object.__rrWaitSince || 0)) > waitLimit;
                            const curToFrame = typeof root.Graphics !== "undefined" && root.Graphics ? (root.Graphics.frameCount | 0) : 0;
                            const canTimeoutNow = rawTimedOut && (WGPU.Warmup._lastTimeoutFrame !== curToFrame || WGPU.Warmup._lastTimeoutKey === wpk);
                            if (WGPU.Warmup._globalWarmedPipes.has(wpk) || canTimeoutNow) {
                                object.__rrWaitPipe = null;
                                if (canTimeoutNow && !WGPU.Warmup._globalWarmedPipes.has(wpk)) {
                                    // Rate-limit timed-out fallbacks to at most 1 unique pipeline per frame so a
                                    // heavy transition can never dump multiple synchronous DXC compiles onto one frame.
                                    WGPU.Warmup._lastTimeoutFrame = curToFrame;
                                    WGPU.Warmup._lastTimeoutKey = wpk;
                                    // Never re-gate a timed-out mesh in an infinite 1.5s loop; let Three.js draw & cache it!
                                    object.__rrPipeTimedOut = true;
                                    WGPU.Warmup._releasePipe(scene, wpk, object);
                                }
                            } else {
                                // Check stW.queuedPipes (only tracks pks actually inside warmPriority right now!)
                                // so a gated mesh can NEVER deadlock behind a stale warmedPipes entry!
                                if (!WGPU.Warmup._compilingPipes.has(wpk)) {
                                    if (stW && !qW.has(wpk)) {
                                        stW.warmedPipes.add(wpk);
                                        qW.add(wpk);
                                        object.__rrWarmPipeKey = wpk;
                                        WGPU.Warmup._trackWait(object, wpk);
                                        WGPU.Warmup._done.delete(object);
                                        stW.warmPriority.unshift(object);
                                    }
                                }
                                markCurrentBundleDirty();
                                return;
                            }
                        } else if (WGPU.PlanarMirror && WGPU.PlanarMirror._capturing && object.isMesh && !isEdRO
                            && material && material.isNodeMaterial
                            && !material.__rrIsSky && !material.__rrOpeningUniforms && !material.__rrHazeShared && !material.__rrEffectQuadUniforms) {
                            // Gate uncompiled rgba8unorm mirror pipelines onto off-thread compileAsync() so approaching
                            // mirrors in dense rooms/spaceships NEVER triggers a multi-second synchronous DXC stall!
                            const rtFlags = (material.side & 3) | (material.transparent ? 4 : 0) | (material.depthWrite ? 8 : 0) | (material.depthTest ? 16 : 0) | (object.isInstancedMesh ? 32 : 0) | (object.instanceColor ? 64 : 0) | ((material.blending & 7) << 7) | (geometry && geometry.morphAttributes && geometry.morphAttributes.position && geometry.morphAttributes.position.length ? 1024 : 0);
                            if (!(object.__rrRtPipeOkGeo === geometry && object.__rrRtPipeOkMat === material && object.__rrRtPipeOkFlags === rtFlags)) {
                                const pkRt = WGPU.Warmup.pipeKeyOf(object);
                                if (pkRt && WGPU.Warmup._globalWarmedRtPipes.has(pkRt)) {
                                    object.__rrRtPipeOkGeo = geometry;
                                    object.__rrRtPipeOkMat = material;
                                    object.__rrRtPipeOkFlags = rtFlags;
                                } else if (pkRt) {
                                    if (!WGPU.Warmup._compilingRtPipes.has(pkRt) && !WGPU.Warmup._rtQueuedPipes.has(pkRt)) {
                                        WGPU.Warmup._rtQueuedPipes.add(pkRt);
                                        WGPU.Warmup._rtWarmQueue.push({ obj: object, pk: pkRt, rt: renderer.getRenderTarget(), scene, camera });
                                    }
                                    return;
                                }
                            }
                        } else if (object.isMesh && !object.__rrPipeTimedOut && !object.__rrNoWaitPipe
                            && !(geometry && geometry.__rrMorphActive) && !isEdRO
                            && material && material.isNodeMaterial
                            && !(material.__rrIsSky && !(material._rrSkyWin > 0.5))
                            && !material.__rrOpeningUniforms && !material.__rrHazeShared && !material.__rrEffectQuadUniforms
                            && !renderer.getRenderTarget()) {
                            // O(1) already-verified fast-path BEFORE parent-chain _isPartyMesh / SceneManager lookups!
                            const pipeFlags = (material.side & 3) | (material.transparent ? 4 : 0) | (material.depthWrite ? 8 : 0) | (material.depthTest ? 16 : 0) | (object.isInstancedMesh ? 32 : 0) | (object.instanceColor ? 64 : 0) | ((material.blending & 7) << 7) | (geometry && geometry.morphAttributes && geometry.morphAttributes.position && geometry.morphAttributes.position.length ? 1024 : 0);
                            if (!(object.__rrPipeOkGeo === geometry && object.__rrPipeOkMat === material && object.__rrPipeOkFlags === pipeFlags)
                                && !(object.userData && object.userData.__reactorOverlay)
                                && !WGPU.Warmup._isPartyMesh(object)) {
                                // Safety net: catch ANY newly mounted/visible post-arrival non-party mesh whose pipeline is not yet
                                // compiled in _globalWarmedPipes so live render NEVER calls synchronous createRenderPipeline()!
                                const stG = scene ? WGPU.Materials._sceneState.get(scene) : null;
                                const curScG = typeof root.SceneManager !== "undefined" && root.SceneManager ? root.SceneManager._scene : null;
                                const r3G = curScG && curScG._spriteset && curScG._spriteset._reactor3d;
                                const inArrG = !!(r3G && (r3G.arrival || r3G.warming)) || !!(R.Arrival && R.Arrival.pacing);
                                const isAdoptedExtra = !!(scene && scene.__rrAdopted && !inArrG
                                    && !(object.parent && (object.parent.name === "ground" || object.parent.name === "room" || object.parent.name === "pieces")));
                                if (stG && !inArrG && (stG.frame > 2 || isAdoptedExtra)) {
                                    const pkLive = WGPU.Warmup.pipeKeyOf(object);
                                    if (pkLive && WGPU.Warmup._globalWarmedPipes.has(pkLive)) {
                                        object.__rrPipeOkGeo = geometry;
                                        object.__rrPipeOkMat = material;
                                        object.__rrPipeOkFlags = pipeFlags;
                                    } else if (pkLive) {
                                        object.__rrWaitPipe = pkLive;
                                        object.__rrWaitSince = performance.now();
                                        WGPU.Warmup._trackWait(object, pkLive);
                                        const qG = stG.queuedPipes || (stG.queuedPipes = new Set());
                                        if (!WGPU.Warmup._compilingPipes.has(pkLive) && !qG.has(pkLive)) {
                                            stG.warmedPipes.add(pkLive);
                                            qG.add(pkLive);
                                            object.__rrWarmPipeKey = pkLive;
                                            WGPU.Warmup._done.delete(object);
                                            stG.warmPriority.unshift(object);
                                        }
                                        markCurrentBundleDirty();
                                        return;
                                    }
                                }
                            }
                        }
                    }
                    // Time-sliced streaming reveal for post-arrival neighbor:/level:/static-props: meshes:
                    // 1. Hold mesh until its off-thread ImageBitmap decode finishes (zero main-thread PNG decodes!)
                    // 2. Reveal at most 2.5 ms/frame of first-time BindGroup/texture uploads so 80+ newly attached
                    //    sub-world meshes stream in smoothly over 10-15 frames instead of one 235 ms freeze!
                    let revealingStream = false;
                    let revealT0 = 0;
                    if (object && object.__rrStreamGate && !object.__rrStreamRevealed && !renderer._compilationPromises && !WGPU._inPortraitPass
                        && !(material && material.isShadowPassMaterial) && !(WGPU.Shadows && WGPU.Shadows._inDepthPass)) {
                        const timedOut = (performance.now() - (object.__rrStreamSince || 0)) > 2000;
                        if (!timedOut) {
                            if (material && ((material.map && material.map.image && material.map.image.__rrBitmapPending)
                                || (material._rrSurfMap && material._rrSurfMap.image && material._rrSurfMap.image.__rrBitmapPending)
                                || (material._rrGCliff && material._rrGCliff.image && material._rrGCliff.image.__rrBitmapPending))) {
                                markCurrentBundleDirty();
                                return;
                            }
                            const weakRev = !!(R.isWeakGpu && R.isWeakGpu());
                            const isHeavyArrayMat = !!(material && (material._rrGArray || material._rrPieceMaps || material._rrLBase0));
                            const maxRevCount = weakRev ? (isHeavyArrayMat ? 1 : 2) : 6;
                            if ((WGPU._streamRevealMs || 0) >= 2.5 || (WGPU._streamRevealCount || 0) >= maxRevCount) {
                                markCurrentBundleDirty();
                                return;
                            }
                        }
                        revealingStream = true;
                        revealT0 = performance.now();
                    }
                    if (geometry && (geometry.__rrStashedMorphs || (geometry.morphAttributes && !geometry.__rrMorphActive))) {
                        WGPU.syncMorphGuard(object, geometry);
                    }
                    if (material && !material.isShadowPassMaterial && object && object.isSkinnedMesh
                        && object.userData && object.userData.rrClothOwn && !material.__rrHasClothPush
                        && geometry && geometry.attributes && geometry.attributes.rrCloth4) {
                        const srcMat = Array.isArray(object.material)
                            ? ((object.__rrOrigMats && object.__rrOrigMats[object.material.indexOf(material)]) || material)
                            : (object.__rrOrigMat || material);
                        if (srcMat && !srcMat.isNodeMaterial) {
                            const upC = WGPU.Materials.upgrade(srcMat, object);
                            if (upC) {
                                if (Array.isArray(object.material)) {
                                    const ci = object.material.indexOf(material);
                                    if (ci >= 0) object.material[ci] = upC;
                                } else {
                                    object.material = upC;
                                }
                                material = upC;
                            }
                        }
                    }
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
                            const stLate = scene ? WGPU.Materials._sceneState.get(scene) : null;
                            if (stLate) {
                                WGPU.Warmup.enqueue(stLate, object);
                                if (object.__rrWaitPipe && !renderer._compilationPromises) { markCurrentBundleDirty(); return; }
                            }
                        }
                    }
                    if (material && material.__rrNeedsUv && !material.map && WGPU.Materials._white1x1) {
                        material.map = WGPU.Materials._white1x1;
                    }
                    const roRes = origRO(object, scene, camera, geometry, material, group, lightsNode, clippingContext, passId);
                    if (object && object.isMesh && !object.__rrDrawnMain && !renderer._compilationPromises
                        && !(material && material.isShadowPassMaterial) && !(WGPU.Shadows && WGPU.Shadows._inDepthPass)
                        && !renderer.getRenderTarget()) {
                        object.__rrDrawnMain = true;
                        const pkDrawn = WGPU.Warmup.pipeKeyOf(object);
                        if (pkDrawn) {
                            WGPU.Warmup._globalWarmedPipes.add(pkDrawn);
                            object.__rrPipeOkGeo = geometry;
                            object.__rrPipeOkMat = material;
                            object.__rrPipeOkFlags = (material.side & 3) | (material.transparent ? 4 : 0) | (material.depthWrite ? 8 : 0) | (material.depthTest ? 16 : 0) | (object.isInstancedMesh ? 32 : 0) | (object.instanceColor ? 64 : 0) | ((material.blending & 7) << 7) | (geometry && geometry.morphAttributes && geometry.morphAttributes.position && geometry.morphAttributes.position.length ? 1024 : 0);
                        }
                    }
                    if (revealingStream) {
                        object.__rrStreamRevealed = true;
                        WGPU._streamRevealMs = (WGPU._streamRevealMs || 0) + (performance.now() - revealT0);
                        WGPU._streamRevealCount = (WGPU._streamRevealCount || 0) + 1;
                    }
                    return roRes;
                };
                renderer.__rrRoHooked = true;
            }
            const resToBundles = renderer.__rrResToBundles || (renderer.__rrResToBundles = new WeakMap());
            const bundles = renderer.__rrBundleGroups || (renderer.__rrBundleGroups = new Set());
            const registerBundleRefs = function(bg, rbd) {
                if (!bg) return;
                const prev = bg.__rrOwnedRefs;
                if (prev && prev.length) {
                    for (let i = 0; i < prev.length; i += 2) {
                        const set = prev[i + 1];
                        if (set) set.delete(bg);
                    }
                    prev.length = 0;
                }
                if (!rbd || !rbd.renderObjects || !rbd.renderObjects.length) return;
                const owned = prev || (bg.__rrOwnedRefs = []);
                bundles.add(bg);
                const addRef = res => {
                    if (!res || typeof res !== "object") return;
                    let set = resToBundles.get(res);
                    if (!set) { set = new Set(); resToBundles.set(res, set); }
                    if (!set.has(bg)) { set.add(bg); owned.push(res, set); }
                };
                const ros = rbd.renderObjects;
                const bkd = renderer.backend;
                const getBA = bkd && typeof bkd.getBufferAttribute === "function" ? a => bkd.getBufferAttribute(a) : a => a;
                for (let i = 0, l = ros.length; i < l; i++) {
                    const ro = ros[i];
                    if (!ro) continue;
                    if (typeof ro.getIndex === "function") {
                        const idx = ro.getIndex();
                        if (idx) {
                            addRef(idx);
                            const ba = getBA(idx);
                            if (ba && ba !== idx) addRef(ba);
                        }
                    }
                    if (typeof ro.getVertexBuffers === "function") {
                        const vbs = ro.getVertexBuffers();
                        if (vbs) {
                            for (let vi = 0, vl = vbs.length; vi < vl; vi++) {
                                const vb = vbs[vi];
                                if (!vb) continue;
                                addRef(vb);
                                const ba = getBA(vb);
                                if (ba && ba !== vb) addRef(ba);
                            }
                        }
                    }
                    const bgs = typeof ro.getBindings === "function" ? ro.getBindings() : null;
                    if (!bgs) continue;
                    for (let j = 0, bl = bgs.length; j < bl; j++) {
                        const bGroup = bgs[j];
                        const binds = bGroup && bGroup.bindings;
                        if (!binds) continue;
                        for (let k = 0, kl = binds.length; k < kl; k++) {
                            const b = binds[k];
                            if (!b) continue;
                            if (b.isUniformBuffer || b.isStorageBuffer || b.isBuffer) addRef(b);
                            else if (b.isSampledTexture && b.texture) addRef(b.texture);
                        }
                    }
                }
            };
            const invalidateBundlesFor = function(res) {
                const set = res && resToBundles.get(res);
                if (!set || !set.size) return;
                for (const bg of set) {
                    if (bg) {
                        bg.__rrBundleDirty = true;
                        bg.version = ((bg.version | 0) + 1) | 0;
                    }
                }
                WGPU._bufDisposeGen = ((WGPU._bufDisposeGen | 0) + 1) | 0;
                resToBundles.delete(res);
            };
            renderer.__rrForgetBundle = bundle => { registerBundleRefs(bundle, null); bundles.delete(bundle); };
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
                    registerBundleRefs(bg, rbd);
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
                            const cTexs = bg.__rrCharClothTexs;
                            if (cTexs && cTexs.length && this._textures) {
                                for (let ci = 0, cn = cTexs.length; ci < cn; ci++) {
                                    const ct = cTexs[ci];
                                    if (ct && ct.__rrLastUpVer !== ct.version) {
                                        ct.__rrLastUpVer = ct.version;
                                        this._textures.updateTexture(ct);
                                    }
                                }
                            }
                            bg.__rrCharFrame = gFrame;
                            replayFast(this, bg, rc, rb, rbd);
                            return;
                        }
                        const wasDirty = !rbd || this._bundleNeedsUpdate(bg, rbd);
                        const res = origRB(bundle, sceneRef, lightsNode);
                        if (wasDirty || !bg.__rrBundleShared || !bg.__rrCharDoneOnce) buildSharedList(bg, rbd);
                        bg.__rrCharFrame = gFrame;
                        bg.__rrCharAnimSig = animSig;
                        bg.__rrCharPoseSig = poseSig;
                        bg.__rrCharMorphSig = morphSig;
                        bg.__rrCharDoneOnce = true;
                        return res;
                    }
                    const rc = this._currentRenderContext;
                    const rb = bg ? this._bundles.get(bg, bundle.camera, rc) : null;
                    const rbd = rb ? this.backend.get(rb) : null;
                    const wasDirty = !rbd || (bg && this._bundleNeedsUpdate(bg, rbd));
                    const res = origRB(bundle, sceneRef, lightsNode);
                    if (wasDirty && bg && rbd) registerBundleRefs(bg, rbd);
                    return res;
                };
                renderer.__rrBundleHooked = true;
            }
            // CRITICAL WEBGPU RENDER-ORDER FIX:
            // Three.js r188 WebGPUBackend.finishRender() executes all queued GPURenderBundles LAST — AFTER
            // _renderObjects() and _renderTransparents()! That caused bundled opaque room walls / terrain cliffs
            // to draw AFTER depthWrite:false transparents (tunnel openings, Stargate portals, light haze, Effekseer),
            // overwriting them completely! Flush opaque GPURenderBundles at the end of _renderBundles() so opaque
            // bundles populate color + depth FIRST (enabling hardware early-Z AND fixing every tunnel/portal/overlay!).
            if (!renderer.__rrBundlesFlushHooked && typeof renderer._renderBundles === "function") {
                const origRBs = renderer._renderBundles.bind(renderer);
                const bundleOrder = b => {
                    const bg = b && b.bundleGroup;
                    if (!bg) return 2;
                    // Draw foreground characters & props FIRST so hardware Early-Z rejects background walls/floor/terrain!
                    if (bg.__rrCharBundle) return 0;
                    const nm = bg.name || "";
                    if (nm.indexOf("static-props:") === 0 || nm.indexOf("still-instances") === 0) return 1;
                    return 2;
                };
                renderer._renderBundles = function(bundles, sceneRef, lightsNode) {
                    if (bundles && bundles.length > 1) {
                        bundles.sort((a, b) => bundleOrder(a) - bundleOrder(b));
                    }
                    origRBs(bundles, sceneRef, lightsNode);
                    const rc = this._currentRenderContext;
                    const rcd = rc && this.backend && typeof this.backend.get === "function" ? this.backend.get(rc) : null;
                    if (rcd && rcd.currentPass && rcd.renderBundles && rcd.renderBundles.length > 0) {
                        rcd.currentPass.executeBundles(rcd.renderBundles);
                        rcd.renderBundles.length = 0;
                        if (typeof this.backend._resetRenderContextData === "function") {
                            this.backend._resetRenderContextData(rcd);
                        }
                    }
                };
                renderer.__rrBundlesFlushHooked = true;
            }
            this.Bundles.keepSolid(renderer);
            if (renderer.backend && !renderer.backend.__rrUboDispHooked
                && typeof renderer.backend.destroyUniformBuffer === "function") {
                const origDestroyUbo = renderer.backend.destroyUniformBuffer.bind(renderer.backend);
                renderer.backend.destroyUniformBuffer = function(ub) {
                    invalidateBundlesFor(ub);
                    return origDestroyUbo(ub);
                };
                renderer.backend.__rrUboDispHooked = true;
            }
            if (renderer.backend && !renderer.backend.__rrAttrDispHooked
                && typeof renderer.backend.destroyAttribute === "function") {
                const origDestroyAttr = renderer.backend.destroyAttribute.bind(renderer.backend);
                renderer.backend.destroyAttribute = function(attr) {
                    invalidateBundlesFor(attr);
                    if (typeof this.getBufferAttribute === "function") {
                        const ba = this.getBufferAttribute(attr);
                        if (ba && ba !== attr) invalidateBundlesFor(ba);
                    }
                    return origDestroyAttr(attr);
                };
                renderer.backend.__rrAttrDispHooked = true;
            }
            if (renderer.backend && renderer.backend.attributeUtils && !renderer.backend.attributeUtils.__rrAttrDispHooked
                && typeof renderer.backend.attributeUtils.destroyAttribute === "function") {
                const origDestroyAttrU = renderer.backend.attributeUtils.destroyAttribute.bind(renderer.backend.attributeUtils);
                renderer.backend.attributeUtils.destroyAttribute = function(attr) {
                    invalidateBundlesFor(attr);
                    const bkd = this.backend;
                    if (bkd && typeof bkd.getBufferAttribute === "function") {
                        const ba = bkd.getBufferAttribute(attr);
                        if (ba && ba !== attr) invalidateBundlesFor(ba);
                    }
                    return origDestroyAttrU(attr);
                };
                renderer.backend.attributeUtils.__rrAttrDispHooked = true;
            }
            if (renderer.backend && !renderer.backend.__rrTexDispHooked
                && typeof renderer.backend.destroyTexture === "function") {
                const origDestroyTex = renderer.backend.destroyTexture.bind(renderer.backend);
                renderer.backend.destroyTexture = function(tex, isDefault) {
                    const td = tex && this.get ? this.get(tex) : null;
                    const sharedAlive = !!(td && td.__rrSharedRec && td.__rrSharedRec.refs > 1);
                    if (!(tex && tex.__rrUnbundled) && !sharedAlive) {
                        invalidateBundlesFor(tex);
                    }
                    return origDestroyTex(tex, isDefault);
                };
                renderer.backend.__rrTexDispHooked = true;
            }
            // Universal WebGPU texture-upload fast paths (Playtest, Battle Rooms, & 3D Map Editor):
            // 1. Ref-counted GPUTexture deduplication across cloned static IMG textures (room walls/floors, terrain,
            //    neighbor maps sharing the same PNG) — uploads & mipmaps ONCE instead of 4-6x (saves 350+ ms & VRAM!)
            // 2. Substitute off-thread pre-decoded ImageBitmap in _copyImageToTexture (22-75 ms -> ~1-2 ms!)
            // 3. Single-call queue.writeTexture for multi-layer !flipY DataArrayTexture/Data3DTexture
            //    (eliminates N-iteration full-buffer WebIDL serialization that stalled MorphNode/LayeredParts 294-412 ms!)
            const tu = renderer.backend && renderer.backend.textureUtils;
            if (tu && !tu.__rrFastUpload) {
                tu.__rrFastUpload = true;
                const urlImgPool = new Map();
                const objImgPool = new WeakMap();
                tu._rrImgPool = urlImgPool;
                const getPoolEntry = (texture, options) => {
                    if (!texture || texture.isRenderTargetTexture || texture.isVideoTexture || texture.isCubeTexture
                        || texture.isDataArrayTexture || texture.isData3DTexture || texture.isCompressedTexture
                        || texture.isStorageTexture || texture.isExternalTexture
                        || texture.isDataTexture || (texture.mipmaps && texture.mipmaps.length > 0)) return null;
                    const img = options && options.image;
                    if (!img || img.tagName !== "IMG" || !img.complete) return null;
                    const w = options.width || img.naturalWidth || img.width || 0;
                    const h = options.height || img.naturalHeight || img.height || 0;
                    if (w <= 0 || h <= 0) return null;
                    const variant = (texture.flipY ? 1 : 0) + "|" + (texture.premultiplyAlpha ? 1 : 0)
                        + "|" + (texture.colorSpace || "") + "|" + (texture.internalFormat || options.format || "")
                        + "|" + (options.levels || 1) + "|" + w + "x" + h;
                    const src = typeof img.src === "string" ? img.src : "";
                    if (src && !src.startsWith("blob:") && !src.startsWith("data:")) {
                        return { map: urlImgPool, key: src + "|" + variant };
                    }
                    let sub = objImgPool.get(img);
                    if (!sub) { sub = new Map(); objImgPool.set(img, sub); }
                    return { map: sub, key: variant };
                };
                if (typeof tu.createTexture === "function") {
                    const origCreateTex = tu.createTexture.bind(tu);
                    tu.createTexture = function(texture, options) {
                        const tdPre = this.backend && this.backend.get ? this.backend.get(texture) : null;
                        if (tdPre && (tdPre.isDefaultTexture || tdPre.texture)) {
                            invalidateBundlesFor(texture);
                        }
                        const lookup = getPoolEntry(texture, options);
                        if (lookup) {
                            const existing = lookup.map.get(lookup.key);
                            const td = tdPre;
                            if (existing && existing.gpuTex && existing.refs > 0 && td && !td.initialized) {
                                if (td.isDefaultTexture) td.isDefaultTexture = false;
                                td.texture = existing.gpuTex;
                                td.format = existing.format;
                                td.textureDescriptorGPU = existing.desc;
                                td.initialized = true;
                                td.__rrSharedRec = existing;
                                existing.refs++;
                                return;
                            }
                            origCreateTex(texture, options);
                            if (td && td.initialized && td.texture && !td.externalTexture && !td.msaaTexture && !td.msaaTextures) {
                                const rec = {
                                    gpuTex: td.texture, format: td.format, desc: td.textureDescriptorGPU,
                                    refs: 1, uploaded: false, mipmapped: false, poolMap: lookup.map, key: lookup.key
                                };
                                td.__rrSharedRec = rec;
                                lookup.map.set(lookup.key, rec);
                            }
                            return;
                        }
                        return origCreateTex(texture, options);
                    };
                }
                if (typeof tu.generateMipmaps === "function") {
                    const origGenMips = tu.generateMipmaps.bind(tu);
                    tu.generateMipmaps = function(texture, encoder) {
                        const td = this.backend && this.backend.get ? this.backend.get(texture) : null;
                        const rec = td && td.__rrSharedRec;
                        if (rec && rec.gpuTex === td.texture) {
                            if (rec.mipmapped) return;
                            const r = origGenMips(texture, encoder);
                            rec.mipmapped = true;
                            return r;
                        }
                        return origGenMips(texture, encoder);
                    };
                }
                if (typeof tu.destroyTexture === "function") {
                    const origDestroyTexUtils = tu.destroyTexture.bind(tu);
                    tu.destroyTexture = function(texture, isDefault) {
                        const td = this.backend && this.backend.get ? this.backend.get(texture) : null;
                        const rec = td && td.__rrSharedRec;
                        if (rec) {
                            td.__rrSharedRec = null;
                            rec.refs--;
                            if (rec.refs > 0) {
                                td.externalTexture = true;
                                return origDestroyTexUtils(texture, isDefault);
                            }
                            if (rec.poolMap && rec.poolMap.get(rec.key) === rec) rec.poolMap.delete(rec.key);
                        }
                        if (!(texture && texture.__rrUnbundled)) {
                            invalidateBundlesFor(texture);
                        }
                        // A picture the engine draws and materials read (the mirrors'), made at another size: no material
                        // knows it by name, so every draw looks at its textures once more. One that kept the old picture
                        // had the whole frame refused: a window resized before a mirror went black (2027-01-01).
                        if (texture && texture.isRenderTargetTexture) WGPU._drawnTexGen = ((WGPU._drawnTexGen | 0) + 1) | 0;
                        return origDestroyTexUtils(texture, isDefault);
                    };
                }
                if (typeof tu._copyImageToTexture === "function") {
                    const origCopyImg = tu._copyImageToTexture.bind(tu);
                    tu._copyImageToTexture = function(image, textureGPU, textureDescriptorGPU, originDepth, flipY, premultiplyAlpha, mipLevel) {
                        const bmp = image && image.__rrBitmap;
                        if (bmp) {
                            try {
                                const r = origCopyImg(bmp, textureGPU, textureDescriptorGPU, originDepth, flipY, premultiplyAlpha, mipLevel);
                                image.__rrUploadedOnce = true;
                                image.__rrBitmapAt = performance.now();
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
                        const tdSh = this.backend && this.backend.get ? this.backend.get(texture) : null;
                        const recSh = tdSh && tdSh.__rrSharedRec;
                        if (recSh && recSh.gpuTex === tdSh.texture) {
                            if (recSh.uploaded) {
                                tdSh.version = texture.version;
                                return;
                            }
                            const rSh = origUpdTex(texture, options);
                            recSh.uploaded = true;
                            return rSh;
                        }
                        // On a device made after a loss: pixels let go of once sent are on their way again
                        // (LayeredParts.restored, LayeredPieces), with nothing to send until then; and a picture's first
                        // time here is the whole of it, whichever layers changed last.
                        if (renderer.__rrRecovered && texture && texture.isDataArrayTexture && tdSh) {
                            if (options && options.image && !options.image.data) { tdSh.version = texture.version; return; }
                            if (!tdSh.__rrWhole) { tdSh.__rrWhole = true; if (texture.clearLayerUpdates) texture.clearLayerUpdates(); }
                        }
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
                        // An array asked for again after it was let go of, with its pixels gone: it draws black and is told of
                        // once. Sent with nothing, the browser throws, and the game stops with an error.
                        if (texture && texture.isDataArrayTexture && !(options && options.image && options.image.data)) {
                            if (!WGPU._emptyArrays && typeof console !== "undefined") console.warn("RPG Reactor: a picture array was drawn after it was let go of.");
                            WGPU._emptyArrays = (WGPU._emptyArrays | 0) + 1;
                            return;
                        }
                        return origUpdTex(texture, options);
                    };
                }
            }
        },

        /** Offscreen WebGPU paint for 3D UI battler/model/face portraits (replaces _paintBattlerCanvas & WebGLRenderer fallback). */
        paintBattler(viewport, state) {
            if (!viewport || !viewport._renderer || !state || !state.scene || !state.camera) return false;
            if (this._deviceLost) { this._owedPaints.add(state); return false; }
            try {
                const renderer = viewport._renderer;
                const canvas = viewport._canvas;
                const prevW = canvas.width, prevH = canvas.height;
                const size = Math.max(16, state.size | 0);
                // Pack bright studio portrait lighting into WGPU.SceneNodes (and disable map fog/shadows/lvlCuts/cutaway)
                // so actorFaceBitmap & 3D battler portraits render crisply on the already-warm WebGPU device in ~1-2 ms
                // instead of spinning up a second WebGLRenderer (which blocked Psychronic battle start for 1,900 ms!).
                const sn = this.SceneNodes;
                if (sn && sn.init()) {
                    sn.ambient.value.set(0.88, 0.88, 0.88);
                    sn.keyDir.value.set(0.0, 0.35, 0.94).normalize();
                    sn.keyColor.value.set(0.55, 0.55, 0.55);
                    sn.keyIsSun.value = 0.0;
                    sn.sunShadowEnabled.value = 0.0;
                    sn.sunDynEnabled.value = 0.0;
                    sn.spotShadowCount.value = 0;
                    if (sn.spotShadowIdx && sn.spotShadowIdx.value) sn.spotShadowIdx.value.set(-1, -1, -1, -1);
                    sn.sunShade.value = 0.0;
                    sn.lightCount.value = 0;
                    sn.sunLightCount.value = 0;
                    sn.lightGridActive.value = 0.0;
                    sn.fogDensity.value = 0.0;
                    sn.fogLinear.value.w = 0.0;
                    sn.waterCount.value = 0;
                    sn.waterMaxLevel.value = -1e6;
                    sn.cutTop.value = 1e9;
                    sn._updateCutaway(null);
                    sn.lvlCount.value = 0;
                    sn.lvlCutY.value = 1e9;
                    sn.lvlCutMode.value = 0.0;
                    sn.lvlRock.value.set(1e9, -1e9);
                    sn.lvlOver.value.set(1e9, 0);
                    sn.roomClip.value = 0.0;
                    sn.envProbeActive.value = 0.0;
                    this.PlanarMirror.off();
                    sn.tone.value.set(0, 0, 0, 0);
                    sn.toneActive.value = 0.0;
                    sn.encodeSRGB.value = 1.0;
                    sn._lastSyncFrame = -1;
                }
                this._lastPrepFrame = -1;
                this.Materials.prepareScene(state.scene);
                const prevPort = this._inPortraitPass;
                this._inPortraitPass = true;
                try {
                    renderer.setSize(size, size, false);
                    renderer.setClearColor(0x000000, 0);
                    renderer.render(state.scene, state.camera);
                    const context = state.context || (state.bitmap && state.bitmap.context);
                    if (context) {
                        context.clearRect(0, 0, size, size);
                        context.drawImage(canvas, 0, 0, size, size);
                        if (state.bitmap && state.bitmap.baseTexture && state.bitmap.baseTexture.update) {
                            state.bitmap.baseTexture.update();
                        }
                    }
                } finally {
                    this._inPortraitPass = prevPort;
                    if (prevW > 0 && prevH > 0) renderer.setSize(prevW, prevH, false);
                }
                return true;
            } catch (error) {
                if (typeof console !== "undefined" && console.warn) console.warn("RPG Reactor WebGPU paintBattler error:", error);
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

    /**
     * A guest's world (a Battle Room's) as a picture in PIXI's stage, or behind it again (WebGPU.Stage). The pass sprite
     * the guest already shows takes a copy of the world's canvas after each render.
     */
    R.Viewport.prototype.setGuestInStage = function(on) {
        const sprite = this._guestSprite;
        if (!sprite || sprite.destroyed || !!this._guestInStage === !!on) return;
        this._guestInStage = !!on;
        if (on) {
            WGPU.setDirectComposite(this, false, R.GUEST_SLOT);
            const last = this._guestLast;
            if (last) this.renderGuest(last.scene, last.camera);
        } else {
            sprite.visible = false;
            WGPU.setDirectComposite(this, true, R.GUEST_SLOT);
        }
    };

    /** The world's canvas as it stands, copied for the guest's sprite: only right after a render, while the canvas still holds it. */
    R.Viewport.prototype._copyGuest = function() {
        const sprite = this._guestSprite, from = this._canvas;
        if (!sprite || sprite.destroyed || !from || !(from.width > 0)) return;
        let copy = this._guestCopy;
        if (!copy || copy.surface.width !== from.width || copy.surface.height !== from.height) {
            this._dropGuestCopy();
            const surface = document.createElement("canvas");
            surface.width = from.width;
            surface.height = from.height;
            copy = this._guestCopy = { surface, context: surface.getContext("2d"), texture: PIXI.Texture.from(surface, true) };
        }
        copy.context.clearRect(0, 0, from.width, from.height);
        copy.context.drawImage(from, 0, 0);
        const source = copy.texture.source || copy.texture.baseTexture;
        if (source && source.update) source.update();
        if (sprite.texture !== copy.texture) sprite.texture = copy.texture;
        sprite.width = Graphics.width;
        sprite.height = Graphics.height;
        sprite.visible = true;
    };

    R.Viewport.prototype._dropGuestCopy = function() {
        const copy = this._guestCopy, sprite = this._guestSprite;
        this._guestCopy = null;
        if (!copy) return;
        if (sprite && !sprite.destroyed && sprite.texture === copy.texture) sprite.texture = PIXI.Texture.EMPTY;
        copy.texture.destroy(true);
    };

    R.Viewport.prototype.attachToPage = function() {
        if (this._canvas) {
            this._canvas.style.display = "";
            this._detached = false;
            if (typeof Graphics !== "undefined" && Graphics._centerElement) {
                if (Graphics.width > 0 && Graphics.height > 0) {
                    this._canvas._rrLogicalWidth = Graphics.width;
                    this._canvas._rrLogicalHeight = Graphics.height;
                }
                R.centerCanvas(this._canvas);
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
        this._scale = Math.min(1, Math.max(0.25, R.renderScale || 1));
        this._generation = 1;
        this._useWebGPU(pre);
    };

    /** Draw with this renderer into this canvas (WebGPU.makeRenderer) from now on. */
    R.Viewport.prototype._useWebGPU = function(made) {
        this._canvas = made.canvas;
        this._renderer = made.renderer;
        this._width = 0;
        this._height = 0;
        this._renderer.setPixelRatio(1);
        this._renderer.setClearColor(0x000000, 0);
        WGPU.configureRenderer(this._renderer);
        this.resize();
    };

    R.WebGPU = WGPU;
    if (typeof Graphics !== "undefined" && Graphics._reactorBeforeRender) {
        Graphics._reactorBeforeRender.add(() => { if (R.isWebGPU && R.isWebGPU()) WGPU.Stage.beforeComposite(); });
    }
})(typeof globalThis !== "undefined" ? globalThis : this);
