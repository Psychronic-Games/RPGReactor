// RPG Reactor - Tilemap Manager
// Handles tilemap rendering using Pixi.js, compatible with RPG Maker MZ format

// PIXI8: Set global texture defaults for pixel-perfect rendering BEFORE loading any textures
if (typeof PIXI !== 'undefined' && PIXI.TextureStyle) {
    PIXI.TextureStyle.defaultOptions.scaleMode = 'nearest';
}

/**
 * Draws the 2D map only when something on it changed.
 *
 * PIXI's Application renders its whole stage on every animation frame for as
 * long as the editor is open: behind the Database window, with the mouse
 * still, with nothing on the map moving at all. On an integrated GPU that is
 * the laptop running warm to draw the same picture sixty times a second.
 *
 * The scheduler takes that render off the ticker and puts it behind a test.
 * The ticker itself keeps running — the water, parallax and stepping-sprite
 * animations are ticker callbacks — but a frame is only drawn when:
 *   - someone asked (`app.requestRender()`): input over the map, a key, a
 *     resize, a context restore and the editor's own mutators all do;
 *   - PIXI's scene graph has pending work. Every moved, shown, hidden, tinted,
 *     re-textured, added or removed display object queues itself on its
 *     render group until the next render consumes the queue, so a queue that
 *     grew since the last frame is a change nobody had to announce;
 *   - a texture's pixels changed underneath an unchanged sprite (a canvas or
 *     video source updated, something rendered into a render texture), which
 *     the scene graph does not see;
 *   - a registered animation is running (`app.setAnimating(key, true)`);
 *   - a second has passed since the last frame. A floor, not a cadence: a
 *     change none of the above noticed shows within a second, not never.
 * The Database window covers the map entirely, so nothing is drawn under it;
 * the first frame after it closes is.
 */
class MapRenderScheduler {
    constructor(app, options = {}) {
        this.app = app;
        this.isCovered = options.isCovered || (() => false);
        this.heartbeatMs = options.heartbeatMs ?? 1000;
        this.now = options.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
        this.dirty = true;
        this.animating = new Set();
        this.lastRenderAt = -Infinity;
        this.renders = 0;
        this._covered = false;
        this._rendering = false;
        this._pausedTicker = false;
        this._sceneStamp = null;
        this._textureStamp = -1;
        this._listeners = [];
    }

    /** Pixels changed in some texture source since the page loaded; see install(). */
    static textureUpdates = 0;

    /**
     * Count texture-source updates, once per page. A canvas redrawn and
     * re-uploaded, a video frame, an image finishing its decode: all of them
     * call `update()` on the source and none of them touch the sprite that
     * shows it. Counting is all the hook does.
     */
    static watchTextureSources(pixi) {
        const proto = pixi?.TextureSource?.prototype;
        if (!proto || typeof proto.update !== 'function' || proto.update.__rrCountsUpdates) return;
        const original = proto.update;
        const counted = function(...args) {
            MapRenderScheduler.textureUpdates++;
            return original.apply(this, args);
        };
        counted.__rrCountsUpdates = true;
        proto.update = counted;
    }

    /**
     * How much render work the stage has queued, as a pair that only grows
     * between renders: the number of render groups, and the sum of every
     * group's pending transform, view and structure updates. A render
     * consumes the queues; whatever it leaves (a cached layer it did not
     * redraw keeps its own) is the baseline the next frame compares with.
     */
    static pendingWork(root) {
        const stamp = { groups: 0, pending: 0 };
        const visit = group => {
            if (!group) return;
            stamp.groups++;
            if (group.structureDidChange) stamp.pending++;
            if (group.isCachedAsTexture && group.textureNeedsUpdate) stamp.pending++;
            stamp.pending += group.childrenRenderablesToUpdate?.index || 0;
            const byDepth = group.childrenToUpdate;
            if (byDepth) for (const depth in byDepth) stamp.pending += byDepth[depth]?.index || 0;
            const children = group.renderGroupChildren;
            if (children) for (let i = 0; i < children.length; i++) visit(children[i]);
        };
        visit(root?.renderGroup);
        return stamp;
    }

    install({ inputElement = null } = {}) {
        const app = this.app;
        if (!app?.ticker || app.renderScheduler) return this;
        const pixi = typeof PIXI !== 'undefined' ? PIXI : null;
        MapRenderScheduler.watchTextureSources(pixi);

        // Swap PIXI's every-frame render for the gated one, at the same
        // (low) priority so the animation callbacks still run first.
        const render = app.render;
        this._appRender = () => render.call(app);
        app.ticker.remove(render, app);
        app.ticker.add(this.tick, this, pixi?.UPDATE_PRIORITY?.LOW ?? -25);
        app.render = () => this.renderNow();
        app.requestRender = () => this.requestRender();
        app.setAnimating = (key, active) => this.setAnimating(key, active);
        app.renderScheduler = this;

        // Coming back from the 3D view (which stops the ticker) repaints.
        const start = app.start;
        if (typeof start === 'function') {
            app.start = (...args) => { this._pausedTicker = false; this.dirty = true; return start.apply(app, args); };
        }
        const stop = app.stop;
        if (typeof stop === 'function') {
            app.stop = (...args) => { this._pausedTicker = false; return stop.apply(app, args); };
        }

        const renderer = app.renderer;
        if (renderer) {
            // Rendering into a texture changes pixels the stage then shows.
            const rendererRender = renderer.render;
            renderer.render = (...args) => {
                if (!this._rendering) this.dirty = true;
                return rendererRender.apply(renderer, args);
            };
            // A resized canvas is a cleared one. The resize can come from a
            // frame callback that runs after the ticker's, which would put the
            // blank buffer on screen; redraw as soon as the caller finishes.
            const resize = renderer.resize;
            renderer.resize = (...args) => {
                const result = resize.apply(renderer, args);
                this.dirty = true;
                if (!this._resizeQueued) {
                    this._resizeQueued = true;
                    queueMicrotask(() => {
                        this._resizeQueued = false;
                        if (this.dirty && app.ticker?.started && !this.isCovered()) this.renderNow();
                    });
                }
                return result;
            };
        }

        const request = () => this.requestRender();
        const listen = (target, type, options) => {
            if (!target?.addEventListener) return;
            target.addEventListener(type, request, options);
            this._listeners.push(() => target.removeEventListener(type, request, options));
        };
        // Generous on purpose: a frame too many costs a millisecond, a frame
        // too few leaves the map showing something that is no longer true.
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointerleave', 'wheel']) {
            listen(inputElement, type, { passive: true, capture: true });
        }
        if (typeof window !== 'undefined') {
            for (const type of ['keydown', 'keyup', 'resize', 'focus']) listen(window, type, { passive: true, capture: true });
            const syncCover = () => this._syncTicker();
            for (const type of ['focus', 'blur', 'rr-playtest-state']) {
                window.addEventListener?.(type, syncCover);
                this._listeners.push(() => window.removeEventListener?.(type, syncCover));
            }
            const activityOff = window.RRDetachedWindow?.onPreviewActivity?.(syncCover);
            if (typeof activityOff === 'function') this._listeners.push(activityOff);
        }
        if (typeof document !== 'undefined') {
            listen(document, 'visibilitychange');
            const onVis = () => this._syncTicker();
            document.addEventListener?.('visibilitychange', onVis);
            this._listeners.push(() => document.removeEventListener?.('visibilitychange', onVis));
        }
        listen(app.canvas, 'webglcontextrestored');
        return this;
    }

    /** Stop PIXI's rAF tickers (app, shared, system) while covered (playtest, hidden, modal) so the editor burns 0% CPU/GPU. */
    _syncTicker() {
        const ticker = this.app?.ticker;
        const pixi = typeof PIXI !== 'undefined' ? PIXI : (typeof window !== 'undefined' ? window.PIXI : null);
        const sys = pixi?.Ticker?.system;
        const shared = pixi?.Ticker?.shared;
        const hidden = typeof document !== 'undefined' && document.hidden === true;
        const covered = hidden || this.isCovered();
        if (covered) {
            this._covered = true;
            if (ticker && typeof ticker.stop === 'function' && ticker.started) {
                this._pausedTicker = true;
                ticker.stop();
            }
            if (sys && sys !== ticker && typeof sys.stop === 'function' && sys.started) {
                this._pausedSystemTicker = true;
                sys.stop();
            }
            if (shared && shared !== ticker && shared !== sys && typeof shared.stop === 'function' && shared.started) {
                this._pausedSharedTicker = true;
                shared.stop();
            }
        } else {
            if (this._pausedTicker && ticker && typeof ticker.start === 'function') {
                this._pausedTicker = false;
                this._covered = false;
                this.dirty = true;
                if (!ticker.started) ticker.start();
            }
            if (this._pausedSystemTicker && sys && typeof sys.start === 'function') {
                this._pausedSystemTicker = false;
                if (!sys.started) sys.start();
            }
            if (this._pausedSharedTicker && shared && typeof shared.start === 'function') {
                this._pausedSharedTicker = false;
                if (!shared.started) shared.start();
            }
        }
    }

    requestRender() {
        this.dirty = true;
        if (this._pausedTicker && !this.isCovered()) this._syncTicker();
    }

    setAnimating(key, active) {
        if (active) this.animating.add(key);
        else if (this.animating.delete(key)) this.dirty = true;
    }

    /** Whether the frame the ticker is on needs drawing. */
    needsRender(now = this.now()) {
        if (this.dirty || this.animating.size > 0) return true;
        if (MapRenderScheduler.textureUpdates !== this._textureStamp) return true;
        const stamp = MapRenderScheduler.pendingWork(this.app?.stage);
        const last = this._sceneStamp;
        if (!last || stamp.groups === 0 || stamp.groups !== last.groups || stamp.pending !== last.pending) return true;
        return now - this.lastRenderAt >= this.heartbeatMs;
    }

    tick() {
        if (!this.app?.renderer || !this.app.stage) return;
        if (this.isCovered()) {
            this._covered = true;
            this._syncTicker();
            return;
        }
        if (this._covered) {
            this._covered = false;
            this.dirty = true;
        }
        const now = this.now();
        if (this.needsRender(now)) this.renderNow(now);
    }

    renderNow(now = this.now()) {
        this._rendering = true;
        try {
            this._appRender?.();
        } finally {
            this._rendering = false;
        }
        this.dirty = false;
        this.lastRenderAt = now;
        this.renders++;
        this._textureStamp = MapRenderScheduler.textureUpdates;
        this._sceneStamp = MapRenderScheduler.pendingWork(this.app?.stage);
    }

    destroy() {
        for (const remove of this._listeners.splice(0)) remove();
        const pixi = typeof PIXI !== 'undefined' ? PIXI : (typeof window !== 'undefined' ? window.PIXI : null);
        if (this._pausedSystemTicker && pixi?.Ticker?.system && !pixi.Ticker.system.started) {
            this._pausedSystemTicker = false;
            pixi.Ticker.system.start();
        }
        if (this._pausedSharedTicker && pixi?.Ticker?.shared && !pixi.Ticker.shared.started) {
            this._pausedSharedTicker = false;
            pixi.Ticker.shared.start();
        }
        this.app?.ticker?.remove(this.tick, this);
    }
}

if (typeof window !== 'undefined') window.MapRenderScheduler = MapRenderScheduler;

class TilemapManager {
    /** The flat map's own scrollbars, in pixels across (css: .custom-scrollbar-*): 14 was a little thick (owner). */
    static SCROLLBAR = 10;

    // Atomic write for project data: write a temp sibling then rename over
    // the destination, so a crash/kill/full-disk mid-write can never destroy
    // the previous good file. Falls back to a plain write when the fs
    // implementation has no renameSync (test mocks, web host shims).
    _writeFileAtomic(fs, filePath, data, options) {
        const atomic = (typeof window !== 'undefined' && window.RRWriteFileAtomicSync) || null;
        if (atomic && fs && typeof fs.renameSync === 'function') {
            atomic(fs, filePath, data, options);
        } else {
            fs.writeFileSync(filePath, data, options);
        }
    }

    constructor(app, projectPath, databaseManager) {
        if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
            this._themeObserver = new MutationObserver(() => {
                if (this.currentMap && this.layers?.checkerboard) {
                    this.renderPreviewBackground(this.currentMap.width, this.currentMap.height);
                }
            });
            this._themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        }
        this.app = app;
        this.projectPath = projectPath;
        this.databaseManager = databaseManager;
        this.fs = null;
        this.path = null;
        this._mapLoadGeneration = 0;
        this.unreadableMapSidecars = new Set();

        const host = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (host?.fs && host?.path) {
            this.fs = host.fs;
            this.path = host.path;
        }

        // Initialize Node.js modules if running in NW.js
        if (!this.fs && typeof nw !== 'undefined') {
            this.fs = require('fs');
            this.path = require('path');
        }

        // Tilemap constants (RPG Maker MZ compatible).
        //
        // The pixel size comes from the project: MZ offers 48, 32, 24 and 16
        // and records the choice in System.json. Assuming 48 sampled a
        // 32-pixel project's sheets in 48-pixel steps, so every tile drew the
        // wrong art. The 48s in the tile-id arithmetic elsewhere are a
        // different number entirely — 48 shapes per autotile kind — and are
        // fixed by the format.
        this.TILE_SIZE = this.readTileSize();
        this.TILE_WIDTH = this.TILE_SIZE;
        this.TILE_HEIGHT = this.TILE_SIZE;
        this.TILESET_COLS = 8;  // A1-A5 tiles are 8 columns wide
        this.TILESET_ROWS_PER_SHEET = 16;

        // Tile ID ranges (RPG Maker MZ format)
        this.TILE_ID_A1 = 2048;  // Animated autotiles
        this.TILE_ID_A2 = 2816;  // Ground autotiles
        this.TILE_ID_A3 = 4352;  // Building/wall autotiles
        this.TILE_ID_A4 = 5888;  // Wall top autotiles
        this.TILE_ID_A5 = 1536;  // Normal tiles (A5 starts at 1536, not 8000!)
        this.TILE_ID_B = 0;      // Lower layer tileset B
        this.TILE_ID_C = 256;    // Upper layer tileset C
        this.TILE_ID_D = 512;    // Upper layer tileset D
        this.TILE_ID_E = 768;    // Upper layer tileset E
        this.TILE_ID_MAX = 8192; // Maximum tile ID: A4 has 48 kinds (5888 + 48*48 = 8192)

        // Current state
        this.currentMap = null;
        this.savedMapState = null;
        this.currentTileset = null;
        this.tilesetTextures = {};
        this.textureCache = {}; // PERFORMANCE: Cache sub-textures to avoid recreating them
        this.a1AnimationCache = {}; // PERFORMANCE: Cache A1 animation frame textures
        this.container = null;
        this.parallaxSprite = null;
        this.mapMask = null;
        this.layers = {
            parallax: null,
            ground: null,
            lower: null,
            upper: null,
            shadow: null
        };

        // Callbacks
        this.onZoomChange = null;
        // Pixel-art layer caches: the cached texture gets scaled by the
        // zoom, so it must sample nearest — cacheAsTexture defaults to
        // 'linear', which blurred every zoom-in past 100%.
        // resolution MUST be 1: PIXI defaults the cache to the renderer's
        // resolution (devicePixelRatio), which rasterizes 48px tiles into
        // dpr-times texels (first resample) before the zoom scale (second
        // resample) — live sprites resample once, so on scaled desktops
        // every cache/uncache cycle while painting made the art "breathe".
        // At resolution 1 the cache is an exact 1:1 texel copy and renders
        // pixel-identically to the live sprites.
        this.layerCacheOptions = { scaleMode: 'nearest', resolution: 1 };

        // Animation state for A1 autotiles
        this.waterAnimationFrame = 0; // 0, 1, or 2 (ping-pong: 0→1→2→1→0)
        this.waterfallAnimationFrame = 0; // 0, 1, or 2 (straight: 0→1→2→0)
        this.waterAnimationDirection = 1; // 1 for forward, -1 for backward
        this.animationTicker = null;
        this.a1AnimationEnabled = true;
        // PERFORMANCE: Track A1 tile positions to avoid scanning entire map every frame
        this.a1TilePositions = []; // Array of {x, y, layerIndex, tileId, pixiLayer, sprites}
        // PERFORMANCE: Track all tile sprites by position for fast updates
        this.tileSprites = {}; // Map of "layer_x_y" -> array of sprite objects
        // PERFORMANCE: Layer-to-name map to avoid if-else chains per tile
        this._layerNameMap = null; // Initialized after layers are created

        // PERFORMANCE: Viewport culling - only render visible tiles
        this.useViewportCulling = true; // Enable for initial fast render
        this.viewportMargin = 5; // Number of extra tiles to render beyond visible area
        this.lazyLoadChunkSize = 100; // Number of tiles to load per lazy-load batch
        this.lazyLoadTimeBudgetMs = 8; // Max time to spend per lazy-load batch (8ms leaves plenty of frame budget)
        this.isLazyLoadingPaused = false; // Pause lazy-loading during user interaction
        this.lazyLoadTimerBatch = null; // Timer for lazy loading remaining tiles
        this.virtualMapCellThreshold = 128 * 128;
        this.virtualChunkSize = 32;
        this.virtualChunkHalo = 1;
        this._renderedTileBounds = null;
        this._renderedViewportKey = null;
        this._virtualChunkLayers = new Map();

        // PERFORMANCE: Debounce canvas resize during zoom to prevent lag
        this.resizeDebounceTimer = null;
        this.resizeDebounceMs = 100; // Wait 100ms after last zoom before resizing canvas
        this.pendingScale = null; // Track pending scale for debounced resize

        // Autotile tables from RPG Maker MZ
        this.FLOOR_AUTOTILE_TABLE = [
            [[2, 4], [1, 4], [2, 3], [1, 3]], [[2, 0], [1, 4], [2, 3], [1, 3]],
            [[2, 4], [3, 0], [2, 3], [1, 3]], [[2, 0], [3, 0], [2, 3], [1, 3]],
            [[2, 4], [1, 4], [2, 3], [3, 1]], [[2, 0], [1, 4], [2, 3], [3, 1]],
            [[2, 4], [3, 0], [2, 3], [3, 1]], [[2, 0], [3, 0], [2, 3], [3, 1]],
            [[2, 4], [1, 4], [2, 1], [1, 3]], [[2, 0], [1, 4], [2, 1], [1, 3]],
            [[2, 4], [3, 0], [2, 1], [1, 3]], [[2, 0], [3, 0], [2, 1], [1, 3]],
            [[2, 4], [1, 4], [2, 1], [3, 1]], [[2, 0], [1, 4], [2, 1], [3, 1]],
            [[2, 4], [3, 0], [2, 1], [3, 1]], [[2, 0], [3, 0], [2, 1], [3, 1]],
            [[0, 4], [1, 4], [0, 3], [1, 3]], [[0, 4], [3, 0], [0, 3], [1, 3]],
            [[0, 4], [1, 4], [0, 3], [3, 1]], [[0, 4], [3, 0], [0, 3], [3, 1]],
            [[2, 2], [1, 2], [2, 3], [1, 3]], [[2, 2], [1, 2], [2, 3], [3, 1]],
            [[2, 2], [1, 2], [2, 1], [1, 3]], [[2, 2], [1, 2], [2, 1], [3, 1]],
            [[2, 4], [3, 4], [2, 3], [3, 3]], [[2, 4], [3, 4], [2, 1], [3, 3]],
            [[2, 0], [3, 4], [2, 3], [3, 3]], [[2, 0], [3, 4], [2, 1], [3, 3]],
            [[2, 4], [1, 4], [2, 5], [1, 5]], [[2, 0], [1, 4], [2, 5], [1, 5]],
            [[2, 4], [3, 0], [2, 5], [1, 5]], [[2, 0], [3, 0], [2, 5], [1, 5]],
            [[0, 4], [3, 4], [0, 3], [3, 3]], [[2, 2], [1, 2], [2, 5], [1, 5]],
            [[0, 2], [1, 2], [0, 3], [1, 3]], [[0, 2], [1, 2], [0, 3], [3, 1]],
            [[2, 2], [3, 2], [2, 3], [3, 3]], [[2, 2], [3, 2], [2, 1], [3, 3]],
            [[2, 4], [3, 4], [2, 5], [3, 5]], [[2, 0], [3, 4], [2, 5], [3, 5]],
            [[0, 4], [1, 4], [0, 5], [1, 5]], [[0, 4], [3, 0], [0, 5], [1, 5]],
            [[0, 2], [3, 2], [0, 3], [3, 3]], [[0, 2], [1, 2], [0, 5], [1, 5]],
            [[0, 4], [3, 4], [0, 5], [3, 5]], [[2, 2], [3, 2], [2, 5], [3, 5]],
            [[0, 2], [3, 2], [0, 5], [3, 5]], [[0, 0], [1, 0], [0, 1], [1, 1]]
        ];

        this.WALL_AUTOTILE_TABLE = [
            [[2, 2], [1, 2], [2, 1], [1, 1]], [[0, 2], [1, 2], [0, 1], [1, 1]],
            [[2, 0], [1, 0], [2, 1], [1, 1]], [[0, 0], [1, 0], [0, 1], [1, 1]],
            [[2, 2], [3, 2], [2, 1], [3, 1]], [[0, 2], [3, 2], [0, 1], [3, 1]],
            [[2, 0], [3, 0], [2, 1], [3, 1]], [[0, 0], [3, 0], [0, 1], [3, 1]],
            [[2, 2], [1, 2], [2, 3], [1, 3]], [[0, 2], [1, 2], [0, 3], [1, 3]],
            [[2, 0], [1, 0], [2, 3], [1, 3]], [[0, 0], [1, 0], [0, 3], [1, 3]],
            [[2, 2], [3, 2], [2, 3], [3, 3]], [[0, 2], [3, 2], [0, 3], [3, 3]],
            [[2, 0], [3, 0], [2, 3], [3, 3]], [[0, 0], [3, 0], [0, 3], [3, 3]]
        ];

        this.WATERFALL_AUTOTILE_TABLE = [
            [[2, 0], [1, 0], [2, 1], [1, 1]], [[0, 0], [1, 0], [0, 1], [1, 1]],
            [[2, 0], [3, 0], [2, 1], [3, 1]], [[0, 0], [3, 0], [0, 1], [3, 1]]
        ];
    }

    /**
     * The project's tile size in pixels, from System.json.
     *
     * Read rather than cached at module load because the Database can change
     * it, and read defensively because the manager is built before the
     * database has necessarily finished loading.
     */
    readTileSize() {
        const metrics = (typeof RRTileMetrics !== 'undefined' && RRTileMetrics)
            || (typeof window !== 'undefined' && window.RRTileMetrics);
        if (!metrics) return 48;
        const system = this.databaseManager && typeof this.databaseManager.getSystem === 'function'
            ? this.databaseManager.getSystem()
            : null;
        return metrics.tileSizeOf(system);
    }

    /**
     * Re-read the tile size, reporting whether it moved.
     *
     * Called when a project or its database loads, since the manager is
     * constructed first and would otherwise keep whatever default it started
     * with for the life of the project.
     */
    refreshTileMetrics() {
        const size = this.readTileSize();
        if (size === this.TILE_SIZE) return false;
        this.TILE_SIZE = size;
        this.TILE_WIDTH = size;
        this.TILE_HEIGHT = size;
        return true;
    }

    async loadMap(mapId) {
        const generation = ++this._mapLoadGeneration;
        // Why the last load failed, for whoever tells the user; empty when it did not.
        this.lastLoadError = '';
        if (!this.fs || !this.path) {
            return false;
        }

        const previousMap = this.currentMap;
        const previousTileset = this.currentTileset;
        const previousSavedMapState = this.savedMapState;
        try {
            // Load map data
            const mapFile = `Map${String(mapId).padStart(3, '0')}.json`;
            const mapPath = this.path.join(this.projectPath, 'data', mapFile);

            if (!this.fs.existsSync(mapPath)) {
                this.lastLoadError = `${mapFile} is missing from the project's data folder.`;
                return false;
            }

            const maxMapBytes = globalThis.RR_LIMITS?.MAP_FILE_BYTES || 64 * 1024 * 1024;
            if (typeof this.fs.statSync === 'function' && this.fs.statSync(mapPath).size > maxMapBytes) {
                throw new RangeError(`Map ${mapId} exceeds the ${maxMapBytes}-byte editor safety limit`);
            }
            const mapData = RRJson.parse(this.fs.readFileSync(mapPath));
            const validMapSize = typeof globalThis.rrIsMapSizeSupported === 'function'
                ? globalThis.rrIsMapSizeSupported(mapData.width, mapData.height)
                : Number.isInteger(mapData.width) && Number.isInteger(mapData.height) &&
                    mapData.width >= 1 && mapData.width <= 512 && mapData.height >= 1 && mapData.height <= 512;
            if (!validMapSize) {
                throw new RangeError(`Map ${mapId} dimensions must be between 1x1 and 512x512`);
            }
            const expectedDataLength = mapData.width * mapData.height * 6;
            if (!Array.isArray(mapData.data) || mapData.data.length !== expectedDataLength) {
                throw new RangeError(`Map ${mapId} data must contain exactly ${expectedDataLength} entries`);
            }
            // Set the map ID (it's not stored in the JSON file)
            mapData.id = mapId;
            // Its 3D sidecar comes with it, and has to: grouping is painted on
            // the 2D canvas, so the file cannot wait for the 3D view to open.
            this.loadMapSidecar(mapData);

            return await this.commitLoadedMap(mapData, generation);
        } catch (error) {
            if (generation === this._mapLoadGeneration) {
                this.currentMap = previousMap;
                this.currentTileset = previousTileset;
                this.savedMapState = previousSavedMapState;
            }
            console.error(`Error loading map ${mapId}:`, error);
            if (generation === this._mapLoadGeneration) this.lastLoadError = String(error?.message || error || '');
            return false;
        }
    }

    /**
     * Put a map already in hand on the canvas: its tileset loaded, the old
     * textures freed, the map drawn and fitted. `loadMap` reads the file and
     * comes here; the Structure workshop hands in a plot it made itself.
     */
    async commitLoadedMap(mapData, generation) {
        const mapId = mapData.id;
        // Load tileset for this map
        let tileset = this.databaseManager.getTileset(mapData.tilesetId);
        if (!tileset) {
            console.warn(`Tileset ${mapData.tilesetId} not found for map ${mapId}; using first available tileset as fallback.`);
            tileset = this.databaseManager.getTilesets()[0];
            if (!tileset) {
                throw new Error(`No tileset is available for map ${mapId}`);
            }
        }
        // Load tileset images
        const tilesetTextures = await this.loadTilesetImages(tileset);
        if (this.destroyed || generation !== this._mapLoadGeneration) return false;

        // Commit only after every asynchronous dependency belongs to the
        // latest request. Until here the previously rendered map remains intact.
        for (const key in this.textureCache) {
            if (this.textureCache[key] && this.textureCache[key].destroy) {
                this.textureCache[key].destroy(false);
            }
        }
        for (const key in this.a1AnimationCache) {
            if (this.a1AnimationCache[key] && this.a1AnimationCache[key].destroy) {
                this.a1AnimationCache[key].destroy(false);
            }
        }
        this.textureCache = {};
        this.a1AnimationCache = {};
        this.currentMap = mapData;
        this.currentTileset = tileset;
        this.tilesetTextures = tilesetTextures;
        this._a2DecorKinds = null;

        // Create tilemap container
        this.createTilemapContainer();

        // Render the map
        this.renderMap();

        // Start with map at origin
        this.container.x = 0;
        this.container.y = 0;

        // A map smaller than the viewport at scale 1.0 opens fitted to it.
        // Larger maps open at 1.0. Only opening a map does this: the zoom is
        // the author's after that, and a window resize leaves it alone.
        this.fitSmallMap();

        // Shrink the PIXI canvas to the map's scaled dimensions so the
        // parallax doesn't render outside the actual map area.
        this.applyViewportCrop();

        // Update canvas size and scrollbars
        this.updateCanvasWrapperSize();
        this.updateScrollbars();
        this.captureSavedMapState();
        // The maps past its border, dimmed past its edges.
        try { globalThis.RRMapNeighbor2D?.sync(this); } catch (error) { console.warn('Neighboring maps:', error); }
        // The openings to the maps above and below, outlined.
        try { globalThis.RRMapLevelView?.sync2D(this); } catch (error) { console.warn('Maps above and below:', error); }
        return true;
    }

    /**
     * Open a map that has no file: the Structure workshop's plot. It is drawn
     * and edited like any map; `saveMap` hands it to `onWorkshopSave` instead
     * of writing a MapNNN file.
     */
    async loadMapObject(mapData) {
        const generation = ++this._mapLoadGeneration;
        const previousMap = this.currentMap, previousTileset = this.currentTileset, previousSavedMapState = this.savedMapState;
        try {
            return await this.commitLoadedMap(mapData, generation);
        } catch (error) {
            if (generation === this._mapLoadGeneration) {
                this.currentMap = previousMap;
                this.currentTileset = previousTileset;
                this.savedMapState = previousSavedMapState;
            }
            console.error('Error opening the workshop plot:', error);
            return false;
        }
    }

    cancelPendingMapLoad() {
        this._mapLoadGeneration++;
    }

    assetUrl(filePath) {
        return typeof window !== 'undefined' && window.RPGReactorAssetUrl
            ? window.RPGReactorAssetUrl(filePath)
            : 'file://' + filePath.replace(/\\/g, '/');
    }

    async loadTilesetImages(tileset) {
        const imgPath = this.path.join(this.projectPath, 'img', 'tilesets');
        const textures = {};

        // Load all tileset images (A1-A5, B, C, D, E)
        const promises = [];

        for (let i = 0; i < tileset.tilesetNames.length; i++) {
            const name = tileset.tilesetNames[i];
            if (!name) continue;

            const filePath = this.path.join(imgPath, name + '.png');

            const fileUrl = this.assetUrl(filePath);

            // PERFORMANCE: Skip existsSync — let PIXI.Assets.load handle missing files
            // via catch handler. This avoids blocking synchronous disk I/O per tileset image.
            const idx = i;
            promises.push(
                PIXI.Assets.load(fileUrl).then(texture => {
                    // Set texture wrap mode to CLAMP to prevent tiling/repeating (PIXI v8 API)
                    texture.source.style.addressMode = 'clamp-to-edge';
                    texture.source.style.scaleMode = 'nearest'; // Pixel-perfect
                    // PIXI v8 defaults to proper alpha handling for PNG files
                    textures[idx] = texture;
                }).catch(err => {
                    // An empty slot is skipped above, so reaching here means a
                    // sheet the tileset actually names could not be loaded.
                    // Swallowing it silently leaves every tile drawn from that
                    // sheet rendering as nothing, with no clue why.
                    console.warn(
                        `Tileset sheet ${idx} ("${name}") failed to load from ${fileUrl}:`,
                        err && err.message ? err.message : err);
                })
            );
        }

        await Promise.all(promises);
        return textures;
    }

    /** Sheet slot a tile id is drawn from, matching the engine's own mapping. */
    setNumberForTileId(tileId) {
        if (this.isTileA1(tileId)) return 0;
        if (this.isTileA2(tileId)) return 1;
        if (this.isTileA3(tileId)) return 2;
        if (this.isTileA4(tileId)) return 3;
        if (this.isTileA5(tileId)) return 4;
        if (tileId <= 0 || tileId >= this.TILE_ID_A5) return -1;
        return 5 + Math.floor(tileId / 256);
    }

    /** True if any tile currently on the map is drawn from one of these slots. */
    mapUsesSheets(slots) {
        const map = this.currentMap;
        if (!map || !Array.isArray(map.data)) return false;
        const wanted = new Set(slots);
        // Only the four tile planes; shadow (4) and region (5) are not sheets.
        const planeCells = map.width * map.height * 4;
        for (let i = 0; i < planeCells; i++) {
            const tileId = map.data[i];
            if (tileId > 0 && wanted.has(this.setNumberForTileId(tileId))) return true;
        }
        return false;
    }

    /**
     * Rebind tileset sheets after the database rewrites them, without reloading
     * the map.
     *
     * `currentTileset` is captured when the map opens, so a sheet assigned
     * afterwards is absent from the array `loadTilesetImages` walks and its
     * texture never loads — every tile painted from it then draws nothing.
     *
     * Only the slots whose filename actually changed are reloaded, and the
     * repaint is skipped entirely unless a tile currently on the map is drawn
     * from one of them. Assigning a sheet to a previously empty slot — the
     * common case — therefore costs one image load and no repaint at all. An
     * earlier version called `renderMap()` unconditionally on every tileset
     * save, which froze large maps.
     */
    async refreshTilesetImages(tileset) {
        const next = tileset || this.currentTileset;
        if (!next || !Array.isArray(next.tilesetNames)) return false;

        const previousNames = (this.currentTileset && this.currentTileset.tilesetNames) || [];
        const nextNames = next.tilesetNames;
        const changed = [];
        for (let i = 0; i < Math.max(previousNames.length, nextNames.length); i++) {
            if ((previousNames[i] || '') !== (nextNames[i] || '')) changed.push(i);
        }

        this.currentTileset = next;
        if (changed.length === 0) return false;

        const imgPath = this.path.join(this.projectPath, 'img', 'tilesets');
        await Promise.all(changed.map(index => {
            const name = nextNames[index];
            if (!name) {
                delete this.tilesetTextures[index];
                return Promise.resolve();
            }
            const fileUrl = this.assetUrl(this.path.join(imgPath, name + '.png'));
            return PIXI.Assets.load(fileUrl).then(texture => {
                texture.source.style.addressMode = 'clamp-to-edge';
                texture.source.style.scaleMode = 'nearest';
                this.tilesetTextures[index] = texture;
            }).catch(err => {
                delete this.tilesetTextures[index];
                console.warn(
                    `Tileset sheet ${index} ("${name}") failed to load from ${fileUrl}:`,
                    err && err.message ? err.message : err);
            });
        }));

        // Per-tile textures are cut from the sheets and keyed by slot, so the
        // entries belonging to a replaced sheet have to go. Everything else
        // stays, which is what keeps this cheap.
        const changedSlots = new Set(changed);
        for (const cache of [this.textureCache, this.a1AnimationCache]) {
            for (const key in cache) {
                const parts = key.split('_');
                // The animated water's frames ("a1_…") are all cut from the A1 sheet, slot 0.
                const slot = parts[0] === 'a1' ? 0 : Number(parts[0] === 'auto' ? parts[1] : parts[0]);
                if (!changedSlots.has(slot)) continue;
                if (cache[key] && cache[key].destroy) cache[key].destroy(false);
                delete cache[key];
            }
        }
        // The decoration table is read from the A2 sheet's pixels, slot 1.
        if (changedSlots.has(1)) this._a2DecorKinds = null;

        if (this.mapUsesSheets(changed)) {
            this.renderMap();
        }
        return true;
    }

    createTilemapContainer() {
        // Remove old container if exists
        if (this.container) {
            // The neighboring maps' strips outlive the container (RRMapNeighbor2D).
            globalThis.RRMapNeighbor2D?.detach(this);
            globalThis.RRMapLevelView?.detach(this);
            this.destroyAllVirtualChunkLayers();
            this.app.stage.removeChild(this.container);
            this.container.destroy({ children: true });
            // The underlay went down with the container; a destroyed Graphics
            // throws on its next clear(), which blocked every later map load.
            this._previewBackground = null;
        }

        // Create new container for tilemap. A gesture on the old one can no
        // longer end (its handlers went with it), so none is under way.
        this._zoomPadding = null;
        this._viewportGestures = 0;
        this._wheelGesture = false;
        this.container = new PIXI.Container();
        this.app.stage.addChild(this.container);

        // Position at origin so scrollbars work correctly
        this.container.x = 0;
        this.container.y = 0;

        // Enable interactive for dragging
        this.container.interactive = true;
        this.container.buttonMode = true;

        // Create layers
        this.layers.checkerboard = new PIXI.Container();
        this.layers.parallax = new PIXI.Container();
        this.layers.caveBlueprint = new PIXI.Container();
        this.layers.caveBlueprint.eventMode = 'none';
        this.layers.caveBlueprint.interactiveChildren = false;
        // Map image layers ($dataMap.rrImageLayers), one container per depth in the game's
        // order: behind the map, over the lower tiles, with the characters, over everything;
        // and the marks of the tiles a selected layer blocks. Nothing in them takes input.
        for (const name of ['imageBack', 'imageGround', 'imageSame', 'imageOver', 'imageMarks']) {
            this.layers[name] = new PIXI.Container();
            this.layers[name].eventMode = 'none';
            this.layers[name].interactiveChildren = false;
        }
        this.layers.ground = new PIXI.Container();
        this.layers.lower1 = new PIXI.Container();
        this.layers.lower2 = new PIXI.Container();
        this.layers.lower3 = new PIXI.Container();
        // MZ ☆ ("higher") tiles: one upper container per data z-slot,
        // stacked ABOVE every lower container. A tile whose tileset flag
        // has bit 0x10 renders up here regardless of its z-slot — that's
        // how a ☆ roof piece at z2 covers a tree at z3 in MZ.
        this.layers.upper0 = new PIXI.Container();
        this.layers.upper1 = new PIXI.Container();
        this.layers.upper2 = new PIXI.Container();
        this.layers.upper3 = new PIXI.Container();
        // A1 water/waterfall tiles animate by in-place texture swaps, which
        // a cached layer would freeze. They render into these small live
        // overlays (one per z-slot, drawn directly above their slot's
        // static container) so the big static containers can ALWAYS be
        // cached as textures — with water in the ground container, a large
        // water map left ~200k live sprites re-rendering every frame.
        this.layers.a1ground = new PIXI.Container();
        this.layers.a1lower1 = new PIXI.Container();
        this.layers.a1lower2 = new PIXI.Container();
        this.layers.a1lower3 = new PIXI.Container();
        this.layers.shadow = new PIXI.Container();
        this.layers.decalsLower = new PIXI.Container();
        this.layers.decalsUpper = new PIXI.Container();
        this.layers.decalsLower.eventMode = 'none';
        this.layers.decalsLower.interactiveChildren = false;
        this.layers.decalsUpper.eventMode = 'none';
        this.layers.decalsUpper.interactiveChildren = false;
        this.layers.layerHighlight = new PIXI.Container();

        // PERFORMANCE: Enable culling on all layers to skip rendering off-screen sprites
        this.layers.ground.cullable = true;
        this.layers.lower1.cullable = true;
        this.layers.lower2.cullable = true;
        this.layers.lower3.cullable = true;
        this.layers.upper0.cullable = true;
        this.layers.upper1.cullable = true;
        this.layers.upper2.cullable = true;
        this.layers.upper3.cullable = true;
        this.layers.a1ground.cullable = true;
        this.layers.a1lower1.cullable = true;
        this.layers.a1lower2.cullable = true;
        this.layers.a1lower3.cullable = true;
        this.layers.shadow.cullable = true;

        // PERFORMANCE: Build layer-to-name map for fast sprite tracking lookups.
        // Upper and A1 containers map to their z-slot's name: a cell holds
        // ONE tile per z-slot, so tracking keys stay per-slot no matter
        // which stack (lower/upper/A1) the sprite rendered into.
        this._layerNameMap = new Map([
            [this.layers.ground, 'ground'],
            [this.layers.lower1, 'lower1'],
            [this.layers.lower2, 'lower2'],
            [this.layers.lower3, 'lower3'],
            [this.layers.upper0, 'ground'],
            [this.layers.upper1, 'lower1'],
            [this.layers.upper2, 'lower2'],
            [this.layers.upper3, 'lower3'],
            [this.layers.a1ground, 'ground'],
            [this.layers.a1lower1, 'lower1'],
            [this.layers.a1lower2, 'lower2'],
            [this.layers.a1lower3, 'lower3'],
            [this.layers.shadow, 'shadow']
        ]);

        // Layers that must stay live (never cached as textures): the A1
        // overlays animate, and shadows are cheap and edited constantly.
        this._liveLayers = new Set([
            this.layers.a1ground,
            this.layers.a1lower1,
            this.layers.a1lower2,
            this.layers.a1lower3,
            this.layers.shadow,
            this.layers.decalsLower,
            this.layers.decalsUpper
        ]);

        // PIXI hit-tests every pointer move by walking the display tree, and a
        // tile layer holds a sprite per painted cell — tens of thousands of
        // them on a large map, visited on every move of the mouse. Nothing
        // listens on a tile: the map's handlers sit on this container and
        // work out the cell from the pointer. The sprites only served as
        // "something is under the pointer" so the event reached the
        // container, which the hit surface below now does with one test
        // against the map rectangle. Media surfaces, events and the other
        // overlays that do take input live outside these layers and are
        // still walked.
        for (const name of ['checkerboard', 'parallax', 'ground', 'lower1', 'lower2', 'lower3',
            'upper0', 'upper1', 'upper2', 'upper3', 'a1ground', 'a1lower1', 'a1lower2', 'a1lower3', 'shadow']) {
            this.layers[name].interactiveChildren = false;
        }
        this._hitSurface = new PIXI.Container();
        this._hitSurface.label = 'Map hit surface';
        this._hitSurface.hitArea = {
            contains: (x, y) => !!this.currentMap && x >= 0 && y >= 0 &&
                x < this.currentMap.width * this.TILE_WIDTH && y < this.currentMap.height * this.TILE_HEIGHT
        };

        // Add layers in correct rendering order (bottom to top). Each A1
        // overlay draws directly above its z-slot's static container, so
        // stacking between z-slots is unchanged. RPG Maker draws shadows
        // after both base planes (z0 and z1), then draws decorations (z2/z3).
        // The hit surface goes first, under everything, so anything that
        // does take input above it is still found first.
        this.container.addChild(this._hitSurface);
        this.container.addChild(this.layers.checkerboard);
        this.container.addChild(this.layers.parallax);
        this.container.addChild(this.layers.caveBlueprint);
        this.container.addChild(this.layers.imageBack);
        this.container.addChild(this.layers.ground);
        this.container.addChild(this.layers.a1ground);
        this.container.addChild(this.layers.lower1);
        this.container.addChild(this.layers.a1lower1);
        this.container.addChild(this.layers.shadow);
        this.container.addChild(this.layers.lower2);
        this.container.addChild(this.layers.a1lower2);
        this.container.addChild(this.layers.lower3);
        this.container.addChild(this.layers.a1lower3);
        this.container.addChild(this.layers.decalsLower);
        this.container.addChild(this.layers.imageGround);
        this.container.addChild(this.layers.imageSame);
        this.container.addChild(this.layers.upper0);
        this.container.addChild(this.layers.upper1);
        this.container.addChild(this.layers.upper2);
        this.container.addChild(this.layers.upper3);
        this.container.addChild(this.layers.decalsUpper);
        this.container.addChild(this.layers.imageOver);
        this.container.addChild(this.layers.imageMarks);
        this.container.addChild(this.layers.layerHighlight);
        this.drawGrid();
        this.drawPassage();

        // Containers are recreated on setup — re-apply any active layer
        // dimming so switching maps keeps the editing context visible.
        this.setLayerDimming(this._layerDimMode ?? 'auto');

        // Add panning support
        this.setupPanning();
    }

    /**
     * A line at every tile boundary, over the map.
     *
     * Drawn from `TILE_WIDTH`/`TILE_HEIGHT` rather than a constant, so it
     * matches whatever size the project chose in System 2 — a 32-pixel project
     * gets a 32-pixel grid. Above every tile layer and below the editing
     * overlays, and faint enough to read as a guide rather than as artwork.
     */
    drawGrid() {
        this.requestRender();
        if (typeof PIXI === "undefined" || !this.container) return;
        if (this.gridLayer) {
            this.gridLayer.parent?.removeChild(this.gridLayer);
            this.gridLayer.destroy({ children: true });
            this.gridLayer = null;
        }
        if (!this.currentMap) return;

        const width = this.currentMap.width * this.TILE_WIDTH;
        const height = this.currentMap.height * this.TILE_HEIGHT;
        const graphics = new PIXI.Graphics();
        for (let x = 0; x <= this.currentMap.width; x++) {
            const at = x * this.TILE_WIDTH;
            graphics.moveTo(at, 0).lineTo(at, height);
        }
        for (let y = 0; y <= this.currentMap.height; y++) {
            const at = y * this.TILE_HEIGHT;
            graphics.moveTo(0, at).lineTo(width, at);
        }
        // pixelLine keeps the stroke one device pixel at every zoom. A plain
        // width-1 stroke lives in world space: zoomed out it goes sub-pixel
        // and lines alias away, zoomed in it fattens.
        graphics.stroke({ width: 1, color: 0xffffff, alpha: 0.16, pixelLine: true });
        // Major lines over the minor ones, every so many tiles (Options › Major Grid Lines).
        const major = this.majorGridSteps();
        if (major) {
            for (let x = major.x; x < this.currentMap.width; x += major.x) {
                const at = x * this.TILE_WIDTH;
                graphics.moveTo(at, 0).lineTo(at, height);
            }
            for (let y = major.y; y < this.currentMap.height; y += major.y) {
                const at = y * this.TILE_HEIGHT;
                graphics.moveTo(0, at).lineTo(width, at);
            }
            graphics.stroke({ width: 1, color: 0xffffff, alpha: 0.5, pixelLine: true });
        }
        graphics.eventMode = "none";
        graphics.visible = this.gridVisible === true;

        this.gridLayer = graphics;
        this.container.addChild(graphics);
    }

    /**
     * How far apart the grid's major lines are, in tiles: { x, y }, or null for none.
     * 'screen' (the default) is as many whole tiles as one screen of the game shows.
     */
    majorGridSteps() {
        const options = typeof window !== 'undefined' ? window.reactor?.optionsManager : null;
        const choice = options?.getMajorGrid ? options.getMajorGrid() : 'screen';
        if (choice === 'off') return null;
        if (choice === 'screen') {
            const system = this.databaseManager?.getSystem?.() || null;
            const advanced = (system && system.advanced) || {};
            const screenWidth = Number(advanced.screenWidth) || 816, screenHeight = Number(advanced.screenHeight) || 624;
            return {
                x: Math.max(1, Math.floor(screenWidth / this.TILE_WIDTH)),
                y: Math.max(1, Math.floor(screenHeight / this.TILE_HEIGHT))
            };
        }
        const every = Number(choice);
        return every > 0 ? { x: every, y: every } : null;
    }

    /**
     * Put tile (x, y) in the middle of the view, and outline it for a moment so the eye finds it.
     * Returns whether there was a map to move.
     */
    centerOnTile(x, y) {
        if (!this.currentMap || !this.container) return false;
        const size = this.viewportSize();
        if (!size || !(size.width > 0) || !(size.height > 0)) return false;
        const scale = this.container.scale.x || 1;
        this.setViewportTransform(
            size.width / 2 - (x + 0.5) * this.TILE_WIDTH * scale,
            size.height / 2 - (y + 0.5) * this.TILE_HEIGHT * scale,
            scale);
        this.updateScrollbars?.();
        this.scheduleVirtualViewportRefresh?.();
        if (typeof PIXI !== 'undefined') {
            if (this._gotoMarker) { clearTimeout(this._gotoMarker.timer); this._gotoMarker.graphics.destroy(); }
            const graphics = new PIXI.Graphics();
            graphics.rect(x * this.TILE_WIDTH, y * this.TILE_HEIGHT, this.TILE_WIDTH, this.TILE_HEIGHT)
                .stroke({ width: 3, color: 0xffd529, alpha: 1 });
            graphics.eventMode = 'none';
            this.container.addChild(graphics);
            const marker = { graphics, timer: null };
            marker.timer = setTimeout(() => {
                if (this._gotoMarker !== marker) return;
                this._gotoMarker = null;
                graphics.destroy();
                this.requestRender();
            }, 1500);
            this._gotoMarker = marker;
        }
        this.requestRender();
        return true;
    }

    /** Show or hide the tile grid. */
    setGridVisible(on) {
        this.requestRender();
        this.gridVisible = on === true;
        if (this.gridLayer) this.gridLayer.visible = this.gridVisible;
    }

    /**
     * What can walk on a cell, by the game's own reading: layers top down,
     * a star tile skipped, the first tile with a say decides; a cell with
     * no tile cannot be walked on - except on a room floor (a 3D map with
     * `reactor3d.room`), where bare floor is the parallax plane.
     * Returns the blocked direction bits (0x0f = nothing passes) and
     * whether the cell was empty.
     */
    static tilePassage(data, width, height, flags, x, y, roomFloor, flips = null) {
        let blocked = 0, decided = false, empty = true;
        for (let z = 3; z >= 0; z--) {
            const tileId = data[(z * height + y) * width + x] || 0;
            if (tileId === 0) continue;
            const flag = flags[tileId] || 0;
            if (flag & 0x10) continue;
            empty = false;
            blocked = flag & 0x0f;
            // A turned tile (the map's rrTileFlips) blocks the sides its picture shows blocked, as in the game.
            if (flips && blocked && blocked !== 0x0f && typeof RRTileTransforms !== 'undefined' && RRTileTransforms.canTransform(tileId)) {
                const bits = RRTileTransforms.read(flips, x, y, z);
                if (bits) blocked = RRTileTransforms.passageBits(blocked, bits) & 0x0f;
            }
            decided = true;
            break;
        }
        if (!decided) blocked = empty && roomFloor ? 0 : 0x0f;
        return { blocked, empty };
    }

    /**
     * RPG Maker's passage marks, on the map: an X where nothing can walk,
     * a red edge on a side that cannot be crossed, and red under the tiles
     * a placed 3D model blocks (its footprint, as the game tests it).
     */
    drawPassage() {
        this.requestRender();
        if (typeof PIXI === "undefined" || !this.container) return;
        if (this.passageLayer) {
            this.passageLayer.parent?.removeChild(this.passageLayer);
            this.passageLayer.destroy({ children: true });
            this.passageLayer = null;
        }
        this._passageGeneration = (this._passageGeneration || 0) + 1;
        // A 2D structure's phantom map shows its passability marks while a mark tool is out (Structure2DWorkshop).
        const workshopMarks = typeof this.workshopMarks === 'function' ? this.workshopMarks() : null;
        if (!this.currentMap || (!this.passageVisible && !workshopMarks)) return;
        const map = this.currentMap;
        const flags = (this.currentTileset && this.currentTileset.flags) || [];
        const tw = this.TILE_WIDTH, th = this.TILE_HEIGHT;
        const roomFloor = !!(typeof Reactor3D !== "undefined" && Reactor3D.roomFor && Reactor3D.isMap3D
            && Reactor3D.roomFor(map) && Reactor3D.isMap3D(map));
        const layer = new PIXI.Container();
        layer.eventMode = "none";
        const marks = new PIXI.Graphics();
        const inset = Math.max(2, Math.round(tw * 0.18));
        const imageSolid = (typeof window !== "undefined" && window.reactor?.mapImageLayersManager?.solidTest(map)) || null;
        const open = new PIXI.Graphics();
        for (let y = 0; y < map.height && this.passageVisible; y++) {
            for (let x = 0; x < map.width; x++) {
                // A cell a placed 2D structure says (rrPassage, read before the tiles in the game): open, blocked, or
                // blocked on some sides (16 + the sides' bits).
                const marked = map.rrPassage ? Number(map.rrPassage[`${x},${y}`]) || 0 : 0;
                if (marked === 1) { open.circle(x * tw + tw / 2, y * th + th / 2, tw / 2 - inset); continue; }
                // A picture at the characters' depth stops movement where it is solid, as an impassable tile does.
                const blocked = marked > 16 && marked < 31 ? marked - 16 : marked === 2 || (imageSolid && imageSolid(x, y)) ? 0x0f
                    : TilemapManager.tilePassage(map.data, map.width, map.height, flags, x, y, roomFloor, map.rrTileFlips || null).blocked;
                if (!blocked) continue;
                const px = x * tw, py = y * th;
                if (blocked === 0x0f) {
                    marks.moveTo(px + inset, py + inset).lineTo(px + tw - inset, py + th - inset);
                    marks.moveTo(px + tw - inset, py + inset).lineTo(px + inset, py + th - inset);
                    continue;
                }
                // Bits: 1 down, 2 left, 4 right, 8 up - the side that cannot be crossed.
                if (blocked & 1) marks.moveTo(px + inset, py + th - inset).lineTo(px + tw - inset, py + th - inset);
                if (blocked & 2) marks.moveTo(px + inset, py + inset).lineTo(px + inset, py + th - inset);
                if (blocked & 4) marks.moveTo(px + tw - inset, py + inset).lineTo(px + tw - inset, py + th - inset);
                if (blocked & 8) marks.moveTo(px + inset, py + inset).lineTo(px + tw - inset, py + inset);
            }
        }
        marks.stroke({ width: Math.max(2, Math.round(tw * 0.06)), color: 0xff4040, alpha: 0.85 });
        open.stroke({ width: Math.max(2, Math.round(tw * 0.06)), color: 0x40d070, alpha: 0.85 });
        layer.addChild(marks);
        layer.addChild(open);
        if (workshopMarks) layer.addChild(TilemapManager.workshopMarkGraphics(workshopMarks, tw, th));
        this.passageLayer = layer;
        this.container.addChild(layer);
        this._drawModelPassage(layer, tw, th);
    }

    /** A 2D structure's marks on its phantom map: X blocked (red), O open (green), ★ walk underneath (gold), a red
     *  bar on each side a dN mark blocks. */
    static workshopMarkGraphics(passage, tw, th) {
        const g = new PIXI.Graphics(), inset = Math.max(3, Math.round(tw * 0.2)), width = Math.max(2, Math.round(tw * 0.08));
        const fills = { X: 0xff4040, O: 0x40d070, '*': 0xffd700 };
        for (const [cell, mark] of Object.entries(passage || {})) {
            const m = /^(\d+),(\d+)$/.exec(cell);
            // Blocked on some sides (dN): a red bar along each side that cannot be crossed.
            const sides = m && /^d(\d+)$/.exec(String(mark));
            if (sides) {
                const bits = Number(sides[1]), px = Number(m[1]) * tw, py = Number(m[2]) * th, e = Math.max(3, Math.round(tw * 0.1));
                g.rect(px + 1, py + 1, tw - 2, th - 2).fill({ color: 0xff4040, alpha: 0.08 });
                if (bits & 8) g.rect(px + 1, py + 1, tw - 2, e);
                if (bits & 1) g.rect(px + 1, py + th - 1 - e, tw - 2, e);
                if (bits & 2) g.rect(px + 1, py + 1, e, th - 2);
                if (bits & 4) g.rect(px + tw - 1 - e, py + 1, e, th - 2);
                g.fill({ color: 0xff4040, alpha: 0.9 });
                continue;
            }
            if (!m || !fills[mark]) continue;
            const px = Number(m[1]) * tw, py = Number(m[2]) * th, cx = px + tw / 2, cy = py + th / 2;
            g.rect(px + 1, py + 1, tw - 2, th - 2).fill({ color: fills[mark], alpha: 0.18 });
            if (mark === 'X') g.moveTo(px + inset, py + inset).lineTo(px + tw - inset, py + th - inset).moveTo(px + tw - inset, py + inset).lineTo(px + inset, py + th - inset);
            else if (mark === 'O') g.circle(cx, cy, tw / 2 - inset);
            else {
                const outer = tw / 2 - inset, inner = outer * 0.45, points = [];
                for (let i = 0; i < 10; i++) { const r = i % 2 ? inner : outer, a = -Math.PI / 2 + i * Math.PI / 5; points.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
                g.poly(points);
            }
            g.stroke({ width, color: fills[mark], alpha: 0.95 });
        }
        g.eventMode = 'none';
        return g;
    }

    /**
     * Every 3D model standing on the map with where and how it stands: the
     * props of the sidecar and the events whose previewed page is bound to
     * a model. What the passage overlays (flat and 3D) draw footprints for.
     */
    static modelPlacements(mapData) {
        if (!mapData || typeof Reactor3D === "undefined" || !Reactor3D.normalizeModelSpec) return [];
        const out = [];
        const elevation = typeof window !== "undefined" ? window.RRMapElevation : null;
        if (elevation && typeof ModelPropsManager !== "undefined") {
            for (const prop of elevation.props(mapData)) {
                // One set to be walked through blocks nothing in the game.
                if (prop.passable) continue;
                const spec = Reactor3D.normalizeModelSpec(ModelPropsManager.specOf(prop));
                if (spec) out.push({ spec, direction: prop.direction, x: prop.x, y: prop.y, z: prop.z || 0, prop });
            }
        }
        if (Reactor3D.eventModelSpec) {
            for (const event of mapData.events || []) {
                if (!event) continue;
                const index = typeof MapEditor3D !== "undefined" && MapEditor3D.previewPageIndex
                    ? MapEditor3D.previewPageIndex(mapData, event) : 0;
                if (index === null) continue;
                const spec = typeof MapEditor3D !== 'undefined' && MapEditor3D.previewModelSpec
                    ? MapEditor3D.previewModelSpec(mapData, event, index) : Reactor3D.eventModelSpec(mapData, event.id, index);
                if (!spec) continue;
                const page = event.pages && event.pages[index];
                const z = Reactor3D.eventZAt ? Reactor3D.eventZAt(mapData, event.id) : 0;
                out.push({ spec, direction: page?.image?.rrDir8 || page?.image?.direction || 2, x: event.x, y: event.y, z, event });
            }
        }
        return out;
    }

    /**
     * Whether a model lifted `z` tiles off the ground is in the way of someone walking on it, by the game's
     * rule (`Reactor3D.charactersOverlapVertically`): a walker is 1.5 tiles tall, and the model as tall as
     * its mesh at this size (its size, until the mesh is in).
     */
    static modelBlocksWalker(z, spec, template = null) {
        const lift = Number(z) || 0;
        if (lift >= 1.5 - 1e-6) return false;
        if (lift >= 0) return true;
        const size = spec && spec.size > 0 ? spec.size : 2;
        const extent = template && template.userData && template.userData.glbSize;
        let tall = Math.max(0.25, size);
        if (extent) {
            const span = Math.max(extent.x, extent.y, extent.z, 0.0001), stretch = (spec && spec.stretch) || [1, 1, 1];
            tall = Math.max(0.25, extent.y / span * size * (spec && spec.scale > 0 ? spec.scale : 1) * stretch[1]);
        }
        return lift + tall > 1e-6;
    }

    /** The tiles placed 3D models (props and model events) block, in red, once their templates are in. */
    _drawModelPassage(layer, tw, th) {
        const placements = TilemapManager.modelPlacements(this.currentMap);
        if (!placements.length || typeof RREventPreviewModels === "undefined" || !Reactor3D.blockedTilesFor) return;
        const generation = this._passageGeneration;
        const project = this.projectController?.getCurrentProject
            ? this.projectController.getCurrentProject() : this.projectController?.currentProject;
        const map3d = this.projectController?.mapEditor3D || null;
        for (const placed of placements) {
            // A model in the air blocks nothing on the ground: one a walker's height up, as the game has it.
            const { spec } = placed;
            if (!TilemapManager.modelBlocksWalker(placed.z, spec)) continue;
            RREventPreviewModels.templateFor(project, spec, map3d).then(template => {
                if (!template || generation !== this._passageGeneration || !layer.parent) return;
                if (!TilemapManager.modelBlocksWalker(placed.z, spec, template)) return;
                const tiles = Reactor3D.blockedTilesFor(template, template.userData.reactorSidecar, spec, placed.direction, placed.x, placed.y);
                if (!tiles.length) return;
                const fill = new PIXI.Graphics();
                for (const tile of tiles) fill.rect(tile.x * tw + 1, tile.y * th + 1, tw - 2, th - 2);
                fill.fill({ color: 0xff4040, alpha: 0.22 });
                fill.eventMode = "none";
                layer.addChildAt(fill, 0);
            }).catch(() => {});
        }
    }

    /** Show or hide the passage marks. */
    setPassageVisible(on) {
        this.requestRender();
        this.passageVisible = on === true;
        this.drawPassage();
    }

    /** Redraw the passage marks after tiles or props changed, once per frame. */
    refreshPassage() {
        // A phantom map's marks show while a mark tool is out, the Passage view on or off.
        if ((!this.passageVisible && typeof this.workshopMarks !== 'function') || this._passageRefresh) return;
        const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn => setTimeout(fn, 16));
        this._passageRefresh = schedule(() => {
            this._passageRefresh = null;
            this.drawPassage();
        });
    }

    /**
     * MZ-style layer editing feedback: while a specific layer (0-3) is
     * selected in the toolbar, every OTHER tile layer renders semi-
     * transparent so it's obvious which tiles live on the active layer.
     * 'auto' restores full opacity. Works per z-slot because each data
     * z-slot renders into its own container (ground/lowerN plus its ☆
     * upper twin); shadows belong to the A layer (z0) for this purpose.
     */
    setLayerDimming(layerMode) {
        this.requestRender();
        this._layerDimMode = layerMode;
        const DIM = 0.35;
        const sel = layerMode === 'auto' ? null : layerMode;
        const apply = (name, z) => {
            const layer = this.layers[name];
            if (layer) layer.alpha = (sel === null || sel === z) ? 1 : DIM;
        };
        apply('ground', 0);
        apply('upper0', 0);
        apply('a1ground', 0);
        apply('shadow', 0);
        apply('lower1', 1);
        apply('upper1', 1);
        apply('a1lower1', 1);
        apply('lower2', 2);
        apply('upper2', 2);
        apply('a1lower2', 2);
        apply('lower3', 3);
        apply('upper3', 3);
        apply('a1lower3', 3);
        // Sub-grid tiles: Layers 1 and 2 lay them under the characters, 3 and 4 over them.
        if (this.layers.decalsLower) this.layers.decalsLower.alpha = sel === null || sel < 2 ? 1 : DIM;
        if (this.layers.decalsUpper) this.layers.decalsUpper.alpha = sel === null || sel >= 2 ? 1 : DIM;
    }

    /**
     * Ask for the map to be drawn on the next frame. The render scheduler
     * sees most changes on its own (see MapRenderScheduler); the editing
     * paths say so anyway, because a missed frame is a map showing
     * something that is no longer true.
     */
    requestRender() {
        this.app?.requestRender?.();
    }

    setupPanning() {
        this.installCellPicker();
        let isDragging = false;
        let dragStart = { x: 0, y: 0 };
        const canvasContainer = document.getElementById('canvas-container');

        // Middle mouse button or Shift+drag for panning. The view scrolls by
        // moving the PIXI container (like the custom scrollbars do) —
        // #canvas-container is overflow:hidden and the canvas is cropped to
        // the viewport, so DOM scrollLeft/scrollTop are pinned at 0 and
        // panning through them silently did nothing.
        this.installSpacePan(canvasContainer);
        this.container.on('pointerdown', (event) => {
            const shiftPressed = Boolean(event.data.originalEvent.shiftKey);
            const shiftClaimedByPainter = shiftPressed && event.data.button === 0 &&
                this.shouldBypassShiftPanning?.(event);
            const spacePan = this.spacePanHeld === true && event.data.button === 0;
            if (event.data.button === 1 || (shiftPressed && !shiftClaimedByPainter) || spacePan) {
                if (!isDragging) this.beginViewportGesture();
                isDragging = true;
                dragStart = {
                    x: event.data.global.x - this.container.x,
                    y: event.data.global.y - this.container.y
                };
                event.stopPropagation(); // Prevent tile painting while panning
            }
        });

        this.container.on('pointermove', (event) => {
            if (isDragging) {
                // Clamp here, as the view moves, rather than leaving it to the
                // scrollbar refresh. That refresh is throttled to one frame,
                // so a drag past the edge was drawn out of bounds and yanked
                // back a frame later, over and over: the map jittered against
                // its own edge for as long as you kept pulling.
                this.setViewportTransform(
                    event.data.global.x - dragStart.x,
                    event.data.global.y - dragStart.y,
                    this.container.scale.x);

                // Re-anchor to where the view actually is. Without this the
                // drag keeps accumulating past the edge and the map does not
                // move again until that overshoot has been pulled back out,
                // which reads as the pan sticking.
                dragStart.x = event.data.global.x - this.container.x;
                dragStart.y = event.data.global.y - this.container.y;

                // The thumbs only need repositioning, so one update a frame is
                // still enough for them.
                if (!this.scrollbarUpdateScheduled) {
                    this.scrollbarUpdateScheduled = true;
                    requestAnimationFrame(() => {
                        this.updateScrollbars();
                        this.scrollbarUpdateScheduled = false;
                    });
                }
            }
        });

        const endDrag = () => {
            if (isDragging) this.endViewportGesture();
            isDragging = false;
            this.scheduleVirtualViewportRefresh();
        };
        this.container.on('pointerup', endDrag);
        this.container.on('pointerupoutside', endDrag);

        // Remove any existing custom scrollbar elements
        if (canvasContainer) {
            const existingScrollbars = canvasContainer.querySelectorAll('.custom-scrollbar, .custom-scrollbar-corner');
            existingScrollbars.forEach(el => el.remove());
        }

        // Initialize custom scrollbars
        this.initCustomScrollbars(canvasContainer);

        // Mouse wheel zoom — REPLACE any previous handler: setupPanning runs
        // on every map load against the persistent #canvas-container, and
        // stacked handlers compounded the zoom step (5 map loads made one
        // wheel notch zoom ~1.6x and resize the renderer five times).
        if (canvasContainer) {
            if (canvasContainer.__rrWheelZoomHandler) {
                canvasContainer.removeEventListener('wheel', canvasContainer.__rrWheelZoomHandler);
            }
            canvasContainer.__rrWheelZoomHandler = (event) => {
                // The Build bar and its side panel sit over the map in this container: a wheel there scrolls their
                // lists (a page of blueprints), it does not zoom the map under them.
                if (event.target && event.target.closest && event.target.closest('#build-panel, #build-hotbar, .rr-build-floating-dock')) return;
                event.preventDefault();
                if (!this.currentMap) return;

                // A wheel or a touchpad can send several events a frame, and
                // each one used to re-crop the canvas, rebuild the visible
                // tile window and move the scrollbars. Collect them, and
                // apply the lot once in the next frame: every notch still
                // counts as one zoom step, taken in order, about the pointer's
                // latest position.
                const pending = this._pendingWheelZoom || (this._pendingWheelZoom = { steps: [], frame: null });
                pending.steps.push(event.deltaY > 0 ? 0.9 : 1.1);
                pending.clientX = event.clientX;
                pending.clientY = event.clientY;
                this.beginViewportGesture('wheel');
                if (pending.frame !== null) return;
                if (typeof requestAnimationFrame !== 'function') {
                    this.applyPendingWheelZoom();
                    return;
                }
                pending.frame = requestAnimationFrame(() => this.applyPendingWheelZoom());
            };
            canvasContainer.addEventListener('wheel', canvasContainer.__rrWheelZoomHandler, { passive: false });
        }

        // Handle window resize - adjust zoom to maintain minimum constraints
        // (same dedupe: one live handler regardless of how many maps loaded).
        // Once a frame, like ProjectController's: a dragged window edge
        // fires resize far more often than the screen can show.
        if (window.__rrTilemapResizeHandler) {
            window.removeEventListener('resize', window.__rrTilemapResizeHandler);
        }
        let resizeFrame = null;
        const onResize = () => {
            resizeFrame = null;
            if (!this.currentMap || !this.container) return;
            // The zoom is kept: a larger window shows more around the map, not a larger map (issue 112).
            this.updateCanvasSize();
            this.ensureVirtualViewportCoverage();
            // After ProjectController's resize handler has sized the renderer.
            this.applyViewportCrop();
        };
        window.__rrTilemapResizeHandler = () => {
            this._viewportSize = null;
            if (resizeFrame !== null) return;
            if (typeof requestAnimationFrame !== 'function') {
                onResize();
                return;
            }
            resizeFrame = requestAnimationFrame(onResize);
        };
        window.addEventListener('resize', window.__rrTilemapResizeHandler);
    }

    /**
     * A tool that takes the map's clicks by the tile (`this.cellPicker`: { onCell, onHover, onRight, onLeave, onEscape,
     * cursor }): a 2D structure's passability marks on its phantom map, a 2D structure being placed. While one is set,
     * clicks on the flat map go to it and paint no tiles, except those its `passes(event)` lets through.
     * Listened for on the map's container, before the map.
     */
    installCellPicker() {
        const host = typeof document !== 'undefined' ? document.getElementById('canvas-container') : null;
        if (!host || host.__rrCellPicker) return;
        host.__rrCellPicker = true;
        let down = false;
        const active = event => {
            const picker = this.cellPicker;
            if (!picker || !this.currentMap || window.reactor?.mapEditor3D?.enabled) return null;
            return event.target && event.target.tagName === 'CANVAS' ? picker : null;
        };
        const cell = event => {
            const canvas = this.app?.canvas || this.app?.view || host.querySelector('canvas');
            if (!canvas || !this.container) return null;
            const rect = canvas.getBoundingClientRect(), scale = this.container.scale.x || 1;
            const x = Math.floor((event.clientX - rect.left - this.container.x) / (this.TILE_WIDTH * scale));
            const y = Math.floor((event.clientY - rect.top - this.container.y) / (this.TILE_HEIGHT * scale));
            return x >= 0 && y >= 0 && x < this.currentMap.width && y < this.currentMap.height ? [x, y] : null;
        };
        host.addEventListener('pointerdown', event => {
            const picker = active(event);
            if (!picker || event.button === 1 || event.shiftKey) return;
            // A picker may let some clicks through: a 2D structure's plot lets a video and its handles have theirs.
            if (picker.passes?.(event)) return;
            event.stopPropagation(); event.preventDefault();
            const at = cell(event);
            if (!at) return;
            if (event.button === 2) { picker.onRight?.(at[0], at[1], event); return; }
            if (event.button !== 0) return;
            down = true;
            picker.onCell?.(at[0], at[1], event);
        }, true);
        host.addEventListener('pointermove', event => {
            const picker = this.cellPicker;
            if (!picker || !this.currentMap) return;
            if (!active(event)) { picker.onLeave?.(); return; }
            const at = cell(event);
            host.style.cursor = picker.cursor || '';
            if (!at) { picker.onLeave?.(); return; }
            picker.onHover?.(at[0], at[1]);
            // A mark tool paints along a drag; placing takes one click a copy.
            if (down && picker.drag !== false && !picker.onHover) picker.onCell?.(at[0], at[1], event);
            if (down) event.stopPropagation();
        }, true);
        window.addEventListener('pointerup', () => { down = false; }, true);
        host.addEventListener('contextmenu', event => { if (active(event)) { event.preventDefault(); event.stopPropagation(); } }, true);
        host.addEventListener('pointerleave', () => { this.cellPicker?.onLeave?.(); host.style.cursor = ''; });
        window.addEventListener('keydown', event => {
            if (event.key === 'Escape' && this.cellPicker?.onEscape && this.currentMap) { this.cellPicker.onEscape(); host.style.cursor = ''; }
        }, true);
    }

    /** Where tiles x, y to x + w, y + h stand on the screen, in the map container's own pixels (for a preview over the map). */
    tileBox(x, y, w = 1, h = 1) {
        const host = typeof document !== 'undefined' ? document.getElementById('canvas-container') : null;
        const canvas = this.app?.canvas || this.app?.view || host?.querySelector('canvas');
        if (!host || !canvas || !this.container) return null;
        const hostRect = host.getBoundingClientRect(), rect = canvas.getBoundingClientRect(), scale = this.container.scale.x || 1;
        return {
            left: rect.left - hostRect.left + this.container.x + x * this.TILE_WIDTH * scale,
            top: rect.top - hostRect.top + this.container.y + y * this.TILE_HEIGHT * scale,
            width: w * this.TILE_WIDTH * scale, height: h * this.TILE_HEIGHT * scale
        };
    }

    /** Database › Structures › Use on the map, for a 2D structure: place it with the next clicks (Structure2DStamp). */
    startStructure2DStamp(file) {
        return window.reactor?.structure2DStamp?.start?.(file) || false;
    }

    /**
     * Space held over the map turns a left drag into a pan, as in Tiled (the middle button and Shift+drag
     * pan too). The key counts only while the pointer is over the map: anywhere else Space is still the
     * key that presses a focused button. Listened for once, on the persistent #canvas-container.
     */
    installSpacePan(host) {
        if (!host || host.__rrSpacePan || typeof window === 'undefined') return;
        host.__rrSpacePan = true;
        let over = false;
        const typing = target => !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
            || target.tagName === 'SELECT' || target.isContentEditable);
        const release = () => {
            if (!this.spacePanHeld) return;
            this.spacePanHeld = false;
            host.classList.remove('rr-space-pan');
        };
        host.addEventListener('pointerenter', () => { over = true; });
        host.addEventListener('pointerleave', () => { over = false; });
        window.addEventListener('keydown', event => {
            if (event.key !== ' ' || event.ctrlKey || event.altKey || event.metaKey) return;
            if (!over || !this.currentMap || typing(event.target)) return;
            // The 3D view has its own camera, and Space there is not ours.
            if (window.reactor?.mapEditor3D?.isEnabled?.()) return;
            // Also on repeats: an unhandled Space would press whichever toolbar button was clicked last.
            event.preventDefault();
            if (this.spacePanHeld) return;
            this.spacePanHeld = true;
            host.classList.add('rr-space-pan');
        }, true);
        window.addEventListener('keyup', event => {
            if (event.key !== ' ') return;
            if (this.spacePanHeld) event.preventDefault();
            release();
        }, true);
        window.addEventListener('blur', release);
    }

    /**
     * Zoom from the keyboard, about the middle of the panel: 'in' and 'out' are one wheel notch each,
     * 'actual' is 100%, 'fit' shows the whole map. Returns whether the scale changed.
     */
    zoomFromKeyboard(to) {
        if (!this.currentMap || !this.container) return false;
        const host = typeof document !== 'undefined' ? document.getElementById('canvas-container') : null;
        if (!host) return false;
        const rect = host.getBoundingClientRect();
        const pending = this._pendingWheelZoom || (this._pendingWheelZoom = { steps: [], frame: null });
        const before = this.container.scale.x;
        if (to === 'in' || to === 'out') pending.steps.push(to === 'in' ? 1.1 : 0.9);
        else if (to === 'actual' || to === 'fit') pending.target = to;
        else return false;
        pending.clientX = rect.left + rect.width / 2;
        pending.clientY = rect.top + rect.height / 2;
        this.beginViewportGesture('wheel');
        this.applyPendingWheelZoom();
        return this.container.scale.x !== before;
    }

    /** Scroll the flat map by whole tiles (the arrow keys). Returns whether the view moved. */
    scrollByTiles(dx, dy) {
        if (!this.currentMap || !this.container) return false;
        const scale = this.container.scale.x || 1;
        const fromX = this.container.x, fromY = this.container.y;
        this.setViewportTransform(
            fromX - dx * this.TILE_WIDTH * scale,
            fromY - dy * this.TILE_HEIGHT * scale,
            scale);
        this.updateScrollbars?.();
        this.scheduleVirtualViewportRefresh?.();
        return this.container.x !== fromX || this.container.y !== fromY;
    }

    /** Apply the wheel steps collected since the last frame; see setupPanning. */
    applyPendingWheelZoom() {
        const pending = this._pendingWheelZoom;
        if (!pending) return;
        const steps = pending.steps.splice(0);
        const target = pending.target || null;
        pending.target = null;
        pending.frame = null;
        if (!this.currentMap || !this.container || (steps.length === 0 && !target)) return;
        const canvasContainer = document.getElementById('canvas-container');
        if (!canvasContainer) return;
        const oldScale = this.container.scale.x;

        // Get ACTUAL viewport dimensions (container size, not canvas size)
        const viewport = this.viewportSize();
        if (!viewport) return;
        const viewportWidth = viewport.width;
        const viewportHeight = viewport.height;

        // Out as far as the whole map in the panel, and at least to a quarter;
        // applyViewportCrop() crops the canvas at the map's edges, so the panel
        // background shows round a map smaller than the panel.
        const minScale = this.minimumZoomScale(viewportWidth, viewportHeight);
        const fitScale = this.fitZoomScale(viewportWidth, viewportHeight);
        // A map so small its fit-to-panel scale is over 5 can still be fitted.
        const maxScale = Math.max(5, fitScale);

        let newScale = oldScale;
        for (const scaleFactor of steps) {
            const from = newScale;
            // Quantize so a tile is a WHOLE number of device pixels:
            // fractional tile sizes cause uneven pixel steps and the
            // occasional hairline seam between uncached tile sprites.
            newScale = this._quantizeScale(
                Math.max(minScale, Math.min(maxScale, from * scaleFactor)));
            if (newScale === from) {
                // Step at least one quantum in the intended direction
                // (at low zoom the 10% step can round back onto itself).
                newScale = this._quantizeScale(from, scaleFactor > 1 ? 1 : -1);
            }
            if (newScale < minScale) newScale = minScale;
            newScale = Math.min(maxScale, newScale);
        }
        // A named scale from the keyboard (zoomFromKeyboard), within the same limits.
        if (target === 'fit') newScale = fitScale;
        else if (target === 'actual') newScale = Math.min(maxScale, Math.max(minScale, this._quantizeScale(1)));

        // Fit shows the whole map from its top-left corner, as a map opens: the margin a cursor-anchored zoom left goes.
        if (target === 'fit') {
            if (newScale === oldScale && this.container.x === 0 && this.container.y === 0) return;
            this.pauseLazyLoading();
            this._zoomPadding = null;
            this.setViewportTransform(0, 0, newScale);
            this.updateScrollbars();
            this.applyViewportCrop();
            if (this.onZoomChange) this.onZoomChange(newScale);
            setTimeout(() => this.resumeLazyLoading(), 150);
            return;
        }
        this.zoomAt(newScale, pending.clientX, pending.clientY);
    }

    /** A pinch (TouchUIManager): the wheel's limits and whole-pixel tiles, at the scale the fingers ask for. */
    pinchZoomTo(scale, clientX, clientY) {
        const viewport = this.viewportSize();
        if (!this.currentMap || !this.container || !viewport) return;
        const least = this.minimumZoomScale(viewport.width, viewport.height);
        const most = Math.max(5, this.fitZoomScale(viewport.width, viewport.height));
        this.zoomAt(Math.min(most, Math.max(least, this._quantizeScale(scale))), clientX, clientY);
    }

    /** Zoom to a scale, holding the point of the map under (clientX, clientY) where it is. */
    zoomAt(newScale, clientX, clientY) {
        const oldScale = this.container.scale.x;
        const canvasContainer = document.getElementById('canvas-container');
        if (newScale === oldScale || !canvasContainer) return;
        this.pauseLazyLoading();

        // Get mouse position in viewport
        const containerRect = canvasContainer.getBoundingClientRect();
        const mouseX = clientX - containerRect.left;
        const mouseY = clientY - containerRect.top;

        // Get world position under mouse (accounting for container offset)
        const worldX = (mouseX - this.container.x) / oldScale;
        const worldY = (mouseY - this.container.y) / oldScale;

        // Build the newly exposed tile window before committing
        // the transform, so zoom never reveals an unrendered gap.
        this.setViewportTransform(
            mouseX - worldX * newScale,
            mouseY - worldY * newScale,
            newScale, { preserveAnchor: true });

        // Update scrollbars
        this.updateScrollbars();

        // Re-crop the canvas to the new scaled map size.
        this.applyViewportCrop();

        if (this.onZoomChange) {
            this.onZoomChange(newScale);
        }

        setTimeout(() => this.resumeLazyLoading(), 150);
    }

    /**
     * Snap a zoom scale so one tile covers a whole number of DEVICE pixels
     * (TILE_SIZE * scale * dpr ∈ ℤ). direction: 0 = nearest, 1 = up,
     * -1 = down — always by at least one quantum when a direction is given.
     */
    _quantizeScale(scale, direction = 0) {
        const dpr = window.devicePixelRatio || 1;
        const unit = this.TILE_SIZE * dpr;
        const steps = scale * unit;
        if (direction > 0) return (Math.floor(steps) + 1) / unit;
        if (direction < 0) return Math.max(1, Math.ceil(steps) - 1) / unit;
        return Math.max(1, Math.round(steps)) / unit;
    }

    /**
     * On opening a map: one smaller than the viewport at its current scale is
     * scaled up to fit it. Returns true if the scale changed.
     */
    fitSmallMap() {
        if (!this.currentMap || !this.container) return false;
        const containerRect = this.viewportSize();
        if (!containerRect) return false;
        const viewportWidth = containerRect.width;
        const viewportHeight = containerRect.height;
        const mapWidthPx = this.currentMap.width * this.TILE_SIZE;
        const mapHeightPx = this.currentMap.height * this.TILE_SIZE;
        if (viewportWidth <= 0 || viewportHeight <= 0 || mapWidthPx <= 0 || mapHeightPx <= 0) return false;

        const fitScale = this.fitZoomScale(viewportWidth, viewportHeight);

        const currentScale = this.container.scale.x;
        if (currentScale < fitScale) {
            this.container.scale.set(fitScale, fitScale);
            if (this.onZoomChange) this.onZoomChange(fitScale);
            return true;
        }
        return false;
    }

    /** The least zoom: the whole map in the viewport, or a quarter, whichever is less. The window's size never raises it past 25%. */
    minimumZoomScale(viewportWidth, viewportHeight) {
        const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
        const unit = this.TILE_SIZE * dpr;
        const quarter = Math.max(1, Math.floor(0.25 * unit)) / unit;
        return Math.min(this.fitZoomScale(viewportWidth, viewportHeight), quarter);
    }

    /** The zoom at which the whole map just fits the viewport (Fit, and a small map as it opens). */
    fitZoomScale(viewportWidth, viewportHeight) {
        if (!this.currentMap || viewportWidth <= 0 || viewportHeight <= 0) return 0.1;
        const mapWidthPx = this.currentMap.width * this.TILE_SIZE;
        const mapHeightPx = this.currentMap.height * this.TILE_SIZE;
        const containScale = Math.min(viewportWidth / mapWidthPx, viewportHeight / mapHeightPx);
        const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
        const unit = this.TILE_SIZE * dpr;
        // Keep one tile on an integer number of device pixels without making
        // the quantized result larger than the scale that fits the whole map.
        return Math.max(1 / unit, Math.floor(containScale * unit) / unit);
    }

    /**
     * Crop the PIXI renderer at the map's translated right/bottom edges.
     * Include any leading margin required by cursor-anchored zoom, while
     * leaving the remaining panel background outside the renderer.
     * Called when the viewport transform or available panel size changes.
     */
    applyViewportCrop(transform = {}) {
        if (!this.app?.renderer || !this.currentMap) return;
        // The 3D view draws on this canvas and fills the whole view; shrinking
        // it to a small map's pixels cut the 3D picture off at that width.
        const view3D = typeof window !== 'undefined' ? window.reactor?.mapEditor3D : null;
        if (view3D?.enabled) {
            if (this.app.canvas?.style?.clipPath) this.app.canvas.style.clipPath = '';
            view3D.resize?.();
            return;
        }
        const rect = this.viewportSize();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;

        const scale = transform.scale ?? (this.container ? this.container.scale.x : 1);
        // A neighboring map's strip past the right or bottom edge is in the picture too.
        const reach = this.neighborReach(scale);
        const mapWidthPx = this.currentMap.width * this.TILE_SIZE * scale + reach.right;
        const mapHeightPx = this.currentMap.height * this.TILE_SIZE * scale + reach.bottom;

        const targetW = Math.min(rect.width, Math.max(1, mapWidthPx + (transform.x ?? this.container.x)));
        const targetH = Math.min(rect.height, Math.max(1, mapHeightPx + (transform.y ?? this.container.y)));

        // Mid-gesture (a pan, a scrollbar drag, a run of wheel notches) the
        // crop can move on every event, and resizing the renderer throws the
        // canvas's buffer away and allocates a new one each time. Grow it to
        // the whole panel once instead, and let a CSS clip — which costs the
        // GPU nothing — hide what lies past the map's edge; the gesture's end
        // puts the exact size back. Same pixels either way: the canvas is
        // never scaled, only cut.
        const canvas = this.app.canvas;
        if (this._viewportGestures > 0 && canvas?.style) {
            if (this.app.screen.width < targetW || this.app.screen.height < targetH) {
                this.app.renderer.resize(rect.width, rect.height);
            }
            const right = Math.max(0, this.app.screen.width - targetW);
            const bottom = Math.max(0, this.app.screen.height - targetH);
            canvas.style.clipPath = right || bottom ? `inset(0px ${right}px ${bottom}px 0px)` : '';
            globalThis.RRMapNeighbor2D?.view(this);
            return;
        }
        if (canvas?.style?.clipPath) canvas.style.clipPath = '';

        if (this.app.screen.width !== targetW || this.app.screen.height !== targetH) {
            this.app.renderer.resize(targetW, targetH);
        }
        globalThis.RRMapNeighbor2D?.view(this);
    }

    /**
     * A pan, scrollbar drag or wheel zoom is under way: applyViewportCrop
     * clips rather than resizes until the last one ends. A wheel has no
     * release, so its gesture ends a moment after the last notch.
     */
    beginViewportGesture(kind = 'drag') {
        if (kind === 'wheel') {
            clearTimeout(this._wheelGestureTimer);
            this._wheelGestureTimer = setTimeout(() => {
                this._wheelGestureTimer = null;
                if (this._wheelGesture) {
                    this._wheelGesture = false;
                    this.endViewportGesture();
                }
            }, 200);
            if (this._wheelGesture) return;
            this._wheelGesture = true;
        }
        this._viewportGestures = (this._viewportGestures || 0) + 1;
    }

    endViewportGesture() {
        this._viewportGestures = Math.max(0, (this._viewportGestures || 0) - 1);
        if (this._viewportGestures === 0 && !this.destroyed) this.applyViewportCrop();
    }

    /**
     * The map panel's size, without a layout read per call.
     *
     * Panning asked for it several times per pointer move, and each read
     * after the scrollbar thumbs had moved forced the browser to lay the page
     * out again. A ResizeObserver says when the panel actually changes size;
     * until then the last measurement stands. Without one (tests, old hosts)
     * every call measures, as before.
     */
    viewportSize() {
        const element = typeof document !== 'undefined' ? document.getElementById('canvas-container') : null;
        if (!element) return null;
        const cached = this._viewportSize;
        if (cached && cached.element === element) return cached;
        const rect = element.getBoundingClientRect();
        const size = { element, width: rect.width, height: rect.height };
        if (typeof ResizeObserver === 'function') {
            if (this._viewportObserved !== element) {
                this._viewportObserver?.disconnect();
                this._viewportObserver = new ResizeObserver(() => {
                    this._viewportSize = null;
                    this.app?.requestRender?.();
                });
                this._viewportObserver.observe(element);
                this._viewportObserved = element;
            }
            this._viewportSize = size;
        }
        return size;
    }

    // Initialize custom scrollbars
    initCustomScrollbars(container) {
        // Create scrollbar elements
        const hScrollbar = document.createElement('div');
        hScrollbar.className = 'custom-scrollbar custom-scrollbar-horizontal';
        hScrollbar.id = 'custom-scrollbar-h';

        const hThumb = document.createElement('div');
        hThumb.className = 'custom-scrollbar-thumb';
        hThumb.style.height = (TilemapManager.SCROLLBAR - 2) + 'px';
        hScrollbar.appendChild(hThumb);

        const vScrollbar = document.createElement('div');
        vScrollbar.className = 'custom-scrollbar custom-scrollbar-vertical';
        vScrollbar.id = 'custom-scrollbar-v';

        const vThumb = document.createElement('div');
        vThumb.className = 'custom-scrollbar-thumb';
        vThumb.style.width = (TilemapManager.SCROLLBAR - 2) + 'px';
        vScrollbar.appendChild(vThumb);

        const corner = document.createElement('div');
        corner.className = 'custom-scrollbar-corner';

        container.appendChild(hScrollbar);
        container.appendChild(vScrollbar);
        container.appendChild(corner);

        this.scrollbars = { hScrollbar, vScrollbar, hThumb, vThumb, corner };

        // Add drag handlers
        this.setupScrollbarDrag(hThumb, 'horizontal');
        this.setupScrollbarDrag(vThumb, 'vertical');
    }

    setupScrollbarDrag(thumb, direction) {
        let isDragging = false;
        let startPos = 0;
        let startContainerPos = 0;

        thumb.addEventListener('mousedown', (e) => {
            if (!isDragging) this.beginViewportGesture();
            isDragging = true;
            startPos = direction === 'horizontal' ? e.clientX : e.clientY;
            startContainerPos = direction === 'horizontal' ? this.container.x : this.container.y;
            e.preventDefault();
        });

        // Replace the previous drag handlers for this direction — the thumbs
        // are recreated on every map load and the old document-level
        // listeners accumulated for the whole session otherwise.
        const handlerKey = '__rrScrollDrag_' + direction;
        if (document[handlerKey]) {
            document.removeEventListener('mousemove', document[handlerKey].move);
            document.removeEventListener('mouseup', document[handlerKey].up);
        }

        const onMove = (e) => {
            if (!isDragging) return;

            const currentPos = direction === 'horizontal' ? e.clientX : e.clientY;
            const delta = currentPos - startPos;

            const containerRect = this.viewportSize();
            if (!containerRect) return;
            const viewportSize = direction === 'horizontal' ? containerRect.width : containerRect.height;
            const bounds = this.panBounds();
            if (!bounds) return;
            const scrollableSize = direction === 'horizontal'
                ? bounds.maxX - bounds.minX : bounds.maxY - bounds.minY;
            const thumbTrackSize = direction === 'horizontal' ?
                (containerRect.width - TilemapManager.SCROLLBAR) : (containerRect.height - TilemapManager.SCROLLBAR);
            const thumbSize = Math.max(30, viewportSize / (viewportSize + scrollableSize) * thumbTrackSize);
            const ratio = scrollableSize / Math.max(1, thumbTrackSize - thumbSize);
            const containerDelta = -delta * ratio;

            this.setViewportTransform(
                direction === 'horizontal' ? startContainerPos + containerDelta : this.container.x,
                direction === 'vertical' ? startContainerPos + containerDelta : this.container.y,
                this.container.scale.x);

            // PERFORMANCE: Throttle scrollbar updates during drag
            if (!this.scrollbarUpdateScheduled) {
                this.scrollbarUpdateScheduled = true;
                requestAnimationFrame(() => {
                    this.updateScrollbars();
                    this.scrollbarUpdateScheduled = false;
                });
            }
        };
        const onUp = () => {
            if (isDragging) this.endViewportGesture();
            isDragging = false;
            this.scheduleVirtualViewportRefresh();
        };
        document[handlerKey] = { move: onMove, up: onUp };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    }

    /**
     * How far the view may be scrolled, in container pixels.
     *
     * Natural bounds align either map edge with the viewport. Cursor zoom
     * can extend them by exactly the margin needed to preserve its anchor;
     * ordinary panning cannot increase that margin. A new map resets it.
     *
     * Returns null when there is no map or no viewport to measure against, so
     * a caller can tell "do not move" from "clamp to zero".
     */
    panBounds(scale = this.container.scale.x) {
        if (!this.currentMap) return null;
        const rect = this.viewportSize();
        if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
        const padding = this._zoomPadding || {};
        const reach = this.neighborReach(scale);
        return {
            minX: Math.min(0, rect.width - this.currentMap.width * this.TILE_WIDTH * scale - reach.right) - (padding.right || 0),
            minY: Math.min(0, rect.height - this.currentMap.height * this.TILE_HEIGHT * scale - reach.bottom) - (padding.bottom || 0),
            maxX: reach.left + (padding.left || 0),
            maxY: reach.top + (padding.top || 0),
            width: rect.width,
            height: rect.height
        };
    }

    /**
     * How far, in screen pixels at `scale`, the view goes past each edge: as far as the game's
     * view goes past a side with a neighboring map, whose tiles are drawn there (RRMapNeighbor2D).
     */
    neighborReach(scale = this.container ? this.container.scale.x : 1) {
        const tiles = globalThis.RRMapNeighbor2D?.reach(this);
        if (!tiles) return { left: 0, right: 0, top: 0, bottom: 0 };
        return {
            left: tiles.west * this.TILE_WIDTH * scale, right: tiles.east * this.TILE_WIDTH * scale,
            top: tiles.north * this.TILE_HEIGHT * scale, bottom: tiles.south * this.TILE_HEIGHT * scale
        };
    }

    /**
     * Hold the view inside its map/zoom bounds, and return those bounds.
     * Scrollbar refresh and viewport transforms share panBounds so they
     * cannot undo cursor anchoring with different clamping rules.
     */
    clampContainerToMap(scale = this.container.scale.x) {
        const bounds = this.panBounds(scale);
        if (!bounds) return null;
        this.container.x = Math.max(bounds.minX, Math.min(bounds.maxX || 0, this.container.x));
        this.container.y = Math.max(bounds.minY, Math.min(bounds.maxY || 0, this.container.y));
        return bounds;
    }

    updateScrollbars() {
        if (!this.scrollbars || !this.currentMap) return;

        const rect = this.viewportSize();
        if (!rect) return;

        const scale = this.container.scale.x;
        const bounds = this.clampContainerToMap(scale);
        if (!bounds) return;
        const horizontalRange = bounds.maxX - bounds.minX;
        const verticalRange = bounds.maxY - bounds.minY;

        // Horizontal scrollbar
        const needsHScroll = horizontalRange > 0;
        if (needsHScroll) {
            const trackWidth = rect.width - TilemapManager.SCROLLBAR;
            const thumbWidth = Math.max(30, (rect.width / (rect.width + horizontalRange)) * trackWidth);
            const scrollRange = horizontalRange;
            const thumbRange = trackWidth - thumbWidth;
            const thumbPos = ((bounds.maxX - this.container.x) / scrollRange) * thumbRange;

            this.scrollbars.hThumb.style.width = thumbWidth + 'px';
            this.scrollbars.hThumb.style.left = thumbPos + 'px';
            this.scrollbars.hScrollbar.style.display = 'block';
        } else {
            this.scrollbars.hScrollbar.style.display = 'none';
        }

        // Vertical scrollbar
        const needsVScroll = verticalRange > 0;
        if (needsVScroll) {
            const trackHeight = rect.height - TilemapManager.SCROLLBAR;
            const thumbHeight = Math.max(30, (rect.height / (rect.height + verticalRange)) * trackHeight);
            const scrollRange = verticalRange;
            const thumbRange = trackHeight - thumbHeight;
            const thumbPos = ((bounds.maxY - this.container.y) / scrollRange) * thumbRange;

            this.scrollbars.vThumb.style.height = thumbHeight + 'px';
            this.scrollbars.vThumb.style.top = thumbPos + 'px';
            this.scrollbars.vScrollbar.style.display = 'block';
        } else {
            this.scrollbars.vScrollbar.style.display = 'none';
        }

        // Corner
        this.scrollbars.corner.style.display = (needsHScroll && needsVScroll) ? 'block' : 'none';
    }

    updateCanvasSize() {
        // Kept for compatibility - calls updateCanvasWrapperSize
        this.updateCanvasWrapperSize();
    }

    updateCanvasWrapperSize() {
        // Canvas stays at viewport size - custom scrollbars handle navigation
        // No need to resize the canvas when zooming
    }

    // PERFORMANCE: Calculate visible tile bounds for viewport culling
    getVisibleTileBounds(transform = {}) {
        if (!this.currentMap || !this.container) {
            return null;
        }

        // Get the viewport/canvas size
        const viewportWidth = this.app.screen.width;
        const viewportHeight = this.app.screen.height;

        // Get the container's current position and scale
        const scale = transform.scale ?? this.container.scale.x;
        const containerX = transform.x ?? this.container.x;
        const containerY = transform.y ?? this.container.y;
        const margin = transform.margin ?? this.viewportMargin;
        const offsetX = -containerX / scale;
        const offsetY = -containerY / scale;

        // Calculate visible tile range
        const startTileX = Math.floor(offsetX / this.TILE_WIDTH) - margin;
        const startTileY = Math.floor(offsetY / this.TILE_HEIGHT) - margin;
        const endTileX = Math.ceil((offsetX + viewportWidth / scale) / this.TILE_WIDTH) + margin;
        const endTileY = Math.ceil((offsetY + viewportHeight / scale) / this.TILE_HEIGHT) + margin;

        // Clamp to map bounds
        const { width, height } = this.currentMap;
        return {
            startX: Math.max(0, startTileX),
            startY: Math.max(0, startTileY),
            endX: Math.min(width, endTileX),
            endY: Math.min(height, endTileY)
        };
    }

    usesVirtualViewport() {
        return !!this.currentMap &&
            this.currentMap.width * this.currentMap.height > this.virtualMapCellThreshold;
    }

    visibleViewportKey(bounds = this.getVisibleTileBounds()) {
        return bounds
            ? `${bounds.startX},${bounds.startY},${bounds.endX},${bounds.endY}`
            : '';
    }

    getBufferedTileBounds(visibleBounds) {
        if (!visibleBounds || !this.currentMap) return null;
        const size = this.virtualChunkSize;
        const halo = this.virtualChunkHalo * size;
        return {
            startX: Math.max(0, Math.floor(visibleBounds.startX / size) * size - halo),
            startY: Math.max(0, Math.floor(visibleBounds.startY / size) * size - halo),
            endX: Math.min(this.currentMap.width, Math.ceil(visibleBounds.endX / size) * size + halo),
            endY: Math.min(this.currentMap.height, Math.ceil(visibleBounds.endY / size) * size + halo)
        };
    }

    tileBoundsContain(bounds, x, y) {
        return !!bounds && x >= bounds.startX && x < bounds.endX &&
            y >= bounds.startY && y < bounds.endY;
    }

    tileBoundsEqual(a, b) {
        return !!a && !!b && a.startX === b.startX && a.startY === b.startY &&
            a.endX === b.endX && a.endY === b.endY;
    }

    tileBoundsContainBounds(outer, inner) {
        return !!outer && !!inner && inner.startX >= outer.startX && inner.startY >= outer.startY &&
            inner.endX <= outer.endX && inner.endY <= outer.endY;
    }

    virtualTileLayer(layer, x, y) {
        if (!this.usesVirtualViewport() || !layer) return layer;
        if (!this._virtualChunkLayers) this._virtualChunkLayers = new Map();
        let chunks = this._virtualChunkLayers.get(layer);
        if (!chunks) {
            chunks = new Map();
            this._virtualChunkLayers.set(layer, chunks);
        }
        const key = `${Math.floor(x / this.virtualChunkSize)},${Math.floor(y / this.virtualChunkSize)}`;
        let holder = chunks.get(key);
        if (!holder) {
            holder = new PIXI.Container();
            holder.cullable = true;
            holder._rrVirtualChunk = true;
            holder._rrChunkX = Math.floor(x / this.virtualChunkSize);
            holder._rrChunkY = Math.floor(y / this.virtualChunkSize);
            holder._rrMeshGroups = new Map();
            chunks.set(key, holder);
            layer.addChild(holder);
            this._layerNameMap.set(holder, this._layerNameMap.get(layer) || 'unknown');
        }
        return holder;
    }

    destroyVirtualChunkHolder(layer, chunks, key, holder) {
        if (holder.parent) holder.parent.removeChild(holder);
        for (const child of holder.children) {
            if (child._rrOwnedGeometry && child.geometry?.destroy) child.geometry.destroy(true);
        }
        const layerName = this._layerNameMap.get(holder);
        if (layerName && this.tileSprites) {
            const startX = holder._rrChunkX * this.virtualChunkSize;
            const startY = holder._rrChunkY * this.virtualChunkSize;
            const endX = Math.min(this.currentMap?.width || startX, startX + this.virtualChunkSize);
            const endY = Math.min(this.currentMap?.height || startY, startY + this.virtualChunkSize);
            for (let y = startY; y < endY; y++) {
                for (let x = startX; x < endX; x++) delete this.tileSprites[`${layerName}_${x}_${y}`];
            }
        }
        this._layerNameMap.delete(holder);
        holder.destroy({ children: true });
        chunks.delete(key);
        if (chunks.size === 0) this._virtualChunkLayers.delete(layer);
    }

    destroyAllVirtualChunkLayers() {
        if (!this._virtualChunkLayers) return;
        for (const [layer, chunks] of [...this._virtualChunkLayers]) {
            for (const [key, holder] of [...chunks]) {
                this.destroyVirtualChunkHolder(layer, chunks, key, holder);
            }
        }
        this._virtualChunkLayers.clear();
    }

    pruneVirtualChunkLayers(bounds = null) {
        if (!this._virtualChunkLayers) return;
        const size = this.virtualChunkSize;
        for (const [layer, chunks] of [...this._virtualChunkLayers]) {
            for (const [key, holder] of [...chunks]) {
                const startX = holder._rrChunkX * size;
                const startY = holder._rrChunkY * size;
                const outside = bounds && (startX >= bounds.endX || startY >= bounds.endY ||
                    startX + size <= bounds.startX || startY + size <= bounds.startY);
                if (!outside && holder.children.length > 0) continue;
                this.destroyVirtualChunkHolder(layer, chunks, key, holder);
            }
        }
    }

    setViewportTransform(x, y, scale = this.container.scale.x, { preserveAnchor = false } = {}) {
        this.requestRender();
        if (preserveAnchor) {
            // Cursor-anchored zoom may need a small margin at a map edge.
            // Keep only that margin, rather than snapping the pointed tile to
            // a new location. Ordinary panning cannot extend these bounds.
            this._zoomPadding = null;
            const bounds = this.panBounds(scale);
            if (bounds) this._zoomPadding = {
                left: Math.max(0, x - bounds.maxX), top: Math.max(0, y - bounds.maxY),
                right: Math.max(0, bounds.minX - x), bottom: Math.max(0, bounds.minY - y)
            };
        }
        const pan = this.panBounds(scale);
        const nextX = pan ? Math.max(pan.minX, Math.min(pan.maxX || 0, x)) : x;
        const nextY = pan ? Math.max(pan.minY, Math.min(pan.maxY || 0, y)) : y;
        this.applyViewportCrop({ x: nextX, y: nextY, scale });
        if (this.usesVirtualViewport()) {
            this.ensureVirtualViewportCoverage(nextX, nextY, scale);
        }
        if (scale !== this.container.scale.x) this.container.scale.set(scale, scale);
        this.container.x = nextX;
        this.container.y = nextY;
        return { x: nextX, y: nextY, scale };
    }

    scheduleVirtualViewportRefresh() {
        this.ensureVirtualViewportCoverage();
    }

    renderTileCell(x, y) {
        const { width, height, data } = this.currentMap;
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const layerSize = width * height;
        for (let layerIdx = 0; layerIdx < 4; layerIdx++) {
            const tileId = data[layerIdx * layerSize + y * width + x];
            if (tileId <= 0) continue;
            const target = this.virtualTileLayer(this.tileTargetLayer(layerIdx, tileId), x, y);
            this.renderTile(tileId, x, y, target, this.tileFlipAt(x, y, layerIdx));
            if (this.isTileA1(tileId)) {
                const layerName = this._layerNameMap.get(target) || 'unknown';
                if (this.tileSprites[`${layerName}_${x}_${y}`]) {
                    this.a1TilePositions.push({ x, y, layerIndex: layerIdx, tileId, pixiLayer: target });
                }
            }
        }

        const shadowBits = data[4 * layerSize + y * width + x];
        if (shadowBits > 0) {
            this.renderShadowTile(shadowBits, x, y, this.virtualTileLayer(this.layers.shadow, x, y));
        }
    }

    destroyTileCell(x, y) {
        for (const layer of [
            this.layers.ground,
            this.layers.lower1,
            this.layers.lower2,
            this.layers.lower3,
            this.layers.shadow
        ]) {
            this.clearTileSpritesAt(x, y, layer);
        }
    }

    reconcileVirtualTileBounds(nextBounds) {
        if (!this.usesVirtualViewport() || !nextBounds) return;
        const previous = this._renderedTileBounds;
        if (this.tileBoundsEqual(previous, nextBounds)) return;

        // Materialize the destination first. The browser cannot draw between
        // this work and the transform commit, so even a disjoint scrollbar
        // jump keeps the old view until every required destination cell exists.
        for (let y = nextBounds.startY; y < nextBounds.endY; y++) {
            for (let x = nextBounds.startX; x < nextBounds.endX; x++) {
                if (!this.tileBoundsContain(previous, x, y)) this.renderTileCell(x, y);
            }
        }
        this.flushVirtualChunkMeshes();

        if (previous) {
            this.a1TilePositions = this.a1TilePositions.filter(entry =>
                this.tileBoundsContain(nextBounds, entry.x, entry.y));
            this.pruneVirtualChunkLayers(nextBounds);
        }

        this._renderedTileBounds = nextBounds;
        for (const layer of [
            this.layers.ground, this.layers.lower1, this.layers.lower2, this.layers.lower3,
            this.layers.upper0, this.layers.upper1, this.layers.upper2, this.layers.upper3
        ]) {
            if (layer?.isCachedAsTexture) this.refreshLayerCache(layer);
            else this.cacheLayerIfStatic(layer);
        }
    }

    ensureVirtualViewportCoverage(
        x = this.container?.x,
        y = this.container?.y,
        scale = this.container?.scale?.x
    ) {
        if (!this.usesVirtualViewport() || !this.container) return;
        const visible = this.getVisibleTileBounds({ x, y, scale, margin: 0 });
        if (!visible) return;
        if (this.tileBoundsContainBounds(this._renderedTileBounds, visible)) {
            this._renderedViewportKey = this.visibleViewportKey(visible);
            return;
        }
        const buffered = this.getBufferedTileBounds(visible);
        this.reconcileVirtualTileBounds(buffered);
        this._renderedViewportKey = this.visibleViewportKey(visible);
    }

    isTileCellRendered(x, y) {
        return !this.usesVirtualViewport() || this.tileBoundsContain(this._renderedTileBounds, x, y);
    }

    // options.preserveScroll: keep the current scroll position instead of
    // resetting to the map origin — used by undo/redo restores and the
    // huge-batch updateTiles fallback, where a viewport jump would be jarring.
    renderMap(options = {}) {
        this.requestRender();
        if (!this.currentMap || !this.currentTileset) return;

        // Invalidate any in-flight lazy fill from a previous render — its
        // batches abort and its detached holders are discarded.
        this._lazyLoadGeneration = (this._lazyLoadGeneration || 0) + 1;

        // Drop layer texture caches before rebuilding children. A cached
        // layer re-renders its cache texture on every structural change, so
        // leaving caches on during the rebuild pays a full cache re-render
        // for the rebuild frames and briefly holds two map-sized textures.
        // The lazy fill re-caches each layer when its stream completes.
        for (const layer of Object.values(this.layers)) {
            if (layer && layer.isCachedAsTexture) {
                layer.cacheAsTexture(false);
            }
        }
        this.destroyAllVirtualChunkLayers();

        const { width, height, data } = this.currentMap;

        // RPG Maker MZ has 6 data layers (z=0 through z=5)
        // Layers 0-3: Tile data (visual tiles)
        // Layer 4: Shadow bits (4-bit bitmask, NOT tile IDs)
        // Layer 5: Region/collision data (NOT rendered)
        // Formula: z * (width * height) + y * width + x

        const layerSize = width * height;

        // Clear existing sprites before rendering
        if (!options.virtualRefresh) {
            this.layers.checkerboard.removeChildren();
            this.layers.parallax.removeChildren();
        }
        this.layers.ground.removeChildren();
        this.layers.lower1.removeChildren();
        this.layers.lower2.removeChildren();
        this.layers.lower3.removeChildren();
        this.layers.upper0.removeChildren();
        this.layers.upper1.removeChildren();
        this.layers.upper2.removeChildren();
        this.layers.upper3.removeChildren();
        this.layers.a1ground.removeChildren();
        this.layers.a1lower1.removeChildren();
        this.layers.a1lower2.removeChildren();
        this.layers.a1lower3.removeChildren();
        this.layers.shadow.removeChildren();
        this.layers.layerHighlight.removeChildren();

        // PERFORMANCE: Clear sprite tracking when clearing map
        this.tileSprites = {};

        // Render the solid transparency underlay for the editor
        if (!options.virtualRefresh) this.renderPreviewBackground(width, height);

        // Render parallax background (non-blocking - loads in background while tiles render)
        if (!options.virtualRefresh) {
            this.renderParallax();
            this.renderCaveBlueprint();
        }

        // Render tile layers
        // Layer 0: Ground tiles
        // Layer 1: Lower tiles
        // Layer 2: Lower decoration tiles
        // Layer 3: Lower decoration tiles
        // Layer 4: Shadow bits (NOT tiles)
        // Layer 5: Region/collision data (NOT rendered)

        // MZ compatibility: tiles from layers 0-3 are routed to lower/upper
        // containers based on tileset.flags[tileId] & 0x10 (the ☆ "higher"
        // flag) via tileTargetLayer() — see rmmz_core Tilemap._addSpotTile.
        // Without this, a ☆ roof piece at z2 rendered UNDER a tree at z3
        // ("trees above buildings" bug).

        // PERFORMANCE: Clear A1 tile tracking list before re-rendering
        this.a1TilePositions = [];

        // PERFORMANCE: Get visible tile bounds for viewport culling
        let startX = 0, startY = 0, endX = width, endY = height;
        if (this.useViewportCulling) {
            const visible = this.getVisibleTileBounds({ margin: this.usesVirtualViewport() ? 0 : this.viewportMargin });
            const bounds = this.usesVirtualViewport() ? this.getBufferedTileBounds(visible) : visible;
            if (bounds) {
                startX = bounds.startX;
                startY = bounds.startY;
                endX = bounds.endX;
                endY = bounds.endY;
            }
        }
        this._renderedTileBounds = this.usesVirtualViewport()
            ? { startX, startY, endX, endY }
            : null;
        this._renderedViewportKey = this.usesVirtualViewport()
            ? this.visibleViewportKey(this.getVisibleTileBounds({ margin: 0 }))
            : null;

        // PERFORMANCE: Single pass over visible tiles for all 5 layers (0-4)
        // instead of 5 separate loops. This cuts iteration overhead by ~5x.
        for (let y = startY; y < endY; y++) {
            for (let x = startX; x < endX; x++) {
                this.renderTileCell(x, y);
            }
        }
        this.flushVirtualChunkMeshes();

        // Layer 5 - NOT RENDERED
        // In RPG Maker MZ, layer 5 contains region/collision metadata, NOT visual tiles
        // This layer should NEVER be rendered. Rendering it causes region IDs to appear as tiles.

        // Start A1 autotile animation
        this.startA1Animation();

        // Render sub-grid tile decals ($dataMap.rrTileDecals)
        if (!options.virtualRefresh) this.renderTileDecals();

        // Render layer highlights
        this.renderLayerHighlights();

        // Update canvas size to match map dimensions
        this.updateCanvasSize();

        // Set initial scroll to show map at top-left (not padding)
        if (!options.preserveScroll) {
            const canvasContainer = document.getElementById('canvas-container');
            if (canvasContainer && this.canvasPadding) {
                canvasContainer.scrollLeft = this.canvasPadding.x;
                canvasContainer.scrollTop = this.canvasPadding.y;
            }
        }

        // PERFORMANCE: If viewport culling was used, lazy-load the rest of the map
        if (!this.usesVirtualViewport() && this.useViewportCulling &&
            (startX > 0 || startY > 0 || endX < width || endY < height)) {
            this.lazyLoadRemainingTiles(width, height, startX, startY, endX, endY, data, layerSize);
        } else if (this.usesVirtualViewport()) {
            this.cacheStaticLayers();
        }
    }

    // PERFORMANCE: Update only specific tiles without re-rendering entire map
    // This is 1000x faster than renderMap() when only a few tiles changed
    // positions: Array of {x, y, layer} objects, where layer is 0-4 (0=ground, 1=lower1, 2=lower2, 3=lower3, 4=shadow)
    updateTiles(positions) {
        this.requestRender();
        if (this.passageVisible) this.refreshPassage();
        if (!this.currentMap || !this.currentTileset) return;

        if (this.usesVirtualViewport()) {
            const chunkKeys = new Set();
            for (const { x, y, layer } of positions) {
                if (layer < 0 || layer > 4 || !this.isTileCellRendered(x, y)) continue;
                chunkKeys.add(`${Math.floor(x / this.virtualChunkSize)},${Math.floor(y / this.virtualChunkSize)}`);
            }
            this.rebuildVirtualChunks(chunkKeys);
            return;
        }

        // Huge batches (whole-map bucket fills, giant rectangle drags) are
        // far faster through the streaming full re-render than through
        // 100k+ incremental sprite updates — measured 39.6s of updateTiles
        // for a 256×256 fill vs an instant viewport render plus a ~2.5s
        // background stream. The scroll position is preserved.
        if (positions.length > 3000 && !this.usesVirtualViewport()) {
            this.renderMap({ preserveScroll: true });
            return;
        }

        const { width, height, data } = this.currentMap;
        const layerSize = width * height;
        const affectedLayers = new Set();
        // Batch A1 animation-tracking maintenance: one filter at the end
        // instead of one PER POSITION (each filter walks the whole tracking
        // list — on a watery map that made big batches quadratic).
        const a1RemovedSlots = new Set();
        const a1Added = new Map(); // slot key -> entry (dedupes repeat positions)

        for (const pos of positions) {
            const { x, y, layer: layerIdx } = pos;

            // Validate bounds
            if (x < 0 || x >= width || y < 0 || y >= height) continue;
            if (layerIdx < 0 || layerIdx > 4) continue;
            if (!this.isTileCellRendered(x, y)) continue;

            // Get the layer container (canonical lower container for the
            // z-slot — sprite-tracking keys are per-slot, so clearing via
            // it removes the old sprite from either stack).
            let pixiLayer;
            switch (layerIdx) {
                case 0: pixiLayer = this.layers.ground; break;
                case 1: pixiLayer = this.layers.lower1; break;
                case 2: pixiLayer = this.layers.lower2; break;
                case 3: pixiLayer = this.layers.lower3; break;
                case 4: pixiLayer = this.layers.shadow; break;
            }

            // Track cached layers touched at this z-slot: their cache
            // textures are refreshed IN PLACE after the sprite updates
            // (updateCacheTexture below). The layer never flips to live
            // rendering — an uncache→recache cycle rendered the art through
            // a subtly different sampling path for ~500ms and made tiles
            // visibly "breathe" on every paint click.
            // Both stacks of the z-slot: the old sprite may live in the
            // upper container (☆ tile) even though the new one won't.
            const affected = layerIdx === 4 ? [pixiLayer] : this.containersForZ(layerIdx);
            for (const c of affected) {
                if (c && c.isCachedAsTexture) {
                    affectedLayers.add(c);
                }
            }

            // Clear the old tile sprites at this position
            this.clearTileSpritesAt(x, y, pixiLayer);

            // Get new tile data
            const index = layerIdx * layerSize + y * width + x;
            const tileValue = data[index];

            // Render the new tile if it's not empty
            if (layerIdx === 4) {
                // Shadow layer
                if (tileValue > 0) {
                    this.renderShadowTile(tileValue, x, y);
                }
            } else {
                // Tile layers 0-3
                if (tileValue > 0) {
                    const target = this.virtualTileLayer(this.tileTargetLayer(layerIdx, tileValue), x, y);
                    this.renderTile(tileValue, x, y, target, this.tileFlipAt(x, y, layerIdx));

                    // Track A1 tiles for animation (old tracking for the
                    // slot is dropped in one batch pass below)
                    const slotKey = `${x},${y},${layerIdx}`;
                    a1RemovedSlots.add(slotKey);
                    if (this.isTileA1(tileValue)) {
                        a1Added.set(slotKey, {
                            x, y,
                            layerIndex: layerIdx,
                            tileId: tileValue,
                            pixiLayer: target
                        });
                    } else {
                        a1Added.delete(slotKey);
                    }
                } else {
                    // Tile is empty (0) - ensure it's removed from A1 animation tracking
                    const slotKey = `${x},${y},${layerIdx}`;
                    a1RemovedSlots.add(slotKey);
                    a1Added.delete(slotKey);
                }
            }
        }

        // Apply the batched A1 tracking changes
        if (a1RemovedSlots.size > 0) {
            this.a1TilePositions = this.a1TilePositions.filter(
                t => !a1RemovedSlots.has(`${t.x},${t.y},${t.layerIndex}`)
            );
        }
        if (a1Added.size > 0) {
            this.a1TilePositions.push(...a1Added.values());
        }

        // Refresh the touched caches in place — the cached texture
        // re-renders with the new sprites on the next frame, and the
        // layer never round-trips through live rendering.
        for (const layer of affectedLayers) {
            this.refreshLayerCache(layer);
        }
    }

    // PERFORMANCE: Lazily load tiles outside the initial viewport in batches.
    //
    // Off-viewport sprites are streamed into DETACHED holder containers (one
    // per target layer) and only attached to the stage when their layer's
    // stream completes. Streaming into the live layers made every editor
    // frame re-render the ever-growing uncached sprite tree (a full 256×256
    // map can be ~500k sprites — over 1s per frame near the end), which starved
    // the idle-callback batches and stretched a ~1s fill into ~10s wall time.
    // With holders the per-frame render stays viewport-sized throughout, and
    // each layer pays its one-time cache render as it lands.
    lazyLoadRemainingTiles(width, height, viewportStartX, viewportStartY, viewportEndX, viewportEndY, data, layerSize) {
        // Build list of all tile positions outside viewport that need rendering.
        // Values are re-read from map data at render time, so paints that land
        // while the fill is streaming are never overwritten with stale tiles.
        const tilesToLoad = [];

        for (let layerIdx = 0; layerIdx < 5; layerIdx++) { // Layers 0-4 (layer 5 is regions, not rendered)
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    // Skip tiles that were already rendered in viewport
                    if (x >= viewportStartX && x < viewportEndX && y >= viewportStartY && y < viewportEndY) {
                        continue;
                    }

                    const index = layerIdx * layerSize + y * width + x;
                    if (data[index] > 0) {
                        tilesToLoad.push({ x, y, layerIdx });
                    }
                }
            }
        }

        // Generation guard: a renderMap() for another map (or a reload of
        // this one) invalidates this fill — without it, stale batches would
        // keep rendering the old map's tiles into the new map's containers.
        const generation = this._lazyLoadGeneration;

        // Detached holder containers, keyed by the real target container.
        // Holders register in _layerNameMap under the real layer's name so
        // renderTile/clearTileSpritesAt track sprites under the same keys.
        const holders = new Map();
        const holderFor = (target) => {
            let holder = holders.get(target);
            if (!holder) {
                holder = new PIXI.Container();
                this._layerNameMap.set(holder, this._layerNameMap.get(target) || 'unknown');
                holders.set(target, holder);
            }
            return holder;
        };
        const discardHolders = () => {
            for (const [, holder] of holders) {
                this._layerNameMap.delete(holder);
                holder.destroy({ children: true });
            }
            holders.clear();
        };

        // Attach one completed holder per frame: reparenting ~500k sprites
        // and building each layer's cache texture are the two remaining
        // one-time costs, so spreading them per-layer avoids a single hitch.
        const finalizeNextHolder = () => {
            if (this.destroyed || generation !== this._lazyLoadGeneration) {
                discardHolders();
                return;
            }
            const next = holders.entries().next();
            if (next.done) {
                // Cache any layer the streams didn't touch as well
                this.cacheStaticLayers();
                return;
            }
            const [target, holder] = next.value;
            holders.delete(target);
            const children = holder.removeChildren();
            for (const child of children) {
                target.addChild(child);
            }
            // A1 animation entries created during the stream point at the
            // holder; repoint them at the real container they now live in.
            for (const t of this.a1TilePositions) {
                if (t.pixiLayer === holder) t.pixiLayer = target;
            }
            this._layerNameMap.delete(holder);
            holder.destroy();
            this.cacheLayerIfStatic(target);
            requestAnimationFrame(finalizeNextHolder);
        };

        // Load tiles in batches using time budget instead of fixed count for smoother performance
        let currentIndex = 0;
        const loadNextBatch = () => {
            // Abort if this TilemapManager has been destroyed (e.g., project
            // switch) or another map render superseded this fill
            if (this.destroyed || generation !== this._lazyLoadGeneration) {
                discardHolders();
                return;
            }

            // Skip this batch if lazy-loading is paused (user is interacting)
            if (this.isLazyLoadingPaused) {
                if (window.requestIdleCallback) {
                    requestIdleCallback(loadNextBatch);
                } else {
                    setTimeout(loadNextBatch, 100);
                }
                return;
            }

            const startTime = performance.now();

            // Render tiles until we hit the time budget or run out of tiles
            while (currentIndex < tilesToLoad.length) {
                const tile = tilesToLoad[currentIndex];
                currentIndex++;

                // Live value: the cell may have been painted (and rendered by
                // updateTiles) since the list was built — tracked sprites for
                // the z-slot mean it's already current, so skip it.
                const tileValue = data[tile.layerIdx * layerSize + tile.y * width + tile.x];
                if (tileValue <= 0) continue;

                if (tile.layerIdx === 4) {
                    if (!this.tileSprites[`shadow_${tile.x}_${tile.y}`]) {
                        this.renderShadowTile(tileValue, tile.x, tile.y, holderFor(this.layers.shadow));
                    }
                } else {
                    const target = this.tileTargetLayer(tile.layerIdx, tileValue);
                    const layerName = this._layerNameMap.get(target) || 'unknown';
                    if (!this.tileSprites[`${layerName}_${tile.x}_${tile.y}`]) {
                        const holder = holderFor(target);
                        this.renderTile(tileValue, tile.x, tile.y, holder, this.tileFlipAt(tile.x, tile.y, tile.layerIdx));

                        // Track A1 tiles for animation
                        if (this.isTileA1(tileValue)) {
                            this.a1TilePositions.push({
                                x: tile.x,
                                y: tile.y,
                                layerIndex: tile.layerIdx,
                                tileId: tileValue,
                                pixiLayer: holder
                            });
                        }
                    }
                }

                // Check if we've exceeded our time budget
                const elapsed = performance.now() - startTime;
                if (elapsed >= this.lazyLoadTimeBudgetMs) {
                    break;
                }
            }

            // Continue loading if there are more tiles
            if (currentIndex < tilesToLoad.length) {
                if (window.requestIdleCallback) {
                    requestIdleCallback(loadNextBatch, { timeout: 100 });
                } else {
                    // Fallback for browsers without requestIdleCallback
                    setTimeout(loadNextBatch, 50); // Longer delay to reduce frequency
                }
            } else {
                // All streamed: attach holders (one per frame), then cache
                finalizeNextHolder();
            }
        };

        // Start lazy loading with a delay to let initial render settle
        if (window.requestIdleCallback) {
            requestIdleCallback(loadNextBatch, { timeout: 100 });
        } else {
            setTimeout(loadNextBatch, 200); // Delay before starting
        }
    }

    // Cache one layer as a texture if it's eligible. The A1 overlays and
    // the shadow layer stay live (_liveLayers); every static container —
    // ground included, now that water lives outside it — can cache.
    // Already-cached layers are left alone.
    cacheLayerIfStatic(layer) {
        if (!layer || layer.isCachedAsTexture) return;
        if (this._liveLayers && this._liveLayers.has(layer)) return;
        if (this.usesVirtualViewport()) return;
        if (!this.isLayerCacheSafe(layer)) return;
        layer.cacheAsTexture(this.layerCacheOptions);
    }

    refreshLayerCache(layer) {
        this.requestRender();
        if (!layer?.isCachedAsTexture) return;
        if (this.isLayerCacheSafe(layer)) {
            layer.updateCacheTexture();
        } else {
            layer.cacheAsTexture(false);
        }
    }

    isLayerCacheSafe(layer) {
        const gl = this.app?.renderer?.gl;
        if (!gl || typeof gl.getParameter !== 'function') return false;

        // The map's own rectangle bounds every tile a layer can hold, and
        // costs nothing to know. Measuring the layer walked every sprite in
        // it, and this runs after every paint stroke. An empty layer has
        // nothing to cache.
        let bounds;
        const map = this.currentMap;
        if (map && Number(map.width) > 0 && Number(map.height) > 0 && Array.isArray(layer?.children)) {
            if (layer.children.length === 0) return false;
            bounds = { width: map.width * this.TILE_WIDTH, height: map.height * this.TILE_HEIGHT };
        } else {
            try {
                bounds = layer.getLocalBounds();
            } catch (_error) {
                return false;
            }
        }
        const resolution = this.layerCacheOptions?.resolution || 1;
        const width = Math.ceil(Number(bounds?.width) * resolution);
        const height = Math.ceil(Number(bounds?.height) * resolution);
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;

        const nextPowerOfTwo = value => 2 ** Math.ceil(Math.log2(Math.max(1, value)));
        const textureWidth = nextPowerOfTwo(width);
        const textureHeight = nextPowerOfTwo(height);
        const maxSide = TilemapManager.maxRenderTargetSide(gl);
        if (!Number.isFinite(maxSide) || textureWidth > maxSide || textureHeight > maxSide) return false;

        // Pixi pools RGBA8 cache textures at power-of-two dimensions. Keeping
        // each cache below this budget bounds all eight static layers to a
        // practical amount instead of allowing a single 1-4 GiB framebuffer.
        const maxCacheBytes = 32 * 1024 * 1024;
        return textureWidth * textureHeight * 4 <= maxCacheBytes;
    }

    /**
     * The largest square a layer cache can render into on this context.
     * getParameter is a synchronous round trip to the GPU process, and the
     * answer never changes for a context, so it is asked once. A context
     * that is lost answers null; that is not remembered.
     */
    static maxRenderTargetSide(gl) {
        const cache = TilemapManager._renderTargetLimits || (TilemapManager._renderTargetLimits = new WeakMap());
        if (cache.has(gl)) return cache.get(gl);
        let maxSide = NaN;
        try {
            const limits = [
                Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
                Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
            ];
            const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
            if (viewport?.length >= 2) limits.push(Number(viewport[0]), Number(viewport[1]));
            maxSide = Math.min(...limits.filter(limit => Number.isFinite(limit) && limit > 0));
        } catch (_error) {
            return NaN;
        }
        if (Number.isFinite(maxSide)) cache.set(gl, maxSide);
        return maxSide;
    }

    // PERFORMANCE: Cache static layers as textures for faster rendering
    cacheStaticLayers() {
        // Cache non-animated layers as textures
        // This converts all sprites in a layer into a single texture, much faster to render
        // cacheLayerIfStatic skips live layers (A1 overlays, shadows) and
        // already-cached layers
        this.cacheLayerIfStatic(this.layers.ground);
        this.cacheLayerIfStatic(this.layers.lower1);
        this.cacheLayerIfStatic(this.layers.lower2);
        this.cacheLayerIfStatic(this.layers.lower3);
        this.cacheLayerIfStatic(this.layers.upper0);
        this.cacheLayerIfStatic(this.layers.upper1);
        this.cacheLayerIfStatic(this.layers.upper2);
        this.cacheLayerIfStatic(this.layers.upper3);
    }

    // Pause/resume lazy-loading during user interaction
    pauseLazyLoading() {
        this.isLazyLoadingPaused = true;
    }

    resumeLazyLoading() {
        this.isLazyLoadingPaused = false;
    }

    // Render highlights for tiles on the currently selected layer
    renderLayerHighlights() {
        if (!this.currentMap || !this.mapEditor) return;

        // PERFORMANCE: Disable layer highlights feature - it creates thousands of Graphics objects
        // causing 1+ second freezes on large maps. This feature isn't essential for editing.
        // TODO: If needed, reimplement using a shader or single large Graphics object instead
        // of creating individual Graphics per tile.

        // Clear existing highlights
        this.layers.layerHighlight.removeChildren();

        // Feature disabled for performance - was causing 1000ms+ frame freezes
        return;

        // DISABLED CODE (was creating 10,000+ Graphics objects on large maps):
        /*
        // Get the currently selected layer from the palette
        const currentLayer = this.mapEditor.tilesetPaletteViewer.currentLayer;

        // Map layer keys to layer indices
        const layerMap = {
            'A': 0, 'A1': 0, 'A2': 0, 'A3': 0, 'A4': 0, 'A5': 0,
            'B': 0, 'C': 1, 'D': 2, 'E': 3
        };

        const layerIndex = layerMap[currentLayer];
        if (layerIndex === undefined) return;

        const { width, height, data } = this.currentMap;
        const layerSize = width * height;
        const tileSize = this.TILE_SIZE;

        // Render semi-transparent highlights for all tiles on this layer
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const index = layerIndex * layerSize + y * width + x;
                const tileId = data[index];

                if (tileId > 0) {
                    // Create a semi-transparent overlay for this tile
                    const highlight = new PIXI.Graphics();
                    highlight.beginFill(0xFFFFFF, 0.15); // White with 15% opacity
                    highlight.drawRect(0, 0, tileSize, tileSize);
                    highlight.endFill();

                    // Draw a subtle border
                    highlight.lineStyle(1, 0xFFFFFF, 0.3);
                    highlight.drawRect(0, 0, tileSize, tileSize);

                    highlight.x = x * tileSize;
                    highlight.y = y * tileSize;

                    this.layers.layerHighlight.addChild(highlight);
                }
            }
        }
        */
    }

    // Start animation for A1 autotiles (water/waterfalls)
    startA1Animation() {
        // Stop existing animation ticker if any
        if (this.animationTicker) {
            this.app.ticker.remove(this.animationTicker);
            this.animationTicker = null;
        }

        // Reset animation frames
        this.waterAnimationFrame = 0;
        this.waterfallAnimationFrame = 0;
        this.waterAnimationDirection = 1;
        if (!this.a1AnimationEnabled) return;

        let frameCounter = 0;
        const framesPerUpdate = 30; // Update every 30 frames (~0.5 seconds at 60fps)

        this.animationTicker = () => {
            if (this.app?.renderScheduler?.isCovered?.()) return;
            frameCounter++;
            if (frameCounter >= framesPerUpdate) {
                frameCounter = 0;

                // Water: ping-pong pattern (0→1→2→1→0)
                this.waterAnimationFrame += this.waterAnimationDirection;
                if (this.waterAnimationFrame === 2 || this.waterAnimationFrame === 0) {
                    this.waterAnimationDirection *= -1; // Reverse direction
                }

                // Waterfall: straight loop (0→1→2→0)
                this.waterfallAnimationFrame = (this.waterfallAnimationFrame + 1) % 3;

                // Update only A1 tiles without clearing the entire map
                this.updateA1Tiles();
            }
        };

        this.app.ticker.add(this.animationTicker);
    }

    setA1AnimationEnabled(enabled) {
        this.a1AnimationEnabled = enabled !== false;

        if (this.a1AnimationEnabled) {
            if (!this.animationTicker && this.currentMap && this.currentTileset) {
                this.startA1Animation();
            }
            return;
        }

        if (this.animationTicker) {
            this.app.ticker.remove(this.animationTicker);
            this.animationTicker = null;
        }
        this.waterAnimationFrame = 0;
        this.waterfallAnimationFrame = 0;
        this.waterAnimationDirection = 1;
        this.updateA1Tiles();
    }

    // PERFORMANCE OPTIMIZED: Update only A1 autotiles for animation by updating textures, not recreating sprites
    updateA1Tiles() {
        if (!this.currentMap || !this.currentTileset) return;

        if (this.usesVirtualViewport()) {
            for (const chunks of this._virtualChunkLayers.values()) {
                for (const holder of chunks.values()) {
                    for (const mesh of holder.children) {
                        if (!mesh._rrA1Tiles?.length) continue;
                        const uvBuffer = mesh.geometry.getBuffer('aUV');
                        const uvs = uvBuffer.data;
                        const sourceWidth = Number(mesh.texture?.source?.width || mesh.texture?.width);
                        const sourceHeight = Number(mesh.texture?.source?.height || mesh.texture?.height);
                        for (const entry of mesh._rrA1Tiles) {
                            const rects = this.meshTileRects(entry.tileId, entry.x, entry.y);
                            const flip = entry.flip || 0;
                            let offset = entry.uvOffset;
                            for (const rect of rects) {
                                const values = this.rectUvs(rect, sourceWidth, sourceHeight, flip);
                                uvs.set(values, offset);
                                offset += values.length;
                            }
                        }
                        uvBuffer.update();
                        // New UVs in an unchanged mesh: the scene graph
                        // does not see a buffer upload, so say so.
                        this.requestRender();
                    }
                }
            }
        }

        // Only iterate through known A1 tile positions instead of entire map
        if (this.a1TilePositions.length > 0) this.requestRender();
        for (const tileInfo of this.a1TilePositions) {
            const {x, y, tileId, pixiLayer, layerIndex} = tileInfo;

            // CRITICAL PERFORMANCE FIX: Update texture regions instead of destroying/recreating sprites
            this.updateA1TileTextures(tileId, x, y, pixiLayer, layerIndex);
        }
    }

    // PERFORMANCE: Update A1 tile textures without recreating sprites
    updateA1TileTextures(tileId, x, y, layer, layerIndex = 0) {
        // Get the sprites for this tile (upper containers map to their
        // z-slot's name, so ☆-routed tiles resolve the same key)
        const layerName = (this._layerNameMap && this._layerNameMap.get(layer)) || 'unknown';

        const key = `${layerName}_${x}_${y}`;
        const sprites = this.tileSprites[key];

        if (!sprites || sprites.length !== 4) {
            // Sprites don't exist or wrong count, fall back to full re-render
            this.clearTileSpritesAt(x, y, layer);
            this.renderAutotile(tileId, x, y, layer, this.tileFlipAt(x, y, layerIndex));
            return;
        }

        // Calculate the new texture regions for current animation frame
        const kind = this.getAutotileKind(tileId);
        const shape = this.getAutotileShape(tileId);
        const tx = kind % 8;
        const ty = Math.floor(kind / 8);
        let bx = 0;
        let by = 0;
        let autotileTable = this.FLOOR_AUTOTILE_TABLE;

        // A1 animation calculations - use EXACT same logic as RPG Maker MZ corescript
        const waterSurfaceIndex = [0, 1, 2, 1][this.waterAnimationFrame];

        if (kind === 0) {
            bx = waterSurfaceIndex * 2;
            by = 0;
        } else if (kind === 1) {
            bx = waterSurfaceIndex * 2;
            by = 3;
        } else if (kind === 2) {
            bx = 6;
            by = 0;
        } else if (kind === 3) {
            bx = 6;
            by = 3;
        } else {
            bx = Math.floor(tx / 4) * 8;
            by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
            if (kind % 2 === 0) {
                bx += waterSurfaceIndex * 2;
            } else {
                bx += 6;
                // Per RMMZ corescript: ALL odd kinds >= 4 use WATERFALL_AUTOTILE_TABLE
                autotileTable = this.WATERFALL_AUTOTILE_TABLE;
                by += this.waterfallAnimationFrame;
            }
        }

        const texture = this.tilesetTextures[0]; // A1
        if (!texture) return;

        const table = autotileTable[shape];
        if (!table) return;

        const w1 = this.TILE_WIDTH / 2;
        const h1 = this.TILE_HEIGHT / 2;

        // Update each of the 4 sub-tile sprites with new texture regions
        for (let i = 0; i < 4; i++) {
            const sprite = sprites[i];
            const qsx = table[i][0];
            const qsy = table[i][1];
            const sx = (bx * 2 + qsx) * w1;
            const sy = (by * 2 + qsy) * h1;

            // PERFORMANCE: Use cached animation frame textures
            // Exact texel frame: with nearest sampling + integer-pixel zoom
            // there is no edge bleeding. The old 0.5px inset + stretch
            // fattened thin art ~2% and made every cache/uncache cycle
            // visibly "breathe" when painting.
            const animCacheKey = `a1_${kind}_${shape}_${i}_${bx}_${by}`;
            let animTexture = this.a1AnimationCache[animCacheKey];
            if (!animTexture) {
                animTexture = new PIXI.Texture({
                    source: texture.source,
                    frame: new PIXI.Rectangle(sx, sy, w1, h1)
                });
                this.a1AnimationCache[animCacheKey] = animTexture;
            }

            sprite.texture = animTexture;
            // Natural size (the frame is exactly one tile)
            sprite.width = w1;
            sprite.height = h1;
        }
    }

    // PERFORMANCE OPTIMIZED: Clear sprites at a specific tile position using sprite tracking
    clearTileSpritesAt(x, y, layer) {
        if (!layer) return;

        // Determine layer name for sprite tracking key (upper containers
        // share their z-slot's name; sprites are removed from whichever
        // container actually parents them via sprite.parent below)
        const layerName = (this._layerNameMap && this._layerNameMap.get(layer)) || 'unknown';

        const key = `${layerName}_${x}_${y}`;
        const sprites = this.tileSprites[key];

        if (sprites && sprites.length > 0) {
            // Remove all tracked sprites for this tile
            for (const sprite of sprites) {
                if (sprite.parent) {
                    sprite.parent.removeChild(sprite);
                }
                sprite.destroy(sprite.children ? { children: true } : undefined);
            }
            // Clear the tracking array
            delete this.tileSprites[key];
        }
    }

    // A solid editor-only underlay keeps transparent tiles readable without a pattern.
    renderPreviewBackground(mapWidth, mapHeight) {
        this.requestRender();
        const color = typeof ThemeColors !== 'undefined'
            ? ThemeColors.resolve('--color-asset-preview-bg', '#24272d') : '#24272d';
        if (!this._previewBackground || this._previewBackground.destroyed) this._previewBackground = new PIXI.Graphics();
        this._previewBackground.clear().rect(0, 0, mapWidth * this.TILE_WIDTH, mapHeight * this.TILE_HEIGHT).fill(color);
        if (this._previewBackground.parent !== this.layers.checkerboard) {
            this.layers.checkerboard.addChild(this._previewBackground);
        }
    }

    /**
     * Draw the map's image layers (rrImageLayers) as the game draws them at the
     * start of play. The Image Layers tool does the drawing (MapImageLayersManager.drawFlat),
     * since it draws them again whenever a layer is edited.
     */
    renderImageLayers() {
        this.requestRender();
        const tool = typeof window !== 'undefined' ? window.reactor?.mapImageLayersManager : null;
        return tool ? tool.drawFlat(this) : Promise.resolve();
    }

    // Render parallax background
    async renderParallax() {
        if (!this.currentMap) return;
        this.renderImageLayers();

        const generation = this._mapLoadGeneration;
        const map = this.currentMap;
        const parallaxLayer = this.layers.parallax;
        let { parallaxName, parallaxShow, parallaxLoopX, parallaxLoopY, parallaxSx, parallaxSy } = this.currentMap;
        // A 3D map with no parallax stands on its room floor, which only the
        // 3D view draws; without it the flat view of a tileless map (North
        // Haven) is black. The floor tiles at the image's own scale, as the
        // 3D view lays it, and does not scroll.
        const roomFloor = this.currentMap.reactor3d?.room?.floor;
        const hasParallax = parallaxShow && parallaxName;
        if (!hasParallax && typeof roomFloor === 'string' && roomFloor.trim()
            && /<3d>/i.test(this.currentMap.note || '')) {
            parallaxName = roomFloor.trim();
            parallaxShow = true;
            parallaxSx = parallaxSy = 0;
            parallaxLoopX = parallaxLoopY = false;
        }

        if (this.layers.parallax) {
            this.layers.parallax.removeChildren().forEach(child => child.destroy?.({ children: true }));
            this.layers.parallax.visible = true;
        }
        this.parallaxSprite = null;

        // Clear existing parallax ticker if any
        if (this.parallaxTicker) {
            this.app.ticker.remove(this.parallaxTicker);
            this.parallaxTicker = null;
        }

        // Check if parallax should be shown
        // Also check editor setting (can be toggled via UI)
        if (!parallaxShow || !parallaxName || parallaxName === '' || this.hideParallaxInEditor) {
            // Hide parallax layer if it exists
            if (this.layers.parallax) {
                this.layers.parallax.visible = false;
            }
            return;
        }

        // Load parallax image
        const parallaxRoot = this.path.join(this.projectPath, 'img', 'parallaxes');
        const fileUrl = RRAssetFiles.imageUrlFor(parallaxRoot, parallaxName);

        if (!fileUrl) {
            if (this.layers.parallax) {
                this.layers.parallax.visible = false;
            }
            return;
        }

        try {
            // Load texture using PIXI.Assets.load() to ensure it's loaded before rendering
            const texture = await PIXI.Assets.load(fileUrl);
            if (this.destroyed || generation !== this._mapLoadGeneration ||
                this.currentMap !== map || this.layers.parallax !== parallaxLayer) return;

            const mapPixelWidth = map.width * this.TILE_WIDTH;
            const mapPixelHeight = map.height * this.TILE_HEIGHT;

            if (globalThis.RRBigPicture?.isBig(texture, this.app?.renderer?.gl)) {
                // Too big for one texture: drawn in squares (utils/BigPicture.js).
                this.parallaxSprite = RRBigPicture.create(texture, { repeat: true, width: mapPixelWidth, height: mapPixelHeight });
            } else {
                // MZ semantics: the parallax ALWAYS repeats to fill the map —
                // in-game it's a screen-filling TilingSprite and the MZ editor
                // tiles it across the whole map. The loop flags only control
                // SCROLLING, not whether the image tiles. Nearest sampling
                // keeps zoomed parallax consistent with the pixel-art tiles.
                texture.source.style.addressMode = 'repeat';
                texture.source.style.scaleMode = 'nearest';

                this.parallaxSprite = new PIXI.TilingSprite({
                    texture: texture,
                    width: mapPixelWidth,
                    height: mapPixelHeight
                });

                // Initialize tilePosition for scrolling (wraps via texture
                // repeat, so the sprite never needs to be oversized)
                this.parallaxSprite.tilePosition = { x: 0, y: 0 };
            }
            this.parallaxSprite.x = 0;
            this.parallaxSprite.y = 0;

            // Add to parallax layer
            this.layers.parallax.addChild(this.parallaxSprite);

            // Setup scrolling animation if speeds are set
            if ((parallaxSx !== 0 || parallaxSy !== 0) && (parallaxLoopX || parallaxLoopY)) {
                this.parallaxScrollOffset = { x: 0, y: 0 };

                this.parallaxTicker = (delta) => {
                    if (this.parallaxSprite && this.parallaxSprite.tilePosition) {
                        // RPG Maker assumes 60 FPS as baseline
                        // delta.deltaTime is the time multiplier (1.0 at 60fps, 2.0 at 30fps, 0.5 at 120fps)
                        // We need to normalize to 60 FPS to match RPG Maker's behavior
                        const frameRateMultiplier = delta.deltaTime || 1.0;

                        // RPG Maker scrolls at 1/2 pixel per frame at speed 1
                        // So we divide by 2 to match RPG Maker's actual scroll speed
                        const speedMultiplier = 0.5;

                        if (parallaxLoopX && parallaxSx !== 0) {
                            // Apply frame rate normalization and speed adjustment
                            this.parallaxScrollOffset.x += parallaxSx * speedMultiplier * frameRateMultiplier;
                            // Round to prevent sub-pixel jitter
                            this.parallaxSprite.tilePosition.x = Math.round(this.parallaxScrollOffset.x);
                        }
                        if (parallaxLoopY && parallaxSy !== 0) {
                            // INVERT Y direction: negative values scroll DOWN in RPG Maker
                            // Apply frame rate normalization and speed adjustment
                            this.parallaxScrollOffset.y -= parallaxSy * speedMultiplier * frameRateMultiplier;
                            // Round to prevent sub-pixel jitter
                            this.parallaxSprite.tilePosition.y = Math.round(this.parallaxScrollOffset.y);
                        }
                    }
                };

                this.app.ticker.add(this.parallaxTicker);
            }
        } catch (error) {
            if (this.layers.parallax) {
                this.layers.parallax.visible = false;
            }
        }
    }

    /**
     * Draw a lightweight 2D cave blueprint over the parallax on 3D cave maps (`solidRock` tunnels/rooms, or
     * floor-level rock walls on tileless 3D maps) so 2D view remains readable when placing events or checking layout.
     */
    renderCaveBlueprint() {
        const layer = this.layers?.caveBlueprint;
        if (!layer || typeof PIXI === 'undefined') return;
        layer.removeChildren().forEach(c => c.destroy?.({ children: true }));
        const map = this.currentMap, r3 = map?.reactor3d;
        if (!map || !r3) { layer.visible = false; return; }
        const tw = this.TILE_WIDTH, th = this.TILE_HEIGHT;
        const solid = r3.solidRock && typeof r3.solidRock === 'object' ? r3.solidRock : null;
        const rocks = !solid && Array.isArray(r3.pieces) && /<3d>/i.test(map.note || '')
            ? r3.pieces.filter(p => p && p.kind === 'rock' && !(Number(p.z) >= 8))
            : [];
        if (!solid && rocks.length < 20) { layer.visible = false; return; }
        const g = new PIXI.Graphics();
        if (solid) {
            // Un-dug rock dark tint across the map, with dug tunnels and rooms outlined clearly on top.
            g.rect(0, 0, map.width * tw, map.height * th).fill({ color: 0x0b0e14, alpha: 0.58 });
            const runs = Array.isArray(solid.runs) ? solid.runs : [];
            for (const run of runs) {
                const pts = Array.isArray(run?.points) ? run.points : [];
                if (!pts.length) continue;
                const rad = Math.max(1, (Number(run.width) || 5) * 0.5);
                for (let i = 0; i < pts.length; i++) {
                    const a = pts[i], rA = rad * (Number(a[3]) || 1) * tw;
                    g.circle(a[0] * tw, a[1] * th, rA).fill({ color: 0x9cc4e8, alpha: 0.24 });
                    if (i + 1 < pts.length) {
                        const b = pts[i + 1];
                        g.moveTo(a[0] * tw, a[1] * th).lineTo(b[0] * tw, b[1] * th)
                            .stroke({ width: rA * 2, color: 0x9cc4e8, alpha: 0.24, cap: 'round', join: 'round' });
                    }
                }
                // Crisp center/boundary guide line for reading tunnel layout at a glance.
                if (pts.length === 1) {
                    g.circle(pts[0][0] * tw, pts[0][1] * th, rad * tw).stroke({ width: 2, color: 0x8fd3ff, alpha: 0.65 });
                } else {
                    g.moveTo(pts[0][0] * tw, pts[0][1] * th);
                    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] * tw, pts[i][1] * th);
                    g.stroke({ width: 2, color: 0x8fd3ff, alpha: 0.6 });
                }
            }
        } else {
            // Piece-built cave (like Hollow Ridge Cave): draw floor-level rock footprints so corridors & chambers stand out in 2D.
            for (const p of rocks) {
                const sx = Math.max(1, (Array.isArray(p.size) ? Number(p.size[0]) : 1) || 1);
                const sz = Math.max(1, (Array.isArray(p.size) ? Number(p.size[2]) : 1) || 1);
                const ox = Array.isArray(p.offset) ? Number(p.offset[0]) || 0 : 0;
                const oz = Array.isArray(p.offset) ? Number(p.offset[1]) || 0 : 0;
                g.ellipse((p.x + 0.5 + ox) * tw, (p.y + 0.5 + oz) * th, sx * 0.48 * tw, sz * 0.48 * th)
                    .fill({ color: 0x161920, alpha: 0.52 })
                    .stroke({ width: 1.5, color: 0x8b95a8, alpha: 0.32 });
            }
        }
        layer.addChild(g);
        layer.visible = true;
    }

    // RPG Maker MZ tile checking functions
    isAutotile(tileId) {
        // Autotiles are A1-A4, but NOT A5 (A5 are normal tiles)
        return (tileId >= this.TILE_ID_A1 && tileId < this.TILE_ID_MAX) && !this.isTileA5(tileId);
    }

    isTileA5(tileId) {
        return tileId >= this.TILE_ID_A5 && tileId < this.TILE_ID_A5 + 256;
    }

    isTileA1(tileId) {
        return tileId >= this.TILE_ID_A1 && tileId < this.TILE_ID_A2;
    }

    isTileA2(tileId) {
        return tileId >= this.TILE_ID_A2 && tileId < this.TILE_ID_A3;
    }

    isTileA3(tileId) {
        return tileId >= this.TILE_ID_A3 && tileId < this.TILE_ID_A4;
    }

    isTileA4(tileId) {
        return tileId >= this.TILE_ID_A4 && tileId < this.TILE_ID_MAX;
    }

    getAutotileKind(tileId) {
        // Returns global kind number (0-127) across all autotile types
        // A1: 0-15, A2: 16-47, A3: 48-79, A4: 80-127
        // This is used by renderAutotile() which expects global kind indices
        return Math.floor((tileId - this.TILE_ID_A1) / 48);
    }

    getAutotileShape(tileId) {
        return (tileId - this.TILE_ID_A1) % 48;
    }

    // ── A2 decoration classification ─────────────────────────────────────
    // The MZ editor decides "does this A2 autotile REPLACE the ground (z0)
    // or STACK onto the second A-slot (z1)?" from the ART: kinds drawn
    // with transparent pixels (paths, fences, the dish) are decorations.
    // There is no metadata for this — sample the sheet's alpha per kind.
    isA2DecorationKind(kind) {
        if (this._a2DecorKinds === null || this._a2DecorKinds === undefined) {
            this._a2DecorKinds = this._analyzeA2Sheet();
        }
        if (this._a2DecorKinds) return !!this._a2DecorKinds[kind];
        // Sheet pixels unavailable — positional fallback (right half of
        // each kind row holds the decoration blocks in the stock sheets).
        return (kind % 8) >= 4;
    }

    _analyzeA2Sheet() {
        try {
            const tex = this.tilesetTextures[1];   // A2 sheet
            const src = tex && tex.source && tex.source.resource;
            if (!src || !src.width) return null;
            const canvas = document.createElement('canvas');
            canvas.width = src.width;
            canvas.height = src.height;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(src, 0, 0);
            const blockW = src.width / 8, blockH = src.height / 4;   // 8×4 kinds
            const kinds = [];
            for (let k = 0; k < 32; k++) {
                const px = ctx.getImageData((k % 8) * blockW, Math.floor(k / 8) * blockH, blockW, blockH).data;
                let clear = 0;
                for (let i = 3; i < px.length; i += 4) {
                    if (px[i] < 16) clear++;
                }
                // >2% fully-transparent pixels → drawn as an overlay
                kinds[k] = clear / (px.length / 4) > 0.02;
            }
            return kinds;
        } catch (e) {
            return null;
        }
    }

    // MZ ☆ ("higher") flag — rmmz_core Tilemap._isHigherTile: bit 0x10 in
    // the tileset flags marks a tile that renders in the UPPER layer,
    // above every non-☆ tile regardless of z-slot order.
    isHigherTile(tileId) {
        const flags = this.currentTileset && this.currentTileset.flags;
        return !!(flags && (flags[tileId] & 0x10));
    }

    // The container a tile actually renders into: its z-slot's lower
    // container normally, or the z-slot's upper container when ☆-flagged
    // (mirrors rmmz_core Tilemap._addSpotTile routing).
    tileTargetLayer(layerIdx, tileId) {
        const L = this.layers;
        // A1 water/waterfalls animate by texture swap and must stay out of
        // the cached static containers — they get per-slot live overlays.
        if (this.isTileA1(tileId)) {
            return [L.a1ground, L.a1lower1, L.a1lower2, L.a1lower3][layerIdx];
        }
        return this.isHigherTile(tileId)
            ? [L.upper0, L.upper1, L.upper2, L.upper3][layerIdx]
            : [L.ground, L.lower1, L.lower2, L.lower3][layerIdx];
    }

    // Both containers a z-slot can render into — for cache invalidation
    // when a tile at that slot changes (the old sprite may be in either).
    containersForZ(layerIdx) {
        const L = this.layers;
        return [
            [L.ground, L.lower1, L.lower2, L.lower3][layerIdx],
            [L.upper0, L.upper1, L.upper2, L.upper3][layerIdx],
            [L.a1ground, L.a1lower1, L.a1lower2, L.a1lower3][layerIdx],
        ].filter(Boolean);
    }

    meshTileRects(tileId, x, y) {
        const w = this.TILE_WIDTH;
        const h = this.TILE_HEIGHT;
        if (!this.isAutotile(tileId)) {
            const setNumber = this.setNumberForTileId(tileId);
            if (setNumber < 0) return [];
            let sx;
            let sy;
            if (this.isTileA5(tileId)) {
                const localTileId = tileId - this.TILE_ID_A5;
                sx = (localTileId % 8) * w;
                sy = Math.floor(localTileId / 8) * h;
            } else if (tileId < this.TILE_ID_A5) {
                const localTileId = tileId % 256;
                sx = ((Math.floor(localTileId / 128) % 2) * 8 + (localTileId % 8)) * w;
                sy = (Math.floor(localTileId / 8) % 16) * h;
            } else {
                return [];
            }
            return [{ setNumber, sx, sy, dx: x * w, dy: y * h, w, h }];
        }

        const kind = this.getAutotileKind(tileId);
        const shape = this.getAutotileShape(tileId);
        const tx = kind % 8;
        const ty = Math.floor(kind / 8);
        let setNumber;
        let bx;
        let by;
        let table;
        if (this.isTileA1(tileId)) {
            setNumber = 0;
            const waterSurfaceIndex = [0, 1, 2, 1][this.waterAnimationFrame];
            if (kind === 0) {
                bx = waterSurfaceIndex * 2;
                by = 0;
            } else if (kind === 1) {
                bx = waterSurfaceIndex * 2;
                by = 3;
            } else if (kind === 2) {
                bx = 6;
                by = 0;
            } else if (kind === 3) {
                bx = 6;
                by = 3;
            } else {
                bx = Math.floor(tx / 4) * 8;
                by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
                if (kind % 2 === 0) {
                    bx += waterSurfaceIndex * 2;
                } else {
                    bx += 6;
                    by += this.waterfallAnimationFrame;
                    table = this.WATERFALL_AUTOTILE_TABLE;
                }
            }
            table ||= this.FLOOR_AUTOTILE_TABLE;
        } else if (this.isTileA2(tileId)) {
            setNumber = 1;
            bx = tx * 2;
            by = (ty - 2) * 3;
            table = this.FLOOR_AUTOTILE_TABLE;
        } else if (this.isTileA3(tileId)) {
            setNumber = 2;
            bx = tx * 2;
            by = (ty - 6) * 2;
            table = this.WALL_AUTOTILE_TABLE;
        } else if (this.isTileA4(tileId)) {
            setNumber = 3;
            bx = tx * 2;
            const rowInA4 = ty - 10;
            const pairIndex = Math.floor(rowInA4 / 2);
            const isWall = rowInA4 % 2 === 1;
            by = pairIndex * 5 + (isWall ? 3 : 0);
            table = isWall ? this.WALL_AUTOTILE_TABLE : this.FLOOR_AUTOTILE_TABLE;
        } else {
            return [];
        }
        const pattern = table[shape];
        if (!pattern) return [];
        const w1 = w / 2;
        const h1 = h / 2;
        return pattern.map((source, index) => ({
            setNumber,
            sx: (bx * 2 + source[0]) * w1,
            sy: (by * 2 + source[1]) * h1,
            dx: x * w + (index % 2) * w1,
            dy: y * h + Math.floor(index / 2) * h1,
            w: w1,
            h: h1
        }));
    }

    rectUvs(rect, sourceWidth, sourceHeight, flip = 0) {
        if (flip && typeof RRTileTransforms !== 'undefined') {
            // A turned tile: each corner of the cell shows the corner of the tile the orientation puts there.
            const corners = RRTileTransforms.sourceCorners(flip), out = new Array(8);
            for (let i = 0; i < 8; i += 2) {
                out[i] = (rect.sx + corners[i] * rect.w) / sourceWidth;
                out[i + 1] = (rect.sy + corners[i + 1] * rect.h) / sourceHeight;
            }
            return out;
        }
        return [
            rect.sx / sourceWidth, rect.sy / sourceHeight,
            (rect.sx + rect.w) / sourceWidth, rect.sy / sourceHeight,
            (rect.sx + rect.w) / sourceWidth, (rect.sy + rect.h) / sourceHeight,
            rect.sx / sourceWidth, (rect.sy + rect.h) / sourceHeight
        ];
    }

    /**
     * How the tile on layer z of a cell is turned (`rrTileFlips`, RRTileTransforms bits): 0 as drawn.
     * Only ordinary tiles turn, so an entry left under an autotile counts for nothing.
     */
    tileFlipAt(x, y, z) {
        const flips = this.currentMap && this.currentMap.rrTileFlips;
        if (!flips) return 0;
        return (Number(flips[`${x},${y},${z}`]) || 0) & 7;
    }

    appendVirtualMeshTile(tileId, x, y, holder, flip = 0) {
        const rects = this.meshTileRects(tileId, x, y);
        const isAuto = flip && rects.length === 4 && typeof RRTileTransforms !== 'undefined' && this.isAutotile(tileId);
        const w1 = this.TILE_WIDTH / 2, h1 = this.TILE_HEIGHT / 2;
        let a1Entry = null;
        for (let i = 0; i < rects.length; i++) {
            const rect = rects[i];
            const texture = this.tilesetTextures[rect.setNumber];
            const sourceWidth = Number(texture?.source?.width || texture?.width);
            const sourceHeight = Number(texture?.source?.height || texture?.height);
            if (!texture || !(sourceWidth > 0) || !(sourceHeight > 0)) continue;
            let group = holder._rrMeshGroups.get(rect.setNumber);
            if (!group) {
                group = { texture, positions: [], uvs: [], indices: [], a1Tiles: [] };
                holder._rrMeshGroups.set(rect.setNumber, group);
            }
            if (this.isTileA1(tileId) && !a1Entry) {
                a1Entry = { tileId, x, y, uvOffset: group.uvs.length, flip };
                group.a1Tiles.push(a1Entry);
            }
            let dx = rect.dx, dy = rect.dy;
            if (isAuto) {
                const to = RRTileTransforms.placeCell(flip, i % 2, Math.floor(i / 2), 2, 2);
                dx = x * this.TILE_WIDTH + to.x * w1;
                dy = y * this.TILE_HEIGHT + to.y * h1;
            }
            const base = group.positions.length / 2;
            group.positions.push(
                dx, dy,
                dx + rect.w, dy,
                dx + rect.w, dy + rect.h,
                dx, dy + rect.h
            );
            group.uvs.push(...this.rectUvs(rect, sourceWidth, sourceHeight, flip));
            group.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            holder._rrMeshDirty = true;
        }
    }

    flushVirtualChunkMeshes() {
        if (!this._virtualChunkLayers || typeof PIXI.MeshGeometry !== 'function') return;
        for (const chunks of this._virtualChunkLayers.values()) {
            for (const holder of chunks.values()) {
                if (!holder._rrMeshDirty) continue;
                for (let i = holder.children.length - 1; i >= 0; i--) {
                    const child = holder.children[i];
                    if (!child._rrOwnedGeometry) continue;
                    holder.removeChild(child);
                    child.geometry?.destroy(true);
                    child.destroy();
                }
                for (const group of holder._rrMeshGroups.values()) {
                    if (group.indices.length === 0) continue;
                    const geometry = new PIXI.MeshGeometry({
                        positions: new Float32Array(group.positions),
                        uvs: new Float32Array(group.uvs),
                        indices: new Uint32Array(group.indices),
                        shrinkBuffersToFit: false
                    });
                    geometry.batchMode = 'no-batch';
                    const mesh = new PIXI.Mesh({
                        geometry,
                        texture: group.texture,
                        roundPixels: true
                    });
                    mesh.eventMode = 'none';
                    mesh._rrOwnedGeometry = true;
                    mesh._rrA1Tiles = group.a1Tiles;
                    holder.addChild(mesh);
                }
                holder._rrMeshGroups = new Map();
                holder._rrMeshDirty = false;
            }
        }
    }

    rebuildVirtualChunks(chunkKeys) {
        if (!this.usesVirtualViewport() || !chunkKeys?.size) return;
        for (const key of chunkKeys) {
            for (const [layer, chunks] of [...this._virtualChunkLayers]) {
                const holder = chunks.get(key);
                if (holder) this.destroyVirtualChunkHolder(layer, chunks, key, holder);
            }
        }
        this.a1TilePositions = this.a1TilePositions.filter(entry => {
            const key = `${Math.floor(entry.x / this.virtualChunkSize)},${Math.floor(entry.y / this.virtualChunkSize)}`;
            return !chunkKeys.has(key);
        });
        const bounds = this._renderedTileBounds;
        for (const key of chunkKeys) {
            const [chunkX, chunkY] = key.split(',').map(Number);
            const startX = Math.max(bounds?.startX || 0, chunkX * this.virtualChunkSize);
            const startY = Math.max(bounds?.startY || 0, chunkY * this.virtualChunkSize);
            const endX = Math.min(bounds?.endX ?? this.currentMap.width,
                this.currentMap.width, (chunkX + 1) * this.virtualChunkSize);
            const endY = Math.min(bounds?.endY ?? this.currentMap.height,
                this.currentMap.height, (chunkY + 1) * this.virtualChunkSize);
            for (let y = startY; y < endY; y++) {
                for (let x = startX; x < endX; x++) this.renderTileCell(x, y);
            }
        }
        this.flushVirtualChunkMeshes();
    }

    renderTile(tileId, x, y, layer, flip = 0) {
        if (tileId <= 0) return;

        if (layer?._rrVirtualChunk) {
            this.appendVirtualMeshTile(tileId, x, y, layer, flip);
            return;
        }

        // NOTE: there used to be a "skip A2+ wherever an A1 exists" rule
        // here. MZ has no such rule — it renders every z-slot in order —
        // and it hid legitimate A-decorations stacked at z1 over water.

        // Route to appropriate rendering method
        if (this.isAutotile(tileId)) {
            this.renderAutotile(tileId, x, y, layer, flip);
        } else {
            this.renderNormalTile(tileId, x, y, layer, flip);
        }
    }

    renderNormalTile(tileId, x, y, layer, flip = 0) {
        // TileId 0 is always empty/transparent in RPG Maker
        if (tileId === 0) {
            return;
        }

        let setNumber = 0;

        // Determine which tileset image to use (RPG Maker MZ format)
        if (this.isTileA1(tileId)) {
            setNumber = 0; // A1
        } else if (this.isTileA2(tileId)) {
            setNumber = 1; // A2
        } else if (this.isTileA3(tileId)) {
            setNumber = 2; // A3
        } else if (this.isTileA4(tileId)) {
            setNumber = 3; // A4
        } else if (this.isTileA5(tileId)) {
            setNumber = 4; // A5
        } else {
            // B-E tilesets (tileId 0-1535)
            // B: 1-255 -> setNumber 5
            // C: 256-511 -> setNumber 6
            // D: 512-767 -> setNumber 7
            // E: 768-1023 -> setNumber 8
            // F: 1024-1279 -> setNumber 9, G: 1280-1535 -> setNumber 10
            // (Reactor's added sheets, in the band MZ leaves unallocated
            // between E and A5). Anything from 1536 up is an A-layer tile and
            // was handled above, so reaching here with one means a bad id.
            if (tileId >= 1536) {
                return; // Don't render invalid tile IDs
            }
            setNumber = 5 + Math.floor(tileId / 256);
        }


        const texture = this.tilesetTextures[setNumber];
        if (!texture) {
            return;
        }

        const w = this.TILE_WIDTH;
        const h = this.TILE_HEIGHT;

        // Calculate texture coordinates
        let localTileId = tileId;
        let sx, sy;

        if (this.isTileA5(tileId)) {
            // A5 tiles (1536-1791) - subtract base to get position 0-255
            // A5 tileset is 384px wide = 8 tiles per row
            localTileId = tileId - this.TILE_ID_A5;
            const tilesPerRow = 8;
            sx = (localTileId % tilesPerRow) * w;
            sy = Math.floor(localTileId / tilesPerRow) * h;
        } else if (tileId < 1536) {
            // B-E tiles (0-1535)
            // First, calculate which tileset (B/C/D/E) and get the local tile ID within that set
            // B: 0-255, C: 256-511, D: 512-767, E: 768-1023
            localTileId = tileId % 256; // Get position within the 256-tile set

            // RPG Maker MZ's formula for B-E tiles
            // Each tileset is split into two halves (left and right) of 128 tiles each
            sx = ((Math.floor(localTileId / 128) % 2) * 8 + (localTileId % 8)) * w;
            sy = (Math.floor((localTileId % 256) / 8) % 16) * h;
        }

        // PERFORMANCE: Cache textures to avoid recreating them
        // Exact texel frame: with nearest sampling + integer-pixel zoom
        // there is no edge bleeding. The old 0.5px inset + stretch
        // fattened thin art ~2% and made every cache/uncache cycle
        // visibly "breathe" when painting.
        const cacheKey = `${setNumber}_${sx}_${sy}`;
        let tileTexture = this.textureCache[cacheKey];
        if (!tileTexture) {
            tileTexture = new PIXI.Texture({
                source: texture.source,
                frame: new PIXI.Rectangle(sx, sy, w, h)
            });
            this.textureCache[cacheKey] = tileTexture;
        }

        const sprite = new PIXI.Sprite(tileTexture);
        sprite.x = x * this.TILE_WIDTH;
        sprite.y = y * this.TILE_HEIGHT;
        // Natural size (the frame is exactly one tile)
        sprite.width = w;
        sprite.height = h;
        sprite.roundPixels = true;
        if (flip && typeof RRTileTransforms !== 'undefined') {
            // Turned about its middle: mirrored left to right first, then by quarter turns.
            const { mirror, quarters } = RRTileTransforms.asMirrorAndTurns(flip);
            sprite.anchor.set(0.5, 0.5);
            sprite.x += w / 2;
            sprite.y += h / 2;
            if (mirror) sprite.scale.x = -sprite.scale.x;
            sprite.rotation = quarters * Math.PI / 2;
        }

        // PERFORMANCE: Disable interactivity for tiles
        sprite.eventMode = 'none';

        layer.addChild(sprite);

        // PERFORMANCE: Track sprite for fast removal later
        const layerName = this._layerNameMap ? (this._layerNameMap.get(layer) || 'unknown') : 'unknown';
        const key = `${layerName}_${x}_${y}`;
        this.tileSprites[key] = [sprite];
    }

    /** Whether the open project has Sub-Grid Tile Placement on (Database, Reactor Features). */
    subgridTilesOn() {
        return typeof ReactorFeatures === 'undefined' || ReactorFeatures.on('subgridTiles', this.databaseManager?.getSystem?.());
    }

    /** A sprite of a sub-grid tile ({ tileId, x, y, flip }) at its map pixel, or null when its sheet is not there. */
    decalSprite(decal) {
        const tileId = Number(decal?.tileId);
        if (!RRSubgridTiles.isPlaceable(tileId)) return null;
        const w = this.TILE_WIDTH, h = this.TILE_HEIGHT;
        const a5 = this.isTileA5(tileId), local = a5 ? tileId - this.TILE_ID_A5 : tileId % 256;
        const setNumber = a5 ? 4 : 5 + Math.floor(tileId / 256);
        const sx = ((!a5 && local >= 128 ? 8 : 0) + local % 8) * w;
        const sy = (Math.floor(local / 8) % 16) * h;
        const texture = this.tilesetTextures?.[setNumber];
        if (!texture) return null;
        const cacheKey = `${setNumber}_${sx}_${sy}`;
        const tileTexture = this.textureCache[cacheKey] || (this.textureCache[cacheKey] = new PIXI.Texture({
            source: texture.source,
            frame: new PIXI.Rectangle(sx, sy, w, h)
        }));
        const sprite = new PIXI.Sprite(tileTexture);
        sprite.anchor.set(0.5, 0.5);
        sprite.position.set(Math.round(decal.x) + w / 2, Math.round(decal.y) + h / 2);
        sprite.roundPixels = true;
        sprite.eventMode = 'none';
        if (decal.flip && typeof RRTileTransforms !== 'undefined') {
            const { mirror, quarters } = RRTileTransforms.asMirrorAndTurns(decal.flip);
            if (mirror) sprite.scale.x = -1;
            sprite.rotation = quarters * Math.PI / 2;
        }
        return sprite;
    }

    /** Draw the map's sub-grid tiles (rrTileDecals) again, under and over the characters. */
    renderTileDecals() {
        const { decalsLower, decalsUpper } = this.layers || {};
        if (!decalsLower || !decalsUpper) return;
        // The tile textures are shared (textureCache): only the sprites go.
        for (const layer of [decalsLower, decalsUpper]) {
            for (const sprite of layer.removeChildren()) sprite.destroy();
        }
        this.requestRender();
        if (!this.currentMap?.rrTileDecals || !this.subgridTilesOn()) return;
        for (const decal of RRSubgridTiles.read(this.currentMap)) {
            const sprite = this.decalSprite(decal);
            if (sprite) (decal.layer === 1 ? decalsUpper : decalsLower).addChild(sprite);
        }
    }

    renderAutotile(tileId, x, y, layer, flip = 0) {
        const kind = this.getAutotileKind(tileId);
        const shape = this.getAutotileShape(tileId);
        const tx = kind % 8;
        const ty = Math.floor(kind / 8);
        let setNumber = 0;
        let bx = 0;
        let by = 0;
        let autotileTable = this.FLOOR_AUTOTILE_TABLE;

        // Determine tileset image and position based on tile type
        if (this.isTileA1(tileId)) {
            setNumber = 0; // A1
            // A1 autotiles animate with 3 frames
            // Water tiles: ping-pong pattern (0→1→2→1→0), animate horizontally
            // Waterfall tiles: straight loop (0→1→2→0), animate vertically
            const waterAnimationOffset = this.waterAnimationFrame * 2; // Each frame is 2 tiles wide (96px)

            // A1 layout: Palette has 8 cols × 2 rows (kinds 0-15)
            // Palette: Water A, Water B, Rocks C, Rocks C, Water D, Waterfall E, Water D, Waterfall E (row 0)
            // Tileset IMAGE has 4 source rows with blocks at [0, 3, 4, 7]

            // Use EXACT same logic as RPG Maker MZ corescript _addAutotile function
            // Instead of a lookup table, calculate bx/by directly from kind
            let animBx, animBy;
            const waterSurfaceIndex = [0, 1, 2, 1][this.waterAnimationFrame];

            if (kind === 0) {
                animBx = waterSurfaceIndex * 2;
                animBy = 0;
            } else if (kind === 1) {
                animBx = waterSurfaceIndex * 2;
                animBy = 3;
            } else if (kind === 2) {
                animBx = 6;
                animBy = 0;
            } else if (kind === 3) {
                animBx = 6;
                animBy = 3;
            } else {
                animBx = Math.floor(tx / 4) * 8;
                animBy = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
                if (kind % 2 === 0) {
                    // Even kinds: animated water
                    animBx += waterSurfaceIndex * 2;
                } else {
                    // Odd kinds: static decorations or waterfalls
                    animBx += 6;
                    // Per RMMZ corescript: ALL odd kinds >= 4 use WATERFALL_AUTOTILE_TABLE
                    autotileTable = this.WATERFALL_AUTOTILE_TABLE;
                    animBy += this.waterfallAnimationFrame;
                }
            }

            bx = animBx;
            by = animBy;
            // autotileTable is already set appropriately in the logic above
        } else if (this.isTileA2(tileId)) {
            setNumber = 1; // A2
            bx = tx * 2;
            by = (ty - 2) * 3;
            // All A2 tiles use normal autotile rendering
            autotileTable = this.FLOOR_AUTOTILE_TABLE;
        } else if (this.isTileA3(tileId)) {
            setNumber = 2; // A3
            bx = tx * 2;
            by = (ty - 6) * 2;
            autotileTable = this.WALL_AUTOTILE_TABLE;
        } else if (this.isTileA4(tileId)) {
            setNumber = 3; // A4
            bx = tx * 2;
            // A4: 8 cols × 6 rows. Even rows: Roofs (2×3), Odd rows: Walls (2×2)
            // ty starts at 10 for A4 (kind 80), so ty ranges from 10-15
            const rowInA4 = ty - 10; // 0-5
            const pairIndex = Math.floor(rowInA4 / 2);
            const isWall = rowInA4 % 2 === 1;
            // For roofs: extract rows 0-1 of the 2x3 block (offset 0)
            // For walls: start at row 3 of the pair (after the roof's 3 rows)
            by = pairIndex * 5 + (isWall ? 3 : 0);
            // A4 walls use WALL_AUTOTILE_TABLE (16 shapes), roofs use FLOOR_AUTOTILE_TABLE (48 shapes)
            autotileTable = isWall ? this.WALL_AUTOTILE_TABLE : this.FLOOR_AUTOTILE_TABLE;
        }

        const texture = this.tilesetTextures[setNumber];
        if (!texture) {
            return;
        }

        // Get the autotile pattern from the table
        const table = autotileTable[shape];
        if (!table) {
            return;
        }
        const w1 = this.TILE_WIDTH / 2;
        const h1 = this.TILE_HEIGHT / 2;

        // PERFORMANCE: Determine layer name for sprite tracking
        const layerName = this._layerNameMap ? (this._layerNameMap.get(layer) || 'unknown') : 'unknown';
        const key = `${layerName}_${x}_${y}`;
        const spritesArray = [];

        // Render all 4 sub-tiles (24x24 each)
        const turned = !!(flip && typeof RRTileTransforms !== 'undefined');
        const turnInfo = turned ? RRTileTransforms.asMirrorAndTurns(flip) : null;
        for (let i = 0; i < 4; i++) {
            const qsx = table[i][0];
            const qsy = table[i][1];
            const sx1 = (bx * 2 + qsx) * w1;
            const sy1 = (by * 2 + qsy) * h1;
            const qx = i % 2, qy = Math.floor(i / 2);
            const dest = turned ? RRTileTransforms.placeCell(flip, qx, qy, 2, 2) : { x: qx, y: qy };
            const dx1 = x * this.TILE_WIDTH + dest.x * w1;
            const dy1 = y * this.TILE_HEIGHT + dest.y * h1;

            // PERFORMANCE: Cache autotile sub-textures
            // Exact texel frame: with nearest sampling + integer-pixel zoom
            // there is no edge bleeding. The old 0.5px inset + stretch
            // fattened thin art ~2% and made every cache/uncache cycle
            // visibly "breathe" when painting.
            const cacheKey = `auto_${setNumber}_${sx1}_${sy1}`;
            let tileTexture = this.textureCache[cacheKey];
            if (!tileTexture) {
                tileTexture = new PIXI.Texture({
                    source: texture.source,
                    frame: new PIXI.Rectangle(sx1, sy1, w1, h1)
                });
                this.textureCache[cacheKey] = tileTexture;
            }

            const sprite = new PIXI.Sprite(tileTexture);
            sprite.x = dx1;
            sprite.y = dy1;
            // Natural size (the frame is exactly one tile)
            sprite.width = w1;
            sprite.height = h1;
            sprite.roundPixels = true;
            if (turnInfo) {
                sprite.anchor.set(0.5, 0.5);
                sprite.x += w1 / 2;
                sprite.y += h1 / 2;
                if (turnInfo.mirror) sprite.scale.x = -sprite.scale.x;
                sprite.rotation = turnInfo.quarters * Math.PI / 2;
            }

            // PERFORMANCE: Disable interactivity for tiles
            sprite.eventMode = 'none';

            layer.addChild(sprite);
            spritesArray.push(sprite);
        }

        // PERFORMANCE: Track sprites for fast removal later
        this.tileSprites[key] = spritesArray;
    }

    renderShadowTile(shadowBits, x, y, targetLayer = null) {
        // Render shadow using shadowBits bitmask (RPG Maker MZ approach)
        // shadowBits is a 4-bit value where each bit represents one quadrant:
        // Bit 0 (0x01) = top-left quadrant
        // Bit 1 (0x02) = top-right quadrant
        // Bit 2 (0x04) = bottom-left quadrant
        // Bit 3 (0x08) = bottom-right quadrant

        if (shadowBits & 0x0f) {
            const w1 = this.TILE_WIDTH / 2;   // Half tile width
            const h1 = this.TILE_HEIGHT / 2;  // Half tile height

            // Create ONE container per tile (not per quadrant)
            const container = new PIXI.Container();
            container.x = x * this.TILE_WIDTH;
            container.y = y * this.TILE_HEIGHT;

            // Iterate through the 4 quadrants
            for (let i = 0; i < 4; i++) {
                if (shadowBits & (1 << i)) {
                    // Calculate position for this quadrant
                    // i % 2 gives column (0 or 1), Math.floor(i / 2) gives row (0 or 1)
                    const quadOffsetX = (i % 2) * w1;
                    const quadOffsetY = Math.floor(i / 2) * h1;

                    // Create a solid black texture if not cached
                    if (!this.blackShadowTexture) {
                        const canvas = document.createElement('canvas');
                        canvas.width = 1;
                        canvas.height = 1;
                        const ctx = canvas.getContext('2d');
                        ctx.fillStyle = '#000000';
                        ctx.fillRect(0, 0, 1, 1);
                        this.blackShadowTexture = PIXI.Texture.from(canvas);
                    }

                    // Use a Sprite with solid black texture instead of Graphics
                    const shadowSprite = new PIXI.Sprite(this.blackShadowTexture);
                    shadowSprite.x = quadOffsetX;
                    shadowSprite.y = quadOffsetY;
                    shadowSprite.width = w1;
                    shadowSprite.height = h1;
                    shadowSprite.alpha = 0.48;

                    container.addChild(shadowSprite);
                }
            }

            (targetLayer || this.layers.shadow).addChild(container);
            // Track for clearTileSpritesAt — without this, repainting a
            // shadow stacked a duplicate container on the old one, visibly
            // darkening the quadrants a little more on every paint.
            this.tileSprites[`shadow_${x}_${y}`] = [container];
        }
    }

    // PERFORMANCE: Update only a single shadow tile without re-rendering entire map
    updateShadowTile(x, y, shadowBits) {
        if (!this.layers || !this.layers.shadow) return;

        if (this.usesVirtualViewport()) {
            this.clearTileSpritesAt(x, y, this.layers.shadow);
            if (shadowBits > 0) {
                const holder = this.virtualTileLayer(this.layers.shadow, x, y);
                this.renderShadowTile(shadowBits, x, y, holder);
            }
            this.pruneVirtualChunkLayers();
            return;
        }

        // Remove existing shadow containers for this tile position
        const tileX = x * this.TILE_WIDTH;
        const tileY = y * this.TILE_HEIGHT;

        // Filter out shadow containers at this tile position
        const childrenToRemove = [];
        for (const child of this.layers.shadow.children) {
            if (child.x === tileX && child.y === tileY) {
                childrenToRemove.push(child);
            }
        }

        for (const child of childrenToRemove) {
            this.layers.shadow.removeChild(child);
            child.destroy({ children: true });
        }

        // Render the new shadow if shadowBits is non-zero
        if (shadowBits > 0) {
            this.renderShadowTile(shadowBits, x, y);
        }
    }

    clearMap() {
        // Stop A1 animation ticker
        if (this.animationTicker) {
            this.app.ticker.remove(this.animationTicker);
            this.animationTicker = null;
        }

        if (this.mapMask) {
            this.mapMask.destroy();
            this.mapMask = null;
        }
        if (this.container) {
            globalThis.RRMapNeighbor2D?.dispose(this);
            this.destroyAllVirtualChunkLayers();
            this.container.destroy({ children: true });
            this._previewBackground = null;
            this.container = null;
        }
        this.currentMap = null;
        this.parallaxSprite = null;
        this.layers = {
            parallax: null,
            ground: null,
            lower: null,
            upper: null,
            shadow: null
        };
    }

    // Full cleanup when this TilemapManager is being replaced (e.g., project switch)
    destroy() {
        this._themeObserver?.disconnect();
        this._themeObserver = null;
        this._viewportObserver?.disconnect();
        this._viewportObserver = null;
        this._viewportObserved = null;
        this._viewportSize = null;
        clearTimeout(this._wheelGestureTimer);
        if (this._pendingWheelZoom?.frame != null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this._pendingWheelZoom.frame);
        }
        this._pendingWheelZoom = null;
        this.destroyed = true;
        this.cancelPendingMapLoad();

        // Stop animation tickers
        if (this.animationTicker) {
            this.app.ticker.remove(this.animationTicker);
            this.animationTicker = null;
        }
        if (this.parallaxTicker) {
            this.app.ticker.remove(this.parallaxTicker);
            this.parallaxTicker = null;
        }

        // Destroy texture caches
        for (const key in this.textureCache) {
            if (this.textureCache[key] && this.textureCache[key].destroy) {
                this.textureCache[key].destroy(false);
            }
        }
        for (const key in this.a1AnimationCache) {
            if (this.a1AnimationCache[key] && this.a1AnimationCache[key].destroy) {
                this.a1AnimationCache[key].destroy(false);
            }
        }
        this.textureCache = {};
        this.a1AnimationCache = {};
        this.tilesetTextures = {};

        // Remove and destroy container from stage
        if (this.mapMask) {
            this.mapMask.destroy();
            this.mapMask = null;
        }
        globalThis.RRMapNeighbor2D?.dispose(this);
        if (this.container) {
            this.destroyAllVirtualChunkLayers();
            this.app.stage.removeChild(this.container);
            this.container.destroy({ children: true });
            this._previewBackground = null;
            this.container = null;
        }

        this.currentMap = null;
        this.currentTileset = null;
        this.parallaxSprite = null;
        this.a1TilePositions = [];
        this.tileSprites = {};
        this.layers = {};
    }

    getPersistedMapData(map = this.currentMap) {
        if (!map) return null;
        const data = { ...map };
        delete data.id;
        delete data.name;
        // Elevation and camera live in Map###.r3d.json beside the map. They are
        // attached to the loaded map so the 3D view can read them, and writing
        // them back here would put fields RPG Maker does not know into a file
        // that has to stay ordinary RPG Maker data.
        delete data.reactor3d;
        // Orientations (rrTileFlips) are written only for cells that still hold a tile that can turn.
        if (data.rrTileFlips && typeof RRTileTransforms !== 'undefined') {
            const flips = RRTileTransforms.prune(data.rrTileFlips, data.data || [], data.width, data.height);
            if (flips) data.rrTileFlips = flips; else delete data.rrTileFlips;
        }
        return data;
    }

    /**
     * Read `Map###.r3d.json` onto the map, if it has one.
     *
     * With the map, not with the 3D view. It used to be attached only when
     * that view opened, which held while everything in the file was something
     * only that view could show.
     *
     * Grouping is not: it is painted on the 2D canvas, so the file has to be
     * in hand whenever the map is. Without this an author who grouped some
     * buildings, saved, and reopened the project found the numbers gone — they
     * were on disk, but nothing had read them back, so the palette drew an
     * empty overlay. The silent half was worse than the visible one: painting
     * again over an unread sidecar and saving writes one built from nothing,
     * taking everything else in the file with it.
     */
    loadMapSidecar(mapData) {
        if (!this.fs || !this.path || !this.projectPath || !mapData || !mapData.id) return false;
        const elevation = this.mapElevation();
        const suffix = elevation ? elevation.SUFFIX : '.r3d.json';
        const file = `Map${String(mapData.id).padStart(3, '0')}${suffix}`;
        const filePath = this.path.join(this.projectPath, 'data', file);
        try {
            if (!this.fs.existsSync(filePath)) {
                this.unreadableMapSidecars.delete(filePath);
                return false;
            }
            const sidecar = RRJson.parse(this.fs.readFileSync(filePath));
            if (sidecar && typeof sidecar === 'object' && !Array.isArray(sidecar)) {
                mapData.reactor3d = sidecar;
                this.unreadableMapSidecars.delete(filePath);
                // A map saved before footprints were centred on their events (0.98.8) is read as it
                // was: each sized event moves to its footprint's middle tile, covering the same tiles.
                if (elevation && elevation.convertEventSizes) elevation.convertEventSizes(mapData);
                // A map resized elsewhere (RPG Maker, a hand edit) keeps a
                // sidecar sized for the old map; its heights and terrain are
                // refitted here, once, so every reader indexes the map it has.
                if (elevation && Number.isFinite(Number(sidecar.width)) && Number.isFinite(Number(sidecar.height))
                    && (Number(sidecar.width) !== mapData.width || Number(sidecar.height) !== mapData.height)) {
                    elevation.ensure(mapData);
                }
                return true;
            }
            throw new Error(`${file} must contain a JSON object`);
        } catch (error) {
            // A corrupt sidecar must not stop the map opening: the map is the
            // work, and its 3D notes are recoverable by repainting.
            console.error(`${file} could not be read.`, error);
            this.unreadableMapSidecars.add(filePath);
        }
        return false;
    }

    /** The height field module, absent on a host that never loaded it. */
    mapElevation() {
        return (typeof RRMapElevation !== 'undefined' && RRMapElevation)
            || (typeof window !== 'undefined' && window.RRMapElevation) || null;
    }

    /**
     * Write the map's 3D sidecar, or clear it when nothing is left to say.
     *
     * Separate from the map itself, and failing here must not fail the save:
     * losing a height field is bad, losing the map is worse.
     */
    saveMapSidecar() {
        const elevation = this.mapElevation();
        if (!this.currentMap || !this.fs || !this.path) return false;
        if (this.currentMap.rrWorkshop) return true;
        if (!elevation) return true;
        const filePath = this.path.join(this.projectPath, 'data',
            `Map${String(this.currentMap.id).padStart(3, '0')}${elevation.SUFFIX}`);
        if (this.unreadableMapSidecars.has(filePath)) {
            console.error(`Refusing to overwrite unreadable ${this.path.basename(filePath)}.`);
            this.lastSaveProblemFile = this.path.basename(filePath);
            return false;
        }
        try {
            const edges = typeof RRMapEdges !== 'undefined' ? RRMapEdges : null;
            const previousOpenings = edges && edges.readSavedOpenings ? edges.readSavedOpenings(this.fs, filePath) : [];
            const saved = elevation.save(this.fs, this.path, this.projectPath, this.currentMap, {
                writeFileAtomicSync: this._writeFileAtomic
                    ? (fs, filePath, data, encoding) =>
                        this._writeFileAtomic(fs, filePath, data, encoding)
                    : null
            });
            // A neighboring map with no way back gets one: a border crossed one way is crossed back the other.
            if (saved && edges && edges.linkBack) {
                edges.linkBack(this.fs, this.path, this.projectPath, this.currentMap, this._writeFileAtomic
                    ? (filePath, text) => this._writeFileAtomic(this.fs, filePath, text, 'utf8')
                    : null, previousOpenings);
            }
            return saved;
        } catch (error) {
            console.error('Error saving the map 3D sidecar:', error);
            this.lastSaveProblemFile = this.path.basename(filePath);
            return false;
        }
    }

    /**
     * The sidecar's contribution to "has this map changed".
     *
     * It is deliberately not part of `getPersistedMapData` — that is what goes
     * into `Map###.json`, which has to stay ordinary RPG Maker data. But it is
     * still the author's work, and a change to it is still a change to the map.
     */
    sidecarState() {
        const sidecar = this.currentMap && this.currentMap.reactor3d;
        return sidecar ? JSON.stringify(sidecar) : null;
    }

    captureSavedMapState() {
        const data = this.getPersistedMapData();
        this.savedMapState = data ? JSON.stringify(data) : null;
        this.savedSidecarState = this.sidecarState();
    }

    isMapDirty() {
        // A 2D structure's phantom map: its marks, layers and pictures are the structure's, not the map's tiles.
        if (this.currentMap?.rrWorkshop?.dimension === '2d' && window.reactor?.structure2DWorkshop?.hasUnsavedWork?.()) return true;
        const data = this.getPersistedMapData();
        if (!data || this.savedMapState === null) return false;
        // The 3D sidecar lives beside the map rather than in it, and
        // comparing only what goes into `Map###.json` said a map with a
        // freshly grouped building was unchanged — so closing the project
        // never asked, and the work went with it.
        if (this.sidecarState() !== this.savedSidecarState) return true;
        return JSON.stringify(data) !== this.savedMapState;
    }

    // Save current map data to JSON file
    saveMap() {
        if (!this.fs || !this.path) {
            return false;
        }

        if (!this.currentMap) {
            return false;
        }
        // The Structure workshop's plot is no map file: saving it saves the structure.
        if (this.currentMap.rrWorkshop) {
            const saved = typeof this.onWorkshopSave === 'function' ? this.onWorkshopSave() === true : false;
            if (saved) this.captureSavedMapState();
            return saved;
        }

        // The file a failed save could not write, for the message (saveAll).
        this.lastSaveProblemFile = null;
        try {
            const mapId = this.currentMap.id;
            const mapFile = `Map${String(mapId).padStart(3, '0')}.json`;
            this.lastSaveProblemFile = mapFile;
            const mapPath = this.path.join(this.projectPath, 'data', mapFile);

            const mapDataToSave = this.getPersistedMapData();

            // Write map data to file with formatting
            const json = typeof RRMapJson !== 'undefined'
                ? RRMapJson.stringify(mapDataToSave)
                : JSON.stringify(mapDataToSave, null, 2);
            this._writeFileAtomic(this.fs, mapPath, json, 'utf8');
            this.lastSaveProblemFile = null;
            if (!this.saveMapSidecar()) return false;
            this.captureSavedMapState();
            this.bumpVersionId();

            return true;
        } catch (error) {
            console.error('Error saving map:', error);
            return false;
        }
    }

    // RPG Maker regenerates $dataSystem.versionId on every editor save; the
    // runtime's Scene_Load.reloadMapIfUpdated compares it against save files
    // to force a fresh map setup when data changed. Without this, loading a
    // save made on an older version of an edited map leaves stale
    // Game_Events pointing at missing $dataMap entries (crash at map load).
    bumpVersionId() {
        try {
            const systemPath = this.path.join(this.projectPath, 'data', 'System.json');
            const system = RRJson.parse(this.fs.readFileSync(systemPath));
            system.versionId = Math.floor(Math.random() * 100000000);
            this._writeFileAtomic(this.fs, systemPath, (typeof RRJson !== 'undefined' && RRJson.stringify ? RRJson.stringify(system) : JSON.stringify(system, null, 2)));
        } catch (error) {
            console.error('Error bumping versionId:', error);
        }
    }

    /**
     * Generate a thumbnail image of a map by rendering it with Pixi and extracting the image
     * @param {number} mapId - The map ID to render
     * @param {number} maxWidth - Maximum width of thumbnail
     * @param {number} maxHeight - Maximum height of thumbnail
     * @returns {Promise<HTMLCanvasElement>} Canvas containing the thumbnail
     */
    /**
     * Render a map directly to a canvas element (for preview purposes)
     * This renders the full map without affecting the main Pixi renderer
     * @param {number} mapId - The map ID to render
     * @param {HTMLCanvasElement} targetCanvas - Canvas to render to
     * @param {Object} options - Rendering options
     * @returns {Promise<boolean>} Success status
     */
    async renderMapToCanvas(mapId, targetCanvas, options = {}) {
        if (!this.fs || !this.path) {
            return false;
        }

        try {
            const includeParallax = options.includeParallax !== false;
            const includeShadows = options.includeShadows !== false;
            const includeEvents = options.includeEvents !== false;
            // The map's image layers (rrImageLayers) are drawn only when asked for: "Save map as image" asks,
            // the small previews do not. The Image Layers tool knows the game's rules for them.
            const imageTool = options.includeImageLayers === true && typeof window !== 'undefined' ? window.reactor?.mapImageLayersManager : null;

            // Load map data
            const mapFile = `Map${String(mapId).padStart(3, '0')}.json`;
            const mapPath = this.path.join(this.projectPath, 'data', mapFile);

            if (!this.fs.existsSync(mapPath)) {
                return false;
            }

            const mapData = RRJson.parse(this.fs.readFileSync(mapPath));
            const { width, height, data, tilesetId } = mapData;

            // Load tileset
            let tileset = this.databaseManager.getTileset(tilesetId);
            if (!tileset) {
                tileset = this.databaseManager.getTilesets()[0];
                if (!tileset) {
                    return false;
                }
            }

            // Set canvas size to map size. `maxSide` draws a map too large for one canvas smaller (a 1000 x 1000 map
            // is 48000 pixels a side at 48 a tile, past what a canvas holds, and drew nothing): the scale it drew at
            // is left on the canvas (`rrScale`) for whoever reads tiles off it.
            const tileSize = this.TILE_SIZE;
            const fullW = width * tileSize, fullH = height * tileSize;
            const scale = Math.min(1, Number(options.scale) || 1, options.maxSide ? Number(options.maxSide) / Math.max(fullW, fullH) : 1);
            targetCanvas.width = Math.max(1, Math.round(fullW * scale));
            targetCanvas.height = Math.max(1, Math.round(fullH * scale));
            targetCanvas.rrScale = scale;

            const ctx = targetCanvas.getContext('2d');
            if (scale < 1) { ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.imageSmoothingEnabled = true; }

            // Fill with black background
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

            // Render parallax background if present
            if (includeParallax && mapData.parallaxShow && mapData.parallaxName && mapData.parallaxName !== '') {
                await this.renderParallaxToCanvas(ctx, mapData, width, height, tileSize);
            }
            if (imageTool?.drawToCanvas) await imageTool.drawToCanvas(ctx, mapData, 'back');

            // Load tileset images
            const tilesetImages = await this.loadTilesetImagesForPreview(tileset);

            // Render layers 0-3. Layer 4 is shadow bits; layer 5 is regions.
            const layerSize = width * height;

            // Two passes per MZ's ☆ ("higher") flag: non-☆ tiles paint in
            // z-slot order first, ☆ tiles paint above them all — same
            // routing as the live tilemap (rmmz _addSpotTile).
            const tsFlags = tileset && tileset.flags;
            const isHigher = (tileId) => !!(tsFlags && (tsFlags[tileId] & 0x10));
            const flips = mapData && mapData.rrTileFlips && typeof mapData.rrTileFlips === 'object' ? mapData.rrTileFlips : null;
            const drawTileLayer = (layerIndex, higherPass) => {
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const index = layerIndex * layerSize + y * width + x;
                        const tileId = data[index];

                        if (tileId > 0 && isHigher(tileId) === higherPass) {
                            const flip = flips ? (Number(flips[`${x},${y},${layerIndex}`]) || 0) & 7 : 0;
                            this.drawTileToCanvas(ctx, tileId, x, y, tilesetImages, tileSize, flip);
                        }
                    }
                }
            };

            drawTileLayer(0, false);

            if (includeShadows) {
                const shadowOffset = 4 * layerSize;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const shadowBits = data[shadowOffset + y * width + x] || 0;
                        if (shadowBits > 0) {
                            this.drawShadowToCanvas(ctx, shadowBits, x, y, tileSize);
                        }
                    }
                }
            }

            // Sub-grid tiles stand over the lower tiles, or over the ☆ tiles.
            const decals = mapData.rrTileDecals && this.subgridTilesOn() ? RRSubgridTiles.read(mapData) : [];
            const drawDecals = upper => {
                for (const d of decals) {
                    if (d.layer === upper) this.drawTileToCanvas(ctx, d.tileId, d.x / tileSize, d.y / tileSize, tilesetImages, tileSize, d.flip);
                }
            };

            for (let layerIndex = 1; layerIndex < 4; layerIndex++) {
                drawTileLayer(layerIndex, false);
            }
            drawDecals(0);
            // Over the lower tiles and under the ☆ tiles, where the flat view has them.
            if (imageTool?.drawToCanvas) {
                await imageTool.drawToCanvas(ctx, mapData, 'ground');
                await imageTool.drawToCanvas(ctx, mapData, 'same');
            }
            for (let layerIndex = 0; layerIndex < 4; layerIndex++) {
                drawTileLayer(layerIndex, true);
            }
            drawDecals(1);
            if (imageTool?.drawToCanvas) await imageTool.drawToCanvas(ctx, mapData, 'over');

            // Render events on top of tiles
            if (includeEvents && mapData.events && mapData.events.length > 0) {
                let eventsRendered = 0;
                mapData.events.forEach((event, index) => {
                    if (!event || index === 0) return; // Skip null and index 0

                    const eventX = event.x * tileSize;
                    const eventY = event.y * tileSize;

                    // Draw event background box (black with white border)
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
                    ctx.fillRect(eventX, eventY, tileSize, tileSize);

                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(eventX, eventY, tileSize, tileSize);

                    // Draw event name
                    ctx.fillStyle = '#ffffff';
                    ctx.strokeStyle = '#000000';
                    ctx.lineWidth = 2;
                    ctx.font = '10px sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'bottom';

                    const eventName = event.name || 'Event';
                    const textX = eventX + tileSize / 2;
                    const textY = eventY + tileSize - 4;

                    ctx.strokeText(eventName, textX, textY);
                    ctx.fillText(eventName, textX, textY);

                    eventsRendered++;
                });
            }

            return true;
        } catch (error) {
            return false;
        }
    }

    drawShadowToCanvas(ctx, shadowBits, x, y, tileSize) {
        const w1 = tileSize / 2;
        const h1 = tileSize / 2;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';

        for (let i = 0; i < 4; i++) {
            if (shadowBits & (1 << i)) {
                const dx = x * tileSize + (i % 2) * w1;
                const dy = y * tileSize + Math.floor(i / 2) * h1;
                ctx.fillRect(dx, dy, w1, h1);
            }
        }
    }

    /**
     * Load tileset images for canvas preview (returns Image objects, not Pixi textures)
     */
    async loadTilesetImagesForPreview(tileset) {
        const imgPath = this.path.join(this.projectPath, 'img', 'tilesets');
        const images = [];

        for (let i = 0; i < tileset.tilesetNames.length; i++) {
            const name = tileset.tilesetNames[i];
            if (!name) {
                images[i] = null;
                continue;
            }

            const filePath = this.path.join(imgPath, name + '.png');
            if (!this.fs.existsSync(filePath)) {
                images[i] = null;
                continue;
            }

            // Load as Image for canvas rendering
            const img = new Image();
            img.src = this.assetUrl(filePath);
            await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = (err) => {
                    reject(err);
                };
            });

            images[i] = img;
        }

        return images;
    }

    /**
     * Render parallax background to canvas (for preview)
     */
    async renderParallaxToCanvas(ctx, mapData, mapWidth, mapHeight, tileSize) {
        const { parallaxName, parallaxLoopX, parallaxLoopY } = mapData;

        const parallaxRoot = this.path.join(this.projectPath, 'img', 'parallaxes');
        const parallaxUrl = RRAssetFiles.imageUrlFor(parallaxRoot, parallaxName);

        if (!parallaxUrl) {
            return; // Skip if image doesn't exist
        }

        // Load parallax image
        const img = new Image();
        img.src = parallaxUrl;

        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
        });

        const canvasWidth = mapWidth * tileSize;
        const canvasHeight = mapHeight * tileSize;

        // MZ semantics: the parallax always repeats to fill the map — the
        // loop flags only control scrolling, and the "!" prefix only
        // scroll-locking; neither affects whether the image tiles.
        const pattern = ctx.createPattern(img, 'repeat');
        if (pattern) {
            ctx.fillStyle = pattern;
            ctx.fillRect(0, 0, canvasWidth, canvasHeight);
        }
    }

    /**
     * Draw a single tile to canvas context (for preview rendering)
     * Handles both normal tiles and autotiles
     */
    drawTileToCanvas(ctx, tileId, x, y, tilesetImages, tileSize, flip = 0) {
        if (tileId === 0) return;

        const w = tileSize;
        const h = tileSize;

        // Check if this is an autotile that needs special rendering
        if (this.isAutotile(tileId)) {
            this.drawAutotileToCanvas(ctx, tileId, x, y, tilesetImages, tileSize, flip);
            return;
        }

        // Normal tile rendering (A5, B-E)
        let setNumber = 0;
        let sx, sy;

        if (this.isTileA5(tileId)) {
            // A5 tiles - normal tiles, not autotiles
            setNumber = 4;
            const localTileId = tileId - this.TILE_ID_A5;
            const tilesPerRow = 8;
            sx = (localTileId % tilesPerRow) * w;
            sy = Math.floor(localTileId / tilesPerRow) * h;
        } else if (tileId < 1536) {
            // B-E tiles - normal tiles
            if (tileId >= 1536) return; // Invalid

            setNumber = 5 + Math.floor(tileId / 256);
            const localTileId = tileId % 256;

            // EXACT formula from renderNormalTile
            sx = ((Math.floor(localTileId / 128) % 2) * 8 + (localTileId % 8)) * w;
            sy = (Math.floor((localTileId % 256) / 8) % 16) * h;
        } else {
            return; // Invalid tile ID
        }

        const img = tilesetImages[setNumber];
        // (An image still loading, or none; a decoded bitmap has no `complete`.)
        if (!img || img.complete === false || img.naturalWidth === 0 || img.width === 0) {
            return; // No image or image not loaded
        }

        try {
            if (flip && typeof RRTileTransforms !== 'undefined') {
                const { mirror, quarters } = RRTileTransforms.asMirrorAndTurns(flip);
                ctx.save();
                ctx.translate(x * w + w / 2, y * h + h / 2);
                ctx.rotate(quarters * Math.PI / 2);
                if (mirror) ctx.scale(-1, 1);
                ctx.drawImage(img, sx, sy, w, h, -w / 2, -h / 2, w, h);
                ctx.restore();
            } else {
                ctx.drawImage(img, sx, sy, w, h, x * w, y * h, w, h);
            }
        } catch (e) {
            // Failed to draw tile
        }
    }

    /**
     * Draw an autotile (A1-A4) to canvas using the same logic as renderAutotile
     */
    drawAutotileToCanvas(ctx, tileId, x, y, tilesetImages, tileSize, flip = 0) {
        const kind = this.getAutotileKind(tileId);
        const shape = this.getAutotileShape(tileId);
        const tx = kind % 8;
        const ty = Math.floor(kind / 8);
        let setNumber = 0;
        let bx = 0;
        let by = 0;
        let autotileTable = this.FLOOR_AUTOTILE_TABLE;

        // Determine tileset image and position based on tile type
        // Using EXACT same logic as RPG Maker MZ corescript (static frame 0 for preview)
        if (this.isTileA1(tileId)) {
            setNumber = 0;
            // Use first animation frame for static preview
            if (kind === 0) {
                bx = 0; // waterSurfaceIndex=0, *2
                by = 0;
            } else if (kind === 1) {
                bx = 0;
                by = 3;
            } else if (kind === 2) {
                bx = 6;
                by = 0;
            } else if (kind === 3) {
                bx = 6;
                by = 3;
            } else {
                bx = Math.floor(tx / 4) * 8;
                by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
                if (kind % 2 === 0) {
                    bx += 0; // waterSurfaceIndex=0, *2
                } else {
                    bx += 6;
                    // Every odd A1 kind uses the waterfall table — the runtime
                    // and both sibling render paths do this unconditionally.
                    // Gating on tx skipped kinds 9 and 11, which then sampled
                    // the floor table's rects and drew the wrong art.
                    autotileTable = this.WATERFALL_AUTOTILE_TABLE;
                }
            }
        } else if (this.isTileA2(tileId)) {
            setNumber = 1;
            bx = tx * 2;
            by = (ty - 2) * 3;
            autotileTable = this.FLOOR_AUTOTILE_TABLE;
        } else if (this.isTileA3(tileId)) {
            setNumber = 2;
            bx = tx * 2;
            by = (ty - 6) * 2;
            autotileTable = this.WALL_AUTOTILE_TABLE;
        } else if (this.isTileA4(tileId)) {
            setNumber = 3;
            bx = tx * 2;
            const rowInA4 = ty - 10;
            const pairIndex = Math.floor(rowInA4 / 2);
            const isWall = rowInA4 % 2 === 1;
            by = pairIndex * 5 + (isWall ? 3 : 0);
            autotileTable = isWall ? this.WALL_AUTOTILE_TABLE : this.FLOOR_AUTOTILE_TABLE;
        } else {
            return; // Unknown autotile
        }

        const img = tilesetImages[setNumber];
        if (!img || img.complete === false || img.naturalWidth === 0 || img.width === 0) {
            return;
        }

        const table = autotileTable[shape];
        if (!table) {
            return;
        }

        const w1 = tileSize / 2;
        const h1 = tileSize / 2;

        // Render all 4 sub-tiles (24x24 each) - EXACT same logic as renderAutotile
        const turned = !!(flip && typeof RRTileTransforms !== 'undefined');
        if (turned) {
            const { mirror, quarters } = RRTileTransforms.asMirrorAndTurns(flip);
            ctx.save();
            ctx.translate(x * tileSize + tileSize / 2, y * tileSize + tileSize / 2);
            ctx.rotate(quarters * Math.PI / 2);
            if (mirror) ctx.scale(-1, 1);
            ctx.translate(-(x * tileSize + tileSize / 2), -(y * tileSize + tileSize / 2));
        }
        for (let i = 0; i < 4; i++) {
            const qsx = table[i][0];
            const qsy = table[i][1];
            const sx1 = (bx * 2 + qsx) * w1;
            const sy1 = (by * 2 + qsy) * h1;
            const dx1 = x * tileSize + (i % 2) * w1;
            const dy1 = y * tileSize + Math.floor(i / 2) * h1;

            try {
                ctx.drawImage(img, sx1, sy1, w1, h1, dx1, dy1, w1, h1);
            } catch (e) {
                // Failed to draw autotile sub-tile
            }
        }
        if (turned) ctx.restore();
    }
}
