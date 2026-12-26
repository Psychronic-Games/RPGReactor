/**
 * EffekseerGenerator - Forge tool for generating Effekseer particle effects
 * (.efkefc) without the Effekseer editor.
 *
 * Pipeline: recipe knobs → RR_EfkBuilder node tree → RR_EfkFormat binary
 * (version 1500, byte-validated against the 120 stock MZ effects) → either
 * the live preview (in-memory ArrayBuffer + data-URL textures via
 * loadEffect's redirect hook) or export (project/effects/<Name>.efkefc +
 * effects/Texture/rr_*.png, exactly the layout the engine loads).
 *
 * Preview design:
 *   • ONE persistent RAF loop per mounted preview — it always draws, and
 *     steps the simulation only while playing. Param changes load the new
 *     effect IN THE BACKGROUND and swap seamlessly on load, so the old
 *     effect keeps playing during the rebuild (no pause, no black flash).
 *   • Orbit camera: drag = yaw/pitch, wheel = dolly, Reset View restores
 *     the game-accurate default (same matrices as AnimationPicker).
 *   • The Effekseer context binds to ONE canvas's GL context: renderInto()
 *     rebuilds the DOM, so it must tear down and recreate the context — a
 *     stale context renders into the detached canvas (black square).
 *
 * File structure:
 *   src/forge/EffekseerGenerator/
 *     ├── format/efk_format.js   — .efkefc parser/writer (round-trip proven)
 *     ├── format/efk_builder.js  — defaults + node construction
 *     ├── textures.js            — procedural white-alpha particle textures
 *     ├── recipes/registry.js    — RR_EFK_RECIPE_REGISTRY + param resolution
 *     ├── recipes/*.js           — each pushes one recipe into the registry
 *     └── EffekseerGenerator.js  — THIS FILE: UI + preview loop + export
 */
// A slider's value shown beside it (RRSliderNumbers, a number box one can type into; plain text where it is absent).
function rrSliderShow(el, value, digits) {
    if (globalThis.RRSliderNumbers) return globalThis.RRSliderNumbers.show(el, value, digits);
    if (!el) return;
    const text = digits === undefined ? String(value) : Number(value).toFixed(digits);
    if (el.tagName === 'INPUT') el.value = text; else el.textContent = text;
}

class EffekseerGenerator {
    constructor() {
        this.projectController = null;
        this.contentEl = null;
        // THE LAYER STACK (like the standard Animation Generator): each
        // layer is a full recipe instance with its own params and a
        // progression window [start, end] on the shared timeline (end 0 =
        // the recipe's natural/endless duration). The stack composes into
        // ONE effect — one .efkefc on export.
        const firstCat = buildEfkRecipeCategories().values().next().value;
        const firstId = firstCat && firstCat[0] ? firstCat[0].id
            : (RR_EFK_RECIPE_REGISTRY[0] ? RR_EFK_RECIPE_REGISTRY[0].id : null);
        this._stack = [{ recipeId: firstId, values: {}, start: 0, end: 0 }];
        this._activeLayer = 0;
        this._effectDuration = 120;   // finite duration of one exported cycle
        this._loopPreview = true;    // repeat playback; never extends the export
        this._efkContext = null;
        this._efkEffect = null;
        this._efkHandle = null;
        this._gl = null;
        this._rafId = null;
        this._rebuildTimer = null;
        this._watchdogTimer = null;
        this._generation = 0;
        this._frame = 0;
        this._loopFrames = 0;    // duration of the currently loaded effect
        this._playing = false;
        // Orbit camera (defaults = AnimationPicker's game-accurate view).
        this._camYaw = 0;
        this._camPitch = 0;
        this._camDist = 10;
        // Orientation is PER KEYFRAME (reserved __tiltX/Y/Z keys in each
        // keyframe's values, degrees) and baked into the composed effect
        // by _composeStack. The gizmo edits the active keyframe only.
        // _tiltDelta is transient live-drag feedback: the offset between
        // the active keyframe's tilt and what's baked into the effect
        // currently on screen, applied via handle.setRotation until the
        // debounced rebuild lands and zeroes it.
        this._tiltDelta = { x: 0, y: 0, z: 0 };
        this._displayTilt = { x: 0, y: 0, z: 0 };
        this._gizmo = null;
        this._modelCache = new Map();    // model path → { bytes, dataUrl }
        this._customTexCache = new Map();   // basename → dataUrl (from project file)
        this._customTexProject = null;      // projectPath owning _customTexCache
        this._loadedProjectPath = null;     // last non-null projectPath mounted
        this._customExportName = false;     // true once user edits or opens a named design
        this._lastAutoExportName = '';
        this._bakeCache = new Map();     // baked AG sprite sheets (per layer/params)
        this._updateTick = 0;            // total simulation updates (drives deferred release)
        this._retiredEffects = [];       // [{ effect, tick }] — released ≥2 updates after stop
        // Save Design / Open (RRForgeDesigns): the group Save Design keeps
        // into, the design last opened or saved ({ group, name, typed }),
        // and a name box value waiting for the page (openDesign before
        // renderInto).
        this.designGroup = '';
        this._openedDesign = null;
        this._pendingName = null;
        this._rebuildPending = false;
        this._efkLoading = false;
    }

    /** Step the simulation once (all update() calls go through here). */
    _ctxUpdate() {
        this._efkContext._makeContextCurrent?.();
        this._efkContext.update();
        this._updateTick++;
    }

    /**
     * Queue a replaced effect for release. StopEffect only FLAGS instances
     * for removal — the runtime destroys them on the next update(), so
     * releasing the effect's WASM memory immediately is a use-after-free
     * that crashes the renderer. That crash was the "changing a slider
     * stops the animation / sticks on loading" bug: with prewarm it fired
     * synchronously inside the load callback and the swap never finished.
     */
    _retireEffect(effect) {
        if (effect && effect.isLoaded) {
            this._retiredEffects.push({ effect, tick: this._updateTick });
        }
    }

    /** Release retired effects whose stopped instances are gone (≥2 updates old). */
    _flushRetired(force = false) {
        if (!this._retiredEffects.length) return;
        const keep = [];
        for (const r of this._retiredEffects) {
            if (force || this._updateTick >= r.tick + 2) {
                try { this._efkContext && this._efkContext.releaseEffect(r.effect); } catch (e) {}
            } else {
                keep.push(r);
            }
        }
        this._retiredEffects = keep;
    }

    _t(key) {
        return window.I18n ? window.I18n.t(key) : key;
    }

    /** Verbatim-label translation (recipe/param names live in data). */
    _tx(label) {
        return window.I18n && window.I18n.tText ? window.I18n.tText(label) : label;
    }

    /** An English sentence in the language now set, with {name}-style values put in (the Prop Builder's _t). */
    _td(text, vars) {
        let out = typeof window !== 'undefined' && window.I18n && window.I18n.tText ? window.I18n.tText(text) : text;
        if (vars) for (const k of Object.keys(vars)) out = out.split('{' + k + '}').join(String(vars[k]));
        return out;
    }

    _escapeHtml(value) {
        if (typeof globalThis.rrEscapeHtml === 'function') return globalThis.rrEscapeHtml(value);
        return require('../../utils/HtmlEscape.js')(value);
    }

    _safeColor(value, fallback = '#ffffff') {
        return /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(String(value)) ? String(value) : fallback;
    }

    /** The active layer entry { recipeId, keyframes, activeKf, start, end }. */
    _layer() {
        if (this._activeLayer >= this._stack.length) this._activeLayer = this._stack.length - 1;
        const layer = this._stack[this._activeLayer];
        // Migrate/init the keyframe model: keyframes = [paramSets], values
        // aliases the active keyframe (AG-style).
        if (!Array.isArray(layer.keyframes)) {
            layer.keyframes = [layer.values || {}];
            layer.activeKf = 0;
        }
        if (layer.activeKf >= layer.keyframes.length) layer.activeKf = layer.keyframes.length - 1;
        layer.values = layer.keyframes[layer.activeKf];
        this._normalizeKfTimes(layer);
        return layer;
    }

    /**
     * Each keyframe owns a FRAME position (absolute, on the layer's
     * timeline). Missing entries are spread evenly across the window.
     */
    _normalizeKfTimes(layer) {
        const K = layer.keyframes.length;
        const start = layer.start || 0;
        const span = (layer.end || 0) > start ? layer.end - start : (this._effectDuration || 120);
        if (!Number.isInteger(layer.activeKf) || layer.activeKf < 0) layer.activeKf = 0;
        if (layer.activeKf >= K) layer.activeKf = K - 1;
        if (!Array.isArray(layer.kfTimes)) layer.kfTimes = [];
        for (let i = 0; i < K; i++) {
            if (!Number.isFinite(layer.kfTimes[i])) {
                layer.kfTimes[i] = Math.round(start + (K > 1 ? (span * i) / (K - 1) : 0));
            }
        }
        layer.kfTimes.length = K;
    }

    _setKeyframeTime(layerIndex, keyframeIndex, frame) {
        const layer = this._stack[layerIndex];
        if (!layer) return null;
        this._normalizeKfTimes(layer);
        const index = Math.max(0, Math.min(layer.keyframes.length - 1, keyframeIndex));
        const value = Math.max(0, Number(frame) || 0);
        if (layer.keyframes.length === 1) {
            const duration = (layer.end || 0) > (layer.start || 0) ? layer.end - (layer.start || 0) : 0;
            layer.start = value;
            if (duration > 0) layer.end = value + duration;
        }
        layer.kfTimes[index] = value;
        return layer;
    }

    _setLayerStart(layerIndex, frame) {
        const layer = this._stack[layerIndex];
        if (!layer) return null;
        this._normalizeKfTimes(layer);
        const oldStart = layer.start || 0;
        const value = Math.max(0, Number(frame) || 0);
        const duration = (layer.end || 0) > oldStart ? layer.end - oldStart : 0;
        const delta = value - oldStart;
        layer.start = value;
        if (duration > 0) layer.end = value + duration;
        layer.kfTimes = layer.keyframes.length === 1
            ? [value]
            : layer.kfTimes.map((time) => Math.max(0, time + delta));
        return layer;
    }

    _addKeyframe(layerIndex) {
        const layer = this._stack[layerIndex];
        if (!layer) return false;
        this._normalizeKfTimes(layer);
        layer.keyframes.push(JSON.parse(JSON.stringify(layer.keyframes[layer.activeKf])));
        if (!((layer.end || 0) > (layer.start || 0))) {
            layer.end = (layer.start || 0) + (this._effectDuration || 120);
        }
        layer.kfTimes.push(layer.end);
        layer.activeKf = layer.keyframes.length - 1;
        layer.values = layer.keyframes[layer.activeKf];
        return true;
    }

    _deleteActiveKeyframe(layerIndex) {
        const layer = this._stack[layerIndex];
        if (!layer || layer.keyframes.length <= 1) return false;
        this._normalizeKfTimes(layer);
        layer.keyframes.splice(layer.activeKf, 1);
        layer.kfTimes.splice(layer.activeKf, 1);
        layer.activeKf = Math.min(layer.activeKf, layer.keyframes.length - 1);
        layer.values = layer.keyframes[layer.activeKf];
        if (layer.keyframes.length === 1) {
            const duration = (layer.end || 0) > (layer.start || 0) ? layer.end - (layer.start || 0) : 0;
            layer.start = layer.kfTimes[0];
            layer.end = layer.start > 0 && duration > 0 ? layer.start + duration : 0;
        }
        return true;
    }

    /** The active layer's ACTIVE KEYFRAME values object. */
    _values() {
        return this._layer().values;
    }

    // ── Orientation math (trackball) ─────────────────────────────────────
    // Effekseer applies fixed rotations as Matrix43::RotationZXY (Z, then
    // X, then Y, row-vector convention). Additive per-axis Euler editing
    // (old behavior) veers and flips once the object is tilted — dragging
    // must instead rotate the CURRENT orientation matrix about the world
    // axes and extract fresh ZXY angles, picking the branch closest to the
    // previous values so nothing ever jumps.

    /** 3×3 rotation matrix for ZXY Euler degrees (Effekseer convention). */
    static orientMatZXY(d) {
        const r = Math.PI / 180;
        const cx = Math.cos(d.x * r), sx = Math.sin(d.x * r);
        const cy = Math.cos(d.y * r), sy = Math.sin(d.y * r);
        const cz = Math.cos(d.z * r), sz = Math.sin(d.z * r);
        return [
            [cz * cy + sz * sx * sy, sz * cx, -cz * sy + sz * sx * cy],
            [-sz * cy + cz * sx * sy, cz * cx, sz * sy + cz * sx * cy],
            [cx * sy, -sx, cx * cy],
        ];
    }

    /** ZXY Euler degrees from a rotation matrix, continuous with `prev`. */
    static orientExtractZXY(M, prev) {
        const r2d = 180 / Math.PI;
        const sxc = Math.max(-1, Math.min(1, -M[2][1]));
        const solution = (x) => {
            const cx = Math.cos(x);
            let y, z;
            if (Math.abs(cx) > 1e-5) {
                y = Math.atan2(M[2][0] / cx, M[2][2] / cx);
                z = Math.atan2(M[0][1] / cx, M[1][1] / cx);
            } else {
                // gimbal lock: yaw/roll are coupled — keep the previous yaw
                y = (prev.y || 0) / r2d;
                z = Math.atan2(-M[1][0], M[0][0]);
            }
            return { x: x * r2d, y: y * r2d, z: z * r2d };
        };
        // unwrap each component to the turn nearest the previous value
        const unwrap = (c, p) => c + 360 * Math.round(((p || 0) - c) / 360);
        const score = (s) => {
            const u = { x: unwrap(s.x, prev.x), y: unwrap(s.y, prev.y), z: unwrap(s.z, prev.z) };
            return { u, d: Math.abs(u.x - (prev.x || 0)) + Math.abs(u.y - (prev.y || 0)) + Math.abs(u.z - (prev.z || 0)) };
        };
        const a = score(solution(Math.asin(sxc)));
        const b = score(solution(Math.PI - Math.asin(sxc)));
        return (a.d <= b.d ? a : b).u;
    }

    static _orientMul(A, B) {
        const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
                M[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
            }
        }
        return M;
    }

    /**
     * Rotate the current orientation by a screen drag (degrees about the
     * world Y/X/Z axes) and return continuous ZXY Euler degrees.
     */
    static orientApplyDrag(prevDeg, yawDeg, pitchDeg, rollDeg = 0) {
        const A = EffekseerGenerator.orientMatZXY(prevDeg);
        const B = EffekseerGenerator.orientMatZXY({ x: pitchDeg, y: yawDeg, z: rollDeg });
        // row-vector convention: post-multiplying applies B in world space
        return EffekseerGenerator.orientExtractZXY(EffekseerGenerator._orientMul(A, B), prevDeg);
    }

    /**
     * The EXACT handle rotation that displays `target` when `baked` is
     * already inside the effect: the root transform applies after the
     * baked wrapper (row vectors), so R = Bᵀ·T. Componentwise Euler
     * subtraction (the old delta) is only valid near identity — it made
     * live drags veer and then visibly snap when the rebuild landed.
     */
    static orientDeltaZXY(baked, target, prevDelta) {
        const B = EffekseerGenerator.orientMatZXY(baked);
        const T = EffekseerGenerator.orientMatZXY(target);
        const Bt = [
            [B[0][0], B[1][0], B[2][0]],
            [B[0][1], B[1][1], B[2][1]],
            [B[0][2], B[1][2], B[2][2]],
        ];
        return EffekseerGenerator.orientExtractZXY(
            EffekseerGenerator._orientMul(Bt, T), prevDelta || { x: 0, y: 0, z: 0 });
    }

    /**
     * A keyframe's orientation (degrees). Stored as reserved __tilt* keys
     * inside the keyframe's values object so duplicate / delete / preset
     * flows carry it automatically (resolveParams ignores unknown keys).
     */
    _kfTilt(kf) {
        return { x: kf.__tiltX || 0, y: kf.__tiltY || 0, z: kf.__tiltZ || 0 };
    }

    _activeTilt() {
        return this._kfTilt(this._values());
    }

    /**
     * Write the active keyframe's orientation and schedule the rebuild
     * that bakes it. _tiltDelta bridges the debounce: the playing effect
     * rotates live by the offset from its baked tilt (approximate when
     * other layers/keyframes carry their own tilt, exact after the swap).
     */
    _setActiveTilt(x, y, z) {
        const vals = this._values();
        vals.__tiltX = x;
        vals.__tiltY = y;
        vals.__tiltZ = z;
        // exact live rotation (matrix delta, not componentwise Euler)
        this._tiltDelta = EffekseerGenerator.orientDeltaZXY(
            this._displayTilt, { x, y, z }, this._tiltDelta);
        // Single layer + single keyframe (the common case): the root-handle
        // rotation IS the exact display, so skip the rebuild entirely — the
        // debounced rebuild's _play() restarted the animation from frame 0
        // on every drag ("the angle resets when the animation replays").
        // The tilt still reaches exports and later rebuilds through the
        // keyframe values; multi-layer / keyframed stacks must rebuild so
        // per-layer wrappers and FCurve tweens stay truthful.
        const simple = this._stack.length === 1 && (this._layer().keyframes || []).length <= 1;
        if (!simple) this._scheduleRebuild();
    }

    /** Point the gizmo (and the live-drag delta) at the active keyframe's
     *  stored orientation — call whenever the active layer/keyframe changes. */
    _syncTiltUI() {
        const t = this._activeTilt();
        const simple = this._stack.length === 1 && (this._layer().keyframes || []).length <= 1;
        if (simple) {
            // Single layer + single keyframe skips rebuilds on drag, so the
            // loaded effect still has _displayTilt baked in. Keep _displayTilt
            // intact and preserve the live handle delta instead of snapping back.
            this._tiltDelta = EffekseerGenerator.orientDeltaZXY(
                this._displayTilt, t, this._tiltDelta);
        } else {
            const hasPendingTilt = Math.abs(this._tiltDelta.x) > 1e-4
                || Math.abs(this._tiltDelta.y) > 1e-4
                || Math.abs(this._tiltDelta.z) > 1e-4;
            this._displayTilt = t;
            this._tiltDelta = { x: 0, y: 0, z: 0 };
            if (hasPendingTilt && !this._rebuildPending) this._scheduleRebuild();
        }
        if (this._gizmo) {
            this._gizmo.setRotation(t.x, t.y, t.z);
        }
    }

    _recipeOf(entry) {
        return RR_EFK_RECIPE_REGISTRY.find(r => r.id === entry.recipeId) || null;
    }

    _recipe() {
        return this._recipeOf(this._layer());
    }

    _params() {
        const recipe = this._recipe();
        if (!recipe) return {};
        return RR_EfkRecipeUtil.resolveParams(recipe, this._values());
    }

    /** Stack-wide playback traits: continuous if ANY layer is, max prewarm. */
    _stackMeta() {
        let continuous = false;
        let prewarm = 0;
        for (const entry of this._stack) {
            const r = this._recipeOf(entry);
            if (!r) continue;
            if (r.continuous) continuous = true;
            const w = typeof r.prewarm === 'function'
                ? r.prewarm(RR_EfkRecipeUtil.resolveParams(r, entry.values)) : (r.prewarm || 0);
            prewarm = Math.max(prewarm, w + (entry.start || 0));
        }
        return { continuous, prewarm: Math.min(600, Math.round(prewarm)) };
    }

    // ── Effect construction ──────────────────────────────────────────────

    /** Texture file path (as referenced inside the .efkefc) for a texture name. */
    _texturePath(name) {
        return `Texture/rr_${name}.png`;
    }

    /** Recipe texture list — static array or function of params. */
    _resolveTextures(recipe, params) {
        const t = recipe.textures;
        const list = typeof t === 'function' ? t(params) : t.map(n => this._texturePath(n));
        return list;
    }

    /**
     * Build a recipe's models via its buildModels(params, RR_EfkModel)
     * hook. Serialized bytes + data URLs are cached by path — recipes
     * encode every mesh-affecting param into the path, so a cache hit is
     * always byte-correct.
     * @returns {Array<{path:string, bytes:Uint8Array, dataUrl:string}>}
     */
    _recipeModels(recipe, params) {
        if (!recipe.buildModels) return [];
        if (this._loopPreview && recipe.category === 'Geometric' && 'morph' in params && 'life' in params) {
            // Model frames advance once per simulation frame. Match their
            // period to the export, and close both 4D rotation planes (the
            // second plane turns at half speed in buildGeometry).
            params = { ...params, life: this._durationFrames(), morph: Math.round(params.morph || 1) * 2 };
        }
        return recipe.buildModels(params, RR_EfkModel).map(({ path, mesh }) => {
            if (!this._modelCache.has(path)) {
                const bytes = RR_EfkModel.writeEfkmodel(mesh);
                this._modelCache.set(path, {
                    bytes,
                    dataUrl: `data:application/octet-stream;base64,${EffekseerGenerator._bytesToBase64(bytes)}`,
                });
                if (this._modelCache.size > 48) {
                    this._modelCache.delete(this._modelCache.keys().next().value);
                }
            }
            return { path, ...this._modelCache.get(path) };
        });
    }

    /** Close the motion of persistent nodes over one finite exported cycle. */
    _closeLoop(nodes, duration) {
        const turn = Math.PI * 2;
        const whole = (value, period) => value === 0 ? 0
            : Math.sign(value) * Math.max(1, Math.round(Math.abs(value) / period)) * period;
        const closeCurve = (channel, period = 0) => {
            if (!channel?.keys?.length || channel.keys.length < 2) return;
            const source = channel.keys;
            const sourceFrequency = channel.freq || duration / (source.length - 1);
            // Curves can extend beyond the master duration (or be rounded
            // up to their sampling grid). Close at the actual cutoff.
            let frequency = Math.max(1, Math.round(sourceFrequency));
            while (duration % frequency !== 0) frequency--;
            const keys = Array.from({ length: duration / frequency + 1 }, (_, i) => {
                const frame = Math.min(source.length - 1, i * frequency / sourceFrequency);
                const left = Math.floor(frame), right = Math.min(source.length - 1, left + 1);
                return source[left] + (source[right] - source[left]) * (frame - left);
            });
            channel.freq = frequency;
            channel.len = duration;
            const delta = keys[keys.length - 1] - keys[0];
            const correction = (period ? whole(delta, period) : 0) - delta;
            channel.keys = keys.map((key, i) => {
                const t = Math.max(0, (i / (keys.length - 1) - 0.5) * 2);
                return key + correction * t * t * (3 - 2 * t);
            });
        };
        const visit = (list, persistent = true) => {
            for (const node of list) {
                const common = node.commonValues;
                const stable = persistent && (common.maxGeneration === 1 || common.generationTime.min >= duration) && common.life.min >= duration &&
                    common.generationTimeOffset.max === 0;
                if (stable) {
                    const rotation = node.rotation;
                    if (rotation?.type === 1) {
                        for (const axis of ['x', 'y', 'z']) {
                            const speed = (rotation.velocity.min[axis] + rotation.velocity.max[axis]) / 2;
                            const acceleration = (rotation.acceleration.min[axis] + rotation.acceleration.max[axis]) / 2;
                            const distance = speed * duration + acceleration * duration * duration / 2;
                            const rate = whole(distance, turn) / duration;
                            rotation.velocity.min[axis] = rotation.velocity.max[axis] = rate;
                            rotation.acceleration.min[axis] = rotation.acceleration.max[axis] = 0;
                        }
                    }
                    const uv = node.rendererCommon?.uv;
                    if (uv?.type === 3 && node.rendererCommon.textureWrap === 0) {
                        for (const axis of ['x', 'y']) {
                            const speed = (uv.speed.min[axis] + uv.speed.max[axis]) / 2;
                            uv.speed.min[axis] = uv.speed.max[axis] = whole(speed * duration, 1) / duration;
                        }
                    }
                    // Keyframed persistent transforms/colors return to the
                    // initial value; rotations may finish a whole turn.
                    for (const key of ['rotation', 'translation', 'scaling']) {
                        const curve = node[key]?.fcurve;
                        if (curve?.timeline === 0) for (const axis of ['x', 'y', 'z']) closeCurve(curve[axis], key === 'rotation' ? turn : 0);
                    }
                    for (const value of Object.values(node.rendererParams || {})) {
                        if (value?.fcurve?.timeline === 0) for (const channel of ['r', 'g', 'b', 'a']) closeCurve(value.fcurve[channel]);
                    }
                }
                visit(node.children || [], stable);
            }
        };
        visit(nodes);
    }

    /**
     * Merge every layer's resources into one texture list + one model
     * list (deduped by path) and remap each layer's node indexes onto the
     * merged lists — the mechanics behind "many recipes, one .efkefc".
     */
    _composeStack() {
        const textures = [];
        const models = [];
        const texIndex = new Map();
        const modelIndex = new Map();
        const nodes = [];
        let kfTracks = 0;
        const bindAlways = { translationBindType: 2, rotationBindType: 2, scalingBindType: 2 };
        const { rf, v3 } = RR_EfkBuilder;
        const D2R = Math.PI / 180;

        for (const entry of this._stack) {
            const recipe = this._recipeOf(entry);
            if (!recipe || entry.hidden) continue;

            // Keyframed layers: topology comes from KEYFRAME 1; the
            // transition to the LAST keyframe is applied natively below
            // (size via eased wrapper scale, opacity via eased colors).
            const kfs = Array.isArray(entry.keyframes) && entry.keyframes.length ? entry.keyframes : null;
            const paramsA = RR_EfkRecipeUtil.resolveParams(recipe, kfs ? kfs[0] : (entry.values || {}));

            // Per-keyframe orientation (degrees) → baked onto the layer
            // wrapper below: fixed rotation when uniform, FCurve tween
            // when keyframes disagree.
            const kfTilts = (kfs && kfs.length ? kfs : [entry.values || {}]).map((kf) => this._kfTilt(kf));
            const tiltVaries = kfTilts.some((t) =>
                t.x !== kfTilts[0].x || t.y !== kfTilts[0].y || t.z !== kfTilts[0].z);
            let wrapperRotation = null;

            // ── CROSS-FADE MODE ──────────────────────────────────────
            // Textures can't tween inside one Effekseer node, but they
            // CAN dissolve: when keyframes differ in a texture param,
            // build one full instance per keyframe and blend them with
            // per-instance alpha envelopes (earth melts into mars).
            const texKeys = recipe.params.filter((s2) => s2.type === 'texture').map((s2) => s2.key);
            let crossfade = false;
            if (kfs && kfs.length > 1 && texKeys.length) {
                crossfade = texKeys.some((k2) => kfs.some((kf) => (kf[k2] || '') !== (kfs[0][k2] || '')));
            }
            let layerNodes;
            let texMap = null;
            let modelMap = null;
            if (crossfade) {
                const K = kfs.length;
                const startAbs = entry.start || 0;
                const spanX = (entry.end || 0) > startAbs ? entry.end - startAbs : (this._effectDuration || 120);
                // Indexed over K, not over kfTimes — a missing/short array
                // must still yield one position per keyframe (NaN keys
                // otherwise poison every resampled track).
                const timesRaw = Array.from({ length: K }, (_, i2) => {
                    const t = entry.kfTimes && entry.kfTimes[i2];
                    return typeof t === 'number' ? t : startAbs + (spanX * i2) / (K - 1);
                });
                const orderX = timesRaw.map((t, i2) => i2).sort((a, b) => timesRaw[a] - timesRaw[b]);
                const relX = orderX.map((i2) => Math.max(0, Math.min(spanX, timesRaw[i2] - startAbs)));
                const freqX = Math.max(1, Math.round(spanX / 48));
                const lenX = Math.max(freqX, Math.ceil(spanX / freqX) * freqX);
                const gridX = [];
                for (let f2 = 0; f2 <= lenX; f2 += freqX) gridX.push(f2);
                const lerpX = (valsKf) => {
                    const vals = orderX.map((i2) => valsKf[i2]);
                    return gridX.map((f2) => {
                        if (f2 <= relX[0]) return vals[0];
                        if (f2 >= relX[relX.length - 1]) return vals[vals.length - 1];
                        let j = 1;
                        while (relX[j] < f2) j++;
                        const u = relX[j] > relX[j - 1] ? (f2 - relX[j - 1]) / (relX[j] - relX[j - 1]) : 0;
                        return vals[j - 1] + (vals[j] - vals[j - 1]) * u;
                    });
                };
                const chanX = (keys) => ({ start: 0, end: 0, offsetMax: 0, offsetMin: 0, offset: 0, len: lenX, freq: freqX, keys });

                layerNodes = [];
                for (let ki = 0; ki < K; ki++) {
                    const kp = RR_EfkRecipeUtil.resolveParams(recipe, kfs[ki]);
                    const texMapI = this._resolveTextures(recipe, kp).map((path2) => {
                        if (!texIndex.has(path2)) { texIndex.set(path2, textures.length); textures.push(path2); }
                        return texIndex.get(path2);
                    });
                    const modelsI = this._recipeModels(recipe, kp);
                    const modelMapI = modelsI.map((m) => {
                        if (!modelIndex.has(m.path)) { modelIndex.set(m.path, models.length); models.push(m); }
                        return modelIndex.get(m.path);
                    });
                    const tree = recipe.build(kp);
                    const env = lerpX(kfs.map((kf, j) => (j === ki ? 255 : 0)));
                    (function fadeRemap(list) {
                        for (const n of list) {
                            if (n.rendererCommon && n.rendererCommon.colorTextureIndex >= 0) {
                                n.rendererCommon.colorTextureIndex = texMapI[n.rendererCommon.colorTextureIndex] ?? -1;
                            }
                            if (n.rendererCommon) n.rendererCommon.zWrite = 0;   // depth-writes from an invisible twin would occlude the visible one
                            if (n.type === RR_EfkFormat.NODE_TYPE.MODEL && n.rendererParams) {
                                // 1 = cull the inside — 0 showed the sphere's
                                // INTERIOR (mirrored texture, user-confirmed).
                                n.rendererParams.culling = 1;
                            }
                            if (n.rendererParams && typeof n.rendererParams.modelIndex === 'number') {
                                n.rendererParams.modelIndex = modelMapI[n.rendererParams.modelIndex] ?? 0;
                            }
                            if (n.generationLocation && n.generationLocation.type === 2) {
                                n.generationLocation.modelIndex = modelMapI[n.generationLocation.modelIndex] ?? 0;
                            }
                            const applyEnv = (c) => ({
                                type: 3,
                                fcurve: {
                                    timeline: 0,
                                    r: chanX(gridX.map(() => c.r)),
                                    g: chanX(gridX.map(() => c.g)),
                                    b: chanX(gridX.map(() => c.b)),
                                    a: chanX(env.map((e2) => Math.round((c.a * e2) / 255))),
                                },
                            });
                            if (n.rendererParams && n.rendererParams.allColor && n.rendererParams.allColor.type === 0) {
                                n.rendererParams.allColor = applyEnv(n.rendererParams.allColor.fixed);
                            }
                            for (const key2 of ['outerColor', 'centerColor', 'innerColor']) {
                                const rc = n.rendererParams && n.rendererParams[key2];
                                if (rc && rc.type === 0) n.rendererParams[key2] = applyEnv(rc.fixed);
                            }
                            fadeRemap(n.children || []);
                        }
                    })(tree);
                    // hair-thin scale offset avoids coplanar z-fighting
                    layerNodes.push(RR_EfkBuilder.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                        commonValues: { ...bindAlways, maxGeneration: 1, life: rf(36000) },
                        scaling: { type: 0, refEq: -1, scale: v3(1 + ki * 0.004, 1 + ki * 0.004, 1 + ki * 0.004) },
                        children: tree,
                    }));
                }
                if (tiltVaries) {
                    kfTracks++;
                    wrapperRotation = {
                        type: 5,
                        fcurve: {
                            timeline: 0,
                            x: chanX(lerpX(kfTilts.map((t) => t.x * D2R))),
                            y: chanX(lerpX(kfTilts.map((t) => t.y * D2R))),
                            z: chanX(lerpX(kfTilts.map((t) => t.z * D2R))),
                        },
                    };
                }
            } else {
                texMap = this._resolveTextures(recipe, paramsA).map((path) => {
                    if (!texIndex.has(path)) {
                        texIndex.set(path, textures.length);
                        textures.push(path);
                    }
                    return texIndex.get(path);
                });
                const layerModels = this._recipeModels(recipe, paramsA);
                modelMap = layerModels.map((m) => {
                    if (!modelIndex.has(m.path)) {
                        modelIndex.set(m.path, models.length);
                        models.push(m);
                    }
                    return modelIndex.get(m.path);
                });
                layerNodes = recipe.build(paramsA);
            }
            if (!crossfade) (function remap(list) {
                for (const n of list) {
                    if (n.rendererCommon && n.rendererCommon.colorTextureIndex >= 0) {
                        n.rendererCommon.colorTextureIndex = texMap[n.rendererCommon.colorTextureIndex] ?? -1;
                    }
                    if (n.rendererParams && typeof n.rendererParams.modelIndex === 'number') {
                        n.rendererParams.modelIndex = modelMap[n.rendererParams.modelIndex] ?? 0;
                    }
                    if (n.generationLocation && n.generationLocation.type === 2) {
                        n.generationLocation.modelIndex = modelMap[n.generationLocation.modelIndex] ?? 0;
                    }
                    remap(n.children || []);
                }
            })(layerNodes);

            // ── KEYFRAME COMPILER ────────────────────────────────
            // Build the layer once per keyframe and compile the diffs
            // into NATIVE curves: colors (incl. ring colors) become
            // FCurve color tracks with one key per keyframe; the size
            // param becomes an FCurve scale on the wrapper; differing
            // spin velocities become integrated FCurve rotations.
            // Geometry-changing params (meshes, counts) can't tween in
            // the Effekseer format — they take keyframe 1's value.
            const hasKf = kfs && kfs.length > 1 && !crossfade;
            let span = (entry.end || 0) > (entry.start || 0) ? entry.end - (entry.start || 0)
                : (hasKf ? (this._effectDuration || 120) : 36000);
            let wrapperScaling = null;
            if (hasKf) {
                const K = kfs.length;
                // Keyframes sit at USER-CHOSEN frames (entry.kfTimes,
                // absolute) — FCurves are uniformly sampled, so we
                // resample: linear interpolation through the keyframe
                // positions onto a fixed-frequency grid.
                const startAbs = entry.start || 0;
                // Indexed over K, not over kfTimes — a missing/short array
                // must still yield one position per keyframe (NaN keys
                // otherwise poison every resampled track).
                const timesRaw = Array.from({ length: K }, (_, i) => {
                    const t = entry.kfTimes && entry.kfTimes[i];
                    return typeof t === 'number' ? t : startAbs + (span * i) / (K - 1);
                });
                const order = timesRaw.map((t, i) => i).sort((a, b) => timesRaw[a] - timesRaw[b]);
                const rel = order.map((i) => Math.max(0, Math.min(span, timesRaw[i] - startAbs)));
                const freq = Math.max(1, Math.round(span / 48));
                const len = Math.max(freq, Math.ceil(span / freq) * freq);
                const grid = [];
                for (let f2 = 0; f2 <= len; f2 += freq) grid.push(f2);
                const lerpAt = (valsInKfOrder) => {
                    const vals = order.map((i) => valsInKfOrder[i]);
                    return grid.map((f2) => {
                        if (f2 <= rel[0]) return vals[0];
                        if (f2 >= rel[rel.length - 1]) return vals[vals.length - 1];
                        let j = 1;
                        while (rel[j] < f2) j++;
                        const t0 = rel[j - 1], t1 = rel[j];
                        const u = t1 > t0 ? (f2 - t0) / (t1 - t0) : 0;
                        return vals[j - 1] + (vals[j] - vals[j - 1]) * u;
                    });
                };
                const chan = (vals) => ({ start: 0, end: 0, offsetMax: 0, offsetMin: 0, offset: 0, len, freq, keys: lerpAt(vals) });
                // per-keyframe orientation → FCurve rotation on the wrapper
                if (tiltVaries) {
                    kfTracks++;
                    wrapperRotation = {
                        type: 5,
                        fcurve: {
                            timeline: 0,
                            x: chan(kfTilts.map((t) => t.x * D2R)),
                            y: chan(kfTilts.map((t) => t.y * D2R)),
                            z: chan(kfTilts.map((t) => t.z * D2R)),
                        },
                    };
                }
                const kfParams = kfs.map((kf) => RR_EfkRecipeUtil.resolveParams(recipe, kf));
                const kfTrees = [layerNodes, ...kfs.slice(1).map((kf, i) => {
                    try { return recipe.build(kfParams[i + 1]); } catch (e) { return null; }
                })];

                if (!kfTrees.includes(null)) {
                    const differs = (cs) => cs.some((c) => c.r !== cs[0].r || c.g !== cs[0].g || c.b !== cs[0].b || c.a !== cs[0].a);
                    const toFCurve = (cs) => ({
                        type: 3,
                        fcurve: {
                            timeline: 0,
                            r: chan(cs.map((c) => c.r)),
                            g: chan(cs.map((c) => c.g)),
                            b: chan(cs.map((c) => c.b)),
                            a: chan(cs.map((c) => c.a)),
                        },
                    });
                    (function kfWalk(lists) {
                        const base = lists[0];
                        for (let i = 0; i < base.length; i++) {
                            const peers = lists.map((L2) => L2 && L2[i]);
                            if (peers.some((o) => !o || o.type !== base[i].type)) continue;
                            const n = base[i];
                            // allColor (sprites/models/tracks)
                            const acs = peers.map((o) => o.rendererParams && o.rendererParams.allColor);
                            if (acs.every((c) => c && c.type === 0)) {
                                const cs = acs.map((c) => c.fixed);
                                if (differs(cs)) { n.rendererParams.allColor = toFCurve(cs); kfTracks++; }
                            }
                            // ring color trio
                            for (const key of ['outerColor', 'centerColor', 'innerColor']) {
                                const rcs = peers.map((o) => o.rendererParams && o.rendererParams[key]);
                                if (rcs.every((c) => c && c.type === 0)) {
                                    const cs = rcs.map((c) => c.fixed);
                                    if (differs(cs)) { n.rendererParams[key] = toFCurve(cs); kfTracks++; }
                                }
                            }
                            // spin: rotation PVA velocity differences →
                            // integrated FCurve rotation (radian keys)
                            const rots = peers.map((o) => o.rotation);
                            if (rots.every((r2) => r2 && r2.type === 1) &&
                                rots.some((r2) => ['x', 'y', 'z'].some((ax) =>
                                    r2.velocity.max[ax] !== rots[0].velocity.max[ax]))) {
                                const angleChan = (ax) => {
                                    const velGrid = lerpAt(rots.map((r2) => r2.velocity.max[ax]));
                                    const keys = [0];
                                    for (let g2 = 1; g2 < velGrid.length; g2++) {
                                        keys.push(keys[g2 - 1] + velGrid[g2 - 1] * freq);
                                    }
                                    return { start: 0, end: 0, offsetMax: 0, offsetMin: 0, offset: 0, len, freq, keys };
                                };
                                n.rotation = {
                                    type: 5,
                                    fcurve: {
                                        timeline: 0,
                                        x: angleChan('x'),
                                        y: angleChan('y'),
                                        z: angleChan('z'),
                                    },
                                };
                                kfTracks++;
                            }
                            kfWalk(peers.map((o) => o.children || []));
                        }
                    })(kfTrees);

                    // size param → wrapper FCurve scale through EVERY KF
                    if (typeof kfParams[0].size === 'number' && kfParams[0].size > 0 &&
                        kfParams.some((kp) => kp.size !== kfParams[0].size)) {
                        const ratios = kfParams.map((kp) => kp.size / kfParams[0].size);
                        kfTracks++;
                        wrapperScaling = {
                            type: 5,
                            fcurve: {
                                timeline: 0,
                                x: chan(ratios.slice()),
                                y: chan(ratios.slice()),
                                z: chan(ratios.slice()),
                            },
                        };
                    }
                }
            }

            // Uniform tilt (single keyframe, or every keyframe agrees)
            // bakes as a fixed rotation on the layer wrapper.
            if (!wrapperRotation && (kfTilts[0].x || kfTilts[0].y || kfTilts[0].z)) {
                wrapperRotation = {
                    type: 0,
                    refEq: -1,
                    rotation: v3(kfTilts[0].x * D2R, kfTilts[0].y * D2R, kfTilts[0].z * D2R),
                };
            }

            // Legacy particle families incorporate this axis conversion
            // in their authored motion. Interface panels and geometric,
            // object and symbolic models already use the Y-up coordinates
            // of our Effekseer camera (in both editor and runtime); flipping
            // them puts text, crowns and symbols upside down.
            // Keep any required π X-rotation INNERMOST — the tilt wrapper must
            // wrap the flip (Tilt·Flip·tree) to match the live gizmo
            // convention (Handle·Flip·tree). With the flip OUTERMOST the
            // X-π conjugation negated the tilt's Y/Z components whenever a
            // param rebuild swapped baked bytes in ("the angle changes
            // when I change the fill level").
            const FLIP_CATEGORIES = ['Energy', 'Fire', 'Physical'];
            if (FLIP_CATEGORIES.includes(recipe.category)) {
                for (const n of layerNodes) {
                    // WhenCreating binds snapshot the parent transform at
                    // spawn — the flip would silently no-op (same rule as
                    // the tilt wrapper below).
                    if (n.commonValues.translationBindType === 1) n.commonValues.translationBindType = 2;
                    if (n.commonValues.rotationBindType === 1) n.commonValues.rotationBindType = 2;
                }
                layerNodes = [RR_EfkBuilder.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                    commonValues: { ...bindAlways, maxGeneration: 1, life: rf(36000) },
                    rotation: { type: 0, refEq: -1, rotation: v3(Math.PI, 0, 0) },
                    children: layerNodes,
                })];
            }

            // Progression window / transition / rotation wrapper.
            if ((entry.start || 0) > 0 || (entry.end || 0) > 0 || hasKf || crossfade || wrapperRotation) {
                // EVERY node in the subtree must die with the window —
                // Effekseer children survive their parent's removal unless
                // flagged, so flagging only the top container let the
                // grandchildren (long-lived cores/glows) pile up brighter
                // on every cycle.
                (function flagAll(list) {
                    for (const n of list) {
                        n.commonValues.removeWhenParentIsRemoved = 1;
                        flagAll(n.children || []);
                    }
                })(layerNodes);
                // The window re-spawns every master cycle, so keyframed /
                // delayed layers REPEAT their pattern on every loop of the
                // effect instead of playing once and going dark.
                const cycle = Math.max((entry.start || 0) + span, this._effectDuration || 0) || span;
                if (wrapperRotation) {
                    // Children must follow the rotating wrapper's frame
                    // rigidly, or the baked tilt silently no-ops —
                    // WhenCreating snapshots the parent transform at spawn.
                    for (const n of layerNodes) {
                        if (n.commonValues.translationBindType === 1) n.commonValues.translationBindType = 2;
                        if (n.commonValues.rotationBindType === 1) n.commonValues.rotationBindType = 2;
                    }
                }
                layerNodes = [RR_EfkBuilder.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                    commonValues: {
                        ...bindAlways,
                        maxGeneration: 99999,
                        generationTimeOffset: rf(entry.start || 0),
                        generationTime: rf(cycle),
                        life: rf(span),
                    },
                    ...(wrapperScaling ? { scaling: wrapperScaling } : {}),
                    ...(wrapperRotation ? { rotation: wrapperRotation } : {}),
                    children: layerNodes,
                })];
            }

            // Layer opacity (Layers panel slider): scale every alpha in
            // the subtree. All color shapes (fixed/random/easing/fcurve)
            // store alpha as 'a' inside {r,g,b,a} leaves, so a deep walk
            // over the color-bearing keys covers every node type.
            const op = entry.opacity ?? 1;
            if (op < 1) {
                const COLOR_KEYS = ['allColor', 'outerColor', 'centerColor', 'innerColor',
                    'colorLeft', 'colorLeftMiddle', 'colorCenter', 'colorCenterMiddle',
                    'colorRight', 'colorRightMiddle'];
                const scaleA = (obj) => {
                    if (!obj || typeof obj !== 'object') return;
                    if (typeof obj.a === 'number') obj.a = Math.round(obj.a * op);
                    if (obj.type === 3 && obj.fcurve && obj.fcurve.a && Array.isArray(obj.fcurve.a.keys)) {
                        obj.fcurve.a.keys = obj.fcurve.a.keys.map((a) => Math.round(a * op));
                    }
                    for (const v of Object.values(obj)) scaleA(v);
                };
                (function walkOp(list) {
                    for (const n of list) {
                        if (n.rendererParams) for (const k of COLOR_KEYS) scaleA(n.rendererParams[k]);
                        walkOp(n.children || []);
                    }
                })(layerNodes);
            }
            nodes.push(...layerNodes);
        }
        // Master duration: the WHOLE effect ends at this frame — in the
        // preview (loops there) and in the exported file. This applies to
        // continuous stacks too: an explicit frame count means the exported
        // effect must terminate (RPG Maker battle animations wait for the
        // effect handle to die — an endless export stalls the battle, and
        // the database preview spins forever). _buildBytes normalizes the
        // duration before composing, regardless of the Loop checkbox.
        if ((this._effectDuration || 0) > 0 && nodes.length) {
            // The flag must reach EVERY descendant: Effekseer children
            // survive their parent's destruction unless the node opts in
            // (builder default is 0), so flagging only the top level lets
            // nested long-lived nodes (continuous recipes use 36000-frame
            // lives) outlive the master and the effect never ends.
            (function flagDeep(list) {
                for (const n of list) {
                    n.commonValues.removeWhenParentIsRemoved = 1;
                    flagDeep(n.children || []);
                }
            })(nodes);
            const master = RR_EfkBuilder.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                commonValues: { ...bindAlways, maxGeneration: 1, life: rf(this._effectDuration) },
                children: nodes,
            });
            return { textures, models, nodes: [master], kfTracks };
        }
        return { textures, models, nodes, kfTracks };
    }

    /**
     * Build the layer stack into .efkefc bytes. Per-keyframe orientation
     * is baked onto each layer's wrapper by _composeStack, so preview and
     * export share the exact same rotation — no separate bake pass.
     */
    _buildBytes() {
        this._effectDuration = this._durationFrames();
        const composed = this._composeStack();
        if (this._loopPreview) this._closeLoop(composed.nodes, this._effectDuration);
        this._lastComposed = composed;   // redirect/export reuse the merge
        if (!composed.nodes.length) return null;
        const effect = RR_EfkBuilder.makeEffect({
            textures: composed.textures,
            models: composed.models.map(m => m.path),
            nodes: composed.nodes,
        });
        return RR_EfkFormat.writeEfkefc(effect);
    }

    _durationFrames(value = this._effectDuration) {
        const frames = Number(value);
        return Number.isFinite(frames) && frames > 0
            ? Math.max(1, Math.min(3600, Math.round(frames))) : 120;
    }

    /** Live-drag feedback: rotate the playing effect by the offset between
     *  the active keyframe's tilt and what's baked into the loaded effect.
     *  Zero at rest — the real rotation lives in the composed file. */
    _applyOrientation() {
        if (!this._efkHandle) return;
        const D2R = Math.PI / 180;
        const d = this._tiltDelta;
        try {
            this._efkHandle.setRotation(d.x * D2R, d.y * D2R, d.z * D2R);
        } catch (e) {}
    }

    // ── UI ───────────────────────────────────────────────────────────────

    _syncCustomTexProject(projectPath) {
        const next = projectPath || null;
        if (this._customTexProject !== next) {
            this._customTexCache.clear();
            this._customTexProject = next;
        }
    }

    _resetProjectState() {
        const firstCat = buildEfkRecipeCategories().values().next().value;
        const firstId = firstCat && firstCat[0] ? firstCat[0].id
            : (RR_EFK_RECIPE_REGISTRY[0] ? RR_EFK_RECIPE_REGISTRY[0].id : null);
        this._stack = [{ recipeId: firstId, values: {}, start: 0, end: 0 }];
        this._activeLayer = 0;
        this._effectDuration = 120;
        this._loopPreview = true;
        this._tiltDelta = { x: 0, y: 0, z: 0 };
        this._displayTilt = { x: 0, y: 0, z: 0 };
        this._openedDesign = null;
        this.designGroup = '';
        this._pendingName = null;
        this._customExportName = false;
        this._lastAutoExportName = '';
        this._bakeCache.clear();
    }

    renderInto(contentEl, projectController) {
        // Fresh DOM → the old canvas (and its GL context) is going away.
        this._teardownPreview();
        this._closeColorPicker();

        this.projectController = projectController;
        this.contentEl = contentEl;
        const nextProjectPath = projectController && projectController.getCurrentProject
            ? (projectController.getCurrentProject()?.path || null)
            : null;
        this._syncCustomTexProject(nextProjectPath);
        if (this._loadedProjectPath !== null && nextProjectPath && this._loadedProjectPath !== nextProjectPath) {
            this._resetProjectState();
        }
        if (nextProjectPath) this._loadedProjectPath = nextProjectPath;
        // Re-rendering must not jump the recipe list back to the top.
        const prevSidebar = contentEl.querySelector ? contentEl.querySelector('.rr-efk-sidebar') : null;
        this._sidebarScroll = prevSidebar ? prevSidebar.scrollTop : (this._sidebarScroll || 0);
        const categories = buildEfkRecipeCategories();

        let sidebarHtml = `<div style="padding: 8px 10px 2px;">
            <input class="rr-efk-search rr-input rr-gen-search" type="text" placeholder="${this._t('efk.search')}"
                   value="${(this._searchTerm || '').replace(/"/g, '&quot;')}"
                   style="width: 100%; box-sizing: border-box; font-size: 11px; padding: 4px 8px;">
        </div>`;
        for (const [category, recipes] of categories) {
            sidebarHtml += `<div class="rr-efk-cat lit-section-header rr-gen-cat">${this._tx(category)}</div>`;
            for (const r of recipes) {
                const active = r.id === this._layer().recipeId;
                sidebarHtml += `
                    <div class="rr-efk-recipe" data-recipe-id="${r.id}" style="display: grid; grid-template-columns: 1fr 22px; align-items: center; gap: 8px; padding: 4px 10px 4px 14px; cursor: pointer; font-size: 12px; color: var(--color-text); background: ${active ? 'var(--color-bg-hover)' : 'transparent'}; border-left: 3px solid ${active ? 'var(--color-accent-bright)' : 'transparent'};">
                        <span style="min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${this._tx(r.name)}</span>
                        <button class="rr-efk-addlayer rr-btn-chip" data-recipe-id="${r.id}" title="${this._t('efk.addStackLayer')}" style="width: 22px; height: 20px; padding: 0; font-size: 13px; line-height: 18px; text-align: center;">＋</button>
                    </div>`;
            }
        }

        const playIcon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="5,3 21,12 5,21"/></svg>';

        contentEl.innerHTML = `
            <div class="rr-efk-layout rr-gen rr-gen-efk" style="position: relative; display: grid; grid-template-columns: 170px minmax(0, 1fr) 250px; flex: 1; min-height: 0;">
                <div class="rr-efk-sidebar rr-accent-scrollbar" style="background: var(--color-bg-panel); border-right: 1px solid var(--color-border); overflow-y: auto; padding-bottom: 8px;">
                    ${sidebarHtml}
                </div>
                <div class="rr-efk-center rr-accent-scrollbar" style="display: flex; flex-direction: column; min-width: 0; background: var(--color-bg-surface); overflow: auto; container-type: inline-size;">
                    <style>
                        .rr-efk-layout input[type="number"] {
                            -moz-appearance: textfield;
                            appearance: textfield;
                        }
                        .rr-efk-layout input[type="number"]::-webkit-inner-spin-button,
                        .rr-efk-layout input[type="number"]::-webkit-outer-spin-button {
                            -webkit-appearance: none;
                            margin: 0;
                        }
                        .rr-efk-workarea {
                            display: grid;
                            grid-template-columns: minmax(300px, 320px) minmax(240px, 1fr);
                            grid-template-areas: "layers preview";
                            flex: 1 0 auto;
                            min-width: 0;
                        }
                        .rr-efk-preview-stage { grid-area: preview; }
                        .rr-efk-layerbar {
                            grid-area: layers;
                            border-right: 1px solid var(--color-border-subtle);
                        }
                        @container (max-width: 560px) {
                            .rr-efk-workarea {
                                grid-template-columns: minmax(0, 1fr);
                                grid-template-areas: "preview" "layers";
                            }
                            .rr-efk-layerbar {
                                border-top: 1px solid var(--color-border-subtle);
                                border-right: 0;
                            }
                        }
                    </style>
                    <div class="rr-efk-workarea">
                        <div class="rr-efk-preview-stage" style="display: flex; align-items: center; justify-content: center; min-width: 0; min-height: 240px; padding: 12px;">
                            <div class="rr-efk-preview-wrap" style="position: relative; width: min(100%, 74vh); flex: 0 0 auto;">
                                <canvas class="rr-efk-canvas" width="720" height="720" style="width: 100%; aspect-ratio: 1 / 1; height: auto; box-sizing: border-box; border: 1px solid var(--color-border); border-radius: 4px; background: #000; display: block; cursor: grab;" title="${this._t('efk.orbitHint')}"></canvas>
                                <div class="rr-efk-overlay" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--color-text-muted); font-size: 12px; pointer-events: none; text-align: center; padding: 0 20px;"></div>
                            </div>
                        </div>
                        <div class="rr-efk-layerbar" style="min-width: 0; padding: 8px 14px;"></div>
                    </div>
                    <div class="rr-efk-playback" style="display: flex; flex: 0 0 auto; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 14px; border-top: 1px solid var(--color-border-subtle);">
                        <button class="rr-efk-play rr-btn-chip" style="padding: 4px 12px; display: inline-flex; align-items: center; gap: 5px;">${playIcon} ${this._t('efk.play')}</button>
                        <button class="rr-efk-replay rr-btn-chip" style="padding: 4px 12px;">↻ ${this._t('efk.replay')}</button>
                        <button class="rr-efk-resetview rr-btn-chip" style="padding: 4px 12px;">⌂ ${this._t('efk.resetView')}</button>
                        <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--color-text-muted);" title="${this._t('efk.effectDurationHint')}">${this._t('efk.framesLabel')}
                            <input class="rr-efk-duration rr-input" type="number" min="1" max="3600" step="1" value="${this._durationFrames()}" style="width: 64px; font-size: 11px; padding: 3px 5px;">
                        </label>
                        <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11px;" title="${this._t('efk.loopHint')}">
                            <input class="rr-efk-loop" type="checkbox" ${this._loopPreview ? 'checked' : ''}>
                            ${this._t('efk.loopAnimation')}
                        </label>
                        <span class="rr-efk-frame" style="font-size: 11px; color: var(--color-text-muted); min-width: 76px;"></span>
                        <span class="rr-efk-status" style="font-size: 11px; color: var(--color-text-muted); flex: 1 0 140px; text-align: right;"></span>
                        <button class="rr-efk-open rr-btn-chip" style="padding: 4px 12px;">${this._escapeHtml(this._td('Open'))}</button>
                        <label class="rr-c3d-name rr-c3d-group-pick"><span>${this._escapeHtml(this._td('Group'))}</span><select class="rr-select rr-efk-design-group" title="${this._escapeHtml(this._td('Where Save Design keeps this effect'))}" style="font-size: 11px; padding: 3px 6px;"></select></label>
                        <button class="rr-efk-keep rr-btn-chip" title="${this._escapeHtml(this._td('Keep this effect\'s settings in the Forge to open and change later. No file is exported.'))}" style="padding: 4px 12px;">${this._escapeHtml(this._td('Save Design'))}</button>
                        <input class="rr-efk-name rr-input" type="text" placeholder="${this._t('efk.effectName')}" style="width: 150px; font-size: 12px; padding: 5px 8px;">
                        <button class="rr-efk-export rr-btn-chip" style="padding: 5px 14px; font-size: 12px; font-weight: 700; color: var(--color-accent-bright); border-color: var(--color-accent-border-strong); white-space: nowrap;">${this._t('efk.export')}</button>
                        <button class="rr-efk-export-to rr-btn-chip rr-forge-save-to" aria-label="${rrEscapeHtml(this._tx('Export To Folder…'))}" title="${rrEscapeHtml(this._tx('Export To Folder…') + ' · ' + this._tx('Write the effect and its textures into a folder you choose, outside the project too'))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6"/><path d="M9 13l3 3 3-3"/></svg></button>
                    </div>
                </div>
                <div class="rr-efk-right rr-accent-scrollbar" style="background: var(--color-bg-panel); border-left: 1px solid var(--color-border); overflow-y: auto; display: flex; flex-direction: column;">
                    <div class="lit-section-header rr-gen-head">${this._t('efk.orientation')}</div>
                    <div style="display: flex; flex-direction: column; gap: 6px; align-items: center; padding: 4px 14px 10px; border-bottom: 1px solid var(--color-border-subtle);">
                        <canvas class="rr-efk-gizmo" width="148" height="148" style="cursor: grab; display: block; touch-action: none;"></canvas>
                        <button class="rr-efk-gizmo-reset rr-btn-chip" style="padding: 3px 10px; font-size: 10px;" title="${this._tx("Reset the active keyframe's orientation (tilts to 0)")}">${this._tx('Reset')}</button>
                    </div>
                    <div class="lit-section-header rr-gen-head" style="margin-bottom: 6px;">
                        <span style="flex: 1;">${this._t('efk.parameters')}</span>
                        <button class="rr-efk-randomize rr-btn-chip" style="padding: 3px 10px; font-size: 10px;" title="${this._t('efk.randomize')}">🎲 ${this._t('efk.randomize')}</button>
                    </div>
                    <div style="display: flex; gap: 4px; align-items: center; padding: 2px 14px 6px;">
                        <select class="rr-efk-presets rr-input" style="flex: 1; font-size: 11px; padding: 3px 6px;"></select>
                        <button class="rr-efk-preset-save rr-btn-chip" title="${this._t('efk.savePreset')}" style="padding: 3px 8px; font-size: 10px;">＋</button>
                        <button class="rr-efk-preset-del rr-btn-chip" title="${this._t('efk.deletePreset')}" style="padding: 3px 8px; font-size: 10px;">✕</button>
                    </div>
                    <div class="rr-efk-params" style="padding: 4px 14px 14px; display: flex; flex-direction: column; gap: 10px;"></div>

                </div>
                <div class="rr-c3d-gallery rr-efk-gallery" hidden style="z-index: 20;"></div>
            </div>
        `;

        contentEl.querySelectorAll('.rr-efk-addlayer').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._stack.push({ recipeId: btn.dataset.recipeId, keyframes: [{}], activeKf: 0,
                                   start: 0, end: 0, opacity: 1, hidden: false });
                this._activeLayer = this._stack.length - 1;
                this._refreshAfterLayerChange();
                this._scheduleRebuild();
            });
        });
        contentEl.querySelectorAll('.rr-efk-recipe').forEach(el => {
            el.addEventListener('click', () => {
                const layer = this._layer();
                if (layer.recipeId !== el.dataset.recipeId) {
                    layer.recipeId = el.dataset.recipeId;
                    layer.keyframes = [{}];
                    layer.activeKf = 0;
                    layer.values = layer.keyframes[0];
                }
                this._refreshAfterLayerChange();
                this._scheduleRebuild(0);
            });
        });
        contentEl.querySelector('.rr-efk-play').addEventListener('click', () => this._togglePause());
        contentEl.querySelector('.rr-efk-replay').addEventListener('click', () => this._play());
        contentEl.querySelector('.rr-efk-resetview').addEventListener('click', () => {
            this._camYaw = 0; this._camPitch = 0; this._camDist = 10;
        });
        contentEl.querySelector('.rr-efk-export').addEventListener('click', () => this._export());
        contentEl.querySelector('.rr-efk-export-to')?.addEventListener('click', () => RRForgeSaveAs.folder(this._lastExportDir || null, chosen => { this._lastExportDir = chosen; this._export({ folder: chosen }); }));
        contentEl.querySelector('.rr-efk-duration').addEventListener('input', (e) => {
            this._effectDuration = this._durationFrames(e.target.value);
            this._scheduleRebuild();
        });
        contentEl.querySelector('.rr-efk-duration').addEventListener('change', (e) => {
            e.target.value = this._effectDuration;
        });
        contentEl.querySelector('.rr-efk-loop').addEventListener('change', (e) => {
            this._loopPreview = e.target.checked;
            this._scheduleRebuild();
        });
        contentEl.querySelector('.rr-efk-randomize').addEventListener('click', () => this._randomize());
        contentEl.querySelector('.rr-efk-presets').addEventListener('change', (e) => this._applyPreset(e.target.value));
        contentEl.querySelector('.rr-efk-preset-save').addEventListener('click', () => this._savePreset());
        contentEl.querySelector('.rr-efk-preset-del').addEventListener('click', () => this._deletePreset());
        this._refreshPresetList();
        contentEl.querySelector('.rr-efk-open').addEventListener('click', () => this._showGallery());
        contentEl.querySelector('.rr-efk-keep').addEventListener('click', () => this.saveDesign());
        contentEl.querySelector('.rr-efk-design-group').addEventListener('change', async (e) => {
            this.designGroup = await RRForgeDesigns.chooseGroup(e.target.value, this.designGroup, (s, v) => this._td(s, v));
            this._renderDesignGroups();
        });
        this._renderDesignGroups();
        this._bindOrbitControls(contentEl.querySelector('.rr-efk-canvas'));

        const nameInput = contentEl.querySelector('.rr-efk-name');
        const recipe = this._recipe();
        const defName = recipe ? this._defaultExportName() : '';
        this._lastAutoExportName = defName;
        // A design opened before the page was drawn keeps the name it was opened with.
        if (this._pendingName != null) {
            nameInput.value = this._pendingName;
            this._customExportName = !!this._pendingName && this._pendingName !== defName;
        } else if (recipe) {
            nameInput.value = defName;
            this._customExportName = false;
        }
        this._pendingName = null;
        if (nameInput) {
            nameInput.addEventListener('input', () => {
                const v = (nameInput.value || '').trim();
                this._customExportName = !!v && v !== this._lastAutoExportName;
            });
        }

        const sidebarEl = contentEl.querySelector('.rr-efk-sidebar');
        if (sidebarEl) sidebarEl.scrollTop = this._sidebarScroll;

        const search = contentEl.querySelector('.rr-efk-search');
        if (search) {
            search.addEventListener('input', () => {
                this._searchTerm = search.value;
                this._filterSidebar();
            });
        }
        this._filterSidebar();

        this._renderLayerBar();
        this._renderParams();
        this._initGizmo();
        this._initPreview();
    }

    /**
     * Refresh everything that depends on the active layer WITHOUT tearing
     * down the preview (layer switches must not restart playback).
     */
    _refreshAfterLayerChange() {
        const layer = this._layer();
        this.contentEl.querySelectorAll('.rr-efk-recipe').forEach(el => {
            const active = el.dataset.recipeId === layer.recipeId;
            el.style.background = active ? 'var(--color-bg-hover)' : 'transparent';
            el.style.borderLeft = `3px solid ${active ? 'var(--color-accent-bright)' : 'transparent'}`;
        });
        this._renderLayerBar();
        this._renderParams();
        this._refreshPresetList();
        const nameInput = this.contentEl.querySelector('.rr-efk-name');
        const nextDefault = this._defaultExportName();
        if (nameInput) {
            const cur = (nameInput.value || '').trim();
            const isAuto = !this._customExportName && (!cur || cur === this._lastAutoExportName);
            if (isAuto) nameInput.value = nextDefault;
        }
        this._lastAutoExportName = nextDefault;
    }

    /**
     * The LAYERS panel (AG-style, below the preview): one card per layer
     * with visibility, reorder, duplicate, delete, opacity and keyframe
     * chips. Click a card to select it — the right panel edits it.
     */
    _renderLayerBar() {
        const bar = this.contentEl && this.contentEl.querySelector('.rr-efk-layerbar');
        if (!bar) return;
        const header = `<div class="lit-section-header rr-gen-head rr-gen-head-inset">
            <span style="flex: 1;">${this._t('efk.layers')}</span>
            <span class="rr-gen-head-meta">${this._stack.length} ${this._stack.length === 1 ? this._t('efk.layerSingular') : this._t('efk.layerPlural')}</span>
        </div>`;
        const cards = this._stack.map((entry, i) => {
            const r = this._recipeOf(entry);
            const active = i === this._activeLayer;
            const kfs = entry.keyframes || [{}];
            this._normalizeKfTimes(entry);
            const kfChips = kfs.map((kf, k) =>
                `<button class="rr-efk-lp-kf rr-btn-chip" data-i="${i}" data-kf="${k}" title="${this._t('efk.kfAtFrame')} ${entry.kfTimes[k]}" style="padding: 1px 9px; font-size: 10px; ${k === (entry.activeKf || 0) ? 'color: var(--color-accent-bright); border-color: var(--color-accent-border-strong); font-weight: 700;' : ''}">${k + 1}</button>`
            ).join('');
            const kfFrameBox = `
                <label class="rr-efk-kf-frame-group" style="display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto; margin-left: auto; font-size: 10px; color: var(--color-text-muted); white-space: nowrap;" title="${this._t('efk.kfFrameField')} ${(entry.activeKf || 0) + 1}">
                    ${this._tx('KF')} ${(entry.activeKf || 0) + 1} · ${this._t('efk.framesLabel')}
                    <input type="number" class="rr-efk-lp-kfframe rr-input" data-i="${i}" min="0" max="3600" step="1"
                           value="${entry.kfTimes[entry.activeKf || 0]}" style="width: 56px; font-size: 10px; padding: 1px 4px;">
                </label>`;
            const btn = (cls, label, title) =>
                `<button class="${cls} rr-btn-chip" data-i="${i}" title="${title}" style="padding: 1px 7px; font-size: 10px;">${label}</button>`;
            return `<div class="rr-efk-lp-card" data-i="${i}" style="border: 1px solid ${active ? 'var(--color-accent-bright)' : 'var(--color-border-subtle)'}; border-radius: 4px; padding: 6px 8px; cursor: pointer; background: ${active ? 'var(--color-bg-hover)' : 'var(--color-bg-input-alt)'}; opacity: ${entry.hidden ? 0.55 : 1}; display: flex; flex-direction: column; gap: 5px;">
                <div style="display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px;">
                    <span style="display: inline-flex; gap: 7px; align-items: center; min-width: 0;">
                        ${btn('rr-efk-lp-eye', entry.hidden
                            ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity:.45"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
                            : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>', this._t('efk.layerVisible'))}
                        <span title="${r ? `${this._tx(r.name)} · ${this._tx(r.category)}` : ''}" style="font-size: 12px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ${entry.hidden ? 'opacity: 0.45;' : ''}">${r ? this._tx(r.name) : '?'}</span>
                    </span>
                    <span style="display: inline-flex; gap: 4px; flex-shrink: 0;">
                        ${btn('rr-efk-lp-up', '▲', this._t('efk.moveUp'))}
                        ${btn('rr-efk-lp-down', '▼', this._t('efk.moveDown'))}
                        ${btn('rr-efk-lp-dup', '⧉', this._t('efk.dupLayer'))}
                        ${this._stack.length > 1 ? btn('rr-efk-lp-del', '✕', this._t('efk.removeStackLayer')) : ''}
                    </span>
                </div>
                <div style="display: grid; grid-template-columns: auto minmax(80px, 1fr) 34px; align-items: center; gap: 8px; border-top: 1px solid var(--color-border-subtle); padding-top: 5px;">
                    <label class="rr-efk-opacity-label" for="rr-efk-opacity-${i}" style="font-size: 10px; color: var(--color-text-muted);">${this._tx('Opacity')}</label>
                    <input id="rr-efk-opacity-${i}" type="range" class="rr-efk-lp-alpha" data-i="${i}" min="0" max="1" step="0.01" value="${entry.opacity ?? 1}" style="width: 100%; min-width: 80px;">
                    <span class="rr-efk-lp-alpha-value" style="font-size: 9px; color: var(--color-text-muted); text-align: right;">${Math.round((entry.opacity ?? 1) * 100)}%</span>
                </div>
                <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
                    <span style="font-size: 9px; color: var(--color-text-muted);">${this._tx('KF')}</span>
                    <span style="display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px;">
                        ${kfChips}
                        <button class="rr-efk-lp-kfadd rr-btn-chip" data-i="${i}" title="${this._t('efk.addKeyframe')}" style="padding: 1px 7px; font-size: 9px;">＋</button>
                        ${kfs.length > 1 ? `<button class="rr-efk-lp-kfdel rr-btn-chip" data-i="${i}" title="${this._t('efk.delKeyframe')}" style="padding: 1px 7px; font-size: 9px;">−</button>` : ''}
                    </span>
                    ${kfFrameBox}
                </div>
            </div>`;
        }).join('');
        bar.innerHTML = `<div style="max-width: 560px; margin: 0 auto; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 6px; padding: 10px 12px;">` + header + `<div style="display: flex; flex-direction: column; gap: 6px;">${cards}</div></div>`;

        const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };
        bar.querySelectorAll('.rr-efk-lp-card').forEach(card => {
            card.addEventListener('click', () => {
                this._activeLayer = +card.dataset.i;
                this._refreshAfterLayerChange();
            });
        });
        bar.querySelectorAll('.rr-efk-lp-eye').forEach(b => b.addEventListener('click', stop(() => {
            const e2 = this._stack[+b.dataset.i];
            e2.hidden = !e2.hidden;
            this._renderLayerBar();
            this._scheduleRebuild();
        })));
        const move = (i, d) => {
            const j = i + d;
            if (j < 0 || j >= this._stack.length) return;
            [this._stack[i], this._stack[j]] = [this._stack[j], this._stack[i]];
            if (this._activeLayer === i) this._activeLayer = j;
            else if (this._activeLayer === j) this._activeLayer = i;
            this._refreshAfterLayerChange();
            this._scheduleRebuild();
        };
        bar.querySelectorAll('.rr-efk-lp-up').forEach(b => b.addEventListener('click', stop(() => move(+b.dataset.i, -1))));
        bar.querySelectorAll('.rr-efk-lp-down').forEach(b => b.addEventListener('click', stop(() => move(+b.dataset.i, 1))));
        bar.querySelectorAll('.rr-efk-lp-dup').forEach(b => b.addEventListener('click', stop(() => {
            const src = this._stack[+b.dataset.i];
            this._stack.splice(+b.dataset.i + 1, 0, JSON.parse(JSON.stringify(src)));
            this._activeLayer = +b.dataset.i + 1;
            this._refreshAfterLayerChange();
            this._scheduleRebuild();
        })));
        bar.querySelectorAll('.rr-efk-lp-del').forEach(b => b.addEventListener('click', stop(() => {
            this._stack.splice(+b.dataset.i, 1);
            if (this._activeLayer >= this._stack.length) this._activeLayer = this._stack.length - 1;
            this._refreshAfterLayerChange();
            this._scheduleRebuild();
        })));
        bar.querySelectorAll('.rr-efk-lp-alpha').forEach(sl => {
            sl.addEventListener('click', (e) => e.stopPropagation());
            sl.addEventListener('input', () => {
                this._stack[+sl.dataset.i].opacity = Number(sl.value);
                const value = sl.closest('.rr-efk-lp-card').querySelector('.rr-efk-lp-alpha-value');
                if (value) value.textContent = `${Math.round(Number(sl.value) * 100)}%`;
                this._scheduleRebuild();
            });
        });
        bar.querySelectorAll('.rr-efk-lp-kf').forEach(b => b.addEventListener('click', stop(() => {
            this._activeLayer = +b.dataset.i;
            this._layer().activeKf = +b.dataset.kf;
            this._refreshAfterLayerChange();
        })));
        bar.querySelectorAll('.rr-efk-lp-kfframe').forEach(inp => {
            inp.addEventListener('click', (e) => e.stopPropagation());
            inp.addEventListener('focus', () => {
                const i = +inp.dataset.i;
                if (this._activeLayer !== i) {
                    this._activeLayer = i;
                    this._renderParams();
                }
            });
            inp.addEventListener('input', () => {
                const i = +inp.dataset.i;
                const entry = this._stack[i];
                this._setKeyframeTime(i, entry.activeKf || 0, inp.value);
                const timingFrame = this.contentEl.querySelector('.rr-efk-params .rr-efk-kf-frame');
                if (timingFrame) timingFrame.value = inp.value;
                const timingStart = this.contentEl.querySelector('[data-timing="start"]');
                if (timingStart && entry.keyframes.length === 1) timingStart.value = entry.start;
                this._scheduleRebuild();
            });
        });
        bar.querySelectorAll('.rr-efk-lp-kfadd').forEach(b => b.addEventListener('click', stop(() => {
            this._activeLayer = +b.dataset.i;
            this._addKeyframe(this._activeLayer);
            this._refreshAfterLayerChange();
            this._scheduleRebuild();
        })));
        bar.querySelectorAll('.rr-efk-lp-kfdel').forEach(b => b.addEventListener('click', stop(() => {
            this._activeLayer = +b.dataset.i;
            if (!this._deleteActiveKeyframe(this._activeLayer)) return;
            this._refreshAfterLayerChange();
            this._scheduleRebuild();
        })));
    }

    /**
     * The same RotationGizmo3D widget the Animation Generator uses,
     * driving the ACTIVE KEYFRAME's orientation. Live drag shows the
     * change immediately via the handle-rotation delta; the debounced
     * rebuild bakes it into the effect (and tweens between keyframes).
     */
    _initGizmo() {
        if (this._gizmo) { this._gizmo.dispose(); this._gizmo = null; }
        const canvas = this.contentEl.querySelector('.rr-efk-gizmo');
        if (!canvas || typeof RotationGizmo3D === 'undefined') return;
        this._gizmo = new RotationGizmo3D(canvas, {
            onChange: (tx, ty, tz) => this._setActiveTilt(tx, ty, tz),
            // trackball drags (see orientApplyDrag) — without this hook the
            // widget's additive Euler editing flips once the object is tilted
            applyDrag: (cur, yawDeg, pitchDeg, rollDeg) =>
                EffekseerGenerator.orientApplyDrag(cur, yawDeg, pitchDeg, rollDeg),
        });
        this._displayTilt = this._activeTilt();
        this._tiltDelta = { x: 0, y: 0, z: 0 };
        this._syncTiltUI();
        const resetBtn = this.contentEl.querySelector('.rr-efk-gizmo-reset');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                this._setActiveTilt(0, 0, 0);
                this._gizmo.setRotation(0, 0, 0);
            });
        }
    }

    /** Preview mouse controls: left-drag rotates the effect (synced with
     *  the gizmo), right/Shift-drag orbits the camera, wheel zooms. */
    _bindOrbitControls(canvas) {
        // The drag handlers live on window (drags continue outside the
        // canvas) and close over the canvas — remove the previous mount's
        // pair or every Forge remount retains another dead GL canvas.
        if (this._orbitCleanup) this._orbitCleanup();
        let mode = null, lastX = 0, lastY = 0;
        const wrap180 = (v) => ((v + 180) % 360 + 360) % 360 - 180;
        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        canvas.addEventListener('mousedown', (e) => {
            mode = (e.button === 2 || e.shiftKey) ? 'camera' : 'effect';
            lastX = e.clientX; lastY = e.clientY;
            canvas.style.cursor = 'grabbing';
        });
        const onOrbitMouseMove = (e) => {
            if (!mode) return;
            const dx = e.clientX - lastX, dy = e.clientY - lastY;
            lastX = e.clientX; lastY = e.clientY;
            if (mode === 'camera') {
                this._camYaw += dx * 0.01;
                this._camPitch += dy * 0.01;
                this._camPitch = Math.max(-1.55, Math.min(1.55, this._camPitch));
            } else {
                // Rotating the object IS editing the gizmo's orientation —
                // one shared state (the active keyframe), two input surfaces.
                // Trackball: rotate the current orientation matrix about the
                // world axes and re-extract continuous ZXY Euler — additive
                // per-axis edits veer/flip once the object is tilted.
                const t = this._activeTilt();
                const n = EffekseerGenerator.orientApplyDrag(t, dx * 0.5, dy * 0.5, 0);
                if (this._gizmo) this._gizmo.setRotation(n.x, n.y, n.z);
                this._setActiveTilt(n.x, n.y, n.z);
            }
        };
        const onOrbitMouseUp = () => {
            mode = null;
            canvas.style.cursor = 'grab';
        };
        const orbitWin = (canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView) || window;
        orbitWin.addEventListener('mousemove', onOrbitMouseMove);
        orbitWin.addEventListener('mouseup', onOrbitMouseUp);
        this._orbitCleanup = () => {
            orbitWin.removeEventListener('mousemove', onOrbitMouseMove);
            orbitWin.removeEventListener('mouseup', onOrbitMouseUp);
            this._orbitCleanup = null;
        };
        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            this._camDist *= e.deltaY > 0 ? 1.1 : 1 / 1.1;
            // Floor keeps the camera OUTSIDE even large shapes — dollying
            // inside a wireframe reads as "rotation/zoom stopped working".
            this._camDist = Math.max(6, Math.min(60, this._camDist));
        }, { passive: false });
    }

    /**
     * Projection matrix matching the game & Database › Animations preview scale
     * (ReactorBattleData.effekseerProjection), with an identical fallback when
     * ReactorBattleData is not loaded.
     */
    static previewProjection(width, height, screenHeight = height) {
        const w = width > 0 ? width : 720;
        const h = height > 0 ? height : 720;
        const screen = screenHeight > 0 ? screenHeight : h;
        const scale = h / screen;
        const rbd = typeof ReactorBattleData !== 'undefined'
            ? ReactorBattleData
            : (typeof globalThis !== 'undefined' ? globalThis.ReactorBattleData : null);
        if (rbd && typeof rbd.effekseerProjection === 'function') {
            return rbd.effekseerProjection(w, h, screen, scale);
        }
        const frame = 4096;
        return [
            scale * frame / w, 0, 0, 0,
            0, scale * frame / h, 0, 0,
            0, 0, 1, -(frame / screen),
            0, 0, 0, 1,
        ];
    }

    /** Column-major orbit view matrix: T(0,0,-dist) · Rx(pitch) · Ry(yaw). */
    _cameraMatrix() {
        const cy = Math.cos(this._camYaw), sy = Math.sin(this._camYaw);
        const cp = Math.cos(this._camPitch), sp = Math.sin(this._camPitch);
        // R = Rx(pitch) · Ry(yaw), then translate along -Z.
        return [
            cy,        sp * sy,   -cp * sy,  0,
            0,         cp,         sp,       0,
            sy,       -sp * cy,    cp * cy,  0,
            0,         0,         -this._camDist, 1,
        ];
    }

    _renderParams() {
        const recipe = this._recipe();
        const host = this.contentEl.querySelector('.rr-efk-params');
        if (!recipe || !host) return;
        const values = this._params();

        const layer = this._layer();
        const kfChips = layer.keyframes.map((kf, i) =>
            `<button class="rr-efk-kf rr-btn-chip" data-kf="${i}" title="${this._t('efk.kfAtFrame')} ${layer.kfTimes[i]}" style="padding: 2px 10px; font-size: 10px; ${i === layer.activeKf ? 'color: var(--color-accent-bright); border-color: var(--color-accent-border-strong); font-weight: 700;' : ''}">${i + 1}</button>`
        ).join('');
        const kfFrameRow = `
            <div class="rr-efk-param-kf-frame-row" style="display: grid; grid-template-columns: minmax(0, 1fr) 64px; align-items: center; gap: 8px; margin-top: 5px; min-width: 0;">
                <label style="min-width: 0; font-size: 10px; color: var(--color-accent-bright); font-weight: 700;">${this._tx('KF')} ${layer.activeKf + 1} · ${this._t('efk.framesLabel')}</label>
                <input type="number" class="rr-efk-kf-frame rr-input" min="0" max="3600" step="1" value="${layer.kfTimes[layer.activeKf]}" style="width: 100%; min-width: 0; box-sizing: border-box; font-size: 11px; padding: 3px 6px;">
            </div>`;
        const dur = (layer.end || 0) > (layer.start || 0) ? layer.end - (layer.start || 0) : 0;
        const timingHtml = `<div class="rr-gen-card" style="border: 1px solid var(--color-border-subtle); border-radius: 4px; padding: 8px; display: flex; flex-direction: column; gap: 8px;">
            <div class="lit-section-header rr-gen-head rr-gen-head-inset">${this._t('efk.timing')}</div>
            <div style="display: flex; align-items: center; gap: 8px;">
                <label class="rr-gen-param-label" style="flex: 1; white-space: nowrap;">${this._t('efk.startFrame')}</label>
                <input type="number" data-timing="start" min="0" max="600" step="1" value="${layer.start || 0}" class="rr-input" style="width: 72px; font-size: 11px; padding: 3px 6px;">
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
                <label class="rr-gen-param-label" style="flex: 1; white-space: nowrap;">${this._t('efk.durationShort')}</label>
                <input type="number" data-timing="duration" min="0" max="1200" step="1" value="${dur}" class="rr-input" style="width: 72px; font-size: 11px; padding: 3px 6px;">
            </div>
            <div style="border-top: 1px solid var(--color-border-subtle); padding-top: 7px;"><label class="rr-gen-param-label" style="display: block; margin-bottom: 4px;">${this._t('efk.keyframes')}</label>
                <div style="display: flex; gap: 4px; flex-wrap: wrap; align-items: center;">
                    ${kfChips}
                    <button class="rr-efk-kf-add rr-btn-chip" title="${this._t('efk.addKeyframe')}" style="padding: 2px 8px; font-size: 10px;">＋</button>
                    ${layer.keyframes.length > 1 ? `<button class="rr-efk-kf-del rr-btn-chip" title="${this._t('efk.delKeyframe')}" style="padding: 2px 8px; font-size: 10px;">−</button>` : ''}
                </div>
                ${kfFrameRow}
                ${layer.keyframes.length > 1 ? `<div style="font-size: 10px; color: var(--color-accent-bright); margin-top: 4px; font-weight: 700;">${this._t('efk.editingKf')} ${layer.activeKf + 1} / ${layer.keyframes.length}</div>` : ''}
                <div style="font-size: 9px; line-height: 1.35; color: var(--color-text-muted); margin-top: 5px;">${this._t('efk.kfHint')}</div>
            </div>
        </div>`;

        // The number beside each slider takes a typed value (RRSliderNumbers): Enter or leaving it moves the slider.
        globalThis.RRSliderNumbers?.bind(host);
        host.innerHTML = timingHtml + recipe.params.map(s => {
            const v = values[s.key];
            if (s.type === 'layers') return this._renderLayerCards(recipe);
            const label = `<label class="rr-gen-param-label" style="display: block; margin-bottom: 4px;">${this._tx(s.label)}</label>`;
            if (s.type === 'color') {
                return `<div>${label}<button type="button" class="rr-color-swatch-btn rr-efk-color" data-ckey="${s.key}" title="${this._tx('Click to choose color')}" style="background: ${this._safeColor(v)}; width: 100%; height: 26px; display: block;"></button></div>`;
            }
            if (s.type === 'toggle') {
                return `<div style="display: flex; align-items: center; gap: 8px;"><input type="checkbox" data-param="${s.key}" ${v ? 'checked' : ''} style="cursor: pointer;"><span style="font-size: 11px; color: var(--color-text-muted);">${this._tx(s.label)}</span></div>`;
            }
            if (s.type === 'select') {
                const opts = s.options.map(o => `<option value="${o.value}" ${o.value === v ? 'selected' : ''}>${this._tx(o.label)}</option>`).join('');
                return `<div>${label}<select data-param="${s.key}" class="rr-input" style="width: 100%; font-size: 12px; padding: 4px 6px;">${opts}</select></div>`;
            }
            if (s.type === 'text') {
                const esc = String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                return `<div>${label}<input type="text" data-param="${s.key}" class="rr-input" maxlength="${s.maxLen || 48}" value="${esc}" placeholder="${this._tx(s.label)}" style="width: 100%; font-size: 12px; padding: 4px 6px;"></div>`;
            }
            if (s.type === 'textarea') {
                const esc = String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
                return `<div>${label}<textarea data-param="${s.key}" class="rr-input" maxlength="${s.maxLen || 500}" rows="5" placeholder="${this._tx(s.label)}" style="width: 100%; font-size: 12px; padding: 4px 6px; resize: vertical; font-family: monospace;">${esc}</textarea></div>`;
            }
            if (s.type === 'texture') {
                // AG-style texture picker: filename display + pick + clear.
                // The picked file is copied into <project>/effects/Texture/.
                return `<div>${label}
                    <div style="display: flex; gap: 4px; align-items: center;">
                        <div data-tex-name="${s.key}" style="flex: 1; padding: 4px 8px; background: var(--color-bg-input-alt); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 11px; color: var(--color-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${this._escapeHtml(v || this._tx('(none)'))}</div>
                        <button class="rr-efk-tex-pick rr-btn-chip" data-key="${s.key}" title="${this._tx('Pick texture image (copied into effects/Texture/)')}" style="padding: 4px 10px; font-size: 11px;">…</button>
                        <button class="rr-efk-tex-clear rr-btn-chip" data-key="${s.key}" title="${this._tx('Clear (use built-in texture)')}" style="padding: 4px 8px; font-size: 11px;">✕</button>
                    </div>
                </div>`;
            }
            const numericValue = Number.isFinite(Number(v)) ? Number(v) : (Number(s.min) || 0);
            return `<div>${label}<div style="display: flex; align-items: center; gap: 8px;"><input type="range" data-param="${s.key}" min="${s.min}" max="${s.max}" step="${s.step || 1}" value="${numericValue}" style="flex: 1;"><input type="number" data-param-value="${s.key}" class="rr-gen-param-val rr-slider-num" data-no-stepper min="${s.min}" max="${s.max}" step="any" value="${numericValue}" title="${this._tx('Type a value, then Enter')}"></div></div>`;
        }).join('');

        const kfFrameInput = host.querySelector('.rr-efk-kf-frame');
        if (kfFrameInput) {
            kfFrameInput.addEventListener('input', () => {
                const l = this._layer();
                this._setKeyframeTime(this._activeLayer, l.activeKf, kfFrameInput.value);
                const timingStart = host.querySelector('[data-timing="start"]');
                if (timingStart && l.keyframes.length === 1) timingStart.value = l.start;
                this._renderLayerBar();
                this._scheduleRebuild();
            });
        }
        host.querySelectorAll('.rr-efk-kf').forEach(btn => {
            btn.addEventListener('click', () => {
                this._layer().activeKf = +btn.dataset.kf;
                this._renderParams();
                this._renderLayerBar();
            });
        });
        const kfAdd = host.querySelector('.rr-efk-kf-add');
        if (kfAdd) kfAdd.addEventListener('click', () => {
            this._addKeyframe(this._activeLayer);
            this._renderParams();
            this._renderLayerBar();
            this._scheduleRebuild();
        });
        const kfDel = host.querySelector('.rr-efk-kf-del');
        if (kfDel) kfDel.addEventListener('click', () => {
            if (!this._deleteActiveKeyframe(this._activeLayer)) return;
            this._renderParams();
            this._renderLayerBar();
            this._scheduleRebuild();
        });

        host.querySelectorAll('[data-timing]').forEach(input => {
            input.addEventListener('input', () => {
                const l = this._layer();
                const v = Math.max(0, Number(input.value) || 0);
                if (input.dataset.timing === 'start') {
                    this._setLayerStart(this._activeLayer, v);
                    const selectedFrame = host.querySelector('.rr-efk-kf-frame');
                    if (selectedFrame) selectedFrame.value = l.kfTimes[l.activeKf];
                    this._renderLayerBar();
                } else {
                    l.end = v > 0 ? (l.start || 0) + v : 0;   // duration (0 = endless)
                }
                this._scheduleRebuild();
            });
        });

        host.querySelectorAll('[data-param]').forEach(input => {
            input.addEventListener('input', () => {
                const key = input.dataset.param;
                const schema = recipe.params.find(s => s.key === key);
                let value;
                if (schema.type === 'toggle') value = input.checked;
                else if (schema.type === 'color' || schema.type === 'select' || schema.type === 'text' || schema.type === 'textarea') value = input.value;
                else value = Number(input.value);
                if (schema.type === 'select' || schema.type === 'toggle' || schema.type === 'text' || schema.type === 'textarea') {
                    // STRUCTURAL param: keyframes must stay in lockstep or
                    // their node trees can't be paired for transitions.
                    for (const kf of this._layer().keyframes) kf[key] = value;
                } else {
                    this._values()[key] = value;
                }
                rrSliderShow(host.querySelector(`[data-param-value="${key}"]`), value);
                this._scheduleRebuild();
            });
        });

        host.querySelectorAll('.rr-efk-color').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const key = btn.dataset.ckey;
                this._openColorPicker(btn, this._values()[key] || '#ffffff', (hex) => {
                    this._values()[key] = hex;
                    this._scheduleRebuild();
                });
            });
        });

        this._wireLayerCards(recipe, host);

        host.querySelectorAll('.rr-efk-tex-pick').forEach(btn => {
            btn.addEventListener('click', () => this._pickTexture(btn.dataset.key));
        });
        host.querySelectorAll('.rr-efk-tex-clear').forEach(btn => {
            btn.addEventListener('click', () => {
                this._values()[btn.dataset.key] = '';
                const nameEl = host.querySelector(`[data-tex-name="${btn.dataset.key}"]`);
                if (nameEl) nameEl.textContent = this._tx('(none)');
                this._scheduleRebuild();
            });
        });

        // Every path that changes the active layer/keyframe re-renders this
        // panel, so syncing HERE (instead of in each handler) guarantees the
        // gizmo always shows the active keyframe's stored orientation.
        this._syncTiltUI();
    }

    /**
     * AG-style texture pick: copy the chosen image into the project's
     * effects/Texture/ (the engine's texture root for effects) and store
     * the basename as the param value. PNG/JPEG only — those are the
     * formats the Effekseer runtime's image loader accepts.
     */
    _pickTexture(key) {
        const recipe = this._recipe();
        const project = this.projectController && this.projectController.getCurrentProject();
        if (!recipe) return;
        if (!project) { this._status(this._t('efk.noProject'), true); return; }

        const ownerDoc = this.contentEl?.ownerDocument || document;
        const input = ownerDoc.createElement('input');
        input.type = 'file';
        input.accept = 'image/png,image/jpeg';
        input.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
                const fs = require('fs');
                const path = require('path');
                this._syncCustomTexProject(project.path);
                // Hash-stamp the copied filename: the runtime caches
                // textures by PATH, so re-using a name would show the old
                // pixels until restart.
                // Every byte and the length: a sample of every 997th byte gave
                // every PNG under 1 KB the same name, so a second small texture
                // of the same name was never written and the first one showed.
                const srcPath = file.path || null;
                const raw = srcPath ? fs.readFileSync(srcPath) : new Uint8Array(await file.arrayBuffer());
                let h = 5381 ^ raw.length;
                for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw[i]) >>> 0;
                const sourceName = srcPath || file.name || 'texture.png';
                const ext = path.extname(sourceName) || '.png';
                const stem = path.basename(sourceName, ext).replace(/[^A-Za-z0-9_-]/g, '') || 'texture';
                const baseName = `${stem}_${h.toString(36)}${ext}`;
                const destDir = path.join(project.path, 'effects', 'Texture');
                fs.mkdirSync(destDir, { recursive: true });
                const destPath = path.join(destDir, baseName);
                if (!fs.existsSync(destPath)) fs.writeFileSync(destPath, raw);
                this._customTexCache.delete(baseName);   // re-read fresh bytes
                // Per-KEYFRAME texture: differing textures across keyframes
                // compile to a cross-fade (earth dissolves into mars).
                this._values()[key] = baseName;
                // A texture only visibly wraps the shape in Solid style —
                // on a wireframe it just tints the struts. Flip the Style
                // dropdown across all keyframes so picking a texture "just works"
                // without desyncing structural params.
                const styleParam = recipe.params.find(s =>
                    s.key === 'style' && s.type === 'select' &&
                    s.options.some(o => o.value === 'solid'));
                if (styleParam) {
                    for (const kf of this._layer().keyframes) kf.style = 'solid';
                }
                this._renderParams();   // refresh dropdown + texture name
                this._scheduleRebuild();
            } catch (err) {
                console.error('EffekseerGenerator: texture pick failed:', err);
                this._status(`${this._t('efk.exportFailed')}: ${err.message}`, true);
            }
        });
        input.click();
    }

    /**
     * Interface recipes declare `bake`: the standard Animation Generator's
     * actual render function is rendered frame-by-frame into a sprite-sheet
     * texture, which the effect plays back via UV animation (type 2). That
     * gives pixel parity with the 2D originals for panel/HUD animations.
     * @returns {{canvas, dataUrl}|null} cached by recipe + mapped AG params
     */
    _bakedSheet(recipe, params) {
        if (!recipe.bake || typeof RR_ANIMATION_REGISTRY === 'undefined') return null;
        const bake = recipe.bake;
        const anim = RR_ANIMATION_REGISTRY.find(a => a.id === bake.animationId);
        if (!anim) return null;

        const agParams = {};
        for (const s of anim.params) agParams[s.key] = s.default;
        Object.assign(agParams, bake.map ? bake.map(params) : {});

        const key = `${recipe.id}|${JSON.stringify(agParams)}`;
        if (!(this._bakeCache instanceof Map)) this._bakeCache = new Map();
        if (this._bakeCache.has(key)) return this._bakeCache.get(key);

        const frames = bake.frames || 64;
        const cell = bake.cell || 128;
        const cols = bake.cols || 8;
        const rows = Math.ceil(frames / cols);
        const sheet = document.createElement('canvas');
        sheet.width = cols * cell;
        sheet.height = rows * cell;
        const sctx = sheet.getContext('2d', { willReadFrequently: true });
        const frameCanvas = document.createElement('canvas');
        frameCanvas.width = cell;
        frameCanvas.height = cell;
        const fctx = frameCanvas.getContext('2d', { willReadFrequently: true });
        for (let i = 0; i < frames; i++) {
            fctx.clearRect(0, 0, cell, cell);
            try {
                anim.render(fctx, cell, cell, i, frames, agParams);
            } catch (e) {
                console.error(`EffekseerGenerator: bake frame ${i} of ${bake.animationId} failed:`, e);
            }
            sctx.drawImage(frameCanvas, (i % cols) * cell, Math.floor(i / cols) * cell);
        }
        const entry = { key, canvas: sheet, dataUrl: sheet.toDataURL('image/png') };
        this._bakeCache.set(key, entry);
        if (this._bakeCache.size > 8) this._bakeCache.delete(this._bakeCache.keys().next().value);
        return entry;
    }

    /** path → {text, mode} map of every visible layer's user-text textures
     *  (Display Text strips + Paragraph Text pages) across all keyframes. */
    _userTextMap() {
        const map = new Map();
        for (const entry of this._stack) {
            const r = this._recipeOf(entry);
            if (!r || !r.textTextures || entry.hidden) continue;
            const kfs = Array.isArray(entry.keyframes) && entry.keyframes.length ? entry.keyframes : [entry.values || {}];
            for (const kf of kfs) {
                const lp = RR_EfkRecipeUtil.resolveParams(r, kf);
                for (const t of r.textTextures(lp)) map.set(t.path, { text: t.text, mode: t.mode || 'strip' });
            }
        }
        return map;
    }

    /** Encode Buffer or Uint8Array to base64 safely (works on WebHost Uint8Array). */
    static _bytesToBase64(bytes) {
        if (typeof Buffer !== 'undefined' && Buffer.isBuffer(bytes)) return bytes.toString('base64');
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
            const buf = Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
            if (Buffer.isBuffer(buf)) return buf.toString('base64');
        }
        let bin = '';
        for (let i = 0; i < u8.length; i += 8192) {
            bin += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
        }
        return btoa(bin);
    }

    /** Data URL for a custom texture living at <project>/effects/Texture/<name>. */
    _customTextureDataUrl(baseName) {
        const project = this.projectController && this.projectController.getCurrentProject();
        if (!project) return null;
        this._syncCustomTexProject(project.path);
        if (!this._customTexCache.has(baseName)) {
            try {
                const fs = require('fs');
                const path = require('path');
                const bytes = fs.readFileSync(path.join(project.path, 'effects', 'Texture', baseName));
                const mime = /\.jpe?g$/i.test(baseName) ? 'image/jpeg' : 'image/png';
                this._customTexCache.set(baseName, `data:${mime};base64,${EffekseerGenerator._bytesToBase64(bytes)}`);
            } catch (e) {
                console.error('EffekseerGenerator: custom texture read failed:', e);
                return null;
            }
        }
        return this._customTexCache.get(baseName);
    }

    /**
     * Randomize the current recipe's parameters (the AG has the same
     * feature). Ranges land on their step grid, colors get a random hue
     * at pleasant saturation/lightness, selects/toggles roll the dice.
     * Texture params and anything in recipe.noRandomize are left alone.
     */
    _randomize() {
        const recipe = this._recipe();
        if (!recipe) return;
        const skip = new Set(recipe.noRandomize || []);
        const layer = this._layer();
        const onLaterKf = layer.keyframes.length > 1 && layer.activeKf > 0;
        const TWEENABLE = new Set(['size', 'opacity', 'spin', 'spinX', 'spinY', 'spinZ']);
        const vals = this._values();
        const hslHex = (h, sat, l) => {
            const f = (n) => {
                const k = (n + h / 30) % 12;
                const a = sat * Math.min(l, 1 - l);
                return Math.round(255 * (l - a * Math.max(-1, Math.min(1, Math.min(k - 3, 9 - k)))))
                    .toString(16).padStart(2, '0');
            };
            return `#${f(0)}${f(8)}${f(4)}`;
        };
        for (const s of recipe.params) {
            if (skip.has(s.key) || s.type === 'texture' || s.type === 'text' || s.type === 'textarea') continue;
            // On keyframe 2+ only roll values the compiler can TWEEN —
            // randomizing structure desyncs the keyframe trees and kills
            // the transition (looks like "randomize broke the sliders").
            if (onLaterKf && s.type !== 'color' && !(s.type === 'range' && TWEENABLE.has(s.key))) continue;
            if (s.type === 'range') {
                const step = s.step || 1;
                const raw = s.min + Math.random() * (s.max - s.min);
                vals[s.key] = Math.min(s.max, Math.max(s.min, Math.round(raw / step) * step));
                if (step < 1) vals[s.key] = +vals[s.key].toFixed(3);
            } else if (s.type === 'color') {
                vals[s.key] = hslHex(Math.random() * 360, 0.65 + Math.random() * 0.35, 0.5 + Math.random() * 0.25);
            } else if (s.type === 'toggle') {
                vals[s.key] = Math.random() < 0.5;
            } else if (s.type === 'select') {
                vals[s.key] = s.options[Math.floor(Math.random() * s.options.length)].value;
            }
        }
        this._renderParams();
        this._scheduleRebuild();
    }

    /** Filter the recipe sidebar by the search term (like the AG search). */
    _filterSidebar() {
        const sidebar = this.contentEl && this.contentEl.querySelector('.rr-efk-sidebar');
        if (!sidebar) return;
        const term = (this._searchTerm || '').trim().toLowerCase();
        let currentCat = null;
        let catHasMatch = false;
        const flushCat = () => {
            if (currentCat) currentCat.style.display = catHasMatch ? '' : 'none';
        };
        for (const el of sidebar.querySelectorAll('.rr-efk-cat, .rr-efk-recipe')) {
            if (el.classList.contains('rr-efk-cat')) {
                flushCat();
                currentCat = el;
                catHasMatch = false;
            } else {
                const match = !term || el.textContent.toLowerCase().includes(term);
                // 'grid', NOT '' — resetting display to '' erases the row's
                // inline grid layout and the ＋ button collapses onto the
                // text (this silently undid every alignment fix).
                el.style.display = match ? 'grid' : 'none';
                if (match) catHasMatch = true;
            }
        }
        flushCat();
    }

    // ── Composer: layer cards with keyframe timing ───────────────────────

    /** The composer's working layer array (copy-on-write from defaults). */
    _composerLayers(recipe) {
        const vals = this._values();
        if (!Array.isArray(vals.layers)) {
            vals.layers = JSON.parse(JSON.stringify(recipe.composer.defaults));
        }
        return vals.layers;
    }

    /**
     * Themed color picker popup — same look and behavior as the standard
     * Animation Generator page (hex field, saturation/value area, hue
     * strip; styled by the shared .rr-color-popup rules in theme.css).
     * Callback-based: onChange(hex) fires live as the user drags.
     */
    _openColorPicker(swatchEl, initialColor, onChange) {
        this._closeColorPicker();
        initialColor = (initialColor || '#ffffff').toUpperCase();

        const hexToRgb = (h) => {
            const t = h.replace('#', '');
            return [parseInt(t.substr(0, 2), 16), parseInt(t.substr(2, 2), 16), parseInt(t.substr(4, 2), 16)];
        };
        const rgbToHex = (r, g, b) => '#' + [r, g, b].map(c =>
            Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')
        ).join('').toUpperCase();
        const rgbToHsv = (r, g, b) => {
            r /= 255; g /= 255; b /= 255;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const v = max, d = max - min;
            const sat = max === 0 ? 0 : d / max;
            let h = 0;
            if (d !== 0) {
                if      (max === r) h = ((g - b) / d) % 6;
                else if (max === g) h = (b - r) / d + 2;
                else                h = (r - g) / d + 4;
                h *= 60;
                if (h < 0) h += 360;
            }
            return [h, sat, v];
        };
        const hsvToRgb = (h, sat, v) => {
            const c = v * sat;
            const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
            const m = v - c;
            let r = 0, g = 0, b = 0;
            if      (h < 60)  { r = c; g = x; }
            else if (h < 120) { r = x; g = c; }
            else if (h < 180) { g = c; b = x; }
            else if (h < 240) { g = x; b = c; }
            else if (h < 300) { r = x; b = c; }
            else              { r = c; b = x; }
            return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
        };

        let [r0, g0, b0] = hexToRgb(initialColor);
        let [curH, curS, curV] = rgbToHsv(r0, g0, b0);

        const doc = swatchEl?.ownerDocument || this.contentEl?.ownerDocument || document;
        const win = doc.defaultView || window;
        const popup = doc.createElement('div');
        popup.className = 'rr-color-popup';
        popup.innerHTML = `
            <div class="rr-color-popup-row">
                <div class="rr-color-popup-preview" style="background: ${initialColor};"></div>
                <input type="text" class="rr-color-popup-hex" value="${initialColor}" maxlength="7" spellcheck="false">
            </div>
            <div class="rr-color-popup-sv">
                <div class="rr-color-popup-sv-cursor"></div>
            </div>
            <div class="rr-color-popup-hue">
                <div class="rr-color-popup-hue-cursor"></div>
            </div>
        `;
        doc.body.appendChild(popup);

        const hexInput  = popup.querySelector('.rr-color-popup-hex');
        const preview   = popup.querySelector('.rr-color-popup-preview');
        const svArea    = popup.querySelector('.rr-color-popup-sv');
        const svCursor  = popup.querySelector('.rr-color-popup-sv-cursor');
        const hueStrip  = popup.querySelector('.rr-color-popup-hue');
        const hueCursor = popup.querySelector('.rr-color-popup-hue-cursor');

        const refreshSvBackground = () => {
            svArea.style.background =
                `linear-gradient(to bottom, transparent, #000), ` +
                `linear-gradient(to right, #fff, hsl(${curH}, 100%, 50%))`;
        };
        const positionCursors = () => {
            svCursor.style.left = `${curS * 100}%`;
            svCursor.style.top  = `${(1 - curV) * 100}%`;
            hueCursor.style.left = `${(curH / 360) * 100}%`;
        };
        const commit = (hex, source) => {
            preview.style.background = hex;
            swatchEl.style.background = hex;
            if (source !== 'hex') hexInput.value = hex;
            onChange(hex);
        };
        const applyHsv = (source) => {
            const [r, g, b] = hsvToRgb(curH, curS, curV);
            commit(rgbToHex(r, g, b), source);
        };
        const applyHex = (hex) => {
            if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
            hex = hex.toUpperCase();
            const [r, g, b] = hexToRgb(hex);
            const [h, sat, v] = rgbToHsv(r, g, b);
            if (sat > 0.01) curH = h;   // keep hue steady on grayscale input
            curS = sat; curV = v;
            refreshSvBackground();
            positionCursors();
            commit(hex, 'hex');
        };

        refreshSvBackground();
        positionCursors();

        hexInput.addEventListener('input', () => {
            let v = hexInput.value.trim();
            if (v && v[0] !== '#') v = '#' + v;
            applyHex(v);
        });

        const drag = (area, apply) => {
            area.addEventListener('mousedown', (e) => {
                e.preventDefault();
                apply(e);
                const move = (ev) => apply(ev);
                const up = () => {
                    doc.removeEventListener('mousemove', move);
                    doc.removeEventListener('mouseup', up);
                };
                doc.addEventListener('mousemove', move);
                doc.addEventListener('mouseup', up);
            });
        };
        drag(svArea, (e) => {
            const rect = svArea.getBoundingClientRect();
            curS = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            curV = 1 - Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
            positionCursors();
            applyHsv('sv');
        });
        drag(hueStrip, (e) => {
            const rect = hueStrip.getBoundingClientRect();
            curH = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 360;
            refreshSvBackground();
            positionCursors();
            applyHsv('hue');
        });

        const popW = popup.offsetWidth  || 232;
        const popH = popup.offsetHeight || 220;
        const rect = swatchEl.getBoundingClientRect();
        let px = rect.left + rect.width / 2 - popW / 2;
        let py = rect.bottom + 6;
        px = Math.max(8, Math.min(px, win.innerWidth  - popW - 8));
        py = Math.max(8, Math.min(py, win.innerHeight - popH - 8));
        popup.style.left = `${px}px`;
        popup.style.top  = `${py}px`;

        const closeHandler = (e) => {
            if (popup.contains(e.target) || e.target === swatchEl) return;
            this._closeColorPicker();
        };
        popup._doc = doc;
        popup._closeHandler = closeHandler;
        popup._closeTimer = setTimeout(() => {
            popup._closeTimer = null;
            if (this._colorPopup === popup) doc.addEventListener('click', closeHandler);
        }, 0);
        this._colorPopup = popup;
    }

    _closeColorPicker() {
        if (!this._colorPopup) return;
        const popup = this._colorPopup;
        this._colorPopup = null;
        if (popup._closeTimer) {
            clearTimeout(popup._closeTimer);
            popup._closeTimer = null;
        }
        if (popup._closeHandler) {
            (popup._doc || document).removeEventListener('click', popup._closeHandler);
        }
        popup.remove();
    }

    _renderLayerCards(recipe) {
        const layers = this._composerLayers(recipe);
        const { schemas, labels } = recipe.composer;
        const field = (idx, s, v) => {
            const lab = `<label class="rr-gen-param-label" style="display: block; margin-bottom: 3px;">${this._tx(s.label)}</label>`;
            const data = `data-lidx="${idx}" data-lkey="${s.key}"`;
            if (s.type === 'color') {
                return `<div>${lab}<button type="button" class="rr-color-swatch-btn rr-efk-lcolor" data-clidx="${idx}" data-clkey="${s.key}" title="${this._tx('Click to choose color')}" style="background: ${this._safeColor(v)}; width: 100%; height: 22px; display: block;"></button></div>`;
            }
            if (s.type === 'toggle') {
                return `<div style="display: flex; align-items: center; gap: 6px; padding-top: 12px;"><input type="checkbox" ${data} ${v ? 'checked' : ''} style="cursor: pointer;"><span style="font-size: 10px; color: var(--color-text-muted);">${this._tx(s.label)}</span></div>`;
            }
            if (s.type === 'select') {
                const opts = s.options.map(o => `<option value="${o.value}" ${o.value === v ? 'selected' : ''}>${this._tx(o.label)}</option>`).join('');
                return `<div>${lab}<select ${data} class="rr-input" style="width: 100%; font-size: 11px; padding: 2px 4px;">${opts}</select></div>`;
            }
            const numericValue = Number.isFinite(Number(v)) ? Number(v) : (Number(s.min) || 0);
            return `<div>${lab}<div style="display: flex; align-items: center; gap: 5px;"><input type="range" ${data} min="${s.min}" max="${s.max}" step="${s.step || 1}" value="${numericValue}" style="flex: 1;"><input type="number" data-lval="${idx}:${s.key}" class="rr-gen-param-val rr-slider-num" data-no-stepper min="${s.min}" max="${s.max}" step="any" value="${numericValue}" title="${this._tx('Type a value, then Enter')}"></div></div>`;
        };

        const cards = layers.map((ly, idx) => {
            const schema = schemas[ly.kind];
            if (!schema) return '';
            const fields = schema.map(s => field(idx, s, ly[s.key] ?? s.default)).join('');
            return `<div class="rr-gen-card" style="border: 1px solid var(--color-border); border-radius: 4px; padding: 8px; display: flex; flex-direction: column; gap: 6px; background: var(--color-bg-surface);">
                <div class="lit-section-header rr-gen-head rr-gen-head-inset">
                    <span style="flex: 1;">${idx + 1}. ${this._tx(labels[ly.kind] || ly.kind)}</span>
                    <span style="display: flex; gap: 4px;">
                        <button class="rr-efk-layer-dup rr-btn-chip" data-lidx="${idx}" title="${this._t('efk.dupLayer')}" style="padding: 1px 7px; font-size: 10px;">⧉</button>
                        <button class="rr-efk-layer-del rr-btn-chip" data-lidx="${idx}" title="${this._t('efk.delLayer')}" style="padding: 1px 7px; font-size: 10px;">✕</button>
                    </span>
                </div>
                ${fields}
            </div>`;
        }).join('');

        const addOpts = Object.keys(schemas)
            .map(k => `<option value="${k}">${this._tx(labels[k] || k)}</option>`).join('');
        return `${cards}
            <div style="display: flex; gap: 5px; align-items: center;">
                <select class="rr-efk-layer-add rr-input" style="flex: 1; font-size: 11px; padding: 3px 5px;">
                    <option value="">${this._t('efk.addLayer')}…</option>${addOpts}
                </select>
            </div>`;
    }

    _wireLayerCards(recipe, host) {
        if (!recipe.composer) return;
        const layers = this._composerLayers(recipe);
        const schemas = recipe.composer.schemas;

        host.querySelectorAll('[data-lkey]').forEach(input => {
            input.addEventListener('input', () => {
                const idx = +input.dataset.lidx;
                const key = input.dataset.lkey;
                const schema = (schemas[layers[idx].kind] || []).find(s => s.key === key);
                if (!layers[idx] || !schema) return;
                let value;
                if (schema.type === 'toggle') value = input.checked;
                else if (schema.type === 'color' || schema.type === 'select') value = input.value;
                else value = Number(input.value);
                layers[idx][key] = value;
                rrSliderShow(host.querySelector(`[data-lval="${idx}:${key}"]`), value);
                this._scheduleRebuild();
            });
        });
        host.querySelectorAll('.rr-efk-lcolor').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const idx = +btn.dataset.clidx;
                const key = btn.dataset.clkey;
                if (!layers[idx]) return;
                this._openColorPicker(btn, layers[idx][key] || '#ffffff', (hex) => {
                    layers[idx][key] = hex;
                    this._scheduleRebuild();
                });
            });
        });
        host.querySelectorAll('.rr-efk-layer-del').forEach(btn => {
            btn.addEventListener('click', () => {
                layers.splice(+btn.dataset.lidx, 1);
                this._renderParams();
                this._scheduleRebuild();
            });
        });
        host.querySelectorAll('.rr-efk-layer-dup').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = +btn.dataset.lidx;
                layers.splice(idx + 1, 0, JSON.parse(JSON.stringify(layers[idx])));
                this._renderParams();
                this._scheduleRebuild();
            });
        });
        const add = host.querySelector('.rr-efk-layer-add');
        if (add) {
            add.addEventListener('change', () => {
                const kind = add.value;
                if (!kind || !schemas[kind]) return;
                const layer = { kind };
                for (const s of schemas[kind]) layer[s.key] = s.default;
                layers.push(layer);
                this._renderParams();
                this._scheduleRebuild();
            });
        }
    }

    // ── Presets: named parameter sets, stored per project ────────────────
    // <project>/forge/effekseer_generator/presets.json:
    //   { "<recipeId>": { "<presetName>": { param: value, … } } }

    _presetFile() {
        const project = this.projectController && this.projectController.getCurrentProject();
        if (!project) return null;
        const path = require('path');
        return path.join(project.path, 'forge', 'effekseer_generator', 'presets.json');
    }

    _loadPresets() {
        const file = this._presetFile();
        if (!file) return {};
        if (this._presetsCache && this._presetsCache.file === file) {
            return this._presetsCache.data;
        }
        let data = {};
        try {
            data = JSON.parse(require('fs').readFileSync(file, 'utf8'));
        } catch (e) {
            data = {};
        }
        this._presetsCache = { file, data };
        return data;
    }

    _writePresets(all) {
        const file = this._presetFile();
        if (!file) { this._status(this._t('efk.noProject'), true); return false; }
        try {
            const fs = require('fs');
            const path = require('path');
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(all, null, 2));
            this._presetsCache = { file, data: all };
            return true;
        } catch (e) {
            console.error('EffekseerGenerator: preset write failed:', e);
            this._status(String(e.message), true);
            return false;
        }
    }

    _refreshPresetList(selected = '') {
        const sel = this.contentEl && this.contentEl.querySelector('.rr-efk-presets');
        const recipe = this._recipe();
        if (!sel || !recipe) return;
        const names = Object.keys(this._loadPresets()[recipe.id] || {}).sort();
        sel.innerHTML = [
            `<option value="">${this._t('efk.presets')}…</option>`,
            ...names.map((n) => `<option value="${this._escapeHtml(n)}" ${n === selected ? 'selected' : ''}>${this._escapeHtml(n)}</option>`),
        ].join('');
    }

    _applyPreset(name) {
        const recipe = this._recipe();
        if (!recipe || !name) return;
        const preset = (this._loadPresets()[recipe.id] || {})[name];
        if (!preset) return;
        const STRUCTURAL = new Set(['select', 'toggle', 'text', 'textarea']);
        const layer = this._layer();
        const target = this._values();
        for (const k of Object.keys(target)) delete target[k];
        Object.assign(target, JSON.parse(JSON.stringify(preset)));
        if (layer.keyframes.length > 1) {
            for (const s of recipe.params) {
                if (!STRUCTURAL.has(s.type)) continue;
                for (const kf of layer.keyframes) {
                    if (Object.prototype.hasOwnProperty.call(target, s.key)) kf[s.key] = target[s.key];
                    else delete kf[s.key];
                }
            }
        }
        this._renderParams();
        this._scheduleRebuild();
    }

    async _savePreset() {
        const recipe = this._recipe();
        if (!recipe) return;
        const typed = await RRDialog.prompt(this._t('efk.presetName'), { title: this._tx('Save Preset'), value: '', ok: this._tx('Save') });
        const name = (typed || '').trim();
        // The preset is for the recipe that was in the panel when the name was asked.
        if (!name || this._recipe() !== recipe) return;
        const all = this._loadPresets();
        if (!all[recipe.id]) all[recipe.id] = {};
        all[recipe.id][name] = { ...this._params() };
        if (this._writePresets(all)) {
            this._refreshPresetList(name);
            this._status(`${this._t('efk.presetSaved')} "${name}"`);
        }
    }

    _deletePreset() {
        const recipe = this._recipe();
        const sel = this.contentEl.querySelector('.rr-efk-presets');
        if (!recipe || !sel || !sel.value) return;
        const all = this._loadPresets();
        if (all[recipe.id]) {
            delete all[recipe.id][sel.value];
            if (this._writePresets(all)) this._refreshPresetList();
        }
    }

    _defaultExportName() {
        const names = this._stack
            .map(e => this._recipeOf(e))
            .filter(Boolean)
            .map(r => r.name.replace(/[^A-Za-z0-9]/g, ''));
        return names.length ? [...new Set(names)].join('_').slice(0, 48) : 'Effect';
    }

    _status(msg, isError = false) {
        const el = this.contentEl && this.contentEl.querySelector('.rr-efk-status');
        if (el) {
            el.textContent = msg;
            el.style.color = isError ? '#ff6666' : 'var(--color-text-muted)';
        }
    }

    /** Message centered on the preview canvas ('' to clear). */
    _overlay(msg, isError = false) {
        const el = this.contentEl && this.contentEl.querySelector('.rr-efk-overlay');
        if (el) {
            el.textContent = msg;
            el.style.color = isError ? '#ff6666' : 'var(--color-text-muted)';
        }
    }

    _updatePlayButton() {
        const btn = this.contentEl && this.contentEl.querySelector('.rr-efk-play');
        if (!btn) return;
        const playIcon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="5,3 21,12 5,21"/></svg>';
        const pauseIcon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="5" y="4" width="4.5" height="16" rx="0.5"/><rect x="14.5" y="4" width="4.5" height="16" rx="0.5"/></svg>';
        btn.innerHTML = this._playing
            ? `${pauseIcon} ${this._t('efk.pause')}`
            : `${playIcon} ${this._t('efk.play')}`;
    }

    // ── Preview ──────────────────────────────────────────────────────────

    _teardownPreview() {
        this._offPreviewWake?.();
        this._offPreviewWake = null;
        this._generation++;
        this._playing = false;
        this._efkLoading = false;
        if (this._gizmo) { this._gizmo.dispose(); this._gizmo = null; }
        if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }
        clearTimeout(this._rebuildTimer);
        clearTimeout(this._watchdogTimer);
        if (this._efkHandle) {
            try { this._efkHandle.stop(); } catch (e) {}
            this._efkHandle = null;
        }
        if (this._efkContext) {
            // Let the runtime destroy the stopped instances before any
            // effect memory is freed (see _retireEffect).
            try { this._ctxUpdate(); this._ctxUpdate(); } catch (e) {}
            this._retireEffect(this._efkEffect);
            this._efkEffect = null;
            this._flushRetired(true);
            if (typeof RREffekseerStateGuard !== 'undefined') RREffekseerStateGuard.release(this._efkContext);
            try {
                this._efkContext._makeContextCurrent?.();
                effekseer.releaseContext(this._efkContext);
            } catch (e) {}
            this._efkContext = null;
        }
        this._retiredEffects = [];
        if (this._orbitCleanup) this._orbitCleanup();
        if (this._gl) {
            // renderInto always builds a fresh canvas, so force-lose the old
            // GL context instead of waiting for GC (contexts are capped).
            const lose = this._gl.getExtension && this._gl.getExtension('WEBGL_lose_context');
            if (lose) { try { lose.loseContext(); } catch (e) {} }
        }
        this._gl = null;
    }

    _initPreview() {
        const canvas = this.contentEl.querySelector('.rr-efk-canvas');
        if (typeof effekseer === 'undefined' || !window._effekseerReady) {
            this._overlay(this._t('efk.runtimeUnavailable'), true);
            // Poll briefly — the runtime finishes init shortly after editor boot.
            const gen = this._generation;
            let retries = 0;
            const poll = () => {
                if (gen !== this._generation) return;
                if (window._effekseerReady) { this._initPreview(); return; }
                if (++retries < 20) setTimeout(poll, 500);
            };
            setTimeout(poll, 500);
            return;
        }
        try {
            const gl = canvas.getContext('webgl', { premultipliedAlpha: false, alpha: false }) ||
                       canvas.getContext('experimental-webgl', { premultipliedAlpha: false, alpha: false });
            if (!gl) { this._overlay(this._tx('WebGL unavailable'), true); return; }
            this._gl = gl;
            this._efkContext = effekseer.createContext();
            this._efkContext.init(gl, (typeof RREffekseerContextSettings !== 'undefined' ? RREffekseerContextSettings : undefined));
            if (typeof RREffekseerStateGuard !== 'undefined') RREffekseerStateGuard.attach(this._efkContext, gl.canvas);
            else this._efkContext.setRestorationOfStatesFlag(true);
        } catch (e) {
            console.error('EffekseerGenerator: context init failed:', e);
            this._overlay(this._tx('Effekseer init failed'), true);
            return;
        }
        this._startLoop(canvas);
        this._loadCurrentEffect();
    }

    _scheduleRebuild(delayMs = 180) {
        clearTimeout(this._rebuildTimer);
        this._rebuildPending = true;
        this._rebuildTimer = setTimeout(() => this._loadCurrentEffect(), delayMs);
    }

    /**
     * Build + load the current recipe in the BACKGROUND and swap it in when
     * loaded. The currently-playing effect keeps running meanwhile, so
     * slider drags read as live regeneration instead of a pause.
     */
    _loadCurrentEffect() {
        this._rebuildPending = false;
        if (!this._efkContext) return;
        const context = this._efkContext;
        const recipe = this._recipe();
        if (!recipe) return;

        const gen = ++this._generation;
        clearTimeout(this._watchdogTimer);

        let bytes;
        try {
            bytes = this._buildBytes();
        } catch (e) {
            console.error('EffekseerGenerator: build failed:', e);
            this._overlay(`${this._t('efk.buildFailed')}: ${e.message}`, true);
            this._status(String(e.message), true);
            return;
        }
        if (!bytes) {
            // Nothing visible (all layers hidden) — clear the stage.
            if (this._efkHandle) {
                try { this._efkHandle.stop(); } catch (e) {}
                this._efkHandle = null;
            }
            this._retireEffect(this._efkEffect);
            this._efkEffect = null;
            this._playing = false;
            this._updatePlayButton();
            return;
        }

        // Preview and export use the same finite timeline. Prewarming
        // would skip its initial frames and shorten the first cycle.
        this._stackFlags = this._stackMeta();
        this._loopFrames = this._durationFrames();
        this._stackFlags.prewarm = 0;

        // Textures resolve in-memory: the .efkefc references
        // Texture/rr_<name>.png; redirect maps those onto data URLs.
        //
        // The '#.png' fragment is load-bearing: the runtime's _loadResource
        // sniffs the file EXTENSION of the redirected path to pick a loading
        // strategy — no ".png" at the end means it XHRs an ArrayBuffer and
        // hands that to texImage2D, which throws "Overload resolution
        // failed". A URL fragment survives the extension check but is
        // stripped by Chromium before base64 decoding, so the image loads
        // through the proper Image() path.
        // Models redirect to plain binary data URLs — the binary branch is
        // the extension-sniffer's fallback, so no fragment trick needed.
        // Custom (user-uploaded) textures are read from the project's
        // effects/Texture/ and served as data URLs too.
        // Per-layer baked sheets: map each baked texture path to its
        // owning layer's (recipe, params) so redirect can bake the right
        // sheet even when several layers bake.
        const models = (this._lastComposed && this._lastComposed.models) || [];
        const bakeOwners = new Map();
        for (const entry of this._stack) {
            const r = this._recipeOf(entry);
            if (!r || !r.bake) continue;
            const lp = RR_EfkRecipeUtil.resolveParams(r, entry.values);
            for (const t of this._resolveTextures(r, lp)) {
                if (/rr_bake_/.test(t)) bakeOwners.set(t, { recipe: r, params: lp });
            }
        }
        // User-typed Display Text: recipes declare textTextures(p) →
        // [{path, text}]; the path carries a content hash (the WASM core
        // caches textures by path, same rule as bakes and uploads).
        const textOwners = this._userTextMap();
        const redirect = (path) => {
            // Baked AG sprite sheets before the generic rr_*.png match —
            // their names are also rr_-prefixed.
            for (const [bakePath, owner] of bakeOwners) {
                if (path.endsWith(bakePath)) {
                    const baked = this._bakedSheet(owner.recipe, owner.params);
                    if (baked) return baked.dataUrl + '#.png';
                }
            }
            for (const [textPath, t] of textOwners) {
                if (path.endsWith(textPath)) {
                    return (t.mode === 'para'
                        ? RR_EfkTextures.userParaDataUrl(t.text)
                        : RR_EfkTextures.userTextDataUrl(t.text)) + '#.png';
                }
            }
            const builtin = /rr_([a-z0-9_]+)\.png$/i.exec(path);
            if (builtin) return RR_EfkTextures.dataUrl(builtin[1]) + '#.png';
            const model = models.find(md => path.endsWith(md.path));
            if (model) return model.dataUrl;
            const custom = /Texture\/([^/]+\.(?:png|jpe?g))$/i.exec(path);
            if (custom) {
                const url = this._customTextureDataUrl(custom[1]);
                if (url) return url + '#.png';
            }
            return path;
        };

        if (!this._efkEffect) this._overlay(this._t('efk.loading'));

        // Watchdog: if neither onload nor onerror fires (a texture that
        // never decodes, a runtime stall), say so instead of sitting on
        // "loading effect" forever.
        this._watchdogTimer = setTimeout(() => {
            if (gen === this._generation) {
                this._overlay(this._t('efk.loadFailed'), true);
                this._status(this._tx('Load timed out — check console, tweak a slider to retry'), true);
            }
        }, 8000);

        // CRITICAL timing quirk (headless-harness verified): when every
        // resource path is already cached by the WASM core — the COMMON
        // case for a slider rebuild, since the rebuilt effect reuses the
        // same texture/model paths — the core requests nothing from JS and
        // onload fires SYNCHRONOUSLY inside loadEffect(), before `pending`
        // is assigned. Swapping then installed a null effect and the
        // preview sat on "loading effect" forever ("sliders break the
        // animation"). Handle both timings explicitly.
        let pending = null;
        let syncLoaded = false;
        const finish = () => {
            if (gen !== this._generation) {
                // A newer rebuild superseded this one.
                try { if (context.nativeptr !== null && pending) context.releaseEffect(pending); } catch (e) {}
                return;
            }
            clearTimeout(this._watchdogTimer);
            this._efkLoading = false;
            this._swapEffect(pending);
        };
        this._efkLoading = true;
        try {
            pending = context.loadEffect(
                bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
                1.0,
                () => { if (pending) finish(); else syncLoaded = true; },
                (msg, p) => {
                    console.error('EffekseerGenerator: effect load failed:', msg, p);
                    if (gen === this._generation) {
                        this._efkLoading = false;
                        clearTimeout(this._watchdogTimer);
                        this._overlay(this._t('efk.loadFailed'), true);
                        this._status(String(msg), true);
                    }
                },
                redirect
            );
            // Texture callbacks enter _update before onLoad. A closed preview
            // has already released its WASM/GL context by then; do not let a
            // late decode touch it or the context of a replacement preview.
            if (pending && typeof pending._update === 'function') {
                const update = pending._update;
                pending._update = function (...args) {
                    if (context.nativeptr === null || this.nativeptr === null) return;
                    return update.apply(this, args);
                };
            }
        } catch (e) {
            console.error('EffekseerGenerator: loadEffect threw:', e);
            this._efkLoading = false;
            clearTimeout(this._watchdogTimer);
            this._overlay(this._t('efk.loadFailed'), true);
            this._status(String(e.message), true);
            return;
        }
        if (syncLoaded) finish();
        const visLayers = this._stack.filter(e => !e.hidden).length;
        const tracks = (this._lastComposed && this._lastComposed.kfTracks) || 0;
        this._status(`${bytes.byteLength} B · ${visLayers}L · ${tracks} ${this._tx('KF tracks')}`);
    }

    /** Retire the old effect and start the new one — mid-playback. */
    _swapEffect(next) {
        if (this._efkHandle) {
            try { this._efkHandle.stop(); } catch (e) {}
            this._efkHandle = null;
        }
        this._retireEffect(this._efkEffect);   // deferred — never free mid-stop
        this._efkEffect = next;
        // The incoming effect has the current tilts baked in — the live
        // drag delta is now covered by the file itself.
        this._displayTilt = this._activeTilt();
        this._tiltDelta = { x: 0, y: 0, z: 0 };
        try {
            this._play();
        } catch (e) {
            // _play runs inside the runtime's load callback; an exception
            // here would otherwise vanish and leave the UI on "loading".
            console.error('EffekseerGenerator: play after swap failed:', e);
            this._status(`${this._tx('Preview error:')} ${e.message || e}`, true);
        }
    }

    _togglePause() {
        if (this._playing) {
            this._playing = false;
        } else if (this._frame < this._loopFrames && this._efkHandle && this._efkHandle.exists) {
            this._playing = true;       // resume mid-effect
        } else {
            this._play();               // restart from frame 0
        }
        this._updatePlayButton();
    }

    _play() {
        if (!this._efkContext || !this._efkEffect || !this._efkEffect.isLoaded) {
            this._overlay(this._t('efk.loading'));
            return;
        }
        this._overlay('');
        if (this._efkHandle) {
            try { this._efkHandle.stop(); } catch (e) {}
        }
        this._frame = 0;
        this._efkContext._makeContextCurrent?.();
        this._efkHandle = this._efkContext.play(this._efkEffect);
        if (this._efkHandle) this._efkHandle.setLocation(0, 0, 0);
        this._applyOrientation();
        // Continuous stacks (steady-state emitters such as auras)
        // pre-simulate silently so the preview opens mid-flow instead of
        // showing the emitter's ramp-in from zero particles.
        const warm = (this._stackFlags && this._stackFlags.prewarm) || 0;
        for (let i = 0; i < warm; i++) this._ctxUpdate();
        this._frame = warm;
        this._playing = true;
        this._updatePlayButton();
    }

    /**
     * The persistent render loop. Runs from preview init until teardown:
     * always draws (so the last frame persists through pauses/rebuilds),
     * steps the simulation only while playing.
     */
    _startLoop(canvas) {
        this._offPreviewWake?.();
        this._offPreviewWake = null;
        const frameLabel = this.contentEl.querySelector('.rr-efk-frame');
        const gen = this._generation;
        let lastTime = Date.now();
        let accumulator = 0;
        const fixedTimeStep = 1000 / 60;

        const render = () => {
            if (!this._efkContext || !this._gl) return;
            if (typeof window !== 'undefined' && window.reactor?.playtestManager?.ownsGpu?.()) {
                this._rafId = null;
                const onWake = () => {
                    if (!window.reactor?.playtestManager?.ownsGpu?.() && this._efkContext && this._gl && !this._rafId) {
                        this._offPreviewWake?.();
                        this._offPreviewWake = null;
                        lastTime = Date.now();
                        this._rafId = requestAnimationFrame(render);
                    }
                };
                this._offPreviewWake = () => window.removeEventListener?.('rr-playtest-state', onWake);
                window.addEventListener?.('rr-playtest-state', onWake);
                return;
            }

            // A runtime throw (WASM assert, GL loss) must never kill the
            // RAF loop — a dead loop looks like "the effect never loads".
            // Surface the error, drop the broken handle, keep rendering.
            try {
                this._renderFrame(canvas, frameLabel, () => {
                    const now = Date.now();
                    accumulator += now - lastTime;
                    lastTime = now;
                    const steps = Math.min(5, Math.floor(accumulator / fixedTimeStep));
                    accumulator -= steps * fixedTimeStep;
                    if (accumulator > fixedTimeStep * 5) accumulator = 0;
                    return steps;
                });
            } catch (e) {
                console.error('EffekseerGenerator: render error:', e);
                this._status(`${this._tx('Preview error:')} ${e.message || e}`, true);
                if (this._efkHandle) {
                    try { this._efkHandle.stop(); } catch (e2) {}
                    this._efkHandle = null;
                }
                this._playing = false;
                this._updatePlayButton();
            }

            this._rafId = requestAnimationFrame(render);
        };
        this._rafId = requestAnimationFrame(render);
    }

    /** One tick of the persistent loop: step (if playing), loop-restart, draw. */
    _renderFrame(canvas, frameLabel, takeSteps) {
        const steps = takeSteps();
        if (this._playing) {
            for (let i = 0; i < steps; i++) {
                // Repeat at the authored duration, without a replay timer
                // or waiting for Effekseer's deferred instance cleanup.
                if (this._loopFrames > 0 && this._frame >= this._loopFrames) {
                    if (!this._loopPreview) {
                        this._playing = false;
                        this._updatePlayButton();
                        break;
                    }
                    this._play();
                }
                this._ctxUpdate();
                this._frame++;
                if (!this._loopPreview && this._frame >= this._loopFrames) {
                    this._playing = false;
                    this._updatePlayButton();
                    break;
                }
            }
            if (frameLabel) {
                frameLabel.textContent = `${this._t('efk.frame')} ${this._frame} / ${this._loopFrames}`;
            }
        }

        this._flushRetired();

        // Effekseer shares one current GL context across all previews. Its
        // beginDraw/drawHandle API does not select the receiver's context.
        // Map effects can change it between RAF ticks, including while this
        // preview is paused (no update). Select ours for every draw.
        this._efkContext._makeContextCurrent?.();
        const gl = this._gl;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        // Game-accurate projection (matching Database › Animations & battles) + orbit camera.
        const sys = this.projectController?.databaseManager?.getSystem?.()
            || this.projectController?.databaseManager?.data?.system
            || globalThis.reactor?.databaseManager?.getSystem?.()
            || globalThis.reactor?.databaseManager?.data?.system;
        const screenHeight = Number(sys?.advanced?.screenHeight) || canvas.height;
        this._efkContext.setProjectionMatrix(
            EffekseerGenerator.previewProjection(canvas.width, canvas.height, screenHeight)
        );
        this._efkContext.setCameraMatrix(this._cameraMatrix());

        this._efkContext.beginDraw();
        if (this._efkHandle && this._efkHandle.exists) {
            // Re-assert the live-drag tilt delta every frame: it's a cheap
            // native setter, and applying it here (rather than only on
            // gizmo events) makes the 3D controls realtime regardless
            // of handle swaps, replays, or pause state.
            this._applyOrientation();
            this._efkContext.drawHandle(this._efkHandle);
        }
        this._efkContext.endDraw();
        if (typeof RREffekseerStateGuard !== 'undefined') RREffekseerStateGuard.settle(this._efkContext);
    }

    // ── Designs: Save Design / Open (RRForgeDesigns) ─────────────────────
    // A design is the whole effect, named, with a picture: every layer's
    // recipe, keyframes and values, the cycle length, loop and the name
    // box. Kept under <project>/forge/effekseer_generator/designs/[group/]
    // as <name>.json + <name>.png. Separate from presets (one recipe's
    // values, no picture). The record's recipe may come from another user
    // (Workshop): _cleanDesign checks every value against the recipe
    // schemas before any of it reaches the stack.

    _designsDir() {
        const project = this.projectController && this.projectController.getCurrentProject && this.projectController.getCurrentProject();
        return project && project.path ? require('path').join(project.path, 'forge', 'effekseer_generator', 'designs') : null;
    }

    _renderDesignGroups() {
        if (typeof RRForgeDesigns === 'undefined') return;
        RRForgeDesigns.renderGroups(this.contentEl && this.contentEl.querySelector('.rr-efk-design-group'),
            this._designsDir(), this.designGroup, s => this._td(s));
    }

    /** A project texture file name a design may name: no folders, no "..", PNG or JPEG (as _pickTexture copies them). */
    static designTextureName(value) {
        const name = typeof value === 'string' ? value : '';
        return name.length <= 120 && !name.includes('..') && /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g)$/i.test(name) ? name : '';
    }

    /** One param value as the schema allows it; anything else is the default. */
    _cleanDesignValue(schema, value, recipe) {
        const def = schema.default;
        switch (schema.type) {
            case 'range': {
                const n = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
                if (!Number.isFinite(n)) return def;
                const lo = Number(schema.min), hi = Number(schema.max);
                return Math.min(Number.isFinite(hi) ? hi : n, Math.max(Number.isFinite(lo) ? lo : n, n));
            }
            case 'color':
                return typeof value === 'string' && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value) ? value : def;
            case 'toggle':
                return typeof value === 'boolean' ? value : def;
            case 'select':
                return (schema.options || []).some(o => o.value === value) ? value : def;
            case 'text':
                return typeof value === 'string' ? value.slice(0, schema.maxLen || 48) : def;
            case 'textarea':
                return typeof value === 'string' ? value.slice(0, schema.maxLen || 500) : def;
            case 'texture':
                return value === '' ? '' : (EffekseerGenerator.designTextureName(value) || def);
            case 'layers': {
                const composer = recipe && recipe.composer;
                if (!composer) return def;
                const source = Array.isArray(value) ? value : (Array.isArray(def) ? def : []);
                const out = [];
                for (const ly of source.slice(0, 64)) {
                    const kind = ly && typeof ly === 'object' && typeof ly.kind === 'string' ? ly.kind : '';
                    const fields = Object.prototype.hasOwnProperty.call(composer.schemas, kind) ? composer.schemas[kind] : null;
                    if (!fields) continue;
                    const layer = { kind };
                    for (const f of fields) layer[f.key] = this._cleanDesignValue(f, ly[f.key], null);
                    out.push(layer);
                }
                return out;
            }
            default:
                return value === undefined || value === null || typeof value !== typeof def || typeof def === 'object' ? def : value;
        }
    }

    /** A keyframe's values: every param of the recipe, checked (missing ones at their default). */
    _cleanDesignValues(recipe, values) {
        const src = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
        const out = {};
        for (const s of recipe.params) {
            const has = Object.prototype.hasOwnProperty.call(src, s.key) && src[s.key] !== null && src[s.key] !== undefined;
            out[s.key] = this._cleanDesignValue(s, has ? src[s.key] : undefined, recipe);
            // Defaults are shared objects (the Composer's layer list): never alias them.
            if (out[s.key] && typeof out[s.key] === 'object') out[s.key] = JSON.parse(JSON.stringify(out[s.key]));
        }
        return out;
    }

    /** The design's recipe: everything that rebuilds this effect, as plain JSON. */
    designRecipe() {
        const layers = [];
        const textureFiles = new Set();
        let activeLayer = 0;
        this._stack.forEach((entry, index) => {
            const recipe = this._recipeOf(entry);
            if (!recipe) return;
            if (index === this._activeLayer) activeLayer = layers.length;
            const kfs = Array.isArray(entry.keyframes) && entry.keyframes.length ? entry.keyframes : [entry.values || {}];
            const timing = { keyframes: kfs, kfTimes: Array.isArray(entry.kfTimes) ? entry.kfTimes.slice() : [],
                start: entry.start || 0, end: entry.end || 0, activeKf: entry.activeKf || 0 };
            this._normalizeKfTimes(timing);
            layers.push({
                effect: recipe.id,
                start: entry.start || 0,
                end: entry.end || 0,
                opacity: entry.opacity ?? 1,
                hidden: !!entry.hidden,
                activeKeyframe: timing.activeKf,
                keyframes: kfs.map((kf, i) => {
                    const values = this._cleanDesignValues(recipe, RR_EfkRecipeUtil.resolveParams(recipe, kf));
                    for (const s of recipe.params) if (s.type === 'texture' && values[s.key]) textureFiles.add(values[s.key]);
                    const out = { frame: timing.kfTimes[i], values };
                    const tilt = this._kfTilt(kf);
                    if (tilt.x || tilt.y || tilt.z) out.tilt = { x: tilt.x, y: tilt.y, z: tilt.z };
                    return out;
                }),
            });
        });
        const input = this.contentEl && this.contentEl.querySelector && this.contentEl.querySelector('.rr-efk-name');
        const typed = input ? input.value : (this._pendingName || '');
        return {
            exportName: String(typed || this._defaultExportName()).replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 128),
            duration: this._durationFrames(),
            loop: !!this._loopPreview,
            activeLayer,
            layers,
            // Project files the layers name (Custom Texture / Planet N Texture), all in <project>/effects/Texture/.
            textureFiles: [...textureFiles].sort(),
        };
    }

    designRecord() {
        return { builder: 'effekseer', version: 1, recipe: this.designRecipe() };
    }

    /**
     * A design's recipe as the tool's state, every value checked: unknown
     * recipes are dropped, unknown params dropped, values outside a
     * schema replaced by its default, numbers clamped to the tool's
     * limits. Throws when no layer is left.
     */
    _cleanDesign(recipe) {
        const src = recipe && typeof recipe === 'object' && !Array.isArray(recipe) ? recipe : {};
        const num = (v, lo, hi, def) => {
            const n = Number(v);
            return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')
                ? (Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def) : def;
        };
        const FRAME_MAX = 4800;      // keyframe frame (3600) + layer duration (1200), the fields' own limits
        const TILT_MAX = 36000;      // degrees; drags unwrap past one turn
        const STRUCTURAL = new Set(['select', 'toggle', 'text', 'textarea']);
        const stack = [];
        let activeLayer = 0;
        const layersIn = Array.isArray(src.layers) ? src.layers.slice(0, 64) : [];
        layersIn.forEach((layer, index) => {
            if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return;
            const recipeDef = typeof layer.effect === 'string' ? RR_EFK_RECIPE_REGISTRY.find(r => r.id === layer.effect) : null;
            if (!recipeDef) return;
            if (index === Math.trunc(Number(src.activeLayer))) activeLayer = stack.length;
            const kfIn = Array.isArray(layer.keyframes) && layer.keyframes.length ? layer.keyframes.slice(0, 64) : [{}];
            const keyframes = kfIn.map((kf) => {
                const k = kf && typeof kf === 'object' && !Array.isArray(kf) ? kf : {};
                const values = this._cleanDesignValues(recipeDef, k.values);
                const tilt = k.tilt && typeof k.tilt === 'object' ? k.tilt : {};
                for (const axis of ['x', 'y', 'z']) {
                    const deg = num(tilt[axis], -TILT_MAX, TILT_MAX, 0);
                    if (deg) values['__tilt' + axis.toUpperCase()] = deg;
                }
                return values;
            });
            // Structural params stay in lockstep across keyframes (as the panel keeps them).
            for (const s of recipeDef.params) {
                if (!STRUCTURAL.has(s.type)) continue;
                for (const values of keyframes) values[s.key] = keyframes[0][s.key];
            }
            const start = num(layer.start, 0, FRAME_MAX, 0);
            const end = num(layer.end, 0, FRAME_MAX, 0);
            const kfTimes = kfIn.map((kf, i) => num(kf && kf.frame, 0, FRAME_MAX, NaN));
            const activeKf = Math.max(0, Math.min(keyframes.length - 1, Math.trunc(num(layer.activeKeyframe, 0, 64, 0))));
            const entry = {
                recipeId: recipeDef.id, keyframes, activeKf, kfTimes, start, end,
                opacity: num(layer.opacity, 0, 1, 1), hidden: layer.hidden === true,
            };
            this._normalizeKfTimes(entry);   // a missing frame is spread as the panel spreads it
            entry.values = entry.keyframes[entry.activeKf];
            stack.push(entry);
        });
        if (!stack.length) throw new Error('The design names no effect this editor has.');
        const name = typeof src.exportName === 'string' ? src.exportName.replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 128) : '';
        return {
            stack,
            activeLayer: Math.min(activeLayer, stack.length - 1),
            duration: this._durationFrames(src.duration),
            loop: typeof src.loop === 'boolean' ? src.loop : true,
            name,
        };
    }

    /** Put a design's recipe into the tool (and onto the page when it is drawn). Answers the cleaned state. */
    _applyDesign(recipe, fallbackName = '') {
        const clean = this._cleanDesign(recipe);
        this._stack = clean.stack;
        this._activeLayer = clean.activeLayer;
        this._effectDuration = clean.duration;
        this._loopPreview = clean.loop;
        this._displayTilt = this._activeTilt();
        this._tiltDelta = { x: 0, y: 0, z: 0 };
        const defName = this._defaultExportName();
        const shownName = clean.name || String(fallbackName || '').replace(/[^A-Za-z0-9_\-]/g, '') || defName;
        this._lastAutoExportName = defName;
        this._customExportName = !!shownName && shownName !== defName;
        const page = this.contentEl && this.contentEl.querySelector && this.contentEl.querySelector('.rr-efk-layout');
        if (page) {
            this._closeColorPicker();
            this._closeGallery?.();
            const duration = this.contentEl.querySelector('.rr-efk-duration');
            if (duration) duration.value = this._effectDuration;
            const loop = this.contentEl.querySelector('.rr-efk-loop');
            if (loop) loop.checked = this._loopPreview;
            this._refreshAfterLayerChange();
            const input = this.contentEl.querySelector('.rr-efk-name');
            if (input) input.value = shownName;
            this._scheduleRebuild();
        } else {
            this._pendingName = shownName;
        }
        return clean;
    }

    /** The project texture files a design names that are not in <project>/effects/Texture/. */
    _missingDesignTextures() {
        const project = this.projectController && this.projectController.getCurrentProject && this.projectController.getCurrentProject();
        if (!project || !project.path) return [];
        const fs = require('fs'), path = require('path');
        const names = new Set();
        for (const entry of this._stack) {
            const r = this._recipeOf(entry);
            if (!r) continue;
            for (const kf of entry.keyframes || []) {
                for (const s of r.params) if (s.type === 'texture' && kf[s.key]) names.add(kf[s.key]);
            }
        }
        return [...names].filter(n => !fs.existsSync(path.join(project.path, 'effects', 'Texture', n)));
    }

    /**
     * Open a saved design (by group and name, as the Designs folder holds
     * it) into the tool. Public: the Workshop opens an added item with it,
     * right after opening the tool. Answers true when it opened.
     */
    openDesign(group, name) {
        return this._openDesign(String(group || ''), String(name || ''));
    }

    _openDesign(group, name) {
        try {
            const base = this._designsDir();
            if (!base) throw new Error('no project');
            const data = RRForgeDesigns.read(base, group, name);
            if (!data || typeof data !== 'object' || (data.builder !== undefined && data.builder !== 'effekseer')) throw new Error('not an effect design');
            this._applyDesign(data.recipe, name);
            const input = this.contentEl && this.contentEl.querySelector && this.contentEl.querySelector('.rr-efk-name');
            this._openedDesign = { group, name, typed: input ? input.value : this._pendingName };
            this.designGroup = group;
            this._renderDesignGroups();
            const missing = this._missingDesignTextures();
            this._status(this._td('Opened {name}.', { name })
                + (missing.length ? ' ' + this._td('Missing from effects/Texture: {files}', { files: missing.join(', ') }) : ''), missing.length > 0);
            return true;
        } catch (error) {
            console.error('[EffekseerGenerator] open design', error);
            this._status(this._td('{name} could not be opened.', { name }), true);
            return false;
        }
    }

    /**
     * The design's picture: the preview at a representative frame (the
     * frame shown when paused, else 40% into the cycle), PNG, 384 px.
     * Null when there is no preview to take it from.
     */
    /**
     * The square of a w×h RGBA frame a design's picture shows: around the pixels brighter than the background
     * (any channel over 40), a fifth again as margin, at least a quarter of the frame's short side, kept inside the
     * frame; the frame's middle square when nothing is lit.
     */
    static designPictureCrop(data, w, h) {
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y += 2) {
            for (let x = 0; x < w; x += 2) {
                const i = (y * w + x) * 4;
                if (data[i] > 40 || data[i + 1] > 40 || data[i + 2] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
            }
        }
        const short = Math.min(w, h);
        if (x1 < 0) return { x: Math.round((w - short) / 2), y: Math.round((h - short) / 2), size: short };
        const size = Math.min(short, Math.max(Math.round(short / 4), Math.round(Math.max(x1 - x0, y1 - y0) * 1.2) + 4));
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const x = Math.max(0, Math.min(w - size, Math.round(cx - size / 2)));
        const y = Math.max(0, Math.min(h - size, Math.round(cy - size / 2)));
        return { x, y, size };
    }

    async _designPicture() {
        if (this._rebuildPending && this._efkContext) {
            clearTimeout(this._rebuildTimer);
            this._loadCurrentEffect();
        }
        const until = Date.now() + 3000;
        while (this._efkContext && this._efkLoading && Date.now() < until) await new Promise(r => setTimeout(r, 50));
        const canvas = this.contentEl && this.contentEl.querySelector('.rr-efk-canvas');
        if (!canvas || !this._efkContext || !this._gl || !this._efkEffect || !this._efkEffect.isLoaded) return null;
        try {
            if (this._playing || !this._efkHandle || !this._efkHandle.exists) {
                this._play();
                const target = Math.min(600, Math.round(this._loopFrames * 0.4));
                while (this._frame < target) { this._ctxUpdate(); this._frame++; }
            }
            // Drawn and read in one task: the WebGL canvas keeps no buffer past it.
            this._renderFrame(canvas, null, () => 0);
            // Framed on the effect: the lit pixels' box, squared, with a margin (an effect is often small in a
            // wide preview, which squeezed whole into a card left a dot on black).
            const w = canvas.width, h = canvas.height, copy = document.createElement('canvas');
            copy.width = w; copy.height = h;
            const cg = copy.getContext('2d');
            cg.drawImage(canvas, 0, 0);
            const crop = EffekseerGenerator.designPictureCrop(cg.getImageData(0, 0, w, h).data, w, h);
            const size = 384, out = document.createElement('canvas');
            out.width = out.height = size;
            const og = out.getContext('2d');
            og.fillStyle = '#000'; og.fillRect(0, 0, size, size);
            og.drawImage(copy, crop.x, crop.y, crop.size, crop.size, 0, 0, size, size);
            return Buffer.from(out.toDataURL('image/png').split(',')[1], 'base64');
        } catch (error) {
            console.error('[EffekseerGenerator] design picture', error);
            return null;
        }
    }

    /** Keep the whole effect in the Forge under its name, in the chosen group: opened again from Open, nothing exported. */
    async saveDesign() {
        const base = this._designsDir();
        if (!base) { this._status(this._t('efk.noProject'), true); return false; }
        const input = this.contentEl && this.contentEl.querySelector('.rr-efk-name');
        const typed = input ? input.value : '';
        // Saved again with the name it was opened with, it is the design it was opened from.
        let name = this._openedDesign && typed === this._openedDesign.typed ? this._openedDesign.name : RRForgeDesigns.folderName(typed);
        if (!name) {
            name = RRForgeDesigns.folderName(await RRDialog.prompt(this._td('Name this effect:'), { title: this._td('Save Design'), value: this._defaultExportName() }));
            if (!name) return false;
            if (input) input.value = name;
            this._customExportName = name !== this._defaultExportName();
        }
        const group = this.designGroup || '';
        try {
            const record = this.designRecord();
            const picture = await this._designPicture();
            const kept = await RRForgeDesigns.save(base, group, name, record, picture, this._openedDesign, (s, v) => this._td(s, v));
            if (!kept) return false;
            this._openedDesign = { group, name, typed: input ? input.value : name };
            this._renderDesignGroups();
            this._status(this._td('Design {name} saved.', { name }));
            return true;
        } catch (error) {
            console.error('[EffekseerGenerator] save design', error);
            this._status(this._td('{name} could not be saved.', { name }), true);
            return false;
        }
    }

    /** Saved designs as pictures to pick from, by group (no exported section: an .efkefc cannot be opened back into the tool). */
    _showGallery() {
        const box = this.contentEl && this.contentEl.querySelector('.rr-efk-gallery');
        const base = this._designsDir();
        if (!box) return;
        if (!base) { this._status(this._t('efk.noProject'), true); return; }
        const t = (s, v) => this._td(s, v);
        box.innerHTML = `<div class="rr-c3d-gallery-head"><span>${this._escapeHtml(t('Open a saved effect'))}</span><button class="rr-c3d-remove" data-close title="${this._escapeHtml(t('Close'))}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(base, null, {
                noDesigns: this._escapeHtml(t('No designs yet. Save Design keeps an effect here without exporting it.')),
            }, t)}</div>`;
        box.hidden = false;
        // One Escape listener at a time (as the Prop Builder's gallery).
        this._closeGallery?.();
        const galleryDoc = box.ownerDocument || document;
        const close = () => { box.hidden = true; galleryDoc.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        galleryDoc.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        box.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const remove = e.target.closest('[data-delete]');
            if (remove) {
                const group = remove.dataset.group || '', name = remove.dataset.delete;
                RRForgeDesigns.remove(base, group, name, t).then(done => {
                    if (!done) return;
                    if (this._openedDesign && this._openedDesign.group === group && this._openedDesign.name === name) this._openedDesign = null;
                    if (this.designGroup && !RRForgeDesigns.groups(base).includes(this.designGroup)) this.designGroup = '';
                    this._renderDesignGroups();
                    this._showGallery();
                });
                return;
            }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card) return;
            close();
            if (card.dataset.kind === 'design') this._openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    // ── Export ───────────────────────────────────────────────────────────

    /** Export to the project's effects/, or (`folder`) Export To Folder: the effect and its textures laid out the same way there. */
    async _export(options = {}) {
        const recipe = this._recipe(), outside = options.folder || null;
        const project = this.projectController && this.projectController.getCurrentProject();
        const webHost = window.RPGReactorHost?.mode === 'web' ? window.RPGReactorHost : null;
        if (!recipe) return;
        if (!project && !webHost) {
            this._status(this._t('efk.noProject'), true);
            return;
        }

        const nameInput = this.contentEl.querySelector('.rr-efk-name');
        const name = (nameInput.value || this._defaultExportName()).replace(/[^A-Za-z0-9_\-]/g, '');
        if (!name) { this._status(this._t('efk.badName'), true); return; }
        if (/-hdr$/i.test(name)) {
            this._status(this._tx('Effect names cannot end with "-hdr" (reserved for HDR effects).'), true);
            return;
        }

        try {
            const path = require('path');
            const fs = require('fs');
            // Built-in procedural textures are written on every export;
            // custom (uploaded) textures were already copied into
            // effects/Texture/ when picked (and bundled on Web download);
            // baked AG sprite sheets are rendered fresh from each layer's
            // keyframe params.
            const bytes = this._buildBytes();   // per-keyframe tilt bakes in _composeStack (also refreshes the merge)
            if (!bytes) {
                this._status(this._tx('No visible layers to export.'), true);
                return;
            }
            const files = new Map();
            const addFile = (filePath, data, mimeType = 'application/octet-stream') => {
                files.set(filePath, { path: filePath, data, mimeType });
            };
            const composedTextures = new Set((this._lastComposed && this._lastComposed.textures) || []);
            const textOwners = this._userTextMap();
            for (const entry of this._stack) {
                const r = this._recipeOf(entry);
                if (!r || entry.hidden) continue;
                const kfs = Array.isArray(entry.keyframes) && entry.keyframes.length ? entry.keyframes : [entry.values || {}];
                for (const kf of kfs) {
                    const lp = RR_EfkRecipeUtil.resolveParams(r, kf);
                    for (const texPath of this._resolveTextures(r, lp)) {
                        if (composedTextures.size && !composedTextures.has(texPath)) continue;
                        if (files.has(texPath)) continue;
                        if (r.bake && /rr_bake_/.test(texPath)) {
                            const baked = this._bakedSheet(r, lp);
                            if (baked) {
                                addFile(texPath, baked.dataUrl, 'image/png');
                            }
                            continue;
                        }
                        if (textOwners.has(texPath)) {
                            const t = textOwners.get(texPath);
                            addFile(texPath, RR_EfkTextures.userTextPngBytes(t.text, t.mode), 'image/png');
                            continue;
                        }
                        const builtin = /rr_([a-z0-9_]+)\.png$/i.exec(texPath);
                        if (builtin) {
                            addFile(texPath, RR_EfkTextures.pngBytes(builtin[1]), 'image/png');
                            continue;
                        }
                        if (webHost && project && project.path) {
                            const baseName = path.basename(texPath);
                            const srcFile = path.join(project.path, 'effects', 'Texture', baseName);
                            try {
                                if (fs.existsSync(srcFile)) {
                                    const mime = /\.jpe?g$/i.test(baseName) ? 'image/jpeg' : 'image/png';
                                    addFile(texPath, fs.readFileSync(srcFile), mime);
                                }
                            } catch (readErr) {
                                console.error('EffekseerGenerator: custom texture bundle read failed:', readErr);
                            }
                        }
                    }
                }
            }
            const models = (this._lastComposed && this._lastComposed.models) || [];
            for (const model of models) addFile(model.path, model.bytes);
            addFile(`${name}.efkefc`, bytes);

            if (webHost) {
                const result = await webHost.saveFiles({
                    files: [...files.values()],
                    projectRoot: project ? path.join(project.path, 'effects') : null,
                    suggestedDirectoryName: `${name}-effect`,
                });
                if (result) this._status(result.project
                    ? `${this._t('efk.exported')} effects/${name}.efkefc`
                    : `${this._t('efk.exported')} ${result.path}`);
                return;
            }

            const effectsDir = outside || path.join(project.path, 'effects');
            const mainPath = path.join(effectsDir, `${name}.efkefc`);
            if (fs.existsSync(mainPath) &&
                !(await RRDialog.confirm(outside ? this._tx('{file} already exists there. Overwrite it?').replace('{file}', () => mainPath) : this._tx('{file} already exists in this project. Overwrite it?').replace('{file}', () => `effects/${name}.efkefc`),
                    { title: this._tx('Overwrite File'), ok: this._tx('Overwrite'), danger: true }))) {
                // The line may still say "Exported" from an earlier export of this file.
                this._status(this._tx('Export canceled'));
                return;
            }
            for (const file of files.values()) {
                const outPath = path.join(effectsDir, file.path);
                fs.mkdirSync(path.dirname(outPath), { recursive: true });
                const data = typeof file.data === 'string' && file.data.startsWith('data:')
                    ? Buffer.from(file.data.split(',')[1], 'base64')
                    : Buffer.from(file.data);
                fs.writeFileSync(outPath, data);
            }
            window.RRAchievements?.earn('FORGE_EFFECT');
            this._status(`${this._t('efk.exported')} ${outside ? mainPath : `effects/${name}.efkefc`}`);
        } catch (e) {
            console.error('EffekseerGenerator: export failed:', e);
            this._status(`${this._t('efk.exportFailed')}: ${e.message}`, true);
        }
    }

    detach() {
        this._closeColorPicker();
        this._closeGallery?.();
        this._teardownPreview();
    }
}
