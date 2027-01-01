//=============================================================================
// reactor_3d.js — RPG Reactor HD-2D renderer
//=============================================================================
/*
 * A 3D view of an ordinary RPG Maker map.
 *
 * Design constraints this file exists to honour:
 *
 * 1. The grid stays authoritative. `Game_Map`, `Game_Character`, passability,
 *    region logic and the event interpreter keep operating on the same
 *    `width * height * 6` planes. A 3D event model is the exception: its
 *    authored size occupies every tile the mesh covers, so collision matches
 *    what is on screen.
 *
 * 2. The map file is never rewritten. Elevation and geometry live in a sidecar
 *    (`Map###.r3d.json`), so a 2D project never gains a file, and a 3D map's
 *    `Map###.json` remains valid RPG Maker data describing its 2D footprint.
 *
 * 3. Three.js loads on demand. It is ~2 MB; a project with no 3D maps must
 *    never download or parse it, so there is no entry in `scriptUrls`.
 *
 * 4. Three draws on PIXI's own WebGL context (`_initializeShared`): each map
 *    pass renders into a `WebGLRenderTarget` that PIXI samples as a texture,
 *    so there is no per-frame copy and PIXI keeps drawing windows, pictures,
 *    weather and every plugin-authored sprite over the world exactly as it
 *    does in 2D. If that handover fails, `_initializeCanvas` falls back to a
 *    separate 3D canvas at z-index 0 under the game canvas. Screen effects keep
 *    their WebGL1 overlay; attached effects share the view GPU when supported.
 *
 * 5. This file is the core of the 3D runtime, not all of it. A concern that
 *    outgrows it lives in one reactor_3d_<concern>.js named in
 *    `Reactor3D.EXTENSIONS` (lighting and shadows, models, model effects, the world
 *    builder, speech, foliage), loaded right
 *    after this file everywhere: scriptUrls in the game, the extension list in
 *    the editor, and the tail of this file in Node.
 */

//-----------------------------------------------------------------------------
// Reactor3D
//
// Namespace and lifecycle. Everything is static; there is at most one viewport.

function Reactor3D() {
    throw new Error("This is a static class");
}

Reactor3D.LIB_URL = "js/libs/three.js";
/** The three.js release js/libs/three.js holds; a THREE of another release is a plugin's own (PluginManager.ownThree). */
Reactor3D.THREE_REVISION = "188";
/**
 * The one route for whatever changes a model's material after it is made: its colour, opacity, see-through and
 * depth flags, its picture, the uniform holders in its `userData` (rrBlend, rrDissolve, rrCutBody, rrFightStump,
 * rrShine, rrLook, rrEmissive), or the material a model's mesh draws with. Each writer calls this in the block of
 * its write; `material.userData.rrStamp` then differs from what a reader last saw (Reactor3D.StillParts' groups
 * by colour, which draw a copy of the material and must let go of it the update it changes). It changes nothing
 * else. `editor/tests/material-stamp.test.cjs` fails on a writer in `runtime/` that does not call it.
 */
Reactor3D.touchMaterial = function(material) {
    if (!material) return material;
    if (Array.isArray(material)) { for (const each of material) Reactor3D.touchMaterial(each); return material; }
    const data = material.userData || (material.userData = {});
    data.rrStamp = (data.rrStamp || 0) + 1;
    // The WebGPU shaders read copies of its values (WebGPU.Materials.syncTouched).
    if (Reactor3D.WebGPU && Reactor3D.isWebGPU && Reactor3D.isWebGPU()) Reactor3D.WebGPU.Materials._touched.add(material);
    return material;
};
/** The editor supplies same-origin URLs for its externally loaded runtime. */
Reactor3D.workerUrl = function(name) {
    return this.resolveWorkerUrl ? this.resolveWorkerUrl(name)
        : new URL(name, new URL(this.LIB_URL, document.baseURI)).href;
};
Reactor3D.SIDECAR_SUFFIX = ".r3d.json";

/**
 * Files that extend this namespace, in load order. The game boots them from
 * scriptUrls straight after this file; the editor loads them by this list
 * once this file is in; in Node the tail of this file requires them, so one
 * require of reactor_3d.js returns the whole API. Each sets its namespace
 * (Reactor3D.World, ...) when it has loaded.
 */
Reactor3D.EXTENSIONS = [
    { file: "reactor_3d_lighting.js", namespace: "Lighting" },
    { file: "reactor_3d_models.js", namespace: "Models" },
    { file: "reactor_3d_effects.js", namespace: "Effects" },
    { file: "reactor_3d_world.js", namespace: "World" },
    { file: "reactor_3d_speech.js", namespace: "Speech" },
    { file: "reactor_3d_foliage.js", namespace: "Foliage" },
    { file: "reactor_3d_doors.js", namespace: "Doors" },
    { file: "reactor_3d_surround.js", namespace: "Surround" },
    { file: "reactor_3d_vehicles.js", namespace: "Vehicles" },
    { file: "reactor_3d_rider.js", namespace: "Rider" },
    { file: "reactor_3d_particles.js", namespace: "Particles" },
    { file: "reactor_3d_webgpu.js", namespace: "WebGPU" }
];

/**
 * True once every extension has attached. The editor loads the files one
 * script at a time with a frame between them, and its frame loop must not
 * take the core alone for the whole runtime.
 */
Reactor3D.extensionsLoaded = function() {
    return this.EXTENSIONS.every(extension => !!this[extension.namespace]);
};

// Radians per frame an event model may visibly turn; 90 degrees takes about a
// quarter second. Facing itself changes instantly — this only paces the mesh.
Reactor3D.MODEL_TURN_SPEED = 0.1;

// How long a footprint keeps covering the turn's sweep arc after a facing
// change: a half-turn at MODEL_TURN_SPEED plus a couple of frames of margin.
Reactor3D.MODEL_TURN_SWEEP_FRAMES = Math.ceil(Math.PI / Reactor3D.MODEL_TURN_SPEED) + 4;

Reactor3D._loadPromise = null;
Reactor3D._viewport = null;
Reactor3D._unsupportedReason = null;
Reactor3D._supported = null;

/**
 * True once three.js is present. Callers that must not await use this to decide
 * whether a 3D map can be shown this frame.
 */
Reactor3D.isLoaded = function() {
    // (three.js is there before its WebGPU renderer has started. A view made in between took WebGL, and the world's
    // WebGPU materials then stopped the game: a New Game pressed as soon as the title showed.)
    return typeof THREE !== "undefined" && !(this.WebGPU && this.WebGPU._starting);
};

/**
 * Load three.js once, resolving immediately on later calls.
 *
 * Rejection is deliberately swallowed into a resolved `false`: a project whose
 * three.js is missing should fall back to the 2D tilemap with a console error,
 * not fail to boot.
 */
Reactor3D.ensureLoaded = function() {
    if (this.isLoaded() && (!this.isWebGPU || !this.isWebGPU() || (this.WebGPU && this.WebGPU._preinit))) {
        return Promise.resolve(true);
    }
    if (this._loadPromise) return this._loadPromise;
    if (this.WebGPU && typeof this.WebGPU.ensureLoaded === "function") {
        this._loadPromise = this.WebGPU.ensureLoaded();
        return this._loadPromise;
    }

    this._loadPromise = new Promise(resolve => {
        const script = document.createElement("script");
        script.type = "text/javascript";
        script.src = this.LIB_URL;
        script.async = false;
        // How the global THREE knows this copy is the engine's, beside a plugin's own (PluginManager.ownThree).
        script._rrThree = true;
        script.onload = () => resolve(this.isLoaded());
        script.onerror = () => {
            console.error(
                `Reactor3D: could not load ${this.LIB_URL}. ` +
                "3D maps will fall back to the 2D tilemap."
            );
            this._unsupportedReason = "three.js failed to load";
            resolve(false);
        };
        document.body.appendChild(script);
    });
    return this._loadPromise;
};

/**
 * Whether this machine can present a 3D map at all.
 *
 * Checked before the library is fetched so a WebGL-less host does not pay 2 MB
 * to discover it cannot draw.
 */
Reactor3D.isSupported = function() {
    if (this._unsupportedReason) return false;
    // Answered once and remembered.
    //
    // This takes a real WebGL context to find out, and the answer cannot
    // change during a session — but `shouldRender3D` calls it, and that is
    // called by every character sprite on every frame. So a 3D map with a
    // hundred events took a hundred contexts per frame and never gave one
    // back: the browser began evicting live ones ("Too many active WebGL
    // contexts"), which took out PIXI's renderer and three's alike, and the
    // game went white on a shader that could no longer compile.
    if (this._supported !== null && this._supported !== undefined) return this._supported;
    if (typeof navigator !== "undefined" && navigator.gpu) {
        this._supported = true;
        return true;
    }
    try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
        if (!gl) {
            this._unsupportedReason = "no WebGL context";
            this._supported = false;
            return false;
        }
        // Hand the probe context straight back rather than waiting for the
        // canvas to be collected — a browser's context budget is small, and
        // this one has served its purpose the moment it exists.
        const lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
        this._supported = true;
        return true;
    } catch (e) {
        this._unsupportedReason = String(e && e.message ? e.message : e);
        this._supported = false;
        return false;
    }
};

Reactor3D.unsupportedReason = function() {
    return this._unsupportedReason;
};

Reactor3D.viewport = function() {
    return this._viewport;
};

/**
 * Create the viewport if needed; null when 3D is unavailable.
 *
 * A viewport that fails part-way gives its context back itself (the two
 * initializers do, where they can throw): nothing reaches this function of a
 * viewport whose constructor threw. A throw after the context was taken
 * used to leave it alive and unreferenced — and the caller retried
 * every frame, so the browser filled with contexts until it started evicting
 * live ones ("Too many active WebGL contexts") and the game went white.
 */
/** The unpack flags PIXI sets, cleared before three takes the context. */
Reactor3D.clearUnpackState = function(gl) {
    if (!gl || typeof gl.pixelStorei !== "function") return;
    try {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    } catch (e) { /* a lost context has nothing to clear */ }
};

Reactor3D.acquireViewport = function() {
    if (!this.isLoaded()) return null;
    if (this._viewport) return this._viewport;
    // One attempt. If building it fails there is no reason to believe the next
    // frame will do better, and believing otherwise is what made a single
    // failure into a flood.
    if (this._viewportFailed) return null;
    let built = null;
    try {
        built = new Reactor3D.Viewport();
    } catch (error) {
        this._viewportFailed = true;
        console.error("Reactor3D: could not create the 3D viewport; "
            + "the map will be drawn in 2D.", error);
        return null;
    }
    this._viewport = built;
    return this._viewport;
};

//-----------------------------------------------------------------------------
// Map mode
//
// Which renderer a map wants. Read from the sidecar when present, and settable
// by a `<3d>` map note so a map can opt in without a sidecar existing yet.

Reactor3D.MODE_2D = "2d";
Reactor3D.MODE_3D = "3d";

/**
 * Render mode for a loaded map.
 *
 * `$dataMap.meta` is populated by DataManager's notetag pass, so `<3d>` works
 * as an escape hatch that survives a round trip through RPG Maker itself. The
 * sidecar wins when both are present, because that is the authored source.
 */
Reactor3D.mapMode = function(mapData) {
    if (!mapData) return this.MODE_2D;
    // Asked three times per character sprite per frame (position, scale,
    // visibility), each a regex over the map note. Remembered per map
    // object against the three inputs that decide it, so an edited note
    // or sidecar in the editor is still honoured on the next call.
    const note = mapData.note || "";
    const meta = !!(mapData.meta && mapData.meta["3d"]);
    const sidecar = mapData.reactor3d;
    const sidecarMode = sidecar && typeof sidecar.mode === "string" ? sidecar.mode : null;
    const memo = this._mapModeMemo || (this._mapModeMemo = new WeakMap());
    const known = memo.get(mapData);
    if (known && known.note === note && known.meta === meta && known.sidecarMode === sidecarMode) return known.mode;
    // The note is the switch: without <3d> a map is flat however much its
    // sidecar carries (elevation, event models, previews all still load).
    // With it, the sidecar may still say 2d.
    let mode = this.MODE_2D;
    const noted = meta || /<3d>/i.test(note);
    if (noted && !(sidecarMode !== null && sidecarMode !== this.MODE_3D)) mode = this.MODE_3D;
    memo.set(mapData, { note, meta, sidecarMode, mode });
    return mode;
};

Reactor3D.isMap3D = function(mapData) {
    return this.mapMode(mapData) === this.MODE_3D;
};

//-----------------------------------------------------------------------------
// Elevation
//
// A flat `width * height` array of tile heights, in whole tiles. Absent data
// reads as 0, which renders a 3D map as a flat plane rather than failing —
// the state an existing 2D map is in before anyone paints elevation.

Reactor3D.DEFAULT_ELEVATION = 0;


Reactor3D.elevationAt = function(mapData, x, y) {
    if (!mapData) return this.DEFAULT_ELEVATION;
    const sidecar = mapData.reactor3d;
    const heights = sidecar && sidecar.elevation;
    if (!Array.isArray(heights)) return this.DEFAULT_ELEVATION;
    const width = mapData.width;
    const height = mapData.height;
    if (x < 0 || y < 0 || x >= width || y >= height) return this.DEFAULT_ELEVATION;
    const value = heights[y * width + x];
    return Number.isFinite(value) ? value : this.DEFAULT_ELEVATION;
};

/**
 * The 3D object a cell's tile has been painted into, or 0 for none.
 *
 * A tileset can say what a *tile* is, and that is all it can say: an autotile
 * id is a corner arrangement shared by forty-eight shapes, so every shop built
 * from one wall kind is the same tile as every other. Which cells make up one
 * building is a fact about a placement, and it can only be said on the map.
 *
 * Stored per layer, because a tree on B standing over a wall on A is not part
 * of the building. Layers with nothing painted are absent rather than stored
 * as planes of zeroes.
 */
Reactor3D.objectIdAt = function(mapData, x, y, layer) {
    const painted = mapData && mapData.reactor3d && mapData.reactor3d.objects;
    if (!painted) return 0;
    const plane = painted[layer] || painted[String(layer)];
    if (!Array.isArray(plane)) return 0;
    if (x < 0 || y < 0 || x >= mapData.width || y >= mapData.height) return 0;
    const value = plane[y * mapData.width + x];
    return Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * Whether a painted cell is the object's footing rather than its height.
 *
 * Standing a drawing up turns its map rows into courses, so a building painted
 * across seven rows becomes seven tiles tall. Some of those rows are usually
 * the ground it stands on — the skirt of an archway, the pavement in front of
 * a shop — and marking them says so. Without it the whole thing is height, and
 * the object plants itself on its southernmost row instead of in the middle of
 * its own footprint.
 */
Reactor3D.objectGroundAt = function(mapData, x, y, layer) {
    const ground = mapData && mapData.reactor3d && mapData.reactor3d.objectGround;
    if (!ground) return false;
    const plane = ground[layer] || ground[String(layer)];
    if (!Array.isArray(plane)) return false;
    if (x < 0 || y < 0 || x >= mapData.width || y >= mapData.height) return false;
    return !!plane[y * mapData.width + x];
};

/** Per-cell wall height override (1..512 tiles), or 0 for tileset/map default. */
Reactor3D.wallHeightAt = function(mapData, x, y) {
    const plane = mapData && mapData.reactor3d && mapData.reactor3d.wallHeights;
    if (!Array.isArray(plane)) return 0;
    if (x < 0 || y < 0 || x >= mapData.width || y >= mapData.height) return 0;
    const h = Number(plane[y * mapData.width + x]);
    return Number.isFinite(h) && h >= 1 && h <= 512 ? Math.round(h) : 0;
};

/** Whether this map has any painted 3D objects at all. */
Reactor3D.hasPaintedObjects = function(mapData) {
    const painted = mapData && mapData.reactor3d && mapData.reactor3d.objects;
    if (!painted) return false;
    return Object.keys(painted).some(key => {
        const plane = painted[key];
        return Array.isArray(plane) && plane.some(value => value > 0);
    });
};

/**
 * A starting elevation derived from the map's own passability.
 *
 * An existing 2D map carries no height data, and asking an author to paint a
 * whole city by hand before seeing anything in 3D is a poor first experience.
 * Impassable cells are overwhelmingly walls, buildings and cliffs, so raising
 * them recovers a recognisable massing from a map that was never authored for
 * 3D — the starting point an author then edits, not a final answer.
 *
 * Passability is read the way `Game_Map.checkPassage` reads it: the planes are
 * walked top-down and the first tile with a decisive flag wins, with [*] tiles
 * skipped because they say nothing about passage.
 */
Reactor3D.deriveElevation = function(mapData, flags, options) {
    const opts = options || {};
    const wallHeight = opts.wallHeight === undefined ? 2 : opts.wallHeight;
    if (!mapData || !Array.isArray(mapData.data) || !flags) return null;

    const plane = mapData.width * mapData.height;
    const elevation = new Array(plane).fill(0);
    for (let i = 0; i < plane; i++) {
        let blocked = false;
        for (let z = 3; z >= 0; z--) {
            const tileId = mapData.data[z * plane + i] || 0;
            if (!tileId) continue;
            const flag = flags[tileId] || 0;
            if ((flag & 0x10) !== 0) continue;   // [*] no effect on passage
            blocked = (flag & 0x0f) === 0x0f;
            break;
        }
        if (blocked) elevation[i] = wallHeight;
    }
    return elevation;
};

/**
 * Build a fresh sidecar for a map that has none.
 *
 * Kept here rather than in the editor so the runtime and the editor cannot
 * disagree about the shape of the file.
 */
Reactor3D.createSidecar = function(width, height) {
    return {
        version: 1,
        mode: Reactor3D.MODE_3D,
        elevation: new Array(width * height).fill(Reactor3D.DEFAULT_ELEVATION),
        camera: {
            // A shallow orthographic-feeling view: high field-of-view angles
            // read as a first-person tilt rather than the diorama look HD-2D
            // depends on.
            pitch: 55,
            yaw: 0,
            distance: 12,
            fov: 30
        }
    };
};

//-----------------------------------------------------------------------------
// Reactor3D.Viewport
//
// Owns the canvas, renderer and camera. One per game; the scene inside it is
// swapped per map.

Reactor3D.Viewport = function() {
    this.initialize(...arguments);
};

/**
 * Two ways to get the 3D picture into the game.
 *
 * Shared context (the default): three renders with PIXI's own WebGL context
 * into render targets, and PIXI samples those textures directly. Nothing is
 * copied and nothing is uploaded; a frame costs the draws and no more.
 *
 * Canvas copy (the fallback, and the old way): three owns a second canvas,
 * and every pass is copied through a 2D canvas and uploaded to PIXI as a
 * full-screen texture, up to three times a frame. It stays for PIXI builds
 * without a WebGL2 context, and as a kill switch: `?r3dcopy` on the URL or
 * `Reactor3D.useSharedContext = false` before the first map.
 */
Reactor3D.Viewport.prototype.initialize = function() {
    this._scene = null;
    this._camera = null;
    this._shared = false;
    this._webgpu = false;
    this._generation = 0;
    if (Reactor3D.isWebGPU && Reactor3D.isWebGPU() && typeof this._initializeWebGPU === "function") {
        try {
            this._initializeWebGPU();
            return;
        } catch (error) {
            console.warn("Reactor3D: WebGPU viewport initialization failed, falling back to WebGL2:", error);
            this._webgpu = false;
            Reactor3D._activeBackend = "webgl";
        }
    }
    if (Reactor3D.sharedContextAvailable()) {
        try {
            this._initializeShared();
        } catch (error) {
            console.warn("Reactor3D: shared-context viewport unavailable, drawing through a canvas copy instead:", error);
            this._teardownShared();
        }
    }
    if (!this._shared) this._initializeCanvas();
};

Reactor3D.useSharedContext = true;
/**
 * MSAA samples for the shared-context targets at full scale; fewer as the
 * scale drops. Zero by default: multisampling is a smoothing filter on
 * every model edge, and enlarged into the frame afterwards it reads as
 * blur - the owner wants the hard edge. A project that prefers smoothed
 * edges sets 2 or 4 (a script call or plugin).
 */
Reactor3D.renderTargetSamples = 0;
/**
 * Resolution of the 3D passes relative to the screen, 1 = native.
 *
 * 0.75 by default, enlarged by `Reactor3D.SharpUpscale` ("cas" at 0.5, a
 * gentle sharpen; "crisp" at full sharpness read too sharp on a second
 * screen): the owner judged it without significant loss for the saving
 * (UHD 630, frozen start map at 1080p: 11.2 ms native, 9.4 at 0.75). The
 * saving is the pixels not drawn; the filter only decides how they are
 * enlarged. A candidate for a player-facing quality setting (see
 * docs/PERFORMANCE.md, "Quality settings"); a script or plugin sets it at
 * any time, 1 for native.
 *
 * The adaptive controller — drop the scale when frames run long, climb back
 * after calm — stays OFF: a scale that moves reads as the picture changing
 * under the player. A project that wants it opts in with
 * `Reactor3D.adaptiveResolution = true`.
 */
Reactor3D.renderScale = 0.75;
/**
 * The most backing pixels a 3D pass draws per game pixel, whatever the
 * canvas draws at. One: the world is rendered at game size on every screen
 * and enlarged into the frame pixel for pixel, so a 1280x720 game on a
 * 1440p screen is a clean 2x2 block per world pixel — the owner's judgement
 * over a native-resolution pass, which softens the same models through
 * texture filtering and antialiasing, and a fraction of its cost. The
 * canvas itself still draws at the screen's resolution, so windows, text
 * and pictures enlarge smoothly as they always have. 0 lets the passes
 * follow the canvas (native); a script or plugin sets either at any time.
 */
Reactor3D.maxPassPixelRatio = 1;
Reactor3D.adaptiveResolution = false;
Reactor3D.minRenderScale = 0.5;

/**
 * Keeping the frame rate on a machine that cannot draw the whole picture.
 *
 * Level 0 is the picture as it has always been drawn, and a machine that
 * holds its frame rate there never leaves it. One that does not is stepped
 * down, a level at a time, until it does: along GPU when the graphics card
 * is what the frame waits for (the size the world is drawn at, then model
 * detail, then shadows), along CPU when the main thread is (the depth-first
 * draw and far foliage, then shadows). Available refreshes are never skipped;
 * a machine that cannot sustain the target keeps drawing as fast as it can.
 * Measured on an integrated Radeon in North Haven's square: the size alone
 * is 14.0, 11.6 and 9.6 ms of GPU at levels 0, 1 and 2; shadows are 1 ms;
 * with the main thread slowed four times the first CPU level is 2 to 3 ms.
 *
 * What is watched is how many world frames a second of play delivers, not
 * the length of any one frame (a 144 Hz screen shows 60 updates on uneven
 * refreshes at any speed), against what the screen itself can show: its
 * refresh is read from the game's quickest frames, so a 50 Hz panel showing
 * 50 is not short of anything. A window that falls short is the main
 * thread's doing when its own work fills the frame, and the graphics card's
 * otherwise. Steps come while frames are short; a step back up is tried
 * only as another map opens, after a calm stretch, and given up for the
 * session the first time it does not hold.
 *
 * `ConfigManager.graphicsQuality` is the player's say: "auto" (the default)
 * as above, "high", "medium" or "low" to hold a level. Outside a game (the
 * editor) the level is always 0.
 */
Reactor3D.Quality = {
    // Profiles learned while Auto chased monitor Hz can contain unnecessary
    // resolution/shadow reductions. Re-evaluate those under the 60 Hz policy.
    // 3: the deeper ladders below (2026-11-08); levels a machine settled on with the old ones are learned again.
    // 4: the full-size level at the top of the GPU ladder (2026-11-11). A version 3 record is not learned again:
    // its GPU level is the same picture one number higher (`current`).
    // 5: levels kept since the frame limit of 2026-11-14 were learned against a rate a 60 Hz screen could not reach
    // (`wantedPerSecond`), on any machine with such a screen: a version 4 record is learned again.
    PROFILE_VERSION: 5,
    /** The kill switch: false draws level 0 whatever the frame rate or the player's setting. */
    enabled: true,
    /**
     * The world frames a second Auto keeps, whatever the screen: the game's own 60 by default. A project that
     * wants more (120, 200) sets it, and a machine that falls short of it steps down further along the ladders.
     * Faster frames are never held back: this is the bar for stepping, not a cap.
     */
    // 63: with SLOW, Auto keeps 60 a second or steps down (owner, 2026-11-08: above 60 under load, on any machine).
    // It was 66, a tenth to spare so a frame's wobble would not miss a refresh; frames that miss one are now counted
    // themselves (MISS_SHARE), and 66 had Auto giving levels up for nothing: the laptop on OpenGL ran North Haven at
    // 62-64 a second with no frame missed at GPU 3 / CPU 3, and Auto went on down to CPU 5 after the 66 (2026-11-10).
    TARGET_FPS: 63,
    /**
     * Each ladder, cheapest to the eye first, as measured on the laptop's Iris Xe in the Reactor Room (GPU time
     * of the 3D draw and the composite, 2026-11-08): model detail at three times the error -2.0 ms; the moving
     * lights' bake every fourth frame -0.3; the halo -0.5; the 3D drawn at 0.6 of its size -2.7, at 0.5 -3.2;
     * shadows off -5.1. `shadows`: "full" (the tier's own), "lite" (moving casters redrawn less often, fewer of
     * them), "off". `volumeEvery`: the moving lights' bake kept that many frames while only they move.
     */
    GPU: [
        // The whole picture: the world drawn at the game's own size, nothing enlarged (`full`: not a share of
        // `Reactor3D.renderScale`). A machine whose graphics card is not what a frame waits for loses nothing by it:
        // the Demo's first room on an RTX 5070 ran 866 frames a second at 0.75 of the size and 878 at the whole of
        // it (medians of three 4 s windows each, turn about, 2026-11-11). One that falls short of its frames steps
        // to the next level, which is the picture every machine began with until then: 0.75 of the size, sharpened.
        { full: true, scale: 1, detail: 1, shadows: "full", volumeEvery: 1, halo: true },
        { scale: 1, detail: 1, shadows: "full", volumeEvery: 1, halo: true },
        { scale: 0.9, detail: 1.5, shadows: "full", volumeEvery: 2, halo: true },
        { scale: 0.83, detail: 2, shadows: "lite", volumeEvery: 2, halo: true },
        { scale: 0.75, detail: 3, shadows: "lite", volumeEvery: 3, halo: false, mirrors: false },
        { scale: 0.67, detail: 3, shadows: "off", volumeEvery: 4, halo: false, mirrors: false, cull: 4 },
        { scale: 0.5, detail: 4, shadows: "off", volumeEvery: 4, halo: false, mirrors: false, cull: 8 },
        // Past the last level a player's "Low" holds: for a graphics card far out of its depth (2026-11-10). With the
        // pixels of every pass four times over, the laptop held 59 frames a second at 0.5 and 63 at 0.4; a card
        // eight or ten times weaker than its Iris Xe has nothing below 0.5 to step to otherwise. The picture is
        // enlarged with the sharpening pass and reads its textures a level finer (MipBias), as at 0.5.
        { scale: 0.4, detail: 4, shadows: "off", volumeEvery: 4, halo: false, mirrors: false, cull: 8 },
        { scale: 0.33, detail: 4, shadows: "off", volumeEvery: 4, halo: false, mirrors: false, cull: 8 }
    ],
    // The main thread's, measured the same way: shadows off -1.1 ms of the 3D draw, the haze -1.0 (and nothing on the
    // GPU), animating the props and NPCs every other update about -0.7 (18 bodies: their clips, poses and bones).
    // `stride`: updates between poses of a body that is not the party's. `haze`: the lamps' and spotlights' glow.
    // `levels`: main draws a mesh's distance level is kept before it is chosen again (GeometryDetail.begin).
    // `sprites`: updates between two updates of a character sprite its model draws (never shown; Sprite_Character.
    // throttleModelSprites). `beams`: updates a beam's landing is kept. `trim`: every body without its small parts
    // and its hair's soft pass (FarParts), near or far: four draws of a built character's nine.
    CPU: [
        { depthFirst: true, reach: 1, share: 1, shadows: "full", volumeEvery: 1, stride: 1, haze: true, trim: false, sprites: 1, beams: 1 },
        { depthFirst: false, reach: 0.85, share: 0.8, shadows: "lite", volumeEvery: 2, stride: 1, haze: true, trim: false, sprites: 2, beams: 2 },
        { depthFirst: false, reach: 0.7, share: 0.65, shadows: "lite", volumeEvery: 3, stride: 2, haze: true, trim: true, sprites: 2, beams: 3, video: 15, levels: 2 },
        { depthFirst: false, reach: 0.55, share: 0.5, shadows: "off", volumeEvery: 4, stride: 2, haze: true, trim: true, sprites: 3, beams: 4, video: 15, levels: 2 },
        { depthFirst: false, reach: 0.45, share: 0.45, shadows: "off", volumeEvery: 4, stride: 3, haze: false, trim: true, sprites: 8, beams: 6, media: 2, cull: 4, props: 2, video: 10, stillVideo: true, levels: 3 },
        // The last resort: the lights gathered and placed every other update, the party's followers animated every
        // other update (the player always every one).
        { depthFirst: false, reach: 0.35, share: 0.35, shadows: "off", volumeEvery: 4, stride: 4, haze: false, trim: true, sprites: 8, beams: 6, lights: 2, party: 2, media: 3, cull: 8, props: 3, video: 6, stillVideo: true, levels: 5 }
    ],
    /** The levels a player's fixed setting holds: [GPU, CPU]. */
    FIXED: { high: [0, 0], medium: [3, 1], low: [6, 5] },
    /** The picture as it was always drawn, 0.75 of the size: the editor's views and the kill switch hold it. */
    PLAIN: [1, 0],
    /** Short of its frames by this share or more in one window: two steps at once (a weak machine reaches its level sooner). */
    LEAP: 0.5,
    /** A window of play this long is judged (ms), if the world was asked for at least MIN_TICKS times in it. */
    WINDOW_MS: 2000,
    MIN_TICKS: 24,
    /** Short of the world frames a second should deliver by this share: slow (two windows running step), failing (one does). */
    // 0.05 (2026-11-08, was 0.12): a frame's work near the refresh misses it now and then, and 53 a second read as fine.
    SLOW: 0.05,
    FAILING: 0.4,
    CALM: 0.02,
    /** The main thread is what a frame waits for when its work takes this share of the frame, or of a refresh's budget. */
    BOUND: 0.6,
    BOUND_OF_BUDGET: 0.75,
    /**
     * Ticks not judged after a step or a new map (loading, new programs), and a gap this long (ms) is not play.
     * The rest is also at least REST_MS: counted in frames alone it was 2 s at 60 Hz but 0.7 s at 180 Hz (less
     * with no vsync), so a fast screen judged a map's arrival as play and stepped its quality down for good.
     */
    REST_TICKS: 120,
    REST_MS: 2500,
    GAP_MS: 250,
    /** Calm windows before a step up is tried at the next map, and the windows it must then hold for. */
    PROBE_CALM: 5,
    PROBE_WINDOWS: 5,
    /** The game's frame intervals the screen's refresh is read from: the quickest few of each REFRESH_SAMPLES. */
    REFRESH_SAMPLES: 31,

    // The automatic levels, and those in force this frame (the player's fixed setting, or the automatic ones).
    _gpu: 0, _cpu: 0, _half: false,
    g: 0, c: 0, h: false,
    _taken: [], _loaded: false, _ceiling: false, _probe: null, _probeLeft: 0,
    _rest: 0, _restUntil: 0, _calm: 0, _slowRun: 0, _mapId: 0,
    _last: 0, _elapsed: 0, _ticks: 0, _draws: 0, _busy: 0, _busyTicks: 0, _tickStart: 0, _worldTick: false, _drew: false, _lastDraw: 0,
    _refreshMs: Infinity, _tickLast: 0, _intervals: null, _sorted: null, _intervalCount: 0,

    /** The player's setting; "high" where there is no game to ask. */
    setting() {
        const config = typeof ConfigManager !== "undefined" ? ConfigManager : null;
        if (!config) return "high";
        const value = config.graphicsQuality;
        return value === "high" || value === "medium" || value === "low" ? value : "auto";
    },

    /** The levels in force, worked out once a frame and whenever they change. */
    refresh() {
        // No game to ask (the editor), or the kill switch: the plain picture, not the whole one.
        if (this.enabled === false || typeof ConfigManager === "undefined") { this.g = this.PLAIN[0]; this.c = this.PLAIN[1]; this.h = false; return; }
        const setting = this.setting();
        if (setting === "auto") {
            if (!this._loaded) this.load();
            this.g = this._gpu; this.c = this._cpu; this.h = false;
        } else {
            const fixed = this.FIXED[setting];
            this.g = fixed[0]; this.c = fixed[1]; this.h = false;
        }
        if (Reactor3D.syncMaterialDetails) Reactor3D.syncMaterialDetails();
    },

    /** The share of `Reactor3D.renderScale` the world is drawn at. */
    scale() { return this.GPU[this.g].scale; },
    /** On weak integrated GPUs, High keeps the 0.75 CAS-sharpened PLAIN scale (with full shadows, reflections, mirrors, haze, halo, and MipBias) instead of unscaled 1080p/4K. */
    WEAK_HIGH_PLAIN: true,
    /** Whether the world is drawn at the game's whole size, whatever `Reactor3D.renderScale` says (the top level). */
    full() { return this.GPU[this.g].full === true && !(this.WEAK_HIGH_PLAIN && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()); },
    /** The share of the game's size the world is drawn at: the whole of it at the top level, else `renderScale` times the level's. */
    viewScale() { return this.full() ? 1 : (Reactor3D.renderScale || 1) * this.scale(); },
    /** How many times `GeometryDetail.pixelError` a model's level may stray. */
    detail() { return this.GPU[this.g].detail; },
    /** "full", "lite" or "off": the lesser of what both levels allow. */
    shadowMode() {
        const order = this.SHADOW_MODES, a = order.indexOf(this.GPU[this.g].shadows), b = order.indexOf(this.CPU[this.c].shadows);
        return order[Math.max(a < 0 ? 0 : a, b < 0 ? 0 : b)];
    },
    SHADOW_MODES: ["full", "lite", "off"],
    shadows() { return this.shadowMode() !== "off"; },
    /** Weak-GPU minimum cadence for dynamic moving-light volume slices; 1 updates every frame. */
    WEAK_VOLUME_EVERY: 2,
    /** Frames the moving lights' bake is kept while only they move (LightVolume.frameDynamic). */
    volumeEvery() {
        const base = Math.max(this.GPU[this.g].volumeEvery || 1, this.CPU[this.c].volumeEvery || 1);
        return this.WEAK_VOLUME_EVERY > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_VOLUME_EVERY : base;
    },
    /** Whether shining surfaces draw their halo (Reactor3D.Halo). */
    halo() { return this.GPU[this.g].halo !== false; },
    /** Allow single-bounce real mirror walls (not water) on weak GPUs at Low when Mirrors.WEAK_SINGLE_BOUNCE is on. */
    LOW_MIRRORS: true,
    /** Whether mirror finishes and still water draw their planar pictures (MapScene.mirrorCandidates). */
    mirrors() {
        if (this.GPU[this.g].mirrors !== false) return true;
        return !!(this.LOW_MIRRORS && Reactor3D.Mirrors && Reactor3D.Mirrors.WEAK_SINGLE_BOUNCE
            && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
    },
    /** Whether material detail normal/roughness maps run on this GPU level (0 disables cut). */
    DETAIL_MAPS_CUT: 4,
    detailMaps() {
        return !(this.DETAIL_MAPS_CUT > 0 && Reactor3D.tier && Reactor3D.tier() === "weak" && this.g >= this.DETAIL_MAPS_CUT);
    },
    /** Whether the lamps and spotlights draw their haze (HalfHaze). */
    haze() { return this.CPU[this.c].haze !== false; },
    /** Weak-GPU minimum cadence for updating hidden 2D sprites whose 3D models draw them; 1 updates every frame. */
    WEAK_SPRITE_EVERY: 6,
    /** Updates between two updates of a sprite its model draws (Sprite_Character.throttleModelSprites). */
    spriteEvery() {
        const base = Math.max(1, this.CPU[this.c].sprites || 1);
        return this.WEAK_SPRITE_EVERY > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_SPRITE_EVERY : base;
    },
    /** Weak-GPU minimum cadence for gathering and sorting map lights; 1 updates every frame. */
    WEAK_LIGHTS_EVERY: 1,
    /** Updates between two gatherings of the map's lights (Spriteset_Map.updateReactor3DLights). */
    lightsEvery() {
        const base = Math.max(1, this.CPU[this.c].lights || 1);
        return this.WEAK_LIGHTS_EVERY > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_LIGHTS_EVERY : base;
    },
    /** The fewest updates between two poses of the party's followers (Reactor3D.animationDue; never the player). */
    partyStride() { return Math.max(1, this.CPU[this.c].party || 1); },
    /** Weak-GPU minimum sub-pixel rigid piece cull threshold (pixels across; 0 keeps 0 on High/Medium). */
    WEAK_MIN_CULL_PIXELS: 2,
    /** Pixels across under which a model's rigid piece is left out of the colour draw (Reactor3D.SmallCull); 0 draws all. */
    cullPixels() {
        const c = Math.max(this.GPU[this.g].cull || 0, this.CPU[this.c].cull || 0);
        if (c > 0) return c;
        return this.WEAK_MIN_CULL_PIXELS > 0 && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_MIN_CULL_PIXELS : 0;
    },
    /** Weak-GPU minimum cadence for re-syncing stationary props/events without rules or effects; 1 syncs every frame. */
    WEAK_PROP_EVERY: 3,
    /** Frames between two syncs of a prop that stood still (MapScene.syncCharacterModels); never the party. */
    propEvery() {
        const base = Math.max(1, this.CPU[this.c].props || 1);
        return this.WEAK_PROP_EVERY > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_PROP_EVERY : base;
    },
    /** Whether looping videos that no event waits on hold still (reactor_media_surfaces.js budgetVideos): their decoding was the laptop's hitches. */
    stillVideos() { return !!this.CPU[this.c].stillVideo; },
    /** Weak-GPU video upload rate cap (fps) when CPU quality level specifies 0 (uncapped); 0 disables. */
    WEAK_VIDEO_FPS: 20,
    /** The most frames a second a playing video sends to the GPU (reactor_media_surfaces.js capVideoUploads); 0 every frame. */
    videoFps() {
        const cap = this.CPU[this.c].video || 0;
        if (cap > 0) return cap;
        return this.WEAK_VIDEO_FPS > 0 && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_VIDEO_FPS : 0;
    },
    /** Weak-GPU minimum draw cadence for keeping chosen LOD levels on High/Medium; 1 chooses every draw. */
    WEAK_DETAIL_EVERY: 2,
    /** Main draws a mesh's distance level is kept before every mesh is asked again (GeometryDetail.begin's `keep`). */
    detailEvery() {
        const base = Math.max(1, this.CPU[this.c].levels || 1);
        return this.WEAK_DETAIL_EVERY > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_DETAIL_EVERY : base;
    },
    /** Updates between two placings of the video surfaces (reactor_media_surfaces.js). */
    mediaEvery() { return Math.max(1, this.CPU[this.c].media || 1); },
    /** Weak-GPU minimum beam landing cache cadence (stationary beams reuse hits; moving beams recompute immediately). */
    WEAK_BEAM_EVERY: 2,
    /** Updates a beam's landing is kept (MapScene.syncVolumeLights). */
    beamEvery() {
        const base = Math.max(1, this.CPU[this.c].beams || 1);
        return this.WEAK_BEAM_EVERY > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_BEAM_EVERY : base;
    },
    /** Whether every body leaves out its small parts and its hair's soft pass (Reactor3D.FarParts), near or far. */
    trimParts() { return !!(this.CPU[this.c].trim || this.GPU[this.g].trim); },
    /** Weak-GPU minimum animation sampling stride for non-party props/machines/NPCs (party stays at stride 1). */
    WEAK_ANIM_STRIDE: 2,
    /** The fewest updates between two poses of a body that is not the party's (Reactor3D.animationDue). */
    animationStride() {
        const base = Math.max(1, this.CPU[this.c].stride || 1);
        return this.WEAK_ANIM_STRIDE > base && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_ANIM_STRIDE : base;
    },
    depthFirst() { return this.CPU[this.c].depthFirst; },
    /** The share of the foliage's distances kept, and of its clumps. */
    foliageReach() { return this.CPU[this.c].reach; },
    foliageShare() { return this.CPU[this.c].share; },
    /** Retained for callers of older quality APIs; detail never imposes a frame cap. */
    drawEvery() { return 1; },

    /** The graphics device the levels were found on (the renderer's name, as F2 shows it), and its thread count. */
    device() {
        const name = typeof Graphics !== "undefined" && Graphics.gpuDescription ? String(Graphics.gpuDescription) : "";
        const threads = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 0;
        return name ? name.slice(0, 160) + " / " + threads : "";
    },

    /** The machine's own levels from its last session. */
    load() {
        // The options file is read while the game boots, after its first frames are drawn: until it has been,
        // there is nothing to take the levels from.
        if (typeof ConfigManager !== "undefined" && typeof ConfigManager.isLoaded === "function" && !ConfigManager.isLoaded()) return;
        this._loaded = true;
        const file = typeof ConfigManager !== "undefined" && ConfigManager.graphicsAuto;
        // Levels another machine settled on are its own: a project folder shared between two computers (Dropbox)
        // carries one options file, and a laptop took the desktop's levels, or the desktop the laptop's.
        const kept = this.ownLevels(file);
        if (!kept) {
            this.startFresh(!!file && typeof file === "object");
            return;
        }
        this._gpu = Math.max(0, Math.min(this.GPU.length - 1, Number(kept.gpu) || 0));
        this._cpu = Math.max(0, Math.min(this.CPU.length - 1, Number(kept.cpu) || 0));
        // Ignore half-rate settings retained by older versions.
        this._half = false;
        this._taken = [];
        for (let i = 0; i < this._gpu; i++) this._taken.push("gpu");
        for (let i = 0; i < this._cpu; i++) this._taken.push("cpu");
    },

    /**
     * A machine Auto has no levels for yet. A weak GPU (Reactor3D.isWeakGpu: integrated graphics) starts WEAK_START
     * levels down rather than at the full picture: the laptop's Iris Xe spent its first map, and the first minute of
     * it, at the full picture and 25-30 frames a second before the steps came (2026-11-09). Any other starts at the top.
     * A step back up is still tried as later maps open. `write`: keep the levels in the options file now.
     */
    WEAK_START: [3, 2],
    startFresh(write) {
        const weak = typeof Reactor3D.isWeakGpu === "function" && Reactor3D.isWeakGpu() && Array.isArray(this.WEAK_START);
        this._gpu = weak ? Math.max(0, Math.min(this.GPU.length - 1, this.WEAK_START[0] | 0)) : 0;
        this._cpu = weak ? Math.max(0, Math.min(this.CPU.length - 1, this.WEAK_START[1] | 0)) : 0;
        this._half = false; this._taken = [];
        for (let i = 0; i < this._gpu; i++) this._taken.push("gpu");
        for (let i = 0; i < this._cpu; i++) this._taken.push("cpu");
        if (write || weak) this.keep();
    },

    keep() {
        this.refresh();
        const config = typeof ConfigManager !== "undefined" ? ConfigManager : null;
        if (!config) return;
        const device = this.device();
        const record = { version: this.PROFILE_VERSION, gpu: this._gpu, cpu: this._cpu, half: false, device: device };
        const others = this.otherDevices(config.graphicsAuto, device);
        if (Object.keys(others).length > 0) record.devices = others;
        config.graphicsAuto = record;
        try { if (typeof config.save === "function") config.save(); } catch (e) { /* a config that cannot be written is not worth a frame */ }
    },

    /**
     * The options file's record is the levels of the machine that played last, in the shape it always had, with the
     * other machines' levels under `devices` by device name: two computers sharing one folder each find their own
     * again, where each used to erase the other's at every switch.
     */
    DEVICES_KEPT: 8,
    /** This device's levels in the options file's record, or null: the record itself, or one kept under `devices`. */
    ownLevels(file) {
        if (!file || typeof file !== "object") return null;
        const device = this.device();
        if (String(file.device || "") === device) { const kept = this.current(file); if (kept) return kept; }
        const own = device && file.devices && typeof file.devices === "object" ? file.devices[device] : null;
        return own && typeof own === "object" ? this.current(own) : null;
    },
    /**
     * A record's levels as this version numbers them, or null for one too old to read. Version 3 had no full-size
     * level: a GPU level it stepped down to is the same picture one number higher now, so a machine keeps what it
     * settled on. One that never left the top starts at the new top, the whole picture: it held its frames with
     * everything there was, and is stepped down within seconds if the whole picture is too much for it.
     */
    current(levels) {
        if (!levels || typeof levels !== "object") return null;
        if (levels.version === this.PROFILE_VERSION) return levels;
        // A version 3 record at the old top that had stepped down the main thread's ladder was short of its frames:
        // it keeps the picture it had (level 1), not the whole one.
        if (levels.version === 3) return { version: this.PROFILE_VERSION, gpu: (Number(levels.gpu) || 0) > 0 || (Number(levels.cpu) || 0) > 0 ? (Number(levels.gpu) || 0) + 1 : 0, cpu: Number(levels.cpu) || 0, device: levels.device };
        return null;
    },
    /** The levels of every device but this one in the record, the one that played last at the end; the oldest go past DEVICES_KEPT. */
    otherDevices(file, device) {
        const others = {};
        if (!file || typeof file !== "object") return others;
        const add = (name, levels) => {
            levels = this.current(levels);
            if (!name || name === device || !levels) return;
            delete others[name];
            others[name] = { version: levels.version, gpu: Number(levels.gpu) || 0, cpu: Number(levels.cpu) || 0 };
        };
        if (file.devices && typeof file.devices === "object") {
            for (const name of Object.keys(file.devices)) add(name, file.devices[name]);
        }
        add(String(file.device || ""), file);
        const names = Object.keys(others);
        for (let i = 0; i < names.length - this.DEVICES_KEPT; i++) delete others[names[i]];
        return others;
    },

    /** The automatic levels back to the top (the player chose Auto again, or a script asks). */
    reset() {
        this._gpu = 0; this._cpu = 0; this._half = false;
        this._taken = []; this._ceiling = false; this._probe = null; this._calm = 0; this._slowRun = 0;
        this._gpuHold = false; this._gpuReturn = null; this._spent = { cpu: false, gpu: false }; this._stepCheck = null; this._recent = []; this._jumpNext = { cpu: false, gpu: false };
        this.clearWindow();
        this.rest();
        this.keep();
    },

    /** A rest begins: REST_TICKS frames and REST_MS, whichever ends later. */
    rest() {
        this._rest = this.REST_TICKS;
        // From the clock the frames are judged on (tickBegin's), so a rest and the windows read the same time.
        this._restUntil = (this._tickStart || 0) + this.REST_MS;
        this._restFrom = this._tickStart || 0;
    },
    /**
     * The longest a rest lasts (ms), however few frames it has seen: REST_TICKS frames are two seconds at 60 a
     * second and twelve at 10, and a machine far out of its depth waited those twelve after every step: 49 s to
     * walk the main thread's ladder with the processor slowed three times (2026-11-10).
     */
    REST_MAX_MS: 5000,
    _restFrom: 0,
    clearWindow() {
        this._elapsed = 0; this._ticks = 0; this._draws = 0; this._busy = 0; this._busyTicks = 0; this._missed = 0;
    },
    /**
     * Frames that took half as long again as the wanted one are a stutter the average hides: on a screen the
     * picture is locked to, a frame a hair over its refresh waits for the next and is shown twice as long.
     * North Haven on the laptop (2026-11-10) settled at 58.8 frames a second of 61.8 wanted, inside SLOW, with
     * 13% of its frames two refreshes long. A window with more than MISS_SHARE of such frames counts as slow
     * (one step, as a window just past SLOW takes), and one with half that is not calm, so no step back up is
     * tried from it. A machine that holds its refresh has none, and is not judged by this.
     */
    MISS_SHARE: 0.08,
    _missMs: Infinity,
    _missed: 0,

    /** Whether the window has the player's eye: a game out of focus or hidden is not running slow. */
    away() {
        if (typeof document === "undefined") return false;
        return document.hidden === true || (typeof document.hasFocus === "function" && !document.hasFocus());
    },

    /**
     * Reduce work along `kind` ("cpu" or "gpu"). Once its levels are spent,
     * keep drawing available frames instead of imposing a lower cadence.
     */
    stepDown(kind, short) {
        const left = kind === "cpu" ? this._cpu < this.CPU.length - 1 : this._gpu < this.GPU.length - 1;
        const step = left ? kind : null;
        if (!step) return null;
        if (step === "cpu") this._cpu++; else if (step === "gpu") this._gpu++; else this._half = false;
        this._taken.push(step);
        // A step up that did not hold is not tried again this session.
        if (this._probe) { this._probe = null; this._ceiling = true; }
        this.rest();
        this._calm = 0;
        this.keep();
        return step;
    },

    /** The last step taken, undone. */
    stepUp() {
        const step = this._taken.pop();
        if (!step) return null;
        if (step === "cpu") this._cpu--; else if (step === "gpu") this._gpu--; else this._half = false;
        this.rest();
        this.keep();
        return step;
    },

    /** Another map opens: the picture changes anyway, so a calm machine tries its last step back. */
    mapOpened(mapId) {
        if (mapId === this._mapId) return;
        const first = !this._mapId;
        this._mapId = mapId;
        this.clearWindow();
        this.rest();
        this._slowRun = 0;
        // Another map: GPU levels may be given back again (spareGpu).
        this._gpuHold = false; this._gpuReturn = null; this._spent = { cpu: false, gpu: false }; this._stepCheck = null; this._recent = []; this._jumpNext = { cpu: false, gpu: false };
        if (first || this.enabled === false || this.setting() !== "auto") { this._calm = 0; return; }
        if (!this._ceiling && !this._probe && this._taken.length && this._calm >= this.PROBE_CALM) {
            this._probe = this.stepUp();
            this._probeLeft = this.PROBE_WINDOWS;
        }
        this._calm = 0;
    },

    /** A frame of the game begins. */
    tickBegin(now) {
        this.refresh();
        this._tickStart = now;
        this._worldTick = false;
        this._drew = false;
        this.noteInterval(now);
        // (Also under the frame limit or GpuPace when no external GPU profiler owns TIME_ELAPSED_EXT: keeps GpuClock.recent
        // live on High/Medium/Low presets so a loading-screen GPU spike cannot leave GpuPace stuck armed.)
        const profBusy = typeof ReactorProfiler !== "undefined" && ReactorProfiler._active;
        if (this.gpuClock && !profBusy && ((this.enabled !== false && this.setting() === "auto") || (typeof Graphics !== "undefined" && ((Graphics.FrameLimit && Graphics.FrameLimit.rate() > 0) || (Graphics.GpuPace && Graphics.GpuPace.enabled && Graphics.GpuPace.CPU_BOUND_SKIP !== false))))) this.GpuClock.begin();
    },

    /**
     * What the graphics card spends on a frame, by the context's own timer (EXT_disjoint_timer_query_webgl2): one
     * query over each frame's GL work, read back frames later when the GPU has it. Where the context has no timer
     * the old rule judges the frame (the main thread's share of it). `Quality.gpuClock = false` turns it off.
     */
    gpuClock: true,
    GpuClock: {
        _gl: null, _ext: null, _failed: false, _open: null, _pending: [], _sum: 0, _count: 0,
        /** The card's ms for a frame lately, smoothed (0: none read yet). Not started again by `take`. */
        recent: 0,
        context() {
            if (this._failed) return null;
            const gl = typeof Graphics !== "undefined" && Graphics._app && Graphics._app.renderer ? Graphics._app.renderer.gl : null;
            if (!gl) return null;
            if (gl !== this._gl) {
                this._gl = gl; this._pending.length = 0; this._open = null;
                try { this._ext = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null; }
                catch (error) { this._ext = null; }
                if (!this._ext) { this._failed = true; return null; }
            }
            return gl;
        },
        begin() {
            const gl = this.context();
            if (!gl || this._open) return;
            this.collect(gl);
            if (this._pending.length > 8) return;
            try {
                const query = gl.createQuery();
                gl.beginQuery(this._ext.TIME_ELAPSED_EXT, query);
                this._open = query;
            } catch (error) { this._failed = true; }
        },
        end() {
            const gl = this._gl, query = this._open;
            if (!gl || !query) return;
            this._open = null;
            try { gl.endQuery(this._ext.TIME_ELAPSED_EXT); this._pending.push(query); } catch (error) { this._failed = true; }
        },
        collect(gl) {
            const pending = this._pending;
            while (pending.length) {
                const query = pending[0];
                if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
                pending.shift();
                if (!gl.getParameter(this._ext.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6; this._sum += ms; this._count++; this.recent = this.recent > 0 ? this.recent * 0.9 + ms * 0.1 : ms; this._lastCollectedAt = typeof performance !== "undefined" ? performance.now() : Date.now(); }
                gl.deleteQuery(query);
            }
        },
        /** The window's average GPU ms a frame, or NaN with too few readings; the window starts again. */
        take() {
            const ms = this._count >= 8 ? this._sum / this._count : NaN;
            this._sum = 0; this._count = 0;
            return ms;
        }
    },

    /**
     * The screen's refresh, from the game's own frames: the quickest it is
     * seen to run at (a title screen, a loading frame, a frame the world is
     * not drawn in), the fourth quickest of each batch so one stray short
     * frame is not taken for it.
     */
    noteInterval(now) {
        const interval = now - this._tickLast;
        this._tickLast = now;
        if (!(interval > 2 && interval < 100)) return;
        if (!this._intervals) { this._intervals = new Float64Array(this.REFRESH_SAMPLES); this._sorted = new Float64Array(this.REFRESH_SAMPLES); }
        this._intervals[this._intervalCount++] = interval;
        if (this._intervalCount < this._intervals.length) return;
        this._intervalCount = 0;
        this._sorted.set(this._intervals);
        this._sorted.sort();
        if (this._sorted[3] < this._refreshMs) this._refreshMs = this._sorted[3];
    },

    /**
     * Time kept spare: a window counts as holding its rate only if its frame's work (the main thread's, or the card's
     * if longer) would allow this share more frames than it is asked for. Frames held to the monitor (V-Sync, the
     * frame limit) all come at its rate, so the frames shown cannot tell a machine with time to spare from one that
     * misses a refresh at the next hitch: on the Iris Xe laptop Auto settled where the first room's work was 14 to
     * 20 ms of a 16.7 ms frame (the owner's sessions, 2026-11-18). 0.25: the work may fill four fifths of a frame. A
     * machine whose work is far under the frame (any desktop card) is judged by its frames as before; 0 judges every
     * machine by them alone, as before. Steps are weighed the same way (checkStep), so a step that frees time counts.
     */
    HEADROOM: 0.25,
    /** The frames a second a window's work would allow: the longer of the main thread's and the card's ms a frame. */
    capableRate(busyMs, gpuMs) {
        const work = Math.max(busyMs > 0 ? busyMs : 0, gpuMs > 0 ? gpuMs : 0);
        return work > 0 ? 1000 / work : Infinity;
    },
    /** The rate a window is judged by: its frames, or what its work allows less the headroom, whichever is less. */
    ratedRate(perSecond, capable) {
        return this.HEADROOM > 0 && capable < Infinity ? Math.min(perSecond, capable / (1 + this.HEADROOM)) : perSecond;
    },
    /** The share of the frame limit's rate that Auto asks for where the limit is under its own target. */
    LIMIT_MET: 0.97,
    /** Auto's quality threshold, not a rendering cap: faster frames keep drawing. */
    wantedPerSecond() {
        let target = this.TARGET_FPS > 0 ? this.TARGET_FPS : 60;
        // Frames held to the game's rate (Graphics.FrameGovernor: a machine that stalls drawing as fast as it can) come
        // a little under what is asked of the ticker; a machine holding that is short of nothing.
        const governor = typeof Graphics !== "undefined" ? Graphics.FrameGovernor : null;
        if (governor && governor.held && governor.wanted > 0) target = Math.min(target, governor.wanted);
        // Frames held to the monitor's refresh (Graphics.FrameLimit) come at that rate and no faster: a machine that
        // delivers them is short of nothing. Held to 60 on a 60 Hz screen and asked for 63, every window read as
        // slow (0.05 short, the very threshold) and Auto walked the GPU's ladder down and up between levels 4 and 7
        // with the main thread's at its last, at 70 to 100 frames a second of spare work, on the Iris Xe laptop on
        // OpenGL (the owner's sessions of 2026-11-15; the limit was a day old and had not run on a 60 Hz screen).
        const limit = typeof Graphics !== "undefined" && Graphics.FrameLimit && typeof Graphics.FrameLimit.rate === "function" ? Graphics.FrameLimit.rate() : 0;
        if (limit > 0) target = Math.min(target, limit * this.LIMIT_MET);
        return Math.min(target, this._refreshMs < Infinity ? 1030 / this._refreshMs : target);
    },

    /**
     * Count an actual world draw for quality adaptation. Always accepts it.
     */
    worldTick(now) {
        this._worldTick = true;
        if (this._last) {
            const gap = now - this._last;
            if (gap < this.GAP_MS && !this.away()) { this._elapsed += gap; this._ticks++; if (gap > this._missMs) this._missed++; }
            else { this.clearWindow(); this.noteStall(now, gap); }
        }
        this._last = now;
        this._lastDraw = now;
        this._drew = true;
        this._draws++;
        return true;
    },

    /**
     * Frames that keep stopping are a verdict themselves. A gap of GAP_MS or more is not play (a pause, something
     * loading), and the window it falls in starts again: right for one such gap, but a machine far out of its depth
     * stops like that all the time, no window of its play was ever whole, and it was never judged. With every 3D
     * pass drawn at four times its pixels (a graphics card a quarter as strong stood in for), North Haven stopped
     * for a quarter of a second or more 23 times in 30 s and Auto stayed at the full picture at 28 frames a second
     * for two minutes (2026-11-10). STALLS such gaps within STALL_SPAN_MS of play that is being judged (not away,
     * not resting, nothing loading) take two levels at once, the GPU's and the main thread's ladders in turn (what
     * stops a frame for that long is not told apart from the little that was measured). A gap of STALL_MAX_MS or
     * more is the game stopped, not a stall. `STALLS = 0` never steps for them, as before.
     */
    STALLS: 3,
    STALL_SPAN_MS: 10000,
    STALL_MAX_MS: 2500,
    stallSteps: 0,
    _stalls: 0, _stallFrom: 0, _stallKind: "cpu",
    noteStall(now, gap) {
        if (!(this.STALLS > 0) || this.away() || !(gap < this.STALL_MAX_MS)) { this._stalls = 0; return; }
        if (!this._stalls || now - this._stallFrom > this.STALL_SPAN_MS) { this._stalls = 0; this._stallFrom = now; }
        this._stalls++;
    },
    /** STALLS stalls: two levels down the next ladder that has them. Returns the ladder stepped, or null. */
    stalled() {
        this._stalls = 0;
        const bottom = kind => (kind === "cpu" ? this._cpu >= this.CPU.length - 1 : this._gpu >= this.GPU.length - 1);
        let kind = this._stallKind === "gpu" ? "cpu" : "gpu";
        if (bottom(kind)) kind = kind === "gpu" ? "cpu" : "gpu";
        if (bottom(kind)) return null;
        this._stallKind = kind;
        // No step back up is under trial, and no step's before and after is being compared: neither can be measured here.
        this._probe = null; this._stepCheck = null; this._recent = [];
        this._slowRun = 1;
        const step = this.judge(Math.max(this.LEAP, this.FAILING), kind === "cpu");
        if (step) this.stallSteps++;
        return step;
    },

    /** The frame's work is done: the main thread's share of it, and the window judged when it is full. */
    tickEnd(now) {
        this.GpuClock.end();
        if (!this._worldTick) return;
        if (this._drew) { this._busy += now - this._tickStart; this._busyTicks++; }
        if (this.enabled === false || this.setting() !== "auto") { this.clearWindow(); return; }
        // A rest's end further ahead than a rest lasts is a clock that started again (a new session): not a rest.
        const resting = now < this._restUntil && this._restUntil - now <= this.REST_MS;
        if (this._rest > 0 && this._restFrom > 0 && now - this._restFrom > this.REST_MAX_MS) this._rest = 0;
        if (this._rest > 0 || resting || this.loading()) { if (this._rest > 0) this._rest--; this.clearWindow(); this.GpuClock.take(); this._stalls = 0; return; }
        if (this.STALLS > 0 && this._stalls >= this.STALLS) { this.stalled(); return; }
        if (this._elapsed < this.WINDOW_MS || this._ticks < this.MIN_TICKS) return;
        const perSecond = this._draws * 1000 / this._elapsed, wanted = this.wantedPerSecond();
        const missed = this._ticks ? this._missed / this._ticks : 0;
        // A frame nearly two wanted frames long (1.9: the 33.3 ms of a refresh missed at 60 Hz counts, with room for its
        // wobble). It was one and a half: frames paced by the graphics card (Graphics.GpuPace) come in pairs, about
        // 10 ms and then 25, two inside two refreshes with none of them shown late, and the 25 was counted as a frame
        // shown twice as long: 35 to 47% "missed" at 77 to 93 frames a second on Open Road: Forest, and Auto walked
        // both ladders to the bottom, a third of the picture's size, for nothing (the Iris Xe laptop, 2026-11-11).
        this._missMs = 1900 / wanted;
        const frameMs = this._draws ? this._elapsed / this._draws : 0, busyMs = this._busyTicks ? this._busy / this._busyTicks : 0;
        const gpuMs = this.plausibleGpu(this.GpuClock.take(), frameMs);
        // What the window is judged by: the frames it showed, or what its work would allow less the headroom kept (HEADROOM).
        const capable = this.capableRate(busyMs, gpuMs), rated = this.ratedRate(perSecond, capable);
        let short = Math.max(0, 1 - rated / wanted);
        if (missed > this.MISS_SHARE) short = Math.max(short, this.SLOW);
        else if (missed > this.MISS_SHARE / 2) short = Math.max(short, (this.SLOW + this.CALM) / 2);
        this.lastWindow = { perSecond, wanted, frameMs, busyMs, gpuMs, missed, capable, rated, g: this._gpu, c: this._cpu };
        // What this window says of the graphics backend the game is running on (reactor_main.js, ReactorBackend).
        if (typeof ReactorBackend !== "undefined" && ReactorBackend._live) ReactorBackend.note(this.lastWindow);
        this.clearWindow();
        // A card whose light split is not settled yet is tried with it and without before a level is given up
        // (Reactor3D.HalfLight.Trial): the levels stand still meanwhile.
        const splitTrial = Reactor3D.HalfLight && Reactor3D.HalfLight.Trial;
        if (splitTrial && splitTrial.note(rated, short >= this.SLOW)) { this._slowRun = 0; return; }
        if (this.spareGpu(rated, busyMs, gpuMs)) return;
        // The last two windows' frames, for a step's before and after (checkStep).
        const recent = this._recent || (this._recent = []);
        recent.push(rated); if (recent.length > this.CHECK_WINDOWS) recent.shift();
        if (this.checkStep(rated)) return;
        const before = this._gpu + this._cpu;
        let kind = this.mainThreadBound(busyMs, gpuMs, frameMs, wanted) ? "cpu" : "gpu";
        // Its own ladder spent (stepped to the bottom, or a step that bought nothing): the other one is tried, and kept
        // only if it buys frames (checkStep). On a laptop whose processor and graphics share one power budget, less
        // for the GPU to do made the main thread itself faster: walking the Reactor Room at the main thread's last
        // level, the GPU's level 3 took it from 45 to 53 frames a second (Iris Xe, 2026-11-08).
        const other = kind === "cpu" ? "gpu" : "cpu";
        let cross = false;
        const bottom = k => k === "cpu" ? this._cpu >= this.CPU.length - 1 : this._gpu >= this.GPU.length - 1;
        // The whole picture (the top GPU level) is for a machine with frames to spare. One short of them leaves it
        // first, whichever of the two the frame waits for, and the step is not weighed afterwards: it is 1.8 times
        // the pixels of the picture every machine drew until 2026-11-11. The Iris Xe laptop, whose processor and
        // graphics share one power budget, was judged short by its main thread, walked that ladder to the bottom
        // and stayed at the whole picture: the first room at 66 frames a second against 86 at the next level with
        // the main thread's level held at 5, and 46 against 57 at 0 (levels in turn, both orders, 2026-11-11).
        const offFull = kind === "cpu" && this._gpu === 0 && this.GPU[0].full === true && short >= this.SLOW;
        if (offFull) kind = "gpu";
        else if ((this._spent[kind] || bottom(kind)) && !this._spent[other] && !bottom(other)) { kind = other; cross = true; }
        if (this._spent[kind] && !offFull) { this.judge(Math.min(short, this.SLOW / 2), kind === "cpu"); return; }
        // Off the whole picture: one level, never the two a window far short takes (LEAP).
        this.judge(offFull ? Math.min(short, this.LEAP * 0.99) : short, kind === "cpu");
        // After a step that bought nothing, the next try goes one level further (a rung may hold a lever that costs
        // nothing on this map, the next one the lever that does).
        const stepped = this._gpu + this._cpu > before, jump = stepped && !!(this._jumpNext && this._jumpNext[kind]);
        if (jump && (kind === "cpu" ? this._cpu < this.CPU.length - 1 : this._gpu < this.GPU.length - 1)) {
            if (kind === "cpu") this._cpu++; else this._gpu++;
            this._taken.push(kind); this.keep();
        }
        if (jump) this._jumpNext[kind] = false;
        // A step taken down: the next window says whether it bought anything (checkStep).
        if (this._gpu + this._cpu > before && !this._probe && !offFull) {
            this._stepCheck = { kind, rate: recent.reduce((a, b) => a + b, 0) / recent.length, levels: this._gpu + this._cpu - before, cross, after: [], jump };
            this._recent = [];
        }
    },

    /**
     * A step down after which the frames came clearly slower (by more than -STEP_GAIN) is taken back: that step did
     * the machine no good. A step that only seemed to buy nothing stays: running through a town, one window's frames
     * swing with the view by more than a step changes them, and taking such steps back walked North Haven's levels up
     * and down and left it at the full picture at 32 a second (the laptop, 2026-11-09). Returns whether a level moved.
     */
    STEP_GAIN: -0.05,
    CROSS_GAIN: 0.01,
    /** Windows a step is judged over, before it and after it: one window of play swings by 5-10% while running. */
    CHECK_WINDOWS: 3,
    _spent: { cpu: false, gpu: false },
    checkStep(perSecond) {
        const check = this._stepCheck;
        if (!check) return false;
        check.after.push(perSecond);
        // Until the step has been seen for as many windows as before it, nothing else is judged.
        if (check.after.length < this.CHECK_WINDOWS) return true;
        this._stepCheck = null;
        perSecond = check.after.reduce((a, b) => a + b, 0) / check.after.length;
        // A GPU step taken for a busy main thread that paid off stays: the GPU's spare time is not given back for it.
        // A step along the other ladder (its own spent) is a guess, and stays only if it bought frames (CROSS_GAIN).
        if (perSecond > check.rate * (1 + (check.cross ? this.CROSS_GAIN : this.STEP_GAIN))) { if (check.cross && check.kind === "gpu") this._gpuHold = true; return false; }
        for (let i = 0; i < check.levels; i++) {
            const at = this._taken.lastIndexOf(check.kind);
            if (at < 0) break;
            this._taken.splice(at, 1);
            if (check.kind === "cpu") this._cpu--; else this._gpu--;
        }
        // The first that bought nothing: one more try, a level further down; the second: this ladder is spent here.
        const below = check.kind === "cpu" ? this.CPU.length - 1 - this._cpu : this.GPU.length - 1 - this._gpu;
        if (!check.jump && below >= 2) (this._jumpNext || (this._jumpNext = { cpu: false, gpu: false }))[check.kind] = true;
        else this._spent[check.kind] = true;
        this.rest(); this.keep();
        return true;
    },

    /**
     * Whether the map is still being made ready (models simplified, programs compiled, models joining): its frames
     * are not play. The Reactor Room's distance levels take 30 to 60 s on the laptop after it looks settled, and
     * the frames meanwhile stepped its GPU down three levels it did not need.
     */
    loading() {
        const D = Reactor3D.GeometryDetail, W = Reactor3D.ShaderWarmup, J = Reactor3D.ModelJoins;
        return !!((D && !D._failed && (D._busy || (D._queue && D._queue.length))) || (W && W.lastHidden) || (J && J.queue && J.queue.length));
    },

    /**
     * A GPU level given back when the GPU has clearly time to spare beside a main thread that the frame waits for
     * (GPU_SPARE of its time or less): it was taken for a frame that was not the GPU's, or for a scene that has
     * since changed. If the next window is slower by more than RETURN_LOSS, the level is taken again and no more
     * are given back this map. Returns whether a level moved.
     */
    GPU_SPARE: 0.7,
    RETURN_LOSS: 0.05,
    spareGpu(perSecond, busyMs, gpuMs) {
        const back = this._gpuReturn;
        if (back) {
            this._gpuReturn = null;
            if (perSecond < back.rate * (1 - this.RETURN_LOSS)) {
                this._gpu++; this._taken.push("gpu"); this._gpuHold = true;
                this.rest(); this.keep();
                return true;
            }
        }
        // Never back to the whole picture (the top level) this way: a GPU with time to spare beside a busy main thread
        // is exactly the machine whose processor pays for those pixels (tickEnd's offFull). Roaming North Haven, the
        // Iris Xe laptop was handed back to it twice in two minutes, 8 and 15 s at a time, and lost its frames there
        // (2026-11-11). The step back up a calm machine tries as a map opens (mapOpened) may still reach it.
        const floor = this.GPU[0].full === true ? 1 : 0;
        if (this._gpuHold || !(this._gpu > floor) || !(gpuMs > 0) || !(busyMs > 0) || gpuMs >= this.GPU_SPARE * busyMs) return false;
        const at = this._taken.lastIndexOf("gpu");
        if (at >= 0) this._taken.splice(at, 1);
        this._gpu--;
        this._gpuReturn = { rate: perSecond };
        this.rest(); this.keep();
        return true;
    },

    /**
     * The GPU's time, or NaN when the timer cannot be believed: under Chromium's D3D11-on-12 translation the Iris Xe
     * laptop's timer read 0.3 to 1.8 ms for frames that drew the whole 3D map (2026-11-09). Under a tenth of a frame
     * of 8 ms or more is taken as a broken timer (and a GPU that idle leaves the main thread the answer anyway, as the
     * old rule finds); three such windows in a row and the timer is put away for the session.
     */
    plausibleGpu(gpuMs, frameMs) {
        if (!(gpuMs > 0)) return NaN;
        if (frameMs >= 8 && gpuMs < frameMs * 0.1) {
            if (++this._implausibleGpu >= 3) this.GpuClock._failed = true;
            return NaN;
        }
        this._implausibleGpu = 0;
        return gpuMs;
    },
    _implausibleGpu: 0,

    /**
     * Whether a short window is the main thread's doing. With the GPU's own time the two are compared: the
     * longer one is what the frame waits for, and a GPU within a tenth of the main thread counts as the GPU (on a
     * laptop whose processor and graphics share one power budget, less GPU work also gives the processor its
     * clock back: at 0.4 of the size the Iris Xe laptop's game updates ran 8% faster). Without it, the share of
     * the frame the main thread's own work takes.
     */
    mainThreadBound(busyMs, gpuMs, frameMs, wanted) {
        if (gpuMs > 0) return busyMs > gpuMs * 1.1;
        return busyMs >= this.BOUND * frameMs || busyMs >= this.BOUND_OF_BUDGET * 1000 / (wanted * this.drawEvery());
    },

    /** One window's verdict: how far short of its world frames, and whether the main thread's work is why. Returns the step taken, if any. */
    judge(short, cpuBound) {
        if (short < this.SLOW) {
            this._slowRun = 0;
            this._calm = short <= this.CALM ? this._calm + 1 : 0;
            if (this._probe && --this._probeLeft <= 0) this._probe = null;
            return null;
        }
        this._calm = 0;
        this._slowRun++;
        if (this._slowRun < 2 && short < this.FAILING) return null;
        this._slowRun = 0;
        const kind = cpuBound ? "cpu" : "gpu", probing = !!this._probe, step = this.stepDown(kind, short);
        // Far short: a second step along the same ladder, if it has one, before the rest. Not after a step back up
        // that failed: the level under it held before.
        if (step && !probing && short >= this.LEAP && (kind === "cpu" ? this._cpu < this.CPU.length - 1 : this._gpu < this.GPU.length - 1)) {
            if (kind === "cpu") this._cpu++; else this._gpu++;
            this._taken.push(kind);
            this.keep();
        }
        return step;
    }
};

/** MSAA for a given scale: a half-size target has nothing left to smooth. */
Reactor3D.samplesForScale = function(scale) {
    let base = Math.max(0, Math.floor(this.renderTargetSamples || 0));
    // Native-resolution targets (fullscreen at 2x and beyond) already cost
    // several times the pixels; full multisampling on top of that is what
    // pushes a browser GPU past its frame budget. Edges keep 2x there.
    const ratio = typeof Graphics !== "undefined" && Graphics.canvasPixelRatio
        ? Graphics.canvasPixelRatio() : 1;
    if (ratio >= 2) base = Math.min(base, 2);
    if (scale >= 1) return base;
    if (scale >= 0.75) return (this.isWeakGpu && this.isWeakGpu()) ? 0 : Math.min(base, 2);
    return 0;
};

/**
 * The adaptive controller, as a pure step: the recent average frame
 * interval in, the scale to render at next out. The game runs its logic at
 * 60, so 60 is the bar whatever the display does: a game averaging under
 * 45 fps drops a quarter step; one holding 57 or better climbs back toward
 * the ceiling. (Measuring the display's own period from the fastest
 * interval seen was tried first: a catch-up burst after one long frame
 * read as a 240 Hz display, and everything looked slow against it.)
 */
Reactor3D.TARGET_FRAME_MS = 1000 / 60;
Reactor3D.adaptScale = function(stats, current, ceiling, floor) {
    if (!stats || !(stats.ema > 0)) return current;
    const step = value => Math.round(value * 100) / 100;
    if (stats.ema > Reactor3D.TARGET_FRAME_MS * 1.35 && current > floor) return Math.max(floor, step(current - 0.25));
    if (stats.ema < Reactor3D.TARGET_FRAME_MS * 1.05 && current < ceiling) return Math.min(ceiling, step(current + 0.25));
    return current;
};

/** Whether the running PIXI can lend three its context and sample the result. */
Reactor3D.sharedContextAvailable = function() {
    if (this.useSharedContext === false) return false;
    try {
        if (typeof location !== "undefined" && /[?&]r3dcopy\b/.test(location.search || "")) return false;
    } catch (e) { /* no location */ }
    if (typeof PIXI === "undefined" || !PIXI.TextureSource || !PIXI.Texture || !PIXI.groupD8) return false;
    if (typeof THREE === "undefined" || !THREE.WebGLRenderTarget) return false;
    const app = typeof Graphics !== "undefined" && Graphics._app;
    const renderer = app && app.renderer;
    if (!renderer || !renderer.gl || !renderer.context || renderer.context.webGLVersion !== 2) return false;
    if (typeof renderer.resetState !== "function" || !renderer.texture) return false;
    return true;
};

/**
 * three checks every new program's compile and link by asking the driver on
 * the spot: a synchronous wait on the GPU process per program, which lands
 * mid-game whenever a material is first drawn. A playtest keeps the checks,
 * so a broken shader still says why; a released game does not pay for them.
 */
Reactor3D.setShaderErrorChecks = function(renderer) {
    if (!renderer || !renderer.debug) return;
    // The editor keeps them: it is where materials are authored.
    const editor = typeof window !== "undefined" && !!(window.reactor && window.reactor.projectController);
    const playtest = typeof Utils !== "undefined" && Utils.isOptionValid && Utils.isOptionValid("test");
    const late = !!playtest && this.LateShaderChecks.enabled !== false && Reactor3D.checkShaderErrors !== true;
    renderer.debug.checkShaderErrors = editor || (!!playtest && !late) || Reactor3D.checkShaderErrors === true;
    renderer.__rrLateShaderChecks = late && !editor;
};

/**
 * A playtest says why a shader broke without three's checks (`setShaderErrorChecks`). Those ask the driver for
 * the program's and both shaders' logs at each program's first use, three answers from the GPU process that wait
 * behind whatever it is doing: on the Iris Xe laptop (OpenGL, programs kept from the run before) a map's arrival
 * took 10.0 and 10.6 s with them and 7.5 and 7.9 s without (the first Reactor room, turn about, 2026-11-18).
 * Here each new program is asked only whether it linked, DELAY_MS after it appeared: by then its first use has
 * read its uniforms and the browser answers from what it holds, without asking the GPU process. One that did not
 * link is reported with its log, as three would. `enabled = false` (or `Reactor3D.checkShaderErrors = true`):
 * three's own checks in a playtest, as before.
 */
Reactor3D.LateShaderChecks = {
    enabled: true,
    DELAY_MS: 3000,
    /** Programs asked about a frame at most (only runs once shaders are already linked and warmup is quiet). */
    PER_FRAME: 2,
    _frame: -1,
    tick(renderer) {
        if (!renderer || !renderer.__rrLateShaderChecks || !renderer.info || !renderer.info.programs) return;
        const frame = typeof Graphics !== "undefined" && Graphics ? Graphics.frameCount : 0;
        if (frame === this._frame) return;
        this._frame = frame;
        const programs = renderer.info.programs, now = typeof performance !== "undefined" ? performance.now() : Date.now();
        const state = renderer.__rrLateChecks || (renderer.__rrLateChecks = { length: -1, waiting: [], known: new WeakSet() });
        if (programs.length !== state.length) {
            state.length = programs.length;
            for (const program of programs) if (!state.known.has(program)) { state.known.add(program); state.waiting.push({ program, at: now }); }
        }
        // Never barge into active background shader compilation with synchronous gl.getProgramParameter checks.
        const W = Reactor3D.ShaderWarmup;
        if (W && W._inFlight > 0) return;
        let checked = 0, scanned = 0, limit = state.waiting.length;
        while (checked < this.PER_FRAME && scanned < limit && state.waiting.length && now - state.waiting[0].at >= this.DELAY_MS) {
            const item = state.waiting.shift();
            scanned++;
            const prog = item.program;
            // If KHR_parallel_shader_compile says the program is still compiling, wait instead of forcing a sync link stall.
            if (prog && typeof prog.isReady === "function" && !prog.isReady()) {
                item.at = now;
                state.waiting.push(item);
                continue;
            }
            this.check(renderer, prog);
            checked++;
        }
    },
    /** Whether `program` linked; one that did not is reported (true), with its log. */
    check(renderer, program) {
        const gl = renderer.getContext && renderer.getContext();
        if (!gl || !program || !program.program || (gl.isContextLost && gl.isContextLost())) return false;
        try {
            if (gl.getProgramParameter(program.program, gl.LINK_STATUS) !== false) return false;
            console.error("Reactor3D: a shader did not build. Material: " + (program.name || "?") + " (" + (program.type || "?") + ")\n"
                + String(gl.getProgramInfoLog(program.program) || "").trim()
                + "\nSet Reactor3D.checkShaderErrors = true before the map for three's full report.");
            return true;
        } catch (error) { return false; }
    }
};

/**
 * Retain compiled WebGLPrograms across scene/map/battle transitions so disposing a map's materials
 * when entering a battle or transferring maps does not evict and destroy compiled GPU shaders
 * (`usedTimes` hitting 0 in Three.js `releaseProgram`), only to recompile the exact same shaders
 * one frame later in the next scene. Bounded per renderer to `MAX_PINNED` programs (~1–2 MB total).
 */
Reactor3D.ProgramCache = {
    enabled: true,
    MAX_PINNED: 256,
    _renderers: new WeakMap(),
    keep(renderer) {
        if (!this.enabled || !renderer || !renderer.info || !renderer.info.programs) return;
        const programs = renderer.info.programs;
        const len = programs.length;
        let st = this._renderers.get(renderer);
        if (!st) this._renderers.set(renderer, st = { len: -1, pinned: 0 });
        if (len === st.len) return;
        st.len = len;
        if (st.pinned >= this.MAX_PINNED) return;
        for (let i = 0; i < len && st.pinned < this.MAX_PINNED; i++) {
            const p = programs[i];
            if (p && !p.__rrPinned && typeof p.usedTimes === "number") {
                p.__rrPinned = true;
                p.usedTimes++;
                st.pinned++;
            }
        }
    }
};

/**
 * three sorts every render's lists with comparators that hand back the
 * difference of two depths: a number with a fraction, which the sort takes
 * as a new heap object each comparison (15 KB a frame on North Haven).
 * These put every pair in the same order (the sign of the same difference,
 * a NaN as equal) and answer -1, 0 or 1. `enabled = false` before the
 * viewport is made keeps three's own.
 */
Reactor3D.IntegerSort = {
    enabled: true,
    /**
     * Draws that share a shader program go together (`byProgram`), then by material, then near to far. three's own
     * order is by material id: a built character's 27 materials, made together, use a dozen programs between them,
     * and a square of such characters switched program on 890 of its 1,250 draws a frame, each switch sending the
     * program's uniforms (the lights' arrays among them) again. The program is the one three last drew the material
     * with; a material not drawn yet has none and sorts first.
     */
    byProgram: true,
    _renderer: null,
    programOf(material) {
        const renderer = Reactor3D.IntegerSort._renderer;
        if (!renderer || !material) return 0;
        const props = renderer.properties.get(material), program = props && props.currentProgram;
        return program ? program.id : 0;
    },
    /** three's painterSortStable, with the program first (`byProgram`). */
    opaque(a, b) {
        let d;
        const sort = Reactor3D.IntegerSort;
        if (a.groupOrder !== b.groupOrder) d = a.groupOrder - b.groupOrder;
        else if (a.renderOrder !== b.renderOrder) d = a.renderOrder - b.renderOrder;
        else if (sort.byProgram && a.material !== b.material && (d = sort.programOf(a.material) - sort.programOf(b.material)) !== 0) { /* d is the programs' order */ }
        else if (a.material.id !== b.material.id) d = a.material.id - b.material.id;
        else if (a.materialVariant !== b.materialVariant) d = a.materialVariant - b.materialVariant;
        else if (a.z !== b.z) d = a.z - b.z;
        else d = a.id - b.id;
        return d < 0 ? -1 : d > 0 ? 1 : 0;
    },
    /** three's reversePainterSortStable. */
    transparent(a, b) {
        let d;
        if (a.groupOrder !== b.groupOrder) d = a.groupOrder - b.groupOrder;
        else if (a.renderOrder !== b.renderOrder) d = a.renderOrder - b.renderOrder;
        else if (a.z !== b.z) d = b.z - a.z;
        else d = a.id - b.id;
        return d < 0 ? -1 : d > 0 ? 1 : 0;
    },
    install(renderer) {
        if (!this.enabled || !renderer || typeof renderer.setOpaqueSort !== "function" || typeof renderer.setTransparentSort !== "function") return;
        this._renderer = renderer;
        renderer.setOpaqueSort(this.opaque);
        renderer.setTransparentSort(this.transparent);
    }
};

Reactor3D.Viewport.prototype._initializeShared = function() {
    const pixi = Graphics._app.renderer;
    this._pixi = pixi;
    this._canvas = null;
    this._targets = Object.create(null);
    this._passTextures = Object.create(null);
    this._width = 0;
    this._height = 0;
    this._scale = Math.min(1, Math.max(0.25, Reactor3D.renderScale || 1));
    // PIXI leaves its unpack flags (flip Y, premultiply alpha) set on the
    // context; three's state setup uploads empty 3D textures, which WebGL
    // rejects under those flags. Clear them for the handover; three tracks
    // them itself from here and PIXI re-sets its own on its next upload.
    Reactor3D.clearUnpackState(pixi.gl);
    this._renderer = new THREE.WebGLRenderer({
        canvas: pixi.canvas || Graphics._canvas,
        context: pixi.gl,
        // The targets carry the multisampling; the context's own setting is
        // PIXI's business.
        antialias: false,
        alpha: true,
        premultipliedAlpha: true
    });
    this._renderer.setPixelRatio(1);
    this._renderer.setClearColor(0x000000, 0);
    Reactor3D.setShaderErrorChecks(this._renderer);
    Reactor3D.IntegerSort.install(this._renderer);
    // three's constructor set the context to its own defaults behind PIXI's
    // back; PIXI's state cache must not believe otherwise.
    this._resetPixi();
    this.resize();
    this._shared = true;
    Reactor3D.watchContextRestore(pixi.canvas || Graphics._canvas);
};

/**
 * Counts the times the game canvas's WebGL context has come back after a
 * loss (a GPU reset, driver update or sleep). three rebuilds its own GL
 * objects on restore; whatever PIXI sampled from three's textures, and
 * whatever was drawn once and kept, is rebuilt when this changes.
 */
Reactor3D.contextGeneration = 0;
/** Called after the 3D state is rebuilt on a restored context (a battle room rebuilds itself). */
Reactor3D.contextRestoredHandlers = [];

Reactor3D.watchContextRestore = function(canvas) {
    if (!canvas || typeof canvas.addEventListener !== "function" || canvas.__rrRestoreWatched) return;
    canvas.__rrRestoreWatched = true;
    canvas.addEventListener("webglcontextlost", event => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (this.ShaderWarmup && typeof this.ShaderWarmup.onContextLost === "function") this.ShaderWarmup.onContextLost();
    });
    canvas.addEventListener("webglcontextrestored", () => this.onContextRestored());
};

Reactor3D.onContextRestored = function() {
    this.contextGeneration++;
    const viewport = this._viewport;
    if (viewport && viewport.isShared()) {
        viewport._disposeTargets(true);
        viewport._generation++;
        try { viewport._resetPixi(); } catch (e) { /* non-fatal */ }
    }
    if (this.ShaderWarmup && typeof this.ShaderWarmup.onContextRestored === "function") this.ShaderWarmup.onContextRestored();
    this._colourViews = new WeakMap();
    if (this.HalfHaze) {
        if (this.HalfHaze._target) { try { this.HalfHaze._target.dispose(); } catch (e) {} this.HalfHaze._target = null; }
        if (this.HalfHaze._depth) { try { this.HalfHaze._depth.dispose(); } catch (e) {} this.HalfHaze._depth = null; }
    }
    if (this.HalfLight) {
        if (this.HalfLight._target) { try { this.HalfLight._target.dispose(); } catch (e) {} this.HalfLight._target = null; }
        if (this.HalfLight._albedos) {
            for (const depth of Array.from(this.HalfLight._albedos.keys())) {
                try { this.HalfLight.releaseAlbedo(depth); } catch (e) {}
            }
        }
    }
    if (this.SharpUpscale) this.SharpUpscale._pixiPrograms = {};
    if (this.SceneUniformBlock && viewport && viewport._renderer && viewport._renderer.__rrSceneBlock) {
        const sb = viewport._renderer.__rrSceneBlock;
        sb.buffer = null; sb.verified = false; sb.programs = null;
    }
    if (this.LightGrid) {
        this.LightGrid._cells = new WeakMap();
        if (this._lightUniforms && this._lightUniforms.rrLightGrid && this._lightUniforms.rrLightGrid.value) {
            this._lightUniforms.rrLightGrid.value.needsUpdate = true;
        }
    }
    if (this.DepthFirst && this.DepthFirst._materials) {
        for (const m of this.DepthFirst._materials.values()) { try { m.dispose(); } catch (e) {} }
        this.DepthFirst._materials.clear();
    }
    if (this.Shadows) {
        if (typeof this.Shadows.disposeSlots === "function") this.Shadows.disposeSlots();
        if (typeof this.Shadows.invalidate === "function") this.Shadows.invalidate();
    }
    if (this.Reflections && typeof this.Reflections.reset === "function") {
        if (this.Reflections._target) { try { this.Reflections._target.dispose(); } catch (e) {} this.Reflections._target = null; }
        this.Reflections.reset();
    }
    if (this.LightVolume && typeof this.LightVolume.reset === "function") {
        try { this.LightVolume.reset(); } catch (e) { /* non-fatal */ }
    }
    if (this.StillCrowd && this.StillCrowd._pools) {
        for (const pool of this.StillCrowd._pools.values()) pool.sent = false;
    }
    if (this.CasterCrowd) {
        if (this.CasterCrowd._pools) this.CasterCrowd._pools.clear();
        this.CasterCrowd._pending = null;
        const gl = viewport && viewport._renderer && viewport._renderer.getContext ? viewport._renderer.getContext() : null;
        if (gl) gl.__rrCrowdDraw = false;
    }
    // The GPU timer's queries died with the old context and would never answer: waiting on the first of
    // them, it read nothing again. It starts over (the context is the same object, so it is told here).
    const clock = this.Quality && this.Quality.GpuClock;
    if (clock) { clock._gl = null; clock._ext = null; clock._open = null; clock._pending.length = 0; clock._sum = 0; clock._count = 0; }
    // In-scene effects end first: a handle must not outlive its native context.
    const scene = this.EffekseerScene;
    if (scene && Array.isArray(scene._live)) {
        for (const owner of new Set(scene._live.map(play => play.scene))) scene.stopScene(owner);
    }
    const effects = this.GpuEffects;
    if (effects && effects._runtime) {
        for (const entry of Array.from(effects._runtime.values())) effects.release(entry);
    }
    for (const handler of this.contextRestoredHandlers) {
        try { handler(); } catch (error) { console.error("Reactor3D: context restore handler failed:", error); }
    }
};

Reactor3D.Viewport.prototype._teardownShared = function() {
    this._disposeTargets(true);
    if (this._renderer) {
        try { this._renderer.dispose(); } catch (e) { /* nothing to do */ }
    }
    this._renderer = null;
    this._pixi = null;
    this._shared = false;
};

Reactor3D.Viewport.prototype.isShared = function() {
    return !!this._shared;
};

/** The resolution the passes render at, relative to the screen. */
Reactor3D.Viewport.prototype.scale = function() {
    return this._scale || 1;
};

/** Change the pass resolution; the targets and their sprites rebuild. */
Reactor3D.Viewport.prototype.setRenderScale = function(scale) {
    const next = Math.min(1, Math.max(0.25, Number(scale) || 1));
    if (this._webgpu) {
        if (Math.abs(next - this._scale) < 0.001) return;
        this._scale = next;
        this.resize();
        return;
    }
    if (!this._shared || Math.abs(next - this._scale) < 0.001) return;
    this._scale = next;
    this._disposeTargets();
    this._generation++;
};

/**
 * Target pixel size for the passes at the current scale. The canvas pixel
 * ratio rides along so an enlarged game (fullscreen) renders its 3D at the
 * pixels actually on screen instead of upscaling a game-sized pass.
 */
Reactor3D.Viewport.prototype.targetSize = function(scale = this._scale) {
    const ratio = this.passPixelRatio();
    return {
        width: Math.max(1, Math.round(this._width * scale * ratio)),
        height: Math.max(1, Math.round(this._height * scale * ratio))
    };
};

/** Whether the passes are drawn smaller and enlarged by the sharpening upscale (`Reactor3D.SharpUpscale`). */
Reactor3D.Viewport.prototype.upscaled = function() {
    return this._scale < 0.999 && !!(Reactor3D.SharpUpscale && Reactor3D.SharpUpscale.enabled);
};

/**
 * Backing pixels per game pixel the passes draw at: the canvas's, capped
 * by `maxPassPixelRatio`. The cap holds at every enlargement, whole-number
 * or not: at 1.5x nearest-neighbour doubles every other pixel, and the
 * owner judged that sharper and better on a model than any smoothed
 * enlargement - "just like resizing an image in Photoshop".
 */
Reactor3D.Viewport.prototype.passPixelRatio = function() {
    const canvas = typeof Graphics !== "undefined" && Graphics.canvasPixelRatio
        ? Graphics.canvasPixelRatio() : 1;
    const cap = Reactor3D.maxPassPixelRatio;
    return cap > 0 ? Math.min(canvas, cap) : canvas;
};

/** Whether the passes are drawn smaller than the canvas and enlarged into it. */
Reactor3D.Viewport.prototype.passEnlarged = function() {
    const canvas = typeof Graphics !== "undefined" && Graphics.canvasPixelRatio
        ? Graphics.canvasPixelRatio() : 1;
    return this.passPixelRatio() < canvas - 0.001;
};

/**
 * Once per game frame: measure the interval since the last frame and let
 * the controller move the scale. A manual scale (controller off) is applied
 * here too, so a script can set `Reactor3D.renderScale` at any time.
 */
Reactor3D.Viewport.prototype._trackFrame = function() {
    const frame = typeof Graphics !== "undefined" && Number.isFinite(Graphics.frameCount)
        ? Graphics.frameCount : this._renderCount;
    if (frame === this._trackedFrame) return;
    this._trackedFrame = frame;
    this._reapOwed();
    if (!Reactor3D.adaptiveResolution) {
        this.setRenderScale(Reactor3D.Quality.viewScale());
        return;
    }
    const now = performance.now();
    const stats = this._stats || (this._stats = { last: 0, ema: 0, since: 0, cooldown: 0 });
    if (stats.last) {
        const interval = now - stats.last;
        // A frame that took over a second is a stall, not a frame rate.
        if (interval > 1 && interval < 1000) {
            stats.ema = stats.ema ? stats.ema * 0.9 + interval * 0.1 : interval;
            stats.since++;
        }
    }
    stats.last = now;
    if (stats.cooldown > 0) {
        stats.cooldown--;
        return;
    }
    if (stats.since < 60) return;
    const ceiling = Math.min(1, Math.max(Reactor3D.minRenderScale, Reactor3D.renderScale || 1));
    const next = Reactor3D.adaptScale(stats, this._scale, ceiling, Reactor3D.minRenderScale);
    // Dropping acts within a second; climbing back wants five calm ones.
    if (next < this._scale || (next > this._scale && stats.since >= 300)) {
        this.setRenderScale(next);
        stats.cooldown = 120;
        stats.since = 0;
    }
};

/** Bumps whenever the pass textures are replaced (a resize); sprites holding an older one rebuild. */
Reactor3D.Viewport.prototype.generation = function() {
    return this._generation || 0;
};

/**
 * `final`: the view is going (torn down, destroyed, its context lost) and will not draw again, so the old passes
 * go two refreshes from now. Otherwise (a new render scale, a resize) they go once the view has drawn in two more
 * game frames (`_reapOwed`, from `_trackFrame`): the pass sprites take the new textures when the map is next
 * drawn, and refreshes can pass before that with the old ones still composited (a fast screen between updates, a
 * game held still). Counted in refreshes, a scale changed while nothing drew destroyed a texture the composite's
 * mesh still held, and PIXI stopped the game on it ("Cannot read properties of null (reading 'alphaMode')",
 * 2026-11-10, a probe that froze the updates and changed the scale).
 */
Reactor3D.Viewport.prototype._disposeTargets = function(final) {
    const targets = this._targets || {};
    const passTextures = this._passTextures || {};
    this._targets = Object.create(null);
    this._passTextures = Object.create(null);
    const pixi = this._pixi;
    const reap = () => {
        for (const slot of Object.keys(targets)) {
            try { targets[slot].dispose(); } catch (e) { /* already gone */ }
        }
        for (const slot of Object.keys(passTextures)) {
            const entry = passTextures[slot];
            // PIXI never created the GL texture, so it must not delete it
            // either: the entry is dropped before the source is destroyed.
            if (entry && entry.source && pixi) delete entry.source._gpuData[pixi.uid];
            try { entry.texture.destroy(true); } catch (e) { /* already gone */ }
        }
    };
    // The pass sprites rebuild off the generation on their next update; a
    // render can land between this dispose (a resize event) and that
    // rebuild, and a sprite holding a destroyed texture is skipped — the
    // ground blinks out for a frame and the compat guard logs a leak that
    // is not one. Two frames from now nothing references the old passes.
    const later = typeof requestAnimationFrame === "function" ? () => requestAnimationFrame(function() { requestAnimationFrame(reap); }) : reap;
    const owed = this._owedReaps || (this._owedReaps = []);
    if (final || typeof requestAnimationFrame !== "function") {
        // What a change of scale left waiting goes with it.
        for (const entry of owed.splice(0)) entry.later();
        later();
    } else owed.push({ later, frames: 2 });
};

/** Once a game frame the view draws in: the passes a change of scale or size replaced, two such frames ago, are let go. */
Reactor3D.Viewport.prototype._reapOwed = function() {
    const owed = this._owedReaps;
    if (!owed || !owed.length) return;
    for (let i = owed.length - 1; i >= 0; i--) if (--owed[i].frames <= 0) owed.splice(i, 1)[0].later();
};

Reactor3D.Viewport.prototype._target = function(slot) {
    const existing = this._targets[slot];
    if (existing) return existing;
    // Upscaled, what PIXI shows is full size and the pass is drawn into a
    // smaller work target (`_workTarget`); otherwise PIXI enlarges the pass.
    const full = this.upscaled();
    const size = this.targetSize(full ? 1 : this._scale);
    const target = this.createTarget(size.width, size.height, full ? 1 : this._scale, full ? { samples: 0 } : undefined);
    this._targets[slot] = target;
    return target;
};

/** The smaller target an upscaled pass is drawn into. */
Reactor3D.Viewport.prototype._workTarget = function(slot) {
    const key = "work:" + slot;
    const existing = this._targets[key];
    if (existing) return existing;
    const size = this.targetSize();
    const target = this.createTarget(size.width, size.height, this._scale, { linear: true });
    this._targets[key] = target;
    return target;
};

Reactor3D.Viewport.prototype.pixi = function() {
    return this._pixi || null;
};

/** The GL texture three renders `target` into, once it has been allocated. */
Reactor3D.Viewport.prototype.targetHandle = function(target) {
    const props = this._renderer && this._renderer.properties.get(target.texture);
    return (props && props.__webglTexture) || null;
};

/**
 * Whether the game in play is short of its frames, from the time between the world's last frames (a running
 * average). Asked by work that runs on other threads and can wait (Reactor3D.rockWorkerPool): on a processor of
 * four cores, three meshers at full load beside the game took the cores its own threads run on, and everything on
 * the main thread, the 2D layer included, cost 1.7 times as much for the ten seconds they worked (the game's
 * process at 3.5 to 4.7 threads, 30 to 43 world frames a second after a door to Open Road: Forest; with one
 * mesher 45 to 54; the Iris Xe laptop, 2026-11-11). Not counted under a fade or while a map loads: nobody sees
 * those frames, and the work should finish then as fast as the machine allows.
 */
Reactor3D.FramePressure = {
    /** Off: never short, and every worker is used as before. */
    enabled: true,
    /** Short when the average frame is this many times the frame asked for (`Quality.wantedPerSecond`). */
    SHORT: 1.15,
    /** A gap longer than this between two frames is not a frame (a pause, a menu, a load). */
    GAP_MS: 250,
    /** With no frame for this long, nothing is known: not short. */
    STALE_MS: 500,
    _last: 0,
    _average: 0,
    now() { return typeof performance !== "undefined" ? performance.now() : Date.now(); },
    /** A frame of the world drawn (Spriteset_Map.drawReactor3D). */
    frame() {
        const now = this.now(), last = this._last;
        // Under the black of a fade the worlds past the border are built several parts a frame: long by design.
        if (Reactor3D.Neighbors && Reactor3D.Neighbors._dark) { this._last = 0; this._average = 0; return; }
        this._last = now;
        if (!last || now - last > this.GAP_MS) return;
        this._average = this._average ? this._average + (now - last - this._average) * 0.1 : now - last;
    },
    short() {
        if (!this.enabled || !this._average || !this._last || this.now() - this._last > this.STALE_MS) return false;
        const quality = Reactor3D.Quality, wanted = quality && quality.wantedPerSecond ? quality.wantedPerSecond() : 60;
        return this._average > this.SHORT * 1000 / (wanted > 0 ? wanted : 60);
    },
};

/** Draw a scene into a target, each side forgetting what the other did to the context. */
/**
 * Index-only levels for dense rigid models, prepared by one lazy worker.
 * The camera chooses a subpixel error estimate. Close views, unsupported or
 * changing geometry and worker failures use the full mesh. Only the colour
 * draw swaps geometry: collision, animation and shadow maps see the original.
 */
Reactor3D.GeometryDetail = {
    enabled: true,
    /**
     * Whether the worker keeps a mesh's levels between sessions (IndexedDB in the game's profile, by a hash of the
     * mesh; libs/reactor_geometry_worker.js) and reads them back instead of working them out again. False: worked
     * out every session, as before.
     */
    KEEP_LEVELS: true,
    /**
     * Whether the worker hands back each level, and the whole mesh as a first level of its own, with its triangles in
     * vertex cache order (reactor_geometry_worker.js `cacheOrder`). False: the levels in the simplifier's order and
     * the mesh drawn as loaded, as before.
     */
    CACHE_ORDER: true,
    // A pixel: beside 0.35 on the start map only single texels on the
    // characters moved (a mean difference of 0.09 of a level), for 0.85 ms
    // of an integrated GPU's frame.
    pixelError: 1,
    /** The most pixels of error a level made across texture seams is drawn at, in `pixelError`s, whatever a Quality level allows the others (`begin`). */
    LOOSE_DETAIL: 1,
    _states: new WeakMap(),
    _queue: [],
    _serial: 0,
    _workers: null,
    _workerBusy: null,
    /** Parallel geometry-simplification workers (1 on low-memory devices, up to 3 on multi-core CPUs). */
    poolSize() {
        if (typeof Reactor3D.lowMemory === "function" && Reactor3D.lowMemory()) return 1;
        const cores = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
        return Math.max(1, Math.min(3, Math.floor(cores / 2)));
    },
    /** Bumped whenever a geometry's levels arrive (what a shadow costs changes). */
    levelsReady: 0,
    // A skinned body is simplified too: only its index changes, so the skin
    // (bones, weights) is the one it had, and its weights ride along as an
    // attribute so no edge collapses across a joint. Skinning is paid per
    // vertex in every pass, so a smaller character already qualifies.
    skinned: true,
    // 3,000 triangles and up universally: multi-part models (cars, jets, buildings, characters) typically split
    // 40-60k triangles across 10-13 submeshes of 3-6k triangles each. Lean submeshes (< 30k indices) and rigid
    // cutout props only use seam-preserving levels (`noLoose`) so UV seams stay razor sharp on all GPUs.
    SKINNED_MIN_INDICES: 9000,
    MIN_INDICES: 9000,
    /** Lower index threshold on weak GPUs for rigid props and skinned submeshes (3k tris). */
    WEAK_MIN_INDICES: 9000,
    WEAK_SKINNED_MIN_INDICES: 9000,
    minIndices(skinned) {
        if (Reactor3D.tier && Reactor3D.tier() === "weak") {
            const w = skinned ? this.WEAK_SKINNED_MIN_INDICES : this.WEAK_MIN_INDICES;
            if (w > 0) return w;
        }
        return skinned ? this.SKINNED_MIN_INDICES : this.MIN_INDICES;
    },
    /**
     * A weak GPU always takes the levels. Any other takes them once a scene's last draw passed
     * HEAVY_TRIANGLES: sub-pixel-exact (pixelError = 1) LODs kick in on busy maps across discrete
     * GPUs as well, cutting multi-million-triangle draws with zero perceptible silhouette change.
     */
    HEAVY_TRIANGLES: 500000,
    wanted(scene) {
        // Or once a Quality level allows more error than the levels' own pixel.
        return Reactor3D.tier() === 'weak' || (scene?.userData?.rrDrawnTriangles || 0) > this.HEAVY_TRIANGLES || Reactor3D.Quality.detail() > 1;
    },
    /**
     * A skinned body with shapes (a built character's face and body, 20 to 30k triangles with 24 to 28 shapes) takes
     * levels while its shapes are at rest: a level is an index list over the same vertices without the shapes, which
     * is the mesh's own rest. Any shape in use (a word, a smile, a blink) and it is drawn whole for as long (`begin`).
     * A level carries no shapes: three keeps a texture of a geometry's shapes per geometry, 13 MB for a 15k-vertex
     * body with 28 shapes, once more for every level drawn. Picked by the same pixel error as any level: a face near
     * the camera is drawn whole. False: shaped meshes are only put in cache order (`orderable`), as before.
     * (Owner, 2026-12-06: a street of built villagers on the Iris Xe; each drew 87k triangles, 22k of them its body.)
     */
    SHAPED_LEVELS: true,
    /** Whether a mesh's shapes are all at rest (or it has none): a level, which has none, then draws it as it is. */
    shapesAtRest(object) {
        const influences = object.morphTargetInfluences;
        if (!influences) return true;
        for (let i = 0; i < influences.length; i++) if (influences[i] !== 0) return false;
        return true;
    },
    /**
     * Cut-out hair on a skinned body (a built character's cards, 10-18k triangles) takes levels: the levels keep the
     * picture's seams, and the cards' rows of segments are what goes. Other cut-out meshes (leaves, lace) stay whole.
     */
    CUTOUT_LEVELS: true,
    eligible(object, srcGeo, allowInstanced) {
        const g = srcGeo || object.geometry, m = object.material;
        const skinned = !!object.isSkinnedMesh;
        if (skinned && (!this.skinned || object.userData.rrNoDetail)) return false;
        if (!(object.isMesh && (allowInstanced || !object.isInstancedMesh)
            && g?.index?.count >= this.minIndices(skinned) && !g.groups.length
            && g.drawRange.start === 0 && g.drawRange.count >= g.index.count
            && (m?.isMeshBasicMaterial || m?.isMeshBasicNodeMaterial) && m.__reactorModel && !m.transparent && (!m.alphaTest || this.CUTOUT_LEVELS) && !m.envMap
            && !m.__reactorBillboard && g.attributes && g.attributes.position && !g.attributes.position.isInterleavedBufferAttribute
            && g.attributes.position.array instanceof Float32Array)) return false;
        // Asked of every mesh each draw: the attribute names are read in place, nothing is made.
        const morphs = g.morphAttributes;
        if (morphs && !(skinned && this.SHAPED_LEVELS)) for (const k in morphs) if (morphs[k] && morphs[k].length) return false;
        for (const k in g.attributes) if (!this.detailAttribute(k, skinned)) return false;
        return true;
    },
    /**
     * An attribute a level of detail keeps as it is: position, normal, tangent, uv, uv1…, color (and a skin's),
     * and a built character's part row (`rrLayer`, LayeredParts), which the simplifier weighs so no edge
     * collapses from one part into another.
     */
    /** Opt-in: skinned clothing meshes carrying ClothChains attributes (`rrCloth`, `rrClear`). Off by default because simplifying a coat independently from the body underneath lets limbs poke through simplified chords. */
    CLOTH_LEVELS: false,
    detailAttribute(k, skinned) {
        if (k === "position" || k === "normal" || k === "tangent" || k === "color" || k === "uv" || k === "rrLayer") return true;
        // (A hair card's direction, per vertex, for its sheen: carried as the other vertex data is.)
        if (skinned && (k === "skinIndex" || k === "skinWeight" || k === "rrHairDir" || k === "rrCover"
            || (this.CLOTH_LEVELS && (k === "rrCloth" || k === "rrClear")))) return true;
        if (k.length < 3 || k.charCodeAt(0) !== 117 || k.charCodeAt(1) !== 118) return false;
        for (let i = 2; i < k.length; i++) { const c = k.charCodeAt(i); if (c < 48 || c > 57) return false; }
        return true;
    },
    signature(g) {
        return [g.index, g.index.version, ...Object.entries(g.attributes).flatMap(([k, a]) => [k, a, a.version, a.data?.version, a.count])];
    },
    fresh(state) {
        // A released instance's carved part has given its index back while it waited in the queue.
        if (state.dead || !state.source.index) return false;
        // The signature compared in place (asked each draw for every simplified mesh).
        const g = state.source, s = state.signature;
        if (s[0] !== g.index || s[1] !== g.index.version) return false;
        let i = 2;
        for (const k in g.attributes) {
            const a = g.attributes[k];
            if (s[i] !== k || s[i + 1] !== a || s[i + 2] !== a.version || s[i + 3] !== a.data?.version || s[i + 4] !== a.count) return false;
            i += 5;
        }
        return i === s.length;
    },
    release(state) {
        state.dead = true;
        for (const level of state.levels) {
            // Detach shared vertex attributes before disposing so Three.js WebGPU's Geometries.onDispose
            // only frees this level's own index buffer and NEVER deletes the source geometry's GPU vertex buffers.
            level.geometry.attributes = {};
            level.geometry.dispose();
            if (level.compact) { level.compact.dispose(); level.compact = null; }
        }
        state.levels.length = 0;
        for (const [g, onDispose] of state.users) { g.removeEventListener('dispose', onDispose); if (this._states.get(g) === state) this._states.delete(g); }
        state.users.clear();
    },
    // Instances of one model may each wear a geometry of their own over the same buffers (a rig's finger
    // skin, reactor_3d_models.js fingerSkinnedGeometry). Their levels would be the same index lists worked
    // out once per instance and kept once per instance, so geometries with the same buffers share one state.
    _twins: new WeakMap(),
    join(state, g) {
        const onDispose = () => this.leave(state, g);
        state.users.set(g, onDispose);
        g.addEventListener('dispose', onDispose);
        this._states.set(g, state);
    },
    /** A geometry stops using a state; the last one out frees the levels. */
    leave(state, g) {
        const onDispose = state.users.get(g);
        if (onDispose) { g.removeEventListener('dispose', onDispose); state.users.delete(g); }
        if (this._states.get(g) === state) this._states.delete(g);
        if (!state.users.size) return this.release(state);
        if (state.source === g) state.source = state.users.keys().next().value;
    },
    state(g, priority) {
        let state = this._states.get(g);
        if (state && this.fresh(state)) {
            if (priority > (state.priority || 0)) state.priority = priority;
            return state;
        }
        if (state) this.leave(state, g);
        const signature = this.signature(g);
        let twins = this._twins.get(g.index);
        if (!twins) this._twins.set(g.index, twins = []);
        for (let i = twins.length - 1; i >= 0; i--) if (twins[i].dead) twins.splice(i, 1);
        state = twins.find(other => other.signature.length === signature.length && other.signature.every((v, i) => v === signature[i]) && this.fresh(other));
        if (state) {
            if (priority > (state.priority || 0)) state.priority = priority;
            this.join(state, g);
            return state;
        }
        const defaultPrio = (g.index ? g.index.count / 3 : 0);
        state = { source: g, signature, levels: [], id: ++this._serial, dead: false, users: new Map(), priority: Math.max(defaultPrio, priority || 0) };
        this.join(state, g);
        twins.push(state);
        // The index lists worked out for these buffers before (the model's last instance left and one came
        // back: a battle after a battle) are laid again at once, with no wait at full detail.
        const kept = this._kept.get(g.index);
        const known = kept && kept.find(entry => entry.signature.length === signature.length && entry.signature.every((v, i) => v === signature[i]));
        if (known) { this.lay(state, known.levels); return state; }
        this._queue.push(state);
        this.dispatch();
        return state;
    },
    _kept: new WeakMap(),
    /**
     * Whether a state has a level with fewer triangles than the mesh: its first may be the whole mesh in vertex cache
     * order (`whole`, the worker's `cacheOrder`), which is the mesh as it is for everything but the card's cache.
     */
    simplified(state) {
        if (!state || !state.levels) return false;
        for (const level of state.levels) if (!level.whole) return true;
        return false;
    },
    /**
     * A level drawn from vertex buffers of its own. A level is an index list over the whole mesh's buffers, and on the
     * Iris Xe laptop (OpenGL) a draw cost what its buffers held, not what it used: three rigid parts of 301k vertices
     * drawn at a 23.6k-triangle level took 308 to 521 µs of the card each, a body of 142k vertices at 15.7k triangles
     * 737; the same levels on buffers holding only their own vertices 188 to 191 and 316 (timed per draw, turn about,
     * the first Reactor room at Low, 2026-11-18). So a level the view picks, using under COMPACT_SHARE of a buffer of
     * COMPACT_MIN_VERTICES or more, is given its own: its vertices gathered a slice at a time (COMPACT_MS of a frame,
     * `pumpCompact`), drawn from the shared buffers until they are. Only a level drawn is copied: all of the first
     * room's levels at once were 4 million vertices. `COMPACT = false`: every level draws from the shared buffers.
     */
    COMPACT: true,
    COMPACT_SHARE: 0.6,
    COMPACT_MIN_VERTICES: 16384,
    /** On weak GPUs, compact simplified levels of smaller meshes (outfits, cloth) down to this vertex count; 0 keeps COMPACT_MIN_VERTICES. */
    COMPACT_WEAK_MIN_VERTICES: 4096,
    /** Simplified levels drop morph targets already (`SHAPED_LEVELS`), so compacting a shaped source's level is safe and cuts body vertex fetch dramatically. */
    COMPACT_SHAPED: true,
    COMPACT_MS: 0.7,
    _compactQueue: [],
    _compactFrame: -1,
    /** The geometry `level` of `state` is drawn with now: its own buffers once they are made, and asked for if it has none. */
    drawn(state, level) {
        if (level.compact) return level.compact;
        if (this.COMPACT && !level.whole && !level.compactAsked && !state.dead && state.source && state.source.attributes && state.source.attributes.position && level.geometry.index) {
            level.compactAsked = true;
            const source = state.source, count = source.attributes.position.count;
            const minVerts = this.COMPACT_WEAK_MIN_VERTICES > 0 && Reactor3D.tier && Reactor3D.tier() === "weak"
                ? Math.min(this.COMPACT_MIN_VERTICES, this.COMPACT_WEAK_MIN_VERTICES) : this.COMPACT_MIN_VERTICES;
            let plain = count >= minVerts && (this.COMPACT_SHAPED || !source.morphAttributes?.position?.length);
            for (const k in source.attributes) if (source.attributes[k].isInterleavedBufferAttribute) plain = false;
            if (plain) this._compactQueue.push({ state, level, step: 0, at: 0, n: 0 });
        }
        return level.geometry;
    },
    /** Levels' own buffers made a slice at a time, `ms` at most (once a frame). */
    pumpCompact(ms) {
        const queue = this._compactQueue;
        if (!queue.length) return;
        const frame = typeof Graphics !== "undefined" && Graphics ? Graphics.frameCount : 0;
        if (frame === this._compactFrame) return;
        this._compactFrame = frame;
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const t0 = clock();
        const unseen = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > t0);
        const FB = Reactor3D.FrameBudget;
        if (!unseen && ms === undefined && FB && !FB.canRun("geoCompact", 0.5)) return;
        const sliceMs = ms !== undefined ? ms : (unseen ? 3.0 : (FB ? FB.budgetFor("geoCompact", this.COMPACT_MS) : this.COMPACT_MS));
        const until = t0 + sliceMs;
        while (queue.length && clock() < until) {
            const job = queue[0], { state, level } = job;
            if (state.dead || !this.fresh(state) || !state.levels.includes(level)) { queue.shift(); continue; }
            const source = state.source, count = source.attributes.position.count, index = level.geometry.index.array;
            if (job.step === 0) {
                // The vertices the level uses, numbered in the order its triangles first use them.
                if (!job.map) {
                    let scratch = this._remapScratch;
                    if (!scratch || scratch.length < count) scratch = this._remapScratch = new Int32Array(Math.max(count, 16384));
                    scratch.fill(-1, 0, count);
                    job.map = scratch;
                    job.indices = new Uint32Array(index.length);
                }
                const map = job.map, out = job.indices, end = Math.min(index.length, job.at + 60000);
                let n = job.n;
                for (let i = job.at; i < end; i++) { const v = index[i]; let to = map[v]; if (to < 0) to = map[v] = n++; out[i] = to; }
                job.n = n; job.at = end;
                if (end < index.length) break;
                if (n > count * this.COMPACT_SHARE) { queue.shift(); continue; }
                job.keep = new Uint32Array(n);
                for (let v = 0; v < count; v++) if (map[v] >= 0) job.keep[map[v]] = v;
                job.map = null; job.step = 1; job.names = Object.keys(source.attributes); job.arrays = {}; job.name = 0; job.at = 0;
                continue;
            }
            if (job.step === 1) {
                // An attribute's values for those vertices, a slice at a time.
                if (job.name >= job.names.length) { job.step = 2; continue; }
                const attribute = source.attributes[job.names[job.name]], size = attribute.itemSize, from = attribute.array;
                const into = job.arrays[job.names[job.name]] || (job.arrays[job.names[job.name]] = new from.constructor(job.n * size));
                const keep = job.keep, end = Math.min(job.n, job.at + 20000);
                if (size === 3) {
                    for (let j = job.at; j < end; j++) { const o = keep[j] * 3, t = j * 3; into[t] = from[o]; into[t + 1] = from[o + 1]; into[t + 2] = from[o + 2]; }
                } else if (size === 2) {
                    for (let j = job.at; j < end; j++) { const o = keep[j] * 2, t = j * 2; into[t] = from[o]; into[t + 1] = from[o + 1]; }
                } else if (size === 4) {
                    for (let j = job.at; j < end; j++) { const o = keep[j] * 4, t = j * 4; into[t] = from[o]; into[t + 1] = from[o + 1]; into[t + 2] = from[o + 2]; into[t + 3] = from[o + 3]; }
                } else {
                    for (let j = job.at; j < end; j++) { const o = keep[j] * size, t = j * size; for (let k = 0; k < size; k++) into[t + k] = from[o + k]; }
                }
                job.at = end;
                if (end >= job.n) { job.name++; job.at = 0; }
                continue;
            }
            const g = new THREE.BufferGeometry();
            for (const name of job.names) { const a = source.attributes[name]; g.setAttribute(name, new THREE.BufferAttribute(job.arrays[name], a.itemSize, a.normalized)); }
            let idx = job.indices;
            if (job.n < 65536) {
                const len = idx.length, u16 = new Uint16Array(len);
                for (let i = 0; i < len; i++) u16[i] = idx[i];
                idx = u16;
            }
            g.setIndex(new THREE.BufferAttribute(idx, 1));
            g.boundingBox = level.geometry.boundingBox ? level.geometry.boundingBox.clone() : null;
            g.boundingSphere = level.geometry.boundingSphere ? level.geometry.boundingSphere.clone() : null;
            g.userData = Object.assign({}, level.geometry.userData, { rrCompact: true });
            level.compact = g;
            this.compacted = (this.compacted || 0) + 1;
            queue.shift();
        }
    },
    /** A state's levels from the worker's index lists: each shares the source's vertex buffers. */
    lay(state, levels) {
        const posCount = state.source && state.source.attributes && state.source.attributes.position ? state.source.attributes.position.count : 0;
        const useU16 = posCount > 0 && posCount < 65536;
        for (const level of levels) {
            const g = new THREE.BufferGeometry();
            // Sharing immutable vertex buffers avoids duplicating textures,
            // attributes, bone data or the authored GLB on disk.
            for (const [key, value] of Object.entries(state.source.attributes)) g.setAttribute(key, value);
            let idxArr = level.indices;
            if (useU16 && idxArr && !(idxArr instanceof Uint16Array)) {
                const u16 = new Uint16Array(idxArr.length);
                u16.set(idxArr);
                idxArr = u16;
            }
            g.setIndex(new THREE.BufferAttribute(idxArr, 1));
            g.userData.rrLodLevel = true;
            // (The whole mesh in vertex cache order is marked: what a probe or a later rule may tell from a simplified level.)
            if (level.whole) g.userData.rrWholeOrder = true;
            g.boundingBox = state.source.boundingBox?.clone() || null;
            g.boundingSphere = state.source.boundingSphere?.clone() || null;
            // `loose`: made across texture seams (the worker's Permissive levels); see `begin`.
            state.levels.push({ geometry: g, error: level.error, loose: level.loose === true, whole: level.whole === true });
        }
        this.levelsReady++;
    },
    /**
     * A mesh kept out of the levels by its shape keys (a built character's face and body, 20 to 30k triangles with 24
     * to 28 shapes) has its own triangle list put in vertex cache order instead, in place: its vertices, and so its
     * shapes, stay as they are. Opaque and cut-out meshes only (a see-through one blends in the order it is drawn).
     * Asked for as the view first meets the mesh (`begin`), worked out in the geometry worker between its other jobs.
     */
    ORDER_SHAPED: true,
    _orderQueue: [],
    orderable(object) {
        const g = object.geometry, m = object.material;
        if (!this.ORDER_SHAPED || this.CACHE_ORDER === false || !object.isMesh || object.isInstancedMesh || !g || !g.index) return false;
        if (g.userData.rrOrderAsked || g.index.count < this.minIndices(true) || g.groups.length || g.drawRange.start !== 0 || g.drawRange.count < g.index.count) return false;
        if (!m || Array.isArray(m) || m.transparent || !m.__reactorModel) return false;
        const shapes = g.morphAttributes; let shaped = false;
        for (const k in shapes) if (shapes[k] && shapes[k].length) shaped = true;
        return shaped;
    },
    askOrder(object) {
        const g = object.geometry;
        g.userData.rrOrderAsked = true;
        this._orderQueue.push({ order: true, geometry: g, index: g.index, version: g.index.version, id: ++this._serial });
        this.dispatch();
    },
    _ensurePool() {
        const size = this.poolSize();
        if (!this._workers) this._workers = [];
        if (!this._workerBusy) this._workerBusy = new Array(size).fill(null);
        while (this._workerBusy.length < size) this._workerBusy.push(null);
        const url = Reactor3D.workerUrl('reactor_geometry_worker.js');
        while (this._workers.length < size) {
            const slot = this._workers.length;
            const w = new Worker(url, { type: 'module', name: 'Reactor geometry #' + slot });
            w.onmessage = event => this.receive(event.data, slot);
            w.onerror = () => this.fail();
            w.onmessageerror = () => this.fail();
            this._workers.push(w);
        }
        this._worker = this._workers[0] || null;
        return this._workers;
    },
    _activeCount() {
        const wb = this._workerBusy;
        if (!wb) return 0;
        let n = 0;
        for (let i = 0; i < wb.length; i++) if (wb[i]) n++;
        return n;
    },
    _popHighestPriority() {
        const q = this._queue;
        if (!q.length) return null;
        let bestI = 0, bestP = q[0].priority || 0;
        for (let i = 1; i < q.length; i++) {
            const p = q[i].priority || 0;
            if (p > bestP) { bestP = p; bestI = i; }
        }
        return bestI === q.length - 1 ? q.pop() : q.splice(bestI, 1)[0];
    },
    _touchIdle() {
        Reactor3D.IdleWorkers.touch("geometry",
            () => this._activeCount() > 0 || this._queue.length > 0 || this._orderQueue.length > 0,
            () => {
                if (this._workers) {
                    for (let i = 0; i < this._workers.length; i++) {
                        try { this._workers[i].terminate(); } catch (_) {}
                    }
                    this._workers.length = 0;
                }
                if (this._workerBusy) this._workerBusy.fill(null);
                this._worker = null;
                this._busy = null;
            });
    },
    dispatch() {
        if (this._failed) return;
        const size = this.poolSize();
        if (!this._queue.length && !this._orderQueue.length) return;
        try {
            const pool = this._ensurePool();
            for (let slot = 0; slot < size; slot++) {
                if (this._workerBusy[slot]) continue;
                while (this._queue.length) {
                    const state = this._popHighestPriority();
                    if (!state || !this.fresh(state)) continue;
                    const g = state.source, positions = g.attributes.position.array.slice();
                    const indices = new Uint32Array(g.index.array);
                    const attributes = Object.entries(g.attributes).filter(([k]) => /^(uv\d*|color|skinWeight|rrLayer)$/.test(k));
                    const stride = attributes.reduce((n, [, a]) => n + a.itemSize, 0), count = g.attributes.position.count;
                    const packed = new Float32Array(count * stride);
                    // A column at a time, read straight from its array where it is plain (getComponent per value was
                    // most of the main thread's part of a model's arrival).
                    let offset = 0;
                    for (const [, a] of attributes) {
                        const sizeA = a.itemSize;
                        if (!a.isInterleavedBufferAttribute && !a.normalized) {
                            const source = a.array;
                            for (let v = 0; v < count; v++) { const at = v * stride + offset, from = v * sizeA; for (let c = 0; c < sizeA; c++) packed[at + c] = source[from + c]; }
                        } else for (let v = 0; v < count; v++) for (let c = 0; c < sizeA; c++) packed[v * stride + offset + c] = a.getComponent(v, c);
                        offset += sizeA;
                    }
                    this._workerBusy[slot] = state;
                    this._busy = state;
                    pool[slot].postMessage({ id: state.id, positions, indices, attributes: packed, stride,
                        weights: new Array(stride).fill(1), keep: this.KEEP_LEVELS, order: this.CACHE_ORDER !== false }, [positions.buffer, indices.buffer, packed.buffer]);
                    break;
                }
                if (!this._workerBusy[slot] && this._orderQueue.length) {
                    this.dispatchOrder(slot);
                }
            }
            this._touchIdle();
        } catch (error) { this.fail(); }
    },
    /** The next shaped mesh's triangle list to the worker (`orderable`), once no level is waiting. */
    dispatchOrder(slotArg) {
        const pool = this._ensurePool();
        const slot = slotArg !== undefined ? slotArg : this._workerBusy.indexOf(null);
        if (slot < 0 || this._workerBusy[slot]) return;
        while (this._orderQueue.length) {
            const job = this._orderQueue.shift();
            if (!job) continue;
            const g = job.geometry;
            if (g.index !== job.index || g.index.version !== job.version) continue;
            try {
                const indices = new Uint32Array(g.index.array);
                this._workerBusy[slot] = job;
                this._busy = job;
                pool[slot].postMessage({ id: job.id, orderOnly: true, indices, vertices: g.attributes.position.count }, [indices.buffer]);
                this._touchIdle();
            } catch (error) { this._workerBusy[slot] = null; }
            return;
        }
    },
    /** The first worker, made on first use. */
    worker() {
        return this._ensurePool()[0];
    },
    receive(message, slot) {
        const idx = slot !== undefined ? slot : 0;
        const state = this._workerBusy ? this._workerBusy[idx] : this._busy;
        if (this._workerBusy) this._workerBusy[idx] = null;
        this._busy = this._activeCount() > 0 ? this._workerBusy.find(Boolean) : null;
        if (!state || message.id !== state.id) return this.fail();
        const defer = () => {
            if (this._failed || (!this._queue.length && !this._orderQueue.length)) return;
            const unseen = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > (typeof performance !== "undefined" ? performance.now() : Date.now()));
            const urgent = this._queue.length > 0 && this._queue.some(q => (q.priority || 0) >= 25000);
            if (unseen || urgent || typeof setTimeout !== "function") { this.dispatch(); return; }
            if (this._dispatchTimer) return;
            this._dispatchTimer = setTimeout(() => { this._dispatchTimer = 0; this.dispatch(); }, 8);
        };
        if (state.order) {
            // A shaped mesh's triangles in cache order, laid into its own list if that list is still the one sent.
            const g = state.geometry, order = message.order;
            if (!message.error && order && g.index === state.index && g.index.version === state.version && order.length === g.index.array.length) {
                g.index.array.set(order); g.index.needsUpdate = true; g.userData.rrCacheOrdered = true;
                this.ordered = (this.ordered || 0) + 1;
            }
            return defer();
        }
        if (message.error) return this.fail();
        if (this.fresh(state)) {
            const index = state.source.index;
            let kept = this._kept.get(index);
            if (!kept) this._kept.set(index, kept = []);
            // One entry per version of the buffers; an older version's lists go.
            kept.length = 0;
            kept.push({ signature: state.signature, levels: message.levels });
            this.lay(state, message.levels);
        }
        defer();
    },
    fail() {
        this._failed = true;
        if (this._workers) {
            for (let i = 0; i < this._workers.length; i++) {
                try { this._workers[i].terminate(); } catch (_) {}
            }
            this._workers.length = 0;
        }
        if (this._workerBusy) this._workerBusy.fill(null);
        this._worker = null;
        this._busy = null;
        this._queue.length = 0;
    },
    /** Upper bound on scale, including sheared nonuniform parent transforms. */
    scaleBound(e) {
        const a = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
        const b = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
        const c = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
        const ab = Math.abs(e[0] * e[4] + e[1] * e[5] + e[2] * e[6]);
        const ac = Math.abs(e[0] * e[8] + e[1] * e[9] + e[2] * e[10]);
        const bc = Math.abs(e[4] * e[8] + e[5] * e[9] + e[6] * e[10]);
        return Math.sqrt(Math.max(a + ab + ac, b + ab + bc, c + ac + bc));
    },
    pixelsPerUnit(object, camera, height) {
        const g = object.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (object.isSkinnedMesh) return this.skinnedPixelsPerUnit(object, camera, height);
        const scale = this.scaleBound(object.matrixWorld.elements);
        const center = (this._center || (this._center = new THREE.Vector3())).copy(g.boundingSphere.center)
            .applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        const depth = camera.isPerspectiveCamera ? Math.max(camera.near, -center.z - g.boundingSphere.radius * scale) : 1;
        return height * 0.5 * Math.abs(camera.projectionMatrix.elements[5]) * scale / depth;
    },
    /**
     * A skin is not where its node's matrix says (see presetSkinnedBounds),
     * so its size on screen comes from the placed instance: where it stands
     * and its span, measured at the nearest the body can reach toward the
     * camera. Geometry units become world units by the span over the rest
     * geometry's diameter. No instance to measure: full detail.
     */
    skinnedPixelsPerUnit(object, camera, height) {
        let root = object;
        while (root && !(root.userData && root.userData.glbSize)) root = root.parent;
        if (!root || root.userData.rrNoCull) return Infinity;
        const span = Reactor3D.instanceSpan(root), radius = object.geometry.boundingSphere.radius;
        if (!(radius > 0) || !(span > 0)) return Infinity;
        // A view without perspective (a model drawn to its sprite on a flat map) shows a unit the same size
        // wherever it stands. It was given no levels at all there: 149,000 triangles into a 360-pixel picture.
        if (!camera.isPerspectiveCamera) return camera.isOrthographicCamera ? height * 0.5 * Math.abs(camera.projectionMatrix.elements[5]) * (span / (2 * radius)) : Infinity;
        const center = (this._center || (this._center = new THREE.Vector3())).setFromMatrixPosition(root.matrixWorld);
        center.y += span * 0.5;
        center.applyMatrix4(camera.matrixWorldInverse);
        const depth = Math.max(camera.near, this.skinnedDepth(object, camera, -center.z, span));
        return height * 0.5 * Math.abs(camera.projectionMatrix.elements[5]) * (span / (2 * radius)) / depth;
    },
    // How much of its span a body's surface may stand off its joints (shoulders, a chest, hair).
    SKINNED_FLESH: 0.2,
    /**
     * The nearest a skinned body comes to the camera, in view depth: its nearest joint, less its flesh.
     * A whole span off its middle (a body lying toward the camera) was the bound before, which kept every
     * character within a few tiles at full detail whatever its pose; the joints say where the body is.
     * No skeleton: that old bound.
     */
    skinnedDepth(object, camera, middle, span) {
        const bones = object.skeleton && object.skeleton.bones;
        if (!bones || !bones.length) return middle - span;
        const e = camera.matrixWorldInverse.elements;
        let nearest = middle;
        for (let i = 0; i < bones.length; i++) {
            const m = bones[i].matrixWorld.elements, depth = -(e[2] * m[12] + e[6] * m[13] + e[10] * m[14] + e[14]);
            if (depth < nearest) nearest = depth;
        }
        return nearest - span * this.SKINNED_FLESH;
    },
    /**
     * A shadow face holds a silhouette, 256 or 512 texels across a 90-degree
     * view, and the full model was skinned and rasterized into it: a 149k
     * triangle character, 488k triangle props, several times a frame for a
     * moving light. Each caster takes the coarsest level whose error, seen
     * from the light at the face's resolution, is under half a texel (half,
     * so a simpler caster never shades its own finer surface). Any tier.
     */
    SHADOW_TEXEL_ERROR: 0.5,
    /** Coarser silhouette tolerance in soft PCF shadow maps on weak GPUs (1.5 texels is visually indistinguishable under PCF while cutting rigid prop/building shadow triangles). */
    WEAK_SHADOW_TEXEL_ERROR: 1.5,
    silhouetteShadows: true,
    /** Within this distance (tiles) of the camera/focus, skinned casters use error-budgeted LOD instead of the coarsest silhouette so close character backs match their shadow mesh. */
    NEAR_SHADOW_DIST: 16,
    forShadow(roots, origin, size, near, far) {
        const swapped = [];
        if (!this.enabled || this._failed || !roots || typeof Worker === 'undefined' || !(this.SHADOW_TEXEL_ERROR > 0)) return swapped;
        const focal = size * 0.5, hasFar = Number.isFinite(far) && far > 0;
        for (const root of roots) {
            if (!root || !root.visible) continue;
            if (hasFar && root.userData && root.userData.glbSize && root.matrixWorld) {
                const e = root.matrixWorld.elements, reach = far + (Reactor3D.instanceSpan(root) || 1);
                const dx = e[12] - origin.x, dy = e[13] - origin.y, dz = e[14] - origin.z;
                if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
            }
            root.traverseVisible(object => {
                // Casters wear a depth material here, so the view's test (which
                // asks for the model's own material) cannot be asked again: the
                // levels the view already made for this geometry are the answer.
                const selected = this.shadowLevel(object, focal, near, origin, 0);
                if (!selected || selected === object.geometry) return;
                swapped.push([object, object.geometry]);
                object.geometry = selected;
            });
        }
        return swapped;
    },
    /**
     * The level a caster's mesh takes in a shadow face `focal` texels to
     * its half-width: seen from `origin`, or, without one, from `distance`
     * tiles away. Null: the mesh as it is.
     */
    shadowLevel(object, focal, near, origin, distance) {
        if (!object.isMesh || (object.isSkinnedMesh && (!this.skinned || object.userData.rrNoDetail))) return null;
        const state = this._states.get(object.geometry);
        if (!state || !state.levels.length || !this.fresh(state)) return null;
        // A character's shadow is its outline, not its surface: the
        // coarsest level (a fiftieth of a tile off, on the Demo's party)
        // wherever the light stands — except close to the camera/focus, where
        // coarse-LOD chord deviation against a LOD0 character causes triangular
        // self-shadow flicker on the character's back.
        if (object.isSkinnedMesh && this.silhouetteShadows) {
            const nearDist = this.NEAR_SHADOW_DIST || 0;
            let close = false;
            if (nearDist > 0) {
                const vp = Reactor3D._viewport, cam = vp && vp._camera;
                if (cam && cam.position && object.matrixWorld) {
                    const e = object.matrixWorld.elements;
                    const dx = e[12] - cam.position.x, dy = e[13] - cam.position.y, dz = e[14] - cam.position.z;
                    if (dx * dx + dy * dy + dz * dz < nearDist * nearDist) close = true;
                }
            }
            if (!close) return this.drawn(state, state.levels[state.levels.length - 1]);
        }
        const center = this._shadowCenter || (this._shadowCenter = new THREE.Vector3());
        let perUnit;
        if (object.isSkinnedMesh) {
            let owner = object;
            while (owner && !(owner.userData && owner.userData.glbSize)) owner = owner.parent;
            const radius = object.geometry.boundingSphere && object.geometry.boundingSphere.radius;
            if (!owner || owner.userData.rrNoCull || !(radius > 0)) return null;
            const span = Reactor3D.instanceSpan(owner);
            center.setFromMatrixPosition(owner.matrixWorld); center.y += span * 0.5;
            perUnit = focal * (span / (2 * radius)) / Math.max(near, (origin ? center.distanceTo(origin) : distance) - span);
        } else {
            const g = object.geometry;
            if (!g.boundingSphere) g.computeBoundingSphere();
            const scale = this.scaleBound(object.matrixWorld.elements);
            center.copy(g.boundingSphere.center).applyMatrix4(object.matrixWorld);
            perUnit = focal * scale / Math.max(near, (origin ? center.distanceTo(origin) : distance) - g.boundingSphere.radius * scale);
        }
        const maxTexel = (this.WEAK_SHADOW_TEXEL_ERROR > this.SHADOW_TEXEL_ERROR && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu())
            ? this.WEAK_SHADOW_TEXEL_ERROR : this.SHADOW_TEXEL_ERROR;
        let pick = null;
        for (const level of state.levels) if (level.error * perUnit <= maxTexel) pick = level;
        return pick ? this.drawn(state, pick) : null;
    },
    /** What a caster puts into one shadow face, a light `distance` tiles off: the levels it would take. */
    shadowTriangles(root, size, distance, near) {
        let total = 0, anySkinned = false;
        root.traverse(child => {
            if (!child.isMesh || !child.geometry) return;
            if (child.isSkinnedMesh) anySkinned = true;
            const level = this.enabled && !this._failed && typeof Worker !== 'undefined' && this.SHADOW_TEXEL_ERROR > 0
                ? this.shadowLevel(child, size * 0.5, near, null, distance) : null;
            const g = level || child.geometry, index = g.index, position = g.attributes && g.attributes.position;
            total += (index ? index.count : (position ? position.count : 0)) / 3;
        });
        if (root.userData) root.userData.rrShadowTrisSkinned = anySkinned;
        return total;
    },
    /**
     * `keep` (a pass of the game's view: the target it draws into, which names it): the levels chosen are kept for
     * Quality.detailEvery() draws of this scene through this camera into that target, and put back as they were chosen
     * without asking every mesh again. Asking is a walk of the visible tree
     * with each mesh's eligibility, its size on screen and its levels: 0.91 ms of a 16 ms frame in a North Haven raid
     * on the Iris Xe laptop at its low levels (1,300 visible objects, 2026-11-11). A mesh that came into view or
     * changed its geometry since waits a draw or two for its level and is drawn whole meanwhile; one that moved
     * keeps the level it had for as long. Only the main thread's lower levels keep (the editor and a machine that
     * holds its frames choose every draw).
     */
    _keptBy: null,
    /** Gentle chord-error floor on weak integrated GPUs for dense submeshes (>= 3k tris, e.g. 89k-tri motorcycles, 74k-tri party members, 15k-tri trees) while preserving every UV seam via `noLoose`. */
    WEAK_DENSE_FLOOR: 2.0,
    /** Subtle seam-preserving chord-error floor on discrete/full GPUs for dense submeshes (>= 4k tris) to curb multi-million-triangle overdraw without visible silhouette loss. */
    FULL_DENSE_FLOOR: 2.5,
    /** Gentle chord-error floor for pooled rigid StillInstances (>= 4k tris, e.g. 15.6k-tri trees) so distant trees smoothly step down through pre-built LODs. */
    FULL_INST_FLOOR: 6.0,
    /** Seam-preserving chord-error floor for ultra-dense rigid props & pooled StillInstances (>= 24k tris, e.g. 33k-56k-tri parked vehicles/trees). */
    FULL_INST_ULTRA_FLOOR: 7.5,
    /** Distance (tiles) past which rigid cutout foliage props (e.g. 15.6k-tri pine canopies) may use sub-pixel permissive LODs. */
    CUTOUT_LOOSE_DIST: 16,
    /** Gentle seam-preserving chord-error floor on full GPUs for dense rigid cutout foliage props (>= 4k tris, e.g. 15k-tri trees). */
    FULL_FOLIAGE_PROP_FLOOR: 2.5,
    /** Gentle seam-preserving chord-error floor on weak GPUs for rigid cutout foliage props (e.g. Tree-01 canopies). */
    WEAK_FOLIAGE_PROP_FLOOR: 1.75,
    WEAK_DENSE_MIN_INDICES: 9000,
    FULL_DENSE_MIN_INDICES: 12000,
    /** Extra error allowance on skinned cutout hair at weak GPU low quality to avoid sub-pixel hair overdraw. */
    WEAK_HAIR_MULTIPLIER: 3,
    /** Minimum LOD re-evaluation stride for keyed game viewports (1 re-picks every draw; 3 cuts per-frame tree walk/eligible cost 67% with imperceptible 32ms LOD transitions). */
    MIN_DETAIL_EVERY: 3,
    /** Walk only character-models groups (and neighbor character-models) instead of gathering the full static scene tree. */
    MODELS_ONLY: true,
    begin(scene, camera, height, keep, renderer) {
        const swapped = [];
        if (!this.enabled || this._failed || scene.overrideMaterial || typeof Worker === 'undefined' || !this.wanted(scene)) return swapped;
        // Levels picked before and still drawn from the shared buffers get theirs a slice at a time (`drawn`).
        this.pumpCompact();
        const allowed = this.pixelError * Reactor3D.Quality.detail();
        // A level made across texture seams is right only where its error is under a pixel: a Quality level's
        // several pixels are for the levels that keep every seam (`looseAllowed`).
        const looseAllowed = Math.min(allowed, this.pixelError * this.LOOSE_DETAIL);
        const keyed = keep && typeof keep === 'object';
        const qEvery = keyed && Reactor3D.Quality.detailEvery ? Reactor3D.Quality.detailEvery() : 1;
        const gameLive = typeof $dataMap !== "undefined" && !!$dataMap;
        const every = keyed ? Math.max(qEvery, gameLive ? (this.MIN_DETAIL_EVERY || 1) : 1) : 1;
        const all = keyed ? (this._keptBy || (this._keptBy = new WeakMap())) : null;
        let kept = null;
        if (every > 1) {
            kept = all.get(keep);
            if (!kept) all.set(keep, kept = { picks: [], left: 0, scene: null, camera: null, height: 0, allowed: 0 });
            if (kept.left > 0 && kept.scene === scene && kept.camera === camera && kept.height === height && kept.allowed === allowed) {
                kept.left--;
                const picks = kept.picks;
                for (let i = 0; i < picks.length; i += 4) {
                    const object = picks[i];
                    // Another geometry since, or its levels released: drawn as it is.
                    if (object.geometry !== picks[i + 1] || picks[i + 3].dead || !picks[i + 3].levels.length || !this.shapesAtRest(object)) continue;
                    swapped.push([object, picks[i + 1]]);
                    object.geometry = picks[i + 2];
                }
                return swapped;
            }
            kept.picks.length = 0;
        } else if (keyed && all.has(keep)) all.delete(keep);
        let noMorphStarted = 0;
        const visit = object => {
            if (object.name === "pieces" || object.name === "foliage" || object.name === "doors") return true;
            if (!object.isMesh) return;
            if (!(object.layers.mask & 1)) return;
            if (!this.eligible(object)) { if (object.geometry && !object.geometry.userData.rrOrderAsked && this.orderable(object)) this.askOrder(object); return; }
            const state = this.state(object.geometry);
            if (!state.levels.length || !this.shapesAtRest(object)) return;
            const pixels = this.pixelsPerUnit(object, camera, height);
            const mat = object.material;
            const isCutoutOrBlend = !!(mat && (mat.alphaTest > 0 || mat.transparent));
            const idxCount = state.source && state.source.index ? state.source.index.count : 0;
            const weakGpu = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
            let hairBoost = this.WEAK_HAIR_MULTIPLIER > 1 && object.isSkinnedMesh && mat && mat.alphaTest > 0
                && Reactor3D.tier && Reactor3D.tier() === "weak" && Reactor3D.Quality.detail() >= 3 ? this.WEAK_HAIR_MULTIPLIER : 1;
            const isRigidCutout = !object.isSkinnedMesh && !!(mat && mat.alphaTest > 0 && !mat.transparent);
            if (weakGpu && idxCount >= this.WEAK_DENSE_MIN_INDICES) {
                if (this.WEAK_DENSE_FLOOR > 1 && !isCutoutOrBlend) {
                    hairBoost = Math.max(hairBoost, (this.pixelError * this.WEAK_DENSE_FLOOR) / Math.max(1e-6, allowed));
                } else if (this.WEAK_FOLIAGE_PROP_FLOOR > 1 && isRigidCutout) {
                    hairBoost = Math.max(hairBoost, (this.pixelError * this.WEAK_FOLIAGE_PROP_FLOOR) / Math.max(1e-6, allowed));
                }
            } else if (!weakGpu && this.FULL_DENSE_FLOOR > 1 && !isCutoutOrBlend && idxCount >= (this.FULL_DENSE_MIN_INDICES || 12000)) {
                hairBoost = Math.max(hairBoost, (this.pixelError * this.FULL_DENSE_FLOOR) / Math.max(1e-6, allowed));
            }
            // A level made across texture seams (`loose`) stays under its own pixel whatever is boosted, and lean skinned
            // meshes (< 30k indices) and rigid cutout props never cross UV seams in the main view
            // (they still benefit from seam-preserving main-view LODs and full silhouette LODs in shadow passes).
            const aMax = allowed * hairBoost, lMax = looseAllowed;
            const noLoose = (object.isSkinnedMesh && idxCount < 30000) || isRigidCutout;
            let pick = null;
            for (const level of state.levels) if (!(noLoose && level.loose) && level.error * pixels <= (level.loose ? lMax : aMax)) pick = level;
            if (!pick) return;
            const selected = this.drawn(state, pick);
            // Simplified levels drop morph targets (`USE_MORPHTARGETS`), which requires a separate WebGLProgram.
            // Keep the already-compiled full-detail geometry visible while the un-morphed variant compiles async
            // so switching LODs mid-flight never triggers a synchronous linkProgram + getProgramParameter stall.
            if (renderer && mat && !Array.isArray(mat) && object.geometry.morphAttributes?.position?.length && !selected.morphAttributes?.position?.length) {
                const W = Reactor3D.ShaderWarmup;
                if (W && W.enabled && W.supported(renderer)) {
                    const fk = W.fogKind ? W.fogKind(scene) : 0;
                    const halfOn = Reactor3D.HalfLight && Reactor3D.HalfLight._inPass ? 1 : 0;
                    const bit = 1 << ((fk & 3) | (halfOn << 2));
                    let rec = mat.__rrNoMorph;
                    if (!rec || rec.ver !== mat.version) rec = mat.__rrNoMorph = { ver: mat.version, ready: 0, asked: 0 };
                    if (!(rec.ready & bit)) {
                        if (!(rec.asked & bit)) {
                            if (!W.canStart(renderer, { priority: "secondary", started: noMorphStarted, liveCap: 1, unseenCap: 4 })) return;
                            rec.asked |= bit;
                            noMorphStarted++;
                            const orig = object.geometry;
                            object.geometry = selected;
                            try { W.compileGuarded(renderer, object, camera, scene).then(() => { rec.ready |= bit; }, () => { rec.ready |= bit; }); }
                            catch (error) { rec.ready |= bit; }
                            finally { object.geometry = orig; }
                        }
                        return;
                    }
                }
            }
            if (kept) kept.picks.push(object, object.geometry, selected, state);
            swapped.push([object, object.geometry]);
            object.geometry = selected;
        };
        const mg = this.MODELS_ONLY && scene ? (scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models")) || (scene.userData && scene.userData.rrModelsGroup)) : null;
        if (mg) {
            if (mg.visible) Reactor3D.SceneWalk.each(mg, visit);
            const ch = scene.children;
            for (let i = 0; i < ch.length; i++) {
                const child = ch[i];
                if (child !== mg && child.visible && child.name && child.name.startsWith("neighbor:")) {
                    const nmg = child._rrModelsGroup || (child._rrModelsGroup = child.getObjectByName("character-models"));
                    if (nmg && nmg.visible) Reactor3D.SceneWalk.each(nmg, visit);
                }
            }
        } else {
            Reactor3D.SceneWalk.each(scene, visit);
        }
        if (kept) { kept.left = every - 1; kept.scene = scene; kept.camera = camera; kept.height = height; kept.allowed = allowed; }
        return swapped;
    },
    /**
     * Persistent Hysteresis GPU LOD for WebGPU: swaps object.geometry in-place on a 15-frame stride with a
     * 25% hysteresis deadzone (max 8 switches/beat) and NEVER restores it in end() — eliminating per-frame
     * RenderObject / GPUBindGroup churn while cutting 2x-6x triangles on high-poly vehicles, props, & NPCs!
     */
    WGPU_EVERY: 15,
    WGPU_MAX_SWAPS: 24,
    _wgpuTick: 0,
    _wgpuScene: null,
    updatePersistent(scene, camera, height) {
        if (!this.enabled || this._failed || !scene || !camera || scene.overrideMaterial || typeof Worker === "undefined") return;
        const sceneChanged = this._wgpuScene !== scene;
        const weakGpu = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        const stride = weakGpu ? Math.min(8, this.WGPU_EVERY || 15) : (this.WGPU_EVERY || 15);
        if (!sceneChanged && (++this._wgpuTick % stride) !== 0) return;
        this._wgpuScene = scene;
        this.pumpCompact();
        const allowed = this.pixelError * (Reactor3D.Quality && Reactor3D.Quality.detail ? Reactor3D.Quality.detail() : 1);
        const looseAllowed = Math.min(allowed, this.pixelError * this.LOOSE_DETAIL);
        const tierWeak = !!(Reactor3D.tier && Reactor3D.tier() === "weak");
        const qDetail = Reactor3D.Quality && Reactor3D.Quality.detail ? Reactor3D.Quality.detail() : 1;
        const fightActive = !!(typeof $gameFight !== "undefined" && $gameFight && $gameFight.isActive && $gameFight.isActive());
        const maxSwaps = (weakGpu || fightActive) ? Math.max(64, this.WGPU_MAX_SWAPS || 24) : (this.WGPU_MAX_SWAPS || 24);
        const W = Reactor3D.ShaderWarmup;
        const unseen = !!(W && W.unseenUntil > (typeof performance !== "undefined" ? performance.now() : Date.now()));
        const maxEnqueue = unseen ? 64 : ((weakGpu || fightActive) ? 64 : 16);
        let swaps = 0, enqueued = 0;

        const visit = object => {
            if (object.name === "pieces" || object.name === "foliage" || object.name === "doors") return true;
            if (!object.isMesh || !(object.layers.mask & 1)) return;
            const ud = object.userData || (object.userData = {});
            const srcGeo = ud.__rrLodSrc || object.geometry;
            const isInst = !!object.isInstancedMesh;
            // Skip morph-target meshes on WebGPU (dropping morphAttributes while morphTargetInfluences stays set breaks MorphNode)
            const mAttrs = srcGeo && srcGeo.morphAttributes;
            if (mAttrs) for (const mk in mAttrs) if (mAttrs[mk] && mAttrs[mk].length) return;
            if (!this.eligible(object, srcGeo, isInst)) {
                if (ud.__rrLodSrc && object.geometry !== ud.__rrLodSrc) {
                    object.geometry = ud.__rrLodSrc;
                    ud.__rrLodIdx = -1;
                }
                return;
            }
            // Pace brand-new worker LOD enqueues while prioritizing high-impact instanced pools (e.g. 250k-tri Tree-01 pools)
            const impact = Math.round(((srcGeo.index ? srcGeo.index.count : 0) / 3) * (isInst ? Math.max(1, object.count | 0) : 1));
            const existingState = this._states.get(srcGeo);
            if (!existingState) {
                if (enqueued >= maxEnqueue && impact < 50000) return;
                enqueued++;
            }
            const state = this.state(srcGeo, impact);
            if (!state.levels.length) return;
            let pixels, objDepth = 0;
            if (isInst) {
                const bs = object.boundingSphere || srcGeo.boundingSphere;
                if (!bs) return;
                const scale = this.scaleBound(object.matrixWorld.elements);
                const instScale = scale * (ud.rrInstMaxScale || 1);
                const center = (this._center || (this._center = new THREE.Vector3())).copy(bs.center)
                    .applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
                // Entire cluster behind the camera: keep its current LOD instead of clamping depth to camera.near!
                if (-center.z + bs.radius * scale < 0) return;
                // Measure depth to the NEAREST instance in the pool minus a SINGLE instance's radius (not the
                // whole 23-tile cluster radius, which clamped depth to 0.2 and trapped trees at LOD 0!).
                const singleRad = (srcGeo.boundingSphere ? srcGeo.boundingSphere.radius : 0.5) * instScale;
                let bestDepth = Infinity;
                const im = object.instanceMatrix && object.instanceMatrix.array;
                const cnt = object.count | 0;
                if (im && cnt > 0 && cnt <= 64) {
                    const om = object.matrixWorld.elements;
                    const vm = camera.matrixWorldInverse.elements;
                    for (let ii = 0; ii < cnt; ii++) {
                        const off = ii * 16;
                        const lx = im[off + 12], ly = im[off + 13], lz = im[off + 14];
                        const wx = om[0] * lx + om[4] * ly + om[8] * lz + om[12];
                        const wy = om[1] * lx + om[5] * ly + om[9] * lz + om[13];
                        const wz = om[2] * lx + om[6] * ly + om[10] * lz + om[14];
                        const vz = vm[2] * wx + vm[6] * wy + vm[10] * wz + vm[14];
                        // Cap radius subtraction at 50% of view depth so giant scaled props (e.g. 50-tile perimeter trees)
                        // never collapse depth to camera.near (0.1) and trap distant pools at LOD 0!
                        const d = -vz - Math.min(singleRad, Math.max(0, -vz * 0.5));
                        if (d < bestDepth && -vz + singleRad > 0) bestDepth = d;
                    }
                }
                const fallbackD = -center.z - Math.min(singleRad, Math.max(0, -center.z * 0.5));
                const depth = camera.isPerspectiveCamera
                    ? Math.max(camera.near, Number.isFinite(bestDepth) ? bestDepth : fallbackD)
                    : 1;
                objDepth = depth;
                pixels = height * 0.5 * Math.abs(camera.projectionMatrix.elements[5]) * instScale / depth;
            } else {
                const prevG = object.geometry;
                object.geometry = srcGeo;
                pixels = this.pixelsPerUnit(object, camera, height);
                object.geometry = prevG;
                const om = object.matrixWorld.elements;
                objDepth = Math.hypot(om[12] - camera.position.x, om[14] - camera.position.z);
            }
            const mat = object.material;
            // On WebGPU upgraded NodeMaterials, alphaTest is moved to mat.__rrAlphaTest (colorNode handles discard)
            const alphaTest = mat ? (mat.alphaTest || mat.__rrAlphaTest || 0) : 0;
            const isCutoutOrBlend = !!(mat && (alphaTest > 0 || mat.transparent));
            const idxCount = srcGeo.index ? srcGeo.index.count : 0;
            let hairBoost = this.WEAK_HAIR_MULTIPLIER > 1 && object.isSkinnedMesh && alphaTest > 0
                && tierWeak && qDetail >= 3 ? this.WEAK_HAIR_MULTIPLIER : 1;
            const isRigidCutout = !object.isSkinnedMesh && !!(mat && alphaTest > 0 && !mat.transparent);
            const denseMin = weakGpu ? this.WEAK_DENSE_MIN_INDICES : (this.FULL_DENSE_MIN_INDICES || 12000);
            if (idxCount >= denseMin) {
                const denseFloor = weakGpu ? Math.max(this.WEAK_DENSE_FLOOR || 1, this.FULL_DENSE_FLOOR || 1) : (this.FULL_DENSE_FLOOR || 1);
                const folFloor = weakGpu ? Math.max(this.WEAK_FOLIAGE_PROP_FLOOR || 1, this.FULL_FOLIAGE_PROP_FLOOR || 1) : (this.FULL_FOLIAGE_PROP_FLOOR || 1);
                if ((isInst || (!object.isSkinnedMesh && objDepth >= 10)) && idxCount >= 72000 && this.FULL_INST_ULTRA_FLOOR > 1 && !isCutoutOrBlend) {
                    const distBoost = objDepth >= 18 ? Math.min(2.8, objDepth / 18) : 1;
                    hairBoost = Math.max(hairBoost, (this.pixelError * this.FULL_INST_ULTRA_FLOOR * distBoost) / Math.max(1e-6, allowed));
                } else if (weakGpu && !object.isSkinnedMesh && idxCount >= 90000 && !isCutoutOrBlend) {
                    // Ultra-dense close rigid models (>= 30k tris/submesh, e.g. 48k-tri motorcycles): gentle seam-preserving LOD
                    hairBoost = Math.max(hairBoost, (this.pixelError * 4.0) / Math.max(1e-6, allowed));
                } else if (isInst && this.FULL_INST_FLOOR > 1 && !isCutoutOrBlend) {
                    const distBoost = objDepth >= 18 ? Math.min(2.8, objDepth / 18) : 1;
                    hairBoost = Math.max(hairBoost, (this.pixelError * this.FULL_INST_FLOOR * distBoost) / Math.max(1e-6, allowed));
                } else if (denseFloor > 1 && !isCutoutOrBlend) {
                    const distBoost = (weakGpu && objDepth >= 18) ? Math.min(2.2, objDepth / 18) : 1;
                    hairBoost = Math.max(hairBoost, (this.pixelError * denseFloor * distBoost) / Math.max(1e-6, allowed));
                } else if (folFloor > 1 && isRigidCutout) {
                    const distBoost = (isInst && objDepth >= 22) ? Math.min(2.8, objDepth / 22) : 1;
                    hairBoost = Math.max(hairBoost, (this.pixelError * folFloor * distBoost) / Math.max(1e-6, allowed));
                }
            }
            const distantCutout = isRigidCutout && objDepth >= (this.CUTOUT_LOOSE_DIST || 16);
            const distantInst = isInst && !isCutoutOrBlend && idxCount >= denseMin && objDepth >= 10;
            const aMax = allowed * hairBoost;
            const lMax = distantCutout
                ? (objDepth >= 24 ? Math.max(looseAllowed, aMax * 0.8) : Math.max(looseAllowed, Math.min(aMax, weakGpu ? 2.5 : 2.0)))
                : (distantInst ? Math.max(looseAllowed, aMax) : looseAllowed);
            const noLoose = (object.isSkinnedMesh && idxCount < 30000) || (isRigidCutout && !distantCutout);
            const curIdx = ud.__rrLodIdx !== undefined ? ud.__rrLodIdx : -1;
            let bestIdx = -1;
            for (let li = 0; li < state.levels.length; li++) {
                const lv = state.levels[li];
                // Skip full-detail reorder-only level on WebGPU (0% triangle savings, avoids pointless geometry swap)
                if (lv.whole) continue;
                if (noLoose && lv.loose) continue;
                const limit = lv.loose ? lMax : aMax;
                if (lv.error * pixels <= limit) bestIdx = li;
            }
            if (bestIdx === curIdx) return;
            // 25% hysteresis band ONLY when already at an LOD level (curIdx >= 0): never trap a fresh LOD 0 mesh
            // (e.g. 281k-tri pool) at curIdx === -1 when bestIdx is near the threshold, and fall back to bestIdx - 1!
            if (curIdx >= 0 && bestIdx > curIdx) {
                while (bestIdx > curIdx) {
                    const lv = state.levels[bestIdx];
                    const limit = lv.loose ? lMax : aMax;
                    if (!lv.whole && !(noLoose && lv.loose) && lv.error * pixels <= limit * 0.85) break;
                    bestIdx--;
                }
                if (bestIdx <= curIdx) return;
            } else if (bestIdx < curIdx && curIdx >= 0 && curIdx < state.levels.length) {
                const curLv = state.levels[curIdx];
                const curLim = curLv.loose ? lMax : aMax;
                if (!(noLoose && curLv.loose) && curLv.error * pixels <= curLim * 1.15) return;
            }
            if (swaps >= maxSwaps) return;
            // Use state.levels[bestIdx].geometry directly (shares the exact same vertex buffers as srcGeo and only swaps
            // the index buffer -> 100% immune to Three.js r188 RenderObject.setGeometry not clearing cached vertexBuffers!).
            const targetGeo = bestIdx >= 0 ? state.levels[bestIdx].geometry : srcGeo;
            if (!targetGeo || !targetGeo.attributes || !targetGeo.attributes.position) return;
            // Keep LOD vertex attribute layout aligned with WebGPU NodeMaterials (which strip unused `tangent`)
            // so swapping to an LOD never changes Warmup.pipeKeyOf(object) and triggers a mid-flight pipeline stall/gate!
            if (targetGeo.attributes.tangent && srcGeo && (!srcGeo.attributes || !srcGeo.attributes.tangent)) {
                targetGeo.deleteAttribute("tangent");
            }
            if (object.geometry !== targetGeo) {
                if (!ud.__rrLodSrc) ud.__rrLodSrc = srcGeo;
                object.geometry = targetGeo;
                ud.__rrLodIdx = bestIdx;
                // Mark owning spatial cell / bundle group dirty so WebGPU GPURenderBundles re-record cleanly with the new index buffer.
                for (let p = object.parent; p; p = p.parent) {
                    if (p.parent === scene || (p.parent && p.parent.name === "character-models")) {
                        p.__rrBundleDirty = true;
                        break;
                    }
                }
                swaps++;
            }
        };
        const mg = this.MODELS_ONLY && scene ? (scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models")) || (scene.userData && scene.userData.rrModelsGroup)) : null;
        if (mg) {
            if (mg.visible) Reactor3D.SceneWalk.each(mg, visit);
            const ch = scene.children;
            for (let i = 0; i < ch.length; i++) {
                const child = ch[i];
                if (!child || child === mg || !child.visible || !child.name) continue;
                const cn = child.name;
                if (cn.indexOf("static-props:") === 0 || cn.indexOf("still-instances:") === 0 || cn === "still-instances") {
                    Reactor3D.SceneWalk.each(child, visit);
                } else if (cn.indexOf("neighbor:") === 0) {
                    const nmg = child._rrModelsGroup || (child._rrModelsGroup = child.getObjectByName("character-models"));
                    if (nmg && nmg.visible) Reactor3D.SceneWalk.each(nmg, visit);
                    const nRoot = child.children && child.children[0];
                    const nKids = nRoot && nRoot.children;
                    if (nKids) {
                        for (let ni = 0; ni < nKids.length; ni++) {
                            const nc = nKids[ni];
                            if (nc && nc.visible && nc.name && (nc.name.indexOf("static-props:") === 0 || nc.name.indexOf("still-instances:") === 0 || nc.name === "still-instances")) {
                                Reactor3D.SceneWalk.each(nc, visit);
                            }
                        }
                    }
                }
            }
        } else {
            Reactor3D.SceneWalk.each(scene, visit);
        }
    },
    end(swapped) {
        for (const [object, geometry] of swapped) object.geometry = geometry;
    },
    withOriginal(draw) {
        const active = this._active;
        if (!active || !active.length) return draw();
        const restore = [];
        for (const [object, original] of active) { restore.push([object, object.geometry]); object.geometry = original; }
        this._active = null;
        try { return draw(); } finally { this._active = active; for (const [object, geometry] of restore) object.geometry = geometry; }
    }
};

/** Avoid rebuilding and uploading an unchanged bone palette for every pass. */
Reactor3D.SkeletonUpdates = {
    enabled: true,
    /** Reuse each skeleton's palette across all meshes sharing it within one main color/depth render pass. */
    MAIN_EPOCH: true,
    /**
     * Non-zero while nothing may move a bone (the shadow flush: every face of every row is a render of its own, and
     * three updates each skin's skeleton once a render). A palette checked in this epoch is not checked again; 0: every call checks.
     */
    epoch: 0,
    _epochs: 0,
    /** Runs `draw` in an epoch of its own (nested: the outer one stands). */
    still(draw) {
        if (this.epoch) return draw();
        this.epoch = ++this._epochs;
        try { return draw(); } finally { this.epoch = 0; }
    },
    _identityElems: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    install(skeleton) {
        if (!skeleton || skeleton.__rrPaletteCache || skeleton.update !== THREE.Skeleton.prototype.update) return;
        const original = skeleton.update;
        const state = { valid: false, texture: null, matrices: null, pose: null, inv: null, values: null, inversesRef: null, inversesLen: 0 };
        skeleton.__rrPaletteCache = state;
        const ID = this._identityElems;
        skeleton.update = function() {
            if (!Reactor3D.SkeletonUpdates.enabled) { state.valid = false; return original.call(this); }
            // Its model's matrices are held (Reactor3D.holdModelMatrices): the palette made last is the pose.
            if (state.held && state.valid) return;
            // Checked already in this epoch (the shadow rows' faces: one render each, and no bone moves between them).
            const epoch = Reactor3D.SkeletonUpdates.epoch;
            if (epoch && state.valid && state.epoch === epoch) return;
            // On intermediate 144 Hz refreshes where FramePacing did not interpolate poses and neither logic frame
            // nor animation sequence advanced, zero bones changed — skip 65-bone matrix comparison in O(1)!
            const gFrameSk = typeof Graphics !== "undefined" && Graphics ? (Graphics.frameCount | 0) : -1;
            const fpSk = typeof Graphics !== "undefined" && Graphics ? Graphics.FramePacing : null;
            const animSeqSk = this.__rrAnimSeq | 0;
            if (state.valid && gFrameSk > 0 && state.gFrame === gFrameSk && (!fpSk || !fpSk._anyPoseMoved)
                && state.animSeq === animSeqSk && state.matrices === this.boneMatrices && state.texture === this.boneTexture) {
                state.epoch = epoch;
                return;
            }
            state.epoch = epoch;
            const bones = this.bones, inverses = this.boneInverses, n = bones.length, matrices = this.boneMatrices;
            const len16 = n * 16;
            let same = state.valid && state.matrices === matrices
                && state.texture === this.boneTexture && state.inversesRef === inverses
                && state.inversesLen === n && state.pose && state.pose.length === len16;
            if (same) {
                const pose = state.pose;
                for (let i = 0; i < n; i++) {
                    const world = bones[i] ? bones[i].matrixWorld.elements : ID;
                    const off = i * 16;
                    // Check translation and affine upper-3x3 only (bottom row [3,7,11,15] is constant [0,0,0,1];
                    // checking translation first exits immediately on moving characters).
                    if (pose[off + 12] !== world[12] || pose[off + 13] !== world[13] || pose[off + 14] !== world[14]
                        || pose[off] !== world[0] || pose[off + 5] !== world[5] || pose[off + 10] !== world[10]
                        || pose[off + 1] !== world[1] || pose[off + 2] !== world[2]
                        || pose[off + 4] !== world[4] || pose[off + 6] !== world[6]
                        || pose[off + 8] !== world[8] || pose[off + 9] !== world[9]) { same = false; break; }
                }
            }
            if (same) { state.gFrame = gFrameSk; state.animSeq = animSeqSk; return; }
            // Use Float64Array for pose snapshots so they match Three.js Matrix4.elements (Float64) exactly
            // (Float32Array truncated rotated bone values and caused 100% cache misses on every frame).
            if (!state.pose || state.pose.length !== len16) state.pose = new Float64Array(len16);
            const pose = state.pose;
            // Direct monomorphic Float32Array write avoids Three.js Skeleton.update's megamorphic Matrix4.toArray call.
            if (matrices && matrices.BYTES_PER_ELEMENT === 4) {
                for (let i = 0; i < n; i++) {
                    const ae = bones[i] ? bones[i].matrixWorld.elements : ID;
                    const be = inverses[i] ? inverses[i].elements : ID;
                    const off = i * 16;
                    const a11 = ae[0], a12 = ae[4], a13 = ae[8], a14 = ae[12];
                    const a21 = ae[1], a22 = ae[5], a23 = ae[9], a24 = ae[13];
                    const a31 = ae[2], a32 = ae[6], a33 = ae[10], a34 = ae[14];
                    const a41 = ae[3], a42 = ae[7], a43 = ae[11], a44 = ae[15];
                    const b11 = be[0], b12 = be[4], b13 = be[8], b14 = be[12];
                    const b21 = be[1], b22 = be[5], b23 = be[9], b24 = be[13];
                    const b31 = be[2], b32 = be[6], b33 = be[10], b34 = be[14];
                    const b41 = be[3], b42 = be[7], b43 = be[11], b44 = be[15];
                    pose[off] = a11; pose[off + 1] = a21; pose[off + 2] = a31;
                    pose[off + 4] = a12; pose[off + 5] = a22; pose[off + 6] = a32;
                    pose[off + 8] = a13; pose[off + 9] = a23; pose[off + 10] = a33;
                    pose[off + 12] = a14; pose[off + 13] = a24; pose[off + 14] = a34;
                    matrices[off] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
                    matrices[off + 4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
                    matrices[off + 8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
                    matrices[off + 12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
                    matrices[off + 1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
                    matrices[off + 5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
                    matrices[off + 9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
                    matrices[off + 13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
                    matrices[off + 2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
                    matrices[off + 6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
                    matrices[off + 10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
                    matrices[off + 14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
                    matrices[off + 3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
                    matrices[off + 7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
                    matrices[off + 11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
                    matrices[off + 15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
                }
                if (this.boneTexture !== null) this.boneTexture.needsUpdate = true;
            } else {
                original.call(this);
                for (let i = 0; i < n; i++) {
                    const world = bones[i] ? bones[i].matrixWorld.elements : ID;
                    const off = i * 16;
                    pose.set(world, off);
                }
            }
            state.matrices = matrices; state.texture = this.boneTexture;
            state.inversesRef = inverses; state.inversesLen = n; state.valid = true;
            state.gFrame = gFrameSk; state.animSeq = animSeqSk;
        };
    },
    /** Every visible skeleton's palette cached; re-checked every PREPARE_EVERY frames once settled (or when scene/models change). */
    PREPARE_EVERY: 15,
    prepare(scene) {
        const walk = Reactor3D.SceneWalk;
        if (this.PREPARE_EVERY > 1 && this._preparedScene === scene) {
            const cg = scene._rrModelsGroup || (typeof scene.getObjectByName === "function" ? (scene._rrModelsGroup = scene.getObjectByName("character-models")) : null) || (scene.userData && scene.userData.rrModelsGroup);
            const mc = cg ? cg.children.length : 0;
            if (mc === this._preparedModels && this._prepareSkip > 0) {
                this._prepareSkip--;
                return;
            }
            this._preparedModels = mc;
        } else {
            this._preparedScene = scene;
            const cg = scene && (scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models")) || (scene.userData && scene.userData.rrModelsGroup));
            this._preparedModels = cg ? cg.children.length : 0;
        }
        const serial = walk.heldSerial(scene);
        if (serial && serial === this._preparedWalk) return;
        this._preparedWalk = serial;
        this._prepareSkip = this.PREPARE_EVERY > 1 ? this.PREPARE_EVERY - 1 : 0;
        const installSkel = this._installSkel || (this._installSkel = object => { if (object.isSkinnedMesh) Reactor3D.SkeletonUpdates.install(object.skeleton); });
        // Walk only character-models groups (main + neighbor scenes) so SkeletonUpdates.prepare never triggers
        // a full-scene SceneWalk.gather(scene) over thousands of static terrain/piece nodes every 15 frames.
        const cg = scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models")) || (scene.userData && scene.userData.rrModelsGroup);
        if (cg && cg.visible) walk.each(cg, installSkel);
        const top = scene.children;
        for (let i = 0, n = top.length; i < n; i++) {
            const c = top[i];
            if (!c || c === cg || !c.visible) continue;
            if (c.isSkinnedMesh) this.install(c.skeleton);
            else if (c.userData && (c.userData.rrNeighborBody || c.userData.rrOpeningBody || c.userData.rrLevelBody)) {
                const ncg = c._rrModelsGroup || (c._rrModelsGroup = c.getObjectByName("character-models"));
                if (ncg && ncg.visible) walk.each(ncg, installSkel);
            }
        }
    }
};


/**
 * The visible scene, walked once and read by everything that looks at it
 * before a draw. A pass asked the whole visible tree in turn for the
 * quarter-size light's split, the shader warm-up, the bone palettes, the
 * distance levels and the depth-first draw, and again for the second half
 * of the split: about a dozen walks of 1,600 objects an update on North
 * Haven, each a recursion through objects of a dozen shapes. `hold` gathers
 * the visible tree once, in the order three visits it, each object with
 * where its subtree ends and its parent; until `release` every reader of
 * that scene takes the list (`each`, `list`). Visibility is asked as each
 * object is read, so what an earlier reader hid since (a half of the split,
 * a mesh still compiling) is passed over with everything under it, as a
 * walk would pass it. Nested holds of the scene share the list; another
 * scene, or no hold, is walked as before. The tree must keep its shape
 * while held: a pass's draw adds and removes nothing.
 */
Reactor3D.SceneWalk = {
    enabled: true,
    /** Defer gathering the visible tree until a reader actually asks for it inside a hold. */
    LAZY_HOLD: true,
    _scene: null,
    _holds: 0,
    _list: null,
    _gathered: false,
    _serial: 0,
    /** Gathers `scene` for the readers until `release`; returns what to hand `release`. Pass `lazy = true` to defer until first `list()`. */
    hold(scene, lazy) {
        if (!this.enabled || !scene) return false;
        if (this._holds) {
            if (this._scene !== scene) return false;
            this._holds++;
            return true;
        }
        this._scene = scene;
        this._holds = 1;
        if (lazy === true) {
            this._gathered = false;
            this._serial++;
        } else {
            this._list = this.gather(scene, this._list);
            this._gathered = true;
        }
        return true;
    },
    release(held) {
        if (!held || !this._holds || --this._holds) return;
        // The objects go with the hold: a list kept between frames would hold a map's scene after it went.
        if (this._gathered && this._list) {
            const list = this._list;
            list.nodes.fill(null, 0, list.count);
            list.count = 0;
        }
        this._gathered = false;
        this._scene = null;
    },
    /** The held list of `scene`, or null. */
    list(scene) {
        if (!this._holds || this._scene !== scene) return null;
        if (!this._gathered) {
            this._list = this.gather(scene, this._list);
            this._list.serial = this._serial;
            this._gathered = true;
        }
        return this._list;
    },
    /** A number naming the gather `scene` is held under (0: not held). */
    heldSerial(scene) {
        return this._holds && this._scene === scene ? this._serial : 0;
    },
    /**
     * The visible tree of `scene` in three's order: `nodes`, and per node
     * `ends` (the index past its subtree) and `parents` (-1 for the scene).
     * `into` is a list to reuse.
     */
    _visit(object, parent, list) {
        // Leaf meshes/sprites with layers.mask === 0 (StillCrowd-absorbed or merged non-casting StillParts)
        // can never be drawn by any camera; skip them before touching any JS `visible` getter.
        const children = object.children;
        if ((object.isMesh || object.isSprite) && object.layers && object.layers.mask === 0 && (!children || children.length === 0)) return;
        if (object.visible === false) return;
        const at = list.count++;
        if (at >= list.ends.length) {
            const ends = new Int32Array(list.ends.length * 2), parents = new Int32Array(list.ends.length * 2);
            ends.set(list.ends); parents.set(list.parents);
            list.ends = ends; list.parents = parents;
        }
        list.nodes[at] = object;
        list.parents[at] = parent;
        if (children) for (let i = 0, n = children.length; i < n; i++) this._visit(children[i], at, list);
        list.ends[at] = list.count;
    },
    gather(scene, into) {
        const list = into || { nodes: [], ends: new Int32Array(256), parents: new Int32Array(256), count: 0, serial: 0 };
        list.count = 0;
        this._visit(scene, -1, list);
        list.serial = ++this._serial;
        return list;
    },
    /**
     * `fn(object)` for each object of `scene` that is visible with all its
     * parents, parents first: three's traverseVisible. A `fn` returning true
     * passes over that object's subtree.
     */
    _eachUnheld(object, fn) {
        if (object.visible === false || fn(object) === true) return;
        const children = object.children;
        if (children) for (let i = 0, n = children.length; i < n; i++) this._eachUnheld(children[i], fn);
    },
    each(scene, fn) {
        const list = this.list(scene);
        if (!list) return this._eachUnheld(scene, fn);
        const nodes = list.nodes, ends = list.ends, count = list.count;
        for (let i = 0; i < count;) {
            const object = nodes[i];
            if (object.visible === false || fn(object) === true) i = ends[i];
            else i++;
        }
    }
};

/**
 * A group that stands still (a map scene's root, its pieces, plants and doors) and holds thousands of things that
 * stand still too. three recomposes a group's matrix on every walk and, having done so, takes every world matrix
 * under it as changed: in North Haven 2,006 of the scene's 2,901 world matrices were worked out again each frame,
 * every map piece, plant and door among them, though each says itself when it moves (`updateMatrix`). A held group
 * says it changed only when it did: its own place, or where its parent puts it (a world under a neighbour's offset
 * that becomes the map played). Its matrix still follows its position, rotation and scale; what under it moves
 * still moves. `enabled = false`: every walk works them all out, as before.
 */
Reactor3D.StillGroup = {
    enabled: true,
    /** Skip recursing into static-only held subtrees (`holdStatic`) when unchanged and no children were added/removed. */
    SKIP_STATIC_WALK: true,
    _matrix: null,
    _world: null,
    hold(group) {
        if (!group || group.__rrStill || typeof THREE === "undefined" || !THREE.Matrix4) return group;
        group.__rrStill = true;
        const S = this, own = group.updateMatrix;
        group.updateMatrix = function() {
            if (!S.enabled) return own.apply(this, arguments);
            if (this.pivot !== null && this.pivot !== undefined) return own.apply(this, arguments);
            const p = this.position, q = this.quaternion, sc = this.scale;
            let st = this.__rrStillPose;
            if (!st || st[0] !== p.x || st[1] !== p.y || st[2] !== p.z || st[3] !== q._x || st[4] !== q._y || st[5] !== q._z || st[6] !== q._w || st[7] !== sc.x || st[8] !== sc.y || st[9] !== sc.z) {
                const m = S._matrix || (S._matrix = new THREE.Matrix4());
                m.compose(p, q, sc);
                if (!st) st = this.__rrStillPose = new Float64Array(11);
                st[0] = p.x; st[1] = p.y; st[2] = p.z; st[3] = q._x; st[4] = q._y; st[5] = q._z; st[6] = q._w; st[7] = sc.x; st[8] = sc.y; st[9] = sc.z;
                st[10] = (p.x === 0 && p.y === 0 && p.z === 0 && q._x === 0 && q._y === 0 && q._z === 0 && (q._w === 1 || q._w === -1) && sc.x === 1 && sc.y === 1 && sc.z === 1) ? 1 : 0;
                if (!m.equals(this.matrix)) { this.matrix.copy(m); this.matrixWorldNeedsUpdate = true; this.__rrWorldGen = (this.__rrWorldGen | 0) + 1; return; }
            }
            // Unchanged here; changed where it hangs (taken out of a neighbour's offset group, or put in one).
            const mw = this.matrixWorld.elements;
            if (st[10] === 1) {
                if (this.parent) {
                    const pe = this.parent.matrixWorld.elements;
                    for (let i = 0; i < 16; i++) if (pe[i] !== mw[i]) { this.matrixWorldNeedsUpdate = true; this.__rrWorldGen = (this.__rrWorldGen | 0) + 1; return; }
                } else {
                    const me = this.matrix.elements;
                    for (let i = 0; i < 16; i++) if (me[i] !== mw[i]) { this.matrixWorldNeedsUpdate = true; this.__rrWorldGen = (this.__rrWorldGen | 0) + 1; return; }
                }
                return;
            }
            const w = S._world || (S._world = new THREE.Matrix4());
            if (this.parent) w.multiplyMatrices(this.parent.matrixWorld, this.matrix); else w.copy(this.matrix);
            if (!w.equals(this.matrixWorld)) { this.matrixWorldNeedsUpdate = true; this.__rrWorldGen = (this.__rrWorldGen | 0) + 1; }
        };
        return group;
    },
    holdStatic(group) {
        this.hold(group);
        if (!group || group.__rrStillStatic || typeof THREE === "undefined" || !THREE.Matrix4) return group;
        group.__rrStillStatic = true;
        const S = this, orig = group.updateMatrixWorld;
        group.updateMatrixWorld = function(force) {
            if (!S.enabled || !S.SKIP_STATIC_WALK) {
                orig.call(this, force);
                this._rrStaticLen = this.children.length;
                return;
            }
            if (this.matrixAutoUpdate) this.updateMatrix();
            const w = S._world || (S._world = new THREE.Matrix4());
            if (this.parent) w.multiplyMatrices(this.parent.matrixWorld, this.matrix); else w.copy(this.matrix);
            const changed = this.matrixWorldNeedsUpdate || !w.equals(this.matrixWorld);
            if (!changed && this._rrStaticLen === this.children.length) return;
            orig.call(this, changed || force);
            this._rrStaticLen = this.children.length;
        };
        return group;
    }
};

/** A cleared shared target can be reused while a pass has nothing to draw. */
Reactor3D.EmptyPass = {
    enabled: true,
    // The kill switch for not compositing an empty pass's sprite.
    hideEmpty: true,
    /** Indexed traversal and skip foliage subtrees when layer 0 is not active. */
    FAST_SKIP: true,
    hasWork(scene, camera) {
        if (scene.background || scene.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
            || scene.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return true;
        const fast = this.FAST_SKIP, layer0 = !!(camera.layers.mask & 1);
        const visit = object => {
            if (!object.visible) return false;
            if (fast && !layer0 && object.name === "foliage") return false;
            if (object.layers.test(camera.layers)) {
                if (object === Reactor3D.Shadows._sentinel) {
                    if (Reactor3D.Shadows._pending) return true;
                } else if (object.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
                    || object.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return true;
                if (object.isSprite || object.isBatchedMesh) return true;
                const g = object.geometry;
                if (g && (g.index?.count || g.attributes?.position?.count) > 0 && g.drawRange.count !== 0) return true;
            }
            const ch = object.children;
            for (let i = 0, n = ch.length; i < n; i++) if (visit(ch[i])) return true;
            return false;
        };
        return visit(scene);
    },
    render(viewport, target, scene, camera, draw) {
        const renderer = viewport._renderer;
        const cache = viewport._emptyPasses || (viewport._emptyPasses = new WeakSet());
        const watched = viewport._emptyPassTargets || (viewport._emptyPassTargets = new WeakSet());
        if (!watched.has(target)) {
            watched.add(target);
            target.addEventListener('dispose', () => cache.delete(target));
        }
        const empty = this.enabled && viewport._shared && renderer.autoClear && renderer.autoClearColor
            && renderer.autoClearDepth && renderer.autoClearStencil
            && renderer.getClearAlpha() === 0 && !this.hasWork(scene, camera);
        // True when the target is left holding nothing (the caller need not show it).
        if (empty && cache.has(target)) return true;
        cache.delete(target);
        draw();
        if (empty) cache.add(target);
        return empty;
    }
};

/** The game, editor map and model previews use the same colour-draw path. */
Reactor3D.renderScene = function(renderer, scene, camera) {
    // A playtest's programs asked whether they linked, once they have been read (LateShaderChecks).
    if (renderer && renderer.__rrLateShaderChecks) this.LateShaderChecks.tick(renderer);
    // One walk of the scene for everything below that reads it (SceneWalk).
    const held = this.SceneWalk.hold(scene, this.SceneWalk.LAZY_HOLD);
    let hidden = null, warming = null;
    try {
        // Characters behind the camera are not skinned for a view that cannot see them.
        hidden = this.InstanceCull ? this.InstanceCull.hide(scene, camera) : null;
        // Anything whose shaders are still compiling waits out of the picture.
        warming = this.ShaderWarmup ? this.ShaderWarmup.hide(renderer, scene, camera) : null;
        if (this.ShaderWarmup) this.ShaderWarmup.sittingOut = warming;
        return this._renderScene(renderer, scene, camera);
    } finally {
        if (this.ProgramCache) this.ProgramCache.keep(renderer);
        if (this.ShaderWarmup) this.ShaderWarmup.sittingOut = null;
        if (warming) this.ShaderWarmup.show(warming);
        if (hidden) this.InstanceCull.show(hidden);
        this.SceneWalk.release(held);
    }
};

/**
 * New things appear when their shaders and pictures are ready, instead of
 * stopping the game until they are. three compiles a material's program on
 * its first draw and then asks the driver about it, which waits for the
 * compile: a map's first frame stalled for seconds on an integrated GPU (D3D
 * compiles each program on the spot), and every model or effect that came
 * into view later stalled again. Each draw, a visible mesh whose material
 * has never been compiled starts compiling on the driver's own threads
 * (`compileAsync`, WebGL's parallel shader compile) with the pass it will be
 * drawn into bound, so the program is the one the draw will ask for, and it
 * sits out every draw until that program is ready. Its pictures wait the same
 * way: an image is decoded off the main thread (`decode`) and then uploaded
 * under a per-frame budget, instead of decoded and uploaded inside the first
 * draw (the start map's room images were 250 MB in one frame). The frame
 * goes on; the mesh shows up a moment later. Only a material's first program
 * is waited for: a later recompile is drawn as before, so a material that
 * changes every frame cannot disappear. Without the extension nothing is held
 * (there is no way to ask without waiting).
 */
/**
 * A worker that turns an image file into pixels off the main thread: an
 * ImageBitmap ready for upload (fetched and decoded there, handed back
 * without a copy), or whether every pixel is opaque. `createImageBitmap`
 * called on the main thread with an <img> (or even a Blob) still did much of
 * its work there: 400 ms of a map's first frames on an integrated GPU.
 * Null when there is no worker to be had; callers keep their own path.
 */
/**
 * Background workers rest when idle. A worker keeps a heap of its own for as long as it lives (a
 * mesher that laid a map's rocks holds 64 MB of it for good), so one with nothing to do for REST_MS
 * is ended and made again on its next job.
 */
Reactor3D.IdleWorkers = {
    REST_MS: 8000,
    rested: 0,
    _timers: new Map(),
    /** After a job goes out or comes back: `busy()` says whether work is still out, `end()` ends the worker. */
    touch(key, busy, end) {
        if (typeof setTimeout !== "function" || !(this.REST_MS > 0)) return;
        const had = this._timers.get(key);
        if (had) clearTimeout(had);
        const timer = setTimeout(() => {
            this._timers.delete(key);
            if (busy()) { this.touch(key, busy, end); return; }
            try { end(); } catch (error) { /* already gone */ }
            this.rested++;
        }, this.REST_MS);
        if (timer && typeof timer.unref === "function") timer.unref();
        this._timers.set(key, timer);
    }
};

Reactor3D.ImageWorker = {
    enabled: true,
    _jobs: new Map(),
    _serial: 0,
    worker() {
        if (this._worker !== undefined) return this._worker;
        this._worker = null;
        if (!this.enabled || typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined"
            || typeof createImageBitmap !== "function") return null;
        try {
            const source = [
                "self.onmessage = async e => {",
                "  const { id, kind, url, options } = e.data;",
                "  try {",
                "    let blob = e.data.blob;",
                "    if (!blob) {",
                "      const response = await fetch(url);",
                "      if (!response.ok && response.status !== 0) throw new Error('HTTP ' + response.status);",
                "      blob = await response.blob();",
                "    }",
                "    if (kind === 'bitmap') { const bitmap = await createImageBitmap(blob, options); self.postMessage({ id, bitmap }, [bitmap]); return; }",
                "    const bitmap = await createImageBitmap(blob), w = bitmap.width, h = bitmap.height;",
                "    const canvas = new OffscreenCanvas(w, h), context = canvas.getContext('2d', { willReadFrequently: true });",
                "    context.drawImage(bitmap, 0, 0); bitmap.close();",
                "    const data = context.getImageData(0, 0, w, h).data; let opaque = true;",
                "    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { opaque = false; break; }",
                "    self.postMessage({ id, opaque, width: w, height: h });",
                "  } catch (error) { self.postMessage({ id, error: String(error && error.message || error) }); }",
                "};"
            ].join("\n");
            const worker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })), { name: "Reactor image decode" });
            worker.onmessage = event => {
                const job = this._jobs.get(event.data.id);
                this._jobs.delete(event.data.id);
                if (job) event.data.error ? job.reject(new Error(event.data.error)) : job.resolve(event.data);
            };
            worker.onerror = () => { for (const job of this._jobs.values()) job.reject(new Error("image worker failed")); this._jobs.clear(); this._worker = null; };
            this._worker = worker;
        } catch (error) { this._worker = null; }
        return this._worker;
    },
    urlOf(image) {
        const src = image && (image.currentSrc || image.src);
        if (!src || typeof document === "undefined") return null;
        try { return new URL(src, document.baseURI).href; } catch (error) { return null; }
    },
    /**
     * A picture's own bytes, by its <img>, for one decode: an embedded model picture's object URL is
     * given back once the <img> has loaded, so the worker could no longer fetch it.
     */
    blobs: new WeakMap(),
    embeddedBytes: true,
    request(kind, image, options) {
        const blob = this.embeddedBytes && image ? this.blobs.get(image) : null, worker = this.worker(), url = blob ? null : this.urlOf(image);
        if (!worker || !(url || blob)) return null;
        // Decoded once: the bytes are let go with the request (a later decode reads the <img>).
        if (blob && kind === "bitmap") this.blobs.delete(image);
        const id = ++this._serial;
        return new Promise((resolve, reject) => {
            this._jobs.set(id, { resolve, reject });
            worker.postMessage({ id, kind, url, blob, options });
            Reactor3D.IdleWorkers.touch("image", () => this._jobs.size > 0, () => { const idle = this._worker; this._worker = undefined; if (idle) idle.terminate(); });
        });
    },
    /** An ImageBitmap of `image` made with `options`; null when the worker cannot. */
    bitmap(image, options) {
        const job = this.request("bitmap", image, options);
        return job ? job.then(data => data.bitmap) : null;
    },
    /** Whether every pixel of `image` is opaque; null when the worker cannot. */
    opaque(image) {
        const job = this.request("opaque", image, null);
        return job ? job.then(data => data.width === image.naturalWidth && data.height === image.naturalHeight && data.opaque) : null;
    }
};

/**
 * Universal per-frame main-thread work budget shared across all background streaming, merging,
 * packing, and GPU upload subsystems (Neighbors, DrawBatches, StillParts, StillCrowd, GroundPack,
 * ShaderWarmup.pump) so multiple subsystems can never stack into a single-frame hitch as maps and
 * features grow. Guarantees forward progress via a starvation bound so no subsystem can deadlock.
 */
Reactor3D.FrameBudget = {
    enabled: true,
    /** Total background work budget (ms) per live gameplay frame on full-tier GPUs. */
    LIVE_MS: 4.0,
    /** Total background work budget (ms) per live gameplay frame on weak/integrated GPUs. */
    WEAK_LIVE_MS: 3.0,
    /** Total background work budget (ms) per unseen loading frame (`ShaderWarmup.unseenUntil`). */
    UNSEEN_MS: 28.0,
    /** Maximum consecutive frames any single tag can be deferred before guaranteed a slice. */
    STARVE_FRAMES: 3,
    _frame: -1,
    _spent: 0,
    _starved: Object.create(null),
    frameId() {
        if (typeof Graphics === "undefined" || !Graphics) return -1;
        if (Number.isFinite(Graphics.refreshCount)) return Graphics.refreshCount;
        if (Number.isFinite(Graphics.frameCount)) return Graphics.frameCount;
        return -1;
    },
    sync() {
        const f = this.frameId();
        if (f !== this._frame) {
            this._frame = f;
            this._spent = 0;
        }
        return f;
    },
    cap(now) {
        const t = now !== undefined ? now : (typeof performance !== "undefined" ? performance.now() : Date.now());
        if (Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > t) return this.UNSEEN_MS;
        return Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? this.WEAK_LIVE_MS : this.LIVE_MS;
    },
    spent() {
        this.sync();
        return this._spent;
    },
    remaining(now) {
        this.sync();
        return Math.max(0, this.cap(now) - this._spent);
    },
    canRun(tag, minMs = 0.25) {
        if (!this.enabled) return true;
        const f = this.sync();
        if (f < 0) return true;
        if (this.remaining() >= minMs) return true;
        const key = tag || "_";
        const s = this._starved[key] || 0;
        if (s >= this.STARVE_FRAMES) return true;
        this._starved[key] = s + 1;
        return false;
    },
    spend(tag, ms) {
        if (!this.enabled) return;
        this.sync();
        if (ms > 0) this._spent += ms;
        if (tag) this._starved[tag] = 0;
    },
    budgetFor(tag, ownMs) {
        if (!this.enabled || this.sync() < 0) return ownMs;
        const rem = this.remaining();
        if (rem >= ownMs) return ownMs;
        const key = tag || "_";
        if ((this._starved[key] || 0) >= this.STARVE_FRAMES) return Math.min(ownMs, 1.0);
        return Math.max(0.5, rem);
    }
};

Reactor3D.ShaderWarmup = {
    enabled: true,
    /** False draws a material whose program exists but is still compiling, waiting for it, as before. */
    holdUnlinked: true,
    _unlinked: new WeakMap(),
    // A compile the driver never answers (a lost context) must not hide a thing forever.
    // 8 s covers cold-cache D3D11 FXC compiles without prematurely forcing a synchronous draw stall.
    TIMEOUT_MS: 8000,
    // Pixels uploaded per frame at most. A decoded picture over what is left goes up in bands of
    // rows over the frames after (`bands`); any other picture goes whole, one a frame at least.
    UPLOAD_BYTES_PER_FRAME: 4 * 1024 * 1024,
    // A weak GPU's budget (0: the one above).
    WEAK_UPLOAD_BYTES_PER_FRAME: 2 * 1024 * 1024,
    /** Wall-clock ms budget for live texture uploads per frame after the first texture so slow mipmap generations never stack. */
    LIVE_UPLOAD_MS: 5,
    // While a map loads behind a dark screen (`unseenUntil`), upload faster so arrival does not trickle textures 4 MB at a time (0: normal budget).
    UNSEEN_UPLOAD_BYTES_PER_FRAME: 32 * 1024 * 1024,
    bands: true,
    uploadBudget() {
        if (this.UNSEEN_UPLOAD_BYTES_PER_FRAME > 0 && this.unseenUntil > 0) {
            const now = typeof performance !== "undefined" ? performance.now() : Date.now();
            if (now < this.unseenUntil) return this.UNSEEN_UPLOAD_BYTES_PER_FRAME;
        }
        const weak = this.WEAK_UPLOAD_BYTES_PER_FRAME > 0 && typeof Reactor3D.isWeakGpu === "function" && Reactor3D.isWeakGpu();
        return weak ? this.WEAK_UPLOAD_BYTES_PER_FRAME : this.UPLOAD_BYTES_PER_FRAME;
    },
    _contextGen: 0,
    /** Clears in-flight compile/read counters immediately when the WebGL context is lost so nothing deadlocks on restore. */
    onContextLost() {
        this._inFlight = 0;
        this._inFlightBy = null;
        this._quietWaits = 0;
        this._toRead.length = 0;
        this._readScheduled = false;
        this._readHeldFrom = 0;
    },
    /** Resets all per-context shader, texture, and settled-slot caches when WebGL restores after a context loss. */
    onContextRestored() {
        this._contextGen = (this._contextGen || 0) + 1;
        this.onContextLost();
        this._materials = new WeakMap();
        this._queues = new WeakMap();
        this._held = new WeakMap();
        this._recompiles = new WeakMap();
        this._unlinked = new WeakMap();
        this._warmBuckets = new WeakMap();
        this._settledSlots = new WeakMap();
        this._settledSlotsForward = new WeakMap();
        this._pendingSlots = new WeakMap();
        this._pendingSlotsForward = new WeakMap();
        this._passSettled = new WeakMap();
        this._drawnAt = new WeakMap();
        this.forgotten = (this.forgotten || 0) + 1;
        this.lastHidden = 0;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        this.unseenUntil = Math.max(this.unseenUntil || 0, now + 2500);
    },
    _materials: new WeakMap(),
    // The pictures waiting to upload, per renderer: a picture goes to the
    // context whose draw asked for it. With one list for every renderer, the
    // first to draw took each request, uploaded the picture into its own
    // context and called it done, so a second view's mesh waited for ever
    // (an editor model preview beside the map view, which draws first).
    _queues: new WeakMap(),
    _held: new WeakMap(),
    queueOf(renderer) {
        let queue = this._queues.get(renderer);
        if (!queue) this._queues.set(renderer, queue = { list: [], asked: new WeakSet() });
        return queue;
    },
    supported(renderer) {
        const extensions = renderer && renderer.extensions;
        if (!(extensions && extensions.has && renderer.compileAsync)) return false;
        if (extensions.has("KHR_parallel_shader_compile")) return true;
        return this.SERIAL;
    },
    /**
     * A driver without parallel compile (Intel's OpenGL on Windows; ANGLE's Vulkan unless asked): nothing says when a
     * program is ready, and three builds each one inside the first draw that uses it, so a map's first frame built
     * all of its programs at once (0.8 to 1.0 s in the Demo's first room on an RTX 5070 with the driver's parallel
     * compile switched off, 2026-11-15). Held all the same, a few begun each frame (SERIAL_COMPILES_PER_FRAME) and
     * each waited for at its read: the same builds over many frames, the worst of them 0.2 s there, which is what
     * the room costs with parallel compile. `SERIAL = false`: nothing is held without the extension, as before.
     */
    SERIAL: true,
    SERIAL_COMPILES_PER_FRAME: 3,
    serial(renderer) {
        const extensions = renderer && renderer.extensions;
        return !!(extensions && extensions.has && !extensions.has("KHR_parallel_shader_compile"));
    },
    // A texture at version 0 has nothing to upload (three will not either).
    uploaded(renderer, texture) {
        if (!texture.version) return true;
        const queue = this._queues.get(renderer);
        if (queue && queue.banding && queue.banding.has(texture.source || texture)) return false;
        const props = renderer.properties.get(texture);
        return !!(props && props.__webglInit && props.__version === texture.version);
    },
    /**
     * Decode off the main thread, then queue the upload. An <img> becomes an
     * ImageBitmap made the way the upload wants it (flipped, colour left
     * alone, alpha as the texture asks) so the upload is a straight copy: an
     * <img> is flipped and converted on the main thread during the upload
     * itself, 100 ms for one 4000px room picture on an integrated GPU.
     */
    bitmaps: true,
    inEditor() { return typeof window !== "undefined" && !!(window.reactor && window.reactor.projectController); },
    /** Whether an <img> texture is decoded into a bitmap here before it is uploaded (the game, not the editor). */
    decodesImages() { return !!this.bitmaps && !this.inEditor() && typeof createImageBitmap === "function"; },
    /**
     * The editor resamples a model sheet over the cap the same way, in the image worker: its own
     * pictures stay as the file has them, and a sheet is not a picture it paints into.
     */
    editorResample: true,
    /** Whether a model sheet over the cap is resampled where it is decoded (else capImage draws it smaller here). */
    resamplesModelSheets() { return this.decodesImages() || (!!this.editorResample && this.inEditor() && typeof createImageBitmap === "function"); },
    /**
     * How many pictures decode at once. Each one in flight is the whole picture in memory (16 MB for
     * a 2048 sheet) before it is resampled and uploaded; a low-memory machine takes two at a time.
     */
    LOW_MEMORY_DECODES: 2,
    _decodesOut: 0,
    _decodeWaiting: [],
    decodeLimit() { return typeof Reactor3D.lowMemory === "function" && Reactor3D.lowMemory() ? Math.max(1, this.LOW_MEMORY_DECODES) : Infinity; },
    decodeTurn(start) {
        const run = () => {
            this._decodesOut++;
            const done = () => { this._decodesOut--; const next = this._decodeWaiting.shift(); if (next) next(); };
            let job;
            try { job = Promise.resolve(start()); } catch (error) { job = Promise.reject(error); }
            job.then(done, done);
            return job;
        };
        if (this._decodesOut < this.decodeLimit()) return run();
        return new Promise(resolve => this._decodeWaiting.push(resolve)).then(run);
    },
    request(renderer, texture, priority) {
        const queue = this.queueOf(renderer);
        if (queue.asked.has(texture)) {
            if (priority && queue.list.length > 1) {
                const idx = queue.list.indexOf(texture);
                if (idx > 0) { queue.list.splice(idx, 1); queue.list.unshift(texture); }
            }
            return;
        }
        queue.asked.add(texture);
        const enqueue = () => { if (priority) queue.list.unshift(texture); else queue.list.push(texture); };
        const image = texture.image;
        // One record a picture: textures sharing a source (a room's four walls, a floor drawn twice)
        // share its decode, and the bitmap stays until each of them is on the GPU.
        const key = texture.source || texture;
        let held = this._held.get(key);
        if (image && image.tagName === "IMG") {
            if (!held || held.image !== image) { held = { image, bitmap: null, decoding: null, waiting: new Set() }; this._held.set(key, held); }
            held.waiting.add(texture);
            if (!held.decoding) {
                // Made the way the first texture asks; flipY is baked into the bitmap (three's own flag does nothing to one).
                const options = { imageOrientation: texture.flipY ? "flipY" : "from-image",
                    premultiplyAlpha: texture.premultiplyAlpha ? "premultiply" : "none", colorSpaceConversion: "none" };
                // A picture over this machine's cap is resampled as it is decoded, off the main thread:
                // a model's sheet (Reactor3D.textureCap) and, on a low-memory machine, a scene picture.
                const own = texture.userData.rrTextureCap > 0 ? texture.userData.rrTextureCap : Infinity;
                const cap = texture.userData.rrModelTexture && typeof Reactor3D.textureCap === "function" ? (typeof Reactor3D.modelCap === "function" ? Reactor3D.modelCap(own) : Math.min(Reactor3D.textureCap(), own))
                    : texture.userData.rrScenePicture ? Reactor3D.ScenePictures.cap() : 0;
                const wide = image.naturalWidth || 0, tall = image.naturalHeight || 0;
                if (cap > 0 && Math.max(wide, tall) > cap) {
                    const scale = cap / Math.max(wide, tall);
                    options.resizeWidth = Math.max(1, Math.round(wide * scale));
                    options.resizeHeight = Math.max(1, Math.round(tall * scale));
                    options.resizeQuality = "high";
                }
                // The game only: the editor may paint into the pictures it shows.
                const editor = this.inEditor();
                // From the file's bytes: an <img> source is flipped and copied on
                // the main thread; a Blob is decoded on the browser's own threads.
                // Fetched and decoded in the image worker, else from the <img>.
                const fromBytes = () => this.decodeTurn(() => {
                    const fromWorker = Reactor3D.ImageWorker.bitmap(image, options);
                    return fromWorker ? fromWorker.catch(() => createImageBitmap(image, options)) : createImageBitmap(image, options);
                });
                const record = held;
                // Model sheets are read-only assets, not editor-painted surfaces: decode them off-thread
                // into ImageBitmaps on every GPU tier so 2048px sheets use banded uploads instead of stalling initTexture.
                const resample = editor && this.editorResample && !!texture.userData.rrModelTexture && typeof createImageBitmap === "function";
                held.decoding = (!editor && this.decodesImages()) || resample
                    ? fromBytes().then(bitmap => {
                        if (texture.image !== image || this._held.get(key) !== record) { bitmap.close(); return; }
                        // Already on the GPU at the file's size (drawn before the decode came back): storage is not resized in place.
                        if (options.resizeWidth) { const props = renderer.properties.get(texture); if (props && props.__webglInit) texture.dispose(); }
                        record.bitmap = bitmap;
                        texture.image = bitmap;
                        texture.needsUpdate = true;
                        if (Reactor3D.CoveredFloor.retextured) for (const waiting of record.waiting) Reactor3D.CoveredFloor.retextured(waiting);
                    }, () => (typeof image.decode === "function" ? image.decode() : null)).catch(() => {})
                    : (typeof image.decode === "function" ? image.decode().catch(() => {}) : Promise.resolve());
            }
            held.decoding.then(enqueue);
        } else {
            if (held && held.bitmap) held.waiting.add(texture);
            enqueue();
        }
    },
    LIVE_UPLOADS_PER_FRAME: 6,
    pump(renderer) {
        const queue = this.queueOf(renderer);
        const clock = typeof performance !== "undefined" ? performance.now() : Date.now();
        const live = !(clock < this.unseenUntil);
        let adoptPace = false;
        if (live && typeof SceneManager !== "undefined" && SceneManager && SceneManager._scene && SceneManager._scene._spriteset && typeof Graphics !== "undefined" && Graphics) {
            const adopted = SceneManager._scene._spriteset._reactor3dAdoptedAt || 0;
            if (adopted > 0) {
                const age = Graphics.frameCount - adopted;
                if (age >= 0 && age <= 2) return;
                if (age > 2 && age <= 8) adoptPace = true;
            }
        }
        const FB = Reactor3D.FrameBudget;
        if (live && FB && !FB.canRun("upload", 0.5)) return;
        const pumpStart = clock;
        let budget = adoptPace ? Math.min(this.uploadBudget(), 1024 * 1024) : this.uploadBudget(), first = true, uploads = 0;
        const maxUploads = live && this.LIVE_UPLOADS_PER_FRAME > 0 ? (adoptPace ? 1 : this.LIVE_UPLOADS_PER_FRAME) : Infinity;
        const liveUploadMs = adoptPace ? Math.min(this.LIVE_UPLOAD_MS || 5, 1.5) : this.LIVE_UPLOAD_MS;
        // Pictures part-way up go on first.
        if (queue.bands && queue.bands.length) {
            budget = this.pumpBands(renderer, queue, budget);
            first = false;
            if (live && liveUploadMs > 0 && ((typeof performance !== "undefined" ? performance.now() : Date.now()) - pumpStart) >= liveUploadMs) {
                if (FB) FB.spend("upload", (typeof performance !== "undefined" ? performance.now() : Date.now()) - pumpStart);
                return;
            }
        }
        while (queue.list.length && uploads < maxUploads && (budget > 0 || first)) {
            if (live && uploads > 0 && liveUploadMs > 0 && ((typeof performance !== "undefined" ? performance.now() : Date.now()) - pumpStart) >= liveUploadMs) break;
            const texture = queue.list.shift();
            first = false;
            queue.asked.delete(texture);
            if (!texture.image) continue;
            if (this.uploaded(renderer, texture)) { this.release(renderer, texture); continue; }
            // Its picture is going up in bands for another texture: asked for again once it is there.
            if (queue.banding && queue.banding.has(texture.source || texture)) continue;
            const image = texture.image;
            // A texture whose picture another texture already sent (a wall beside a wall) costs no upload.
            const sent = texture.source && renderer.properties.get(texture.source);
            // A compressed texture sends its levels as they are.
            const bytes = sent && sent.__version === texture.source.version && this.sentLive(renderer, texture) ? 0
                : texture.isCompressedTexture ? (texture.mipmaps || []).reduce((sum, level) => sum + (level && level.data ? level.data.byteLength : 0), 0)
                : (image.naturalWidth || image.width || 0) * (image.naturalHeight || image.height || 0) * 4;
            if (bytes > budget && this.startBands(renderer, queue, texture)) { budget = this.pumpBands(renderer, queue, budget); uploads++; continue; }
            try { renderer.initTexture(texture); } catch (error) { /* drawn the old way */ }
            if (this.uploaded(renderer, texture)) this.noteSent(renderer, texture);
            this.release(renderer, texture);
            if (bytes > 0) uploads++;
            budget -= bytes * (texture.generateMipmaps && !texture.isCompressedTexture ? 1.33 : 1);
        }
        if (FB && (uploads > 0 || !first)) FB.spend("upload", (typeof performance !== "undefined" ? performance.now() : Date.now()) - pumpStart);
    },
    /** Whether a picture can go up in bands: a decoded bitmap of plain 8-bit color, drawn by a WebGL 2 context at its own size. */
    bandable(renderer, texture) {
        const image = texture.image, T = typeof THREE !== "undefined" ? THREE : null;
        if (!this.bands || !T || typeof ImageBitmap === "undefined" || !(image instanceof ImageBitmap)) return false;
        if (texture.isDataTexture || texture.isCompressedTexture || texture.isCubeTexture || texture.isData3DTexture || texture.isDataArrayTexture
            || texture.isVideoTexture || texture.isRenderTargetTexture || texture.isDepthTexture || (texture.mipmaps && texture.mipmaps.length)) return false;
        if (texture.format !== T.RGBAFormat || texture.type !== T.UnsignedByteType || texture.internalFormat) return false;
        const capabilities = renderer.capabilities || {};
        if (capabilities.isWebGL2 === false || !(Math.max(image.width, image.height) <= (capabilities.maxTextureSize || 0))) return false;
        return !!(renderer.getContext && renderer.state && renderer.state.bindTexture);
    },
    /**
     * Storage for the whole picture (three's own, with its mip levels), nothing sent: three is told
     * the data is not ready while it allocates. The rows go up from `pumpBands`; until the last has
     * gone, the picture (by its source, for every texture of it) is not uploaded.
     */
    startBands(renderer, queue, texture) {
        if (!this.bandable(renderer, texture)) return false;
        const source = texture.source;
        if (!source || source.dataReady === false) return false;
        source.dataReady = false;
        try { renderer.initTexture(texture); } catch (error) { return false; } finally { source.dataReady = true; }
        const props = renderer.properties.get(texture);
        if (!props || !props.__webglInit || !props.__webglTexture) return false;
        const band = { texture, source, image: texture.image, webgl: props.__webglTexture, version: texture.version, row: 0 };
        if (!queue.bands) { queue.bands = []; queue.banding = new WeakMap(); }
        queue.bands.push(band);
        queue.banding.set(source, band);
        queue.asked.add(texture);
        this.banded = (this.banded || 0) + 1;
        return true;
    },
    /** Rows of the pictures going up in bands, oldest first, within `budget` bytes (a row at least). Returns what is left. */
    pumpBands(renderer, queue, budget) {
        const gl = renderer.getContext(), T = THREE;
        while (queue.bands.length && budget > 0) {
            const band = queue.bands[0], texture = band.texture, image = band.image, props = renderer.properties.get(texture);
            const end = () => { queue.bands.shift(); queue.banding.delete(band.source); queue.asked.delete(texture); };
            if (texture.image !== image || texture.version !== band.version || !props.__webglInit || props.__webglTexture !== band.webgl) {
                // Changed or let go part-way: three sends the picture whole when it is next drawn.
                end();
                if (props.__webglInit && texture.image === image) texture.needsUpdate = true;
                continue;
            }
            const width = image.width, height = image.height;
            const rows = Math.max(1, Math.min(height - band.row, Math.floor(budget / (width * 4))));
            renderer.state.bindTexture(gl.TEXTURE_2D, band.webgl);
            // A bitmap carries its own orientation and alpha: the unpack flags do not apply to it.
            gl.pixelStorei(gl.UNPACK_SKIP_ROWS, band.row);
            try { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, band.row, width, rows, gl.RGBA, gl.UNSIGNED_BYTE, image); }
            catch (error) { band.failed = true; }
            finally { gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); }
            band.row += rows;
            budget -= rows * width * 4;
            if (band.failed) { end(); texture.needsUpdate = true; continue; }
            if (band.row < height) continue;
            if (texture.generateMipmaps && texture.minFilter !== T.NearestFilter && texture.minFilter !== T.LinearFilter) {
                gl.generateMipmap(gl.TEXTURE_2D);
                budget -= width * height * 4 * 0.33;
            }
            end();
            this.noteSent(renderer, texture);
            this.release(renderer, texture);
        }
        return budget;
    },
    /**
     * A decoded bitmap is given back once its texture is on the GPU: it is a second copy of the
     * picture (16 MB for a 2048 sheet) that nothing reads again. The texture goes back to the <img>
     * it came from, flipped as that was, so whatever uploads it again (a restored context, another
     * renderer) reads the file's own picture; the next request decodes a new bitmap.
     */
    releaseImages: true,
    released: 0,
    release(renderer, texture) {
        const key = texture.source || texture, held = this._held.get(key);
        if (!held || !this.uploaded(renderer, texture)) return false;
        held.waiting.delete(texture);
        if (!held.bitmap) { if (!held.waiting.size) this._held.delete(key); return false; }
        if (!this.releaseImages || held.waiting.size) return false;
        this.forget(texture);
        this.released++;
        return true;
    },
    /** The texture reads its file's own picture again and the decoded copy is closed, uploaded or not. */
    forget(texture) {
        const key = texture.source || texture, held = this._held.get(key);
        if (!held) return;
        this._held.delete(key);
        if (!held.bitmap) return;
        if (texture.image === held.bitmap) texture.image = held.image;
        try { if (typeof held.bitmap.close === "function") held.bitmap.close(); } catch (error) { /* already closed */ }
    },
    /** A texture's picture as its file gave it, whichever stands in the texture now. */
    sourceImage(texture) {
        const held = texture ? this._held.get(texture.source || texture) : null;
        return held && held.bitmap ? held.image : texture && texture.image;
    },
    /** How a texture is sampled and stored: textures of one picture alike in this share its one copy on the GPU (three's own rule). */
    samplingKey(texture) {
        return [texture.wrapS, texture.wrapT, texture.wrapR || 0, texture.magFilter, texture.minFilter, texture.anisotropy, texture.internalFormat, texture.format,
            texture.type, texture.generateMipmaps, texture.mipmapsAutoUpdate, texture.premultiplyAlpha, texture.flipY, texture.unpackAlignment, texture.colorSpace].join();
    },
    /** A texture on the GPU is remembered by its picture, for the next texture of that picture. */
    noteSent(renderer, texture) {
        const source = texture.source;
        if (!source) return;
        if (texture.__rrNotedRen === renderer && texture.__rrNotedVer === source.version && texture.__rrNotedTexVer === texture.version) {
            const tProps = renderer.properties.get(texture);
            if (tProps && tProps.__webglInit === true) return;
        }
        const props = renderer.properties.get(source), key = this.samplingKey(texture);
        const sent = props.__rrSent || (props.__rrSent = new Map());
        let holders = sent.get(key);
        if (!holders) sent.set(key, holders = new Set());
        holders.add(texture);
        texture.__rrNotedRen = renderer;
        texture.__rrNotedVer = source.version;
        texture.__rrNotedTexVer = texture.version;
    },
    /**
     * Whether a texture of this picture, sampled this way, still holds its copy on the GPU. The
     * picture's record outlives the copy (three deletes it with the last texture disposed, on
     * leaving a map), so the textures that held it are asked, and those let go are dropped.
     */
    sentLive(renderer, texture) {
        const source = texture.source, props = source ? renderer.properties.get(source) : null;
        const holders = props && props.__rrSent ? props.__rrSent.get(this.samplingKey(texture)) : null;
        if (!holders) return false;
        for (const holder of holders) {
            const held = renderer.properties.get(holder);
            if (!held || held.__webglInit !== true) holders.delete(holder);
        }
        return holders.size > 0;
    },
    /**
     * A texture whose picture is on the GPU already, sampled the same way (the sky of the map entered
     * beside the sky of the map left): set up against that copy here, with nothing sent and nothing
     * to wait for. False when it has to be sent.
     */
    adoptSent(renderer, texture) {
        const source = texture.source, props = source ? renderer.properties.get(source) : null;
        if (!props || !props.__rrSent || props.__version !== source.version || !this.sentLive(renderer, texture)) return false;
        try { renderer.initTexture(texture); } catch (error) { return false; }
        return this.uploaded(renderer, texture);
    },
    /**
     * A canvas the game draws on while it is shown (a flat battler's next motion cell in a battle room): sent
     * at once. Queued as a new picture is, what wears it sat out one draw at every cell, so the characters
     * blinked. A canvas that stands on the GPU already counts as one, as does one marked `rrLive`.
     */
    sendRedrawn(renderer, texture) {
        const image = texture.image;
        if (!image || typeof image.getContext !== "function" || !(image.width > 0) || !(image.height > 0)) return false;
        const props = renderer.properties.get(texture);
        if (!(texture.userData && texture.userData.rrLive) && !(props && props.__webglInit === true)) return false;
        try { renderer.initTexture(texture); } catch (error) { return false; }
        return this.uploaded(renderer, texture);
    },
    _MAT_TEX_KEYS: ["map", "alphaMap", "aoMap", "bumpMap", "displacementMap", "emissiveMap", "envMap", "lightMap", "metalnessMap", "normalMap", "roughnessMap", "specularMap", "specularIntensityMap", "specularColorMap", "clearcoatMap", "clearcoatNormalMap", "clearcoatRoughnessMap", "sheenColorMap", "sheenRoughnessMap", "transmissionMap", "thicknessMap", "iridescenceMap", "iridescenceThicknessMap", "anisotropyMap", "gradientMap", "matcap"],
    /** Whether a material's pictures are on the GPU (queueing any that are not). */
    picturesReady(renderer, material) {
        const pf = this._picsFrame;
        if (pf > 0 && material.__rrPicsFrame === pf && material.__rrPicsRen === renderer && material.__rrPicsVer === material.version) {
            return material.__rrPicsOk;
        }
        let ready = true;
        // Its own maps, and those its shader is handed through userData (a piece's detail map, a ground's layers): those
        // went up on first use, an <img> decoded there on the main thread, in a reflection on a map's first frames.
        const textures = this._picScratch || (this._picScratch = []);
        textures.length = 0;
        const take = value => { if (value && value.isTexture) textures.push(value); else if (value && value.value && value.value.isTexture) textures.push(value.value); };
        if (material.isMaterial) {
            const keys = this._MAT_TEX_KEYS;
            for (let i = 0; i < keys.length; i++) { const v = material[keys[i]]; if (v) take(v); }
            const uniforms = material.uniforms;
            if (uniforms) for (const key in uniforms) take(uniforms[key]);
        } else {
            for (const key in material) take(material[key]);
        }
        const data = material.userData;
        if (data) for (const key in data) {
            const value = data[key];
            if (!value || typeof value !== "object") continue;
            if (value.isTexture) { textures.push(value); continue; }
            if (value.isColor || value.isVector2 || value.isVector3 || value.isVector4) continue;
            take(value);
            if (!Array.isArray(value)) for (const inner in value) take(value[inner]);
        }
        // Cliff and painted ground-layer textures live on `__reactorGroundSlope` (not `userData`).
        const gs = material.__reactorGroundSlope;
        if (gs) {
            take(gs.cliff);
            if (gs.detail) take(gs.detail.map);
            if (gs.ground) { take(gs.ground.splat); take(gs.ground.array); take(gs.ground.detail); }
        }
        for (let i = 0; i < textures.length; i++) {
            const texture = textures[i];
            if (!texture || !texture.isTexture || texture.isRenderTargetTexture || texture.isDataTexture || texture.isData3DTexture) continue;
            if (texture.isVideoTexture) {
                if (texture.image && typeof texture.image.readyState === "number" && texture.image.readyState < 2) ready = false;
                continue;
            }
            // A picture still being made (a compressed copy in the transcoder, or an async material/GLB image) holds what wears it.
            if (texture.userData && texture.userData.rrPending) {
                if (typeof texture.userData.rrPendingCheck === "function" && texture.userData.rrPendingCheck()) {
                    delete texture.userData.rrPending;
                    delete texture.userData.rrPendingCheck;
                } else {
                    ready = false;
                    continue;
                }
            }
            const image = texture.image;
            if (!image || (image.tagName === "IMG" && !image.complete)) continue;
            if (this.uploaded(renderer, texture)) { this.noteSent(renderer, texture); continue; }
            if (this.adoptSent(renderer, texture)) continue;
            if (this.sendRedrawn(renderer, texture)) continue;
            this.request(renderer, texture, !!this._picPriority);
            ready = false;
        }
        if (pf > 0) {
            material.__rrPicsFrame = pf;
            material.__rrPicsRen = renderer;
            material.__rrPicsVer = material.version;
            material.__rrPicsOk = ready;
        }
        return ready;
    },
    /**
     * three's compileAsync, waiting on each program with a guard: a material
     * disposed while it compiles (a piece relay) has no program left, and
     * three's own poll threw on it from a timer ("reading 'isReady'").
     */
    /**
     * Lightweight scene proxy holding only visible Lights + environment/fog/override properties of `scene`,
     * so `WebGLRenderer.compile(object, camera, proxy)` avoids calling `scene.traverseVisible` over 5,000+
     * meshes just to collect the 1-3 lights on every single shader compile.
     */
    _compileTarget(renderer, scene) {
        if (typeof THREE === "undefined" || !scene || !scene.isScene || !scene.children || scene.children.length <= 4) return scene;
        if (!renderer || !THREE.WebGLRenderer || renderer.compile !== THREE.WebGLRenderer.prototype.compile) return scene;
        const lights = this._compileLights || (this._compileLights = []);
        lights.length = 0;
        const collect = node => {
            if (!node || !node.visible) return;
            if (node.isLight) { lights.push(node); return; }
            if (node.isMesh || node.isSprite || node.isPoints || node.isLine) return;
            if (node.__rrStillStatic) return;
            const name = node.name;
            if (name === "character-models" || name === "foliage" || name === "pieces" || name === "still-crowd" || name === "caster-stand-ins" || name === "light-bodies") return;
            const ch = node.children;
            if (ch) for (let i = 0, n = ch.length; i < n; i++) collect(ch[i]);
        };
        const top = scene.children;
        for (let i = 0, n = top.length; i < n; i++) collect(top[i]);
        const proxy = this._compileScene || (this._compileScene = new THREE.Scene());
        proxy.fog = scene.fog;
        proxy.environment = scene.environment;
        if (scene.environmentRotation && proxy.environmentRotation) proxy.environmentRotation.copy(scene.environmentRotation);
        proxy.environmentIntensity = scene.environmentIntensity;
        proxy.overrideMaterial = scene.overrideMaterial;
        proxy.background = scene.background;
        proxy.children = lights;
        return proxy;
    },
    compileGuarded(renderer, object, camera, scene) {
        const beforeProgs = renderer && renderer.info && renderer.info.programs ? renderer.info.programs.length : -1;
        const target = this._compileTarget(renderer, scene);
        let materials;
        try {
            materials = renderer.compile(object, camera, target);
        } finally {
            if (target !== scene && target) target.children = [];
        }
        const createdProgram = beforeProgs >= 0 && renderer.info.programs.length > beforeProgs;
        if (createdProgram && Reactor3D.cacheUniformArrays) Reactor3D.cacheUniformArrays(renderer, true);
        // Fast path: when no new WebGLProgram was just created and every compiled material hits an already-linked
        // program (e.g. ProgramCache or shared shader across models), NEVER bump _inFlight (which would set
        // quiet()=false and deadlock readSoon() and pause texture uploads!). Resolve immediately if already read,
        // or queue readSoon() and wait without touching _inFlight.
        if (!createdProgram) {
            try {
                let allReady = true, allLinked = true, checked = 0;
                const unreadProgs = [];
                const inspectProg = prog => {
                    if (!prog) { allReady = false; allLinked = false; return; }
                    const isRead = !!prog.__rrUniformsRead;
                    const isLinked = isRead || !!prog.__rrLinked || (typeof prog.isReady === "function" ? !!prog.isReady() : true);
                    if (isLinked) prog.__rrLinked = true;
                    else allLinked = false;
                    if (this.readEarly && !isRead) {
                        allReady = false;
                        if (isLinked) unreadProgs.push(prog);
                    } else if (!isLinked) {
                        allReady = false;
                    }
                };
                materials.forEach(material => {
                    checked++;
                    const props = renderer.properties.get(material), program = props && props.currentProgram;
                    inspectProg(program);
                    if (props && props.programs && props.programs.forEach) props.programs.forEach(each => { if (each) inspectProg(each); });
                });
                if (checked > 0 && allReady) return Promise.resolve();
                if (checked > 0 && allLinked) {
                    const pending = [];
                    for (let i = 0; i < unreadProgs.length; i++) {
                        const prog = unreadProgs[i];
                        if (!this.readSoon(prog)) pending.push(prog);
                    }
                    if (!pending.length) return Promise.resolve();
                    const waitOne = prog => {
                        if (prog.__rrReadPromise) return prog.__rrReadPromise;
                        const deadlineRead = (typeof performance !== "undefined" ? performance.now() : Date.now()) + this.TIMEOUT_MS;
                        const pr = new Promise(resolve => {
                            const waitRead = () => {
                                const now = typeof performance !== "undefined" ? performance.now() : Date.now();
                                if (now > deadlineRead || !prog.program || prog.__rrUniformsRead) {
                                    if (prog.__rrReadPromise === pr) prog.__rrReadPromise = null;
                                    resolve();
                                    return;
                                }
                                this.readSoon(prog);
                                setTimeout(waitRead, 16);
                            };
                            setTimeout(waitRead, 16);
                        });
                        prog.__rrReadPromise = pr;
                        return pr;
                    };
                    return pending.length === 1 ? waitOne(pending[0]) : Promise.all(pending.map(waitOne)).then(() => undefined);
                }
            } catch (error) { /* fall through to async poll */ }
        }
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        // If no new WebGLProgram was just created and every unready program in `materials` already has an active
        // poll promise from an earlier material, share that promise instead of bumping _inFlight and spawning
        // dozens of duplicate timers polling gl.getProgramParameter on the same compiling program.
        if (!createdProgram) {
            try {
                const shared = [];
                let allTracked = true, count = 0;
                materials.forEach(material => {
                    count++;
                    const props = renderer.properties.get(material), program = props && props.currentProgram;
                    if (!program) { allTracked = false; return; }
                    if (!(program.__rrUniformsRead && (!this.readEarly || program.__rrUniformsRead))) {
                        if (program.__rrWaitPromise) shared.push(program.__rrWaitPromise);
                        else { allTracked = false; return; }
                    }
                    if (props.programs && props.programs.forEach) props.programs.forEach(each => {
                        if (!each || (each.__rrUniformsRead && (!this.readEarly || each.__rrUniformsRead))) return;
                        if (each.__rrWaitPromise) shared.push(each.__rrWaitPromise);
                        else allTracked = false;
                    });
                });
                if (count > 0 && allTracked && shared.length > 0) {
                    return shared.length === 1 ? shared[0] : Promise.all(shared).then(() => undefined);
                }
            } catch (error) { /* fall through to own poll */ }
        }
        // The wait gives up with the warmup's own timeout, so a program that never reports ready is not polled forever.
        const deadline = clock() + this.TIMEOUT_MS;
        const ctxGen = this._contextGen;
        // In flight until every program of it is linked (`quiet`): what reads a program waits for that.
        this._inFlight++;
        if (renderer && typeof renderer === "object") {
            const by = this._inFlightBy || (this._inFlightBy = new WeakMap());
            by.set(renderer, (by.get(renderer) || 0) + 1);
        }
        let flying = true;
        const trackedProgs = [];
        const clearShared = () => {
            for (let i = 0; i < trackedProgs.length; i++) {
                if (trackedProgs[i].__rrWaitPromise === promise) trackedProgs[i].__rrWaitPromise = null;
            }
            trackedProgs.length = 0;
        };
        const landed = () => {
            if (!flying) return;
            flying = false;
            if (this._contextGen !== ctxGen) return;
            this._inFlight = Math.max(0, this._inFlight - 1);
            if (renderer && typeof renderer === "object" && this._inFlightBy) {
                const n = (this._inFlightBy.get(renderer) || 1) - 1;
                if (n > 0) this._inFlightBy.set(renderer, n);
                else this._inFlightBy.delete(renderer);
            }
        };
        const livePoll = typeof document !== "undefined" && !this.inEditor() && clock() >= this.unseenUntil;
        const pollMs = livePoll ? 24 : 10;
        const checkReady = (prog, now) => {
            if (!prog) return true;
            if (prog.__rrUniformsRead || prog.__rrLinked) return true;
            if (livePoll && prog.__rrPollAt && now - prog.__rrPollAt < 20) return false;
            const ok = typeof prog.isReady === "function" ? prog.isReady() : true;
            if (ok) prog.__rrLinked = true;
            else if (livePoll) prog.__rrPollAt = now;
            return ok;
        };
        const promise = new Promise(resolve => {
            const done = () => { landed(); clearShared(); resolve(); };
            const check = () => {
                if (this._contextGen !== ctxGen) { done(); return; }
                const now = clock();
                if (now > deadline) { done(); return; }
                try {
                    let linked = true;
                    materials.forEach(material => {
                        const props = renderer.properties.get(material), program = props && props.currentProgram;
                        if (!program) { materials.delete(material); return; }
                        let ready = checkReady(program, now);
                        // A see-through two-sided material is compiled as two programs, its back and its front:
                        // the draw asks for both, so both are waited for.
                        if (ready && props.programs && props.programs.forEach) props.programs.forEach(each => { if (each && !checkReady(each, now)) ready = false; });
                        if (!ready) linked = false;
                        // Linked, and its uniforms read between frames (`readSoon`), so its first draw waits on nothing.
                        // Urgent programs read immediately only when nothing else is in flight; otherwise they jump to
                        // the front of the read queue so gl.getProgramParameter never blocks behind compiling FXC shaders.
                        if (ready && this.readEarly && material.__rrUrgent && this.quiet()) this.readNow(program);
                        else if (ready && this.readEarly) {
                            const urg = !!(material.__rrUrgent || material.__rrPriority);
                            if (!this.readSoon(program, urg)) ready = false;
                            if (props.programs && props.programs.forEach) props.programs.forEach(each => { if (each && !this.readSoon(each, urg)) ready = false; });
                        }
                        if (ready) materials.delete(material);
                    });
                    if (linked) landed();
                } catch (error) { materials.clear(); }
                if (!materials.size) { done(); } else setTimeout(check, pollMs);
            };
            setTimeout(check, livePoll && createdProgram ? 24 : 0);
        });
        try {
            materials.forEach(material => {
                const props = renderer.properties.get(material), program = props && props.currentProgram;
                if (program && !program.__rrWaitPromise) { program.__rrWaitPromise = promise; trackedProgs.push(program); }
                if (props && props.programs && props.programs.forEach) props.programs.forEach(each => {
                    if (each && !each.__rrWaitPromise) { each.__rrWaitPromise = promise; trackedProgs.push(each); }
                });
            });
        } catch (error) { /* non-fatal */ }
        return promise;
    },
    /**
     * Reads wait for quiet. The GPU process answers a read (a program's uniforms and attributes, at its first use)
     * after everything sent before it, and builds each new program's shaders in that same queue: a program long
     * linked, read while newer ones were building, waited for all of them. Three such reads were 2.9 s of the
     * 48th to 51st seconds of a first visit to North Haven (2026-11-10). So a linked program is read only while
     * no compile begun here is still in flight, no new compile is begun while a read is owed (the ones in flight
     * land, the reads go, the next are begun), and a material is not drawn until its program has been read.
     * `readWhenQuiet = false` reads as each program links and draws what is linked, as before.
     */
    readWhenQuiet: true,
    _inFlight: 0,
    _inFlightBy: null,
    _quietWaits: 0,
    inFlightFor(renderer) {
        if (renderer && typeof renderer === "object" && this._inFlightBy) return this._inFlightBy.get(renderer) || 0;
        return renderer && typeof renderer === "object" ? 0 : this._inFlight;
    },
    /** The longest a read waits for quiet: long enough for fast parallel compile waves, short enough that one slow background compile never holds already-linked party/weapon/NPC meshes invisible for seconds. */
    QUIET_WAIT_MS: 400,
    /** Shorter quiet wait when a priority/urgent program (party, held weapon, battle actor) is at the head of `_toRead`. */
    PRIORITY_QUIET_WAIT_MS: 150,
    quiet() { return !this.readWhenQuiet || this._inFlight <= 0; },
    /** Whether a read is waiting its turn: no new compile is begun until it has gone. */
    readsOwed() { return this.readWhenQuiet && (this._toRead.length > 0 || this._quietWaits > 0); },
    /** A compile begun elsewhere (a merged character's warm, the light bake): in flight until its promise settles. */
    track(promise) {
        if (!promise || typeof promise.then !== "function") return promise;
        this._inFlight++;
        let flying = true;
        const landed = () => { if (flying) { flying = false; this._inFlight--; } };
        promise.then(landed, landed);
        if (typeof setTimeout === "function") { const timer = setTimeout(landed, this.TIMEOUT_MS); if (timer && typeof timer.unref === "function") timer.unref(); }
        return promise;
    },
    /** Resolves once nothing is in flight, or after QUIET_WAIT_MS; new compiles are held meanwhile. */
    whenQuiet() {
        if (this.quiet()) return Promise.resolve(true);
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const from = clock();
        this._quietWaits++;
        return new Promise(resolve => {
            const check = () => {
                const calm = this.quiet();
                if (calm || clock() - from > this.QUIET_WAIT_MS) { this._quietWaits--; resolve(calm); } else setTimeout(check, 10);
            };
            setTimeout(check, 10);
        });
    },
    /** Whether every program of a material has had its uniforms read (`readSoon`, or a draw). */
    wasRead(renderer, material) {
        try {
            const props = renderer.properties.get(material), program = props && props.currentProgram;
            if (!program) return false;
            let read = !!program.__rrUniformsRead;
            if (read && props.programs && props.programs.forEach) props.programs.forEach(each => { if (each && !each.__rrUniformsRead) read = false; });
            return read;
        } catch (error) { return false; }
    },
    /**
     * A linked program's uniforms and attributes are read from the driver
     * at its first draw (three's onFirstUse): a wait on the GPU process,
     * which while a map arrives has uploads and compiles queued ahead of it
     * (29 ms for one program on the Radeon). Read here instead, in the idle
     * time between frames, as each program reports linked; the first draw
     * then finds them read. `readEarly = false` leaves it to the first draw.
     */
    readEarly: true,
    _toRead: [],
    /** Until when (performance.now) nothing drawn is seen (Spriteset_Map.updateReactor3DWarm): reads go UNSEEN_READS at a time. */
    unseenUntil: 0,
    UNSEEN_READS: 64,
    /** Milliseconds of program-uniform reads per idle tick during live play (0: uncapped). Stops 4x blocking reads stacking into 150-900 ms hitches on Intel OpenGL. */
    READ_BUDGET_MS: 4,
    /** Drain queued program-uniform reads right now while loading behind a dark screen (`unseenUntil`), so `readsOwed()` does not stall arrival warming for 100 ms per batch. */
    drainUnseenReads() {
        const list = this._toRead;
        if (!list.length || !this.quiet()) return 0;
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        if (!(clock() < this.unseenUntil)) return 0;
        let done = 0;
        while (list.length && done < this.UNSEEN_READS) {
            const program = list.shift();
            if (!program.program || program.__rrUniformsRead) continue;
            try { program.getUniforms(); program.getAttributes(); } catch (error) { /* drawn as before */ }
            program.__rrUniformsRead = true;
            done++;
        }
        if (!list.length) this._readScheduled = false;
        return done;
    },
    /** Queues a linked program's read; true once it has been read (or there is nothing to read). */
    readSoon(program, urgent) {
        if (!this.readEarly || !program || program.__rrUniformsRead || !program.program || typeof program.getUniforms !== "function") return true;
        if (program.__rrReadQueued) {
            if (urgent && !program.__rrUrgentRead) {
                program.__rrUrgentRead = true;
                const idx = this._toRead.indexOf(program);
                if (idx > 0) { this._toRead.splice(idx, 1); this._toRead.unshift(program); }
            }
            return false;
        }
        program.__rrReadQueued = true;
        if (urgent) { program.__rrUrgentRead = true; this._toRead.unshift(program); }
        else this._toRead.push(program);
        if (this._readScheduled) return false;
        this._readScheduled = true;
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const later = fn => {
            if (clock() < this.unseenUntil) { setTimeout(fn, 0); return; }
            if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 16 });
            else setTimeout(fn, 0);
        };
        const run = deadline => {
            const list = this._toRead;
            if (!list.length) { this._readScheduled = false; return; }
            // Not while a compile is in flight (`readWhenQuiet`), for QUIET_WAIT_MS at most
            // (or PRIORITY_QUIET_WAIT_MS when a priority/urgent program like a held weapon is waiting at the head).
            if (!this.quiet()) {
                if (!this._readHeldFrom) this._readHeldFrom = clock();
                const waitCap = list[0] && list[0].__rrUrgentRead && this.PRIORITY_QUIET_WAIT_MS > 0 ? this.PRIORITY_QUIET_WAIT_MS : this.QUIET_WAIT_MS;
                if (clock() - this._readHeldFrom <= waitCap) { later(run); return; }
            }
            this._readHeldFrom = 0;
            // A few at a time, while the frame's idle time lasts; more while nothing is seen (a map's unseen draws).
            // During play, on a serial driver (no parallel compile), read at most one program per tick
            // and stop once READ_BUDGET_MS is spent so gl.getProgramParameter never stacks multiple stalls in one frame.
            const t0 = clock(), unseen = t0 < this.unseenUntil;
            const serial = !unseen && !!this._serialActive;
            const most = unseen ? this.UNSEEN_READS : (serial ? 1 : 4);
            const budgetMs = unseen ? 0 : this.READ_BUDGET_MS;
            for (let n = 0; list.length && n < most && (n === 0 || unseen || !deadline || deadline.didTimeout || deadline.timeRemaining() > 3); n++) {
                if (n > 0 && budgetMs > 0 && clock() - t0 >= budgetMs) break;
                const program = list.shift();
                // A program destroyed while it waited has nothing to read.
                if (!program.program || program.__rrUniformsRead) continue;
                try { program.getUniforms(); program.getAttributes(); } catch (error) { /* drawn as before */ }
                program.__rrUniformsRead = true;
            }
            if (list.length) later(run); else this._readScheduled = false;
        };
        later(run);
        return false;
    },
    /**
     * A material other work waits on (the shadow rows' sentinel: until it draws, no shadow is drawn) is not held
     * behind the map's own: its compile is begun whatever the frame's budget and whatever reads are owed, and its
     * program is read the moment it links. It is one small program. Marked by `material.__rrUrgent`.
     */
    readNow(program) {
        if (!program || program.__rrUniformsRead || !program.program || typeof program.getUniforms !== "function") return;
        try { program.getUniforms(); program.getAttributes(); } catch (error) { /* read by its draw, as before */ }
        program.__rrUniformsRead = true;
    },
    /** Whether a material may be drawn now; starts its compile when it has none. */
    // Programs started a frame at most: building each one's source is CPU
    // work too (a map's first frame spent 200 ms on it).
    COMPILES_PER_FRAME: 6,
    /** Programs started per live frame during gameplay (`now >= unseenUntil`) so ANGLE/D3D11 never stalls SwapBuffers. */
    LIVE_COMPILES_PER_FRAME: 2,
    /** Milliseconds of cached/new `start()` calls per live frame so warm revisits with hundreds of materials stay responsive. */
    START_BUDGET_MS: 4,
    _startMs: 0,
    /** Weak-GPU per-frame and concurrent in-flight compile caps so DX11/Vulkan/GL drivers never stall for seconds under 30+ parallel compiles. */
    WEAK_COMPILES_PER_FRAME: 2,
    WEAK_PASS_COMPILES_PER_FRAME: 4,
    WEAK_MAX_IN_FLIGHT: 3,
    /** Weak-GPU unseen loading caps (behind dark spinner) so integrated GPUs finish arrival warming in parallel without saturating ANGLE's FXC compiler pool. */
    WEAK_UNSEEN_COMPILES_PER_FRAME: 3,
    WEAK_UNSEEN_MAX_IN_FLIGHT: 2,
    /** Concurrent in-flight compile cap on all GPUs during live frames so ANGLE's FXC/shader thread pool never backs up and freezes getProgramParameter. */
    MAX_IN_FLIGHT: 3,
    /** Concurrent in-flight compile cap behind dark loading screens (`unseenUntil`) so ANGLE compiles waves cleanly without multi-second FXC contention stalls. */
    UNSEEN_MAX_IN_FLIGHT: 3,
    /** Milliseconds of `start()` calls per unseen loading frame so big maps never stall the main thread for >1 s in one tick. */
    UNSEEN_START_BUDGET_MS: 16,
    /** Milliseconds per frame spent binding materials whose WebGLProgram bucket is already compiled (never creates new compiles). */
    LIVE_BUCKET_BIND_MS: 6,
    UNSEEN_BUCKET_BIND_MS: 24,
    _bucketBindMs: 0,
    _bucketCreatedThisFrame: false,
    _warmBuckets: null,
    /** Reflection/mirror/opening compiles begun per live frame once main-pass meshes are warm. */
    LIVE_PASS_COMPILES_PER_FRAME: 1,
    /** Concurrent in-flight compile cap for reflection/mirror/opening passes during live play. */
    LIVE_PASS_MAX_IN_FLIGHT: 1,
    // A reflection pass's own programs begun a frame (passHide): the driver builds them on its threads, and a
    // map's materials come into the reflection over a few frames without flooding ANGLE.
    PASS_COMPILES_PER_FRAME: 6,
    /**
     * Milliseconds since a material was last drawn within which a recompile is drawn as before.
     * In the game, one out of sight longer than this that comes back into a view drawn all along,
     * needing another program (it changed while unseen: shadows came on, a map's plants revealed
     * by a border crossing), waits for it as a new one does: nothing on screen disappears and
     * nothing coming into view stops the frame. A view that was itself not drawn for as long (a
     * menu over the map, the editor's still view) draws its recompiles as before.
     */
    SEEN_MS: 250,
    fogKind(scene) {
        const f = scene && scene.fog;
        return f ? (f.isFogExp2 ? 2 : 1) : 0;
    },
    /** Matches three.js WebGLRenderer: only PBR and Phong materials sample `scene.environment`. */
    usesSceneEnv(material) {
        return !!(material && (material.isMeshStandardMaterial || material.isMeshPhysicalMaterial || material.isMeshPhongMaterial));
    },
    wantEnvFor(material, sceneEnv) {
        if (!material) return null;
        if (material.envMap) return material.envMap;
        return this.usesSceneEnv(material) ? (sceneEnv || null) : null;
    },
    envMismatchFor(material, props, wantEnv) {
        if (!props) return false;
        if (material.envMap) return props.envMap !== undefined && props.envMap !== material.envMap;
        if (!this.usesSceneEnv(material)) return false;
        // three.js stores raw `scene.environment` on `props.environment` and the PMREM texture on `props.envMap`.
        if (props.environment !== undefined) return props.environment !== wantEnv;
        return props.envMap !== undefined && props.envMap !== wantEnv;
    },
    featMask() {
        const f = Reactor3D.mapShaderFeatures ? Reactor3D.mapShaderFeatures() : null;
        if (!f) return 0;
        return (f.levelCut ? 1 : 0) | (f.waterVol ? 2 : 0) | (f.lightGrid ? 4 : 0)
            | (f.lightVolume ? 8 : 0) | (f.sunOnlyShadow ? 16 : 0) | (f.needVertexFace ? 32 : 0);
    },
    /** Safe customProgramCacheKey reader used to catch any feature/map shader key drift before renderer.render. */
    customKeyOf(material) {
        if (!material || typeof material.customProgramCacheKey !== "function") return "";
        try { return String(material.customProgramCacheKey() || ""); } catch (error) { return ""; }
    },
    /**
     * Compact key grouping materials/objects that share the same compiled WebGLProgram in Three.js's program cache.
     * Used so materials hitting an already-compiled program bind immediately instead of staying invisible behind
     * `_startCapped` / `inFlightCap` / `readsOwed` while unrelated shaders compile.
     */
    programBucketKey(material, object, fk, passCs, wantEnv, featBits, curKey) {
        if (!material) return "";
        const g = object && object.geometry;
        const attrs = g && g.attributes;
        const morph = !!(g && g.morphAttributes && g.morphAttributes.position && g.morphAttributes.position.length > 0);
        const f1 = (material.map ? 1 : 0) | (material.alphaMap ? 2 : 0) | (material.aoMap ? 4 : 0)
            | (material.bumpMap ? 8 : 0) | (material.normalMap ? 16 : 0) | (material.roughnessMap ? 32 : 0)
            | (material.metalnessMap ? 64 : 0) | (material.emissiveMap ? 128 : 0) | (material.lightMap ? 256 : 0)
            | (wantEnv ? 512 : 0) | (material.transparent ? 1024 : 0) | (material.alphaTest > 0 ? 2048 : 0)
            | (material.vertexColors ? 4096 : 0) | (material.flatShading ? 8192 : 0) | (material.dithering ? 16384 : 0)
            | (material.toneMapped ? 32768 : 0) | (material.premultipliedAlpha ? 65536 : 0) | (material.wireframe ? 131072 : 0)
            | (material.depthTest === false ? 262144 : 0) | (material.depthWrite === false ? 524288 : 0)
            | ((material.side & 3) << 20) | ((material.blending & 7) << 22) | ((material.fog ? (fk & 3) : 0) << 25);
        const f2 = (object && object.isSkinnedMesh ? 1 : 0) | (object && object.isInstancedMesh ? 2 : 0)
            | (object && object.isInstancedMesh && object.instanceColor ? 4 : 0) | (morph ? 8 : 0)
            | (attrs && attrs.uv1 ? 16 : 0) | (attrs && attrs.tangent ? 32 : 0)
            | (attrs && attrs.color ? ((attrs.color.itemSize & 7) << 6) : 0)
            | (object && object.receiveShadow ? 512 : 0)
            | ((featBits & 0x3f) << 10);
        let defKey = "";
        if (material.defines) {
            for (const dk in material.defines) defKey += dk + "=" + material.defines[dk] + ";";
        }
        const ck = curKey !== undefined ? curKey : this.customKeyOf(material);
        return material.type + "|" + f1 + "|" + f2 + "|" + (passCs || "") + "|" + defKey + "|" + ck;
    },
    _bucketsFor(renderer) {
        if (!renderer || typeof renderer !== "object") return null;
        if (!this._warmBuckets) this._warmBuckets = new WeakMap();
        let set = this._warmBuckets.get(renderer);
        if (!set) this._warmBuckets.set(renderer, set = new Set());
        return set;
    },
    /**
     * Single centralized admission gate for ALL shader compile callers across the engine
     * (main pass, reflections/mirrors/openings, GeometryDetail LODs, shadow casters, HalfLight/HalfHaze,
     * LayeredParts). Enforces priority ("urgent" > "main" > "secondary") and global in-flight/per-frame caps
     * so no subsystem can ever flood ANGLE's shader compiler or starve visible meshes.
     */
    canStart(renderer, opts) {
        if (!this.enabled) return true;
        const o = opts || {};
        if (o.urgent || o.priority === "urgent") return true;
        const now = o.now !== undefined ? o.now : (typeof performance !== "undefined" ? performance.now() : Date.now());
        const unseen = now < (this.unseenUntil || 0);
        // During unseen arrival behind the dark loading screen, do NOT pause new shader launches on `readsOwed()`
        // so all CPU FXC threads stay saturated in parallel; reads drain cleanly once the wave lands.
        if (!unseen && this.readsOwed()) return false;
        const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        const serial = o.serial !== undefined ? o.serial : this.serial(renderer);
        const inFlight = this.inFlightFor(renderer);
        if (o.priority === "secondary") {
            if (!o.allowWhileHidden && this.lastHidden > 0) return false;
            const cap = unseen ? (o.unseenCap || 4) : (o.liveCap || 1);
            if ((o.started || 0) >= cap) return false;
            if (!serial && o.maxInFlight !== 0) {
                const liveFlight = o.maxInFlight > 0 ? o.maxInFlight : (weak ? this.WEAK_MAX_IN_FLIGHT : this.MAX_IN_FLIGHT);
                const unseenFlight = weak ? (this.WEAK_UNSEEN_MAX_IN_FLIGHT || 8) : (this.UNSEEN_MAX_IN_FLIGHT || 16);
                const flightCap = unseen ? unseenFlight : liveFlight;
                if (flightCap > 0 && inFlight >= flightCap) return false;
            }
            return true;
        }
        // Main-pass priority
        if (this._startedThisFrame >= this.COMPILES_PER_FRAME) return false;
        const livePlay = !unseen && !this.inEditor() && !serial;
        if (livePlay && this.LIVE_COMPILES_PER_FRAME > 0 && this._startedThisFrame >= this.LIVE_COMPILES_PER_FRAME) return false;
        if (!serial && unseen) {
            const unseenCap = weak ? (this.WEAK_UNSEEN_MAX_IN_FLIGHT || 8) : (this.UNSEEN_MAX_IN_FLIGHT || 8);
            if (unseenCap > 0 && inFlight >= unseenCap) return false;
            if (this.UNSEEN_START_BUDGET_MS > 0 && this._startMs >= this.UNSEEN_START_BUDGET_MS) return false;
            if (weak && this._startedThisFrame >= (this.WEAK_UNSEEN_COMPILES_PER_FRAME || 8)) return false;
        }
        if (!unseen && ((!serial && this.MAX_IN_FLIGHT > 0 && inFlight >= this.MAX_IN_FLIGHT)
            || (this.START_BUDGET_MS > 0 && this._startMs >= this.START_BUDGET_MS))) return false;
        if (weak && !unseen && (this._startedThisFrame >= this.WEAK_COMPILES_PER_FRAME || inFlight >= this.WEAK_MAX_IN_FLIGHT)) return false;
        if (serial && this._startedThisFrame >= this.SERIAL_COMPILES_PER_FRAME) return false;
        return true;
    },
    materialReady(renderer, material, mesh, scene, camera, now, passCs, sceneEnv) {
        const props = renderer.properties.get(material);
        const program = props && props.currentProgram;
        const fk = this.fogKind(scene);
        const propsFog = props ? (props.fog ? (props.fog.isFogExp2 ? 2 : 1) : 0) : -1;
        const fogMismatch = material.fog === true && propsFog !== fk;
        const csMismatch = !!(passCs && props && props.outputColorSpace !== undefined && props.outputColorSpace !== passCs);
        const wantEnv = this.wantEnvFor(material, sceneEnv);
        const envMismatch = this.envMismatchFor(material, props, wantEnv);
        const featBits = this._featBits;
        const featMismatch = featBits !== undefined && material.__rrWarmFeat !== undefined && material.__rrWarmFeat !== featBits;
        const curKey = this._curKey !== undefined ? this._curKey : (material.__rrWarmKey !== undefined ? this.customKeyOf(material) : undefined);
        const keyMismatch = material.__rrWarmKey !== undefined && material.__rrWarmKey !== curKey;
        // In view and being rebuilt (`recompile`): drawn with the program it has until the next one is ready.
        if (this.holdRecompiles) { const job = this._recompiles.get(material); if (job) return this.recompile(renderer, material, mesh, scene, camera, now, props, job, passCs, wantEnv); }
        if (program && props.__version === material.version && !fogMismatch && !csMismatch && !envMismatch && !featMismatch && !keyMismatch) {
            // Its program begun elsewhere (a merged character's warm, the capture) and still compiling: its first draw
            // would wait for the driver on the main thread. Held until linked (asked without waiting), as a new
            // compile is. On a cold shader cache the first Reactor room's first seconds waited 1.27 s this way (2026-11-05).
            // Only one never drawn: a material drawn before is never held (one that changes every frame would stay hidden).
            // Linked, and not read yet: read when quiet (`readSoon`), and held until then, as an unlinked one is.
            if (material.__rrUrgent && typeof program.isReady === "function" && program.isReady()) {
                if (this.quiet()) this.readNow(program);
                else this.readSoon(program, true);
            }
            const neverRead = !!(program.__rrArraysLazy && !program.__rrUniformsRead);
            if (this.holdUnlinked && (!material.__rrSeen || neverRead) && typeof program.isReady === "function") {
                let isLinked = !!(program.__rrLinked || program.__rrUniformsRead);
                if (!isLinked) {
                    // Never poll gl.getProgramParameter(COMPLETION_STATUS_KHR) more than once per 16 ms per
                    // WebGLProgram (even during unseen arrival), so 400+ cloned materials sharing a compiling
                    // program do not flood the GPU process with hundreds of synchronous IPC queries per frame.
                    const pollGap = now >= this.unseenUntil ? 20 : 16;
                    const skipPoll = typeof document !== "undefined" && !this.inEditor() && program.__rrPollAt && now - program.__rrPollAt < pollGap;
                    if (!skipPoll) {
                        isLinked = !!program.isReady();
                        if (isLinked) program.__rrLinked = true;
                        else if (typeof document !== "undefined" && !this.inEditor()) program.__rrPollAt = now;
                    }
                }
                if (!isLinked || (this.readWhenQuiet && this.readEarly && !this.readSoon(program, !!(material.__rrUrgent || material.__rrPriority)))) {
                    const since = this._unlinked.get(material);
                    if (since === undefined) { this._unlinked.set(material, now); return false; }
                    return now - since > this.TIMEOUT_MS;
                }
            }
            return true;
        }
        let state = this._materials.get(material);
        // Fast path: material is already compiling its first program for this exact pass state; avoid
        // repeating customProgramCacheKey/programBucketKey work across hundreds of hidden meshes per frame.
        if (state && !state.ready && !state.returning && !program
            && state.version === material.version
            && (material.fog !== true || state.fogKind === fk)
            && (!passCs || state.passCs === passCs)
            && state.env === wantEnv) {
            return now - state.started > this.TIMEOUT_MS;
        }
        // Coming back into view with its program to change: held while it compiles, the wait counted from now.
        // A new material whose first compile began here and that has not been drawn since is still
        // waiting for that compile: its program is the one being built, not one it comes back to.
        const seen = material.__rrSeen || 0;
        const waitingFirst = !!state && !state.returning && (!seen || seen < state.started);
        const returning = !!program && this._viewKept && !waitingFirst && !(now - seen <= this.SEEN_MS);
        if (this.holdRecompiles && program && seen && !waitingFirst && !returning) return this.recompile(renderer, material, mesh, scene, camera, now, props, null, passCs, wantEnv);
        if (returning && state && state.version === material.version && (!material.fog || state.fogKind === fk) && (!passCs || state.passCs === passCs) && state.env === wantEnv && state.returning) return state.ready || now - state.started > this.TIMEOUT_MS;
        // Drawn a moment ago (another variant, or a recompile): not held; in the game, a never-drawn material with a program from another pass still warms up.
        // Still guard unread lazy programs so renderer.render never triggers synchronous onFirstUse -> gl.getProgramParameter(ACTIVE_UNIFORMS).
        if (!state && program && (seen || this.inEditor()) && !returning) {
            if (this.holdUnlinked && !this.inEditor() && program.__rrArraysLazy && !program.__rrUniformsRead && this.readWhenQuiet && this.readEarly) {
                if (!this.readSoon(program)) {
                    const since = this._unlinked.get(material);
                    if (since === undefined) { this._unlinked.set(material, now); return false; }
                    return now - since > this.TIMEOUT_MS;
                }
            }
            return true;
        }
        // Changed since its compile began (shadows came on during the first
        // frame and every lit material took its shadow variant): compile the
        // variant the draw will ask for. The timeout runs from the first ask.
        if (!state || state.version !== material.version || (material.fog === true && state.fogKind !== fk) || (passCs && state.passCs !== passCs) || state.env !== wantEnv || (state.customKey !== undefined && state.customKey !== curKey) || (returning && !state.returning)) {
            const buckets = this._bucketsFor(renderer);
            const bucketKey = buckets ? this.programBucketKey(material, mesh, fk, passCs, wantEnv, featBits, curKey) : "";
            const unseenNow = now < (this.unseenUntil || 0);
            const bucketCapMs = unseenNow ? this.UNSEEN_BUCKET_BIND_MS : this.LIVE_BUCKET_BIND_MS;
            const cachedBucketHit = !!(!this._serialActive && buckets && bucketKey && buckets.has(bucketKey) && !this._bucketCreatedThisFrame && (this._bucketBindMs || 0) < bucketCapMs);
            if (!cachedBucketHit) {
                if (this._startCapped && !material.__rrUrgent) return false;
                if (!this.canStart(renderer, { priority: "main", urgent: !!material.__rrUrgent, serial: this._serialActive, now })) {
                    if (!material.__rrUrgent) this._startCapped = true;
                    return false;
                }
            }
            const beforeP = renderer && renderer.info && renderer.info.programs ? renderer.info.programs.length : -1;
            const bindT0 = cachedBucketHit ? (typeof performance !== "undefined" ? performance.now() : Date.now()) : 0;
            state = this.start(renderer, material, mesh, scene, camera, now, returning ? null : state, passCs, wantEnv);
            state.returning = returning;
            state.customKey = curKey;
            const afterP = renderer && renderer.info && renderer.info.programs ? renderer.info.programs.length : -1;
            if (cachedBucketHit) {
                this._bucketBindMs = (this._bucketBindMs || 0) + ((typeof performance !== "undefined" ? performance.now() : Date.now()) - bindT0);
                if (beforeP >= 0 && afterP > beforeP) {
                    // Rare bucket collision: created a genuinely new program, so disable bucket bypass for the rest of this frame.
                    this._bucketCreatedThisFrame = true;
                    buckets.delete(bucketKey);
                }
            } else if (buckets && bucketKey) {
                buckets.add(bucketKey);
            }
        }
        return state.ready || now - state.started > this.TIMEOUT_MS;
    },
    /**
     * A material in view that changed (shadows came on or went with a quality level, and every lit material takes
     * its other variant) keeps drawing with the program it has while the next one is built, then takes it. Before,
     * the few a frame's budget allowed were drawn at once, each waiting on the driver for its new program, and the
     * rest sat out of the picture until their turn: 0.8 to 2.9 s of stopped frames and pieces of the map missing
     * for seconds, each time Auto changed such a level on a machine that had not built those programs before
     * (North Haven, 2026-11-10). three is told the material has not changed (its record's version) and is pointed
     * back at the old program, which stays in the material's own table; once the new one is linked and read, the
     * record's version is cleared and three takes the new program at the next draw, from that table, without
     * building anything. Always true (drawn); `_unsettled` says it is still the old program (not to be marked ready).
     * `holdRecompiles = false` draws a changed material at once, as before.
     */
    holdRecompiles: true,
    /** Milliseconds a frame spends beginning such rebuilds (most find their program built already, by another material). */
    RECOMPILE_MS: 4,
    /** A material changed again within this long of its last change is one that keeps changing: drawn at once. */
    CHANGING_MS: 1000,
    /** New programs begun a frame for such rebuilds (one a frame measured no better than six: 1.1 s against 0.6 s in frames over 100 ms, a run each). */
    RECOMPILES_PER_FRAME: 6,
    /** On a driver without parallel compile, start fewer live recompiles per frame (old program stays drawn seamlessly meanwhile). */
    SERIAL_RECOMPILES_PER_FRAME: 1,
    _recompiles: new WeakMap(),
    _recompileMs: 0,
    held: 0,
    recompile(renderer, material, mesh, scene, camera, now, props, job, passCs, wantEnv) {
        const fk = this.fogKind(scene);
        const curKey = this._curKey !== undefined ? this._curKey : this.customKeyOf(material);
        const fogSwap = material.fog === true && (job ? job.fogKind !== fk : (props ? (props.fog ? (props.fog.isFogExp2 ? 2 : 1) : 0) : -1) !== fk);
        const passSwap = !!(passCs && (job ? job.passCs !== passCs : (props && props.outputColorSpace !== undefined && props.outputColorSpace !== passCs)))
            || !!(job ? job.env !== wantEnv : this.envMismatchFor(material, props, wantEnv));
        const keySwap = !!(job ? job.customKey !== curKey : (material.__rrWarmKey !== undefined && material.__rrWarmKey !== curKey));
        if (!job || job.version !== material.version || fogSwap || passSwap || keySwap) {
            // One that changes again and again (a look under a slider, a material rewritten every frame) is drawn at
            // once, as before: each change would begin a compile here, and it would never catch up with itself.
            // A scene-wide fog/colorSpace/envMap/shader-key toggle still paces through recompile even when toggled twice in a second.
            if (!fogSwap && !passSwap && !keySwap) {
                const last = material.__rrChangedAt;
                material.__rrChangedAt = now;
                if (last !== undefined && now >= last && now - last < this.CHANGING_MS) {
                    if (job) { this._recompiles.delete(material); props.__version = -1; props.fog = undefined; }
                    return true;
                }
            }
            // Changed again while it was being built (but not at once): the newest is built instead, the old program still drawing.
            if (!job) this.held++;
            job = { old: job ? job.old : props.currentProgram, version: material.version, fogKind: fk, passCs, env: wantEnv, customKey: curKey, state: null, asked: now };
        }
        this._recompiles.set(material, job);
        const maxRecompiles = (now >= this.unseenUntil && this.SERIAL_RECOMPILES_PER_FRAME > 0 && this.serial(renderer))
            ? this.SERIAL_RECOMPILES_PER_FRAME : this.RECOMPILES_PER_FRAME;
        const flightCap = now < this.unseenUntil ? this.UNSEEN_MAX_IN_FLIGHT : this.MAX_IN_FLIGHT;
        if (!job.state && this._startedThisFrame < maxRecompiles && this._recompileMs < this.RECOMPILE_MS && !this.readsOwed()
            && !(flightCap > 0 && this.inFlightFor(renderer) >= flightCap && !this._serialActive)) {
            const clock = typeof performance !== "undefined" ? performance : Date, from = clock.now();
            job.state = this.start(renderer, material, mesh, scene, camera, now, null, passCs, wantEnv);
            this._recompileMs += clock.now() - from;
        }
        const done = !!job.state && (job.state.ready || now - job.state.started > this.TIMEOUT_MS);
        if (done || now - job.asked > this.TIMEOUT_MS * 4) {
            this._recompiles.delete(material);
            // three takes the new program at this draw (built and read; overdue, it waits for it as before).
            props.__version = -1;
            props.fog = undefined;
            return true;
        }
        if (props.currentProgram !== job.old) { props.currentProgram = job.old; props.uniformsList = null; }
        props.__version = material.version;
        if (material.fog === true && scene) props.fog = scene.fog;
        if (passCs && props.outputColorSpace !== undefined) props.outputColorSpace = passCs;
        if (material.envMap) {
            if (props.envMap !== undefined) props.envMap = wantEnv;
        } else if (this.usesSceneEnv(material)) {
            if (props.environment !== undefined) props.environment = wantEnv;
            else if (props.envMap !== undefined) props.envMap = wantEnv;
        }
        this._unsettled = true;
        return true;
    },
    /** A material's compile begun, for the mesh that wears it; its record. */
    start(renderer, material, mesh, scene, camera, now, state, passCs, wantEnv) {
        const startAt = typeof performance !== "undefined" ? performance.now() : Date.now();
        const beforeProgs = renderer && renderer.info && renderer.info.programs ? renderer.info.programs.length : -1;
        this._startedThisFrame++;
        const next = { started: state ? state.started : now, ready: false, version: material.version, fogKind: this.fogKind(scene), passCs, env: wantEnv };
        this._materials.set(material, next);
        try {
            this.compileGuarded(renderer, mesh, camera, scene).then(() => { next.ready = true; }, () => { next.ready = true; });
        } catch (error) { next.ready = true; }
        // The compile itself marks a see-through two-sided material changed (three builds its back and its
        // front program in turn), so the version it leaves is the one this compile was for: the next draw
        // must find the material unchanged, or it would start over on every draw and never show the mesh.
        next.version = material.version;
        // A program another material already draws with (the haze of the map entered, a second lamp's glow) is not waited for.
        // Skip synchronous `linked()` (gl.getProgramParameter) when a brand-new WebGLProgram was just created.
        const createdProgram = beforeProgs >= 0 && renderer.info.programs.length > beforeProgs;
        if (createdProgram && Reactor3D.cacheUniformArrays) Reactor3D.cacheUniformArrays(renderer, true);
        if (!createdProgram) {
            // Only charge the per-frame compile cap when a new WebGLProgram was actually created; cached program hits are instant.
            if (beforeProgs >= 0 && renderer.info.programs.length === beforeProgs && this._startedThisFrame > 0) this._startedThisFrame--;
            if (this.linked(renderer, material) && (!this.readWhenQuiet || !this.readEarly || this.wasRead(renderer, material))) {
                next.ready = true;
            }
        }
        if (Reactor3D.ProgramCache) Reactor3D.ProgramCache.keep(renderer);
        this._startMs = (this._startMs || 0) + ((typeof performance !== "undefined" ? performance.now() : Date.now()) - startAt);
        return next;
    },
    /** Whether every program of a material is linked now. */
    linked(renderer, material) {
        try {
            const props = renderer.properties.get(material), program = props && props.currentProgram;
            if (!program || typeof program.isReady !== "function" || !program.isReady()) return false;
            let ready = true;
            if (props.programs && props.programs.forEach) props.programs.forEach(each => { if (each && each.isReady && !each.isReady()) ready = false; });
            return ready;
        } catch (error) { return false; }
    },
    /**
     * Skip the full SceneWalk once a scene has settled (re-checked every SETTLED_STRIDE frames or on scene/shadow/quality
     * change), while still checking the flat list of active settled materials every frame (~3 us vs ~380 us on Iris Xe) so
     * any `material.needsUpdate = true`, `map` swap, or shadow/quality toggle triggers a full scan on that exact frame.
     */
    SKIP_SETTLED: true,
    PASS_SKIP_SETTLED: true,
    SETTLED_STRIDE: 300,
    /** Pure O(1) signature hash of pass feature bits, DrawBatches generation, and top-level/models counts (no scene traversal). */
    _sigHash(scene, extra) {
        const ex = extra | 0;
        let h = (2166136261 ^ ex) >>> 0;
        if (Reactor3D.DrawBatches) {
            const batchGen = ((Reactor3D.DrawBatches._serial | 0) + ((Reactor3D.DrawBatches._buildGen | 0) << 12));
            h = Math.imul(h ^ batchGen, 16777619) >>> 0;
        }
        if (scene) {
            const slen = scene.children ? scene.children.length : 0;
            const cg = scene._rrModelsGroup || (typeof scene.getObjectByName === "function" ? (scene._rrModelsGroup = scene.getObjectByName("character-models")) : null) || (scene.userData && scene.userData.rrModelsGroup);
            const mlen = cg && cg.children ? cg.children.length : 0;
            h = Math.imul(h ^ ((slen << 16) ^ mlen), 16777619) >>> 0;
        }
        return h;
    },
    /** Zero-closure recursive scan collecting only newly visible, child-changed, or material-changed holders/meshes not yet stamped for `ex`. */
    _walkUnwarmed(node, ex, passMask, stampSeenNow, out) {
        if (!node.visible) return;
        const ch = node.children;
        const len = ch ? ch.length : 0;
        if (len === 0) return;
        if (node.name === "character-models") {
            if (node.name === "pieces" || node.name === "foliage") {
            const ksig = (len << 16) ^ (ch[0] ? (ch[0].id | 0) : 0) ^ (ch[len - 1] ? (ch[len - 1].id | 0) : 0);
            if (!stampSeenNow && node.__rrWarmSig === ex && node.__rrWarmKids === ksig) return;
        }
        for (let i = 0; i < len; i++) {
                const c = ch[i];
                if (!c) continue;
                // Check layer 0 mask BEFORE reading c.visible so StillCrowd-absorbed still-parts skip their JS visible getter.
                if (c.layers && c.layers.mask === 0) continue;
                const ud = c.userData;
                const owner = ud && ud.rrStillPartsFor;
                const frustumHid = c.__rrFrustumHidden || (owner && owner.__rrFrustumHidden);
                if (frustumHid) continue;
                if (owner ? !owner.visible : !c.visible) continue;
                const clen = c.children ? c.children.length : 0;
                const cid = clen > 0 && c.children[0] ? (c.children[0].id | 0) : 0;
                const ksig = (clen << 16) ^ cid;
                if (c.__rrWarmSig !== ex || c.__rrWarmKids !== ksig) out.push(c);
                else if (stampSeenNow) this._stampVisibleSeen(c, stampSeenNow);
            }
            return;
        }
        if (node.name === "pieces" || node.name === "foliage") {
            const ksig = (len << 16) ^ (ch[0] ? (ch[0].id | 0) : 0) ^ (ch[len - 1] ? (ch[len - 1].id | 0) : 0);
            if (!stampSeenNow && node.__rrWarmSig === ex && node.__rrWarmKids === ksig) return;
        }
        for (let i = 0; i < len; i++) {
            const c = ch[i];
            if (!c || c.isLight || !c.visible) continue;
            if (c.isMesh || c.isSprite || c.isPoints || c.isLine) {
                const mat = c.material;
                if (mat) {
                    if (c.__rrWarmSig !== ex) out.push(c);
                    else if (Array.isArray(mat)) {
                        let bad = false;
                        for (let m = 0; m < mat.length; m++) {
                            const mi = mat[m];
                            if (!mi || !mi.visible) continue;
                            if (mi.__rrWarm !== mi.version || mi.__rrWarmGen !== this._contextGen || !((mi.__rrWarmMask || 0) & passMask)) { bad = true; break; }
                            if (stampSeenNow) mi.__rrSeen = stampSeenNow;
                        }
                        if (bad) out.push(c);
                    } else if (mat.visible) {
                        if (mat.__rrWarm !== mat.version || mat.__rrWarmGen !== this._contextGen || !((mat.__rrWarmMask || 0) & passMask)) out.push(c);
                        else if (stampSeenNow) mat.__rrSeen = stampSeenNow;
                    }
                }
                continue;
            }
            if (c.children && c.children.length) this._walkUnwarmed(c, ex, passMask, stampSeenNow, out);
        }
    },
    _stampVisibleSeen(node, now) {
        if (!node || !node.visible) return;
        const mat = node.material;
        if (mat && (node.isMesh || node.isSprite || node.isPoints || node.isLine)) {
            if (Array.isArray(mat)) { for (let i = 0; i < mat.length; i++) if (mat[i]) mat[i].__rrSeen = now; }
            else mat.__rrSeen = now;
        }
        const ch = node.children;
        if (ch) for (let i = 0, n = ch.length; i < n; i++) if (ch[i] && ch[i].visible) this._stampVisibleSeen(ch[i], now);
    },
    _collectUnwarmed(scene, extra, passMask, stampSeenNow) {
        const unwarmed = this._unwarmedHolders || (this._unwarmedHolders = []);
        unwarmed.length = 0;
        if (scene) this._walkUnwarmed(scene, extra | 0, passMask | 0, stampSeenNow || 0, unwarmed);
        return unwarmed;
    },
    _sceneSig(scene, extra) {
        if (!scene) return extra | 0;
        return this._sigHash(scene, extra);
    },
    hide(renderer, scene, camera) {
        this.lastCallHidden = 0;
        if (!this.enabled || !this.supported(renderer)) return null;
        // DepthFirst uses a single cached depth material; scanning the whole scene here overwrote the colour pass's
        // settled slot on the same render target every frame and defeated SKIP_SETTLED.
        if (Reactor3D.DepthFirst && Reactor3D.DepthFirst._drawing) return null;
        this._serialActive = this.serial(renderer);
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        // The budget is a frame's, not a pass's: hide runs once per render (below, above, lights, battlers).
        const frame = typeof Graphics !== "undefined" && Graphics && Number.isFinite(Graphics.frameCount) ? Graphics.frameCount
            : (Number.isFinite(Reactor3D._editorRefreshCount) && Reactor3D._editorRefreshCount > 0 ? Reactor3D._editorRefreshCount : null);
        if (frame === null || frame !== this._budgetFrame) { this._budgetFrame = frame; this._startedThisFrame = 0; this._recompileMs = 0; this._startMs = 0; this._bucketBindMs = 0; this._bucketCreatedThisFrame = false; }
        // Whether this renderer has drawn all along (SEEN_MS), in the game.
        const last = this._drawnAt.get(renderer);
        this._viewKept = last !== undefined && now - last <= this.SEEN_MS && !this.inEditor();
        this._drawnAt.set(renderer, now);
        const queue = this._queues.get(renderer);
        let busy = !!(queue && (queue.list.length || (queue.bands && queue.bands.length)));
        if (busy) {
            this.pump(renderer);
            busy = !!(queue && (queue.list.length || (queue.bands && queue.bands.length)));
        }
        const cg = scene && (scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models")) || (scene.userData && scene.userData.rrModelsGroup));
        const Q = Reactor3D.Quality;
        const rt = renderer && typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
        const passCs = rt && rt.texture ? rt.texture.colorSpace : (renderer && renderer.outputColorSpace);
        const isSrgb = typeof THREE !== "undefined" && passCs === THREE.SRGBColorSpace ? 1 : 0;
        const sceneEnv = scene && scene.environment ? scene.environment : null;
        const camLayers = camera && camera.layers ? (camera.layers.mask | 0) : 0;
        const halfOn = Reactor3D.HalfLight && Reactor3D.HalfLight._inPass ? 1 : 0;
        const fk = this.fogKind(scene);
        const featBits = this._featBits = this.featMask();
        const passMask = 1 << ((fk & 3) | (halfOn << 2) | (isSrgb << 3));
        const sh = (renderer && renderer.shadowMap && renderer.shadowMap.enabled ? 1 : 0)
            | (Reactor3D.Shadows && Reactor3D.Shadows.enabled ? 2 : 0)
            | (halfOn << 2)
            | (((Q ? (Q.g | 0) : 0) & 7) << 3)
            | (((Q ? (Q.c | 0) : 0) & 7) << 6)
            | (fk << 9)
            | (isSrgb << 11)
            | ((sceneEnv ? 1 : 0) << 12)
            | (featBits << 13);
        const sceneSig = this._sceneSig(scene, sh);
        const slotKey = rt || renderer;
        const halfFwd = !!(Reactor3D.HalfLight && Reactor3D.HalfLight._split && Reactor3D.HalfLight._split.phase === "forward");
        const slotMap = halfFwd ? this._settledSlotsForward : this._settledSlots;
        let slot = slotMap ? slotMap.get(slotKey) : null;
        let onlyHolders = null;
        if (this.SKIP_SETTLED && !busy && this.lastHidden === 0 && slot
            && slot.scene === scene && slot.renderer === renderer && slot.layers === camLayers
            && slot.sig === sceneSig && slot.forgotten === this.forgotten
            && slot.env === sceneEnv && slot.skipLeft > 0) {
            const mats = slot.mats;
            let dirty = !mats;
            const refreshSeen = !dirty && (now - (slot.seenAt || 0) >= 100);
            if (!dirty) {
                for (let i = 0; i < mats.length; i++) {
                    const m = mats[i];
                    const mapVer = m.map ? (m.map.version || 0) : 0;
                    if (m.__rrWarm !== m.version || m.__rrWarmGen !== this._contextGen || m.__rrWarmMap !== m.map || m.__rrWarmMapVer !== mapVer || !((m.__rrWarmMask || 0) & passMask) || m.__rrWarmEnv !== this.wantEnvFor(m, sceneEnv) || m.__rrWarmFeat !== featBits) { dirty = true; break; }
                }
            }
            if (!dirty) {
                const unwarmed = this._collectUnwarmed(scene, sh, passMask, refreshSeen ? now : 0);
                if (refreshSeen) slot.seenAt = now;
                if (!unwarmed || unwarmed.length === 0) {
                    slot.skipLeft--;
                    return null;
                }
                if (unwarmed.length <= 24) onlyHolders = unwarmed;
            }
        }
        const checkCustomKey = this._lastKeyScene !== scene || this._lastKeySh !== sh || this._lastKeyForgotten !== this.forgotten
            || frame === null || (this._lastKeyFrame !== frame && (frame % 60) === 0);
        if (checkCustomKey) {
            this._lastKeyScene = scene; this._lastKeySh = sh; this._lastKeyForgotten = this.forgotten; this._lastKeyFrame = frame;
        }
        // Incremental pending-mesh fast path: when only a handful of meshes are still compiling and the
        // scene graph hasn't changed, re-check only those pending objects instead of walking thousands of
        // already-warm meshes every frame (~2 ms/frame saved on 500+ model maps).
        const pendMap = halfFwd ? this._pendingSlotsForward : this._pendingSlots;
        let pSlot = pendMap ? pendMap.get(slotKey) : null;
        let usePending = !onlyHolders && this.SKIP_SETTLED && !checkCustomKey && pSlot && pSlot.objects.length > 0
            && pSlot.scene === scene && pSlot.renderer === renderer && pSlot.layers === camLayers
            && pSlot.sig === sceneSig && pSlot.forgotten === this.forgotten && pSlot.env === sceneEnv
            && pSlot.skipLeft > 0;
        if (usePending) {
            const unwarmed = this._collectUnwarmed(scene, sh, passMask);
            if (unwarmed && unwarmed.length > 0) usePending = false;
        }
        if (usePending) {
            const pmats = pSlot.mats;
            if (!pmats) {
                usePending = false;
            } else {
                const refreshSeen = now - (pSlot.seenAt || 0) >= 100;
                for (let i = 0; i < pmats.length; i++) {
                    const m = pmats[i];
                    const mapVer = m.map ? (m.map.version || 0) : 0;
                    if (m.__rrWarm !== m.version || m.__rrWarmGen !== this._contextGen || m.__rrWarmMap !== m.map || m.__rrWarmMapVer !== mapVer || !((m.__rrWarmMask || 0) & passMask) || m.__rrWarmEnv !== this.wantEnvFor(m, sceneEnv) || m.__rrWarmFeat !== featBits) { usePending = false; break; }
                    if (refreshSeen) m.__rrSeen = now;
                }
                if (usePending && refreshSeen) pSlot.seenAt = now;
            }
        }
        let hidden = null;
        let anyUnsettled = false;
        this._startCapped = false;
        this._picsFrame = this._picsSeq = ((this._picsSeq | 0) + 1) || 1;
        const failedMats = this._frameFailedMats || (this._frameFailedMats = new Set());
        failedMats.clear();
        const trackMats = this.SKIP_SETTLED && !usePending;
        const matSet = trackMats ? (this._settledMatSet || (this._settledMatSet = new Set())) : null;
        if (matSet) matSet.clear();
        const camPos = camera && camera.position ? camera.position : null;
        const isPriorityObject = (obj, mat) => {
            if ((mat && (mat.__rrPriority || mat.__rrUrgent)) || obj.__rrPriority || obj.__rrCutBody || obj.isSkinnedMesh) return true;
            if (!camPos) return false;
            const e = obj.matrixWorld && obj.matrixWorld.elements;
            if (!e) return false;
            const dx = e[12] - camPos.x, dy = e[13] - camPos.y, dz = e[14] - camPos.z;
            return dx * dx + dy * dy + dz * dz < 1600;
        };
        const checkObject = object => {
            // (Not on any layer this camera draws, as a merged model's own parts are: nothing of it is waited for.)
            if ((object.isMesh || object.isSprite || object.isPoints || object.isLine) && object.material && (!camLayers || (object.layers.mask & camLayers))) {
                let ready = true;
                const materials = Array.isArray(object.material) ? object.material : null;
                for (let m = 0, count = materials ? materials.length : 1; m < count; m++) {
                    const material = materials ? materials[m] : object.material;
                    // Not drawn, or known ready at this version and with this picture: nothing to ask.
                    // (Asking walked every property of every material on every draw: a
                    // material never drawn never had the program version the check wanted.)
                    if (!material || !material.visible) continue;
                    if (failedMats.has(material)) { ready = false; continue; }
                    const wantEnv = this.wantEnvFor(material, sceneEnv);
                    const mapVer = material.map ? (material.map.version || 0) : 0;
                    const warmVer = material.__rrWarm === material.version && material.__rrWarmGen === this._contextGen;
                    const needKey = warmVer && (checkCustomKey || material.__rrWarmKey === undefined);
                    const curKey = this._curKey = needKey ? this.customKeyOf(material) : (warmVer ? material.__rrWarmKey : undefined);
                    // When it was last drawn (SEEN_MS): only once it may be.
                    // Never take the warm fast-path if the material's active program has unread lazy uniforms,
                    // or renderer.render() will hit a synchronous onFirstUse -> gl.getProgramParameter(ACTIVE_UNIFORMS) stall.
                    const warmProg = warmVer ? renderer.properties.get(material).currentProgram : null;
                    const warmRead = !warmProg || !warmProg.__rrArraysLazy || !!warmProg.__rrUniformsRead;
                    if (warmVer && warmRead && material.__rrWarmMap === material.map && material.__rrWarmMapVer === mapVer && ((material.__rrWarmMask || 0) & passMask) && material.__rrWarmEnv === wantEnv && material.__rrWarmFeat === featBits && (material.__rrWarmKey === undefined || material.__rrWarmKey === curKey)) {
                        material.__rrSeen = now;
                        if (matSet) matSet.add(material);
                        continue;
                    }
                    const prio = isPriorityObject(object, material);
                    this._picPriority = prio;
                    this._unsettled = false;
                    const drawable = this.materialReady(renderer, material, object, scene, camera, now, passCs, sceneEnv), unsettled = this._unsettled;
                    if (unsettled) anyUnsettled = true;
                    if (!drawable) { ready = false; failedMats.add(material); }
                    else if (!this.picturesReady(renderer, material)) { ready = false; failedMats.add(material); }
                    // Still drawn with its old program (`recompile`): asked again next draw.
                    else if (unsettled) material.__rrSeen = now;
                    else {
                        const drawn = renderer.properties.get(material).currentProgram;
                        if (drawn && drawn.__rrArraysLazy && !drawn.__rrUniformsRead && this.readEarly) {
                            if (!drawn.__rrReadQueued) this.readSoon(drawn);
                            // Keep unsettled until uniforms are read off-frame so SKIP_SETTLED never locks in an unread program.
                            anyUnsettled = true;
                            material.__rrSeen = now;
                            continue;
                        }
                        const finalKey = curKey !== undefined ? curKey : this.customKeyOf(material);
                        const sameBase = warmVer && material.__rrWarmMap === material.map && material.__rrWarmMapVer === mapVer && material.__rrWarmEnv === wantEnv && material.__rrWarmFeat === featBits && (material.__rrWarmKey === undefined || material.__rrWarmKey === finalKey);
                        material.__rrWarm = material.version; material.__rrWarmGen = this._contextGen; material.__rrWarmMap = material.map; material.__rrWarmMapVer = mapVer; material.__rrWarmFog = fk; material.__rrWarmEnv = wantEnv; material.__rrWarmFeat = featBits; material.__rrWarmKey = finalKey;
                        material.__rrWarmMask = (sameBase ? (material.__rrWarmMask || 0) : 0) | passMask;
                        material.__rrSeen = now;
                        if (matSet) matSet.add(material);
                        if (!Object.prototype.hasOwnProperty.call(material, "__rrWarmWatch")) this.watch(material);
                    }
                }
                if (!ready) { object.visible = false; (hidden || (hidden = [])).push(object); return true; }
                if (!anyUnsettled) object.__rrWarmSig = sh;
            }
            return false;
        };
        if (onlyHolders) {
            for (let i = 0, n = onlyHolders.length; i < n; i++) {
                const h = onlyHolders[i];
                const prevHidden = hidden ? hidden.length : 0;
                const prevUnsettled = anyUnsettled;
                anyUnsettled = false;
                Reactor3D.SceneWalk.each(h, checkObject);
                if ((!hidden || hidden.length === prevHidden) && !anyUnsettled) {
                    h.__rrWarmSig = sh;
                    const hlen = h.children ? h.children.length : 0;
                    h.__rrWarmKids = (hlen << 16) ^ (hlen > 0 && h.children[0] ? (h.children[0].id | 0) : 0);
                }
                if (prevUnsettled) anyUnsettled = true;
            }
            if (matSet && matSet.size && slot && slot.mats) {
                const known = slot.matSet || (slot.matSet = new Set(slot.mats));
                for (const mat of matSet) if (!known.has(mat)) { known.add(mat); slot.mats.push(mat); }
                matSet.clear();
            }
            onlyHolders.length = 0;
            const update = typeof Graphics !== "undefined" && Graphics && Number.isFinite(Graphics.frameCount) ? Graphics.frameCount : null;
            const count = hidden ? hidden.length : 0;
            this.lastCallHidden = count;
            this.lastCallUnsettled = anyUnsettled;
            if (update === null || this._hiddenFrame !== update) { this._hiddenFrame = update; this.lastHidden = count; }
            else if (count > this.lastHidden) this.lastHidden = count;
            if (count === 0 && !anyUnsettled) slot.skipLeft--;
            this._picsFrame = 0;
            return hidden;
        }
        if (usePending) {
            const list = pSlot.objects;
            // Warm priority / near-camera pending meshes first so party, held weapons, and nearby NPCs/trees
            // always take the first compile/upload slots before distant scenery.
            let nearPass = null, farPass = null;
            if (list.length > 2 && camPos) {
                nearPass = this._pendNear || (this._pendNear = []); nearPass.length = 0;
                farPass = this._pendFar || (this._pendFar = []); farPass.length = 0;
                for (let i = 0, n = list.length; i < n; i++) {
                    const obj = list[i];
                    if (!obj || obj.visible === false) continue;
                    const m0 = Array.isArray(obj.material) ? obj.material[0] : obj.material;
                    if (isPriorityObject(obj, m0)) nearPass.push(obj);
                    else farPass.push(obj);
                }
                for (let i = 0; i < nearPass.length; i++) checkObject(nearPass[i]);
                for (let i = 0; i < farPass.length; i++) checkObject(farPass[i]);
                nearPass.length = 0; farPass.length = 0;
            } else {
                for (let i = 0, n = list.length; i < n; i++) {
                    const obj = list[i];
                    if (obj && obj.visible !== false) checkObject(obj);
                }
            }
            this._picPriority = false;
            if (hidden && hidden.length) {
                pSlot.objects = hidden.slice();
                pSlot.skipLeft--;
            } else {
                // Pending objects all became ready (or unsettled cleared): run one full verify pass so SKIP_SETTLED locks in cleanly.
                pSlot.objects.length = 0;
                pSlot.skipLeft = 0;
                anyUnsettled = false;
                Reactor3D.SceneWalk.each(scene, checkObject);
            }
        } else {
            // Warm near-camera & priority character/weapon holders before distant props so players,
            // held weapons, and nearby NPCs/trees claim the first live compile & upload slots.
            if (camPos && cg && cg.visible && cg.children && cg.children.length > 16) {
                const kids = cg.children;
                for (let i = 0, n = kids.length; i < n; i++) {
                    const h = kids[i];
                    if (!h || !h.visible || (h.layers && h.layers.mask === 0)) continue;
                    const e = h.matrixWorld && h.matrixWorld.elements;
                    const near = h.__rrPriority || h.__rrCutBody || (e && ((e[12] - camPos.x) * (e[12] - camPos.x) + (e[13] - camPos.y) * (e[13] - camPos.y) + (e[14] - camPos.z) * (e[14] - camPos.z) < 1600));
                    if (near) Reactor3D.SceneWalk.each(h, checkObject);
                }
            }
            // True passes over the subtree of what sits out.
            Reactor3D.SceneWalk.each(scene, checkObject);
            this._picPriority = false;
            if (this.SKIP_SETTLED && hidden && hidden.length && !anyUnsettled) {
                const pTarget = halfFwd ? (this._pendingSlotsForward || (this._pendingSlotsForward = new WeakMap())) : (this._pendingSlots || (this._pendingSlots = new WeakMap()));
                if (!pSlot) pTarget.set(slotKey, pSlot = { objects: [], mats: [] });
                pSlot.scene = scene; pSlot.renderer = renderer; pSlot.layers = camLayers; pSlot.env = sceneEnv;
                pSlot.sig = sceneSig; pSlot.forgotten = this.forgotten; pSlot.skipLeft = 15; pSlot.seenAt = now;
                pSlot.objects = hidden.slice();
                pSlot.mats = matSet ? Array.from(matSet) : null;
            } else if (pSlot) {
                pSlot.objects.length = 0;
                pSlot.skipLeft = 0;
            }
        }
        // How many sat out the last draw: nothing, once a map has settled.
        // The most of any draw of this update (the world, its light, the layer above, a sprite's own picture each ask):
        // the last draw alone, often one with nothing waiting, ended an arrival's wait while the world was still compiling.
        const update = typeof Graphics !== "undefined" && Graphics && Number.isFinite(Graphics.frameCount) ? Graphics.frameCount : null;
        const count = hidden ? hidden.length : 0;
        this.lastCallHidden = count;
        this.lastCallUnsettled = anyUnsettled;
        if (update === null || this._hiddenFrame !== update) { this._hiddenFrame = update; this.lastHidden = count; }
        else if (count > this.lastHidden) this.lastHidden = count;
        if (this.SKIP_SETTLED && count === 0 && !busy && !anyUnsettled) {
            const targetMap = halfFwd ? (this._settledSlotsForward || (this._settledSlotsForward = new WeakMap())) : (this._settledSlots || (this._settledSlots = new WeakMap()));
            if (!slot) targetMap.set(slotKey, slot = { mats: [] });
            slot.scene = scene;
            slot.renderer = renderer;
            slot.layers = camLayers;
            slot.env = sceneEnv;
            // Mark every currently visible (non-frustum-culled) model holder as warmed for this pass signature
            // so future frustum entries of unwarmed holders still trigger hide() while already-warmed holders do not.
            if (cg && cg.children) {
                const ch = cg.children;
                for (let i = 0, n = ch.length; i < n; i++) {
                    const c = ch[i];
                    if (!c || c.__rrFrustumHidden) continue;
                    if (c.layers && c.layers.mask === 0) continue;
                    const owner = c.userData && c.userData.rrStillPartsFor;
                    if (owner ? (owner.__rrFrustumHidden || !owner.visible) : !c.visible) continue;
                    c.__rrWarmSig = sh;
                    const clen = c.children ? c.children.length : 0;
                    c.__rrWarmKids = (clen << 16) ^ (clen > 0 && c.children[0] ? (c.children[0].id | 0) : 0);
                }
            }
            if (scene && scene.children) {
                for (let i = 0, n = scene.children.length; i < n; i++) {
                    const g = scene.children[i];
                    if (!g || !g.visible || (g.name !== "pieces" && g.name !== "foliage")) continue;
                    const gch = g.children, glen = gch ? gch.length : 0;
                    if (glen > 0) {
                        g.__rrWarmSig = sh;
                        g.__rrWarmKids = (glen << 16) ^ (gch[0] ? (gch[0].id | 0) : 0) ^ (gch[glen - 1] ? (gch[glen - 1].id | 0) : 0);
                    }
                }
            }
            // Store the O(1) pass signature without triggering a redundant second scene traversal.
            this._sigFrame = -1;
            slot.sig = sceneSig;
            slot.forgotten = this.forgotten;
            slot.skipLeft = this.SETTLED_STRIDE - 1;
            slot.seenAt = now;
            slot.mats.length = 0;
            if (slot.matSet) slot.matSet.clear();
            else slot.matSet = new Set();
            if (matSet) { for (const mat of matSet) { slot.mats.push(mat); slot.matSet.add(mat); } matSet.clear(); }
        } else if (slot) {
            slot.skipLeft = 0;
        }
        this._picsFrame = 0;
        return hidden;
    },
    lastHidden: 0,
    lastCallHidden: 0,
    lastCallUnsettled: false,
    /**
     * A material let go (`dispose`) has no program any more, and its marks said it had: one drawn again afterwards
     * (a body kept from one map to the next) passed for ready and built its program inside its first draw. Its
     * marks go with its program, so it waits for the next one as a new material does.
     */
    watch(material) {
        material.__rrWarmWatch = true;
        if (typeof material.addEventListener !== "function") return;
        material.addEventListener("dispose", this._onDispose || (this._onDispose = event => this.forgetMaterial(event.target)));
    },
    forgetMaterial(material) {
        if (!material) return;
        material.__rrWarm = undefined; material.__rrWarmGen = undefined; material.__rrWarmMap = undefined; material.__rrWarmMapVer = undefined; material.__rrWarmFog = undefined; material.__rrWarmMask = 0; material.__rrWarmEnv = undefined; material.__rrWarmFeat = undefined; material.__rrWarmKey = undefined; material.__rrSeen = 0;
        this._materials.delete(material); this._unlinked.delete(material); this._recompiles.delete(material);
        this.forgotten++;
    },
    forgotten: 0,
    _drawnAt: new WeakMap(),
    _viewKept: false,
    show(hidden) {
        for (const object of hidden) object.visible = true;
    },
    /**
     * A reflection pass (`kind`: the cube capture, a mirror) draws into a target of its own, so three
     * builds programs of its own for it: a character that had just joined the map was compiled there on
     * the spot, at its first reflected draw, and the frame stopped for 900 ms waiting on the driver.
     * Called with the pass bound, just before its draw: a material not yet built for this kind of pass
     * starts compiling (COMPILES_PER_FRAME at most) and its mesh sits out of the reflection until it is.
     */
    passHide(renderer, scene, camera, kind) {
        if (!this.enabled || !this.supported(renderer) || !scene) return null;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        const fk = this.fogKind(scene);
        const sceneEnv = scene && scene.environment ? scene.environment : null;
        const passKeyBase = kind + "|" + fk;
        const sceneSig = this.PASS_SKIP_SETTLED ? this._sceneSig(scene, fk) : 0;
        const pSlots = this.PASS_SKIP_SETTLED ? (this._passSettled || (this._passSettled = new WeakMap())) : null;
        let pMap = pSlots ? pSlots.get(renderer) : null;
        let pSlot = pMap ? pMap.get(passKeyBase) : null;
        if (pSlot && pSlot.scene === scene && pSlot.sig === sceneSig && pSlot.forgotten === this.forgotten && pSlot.env === sceneEnv && pSlot.skipLeft > 0) {
            let dirty = false;
            const mats = pSlot.mats;
            for (let i = 0; i < mats.length; i++) {
                const m = mats[i];
                if (m.version !== pSlot.vers[i]) { dirty = true; break; }
            }
            if (!dirty) { pSlot.skipLeft--; return null; }
        }
        const readyMats = this._passReadyMats || (this._passReadyMats = new Set());
        readyMats.clear();
        let hidden = null, started = 0;
        Reactor3D.SceneWalk.each(scene, object => {
            if (!((object.isMesh || object.isSprite || object.isPoints || object.isLine) && object.material)) return false;
            const materials = Array.isArray(object.material) ? object.material : null;
            let ready = true;
            const hasMorph = !!(object.geometry && object.geometry.morphAttributes && object.geometry.morphAttributes.position && object.geometry.morphAttributes.position.length > 0);
            const passKey = hasMorph ? kind + ":m" : kind;
            for (let m = 0, count = materials ? materials.length : 1; m < count; m++) {
                const material = materials ? materials[m] : object.material;
                if (!material || !material.visible) continue;
                if (!hasMorph && readyMats.has(material)) continue;
                const passes = material.__rrPasses || (material.__rrPasses = {});
                let entry = passes[passKey];
                const wantEnv = this.wantEnvFor(material, sceneEnv);
                // Its pictures on the GPU too, as the view asks (`picturesReady` queues them for the pump): drawn first
                // in a reflection, a ground's or a prop's <img> went up there whole, decoded on the main thread
                // (13 to 29 ms each, on a map's first frames). Already confirmed by the view's own draw: nothing to ask.
                // Always verify every texture (including secondary normal/roughness/userData maps whose version can
                // bump asynchronously after the material warmed) is on the GPU before a reflection draw, so
                // WebGLTextures.setTexture2D never stalls Reflections.update with a synchronous texSubImage2D.
                const envOk = entry?.env === wantEnv;
                const wasReady = ready;
                if (!this.picturesReady(renderer, material)) ready = false;
                const fogOk = material.fog !== true || entry?.fogKind === fk;
                if (entry && (entry.ctxGen || 0) === this._contextGen && entry.version === material.version && fogOk && envOk && (entry.ready || now - entry.started > this.TIMEOUT_MS)) {
                    if (!hasMorph && ready === wasReady) readyMats.add(material);
                    continue;
                }
                if (!entry || (entry.ctxGen || 0) !== this._contextGen || entry.version !== material.version || !fogOk || !envOk) {
                    const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
                    const passCap = weak ? this.WEAK_PASS_COMPILES_PER_FRAME : this.PASS_COMPILES_PER_FRAME;
                    if (started >= passCap || this.readsOwed() || (weak && this._inFlight >= this.WEAK_MAX_IN_FLIGHT)) { ready = false; continue; }
                    if (!this.canStart(renderer, { priority: "secondary", started, liveCap: this.LIVE_PASS_COMPILES_PER_FRAME, unseenCap: passCap, maxInFlight: this.LIVE_PASS_MAX_IN_FLIGHT, now })) { ready = false; continue; }
                    // A blurry cube reflection never kicks off heavy skinned-character compiles for characters not yet compiled by the main view.
                    if (now >= this.unseenUntil && kind === "cube" && object.isSkinnedMesh) {
                        const props = renderer.properties && renderer.properties.get ? renderer.properties.get(material) : null;
                        const prog = props && props.currentProgram;
                        const progFog = props ? (props.fog ? (props.fog.isFogExp2 ? 2 : 1) : 0) : -1;
                        if (!prog || !prog.__rrUniformsRead || (material.fog === true && progFog !== fk)) { ready = false; continue; }
                    }
                    started++;
                    entry = passes[passKey] = { ctxGen: this._contextGen, version: material.version, fogKind: fk, env: wantEnv, ready: false, started: now };
                    try { this.compileGuarded(renderer, object, camera, scene).then(() => { entry.ready = true; }, () => { entry.ready = true; }); }
                    catch (error) { entry.ready = true; }
                    entry.version = material.version;
                    entry.fogKind = fk;
                    entry.env = wantEnv;
                }
                if (!entry.ready) ready = false;
            }
            if (!ready) { object.visible = false; (hidden || (hidden = [])).push(object); return true; }
            return false;
        });
        if (this.PASS_SKIP_SETTLED && !hidden && started === 0 && pSlots) {
            if (!pMap) pSlots.set(renderer, pMap = new Map());
            if (!pSlot) pMap.set(passKeyBase, pSlot = { mats: [], vers: [] });
            pSlot.scene = scene; pSlot.sig = sceneSig; pSlot.forgotten = this.forgotten; pSlot.env = sceneEnv;
            pSlot.skipLeft = this.SETTLED_STRIDE - 1;
            pSlot.mats.length = 0; pSlot.vers.length = 0;
            for (const m of readyMats) { pSlot.mats.push(m); pSlot.vers.push(m.version); }
        } else if (pSlot) {
            pSlot.skipLeft = 0;
        }
        readyMats.clear();
        return hidden;
    }
};

/**
 * The opaque pieces laid into depth before the colour draw, on a weak GPU. A
 * village seen from above is walls behind roofs behind walls, and three draws
 * opaque meshes by material, not by distance, so the lit shader ran for
 * surfaces nothing shows: a fifth of the isometric frame on an integrated
 * GPU. The first draw writes only depth, through a material that makes the
 * pieces' own cutaway discards (injectCutaway) and nothing else; the colour
 * draw that follows is the one there always was, in its own order, so what
 * wins where two surfaces lie in one plane is unchanged. Its depth stands a
 * hair behind the surface (polygon offset), so two programs' rounding never
 * drops a pixel. Only piece materials take part: nothing here moves a vertex
 * in its shader. Skipped under an override material, into a small target
 * (the quarter-size light), and where there is little to lay.
 */
Reactor3D.DepthFirst = {
    enabled: true,
    MIN_PIXELS: 400000,
    MIN_MESHES: 8,
    // Not on a weak GPU that shades fast (Intel Xe): Reactor3D.fastShading.
    SKIP_ON_FAST_SHADING: true,
    // Skip dense terrain ground chunks in the depth prepass: ground is behind buildings/models and pre-drawing
    // 100k+ ground triangles costs ~1.3ms on weak iGPUs without occluding foreground objects.
    SKIP_DENSE_GROUND: true,
    _materials: new Map(),
    _laid: [],
    _hidden: [],
    /** What the last colour draw laid first: meshes, and what waited out of that draw. */
    last: { laid: 0, hidden: 0 },
    material(side) {
        let material = this._materials.get(side);
        if (material) return material;
        material = new THREE.MeshBasicMaterial({ colorWrite: false, side, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
        material.__reactorPieces = true;
        material.__reactorDepthFirst = true;
        material.onBeforeCompile = shader => {
            // The world position as the lit materials work it out (injectLightShader), for the same cuts.
            shader.vertexShader = "varying vec3 vRRWorldPos;\n" + shader.vertexShader.replace(
                "#include <project_vertex>", "#include <project_vertex>\n\tvRRWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
            shader.fragmentShader = "varying vec3 vRRWorldPos;\n" + shader.fragmentShader;
            if (Reactor3D.injectCutaway) Reactor3D.injectCutaway(material, shader);
        };
        material.customProgramCacheKey = () => "reactor-depth-first";
        this._materials.set(side, material);
        return material;
    },
    /**
     * A mesh whose depth the colour draw would write as it stands: an opaque piece, or the room's floor, whole,
     * in one material. (The floor makes no cuts; laid with the pieces' cuts it only loses depth it could have had.)
     */
    eligible(object) {
        const m = object.material;
        if (this.SKIP_DENSE_GROUND && m && m.__reactorGroundSlope && object.geometry && object.geometry.index && object.geometry.index.count > 12000) return false;
        return !!(object.isMesh && !object.isSkinnedMesh && m && !Array.isArray(m) && (m.__reactorPieces || m.__reactorGroundSlope) && !m.__reactorGhost && !m.__reactorDepthFirst
            && !m.transparent && !(m.alphaTest > 0) && m.depthWrite && m.depthTest && m.colorWrite !== false && m.visible !== false);
    },
    wanted(renderer, scene) {
        if (!this.enabled || this._drawing || typeof THREE === "undefined" || scene.overrideMaterial || renderer.autoClear === false) return false;
        if (Reactor3D.tier() !== "weak" || !Reactor3D.Quality.depthFirst()) return false;
        // A weak GPU that shades fast (Intel Xe) gains nothing from it on the GPU (North Haven 25.0 -> 23.6 ms
        // without it) and pays its walk and draws on the CPU (1.1-1.4 ms a frame): see Reactor3D.fastShading.
        if (this.SKIP_ON_FAST_SHADING && Reactor3D.fastShading && Reactor3D.fastShading()) return false;
        const target = renderer.getRenderTarget ? renderer.getRenderTarget() : null;
        const width = target ? target.width : renderer.domElement ? renderer.domElement.width : 0, height = target ? target.height : renderer.domElement ? renderer.domElement.height : 0;
        return width * height >= this.MIN_PIXELS;
    },
    draw(renderer, scene, camera) {
        const colour = Reactor3D.CoveredFloor;
        if (!this.wanted(renderer, scene)) return colour.draw(renderer, scene, camera);
        // The lists keep their storage between draws: they are written from the start and `_laidCount`
        // and `_hiddenCount` say how much is this draw's (a length set to 0 gives the storage up).
        const laid = this._laid, hidden = this._hidden;
        this._laidCount = 0; this._hiddenCount = 0;
        Reactor3D.SceneWalk.each(scene, this._sort || (this._sort = object => {
            // character-models and foliage never contain __reactorPieces or __reactorGroundSlope: hide the group once
            // instead of walking and toggling visibility on 1,500+ individual model/foliage meshes every frame.
            if (object.name === "character-models" || object.name === "foliage") {
                object.visible = false;
                this._hidden[this._hiddenCount++] = object;
                return true;
            }
            if (!object.isMesh && !object.isPoints && !object.isLine && !object.isSprite) return;
            if (this.eligible(object)) { this._laid[this._laidCount++] = object; this._laid[this._laidCount++] = object.material; }
            else { object.visible = false; this._hidden[this._hiddenCount++] = object; }
        }));
        const laidCount = this._laidCount, hiddenCount = this._hiddenCount;
        this.last.laid = laidCount / 2; this.last.hidden = hiddenCount;
        const restore = () => {
            for (let i = 0; i < laidCount; i += 2) { laid[i].material = laid[i + 1]; laid[i] = null; laid[i + 1] = null; }
            for (let i = 0; i < hiddenCount; i++) { hidden[i].visible = true; hidden[i] = null; }
            this._laidCount = 0; this._hiddenCount = 0;
        };
        if (this.last.laid < this.MIN_MESHES) { restore(); this.last.laid = 0; return colour.draw(renderer, scene, camera); }
        this._drawing = true;
        try {
            for (let i = 0; i < laidCount; i += 2) laid[i].material = this.material(laid[i + 1].side);
            // This draw clears the target as the colour draw would have; that one then keeps what is here.
            try {
                const ubo = Reactor3D.SceneUniformBlock;
                if (ubo) ubo._skip++;
                try { renderer.render(scene, camera); } finally { if (ubo) ubo._skip--; }
            } finally { restore(); }
            renderer.autoClear = false;
            try { return colour.draw(renderer, scene, camera); } finally { renderer.autoClear = true; }
        } finally { this._drawing = false; }
    }
};

/**
 * At the deepest Quality levels (Quality.cullPixels), a model's piece that covers fewer than that many pixels across
 * on screen is not drawn this frame: a bolt, a dial, a turret's hinge far off. Each is a draw, about 45 microseconds
 * of three's work on the laptop's main thread at its base clock whatever its size (2026-11-08), and props are built of
 * many. Only rigid model pieces (`__reactorModel` materials): never a character's skinned body, the ground, an effect
 * or a light. Hidden for the colour draw only, and shown again after it.
 */
Reactor3D.SmallCull = {
    enabled: true,
    /** Reuse the culled object list for Quality.detailEvery() frames while the camera moves less than CACHE_MOVE tiles. */
    KEEP_FRAMES: true,
    /** Walk only character-models groups when present instead of the entire 2,000+ node scene. */
    MODELS_ONLY: true,
    CACHE_MOVE: 0.35,
    _hidden: [],
    _center: null,
    _cache: null,
    begin(scene, camera, renderer) {
        const Q = Reactor3D.Quality, px = Q && Q.cullPixels ? Q.cullPixels() : 0;
        if (!this.enabled || !(px > 0) || !camera || !camera.isPerspectiveCamera || !Reactor3D.SceneWalk) return 0;
        const target = renderer && renderer.getRenderTarget ? renderer.getRenderTarget() : null;
        const height = (target && target.height) || (renderer && renderer.domElement && renderer.domElement.height) || 1080;
        const hidden = this._hidden;
        const every = this.KEEP_FRAMES && Q && Q.detailEvery ? Q.detailEvery() : 1;
        const cp = camera.position, cq = camera.quaternion;
        const c = this._cache, tol = this.CACHE_MOVE > 0 ? this.CACHE_MOVE : 0.08;
        if (every > 1 && c && c.left > 0 && c.scene === scene && c.camera === camera && c.px === px && c.height === height
            && Math.abs(cp.x - c.x) < tol && Math.abs(cp.y - c.y) < tol && Math.abs(cp.z - c.z) < tol
            && Math.abs(cq.x * c.qx + cq.y * c.qy + cq.z * c.qz + cq.w * c.qw) > 0.999) {
            c.left--;
            let count = 0;
            for (let i = 0; i < c.list.length; i++) {
                const obj = c.list[i];
                if (obj && obj.visible && obj.parent) { obj.visible = false; hidden[count++] = obj; }
            }
            this._count = count;
            return count;
        }
        const focal = height * 0.5 * Math.abs(camera.projectionMatrix.elements[5]);
        const view = camera.matrixWorldInverse.elements, center = this._center || (this._center = new THREE.Vector3());
        let count = 0;
        const isWebGPU = !!(renderer && renderer.isWebGPURenderer);
        const visit = object => {
            if (object.name === "pieces" || object.name === "foliage" || object.name === "doors") return true;
            // Never hide children inside an active WebGPU GPURenderBundle during projection, or Three.js can bake
            // a temporarily distant mesh as permanently omitted from the recorded bundle!
            if (isWebGPU && object.isBundleGroup) return true;
            if (!object.isMesh || object.isSkinnedMesh || object.isInstancedMesh || !object.visible || !(object.layers.mask & 1)) return;
            const material = Array.isArray(object.material) ? object.material[0] : object.material;
            if (!material || !material.__reactorModel) return;
            const g = object.geometry;
            if (!g) return;
            if (!g.boundingSphere) g.computeBoundingSphere();
            const sphere = g.boundingSphere, e = object.matrixWorld.elements;
            center.copy(sphere.center).applyMatrix4(object.matrixWorld);
            const depth = -(view[2] * center.x + view[6] * center.y + view[10] * center.z + view[14]);
            if (!(depth > camera.near)) return;
            const radius = sphere.radius * Reactor3D.GeometryDetail.scaleBound(e);
            if (radius * focal / depth * 2 >= px) return;
            object.visible = false;
            hidden[count++] = object;
        };
        const mg = this.MODELS_ONLY && scene ? (scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models")) || (scene.userData && scene.userData.rrModelsGroup)) : null;
        if (mg) {
            if (mg.visible) Reactor3D.SceneWalk.each(mg, visit);
            const ch = scene.children;
            for (let i = 0; i < ch.length; i++) {
                const child = ch[i];
                if (child !== mg && child.visible && child.name && child.name.startsWith("neighbor:")) {
                    const nmg = child._rrModelsGroup || (child._rrModelsGroup = child.getObjectByName("character-models"));
                    if (nmg && nmg.visible) Reactor3D.SceneWalk.each(nmg, visit);
                }
            }
        } else {
            Reactor3D.SceneWalk.each(scene, visit);
        }
        if (every > 1) {
            const cache = this._cache || (this._cache = { list: [] });
            cache.list.length = count;
            for (let i = 0; i < count; i++) cache.list[i] = hidden[i];
            cache.left = every - 1; cache.scene = scene; cache.camera = camera; cache.px = px; cache.height = height;
            cache.x = cp.x; cache.y = cp.y; cache.z = cp.z; cache.qx = cq.x; cache.qy = cq.y; cache.qz = cq.z; cache.qw = cq.w;
        } else {
            this._cache = null;
        }
        this._count = count;
        return count;
    },
    end() {
        const hidden = this._hidden;
        for (let i = 0; i < this._count; i++) { hidden[i].visible = true; hidden[i] = null; }
        this._count = 0;
    }
};
/** What a scene's draw cost, measured at full detail where levels were not in use (GeometryDetail.wanted). */
Reactor3D.noteDrawnTriangles = function(renderer, scene, reduced) {
    const drawn = renderer?.info?.render?.triangles;
    if (!scene?.userData || !Number.isFinite(drawn)) return;
    // With levels in, the count is the reduced one: the mark only decays, so the levels stay while the crowd does.
    scene.userData.rrDrawnTriangles = reduced ? Math.max(drawn, (scene.userData.rrDrawnTriangles || 0) * 0.995) : drawn;
};

Reactor3D._renderScene = function(renderer, scene, camera) {
    if (this.cacheUniformArrays && !(renderer && renderer.isWebGPURenderer)) this.cacheUniformArrays(renderer);
    this.SkeletonUpdates.prepare(scene);
    if (this.useSceneWater) this.useSceneWater(scene, camera);
    // Keep the sky dome locked to whichever camera draws (main view, FramePacing eased camera,
    // BattleRoomView paced camera, openings): `belowGroup` is StillGroup.holdStatic so updateSky
    // alone cannot rely on scene.updateMatrixWorld() to propagate the dome's world matrix.
    const dome = scene && scene.userData && scene.userData.rrSkyDome;
    if (dome && dome.parent && camera && camera.position) {
        const cp = camera.position, me = dome.matrixWorld.elements;
        if (me[12] !== cp.x || me[13] !== cp.y || me[14] !== cp.z
            || dome.position.x !== cp.x || dome.position.y !== cp.y || dome.position.z !== cp.z) {
            dome.position.set(cp.x, cp.y, cp.z);
            dome.updateMatrix();
            dome.updateMatrixWorld(true);
        }
    }
    const detail = this.GeometryDetail;
    const isWebGPU = !!(renderer && renderer.isWebGPURenderer);
    if (!detail.enabled || detail._failed || isWebGPU || !detail.wanted(scene)) {
        const auto = scene.matrixWorldAutoUpdate;
        try {
            if (auto) {
                // On intermediate 144 Hz FramePacing refreshes (same Graphics.frameCount as last full scene walk),
                // FramePacing already updated moving character roots & sky dome — skip walking 800-3,600 static nodes!
                const gFrame = typeof Graphics !== "undefined" && Graphics ? (Graphics.frameCount | 0) : -1;
                const skipIntermWalk = isWebGPU && gFrame > 0 && scene.__rrMatUpdFrame === gFrame
                    && !(typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene._fadeDuration > 0);
                if (!skipIntermWalk) {
                    scene.updateMatrixWorld();
                    if (gFrame > 0) scene.__rrMatUpdFrame = gFrame;
                }
                scene.matrixWorldAutoUpdate = false;
            }
            if (isWebGPU && detail.enabled && !detail._failed && typeof detail.updatePersistent === "function") {
                const target = renderer.getRenderTarget?.();
                const height = target?.height || renderer.domElement?.height || 1080;
                detail.updatePersistent(scene, camera, height);
            }
            return this.SkeletonUpdates.MAIN_EPOCH
                ? this.SkeletonUpdates.still(() => this.DepthFirst.draw(renderer, scene, camera))
                : this.DepthFirst.draw(renderer, scene, camera);
        } finally { scene.matrixWorldAutoUpdate = auto; this.noteDrawnTriangles(renderer, scene, false); }
    }
    const sceneAuto = scene.matrixWorldAutoUpdate, cameraAuto = camera.matrixWorldAutoUpdate;
    const previous = detail._active;
    let swaps = [];
    try {
        // Do the renderer's normal update before choosing an index level.
        // Suppress its duplicate walk, then restore the caller's settings.
        if (sceneAuto) { scene.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false; }
        if (camera.parent === null && cameraAuto) { camera.updateMatrixWorld(); camera.matrixWorldAutoUpdate = false; }
        const target = renderer.getRenderTarget?.();
        const height = target?.height || renderer.domElement?.height || 1080;
        // The game's picture (a pass of the viewport) keeps its levels between draws; a preview or a capture asks each time.
        swaps = detail.begin(scene, camera, height, this._keepLevels || null, renderer);
        detail._active = swaps;
        return this.SkeletonUpdates.MAIN_EPOCH
            ? this.SkeletonUpdates.still(() => this.DepthFirst.draw(renderer, scene, camera))
            : this.DepthFirst.draw(renderer, scene, camera);
    } finally {
        detail.end(swaps); detail._active = previous;
        scene.matrixWorldAutoUpdate = sceneAuto; camera.matrixWorldAutoUpdate = cameraAuto;
        this.noteDrawnTriangles(renderer, scene, swaps.length > 0);
    }
};

/**
 * What stands behind something solid. The frustum says what is in the view's direction; in a building most of that
 * is in other rooms, and all of it was drawn, posed and placed (a ship's deck: people and machines three rooms off).
 * This is the one place that knows better, and everything that asks "is it in view" asks it too: the draw
 * (FrustumCullHolders), and through `animationDue` the pose, the placement and the sprite (CrowdTiers).
 *
 * The graphics card answers. After the solid things of the view's own draw are down, a plain box round each model due
 * a question is tested against them (an occlusion query: nothing is painted), and the answer is read a frame or two
 * later, never waited for. A model is left out only while its answer holds:
 * - its box, `PAD` tiles larger all round and more with distance, showed nowhere twice running;
 * - neither it nor the camera has moved farther than that since it was asked;
 * - it stayed in the view's cone meanwhile (one that comes in from the side is drawn until it is known hidden).
 * One in sight is asked less and less often (to every `SEEN_MOST` draws), so a map with nothing to hide pays next to
 * nothing. It still casts its shadow and shows in mirrors: those are other draws. Only in a game: the editor draws a
 * frame when something changes, and an answer would wait for the next one. On WebGPU the questions are put by
 * `WGPU.Sight` (reactor_3d_webgpu.js), in a pass of their own.
 */
Reactor3D.Sight = {
    /** The kill switch: false draws whatever is in the view's cone, as before. */
    enabled: true,
    PAD: 0.5,
    PAD_FAR: 0.05,
    BOX_PAD: 0.25,
    /**
     * Draws between questions: of a hidden model while nothing moves (a door may open), and of one in sight
     * (doubling from the first to the last).
     */
    HIDDEN_EVERY: 12,
    /** Draws an answer holds at most, should the questions stop being put. */
    STALE: 120,
    SEEN_LEAST: 4,
    SEEN_MOST: 64,
    /** Questions a draw at most; the rest wait their turn. */
    BUDGET: 40,
    /** A model lighter than this (triangles, with fewer than MESHES meshes) costs less to draw than to ask about. */
    TRIANGLES: 1200,
    MESHES: 3,
    _tick: 0,
    _records: new WeakMap(),
    /** Set on WebGPU: the boxes are its to draw, and the still cells stay whole (their draws are recorded bundles). */
    gpu: false,
    _due: [],
    _free: [],
    _gl: null,
    _generation: -1,
    _camera: null,
    /** For a look from the console: how many models the last draw left out, and how many questions it asked. */
    last: { hidden: 0, asked: 0 },

    active() {
        return this.enabled && typeof Graphics !== "undefined" && typeof SceneManager !== "undefined" && typeof THREE !== "undefined";
    },

    /** A draw begins; true when it is the view's own (not a mirror's, a capture's or another camera's). */
    begin(scene, camera) {
        const view = Reactor3D.WaterSight && Reactor3D.WaterSight._camera;
        if (!this.active() || !view || camera !== view || (Reactor3D.Mirrors && Reactor3D.Mirrors._rendering)
            || (Reactor3D.Reflections && Reactor3D.Reflections._capturing)) return false;
        this._camera = camera;
        this._tick++;
        const e = camera.matrixWorld.elements;
        this._x = e[12]; this._y = e[13]; this._z = e[14];
        this._count = 0;
        if (!this.gpu) {
            const probe = this.probe();
            if (probe.parent !== scene) scene.add(probe);
        }
        return true;
    },

    /** Whether a thing of the scene, in the view's cone, is behind something solid; its next question is put when due. */
    behind(object) {
        let r = this._records.get(object);
        if (!r) this._records.set(object, r = this.measure(object));
        if (r.never) return false;
        if (r.all) {
            if (r.all.isEmpty()) return false;
            this.span(r, r.all);
        }
        const e = object.matrixWorld.elements;
        if (!this.judge(r, e[12] + r.x, e[13], e[14] + r.z, this.PAD, this.PAD_FAR)) return false;
        this._count++;
        return true;
    },

    /**
     * The same for a box of the world (a mirror's pane), known by `key`: whoever would draw for it asks first. A tighter
     * box than a model's: a flat pool's, a tile larger all round, stands over the ground that hides the pool.
     */
    boxBehind(key, box, camera) {
        // (Another view's camera, as a battle's own: nothing is known of what it sees.)
        if (!this.active() || !camera || camera !== this._camera || box.isEmpty()) return false;
        let r = this._records.get(key);
        if (!r) this._records.set(key, r = this.blank());
        this.span(r, box);
        return this.judge(r, r.x, 0, r.z, this.BOX_PAD, 0);
    },

    span(r, box) {
        r.x = (box.min.x + box.max.x) / 2; r.z = (box.min.z + box.max.z) / 2;
        r.wide = (box.max.x - box.min.x) / 2; r.deep = (box.max.z - box.min.z) / 2; r.low = box.min.y; r.high = box.max.y;
    },

    judge(r, x, y, z, near, far) {
        const tick = this._tick;
        // Out of the cone (or not drawn) meanwhile: what was known of it is old.
        if (tick - r.tick > 3) { r.hidden = false; r.misses = 0; r.every = this.SEEN_LEAST; r.next = 0; }
        r.tick = tick;
        const dx = x - this._x, dz = z - this._z, dy = Math.max(0, y + r.low - this._y, this._y - y - r.high);
        const pad = near + far * Math.hypot(dx, dz);
        if (r.query && !this.gpu) this.read(r);
        if (Math.abs(dx) < r.wide + pad + 1 && Math.abs(dz) < r.deep + pad + 1 && dy < pad + 1) { r.hidden = false; r.misses = 0; return false; }
        if (r.hidden) {
            const cx = this._x - r.cx, cy = this._y - r.cy, cz = this._z - r.cz, mx = x - r.ox, my = y - r.oy, mz = z - r.oz;
            const turned = cx * cx + cy * cy + cz * cz, went = (mx * mx + my * my + mz * mz) * 4;
            if (turned > pad * pad || went > pad * pad || tick - r.asked > this.STALE) this.found(r);
            // A third of the way out of its answer: asked again now, before it runs out.
            else if (turned * 9 > pad * pad || went * 9 > pad * pad) r.next = 0;
        }
        r.bx = x; r.by = y; r.bz = z; r.pad = pad;
        if (!r.query && !r.due && tick >= r.next && this._due.length < this.BUDGET) { r.due = true; this._due.push(r); }
        return r.hidden;
    },

    /**
     * Whether a model is hidden for the view through `camera`, as its last draw found: for its pose and placement.
     * One casting a shadow goes on moving: the shadow may fall where it is seen.
     */
    hides(object, camera) {
        if (!this.enabled || camera !== this._camera) return false;
        const r = this._records.get(object);
        return !!r && r.hidden && this._tick - r.tick <= 3 && !(object.userData && object.userData.rrShadowCasts);
    },

    /** What to wake when the model comes in sight: its placement would otherwise wait for its next beat (CrowdTiers). */
    waking(object, crowd) {
        const r = this._records.get(object);
        if (r) r.crowd = crowd;
    },

    found(r) {
        r.hidden = false; r.misses = 0;
        if (r.crowd) { r.crowd.off = false; r.crowd = null; }
    },

    blank() {
        return { never: false, hidden: false, due: false, misses: 0, tick: -9, next: 0, asked: 0, every: this.SEEN_LEAST, query: null, crowd: null, all: null, x: 0, z: 0, wide: 0, deep: 0, low: 0, high: 0,
            cx: 0, cy: 0, cz: 0, ox: 0, oy: 0, oz: 0, bx: 0, by: 0, bz: 0, pad: 0 };
    },

    /** The room a thing takes round its origin, whichever way it turns, and whether it is worth a question. */
    measure(object) {
        const r = this.blank();
        // One shape at many places (StillInstances), or a still cell: the box round them all, which grows as more join.
        const all = object.isInstancedMesh ? object.boundingBox : object.userData && object.userData.rrCellBox;
        if (all) { r.all = all; return r; }
        if (object.isInstancedMesh) { r.never = true; return r; }
        const size = object.userData && object.userData.glbSize, e = object.matrixWorld.elements, scale = object.scale;
        if (!size) { r.never = true; return r; }
        let reach = 0.6 * Math.hypot(size.x * scale.x, size.z * scale.z);
        r.high = size.y * Math.abs(scale.y);
        let triangles = 0, meshes = 0, skinned = false;
        const sphere = this._sphere || (this._sphere = new THREE.Sphere());
        object.traverse(node => {
            if (node.isPoints || node.isLine || node.isInstancedMesh || node.isBatchedMesh) { r.never = true; return; }
            const geometry = node.geometry;
            if (node.isSkinnedMesh) skinned = true;
            if (!geometry || !(node.isMesh || node.isSprite)) return;
            if (node.isMesh) { meshes++; triangles += (geometry.index ? geometry.index.count : geometry.attributes.position ? geometry.attributes.position.count : 0) / 3; }
            if (node.isSkinnedMesh) return;
            if (!geometry.boundingSphere) geometry.computeBoundingSphere();
            sphere.copy(geometry.boundingSphere).applyMatrix4(node.matrixWorld);
            // (A light's cone, a glow or a hologram hung on it counts with it: it shows round a corner by itself.)
            reach = Math.max(reach, Math.hypot(sphere.center.x - e[12], sphere.center.z - e[14]) + sphere.radius);
            r.low = Math.min(r.low, sphere.center.y - sphere.radius - e[13]);
            r.high = Math.max(r.high, sphere.center.y + sphere.radius - e[13]);
        });
        r.wide = r.deep = reach;
        if (!(reach < 1e4) || (!skinned && meshes < this.MESHES && triangles < this.TRIANGLES)) r.never = true;
        return r;
    },

    /** A question answered, if it has been. */
    read(r) {
        const gl = this._gl;
        if (!gl || r.generation !== this._generation) { r.query = null; return; }
        if (!gl.getQueryParameter(r.query, gl.QUERY_RESULT_AVAILABLE)) return;
        const seen = !!gl.getQueryParameter(r.query, gl.QUERY_RESULT);
        this._free.push(r.query);
        r.query = null;
        this.answer(r, seen);
    },

    answer(r, seen) {
        if (seen) {
            r.every = Math.min(this.SEEN_MOST, r.hidden || r.misses ? this.SEEN_LEAST : r.every * 2);
            this.found(r);
            r.next = this._tick + r.every;
        } else {
            if (++r.misses >= 2) r.hidden = true;
            r.next = this._tick + (r.hidden ? this.HIDDEN_EVERY : 0);
        }
    },

    /**
     * The one mesh that puts the questions: drawn first of the see-through things, so every solid one is down. three
     * binds its program, its box and its state (nothing written, depth tested); the boxes are then drawn with those.
     */
    probe() {
        if (this._probe) return this._probe;
        const material = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, depthTest: true, colorWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
            vertexShader: "uniform vec3 rrLow;\nuniform vec3 rrHigh;\nvoid main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(mix(rrLow, rrHigh, position), 1.0); }",
            fragmentShader: "void main() { gl_FragColor = vec4(0.0); }"
        });
        material.name = "rr-sight";
        const box = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5), geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", box.attributes.position);
        geometry.setIndex(box.index);
        const mesh = this._probe = new THREE.Mesh(geometry, material);
        mesh.name = "rr-sight";
        mesh.frustumCulled = false;
        mesh.renderOrder = -1000;
        mesh.matrixAutoUpdate = false;
        mesh.userData.__reactorOverlay = true;
        mesh.onAfterRender = (renderer, scene, camera) => this.ask(renderer, camera);
        return mesh;
    },

    /** The box a question is asked about, written at `at` (low corner, high corner), and where all stood when it was. */
    box(r, out, at) {
        const wide = r.wide + r.pad, deep = r.deep + r.pad;
        r.asked = this._tick;
        r.due = false;
        r.cx = this._x; r.cy = this._y; r.cz = this._z;
        r.ox = r.bx; r.oy = r.by; r.oz = r.bz;
        out[at] = r.bx - wide; out[at + 1] = r.by + r.low - r.pad; out[at + 2] = r.bz - deep;
        out[at + 3] = r.bx + wide; out[at + 4] = r.by + r.high + r.pad; out[at + 5] = r.bz + deep;
    },

    /** The questions waiting are not put this time. */
    drop() {
        for (const r of this._due) r.due = false;
        this._due.length = 0;
    },

    ask(renderer, camera) {
        if (camera !== this._camera || !this.active()) return;
        const gl = renderer.getContext(), due = this._due;
        this.last.asked = 0;
        if (!gl || typeof gl.beginQuery !== "function" || gl.isContextLost()) { this.drop(); return; }
        // A query belongs to the context that made it.
        if (this._gl !== gl || this._generation !== (Reactor3D.contextGeneration | 0)) { this._gl = gl; this._generation = Reactor3D.contextGeneration | 0; this._free.length = 0; this._program = null; }
        if (!due.length) return;
        const program = renderer.properties.get(this._probe.material).currentProgram;
        if (!program || !program.program) { this.drop(); return; }
        if (this._program !== program.program) {
            this._program = program.program;
            this._low = gl.getUniformLocation(this._program, "rrLow");
            this._high = gl.getUniformLocation(this._program, "rrHigh");
        }
        const box = this._box || (this._box = new Float32Array(6));
        for (let i = 0; i < due.length; i++) {
            const r = due[i];
            r.query = this._free.pop() || gl.createQuery();
            r.generation = this._generation;
            this.box(r, box, 0);
            gl.uniform3f(this._low, box[0], box[1], box[2]);
            gl.uniform3f(this._high, box[3], box[4], box[5]);
            gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, r.query);
            gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
            gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
        }
        this.last.asked = due.length;
        due.length = 0;
    }
};

/**
 * Coarse per-holder frustum cull on `character-models` before Three.js
 * `projectObject` walks hundreds of off-screen model nodes and meshes.
 * Temporarily hides holders wholly outside the camera frustum (with a generous
 * margin for animations/attachments) and restores them immediately after draw.
 */
Reactor3D.FrustumCullHolders = {
    enabled: true,
    MARGIN: 3.5,
    /** Minimum projected bounding-sphere radius/depth share for distant small props (~0.65 px full, ~1.5 px weak at 1080p); large trees/buildings (>= 3.5 tiles) are never screen-size culled. */
    MIN_SHARE: 0.0006,
    WEAK_MIN_SHARE: 0.0014,
    _hidden: [],
    _count: 0,
    _frustum: null,
    _proj: null,
    _sphere: null,
    begin(scene, camera) {
        if (!this.enabled || !scene || !camera || !camera.isPerspectiveCamera || typeof THREE === "undefined") return 0;
        // Behind walls is out of view too, for the view's own draw. (Begun on a map of few models as well: mirrors ask it.)
        const sight = Reactor3D.Sight.begin(scene, camera) ? Reactor3D.Sight : null;
        let cg = scene._rrModelsGroup;
        if (!cg || cg.parent !== scene) cg = scene._rrModelsGroup = scene.getObjectByName("character-models") || (scene.userData && scene.userData.rrModelsGroup);
        if (!cg || !cg.visible) return 0;
        const children = cg.children;
        if (children.length < 8) return 0;
        const frustum = this._frustum || (this._frustum = new THREE.Frustum());
        const proj = this._proj || (this._proj = new THREE.Matrix4());
        const sphere = this._sphere || (this._sphere = new THREE.Sphere());
        proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(proj);
        const ve = camera.matrixWorldInverse.elements;
        const v2 = ve[2], v6 = ve[6], v10 = ve[10], v14 = ve[14];
        const fy = camera.projectionMatrix.elements[5] || 1;
        const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        const minShare = weak ? (this.WEAK_MIN_SHARE || this.MIN_SHARE || 0) : (this.MIN_SHARE || 0);
        const planes = frustum.planes;
        const p0 = planes[0], p1 = planes[1], p2 = planes[2], p3 = planes[3], p4 = planes[4], p5 = planes[5];
        const p0x = p0.normal.x, p0y = p0.normal.y, p0z = p0.normal.z, p0d = p0.constant;
        const p1x = p1.normal.x, p1y = p1.normal.y, p1z = p1.normal.z, p1d = p1.constant;
        const p2x = p2.normal.x, p2y = p2.normal.y, p2z = p2.normal.z, p2d = p2.constant;
        const p3x = p3.normal.x, p3y = p3.normal.y, p3z = p3.normal.z, p3d = p3.constant;
        const p4x = p4.normal.x, p4y = p4.normal.y, p4z = p4.normal.z, p4d = p4.constant;
        const p5x = p5.normal.x, p5y = p5.normal.y, p5z = p5.normal.z, p5d = p5.constant;
        const hidden = this._hidden, margin = this.MARGIN;
        const cgGen = cg.__rrWorldGen | 0;
        let count = 0;
        for (let i = 0, n = children.length; i < n; i++) {
            const obj = children[i];
            if (!obj || (obj.layers && obj.layers.mask === 0)) continue;
            const ud = obj.userData;
            // Skip still-parts meshes whose owner model root was already frustum-culled (their visible getter is already false).
            const owner = ud && ud.rrStillPartsFor;
            if (owner && owner.__rrFrustumHidden) continue;
            if (obj.visible === false) continue;
            // Skip static model roots whose entire mesh hierarchy has been absorbed into StillInstances/StillParts
            // so Three.js _projectObject skips traversing 1,500+ hidden prop/tree/vehicle child nodes every frame!
            if (obj.__rrFullyPooled) {
                obj.visible = false;
                obj.__rrFrustumHidden = true;
                hidden[count++] = obj;
                continue;
            }
            if (ud && ud.reactorPlayer) continue;
            // A mesh that says it is never culled is not (a dogfight's shots, many in one draw, each placed by its own
            // matrix): judged by one shape at the map's corner, none was drawn unless that corner was in view (2026-12-23).
            if (obj.isMesh && (obj.frustumCulled === false || obj.isInstancedMesh || obj.isBatchedMesh)) continue;
            let cx, cy, cz, rad;
            if (obj.isMesh && obj.geometry) {
                const geom = obj.geometry;
                const holdOk = owner && owner.__rrHeld && obj._rrCullStamp === (owner.__rrHeldStamp | 0) && obj._rrCullGen === cgGen && obj._rrCullGeom === geom;
                if (holdOk) {
                    cx = obj._rrCullX; cy = obj._rrCullY; cz = obj._rrCullZ; rad = obj._rrCullR;
                } else {
                    if (!geom.boundingSphere) geom.computeBoundingSphere();
                    const bs = geom.boundingSphere;
                    if (!bs) continue;
                    sphere.copy(bs).applyMatrix4(obj.matrixWorld);
                    cx = sphere.center.x; cy = sphere.center.y; cz = sphere.center.z; rad = sphere.radius + margin;
                    if (owner && owner.__rrHeld) {
                        obj._rrCullX = cx; obj._rrCullY = cy; obj._rrCullZ = cz; obj._rrCullR = rad;
                        obj._rrCullStamp = owner.__rrHeldStamp | 0; obj._rrCullGen = cgGen; obj._rrCullGeom = geom;
                    }
                }
            } else {
                const holdOk = obj.__rrHeld && obj._rrCullStamp === (obj.__rrHeldStamp | 0) && obj._rrCullGen === cgGen;
                if (holdOk) {
                    cx = obj._rrCullX; cy = obj._rrCullY; cz = obj._rrCullZ; rad = obj._rrCullR;
                } else {
                    const sz = ud && ud.glbSize;
                    if (!sz) continue;
                    const sx = Math.abs(obj.scale.x), sy = Math.abs(obj.scale.y), szs = Math.abs(obj.scale.z);
                    const maxS = sx > sy ? (sx > szs ? sx : szs) : (sy > szs ? sy : szs);
                    let baseRad = ud._rrCullBaseRad;
                    if (baseRad === undefined) baseRad = ud._rrCullBaseRad = 0.6 * Math.hypot(sz.x || 1, sz.y || 1, sz.z || 1);
                    rad = baseRad * maxS + margin;
                    const e = obj.matrixWorld.elements;
                    cx = e[12]; cy = e[13] + (sz.y || 1) * 0.5 * sy; cz = e[14];
                    if (obj.__rrHeld) {
                        obj._rrCullX = cx; obj._rrCullY = cy; obj._rrCullZ = cz; obj._rrCullR = rad;
                        obj._rrCullStamp = obj.__rrHeldStamp | 0; obj._rrCullGen = cgGen;
                    }
                }
            }
            const negR = -rad;
            let cull = p0x * cx + p0y * cy + p0z * cz + p0d < negR
                || p1x * cx + p1y * cy + p1z * cz + p1d < negR
                || p2x * cx + p2y * cy + p2z * cz + p2d < negR
                || p3x * cx + p3y * cy + p3z * cz + p3d < negR
                || p4x * cx + p4y * cy + p4z * cz + p4d < negR
                || p5x * cx + p5y * cy + p5z * cz + p5d < negR;
            if (!cull && minShare > 0) {
                const depth = -(v2 * cx + v6 * cy + v10 * cz + v14);
                const trueRad = rad - margin;
                if (trueRad < 3.5 && depth > trueRad * 4 && trueRad * fy < minShare * depth) cull = true;
            }
            // (Its still parts, drawn beside it, follow it: `rrStillPartsFor` above.)
            if (!cull && sight && !obj.isMesh && sight.behind(obj)) cull = true;
            if (cull) {
                obj.visible = false;
                obj.__rrFrustumHidden = true;
                hidden[count++] = obj;
            }
        }
        // Coarse frustum cull for behind-camera neighbor:* map subtrees and spatial still-instances:* cell bundles
        // so Three.js _projectObject skips off-screen neighbor chunks and off-screen instanced prop bundles in O(1)!
        const sKids = scene.children;
        for (let i = 0, n = sKids.length; i < n; i++) {
            const nb = sKids[i];
            if (!nb || !nb.visible || !nb.name) continue;
            const ch0 = nb.name.charCodeAt(0);
            if (ch0 === 110 && nb.name.indexOf("neighbor:") === 0) {
                const b = nb.userData && nb.userData.rrNeighborBounds;
                if (!b) continue;
                const cx = nb.position.x + b.w * 0.5, cy = 24, cz = nb.position.z + b.h * 0.5;
                // Generous radius covering full map footprint + tall mountains/skyscrapers/surround overhang
                const negR = -(Math.hypot(b.w * 0.5, b.h * 0.5, 96) + 24);
                if (p0x * cx + p0y * cy + p0z * cz + p0d < negR
                    || p1x * cx + p1y * cy + p1z * cz + p1d < negR
                    || p2x * cx + p2y * cy + p2z * cz + p2d < negR
                    || p3x * cx + p3y * cy + p3z * cz + p3d < negR
                    || p4x * cx + p4y * cy + p4z * cz + p4d < negR
                    || p5x * cx + p5y * cy + p5z * cz + p5d < negR) {
                    nb.visible = false;
                    nb.__rrFrustumHidden = true;
                    hidden[count++] = nb;
                }
            } else if (ch0 === 115 && (nb.name.indexOf("still-instances:") === 0 || nb.name.indexOf("static-props:") === 0)) {
                const sp = nb.userData && nb.userData.rrCellSphere;
                if (!sp) continue;
                const me = nb.matrixWorld ? nb.matrixWorld.elements : null;
                const cx = sp.center.x + (me ? me[12] : 0), cy = sp.center.y + (me ? me[13] : 0), cz = sp.center.z + (me ? me[14] : 0), negR = -(sp.radius + margin);
                if (p0x * cx + p0y * cy + p0z * cz + p0d < negR
                    || p1x * cx + p1y * cy + p1z * cz + p1d < negR
                    || p2x * cx + p2y * cy + p2z * cz + p2d < negR
                    || p3x * cx + p3y * cy + p3z * cz + p3d < negR
                    || p4x * cx + p4y * cy + p4z * cz + p4d < negR
                    || p5x * cx + p5y * cy + p5z * cz + p5d < negR || (sight && sight.gpu && sight.behind(nb))) {
                    nb.visible = false;
                    nb.__rrFrustumHidden = true;
                    hidden[count++] = nb;
                } else if (sight && !sight.gpu) {
                    // A cell is many rooms wide: what stands in it is asked about one by one (three has their frustum).
                    const held = nb.children;
                    for (let k = 0, m = held.length; k < m; k++) {
                        const one = held[k], owner = one.userData.rrStillPartsFor;
                        if (one.visible === false || !(owner ? owner.__rrFrustumHidden && !owner.__rrFullyPooled : sight.behind(one))) continue;
                        one.visible = false;
                        one.__rrFrustumHidden = true;
                        hidden[count++] = one;
                    }
                }
            }
        }
        this._count = count;
        if (sight) sight.last.hidden = sight._count;
        return count;
    },
    end() {
        const hidden = this._hidden;
        for (let i = 0; i < this._count; i++) { hidden[i].__rrFrustumHidden = false; hidden[i].visible = true; hidden[i] = null; }
        this._count = 0;
    },
    /**
     * `draw` with what this view leaves out standing there again: the shadow rows are drawn from inside the view's own
     * draw, and a tower out of the picture (or one whose own program is still being built) casts into it all the same.
     * Drawn without them, the still shadows kept whatever happened to be in view when they were laid, and buildings'
     * shadows came and went as the camera turned (owner, 2026-12-23).
     */
    lifted(draw) {
        const hidden = this._hidden, n = this._count, out = Reactor3D.ShaderWarmup ? Reactor3D.ShaderWarmup.sittingOut : null;
        for (let i = 0; i < n; i++) hidden[i].visible = true;
        if (out) for (let i = 0; i < out.length; i++) out[i].visible = true;
        try { return draw(); } finally {
            for (let i = 0; i < n; i++) hidden[i].visible = false;
            if (out) for (let i = 0; i < out.length; i++) out[i].visible = false;
        }
    }
};

// The small pieces left out of the colour draw at the deepest levels (Reactor3D.SmallCull).
(function() {
    const render = Reactor3D._renderScene;
    Reactor3D._renderScene = function(renderer, scene, camera) {
        const culled = Reactor3D.SmallCull.begin(scene, camera, renderer);
        const holders = Reactor3D.FrustumCullHolders.begin(scene, camera);
        try { return render.call(this, renderer, scene, camera); } finally {
            if (holders) Reactor3D.FrustumCullHolders.end();
            if (culled) Reactor3D.SmallCull.end();
        }
    };
})();


Reactor3D.Viewport.prototype.renderInto = function(target, scene, camera) {
    return Reactor3D.EmptyPass.render(this, target, scene, camera, () => {
        this._renderer.resetState();
        this._renderer.setRenderTarget(target);
        // Both halves of the split read one walk of the scene (SceneWalk).
        const walk = Reactor3D.SceneWalk.hold(scene, Reactor3D.SceneWalk.LAZY_HOLD);
        let haze = null, split = null, cores = null;
        try {
            haze = Reactor3D.HalfHaze.take(scene, target, camera);
            cores = Reactor3D.LightCores.take(this._renderer, scene, camera);
            split = Reactor3D.HalfLight ? Reactor3D.HalfLight.begin(this._renderer, scene, target) : null;
            if (split) this._renderer.setRenderTarget(split.albedo);
            // This pass's distance levels may be kept between draws (GeometryDetail.begin).
            Reactor3D._keepLevels = target;
            try { Reactor3D.renderScene(this._renderer, scene, camera); } finally { Reactor3D._keepLevels = null; }
            if (split) Reactor3D.HalfLight.finish(this._renderer, scene, target, camera, split);
            if (haze) Reactor3D.HalfHaze.draw(this._renderer, target, camera, haze, split, scene);
            Reactor3D.HalfHaze.warmAhead(this._renderer, target);
        } finally {
            if (split) Reactor3D.HalfLight.restore(split);
            if (haze) Reactor3D.HalfHaze.restore(haze);
            // After the split's: it shows again the materials it hid, the cores' among them.
            if (cores) Reactor3D.LightCores.restore(this._renderer, cores);
            Reactor3D.SceneWalk.release(walk);
            this._renderer.setRenderTarget(null); this._resetPixi();
        }
    });
};

/** The three.js renderer, for anything that has to upload a texture on the spot. */
Reactor3D.Viewport.prototype.renderer = function() {
    return this._renderer;
};

/** A render target PIXI can sample as if it were an uploaded canvas. */
Reactor3D.Viewport.prototype.createTarget = function(width, height, scale, options) {
    const gl = this._pixi.gl;
    let samples = options?.samples ?? Reactor3D.samplesForScale(scale === undefined ? 1 : scale);
    try { samples = Math.min(samples, gl.getParameter(gl.MAX_SAMPLES) || 0); } catch (e) { samples = 0; }
    // The sampling filter has to be set HERE, on three's side: PIXI samples
    // this texture through the GL object three created and never applies
    // its own style to a texture it did not make, so a `scaleMode` on the
    // PIXI source changes nothing on the GPU. Nearest, always: a pass drawn
    // smaller than the canvas is enlarged into it pixel for pixel, and one
    // drawn at canvas size reads the same texel either way. Deciding this
    // per target from the canvas ratio of the moment left a target born in
    // a window sampling linear once the window was enlarged around it, and
    // the enlargement then read as a blur over the whole world.
    const filter = THREE.NearestFilter;
    const target = new THREE.WebGLRenderTarget(width, height, {
        samples,
        depthBuffer: true,
        stencilBuffer: false,
        colorSpace: THREE.SRGBColorSpace,
        minFilter: filter,
        magFilter: filter,
        generateMipmaps: false,
        // Readable: the light (Reactor3D.HalfLight) and the lights' haze
        // (Reactor3D.HalfHaze) are worked out at a smaller size from it.
        depthTexture: THREE.DepthTexture ? new THREE.DepthTexture(width, height, THREE.UnsignedIntType) : null
    });
    // three encodes to sRGB in the shader only for the canvas and for an XR
    // target; that gives exactly the bytes the canvas used to hold, which is
    // what PIXI expects to sample. Tone mapping follows the same rule. The
    // storage is named outright: left to the colour space, the texture would
    // be allocated SRGB8_ALPHA8 while the XR flag forces the multisample
    // renderbuffer to RGBA8, and the resolve blit between them fails.
    target.isXRRenderTarget = true;
    target.texture.internalFormat = "RGBA8";
    // The sharpening upscale reads its source filtered (Reactor3D.SharpUpscale).
    if (options && options.linear) target.texture.minFilter = target.texture.magFilter = THREE.LinearFilter;
    this._renderer.initRenderTarget(target);
    return target;
};

/**
 * The PIXI texture that shows one pass. PIXI's texture system is handed the
 * GL texture three renders into; it binds it like any other and never
 * uploads to it. Flipped vertically: a framebuffer's first row is its bottom.
 */
Reactor3D.Viewport.prototype.passTexture = function(slot) {
    return this._pixiTexture(slot, () => this._target(slot), true);
};

/**
 * The PIXI texture over the target `make()` returns, kept under `key` for
 * this generation; `flip` mirrors it so a sprite shows it upright.
 */
Reactor3D.Viewport.prototype._pixiTexture = function(key, make, flip) {
    const cached = this._passTextures[key];
    if (cached && cached.generation === this._generation) return cached.texture;
    const target = make();
    const handle = this.targetHandle(target);
    if (!handle) throw new Error("Reactor3D: render target " + key + " has no GL texture");
    // The target's own size: full size when the pass is upscaled into it.
    const size = { width: target.width, height: target.height };
    const source = new PIXI.TextureSource({
        width: size.width,
        height: size.height,
        resolution: 1,
        // A pass drawn smaller than the canvas is enlarged into it pixel
        // for pixel, not smoothed: the world stays hard-edged while the
        // 2D layer over it, drawn at the canvas's own size, stays smooth.
        // (Informational: the GL texture three made carries the filter;
        // a small target the sharpening filter reads is linear there.)
        scaleMode: "nearest",
        alphaMode: "premultiplied-alpha",
        autoGarbageCollect: false,
        label: "reactor3d-" + key
    });
    Reactor3D.adoptGlTexture(this._pixi, source, handle);
    const texture = new PIXI.Texture(flip ? { source, rotate: PIXI.groupD8.MIRROR_VERTICAL, label: "reactor3d-" + key } : { source, label: "reactor3d-" + key });
    this._passTextures[key] = { texture, source, generation: this._generation };
    return texture;
};

/**
 * What PIXI shows one pass with: a sprite of its target, or, for a pass
 * drawn smaller and enlarged (`upscaled`), the small target itself drawn
 * through the sharpening filter as PIXI composites it (SharpUpscale.mesh):
 * the full-size target, written and read again every frame, is not made.
 * Not on a canvas enlarged past the passes' pixel ratio (`passEnlarged`):
 * there the full-size target is itself enlarged, and the filter must run
 * at its pixels. The way a slot is shown is fixed for the generation its
 * object was made in (`_shownWith`), so `SharpUpscale.inComposite` takes
 * effect at the next rebuild of the passes (a resize, a new scale).
 */
Reactor3D.Viewport.prototype.passSprite = function(slot) {
    if (this._webgpu) {
        if (Reactor3D.WebGPU) Reactor3D.WebGPU.setDirectComposite(this, true);
        // Shows nothing while the canvas lies behind the stage; the world's picture when it must be in it (WebGPU.Stage).
        this._guestInStage = false;
        return this._guestSprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
    }
    const shown = this._shownWith || (this._shownWith = Object.create(null));
    // Only where a screen pixel is a pixel of the full-size target (an enlarged canvas enlarges that target in turn).
    if (this.upscaled() && !this.passEnlarged() && Reactor3D.SharpUpscale.composites(this._pixi)) {
        shown[slot] = this._generation;
        return Reactor3D.SharpUpscale.mesh(this, slot);
    }
    delete shown[slot];
    return new PIXI.Sprite(this.passTexture(slot));
};

/** Whether `slot`'s small target is enlarged by PIXI's composite, so its draw stops there. */
Reactor3D.Viewport.prototype.enlargedInComposite = function(slot) {
    return !!(this._shownWith && this._shownWith[slot] === this._generation);
};

/**
 * Point a PIXI texture source at a GL texture PIXI did not create. Seeding
 * the source's GPU record is what stops PIXI allocating its own; with no
 * upload method the source has nothing to send, and update() is disarmed
 * so nothing can ask it to.
 */
Reactor3D.adoptGlTexture = function(renderer, source, handle) {
    const gl = renderer.gl;
    // A source PIXI had already uploaded (a battler's bitmap that drew a
    // frame or two through the copy path) owns a GL texture of PIXI's
    // making; nothing else will free it.
    const previous = source._gpuData[renderer.uid];
    if (previous && previous.texture && previous.texture !== handle && !previous.__reactorExternal) {
        try { gl.deleteTexture(previous.texture); } catch (e) { /* already gone */ }
    }
    const glTexture = PIXI.GlTexture ? new PIXI.GlTexture(handle) : {
        _layerInitMask: 0, texture: handle, samplerType: 0, destroy() {}
    };
    glTexture.__reactorExternal = true;
    glTexture.target = gl.TEXTURE_2D;
    glTexture.width = source.pixelWidth;
    glTexture.height = source.pixelHeight;
    glTexture.type = gl.UNSIGNED_BYTE;
    glTexture.internalFormat = gl.RGBA8 || gl.RGBA;
    glTexture.format = gl.RGBA;
    source._gpuData[renderer.uid] = glTexture;
    source.uploadMethodId = "external";
    // three writes the target premultiplied, as the canvas was.
    source.alphaMode = "premultiplied-alpha";
    source.update = function() {};
    source.__reactorExternal = true;
    return glTexture;
};

/**
 * Draw a battler's scene for this frame into its sprite. On a shared
 * context the scene renders straight into a target the sprite's texture
 * has been pointed at, no copy; otherwise it renders on the private battler
 * renderer and is copied through the bitmap and uploaded, as it always was.
 */
Reactor3D.paintBattlerFrame = function(state, sprite) {
    if (this.isWebGPU && this.isWebGPU() && this.WebGPU) {
        const viewport = this.acquireViewport();
        // Drawn there or not at all: WebGL cannot draw a scene whose materials are WebGPU's.
        if (viewport && viewport.isWebGPU && viewport.isWebGPU()) { this.WebGPU.paintBattler(viewport, state); return; }
    }
    if (this.sharedContextAvailable()) {
        const viewport = this.acquireViewport();
        if (viewport && viewport.isShared() && this._paintBattlerShared(viewport, state, sprite)) return;
    }
    this._paintBattlerCanvas(state);
};

/** The copy path: drawn on the private battler renderer, copied through the bitmap's canvas and uploaded. */
Reactor3D._paintBattlerCanvas = function(state) {
    const renderer = this._battlerRenderer || (this._battlerRenderer =
        new THREE.WebGLRenderer({ antialias: true, alpha: true }));
    renderer.setSize(state.size, state.size, false);
    renderer.setClearColor(0x000000, 0);
    renderer.render(state.scene, state.camera);
    const context = state.bitmap.context;
    context.clearRect(0, 0, state.size, state.size);
    context.drawImage(renderer.domElement, 0, 0, state.size, state.size);
    state.bitmap.baseTexture.update();
};

Reactor3D._paintBattlerShared = function(viewport, state, sprite) {
    const base = state.bitmap && state.bitmap.baseTexture;
    const source = base && base.source;
    if (!source || typeof PIXI === "undefined" || !PIXI.groupD8) return false;
    const scale = state.flat ? 1 : viewport.scale();
    const pixels = Math.max(16, Math.round(state.size * scale));
    if (!state.target || state.targetPixels !== pixels || state.contextGeneration !== this.contextGeneration) {
        if (state.target) {
            try { state.target.dispose(); } catch (e) { /* already gone */ }
        }
        viewport.renderer().resetState();
        Reactor3D.clearUnpackState(viewport.pixi().gl);
        state.target = viewport.createTarget(pixels, pixels, scale, state.flat ? { samples: 4 } : undefined);
        state.targetPixels = pixels;
        state.contextGeneration = this.contextGeneration;
        state.adoptedSource = null;
    }
    if (state.adoptedSource !== source) {
        const handle = viewport.targetHandle(state.target);
        if (!handle) return false;
        this.adoptGlTexture(viewport.pixi(), source, handle);
        state.adoptedSource = source;
    }
    // A framebuffer's first row is its bottom. The sprite's texture is
    // rebuilt whenever its frame changes, so the flip is re-asserted here.
    const texture = sprite.texture;
    if (texture && texture.source === source && texture.rotate !== PIXI.groupD8.MIRROR_VERTICAL) {
        texture.rotate = PIXI.groupD8.MIRROR_VERTICAL;
        if (typeof texture.updateUvs === "function") texture.updateUvs();
    }
    if (this.ShaderWarmup) this.ShaderWarmup.lastCallHidden = 0;
    viewport.renderInto(state.target, state.scene, state.camera);
    // If ShaderWarmup hid an uncompiled/streaming mesh during this one-shot paint, keep
    // the sprite dirty so it paints again once the shader or texture finishes warming.
    if (this.ShaderWarmup && this.ShaderWarmup.lastCallHidden > 0) state.dirty = true;
    return true;
};

/**
 * A battler's target is GPU memory; it goes with the state that owned it,
 * and so do its model copy's own parts, unless the state lives on (`resizing`).
 */
Reactor3D.releaseBattlerState = function(state, resizing) {
    if (!state) return;
    if (!resizing && state.object && state.template && this.releaseModelInstance) {
        this.releaseModelInstance(state.object, state.template);
        state.template = null;
    }
    if (!state.target) return;
    try { state.target.dispose(); } catch (e) { /* already gone */ }
    state.target = null;
    state.adoptedSource = null;
};

/**
 * Paint a model sprite through its bitmap's canvas on the standalone
 * renderer when context sharing is unavailable. Normally the sprite samples
 * a GPU target directly; only a changed, visible pose asks for a repaint.
 */
Reactor3D.paintModelSpriteCanvas = function(state) {
    if (this.isWebGPU && this.isWebGPU() && this.WebGPU) {
        const viewport = this.acquireViewport();
        // Drawn there or not at all: WebGL cannot draw a scene whose materials are WebGPU's.
        if (viewport && viewport.isWebGPU && viewport.isWebGPU()) { this.WebGPU.paintBattler(viewport, state); return; }
    }
    // Model sprites can sample a shared GPU target just like battlers. Reset
    // both renderers around allocation too; target initialization touches GL.
    if (state.sprite && this.sharedContextAvailable()) {
        const viewport = this.acquireViewport();
        if (viewport?.isShared() && this._paintBattlerShared(viewport, state, state.sprite)) return;
    }
    this._paintBattlerCanvas(state);
};

/** PIXI's caches after three has driven the context. */
Reactor3D.Viewport.prototype._resetPixi = function() {
    const pixi = this._pixi;
    if (!pixi) return;
    pixi.resetState();
    // resetState believes the empty texture is bound everywhere; three left
    // its own there. Nulls force a real bind on the next use.
    const textures = pixi.texture;
    if (textures && Array.isArray(textures._boundTextures)) textures._boundTextures.fill(null);
    // The shadow atlases are 2D depth textures in compare mode, and three
    // leaves them on whatever units its last program used. PIXI's batch
    // shader declares sixteen plain sampler2Ds, one per unit, and the
    // driver refuses the draw outright if any of them points at a compare
    // texture — sampled or not. three's own binding cache is reset before
    // its next pass, so clearing the units costs it nothing.
    Reactor3D.Shadows.unbindFrom(this._renderer);
    // The scene's uniform buffer stays on its binding point; PIXI is told to bind its own there if it uses that point.
    if (Reactor3D.SceneUniformBlock) Reactor3D.SceneUniformBlock.releaseTo(pixi, this._renderer);
};

Reactor3D.Viewport.prototype._initializeCanvas = function() {
    this._canvas = document.createElement("canvas");
    this._canvas.id = "reactor3dCanvas";
    // Below the game canvas (z-index 1) so PIXI keeps drawing every window,
    // picture and plugin sprite over the top, and non-interactive so it cannot
    // intercept the input the game canvas expects.
    this._canvas.style.zIndex = 0;
    this._canvas.style.pointerEvents = "none";
    document.body.appendChild(this._canvas);

    this._renderer = new THREE.WebGLRenderer({
        canvas: this._canvas,
        // Multisampling, which is what alpha-to-coverage spreads a cut-out's
        // partial alpha across — see `billboardMaterial`. It smooths coverage,
        // not texture sampling: filtering stays nearest, so texels are as crisp
        // as they ever were and only the edges of a shape are resolved.
        antialias: true,
        alpha: true
    });
    this._renderer.setPixelRatio(1);
    Reactor3D.setShaderErrorChecks(this._renderer);
    Reactor3D.IntegerSort.install(this._renderer);
    // Cleared transparent, not black. The render is composited into the game's
    // own scene as a sprite, and the pass drawn *over* the characters must show
    // them everywhere it has nothing of its own — an opaque clear there would
    // be a black rectangle across the screen.
    this._renderer.setClearColor(0x000000, 0);

    this._scene = null;
    this._camera = null;
    // Anything from here on can throw — `resize` reads Graphics and touches the
    // DOM — and the context is already taken by now, so it is given back rather
    // than left for the browser to evict later.
    try {
        this.resize();
    } catch (error) {
        try { this._renderer.dispose(); } catch (e) { /* nothing to do */ }
        try { this._canvas.remove(); } catch (e) { /* nothing to do */ }
        throw error;
    }
};

/** Match the game canvas's backing size and on-screen placement. */
/**
 * Centres a 3D canvas over the game's and gives it the game's size on the screen. Its backing store may be smaller
 * (`renderScale`), and a plugin that puts its own `Graphics._centerElement` in place (VisuMZ_0_CoreEngine) sizes an
 * element from its store: the 3D world then stood small in the middle of the screen. The size is set again here, as
 * `Graphics._updateCanvas` does for the game's own canvas.
 */
Reactor3D.centerCanvas = function(canvas) {
    Graphics._centerElement(canvas);
    const width = canvas._rrLogicalWidth, height = canvas._rrLogicalHeight, scale = Graphics._realScale;
    if (!(width > 0) || !(height > 0) || !(scale > 0) || !canvas.style) return;
    canvas.style.width = width * scale + "px";
    canvas.style.height = height * scale + "px";
};

Reactor3D.Viewport.prototype.resize = function() {
    const width = Graphics.width;
    const height = Graphics.height;
    if (this._webgpu) {
        const scale = Math.min(1, Math.max(0.25, this._scale || Reactor3D.renderScale || 1));
        const bw = Math.max(1, Math.round(width * scale));
        const bh = Math.max(1, Math.round(height * scale));
        if (this._canvas.width !== bw || this._canvas.height !== bh || this._width !== width || this._height !== height) {
            this._width = width;
            this._height = height;
            this._canvas.width = bw;
            this._canvas.height = bh;
            this._renderer.setSize(bw, bh, false);
        }
        // Keep the CSS display box locked to full logical game dimensions (scaled by Graphics._realScale)
        // even when the WebGPU backing buffer renders at a reduced internal scale (e.g. 75% on weak GPUs).
        this._canvas._rrLogicalWidth = width;
        this._canvas._rrLogicalHeight = height;
        Reactor3D.centerCanvas(this._canvas);
        if (Graphics._applyUpscaleFilter) Graphics._applyUpscaleFilter(this._canvas);
        if (scale < 1) this._canvas.style.imageRendering = "auto";
        if (this._camera && this._camera.isPerspectiveCamera) {
            this._camera.aspect = width / height;
            this._camera.updateProjectionMatrix();
        }
        return;
    }
    if (this._shared || (!this._canvas && this._pixi)) {
        // The targets are the canvas here; a new size means new ones, and
        // the sprites showing them rebuild off the generation. The canvas
        // pixel ratio counts as size: fullscreen changes it without touching
        // the game's width or height.
        const ratio = typeof Graphics !== "undefined" && Graphics.canvasPixelRatio
            ? Graphics.canvasPixelRatio() : 1;
        if (width !== this._width || height !== this._height || ratio !== this._targetRatio) {
            this._width = width;
            this._height = height;
            this._targetRatio = ratio;
            this._disposeTargets();
            this._generation++;
        }
    } else {
        this._canvas.width = width;
        this._canvas.height = height;
        this._renderer.setSize(width, height, false);
        // Reuse the engine's own centring so the two canvases cannot drift apart
        // when the window is resized or the game is scaled.
        Reactor3D.centerCanvas(this._canvas);
        if (Graphics._applyUpscaleFilter) Graphics._applyUpscaleFilter(this._canvas);
    }
    if (this._camera && this._camera.isPerspectiveCamera) {
        this._camera.aspect = width / height;
        this._camera.updateProjectionMatrix();
    }
};

Reactor3D.Viewport.prototype.setScene = function(scene, camera) {
    this._scene = scene;
    this._camera = camera;
    this.resize();
};

Reactor3D.Viewport.prototype.scene = function() {
    return this._scene;
};

Reactor3D.Viewport.prototype.camera = function() {
    return this._camera;
};

/**
 * What is actually on the 3D canvas, and where that canvas actually is.
 *
 * An empty 3D view has survived every check that can be made from the outside —
 * meshes, textures, camera, canvas size, visibility — so this reads the drawing
 * buffer itself. Non-black pixels mean three is drawing and the problem is
 * compositing; all black means it is not, whatever the scene says.
 */
Reactor3D.Viewport.prototype.probe = function() {
    const gl = this._renderer && this._renderer.getContext && this._renderer.getContext();
    const report = { renders: this._renderCount || 0 };
    if (!gl) return Object.assign(report, { gl: "none" });
    report.contextLost = gl.isContextLost ? gl.isContextLost() : "unknown";

    // A grid of samples rather than one: a single point can legitimately be
    // sky. `readPixels` reads the buffer as it stands after the last draw.
    if (!this._canvas) return Object.assign(report, { shared: true, generation: this._generation });
    const width = this._canvas.width, height = this._canvas.height;
    const pixel = new Uint8Array(4);
    let lit = 0, sampled = 0;
    const brightest = [0, 0, 0];
    try {
        for (let ry = 1; ry <= 3; ry++) {
            for (let rx = 1; rx <= 3; rx++) {
                gl.readPixels(Math.floor(width * rx / 4), Math.floor(height * ry / 4),
                    1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                sampled++;
                if (pixel[0] + pixel[1] + pixel[2] > 12) lit++;
                for (let c = 0; c < 3; c++) brightest[c] = Math.max(brightest[c], pixel[c]);
            }
        }
    } catch (e) {
        return Object.assign(report, { readPixels: String(e && e.message || e) });
    }
    report.litSamples = `${lit}/${sampled}`;
    report.brightest = brightest.join(",");

    // Where the two canvases actually sit, as the browser sees them.
    const describe = canvas => {
        if (!canvas || !canvas.getBoundingClientRect) return "none";
        const rect = canvas.getBoundingClientRect();
        const style = typeof getComputedStyle === "function" ? getComputedStyle(canvas) : {};
        return `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)}`
            + ` z=${style.zIndex} vis=${style.visibility} op=${style.opacity} disp=${style.display}`;
    };
    report.threeCanvas = describe(this._canvas);
    report.gameCanvas = describe(typeof Graphics !== "undefined" && Graphics._canvas);
    report.inDocument = !!(this._canvas && this._canvas.parentNode);
    const renderer = typeof Graphics !== "undefined" && Graphics.app && Graphics.app.renderer;
    report.pixiBackgroundAlpha = renderer && renderer.background
        ? renderer.background.alpha : "n/a";
    return report;
};

/**
 * `scene` and `camera`: a guest's (a battle room on this view's context, `renderGuest`), drawn into `slot` as the
 * map's own scene is: at the view's scale, enlarged and sharpened, its frames counted for the scale's controller.
 */
Reactor3D.Viewport.prototype.render = function(slot, scene = this._scene, camera = this._camera) {
    if (!scene || !camera) return;
    if (this._webgpu) {
        if (!Reactor3D.WebGPU || !Reactor3D.WebGPU.prepareFrame(this._renderer, scene, camera)) return;
        Reactor3D.WebGPU._drawnAt = performance.now();
        this._renderCount = (this._renderCount || 0) + 1;
        this._trackFrame();
        const bundles = Reactor3D.WebGPU.Bundles;
        if (bundles) bundles.beginMainPass(scene, this._renderer);
        try {
            Reactor3D.renderScene(this._renderer, scene, camera);
        } finally {
            if (bundles) bundles.endMainPass();
        }
        return;
    }
    const gl = this._renderer && typeof this._renderer.getContext === "function" ? this._renderer.getContext() : null;
    if (gl && typeof gl.isContextLost === "function" && gl.isContextLost()) return;
    this._renderCount = (this._renderCount || 0) + 1;
    if (!this._shared) {
        Reactor3D.renderScene(this._renderer, scene, camera);
        return;
    }
    this._trackFrame();
    // (`MipBias.during`, written out: this runs for every pass, and a function made for each is one more thing to clear away.)
    const bias = Reactor3D.MipBias;
    bias.uniform.value = bias.forScale(this._scale);
    try {
        return this.upscaled()
            ? this._renderUpscaled(slot || "below", scene, camera)
            : this.renderInto(this._target(slot || "below"), scene, camera);
    } finally { bias.uniform.value = 0; }
};

/** The slot a guest's scene is drawn into and shown from (`renderGuest`, `passSprite`). */
Reactor3D.GUEST_SLOT = "guest";

/**
 * A scene that is not the map's (a battle room's), from its own camera, through the map's pipeline: the view's
 * work target at its scale (Auto quality's level), the sharpening enlargement, the colour draw's culling, detail
 * levels and shader warm-up (`renderInto`, `Reactor3D.renderScene`), the texture bias, and the frame counted for
 * the scale's controller. Only on the shared context. The guest shows `passSprite(Reactor3D.GUEST_SLOT)`, made
 * again when `generation()` changes, and lets the slot go when it is done (`releaseSlot`). The guest's shadow
 * rows and reflections are its own to prepare first (`Reactor3D.prepareWorldFrame`).
 */
Reactor3D.Viewport.prototype.renderGuest = function(scene, camera) {
    if (this._webgpu) {
        if (!scene || !camera) return false;
        this.resize();
        if (Reactor3D.WebGPU && !this._guestInStage) Reactor3D.WebGPU.ensureDirectComposite(this, Reactor3D.GUEST_SLOT);
        this.render(Reactor3D.GUEST_SLOT, scene, camera);
        this._guestLast = { scene, camera };
        if (this._guestInStage) this._copyGuest();
        return true;
    }
    if (!this._shared || !scene || !camera) return false;
    // The game's size as it is now (a battle opened with no map drawn yet has given the view none).
    this.resize();
    return this.render(Reactor3D.GUEST_SLOT, scene, camera);
};

/** A slot's targets and the textures that show them, let go two refreshes from now (a sprite may draw them once more). */
Reactor3D.Viewport.prototype.releaseSlot = function(slot) {
    if (this._webgpu) {
        if (slot === Reactor3D.GUEST_SLOT && Reactor3D.WebGPU) {
            Reactor3D.WebGPU.setDirectComposite(this, false, Reactor3D.GUEST_SLOT);
            this._dropGuestCopy();
            this._guestSprite = this._guestLast = null;
            this._guestInStage = false;
        }
        return;
    }
    const targets = [], entries = [], pixi = this._pixi;
    for (const key of [slot, "work:" + slot]) {
        if (this._targets && this._targets[key]) { targets.push(this._targets[key]); delete this._targets[key]; }
        if (this._passTextures && this._passTextures[key]) { entries.push(this._passTextures[key]); delete this._passTextures[key]; }
    }
    if (this._shownWith) delete this._shownWith[slot];
    if (!targets.length && !entries.length) return;
    const reap = () => {
        for (const target of targets) { try { target.dispose(); } catch (e) { /* already gone */ } }
        for (const entry of entries) {
            // PIXI never made the GL texture and must not delete it (as `_disposeTargets`).
            if (entry && entry.source && pixi && entry.source._gpuData) delete entry.source._gpuData[pixi.uid];
            try { entry.texture.destroy(true); } catch (e) { /* already gone */ }
        }
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(function() { requestAnimationFrame(reap); }); else reap();
};

/**
 * Drawn small, then enlarged into what PIXI shows by the sharpening upscale
 * (`Reactor3D.SharpUpscale`). An empty pass stays empty (EmptyPass).
 */
Reactor3D.Viewport.prototype._renderUpscaled = function(slot, scene = this._scene, camera = this._camera) {
    const work = this._workTarget(slot);
    const empty = this.renderInto(work, scene, camera);
    if (empty || this.enlargedInComposite(slot)) return empty;
    const display = this._target(slot);
    this._renderer.resetState();
    const ubo = Reactor3D.SceneUniformBlock;
    if (ubo) ubo._skip++;
    try { Reactor3D.SharpUpscale.draw(this._renderer, work, display); }
    finally { if (ubo) ubo._skip--; this._renderer.setRenderTarget(null); this._resetPixi(); }
    return false;
};

/**
 * The enlargement of a pass drawn smaller than the screen
 * (`Reactor3D.renderScale` below 1). PIXI enlarged it pixel for pixel
 * (nearest), blocky at a fraction; this draws it into a full-size target
 * with one of two filters, as `mode` says:
 *
 *   "cas"    bilinear, then a contrast-adaptive sharpen over the four
 *            neighbouring source pixels, clamped to their range so an edge
 *            never rings (the idea of AMD's CAS). Five fetches.
 *   "crisp"  sharp bilinear: each source pixel flat, its edge blended over
 *            one screen pixel, or less as `sharpness` rises (1: half a
 *            pixel, the hardest). One fetch; edges stay hard, a little
 *            stepped. Tried as the default at sharpness 1; on a second
 *            screen the owner found it too sharp.
 *
 * Measured on the UHD 630 at 0.75 of 1080p, frozen start map: native
 * 11.2 ms, "crisp" 9.0, "cas" 9.9, PIXI's nearest 8.3 (the full-size
 * target costs about 0.65 of the difference). Alpha is filtered plainly.
 */
/**
 * A picture drawn smaller than the screen and enlarged loses its textures' detail twice: once to the
 * smaller grid, and again because the GPU, seeing each pixel cover more of a texture, reads a blurrier
 * level of it (its mip). Enlarged, the second loss is what the eye meets first: North Haven's cobbles at
 * half size were a smear under any enlarging filter (2026-11-10; an edge-adaptive one scored 0.9475
 * against the full picture where the plain one scored 0.9452). The lookups of the world's colour pictures
 * take a bias, the base-2 log of the scale times STRENGTH, so they read the level the full-size picture
 * would have; the enlarging filter then has the detail to show. Zero at full size and for every renderer
 * but the view's own while it draws (`during`), so nothing else changes. Costs no draw and no pass.
 */
Reactor3D.MipBias = {
    enabled: true,
    // Of the scale's whole log: 0.5 gave most of the gain on a still frame (half size: 0.9449 -> 0.956 against the
    // full picture; 1 gave 0.9578). A sharper level than the smaller grid can show may shimmer in motion, which a
    // still does not measure: three quarters, to be judged by eye.
    STRENGTH: 0.75,
    uniform: { value: 0 },
    failed: false,
    /** three's own picture lookup takes the bias (zero unless a material carries the uniform). Once. */
    install() {
        if (this._installed || typeof THREE === "undefined" || !THREE.ShaderChunk) return;
        this._installed = true;
        const chunk = THREE.ShaderChunk, lookup = "texture2D( map, vMapUv )";
        // Declared wherever a picture is: the engine's own lookups (tiles, ground, triplanar pieces) name it too.
        // (Guarded: a built character's layered lookups declare it too, whichever comes first in the shader.)
        if (typeof chunk.map_pars_fragment === "string") chunk.map_pars_fragment += "\n#ifdef USE_MAP\n#ifndef RR_MIP_BIAS\n#define RR_MIP_BIAS\n\tuniform float rrMipBias;\n#endif\n#endif";
        if (typeof chunk.map_fragment !== "string" || chunk.map_fragment.indexOf(lookup) < 0) { this.failed = true; return; }
        chunk.map_fragment = chunk.map_fragment.replace(lookup, "texture2D( map, vMapUv, rrMipBias )");
    },
    /** The bias for a picture drawn at `scale` of the screen. */
    forScale(scale) {
        return this.enabled && !this.failed && scale > 0 && scale < 1 ? Math.log2(scale) * this.STRENGTH : 0;
    },
    /** `draw` run with the bias of `scale` in force, and none after. */
    during(scale, draw) {
        this.uniform.value = this.forScale(scale);
        try { return draw(); } finally { this.uniform.value = 0; }
    }
};

Reactor3D.SharpUpscale = {
    enabled: true,
    mode: "cas",
    sharpness: 0.5,
    /** On weak GPUs at GPU quality >= this level, switch "cas" to cheaper single-tap "crisp" upscale. 0 disables. */
    WEAK_CRISP_AT: 5,
    activeMode() {
        const base = this.FRAGMENT[this.mode] ? this.mode : "cas";
        if (base === "cas" && this.WEAK_CRISP_AT > 0 && Reactor3D.tier && Reactor3D.tier() === "weak"
            && Reactor3D.Quality && Reactor3D.Quality.g >= this.WEAK_CRISP_AT) return "crisp";
        return base;
    },
    _quads: {},
    FRAGMENT: {
        cas: [
            "uniform sampler2D source;",
            "uniform float sharpness;",
            "varying vec2 vUv;",
            "void main() {",
            "\tvec4 c = texture2D(source, vUv);",
            "\tif (c.a < 0.004 || sharpness <= 0.001) { gl_FragColor = c; return; }",
            "\tvec2 texel = 1.0 / vec2(textureSize(source, 0));",
            "\tvec3 n = texture2D(source, vUv + vec2(0.0, texel.y)).rgb, s = texture2D(source, vUv - vec2(0.0, texel.y)).rgb;",
            "\tvec3 e = texture2D(source, vUv + vec2(texel.x, 0.0)).rgb, w = texture2D(source, vUv - vec2(texel.x, 0.0)).rgb;",
            "\tvec3 lo = min(c.rgb, min(min(n, s), min(e, w))), hi = max(c.rgb, max(max(n, s), max(e, w)));",
            "\tgl_FragColor = vec4(clamp(c.rgb + (c.rgb * 4.0 - n - s - e - w) * (0.5 * sharpness), lo, hi), c.a);",
            "}"
        ],
        crisp: [
            "uniform sampler2D source;",
            "uniform float sharpness;",
            "varying vec2 vUv;",
            "void main() {",
            "\tvec2 size = vec2(textureSize(source, 0));",
            // Screen pixels per source pixel, so the blend spans exactly one screen pixel.
            "\tvec2 ratio = max(vec2(1.0), 1.0 / (fwidth(vUv) * size)) * (1.0 + sharpness);",
            "\tvec2 p = vUv * size - 0.5, base = floor(p), f = clamp((p - base - 0.5) * ratio + 0.5, 0.0, 1.0);",
            "\tgl_FragColor = texture2D(source, (base + 0.5 + f) / size);",
            "}"
        ]
    },
    quad() {
        const mode = this.activeMode();
        if (this._quads[mode]) return this._quads[mode];
        const material = new THREE.ShaderMaterial({
            uniforms: { source: { value: null }, sharpness: { value: this.sharpness } },
            vertexShader: "varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }",
            fragmentShader: this.FRAGMENT[mode].join("\n"),
            depthTest: false, depthWrite: false, blending: THREE.NoBlending
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
        mesh.frustumCulled = false;
        const scene = new THREE.Scene();
        scene.add(mesh);
        this._quads[mode] = { material, scene, camera: new THREE.Camera() };
        return this._quads[mode];
    },
    /**
     * The enlargement drawn by PIXI as it composites the pass (the default),
     * not into a full-size target first: one draw fewer, and the full-size
     * picture is never written and read back. The same filter on the same
     * small picture at the same screen pixels; the result goes to the canvas
     * instead of a target PIXI then copied pixel for pixel. False draws the
     * full-size target as before (at the next rebuild of the passes).
     */
    inComposite: true,
    /** Whether PIXI here can draw a mesh with a program of its own (PIXI 8 on WebGL). */
    composites(pixi) {
        return !!(this.inComposite && pixi && pixi.gl && typeof PIXI !== "undefined" && PIXI.Mesh && PIXI.MeshGeometry
            && PIXI.Shader && PIXI.GlProgram && PIXI.UniformGroup && PIXI.TextureSource);
    },
    /** The filter as PIXI's program: the same GLSL, PIXI's names (its matrices, `finalColor`, the tint `uColor`). */
    pixiProgram(mode) {
        const cache = this._pixiPrograms || (this._pixiPrograms = {});
        if (cache[mode]) return cache[mode];
        // GLSL ES 3.00 (PIXI reads the version line to know it), at full precision as three's was.
        const fragment = "#version 300 es\n" + this.FRAGMENT[mode].join("\n")
            .replace("varying vec2 vUv;", "in vec2 vUv;\nout vec4 finalColor;\nuniform vec4 uColor;")
            .replace(/texture2D\(/g, "texture(")
            .replace(/gl_FragColor = ([^;]+);/g, "finalColor = ($1) * uColor;");
        const vertex = [
            "#version 300 es",
            "in vec2 aPosition;",
            "in vec2 aUV;",
            "out vec2 vUv;",
            "uniform mat3 uProjectionMatrix;",
            "uniform mat3 uWorldTransformMatrix;",
            "uniform mat3 uTransformMatrix;",
            "void main() {",
            "\tmat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;",
            "\tgl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);",
            "\tvUv = aUV;",
            "}"
        ].join("\n");
        return (cache[mode] = PIXI.GlProgram.from({ vertex, fragment, name: "reactor-upscale-" + mode,
            preferredVertexPrecision: "highp", preferredFragmentPrecision: "highp" }));
    },
    /**
     * The mesh that shows `slot` of `viewport`: the canvas covered, the
     * small target read upright (its first row is its bottom), the filter's
     * mode and sharpness read as it is drawn.
     */
    mesh(viewport, slot) {
        const mode = this.activeMode();
        const texture = viewport._pixiTexture("work:" + slot, () => viewport._workTarget(slot), false);
        const w = typeof Graphics !== "undefined" ? Graphics.width : viewport._width, h = typeof Graphics !== "undefined" ? Graphics.height : viewport._height;
        const geometry = new PIXI.MeshGeometry({
            positions: new Float32Array([0, 0, w, 0, w, h, 0, h]),
            uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3])
        });
        const uniforms = new PIXI.UniformGroup({ sharpness: { value: this.sharpness, type: "f32" } });
        const shader = new PIXI.Shader({ glProgram: this.pixiProgram(mode), resources: { source: texture.source, upscale: uniforms } });
        // The pass's texture rides along for the blend: premultiplied, as the sprite's was.
        const mesh = new PIXI.Mesh({ geometry, shader, texture });
        const owner = this, state = { slot, mode };
        mesh.onRender = function() {
            uniforms.uniforms.sharpness = owner.sharpness;
            const now = owner.activeMode();
            if (now !== state.mode) { state.mode = now; shader.glProgram = owner.pixiProgram(now); }
        };
        // Its quad and program state go with it (the program is kept for the next).
        const destroy = mesh.destroy;
        mesh.destroy = function(options) {
            destroy.call(this, options);
            geometry.destroy();
            shader.destroy(false);
        };
        return mesh;
    },
    /** `sharpness` for this draw only; 0 with "cas" at the same size is a plain copy. */
    draw(renderer, source, target, sharpness = this.sharpness) {
        const quad = this.quad();
        quad.material.uniforms.source.value = source.texture;
        quad.material.uniforms.sharpness.value = sharpness;
        const autoClear = renderer.autoClear;
        renderer.autoClear = false;
        try { renderer.setRenderTarget(target); renderer.render(quad.scene, quad.camera); }
        finally { renderer.autoClear = autoClear; }
    }
};

/**
 * A frame's reflections, before its draw: a face of the reflection capture
 * (from inside the nearest mirror-bright model, else the camera) and the
 * planar mirrors near the camera. The map's viewport and the battle room both
 * call this, so a model shines the same in either. Once a frame, after the
 * world matrices are current. `scale` is the share of the screen's size the
 * frame is drawn at (the view's render scale), 1 when left out. `withMirrors` false leaves the mirrors to
 * `prepareMirrors` (drawn on every refresh, `mirrorsFollowRefresh`).
 */
Reactor3D.prepareReflections = function(renderer, mapScene, scene, camera, scale, withMirrors = true) {
    if (!renderer || !mapScene || !scene || !camera) return;
    if (Reactor3D.WaterSight) Reactor3D.WaterSight.begin(camera);
    const reflections = Reactor3D.Reflections && Reactor3D.Reflections.enabled();
    // The capture and the mirrors draw lit materials before the frame's own draw, and PIXI
    // (between passes) unbound every texture unit behind three's back (`Shadows.unbindFrom`):
    // three must forget what it thinks is bound, or the shadow samplers meet empty units
    // ("mismatch between texture format and sampler type") and those draws are dropped.
    // Mirror finishes near the camera: the sharp planar pictures, the party in them.
    const mirrors = withMirrors && Reactor3D.Mirrors && mapScene.mirrorCandidates ? mapScene.mirrorCandidates(camera) : [];
    const F = Reactor3D.Reflections;
    if (reflections) F._frame++;
    // One face every UPDATES_PER_FACE updates once the cube is whole (characters stay in it, refreshed a little less
    // often on surfaces that blur them): the capture was ~2 ms of a 12 ms frame walking North Haven's square.
    const turn = !F._ready || !(F.UPDATES_PER_FACE > 1) || ((F._turn = (F._turn || 0) + 1) % F.UPDATES_PER_FACE) === 0;
    const wanted = reflections && !F.idle() && turn;
    // The update's face waits for a refresh with no update (`takeOwed`); one still owed from the last
    // update is drawn now. So each update draws at most one face, and on a screen faster than the
    // updates most faces fall on the refreshes that draw the world and nothing else.
    const capture = wanted && (!F.SPARE_REFRESH || !F._ready || F._owed !== null);
    if (wanted && F.SPARE_REFRESH && F._ready) {
        const owed = F._owedRecord || (F._owedRecord = { renderer: null, mapScene: null, scene: null, camera: null });
        owed.renderer = renderer; owed.mapScene = mapScene; owed.scene = scene; owed.camera = camera;
        F._owed = owed;
    } else if (!(reflections && !F.idle() && F.SPARE_REFRESH && F._ready)) F._owed = null;
    // Else an update between two faces (UPDATES_PER_FACE): the face owed stays owed. Dropped here, a screen that
    // refreshes once an update (60 Hz, or frames held to it) never drew a face again after the first six: the
    // reflection stood as it was taken on arrival, the faces of the first moments with it.
    if (capture || mirrors.length) renderer.resetState();
    if (capture) {
        const probe = mapScene.reflectionProbe ? mapScene.reflectionProbe(camera) : null;
        if (probe) F.update(renderer, scene, probe.position, probe.hidden, probe.toward, probe.radius, probe.reach);
    }
    if (withMirrors) Reactor3D.prepareMirrors(renderer, mapScene, scene, camera, scale, mirrors);
};

/**
 * The planar mirrors' pictures (`Mirrors.update`), from `camera` as it stands: the mirror finishes near it
 * (`candidates`, else asked of the map) and the party in them.
 */
Reactor3D.prepareMirrors = function(renderer, mapScene, scene, camera, scale, candidates) {
    if (!Reactor3D.Mirrors || !renderer || !mapScene || !scene || !camera) return;
    const mirrors = candidates || (mapScene.mirrorCandidates ? mapScene.mirrorCandidates(camera) : []);
    if (!candidates && mirrors.length) renderer.resetState();
    // Followers out of sight only for the eye stand in the mirrors (`mirrorOnlyHidden`), then step out again.
    const shown = mirrors.length && mapScene.mirrorOnlyHidden ? mapScene.mirrorOnlyHidden() : null;
    if (shown) for (const object of shown) object.visible = true;
    try {
        const crowd = mirrors.length && mapScene.mirrorHidden ? mapScene.mirrorHidden(camera) : null;
        // The characters' models, kept off the glass in the pictures (`Mirrors.clearOfGlass`).
        const bodies = mirrors.length && mapScene.mirrorBodies ? mapScene.mirrorBodies() : null;
        const needsSubject = mirrors.length > 0 && mirrors.some(m => !(m && m.userData && m.userData.rrMirrorPlane));
        Reactor3D.Mirrors.update(renderer, scene, camera, mirrors, crowd, needsSubject && mapScene.mirrorSubject ? mapScene.mirrorSubject() : null, scale, bodies);
    } finally { if (shown) for (const object of shown) object.visible = false; }
};

/**
 * A frame's shared work before its draw: the shadow rows, then the
 * reflections. The map's viewport and the battle room both call this.
 * `shadows` is false to skip the rows (a battle room that does not hold
 * them), or the options `Shadows.render` takes, plus `mapData`. `scale` as
 * `prepareReflections` takes it.
 */
Reactor3D.prepareWorldFrame = function(renderer, mapScene, scene, camera, shadows, scale) {
    // Chunks laid or taken away since the last frame, into their regions' draws (reactor_3d_world.js).
    if (Reactor3D.DrawBatches) Reactor3D.DrawBatches.flush(renderer);
    if (shadows !== false && mapScene.renderShadows) mapScene.renderShadows(renderer, (shadows && shadows.mapData) || null, shadows || undefined);
    Reactor3D.prepareReflections(renderer, mapScene, scene, camera, scale);
};

/**
 * Whether an update's shadow rows and reflections go to the refreshes after it (`SPREAD_UPDATE_WORK`): only while
 * the frames are paced and come at least twice an update, so there is a spare refresh to take them.
 */
Reactor3D.SPREAD_UPDATE_WORK = true;
/** Moving casters' shadows are drawn again on a refresh between updates that moved a model (Viewport.renderPass). */
Reactor3D.SHADOWS_FOLLOW_REFRESH = true;
Reactor3D.Viewport.prototype.shadowsFollowRefresh = function() {
    const pacing = typeof Graphics !== "undefined" ? Graphics.FramePacing : null;
    return Reactor3D.SHADOWS_FOLLOW_REFRESH && !!pacing && typeof pacing.movedNow === "function" && pacing.movedNow();
};
/**
 * The mirror pictures are drawn on every refresh while the frames are paced (each refresh then shows its own moment
 * between two updates, the view and the party moved to it), not once an update: drawn once an update, the
 * reflections stood still for a refresh or two while all else moved, and the party skipped and smeared across a
 * mirror wall as it walked (the Mirror Room at 144 Hz: 298 of 600 refreshes showed an older picture; owner,
 * 2026-11-25). Only while some mirror had a picture: a map with none asks nothing more.
 */
Reactor3D.MIRRORS_FOLLOW_REFRESH = true;
Reactor3D.Viewport.prototype.mirrorsFollowRefresh = function() {
    const pacing = typeof Graphics !== "undefined" ? Graphics.FramePacing : null, mirrors = Reactor3D.Mirrors;
    if (!(Reactor3D.MIRRORS_FOLLOW_REFRESH && !!pacing && !!pacing._active && !!mirrors && !!(mirrors.active || mirrors._chosen))) return false;
    // Skip redundant mirror re-renders on 120/144Hz spare refreshes when neither models nor camera moved.
    if (typeof pacing.movedNow === "function" && pacing.movedNow()) return true;
    const cam = this._camera;
    if (!cam) return true;
    const m = cam.matrixWorld && cam.matrixWorld.elements;
    if (!m) return true;
    const last = this._lastMirrorCam || (this._lastMirrorCam = new Float32Array(16));
    let changed = false;
    for (let i = 0; i < 16; i++) {
        if (Math.abs(last[i] - m[i]) > 1e-5) { changed = true; break; }
    }
    if (changed) { for (let i = 0; i < 16; i++) last[i] = m[i]; }
    return changed;
};
Reactor3D.Viewport.prototype.spreadsUpdateWork = function() {
    const pacing = typeof Graphics !== "undefined" ? Graphics.FramePacing : null;
    return Reactor3D.SPREAD_UPDATE_WORK && !!pacing && !!pacing._active && pacing.ratio() >= 2;
};

/** Work an earlier update left for spare refreshes, done now (a new update came first, or the view is torn down). */
Reactor3D.Viewport.prototype.runOwedWork = function(mapScene) {
    const owed = this._owedWork;
    this._owedWork = null;
    // Not what was owed for another map's scene (`mapScene` is the one about to be drawn): that scene may be gone, and
    // its light and capture are nobody's now.
    if (owed && mapScene !== undefined && this._owedScene !== mapScene) return;
    if (owed) for (const work of owed) work();
};

/**
 * Draw one pass on its own, over a cleared canvas.
 *
 * The two passes sandwich the character sprites: the ground goes down, PIXI
 * draws the characters, and then the star-flagged tiles go over them. Both come
 * off the same canvas, one after the other, so this costs a second draw and a
 * second upload rather than a second WebGL context.
 */
Reactor3D.Viewport.prototype.renderPass = function(mapScene, which, slot) {
    if (!mapScene || !mapScene.setPass) return this.render(slot);
    if (Reactor3D.EffekseerScene) Reactor3D.EffekseerScene.setPass("none");
    // World matrices once a frame, not once a pass. three recomposes every
    // object's matrix inside `render`, and a map with two or three passes
    // paid for the whole graph — every bone of every skinned model
    // included — two or three times over. Everything that moves has been
    // synced by the time the first pass is asked for.
    const scene = mapScene.scene ? mapScene.scene() : null;
    const frame = typeof Graphics !== "undefined" ? Graphics.frameCount : -1;
    const skel = Reactor3D.SkeletonUpdates;
    const runPass = () => {
    if (scene) {
        if (scene.matrixWorldAutoUpdate !== false) scene.matrixWorldAutoUpdate = false;
        const map = typeof $dataMap !== "undefined" ? $dataMap : null, scale = this.upscaled() ? this._scale : 1;
        if (this._matrixFrame !== frame) {
            this._matrixFrame = frame;
            if (typeof Graphics !== "undefined") this._spareRefresh = Graphics.refreshCount;
            // Work an update left owed and no spare refresh took: done now, before this update's own.
            this.runOwedWork(mapScene);
            scene.updateMatrixWorld();
            // (Recomputing only the matrices that moved was measured twice, 2026-11-10: nothing gained, even in a crowd of
            // 120 walked joint by joint: nearly every joint does move, and the check costs what the work does.)
            // A scene new to this view (the first frame of a map, or of one crossed into) draws its shadows and
            // reflections in its own frame: put off a refresh, that frame took the shadows laid for the map before.
            const freshScene = this._spreadScene !== mapScene;
            this._spreadScene = mapScene;
            this._owedScene = mapScene;
            if (!freshScene && this.spreadsUpdateWork()) {
                // A screen faster than the game's 60: the shadow rows and the reflections go to the refreshes
                // between this update and the next, one each, so the frame carrying the update costs what the
                // others do. Seen a refresh later (2 to 8 ms), they show the same moment.
                if (Reactor3D.DrawBatches) Reactor3D.DrawBatches.flush(this._renderer);
                // (Made here, where they are owed: not for every pass of every refresh.)
                const shadowWork = () => {
                    // The shadow maps, while every group is still visible, then the map's still lights from the volume
                    // (after the rows are chosen).
                    if (mapScene.renderShadows) mapScene.renderShadows(this._renderer, null, undefined);
                    if (Reactor3D.LightVolume) Reactor3D.LightVolume.frame(this._renderer, mapScene, map);
                };
                // The mirrors, when they follow every refresh, are this refresh's own (below), not owed work.
                const follow = this.mirrorsFollowRefresh();
                const reflectionWork = () => Reactor3D.prepareReflections(this._renderer, mapScene, scene, this._camera, scale, !follow);
                shadowWork.shadows = true;
                this._owedWork = [shadowWork, reflectionWork]; if (typeof Graphics !== "undefined" && Graphics.FramePacing && Graphics.FramePacing.movedNow && Graphics.FramePacing.movedNow()) { shadowWork(); this._owedWork.shift(); }
                if (follow) Reactor3D.prepareMirrors(this._renderer, mapScene, scene, this._camera, scale);
            } else {
                Reactor3D.prepareWorldFrame(this._renderer, mapScene, scene, this._camera, undefined, scale);
                if (Reactor3D.LightVolume) Reactor3D.LightVolume.frame(this._renderer, mapScene, map);
            }
        } else if (typeof Graphics !== "undefined" && this._spareRefresh !== Graphics.refreshCount) {
            // A refresh with no update: the next piece of work the last update left, else a reflection face.
            this._spareRefresh = Graphics.refreshCount;
            const owed = this._owedWork && this._owedWork.length ? this._owedWork.shift() : null;
            if (owed) owed();
            else if (Reactor3D.Reflections) Reactor3D.Reflections.takeOwed(this._renderer, mapScene, scene);
            // The mirrors at this refresh's moment (`mirrorsFollowRefresh`).
            if (this.mirrorsFollowRefresh()) Reactor3D.prepareMirrors(this._renderer, mapScene, scene, this._camera, this.upscaled() ? this._scale : 1);
            // The moving casters' shadows follow the models this refresh moved (Graphics.FramePacing.swapPoses):
            // drawn once an update, a ridden motorcycle's shadow stood behind it and caught up, by more the faster
            // it went. The shadow pass redraws only what moved past SHADOW_DYNAMIC_MOVE; the still half stands.
            if (!(owed && owed.shadows) && this.shadowsFollowRefresh() && mapScene.renderShadows) mapScene.renderShadows(this._renderer, null, undefined);
        }
    }
    // The far side of each custom opening in sight, from there (once a refresh, the whole scene still shown).
    if (scene && Reactor3D.Openings && Reactor3D.Openings.prepareViews) {
        try { Reactor3D.Openings.prepareViews(this._renderer, mapScene, scene, this._camera); }
        catch (error) { if (!this._viewWarned) { this._viewWarned = true; console.warn("Reactor3D: the view through an opening could not be drawn.", error); } }
    }
    mapScene.setPass(which);
    // Anchored effects belong with the world's depth, not over the overlay.
    if (Reactor3D.EffekseerScene) Reactor3D.EffekseerScene.setPass(which);
    const empty = this.render(slot);
    if (Reactor3D.EffekseerScene) Reactor3D.EffekseerScene.setPass("none");
    mapScene.setPass("all");
    (this._slotDrawn || (this._slotDrawn = {}))[slot] = frame;
    return empty === true;
    };
    return skel && skel.enabled && skel.MAIN_EPOCH ? skel.still(runPass) : runPass();
};

/** The update (Graphics.frameCount) a pass's target was last drawn on; undefined when never. */
Reactor3D.Viewport.prototype.drawnAt = function(slot) {
    return this._slotDrawn ? this._slotDrawn[slot] : undefined;
};

Reactor3D.Viewport.prototype.setVisible = function(visible) {
    if (!this._canvas) return;
    this._canvas.style.display = visible ? "block" : "none";
};

/**
 * Stop showing the 3D canvas on its own and let PIXI draw it instead.
 *
 * Stacked canvases put the 3D ground outside the PIXI scene, and everything a
 * game draws *over* the map assumes the map is in that scene: a fog or a
 * lighting overlay set to MULTIPLY has nothing to multiply against, so it
 * composites as a flat wash — which is why fog reads heavier in 3D than in 2D —
 * and the screen tone, which is a filter on the spriteset, never reaches the
 * ground at all.
 *
 * Rendering is unaffected by the canvas being hidden: a WebGL context draws
 * into its buffer whether or not the element is laid out.
 */
Reactor3D.Viewport.prototype.detachFromPage = function() {
    if (this._canvas) this._canvas.style.display = "none";
    this._detached = true;
};

//-----------------------------------------------------------------------------
// Reactor3D.Geometry
//
// Tile addressing and mesh building. Deliberately free of THREE and the DOM:
// it takes map data and returns typed arrays, which is what lets the part where
// correctness actually matters — which sheet a tile comes from, and which
// pixels of it — be verified in the ordinary test suite rather than by looking
// at a viewport. A test pins that independence, so reaching for either from in
// here fails rather than eroding the boundary quietly.
//
// The addressing must agree exactly with the 2D renderer in reactor_core_display.js. If
// it drifts, a tile shows one image in 2D and another in 3D, which is miserable
// to chase visually. `sheetRectFor` is the single place that resolves it.
//
// World space: one tile is one unit on X (east) and Z (south); one elevation
// step is one unit on Y (up), so a grid coordinate maps to a world position
// without arithmetic.

Reactor3D.Geometry = {};

Reactor3D.Geometry.bands = function() {
    const T = typeof Tilemap !== "undefined" ? Tilemap : null;
    return {
        A5: T ? T.TILE_ID_A5 : 1536,
        A1: T ? T.TILE_ID_A1 : 2048,
        A2: T ? T.TILE_ID_A2 : 2816,
        A3: T ? T.TILE_ID_A3 : 4352,
        A4: T ? T.TILE_ID_A4 : 5888,
        MAX: T ? T.TILE_ID_MAX : 8192
    };
};

/**
 * Where a tile's pixels live: which sheet, and the rectangle within it.
 *
 * Returns null for an empty or out-of-range id. Autotiles resolve to their
 * whole-tile source rect here; `autotileQuads` splits them into the four
 * quadrants the shape table actually selects.
 */
Reactor3D.Geometry.sheetRectFor = function(tileId, tileSize) {
    const size = tileSize || 48;
    const band = this.bands();
    if (!Number.isFinite(tileId) || tileId <= 0 || tileId >= band.MAX) return null;

    // A5 and B-G are plain grids. This is the same expression the 2D renderer
    // uses (Tilemap._addNormalTile), including the two-half split that puts
    // ids 128-255 of a sheet in its right-hand columns.
    if (tileId < band.A5) {
        const setNumber = 5 + Math.floor(tileId / 256);
        const local = tileId % 256;
        return {
            setNumber,
            sx: ((Math.floor(local / 128) % 2) * 8 + (local % 8)) * size,
            sy: (Math.floor((local % 256) / 8) % 16) * size,
            width: size,
            height: size
        };
    }
    if (tileId < band.A1) {
        // A5: a plain 8-wide grid, unlike every other A sheet.
        const local = tileId - band.A5;
        return {
            setNumber: 4,
            sx: (local % 8) * size,
            sy: Math.floor(local / 8) * size,
            width: size,
            height: size
        };
    }

    const kind = Math.floor((tileId - band.A1) / 48);
    const tx = kind % 8;
    const ty = Math.floor(kind / 8);
    if (tileId < band.A2) return { setNumber: 0, sx: tx * size, sy: ty * size, width: size, height: size, autotile: true, kind };
    if (tileId < band.A3) return { setNumber: 1, sx: tx * size, sy: (ty - 2) * size, width: size, height: size, autotile: true, kind };
    if (tileId < band.A4) return { setNumber: 2, sx: tx * size, sy: (ty - 6) * size, width: size, height: size, autotile: true, kind };
    return { setNumber: 3, sx: tx * size, sy: (ty - 10) * size, width: size, height: size, autotile: true, kind };
};

/**
 * The topmost drawable tile in a cell.
 *
 * The 3D ground takes one texture per cell, so the upper planes win the way
 * they do on screen in 2D — layer 3 over 2 over 1 over 0.
 */
/**
 * The shape tables the 2D renderer uses to cut an autotile into quadrants.
 *
 * Read from `Tilemap` rather than copied, so the two cannot drift; tests inject
 * them instead, which is what keeps this section free of the corescript.
 * Returns null when they are unavailable, and the caller then falls back to the
 * whole-tile rect rather than drawing nothing.
 */
/**
 * MZ's autotile shape tables, copied from the corescript.
 *
 * The geometry builder reads these from the global `Tilemap` when a game is
 * running, but nothing else that draws a map has one: the editor viewport and
 * the offline preview renderer both load this file on its own. Without a table
 * every autotile silently fell back to a whole-tile blit of its block's corner,
 * so a seamless field of grass rendered as a grid of bordered squares. A test
 * pins this copy against `reactor_core_display.js`.
 */
Reactor3D.Geometry.FLOOR_AUTOTILE_TABLE = [
    [[2,4],[1,4],[2,3],[1,3]], [[2,0],[1,4],[2,3],[1,3]], [[2,4],[3,0],[2,3],[1,3]], [[2,0],[3,0],[2,3],[1,3]],
    [[2,4],[1,4],[2,3],[3,1]], [[2,0],[1,4],[2,3],[3,1]], [[2,4],[3,0],[2,3],[3,1]], [[2,0],[3,0],[2,3],[3,1]],
    [[2,4],[1,4],[2,1],[1,3]], [[2,0],[1,4],[2,1],[1,3]], [[2,4],[3,0],[2,1],[1,3]], [[2,0],[3,0],[2,1],[1,3]],
    [[2,4],[1,4],[2,1],[3,1]], [[2,0],[1,4],[2,1],[3,1]], [[2,4],[3,0],[2,1],[3,1]], [[2,0],[3,0],[2,1],[3,1]],
    [[0,4],[1,4],[0,3],[1,3]], [[0,4],[3,0],[0,3],[1,3]], [[0,4],[1,4],[0,3],[3,1]], [[0,4],[3,0],[0,3],[3,1]],
    [[2,2],[1,2],[2,3],[1,3]], [[2,2],[1,2],[2,3],[3,1]], [[2,2],[1,2],[2,1],[1,3]], [[2,2],[1,2],[2,1],[3,1]],
    [[2,4],[3,4],[2,3],[3,3]], [[2,4],[3,4],[2,1],[3,3]], [[2,0],[3,4],[2,3],[3,3]], [[2,0],[3,4],[2,1],[3,3]],
    [[2,4],[1,4],[2,5],[1,5]], [[2,0],[1,4],[2,5],[1,5]], [[2,4],[3,0],[2,5],[1,5]], [[2,0],[3,0],[2,5],[1,5]],
    [[0,4],[3,4],[0,3],[3,3]], [[2,2],[1,2],[2,5],[1,5]], [[0,2],[1,2],[0,3],[1,3]], [[0,2],[1,2],[0,3],[3,1]],
    [[2,2],[3,2],[2,3],[3,3]], [[2,2],[3,2],[2,1],[3,3]], [[2,4],[3,4],[2,5],[3,5]], [[2,0],[3,4],[2,5],[3,5]],
    [[0,4],[1,4],[0,5],[1,5]], [[0,4],[3,0],[0,5],[1,5]], [[0,2],[3,2],[0,3],[3,3]], [[0,2],[1,2],[0,5],[1,5]],
    [[0,4],[3,4],[0,5],[3,5]], [[2,2],[3,2],[2,5],[3,5]], [[0,2],[3,2],[0,5],[3,5]], [[0,0],[1,0],[0,1],[1,1]]
];

Reactor3D.Geometry.WALL_AUTOTILE_TABLE = [
    [[2,2],[1,2],[2,1],[1,1]], [[0,2],[1,2],[0,1],[1,1]], [[2,0],[1,0],[2,1],[1,1]], [[0,0],[1,0],[0,1],[1,1]],
    [[2,2],[3,2],[2,1],[3,1]], [[0,2],[3,2],[0,1],[3,1]], [[2,0],[3,0],[2,1],[3,1]], [[0,0],[3,0],[0,1],[3,1]],
    [[2,2],[1,2],[2,3],[1,3]], [[0,2],[1,2],[0,3],[1,3]], [[2,0],[1,0],[2,3],[1,3]], [[0,0],[1,0],[0,3],[1,3]],
    [[2,2],[3,2],[2,3],[3,3]], [[0,2],[3,2],[0,3],[3,3]], [[2,0],[3,0],[2,3],[3,3]], [[0,0],[3,0],[0,3],[3,3]]
];

Reactor3D.Geometry.WATERFALL_AUTOTILE_TABLE = [
    [[2,0],[1,0],[2,1],[1,1]], [[0,0],[1,0],[0,1],[1,1]],
    [[2,0],[3,0],[2,1],[3,1]], [[0,0],[3,0],[0,1],[3,1]]
];

/*
 * A wall autotile's shape is an exposed-edge mask.
 *
 * `WALL_AUTOTILE_TABLE` has sixteen entries because a wall shape is decided by
 * four neighbours, one bit each — set when the neighbour is *absent*, so the
 * edge shows. Every wall tile on every map already carries this, which is what
 * makes a wall's geometry derivable rather than something to author.
 *
 * The names are the map directions the editor computes them from
 * (`calculateWallAutotileShape`); on a vertical face in 3D they read as the
 * four edges of that face, west/east being its left and right *as seen from
 * outside* and north/south its top and bottom.
 */
Reactor3D.Geometry.WALL_CAP_WEST = 1;
Reactor3D.Geometry.WALL_CAP_NORTH = 2;
Reactor3D.Geometry.WALL_CAP_EAST = 4;
Reactor3D.Geometry.WALL_CAP_SOUTH = 8;

/**
 * Whether a tile id is one of the sixteen-shape wall autotiles.
 *
 * A3 is walls throughout. A4 alternates roof rows and wall rows, eight kinds to
 * a row, odd rows being walls. Mirrors `MapEditor.isWallAutotile`; a test pins
 * the two together.
 */
Reactor3D.Geometry.isWallAutotile = function(tileId) {
    const band = this.bands();
    if (!Number.isFinite(tileId)) return false;
    if (tileId >= band.A3 && tileId < band.A4) return true;
    if (tileId >= band.A4 && tileId < band.MAX) {
        const kind = Math.floor((tileId - band.A4) / 48);
        return Math.floor(kind / 8) % 2 === 1;
    }
    return false;
};

/** The base id of a tile's autotile kind — its shape 0. */
Reactor3D.Geometry.autotileBase = function(tileId) {
    const band = this.bands();
    if (tileId < band.A1 || tileId >= band.MAX) return tileId;
    return band.A1 + Math.floor((tileId - band.A1) / 48) * 48;
};

/**
 * The shape a wall face should use, from which of its own edges are exposed.
 *
 * The shape stored in the map answers a two-dimensional question — which cells
 * beside this one hold the same wall — and a face in three dimensions is asking
 * a different one: where does *this side of the mass* end. Reusing the stored
 * shape put a wall's left-hand end cap on its north face as well, because in
 * plan those are the same edge.
 */
Reactor3D.Geometry.wallFaceShape = function(edges) {
    return (edges.left ? this.WALL_CAP_WEST : 0)
        + (edges.top ? this.WALL_CAP_NORTH : 0)
        + (edges.right ? this.WALL_CAP_EAST : 0)
        + (edges.bottom ? this.WALL_CAP_SOUTH : 0);
};

/**
 * The roof a wall kind is drawn with, where the sheet layout guarantees one.
 *
 * A4 alternates roof rows and wall rows, eight kinds to a row, so the roof for
 * a wall is the kind directly above it — one row, eight kinds, back. That
 * pairing is a property of the format rather than of any particular tileset,
 * so it needs no authoring. A3 is walls throughout and has no roof to pair
 * with; those have to be named in the classification file.
 *
 * Returns 0 when there is nothing derivable.
 */
Reactor3D.Geometry.roofForWall = function(tileId) {
    const band = this.bands();
    if (!Number.isFinite(tileId) || tileId < band.A4 || tileId >= band.MAX) return 0;
    const kind = Math.floor((tileId - band.A4) / 48);
    if (Math.floor(kind / 8) % 2 !== 1) return 0;
    return band.A4 + (kind - 8) * 48;
};

/*
 * A panel: something with a front.
 *
 * A gate, a door, a signpost or a shopfront is drawn as a front elevation and
 * belongs to a direction. Turned into a camera-facing cut-out it swings to
 * follow the viewer, so a gate you were walking through turns to face you —
 * correct for a bush, absurd for anything built.
 *
 * A fixed plane was the obvious answer and was tried before: it vanishes
 * edge-on, which is why it was abandoned for billboards. It vanishes because it
 * has no thickness. With one, edge-on reads as a gate seen from the side, which
 * is what it should look like.
 */
Reactor3D.Geometry.PANEL_THICKNESS = 0.12;

/** How wide a strip of the art the thin edges are cut from, in pixels. */
Reactor3D.Geometry.PANEL_EDGE_PIXELS = 3;

/**
 * How far inside its own rectangle a quad samples, in texels.
 *
 * Tiles live shoulder to shoulder on a shared sheet, so a quad's edge is also
 * its neighbour's. Sampled exactly on that boundary the rasteriser is entitled
 * to either side of it, and at the far edge of a tile it takes the wrong one:
 * every tile picks up a thread of whatever is next to it on the sheet, and a
 * 3D map is ruled with a fine grid of lines that follow the tile boundaries.
 *
 * The 2D tilemap never shows this because it blits whole rectangles rather than
 * sampling a texture across a projected quad — which is why the same map is
 * clean in 2D and ruled in 3D, and why this cannot be fixed in the art.
 *
 * Half a texel in from every side is the standard correction and is what mz3d
 * exposes as its `edgefix` parameter, at the same default. It costs half a
 * texel of the tile's outermost row, which at nearest filtering is invisible:
 * the sample still lands inside the same texel it always did.
 */
Reactor3D.Geometry.UV_INSET_TEXELS = 0.5;

/**
 * A rectangle of a sheet as texture coordinates, inset against bleed.
 *
 * Image space counts down from the top and texture space counts up, so V is
 * flipped here and callers never deal with it.
 */
/**
 * Stop a quad sampling outside its own tile, at any distance.
 *
 * The half-texel inset in `uvRect` fixes the boundary case: it moves the
 * sample off the fence between two tiles. It cannot fix the *far* case. Zoomed
 * out, one screen pixel covers many texels, and the GPU picks one from
 * somewhere in that footprint — which at the edge of a tile is somewhere in the
 * next tile along. The inset would have to grow with the zoom, and the zoom is
 * not a constant.
 *
 * So the rule is stated where it can be enforced exactly: every vertex carries
 * the rectangle of the sheet its quad is entitled to, and the fragment shader
 * clamps to it before sampling. View-independent, and correct at every zoom by
 * construction rather than by choosing a big enough number.
 *
 * Mipmaps are not the answer here and would make it worse: a mip level of an
 * unpadded atlas is built by averaging across tile boundaries, so the bleeding
 * is baked into the texture rather than merely sampled from it.
 *
 * Composed rather than assigned, because the billboard material already has an
 * `onBeforeCompile` building its quad in the vertex shader.
 */
Reactor3D.clampToTile = function(material, cacheKey) {
    if (!material || material.__reactorUvClamped) return material;
    const earlier = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        // Injected at `void main`, not at a chunk. The billboard material's own
        // patch *replaces* `#include <begin_vertex>` with the code that builds
        // its quad, so a second patch anchored there finds nothing to replace
        // and silently does nothing — leaving `vUvBounds` unwritten, which
        // clamps every sample to a zero-sized rectangle. Every cut-out on the
        // map became one transparent texel, and no shader failed to compile.
        Reactor3D.MipBias.install();
        shader.vertexShader = "attribute vec4 uvBounds;\nvarying vec4 vUvBounds;\n"
            + shader.vertexShader.replace(
                "void main() {",
                "void main() {\n\tvUvBounds = uvBounds;"
            );
        // The chunk as three.js writes it, with the sample clamped. Replaced
        // whole rather than patched, because `vMapUv` is a varying and a
        // fragment shader may not assign to one.
        shader.fragmentShader = "varying vec4 vUvBounds;\n"
            + shader.fragmentShader.replace(
                "#include <map_fragment>",
                [
                    "#ifdef USE_MAP",
                    "	vec4 sampledDiffuseColor = texture2D( map, clamp( vMapUv, vUvBounds.xy, vUvBounds.zw ), rrMipBias );",
                    "	#ifdef DECODE_VIDEO_TEXTURE",
                    "		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );",
                    "	#endif",
                    "	diffuseColor *= sampledDiffuseColor;",
                    "#endif"
                ].join("\n")
            );
    };
    material.__reactorUvClamped = true;
    // three.js keys its program cache on the material's own properties and
    // cannot see injected code, so without this every material compiles its own
    // program — and with a shared key, two materials that inject *different*
    // code would share one.
    material.customProgramCacheKey = () => cacheKey;
    return material;
};

Reactor3D.Geometry.uvRect = function(rect, size) {
    // Never past the middle: a panel's edge strip is three pixels wide and a
    // sliver narrower than two texels would otherwise invert.
    const insetX = Math.min(this.UV_INSET_TEXELS, Math.max(0, rect.width / 2 - 0.01));
    const insetY = Math.min(this.UV_INSET_TEXELS, Math.max(0, rect.height / 2 - 0.01));
    return {
        u0: (rect.sx + insetX) / size.width,
        u1: (rect.sx + rect.width - insetX) / size.width,
        v0: 1 - (rect.sy + rect.height - insetY) / size.height,
        v1: 1 - (rect.sy + insetY) / size.height
    };
};

/**
 * How deep a wall is, in tiles.
 *
 * A wall used to be a single plane on the southern face of its run, which is
 * right from the front and nothing at all from the side: walk round a shop and
 * its front thinned to a line and vanished, because that is what a plane seen
 * edge-on does. 2D never draws a building's sides, so there is no art for them
 * — but the wall's own art is a better answer than a hole, and it is the one an
 * author would reach for.
 *
 * A whole tile rather than a sliver. The rows north of the footing are already
 * spoken for as the wall's *height*, so nothing is drawn in the depth this
 * occupies and it can be as deep as it needs to read as solid; a panel's 0.12
 * is thin because a gate genuinely is.
 */
Reactor3D.Geometry.WALL_THICKNESS = 1;

/**
 * Which way a panel faces, from what is solid around it.
 *
 * Nothing is authored here. A gate set into a wall faces the way the wall
 * faces, and a wall is solid ground on both sides of the opening — so a gap in
 * an east-west run faces south, and a gap in a north-south run faces east. A
 * panel with solid on one side only turns its back to it. With nothing to go
 * on it faces south, which is the direction RPG Maker art is drawn from.
 *
 * `solidAt(dx, dy)` says whether a neighbour is built up.
 */
Reactor3D.Geometry.panelFacing = function(solidAt) {
    const north = !!solidAt(0, -1), south = !!solidAt(0, 1);
    const east = !!solidAt(1, 0), west = !!solidAt(-1, 0);
    if (east && west && !north && !south) return "south";
    if (north && south && !east && !west) return "east";
    if (east && !west) return "west";
    if (west && !east) return "east";
    if (north && !south) return "south";
    if (south && !north) return "north";
    return "south";
};

/** The outward normal of a facing, in map axes. */
Reactor3D.Geometry.FACING_NORMALS = {
    south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0]
};

/**
 * The 48-shape a floor autotile takes, from which of its eight neighbours
 * carry the same thing.
 *
 * `same(dx, dy)` answers for one neighbour. This mirrors
 * `MapEditor.calculateAutotileShape` exactly — a test drives both over every
 * neighbourhood and compares — because a roof laid on top of a mass has to
 * choose its corners the way the same roof painted flat would, or the two
 * disagree wherever a building meets its own roof.
 */
Reactor3D.Geometry.floorShapeFrom = function(same) {
    const at = (dx, dy) => !!same(dx, dy);
    let pattern = 0;
    if (at(0, -1)) pattern |= 1;
    if (at(1, 0)) pattern |= 2;
    if (at(0, 1)) pattern |= 4;
    if (at(-1, 0)) pattern |= 8;

    // Surrounded on all four sides: the shape is which diagonals are missing.
    if (pattern === 0b1111) {
        return (at(-1, -1) ? 0 : 1) + (at(1, -1) ? 0 : 2)
            + (at(1, 1) ? 0 : 4) + (at(-1, 1) ? 0 : 8);
    }
    // Three sides: an edge, refined by the diagonals along it.
    if (pattern === 0b1110) return 20 + (at(1, 1) ? 0 : 1) + (at(-1, 1) ? 0 : 2);
    if (pattern === 0b0111) return 16 + (at(1, -1) ? 0 : 1) + (at(1, 1) ? 0 : 2);
    if (pattern === 0b1101) return 24 + (at(-1, 1) ? 0 : 1) + (at(-1, -1) ? 0 : 2);
    if (pattern === 0b1011) return 28 + (at(-1, -1) ? 0 : 1) + (at(1, -1) ? 0 : 2);
    // Two adjacent sides: a corner, inner or outer by its diagonal.
    if (pattern === 0b0110) return at(1, 1) ? 34 : 35;
    if (pattern === 0b1100) return at(-1, 1) ? 36 : 37;
    if (pattern === 0b0011) return at(1, -1) ? 40 : 41;
    if (pattern === 0b1001) return at(-1, -1) ? 38 : 39;

    const strips = {
        0: 46,                                  // isolated
        0b1010: 33, 0b0101: 32,                 // through strips
        0b0001: 44, 0b0010: 43, 0b0100: 42, 0b1000: 45   // strip ends
    };
    return strips[pattern] === undefined ? 46 : strips[pattern];
};

/**
 * The shape tables to build with.
 *
 * A running game's `Tilemap` wins, so a plugin that replaces the tables still
 * governs what the 3D view draws; otherwise the copy above is used. Returning
 * null here is what produced the corner-blit bug, so it no longer can.
 */
Reactor3D.Geometry.autotileTables = function(options) {
    if (options && options.tables) return options.tables;
    const T = typeof Tilemap !== "undefined" ? Tilemap : null;
    if (T && T.FLOOR_AUTOTILE_TABLE) {
        return {
            floor: T.FLOOR_AUTOTILE_TABLE,
            wall: T.WALL_AUTOTILE_TABLE,
            waterfall: T.WATERFALL_AUTOTILE_TABLE
        };
    }
    return {
        floor: this.FLOOR_AUTOTILE_TABLE,
        wall: this.WALL_AUTOTILE_TABLE,
        waterfall: this.WATERFALL_AUTOTILE_TABLE
    };
};

/**
 * Cut an autotile into the four quadrants its shape selects.
 *
 * An autotile is not one picture: its 48 shapes each pick four 24x24 corners out
 * of the sheet, which is how a single kind renders every combination of
 * neighbours. Drawing the whole-tile rect instead gives the unmistakable look of
 * a map where every grass tile is the same wrong patch, so the ground takes four
 * half-size quads per cell here rather than one.
 *
 * `qx`/`qy` place each quadrant within the cell: 0 is west/north, 1 is
 * east/south, matching the 2D renderer's `i % 2` and `floor(i / 2)`.
 *
 * A1 water sits on animation frame 0. Scrolling water and waterfalls need the
 * frame swapped per tick, which is a later concern than getting the shape right.
 */
Reactor3D.Geometry.autotileQuads = function(tileId, tileSize, tables) {
    if (!tables) return null;
    const band = this.bands();
    const size = tileSize || 48;
    const kind = Math.floor((tileId - band.A1) / 48);
    const shape = (tileId - band.A1) % 48;
    const tx = kind % 8;
    const ty = Math.floor(kind / 8);

    let setNumber = 0;
    let bx = 0;
    let by = 0;
    let table = tables.floor;
    // Pixels this tile's UVs move per animation step; 0 means it never moves.
    let animU = 0;
    let animV = 0;

    if (tileId < band.A2) {
        // A1. The first four kinds are the fixed water and rock cells; the rest
        // pair a still surface with a waterfall on odd kinds.
        setNumber = 0;
        // A1 is the animated sheet. The frames sit side by side in the same
        // block — the still surface shifts two tiles east per frame, a
        // waterfall one tile south — so a quad can be animated by sliding its
        // UVs rather than rebuilt. `animU`/`animV` record that stride in
        // pixels; everything else stays zero and never moves.
        if (kind === 0) { bx = 0; by = 0; animU = size * 2; }
        else if (kind === 1) { bx = 0; by = 3; animU = size * 2; }
        else if (kind === 2) { bx = 6; by = 0; }
        else if (kind === 3) { bx = 6; by = 3; }
        else {
            bx = Math.floor(tx / 4) * 8;
            by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
            if (kind % 2 !== 0) {
                bx += 6;
                table = tables.waterfall || tables.floor;
                animV = size;
            } else {
                animU = size * 2;
            }
        }
    } else if (tileId < band.A3) {
        setNumber = 1;
        bx = tx * 2;
        by = (ty - 2) * 3;
    } else if (tileId < band.A4) {
        setNumber = 2;
        bx = tx * 2;
        by = (ty - 6) * 2;
        table = tables.wall;
    } else {
        setNumber = 3;
        bx = tx * 2;
        by = Math.floor((ty - 10) * 2.5 + (ty % 2 === 1 ? 0.5 : 0));
        if (ty % 2 === 1) table = tables.wall;
    }

    // The waterfall table only defines four shapes, so a kind whose shape falls
    // outside its table has no quadrants; the caller falls back rather than
    // indexing past the end.
    const entry = table && table[shape];
    if (!entry) return null;

    const half = size / 2;
    return entry.map((pair, i) => ({
        setNumber,
        sx: (bx * 2 + pair[0]) * half,
        sy: (by * 2 + pair[1]) * half,
        width: half,
        height: half,
        qx: i % 2,
        qy: Math.floor(i / 2),
        animU,
        animV
    }));
};

/**
 * How far each stacked ground layer is lifted above the one below.
 *
 * Enough for the depth buffer to keep them apart, far too little to see: a
 * tile is one unit wide, so this is a thousandth of a tile.
 */
Reactor3D.Geometry.LAYER_LIFT = 0.001;


Reactor3D.Geometry.topTileAt = function(mapData, x, y, isUpright) {
    if (!mapData || !Array.isArray(mapData.data)) return 0;
    const { width, height } = mapData;
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    const plane = width * height;
    for (let z = 3; z >= 0; z--) {
        const tileId = mapData.data[z * plane + y * width + x] || 0;
        if (tileId <= 0) continue;
        // An upright tile is an object standing on the ground, not the ground
        // itself, so it cannot supply the surface texture.
        if (isUpright && isUpright(tileId)) continue;
        return tileId;
    }
    return 0;
};

/**
 * Every ground tile in a cell, bottom layer first.
 *
 * A cell holds up to four tiles and the 2D renderer composites all of them —
 * a floor, a decal over it, a puddle over that. Taking only the topmost one
 * showed the decal alone with nothing underneath, which is not the map the
 * author drew.
 */
/**
 * The floor a facade is standing on.
 *
 * Walks south from the run — the direction the building faces, so the first
 * floor found is the street in front of it — then north if the whole southern
 * column is built up, then along the run's own row. A dense city block can be
 * buildings all the way to the map edge in one direction, and any of those
 * misses left the footprint as a hole through to the sky.
 */
Reactor3D.Geometry.nearestGround = function(mapData, run, isUpright) {
    const { width, height } = mapData;
    // The bottom of the stack, not the top: the lowest layer is the floor,
    // while the top is often a decoration drawn over it. Taking the top filled
    // a building's footprint with a see-through overlay, which alpha-tests away
    // to nothing and leaves the hole it was meant to close.
    const surfaceOf = (x, y) => {
        const stack = this.groundStackAt(mapData, x, y, isUpright);
        return stack.length ? stack[0] : 0;
    };

    for (let y = run.southY + 1; y < height; y++) {
        const found = surfaceOf(run.x, y);
        if (found) return found;
    }
    for (let y = run.northY - 1; y >= 0; y--) {
        const found = surfaceOf(run.x, y);
        if (found) return found;
    }
    for (let step = 1; step < width; step++) {
        const west = run.x - step >= 0 ? surfaceOf(run.x - step, run.southY) : 0;
        if (west) return west;
        const east = run.x + step < width ? surfaceOf(run.x + step, run.southY) : 0;
        if (east) return east;
    }
    return 0;
};

Reactor3D.Geometry.groundLayersAt = function(mapData, x, y, isUpright) {
    if (!mapData || !Array.isArray(mapData.data)) return [];
    const { width, height } = mapData;
    if (x < 0 || y < 0 || x >= width || y >= height) return [];
    const plane = width * height;
    const stack = [];
    for (let z = 0; z <= 3; z++) {
        const tileId = mapData.data[z * plane + y * width + x] || 0;
        if (tileId <= 0) continue;
        if (isUpright && isUpright(tileId)) continue;
        stack.push({ tileId, layer: z });
    }
    return stack;
};

Reactor3D.Geometry.groundStackAt = function(mapData, x, y, isUpright) {
    return this.groundLayersAt(mapData, x, y, isUpright).map(entry => entry.tileId);
};

/** The upright tile in a cell, if any — the topmost one wins. */
/**
 * Every standing tile in one cell, lowest layer first.
 *
 * A cell holds four tile planes and more than one of them can be standing art:
 * a plate set down on a column occupies the same square as the column, exactly
 * as it does in 2D, where both are drawn one over the other. Taking only the
 * topmost — which is what asking for *the* upright tile does — silently threw
 * the other away, so a column with anything resting on it disappeared from the
 * 3D view entirely while looking perfectly ordinary in 2D.
 *
 * Lowest first, so drawing them in order layers them the way the 2D tilemap
 * layers its planes.
 */
Reactor3D.Geometry.uprightTilesAt = function(mapData, x, y, isUpright) {
    if (!isUpright || !mapData || !Array.isArray(mapData.data)) return [];
    const { width, height } = mapData;
    if (x < 0 || y < 0 || x >= width || y >= height) return [];
    const plane = width * height;
    const found = [];
    for (let z = 0; z <= 3; z++) {
        const tileId = mapData.data[z * plane + y * width + x] || 0;
        if (tileId > 0 && isUpright(tileId)) found.push(tileId);
    }
    return found;
};

/** The topmost standing tile in a cell, for the questions that want just one. */
Reactor3D.Geometry.uprightTileAt = function(mapData, x, y, isUpright) {
    if (!isUpright || !mapData || !Array.isArray(mapData.data)) return 0;
    const { width, height } = mapData;
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    const plane = width * height;
    for (let z = 3; z >= 0; z--) {
        const tileId = mapData.data[z * plane + y * width + x] || 0;
        if (tileId > 0 && isUpright(tileId)) return tileId;
    }
    return 0;
};

/**
 * Collapse columns of upright tiles into standing facades.
 *
 * Standing each upright tile up on its own cell folds a building in half: its
 * base is impassable wall and its top is a walk-behind roof, so per-tile
 * treatment leaves the lower half lying on the ground and the upper half
 * hanging in the air.
 *
 * A tileset draws a building as a run of tiles going *north* up the screen, and
 * that run is the building's elevation — north in 2D is up in 3D. So a
 * contiguous north-south run becomes one facade standing at the run's southern
 * face, with the southernmost tile at the bottom and each tile further north
 * one unit higher. A three-tile shopfront becomes a three-unit facade showing
 * the same three tiles in the same order.
 *
 * Returns one entry per run: the column, the cells it consumed, and the tiles
 * bottom-up.
 */
/**
 * Standing cells gathered into whole objects rather than single columns.
 *
 * A column at a time was wrong once the cut-outs began to turn: each column
 * pivoted about its own centre, so a five-wide structure came apart into five
 * cards fanning towards the camera. An object turns about one axis, so its
 * columns keep their places relative to each other and it stays the picture it
 * was drawn as.
 *
 * Cells join an object only when they are neighbouring pieces *of the same
 * picture*: adjacent on the map, and adjacent the same way on the sheet. Plain
 * touching is not enough — on a world map the props are dense enough that a
 * chain of them ran clean across the region, and forty-four by twenty-seven
 * cells of unrelated art collapsed onto one anchor as a heap.
 *
 * Returns each object's cells with their tile and their position on the map.
 */
/** Where a B-E tile sits on its sheet, in whole tiles. */
Reactor3D.Geometry.sheetCellOf = function(tileId) {
    if (tileId >= 1536 && tileId < 2048) {
        const local = tileId - 1536;
        return { setNumber: 4, col: local % 8, row: Math.floor(local / 8) };
    }
    const local = tileId % 256;
    return {
        setNumber: 5 + Math.floor(tileId / 256),
        col: (Math.floor(local / 128) % 2) * 8 + (local % 8),
        row: Math.floor((local % 256) / 8) % 16
    };
};

/** Inverse of `sheetCellOf` for plain A5/B-G declared-object cells. */
Reactor3D.Geometry.tileIdAtSheetCell = function(setNumber, col, row) {
    if (setNumber === 4) return 1536 + row * 8 + col;
    if (setNumber < 5 || setNumber > 10 || col < 0 || col >= 16 || row < 0 || row >= 16) {
        return 0;
    }
    const local = col < 8 ? row * 8 + col : 128 + row * 8 + col - 8;
    return (setNumber - 5) * 256 + local;
};

/**
 * Whether two neighbouring cells hold neighbouring pieces of one drawing.
 *
 * The map offset and the sheet offset have to agree: a tile one cell east must
 * also be one cell east on the sheet. That is what makes a stamped picture a
 * picture rather than two props that happen to be side by side.
 *
 * Autotiles are excluded. Their id encodes a corner arrangement, not a position
 * in a drawing, so the test means nothing for them — and a wall is not a
 * picture in this sense anyway.
 */
Reactor3D.Geometry.samePicture = function(tileA, tileB, dx, dy) {
    // A1-A4 only: their ids are corner arrangements, not places in a drawing.
    // A5 is a plain grid like B-G and groups the same way.
    if (tileA >= 2048 || tileB >= 2048) return false;
    const a = this.sheetCellOf(tileA);
    const b = this.sheetCellOf(tileB);
    return a.setNumber === b.setNumber && b.col - a.col === dx && b.row - a.row === dy;
};

Reactor3D.Geometry.uprightObjects = function(mapData, isUpright, maxHeight, isAuthored,
    declaredAt, paintedAt, isPaintedGround, claimed) {
    if (!isUpright || !mapData || !Array.isArray(mapData.data)) return [];
    const { width, height } = mapData;
    const cap = maxHeight || Infinity;

    const tileAt = new Map();
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            // A1-A4 are walls, and a wall faces a way. Those are built as
            // fixed planes elsewhere rather than turned to face the camera,
            // which would swing a building's walls around as you orbit. A5 is
            // a plain sheet and belongs with B-G.
            const tiles = this.uprightTilesAt(mapData, x, y, isUpright)
                .filter(tileId => tileId < 2048);
            if (tiles.length) tileAt.set(y * width + x, tiles);
        }
    }

    const objects = [];
    const seen = new Set();
    const painted = new Set();

    /*
     * What the author painted, before anything is worked out.
     *
     * Every other pass here is a derivation — a declared rectangle of a sheet,
     * or a flood fill over touching cells. Both answer "which cells look like
     * they belong together", and neither can answer "which cells the author
     * says are one building". Three shops in a row built from one wall kind
     * are indistinguishable to a tileset and are one blob to a flood fill.
     *
     * A painted group is stated outright, so it wins, and it takes whatever it
     * covers — autotile walls and picture tiles alike. That last part is the
     * point: a flag hung on a shopfront is a B-sheet tile, and picture tiles
     * can never join a wall's facade, so the flag became its own object with
     * its own footing two rows nearer the camera and slid against the wall it
     * was painted on. Inside one painted object there is one anchor and one
     * plane, so everything on the building moves with the building.
     */
    if (paintedAt) {
        const groups = new Map();
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                // Every standing tile in the cell, autotiles included — this
                // pass is not limited to the sheets objects are declared on.
                for (let layer = 0; layer < 4; layer++) {
                    const tileId = mapData.data[layer * width * height + y * width + x] || 0;
                    if (!tileId || !isUpright(tileId)) continue;
                    const id = paintedAt(x, y, layer);
                    if (!id) continue;
                    // Ground within the object: its footprint, not a course of
                    // its height. Claimed all the same, so no later pass
                    // stands it up again.
                    const ground = isPaintedGround ? isPaintedGround(x, y, layer) : false;
                    if (!groups.has(id)) groups.set(id, { cells: new Map(), ground: new Set() });
                    const group = groups.get(id);
                    const at = y * width + x;
                    if (ground) {
                        group.ground.add(at);
                    } else {
                        if (!group.cells.has(at)) group.cells.set(at, { x, y, tileId, tileIds: [] });
                        group.cells.get(at).tileIds.push(tileId);
                    }
                    seen.add(at);
                    painted.add(at);
                    if (claimed) claimed.add(at);
                    tileAt.delete(at);
                }
            }
        }
        for (const group of groups.values()) {
            const cells = [...group.cells.values()];
            if (!cells.length) continue;
            for (const cell of cells) cell.tileId = cell.tileIds[cell.tileIds.length - 1];
            objects.push({
                cells,
                painted: true,
                minX: Math.min(...cells.map(cell => cell.x)),
                maxX: Math.max(...cells.map(cell => cell.x)),
                minY: Math.min(...cells.map(cell => cell.y)),
                maxY: Math.max(...cells.map(cell => cell.y)),
                // A painted group is its own answer about how tall it may be,
                // so neither the sheet cap nor the same-object rule applies.
                sheetH: 0,
                sheetTile: 0
            });
        }
    }

    // Declared objects first, and they group exactly rather than by spreading.
    //
    // A cell whose tile belongs to a declared rectangle knows its own place in
    // it, so the object's origin on the map follows from the cell's position
    // minus that place. Cells sharing an origin are one instance; two of the
    // same object side by side have different origins and stay apart, which is
    // the whole reason the guess below is not enough.
    if (declaredAt) {
        const instances = new Map();
        /*
         * One cell, possibly several objects — one per standing tile.
         *
         * Asking the cell's topmost tile which object it belongs to reads a
         * plate set down on a column as the whole story: both of the column's
         * cells joined the plate's 1x1 instances instead of each other, so the
         * capital and the shaft became two objects with two anchors, and a
         * cut-out turns about its own anchor — the column came apart and its
         * halves swung independently as the camera moved.
         *
         * Each tile answers for itself, so the column's two cells find the same
         * origin and are one object, and the plates are their own. Making the
         * plates ride the column instead was tried, to put them at one anchor
         * with it, and it is the wrong reading: a tile sharing a standing
         * object's footprint is usually something standing on the *floor*
         * beside it, not something resting on top of it, and hoisting it up a
         * course moved it somewhere the author never put it.
         */
        for (const [index, tiles] of tileAt) {
            const x = index % width;
            const y = (index - x) / width;
            let claimed = false;
            for (const tileId of tiles) {
                const found = declaredAt(tileId);
                if (!found) continue;
                const originX = x - found.dc;
                const originY = y - found.dr;
                const key = `${found.object.tile}:${originX}:${originY}`;
                if (!instances.has(key)) {
                    instances.set(key, { cells: [], object: found.object, originX, originY });
                }
                instances.get(key).cells.push({ x, y, tileId, tileIds: [tileId] });
                claimed = true;
            }
            // Anything left over in a claimed cell would be drawn twice if the
            // guess pass took the cell as well, so a cell any object claimed is
            // done with here.
            if (claimed) seen.add(index);
        }
        for (const instance of instances.values()) {
            const { cells, object, originX, originY } = instance;
            const roles = object.roles || "";
            const standing = [];
            for (let dr = 0; dr < object.h; dr++) {
                for (let dc = 0; dc < object.w; dc++) {
                    if (roles[dr * object.w + dc] !== "F") standing.push({ dc, dr });
                }
            }
            const footprint = standing.length ? standing : cells.map(cell => ({
                dc: cell.x - originX,
                dr: cell.y - originY
            }));
            const lastStandingRow = Math.max(...footprint.map(cell => cell.dr));
            const firstFlatFooting = [];
            for (let dr = lastStandingRow + 1; dr < object.h; dr++) {
                for (let dc = 0; dc < object.w; dc++) {
                    if (roles[dr * object.w + dc] === "F") firstFlatFooting.push(dr);
                }
            }
            objects.push({
                cells,
                minX: Math.max(0, originX + Math.min(...footprint.map(cell => cell.dc))),
                maxX: Math.min(width - 1,
                    originX + Math.max(...footprint.map(cell => cell.dc))),
                minY: Math.max(0, originY + Math.min(...footprint.map(cell => cell.dr))),
                maxY: Math.min(height - 1,
                    originY + Math.max(...footprint.map(cell => cell.dr))),
                declaredMinX: Math.max(0, originX),
                declaredMaxX: Math.min(width - 1, originX + object.w - 1),
                declaredMinY: Math.max(0, originY),
                declaredMaxY: Math.min(height - 1, originY + object.h - 1),
                declaredOriginX: originX,
                declaredOriginY: originY,
                declaredW: object.w,
                declaredH: object.h,
                declaredRoles: roles,
                // How tall this object's picture is on the sheet. A structure
                // built from it cannot stand taller than its own art, which is
                // what stops pieces joining up the length of a street.
                sheetH: object.h,
                // Which tileset object this is a placement of. Two placements
                // of the *same* object side by side are one surface painted in
                // columns; two different objects that merely touch are not.
                sheetTile: object.tile,
                // A flat row directly south of standing art is its floor. The
                // vertical plane hinges on that row's north edge; anchoring it
                // in the preceding cell's centre leaves a half-tile gap that
                // becomes a horizontal seam at oblique camera angles.
                planeZ: firstFlatFooting.length
                    ? Math.max(0, Math.min(height,
                        originY + Math.min(...firstFlatFooting))) : null
            });
        }
    }

    for (const start of tileAt.keys()) {
        if (seen.has(start)) continue;
        const stack = [start];
        seen.add(start);
        const cells = [];
        let minX = width, maxX = -1, minY = height, maxY = -1;
        let authored = false;
        while (stack.length) {
            const index = stack.pop();
            const x = index % width;
            const y = (index - x) / width;
            const tiles = tileAt.get(index) || [];
            // `tileId` stays the topmost, which is what the questions about a
            // cell's identity want; `tileIds` is everything standing there.
            const tileId = tiles[tiles.length - 1] || 0;
            cells.push({ x, y, tileId, tileIds: tiles });
            if (isAuthored && tiles.some(id => isAuthored(id))) authored = true;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            const around = [[-1, 0], [1, 0], [0, -1], [0, 1]];
            for (const [dx, dy] of around) {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                const next = ny * width + nx;
                if (!tileAt.has(next) || seen.has(next)) continue;
                const there = tileAt.get(next);
                if (!this.samePicture(tileId, there[there.length - 1], dx, dy)) continue;
                seen.add(next);
                stack.push(next);
            }
        }
        // Taller than a building means a cliff face or a map-edge wall that
        // happens to share the impassable flag. The cap only judges guesses:
        // where an author has classified a tile the height is theirs to choose,
        // and tilesets draw buildings dozens of tiles tall as single props.
        if (authored || maxY - minY + 1 <= cap) {
            objects.push({ cells, minX, maxX, minY, maxY });
        }
    }
    return objects;
};

Reactor3D.Geometry.uprightRuns = function(mapData, isUpright, maxHeight, isAuthored, taken) {
    if (!isUpright || !mapData || !Array.isArray(mapData.data)) return [];
    const { width, height } = mapData;
    const cap = maxHeight || Infinity;

    const stands = new Uint8Array(width * height);
    const tileAt = new Int32Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            // A cell a painted object claimed is that object's; standing it up
            // again here would draw its art twice, on two planes.
            if (taken && taken.has(y * width + x)) continue;
            const tile = this.uprightTileAt(mapData, x, y, isUpright);
            if (!tile) continue;
            stands[y * width + x] = 1;
            tileAt[y * width + x] = tile;
        }
    }

    /*
     * A connected region of standing tiles is one wall, and shares one base.
     *
     * Each column used to stand at its own southern edge, which tore any wall
     * whose bottom is not level. A gateway is the clearest case: its two posts
     * run three rows lower than the panel between them, so the posts stood on
     * the ground while the panel stood three tiles further back and three
     * tiles lower, and the sign hanging across them lined up with neither. It
     * also drifted, because two surfaces at different depths do not move
     * together as the camera pans.
     *
     * Sharing a base makes a map row mean one height across the whole wall,
     * which is the reading the art was painted for: rows going north are
     * courses going up. Regions that do not touch keep their own bases, so
     * two separate buildings are still two buildings.
     */
    const seen = new Uint8Array(width * height);
    const runs = [];
    const frontier = [];
    for (let start = 0; start < stands.length; start++) {
        if (!stands[start] || seen[start]) continue;

        frontier.length = 0;
        frontier.push(start);
        seen[start] = 1;
        const cells = [];
        let footing = 0;
        while (frontier.length) {
            const at = frontier.pop();
            cells.push(at);
            const x = at % width;
            const y = (at - x) / width;
            if (y > footing) footing = y;
            const reach = (nx, ny) => {
                if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
                const next = ny * width + nx;
                if (stands[next] && !seen[next]) { seen[next] = 1; frontier.push(next); }
            };
            reach(x - 1, y); reach(x + 1, y); reach(x, y - 1); reach(x, y + 1);
        }

        const columns = new Map();
        // How far the region reaches either side on each of its rows, so a
        // column can ask whether anything is holding it up.
        const span = new Map();
        for (const at of cells) {
            const x = at % width;
            const y = (at - x) / width;
            if (!columns.has(x)) columns.set(x, []);
            columns.get(x).push(y);
            const reach = span.get(y);
            if (!reach) span.set(y, { minX: x, maxX: x });
            else { if (x < reach.minX) reach.minX = x; if (x > reach.maxX) reach.maxX = x; }
        }

        /*
         * How far off the ground a column that stops short of the footing hangs.
         *
         * Sharing a footing is what keeps a wall from tearing in depth, but it
         * was also deciding height, and those are different questions. Indexed
         * straight off the footing, a column whose lowest painted cell is north
         * of it was drawn that many courses up with nothing beneath — so a
         * mountain range, whose southern edge steps back in ones and twos,
         * stood its whole front row a tile clear of the ground. 166 of 616
         * columns on Infernis Prime hung that way, up to twenty-one tiles.
         *
         * A column only hangs if something is holding it up: an archway's panel
         * has its posts either side, and the rows beneath it are spanned by the
         * same region left and right. A range's edge has open ground on one
         * side, so it sits down. Counting only the *consecutive* bridged rows
         * beneath matters — a column bridged for two rows and open below that
         * is a panel on posts standing on a slope, not a panel floating.
         */
        const liftOf = (x, bottom) => {
            let lift = 0;
            for (let y = bottom + 1; y <= footing; y++) {
                const reach = span.get(y);
                if (!reach || reach.minX >= x || reach.maxX <= x) break;
                lift++;
            }
            return lift;
        };

        for (const [x, rows] of columns) {
            rows.sort((a, b) => a - b);
            const bottom = rows[rows.length - 1];
            const lift = liftOf(x, bottom);
            // Indexed by height above the ground the column stands on, so a
            // column that stops short simply leaves its *upper* courses empty —
            // `forEach` skips the holes, and nothing is drawn where nothing was
            // painted.
            const tiles = [];
            let authored = false;
            for (const y of rows) {
                const tile = tileAt[y * width + x];
                tiles[lift + bottom - y] = tile;
                if (isAuthored && isAuthored(tile)) authored = true;
            }
            // A run longer than a building is a cliff face or a map-edge wall
            // that happens to share the impassable flag. Leaving it as terrain
            // is wrong-looking; standing it up is worse.
            //
            // The cap only judges guesses. Where an author has classified a
            // tile as upright the height is theirs to choose: tilesets draw
            // buildings as single perspective props dozens of tiles tall, and
            // capping those dropped whole city blocks back to the floor.
            if (authored || footing - rows[0] + 1 <= cap) {
                runs.push({
                    x,
                    northY: rows[0],
                    southY: rows[rows.length - 1],
                    // The whole region's footing, which is what it stands on.
                    faceY: footing,
                    tiles
                });
            }
        }
    }
    return runs;
};


/**
 * Build ground and wall geometry, grouped by sheet.
 *
 * One group per sheet means one draw call per sheet — at most eleven for a
 * whole map, however large — without needing instancing or a custom shader.
 * Geometry is rebuilt only when the map changes, so the cost is paid on map
 * load rather than per frame.
 *
 * Walls are emitted only where a neighbour is lower, so a flat map produces no
 * side faces at all and interior cliff faces are never built.
 */
Reactor3D.Geometry.build = function(mapData, options) {
    const opts = options || {};
    const tileSize = opts.tileSize || 48;
    const elevationAt = opts.elevationAt || (() => 0);
    const sheetSize = opts.sheetSize || (() => ({ width: 768, height: 768 }));
    const tables = this.autotileTables(opts);
    // MZ's star flag already means "draws above characters", which authors set
    // on trees, roofs, signs and anything else tall. Reusing it means an
    // existing map stands its objects up without being re-authored.
    const isUpright = opts.isUpright || null;
    // Which tiles were classified by hand rather than guessed from flags. The
    // facade cap applies only to guesses; see `uprightRuns`.
    const isAuthored = opts.isAuthored || null;
    // Tiles that raise the ground they sit on instead of joining a facade.
    const isScenery = opts.isScenery || null;
    const sceneryHeight = opts.sceneryHeight === undefined ? 1 : opts.sceneryHeight;
    const uprightHeight = opts.uprightHeight === undefined ? 1 : opts.uprightHeight;
    const maxFacade = opts.maxFacade === undefined ? Reactor3D.AUTO_MAX_FACADE : opts.maxFacade;
    // Tiles that draw as one standing cut-out per cell rather than as terrain:
    // a forest is trees, not a plateau of bark.
    const isFoliage = opts.isFoliage || null;
    // Tiles that stand still and face a direction, with a little thickness:
    // gates, doors, signs, fences. Anything with a front.
    const isPanel = opts.isPanel || null;
    // Tiles the 2D tilemap draws over characters — the star flag. Their
    // geometry goes into a second pass so a character can walk behind them here
    // as well.
    const isAbove = opts.isAbove || null;
    /*
     * Whether a tile's geometry goes in the pass drawn over the characters.
     *
     * Per tile, which is what the 2D tilemap does: the star flag routes each
     * tile to the upper or lower layer on its own account, and an object whose
     * rows carry different flags is genuinely drawn across both. Answering for
     * the whole object instead was tried — a column vanishing looked like its
     * halves being split between the passes — and the cause turned out to be
     * elsewhere, in a cell only ever yielding one standing tile. Meanwhile the
     * object-wide answer put a column's unflagged shaft in the pass over the
     * characters, where it covered a plate standing in front of it.
     */
    const drawsAbove = tileId => !!isAbove && !!isAbove(tileId);
    // The declared object a tile belongs to, when the tileset says so.
    const declaredAt = opts.declaredAt || null;
    // What the author grouped by hand on this map, which outranks both.
    const paintedAt = opts.paintedAt || null;
    const isPaintedGround = opts.isPaintedGround || null;
    // The tile whose art that cut-out uses — the lone-cell variant of the same
    // terrain, which the tileset already draws.
    const standInFor = opts.standInFor || (tileId => tileId);
    // The roof a raised wall is capped with. Absent, a wall keeps its own art
    // on top, which is what it did before there was anywhere to say otherwise.
    const topFaceFor = opts.topFaceFor || null;
    // Optional per-tile raised wall height (1..8 tiles) and roof style ('flat' | 'pitched').
    const sceneryHeightFor = opts.sceneryHeightFor || null;
    const wallHeightAt = opts.wallHeightAt || null;
    const roofStyleFor = opts.roofStyleFor || null;
    // How tall a foliage cut-out stands, as a multiple of its own art.
    const foliageHeight = opts.foliageHeight === undefined ? 1.4 : opts.foliageHeight;
    // How many cut-outs a foliage cell carries. One: a cell is one instance of
    // the terrain, so it gets one object, the same as a tree drawn on a B sheet
    // gets one. Several per cell was an attempt to break up the grid and it
    // multiplied the geometry instead — the scatter below does that job.
    const foliageDensity = opts.foliageDensity === undefined ? 1 : opts.foliageDensity;
    // How far they wander from the cell's centre, in tiles.
    const foliageSpread = opts.foliageSpread === undefined ? 0.55 : opts.foliageSpread;
    // How far a foliage cell's floor rises above the ground around it.
    //
    // Zero, after seeing it. The idea was that a small lift would give a wood
    // an edge and something to stand on; what it actually does is raise every
    // wood onto a plinth of itself, because the lift is a step and a step gets
    // vertical faces, and the art those faces take is the wood's own tiling
    // art. A forest on a low kerb of bark is worse than a forest on the
    // ground. Left as an option because a raised wood may be wanted where the
    // terrain around it is authored lower.
    const foliageLift = opts.foliageLift === undefined ? 0 : opts.foliageLift;
    // Whether the tiling art is also laid flat under the cut-outs.
    // The tiling art of a terrain is that terrain seen from above, so drawing
    // it flat *and* standing cut-outs on it draws each cell twice: at ground
    // level it showed as a mat of canopy around the feet of the trees growing
    // out of it. Off by default; the cut-outs are the terrain now.
    const foliageFloor = opts.foliageFloor === undefined ? false : !!opts.foliageFloor;

    /**
     * A repeatable number in 0..1 for a cell, so a wood looks scattered but
     * comes back identical on every rebuild — trees that jump when you paint
     * elsewhere on the map are worse than trees in rows.
     */
    const scatter = (x, y, n) => {
        let hash = (x * 73856093) ^ (y * 19349663) ^ (n * 83492791);
        hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
        return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
    };

    const groups = new Map();
    // Billboards need their own material, so they cannot share a group with
    // static geometry even when they draw from the same sheet.
    const groupFor = (setNumber, billboard, above, underlay, layer, edgeHinged) => {
        const mapLayer = Number.isFinite(layer) ? layer : 0;
        const key = `${setNumber}:${billboard ? 1 : 0}:${above ? 1 : 0}:${underlay ? 1 : 0}:${mapLayer}:${edgeHinged ? 1 : 0}`;
        if (!groups.has(key)) {
            groups.set(key, {
                setNumber, billboard: !!billboard, above: !!above,
                underlay: !!underlay,
                edgeHinged: !!edgeHinged,
                layer: mapLayer,
                positions: [], uvs: [], indices: [], vertexCount: 0,
                // The rectangle of the sheet each vertex's quad is allowed to
                // sample, as [u0, v0, u1, v1]. Four vertices of a quad all
                // carry the same one, so it interpolates to itself.
                bounds: [],
                // Corner offsets, in tiles, from the anchor the vertex shares
                // with the rest of its quad. Only billboards carry them.
                offsets: [],
                // Per-vertex UV stride for animated tiles, and whether any
                // vertex in this group actually has one.
                anim: [], animated: false
            });
        }
        return groups.get(key);
    };

    // A quad, wound counter-clockwise seen from its front. `uv` is in pixels
    // within the sheet; it is normalised here so callers never deal with the
    // V-flip between image space and texture space.
    const quad = (group, corners, rect, size) => {
        const base = group.vertexCount;
        for (const corner of corners) group.positions.push(corner[0], corner[1], corner[2]);
        // A static quad's vertices are already where they belong; a zero offset
        // keeps the attribute the same length as the others if it is ever read.
        if (group.billboard) for (let i = 0; i < 4; i++) group.offsets.push(0, 0);
        const { u0, u1, v0, v1 } = Reactor3D.Geometry.uvRect(rect, size);
        group.uvs.push(u0, v1, u1, v1, u1, v0, u0, v0);
        for (let i = 0; i < 4; i++) group.bounds.push(u0, v0, u1, v1);
        // Normalised the same way as the UVs so the consumer just adds it.
        const du = (rect.animU || 0) / size.width;
        // Negated: a waterfall's next frame is further *down* the sheet, and V
        // counts up from the bottom.
        const dv = -(rect.animV || 0) / size.height;
        for (let i = 0; i < 4; i++) group.anim.push(du, dv);
        if (du || dv) group.animated = true;
        group.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        group.vertexCount += 4;
    };

    // A flat tile quad stitched along any N/E/S/W edge shared with an adjacent 2x2
    // autotile at the same surface height, eliminating subpixel T-junction cracks
    // (e.g. A5 road tiles bordering A2 autotile ground) while zooming in and out.
    const stitchedFlatQuad = (group, x, y, surface, rect, size, splitN, splitE, splitS, splitW) => {
        const base = group.vertexCount;
        const { u0, u1, v0, v1 } = Reactor3D.Geometry.uvRect(rect, size);
        const um = (u0 + u1) * 0.5, vm = (v0 + v1) * 0.5;
        const du = (rect.animU || 0) / size.width;
        const dv = -(rect.animV || 0) / size.height;
        const ring = [
            [x, surface, y, u0, v1]
        ];
        if (splitN) ring.push([x + 0.5, surface, y, um, v1]);
        ring.push([x + 1, surface, y, u1, v1]);
        if (splitE) ring.push([x + 1, surface, y + 0.5, u1, vm]);
        ring.push([x + 1, surface, y + 1, u1, v0]);
        if (splitS) ring.push([x + 0.5, surface, y + 1, um, v0]);
        ring.push([x, surface, y + 1, u0, v0]);
        if (splitW) ring.push([x, surface, y + 0.5, u0, vm]);

        // Center vertex first, then perimeter ring in identical winding to `quad`.
        group.positions.push(x + 0.5, surface, y + 0.5);
        if (group.billboard) group.offsets.push(0, 0);
        group.uvs.push(um, vm);
        group.bounds.push(u0, v0, u1, v1);
        group.anim.push(du, dv);
        for (let i = 0; i < ring.length; i++) {
            const p = ring[i];
            group.positions.push(p[0], p[1], p[2]);
            if (group.billboard) group.offsets.push(0, 0);
            group.uvs.push(p[3], p[4]);
            group.bounds.push(u0, v0, u1, v1);
            group.anim.push(du, dv);
        }
        if (du || dv) group.animated = true;
        const n = ring.length;
        for (let i = 0; i < n; i++) {
            group.indices.push(base, base + 1 + i, base + 1 + ((i + 1) % n));
        }
        group.vertexCount += 1 + n;
    };

    /**
     * A quad that turns to face the camera about the world's up axis.
     *
     * Every vertex carries the same anchor as its position and its own corner
     * offset in tiles — left/right in `x`, up from the anchor in `y`. The
     * shader spins the pair around the anchor at draw time, which is the whole
     * point: a fixed plane is only correct from one direction, and off that
     * axis a standing object reads as a sheet of card folded up off the floor.
     *
     * `corners` is wound [top-left, top-right, bottom-right, bottom-left] to
     * match `quad`, so the two agree on which way is up in the image.
     */
    const billboardQuad = (group, anchor, corners, rect, size) => {
        const base = group.vertexCount;
        for (let i = 0; i < 4; i++) {
            group.positions.push(anchor[0], anchor[1], anchor[2]);
        }
        for (const corner of corners) group.offsets.push(corner[0], corner[1]);
        const { u0, u1, v0, v1 } = Reactor3D.Geometry.uvRect(rect, size);
        group.uvs.push(u0, v1, u1, v1, u1, v0, u0, v0);
        for (let i = 0; i < 4; i++) group.bounds.push(u0, v0, u1, v1);
        const du = (rect.animU || 0) / size.width;
        const dv = -(rect.animV || 0) / size.height;
        for (let i = 0; i < 4; i++) group.anim.push(du, dv);
        if (du || dv) group.animated = true;
        group.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        group.vertexCount += 4;
    };

    /**
     * A vertical or horizontal face, split into autotile quadrants if needed.
     *
     * `corners` is the whole face wound as [top-left, top-right, bottom-right,
     * bottom-left]. An autotile's shape picks four quadrants out of its block,
     * so the face is subdivided the same way and each piece takes its own
     * quadrant: sampling the block's whole top-left tile instead put a corner
     * fragment — often a patch of something else entirely — on every cliff.
     */
    const faceQuads = (group, corners, rect, size, parts) => {
        if (!parts) {
            quad(group, corners, rect, size);
            return 1;
        }
        const at = (u, v) => [0, 1, 2].map(axis =>
            corners[0][axis] * (1 - u) * (1 - v) +
            corners[1][axis] * u * (1 - v) +
            corners[3][axis] * (1 - u) * v +
            corners[2][axis] * u * v);
        for (const part of parts) {
            const u0 = part.qx * 0.5;
            const v0 = part.qy * 0.5;
            quad(group, [
                at(u0, v0), at(u0 + 0.5, v0), at(u0 + 0.5, v0 + 0.5), at(u0, v0 + 0.5)
            ], part, size);
        }
        return parts.length;
    };

    if (!mapData || !Array.isArray(mapData.data)) return { groups: [], quads: 0 };

    const { width, height } = mapData;
    const cellCount = width * height;
    // Fast path for pure-3D maps (terrain/pieces/props/sky) with zero 2D tiles painted across layers 0..3:
    // skips 15+ full-grid classification/roof/foliage passes (~16 ms saved on 240x240 Sky/Orbit maps).
    if (cellCount > 0) {
        const data = mapData.data, limit4 = Math.min(data.length, cellCount * 4);
        let anyTile = false;
        for (let i = 0; i < limit4; i++) {
            if (data[i] !== 0) { anyTile = true; break; }
        }
        if (!anyTile) {
            const surface = new Float32Array(cellCount);
            const elev = mapData.reactor3d && mapData.reactor3d.elevation;
            if (elev) {
                if (Array.isArray(elev) || ArrayBuffer.isView(elev)) {
                    for (let i = 0, n = Math.min(cellCount, elev.length); i < n; i++) surface[i] = elev[i] || 0;
                } else if (opts.elevationAt && Object.keys(elev).length) {
                    for (let y = 0; y < height; y++) {
                        for (let x = 0; x < width; x++) surface[y * width + x] = elevationAt(x, y);
                    }
                }
            }
            return { groups: [], quads: 0, surface, width, height, facade: null };
        }
    }
    let quadCount = 0;

    /**
     * The height of a cell's surface.
     *
     * Scenery raises the ground rather than standing a picture on it. Trying
     * the other way first — a billboard per cell — turned a mountain range into
     * rows of cardboard cut-outs with daylight between them, because terrain
     * covers an *area* and a picture does not. Raised ground gets its cliff
     * faces from the wall code below for free, and a range reads as a mass.
     */
    /**
     * Roofs ride on the walls they belong to.
     *
     * A building in an RPG Maker map is two pieces of terrain: wall autotiles
     * where it meets the ground, and roof tiles on the cells behind them. The
     * walls raise into a mass and the roof, being flat terrain, stayed at
     * ground level — so a building came out as a block with its own roof lying
     * on the floor beside it like a rug.
     *
     * The connection is in the map: a stretch of roof touching a raised wall is
     * that wall's top. So each connected run of roof art is walked, and if it
     * meets a raised cell anywhere along its edge it is lifted to match.
     */
    const heightOfSceneryAt = (x, y, tileId) => {
        const cellH = wallHeightAt ? wallHeightAt(x, y) : 0;
        if (cellH > 0) return cellH;
        const custom = sceneryHeightFor && tileId ? sceneryHeightFor(tileId) : 0;
        return custom > 0 ? custom : sceneryHeight;
    };
    const roofLift = new Map();
    const roofWall = new Map();
    const roofPitched = new Set();
    if (isScenery) {
        const isRoofArt = (x, y) => {
            if (x < 0 || y < 0 || x >= width || y >= height) return false;
            if (this.uprightTileAt(mapData, x, y, isScenery)) return false;
            if (isUpright && this.uprightTileAt(mapData, x, y, isUpright)) return false;
            const stack = this.groundStackAt(mapData, x, y, isUpright);
            // A3 and A4 are the sheets a building is drawn from; anything else
            // on the floor here is ground, not a roof.
            return stack.some(tileId => tileId >= 4352 && tileId < 8192);
        };
        const seen = new Set();
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const start = y * width + x;
                if (seen.has(start) || !isRoofArt(x, y)) continue;
                const paintedStart = wallHeightAt ? wallHeightAt(x, y) : 0;
                const stack = [start];
                seen.add(start);
                const region = [];
                let lift = paintedStart > 0 ? paintedStart : 0;
                let touchingWall = 0;
                let pitched = false;
                while (stack.length) {
                    const index = stack.pop();
                    const cx = index % width;
                    const cy = (index - cx) / width;
                    region.push(index);
                    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                        const nx = cx + dx, ny = cy + dy;
                        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                        const scTile = this.uprightTileAt(mapData, nx, ny, isScenery);
                        if (scTile) {
                            if (paintedStart === 0) lift = Math.max(lift, heightOfSceneryAt(nx, ny, scTile));
                            if (!touchingWall || (this.isWallAutotile(scTile) && !this.isWallAutotile(touchingWall))) {
                                touchingWall = scTile;
                            }
                            if (roofStyleFor && roofStyleFor(scTile) === "pitched") pitched = true;
                            continue;
                        }
                        const next = ny * width + nx;
                        const paintedNext = wallHeightAt ? wallHeightAt(nx, ny) : 0;
                        if (!seen.has(next) && paintedNext === paintedStart && isRoofArt(nx, ny)) {
                            seen.add(next);
                            stack.push(next);
                        }
                    }
                }
                if (lift > 0) {
                    for (const index of region) {
                        roofLift.set(index, lift);
                        if (touchingWall) roofWall.set(index, touchingWall);
                        if (pitched) roofPitched.add(index);
                    }
                }
            }
        }
    }

    const surfaceAt = (x, y) => {
        const base = elevationAt(x, y);
        if (x < 0 || y < 0 || x >= width || y >= height) return base;
        if (isScenery) {
            const scTile = this.uprightTileAt(mapData, x, y, isScenery);
            if (scTile) return base + heightOfSceneryAt(x, y, scTile);
        }
        const roof = roofLift.get(y * width + x);
        if (roof) return base + roof;
        // A wood is not painted onto the plain: its floor rises a little, which
        // gives it an edge you can see and something to stand its trees on.
        if (isFoliage && this.uprightTileAt(mapData, x, y, isFoliage)) {
            return base + foliageLift;
        }
        return base;
    };

    const isPitchedCell = (x, y) => {
        if (!roofStyleFor || x < 0 || y < 0 || x >= width || y >= height) return false;
        const idx = y * width + x;
        if (roofPitched.has(idx)) return true;
        if (isScenery) {
            const scTile = this.uprightTileAt(mapData, x, y, isScenery);
            if (scTile && roofStyleFor(scTile) === "pitched") return true;
        }
        return false;
    };

    // Group connected pitched-roof cells at the same elevation into footprints
    // so ridge height and ridge direction run cleanly across the whole building.
    const pitchedInfo = new Map();
    if (roofStyleFor && isScenery) {
        const pSeen = new Set();
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const start = y * width + x;
                if (pSeen.has(start) || !isPitchedCell(x, y)) continue;
                const top = surfaceAt(x, y);
                if (top <= elevationAt(x, y)) continue;
                const stack = [start];
                pSeen.add(start);
                const cells = [];
                let minX = x, maxX = x, minY = y, maxY = y;
                while (stack.length) {
                    const idx = stack.pop();
                    const cx = idx % width;
                    const cy = (idx - cx) / width;
                    cells.push(idx);
                    if (cx < minX) minX = cx;
                    if (cx > maxX) maxX = cx;
                    if (cy < minY) minY = cy;
                    if (cy > maxY) maxY = cy;
                    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                        const nx = cx + dx, ny = cy + dy;
                        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                        const nIdx = ny * width + nx;
                        if (pSeen.has(nIdx) || !isPitchedCell(nx, ny) || surfaceAt(nx, ny) !== top) continue;
                        pSeen.add(nIdx);
                        stack.push(nIdx);
                    }
                }
                const spanX = maxX - minX + 1;
                const spanY = maxY - minY + 1;
                const ridgeAlongX = spanX >= spanY;
                const ridgeH = Math.min(1.6, Math.max(0.65, Math.min(spanX, spanY) * 0.45));
                const info = { minX, maxX, minY, maxY, spanX, spanY, ridgeAlongX, ridgeH, top, cells: new Set(cells) };
                for (const idx of cells) pitchedInfo.set(idx, info);
            }
        }
    }

    /**
     * The wall autotile a cell's art is built from, or 0.
     *
     * Read from the whole stack rather than layer zero: a building's wall is
     * often painted over a ground tile, and it is the wall that says what the
     * vertical faces of the mass are made of.
     */
    const wallTileAt = (x, y) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return 0;
        const stack = this.groundStackAt(mapData, x, y);
        for (let i = stack.length - 1; i >= 0; i--) {
            if (this.isWallAutotile(stack[i])) return stack[i];
        }
        return 0;
    };

    /**
     * The art that covers the top of a raised wall.
     *
     * A wall autotile draws a wall *face* and has no top, so a raised wall was
     * capped with its own side art. Where a roof is known — named in the
     * classification file, or derived from A4's alternating rows — the cap
     * takes that instead, and picks its shape from the mass it covers rather
     * than reusing the wall's, which answers a different question.
     *
     * Anything that is not a raised wall is returned untouched.
     */
    const roofCapFor = (tileId, x, y, top) => {
        if (!topFaceFor) return tileId;
        const wallAutotile = this.isWallAutotile(tileId);
        const raisedScenery = !wallAutotile && isScenery && isScenery(tileId) && top > elevationAt(x, y);
        if (!wallAutotile && !raisedScenery) return tileId;
        const roof = topFaceFor(tileId);
        if (!roof) return tileId;
        // Plain picture roofs (A5, B-G) carry no autotile shape index.
        if (roof < 2048) return roof;
        // A neighbour continues this roof when it stands as high and is capped
        // with the same roof (either via its wall's roof pairing or directly as
        // a lifted roof tile), so wall caps and painted roofs read as one surface.
        const same = (dx, dy) => {
            const cx = x + dx, cy = y + dy;
            if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
            if (surfaceAt(cx, cy) !== top) return false;
            const neighbour = wallTileAt(cx, cy);
            if (neighbour && topFaceFor(neighbour) === roof) return true;
            const sc = isScenery ? this.uprightTileAt(mapData, cx, cy, isScenery) : 0;
            if (sc && topFaceFor(sc) === roof) return true;
            if (roofLift.has(cy * width + cx)) {
                const nStack = this.groundStackAt(mapData, cx, cy);
                if (nStack.some(id => this.autotileBase(id) === roof)) return true;
            }
            return false;
        };
        // A3 roofs use the 16-shape wall autotile table (0..15), whereas A1/A2/A4
        // roofs use the 48-shape floor autotile table (0..47).
        if (this.isWallAutotile(roof)) {
            return roof + this.wallFaceShape({
                left: !same(-1, 0), top: !same(0, -1),
                right: !same(1, 0), bottom: !same(0, 1)
            });
        }
        return roof + this.floorShapeFrom(same);
    };

    /**
     * One side of a raised wall, as a stack of tile-tall pieces.
     *
     * Two things this does that a single stretched quad cannot. The art repeats
     * once per tile of height instead of being pulled over the whole face, so a
     * three-tile wall is three courses rather than one smeared one. And each
     * piece takes the shape its *own* edges call for — capped at the top of the
     * mass, capped where the wall ends along this face, open where it carries
     * on — rather than the shape stored in the map, which answers the same
     * question in plan and therefore put a wall's western end cap on its
     * northern face too.
     */
    const wallFaceStack = (side, x, y, top, bottom, wallId) => {
        const base = this.autotileBase(wallId);
        const rect = this.sheetRectFor(base, tileSize);
        if (!rect) return 0;
        const group = groupFor(rect.setNumber, false, drawsAbove(wallId));
        const size = sheetSize(rect.setNumber);

        // The face carries on sideways where the neighbour is the same wall and
        // stands at least as tall; anywhere else this side of the mass ends.
        const carriesOn = (dx, dy) => {
            const cx = x + dx, cy = y + dy;
            if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
            if (surfaceAt(cx, cy) < top) return false;
            return this.autotileBase(wallTileAt(cx, cy)) === base;
        };
        const left = !carriesOn(side.lx, side.ly);
        const right = !carriesOn(side.rx, side.ry);

        let drawn = 0;
        const levels = Math.max(1, Math.round(top - bottom));
        for (let level = 0; level < levels; level++) {
            const yTop = top - level;
            // The lowest course reaches whatever the neighbour's surface is,
            // which need not be a whole number of tiles below.
            const yBot = level === levels - 1 ? bottom : yTop - 1;
            const shape = this.wallFaceShape({
                left, right, top: level === 0, bottom: level === levels - 1
            });
            const piece = this.sheetRectFor(base + shape, tileSize);
            if (!piece) break;
            drawn += faceQuads(group, side.corners(yTop, yBot), piece, size,
                this.autotileQuads(base + shape, tileSize, tables));
        }
        return drawn;
    };

    /*
     * Standing cut-outs only on the border of a foliage mass (a cell with a
     * neighbour that is not foliage) and capping the interior with the
     * tiling art was tried, on the reasoning that inside a wood there is
     * nothing to see but canopy. From above it was ideal and from the ground it
     * was terraces: a fringe of trees with a flat brown plateau behind them,
     * which is worse than what it replaced. The mass needs relief all through,
     * so every cell stands its own cut-outs, and nothing asks for the border.
     */

    /**
     * A panel standing on its cell: a box a tenth of a tile deep, with the art
     * on both faces and a strip of it wrapped round the two edges.
     *
     * Built from a basis rather than four hand-written cases. `n` is the
     * outward normal and `u` runs along the face left-to-right as seen from
     * outside it — for the south face that is west-to-east, and it rotates with
     * the normal, which is what keeps the art the right way round on all four.
     */
    const panelBox = (tileId, x, y, y0, y1, facing) => {
        const rect = this.sheetRectFor(tileId, tileSize);
        if (!rect) return 0;
        const group = groupFor(rect.setNumber, false, drawsAbove(tileId));
        const size = sheetSize(rect.setNumber);
        const [nx, nz] = this.FACING_NORMALS[facing] || this.FACING_NORMALS.south;
        const ux = nz, uz = -nx;
        const half = this.PANEL_THICKNESS / 2;
        const cx = x + 0.5, cz = y + 0.5;
        const at = (alongU, alongN, height) =>
            [cx + ux * alongU + nx * alongN, height, cz + uz * alongU + nz * alongN];

        // The edges take a narrow strip of the art rather than a flat colour,
        // so a painted gate has painted sides.
        const strip = Math.max(1, Math.min(Math.round(this.PANEL_EDGE_PIXELS), rect.width));
        const leftStrip = Object.assign({}, rect, { width: strip });
        const rightStrip = Object.assign({}, rect,
            { sx: rect.sx + rect.width - strip, width: strip });

        // Front, back, and the two edges. The back carries the same picture:
        // a tileset draws one elevation, and a mirrored front is a better
        // guess at the other side than a hole.
        quad(group, [at(-0.5, half, y1), at(0.5, half, y1),
            at(0.5, half, y0), at(-0.5, half, y0)], rect, size);
        quad(group, [at(0.5, -half, y1), at(-0.5, -half, y1),
            at(-0.5, -half, y0), at(0.5, -half, y0)], rect, size);
        quad(group, [at(-0.5, -half, y1), at(-0.5, half, y1),
            at(-0.5, half, y0), at(-0.5, -half, y0)], leftStrip, size);
        quad(group, [at(0.5, half, y1), at(0.5, -half, y1),
            at(0.5, -half, y0), at(0.5, half, y0)], rightStrip, size);
        return 4;
    };

    // Facades first, and note which cells they consumed: a cell inside a
    // building's footprint is under the building, not open ground.
    const consumed = new Set();
    // Cell index -> the ground tile to draw under a facade that covers it.
    const apron = new Map();
    /*
     * Where a cell's art ended up, once it was stood into a wall.
     *
     * A facade takes a cell's picture off the ground and puts it on a vertical
     * plane at the wall's footing, some number of courses up. Anything drawn
     * *over* the scene — a sign event, the animation playing on it — has to
     * follow it there, or it stays lying on the floor at its own row while the
     * art it belongs to is metres away, and the two drift apart as the camera
     * pans because they are at different depths.
     */
    const facadeZ = new Float32Array(width * height);
    const facadeY = new Float32Array(width * height);
    const facadeLift = new Float32Array(width * height);
    const onFacade = new Uint8Array(width * height);
    /*
     * The wall's footing and how far up it this cell sits, kept apart.
     *
     * They cannot be added together here, because "up" is not world up: a
     * cut-out's courses are stacked along the billboard's own up axis, which
     * leans back with the camera. Storing one combined world height put every
     * sprite at a world position while the art it belongs to was drawn along
     * the leaning axis — a gap that grows with height and swings as the camera
     * moves, which is a sign creeping against the pole it hangs from.
     */
    const standAt = (x, y, planeZ, footingY, lift) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const at = y * width + x;
        onFacade[at] = 1;
        facadeZ[at] = planeZ;
        facadeY[at] = footingY;
        facadeLift[at] = lift;
    };
    // A panel stands still and faces a way; it must not also be swept into a
    // cut-out that turns. Filtered here rather than trusted to the caller,
    // because being in both places at once draws the thing twice.
    const standsAsCutout = isUpright
        ? (tileId => isUpright(tileId) && !(isPanel && isPanel(tileId)))
        : null;
    // Cells a painted object took, so the facade pass leaves them alone.
    const paintedCells = new Set();
    const objects = this.uprightObjects(
        mapData, standsAsCutout, maxFacade, isAuthored, declaredAt,
        paintedAt, isPaintedGround, paintedCells);

    /*
     * North to south, which is the order 2D draws in.
     *
     * A cut-out is drawn with `depthWrite` off — its soft edges have to blend
     * with whatever is behind them rather than punch a hole in the depth
     * buffer — so within one merged buffer the last thing written is the thing
     * you see. Order is the whole of the occlusion, and the order was whatever
     * the passes above happened to produce: painted groups, then declared
     * rectangles, then the flood fill.
     *
     * So a banner hanging on a wall was drawn over a sign standing in front of
     * it, purely because its object was built first. 2D never has this problem
     * because it draws row by row, and a thing further up the map is always
     * painted before the thing below it. Sorting by footing is that same rule:
     * whatever stands further north goes down first, and anything to the south
     * paints over it.
     */
    objects.sort((a, b) => (a.maxY - b.maxY) || (a.minX - b.minX));

    const footings = objects.map(object => object.maxY);

    const indexOf = new Map();
    objects.forEach((object, index) => indexOf.set(object, index));
    const footingFor = object => {
        const index = indexOf.get(object);
        return index === undefined ? object.maxY : footings[index];
    };

    /*
     * Declared pictures painted over one another are one 2D composition.
     *
     * A lower-layer inset may have no flat footing of its own, which normally
     * plants it in the centre of its southern cell. If a higher-layer picture
     * occupies the same map cells and hinges on a flat row, that half-cell
     * difference puts the underlay physically in front and lets depth reverse
     * the author's layer order. Co-planar artwork instead shares the higher
     * layer's hinge; source layer can then settle the intended painter order.
     */
    const plane = width * height;
    const sourceLayerOf = object => {
        let highest = -1;
        for (const cell of object.cells) {
            const tileIds = cell.tileIds && cell.tileIds.length
                ? cell.tileIds : [cell.tileId];
            const at = cell.y * width + cell.x;
            for (const tileId of tileIds) {
                for (let layer = 0; layer < 4; layer++) {
                    if ((mapData.data[layer * plane + at] || 0) === tileId) {
                        highest = Math.max(highest, layer);
                    }
                }
            }
        }
        return highest;
    };
    const contains = (outer, inner) => outer.declaredMinX <= inner.declaredMinX
        && outer.declaredMaxX >= inner.declaredMaxX
        && outer.declaredMinY <= inner.declaredMinY
        && outer.declaredMaxY >= inner.declaredMaxY;
    for (const object of objects) object.sourceLayer = sourceLayerOf(object);
    const declared = objects.filter(object => object.sheetTile);
    declared.sort((a, b) => b.sourceLayer - a.sourceLayer);
    for (const object of declared) {
        if (Number.isFinite(object.planeZ)) continue;
        const ownPlane = footingFor(object) + 0.5;
        const candidates = declared.filter(other => other !== object
            && other.sourceLayer > object.sourceLayer
            && Number.isFinite(other.planeZ)
            && contains(other, object)
            && Math.abs(ownPlane - other.planeZ) <= 0.501);
        candidates.sort((a, b) => (b.sourceLayer - a.sourceLayer)
            || ((a.declaredMaxX - a.declaredMinX) * (a.declaredMaxY - a.declaredMinY)
                - (b.declaredMaxX - b.declaredMinX) * (b.declaredMaxY - b.declaredMinY)));
        const covering = candidates[0];
        if (!covering) continue;
        object.compositePlaneZ = covering.planeZ;
        object.compositeFrame = covering;
    }

    const compositeFlat = new Map();
    const syntheticFlat = new Map();
    for (const object of declared) {
        const frame = object.compositeFrame;
        if (!frame) continue;
        const source = this.sheetCellOf(object.sheetTile);
        const cells = new Set(object.cells.map(cell => `${cell.x}:${cell.y}`));
        for (let dr = 0; dr < object.declaredH; dr++) {
            for (let dc = 0; dc < object.declaredW; dc++) {
                const x = object.declaredOriginX + dc;
                const y = object.declaredOriginY + dr;
                if (x < 0 || y < 0 || x >= width || y >= height || cells.has(`${x}:${y}`)) continue;
                const tileId = this.tileIdAtSheetCell(
                    source.setNumber, source.col + dc, source.row + dr);
                if (!tileId) continue;
                object.cells.push({
                    x, y, tileId, tileIds: [tileId], synthetic: true,
                    // Just above an anomalous occupant on the same nominal map
                    // plane, but still below the higher-layer covering frame.
                    // Otherwise that occupant's core clips the reconstructed
                    // soft tail before its colour pass can blend.
                    syntheticLayer: object.sourceLayer + 0.01
                });
            }
        }
        for (const cell of object.cells) {
            const dc = cell.x - frame.declaredOriginX;
            const dr = cell.y - frame.declaredOriginY;
            const role = frame.declaredRoles[dr * frame.declaredW + dc];
            if (role !== "F") continue;
            const key = cell.y * width + cell.x;
            if (!compositeFlat.has(key)) compositeFlat.set(key, new Set());
            const tileIds = cell.tileIds && cell.tileIds.length
                ? cell.tileIds : [cell.tileId];
            for (const tileId of tileIds) {
                compositeFlat.get(key).add(tileId);
                if (cell.synthetic) {
                    if (!syntheticFlat.has(key)) syntheticFlat.set(key, []);
                    syntheticFlat.get(key).push({ tileId, layer: cell.syntheticLayer });
                }
            }
        }
    }
    const isCompositeFlat = (x, y, tileId) => {
        const tiles = compositeFlat.get(y * width + x);
        return !!(tiles && tiles.has(tileId));
    };

    const layerCursor = new Map();
    const mapLayerFor = (cell, tileId) => {
        if (Number.isFinite(cell.syntheticLayer)) return cell.syntheticLayer;
        const key = `${cell.x}:${cell.y}:${tileId}`;
        const after = layerCursor.get(key) ?? -1;
        const at = cell.y * width + cell.x;
        for (let layer = after + 1; layer < 4; layer++) {
            if ((mapData.data[layer * width * height + at] || 0) !== tileId) continue;
            layerCursor.set(key, layer);
            return layer;
        }
        return Math.max(0, after);
    };

    for (const object of objects) {
        // A cut-out's rows are its *height*, not its depth.
        //
        // `level = maxY - cell.y` below stacks the object's map rows upwards to
        // build the picture, which is the whole idea of standing a drawing up:
        // a three-row street light is three tiles tall, not three tiles deep.
        // Centring the anchor on those rows as though they were a footprint put
        // the object's feet in the middle of its own height — a lamp stood
        // roughly half its height north of the tile it belongs to, which at a
        // pitched camera reads as floating well above the ground it should be
        // planted on. The taller the prop, the further off it sat.
        //
        // So the anchor sits on the southern row — and in the *middle* of it,
        // as it does across the object's columns.
        //
        // It used to sit on that row's southern edge, on the reasoning that
        // RPG Maker plants a standing sprite on the bottom of its cell:
        // `screenY` is `scrolledY * tileHeight + tileHeight`. That is where the
        // baseline is drawn on a 2D screen, and it is not where the object is
        // in the world. Taking it literally pinned the object half a tile south
        // of its own cell while its x pivoted about the cell's middle, so the
        // two axes disagreed. Half a tile of pure depth is invisible from the
        // front — which is why it looked right — and swings into view as the
        // camera comes round, until a column standing in the middle of a three
        // by three pool is planted on the pool's southern lip.
        //
        // The middle of the cell is the object's own axis, so it turns about
        // itself from every angle.
        const frame = object.compositeFrame || object;
        const centreX = (frame.minX + frame.maxX + 1) / 2;
        // The region's footing rather than this object's own southern row, so
        // every piece of one mural stands on one plane at one depth.
        const footing = footingFor(frame);
        const centreZ = Number.isFinite(object.compositePlaneZ)
            ? object.compositePlaneZ
            : Number.isFinite(object.planeZ) ? object.planeZ : footing + 0.5;
        const baseRow = Number.isFinite(object.compositePlaneZ)
            ? Math.floor(object.compositePlaneZ)
            : Number.isFinite(object.planeZ) ? Math.floor(object.planeZ) : footing;
        const base = surfaceAt(Math.floor(centreX), baseRow);
        const anchor = [centreX, base, centreZ];
        const edgeHinged = Number.isFinite(object.planeZ)
            || Number.isFinite(object.compositePlaneZ);

        for (const cell of object.cells) {
            // South is the bottom of the picture, so a cell's distance north of
            // the region's footing is its height above the ground.
            const level = footing - cell.y;
            // Recorded whether or not the tile draws, so a sign hanging on this
            // object is placed on the object's own plane rather than on the
            // floor at its own map row. The two are not the same place: a
            // gateway drawn across rows 5-10 stands at the depth of row 10, so
            // an event at row 7 left on the ground sat three tiles nearer the
            // camera than the art it belongs to — and slid against it as the
            // camera panned, because two surfaces at different depths do not
            // move together.
            // Every standing tile in the cell, lowest layer first — a cell can
            // hold more than one, and in 2D they are simply drawn one over the
            // other. Taking only the topmost made a column with a plate resting
            // on it vanish and leave the plate behind.
            const standing = ((cell.tileIds && cell.tileIds.length)
                ? cell.tileIds : (cell.tileId ? [cell.tileId] : []))
                .filter(tileId => !isCompositeFlat(cell.x, cell.y, tileId));
            if (!standing.length) continue;
            standAt(cell.x, cell.y, centreZ, base, level * uprightHeight);
            for (const tileId of standing) {
            const rect = this.sheetRectFor(tileId, tileSize);
            if (!rect) continue;
            const mapLayer = mapLayerFor(cell, tileId);
            const above = drawsAbove(tileId);
            const group = groupFor(
                rect.setNumber, true, above, false, mapLayer, edgeHinged);
            const size = sheetSize(rect.setNumber);
            const y0 = level * uprightHeight;
            const y1 = y0 + uprightHeight;
            const left = cell.x - centreX;

            // An autotile standing up is still an autotile: its shape picks
            // four quadrants out of the block, and taking the block's whole
            // top-left tile instead samples a corner piece — a wall built from
            // grass corners, or a mountain edged with a different mountain's
            // border. The quadrants tile the face the same way they tile the
            // ground, with qy running down the face instead of south.
            const parts = rect.autotile
                ? this.autotileQuads(tileId, tileSize, tables)
                : null;
            const half = uprightHeight / 2;
            const faces = parts
                ? parts.map(part => ({
                    rect: part,
                    x0: left + part.qx * 0.5,
                    x1: left + part.qx * 0.5 + 0.5,
                    yTop: y1 - part.qy * half,
                    yBot: y1 - (part.qy + 1) * half
                }))
                : [{ rect, x0: left, x1: left + 1, yTop: y1, yBot: y0 }];

            for (const face of faces) {
                billboardQuad(group, anchor, [
                    [face.x0, face.yTop],
                    [face.x1, face.yTop],
                    [face.x1, face.yBot],
                    [face.x0, face.yBot]
                ], face.rect, size);
                quadCount++;
            }

            // A second plane crossing the first used to supply depth, because a
            // fixed facade seen edge-on vanished to a line. A cut-out that
            // turns never is seen edge-on, so the crossing plane is gone: it
            // only ever showed as a seam through the middle of the art when the
            // camera caught it at an angle.
            }
        }

        // The floor the object stands on.
        //
        // Its cells usually hold nothing but its own art, so excluding upright
        // tiles leaves them with no ground at all and the footprint renders as
        // a hole you could see the sky through. The ground it faces — south of
        // its own column — is the surface it is standing on.
        for (const cell of object.cells) {
            consumed.add(cell.y * width + cell.x);
        }
        const columns = new Set(object.cells.map(cell => cell.x));
        for (const x of columns) {
            const rows = object.cells.filter(cell => cell.x === x).map(cell => cell.y);
            const run = { x, northY: Math.min(...rows), southY: Math.max(...rows) };
            const surface = this.nearestGround(mapData, run, isUpright);
            if (!surface) continue;
            for (const y of rows) apron.set(y * width + x, surface);
        }
    }

    // Walls, which are autotiles, stay fixed planes on the southern face of
    // their run. A wall belongs to a building and faces a particular way; a
    // cut-out that turned would swing that building's walls around the moment
    // the camera moved.
    const wallRuns = isUpright
        ? this.uprightRuns(mapData, tileId => isUpright(tileId) && tileId >= 2048,
            maxFacade, isAuthored, paintedCells)
        : [];
    /*
     * Which columns have a wall beside them, so a run of them is a solid block
     * rather than a row of boxes with faces between every pair.
     *
     * Keyed by footing as well as by column: two walls at the same x standing
     * on different rows are different buildings and each keeps its own ends.
     */
    const wallColumns = new Map();
    for (const run of wallRuns) wallColumns.set(`${run.x}:${run.faceY}`, run);
    const wallBeside = (x, faceY, level) => {
        const run = wallColumns.get(`${x}:${faceY}`);
        return !!(run && run.tiles[level]);
    };

    // Walls sort the same way, and for the same reason.
    wallRuns.sort((a, b) => (a.faceY - b.faceY) || (a.x - b.x));

    for (const run of wallRuns) {
        // The region's footing, not this column's own bottom: a wall whose
        // base is ragged — a gateway, whose posts run lower than the panel
        // between them — was otherwise torn into columns at different depths
        // and heights, and nothing hanging on it could line up with any of it.
        const base = surfaceAt(run.x, run.faceY);
        const zFace = run.faceY + 1;
        run.tiles.forEach((tileId, level) => {
            standAt(run.x, run.faceY - level, zFace, base, level * uprightHeight);
            const rect = this.sheetRectFor(tileId, tileSize);
            if (!rect) return;
            const group = groupFor(rect.setNumber, false, drawsAbove(tileId));
            const size = sheetSize(rect.setNumber);
            const y0 = base + level * uprightHeight;
            const y1 = y0 + uprightHeight;
            // An autotile standing up is still an autotile: its shape picks
            // four quadrants out of the block, and taking the block's whole
            // top-left tile instead samples a corner piece — a wall built from
            // grass corners. The quadrants tile the face the same way they tile
            // the ground, with qy running down the face instead of south.
            const parts = rect.autotile ? this.autotileQuads(tileId, tileSize, tables) : null;
            const half = uprightHeight / 2;
            const faces = parts
                ? parts.map(part => ({
                    rect: part,
                    x0: run.x + part.qx * 0.5,
                    x1: run.x + part.qx * 0.5 + 0.5,
                    yTop: y1 - part.qy * half,
                    yBot: y1 - (part.qy + 1) * half
                }))
                : [{ rect, x0: run.x, x1: run.x + 1, yTop: y1, yBot: y0 }];
            /*
             * A box, not a plane.
             *
             * The same picture on the front and the back, and on whichever
             * ends are exposed. A tileset draws one elevation of a wall and
             * nothing else, so its own art is the only thing there is to put
             * on the other three sides — and it is what an author reaching for
             * a quick fix would put there themselves.
             *
             * No top. What covers a wall is a roof, and the tileset already
             * says which tile that is; wall art laid flat up there would be
             * wrong on every building that has a proper roof painted on it.
             */
            const zBack = zFace - this.WALL_THICKNESS;
            for (const face of faces) {
                quad(group, [
                    [face.x0, face.yTop, zFace],
                    [face.x1, face.yTop, zFace],
                    [face.x1, face.yBot, zFace],
                    [face.x0, face.yBot, zFace]
                ], face.rect, size);
                // Wound the other way about, so it faces north rather than
                // being a front you can only see from inside the building.
                quad(group, [
                    [face.x1, face.yTop, zBack],
                    [face.x0, face.yTop, zBack],
                    [face.x0, face.yBot, zBack],
                    [face.x1, face.yBot, zBack]
                ], face.rect, size);
                quadCount += 2;
            }
            /*
             * The ends, turned into depth.
             *
             * Built from the same quadrants as the front, with the shape's
             * horizontal split running along z instead of x — an autotile
             * standing up is still an autotile, and `sheetRectFor` on one is
             * the block's whole top-left tile, which is a corner piece. Using
             * it raw is what once built walls out of grass corners; it would
             * do it again here, one face round the corner.
             *
             * And only where the wall actually ends. A shopfront five columns
             * wide is one block; a face between every pair of columns is
             * geometry nobody can see and two surfaces fighting over a plane.
             */
            const depth = this.WALL_THICKNESS;
            const ends = parts
                ? parts.map(part => ({
                    rect: part,
                    z0: zBack + part.qx * 0.5 * depth,
                    z1: zBack + (part.qx * 0.5 + 0.5) * depth,
                    yTop: y1 - part.qy * half,
                    yBot: y1 - (part.qy + 1) * half
                }))
                : [{ rect, z0: zBack, z1: zFace, yTop: y1, yBot: y0 }];
            for (const side of [run.x, run.x + 1]) {
                const outward = side === run.x ? -1 : 1;
                if (wallBeside(run.x + outward, run.faceY, level)) continue;
                for (const end of ends) {
                    quad(group, [
                        [side, end.yTop, end.z0], [side, end.yTop, end.z1],
                        [side, end.yBot, end.z1], [side, end.yBot, end.z0]
                    ], end.rect, size);
                    quadCount++;
                }
            }
        });
        for (let row = run.northY; row <= run.southY; row++) {
            consumed.add(row * width + run.x);
        }
        const surface = this.nearestGround(mapData, run, isUpright);
        if (surface) {
            for (let row = run.northY; row <= run.southY; row++) {
                apron.set(row * width + run.x, surface);
            }
        }
    }

    // Panels: things with a front. A run of them going north is the same
    // drawing convention a facade uses — the cells north of the base are the
    // upper courses of one picture — so the run stacks from the ground up, and
    // the whole thing faces the way its base cell says.
    const panelRuns = isPanel ? this.uprightRuns(mapData, isPanel, Infinity, () => true) : [];
    for (const run of panelRuns) {
        const base = surfaceAt(run.x, run.faceY);
        const facing = this.panelFacing((dx, dy) => {
            const nx = run.x + dx, ny = run.faceY + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
            // Solid means built up beside it — a wall, a cliff, a raised mass.
            return surfaceAt(nx, ny) > base;
        });
        run.tiles.forEach((tileId, level) => {
            const y0 = base + level * uprightHeight;
            standAt(run.x, run.faceY - level, run.faceY + 1, base, level * uprightHeight);
            quadCount += panelBox(tileId, run.x, run.faceY, y0, y0 + uprightHeight, facing);
        });
        for (let row = run.northY; row <= run.southY; row++) {
            consumed.add(row * width + run.x);
        }
        const surface = this.nearestGround(mapData, run, isUpright);
        if (surface) {
            for (let row = run.northY; row <= run.southY; row++) {
                apron.set(row * width + run.x, surface);
            }
        }
    }

    const emittedFoliagePlacements = new Set();
    const multiFoliagePlacements = new Map();
    const multiFoliagePlacement = (tileId, x, y, standId, spanX, spanY) => {
        if (spanX <= 1 && spanY <= 1) return null;
        const sourceCell = this.sheetCellOf(tileId);
        const standCell = this.sheetCellOf(standId);
        // The fill block and its lone variant are normally on the same sheet;
        // only then do their cell offsets describe one repeating footprint.
        if (sourceCell.setNumber !== standCell.setNumber) return null;
        const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;
        const originX = x - mod(sourceCell.col - standCell.col, spanX);
        const originY = y - mod(sourceCell.row - standCell.row, spanY);
        return {
            originX,
            originY,
            dc: x - originX,
            dr: y - originY,
            key: `${standCell.setNumber}:${standId}:${originX}:${originY}`
        };
    };
    // Collect every painted constituent before emitting a multi-cell stand-in.
    // A stamp may be incomplete or cross source planes; retaining each present
    // quadrant is what lets the 3D result preserve the same layer groups as 2D
    // without drawing the complete mountain once per source tile.
    if (isFoliage) {
        const plane = width * height;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                for (let layer = 0; layer < 4; layer++) {
                    const tileId = mapData.data[layer * plane + y * width + x] || 0;
                    if (!isFoliage(tileId)) continue;
                    const standIn = standInFor(tileId);
                    if (!standIn || typeof standIn !== "object") continue;
                    const spanX = standIn.w || 1;
                    const spanY = standIn.h || 1;
                    const placement = multiFoliagePlacement(
                        tileId, x, y, standIn.tileId, spanX, spanY);
                    if (placement) {
                        if (!multiFoliagePlacements.has(placement.key)) {
                            multiFoliagePlacements.set(placement.key, {
                                originX: placement.originX,
                                originY: placement.originY,
                                standId: standIn.tileId,
                                spanX,
                                spanY,
                                parts: []
                            });
                        }
                        multiFoliagePlacements.get(placement.key).parts.push({
                            x, y, dc: placement.dc, dr: placement.dr,
                            tileId, layer, above: drawsAbove(tileId)
                        });
                    }
                }
            }
        }
    }
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const top = surfaceAt(x, y);
            const underFacade = consumed.has(y * width + x);

            // The floor a building stands on. Skipping a facade's footprint
            // entirely left a hole you could see straight through from above,
            // because a facade is one plane at the run's southern end and the
            // cells behind it had nothing at all.
            let groundLayers = this.groundLayersAt(mapData, x, y,
                tileId => !!(isUpright && isUpright(tileId))
                    && !isCompositeFlat(x, y, tileId));
            const synthetic = syntheticFlat.get(y * width + x);
            if (synthetic) groundLayers.push(...synthetic);
            groundLayers.sort((a, b) => a.layer - b.layer);
            let stack = groundLayers.map(entry => entry.tileId);
            if (!stack.length && underFacade) {
                const surface = apron.get(y * width + x);
                if (surface) {
                    stack = [surface];
                    groundLayers = [{ tileId: surface, layer: 0 }];
                }
            }
            // Nothing but upright tiles here and no facade claimed them — a run
            // the cap rejected. Better to lay the art flat than draw a hole.
            if (!stack.length && !underFacade) {
                groundLayers = this.groundLayersAt(mapData, x, y);
                stack = groundLayers.map(entry => entry.tileId);
            }
            if (!stack.length) continue;

            // A wood's tiling art stays on the floor under its cut-outs.
            //
            // Dropping it looked right from a low camera and was wrong from
            // above: the 2D map's canopy is unbroken, and standing cut-outs
            // alone left bare ground showing between them, so a forest read as
            // scattered trees on a plain. It also banded, because the rows an
            // author fills with canopy alternate with rows of other pieces. On
            // the floor the art closes those gaps, and the cut-outs are dense
            // enough that little of it shows from ground level anyway.

            // Every layer of the cell, bottom first, each lifted a hair above
            // the one below so the depth buffer keeps the author's order
            // instead of letting coplanar quads fight. The lift is far below a
            // tile's width, so nothing separates visibly even edge-on.
            for (let layer = 0; layer < stack.length; layer++) {
                const tileId = stack[layer];
                const mapLayer = groundLayers[layer] ? groundLayers[layer].layer : layer;
                // A raised wall is capped with its roof rather than with its
                // own face art. The roof picks its corners from the mass it
                // covers, the same way it would if it had been painted flat.
                const drawId = roofCapFor(tileId, x, y, top);
                const rect = this.sheetRectFor(drawId, tileSize);
                if (!rect) continue;

                let group = groupFor(
                    rect.setNumber, false, drawsAbove(tileId), false, mapLayer);
                const size = sheetSize(rect.setNumber);
                const surface = top + mapLayer * this.LAYER_LIFT;

                // Foliage becomes cut-outs standing on the cell, using the
                // terrain's lone-cell variant — what the tileset draws for a
                // single isolated cell of it, which for a forest is one tree
                // and for a range is one peak. Standing the *tiling* art up
                // instead gave a wall of bark, because tiling art is the inside
                // of a mass and has no silhouette of its own.
                if (isFoliage && isFoliage(tileId)) {
                    const standIn = standInFor(tileId);
                    // A lone variant is often drawn over several cells — one
                    // tree filling a 2x2 block — so the stand-in may name a
                    // whole span of the sheet rather than a single tile. Taking
                    // only its first tile drew the top-left quarter of each
                    // tree, which on a hillside reads as a field of spikes.
                    const standId = typeof standIn === "object" ? standIn.tileId : standIn;
                    const spanX = (typeof standIn === "object" && standIn.w) || 1;
                    const spanY = (typeof standIn === "object" && standIn.h) || 1;
                    const found = this.sheetRectFor(standId, tileSize);
                    if (found) {
                        const placement = multiFoliagePlacement(
                            tileId, x, y, standId, spanX, spanY);
                        if (placement) {
                            if (!emittedFoliagePlacements.has(placement.key)) {
                                emittedFoliagePlacements.add(placement.key);
                                const placed = multiFoliagePlacements.get(placement.key);
                                const standSize = sheetSize(found.setNumber);
                                const base = placed && placed.parts.length
                                    ? Math.max(...placed.parts.map(part => surfaceAt(part.x, part.y)))
                                    : top;
                                const anchor = [
                                    placement.originX + spanX / 2,
                                    base,
                                    placement.originY + spanY / 2
                                ];
                                const painted = placed ? placed.parts : [];
                                const sourceParts = [];
                                for (let dr = 0; dr < spanY; dr++) {
                                    for (let dc = 0; dc < spanX; dc++) {
                                        const exact = painted.filter(part =>
                                            part.dc === dc && part.dr === dr);
                                        if (exact.length) {
                                            sourceParts.push(...exact);
                                            continue;
                                        }
                                        // A lone variant is a complete object
                                        // even where the repeating fill ends at
                                        // a ragged map edge. Complete its missing
                                        // texture quadrant in the nearest real
                                        // source group instead of drawing a
                                        // visibly sliced half-mountain.
                                        const nearest = painted.slice().sort((a, b) =>
                                            (Math.abs(a.dc - dc) + Math.abs(a.dr - dr))
                                            - (Math.abs(b.dc - dc) + Math.abs(b.dr - dr))
                                            || b.layer - a.layer)[0];
                                        if (nearest) sourceParts.push(Object.assign({}, nearest, { dc, dr }));
                                    }
                                }
                                // Every authored quadrant retains its own map
                                // layer and star pass. Together these subquads
                                // remain one shared billboard and one mountain.
                                for (const part of sourceParts) {
                                    const partRect = Object.assign({}, found, {
                                        sx: found.sx + part.dc * found.width,
                                        sy: found.sy + part.dr * found.height
                                    });
                                    const standGroup = groupFor(found.setNumber, true,
                                        part.above, false, part.layer);
                                    const x0 = part.dc - spanX / 2;
                                    const yTop = spanY - part.dr;
                                    billboardQuad(standGroup, anchor, [
                                        [x0, yTop],
                                        [x0 + 1, yTop],
                                        [x0 + 1, yTop - 1],
                                        [x0, yTop - 1]
                                    ], partRect, standSize);
                                    quadCount++;
                                }
                            }
                        } else {
                            const standGroup = groupFor(
                                found.setNumber, true, drawsAbove(tileId), false, mapLayer);
                            const standSize = sheetSize(found.setNumber);
                            const standParts = found.autotile
                                ? this.autotileQuads(standId, tileSize, tables)
                                : null;
                            const broad = 1;
                            const tall = foliageHeight;
                            // Several of them, each nudged off centre and sized
                            // differently so a wood does not expose the grid.
                            for (let n = 0; n < foliageDensity; n++) {
                                const scale = 1 + scatter(x, y, n * 3) * 0.5;
                                const wide = (broad * scale) / 2;
                                const high = tall * scale;
                                const room = Math.max(0, wide - 0.5);
                                const dx = (scatter(x, y, n * 3 + 1) - 0.5)
                                    * Math.min(foliageSpread, room * 2);
                                const dz = (scatter(x, y, n * 3 + 2) - 0.5)
                                    * foliageSpread;
                                const anchor = [x + 0.5 + dx, top, y + 0.5 + dz];
                                const half = high / 2;
                                const cutouts = standParts
                                    ? standParts.map(part => ({
                                        rect: part,
                                        x0: part.qx * wide - wide,
                                        x1: part.qx * wide,
                                        yTop: high - part.qy * half,
                                        yBot: high - (part.qy + 1) * half
                                    }))
                                    : [{ rect: found, x0: -wide, x1: wide, yTop: high, yBot: 0 }];
                                for (const cutout of cutouts) {
                                    billboardQuad(standGroup, anchor, [
                                        [cutout.x0, cutout.yTop],
                                        [cutout.x1, cutout.yTop],
                                        [cutout.x1, cutout.yBot],
                                        [cutout.x0, cutout.yBot]
                                    ], cutout.rect, standSize);
                                    quadCount++;
                                }
                            }
                        }
                    }
                    // The tiling art is the canopy seen from above, not the
                    // ground under it. Laying it flat as well shows as a mat of
                    // canopy at the foot of the trees standing on it, which is
                    // the join the whole model is trying to hide.
                    if (!foliageFloor) {
                        if (spanX === 1 && spanY === 1) continue;
                        // Large lone variants need their tiling art to close
                        // transparent gaps, but not as a second opaque mountain.
                        // A separate blended underlay contributes the authored
                        // colour without owning depth or overpowering shadows.
                        group = groupFor(
                            rect.setNumber, false, drawsAbove(tileId), true, mapLayer);
                    }
                }

                // Pitched roof cells replace their top-layer flat cap with sloped roof
                // planes + closing gable triangles spanning the connected building footprint.
                const pitch = layer === stack.length - 1 ? pitchedInfo.get(y * width + x) : null;
                if (pitch) {
                    const yBase = surface;
                    const yRidge = surface + pitch.ridgeH;
                    const emitRoofSlope = (corners) => {
                        const rParts = rect.autotile ? this.autotileQuads(drawId, tileSize, tables) : null;
                        if (rParts) {
                            const [tl, tr, br, bl] = corners;
                            const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
                            const bilerp = (u, v) => lerp3(lerp3(tl, tr, u), lerp3(bl, br, u), v);
                            for (const part of rParts) {
                                const u0 = part.qx * 0.5, v0 = part.qy * 0.5;
                                quad(group, [
                                    bilerp(u0, v0), bilerp(u0 + 0.5, v0),
                                    bilerp(u0 + 0.5, v0 + 0.5), bilerp(u0, v0 + 0.5)
                                ], part, size);
                                quadCount++;
                            }
                        } else {
                            quad(group, corners, rect, size);
                            quadCount++;
                        }
                    };
                    const emitGableWall = (a, b, c, d) => {
                        const gTile = roofWall.get(y * width + x) || wallTileAt(x, y) || tileId;
                        const gRect = this.sheetRectFor(gTile, tileSize) || rect;
                        const gGroup = groupFor(gRect.setNumber, false, drawsAbove(gTile), false, mapLayer);
                        const gSize = sheetSize(gRect.setNumber);
                        quad(gGroup, [a, b, c, d], gRect, gSize);
                        quadCount++;
                    };
                    if (pitch.ridgeAlongX) {
                        const ridgeZ = (pitch.minY + pitch.maxY + 1) / 2;
                        const half = Math.max(0.5, pitch.spanY / 2);
                        const hAt = z => yBase + pitch.ridgeH * Math.max(0, 1 - Math.abs(z - ridgeZ) / half);
                        const hN = hAt(y), hS = hAt(y + 1);
                        const westEnd = !pitch.cells.has(y * width + (x - 1));
                        const eastEnd = !pitch.cells.has(y * width + (x + 1));
                        if (y < ridgeZ && y + 1 > ridgeZ) {
                            emitRoofSlope([[x, hN, y], [x + 1, hN, y], [x + 1, yRidge, ridgeZ], [x, yRidge, ridgeZ]]);
                            emitRoofSlope([[x, yRidge, ridgeZ], [x + 1, yRidge, ridgeZ], [x + 1, hS, y + 1], [x, hS, y + 1]]);
                            if (westEnd) {
                                emitGableWall([x, hN, y], [x, yRidge, ridgeZ], [x, yBase, ridgeZ], [x, yBase, y]);
                                emitGableWall([x, yRidge, ridgeZ], [x, hS, y + 1], [x, yBase, y + 1], [x, yBase, ridgeZ]);
                            }
                            if (eastEnd) {
                                emitGableWall([x + 1, hS, y + 1], [x + 1, yRidge, ridgeZ], [x + 1, yBase, ridgeZ], [x + 1, yBase, y + 1]);
                                emitGableWall([x + 1, yRidge, ridgeZ], [x + 1, hN, y], [x + 1, yBase, y], [x + 1, yBase, ridgeZ]);
                            }
                        } else {
                            emitRoofSlope([[x, hN, y], [x + 1, hN, y], [x + 1, hS, y + 1], [x, hS, y + 1]]);
                            if (westEnd) emitGableWall([x, hN, y], [x, hS, y + 1], [x, yBase, y + 1], [x, yBase, y]);
                            if (eastEnd) emitGableWall([x + 1, hS, y + 1], [x + 1, hN, y], [x + 1, yBase, y], [x + 1, yBase, y + 1]);
                        }
                    } else {
                        const ridgeX = (pitch.minX + pitch.maxX + 1) / 2;
                        const half = Math.max(0.5, pitch.spanX / 2);
                        const hAt = vx => yBase + pitch.ridgeH * Math.max(0, 1 - Math.abs(vx - ridgeX) / half);
                        const hW = hAt(x), hE = hAt(x + 1);
                        const northEnd = !pitch.cells.has((y - 1) * width + x);
                        const southEnd = !pitch.cells.has((y + 1) * width + x);
                        if (x < ridgeX && x + 1 > ridgeX) {
                            emitRoofSlope([[x, hW, y], [ridgeX, yRidge, y], [ridgeX, yRidge, y + 1], [x, hW, y + 1]]);
                            emitRoofSlope([[ridgeX, yRidge, y], [x + 1, hE, y], [x + 1, hE, y + 1], [ridgeX, yRidge, y + 1]]);
                            if (southEnd) {
                                emitGableWall([x, hW, y + 1], [ridgeX, yRidge, y + 1], [ridgeX, yBase, y + 1], [x, yBase, y + 1]);
                                emitGableWall([ridgeX, yRidge, y + 1], [x + 1, hE, y + 1], [x + 1, yBase, y + 1], [ridgeX, yBase, y + 1]);
                            }
                            if (northEnd) {
                                emitGableWall([x + 1, hE, y], [ridgeX, yRidge, y], [ridgeX, yBase, y], [x + 1, yBase, y]);
                                emitGableWall([ridgeX, yRidge, y], [x, hW, y], [x, yBase, y], [ridgeX, yBase, y]);
                            }
                        } else {
                            emitRoofSlope([[x, hW, y], [x + 1, hE, y], [x + 1, hE, y + 1], [x, hW, y + 1]]);
                            if (southEnd) emitGableWall([x, hW, y + 1], [x + 1, hE, y + 1], [x + 1, yBase, y + 1], [x, yBase, y + 1]);
                            if (northEnd) emitGableWall([x + 1, hE, y], [x, hW, y], [x, yBase, y], [x + 1, yBase, y]);
                        }
                    }
                    continue;
                }

                // Ground face(s), lying flat at this cell's elevation. An
                // autotile is four quarter-cells, because its shape picks four
                // corners out of the sheet rather than one whole picture.
                const quads = rect.autotile
                    ? this.autotileQuads(drawId, tileSize, tables)
                    : null;
                if (quads) {
                    for (const part of quads) {
                        const px = x + part.qx * 0.5;
                        const pz = y + part.qy * 0.5;
                        quad(group, [
                            [px, surface, pz],
                            [px + 0.5, surface, pz],
                            [px + 0.5, surface, pz + 0.5],
                            [px, surface, pz + 0.5]
                        ], part, size);
                        quadCount++;
                    }
                } else {
                    const plane = width * height;
                    const layerInt = Number.isInteger(mapLayer) && mapLayer >= 0 && mapLayer < 4 ? mapLayer : -1;
                    const autotileAt = (nx, ny) => {
                        if (layerInt < 0 || nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
                        if (surfaceAt(nx, ny) !== top) return false;
                        return (mapData.data[layerInt * plane + ny * width + nx] || 0) >= 2048;
                    };
                    const splitN = autotileAt(x, y - 1);
                    const splitE = autotileAt(x + 1, y);
                    const splitS = autotileAt(x, y + 1);
                    const splitW = autotileAt(x - 1, y);
                    if (splitN || splitE || splitS || splitW) {
                        stitchedFlatQuad(group, x, y, surface, rect, size, splitN, splitE, splitS, splitW);
                    } else {
                        // North-west first: the quad's first corner takes the
                        // image's top-left texel, and a tile's top row belongs at
                        // the cell's north edge — winding it from the south flips
                        // every tile front-to-back on the ground.
                        quad(group, [
                            [x, surface, y],
                            [x + 1, surface, y],
                            [x + 1, surface, y + 1],
                            [x, surface, y + 1]
                        ], rect, size);
                    }
                    quadCount++;
                }
            }

            // A building's footprint gets no wall skirt: the facade already
            // stands there, and a second wall would z-fight with it.
            if (underFacade) continue;

            // A cliff face takes the *bottom* of the stack, not the top.
            //
            // The top of a cell is every layer drawn in order, and the topmost
            // is usually a decoration: grass over dirt, a tree over grass. Its
            // art is transparent everywhere the decoration is not, so using it
            // on a vertical face left the face see-through — a raised forest
            // stood on a rim of holes with the sky behind it. Layer zero is the
            // terrain, which is what the side of a step is made of.
            //
            // A wood is the exception: the step is the wood itself, so the face
            // wants the wood's art rather than the earth it grows out of.
            const foliageId = isFoliage ? stack.find(id => isFoliage(id)) : 0;
            const surfaceId = foliageId || stack[0];
            const surfaceRect = this.sheetRectFor(surfaceId, tileSize);
            if (!surfaceRect) continue;
            const surfaceLayer = groundLayers.find(entry => entry.tileId === surfaceId)?.layer || 0;
            const surfaceGroup = groupFor(surfaceRect.setNumber, false, false, false, surfaceLayer);
            const surfaceSize = sheetSize(surfaceRect.setNumber);
            const surfaceParts = surfaceRect.autotile
                ? this.autotileQuads(surfaceId, tileSize, tables)
                : null;

            // Walls, one per side whose neighbour sits lower. A cell outside the
            // map counts as elevation 0, so the map's rim is closed off rather
            // than floating.
            // `lx/ly` and `rx/ry` are the cells beyond this face's left and
            // right edges *as seen from outside it*, which is not the same as
            // west and east: the north face's left is the map's east. They
            // decide where a wall's end caps go.
            const neighbours = [
                { dx: 0, dy: 1, lx: -1, ly: 0, rx: 1, ry: 0,
                    corners: (a, b) => [[x, a, y + 1], [x + 1, a, y + 1], [x + 1, b, y + 1], [x, b, y + 1]] },
                { dx: 0, dy: -1, lx: 1, ly: 0, rx: -1, ry: 0,
                    corners: (a, b) => [[x + 1, a, y], [x, a, y], [x, b, y], [x + 1, b, y]] },
                { dx: -1, dy: 0, lx: 0, ly: -1, rx: 0, ry: 1,
                    corners: (a, b) => [[x, a, y], [x, a, y + 1], [x, b, y + 1], [x, b, y]] },
                { dx: 1, dy: 0, lx: 0, ly: 1, rx: 0, ry: -1,
                    corners: (a, b) => [[x + 1, a, y + 1], [x + 1, a, y], [x + 1, b, y], [x + 1, b, y + 1]] }
            ];
            const liftedWallId = roofWall.get(y * width + x) || 0;
            const ownWallId = wallTileAt(x, y);
            const wallId = liftedWallId && this.isWallAutotile(liftedWallId) ? liftedWallId : ownWallId;
            const scTile = isScenery ? (this.uprightTileAt(mapData, x, y, isScenery) || liftedWallId) : 0;
            const scPicRect = !wallId && scTile && scTile < 2048 ? this.sheetRectFor(scTile, tileSize) : null;
            const scPicGroup = scPicRect ? groupFor(scPicRect.setNumber, false, drawsAbove(scTile), false, surfaceLayer) : null;
            const scPicSize = scPicRect ? sheetSize(scPicRect.setNumber) : null;
            for (const side of neighbours) {
                const nx = x + side.dx;
                const ny = y + side.dy;
                const outside = nx < 0 || ny < 0 || nx >= width || ny >= height;
                const neighbourTop = outside ? 0 : surfaceAt(nx, ny);
                if (neighbourTop >= top) continue;
                // A wall knows what its own sides look like; anything else —
                // a cliff, a step, a raised wood — takes the terrain art of
                // the cell it belongs to, stretched over the drop.
                if (wallId) {
                    quadCount += wallFaceStack(side, x, y, top, neighbourTop, wallId);
                    continue;
                }
                if (scPicRect) {
                    const levels = Math.max(1, Math.round(top - neighbourTop));
                    for (let level = 0; level < levels; level++) {
                        const yTop = top - level;
                        const yBot = level === levels - 1 ? neighbourTop : yTop - 1;
                        quadCount += faceQuads(scPicGroup, side.corners(yTop, yBot), scPicRect, scPicSize, null);
                    }
                    continue;
                }
                quadCount += faceQuads(surfaceGroup, side.corners(top, neighbourTop),
                    surfaceRect, surfaceSize, surfaceParts);
            }
        }
    }

    // Typed arrays so the caller can hand them straight to BufferAttribute.
    const built = Array.from(groups.values()).filter(group => group.vertexCount > 0).map(group => ({
        setNumber: group.setNumber,
        billboard: group.billboard,
        // Which pass this belongs to: the ground, or the part drawn over the
        // characters so they can walk behind it.
        above: group.above,
        // A faint flat fill beneath a multi-cell foliage stand-in. It closes
        // the lone variant's transparent gaps without becoming a second opaque
        // copy of the mountain or taking depth from its soft shadows.
        underlay: group.underlay,
        // Declared standing art planted on the north edge of a flat footing is
        // already at its visible base; the billboard shader must not move it a
        // second half-cell towards the camera.
        edgeHinged: group.edgeHinged,
        // Original map plane. Transparent coplanar cut-outs use this as their
        // final tie-breaker, matching the 2D layer stack after depth has done
        // the real 3D occlusion work.
        layer: group.layer,
        // Billboards keep their anchor in `positions` and their corner in
        // `offsets`; the shader combines the two per frame.
        offsets: group.billboard ? Float32Array.from(group.offsets) : null,
        positions: Float32Array.from(group.positions),
        uvs: Float32Array.from(group.uvs),
        // What each quad may sample, so the shader can refuse to stray out of
        // its own tile however few pixels the tile has been shrunk to.
        bounds: Float32Array.from(group.bounds),
        // Only animated groups carry the stride; the rest would be all zeroes.
        anim: group.animated ? Float32Array.from(group.anim) : null,
        // 16-bit indices top out at 65535 vertices, which a large map passes.
        indices: group.vertexCount > 65535
            ? Uint32Array.from(group.indices)
            : Uint16Array.from(group.indices)
    }));

    // The height of every cell's surface, kept so that things drawn *over* the
    // scene — characters, events, the animations played on them — can stand on
    // what was built rather than on the flat ground beneath it.
    const surface = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) surface[y * width + x] = surfaceAt(x, y);
    }

    return {
        groups: built, quads: quadCount, surface, width, height,
        facade: { onFacade, z: facadeZ, y: facadeY, lift: facadeLift }
    };
};

//-----------------------------------------------------------------------------
// Tile classification
//
// Which tiles stand up and which lie flat cannot be derived from map data: a
// shopfront wall and a cliff edge are both simply impassable, so any heuristic
// over 2D flags sweeps up terrain along with buildings — on Moletown it
// produced facades fifty-one tiles tall. Classification is therefore authored,
// per tileset rather than per map, since tilesets are shared and a tile is the
// same kind of thing wherever it is painted.
//
// Stored beside the database as `Tilesets.r3d.json`, keyed by tileset id. A
// project without one behaves exactly as before.

Reactor3D.CLASS_AUTO = 0;      // fall back to the heuristic
Reactor3D.CLASS_GROUND = 1;    // always lies flat
Reactor3D.CLASS_UPRIGHT = 2;   // part of a standing object
Reactor3D.CLASS_SCENERY = 3;   // raises the ground it sits on
Reactor3D.CLASS_FOLIAGE = 4;   // a cut-out per cell, over ground that stays flat
Reactor3D.CLASS_PANEL = 5;     // stands still, faces a way, has a little depth

/**
 * The shape of a terrain painted as a single isolated cell.
 *
 * An autotile's 48 shapes are corner arrangements, and shape 46 is the one with
 * no neighbours at all — what the tileset draws for one lone cell of that
 * terrain. For a forest that is a single tree, for a range a single peak. It is
 * the picture the artist drew of the thing itself rather than of its inside,
 * which is exactly what a cut-out needs, and it costs nothing to author.
 */
Reactor3D.LONE_SHAPE = 46;

/*
 * Upright and scenery are both "stands up", and the difference is what the
 * tiles mean together. A building is one picture spanning a column of cells, so
 * its cells collapse into a single facade as tall as the run — Moletown draws
 * towers fifty tiles high that way. A forest or a mountain range is the same
 * tile repeated across an area; collapsing that gives a fifty-tile wall of
 * trees instead of fifty trees. Scenery therefore stands per cell, one tile
 * tall, and the ground still draws underneath it.
 */

Reactor3D.CLASSIFICATION_FILE = "Tilesets.r3d.json";

/**
 * A facade taller than this is treated as terrain instead.
 *
 * Buildings are bounded; a run spanning a third of the map is a cliff face or a
 * map-edge wall that happens to share the impassable flag. The cap keeps the
 * automatic guess from producing towers while an author has yet to classify a
 * tileset, and never overrides an explicit UPRIGHT.
 */
Reactor3D.AUTO_MAX_FACADE = 8;

Reactor3D._classification = null;

Reactor3D.setClassification = function(data) {
    this._classification = data || null;
};

Reactor3D.classification = function() {
    return this._classification;
};

/**
 * The id a class is stored under.
 *
 * Autotiles occupy 48 consecutive ids — one per shape — but a shape is a corner
 * arrangement, not a different kind of thing: a wall is a wall whichever of its
 * corners are joined. So a kind is classified once, at its base id, and every
 * shape reads that entry. (Flags are an MZ format and are still mirrored across
 * all 48; this file is ours, and keeping one entry per kind holds it to a few
 * hundred lines instead of tens of thousands.)
 */
Reactor3D.classKey = function(tileId) {
    if (tileId >= 2048 && tileId < 8192) {
        return 2048 + Math.floor((tileId - 2048) / 48) * 48;
    }
    return tileId;
};

/** How a tile behaves in 3D: explicit if classified, otherwise AUTO. */
Reactor3D.tileClass = function(tilesetId, tileId) {
    const all = this._classification;
    const forTileset = all && all.tilesets && all.tilesets[tilesetId];
    const value = forTileset && forTileset[this.classKey(tileId)];
    return value === this.CLASS_GROUND || value === this.CLASS_UPRIGHT
        || value === this.CLASS_SCENERY || value === this.CLASS_FOLIAGE
        || value === this.CLASS_PANEL
        ? value
        : this.CLASS_AUTO;
};

/**
 * The tile whose art covers the top of a raised wall.
 *
 * A wall autotile is a picture of a wall *face*: it has no top, so a wall
 * raised into a mass was capped with its own side art, which reads as a
 * building wearing its front as a hat. The roof is named in the classification
 * file where an author has said so, and derived from the sheet layout where A4
 * guarantees the pairing. Returns 0 when neither applies, and the caller then
 * leaves the tile alone rather than inventing one.
 */
Reactor3D.topFaceFor = function(tilesetId, tileId) {
    const key = this.classKey(tileId);
    const all = this._classification;
    const forTileset = all && all.materials && all.materials[tilesetId];
    const entry = forTileset && forTileset[key];
    const named = entry && entry.top;
    if (named > 0) return this.Geometry.autotileBase(named);
    return this.Geometry.roofForWall(key);
};

/** Optional per-tile raised wall height (1..512 tiles), or 0 for the map default. */
Reactor3D.sceneryHeightFor = function(tilesetId, tileId) {
    const key = this.classKey(tileId);
    const all = this._classification;
    const forTileset = all && all.materials && all.materials[tilesetId];
    const entry = forTileset && forTileset[key];
    const h = entry && Number(entry.height);
    return Number.isFinite(h) && h >= 1 && h <= 512 ? Math.round(h) : 0;
};

/** Roof style for a raised wall ('pitched' or 'flat'). */
Reactor3D.roofStyleFor = function(tilesetId, tileId) {
    const key = this.classKey(tileId);
    const all = this._classification;
    const forTileset = all && all.materials && all.materials[tilesetId];
    const entry = forTileset && forTileset[key];
    return entry && entry.roofStyle === "pitched" ? "pitched" : "flat";
};

/**
 * The tile a foliage cut-out takes its picture from.
 *
 * An autotile answers for itself — shape 46 of its own kind. Anything else has
 * to be pointed at its lone variant, because a B-E sheet has no rule about
 * where one sits relative to the tiling art; `standIns` in the classification
 * file records that, and a tile with no entry stands its own art up, which is
 * at least the tile the author painted.
 */
Reactor3D.standInFor = function(tilesetId, tileId) {
    if (tileId >= 2048 && tileId < 8192) return this.classKey(tileId) + this.LONE_SHAPE;
    const all = this._classification;
    const forTileset = all && all.standIns && all.standIns[tilesetId];
    const value = forTileset && forTileset[tileId];
    // Stored as [top-left tile, width, height] in tiles, since a lone variant
    // is usually drawn larger than the tile it stands in for.
    if (Array.isArray(value) && value[0] > 0) {
        return { tileId: value[0], w: value[1] || 1, h: value[2] || 1 };
    }
    return value > 0 ? value : tileId;
};

/*
 * Declared objects: "these tiles are one thing", and per tile, "this is how it
 * behaves inside that thing".
 *
 * Inferring the extent of an object from sheet adjacency cannot tell the last
 * piece of one picture from the first piece of the next — an ice mountain in
 * sheet columns 0-1 beside a rock mountain in columns 2-3, painted side by
 * side, welds into one four-wide object — and it says nothing at all about
 * autotile terrain. So it is declared, as a rectangle of the sheet with a role
 * per cell: S stands as part of the picture, F lies flat on the ground.
 */
Reactor3D.ROLE_STAND = "S";
Reactor3D.ROLE_FLAT = "F";

/** Where a B-E tile sits on its sheet, in whole tiles. */
Reactor3D.sheetCell = function(tileId) {
    // A5 lives on the A tab but is not an autotile: whole tiles, eight to a
    // row, exactly like B-G.
    if (tileId >= 1536 && tileId < 2048) {
        const local = tileId - 1536;
        return { setNumber: 4, col: local % 8, row: Math.floor(local / 8) };
    }
    const local = tileId % 256;
    return {
        setNumber: 5 + Math.floor(tileId / 256),
        col: (Math.floor(local / 128) % 2) * 8 + (local % 8),
        row: Math.floor((local % 256) / 8) % 16
    };
};

/** Tiles laid out as a plain grid of pictures: B-G and A5, but not A1-A4. */
Reactor3D.isPictureTile = function(tileId) {
    return tileId > 0 && tileId < 2048;
};

/**
 * The declared object a tile belongs to, and where it sits inside it.
 *
 * Returns `{ object, dc, dr, role }` or null. Autotiles never match: their id
 * encodes a corner arrangement rather than a position in a drawing.
 */
Reactor3D.objectAt = function(tilesetId, tileId) {
    if (!this.isPictureTile(tileId)) return null;
    const all = this._classification;
    const list = all && all.objects && all.objects[tilesetId];
    if (!list || !list.length) return null;
    const here = this.sheetCell(tileId);
    for (const object of list) {
        const origin = this.sheetCell(object.tile);
        if (origin.setNumber !== here.setNumber) continue;
        const dc = here.col - origin.col;
        const dr = here.row - origin.row;
        if (dc < 0 || dr < 0 || dc >= object.w || dr >= object.h) continue;
        const roles = object.roles || "";
        const role = roles[dr * object.w + dc] === this.ROLE_FLAT
            ? this.ROLE_FLAT : this.ROLE_STAND;
        return { object, dc, dr, role };
    }
    return null;
};

/** How a tile behaves inside its object; standing for anything unattached. */
Reactor3D.tileRole = function(tilesetId, tileId) {
    const found = this.objectAt(tilesetId, tileId);
    return found ? found.role : this.ROLE_STAND;
};

/** Tiles that draw as a cut-out per cell over ground that stays flat. */
Reactor3D.foliagePredicate = function(tilesetId) {
    return tileId => this.tileClass(tilesetId, tileId) === this.CLASS_FOLIAGE;
};

/** Tiles that stand still and face a direction. */
Reactor3D.panelPredicate = function(tilesetId) {
    return tileId => this.tileClass(tilesetId, tileId) === this.CLASS_PANEL;
};

/**
 * The predicate the geometry builder uses.
 *
 * An explicit class always wins. Where a tile is unclassified the flags supply
 * a guess — impassable or draws-above-characters — which is what lets a map
 * that has never been touched show something recognisable.
 */
/**
 * Tiles the 2D tilemap draws *above* characters — the star flag.
 *
 * In 2D this is what lets a character walk behind a tree or through a doorway:
 * the tilemap draws those tiles in its upper layer, over the sprites. In 3D the
 * ground is one picture behind every sprite, so nothing could ever be in front
 * of anyone and a character walked over the front of everything.
 *
 * Bit 0x10 is the flag, read the way the tilemap reads it.
 */
Reactor3D.abovePredicate = function(flags) {
    if (!flags) return null;
    return tileId => !!(flags[tileId] & 0x10);
};

Reactor3D.uprightPredicate = function(tilesetId, flags, options) {
    // Guessing is off by default. The flag heuristic was meant to let an
    // unclassified map show something recognisable, but "impassable or draws
    // above characters" covers a great deal of ordinary terrain: on a world map
    // it stood mountains and forests on end, and since a facade is one plane at
    // its run's southern edge, everything behind that plane vanished. The
    // result was scenery the author never placed and scenery they did place
    // going missing. A map with no classification now renders flat, which is at
    // least the map they drew.
    const guess = !!(options && options.guess) && !!flags;
    return tileId => {
        // A role beats a class: inside a declared object the author has said
        // which parts meet the ground, and a launch pad stays on the floor
        // however its tiles are flagged.
        if (this.tileRole(tilesetId, tileId) === this.ROLE_FLAT) return false;
        const explicit = this.tileClass(tilesetId, tileId);
        if (explicit === this.CLASS_UPRIGHT) return true;
        // Any other explicit class settles it. Falling through to the guess
        // here let a scenery tile join a facade as well as standing on its own
        // cell, so a forest was both dotted across the ground and welded into a
        // wall behind itself.
        if (explicit !== this.CLASS_AUTO) return false;
        if (!guess) return false;
        const flag = flags[tileId] || 0;
        return (flag & 0x10) !== 0 || (flag & 0x0f) === 0x0f;
    };
};

/**
 * Tiles that stand on their own cell rather than joining a facade.
 *
 * Never guessed: there is nothing in the 2D flags that distinguishes a forest
 * from a shopfront, which is the whole reason classification is authored.
 */
Reactor3D.sceneryPredicate = function(tilesetId) {
    return tileId => this.tileClass(tilesetId, tileId) === this.CLASS_SCENERY;
};

/** True where a tile has been classified rather than guessed. */
Reactor3D.isClassified = function(tilesetId, tileId) {
    return this.tileClass(tilesetId, tileId) !== this.CLASS_AUTO;
};

/** An empty classification file, ready to be filled in by the editor. */
Reactor3D.createClassification = function() {
    return { version: 1, tilesets: {} };
};

Reactor3D._classificationPromise = null;

/**
 * Fetch the classification file once per session.
 *
 * Only a 3D map asks for it, so a 2D project issues no extra request. A missing
 * file is the ordinary state rather than an error: every tile then falls back
 * to the flag heuristic, which is what an unclassified project already gets.
 */
Reactor3D.loadClassification = function() {
    if (this._classificationPromise) return this._classificationPromise;
    if (typeof XMLHttpRequest === "undefined") return Promise.resolve();

    this._classificationPromise = new Promise(resolve => {
        const url = "data/" + this.CLASSIFICATION_FILE;
        const xhr = new XMLHttpRequest();
        xhr.open("GET", url);
        xhr.overrideMimeType("application/json");
        xhr.onload = () => {
            if (xhr.status < 400) {
                try {
                    this.setClassification(JSON.parse(xhr.responseText));
                } catch (e) {
                    console.error(`Reactor3D: ${this.CLASSIFICATION_FILE} is not valid JSON.`, e);
                }
            }
            resolve();
        };
        xhr.onerror = () => resolve();
        xhr.send();
    });
    return this._classificationPromise;
};

//-----------------------------------------------------------------------------
// Reactor3D.MapScene
//
// A three.js scene built from one map. Meshes are grouped by tileset sheet, so
// the whole ground is a handful of draw calls however large the map.

/**
 * The world point a standing place actually resolves to.
 *
 * The lift runs along the billboard's up axis, not the world's, because that
 * is how the courses of a cut-out are stacked. Anything that wants to sit
 * against the art has to travel the same way to get there.
 */
Reactor3D.pointOf = function(camera, x, stand, out) {
    const up = this.billboardUp(camera);
    const lift = stand.lift || 0;
    // Standing on the art means standing where the art is. The shader steps
    // every cut-out half a cell towards the camera, so a sprite placed without
    // that step is half a cell further away than the picture it belongs to —
    // and under a pitched camera "further away" reads as "higher up the
    // screen". A sign on a shopfront floated half a tile above its own board.
    const step = stand.onArt ? this.footward(camera, this._footScratch || (this._footScratch = { x: 0, y: 0, z: 0 })) : null;
    // `out`: a record the caller keeps and reads at once (a sprite asks every frame).
    const point = out || {};
    point.x = x + up.x * lift + (step ? step.x : 0);
    point.y = stand.height + up.y * lift;
    point.z = stand.z + up.z * lift + (step ? step.z : 0);
    return point;
};

/**
 * Half a cell towards the camera, along the ground.
 *
 * The same step the billboard shader takes, and for the same reason: a thing
 * standing on a cell fills it front to back, and what the eye reads as "where
 * it stands" is the near edge of that circle rather than its centre. Kept
 * horizontal, so it moves a sprite nearer without lifting it.
 */
Reactor3D.footward = function(camera, out) {
    // Read straight off the camera's own matrix, which is where the shader
    // reads it: the third column is the axis pointing back towards the camera.
    // No THREE.Vector3, so this is a plain calculation that can be checked
    // without a renderer — and one fewer allocation per sprite per frame.
    const m = camera && camera.matrixWorld && camera.matrixWorld.elements;
    if (!m) return null;
    const x = m[8];
    const z = m[10];
    // Flattened onto the ground, so it moves a sprite nearer without lifting
    // it. An overhead camera has no horizontal direction to step along and
    // needs none: nothing is foreshortened when it is looked at square on.
    const reach = Math.hypot(x, z);
    if (!(reach > 0.0001)) return null;
    const scale = 0.5 / reach;
    if (!out) return { x: x * scale, y: 0, z: z * scale };
    out.x = x * scale; out.y = 0; out.z = z * scale;
    return out;
};

/** The up axis a cut-out is built on: world up, leaned by the tilt. */
Reactor3D.billboardUp = function(camera) {
    // One shared vector: asked twice per character sprite per frame, and
    // every caller reads it on the spot. Nobody keeps it.
    const up = (this._billboardUpScratch || (this._billboardUpScratch = new THREE.Vector3())).set(0, 1, 0);
    if (camera && this.BILLBOARD_TILT) {
        const cache = this._billboardUpCache || (this._billboardUpCache = new WeakMap());
        let entry = cache.get(camera);
        const rotation = camera.quaternion, tilt = this.BILLBOARD_TILT;
        if (!entry || entry.x !== rotation.x || entry.y !== rotation.y || entry.z !== rotation.z || entry.w !== rotation.w || entry.tilt !== tilt) {
            if (!entry) { entry = { value: new THREE.Vector3() }; cache.set(camera, entry); }
            const leaning = (this._billboardLeanScratch || (this._billboardLeanScratch = new THREE.Vector3()))
                .set(0, 1, 0).applyQuaternion(rotation);
            entry.value.set(0, 1, 0).lerp(leaning, tilt).normalize();
            entry.x = rotation.x; entry.y = rotation.y; entry.z = rotation.z; entry.w = rotation.w; entry.tilt = tilt;
        }
        up.copy(entry.value);
    }
    return up;
};

/**
 * Where in the world a character is standing, for drawing purposes.
 *
 * Normally the southern edge of its own cell at ground level — `screenY` in 2D
 * is `scrolledY * tileHeight + tileHeight`, so a character's feet are on the
 * bottom edge of the tile it stands on, and props are planted the same way.
 *
 * But a cell whose art was stood into a wall is no longer where the map says
 * it is: its picture has moved onto a vertical plane at the wall's footing,
 * some courses up. A sign hanging on that wall has to move with it. Left on
 * the ground it sat at the wrong height *and* the wrong depth, and the depth
 * is what made it slide against its own wall as the camera panned — two
 * surfaces at different distances do not move together.
 *
 * Only things that stay put are put on the wall. A character crossing in front
 * of a building is standing on the street, whatever the cell behind it was
 * turned into.
 */
Reactor3D.standingPlaceFor = function(character, out) {
    const map = typeof $dataMap !== "undefined" ? $dataMap : null;
    const x = Math.round(character._realX);
    const y = Math.round(character._realY);
    // The middle of the cell, which is where the cell is — the same place a
    // prop standing on it is anchored. RPG Maker draws a sprite's feet on the
    // bottom edge of its cell, and that is a 2D screen convention rather than
    // a world position; taking it literally put every character half a tile
    // south of the square it occupies, which is invisible head-on and swings
    // into view as the camera comes round.
    // On the terrain and the pieces it walks (its air is counted from there, as a model's is);
    // a jump or a fall (reactor_physics) lifts the character by its air.
    const floor = this.characterGround ? this.characterGround(map, character) : this.elevationAt(map, x, y);
    // `out`: a record the caller keeps and reads at once (a sprite asks every frame).
    const ground = out || {};
    ground.height = floor + (character._reactorLift || 0) + (character._reactorAir || 0);
    ground.z = character._realY + 0.5;
    ground.lift = 0;
    if (ground.onArt) ground.onArt = false;
    if (typeof character.eventId !== "function") return ground;
    if (character.isMoving && character.isMoving()) return ground;

    /*
     * A route only disqualifies an event that actually goes somewhere.
     *
     * Pinning a walking event to a wall would carry it up the facade as it
     * crossed the cell, so having a move route used to rule the facade out
     * flatly. But most routes on scenery do not walk: they turn, wait, toggle
     * a switch, or play a step animation, and the event stands exactly where
     * the author put it for the whole game.
     *
     * The cap on a building is one of those — a custom route that never
     * leaves its cell — and the flat rule left it on the ground while the
     * building it belongs to stood up without it.
     *
     * So the question is not whether the event has a route but whether it has
     * left home. An event still on its own square belongs to whatever was
     * built there; one that has walked off does not, and drops to the ground
     * the moment it moves.
     */
    const data = typeof character.event === "function" ? character.event() : null;

    // Said outright by the author, and so believed outright: an event that has
    // asked to stand on the ground stands on it even where a building was
    // painted over its cell.
    if (data && this.eventStaysOnGround(data.note)) return ground;

    const page = data && character.page ? character.page() : null;
    if (page && page.moveType) {
        if (!data || x !== data.x || y !== data.y) return ground;
    }

    const facade = this.facadeAt(x, y);
    // `onArt` because this is no longer a thing standing on the ground: its
    // picture has moved onto a cut-out, and it has to be placed the way a
    // cut-out is placed.
    if (!facade) return ground;
    const onArt = out || {};
    onArt.height = facade.height + (character._reactorLift || 0) + (character._reactorAir || 0);
    onArt.z = facade.z;
    onArt.lift = facade.lift;
    onArt.onArt = true;
    return onArt;
};

/**
 * Where a cell's art was stood up, if it was.
 *
 * Returns `{ z, height }` — the depth of the wall plane and how far up it the
 * cell sits — or null for a cell that stayed on the ground. Anything drawn
 * over the scene at a cell has to ask this, because the art it is standing
 * against may no longer be where the map says the cell is.
 */
Reactor3D.facadeAt = function(x, y) {
    return this.facadeIn(this._facade, x, y);
};

/**
 * The same question against a particular table.
 *
 * The running game has one map and keeps its facade on `Reactor3D`, but the
 * editor holds a scene of its own and has to ask about that one — its 3D view
 * has to stand an event against the same wall the game will.
 */
Reactor3D.facadeIn = function(facade, x, y) {
    if (!facade || x < 0 || y < 0 || x >= facade.width || y >= facade.height) return null;
    const at = y * facade.width + x;
    if (!facade.onFacade[at]) return null;
    // `height` is the wall's footing; `lift` is how far up it this cell sits,
    // measured along the billboard's up axis rather than the world's.
    return { z: facade.z[at], height: facade.y[at], lift: facade.lift[at] };
};

/**
 * The height of the surface a character standing on this cell rests on.
 *
 * Elevation says how high the *ground* is; it says nothing about a shop with a
 * raised roof, a plinth, or a rise of scenery. An event standing on a shop's
 * roof was therefore projected at street level while its roof was drawn three
 * tiles up, and because a perspective camera moves a raised point differently
 * from a ground one, the sign did not merely sit low — it slid sideways and
 * vertically against its own roof as the view moved.
 *
 * The build records what every cell's surface came out at; this reads it back.
 * Falls through to plain elevation before a scene exists, and for a flat cell
 * the two are the same number, so ordinary ground is untouched.
 */
Reactor3D.surfaceHeightAt = function(mapData, x, y) {
    const surface = this._surface;
    if (surface && x >= 0 && y >= 0 && x < surface.width && y < surface.height) {
        const value = surface.heights[y * surface.width + x];
        if (Number.isFinite(value)) return value;
    }
    return this.elevationAt(mapData, x, y);
};

/**
 * Everything about where one event is being drawn, in one line of console.
 *
 * Placing a flat sprite over a 3D world has several independent ways of going
 * subtly wrong — the cell it reads, the height it projects at, the camera it
 * projects through, the scale it lands at, whether the tile under it was built
 * as geometry — and from a screenshot they all look identical: the thing is in
 * the wrong place. This reports all of them together so the wrong one can be
 * picked out rather than guessed at.
 *
 * Call `Reactor3D.probeEvent(12)` in the console, or `Reactor3D.probeEvent()`
 * for the player.
 */
Reactor3D.probeEvent = function(eventId) {
    if (typeof $gameMap === "undefined" || !$gameMap) return "no map";
    const character = eventId === undefined || eventId === null
        ? $gamePlayer
        : $gameMap.event(eventId);
    if (!character) return `no event ${eventId}`;

    const viewport = this.viewport();
    const camera = viewport && viewport.camera();
    const x = character._realX;
    const y = character._realY;
    const cx = Math.round(x);
    const cy = Math.round(y);

    // The tile stack under it, and what each tile was classified as: this is
    // what decides whether the cell was built as standing geometry.
    const tilesetId = this.currentTilesetId();
    const stack = [];
    if ($dataMap && Array.isArray($dataMap.data)) {
        const plane = $dataMap.width * $dataMap.height;
        for (let z = 0; z < 4; z++) {
            const tileId = $dataMap.data[z * plane + cy * $dataMap.width + cx] || 0;
            if (tileId) {
                stack.push({
                    z, tileId,
                    class: this.tileClass(tilesetId, tileId),
                    classified: this.isClassified(tilesetId, tileId),
                    star: !!(this.currentFlags()[tileId] & 0x10)
                });
            }
        }
    }

    const sprite = (SceneManager._scene && SceneManager._scene._spriteset
        && (SceneManager._scene._spriteset._characterSprites || [])
            .find(each => each._character === character)) || null;

    const ground = this.elevationAt($dataMap, cx, cy);
    const surface = this.surfaceHeightAt($dataMap, cx, cy);
    const at = height => {
        const point = camera ? this.projectToScreen(camera, x + 0.5, height, y + 1) : null;
        return point ? { x: Math.round(point.x), y: Math.round(point.y) } : null;
    };

    return {
        event: eventId === undefined ? "player" : eventId,
        cell: { x, y, rounded: [cx, cy] },
        // A tile graphic means the event may have been built into the scene as
        // a prop instead of drawn as a sprite.
        tileGraphic: (character._tileId || 0) || null,
        isProp: this.isEventProp(character.eventId ? character.eventId() : -1),
        heights: { ground, surface },
        projected: { atGround: at(ground), atSurface: at(surface) },
        sprite: sprite
            ? {
                x: Math.round(sprite.x), y: Math.round(sprite.y),
                scale: Number(sprite.scale.x.toFixed(3)),
                visible: sprite.visible, z: sprite.z,
                anchor: sprite.anchor ? [sprite.anchor.x, sprite.anchor.y] : null,
                height: sprite.height
            }
            : "no sprite found",
        camera: camera
            ? {
                position: ["x", "y", "z"].map(k => Number(camera.position[k].toFixed(3))),
                fov: camera.fov
            }
            : "no camera",
        focus: $gamePlayer ? [$gamePlayer._realX, $gamePlayer._realY] : null,
        // Where the builder put the standing art for this same cell, so the two
        // can be compared directly instead of eyeballed against a screenshot.
        prop: (() => {
            const declared = this.objectAt(tilesetId, (stack[stack.length - 1] || {}).tileId);
            if (!declared) return null;
            const object = declared.object;
            const centreX = cx + 0.5;
            const centreZ = cy + 0.5;
            const point = camera
                ? this.projectToScreen(camera, centreX, surface, centreZ) : null;
            return {
                object: { tile: object.tile, w: object.w, h: object.h },
                anchor: [centreX, surface, centreZ],
                screen: point ? { x: Math.round(point.x), y: Math.round(point.y) } : null
            };
        })(),
        scale: (() => {
            const stand = camera ? this.standScaleAt(camera, x + 0.5, ground, y + 1) : null;
            return {
                stand: stand
                    ? { x: Number(stand.x.toFixed(3)), y: Number(stand.y.toFixed(3)) }
                    : null,
                billboard: camera
                    ? Number(this.screenScaleAt(camera, x + 0.5, ground, y + 1).toFixed(3))
                    : null
            };
        })(),
        tiles: stack,
        graphicsHeight: typeof Graphics !== "undefined" ? Graphics.height : null,
        tileSize: this.currentTileSize()
    };
};

/**
 * The tiles that events put on the map.
 *
 * A door, a sign, a chest, a barrel — an enormous amount of what an author
 * actually stands up is placed as an event with a tile graphic rather than
 * painted into a layer. The scene is built from `mapData.data`, which those
 * tiles are not in, so they stayed resolutely flat while the identical tile
 * painted one cell over stood up properly. That is the whole of the "3D
 * objects work but doors and signs look 2D" split: it was never about sprites.
 *
 * Read from the map data rather than `$gameMap`, because the scene is built
 * before the interpreter is set up and `$gameMap` has nothing to say yet. The
 * first page carrying a tile is the one taken, which is right for the static props
 * this is for and is why moving events are left out below.
 */
Reactor3D.eventTiles = function(mapData) {
    const found = [];
    if (!mapData || !Array.isArray(mapData.events)) return found;
    for (const event of mapData.events) {
        if (!event || !Array.isArray(event.pages)) continue;
        // Anything that walks keeps its sprite: a prop is baked into the scene
        // at build time and cannot follow an event around, so an event that
        // moves would leave its 3D self behind and travel as an invisible
        // ghost. Props do not move; that is what makes them props.
        if (event.pages.some(page => page && page.moveType)) continue;
        for (const page of event.pages) {
            const tileId = page && page.image && page.image.tileId;
            if (!tileId) continue;
            // The note travels with it: whether this becomes part of the map
            // is the author's to say, and this is the only place it is asked.
            found.push({ id: event.id, x: event.x, y: event.y, tileId, note: event.note });
            break;
        }
    }
    return found;
};

/**
 * The map, with those tiles written into it.
 *
 * Injecting them into a copy of the tile data means they go through exactly
 * the same classification, geometry and lighting as a painted tile — an event
 * door is the same box as a painted one, with no second code path to keep in
 * step. The copy is shallow apart from `data`, and the original is never
 * touched, so the map RPG Maker and every plugin sees is unchanged.
 *
 * Only tiles the author has classified as standing are taken. An unclassified
 * or flat one is left as the sprite it always was, so this can never quietly
 * change how an existing map looks.
 */
/**
 * How an event with a character-sheet graphic should stand in 3D.
 *
 * An event whose graphic is a *tile* already inherits that tile's 3D class —
 * `mapWithEventTiles` writes it into the map before any geometry is built, so
 * a shopfront placed as an event is a shopfront. An event drawn from a
 * character sheet has no tile to inherit from and no way to say what it is, so
 * it says so in its own note, beside the `<3d>` that makes a map 3D at all:
 *
 *   <3d panel>          a plane that stands still and faces the default view
 *   <3d panel east>     a plane facing the direction named
 *   <3d upright>        a cut-out that does not turn with the camera
 *   <3d flat>           lying on the ground
 *
 * No note means what it has always meant: a cut-out that turns to face the
 * camera, which is right for anything a character-shaped, and wrong for an
 * animated piece of a city that ought to sit in the world with the painted
 * buildings beside it.
 *
 * Returns null when the note asks for nothing, so a caller can tell "no
 * opinion" from "explicitly a billboard".
 */
Reactor3D.eventShapeFromNote = function(note) {
    if (typeof note !== "string" || !note) return null;
    const found = /<3d\s+(panel|upright|flat)(?:\s+(north|south|east|west))?\s*>/i.exec(note);
    if (!found) return null;
    return {
        shape: found[1].toLowerCase(),
        // Stated or not; a panel with no direction faces the way the map is
        // first shown, which is what an author drawing a facade expects.
        facing: (found[2] || "south").toLowerCase()
    };
};

/**
 * Whether an event refuses to join whatever is built at its cell.
 *
 *   <3d ground>        stand on the ground, never on the object at this cell
 *   <no 3d object>     the same thing said the other way round
 *
 * Painting a group on the map takes everything standing on those cells and
 * makes it one object, which is exactly right for the things that *are* the
 * building: an animated sign, a lit window, a swinging shop door. They ride the
 * building's plane, so they hold still against it as the camera comes round,
 * which is the whole reason grouping exists.
 *
 * It is wrong for anything merely passing through. A character walking behind a
 * shop crosses its cells, and the moment they stop walking they are pinned to
 * the shopfront and carried up it — because "is this part of the building?" and
 * "is this standing on the building's square?" are the same question to
 * everything except the author.
 *
 * So the author answers it. Only for the exceptions: a townsperson who walks is
 * already excluded by having left home, and the tag is for the ones that stand
 * still somewhere a building was painted.
 */
Reactor3D.eventStaysOnGround = function(note) {
    if (typeof note !== "string" || !note) return false;
    return /<\s*3d\s+ground\s*>/i.test(note) || /<\s*no\s+3d\s+object\s*>/i.test(note);
};

/** The turn about the vertical axis that points a plane the named way. */
Reactor3D.facingRotation = function(facing) {
    const turns = { south: 0, east: Math.PI / 2, north: Math.PI, west: -Math.PI / 2 };
    const asked = turns[String(facing || "south").toLowerCase()];
    return asked === undefined ? 0 : asked;
};

Reactor3D.mapWithEventTiles = function(mapData, tilesetId) {
    Reactor3D._eventProps = null;
    if (!mapData || !Array.isArray(mapData.data)) return mapData;

    const isUpright = this.uprightPredicate(tilesetId);
    const candidates = this.eventTiles(mapData).filter(tile =>
        // An event that has said it stands on the ground is not written into
        // the map as a standing prop either. The tag means one thing — "I am
        // not part of what is built here" — and it would be a poor sort of
        // exemption that applied to the building beside it and not to the
        // building it was about to become.
        !this.eventStaysOnGround(tile.note)
        && this.isClassified(tilesetId, tile.tileId) && isUpright(tile.tileId));
    if (!candidates.length) return mapData;

    const { width, height } = mapData;
    const plane = width * height;
    const data = Array.isArray(mapData.data) ? mapData.data.slice() : mapData.data;
    const claimed = new Set();

    for (const tile of candidates) {
        if (tile.x < 0 || tile.y < 0 || tile.x >= width || tile.y >= height) continue;
        const cell = tile.y * width + tile.x;
        // The first free tile layer over that cell. A prop that would have to
        // overwrite painted art is skipped rather than allowed to erase it.
        let placed = false;
        for (let z = 0; z < 4; z++) {
            if (data[z * plane + cell]) continue;
            data[z * plane + cell] = tile.tileId;
            placed = true;
            break;
        }
        if (placed) claimed.add(tile.id);
    }
    if (!claimed.size) return mapData;

    Reactor3D._eventProps = claimed;
    return Object.assign(Object.create(Object.getPrototypeOf(mapData) || Object.prototype),
        mapData, { data });
};

/**
 * Whether this event is now standing in the scene, and so must not also be
 * drawn flat over it — otherwise a door appears twice, once lying down.
 */
Reactor3D.isEventProp = function(eventId) {
    return !!(this._eventProps && this._eventProps.has(eventId));
};

Reactor3D.MapScene = function() {
    this.initialize(...arguments);
};

Reactor3D.MapScene.prototype.initialize = function(mapData, bitmaps, options) {
    // A new map: its own reflections, captured once something in it shines. (Not for the world of a
    // neighboring map built beside the one being played: `options.body`.)
    if (Reactor3D.Reflections && !(options && options.body)) Reactor3D.Reflections.reset();
    // Whether this is a neighbor's world, not the map played (set before the first `clear`, which a build begins with).
    this._rrBody = !!(options && options.body);
    // The sides a neighbor's world stands on have no land of their own (reactor_3d_surround.js).
    this._surroundNone = (options && options.surroundNone) || null;
    this._surroundOrigin = (options && options.surroundOrigin) || null;
    // Where this map's ground is drawn (`shift`: 0 for the map being played, a neighbor's place beside it) and
    // where the map lies in the world it is one map of (`place`): its paint is read in its own tiles, and its
    // ground's grain and wandering edges are the world's, the same whichever map of it is being played.
    this._groundFrame = { shift: new THREE.Vector3(), place: new THREE.Vector3(this._surroundOrigin ? this._surroundOrigin.x : 0, 0, this._surroundOrigin ? this._surroundOrigin.z : 0) };
    this._scene = new THREE.Scene();
    // Its own place never moves: what under it stands still is not worked out again each frame (StillGroup).
    Reactor3D.StillGroup.hold(this._scene);
    this._materials = [];
    this._meshes = [];
    this._textures = [];
    this._animated = [];
    this._frame = -1;
    this.build(mapData, bitmaps, options);
};

/**
 * Show an animation frame of the A1 water and waterfalls.
 *
 * The frames live side by side in the same sheet, so this slides UVs rather
 * than rebuilding anything: a 200x200 map animates without touching its
 * geometry. Matches `Tilemap._drawAutotile` — the still surface cycles
 * 0,1,2,1 and a waterfall runs 0,1,2.
 */
/**
 * Where this scene stood a cell's art up, if it did.
 *
 * See `Reactor3D.facadeAt` — this is the same answer for a scene held on its
 * own rather than for the map the game is running.
 */
Reactor3D.MapScene.prototype.facadeAt = function(x, y) {
    return Reactor3D.facadeIn(this._facade, x, y);
};

Reactor3D.MapScene.prototype.setAnimationFrame = function(frame) {
    const next = Math.floor(frame) || 0;
    if (next === this._frame || !this._animated || !this._animated.length) return;
    this._frame = next;

    const surface = [0, 1, 2, 1][((next % 4) + 4) % 4];
    const waterfall = ((next % 3) + 3) % 3;
    for (const entry of this._animated) {
        const uv = entry.geometry.getAttribute("uv");
        const bounds = entry.geometry.getAttribute("uvBounds");
        for (let i = 0; i < entry.base.length; i += 2) {
            const du = entry.stride[i];
            const dv = entry.stride[i + 1];
            const offsetU = du * surface;
            const offsetV = dv * waterfall;
            uv.array[i] = entry.base[i] + offsetU;
            uv.array[i + 1] = entry.base[i + 1] + offsetV;
            if (bounds && entry.baseBounds) {
                const at = (i / 2) * 4;
                bounds.array[at] = entry.baseBounds[at] + offsetU;
                bounds.array[at + 1] = entry.baseBounds[at + 1] + offsetV;
                bounds.array[at + 2] = entry.baseBounds[at + 2] + offsetU;
                bounds.array[at + 3] = entry.baseBounds[at + 3] + offsetV;
            }
        }
        uv.needsUpdate = true;
        if (bounds) bounds.needsUpdate = true;
    }
};

/**
 * What actually got built, for when the view comes up empty.
 *
 * An empty 3D canvas has several causes that look identical on screen — no
 * meshes, no textures, a camera pointing somewhere else — and none of them
 * raise an error. The counts tell them apart in one line.
 */
Reactor3D.MapScene.prototype.report = function() {
    return {
        meshes: this._meshes.length,
        textures: this._textures.length,
        children: this._scene ? this._scene.children.length : 0
    };
};

/**
 * The world-space box the built geometry occupies.
 *
 * Paired with the camera's position, this answers the only question an empty
 * 3D view leaves open once the meshes are known to exist: whether the camera
 * is anywhere near them.
 */
Reactor3D.MapScene.prototype.extent = function() {
    const box = new THREE.Box3();
    for (const mesh of this._meshes) {
        if (!mesh.geometry) continue;
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) box.union(mesh.geometry.boundingBox);
    }
    if (box.isEmpty()) return "empty";
    const round = value => Math.round(value * 10) / 10;
    return `${round(box.min.x)},${round(box.min.y)},${round(box.min.z)}`
        + ` .. ${round(box.max.x)},${round(box.max.y)},${round(box.max.z)}`;
};

/** The canvas the 3D pass draws on, for diagnostics. */
Reactor3D.Viewport.prototype.canvas = function() {
    return this._canvas;
};

/**
 * A parallax-mapped map's picture, laid flat as the ground it is.
 *
 * On a parallax map the art is the parallax and the tile layers are
 * scaffolding: a blank tile for passability, a handful of real tiles for the
 * things that stand up. Reactor's 3D view read only the tiles, so a room drawn
 * as a 3,504 x 1,392 painting came out as whatever its filler tile happened to
 * be — on Freelancers' maps, one opaque black autotile across the entire floor,
 * which is a map that renders perfectly and shows nothing but the seams where
 * the few real tiles sit.
 *
 * Only a *zero* parallax is laid down, which is what the `!` prefix means:
 * `Game_Map.parallaxOx` returns a plain multiple of the tile size for those, so
 * the image is pinned to the map at one image pixel per map pixel and the
 * placement is exact. A looping or scrolling parallax is a moving backdrop
 * rather than a floor and is left alone — it is not ground and pretending
 * otherwise would nail the sky to the map.
 */
Reactor3D.parallaxIsGround = function(mapData) {
    const name = mapData && mapData.parallaxName;
    if (!name) return false;
    if (mapData.parallaxLoopX || mapData.parallaxLoopY) return false;
    // ImageManager where there is one; the editor draws this same scene with no
    // game loaded, and the rule is a single character either way.
    if (typeof ImageManager !== "undefined" && ImageManager
        && typeof ImageManager.isZeroParallax === "function") {
        return ImageManager.isZeroParallax(name);
    }
    return name.charAt(0) === "!";
};

/**
 * Every parallax that is ground on this map, in the order they stack.
 *
 * The map's own is one of them. A parallax *plugin* can declare more, and
 * MultiParallax's are readable here because it takes them from the map note —
 * `<MultiParallax>` blocks with an `image:` line, the same `!` prefix deciding
 * whether each is pinned to the map or a moving backdrop.
 *
 * Layers the author adds with a plugin *command* are deliberately absent. They
 * do not exist until an event runs, so there is nothing to read at the moment a
 * map is built; the running game gains them when the command executes and the
 * editor cannot know about them at all.
 */
Reactor3D.parallaxGroundLayers = function(mapData) {
    const layers = [];
    if (this.parallaxIsGround(mapData)) {
        layers.push({ name: mapData.parallaxName, z: 0 });
    }
    for (const layer of this.noteParallaxLayers(mapData)) {
        // The same rule as the map's own: pinned to the map is ground, and
        // anything that scrolls or loops is a backdrop and left alone.
        if (!layer.name.startsWith("!")) continue;
        if (layer.scrollX || layer.scrollY) continue;
        layers.push(layer);
    }
    // Stacked the way the plugin stacks them, so a decal declared over a floor
    // is drawn over that floor here too.
    return layers.sort((a, b) => a.z - b.z);
};

/** `<MultiParallax>` blocks in a map note, as plain records. */
Reactor3D.noteParallaxLayers = function(mapData) {
    const note = mapData && mapData.note;
    if (!note || note.indexOf("<MultiParallax>") < 0) return [];
    const found = [];
    const blocks = /<MultiParallax>([\s\S]*?)<\/MultiParallax>/gi;
    let block;
    while ((block = blocks.exec(note)) !== null) {
        const props = {};
        for (const line of block[1].split("\n")) {
            const pair = line.match(/^\s*(\w+)\s*:\s*(.+?)\s*$/);
            if (pair) props[pair[1].toLowerCase()] = pair[2];
        }
        if (!props.image) continue;
        found.push({
            name: props.image,
            z: Number(props.z || 0),
            scrollX: Number(props.scrollx || 0),
            scrollY: Number(props.scrolly || 0),
            opacity: props.opacity === undefined ? 255 : Number(props.opacity)
        });
    }
    return found;
};

/**
 * Which parallax a bitmap came from, by name.
 *
 * A sprite holds a Bitmap and a Bitmap remembers the URL it was loaded from,
 * which is the only thread back to the name an author wrote. The path is
 * URL-encoded — `!` survives, but a space or an accent does not — so it is
 * decoded before the basename is taken.
 */
Reactor3D.parallaxNameOf = function(bitmap) {
    const url = bitmap && typeof bitmap._url === "string" ? bitmap._url : "";
    if (!url) return null;
    const file = url.split("/").pop();
    if (!file) return null;
    let name = file.replace(/\.[^.]+$/, "");
    try {
        name = decodeURIComponent(name);
    } catch (error) {
        /* A malformed escape is not worth losing the name over. */
    }
    return name || null;
};

/**
 * Load a parallax by name.
 *
 * The running game has ImageManager; the editor draws this same scene with no
 * game loaded and hands in its own loader instead. Either way the answer is
 * something with a width, a height and an `image` or `canvas` to read pixels
 * from — which is all `textureFor` asks of it.
 */
Reactor3D.defaultParallaxLoader = function(name) {
    if (typeof ImageManager === "undefined" || !ImageManager
        || typeof ImageManager.loadParallax !== "function") {
        return null;
    }
    return ImageManager.loadParallax(name);
};

/**
 * Lay the parallax under the map.
 *
 * A hair below the tile ground rather than level with it, so a real tile
 * painted over the parallax still wins the depth test instead of fighting it.
 */
Reactor3D.MapScene.prototype.addParallaxGrounds = function(layers, load, tileSize) {
    if (!layers || !layers.length || typeof load !== "function") return;
    layers.forEach((layer, index) => {
        let bitmap = null;
        // One bad name costs its own layer, not the map.
        try {
            bitmap = load(layer.name);
        } catch (error) {
            console.warn(`Reactor3D: parallax "${layer.name}" could not be loaded.`, error);
        }
        // Stacked a hair apart so the depth buffer keeps the author's order
        // rather than letting two coplanar floors fight over every pixel.
        this.addParallaxGround(bitmap, tileSize, index, layer.opacity);
    });
};

Reactor3D.MapScene.prototype.addParallaxGround = function(bitmap, tileSize, index, opacity) {
    if (!bitmap) return;
    // A bitmap still loading has no pixels to hand three.js, and its size reads
    // as zero — which would lay down a quad of nothing. Wait for it and lay it
    // down then; the map is already on screen by that point and gains its floor
    // a frame or two later rather than never.
    if (bitmap.isReady && !bitmap.isReady()) {
        if (typeof bitmap.addLoadListener === "function") {
            const build = this._build;
            bitmap.addLoadListener(() => {
                if (this._scene && this._build === build) {
                    this.addParallaxGround(bitmap, tileSize, index, opacity);
                }
            });
        }
        return;
    }
    const texture = this.textureFor(bitmap, true);
    if (!texture) return;

    const size = tileSize || 48;
    const width = (bitmap.width || 0) / size;
    const height = (bitmap.height || 0) / size;
    if (!(width > 0) || !(height > 0)) return;

    // Each layer a hair above the last, in the order the author stacked them,
    // so two coplanar floors do not fight over every pixel. The plane lies
    // in XZ with the map's corner at zero, and follows the terrain.
    const lift = Reactor3D.PARALLAX_GROUND_DROP
        + (index || 0) * Reactor3D.PARALLAX_LAYER_STEP;
    const geometry = this.groundPlane(width, height, lift);

    const material = new THREE.MeshBasicMaterial({
        map: texture,
        // A parallax is rarely a full rectangle of picture. A room drawn on a
        // map larger than itself leaves the surround transparent, and an opaque
        // material ignores that alpha and fills it with whatever the texels
        // happen to hold — white, on this art — turning the backdrop into a
        // sheet spread under the map. `alphaTest` rather than blending, and a
        // low one: it discards only what is genuinely not there, so a soft
        // painted edge survives, and it keeps the ground in the unsorted pass
        // where a floor belongs.
        transparent: true,
        alphaTest: 0.01,
        side: THREE.DoubleSide,
        // Flat quads: one pass. three renders a double-sided transparent
        // material twice a frame otherwise, toggling needsUpdate each time,
        // which rebuilds its shader parameters every frame.
        forceSinglePass: true,
        depthWrite: true,
        // A layer the author faded stays faded.
        opacity: opacity === undefined ? 1 : Math.max(0, Math.min(1, opacity / 255))
    });
    // Lit like everything else, so an unlit corner of a parallax room is as
    // dark as an unlit corner of a tiled one — and, since the lights became a
    // field, lit by that field: without this the picture a room stands on
    // took only the ambient, and a lamp pooled on it through its haze alone,
    // with nothing standing in the lamp able to shade it.
    material.__reactorShaded = true;
    Reactor3D.litMaterial(material);
    this._materials.push(material);

    const mesh = new THREE.Mesh(geometry, material);
    // Beneath the tile geometry in the same pass, so anything actually painted
    // on the map still draws over the picture of it.
    mesh.renderOrder = -1;
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    Reactor3D.CoveredFloor.register(this._scene, mesh, bitmap, "cover");
    // The first layer is the floor everything else is measured against; the
    // rest are dressing laid over it.
    if (!this._parallaxGround) this._parallaxGround = mesh;
    this.belowGroup().add(mesh);
    this._meshes.push(mesh);
};

/** How far under the tile ground the parallax sits, in tiles. */
Reactor3D.PARALLAX_GROUND_DROP = -0.01;

/** How far each further parallax layer sits above the one below it. */
Reactor3D.PARALLAX_LAYER_STEP = 0.002;

//-----------------------------------------------------------------------------
// Room
//
// A 3D map is built inside a room: a floor under everything, four walls at
// the map's edge and a ceiling `height` tiles up, each one a parallax image
// from img/parallaxes. It lives in the sidecar as `reactor3d.room` —
// `{ height, floor, walls, ceiling }` — and a piece with no image is simply
// not built. Walls and ceiling show their inside face only, so a camera above
// the ceiling or outside a wall looks straight past it into the room.

Reactor3D.ROOM_DEFAULT_HEIGHT = 4;
Reactor3D.ROOM_MIN_HEIGHT = 1;
Reactor3D.ROOM_MAX_HEIGHT = 512;

Reactor3D.clampRoomHeight = function(value) {
    const height = Math.round(Number(value));
    if (!Number.isFinite(height)) return this.ROOM_DEFAULT_HEIGHT;
    return Math.max(this.ROOM_MIN_HEIGHT, Math.min(this.ROOM_MAX_HEIGHT, height));
};

// The floor on steep terrain: `cliff` is the material (img/materials) its slopes turn to,
// "" for none and Rock when unset; `cliffSlope` the slope in degrees where it begins; `cliffTint`
// (#rrggbb) colours it as a rock piece's tint does, so a cliff can match the rocks against it.
Reactor3D.GROUND_CLIFF = "Rock";
// Off: the floor on shaped ground is laid from above only, as before (a kill switch).
Reactor3D.GROUND_SLOPE = true;
Reactor3D.GROUND_CLIFF_SLOPE = 40;

/** Whether img/materials holds `name` (plain or encrypted), by disk or a web build's file index; false when unknown. */
Reactor3D.materialFileExists = function(name) {
    if (!name || typeof Utils === "undefined") return false;
    const files = ["img/materials/" + name + ".png", "img/materials/" + name + ".png_"];
    try {
        if (Utils.isNwjs && Utils.isNwjs() && typeof require === "function") {
            const fs = require("fs"), path = require("path");
            const base = path.dirname(process.mainModule.filename);
            return files.some(file => fs.existsSync(path.join(base, file)) || !!Utils.correctFileCase(file));
        }
        if (Utils.loadWebFileIndex) Utils.loadWebFileIndex();
        const index = Utils._webFileIndex;
        return !!index && files.some(file => index.has(file.toLowerCase()));
    } catch (error) {
        return false;
    }
};

Reactor3D.clampCliffSlope = function(value) {
    const slope = Number(value);
    if (value === null || value === "" || !Number.isFinite(slope)) return this.GROUND_CLIFF_SLOPE;
    return Math.max(10, Math.min(80, Math.round(slope)));
};

/** The map's room, or null when no piece of one has an image. */
Reactor3D.ROOM_SHAPES = ["box", "dome", "cylinder", "pyramid"];
Reactor3D.normalizeRoomShape = function(value) {
    const key = typeof value === "string" ? value.trim().toLowerCase() : "";
    return this.ROOM_SHAPES.indexOf(key) >= 0 ? key : "box";
};

Reactor3D.roomFor = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const room = sidecar && sidecar.room;
    if (!room || typeof room !== "object") return null;
    const name = value => (typeof value === "string" ? value.trim() : "");
    const scroll = value => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.max(-32, Math.min(32, Math.round(number * 1000) / 1000)) : 0;
    };
    const parsed = {
        height: this.clampRoomHeight(room.height),
        shape: this.normalizeRoomShape(room.shape),
        floor: name(room.floor),
        walls: name(room.walls),
        ceiling: name(room.ceiling),
        sky: name(room.sky),
        skyScrollX: scroll(room.skyScrollX),
        skyScrollY: scroll(room.skyScrollY),
        skyUnlit: room.skyUnlit === true,
        // "stream": the sky runs past from ahead to behind, as seen from a ship under way, toward `skyHeading`
        // (degrees, 0 up the map, clockwise) at `skySpeed` degrees a second abeam. Else it turns by its scroll.
        skyMotion: room.skyMotion === "stream" ? "stream" : "",
        skyHeading: Number.isFinite(Number(room.skyHeading)) ? ((Number(room.skyHeading) % 360) + 360) % 360 : 0,
        skySpeed: room.skySpeed !== undefined && Number.isFinite(Number(room.skySpeed)) ? Math.max(0, Math.min(180, Number(room.skySpeed))) : 8,
        cliff: typeof room.cliff === "string" ? room.cliff.trim() : this.GROUND_CLIFF,
        cliffSlope: this.clampCliffSlope(room.cliffSlope),
        cliffTint: typeof room.cliffTint === "string" && /^#[0-9a-f]{6}$/i.test(room.cliffTint) ? room.cliffTint.toLowerCase() : "",
        // The floor's tint over its picture, and how many times larger the picture is laid.
        floorTint: typeof room.floorTint === "string" && /^#[0-9a-f]{6}$/i.test(room.floorTint) ? room.floorTint.toLowerCase() : "",
        floorScale: Number(room.floorScale) > 0 ? Math.max(0.25, Math.min(8, Number(room.floorScale))) : 1
    };
    return parsed.floor || parsed.walls || parsed.ceiling || parsed.sky ? parsed : null;
};

/**
 * The sky a 3D map stands under: the room's own, else the map's parallax
 * when that parallax is a backdrop rather than a ground (no `!` prefix). A
 * 2D map draws such a parallax as a scrolling wallpaper behind everything;
 * in 3D the same image is wrapped around the camera instead, so turning
 * the view turns the sky, and its scroll speeds drift it. Null: no sky.
 */
Reactor3D.skyFor = function(mapData) {
    const room = this.roomFor(mapData);
    if (room && room.sky) {
        const sky = { name: room.sky, scrollX: room.skyScrollX, scrollY: room.skyScrollY, unlit: !!room.skyUnlit };
        if (room.skyMotion) { sky.motion = room.skyMotion; sky.heading = room.skyHeading; sky.speed = room.skySpeed; }
        return sky;
    }
    const name = mapData && typeof mapData.parallaxName === "string" ? mapData.parallaxName.trim() : "";
    if (!name || this.parallaxIsGround(mapData)) return null;
    return { name, scrollX: Number(mapData.parallaxSx) || 0, scrollY: Number(mapData.parallaxSy) || 0 };
};

/** Every parallax name the room and its sky use, once each, for a loader to fetch. */
Reactor3D.roomImageNames = function(mapData) {
    const room = this.roomFor(mapData);
    const names = [];
    const pieces = room ? [room.floor, room.walls, room.ceiling] : [];
    const sky = this.skyFor(mapData);
    if (sky) pieces.push(sky.name);
    for (const name of pieces) {
        if (name && names.indexOf(name) < 0) names.push(name);
    }
    return names;
};

/**
 * Build the room around a `width` x `height` tile map.
 *
 * `load` is the same loader the parallax grounds use; a bitmap still loading
 * lays its piece down when it arrives, the way a parallax ground does.
 */
Reactor3D.MapScene.prototype.addRoom = function(room, load, tileSize, width, height) {
    if (!room || typeof load !== "function") return;
    // A rock's "ground" cap wears the floor too (see groundLoader).
    this._roomFloor = room.floor || ""; this._roomLoad = load;
    this._roomCliff = { name: room.cliff, slope: room.cliffSlope, tint: room.cliffTint };
    this._roomFloorLook = { tint: room.floorTint || "", scale: room.floorScale > 0 ? room.floorScale : 1 };
    this._roomShape = Reactor3D.normalizeRoomShape(room.shape);
    this._roomHasCeiling = !!room.ceiling;
    if (!(width > 0) || !(height > 0)) return;
    const pieces = [
        ["floor", room.floor],
        ["ceiling", room.ceiling],
        ["walls", room.walls]
    ];
    for (const [piece, name] of pieces) {
        if (!name) continue;
        let bitmap = null;
        // One bad name costs its own piece, not the room.
        try {
            bitmap = load(name);
        } catch (error) {
            console.warn(`Reactor3D: room ${piece} "${name}" could not be loaded.`, error);
        }
        this.addRoomPiece(piece, bitmap, room.height, tileSize, width, height);
    }
};

/**
 * Inward-facing round room geometry (dome shell, dome cap, cylinder wall, or circular disc)
 * centered at `(cx, *, cz)` so `THREE.FrontSide` culls the near side cleanly while wrapping
 * textures seamlessly 360° around the interior.
 */
Reactor3D.buildRoundRoomGeometry = function(kind, cx, cz, radius, roomHeight, opts) {
    const segs = (opts && opts.radialSegments) || 64;
    const rx = Math.max(0.001, radius);
    const rz = Math.max(0.001, (opts && opts.radiusZ) || radius);
    if (kind === "disc") {
        const y = (opts && opts.y) || 0;
        const faceUp = !(opts && opts.faceDown);
        const imageWidth = (opts && opts.imageWidth) || 1;
        const imageHeight = (opts && opts.imageHeight) || 1;
        const mapHeight = (opts && opts.mapHeight) || 0;
        const positions = [cx, y, cz];
        const normals = [0, faceUp ? 1 : -1, 0];
        const uvs = [cx / imageWidth, (mapHeight - cz) / imageHeight];
        const indices = [];
        for (let i = 0; i <= segs; i++) {
            const theta = (i / segs) * Math.PI * 2;
            const px = cx + Math.cos(theta) * rx;
            const pz = cz + Math.sin(theta) * rz;
            positions.push(px, y, pz);
            normals.push(0, faceUp ? 1 : -1, 0);
            uvs.push(px / imageWidth, (mapHeight - pz) / imageHeight);
        }
        for (let i = 1; i <= segs; i++) {
            if (faceUp) indices.push(0, i + 1, i);
            else indices.push(0, i, i + 1);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
        g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
        g.setIndex(indices);
        return g;
    }
    const rings = kind === "cylinder" ? 1 : ((opts && opts.rings) || 24);
    const phiStart = (opts && opts.phiStart) || 0;
    const phiEnd = (opts && opts.phiEnd !== undefined) ? opts.phiEnd : (Math.PI / 2);
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const cols = segs + 1;
    for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        let radX, radZ, py, ny, cPhi, sPhi;
        if (kind === "cylinder") {
            radX = rx;
            radZ = rz;
            py = r === 0 ? -0.1 : roomHeight;
            cPhi = 1;
            sPhi = 0;
            ny = 0;
        } else {
            const phi = phiStart + t * (phiEnd - phiStart);
            cPhi = Math.cos(phi);
            sPhi = Math.sin(phi);
            radX = rx * cPhi;
            radZ = rz * cPhi;
            py = r === 0 && phiStart === 0 ? -0.1 : roomHeight * sPhi;
        }
        for (let i = 0; i <= segs; i++) {
            const u = i / segs;
            const theta = u * Math.PI * 2;
            const ct = Math.cos(theta), st = Math.sin(theta);
            positions.push(cx + ct * radX, py, cz + st * radZ);
            // Inward normal of ellipsoid (x/rx)^2 + (z/rz)^2 + (y/H)^2 = 1
            const nx0 = -(ct * cPhi) / rx;
            const nz0 = -(st * cPhi) / rz;
            const ny0 = kind === "cylinder" ? 0 : -sPhi / Math.max(0.001, roomHeight);
            const len = Math.hypot(nx0, ny0, nz0) || 1;
            normals.push(nx0 / len, ny0 / len, nz0 / len);
            uvs.push(u, t);
        }
    }
    for (let r = 0; r < rings; r++) {
        for (let i = 0; i < segs; i++) {
            const a = r * cols + i;
            const b = a + 1;
            const c = (r + 1) * cols + i;
            const d = c + 1;
            // Winding produces inward-pointing front faces
            indices.push(a, b, d, a, d, c);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    return g;
};

/**
 * Inward-facing 4-sided pyramid room geometry centered at `(cx, *, cz)`.
 * When `kind === "cap"`, builds the upper apex cap from `yStart` to `roomHeight`;
 * when `kind === "walls"`, builds the 4 sloped walls from `-0.12` to `yEnd` (meeting at the apex when `yEnd >= roomHeight`).
 */
Reactor3D.buildPyramidRoomGeometry = function(kind, cx, cz, width, height, roomHeight, opts) {
    const hw = Math.max(0.001, width / 2);
    const hd = Math.max(0.001, height / 2);
    const ySplit = (opts && Number.isFinite(opts.ySplit)) ? opts.ySplit : roomHeight;
    const isCap = kind === "cap";
    const y0 = isCap ? ySplit : -0.12;
    const y1 = isCap ? roomHeight : ySplit;
    const scale0 = Math.max(0, 1 - Math.max(0, y0) / Math.max(0.001, roomHeight));
    const scale1 = Math.max(0, 1 - Math.max(0, y1) / Math.max(0.001, roomHeight));
    const x0a = cx - hw * scale0, x0b = cx + hw * scale0;
    const z0a = cz - hd * scale0, z0b = cz + hd * scale0;
    const x1a = cx - hw * scale1, x1b = cx + hw * scale1;
    const z1a = cz - hd * scale1, z1b = cz + hd * scale1;
    const repeatU = (opts && opts.repeatU) || 1;
    const repeatV = (opts && opts.repeatV) || 1;
    const positions = [], normals = [], uvs = [], indices = [];
    // Each face is defined counter-clockwise as seen from INSIDE the pyramid so FrontSide culls the near wall cleanly:
    // bottom-left (bl), bottom-right (br), top-right (tr), top-left (tl)
    const faces = [
        // North (z = z0a -> z1a, inward +z): left=-x, right=+x
        [[x0a, y0, z0a], [x0b, y0, z0a], [x1b, y1, z1a], [x1a, y1, z1a], width],
        // East (x = x0b -> x1b, inward -x): left=-z, right=+z
        [[x0b, y0, z0a], [x0b, y0, z0b], [x1b, y1, z1b], [x1b, y1, z1a], height],
        // South (z = z0b -> z1b, inward -z): left=+x, right=-x
        [[x0b, y0, z0b], [x0a, y0, z0b], [x1a, y1, z1b], [x1b, y1, z1b], width],
        // West (x = x0a -> x1a, inward +x): left=+z, right=-z
        [[x0a, y0, z0b], [x0a, y0, z0a], [x1a, y1, z1a], [x1a, y1, z1b], height]
    ];
    for (const [bl, br, tr, tl, span] of faces) {
        const ux = br[0] - bl[0], uy = br[1] - bl[1], uz = br[2] - bl[2];
        const vx = tl[0] - bl[0], vy = tl[1] - bl[1], vz = tl[2] - bl[2];
        // Cross(u, v) points inward toward (cx, y0, cz)
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        const uSpan = repeatU * (span / Math.max(0.001, width));
        const uInset = (1 - (scale0 > 1e-6 ? scale1 / scale0 : 0)) * 0.5;
        const base = positions.length / 3;
        positions.push(
            bl[0], bl[1], bl[2],
            br[0], br[1], br[2],
            tr[0], tr[1], tr[2],
            tl[0], tl[1], tl[2]
        );
        for (let k = 0; k < 4; k++) normals.push(nx, ny, nz);
        uvs.push(
            0, 0,
            uSpan, 0,
            uSpan * (1 - uInset), repeatV,
            uSpan * uInset, repeatV
        );
        if (scale1 <= 1e-4) {
            indices.push(base, base + 1, base + 2);
        } else {
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    return g;
};

Reactor3D.MapScene.prototype.addRoomPiece = function(piece, bitmap, roomHeight, tileSize, width, height) {
    if (!bitmap) return;
    if (bitmap.isReady && !bitmap.isReady()) {
        if (typeof bitmap.addLoadListener === "function") {
            const build = this._build;
            bitmap.addLoadListener(() => {
                if (this._scene && this._build === build) {
                    this.addRoomPiece(piece, bitmap, roomHeight, tileSize, width, height);
                }
            });
        }
        return;
    }
    const size = tileSize || 48;
    // The floor's picture laid at the scale the room asks (its own size when 1).
    const grow = piece === "floor" && this._roomFloorLook ? this._roomFloorLook.scale : 1;
    const imageWidth = (bitmap.width || 0) / size * grow;
    const imageHeight = (bitmap.height || 0) / size * grow;
    if (!(imageWidth > 0) || !(imageHeight > 0)) return;

    const surfaces = [];
    let deferredChunkSpecs = null;
    const roomShape = this._roomShape || "box";
    const isRound = roomShape === "dome" || roomShape === "cylinder";
    const cx = width / 2, cz = height / 2;
    // Fit dome / cylinder tightly to the map's N/S/E/W perimeter so doorways placed on map edges
    // sit flush against the curved wall instead of floating inside the room.
    const rx = width / 2, rz = height / 2;
    const avgR = (rx + rz) / 2;
    // Ramanujan ellipse circumference approximation for clean, undistorted 360° wall UVs
    const circ = Math.PI * (3 * (rx + rz) - Math.sqrt((3 * rx + rz) * (rx + 3 * rz)));
    if (piece === "floor") {
        // Under the parallax grounds, which sit a hair under the tiles: a
        // parallax room drawn over a floor still wins every pixel it covers.
        const y = Reactor3D.PARALLAX_GROUND_DROP - Reactor3D.PARALLAX_LAYER_STEP;
        const plan = this._deferGroundChunks ? this.groundPlaneChunkPlan(width, height, y) : null;
        if (plan && plan.specs.length > 1) {
            const first = plan.specs.shift();
            surfaces.push({ geometry: this.makeGroundChunkGeometry(plan.map, width, height, y, plan.stepX, plan.stepZ, first.x0, first.z0, first.nx, first.nz), repeat: [width / imageWidth, height / imageHeight], shareMaterial: true });
            deferredChunkSpecs = { plan, y, width, height, bitmap };
            if (isRound) {
                const skirt = Reactor3D.buildRoundRoomGeometry("disc", cx, cz, rx + 0.25, roomHeight, { radiusZ: rz + 0.25, y: y - 0.02, faceDown: false, imageWidth, imageHeight, mapHeight: height });
                surfaces.push({ geometry: skirt, repeat: [1, 1] });
            }
        } else {
            const chunks = this.groundPlaneChunks(width, height, y);
            if (chunks) {
                for (const geometry of chunks) surfaces.push({ geometry, repeat: [width / imageWidth, height / imageHeight], shareMaterial: true });
                if (isRound) {
                    const skirt = Reactor3D.buildRoundRoomGeometry("disc", cx, cz, rx + 0.25, roomHeight, { radiusZ: rz + 0.25, y: y - 0.02, faceDown: false, imageWidth, imageHeight, mapHeight: height });
                    surfaces.push({ geometry: skirt, repeat: [1, 1] });
                }
            } else if (isRound) {
                const disc = Reactor3D.buildRoundRoomGeometry("disc", cx, cz, rx + 0.25, roomHeight, { radiusZ: rz + 0.25, y, faceDown: false, imageWidth, imageHeight, mapHeight: height });
                surfaces.push({ geometry: disc, repeat: [1, 1] });
            } else {
                const geometry = this.groundPlane(width, height, y);
                // Tiled at the image's own scale, so a 480px floor texture covers
                // ten tiles however large the map is.
                surfaces.push({ geometry, repeat: [width / imageWidth, height / imageHeight] });
            }
        }
        // Multi-level tunnel overpasses: add clipped upper floor deck so floor texture flows seamlessly across bridges.
        if (this._mapData && this._mapData.reactor3d && this._mapData.reactor3d.solidRock && Reactor3D.buildSolidRockOverpassFloor) {
            const overFloor = Reactor3D.buildSolidRockOverpassFloor(this._mapData, width, height, y);
            if (overFloor) surfaces.push({ geometry: overFloor, repeat: [width / imageWidth, height / imageHeight], shareMaterial: true });
        }
    } else if (piece === "ceiling") {
        // Faces down: seen from inside the room and looked straight past from
        // above, where the map camera usually is.
        if (roomShape === "dome") {
            const phiSplit = 0.34 * Math.PI;
            const geometry = Reactor3D.buildRoundRoomGeometry("dome", cx, cz, rx, roomHeight, { radiusZ: rz, phiStart: phiSplit, phiEnd: Math.PI / 2, rings: 10, radialSegments: 64 });
            const capCirc = circ * Math.cos(phiSplit);
            const capArc = (Math.PI / 2 - phiSplit) * Math.sqrt((avgR * avgR + roomHeight * roomHeight) / 2);
            const repeatU = Math.max(1, Math.round(capCirc / Math.max(0.01, capArc * (imageWidth / imageHeight))));
            surfaces.push({ geometry, repeat: [repeatU, 1], clampV: true });
        } else if (roomShape === "cylinder") {
            const geometry = Reactor3D.buildRoundRoomGeometry("disc", cx, cz, rx + 0.25, roomHeight, { radiusZ: rz + 0.25, y: roomHeight, faceDown: true, imageWidth, imageHeight, mapHeight: height });
            surfaces.push({ geometry, repeat: [1, 1] });
        } else if (roomShape === "pyramid") {
            const ySplit = roomHeight * 0.72;
            const capSlant = Math.hypot(avgR * 0.28, roomHeight * 0.28);
            const repeatU = Math.max(1, (width * 0.28) / Math.max(0.01, capSlant * (imageWidth / imageHeight)));
            const geometry = Reactor3D.buildPyramidRoomGeometry("cap", cx, cz, width, height, roomHeight, { ySplit, repeatU, repeatV: 1 });
            surfaces.push({ geometry, repeat: [1, 1], clampV: true });
        } else {
            const geometry = new THREE.PlaneGeometry(width, height);
            geometry.rotateX(Math.PI / 2);
            geometry.translate(width / 2, roomHeight, height / 2);
            surfaces.push({ geometry, repeat: [width / imageWidth, height / imageHeight] });
        }
    } else if (roomShape === "dome") {
        // Continuous 360° dome shell: wraps the wall picture seamlessly around the whole dome
        // (up to the apex when no separate ceiling is set, or up to the dome cap when one is).
        const phiEnd = this._roomHasCeiling ? 0.34 * Math.PI : Math.PI / 2;
        const geometry = Reactor3D.buildRoundRoomGeometry("dome", cx, cz, rx, roomHeight, { radiusZ: rz, phiStart: 0, phiEnd, rings: 24, radialSegments: 64 });
        const arcH = phiEnd * Math.sqrt((avgR * avgR + roomHeight * roomHeight) / 2);
        const repeatU = Math.max(1, Math.round(circ / Math.max(0.01, arcH * (imageWidth / imageHeight))));
        surfaces.push({ geometry, repeat: [repeatU, 1], clampV: true });
    } else if (roomShape === "cylinder") {
        const geometry = Reactor3D.buildRoundRoomGeometry("cylinder", cx, cz, rx, roomHeight, { radiusZ: rz, radialSegments: 64 });
        const spanPerImage = roomHeight * (imageWidth / imageHeight);
        const repeatU = Math.max(1, Math.round(circ / Math.max(0.01, spanPerImage)));
        surfaces.push({ geometry, repeat: [repeatU, 1], clampV: true });
    } else if (roomShape === "pyramid") {
        const ySplit = this._roomHasCeiling ? roomHeight * 0.72 : roomHeight;
        const slant = Math.hypot(avgR * (this._roomHasCeiling ? 0.72 : 1), ySplit);
        const repeatU = Math.max(1, width / Math.max(0.01, slant * (imageWidth / imageHeight)));
        const geometry = Reactor3D.buildPyramidRoomGeometry("walls", cx, cz, width, height, roomHeight, { ySplit, repeatU, repeatV: 1 });
        surfaces.push({ geometry, repeat: [1, 1], clampV: true });
    } else {
        // The image's height is the wall's height; it repeats along the wall
        // at the aspect that keeps it undistorted. Each face points into the
        // room, so the wall between the camera and the map is culled and the
        // far walls stand. Extend slightly below y=0 (below PARALLAX_GROUND_DROP)
        // and above roomHeight so floor-wall and ceiling-wall joints never show
        // a dark subpixel seam (matching cylinder/dome rooms' -0.1 skirt).
        const spanPerImage = roomHeight * (imageWidth / imageHeight);
        const floorSkirt = 0.12, ceilSkirt = 0.05;
        const wallH = roomHeight + floorSkirt + ceilSkirt;
        const wallCenterY = (roomHeight - floorSkirt + ceilSkirt) / 2;
        const wall = (length, rotation, x, z) => {
            const geometry = new THREE.PlaneGeometry(length, wallH);
            if (rotation) geometry.rotateY(rotation);
            geometry.translate(x, wallCenterY, z);
            return { geometry, repeat: [length / spanPerImage, wallH / roomHeight], clampV: false };
        };
        surfaces.push(wall(width, 0, width / 2, 0));                       // north, faces +z
        surfaces.push(wall(width, Math.PI, width / 2, height));            // south, faces -z
        surfaces.push(wall(height, Math.PI / 2, 0, height / 2));           // west, faces +x
        surfaces.push(wall(height, -Math.PI / 2, width, height / 2));      // east, faces -x
    }

    // One picture for every surface of the piece: the walls are clones, each
    // with its own repeat, sharing the one source, so the image is decoded
    // and uploaded once instead of once a wall (four 4000px uploads in the
    // map's first frame).
    let base = null, sharedMat = null;
    for (const surface of surfaces) {
        let material = surface.shareMaterial ? sharedMat : null;
        if (!material) {
            const texture = base ? base.clone() : (base = this.textureFor(bitmap, true));
            if (!texture) {
                surface.geometry.dispose();
                continue;
            }
            if (texture !== base) this._textures.push(texture);
            texture.wrapS = THREE.RepeatWrapping;
            texture.wrapT = surface.clampV ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
            texture.repeat.set(surface.repeat[0], surface.repeat[1]);
            // A room picture is one image, not a tile atlas: nothing bleeds
            // across a tile edge, so it can carry mipmaps. The Demo's are
            // 2400px square and mostly seen far away; sampling that at one
            // level shimmers and thrashes the texture cache, and WebGL2 takes
            // a non-power-of-two size in its stride.
            texture.generateMipmaps = true;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            texture.needsUpdate = true;
            material = new THREE.MeshBasicMaterial({
                map: texture,
                transparent: true,
                alphaTest: 0.01,
                // Inside faces only; the outside of the room is nothing.
                side: THREE.FrontSide,
                depthWrite: true
            });
            // Lit like the ground, so a dark corner of the room is dark.
            material.__reactorShaded = true;
            if (piece === "floor" && this._roomFloorLook && this._roomFloorLook.tint) material.color.set(this._roomFloorLook.tint);
            Reactor3D.litMaterial(material);
            // Bent through terrain, the floor is laid from the sides on slopes and turns to rock on cliffs.
            if (piece === "floor" && (this._terrainMap || this._groundMap) && Reactor3D.GROUND_SLOPE) {
                const cliff = this._terrainMap && this._roomCliff && this._roomCliff.name;
                Reactor3D.groundSlopeMaterial(material, imageWidth, imageHeight,
                    cliff ? this.materialTexture(cliff, this._cliffLoad) : null, this._roomCliff ? this._roomCliff.slope : Reactor3D.GROUND_CLIFF_SLOPE,
                    this._roomCliff ? this._roomCliff.tint : "",
                    cliff && this.materialDetail ? this.materialDetail(cliff, this._cliffLoad) : null,
                    this._groundMap && this.groundLayers ? (this._ground || this.groundLayers(this._groundMap)) : null, this._groundFrame);
            }
            this._materials.push(material);
            if (surface.shareMaterial) sharedMat = material;
        }
        const pickFloorMat = (baseMat, geo) => {
            if (piece !== "floor" || !baseMat || !baseMat.__reactorGroundSlope || !geo || !geo.userData) return baseMat;
            const own = baseMat.__reactorGroundSlope;
            const flat = !!geo.userData.rrFlatGround;
            const noCliff = flat || (geo.userData.rrMaxSteep !== undefined && geo.userData.rrMaxSteep < own.band.x - 0.14);
            if (!noCliff) return baseMat;
            const slot = flat ? "_rrFlatMat" : "_rrNoCliffMat";
            if (!baseMat[slot]) {
                const sub = new THREE.MeshBasicMaterial({ map: baseMat.map, color: baseMat.color.clone(), side: baseMat.side, depthWrite: baseMat.depthWrite });
                sub.__reactorShaded = true;
                Reactor3D.litMaterial(sub);
                Reactor3D.groundSlopeMaterial(sub, own.tiles.x, own.tiles.y, own.cliff,
                    this._roomCliff ? this._roomCliff.slope : Reactor3D.GROUND_CLIFF_SLOPE,
                    this._roomCliff ? this._roomCliff.tint : "", own.detail, own.ground, this._groundFrame);
                sub.__reactorGroundSlope.band = own.band;
                sub.__reactorGroundSlope.tint = own.tint;
                sub.__reactorGroundSlope.noCliff = true;
                sub.__reactorGroundSlope.flat = flat;
                this._materials.push(sub);
                baseMat[slot] = sub;
            }
            return baseMat[slot];
        };
        if (surface.geometry && (!surface.geometry.attributes?.position?.count || (surface.geometry.index && !surface.geometry.index.count))) {
            surface.geometry.dispose();
            continue;
        }
        const mesh = new THREE.Mesh(surface.geometry, pickFloorMat(material, surface.geometry));
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        if (piece === "floor" && surface.geometry && surface.geometry.userData && surface.geometry.userData.rrGroundLods) {
            Reactor3D.attachGroundChunkLod(mesh, surface.geometry);
        }
        // Behind the parallax grounds, which are behind the tiles.
        mesh.renderOrder = -2;
        mesh.userData.roomPiece = piece;
        Reactor3D.CoveredFloor.register(this._scene, mesh, bitmap, piece);
        this.belowGroup().add(mesh);
        this._meshes.push(mesh);
    }
    if (deferredChunkSpecs && sharedMat) {
        const { plan, y, width: gw, height: gh, bitmap: bmp } = deferredChunkSpecs;
        const build = this._build, mat = sharedMat;
        const pickDeferred = geo => {
            if (!mat || !mat.__reactorGroundSlope || !geo || !geo.userData) return mat;
            const own = mat.__reactorGroundSlope;
            const flat = !!geo.userData.rrFlatGround;
            const noCliff = flat || (geo.userData.rrMaxSteep !== undefined && geo.userData.rrMaxSteep < own.band.x - 0.14);
            if (!noCliff) return mat;
            const slot = flat ? "_rrFlatMat" : "_rrNoCliffMat";
            if (!mat[slot]) {
                const sub = new THREE.MeshBasicMaterial({ map: mat.map, color: mat.color.clone(), side: mat.side, depthWrite: mat.depthWrite });
                sub.__reactorShaded = true;
                Reactor3D.litMaterial(sub);
                Reactor3D.groundSlopeMaterial(sub, own.tiles.x, own.tiles.y, own.cliff,
                    this._roomCliff ? this._roomCliff.slope : Reactor3D.GROUND_CLIFF_SLOPE,
                    this._roomCliff ? this._roomCliff.tint : "", own.detail, own.ground, this._groundFrame);
                sub.__reactorGroundSlope.band = own.band;
                sub.__reactorGroundSlope.tint = own.tint;
                sub.__reactorGroundSlope.noCliff = true;
                sub.__reactorGroundSlope.flat = flat;
                this._materials.push(sub);
                mat[slot] = sub;
            }
            return mat[slot];
        };
        this._deferredRoom = () => {
            if (!this._scene || this._build !== build || !plan.specs.length) { this._deferredRoom = null; return; }
            const spec = plan.specs.shift();
            const geometry = this.makeGroundChunkGeometry(plan.map, gw, gh, y, plan.stepX, plan.stepZ, spec.x0, spec.z0, spec.nx, spec.nz);
            if (!geometry || !geometry.attributes?.position?.count || (geometry.index && !geometry.index.count)) {
                geometry?.dispose?.();
                if (!plan.specs.length) this._deferredRoom = null;
                return;
            }
            const mesh = new THREE.Mesh(geometry, pickDeferred(geometry));
            mesh.updateMatrix();
            mesh.matrixAutoUpdate = false;
            if (geometry && geometry.userData && geometry.userData.rrGroundLods) {
                Reactor3D.attachGroundChunkLod(mesh, geometry);
            }
            mesh.renderOrder = -2;
            mesh.userData.roomPiece = "floor";
            Reactor3D.CoveredFloor.register(this._scene, mesh, bmp, "floor");
            this.belowGroup().add(mesh);
            this._meshes.push(mesh);
            if (!plan.specs.length) this._deferredRoom = null;
        };
    }
};

/**
 * A ground plane `width` x `height` tiles from the map's corner, lying in XZ
 * at `y`: one quad on a flat map, a grid of tile-sized cells bent through the
 * terrain on a shaped one (`build` sets `_terrainMap` first). Segments are
 * capped so a giant parallax does not become a giant mesh.
 */
/** Split large shaped terrain floors into frustum-culled chunks with distance index-LOD so far terrain skips excess triangles. */
Reactor3D.ChunkedGround = { enabled: true, CHUNK: 64, WEAK_CHUNK: 64, WEAK_STEP: 1, DISTANCE_LOD: true };
Reactor3D.attachGroundChunkLod = function(mesh, geometry) {
    const lods = geometry && geometry.userData && geometry.userData.rrGroundLods;
    if (!mesh || !lods) return;
    const prev = mesh.onBeforeRender;
    mesh.onBeforeRender = function(renderer, scene, camera, geo, mat, grp) {
        if (prev) prev.call(this, renderer, scene, camera, geo, mat, grp);
        if (!Reactor3D.ChunkedGround || !Reactor3D.ChunkedGround.DISTANCE_LOD) {
            if (geo.index !== lods.full) {
                geo.index = lods.full;
                for (let p = this.parent; p; p = p.parent) if (p.isBundleGroup || p.__rrPureStatic) { p.__rrBundleDirty = true; break; }
            }
            return;
        }
        // Keep the current LOD index during orthographic shadow/auxiliary passes so shadows never thrash geo.index!
        if (!camera || !camera.isPerspectiveCamera) return;
        const cp = camera.position;
        const me = this.matrixWorld ? this.matrixWorld.elements : null;
        const ox = me ? me[12] : 0, oy = me ? me[13] : 0, oz = me ? me[14] : 0;
        const x0 = lods.x0 + ox, x1 = lods.x1 + ox, z0 = lods.z0 + oz, z1 = lods.z1 + oz;
        const cx = cp.x < x0 ? x0 : (cp.x > x1 ? x1 : cp.x);
        const cz = cp.z < z0 ? z0 : (cp.z > z1 ? z1 : cp.z);
        const dx = cp.x - cx, dy = cp.y - (lods.cy + oy), dz = cp.z - cz;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const want = dist > 110 ? lods.quarter : (dist > 45 ? lods.half : lods.full);
        if (geo.index !== want) {
            geo.index = want;
            for (let p = this.parent; p; p = p.parent) if (p.isBundleGroup || p.__rrPureStatic) { p.__rrBundleDirty = true; break; }
        }
    };
};
Reactor3D.MapScene.prototype.groundPlaneChunkPlan = function(width, height, y) {
    const map = this._terrainMap;
    if (!map || !Reactor3D.ChunkedGround || !Reactor3D.ChunkedGround.enabled) return null;
    const isWeak = typeof ConfigManager !== "undefined" && Reactor3D.tier && Reactor3D.tier() === "weak";
    // 64x64 chunks on the active map let flat interiors collapse to 2 triangles; 32x32 on live-deferred neighbor builds
    // cuts each per-frame chunk slice from ~5 ms to ~1.3 ms so driving past a large neighbor never hitches.
    const baseChunk = Math.max(8, (isWeak && Reactor3D.ChunkedGround.WEAK_CHUNK) || Reactor3D.ChunkedGround.CHUNK || 64);
    const chunk = this._deferGroundChunks ? Math.min(baseChunk, 32) : baseChunk;
    const weakStep = Reactor3D.ChunkedGround.WEAK_STEP > 1 && isWeak ? Reactor3D.ChunkedGround.WEAK_STEP : 1;
    // A step a tile at any size a map can have: capped at 256, a 512-tile map's ground was drawn at every other tile and
    // stood above or under what everything walks and flies over (2026-12-23). Only the chunks in view are drawn.
    const segX = Math.max(1, Math.min(1024, Math.round(width / weakStep)));
    const segY = Math.max(1, Math.min(1024, Math.round(height / weakStep)));
    const chunkSeg = Math.max(8, Math.round(chunk / weakStep));
    if (segX <= chunkSeg && segY <= chunkSeg && weakStep === 1) return null;
    const stepX = width / segX, stepZ = height / segY;
    const specs = [];
    for (let cz = 0; cz < segY; cz += chunkSeg) {
        const nz = Math.min(chunkSeg, segY - cz);
        const z0 = cz * stepZ;
        for (let cx = 0; cx < segX; cx += chunkSeg) {
            const nx = Math.min(chunkSeg, segX - cx);
            const x0 = cx * stepX;
            specs.push({ x0, z0, nx, nz });
        }
    }
    return { map, stepX, stepZ, specs };
};

/**
 * Clip an indexed BufferGeometry along the iso-contour `evalField(x, y, z) === iso`, keeping
 * `field >= iso` when `keepGreater` is true (tunnel floors) or `field <= iso` when false (outer rock sheet).
 * Preserves triangle winding, normals, and UVs so cave floors meet curved rock walls with zero jagged corners.
 */
Reactor3D.clipGeometryByField = function(geometry, evalField, iso, keepGreater) {
    if (!geometry || !geometry.attributes || !geometry.attributes.position) return geometry;
    const pos = geometry.attributes.position.array;
    const nrm = geometry.attributes.normal ? geometry.attributes.normal.array : null;
    const uv = geometry.attributes.uv ? geometry.attributes.uv.array : null;
    const idx = geometry.index ? geometry.index.array : null;
    const vCount = pos.length / 3;
    const val = new Float32Array(vCount);
    let anyIn = false, anyOut = false;
    for (let i = 0; i < vCount; i++) {
        const f = evalField(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
        const s = keepGreater ? (f - iso) : (iso - f);
        val[i] = s;
        if (s >= 0) anyIn = true; else anyOut = true;
    }
    if (!anyOut) return geometry;
    const out = new THREE.BufferGeometry();
    if (!anyIn) {
        out.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
        if (nrm) out.setAttribute("normal", new THREE.Float32BufferAttribute([], 3));
        if (uv) out.setAttribute("uv", new THREE.Float32BufferAttribute([], 2));
        out.setIndex([]);
        out.userData = Object.assign({}, geometry.userData);
        geometry.dispose();
        return out;
    }
    const outPos = [], outNrm = nrm ? [] : null, outUv = uv ? [] : null, outIdx = [];
    const remap = new Int32Array(vCount).fill(-1);
    const keepV = v => {
        let k = remap[v];
        if (k >= 0) return k;
        k = outPos.length / 3;
        remap[v] = k;
        outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        if (outNrm) outNrm.push(nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]);
        if (outUv) outUv.push(uv[v * 2], uv[v * 2 + 1]);
        return k;
    };
    const edgeCache = new Map();
    const lerpV = (a, b) => {
        const ek = a < b ? (a * vCount + b) : (b * vCount + a);
        const cached = edgeCache.get(ek);
        if (cached !== undefined) return cached;
        const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
        const dx = pos[b * 3] - ax, dy = pos[b * 3 + 1] - ay, dz = pos[b * 3 + 2] - az;
        // Refine along the nonlinear rock-noise field: a is inside (s >= 0), b is outside (s < 0).
        // 4 bisection steps narrow the bracket to 1/16 edge length, then one secant step nails the iso-contour.
        let lo = 0, hi = 1, sLo = val[a], sHi = val[b];
        for (let iter = 0; iter < 4; iter++) {
            const mid = (lo + hi) * 0.5;
            const f = evalField(ax + dx * mid, ay + dy * mid, az + dz * mid);
            const s = keepGreater ? (f - iso) : (iso - f);
            if (s >= 0) { lo = mid; sLo = s; } else { hi = mid; sHi = s; }
        }
        const denom = sLo - sHi;
        const t = Math.abs(denom) > 1e-9 ? lo + (hi - lo) * Math.max(0, Math.min(1, sLo / denom)) : (lo + hi) * 0.5;
        const k = outPos.length / 3;
        edgeCache.set(ek, k);
        outPos.push(ax + dx * t, ay + dy * t, az + dz * t);
        if (outNrm) {
            const nx = nrm[a * 3] + (nrm[b * 3] - nrm[a * 3]) * t;
            const ny = nrm[a * 3 + 1] + (nrm[b * 3 + 1] - nrm[a * 3 + 1]) * t;
            const nz = nrm[a * 3 + 2] + (nrm[b * 3 + 2] - nrm[a * 3 + 2]) * t;
            const l = Math.hypot(nx, ny, nz) || 1;
            outNrm.push(nx / l, ny / l, nz / l);
        }
        if (outUv) outUv.push(uv[a * 2] + (uv[b * 2] - uv[a * 2]) * t, uv[a * 2 + 1] + (uv[b * 2 + 1] - uv[a * 2 + 1]) * t);
        return k;
    };
    const triCount = idx ? idx.length / 3 : vCount / 3;
    const dropSteep = keepGreater ? 2.0 : Infinity;
    for (let t = 0; t < triCount; t++) {
        let a = idx ? idx[t * 3] : t * 3;
        let b = idx ? idx[t * 3 + 1] : t * 3 + 1;
        let c = idx ? idx[t * 3 + 2] : t * 3 + 2;
        // Drop vertical curtain triangles created where the 2D heightmap jumps between stacked tunnel levels!
        if (dropSteep < Infinity) {
            const ya = pos[a * 3 + 1], yb = pos[b * 3 + 1], yc = pos[c * 3 + 1];
            if (Math.max(ya, yb, yc) - Math.min(ya, yb, yc) > dropSteep) continue;
        }
        const ia = val[a] >= 0 ? 1 : 0, ib = val[b] >= 0 ? 1 : 0, ic = val[c] >= 0 ? 1 : 0;
        const inside = ia + ib + ic;
        if (inside === 0) continue;
        if (inside === 3) { outIdx.push(keepV(a), keepV(b), keepV(c)); continue; }
        if (inside === 1) {
            if (ib) { const tmp = a; a = b; b = c; c = tmp; }
            else if (ic) { const tmp = c; c = b; b = a; a = tmp; }
            outIdx.push(keepV(a), lerpV(a, b), lerpV(a, c));
        } else {
            if (!ia) { const tmp = a; a = b; b = c; c = tmp; }
            else if (!ib) { const tmp = c; c = b; b = a; a = tmp; }
            const bc = lerpV(b, c), ac = lerpV(a, c), ka = keepV(a);
            outIdx.push(ka, keepV(b), bc, ka, bc, ac);
        }
    }
    out.setAttribute("position", new THREE.Float32BufferAttribute(outPos, 3));
    if (outNrm) out.setAttribute("normal", new THREE.Float32BufferAttribute(outNrm, 3));
    if (outUv) out.setAttribute("uv", new THREE.Float32BufferAttribute(outUv, 2));
    out.setIndex(outIdx);
    out.computeBoundingSphere();
    out.computeBoundingBox();
    out.userData = Object.assign({}, geometry.userData, { rrClippedSolidRock: true });
    geometry.dispose();
    return out;
};

/** Cached solidRockFrame for a map's solidRock object (shared across floor chunks and editor overlays). */
Reactor3D.solidRockFrameFor = function(mapData) {
    const solid = mapData && mapData.reactor3d && mapData.reactor3d.solidRock;
    if (!solid || typeof solid !== "object" || typeof this.solidRockFrame !== "function") return null;
    const memo = this._solidRockFrameMemo || (this._solidRockFrameMemo = new WeakMap());
    let frame = memo.get(solid);
    if (!frame) {
        frame = this.solidRockFrame({ material: solid.material || "Rock", tint: solid.tint, solid });
        memo.set(solid, frame);
    }
    return frame;
};

/** Build clipped 3D overpass floor deck geometry for any elevated tunnel segments crossing over lower tunnels. */
Reactor3D.buildSolidRockOverpassFloor = function(mapData, width, height, yOffset) {
    const frame = this.solidRockFrameFor(mapData);
    if (!frame || !frame.segs.length) return null;
    const overs = frame.segs.filter(s => s.overpass);
    if (!overs.length) return null;
    // Bounding box covering overpass segments with 2-tile margin so the deck overlaps smoothly onto the ramps.
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const s of overs) {
        x0 = Math.min(x0, s.min[0]); z0 = Math.min(z0, s.min[2]);
        x1 = Math.max(x1, s.max[0]); z1 = Math.max(z1, s.max[2]);
    }
    x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(width, Math.ceil(x1)); z1 = Math.min(height, Math.ceil(z1));
    const nx = Math.max(1, x1 - x0), nz = Math.max(1, z1 - z0);
    const geo = new THREE.PlaneGeometry(nx, nz, nx, nz);
    geo.rotateX(-Math.PI / 2);
    geo.translate(x0 + nx / 2, 0, z0 + nz / 2);
    const pos = geo.attributes.position.array, uvs = geo.attributes.uv.array;
    // Set each vertex to the nearest overpass segment's floor height and match whole-map UVs.
    for (let i = 0, u = 0; i < pos.length; i += 3, u += 2) {
        const px = pos[i], pz = pos[i + 2];
        uvs[u] = px / width;
        uvs[u + 1] = 1 - pz / height;
        let bestD = Infinity, bestY = -1e4;
        for (let j = 0; j < overs.length; j++) {
            const s = overs[j];
            if (px < s.min[0] - 2 || px > s.max[0] + 2 || pz < s.min[2] - 2 || pz > s.max[2] + 2) continue;
            const vx = s.x1 - s.x0, vz = s.z1 - s.z0, lenSq = vx * vx + vz * vz;
            const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - s.x0) * vx + (pz - s.z0) * vz) / lenSq)) : 0;
            const d = Math.hypot(px - s.x0 - vx * t, pz - s.z0 - vz * t) - (s.r0 + (s.r1 - s.r0) * t);
            if (d < bestD) { bestD = d; bestY = s.f0 + (s.f1 - s.f0) * t; }
        }
        pos[i + 1] = bestY + (yOffset || 0) + 0.03;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.uv.needsUpdate = true;
    geo.computeVertexNormals();
    const min = frame.min, max = frame.max;
    const clipped = this.clipGeometryByField(geo, (x, y, z) => {
        if (y < -500 || x < min[0] || x > max[0] || z < min[2] || z > max[2]) return -1000;
        return this.solidRockField(frame, x, y + 0.14, z);
    }, -0.18, true);
    if (!clipped || !clipped.index || !clipped.index.count) {
        if (clipped) clipped.dispose();
        return null;
    }
    return clipped;
};

/** Clip a ground floor geometry cleanly to dug tunnel contours on a solidRock map so no floor juts outside cave walls. */
Reactor3D.clipGroundToSolidRock = function(geometry, mapData) {
    const frame = this.solidRockFrameFor(mapData);
    if (!frame) return geometry;
    if (!frame.segs.length) {
        return this.clipGeometryByField(geometry, () => -1000, -0.18, true);
    }
    const min = frame.min, max = frame.max;
    return this.clipGeometryByField(geometry, (x, y, z) => {
        if (x < min[0] || x > max[0] || z < min[2] || z > max[2]) return -1000;
        return this.solidRockField(frame, x, y + 0.12, z);
    }, -0.18, true);
};

Reactor3D.MapScene.prototype.makeGroundChunkGeometry = function(map, width, height, y, stepX, stepZ, x0, z0, nx, nz) {
    const w = nx * stepX, h = nz * stepZ;
    const hasSolidRock = !!(map && map.reactor3d && map.reactor3d.solidRock);
    let geometry = new THREE.PlaneGeometry(w, h, nx, nz);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(x0 + w / 2, y, z0 + h / 2);
    // Match the whole plane's UVs (0..1 across width x height, v=1 at z=0, v=0 at z=height).
    const uvs = geometry.attributes.uv.array;
    const positions = geometry.attributes.position.array;
    let hFirst = NaN, flatChunk = !hasSolidRock;
    for (let i = 0, u = 0; i < positions.length; i += 3, u += 2) {
        const px = positions[i], pz = positions[i + 2];
        uvs[u] = px / width;
        uvs[u + 1] = 1 - pz / height;
        const th = Reactor3D.terrainHeightAt(map, px, pz);
        if (i === 0) hFirst = th;
        else if (flatChunk && Math.abs(th - hFirst) > 1e-6) flatChunk = false;
        positions[i + 1] += th;
    }
    if (flatChunk) {
        // Verify 1-step normal border is also flat at hFirst before collapsing to 2 triangles.
        for (let i = 0; flatChunk && i < positions.length; i += 3) {
            const px = positions[i], pz = positions[i + 2];
            if (px > x0 + 1e-4 && px < x0 + w - 1e-4 && pz > z0 + 1e-4 && pz < z0 + h - 1e-4) continue;
            if (Math.abs(Reactor3D.terrainHeightAt(map, Math.max(0, px - stepX), pz) - hFirst) > 1e-6
                || Math.abs(Reactor3D.terrainHeightAt(map, Math.min(width, px + stepX), pz) - hFirst) > 1e-6
                || Math.abs(Reactor3D.terrainHeightAt(map, px, Math.max(0, pz - stepZ)) - hFirst) > 1e-6
                || Math.abs(Reactor3D.terrainHeightAt(map, px, Math.min(height, pz + stepZ)) - hFirst) > 1e-6) {
                flatChunk = false;
            }
        }
    }
    if (flatChunk) {
        geometry.dispose();
        geometry = new THREE.PlaneGeometry(w, h, 1, 1);
        geometry.rotateX(-Math.PI / 2);
        geometry.translate(x0 + w / 2, y + hFirst, z0 + h / 2);
        const fUvs = geometry.attributes.uv.array, fPos = geometry.attributes.position.array;
        for (let i = 0, u = 0; i < fPos.length; i += 3, u += 2) {
            fUvs[u] = fPos[i] / width;
            fUvs[u + 1] = 1 - fPos[i + 2] / height;
        }
        geometry.attributes.uv.needsUpdate = true;
        geometry.userData.rrFlatGround = true;
        geometry.userData.rrMaxSteep = 0;
    } else {
        geometry.attributes.position.needsUpdate = true;
        geometry.attributes.uv.needsUpdate = true;
        geometry.computeVertexNormals();
        // Seamless normals across chunk boundaries using terrain finite differences.
        const nrm = geometry.attributes.normal.array;
        for (let i = 0; i < positions.length; i += 3) {
            const px = positions[i], pz = positions[i + 2];
            if (px > x0 + 1e-4 && px < x0 + w - 1e-4 && pz > z0 + 1e-4 && pz < z0 + h - 1e-4) continue;
            const hL = Reactor3D.terrainHeightAt(map, Math.max(0, px - stepX), pz);
            const hR = Reactor3D.terrainHeightAt(map, Math.min(width, px + stepX), pz);
            const hU = Reactor3D.terrainHeightAt(map, px, Math.max(0, pz - stepZ));
            const hD = Reactor3D.terrainHeightAt(map, px, Math.min(height, pz + stepZ));
            const dx = (Math.min(width, px + stepX) - Math.max(0, px - stepX)) || stepX;
            const dz = (Math.min(height, pz + stepZ) - Math.max(0, pz - stepZ)) || stepZ;
            const nxv = (hL - hR) / dx, nzv = (hU - hD) / dz;
            const inv = 1 / Math.hypot(nxv, 1, nzv);
            nrm[i] = nxv * inv; nrm[i + 1] = inv; nrm[i + 2] = nzv * inv;
        }
        let maxSteep = 0;
        for (let i = 1; i < nrm.length; i += 3) {
            const st = 1 - Math.abs(nrm[i]);
            if (st > maxSteep) maxSteep = st;
        }
        geometry.userData.rrMaxSteep = maxSteep;
        geometry.userData.rrFlatGround = maxSteep < 0.05;
        geometry.attributes.normal.needsUpdate = true;
        if (hasSolidRock && Reactor3D.clipGroundToSolidRock) {
            geometry = Reactor3D.clipGroundToSolidRock(geometry, map);
        }
        if (!hasSolidRock && Reactor3D.ChunkedGround && Reactor3D.ChunkedGround.DISTANCE_LOD && nx >= 16 && nz >= 16 && (nx & 3) === 0 && (nz & 3) === 0) {
            const buildIndex = step => {
                const cols = nx / step, rows = nz / step, stride = nx + 1, half = step >> 1;
                const tris = [];
                for (let rz = 0; rz < rows; rz++) {
                    const r0 = rz * step, r1 = r0 + step;
                    const aRow = r0 * stride, bRow = r1 * stride;
                    const onTop = rz === 0, onBot = rz === rows - 1;
                    for (let cx = 0; cx < cols; cx++) {
                        const c0 = cx * step, c1 = c0 + step;
                        const onLeft = cx === 0, onRight = cx === cols - 1;
                        if (!onTop && !onBot && !onLeft && !onRight) {
                            const a = aRow + c0, b = bRow + c0, c = bRow + c1, d = aRow + c1;
                            tris.push(a, b, d, b, c, d);
                        } else {
                            // Watertight perimeter fan: stitch chunk border edges to full 1-tile vertex resolution
                            // so adjacent chunks or neighboring maps at different LOD steps never show T-junction cracks.
                            const m = (r0 + half) * stride + (c0 + half);
                            if (onLeft) {
                                for (let r = r0; r < r1; r++) tris.push(m, r * stride + c0, (r + 1) * stride + c0);
                            } else {
                                tris.push(m, aRow + c0, bRow + c0);
                            }
                            if (onBot) {
                                for (let c = c0; c < c1; c++) tris.push(m, bRow + c, bRow + c + 1);
                            } else {
                                tris.push(m, bRow + c0, bRow + c1);
                            }
                            if (onRight) {
                                for (let r = r1; r > r0; r--) tris.push(m, r * stride + c1, (r - 1) * stride + c1);
                            } else {
                                tris.push(m, bRow + c1, aRow + c1);
                            }
                            if (onTop) {
                                for (let c = c1; c > c0; c--) tris.push(m, aRow + c, aRow + c - 1);
                            } else {
                                tris.push(m, aRow + c1, aRow + c0);
                            }
                        }
                    }
                }
                return new THREE.BufferAttribute(new Uint32Array(tris), 1);
            };
            geometry.userData.rrGroundLods = {
                cx: x0 + w * 0.5, cy: y + hFirst, cz: z0 + h * 0.5, span: Math.max(w, h),
                x0, z0, x1: x0 + w, z1: z0 + h,
                full: geometry.index, half: buildIndex(2), quarter: buildIndex(4)
            };
        }
    }
    geometry.computeBoundingSphere();
    geometry.userData.terrainBaseY = y;
    geometry.userData.terrainPlane = true;
    return geometry;
};

Reactor3D.MapScene.prototype.groundPlaneChunks = function(width, height, y) {
    const plan = this.groundPlaneChunkPlan(width, height, y);
    if (!plan) return null;
    const out = [];
    for (const s of plan.specs) out.push(this.makeGroundChunkGeometry(plan.map, width, height, y, plan.stepX, plan.stepZ, s.x0, s.z0, s.nx, s.nz));
    return out;
};

Reactor3D.MapScene.prototype.groundPlane = function(width, height, y) {
    const map = this._terrainMap;
    const segX = map ? Math.max(1, Math.min(256, Math.round(width))) : 1;
    const segY = map ? Math.max(1, Math.min(256, Math.round(height))) : 1;
    const geometry = new THREE.PlaneGeometry(width, height, segX, segY);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(width / 2, y, height / 2);
    if (map) {
        const positions = geometry.attributes.position.array;
        for (let i = 0; i < positions.length; i += 3) {
            positions[i + 1] += Reactor3D.terrainHeightAt(map, positions[i], positions[i + 2]);
        }
        geometry.attributes.position.needsUpdate = true;
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        // A plane's every vertex starts at one height; `updateTerrain` lifts
        // from there and re-lights it (`terrainPlane`).
        geometry.userData.terrainBaseY = y;
        geometry.userData.terrainPlane = true;
        if (map.reactor3d && map.reactor3d.solidRock && Reactor3D.clipGroundToSolidRock) {
            return Reactor3D.clipGroundToSolidRock(geometry, map);
        }
    }
    return geometry;
};

/**
 * The floor on shaped ground. Its image is laid from above, which stretches into streaks on a
 * slope, so where the ground leans it is also laid from the sides (world position, `tilesW` x
 * `tilesH` tiles to a repeat, as from above) and blended by facing; flat ground keeps the plain
 * lookup. Past `slope` degrees, give or take a noisy edge, it turns to the `cliff` texture
 * (triplanar at the rocks' scale) through a band of bare earth. The cliff waits for its image:
 * a missing one leaves the floor as it was. Sampled with explicit gradients, so the branches
 * that skip work on flat ground draw no seams.
 */
/** Where rock starts and where it is whole, as steepness (1 - n.y): at `slope` degrees and 14 degrees on. */
Reactor3D.cliffBand = function(slope, target) {
    const toRad = Math.PI / 180, degrees = Reactor3D.clampCliffSlope(slope);
    return target.set(1 - Math.cos(degrees * toRad), 1 - Math.cos(Math.min(89, degrees + 14) * toRad));
};

/** A cliff's tint as a rock piece's: the colour's own numbers, multiplied in; white for none. */
Reactor3D.cliffTint = function(tint, target) {
    return typeof tint === "string" && /^#[0-9a-f]{6}$/i.test(tint)
        ? target.set(...[1, 3, 5].map(i => parseInt(tint.slice(i, i + 2), 16) / 255))
        : target.set(1, 1, 1);
};

Reactor3D.groundSlopeMaterial = function(material, tilesW, tilesH, cliff, slope, tint, detail, ground, frame) {
    if (!material || material.__reactorGroundSlope) return material;
    material.__reactorGroundSlope = {
        // Where the ground is drawn and where its map lies in the world (the scene's own two vectors, or none).
        shift: frame ? frame.shift : new THREE.Vector3(),
        place: frame ? frame.place : new THREE.Vector3(),
        tiles: new THREE.Vector2(tilesW > 0 ? tilesW : 1, tilesH > 0 ? tilesH : 1),
        band: Reactor3D.cliffBand(slope, new THREE.Vector2()),
        cliff: cliff || null,
        tint: Reactor3D.cliffTint(tint, new THREE.Vector3()),
        // The cliff material's normal and roughness maps and its repeat, as its rock pieces wear them.
        detail: detail || null,
        // The ground types painted over the floor (groundLayers, reactor_3d_world.js), or none.
        ground: ground || null
    };
    const earlier = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        const own = this.__reactorGroundSlope;
        shader.uniforms.rrGroundTiles = { value: own.tiles };
        shader.uniforms.rrGroundShift = { value: own.shift };
        shader.uniforms.rrGroundPlace = { value: own.place };
        shader.uniforms.rrCliffBand = { value: own.band };
        shader.uniforms.rrCliffMap = { value: own.cliff };
        shader.uniforms.rrCliffScale = own.detail ? own.detail.triScale : { value: 1 / Reactor3D.ROCK_UV };
        const weakFast = !!(Reactor3D.WEAK_FAST_GROUND !== false && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        const maps = !!(own.detail && own.detail.maps && !weakFast && !own.noCliff);
        if (maps) {
            shader.uniforms.rrCliffDetail = own.detail.map;
            shader.uniforms.rrCliffDetailParams = own.detail.params;
        }
        shader.uniforms.rrCliffTint = { value: own.tint };
        // 1 once the cliff image has arrived; read every frame, so it switches on by itself.
        shader.uniforms.rrCliffOn = { get value() { return own.cliff && own.cliff.image ? 1 : 0; } };
        const types = own.ground;
        Reactor3D.MipBias.install();
        if (types) Reactor3D.groundTypesUniforms(shader, types);
        shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vRRGroundPos;\nvarying vec3 vRRGroundN;")
            .replace("#include <project_vertex>", "#include <project_vertex>\nvRRGroundPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRRGroundN = normalize(mat3(modelMatrix) * normal);");
        const groundBody = types
            ? (weakFast && Reactor3D.groundTypesFastBodyGLSL ? Reactor3D.groundTypesFastBodyGLSL(types, !!own.flat) : Reactor3D.groundTypesBodyGLSL(types))
            : "";
        const mapGlsl = own.noCliff
            ? (own.flat && (!types || weakFast) ? Reactor3D.GROUND_FLAT_MAP_GLSL : Reactor3D.GROUND_NOCLIFF_MAP_GLSL)
            : Reactor3D.GROUND_SLOPE_MAP_GLSL;
        shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\n" + Reactor3D.GROUND_SLOPE_COMMON_GLSL
                + (maps ? "\n#define RR_CLIFF_DETAIL\nuniform sampler2D rrCliffDetail;\nuniform vec4 rrCliffDetailParams;\n" + Reactor3D.DETAIL_FUNCTIONS_GLSL : "")
                + (types ? "\n" + Reactor3D.groundTypesHeaderGLSL(types) : ""))
            .replace("#include <map_fragment>", mapGlsl.replace("//RR_GROUND_TYPES", groundBody));
    };
    const earlierKey = material.customProgramCacheKey;
    material.customProgramCacheKey = function() {
        const own = this.__reactorGroundSlope, types = own.ground;
        const weakFast = !!(Reactor3D.WEAK_FAST_GROUND !== false && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        return (typeof earlierKey === "function" ? earlierKey.call(this) : "") + "|groundslope" + (own.detail && own.detail.maps && !weakFast && !own.noCliff ? "|cliffdetail" : "")
            + (types ? "|ground" + types.count + (types.detail ? "d" : "") : "")
            + (own.noCliff ? (own.flat && (!types || weakFast) ? "|gflat" : "|gnocliff") : "")
            + (weakFast ? "|wfast" : "")
            // Another cliff material was put on this floor (setRoomCliff): its maps are bound by a program of its own.
            + (own.swap ? "|swap" + own.swap : "");
    };
    material.needsUpdate = true;
    return material;
};

/**
 * The floor's cliff as `{ name, slope, tint }` on a map already laid (the editor shows a
 * change as it is made): the slope and the tint at once, another material when its image is
 * in (`load` hands it over; without one, the scene's own loader). False when this floor has
 * no slopes that turn to rock.
 */
Reactor3D.MapScene.prototype.setRoomCliff = function(cliff, load) {
    const floor = (this._meshes || []).find(mesh => mesh && mesh.userData && mesh.userData.roomPiece === "floor");
    const laid = floor && floor.material && (floor.material.__rrSrcMat || floor.material);
    const own = laid && laid.__reactorGroundSlope;
    if (!own || !cliff) return false;
    const name = typeof cliff.name === "string" ? cliff.name.trim() : Reactor3D.GROUND_CLIFF;
    const slope = Reactor3D.clampCliffSlope(cliff.slope);
    const tint = typeof cliff.tint === "string" && /^#[0-9a-f]{6}$/i.test(cliff.tint) ? cliff.tint.toLowerCase() : "";
    Reactor3D.cliffBand(slope, own.band);
    Reactor3D.cliffTint(tint, own.tint);
    const on = !!(this._terrainMap && name);
    if (!this._roomCliff || this._roomCliff.name !== name || (on && !own.cliff)) {
        const from = typeof load === "function" ? load : this._cliffLoad;
        if (on) {
            // Asked for before its image was at hand, a material is remembered as missing: ask again.
            if (this._materialTextures && this._materialTextures[name] === null) delete this._materialTextures[name];
            if (this._materialDetails && this._materialDetails.get(name) === null) this._materialDetails.delete(name);
        }
        const texture = on ? this.materialTexture(name, from) : null;
        const detail = on && this.materialDetail ? this.materialDetail(name, from) : null;
        if (texture !== own.cliff || detail !== own.detail) {
            own.cliff = texture;
            own.detail = detail;
            own.swap = (own.swap || 0) + 1;
            floor.material.needsUpdate = true;
        }
    }
    this._roomCliff = { name, slope, tint };
    return true;
};

Reactor3D.GROUND_SLOPE_COMMON_GLSL = [
    "varying vec3 vRRGroundPos;",
    "varying vec3 vRRGroundN;",
    "uniform vec2 rrGroundTiles;",
    // The ground in its map's own tiles (its paint), and in the world the map is one map of (its grain, its edges).
    "uniform vec3 rrGroundShift;",
    "uniform vec3 rrGroundPlace;",
    "#define rrGroundIn (vRRGroundPos - rrGroundShift)",
    "#define rrGroundAt (vRRGroundPos - rrGroundShift + rrGroundPlace)",
    "uniform vec2 rrCliffBand;",
    "uniform sampler2D rrCliffMap;",
    "uniform float rrCliffScale;",
    "uniform float rrCliffOn;",
    "uniform vec3 rrCliffTint;",
    "float rrGroundHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "float rrGroundNoise(vec2 p) {",
    "\tvec2 i = floor(p), f = fract(p);",
    "\tf = f * f * (3.0 - 2.0 * f);",
    "\treturn mix(mix(rrGroundHash(i), rrGroundHash(i + vec2(1.0, 0.0)), f.x), mix(rrGroundHash(i + vec2(0.0, 1.0)), rrGroundHash(i + vec2(1.0, 1.0)), f.x), f.y);",
    "}"
].join("\n");

Reactor3D.GROUND_FLAT_MAP_GLSL = [
    "#ifdef USE_MAP",
    "\tvec4 sampledDiffuseColor = texture2D(map, vMapUv, rrMipBias);",
    "//RR_GROUND_TYPES",
    "\tdiffuseColor *= sampledDiffuseColor;",
    "#endif"
].join("\n");

Reactor3D.GROUND_NOCLIFF_MAP_GLSL = [
    "#ifdef USE_MAP",
    "\tvec3 rrGN = normalize(vRRGroundN);",
    "\tvec3 rrGW = pow(abs(rrGN), vec3(4.0));",
    "\trrGW /= max(rrGW.x + rrGW.y + rrGW.z, 1e-4);",
    "\tvec3 rrGdx = dFdx(vRRGroundPos), rrGdy = dFdy(vRRGroundPos);",
    "\tvec4 sampledDiffuseColor = texture2D(map, vMapUv, rrMipBias);",
    "\tif (rrGW.x + rrGW.z > 0.01) {",
    "\t\tvec2 rrGS = 1.0 / rrGroundTiles, rrGB = rrGS * exp2(rrMipBias);",
    "\t\tvec4 rrGX = textureGrad(map, rrGroundAt.zy * rrGS, rrGdx.zy * rrGB, rrGdy.zy * rrGB);",
    "\t\tvec4 rrGZ = textureGrad(map, rrGroundAt.xy * rrGS, rrGdx.xy * rrGB, rrGdy.xy * rrGB);",
    "\t\tsampledDiffuseColor = rrGX * rrGW.x + sampledDiffuseColor * rrGW.y + rrGZ * rrGW.z;",
    "\t}",
    "//RR_GROUND_TYPES",
    "\tdiffuseColor *= sampledDiffuseColor;",
    "#endif"
].join("\n");

Reactor3D.GROUND_SLOPE_MAP_GLSL = [
    "#ifdef USE_MAP",
    "\tvec3 rrGN = normalize(vRRGroundN);",
    "\tvec3 rrGW = pow(abs(rrGN), vec3(4.0));",
    "\trrGW /= max(rrGW.x + rrGW.y + rrGW.z, 1e-4);",
    "\tvec3 rrGdx = dFdx(vRRGroundPos), rrGdy = dFdy(vRRGroundPos);",
    "\tvec4 sampledDiffuseColor = texture2D(map, vMapUv, rrMipBias);",
    "\tfloat rrSteep = 1.0 - abs(rrGN.y);",
    // Laid from the sides only where that shows: under a hundredth of the blend it is the plain lookup.
    "\tif (rrGW.x + rrGW.z > 0.01) {",
    // The lookups by explicit gradients take the mip bias as a scale of those gradients.
    "\t\tvec2 rrGS = 1.0 / rrGroundTiles, rrGB = rrGS * exp2(rrMipBias);",
    "\t\tvec4 rrGX = textureGrad(map, rrGroundAt.zy * rrGS, rrGdx.zy * rrGB, rrGdy.zy * rrGB);",
    "\t\tvec4 rrGZ = textureGrad(map, rrGroundAt.xy * rrGS, rrGdx.xy * rrGB, rrGdy.xy * rrGB);",
    "\t\tsampledDiffuseColor = rrGX * rrGW.x + sampledDiffuseColor * rrGW.y + rrGZ * rrGW.z;",
    "\t}",
    // The ground types painted on the map go over the floor here, under the cliff (groundTypesBodyGLSL).
    "//RR_GROUND_TYPES",
    "\tif (rrCliffOn > 0.5 && rrSteep > rrCliffBand.x - 0.12) {",
    "\t\tvec3 rrCP = rrGroundAt * rrCliffScale, rrCdx = rrGdx * rrCliffScale, rrCdy = rrGdy * rrCliffScale;",
    "\t\tvec4 rrRock = textureGrad(rrCliffMap, rrCP.zy, rrCdx.zy, rrCdy.zy) * rrGW.x + textureGrad(rrCliffMap, rrCP.xz, rrCdx.xz, rrCdy.xz) * rrGW.y + textureGrad(rrCliffMap, rrCP.xy, rrCdx.xy, rrCdy.xy) * rrGW.z;",
    // A wandering edge: broad noise over the ground, finer noise, and the rock's own light and dark.
    "\t\tfloat rrEdge = rrGroundNoise(rrGroundAt.xz * 0.3 + rrGroundAt.y * 0.2) * 0.6 + rrGroundNoise(rrGroundAt.xz * 1.6 - rrGroundAt.y * 0.7) * 0.4;",
    "\t\tfloat rrLum = dot(rrRock.rgb, vec3(0.299, 0.587, 0.114));",
    // The cliff material's relief and sheen, as on its rock pieces (reactor_3d_world.js injectMaterialDetail).
    "#ifdef RR_CLIFF_DETAIL",
    "\t\tif (rrCliffDetailParams.w > 0.5) {",
    "\t\t\tfloat rrCR;",
    "\t\t\tvec3 rrCN = rrDetailTriplanar(rrCliffDetail, rrCP, rrCdx, rrCdy, rrGN, rrGW, rrCliffDetailParams.x, rrCR);",
    "\t\t\trrRock.rgb = rrDetailShade(rrRock.rgb, rrGN, rrCN, rrCR, vRRGroundPos, rrCliffDetailParams);",
    "\t\t}",
    "#endif",
    // Shaded by facing as the rock pieces are (reactor_3d_world.js rockMesh), so a cliff in the ground and a rock against it match.
    "\t\tfloat rrSide = 0.6 + 0.2 * (rrGN.x * 0.5 + 0.5) + 0.12 * (rrGN.z * 0.5 + 0.5);",
    "\t\trrRock.rgb *= rrGN.y > 0.0 ? rrSide + (1.0 - rrSide) * min(1.0, rrGN.y * 1.25) : rrSide * (1.0 + 0.5 * rrGN.y);",
    // Their crevices' shade too, mottled, and their tint.
    "\t\trrRock.rgb *= (0.68 + 0.27 * rrEdge) * rrCliffTint;",
    "\t\tfloat rrCliff = smoothstep(rrCliffBand.x, rrCliffBand.y, rrSteep + (rrEdge - 0.5) * 0.16 + (rrLum - 0.4) * 0.1);",
    // Bare earth where the grass gives out: darker and browner across the middle of the blend.
    "\t\tfloat rrEarth = rrCliff * (1.0 - rrCliff) * 4.0;",
    "\t\tsampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * vec3(0.62, 0.52, 0.4), rrEarth * 0.55);",
    "\t\tsampledDiffuseColor = mix(sampledDiffuseColor, vec4(rrRock.rgb, sampledDiffuseColor.a), rrCliff);",
    "\t}",
    "\tdiffuseColor *= sampledDiffuseColor;",
    "#endif"
].join("\n");


/**
 * The sky: a sphere of the image around the camera, inside face only, drawn
 * before everything and never lit, fogged or written to depth. It follows
 * the camera each frame (`updateSky`), so it is never reached and has no
 * edge; the image repeats around it at its own scale so a tileable
 * parallax joins seamlessly, and drifts by the room's scroll speeds the
 * way a 2D parallax scrolls. Radius well inside the camera's far plane.
 */
Reactor3D.SKY_RADIUS = 160;

// Additive passes contribute less light through fog; adding the fog colour
// here would brighten the same fog again for every lamp or layer.
Reactor3D.additiveFogFragment = [
    "#ifdef USE_FOG",
    "#ifdef FOG_EXP2",
    "gl_FragColor.a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);",
    "#else",
    "gl_FragColor.a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);",
    "#endif",
    "#endif"
].join("\n");
Reactor3D.applyAdditiveFog = function(shader) {
    shader.fragmentShader = shader.fragmentShader.replace("#include <fog_fragment>", Reactor3D.additiveFogFragment);
};
Reactor3D.SKY_REPEATS = 4;

/**
 * A sky that streams past: the picture stands upright out of both sides and is laid along the line of travel by
 * the logarithm of the angle from it, so it keeps its shape everywhere, grows small ahead and behind, and moving it
 * along carries every star from ahead to behind, out of every window. `way` is the direction travelled (w: 1
 * streaming, 0 turning); `lay` is the times round, the picture's width as an angle, and how far it has run (the
 * texture's own offset, read whenever it is uploaded, so the easing between ticks and the editor's carrying on
 * hold for it too).
 */
Reactor3D.skyStreamUniforms = function(texture) {
    const way = new THREE.Vector4(0, 0, -1, 0), lay = new THREE.Vector4(1, 1, 0, 0);
    Object.defineProperty(lay, "z", { get: () => texture.offset.x, set() {}, enumerable: true, configurable: true });
    return { way, lay };
};

/** Sets how the sky moves, from what `skyFor` says, on the dome as it stands. */
Reactor3D.setSkyMotion = function(mesh, sky, width, height) {
    const state = mesh && mesh.userData.sky, stream = mesh && mesh.material.userData.rrSkyStream;
    if (!state || !stream || !sky) return;
    const wide = Math.max(1, width || 1), high = Math.max(1, height || 1), on = sky.motion === "stream";
    // Image pixels a frame, as texture units: one image is one unit.
    state.driftX = on ? 0 : (Number(sky.scrollX) || 0) / wide;
    state.driftY = on ? 0 : (Number(sky.scrollY) || 0) / high;
    stream.way.w = on ? 1 : 0;
    if (!on) return;
    // (Upright on the left as on the right, and to and fro overhead and underfoot, so no edge of it shows.)
    const heading = (Number(sky.heading) || 0) * Math.PI / 180, around = Math.max(2, this.SKY_REPEATS * wide / high);
    stream.way.set(Math.sin(heading), 0, -Math.cos(heading), 1);
    stream.lay.x = around;
    stream.lay.y = 2 * Math.PI / around * wide / high;
    state.driftX = (Number(sky.speed) || 0) * Math.PI / 180 / 60 / stream.lay.y;
};

Reactor3D.SKY_STREAM_GLSL = [
    "uniform vec4 rrSkyWay;",
    "uniform vec4 rrSkyLay;",
    "vec4 rrSkyStream(sampler2D picture, vec3 ray) {",
    "\tvec3 dir = normalize(ray);",
    "\tfloat along = clamp(dot(dir, rrSkyWay.xyz), -0.99999, 0.99999);",
    "\tfloat off = sqrt(1.0 - along * along);",
    "\tvec3 side = vec3(-rrSkyWay.z, 0.0, rrSkyWay.x);",
    "\tfloat turn = atan(dir.y, abs(dot(dir, side))) / 6.28318531 * rrSkyLay.x;",
    "\tturn = abs(mod(turn + 0.5, 2.0) - 1.0);",
    "\tfloat run = 0.5 * log((1.0 + along) / (1.0 - along)) / rrSkyLay.y + rrSkyLay.z;",
    // The same scale both ways at every point (so one number, and no seam where the angle comes round).
    "\tfloat grain = max(length(dFdx(dir)), length(dFdy(dir))) / off;",
    "\tvec4 seen = textureGrad(picture, vec2(run, turn), vec2(grain / rrSkyLay.y, 0.0), vec2(0.0, grain * rrSkyLay.x / 6.28318531));",
    // Dead ahead and behind it would repeat into rings: there it fades into its own average.
    "\treturn mix(textureLod(picture, vec2(run, turn), 12.0), seen, smoothstep(0.04, 0.4, off));",
    "}",
    ""
].join("\n");

Reactor3D.MapScene.prototype.addSky = function(sky, load, tileSize) {
    if (!sky || !sky.name || typeof load !== "function") return;
    let bitmap = null;
    try {
        bitmap = load(sky.name);
    } catch (error) {
        console.warn(`Reactor3D: sky "${sky.name}" could not be loaded.`, error);
    }
    this.addSkyImage(sky, bitmap, tileSize);
};

Reactor3D.MapScene.prototype.addSkyImage = function(sky, bitmap, tileSize) {
    if (!bitmap) return;
    if (bitmap.isReady && !bitmap.isReady()) {
        if (typeof bitmap.addLoadListener === "function") {
            const build = this._build;
            bitmap.addLoadListener(() => {
                if (this._scene && this._build === build) this.addSkyImage(sky, bitmap, tileSize);
            });
        }
        return;
    }
    const size = tileSize || 48;
    const imageWidth = (bitmap.width || 0) / size;
    const imageHeight = (bitmap.height || 0) / size;
    if (!(imageWidth > 0) || !(imageHeight > 0)) return;
    const texture = this.textureFor(bitmap, true);
    if (!texture) return;
    const radius = Reactor3D.SKY_RADIUS;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    // A quarter turn of sky per image, at the image's own aspect: tiled at
    // its pixel scale a 1800px sky repeated twenty-seven times around and
    // read as a pattern of specks, not clouds.
    texture.repeat.set(Reactor3D.SKY_REPEATS, Math.max(1, Math.round(Reactor3D.SKY_REPEATS * 0.5 * (imageWidth / imageHeight))));
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    // It is drawn first and tests depth: into a cleared target every pixel passes, as before, and where the
    // ground and the pieces were laid into depth first (DepthFirst) the sky behind them is not shaded at all.
    const material = new THREE.MeshBasicMaterial({
        map: texture, side: THREE.BackSide, depthWrite: false, depthTest: true
    });
    const stream = material.userData.rrSkyStream = Reactor3D.skyStreamUniforms(texture);
    // Seen from under the water, the sky hazes like everything else above the surface.
    if (Reactor3D.waterVolumeMaterial) Reactor3D.waterVolumeMaterial(material);
    // Drawn at infinity: the background, whatever planes clip the view. A mirror's view has its
    // near plane on the glass and its far plane tilted with it, which cut the dome to a disc and
    // left a lake seen from a rooftop mirroring the white clear colour around it.
    const skyCompile = material.onBeforeCompile, skyKey = material.customProgramCacheKey;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof skyCompile === "function") skyCompile.call(this, shader, renderer);
        shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n\tgl_Position.z = gl_Position.w * 0.99999;");
        // Fog is strongest near the horizon, with a shorter path through the air overhead.
        shader.vertexShader = "varying vec3 rrSkyRay;\n" + shader.vertexShader.replace(
            "#include <project_vertex>", "rrSkyRay = position;\n#include <project_vertex>");
        shader.fragmentShader = "varying vec3 rrSkyRay;\n" + shader.fragmentShader.replace("#include <fog_fragment>", [
            "#ifdef USE_FOG",
            "float rrSkyDepth = " + radius.toFixed(1) + " * mix(1.0, 0.2, smoothstep(0.0, 1.0, normalize(rrSkyRay).y));",
            "#ifdef FOG_EXP2",
            "float rrSkyFog = 1.0 - exp(-fogDensity * fogDensity * rrSkyDepth * rrSkyDepth);",
            "#else",
            "float rrSkyFog = smoothstep(fogNear, fogFar, rrSkyDepth);",
            "#endif",
            "gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, rrSkyFog);",
            "#endif"
        ].join("\n"));
        shader.uniforms.rrSkyWay = { value: stream.way };
        shader.uniforms.rrSkyLay = { value: stream.lay };
        shader.fragmentShader = Reactor3D.SKY_STREAM_GLSL + shader.fragmentShader.replace("#include <map_fragment>",
            "#include <map_fragment>\n\tif (rrSkyWay.w > 0.5) diffuseColor = vec4(diffuse, opacity) * rrSkyStream(map, rrSkyRay);");
        // The sky of the map over this one (Reactor3D.Levels) is seen only through the openings up to it: where
        // the line from the eye meets that map's ground inside one. Off (0) for a map's own sky.
        const levels = Reactor3D.Levels;
        if (levels && levels.cutUniforms) {
            const shared = levels.cutUniforms(), n = levels.CUTS;
            shader.uniforms.rrLvlBox = shared.rrLvlBox; shader.uniforms.rrLvlBand = shared.rrLvlBand; shader.uniforms.rrLvlCount = shared.rrLvlCount;
            shader.uniforms.rrSkyWindow = this.userData.rrSkyWindow || (this.userData.rrSkyWindow = { value: 0 });
            shader.vertexShader = "varying vec3 vRRSkyAt;\n" + shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n\tvRRSkyAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
            shader.fragmentShader = "varying vec3 vRRSkyAt;\nuniform float rrSkyWindow;\nuniform vec4 rrLvlBox[" + n + "];\nuniform vec4 rrLvlBand[" + n + "];\nuniform int rrLvlCount;\n" + shader.fragmentShader.replace("#include <map_fragment>", [
                "if (rrSkyWindow > 0.5) {",
                "\tbool rrSkyOpen = false;",
                "\tvec3 rrSkyDir = vRRSkyAt - cameraPosition;",
                "\tif (rrSkyDir.y > 0.0001) {",
                "\t\tfor (int rrSi = 0; rrSi < " + n + "; rrSi++) {",
                "\t\t\tif (rrSi >= rrLvlCount) break;",
                "\t\t\tfloat rrSt = (rrLvlBand[rrSi].y - cameraPosition.y) / rrSkyDir.y;",
                "\t\t\tvec2 rrSh = cameraPosition.xz + rrSkyDir.xz * rrSt;",
                "\t\t\tvec4 rrSb = rrLvlBox[rrSi];",
                "\t\t\tif (rrSt > 0.0 && rrSh.x > rrSb.x && rrSh.y > rrSb.y && rrSh.x < rrSb.z && rrSh.y < rrSb.w) rrSkyOpen = true;",
                "\t\t}",
                "\t}",
                "\tif (!rrSkyOpen) discard;",
                "}",
                "\t#include <map_fragment>",
                // Straight up and down the picture's edges meet in a point (a star of streaks): there it fades into
                // its own colour far blurred, the average of the sky round it.
                "#ifdef USE_MAP",
                "\tfloat rrPole = smoothstep(0.62, 0.93, abs(normalize(vRRSkyAt - cameraPosition).y));",
                "\tif (rrPole > 0.0 && rrSkyWay.w < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(map, vMapUv, 12.0).rgb, rrPole);",
                "#endif"
            ].join("\n"));
        }
    };
    material.customProgramCacheKey = function() { return (typeof skyKey === "function" ? skyKey.call(this) : "") + "|sky-infinite-2"; };
    this._materials.push(material);
    const geometry = new THREE.SphereGeometry(radius, 48, 24);
    const mesh = new THREE.Mesh(geometry, material);
    // Draw at the end of the opaque pass (before all transparents) so hardware Early-Z
    // rejects sky pixels covered by buildings, terrain, and characters.
    mesh.renderOrder = 100;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.roomPiece = "sky";
    mesh.userData.sky = {
        driftX: 0,
        driftY: 0,
        unlit: !!sky.unlit,
        frame: null
    };
    Reactor3D.setSkyMotion(mesh, sky, bitmap.width, bitmap.height);
    if (!this._skyGroup) {
        this._skyGroup = new THREE.Group();
        this._skyGroup.name = "sky-dome";
        this._skyGroup.matrixAutoUpdate = false;
        this._skyGroup.matrixWorldAutoUpdate = false;
        if (this._scene) this._scene.add(this._skyGroup);
    }
    this._skyGroup.add(mesh);
    this._meshes.push(mesh);
    this._sky = mesh;
    // The dome stands around whichever camera draws: mirrors and the reflection capture move it
    // to their own eye for their draw (see `Reactor3D.withSkyAt`).
    mesh.userData.rrSkyDome = true;
    if (this._scene) this._scene.userData.rrSkyDome = mesh;
};

/**
 * Where the sky's drift has got to, and putting a new sky back there: the
 * editor rebuilds the scene on an edit, and a sky that started over each
 * time visibly jumped back while the map was being worked on.
 */
Reactor3D.MapScene.prototype.skyOffset = function() {
    const texture = this._sky && this._sky.material && this._sky.material.map;
    return texture ? { x: texture.offset.x, y: texture.offset.y } : null;
};

Reactor3D.MapScene.prototype.setSkyOffset = function(offset) {
    const texture = this._sky && this._sky.material && this._sky.material.map;
    if (!texture || !offset) return;
    if (Number.isFinite(offset.x)) texture.offset.x = offset.x;
    if (Number.isFinite(offset.y)) texture.offset.y = offset.y;
};

/** Each frame: the sky stands around the camera and drifts by the frames elapsed. */
Reactor3D.MapScene.prototype.updateSky = function(camera, frame) {
    const mesh = this._sky;
    // Only a map under a sky has a time of day for its reflections: indoors the studio stays as it is.
    Reactor3D._skyFollows = !!(mesh && mesh.parent);
    if (!mesh || !mesh.parent) return;
    if (camera) {
        mesh.position.copy(camera.position);
        // The sky sits in `belowGroup` (which is `StillGroup.holdStatic` + `freezeStaticMeshes`),
        // so `scene.updateMatrixWorld()` does not walk into it. Always update BOTH local and world
        // matrices here so the dome never lags behind the camera until the next reflection tick.
        mesh.updateMatrix();
        mesh.updateMatrixWorld(true);
    }
    // The sky at the map's time of day: deep blue at night, warm at dusk (a uniform, nothing rebuilt).
    // When `skyUnlit` is set (e.g., deep space outside a moody indoor starship), keep full vivid brightness.
    const drift = mesh.userData.sky;
    if (mesh.material && mesh.material.color) {
        if (drift && drift.unlit) {
            mesh.material.color.setRGB(1, 1, 1);
        } else if (Reactor3D.daylight) {
            const sky = Reactor3D.daylight().skyLinear;
            mesh.material.color.setRGB(sky[0], sky[1], sky[2]);
        }
    }
    if (!drift || !Number.isFinite(frame)) return;
    if (drift.frame !== null && (drift.driftX || drift.driftY)) {
        const elapsed = Math.max(0, Math.min(60, frame - drift.frame));
        const texture = mesh.material.map;
        const stepX = drift.driftX * elapsed, stepY = drift.driftY * elapsed;
        drift.stepX = stepX; drift.stepY = stepY; drift.tickFrame = frame;
        // Positive X scrolls the image left across the view, as a 2D parallax does.
        texture.offset.x = ((texture.offset.x + stepX) % 1 + 1) % 1;
        texture.offset.y = ((texture.offset.y + stepY) % 1 + 1) % 1;
    } else if (drift) {
        drift.stepX = 0; drift.stepY = 0; drift.tickFrame = frame;
    }
    drift.frame = frame;
};

/** Skip a room floor only while an intact, opaque parallax hides it. */
Reactor3D.CoveredFloor = {
    enabled: true,
    /** Switch proven-opaque room floor materials out of the transparent pass for Early-Z and no alpha blend. */
    OPAQUE_FLOOR_MATERIAL: true,
    _applyOpaqueMaterial(record) {
        if (!this.OPAQUE_FLOOR_MATERIAL || !record || !record.opaque || record.kind !== "floor") return;
        const m = record.material;
        if (!m || (!m.transparent && !(m.alphaTest > 0))) return;
        m.transparent = false;
        m.alphaTest = 0;
        m.needsUpdate = true;
    },
    _scenes: new WeakMap(),
    _surfaces: new WeakMap(),
    _images: new WeakMap(),
    opaque(image) {
        // Live canvases/videos and unknown image types have no lasting alpha proof.
        if (!image || image.tagName !== "IMG" || !image.complete || !image.naturalWidth) return false;
        const known = this._images.get(image);
        if (known && known.src === image.src && known.width === image.naturalWidth && known.height === image.naturalHeight) return known.opaque;
        // Read in a worker: every pixel of a 2400px room image read back on
        // the main thread held the map's first frames for 80 ms each. Until
        // the answer comes the floor is drawn, as for any unproven image.
        if (this.analyseAsync(image)) return false;
        let opaque = false;
        try {
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            opaque = true;
            for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) { opaque = false; break; }
            canvas.width = canvas.height = 1;
        } catch (_) { /* Tainted/unavailable image: draw the original floor. */ }
        this._images.set(image, { src: image.src, width: image.naturalWidth, height: image.naturalHeight, opaque });
        return opaque;
    },
    asyncEnabled: true,
    _waiting: new Map(),
    /** Start the worker's read of `image`; false when that cannot be done (read here instead). */
    analyseAsync(image) {
        if (!this.asyncEnabled || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined"
            || typeof createImageBitmap !== "function" || typeof Blob === "undefined" || typeof URL === "undefined") return false;
        if (this._waiting.has(image)) return true;
        const key = { src: image.src, width: image.naturalWidth, height: image.naturalHeight };
        this._waiting.set(image, []);
        const settle = opaque => {
            const current = image.src === key.src && image.naturalWidth === key.width && image.naturalHeight === key.height;
            if (current) this._images.set(image, Object.assign({}, key, { opaque }));
            const records = this._waiting.get(image) || [];
            this._waiting.delete(image);
            for (const record of records) {
                record.opaque = current && opaque && !record.bitmap._animatedImage && record.bitmap.image === image && image.src === record.src;
                this._applyOpaqueMaterial(record);
            }
        };
        const fromWorker = Reactor3D.ImageWorker.opaque(image);
        if (fromWorker) { fromWorker.then(settle, () => settle(false)); return true; }
        try {
            const worker = this._worker || (this._worker = new Worker(URL.createObjectURL(new Blob([
                "self.onmessage = e => { const b = e.data.bitmap; let opaque = false; try {"
                + " const c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d', { willReadFrequently: true });"
                + " x.drawImage(b, 0, 0); const d = x.getImageData(0, 0, b.width, b.height).data; opaque = true;"
                + " for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) { opaque = false; break; } } catch (_) { opaque = false; }"
                + " b.close(); self.postMessage({ id: e.data.id, opaque }); };"
            ], { type: "text/javascript" })), { name: "Reactor image proof" }));
            const jobs = this._jobs || (this._jobs = new Map());
            if (!worker.onmessage) worker.onmessage = event => { const job = jobs.get(event.data.id); jobs.delete(event.data.id); if (job) job(event.data.opaque); };
            const id = (this._jobSerial = (this._jobSerial || 0) + 1);
            jobs.set(id, settle);
            createImageBitmap(image).then(bitmap => worker.postMessage({ id, bitmap }, [bitmap]), () => { jobs.delete(id); settle(false); });
        } catch (_) { settle(false); }
        return true;
    },
    /** A texture the warm-up re-sourced (an ImageBitmap of the same picture): its records follow. */
    retextured(texture) {
        for (const record of this._byTexture.get(texture) || []) {
            record.version = texture.version;
            record.sourceVersion = texture.source && texture.source.version;
        }
    },
    _byTexture: new WeakMap(),
    register(scene, mesh, bitmap, kind) {
        const geometry = mesh.geometry, material = mesh.material, texture = material.map;
        const image = bitmap.image;
        const posArr = geometry.attributes.position.array;
        const flat = posArr.length === 12;
        const record = { mesh, bitmap, kind, geometry, material, texture, image, src: image?.src,
            version: texture.version, sourceVersion: texture.source?.version,
            compile: material.onBeforeCompile, before: material.onBeforeRender, draw: mesh.onBeforeRender,
            positions: flat ? Array.from(posArr) : [], indices: flat && geometry.index ? Array.from(geometry.index.array) : [],
            opaque: !bitmap._animatedImage && this.opaque(image) };
        this._applyOpaqueMaterial(record);
        if (texture) { const list = this._byTexture.get(texture) || []; list.push(record); this._byTexture.set(texture, list); }
        // The worker's answer lands on the record when it comes.
        if (image && this._waiting.has(image)) this._waiting.get(image).push(record);
        this._surfaces.set(mesh, record);
        let entries = this._scenes.get(scene);
        if (!entries) this._scenes.set(scene, entries = []);
        entries.push(record);
        // Cached image dimensions can arrive before decoding finishes. Do the
        // one-time proof when decoding settles, never poll/read pixels per frame.
        if (image?.tagName === "IMG" && !image.complete && typeof image.decode === "function") {
            try { image.decode().then(() => {
                if (this._scenes.get(scene) !== entries || !entries.includes(record)) return;
                record.opaque = !bitmap._animatedImage && bitmap.image === image && image.src === record.src && this.opaque(image);
                this._applyOpaqueMaterial(record);
            }, () => {}); } catch (_) { /* Unavailable decode keeps the original draw. */ }
        }
    },
    intact(record, opaque) {
        const { mesh, material: m, geometry: g, texture: t, bitmap, image } = record;
        if (!mesh.visible || mesh.castShadow || mesh.geometry !== g || mesh.material !== m || !m.visible || m.map !== t || m.wireframe || m.vertexColors
            || m.opacity !== 1 || m.blending !== THREE.NormalBlending || !m.colorWrite || !m.depthWrite || !m.depthTest
            || m.depthFunc !== THREE.LessEqualDepth || m.stencilWrite || m.alphaMap || m.alphaHash || m.alphaToCoverage
            || m.clippingPlanes?.length || m.polygonOffset || m.onBeforeCompile !== record.compile
            || m.onBeforeRender !== record.before || mesh.onBeforeRender !== record.draw
            || m.alphaTest > 1 || bitmap._animatedImage || bitmap.image !== image || image?.src !== record.src
            || Reactor3D.ShaderWarmup.sourceImage(t) !== image || t.version !== record.version || t.source?.version !== record.sourceVersion
            || (opaque && !record.opaque)) return false;
        const p = g.attributes.position?.array, index = g.index?.array;
        if (g.drawRange.start !== 0 || g.drawRange.count < 6 || g.groups.length || g.morphAttributes.position || !p || !index
            || p.length !== record.positions.length || index.length !== record.indices.length) return false;
        for (let i = 0; i < p.length; i++) if (p[i] !== record.positions[i]) return false;
        for (let i = 0; i < index.length; i++) if (index[i] !== record.indices[i]) return false;
        // Factory floor vertices already carry world coordinates. Edited, rotated
        // or scaled scene hierarchies keep the ordinary rendering path.
        const e = mesh.matrixWorld.elements;
        for (let i = 0; i < 16; i++) if (e[i] !== (i % 5 === 0 ? 1 : 0)) return false;
        return true;
    },
    covers(floor, cover, camera) {
        const projection = camera.projectionMatrix.elements;
        if (!camera.isPerspectiveCamera || camera.parent || camera.reversedDepth
            || camera.scale.x !== 1 || camera.scale.y !== 1 || camera.scale.z !== 1
            || projection[11] !== -1 || projection[1] || projection[2] || projection[3] || projection[4]
            || projection[6] || projection[7] || projection[8] || projection[9] || projection[12] || projection[13] || projection[15]
            || Math.abs(projection[14] / (projection[10] - 1) - camera.near) > 1e-7
            || floor.mesh.parent !== cover.mesh.parent || floor.mesh.renderOrder !== -2 || cover.mesh.renderOrder !== -1
            || floor.material.side !== THREE.FrontSide || cover.material.side !== THREE.DoubleSide
            || !this.intact(floor, false) || !this.intact(cover, true)) return false;
        const f = floor.positions, c = cover.positions, eye = camera.position;
        // With the eye inside the upper rectangle, every ray to the lower
        // rectangle crosses it. Leave the boundary and near-plane cases alone.
        if (f.length !== 12 || c.length !== 12 || !(c[1] > f[1])
            || c[0] > f[0] || c[2] > f[2] || c[3] < f[3] || c[8] < f[8]
            || eye.x <= c[0] + 0.01 || eye.x >= c[3] - 0.01 || eye.z <= c[2] + 0.01 || eye.z >= c[8] - 0.01) return false;
        const nearReach = camera.near * Math.sqrt(1 + 1 / camera.projectionMatrix.elements[0] ** 2
            + 1 / camera.projectionMatrix.elements[5] ** 2);
        return Number.isFinite(nearReach) && eye.y - c[1] > nearReach + 0.01;
    },
    draw(renderer, scene, camera) {
        const entries = this.enabled && this._scenes.get(scene);
        if (!entries || scene.overrideMaterial || renderer.clippingPlanes?.length || renderer.xr?.isPresenting) {
            return renderer.render(scene, camera);
        }
        const hidden = this._hidden || (this._hidden = []);
        hidden.length = 0;
        {
            for (const floor of entries) {
                if (floor.kind !== "floor" || !floor.mesh.parent?.visible || !floor.mesh.layers.test(camera.layers)) continue;
                const cover = entries.find(candidate => candidate.kind === "cover" && candidate.mesh.layers.test(camera.layers)
                    && this.covers(floor, candidate, camera));
                if (!cover) continue;
                // A translucent surface drawn between the floors could retain the
                // lower floor's colour when its depth prevents the upper draw.
                // Only unchanged, opaque room pieces may intervene.
                let safe = true;
                Reactor3D.SceneWalk.each(scene, object => {
                    if (!safe || !object.material || object === floor.mesh || object === cover.mesh || !object.layers.test(camera.layers)) return;
                    const mats = Array.isArray(object.material) ? object.material : null;
                    for (let i = 0, n = mats ? mats.length : 1; i < n; i++) {
                        const m = mats ? mats[i] : object.material;
                        if (!m || !m.visible || !m.transparent || object.renderOrder < -2 || object.renderOrder > -1) continue;
                        const known = this._surfaces.get(object);
                        if (!known || object.parent !== floor.mesh.parent || !this.intact(known, true)) { safe = false; break; }
                    }
                });
                if (safe) { hidden.push(floor.mesh); floor.mesh.visible = false; }
            }
        }
        try { return renderer.render(scene, camera); }
        finally { for (let i = 0; i < hidden.length; i++) hidden[i].visible = true; hidden.length = 0; }
    }
};

/** The geometry drawn under the characters. */
Reactor3D.MapScene.prototype.belowGroup = function() {
    if (!this._belowGroup) {
        this._belowGroup = new THREE.Group();
        this._belowGroup.userData.rrBelowGroup = true;
        Reactor3D.StillGroup.holdStatic(this._belowGroup);
        this._scene.add(this._belowGroup);
    }
    return this._belowGroup;
};

/** The light pools, drawn last and added to what is already there. */
Reactor3D.MapScene.prototype.lightGroup = function() {
    if (!this._lightGroup) {
        this._lightGroup = new THREE.Group();
        this._scene.add(this._lightGroup);
    }
    return this._lightGroup;
};

/** Whether this map draws any lights at all. */
Reactor3D.MapScene.prototype.hasLights = function() {
    return !!(this._lightGroup && this._lightGroup.children.length);
};

/** The geometry drawn over them — the star-flagged tiles. */
Reactor3D.MapScene.prototype.aboveGroup = function() {
    if (!this._aboveGroup) {
        this._aboveGroup = new THREE.Group();
        Reactor3D.StillGroup.holdStatic(this._aboveGroup);
        this._scene.add(this._aboveGroup);
    }
    return this._aboveGroup;
};

/** Whether anything at all is drawn over the characters on this map. */
Reactor3D.MapScene.prototype.hasAbove = function() {
    return !!(this._aboveGroup && this._aboveGroup.children.length);
};

/**
 * Show one pass and hide the other.
 *
 * `"below"` is the ground, `"above"` the star-flagged tiles, `"all"` both —
 * which is what a single-pass caller (the editor's viewport) wants.
 */
Reactor3D.MapScene.prototype.setPass = function(which) {
    const all = which === "all";
    // "world" is the model-map arrangement: characters live inside the scene
    // as billboards, so the star-flagged tiles join them under one depth
    // buffer — standing in front of a tall structure occludes its top, and
    // standing behind it is hidden, per pixel. The split passes exist for
    // maps where characters are PIXI sprites sandwiched *between* the two
    // textures; there the star tiles keep their own pass.
    const world = which === "world";
    if (this._belowGroup) this._belowGroup.visible = all || world || which === "below";
    if (this._skyGroup) this._skyGroup.visible = all || world || which === "below";
    if (this._scene && this._scene._rrOpeningsGroup) this._scene._rrOpeningsGroup.visible = all || world || which === "below";
    if (this._aboveGroup) this._aboveGroup.visible = all || world || which === "above";
    // Models and ordinary character billboards belong with the ground:
    // they hang off the scene directly, and left untoggled they re-rendered
    // over the star-flagged tiles in the above pass.
    if (this._modelsGroup) this._modelsGroup.visible = all || world || which === "below";
    if (this._scene && this._scene._rrStillInstGroup) this._scene._rrStillInstGroup.visible = all || world || which === "below";
    if (this._scene && this._scene._rrStillInstCells) {
        const showInst = all || world || which === "below";
        for (const cellGrp of this._scene._rrStillInstCells.values()) cellGrp.visible = showInst;
    }
    if (this._scene && this._scene._rrStaticPropCells) {
        const showSp = all || world || which === "below";
        for (const cellGrp of this._scene._rrStaticPropCells.values()) cellGrp.visible = showSp;
    }
    if (this._piecesGroup) this._piecesGroup.visible = all || world || which === "below";
    // The lights' glowing bodies stand in the world with the models: walls
    // hide them, and they are added into the frame like any other glow.
    if (this._lightBodyGroup) this._lightBodyGroup.visible = all || world || which === "below";
    // Above-characters events stay a composite overlay — MZ's z=5 draws over
    // characters and star tiles alike, which no depth buffer can express —
    // on a map of 2D sprites. With models in the world everything is a
    // thing standing somewhere, and a screen behind a tower belongs behind
    // it: the world pass takes the overlay too, and the overlay pass has
    // nothing left to draw.
    if (this._aboveBillboardsGroup) {
        this._aboveBillboardsGroup.visible = all
            || (this.modelsInWorld ? world : (which === "above" || which === "overlay"));
    }
    // Never with the others: the light pass is composited by addition and the
    // rest by covering, so drawing them together would blend one as the other.
    if (this._lightGroup) this._lightGroup.visible = which === "lights";
    // Neighbouring maps (Reactor3D.Neighbors) hang their whole scene off this one: they take the same pass, or
    // their ground was drawn into the above and overlay passes (over the player) and added into the lights pass.
    const bodies = this._neighborBodies;
    if (bodies && !this._settingPass) {
        this._settingPass = true;
        try {
            for (const side in bodies) {
                const neighbor = bodies[side] && bodies[side].scene;
                if (neighbor && neighbor !== this && typeof neighbor.setPass === "function") neighbor.setPass(which);
            }
        } finally { this._settingPass = false; }
    }
    // And the map over or under this one (Reactor3D.Levels), for the same reason: drawn over a cleared depth, the
    // whole world over a room showed through its ceiling.
    const levels = Reactor3D.Levels;
    if (levels && levels.main === this && levels.bodies && !this._settingPass) {
        this._settingPass = true;
        try {
            for (const side in levels.bodies) {
                const level = levels.bodies[side] && levels.bodies[side].scene;
                if (level && level !== this && typeof level.setPass === "function") level.setPass(which);
            }
        } finally { this._settingPass = false; }
    }
};

Reactor3D.MapScene.prototype.scene = function() {
    return this._scene;
};

/**
 * Pictures shown in the world (a room's walls and floor, a parallax ground, a
 * sky, a poster on a media surface). Every texture of one picture shares one
 * source, so surfaces that sample it the same way share one upload, and its
 * decoded copy is given back once it is on the GPU (ShaderWarmup). A
 * low-memory machine keeps them at `LOW_MEMORY_SIZE` on the longest side.
 * Interface pictures, faces and tilesets are not scene pictures.
 */
Reactor3D.ScenePictures = {
    LOW_MEMORY_SIZE: 2048,
    _sources: new WeakMap(),
    /** A texture of an <img> or canvas, sharing its source with every other texture of that picture. */
    texture(image, picture) {
        const texture = new THREE.CanvasTexture(image);
        const shared = this._sources.get(image);
        if (shared) {
            texture.source = shared;
            // An <img> does not change: another texture of one asks to be set up itself, never for the
            // picture to be sent again (the sky of a map entered re-sent the sky of the map left, the
            // same file, on the frame the border was crossed).
            if (image.tagName === "IMG") Object.defineProperty(texture, "needsUpdate", { configurable: true, set(value) { if (value === true) this.version++; } });
        } else this._sources.set(image, texture.source);
        // Only what the caller names a picture is ever resampled: a tile atlas is cut by exact texel rectangles.
        if (picture && image.tagName === "IMG") texture.userData.rrScenePicture = true;
        return texture;
    },
    /** The longest side a scene picture keeps on this machine; 0 for the file's own size. */
    cap() {
        return typeof Reactor3D.lowMemory === "function" && Reactor3D.lowMemory() ? Math.max(64, Math.floor(this.LOW_MEMORY_SIZE) || 2048) : 0;
    }
};

/**
 * Wrap a loaded Bitmap as a texture.
 *
 * Enlarged texels stay crisp. Minified texels are linearly sampled so narrow
 * fractional-alpha shadows do not disappear into nearest-neighbour speckle;
 * per-tile UV clamps keep that filter inside each atlas rectangle.
 */
Reactor3D.MapScene.prototype.textureFor = function(bitmap, picture) {
    const source = bitmap && (bitmap.image || bitmap.canvas);
    if (!source) return null;
    const texture = Reactor3D.ScenePictures.texture(source, picture);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this._textures.push(texture);
    return texture;
};

/**
 * The running game's tileset, when there is a running game.
 *
 * Guarded with `typeof` rather than a plain truth test: the editor loads this
 * same file to draw its 3D viewport, and there `$gameMap` is not merely null,
 * it was never declared.
 */
Reactor3D.currentFlags = function() {
    return (typeof $gameMap !== "undefined" && $gameMap
        && $gameMap.tilesetFlags && $gameMap.tilesetFlags()) || null;
};

/**
 * The project's tile size, from the data the game has loaded.
 *
 * `Game_Map.tileWidth` reads the same field; this exists because the geometry
 * is built before a scene has a map object, and outside a running game the
 * editor supplies the number itself.
 */
Reactor3D.currentTileSize = function() {
    const size = typeof $dataSystem !== "undefined" && $dataSystem
        ? Number($dataSystem.tileSize) : 0;
    return [64, 48, 32, 24, 16, 8].includes(size) ? size : 48;
};

Reactor3D.currentTilesetId = function() {
    return (typeof $gameMap !== "undefined" && $gameMap
        && $gameMap.tilesetId && $gameMap.tilesetId()) || 0;
};

/**
 * The material for a group of cut-outs that turn to face the camera.
 *
 * Each vertex carries the object's anchor as its position and its own corner as
 * `offset`, and the quad is assembled here rather than in the buffer, so the
 * geometry is still built once per map however the camera moves.
 *
 * The turn is about the world's up axis only. A fully camera-facing quad lies
 * back as you look down at it, which on a map viewed from above tips every tree
 * towards the viewer like a field of falling dominoes; pinning up keeps them
 * standing and only lets them pivot.
 */
/**
 * How far a cut-out leans back to meet the camera, from 0 to 1. Zero: it stays
 * upright and only spins, which is what the event sprites have always done.
 *
 * Leaning was an attempt to keep cut-outs from going edge-on as the camera
 * climbs, and it costs far more than it buys. A leaning cut-out's art tips
 * towards the viewer, so the object hangs off the point it is anchored to and
 * that overhang swings with the azimuth: at a 45 degree camera the top of a
 * six-tile object sits 3.4 tiles from its anchor and travels 4.8 tiles through
 * a quarter turn. That is the drift — an object visibly leaving its own cells
 * as you orbit — and the same overhang is why things looked lifted off the
 * ground. Upright, the displacement is exactly zero at every angle.
 *
 * The edge-on problem is real and is the camera's to solve: pitch is clamped
 * short of the angle where a standing cut-out has nothing left to show, which
 * is why HD-2D games do not let you look straight down either.
 */
/**
 * How far a cut-out leans from world-upright towards facing the camera.
 *
 * 0 is bolt upright and 1 is square-on to the lens. Upright is the honest
 * choice and it is the wrong one for art drawn flat: a pitched camera
 * foreshortens a world-vertical plane — about six tenths at the default
 * camera — so every character came out squat, every sign was drawn shorter
 * than it was painted, and because a world-vertical line converges towards a
 * vanishing point, the two ends of a wide sign leaned by angles some fourteen
 * degrees apart. None of that is representable by a sprite, which is a
 * rectangle.
 *
 * Square-on removes all three at once, because a quad parallel to the image
 * plane projects to a plain scaled rectangle: art keeps the proportions it was
 * painted at, there is no lean, and a sprite can match it exactly. The cost is
 * that a cut-out leans back with the camera rather than standing in the world,
 * which is the usual HD-2D bargain and only starts to read badly as the camera
 * climbs towards straight down.
 *
 * Props and sprites both take this number, so whatever it is set to they agree.
 * A map may ask for something in between with `billboardTilt` in its sidecar,
 * which buys back some of the standing-in-the-world look at the cost of
 * bringing the squash and the lean back with it.
 */
Reactor3D.DEFAULT_BILLBOARD_TILT = 1;

/**
 * The tilt in force, which the shader and `standScaleAt` both read.
 *
 * Set from the map at build time rather than passed around: a cut-out and the
 * sprite standing next to it have to lean by the same amount or they are
 * different shapes, and one number they both read cannot drift apart.
 */
Reactor3D.BILLBOARD_TILT = Reactor3D.DEFAULT_BILLBOARD_TILT;

Reactor3D.billboardTiltFor = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const asked = sidecar && sidecar.billboardTilt;
    if (!Number.isFinite(asked)) return this.DEFAULT_BILLBOARD_TILT;
    return Math.max(0, Math.min(1, asked));
};

/**
 * Write a leaned billboard's depth as if it stood bolt upright at its anchor.
 *
 * The lean is a drawing device: the art tips towards the camera so it is not
 * foreshortened to a sliver. But the GPU depth-tests the leaned geometry,
 * whose upper half physically enters the space of whatever stands on the
 * tiles behind it — a sprite in front of a 3D car lost its head to the car's
 * body. Rays cross a *vertical* plane at the anchor in true near/far order
 * against every other surface, so the vertex shader keeps the leaned clip
 * position for x/y and takes z from the same vertex un-leaned. In front,
 * touching, and behind then settle per pixel with no sorting rules.
 *
 * For meshes posed on the CPU (character billboards) the vertical twin is
 * rebuilt from the model matrix: column 0 is the scaled right axis, column
 * 1's length is the height, column 3 the anchor.
 */
Reactor3D.straightenBillboardDepth = function(material) {
    if (!material || material.__reactorStraightDepth) return material;
    material.__reactorStraightDepth = true;
    // How far up a leaning facade this billboard was lifted (a decoration
    // anchored by `facadeAt`). The twin walks that lift back down the leaned
    // axis and up world-up instead, so the decoration depth-tests as part of
    // the wall it sits on rather than as a plane standing north of it.
    material.userData.rrDepthLift = { value: 0 };
    // A world-space nudge for the twin's anchor alone: a walking character
    // standing ON a facade's footprint has its depth pushed just in front of
    // that wall's plane — the art on their cell draws under them, as it does
    // in 2D — while their drawn position stays exactly where they stand.
    material.userData.rrDepthShiftX = { value: 0 };
    material.userData.rrDepthShiftZ = { value: 0 };
    const earlier = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        shader.uniforms.rrDepthLift = material.userData.rrDepthLift;
        shader.uniforms.rrDepthShiftX = material.userData.rrDepthShiftX;
        shader.uniforms.rrDepthShiftZ = material.userData.rrDepthShiftZ;
        shader.vertexShader = "uniform float rrDepthLift;\n"
            + "uniform float rrDepthShiftX;\nuniform float rrDepthShiftZ;\n"
            + shader.vertexShader.replace(
            "#include <project_vertex>",
            `
            #include <project_vertex>
            {
                vec3 rrRight = modelMatrix[0].xyz;
                vec3 rrLeanUp = modelMatrix[1].xyz;
                float rrHeight = length(rrLeanUp);
                vec3 rrAnchor = modelMatrix[3].xyz
                    - normalize(rrLeanUp) * rrDepthLift
                    + vec3(rrDepthShiftX, 0.0, rrDepthShiftZ);
                vec3 rrVertical = rrAnchor
                    + rrRight * position.x
                    + vec3(0.0, 1.0, 0.0) * (rrHeight * position.y + rrDepthLift);
                vec4 rrClip = projectionMatrix * viewMatrix * vec4(rrVertical, 1.0);
                gl_Position.z = rrClip.z / max(rrClip.w, 1e-6) * gl_Position.w;
            }
            `
        );
    };
    return material;
};

Reactor3D.billboardMaterial = function(texture, edgeHinged) {
    // The ordinary tile material, with only the vertex position replaced.
    //
    // Writing a shader of its own instead looked plausible and came out dark
    // and unfogged: three.js converts a texel from the texture's colour space
    // to the renderer's on the way out, and mixes in fog, tone mapping and the
    // rest through chunks a hand-written shader does not include. Every one of
    // those has to match the flat tiles exactly or a tree is a different colour
    // from the ground it stands on.
    const material = new THREE.MeshBasicMaterial({
        map: texture,
        /*
         * Opaque, with alpha spread across the multisample coverage mask.
         *
         * A tileset paints soft edges — the shadow beside a column, the fringe
         * of a canopy — and cutting them with `alphaTest` alone draws every
         * texel that survives at full strength, so a half-there shadow came out
         * a hard slab. Blending was the obvious answer and it cost whole
         * objects: `transparent` moves a mesh into three.js's sorted pass,
         * which orders *per mesh* by centroid while still writing depth, and a
         * centroid says nothing useful about a mesh spanning the entire map —
         * which is what one merged buffer per sheet is. Whichever sorted
         * nearest wrote depth over everything it covered, so a column vanished
         * when a couple of plates were set down beside it and moved the
         * centroids around.
         *
         * Alpha-to-coverage gets both. The material stays opaque, so it draws
         * in the unsorted pass where depth settles things per fragment rather
         * than per mesh, and the GPU turns each fragment's alpha into a share
         * of the multisample mask — partial transparency with no ordering to
         * get wrong. It needs the viewport to have MSAA, which is why
         * `antialias` is on there.
         *
         * Blended, so a texel is drawn at the alpha it was painted at.
         *
         * Coverage was the previous answer and it only approximates: the mask
         * has one bit per multisample, so alpha quantises to the sample count
         * — a shadow painted at 55% lands on 50%. Blending is exact.
         *
         * Blending on its own is what emptied the map before, because a
         * transparent mesh goes into three.js's sorted pass, which orders per
         * mesh by centroid while still writing depth, and a centroid says
         * nothing about a mesh spanning the whole map. The opaque-colour pass
         * below fixes that at the root: fully opaque texels write colour and
         * depth first, so fractional alpha later has a real scene to blend
         * over. `depthWrite` is off here because a blended fragment must not
         * hide whatever should contribute behind it.
         *
         * `alphaTest` is off here: the dark matte halo these sheets carry must
         * be drawn at the fraction of a percent it was painted at, which is
         * invisible rather than promoted into a black fringe.
         */
        transparent: true,
        depthWrite: false,
        alphaTest: 0,
        side: THREE.DoubleSide,
        // Flat quads: one pass. three renders a double-sided transparent
        // material twice a frame otherwise, toggling needsUpdate each time,
        // which rebuilds its shader parameters every frame.
        forceSinglePass: true,
        // Lying flat under an overhead camera puts a cut-out in the same plane
        // as the ground it stands on, and coplanar surfaces flicker against
        // each other. A depth bias settles it from every angle, where nudging
        // the geometry would only settle it from one.
        polygonOffset: true,
        // One bias for every cut-out. Biasing the starred pass harder was
        // tried, to settle which of two coplanar cut-outs wins, and it reaches
        // further than that: it also pulled starred art in front of things
        // genuinely nearer the camera, so a plate standing in front of a
        // column drew behind it. What two cut-outs at one anchor need is not
        // to be at one anchor.
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
    });
    material.onBeforeCompile = shader => {
        shader.uniforms.tilt = { value: Reactor3D.BILLBOARD_TILT };
        shader.uniforms.footwardScale = { value: edgeHinged ? 0 : 1 };
        shader.vertexShader = "attribute vec2 offset;\nuniform float tilt;\nuniform float footwardScale;\n"
            + shader.vertexShader.replace(
            "#include <begin_vertex>",
            `
            // Build the quad on the camera's own right axis, and on an up axis
            // leaned part way from the world's towards the camera's. Both
            // extremes are wrong: bolt upright goes edge-on as the camera
            // climbs and a forest thins to slivers, while square-on lies flat
            // overhead and the trees stop standing up.
            vec3 billboardRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            vec3 cameraUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
            vec3 billboardUp = normalize(mix(vec3(0.0, 1.0, 0.0), cameraUp, tilt));

            // The base sits at the near edge of the cell, not its middle.
            //
            // A column standing on a cell fills it front to back: its base is
            // a circle, and what the eye reads as "where it stands" is the
            // near edge of that circle, not its centre. A flat cut-out has no
            // depth to spread across, so a quad planted on the cell's centre
            // reads half a square too far back — while planting it on the
            // cell's southern edge, which is where 2D draws a standing foot,
            // only looks right until the camera comes round and that edge is
            // no longer the near one.
            //
            // Half a cell towards the camera is both: the pivot stays the
            // cell's centre, so the object turns about its own axis, and the
            // visible base stays on the near edge from every angle.
            vec3 toCamera = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
            vec3 nearward = vec3(toCamera.x, 0.0, toCamera.z);
            float reach = length(nearward);
            vec3 footward = reach > 0.0001
                ? nearward * (0.5 * footwardScale / reach)
                : vec3(0.0);

            vec3 transformed = position
                + footward
                + billboardRight * offset.x
                + billboardUp * offset.y;

            // The same vertex bolt upright: depth comes from this twin (see
            // straightenBillboardDepth) so a leaning cut-out orders against
            // real meshes by where it stands, not where its head tips.
            vec3 rrVerticalPos = position
                + footward
                + billboardRight * offset.x
                + vec3(0.0, 1.0, 0.0) * offset.y;
            `
        );
        shader.vertexShader = shader.vertexShader.replace(
            "#include <project_vertex>",
            `
            #include <project_vertex>
            {
                vec4 rrClip = projectionMatrix * modelViewMatrix * vec4(rrVerticalPos, 1.0);
                gl_Position.z = rrClip.z / max(rrClip.w, 1e-6) * gl_Position.w;
            }
            `
        );
    };
    // Tagged so the ambient level can dim cut-outs, which are not shaded by
    // their normals — see `syncLights`.
    material.__reactorBillboard = true;
    material.__reactorEdgeHinged = !!edgeHinged;
    // Without this every billboard material compiles its own program, since
    // three.js keys the cache on the material's own properties and cannot see
    // the injected code.
    material.customProgramCacheKey = () => edgeHinged
        ? "reactor3d-billboard-edge-hinged" : "reactor3d-billboard";
    return material;
};

/**
 * Build the meshes for a map.
 *
 * `options.flags` and `options.tilesetId` let a caller outside the running game
 * — the editor viewport — supply the tileset it is showing.
 */
/**
 * Tiles whose every pixel is transparent, left out of the draw.
 *
 * A map layer painted with a blank tile (an A5 cell of nothing, a spacer on
 * an upper layer) still becomes two quads: the opaque core, which lights each
 * fragment and then discards it, and the blend pass, which lights it and adds
 * nothing. On the Demo's start map that was 2,107 quads drawn twice over the
 * whole floor, a third of the frame on an integrated GPU. A triangle whose
 * clamped sample rectangle (every texel filtering can reach) holds no pixel
 * above alpha 0 draws nothing, so it leaves the index; its vertices
 * stay, so terrain and animation, which rewrite vertices, are untouched.
 *
 * Only sheets that are loaded images (they never change) and only in the
 * game: the editor picks cells by raycasting these meshes, blank or not.
 */
Reactor3D.InvisibleTiles = {
    enabled: true,
    // False draws a layer left with no triangles as before (two draws of nothing a frame); read when a map is built.
    hideEmpty: true,
    _tables: new WeakMap(),
    /** A summed-area table of the sheet's non-transparent pixels, or null. */
    table(bitmap) {
        const image = bitmap && bitmap._image;
        if (!image || bitmap._canvas || bitmap._animatedImage || image.tagName !== "IMG" || !image.complete) return null;
        const width = image.naturalWidth, height = image.naturalHeight;
        if (!width || !height || typeof document === "undefined") return null;
        const known = this._tables.get(image);
        if (known && known.src === image.src && known.width === width && known.height === height) return known;
        let table = null;
        try {
            const canvas = document.createElement("canvas");
            canvas.width = width; canvas.height = height;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, width, height).data;
            canvas.width = canvas.height = 1;
            const sums = new Int32Array((width + 1) * (height + 1));
            for (let y = 0; y < height; y++) {
                let row = 0;
                for (let x = 0; x < width; x++) {
                    if (pixels[(y * width + x) * 4 + 3] !== 0) row++;
                    sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
                }
            }
            table = { src: image.src, width, height, sums };
        } catch (_) { /* A tainted or unreadable sheet draws everything. */ }
        if (table) this._tables.set(image, table);
        return table;
    },
    /** Pixels above alpha 0 in texels [x0, x1) x [y0, y1). */
    count(table, x0, y0, x1, y1) {
        const w = table.width + 1, s = table.sums;
        return s[y1 * w + x1] - s[y0 * w + x1] - s[y1 * w + x0] + s[y0 * w + x0];
    },
    /** The index without the triangles that sample only transparent pixels. */
    cull(indices, bounds, bitmap) {
        if (!this.enabled || !bounds || !indices || !indices.length) return indices;
        if (typeof window !== "undefined" && window.reactor && window.reactor.projectController) return indices;
        const table = this.table(bitmap);
        if (!table) return indices;
        const { width, height } = table;
        const kept = new (indices.constructor)(indices.length);
        let n = 0;
        for (let t = 0; t + 2 < indices.length; t += 3) {
            let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
            for (let k = 0; k < 3; k++) {
                const b = indices[t + k] * 4;
                u0 = Math.min(u0, bounds[b]); v0 = Math.min(v0, bounds[b + 1]);
                u1 = Math.max(u1, bounds[b + 2]); v1 = Math.max(v1, bounds[b + 3]);
            }
            let visible = true;
            if (Number.isFinite(u0) && Number.isFinite(v0) && Number.isFinite(u1) && Number.isFinite(v1)) {
                // Every texel a clamped sample can reach: a bilinear tap at c
                // reads texels floor(c - 0.5) and, unless c sits on a texel
                // centre, the next one (nearest reads floor(c), inside both).
                // The sheet is uploaded flipped: v runs up from the bottom row.
                const x0 = Math.max(0, Math.floor(u0 * width - 0.5)), x1 = Math.min(width, Math.ceil(u1 * width - 0.5) + 1);
                const y0 = Math.max(0, Math.floor((1 - v1) * height - 0.5)), y1 = Math.min(height, Math.ceil((1 - v0) * height - 0.5) + 1);
                visible = x1 <= x0 || y1 <= y0 || this.count(table, x0, y0, x1, y1) > 0;
            }
            if (visible) { kept[n++] = indices[t]; kept[n++] = indices[t + 1]; kept[n++] = indices[t + 2]; }
        }
        return n === indices.length ? indices : kept.slice(0, n);
    }
};

/** Fog distances are in world tiles. Exponential fog uses Three's squared falloff. */
Reactor3D.normalizeMapFog = function(value) {
    const fog = value && typeof value === "object" ? value : {};
    const bounded = (value, fallback, min, max) => {
        const number = value == null || value === "" ? NaN : Number(value);
        return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    const near = bounded(fog.near, 8, 0, 4095);
    return {
        mode: fog.mode === "linear" || fog.mode === "exponential" ? fog.mode : "none",
        color: typeof fog.color === "string" && /^#[0-9a-f]{6}$/i.test(fog.color) ? fog.color.toLowerCase() : "#8795a8",
        near,
        far: bounded(fog.far, Math.max(40, near + 1), near + 0.1, 4096),
        density: bounded(fog.density, 0.04, 0, 2)
    };
};

/** Keep a zero-density THREE.FogExp2 on clear maps so crossing between foggy and clear maps shares fogKind = 2 (zero shader recompiles). */
Reactor3D.ZERO_FOG_EXP2 = true;
Reactor3D._hasRealFogExp2 = null;
Reactor3D._canUseZeroFogExp2 = function() {
    if (!this.ZERO_FOG_EXP2 || typeof THREE === "undefined" || typeof THREE.FogExp2 !== "function") return false;
    if (this._hasRealFogExp2 === null || this._hasRealFogExp2Ctor !== THREE.FogExp2) {
        this._hasRealFogExp2Ctor = THREE.FogExp2;
        try { this._hasRealFogExp2 = !!(new THREE.FogExp2(0x000000, 0).isFogExp2); }
        catch (error) { this._hasRealFogExp2 = false; }
    }
    return this._hasRealFogExp2;
};
Reactor3D.MapScene.prototype.setMapFog = function(value) {
    const fog = Reactor3D.normalizeMapFog(value);
    const useZeroExp2 = Reactor3D._canUseZeroFogExp2();
    const prev = this._mapFogState;
    if (prev && prev.mode === fog.mode && prev.color === fog.color && prev.near === fog.near
        && prev.far === fog.far && prev.density === fog.density) {
        const cur = this._scene.fog;
        if (fog.mode === "none" ? (useZeroExp2 ? !!(cur && cur.isFogExp2 && cur.density === 0) : cur === null) : cur != null) return;
    }
    this._mapFogState = fog;
    this._mapFog = value;
    const current = this._scene.fog;
    if (fog.mode === "linear") {
        if (current && current instanceof THREE.Fog) {
            if (current.color && typeof current.color.set === "function") current.color.set(fog.color);
            else current.color = fog.color;
            current.near = fog.near;
            current.far = fog.far;
        } else {
            this._scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
        }
    } else if (fog.mode === "exponential") {
        if (current && current instanceof THREE.FogExp2) {
            if (current.color && typeof current.color.set === "function") current.color.set(fog.color);
            else current.color = fog.color;
            current.density = fog.density;
        } else {
            this._scene.fog = new THREE.FogExp2(fog.color, fog.density);
        }
    } else if (useZeroExp2) {
        if (current && current instanceof THREE.FogExp2) {
            current.density = 0;
        } else {
            this._scene.fog = new THREE.FogExp2(0x000000, 0);
        }
    } else {
        this._scene.fog = null;
    }
};

Reactor3D.MapScene.prototype.build = function(mapData, bitmaps, options) {
    this.clear();
    if (!mapData) return;
    this.setMapFog(mapData.reactor3d?.lighting?.fog);

    const settings = options || {};
    const flags = settings.flags || Reactor3D.currentFlags();
    // A cell is the project's tile size. MZ records the choice in System.json
    // and the runtime honours it everywhere else; a sheet laid out at 32 and
    // sampled at 48 draws the wrong art in every cell.
    const tileSize = settings.tileSize || Reactor3D.currentTileSize();
    const tilesetId = settings.tilesetId != null
        ? settings.tilesetId
        : Reactor3D.currentTilesetId();
    // Before any material is made: the shader bakes the tilt in as a uniform
    // when it compiles, and the sprites read the same number each frame.
    Reactor3D.BILLBOARD_TILT = Reactor3D.billboardTiltFor(mapData);

    // Events that place a classified tile become part of the world here, so
    // everything below sees one map with no idea which cells came from where.
    // Guarded: a project with unusual event data must lose its door props, not
    // its whole map.
    try {
        mapData = Reactor3D.mapWithEventTiles(mapData, tilesetId);
    } catch (error) {
        console.warn("Reactor3D: event props skipped —", error);
        Reactor3D._eventProps = null;
    }

    // The floor and the parallax grounds are one quad each; on a shaped map
    // they are cut into a grid and bent through the terrain like the tiles.
    // A map with a terrain grid at all counts, flat or not: the editor's
    // brush then moves the vertices it already has instead of rebuilding.
    this._terrainMap = Reactor3D.terrainOf(mapData) ? mapData : null;
    // The map when ground types are painted on it: the floor then wears them (groundLayers, reactor_3d_world.js).
    this._groundMap = Reactor3D.hasGround && Reactor3D.hasGround(mapData) ? mapData : null;
    this._ground = null;
    // The 2D tiles as 3D ground and walls (Geometry.build), with what each cell's surface ended up at. A
    // neighboring map's world (`deferTiles`, Reactor3D.Neighbors) does this on frames of its own after the rest
    // of its scene: in the frame that made the scene it was two thirds of a 24 ms frame mid-ride (2026-11-07).
    const buildTiles = () => {
        const built = Reactor3D.Geometry.build(mapData, {
            tileSize,
            elevationAt: (x, y) => Reactor3D.elevationAt(mapData, x, y),
            // Authored classification where it exists, flags as the guess where it
            // does not.
            isUpright: Reactor3D.uprightPredicate(tilesetId, flags),
            // An authored upright is never second-guessed by the facade cap.
            isAuthored: tileId => Reactor3D.isClassified(tilesetId, tileId),
            isScenery: Reactor3D.sceneryPredicate(tilesetId),
            isFoliage: Reactor3D.foliagePredicate(tilesetId),
            isPanel: Reactor3D.panelPredicate(tilesetId),
            // The same flag the 2D tilemap's upper layer uses, so a character walks
            // behind the same things in both views.
            isAbove: Reactor3D.abovePredicate(flags),
            standInFor: tileId => Reactor3D.standInFor(tilesetId, tileId),
            topFaceFor: tileId => Reactor3D.topFaceFor(tilesetId, tileId),
            sceneryHeightFor: tileId => Reactor3D.sceneryHeightFor(tilesetId, tileId),
            wallHeightAt: (x, y) => Reactor3D.wallHeightAt(mapData, x, y),
            roofStyleFor: tileId => Reactor3D.roofStyleFor(tilesetId, tileId),
            declaredAt: tileId => Reactor3D.objectAt(tilesetId, tileId),
            // Painted on the map rather than derived from the tileset: which cells
            // the author says are one building.
            paintedAt: (x, y, layer) => Reactor3D.objectIdAt(mapData, x, y, layer),
            isPaintedGround: (x, y, layer) => Reactor3D.objectGroundAt(mapData, x, y, layer),
            sheetSize: setNumber => {
                const bitmap = bitmaps && bitmaps[setNumber];
                // The sheet's real size, so a non-standard sheet still maps its
                // pixels correctly rather than being stretched to an assumed 768.
                return {
                    width: (bitmap && bitmap.width) || 768,
                    height: (bitmap && bitmap.height) || 768
                };
            }
        });
        if (this._terrainMap) {
            for (const group of built.groups) {
                if (group.positions) group.baseY = Reactor3D.terrainBaseY(group.positions);
            }
        }
        Reactor3D.displaceByTerrain(built, mapData);

        // What each cell's surface ended up at, so a sprite standing on a shop's
        // roof is drawn on the roof rather than on the street below it.
        Reactor3D._surface = built.surface
            ? { heights: built.surface, width: built.width, height: built.height }
            : null;
        Reactor3D._facade = built.facade
            ? Object.assign({ width: built.width, height: built.height }, built.facade)
            : null;
        // Kept on the scene as well as globally: the editor builds a scene without
        // running a game, and rebuilds it on every edit.
        this._facade = Reactor3D._facade;
        return built;
    };
    const tilesNow = !settings.deferTiles;
    const built = tilesNow ? buildTiles() : null;
    if (!tilesNow) { Reactor3D._surface = null; Reactor3D._facade = null; this._facade = null; }

    // A parallax map's art is the parallax, not its tiles. Laid down first so
    // everything the tiles do contribute draws over it. The loader is handed in
    // by the editor, which has no ImageManager to fall back on.
    const loadParallax = settings.loadParallax
        || (name => Reactor3D.defaultParallaxLoader(name));
    this.addParallaxGrounds(Reactor3D.parallaxGroundLayers(mapData), loadParallax, tileSize);
    // The cliff image is the room's own choice of a material that may not exist: the game asks the disk first.
    this._cliffLoad = settings.loadMaterial || (name => (Reactor3D.materialFileExists(name) ? Reactor3D.defaultMaterialLoader(name) : null));
    // A material's normal and roughness maps and settings (materialDetail): the game asks the disk which
    // exist; a host with its own loader (the editor) answers for the maps and hands the settings over.
    this._materialProbe = settings.loadMaterial ? null : (name => Reactor3D.materialFileExists(name));
    this._materialSettingsLoad = typeof settings.loadMaterialSettings === "function" ? settings.loadMaterialSettings : null;
    this._staged = !!settings.staged;
    this._deferGroundChunks = !!settings.deferTiles;
    this._deferredRoom = null;
    this.addRoom(Reactor3D.roomFor(mapData), loadParallax, tileSize, mapData.width, mapData.height);
    this._deferGroundChunks = false;
    this.addSky(Reactor3D.skyFor(mapData), loadParallax, tileSize);
    // The 3D tileset: blocks on cells, on top of the ground just laid. Far rocks mesh in the
    // background unless the view draws only on a change (the editor).
    this._rockWorkers = settings.rockWorkers !== false;
    this._rockStreamAll = !!settings.rockStreamAll;
    this._rockFocus = settings.rockFocus || null;
    this._onRockChunkReady = typeof settings.onRockChunkReady === "function" ? settings.onRockChunkReady : null;
    if (settings.rockChunkCache) this._rockChunkCache = settings.rockChunkCache;
    // (`staged`: the world of a neighboring map is laid over several frames; its pieces and its water,
    // with the land and the plants that follow the water, are asked for one after the other: Reactor3D.Neighbors.)
    if (!settings.staged) {
        this.addPieces(mapData, settings.loadMaterial || (name => Reactor3D.defaultMaterialLoader(name)));
        this.addWater(mapData, settings.loadMaterial || (name => Reactor3D.defaultMaterialLoader(name)));
    }

    const layTiles = built => {
        for (const group of built.groups) {
            const texture = this.textureFor(bitmaps && bitmaps[group.setNumber]);
            if (!texture) continue;

            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute("position", new THREE.BufferAttribute(group.positions, 3));
            geometry.setAttribute("uv", new THREE.BufferAttribute(group.uvs, 2));
            // Where each vertex sits before the terrain lifts it, so a brush
            // stroke can lift it again in place (`updateTerrain`).
            if (group.baseY) geometry.userData.terrainBaseY = group.baseY;
            // What each quad may sample. See `clampToTile`: this is what keeps a
            // tile inside its own square of the sheet at any zoom.
            if (group.bounds) {
                geometry.setAttribute("uvBounds", new THREE.BufferAttribute(group.bounds, 4));
            }
            if (group.offsets) {
                geometry.setAttribute("offset", new THREE.BufferAttribute(group.offsets, 2));
            }
            geometry.setIndex(new THREE.BufferAttribute(
                group.anim ? group.indices : Reactor3D.InvisibleTiles.cull(group.indices, group.bounds, bitmaps && bitmaps[group.setNumber]), 1));
            geometry.computeVertexNormals();
            /*
             * A cut-out is not where its vertices say it is.
             *
             * Its quad is built in the vertex shader — every vertex of one object
             * sits at the same anchor, and the `offset` attribute carries the
             * corners out from it. Three.js computes the bounding sphere from the
             * positions, so it measures the anchors and nothing else: for a whole
             * building grouped onto one anchor that is very nearly a point, and
             * the structure vanished the moment the point left the frustum while
             * its art was still filling the screen.
             *
             * So the sphere is grown by the furthest any corner is pushed, plus
             * the half tile the shader steps everything towards the camera.
             * Culling still works — it is simply told the truth about the size.
             */
            if (group.offsets) {
                geometry.computeBoundingSphere();
                if (geometry.boundingSphere) {
                    let reach = 0;
                    for (let i = 0; i < group.offsets.length; i += 2) {
                        const corner = Math.hypot(group.offsets[i], group.offsets[i + 1]);
                        if (corner > reach) reach = corner;
                    }
                    geometry.boundingSphere.radius += reach + 0.5;
                }
            }
            if (group.anim) {
                geometry.userData.__rrAnimatedUv = true;
                // Keep the frame-0 UVs; every later frame is computed from them
                // rather than accumulated, so rounding cannot drift over an hour.
                this._animated.push({
                    geometry,
                    base: Float32Array.from(group.uvs),
                    // The fragment shader clamps each tile to these bounds. They
                    // must move with animated UVs or later A1 frames collapse onto
                    // frame 0's edge pixels and look like block-colour chunks.
                    baseBounds: group.bounds ? Float32Array.from(group.bounds) : null,
                    stride: group.anim
                });
            }

            // Unlit to begin with, so colours match the 2D view exactly and any
            // difference on screen is geometry rather than shading. Lighting is a
            // later pass. Every surface keeps its painted alpha in colour; a
            // separate opaque-core pass below supplies both colour and depth.
            const material = group.billboard
                ? Reactor3D.billboardMaterial(texture, group.edgeHinged)
                // Unlit, with the ambient level applied as a plain multiplier on
                // the material's colour.
                //
                // Lambert under an AmbientLight was the obvious choice and it came
                // out visibly darker than the same map in 2D: three's shading
                // divides diffuse by pi, so "ambient 1" is nowhere near "unlit",
                // and the exact factor moves between three releases. Nothing here
                // needs a light model — the lights are additive quads drawn in
                // their own pass — so the scene is shaded the one way that is
                // guaranteed to match the 2D tilemap pixel for pixel: not at all.
                : new THREE.MeshBasicMaterial({
                    map: texture,
                    transparent: true,
                    depthWrite: false,
                    alphaTest: 0,
                    // Upright panels are seen from either side as the camera turns,
                    // and double-siding also means ground winding cannot silently
                    // hide a whole sheet.
                    side: THREE.DoubleSide,
                    // Flat quads: one pass. three renders a double-sided transparent
                    // material twice a frame otherwise, toggling needsUpdate each time,
                    // which rebuilds its shader parameters every frame.
                    forceSinglePass: true
                });
            // Every material now takes the ambient level, not just the cut-outs.
            material.opacity = group.underlay ? 0.6 : 1;
            material.__reactorShaded = true;
            // Two keys, because the billboard material injects a vertex shader the
            // flat one does not and they must not share a compiled program.
            Reactor3D.clampToTile(material,
                group.billboard ? "reactor3d-billboard-clamped" : "reactor3d-tile-clamped");
            Reactor3D.litMaterial(material);

            const target = group.above ? this.aboveGroup() : this.belowGroup();

            /*
             * Opaque texels supply colour and depth before fractional alpha blends.
             *
             * The old colorless alpha>=0.5 prepass wrote a foreground depth without
             * its colour. It then rejected the background that a 50% shadow needed
             * to blend over, leaving a hard cut or a blend against clear. Only
             * genuinely opaque source pixels belong in this pass, and they must
             * write their colour at the same time as their depth.
             */
            const opaqueCore = group.billboard
                ? Reactor3D.billboardMaterial(texture, group.edgeHinged)
                : new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
            opaqueCore.transparent = false;
            opaqueCore.opacity = group.underlay ? 0.6 : 1;
            opaqueCore.depthWrite = true;
            // Three discards only values below the threshold, so 1.0 admits exact
            // alpha-255 texels and keeps alpha 254 plus filtered edge samples out of
            // depth. Those fractional pixels belong exclusively to the blend pass.
            opaqueCore.alphaTest = 1.0;
            opaqueCore.colorWrite = true;
            opaqueCore.__reactorShaded = true;
            // Stacked flat ground layers (e.g. roads/decor on layer 1+ over layer 0) sit
            // only LAYER_LIFT (0.001) apart. Matching hardware polygonOffset on both passes
            // keeps upper layers cleanly ahead of lower layers at every zoom & pitch angle.
            if (!group.billboard && (group.layer || 0) > 0) {
                const layerBias = Math.max(1, Math.round(group.layer));
                material.polygonOffset = opaqueCore.polygonOffset = true;
                material.polygonOffsetFactor = opaqueCore.polygonOffsetFactor = -layerBias;
                material.polygonOffsetUnits = opaqueCore.polygonOffsetUnits = -layerBias * 2;
            }
            Reactor3D.clampToTile(opaqueCore,
                group.billboard ? "reactor3d-billboard-clamped" : "reactor3d-tile-clamped");
            Reactor3D.litMaterial(opaqueCore);
            const coreMesh = new THREE.Mesh(geometry, opaqueCore);
            coreMesh.renderOrder = -20 + (group.layer || 0);
            // A layer whose every tile is see-through (InvisibleTiles took all its triangles) draws nothing, and
            // three still walked through a draw for each of its two meshes every frame: they stay in the scene, hidden.
            const nothing = Reactor3D.InvisibleTiles.hideEmpty && !group.anim && geometry.index.count === 0 && group.indices.length > 0;
            if (nothing) { coreMesh.visible = false; coreMesh.userData.rrEmptyTiles = true; }
            target.add(coreMesh);
            this._meshes.push(coreMesh);
            this._materials.push(opaqueCore);

            Reactor3D.TransparentPixels.install(material);
            const mesh = new THREE.Mesh(geometry, material);
            // Two passes: the ground, and the part the 2D tilemap would have drawn
            // over the characters. They are separate groups so the renderer can
            // draw one, let PIXI put the characters down, and then draw the other.
            // The editor shows both groups in one render. Their billboard materials
            // are transparent, so without an explicit order three.js sorts whole
            // sheet meshes by centroid and can put an ordinary crater over the
            // starred structure that surrounds it. Match the 2D tilemap there too:
            // every upper-pass colour mesh draws after every lower-pass one.
            mesh.renderOrder = (group.above ? 10 : 0) + (group.layer || 0);
            if (nothing) { mesh.visible = false; mesh.userData.rrEmptyTiles = true; }
            target.add(mesh);
            this._meshes.push(mesh);
            this._materials.push(material);
        }
    };
    if (built) layTiles(built);
    // Deferred: build, then lay tile groups in 3 ms slices.
    else this._deferredTiles = () => {
        const later = buildTiles();
        this._deferredTiles = () => { const g = later && later.groups, t0 = performance.now(); while (g && g.length > 1) { layTiles({ groups: [g.shift()] }); if (performance.now() - t0 >= 3) return; } this._deferredTiles = null; layTiles(later); this.freezeStaticMeshes(); };
    };
    this.freezeStaticMeshes();
};

/**
 * The world never moves once built: tiles, structures, and parallax grounds
 * stay where the map put them. three recomposes every object's matrix every
 * frame unless told the object is still; telling it saves that work for all
 * of them, per frame, for the life of the map. Anything that does move
 * (characters, billboards, lights) lives in other groups.
 */
Reactor3D.MapScene.prototype.freezeStaticMeshes = function() {
    for (const mesh of this._meshes) {
        if (!mesh || mesh.matrixAutoUpdate === false) continue;
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
    }
};

/**
 * Bring the scene's lights in line with what has been declared.
 *
 * Called every frame, so it edits in place: a light that is still there keeps
 * its object and only moves. Rebuilding the list each frame would drop and
 * recreate every shadow-casting object in three.js's internal state, which is
 * expensive and shows as a flicker.
 *
 * A cut-out is lit differently from the ground on purpose. Its normals mean
 * nothing — the shader rewrites the vertices to face the camera — so shading it
 * by them gives a tree lit from whichever way the sheet happened to be wound.
 * They take the ambient level as a flat multiplier instead, which is what makes
 * a wood go dark in a dark place without pretending to catch a lantern on one
 * side.
 */
/**
 * The soft disc every light is stamped with.
 *
 * Built once, in code, so a project ships no extra art: white fading to
 * nothing, which each light tints for itself. The falloff is squared rather
 * than linear because a linear ramp reads as a flat plate with a hard rim
 * instead of a pool of light.
 */
Reactor3D.roundLightTexture = function() {
    if (this._roundLight) return this._roundLight;
    this._roundLight = new THREE.CanvasTexture(this.roundLightCanvas());
    // Rows as drawn, not flipped: the cone below depends on which end of its
    // picture is the source, and both are built the same way so they cannot
    // drift apart.
    this._roundLight.flipY = false;
    return this._roundLight;
};

/** The falloff picture itself, shared with the flat renderer's sprites. */
Reactor3D.roundLightCanvas = function() {
    if (this._roundLightCanvas) return this._roundLightCanvas;
    // Generous, because one of these is stretched across hundreds of screen
    // pixels: at 128 the gradient banded and the rim came out as a visible
    // step rather than a fade.
    const size = 512, half = size / 2;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = (x + 0.5 - half) / half, dy = (y + 0.5 - half) / half;
            const distance = Math.sqrt(dx * dx + dy * dy);
            const fade = distance >= 1 ? 0 : (1 - distance) * (1 - distance);
            const at = (y * size + x) * 4;
            image.data[at] = image.data[at + 1] = image.data[at + 2] = 255;
            image.data[at + 3] = Math.round(fade * 255);
        }
    }
    context.putImageData(image, 0, 0);
    this._roundLightCanvas = canvas;
    return canvas;
};

/** A flat sprite is rectangular, so its texture must supply the cone shape. */
Reactor3D.flatConeLightCanvas = function() {
    if (this._flatConeLightCanvas) return this._flatConeLightCanvas;
    const size = 128, canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d"), image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const along = 1 - (y + 0.5) / size;
        const across = Math.abs((x + 0.5) / size - 0.5) * 2 / Math.max(along, 1 / size);
        const rim = across >= 1 ? 0 : Math.pow(0.5 * (1 + Math.cos(across * Math.PI)), 2);
        const at = (y * size + x) * 4;
        image.data[at] = image.data[at + 1] = image.data[at + 2] = 255;
        image.data[at + 3] = Math.round(rim * Math.pow(1 - along, 2) * 255);
    }
    context.putImageData(image, 0, 0);
    return this._flatConeLightCanvas = canvas;
};

/** Keep flat haze translucent, using the volume renderer's body strengths. */
Reactor3D.flatLightOpacity = function(light) {
    const factor = light.type === this.LIGHT_BEAM ? 1.2 : light.type === this.LIGHT_SPOT ? 0.5 : 0.6;
    return Math.max(0, Math.min(0.85, this.VOLUME_GLOW * factor * (light.intensity ?? 1)));
};

/**
 * The same, for a cone.
 *
 * Drawn for one fixed spread and stretched to whatever a light actually asks
 * for: the quad is sized independently across and along, so the angle is a
 * property of the quad rather than of the picture. The source is the middle of
 * the bottom edge, which is where the thing holding the torch stands.
 */
Reactor3D.coneLightTexture = function() {
    if (this._coneLight) return this._coneLight;
    this._coneLight = new THREE.CanvasTexture(this.coneLightCanvas());
    // Without this the picture arrives upside down and a torch shines out of
    // the wall it is pointing at instead of out of the hand holding it.
    this._coneLight.flipY = false;
    return this._coneLight;
};

/** The cone's falloff picture, shared with the flat renderer's sprites. */
Reactor3D.coneLightCanvas = function() {
    if (this._coneLightCanvas) return this._coneLightCanvas;
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            // The quad this is painted on is already the cone: a trapezoid
            // that starts narrow at the torch and opens to the beam's width at
            // its far end. So the picture must NOT draw a wedge of its own.
            // It did, and the two wedges multiplied into a pinched triangle
            // that was transparent at the very place the light comes from —
            // the shape was being applied twice and the brightness backwards.
            //
            // All this owes the quad is falloff: soft at the rim, fading out
            // at range.
            const v = (y + 0.5) / size;
            // v runs tip -> source, because the quad's near corners are given
            // v = 1. Distance from the torch is therefore the other way round.
            const fromSource = 1 - v;
            const across = Math.abs((x + 0.5) / size - 0.5) * 2;
            // Raised cosines rather than polynomials. `1 - across^2` still
            // meets the rim at a slope, and against a dark map that slope
            // reads as an edge — the beam looked like a cut-out triangle
            // rather than light. A raised cosine arrives at nothing with no
            // slope at all, at the rim and at the far end both, which is the
            // soft-shouldered falloff the 2D plugin gets by stacking blurred
            // circles.
            //
            // Squared, so the shoulder is wider still and the lit core narrower
            // than the wedge that carries it. A beam whose brightness runs all
            // the way out to the geometry has a visible straight edge however
            // smoothly it fades there, because the edge is where it stops
            // existing rather than where it stops being bright.
            const rim = 0.5 * (1 + Math.cos(Math.min(across, 1) * Math.PI));
            const beam = rim * rim;
            const reach = 0.5 * (1 + Math.cos(Math.min(fromSource, 1) * Math.PI));
            const at = (y * size + x) * 4;
            image.data[at] = image.data[at + 1] = image.data[at + 2] = 255;
            image.data[at + 3] = Math.round(beam * reach * 255);
        }
    }
    context.putImageData(image, 0, 0);
    this._coneLightCanvas = canvas;
    return canvas;
};

/**
 * A beam's falloff picture: a bar of constant width with a bright core and
 * soft shoulders, fading only gently along its length. Painted on a quad
 * `2 * width` across and `radius` along, source at the middle of the bottom
 * edge like the cone's.
 */
Reactor3D.beamLightCanvas = function() {
    if (this._beamLightCanvas) return this._beamLightCanvas;
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const fromSource = 1 - (y + 0.5) / size;
            const across = Math.abs((x + 0.5) / size - 0.5) * 2;
            const rim = 0.5 * (1 + Math.cos(Math.min(across, 1) * Math.PI));
            const core = Math.min(1, rim * rim + (across < 0.35 ? 0.35 : 0));
            const reach = Math.sqrt(Math.max(0, 1 - fromSource));
            const at = (y * size + x) * 4;
            image.data[at] = image.data[at + 1] = image.data[at + 2] = 255;
            image.data[at + 3] = Math.round(Math.min(1, core) * reach * 255);
        }
    }
    context.putImageData(image, 0, 0);
    this._beamLightCanvas = canvas;
    return canvas;
};

/**
 * One mesh holding every light of one shape.
 *
 * Buffers are allocated once at their largest and only the used part is drawn.
 * Additive, because light adds; depth-tested so a wall hides
 * the pool behind it, but not depth-*written*, so two overlapping pools do not
 * punch holes in each other.
 */
Reactor3D.MapScene.prototype.lightPool = function(kind) {
    if (!this._pools) this._pools = {};
    if (this._pools[kind]) return this._pools[kind];

    const quads = Reactor3D.MAX_LIGHTS;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position",
        new THREE.BufferAttribute(new Float32Array(quads * 4 * 3), 3));
    geometry.setAttribute("uv",
        new THREE.BufferAttribute(new Float32Array(quads * 4 * 2), 2));
    geometry.setAttribute("color",
        new THREE.BufferAttribute(new Float32Array(quads * 4 * 3), 3));
    const indices = new Uint16Array(quads * 6);
    for (let i = 0; i < quads; i++) {
        const base = i * 4;
        indices.set([base, base + 1, base + 2, base, base + 2, base + 3], i * 6);
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    const material = new THREE.MeshBasicMaterial({
        map: kind === "cone" ? Reactor3D.coneLightTexture() : Reactor3D.roundLightTexture(),
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        // Nothing occludes a light. Depth-testing them looked physical and was
        // wrong for a view where the ground is 3D and the people on it are
        // flat: a doorway standing between the lamp and its own pool of light
        // sliced a bite out of it. Light is the last thing drawn and it goes
        // over everything, which is also what makes it fall *on* the sprites
        // rather than behind them. It removes the coplanar flicker the pool
        // used to need a polygon offset to avoid, too.
        depthTest: false,
        side: THREE.DoubleSide,
        // NOT forceSinglePass, unlike the other flat quads: additive light
        // drawn back face then front adds itself twice, and every authored
        // intensity was tuned against that. One pass halves every light.
        forceSinglePass: false
    });
    material.onBeforeCompile = Reactor3D.applyAdditiveFog;

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    // A pass of their own, drawn last and composited *additively*.
    //
    // Sharing the pass that carries star-flagged tiles would not do: that one
    // is drawn over the scene with ordinary blending, because a tree has to
    // cover what is behind it. Light does not cover anything — it adds. Put in
    // with the trees, a lantern arrived as a pale disc painted over the ground
    // rather than as light falling on it, which reads as dim and oddly solid
    // at the same time.
    this.lightGroup().add(mesh);
    this._materials.push(material);
    this._pools[kind] = { mesh, geometry, count: 0, entries: [] };
    return this._pools[kind];
};

/**
 * Lay this frame's lights on the ground.
 *
 * The ambient light is the only real one: it is the darkness everything is seen
 * against, and being one light it costs the shader nothing. Everything else is
 * geometry.
 */
Reactor3D.MapScene.prototype.syncLights = function(focus) {
    if (!this._scene) return;
    const ambient = Reactor3D.ambient();
    const level = ambient && ambient.intensity !== undefined ? ambient.intensity : 1;
    const colour = ambient && ambient.colour !== undefined ? ambient.colour : 0xffffff;
    // Dimmed rather than shaded, cut-outs and ground alike: normals mean
    // nothing to a billboard, whose vertices the shader rewrites to face the
    // camera, and a light model buys the ground nothing when the lights
    // themselves are additive quads in a pass of their own.
    // Re-applied when the ambient changes AND when the material list grows:
    // wall and floor chunks build lazily, and one arriving after the last
    // ambient set kept its construction white — a fully lit slab in a dark
    // room — until the next ambient change happened to repaint it.
    if (this._ambientLevel !== level || this._ambientColour !== colour
        || this._ambientCount !== this._materials.length) {
        this._ambientLevel = level;
        this._ambientColour = colour;
        this._ambientCount = this._materials.length;
        const r = (((colour >> 16) & 255) / 255) * level;
        const g = (((colour >> 8) & 255) / 255) * level;
        const b = ((colour & 255) / 255) * level;
        // Lit materials read the ambient from the shared uniform and keep
        // their base colour; the multiply below is for anything unlit.
        const shared = Reactor3D.lightUniforms().rrAmbient.value;
        shared[0] = r;
        shared[1] = g;
        shared[2] = b;
        for (const material of this._materials) {
            if (material.__reactorLit) continue;
            if (material.__reactorModel) {
                const base = material.userData.baseColor;
                if (base) { material.color.setRGB(base.r * r, base.g * g, base.b * b); Reactor3D.touchMaterial(material); }
                continue;
            }
            if (material.__reactorBillboard || material.__reactorShaded) {
                material.color.setRGB(r, g, b);
            }
        }
    }

    // Still ranked by distance, though the budget is now generous: a light
    // whose radius cannot reach the player writes no quad and costs nothing.
    //
    // The quads lie FLAT on the ground: a pool of light is a thing on the
    // floor, and a beam is a wedge along it. They were camera-facing
    // billboards once, sized to match the 2D art — but a billboard glow
    // hangs in the air, floats onto the wall a player faces, and reads as a
    // sticker in first person. Light on the ground behaves in three
    // dimensions: walk past it and it stays put; face away and it is simply
    // behind you.
    const camera = Reactor3D.viewport() && Reactor3D.viewport().camera();
    // The ground plane's axes never change; kept rather than made every frame.
    const axes = Reactor3D._flatLightAxes || (Reactor3D._flatLightAxes = {
        right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, -1), aim: new THREE.Vector3()
    });
    const right = axes.right;
    const up = axes.up;

    const declared = Reactor3D.nearestLights(Reactor3D.lights(), focus);
    if (Reactor3D.lightModeFor() === "volume") {
        this.syncVolumeLights(declared, focus);
        return;
    }
    // Flat quads: the lit materials see no lights, only the ambient.
    Reactor3D.lightUniforms().rrLightCount.value = 0;
    Reactor3D.setKeyLight(Reactor3D.lightUniforms(), 0);
    if (this._lightBodies) this._lightBodies.trim(0);
    const round = this.lightPool("round");
    const cone = this.lightPool("cone");
    round.count = 0;
    cone.count = 0;
    round.positionDirty = round.uvDirty = round.colorDirty = false;
    cone.positionDirty = cone.uvDirty = cone.colorDirty = false;

    for (const light of declared) {
        const beam = light.type === Reactor3D.LIGHT_BEAM;
        const spot = light.type === Reactor3D.LIGHT_SPOT || beam;
        const pool = spot ? cone : round;
        if (pool.count >= Reactor3D.MAX_LIGHTS) continue;
        const radius = light.radius > 0 ? light.radius : 0;
        if (!(radius > 0)) continue;

        const at = pool.count++;
        const position = pool.geometry.attributes.position.array;
        const uv = pool.geometry.attributes.uv.array;
        const tint = pool.geometry.attributes.color.array;

        // On the surface it belongs to, a hair clear of it, and above any pool
        // already written below it.
        //
        // `groundY` was read here and set nowhere, so every light in the scene
        // sat at street level however high the thing carrying it stood. A
        // searchlight on a tower roof was drawn on the pavement — and since a
        // perspective camera moves a raised point differently from a ground
        // one, it did not merely sit low, it sat somewhere else entirely.
        // A light on a wall belongs on the wall.
        //
        // Placed by the ground alone, a neon sign's glow sat at street level
        // at its own map row while the sign it comes from had been stood
        // several tiles up and a couple of tiles further back — so it lit the
        // pavement instead of the shopfront, and slid against it as the camera
        // panned. This is the same rule the sign's own sprite follows, so the
        // two cannot come apart.
        const facade = Reactor3D.facadeAt(Math.round(light.x), Math.round(light.y));
        const standsOn = light.groundY !== undefined
            ? light.groundY
            : (facade ? facade.height : Reactor3D.surfaceHeightAt(
                typeof $dataMap !== "undefined" ? $dataMap : null,
                Math.round(light.x), Math.round(light.y)));
        // Up the wall along the axis its courses were stacked on, so a glow
        // and the sign it comes from cannot part company.
        // A caller that names the ground names the whole height: a light
        // riding a model's anchor is already where it is.
        const lift = facade && light.groundY === undefined ? facade.lift : 0;
        const y = standsOn + lift + 0.02 + at * 0.0005;
        // The middle across, and the southern edge along — the same place a
        // character or a prop on this cell stands. A pool centred half a tile
        // north of the lamp casting it does not look like its light.
        const cx = light.x + 0.5;
        const cz = facade ? facade.z : light.y + 1;

        // A lamp in the next room stays in the next room. The quads draw over
        // everything, so the wall between the camera and the light must be
        // honoured here or its glow floats on this side of the wall.
        if (Reactor3D.LIGHT_OCCLUSION && light.occlude !== false && camera) {
            const eye = camera.getWorldPosition(Reactor3D._lightEye || (Reactor3D._lightEye = new THREE.Vector3()));
            // Only an eye standing in open interior plays hide-the-lamp with
            // walls. A camera past the room's shell — the cinematic exterior
            // angle, the editor orbiting the map — sees the whole interior
            // the renderer draws anyway, and marching its segments through
            // the shell blacked out every light on the map.
            if (Reactor3D.lightEyeInterior(eye)
                && Reactor3D.lightSegmentBlocked(eye.x - 0.5, eye.z - 1, eye.y, light.x, light.y, standsOn + 0.5)) {
                pool.count--;
                continue;
            }
        }

        const entry = pool.entries[at] || (pool.entries[at] = {});
        const angle = ((light.angle === undefined ? 45 : light.angle) * Math.PI) / 180;
        const yaw = spot ? ((light.yaw || 0) * Math.PI) / 180 : 0;
        const aim = spot ? axes.aim.set(Math.sin(yaw), 0, Math.cos(yaw)) : null;
        const beamReach = spot && Reactor3D.LIGHT_OCCLUSION
            ? Reactor3D.clampConeReach(light.x, light.y, standsOn + 0.5, aim.x, aim.z, radius) : radius;
        const half = spot ? (beam ? (light.width === undefined ? Reactor3D.DEFAULT_BEAM_WIDTH : light.width)
            : Math.tan(Math.min(angle, Math.PI * 0.49) / 2) * beamReach) : 0;
        const positionChanged = entry.cx !== cx || entry.y !== y || entry.cz !== cz || entry.radius !== radius
            || entry.yaw !== yaw || entry.reach !== beamReach || entry.half !== half || entry.spot !== spot || entry.beam !== beam;
        let corners;
        if (positionChanged) {
            entry.cx = cx; entry.y = y; entry.cz = cz; entry.radius = radius;
            entry.yaw = yaw; entry.reach = beamReach; entry.half = half; entry.spot = spot; entry.beam = beam;
            pool.positionDirty = true;
        }
        if (positionChanged && spot) {
            // The direction it points, flattened into the billboard's plane.
            // Shortened to the first wall in its way, spread and all — a
            // torch aimed at a wall used to paint its full length up the
            // wall's face and out the far side.
            // A beam is as wide at the source as at the tip.
            let alongU = aim.dot(right);
            let alongV = aim.dot(up);
            const reach = Math.hypot(alongU, alongV) || 1;
            alongU /= reach;
            alongV /= reach;
            const sideU = -alongV, sideV = alongU;
            const tipU = alongU * beamReach, tipV = alongV * beamReach;
            // A true apex, not a short near edge. As a trapezoid the quad was
            // split into two triangles whose UVs interpolate independently,
            // and the crease along that diagonal showed as a bright slit up
            // the middle of the beam. Collapsed to a point the lit half is one
            // triangle, which has no seam to show, and the other is degenerate
            // and draws nothing.
            corners = beam ? [
                [tipU - sideU * half, tipV - sideV * half],
                [tipU + sideU * half, tipV + sideV * half],
                [sideU * half, sideV * half],
                [-sideU * half, -sideV * half]
            ] : [
                [tipU - sideU * half, tipV - sideV * half],
                [tipU + sideU * half, tipV + sideV * half],
                [0, 0],
                [0, 0]
            ];
        } else if (positionChanged) {
            corners = [
                [-radius, radius], [radius, radius],
                [radius, -radius], [-radius, -radius]
            ];
        }

        // Both apex corners take the middle of the source edge, so the one
        // triangle that draws maps the picture symmetrically about its axis.
        const uvKind = spot && !beam ? 1 : 0;
        const uvChanged = entry.uvKind !== uvKind;
        const uvs = uvChanged ? (uvKind
            ? [[0, 0], [1, 0], [0.5, 1], [0.5, 1]]
            : [[0, 0], [1, 0], [1, 1], [0, 1]]) : null;
        if (uvChanged) { entry.uvKind = uvKind; pool.uvDirty = true; }
        const rgb = light.colour === undefined ? 0xffffff : light.colour;
        const intensity = (light.intensity === undefined ? 1 : light.intensity)
            * Reactor3D.LIGHT_GAIN;
        const colorChanged = entry.colour !== rgb || entry.intensity !== intensity;
        if (colorChanged) { entry.colour = rgb; entry.intensity = intensity; pool.colorDirty = true; }
        if (!positionChanged && !uvChanged && !colorChanged) continue;
        let r = (((rgb >> 16) & 255) / 255) * intensity;
        let g = (((rgb >> 8) & 255) / 255) * intensity;
        let b = ((rgb & 255) / 255) * intensity;
        // Held to its hue. Clamping happens per channel, so a colour with one
        // channel over full loses that channel's lead over the others and the
        // light drifts towards white; scaling all three keeps the colour the
        // author picked and only costs brightness.
        const peak = Math.max(r, g, b);
        if (peak > 1) { r /= peak; g /= peak; b /= peak; }

        for (let corner = 0; corner < 4; corner++) {
            const v = at * 4 + corner;
            // Plane coordinates back into the world, on the ground's axes.
            if (positionChanged) {
                const u = corners[corner][0];
                const w = corners[corner][1];
                position[v * 3] = cx + right.x * u + up.x * w;
                position[v * 3 + 1] = y + right.y * u + up.y * w;
                position[v * 3 + 2] = cz + right.z * u + up.z * w;
            }
            if (uvChanged) { uv[v * 2] = uvs[corner][0]; uv[v * 2 + 1] = uvs[corner][1]; }
            if (colorChanged) { tint[v * 3] = r; tint[v * 3 + 1] = g; tint[v * 3 + 2] = b; }
        }
    }

    for (const pool of [round, cone]) {
        if (pool.geometry.drawRange.count !== pool.count * 6) pool.geometry.setDrawRange(0, pool.count * 6);
        if (pool.positionDirty) pool.geometry.attributes.position.needsUpdate = true;
        if (pool.uvDirty) pool.geometry.attributes.uv.needsUpdate = true;
        if (pool.colorDirty) pool.geometry.attributes.color.needsUpdate = true;
        pool.mesh.visible = pool.count > 0;
    }
};

/**
 * This frame's lights as a field: the nearest `SHADER_LIGHTS` to the focus
 * written into the shared uniforms every lit material reads, and a glowing
 * body stood at each source. No pass, no quads, no buffer upload — three
 * small arrays and a handful of transforms.
 *
 * A light's world position is where the flat pool was centred (the middle
 * across, the southern edge along, on the facade it hangs on) plus its
 * authored height straight up — the one number the quads had to discard.
 */
Reactor3D.MapScene.prototype.syncVolumeLights = function(declared, focus) {
    const uniforms = Reactor3D.lightUniforms();
    const max = Reactor3D.SHADER_LIGHTS;
    let list = declared || [];
    if (list.length > max) {
        // Nearest first, by how far short of the focus its reach stops.
        const fx = focus ? focus.x : 0;
        const fy = focus ? focus.y : 0;
        const gap = light => Math.hypot((light.x || 0) - fx, (light.y || 0) - fy) - (light.radius || 0);
        list = list.slice().sort((a, b) => gap(a) - gap(b)).slice(0, max);
    }
    const pos = uniforms.rrLightPos.value;
    const col = uniforms.rrLightColor.value;
    const aim = uniforms.rrLightAim.value;
    const bodies = this.lightBodies();
    const mapData = typeof $dataMap !== "undefined" ? $dataMap : null;
    const candidates = [];
    const fx = focus ? focus.x : 0;
    const fy = focus ? focus.y : 0;
    let count = 0;
    let bodyCount = 0;
    // Which declared light was packed at which index (LightVolume).
    const seen = this._volumeSeen || (this._volumeSeen = []);
    seen.length = 0;
    const gridReach = uniforms.__rrGridReach && uniforms.__rrGridReach.length >= max
        ? uniforms.__rrGridReach
        : (uniforms.__rrGridReach = new Float32Array(max));
    let anyGridReach = false;
    // Bounds belong to this light update only: every beam sees the same pose,
    // but the next update must see movement, animation and replaced models.
    let beamBounds = null;
    for (const light of list) {
        const radius = light.radius > 0 ? light.radius : 0;
        if (!(radius > 0) || count >= max) continue;
        const beam = light.type === Reactor3D.LIGHT_BEAM;
        const spot = light.type === Reactor3D.LIGHT_SPOT || beam;
        // A sun lights the ground under it out to its radius, however high it hangs.
        const sun = light.type === Reactor3D.LIGHT_SUN;
        const width = light.width === undefined ? Reactor3D.DEFAULT_BEAM_WIDTH : light.width;
        const facade = Reactor3D.facadeAt(Math.round(light.x), Math.round(light.y));
        const standsOn = light.groundY !== undefined
            ? light.groundY
            : (facade ? facade.height
                : Reactor3D.surfaceHeightAt(mapData, Math.round(light.x), Math.round(light.y)));
        const lift = facade && light.groundY === undefined ? facade.lift : 0;
        const height = light.height === undefined ? Reactor3D.PLUGIN_LIGHT_HEIGHT : light.height;
        const x = light.x + 0.5;
        const y = standsOn + lift + height;
        const z = facade ? facade.z : light.y + 1;

        // A light that cannot reach the view lights nothing anyone can see,
        // and its glowing body is at the same place, so neither is drawn.
        // This is free frame time, not a quality setting: the pixels come
        // out identical. Nine of the Demo's ten lights are off screen at
        // any moment, and every lit fragment was paying for all ten.
        if (!Reactor3D.sphereInView(x, sun ? standsOn + lift : y, z, radius)) continue;

        const rgb = light.colour === undefined ? 0xffffff : light.colour;
        const intensity = (light.intensity === undefined ? 1 : light.intensity) * Reactor3D.LIGHT_GAIN;
        const r = ((rgb >> 16) & 255) / 255;
        const g = ((rgb >> 8) & 255) / 255;
        const b = (rgb & 255) / 255;
        const gain = intensity * Reactor3D.VOLUME_LIGHT_GAIN;

        let ax = 0, ay = -1, az = 0, cosHalf = -1;
        let angle = 0;
        // A sun's aim is the way toward it (Reactor3D.sunDirection): the key light and its shadows follow it.
        const sunDir = sun ? (light.sunDir || Reactor3D.sunDirection(-(light.yaw || 0), light.pitch, null, true)) : null;
        if (sunDir) { ax = sunDir[0]; ay = sunDir[1]; az = sunDir[2]; }
        if (spot) {
            const yaw = ((light.yaw || 0) * Math.PI) / 180;
            const pitch = ((light.pitch || 0) * Math.PI) / 180;
            const level = Math.cos(pitch);
            ax = Math.sin(yaw) * level;
            ay = Math.sin(pitch);
            az = Math.cos(yaw) * level;
            angle = (light.angle === undefined ? Reactor3D.DEFAULT_CONE_ANGLE : light.angle);
            cosHalf = Math.cos((Math.min(angle, 178) * Math.PI) / 360);
        }

        // A beam stops where it lands, and lands as a bright dot: the beam
        // itself reaches only to the surface, and a small point light sits
        // on the surface there so the spot it makes is lit like one.
        let reach = radius;
        let hit = null;
        if (beam) {
            // A Quality level may keep where a beam lands for a few updates (Quality.beamEvery): its march through
            // every model's box was most of the lights' sync while the party walked.
            const Q = Reactor3D.Quality, rawEvery = Q && Q.beamEvery ? Q.beamEvery() : 1;
            const editorTick = Reactor3D._editorRefreshCount || 0;
            const every = editorTick > 0 ? Math.max(rawEvery, 4) : rawEvery;
            const tick = typeof Graphics !== "undefined" && Number.isFinite(Graphics.frameCount) ? Graphics.frameCount : editorTick;
            const kept = light.__rrBeamKept;
            let landed;
            if (every > 1 && kept && tick - kept.tick < every && tick >= kept.tick && kept.radius === radius
                && kept.x === light.x && kept.y === light.y && kept.h === y && kept.ax === ax && kept.ay === ay && kept.az === az) {
                landed = kept.landed;
            } else {
                landed = Reactor3D.beamHit(light.x, light.y, y, ax, ay, az, radius, this, beamBounds || (beamBounds = new Map()));
                if (every > 1) {
                    const store = kept || {};
                    store.tick = tick; store.radius = radius; store.landed = landed;
                    store.x = light.x; store.y = light.y; store.h = y; store.ax = ax; store.ay = ay; store.az = az;
                    if (!kept) try { Object.defineProperty(light, "__rrBeamKept", { value: store, enumerable: false, configurable: true, writable: true }); } catch (error) { /* a sealed light is marched each update */ }
                }
            }
            if (landed !== null) {
                reach = landed;
                // (Kept on the scene and filled again for each beam: read within this light's turn only.)
                hit = this._beamHit || (this._beamHit = { x: 0, y: 0, z: 0, facesEye: true });
                hit.x = x + ax * reach; hit.y = y + ay * reach; hit.z = z + az * reach;
                // The dot sits on the near face of what the beam struck. A
                // camera farther along the beam than the landing is looking
                // at that surface's back — through a wall the view has
                // hidden, from behind it — and cannot see the dot.
                const eye = Reactor3D.viewEye();
                hit.facesEye = !eye || ((eye.x - hit.x) * ax + (eye.y - hit.y) * ay + (eye.z - hit.z) * az) <= 0;
            }
        }
        const at = count * 4;
        seen.push(light, count);
        if (light.maxRadius > reach) { gridReach[count] = light.maxRadius; anyGridReach = true; }
        else gridReach[count] = 0;
        pos[at] = x; pos[at + 1] = y; pos[at + 2] = z; pos[at + 3] = reach;
        // The colour's w says the shape: 0 a sphere, 1 a cone, 2 a beam. The
        // aim's w is what that shape needs — the cone's cosine of its half
        // angle, the beam's half width in tiles.
        col[at] = r * gain; col[at + 1] = g * gain; col[at + 2] = b * gain; col[at + 3] = sun ? 3 : beam ? 2 : spot ? 1 : 0;
        aim[at] = ax; aim[at + 1] = ay; aim[at + 2] = az; aim[at + 3] = beam ? width * 0.5 : cosHalf;
        // Bodies are counted separately so the pool stays packed when a
        // light asks not to be seen (a carried torch); `trim` below takes
        // the body count, not the light count.
        if (light.body !== false) {
            // (One record for every body: `place` reads it at once and keeps nothing of it.)
            const body = this._bodyLight || (this._bodyLight = {});
            body.x = x; body.y = y; body.z = z; body.radius = reach; body.spot = spot; body.beam = beam; body.width = width;
            body.r = r; body.g = g; body.b = b; body.angle = angle; body.ax = ax; body.ay = ay; body.az = az; body.hit = hit;
            body.intensity = (light.intensity === undefined ? 1 : light.intensity) * (light.haze === undefined ? 1 : light.haze);
            bodies.place(bodyCount, body);
            bodyCount++;
        }
        if (hit && count + 1 < max) {
            count++;
            const dot = count * 4;
            const dotGain = gain * Reactor3D.BEAM_DOT_GAIN;
            pos[dot] = hit.x; pos[dot + 1] = hit.y; pos[dot + 2] = hit.z;
            pos[dot + 3] = Math.max(width * Reactor3D.BEAM_DOT_REACH, 0.3);
            col[dot] = r * dotGain; col[dot + 1] = g * dotGain; col[dot + 2] = b * dotGain; col[dot + 3] = 0;
            aim[dot] = 0; aim[dot + 1] = -1; aim[dot + 2] = 0; aim[dot + 3] = -1;
        }
        if (light.shadow !== false) {
            const rankRadius = light.baseRadius > 0 ? light.baseRadius : (light.priorityRadius === undefined ? radius : light.priorityRadius);
            const gap = Math.hypot((light.x || 0) - fx, (light.y || 0) - fy) - rankRadius;
            // A sun's shadows reach from its height down to the edge of the ground it lights.
            const castReach = sun ? Math.hypot(radius, height) : (light.maxRadius > radius ? light.maxRadius : radius);
            candidates.push({
                index: count,
                id: light.id !== undefined && light.id !== null ? String(light.id) : "#" + count,
                x, y: y + Math.max(0, Reactor3D.SHADOW_LIFT - height), z, radius: castReach,
                gap,
                // What `Shadows._incident` needs to say how much of this
                // light lands on the player: where it really is, its shape
                // and aim, and how bright it is.
                lightY: y, spot, beam, sun, dir: sunDir, ax, ay, az, cosHalf, width,
                priorityRadius: sun ? castReach : rankRadius,
                strength: (light.priorityIntensity === undefined ? (light.intensity === undefined ? 1 : light.intensity) : light.priorityIntensity) * (r + g + b) / 3,
                carrier: light.carrier || null
            });
        }
        count++;
    }
    uniforms.__rrHasGridReach = anyGridReach;
    uniforms.rrLightCount.value = count;
    Reactor3D.setKeyLight(uniforms, count);
    Reactor3D.LightGrid.update(uniforms, focus);
    if (Reactor3D.LightVolume) Reactor3D.LightVolume.observe(declared || [], seen, focus);
    bodies.trim(bodyCount);
    Reactor3D.Shadows.setCandidates(candidates);
};

/** What the reflection capture leaves out: every character's model (the moving things right before the camera). */
/**
 * Where this frame's reflection capture stands, and what it leaves out.
 *
 * Near a shiny model (a chrome car, a mirror-bright tank) the capture moves
 * into it: from its middle, with it hidden, so its faces reflect what stands
 * around it, as a mirror would. Every other model inside its reach is hidden
 * too: the party stacked on one tile at a map's arrival, a vehicle beside
 * the player. Filmed from inside or from a hand's width away, they filled the
 * cube with their own dark insides, and every shiny surface near them
 * reflected that as black and flat grey. So is every other shiny model
 * within MIRROR_HIDE_REACH: a surface that finds itself in a capture taken
 * a few tiles off reflects a close-up of its own dark side. Anywhere else it stands
 * at the camera and leaves the characters out (they would fill the cube from
 * there). The nearest shiny model within MIRROR_REACH of the camera wins;
 * the choice is made again every few frames, its place every frame.
 */
Reactor3D.MIRROR_REACH = 18;
/** Hysteresis margin (tiles) before dropping the current reflection probe object, preventing boundary flip-flop. */
Reactor3D.MIRROR_REACH_HYSTERESIS = 2.5;
/** How near the capture another shiny model stands to be left out of it, in tiles. */
Reactor3D.MIRROR_HIDE_REACH = 8;
/** Rigid rest-pose local bounding offset & radius for a reflection probe so animated sub-parts never make the probe orbit. */
Reactor3D._stableProbeBounds = function(object, scratchBox, scratchVec, scratchSphere) {
    if (!object) return null;
    const gs = object.userData && object.userData.glbSize;
    if (gs && gs.x > 0 && gs.y > 0 && gs.z > 0) {
        const sx = Math.abs(object.scale ? object.scale.x : 1) || 1;
        const sy = Math.abs(object.scale ? object.scale.y : 1) || 1;
        const sz = Math.abs(object.scale ? object.scale.z : 1) || 1;
        return {
            ox: 0,
            oy: gs.y * sy * 0.5,
            oz: 0,
            reach: Math.hypot(gs.x * sx, gs.y * sy, gs.z * sz) * 0.5 + 0.5
        };
    }
    let cached = object.userData && object.userData.__rrProbeBounds;
    if (!cached) {
        scratchBox.setFromObject(object);
        if (scratchBox.isEmpty()) return null;
        const ctr = scratchBox.getCenter(scratchVec);
        const rad = scratchBox.getBoundingSphere(scratchSphere).radius + 0.5;
        cached = {
            ox: ctr.x - object.position.x,
            oy: ctr.y - object.position.y,
            oz: ctr.z - object.position.z,
            reach: rad
        };
        if (object.userData) object.userData.__rrProbeBounds = cached;
    }
    return cached;
};
Reactor3D.MapScene.prototype.reflectionProbe = function(camera) {
    if (!camera) return null;
    // Outside a game (the editor, a battle preview) the calls themselves keep time.
    const frame = typeof Graphics !== "undefined" ? Graphics.frameCount : (this._reflectTick = (this._reflectTick || 0) + 1);
    const box = this._probeBox || (this._probeBox = new THREE.Box3());
    const vec = this._probeVec || (this._probeVec = new THREE.Vector3());
    const sphere = this._probeSphere || (this._probeSphere = new THREE.Sphere());
    if (!this._probeChoice || frame - this._probeChoice.frame >= 15 || frame < this._probeChoice.frame) {
        const prevObj = this._probeChoice && this._probeChoice.best ? this._probeChoice.best.object : null;
        let best = null;
        const shiny = (this._probeChoice && this._probeChoice.shiny) || [];
        shiny.length = 0;
        for (const holder of this.reflectionHolders()) {
            const object = holder && holder.object;
            if (!object || !object.visible) continue;
            const reflect = Reactor3D.mirrorOf(object);
            if (reflect > 0) shiny.push(object);
            if (reflect < 0.5) continue;
            const bounds = Reactor3D._stableProbeBounds(object, box, vec, sphere);
            if (!bounds) continue;
            const cx = object.position.x + bounds.ox, cy = object.position.y + bounds.oy, cz = object.position.z + bounds.oz;
            const distance = Math.hypot(cx - camera.position.x, cy - camera.position.y, cz - camera.position.z);
            const limit = object === prevObj ? Reactor3D.MIRROR_REACH + Reactor3D.MIRROR_REACH_HYSTERESIS : Reactor3D.MIRROR_REACH;
            if (distance > limit) continue;
            if (!best || distance < best.distance) best = { object, distance, offset: new THREE.Vector3(bounds.ox, bounds.oy, bounds.oz), reach: bounds.reach };
        }
        this._probeChoice = { frame, best, shiny };
    }
    const best = this._probeChoice.best;
    if (best && best.object.parent && best.object.visible) {
        const position = best.object.position.clone().add(best.offset);
        // The mirror's world is taken to lie as far off as the player stands (the camera's focus
        // otherwise): the party then shows in it where a mirror would put them.
        const subject = this.reflectionSubject();
        let radius = subject ? subject.object.position.distanceTo(position) : 0;
        if (!(radius > 0)) radius = camera.position.distanceTo(position) * 0.5;
        const hidden = this._probeHidden || (this._probeHidden = []);
        hidden.length = 0;
        hidden.push(best.object);
        const reach = best.reach;
        for (const holder of this.reflectionHolders()) {
            const object = holder && holder.object;
            if (!object || object === best.object || !object.visible || !object.parent) continue;
            const span = Reactor3D.instanceSpan(object), dx = object.position.x - position.x, dz = object.position.z - position.z, near = reach + span * 0.25;
            if (dx * dx + dz * dz > near * near) continue;
            if (object.position.y > position.y + reach || object.position.y + span < position.y - reach) continue;
            hidden.push(object);
        }
        const far = Reactor3D.MIRROR_HIDE_REACH * Reactor3D.MIRROR_HIDE_REACH;
        for (const object of this._probeChoice.shiny) {
            if (object === best.object || !object.visible || !object.parent || hidden.includes(object)) continue;
            if (object.position.distanceToSquared(position) <= far) hidden.push(object);
        }
        Reactor3D.MapScene.prototype.hideCrowdFromReflection.call(this, hidden, position);
        return { position, hidden, toward: camera.position, radius: Math.max(1.5, Math.min(40, radius)), reach };
    }
    // With no mirror near, the capture stands over the player (the camera's focus) at the camera's height, not at
    // the camera: a face is drawn every other update, so the six are a fifth of a second apart, and a camera
    // swung round its player moves several tiles in that time. Faces taken from places that far apart did not
    // meet: a straight edge down the reflection in a lake as the view turned (owner, 2026-11-14). The player's
    // own place does not move with the view, and a tile or so as it walks.
    const subject = this.reflectionSubject ? this.reflectionSubject() : null;
    if (subject && subject.object) {
        const at = this._probeAt || (this._probeAt = new THREE.Vector3());
        at.set(subject.object.position.x, Math.max(camera.position.y, subject.object.position.y + 1.5), subject.object.position.z);
        return { position: at, hidden: this.reflectionHidden(), toward: null };
    }
    return { position: camera.position, hidden: this.reflectionHidden(), toward: null };
};

/**
 * A capture shows the few characters nearest it; the rest of a crowd stays out. Each is
 * a whole skinned body drawn again into a small cube face: 150 sleepers on a map with a
 * chrome vehicle cost 21M triangles a frame there, as many as the frame itself.
 */
Reactor3D.REFLECTED_CHARACTERS = 6;
Reactor3D.MapScene.prototype.hideCrowdFromReflection = function(hidden, position, keep = Reactor3D.REFLECTED_CHARACTERS) {
    if (typeof this.reflectionHolders !== "function") return;
    const crowd = this._probeCrowd || (this._probeCrowd = []);
    crowd.length = 0;
    const subject = typeof this.reflectionSubject === "function" ? this.reflectionSubject() : null;
    for (const holder of this.reflectionHolders()) {
        const object = holder && holder.object;
        if (!object || !object.visible || !object.parent || holder === subject) continue;
        if (holder.skinned === undefined || holder.skinnedOf !== object) {
            let skinned = false;
            object.traverse(child => { if (child.isSkinnedMesh) skinned = true; });
            holder.skinned = skinned;
            holder.skinnedOf = object;
        }
        if (holder.skinned) crowd.push(object);
    }
    if (crowd.length <= keep) return;
    crowd.sort((a, b) => a.position.distanceToSquared(position) - b.position.distanceToSquared(position));
    for (let i = keep; i < crowd.length; i++) if (!hidden.includes(crowd[i])) hidden.push(crowd[i]);
};

/**
 * A planar mirror or water shows the characters nearest the player (else the camera); the rest of a crowd
 * stays out of its picture, as it does the capture's. More than the capture keeps: a mirror's picture is sharp
 * and the size of the screen. The list is this scene's own, filled again each frame.
 */
Reactor3D.MIRRORED_CHARACTERS = 6;
/** On a weak GPU a mirror shows fewer. */
Reactor3D.MIRRORED_CHARACTERS_WEAK = 3;
Reactor3D.MapScene.prototype.mirrorHidden = function(camera) {
    const hidden = this._mirrorCrowd || (this._mirrorCrowd = []);
    hidden.length = 0;
    const subject = typeof this.reflectionSubject === "function" ? this.reflectionSubject() : null;
    const position = subject && subject.object ? subject.object.position : camera.position;
    const weak = typeof Reactor3D.isWeakGpu === "function" && Reactor3D.isWeakGpu();
    Reactor3D.MapScene.prototype.hideCrowdFromReflection.call(this, hidden, position, weak ? Reactor3D.MIRRORED_CHARACTERS_WEAK : Reactor3D.MIRRORED_CHARACTERS);
    return hidden;
};

/**
 * The characters out of sight only for the eye (`characterHiddenByCamera`: a follower close to a first-person
 * eye), to be shown in the mirrors: there they stand off at a mirror's distance, and a mirror room showed the
 * party's reflections blinking out as followers bunched up behind the player and back as they spread out (owner,
 * 2026-11-25). Models only (a billboard's holder keeps no character). The list is this scene's own, filled again
 * each call.
 */
Reactor3D.MapScene.prototype.mirrorOnlyHidden = function() {
    const shown = this._mirrorOnly || (this._mirrorOnly = []);
    shown.length = 0;
    if (typeof Reactor3D.characterHiddenByCamera !== "function" || !this._modelInstances) return shown;
    const player = typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
    for (const holder of this._modelInstances.values()) {
        const object = holder && holder.object, character = holder && holder.character;
        if (!object || object.visible || !object.parent || !character) continue;
        if (character.isTransparent && character.isTransparent()) continue;
        // The player too, while the eye is held inside its head (walked up against a mirror wall) or the camera
        // stands inside the body: its reflection went as the eye reached the glass, and came back stepping away.
        const forEye = character === player
            ? Reactor3D.characterHiddenByCamera(character, true) || (Reactor3D.cameraInsideModel && Reactor3D.cameraInsideModel(character, object))
            : Reactor3D.characterHiddenByCamera(character, true);
        if (forEye) shown.push(object);
    }
    return shown;
};

/** The characters' models a mirror keeps off its glass (`Mirrors.clearOfGlass`). The list is this scene's own. */
Reactor3D.MapScene.prototype.mirrorBodies = function() {
    const bodies = this._mirrorBodies || (this._mirrorBodies = []);
    bodies.length = 0;
    if (this._modelInstances) for (const holder of this._modelInstances.values()) if (holder && holder.character && holder.object && holder.object.parent) bodies.push(holder.object);
    return bodies;
};

/** The points a mirror tries to show: the player's feet, chest and head. */
Reactor3D.MapScene.prototype.mirrorSubject = function() {
    const holder = this.reflectionSubject();
    if (!holder || !holder.object) return null;
    const obj = holder.object;
    const pts = this._mirrorSubjectPts || (this._mirrorSubjectPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]);
    const gs = obj.userData && obj.userData.glbSize;
    if (gs && gs.y > 0) {
        const sy = Math.abs(obj.scale ? obj.scale.y : 1) || 1;
        const h = gs.y * sy;
        const e = obj.matrixWorld ? obj.matrixWorld.elements : null;
        const px = e ? e[12] : obj.position.x, py = e ? e[13] : obj.position.y, pz = e ? e[14] : obj.position.z;
        pts[0].set(px, py + 0.1, pz);
        pts[1].set(px, py + h * 0.5, pz);
        pts[2].set(px, py + Math.max(0.2, h - 0.15), pz);
        return pts;
    }
    const box = (this._mirrorSubjectBox || (this._mirrorSubjectBox = new THREE.Box3())).setFromObject(obj);
    if (box.isEmpty()) return null;
    const mid = box.getCenter(pts[1]);
    pts[0].set(mid.x, box.min.y + 0.1, mid.z);
    pts[2].set(mid.x, box.max.y - 0.15, mid.z);
    return pts;
};

/**
 * The models reflections look at: the map's own, then any a host keeps
 * outside it (`guestModels`, the battle room's props and battlers).
 */
Reactor3D.MapScene.prototype.reflectionHolders = function() {
    const out = this._reflectHoldersBuf || (this._reflectHoldersBuf = []);
    out.length = 0;
    if (this._modelInstances) for (const holder of this._modelInstances.values()) out.push(holder);
    const guests = typeof this.guestModels === "function" ? this.guestModels() : null;
    if (guests) for (const g of guests) out.push(g);
    return out;
};

/** Who a mirror shows first: the player's model, or the host's pick (`guestSubject`, the battle's lead actor). */
Reactor3D.MapScene.prototype.reflectionSubject = function() {
    if (typeof this.guestSubject === "function") {
        const holder = this.guestSubject();
        if (holder && holder.object) return holder;
    }
    if (typeof $gamePlayer === "undefined" || !this._modelInstances) return null;
    for (const holder of this._modelInstances.values()) if (holder && holder.object && holder.character === $gamePlayer) return holder;
    return null;
};

/**
 * Whether an object has a mirror finish (isMirrorFinish walks its whole tree and its materials), kept for
 * MIRROR_FINISH_FRAMES: the list of candidates is made again four times a second, and every body on the map
 * was walked each time (120 bodies: half a millisecond of every frame). A finish changed meanwhile (a part
 * swapped, a look repainted) is seen within those frames.
 */
Reactor3D.MIRROR_FINISH_FRAMES = 240;
Reactor3D.mirrorFinishKept = function(object, frame) {
    const kept = object.userData.rrMirrorFinish;
    if (kept && frame >= kept.at && frame - kept.at < this.MIRROR_FINISH_FRAMES) return kept.value;
    const value = this.isMirrorFinish(object);
    object.userData.rrMirrorFinish = { value, at: frame };
    return value;
};

/** The mirror-finish models near the camera, nearest first (at most two), for `Reactor3D.Mirrors`. */
Reactor3D.MapScene.prototype.mirrorCandidates = function(camera) {
    // A Quality level that sets the mirror pictures aside (Quality.mirrors): the surfaces keep their own shine.
    if (Reactor3D.Quality && Reactor3D.Quality.mirrors && !Reactor3D.Quality.mirrors()) return [];
    // Outside a game (the editor, a battle preview) the calls themselves keep time.
    const frame = typeof Graphics !== "undefined" ? Graphics.frameCount : (this._reflectTick = (this._reflectTick || 0) + 1);
    if (!this._mirrorList || frame - this._mirrorList.frame >= 15 || frame < this._mirrorList.frame) {
        const list = [];
        for (const holder of this.reflectionHolders()) {
            const object = holder && holder.object;
            if (object && Reactor3D.mirrorOf(object) >= 0.5 && Reactor3D.mirrorFinishKept(object, frame)) list.push(object);
        }
        // Built pieces with a mirror finish, chunk by chunk.
        for (const mesh of this._pieceMeshes || []) if (mesh.userData.pieceFinish && Reactor3D.mirrorFinishKept(mesh, frame)) list.push(mesh);
        // Reflective water: a level plane, facing up.
        for (const mesh of this._waterMeshes || []) {
            const look = mesh.material && mesh.material.userData && mesh.material.userData.rrWaterLook;
            // A river is no level plane: it reflects the sky's capture, not a mirror picture.
            if (!look || !(look.x > 0) || mesh.userData.water.path) continue;
            if (!mesh.userData.rrMirrorPlane) {
                mesh.updateMatrixWorld();
                const level = new THREE.Vector3(0, mesh.userData.water.level, 0).applyMatrix4(mesh.matrixWorld).y;
                mesh.userData.rrMirrorPlane = { normal: new THREE.Vector3(0, 1, 0), point: new THREE.Vector3(0, level, 0) };
            }
            list.push(mesh);
        }
        this._mirrorList = { frame, list };
    }
    // Asked every frame: a map without a mirror stops here, before the frustum.
    if (!this._mirrorList.list.length) return [];
    const reach = Reactor3D.MIRROR_PLANE_REACH, viewReach = Reactor3D.MIRROR_VIEW_REACH || reach;
    // A mirror in view stays sharp from much farther off: beyond the near reach it fell back to the
    // capture, whose few texels spread over a flat wall as bands of sky and ground.
    camera.updateMatrixWorld();
    const frustum = this._mirrorFrustum || (this._mirrorFrustum = new THREE.Frustum());
    const viewProjection = this._mirrorViewProjection || (this._mirrorViewProjection = new THREE.Matrix4());
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let sphereOf = null;
    // A model that moves is measured again every frame, into scratch read at once below.
    const scratch = this._mirrorBounds || (this._mirrorBounds = { box: new THREE.Box3(), sphere: new THREE.Sphere() });
    // Distance to the thing's bounds, not its origin: a chunk or a sheet has its origin at the map's corner.
    const distance = object => {
        const still = object.userData.pieceChunk !== undefined || !!object.userData.water;
        let sphere = still ? object.userData.__rrMirrorSphere : null;
        if (!sphere) {
            const gs = !still && object.userData && object.userData.glbSize;
            if (gs && object.matrixWorld) {
                const e = object.matrixWorld.elements;
                const sy = Math.abs(object.scale ? object.scale.y : 1) || 1;
                const rad = (Reactor3D.instanceSpan(object) || 1) * 0.5;
                sphere = scratch.sphere;
                sphere.center.set(e[12], e[13] + gs.y * sy * 0.5, e[14]);
                sphere.radius = rad;
            } else {
                const box = (still ? new THREE.Box3() : scratch.box).setFromObject(object);
                sphere = box.isEmpty() ? null : box.getBoundingSphere(still ? new THREE.Sphere() : scratch.sphere);
                if (still) object.userData.__rrMirrorSphere = sphere;
            }
        }
        sphereOf = sphere;
        return sphere ? Math.max(0, sphere.center.distanceTo(camera.position) - sphere.radius) : Infinity;
    };
    // Those in view first, nearest first: the list is cut at twelve.
    const ranked = this._mirrorRanked || (this._mirrorRanked = []);
    ranked.length = 0;
    const rawList = this._mirrorList.list;
    for (let i = 0; i < rawList.length; i++) {
        const object = rawList[i];
        if (!object.parent || !object.visible) continue;
        const far = distance(object);
        const inView = !!sphereOf && frustum.intersectsSphere(sphereOf);
        if (far <= reach || (inView && far <= viewReach)) ranked.push({ object, distance: far, inView });
    }
    ranked.sort((a, b) => (b.inView - a.inView) || (a.distance - b.distance));
    const result = this._mirrorResult || (this._mirrorResult = []);
    result.length = 0;
    const limit = Math.min(12, ranked.length);
    for (let i = 0; i < limit; i++) result.push(ranked[i].object);
    return result;
};

/** How strongly a model mirrors: its shiniest lit material's reflection (0 for none), worked out once it has meshes. */
Reactor3D.mirrorOf = function(object) {
    if (!object) return 0;
    const known = object.userData.__rrMirror;
    if (known !== undefined && object.userData.__rrMirrorMeshes === object.children.length) return known;
    let reflect = 0, meshes = false;
    object.traverse(node => {
        if (!node.isMesh || !node.material) return;
        meshes = true;
        for (const material of [].concat(node.material)) {
            const shine = Reactor3D.shineOf ? Reactor3D.shineOf(material) : null;
            // Authored metal uses a PBR response, not the legacy paint/glaze mix.
            // Its old texture-keep setting must not disqualify it from a nearby probe.
            if (shine) reflect = Math.max(reflect, shine.vector.x * (shine.albedo?.value > 0.5 ? 1 : 1 - 0.5 * (shine.vector.w || 0)));
        }
    });
    if (meshes) { object.userData.__rrMirror = reflect; object.userData.__rrMirrorMeshes = object.children.length; }
    return reflect;
};

Reactor3D.MapScene.prototype.reflectionHidden = function() {
    const out = [];
    for (const holder of this.reflectionHolders()) if (holder && holder.object) out.push(holder.object);
    return out;
};

/**
 * The frame's shadow maps, before the first pass draws: see `Reactor3D.Shadows`.
 */
Reactor3D.MapScene.prototype.renderShadows = function(renderer, mapData, options) {
    if (!this._scene) return;
    Reactor3D.Shadows.render(renderer, this._scene, mapData, options);
};

/**
 * The lights' haze at half size. A cone or ball of haze is a smooth
 * gradient over a large part of the screen, added once per face (a cone
 * seen from outside twice): on the start map eleven of them were the most
 * expensive draws of the frame (3.8 ms at 1080p on an integrated GPU), for
 * pixels that change only gently from one to the next. Drawn into a target
 * a quarter the pixels, each fragment tested against the pass's own depth
 * (so a wall still hides the haze behind it), and added onto the pass in
 * one draw: the same sums, clamped the same way, filtered up. The bright
 * cores and a laser's dot stay in the pass, sharp. Only the map's passes
 * (`Viewport.renderInto`); mirrors and captures draw the haze as before.
 */
/**
 * A target that draws into `target`'s colour and nothing else: the same GL
 * texture, attached to a framebuffer of its own with no depth. A full-screen
 * pass can then write the colour while reading the target's depth texture,
 * which WebGL refuses as a feedback loop while that depth is attached
 * (HalfLight's combine, HalfHaze's composite). One per target, rebuilt when
 * the target's texture is and gone with the target: a framebuffer keeps the
 * texture attached to it in the card's memory after the target deletes it.
 * Null before the target is set up.
 */
Reactor3D.colourOnly = function(renderer, target) {
    const props = renderer.properties, gl = props.get(target.texture).__webglTexture;
    if (!gl) return null;
    const views = this._colourViews || (this._colourViews = new WeakMap());
    let view = views.get(target);
    if (view && view.__rrTexture === gl && view.width === target.width && view.height === target.height) return view;
    const release = old => {
        // The texture is the target's to delete, not this view's.
        props.get(old.texture).__webglTexture = undefined;
        old.dispose();
    };
    if (view) release(view);
    else target.addEventListener("dispose", function gone() {
        target.removeEventListener("dispose", gone);
        const last = views.get(target);
        views.delete(target);
        if (last) release(last);
    });
    view = new THREE.WebGLRenderTarget(target.width, target.height, { depthBuffer: false, stencilBuffer: false,
        colorSpace: target.texture.colorSpace, generateMipmaps: false });
    view.isXRRenderTarget = !!target.isXRRenderTarget;
    view.texture.internalFormat = target.texture.internalFormat;
    // Set up around the existing texture (no storage of its own), then an
    // ordinary target: three rebinds external textures on every use and
    // looks for a depth texture this view does not have.
    props.get(view.texture).__webglTexture = gl;
    props.get(view).__hasExternalTextures = true;
    renderer.initRenderTarget(view);
    props.get(view).__hasExternalTextures = false;
    view.__rrTexture = gl;
    views.set(target, view);
    return view;
};

Reactor3D.HalfHaze = {
    enabled: true,
    /**
     * Draw light haze at reduced resolution only on weak/integrated GPUs (or while HalfLight is active).
     * On discrete GPUs, drawing the handful of additive haze meshes directly into the full-res scene pass
     * against the native hardware depth buffer avoids 4x4 downsampled silhouette stepping and actually saves
     * three full-screen FBO passes per frame.
     */
    WEAK_ONLY: true,
    SCALE: 0.5,
    SCALE_WEAK: 0.25,
    matchSurfaces: true,
    _uniforms: null,
    uniforms() {
        return this._uniforms || (this._uniforms = {
            rrHazeDepth: { value: null },
            rrHazeDepthScale: { value: new THREE.Vector2(1, 1) },
            // Which channel holds the distance: the light's alpha, or the shrunk depth's red.
            rrHazeDepthPick: { value: new THREE.Vector4(1, 0, 0, 0) },
            rrHazeDepthOn: { value: 0 }
        });
    },
    /**
     * A haze material's fragment shader: drawn small, it tests its distance
     * from the eye (1/w) against the pass's at the same place.
     */
    enableMapFog(material) {
        Object.assign(material.uniforms, THREE.UniformsUtils.clone(THREE.UniformsLib.fog));
        material.fog = true;
        material.vertexShader = "#include <fog_pars_vertex>\n" + material.vertexShader.replace(
            /gl_Position = projectionMatrix \* ([^;]+);/,
            "vec4 mvPosition = $1;\n\tgl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>");
    },
    shader(source) {
        source = "#include <fog_pars_fragment>\n" + source.replace(
            /(gl_FragColor = [^;]+;)/, "$1\n" + Reactor3D.additiveFogFragment);
        return "uniform highp sampler2D rrHazeDepth;\nuniform vec2 rrHazeDepthScale;\nuniform vec4 rrHazeDepthPick;\nuniform int rrHazeDepthOn;\n"
            + source.replace("void main() {", "void main() {\n\tif (rrHazeDepthOn != 0 && 1.0 / gl_FragCoord.w > dot(texture2D(rrHazeDepth, gl_FragCoord.xy * rrHazeDepthScale), rrHazeDepthPick) * 1.002) discard;");
    },
    /** Takes this pass's haze out of the scene's draw; null when it has none to move. */
    take(scene, target, camera) {
        // A Quality level that sets the haze aside takes it out of every pass, drawn small or not (`draw` then leaves it).
        const off = !!(Reactor3D.Quality && Reactor3D.Quality.haze && !Reactor3D.Quality.haze());
        if (!this.enabled && !off) return null;
        if (!off && (!target || !target.depthTexture || !(camera && camera.isPerspectiveCamera))) return null;
        if (!scene || !scene.userData) return null;
        const group = scene.userData.rrLightBodies;
        if (!group || !group.visible || group.parent !== scene) return null;
        const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()) || (Reactor3D.Quality && Reactor3D.Quality.g >= 2);
        const takeHaze = off || !this.WEAK_ONLY || weak || !!(Reactor3D.HalfLight && Reactor3D.HalfLight._split);
        let list = null;
        if (takeHaze) {
            const children = group.children;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                if (child.visible && child.isMesh && child.material && child.material.userData.rrHaze && !child.material.userData.rrBeam) (list || (list = [])).push(child);
            }
            if (list) for (const mesh of list) mesh.visible = false;
        }
        // What feeds the halo (Reactor3D.Halo) is drawn at the haze's size against the haze's depth: it goes with it.
        const halo = Reactor3D.Halo ? Reactor3D.Halo.sources(group) : null;
        if (halo) (list || (list = [])).halo = halo;
        return list;
    },
    restore(list) {
        for (const mesh of list) mesh.visible = true;
    },
    /** The pass's depth at the haze's size: the farthest of the pixels each texel covers, so the haze runs a little over an edge in front of it, as a glow does, rather than stopping short of it in a dark rim. */
    shrinkQuad() {
        if (this._shrink) return this._shrink;
        const material = new THREE.ShaderMaterial({
            uniforms: { depth: { value: null }, rrShrinkStep: { value: new THREE.Vector2(4, 4) }, rrShrinkInverse: { value: new THREE.Matrix4() } },
            vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
            fragmentShader: [
                "uniform highp sampler2D depth;",
                "uniform vec2 rrShrinkStep;",
                "uniform mat4 rrShrinkInverse;",
                "void main() {",
                "\tivec2 size = textureSize(depth, 0), base = ivec2(floor(gl_FragCoord.xy - 0.5) * rrShrinkStep);",
                "\tfloat d = 0.0;",
                "\tfor (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {",
                "\t\tivec2 at = min(base + ivec2(vec2(x, y) * rrShrinkStep * 0.25), size - 1);",
                "\t\td = max(d, texelFetch(depth, at, 0).r);",
                "\t}",
                // As a distance from the eye, as the light pass keeps it.
                "\tvec4 v = rrShrinkInverse * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0);",
                "\tgl_FragColor = vec4(d >= 1.0 ? 1e30 : -v.z / v.w, 0.0, 0.0, 1.0);",
                "}"
            ].join("\n"),
            depthTest: false, depthWrite: false, blending: THREE.NoBlending
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
        mesh.frustumCulled = false;
        const scene = new THREE.Scene();
        scene.add(mesh);
        this._shrink = { material, scene, camera: new THREE.Camera() };
        return this._shrink;
    },
    /** The haze's small picture laid over the pass, filtered up (made once). */
    quad() {
        if (!this._quad) {
            const material = new THREE.ShaderMaterial({
                uniforms: { map: { value: null }, small: { value: null }, smallPick: { value: new THREE.Vector4(0, 0, 0, 1) }, depth: { value: null }, matched: { value: 0 },
                    hazeStep: { value: new THREE.Vector2(4, 4) }, sameSurface: { value: 0.03 }, plainSpread: { value: 0.02 }, toDistance: { value: new THREE.Vector4() } },
                vertexShader: "varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }",
                fragmentShader: [
                    "uniform sampler2D map;",
                    "uniform highp sampler2D small;",
                    "uniform vec4 smallPick;",
                    "uniform highp sampler2D depth;",
                    "uniform vec4 toDistance;",
                    "uniform int matched;",
                    "uniform vec2 hazeStep;",
                    "uniform float sameSurface;",
                    "uniform float plainSpread;",
                    "varying vec2 vUv;",
                    "float rrSame(float a, float d) { float r = (a - d) / (d * sameSurface); return exp(-r * r); }",
                    "void main() {",
                    "\tvec4 rrHazeFast = texture2D(map, vUv);",
                    "\tif (max(max(rrHazeFast.r, rrHazeFast.g), max(rrHazeFast.b, rrHazeFast.a)) < 0.0005) discard;",
                    "\tif (matched == 0) { gl_FragColor = rrHazeFast; return; }",
                    "\tivec2 px = ivec2(gl_FragCoord.xy);",
                    "\tivec2 top = textureSize(map, 0) - 1;",
                    "\tvec2 at = vec2(px) / hazeStep - 0.5, base = floor(at), f = at - base;",
                    "\tivec2 b = ivec2(base), i0 = clamp(b, ivec2(0), top), i1 = clamp(b + ivec2(1, 0), ivec2(0), top), i2 = clamp(b + ivec2(0, 1), ivec2(0), top), i3 = clamp(b + ivec2(1, 1), ivec2(0), top);",
                    "\tvec4 dist = vec4(dot(texelFetch(small, i0, 0), smallPick), dot(texelFetch(small, i1, 0), smallPick), dot(texelFetch(small, i2, 0), smallPick), dot(texelFetch(small, i3, 0), smallPick));",
                    // The four samples on one surface: filtered plainly, the depth unread (HalfLight.PLAIN_SPREAD).
                    "\tfloat lo = min(min(dist.x, dist.y), min(dist.z, dist.w)), hi = max(max(dist.x, dist.y), max(dist.z, dist.w));",
                    "\tif (hi - lo < lo * plainSpread) { gl_FragColor = texture2D(map, vUv); return; }",
                    "\tfloat z = texelFetch(depth, px, 0).r;",
                    "\tfloat d = z >= 1.0 ? 60000.0 : -(toDistance.x * (z * 2.0 - 1.0) + toDistance.y) / (toDistance.z * (z * 2.0 - 1.0) + toDistance.w);",
                    "\tvec4 same = vec4(rrSame(dist.x, d), rrSame(dist.y, d), rrSame(dist.z, d), rrSame(dist.w, d));",
                    "\tvec4 h0 = texelFetch(map, i0, 0), h1 = texelFetch(map, i1, 0), h2 = texelFetch(map, i2, 0), h3 = texelFetch(map, i3, 0);",
                    "\tfloat best = max(max(same.x, same.y), max(same.z, same.w));",
                    // No sample on this surface: the nearest in distance alone.
                    "\tif (best < 0.3) same = step(vec4(best), same);",
                    "\tvec4 w = (vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) + 0.001) * same;",
                    "\tgl_FragColor = (h0 * w.x + h1 * w.y + h2 * w.z + h3 * w.w) / (w.x + w.y + w.z + w.w);",
                    "}"
                ].join("\n"),
                // What the haze added to its own target, added to the pass as it is.
                blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
                blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
                depthTest: false, depthWrite: false, transparent: true
            });
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
            mesh.frustumCulled = false;
            const quadScene = new THREE.Scene();
            quadScene.add(mesh);
            this._quad = { scene: quadScene, camera: new THREE.Camera(), material };
        }
        return this._quad;
    },
    /**
     * The haze's and the halo's programs (Reactor3D.Halo), compiled ahead on the driver's
     * threads once a map with lamps or glowing water lies past the border the party nears
     * (`expect`, Reactor3D.Neighbors): a map with none of its own never drew them, and the first
     * draws of the map entered built them all. Each draws into a small picture of its own or
     * into the pass; stand-in targets of each kind give the program the output its draw will
     * have. One a call, from inside the pass's draw (Viewport.renderInto), on a pass that can
     * have the haze (one with a depth texture).
     */
    expect() { this._expected = true; },
    /**
     * Whether the haze's and the halo's programs are built. Until they are the haze sits out, as anything new in
     * the scene does (ShaderWarmup): on a map entered through a door nothing had asked for them ahead, and its
     * first draw built them on the spot, behind every program the map was building in the background (1.7 s of
     * a first visit to North Haven, 2026-11-10). `warmAhead` starts one a pass; the wait gives up as the warm-up's does.
     */
    WAIT: true,
    ready(renderer) {
        const W = Reactor3D.ShaderWarmup;
        if (!this.WAIT || !W || !W.enabled || !W.supported(renderer)) return true;
        // Per renderer: the editor draws a map in more than one.
        const waits = this._waits || (this._waits = new WeakMap());
        let wait = waits.get(renderer);
        if (wait === true) return true;
        this._expected = true;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        if (wait === undefined) waits.set(renderer, wait = now);
        if (now - wait <= W.TIMEOUT_MS) {
            for (const entry of this.warmList()) if (!W.linked(renderer, entry.material)) return false;
        }
        waits.set(renderer, true);
        return true;
    },
    warmAhead(renderer, target) {
        if (!this._expected || this._warmedFor === renderer || !target || !target.depthTexture) return;
        const W = Reactor3D.ShaderWarmup;
        if (!W || !W.enabled || !W.supported(renderer)) return;
        const realRenderer = !!(renderer && renderer.info && renderer.info.programs);
        if (!W.canStart(renderer, { priority: "secondary", allowWhileHidden: !realRenderer, maxInFlight: realRenderer ? W.MAX_IN_FLIGHT : 0, started: 0, liveCap: 1, unseenCap: 2 })) return;
        for (const entry of this.warmList()) {
            if (entry.done === renderer) continue;
            entry.done = renderer;
            if (renderer.properties.get(entry.material).currentProgram) continue;
            const before = renderer.getRenderTarget();
            try { renderer.setRenderTarget(this.standIn(entry.output)); W.compileGuarded(renderer, entry.scene, entry.camera, entry.scene); }
            catch (error) { /* built in its first draw */ }
            finally { renderer.setRenderTarget(before); }
            return;
        }
        this._warmedFor = renderer;
    },
    /** What `warmAhead` compiles: the haze's quads, a lamp's glow, the halo's quads and a feeder; `output` "small" or "pass". */
    warmList() {
        if (this._warmList) return this._warmList;
        const warmFog = typeof THREE.FogExp2 === "function" ? new THREE.FogExp2(0x000000, 0) : null;
        const eye = new THREE.PerspectiveCamera(), alone = mesh => { mesh.frustumCulled = false; const scene = new THREE.Scene(); scene.fog = warmFog; scene.add(mesh); return scene; };
        const list = [];
        const shrink = this.shrinkQuad(), quad = this.quad();
        list.push({ scene: shrink.scene, camera: shrink.camera, material: shrink.material, output: "small" });
        list.push({ scene: quad.scene, camera: quad.camera, material: quad.material, output: "pass" });
        const glow = new THREE.Mesh(Reactor3D.sphereBodyGeometry(), Reactor3D.lightBodyMaterial());
        list.push({ scene: alone(glow), camera: eye, material: glow.material, output: "small" });
        if (this.instanced) {
            const many = new THREE.InstancedMesh(this.Instanced.geometry(Reactor3D.sphereBodyGeometry(), 1), this.Instanced.material(), 1);
            list.push({ scene: alone(many), camera: eye, material: many.material, output: "small" });
        }
        if (typeof Reactor3D.waterHazeMaterial === "function") {
            const wg = new THREE.PlaneGeometry(1, 1);
            wg.setAttribute("rrDepth", new THREE.BufferAttribute(new Float32Array(wg.attributes.position.count).fill(1), 1));
            const wh = new THREE.Mesh(wg, Reactor3D.waterHazeMaterial({ colour: { value: new THREE.Color() }, strength: { value: 0 } }, 0.2, 1));
            list.push({ scene: alone(wh), camera: eye, material: wh.material, output: "small" });
        }
        const halo = Reactor3D.Halo;
        if (halo && halo.quads && halo.surfaceMaterial) {
            const q = halo.quads();
            for (const [part, output] of [["down", "small"], ["up", "small"], ["screen", "pass"]]) list.push({ scene: q[part].scene, camera: q.camera, material: q[part].material, output });
            const feeder = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), halo.surfaceMaterial({ colour: { value: new THREE.Color() }, strength: { value: 0 } }));
            list.push({ scene: alone(feeder), camera: eye, material: feeder.material, output: "small" });
        }
        return (this._warmList = list);
    },
    /** A 1x1 target of each kind of output: a picture of its own (linear), or one written as the pass is. */
    standIn(output) {
        const held = this._standIns || (this._standIns = {});
        if (!held[output]) {
            const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
            held[output] = output === "pass" && Reactor3D.sharePassOutput ? Reactor3D.sharePassOutput(target) : target;
        }
        return held[output];
    },
    /**
     * `split`: the pass's light (Reactor3D.HalfLight), when drawn: its small
     * light's alpha is each texel's distance, and the haze is filtered up
     * from the samples on each pixel's own surface, so it stays crisp at a
     * silhouette in front of it.
     */
    draw(renderer, target, camera, list, split, scene) {
        if (!this.ready(renderer)) return;
        if (Reactor3D.Quality && Reactor3D.Quality.haze && !Reactor3D.Quality.haze()) {
            // No haze at this level; the halo, if it is on, still draws (with no depth texture, nothing does).
            if (!list.halo || !target || !target.depthTexture) return;
            const halo = list.halo;
            list = []; list.halo = halo;
        }
        const light = split ? split.light : null;
        // (A halo's feeders alone, with no haze this frame: their group stands in the same light bodies.)
        const group = list.length ? list[0].parent : list.halo.parent;
        let fogRoot = scene || group;
        while (fogRoot && !fogRoot.isScene) fogRoot = fogRoot.parent;
        const mapFog = fogRoot && fogRoot.fog ? fogRoot.fog : null;
        // When HalfLight is inactive and there are only a handful of light glow spheres (no water haze or halo),
        // draw them directly into the pass against hardware depth to skip the 16-tap depth shrink + full-res composite.
        if (this.DIRECT_TINY_HAZE !== false && !light && !list.halo && list.length > 0 && list.length <= 12) {
            let onlyLights = true;
            for (let i = 0; i < list.length; i++) if (list[i].userData && list[i].userData.waterHaze) { onlyLights = false; break; }
            if (onlyLights) {
                // Skip the direct render pass completely when every light glow sphere is outside the camera frustum.
                let anyInView = true;
                if (camera && camera.projectionMatrix && camera.matrixWorldInverse) {
                    const fr = this._frustum || (this._frustum = new THREE.Frustum());
                    const pm = this._projScreen || (this._projScreen = new THREE.Matrix4());
                    const sp = this._sphere || (this._sphere = new THREE.Sphere());
                    pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
                    fr.setFromProjectionMatrix(pm);
                    anyInView = false;
                    for (let i = 0; i < list.length; i++) {
                        const o = list[i];
                        if (!o.geometry) continue;
                        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
                        sp.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
                        if (fr.intersectsSphere(sp)) { anyInView = true; break; }
                    }
                }
                if (!anyInView) return;
                const others = this._others || (this._others = []);
                others.length = 0;
                for (const child of group.children) if (child.visible) { child.visible = false; others.push(child); }
                for (let i = 0; i < list.length; i++) list[i].visible = true;
                const autoClear = renderer.autoClear;
                const ubo = Reactor3D.SceneUniformBlock;
                if (ubo) ubo._skip++;
                try {
                    renderer.setRenderTarget(target);
                    renderer.autoClear = false;
                    if (mapFog) {
                        const fogScene = this._fogScene || (this._fogScene = new THREE.Scene());
                        fogScene.fog = mapFog;
                        fogScene.matrixWorldAutoUpdate = false;
                        group.updateMatrixWorld();
                        fogScene.children.push(group);
                        try { renderer.render(fogScene, camera); } finally { fogScene.children.length = 0; fogScene.fog = null; }
                    } else {
                        renderer.render(group, camera);
                    }
                } finally {
                    if (ubo) ubo._skip--;
                    for (let i = 0; i < list.length; i++) list[i].visible = false;
                    for (let i = 0; i < others.length; i++) others[i].visible = true;
                    others.length = 0;
                    renderer.autoClear = autoClear;
                }
                return;
            }
        }
        const weak = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        const scale = weak ? (this.SCALE_WEAK || 0.25) : this.SCALE;
        const w = Math.max(1, Math.ceil(target.width * scale)), h = Math.max(1, Math.ceil(target.height * scale));
        let half = this._target;
        if (!half || half.width !== w || half.height !== h) {
            if (half) half.dispose();
            half = this._target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
                minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
        }
        this.quad();
        // Only the haze: everything else in the group was drawn with the pass.
        // (One list kept for this, emptied when the draw is done.)
        const others = this._others || (this._others = []);
        others.length = 0;
        for (const child of group.children) if (child.visible) { others.push(child); child.visible = false; }
        for (const mesh of list) mesh.visible = true;
        // The pass's depth at the haze's size: read where each small texel
        // falls, the full-size depth was fetched a texel in sixteen, once per
        // face per cone, and the cache fetched the rest. The light pass keeps
        // each texel's distance already; without it the depth is shrunk here.
        // The halo tests the shrunk depth whatever the light keeps: the
        // farthest of each texel's pixels lets it run over what stands in
        // front of its feeders (the reeds on a bank, whoever stands there),
        // where one pixel's distance stopped it at every blade.
        // The lamps' and spotlights' haze as two draws (Instanced), what is not theirs as before.
        const packed = list.length && this.instanced ? this.Instanced.pack(list, group) : null;
        if (packed) for (const mesh of packed.taken) mesh.visible = false;
        const fromLight = !!(light && light.width === w && light.height === h), shrunk = !fromLight || !!list.halo;
        let depth = this._depth;
        if (shrunk && (!depth || depth.width !== w || depth.height !== h)) {
            if (depth) depth.dispose();
            depth = this._depth = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: false, stencilBuffer: false,
                minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
        }
        const u = this.uniforms();
        u.rrHazeDepth.value = fromLight ? light.texture : depth.texture;
        u.rrHazeDepthPick.value.set(fromLight ? 0 : 1, 0, 0, fromLight ? 1 : 0);
        u.rrHazeDepthScale.value.set(1 / w, 1 / h);
        u.rrHazeDepthOn.value = 1;
        const autoClear = renderer.autoClear, clearColour = renderer.getClearColor(this._clear || (this._clear = new THREE.Color())), clearAlpha = renderer.getClearAlpha();
        const rInfo = renderer.info && renderer.info.render;
        const autoReset = !renderer.info || renderer.info.autoReset !== false;
        const ubo = Reactor3D.SceneUniformBlock;
        if (ubo) ubo._skip++;
        try {
            if (shrunk) {
                const shrink = this.shrinkQuad();
                shrink.material.uniforms.depth.value = target.depthTexture;
                shrink.material.uniforms.rrShrinkStep.value.set(target.width / w, target.height / h);
                shrink.material.uniforms.rrShrinkInverse.value.copy(camera.projectionMatrixInverse);
                renderer.setRenderTarget(depth);
                renderer.render(shrink.scene, shrink.camera);
            }
            if (list.length) {
                renderer.setRenderTarget(half);
                renderer.setClearColor(0x000000, 0);
                renderer.clear(true, false, false);
                renderer.autoClear = false;
                const callsBefore = rInfo ? rInfo.calls : -1;
                if (mapFog) {
                    const fogScene = this._fogScene || (this._fogScene = new THREE.Scene());
                    fogScene.fog = mapFog;
                    fogScene.matrixWorldAutoUpdate = false;
                    group.updateMatrixWorld();
                    fogScene.children.push(group);
                    try { renderer.render(fogScene, camera); } finally { fogScene.children.length = 0; fogScene.fog = null; }
                } else {
                    renderer.render(group, camera);
                }
                if (!rInfo || (autoReset ? rInfo.calls > 0 : rInfo.calls > callsBefore)) {
                    // Bilateral depth-matched upsample works using either HalfLight's alpha depth or our shrunk depth texture
                    // so haze never bleeds chunky blocks across foreground silhouettes on ANY GPU tier.
                    const smallTex = fromLight ? light.texture : (depth ? depth.texture : null);
                    const view = this.matchSurfaces && smallTex && target.depthTexture ? Reactor3D.colourOnly(renderer, target) : null;
                    renderer.setRenderTarget(view || target);
                    const qu = this._quad.material.uniforms, matched = !!view;
                    qu.map.value = half.texture;
                    qu.matched.value = matched ? 1 : 0;
                    qu.small.value = matched ? smallTex : null;
                    if (qu.smallPick) qu.smallPick.value.set(fromLight ? 0 : 1, 0, 0, fromLight ? 1 : 0);
                    qu.depth.value = matched ? target.depthTexture : null;
                    const pi = camera.projectionMatrixInverse.elements;
                    qu.toDistance.value.set(pi[10], pi[14], pi[11], pi[15]);
                    qu.hazeStep.value.set(target.width / w, target.height / h);
                    qu.sameSurface.value = 0.03;
                    qu.plainSpread.value = Reactor3D.HalfLight ? Reactor3D.HalfLight.PLAIN_SPREAD : 0.02;
                    renderer.render(this._quad.scene, this._quad.camera);
                } else {
                    renderer.setRenderTarget(target);
                }
            }
            // The halo of what shines, over the haze: its feeders against the shrunk depth, then laid on the pass.
            if (list.halo) {
                u.rrHazeDepth.value = depth.texture;
                u.rrHazeDepthPick.value.set(1, 0, 0, 0);
                Reactor3D.Halo.draw(renderer, target, camera, list.halo, w, h, mapFog);
            }
        } finally {
            if (ubo) ubo._skip--;
            if (packed) this.Instanced.unpack(packed, group);
            u.rrHazeDepthOn.value = 0;
            u.rrHazeDepth.value = null;
            for (const mesh of list) mesh.visible = false;
            for (const child of others) child.visible = true;
            others.length = 0;
            renderer.autoClear = autoClear;
            renderer.setClearColor(clearColour, clearAlpha);
        }
    }
};

/**
 * The glowing bodies of the lights: a soft sphere at a point light, the cone
 * of a spotlight, and a bright core at either source. Additive, depth-tested
 * and never depth-written, so a wall hides the lamp behind it and two glows
 * pass through each other. Kept in the world's own pass, because they are
 * things standing in the world.
 */
Reactor3D.MapScene.prototype.lightBodies = function() {
    if (this._lightBodies) return this._lightBodies;
    const group = new THREE.Group();
    group.name = "light-bodies";
    if (Reactor3D.StillGroup) Reactor3D.StillGroup.hold(group);
    this._scene.add(group);
    this._scene.userData.rrLightBodies = group;
    this._lightBodyGroup = group;
    const down = new THREE.Vector3(0, -1, 0);
    const aimVector = new THREE.Vector3();
    const glows = [];
    const cores = [];
    const cones = [];
    const beams = [];
    const dots = [];
    const bodies = {
        group, glows, cores, cones, beams, dots,
        place(index, light) {
            // The laser dot: a bright soft disc where a beam lands, drawn a
            // hair back along the beam so the surface it lit does not hide it.
            let dot = dots[index];
            if (light.beam && light.hit && light.hit.facesEye !== false) {
                if (!dot) {
                    dot = new THREE.Sprite(new THREE.SpriteMaterial({
                        map: Reactor3D.roundLightTexture(),
                        blending: THREE.AdditiveBlending,
                        transparent: true,
                        depthWrite: false,
                        depthTest: true,
                        fog: true
                    }));
                    dot.material.onBeforeCompile = Reactor3D.applyAdditiveFog;
                    dot.renderOrder = 14;
                    group.add(dot);
                    dots[index] = dot;
                }
                dot.visible = true;
                dot.position.set(light.hit.x - light.ax * 0.03, light.hit.y - light.ay * 0.03, light.hit.z - light.az * 0.03);
                const dotSize = Math.max(light.width * Reactor3D.BEAM_DOT_SIZE, 0.12);
                dot.scale.set(dotSize, dotSize, 1);
                dot.material.color.setRGB(light.r, light.g, light.b);
                dot.material.opacity = Math.min(1, Reactor3D.VOLUME_GLOW * 1.8 * light.intensity);
            } else if (dot) {
                dot.visible = false;
            }
            let core = cores[index];
            if (!core) {
                core = new THREE.Sprite(new THREE.SpriteMaterial({
                    map: Reactor3D.roundLightTexture(),
                    blending: THREE.AdditiveBlending,
                    transparent: true,
                    depthWrite: false,
                    depthTest: true,
                    fog: true
                }));
                core.material.onBeforeCompile = Reactor3D.applyAdditiveFog;
                core.renderOrder = 13;
                // One of the lamps' own cores: drawn with the others in one draw where that changes nothing (LightCores).
                core.userData.rrLightCore = true;
                core.material.userData.rrLightCore = true;
                group.add(core);
                cores[index] = core;
            }
            core.visible = true;
            core.position.set(light.x, light.y, light.z);
            // A beam's source is a pinpoint, not a ball around the emitter.
            const coreSize = light.beam ? Math.max(light.width * 2, 0.06) : Math.min(light.radius, light.spot ? 0.9 : 0.7);
            core.scale.set(coreSize, coreSize, 1);
            core.material.color.setRGB(light.r, light.g, light.b);
            core.material.opacity = Math.min(1, Reactor3D.VOLUME_GLOW * light.intensity);

            let glow = glows[index];
            if (!glow) {
                glow = new THREE.Mesh(Reactor3D.sphereBodyGeometry(), Reactor3D.lightBodyMaterial());
                glow.material.uniforms.alongFade.value = 0;
                glow.renderOrder = 11;
                group.add(glow);
                glows[index] = glow;
            }
            let cone = cones[index];
            let beamBody = beams[index];
            if (light.beam) {
                glow.visible = false;
                if (cone) cone.visible = false;
                if (!beamBody) {
                    beamBody = new THREE.Mesh(Reactor3D.beamBodyGeometry(), Reactor3D.beamBodyMaterial());
                    beamBody.renderOrder = 12;
                    group.add(beamBody);
                    beams[index] = beamBody;
                }
                beamBody.visible = true;
                beamBody.position.set(light.x, light.y, light.z);
                beamBody.scale.set(light.width * 0.5, light.radius, light.width * 0.5);
                aimVector.set(light.ax, light.ay, light.az).normalize();
                beamBody.quaternion.setFromUnitVectors(down, aimVector);
                beamBody.material.uniforms.colour.value.setRGB(light.r, light.g, light.b);
                beamBody.material.uniforms.strength.value = Reactor3D.VOLUME_GLOW * 1.2 * light.intensity;
            } else if (light.spot) {
                if (beamBody) beamBody.visible = false;
                glow.visible = false;
                if (!cone) {
                    cone = new THREE.Mesh(Reactor3D.coneBodyGeometry(), Reactor3D.lightBodyMaterial());
                    cone.renderOrder = 12;
                    group.add(cone);
                    cones[index] = cone;
                }
                cone.visible = true;
                cone.position.set(light.x, light.y, light.z);
                const spread = Math.tan((Math.min(light.angle, 178) * Math.PI) / 360) * light.radius;
                cone.scale.set(spread, light.radius, spread);
                aimVector.set(light.ax, light.ay, light.az).normalize();
                cone.quaternion.setFromUnitVectors(down, aimVector);
                cone.material.uniforms.colour.value.setRGB(light.r, light.g, light.b);
                cone.material.uniforms.strength.value = Reactor3D.VOLUME_GLOW * 0.5 * light.intensity;
            } else {
                if (cone) cone.visible = false;
                if (beamBody) beamBody.visible = false;
                glow.visible = true;
                glow.position.set(light.x, light.y, light.z);
                // The haze is smaller than the reach: the reach is where the
                // light stops falling on things, not a ball of fog that size.
                // A lamp's haze grows with its reach; a sun's reach is the
                // whole map, and its ball stays a ball in the sky.
                const haze = Math.min(light.radius * 0.45, Reactor3D.LIGHT_HAZE_MAX);
                glow.scale.set(haze, haze, haze);
                glow.material.uniforms.colour.value.setRGB(light.r, light.g, light.b);
                glow.material.uniforms.strength.value = Reactor3D.VOLUME_GLOW * 0.6 * light.intensity;
            }
        },
        trim(count) {
            for (let i = count; i < cores.length; i++) cores[i].visible = false;
            for (let i = count; i < glows.length; i++) glows[i].visible = false;
            for (let i = count; i < cones.length; i++) if (cones[i]) cones[i].visible = false;
            for (let i = count; i < beams.length; i++) if (beams[i]) beams[i].visible = false;
            for (let i = count; i < dots.length; i++) if (dots[i]) dots[i].visible = false;
            // Every update of the lights ends here: whether the cores' one draw stands ready this frame.
            Reactor3D.LightCores.sync(bodies);
        },
        dispose() {
            Reactor3D.LightCores.release(bodies);
            for (const list of [cores, glows, cones, beams, dots]) {
                for (const body of list) {
                    if (!body) continue;
                    if (body.parent) body.parent.remove(body);
                    if (body.material) body.material.dispose();
                }
                list.length = 0;
            }
            if (group.parent) group.parent.remove(group);
        }
    };
    this._lightBodies = bodies;
    return bodies;
};

/** A unit sphere, scaled per light. */
Reactor3D.sphereBodyGeometry = function() {
    if (!this._sphereBody) this._sphereBody = new THREE.SphereGeometry(1, 24, 16);
    return this._sphereBody;
};

/** A unit cylinder starting at the origin and running along -Y; scaled to a beam's width and length. */
Reactor3D.beamBodyGeometry = function() {
    if (!this._beamBody) {
        const tube = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
        tube.translate(0, -0.5, 0);
        this._beamBody = tube;
    }
    return this._beamBody;
};

/** A unit cone with its apex at the origin, opening along -Y; scaled and aimed per light. */
Reactor3D.coneBodyGeometry = function() {
    if (!this._coneBody) {
        const cone = new THREE.ConeGeometry(1, 1, 96, 1, true);
        cone.translate(0, -0.5, 0);
        this._coneBody = cone;
    }
    return this._coneBody;
};

/**
 * The haze of a light's body: brightest where its surface faces the eye and
 * fading to nothing at the silhouette, so a sphere reads as a soft ball and
 * a cone as a beam rather than a solid; a cone also fades along its length,
 * squared, like the falloff of the light it shows. One material per body,
 * since each carries its own colour.
 */
Reactor3D.lightBodyMaterial = function() {
    const haze = this.HalfHaze.uniforms();
    const material = new THREE.ShaderMaterial({
        uniforms: {
            rrHazeDepth: haze.rrHazeDepth, rrHazeDepthScale: haze.rrHazeDepthScale, rrHazeDepthPick: haze.rrHazeDepthPick, rrHazeDepthOn: haze.rrHazeDepthOn,
            colour: { value: new THREE.Color(1, 1, 1) },
            strength: { value: 0.3 },
            // 1 fades the body along -Y, which is a cone's length from its
            // apex; 0 keeps it whole, which is what a sphere wants — with the
            // fade on, its lower half faded to nothing and a big glow read
            // as a half circle.
            alongFade: { value: 1 }
        },
        vertexShader: [
            "varying float vAlong;",
            "varying vec3 vNormalW;",
            "varying vec3 vToEye;",
            "void main() {",
            "\tvAlong = clamp(-position.y, 0.0, 1.0);",
            "\tvec4 world = modelMatrix * vec4(position, 1.0);",
            "\tvNormalW = normalize(mat3(modelMatrix) * normal);",
            "\tvToEye = cameraPosition - world.xyz;",
            "\tgl_Position = projectionMatrix * viewMatrix * world;",
            "}"
        ].join("\n"),
        fragmentShader: this.HalfHaze.shader([
            "uniform vec3 colour;",
            "uniform float strength;",
            "uniform float alongFade;",
            "varying float vAlong;",
            "varying vec3 vNormalW;",
            "varying vec3 vToEye;",
            "void main() {",
            "\tfloat facing = abs(dot(normalize(vNormalW), normalize(vToEye)));",
            "\tfloat soft = pow(facing, 1.6);",
            "\tfloat along = 1.0 - vAlong * alongFade;",
            "\tfloat a = strength * soft * along * along;",
            "\tgl_FragColor = vec4(colour * a, a);",
            "}"
        ].join("\n")),
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        // Both faces contribute additively; one draw retains both surfaces.
        forceSinglePass: true,
        fog: false
    });
    Reactor3D.HalfHaze.enableMapFog(material);
    material.userData.rrHaze = true;
    // One of the lamps' and spotlights' own bodies: drawn with the others in one draw (HalfHaze.Instanced).
    material.userData.rrBodyHaze = true;
    return material;
};

/**
 * The haze of the lamps and spotlights in two draws, one of every sphere and one of every cone, instead of one
 * draw each: the Reactor Room's 22 were 22 draws into the haze's small picture every frame, each a bind and a
 * walk through three's draw (the laptop, i5-1145G7: about 30 microseconds of main thread a draw, 2026-11-08). The
 * same shader as `lightBodyMaterial`, its colour, strength and fade read per body instead of per material, so
 * each body adds what it added alone. `HalfHaze.instanced = false` draws them one by one as before.
 */
Reactor3D.HalfHaze.instanced = true;
Reactor3D.HalfHaze.Instanced = {
    _material: null,
    _meshes: new Map(),
    _matrix: null,
    material() {
        if (this._material) return this._material;
        const haze = Reactor3D.HalfHaze.uniforms();
        const material = new THREE.ShaderMaterial({
            uniforms: { rrHazeDepth: haze.rrHazeDepth, rrHazeDepthScale: haze.rrHazeDepthScale, rrHazeDepthPick: haze.rrHazeDepthPick, rrHazeDepthOn: haze.rrHazeDepthOn },
            vertexShader: [
                "attribute vec3 rrColour;",
                "attribute float rrStrength;",
                "attribute float rrAlongFade;",
                "varying float vAlong;",
                "varying vec3 vNormalW;",
                "varying vec3 vToEye;",
                "varying vec3 vColour;",
                "varying float vStrength;",
                "varying float vFade;",
                "void main() {",
                "\tvAlong = clamp(-position.y, 0.0, 1.0);",
                "\tmat4 placed = modelMatrix * instanceMatrix;",
                "\tvec4 world = placed * vec4(position, 1.0);",
                "\tvNormalW = normalize(mat3(placed) * normal);",
                "\tvToEye = cameraPosition - world.xyz;",
                "\tvColour = rrColour;",
                "\tvStrength = rrStrength;",
                "\tvFade = rrAlongFade;",
                "\tgl_Position = projectionMatrix * viewMatrix * world;",
                "}"
            ].join("\n"),
            fragmentShader: Reactor3D.HalfHaze.shader([
                "varying float vAlong;",
                "varying vec3 vNormalW;",
                "varying vec3 vToEye;",
                "varying vec3 vColour;",
                "varying float vStrength;",
                "varying float vFade;",
                "void main() {",
                "\tfloat facing = abs(dot(normalize(vNormalW), normalize(vToEye)));",
                "\tfloat soft = pow(facing, 1.6);",
                "\tfloat along = 1.0 - vAlong * vFade;",
                "\tfloat a = vStrength * soft * along * along;",
                "\tgl_FragColor = vec4(vColour * a, a);",
                "}"
            ].join("\n")),
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: THREE.DoubleSide,
            forceSinglePass: true,
            fog: false
        });
        Reactor3D.HalfHaze.enableMapFog(material);
        material.userData.rrHaze = true;
        return (this._material = material);
    },
    /** `shape` (a body geometry) with room for `capacity` bodies' colour, strength and fade. */
    geometry(shape, capacity) {
        // Copies, not the shape's own: disposing this geometry deletes its buffers, and the bodies drawn alone keep theirs.
        const geometry = new THREE.BufferGeometry();
        for (const name of ["position", "normal"]) if (shape.attributes[name]) geometry.setAttribute(name, shape.attributes[name].clone());
        if (shape.index) geometry.setIndex(shape.index.clone());
        geometry.setAttribute("rrColour", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
        geometry.setAttribute("rrStrength", new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
        geometry.setAttribute("rrAlongFade", new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
        return geometry;
    },
    /** The instanced mesh drawing `shape`'s bodies, room for `count`. */
    meshFor(shape, count) {
        let mesh = this._meshes.get(shape);
        if (mesh && mesh.instanceMatrix.count >= count) return mesh;
        const capacity = Math.max(8, count * 2);
        if (mesh) { mesh.geometry.dispose(); mesh.dispose(); }
        mesh = new THREE.InstancedMesh(this.geometry(shape, capacity), this.material(), capacity);
        mesh.name = "light-haze";
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.renderOrder = 11;
        this._meshes.set(shape, mesh);
        return mesh;
    },
    /**
     * The bodies of `list` that a lamp's or spotlight's own shape and material draw, into the instanced meshes,
     * which join `group` until `unpack`; null when there are none. `taken` lists the bodies they stand for.
     */
    pack(list, group) {
        const sphere = Reactor3D._sphereBody, cone = Reactor3D._coneBody;
        let spheres = 0, cones = 0;
        for (const mesh of list) {
            if (!this.packable(mesh)) continue;
            if (mesh.geometry === sphere) spheres++; else cones++;
        }
        if (!spheres && !cones) return null;
        // (One record kept: `draw` reads it and hands it to `unpack` before the next is asked for.)
        const packed = this._packed || (this._packed = { taken: [], meshes: [] });
        packed.taken.length = 0; packed.meshes.length = 0;
        // Where the group stands is in each body's world matrix already, and in the instanced mesh's own again.
        group.updateWorldMatrix(true, false);
        const inverse = (this._matrix || (this._matrix = new THREE.Matrix4())).copy(group.matrixWorld).invert();
        const local = this._local || (this._local = new THREE.Matrix4());
        const plain = group.matrixWorld.equals(this._identity || (this._identity = new THREE.Matrix4()));
        for (let which = 0; which < 2; which++) {
            const shape = which ? cone : sphere, wanted = which ? cones : spheres;
            if (!wanted) continue;
            const instanced = this.meshFor(shape, wanted);
            const colour = instanced.geometry.attributes.rrColour, strength = instanced.geometry.attributes.rrStrength, fade = instanced.geometry.attributes.rrAlongFade;
            let n = 0;
            for (const mesh of list) {
                if (mesh.geometry !== shape || !this.packable(mesh)) continue;
                const u = mesh.material.uniforms;
                instanced.setMatrixAt(n, plain ? mesh.matrixWorld : local.multiplyMatrices(inverse, mesh.matrixWorld));
                const c = u.colour.value;
                colour.array[n * 3] = c.r; colour.array[n * 3 + 1] = c.g; colour.array[n * 3 + 2] = c.b;
                strength.array[n] = u.strength.value;
                fade.array[n] = u.alongFade.value;
                packed.taken.push(mesh);
                n++;
            }
            instanced.count = n;
            instanced.instanceMatrix.needsUpdate = true;
            colour.needsUpdate = strength.needsUpdate = fade.needsUpdate = true;
            instanced.visible = true;
            group.add(instanced);
            instanced.updateMatrixWorld(true);
            packed.meshes.push(instanced);
        }
        return packed;
    },
    packable(mesh) {
        const material = mesh.material;
        return !!(mesh.isMesh && !mesh.isInstancedMesh && material && material.userData && material.userData.rrBodyHaze && material.uniforms
            && (mesh.geometry === Reactor3D._sphereBody || mesh.geometry === Reactor3D._coneBody));
    },
    unpack(packed, group) {
        for (const mesh of packed.meshes) { mesh.visible = false; group.remove(mesh); }
    }
};

/**
 * The lamps' cores in one draw. Each core is a sprite of the same round picture with its own colour, strength and
 * size, and three draws each alone: the Demo's first room had 13 in view, 13 draws of two triangles (the laptop,
 * i5-1145G7: 19 to 40 microseconds of main thread a draw). Here one mesh draws them all, each instance a core.
 *
 * The same picture, by these rules:
 * - The shader is three's own sprite shader (`THREE.ShaderLib.sprite`) with four values read per core instead of
 *   per object: where the core stands before the eye (the fourth column of the matrix three would have sent,
 *   multiplied the same way from the same numbers), the two columns its size is measured from, and its colour and
 *   strength. Nothing else of the shader changes; a three whose sprite shader no longer holds the lines replaced
 *   leaves the cores to their own draws (`enabled` goes false).
 * - The cores are added into an 8-bit picture, where the order of two additions can change a rounding: the mesh
 *   draws them in the order three would have (farthest first, then by id).
 * - Nothing else may stand between them in three's order. `take` reads the scene's walk: any other thing drawn at
 *   the cores' render order (a map's tiles over the characters on their fourth layer, a neighbouring map's cores)
 *   and the cores draw themselves that frame, as before.
 * - The cores stay in the tree and are placed as before (`lightBodies().place`); only the pass's own draw
 *   (`Viewport.renderInto`) takes them, hidden for that draw and shown again after it. Every other draw of the
 *   scene (a reflection, a capture, an editor view that does not go through the pass) finds them as they were.
 * - A core that is not exactly as `place` made it (`fits`) keeps every core in its own draw.
 * - The mesh's program is built before it stands in for anything: its first draws are of no cores (`primed`),
 *   through ShaderWarmup like any new material, the cores drawing themselves meanwhile.
 * `LightCores.enabled = false` draws each core alone again, from the next frame.
 */
Reactor3D.LightCores = {
    enabled: true,
    /** Cores one mesh holds: more than this in view and each draws itself. */
    CAPACITY: 32,
    /** Fewer than this and each draws itself. */
    MIN: 2,
    /** The cores' render order (`lightBodies().place`). */
    ORDER: 13,
    /** Frames the cores were drawn as one, and frames they could not be (something else at their order, a core changed). */
    merged: 0,
    refused: 0,
    /** Three's sprite shader, reading a core's values by instance; null (and `enabled` false) when it cannot be made. */
    shaders() {
        if (this._shaders !== undefined) return this._shaders;
        this._shaders = null;
        try {
            const lib = THREE.ShaderLib.sprite, n = this.CAPACITY;
            const swap = (source, from, to) => { if (source.split(from).length !== 2) throw new Error("the sprite shader changed: " + from); return source.replace(from, to); };
            let vertex = swap(lib.vertexShader, "vec4 mvPosition = modelViewMatrix[ 3 ];",
                "int rrCoreAt = int( rrCore );\n\tvRrCoreTint = rrCoreTint[ rrCoreAt ];\n\tvec4 mvPosition = rrCoreEye[ rrCoreAt ];");
            vertex = swap(vertex, "vec2 scale = vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) );",
                "vec2 scale = vec2( length( rrCoreX[ rrCoreAt ] ), length( rrCoreY[ rrCoreAt ] ) );");
            vertex = "attribute float rrCore;\nuniform vec4 rrCoreEye[ " + n + " ];\nuniform vec3 rrCoreX[ " + n + " ];\nuniform vec3 rrCoreY[ " + n + " ];\nuniform vec4 rrCoreTint[ " + n + " ];\nflat varying vec4 vRrCoreTint;\n" + vertex;
            const shader = { fragmentShader: "flat varying vec4 vRrCoreTint;\n" + swap(lib.fragmentShader, "vec4 diffuseColor = vec4( diffuse, opacity );", "vec4 diffuseColor = vRrCoreTint;") };
            Reactor3D.applyAdditiveFog(shader);
            const fragment = shader.fragmentShader;
            this._shaders = { vertex, fragment };
        } catch (error) {
            console.warn("Reactor3D.LightCores", error);
            this.enabled = false;
        }
        return this._shaders;
    },
    /** The mesh that draws `bodies`' cores, made once; null when it cannot be. */
    make(bodies) {
        const shaders = this.shaders();
        if (!shaders) return null;
        const n = this.CAPACITY, map = Reactor3D.roundLightTexture();
        const uniforms = THREE.UniformsUtils.clone(THREE.ShaderLib.sprite.uniforms);
        uniforms.map.value = map;
        uniforms.rrCoreEye = { value: new Float32Array(n * 4) };
        uniforms.rrCoreX = { value: new Float32Array(n * 3) };
        uniforms.rrCoreY = { value: new Float32Array(n * 3) };
        uniforms.rrCoreTint = { value: new Float32Array(n * 4) };
        // A core's material, setting for setting (`fits` holds each core to the same).
        const material = new THREE.ShaderMaterial({ uniforms, vertexShader: shaders.vertex, fragmentShader: shaders.fragment,
            blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: true, fog: true });
        // What three reads off a sprite's material to build its program: the picture, and that a core shrinks with distance.
        material.map = map;
        material.sizeAttenuation = true;
        material.userData.rrLightCores = true;
        material.visible = false;
        // A sprite's own square (three's Sprite), and which core each instance is.
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        const which = new Float32Array(n);
        for (let i = 0; i < n; i++) which[i] = i;
        geometry.setAttribute("rrCore", new THREE.InstancedBufferAttribute(which, 1));
        geometry.instanceCount = 0;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = "light-cores";
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = this.ORDER;
        mesh.visible = false;
        const record = { bodies, group: bodies.group, mesh, material, geometry, taken: [], order: [], depths: [], primed: false, drawn: false, standing: false };
        mesh.userData.rrLightCores = record;
        mesh.onBeforeRender = this._before || (this._before = function(renderer, scene, camera) {
            const record = this.userData.rrLightCores;
            try { Reactor3D.LightCores.fill(record, camera); }
            catch (error) { console.warn("Reactor3D.LightCores", error); Reactor3D.LightCores.enabled = false; record.geometry.instanceCount = 0; }
        });
        bodies.group.add(mesh);
        bodies.group.userData.rrLightCores = record;
        bodies.coresMesh = record;
        return record;
    },
    /** After the lights are placed: the mesh stands in the tree (drawing nothing yet) while there are cores for it. */
    sync(bodies) {
        let record = bodies.coresMesh || null;
        let shown = 0;
        if (this.enabled) for (const core of bodies.cores) if (core && core.visible) shown++;
        const wanted = this.enabled && shown >= this.MIN && shown <= this.CAPACITY;
        if (wanted && !record) {
            try { record = this.make(bodies); }
            catch (error) { console.warn("Reactor3D.LightCores", error); this.enabled = false; record = null; }
        }
        if (record) record.mesh.visible = !!(wanted && this.enabled);
    },
    release(bodies) {
        const record = bodies.coresMesh;
        if (!record) return;
        bodies.coresMesh = null;
        if (record.group.userData.rrLightCores === record) record.group.userData.rrLightCores = null;
        if (record.mesh.parent) record.mesh.parent.remove(record.mesh);
        record.geometry.dispose();
        record.material.dispose();
        record.taken.length = 0;
    },
    /** Whether `core` is drawn exactly as `place` made it, so the mesh's one material and shader draw the same. */
    fits(core, record) {
        const m = core.material, mesh = record.mesh, base = THREE.Object3D.prototype;
        return !!(core.isSprite && core.parent === record.group && core.renderOrder === this.ORDER && core.userData.rrLightCore
            && m && m.isSpriteMaterial && m.userData.rrLightCore && m.visible && m.map === record.material.map && !m.alphaMap
            && m.rotation === 0 && m.sizeAttenuation === true && m.alphaTest === 0 && m.transparent === true && m.blending === THREE.AdditiveBlending
            && m.depthWrite === false && m.depthTest === true && m.fog === true && m.toneMapped === true && m.premultipliedAlpha === false
            && m.side === THREE.FrontSide && m.colorWrite === true && !m.clippingPlanes && !m.alphaHash
            && m.onBeforeCompile === Reactor3D.applyAdditiveFog
            && core.center.x === 0.5 && core.center.y === 0.5 && core.layers.mask === mesh.layers.mask
            && core.onBeforeRender === base.onBeforeRender && core.onAfterRender === base.onAfterRender);
    },
    /**
     * Before the pass's draw of `scene`: the record of the cores the mesh draws in this draw (to hand `restore`),
     * or null when each draws itself.
     */
    take(renderer, scene, camera) {
        try { return this.taken(renderer, scene, camera); }
        catch (error) {
            // Whatever went wrong, the cores draw themselves from here on.
            console.warn("Reactor3D.LightCores", error);
            this.enabled = false;
            const record = scene && scene.userData && scene.userData.rrLightBodies && scene.userData.rrLightBodies.userData.rrLightCores;
            if (record) { for (const core of record.bodies.cores) if (core && core.userData.rrLightCoreTaken) core.visible = true; record.taken.length = 0; record.material.visible = false; record.standing = false; record.mesh.visible = false; }
            return null;
        }
    },
    taken(renderer, scene, camera) {
        if (!this.enabled || !scene || !scene.userData || !camera || camera.isArrayCamera || !renderer || renderer.sortObjects === false) return null;
        const group = scene.userData.rrLightBodies;
        if (!group || !group.visible || group.parent !== scene || group.renderOrder !== 0 || scene.visible === false) return null;
        const record = group.userData.rrLightCores;
        if (!record || record.standing || !record.mesh.visible || record.mesh.parent !== group || record.mesh.renderOrder !== this.ORDER) return null;
        const taken = record.taken;
        taken.length = 0;
        for (const core of record.bodies.cores) {
            if (!core || !core.visible) continue;
            if (!this.fits(core, record)) { taken.length = 0; this.refused++; return null; }
            taken.push(core);
        }
        if (taken.length < this.MIN || taken.length > this.CAPACITY) { taken.length = 0; return null; }
        // Anything else three would sort among the cores (cached per scene structure so SceneWalk.LAZY_HOLD isn't defeated every pass).
        const cg = scene._rrModelsGroup || (scene._rrModelsGroup = scene.getObjectByName("character-models"));
        let childSig = 0;
        for (let i = 0; i < scene.children.length; i++) {
            const c = scene.children[i];
            childSig = (childSig * 31 + (c.id | 0) * (c.visible ? 1 : 3)) | 0;
        }
        const foreignSig = childSig ^ (scene.children.length + (group.children.length << 10) + ((cg ? cg.children.length : 0) << 18));
        if (record._foreignScene !== scene || record._foreignSig !== foreignSig || (record._foreignSkip || 0) <= 0) {
            this._foreign = false; this._group = group; this._mesh = record.mesh;
            Reactor3D.SceneWalk.each(scene, this._look || (this._look = object => {
                if (object.renderOrder !== Reactor3D.LightCores.ORDER || object === Reactor3D.LightCores._mesh) return false;
                if (object.parent === Reactor3D.LightCores._group && object.userData.rrLightCore) return false;
                if (object.isMesh || object.isSprite || object.isLine || object.isPoints) Reactor3D.LightCores._foreign = true;
                return false;
            }));
            this._group = null; this._mesh = null;
            record._foreignScene = scene;
            record._foreignSig = foreignSig;
            record._foreignVal = this._foreign;
            record._foreignSkip = this._foreign ? 0 : 120;
        } else {
            record._foreignSkip--;
            this._foreign = !!record._foreignVal;
        }
        if (this._foreign) { taken.length = 0; this.refused++; return null; }
        record.drawn = false;
        record.standing = true;
        record.material.visible = true;
        if (!record.primed) {
            // Its program first: drawn with no cores, which draw themselves this frame.
            taken.length = 0;
            record.geometry.instanceCount = 0;
            return record;
        }
        for (let i = 0; i < taken.length; i++) { taken[i].userData.rrLightCoreTaken = true; taken[i].visible = false; }
        this.merged++;
        return record;
    },
    /** After the pass's draw. */
    restore(renderer, record) {
        const taken = record.taken;
        for (let i = 0; i < taken.length; i++) { taken[i].visible = true; taken[i].userData.rrLightCoreTaken = false; }
        record.material.visible = false;
        record.standing = false;
        record.geometry.instanceCount = 0;
        if (!taken.length) {
            // Drawn once with no cores: the program is there, and is asked once whether it linked.
            if (record.drawn && !record.primed) {
                if (this.linked(renderer, record)) record.primed = true;
                else if (record.failed) { console.warn("Reactor3D.LightCores: the cores' shader did not link; each core draws itself."); this.enabled = false; }
            }
        } else if (!record.drawn) {
            // The mesh sat out of a draw it had taken the cores for: its program is asked for again first.
            record.primed = false;
        }
        taken.length = 0;
    },
    /** Whether the mesh's program is built and linked; `record.failed` once it is known not to link. */
    linked(renderer, record) {
        try {
            const props = renderer.properties.get(record.material), program = props && props.currentProgram;
            if (!program || !program.program) return false;
            if (typeof program.isReady === "function" && !program.isReady()) return false;
            const gl = renderer.getContext();
            if (gl.getProgramParameter(program.program, gl.LINK_STATUS)) return true;
            record.failed = true;
            return false;
        } catch (error) { return false; }
    },
    /** As the mesh is drawn: each taken core's values for this camera, in three's order. */
    fill(record, camera) {
        record.drawn = true;
        const taken = record.taken, count = taken.length;
        record.geometry.instanceCount = count;
        if (!count) return;
        const order = record.order, depths = record.depths;
        const screen = this._screen || (this._screen = new THREE.Matrix4()), at = this._at || (this._at = new THREE.Vector3());
        // three's own depth for a sprite (WebGLRenderer.projectObject) and its order for see-through things.
        screen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        for (let i = 0; i < count; i++) {
            const z = at.setFromMatrixPosition(taken[i].matrixWorld).applyMatrix4(screen).z, id = taken[i].id;
            let k = i;
            while (k > 0 && (depths[k - 1] < z || (depths[k - 1] === z && order[k - 1].id > id))) { depths[k] = depths[k - 1]; order[k] = order[k - 1]; k--; }
            depths[k] = z; order[k] = taken[i];
        }
        const u = record.material.uniforms, eye = u.rrCoreEye.value, xs = u.rrCoreX.value, ys = u.rrCoreY.value, tint = u.rrCoreTint.value;
        const view = this._view || (this._view = new THREE.Matrix4());
        for (let i = 0; i < count; i++) {
            const core = order[i], w = core.matrixWorld.elements, e = view.multiplyMatrices(camera.matrixWorldInverse, core.matrixWorld).elements;
            eye[i * 4] = e[12]; eye[i * 4 + 1] = e[13]; eye[i * 4 + 2] = e[14]; eye[i * 4 + 3] = e[15];
            xs[i * 3] = w[0]; xs[i * 3 + 1] = w[1]; xs[i * 3 + 2] = w[2];
            ys[i * 3] = w[4]; ys[i * 3 + 1] = w[5]; ys[i * 3 + 2] = w[6];
            const m = core.material, c = m.color;
            tint[i * 4] = c.r; tint[i * 4 + 1] = c.g; tint[i * 4 + 2] = c.b; tint[i * 4 + 3] = m.opacity;
            order[i] = null;
        }
        const map = record.material.map;
        if (map.matrixAutoUpdate === true) map.updateMatrix();
        u.mapTransform.value.copy(map.matrix);
        record.material.uniformsNeedUpdate = true;
    }
};

/**
 * The body of a beam. The sphere and cone material fades to nothing at the
 * silhouette, which reads as a soft ball or a glow cone — and makes a long
 * thin cylinder vanish whenever it is seen along its length, since every
 * side normal is then square to the eye. A laser keeps a floor of
 * brightness at any angle, softens only mildly at its edge, and fades
 * linearly along its length like the light it shows.
 */
Reactor3D.beamBodyMaterial = function() {
    const material = this.lightBodyMaterial();
    material.fragmentShader = this.HalfHaze.shader([
        "uniform vec3 colour;",
        "uniform float strength;",
        "varying float vAlong;",
        "varying vec3 vNormalW;",
        "varying vec3 vToEye;",
        "void main() {",
        "\tfloat facing = abs(dot(normalize(vNormalW), normalize(vToEye)));",
        "\tfloat soft = mix(0.45, 1.0, pow(facing, 0.5));",
        "\tfloat along = 1.0 - vAlong;",
        "\tfloat a = strength * soft * along;",
        "\tgl_FragColor = vec4(colour * a, a);",
        "}"
    ].join("\n"));
    // A beam is a few pixels across: drawn small and filtered up it was a
    // row of soft blocks. It stays in the pass, at full size (HalfHaze.take).
    material.userData.rrBeam = true;
    material.needsUpdate = true;
    return material;
};

Reactor3D.MapScene.prototype.clear = function() {
    if (typeof this.setMapFog === "function") this.setMapFog(null);
    Reactor3D.EffekseerScene?.stopScene(this._scene);
    Reactor3D.CoveredFloor?._scenes.delete(this._scene);
    this._animated = [];
    this._frame = -1;
    this._facade = null;
    // Disposed with the rest below, since it is in `_meshes`; dropped by name
    // so a late-arriving load listener does not attach it to a cleared scene.
    this._parallaxGround = null;
    this._destinationMarker = null;
    // Counted per build: a load listener taken out during one build must not
    // lay its quad into the next.
    this._build = (this._build || 0) + 1;
    for (const mesh of this._pieceMeshes || []) if (mesh.userData.rrSight) Reactor3D.WaterSight.forget(mesh);
    this._pieceMeshes = [];
    this._pieceGhosts = [];
    this._cutCaps = [];
    // Water sheets are not in `_meshes` (their materials are): each rebuilt map kept the old sheets' geometry.
    for (const mesh of this._waterMeshes || []) {
        if (mesh.parent) mesh.parent.remove(mesh);
        if (Reactor3D.WaterSight) Reactor3D.WaterSight.forget(mesh);
        mesh.geometry.dispose();
    }
    this._waterMeshes = [];
    // A river's falls, likewise (their materials are in `_materials` too, freed with the rest).
    for (const mesh of this._waterFalls || []) {
        if (mesh.parent) mesh.parent.remove(mesh);
        mesh.geometry.dispose();
    }
    this._waterFalls = [];
    // The ripple rings sit in the pieces group, which goes with the scene;
    // their shared ring and their materials are let go of here.
    if (this._ripples) {
        for (const ripple of this._ripples.live) this._ripples.free.push(ripple.mesh);
        for (const mesh of this._ripples.free) { if (mesh.parent) mesh.parent.remove(mesh); mesh.material.dispose(); }
        if (this._ripples.geometry) this._ripples.geometry.dispose();
        this._ripples = null;
    }
    this._pieceMaterials = null;
    this._rockChunkCache = null;
    this._pieceGhostMaterials = null;
    this._materialTextures = null;
    if (this._materialDetails && Reactor3D._activeDetails) {
        for (const detail of this._materialDetails.values()) if (detail) Reactor3D._activeDetails.delete(detail);
    }
    this._materialDetails = null;
    // The light pools live in the pass groups rather than in `_meshes`, so
    // they have to be let go of by name or a rebuilt map keeps the old ones.
    for (const kind of Object.keys(this._pools || {})) {
        const pool = this._pools[kind];
        if (pool.mesh.parent) pool.mesh.parent.remove(pool.mesh);
        pool.geometry.dispose();
    }
    this._pools = {};
    if (this._lightBodies) {
        this._lightBodies.dispose();
        this._lightBodies = null;
        this._lightBodyGroup = null;
    }
    for (const mesh of this._meshes) {
        // Meshes live in one of the two pass groups now, so removing them from
        // the scene itself would leave every one of them behind.
        if (mesh.parent) mesh.parent.remove(mesh);
        mesh.geometry.dispose();
    }
    for (const material of this._materials) material.dispose();
    for (const texture of this._textures) texture.dispose();
    this._meshes = [];
    this._materials = [];
    this._textures = [];
};

Reactor3D.MapScene.prototype.destroy = function() {
    // Before clear(), while each caster's parents still lead up to this scene.
    if (Reactor3D.Shadows && Reactor3D.Shadows.forgetScene) Reactor3D.Shadows.forgetScene(this._scene);
    this.clear();
    // The light volume of this map: a 2D map after it has no scene to replace it with.
    const volume = Reactor3D.LightVolume;
    if (volume && volume._scene === this) { try { volume.reset(); } catch (error) { /* a renderer already gone */ } volume._scene = null; }
    this._belowGroup = null;
    this._aboveGroup = null;
    this._lightGroup = null;
    this._scene = null;
};

//-----------------------------------------------------------------------------
// Camera
//
// A pitched view of the grid. The focus point is a map cell, so following the
// player is a matter of handing over its position rather than tracking a
// separate camera object.

/** Pick the nearest horizontal ground surface, including elevated tiles. */
Reactor3D.groundTileFromRay = function(map, origin, direction) {
    if (!map || Math.abs(direction.y) < 1e-8) return null;
    // Shaped ground: the ray is walked until it goes under the land. The flat planes below know nothing of terrain,
    // so a click on a slope picked a cell well past it (ten tiles, five tiles up at the third-person pitch).
    if (Reactor3D.terrainOf && Reactor3D.terrainOf(map) && Reactor3D.terrainHeightAt) {
        const STEP = 0.2, LIMIT = 2400;
        let entered = false;
        for (let i = 0; i < LIMIT; i++) {
            const t = i * STEP, wx = origin.x + direction.x * t, wy = origin.y + direction.y * t, wz = origin.z + direction.z * t;
            const x = Math.floor(wx), y = Math.floor(wz);
            if (x < 0 || y < 0 || x >= map.width || y >= map.height) { if (entered) break; continue; }
            entered = true;
            if (wy <= Reactor3D.elevationAt(map, x, y) + Reactor3D.terrainHeightAt(map, wx, wz)) return { x, y };
        }
        return null;
    }
    // The distinct heights of a map's cells, kept for its elevation array: gathered again on every call, this was
    // 40,000 additions to a set for each pointer move of a tactical battle on a large map.
    const elevation = map.reactor3d?.elevation || null, kept = Reactor3D._groundHeights || (Reactor3D._groundHeights = new WeakMap());
    let heights = elevation && typeof elevation === "object" ? kept.get(elevation) : null;
    if (!heights || heights.count !== elevation.length) {
        heights = new Set([0]);
        for (const height of elevation || []) if (Number.isFinite(height)) heights.add(height);
        if (elevation && typeof elevation === "object") { heights.count = elevation.length; kept.set(elevation, heights); }
    }
    let nearest = Infinity, result = null;
    for (const height of heights) {
        const distance = (height - origin.y) / direction.y;
        if (distance < 0 || distance >= nearest) continue;
        const x = Math.floor(origin.x + direction.x * distance);
        const y = Math.floor(origin.z + direction.z * distance);
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        if (Math.abs(Reactor3D.elevationAt(map, x, y) - height) > 1e-6) continue;
        nearest = distance;
        result = { x, y };
    }
    return result;
};

Reactor3D.screenToGroundTile = function(map, camera, x, y) {
    camera.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(x / Graphics.width * 2 - 1, 1 - y / Graphics.height * 2), camera);
    return Reactor3D.groundTileFromRay(map, raycaster.ray.origin, raycaster.ray.direction);
};

Reactor3D.MapScene.prototype.updateDestination = function(temp, map, frame) {
    if (!temp || !temp.isDestinationValid()) {
        if (this._destinationMarker) this._destinationMarker.visible = false;
        this._destinationStartFrame = frame;
        return;
    }
    if (!this._destinationMarker) {
        const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
            opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
            polygonOffsetUnits: -1, blending: THREE.AdditiveBlending });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
        mesh.rotation.x = -Math.PI / 2;
        this.belowGroup().add(mesh);
        this._meshes.push(mesh);
        this._materials.push(material);
        this._destinationMarker = mesh;
        this._destinationStartFrame = frame;
    }
    const mesh = this._destinationMarker, x = temp.destinationX(), y = temp.destinationY();
    const phase = ((frame - this._destinationStartFrame) % 20) / 20;
    // On the land where it is shaped (the cell's own height alone left the mark under a hill).
    const rise = Reactor3D.terrainHeightAt ? Reactor3D.terrainHeightAt(map, x + 0.5, y + 0.5) : 0;
    mesh.position.set(x + 0.5, Reactor3D.elevationAt(map, x, y) + rise + 0.015, y + 0.5);
    mesh.scale.setScalar(1 + phase);
    mesh.material.opacity = (1 - phase) * 0.5;
    mesh.visible = true;
};

Reactor3D.createCamera = function(settings) {
    const fov = (settings && settings.fov) || 30;
    const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 500);
    return camera;
};

/**
 * How far back the camera sits when a map does not say.
 *
 * Not a constant. It is the distance at which a tile under the focus covers
 * the same pixels it would on a flat map, so the 3D view frames about as much
 * world as the 2D one and a character is drawn at about the size its art was
 * painted at. A fixed 12 was roughly half that: the map arrived at twice its
 * flat size, which showed a quarter of the world, upscaled every sprite, and
 * made every light look twice as big as its author drew it.
 *
 * Derived rather than tuned, so it stays right on a project with a different
 * tile size, resolution or field of view. `distance` in the map's sidecar
 * overrides it for a map that wants a closer or wider look.
 */
Reactor3D.defaultCameraDistance = function(camera) {
    const fov = (((camera && camera.fov) || 30) * Math.PI) / 180;
    const tile = typeof $gameMap !== "undefined" && $gameMap.tileHeight
        ? $gameMap.tileHeight() : 48;
    const height = typeof Graphics !== "undefined" && Graphics.height
        ? Graphics.height : 624;
    const distance = height / (2 * tile * Math.tan(fov / 2));
    return distance > 0 && isFinite(distance) ? distance : 12;
};

/**
 * Point `camera` at a grid position.
 *
 * Pitch is measured from the horizon, so 90 is straight down and the shallow
 * angles HD-2D uses sit around 50-60. Yaw rotates about the focus, which keeps
 * a rotated camera looking at the same cell.
 */
/** The camera's nearest and farthest planes, tiles; the near one moves out with its distance from what it looks at. */
Reactor3D.CAMERA_NEAR = 0.1;
Reactor3D.CAMERA_FAR = 500;
Reactor3D.CAMERA_NEAR_SHARE = 0.02;
/**
 * The depth range for a camera `distance` tiles from what it looks at (0: close, as a shot or a first-person view).
 * The depth buffer's precision is spent by the ratio of the far plane to the near one: held at 0.1 with the Tactical
 * view zoomed out some 300 tiles away, a wall's top a hair under its roof fought it and showed through in stripes
 * (the owner, 2026-11-29). Projection rebuilt only when the range moves by more than a twentieth.
 */
Reactor3D.fitCameraDepth = function(camera, distance, mapData) {
    if (!camera || !camera.isPerspectiveCamera) return;
    const d = Number.isFinite(distance) && distance > 0 ? distance : 0;
    // (As far as the map reaches from corner to corner, on one wider than the usual range.)
    const map = mapData || (typeof $dataMap !== "undefined" ? $dataMap : null), across = map && map.width > 0 ? Math.min(900, Math.hypot(map.width, map.height) * 1.1) : 0;
    const near = Math.max(Reactor3D.CAMERA_NEAR, d * Reactor3D.CAMERA_NEAR_SHARE), far = Math.max(Reactor3D.CAMERA_FAR, d * 1.6, across);
    if (Math.abs(camera.near - near) <= near * 0.05 && Math.abs(camera.far - far) <= far * 0.05) return;
    camera.near = near; camera.far = far;
    camera.updateProjectionMatrix();
};

Reactor3D.aimCamera = function(camera, focus, settings) {
    if (!camera) return;
    const opts = settings || {};
    const pitch = ((opts.pitch ?? 55) * Math.PI) / 180;
    const yaw = ((opts.yaw || 0) * Math.PI) / 180;
    const distance = opts.distance || Reactor3D.defaultCameraDistance(camera);

    // Cell centres, so the camera does not sit on a tile corner.
    const cx = focus.x + 0.5;
    const cy = focus.y || 0;
    const cz = focus.z + 0.5;

    camera.position.set(
        cx - Math.sin(yaw) * Math.cos(pitch) * distance,
        cy + Math.sin(pitch) * distance,
        cz + Math.cos(yaw) * Math.cos(pitch) * distance
    );
    camera.lookAt(cx, cy, cz);
    camera.updateMatrixWorld();
};

/**
 * Where a world position lands on the game canvas.
 *
 * Characters stay ordinary PIXI sprites drawn over the 3D ground — which is the
 * HD-2D look, and keeps every plugin that touches Sprite_Character working — so
 * their screen positions come from projecting through the same camera rather
 * than from the 2D scroll.
 */
Reactor3D.projectToScreen = function(camera, x, y, z, out) {
    if (!camera || !THREE.Vector3) return null;
    // Once per sprite per frame; a scratch vector, not a fresh one, and a
    // caller that runs every frame passes the record it wants filled.
    const vector = this._projectScratch || (this._projectScratch = new THREE.Vector3());
    vector.set(x, y, z);
    // In the camera's own frame first: it looks down -z, so anything at or
    // past its own plane is behind it.
    const behind = camera.matrixWorldInverse && camera.projectionMatrix
        ? vector.applyMatrix4(camera.matrixWorldInverse).z > -1e-6 : false;
    if (camera.matrixWorldInverse && camera.projectionMatrix) vector.applyMatrix4(camera.projectionMatrix);
    else vector.project(camera);
    const point = out || {};
    if (behind) {
        // The projection of a point behind the camera is mirrored through
        // the middle of the picture, and whatever was placed by it (a damage
        // number, a hit animation, a label) showed in front, over nothing.
        // It is put well outside the picture instead, on the side the point
        // really lies, so nothing placed there can be seen.
        const reach = Math.max(Math.abs(vector.x), Math.abs(vector.y));
        const far = this.PROJECT_BEHIND;
        const nx = reach > 1e-9 && Number.isFinite(reach) ? -vector.x / reach * far : 0;
        const ny = reach > 1e-9 && Number.isFinite(reach) ? -vector.y / reach * far : -far;
        point.x = (nx * 0.5 + 0.5) * Graphics.width;
        point.y = (-ny * 0.5 + 0.5) * Graphics.height;
        point.visible = false;
        return point;
    }
    point.x = (vector.x * 0.5 + 0.5) * Graphics.width;
    point.y = (-vector.y * 0.5 + 0.5) * Graphics.height;
    // Past the far plane is not seen either.
    point.visible = vector.z < 1;
    return point;
};
/** How far outside the picture a point behind the camera is put, in half-pictures from its middle. */
Reactor3D.PROJECT_BEHIND = 8;

/**
 * How many screen pixels one world tile covers at a given point.
 *
 * A character over a 3D map is still an ordinary 2D sprite, so nothing scales
 * it: without this it is drawn at its flat size wherever it stands, and a
 * figure at the far end of a street is exactly as big as one at your feet —
 * which reads as the map being 3D and the people on it not.
 *
 * Measured rather than derived: project the point and the point one tile above
 * it, and the distance between them on screen is the answer, whatever the
 * camera's field of view and pitch happen to be.
 */
/**
 * How a sprite has to be scaled to stand on the same plane a 3D object does.
 *
 * A declared 3D object is a billboard, and `billboardMaterial` builds its quad
 * on two specific axes: the camera's right axis, and — since `BILLBOARD_TILT`
 * is 0 — world up. It turns to face you as you orbit, but it stays upright.
 *
 * A sprite standing in for one has to occupy exactly that quad, so the two are
 * measured the same way rather than derived separately: project the anchor,
 * the point one unit along each of those axes, and read the screen distances
 * off. The two factors are not the same number — a camera pitched over
 * foreshortens the vertical axis and not the horizontal — which is why a
 * single uniform scale could never make a sprite line up with the standing art
 * beside it. It was drawn at full height against art squashed to about six
 * tenths, and the gap moved as the view moved.
 *
 * Returns null where the question does not apply, leaving the sprite alone.
 */
Reactor3D.standScaleAt = function(camera, x, y, z, wide, tall, out) {
    if (!camera || !THREE.Vector3) return null;

    // The same two axes the billboard shader uses, in world space.
    const right = (this._standRightScratch || (this._standRightScratch = new THREE.Vector3())).set(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = this.billboardUp(camera);

    // Measured across the thing's *own* size, not across one tile and
    // multiplied.
    //
    // Perspective is not linear, so three tiles up is not three times one tile
    // up. Sizing a three-tile sign from a one-tile sample put its top edge
    // twenty pixels off at the near end of a street and fifty-six at the far
    // end — and because the error moves with the camera, the sign crept
    // against the pole it hangs from as you walked up the map. Measuring over
    // the full extent lands the far corner exactly, whatever the height.
    const spanU = wide > 0 ? wide : 1;
    const spanV = tall > 0 ? tall : 1;

    const outs = this._standOuts || (this._standOuts = [{}, {}, {}]);
    const base = this.projectToScreen(camera, x, y, z, outs[0]);
    const across = this.projectToScreen(camera,
        x + right.x * spanU, y + right.y * spanU, z + right.z * spanU, outs[1]);
    const above = this.projectToScreen(camera,
        x + up.x * spanV, y + up.y * spanV, z + up.z * spanV, outs[2]);
    if (!base || !across || !above) return null;

    const tileWidth = typeof $gameMap !== "undefined" && $gameMap.tileWidth
        ? $gameMap.tileWidth() : 48;
    const tileHeight = typeof $gameMap !== "undefined" && $gameMap.tileHeight
        ? $gameMap.tileHeight() : 48;
    if (!(tileWidth > 0) || !(tileHeight > 0)) return null;

    // Straight-line screen distance, not the difference along one screen axis:
    // the world axes only line up with the screen's while the camera's yaw is
    // zero, and a rotated view would otherwise report a sprite as flat.
    const wideOnScreen = Math.hypot(across.x - base.x, across.y - base.y);
    const upX = above.x - base.x;
    const upY = above.y - base.y;
    const tallOnScreen = Math.hypot(upX, upY);
    if (!(wideOnScreen > 0) || !(tallOnScreen > 0)) return null;

    // And the lean — as a shear, not a turn.
    //
    // A world-vertical line converges towards a vanishing point, so standing
    // art tilts: more the taller it is and the further it sits from the
    // screen's centre column. A sprite is axis-aligned and stayed bolt
    // upright, which put the top of a tall sign sideways of where it belonged
    // by an amount that swung about as the camera moved.
    //
    // Turning the sprite is the wrong correction, because it tilts *both*
    // axes. A standing billboard's bottom edge runs along the camera's right
    // axis, which is perpendicular to the view and therefore stays level on
    // screen; only its vertical edges lean. The shape is a parallelogram, and
    // a rotated rectangle is not one — it lifts the ground line the sprite is
    // standing on, so a row of characters looked like it was walking up a
    // slope.
    //
    // A shear about the anchor is exactly a parallelogram: feet level, top
    // displaced. PIXI composes `skew.x` into the y-axis as
    // `(-sin(-skew.x), cos(-skew.x))`, and the sprite's own up is -y, so the
    // angle it wants is the negative of the up-vector's tilt from vertical.
    const skew = -Math.atan2(upX, -upY);
    // `out`: a record the caller keeps (a sprite holds last frame's until it takes it back off).
    const stand = out || {};
    stand.x = wideOnScreen / (spanU * tileWidth);
    stand.y = tallOnScreen / (spanV * tileHeight);
    stand.skew = skew;
    return stand;
};

Reactor3D.screenScaleAt = function(camera, x, y, z) {
    if (!camera || !THREE.Vector3) return 1;
    const tile = typeof $gameMap !== "undefined" && $gameMap.tileHeight
        ? $gameMap.tileHeight() : 48;
    if (!(tile > 0)) return 1;

    // How far along the way the camera is looking, not how far away in a
    // straight line: what a perspective camera divides by is the depth.
    const point = (this._screenScalePt || (this._screenScalePt = new THREE.Vector3())).set(x, y, z);
    const forward = (this._screenScaleFwd || (this._screenScaleFwd = new THREE.Vector3())).set(0, 0, -1).applyQuaternion(camera.quaternion);
    const depth = point.sub(camera.position).dot(forward);
    if (!(depth > 0.001)) return 1;

    // A world unit is this many pixels tall at that depth. The projection of a
    // world-*vertical* segment is the wrong measure, however natural it looks:
    // a pitched camera foreshortens one, and that foreshortening eases with
    // distance at almost exactly the rate perspective shrinks it, so the two
    // cancel and every sprite comes out the same size wherever it stands —
    // which is the map in perspective and the people on it not. A billboard
    // turns to face the camera and is never foreshortened, so its size is the
    // plain perspective divide.
    const fov = (camera.fov || 30) * Math.PI / 180;
    const height = typeof Graphics !== "undefined" ? Graphics.height : 720;
    const pixelsPerTile = height / (2 * depth * Math.tan(fov / 2));
    return pixelsPerTile / tile;
};

//-----------------------------------------------------------------------------
// Scene preparation
//
// three.js is fetched the first time a 3D map is entered, so the scene has to
// wait for it. A failure resolves rather than rejects: the map falls back to the
// 2D tilemap instead of refusing to load.

Reactor3D._prepared = null;

Reactor3D.beginPrepare = function(mapData) {
    if (!this.isMap3D(mapData)) {
        this._prepared = true;
        return;
    }
    if (!this.isSupported()) {
        console.warn(
            `Reactor3D: 3D unavailable (${this.unsupportedReason()}); ` +
            "falling back to the 2D tilemap."
        );
        this._prepared = true;
        return;
    }
    this._prepared = false;
    Promise.all([this.ensureLoaded(), this.loadClassification()]).then(() => {
        this._prepared = true;
    });
};

Reactor3D.isPrepared = function() {
    return this._prepared !== false;
};

/**
 * Let the 3D canvas underneath show through, or cover it again.
 *
 * The two canvases are stacked — 3D at z-index 0, the game canvas at 1 — so
 * PIXI can keep drawing windows, pictures and every plugin sprite over the
 * top. That only works if the game canvas is *transparent* where nothing is
 * drawn, and PIXI clears to opaque black by default: the 3D ground was being
 * rendered correctly and then painted over, every frame, which looks exactly
 * like 3D not working.
 *
 * Written for whichever PIXI is present. v7 and v8 keep it on a background
 * system; v5 and v6 on the renderer itself.
 */
Reactor3D.setGameCanvasTransparent = function(transparent) {
    const renderer = typeof Graphics !== "undefined" && Graphics.app && Graphics.app.renderer;
    if (!renderer) return false;
    const alpha = transparent ? 0 : 1;
    if (renderer.background && "alpha" in renderer.background) {
        renderer.background.alpha = alpha;
        return true;
    }
    if ("backgroundAlpha" in renderer) {
        renderer.backgroundAlpha = alpha;
        return true;
    }
    if ("transparent" in renderer) {
        renderer.transparent = !!transparent;
        return true;
    }
    return false;
};

/** Whether this map should actually be drawn in 3D right now. */
Reactor3D.shouldRender3D = function(mapData) {
    return this.isMap3D(mapData) && this.isLoaded() && this.isSupported();
};

/**
 * Why a map that asked for 3D is not getting it, or null when it is.
 *
 * Every gate between "the note says <3d>" and "the scene is built" could fail
 * quietly and leave an ordinary 2D map on screen, which is indistinguishable
 * from the feature not existing. There is nothing to debug from that, so each
 * gate names itself here and `createReactor3D` prints it once.
 */
Reactor3D.renderBlocker = function(mapData) {
    if (!this.isMap3D(mapData)) {
        return "the map is not marked 3D — its note needs <3d>, and $dataMap.meta['3d'] "
            + "must be set, which DataManager does when it extracts the note";
    }
    if (!this.isSupported()) {
        return `this machine cannot draw it (${this.unsupportedReason()})`;
    }
    if (!this.isLoaded()) {
        if (this._unsupportedReason) return `three.js is not loaded (${this._unsupportedReason})`;
        // Nothing failed, so either the file is not where it should be or the
        // scene asked before the fetch came back. Both are worth naming: the
        // second one looks impossible from the outside, because the file is
        // plainly sitting there.
        return `three.js has not finished loading — expected at ${this.LIB_URL}, relative `
            + "to the game's index.html. If the file is present, the scene built its "
            + "spriteset before the fetch returned";
    }
    return null;
};

//-----------------------------------------------------------------------------
// Camera modes, map defaults and the Change 3D Camera command
//-----------------------------------------------------------------------------

/*
 * A 3D map used to have one camera: the HD-2D shoulder view, pitched 55
 * degrees over the centre of the display. That is still the default. This
 * module makes it one of several modes, lets a map choose its own in Map
 * Properties (`reactor3d.camera` in the sidecar), and adds the Reactor event
 * command "Change 3D Camera" (code 357, plugin "RPGReactor", command
 * "ChangeCamera3D") that moves between them in play, eased over a number of
 * frames.
 *
 * Modes:
 *   fixed        The HD-2D view. Follows the display like the 2D map does, so
 *                Scroll Map, zoom and camera plugins all still work.
 *   topDown      Straight down over the display.
 *   isometric    Pitched 35.26 degrees, turned 45, with a narrow field of view
 *                so the picture is nearly parallel-projected.
 *   thirdPerson  Behind the player, turning with them.
 *   firstPerson  At the player's authored eyes (or fitted model height),
 *                with their 3D body and followers visible.
 *
 * Any mode takes pitch/yaw/distance/fov overrides; a null field means "the
 * mode's own number". The camera state lives on `Game_Map`, so it is saved
 * with the game and reset to the map's default on transfer unless the
 * command asked to keep it across maps (then it lives on `Game_System`).
 */
(function(root) {
    "use strict";

    const PLUGIN_NAME = "RPGReactor";
    const COMMAND = "ChangeCamera3D";
    const WAIT_MODE = "reactorCamera3D";
    const DEG = Math.PI / 180;

    const DEFAULT_MODE = "fixed";
    const MODES = {
        fixed: { pitch: 55, yaw: 0, fov: 30, distance: null, focus: "display" },
        topDown: { pitch: 89, yaw: 0, fov: 30, distance: null, focus: "display" },
        isometric: { pitch: 35.264, yaw: 45, fov: 15, distance: null, focus: "display" },
        thirdPerson: { pitch: 25, yaw: 0, fov: 45, distance: 8, focus: "player", lift: 1 },
        firstPerson: { pitch: 0, yaw: 0, fov: 70, distance: 0, focus: "player", lift: 0.8 }
    };
    const MODE_NAMES = Object.keys(MODES);
    const FOCUS_NAMES = ["auto", "display", "player", "event"];

    const LIMITS = {
        pitch: [-89, 89],
        yaw: [-360, 360],
        distance: [0.5, 1024],
        fov: [5, 150],
        duration: [0, 6000],
        height: [-10, 60],
        turns: [0, 20]
    };
    /*
     * How a commanded change travels (owner, 2026-12-13: cutscene cameras with cinematic moves). Every one ends on
     * the state the command sets; they differ on the way there (`blend`):
     *   ease    Each number eases from where it was to where it goes, the turn by the short way (as before).
     *   cut     At once, whatever the duration.
     *   sweep   Swings round the focus by the short way while it eases, standing out and rising in the middle of
     *           the move, so the camera curves round to the new side rather than sliding there.
     *   orbit   Circles the focus the way `spin` says (1: to the right, yaw rising; -1: to the left) and `turns`
     *           more whole times round first.
     * `easing`: "smooth" (slow in, slow out) or "linear" (an even pace: a slow establishing circle).
     */
    const MOVES = ["ease", "cut", "sweep", "orbit"];

    /** The player's eye above the ground, in tiles, for first person. */
    const EYE_HEIGHT = MODES.firstPerson.lift;
    /** How fast a player-relative camera turns to follow a new facing: the share of the gap closed per update. */
    const TURN_RATE = 0.33;

    /*
     * Mouse look, for the player-relative modes. The camera's yaw and
     * pitch belong to the mouse (pointer lock on the game canvas: click to
     * take it, Escape to give it back), and movement is relative to where
     * the camera faces: W walks away from the camera, S toward it, A and D
     * strafe, diagonals combine. In first person the character turns with
     * the mouse; in third person it faces the way it walks.
     */
    const LOOK_SENSITIVITY = 0.15;   // degrees per pixel
    // Third person may look up past the horizon (the camera dips below the
    // figure) and down from overhead.
    const LOOK_PITCH = { thirdPerson: [-25, 80], firstPerson: [-70, 70] };
    /** How much of the look's pitch the character's head (or body) follows, and its limit. */
    const LOOK_LEAN = 0.6;
    const LOOK_LEAN_LIMIT = 30;
    /*
     * Looking up in third person does not swing the camera under the
     * figure (that is a view from under the floor). The eye stays at the
     * figure's height and slides in over the shoulder while the view
     * pitches up, so you look up from about where the eyes are: at full
     * look-up the camera has given up this much of its distance.
     */
    const LOOK_UP_CLOSE = 0.75;
    const MIN_THIRD_PERSON_DISTANCE = 1.5;
    const look = { yaw: 0, pitch: null, locked: false, seeded: false, lastX: null, lastY: null };
    const held = new Set();
    const KEYS = {
        KeyW: "forward", ArrowUp: "forward", KeyS: "back", ArrowDown: "back",
        KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right",
        // A flying vehicle comes down on Ctrl, or C, as a shooter crouches (it rises on Jump).
        ControlLeft: "descend", ControlRight: "descend", KeyC: "descend",
        // An aircraft flown by its keys rolls on Q and E (reactor_vehicles_drive.js); nothing else reads these.
        KeyQ: "rollLeft", KeyE: "rollRight"
    };

    function isRelativeMode(mode) {
        return mode === "thirdPerson" || mode === "firstPerson";
    }

    /** Start the look from the player's facing, so the camera opens behind them. */
    function seedLook(direction, mode) {
        if (look.seeded) return;
        look.yaw = yawForDirection[direction] || 0;
        look.pitch = null;
        look.seeded = true;
    }

    /** The next view that turns with the look opens behind the player again (a new game, a loaded save). */
    function unseedLook() {
        look.seeded = false;
        look.pitch = null;
    }

    function lookPitch(mode, fallback) {
        const range = LOOK_PITCH[mode] || [-89, 89];
        const value = look.pitch === null ? fallback : look.pitch;
        return Math.max(range[0], Math.min(range[1], value));
    }

    /**
     * How fast the look turns and which way up: the player's own choice when a
     * screen has set one (`look.sensitivity`, `look.invert`), else the project's
     * (`System.json › reactorControls.lookSensitivity`, a multiplier, and `lookInvert`).
     */
    function lookSetting(key, fallback) {
        const name = key === "sensitivity" ? "lookSensitivity" : "lookInvert";
        if (look[key] !== undefined && look[key] !== null) return look[key];
        const own = typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.reactorControls;
        return own && own[name] !== undefined ? own[name] : fallback;
    }

    /** Turn the look by a mouse delta in pixels. */
    function turnLook(dx, dy) {
        const mode = currentState().mode;
        if (!isRelativeMode(mode)) return;
        const speed = LOOK_SENSITIVITY * Math.max(0.1, Math.min(5, Number(lookSetting("sensitivity", 1)) || 1));
        const up = lookSetting("invert", false) ? -1 : 1;
        look.yaw = ((look.yaw + dx * speed) % 360 + 360) % 360;
        const range = LOOK_PITCH[mode] || [-89, 89];
        const base = look.pitch === null ? MODES[mode].pitch : look.pitch;
        look.pitch = Math.max(range[0], Math.min(range[1], base + dy * speed * up));
    }

    /**
     * How near the player likes the third person view: times the distance the map or a command gives it. The mouse
     * wheel changes it a notch at a time, and so do the + and - keys; it is kept with the game's options
     * (`ConfigManager.viewZoom`). `System.json › reactorControls.viewZoom: false` keeps the view as the project set it.
     */
    const VIEW_ZOOM = { least: 0.5, most: 2.5, notch: 1.15, ease: 0.2, saveAfter: 60 };
    const viewZoom = { now: 0, save: 0, keys: 0 };
    const zoomWanted = () => {
        const kept = typeof ConfigManager !== "undefined" && ConfigManager ? Number(ConfigManager.viewZoom) : 1;
        return kept > 0 ? Math.max(VIEW_ZOOM.least, Math.min(VIEW_ZOOM.most, kept)) : 1;
    };
    const zoomAllowed = () => {
        const own = typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.reactorControls;
        return !own || own.viewZoom !== false;
    };

    /** Bring the view `notches` nearer (below 0) or further off (above 0). */
    function zoomView(notches) {
        if (!notches || !zoomAllowed() || typeof ConfigManager === "undefined" || !ConfigManager) return;
        let next = zoomWanted() * Math.pow(VIEW_ZOOM.notch, notches);
        // Past the project's own distance it stops there first, so that is easy to find again.
        if ((zoomWanted() - 1) * (next - 1) < -1e-9 || Math.abs(next - 1) < 0.04) next = 1;
        ConfigManager.viewZoom = Math.max(VIEW_ZOOM.least, Math.min(VIEW_ZOOM.most, next));
        viewZoom.save = VIEW_ZOOM.saveAfter;
    }

    /** The wheel and the keys, a frame of the map in third person: not while a message, a list or a fight by turns has them. */
    function updateViewZoom(state) {
        const keys = viewZoom.keys;
        viewZoom.keys = 0;
        const wheel = typeof TouchInput !== "undefined" ? TouchInput.wheelY : 0;
        if ((wheel || keys) && state.mode === "thirdPerson" && !(typeof $gameMessage !== "undefined" && $gameMessage && $gameMessage.isBusy())
            && typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene.constructor === Scene_Map) {
            zoomView(keys || (wheel > 0 ? 1 : -1));
        }
        const wanted = zoomAllowed() ? zoomWanted() : 1;
        // The first picture of a game opens where the player left it.
        viewZoom.now = viewZoom.now > 0 && Math.abs(wanted - viewZoom.now) > 0.002 ? viewZoom.now + (wanted - viewZoom.now) * VIEW_ZOOM.ease : wanted;
        // Written once the wheel has been still a moment, not at every notch.
        if (viewZoom.save > 0 && --viewZoom.save === 0 && ConfigManager.save) ConfigManager.save();
    }

    /** How far the character leans with the look, in degrees (positive looks down). */
    function lookLean() {
        const mode = currentState().mode;
        if (mode !== "thirdPerson" || look.pitch === null) return 0;
        const delta = (look.pitch - MODES.thirdPerson.pitch) * LOOK_LEAN;
        return Math.max(-LOOK_LEAN_LIMIT, Math.min(LOOK_LEAN_LIMIT, delta));
    }

    function requestLook() {
        const canvas = typeof Graphics !== "undefined" && Graphics._canvas;
        if (!canvas || look.locked || typeof SceneManager === "undefined" || !SceneManager._scene
            || typeof Scene_Map === "undefined" || !(SceneManager._scene instanceof Scene_Map)) return;
        if (canvas.requestPointerLock) {
            try {
                const result = canvas.requestPointerLock();
                if (result && typeof result.catch === "function") result.catch(() => {});
            } catch (error) { /* no gesture yet; unlocked deltas still turn the look */ }
        }
    }

    /** Give the mouse back (the map scene stopping); the release is not the Escape that calls the menu. */
    function releaseLook() {
        held.clear();
        const canvas = typeof Graphics !== "undefined" && Graphics._canvas;
        if (typeof document === "undefined" || !canvas || document.pointerLockElement !== canvas
            || typeof document.exitPointerLock !== "function") return;
        look.suppressMenuUntil = Date.now() + 1500;
        document.exitPointerLock();
    }

    /**
     * Escape releases the pointer lock, and the browser keeps that key
     * press to itself: the game never hears it, so the menu needed a second
     * Escape. Losing the lock with the window still focused is that key
     * press, and is pressed for it (Input.virtualClick), so it goes where the
     * key would: a rider gets off, a message closes, otherwise the menu opens.
     * Losing focus (another window, an overlay) releases the lock too, and
     * its blur can come just after the lock's change, so the press waits a
     * moment (LOCK_RELEASE_WAIT) and a blur or a hidden page in that time
     * calls nothing. Read as the menu at once, every focus loss with the
     * window still counted as focused opened the menu by itself.
     */
    const LOCK_RELEASE_WAIT = 150;
    function lockReleased() {
        // A fullscreen change (F4) drops the lock too; that is not Escape.
        if (Date.now() < (look.suppressMenuUntil || 0)) return;
        // An Escape the page heard itself has already gone to Input: the release is that same press.
        if (Date.now() - (look.escapeAt || 0) < 500) return;
        cancelLockRelease();
        look.releaseTimer = setTimeout(() => {
            look.releaseTimer = 0;
            if (Date.now() < (look.suppressMenuUntil || 0)) return;
            if (typeof document !== "undefined" && ((document.hasFocus && !document.hasFocus()) || document.visibilityState === "hidden")) return;
            const scene = typeof SceneManager !== "undefined" && SceneManager._scene;
            if (!scene || typeof Scene_Map === "undefined" || !(scene instanceof Scene_Map)) return;
            if (!isRelativeMode(currentState().mode)) return;
            held.clear();
            if (typeof Input !== "undefined" && typeof Input.virtualClick === "function") Input.virtualClick("escape");
            else if (typeof scene.isMenuEnabled !== "function" || scene.isMenuEnabled()) scene.menuCalling = true;
        }, LOCK_RELEASE_WAIT);
    }

    /** A lock release waiting to be read as Escape (lockReleased) is dropped: the window lost focus. */
    function cancelLockRelease() {
        if (look.releaseTimer) clearTimeout(look.releaseTimer);
        look.releaseTimer = 0;
    }

    /** The map direction (2/4/6/8, or a diagonal pair) the held keys ask for, relative to the camera. */
    function relativeMove() {
        const forward = (held.has("forward") ? 1 : 0) - (held.has("back") ? 1 : 0);
        const strafe = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
        return moveForView(forward, strafe, look.yaw);
    }

    /** Rotate screen-relative input into the nearest of eight map directions. */
    function moveForView(forward, strafe, yawDegrees) {
        if (!forward && !strafe) return null;
        const yaw = yawDegrees * DEG;
        // Camera yaw 0 looks north (-z on the map, direction 8).
        const fx = Math.sin(yaw), fy = -Math.cos(yaw);
        const rx = Math.cos(yaw), ry = Math.sin(yaw);
        const x = forward * fx + strafe * rx;
        const y = forward * fy + strafe * ry;
        const angle = Math.atan2(y, x) * 180 / Math.PI;   // 0 = east, 90 = south
        const sector = Math.round(angle / 45);
        const table = { 0: [6, 0], 1: [6, 2], 2: [0, 2], 3: [4, 2], 4: [4, 0], "-4": [4, 0], "-3": [4, 8], "-2": [0, 8], "-1": [6, 8] };
        const pair = table[sector] || [0, 0];
        return { horz: pair[0], vert: pair[1] };
    }

    const clamp = (value, range) => Math.max(range[0], Math.min(range[1], value));
    // The states `normalizeState` made: the map's stored state is one, and is not made again for each frame's view.
    const normalized = new WeakSet();

    function numberOrNull(value, range) {
        if (value === null || value === undefined || value === "") return null;
        const number = Number(value);
        if (!Number.isFinite(number)) return null;
        return range ? clamp(number, range) : number;
    }

    function modeName(value) {
        const name = String(value || "").trim();
        if (MODES[name]) return name;
        // Editor labels and older sidecars may spell the mode differently.
        const key = name.toLowerCase().replace(/[\s_-]/g, "");
        for (const mode of MODE_NAMES) {
            if (mode.toLowerCase() === key) return mode;
        }
        if (key === "fixedangle" || key === "hd2d") return "fixed";
        if (key === "top" || key === "topdown") return "topDown";
        if (key === "iso") return "isometric";
        if (key === "third" || key === "3rdperson") return "thirdPerson";
        if (key === "first" || key === "1stperson" || key === "fps") return "firstPerson";
        return DEFAULT_MODE;
    }

    function focusName(value) {
        const name = String(value || "auto").trim().toLowerCase();
        if (name === "this event" || name === "thisevent") return "event";
        return FOCUS_NAMES.indexOf(name) >= 0 ? name : "auto";
    }

    /**
     * A camera state as stored: a mode plus optional overrides.
     *
     * Everything a map's sidecar or a command can say about the camera, in
     * one plain shape, with unknown modes falling back to the default and
     * numbers held to sane ranges so a typo cannot put the camera a thousand
     * tiles away.
     */
    function normalizeState(raw) {
        const source = raw && typeof raw === "object" ? raw : {};
        const normal = {
            mode: modeName(source.mode),
            pitch: numberOrNull(source.pitch, LIMITS.pitch),
            yaw: numberOrNull(source.yaw, LIMITS.yaw),
            distance: numberOrNull(source.distance, LIMITS.distance),
            fov: numberOrNull(source.fov, LIMITS.fov),
            focus: focusName(source.focus),
            eventId: Math.max(0, Math.floor(Number(source.eventId) || 0)),
            // How high above the focus's ground the camera looks, in tiles (a face, not the feet); null: the mode's own.
            height: numberOrNull(source.height, LIMITS.height)
        };
        normalized.add(normal);
        return normal;
    }

    /** True when a stored state says nothing beyond the default view. */
    function isDefaultState(state) {
        const normal = normalizeState(state);
        return normal.mode === DEFAULT_MODE && normal.pitch === null && normal.yaw === null
            && normal.distance === null && normal.fov === null && normal.focus === "auto" && normal.height === null;
    }

    /** The map's own camera, from its sidecar. */
    function mapDefault(mapData) {
        const sidecar = mapData && mapData.reactor3d;
        return normalizeState(sidecar && sidecar.camera);
    }

    /** The command's arguments as the state it sets, plus how to get there. */
    function normalizeArgs(args, context) {
        const source = args && typeof args === "object" ? args : {};
        const state = normalizeState(source);
        if (state.focus === "event") {
            const asked = Number(source.eventId);
            if (!(asked > 0) && context && typeof context.eventId === "function") {
                state.eventId = Math.max(0, Number(context.eventId()) || 0);
            }
        }
        const truthy = value => value === true || value === "true" || value === 1 || value === "1";
        const move = MOVES.indexOf(String(source.move || "")) >= 0 ? String(source.move) : "ease";
        return {
            state: state,
            duration: move === "cut" ? 0 : Math.round(numberOrNull(source.duration, LIMITS.duration) || 0),
            wait: truthy(source.wait),
            keep: truthy(source.keep),
            motion: {
                move: move,
                spin: Number(source.spin) < 0 ? -1 : 1,
                turns: Math.round(numberOrNull(source.turns, LIMITS.turns) || 0),
                easing: source.easing === "linear" ? "linear" : "smooth"
            },
            // The yaw counts from the way the focus faces (0 behind it looking where it looks, 180 at its face),
            // turned into the world's yaw once, when the command runs (`fromFacing`).
            angleFrom: source.angleFrom === "target" ? "target" : "world"
        };
    }

    /** A yaw counted from the way a character faces (`direction`, 2/4/6/8), as the world's yaw. */
    function fromFacing(yaw, direction) {
        const base = yawForDirection[direction] !== undefined ? yawForDirection[direction] : 180;
        let value = (base + (Number(yaw) || 0)) % 360;
        if (value > 180) value -= 360;
        if (value < -180) value += 360;
        return value;
    }

    const yawForDirection = { 8: 0, 2: 180, 4: 270, 6: 90 };

    /** The distance at which a tile under the focus is drawn at its flat size. */
    function frameDistance(fov) {
        const radians = ((fov || 30) * DEG) / 2;
        const tile = typeof $gameMap !== "undefined" && $gameMap && $gameMap.tileHeight
            ? $gameMap.tileHeight() : 48;
        const height = typeof Graphics !== "undefined" && Graphics.height ? Graphics.height : 624;
        const distance = height / (2 * tile * Math.tan(radians));
        return distance > 0 && isFinite(distance) ? distance : 12;
    }

    /**
     * Turn a stored state into the numbers the camera is set from.
     *
     * `context` supplies what only the running map knows: where the display
     * is centred, where the player and events stand and face, and the ground
     * height under each. Pure otherwise, so the editor can preview a map's
     * default camera with a context of its own.
     */
    function resolve(state, context) {
        // (A state whose mode was set by hand since is still read through the mode's name.)
        const normal = normalized.has(state) && MODES[state.mode] ? state : normalizeState(state);
        const defaults = MODES[normal.mode];
        const fov = normal.fov !== null ? normal.fov : defaults.fov;
        const eye = normal.mode === "firstPerson";
        const playerRelative = eye || normal.mode === "thirdPerson";
        const focus = normal.focus === "auto" ? defaults.focus : normal.focus;

        let anchor = null;
        if (focus === "event" && context.eventPosition) anchor = context.eventPosition(normal.eventId);
        if (!anchor && (focus === "player" || focus === "event") && context.playerPosition) {
            anchor = context.playerPosition();
        }
        if (!anchor && context.displayPosition) anchor = context.displayPosition();
        if (!anchor) anchor = { x: 0, y: 0, elevation: 0, direction: 2 };

        const direction = anchor.direction || (context.playerDirection ? context.playerDirection() : 2);
        if (playerRelative) seedLook(direction, normal.mode);
        const baseYaw = playerRelative ? look.yaw : 0;
        const yaw = baseYaw + (normal.yaw !== null ? normal.yaw : defaults.yaw);
        const pitch = playerRelative
            ? lookPitch(normal.mode, normal.pitch !== null ? normal.pitch : defaults.pitch)
            : (normal.pitch !== null ? normal.pitch : defaults.pitch);
        let distance = normal.distance !== null ? normal.distance : defaults.distance;
        // Under a parachute the view stands back far enough to hold it (ReactorVehicles.Combat.eject).
        const chute = normal.mode === "thirdPerson" && focus === "player" && typeof $gamePlayer !== "undefined" && $gamePlayer ? $gamePlayer._rrChute : null;
        if (chute && distance > 0) distance += 6 * chute.spread;
        if (distance === null) distance = frameDistance(fov);
        // The player's own zoom (the game's context has one; the editor's previews show the distance as it was set).
        const own = distance;
        if (normal.mode === "thirdPerson" && focus === "player" && context.zoom) distance *= context.zoom();
        const eyePoint = eye && anchor.eyes;
        const y = eyePoint ? eyePoint.y : (anchor.elevation || 0) + (normal.height !== null && normal.height !== undefined ? normal.height : (defaults.lift || 0));
        if (playerRelative && !eye && pitch < 0) {
            const t = Math.min(1, pitch / (LOOK_PITCH.thirdPerson[0] || -1));
            distance = Math.max(MIN_THIRD_PERSON_DISTANCE, distance * (1 - LOOK_UP_CLOSE * t));
        }
        return {
            // The distance without the player's zoom (`holdZoom`).
            own: own,
            mode: normal.mode,
            eye: eye,
            hidePlayer: eye,
            playerRelative: playerRelative,
            pitch: pitch,
            yaw: yaw,
            distance: distance,
            fov: fov,
            x: eyePoint ? eyePoint.x - 0.5 : anchor.x,
            // Player-relative modes look at the figure, not at its feet.
            y: y,
            z: eyePoint ? eyePoint.z - 0.5 : anchor.y
        };
    }

    function shortestArc(from, to) {
        let delta = (to - from) % 360;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        return delta;
    }

    function easeInOut(t) {
        return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }

    /** The turn from one yaw to another going round the way `spin` says (1: yaw rising), `turns` more whole times. */
    function orbitArc(from, to, spin, turns) {
        const ahead = (((to - from) % 360) + 360) % 360;
        const arc = spin < 0 ? (ahead === 0 ? 0 : ahead - 360) : ahead;
        return arc + (spin < 0 ? -1 : 1) * 360 * (turns || 0);
    }

    /**
     * Where a commanded change stands a share `t` (0 to 1) of the way from `from` to `to`, two resolved views, by
     * its `motion` (MOVES above). The game's camera and the editor's preview of the command both go through here.
     */
    function blend(from, to, t, motion) {
        const m = motion || {};
        const e = m.easing === "linear" ? t : easeInOut(t);
        const next = Object.assign({}, to);
        next.pitch = from.pitch + (to.pitch - from.pitch) * e;
        next.yaw = from.yaw + (m.move === "orbit" ? orbitArc(from.yaw, to.yaw, m.spin, m.turns) : shortestArc(from.yaw, to.yaw)) * e;
        next.distance = from.distance + (to.distance - from.distance) * e;
        next.fov = from.fov + (to.fov - from.fov) * e;
        next.x = from.x + (to.x - from.x) * e;
        next.y = from.y + (to.y - from.y) * e;
        next.z = from.z + (to.z - from.z) * e;
        if (m.move === "sweep") {
            // Out and up through the middle of the swing: it curves round, never through what it circles.
            const arch = Math.sin(Math.PI * e);
            next.distance *= 1 + 0.35 * arch;
            next.pitch = Math.min(LIMITS.pitch[1], next.pitch + 10 * arch);
        }
        return next;
    }

    /**
     * Move `current` towards `target`.
     *
     * A commanded change eases over its frames. A player-relative camera also
     * turns at a fixed rate whenever the player turns, so third and first
     * person swing round rather than snap. Position is never smoothed: the
     * focus is the display or the player, and either already moves smoothly.
     */
    function step(current, target, tween, owned) {
        // `owned`: the target is the caller's to give away (each frame's own, in `update`), so it is not copied.
        if (!current) return owned ? target : Object.assign({}, target);
        const next = owned ? target : Object.assign({}, target);
        if (tween && tween.total > 0 && tween.frames > 0) {
            // Counted down first, so the last frame lands exactly on the target.
            tween.frames--;
            return Object.assign(next, blend(tween.from, target, 1 - tween.frames / tween.total, tween.motion));
        }
        if (target.playerRelative && current.playerRelative && current.mode === target.mode && !look.locked) {
            // Without the mouse, the camera still eases when something else
            // turns the look (a command's yaw); with it, the hand is the ease.
            const delta = shortestArc(current.yaw, target.yaw);
            next.yaw = Math.abs(delta) < 0.05 ? target.yaw : current.yaw + delta * TURN_RATE;
        }
        return next;
    }

    /** Place `camera` from a resolved state. */
    function place(camera, resolved, zoom) {
        if (!camera) return;
        if (camera.fov !== resolved.fov) {
            camera.fov = resolved.fov;
            camera.updateProjectionMatrix();
        }
        const scale = zoom && zoom > 0 ? zoom : 1;
        if (resolved.eye) {
            const yaw = resolved.yaw * DEG;
            const pitch = resolved.pitch * DEG;
            const ex = resolved.x + 0.5;
            const ey = resolved.y;
            const ez = resolved.z + 0.5;
            camera.position.set(ex, ey, ez);
            Reactor3D.fitCameraDepth(camera, 0);
            // The same convention `aimCamera` uses: yaw 0 looks north (-z),
            // pitch above the horizon looks down.
            camera.lookAt(
                ex + Math.sin(yaw) * Math.cos(pitch),
                ey - Math.sin(pitch),
                ez - Math.cos(yaw) * Math.cos(pitch)
            );
            camera.updateMatrixWorld();
            return;
        }
        if (resolved.playerRelative && resolved.pitch < 0) {
            // Over the shoulder, looking up: the eye stays behind the figure
            // at its height and the view pitches up from there, rather than
            // orbiting under the floor to look up at it.
            const yaw = resolved.yaw * DEG;
            const pitch = resolved.pitch * DEG;
            const distance = resolved.distance / scale;
            const ex = resolved.x + 0.5 - Math.sin(yaw) * distance;
            const ey = resolved.y;
            const ez = resolved.z + 0.5 + Math.cos(yaw) * distance;
            camera.position.set(ex, ey, ez);
            Reactor3D.fitCameraDepth(camera, 0);
            camera.lookAt(
                ex + Math.sin(yaw) * Math.cos(pitch),
                ey - Math.sin(pitch),
                ez - Math.cos(yaw) * Math.cos(pitch)
            );
            camera.updateMatrixWorld();
            holdZoom(camera, resolved, scale);
            keepOutOfWalls(camera, resolved);
            return;
        }
        if (Reactor3D.aimCamera) {
            aimFocus.x = resolved.x; aimFocus.y = resolved.y; aimFocus.z = resolved.z;
            aimSettings.pitch = resolved.pitch; aimSettings.yaw = resolved.yaw; aimSettings.distance = resolved.distance / scale;
            Reactor3D.aimCamera(camera, aimFocus, aimSettings);
            holdZoom(camera, resolved, scale);
            keepOutOfWalls(camera, resolved);
            const p = camera.position;
            Reactor3D.fitCameraDepth(camera, Math.hypot(p.x - resolved.x - 0.5, p.y - resolved.y, p.z - resolved.z - 0.5));
        }
    }
    // What `place` hands `aimCamera`, kept: it is asked every frame and keeps neither.
    const aimFocus = { x: 0, y: 0, z: 0 }, aimSettings = { pitch: 0, yaw: 0, distance: 0 };

    /**
     * Zoomed out, the camera goes only as far as the way is open: the part the player added to the project's own
     * distance stops at the first wall, ceiling or bank, so a view from a corridor stays in the corridor. In it comes
     * quickly, and out again slowly.
     */
    const zoomHold = { part: 1, from: { x: 0, y: 0, z: 0 } };
    function holdZoom(camera, resolved, scale) {
        if (!(resolved.distance > resolved.own * 1.01) || !Reactor3D.cameraArm || typeof $dataMap === "undefined" || !$dataMap) { zoomHold.part = 1; return; }
        const from = zoomHold.from, to = camera.position;
        from.x = resolved.x + 0.5; from.y = resolved.y; from.z = resolved.z + 0.5;
        const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
        if (!(length > 0.5)) return;
        const open = Math.min(1, Reactor3D.cameraArm($dataMap, from, to, Math.min(length, resolved.own / scale)) / length);
        zoomHold.part += (open - zoomHold.part) * (open < zoomHold.part ? 0.35 : 0.08);
        if (Math.abs(open - zoomHold.part) < 0.002) zoomHold.part = open;
        if (zoomHold.part >= 1) return;
        to.set(from.x + (to.x - from.x) * zoomHold.part, from.y + (to.y - from.y) * zoomHold.part, from.z + (to.z - from.z) * zoomHold.part);
        camera.updateMatrixWorld();
    }

    // A camera on the player never stands inside a built wall or roof: it
    // comes in along its own line of sight until it is clear.
    function keepOutOfWalls(camera, resolved) {
        if (!resolved.playerRelative && resolved.focus !== "player") return;
        if (typeof $dataMap === "undefined") return;
        const focus = { x: resolved.x + 0.5, y: resolved.y + 1.2, z: resolved.z + 0.5 };
        // Over the roof the player stands on, before anything else moves it.
        const walker = typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
        if (Reactor3D.clearCameraRoof && walker && !resolved.eye) Reactor3D.clearCameraRoof(camera, focus, $dataMap, Number.isFinite(walker._reactorAlt) ? walker._reactorAlt : walker._reactorGround);
        // Nor inside a roof's hollow, wherever the player is.
        if (Reactor3D.clearCameraAttic && !resolved.eye) Reactor3D.clearCameraAttic(camera, focus, $dataMap);
        if (Reactor3D.clearCameraPath) Reactor3D.clearCameraPath(camera, focus, $dataMap);
        if (Reactor3D.clearCameraGround) Reactor3D.clearCameraGround(camera, focus, $dataMap);
        // Under a map that lies over this one, the camera stays under this map's top.
        if (Reactor3D.clearCameraLevel && !resolved.eye) Reactor3D.clearCameraLevel(camera, focus, $dataMap);
    }

    //-------------------------------------------------------------------------
    // The running game

    function elevationAt(x, y) {
        if (!Reactor3D || !Reactor3D.groundHeightAt || typeof $dataMap === "undefined") return 0;
        const near = typeof $gamePlayer !== "undefined" && $gamePlayer ? $gamePlayer._reactorGround : undefined;
        return (Reactor3D.viewGroundAt ? Reactor3D.viewGroundAt($dataMap, x + 0.5, y + 0.5, near) : Reactor3D.groundHeightAt($dataMap, x + 0.5, y + 0.5, near)) || 0;
    }

    function gameContext(spriteset) {
        // One answer each, filled again at every asking: `resolve` reads it at once and keeps nothing of it.
        const display = { x: 0, y: 0, elevation: 0 };
        const player = { x: 0, y: 0, elevation: 0, direction: 2, eyes: null };
        return {
            zoom: () => viewZoom.now || 1,
            displayPosition: () => {
                const focus = spriteset && spriteset.reactor3DCameraFocus ? spriteset.reactor3DCameraFocus() : null;
                display.x = focus ? focus.x : 0;
                display.y = focus ? focus.y : 0;
                display.elevation = elevationAt(display.x, display.y);
                return display;
            },
            playerPosition: () => {
                if (typeof $gamePlayer === "undefined" || !$gamePlayer) return null;
                const x = $gamePlayer._realX, y = $gamePlayer._realY;
                // Where the physics runs, the ground the player stands on is its answer: read again under the
                // player's middle, a diagonal step would take the corner cell it passes for a frame.
                const ground = Number.isFinite($gamePlayer._reactorGround) && Number.isFinite($gamePlayer._reactorAlt) ? $gamePlayer._reactorGround : elevationAt(x, y);
                const elevation = ground + ($gamePlayer._reactorLift || 0) + ($gamePlayer._reactorAir || 0);
                // In an opening to the map under, below this map's ground: the camera stays on the opening
                // (Reactor3D.levelFocus), not down in ground it cannot stand in. The eyes are the body's own.
                player.x = x; player.y = y; player.elevation = Reactor3D.levelFocus ? Reactor3D.levelFocus($dataMap, x, y, elevation) : elevation;
                player.direction = $gamePlayer.direction();
                player.eyes = currentState().mode === "firstPerson" ? playerEyes($gamePlayer, elevation) : null;
                return player;
            },
            playerDirection: () => (typeof $gamePlayer !== "undefined" && $gamePlayer
                ? $gamePlayer.direction() : 2),
            eventPosition: id => {
                if (typeof $gameMap === "undefined" || !$gameMap || !(id > 0)) return null;
                const event = $gameMap.event(id);
                if (!event) return null;
                const x = event._realX, y = event._realY;
                return { x: x, y: y, elevation: elevationAt(x, y), direction: event.direction() };
            }
        };
    }

    /**
     * How far ahead of the middle of its cell the eye stands, along the look, in tiles. `least`: for a body that
     * is not drawn, and the nearest the eye ever comes. `lead`: how far in front of the model's own eyes it stands
     * (a fringe hangs past them). `most`: the farthest a pose may carry it (a lunge, a ladder). `ease`: how fast it
     * comes back in, a frame; it goes out at once. `clear`: the room the near plane needs in front of it, and
     * `corner` what its corners need out to the sides (`spread` degrees off the look), kept from anything built
     * and from the ground. `inside`: how little in front of the model's own eyes the eye may be held (by a wall,
     * by `most`) before the body is taken out of the picture, and `outside`, where it comes back.
     */
    const EYE = { least: 0.15, lead: 0.06, most: 0.7, ease: 0.2, clear: 0.13, corner: 0.18, spread: 51, inside: 0, outside: 0.02 };
    /** Whether the camera has taken a body out of the picture, model and all. */
    const bodyHidden = body => Reactor3D.characterHiddenByCamera(body, true);
    /**
     * Where the eye is. Its height is the model's: authored eye points scale
     * and ride their bone; old models use cached dimensions. Over the ground
     * it stands ahead of the middle of the character's cell along the LOOK,
     * not where the model's head is: the body snaps between four facings as
     * the look turns (and faces its step while it strafes), and an eye that
     * rode the head slid half a tile sideways each time. How far ahead is the
     * model's own measure: as far as its eyes stand from its upright axis in
     * the pose it holds now (a run leans the head well forward), and a little
     * more, so the eye is in front of the face of a body that is drawn, never
     * inside its head. It stops short of a wall the body has run up to; held
     * back behind its own face, the body is not drawn (`playerEyes.inside`).
     * A body the camera has taken out of the picture has no face to clear,
     * and the eye stands close in.
     */
    function playerEyes(character, elevation) {
        const holder = Reactor3D.modelHolderFor(character);
        const object = holder && holder.object;
        if (!object || typeof THREE === "undefined") return null;
        const target = playerEyes.scratch || (playerEyes.scratch = new THREE.Vector3());
        if (!Reactor3D.modelLandmarkWorld(object, "eyes", target)) {
            const size = object.userData.glbSize;
            if (!size || !(size.y > 0)) return null;
            // Unconfigured eyes are near the front of the head. No posed vertex/bounds scan needed.
            target.set(0, size.y * 0.92, (size.z || 0) * 0.45);
            (object.__reactorEyeRoot || object).localToWorld(target);
        }
        // (Asked without this function's own say: a body it hid would otherwise stay hidden.)
        const held = playerEyes.inside;
        playerEyes.inside = false;
        const hidden = bodyHidden(character);
        // The model stands where its character was when it was last placed.
        const ax = Number.isFinite(holder.cameraBaseX) ? holder.cameraBaseX + 0.5 : object.position.x;
        const az = Number.isFinite(holder.cameraBaseZ) ? holder.cameraBaseZ + 0.5 : object.position.z;
        const face = Math.hypot(target.x - ax, target.z - az);
        let ahead = hidden ? EYE.least : Math.max(EYE.least, Math.min(EYE.most, face + EYE.lead));
        // Out at once (a face must never overtake the eye), back in over a few frames.
        const was = holder.eyeAhead;
        holder.eyeAhead = ahead = was > ahead ? Math.max(ahead, was - Math.max(0.004, (was - ahead) * EYE.ease)) : ahead;
        // The camera also runs before this frame's model sync, so compensate
        // for character movement without waiting a frame for the mesh root.
        if (Number.isFinite(holder.cameraBaseY)) target.y += elevation - holder.cameraBaseY;
        const yaw = look.yaw * DEG, sin = Math.sin(yaw), cos = Math.cos(yaw);
        const cx = character._realX + 0.5, cz = character._realY + 0.5;
        // Short of whatever is built or rises ahead, by the room the near plane needs, its corners too (a wall
        // looked along): the picture is never the far side of a wall the body has run up to.
        if (Reactor3D.cameraArm && typeof $dataMap !== "undefined" && $dataMap) {
            const from = playerEyes.from || (playerEyes.from = { x: 0, y: 0, z: 0 }), to = playerEyes.to || (playerEyes.to = { x: 0, y: 0, z: 0 });
            const reach = ahead + EYE.clear;
            from.x = cx; from.y = target.y; from.z = cz;
            to.x = cx + sin * reach; to.y = target.y; to.z = cz - cos * reach;
            ahead = Math.min(ahead, Reactor3D.cameraArm($dataMap, from, to, 0, EYE.clear));
            const spread = EYE.spread * DEG;
            for (let tries = 0; tries < 20 && ahead > 0; tries++) {
                from.x = cx + sin * ahead; from.z = cz - cos * ahead;
                let met = false;
                for (let side = -1; side <= 1 && !met; side += 2) {
                    to.x = from.x + Math.sin(yaw + side * spread) * EYE.corner; to.z = from.z - Math.cos(yaw + side * spread) * EYE.corner;
                    Reactor3D.cameraArm($dataMap, from, to, 0, 0);
                    met = Reactor3D.cameraArmHit;
                }
                if (!met) break;
                ahead = Math.max(0, ahead - 0.04);
            }
        }
        // Held back to its own face or behind it, the eye would look at the fringe and the inside of the head: the
        // body steps out of the picture until the eye is in front of it again.
        playerEyes.inside = !hidden && ahead - face < (held ? EYE.outside : EYE.inside);
        target.x = cx + sin * ahead;
        target.z = cz - cos * ahead;
        return target;
    }

    /** The state in force on the current map. */
    function currentState() {
        if (typeof $gameMap === "undefined" || !$gameMap) return normalizeState(null);
        if (!$gameMap._reactorCamera3d) $gameMap._reactorCamera3d = mapDefault(
            typeof $dataMap !== "undefined" ? $dataMap : null);
        return $gameMap._reactorCamera3d;
    }

    function hidesPlayer() {
        return currentState().mode === "firstPerson";
    }

    /**
     * In first person, the way the look faces as one of the eight directions (8 north, 9, 6 east, 3, 2, 1, 4, 7); null in
     * any other view. The player's model faces it, walking or not (`characterModelDir8`): turned to its steps, a body
     * walking sideways before a mirror showed its side and back to an eye looking straight at the glass, its head
     * swinging round the eye (Mirror Room, owner, 2026-11-25).
     */
    function lookFacing() {
        if (!look.seeded || currentState().mode !== "firstPerson") return null;
        return [8, 9, 6, 3, 2, 1, 4, 7][Math.round((((look.yaw % 360) + 360) % 360) / 45) % 8];
    }

    function isMoving() {
        const tween = typeof $gameMap !== "undefined" && $gameMap && $gameMap._reactorCamera3dTween;
        return !!(tween && tween.frames > 0);
    }

    /**
     * Set the camera for the current map, easing over `duration` frames.
     *
     * The "from" side of the tween is whatever the camera is showing right
     * now, which only the spriteset knows; it is captured on the next update.
     */
    function change(state, duration, keep, motion) {
        if (typeof $gameMap === "undefined" || !$gameMap) return;
        const normal = normalizeState(state);
        $gameMap._reactorCamera3d = normal;
        $gameMap._reactorCamera3dTween = duration > 0
            ? { frames: duration, total: duration, from: null, motion: motion && motion.move !== "ease" || motion && motion.easing === "linear" ? Object.assign({}, motion) : null } : null;
        if (typeof $gameSystem !== "undefined" && $gameSystem) {
            if (keep) $gameSystem._reactorCamera3d = Object.assign({}, normal);
            else delete $gameSystem._reactorCamera3d;
        }
    }

    let snapNext = false;
    /** Snap cameraCurrent directly to target on the next update (used on tunnel/opening angle cuts so there is no swing hitch). */
    function snap() {
        snapNext = true;
        if (typeof $gameMap !== "undefined" && $gameMap) $gameMap._reactorCamera3dTween = null;
    }

    /** Called by `Spriteset_Map.updateReactor3DCamera` each frame. */
    function update(spriteset) {
        const live = spriteset && spriteset._reactor3d;
        if (!live || !live.camera) return false;
        // The mouse is the look's only in a view that turns with it. A view changed to one that does not (a
        // Tactical battle's own, an event's fixed shot) gives the pointer back, so it can point at the map:
        // the pointer and the squares under it showed only once leaving full screen had dropped the lock.
        const state = currentState();
        if (look.locked && !isRelativeMode(state.mode)) { look.locked = false; releaseLook(); }
        updateViewZoom(state);
        // (The context only reads the spriteset and the game's globals: made once for the spriteset.)
        const target = resolve(state, spriteset._reactorCameraContext || (spriteset._reactorCameraContext = gameContext(spriteset)));
        if (snapNext) {
            snapNext = false;
            live.cameraCurrent = Object.assign({}, target);
            const zoom = typeof $gameScreen !== "undefined" && $gameScreen
                && typeof $gameScreen.zoomScale === "function"
                ? Number($gameScreen.zoomScale()) || 1 : 1;
            place(live.camera, live.cameraCurrent, zoom);
            return true;
        }
        const tween = typeof $gameMap !== "undefined" && $gameMap ? $gameMap._reactorCamera3dTween : null;
        if (tween && !tween.from) {
            // A save loaded mid-tween has no current view; start from the target.
            tween.from = live.cameraCurrent ? Object.assign({}, live.cameraCurrent) : Object.assign({}, target);
        }
        const current = step(live.cameraCurrent, target, tween, true);
        if (tween && tween.frames <= 0 && $gameMap) $gameMap._reactorCamera3dTween = null;
        live.cameraCurrent = current;
        const zoom = typeof $gameScreen !== "undefined" && $gameScreen
            && typeof $gameScreen.zoomScale === "function"
            ? Number($gameScreen.zoomScale()) || 1 : 1;
        place(live.camera, current, zoom);
        return true;
    }

    function registerCommands() {
        if (typeof PluginManager === "undefined" || !PluginManager.registerCommand
            || registerCommands.registered) return;
        registerCommands.registered = true;
        PluginManager.registerCommand(PLUGIN_NAME, COMMAND, function(args) {
            const interpreter = this;
            const parsed = normalizeArgs(args, {
                eventId: () => (interpreter.eventId ? interpreter.eventId() : 0)
            });
            // A pitch the command gives is the view's pitch: the angle the mouse left the look at no
            // longer stands in for it (it did from the first mouse move on, in first and third person).
            if (parsed.state && parsed.state.pitch !== null && parsed.state.pitch !== undefined) look.pitch = null;
            // An angle counted from the focus's facing becomes the world's now: the camera keeps it if the focus turns.
            // (Not in Third or First Person: there the yaw turns the view from behind the player, whichever way it faces.)
            if (parsed.angleFrom === "target" && parsed.state.yaw !== null && !isRelativeMode(parsed.state.mode) && typeof $gameMap !== "undefined" && $gameMap) {
                const focus = parsed.state.focus;
                const who = focus === "event" && parsed.state.eventId > 0 ? $gameMap.event(parsed.state.eventId)
                    : (focus === "player" || focus === "event" ? (typeof $gamePlayer !== "undefined" ? $gamePlayer : null) : null);
                if (who && who.direction) parsed.state.yaw = fromFacing(parsed.state.yaw, who.direction());
            }
            change(parsed.state, parsed.duration, parsed.keep, parsed.motion);
            if (parsed.wait && parsed.duration > 0 && interpreter.setWaitMode) {
                interpreter.setWaitMode(WAIT_MODE);
            }
        });
    }

    // Keep event and collision coordinates on the grid, and keep the camera's
    // fractional position through idle frames and physics jumps.
    const firstPersonPositions = new WeakMap();
    const boundary = 0.5;
    // Clearance from a solid cell edge so the first-person eye (EYE.least 0.15 + CAMERA_NEAR 0.10)
    // and player body never clip into walls or peek into adjacent rooms.
    const WALL_INSET = 0.25;
    const wallLimit = boundary - WALL_INSET;
    const CELL_EPS = 1e-4;

    function currentPosition(character) {
        const state = firstPersonPositions.get(character);
        if (state && state.map === $dataMap && state.tileX === character.x &&
            state.tileY === character.y && state.x === character._realX &&
            state.y === character._realY) return state;
        firstPersonPositions.delete(character);
        return null;
    }

    function releasePosition(character) {
        character._rrFirstPersonWalking = false;
        if (!currentPosition(character)) return;
        firstPersonPositions.delete(character);
        character._realX = character.x;
        character._realY = character.y;
    }

    function usesTileMovement(character) {
        return !$dataMap || !Reactor3D.isMap3D($dataMap) || !look.seeded ||
            character.isInVehicle() || character.isMoveRouteForcing() ||
            character.isTransferring() || character.isJumping() ||
            character._reactorOnLadder || character._reactorMantle || character._reactorSwim ||
            Reactor3D.ladderAt?.($dataMap, character.x, character.y) ||
            $gameParty.inBattle() || globalThis.$gameFight?.isHere?.() || $gameMap.isLoopHorizontal() || $gameMap.isLoopVertical();
    }

    function moveFirstPerson() {
        const state = currentPosition(this);
        if (state) state.walking = false;
        this._rrFirstPersonWalking = false;
        if (!this.canMove() || this.isMoving()) return true;

        const forward = Number(held.has("forward")) - Number(held.has("back"));
        const strafe = Number(held.has("right")) - Number(held.has("left"));
        if (!forward && !strafe) {
            if ($gameTemp.isDestinationValid()) releasePosition(this);
            return false;
        }

        $gameTemp.clearDestination();
        const yaw = look.yaw * DEG;
        const distance = Math.min(this.distancePerFrame(), 0.49) / Math.hypot(forward, strafe);
        const oldX = this._realX;
        const oldY = this._realY;
        let x = oldX + distance * (forward * Math.sin(yaw) + strafe * Math.cos(yaw));
        let y = oldY + distance * (strafe * Math.sin(yaw) - forward * Math.cos(yaw));
        const tileX = this.x;
        const tileY = this.y;

        // Detect crossing into the next cell, or pressing against a blocked edge at wallLimit
        // so walls/touch-events/openings/ledges trigger before the camera reaches the wall face.
        const eastBlocked = x > oldX && x >= tileX + wallLimit && !this.canPass(tileX, tileY, 6);
        const westBlocked = x < oldX && x <= tileX - wallLimit && !this.canPass(tileX, tileY, 4);
        const southBlocked = y > oldY && y >= tileY + wallLimit && !this.canPass(tileX, tileY, 2);
        const northBlocked = y < oldY && y <= tileY - wallLimit && !this.canPass(tileX, tileY, 8);
        const horz = eastBlocked || (x > oldX && x >= tileX + boundary) ? 6
            : westBlocked || (x < oldX && x <= tileX - boundary) ? 4 : 0;
        const vert = southBlocked || (y > oldY && y >= tileY + boundary) ? 2
            : northBlocked || (y < oldY && y <= tileY - boundary) ? 8 : 0;
        const crossHorz = horz === 6 && x >= tileX + boundary || horz === 4 && x <= tileX - boundary;
        const crossVert = vert === 2 && y >= tileY + boundary || vert === 8 && y <= tileY - boundary;

        if (crossHorz && crossVert && this.canPassDiagonally(tileX, tileY, horz, vert)) {
            this.moveDiagonally(horz, vert);
        } else {
            if (horz) this.moveStraight(horz);
            const relocated = this.isTransferring() || this._openingPending || this._reactorMantle ||
                this.isJumping() || this._rrOpeningRest > 0 ||
                Math.abs(this.x - tileX) > 1 || Math.abs(this.y - tileY) > 1;
            if (vert && !relocated && this.x === tileX && !$gameMap.isAnyEventStarting()) {
                this.moveStraight(vert);
            }
        }
        // Same-map wall openings relocate synchronously via locate()/jump() without setting
        // isTransferring() or _openingPending: detect relocation and keep the destination coords.
        if (this.isTransferring() || this._openingPending || this._reactorMantle ||
            this.isJumping() || this._rrOpeningRest > 0 ||
            Math.abs(this.x - tileX) > 1 || Math.abs(this.y - tileY) > 1) {
            firstPersonPositions.delete(this);
            this._rrFirstPersonWalking = false;
            return true;
        }

        // Clamp refused axes to wallLimit so the eye and body stay clear of solid walls.
        const maxPos = boundary - CELL_EPS;
        if (horz && this.x === tileX) {
            x = tileX + (horz === 6 ? (eastBlocked ? wallLimit : maxPos) : -(westBlocked ? wallLimit : maxPos));
        } else {
            x = Math.max(this.x - maxPos, Math.min(this.x + maxPos, x));
        }
        if (vert && this.y === tileY) {
            y = tileY + (vert === 2 ? (southBlocked ? wallLimit : maxPos) : -(northBlocked ? wallLimit : maxPos));
        } else {
            y = Math.max(this.y - maxPos, Math.min(this.y + maxPos, y));
        }
        // After crossing a cell boundary, a wall beside the new cell can be closer
        // than the inset even if the player never moved toward it this frame.
        if (this.x !== tileX || this.y !== tileY) {
            if (x > this.x + wallLimit && !this.canPass(this.x, this.y, 6)) x = this.x + wallLimit;
            if (x < this.x - wallLimit && !this.canPass(this.x, this.y, 4)) x = this.x - wallLimit;
            if (y > this.y + wallLimit && !this.canPass(this.x, this.y, 2)) y = this.y + wallLimit;
            if (y < this.y - wallLimit && !this.canPass(this.x, this.y, 8)) y = this.y - wallLimit;
        }
        // Keep Math.floor(_realX + 0.5) === this.x and Math.floor(_realY + 0.5) === this.y.
        this._realX = x;
        this._realY = y;
        const crossed = this.x !== tileX || this.y !== tileY;
        const walking = x !== oldX || y !== oldY;
        if (walking && typeof this.resetStopCount === "function") this.resetStopCount();
        if (crossed && typeof this.refreshBushDepth === "function") this.refreshBushDepth();
        this._rrFirstPersonWalking = walking;
        firstPersonPositions.set(this, {
            map: $dataMap, tileX: this.x, tileY: this.y, x, y, crossed,
            walking, animating: false
        });
        const facing = [8, 6, 2, 4][Math.round(((look.yaw % 360 + 360) % 360) / 90) % 4];
        if (this.direction() !== facing) this.setDirection(facing);
        return true;
    }

    function installHooks() {
        if (typeof Game_Map !== "undefined" && Game_Map.prototype.setup
            && !Game_Map.prototype.setup.__reactorCamera3d) {
            const baseSetup = Game_Map.prototype.setup;
            Game_Map.prototype.setup = function() {
                const result = baseSetup.apply(this, arguments);
                // The map's default, unless a command asked to keep its camera.
                const kept = typeof $gameSystem !== "undefined" && $gameSystem
                    && $gameSystem._reactorCamera3d;
                this._reactorCamera3d = kept ? normalizeState(kept)
                    : mapDefault(typeof $dataMap !== "undefined" ? $dataMap : null);
                this._reactorCamera3dTween = null;
                return result;
            };
            Game_Map.prototype.setup.__reactorCamera3d = true;
        }
        // The look belongs to the game being played: a new game or a loaded save starts it again, where it
        // had kept the direction the mouse left it in the game before. (Not in the map's setup: that runs on
        // every transfer, where the look carries over, and not on a load.)
        if (typeof DataManager !== "undefined") {
            for (const name of ["setupNewGame", "extractSaveContents"]) {
                const base = DataManager[name];
                if (typeof base !== "function" || base.__reactorCamera3d) continue;
                DataManager[name] = function() {
                    const result = base.apply(this, arguments);
                    unseedLook();
                    // A save taken while standing off-center in continuous first-person mode has no
                    // WeakMap entry after reload: re-center fractional offsets within the tile so
                    // reload doesn't slide to center and re-trigger step-on events or encounters.
                    if (name === "extractSaveContents" && typeof $gamePlayer !== "undefined" && $gamePlayer
                        && currentState().mode === "firstPerson"
                        && Math.abs($gamePlayer._realX - $gamePlayer.x) <= 0.5
                        && Math.abs($gamePlayer._realY - $gamePlayer.y) <= 0.5) {
                        $gamePlayer._realX = $gamePlayer.x;
                        $gamePlayer._realY = $gamePlayer.y;
                    }
                    return result;
                };
                DataManager[name].__reactorCamera3d = true;
            }
        }
        if (typeof Game_Map !== "undefined" && !Game_Map.prototype.reactorCamera3D) {
            Game_Map.prototype.reactorCamera3D = function() {
                return currentState();
            };
            Game_Map.prototype.setReactorCamera3D = function(state, duration, keep) {
                change(state, duration || 0, !!keep);
            };
        }
        if (typeof Game_Interpreter !== "undefined" && Game_Interpreter.prototype.updateWaitMode
            && !Game_Interpreter.prototype.updateWaitMode.__reactorCamera3d) {
            const baseUpdateWaitMode = Game_Interpreter.prototype.updateWaitMode;
            Game_Interpreter.prototype.updateWaitMode = function() {
                if (this._waitMode === WAIT_MODE) {
                    // Only a 3D map's view counts the move down: on a 2D map or in a battle the wait
                    // would never end, so the move is dropped there and the event goes on.
                    const counted = typeof SceneManager !== "undefined" && typeof Scene_Map !== "undefined"
                        && SceneManager._scene instanceof Scene_Map && typeof Reactor3D !== "undefined"
                        && typeof $dataMap !== "undefined" && Reactor3D.isMap3D($dataMap) && Reactor3D.isSupported();
                    if (!counted && typeof $gameMap !== "undefined" && $gameMap) $gameMap._reactorCamera3dTween = null;
                    if (isMoving()) return true;
                    this._waitMode = "";
                    return false;
                }
                return baseUpdateWaitMode.apply(this, arguments);
            };
            Game_Interpreter.prototype.updateWaitMode.__reactorCamera3d = true;
        }
        if (typeof Game_Player !== "undefined" && Game_Player.prototype.moveByInput
            && !Game_Player.prototype.moveByInput.__reactorCamera3d) {
            const player = Game_Player.prototype;
            const ownIsMoving = Object.prototype.hasOwnProperty.call(player, "isMoving") ? player.isMoving : null;
            player.isMoving = function() {
                const state = currentPosition(this);
                if (state) return Boolean(state.animating && state.walking);
                return ownIsMoving ? ownIsMoving.call(this) : Game_CharacterBase.prototype.isMoving.call(this);
            };
            const ownUpdateAnimation = Object.prototype.hasOwnProperty.call(player, "updateAnimation") ? player.updateAnimation : null;
            player.updateAnimation = function() {
                const state = currentPosition(this);
                if (state) state.animating = true;
                try {
                    return ownUpdateAnimation
                        ? ownUpdateAnimation.apply(this, arguments)
                        : Game_CharacterBase.prototype.updateAnimation.apply(this, arguments);
                } finally {
                    if (state) state.animating = false;
                }
            };
            const baseUpdateNonmoving = player.updateNonmoving;
            player.updateNonmoving = function(wasMoving, sceneActive) {
                const state = currentPosition(this);
                const crossed = state?.crossed;
                if (state) state.crossed = false;
                return baseUpdateNonmoving.call(this, wasMoving || Boolean(crossed), sceneActive);
            };
            const baseMoveByInput = Game_Player.prototype.moveByInput;
            // Behind or inside the player, the arrows are the player's:
            // up walks forward, down backs up, left and right turn in
            // place. Map-relative arrows made "left" mean west whichever
            // way the camera faced, which is unplayable from the shoulder.
            Game_Player.prototype.moveByInput = function() {
                const state = currentState();
                const live = typeof SceneManager !== "undefined" && SceneManager._scene?._spriteset?._reactor3d;
                if (live && state.mode === "firstPerson" && !usesTileMovement(this)) {
                    if (moveFirstPerson.call(this)) return;
                } else {
                    releasePosition(this);
                }
                const isometric = state.mode === "isometric" && !!live;
                if (!isRelativeMode(state.mode) && !isometric) return baseMoveByInput.apply(this, arguments);
                let move, forward = 0;
                if (isometric) {
                    // Arrows/gamepad and WASD use screen axes, including pairs
                    // of keys. Use the rendered yaw during camera transitions.
                    const dir = typeof Input !== "undefined" ? Input.dir8 || Input.dir4 : 0;
                    forward = Number(held.has("forward") || dir === 7 || dir === 8 || dir === 9) - Number(held.has("back") || dir === 1 || dir === 2 || dir === 3);
                    const strafe = Number(held.has("right") || dir === 3 || dir === 6 || dir === 9) - Number(held.has("left") || dir === 1 || dir === 4 || dir === 7);
                    move = moveForView(forward, strafe, live.cameraCurrent?.yaw ?? state.yaw ?? MODES.isometric.yaw);
                } else { forward = (held.has("forward") ? 1 : 0) - (held.has("back") ? 1 : 0); move = relativeMove(); }
                // Holding a ladder, forward is up and back is down, wherever the camera has been turned to: the keys
                // were turned into map directions by the view, so from the ladder's other side W climbed down
                // (owner, 2026-11-14). At the top, forward steps off as the ladder leads; sideways is as it was. In the
                // air on a ladder's cell, forward takes hold of it (owner, 2026-12-08: a jump to a ladder grabs it).
                const reaching = forward > 0 && !this._reactorOnLadder && typeof ReactorPhysics !== "undefined" && ReactorPhysics.isAirborne && ReactorPhysics.isAirborne(this);
                if (forward && (this._reactorOnLadder || reaching) && Reactor3D.ladderAt && typeof $dataMap !== "undefined" && $dataMap) {
                    const ladder = Reactor3D.ladderAt($dataMap, this.x, this.y);
                    if (ladder) {
                        $gameTemp.clearDestination();
                        if (this.isMoving() || !this.canMove()) return;
                        this.executeMove(forward > 0 ? ladder.dir : 10 - ladder.dir);
                        return;
                    }
                }
                // Ground clicks use map directions; manual movement remains
                // relative to the camera and takes over immediately.
                if (!move && $gameTemp.isDestinationValid()) return baseMoveByInput.apply(this, arguments);
                if (move) $gameTemp.clearDestination();
                if (this.isMoving() || !this.canMove()) return;
                if (!move) {
                    // Standing still in first person, the body turns with the look.
                    if (state.mode === "firstPerson") {
                        const facing = [8, 6, 2, 4][Math.round(((look.yaw % 360) + 360) % 360 / 90) % 4];
                        if (facing !== this.direction()) this.setDirection(facing);
                    }
                    return;
                }
                if (move.horz && move.vert) {
                    if (this.moveDiagonally) this.moveDiagonally(move.horz, move.vert);
                    if (!this.isMovementSucceeded()) this.executeMove(move.vert);
                    if (!this.isMovementSucceeded()) this.executeMove(move.horz);
                } else {
                    this.executeMove(move.horz || move.vert);
                }
            };
            Game_Player.prototype.moveByInput.__reactorCamera3d = true;
        }
        if (typeof Scene_Map !== "undefined" && Scene_Map.prototype.stop
            && !Scene_Map.prototype.stop.__reactorCamera3d) {
            const baseStop = Scene_Map.prototype.stop;
            // A menu, battle or other scene opened while the look holds the
            // mouse would get no cursor: the map gives the mouse back as it
            // stops. A transfer goes on to the next map and keeps it.
            Scene_Map.prototype.stop = function() {
                baseStop.apply(this, arguments);
                const next = typeof SceneManager !== "undefined" ? SceneManager._nextScene : null;
                if (!(next && next instanceof Scene_Map)) releaseLook();
            };
            Scene_Map.prototype.stop.__reactorCamera3d = true;
        }
        if (typeof document !== "undefined" && typeof document.addEventListener === "function"
            && typeof window !== "undefined" && !installHooks.__reactorLookBound) {
            installHooks.__reactorLookBound = true;
            document.addEventListener("keydown", event => {
                if (event.code === "F4" || event.keyCode === 115 || event.code === "F3" || event.keyCode === 114) {
                    look.suppressMenuUntil = Date.now() + 1500;
                    return;
                }
                if (event.code === "Escape" || event.keyCode === 27) look.escapeAt = Date.now();
                // (Left to the project where it has given the key a use of its own.)
                const nearer = event.code === "Equal" || event.code === "NumpadAdd", further = event.code === "Minus" || event.code === "NumpadSubtract";
                if ((nearer || further) && !event.ctrlKey && !event.metaKey && typeof Input !== "undefined" && !Input.keyMapper[event.keyCode]) viewZoom.keys = nearer ? -1 : 1;
                const key = KEYS[event.code];
                if (!key) return;
                held.add(key);
                if (isRelativeMode(currentState().mode)) {
                    event.preventDefault();
                    // A key is a gesture too: the first step takes the mouse.
                    requestLook();
                }
            });
            document.addEventListener("keyup", event => {
                const key = KEYS[event.code];
                if (key) held.delete(key);
            });
            window.addEventListener("blur", () => { held.clear(); cancelLockRelease(); });
            document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") cancelLockRelease(); });
            // A click on the game takes the mouse in the relative modes;
            // Escape (the browser's own) gives it back.
            document.addEventListener("mousedown", event => {
                if (event.button !== 0 || !isRelativeMode(currentState().mode)) return;
                // Pointer lock clears TouchInput. Pick before taking the mouse
                // so the initial click is retained even if lock arrives first.
                const scene = typeof SceneManager !== "undefined" && SceneManager._scene;
                const clickX = Graphics.pageToCanvasX(event.pageX), clickY = Graphics.pageToCanvasY(event.pageY);
                const menu = scene && scene._menuButton;
                if (menu && menu.isClickEnabled()) {
                    const point = menu.worldTransform.applyInverse({ x: clickX, y: clickY });
                    if (menu.hitTest(point.x, point.y)) return;
                }
                if (scene && typeof Scene_Map !== "undefined" && scene instanceof Scene_Map
                    && scene._spriteset?._reactor3d && scene.isMapTouchOk() && !scene.isAnyButtonPressed()) {
                    scene.onMapTouch(clickX, clickY);
                    scene._reactor3dTouchConsumed = true;
                    scene._touchCount = 0;
                    TouchInput.clear();
                }
                requestLook();
            });
            document.addEventListener("fullscreenchange", () => { look.suppressMenuUntil = Date.now() + 1500; });
            // A refusal (no gesture yet, a platform without it): the look keeps turning by the pointer's own travel.
            document.addEventListener("pointerlockerror", () => { look.refused = Date.now(); });
            document.addEventListener("pointerlockchange", () => {
                const canvas = typeof Graphics !== "undefined" && Graphics._canvas;
                const wasLocked = look.locked;
                look.locked = !!canvas && document.pointerLockElement === canvas;
                // The first deltas after the mouse is taken or given back are the pointer's leap to where it is held: not a turn.
                look.settle = 2;
                look.lastX = look.lastY = null;
                if (typeof TouchInput !== "undefined" && look.locked) TouchInput.clear();
                if (wasLocked && !look.locked && document.hasFocus && document.hasFocus()) lockReleased();
            });
            document.addEventListener("mousemove", event => {
                if (!isRelativeMode(currentState().mode)) {
                    look.lastX = look.lastY = null;
                    return;
                }
                // Locked, the browser hands over raw deltas. Unlocked — before
                // the first click or key — the cursor's own travel turns the
                // look, so moving the mouse works from the first moment.
                if (look.locked) {
                    if (look.settle > 0) { look.settle--; return; }
                    // One event never turns the look more than a quarter of the screen's worth.
                    const most = 240;
                    turnLook(Math.max(-most, Math.min(most, event.movementX)), Math.max(-most, Math.min(most, event.movementY)));
                    return;
                }
                if (look.lastX !== null) turnLook(event.clientX - look.lastX, event.clientY - look.lastY);
                look.lastX = event.clientX;
                look.lastY = event.clientY;
            });
        }
        if (typeof Sprite_Character !== "undefined" && Sprite_Character.prototype.updateVisibility
            && !Sprite_Character.prototype.updateVisibility.__reactorCamera3d) {
            const baseUpdateVisibility = Sprite_Character.prototype.updateVisibility;
            Sprite_Character.prototype.updateVisibility = function() {
                baseUpdateVisibility.apply(this, arguments);
                // A flat player sprite would cover the lens. Followers stay
                // visible, and the player's actual 3D body is drawn separately.
                if (this.visible && hidesPlayer()) {
                    const character = this._character;
                    if (typeof $gamePlayer !== "undefined" && character === $gamePlayer) this.visible = false;
                }
            };
            Sprite_Character.prototype.updateVisibility.__reactorCamera3d = true;
        }
    }

    const api = {
        PLUGIN_NAME: PLUGIN_NAME,
        COMMAND: COMMAND,
        WAIT_MODE: WAIT_MODE,
        DEFAULT_MODE: DEFAULT_MODE,
        MODES: MODES,
        MODE_NAMES: MODE_NAMES,
        FOCUS_NAMES: FOCUS_NAMES,
        LIMITS: LIMITS,
        EYE_HEIGHT: EYE_HEIGHT,
        EYE: EYE,
        VIEW_ZOOM: VIEW_ZOOM,
        zoomView: zoomView,
        modeName: modeName,
        normalizeState: normalizeState,
        isDefaultState: isDefaultState,
        mapDefault: mapDefault,
        normalizeArgs: normalizeArgs,
        resolve: resolve,
        step: step,
        blend: blend,
        orbitArc: orbitArc,
        fromFacing: fromFacing,
        MOVES: MOVES,
        place: place,
        frameDistance: frameDistance,
        playerEyes: playerEyes,
        currentState: currentState,
        look: look,
        held: held,
        lockReleased: lockReleased,
        relativeMove: relativeMove,
        requestLook: requestLook,
        releaseLook: releaseLook,
        moveForView: moveForView,
        turnLook: turnLook,
        lookLean: lookLean,
        lookFacing: lookFacing,
        hidesPlayer: hidesPlayer,
        isMoving: isMoving,
        change: change,
        snap: snap,
        update: update,
        registerCommands: registerCommands,
        installHooks: installHooks
    };

    root.RPGReactorCamera3D = api;
    Reactor3D.Camera = api;
    /**
     * First person hides the player's flat sprite, never its model. A follower standing in the eye's
     * room would fill the view: it is out of sight, sprite or model, and back only once it has stepped
     * clear of the room, so one hovering at the edge does not flicker.
     */
    Reactor3D.EYE_ROOM = 1.2;
    Reactor3D.EYE_ROOM_CLEAR = 1.7;
    const eyeHidden = new WeakSet();
    Reactor3D.characterHiddenByCamera = function(character, model) {
        if (!character || !hidesPlayer()) return false;
        if (typeof $gamePlayer === "undefined" || !$gamePlayer) return false;
        // (Its model too, while the eye is held back inside its head: see playerEyes.)
        if (character === $gamePlayer) return !model || playerEyes.inside === true;
        if (typeof Game_Follower === "undefined" || !(character instanceof Game_Follower)) return false;
        const dx = character._realX - $gamePlayer._realX, dz = character._realY - $gamePlayer._realY;
        const was = eyeHidden.has(character), room = was ? Reactor3D.EYE_ROOM_CLEAR : Reactor3D.EYE_ROOM;
        if (dx * dx + dz * dz < room * room) { if (!was) eyeHidden.add(character); return true; }
        if (was) eyeHidden.delete(character);
        return false;
    };
    registerCommands();
    installHooks();
})(typeof globalThis !== "undefined" ? globalThis : this);

/**
 * Boot / Title-Screen Pre-Loader:
 * Asynchronously loads Three.js and GPU hardware classification while the player is on the title
 * screen (zero GL context interference and zero mismatched FXC shader-pool flooding before `$dataMap`
 * shader features are known), eliminating Three.js script-load latency on first map entry.
 * Only where a 3D map is expected (`expects3D`): a 2D game never downloads it.
 */
Reactor3D.ShaderPrewarm = {
    enabled: true,
    _active: false,
    _done: false,
    begin() {
        if (!this.enabled || this._done || this._active || typeof document === "undefined") return Promise.resolve();
        if (typeof Reactor3D.isSupported === "function" && !Reactor3D.isSupported()) return Promise.resolve();
        this._active = true;
        if (!this._expects) this._expects = this.expects3D().catch(() => false);
        return this._expects.then(expected => {
            // (Left the title meanwhile: the map loads what it needs itself.)
            if (!this._active || this._done) return;
            if (!expected) { this._done = true; this._active = false; return; }
            return Promise.all([Reactor3D.ensureLoaded(), Reactor3D.loadClassification()])
                .then(() => { this._done = true; this._active = false; });
        }).catch(() => { this._active = false; });
    },
    /**
     * Whether the starting map is 3D or, in a game on disk, any map's sidecar says 3D. A "no" costs nothing but the
     * head start: every 3D map, battle and model asks for three.js itself.
     */
    async expects3D() {
        const id = typeof $dataSystem !== "undefined" && $dataSystem ? $dataSystem.startMapId : 0;
        if (id > 0 && Reactor3D.isMap3D(await this.readMap("data/Map" + String(id).padStart(3, "0") + ".json"))) return true;
        if (typeof Utils === "undefined" || !Utils.isNwjs()) return false;
        const fs = require("fs"), path = require("path");
        const folder = path.join(path.dirname(process.mainModule.filename), "data");
        for (const name of await fs.promises.readdir(folder)) {
            if (!/^Map\d+\.r3d\.json$/.test(name)) continue;
            if (/"mode"\s*:\s*"3d"/.test(await fs.promises.readFile(path.join(folder, name), "utf8"))) return true;
        }
        return false;
    },
    readMap(url) {
        return new Promise(resolve => {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", url);
            xhr.overrideMimeType("application/json");
            xhr.onload = () => {
                try { resolve(xhr.status < 400 ? JSON.parse(xhr.responseText) : null); } catch (error) { resolve(null); }
            };
            xhr.onerror = () => resolve(null);
            xhr.send();
        });
    },
    cancel() {
        this._active = false;
    },
    tick() {
        if (!this.enabled || !this._active || this._done) return false;
        if (Reactor3D.isLoaded && Reactor3D.isLoaded()) {
            this._done = true;
            this._active = false;
        }
        return false;
    }
};

if (typeof module !== "undefined" && module.exports) {
    module.exports = Reactor3D;
    // Node alone: the NW.js page boots the extensions from scriptUrls.
    const node = typeof process !== "undefined" && process.versions && process.versions.node && !process.versions.nw;
    if (node) for (const extension of Reactor3D.EXTENSIONS) require("./" + extension.file);
}
