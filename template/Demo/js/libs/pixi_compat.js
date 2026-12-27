//=============================================================================
// pixi_compat.js
//
// Re-exports PIXI v5/v6 APIs that were removed/changed in v7+, so legacy MZ
// plugins (e.g. UltraMode7) and the ES5-style corescript continue to work
// against newer PIXI versions.
//
// Load order: must run AFTER pixi(N).js and BEFORE any plugin or engine
// code that may rely on the legacy APIs.
//=============================================================================

(function() {
    if (typeof PIXI === "undefined") return;

    // Informational install banners boot silent so a playing game keeps a
    // clean console. Enable them when debugging the compat layer with any of:
    //   window.$reactorDebugLogs = true      (set before this file loads)
    //   localStorage.setItem("reactorDebugLogs", "1")
    //   ?debuglogs                           (in the page URL)
    // Warnings about actual failures are NOT gated.
    const compatLog = (function() {
        try {
            if (window.$reactorDebugLogs ||
                (window.localStorage && localStorage.getItem("reactorDebugLogs")) ||
                /[?&]debuglogs/.test(window.location.search)) {
                return console.log.bind(console);
            }
        } catch (e) { /* default silent */ }
        return function() {};
    })();
    window.$reactorCompatLog = compatLog;

    // MZ's Sprite_Clickable and legacy plugins use worldVisible to decide
    // whether a sprite accepts touch input. Pixi v8 removed that getter, so
    // visible menu/shop buttons otherwise silently reject every press.
    // Match the legacy contract: visibility of this object and its ancestors,
    // independent of alpha/renderable, and current even before the next render.
    if (PIXI.Container && !("worldVisible" in PIXI.Container.prototype)) {
        Object.defineProperty(PIXI.Container.prototype, "worldVisible", {
            configurable: true,
            get() {
                for (let object = this; object; object = object.parent) {
                    if (!object.visible) return false;
                }
                return true;
            }
        });
    }

    // Pixi v5 marked a destroyed display object `_destroyed`; v8 calls it `destroyed`. A plugin that skips
    // destroyed sprites by the old name (Sang Hendrix's 3D Light and Shadow debug view: `if (!s._frame ||
    // s._destroyed) continue;`) read undefined, went on, and threw on the destroyed sprite's null `scale`.
    // Reads say whether it is destroyed; a plugin's own `_destroyed = ...` is kept apart and never destroys it.
    if (PIXI.Container && !("_destroyed" in PIXI.Container.prototype)) {
        Object.defineProperty(PIXI.Container.prototype, "_destroyed", {
            configurable: true,
            get() { return !!this.destroyed || !!this.__rrOwnDestroyed; },
            set(value) { this.__rrOwnDestroyed = value; }
        });
    }

    // -------------------------------------------------------------------------
    // v8 ships a `name` getter/setter on Container.prototype that delegates to
    // `label` (and emits a deprecation warning). MZ corescript later does
    //     Sprite_Name.prototype.name = function() {...}
    // intending to install a method. But JS property assignment walks the
    // prototype chain looking for setters, finds Container.prototype's `name`
    // setter, and INVOKES IT -- writing the function into
    // `Sprite_Name.prototype.label` instead of creating an own data property
    // for `name`. The method is silently lost.
    //
    // At runtime, `instance.name` then hits Container.prototype's getter,
    // returns `this.label` (the string "Sprite" set by v8 Sprite's ctor), and
    // `this.name()` throws "this.name is not a function".
    //
    // Delete the descriptor so prototype assignments behave like v5/v6/v7
    // (plain data property creation, no setter interception). Must run BEFORE
    // any corescript that defines `.name` methods on Sprite descendants.
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // v5's `sprite.updateTransform()` forced a worldTransform recompute; v8
    // reuses the name for a property setter `updateTransform(opts)` that reads
    // `opts.x` and throws on no arguments. Plugins still use the v5 idiom to
    // project a sprite into screen space (VisuStella CoreEngine does it for
    // every battler animation target), and when the throw lands inside a
    // per-frame try/catch the symptom is silent: every Effekseer animation
    // invisible while its sounds and flashes keep playing.
    //
    // The wrap goes on PIXI.Sprite.prototype, deliberately not Container.
    // Nothing calls a sprite's updateTransform per frame on v8 (the hook is
    // gone), so only explicit legacy calls change. Container and Window
    // subclasses keep the throwing setter: plugin chains that wrap
    // updateTransform on windows and tilemaps (UltraMode7 among them) have
    // their post-super work skipped by that throw today, and Tilemap's
    // _prepareV8Frame relies on it staying non-fatal. Window itself no longer
    // needs the throw; its updateTransform branches on v8 and clips through
    // _updateFilterArea directly.
    //
    // The no-args body refreshes the local transform and returns. It does
    // not recompute worldTransform: on v8 that is a getter derived from
    // render-group state on every read, so the value is already current once
    // the frame has rendered, which is when these callers run.
    // -------------------------------------------------------------------------
    if (PIXI.TextureSource && PIXI.Sprite && PIXI.Sprite.prototype &&
        PIXI.Container && PIXI.Container.prototype &&
        typeof PIXI.Container.prototype.updateTransform === "function" &&
        !PIXI.Sprite.prototype.__reactorNoArgsUpdateTransform) {
        const v8UpdateTransform = PIXI.Container.prototype.updateTransform;
        PIXI.Sprite.prototype.updateTransform = function(opts) {
            if (opts && typeof opts === "object") {
                return v8UpdateTransform.call(this, opts);
            }
            if (typeof this.updateLocalTransform === "function") {
                this.updateLocalTransform();
            }
            return this;
        };
        PIXI.Sprite.prototype.__reactorNoArgsUpdateTransform = true;
    }

    // -------------------------------------------------------------------------
    // v5's TexturePool handed a full-screen filter a texture of exactly the
    // screen size, so its uv spanned 0..1 and hand-written MV/MZ shaders that
    // hardcode 0.5 as the screen centre (encounter irises, shatters, wipes)
    // landed in the middle. v8 up to 8.20 rounded every request up to a power
    // of two, and this file wrapped the pool to put the v5 rule back. Since
    // 8.21 the pool does it itself: the renderer registers its screen
    // (TexturePool.setScreenSize) and a request that fits the screen gets a
    // screen-sized texture. The wrap read pool fields 8.22 no longer has, so
    // it is gone; nothing replaces it.
    // -------------------------------------------------------------------------

    /**
     * Whether this class is a window layer, whose MZ render must not run here.
     *
     * A WindowLayer's `render` masks each window with raw GL stencil calls,
     * flushing a global batcher between them. v8 has no global batcher — each
     * render pipe defers its own — so those calls never interleave with the
     * draws they were meant to bracket, and the stencil state is left switched
     * on across everything drawn afterwards. Reactor's own WindowLayer returns
     * early on v8 for exactly this reason; a plugin that replaces the method
     * does not know to. v8 draws the windows itself, which is what makes
     * skipping it safe.
     */
    function isWindowLayerClass(klass) {
        if (!klass) return false;
        if (typeof WindowLayer !== "undefined" && klass === WindowLayer) return true;
        let walk = klass;
        while (walk) {
            if (walk.name === "WindowLayer") return true;
            walk = Object.getPrototypeOf(walk);
            if (walk === Function.prototype || walk === null) break;
        }
        return false;
    }

    if (PIXI.Container && PIXI.Container.prototype) {
        // MZ code and plugins assign plain data to properties that newer v8
        // Containers claim as accessors: `name`, and `origin` (Tilemap,
        // TilingSprite, Window, Weather, MOG_Weather_EX all store scroll
        // bookkeeping Points there). Routing those through v8's setters
        // hijacks the assignment — origin becomes a live transform input
        // (harmless unrotated, wrong the moment something rotates or
        // scales) and warns "Setting both a pivot and origin" per sprite.
        // Delete the accessors so assignments become plain instance
        // properties with MZ semantics; pixi's own transform keeps reading
        // its untouched internal default.
        for (const prop of ["name", "origin"]) {
            const desc = Object.getOwnPropertyDescriptor(
                PIXI.Container.prototype, prop
            );
            if (!desc || (!desc.get && !desc.set)) continue;
            try {
                delete PIXI.Container.prototype[prop];
            } catch (e) {
                // Non-configurable; try to neutralize instead.
                try {
                    Object.defineProperty(
                        PIXI.Container.prototype, prop,
                        { value: undefined, writable: true, configurable: true }
                    );
                } catch (e2) {}
            }
        }
    }

    // v8 still ships the v5 Graphics drawing API (beginFill, drawRect, ...)
    // as working shims, but each nags a deprecation warning. MZ plugins use
    // that API forever, so replace the shims with silent equivalents that do
    // exactly what PIXI's do, on the v8 context API.
    if (PIXI.Graphics && PIXI.Graphics.prototype && PIXI.Graphics.prototype.beginFill) {
        const proto = PIXI.Graphics.prototype;
        const defaults = PIXI.GraphicsContext && PIXI.GraphicsContext.defaultStrokeStyle;
        const call = (graphics, method, args) => {
            graphics.context[method](...args);
            return graphics;
        };
        // In PIXI 4 to 7 a line style made every later shape and path draw its own outline. In PIXI 8 a path is only
        // drawn when `fill()` or `stroke()` is called on the context, so a plugin that drew lines and never filled
        // (`lineStyle(...); moveTo(...); lineTo(...)`) drew nothing, and the one stroke there was, in `endFill`,
        // dropped a black colour or a zero alpha and stroked in the default white. The stroke is issued here as the
        // old API implied it: for a shape as it is added, for an open path as each piece of it is added (the one
        // stroke of that path, taken back and issued again with the piece on it, so its corners join), and for
        // what lies between `beginFill` and `endFill` after the fill. Width 0 is "no line", as in MV.
        const line = graphics => !!graphics._rrLine;
        const strokeShape = graphics => {
            graphics._rrOpen = null;
            if (line(graphics) && !graphics._rrFilling) graphics.context.stroke();
            return graphics;
        };
        /** Before a piece is added to an open path: the path stroked so far is the path again. */
        const reopen = graphics => {
            const context = graphics.context, open = graphics._rrOpen;
            graphics._rrOpen = null;
            if (!open || !line(graphics) || graphics._rrFilling) return;
            const instructions = context.instructions;
            if (!instructions || instructions[instructions.length - 1] !== open || !open.data || !open.data.path) return;
            instructions.pop();
            context._activePath = open.data.path;
        };
        /** After a piece is added: the open path as it now is, stroked once. */
        const strokeOpen = graphics => {
            if (!line(graphics) || graphics._rrFilling) return graphics;
            const context = graphics.context;
            context.stroke();
            const instructions = context.instructions, last = instructions && instructions[instructions.length - 1];
            graphics._rrOpen = last && last.action === 'stroke' ? last : null;
            return graphics;
        };
        const quiet = {
            beginFill(color, alpha) {
                const fillStyle = {};
                if (color !== undefined) fillStyle.color = color;
                if (alpha !== undefined) fillStyle.alpha = alpha;
                this.context.fillStyle = fillStyle;
                this._rrLegacy = true;
                this._rrFilling = true;
                this._rrOpen = null;
                return this;
            },
            endFill() {
                this._rrOpen = null;
                if (this._rrLegacy && !this._rrFilling) {
                    // Nothing was begun: shapes added with no fill and no line are not drawn, as before PIXI 8.
                    if (!line(this)) this.context.beginPath();
                    return this;
                }
                this._rrFilling = false;
                this.context.fill();
                const strokeStyle = this.context.strokeStyle;
                // A line style of the old API decides by itself; one set the new way is stroked unless it is the default.
                if (this._rrLine !== undefined ? line(this) : (!defaults || strokeStyle.width !== defaults.width
                    || strokeStyle.color !== defaults.color || strokeStyle.alpha !== defaults.alpha)) {
                    this.context.stroke();
                }
                return this;
            },
            lineStyle(width, color, alpha) {
                if (width && typeof width === 'object') ({ width, color, alpha } = width);
                this._rrLegacy = true;
                this._rrOpen = null;
                if (!(Number(width) > 0)) {
                    this._rrLine = null;
                    this.context.strokeStyle = {};
                    return this;
                }
                // Black is a colour and 0 an alpha: MV's defaults are black and opaque.
                this._rrLine = true;
                this.context.strokeStyle = { width: Number(width), color: color === undefined || color === null ? 0 : color, alpha: alpha === undefined || alpha === null ? 1 : Number(alpha) };
                return this;
            },
            drawRect(...args) { return strokeShape(call(this, 'rect', args)); },
            drawCircle(...args) { return strokeShape(call(this, 'circle', args)); },
            drawEllipse(...args) { return strokeShape(call(this, 'ellipse', args)); },
            drawPolygon(...args) { return strokeShape(call(this, 'poly', args)); },
            drawRoundedRect(...args) { return strokeShape(call(this, 'roundRect', args)); },
            drawStar(...args) { return strokeShape(call(this, 'star', args)); }
        };
        // The pieces of an open path, which PIXI 8 still has under their old names. Wrapped only to issue the stroke
        // a line style of the old API implies: a Graphics that never had one (all of the runtime's own) is untouched.
        for (const name of ['lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'closePath']) {
            const original = proto[name];
            if (typeof original !== 'function' || original.__rrLegacyLine) continue;
            const wrapped = function(...args) {
                if (!this._rrLine || this._rrFilling) return original.apply(this, args);
                reopen(this);
                original.apply(this, args);
                return strokeOpen(this);
            };
            wrapped.__rrLegacyLine = true;
            Object.defineProperty(proto, name, { value: wrapped, writable: true, configurable: true });
        }
        for (const name of ['moveTo', 'clear']) {
            const original = proto[name];
            if (typeof original !== 'function' || original.__rrLegacyLine) continue;
            const wrapped = function(...args) {
                // A new start is a new path; a cleared Graphics has no line and no fill, as before PIXI 8.
                this._rrOpen = null;
                if (name === 'clear' && this._rrLegacy) { this._rrLine = null; this._rrFilling = false; }
                return original.apply(this, args);
            };
            wrapped.__rrLegacyLine = true;
            Object.defineProperty(proto, name, { value: wrapped, writable: true, configurable: true });
        }
        const targets = {
            drawRect: 'rect', drawCircle: 'circle', drawEllipse: 'ellipse',
            drawPolygon: 'poly', drawRoundedRect: 'roundRect', drawStar: 'star'
        };
        for (const name of Object.keys(quiet)) {
            if (typeof proto[name] !== 'function') continue;
            if (targets[name] && typeof proto[targets[name]] !== 'function') continue;
            Object.defineProperty(proto, name, { value: quiet[name], writable: true, configurable: true });
        }
    }

    // -------------------------------------------------------------------------
    // v8 split PIXI.Renderer into PIXI.WebGLRenderer and PIXI.WebGPURenderer
    // and no longer exposes a generic Renderer class. Legacy plugins still
    // reference PIXI.Renderer (for instanceof checks, for registerPlugin, etc.)
    // so we alias it back. Prefer WebGLRenderer when available.
    // -------------------------------------------------------------------------
    if (!PIXI.Renderer) {
        PIXI.Renderer = PIXI.WebGLRenderer || class RendererCompatStub {};
    }

    // -------------------------------------------------------------------------
    // v8 dropped the renderer.batch / renderer.geometry / renderer.state /
    // renderer.shader / renderer.framebuffer / renderer.projection subsystems
    // (replaced by renderTarget/encoder/etc. - v8 still has its own .texture
    // system). Legacy MZ code uses them around custom draws -- e.g.,
    // Sprite_Animation.onBeforeRender does
    //   renderer.batch.flush(); renderer.geometry.reset();
    // and onAfterRender resets several others. Without these, accessing
    // `renderer.batch.flush()` throws and the surrounding _render (e.g.,
    // Effekseer drawing) silently aborts.
    //
    // We can't install these as prototype getters because v8's WebGLRenderer
    // registers its own systems by name at init (e.g., `texture`) and will
    // throw "name already in use" if the property already exists on the
    // prototype. Instead, expose a helper that installs the stubs on the
    // renderer INSTANCE after init. Call it from reactor_core.js after
    // `await app.init(...)`.
    //
    // batch.flush() bridges to v8's renderTarget.finishRenderPass() so pending
    // v8 batched draws are actually flushed before legacy GL calls (Effekseer,
    // UltraMode7, etc.) start manipulating state.
    // -------------------------------------------------------------------------
    window.installLegacyRendererStubs = function(renderer) {
        if (!renderer || renderer.__compatStubsInstalled) return;
        renderer.__compatStubsInstalled = true;
        const noop = function() {};
        const flushImpl = function() {
            try {
                if (renderer.renderTarget &&
                    typeof renderer.renderTarget.finishRenderPass === "function") {
                    renderer.renderTarget.finishRenderPass();
                }
            } catch (e) {}
        };
        // For each legacy subsystem name, the methods listed are what MZ-era
        // plugins (Sprite_Animation, UltraMode7, etc.) call on the renderer.
        // We AUGMENT v8's existing system (if any) by filling in only the
        // missing methods -- never overwrite real v8 systems wholesale, and
        // never overwrite methods v8 already provides.
        const augments = {
            batch: {
                flush: flushImpl,
                setObjectRenderer: noop,
                start: noop,
                stop: noop,
                copyBoundTextures: noop
            },
            geometry: {
                reset: noop,
                bind: noop,
                updateBuffers: noop,
                draw: noop
            },
            texture: {
                reset: noop,
                bind: noop,
                unbind: noop
            },
            state: {
                reset: noop,
                set: noop,
                setBlendMode: noop
            },
            shader: {
                reset: noop,
                bind: noop
            },
            framebuffer: {
                reset: noop,
                bind: noop,
                // MZ's own WindowLayer asks the framebuffer for a stencil
                // buffer, and so does any plugin that reimplements it. v8 has
                // no framebuffer system and needs none: it allocates a stencil
                // buffer for its own masking.
                forceStencil: noop,
                blit: noop
            },
            projection: {
                projectionMatrix: (PIXI.Matrix ? new PIXI.Matrix() : {
                    a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0,
                    copyTo: function(m) { return m; }
                })
            }
        };
        for (const [name, methods] of Object.entries(augments)) {
            let sub = renderer[name];
            if (sub === undefined || sub === null) {
                // v8 didn't register one; create a plain stub holder.
                try { renderer[name] = sub = {}; } catch (e) { continue; }
            }
            for (const [methodName, fn] of Object.entries(methods)) {
                if (sub[methodName] === undefined) {
                    try { sub[methodName] = fn; } catch (e) {}
                }
            }
        }
        // v5/6/7 renderers exposed the canvas as renderer.view (.view.width,
        // .view.height). v8 dropped renderer.view in favor of renderer.canvas.
        // Legacy MZ code (Sprite_Animation.setViewport / resetViewport) still
        // reads renderer.view.width/height. Provide an alias so those calls
        // work without modifying every site.
        if (renderer.view === undefined && renderer.canvas) {
            try {
                Object.defineProperty(renderer, "view", {
                    configurable: true,
                    get: function() { return renderer.canvas; }
                });
            } catch (e) {}
        }
        // Some legacy video/menu plugins call Texture.update() before the
        // underlying video/canvas has valid dimensions. Pixi8 then tries to
        // upload a 0x0/NaN/oversized TextureSource and poisons the current
        // framebuffer, causing repeated GL_INVALID_FRAMEBUFFER_OPERATION spam.
        if (renderer.texture && renderer.texture.onSourceUpdate &&
            !renderer.texture.onSourceUpdate.__compatDimensionGuard) {
            const originalOnSourceUpdate = renderer.texture.onSourceUpdate;
            renderer.texture.onSourceUpdate = function(source) {
                /*
                 * A source with nothing to upload is not uploaded.
                 *
                 * MZ frees a Bitmap's canvas once it has an image to draw from,
                 * and a plugin calling `update()` afterwards asks v8 to send
                 * pixels it no longer holds: texSubImage2D is handed no canvas,
                 * WebGL raises INVALID_VALUE, and it repeats every frame. A
                 * canvas MZ has finished with is detached and measures zero,
                 * which WebGL rejects the same way. The guard below would
                 * otherwise *cause* the upload by resizing, which emits.
                 */
                if (source && source.uploadMethodId === "image") {
                    const res = source.resource;
                    const bare = !res
                        || (!res.width && !res.height && !res.videoWidth && !res.naturalWidth);
                    if (bare) return;
                }
                if (source) {
                    const gl = renderer.gl || (renderer.context && renderer.context.gl);
                    // A lost context answers every query with null, and a null
                    // limit made every canvas look oversized: the guard shrank
                    // it to 1x1 and wiped it. Nothing uploads until the context
                    // is back, and PIXI uploads every source again then.
                    if (gl && typeof gl.isContextLost === "function" && gl.isContextLost()) return;
                    const max = (gl && gl.getParameter && gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 16384;
                    const pw = Number(source.pixelWidth);
                    const ph = Number(source.pixelHeight);
                    const invalid = !isFinite(pw) || !isFinite(ph) || pw < 1 || ph < 1 || pw > max || ph > max;
                    if (invalid) {
                        const safeW = Math.max(1, Math.min(max, isFinite(pw) ? pw : 1));
                        const safeH = Math.max(1, Math.min(max, isFinite(ph) ? ph : 1));
                        try {
                            if (typeof source.resize === "function") {
                                source.resize(safeW, safeH, source._resolution || source.resolution || 1);
                            } else {
                                source.pixelWidth = safeW;
                                source.pixelHeight = safeH;
                                source.width = safeW;
                                source.height = safeH;
                            }
                        } catch (e) {
                            try {
                                source.pixelWidth = 1;
                                source.pixelHeight = 1;
                                source.width = 1;
                                source.height = 1;
                            } catch (e2) {}
                        }
                    }
                }
                return originalOnSourceUpdate.apply(this, arguments);
            };
            renderer.texture.onSourceUpdate.__compatDimensionGuard = true;
        }
    };

    // -------------------------------------------------------------------------
    // v7 removed PIXI.Renderer.registerPlugin; v6/v7 replacement is
    // PIXI.extensions.add({ name, ref, type: ExtensionType.RendererPlugin }).
    // v8 removed the renderer-plugin system entirely. Install a registerPlugin
    // method on PIXI.Renderer that bridges to extensions.add on v6/v7, or
    // no-ops on v8 (so legacy plugins like UltraMode7 don't crash on the call
    // itself -- they just won't actually render until Phase 6).
    // -------------------------------------------------------------------------
    if (PIXI.Renderer && !PIXI.Renderer.registerPlugin) {
        if (
            PIXI.extensions &&
            PIXI.ExtensionType &&
            PIXI.ExtensionType.RendererPlugin
        ) {
            PIXI.Renderer.registerPlugin = function(name, ref) {
                PIXI.extensions.add({
                    name: name,
                    ref: ref,
                    type: PIXI.ExtensionType.RendererPlugin
                });
            };
        } else {
            // v8: render-plugin system removed. No-op so the call site doesn't
            // throw. The plugin's custom rendering won't run; Phase 6 will add
            // a v8-native ObjectRenderer emulation if/when needed.
            PIXI.Renderer.registerPlugin = function() { /* v8 no-op */ };
        }
    }

    // -------------------------------------------------------------------------
    // v7 promoted filter classes from PIXI.filters.X to top-level PIXI.X and
    // installed deprecation getters on PIXI.filters.X. The getters return the
    // correct class but log a warning on every access -- including from
    // third-party MZ plugins we don't control.
    //
    // For each known filter:
    //   1. If PIXI.X (modern) doesn't exist, copy from PIXI.filters.X (v5/v6).
    //   2. If both exist, replace the deprecation getter on PIXI.filters.X
    //      with a plain value descriptor. Subsequent accesses then return the
    //      class directly with no warning fired.
    // -------------------------------------------------------------------------
    const filterNames = [
        "AlphaFilter", "BlurFilter", "BlurFilterPass",
        "ColorMatrixFilter", "DisplacementFilter",
        "FXAAFilter", "NoiseFilter"
    ];
    if (!PIXI.filters) PIXI.filters = {};
    for (const name of filterNames) {
        if (!PIXI[name]) {
            // v5/v6 path: only filters namespace has it; copy to top-level.
            if (PIXI.filters[name]) PIXI[name] = PIXI.filters[name];
            continue;
        }
        // v7+ path: replace the deprecation getter with a plain value. v8 may
        // have no PIXI.filters namespace at all; create it so MV plugins using
        // `PIXI.filters.BlurFilter` (Irina_PerformanceUpgrade) still work.
        try {
            Object.defineProperty(PIXI.filters, name, {
                value: PIXI[name],
                writable: true,
                configurable: true,
                enumerable: true
            });
        } catch (e) {
            // Non-configurable descriptor; cannot silence. Very rare.
        }
    }

    // -------------------------------------------------------------------------
    // v8's BlurFilter still accepts the v5-style positional signature
    // (strength, quality, resolution, kernelSize) but routes it through a
    // legacy branch that prints a deprecation warning on every construction.
    // Convert positional arguments to the options object before the v8
    // constructor sees them, so plugins constructing filters positionally
    // stay warning-free. The `.blur` accessor is likewise a deprecation
    // wrapper around `.strength` in v8; plugins (VisuMZ_2_PictureEffects)
    // set it every frame, so replace it with a silent passthrough.
    // -------------------------------------------------------------------------
    if (PIXI.TextureSource && typeof PIXI.BlurFilter === "function") {
        try {
            const V8BlurFilter = PIXI.BlurFilter;
            class BlurFilterCompat extends V8BlurFilter {
                constructor(...args) {
                    if (typeof args[0] === "number") {
                        const options = { strength: args[0] };
                        if (args[1] !== undefined) options.quality = args[1];
                        if (args[2] !== undefined) options.resolution = args[2];
                        if (args[3] !== undefined) options.kernelSize = args[3];
                        super(options);
                    } else {
                        super(...args);
                    }
                }
            }
            Object.defineProperty(V8BlurFilter.prototype, "blur", {
                get() { return this.strength; },
                set(value) { this.strength = value; },
                configurable: true
            });
            PIXI.BlurFilter = BlurFilterCompat;
            PIXI.filters.BlurFilter = BlurFilterCompat;
        } catch (e) {
            console.warn("pixi_compat: BlurFilter legacy-args shim failed", e);
        }
    }

    // -------------------------------------------------------------------------
    // v6+ converted PIXI base classes (Container, Sprite, TilingSprite, Filter,
    // Point, Rectangle, ObjectRenderer, ...) from ES5 functions to ES6 classes.
    // ES6 classes cannot be invoked without `new`, which breaks the legacy
    // ES5-style super call `PIXI.X.call(this, ...)`.
    //
    // PIXISuper bridges both styles: it tries the ES5 invocation first, and on
    // the ES6 "Class constructor cannot be invoked without 'new'" TypeError
    // it falls back to Reflect.construct + property copy, preserving the
    // existing prototype chain set up via Object.create(PIXI.X.prototype).
    // -------------------------------------------------------------------------
    window.PIXISuper = function(PixiClass, instance, args) {
        if (typeof PixiClass !== "function") return;
        // v8 auto-upgrade path: if this instance has already been constructed
        // as a real v8 PIXI instance (via MZGlobalUpgrade's Reflect.construct
        // wrap), v8's super already ran. Skip to avoid overwriting state.
        args = args || [];
        if (instance && instance.__pixiInitialized) {
            // MZGlobalUpgrade built the v8 instance before the legacy
            // initialize ran, so the super call's arguments never reached the
            // constructor: a plugin's `PIXI.Sprite.call(this, texture)` left
            // the sprite on the empty texture (KhasUltraLighting's light-map
            // sprite drew a 1x1 white). Apply what the constructor would have.
            try {
                const first = args[0];
                if (PIXI.Sprite && instance instanceof PIXI.Sprite && first && (first.source || first.baseTexture)) {
                    instance.texture = first;
                    if (PIXI.TilingSprite && instance instanceof PIXI.TilingSprite) {
                        if (typeof args[1] === "number") instance.width = args[1];
                        if (typeof args[2] === "number") instance.height = args[2];
                    }
                } else if (PIXI.Text && instance instanceof PIXI.Text && (typeof first === "string" || typeof first === "number")) {
                    instance.text = String(first);
                    if (args[1]) instance.style = rrLegacyTextStyle(args[1], true);
                } else if (PIXI.Text && instance instanceof PIXI.Text && first && typeof first === "object" && first.__rrLegacyText) {
                    // The callable wrapper already turned (text, style) into options.
                    instance.text = first.text;
                    if (first.style) instance.style = first.style;
                }
            } catch (e) { /* the legacy initialize usually sets these itself */ }
            return instance;
        }
        // Whether a class can be applied is a property of the class, not the
        // call: learn it once. Discovering it by throwing on every
        // `new Point()` and `new Rectangle()` cost half a second of every
        // eight walking (exception, message regex, and the copy below, per
        // construction, hundreds of times a frame).
        if (!PixiClass.__rrEs6Class) {
            try {
                return PixiClass.apply(instance, args);
            } catch (e) {
                if (!(e instanceof TypeError) || !/class constructor/i.test(e.message)) throw e;
                PixiClass.__rrEs6Class = true;
            }
        }
        {
            {
                const tmp = Reflect.construct(PixiClass, args);
                for (const key of Reflect.ownKeys(tmp)) {
                    Object.defineProperty(
                        instance,
                        key,
                        Object.getOwnPropertyDescriptor(tmp, key)
                    );
                }
                // v8: many internal sub-objects (ObservablePoints, transforms,
                // bounds, etc.) hold back-references to their owner container.
                // After copying state from tmp, those refs still point at tmp,
                // breaking v8's dirty tracking and rendering.
                //
                // Recursively walk copied state and replace any `tmp` reference
                // with `instance`. Limited depth to avoid runaway recursion.
                const visited = new WeakSet();
                const MAX_DEPTH = 4;
                const replaceRefs = (obj, depth) => {
                    if (!obj || typeof obj !== "object" || visited.has(obj)) return;
                    if (depth > MAX_DEPTH) return;
                    visited.add(obj);
                    for (const k of Reflect.ownKeys(obj)) {
                        try {
                            const v = obj[k];
                            if (v === tmp) {
                                obj[k] = instance;
                            } else if (v && typeof v === "object") {
                                replaceRefs(v, depth + 1);
                            }
                        } catch (err) { /* skip non-readable */ }
                    }
                };
                replaceRefs(instance, 0);
                // v8 also wires change observers as object literals whose
                // arrow functions captured `this` = tmp (Sprite/Text/
                // NineSlice `_anchor`, TilingSprite `_anchor` and
                // `_tileTransform`). The walk above cannot see a closure, so
                // those observers kept re-flagging tmp: a plugin's
                // TilingSprite subclass (GALV_LayerGraphics) drew its first
                // tilePosition forever while its origin scrolled.
                const rebind = (holder, field) => {
                    const observer = holder && holder[field];
                    if (observer && observer !== instance && observer.constructor === Object &&
                            typeof observer._onUpdate === "function") {
                        holder[field] = { _onUpdate: () => instance.onViewUpdate() };
                    }
                };
                rebind(instance._anchor, "_observer");
                rebind(instance._tileTransform, "observer");
                return instance;
            }
        }
    };

    // -------------------------------------------------------------------------
    // PIXISuper only helps code that calls it. A plugin's own class written
    // the MV way -- `function X() { this.initialize.apply(this, arguments); }`,
    // `X.prototype = Object.create(PIXI.Container.prototype)` and then
    // `PIXI.Container.call(this)` in initialize -- calls the ES6 class
    // directly and dies with "Class constructor Container cannot be invoked
    // without 'new'". MZGlobalUpgrade cannot reach it either when the class
    // lives inside the plugin's closure (BraverPost's PostmoogleSprite).
    //
    // So the exported base classes become callable: `new PIXI.X()` and
    // `class Y extends PIXI.X` construct the real class as before, while a
    // plain call routes through PIXISuper onto `this`. The wrapper shares
    // the real prototype, so Object.create(PIXI.X.prototype) and instanceof
    // are unchanged.
    // -------------------------------------------------------------------------
    (function makePixiBaseClassesCallable() {
        const names = [
            "Container", "Sprite", "Graphics", "Text", "TilingSprite", "Mesh",
            "ParticleContainer", "AnimatedSprite", "BitmapText", "NineSliceSprite",
            "NineSlicePlane", "MeshRope", "SimpleRope", "MeshPlane", "SimplePlane"
        ];
        for (const name of names) {
            const Real = PIXI[name];
            if (typeof Real !== "function" || Real.__rrCallable || Real.__rrReal) continue;
            let isClass = false;
            try { isClass = /^class[\s{]/.test(Function.prototype.toString.call(Real)); } catch (e) { isClass = false; }
            if (!isClass) continue;
            const legacyText = name === "Text" || name === "HTMLText";
            const Wrapper = function() {
                let args = Array.prototype.slice.call(arguments);
                if (legacyText) args = rrLegacyTextArgs(args);
                if (new.target) {
                    return Reflect.construct(Real, args, new.target === Wrapper ? Real : new.target);
                }
                return window.PIXISuper(Real, this, args);
            };
            Wrapper.prototype = Real.prototype;
            try { Object.setPrototypeOf(Wrapper, Real); } catch (e) { /* statics stay on Real */ }
            try { Object.defineProperty(Wrapper, "name", { value: name, configurable: true }); } catch (e) { /* cosmetic */ }
            Wrapper.__rrCallable = true;
            Wrapper.__rrReal = Real;
            try {
                PIXI[name] = Wrapper;
            } catch (e) {
                compatLog("pixi_compat: could not make PIXI." + name + " callable: " + e.message);
            }
        }
    })();

    // -------------------------------------------------------------------------
    // v8 replaced numeric constant enums (SCALE_MODES, WRAP_MODES, DRAW_MODES)
    // with string-valued ones. v8 also dropped BLEND_MODES, TYPES, and the
    // PIXI.utils namespace entirely. We provide back-compat objects only when
    // the running PIXI doesn't already define them (so v5-v7 are untouched).
    //
    // The shimmed constant values use the v8 strings ('linear', 'nearest', etc.)
    // because v8's APIs accept those strings directly. v7-style code that does
    //   baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST
    // then resolves to 'nearest' on v8 (correct) and stays numeric on v5-v7
    // (also correct, because we don't overwrite anything there).
    // -------------------------------------------------------------------------
    // On v8 these ship as Proxies that emit a deprecation warning on every
    // read (and the message text is itself buggy -- v8's SCALE_MODES proxy
    // says "DRAW_MODES.X is deprecated" instead of "SCALE_MODES.X").
    // Replace with plain objects holding the SAME string values. This is not
    // just suppression: when PIXI eventually removes these legacy proxies
    // (v9+), our shim continues providing the constants so corescript and
    // 3rd-party plugins keep working without code changes.
    // On v5/v6 these are numeric enums; we leave them alone since the
    // corescript on those versions still expects numbers.
    const _isV8Pixi = !!PIXI.TextureSource;
    if (_isV8Pixi || !PIXI.SCALE_MODES) {
        PIXI.SCALE_MODES = { NEAREST: "nearest", LINEAR: "linear" };
    }
    if (_isV8Pixi || !PIXI.WRAP_MODES) {
        PIXI.WRAP_MODES = {
            CLAMP: "clamp-to-edge",
            REPEAT: "repeat",
            MIRRORED_REPEAT: "mirror-repeat"
        };
    }
    // v5 had numeric enum (OFF: 0, POW2: 1, ON: 2, ON_MANUAL: 3); v8 collapses
    // to a single boolean `autoGenerateMipmaps` on TextureSource. Map OFF -> false
    // and the rest -> true; the baseTexture proxy translates assignments below.
    if (!PIXI.MIPMAP_MODES) {
        PIXI.MIPMAP_MODES = {
            OFF: false,
            POW2: true,
            ON: true,
            ON_MANUAL: true
        };
    }
    // A legacy plugin may hand a base texture v5's numbers (SCALE_MODES 0/1,
    // MIPMAP_MODES 0-3, WRAP_MODES as GL enums) where v8 wants strings and a
    // boolean. Unknown values pass through for v8 to judge.
    function rrScaleMode(value) {
        if (value === 0) return "nearest";
        if (value === 1) return "linear";
        return value;
    }
    function rrMipmap(value) {
        return typeof value === "number" ? value > 0 : !!value;
    }
    function rrWrapMode(value) {
        if (value === 33071) return "clamp-to-edge";
        if (value === 10497) return "repeat";
        if (value === 33648) return "mirror-repeat";
        return value;
    }
    // v5's BaseTexture.setStyle(scaleMode, mipmap): plugins call it to switch a
    // picture to hard pixels (Hendrix HUD Designer, on every loaded picture).
    // v8 has no such method; it changes the source's style the same way.
    function rrSetSourceStyle(source, scaleMode, mipmap) {
        if (!source || source.destroyed) return;
        if (scaleMode !== undefined && scaleMode !== null) {
            try { source.scaleMode = rrScaleMode(scaleMode); } catch (e) {}
        }
        if (mipmap !== undefined && mipmap !== null && "autoGenerateMipmaps" in source) {
            source.autoGenerateMipmaps = rrMipmap(mipmap);
        }
    }
    // v5 text styles had the outline width apart from its colour:
    // { stroke: "#000", strokeThickness: 4 }, with no outline at all when the
    // thickness was left out (its default was 0) and black when the colour was.
    // v8 takes { stroke: { color, width } }, warns on strokeThickness, throws
    // when strokeThickness comes without a stroke colour, and draws a colour
    // given alone one pixel wide. `positional` is set for the v5 constructor
    // form new Text(text, style), where a bare colour can only be v5's.
    function rrLegacyTextStyle(style, positional) {
        if (!style || typeof style !== "object") return style;
        if (PIXI.TextStyle && style instanceof PIXI.TextStyle) return style;
        const hasThickness = style.strokeThickness !== undefined && style.strokeThickness !== null;
        const stroke = style.stroke;
        const colorLike = typeof stroke === "string" || typeof stroke === "number";
        if (!hasThickness && !(positional && colorLike)) return style;
        const out = Object.assign({}, style);
        delete out.strokeThickness;
        const width = hasThickness ? (Number(style.strokeThickness) || 0) : 0;
        if (stroke === undefined || stroke === null) {
            out.stroke = { color: "black", width: width };
        } else if (colorLike) {
            out.stroke = { color: stroke, width: width };
        } else if ((PIXI.FillGradient && stroke instanceof PIXI.FillGradient) ||
                   (PIXI.FillPattern && stroke instanceof PIXI.FillPattern)) {
            out.stroke = { fill: stroke, width: width };
        } else if (typeof stroke === "object") {
            out.stroke = Object.assign({}, stroke, { width: width });
        }
        return out;
    }
    // new Text(text, style) and new Text(5): v8 still takes the first (with a
    // warning) but reads a number as an options object and shows nothing.
    function rrLegacyTextArgs(args) {
        const first = args[0];
        if (typeof first !== "string" && typeof first !== "number") return args;
        const options = { text: String(first) };
        if (args[1]) options.style = rrLegacyTextStyle(args[1], true);
        Object.defineProperty(options, "__rrLegacyText", { value: true });
        return [options];
    }
    if (_isV8Pixi && PIXI.Text && PIXI.Text.prototype) {
        // `text.style = { ..., strokeThickness }` after construction, and the
        // options form new Text({ text, style }) with a v5 style, go through
        // the same setter.
        let proto = PIXI.Text.prototype, desc = null;
        while (proto && !(desc = Object.getOwnPropertyDescriptor(proto, "style"))) proto = Object.getPrototypeOf(proto);
        if (desc && desc.set && desc.configurable && !desc.set.__rrLegacyStyle) {
            const setStyle = desc.set;
            const set = function(value) { setStyle.call(this, rrLegacyTextStyle(value, false)); };
            set.__rrLegacyStyle = true;
            Object.defineProperty(proto, "style", { get: desc.get, set: set, configurable: true, enumerable: desc.enumerable });
        }
    }
    if (_isV8Pixi && PIXI.TextStyle && PIXI.TextStyle.prototype &&
        !("strokeThickness" in PIXI.TextStyle.prototype)) {
        // `text.style.strokeThickness = 4` on a v8 style was a dead write.
        Object.defineProperty(PIXI.TextStyle.prototype, "strokeThickness", {
            configurable: true,
            get: function() { return this._stroke ? (this._stroke.width || 0) : 0; },
            set: function(value) {
                const width = Number(value) || 0;
                const current = this._originalStroke;
                if (current === undefined || current === null) {
                    this.stroke = { color: "black", width: width };
                } else if (typeof current === "string" || typeof current === "number") {
                    this.stroke = { color: current, width: width };
                } else if ((PIXI.FillGradient && current instanceof PIXI.FillGradient) ||
                           (PIXI.FillPattern && current instanceof PIXI.FillPattern)) {
                    this.stroke = { fill: current, width: width };
                } else if (typeof current === "object") {
                    this.stroke = Object.assign({}, current, { width: width });
                }
            }
        });
    }
    if (_isV8Pixi && PIXI.TextureSource && PIXI.TextureSource.prototype &&
        typeof PIXI.TextureSource.prototype.setStyle !== "function") {
        PIXI.TextureSource.prototype.setStyle = function(scaleMode, mipmap) {
            rrSetSourceStyle(this, scaleMode, mipmap);
            return this;
        };
    }
    if (_isV8Pixi || !PIXI.DRAW_MODES) {
        PIXI.DRAW_MODES = {
            POINTS: "point-list",
            LINES: "line-list",
            LINE_STRIP: "line-strip",
            TRIANGLES: "triangle-list",
            TRIANGLE_STRIP: "triangle-strip"
        };
    }
    if (!PIXI.BLEND_MODES) {
        PIXI.BLEND_MODES = {
            NORMAL: "normal",
            ADD: "add",
            MULTIPLY: "multiply",
            SCREEN: "screen",
            OVERLAY: "overlay",
            DARKEN: "darken",
            LIGHTEN: "lighten",
            COLOR_DODGE: "color-dodge",
            COLOR_BURN: "color-burn",
            HARD_LIGHT: "hard-light",
            SOFT_LIGHT: "soft-light",
            DIFFERENCE: "difference",
            EXCLUSION: "exclusion",
            HUE: "hue",
            SATURATION: "saturation",
            COLOR: "color",
            LUMINOSITY: "luminosity",
            NONE: "none",
            NORMAL_NPM: "normal-npm",
            ADD_NPM: "add-npm",
            SCREEN_NPM: "screen-npm",
            ERASE: "erase",
            SUBTRACT: "subtract"
        };
    }
    if (_isV8Pixi && PIXI.BLEND_MODES.SRC_IN === undefined) PIXI.BLEND_MODES.SRC_IN = "source-in";
    if (!PIXI.TYPES) {
        // WebGL numeric constants (kept numeric — v8 internals don't expose
        // these but legacy code that uses them with raw gl calls still needs
        // the numeric values).
        PIXI.TYPES = {
            BYTE: 5120,
            UNSIGNED_BYTE: 5121,
            SHORT: 5122,
            UNSIGNED_SHORT: 5123,
            INT: 5124,
            UNSIGNED_INT: 5125,
            FLOAT: 5126,
            HALF_FLOAT: 5131
        };
    }

    // -------------------------------------------------------------------------
    // v8 removed PIXI.settings; its knobs moved onto per-class static defaults.
    // Plugins (and bundled pixi-filters builds inside e.g. Hendrix_* plugins)
    // read PIXI.settings.FILTER_RESOLUTION at load time and write
    // PIXI.settings.SCALE_MODE, so a missing namespace is a startup crash.
    // Bridge the settings that have v8 equivalents with live accessors:
    //   FILTER_RESOLUTION <-> Filter.defaultOptions.resolution
    //   RESOLUTION        <-> AbstractRenderer.defaultOptions.resolution
    //   SCALE_MODE        <-> TextureSource.defaultOptions.scaleMode
    //   WRAP_MODE         <-> TextureSource.defaultOptions.addressMode
    //   MIPMAP_TEXTURES   <-> TextureSource.defaultOptions.autoGenerateMipmaps
    //   TARGET_FPMS       <-> Ticker.targetFPMS
    // SCALE_MODE/WRAP_MODE writes accept both v8 strings (via our shimmed
    // enums) and legacy v5 numerics. The object stays extensible so writes to
    // settings we don't bridge (SPRITE_MAX_TEXTURES, PREFER_ENV, ...) are
    // stored instead of throwing. Only installed when missing, so v5-v7 keep
    // the real namespace.
    // -------------------------------------------------------------------------
    if (!PIXI.settings) {
        const legacyScaleModes = { 0: "nearest", 1: "linear" };
        const legacyWrapModes = { 33071: "clamp-to-edge", 10497: "repeat", 33648: "mirror-repeat" };
        const settings = {};
        const bridge = (name, get, set) => {
            Object.defineProperty(settings, name, {
                get, set, configurable: true, enumerable: true
            });
        };
        bridge("FILTER_RESOLUTION",
            () => (PIXI.Filter && PIXI.Filter.defaultOptions ? PIXI.Filter.defaultOptions.resolution : 1),
            (value) => { if (PIXI.Filter && PIXI.Filter.defaultOptions) PIXI.Filter.defaultOptions.resolution = value; });
        bridge("RESOLUTION",
            () => (PIXI.AbstractRenderer && PIXI.AbstractRenderer.defaultOptions
                ? PIXI.AbstractRenderer.defaultOptions.resolution : 1),
            (value) => {
                if (PIXI.AbstractRenderer && PIXI.AbstractRenderer.defaultOptions) {
                    PIXI.AbstractRenderer.defaultOptions.resolution = value;
                }
            });
        // scaleMode/addressMode are not in TextureSource.defaultOptions until
        // written; until then the effective default lives on TextureStyle.
        bridge("SCALE_MODE",
            () => (PIXI.TextureSource && PIXI.TextureSource.defaultOptions.scaleMode)
                || (PIXI.TextureStyle && PIXI.TextureStyle.defaultOptions.scaleMode)
                || "linear",
            (value) => {
                if (PIXI.TextureSource) {
                    PIXI.TextureSource.defaultOptions.scaleMode = legacyScaleModes[value] || value;
                }
            });
        bridge("WRAP_MODE",
            () => (PIXI.TextureSource && PIXI.TextureSource.defaultOptions.addressMode)
                || (PIXI.TextureStyle && PIXI.TextureStyle.defaultOptions.addressMode)
                || "clamp-to-edge",
            (value) => {
                if (PIXI.TextureSource) {
                    PIXI.TextureSource.defaultOptions.addressMode = legacyWrapModes[value] || value;
                }
            });
        bridge("MIPMAP_TEXTURES",
            () => (PIXI.TextureSource ? PIXI.TextureSource.defaultOptions.autoGenerateMipmaps : false),
            (value) => {
                if (PIXI.TextureSource) {
                    PIXI.TextureSource.defaultOptions.autoGenerateMipmaps = !!value;
                }
            });
        bridge("TARGET_FPMS",
            () => (PIXI.Ticker ? PIXI.Ticker.targetFPMS : 0.06),
            (value) => { if (PIXI.Ticker) PIXI.Ticker.targetFPMS = value; });
        // RENDER_OPTIONS reads/writes flow through to the renderer defaults so
        // plugin tweaks (antialias, backgroundAlpha, ...) still take effect.
        bridge("RENDER_OPTIONS",
            () => (PIXI.AbstractRenderer ? PIXI.AbstractRenderer.defaultOptions : {}),
            () => {});
        PIXI.settings = settings;
        compatLog("pixi_compat: installed PIXI.settings bridge (v8 removed the namespace; " +
            "maps FILTER_RESOLUTION/RESOLUTION/SCALE_MODE/WRAP_MODE/MIPMAP_TEXTURES/TARGET_FPMS to per-class defaults)");
    }

    // -------------------------------------------------------------------------
    // v8 removed the PIXI.utils namespace entirely. The corescript needs at
    // least createIndicesForQuads (Tilemap.Layer index buffer). Add a stub
    // namespace and reimplement the function; only attach when missing so v5-v7
    // keep their original implementations.
    // -------------------------------------------------------------------------
    if (!PIXI.utils) PIXI.utils = {};
    if (!PIXI.utils.createIndicesForQuads) {
        PIXI.utils.createIndicesForQuads = function(size) {
            const totalIndices = size * 6;
            const totalVertices = size * 4;
            const ArrType = totalVertices > 0xffff ? Uint32Array : Uint16Array;
            const indices = new ArrType(totalIndices);
            for (let i = 0, j = 0; i < totalIndices; i += 6, j += 4) {
                indices[i + 0] = j + 0;
                indices[i + 1] = j + 1;
                indices[i + 2] = j + 2;
                indices[i + 3] = j + 0;
                indices[i + 4] = j + 2;
                indices[i + 5] = j + 3;
            }
            return indices;
        };
    }
    // The v5 color helpers plugins lean on (Hendrix_Animation_Solution calls
    // string2hex for its bloom tint). v5 semantics, attached only if absent.
    if (!PIXI.utils.string2hex) {
        PIXI.utils.string2hex = function(string) {
            if (typeof string === "string") {
                if (string[0] === "#") string = string.slice(1);
                if (string.length === 3) {
                    string = string[0] + string[0] + string[1] + string[1] + string[2] + string[2];
                }
            }
            return parseInt(string, 16) || 0;
        };
    }
    if (!PIXI.utils.hex2string) {
        PIXI.utils.hex2string = function(hex) {
            let out = (hex >>> 0).toString(16);
            while (out.length < 6) out = "0" + out;
            return "#" + out;
        };
    }
    if (!PIXI.utils.hex2rgb) {
        PIXI.utils.hex2rgb = function(hex, out) {
            out = out || [];
            out[0] = ((hex >> 16) & 0xff) / 255;
            out[1] = ((hex >> 8) & 0xff) / 255;
            out[2] = (hex & 0xff) / 255;
            return out;
        };
    }
    if (!PIXI.utils.rgb2hex) {
        PIXI.utils.rgb2hex = function(rgb) {
            return ((rgb[0] * 255) << 16) + ((rgb[1] * 255) << 8) + (rgb[2] * 255 | 0);
        };
    }
    // v5's batch helper, read by plugins that pack their own vertices
    // (Hendrix 3D Light and Shadow): a tint with its alpha multiplied in.
    if (!PIXI.utils.premultiplyTint) {
        PIXI.utils.premultiplyTint = function(tint, alpha) {
            if (alpha === 1) return (alpha * 255 << 24) + tint;
            if (alpha === 0) return 0;
            let r = (tint >> 16) & 0xff, g = (tint >> 8) & 0xff, b = tint & 0xff;
            r = (r * alpha + 0.5) | 0; g = (g * alpha + 0.5) | 0; b = (b * alpha + 0.5) | 0;
            return (alpha * 255 << 24) + (r << 16) + (g << 8) + b;
        };
    }

    // The last line of defense under every render pipe: binding a texture
    // whose source was destroyed reaches GlTextureSystem with style=null and
    // crashes the GL pass ("reading 'addressModeU'"). The SpritePipe guard
    // covers sprites; meshes, tiling sprites, and particles can still slip a
    // dead source through (plugins destroy bitmaps mid-animation). Substitute
    // the empty texture instead of crashing — the next frame rebinds live.
    if (PIXI.GlTextureSystem && PIXI.GlTextureSystem.prototype
        && !PIXI.GlTextureSystem.prototype.__reactorDeadSourceGuard) {
        const origGlBind = PIXI.GlTextureSystem.prototype.bind;
        const origGlBindSource = PIXI.GlTextureSystem.prototype.bindSource;
        const deadSource = source => !source || source.destroyed === true || !source.style;
        PIXI.GlTextureSystem.prototype.bind = function(texture, location) {
            if (!texture || deadSource(texture.source)) {
                return origGlBind.call(this, PIXI.Texture.EMPTY, location);
            }
            return origGlBind.call(this, texture, location);
        };
        PIXI.GlTextureSystem.prototype.bindSource = function(source, location) {
            if (source && deadSource(source)) source = PIXI.Texture.EMPTY.source;
            return origGlBindSource.call(this, source, location);
        };
        PIXI.GlTextureSystem.prototype.__reactorDeadSourceGuard = true;
    }

    // -------------------------------------------------------------------------
    // v8 removed PIXI.ObjectRenderer (the entire renderer-plugin system was
    // replaced with render pipes). Legacy plugins like UltraMode7 and the
    // corescript's own Tilemap.Renderer extend PIXI.ObjectRenderer at module
    // load time via Object.create(PIXI.ObjectRenderer.prototype). Without a
    // stub, the very first reference crashes script load.
    //
    // This is a NO-OP stub: it satisfies the prototype-chain setup and the
    // standard ObjectRenderer interface (start/stop/flush/render/contextChange/
    // destroy). Actual rendering still requires Phase 5 (Tilemap.Renderer v8
    // rewrite) and/or Phase 6 (full ObjectRenderer emulation on v8's render
    // pipes for third-party plugin compat).
    // -------------------------------------------------------------------------
    if (!PIXI.ObjectRenderer) {
        PIXI.ObjectRenderer = class ObjectRendererCompatStub {
            constructor(renderer) {
                this.renderer = renderer || null;
            }
            destroy() { this.renderer = null; }
            contextChange() {}
            start() {}
            stop() {}
            flush() {}
            render(/* object */) {}
        };
    }

    // -------------------------------------------------------------------------
    // v8 changed PIXI.Buffer's constructor signature from positional
    //   new Buffer(data, isStatic, isIndex)         // v5/v6/v7
    // to an options object
    //   new Buffer({ data, size, usage, ... })      // v8
    // and the v8 constructor *destructures* `data` and `size` from the first
    // arg, so legacy callers like UltraMode7's `_createVao`
    //   new PIXI.Buffer(null, true, true)
    // crash with "Cannot destructure property 'data' of 'options' as it is null".
    //
    // Wrap PIXI.Buffer so the legacy positional signature still works on v8.
    // Map the legacy (data, isStatic, isIndex) tuple to v8's BufferUsage flags.
    // -------------------------------------------------------------------------
    if (PIXI.Buffer && !PIXI.Buffer.__compatWrapped && PIXI.BufferUsage) {
        const RealBuffer = PIXI.Buffer;
        const U = PIXI.BufferUsage;
        const looksLikeOptions = (o) =>
            o && typeof o === "object" &&
            !ArrayBuffer.isView(o) &&
            !Array.isArray(o) &&
            ("data" in o || "size" in o || "usage" in o ||
             "shrinkToFit" in o || "label" in o);

        const BufferCompat = function(arg0, arg1, arg2) {
            // Already v8-style options object (or unspecified): forward as-is,
            // defaulting to an empty vertex buffer if no opts at all.
            if (looksLikeOptions(arg0)) {
                return Reflect.construct(
                    RealBuffer, [arg0], new.target || BufferCompat
                );
            }
            if (arg0 === undefined) {
                return Reflect.construct(
                    RealBuffer,
                    [{ data: null, size: 0,
                       usage: (U.VERTEX | U.COPY_DST) }],
                    new.target || BufferCompat
                );
            }
            // Legacy positional: (data, isStatic, isIndex)
            const data = arg0;             // typed array or null
            const isStatic = !!arg1;
            const isIndex = !!arg2;
            const opts = {
                usage:
                    (isIndex ? U.INDEX : U.VERTEX) |
                    U.COPY_DST |
                    (isStatic ? U.STATIC : 0)
            };
            if (data && ArrayBuffer.isView(data)) {
                opts.data = data;
            } else {
                opts.data = null;
                opts.size = 0;
            }
            return Reflect.construct(
                RealBuffer, [opts], new.target || BufferCompat
            );
        };
        BufferCompat.prototype = RealBuffer.prototype;
        for (const k of Reflect.ownKeys(RealBuffer)) {
            if (k === "prototype" || k === "length" || k === "name") continue;
            try {
                Object.defineProperty(
                    BufferCompat, k,
                    Object.getOwnPropertyDescriptor(RealBuffer, k)
                );
            } catch (e) {}
        }
        BufferCompat.__compatWrapped = true;
        BufferCompat.__real = RealBuffer;
        PIXI.Buffer = BufferCompat;
    }

    // -------------------------------------------------------------------------
    // v8 changed PIXI.Geometry's prototype methods:
    //   * addIndex(buffer)                       no longer returns `this`
    //   * addAttribute(name, opts)               2-arg options form;
    //                                            previously took 8 positional
    //                                            args (name, buffer, size,
    //                                            normalized, type, stride,
    //                                            start, instance) and returned
    //                                            `this`.
    //
    // Legacy MZ plugins like UltraMode7 chain calls:
    //     geometry.addIndex(idx).addAttribute("a", buf, 1, false, FLOAT, ...)
    // On v8, addIndex returns undefined, so the addAttribute call throws
    // "Cannot read properties of undefined (reading 'addAttribute')". And even
    // if it didn't, addAttribute would mis-interpret the 3rd arg (size) as
    // its v8 attributeOption.
    //
    // Patch both methods to:
    //   * always return `this` (restore chaining)
    //   * for addAttribute, detect legacy positional signature and convert to
    //     v8's { buffer, format, stride, offset, instance } options object.
    //
    // The size+type -> format mapping is the v8 vertex-format string scheme
    // ("float32", "float32x2", "uint16x4", etc.).
    // -------------------------------------------------------------------------
    // v8 only: on v5/v6/v7 the original addAttribute already speaks the
    // positional form, and feeding it a v8-style options object would wrap
    // the options in a Buffer and corrupt the vertex data.
    if (PIXI.TextureSource && PIXI.Geometry && PIXI.Geometry.prototype &&
        !PIXI.Geometry.prototype.__compatPatched) {
        const proto = PIXI.Geometry.prototype;
        proto.__compatPatched = true;

        const TYPE_TO_BASE = {
            5126: "float32", // FLOAT
            5131: "float16", // HALF_FLOAT
            5125: "uint32",  // UNSIGNED_INT
            5124: "sint32",  // INT
            5123: "uint16",  // UNSIGNED_SHORT
            5122: "sint16",  // SHORT
            5121: "uint8",   // UNSIGNED_BYTE
            5120: "sint8"    // BYTE
        };
        const NORMALIZED_BASE = {
            5123: "unorm16",
            5122: "snorm16",
            5121: "unorm8",
            5120: "snorm8"
        };
        const sizeTypeToFormat = (size, type, normalized) => {
            const base = (normalized && NORMALIZED_BASE[type]) ||
                         TYPE_TO_BASE[type] || "float32";
            const n = Math.max(1, Math.min(4, size | 0 || 1));
            return n > 1 ? `${base}x${n}` : base;
        };

        const _origAddIndex = proto.addIndex;
        proto.addIndex = function(indexBuffer) {
            _origAddIndex.call(this, indexBuffer);
            return this;
        };

        const _origAddAttribute = proto.addAttribute;
        proto.addAttribute = function(name, arg1, size, normalized,
                                       type, stride, start, instance) {
            // v8-style: (name, attributeOptionsObject). Detect by arg count
            // (legacy callers always pass at least 3 positional args) or by
            // arg1 being an options object rather than a Buffer.
            const arg1IsBufferLike =
                arg1 && ((PIXI.Buffer && arg1 instanceof PIXI.Buffer) ||
                         ArrayBuffer.isView(arg1));
            const isLegacy = arguments.length > 2 || arg1IsBufferLike;
            if (!isLegacy) {
                _origAddAttribute.call(this, name, arg1);
                return this;
            }
            const opts = {
                buffer: arg1,
                format: sizeTypeToFormat(size, type, !!normalized),
                stride: stride,
                offset: start,
                instance: !!instance
            };
            _origAddAttribute.call(this, name, opts);
            return this;
        };
    }

    // -------------------------------------------------------------------------
    // v8 collapsed BaseTexture + Resource into TextureSource. The corescript's
    // Bitmap class wraps PIXI.BaseTexture and exposes it as bitmap.baseTexture
    // (a documented public getter), so a lot of MZ plugins rely on it.
    //
    // BaseTextureCompatShim is a thin wrapper around the appropriate v8
    // TextureSource subclass (ImageSource / CanvasSource / VideoSource). It
    // preserves the v5/v6/v7 surface (scaleMode, mipmap, valid, width, height,
    // update(), destroy(), resize()) while internally driving a v8 source.
    //
    // BaseRenderTexture aliased to the same shim for now -- the corescript's
    // Tilemap.Renderer._createInternalTextures uses it as a 2048x2048 GPU
    // texture, which won't render correctly until Phase 5. The shim keeps
    // construction from crashing so the rest of boot proceeds.
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // Deferred canvas -> GPU texture uploads.
    //
    // On v5, BaseTexture.update() was a dirty flag: the upload happened once, at
    // bind time during render. On v8, GlTextureSystem subscribes to the source's
    // "update" event, and onSourceUpdate performs a full, synchronous texImage2D
    // of the entire canvas. Corescript ends EVERY Bitmap draw op with
    // _baseTexture.update(), so a window redrawing its contents issues one
    // whole-canvas GPU upload per draw call — a victory gauge count-up measured
    // 326 uploads in a single frame (~106ms), while the canvas 2D work behind
    // them totalled 0.4ms.
    //
    // Collect the sources and flush them from render() instead. Flushing at the
    // top of EVERY render, rather than once per frame, is what keeps this safe:
    // render-to-texture passes that run mid-update (MVNovaLighting paints its
    // light map before Graphics renders) upload first too, so nothing is ever
    // drawn from a stale texture.
    // -------------------------------------------------------------------------
    let pendingTextureUploads = null;

    // Settable at runtime (PIXI.__reactorDeferTextureUploads = false) so a
    // suspected batching regression can be A/B tested from the console without
    // a rebuild.
    PIXI.__reactorDeferTextureUploads = true;

    function deferTextureUpload(source) {
        if (!source || typeof source.update !== "function") return;
        // Only v8 uploads synchronously from this event, and only v8 gets the
        // render() flush hook below. Off v8 the call is already a cheap dirty
        // flag, so keep it immediate rather than queueing work nothing drains.
        if (!_isV8Pixi || !PIXI.__reactorDeferTextureUploads) {
            source.__rrTouch = false;
            source.__rrUploadArea = false;
            source.update();
            return;
        }
        // v8's update() does two jobs: reconcile the source's dimensions with
        // its resource, then emit the event that uploads the pixels. Only the
        // upload may be deferred — texture frames and UVs come from the source
        // size, so a sprite built between a draw and the flush would sample
        // stale dimensions. When the backing canvas has changed size, hand the
        // whole thing to v8 rather than computing the new size here: getting
        // that math wrong resizes the canvas, which clears it.
        const resource = source.resource;
        if (resource && resource.width !== undefined &&
            (resource.width !== source.pixelWidth || resource.height !== source.pixelHeight)) {
            source.__rrTouch = false;
            source.__rrUploadArea = false;
            source.update();
            return;
        }
        // The area this update covers: the one a Bitmap draw op just named
        // (Bitmap._touchUpload), or the whole canvas when none was named.
        if (source.__rrTouch && source.__rrUploadArea !== "all") {
            source.__rrTouch = false;
            if (source.__rrUploadArea) {
                source.__rrUploadX0 = Math.min(source.__rrUploadX0, source.__rrTouchX0);
                source.__rrUploadY0 = Math.min(source.__rrUploadY0, source.__rrTouchY0);
                source.__rrUploadX1 = Math.max(source.__rrUploadX1, source.__rrTouchX1);
                source.__rrUploadY1 = Math.max(source.__rrUploadY1, source.__rrTouchY1);
            } else {
                source.__rrUploadArea = "part";
                source.__rrUploadX0 = source.__rrTouchX0;
                source.__rrUploadY0 = source.__rrTouchY0;
                source.__rrUploadX1 = source.__rrTouchX1;
                source.__rrUploadY1 = source.__rrTouchY1;
            }
        } else {
            source.__rrTouch = false;
            source.__rrUploadArea = "all";
        }
        if (!pendingTextureUploads) pendingTextureUploads = new Set();
        pendingTextureUploads.add(source);
    }

    // Partial uploads (Bitmap.partialUploads): only the changed area of a
    // canvas goes to its GPU texture, when the texture already holds the rest
    // at this size and the area is under half of it. WebGL 2 takes a
    // sub-rectangle of a canvas through the unpack skip parameters.
    PIXI.__reactorUploadStats = { partial: 0, whole: 0, partialBytes: 0 };

    function uploadTextureArea(source) {
        const area = source.__rrUploadArea;
        source.__rrUploadArea = false;
        if (area !== "part" || typeof Bitmap === "undefined" || !Bitmap.partialUploads) return false;
        const app = typeof Graphics !== "undefined" ? Graphics._app : null;
        const renderer = app && app.renderer;
        const gl = renderer && renderer.gl;
        const textures = renderer && renderer.texture;
        if (!gl || !textures || !renderer.context || renderer.context.webGLVersion !== 2 || gl.isContextLost()) return false;
        const glTexture = source._gpuData ? source._gpuData[renderer.uid] : null;
        const resource = source.resource;
        const width = source.pixelWidth, height = source.pixelHeight;
        if (!glTexture || !glTexture.texture || glTexture.width !== width || glTexture.height !== height ||
            !resource || resource.width !== width || resource.height !== height) return false;
        const x0 = Math.max(0, source.__rrUploadX0), y0 = Math.max(0, source.__rrUploadY0);
        const x1 = Math.min(width, source.__rrUploadX1), y1 = Math.min(height, source.__rrUploadY1);
        if (x1 <= x0 || y1 <= y0) return true;
        if ((x1 - x0) * (y1 - y0) * 2 > width * height) return false;
        // As GlTextureSystem.onSourceUpdate binds before it uploads.
        gl.bindTexture(glTexture.target, glTexture.texture);
        textures._boundTextures[textures._activeTextureLocation] = source;
        const premultiplied = source.alphaMode === "premultiply-alpha-on-upload";
        if (textures._premultiplyAlpha !== premultiplied) {
            textures._premultiplyAlpha = premultiplied;
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplied);
        }
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
        try {
            gl.texSubImage2D(glTexture.target, 0, x0, y0, x1 - x0, y1 - y0, glTexture.format, glTexture.type, resource);
        } finally {
            gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
            gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        }
        const stats = PIXI.__reactorUploadStats;
        stats.partial++;
        stats.partialBytes += (x1 - x0) * (y1 - y0) * 4;
        return true;
    }

    function flushTextureUploads() {
        if (!pendingTextureUploads || pendingTextureUploads.size === 0) return;
        // Swap first, so an update raised during the flush queues for the next
        // one instead of mutating the set being iterated.
        const sources = pendingTextureUploads;
        pendingTextureUploads = null;
        sources.forEach(function(source) {
            try {
                if (source && !source.destroyed && typeof source.update === "function") {
                    let sent = false;
                    try { sent = uploadTextureArea(source); } catch (e) { sent = false; }
                    if (!sent) {
                        PIXI.__reactorUploadStats.whole++;
                        source.update();
                    }
                }
            } catch (e) {
                // A source can be destroyed between the draw and the flush.
            }
        });
    }

    PIXI.__reactorFlushTextureUploads = flushTextureUploads;
    PIXI.__reactorPendingTextureUploads = function() {
        return pendingTextureUploads ? pendingTextureUploads.size : 0;
    };

    // A queued upload must reach the GPU before its source is torn down.
    // Window_Base.createContents() destroys the previous contents bitmap, and
    // damage-popup plugins hand that bitmap to a sprite that is still on screen
    // (VE_DamagePopup's drawSpriteText does move -> createContents -> drawTextEx
    // -> sprite.bitmap = window.contents). Dropping the pending upload left
    // those sprites sampling a texture whose pixels were never sent, which drew
    // as scrambled leftovers — popups showing text from an unrelated draw.
    if (_isV8Pixi && PIXI.TextureSource && PIXI.TextureSource.prototype &&
        typeof PIXI.TextureSource.prototype.destroy === "function" &&
        !PIXI.TextureSource.prototype.destroy.__reactorFlushesTextures) {
        const _origDestroy = PIXI.TextureSource.prototype.destroy;
        // A texture destroyed while a shader still names it. PIXI 5 let that
        // pass; PIXI 8 logs "[BindGroup] a 'textureSource' was destroyed while
        // still bound to a shader" and empties the slot, and a slot left empty
        // stops the next draw of that shader. Two things do it in passing: a
        // window resize (the texture pool destroys what it kept for the old
        // screen size while the filter system's shared bind group still names
        // the last filter's input) and a plugin that destroys a bitmap its own
        // filter samples (Hendrix 3D Light and Shadow's cover masks on a map
        // change). The slot is handed the empty texture first, quietly.
        const _bindGroupChange = PIXI.BindGroup && PIXI.BindGroup.prototype.onResourceChange;
        const _releaseFromBindGroups = function(resource, stand) {
            const held = resource && resource._events && resource._events.change;
            if (!held || !_bindGroupChange) return;
            for (const entry of Array.isArray(held) ? held.slice() : [held]) {
                const group = entry && entry.context;
                if (!entry || entry.fn !== _bindGroupChange || !group || !group.resources) continue;
                for (const key in group.resources) {
                    if (group.resources[key] !== resource) continue;
                    // Since 8.23 a group keeps its key as resources are set, so the swap goes through its own setter
                    // (unwatched: the empty texture outlives the group). Before, a dirty flag rebuilt the key.
                    if (stand && typeof group.setResourceUnwatched === "function") group.setResourceUnwatched(stand, Number(key));
                    else group.resources[key] = stand || null;
                }
                group._dirty = true;
                resource.off("change", _bindGroupChange, group);
            }
        };
        PIXI.TextureSource.prototype.destroy = function() {
            if (pendingTextureUploads && pendingTextureUploads.has(this)) {
                flushTextureUploads();
            }
            try {
                const empty = PIXI.Texture && PIXI.Texture.EMPTY && PIXI.Texture.EMPTY.source;
                if (empty !== this) {
                    _releaseFromBindGroups(this, empty);
                    _releaseFromBindGroups(this.style, empty && empty.style);
                }
            } catch (e) { /* PIXI warns instead */ }
            return _origDestroy.apply(this, arguments);
        };
        PIXI.TextureSource.prototype.destroy.__reactorFlushesTextures = true;
    }

    if (_isV8Pixi && PIXI.AbstractRenderer && PIXI.AbstractRenderer.prototype &&
        typeof PIXI.AbstractRenderer.prototype.render === "function" &&
        !PIXI.AbstractRenderer.prototype.render.__reactorFlushesTextures) {
        const _origRender = PIXI.AbstractRenderer.prototype.render;
        PIXI.AbstractRenderer.prototype.render = function() {
            flushTextureUploads();
            // v8 ignores a render root's own blend mode. Legacy mask passes
            // render a detached source-in sprite directly; give it a neutral
            // parent so the native blend pipe applies its mode.
            const options = arguments[0], root = options && options.container;
            if (root && !root.parent && root.blendMode === "source-in") {
                const holder = this.__reactorSourceInRoot || (this.__reactorSourceInRoot = new PIXI.Container());
                holder.addChild(root);
                try { return _origRender.call(this, Object.assign({}, options, { container: holder })); }
                finally { holder.removeChild(root); }
            }
            return _origRender.apply(this, arguments);
        };
        PIXI.AbstractRenderer.prototype.render.__reactorFlushesTextures = true;
    }

    // -------------------------------------------------------------------------
    // "subtract" blend. v5-v7 drew BLEND_MODES.SUBTRACT with a reverse-subtract
    // equation; v8 dropped it, and an unknown name draws as normal. RPG Maker
    // XP, VX and VX Ace blend type 2 is subtraction (screen minus the source,
    // opacity included), so imported shades and pictures need it back. It goes
    // into the WebGL state's blend table on every context, as v8's own min/max
    // do: [src, dst, srcAlpha, dstAlpha, rgbEquation, alphaEquation], leaving
    // the destination alpha as it was.
    // -------------------------------------------------------------------------
    (function installSubtractBlend() {
        if (!_isV8Pixi || !PIXI.GlStateSystem || !PIXI.GlStateSystem.prototype) return;
        const proto = PIXI.GlStateSystem.prototype;
        if (typeof proto.contextChange !== "function" || proto.contextChange.__rrSubtract) return;
        const _contextChange = proto.contextChange;
        proto.contextChange = function(gl) {
            _contextChange.apply(this, arguments);
            if (this.blendModesMap && gl && !this.blendModesMap.subtract) {
                this.blendModesMap.subtract = [gl.ONE, gl.ONE, gl.ZERO, gl.ONE, gl.FUNC_REVERSE_SUBTRACT, gl.FUNC_ADD];
            }
        };
        proto.contextChange.__rrSubtract = true;
    })();

    // Porter-Duff source-in keeps a destination mask's alpha while replacing
    // its colour. Hendrix whitens upper-tile masks with this operation; normal
    // blending would replace the entire target with an opaque rectangle.
    if (_isV8Pixi && PIXI.GlStateSystem && typeof PIXI.GlStateSystem.prototype.contextChange === "function"
        && !PIXI.GlStateSystem.prototype.contextChange.__rrSourceIn) {
        const proto = PIXI.GlStateSystem.prototype, contextChange = proto.contextChange;
        proto.contextChange = function(gl) {
            contextChange.apply(this, arguments);
            this.blendModesMap["source-in"] = [gl.DST_ALPHA, gl.ZERO];
        };
        Object.assign(proto.contextChange, contextChange, { __rrSourceIn: true });
    }
    if (_isV8Pixi && PIXI.GpuBlendModesToPixi && !PIXI.GpuBlendModesToPixi["source-in"]) {
        PIXI.GpuBlendModesToPixi["source-in"] = {
            color: { srcFactor: "dst-alpha", dstFactor: "zero", operation: "add" },
            alpha: { srcFactor: "dst-alpha", dstFactor: "zero", operation: "add" }
        };
    }
    if (_isV8Pixi && PIXI.State) {
        const descriptor = Object.getOwnPropertyDescriptor(PIXI.State.prototype, "blendMode");
        if (descriptor && descriptor.set && !descriptor.set.__rrSourceIn) {
            const setter = function(value) {
                descriptor.set.call(this, value);
                // WebGPU's pipeline cache keys on this id; an unknown mode
                // otherwise shares normal blending's id even with native factors.
                if (value === "source-in") this._blendModeId = 21;
            };
            setter.__rrSourceIn = true;
            Object.defineProperty(PIXI.State.prototype, "blendMode", { ...descriptor, set: setter });
        }
    }

    // -------------------------------------------------------------------------
    // Numeric blend modes. MV/MZ plugins assign numbers (sprite.blendMode = 1,
    // or a custom id they registered on PIXI.BLEND_MODES and described to the
    // v4 renderer as a GL factor pair in renderer.state.blendModes). v8 blend
    // modes are strings; an unknown number renders as normal, which is how a
    // lighting layer meant to multiply ends up an opaque white sheet
    // (KhasUltraLighting). The registry maps ids to v8 names, the state table
    // accepts v4-style registrations and translates the GL pair, and the
    // Container and Filter blend-mode setters run numbers through it.
    // -------------------------------------------------------------------------
    (function installNumericBlendModes() {
        if (!_isV8Pixi) return;
        const byId = PIXI.__reactorBlendModeById = PIXI.__reactorBlendModeById || { 0: "normal", 1: "add", 2: "multiply", 3: "screen" };
        if (byId[21] === undefined) byId[21] = "source-in";
        // v4's [ZERO, SRC_COLOR] multiplied colour and ignored alpha; v8's
        // "multiply" is premultiplied, so a low-alpha source barely shows.
        // Ids registered as that pair are remembered, and a bridged filter
        // drawn with one forces its output alpha to 1.
        const opaqueIds = PIXI.__reactorOpaqueBlendIds = PIXI.__reactorOpaqueBlendIds || new Set();
        const GL = { ZERO: 0, ONE: 1, SRC_COLOR: 768, ONE_MINUS_SRC_COLOR: 769, SRC_ALPHA: 770, ONE_MINUS_SRC_ALPHA: 771, DST_ALPHA: 772, DST_COLOR: 774 };
        const nameForPair = pair => {
            if (!Array.isArray(pair)) return "normal";
            const [src, dst] = pair;
            if (dst === GL.ONE && (src === GL.SRC_ALPHA || src === GL.ONE)) return "add";
            if ((src === GL.ZERO && src !== dst && (dst === GL.SRC_COLOR || dst === GL.SRC_ALPHA)) || (src === GL.DST_COLOR && dst === GL.ZERO)) return "multiply";
            if (src === GL.ONE && dst === GL.ONE_MINUS_SRC_COLOR) return "screen";
            return "normal";
        };
        const translate = value => {
            if (typeof value === "number") return byId[value] || "normal";
            return value;
        };
        PIXI.registerReactorBlendMode = function(id, name) { byId[Number(id)] = String(name); };
        PIXI.__reactorBlendModeName = translate;

        // renderer.state.blendModes[id] = [srcFactor, dstFactor]  (v4)
        const stateClass = PIXI.GlStateSystem || PIXI.StateSystem;
        if (stateClass && stateClass.prototype && !Object.getOwnPropertyDescriptor(stateClass.prototype, "blendModes")) {
            Object.defineProperty(stateClass.prototype, "blendModes", {
                get: function() {
                    if (!this.__rrBlendModes) {
                        this.__rrBlendModes = new Proxy({}, {
                            set(target, key, pair) {
                                target[key] = pair;
                                if (/^\d+$/.test(String(key))) {
                                    byId[Number(key)] = nameForPair(pair);
                                    if (Array.isArray(pair) && ((pair[0] === GL.ZERO && pair[1] === GL.SRC_COLOR) || (pair[0] === GL.DST_COLOR && pair[1] === GL.ZERO))) opaqueIds.add(Number(key));
                                    else opaqueIds.delete(Number(key));
                                }
                                return true;
                            }
                        });
                    }
                    return this.__rrBlendModes;
                },
                configurable: true
            });
        }
        // sprite.blendMode = 31
        const containerDescriptor = Object.getOwnPropertyDescriptor(PIXI.Container.prototype, "blendMode");
        if (containerDescriptor && containerDescriptor.set && !containerDescriptor.set.__rrNumeric) {
            const setter = function(value) { return containerDescriptor.set.call(this, translate(value)); };
            setter.__rrNumeric = true;
            Object.defineProperty(PIXI.Container.prototype, "blendMode", { get: containerDescriptor.get, set: setter, configurable: true });
        }
        // filter.blendMode = 32: early v8 filters hold a plain field; later ones (8.20) an accessor of their own,
        // whose setter takes names only, so a number is translated before it.
        const filterDescriptor = PIXI.Filter && PIXI.Filter.prototype && Object.getOwnPropertyDescriptor(PIXI.Filter.prototype, "blendMode");
        if (PIXI.Filter && PIXI.Filter.prototype && !filterDescriptor) {
            Object.defineProperty(PIXI.Filter.prototype, "blendMode", {
                get: function() { return this.__rrBlendMode === undefined ? "normal" : this.__rrBlendMode; },
                set: function(value) { this.__rrBlendMode = translate(value); },
                configurable: true
            });
        } else if (filterDescriptor && filterDescriptor.set && !filterDescriptor.set.__rrNumeric) {
            const setter = function(value) { return filterDescriptor.set.call(this, translate(value)); };
            setter.__rrNumeric = true;
            Object.defineProperty(PIXI.Filter.prototype, "blendMode", { get: filterDescriptor.get, set: setter, configurable: true });
        }
    })();

    // -------------------------------------------------------------------------
    // PIXI v4's renderer.textureManager, which MV plugins reach for to free
    // GPU textures they made themselves (KhasUltraLighting destroys its light
    // render textures in clearScene). v5+ has no such object. The shim frees
    // the GPU side only, as v4's destroyTexture did: the JS texture stays
    // valid for whatever still references it, and a later render re-uploads.
    // -------------------------------------------------------------------------
    (function installTextureManagerShim() {
        const classes = [PIXI.WebGLRenderer, PIXI.WebGPURenderer, PIXI.Renderer, PIXI.AbstractRenderer].filter(c => c && c.prototype);
        for (const cls of classes) {
            if (Object.getOwnPropertyDescriptor(cls.prototype, "textureManager")) continue;
            Object.defineProperty(cls.prototype, "textureManager", {
                get: function() {
                    if (!this.__rrTextureManager) {
                        const renderer = this;
                        const release = texture => {
                            if (!texture) return;
                            const source = texture.source || texture.baseTexture || texture;
                            try {
                                if (typeof source.unload === "function") source.unload();          // v8 TextureSource
                                else if (typeof source.dispose === "function") source.dispose();   // v5-v7 BaseTexture
                                else if (renderer.texture && typeof renderer.texture.destroyTexture === "function") renderer.texture.destroyTexture(source);
                            } catch (e) { /* freeing is best-effort */ }
                        };
                        this.__rrTextureManager = {
                            destroyTexture: release,
                            updateTexture: function(texture) { const source = texture && (texture.source || texture.baseTexture || texture); if (source && typeof source.update === "function") source.update(); },
                            bindTexture: function() {},
                            unbindTexture: function() {},
                            removeAll: function() {}
                        };
                    }
                    return this.__rrTextureManager;
                },
                configurable: true
            });
        }
    })();

    // -------------------------------------------------------------------------
    // v8's FilterSystem crashes after a renderer resolution change (toggling
    // fullscreen while a screen tint runs): _filterStack keeps entries whose
    // inputTexture was destroyed along with the old render targets, and
    // _findFilterResolution dereferences their null source — every later frame
    // then throws and the game freezes. Same walk, null-guarded: a dead entry
    // falls back to the root resolution exactly as an empty stack does.
    if (_isV8Pixi && PIXI.FilterSystem && PIXI.FilterSystem.prototype &&
        typeof PIXI.FilterSystem.prototype._findFilterResolution === "function" &&
        !PIXI.FilterSystem.prototype._findFilterResolution.__reactorNullGuarded) {
        PIXI.FilterSystem.prototype._findFilterResolution = function(rootResolution) {
            let currentIndex = this._filterStackIndex - 1;
            while (currentIndex > 0 && this._filterStack[currentIndex].skip) {
                --currentIndex;
            }
            const entry = currentIndex > 0 ? this._filterStack[currentIndex] : null;
            const source = entry && entry.inputTexture && entry.inputTexture.source;
            return source ? source._resolution : rootResolution;
        };
        PIXI.FilterSystem.prototype._findFilterResolution.__reactorNullGuarded = true;
        compatLog("[pixi_compat] FilterSystem._findFilterResolution null-guarded (resolution changes)");
    }

    // -------------------------------------------------------------------------
    // v8 kept the name ParticleContainer and changed what it draws. It renders
    // `particleChildren` -- Particle objects handed to addParticle() -- and
    // ignores ordinary children completely. A plugin written against v5 does
    //
    //     const c = new PIXI.ParticleContainer(10000, { tint: true });
    //     c.addChild(sprite);
    //
    // and gets a container that accepts every sprite and draws none of them:
    // no error, no warning, nothing on screen. Weather, particle and damage
    // popup plugins all reach for it, and the failure looks like the effect
    // simply never fires.
    //
    // A plain Container draws those children correctly. The batching v8's
    // version buys is unreachable from the old API in any case -- it needs
    // Particle instances, which no MZ-era plugin constructs -- so nothing is
    // given up that these call sites could ever have had. v8's own class stays
    // reachable as PIXI.__v8ParticleContainer for code written against it.
    // -------------------------------------------------------------------------
    if (_isV8Pixi && PIXI.Container && PIXI.ParticleContainer &&
        !PIXI.ParticleContainer.__reactorLegacyContainer) {
        PIXI.__v8ParticleContainer = PIXI.ParticleContainer;
        PIXI.ParticleContainer = class ParticleContainer extends PIXI.Container {
            // v5 signature: (maxSize, properties, batchSize, autoResize). Held
            // as plain data because plugins read them back off the instance.
            constructor(maxSize, properties, batchSize, autoResize) {
                super();
                this.maxSize = maxSize === undefined ? 1500 : maxSize;
                this.properties = properties || {};
                this.batchSize = batchSize === undefined ? 16384 : batchSize;
                this.autoResize = !!autoResize;
                this.interactiveChildren = false;
            }
            setProperties(properties) {
                this.properties = properties || {};
            }
            // v8's own names, so code written against them does not throw. A
            // Particle is not a display object and still will not draw, but
            // failing quietly beats throwing inside someone's update loop.
            addParticle(child) {
                return this.addChild(child);
            }
            removeParticle(child) {
                return this.removeChild(child);
            }
            get particleChildren() {
                return this.children;
            }
        };
        PIXI.ParticleContainer.__reactorLegacyContainer = true;
    }
    // The MV location for the same class. This file loads first, so the
    // fallback of the same name in reactor_mv_compat only ever runs where
    // this one did not (a test that loads that file alone).
    if (_isV8Pixi && PIXI.ParticleContainer) {
        PIXI.particles = PIXI.particles || {};
        if (!PIXI.particles.ParticleContainer) {
            PIXI.particles.ParticleContainer = PIXI.ParticleContainer;
        }
    }

    // -------------------------------------------------------------------------
    // v8's `filters` setter stores `Object.freeze(value.slice(0))` on the
    // container's FilterEffect, and the getter hands that frozen array straight
    // back. The idiom every filter-using MZ plugin was written with
    //
    //     this.filters = this.filters || [];
    //     this.filters.push(filter);
    //
    // therefore throws "Cannot add property 0, object is not extensible"
    // (VisuMZ_4_EncounterEffects' battle transition filter dies exactly here,
    // taking the whole encounter with it).
    //
    // Freezing also hides a second problem: the setter decides whether to add
    // or remove the FilterEffect from the container by comparing filter counts
    // at assignment time. Assigning `[]` and filling it afterwards leaves the
    // effect detached however the array was mutated, so even an unfrozen array
    // would give a filter that is attached to nothing and never draws.
    //
    // The getter returns a Proxy over a private mutable copy instead. Any write
    // through it -- push, splice, index assignment, `length = 0` -- lands in the
    // copy and is then committed through the real setter, which re-runs v8's
    // attach/detach decision with the new contents. The view is cached per
    // container and rebuilt only when the committed list no longer matches it,
    // so repeated reads don't allocate.
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // Filters and masks on a destroyed object. PIXI 8's destroy() sets
    // `effects` to null, and the filters and mask setters then call
    // addEffect/removeEffect, which read `this.effects.indexOf`: "Cannot read
    // properties of null (reading 'indexOf')", and the game stops. Under
    // MZ's PIXI 5 `filters` was a plain field and setting it on a destroyed
    // sprite did nothing. Hendrix 3D Light and Shadow's rim light keeps the
    // sprites it lit in a map and sets their filters again on its next pass,
    // so one destroyed between passes stopped players' games (2026-11-17).
    // A destroyed object keeps doing nothing with them, as before.
    // -------------------------------------------------------------------------
    if (_isV8Pixi && PIXI.Container && PIXI.Container.prototype &&
        typeof PIXI.Container.prototype.addEffect === "function" &&
        !PIXI.Container.prototype.addEffect.__reactorDestroyedSafe) {
        for (const name of ["addEffect", "removeEffect"]) {
            const native = PIXI.Container.prototype[name];
            const safe = function(effect) {
                if (!this.effects) return;
                return native.call(this, effect);
            };
            safe.__reactorDestroyedSafe = true;
            PIXI.Container.prototype[name] = safe;
        }
    }

    if (_isV8Pixi && PIXI.Container && PIXI.Container.prototype &&
        typeof Proxy === "function") {
        const filtersDesc = Object.getOwnPropertyDescriptor(
            PIXI.Container.prototype, "filters"
        );
        if (filtersDesc && filtersDesc.get && filtersDesc.set &&
            !filtersDesc.get.__reactorMutableFilters) {
            const nativeGetFilters = filtersDesc.get;
            const nativeSetFilters = filtersDesc.set;
            const filterViews = new WeakMap();

            const sameFilters = function(view, committed) {
                if (!committed || view.length !== committed.length) return false;
                for (let i = 0; i < view.length; i++) {
                    if (view[i] !== committed[i]) return false;
                }
                return true;
            };

            // A single push writes the element and then `length`, so the trap
            // fires more than once per call. Committing each time is harmless --
            // the setter is idempotent for an unchanged count -- and the last
            // write always commits the finished list.
            const makeFilterView = function(owner, committed) {
                const backing = committed.slice(0);
                let committing = false;
                const commit = function() {
                    if (committing) return;
                    committing = true;
                    try {
                        nativeSetFilters.call(owner, backing);
                    } finally {
                        committing = false;
                    }
                };
                return new Proxy(backing, {
                    set(target, prop, value) {
                        target[prop] = value;
                        commit();
                        return true;
                    },
                    deleteProperty(target, prop) {
                        delete target[prop];
                        commit();
                        return true;
                    }
                });
            };

            const getFilters = function() {
                const committed = nativeGetFilters.call(this);
                if (!committed) return committed;
                let view = filterViews.get(this);
                if (!view || !sameFilters(view, committed)) {
                    view = makeFilterView(this, committed);
                    filterViews.set(this, view);
                }
                return view;
            };
            getFilters.__reactorMutableFilters = true;

            Object.defineProperty(PIXI.Container.prototype, "filters", {
                configurable: true,
                get: getFilters,
                set: function(value) {
                    // Drop the stale view; the next read rebuilds it from what
                    // v8 actually stored. Passing another container's view here
                    // is safe -- the setter copies before it freezes.
                    filterViews.delete(this);
                    nativeSetFilters.call(this, value);
                }
            });
        }
    }

    if (!PIXI.BaseTexture) {
        // In v5/v6/v7, baseTexture.resource was a CanvasResource/ImageResource
        // wrapper whose .source pointed to the raw HTMLCanvasElement / Image.
        // Legacy MZ plugins (e.g. PSYCHRONIC_RaveLighting) read
        // `texture.baseTexture.resource.source` to get the canvas for ctx.drawImage.
        // Our shim stores the raw resource internally as `_rawResource` and
        // exposes `.resource` as a small wrapper `{ source: rawResource }` to
        // preserve that access pattern.
        PIXI.BaseTexture = class BaseTextureCompatShim {
            constructor(resource, options) {
                options = options || {};
                const existingSource = PIXI.TextureSource && resource instanceof PIXI.TextureSource ? resource : null;
                this._rawResource = existingSource ? existingSource.resource : resource || null;
                this.resource = this._rawResource
                    ? { source: this._rawResource, update: () => this.update() }
                    : null;
                if (this.resource && ArrayBuffer.isView(this._rawResource)) this.resource.data = this._rawResource;
                // Held here until the v8 source exists; after that the
                // accessors below read and write the source itself.
                this._scaleMode = rrScaleMode(options.scaleMode) ||
                    (existingSource ? existingSource.scaleMode : "linear");
                this._mipmap = options.mipmap !== undefined ? rrMipmap(options.mipmap)
                    : (existingSource ? !!existingSource.autoGenerateMipmaps : false);
                this.valid = false;
                this.width = 1;
                this.height = 1;
                this._textureSource = existingSource;
                if (existingSource) {
                    this.valid = !existingSource.destroyed;
                    this.width = existingSource.width; this.height = existingSource.height;
                } else if (resource) {
                    this._buildTextureSource();
                } else {
                    // Empty constructor: many call sites (e.g., Sprite._emptyBaseTexture)
                    // create an empty BaseTexture then call setSize() and use it as the
                    // source for an empty Texture. Build a 1x1 canvas-backed source so
                    // we have a valid v8 TextureSource to point at.
                    this._buildEmptySource();
                }
            }
            _buildTextureSource() {
                if (!PIXI.TextureSource) return;
                let SourceClass = PIXI.TextureSource;
                const r = this._rawResource;
                if (typeof HTMLImageElement !== "undefined" &&
                    r instanceof HTMLImageElement) {
                    SourceClass = PIXI.ImageSource || PIXI.TextureSource;
                } else if (typeof HTMLCanvasElement !== "undefined" &&
                           r instanceof HTMLCanvasElement) {
                    SourceClass = PIXI.CanvasSource || PIXI.TextureSource;
                } else if (typeof HTMLVideoElement !== "undefined" &&
                           r instanceof HTMLVideoElement) {
                    SourceClass = PIXI.VideoSource || PIXI.TextureSource;
                }
                try {
                    this._textureSource = new SourceClass({
                        resource: r,
                        scaleMode: this.scaleMode,
                        autoGenerateMipmaps: this.mipmap
                    });
                    this.valid = true;
                    this.width = r.width || r.naturalWidth || 1;
                    this.height = r.height || r.naturalHeight || 1;
                } catch (e) {
                    console.warn(
                        "BaseTexture compat shim: failed to build TextureSource",
                        e
                    );
                }
            }
            _buildEmptySource() {
                if (!PIXI.TextureSource && !PIXI.CanvasSource) return;
                try {
                    const canvas = document.createElement("canvas");
                    canvas.width = 1;
                    canvas.height = 1;
                    const SourceClass = PIXI.CanvasSource || PIXI.TextureSource;
                    this._textureSource = new SourceClass({
                        resource: canvas,
                        scaleMode: this.scaleMode
                    });
                    this._rawResource = canvas;
                    this.resource = { source: canvas, update: () => this.update() };
                    this.valid = true;
                } catch (e) {
                    console.warn("BaseTexture empty stub failed:", e);
                }
            }
            get source() { return this._textureSource; }
            // v5 plugins (and the corescript's Bitmap.smooth) change these
            // after the texture exists; a plain field left the GPU picture on
            // the mode it was made with, so `bitmap.smooth = false` did nothing.
            get scaleMode() {
                const src = this._textureSource;
                return src && !src.destroyed ? src.scaleMode : this._scaleMode;
            }
            set scaleMode(value) {
                this._scaleMode = rrScaleMode(value);
                rrSetSourceStyle(this._textureSource, this._scaleMode);
            }
            get mipmap() {
                const src = this._textureSource;
                return src && !src.destroyed && "autoGenerateMipmaps" in src ? !!src.autoGenerateMipmaps : this._mipmap;
            }
            set mipmap(value) {
                this._mipmap = rrMipmap(value);
                rrSetSourceStyle(this._textureSource, undefined, this._mipmap);
            }
            get wrapMode() {
                const src = this._textureSource;
                return src && !src.destroyed ? src.addressMode : this._wrapMode;
            }
            set wrapMode(value) {
                this._wrapMode = rrWrapMode(value);
                const src = this._textureSource;
                if (src && !src.destroyed) { try { src.addressMode = this._wrapMode; src.style && src.style.update && src.style.update(); } catch (e) {} }
            }
            setStyle(scaleMode, mipmap) {
                if (scaleMode !== undefined && scaleMode !== null) this.scaleMode = scaleMode;
                if (mipmap !== undefined && mipmap !== null) this.mipmap = mipmap;
                return this;
            }
            update() {
                deferTextureUpload(this._textureSource);
            }
            destroy() {
                if (this._textureSource && this._textureSource.destroy) {
                    try { this._textureSource.destroy(); } catch (e) {}
                    this._textureSource = null;
                }
                this._rawResource = null;
                this.resource = null;
                this.valid = false;
            }
            dispose() {
                // v5 releases GPU storage while keeping pixels and the texture
                // valid for the next draw. Resizing plugin views uses this path.
                if (this._textureSource && this._textureSource.unload) this._textureSource.unload();
            }
            resize(width, height) {
                this.width = width;
                this.height = height;
                if (this._textureSource && this._textureSource.resize) {
                    this._textureSource.resize(width, height);
                }
            }
            setSize(width, height) {
                // v5/v6/v7 BaseTexture API alias for resize. Some corescript
                // patterns call setSize(1,1) on an empty BaseTexture.
                return this.resize(width, height);
            }
        };
    }
    if (!PIXI.BaseRenderTexture) {
        PIXI.BaseRenderTexture = PIXI.BaseTexture;
    }
    // -------------------------------------------------------------------------
    // v8 Texture constructor signature changed from (baseTexture, frame, ...)
    // to ({source, frame, ...}). PIXICreateTexture bridges legacy call sites
    // in the corescript so the same line works on v5/v6/v7 and v8.
    // -------------------------------------------------------------------------
    window.PIXICreateTexture = function(baseTexture, frame) {
        if (PIXI.TextureSource) {
            const source =
                baseTexture && baseTexture.source
                    ? baseTexture.source
                    : (baseTexture && baseTexture._textureSource
                        ? baseTexture._textureSource
                        : null);
            const opts = { source: source };
            if (frame) opts.frame = frame;
            return new PIXI.Texture(opts);
        }
        // v5/v6/v7: original positional args.
        return new PIXI.Texture(baseTexture, frame);
    };

    // -------------------------------------------------------------------------
    // v8: PIXI.Texture constructor signature changed to a single options object
    // ({source, frame, ...}). Legacy MZ plugins (e.g. PSYCHRONIC_RaveLighting)
    // still call `new PIXI.Texture(baseTexture)` or `new PIXI.Texture(baseTexture, frame)`
    // with positional args. Wrap the v8 Texture so the legacy signature is
    // detected and converted before calling the real constructor.
    //
    // Detection: if the first arg looks like our BaseTextureCompatShim (has a
    // `_textureSource` property or has a `.source` that is a v8 TextureSource),
    // it's the legacy positional call -- rewrite it as ({source, frame}).
    // -------------------------------------------------------------------------
    if (PIXI.Texture && PIXI.TextureSource && !PIXI.Texture.__compatWrapped) {
        const RealTexture = PIXI.Texture;
        const isV8TextureSource = (v) => {
            if (!v || typeof v !== "object") return false;
            // v8 TextureSource and subclasses; presence of `.uploadMethodId` or
            // a `.resource` plus the v8-specific `.style` is a strong signal.
            return (
                v instanceof PIXI.TextureSource ||
                (PIXI.ImageSource && v instanceof PIXI.ImageSource) ||
                (PIXI.CanvasSource && v instanceof PIXI.CanvasSource) ||
                (PIXI.VideoSource && v instanceof PIXI.VideoSource)
            );
        };
        const isLegacyBaseTexture = (v) => {
            if (!v || typeof v !== "object") return false;
            // Our shim sets _textureSource; native v8 doesn't have BaseTexture.
            // Also accept anything whose `.source` is a v8 TextureSource.
            return (
                "_textureSource" in v ||
                isV8TextureSource(v) ||
                (isV8TextureSource(v.source) && "resource" in v)
            );
        };
        const TextureCompatWrapper = function(arg0, frame) {
            // BaseTexture has a .source getter too. Check it before the v8
            // options form, otherwise positional frames are silently ignored.
            if (isLegacyBaseTexture(arg0)) {
                const source = arg0.source || arg0._textureSource || null;
                const opts = { source: source, dynamic: true };
                if (frame) opts.frame = frame;
                return Reflect.construct(
                    RealTexture, [opts], new.target || TextureCompatWrapper
                );
            }
            // Already an options-style call (or undefined): forward as-is.
            if (
                arg0 == null ||
                isV8TextureSource(arg0) ||
                (typeof arg0 === "object" && ("source" in arg0 || "label" in arg0))
            ) {
                return Reflect.construct(
                    RealTexture, arguments, new.target || TextureCompatWrapper
                );
            }
            // Fallback: forward verbatim and let v8 complain.
            return Reflect.construct(
                RealTexture, arguments, new.target || TextureCompatWrapper
            );
        };
        // Preserve prototype chain so instanceof and methods work.
        TextureCompatWrapper.prototype = RealTexture.prototype;
        // Copy static properties (Texture.WHITE, Texture.EMPTY, Texture.from, ...).
        for (const k of Reflect.ownKeys(RealTexture)) {
            if (k === "prototype" || k === "length" || k === "name") continue;
            try {
                Object.defineProperty(
                    TextureCompatWrapper, k,
                    Object.getOwnPropertyDescriptor(RealTexture, k)
                );
            } catch (e) {}
        }
        TextureCompatWrapper.__compatWrapped = true;
        TextureCompatWrapper.__real = RealTexture;
        PIXI.Texture = TextureCompatWrapper;
    }

    // Some v5 plugins replace texture.frame and increment _updateID directly.
    // v8 removed that counter and needs explicit UV/view invalidation. Only an
    // explicit legacy counter write takes this path; ordinary v8 updates stay native.
    if (_isV8Pixi && PIXI.Texture && !("_updateID" in PIXI.Texture.prototype)) {
        Object.defineProperty(PIXI.Texture.prototype, "_updateID", {
            configurable: true,
            get() { return this.__reactorUpdateID || 0; },
            set(value) {
                this.__reactorUpdateID = value;
                if (this.destroyed || !this.source || !this.frame) return;
                this.noFrame = false;
                if (!this.trim && !this.rotate) this.orig = this.frame;
                PIXI.Texture.prototype.update.call(this);
            }
        });
    }

    // -------------------------------------------------------------------------
    // v8 removed PIXI.Texture.baseTexture (replaced by Texture.source, with the
    // raw HTMLCanvasElement/HTMLImageElement now at source.resource). Legacy MZ
    // plugins like PSYCHRONIC_RaveLighting still read back the underlying raw
    // resource every frame via `texture.baseTexture.resource.source` so they
    // can ctx.drawImage() it into their own 2D canvas (tone overlay, light
    // holes, etc.). Without this getter, that read throws a TypeError each
    // frame and the plugin's effect silently doesn't render.
    //
    // The returned shim exposes the v5/v6/v7 surface (.resource.source,
    // .source, width/height, scaleMode, mipmap, valid, update()) backed by the
    // v8 TextureSource we already wrap. Memoized per-Texture instance so we
    // don't allocate a new shim per access.
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // v8 removed PIXI.Texture.valid (v5/6/7 boolean: true when baseTexture is
    // loaded and usable). Plugins like PSYCHRONIC_RaveLighting use it as the
    // gate for "did my texture build correctly?" and silently substitute
    // PIXI.Texture.WHITE on falsy. Without this getter, every legitimate v8
    // Texture returns `undefined` for `.valid`, which is falsy -- so the
    // plugin's gorgeous radial-gradient light textures get replaced with a
    // 16x16 white square every frame, making lights effectively invisible.
    //
    // Match v5/6/7 semantics: valid = the texture has a source AND that source
    // isn't destroyed (v8's source has a `.destroyed` flag).
    // -------------------------------------------------------------------------
    if (
        PIXI.Texture &&
        PIXI.TextureSource &&
        PIXI.Texture.prototype &&
        !Object.getOwnPropertyDescriptor(PIXI.Texture.prototype, "valid")
    ) {
        Object.defineProperty(PIXI.Texture.prototype, "valid", {
            configurable: true,
            get: function() {
                const src = this.source;
                if (!src) return false;
                if (src.destroyed) return false;
                return true;
            }
        });
    }

    // v8 SHIPS its own `baseTexture` getter on Texture.prototype that returns
    // `this.source` directly (i.e. the v8 TextureSource) and emits a console
    // deprecation warning. That's WRONG for our legacy callers, which read
    // `texture.baseTexture.resource.source` expecting the raw canvas/image.
    // With v8's getter, `texture.baseTexture` is a TextureSource, so
    // `.resource` is the canvas (correct), but `.resource.source` is
    // `canvas.source` -- undefined for HTMLCanvasElement -- and ctx.drawImage
    // throws "The provided value is not of type HTMLCanvasElement...".
    //
    // We FORCE-OVERRIDE with our shim regardless of any existing descriptor.
    // Configurable: true is required on the original so this defineProperty
    // succeeds; v8 ships it as configurable so this works.
    if (
        PIXI.Texture &&
        PIXI.TextureSource &&
        PIXI.Texture.prototype
    ) {
        try {
            // One shim per TextureSource (WeakMap): building a fresh proxy
            // object on every `.baseTexture` access allocated garbage on
            // per-frame legacy paths. Every property that can change reads
            // through a getter, so the memoized shim always reflects the
            // source's CURRENT state (including a rebuilt src.resource).
            const baseTextureShims = new WeakMap();
            Object.defineProperty(PIXI.Texture.prototype, "baseTexture", {
                configurable: true,
                get: function() {
                    const src = this.source;
                    if (!src) return null;
                    const memoized = baseTextureShims.get(src);
                    if (memoized) return memoized;
                    // Setters forward assignments back to the v8 TextureSource
                    // so legacy MZ plugins that do
                    //   videoTexture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST
                    //   videoTexture.baseTexture.autoUpdate = false
                    // actually take effect. Without these setters the writes
                    // land on the disposable proxy and are lost; on v5/v6/v7
                    // those plugin lines did mutate the real BaseTexture.
                    const shim = {
                        source: src,
                        resource: {
                            get source() { return src.resource || src; },
                            get data() { return ArrayBuffer.isView(src.resource) ? src.resource : undefined; },
                            update() { src.update(); }
                        },
                        get scaleMode() { return src.scaleMode; },
                        set scaleMode(v) {
                            rrSetSourceStyle(src, v);
                        },
                        get mipmap() { return src.autoGenerateMipmaps; },
                        set mipmap(v) {
                            rrSetSourceStyle(src, undefined, v);
                        },
                        get wrapMode() {
                            return src.addressMode;
                        },
                        set wrapMode(v) {
                            try { src.addressMode = rrWrapMode(v); src.style && src.style.update && src.style.update(); } catch (e) {}
                        },
                        setStyle(scaleMode, mipmap) {
                            rrSetSourceStyle(src, scaleMode, mipmap);
                            return this;
                        },
                        get autoUpdate() {
                            return "autoUpdate" in src ? src.autoUpdate : undefined;
                        },
                        set autoUpdate(v) {
                            if ("autoUpdate" in src) src.autoUpdate = v;
                        },
                        get valid() {
                            return !!(src && !src.destroyed && src.resource);
                        },
                        get width() { return src.width; },
                        get height() { return src.height; },
                        dispose() { if (src.unload) src.unload(); },
                        update: function() {
                            // Deliberately NOT deferred. Plugins that reach a
                            // source through texture.baseTexture are managing
                            // it themselves and may draw into it and then
                            // immediately do their own GL work or read it
                            // back; a deferred upload would hand them a
                            // texture that has not been sent yet. The measured
                            // cost was entirely in Bitmap.drawText/blt, which
                            // go through the BaseTexture shim, so keeping this
                            // path immediate costs nothing.
                            if (src && typeof src.update === "function") {
                                src.update();
                            }
                        }
                    };
                    baseTextureShims.set(src, shim);
                    return shim;
                }
            });
        } catch (e) {
            console.warn(
                "pixi_compat: failed to install baseTexture compat getter",
                e
            );
        }
    }

    // -------------------------------------------------------------------------
    // v8 changed what Texture.update() means, and the change is silent.
    //
    // In v5/v6/v7 it was "push this texture to the GPU":
    //
    //     update() {
    //         if (this.baseTexture.resource) this.baseTexture.resource.update();
    //         this.onBaseTextureUpdated(this.baseTexture);
    //     }
    //
    // In v8 it only recomputes UVs and emits; v8's own docstring says "if you
    // have modified this texture's source, you must separately call
    // texture.source.update()". Any plugin that wraps a canvas it draws into
    // -- an offscreen renderer, a procedural texture, a lightmap -- calls
    // texture.update() every frame and is entitled to expect the picture to
    // arrive. On v8 it never does, and nothing throws.
    //
    // The size half of it is worse than the pixels half. TextureSource.update()
    // is where a canvas's *current* dimensions are read back off the element,
    // so a texture built from a canvas before that canvas is resized is stuck
    // at whatever it measured then -- for a bare document.createElement, the
    // 300x150 HTML default. mz3d builds its PIXI texture in setup() and sizes
    // its babylon canvas afterwards, so its entire 3D view was a blank
    // 300x150 patch in the corner of the screen.
    //
    // This is applied per texture rather than to Texture.prototype, and that
    // is not fastidiousness -- the prototype version breaks the renderer.
    //
    // v8's Texture subscribes to its source's "resize" event with update()
    // itself, and CanvasSource.resize() emits that event from inside
    // TextureSource.resize(), BEFORE it has resized the canvas element to
    // match. A prototype-wide version therefore runs in the middle of every
    // resize, reads a canvas that has not been updated yet, and resizes the
    // source straight back to the size it was leaving. The renderer's own view
    // is a Texture over a CanvasSource, so `Graphics.resize` silently did
    // nothing: the canvas element became 1280x720, the render target stayed at
    // PIXI's default 800x600, and the game drew into the bottom-left corner of
    // its own canvas. Nothing threw and every DOM measurement read correctly.
    //
    // Scoping it to textures Reactor hands out keeps PIXI's internals on stock
    // behaviour, where the resize ordering is theirs to know about.
    // -------------------------------------------------------------------------
    function makeCanvasTextureSelfUpdating(texture) {
        if (!texture || texture.__reactorUploadsSource) return texture;
        // v8's Sprite only tracks a texture flagged `dynamic`. Without it the
        // sprite bakes in whatever the canvas measured when the sprite was
        // built and never grows, so the picture arrives correctly and is drawn
        // at 300x150 in a corner. The video path below sets this for the same
        // reason; a canvas is the same situation with a different source.
        try { texture.dynamic = true; } catch (e) {}
        let updating = false;
        try {
            texture.update = function() {
                const src = this.source;
                // Re-entrancy: our own src.update() resizes, which emits
                // "resize", which lands back here. The inner pass has nothing
                // left to do.
                if (src && typeof src.update === "function" && !updating) {
                    updating = true;
                    try {
                        src.update();
                    } catch (e) {
                        // A destroyed or half-built source must not take down
                        // the caller's frame; the UV work still has to happen.
                    } finally {
                        updating = false;
                    }
                }
                return PIXI.Texture.prototype.update.apply(this, arguments);
            };
            texture.__reactorUploadsSource = true;
        } catch (e) {
            console.warn("pixi_compat: failed to install canvas Texture.update compat", e);
        }
        return texture;
    }

    // Static factory methods used by legacy MZ plugins (PSYCHRONIC_RaveLighting,
    // etc.) to create BaseTextures from canvases/images. Just construct via
    // the shim if not already provided by the running PIXI.
    // Procedural fog/noise plugins (Hendrix 3D Light and Shadow) use the
    // removed buffer factories. Keep their typed array as the GPU resource:
    // converting it to a canvas would lose float precision and live updates.
    if (_isV8Pixi && PIXI.BufferImageSource && PIXI.BaseTexture && !PIXI.BaseTexture.fromBuffer) {
        PIXI.BaseTexture.fromBuffer = function(buffer, width, height, options) {
            options = options || {};
            buffer = buffer || new Float32Array(width * height * 4);
            const floating = buffer instanceof Float32Array;
            const resolution = options.resolution || 1;
            const scale = options.scaleMode;
            const wrap = options.wrapMode;
            const alpha = options.alphaMode;
            const source = new PIXI.BufferImageSource({
                resource: buffer, width: width / resolution, height: height / resolution, resolution,
                format: typeof options.format === "string" ? options.format : floating ? "rgba32float" : "rgba8unorm",
                scaleMode: scale === 1 ? "linear" : scale === 0 || scale == null ? "nearest" : scale,
                addressMode: wrap === 10497 ? "repeat" : wrap === 33648 ? "mirror-repeat" : wrap === 33071 || wrap == null ? "clamp-to-edge" : wrap,
                alphaMode: alpha === 1 ? "premultiply-alpha-on-upload" : alpha === 2 ? "premultiplied-alpha" : alpha === 0 || alpha == null ? "no-premultiply-alpha" : alpha,
                autoGenerateMipmaps: !!options.mipmap
            });
            source.__reactorLegacyBuffer = true;
            return new PIXI.BaseTexture(source, { scaleMode: source.scaleMode, mipmap: source.autoGenerateMipmaps });
        };
    }
    // The v8 GL buffer uploader reads logical dimensions. A legacy buffer's
    // resolution changes its display size, never the number of stored pixels.
    const bufferUpload = PIXI.glUploadBufferImageResource;
    if (_isV8Pixi && bufferUpload && !bufferUpload.__reactorBufferPixels) {
        const upload = bufferUpload.upload;
        bufferUpload.upload = function(source) {
            if (source.__reactorLegacyBuffer && (source.width !== source.pixelWidth || source.height !== source.pixelHeight)) {
                const pixels = Object.create(source);
                Object.defineProperties(pixels, { width: { value: source.pixelWidth }, height: { value: source.pixelHeight } });
                const args = Array.from(arguments); args[0] = pixels;
                return upload.apply(this, args);
            }
            return upload.apply(this, arguments);
        };
        bufferUpload.__reactorBufferPixels = true;
    }
    if (PIXI.Texture && !PIXI.Texture.fromBuffer && PIXI.BaseTexture && PIXI.BaseTexture.fromBuffer) {
        PIXI.Texture.fromBuffer = function(buffer, width, height, options) {
            return new PIXI.Texture(PIXI.BaseTexture.fromBuffer(buffer, width, height, options));
        };
    }
    if (PIXI.BaseTexture && !PIXI.BaseTexture.from) {
        PIXI.BaseTexture.from = function(resource, options) {
            return new PIXI.BaseTexture(resource, options);
        };
    }
    if (PIXI.BaseTexture && !PIXI.BaseTexture.fromCanvas) {
        PIXI.BaseTexture.fromCanvas = function(canvas, scaleMode) {
            return new PIXI.BaseTexture(canvas, { scaleMode: scaleMode });
        };
    }
    if (PIXI.BaseTexture && !PIXI.BaseTexture.fromImage) {
        PIXI.BaseTexture.fromImage = function(image, options) {
            return new PIXI.BaseTexture(image, options);
        };
    }

    // A video's metadata can arrive before its first decoded frame. PIXI's
    // normal uploader then records the new dimensions after a failed video
    // upload, leaving the GPU's old 1x1 allocation in place. Every subsequent
    // texSubImage2D overflows it. Keep allocation and bookkeeping in agreement
    // until HAVE_CURRENT_DATA, including when a legacy plugin empties src.
    if (_isV8Pixi && PIXI.glUploadVideoResource && !PIXI.glUploadVideoResource.__reactorFrameReady) {
        const upload = PIXI.glUploadVideoResource.upload;
        PIXI.glUploadVideoResource.upload = function(source, texture, gl, webGLVersion, targetOverride, ...rest) {
            const video = source.resource;
            if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
                if (texture.width !== source.pixelWidth || texture.height !== source.pixelHeight) {
                    gl.texImage2D(targetOverride ?? texture.target, 0, texture.internalFormat,
                        source.pixelWidth, source.pixelHeight, 0, texture.format, texture.type, null);
                }
                return;
            }
            return upload.call(this, source, texture, gl, webGLVersion, targetOverride, ...rest);
        };
        PIXI.glUploadVideoResource.__reactorFrameReady = true;
    }

    // A picture the engine had unpacked off the main thread (Bitmap._decodeInBackground) goes up from those
    // pixels the first time; any later upload (a lost context, a texture let go while idle) reads its <img>.
    if (_isV8Pixi && PIXI.glUploadImageResource && !PIXI.glUploadImageResource.__reactorDecoded) {
        const upload = PIXI.glUploadImageResource.upload;
        PIXI.glUploadImageResource.upload = function(source, ...rest) {
            const held = source.__rrDecoded;
            if (!held) return upload.call(this, source, ...rest);
            try {
                return upload.call(this, Object.create(source, { resource: { value: held.decoded } }), ...rest);
            } finally {
                Bitmap.releaseDecoded(source, true);
            }
        };
        PIXI.glUploadImageResource.__reactorDecoded = true;
    }

    // -------------------------------------------------------------------------
    // v8: PIXI.Texture.from(htmlVideoElement) auto-detects video via
    // VideoSource.test() and constructs a VideoSource with default options,
    // which include autoPlay:true. Legacy MZ video plugins
    // (PSYCHRONIC_VideoOverlay, PSYCHRONIC_VideoParallaxMZ) drive play() and
    // load() manually -- the auto-load + auto-play in VideoSource races with
    // the plugin's own video.load()/video.play() calls, producing
    // "play() interrupted by load()" errors and a never-playing video.
    //
    // Intercept HTMLVideoElement only and construct VideoSource with
    // autoPlay:false (plugin owns playback) but autoLoad:true (so VideoSource's
    // play/pause/canplay listeners are registered -- _onPlayStart drives the
    // per-frame texture update once the plugin calls play()).
    //
    // The same wrapper carries the canvas case below. It is guarded on
    // Texture.from alone rather than on VideoSource, because the canvas half
    // has nothing to do with video and must not be lost with it.
    // -------------------------------------------------------------------------
    if (PIXI.Texture && PIXI.Texture.from && !PIXI.Texture.__videoFromWrapped) {
        const _origTextureFrom = PIXI.Texture.from.bind(PIXI.Texture);
        PIXI.Texture.from = function(source, skipCache) {
            if (PIXI.VideoSource &&
                typeof HTMLVideoElement !== "undefined" &&
                source instanceof HTMLVideoElement) {
                const videoSource = new PIXI.VideoSource({
                    resource: source,
                    width: 1,
                    height: 1,
                    autoLoad: true,
                    autoPlay: false,
                    updateFPS: 0
                });
                // dynamic:true tells Sprite to attach an "update" listener so
                // it re-evaluates bounds when the video source resizes. Without
                // it, sprites bake in scale at construction time (when video
                // is still 1x1) and never react when video metadata arrives.
                const tex = new PIXI.Texture({ source: videoSource, dynamic: true });
                videoSource.on("error", (e) => {
                    const directSource = source.getAttribute && source.getAttribute("src");
                    const childSource = source.querySelector && source.querySelector('source[src]:not([src=""])');
                    if ((directSource === null || directSource === "") && !childSource) return;
                    console.error("pixi_compat: VideoSource error", e, source.error);
                });
                return tex;
            }
            const tex = _origTextureFrom(source, skipCache);
            // A canvas handed to Texture.from is one the caller intends to
            // draw into -- an offscreen renderer, a procedural texture, a
            // lightmap -- so it gets the v5-era contract restored on it. See
            // makeCanvasTextureSelfUpdating above for what that is and why it
            // is per texture rather than on the prototype.
            if (isDrawableCanvas(source)) {
                return makeCanvasTextureSelfUpdating(tex);
            }
            return tex;
        };
        PIXI.Texture.__videoFromWrapped = true;
    }

    function isDrawableCanvas(source) {
        if (!source) return false;
        if (typeof HTMLCanvasElement !== "undefined" &&
            source instanceof HTMLCanvasElement) return true;
        if (typeof OffscreenCanvas !== "undefined" &&
            source instanceof OffscreenCanvas) return true;
        return false;
    }

    // -------------------------------------------------------------------------
    // v8 Sprite.set texture re-applies _width/_height ONCE at assignment time,
    // but does NOT re-apply them when the underlying source later resizes (e.g.,
    // VideoSource learning videoWidth/videoHeight from metadata). For legacy
    // plugin patterns like:
    //   const sprite = new Sprite(videoTexture);
    //   sprite.width = Graphics.width;
    // ...the assignment runs while texture.orig is still 1x1, so scale = 816/1.
    // When VideoSource later resizes texture.orig to 1280x720, the texture
    // emits "update" but Sprite only recalculates bounds, leaving the giant
    // scale baked in -> sprite renders 1,000,000+ pixels wide off-screen.
    //
    // Wrap Sprite's texture setter so we also attach a listener that re-runs
    // _setWidth/_setHeight against the new orig whenever orig changes. Only
    // active for dynamic textures (videos, render textures), so static image
    // sprites pay nothing.
    // -------------------------------------------------------------------------
    if (PIXI.Sprite && PIXI.Sprite.prototype &&
        !PIXI.Sprite.prototype.__videoCompatTexturePatched) {
        const origDesc = Object.getOwnPropertyDescriptor(
            PIXI.Sprite.prototype, "texture"
        );
        if (origDesc && typeof origDesc.set === "function") {
            const origSet = origDesc.set;
            const origGet = origDesc.get;
            Object.defineProperty(PIXI.Sprite.prototype, "texture", {
                configurable: true,
                get: origGet,
                set: function(value) {
                    // Re-assigning the texture a sprite already has must stay
                    // free. v8's own setter returns early in that case, but
                    // only after this wrapper has unhooked and re-hooked its
                    // "update" listener -- and every canvas texture Reactor
                    // hands out is dynamic (makeCanvasTextureSelfUpdating), so
                    // sprites sharing one texture pile listeners onto it and
                    // each off() walks all of them. Measured with ~3000
                    // sprites on one canvas texture: ~105 us per same-value
                    // assignment, ~300 ms a frame for a plugin re-dressing a
                    // sprite pool.
                    if (value && value === this._texture) return;
                    if (this._videoCompatTexHandler &&
                        this._texture && this._texture.dynamic) {
                        this._texture.off(
                            "update", this._videoCompatTexHandler, this
                        );
                    }
                    this._videoCompatTexHandler = null;
                    origSet.call(this, value);
                    if (value && value.dynamic) {
                        const self = this;
                        let lastOrigW = value.orig ? value.orig.width : 0;
                        let lastOrigH = value.orig ? value.orig.height : 0;
                        self._videoCompatTexHandler = function() {
                            const tex = self._texture;
                            if (!tex || !tex.orig) return;
                            const w = tex.orig.width, h = tex.orig.height;
                            if (w === lastOrigW && h === lastOrigH) return;
                            lastOrigW = w; lastOrigH = h;
                            if (self._width &&
                                typeof self._setWidth === "function") {
                                self._setWidth(self._width, w);
                            }
                            if (self._height &&
                                typeof self._setHeight === "function") {
                                self._setHeight(self._height, h);
                            }
                        };
                        value.on("update", self._videoCompatTexHandler, self);
                    }
                }
            });
            PIXI.Sprite.prototype.__videoCompatTexturePatched = true;
            compatLog("pixi_compat: installed Sprite texture-resize re-apply " +
                "for dynamic textures (video metadata propagation)");
        }
    }

    // -------------------------------------------------------------------------
    // v8: a destroyed sprite (Sprite.destroy() nulls `_gpuData`) that is still
    // referenced by some parent's `children` array crashes during render at
    // `SpritePipe._getGpuSprite`: `sprite._gpuData[uid]` -> "Cannot read
    // properties of null".
    //
    // The supposed invariant is that destroy() detaches the sprite via
    // Container.destroy -> removeFromParent. Some MZ plugin patterns leak past
    // this:
    //   - Mutating `parent.children.sort(...)` after addChild without going
    //     through Container.addChild (PSYCHRONIC_GifAnimationMZ does this).
    //   - Destroying a sprite during a parent's child-iteration so the splice
    //     and the for-loop counter disagree.
    //   - Holding refs across scene transitions and calling destroy() on a
    //     sprite whose original parent (an older Spriteset's tilemap) is
    //     itself already destroyed.
    //
    // Guard SpritePipe.addRenderable to skip and log once per offending sprite
    // class. This prevents the hard crash and surfaces the offender so we can
    // fix the source later, without modifying plugin files.
    // -------------------------------------------------------------------------
    // Helpers shared by SpritePipe + global-bounds guards below. A destroyed
    // v8 Container has its `effects`, `children`, `_position`, `_gpuData` etc.
    // nulled; anything that touches one crashes. `this.destroyed` is the
    // canonical post-destroy flag -- Container.destroy sets it true at the
    // top of the method, before any of the field nulling.
    //
    // Don't extend the check to `_gpuData == null` or `effects == null` as a
    // proxy for "destroyed" -- plain Container subclasses (Scene_Boot, etc.)
    // don't have `_gpuData` at all, so == null matches both undefined and
    // null and we'd false-positive on freshly-constructed scenes.
    const _isDeadDisplay = (obj) => {
        return !obj || obj.destroyed === true;
    };
    // SpritePipe specifically needs `_gpuData` to be present; check both the
    // canonical flag and the field it actually dereferences. Returns a
    // reason string (for the diagnostic) or null for a healthy sprite.
    const _deadSpriteReason = (sprite) => {
        if (!sprite) return "null";
        if (sprite.destroyed === true) return "destroyed";
        if (sprite._gpuData == null) return "gpuData nulled by destroy()";
        // A LIVE sprite whose texture source was destroyed (a shared bitmap
        // destroyed while other sprites still reference it) crashes
        // GlTextureSystem.bind reading the nulled style -> the whole render
        // pass aborts -> black screen. Treat it as unrenderable and let the
        // warning surface the offender.
        const tex = sprite.texture;
        if (tex && (!tex.source || tex.source.destroyed === true || !tex.source.style)) {
            const label = (tex.source && tex.source.label) || tex.label || "(unlabeled)";
            return "texture source destroyed [" + label + "]";
        }
        return null;
    };
    const _isDeadSprite = (sprite) => _deadSpriteReason(sprite) != null;
    const _warnedDestroyKeys = Object.create(null);
    const _describeDisplay = (obj) => {
        if (!obj) return "(null)";
        const c = obj.constructor;
        if (!c) return "(no-ctor)";
        // Wrapped MZ classes set __origName; PIXI/plain classes use .name.
        return c.__origName || c.name || "(anonymous)";
    };
    const _describeParentChain = (obj) => {
        const chain = [];
        let cur = obj && obj.parent;
        for (let i = 0; i < 6 && cur; i++) {
            chain.push(_describeDisplay(cur));
            cur = cur.parent;
        }
        return chain.length ? chain.join(" < ") : "(no parent)";
    };
    const _warnDestroyedOnce = (obj, fnName, reason) => {
        const ctor = _describeDisplay(obj);
        const key = fnName + ":" + ctor;
        if (_warnedDestroyKeys[key]) return;
        _warnedDestroyKeys[key] = true;
        // A destroyed CANVAS source is the window-chrome churn pattern:
        // plugins destroy and recreate a drawn bitmap in one pass, and the
        // part sprites hold the dead canvas for a frame before they are
        // reassigned. The skip covers it and nothing stays wrong on screen,
        // so it reports on the debug channel; a destroyed sprite, nulled GPU
        // data, or a dead file texture is a real leak and stays a warning.
        const benign = /^texture source destroyed \[canvas /.test(reason || "");
        (benign ? console.debug : console.warn)("pixi_compat: " + fnName +
            " skipped destroyed/orphan display (class=" + ctor +
            ", reason=" + (reason || "destroyed") +
            ", parents=" + _describeParentChain(obj) +
            "). Suppressing further reports for this class. " +
            "Root cause is a destroy() leak in plugin/MZ code.");
    };
    if (PIXI.SpritePipe && PIXI.SpritePipe.prototype &&
        !PIXI.SpritePipe.prototype.__destroyedSpriteGuarded) {
        const origAdd = PIXI.SpritePipe.prototype.addRenderable;
        const origUpdate = PIXI.SpritePipe.prototype.updateRenderable;
        const origValidate = PIXI.SpritePipe.prototype.validateRenderable;
        PIXI.SpritePipe.prototype.addRenderable = function(sprite, instructionSet) {
            const deadReason = _deadSpriteReason(sprite);
            if (deadReason) {
                _warnDestroyedOnce(sprite, "SpritePipe.addRenderable", deadReason);
                return;
            }
            return origAdd.call(this, sprite, instructionSet);
        };
        PIXI.SpritePipe.prototype.updateRenderable = function(sprite) {
            const deadReason = _deadSpriteReason(sprite);
            if (deadReason) {
                _warnDestroyedOnce(sprite, "SpritePipe.updateRenderable", deadReason);
                return;
            }
            // A sprite asked to update that no batch holds (taken off the display list and put back, or shown again,
            // between two builds of the list): PIXI reads its batcher, finds none and the game stops ("Cannot read
            // properties of null (reading 'updateElement')", North Haven's square, 2026-11-10). It is passed over and
            // the list is built again, which gives it a batch.
            const gpuSprite = this._getGpuSprite ? this._getGpuSprite(sprite) : null;
            if (gpuSprite && !gpuSprite._batcher) {
                const group = sprite.parentRenderGroup || sprite.renderGroup;
                if (group) group.structureDidChange = true;
                return;
            }
            return origUpdate.call(this, sprite);
        };
        PIXI.SpritePipe.prototype.validateRenderable = function(sprite) {
            const deadReason = _deadSpriteReason(sprite);
            if (deadReason) {
                _warnDestroyedOnce(sprite, "SpritePipe.validateRenderable", deadReason);
                return true;
            }
            return origValidate.call(this, sprite);
        };
        PIXI.SpritePipe.prototype.__destroyedSpriteGuarded = true;
        compatLog("pixi_compat: installed SpritePipe destroyed-sprite guard " +
            "(prevents render crash when destroyed sprite still in scene graph)");
    }
    // PIXI v8 core bug: BlendModePipe.popBlendMode indexes the blend stack
    // with `this._activeBlendMode.length` — the LENGTH OF THE MODE STRING —
    // instead of `this._blendModeStack.length`, and throws outright when
    // _activeBlendMode is still undefined (a pipe instantiated mid-frame
    // only gets its prerender initializer from the NEXT frame). The first
    // blend-mode pop of a session (e.g. an enemy collapse effect's additive
    // blend) crashed the render pass: "reading 'length' of undefined" ->
    // aborted render -> permanent black screen.
    if (PIXI.BlendModePipe && PIXI.BlendModePipe.prototype &&
            !PIXI.BlendModePipe.prototype.__popBlendModeFixed) {
        PIXI.BlendModePipe.prototype.popBlendMode = function(instructionSet) {
            if (this._activeBlendMode === undefined) this._activeBlendMode = "normal";
            this._blendModeStack.pop();
            const blendMode =
                this._blendModeStack[this._blendModeStack.length - 1] ?? "normal";
            this.setBlendMode(null, blendMode, instructionSet);
        };
        const originalPushBlendMode = PIXI.BlendModePipe.prototype.pushBlendMode;
        PIXI.BlendModePipe.prototype.pushBlendMode = function(renderable, blendMode, instructionSet) {
            if (this._activeBlendMode === undefined) this._activeBlendMode = "normal";
            return originalPushBlendMode.call(this, renderable, blendMode, instructionSet);
        };
        PIXI.BlendModePipe.prototype.__popBlendModeFixed = true;
        compatLog("pixi_compat: fixed BlendModePipe.popBlendMode stack indexing " +
            "(v8 bug: read _activeBlendMode.length; first blend pop crashed the " +
            "render pass -> black screen after enemy collapse)");
    }
    // FilterSystem._calculateFilterArea -> getFastGlobalBounds ->
    // Container._getGlobalBoundsRecursive crashes on destroyed children too
    // (reads `this.effects.length` at pixi8 ~4977; effects is null after
    // destroy). Same root cause as the SpritePipe guard. Defend by short-
    // circuiting any destroyed display in the recursion.
    if (PIXI.Container && PIXI.Container.prototype &&
        typeof PIXI.Container.prototype._getGlobalBoundsRecursive === "function" &&
        !PIXI.Container.prototype.__destroyedBoundsGuarded) {
        const origBoundsRec = PIXI.Container.prototype._getGlobalBoundsRecursive;
        PIXI.Container.prototype._getGlobalBoundsRecursive = function(
            factorRenderLayers, bounds, currentLayer
        ) {
            if (_isDeadDisplay(this)) {
                _warnDestroyedOnce(this, "Container._getGlobalBoundsRecursive");
                return;
            }
            return origBoundsRec.call(
                this, factorRenderLayers, bounds, currentLayer
            );
        };
        PIXI.Container.prototype.__destroyedBoundsGuarded = true;
    }

    // v8 bug: Sprite.prototype.destroy is NOT idempotent. It calls
    //   super.destroy(options);      // sets this.destroyed = true and returns
    //                                  // early on subsequent calls
    //   if (destroyTexture)
    //     this._texture.destroy(...);  // <-- runs even on 2nd call;
    //                                  //     this._texture was nulled on 1st
    // So a second destroy() throws "Cannot read properties of null (reading
    // 'destroy')".
    //
    // This bites cascading destroys: a Spriteset_Map.destroy walks the
    // tilemap children; if a child sprite was already destroy()'d by a
    // plugin (e.g. PSYCHRONIC_GifAnimationMZ.stopGifAnimation) but
    // somehow remained in the children array, Container.destroy iterates
    // and re-destroys it -> crash.
    //
    // Patch: early-return when `this.destroyed` is already true. Container's
    // early-return makes this safe (super.destroy is a no-op the second
    // time, and our shim skips the code that depends on super doing work).
    if (PIXI.Sprite && PIXI.Sprite.prototype &&
        !PIXI.Sprite.prototype.__destroyIdempotentPatched) {
        const origSpriteDestroy = PIXI.Sprite.prototype.destroy;
        PIXI.Sprite.prototype.destroy = function(options) {
            if (this.destroyed) return;
            return origSpriteDestroy.call(this, options);
        };
        PIXI.Sprite.prototype.__destroyIdempotentPatched = true;
    }

    // v8 race: VideoSource.load() does
    //   const source = this.resource;
    //   ...add listeners...
    //   this.alphaMode = await detectVideoAlphaMode();    // <- async pause
    //   this._load = new Promise((resolve, reject) => {
    //     if (this.isValid) { ... }                       // <- isValid reads
    //   });                                                //    this.resource
    //                                                      //    .videoWidth
    // If the VideoSource is destroyed during the await (very common --
    // Scene_Map.terminate -> VideoOverlayManager.clearAll destroys overlays
    // mid-load), `this.resource` is null when isValid runs and the read of
    // `null.videoWidth` throws an uncaught Promise rejection that the MZ
    // SceneManager surfaces as a fatal error.
    //
    // Make isValid null-safe. Returning false matches the semantic: a source
    // with no resource is not valid.
    if (PIXI.VideoSource && PIXI.VideoSource.prototype &&
        !PIXI.VideoSource.prototype.__isValidNullSafePatched) {
        const desc = Object.getOwnPropertyDescriptor(
            PIXI.VideoSource.prototype, "isValid"
        );
        if (desc && desc.get) {
            const origGet = desc.get;
            Object.defineProperty(PIXI.VideoSource.prototype, "isValid", {
                configurable: true,
                get: function() {
                    if (!this.resource) return false;
                    return origGet.call(this);
                }
            });
            PIXI.VideoSource.prototype.__isValidNullSafePatched = true;
        }
    }

    // -------------------------------------------------------------------------
    // v8: corescript sometimes uses `new Sprite()` as a container (e.g.,
    // Window._clientArea, Window._cursorSprite, Spriteset_Base._baseSprite).
    // In v8, Sprite is a leaf node; child transforms through it don't
    // propagate even though addChild still works with a deprecation warning.
    // We change those call sites to `new PIXI.Container()`, but the existing
    // corescript expects Sprite-style API on them (.move, .setFrame). Add
    // those as compat methods on PIXI.Container.prototype.
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // v8 only: per the v8 migration guide, "leaf nodes no longer allow children"
    // -- Sprite, Mesh, Graphics etc. can no longer be parents. v8's addChild
    // still appends to .children with just a deprecation warn, but the renderer
    // skips iterating them because the render-pipe is "sprite" (leaf), not
    // "container".
    //
    // MZ + many MZ plugins (MOG_BattleCursor's _sprtField1/_sprtField2,
    // BattleCursorSprite, Window child sprites, etc.) treat `new Sprite()` as
    // a container and addChild leaf sprites into it. On v8 those children
    // silently don't render.
    //
    // Migration-guide-compliant fix: when addChild/addChildAt is called on a
    // Sprite, transparently promote it to render as a Container by swapping
    // its renderPipeId. v8 will then iterate its children on render. The
    // Sprite's own texture (if any) is no longer drawn -- but MZ doesn't use
    // texture+children Sprites; everything is either container-only OR leaf.
    // Subclasses (Sprite_Battler, BattleCursorSprite, etc.) inherit this.
    // -------------------------------------------------------------------------
    // After reading v8's actual implementation: Sprite's collectRenderablesSimple
    // (pixi.js:12259) already iterates `this.children` after drawing its own
    // texture. So children of Sprites DO render in v8 -- the "leaf nodes can't
    // have children" warning is just a deprecation notice, not a behavior
    // change for the current version. An attempt to swap renderPipeId from
    // "sprite" to "container" crashed because v8 has no pipe registered under
    // "container" (Container uses its own simpler collect method, not a pipe).
    //
    // We keep only the allowChildren accessor to suppress the deprecation
    // warning spam. Future v8 versions that actually break this behavior will
    // need a different shim -- likely replacing Sprite's collectRenderablesSimple
    // with Container's iterate-only version (sacrificing the sprite's own
    // texture draw for that instance).
    // A v5 sprite can suppress its own quad with an empty instance _render,
    // while keeping children visible (Hendrix's sliced billboards do this).
    // v8's sprite pipe bypasses that method. Collapse only that quad's bounds;
    // keep the normal batch lifecycle and child traversal intact.
    if (_isV8Pixi && PIXI.SpritePipe && !PIXI.SpritePipe.prototype.__rrEmptyRender) {
        const emptyFunctions = new WeakMap(), emptyBounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
        const hiddenQuad = sprite => {
            if (!Object.prototype.hasOwnProperty.call(sprite, "_render") || typeof sprite._render !== "function") return false;
            const fn = sprite._render;
            if (!emptyFunctions.has(fn)) emptyFunctions.set(fn, /^(?:function(?:\s+[\w$]+)?\s*\([^)]*\)|(?:\([^)]*\)|[\w$]+)\s*=>)\s*\{\s*\}$/.test(Function.prototype.toString.call(fn).trim()));
            return emptyFunctions.get(fn);
        };
        const proto = PIXI.SpritePipe.prototype, init = proto._initGPUSprite, update = proto._updateBatchableSprite;
        proto._initGPUSprite = function(sprite) {
            const quad = init.apply(this, arguments);
            if (hiddenQuad(sprite)) quad.bounds = emptyBounds;
            return quad;
        };
        proto._updateBatchableSprite = function(sprite, quad) {
            update.apply(this, arguments);
            if (hiddenQuad(sprite)) quad.bounds = emptyBounds;
        };
        proto.__rrEmptyRender = true;
    }
    if (PIXI.Sprite && PIXI.Sprite.prototype && PIXI.TextureSource) {
        try {
            Object.defineProperty(PIXI.Sprite.prototype, "allowChildren", {
                configurable: true,
                get: function() { return true; },
                set: function(_v) { /* swallow ctor's `false` assignment */ }
            });
            compatLog("pixi_compat: installed Sprite.allowChildren=true getter (suppresses addChild deprecation; v8 children-of-Sprite already render via Sprite.collectRenderablesSimple)");
        } catch (e) {
            console.warn("pixi_compat: failed to install Sprite.allowChildren shim", e);
        }
    }
    if (PIXI.TilingSprite && PIXI.TilingSprite.prototype && PIXI.TextureSource) {
        try {
            Object.defineProperty(PIXI.TilingSprite.prototype, "allowChildren", {
                configurable: true,
                get: function() { return true; },
                set: function(_v) { /* legacy parallax plugins use tiling sprites as parents */ }
            });
            compatLog("pixi_compat: installed TilingSprite.allowChildren=true getter (legacy video parallax children remain supported without v8 deprecation warnings)");
        } catch (e) {
            console.warn("pixi_compat: failed to install TilingSprite.allowChildren shim", e);
        }
    }

    // -------------------------------------------------------------------------
    // v4's geometry classes carried a `copy` method. v5 renamed it and kept
    // deprecation aliases; v6 dropped even those. The rename was not uniform:
    // Point/ObservablePoint/Rectangle got `copyFrom` (read the argument into
    // this), while Matrix got `copyTo` (write this into the argument) -- the
    // old `copy` on Matrix always ran in that opposite direction. Aliasing all
    // four to copyFrom would silently reverse every legacy Matrix copy, so the
    // directions below are taken from v5's own deprecation shims.
    //
    // MV-era plugins still call it: MVNovaLighting's Sprite_Light.refresh does
    // `this.pivot.copy(data.offset)`. That throw lands inside a Spriteset_Map
    // constructor, which the MZGlobalUpgrade wrapper catches and logs -- so
    // boot continues with a half-built spriteset and the next update() dies on
    // a missing overall filter, several frames away from the real cause.
    //
    // Installed only where absent, so a genuine v5 build keeps its own
    // (deprecation-warning) versions.
    // -------------------------------------------------------------------------
    [
        [PIXI.Point, "copyFrom"],
        [PIXI.ObservablePoint, "copyFrom"],
        [PIXI.Rectangle, "copyFrom"],
        [PIXI.Matrix, "copyTo"]
    ].forEach(function(entry) {
        const klass = entry[0];
        const target = entry[1];
        if (!klass || !klass.prototype) return;
        if (typeof klass.prototype.copy === "function") return;
        if (typeof klass.prototype[target] !== "function") return;
        klass.prototype.copy = function(other) {
            return this[target](other);
        };
    });

    // -------------------------------------------------------------------------
    // v8 only: rescue `_position` from plugin clobbering. v8 stores the
    // ObservablePoint used for `container.position` in `this._position`
    // (pixi.js line 7129: `this._position = new ObservablePoint(this, 0, 0)`).
    // Some MZ plugins (e.g. MOG_BattleCursor's BattleCursorSprite ctor:
    //   this._position = {};  this._position.x = 0;  this._position.y = 0;
    // ...) use `_position` as their own custom data struct, REPLACING v8's
    // ObservablePoint with a plain object. After that, `sprite.x = N` writes
    // to a plain field and never triggers v8's transform-dirty notification --
    // localTransform stays NaN and the sprite (plus all descendants) never
    // renders. Confirmed empirically: scale.x reassignment (which IS still
    // an ObservablePoint) restored a battle cursor's localTransform.tx/ty
    // from NaN back to (180, 170) in a single frame.
    //
    // Shim: install an accessor on Container.prototype._position that intercepts
    // assignments. Store the original ObservablePoint in __pixiPositionObservable.
    // When a plain object is assigned, copy its x/y into the observable and
    // trigger _onUpdate to mark the transform dirty.
    // -------------------------------------------------------------------------
    if (PIXI.Container && PIXI.Container.prototype && PIXI.ObservablePoint && PIXI.TextureSource) {
        try {
            Object.defineProperty(PIXI.Container.prototype, "_position", {
                configurable: true,
                get: function() {
                    return this.__pixiPositionObservable;
                },
                set: function(value) {
                    if (value && value instanceof PIXI.ObservablePoint) {
                        // v8 ctor's assignment of a fresh ObservablePoint. Stash.
                        this.__pixiPositionObservable = value;
                        return;
                    }
                    // Plain object assignment from a plugin (MOG_BattleCursor pattern).
                    // If we haven't seen the v8 ObservablePoint yet, this means the
                    // plugin's assignment beat v8's ctor -- create one now.
                    if (!this.__pixiPositionObservable) {
                        this.__pixiPositionObservable = new PIXI.ObservablePoint(this, 0, 0);
                    }
                    // Copy x/y from the plain object into the observable. Anything
                    // else (xOffset, yOffset, etc.) gets glued onto the observable
                    // as additional own properties so plugins can keep reading them.
                    const obs = this.__pixiPositionObservable;
                    if (value && typeof value === "object") {
                        for (const k of Object.keys(value)) {
                            if (k === "x" || k === "y") {
                                obs[k] = value[k];  // triggers observer
                            } else {
                                obs[k] = value[k];  // plain own-property, no observer
                            }
                        }
                    }
                    if (obs._onUpdate) {
                        try { obs._onUpdate(); } catch (e) {}
                    }
                }
            });
            compatLog("pixi_compat: installed Container._position guard (rescues from plugin clobbering, e.g. MOG_BattleCursor's `this._position = {}` pattern)");
        } catch (e) {
            console.warn("pixi_compat: failed to install Container._position guard", e);
        }
    }

    // -------------------------------------------------------------------------
    // v8 only: rescue Container.updateLocalTransform from plugin-clobbered
    // cos/sin cache fields. v8's updateLocalTransform reads `this._cx, _sx,
    // _cy, _sy` (cached cos/sin of `rotation + skew`) and multiplies by scale
    // to compute the local matrix:
    //     lt.a = this._cx * sx;   lt.b = this._sx * sx;
    //     lt.c = this._cy * sy;   lt.d = this._sy * sy;
    // Defaults are (_cx=1, _sx=0, _cy=0, _sy=1) so an unrotated/unskewed
    // sprite gets the identity matrix [sx, 0, 0, sy].
    //
    // Problem: several MZ plugins ALSO use `_cx, _cy, _sx, _sy` as their own
    // instance data field names. MOG_TreasurePopup's TreasureIcons does
    //     this._cx = popupScreenX;   this._cy = popupScreenY;
    //     this._sx = moveSpeedX;     this._sy = -moveSpeedY;
    // ... which silently overwrites v8's cos/sin cache. The next render reads
    // the popup's screen X (e.g. 1021.52) AS A COSINE, multiplies by scale,
    // and produces a localTransform of [1021.52, 0, 736, -1, x, y] -- a wildly
    // skewed and Y-flipped quad that effectively never lands on-screen.
    //
    // The bug was diagnosed by reading lt.a / lt.c / lt.d directly from the
    // sprite, finding they were impossible given the reported scale/rotation,
    // and tracing them back to the plugin's `this._cx = ...` line.
    //
    // Fix: override updateLocalTransform to compute cos/sin fresh from
    // rotation+skew every call instead of trusting the _cx/_sx/_cy/_sy fields.
    // This costs ~4 Math.cos/sin per dirty container per frame (negligible) and
    // makes the four field names available again for any plugin to use as
    // arbitrary data without breaking PIXI rendering.
    //
    // Same family of bug as the existing `_position = {}` clobber from
    // MOG_BattleCursor that's already shimmed below; this is the cos/sin
    // counterpart.
    // -------------------------------------------------------------------------
    if (PIXI.Container && PIXI.Container.prototype && PIXI.TextureSource) {
        try {
            PIXI.Container.prototype.updateLocalTransform = function() {
                const localTransformChangeId = this._didContainerChangeTick;
                if (this._didLocalTransformChangeId === localTransformChangeId) return;
                this._didLocalTransformChangeId = localTransformChangeId;
                const lt = this.localTransform;
                const scale = this._scale;
                const pivot = this._pivot;
                const origin = this._origin;
                const position = this._position;
                const sx = scale._x;
                const sy = scale._y;
                const px = pivot._x;
                const py = pivot._y;
                const ox = origin ? -origin._x : 0;
                const oy = origin ? -origin._y : 0;
                // Compute fresh from rotation+skew, bypassing the clobber-prone
                // _cx/_sx/_cy/_sy cache. Plugin instance data using those names
                // (MOG_TreasurePopup, etc.) is now harmless to v8 rendering.
                const rotation = this._rotation || 0;
                const skewX = (this.skew && this.skew._x) || 0;
                const skewY = (this.skew && this.skew._y) || 0;
                if (rotation === 0 && skewX === 0 && skewY === 0) {
                    // Fast path for the overwhelmingly common unrotated case:
                    // cos=1/sin=0 without four trig calls. On object-heavy
                    // maps this runs for thousands of containers per frame.
                    lt.a = sx;
                    lt.b = 0;
                    lt.c = 0;
                    lt.d = sy;
                } else {
                    const cx = Math.cos(rotation + skewY);
                    const sxComp = Math.sin(rotation + skewY);
                    const cy = -Math.sin(rotation - skewX);
                    const syComp = Math.cos(rotation - skewX);
                    lt.a = cx * sx;
                    lt.b = sxComp * sx;
                    lt.c = cy * sy;
                    lt.d = syComp * sy;
                }
                lt.tx = position._x - (px * lt.a + py * lt.c) + (ox * lt.a + oy * lt.c) - ox;
                lt.ty = position._y - (px * lt.b + py * lt.d) + (ox * lt.b + oy * lt.d) - oy;
            };
            compatLog("pixi_compat: installed Container.updateLocalTransform patch (computes cos/sin fresh from rotation+skew instead of reading clobber-prone _cx/_sx/_cy/_sy cache fields -- rescues MOG_TreasurePopup which uses those names for popup screen coords and movement speed)");
        } catch (e) {
            console.warn("pixi_compat: failed to install Container.updateLocalTransform patch", e);
        }
    }

    if (PIXI.Container && !PIXI.Container.prototype.move) {
        PIXI.Container.prototype.move = function(x, y) {
            this.x = x;
            this.y = y;
        };
    }
    // MZ corescript's Sprite.prototype.update iterates children and calls
    // child.update() on each. The update chain propagates per-frame logic
    // through the scene graph. PIXI.Container does NOT have a .update method
    // natively, so when corescript code uses `new PIXI.Container()` as a
    // container (which we now do for _baseSprite, _clientArea, etc. to fix
    // v8's leaf-node-no-children issue), the update chain dead-ends at those
    // Containers. Shim a Sprite-style update on Container so it iterates and
    // propagates child updates.
    //
    // Only the runtime's own containers do (`__rrUpdatesChildren`, set where
    // the runtime makes one in place of MZ's Sprite). A plugin's own
    // `new PIXI.Container()` (or a PIXI.Sprite, Graphics...) never updated its
    // children under RPG Maker, and a plugin may keep a method named update
    // there that is not the frame's: Hendrix HUD Designer's HUD elements have
    // update(elementData), and the call with nothing stopped the game
    // ("reading 'type'"). A plugin that updates such children itself would
    // also have had them updated twice a frame.
    if (PIXI.Container && !PIXI.Container.prototype.update) {
        PIXI.Container.prototype.update = function() {
            if (this.__rrUpdatesChildren !== true) return;
            // Indexed: runs every frame for every container, and allocates nothing.
            const children = this.children;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                if (child.update) {
                    child.update();
                }
            }
        };
    }
    if (PIXI.Container && !PIXI.Container.prototype.setFrame) {
        PIXI.Container.prototype.setFrame = function(x, y, width, height) {
            // Container has no texture frame; just record for any code that
            // reads it back via Sprite.prototype.setFrame's stored properties.
            if (!this._frame) {
                this._frame = { x: 0, y: 0, width: 0, height: 0 };
            }
            this._frame.x = x;
            this._frame.y = y;
            this._frame.width = width;
            this._frame.height = height;
        };
    }
    // Sprite color manipulation API (setHue/setColorTone/setBlendColor/
    // setBrightness) is sometimes called on container-purpose objects. Stub
    // these on Container.prototype so they don't throw. (ColorFilter itself
    // is a ColorMatrixFilter on v8 and does its job; this only covers calls
    // that land on a plain container.)
    if (PIXI.Container && !PIXI.Container.prototype.setHue) {
        PIXI.Container.prototype.setHue = function(hue) { this._hue = hue; };
    }
    if (PIXI.Container && !PIXI.Container.prototype.setColorTone) {
        PIXI.Container.prototype.setColorTone = function(tone) {
            this._colorTone = tone;
        };
    }
    if (PIXI.Container && !PIXI.Container.prototype.setBlendColor) {
        PIXI.Container.prototype.setBlendColor = function(color) {
            this._blendColor = color;
        };
    }
    if (PIXI.Container && !PIXI.Container.prototype.setBrightness) {
        PIXI.Container.prototype.setBrightness = function(b) {
            this._brightness = b;
        };
    }

    // -------------------------------------------------------------------------
    // 'multiply' and 'screen' are handled natively by v8's WebGL blend-func
    // table (mapWebGLBlendModesToPixi), alongside 'normal' and 'add' -- the
    // four MZ numeric blend modes (0..3) therefore never need a filter.
    // They must NOT be registered as BlendMode extensions: registration forces
    // BlendModePipe down the BlendModeFilter path, and that filter requires
    // `useBackBuffer: true` on the renderer -- which we keep OFF because the
    // back-buffer copy discards Effekseer's post-render GL draws. With the
    // back buffer off, PIXI skips the filter (per-frame "Blend filter requires
    // backBuffer" warnings) and the sprite draws with 'normal' blending, so a
    // multiply/screen overlay covers the scene as an opaque dark quad instead
    // of blending (e.g. Hendrix parallax collision overlay blacking out the
    // whole screen).
    //
    // 'overlay' has no native GL blend func, so it does still need the filter
    // route. We register only that one, with the same shader formula as PIXI's
    // official advanced-blend-modes package (Porter-Duff over-composite
    // combined with the overlay operator). Note it can only take effect when
    // the renderer runs with useBackBuffer enabled; otherwise PIXI skips it.
    // -------------------------------------------------------------------------
    if (
        PIXI.BlendModeFilter &&
        PIXI.extensions &&
        PIXI.ExtensionType &&
        PIXI.ExtensionType.BlendMode
    ) {
        const registerBlendMode = (name, glMain, gpuMain) => {
            const klass = class extends PIXI.BlendModeFilter {
                constructor() {
                    super({
                        gl:  { functions: "", main: glMain  },
                        gpu: { functions: "", main: gpuMain }
                    });
                }
            };
            klass.extension = {
                name: name,
                type: PIXI.ExtensionType.BlendMode
            };
            PIXI.extensions.add(klass);
            // Smoke test: instantiate once now so any shader-template syntax
            // error surfaces at startup, not later inside a render frame
            // (where it can fail silently and the sprite just doesn't draw).
            try {
                const probe = new klass();
                compatLog(
                    "pixi_compat: blend mode '" + name + "' instantiates OK",
                    "(resources:", Object.keys(probe.resources || {}).join(",") + ")"
                );
                if (probe.destroy) {
                    try { probe.destroy(); } catch (e) {}
                }
            } catch (e) {
                console.error(
                    "pixi_compat: blend mode '" + name + "' FAILED to instantiate",
                    e
                );
            }
        };
        registerBlendMode(
            "overlay",
            "vec3 oResult = mix(2.0 * back.rgb * front.rgb, 1.0 - 2.0 * (1.0 - back.rgb) * (1.0 - front.rgb), step(0.5, back.rgb));\nfinalColor = vec4(back.rgb * (1.0 - front.a) + oResult * front.a, blendedAlpha);",
            "let oResult: vec3<f32> = mix(2.0 * back.rgb * front.rgb, vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - back.rgb) * (vec3<f32>(1.0) - front.rgb), step(vec3<f32>(0.5), back.rgb));\nout = vec4<f32>(back.rgb * (1.0 - front.a) + oResult * front.a, blendedAlpha);"
        );
        compatLog("pixi_compat: registered advanced blend mode (overlay); multiply/screen use the native GL blend funcs");
    } else {
        console.warn(
            "pixi_compat: cannot register advanced blend modes -- missing PIXI APIs:",
            "BlendModeFilter=", !!PIXI.BlendModeFilter,
            "extensions=", !!PIXI.extensions,
            "ExtensionType.BlendMode=", !!(PIXI.ExtensionType && PIXI.ExtensionType.BlendMode)
        );
    }

    // -------------------------------------------------------------------------
    // v8: getBounds() returns a Bounds object; v5-v7 returned a Rectangle.
    // Plugins call getBounds().contains(x, y) for hit tests (e.g. LeTBS
    // TBSEntity.isMouseOverMe). Bounds already exposes x/y/width/height;
    // give it Rectangle's contains() so those hit tests keep working.
    if (PIXI.Bounds && PIXI.Bounds.prototype && !PIXI.Bounds.prototype.contains) {
        PIXI.Bounds.prototype.contains = function(x, y) {
            return this.rectangle.contains(x, y);
        };
        compatLog("pixi_compat: added Bounds.contains (v8 getBounds returns Bounds, not Rectangle)");
    }

    // -------------------------------------------------------------------------
    // v8 only: MZGlobalUpgrade auto-wraps every MZ class whose prototype chain
    // contains a PIXI wrapper (Sprite, TilingSprite, Container, ObjectRenderer).
    // Wrapped constructors use Reflect.construct so v8's real class super-chain
    // runs on the actual instance (not an orphan tmp), restoring proper dirty
    // tracking for transforms, animations, and scene-graph updates.
    //
    // PIXISuper detects __pixiInitialized and bails so wrapper-class initialize
    // methods don't try to re-invoke super via the broken copy approach.
    //
    // Must be called AFTER all corescript + plugin scripts have loaded but
    // BEFORE any gameplay class is instantiated (i.e., right before
    // SceneManager.run(Scene_Boot) in Main.onEffekseerLoad).
    // -------------------------------------------------------------------------
    window.MZGlobalUpgrade = function() {
        if (!PIXI.TextureSource) return; // v5/v6/v7 don't need this
        const candidatePixiClasses = [
            PIXI.Sprite,
            PIXI.TilingSprite,
            PIXI.Container,
            PIXI.ObjectRenderer
        ].filter(Boolean);

        const findPixiAncestor = (cls) => {
            if (!cls || !cls.prototype) return null;
            let proto = cls.prototype;
            let depth = 0;
            while (proto && proto !== Object.prototype && depth < 20) {
                for (const pc of candidatePixiClasses) {
                    if (proto === pc.prototype) return pc;
                }
                proto = Object.getPrototypeOf(proto);
                depth++;
            }
            return null;
        };

        const wrapClass = (orig, pixiBase) => {
            const wrapped = function(...args) {
                // An ES5 super call from a plugin's own subclass, `Sprite.call(this, bitmap)` (ULDS),
                // initializes that `this`, as MV's constructor did; building a new instance here left
                // the caller's object with no transform or event emitter.
                if (!new.target && this && typeof this === "object" && this !== window && orig.prototype.isPrototypeOf(this)) {
                    orig.apply(this, args);
                    return this;
                }
                let v8Inst;
                try {
                    v8Inst = Reflect.construct(
                        pixiBase, [], new.target || wrapped
                    );
                } catch (err) {
                    // Some v8 classes require constructor args; fall back to
                    // running the original ctor with `this` as-is.
                    orig.apply(this, args);
                    return this;
                }
                v8Inst.__pixiInitialized = true;
                // v8 Sprite/Container ctors set things like `this.label = "Sprite"`
                // as own instance properties. If an MZ subclass (e.g.,
                // Sprite_Gauge) defines a prototype method with the same name
                // (Sprite_Gauge.prototype.label = function() {...}), the v8-set
                // own property SHADOWS the MZ method -- so `instance.label()`
                // becomes `"Sprite"()` and throws "is not a function".
                //
                // Walk the v8 instance's own keys; for any whose name is also
                // a function on the MZ subclass's prototype, delete the own
                // property so prototype lookup reaches the MZ method.
                try {
                    for (const k of Object.keys(v8Inst)) {
                        if (typeof orig.prototype[k] === "function") {
                            try { delete v8Inst[k]; } catch (e) {}
                        }
                    }
                } catch (e) {}
                try {
                    orig.apply(v8Inst, args);
                } catch (err) {
                    console.error(
                        "MZGlobalUpgrade: orig ctor threw for",
                        orig.name, err
                    );
                }
                // v8 removed automatic per-frame .render(renderer) /
                // ._render(renderer) dispatch on display objects (replaced by
                // the render-pipe system). Legacy MZ custom-render methods
                // like Sprite_Animation.prototype._render (Effekseer drawing)
                // and Tilemap.Layer.prototype.render therefore never fire.
                // v8 still provides per-frame onRender(renderer) callbacks,
                // so install one that bridges to the legacy methods.
                try {
                    const hasMzUnderRender =
                        typeof orig.prototype._render === "function";
                    const hasMzRender =
                        typeof orig.prototype.render === "function" &&
                        // Don't call inherited PIXI.Container.prototype.render
                        // (the renderer's own walker) -- only MZ-own overrides.
                        orig.prototype.render !==
                            (pixiBase.prototype && pixiBase.prototype.render)
                        // ...and never a WindowLayer's. See isWindowLayerClass.
                        && !isWindowLayerClass(orig);
                    if (hasMzUnderRender || hasMzRender) {
                        // Log the first throw per-class so we can diagnose
                        // when MZ legacy renders (Effekseer, UltraMode7) hit
                        // missing v5/6/7 renderer APIs on v8. Silent-catch
                        // would hide the cause of "nothing draws".
                        const className = orig.name || "(anonymous)";
                        v8Inst.onRender = function(renderer) {
                            if (hasMzUnderRender) {
                                try {
                                    this._render(renderer);
                                } catch (e) {
                                    if (!orig.__compatRenderWarned) {
                                        orig.__compatRenderWarned = true;
                                        console.warn(
                                            "pixi_compat: " + className +
                                            "._render(renderer) threw on v8",
                                            "(suppressing further warnings):",
                                            e
                                        );
                                    }
                                }
                            }
                            if (hasMzRender) {
                                try {
                                    this.render(renderer);
                                } catch (e) {
                                    if (!orig.__compatRenderWarned2) {
                                        orig.__compatRenderWarned2 = true;
                                        console.warn(
                                            "pixi_compat: " + className +
                                            ".render(renderer) threw on v8",
                                            "(suppressing further warnings):",
                                            e
                                        );
                                    }
                                }
                            }
                        };
                    }
                } catch (e) {}
                return v8Inst;
            };
            wrapped.prototype = orig.prototype;
            // Tag the wrapper with the original MZ class name so diagnostic
            // shims (e.g. the SpritePipe destroyed-sprite guard) can identify
            // which MZ class an instance came from -- otherwise every wrapped
            // class shows as `wrapped` in stack traces and constructor.name.
            try { wrapped.__origName = orig.name || "(anonymous)"; } catch (e) {}
            // Also preserve the original name as the wrapper's actual .name
            // property. Many MZ plugins gate behavior on
            //   SceneManager._scene.constructor.name === "Scene_Map"
            // or similar -- if every wrapped class reports `"wrapped"` these
            // checks silently fail. Function.name is non-writable-but-configurable
            // by spec, so defineProperty is the right tool here. MOG_TreasurePopup's
            // checkTreasurePopup was the first confirmed casualty (the pickup
            // never reaches the data queue because the scene-name check fails).
            try {
                Object.defineProperty(wrapped, "name", {
                    value: orig.name || "(anonymous)",
                    configurable: true
                });
            } catch (e) {}
            try { wrapped.prototype.constructor = wrapped; } catch (e) {}
            for (const k of Reflect.ownKeys(orig)) {
                if (k === "prototype" || k === "length" || k === "name") {
                    continue;
                }
                try {
                    Object.defineProperty(
                        wrapped, k,
                        Object.getOwnPropertyDescriptor(orig, k)
                    );
                } catch (e) {}
            }
            return wrapped;
        };

        const seen = new WeakSet();
        let wrappedCount = 0;
        for (const name of Object.getOwnPropertyNames(window)) {
            // Reading window.sharedStorage trips Chromium's "Shared Storage
            // API is deprecated" DevTools issue; it can never be a PIXI
            // subclass, so don't touch it.
            if (name === "sharedStorage") continue;
            let cls;
            try { cls = window[name]; } catch (e) { continue; }
            if (typeof cls !== "function" || !cls.prototype) continue;
            if (seen.has(cls)) continue;
            seen.add(cls);
            // An ES6 class (a plugin's `class X extends Sprite`) builds itself through super(), which already
            // reaches the wrapped MZ base; wrapping it would call it without `new`, which a class cannot take.
            try { if (/^class\b/.test(Function.prototype.toString.call(cls))) continue; } catch (e) {}
            const pixiBase = findPixiAncestor(cls);
            if (!pixiBase) continue;
            try {
                const wrapped = wrapClass(cls, pixiBase);
                window[name] = wrapped;
                wrappedCount++;
            } catch (e) {
                console.warn("MZGlobalUpgrade: failed to wrap", name, e);
            }
        }
        // v8 removed updateTransform as a per-frame hook. Window and
        // TilingSprite still need the new onRender callback for cursor pulse,
        // filter area, and texture scrolling. Tilemap drives its complete
        // plugin-wrapped transform once from Tilemap.update instead; running it
        // again while PIXI prepares render groups can split row-layer geometry
        // and transforms across two phases of the same frame.
        const classesWithUpdateTransform = [
            "TilingSprite", "Window"
        ];
        for (const className of classesWithUpdateTransform) {
            const cls = window[className];
            if (!cls || !cls.prototype || !cls.prototype.initialize) continue;
            if (cls.prototype.__onRenderPatched) continue;
            cls.prototype.__onRenderPatched = true;
            const _origInit = cls.prototype.initialize;
            cls.prototype.initialize = function() {
                const ret = _origInit.apply(this, arguments);
                try {
                    this.onRender = function() {
                        try { this.updateTransform(); } catch (e) { /* v8 super may fail */ }
                    };
                } catch (e) {}
                return ret;
            };
        }

        compatLog(
            "MZGlobalUpgrade: wrapped " + wrappedCount +
            " classes for v8 compatibility + onRender hooks installed"
        );

        // UltraMode7 v8 compat (installs Tilemap.Layer.render override that
        // routes to the offscreen-canvas WebGL1 renderer). No-op if UM7 isn't
        // loaded in this project.
        if (typeof window.installUltraMode7V8Compat === "function") {
            try { window.installUltraMode7V8Compat(); }
            catch (e) { console.warn("UltraMode7V8 install threw:", e); }
        }
        if (typeof window.installMz3dCompat === "function") {
            try { window.installMz3dCompat(); }
            catch (e) { console.warn("Mz3dCompat install threw:", e); }
        }
    };
})();

//=============================================================================
// UltraMode7 v8 compatibility module
//=============================================================================
//
// UltraMode7's Tilemap.Layer.prototype.render override calls these v5/v6/v7
// renderer-plugin APIs that are dead stubs on v8:
//   renderer.plugins.um7tilemap, renderer.batch.setObjectRenderer,
//   renderer.shader.bind, renderer.geometry.bind/updateBuffers/draw,
//   renderer.state.set, renderer.texture.bind
// v8 dropped the entire renderer-plugin system.
//
// Compat strategy: monkey-patch UltraMode7's Tilemap.Layer.prototype.render
// from this file (after the plugin loads) so when Mode7 is active, the layer
// is queued for offscreen rendering on a dedicated WebGL1 canvas. Per frame,
// we render all queued layers using UM7's shader + atlas-texture pipeline on
// the offscreen context (raw GL, no PIXI involvement). The offscreen canvas
// is wrapped as a PIXI Sprite and inserted at the bottom of the Tilemap's
// children so characters render on top.
//
// Same architectural pattern as the Effekseer overlay: keep risky raw-GL
// drawing isolated from v8's render pipe by giving it its own context.
//
// Trade-offs vs. an in-pipe v8 Mesh port:
//   + No edits to UltraMode7.js
//   + Avoids the v8 render-pipe interference class of bugs (proven by Effekseer)
//   + UM7's existing shader and vertex layout reused as-is
//   - All UM7 tilemap layers composite as a single 2D plane (no inter-layer Z)
//   - Per-frame texture upload from offscreen canvas to a v8 Sprite
//=============================================================================

(function() {
    if (typeof PIXI === "undefined" || !PIXI.TextureSource) return;

    const compatLog = window.$reactorCompatLog || function() {};

    const ATLAS_SIZE = 2048;
    const HALF_ATLAS = 1024;
    const MAX_TEXTURES = 4; // matches Tilemap.Layer.MAX_GL_TEXTURES

    let initialized = false;
    let initFailed = false;
    let canvas = null;
    let gl = null;
    let program = null;
    const attribLocs = {};
    const uniformLocs = {};
    let atlases = [];          // 4 GL textures, 2048x2048 each
    let atlasLayerTracker = []; // tracks which Tilemap.Layer owns each atlas's contents
    let clearChunk = null;     // Uint8Array(1024*1024*4) for atlas quadrant clears
    let pixiTexture = null;    // PIXI.Texture wrapping our offscreen canvas
    let compositeSprite = null;
    const segmentGLData = new WeakMap(); // Tilemap.Layer -> { segments: [{vbo, ibo, indexCount}] }
    let pendingLayers = [];
    let frameNumber = 0;

    function ensureInit() {
        if (initialized) return true;
        if (initFailed) return false; // don't spam compile errors every frame
        if (typeof UltraMode7 === "undefined") return false;
        if (typeof Tilemap === "undefined" || !Tilemap.Layer) return false;
        if (!window.Graphics || !Graphics._canvas) return false;

        const game = Graphics._canvas;
        canvas = document.createElement("canvas");
        canvas.width = game.width;
        canvas.height = game.height;

        const ctxOpts = { premultipliedAlpha: false, alpha: true, antialias: false };
        gl = canvas.getContext("webgl", ctxOpts) ||
             canvas.getContext("experimental-webgl", ctxOpts);
        if (!gl) {
            console.error("UltraMode7V8: failed to create WebGL1 context on offscreen canvas");
            return false;
        }

        if (!compileShader()) { initFailed = true; return false; }
        // OES_element_index_uint -- WebGL1 only supports UNSIGNED_SHORT indices
        // (max 65535 verts) by default. Mode7 maps with map looping can have
        // 30k+ tiles (= 120k+ verts) so we need the uint-index extension or
        // drawElements wraps the indices at 16-bit boundaries and renders
        // garbage tiles.
        const uintExt = gl.getExtension("OES_element_index_uint");
        if (!uintExt) {
            console.warn("UltraMode7V8: OES_element_index_uint not available; large Mode7 maps (>16384 tiles) will render incorrectly");
        }
        createAtlases();
        clearChunk = new Uint8Array(HALF_ATLAS * HALF_ATLAS * 4);
        initialized = true;
        compatLog("UltraMode7V8: initialized (offscreen canvas " +
            canvas.width + "x" + canvas.height + ", WebGL1, shader compiled, " +
            MAX_TEXTURES + " atlases created)");
        return true;
    }

    function compileShader() {
        // WebGL1 fragment shaders require an explicit precision declaration --
        // PIXI v5/v6/v7's Shader.from() auto-prepends this, but our raw
        // gl.compileShader() path doesn't. UM7's shader source is written
        // without one. Prepend mediump to both stages (vertex has a default
        // of highp so it would work either way; keep symmetric for clarity).
        const PRECISION = "precision mediump float;\nprecision mediump int;\n";
        const vsSrc = PRECISION + Tilemap.ULTRA_MODE_7_VERTEX_SHADER;
        const fsSrc = PRECISION + UltraMode7.generateFragmentShader(
            Tilemap.ULTRA_MODE_7_FRAGMENT_SHADER, MAX_TEXTURES);
        const vs = gl.createShader(gl.VERTEX_SHADER);
        gl.shaderSource(vs, vsSrc);
        gl.compileShader(vs);
        if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
            console.error("UltraMode7V8: VS compile error:", gl.getShaderInfoLog(vs));
            return false;
        }
        const fs = gl.createShader(gl.FRAGMENT_SHADER);
        gl.shaderSource(fs, fsSrc);
        gl.compileShader(fs);
        if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
            console.error("UltraMode7V8: FS compile error:", gl.getShaderInfoLog(fs));
            return false;
        }
        program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error("UltraMode7V8: program link error:", gl.getProgramInfoLog(program));
            return false;
        }
        ["aTextureId", "aFrame", "aTextureCoord", "aVertexPosition", "aAnimation"]
            .forEach(n => { attribLocs[n] = gl.getAttribLocation(program, n); });
        ["uMode7ProjectionMatrix", "uMode7ModelviewMatrix", "uFadeBegin", "uFadeRange",
         "animationFrame", "shadowColor", "uFadeColor", "uSamplers", "uSamplerSize"]
            .forEach(n => { uniformLocs[n] = gl.getUniformLocation(program, n); });
        return true;
    }

    function createAtlases() {
        // Atlas filtering follows the plugin's TILEMAP_PIXELATED parameter,
        // exactly like UM7's own renderer. LINEAR (PIXELATED=false) avoids
        // scanline ribbons under aggressive perspective compression but
        // bleeds neighboring atlas texels at tile borders (visible seams) —
        // UM7 counters that with the fragment shader's clamp(texCoord,
        // vFrame.xy, vFrame.zw) using the eps=0.5 padding baked into the
        // vertex aFrame values. NEAREST (PIXELATED=true) matches pixel-art
        // games' intended look and cannot bleed.
        const pixelated = typeof UltraMode7 !== "undefined" &&
            !!UltraMode7.TILEMAP_PIXELATED;
        const glFilter = pixelated ? gl.NEAREST : gl.LINEAR;
        atlases = [];
        atlasLayerTracker = [];
        for (let i = 0; i < MAX_TEXTURES; i++) {
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ATLAS_SIZE, ATLAS_SIZE, 0,
                gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, glFilter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, glFilter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            atlases.push(tex);
            atlasLayerTracker.push(null);
        }
    }

    function uploadAtlasTextures(layer) {
        const images = layer._images;
        if (!images || images.length === 0) return;
        for (let i = 0; i < images.length && i < MAX_TEXTURES * 4; i++) {
            const img = images[i];
            if (!img) continue;
            const atlasIdx = i >> 2;
            const atlas = atlases[atlasIdx];
            const x = HALF_ATLAS * (i % 2);
            const y = HALF_ATLAS * ((i >> 1) % 2);
            gl.bindTexture(gl.TEXTURE_2D, atlas);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, HALF_ATLAS, HALF_ATLAS,
                gl.RGBA, gl.UNSIGNED_BYTE, clearChunk);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
            try {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y,
                    gl.RGBA, gl.UNSIGNED_BYTE, img);
            } catch (e) { /* image may not be DOM-loaded yet; skip this frame */ }
        }
    }

    function getSegmentGLData(layer, segIdx) {
        let data = segmentGLData.get(layer);
        if (!data) {
            data = { segments: [] };
            segmentGLData.set(layer, data);
        }
        if (!data.segments[segIdx]) {
            data.segments[segIdx] = { vbo: gl.createBuffer(), ibo: gl.createBuffer() };
        }
        return data.segments[segIdx];
    }

    // Replicates UltraMode7's _updateVertexBuffer logic but writes into layer._vertexArray
    // (a plain Float32Array) instead of calling PIXI.Buffer.update.
    function buildVertexArray(layer) {
        const elements = layer._elements;
        const numElements = elements.length;
        // ULTRA_MODE_7_VERTEX_STRIDE is 44 (bytes per vertex). Per TILE we need
        // 4 vertices * 11 floats/vertex = 44 floats. UM7's original code uses
        // `numElements * STRIDE` directly because 44 bytes/vertex coincides
        // numerically with 44 floats/tile. Match UM7's allocation exactly.
        const required = numElements * Tilemap.Layer.ULTRA_MODE_7_VERTEX_STRIDE;
        if (!layer._vertexArray || layer._vertexArray.length < required) {
            layer._vertexArray = new Float32Array(required * 2);
        }
        const data = layer._vertexArray;
        const eps = 0.5;
        let idx = 0;
        for (let i = 0; i < numElements; i++) {
            const item = elements[i];
            const setNumber = item[0];
            const tid = setNumber >> 2;
            const sxOffset = HALF_ATLAS * (setNumber & 1);
            const syOffset = HALF_ATLAS * ((setNumber >> 1) & 1);
            const sx = item[1] + sxOffset;
            const sy = item[2] + syOffset;
            const dx = item[3], dy = item[4];
            const w = item[5], h = item[6];
            const ax = item[7], ay = item[8];
            const fl = sx + eps, ft = sy + eps;
            const fr = sx + w - eps, fb = sy + h - eps;
            const corners = [
                [sx, sy, dx, dy],
                [sx + w, sy, dx + w, dy],
                [sx + w, sy + h, dx + w, dy + h],
                [sx, sy + h, dx, dy + h]
            ];
            for (const c of corners) {
                data[idx++] = tid;
                data[idx++] = fl;
                data[idx++] = ft;
                data[idx++] = fr;
                data[idx++] = fb;
                data[idx++] = c[0];
                data[idx++] = c[1];
                data[idx++] = c[2];
                data[idx++] = c[3];
                data[idx++] = ax;
                data[idx++] = ay;
            }
        }
    }

    // Scratch uniform buffers, allocated once — renderLayer runs per layer
    // per frame, and building fresh typed arrays for every uniform upload
    // was steady per-frame garbage.
    const scratchSamplerIndices = new Int32Array(MAX_TEXTURES);
    const scratchSamplerSizes = new Float32Array(MAX_TEXTURES * 2);
    for (let i = 0; i < MAX_TEXTURES; i++) {
        scratchSamplerIndices[i] = i;
        scratchSamplerSizes[i * 2] = 1 / ATLAS_SIZE;
        scratchSamplerSizes[i * 2 + 1] = 1 / ATLAS_SIZE;
    }
    const scratchProjection = new Float32Array(16);
    const scratchModelview = new Float32Array(16);
    const scratchAnimationFrame = new Float32Array(2);
    const scratchShadowColor = new Float32Array([0, 0, 0, 0.5]);
    const scratchFadeColor = new Float32Array(3);
    const EMPTY_SEGMENT_ARRAY = new Float32Array(0);
    const ANIMATION_X_PATTERN = [0, 1, 2, 1];

    function renderLayer(layer) {
        if (!layer._allElements || layer._allElements.length === 0) return;
        if (!layer._allElements[0] || layer._allElements[0].length === 0) return;

        gl.useProgram(program);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.DEPTH_TEST);

        // Atlas textures: re-upload from layer._images whenever the layer flagged.
        if (layer._needsTexturesUpdate) {
            uploadAtlasTextures(layer);
            layer._needsTexturesUpdate = false;
        }
        for (let i = 0; i < MAX_TEXTURES; i++) {
            gl.activeTexture(gl.TEXTURE0 + i);
            gl.bindTexture(gl.TEXTURE_2D, atlases[i]);
        }
        gl.uniform1iv(uniformLocs.uSamplers, scratchSamplerIndices);
        gl.uniform2fv(uniformLocs.uSamplerSize, scratchSamplerSizes);

        // Per-frame perspective / fade uniforms
        // Copy into typed scratch buffers -- UM7's Matrix4 uses plain JS
        // Arrays which WebGL1 *should* accept per the spec, but some
        // implementations are strict about typed arrays for matrix uniforms.
        scratchProjection.set($gameMap.ultraMode7ProjectionMatrix.data);
        gl.uniformMatrix4fv(uniformLocs.uMode7ProjectionMatrix, false, scratchProjection);
        scratchModelview.set($gameMap.ultraMode7ModelviewMatrix.data);
        gl.uniformMatrix4fv(uniformLocs.uMode7ModelviewMatrix, false, scratchModelview);
        gl.uniform1f(uniformLocs.uFadeBegin, $gameMap.ultraMode7FadeBegin);
        gl.uniform1f(uniformLocs.uFadeRange,
            $gameMap.ultraMode7FadeEnd - $gameMap.ultraMode7FadeBegin);
        scratchAnimationFrame[0] = ANIMATION_X_PATTERN[layer._animationFrame % 4];
        scratchAnimationFrame[1] = layer._animationFrame % 3;
        gl.uniform2fv(uniformLocs.animationFrame, scratchAnimationFrame);
        gl.uniform4fv(uniformLocs.shadowColor, scratchShadowColor);
        scratchFadeColor.set($gameMap.ultraMode7FadeColor);
        gl.uniform3fv(uniformLocs.uFadeColor, scratchFadeColor);

        const stride = Tilemap.Layer.ULTRA_MODE_7_VERTEX_STRIDE;
        for (let segIdx = 0; segIdx < layer._allElements.length; segIdx++) {
            const elements = layer._allElements[segIdx];
            const numElements = elements.length;
            if (numElements === 0) continue;

            // Mirror UM7's "switch _elements/_vertexArray/_indexArray per segment" pattern
            layer._elements = elements;
            layer._vertexArray = layer._allVertexArrays[segIdx] || EMPTY_SEGMENT_ARRAY;
            layer._indexArray = layer._allIndexArrays[segIdx] || EMPTY_SEGMENT_ARRAY;

            // Index buffer (always recompute if growth needed)
            if (layer._indexArray.length < numElements * 6 * 2) {
                layer._indexArray = PIXI.utils.createIndicesForQuads(numElements * 2);
                layer._allIndexArrays[segIdx] = layer._indexArray;
            }

            const seg = getSegmentGLData(layer, segIdx);

            // Vertex buffer rebuild if dirty
            if (layer._needsVertexUpdate) {
                buildVertexArray(layer);
                layer._allVertexArrays[segIdx] = layer._vertexArray;
                seg.vertexDirty = true;
            }

            // Upload only when the data changed. Mode7 geometry is static
            // between repaints (scrolling is the projection matrix, tile
            // animation is a shader uniform), and unconditional bufferData
            // re-sent every segment every frame — on a 256x256 map that is
            // ~47 segments x 16k quads x 176 bytes ≈ 135MB per frame, a
            // measured ~29ms stall (20 FPS with jitter).
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, seg.ibo);
            if (seg.uploadedIndexArray !== layer._indexArray) {
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, layer._indexArray, gl.STATIC_DRAW);
                seg.uploadedIndexArray = layer._indexArray;
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, seg.vbo);
            if (seg.vertexDirty || seg.uploadedVertexArray !== layer._vertexArray) {
                gl.bufferData(gl.ARRAY_BUFFER, layer._vertexArray, gl.STATIC_DRAW);
                seg.uploadedVertexArray = layer._vertexArray;
                seg.vertexDirty = false;
            }

            gl.enableVertexAttribArray(attribLocs.aTextureId);
            gl.vertexAttribPointer(attribLocs.aTextureId, 1, gl.FLOAT, false, stride, 0);
            gl.enableVertexAttribArray(attribLocs.aFrame);
            gl.vertexAttribPointer(attribLocs.aFrame, 4, gl.FLOAT, false, stride, 1 * 4);
            gl.enableVertexAttribArray(attribLocs.aTextureCoord);
            gl.vertexAttribPointer(attribLocs.aTextureCoord, 2, gl.FLOAT, false, stride, 5 * 4);
            gl.enableVertexAttribArray(attribLocs.aVertexPosition);
            gl.vertexAttribPointer(attribLocs.aVertexPosition, 2, gl.FLOAT, false, stride, 7 * 4);
            gl.enableVertexAttribArray(attribLocs.aAnimation);
            gl.vertexAttribPointer(attribLocs.aAnimation, 2, gl.FLOAT, false, stride, 9 * 4);

            // Index TYPE must match the array we uploaded.
            // PIXI.utils.createIndicesForQuads returns Uint32Array when total
            // vertex count > 65535; otherwise Uint16Array. Match it here or
            // GL reads indices wrong and renders garbage tiles.
            const indexType = (layer._indexArray instanceof Uint32Array)
                ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
            gl.drawElements(gl.TRIANGLES, numElements * 6, indexType, 0);
        }
        layer._needsVertexUpdate = false;
    }

    function findTilemap(node) {
        // Walk up from any Tilemap.Layer (or CombinedLayer) until we find the
        // actual Tilemap container. UM7 + CombinedLayer pattern means
        // layer.parent isn't necessarily the Tilemap itself.
        while (node) {
            if (typeof Tilemap === "function" && node instanceof Tilemap &&
                !(node instanceof Tilemap.Layer) &&
                !(Tilemap.CombinedLayer && node instanceof Tilemap.CombinedLayer)) {
                return node;
            }
            node = node.parent;
        }
        return null;
    }

    function ensureCompositeSprite(layer) {
        if (!canvas) return;
        // Mode7 -> Mode7 scene transition: the previous Spriteset_Map destroys
        // its tilemap with `{children: true}`, which cascades and destroys our
        // composite Sprite (it lives as tilemap.children[0]). The texture
        // wrapping the offscreen canvas is shared and also gets destroyed
        // through the cascade. Re-create both if they're destroyed -- otherwise
        // the destroyed Sprite would re-attach to the new tilemap, render
        // nothing, and trigger the SpritePipe destroyed-sprite guard every
        // frame.
        if (pixiTexture && pixiTexture.destroyed) {
            pixiTexture = null;
        }
        if (!pixiTexture) {
            const SourceClass = PIXI.CanvasSource || PIXI.TextureSource;
            const source = new SourceClass({ resource: canvas, scaleMode: "nearest" });
            pixiTexture = new PIXI.Texture({ source: source });
        }
        if (compositeSprite && compositeSprite.destroyed) {
            compositeSprite = null;
        }
        if (!compositeSprite) {
            compositeSprite = new PIXI.Sprite(pixiTexture);
            // Y-flip: our offscreen WebGL1 renders with bottom-left origin
            // (standard GL). When wrapped as a PIXI Sprite on v8's renderer,
            // the perspective comes out vertically inverted. scale.y=-1 with
            // position.y=canvas.height flips the displayed texture so the
            // Mode7 ground appears in the foreground (bottom) as expected.
            compositeSprite.scale.y = -1;
            compositeSprite.position.y = canvas.height;
        }
        const tilemap = findTilemap(layer);
        if (!tilemap) return;
        if (compositeSprite.parent !== tilemap) {
            if (compositeSprite.parent) {
                compositeSprite.parent.removeChild(compositeSprite);
            }
            tilemap.addChildAt(compositeSprite, 0);
        }
    }

    function flushFrame() {
        if (!initialized || pendingLayers.length === 0) return;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (const layer of pendingLayers) {
            try { renderLayer(layer); }
            catch (e) {
                if (!flushFrame.__warned) {
                    flushFrame.__warned = true;
                    console.warn("UltraMode7V8: renderLayer threw:", e);
                }
            }
        }
        pendingLayers.length = 0;
        frameNumber++;
        if (pixiTexture && pixiTexture.source && pixiTexture.source.update) {
            pixiTexture.source.update();
        }
    }

    // Expose internals for diagnostics
    window.__UM7V8 = {
        getCanvas: () => canvas,
        getGL: () => gl,
        getAtlases: () => atlases,
        getPendingLayers: () => pendingLayers,
        getCompositeSprite: () => compositeSprite,
        getPixiTexture: () => pixiTexture,
        isInitialized: () => initialized,
        getFrameNumber: () => frameNumber,
        snapshot: () => canvas ? canvas.toDataURL() : null
    };

    // Public entry point: call from MZGlobalUpgrade or after plugin load.
    window.installUltraMode7V8Compat = function() {
        if (typeof PIXI === "undefined" || !PIXI.TextureSource) return;
        if (typeof Tilemap === "undefined" || !Tilemap.Layer) return;
        if (typeof UltraMode7 === "undefined") return;
        if (Tilemap.Layer.prototype.__um7V8RenderInstalled) return;
        Tilemap.Layer.prototype.__um7V8RenderInstalled = true;

        const origRender = Tilemap.Layer.prototype.render;
        Tilemap.Layer.prototype.render = function(renderer) {
            if (UltraMode7 && UltraMode7.isActive && UltraMode7.isActive()) {
                if (!ensureInit()) return;
                // Pass `this` (the Layer) and let findTilemap walk up to find
                // the actual Tilemap container (skipping CombinedLayer etc).
                ensureCompositeSprite(this);
                if (pendingLayers.indexOf(this) === -1) {
                    pendingLayers.push(this);
                }
                return;
            }
            return origRender.call(this, renderer);
        };

        // Tilemap.Layer isn't on window (it's Tilemap.Layer, a sub-property),
        // so MZGlobalUpgrade's window-scan doesn't wrap it -> v8 never installs
        // an onRender callback on Layer instances -> our render override
        // above never gets called per-frame. Patch initialize so every new
        // Layer instance gets onRender that bridges to its render method.
        if (!Tilemap.Layer.prototype.__layerOnRenderPatched) {
            Tilemap.Layer.prototype.__layerOnRenderPatched = true;
            const origLayerInit = Tilemap.Layer.prototype.initialize;
            Tilemap.Layer.prototype.initialize = function() {
                const ret = origLayerInit.apply(this, arguments);
                try {
                    this.onRender = function(renderer) {
                        try { this.render(renderer); } catch (e) {}
                    };
                } catch (e) {}
                return ret;
            };
            compatLog("pixi_compat: patched Tilemap.Layer.initialize to install per-instance onRender (Layer is sub-property of Tilemap; MZGlobalUpgrade window-scan missed it)");
        }

        // Hook into the engine's per-frame tick so we flush AFTER v8 finishes
        // its render pass. compositeSprite's PIXI Sprite shows the offscreen
        // canvas; v8 then displays our texture in its next frame.
        if (window.Graphics && Graphics._onTick && !Graphics._onTick.__um7V8Wrapped) {
            const origOnTick = Graphics._onTick;
            Graphics._onTick = function(deltaTime) {
                const ret = origOnTick.call(this, deltaTime);
                try { flushFrame(); } catch (e) {}
                return ret;
            };
            Graphics._onTick.__um7V8Wrapped = true;
        }

        // Blizzard UM7 v2.2.0 ships its own Tilemap.CombinedLayer bridge
        // ("compatibility for RMMZ Core v1.7.0 and later"). Older releases
        // (v2.1.1 and earlier) predate CombinedLayer, and without the bridge
        // two things break silently on a corescript that wraps layers in
        // CombinedLayer: the stock CombinedLayer.addRect forwards only seven
        // arguments, dropping UM7's two extra animation-coordinate args
        // (ax, ay) — every Mode7 vertex gets NaN animation coords and the GL
        // pass draws nothing; and UM7's `layer.animationFrame = n` writes a
        // dead plain property on the CombinedLayer instead of reaching the
        // child layers. Install the same bridges the newer plugin has.
        if (Tilemap.CombinedLayer &&
            !Tilemap.CombinedLayer.prototype.setAnimationFrame &&
            !Object.getOwnPropertyDescriptor(
                Tilemap.CombinedLayer.prototype, "animationFrame")) {
            Tilemap.CombinedLayer.prototype.setAnimationFrame = function(value) {
                for (const child of this.children) {
                    child._animationFrame = value;
                }
            };
            Object.defineProperty(Tilemap.CombinedLayer.prototype, "animationFrame", {
                get: function() {
                    const child = this.children[0];
                    return child ? child._animationFrame : 0;
                },
                set: function(value) {
                    this.setAnimationFrame(value);
                },
                configurable: true
            });
            const origCombinedAddRect = Tilemap.CombinedLayer.prototype.addRect;
            Tilemap.CombinedLayer.prototype.addRect = function(
                setNumber, sx, sy, dx, dy, w, h, ax, ay
            ) {
                if (arguments.length <= 7) {
                    return origCombinedAddRect.call(
                        this, setNumber, sx, sy, dx, dy, w, h);
                }
                for (const child of this.children) {
                    if (child.size() < Tilemap.Layer.MAX_SIZE) {
                        child.addRect(setNumber, sx, sy, dx, dy, w, h, ax, ay);
                        break;
                    }
                }
            };
            // Counts as UltraMode7's own hook for chunked tile painting
            // (Tilemap.ChunkPaint.GATES): seven-argument calls go straight on.
            if (Tilemap.ChunkPaint && Tilemap.ChunkPaint.origins) {
                Tilemap.ChunkPaint.origins.set(Tilemap.CombinedLayer.prototype.addRect, "UltraMode7");
            }
            compatLog("pixi_compat: UltraMode7 pre-2.2.0 CombinedLayer bridge installed (addRect ax/ay forwarding + animationFrame fan-out)");
        }

        compatLog("pixi_compat: UltraMode7V8 render hook installed (Tilemap.Layer.render override)");
    };
})();

//=============================================================================
// MZ3D compatibility: imported models and the hidden 2D map
//=============================================================================
//
// MZ3D draws the world in babylon.js and sets `_tilemap.visible = false`.
// Tilemap.updateTransform skips the v8 cascade, so 2D character sprites can
// still be collected on top of the imported model. Hide those sprites here;
// do not UV-crop GLB materials — their sheet layout is authored in the mesh.
//
// Installed from MZGlobalUpgrade, after corescript and plugins exist.
(function() {
    if (window.installMz3dCompat) return;

    function mz3dActive() {
        const mz3d = window.mz3d;
        return Boolean(mz3d && typeof mz3d.isDisabled === "function" && !mz3d.isDisabled());
    }

    function hidePixi8DisplayObject(obj) {
        if (!obj) return;
        obj.visible = false;
        obj.renderable = false;
        if (obj.localDisplayStatus !== undefined) obj.localDisplayStatus = 0;
        if (obj.globalDisplayStatus !== undefined) obj.globalDisplayStatus = 0;
        hidePixi8DisplayObject(obj._upperBody);
        hidePixi8DisplayObject(obj._lowerBody);
    }

    function fixImportedHairCards(model) {
        if (!model || typeof model.isComplexMesh !== "function" || !model.isComplexMesh()) return;
        const cutoff = (window.mz3d && mz3d.ALPHA_CUTOFF) || 0.51;
        const alphaTest = (window.BABYLON && BABYLON.Material && BABYLON.Material.MATERIAL_ALPHATEST) || 1;
        for (const mesh of model.meshes || []) {
            if (!mesh || !/^mHair/i.test(mesh.name)) continue;
            mesh.setEnabled(true);
            mesh.isVisible = true;
            let mat = mesh.material;
            if (!mat) continue;
            if (!mat.__reactorHairAlpha && typeof mat.clone === "function") {
                mat = mat.clone(mat.name + "_hair");
                mat.__reactorHairAlpha = true;
                mesh.material = mat;
            }
            const tex = mat.diffuseTexture || mat.albedoTexture;
            if (tex) {
                tex.hasAlpha = true;
                tex.getAlphaFromRGB = false;
            }
            mat.opacityTexture = null;
            mat.useAlphaFromDiffuseTexture = true;
            mat.alphaCutOff = cutoff;
            mat.transparencyMode = alphaTest;
            mat.disableDepthWrite = false;
            if (typeof mat.markDirty === "function") mat.markDirty();
        }
    }

    function hideMz3dMapSprites(spriteset) {
        if (!mz3dActive()) return;
        if (spriteset._tilemap) {
            hidePixi8DisplayObject(spriteset._tilemap);
            if (typeof spriteset._tilemap._syncSubtreeDisplayStatus === "function") {
                spriteset._tilemap._syncSubtreeDisplayStatus(0);
            }
            const renderGroup = spriteset._tilemap.renderGroup || spriteset._tilemap.parentRenderGroup;
            if (renderGroup) renderGroup.structureDidChange = true;
        }
        for (const sprite of spriteset._characterSprites || []) {
            hidePixi8DisplayObject(sprite);
        }
        hidePixi8DisplayObject(spriteset._shadowSprite);
        hidePixi8DisplayObject(spriteset._destinationSprite);
    }

    function patchTilemapVisible() {
        if (typeof Tilemap === "undefined" || !Tilemap.prototype || Tilemap.prototype.__reactorMz3dVisible) {
            return;
        }
        if (!Tilemap.prototype._syncSubtreeDisplayStatus) {
            Tilemap.prototype._syncSubtreeDisplayStatus = function(parentGlobal) {
                const inherited = parentGlobal === undefined
                    ? (this.parent && this.parent.globalDisplayStatus !== undefined
                        ? this.parent.globalDisplayStatus
                        : 7)
                    : parentGlobal;
                this.globalDisplayStatus = this.localDisplayStatus & inherited;
                for (const child of this.children) {
                    if (typeof child._syncSubtreeDisplayStatus === "function") {
                        child._syncSubtreeDisplayStatus(this.globalDisplayStatus);
                    } else if (child) {
                        child.globalDisplayStatus = (child.localDisplayStatus !== undefined
                            ? child.localDisplayStatus
                            : 7) & this.globalDisplayStatus;
                    }
                }
            };
        }
        const containerVisible = Object.getOwnPropertyDescriptor(
            PIXI.Container && PIXI.Container.prototype, "visible"
        );
        if (containerVisible && containerVisible.set) {
            Object.defineProperty(Tilemap.prototype, "visible", {
                get: function() {
                    return containerVisible.get.call(this);
                },
                set: function(value) {
                    // Every write marks the draw list changed, a change or not, and that is relied on: with the mark
                    // left to real changes only (tried 2026-11-10, runtime .11), a walk into North Haven's square
                    // stopped the game in PIXI's SpritePipe.updateRenderable (a sprite updated that the list no
                    // longer held). Something else changes the list without saying so; until it is found, keep this.
                    containerVisible.set.call(this, value);
                    this._syncSubtreeDisplayStatus();
                    const renderGroup = this.renderGroup || this.parentRenderGroup;
                    if (renderGroup) renderGroup.structureDidChange = true;
                },
                configurable: true
            });
        }
        Tilemap.prototype.__reactorMz3dVisible = true;
    }

    function patchCharacterUpdate() {
        if (typeof Sprite_Character === "undefined" || !Sprite_Character.prototype) return;
        if (Sprite_Character.prototype.__reactorMz3dUpdate) return;
        const original = Sprite_Character.prototype.update;
        Sprite_Character.prototype.update = function() {
            if (mz3dActive()) {
                hidePixi8DisplayObject(this);
                if (this.updateBitmap) this.updateBitmap();
                if (this.updateFrame) this.updateFrame();
                hidePixi8DisplayObject(this);
                const mzChar = this._character && this._character.mv3d_sprite;
                if (mzChar && mzChar.model) fixImportedHairCards(mzChar.model);
                return;
            }
            return original.apply(this, arguments);
        };
        Sprite_Character.prototype.__reactorMz3dUpdate = true;
        if (Sprite_Character.prototype.updateVisibility && !Sprite_Character.prototype.__reactorMz3dVis) {
            const originalVis = Sprite_Character.prototype.updateVisibility;
            Sprite_Character.prototype.updateVisibility = function() {
                if (mz3dActive()) {
                    hidePixi8DisplayObject(this);
                    return;
                }
                return originalVis.apply(this, arguments);
            };
            Sprite_Character.prototype.__reactorMz3dVis = true;
        }
    }

    function patchSpritesetUpdate() {
        if (typeof Spriteset_Map === "undefined" || !Spriteset_Map.prototype) return;
        if (Spriteset_Map.prototype.__reactorMz3dUpdate) return;
        const original = Spriteset_Map.prototype.update;
        Spriteset_Map.prototype.update = function() {
            const result = original.apply(this, arguments);
            hideMz3dMapSprites(this);
            return result;
        };
        Spriteset_Map.prototype.__reactorMz3dUpdate = true;
    }

    window.installMz3dCompat = function() {
        patchTilemapVisible();
        patchCharacterUpdate();
        patchSpritesetUpdate();
    };
})();

/*
 * A container shown and hidden again before the next render (or hidden and shown) leaves the draw list as it was.
 * PIXI 8 marks the stage's draw list changed on every write of `visible` that differs from the value before it, and
 * builds the whole list afresh at the next render. MZ plugins write it twice an update: MOG_VariableHud sets its
 * HUD visible in updateSprites and hidden again in update, every update, and the Demo's stage was rebuilt every
 * frame for it (0.5 ms of the laptop's frame, i5-1145G7, 2026-11-08); VisuMZ_3_VisualStateEffect does it to the
 * state overlay of every side-view enemy. Now the first write since the last render notes what the container showed
 * then, and the render marks the list changed only for a container that ends up different.
 * `PIXI.rrDeferVisibility = false` (before the next write) marks it at every write, as PIXI does.
 *
 * Off from runtime 20261111.2 to 20261223: a message box opened with its frame and name and no face or text, and a
 * hidden follower stayed in view. The note was wrong for a write made by the render itself. A window lays itself out
 * as it is drawn (Window.updateTransform, from onRender) and shows or hides its contents there, after the notes were
 * settled and before the list was built: the list took the new state in, and the note said the old one was drawn. The
 * next write back to the old state then looked like no change at all. While a list is being updated a write marks it
 * at once, as PIXI does, and leaves no note.
 */
(function() {
    if (typeof PIXI === "undefined" || !PIXI.Container || !PIXI.RenderGroupSystem) return;
    const proto = PIXI.Container.prototype;
    const visible = Object.getOwnPropertyDescriptor(proto, "visible");
    const system = PIXI.RenderGroupSystem.prototype;
    if (!visible || !visible.get || !visible.set || typeof system._updateRenderGroups !== "function" || proto.__rrDeferVisibility) return;
    // PIXI 8's UPDATE_VISIBLE flag; checked against how the setter it replaces reads.
    if (!/localDisplayStatus/.test(String(visible.set)) || !/_onUpdate/.test(String(visible.set))) return;
    const UPDATE_VISIBLE = 4;
    const pending = new Set();
    // Draw lists being updated now, one inside the other.
    let drawing = 0;
    PIXI.rrDeferVisibility = true;
    Object.defineProperty(proto, "visible", {
        configurable: true,
        enumerable: visible.enumerable,
        get: visible.get,
        set(value) {
            if (!PIXI.rrDeferVisibility || drawing > 0) { visible.set.call(this, value); return; }
            const bit = value ? 2 : 0;
            if ((this.localDisplayStatus & 2) === bit) return;
            if (this.parentRenderGroup && this._rrDrawnVisible === undefined) {
                this._rrDrawnVisible = this.localDisplayStatus & 2;
                pending.add(this);
            }
            this._updateFlags |= UPDATE_VISIBLE;
            this.localDisplayStatus ^= 2;
            this._onUpdate();
            this.emit("visibleChanged", value);
        }
    });
    // The draw lists are told before anything reads `structureDidChange`. A render reads it first for the groups
    // kept as a picture (_updateCachedRenderGroups, before _updateRenderGroups): told only in the second, a window
    // whose inside was switched on as it opened kept its old picture, and a message box opened with no face and
    // no text (runtimes 20261108.1 to 20261111.1). The game's own "does this refresh draw" check reads it too,
    // before any render (Graphics._stageWork), so it asks through `PIXI.rrSettleVisibility`.
    const settle = function() {
        if (!pending.size) return;
        for (const container of pending) {
            const group = container.parentRenderGroup;
            if (group && (container.localDisplayStatus & 2) !== container._rrDrawnVisible) group.structureDidChange = true;
            container._rrDrawnVisible = undefined;
        }
        pending.clear();
    };
    PIXI.rrSettleVisibility = settle;
    const cached = system._updateCachedRenderGroups;
    if (typeof cached === "function") {
        system._updateCachedRenderGroups = function() {
            settle();
            drawing++;
            try {
                return cached.apply(this, arguments);
            } finally {
                drawing--;
            }
        };
    }
    const update = system._updateRenderGroups;
    system._updateRenderGroups = function(renderGroup) {
        settle();
        drawing++;
        try {
            return update.call(this, renderGroup);
        } finally {
            drawing--;
        }
    };
    proto.__rrDeferVisibility = true;
})();

/*
 * A picture does not keep alive the textures cut from it.
 * Every PIXI 8 Texture listens to its source's "resize", in one list on the source. RPG Maker's plugins make windows
 * that are never put in a scene, to measure text with (VisuMZ_1_MessageCore one for each picture sprite, VisuMZ_1_
 * EventsMoveCore, among others), and drop them without destroy(), as RPG Maker MZ allows. The window image lives
 * for the whole game, and its list kept every such window and all its parts: about 100 windows and 2,900 textures a
 * map in a game with 134 plugins. Each destroy() then looked through the list from end to end, so every map change
 * took longer than the one before (169 ms for the first, 660 ms for the 24th; 2026-12-23).
 * The source now listens once and holds its textures weakly, in a set: a dropped texture can be collected, and taking
 * one out costs the same however many there are. The textures still hear a resize in the order they came.
 * `PIXI.rrWeakTextureLists = false` (before a texture is made) keeps the list as PIXI does.
 */
(function() {
    if (typeof PIXI === "undefined" || !PIXI.TextureSource || !PIXI.Texture || typeof WeakRef !== "function" ||
        typeof FinalizationRegistry !== "function") return;
    const proto = PIXI.TextureSource.prototype;
    if (proto.__rrWeakTextures || typeof proto.on !== "function" || typeof proto.removeAllListeners !== "function") return;
    const on = proto.on, off = proto.off, removeAll = proto.removeAllListeners;
    PIXI.rrWeakTextureLists = true;
    // texture -> its place in the one list it is in, and source -> the list.
    const places = new WeakMap();
    const lists = new WeakMap();
    const dropped = new FinalizationRegistry(place => { place.list.delete(place); });
    const tell = function() {
        const list = lists.get(this);
        if (!list) return;
        for (const place of [...list]) {
            const texture = place.ref.deref();
            // One taken out by the texture before it is told nothing more.
            if (texture && list.has(place)) place.fn.call(texture);
        }
    };
    const leave = function(place) {
        place.list.delete(place);
        dropped.unregister(place);
    };
    const own = {
        on(event, fn, context) {
            if (event !== "resize" || !PIXI.rrWeakTextureLists || !(context instanceof PIXI.Texture) || places.has(context)) {
                return on.apply(this, arguments);
            }
            let list = lists.get(this);
            if (!list) {
                lists.set(this, list = new Set());
                on.call(this, "resize", tell, this);
            }
            const place = { list, fn, ref: new WeakRef(context) };
            list.add(place);
            places.set(context, place);
            dropped.register(context, place, place);
            return this;
        },
        off(event, fn, context) {
            if (event === "resize") {
                const place = context && places.get(context);
                if (place && place.list === lists.get(this)) {
                    // A texture has one place, whichever `update` it came with.
                    leave(place);
                    places.delete(context);
                    return this;
                }
                if (!fn) forget(this);
            }
            return off.apply(this, arguments);
        },
        removeAllListeners(event) {
            if (!event || event === "resize") forget(this);
            return removeAll.apply(this, arguments);
        }
    };
    const forget = function(source) {
        const list = lists.get(source);
        if (!list) return;
        lists.delete(source);
        for (const place of list) {
            const texture = place.ref.deref();
            if (texture) places.delete(texture);
            dropped.unregister(place);
        }
        list.clear();
    };
    const add = (name, value) => Object.defineProperty(proto, name, { value, writable: true, configurable: true });
    add("on", own.on);
    add("addListener", own.on);
    add("off", own.off);
    add("removeListener", own.off);
    add("removeAllListeners", own.removeAllListeners);
    // How many textures a source keeps in its list: for tests and leak hunts.
    PIXI.rrTexturesOf = source => (lists.get(source) || []).size || 0;
    proto.__rrWeakTextures = true;
})();
