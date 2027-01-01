//=============================================================================
// reactor_media_surfaces.js - Native map media surfaces (video and still images)
//=============================================================================

(function(root) {
    "use strict";

    const PLUGIN_NAME = "RPGReactor";
    // Persisted names and command IDs are retained for existing projects/saves.
    const STORE_KEY = "_reactorVideoSurfaces";
    const WAIT_MODE = "reactorVideoSurface";
    const MAX_ID = 999999;
    const DEG = Math.PI / 180;
    /** Screen pixels past the edge a video still uploads its frames within. */
    const VIDEO_UPLOAD_MARGIN = 96;
    const DESCRIPTOR_VERSION = 1;
    /** Failed uploads in a row before a video's frames stop being sent to the 3D view. */
    const VIDEO_IMPORT_STRIKES = 3;
    /** How many of a video's first uploads are checked. */
    const VIDEO_IMPORT_CHECKS = 8;

    /**
     * Some systems decode video on one GPU and draw on another (Linux with an
     * NVIDIA card drawing and the integrated GPU's VA-API decoding): there the
     * browser cannot hand a frame to the drawing GPU, every upload fails with
     * INVALID_VALUE and the screen stays black. The first uploads of each
     * video are checked; after VIDEO_IMPORT_STRIKES failures in a row the
     * texture stops taking frames, so it no longer costs an upload and an
     * error each frame, and the console says why once. Launching with
     * --disable-accelerated-video-decode decodes in software, which plays.
     */
    /**
     * A Quality level may cap how many of a video's frames a second reach the GPU (Reactor3D.Quality.videoFps): each
     * new frame of a playing video was a full-size upload (1280x720 or more), and two videos on ten screens held the
     * laptop's frames a refresh past their time one in seven (2026-11-08). The video plays on at its own speed; the
     * screens show every second or third of its frames.
     */
    function capVideoUploads(texture) {
        if (!texture || texture.__rrUploadCap) return texture;
        texture.__rrUploadCap = true;
        let last = 0;
        try {
            Object.defineProperty(texture, "needsUpdate", {
                configurable: true,
                set(value) {
                    if (value !== true) return;
                    const Q = typeof Reactor3D !== "undefined" ? Reactor3D.Quality : null, cap = Q && Q.videoFps ? Q.videoFps() : 0;
                    if (cap > 0) {
                        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
                        if (now - last < 1000 / cap) return;
                        last = now;
                    }
                    this.version++;
                    if (this.source) this.source.needsUpdate = true;
                }
            });
        } catch (error) { /* a texture that will not take it uploads every frame */ }
        return texture;
    }

    /**
     * A video's frames are taken when the game draws, not when the browser calls. three's VideoTexture asks the
     * browser for a callback at each new frame (requestVideoFrameCallback), and a video with one waiting keeps the
     * browser's own video compositor going at every frame it can make: with the frame-rate limit off, as a game
     * runs, that was 1.1 processor cores for the Demo's two videos (the compositor's thread 48% and the threads that
     * carry its messages 60%, on the RTX 5070 desktop, 2026-11-15) where decoding them was 12%. Without the
     * callback the video plays on and an upload takes the frame of its moment, so the texture asks for one each
     * time the video has moved on by a thirtieth of a second, or by a frame of its own where it has more than 30 a
     * second (counted from the video as it plays; the count reads low on some decoders, 26 for a video of 30, so it
     * only ever raises the rate). A video held still (off screen, paused) asks for none. `PULL = false` keeps the
     * callback.
     */
    function pullVideoFrames(texture) {
        if (!pullVideoFrames.PULL || !texture || !texture.isVideoTexture || texture.__rrPull) return texture;
        const first = texture.image;
        if (!first || typeof first.cancelVideoFrameCallback !== "function") return texture;
        texture.__rrPull = true;
        if (texture._requestVideoFrameCallbackId) first.cancelVideoFrameCallback(texture._requestVideoFrameCallbackId);
        texture._requestVideoFrameCallbackId = 0;
        let last = -1, rate = 30, markTime = -1, markFrames = 0;
        texture.update = function() {
            const video = this.image;
            if (!video || !(video.readyState >= 2)) return;
            const at = Number(video.currentTime) || 0;
            if (at === last) return;
            // Back to the start of a loop, or moved by hand: a new picture at once.
            if (at > last && at - last < 0.92 / rate) return;
            last = at;
            this.needsUpdate = true;
            // The video's own rate, from the frames it says it has shown over a second or more of playing.
            if (typeof video.getVideoPlaybackQuality !== "function") return;
            if (markTime < 0 || at < markTime) { markTime = at; markFrames = video.getVideoPlaybackQuality().totalVideoFrames || 0; return; }
            if (at - markTime < 1) return;
            const frames = video.getVideoPlaybackQuality().totalVideoFrames || 0, counted = (frames - markFrames) / (at - markTime);
            rate = Math.min(60, Math.max(30, counted || 0));
            markTime = at; markFrames = frames;
        };
        return texture;
    }
    pullVideoFrames.PULL = true;

    function watchVideoImport(texture, renderer) {
        capVideoUploads(texture);
        pullVideoFrames(texture);
        if (!texture || !texture.isVideoTexture || !renderer || typeof renderer.getContext !== "function") return texture;
        const gl = renderer.getContext();
        // WebGPURenderer.getContext() returns GPUCanvasContext, which has no WebGL getError().
        if (!gl || typeof gl.getError !== "function") return texture;
        const invalid = gl.INVALID_VALUE;
        let checks = 0, strikes = 0;
        const earlier = texture.onUpdate;
        texture.onUpdate = function() {
            if (typeof earlier === "function") earlier.apply(this, arguments);
            // Once one video has failed on this GPU, the next takes one failure as proof.
            const needed = watchVideoImport.reported ? 1 : VIDEO_IMPORT_STRIKES;
            if (checks >= VIDEO_IMPORT_CHECKS) return;
            checks++;
            // Every flag set since the last look: another call's error may be older than the upload's.
            let failed = false;
            for (let i = 0, e = gl.getError(); e && i < 8; i++, e = gl.getError()) if (e === invalid) failed = true;
            if (!failed) { strikes = 0; return; }
            if (++strikes < needed) return;
            const video = texture.image;
            if (video && texture._requestVideoFrameCallbackId && typeof video.cancelVideoFrameCallback === "function") video.cancelVideoFrameCallback(texture._requestVideoFrameCallbackId);
            texture._requestVideoFrameCallbackId = 0;
            texture.update = function() {};
            texture.userData.rrImportFailed = true;
            if (!watchVideoImport.reported) {
                watchVideoImport.reported = true;
                console.warn("RPG Reactor: this GPU cannot take video frames from the video decoder (" + (video && video.currentSrc ? String(video.currentSrc).split("/").pop() : "video")
                    + "): 3D video surfaces stay still. Launch with --disable-accelerated-video-decode to decode in software.");
            }
        };
        return texture;
    }

    function threeRenderer() {
        const viewport = typeof Reactor3D !== "undefined" && Reactor3D && Reactor3D.viewport ? Reactor3D.viewport() : null;
        return viewport ? (typeof viewport.renderer === "function" ? viewport.renderer() : viewport._renderer) : null;
    }

    function own(object, key) {
        return Object.prototype.hasOwnProperty.call(object || {}, key);
    }

    function field(args, names) {
        for (const name of names) {
            if (own(args, name)) return { present: true, value: args[name] };
        }
        return { present: false, value: undefined };
    }

    function parseObject(value) {
        if (value && typeof value === "object") return value;
        if (typeof value !== "string" || !value.trim()) return null;
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === "object" ? parsed : null;
        } catch (error) {
            return null;
        }
    }

    function commandArgs(value) {
        const args = parseObject(value) || {};
        const nested = parseObject(args.descriptor) || parseObject(args.data);
        return nested ? Object.assign({}, args, nested) : args;
    }

    function finiteNumber(value, min, max) {
        if (value === "" || value === null || value === undefined) return null;
        const number = Number(value);
        return Number.isFinite(number) && number >= min && number <= max ? number : null;
    }

    function integer(value, min, max) {
        const number = finiteNumber(value, min, max);
        return number !== null && Math.floor(number) === number ? number : null;
    }

    function booleanValue(value) {
        if (typeof value === "boolean") return value;
        if (value === 1 || value === "1") return true;
        if (value === 0 || value === "0") return false;
        if (typeof value !== "string") return null;
        const text = value.trim().toLowerCase();
        if (["true", "yes", "on"].indexOf(text) >= 0) return true;
        if (["false", "no", "off"].indexOf(text) >= 0) return false;
        return null;
    }

    function numberArgument(args, names, fallback, min, max) {
        const found = field(args, names);
        if (!found.present) return { ok: true, present: false, value: fallback };
        const value = finiteNumber(found.value, min, max);
        return { ok: value !== null, present: true, value: value };
    }

    function booleanArgument(args, names, fallback) {
        const found = field(args, names);
        if (!found.present) return { ok: true, present: false, value: fallback };
        const value = booleanValue(found.value);
        return { ok: value !== null, present: true, value: value };
    }

    function scanlineArgument(args) {
        const found = field(args, ["scanlines"]);
        if (!found.present) return { ok: true, present: false, value: 0 };
        const boolean = booleanValue(found.value);
        if (boolean !== null) return { ok: true, present: true, value: boolean ? 1 : 0 };
        const value = finiteNumber(found.value, 0, 1);
        return { ok: value !== null, present: true, value: value };
    }

    function sanitizeMoviePath(value) {
        if (typeof value !== "string") return null;
        let path = value.trim();
        if (!path || path.length > 1000 || /[\0-\x1f\x7f]/.test(path)) return null;
        if (/^[a-z][a-z0-9+.-]*:/i.test(path) || /^[\\/]/.test(path)
            || /^[a-z]:[\\/]/i.test(path) || path.indexOf("\\") >= 0) return null;
        const parts = path.split("/");
        if (!parts.length || parts.some(part => !part || part === "." || part === "..")) return null;
        if (!/\.(?:webm|mp4|png|jpe?g|webp|jxl)$/i.test(parts[parts.length - 1])) return null;
        return parts.join("/");
    }

    function movieUrl(path) {
        return "movies/" + path.split("/").map(encodeURIComponent).join("/");
    }

    // A surface's media follows its file: movies play from movies/, still
    // images come from img/pictures/ — a sticker on a model, a billboard,
    // a poster on a wall, through the exact same placement machinery.
    function isImageFile(path) {
        return typeof path === "string" && /\.(?:png|jpe?g|webp|jxl)$/i.test(path);
    }

    function pictureUrl(path) {
        return "img/pictures/" + path.split("/").map(encodeURIComponent).join("/");
    }

    function normalizeTarget(value) {
        const text = String(value === undefined ? "map" : value)
            .trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[ _]+/g, "-");
        if (["fixed", "fixed-map", "map", "map-fixed"].indexOf(text) >= 0) return "map";
        if (["event", "this-event", "player", "screen"].indexOf(text) >= 0) return text;
        return null;
    }

    function normalizeLayer(value) {
        if (typeof value === "string") {
            const named = { below: 0, ground: 1, characters: 3, above: 5, screen: 10 };
            const key = value.trim().toLowerCase();
            if (own(named, key)) return named[key];
        }
        return finiteNumber(value, -10000, 10000);
    }

    function point(value) {
        if (Array.isArray(value) && value.length >= 2) {
            const x = finiteNumber(value[0], -1000000, 1000000);
            const y = finiteNumber(value[1], -1000000, 1000000);
            return x === null || y === null ? null : { x: x, y: y };
        }
        const object = parseObject(value);
        if (!object) return null;
        const x = finiteNumber(object.x, -1000000, 1000000);
        const y = finiteNumber(object.y, -1000000, 1000000);
        return x === null || y === null ? null : { x: x, y: y };
    }

    function parseCorners(args, width, height) {
        const packed = field(args, ["corners", "fourCorners"]);
        if (packed.present) {
            let value = packed.value;
            if (typeof value === "string") {
                try { value = JSON.parse(value); } catch (error) { return null; }
            }
            if (!Array.isArray(value) || value.length !== 4) return null;
            const result = value.map(point);
            return result.every(Boolean) ? result : null;
        }

        const aliases = [
            [["x0", "topLeftX", "corner0X"], ["y0", "topLeftY", "corner0Y"]],
            [["x1", "topRightX", "corner1X"], ["y1", "topRightY", "corner1Y"]],
            [["x2", "bottomRightX", "corner2X"], ["y2", "bottomRightY", "corner2Y"]],
            [["x3", "bottomLeftX", "corner3X"], ["y3", "bottomLeftY", "corner3Y"]]
        ];
        const any = aliases.some(pair => field(args, pair[0]).present || field(args, pair[1]).present);
        if (any) {
            const result = [];
            for (const pair of aliases) {
                const xField = field(args, pair[0]);
                const yField = field(args, pair[1]);
                if (!xField.present || !yField.present) return null;
                const x = finiteNumber(xField.value, -1000000, 1000000);
                const y = finiteNumber(yField.value, -1000000, 1000000);
                if (x === null || y === null) return null;
                result.push({ x: x, y: y });
            }
            return result;
        }
        return [
            { x: -width / 2, y: -height / 2 },
            { x: width / 2, y: -height / 2 },
            { x: width / 2, y: height / 2 },
            { x: -width / 2, y: height / 2 }
        ];
    }

    function hasCornerInput(args) {
        return field(args, ["corners", "fourCorners", "x0", "topLeftX", "corner0X",
            "y0", "topLeftY", "corner0Y", "x1", "topRightX", "corner1X",
            "y1", "topRightY", "corner1Y", "x2", "bottomRightX", "corner2X",
            "y2", "bottomRightY", "corner2Y", "x3", "bottomLeftX", "corner3X",
            "y3", "bottomLeftY", "corner3Y"]).present;
    }

    // Whether a stored descriptor still holds the exact fields it was validated
// with (its time may advance); see MediaSurfaceManager.storedDescriptor.
function descriptorMatches(node) {
    const value = node.value;
    const keys = node.keys, values = node.values, len = keys.length;
    if (Array.isArray(value)) {
        if (value.length !== len) return false;
        for (let i = 0; i < len; i++) {
            if (value[i] !== values[i]) return false;
        }
    } else {
        let keyCount = 0;
        if (Object.getPrototypeOf(value) === Object.prototype) {
            for (const k in value) keyCount++;
        } else {
            for (const k in value) if (Object.prototype.hasOwnProperty.call(value, k)) keyCount++;
        }
        if (keyCount !== len) return false;
        for (let i = 0; i < len; i++) {
            const key = keys[i];
            if (node.time && key === "currentTime") {
                const time = value[key];
                if (typeof time !== "number" || !Number.isFinite(time) || time < 0 || time > Number.MAX_SAFE_INTEGER) return false;
            } else if (value[key] !== values[i]) return false;
        }
    }
    const children = node.children;
    for (let i = 0, cn = children.length; i < cn; i++) if (!descriptorMatches(children[i])) return false;
    return true;
}

function normalizeShowArgs(raw, interpreter) {
        const args = commandArgs(raw);
        const idField = field(args, ["id", "surfaceId", "videoId"]);
        const id = idField.present ? integer(idField.value, 1, MAX_ID) : null;
        const fileField = field(args, ["file", "filename", "movie"]);
        const file = fileField.present ? sanitizeMoviePath(fileField.value) : null;
        if (id === null || !file) return null;

        let target = normalizeTarget(field(args, ["target", "bindTo"]).value);
        if (!target) return null;
        const eventField = field(args, ["eventId", "event"]);
        let eventId = eventField.present ? integer(eventField.value, 1, MAX_ID) : 0;
        if (target === "this-event") {
            const current = interpreter && (typeof interpreter.eventId === "function"
                ? interpreter.eventId() : interpreter._eventId);
            eventId = integer(current, 1, MAX_ID);
            target = "event";
        }
        if (target === "event" && (eventId === null || eventId < 1)) return null;
        if (target !== "event") eventId = 0;

        const x = numberArgument(args, ["x", "xOffset"], 0, -1000000, 1000000);
        const y = numberArgument(args, ["y", "yOffset"], 0, -1000000, 1000000);
        const z = numberArgument(args, ["z", "elevation"], 0, -1000000, 1000000);
        const width = numberArgument(args, ["width", "sizeX"], 320, 1, 8192);
        const height = numberArgument(args, ["height", "sizeY"], 180, 1, 8192);
        const rx = numberArgument(args, ["rotationX", "rotateX"], 0, -360000, 360000);
        const ry = numberArgument(args, ["rotationY", "rotateY"], 0, -360000, 360000);
        const rz = numberArgument(args, ["rotationZ", "rotateZ", "rotation"], 0, -360000, 360000);
        const rate = numberArgument(args, ["playbackRate", "rate"], 1, 0.05, 16);
        const scaleX = numberArgument(args, ["scaleX"], 1, -1000, 1000);
        const scaleY = numberArgument(args, ["scaleY"], 1, -1000, 1000);
        const depth = numberArgument(args, ["depth"], 0, -10000, 10000);
        const curve = numberArgument(args, ["curve", "curveAngle"], 0, -360, 360);
        const cull = numberArgument(args,
            ["cullDistance", "cullingDistance", "bufferDistance"], 0, 0, 1000000);
        const currentTime = numberArgument(args, ["currentTime"], 0, 0, Number.MAX_SAFE_INTEGER);
        if (![x, y, z, width, height, rx, ry, rz, rate, scaleX, scaleY, depth, curve, cull,
            currentTime].every(item => item.ok)) return null;

        const normalized = args._reactorVideoDescriptor === DESCRIPTOR_VERSION;
        const opacityField = field(args, ["opacity"]);
        const alphaField = field(args, ["alpha"]);
        let opacity = 1;
        if (opacityField.present) {
            opacity = finiteNumber(opacityField.value, 0, normalized ? 1 : 255);
            if (opacity === null) return null;
            if (!normalized) opacity /= 255;
        } else if (alphaField.present) {
            opacity = finiteNumber(alphaField.value, 0, 1);
            if (opacity === null) return null;
        }
        const volumeField = field(args, ["volume", "audioVolume"]);
        let volume = 1;
        if (volumeField.present) {
            volume = finiteNumber(volumeField.value, 0, normalized ? 1 : 100);
            if (volume === null) return null;
            if (!normalized) volume /= 100;
        }

        const loop = booleanArgument(args, ["loop", "repeat"], true);
        const scanlines = scanlineArgument(args);
        const wait = booleanArgument(args, ["wait"], false);
        const ended = booleanArgument(args, ["ended"], false);
        const waitReleased = booleanArgument(args, ["waitReleased"], false);
        const audio = booleanArgument(args, ["audio", "audible"], false);
        const mutedDefault = audio.present ? !audio.value : true;
        const muted = booleanArgument(args, ["muted"], mutedDefault);
        if (![loop, scanlines, wait, ended, waitReleased, audio, muted].every(item => item.ok)) return null;
        if (wait.value && loop.value) loop.value = false;
        // A still image never ends, so a wait on one would hang the event.
        if (isImageFile(file) && wait.value) {
            wait.value = false;
            waitReleased.value = true;
        }

        const layerField = field(args, ["layer", "zIndex"]);
        const layer = layerField.present ? normalizeLayer(layerField.value) : 3;
        if (layer === null) return null;
        const corners = parseCorners(args, width.value, height.value);
        if (!corners) return null;
        const worldInput = field(args, ["worldCorners"]);
        const worldCorners = worldInput.present && worldInput.value != null
            ? parseCorners({corners:worldInput.value}, 1, 1) : null;
        if (worldInput.present && worldInput.value != null && !worldCorners) return null;
        const customField = booleanArgument(args, ["customCorners"], hasCornerInput(args));
        if (!customField.ok) return null;

        const descriptorInput = args._reactorVideoDescriptor === DESCRIPTOR_VERSION;
        const generationField = field(args, ["generation"]);
        const generation = descriptorInput && generationField.present
            ? integer(generationField.value, 1, Number.MAX_SAFE_INTEGER) : 1;
        if (generation === null) return null;
        const mapIdField = field(args, ["mapId"]);
        const mapId = descriptorInput && mapIdField.present
            ? integer(mapIdField.value, 0, MAX_ID) : 0;
        if (mapId === null) return null;

        // A model effect's anchor: the plane sits on the target's model at
        // a part (or its origin) plus an offset, in the model's own units.
        const anchorRaw = args.anchor && typeof args.anchor === "object" ? args.anchor : null;
        const anchor = anchorRaw ? {
            part: anchorRaw.part ? String(anchorRaw.part) : "",
            offset: [0, 1, 2].map(i => {
                const list = Array.isArray(anchorRaw.offset) ? anchorRaw.offset : [];
                const value = Number(list[i]);
                return Number.isFinite(value) ? value : 0;
            }),
            // The plane's size in the model's units, when it is a model effect.
            size: Array.isArray(anchorRaw.size) && Number(anchorRaw.size[0]) > 0 && Number(anchorRaw.size[1]) > 0
                ? [Number(anchorRaw.size[0]), Number(anchorRaw.size[1])] : null
        } : null;

        return {
            _reactorVideoDescriptor: DESCRIPTOR_VERSION,
            id: id, mapId: mapId, generation: generation, file: file,
            target: target, eventId: eventId || 0,
            anchor: anchor,
            x: x.value, y: y.value, z: z.value,
            width: width.value, height: height.value,
            corners: corners.map(item => ({ x: item.x, y: item.y })),
            customCorners: customField.value,
            ...(worldCorners ? {worldCorners} : {}),
            rotationX: rx.value, rotationY: ry.value, rotationZ: rz.value,
            scaleX: scaleX.value, scaleY: scaleY.value,
            opacity: opacity, loop: loop.value, muted: muted.value,
            volume: volume, playbackRate: rate.value,
            layer: layer, depth: depth.value, curve: curve.value, cullDistance: cull.value,
            scanlines: scanlines.value, wait: wait.value,
            ended: ended.value, waitReleased: waitReleased.value,
            currentTime: currentTime.value
        };
    }

    function copyDescriptor(value) {
        return Object.assign({}, value, {
            corners: value.corners.map(item => ({ x: item.x, y: item.y })),
            ...(value.worldCorners ? {worldCorners:value.worldCorners.map(p=>({...p}))} : {})
        });
    }

    function normalizeTransformArgs(raw, current, interpreter) {
        if (!current) return null;
        const args = commandArgs(raw);
        const idField = field(args, ["id", "surfaceId", "videoId"]);
        const id = idField.present ? integer(idField.value, 1, MAX_ID) : null;
        if (id === null || id !== current.id) return null;
        const merged = copyDescriptor(current);
        delete merged._reactorVideoDescriptor;
        merged.opacity = current.opacity * 255;
        merged.volume = current.volume * 100;
        const mappings = [
            ["target", ["target", "bindTo"]], ["eventId", ["eventId", "event"]],
            ["x", ["x", "xOffset"]], ["y", ["y", "yOffset"]],
            ["z", ["z", "elevation"]], ["width", ["width", "sizeX"]],
            ["height", ["height", "sizeY"]], ["rotationX", ["rotationX", "rotateX"]],
            ["rotationY", ["rotationY", "rotateY"]],
            ["rotationZ", ["rotationZ", "rotateZ", "rotation"]],
            ["scaleX", ["scaleX"]], ["scaleY", ["scaleY"]],
            ["loop", ["loop", "repeat"]],
            ["muted", ["muted"]], ["volume", ["volume", "audioVolume"]],
            ["playbackRate", ["playbackRate", "rate"]], ["layer", ["layer", "zIndex"]],
            ["depth", ["depth"]], ["curve", ["curve", "curveAngle"]],
            ["cullDistance", ["cullDistance", "cullingDistance", "bufferDistance"]],
            ["scanlines", ["scanlines"]], ["worldCorners", ["worldCorners"]]
        ];
        for (const mapping of mappings) {
            const found = field(args, mapping[1]);
            if (found.present) merged[mapping[0]] = found.value;
        }
        const opacity = field(args, ["opacity"]);
        const alpha = field(args, ["alpha"]);
        if (opacity.present) {
            merged.opacity = opacity.value;
            delete merged.alpha;
        } else if (alpha.present) {
            delete merged.opacity;
            merged.alpha = alpha.value;
        }
        const audio = field(args, ["audio", "audible"]);
        if (audio.present && !field(args, ["muted"]).present) {
            const audible = booleanValue(audio.value);
            if (audible === null) return null;
            merged.muted = !audible;
        }

        const sizeChanged = field(args, ["width", "sizeX", "height", "sizeY"]).present;
        if (hasCornerInput(args)) {
            const corners = field(args, ["corners", "fourCorners"]);
            if (corners.present) merged.corners = corners.value;
            else delete merged.corners;
            for (const key of ["x0", "y0", "x1", "y1", "x2", "y2", "x3", "y3",
                "topLeftX", "topLeftY", "topRightX", "topRightY",
                "bottomRightX", "bottomRightY", "bottomLeftX", "bottomLeftY",
                "corner0X", "corner0Y", "corner1X", "corner1Y", "corner2X",
                "corner2Y", "corner3X", "corner3Y"]) {
                if (own(args, key)) merged[key] = args[key];
            }
            merged.customCorners = true;
        } else if (sizeChanged && !current.customCorners) {
            delete merged.corners;
            merged.customCorners = false;
        }
        const normalized = normalizeShowArgs(merged, interpreter);
        if (!normalized) return null;
        normalized.generation = current.generation;
        normalized.mapId = current.mapId;
        normalized.file = current.file;
        normalized.wait = current.wait;
        normalized.ended = current.ended;
        normalized.waitReleased = current.waitReleased;
        return normalized;
    }

    function normalizeStopArgs(raw) {
        const args = commandArgs(raw);
        const found = field(args, ["id", "surfaceId", "videoId"]);
        return found.present ? integer(found.value, 1, MAX_ID) : null;
    }

    function mapIdOf(map) {
        if (!map) return 0;
        const value = typeof map.mapId === "function" ? map.mapId() : map._mapId;
        return integer(value, 0, MAX_ID) || 0;
    }

    function currentMap() {
        return typeof $gameMap !== "undefined" ? $gameMap : null;
    }

    function currentDataMap() {
        return typeof $dataMap !== "undefined" ? $dataMap : null;
    }

    function currentPlayer() {
        return typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
    }

    function currentGraphics() {
        return typeof Graphics !== "undefined" ? Graphics : { width: 816, height: 624 };
    }

    function destroyPixiObject(object) {
        if (!object) return;
        if (object.parent && object.parent.removeChild) object.parent.removeChild(object);
        if (object.destroy) object.destroy({ children: false, texture: false, textureSource: false });
    }

    function destroyPixiMesh(mesh) {
        if (!mesh) return;
        const geometry = mesh.geometry;
        destroyPixiObject(mesh);
        if (geometry && typeof geometry.destroy === "function") geometry.destroy();
    }

    /** Unhook a PIXI video source from its element without touching the element. */
    function releasePixiVideo(source) {
        const video = source.resource;
        if (video && video.removeEventListener) {
            for (const [type, handler, capture] of [["play", "_onPlayStart"], ["pause", "_onPlayStop"], ["seeked", "_onSeeked"],
                ["canplay", "_onCanPlay"], ["canplaythrough", "_onCanPlayThrough"], ["loadedmetadata", "_onLoadedMetadata"], ["error", "_onError", true]]) {
                if (typeof source[handler] === "function") video.removeEventListener(type, source[handler], !!capture);
            }
        }
        // Stops its frame callback while the element is still there: the source's destroy() asks
        // _configureAutoUpdate, which reads resource.paused and throws once resource is null.
        try { source.autoUpdate = false; } catch (error) { /* an older source has no switch */ }
        try { source.resource = null; } catch (error) { /* a read-only resource keeps it */ }
    }

    function dispose(object) {
        if (object && typeof object.dispose === "function") object.dispose();
    }

    /*
     * A placed plane's turn, set only when it changes. Setting an Euler
     * rebuilds the quaternion (six trig calls) even to the value it holds,
     * and a map's posters were turned to the same angles every tick. The
     * write is skipped only while the angles and the quaternion are exactly
     * what the last write here left, so the result is the write's own.
     * `RPGReactorMediaSurfaces.turnCache.enabled = false` writes every time.
     */
    const turnCache = { enabled: true };
    const secondPlacement = { enabled: true };
    // Looping videos nobody can see pause until a surface showing them comes into view (MediaSurfaceManager.budgetVideos).
    const videoBudget = { enabled: true, HIDE_FRAMES: 30 };
    function setMeshTurn(mesh, rx, ry, rz) {
        const r = mesh.rotation, q = mesh.quaternion;
        const memo = mesh.userData.rrTurnMemo;
        if (memo && turnCache.enabled && memo[0] === rx && memo[1] === ry && memo[2] === rz
            && r._x === rx && r._y === ry && r._z === rz && r._order === memo[3]
            && q._x === memo[4] && q._y === memo[5] && q._z === memo[6] && q._w === memo[7]) return;
        r.set(rx, ry, rz);
        const note = memo || (mesh.userData.rrTurnMemo = [0, 0, 0, "", 0, 0, 0, 1]);
        note[0] = rx; note[1] = ry; note[2] = rz; note[3] = r._order;
        note[4] = q._x; note[5] = q._y; note[6] = q._z; note[7] = q._w;
    }

    // PlaneGeometry orders its vertices TL, TR, BL, BR; saved quads use
    // TL, TR, BR, BL. Keep UVs attached to their corner as the plane deforms.
    // When `curveDeg` is non-zero (-360..360), the surface bends horizontally
    // into a smooth cylindrical arc whose arc length equals `width` (positive
    // bends edges forward into a concave panoramic viewscreen; negative wraps
    // convex around a column). Center stays anchored at local (0, 0, 0).
    function applyWorldCorners(geometry, corners, width, height) {
        if (!corners) return geometry;
        const position = geometry.getAttribute('position');
        [0,1,3,2].forEach((corner,index) => position.setXYZ(index,
            corners[corner].x * width, -corners[corner].y * height, 0));
        position.needsUpdate = true;
        geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
        return geometry;
    }

    function buildSurfaceGeometry(width, height, corners, curveDeg) {
        const deg = Number(curveDeg) || 0;
        if (Math.abs(deg) < 0.01) {
            return applyWorldCorners(new THREE.PlaneGeometry(width, height), corners, width, height);
        }
        const clamped = Math.max(-360, Math.min(360, deg));
        const arc = clamped * DEG;
        const segs = Math.max(8, Math.min(64, Math.ceil(Math.abs(clamped) / 4)));
        const geometry = new THREE.PlaneGeometry(width, height, segs, 1);
        const position = geometry.getAttribute("position");
        const radius = width / arc;
        const c0 = corners && corners[0], c1 = corners && corners[1], c2 = corners && corners[2], c3 = corners && corners[3];
        for (let i = 0; i < position.count; i++) {
            const vx = position.getX(i), vy = position.getY(i);
            let lx = vx, ly = vy;
            if (c0 && c1 && c2 && c3) {
                const u = width ? (vx / width + 0.5) : 0.5;
                const v = height ? (0.5 - vy / height) : 0.5;
                const tx = c0.x + (c1.x - c0.x) * u, ty = c0.y + (c1.y - c0.y) * u;
                const bx = c3.x + (c2.x - c3.x) * u, by = c3.y + (c2.y - c3.y) * u;
                lx = (tx + (bx - tx) * v) * width;
                ly = -(ty + (by - ty) * v) * height;
            }
            const theta = width ? (lx / width) * arc : 0;
            position.setXYZ(i, radius * Math.sin(theta), ly, radius * (1 - Math.cos(theta)));
        }
        position.needsUpdate = true;
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        return geometry;
    }

    class MediaSurfaceOwner {
        constructor(manager, descriptor, spriteset) {
            this.manager = manager;
            this.id = descriptor.id;
            this.generation = descriptor.generation;
            this.descriptor = descriptor;
            this.spriteset = spriteset;
            this.cleaned = false;
            this.started = false;
            this.listeners = [];
            this.isImage = isImageFile(descriptor.file);
            try {
                if (this.isImage) this.createImage();
                else this.createVideo();
                this.attach(spriteset);
            } catch (error) {
                this.cleanup("error");
                throw error;
            }
        }

        current() {
            return !this.cleaned && this.manager.isCurrent(this.id, this.generation);
        }

        listen(target, type, callback, options) {
            target.addEventListener(type, callback, options);
            this.listeners.push({ target: target, type: type, callback: callback, options: options });
        }

        createVideo() {
            if (typeof document === "undefined" || !document.createElement) return;
            // A muted surface playing a file another muted surface already
            // plays, the same way, shows that one's picture: one decoder, and
            // on a 3D map one texture uploaded once a frame, however many
            // screens show it. The Demo's start map had six of one video.
            const shared = this.manager.joinVideo ? this.manager.joinVideo(this) : null;
            if (shared) {
                this.shared = shared;
                this.video = shared.video;
                this.listenVideo(shared.video);
                return;
            }
            const video = document.createElement("video");
            this.video = video;
            this.shared = this.manager.shareVideo ? this.manager.shareVideo(this, video) : null;
            video.preload = "auto";
            video.playsInline = true;
            video.setAttribute("playsinline", "");
            video.setAttribute("webkit-playsinline", "");
            video.loop = this.descriptor.loop;
            video.muted = this.descriptor.muted;
            video.defaultMuted = this.descriptor.muted;
            video.playbackRate = this.descriptor.playbackRate;
            video.src = movieUrl(this.descriptor.file);
            this.listenVideo(video);
            this.updateAudio();
        }

        listenVideo(video) {
            this.listen(video, "ended", () => {
                if (this.current()) this.manager.ended(this.id, this.generation);
            });
            this.listen(video, "error", event => {
                if (this.current()) this.manager.failed(this.id, this.generation, event);
            });
            this.listen(video, "abort", event => {
                if (this.current() && !this.cleaned) this.manager.failed(this.id, this.generation, event);
            });
        }

        createImage() {
            // In the game, pictures load through ImageManager so encrypted
            // deployments (.png_) decrypt exactly as Show Picture does. The
            // editor previews and tests have no ImageManager and read raw.
            // Only .png is implied by the picture loader; a JPG or WebP keeps
            // its extension so the loader does not look for a PNG twin.
            const file = this.descriptor.file, name = /\.png$/i.test(file) ? file.replace(/\.[^.]+$/, "") : file;
            if (typeof ImageManager !== "undefined"
                && (ImageManager.loadPicture || ImageManager.loadBitmap)) {
                this.bitmap = ImageManager.loadPicture
                    ? ImageManager.loadPicture(name)
                    : ImageManager.loadBitmap("img/pictures/", name);
                return;
            }
            if (typeof document === "undefined" || !document.createElement) return;
            const image = document.createElement("img");
            this.image = image;
            this.listen(image, "error", event => {
                if (this.current()) this.manager.failed(this.id, this.generation, event);
            });
            image.src = pictureUrl(this.descriptor.file);
        }

        imageReady() {
            if (this.bitmap) return !!(this.bitmap.isReady && this.bitmap.isReady());
            const image = this.image;
            return !!(image && image.complete && image.naturalWidth > 0);
        }

        /** The picture as loaded, for a texture that takes any image-like: no canvas copy is made of it. */
        imageSource() {
            if (this.bitmap) return this.bitmap.image || this.bitmap.canvas || null;
            return this.image || null;
        }

        /** The decoded pixels as a canvas, for PIXI's CanvasSource. */
        imageCanvas() {
            if (this.bitmap) return this.bitmap.canvas || null;
            const image = this.image;
            if (!image || !image.naturalWidth) return null;
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            canvas.getContext("2d").drawImage(image, 0, 0);
            return canvas;
        }

        attach(spriteset) {
            if (this.cleaned || !spriteset || this.backend) return false;
            if (!this.video && !this.isImage) return false;
            // A texture built from an undecoded image is a silent black
            // quad; update() retries attach each frame until the pixels
            // are actually in.
            if (this.isImage && !this.imageReady()) {
                this.spriteset = spriteset;
                return false;
            }
            this.spriteset = spriteset;
            const backend = this.desiredBackend(this.descriptor);
            if (backend === "three") {
                const state = spriteset._reactor3d;
                this.attachThree(state);
            } else if (backend === "pixi") {
                if (typeof PIXI === "undefined") return false;
                this.attachPixi(spriteset);
            } else {
                return false;
            }
            this.attachmentKey = this.attachmentKeyFor(this.descriptor);
            this.startPlayback();
            return true;
        }

        desiredBackend(descriptor) {
            if (descriptor.target === "screen" || !this.mapWants3D()) return "pixi";
            if (this.spriteset && this.spriteset._reactor3d && typeof THREE !== "undefined") {
                return "three";
            }
            if (this.spriteset && this.spriteset._reactor3dFailed) return "pixi";
            return null;
        }

        attachmentKeyFor(descriptor) {
            const backend = this.desiredBackend(descriptor);
            if (backend === "pixi") return "pixi:" + (descriptor.target === "screen" ? "screen" : "map");
            if (backend === "three") return "three:" + (descriptor.layer >= 5 ? "above" : "world");
            return "pending";
        }

        needsRecreate(descriptor) {
            // Muted, loop, speed or file changed under a shared video: this surface needs its own.
            if (this.shared && this.manager.videoShareKey(descriptor) !== this.shared.key) return true;
            return !!this.backend && this.attachmentKey !== this.attachmentKeyFor(descriptor);
        }

        mapWants3D() {
            if (typeof Reactor3D === "undefined") return false;
            if (Reactor3D.shouldRender3D) return Reactor3D.shouldRender3D(currentDataMap());
            return !!(Reactor3D.isMap3D && Reactor3D.isMap3D(currentDataMap()));
        }

        startPlayback() {
            if (this.isImage) {
                this.started = true;
                return;
            }
            if (this.started || !this.video) return;
            this.started = true;
            // A shared video someone already started keeps its place: loading
            // it again would restart every screen showing it.
            const joined = !!(this.shared && this.shared.started);
            if (this.shared) this.shared.started = true;
            if (this.videoSource && this.videoSource.load) {
                // The element began loading when its src was set. PIXI's
                // load() restarts that load unless the metadata is already
                // in, and the restart fires "abort", which reads as failure.
                // So wait for the element first; PIXI then resolves at once.
                const loadSource = () => {
                    Promise.resolve(this.videoSource.load()).then(() => {
                        if (this.current()) this.restoreAndPlay();
                    }).catch(error => {
                        if (this.current()) this.manager.failed(this.id, this.generation, error);
                    });
                };
                if (this.video.readyState >= 1 && this.video.videoWidth > 0) loadSource();
                else this.listen(this.video, "loadedmetadata", () => {
                    if (this.current()) loadSource();
                }, { once: true });
            } else {
                if (!joined) {
                    try { this.video.load(); } catch (error) {
                        this.manager.failed(this.id, this.generation, error);
                        return;
                    }
                }
                if (this.video.readyState >= 1) this.restoreAndPlay();
                else this.listen(this.video, "loadedmetadata", () => {
                    if (this.current()) this.restoreAndPlay();
                }, { once: true });
            }
        }

        restoreAndPlay() {
            if (!this.video || this.cleaned) return;
            const time = finiteNumber(this.descriptor.currentTime, 0, Number.MAX_SAFE_INTEGER) || 0;
            // Only the surface that opened a shared video places it.
            if (time > 0 && !(this.shared && this.shared.owner !== this)) {
                try {
                    const duration = Number(this.video.duration);
                    this.video.currentTime = Number.isFinite(duration) && duration > 0
                        ? Math.min(time, Math.max(0, duration - 0.001)) : time;
                } catch (error) { /* metadata may still be incomplete on a browser edge case */ }
            }
            // From here the shared video's own time says where it stands (`joinVideo`).
            if (this.shared && this.shared.owner === this) this.shared.placed = true;
            this.play();
        }

        autoplayBlocked(error) {
            return !!error && (error.name === "NotAllowedError"
                || /notallowed|user gesture|user activation/i.test(String(error.message || error)));
        }

        play() {
            if (!this.video || this.cleaned) return;
            // Started by anything (a second surface of the same file, a rebuilt one): the out-of-sight pause's marks no
            // longer describe it, or the budget would think it still paused and never pause it again.
            this.video._rrOffPaused = false;
            this.video._rrUnseen = 0;
            let result;
            try {
                result = this.video.play();
            } catch (error) {
                if (this.current() && this.autoplayBlocked(error)) this.awaitingGesture = true;
                else if (this.current()) this.manager.failed(this.id, this.generation, error);
                return;
            }
            if (result && typeof result.then === "function") {
                result.then(() => {
                    if (this.current()) this.awaitingGesture = false;
                }).catch(error => {
                    if (!this.current()) return;
                    if (this.autoplayBlocked(error)) {
                        this.awaitingGesture = true;
                        return;
                    }
                    // An abort means pause() or teardown raced this start —
                    // scene switches do that on purpose. Nothing to report.
                    if (error && error.name === "AbortError") return;
                    this.manager.failed(this.id, this.generation, error);
                });
            }
        }

        retryPlayback() {
            if (!this.awaitingGesture || !this.current()) return;
            this.awaitingGesture = false;
            this.play();
        }

        attachPixi(spriteset) {
            if (this.isImage) {
                const canvas = this.imageCanvas();
                if (!canvas) throw new Error("Image surface has no decoded image");
                this.imagePixiSource = new PIXI.CanvasSource({ resource: canvas });
                this.pixiTexture = new PIXI.Texture({ source: this.imagePixiSource });
            } else {
                const source = new PIXI.VideoSource({
                    resource: this.video, width: 1, height: 1,
                    autoLoad: false, autoPlay: false, updateFPS: 0
                });
                const onSourceError = event => {
                    if (this.current()) this.manager.failed(this.id, this.generation, event);
                };
                if (source.on) source.on("error", onSourceError);
                this.videoSourceError = onSourceError;
                this.videoSource = source;
                this.pixiTexture = new PIXI.Texture({ source: source, dynamic: true });
            }
            this.pixiContainer = new PIXI.Container();
            this.pixiContainer.__rrUpdatesChildren = true;
            this.pixiMesh = new PIXI.PerspectiveMesh({ texture: this.pixiTexture });
            this.pixiContainer.addChild(this.pixiMesh);
            this.backend = "pixi";
            this.syncPixiScanlines();
            const screen = this.descriptor.target === "screen";
            const parent = screen ? (spriteset._baseSprite || spriteset) : spriteset._tilemap;
            if (!parent || !parent.addChild) throw new Error("Media surface has no PIXI map container");
            if (screen && own(parent, "sortableChildren")) parent.sortableChildren = true;
            parent.addChild(this.pixiContainer);
            this.applyDescriptor(this.descriptor, true);
        }

        createPixiScanline() {
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.min(2048, Math.round(this.descriptor.width)));
            canvas.height = Math.max(1, Math.min(2048, Math.round(this.descriptor.height)));
            const context = canvas.getContext("2d");
            context.fillStyle = "rgba(0,0,0," + (this.descriptor.scanlines * 0.5) + ")";
            // One dark line every other pixel, the classic CRT pitch.
            for (let y = 0; y < canvas.height; y += 2) context.fillRect(0, y, canvas.width, 1);
            this.scanlineSource = new PIXI.CanvasSource({ resource: canvas });
            this.scanlineTexture = new PIXI.Texture({ source: this.scanlineSource });
            this.scanlineMesh = new PIXI.PerspectiveMesh({ texture: this.scanlineTexture });
            this.scanlineMesh.blendMode = "multiply";
            this.pixiContainer.addChild(this.scanlineMesh);
        }

        destroyPixiScanline() {
            destroyPixiMesh(this.scanlineMesh);
            this.scanlineMesh = null;
            if (this.scanlineTexture && this.scanlineTexture.destroy) this.scanlineTexture.destroy(true);
            this.scanlineTexture = null;
            this.scanlineSource = null;
        }

        syncPixiScanlines() {
            if (this.descriptor.scanlines && !this.scanlineMesh) this.createPixiScanline();
            if (!this.descriptor.scanlines && this.scanlineMesh) this.destroyPixiScanline();
        }

        attachThree(state) {
            // A picture shares its source with every other surface showing that file (one upload).
            const pictures = typeof Reactor3D !== "undefined" && Reactor3D && Reactor3D.ScenePictures;
            const texture = this.isImage
                ? (pictures ? pictures.texture(this.imageSource(), true) : new THREE.CanvasTexture(this.imageSource()))
                : this.shared ? this.manager.sharedThreeTexture(this.shared, this)
                : watchVideoImport(new THREE.VideoTexture(this.video), threeRenderer());
            if (this.isImage) texture.needsUpdate = true;
            texture.generateMipmaps = false;
            if (THREE.LinearFilter) {
                texture.minFilter = THREE.LinearFilter;
                texture.magFilter = THREE.LinearFilter;
            }
            if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
            this.threeTexture = texture;
            this.threeGeometry = this.makeThreeGeometry();
            this.threeMaterial = new THREE.MeshBasicMaterial({
                map: texture, transparent: true, opacity: this.descriptor.opacity,
                side: THREE.DoubleSide, depthTest: true, depthWrite: this.descriptor.opacity >= 1,
                forceSinglePass: true
            });
            this.threeMesh = new THREE.Mesh(this.threeGeometry, this.threeMaterial);
            const group = this.threeGroup(state, this.descriptor);
            if (!group) throw new Error("Media surface has no Reactor3D world group");
            group.add(this.threeMesh);
            this.threeState = state;
            this.backend = "three";
            this.syncThreeScanlines(group);
            this.applyDescriptor(this.descriptor, true);
        }

        threeGroup(state, descriptor) {
            const scene = state && state.scene;
            if (!scene) return null;
            if (descriptor.layer >= 5) {
                const group = scene.aboveBillboardsGroup
                    ? scene.aboveBillboardsGroup()
                    : (scene.aboveGroup && scene.aboveGroup());
                this.ensureUpperPass(state, scene);
                return group;
            }
            return scene.modelsGroup && scene.modelsGroup();
        }

        ensureUpperPass(state, scene) {
            const spriteset = this.spriteset;
            if (!spriteset || spriteset._reactor3dAbove
                || typeof spriteset.createReactor3DSprite !== "function") return;
            const hadOwn = own(scene, "hasAbove");
            const original = scene.hasAbove;
            scene.hasAbove = () => true;
            try {
                spriteset.createReactor3DSprite(state.viewport, scene);
            } finally {
                if (hadOwn) scene.hasAbove = original;
                else delete scene.hasAbove;
            }
        }

        worldSize() {
            return { width: this.worldWidth(), height: this.worldHeight() };
        }

        // The two halves of worldSize, for the per-tick placement, which
        // made a record of them twice a frame per surface to read two numbers.
        worldWidth() {
            const map = currentMap();
            return this.descriptor.width / (map && map.tileWidth ? map.tileWidth() : 48);
        }

        worldHeight() {
            const map = currentMap();
            return this.descriptor.height / (map && map.tileHeight ? map.tileHeight() : 48);
        }

        makeThreeGeometry() {
            const size = this.worldSize();
            return buildSurfaceGeometry(size.width, size.height, this.descriptor.worldCorners, this.descriptor.curve);
        }

        createThreeScanline(group) {
            const canvas = document.createElement("canvas");
            canvas.width = 2;
            canvas.height = 2;
            const context = canvas.getContext("2d");
            context.fillStyle = "rgba(0,0,0," + (this.descriptor.scanlines * 0.5) + ")";
            context.fillRect(0, 0, 2, 1);
            const texture = new THREE.CanvasTexture(canvas);
            if (THREE.RepeatWrapping) {
                texture.wrapS = THREE.RepeatWrapping;
                texture.wrapT = THREE.RepeatWrapping;
            }
            if (texture.repeat && texture.repeat.set) {
                texture.repeat.set(Math.max(1, this.descriptor.width * Math.abs(this.descriptor.scaleX) / 2),
                    Math.max(1, this.descriptor.height * Math.abs(this.descriptor.scaleY) / 2));
            }
            texture.needsUpdate = true;
            const material = new THREE.MeshBasicMaterial({
                map: texture, transparent: true, opacity: 1, side: THREE.DoubleSide,
                depthTest: true, depthWrite: false, polygonOffset: true,
                polygonOffsetFactor: -2, polygonOffsetUnits: -2,
                forceSinglePass: true
            });
            const geometry = this.makeThreeGeometry();
            const mesh = new THREE.Mesh(geometry, material);
            group.add(mesh);
            this.threeScanTexture = texture;
            this.threeScanMaterial = material;
            this.threeScanGeometry = geometry;
            this.threeScanMesh = mesh;
        }

        destroyThreeScanline() {
            if (this.threeScanMesh && this.threeScanMesh.parent) {
                this.threeScanMesh.parent.remove(this.threeScanMesh);
            }
            dispose(this.threeScanGeometry);
            dispose(this.threeScanMaterial);
            dispose(this.threeScanTexture);
            this.threeScanMesh = null;
            this.threeScanGeometry = null;
            this.threeScanMaterial = null;
            this.threeScanTexture = null;
        }

        syncThreeScanlines(group) {
            if (this.descriptor.scanlines && !this.threeScanMesh) this.createThreeScanline(group);
            if (!this.descriptor.scanlines && this.threeScanMesh) this.destroyThreeScanline();
        }

        updateAudio() {
            const video = this.video;
            if (this.isImage || !video) return;
            video.loop = this.descriptor.loop;
            video.muted = this.descriptor.muted;
            video.defaultMuted = this.descriptor.muted;
            video.playbackRate = this.descriptor.playbackRate;
            if (!this.descriptor.muted) this.ensureAudioRoute();
            if (this.gainNode && this.gainNode.gain) this.gainNode.gain.value = this.descriptor.volume;
            video.volume = this.audioSourceNode ? 1 : this.descriptor.volume;
        }

        ensureAudioRoute() {
            if (this.audioSourceNode || typeof WebAudio === "undefined") return;
            const context = WebAudio._context;
            const master = WebAudio._masterGainNode;
            if (!context || !master || !context.createMediaElementSource || !context.createGain) return;
            let source = null;
            let gain = null;
            try {
                source = context.createMediaElementSource(this.video);
                gain = context.createGain();
                gain.gain.value = this.descriptor.volume;
                source.connect(gain);
                gain.connect(master);
                this.audioSourceNode = source;
                this.gainNode = gain;
            } catch (error) {
                try { if (source) source.disconnect(); } catch (disconnectError) { /* partial route */ }
                try { if (gain) gain.disconnect(); } catch (disconnectError) { /* partial route */ }
                console.warn("RPGReactor media surface audio could not be routed.", error);
            }
        }

        character() {
            const map = currentMap();
            if (this.descriptor.target === "event") {
                return map && map.event ? map.event(this.descriptor.eventId) : null;
            }
            return this.descriptor.target === "player" ? currentPlayer() : null;
        }

        transformedCorners() {
            const turn = this.cornerTurn();
            return this.descriptor.corners.map(corner => this.transformCorner(corner, turn, {}));
        }

        /** The descriptor's turn and perspective, for transformCorner; one record, refilled. */
        cornerTurn() {
            const turn = this._cornerTurn || (this._cornerTurn = {});
            const rx = this.descriptor.rotationX * DEG;
            const ry = this.descriptor.rotationY * DEG;
            const rz = this.descriptor.rotationZ * DEG;
            turn.sx = Math.sin(rx); turn.cx = Math.cos(rx);
            turn.sy = Math.sin(ry); turn.cy = Math.cos(ry);
            turn.sz = Math.sin(rz); turn.cz = Math.cos(rz);
            turn.distance = Math.max(this.descriptor.width, this.descriptor.height, 1) * 4;
            return turn;
        }

        /** One corner of the flat quad, turned and foreshortened, into `out`. */
        transformCorner(corner, turn, out) {
            let x = corner.x * this.descriptor.scaleX;
            let y = corner.y * this.descriptor.scaleY * turn.cx;
            let z = corner.y * this.descriptor.scaleY * turn.sx;
            const nx = x * turn.cy + z * turn.sy;
            z = -x * turn.sy + z * turn.cy;
            x = nx;
            const px = x * turn.cz - y * turn.sz;
            const py = x * turn.sz + y * turn.cz;
            const scale = turn.distance / Math.max(turn.distance * 0.1, turn.distance + z);
            out.x = px * scale;
            out.y = py * scale;
            return out;
        }

        setPixiCorners(mesh, corners) {
            if (!mesh || !mesh.setCorners) return;
            mesh.setCorners(corners[0].x, corners[0].y, corners[1].x, corners[1].y,
                corners[2].x, corners[2].y, corners[3].x, corners[3].y);
        }

        applyDescriptor(descriptor, forceGeometry) {
            if (this.cleaned) return;
            const old = this.descriptor;
            this.descriptor = descriptor;
            this.updateAudio();
            if (this.backend === "pixi") {
                if (this.scanlineMesh && old && (old.scanlines !== descriptor.scanlines
                    || old.width !== descriptor.width || old.height !== descriptor.height)) {
                    this.destroyPixiScanline();
                }
                this.syncPixiScanlines();
                const corners = this.transformedCorners();
                this.setPixiCorners(this.pixiMesh, corners);
                this.setPixiCorners(this.scanlineMesh, corners);
                this.pixiContainer.alpha = descriptor.opacity;
                this.pixiContainer.z = descriptor.layer + descriptor.depth / 10000;
                this.pixiContainer.zIndex = descriptor.layer + descriptor.depth / 10000;
            } else if (this.backend === "three") {
                if (this.threeScanMesh && old && (old.scanlines !== descriptor.scanlines
                    || old.width !== descriptor.width || old.height !== descriptor.height
                    || old.scaleX !== descriptor.scaleX || old.scaleY !== descriptor.scaleY)) {
                    this.destroyThreeScanline();
                }
                const resized = forceGeometry || !old || old.width !== descriptor.width
                    || old.height !== descriptor.height
                    || (old.curve || 0) !== (descriptor.curve || 0)
                    || JSON.stringify(old.worldCorners) !== JSON.stringify(descriptor.worldCorners);
                if (resized) {
                    const geometry = this.makeThreeGeometry();
                    dispose(this.threeGeometry);
                    this.threeGeometry = geometry;
                    this.threeMesh.geometry = geometry;
                    if (this.threeScanMesh) {
                        const scanGeometry = this.makeThreeGeometry();
                        dispose(this.threeScanGeometry);
                        this.threeScanGeometry = scanGeometry;
                        this.threeScanMesh.geometry = scanGeometry;
                    }
                }
                this.syncThreeScanlines(this.threeMesh.parent);
                this.threeMaterial.opacity = descriptor.opacity;
                this.threeMaterial.transparent = descriptor.opacity < 1;
                this.threeMaterial.depthWrite = descriptor.opacity >= 1;
                this.threeMaterial.needsUpdate = true;
                this.threeMesh.renderOrder = descriptor.layer * 1000 + descriptor.depth;
                if (this.threeScanMesh) this.threeScanMesh.renderOrder = this.threeMesh.renderOrder + 1;
            }
            this.update();
        }

        updatePixiPosition() {
            const descriptor = this.descriptor;
            const map = currentMap();
            const character = this.character();
            let x;
            let y;
            if (descriptor.target === "screen") {
                x = descriptor.x;
                y = descriptor.y;
            } else if (character) {
                x = (character.screenX ? character.screenX() : 0) + descriptor.x;
                y = (character.screenY ? character.screenY() : 0) + descriptor.y;
            } else if (descriptor.target === "map" && map) {
                const tw = map.tileWidth ? map.tileWidth() : 48;
                const th = map.tileHeight ? map.tileHeight() : 48;
                const adjustedX = map.adjustX ? map.adjustX(descriptor.x) : descriptor.x;
                const adjustedY = map.adjustY ? map.adjustY(descriptor.y) : descriptor.y;
                x = adjustedX * tw + tw / 2;
                y = adjustedY * th + th / 2;
            } else {
                this.pixiContainer.visible = false;
                return;
            }
            // Map, event and player surfaces stand on their anchor, as they
            // do in 3D. Z is 3D elevation only: in 2D the dragged position is
            // the whole placement. Screen surfaces are centered on their
            // pixel position.
            if (descriptor.target !== "screen") {
                y -= descriptor.height * Math.abs(descriptor.scaleY) / 2;
            }
            this.pixiContainer.position.set(x, y);
            const graphics = currentGraphics();
            const margin = descriptor.cullDistance;
            // The quad's extent, one corner at a time through a kept point:
            // this runs every tick and only the bounds are wanted.
            const turn = this.cornerTurn();
            const corner = this._cornerPoint || (this._cornerPoint = { x: 0, y: 0 });
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const source of descriptor.corners) {
                this.transformCorner(source, turn, corner);
                if (corner.x < minX) minX = corner.x;
                if (corner.x > maxX) maxX = corner.x;
                if (corner.y < minY) minY = corner.y;
                if (corner.y > maxY) maxY = corner.y;
            }
            minX += x; maxX += x; minY += y; maxY += y;
            this.pixiContainer.visible = margin <= 0 || !(maxX < -margin
                || minX > graphics.width + margin || maxY < -margin
                || minY > graphics.height + margin);
            this.syncVideoUploads(minX, minY, maxX, maxY, graphics);
        }

        /**
         * A playing video uploads every decoded frame to the GPU whether its
         * quad is drawn or not: a flat map with a row of screens off to the
         * side spent more on those uploads than on the whole map. Off screen
         * (judged through the parent's last rendered transform, with a margin
         * for that frame of lag) the uploads wait, and the frame showing now
         * goes up the moment the quad comes back. Playback itself carries on.
         */
        syncVideoUploads(minX, minY, maxX, maxY, graphics) {
            const source = this.videoSource;
            if (!source || typeof source.autoUpdate !== "boolean") return;
            let shown = this.pixiContainer.visible !== false;
            const parent = this.pixiContainer.parent;
            const m = parent && parent.worldTransform;
            if (shown && m && Number.isFinite(m.a)) {
                const x1 = m.a * minX, x2 = m.a * maxX, y1 = m.c * minY, y2 = m.c * maxY;
                const u1 = m.b * minX, u2 = m.b * maxX, v1 = m.d * minY, v2 = m.d * maxY;
                const left = Math.min(x1, x2) + Math.min(y1, y2) + m.tx;
                const right = Math.max(x1, x2) + Math.max(y1, y2) + m.tx;
                const top = Math.min(u1, u2) + Math.min(v1, v2) + m.ty;
                const bottom = Math.max(u1, u2) + Math.max(v1, v2) + m.ty;
                const pad = VIDEO_UPLOAD_MARGIN;
                shown = !(right < -pad || left > graphics.width + pad || bottom < -pad || top > graphics.height + pad);
            }
            if (source.autoUpdate === shown) return;
            source.autoUpdate = shown;
            if (shown && typeof source.updateFrame === "function") source.updateFrame();
        }

        updateThreePosition() {
            const descriptor = this.descriptor;
            const map = currentMap();
            const character = this.character();
            const camera = this.threeState && this.threeState.camera;
            let x = descriptor.x + 0.5;
            let y = descriptor.z;
            let z = descriptor.y + 0.5;
            const holder = descriptor.anchor && character && typeof Reactor3D !== "undefined"
                && Reactor3D.modelHolderFor ? Reactor3D.modelHolderFor(character) : null;
            if (holder && holder.object && Reactor3D.effectAnchorWorld) {
                // On the model: the anchor's world point, turned with the
                // model, sized by the surface's own scale.
                const frame = Reactor3D.effectAnchorTransform
                    ? (this._anchorFrame = Reactor3D.effectAnchorTransform(holder.object, descriptor, this._anchorFrame)) : null;
                const world = frame ? frame.world : Reactor3D.effectAnchorWorld(holder.object, descriptor, new THREE.Vector3());
                const turn = (this._anchorTurn || (this._anchorTurn = new THREE.Quaternion())).setFromEuler(
                    (this._anchorEuler || (this._anchorEuler = new THREE.Euler())).set(
                        descriptor.rotationX * DEG, descriptor.rotationY * DEG, descriptor.rotationZ * DEG, "YXZ"));
                const modelTurn = frame ? frame.turn : holder.object.getWorldQuaternion(new THREE.Quaternion());
                // Anchored to a posed part, the plane turns with the part.
                const poseTurn = frame ? frame.pose : (Reactor3D.effectAnchorQuaternion
                    ? Reactor3D.effectAnchorQuaternion(holder.object, descriptor, new THREE.Quaternion()) : null);
                // Sized in the model's units: the plane's own geometry is in
                // tiles, so it is scaled to (units × the model's world scale).
                let sx = descriptor.scaleX, sy = descriptor.scaleY;
                if (descriptor.anchor.size) {
                    const worldScale = frame ? frame.scale : holder.object.getWorldScale(new THREE.Vector3());
                    const width = this.worldWidth(), height = this.worldHeight();
                    if (width > 0 && height > 0) {
                        sx = descriptor.anchor.size[0] * worldScale.x / width * descriptor.scaleX;
                        sy = descriptor.anchor.size[1] * worldScale.y / height * descriptor.scaleY;
                    }
                }
                // The plane and its scanlines, if any: two named meshes, not
                // an array filtered out of them every tick.
                for (let m = 0; m < 2; m++) {
                    const mesh = m === 0 ? this.threeMesh : this.threeScanMesh;
                    if (!mesh) continue;
                    mesh.position.copy(world);
                    mesh.quaternion.copy(modelTurn).multiply(turn);
                    if (poseTurn) mesh.quaternion.premultiply(poseTurn);
                    mesh.scale.set(sx, sy, 1);
                    mesh.visible = true;
                }
                return;
            }
            if (character) {
                const tw = map && map.tileWidth ? map.tileWidth() : 48;
                const th = map && map.tileHeight ? map.tileHeight() : 48;
                if (typeof Reactor3D !== "undefined" && Reactor3D.standingPlaceFor
                    && Reactor3D.pointOf) {
                    const stand = Reactor3D.standingPlaceFor(character);
                    const at = Reactor3D.pointOf(camera, character._realX + 0.5, stand);
                    x = at.x + descriptor.x / tw;
                    y = at.y + descriptor.z;
                    z = at.z + descriptor.y / th;
                } else {
                    x = character._realX + 0.5 + descriptor.x / tw;
                    y = descriptor.z;
                    z = character._realY + 0.5 + descriptor.y / th;
                }
            } else if (descriptor.target === "map") {
                const elevation = typeof Reactor3D !== "undefined" && Reactor3D.elevationAt
                    ? Reactor3D.elevationAt(currentDataMap(), Math.round(descriptor.x),
                        Math.round(descriptor.y)) : 0;
                y = elevation + descriptor.z;
            } else {
                this.threeMesh.visible = false;
                if (this.threeScanMesh) this.threeScanMesh.visible = false;
                return;
            }
            const width = this.worldWidth(), height = this.worldHeight();
            y += height * Math.abs(descriptor.scaleY) / 2;
            // Depth is the 3D forward/back control: tiles toward the camera.
            // The 2D placement (feet row) is the reference and stays put.
            z += descriptor.depth;
            const rx = descriptor.rotationX * DEG, ry = descriptor.rotationY * DEG, rz = descriptor.rotationZ * DEG;
            let visible = true;
            if (descriptor.cullDistance > 0 && camera && camera.position) {
                const dx = camera.position.x - x;
                const dy = camera.position.y - y;
                const dz = camera.position.z - z;
                const radius = Math.hypot(width * descriptor.scaleX,
                    height * descriptor.scaleY) / 2;
                visible = Math.hypot(dx, dy, dz) <= descriptor.cullDistance + radius;
            }
            for (let m = 0; m < 2; m++) {
                const mesh = m === 0 ? this.threeMesh : this.threeScanMesh;
                if (!mesh) continue;
                mesh.position.set(x, y, z);
                setMeshTurn(mesh, rx, ry, rz);
                mesh.scale.set(descriptor.scaleX, descriptor.scaleY, 1);
                mesh.visible = visible;
            }
        }

        update() {
            if (this.cleaned) return;
            this.captureCurrentTime(this.descriptor);
            if (!this.backend) {
                this.attach(this.spriteset);
                return;
            }
            if (this.backend === "pixi") this.updatePixiPosition();
            if (this.backend === "three") this.updateThreePosition();
        }

        captureCurrentTime(descriptor) {
            const target = descriptor || this.descriptor;
            const time = this.video && Number(this.video.currentTime);
            if (target && Number.isFinite(time) && time >= 0) target.currentTime = time;
        }

        cleanup(reason) {
            if (this.cleaned) return;
            const terminal = reason !== "suspend" && reason !== "recreate";
            this.captureCurrentTime(this.manager.descriptor(this.id) || this.descriptor);
            this.cleaned = true;
            for (const item of this.listeners.splice(0)) {
                item.target.removeEventListener(item.type, item.callback, item.options);
            }
            if (this.videoSource && this.videoSourceError && this.videoSource.off) {
                this.videoSource.off("error", this.videoSourceError);
            }

            this.destroyPixiScanline();
            destroyPixiMesh(this.pixiMesh);
            this.pixiMesh = null;
            destroyPixiObject(this.pixiContainer);
            this.pixiContainer = null;
            // PIXI's video source stops and empties its element when destroyed;
            // one other screens still show is let go of first.
            if (this.shared && this.shared.users.size > 1 && this.videoSource) releasePixiVideo(this.videoSource);
            if (this.pixiTexture && this.pixiTexture.destroy) this.pixiTexture.destroy(true);
            this.pixiTexture = null;
            this.videoSource = null;
            this.imagePixiSource = null;
            this.bitmap = null;
            this.image = null;

            this.destroyThreeScanline();
            if (this.threeMesh && this.threeMesh.parent) this.threeMesh.parent.remove(this.threeMesh);
            dispose(this.threeGeometry);
            dispose(this.threeMaterial);
            if (this.shared) this.manager.releaseThreeTexture(this.shared, this);
            else dispose(this.threeTexture);
            this.threeMesh = null;
            this.threeGeometry = null;
            this.threeMaterial = null;
            this.threeTexture = null;

            if (this.audioSourceNode) {
                try { this.audioSourceNode.disconnect(); } catch (error) { /* already disconnected */ }
            }
            if (this.gainNode) {
                try { this.gainNode.disconnect(); } catch (error) { /* already disconnected */ }
            }
            this.audioSourceNode = null;
            this.gainNode = null;

            // A shared video stops only with the last surface showing it.
            if (this.shared && !this.manager.leaveVideo(this.shared, this)) this.video = null;
            this.shared = null;
            if (this.video) {
                try { this.video.pause(); } catch (error) { /* media already gone */ }
                try {
                    this.video.removeAttribute("src");
                    this.video.src = "";
                    this.video.load();
                } catch (error) { /* teardown must remain idempotent */ }
            }
            this.video = null;
            if (terminal) this.manager.releaseWaiters(this.id, this.generation, reason || "teardown");
        }
    }

    const REFUSED_FOR = 600;

    class MediaSurfaceManager {
        constructor() {
            this._owners = new Map();
            this._waiters = new Map();
            this._spriteset = null;
            this._sharedVideos = new Map();
            this._refused = new Map();
            // The kill switch: false opens a video per surface, as before.
            this.shareVideos = true;
        }

        /** What must match for two surfaces to show one video: muted, the same file, loop and speed. */
        videoShareKey(descriptor) {
            if (!this.shareVideos || !descriptor || !descriptor.muted || isImageFile(descriptor.file)) return null;
            return descriptor.file + "|" + (descriptor.loop ? 1 : 0) + "|" + descriptor.playbackRate;
        }

        /** A playing video this surface can show instead of opening its own, or null. */
        joinVideo(owner) {
            const key = this.videoShareKey(owner.descriptor), entry = key && this._sharedVideos.get(key);
            if (!entry || !entry.video) return null;
            // A surface asked to start somewhere other than where the shared one stands keeps its own.
            const want = finiteNumber(owner.descriptor.currentTime, 0, Number.MAX_SAFE_INTEGER) || 0;
            // A video just opened reads 0 until its metadata is in and its opener has placed it: until then, where it
            // is going is what counts, or every screen rebuilt after the menu would open a video of its own.
            const at = entry.placed ? Number(entry.video.currentTime) || 0
                : finiteNumber(entry.owner && entry.owner.descriptor && entry.owner.descriptor.currentTime, 0, Number.MAX_SAFE_INTEGER) || 0;
            if (want > 0 && Math.abs(want - at) > 0.5) return null;
            entry.users.add(owner);
            return entry;
        }

        /** Offer a freshly opened video to later surfaces that play it the same way. */
        shareVideo(owner, video) {
            const key = this.videoShareKey(owner.descriptor);
            if (!key || this._sharedVideos.has(key)) return null;
            const entry = { key, video, owner, users: new Set([owner]), started: false, placed: false, texture: null, textureUsers: new Set() };
            this._sharedVideos.set(key, entry);
            return entry;
        }

        /** False while other surfaces still show the video (the leaver must not stop it). */
        leaveVideo(entry, owner) {
            entry.users.delete(owner);
            if (entry.users.size) {
                if (entry.owner === owner) entry.owner = entry.users.values().next().value;
                return false;
            }
            if (this._sharedVideos.get(entry.key) === entry) this._sharedVideos.delete(entry.key);
            return true;
        }

        /** One three texture per shared video: a new frame is uploaded once, not once per screen. */
        sharedThreeTexture(entry, owner) {
            if (!entry.texture) entry.texture = watchVideoImport(new THREE.VideoTexture(entry.video), threeRenderer());
            entry.textureUsers.add(owner);
            return entry.texture;
        }

        releaseThreeTexture(entry, owner) {
            entry.textureUsers.delete(owner);
            if (entry.textureUsers.size || !entry.texture) return;
            dispose(entry.texture);
            entry.texture = null;
        }

        store(map, create) {
            if (!map) return null;
            const mapId = mapIdOf(map);
            let store = map[STORE_KEY];
            const valid = store && typeof store === "object" && !Array.isArray(store)
                && store.mapId === mapId && store.surfaces
                && typeof store.surfaces === "object" && !Array.isArray(store.surfaces);
            if (!valid && create) {
                store = { mapId: mapId, serial: 0, surfaces: {} };
                map[STORE_KEY] = store;
            }
            return valid || create ? store : null;
        }

        descriptor(id) {
            const store = this.store(currentMap(), false);
            return store && store.surfaces[String(id)] || null;
        }

        isCurrent(id, generation) {
            const descriptor = this.descriptor(id);
            return !!descriptor && descriptor.generation === generation;
        }

        waitKey(id, generation) {
            return id + ":" + generation;
        }

        armWait(interpreter, descriptor) {
            if (!interpreter || !descriptor || !this.hasActiveMapSpriteset()) return false;
            descriptor.waitReleased = false;
            const key = this.waitKey(descriptor.id, descriptor.generation);
            if (!this._waiters.has(key)) this._waiters.set(key, new Set());
            this._waiters.get(key).add(interpreter);
            interpreter._reactorVideoSurfaceWait = {
                mapId: descriptor.mapId, id: descriptor.id, generation: descriptor.generation
            };
            if (typeof interpreter.setWaitMode === "function") interpreter.setWaitMode(WAIT_MODE);
            else interpreter._waitMode = WAIT_MODE;
            return true;
        }

        hasActiveMapSpriteset() {
            if (typeof SceneManager !== "undefined" && typeof Scene_Map !== "undefined") {
                const scene = SceneManager._scene;
                if (!(scene instanceof Scene_Map)) return false;
                const spriteset = scene._spriteset || this._spriteset;
                if (!spriteset) return false;
                if (typeof Spriteset_Map !== "undefined" && !(spriteset instanceof Spriteset_Map)) {
                    return false;
                }
                if (this._spriteset && this._spriteset !== spriteset) this.teardownRuntime("suspend");
                this._spriteset = spriteset;
                return true;
            }
            return !!this._spriteset;
        }

        retryPendingPlayback() {
            for (const owner of this._owners.values()) owner.retryPlayback();
        }

        releaseWaiters(id, generation) {
            const descriptor = this.descriptor(id);
            if (descriptor && descriptor.generation === generation) descriptor.waitReleased = true;
            const key = this.waitKey(id, generation);
            const waiters = this._waiters.get(key);
            if (waiters) {
                for (const interpreter of waiters) {
                    const token = interpreter._reactorVideoSurfaceWait;
                    if (token && token.id === id && token.generation === generation) {
                        interpreter._reactorVideoSurfaceWait = null;
                        if (interpreter._waitMode === WAIT_MODE) interpreter._waitMode = "";
                    }
                }
            }
            this._waiters.delete(key);
        }

        isWaiting(interpreter) {
            const token = interpreter && interpreter._reactorVideoSurfaceWait;
            if (!token || token.mapId !== mapIdOf(currentMap())) return false;
            const descriptor = this.descriptor(token.id);
            return !!descriptor && descriptor.generation === token.generation && !descriptor.ended
                && !descriptor.waitReleased;
        }

        seedMapSurfaces(mapData) {
            const rows = mapData?.reactor3d?.mediaSurfaces;
            if (!Array.isArray(rows)) return;
            for (const args of rows) {
                if (!args || typeof args !== "object") continue;
                const raw = { ...args, target: "map", wait: false };
                if (normalizeShowArgs(raw, null)) this.show(raw, null);
            }
        }

        show(raw, interpreter) {
            const descriptor = normalizeShowArgs(raw, interpreter);
            const map = currentMap();
            if (!descriptor || !map) {
                console.warn("RPGReactor media surface command was ignored because its descriptor or target is invalid.");
                return null;
            }
            const store = this.store(map, true);
            const old = store.surfaces[String(descriptor.id)];
            if (old) this.releaseWaiters(old.id, old.generation, "replacement");
            const owner = this._owners.get(descriptor.id);
            if (owner) owner.cleanup("replacement");
            this._owners.delete(descriptor.id);
            store.serial = Math.max(integer(store.serial, 0, Number.MAX_SAFE_INTEGER) || 0,
                old && old.generation || 0) + 1;
            descriptor.generation = store.serial;
            descriptor.mapId = store.mapId;
            store.surfaces[String(descriptor.id)] = descriptor;
            if (this.hasActiveMapSpriteset()) this.createOwner(descriptor);
            if (!this.isCurrent(descriptor.id, descriptor.generation)) return null;
            if (descriptor.wait && !this.armWait(interpreter, descriptor)) {
                descriptor.wait = false;
                descriptor.waitReleased = true;
                console.warn("RPGReactor media surface wait was not armed without an active map spriteset.");
            }
            return descriptor;
        }

        transform(raw, interpreter) {
            const id = normalizeStopArgs(raw);
            const current = id === null ? null : this.descriptor(id);
            const descriptor = normalizeTransformArgs(raw, current, interpreter);
            if (!descriptor) return null;
            const store = this.store(currentMap(), false);
            store.surfaces[String(id)] = descriptor;
            const owner = this._owners.get(id);
            if (owner && owner.generation === descriptor.generation) {
                try {
                    if (owner.needsRecreate(descriptor)) {
                        owner.captureCurrentTime(descriptor);
                        owner.cleanup("recreate");
                        this._owners.delete(id);
                        this.createOwner(descriptor);
                    } else {
                        owner.applyDescriptor(descriptor, false);
                    }
                } catch (error) {
                    this.failed(id, descriptor.generation, error);
                    return null;
                }
            }
            return descriptor;
        }

        stop(raw) {
            const id = typeof raw === "number" ? integer(raw, 1, MAX_ID) : normalizeStopArgs(raw);
            if (id === null) return false;
            const store = this.store(currentMap(), false);
            const descriptor = store && store.surfaces[String(id)];
            if (!descriptor) return false;
            delete store.surfaces[String(id)];
            this.releaseWaiters(id, descriptor.generation, "stop");
            const owner = this._owners.get(id);
            if (owner) owner.cleanup("stop");
            this._owners.delete(id);
            return true;
        }

        ended(id, generation) {
            if (!this.isCurrent(id, generation)) return;
            const descriptor = this.descriptor(id);
            if (descriptor.loop) return;
            // A video that does not loop is taken away when it ends, as a Stop
            // command for it would: left in place, its last frame stayed drawn
            // where it was on screen, no longer following the map or its event,
            // and was gone after the next menu. Stop releases whoever waits.
            this.stop(id);
        }

        failed(id, generation, error) {
            if (!this.isCurrent(id, generation)) return;
            // An aborted play() is teardown racing playback — a scene change
            // pulled the element mid-start. That is lifecycle, not failure;
            // a web build spammed one red AbortError per surface per switch.
            if (!error || error.name !== "AbortError") {
                const lost = this.descriptor(id);
                if (lost) this._refused.set(lost.file, typeof Graphics !== "undefined" && Number(Graphics.frameCount) || 0);
                console.error("RPGReactor media surface " + id + " failed.", error);
            }
            this.stop(id);
        }

        /**
         * Whether a file failed within the last REFUSED_FOR updates. A model that plays one asks for it on every
         * update it has none: a movie missing from the project was opened, failed, logged and thrown away sixty times a
         * second for each screen (2026-12-31). It is tried again now and then, for a file that comes back.
         */
        refused(file) {
            const at = this._refused.get(file);
            if (at === undefined) return false;
            const now = typeof Graphics !== "undefined" && Number(Graphics.frameCount) || 0;
            if (now >= at && now - at < REFUSED_FOR) return true;
            this._refused.delete(file);
            return false;
        }

        createOwner(descriptor) {
            if (!this._spriteset || descriptor.ended || typeof document === "undefined") return null;
            let owner;
            try {
                owner = new MediaSurfaceOwner(this, descriptor, this._spriteset);
                this._owners.set(descriptor.id, owner);
                return owner;
            } catch (error) {
                if (owner) owner.cleanup("error");
                this.failed(descriptor.id, descriptor.generation, error);
                return null;
            }
        }


        // A stored descriptor has already passed the command parser. Keep its
        // exact field snapshot so ordinary playback avoids rebuilding all of
        // the alias lists, corners and anchor arrays. In-place edits still
        // pass through the full parser, including malformed restored data.
        //
        // The spriteset asks twice a tick (before and after its own update);
        // a record that matched earlier in the same frame is not walked again.
        storedDescriptor(raw) {
            const cache = this._validatedDescriptors || (this._validatedDescriptors = new WeakMap());
            const record = raw && typeof raw === "object" ? cache.get(raw) : null;
            const frame = typeof Graphics !== "undefined" && Number.isFinite(Graphics.frameCount) ? Graphics.frameCount : null;
            if (record && frame !== null && record.checkedFrame === frame) return raw;
            if (record && descriptorMatches(record)) { record.checkedFrame = frame; return raw; }
            const descriptor = normalizeShowArgs(raw, null);
            if (!descriptor) return null;
            const snapshot = (value, time) => {
                const keys = Object.keys(value), values = keys.map(key => value[key]);
                return { value, keys, values, time, children: values.filter(v => v && typeof v === "object").map(v => snapshot(v, false)) };
            };
            cache.set(descriptor, snapshot(descriptor, true));
            return descriptor;
        }

        /*
         * Runs twice a frame: before the spriteset updates, so this frame's
         * surfaces exist and are placed when the 3D pass draws them, and
         * after (`settled`), for the ones the frame started or changed and
         * for the flat ones PIXI draws later. A 3D plane the pass has
         * already drawn is not placed a second time: nothing draws or reads
         * it again before the next frame's first pass places it afresh from
         * the same state. `secondPlacement.enabled = false` places it anyway.
         */
        updateSpriteset(spriteset, settled) {
            if (!spriteset) return;
            if (this._spriteset && this._spriteset !== spriteset) this.teardownRuntime("suspend");
            this._spriteset = spriteset;
            const store = this.store(currentMap(), false);
            if (!store) return;
            const surfaces = store.surfaces;
            for (const key in surfaces) {
                if (!Object.prototype.hasOwnProperty.call(surfaces, key)) continue;
                const raw = surfaces[key];
                const descriptor = this.storedDescriptor(raw);
                if (!descriptor || descriptor.mapId !== store.mapId || descriptor.id !== Number(key)) {
                    delete store.surfaces[key];
                    continue;
                }
                store.surfaces[key] = descriptor;
                // Ended in a save made before ended videos were removed: removed now.
                // The walk is over a copy of the keys, so a record may go during it.
                if (descriptor.ended) { this.stop(descriptor.id); continue; }
                let owner = this._owners.get(descriptor.id);
                if (!owner || owner.generation !== descriptor.generation) {
                    if (owner) owner.cleanup("replacement");
                    this._owners.delete(descriptor.id);
                    owner = this.createOwner(descriptor);
                }
                if (owner) {
                    owner.spriteset = spriteset;
                    if (owner.needsRecreate(descriptor)) {
                        owner.captureCurrentTime(descriptor);
                        owner.cleanup("recreate");
                        this._owners.delete(descriptor.id);
                        owner = this.createOwner(descriptor);
                    } else if (settled && secondPlacement.enabled && owner.backend === "three"
                        && owner.placedDescriptor === descriptor && owner.descriptor === descriptor) {
                        // Placed by this frame's first pass; only the clock moves on.
                        owner.captureCurrentTime(descriptor);
                    } else {
                        owner.descriptor = descriptor;
                        owner.update();
                        owner.placedDescriptor = owner.backend === "three" ? descriptor : null;
                    }
                    // The element says it is over though no "ended" event reached this
                    // surface (it was rebuilt at the very end, say): removed all the same.
                    if (owner && !owner.cleaned && !owner.isImage && !descriptor.loop
                        && owner.video && owner.video.ended === true) {
                        this.ended(descriptor.id, descriptor.generation);
                    }
                }
            }
            // A Map may lose the entry being visited: the walk goes on to the next.
            for (const [id, owner] of this._owners) {
                if (!store.surfaces[String(id)]) {
                    owner.cleanup("stop");
                    this._owners.delete(id);
                }
            }
            if (!settled) this.budgetVideos();
        }

        /**
         * A looping video that none of its surfaces shows is paused, and plays on from there once one comes into view:
         * a screen behind the camera or off the map's edge decoded and uploaded every frame for nobody. The Reactor
         * Room plays ten surfaces; with them still the laptop's frame (i5-1145G7, Iris Xe) went from 60 to 78 a second
         * and its frames held a refresh past their time from 13% to 0.6% (2026-11-08). A video an event waits on, one
         * that does not loop, and one waiting for a click to start are left alone. `videoBudget.enabled = false`
         * keeps every video playing; `HIDE_FRAMES` is how long a video is out of sight before it pauses.
         */
        /** Whether every surface stands on the 3D map itself: not on the screen, a 2D map that scrolls, an event or a model's anchor. */
        allStandStill() {
            for (const owner of this._owners.values()) {
                const descriptor = owner.descriptor;
                if (owner.cleaned || !descriptor) continue;
                if (owner.backend !== "three" || descriptor.target !== "map" || descriptor.anchor) return false;
            }
            return true;
        }

        budgetVideos() {
            if (!videoBudget.enabled || !this._owners.size) return;
            // A Quality level that holds looping videos still pauses them wherever they are (Reactor3D.Quality.stillVideos).
            const Q = typeof Reactor3D !== "undefined" ? Reactor3D.Quality : null, still = !!(Q && Q.stillVideos && Q.stillVideos());
            const frustum = typeof Reactor3D !== "undefined" && Reactor3D.viewFrustum ? Reactor3D.viewFrustum() : null;
            const seen = this._videoSeen || (this._videoSeen = new Map());
            seen.clear();
            for (const owner of this._owners.values()) {
                const video = owner.video;
                if (!video || owner.cleaned || owner.isImage) continue;
                let record = seen.get(video);
                if (!record) seen.set(video, (record = { shown: false, pausable: true, owner }));
                const descriptor = owner.descriptor;
                // A video that is heard (a radio, a television) keeps playing out of sight: pausing it would cut its sound.
                if (!descriptor || !descriptor.loop || !descriptor.muted || owner.awaitingGesture
                    || this._waiters.has(this.waitKey(owner.id, owner.generation))) record.pausable = false;
                if (owner.backend === "three") {
                    for (const mesh of [owner.threeMesh, owner.threeScanMesh]) {
                        if (mesh && mesh.visible && mesh.parent && (!frustum || frustum.intersectsObject(mesh))) record.shown = true;
                    }
                } else if (owner.backend === "pixi") {
                    const source = owner.videoSource;
                    if (owner.pixiContainer && owner.pixiContainer.visible !== false && (!source || source.autoUpdate !== false)) record.shown = true;
                } else record.shown = true;
            }
            for (const [video, record] of seen) {
                if ((record.shown && !still) || !record.pausable) {
                    video._rrUnseen = 0;
                    if (video._rrOffPaused) { video._rrOffPaused = false; record.owner.play(); }
                    continue;
                }
                video._rrUnseen = (video._rrUnseen || 0) + 1;
                if ((still || video._rrUnseen >= videoBudget.HIDE_FRAMES) && !video.paused && !video._rrOffPaused) {
                    video._rrOffPaused = true;
                    try { video.pause(); } catch (error) { video._rrOffPaused = false; }
                }
            }
        }

        teardownRuntime(reason) {
            const why = reason || "suspend";
            const terminal = why !== "suspend" && why !== "recreate";
            for (const owner of this._owners.values()) owner.cleanup(why);
            this._owners.clear();
            const store = this.store(currentMap(), false);
            if (terminal && store) {
                for (const descriptor of Object.values(store.surfaces)) {
                    this.releaseWaiters(descriptor.id, descriptor.generation, why);
                }
            }
            if (terminal && this._waiters.size) {
                for (const waiters of this._waiters.values()) {
                    for (const interpreter of waiters) {
                        interpreter._reactorVideoSurfaceWait = null;
                        if (interpreter._waitMode === WAIT_MODE) interpreter._waitMode = "";
                    }
                }
                this._waiters.clear();
            }
            this._spriteset = null;
        }

        removeForMapSetup(map) {
            this.teardownRuntime("transfer");
            const store = this.store(map, false);
            if (store) {
                for (const descriptor of Object.values(store.surfaces)) {
                    this.releaseWaiters(descriptor.id, descriptor.generation, "transfer");
                }
            }
            delete map[STORE_KEY];
        }
    }

    const manager = new MediaSurfaceManager();

    function registerCommands() {
        if (typeof PluginManager === "undefined" || !PluginManager.registerCommand
            || registerCommands.registered) return;
        registerCommands.registered = true;
        PluginManager.registerCommand(PLUGIN_NAME, "ShowVideoSurface", function(args) {
            manager.show(args, this);
        });
        PluginManager.registerCommand(PLUGIN_NAME, "TransformVideoSurface", function(args) {
            manager.transform(args, this);
        });
        PluginManager.registerCommand(PLUGIN_NAME, "StopVideoSurface", function(args) {
            manager.stop(args);
        });
    }

    function installHooks() {
        if (typeof DataManager !== "undefined" && DataManager.createGameObjects
            && !DataManager.createGameObjects.__reactorVideoSurfaces) {
            const baseCreateGameObjects = DataManager.createGameObjects;
            DataManager.createGameObjects = function() {
                manager.teardownRuntime("reset");
                return baseCreateGameObjects.apply(this, arguments);
            };
            DataManager.createGameObjects.__reactorVideoSurfaces = true;
        }

        if (typeof Game_Map !== "undefined" && Game_Map.prototype.setup
            && !Game_Map.prototype.setup.__reactorVideoSurfaces) {
            const baseSetup = Game_Map.prototype.setup;
            Game_Map.prototype.setup = function() {
                manager.removeForMapSetup(this);
                const result = baseSetup.apply(this, arguments);
                manager.seedMapSurfaces(currentDataMap());
                return result;
            };
            Game_Map.prototype.setup.__reactorVideoSurfaces = true;
        }

        if (typeof Spriteset_Map !== "undefined" && Spriteset_Map.prototype.update
            && !Spriteset_Map.prototype.update.__reactorVideoSurfaces) {
            const baseUpdate = Spriteset_Map.prototype.update;
            Spriteset_Map.prototype.update = function() {
                // A Quality level that asks it (Reactor3D.Quality.mediaEvery) places the surfaces every few updates and
                // leaves out the second look after the spriteset's own update: a screen on a still prop stands where it
                // stood, and its video keeps playing and uploading meanwhile.
                const Q = typeof Reactor3D !== "undefined" ? Reactor3D.Quality : null, every = Q && Q.mediaEvery ? Q.mediaEvery() : 1;
                if (manager._spriteset === this && manager._owners.size && manager.allStandStill()) {
                    const pace = Math.max(every, 4);
                    this._rrMediaSkip = ((this._rrMediaSkip || 0) + 1) % pace;
                    if (this._rrMediaSkip === 1) manager.updateSpriteset(this);
                    return baseUpdate.apply(this, arguments);
                }
                manager.updateSpriteset(this);
                const result = baseUpdate.apply(this, arguments);
                manager.updateSpriteset(this, true);
                return result;
            };
            Spriteset_Map.prototype.update.__reactorVideoSurfaces = true;
        }

        if (typeof Spriteset_Map !== "undefined" && Spriteset_Map.prototype.destroy
            && !Spriteset_Map.prototype.destroy.__reactorVideoSurfaces) {
            const baseDestroy = Spriteset_Map.prototype.destroy;
            Spriteset_Map.prototype.destroy = function() {
                if (manager._spriteset === this) manager.teardownRuntime("suspend");
                return baseDestroy.apply(this, arguments);
            };
            Spriteset_Map.prototype.destroy.__reactorVideoSurfaces = true;
        }

        if (typeof Game_Interpreter !== "undefined" && Game_Interpreter.prototype.updateWaitMode
            && !Game_Interpreter.prototype.updateWaitMode.__reactorVideoSurfaces) {
            const baseWait = Game_Interpreter.prototype.updateWaitMode;
            Game_Interpreter.prototype.updateWaitMode = function() {
                if (this._waitMode === WAIT_MODE) {
                    const waiting = manager.isWaiting(this);
                    if (!waiting) {
                        this._waitMode = "";
                        this._reactorVideoSurfaceWait = null;
                    }
                    return waiting;
                }
                return baseWait.apply(this, arguments);
            };
            Game_Interpreter.prototype.updateWaitMode.__reactorVideoSurfaces = true;
        }

        if (typeof document !== "undefined" && document.addEventListener
            && !installHooks.gestureRetryInstalled) {
            installHooks.gestureRetryInstalled = true;
            const retry = event => {
                if (event && event.isTrusted === true) manager.retryPendingPlayback();
            };
            document.addEventListener("pointerdown", retry);
            document.addEventListener("keydown", retry);
            document.addEventListener("touchend", retry);
        }
    }

    const api = {
        PLUGIN_NAME: PLUGIN_NAME,
        STORE_KEY: STORE_KEY,
        WAIT_MODE: WAIT_MODE,
        sanitizeMoviePath: sanitizeMoviePath,
        movieUrl: movieUrl,
        isImageFile: isImageFile,
        pictureUrl: pictureUrl,
        normalizeShowArgs: normalizeShowArgs,
        normalizeTransformArgs: normalizeTransformArgs,
        normalizeStopArgs: normalizeStopArgs,
        applyWorldCorners: applyWorldCorners,
        turnCache: turnCache,
        secondPlacement: secondPlacement,
        videoBudget: videoBudget,
        watchVideoImport: watchVideoImport,
        pullVideoFrames: pullVideoFrames,
        MediaSurfaceOwner: MediaSurfaceOwner,
        MediaSurfaceManager: MediaSurfaceManager,
        // Legacy API names refer to the same classes and manager.
        VideoSurfaceOwner: MediaSurfaceOwner,
        VideoSurfaceManager: MediaSurfaceManager,
        manager: manager,
        registerCommands: registerCommands,
        installHooks: installHooks
    };

    root.RPGReactorMediaSurfaces = api;
    root.RPGReactorVideoSurfaces = api; // Legacy scripts and plugins.
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    registerCommands();
    installHooks();
})(typeof globalThis !== "undefined" ? globalThis : this);
