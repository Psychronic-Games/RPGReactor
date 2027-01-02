//=============================================================================
// reactor_core.js v1.7.0
//=============================================================================
// Continued in these parts, which reactor_main.js loads next in this order:
//   reactor_core_display.js
//   reactor_core_io.js

//-----------------------------------------------------------------------------
/**
 * This section contains some methods that will be added to the standard
 * Javascript objects.
 *
 * @namespace JsExtensions
 */

/**
 * Makes a shallow copy of the array.
 *
 * @memberof JsExtensions
 * @returns {array} A shallow copy of the array.
 */
Array.prototype.clone = function() {
    return this.slice(0);
};

Object.defineProperty(Array.prototype, "clone", {
    enumerable: false
});

/**
 * Checks whether the array contains a given element.
 *
 * @memberof JsExtensions
 * @param {any} element - The element to search for.
 * @returns {boolean} True if the array contains a given element.
 * @deprecated includes() should be used instead.
 */
Array.prototype.contains = function(element) {
    return this.includes(element);
};

Object.defineProperty(Array.prototype, "contains", {
    enumerable: false
});

/**
 * Checks whether the two arrays are the same.
 *
 * @memberof JsExtensions
 * @param {array} array - The array to compare to.
 * @returns {boolean} True if the two arrays are the same.
 */
Array.prototype.equals = function(array) {
    if (!array || this.length !== array.length) {
        return false;
    }
    for (let i = 0; i < this.length; i++) {
        if (this[i] instanceof Array && array[i] instanceof Array) {
            if (!this[i].equals(array[i])) {
                return false;
            }
        } else if (this[i] !== array[i]) {
            return false;
        }
    }
    return true;
};

Object.defineProperty(Array.prototype, "equals", {
    enumerable: false
});

/**
 * Removes a given element from the array (in place).
 *
 * @memberof JsExtensions
 * @param {any} element - The element to remove.
 * @returns {array} The array after remove.
 */
Array.prototype.remove = function(element) {
    for (;;) {
        const index = this.indexOf(element);
        if (index >= 0) {
            this.splice(index, 1);
        } else {
            return this;
        }
    }
};

Object.defineProperty(Array.prototype, "remove", {
    enumerable: false
});

/**
 * Generates a random integer in the range (0, max-1).
 *
 * @memberof JsExtensions
 * @param {number} max - The upper boundary (excluded).
 * @returns {number} A random integer.
 */
Math.randomInt = function(max) {
    return Math.floor(max * Math.random());
};

/**
 * Returns a number whose value is limited to the given range.
 *
 * @memberof JsExtensions
 * @param {number} min - The lower boundary.
 * @param {number} max - The upper boundary.
 * @returns {number} A number in the range (min, max).
 */
Number.prototype.clamp = function(min, max) {
    return Math.min(Math.max(this, min), max);
};

/**
 * Returns a modulo value which is always positive.
 *
 * @memberof JsExtensions
 * @param {number} n - The divisor.
 * @returns {number} A modulo value.
 */
Number.prototype.mod = function(n) {
    return ((this % n) + n) % n;
};

/**
 * Makes a number string with leading zeros.
 *
 * @memberof JsExtensions
 * @param {number} length - The length of the output string.
 * @returns {string} A string with leading zeros.
 */
Number.prototype.padZero = function(length) {
    return String(this).padZero(length);
};

/**
 * Checks whether the string contains a given string.
 *
 * @memberof JsExtensions
 * @param {string} string - The string to search for.
 * @returns {boolean} True if the string contains a given string.
 * @deprecated includes() should be used instead.
 */
String.prototype.contains = function(string) {
    return this.includes(string);
};

/**
 * Replaces %1, %2 and so on in the string to the arguments.
 *
 * @memberof JsExtensions
 * @param {any} ...args The objects to format.
 * @returns {string} A formatted string.
 */
String.prototype.format = function() {
    return this.replace(/%([0-9]+)/g, (s, n) => arguments[Number(n) - 1]);
};

/**
 * Makes a number string with leading zeros.
 *
 * @memberof JsExtensions
 * @param {number} length - The length of the output string.
 * @returns {string} A string with leading zeros.
 */
String.prototype.padZero = function(length) {
    return this.padStart(length, "0");
};

/**
 * Number.toLocaleString builds a new Intl.NumberFormat for every call when it is
 * given options, and that costs far more than writing the number. A plugin that
 * groups digits in all text (VisuMZ_0_CoreEngine) does it for every number drawn.
 * The format is kept per language and options instead: the language defines
 * toLocaleString as exactly that format, so the text is the same. Anything but a
 * language name with plain options goes the usual way.
 *
 * @memberof JsExtensions
 */
Number.keepLocaleFormats = function() {
    const real = Number.prototype.toLocaleString;
    if (real._rrKeeps || typeof Intl !== "object" || !Intl.NumberFormat) return false;
    const kept = new Map();
    const keyOf = function(locale, options) {
        if (typeof locale !== "string") return "";
        if (options === undefined) return locale;
        if (!options || Object.getPrototypeOf(options) !== Object.prototype) return "";
        let key = locale;
        for (const name in options) {
            const value = options[name];
            const type = typeof value;
            if (type !== "string" && type !== "boolean" && !Number.isFinite(value)) return "";
            key += "\n" + name + "\t" + type + "\t" + value;
        }
        return key;
    };
    const quick = function(locale, options) {
        "use strict";
        const key = Number.KEEP_LOCALE_FORMATS && typeof this === "number" ? keyOf(locale, options) : "";
        if (!key) return real.apply(this, arguments);
        let format = kept.get(key);
        if (!format) {
            format = new Intl.NumberFormat(locale, options);
            if (kept.size >= 100) kept.clear();
            kept.set(key, format);
        }
        return format.format(this);
    };
    quick._rrKeeps = true;
    Object.defineProperty(Number.prototype, "toLocaleString", {
        value: quick, writable: true, configurable: true, enumerable: false
    });
    return true;
};

/** False builds the format anew for every number, as the browser does. */
Number.KEEP_LOCALE_FORMATS = true;

Number.keepLocaleFormats();

//-----------------------------------------------------------------------------
/**
 * The static class that defines utility methods.
 *
 * @namespace
 */
function Utils() {
    throw new Error("This is a static class");
}

/**
 * The engine name reported to plugins. The corescript implements the RPG
 * Maker MZ API surface, and multi-engine plugins branch on this exact
 * string (UltraMode7, Cyclone, DK tools, ...) to pick which internals to
 * patch — reporting anything else sends them down the MV path or a dead
 * fallback. Reactor's own identity lives in REACTOR_NAME/REACTOR_VERSION.
 *
 * @type string
 * @constant
 */
Utils.RPGMAKER_NAME = "MZ";

/**
 * The name of this engine.
 *
 * @type string
 * @constant
 */
Utils.REACTOR_NAME = "Reactor";

/**
 * The version of the RPG Reactor.
 *
 * @type string
 * @constant
 */
Utils.RPGMAKER_VERSION = "1.7.0";

/**
 * Checks whether the current RPG Reactor version is greater than or equal to
 * the given version.
 *
 * @param {string} version - The "x.x.x" format string to compare.
 * @returns {boolean} True if the current version is greater than or equal
 *                    to the given version.
 */
Utils.checkRMVersion = function(version) {
    const array1 = this.RPGMAKER_VERSION.split(".");
    const array2 = String(version).split(".");
    for (let i = 0; i < array1.length; i++) {
        const v1 = parseInt(array1[i]);
        const v2 = parseInt(array2[i]);
        if (v1 > v2) {
            return true;
        } else if (v1 < v2) {
            return false;
        }
    }
    return true;
};

/**
 * Checks whether the option is in the query string.
 *
 * @param {string} name - The option name.
 * @returns {boolean} True if the option is in the query string.
 */
Utils.isOptionValid = function(name) {
    const search = location.search;
    if (this._optSearchStr !== search) {
        this._optSearchStr = search;
        this._optSearchSet = new Set(search.slice(1).split("&"));
    }
    if (this._optSearchSet.has(name)) {
        return true;
    }
    if (this.isNwjs()) {
        // Cache nw.App.argv once per process: accessing nw.App.argv runs a synchronous
        // Chromium extension IPC (sendRequestSync) that can stall the main thread by 50+ ms
        // when polled during gameplay ticks (e.g. DataManager._checkStalledDataFiles).
        if (this._nwArgvSet === undefined) {
            const set = new Set();
            try {
                const argv = nw.App.argv;
                if (argv && argv.length > 0) {
                    for (let i = 0; i < argv.length; i++) {
                        const parts = String(argv[i]).split("&");
                        for (let j = 0; j < parts.length; j++) set.add(parts[j]);
                    }
                }
            } catch (e) { /* nw.App unavailable */ }
            this._nwArgvSet = set;
        }
        return this._nwArgvSet.has(name);
    }
    return false;
};

/**
 * Checks whether the platform is NW.js.
 *
 * @returns {boolean} True if the platform is NW.js.
 */
Utils.isNwjs = function() {
    return typeof require === "function" && typeof process === "object";
};

/**
 * Checks whether the platform is a mobile device.
 *
 * @returns {boolean} True if the platform is a mobile device.
 */
Utils.isMobileDevice = function() {
    const r = /Android|webOS|iPhone|iPad|iPod|BlackBerry|Opera Mini/i;
    return !!navigator.userAgent.match(r);
};

/**
 * Checks whether the browser is Mobile Safari.
 *
 * @returns {boolean} True if the browser is Mobile Safari.
 */
Utils.isMobileSafari = function() {
    const agent = navigator.userAgent;
    return !!(
        agent.match(/iPhone|iPad|iPod/) &&
        agent.match(/AppleWebKit/) &&
        !agent.match("CriOS")
    );
};

/**
 * Checks whether the browser is Android Chrome.
 *
 * @returns {boolean} True if the browser is Android Chrome.
 */
Utils.isAndroidChrome = function() {
    const agent = navigator.userAgent;
    return !!(agent.match(/Android/) && agent.match(/Chrome/));
};

/**
 * Checks whether the browser is accessing local files.
 *
 * @returns {boolean} True if the browser is accessing local files.
 */
Utils.isLocal = function() {
    return window.location.href.startsWith("file:");
};

/**
 * Checks whether the browser supports WebGL.
 *
 * @returns {boolean} True if the browser supports WebGL.
 */
Utils.canUseWebGL = function() {
    // Answered once and remembered. Finding out costs a real WebGL context,
    // and a browser's budget for those is around sixteen — but MV compat
    // exposes this as `Graphics.hasWebGL()`, which MV plugins call freely and
    // some call every frame. Taking a context per call and never giving one
    // back made the browser evict live ones, which takes the game's own
    // renderer down with it.
    if (Utils._canUseWebGL !== undefined) return Utils._canUseWebGL;
    try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl");
        if (gl) {
            const lose = gl.getExtension("WEBGL_lose_context");
            if (lose) lose.loseContext();
        }
        Utils._canUseWebGL = !!gl;
    } catch (e) {
        Utils._canUseWebGL = false;
    }
    return Utils._canUseWebGL;
};

/**
 * Checks whether the browser supports Web Audio API.
 *
 * @returns {boolean} True if the browser supports Web Audio API.
 */
Utils.canUseWebAudioAPI = function() {
    return !!(window.AudioContext || window.webkitAudioContext);
};

/**
 * Checks whether the browser supports CSS Font Loading.
 *
 * @returns {boolean} True if the browser supports CSS Font Loading.
 */
Utils.canUseCssFontLoading = function() {
    return !!(document.fonts && document.fonts.ready);
};

/**
 * Checks whether the browser supports IndexedDB.
 *
 * @returns {boolean} True if the browser supports IndexedDB.
 */
Utils.canUseIndexedDB = function() {
    return !!(
        window.indexedDB ||
        window.mozIndexedDB ||
        window.webkitIndexedDB
    );
};

/**
 * Checks whether the browser can play ogg files.
 *
 * @returns {boolean} True if the browser can play ogg files.
 */
Utils.canPlayOgg = function() {
    if (!Utils._audioElement) {
        Utils._audioElement = document.createElement("audio");
    }
    return !!(
        Utils._audioElement &&
        Utils._audioElement.canPlayType('audio/ogg; codecs="vorbis"')
    );
};

/**
 * Checks whether the browser can play webm files.
 *
 * @returns {boolean} True if the browser can play webm files.
 */
Utils.canPlayWebm = function() {
    if (!Utils._videoElement) {
        Utils._videoElement = document.createElement("video");
    }
    return !!(
        Utils._videoElement &&
        Utils._videoElement.canPlayType('video/webm; codecs="vp8, vorbis"')
    );
};

/**
 * Encodes a URI component without escaping slash characters.
 *
 * @param {string} str - The input string.
 * @returns {string} Encoded string.
 */
Utils.encodeURI = function(str) {
    return encodeURIComponent(str).replace(/%2F/g, "/");
};

/**
 * Gets the filename that does not include subfolders.
 *
 * @param {string} filename - The filename with subfolders.
 * @returns {string} The filename without subfolders.
 */
Utils.extractFileName = function(filename) {
    return filename.split("/").pop();
};

/**
 * Escapes special characters for HTML.
 *
 * @param {string} str - The input string.
 * @returns {string} Escaped string.
 */
Utils.escapeHtml = function(str) {
    const entityMap = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
        "/": "&#x2F;"
    };
    return String(str).replace(/[&<>"'/]/g, s => entityMap[s]);
};

/**
 * Checks whether the string contains any Arabic characters.
 *
 * @returns {boolean} True if the string contains any Arabic characters.
 */
Utils.containsArabic = function(str) {
    const regExp = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
    return regExp.test(str);
};

/**
 * Sets information related to encryption.
 *
 * @param {boolean} hasImages - Whether the image files are encrypted.
 * @param {boolean} hasAudio - Whether the audio files are encrypted.
 * @param {string} key - The encryption key.
 */
Utils.setEncryptionInfo = function(hasImages, hasAudio, key) {
    // [Note] This function is implemented for module independence.
    this._hasEncryptedImages = hasImages;
    this._hasEncryptedAudio = hasAudio;
    this._encryptionKey = key;
};

/**
 * Checks whether the image files in the game are encrypted.
 *
 * @returns {boolean} True if the image files are encrypted.
 */
Utils.hasEncryptedImages = function() {
    return this._hasEncryptedImages;
};

/**
 * Checks whether the audio files in the game are encrypted.
 *
 * @returns {boolean} True if the audio files are encrypted.
 */
Utils.hasEncryptedAudio = function() {
    return this._hasEncryptedAudio;
};

/**
 * Resolves a relative asset URL against the real filename casing on disk.
 *
 * Games authored on Windows can request "bell3.ogg" for a file saved as
 * "Bell3.ogg"; Windows serves it, a case-sensitive filesystem 404s with no
 * console hint beyond the failed request. NW.js has the filesystem at hand,
 * so each path segment is matched case-insensitively instead.
 *
 * @param {string} url - The relative URL that failed to load.
 * @returns {?string} The corrected URL, or null if no distinct match exists.
 */
/**
 * Whether a file is on disk, a yes kept for the session: a sound effect asked the disk two to four times each time
 * it played (its case, its extension, whether it is there), 1-2 ms each in a Dropbox folder on the owner's laptop,
 * on the main thread mid-play (a door opening, 2026-11-05). A no is asked again each time, so a file added while
 * the game runs is found.
 */
Utils._onDisk = new Set();
Utils.existsOnDisk = function(file) {
    if (this._onDisk.has(file)) return true;
    const there = require("fs").existsSync(file);
    if (there) { if (this._onDisk.size > 8192) this._onDisk.clear(); this._onDisk.add(file); }
    return there;
};

Utils.correctFileCase = function(url) {
    if (!this.isNwjs()) return this.correctFileCaseFromIndex(url);
    try {
        const fs = require("fs");
        const path = require("path");
        const base = path.dirname(process.mainModule.filename);
        const clean = decodeURIComponent(String(url).split("?")[0]);
        if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(clean)) return null;
        const segments = clean.split("/").filter(s => s && s !== ".");
        if (segments.some(s => s === "..")) return null;
        // One stat keeps the common exactly-cased case off the directory
        // walk below, so this is cheap enough to run before every request.
        if (this.existsOnDisk(path.join(base, ...segments))) return null;
        let dir = base;
        const corrected = [];
        for (const segment of segments) {
            let entries;
            try {
                entries = fs.readdirSync(dir);
            } catch (e) {
                return null;
            }
            const match = entries.includes(segment)
                ? segment
                : entries.find(e => e.toLowerCase() === segment.toLowerCase());
            if (!match) return null;
            corrected.push(match);
            dir = path.join(dir, match);
        }
        const result = corrected.join("/");
        return result !== clean ? result : null;
    } catch (e) {
        return null;
    }
};

/**
 * A browser cannot read the directory it was served from, so a web build
 * writes every file path into js/reactor_files.json and the runtime corrects
 * casing from that list instead. The index is fetched once, on the first
 * request that could need it; until it arrives the load-error retry finds it.
 */
Utils._webFileIndex = null;

/**
 * @param {string[]} files - Relative, forward-slashed paths of every file in the build.
 */
Utils.setWebFileIndex = function(files) {
    const index = new Map();
    for (const file of files || []) {
        if (typeof file === "string") index.set(file.toLowerCase(), file);
    }
    this._webFileIndex = index;
};

Utils.loadWebFileIndex = function() {
    if (this._webFileIndexRequested || this.isNwjs() || typeof fetch !== "function") return;
    // The web editor serves its project through its own host, not this index.
    if (typeof window !== "undefined" && window.RPGReactorHost) return;
    this._webFileIndexRequested = true;
    fetch("js/reactor_files.json")
        .then(response => (response.ok ? response.json() : null))
        .then(data => {
            if (data && Array.isArray(data.files)) this.setWebFileIndex(data.files);
        })
        .catch(() => {});
};

/**
 * @param {string} url - The relative URL that failed to load.
 * @returns {?string} The URL as the build's file index spells it, or null.
 */
Utils.correctFileCaseFromIndex = function(url) {
    this.loadWebFileIndex();
    const index = this._webFileIndex;
    if (!index) return null;
    const clean = decodeURIComponent(String(url).split("?")[0]);
    if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(clean)) return null;
    const segments = clean.split("/").filter(s => s && s !== ".");
    if (segments.some(s => s === "..")) return null;
    const normalized = segments.join("/");
    const match = index.get(normalized.toLowerCase());
    return match && match !== normalized ? match : null;
};

/**
 * Corrects a request URL's filename casing before the request is issued.
 *
 * A failed request cannot be kept out of the console, and recovery inside
 * _onError is not guaranteed to run: plugins may replace the error handler
 * without calling the original (CGMZ_Fallback swaps in its fallback file
 * there), which would turn a mere case mismatch into permanently wrong
 * assets. Resolving the real casing up front avoids both.
 *
 * @param {string} url - The relative URL about to be requested (no suffix).
 * @param {string} suffix - The encrypted-asset suffix, "_" or "".
 * @returns {string} The URL with on-disk casing, without the suffix.
 */
/**
 * Whether a relative asset file is on disk, in any letter case. Known only with
 * the filesystem at hand (NW.js): null elsewhere, where a request finds out.
 *
 * @param {string} url - The relative URL.
 * @returns {?boolean}
 */
Utils.localAssetExists = function(url) {
    if (!this.isNwjs()) return null;
    try {
        const fs = require("fs");
        const path = require("path");
        const clean = decodeURIComponent(String(url).split("?")[0]);
        if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(clean)) return null;
        const segments = clean.split("/").filter(s => s && s !== ".");
        if (segments.some(s => s === "..")) return null;
        const base = path.dirname(process.mainModule.filename);
        return fs.existsSync(path.join(base, ...segments)) || !!this.correctFileCase(url);
    } catch (e) {
        return null;
    }
};

/**
 * The playtest record: every asset file a test play loads (pictures, sounds,
 * movies, effects and their textures, models, fonts), kept in the project's
 * asset-usage.rpgreactor.json. A deployment that leaves out unused files
 * always ships these, so a file only a plugin's own code reaches is kept once
 * the game has been played that far. Every way a page fetches a file is
 * watched (fetch, XMLHttpRequest, an image's or a sound's or a movie's src, a
 * FontFace), whoever asks: the runtime, Three.js, Effekseer or a plugin. The
 * browser's resource timing would be simpler, but NW.js keeps none for a game
 * served from its app folder. Desktop test play only; the file never ships.
 */
Utils.ASSET_USAGE_FILE = "asset-usage.rpgreactor.json";
Utils.ASSET_USAGE_ROOTS = /^(img|audio|movies|effects|3d|fonts)\//;

Utils.startAssetUseRecord = function(force) {
    if (this._assetUse || typeof window === "undefined" || typeof location === "undefined") return;
    try {
        if (!this.isNwjs() || !(force || this.isOptionValid("test"))) return;
    } catch (e) {
        return;
    }
    this._assetUse = { seen: new Set(), fresh: new Set() };
    const note = url => this.noteAssetUse(url);
    try {
        const fetchFile = window.fetch;
        if (fetchFile) {
            window.fetch = function(input) {
                note(typeof input === "string" ? input : input && input.url);
                return fetchFile.apply(this, arguments);
            };
        }
        const open = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function(method, url) {
            note(url);
            return open.apply(this, arguments);
        };
        for (const proto of [HTMLImageElement.prototype, HTMLMediaElement.prototype]) {
            const src = Object.getOwnPropertyDescriptor(proto, "src");
            if (!src || !src.set) continue;
            Object.defineProperty(proto, "src", {
                configurable: true, enumerable: src.enumerable, get: src.get,
                set(value) { note(value); src.set.call(this, value); }
            });
        }
        const Font = window.FontFace;
        if (Font) {
            window.FontFace = class extends Font {
                constructor(family, source, descriptors) {
                    if (typeof source === "string") for (const m of source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) note(m[1]);
                    super(family, source, descriptors);
                }
            };
        }
    } catch (e) {
        // A page that refuses a wrapper records what the others see.
    }
    setInterval(() => this.saveAssetUse(), 5000);
    window.addEventListener("beforeunload", () => this.saveAssetUse());
};

Utils.noteAssetUse = function(url) {
    const record = this._assetUse;
    if (!record || !url) return;
    let rel = String(url);
    try {
        const base = new URL(".", window.location.href).href;
        const full = new URL(rel, window.location.href).href;
        if (!full.startsWith(base)) return;
        rel = decodeURIComponent(full.slice(base.length).split(/[?#]/)[0]);
    } catch (e) {
        return;
    }
    if (!this.ASSET_USAGE_ROOTS.test(rel) || record.seen.has(rel)) return;
    record.seen.add(rel);
    record.fresh.add(rel);
};

Utils.saveAssetUse = function() {
    const record = this._assetUse;
    if (!record || !record.fresh.size) return;
    try {
        const fs = require("fs");
        const path = require("path");
        const file = path.join(path.dirname(process.mainModule.filename), this.ASSET_USAGE_FILE);
        let files = [];
        try { files = JSON.parse(fs.readFileSync(file, "utf8")).files || []; } catch (e) { /* the first record */ }
        const merged = new Set(files);
        const before = merged.size;
        for (const rel of record.fresh) merged.add(rel);
        record.fresh.clear();
        if (merged.size === before) return;
        const sorted = [...merged].sort();
        fs.writeFileSync(file, JSON.stringify({ about: "Asset files test play loaded; deployment keeps them. RPG Reactor writes this file.", files: sorted }, null, 1) + "\n");
    } catch (e) {
        // A read-only project folder records nothing.
    }
};

Utils.startAssetUseRecord();

Utils.resolveFileCase = function(url, suffix) {
    const corrected = this.correctFileCase(url + suffix);
    if (!corrected) return url;
    return suffix && corrected.endsWith(suffix)
        ? corrected.slice(0, -suffix.length)
        : corrected;
};

/**
 * Playable audio file extensions, in resolution priority order.
 *
 * @type string[]
 */
Utils.AUDIO_EXTENSIONS = [".ogg", ".mp3", ".wav", ".flac", ".m4a", ".opus"];

/**
 * Resolves an audio URL's extension against what actually exists on disk.
 *
 * Audio references are stored extensionless and requested as ".ogg", but a
 * project may ship the track as .mp3, .wav or .m4a instead. With the
 * filesystem at hand the real extension is found before the request; on the
 * web the load-error fallback chain covers the same ground.
 *
 * @param {string} url - The relative URL about to be requested (no suffix).
 * @param {string} suffix - The encrypted-asset suffix, "_" or "".
 * @returns {string} The URL with the on-disk extension, without the suffix.
 */
Utils.resolveAudioExtension = function(url, suffix) {
    if (!this.isNwjs()) return url;
    const match = /\.[a-z0-9]+$/i.exec(String(url));
    const ext = match ? match[0].toLowerCase() : "";
    if (!this.AUDIO_EXTENSIONS.includes(ext)) return url;
    try {
        const fs = require("fs");
        const path = require("path");
        const base = path.dirname(process.mainModule.filename);
        const stem = url.slice(0, -ext.length);
        const candidates = [ext].concat(
            this.AUDIO_EXTENSIONS.filter(e => e !== ext));
        for (const candidate of candidates) {
            const candidateUrl = stem + candidate;
            const clean = decodeURIComponent(candidateUrl.split("?")[0]) + suffix;
            if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(clean)) return url;
            const segments = clean.split("/").filter(s => s && s !== ".");
            if (segments.some(s => s === "..")) return url;
            if (this.existsOnDisk(path.join(base, ...segments))
                || this.correctFileCase(candidateUrl + suffix)) {
                return candidateUrl;
            }
        }
    } catch (e) {
        // Resolution is best-effort; the request itself reports failures.
    }
    return url;
};

/**
 * Decrypts encrypted data.
 *
 * @param {ArrayBuffer} source - The data to be decrypted.
 * @returns {ArrayBuffer} The decrypted data.
 */
Utils.decryptArrayBuffer = function(source) {
    const header = new Uint8Array(source, 0, 16);
    const headerHex = Array.from(header, x => x.toString(16)).join(",");
    if (headerHex !== "52,50,47,4d,56,0,0,0,0,3,1,0,0,0,0,0") {
        throw new Error("Decryption error");
    }
    const body = source.slice(16);
    const view = new DataView(body);
    const key = this._encryptionKey.match(/.{2}/g);
    for (let i = 0; i < 16; i++) {
        view.setUint8(i, view.getUint8(i) ^ parseInt(key[i], 16));
    }
    return body;
};

//-----------------------------------------------------------------------------
/**
 * The static class that carries out graphics processing.
 *
 * @namespace
 */
function Graphics() {
    throw new Error("This is a static class");
}

/**
 * Initializes the graphics system.
 *
 * @returns {boolean} True if the graphics system is available.
 */
Graphics.initialize = async function() {
    this._width = 0;
    this._height = 0;
    this._defaultScale = 1;
    this._realScale = 1;
    this._errorPrinter = null;
    this._tickHandler = null;
    this._canvas = null;
    this._fpsCounter = null;
    this._loadingSpinner = null;
    this._stretchEnabled = this._defaultStretchMode();
    this._app = null;
    this._startRequested = false;
    this._effekseer = null;
    this._wasLoading = false;

    /**
     * The total frame count of the game screen.
     *
     * @type number
     * @name Graphics.frameCount
     */
    this.frameCount = 0;

    /**
     * The width of the window display area.
     *
     * @type number
     * @name Graphics.boxWidth
     */
    this.boxWidth = this._width;

    /**
     * The height of the window display area.
     *
     * @type number
     * @name Graphics.boxHeight
     */
    this.boxHeight = this._height;

    this._updateRealScale();
    this._createAllElements();
    this._disableContextMenu();
    this._setupEventHandlers();
    await this._createPixiApp();
    this._createEffekseerContext();

    return !!this._app;
};

/**
 * The PIXI.Application object.
 *
 * @readonly
 * @type PIXI.Application
 * @name Graphics.app
 */
Object.defineProperty(Graphics, "app", {
    get: function() {
        return this._app;
    },
    configurable: true
});

/**
 * The context object of Effekseer.
 *
 * @readonly
 * @type EffekseerContext
 * @name Graphics.effekseer
 */
Object.defineProperty(Graphics, "effekseer", {
    get: function() {
        return this._effekseer;
    },
    configurable: true
});

/**
 * Register a handler for tick events.
 *
 * @param {function} handler - The listener function to be added for updates.
 */
Graphics.setTickHandler = function(handler) {
    this._tickHandler = handler;
};

/**
 * Starts the game loop.
 */
Graphics.startGameLoop = function() {
    // The PIXI application is created asynchronously. Plugins that alias
    // SceneManager.run/initialize with non-async wrappers drop that promise,
    // so this can be reached before the app exists. Always record the
    // requested loop state; _createPixiApp honors it once the app is ready.
    this._startRequested = true;
    if (this._app) {
        this._app.start();
    }
};

/**
 * Stops the game loop.
 */
Graphics.stopGameLoop = function() {
    this._startRequested = false;
    if (this._app) {
        this._app.stop();
    }
};

/**
 * Sets the stage to be rendered.
 *
 * @param {Stage} stage - The stage object to be rendered.
 */
Graphics.setStage = function(stage) {
    if (this._app) {
        this._app.stage = stage;
    }
    this._redrawWanted = true;
};

/**
 * Shows the loading spinner.
 */
Graphics.startLoading = function() {
    if (!document.getElementById("loadingSpinner")) {
        document.body.appendChild(this._loadingSpinner);
    }
};

/**
 * Erases the loading spinner.
 *
 * @returns {boolean} True if the loading spinner was active.
 */
Graphics.endLoading = function() {
    if (document.getElementById("loadingSpinner")) {
        document.body.removeChild(this._loadingSpinner);
        return true;
    } else {
        return false;
    }
};

/**
 * Displays the error text to the screen.
 *
 * @param {string} name - The name of the error.
 * @param {string} message - The message of the error.
 * @param {Error} [error] - The error object.
 */
Graphics.printError = function(name, message, error = null) {
    if (!this._errorPrinter) {
        this._createErrorPrinter();
    }
    this._errorPrinter.innerHTML = this._makeErrorHtml(name, message, error);
    this._wasLoading = this.endLoading();
    this._applyCanvasFilter();
};

/**
 * Displays a button to try to reload resources.
 *
 * @param {function} retry - The callback function to be called when the button
 *                           is pressed.
 */
Graphics.showRetryButton = function(retry) {
    const button = document.createElement("button");
    button.id = "retryButton";
    button.textContent = typeof ReactorText !== "undefined" && ReactorText.t ? ReactorText.t("Retry") : "Retry";
    // [Note] stopPropagation() is required for iOS Safari.
    button.ontouchstart = e => e.stopPropagation();
    button.onclick = () => {
        Graphics.eraseError();
        retry();
    };
    this._errorPrinter.appendChild(button);
    button.focus();
};

/**
 * Erases the loading error text.
 */
Graphics.eraseError = function() {
    if (this._errorPrinter) {
        this._errorPrinter.innerHTML = this._makeErrorHtml();
        if (this._wasLoading) {
            this.startLoading();
        }
    }
    this._clearCanvasFilter();
};

/**
 * Converts an x coordinate on the page to the corresponding
 * x coordinate on the canvas area.
 *
 * @param {number} x - The x coordinate on the page to be converted.
 * @returns {number} The x coordinate on the canvas area.
 */
Graphics.pageToCanvasX = function(x) {
    if (this._canvas) {
        const left = this._canvas.offsetLeft;
        return Math.round((x - left) / this._realScale);
    } else {
        return 0;
    }
};

/**
 * Converts a y coordinate on the page to the corresponding
 * y coordinate on the canvas area.
 *
 * @param {number} y - The y coordinate on the page to be converted.
 * @returns {number} The y coordinate on the canvas area.
 */
Graphics.pageToCanvasY = function(y) {
    if (this._canvas) {
        const top = this._canvas.offsetTop;
        return Math.round((y - top) / this._realScale);
    } else {
        return 0;
    }
};

/**
 * Checks whether the specified point is inside the game canvas area.
 *
 * @param {number} x - The x coordinate on the canvas area.
 * @param {number} y - The y coordinate on the canvas area.
 * @returns {boolean} True if the specified point is inside the game canvas area.
 */
Graphics.isInsideCanvas = function(x, y) {
    return x >= 0 && x < this._width && y >= 0 && y < this._height;
};

/**
 * Shows the game screen.
 */
Graphics.showScreen = function() {
    this._canvas.style.opacity = 1;
};

/**
 * Hides the game screen.
 */
Graphics.hideScreen = function() {
    this._canvas.style.opacity = 0;
};

/**
 * Changes the size of the game screen.
 *
 * @param {number} width - The width of the game screen.
 * @param {number} height - The height of the game screen.
 */
Graphics.resize = function(width, height) {
    this._width = width;
    this._height = height;
    this._app.renderer.resize(width, height);
    this._redrawWanted = true;
    this._updateAllElements();
};

/**
 * The width of the game screen.
 *
 * @type number
 * @name Graphics.width
 */
Object.defineProperty(Graphics, "width", {
    get: function() {
        return this._width;
    },
    set: function(value) {
        if (this._width !== value) {
            this._width = value;
            this._updateAllElements();
        }
    },
    configurable: true
});

/**
 * The height of the game screen.
 *
 * @type number
 * @name Graphics.height
 */
Object.defineProperty(Graphics, "height", {
    get: function() {
        return this._height;
    },
    set: function(value) {
        if (this._height !== value) {
            this._height = value;
            this._updateAllElements();
        }
    },
    configurable: true
});

/**
 * The default zoom scale of the game screen.
 *
 * @type number
 * @name Graphics.defaultScale
 */
Object.defineProperty(Graphics, "defaultScale", {
    get: function() {
        return this._defaultScale;
    },
    set: function(value) {
        if (this._defaultScale !== value) {
            this._defaultScale = value;
            this._updateAllElements();
        }
    },
    configurable: true
});

Graphics._createAllElements = function() {
    this._createErrorPrinter();
    this._createCanvas();
    this._createLoadingSpinner();
    this._createFPSCounter();
};

Graphics._updateAllElements = function() {
    this._updateRealScale();
    this._updateErrorPrinter();
    this._updateCanvas();
    this._updateVideo();
    this._updateReactor3DCanvas();
};

/**
 * Keep the 3D canvas the same size and place as the game canvas.
 *
 * It is a sibling of the game canvas rather than one of Graphics' own
 * elements, so it was missed whenever the window changed: going fullscreen
 * scaled the game canvas up and left the 3D one at its old size, drawing the
 * world as a small rectangle in the middle of a black screen.
 */
Graphics._updateReactor3DCanvas = function() {
    if (typeof Reactor3D === "undefined") return;
    const viewport = Reactor3D.viewport && Reactor3D.viewport();
    if (viewport && viewport.resize) viewport.resize();
};

/**
 * Work that belongs to the frame drawn, not to each update: a tick catching up
 * runs several updates and one draw. Each hook runs once, just before it.
 */
Graphics._reactorBeforeRender = Graphics._reactorBeforeRender || new Set();

/**
 * Scenes drawn on every refresh, update or not, as a 3D map is: each entry is asked, and one that answers true has
 * the composite drawn on a refresh that ran no update (`_frameChanged`), its before-render hooks first. The battle
 * screen is one (reactor_battle_presentation.js): the game's updates stay at 60 a second, and the frame counter
 * shows what a frame of the battle really costs instead of standing at 60.
 */
Graphics._reactorEveryRefresh = Graphics._reactorEveryRefresh || new Set();

/**
 * A refresh that ran no update draws the composite only when something
 * changed since the last one. On a screen faster than the game's sixty
 * updates (three refreshes an update at 180 Hz) the refreshes between
 * updates drew the same picture again: the 3D world is drawn on updates,
 * and the game moves nothing between them. What can still change between
 * updates draws: a texture source taking new pixels (a video frame, a canvas
 * uploaded), the stage queueing render work (a plugin animating a sprite
 * from its own frame callback), a draw into a texture, a resize (it clears
 * the canvas), a new stage, and `requestRedraw()`. The Effekseer overlay is
 * drawn with the composite it lies over. A tick handler that does not say
 * how many updates it ran (a plugin's own loop) draws every refresh.
 * `skipUnchangedFrames = false` draws every refresh, as before.
 */
Graphics.skipUnchangedFrames = true;
Graphics._textureUpdates = 0;

/** Draw the composite on the next refresh, update or not. */
Graphics.requestRedraw = function() {
    this._redrawWanted = true;
};

/** Count texture sources taking new pixels (`update()`): none of them touches the sprite showing it. */
Graphics._watchTextureSources = function() {
    const proto = typeof PIXI !== "undefined" && PIXI.TextureSource && PIXI.TextureSource.prototype;
    if (!proto || typeof proto.update !== "function" || proto.update.__rrCounted) return;
    const update = proto.update;
    const counted = function() {
        Graphics._textureUpdates++;
        return update.apply(this, arguments);
    };
    counted.__rrCounted = true;
    proto.update = counted;
};

/**
 * The render work the stage has queued, as two numbers that only grow
 * between composites: its render groups, and every group's pending
 * transform, view and structure updates (PIXI 8 queues each change there,
 * and a composite consumes the queues). Null where the stage has no render
 * group to read.
 */
Graphics._stageWork = function(stage, into) {
    const root = stage && stage.renderGroup;
    if (!root) return null;
    into.groups = 0; into.pending = 0;
    // Containers shown or hidden since the last draw have not marked their draw lists yet (pixi_compat.js).
    if (typeof PIXI !== "undefined" && PIXI.rrSettleVisibility) PIXI.rrSettleVisibility();
    this._groupWork(root, into);
    return into;
};

/** One render group's share of `_stageWork` and its child groups' (a method: this runs twice a refresh). */
Graphics._groupWork = function(group, into) {
    into.groups++;
    if (group.structureDidChange) into.pending++;
    if (group.isCachedAsTexture && group.textureNeedsUpdate) into.pending++;
    if (group.childrenRenderablesToUpdate) into.pending += group.childrenRenderablesToUpdate.index || 0;
    const byDepth = group.childrenToUpdate;
    if (byDepth) for (const depth in byDepth) into.pending += (byDepth[depth] && byDepth[depth].index) || 0;
    const children = group.renderGroupChildren;
    if (children) for (let i = 0; i < children.length; i++) this._groupWork(children[i], into);
};

/** Whether this refresh draws: `updates` is what the tick handler returned. */
Graphics._frameChanged = function(updates) {
    const last = this._lastComposite;
    if (!this.skipUnchangedFrames || updates !== 0 || this._redrawWanted || !last) return true;
    for (const wanted of this._reactorEveryRefresh) if (wanted()) return true;
    if (this._textureUpdates !== last.textures) return true;
    if (PIXI.__reactorPendingTextureUploads && PIXI.__reactorPendingTextureUploads() > 0) return true;
    const now = this._stageWork(this._app.stage, this._workNow || (this._workNow = { groups: 0, pending: 0 }));
    return !now || last.stage !== this._app.stage || now.groups !== last.groups || now.pending !== last.pending;
};

/**
 * Whether the stage, drawn now, would give the picture it gave last: nothing queued since (`_frameChanged`), and
 * nothing in it that only settles what it shows while it is drawn: a tiling sprite whose origin moved, a window's
 * pulsing cursor, a filter that moves by itself, a plugin's own drawing.
 */
Graphics._stageStill = function() {
    if (this._frameChanged(0)) return false;
    const root = this._app.stage.renderGroup;
    return !!root && !this._drawsAnew(root);
};

Graphics._drawsAnew = function(group) {
    const drawn = group._onRenderContainers;
    if (drawn) for (let i = 0; i < drawn.length; i++) {
        const item = drawn[i];
        if (item.globalDisplayStatus < 7) continue;
        if (typeof TilingSprite !== "undefined" && item instanceof TilingSprite) {
            if (item.tilePosition.x !== Math.round(-item.origin.x) || item.tilePosition.y !== Math.round(-item.origin.y)) return true;
        } else if (typeof Window !== "undefined" && item._windowskin !== undefined && item instanceof Window) {
            if (item.active && item._cursorRect && item._cursorRect.width > 0 && item.openness > 0) return true;
        } else if (!(typeof Tilemap !== "undefined" && item instanceof Tilemap) && !item._rrBigWatch) return true;
    }
    const steps = group.instructionSet && group.instructionSet.instructions, count = steps ? group.instructionSet.instructionSize : 0;
    for (let i = 0; i < count; i++) {
        const filters = steps[i].renderPipeId === "filter" && steps[i].filterEffect && steps[i].filterEffect.filters;
        if (filters) for (const filter of filters) if (!(filter instanceof ColorFilter) && filter.enabled !== false) return true;
    }
    const children = group.renderGroupChildren;
    if (children) for (let i = 0; i < children.length; i++) if (this._drawsAnew(children[i])) return true;
    return false;
};

/** What the composite just drawn left behind, for the next refresh to compare with. */
Graphics._noteComposite = function() {
    const last = this._lastComposite || (this._lastComposite = { textures: 0, stage: null, groups: 0, pending: 0 });
    this._redrawWanted = false;
    last.textures = this._textureUpdates;
    last.stage = this._app.stage;
    const work = this._stageWork(this._app.stage, last);
    if (!work) this._lastComposite = null;
};

/**
 * Draw motion at the display's refresh rate between fixed 60 Hz game updates.
 * Only presentation is interpolated; events, movement speed and plugin logic
 * retain their timing. No available refresh is deliberately skipped.
 */
Graphics.FramePacing = {
    enabled: true,
    /** decide(): not paced (the usual rules), a paced frame that draws, one that does not. */
    OFF: 0, DRAW: 1, SKIP: 2,
    /** Frames judged at once, and the share of their updates landing off the even pattern that makes them uneven. */
    WINDOW: 32,
    UNEVEN_SHARE: 0.15,
    /** Windows running that turn pacing on (uneven) and off (even). */
    ON_AFTER: 2,
    OFF_AFTER: 4,
    /** A spacing between frames that ran updates this far from their usual spacing (a share of it) is off the pattern. */
    SPACING: 0.25,
    /** Frames over which the picture goes from the updates' moment to the paced one, and back. */
    EASE_FRAMES: 30,
    /** A whole number of frames per update within this share counts as whole. */
    WHOLE: 0.04,
    /** Tiles a character or the view moves in one update past which it is drawn where it is (a transfer, a looping map). */
    JUMP: 2,
    /** The camera's move (tiles) and turn (radians) in one update past which it is drawn as it is (a cut). */
    CAMERA_JUMP: 3,
    CAMERA_TURN: 1,
    /** The frames' interval in ms (0 until read): the median of the last few. */
    frameMs: 0,
    INTERVALS: 15,
    _intervals: new Float64Array(15), _intervalAt: 0, _intervalCount: 0, _sorted: new Float64Array(15), _last: 0,
    _times: new Float64Array(32), _counts: new Float64Array(32), _spacings: new Float64Array(32), _frames: 0,
    _uneven: 0, _even: 0, _paced: false, _ease: 0,
    _active: false, _index: 0,
    _chars: [], _prev: new Float64Array(256), _prevCount: 0, _capturedAt: -1, _live: new Float64Array(256),
    _display: new Float64Array(2), _camera: new Float64Array(8), _cameraValid: false,
    _poses: [], _poseRoots: [], _poseEnds: [], _poseMoved: [], _posePrev: new Float64Array(2560), _poseLive: new Float64Array(2560), _poseCache: new WeakMap(), _poseApplied: false, _poseTick: -1, _poseSpan: 1,
    _applied: false, _objects: [], _objectCount: 0, _sprites: [], _spriteCount: 0, _spriteAt: new Float64Array(64),
    _anims: [], _animTargets: [], _animCount: 0, _animAt: new Float64Array(64),
    _posed: [], _posedAt: new Float64Array(128), _posedCount: 0, _posedTick: -1, _posedSet: null,
    _posedAnims: [], _posedAnimTargets: [], _posedAnimAt: new Float64Array(64), _posedAnimCount: 0,
    _cameraSaved: new Float64Array(8), _cameraObject: null, _origin: null,

    /** Frames per update at the frames' own interval; 0 until it is known. */
    ratio() {
        return this.frameMs > 0 ? (1000 / 60) / this.frameMs : 0;
    },
    noteInterval(now) {
        const interval = now - this._last;
        this._last = now;
        if (!(interval > 1 && interval < 250)) return;
        this._intervals[this._intervalAt] = interval;
        this._intervalAt = (this._intervalAt + 1) % this.INTERVALS;
        if (this._intervalCount < this.INTERVALS) this._intervalCount++;
        const n = this._intervalCount, sorted = this._sorted;
        for (let i = 0; i < n; i++) sorted[i] = this._intervals[i];
        const part = sorted.subarray(0, n);
        part.sort();
        this.frameMs = part[n >> 1];
    },
    /**
     * After a frame's updates: is the window of frames full, and did its
     * updates land evenly? Uneven: more than UNEVEN_SHARE of the frames that
     * ran updates ran a different number of them than most, or came at a
     * spacing SPACING off the usual one.
     */
    judge(now, updates) {
        // Even 120/180/240 Hz need intermediate pictures, not repeated 60 Hz poses.
        if (this.ratio() > 1 + this.WHOLE) {
            this._paced = true; this._even = 0; this._uneven = 0; this._frames = 0;
            return;
        }
        const i = this._frames++;
        this._times[i] = now; this._counts[i] = updates;
        if (this._frames < this.WINDOW) return;
        this._frames = 0;
        let ran = 0, last = -1, spaced = 0;
        const counts = this._counts, times = this._times, spacings = this._spacings;
        for (let k = 0; k < this.WINDOW; k++) {
            if (!(counts[k] > 0)) continue;
            if (last >= 0) spacings[spaced++] = times[k] - times[last];
            last = k; ran++;
        }
        let uneven = false;
        if (ran >= 4 && spaced >= 3) {
            // The usual count and spacing: the median of each.
            const usual = this.median(counts, this.WINDOW, true), spacing = this.median(spacings, spaced, false);
            let off = 0;
            for (let k = 0; k < this.WINDOW; k++) if (counts[k] > 0 && counts[k] !== usual) off++;
            for (let k = 0; k < spaced; k++) if (Math.abs(spacings[k] - spacing) > spacing * this.SPACING) off++;
            uneven = off > ran * this.UNEVEN_SHARE;
        }
        if (uneven) { this._even = 0; if (++this._uneven >= this.ON_AFTER) this._paced = true; }
        else { this._uneven = 0; if (++this._even >= this.OFF_AFTER) this._paced = false; }
    },
    _medianScratch: new Float64Array(32),
    median(values, n, positiveOnly) {
        const scratch = this._medianScratch;
        let m = 0;
        for (let i = 0; i < n; i++) if (!positiveOnly || values[i] > 0) scratch[m++] = values[i];
        if (!m) return 0;
        const part = scratch.subarray(0, m);
        part.sort();
        return part[m >> 1];
    },
    /** The map shown now, when it can be paced; else null. */
    spriteset() {
        const manager = typeof SceneManager !== "undefined" ? SceneManager : null;
        const scene = manager && manager._scene;
        if (!scene || typeof Scene_Map === "undefined" || !(scene instanceof Scene_Map) || !scene.isStarted || !scene.isStarted()) return null;
        if (manager.isSceneChanging && manager.isSceneChanging()) return null;
        const spriteset = scene._spriteset;
        if (!spriteset || typeof spriteset.drawReactor3D !== "function") return null;
        const state = spriteset._reactor3d;
        if (state && (state.arrival || state.warming || !state.viewport || !state.scene)) return null;
        if (spriteset._reactor3dPending) return null;
        return spriteset;
    },
    /** Drop the previous-tick interpolation snapshot so a teleport or tunnel/opening angle cut renders cleanly on the new pose. */
    cut() {
        this._cameraValid = false;
        this._capturedAt = -1;
        this._prevCount = 0;
        this._poseTick = -1;
    },
    /** A border crossing without a break is under way (Reactor3D.Neighbors). */
    crossing() {
        return typeof Reactor3D !== "undefined" && !!(Reactor3D.Neighbors && Reactor3D.Neighbors.crossing);
    },
    /** Whether this frame's map can be paced at all. */
    allowed() {
        if (!this.enabled || typeof SceneManager === "undefined" || SceneManager.trueSpeed === false) return false;
        if (!this.spriteset()) return false;
        return true;
    },
    /** A frame begins: its interval, and whether its map is paced (drawn by `draw`, not in the update). */
    begin(now) {
        this._frameStart = now;
        this.noteInterval(now);
        const allowed = this.allowed();
        this._active = allowed && (this._paced || this._ease > 0);
        if (!allowed) {
            this._poses.length = 0; this._poseRoots.length = 0; this._chars.length = 0;
            this._prevCount = 0; this._capturedAt = -1; this._cameraValid = false; this._poseTick = -1;
            this._posedTick = -1; this._posedSet = null; this._posedAnimCount = 0;
        }
        if (this._active) {
            this._index++;
            if (Graphics.frameCount === 0) this._ease = this.EASE_FRAMES;
        } else if (!this.crossing()) this._ease = 0;
        // (Over a border crossed without a break the pacing stands as it was: eased in again from nothing, the
        // entered map's first frames were drawn at each update's own moment, up to an update ahead, and slid back.)
    },
    /** Whether `spriteset`'s world waits for a paced frame rather than drawing in its update. */
    drawsWorld(spriteset) {
        return this._active && this.spriteset() === spriteset;
    },
    /** After the updates: OFF, DRAW or SKIP. */
    decide(updates) {
        if (updates !== undefined && this.enabled) this.judge(this._last, updates);
        if (!this._active || updates === undefined) return this.OFF;
        if (!this.spriteset()) { this._active = false; return this.OFF; }
        // Eased in while paced, out once the updates land evenly again; out, every frame draws (in an update, or here).
        this._ease = this._paced ? Math.min(this.EASE_FRAMES, this._ease + 1) : Math.max(0, this._ease - 1);
        if (!this._paced) return updates > 0 || this._ease > 0 ? this.DRAW : this.SKIP;
        return this.DRAW;
    },
    /** How far between the update before last and the last this frame stands: 1 at the last. */
    alpha() {
        const fc = Graphics.frameCount;
        if (this._capturedAt !== fc - 1) return 1;
        // An update is made a tenth of a tick early (SceneManager.determineRepeatNumber). The picture is drawn when
        // the frame's own work is done, not when the frame began: on a frame carrying an update that is 3 to 4 ms
        // later, and a picture timed for the frame's start showed a fast camera turn 0.6 degrees behind, then
        // caught up (owner's screen, 2026-11-07). So it is timed for now.
        const late = Graphics.REAL_CLOCK && this._frameStart > 0 ? Math.max(0, performance.now() - this._frameStart) * 0.06 : 0;
        const phase = (SceneManager._elapsedTime || 0) + 0.1 + late;
        const at = phase <= 0 ? 0 : phase >= 1 ? 1 : phase;
        // Eased from the updates' own moment (1) to the paced one over EASE_FRAMES, and back.
        const ease = this._ease / this.EASE_FRAMES;
        let a = 1 - ease * (1 - at);
        // Keep interpolation strictly monotonic within the same logic tick: if the refresh carrying the 60 Hz
        // update had larger `late` than a subsequent spare refresh, never step backward to a smaller alpha!
        if (this._alphaFrame !== fc) {
            this._alphaFrame = fc;
            this._alphaFloor = a;
        } else if (a < this._alphaFloor) {
            a = this._alphaFloor;
        } else {
            this._alphaFloor = a;
        }
        return a;
    },
    /**
     * `alpha` for a scene the pacing does not draw itself (a battle room, which keeps its own places before each
     * update): how far between the update before last and the last this moment stands, 1 at the last. `ease` from
     * 0 (the updates' own moment) to 1 (the paced one).
     */
    alphaNow(ease) {
        const fc = Graphics.frameCount;
        const late = Graphics.REAL_CLOCK && this._frameStart > 0 ? Math.max(0, performance.now() - this._frameStart) * 0.06 : 0;
        const phase = (SceneManager._elapsedTime || 0) + 0.1 + late;
        const at = phase <= 0 ? 0 : phase >= 1 ? 1 : phase;
        let a = 1 - Math.max(0, Math.min(1, ease)) * (1 - at);
        if (this._alphaNowFrame !== fc) {
            this._alphaNowFrame = fc;
            this._alphaNowFloor = a;
        } else if (a < this._alphaNowFloor) {
            a = this._alphaNowFloor;
        } else {
            this._alphaNowFloor = a;
        }
        return a;
    },
    /** The characters the engine places, in a list kept between updates. */
    gather() {
        const list = this._chars;
        let n = 0;
        if (typeof $gamePlayer !== "undefined" && $gamePlayer) {
            list[n++] = $gamePlayer;
            const followers = $gamePlayer._followers && $gamePlayer._followers._data;
            if (followers) for (let i = 0; i < followers.length; i++) if (followers[i]) list[n++] = followers[i];
        }
        if (typeof $gameMap !== "undefined" && $gameMap) {
            // Use authored events only (skips hundreds of static synthetic 3D props with id >= PROP_EVENT_BASE in O(1)!)
            const events = typeof $gameMap._authoredEventsList === "function" ? $gameMap._authoredEventsList()
                : (typeof $gameMap.events === "function" ? $gameMap.events() : $gameMap._events || []);
            for (let i = 0; i < events.length; i++) {
                const ev = events[i];
                if (!ev) continue;
                list[n++] = ev;
            }
            const vehicles = $gameMap._vehicles;
            if (vehicles) for (let i = 0; i < vehicles.length; i++) if (vehicles[i]) list[n++] = vehicles[i];
        }
        for (let i = n; i < list.length && list[i]; i++) list[i] = null;
        return n;
    },
    /** An update begins (SceneManager.updateMain): where everything stands before it. */
    beforeUpdate() {
        // Only the frame's last update is drawn from: a catch-up's earlier ones are not looked at.
        if (!this._active || (SceneManager.isFinalUpdateOfFrame && !SceneManager.isFinalUpdateOfFrame())) return;
        const n = this.gather();
        if (this._prev.length < n * 4) this._prev = new Float64Array(n * 8);
        const prev = this._prev, list = this._chars;
        const map = this._charIndex || (this._charIndex = new Map());
        map.clear();
        for (let i = 0; i < n; i++) {
            const c = list[i], k = i * 4;
            map.set(c, i);
            prev[k] = c._realX; prev[k + 1] = c._realY;
            prev[k + 2] = c._jumpCount || 0; prev[k + 3] = c._reactorAir || 0;
        }
        this._prevCount = n;
        if (typeof $gameMap !== "undefined" && $gameMap) { this._display[0] = $gameMap._displayX; this._display[1] = $gameMap._displayY; }
        const spriteset = this.spriteset();
        const state = spriteset && spriteset._reactor3d;
        const viewport = state && state.viewport;
        const camera = viewport && viewport.camera ? viewport.camera() : null;
        this._cameraValid = !!camera;
        if (camera) {
            const c = this._camera, p = camera.position, q = camera.quaternion;
            c[0] = p.x; c[1] = p.y; c[2] = p.z;
            c[3] = q._x !== undefined ? q._x : q.x; c[4] = q._y !== undefined ? q._y : q.y;
            c[5] = q._z !== undefined ? q._z : q.z; c[6] = q._w !== undefined ? q._w : q.w;
            c[7] = Number.isFinite(camera.fov) ? camera.fov : 0;
        }
        // Earlier catch-up updates skip model sync, so the preceding pose may span multiple ticks.
        this._poseSpan = this._poseTick < 0 ? 1 : Math.max(1, Graphics.frameCount + 1 - this._poseTick);
        this._captureSpriteset = spriteset;
        try { this.capturePoses(); } finally { this._captureSpriteset = null; }
        this._capturedAt = Graphics.frameCount;
    },
    /** Model roots and articulated parts before the update; cached lists avoid a scene traversal per refresh. */
    capturePoses() {
        const models = (this._captureSpriteset || this.spriteset())?._reactor3d?.scene?._modelInstances;
        const poses = this._poses, roots = this._poseRoots;
        let count = 0, rootCount = 0;
        if (models) for (const holder of models.values()) {
            const root = holder.object;
            if (!root) continue;
            // A body out of view or small on screen (Reactor3D.animationDue) shows the update's own pose and place:
            // blending each of its bones, and walking them twice a draw, was most of a crowd's presentation cost
            // (62 players online, 2.5 to 4 ms a frame), for a figure under a twentieth of the view's height.
            // A body whose matrices are held (still, its pose settled: a sleeper) or a static prop with no
            // active animation mixer or procedural rules has nothing to blend between logic ticks.
            // Note: when `skipIdleBlend` is set (idle/walk step boundary), skip bone blending but STILL capture
            // the character's root transform so walking position never snaps ahead/back relative to the camera!
            if (holder.blendPose === false || holder.matricesHeld || !root.visible || root.__rrCullHide || (root.userData && root.userData.rrFarHidden)) continue;
            if (holder.stillNow && !holder.mixer && (!holder.rules || !holder.rules.length)) continue;
            roots[rootCount] = root;
            let nodes;
            if (holder.skipIdleBlend) {
                const rc = this._rootOnlyCache || (this._rootOnlyCache = new WeakMap());
                nodes = rc.get(root);
                if (!nodes) { nodes = [root]; rc.set(root, nodes); }
            } else {
                nodes = this._poseCache.get(root);
                if (!nodes || nodes._childCount !== root.children?.length) {
                    nodes = [];
                    nodes._childCount = root.children?.length;
                    // A parked model can thaw without changing its children. Keep its root in the cache and check
                    // the live flag at draw time; skip non-root frozen/still-parts/static-wrapper nodes that swapPoses never blends.
                    const take = node => {
                        if (!node.position) return;
                        if (node !== root) {
                            if (node.matrixAutoUpdate === false || (node.userData && node.userData.rrStillParts)) return;
                            if (!node.isBone && node.name !== "anim-root" && !(node.userData && ((node.userData.parts && node.userData.parts.length) || node.userData.__rrPivotLocal))) return;
                        }
                        nodes.push(node);
                    };
                    if (root.traverse) root.traverse(take); else take(root);
                    this._poseCache.set(root, nodes);
                }
            }
            const nn = nodes.length;
            if (this._posePrev.length < (count + nn) * 10) {
                const size = Math.max(this._posePrev.length * 2, (count + nn) * 10);
                const prev = new Float64Array(size); prev.set(this._posePrev); this._posePrev = prev;
                this._poseLive = new Float64Array(size);
            }
            const prev = this._posePrev;
            for (let ni = 0; ni < nn; ni++) {
                const node = nodes[ni], p = node.position, q = node.quaternion, s = node.scale;
                const k = count * 10;
                poses[count++] = node;
                prev[k] = p.x; prev[k + 1] = p.y; prev[k + 2] = p.z;
                if (q) {
                    prev[k + 3] = q._x !== undefined ? q._x : q.x;
                    prev[k + 4] = q._y !== undefined ? q._y : q.y;
                    prev[k + 5] = q._z !== undefined ? q._z : q.z;
                    prev[k + 6] = q._w !== undefined ? q._w : q.w;
                } else {
                    prev[k + 3] = 0; prev[k + 4] = 0; prev[k + 5] = 0; prev[k + 6] = 1;
                }
                if (s) { prev[k + 7] = s.x; prev[k + 8] = s.y; prev[k + 9] = s.z; }
                else { prev[k + 7] = 1; prev[k + 8] = 1; prev[k + 9] = 1; }
                const ud = node.userData;
                if (ud && ud.__rrSpinRad !== undefined) ud.__rrSpinPrevRad = ud.__rrSpinRad;
            }
            this._poseEnds[rootCount++] = count;
        }
        poses.length = count; roots.length = rootCount; this._poseEnds.length = rootCount;
    },
    /** Whether the draw under way shows a model at a place between two updates (swapPoses moved one). */
    movedNow() {
        if (!this._poseApplied) return false;
        const moved = this._poseMoved;
        for (let r = 0; r < this._poseRoots.length; r++) if (moved[r]) return true;
        return false;
    },
    /** A draw's local transforms, then the authoritative transforms restored before any game update. */
    swapPoses(alpha, into) {
        const prev = this._posePrev, live = this._poseLive, nodes = this._poses, ends = this._poseEnds, moved = this._poseMoved;
        const changed = this._poseChanged || (this._poseChanged = []);
        if (into) {
            changed.length = 0;
            for (let r = 0; r < ends.length; r++) moved[r] = false;
            let root = 0;
            const jump = this.JUMP;
            for (let i = 0, n = nodes.length; i < n; i++) {
                const node = nodes[i], k = i * 10;
                while (root < ends.length - 1 && i >= ends[root]) root++;
                const p = node.position, q = node.quaternion, s = node.scale;
                const px = p.x, py = p.y, pz = p.z;
                const qx = q ? (q._x !== undefined ? q._x : q.x) : 0;
                const qy = q ? (q._y !== undefined ? q._y : q.y) : 0;
                const qz = q ? (q._z !== undefined ? q._z : q.z) : 0;
                const qw = q ? (q._w !== undefined ? q._w : q.w) : 1;
                const sx = s ? s.x : 1, sy = s ? s.y : 1, sz = s ? s.z : 1;
                // A part the update left virtually unchanged (< 1e-4 pos/scale, < 4e-4 quat) has nothing perceptible
                // to sub-frame blend, avoiding redundant updateMatrixWorld + skeleton.update() + boneTexture uploads!
                const dpx = px - prev[k], dpy = py - prev[k + 1], dpz = pz - prev[k + 2];
                const dqx = qx - prev[k + 3], dqy = qy - prev[k + 4], dqz = qz - prev[k + 5], dqw = qw - prev[k + 6];
                const dsx = sx - prev[k + 7], dsy = sy - prev[k + 8], dsz = sz - prev[k + 9];
                if (dpx > -1e-4 && dpx < 1e-4 && dpy > -1e-4 && dpy < 1e-4 && dpz > -1e-4 && dpz < 1e-4
                    && dqx > -4e-4 && dqx < 4e-4 && dqy > -4e-4 && dqy < 4e-4 && dqz > -4e-4 && dqz < 4e-4 && dqw > -4e-4 && dqw < 4e-4
                    && dsx > -1e-4 && dsx < 1e-4 && dsy > -1e-4 && dsy < 1e-4 && dsz > -1e-4 && dsz < 1e-4) continue;
                moved[root] = true;
                if (node.matrixAutoUpdate === false) continue;
                const ud = node.userData;
                const piv = ud && ud.__rrPivotLocal;
                let axPrevX = 0, axPrevY = 0, axPrevZ = 0, axLiveX = 0, axLiveY = 0, axLiveZ = 0;
                if (piv) {
                    // Rotate pivot by prevQ and liveQ to find the axle in parent space:
                    // pivot-turned wheels/rotors orbit their mesh origin, so chordal position lerp wobbles off-axle.
                    const vpx = piv[0], vpy = piv[1], vpz = piv[2];
                    const p0x = prev[k + 3], p0y = prev[k + 4], p0z = prev[k + 5], p0w = prev[k + 6];
                    const t0x = 2 * (p0y * vpz - p0z * vpy), t0y = 2 * (p0z * vpx - p0x * vpz), t0z = 2 * (p0x * vpy - p0y * vpx);
                    axPrevX = prev[k] + vpx + p0w * t0x + (p0y * t0z - p0z * t0y);
                    axPrevY = prev[k + 1] + vpy + p0w * t0y + (p0z * t0x - p0x * t0z);
                    axPrevZ = prev[k + 2] + vpz + p0w * t0z + (p0x * t0y - p0y * t0x);
                    const t1x = 2 * (qy * vpz - qz * vpy), t1y = 2 * (qz * vpx - qx * vpz), t1z = 2 * (qx * vpy - qy * vpx);
                    axLiveX = px + vpx + qw * t1x + (qy * t1z - qz * t1y);
                    axLiveY = py + vpy + qw * t1y + (qz * t1x - qx * t1z);
                    axLiveZ = pz + vpz + qw * t1z + (qx * t1y - qy * t1x);
                    if (Math.abs(axLiveX - axPrevX) > jump || Math.abs(axLiveY - axPrevY) > jump || Math.abs(axLiveZ - axPrevZ) > jump) continue;
                } else if (Math.abs(px - prev[k]) > jump || Math.abs(py - prev[k + 1]) > jump || Math.abs(pz - prev[k + 2]) > jump) continue;
                live[k] = px; live[k + 1] = py; live[k + 2] = pz;
                live[k + 3] = qx; live[k + 4] = qy; live[k + 5] = qz; live[k + 6] = qw;
                live[k + 7] = sx; live[k + 8] = sy; live[k + 9] = sz;
                changed.push(i);
                let iqx = qx, iqy = qy, iqz = qz, iqw = qw;
                if (q) {
                    const p0x = prev[k + 3], p0y = prev[k + 4], p0z = prev[k + 5], p0w = prev[k + 6];
                    let dot = p0x * qx + p0y * qy + p0z * qz + p0w * qw;
                    // For high-speed spinning parts (wheels/rotors) that rotate past 180 deg in a catch-up tick,
                    // match the hemisphere sign to the true unwrapped spin delta instead of flipping backward.
                    let sign = dot < 0 ? -1 : 1;
                    if (ud && ud.__rrSpinRad !== undefined && ud.__rrSpinPrevRad !== undefined) {
                        const dRad = ud.__rrSpinRad - ud.__rrSpinPrevRad;
                        const absD = Math.abs(dRad);
                        if (absD > 2.8 && absD < 6.0) {
                            const wantNeg = Math.cos(dRad * 0.5) < 0;
                            if ((dot < 0) !== wantNeg) sign = -1; else sign = 1;
                        }
                    }
                    const s0x = p0x * sign, s0y = p0y * sign, s0z = p0z * sign, s0w = p0w * sign;
                    const adjDot = dot * sign;
                    if (Math.abs(adjDot) < 0.992) {
                        // Exact SLERP for large rotations (spinning tires/rotors) so angular velocity is 100% uniform.
                        const clamped = adjDot < -1 ? -1 : adjDot > 1 ? 1 : adjDot;
                        const theta = Math.acos(clamped);
                        const sinT = Math.sin(theta);
                        if (sinT > 1e-5) {
                            const w0 = Math.sin((1 - alpha) * theta) / sinT;
                            const w1 = Math.sin(alpha * theta) / sinT;
                            iqx = s0x * w0 + qx * w1; iqy = s0y * w0 + qy * w1; iqz = s0z * w0 + qz * w1; iqw = s0w * w0 + qw * w1;
                        } else {
                            iqx = s0x + (qx - s0x) * alpha; iqy = s0y + (qy - s0y) * alpha; iqz = s0z + (qz - s0z) * alpha; iqw = s0w + (qw - s0w) * alpha;
                        }
                    } else {
                        iqx = s0x + (qx - s0x) * alpha; iqy = s0y + (qy - s0y) * alpha; iqz = s0z + (qz - s0z) * alpha; iqw = s0w + (qw - s0w) * alpha;
                    }
                    const inv = 1 / (Math.hypot(iqx, iqy, iqz, iqw) || 1);
                    iqx *= inv; iqy *= inv; iqz *= inv; iqw *= inv;
                    q.set(iqx, iqy, iqz, iqw);
                }
                if (piv) {
                    // Exact arc position around the interpolated axle: zero off-axle wobble on intermediate refreshes.
                    const vpx = piv[0], vpy = piv[1], vpz = piv[2];
                    const tx = 2 * (iqy * vpz - iqz * vpy), ty = 2 * (iqz * vpx - iqx * vpz), tz = 2 * (iqx * vpy - iqy * vpx);
                    const rx = vpx + iqw * tx + (iqy * tz - iqz * ty);
                    const ry = vpy + iqw * ty + (iqz * tx - iqx * tz);
                    const rz = vpz + iqw * tz + (iqx * ty - iqy * tx);
                    p.set(
                        axPrevX + (axLiveX - axPrevX) * alpha - rx,
                        axPrevY + (axLiveY - axPrevY) * alpha - ry,
                        axPrevZ + (axLiveZ - axPrevZ) * alpha - rz
                    );
                } else {
                    p.set(prev[k] + (px - prev[k]) * alpha, prev[k + 1] + (py - prev[k + 1]) * alpha, prev[k + 2] + (pz - prev[k + 2]) * alpha);
                }
                if (s) s.set(prev[k + 7] + (sx - prev[k + 7]) * alpha, prev[k + 8] + (sy - prev[k + 8]) * alpha, prev[k + 9] + (sz - prev[k + 9]) * alpha);
                node.matrixWorldNeedsUpdate = true;
            }
        } else {
            for (let c = 0, cn = changed.length; c < cn; c++) {
                const i = changed[c], node = nodes[i], k = i * 10;
                node.position.set(live[k], live[k + 1], live[k + 2]);
                if (node.quaternion) node.quaternion.set(live[k + 3], live[k + 4], live[k + 5], live[k + 6]);
                if (node.scale) node.scale.set(live[k + 7], live[k + 8], live[k + 9]);
                node.matrixWorldNeedsUpdate = true;
            }
            changed.length = 0;
        }
        this._poseApplied = into;
        // Publish intermediate transforms ONLY on `into` (before draw): on restore (`!into`), nothing reads
        // matrixWorld before either the next intermediate swapPoses(alpha2, true) or the next 60 Hz logic tick
        // (beforeUpdate reads only local TRS, followed by syncCharacterModels) -> cuts swapPoses matrix work in HALF!
        // Also track exact per-root movement (`root.__rrFpMoved`) and global `_anyPoseMoved` so stationary
        // characters and SkeletonUpdates skip intermediate 144 Hz work in O(1) even while another actor moves!
        const roots = this._poseRoots;
        if (into) {
            let anyMoved = false;
            for (let r = 0; r < roots.length; r++) {
                const m = !!moved[r];
                const rt = roots[r];
                rt.__rrFpMoved = m;
                if (m) {
                    anyMoved = true;
                    rt.updateMatrixWorld?.(false);
                    const skels = rt.__rrCharSkels || (rt.userData && rt.userData.rrHolder && rt.userData.rrHolder.skeletons);
                    if (skels && skels.length) {
                        for (let si = 0; si < skels.length; si++) {
                            if (skels[si]) skels[si].__rrAnimSeq = (skels[si].__rrAnimSeq | 0) + 1;
                        }
                    }
                }
            }
            this._anyPoseMoved = anyMoved;
        } else {
            for (let r = 0; r < roots.length; r++) {
                const rt = roots[r];
                if (rt.__rrFpMoved) {
                    rt.__rrFpMoved = false;
                    // Re-publish authoritative live matrixWorld immediately on restore: Viewport.renderPass sets
                    // scene.matrixWorldAutoUpdate = false and skips scene.updateMatrixWorld() on subsequent refreshes
                    // of the same logic tick (alpha === 1), so skipping this left characters stuck at the earlier
                    // intermediate alpha matrixWorld (visibly snapping backward while walking!).
                    rt.updateMatrixWorld?.(false);
                    const skels = rt.__rrCharSkels || (rt.userData && rt.userData.rrHolder && rt.userData.rrHolder.skeletons);
                    if (skels && skels.length) {
                        for (let si = 0; si < skels.length; si++) {
                            if (skels[si]) skels[si].__rrAnimSeq = (skels[si].__rrAnimSeq | 0) + 1;
                        }
                    }
                }
            }
            this._anyPoseMoved = false;
        }
    },
    camera() {
        const spriteset = this.spriteset(), state = spriteset && spriteset._reactor3d;
        const viewport = state && state.viewport;
        return viewport && viewport.camera ? viewport.camera() : null;
    },
    /** The index of `character` in the list gathered at the update's start, or -1. */
    indexOf(character) {
        const map = this._charIndex;
        if (map && map.size) {
            const idx = map.get(character);
            if (idx !== undefined && idx < this._prevCount && this._chars[idx] === character) return idx;
            return -1;
        }
        const list = this._chars;
        for (let i = 0; i < this._prevCount; i++) if (list[i] === character) return i;
        return -1;
    },
    /** The live state of the characters swapped for their places at `alpha` (`into` = true), or back (false). */
    swapCharacters(alpha, into) {
        const list = this._chars, prev = this._prev, live = this._live || (this._live = new Float64Array(256));
        if (live.length < this._prevCount * 4) this._live = new Float64Array(this._prevCount * 8);
        const keep = this._live;
        for (let i = 0; i < this._prevCount; i++) {
            const c = list[i], k = i * 4;
            if (!c) continue;
            if (into) {
                const x = c._realX, y = c._realY, air = c._reactorAir || 0;
                if (x === prev[k] && y === prev[k + 1] && !(prev[k + 2] > 0) && air === prev[k + 3]) { keep[k] = NaN; continue; }
                keep[k] = x; keep[k + 1] = y; keep[k + 2] = c._jumpCount || 0; keep[k + 3] = air;
                if (!(Math.abs(x - prev[k]) <= this.JUMP && Math.abs(y - prev[k + 1]) <= this.JUMP)) { keep[k] = NaN; continue; }
                c._realX = prev[k] + (x - prev[k]) * alpha;
                c._realY = prev[k + 1] + (y - prev[k + 1]) * alpha;
                // Mid-jump or landing only: a jump that began this update starts from where it is.
                if (prev[k + 2] > 0) c._jumpCount = prev[k + 2] + (keep[k + 2] - prev[k + 2]) * alpha;
                if (air || prev[k + 3]) c._reactorAir = prev[k + 3] + (air - prev[k + 3]) * alpha;
            } else if (keep[k] === keep[k]) {
                c._realX = keep[k]; c._realY = keep[k + 1];
                if (prev[k + 2] > 0) c._jumpCount = keep[k + 2];
                if (c._reactorAir || keep[k + 3]) c._reactorAir = keep[k + 3];
            }
        }
    },
    /** Moves `object` by the difference between character `i`'s place at alpha and now (into `_live`), kept to undo. */
    shift(object, i, withAir) {
        const keep = this._live, k = i * 4, c = this._chars[i];
        if (!object || !c || keep[k] !== keep[k] || object.matrixAutoUpdate === false) return;
        const dx = c._realX - keep[k], dz = c._realY - keep[k + 1], dy = withAir ? (c._reactorAir || 0) - keep[k + 3] : 0;
        if (!dx && !dz && !dy) return;
        const p = object.position, list = this._objects, n = this._objectCount;
        list[n] = object; list[n + 1] = p.x; list[n + 2] = p.y; list[n + 3] = p.z;
        this._objectCount = n + 4;
        p.x += dx; p.y += dy; p.z += dz;
        object.updateMatrixWorld?.(true);
    },
    /** This refresh's map, drawn with what the engine places where it stands at this refresh's moment. */
    draw() {
        const spriteset = this.spriteset();
        if (!spriteset) return;
        this._applied = true;
        this._objectCount = 0; this._spriteCount = 0; this._animCount = 0; this._origin = null; this._cameraObject = null;
        const alpha = this.alpha(), poseAlpha = 1 - (1 - alpha) / this._poseSpan, state = spriteset._reactor3d;
        this._poseTick = Graphics.frameCount;
        const between = alpha < 1 && this._prevCount > 0;
        if (state) {
            const camera = state.viewport.camera ? state.viewport.camera() : null;
            const sprites = spriteset._characterSprites || [];
            // The sprites and target-anchored animations over the world: where they are now, first.
            if (between && camera) {
                const proj3d = sp => sp.reactor3DScreenPoint ? sp.reactor3DScreenPoint(camera, this._point || (this._point = {})) : null;
                this.noteSprites(sprites, proj3d, true);
                this.noteAnims(spriteset, proj3d, true);
            }
            if (between) {
                this.swapCharacters(alpha, true);
                this.swapPoses(poseAlpha, true);
                const boards = state.scene._billboards;
                if (boards && boards.size) for (const sprite of sprites) {
                    const c = sprite && sprite._character, i = c ? this.indexOf(c) : -1;
                    if (i < 0) continue;
                    const key = typeof c.eventId === "function" ? "e" + c.eventId() : c === $gamePlayer ? "p" : "c" + (c._memberIndex != null ? c._memberIndex : -1);
                    const holder = boards.get(key);
                    if (holder) this.shift(holder.object, i, false);
                }
            }
            if (camera && between && this._cameraValid) this.easeCamera(camera, alpha);
            // Smooth drifting sky textures and lock sky dome to the eased camera between 60 Hz logic ticks.
            if (between && state.scene && state.scene._sky) {
                const dome = state.scene._sky;
                const sk = dome.userData && dome.userData.sky;
                const tex = dome.material && dome.material.map;
                if (sk && tex && (sk.stepX || sk.stepY)) {
                    const sd = this._skyDrift || (this._skyDrift = { tex: null, ox: 0, oy: 0 });
                    sd.tex = tex; sd.ox = tex.offset.x; sd.oy = tex.offset.y;
                    tex.offset.x = ((sd.ox - sk.stepX * (1 - alpha)) % 1 + 1) % 1;
                    tex.offset.y = ((sd.oy - sk.stepY * (1 - alpha)) % 1 + 1) % 1;
                }
                if (camera && camera.position) {
                    const sdPos = this._skyPos || (this._skyPos = { dome: null, x: 0, y: 0, z: 0 });
                    sdPos.dome = dome; sdPos.x = dome.position.x; sdPos.y = dome.position.y; sdPos.z = dome.position.z;
                    dome.position.copy(camera.position);
                    dome.updateMatrix();
                    dome.updateMatrixWorld(true);
                }
            }
            if (between && camera) {
                const proj3d = sprite => sprite.reactor3DScreenPoint ? sprite.reactor3DScreenPoint(camera, this._point || (this._point = {})) : null;
                this.moveSprites(proj3d);
                this.moveAnims(proj3d);
            }
            if (between) this.swapCharacters(alpha, false);
            spriteset.drawReactor3D(state);
            return;
        }
        // A flat map's sprites were placed by its spriteset during the update, and by the stock order of a map
        // scene (its children, then the game) that is before the game moved: they and the tilemap's origin stand
        // an update behind the game. `posed` kept where each character was on the screen at that moment, so a
        // sprite is moved from where it was put, whichever order a plugin's scene runs them in.
        const posed = this._posedSet === spriteset && this._posedTick === Graphics.frameCount - 1 && this._capturedAt === this._posedTick && this._prevCount > 0;
        if (!between && !posed) {
            // The preceding refresh may have left the layers at an intermediate
            // scroll position. Publish the tick's origin before this composite.
            spriteset._tilemap?._prepareV8Frame?.();
            return;
        }
        // A flat map: the scroll, the sprites, and any target-anchored animations/balloons.
        const map = $gameMap, sprites = spriteset._characterSprites || [];
        const screenOf = sprite => { const c = sprite && sprite._character; if (!c || typeof c.screenX !== "function") return null; const p = this._point || (this._point = {}); p.x = c.screenX(); p.y = c.screenY(); return p; };
        if (posed) { this.notePosed(); this.notePosedAnims(); }
        else { this.noteSprites(sprites, screenOf, false); this.noteAnims(spriteset, screenOf, false); }
        const dx = map._displayX, dy = map._displayY;
        const jump = Math.abs(dx - this._display[0]) > this.JUMP || Math.abs(dy - this._display[1]) > this.JUMP;
        if (!jump) { map._displayX = this._display[0] + (dx - this._display[0]) * alpha; map._displayY = this._display[1] + (dy - this._display[1]) * alpha; }
        this.swapCharacters(alpha, true);
        this.moveSprites(screenOf);
        this.moveAnims(screenOf);
        const tilemap = spriteset._tilemap, parallax = spriteset._parallax;
        // One record, filled again each refresh.
        const origin = this._origin = this._originHeld || (this._originHeld = { tx: 0, ty: 0, px: 0, py: 0, tilemap: null, parallax: null });
        origin.tx = tilemap ? tilemap.origin.x : 0; origin.ty = tilemap ? tilemap.origin.y : 0;
        origin.px = parallax ? parallax.origin.x : 0; origin.py = parallax ? parallax.origin.y : 0;
        origin.tilemap = tilemap; origin.parallax = parallax;
        if (tilemap) { tilemap.origin.x = map.displayX() * map.tileWidth(); tilemap.origin.y = map.displayY() * map.tileHeight(); }
        // MZ's parallaxOx reads _parallaxX, which a tick sets and this pass does not blend, so the
        // tick's origin stands. Recomputing it here put every 2000/2003 panorama, which follows the
        // camera instead, at its top-left corner for the frames between ticks: a flash and a snap back.
        if (parallax && parallax.bitmap && spriteset.rrPlaceLegacyParallax) spriteset.rrPlaceLegacyParallax();
        // PIXI 8 prepares tile geometry/placement during the game update, once
        // per tick. Changing origin alone cannot move those prepared layers.
        // Publish this refresh's origin before PIXI collects its render groups,
        // with the same temporary camera the character sprites just used.
        tilemap?._prepareV8Frame?.();
        this.swapCharacters(alpha, false);
        map._displayX = dx; map._displayY = dy;
    },
    /**
     * A flat map's spriteset has placed its character sprites (the end of Spriteset_Map.update): where each
     * character is on the screen at this moment of the update, for `draw` to move its sprite from.
     *
     * Measured in Star Shift Rebellion's Moletown at 180 frames a second (2026-11-17): with the sprites taken to
     * stand where the game stood after the update, every standing event trailed its tile by an update's scroll,
     * 3 pixels walking and 6 to 7 dashing, and stepped back onto it once every few frames: burn barrels' tops off
     * their barrels, doors and signs off their buildings.
     */
    posed(spriteset) {
        // (The count of updates goes up between the capture at the update's start and the scene's own update.)
        if (!this._active || !spriteset || spriteset._reactor3d || (this._capturedAt !== Graphics.frameCount - 1 && this._capturedAt !== Graphics.frameCount)) return;
        const sprites = spriteset._characterSprites || [], list = this._posed;
        if (this._posedAt.length < sprites.length * 2) this._posedAt = new Float64Array(sprites.length * 4);
        const at = this._posedAt;
        let n = 0;
        for (let i = 0; i < sprites.length; i++) {
            const sprite = sprites[i], c = sprite && sprite._character;
            if (!c || !sprite.visible || typeof c.screenX !== "function") continue;
            list[n] = sprite; at[n * 2] = c.screenX(); at[n * 2 + 1] = c.screenY();
            n++;
        }
        for (let i = n; i < this._posedCount; i++) list[i] = null;
        this._posedCount = n; this._posedTick = this._capturedAt; this._posedSet = spriteset;
        // Also record target-anchored map animations & balloons (including those on invisible/empty events):
        // without this, looping map animations stay 1 tick behind the scrolled map while walking.
        const pAnims = this._posedAnims, pTargets = this._posedAnimTargets;
        let an = 0;
        const recAnim = (sp, target) => {
            if (!sp || sp.destroyed || !target || !target._character || typeof target._character.screenX !== "function") return;
            if (this._posedAnimAt.length < (an + 1) * 2) {
                const next = new Float64Array(Math.max(64, (an + 1) * 4));
                next.set(this._posedAnimAt);
                this._posedAnimAt = next;
            }
            pAnims[an] = sp;
            pTargets[an] = target;
            this._posedAnimAt[an * 2] = target._character.screenX();
            this._posedAnimAt[an * 2 + 1] = target._character.screenY();
            an++;
        };
        const anims = spriteset._animationSprites;
        if (anims && anims.length) {
            for (let i = 0; i < anims.length; i++) {
                const a = anims[i];
                if (!a || a.destroyed || !a._animation || a._animation.position === 3 || a._animation.displayType === 2) continue;
                const t = a._targets && a._targets[0];
                if (t && t._character) recAnim(a, t);
            }
        }
        const balloons = spriteset._balloonSprites;
        if (balloons && balloons.length) {
            for (let i = 0; i < balloons.length; i++) {
                const b = balloons[i];
                if (!b || b.destroyed) continue;
                const t = b._target || b.targetObject;
                if (t && t._character) recAnim(b, t);
            }
        }
        // MV-hosted animations/balloons attached directly to character sprites (reactor_mv_compat.js).
        for (let i = 0; i < sprites.length; i++) {
            const cs = sprites[i];
            if (!cs || !cs._character) continue;
            const hostAnims = cs._animationSprites;
            if (hostAnims && hostAnims.length) {
                for (let j = 0; j < hostAnims.length; j++) {
                    const a = hostAnims[j];
                    if (!a || a.destroyed || !a._animation || a._animation.position === 3 || a._animation.displayType === 2) continue;
                    recAnim(a, cs);
                }
            }
            if (cs._balloonSprite && !cs._balloonSprite.destroyed) recAnim(cs._balloonSprite, cs);
        }
        for (let i = an; i < this._posedAnimCount; i++) { pAnims[i] = null; pTargets[i] = null; }
        this._posedAnimCount = an;
    },
    /** `noteAnims` from what `posed` kept for 2D flat maps. */
    notePosedAnims() {
        const pAnims = this._posedAnims, pTargets = this._posedAnimTargets, from = this._posedAnimAt;
        const list = this._anims, targets = this._animTargets;
        if (this._animAt.length < this._posedAnimCount * 6) this._animAt = new Float64Array(Math.max(64, this._posedAnimCount * 12));
        const at = this._animAt;
        let n = 0;
        for (let i = 0; i < this._posedAnimCount; i++) {
            const sp = pAnims[i], target = pTargets[i];
            if (!sp || sp.destroyed || !target || target.destroyed || !target._character) continue;
            list[n] = sp; targets[n] = target;
            const k = n * 6;
            at[k] = from[i * 2]; at[k + 1] = from[i * 2 + 1];
            at[k + 2] = sp.x; at[k + 3] = sp.y;
            at[k + 4] = target.x; at[k + 5] = target.y;
            n++;
        }
        this._animCount = n;
    },
    /** Record target-anchored map animations & balloons (including invisible/3D-billboard targets) before pacing. */
    noteAnims(spriteset, pointOf) {
        const list = this._anims, targets = this._animTargets;
        let n = 0;
        const add = (sp, target) => {
            if (!sp || sp.destroyed || !target || target.destroyed || !target._character) return;
            const p = pointOf(target);
            if (!p) return;
            if (this._animAt.length < (n + 1) * 6) {
                const next = new Float64Array(Math.max(64, (n + 1) * 12));
                next.set(this._animAt);
                this._animAt = next;
            }
            const at = this._animAt, k = n * 6;
            list[n] = sp; targets[n] = target;
            at[k] = p.x; at[k + 1] = p.y;
            at[k + 2] = sp.x; at[k + 3] = sp.y;
            at[k + 4] = target.x; at[k + 5] = target.y;
            n++;
        };
        const anims = spriteset._animationSprites;
        if (anims && anims.length) {
            for (let i = 0; i < anims.length; i++) {
                const a = anims[i];
                if (!a || a.destroyed || !a._animation || a._animation.position === 3 || a._animation.displayType === 2) continue;
                const t = a._targets && a._targets[0];
                if (t && t._character) add(a, t);
            }
        }
        const balloons = spriteset._balloonSprites;
        if (balloons && balloons.length) {
            for (let i = 0; i < balloons.length; i++) {
                const b = balloons[i];
                if (!b || b.destroyed) continue;
                const t = b._target || b.targetObject;
                if (t && t._character) add(b, t);
            }
        }
        const charSprites = spriteset._characterSprites;
        if (charSprites && charSprites.length) {
            for (let i = 0; i < charSprites.length; i++) {
                const cs = charSprites[i];
                if (!cs || !cs._character) continue;
                const hostAnims = cs._animationSprites;
                if (hostAnims && hostAnims.length) {
                    for (let j = 0; j < hostAnims.length; j++) {
                        const a = hostAnims[j];
                        if (!a || a.destroyed || !a._animation || a._animation.position === 3 || a._animation.displayType === 2) continue;
                        add(a, cs);
                    }
                }
                if (cs._balloonSprite && !cs._balloonSprite.destroyed) add(cs._balloonSprite, cs);
            }
        }
        this._animCount = n;
    },
    /** Shift recorded map animations/balloons (and any hidden target sprite for Effekseer) to the paced screen point. */
    moveAnims(pointOf) {
        const list = this._anims, targets = this._animTargets, at = this._animAt;
        for (let i = 0; i < this._animCount; i++) {
            const sp = list[i], target = targets[i], p = pointOf(target);
            if (!p) continue;
            const k = i * 6;
            const dx = p.x - at[k], dy = p.y - at[k + 1];
            sp.x = at[k + 2] + dx;
            sp.y = at[k + 3] + dy;
            if (!target.visible) {
                target.x = at[k + 4] + dx;
                target.y = at[k + 5] + dy;
            }
        }
    },
    /** `noteSprites` from what `posed` kept: each sprite's point when it was placed, and where the sprite is now. */
    notePosed() {
        const posed = this._posed, from = this._posedAt, list = this._sprites;
        if (this._spriteAt.length < this._posedCount * 4) this._spriteAt = new Float64Array(this._posedCount * 8);
        const at = this._spriteAt;
        let n = 0;
        for (let i = 0; i < this._posedCount; i++) {
            const sprite = posed[i];
            if (!sprite || sprite.destroyed || !sprite._character) continue;
            list[n] = sprite; at[n * 4] = from[i * 2]; at[n * 4 + 1] = from[i * 2 + 1]; at[n * 4 + 2] = sprite.x; at[n * 4 + 3] = sprite.y;
            n++;
        }
        this._spriteCount = n;
    },
    /** The visible character sprites and where `pointOf` puts them now, to be moved by the difference. */
    noteSprites(sprites, pointOf) {
        const list = this._sprites, at = this._spriteAt;
        let n = 0;
        for (let i = 0; i < sprites.length; i++) {
            const sprite = sprites[i];
            if (!sprite || !sprite.visible || !sprite._character || this.indexOf(sprite._character) < 0) continue;
            const p = pointOf(sprite);
            if (!p) continue;
            if (at.length < (n + 1) * 4) { this._spriteAt = new Float64Array(at.length * 2); this._spriteAt.set(at); return this.noteSprites(sprites, pointOf); }
            list[n] = sprite; at[n * 4] = p.x; at[n * 4 + 1] = p.y; at[n * 4 + 2] = sprite.x; at[n * 4 + 3] = sprite.y;
            n++;
        }
        this._spriteCount = n;
    },
    moveSprites(pointOf) {
        const list = this._sprites, at = this._spriteAt;
        for (let i = 0; i < this._spriteCount; i++) {
            const sprite = list[i], p = pointOf(sprite);
            if (!p) continue;
            sprite.x = at[i * 4 + 2] + (p.x - at[i * 4]);
            sprite.y = at[i * 4 + 3] + (p.y - at[i * 4 + 1]);
        }
    },
    /** The camera between its pose before the update and now, unless it cut. */
    easeCamera(camera, alpha) {
        const c = this._camera, p = camera.position, q = camera.quaternion, saved = this._cameraSaved;
        saved[0] = p.x; saved[1] = p.y; saved[2] = p.z; saved[3] = q.x; saved[4] = q.y; saved[5] = q.z; saved[6] = q.w;
        saved[7] = Number.isFinite(camera.fov) ? camera.fov : 0;
        const dx = p.x - c[0], dy = p.y - c[1], dz = p.z - c[2];
        let dot = q.x * c[3] + q.y * c[4] + q.z * c[5] + q.w * c[6];
        if (dx * dx + dy * dy + dz * dz > this.CAMERA_JUMP * this.CAMERA_JUMP || 2 * Math.acos(Math.min(1, Math.abs(dot))) > this.CAMERA_TURN) return;
        if (!dx && !dy && !dz && dot >= 1 && saved[7] === c[7]) return;
        this._cameraObject = camera;
        p.set(c[0] + dx * alpha, c[1] + dy * alpha, c[2] + dz * alpha);
        // Normalised linear blend along the shorter arc: within CAMERA_TURN it strays from the slerp by under a degree.
        const sign = dot < 0 ? -1 : 1;
        let x = c[3] * sign + (saved[3] - c[3] * sign) * alpha, y = c[4] * sign + (saved[4] - c[4] * sign) * alpha;
        let z = c[5] * sign + (saved[5] - c[5] * sign) * alpha, w = c[6] * sign + (saved[6] - c[6] * sign) * alpha;
        const length = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
        q.set(x / length, y / length, z / length, w / length);
        if (saved[7] > 0 && c[7] > 0) {
            const fov = c[7] + (saved[7] - c[7]) * alpha;
            if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
        }
        camera.updateMatrixWorld();
    },
    /** After the composite: everything the paced draw moved, back where the game put it. */
    restore() {
        if (!this._applied) return;
        this._applied = false;
        if (this._poseApplied) this.swapPoses(1, false);
        const camera = this._cameraObject;
        if (camera) {
            const s = this._cameraSaved;
            camera.position.set(s[0], s[1], s[2]);
            camera.quaternion.set(s[3], s[4], s[5], s[6]);
            if (s[7] > 0 && camera.fov !== s[7]) { camera.fov = s[7]; camera.updateProjectionMatrix(); }
            camera.updateMatrixWorld();
            this._cameraObject = null;
        }
        if (this._skyPos && this._skyPos.dome) {
            const sp = this._skyPos, d = sp.dome;
            d.position.set(sp.x, sp.y, sp.z);
            d.updateMatrix();
            d.updateMatrixWorld(true);
            sp.dome = null;
        }
        if (this._skyDrift && this._skyDrift.tex) {
            const sd = this._skyDrift;
            sd.tex.offset.x = sd.ox; sd.tex.offset.y = sd.oy;
            sd.tex = null;
        }
        const list = this._objects;
        for (let i = 0; i < this._objectCount; i += 4) { list[i].position.set(list[i + 1], list[i + 2], list[i + 3]); list[i].updateMatrixWorld?.(true); list[i] = null; }
        this._objectCount = 0;
        const sprites = this._sprites, at = this._spriteAt;
        for (let i = 0; i < this._spriteCount; i++) { sprites[i].x = at[i * 4 + 2]; sprites[i].y = at[i * 4 + 3]; sprites[i] = null; }
        this._spriteCount = 0;
        const anims = this._anims, aTargets = this._animTargets, aAt = this._animAt;
        for (let i = 0; i < this._animCount; i++) {
            const k = i * 6;
            anims[i].x = aAt[k + 2]; anims[i].y = aAt[k + 3];
            if (aTargets[i] && !aTargets[i].visible) {
                aTargets[i].x = aAt[k + 4]; aTargets[i].y = aAt[k + 5];
            }
            anims[i] = null; aTargets[i] = null;
        }
        this._animCount = 0;
        const origin = this._origin;
        if (origin) {
            if (origin.tilemap) { origin.tilemap.origin.x = origin.tx; origin.tilemap.origin.y = origin.ty; }
            if (origin.parallax) { origin.parallax.origin.x = origin.px; origin.parallax.origin.y = origin.py; }
            origin.tilemap = null; origin.parallax = null;
            this._origin = null;
        }
    }
};

/** The screen refreshes ticked so far: work that may wait for a refresh with no update reads it. */
Graphics.refreshCount = 0;

/**
 * The frame's step in updates by the clock the picture is shown by (`performance.now`), not the frame callback's
 * timestamp. With no vsync those timestamps bunch and spread: a frame 1.1 ms after the last was stepped as if
 * 4.9 ms had passed, one 9.3 ms after as if 1.2 ms, and the place drawn between updates (FramePacing.alpha, from
 * the elapsed steps) wandered off the time it was shown at: a fast turn of the camera jittered by up to 0.4
 * degrees (owner's screen, 2026-11-07; 14% of the frames between updates). A long gap (a pause, a stall) keeps
 * the callback's own capped step. `REAL_CLOCK` false steps as before.
 */
Graphics.REAL_CLOCK = true;
Graphics.realClockDelta = function(tickerDelta) {
    const now = performance.now(), last = this._realTickAt;
    this._realTickAt = now;
    if (!this.REAL_CLOCK || !(last > 0)) return tickerDelta;
    const real = (now - last) * 60 / 1000;
    return real >= 0 && real <= 6 ? real : tickerDelta;
};

/**
 * A machine that stalls when it draws as fast as it can is held to the game's own rate.
 *
 * Games run with no vsync and no frame limit, so a screen faster than 60 Hz shows every frame it can (the owner's
 * 180 Hz desktop: 530 a second, and vsync there held 58 frames a second for two refreshes each). A machine whose
 * processor and graphics share one small budget pays for that: the Iris Xe laptop drew 137 frames a second for its
 * 60 Hz screen in the Reactor Room, the browser's graphics process and five threads flat out, and about once a second
 * an ordinary WebGL call waited 150 to 250 ms for that process (26 to 28 frames over 50 ms in 20 s, the longest 236;
 * 2026-11-11). Held near 60 by the ticker, the same 20 s had none over 31 ms, twice in turn. Those stalls also read
 * to Auto as a machine out of its depth, and took its picture to the last levels.
 *
 * Nothing is assumed from the machine's name. Frames are counted in windows of WINDOW_MS of play (not while a map is
 * being made ready, a scene changes, or the window is away): WINDOWS windows running at over FAST frames a second
 * with STALLS frames of STALL_MS or more in each, and the ticker is held to a rate that delivers the hold's rate
 * (its own count runs a little under what it is asked, so the number is trimmed by what comes out). A machine that
 * draws fast without stalling is never held.
 *
 * No machine is held under what its screen shows: the rate held is the game's 60 and a little (HOLD), or the screen's
 * refresh and a little where that is more (`screenHz`, asked of the system once as the game boots: reactor_main.js).
 * Where the refresh is known the verdict is kept with the browser profile (the machine's own), so the next session
 * starts held. Where it is not known, the hold lasts until another map opens and is judged again there, and nothing
 * is kept. `Graphics.FrameGovernor.release()` forgets it, and `enabled = false` never holds.
 */
Graphics.FrameGovernor = {
    enabled: true,
    WINDOW_MS: 4000,
    WINDOWS: 3,
    STALLS: 2,
    /**
     * A stall is a frame this long: the laptop's were 150 to 250 ms. At 50 an RTX 5070 turning its camera in the
     * Reactor Room (600 frames a second, stops of 30 to 55 ms) could be held, and the hold, asked for 70 frames a
     * second, gave it about 43 drawn frames with 24 ms between them (2026-11-14).
     */
    STALL_MS: 100,
    FAST: 75,
    HOLD: 63,
    /** The most the ticker is asked for to get HOLD out of it. */
    MOST: 96,
    /** Frames the screen's refresh is waited for before a machine is judged without it. */
    WAIT_FRAMES: 600,
    /** The frames a second Auto quality asks of a held machine (Quality.wantedPerSecond): what the hold delivers, less its wobble. */
    wanted: 57,
    held: false,
    /** The screen's refresh a second where the system said (0: not known). */
    screenHz: 0,
    _cap: 0, _loaded: false, _from: 0, _last: 0, _frames: 0, _stalls: 0, _run: 0, _map: 0, _waited: 0,
    /** The frames a second a held machine is to deliver. */
    rate() { return Math.max(this.HOLD, this.screenHz > 0 ? this.screenHz + 3 : 0); },
    key() {
        const Q = typeof Reactor3D !== "undefined" && Reactor3D.Quality;
        // (3: verdicts kept before 2026-11-14 held machines drawing hundreds of frames a second; they are not read.)
        return "rrFrameHold3:" + (Q && Q.device ? Q.device() : "");
    },
    /** Whether this frame is play to be judged: a map being made ready, a scene on its way and a window left are not. */
    judged() {
        try {
            if (typeof document !== "undefined" && (document.hidden === true || (typeof document.hasFocus === "function" && !document.hasFocus()))) return false;
            if (typeof SceneManager !== "undefined" && SceneManager.isSceneChanging && SceneManager.isSceneChanging()) return false;
            const Q = typeof Reactor3D !== "undefined" && Reactor3D.Quality;
            if (Q && typeof Q.loading === "function" && Q.loading()) return false;
        } catch (error) { return false; }
        return true;
    },
    tick(now) {
        if (!this.enabled) return;
        if (!(this.screenHz > 0) && globalThis.RPG_REACTOR_SCREEN_HZ > 0) this.screenHz = globalThis.RPG_REACTOR_SCREEN_HZ;
        if (!this._loaded) {
            // Once the renderer says what it is (the verdict is this graphics device's), and the screen's refresh is in
            // or has had its time to come.
            if (!(typeof Graphics !== "undefined" && Graphics.gpuDescription)) return;
            if (!(this.screenHz > 0) && ++this._waited < this.WAIT_FRAMES) return;
            this._loaded = true;
            try { if (this.screenHz > 0 && typeof localStorage !== "undefined" && localStorage.getItem(this.key()) === "1") this.hold(false); } catch (error) { /* no storage: found again this session */ }
        }
        // The refresh not known: a hold is this map's, and is judged again on the next.
        if (this.held && !(this.screenHz > 0) && typeof $gameMap !== "undefined" && $gameMap && typeof $gameMap.mapId === "function") {
            const map = $gameMap.mapId();
            if (this._map && map !== this._map) { this.held = false; this._cap = 0; this._run = 0; this.apply(); }
            this._map = map;
        }
        const gap = now - this._last;
        this._last = now;
        if (!(gap > 0) || gap > 1000 || !this.judged()) { this._from = now; this._frames = 0; this._stalls = 0; return; }
        if (!this._from) this._from = now - gap;
        this._frames++;
        if (gap >= this.STALL_MS) this._stalls++;
        const span = now - this._from;
        if (span < this.WINDOW_MS) return;
        const rate = this._frames * 1000 / span, stalls = this._stalls;
        this._from = now; this._frames = 0; this._stalls = 0;
        if (this.held) {
            // What the ticker delivers for what it is asked, trimmed toward HOLD.
            const want = this.rate(), most = Math.max(this.MOST, want * 1.5);
            const next = Math.max(want, Math.min(most, this._cap + Math.max(-4, Math.min(4, (want - rate) * 0.5))));
            if (Math.abs(next - this._cap) >= 0.5) { this._cap = next; this.apply(); }
            return;
        }
        // Fast is past the game's rate and past the screen's: frames nobody is shown.
        if (rate > Math.max(this.FAST, this.rate() * 1.15) && stalls >= this.STALLS) { if (++this._run >= this.WINDOWS) this.hold(this.screenHz > 0); }
        else this._run = 0;
    },
    hold(keep) {
        this.held = true;
        this._run = 0;
        if (!(this._cap >= this.rate())) this._cap = this.rate() * 1.12;
        if (typeof $gameMap !== "undefined" && $gameMap && typeof $gameMap.mapId === "function") this._map = $gameMap.mapId();
        this.apply();
        if (keep) {
            try { localStorage.setItem(this.key(), "1"); } catch (error) { /* kept for this session only */ }
            // Found just now: the levels Auto gave up for those stalls were not the picture's fault. It starts again
            // from where a machine of this kind starts, and judges the held frames.
            const Q = typeof Reactor3D !== "undefined" ? Reactor3D.Quality : null;
            if (Q && typeof Q.startFresh === "function" && Q.enabled !== false && Q.setting() === "auto") {
                const g = Q._gpu, c = Q._cpu;
                Q.startFresh(true);
                // Never to a poorer picture than it had: levels are only given back.
                if (Q._gpu > g || Q._cpu > c) { Q._gpu = Math.min(Q._gpu, g); Q._cpu = Math.min(Q._cpu, c); Q._taken = []; for (let i = 0; i < Q._gpu; i++) Q._taken.push("gpu"); for (let i = 0; i < Q._cpu; i++) Q._taken.push("cpu"); Q.keep(); }
                Q._stalls = 0; Q.clearWindow(); Q.rest();
            }
        }
    },
    /** As fast as the machine draws again, and the verdict forgotten. */
    release() {
        this.held = false; this._cap = 0; this._run = 0;
        this.apply();
        try { localStorage.removeItem(this.key()); } catch (error) { /* nothing kept */ }
    },
    apply() {
        const ticker = typeof Graphics !== "undefined" && Graphics._app ? Graphics._app.ticker : null;
        if (ticker) ticker.maxFPS = this.held ? this._cap : 0;
    }
};

/**
 * A game draws as many frames a second as the monitor its window is on can show, and no more.
 *
 * With no vsync and no limit a strong card draws every frame it can: 600 a second in the Demo's first room on an
 * RTX 5070 for a monitor that shows 180, the card full the whole time for frames nobody sees (owner, 2026-11-14).
 * This is not vsync (which held 58 frames a second for two refreshes each on that desktop): nothing waits for the
 * monitor. A tick that comes before the next frame's time does nothing at all, updates included (the game's clock
 * is the real one, so the tick that runs makes the updates owed, as with GpuPace); frames are begun on an even
 * schedule, one every 1000 / refresh ms, each from the time the last was due and not from when it happened to
 * start, so one late frame does not push the rest.
 *
 * The rate is the refresh of the monitor the window is on, asked of the system (reactor_main.js:
 * `RPG_REACTOR_SCREEN_HZ`, and again when the window has moved); nothing is assumed where the system will not
 * say, and the game runs unlimited there as it always did. Options › Frame Rate (`ConfigManager.frameLimit`)
 * chooses Monitor (the default) or Unlimited.
 *
 * F2 goes on showing what the machine makes of the game, not the limit: while the limit is met, the frames a
 * second the frame's own work would allow (`capable`: the main thread's time to draw a frame with the updates'
 * time taken off the second, or the graphics card's time for a frame, whichever allows fewer); as soon as fewer
 * frames come than the monitor shows, the frames that came.
 *
 * A project with V-Sync on (Database > System 2 > Advanced Settings, on by default since 2026-11-17; its manifest
 * then carries no `--disable-gpu-vsync`) is held to the monitor by the browser itself, each frame shown whole (no tearing). The
 * limit's own clock then stands aside (`vsync()`): two clocks for one monitor would drop the frames that fall
 * between them. The rate, and what F2 shows, stay as above; Options offers no Frame Rate there.
 */
Graphics.FrameLimit = {
    enabled: true,
    /** How often (ms) the window's place is looked at for a move to another monitor, and the least between two askings. */
    LOOK_MS: 1000, ASK_MS: 3000,
    /** The share of the monitor's rate at which the limit counts as met. */
    MET: 0.9,
    /** Ticks left alone because their frame was not due, since the game began. */
    skipped: 0,
    /** The frames a second the frame's own work would allow (0: not measured yet). */
    capable: 0,
    _next: 0, _looked: 0, _asked: 0, _place: "", _from: 0, _update: 0, _draw: 0, _draws: 0,
    on() { return this.enabled && (this.vsync() || !(typeof ConfigManager !== "undefined" && ConfigManager.frameLimit === false)); },
    /** Whether the browser itself holds frames to the monitor: NW.js started without the no-vsync switch. */
    vsync() {
        if (this._vsync === undefined) {
            let on = false;
            try {
                if (typeof nw === "object" && nw && nw.App) on = !/--disable-gpu-vsync\b/.test(String((nw.App.manifest || {})["chromium-args"] || "") + " " + (nw.App.fullArgv || []).join(" "));
            } catch (error) { on = false; }
            this._vsync = on;
        }
        return this._vsync;
    },
    /** The monitor's refresh a second where the system said, else 0. */
    hz() { const hz = Number(globalThis.RPG_REACTOR_SCREEN_HZ); return hz >= 24 && hz <= 1000 ? hz : 0; },
    /** The frames a second the game is held to now; 0 unlimited. */
    rate() { return this.on() ? this.hz() : 0; },
    /** Whether this tick's frame is not due yet. Nothing is spent: a tick that is due and then not begun (GpuPace) is due still. */
    wait(now) {
        this.look(now);
        if (!(this.rate() > 0) || this.vsync()) { this._next = 0; return false; }
        if (this._next > 0 && now < this._next) { this.skipped++; if (typeof Graphics !== "undefined" && Graphics._fpsCounter) Graphics._fpsCounter.duration = 0; this.arm(); return true; }
        return false;
    },
    /** A frame is begun now: when the next is due. */
    begun(now) {
        const rate = this.rate();
        if (!(rate > 0) || this.vsync()) return;
        const period = 1000 / rate;
        // The first frame, or one long overdue (a stop, the window away): the schedule starts from here.
        if (!(this._next > 0) || now - this._next > period * 4) this._next = now + period;
        else { this._next += period; if (this._next <= now) this._next = now + period; }
        this.arm();
    },
    /**
     * The limit's own clock. The browser calls the game back when it has drawn: a tick that draws nothing is not
     * followed by another until the browser's own next frame, so frames begun only on its ticks came about 22 ms
     * apart for a limit of 180 a second (measured on the RTX 5070, 2026-11-14; the same was behind the uneven
     * frames of FrameGovernor's hold). So the frame that is due is begun from a clock of the limit's own: a timeout
     * to within NEAR_MS of its time where that is over HOP_MS away (timeouts come a millisecond or more late), then
     * message hops, which come back at once, until it is due; then the ticker is run. Measured at 180 a second:
     * frames begun 3.1 to 7.9 ms apart for 5.56 (1st to 99th in a hundred), the longest 10. Hops alone the whole
     * way were worse (1.9 to 10.8, the longest 31): they crowd out the browser's own work. The ticker's own ticks
     * still come, and find the frame begun or not yet due.
     */
    NEAR_MS: 1.0, HOP_MS: 1.5,
    _armed: false, _channel: null, _hopTo: null,
    arm() {
        if (this._armed || !(this._next > 0) || typeof setTimeout !== "function") return;
        this._armed = true;
        const fire = () => {
            if (!(this.rate() > 0) || !(this._next > 0)) { this._armed = false; return; }
            const left = this._next - performance.now();
            if (left > this.HOP_MS) { setTimeout(fire, left - this.NEAR_MS); return; }
            if (left > 0.05 && this.hop(fire)) return;
            this._armed = false;
            this.run();
        };
        fire();
    },
    hop(then) {
        if (typeof MessageChannel !== "function") return false;
        if (!this._channel) {
            this._channel = new MessageChannel();
            this._channel.port1.onmessage = () => { const to = this._hopTo; this._hopTo = null; if (to) to(); };
        }
        this._hopTo = then;
        this._channel.port2.postMessage(0);
        return true;
    },
    /** The ticker run now, as its own tick runs it: the frame that is due is begun (Graphics._onTick). */
    run() {
        const ticker = typeof Graphics !== "undefined" && Graphics._app ? Graphics._app.ticker : null;
        if (!ticker || ticker.started === false || typeof ticker.update !== "function") return;
        if (typeof document !== "undefined" && document.hidden === true) return;
        try { ticker.update(performance.now()); } catch (error) { console.warn("Graphics.FrameLimit: the frame begun by the limit's clock threw", error); }
    },
    /**
     * Whether the limit is what paces this machine: it is on, and the frame's own work would allow more frames
     * than the monitor shows (by SPARE). Such a machine's card is never handed frames faster than it finishes
     * them, so nothing else paces it (GpuPace.armed).
     */
    SPARE: 1.1,
    spare() {
        const rate = this.rate();
        return rate > 0 && this.capable >= rate * this.SPARE;
    },
    /** The window moved or changed size: the monitor it is on is asked for again (its refresh may be another). */
    look(now) {
        if (now - this._looked < this.LOOK_MS) return;
        this._looked = now;
        if (typeof window === "undefined" || typeof globalThis.RPG_REACTOR_ASK_SCREEN !== "function") return;
        const place = [window.screenX, window.screenY, window.outerWidth, window.outerHeight].join(",");
        if (place === this._place) return;
        if (this._place && now - this._asked >= this.ASK_MS) { this._asked = now; try { globalThis.RPG_REACTOR_ASK_SCREEN(); } catch (error) { /* stays as it was */ } this._place = place; }
        else if (!this._place) this._place = place;
    },
    /** A tick's work: the ms its updates took and, where it drew, the ms the drawing took. */
    note(now, updateMs, drawMs, drew) {
        if (!this._from) this._from = now;
        this._update += updateMs;
        if (drew) { this._draw += drawMs; this._draws++; }
        const span = now - this._from;
        if (span < 500) return;
        if (this._draws >= 4 && this._draw > 0) {
            // What the main thread could draw in a second once the second's updates are made...
            const each = this._draw / this._draws, updates = Math.min(900, this._update * 1000 / span);
            let capable = (1000 - updates) / each;
            // ...and what the graphics card could, by its own clock for a frame (Reactor3D.Quality.GpuClock).
            const clock = typeof Reactor3D !== "undefined" && Reactor3D.Quality && Reactor3D.Quality.GpuClock ? Reactor3D.Quality.GpuClock.recent : 0;
            if (clock > 0) capable = Math.min(capable, 1000 / clock);
            this.capable = this.capable > 0 ? this.capable * 0.6 + capable * 0.4 : capable;
        }
        this._from = now; this._update = 0; this._draw = 0; this._draws = 0;
    },
    /** The frames a second F2 shows for `delivered` frames a second that came: see above. */
    shown(delivered) {
        const rate = this.rate();
        if (!(rate > 0) || !(delivered >= rate * this.MET) || !(this.capable > 0)) return delivered;
        return Math.max(delivered, this.capable);
    }
};

/**
 * No frame is begun while the graphics card still owes two.
 *
 * With no vsync and no frame limit nothing paces a game but the machine. Where the processor is what a frame waits
 * for, that is as it should be. Where the graphics card is, the game hands it frames faster than it finishes them,
 * the browser lets the commands pile up, and about once a second everything stops while the backlog is shown: in a
 * browser trace of the Iris Xe laptop (2026-11-11, OpenGL, the Reactor Room before its distance levels were made) the
 * graphics process spent 570 to 830 ms of every second inside one `SwapBuffers`, and the game's thread that long
 * waiting for room in its command buffer (`WaitForAvailableEntries`); drawing 137 frames a second in the settled
 * room, the same for 150 to 250 ms. Every map's first half minute ran like that, and so did any view the card could
 * not keep up with.
 *
 * A marker (a WebGL sync object) is left after each frame's drawing. A tick that finds MOST markers the card has not
 * reached yet does nothing at all, updates included: the game's clock is the real one, so the next tick that runs
 * makes the updates owed. A card that keeps up has reached every marker by the next tick, and nothing ever waits.
 * A marker never reached (a lost context) is given up after GIVE_UP_MS. `enabled = false`: as before.
 *
 * With two frames allowed in flight they are begun in pairs, about 10 ms apart and then 25 (half the gaps over one
 * and a half times the middle one, at 63 frames a second in the Reactor Room). `EVEN` holds each frame back to that
 * share of the pace frames have lately been begun at; at 0.6, 0.75 and 0.92 alike the game settled into one frame at
 * a time, evenly, at 42 a second (a marker is only seen reached as the next frame is sent). It is off (0): a third
 * more frames in uneven pairs, with no frame over 33 ms either way.
 *
 * Only on a machine that shows the trouble (`armed`, runtime 20261111.17). A marker and its flush after every frame
 * is not free where frames come by the thousand: on an RTX 5070 the Demo's first room ran 176 to 185 frames a second
 * with every frame marked and 1,070 to 1,230 with none (turn about in one session, 2026-11-11), and that card never
 * owes a frame. So frames are marked, and ticks made to wait, only while frames come slower than UNDER_MS apart
 * (under 100 a second: a machine near what it can do, where a marker costs nothing that shows), or for ARM_MS after
 * STALLS stops of STALL_MS or more inside STALL_WINDOW of play (the backlog shown at once, as on the Iris Xe drawing
 * 137 a second); each time the stops come back the hold is twice as long, up to ARM_MOST. Paced, frames come as fast
 * as the card finishes them, so a held machine whose frames then come under FAST_MS apart for a second is let go: its
 * stops were something else (a map arriving). A fast machine pays for nothing; one that stalls is paced within seconds.
 */
Graphics.GpuPace = {
    enabled: true,
    /** Frames the card may still owe when another is begun. */
    MOST: 2,
    GIVE_UP_MS: 400,
    /** The share of the going time between frames that must have passed since the last frame was begun. */
    EVEN: 0,
    /** Optional frame-spacing share under WebGPU (0 disables spacing so _period cannot feedback-lock to half refresh). */
    WGPU_EVEN: 0,
    /** Ticks that did nothing, and frames marked, since the game began (for whoever measures). */
    waited: 0, marked: 0,
    /** Frames further apart than this are paced; closer, only after stops (see above). */
    UNDER_MS: 10,
    /** Paced frames closer than this for a second let a hold after stops go (125 a second: twice what any paced machine short of its card delivers; a 5070 with every frame marked makes 176 to 185). */
    LET_GO_MS: 8,
    STALL_MS: 100, STALLS: 2, STALL_WINDOW: 4000, ARM_MS: 30000, ARM_MOST: 600000,
    _gl: null, _pending: [], _wgpuDev: null, _wgpuPending: 0, _since: 0, _period: 0, _begunAt: 0, _stalls: [], _armedUntil: 0, _armFor: 0, _rate: 0, _rateHeld: false, _secStart: 0, _secCount: 0,
    /** A frame is begun now: the pace they come at, smoothed (a pause is not a pace), and the stops between them. */
    begun(now) {
        const gap = now - this._begunAt;
        if (this._begunAt > 0 && gap > 0 && gap < 250) this._period = this._period > 0 ? this._period * 0.85 + gap * 0.15 : gap;
        // A stop in play (not a map being made ready, a scene on its way or the window left: FrameGovernor.judged).
        // A stop is STALL_MS or more: the backlog shown at once was 150 to 250 ms on the Iris Xe. At 50 ms an RTX
        // 5070 turning its camera in the Reactor Room at 600 a second (stops of 30 to 55 ms, a few a second) was
        // paced for 30 seconds at about 180 in uneven pairs (a frame of 23 ms forty times a second), could not
        // reach the 200 a second that let a paced machine go, and was paced twice as long at the next pair
        // (owner, 2026-11-14: "FPS remains relatively high, but dips down into the 100's", the whole scene
        // choppy as the camera turns). 100 since, and a paced machine is let go at LET_GO_MS (below).
        if (this._begunAt > 0 && gap >= this.STALL_MS && gap < 2000 && this.judged()) {
            const stalls = this._stalls;
            stalls.push(now);
            while (stalls.length && now - stalls[0] > this.STALL_WINDOW) stalls.shift();
            if (stalls.length >= this.STALLS && now >= this._armedUntil) {
                this._secHeld = false; this._rateHeld = false;
                // Back after a hold: held twice as long this time. Calm for a minute since: from the start again.
                this._armFor = this._armFor > 0 && now - this._armedUntil < 60000 ? Math.min(this.ARM_MOST, this._armFor * 2) : this.ARM_MS;
                this._armedUntil = now + this._armFor;
                stalls.length = 0;
            }
        }
        this._begunAt = now;
        // Frames begun in the last whole second, and whether that second was spent held after stops.
        this._secCount++;
        if (now - this._secStart >= 1000) { this._rate = this._secStart > 0 ? this._secCount * 1000 / (now - this._secStart) : 0; this._rateHeld = this._secHeld === true; this._secStart = now; this._secCount = 0; this._secHeld = now < this._armedUntil; }
    },
    judged() {
        const governor = typeof Graphics !== "undefined" ? Graphics.FrameGovernor : null;
        try { return !governor || typeof governor.judged !== "function" || governor.judged() !== false; } catch (error) { return true; }
    },
    /** A 3D world drawn in the last frame, or within this time, is what the card works on; else it is PIXI's own frames. */
    WGPU_DRAWN_MS: 1000,
    /**
     * Active WebGPU GPUDevice while the 3D viewport draws on it; null under WebGL2, and where nothing is drawn in 3D
     * (a flat map, a Classic battle, a menu). The title screen makes the device ready in every project
     * (Reactor3D.ShaderPrewarm); an idle one has always finished, so its queue said nothing of the frames PIXI draws
     * on WebGL and a flat game was never held back for a card that is behind.
     */
    wgpuDevice() {
        const R = typeof Reactor3D !== "undefined" ? Reactor3D : null;
        const dev = R && R.isWebGPU && R.isWebGPU() && R.WebGPU && R.WebGPU._preinit && !R.WebGPU._deviceLost
            && (R.WebGPU._drawnAt >= this._begunAt || performance.now() - R.WebGPU._drawnAt < this.WGPU_DRAWN_MS)
            ? R.WebGPU._preinit.device : null;
        if (!dev || !dev.queue || typeof dev.queue.onSubmittedWorkDone !== "function") return null;
        if (dev !== this._wgpuDev) { this._wgpuDev = dev; this._wgpuPending = 0; this._since = 0; }
        return dev;
    },
    /** Whether frames are marked and waited for now: this machine is near what it can do, or it has been stopping. */
    armed(now) {
        if (!this.enabled) return false;
        // Held to its monitor's refresh with work to spare (Graphics.FrameLimit.spare), a machine is never handed
        // frames faster than its card finishes them: the limit paces it, and marking its frames as well gave an
        // RTX 5070 held to 180 about 52 frames a second, 22 ms apart (a marker is looked for only on a tick the
        // limit lets through; 2026-11-14). A 60 Hz monitor's 16.7 ms is also over UNDER_MS on any machine.
        // Under WebGPU, if a weak GPU falls behind 60 Hz (_period >= 20 ms) or recently stalled, allow async
        // onSubmittedWorkDone() pacing even under vsync so Dawn's D3D12 command queue cannot back up into 500-3800 ms stalls.
        const fl = typeof Graphics !== "undefined" ? Graphics.FrameLimit : null;
        const wgpu = !!this.wgpuDevice();
        if (fl && fl.spare && fl.spare()) return false;
        if (fl && fl.vsync && fl.vsync() && !(wgpu && (this._period >= 20 || now < this._armedUntil))) return false;
        if (now < this._armedUntil) {
            // Paced, frames come as fast as the card finishes them: one that finishes over 200 a second for a
            // second running was not what stopped (a fast machine's stops as a map arrives), and is let go.
            // (Counted over a whole second: paced frames come in uneven pairs, and the smoothed gap swings with them.)
            if (this._rateHeld && this._rate >= 1000 / this.LET_GO_MS) { this._armedUntil = 0; this._armFor = 0; }
            if (now < this._armedUntil) return true;
        }
        // Skip WebGL2 fenceSync+flush while a map is still loading/warming, or when the GPU itself is fast (CPU-bound frames under 100 FPS): pacing a fast GPU only adds IPC stalls.
        // Under WebGPU, onSubmittedWorkDone() is 100% async (zero IPC flush stall), so keep pacing active during background
        // GeometryDetail worker jobs and only stand aside while Arrival.pacing is actively warming behind a dark screen.
        if (this.CPU_BOUND_SKIP !== false && typeof Reactor3D !== "undefined" && Reactor3D.Quality) {
            if (wgpu) {
                if (Reactor3D.Arrival && Reactor3D.Arrival.pacing) return false;
            } else {
                if (Reactor3D.Quality.loading && Reactor3D.Quality.loading()) return false;
                const clock = Reactor3D.Quality.GpuClock;
                if (clock) {
                    const gpuMs = clock.recent;
                    if (gpuMs > 0 && gpuMs < this.UNDER_MS * 0.7) return false;
                }
            }
        }
        // Under WebGPU on weak integrated GPUs, onSubmittedWorkDone() is 100% async (zero CPU/IPC cost) and must stay
        // armed so brief fast frames cannot disarm pacing and let Dawn queue 200+ frames into a 4-8 s drain freeze.
        if (wgpu && typeof Reactor3D !== "undefined" && Reactor3D.isWeakGpu && Reactor3D.isWeakGpu()) return true;
        // (Nothing known of its pace yet: paced, as a slow machine's first frames are.)
        return !(this._period > 0) || this._period >= this.UNDER_MS;
    },
    context() {
        const renderer = typeof Graphics !== "undefined" && Graphics._app ? Graphics._app.renderer : null;
        const gl = renderer && renderer.gl;
        if (!gl || typeof gl.fenceSync !== "function") return null;
        if (gl !== this._gl) { this._gl = gl; this._pending.length = 0; this._since = 0; }
        return gl;
    },
    /** Whether this tick should do nothing: the card has not reached the marker MOST frames back. */
    behind(now) {
        if (!this.enabled) return false;
        const wgpuDev = this.wgpuDevice();
        if (wgpuDev) {
            if (!this.armed(now)) {
                this._since = 0;
                this.begun(now);
                return false;
            }
            if (this._wgpuPending < this.MOST) {
                this._since = 0;
                const even = this.WGPU_EVEN > 0 ? this.WGPU_EVEN : this.EVEN;
                if (this._wgpuPending > 0 && even > 0 && this._period >= 12 && this._begunAt > 0 && now - this._begunAt < this._period * even) {
                    this.waited++;
                    if (typeof Graphics !== "undefined" && Graphics._fpsCounter) Graphics._fpsCounter.duration = 0;
                    return true;
                }
                this.begun(now);
                return false;
            }
            if (!this._since) this._since = now;
            if (now - this._since > this.GIVE_UP_MS) {
                this._wgpuPending = 0; this._since = 0; this.begun(now);
                return false;
            }
            this.waited++;
            if (typeof Graphics !== "undefined" && Graphics._fpsCounter) Graphics._fpsCounter.duration = 0;
            return true;
        }
        const pending = this._pending;
        if (!this.armed(now)) {
            // Not paced: the markers still out are let go, and nothing waits.
            if (pending.length) { const gl = this._gl; for (const sync of pending) { try { gl.deleteSync(sync); } catch (error) { /* gone with its context */ } } pending.length = 0; this._since = 0; }
            this.begun(now);
            return false;
        }
        if (!pending.length) { this.begun(now); return false; }
        const gl = this.context();
        if (!gl || (typeof gl.isContextLost === "function" && gl.isContextLost())) { pending.length = 0; return false; }
        try {
            while (pending.length && gl.getSyncParameter(pending[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(pending.shift());
        } catch (error) { pending.length = 0; return false; }
        if (pending.length < this.MOST) {
            this._since = 0;
            // Still owed a frame: the next keeps the going pace, so frames are begun evenly and not in pairs.
            if (pending.length > 0 && this.EVEN > 0 && this._period > 0 && this._begunAt > 0 && now - this._begunAt < this._period * this.EVEN) { this.waited++; if (typeof Graphics !== "undefined" && Graphics._fpsCounter) Graphics._fpsCounter.duration = 0; return true; }
            this.begun(now);
            return false;
        }
        if (!this._since) this._since = now;
        // Never reached: not a card that is behind, a marker that is lost.
        if (now - this._since > this.GIVE_UP_MS) {
            for (const sync of pending) { try { gl.deleteSync(sync); } catch (error) { /* gone with its context */ } }
            pending.length = 0; this._since = 0; this.begun(now);
            return false;
        }
        this.waited++;
        if (typeof Graphics !== "undefined" && Graphics._fpsCounter) Graphics._fpsCounter.duration = 0;
        return true;
    },
    /** A frame's drawing has been handed over: its marker. */
    mark() {
        // (By the clock of the tick this frame was begun in: `behind` runs first.)
        if (!this.enabled || !this.armed(this._begunAt)) return;
        const wgpuDev = this.wgpuDevice();
        if (wgpuDev) {
            if (this._wgpuPending > 8) return;
            this._wgpuPending++;
            this.marked++;
            try {
                wgpuDev.queue.onSubmittedWorkDone().then(() => {
                    if (this._wgpuDev === wgpuDev && this._wgpuPending > 0) this._wgpuPending--;
                }, () => {
                    if (this._wgpuDev === wgpuDev) this._wgpuPending = 0;
                });
            } catch (error) {
                if (this._wgpuDev === wgpuDev && this._wgpuPending > 0) this._wgpuPending--;
            }
            return;
        }
        const gl = this.context();
        if (!gl || this._pending.length > 8) return;
        try {
            const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            if (sync) { this._pending.push(sync); this.marked++; gl.flush(); }
        } catch (error) { /* no markers on this context: nothing is paced */ }
    }
};

Graphics._onTick = function(deltaTime) {
    // The next frame is not due yet: the monitor would not show this one (FrameLimit).
    if (this.FrameLimit.wait(performance.now())) return;
    // The graphics card still owes two frames: this tick is left to it (GpuPace).
    if (this.GpuPace.behind(performance.now())) return;
    this.FrameLimit.begun(performance.now());
    const prof = ReactorProfiler._active ? ReactorProfiler : null;
    if (prof) prof.frameBegin();
    this._fpsCounter.startTick();
    const worldBefore = this.worldFrameCount || 0;
    let composited = false;
    // Counts the screen's refreshes (a refresh may hold no update, or several).
    this.refreshCount++;
    // The quality levels watch what each frame of a 3D map costs (reactor_3d.js, `Reactor3D.Quality`).
    const quality = typeof Reactor3D !== "undefined" && Reactor3D.Quality ? Reactor3D.Quality : null;
    if (quality) quality.tickBegin(performance.now());
    const pacing = this.FramePacing;
    pacing.begin(performance.now());
    // Resource watchdogs, driven from the runtime's own heartbeat so they
    // work no matter which manager/prototype methods plugins replace.
    // Throttled to ~1Hz.
    const nowWd = performance.now();
    if (!this._lastWatchdogSweep || nowWd - this._lastWatchdogSweep >= 1000) {
        this._lastWatchdogSweep = nowWd;
        try {
            if (window.Bitmap && Bitmap._sweepStalledLoads) Bitmap._sweepStalledLoads();
            if (window.WebAudio && WebAudio._sweepStalledLoads) WebAudio._sweepStalledLoads();
            if (window.DataManager && DataManager._checkStalledDataFiles) DataManager._checkStalledDataFiles();
        } catch (e) {
            console.warn("Graphics._onTick: watchdog sweep threw", e);
        }
    }
    let updates, updateMs = 0, drawMs = 0;
    if (this._tickHandler) {
        // v5/v6/v7: callback receives delta as a number.
        // v8: callback receives the Ticker instance; extract its deltaTime.
        const dt = this.realClockDelta(
            typeof deltaTime === "number"
                ? deltaTime
                : (deltaTime && typeof deltaTime.deltaTime === "number"
                    ? deltaTime.deltaTime
                    : 1));
        const tUpdate = performance.now();
        updates = this._tickHandler(dt);
        // Send any batched canvas->GPU uploads now that the frame's drawing is
        // done. pixi_compat also flushes from render(), but plugins that do
        // their own GL work outside a PIXI render pass (LeTBS/MOG popups,
        // Effekseer) would otherwise sample a texture whose pixels had not
        // been uploaded yet.
        if (window.PIXI && PIXI.__reactorFlushTextureUploads) {
            PIXI.__reactorFlushTextureUploads();
        }
        updateMs = performance.now() - tUpdate;
        if (prof) prof.phase("update", updateMs);
    }
    // Draw intermediate map poses on available refreshes between game updates.
    const paced = pacing.decide(updates);
    try {
        if (this._canRender() && (paced === pacing.DRAW || (paced !== pacing.SKIP && this._frameChanged(updates))
            || (paced === pacing.SKIP && this._mustComposite()))) {
            const tRender = performance.now();
            const fightActive = !!(typeof $gameFight !== "undefined" && $gameFight && $gameFight.isActive && $gameFight.isActive());
            if (paced === pacing.DRAW) {
                pacing.draw();
                if (fightActive && typeof ReactorFight !== "undefined" && typeof ReactorFight.refreshScreenOverlays === "function") {
                    const ssFp = pacing.spriteset();
                    if (ssFp) ReactorFight.refreshScreenOverlays(ssFp);
                }
            }
            // On direct WebGPU compositing, intermediate FramePacing.DRAW refreshes only ease the 3D world canvas
            // (#reactor3dCanvas); when no 2D sprites moved and no 2D redraw was requested, skip the redundant
            // 1920x1080 PixiJS WebGL2 clear/composite pass (browser keeps existing 2D HUD overlay untouched).
            const isDirectWgpu = typeof Reactor3D !== "undefined" && Reactor3D.isWebGPU && Reactor3D.isWebGPU()
                && Reactor3D.WebGPU && !!Reactor3D.WebGPU._directOwner;
            let skipIdle2DPixi = false;
            if (isDirectWgpu && updates && !fightActive && !this._mustComposite() && (this.frameCount % 6) !== 0
                && typeof SceneManager !== "undefined" && typeof Scene_Map !== "undefined"
                && SceneManager._scene instanceof Scene_Map) {
                const sc = SceneManager._scene;
                const scr = typeof $gameScreen !== "undefined" ? $gameScreen : null;
                const msg = typeof $gameMessage !== "undefined" ? $gameMessage : null;
                const p = typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
                const idleUi = !(sc._fadeDuration > 0)
                    && !(sc._mapNameWindow && sc._mapNameWindow.contentsOpacity > 0)
                    && !(sc._messageWindow && (sc._messageWindow.isOpen() || sc._messageWindow.isOpening() || sc._messageWindow.isClosing()))
                    && !(msg && msg.isBusy && msg.isBusy())
                    && !(p && (p._rrFree || p._rrDrive || p._rrRide))
                    && !(scr && (scr._fadeInDuration > 0 || scr._fadeOutDuration > 0 || scr._flashDuration > 0
                        || scr._shakeDuration > 0 || scr._weatherPower > 0
                        || (scr._pictures && scr._pictures.some(pic => !!pic))))
                    && !(sc._spriteset && sc._spriteset._animationSprites && sc._spriteset._animationSprites.length > 0)
                    && !(sc._spriteset && sc._spriteset._balloonSprites && sc._spriteset._balloonSprites.length > 0);
                if (idleUi) {
                    // Only skip when every character sprite on the 3D map is hidden/model-drawn (no 2D billboards on PIXI)
                    const cs = sc._spriteset && sc._spriteset._characterSprites;
                    let any2d = false;
                    if (cs) for (let ci = 0, cn = cs.length; ci < cn; ci++) {
                        const sp = cs[ci];
                        if (sp && sp.visible && !sp._rrDrawnByModel) { any2d = true; break; }
                    }
                    // And only when the stage would draw the same picture again: fog drifts, a video plays, and a
                    // plugin's display moves while the map and its characters stand still.
                    if (!any2d && this._stageStill() && Reactor3D.WebGPU.Stage.still()) skipIdle2DPixi = true;
                }
            }
            const skipUnchangedPixi = isDirectWgpu && !fightActive && (
                (!updates && paced === pacing.DRAW && pacing._spriteCount === 0 && pacing._animCount === 0 && !this._mustComposite())
                || skipIdle2DPixi
            );
            if (skipUnchangedPixi) {
                for (const hook of this._reactorBeforeRender) {
                    try { hook(); } catch (e) { console.warn("Graphics._onTick: a before-render hook threw", e); }
                }
                composited = true;
                this.GpuPace.mark();
                drawMs = performance.now() - tRender;
                if (prof) prof.phase("render", drawMs);
            } else {
                // Draws from here to the composite are its own (Graphics._frameChanged).
                this._compositing = true;
                try {
                    for (const hook of this._reactorBeforeRender) {
                        try { hook(); } catch (e) { console.warn("Graphics._onTick: a before-render hook threw", e); }
                    }
                    this._app.render();
                    composited = true;
                } finally { this._compositing = false; }
                this._noteComposite();
                this.GpuPace.mark();
                drawMs = performance.now() - tRender;
                if (prof) prof.phase("render", drawMs);
                // v8: Sprite_Animation._render runs via the onRender bridge, which v8
                // invokes BEFORE the actual GPU draws happen. Effekseer's draws would
                // therefore be overwritten by v8's subsequent rendering. Instead, on
                // v8, Sprite_Animation._render registers the instance in a class-level
                // queue and we flush that queue here -- AFTER v8's render() returns --
                // so Effekseer draws on top of the rendered scene.
                if (window.Sprite_Animation &&
                    typeof window.Sprite_Animation.renderActive === "function") {
                    try {
                        window.Sprite_Animation.renderActive(this._app.renderer);
                    } catch (e) {
                        console.warn("Graphics._onTick: renderActive threw", e);
                    }
                }
            }
        }
    } finally {
        if (paced === pacing.DRAW) pacing.restore();
    }
    const world = pacing.spriteset()?._reactor3d;
    this._fpsCounter.endTick(composited && (!world || (this.worldFrameCount || 0) !== worldBefore));
    if (quality) quality.tickEnd(performance.now());
    // What this tick's work came to, for the frames a second F2 shows under the limit (FrameLimit).
    this.FrameLimit.note(performance.now(), updateMs, drawMs, composited);
    // A machine that stalls drawing as fast as it can is held to the game's rate (FrameGovernor).
    this.FrameGovernor.tick(performance.now());
    if (prof) prof.frameEnd();
};

/** A composite owed whatever the pacing says: the first, a new stage, or one asked for. */
Graphics._mustComposite = function() {
    const last = this._lastComposite;
    return !last || this._redrawWanted || last.stage !== this._app.stage;
};

//-----------------------------------------------------------------------------
/**
 * The in-game frame profiler (F10 to start/stop). While recording it times
 * each frame's phases and keeps a detailed record of every frame over
 * `frameThreshold` ms, plus between-frame stalls over `gapThreshold` ms
 * (main-thread work outside the game loop: GC, plugin timers, decodes).
 * Stopping writes `save/reactor-profile.json` and logs a console summary.
 * Costs nothing until first activated.
 *
 * @namespace
 */
function ReactorProfiler() {
    throw new Error("This is a static class");
}

ReactorProfiler._active = false;
ReactorProfiler._installed = false;
ReactorProfiler._spikes = [];
ReactorProfiler.frameThreshold = 20;
ReactorProfiler.gapThreshold = 30;

ReactorProfiler.toggle = function() {
    if (this._active) {
        this.stop();
    } else {
        this.start();
    }
};

ReactorProfiler.start = function() {
    if (!this._installed) {
        this._install();
    }
    this._t0 = performance.now();
    this._lastFrameEnd = 0;
    this._lastHeap = 0;
    this._frames = 0;
    this._sumMs = 0;
    this._worst = 0;
    this._spikes = [];
    this._acc = {};
    this._hits = {};
    // Every frame, not only the spikes: how long frames took from one to the next (what the screen shows), how
    // much of that was the game's own work, and how much was waiting outside it (the browser, the GPU, Windows).
    this._hist = { interval: {}, work: {}, wait: {} };
    this._presentedAtStart = Graphics._fpsCounter ? Graphics._fpsCounter._presentedTotal || 0 : 0;
    this._pacedFrames = 0;
    this._active = true;
    console.info(
        "[ReactorProfiler] Recording frame timings... " +
            "press F10 again to stop and save the report."
    );
};

ReactorProfiler.stop = function() {
    this._active = false;
    return this.dump();
};

ReactorProfiler.frameBegin = function() {
    this._acc = {};
    this._hits = {};
    this._frameStart = performance.now();
};

ReactorProfiler.phase = function(name, ms) {
    this._acc[name] = (this._acc[name] || 0) + ms;
};

ReactorProfiler.frameEnd = function() {
    const now = performance.now();
    const total = now - this._frameStart;
    const gap = this._lastFrameEnd ? this._frameStart - this._lastFrameEnd : 0;
    this._lastFrameEnd = now;
    this._frames++;
    this._sumMs += total;
    if (total > this._worst) this._worst = total;
    const heap = performance.memory ? performance.memory.usedJSHeapSize : 0;
    const heapDelta = this._lastHeap ? heap - this._lastHeap : 0;
    this._lastHeap = heap;
    const bucket = ms => ms < 7.5 ? "<7.5" : ms < 9 ? "7.5-9" : ms < 14.5 ? "9-14.5" : ms < 21.5 ? "14.5-21.5" : ms < 34 ? "21.5-34" : ms < 50 ? "34-50" : ">50";
    if (this._hist) {
        const h = this._hist, interval = total + gap;
        if (gap > 0) h.interval[bucket(interval)] = (h.interval[bucket(interval)] || 0) + 1;
        h.work[bucket(total)] = (h.work[bucket(total)] || 0) + 1;
        if (gap > 0) h.wait[bucket(gap)] = (h.wait[bucket(gap)] || 0) + 1;
        if (Graphics.FramePacing && Graphics.FramePacing._paced) this._pacedFrames++;
    }
    const isSpike = total > this.frameThreshold || gap > this.gapThreshold;
    if (isSpike && this._spikes.length < 400) {
        const phases = {};
        for (const key in this._acc) {
            phases[key] = Math.round(this._acc[key] * 10) / 10;
        }
        const record = {
            at: Math.round(now - this._t0) / 1000,
            totalMs: Math.round(total * 10) / 10,
            gapMs: Math.round(gap * 10) / 10,
            phases: phases,
            counts: Object.assign({}, this._hits),
            heapMB: Math.round(heap / 104857.6) / 10,
            heapDeltaMB: Math.round(heapDelta / 104857.6) / 10
        };
        try {
            const scene = SceneManager._scene;
            record.scene = scene ? scene.constructor.name : "";
            if (window.$gameMap && window.$gamePlayer && scene &&
                window.Scene_Map && scene instanceof Scene_Map) {
                record.mapId = $gameMap.mapId();
                record.playerX = $gamePlayer.x;
                record.playerY = $gamePlayer.y;
            }
            const sset = scene && scene._spriteset;
            if (sset && sset._animationSprites) {
                record.animSprites = sset._animationSprites.length;
            }
        } catch (e) { /* scene info is best-effort */ }
        this._spikes.push(record);
    }
};

// Wraps hot methods so their time accumulates into a named phase while the
// profiler is active. Installed lazily on first F10, so plugin replacements
// of these methods are what actually get timed.
ReactorProfiler._wrap = function(proto, method, phaseName) {
    if (!proto || typeof proto[method] !== "function") return;
    const original = proto[method];
    const profiler = this;
    proto[method] = function() {
        if (!profiler._active) {
            return original.apply(this, arguments);
        }
        const t = performance.now();
        try {
            return original.apply(this, arguments);
        } finally {
            const ms = performance.now() - t;
            profiler._acc[phaseName] = (profiler._acc[phaseName] || 0) + ms;
            profiler._hits[phaseName] = (profiler._hits[phaseName] || 0) + 1;
        }
    };
    // Code that checks for plugin replacements (Tilemap.ChunkPaint) sees through the timer.
    proto[method].__rrProfilerOriginal = original;
};

ReactorProfiler._install = function() {
    this._installed = true;
    const targets = [
        [window.Game_Map, "update", "gameMapUpdate"],
        [window.Game_Map, "updateEvents", "mapEvents"],
        [window.Game_Map, "updateInterpreter", "interpreter"],
        [window.Game_Screen, "update", "screenEffects"],
        [window.Spriteset_Map, "update", "spriteset"],
        [window.Spriteset_Map, "updateOffscreenCulling", "culling"],
        [window.Tilemap, "_addAllSpots", "tilePaint"],
        [window.Tilemap, "_sortChildren", "tileSort"],
        [window.Bitmap, "_onLoad", "imgDecode"],
        [window.Window_Base, "update", "windows"],
        [window.Sprite_Character, "update", "charSprites"],
        // Battle-scene counterparts. Without these the whole battle update
        // tree lands in the unattributed remainder of "update": the "windows"
        // phase only covers Window_Base's own update body, so a subclass that
        // redraws its contents from its own update (victory gauge count-ups)
        // was invisible.
        [window.Scene_Battle, "update", "sceneBattle"],
        [window.Spriteset_Battle, "update", "spritesetBattle"],
        // Content drawing, which windows perform outside their update body.
        // getPixel is called out separately because every text colour lookup
        // goes through it and allocates a one-pixel ImageData.
        [window.Window_Base, "drawTextEx", "drawTextEx"],
        [window.Bitmap, "drawText", "bitmapDrawText"],
        // Split drawText so its cost is attributable: outlining strokes the
        // glyph path and is typically several times the cost of the fill.
        // Whatever bitmapDrawText has left over after these two is the
        // per-call overhead — font parsing, save/restore, and the texture
        // update every draw op issues.
        [window.Bitmap, "_drawTextOutline", "textOutline"],
        [window.Bitmap, "_drawTextBody", "textBody"],
        [window.Bitmap, "getPixel", "bitmapGetPixel"],
        [window.Bitmap, "blt", "bitmapBlt"],
        [window.Bitmap, "gradientFillRect", "bitmapGradient"]
    ];
    for (const [klass, method, phaseName] of targets) {
        this._wrap(klass && klass.prototype, method, phaseName);
    }
    // Battle-side phases. BattleManager is a static class (wrap the object
    // itself); LeTBS's tactical AI, when present, gets its own phases so
    // enemy-turn spikes attribute to the responsible stage.
    if (window.BattleManager) {
        this._wrap(window.BattleManager, "update", "battleManager");
    }
    if (window.BattleManagerTBS) {
        this._wrap(window.BattleManagerTBS, "update", "tbsUpdate");
        for (const method of ["updatePhase", "updateTBSObjects",
            "updateBattlers", "updateTBSEvents", "makeMoveScope",
            "makeActionScope", "getScopeFromData", "getEntitiesInScope",
            "updateSequences", "checkSubPhase", "executeAction",
            "startTurn", "setCursorCell", "makePathScope",
            "closestWalkableCellTo", "farthestWalkableCellTo"]) {
            this._wrap(window.BattleManagerTBS, method, "tbs:" + method);
        }
    }
    if (window.TBSAiManager && TBSAiManager.prototype) {
        if (TBSAiManager.prototype.getAoEPossibleMoves) {
            this._wrap(TBSAiManager.prototype, "getAoEPossibleMoves", "tbsAi:aoeMoves");
        }
        for (const method of ["update", "runCommand", "updateRunningCommand",
            "getFocusedEntities"]) {
            this._wrap(TBSAiManager.prototype, method, "tbsAi:" + method);
        }
    }
    if (window.TBSAiManager && TBSAiManager.prototype) {
        const aiMethods = [
            "process", "makeOffenseData", "makeHealingData",
            "makeSupportData", "makeMoveData", "makeSummonData",
            "updateOffenseActionsBuilding", "updateHealingActionsBuilding",
            "updateSupportActionsBuilding", "updateMoveActionsBuilding",
            "updateSummonActionsBuilding", "makeActionData"
        ];
        for (const method of aiMethods) {
            this._wrap(TBSAiManager.prototype, method, "tbsAi:" + method);
        }
    }
};

/** What the machine and the game were set to while recording: read with the report, so a slow run can be told from a slow machine. */
ReactorProfiler.context = function(elapsed) {
    const c = {};
    try {
        const counter = Graphics._fpsCounter;
        if (counter) c.newPicturesPerSecond = Math.round(((counter._presentedTotal || 0) - (this._presentedAtStart || 0)) / Math.max(0.001, elapsed));
        c.pacedShare = this._frames ? Math.round(100 * (this._pacedFrames || 0) / this._frames) / 100 : null;
        c.revision = globalThis.RPG_REACTOR_RUNTIME_REVISION;
        c.gpu = Graphics.gpuDescription || null;
        c.window = [window.innerWidth, window.innerHeight, window.devicePixelRatio];
        c.canvas = Graphics._canvas ? [Graphics._canvas.width, Graphics._canvas.height] : null;
        c.fullscreen = !!document.fullscreenElement;
        c.test = !!(Utils.isOptionValid && Utils.isOptionValid("test"));
        c.quality = typeof ConfigManager !== "undefined" ? ConfigManager.graphicsQuality : null;
        const Q = typeof Reactor3D !== "undefined" && Reactor3D.Quality;
        if (Q) c.levels = { gpu: Q.g, cpu: Q.c, refreshMs: Q._refreshMs };
        c.online = !!(typeof ReactorOnline !== "undefined" && ReactorOnline.config && ReactorOnline.config());
        c.hidden = document.hidden, c.focused = document.hasFocus ? document.hasFocus() : null;
        c.cores = navigator.hardwareConcurrency || null;
        c.heapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
        c.followers = typeof $gamePlayer !== "undefined" && $gamePlayer && $gamePlayer.followers ? $gamePlayer.followers()._data.filter(f => f.isVisible()).length : null;
    } catch (e) { c.error = String(e); }
    return c;
};

ReactorProfiler.dump = function() {
    const elapsed = (performance.now() - this._t0) / 1000;
    const report = {
        recordedAt: new Date().toISOString(),
        seconds: Math.round(elapsed * 10) / 10,
        frames: this._frames,
        avgFrameMs: this._frames
            ? Math.round((this._sumMs / this._frames) * 100) / 100
            : 0,
        worstFrameMs: Math.round(this._worst * 10) / 10,
        frameThresholdMs: this.frameThreshold,
        gapThresholdMs: this.gapThreshold,
        spikeCount: this._spikes.length,
        histograms: this._hist || null,
        context: this.context(elapsed),
        spikes: this._spikes
    };
    console.info(
        "[ReactorProfiler] " + report.frames + " frames over " +
            report.seconds + "s, avg " + report.avgFrameMs + "ms, worst " +
            report.worstFrameMs + "ms, " + report.spikeCount + " spike(s)."
    );
    const worst = this._spikes
        .slice()
        .sort((a, b) => b.totalMs - a.totalMs)
        .slice(0, 10);
    for (const spike of worst) {
        console.info("[ReactorProfiler spike] " + JSON.stringify(spike));
    }
    let destination = "";
    try {
        const fs = require("fs");
        let dir = "";
        if (window.StorageManager) {
            if (StorageManager.fileDirectoryPath) {
                dir = StorageManager.fileDirectoryPath();
            } else if (StorageManager.localFileDirectoryPath) {
                dir = StorageManager.localFileDirectoryPath();
            }
        }
        if (dir) {
            if (!fs.existsSync(dir)) fs.mkdirSync(dir);
            destination = dir + "reactor-profile.json";
            fs.writeFileSync(destination, JSON.stringify(report, null, 2));
        }
    } catch (e) {
        console.warn("[ReactorProfiler] could not write the report file", e);
        destination = "";
    }
    if (destination) {
        console.info("[ReactorProfiler] report written to " + destination);
    } else {
        console.info(
            "[ReactorProfiler] full report:\n" + JSON.stringify(report)
        );
    }
    return report;
};

window.$reactorProfiler = ReactorProfiler;

//-----------------------------------------------------------------------------
/**
 * The runtime's battle event feed: a read-only, synchronous notification
 * channel the engine emits into at fixed points of a battle — start and end,
 * turns, actions, HP/MP/TP changes, death, revival, state changes — so that a
 * plugin which only needs to OBSERVE combat can subscribe here instead of
 * wrapping a dozen prototype methods it never meant to change.
 *
 * Additive by design. Nothing existing is routed through it: every wrapper a
 * plugin already installs on `Game_Action.prototype.apply` or
 * `Game_Battler.prototype.gainHp` runs exactly as before, and a listener's
 * return value is ignored, so a subscriber cannot alter an outcome — that is
 * still what the prototype chain is for. Listeners run in subscription order.
 * A listener that throws is reported on the console and skipped, and the ones
 * after it still run, because a statistics plugin's bug must not end a battle.
 * Costs one property read per emit point while nobody is listening.
 *
 * The event names, their payloads and their exact emit points are documented
 * in `docs/RUNTIME-EVENTS.md`, and a test holds that document and this source
 * to the same list, so neither can drift from the other.
 *
 *     const off = ReactorEvents.on("hpChanged", ({ battler, delta }) => {
 *         if (battler.isActor() && delta < 0) tally(battler, -delta);
 *     });
 *     off(); // unsubscribe
 *
 * @namespace
 */
function ReactorEvents() {
    throw new Error("This is a static class");
}

ReactorEvents._listeners = Object.create(null);

/**
 * Subscribes `listener` to the event `name`. Returns a function that removes
 * exactly this subscription — the tidy way to unsubscribe a closure.
 *
 * @param {string} name
 * @param {function(object)} listener Receives the event's payload object.
 * @returns {function()} Call to unsubscribe.
 */
ReactorEvents.on = function(name, listener) {
    if (typeof listener !== "function") {
        throw new TypeError("ReactorEvents.on: listener must be a function");
    }
    const list = this._listeners[name] || (this._listeners[name] = []);
    list.push(listener);
    return () => this.off(name, listener);
};

/**
 * Subscribes for one delivery only; the subscription removes itself before
 * the listener runs.
 *
 * @param {string} name
 * @param {function(object)} listener
 * @returns {function()} Call to unsubscribe early.
 */
ReactorEvents.once = function(name, listener) {
    const off = this.on(name, payload => {
        off();
        listener(payload);
    });
    return off;
};

/**
 * Removes one subscription. Removing a listener that is not subscribed is a
 * no-op. Removing from inside a listener takes effect for the next emit, not
 * for the one in flight.
 *
 * @param {string} name
 * @param {function(object)} listener
 */
ReactorEvents.off = function(name, listener) {
    const list = this._listeners[name];
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) delete this._listeners[name];
};

/**
 * Delivers `payload` to every listener of `name`, in subscription order. The
 * engine calls this at its emit points. A plugin may emit its own events too,
 * and should prefix their names so they cannot collide with the runtime's.
 *
 * @param {string} name
 * @param {object} payload Passed to each listener as its only argument.
 */
ReactorEvents.emit = function(name, payload) {
    const list = this._listeners[name];
    if (!list) return;
    // Snapshot, so a listener subscribing or unsubscribing mid-dispatch
    // neither skips a neighbour nor receives the event it just asked for.
    const listeners = list.slice();
    for (const listener of listeners) {
        try {
            listener(payload);
        } catch (e) {
            console.error("[ReactorEvents] listener for \"" + name + "\" threw", e);
        }
    }
};

/**
 * What the engine is doing right now, for the `source` field of the events
 * that say a battler changed: an object { kind, subject, action, item, parent },
 * or null when nothing that is known is going on. `parent` is the cause this
 * one happens inside of, or null.
 */
ReactorEvents.cause = null;

/**
 * What took each battler's last HP, kept until it is dead or healed: a plugin
 * may hold the death back until the whole action is over, when `cause` has
 * moved on. Kept here and not on the battler, so it never reaches a save.
 */
ReactorEvents._fatal = new WeakMap();

/**
 * Battlers in the middle of dying. Wiping a battler's states can refresh it
 * (a plugin's own code for a state's end does), and with no HP left that asks
 * for its death again, inside the first one. That is still one death.
 */
ReactorEvents._dying = new WeakSet();

/** Called as a battler's HP goes from `before` to `after`, before it can die of it. */
ReactorEvents.noteFatal = function(battler, before, after) {
    if (after > 0) this._fatal.delete(battler);
    else if (before > 0) this._fatal.set(battler, this.cause);
};

/** Why this battler is dying, or has just died. */
ReactorEvents.causeOfDeath = function(battler) {
    return this._fatal.has(battler) ? this._fatal.get(battler) : this.cause;
};

/**
 * Runs `work` and returns what it returns. Until it is done, `cause` says why
 * things change. Always put back, also when `work` throws.
 *
 * @param {object} cause kind, and the subject, action and item where there are any.
 * @param {function()} work Runs at once; what it starts for later is not covered.
 */
ReactorEvents.during = function(cause, work) {
    const parent = this.cause;
    this.cause = {
        kind: cause.kind,
        subject: cause.subject || null,
        action: cause.action || null,
        item: cause.item || null,
        parent
    };
    try {
        return work();
    } finally {
        this.cause = parent;
    }
};

/**
 * How many listeners `name` has right now.
 *
 * @param {string} name
 * @returns {number}
 */
ReactorEvents.listenerCount = function(name) {
    const list = this._listeners[name];
    return list ? list.length : 0;
};

/**
 * Drops every listener of `name`, or of every event when called with no name.
 * For tests and hot-reload tooling; the engine never calls it.
 *
 * @param {string} [name]
 */
ReactorEvents.clear = function(name) {
    if (name === undefined) {
        this._listeners = Object.create(null);
    } else {
        delete this._listeners[name];
    }
};

window.$reactorEvents = ReactorEvents;

// Console helper: dump the live animation sprites of the current scene —
// count, animation id/name, rate, remaining duration, drawn cells, and a
// sample of cell opacities. For diagnosing looping-animation stacking or
// opacity drift the moment it is visible on screen.
window.$reactorAnimStats = function() {
    const scene = SceneManager._scene;
    if (!scene) return "no scene";
    const sset = scene._spriteset;
    const rows = [];
    const describe = function(sprite, source) {
        rows.push({
            source: source,
            anim: sprite._animation
                ? sprite._animation.id + ":" + (sprite._animation.name || "")
                : "?",
            rate: sprite._rate,
            duration: sprite._duration,
            loop: !!sprite._isLoopAnim,
            drawnCells: (sprite._cellSprites || [])
                .filter(c => c.visible && c.bitmap).length,
            x: Math.round(sprite.x),
            y: Math.round(sprite.y),
            targets: sprite._targets ? sprite._targets.length : "-"
        });
    };
    if (sset && sset._animationSprites) {
        for (const sprite of sset._animationSprites) {
            describe(sprite, "spriteset");
        }
    }
    // Host-based animations (MV-style: character/battler/LeTBS entity
    // sprites keep their own _animationSprites lists outside the spriteset).
    const seen = new Set();
    const scan = function(node) {
        if (!node || seen.has(node)) return;
        seen.add(node);
        if (node._animationSprites && node !== sset &&
            node._animationSprites.length) {
            let label = node.constructor.name;
            if (node._battler && node._battler.name) {
                label += "(" + node._battler.name() + ")";
            } else if (node._entity && node._entity.battler) {
                try { label += "(" + node._entity.battler().name() + ")"; } catch (e) {}
            } else if (node._character && node._character._eventId) {
                label += "(ev" + node._character._eventId + ")";
            }
            for (const sprite of node._animationSprites) {
                describe(sprite, label);
            }
        }
        if (node.children) node.children.forEach(scan);
    };
    scan(scene);
    if (console.table) console.table(rows);
    else console.log(JSON.stringify(rows, null, 1));
    return rows.length + " animation sprite(s)";
};

// Console helper: arm a watcher on one animation id that logs every change
// in how many copies are alive (with host, remaining duration, position) —
// for catching transient duplicates without reflex-timing a manual dump.
// `$reactorAnimWatch(403)` arms it; `$reactorAnimWatch()` stops and dumps.
window.$reactorAnimWatch = function(animId) {
    if (window.__rrAnimWatch) {
        const watch = window.__rrAnimWatch;
        clearInterval(watch.timer);
        window.__rrAnimWatch = null;
        console.log("[AnimWatch] transition log:");
        console.log(JSON.stringify(watch.log, null, 1));
        return watch.log.length + " transition(s) logged";
    }
    if (!animId) return "usage: $reactorAnimWatch(animationId)";
    const watch = { id: animId, last: -1, log: [] };
    watch.timer = setInterval(function() {
        try {
            const scene = SceneManager._scene;
            if (!scene) return;
            const found = [];
            const seen = new Set();
            (function scan(node) {
                if (!node || seen.has(node)) return;
                seen.add(node);
                if (node._animationSprites) {
                    for (const sprite of node._animationSprites) {
                        if (sprite._animation && sprite._animation.id === watch.id) {
                            let label = node.constructor.name;
                            try {
                                if (node._battler && node._battler.name) {
                                    label += "(" + node._battler.name() + ")";
                                } else if (node._entity && node._entity.battler) {
                                    label += "(" + node._entity.battler().name() + ")";
                                }
                            } catch (e) {}
                            found.push({
                                host: label,
                                d: sprite._duration,
                                x: Math.round(sprite.x),
                                y: Math.round(sprite.y)
                            });
                        }
                    }
                }
                if (node.children) node.children.forEach(scan);
            })(scene);
            if (found.length !== watch.last) {
                const entry = {
                    tick: Graphics.frameCount,
                    count: found.length,
                    sprites: found
                };
                watch.log.push(entry);
                if (watch.log.length > 60) watch.log.shift();
                console.log("[AnimWatch " + watch.id + "] " + watch.last +
                    " -> " + found.length + " " + JSON.stringify(found));
                watch.last = found.length;
            }
        } catch (e) { /* keep watching */ }
    }, 16);
    window.__rrAnimWatch = watch;
    console.info("[AnimWatch] watching animation " + animId +
        " — run $reactorAnimWatch() again to stop and dump the log.");
    return "watching " + animId;
};

Graphics._canRender = function() {
    if (!this._app || !this._app.stage || this._contextLost) return false;
    const gl = this._app.renderer && this._app.renderer.gl;
    if (gl && typeof gl.isContextLost === "function" && gl.isContextLost()) return false;
    return true;
};

/**
 * Backing-store scale for the game canvas: how many physical pixels back one
 * game pixel on screen. Fullscreen used to stretch the finished frame with
 * the browser's bilinear filter — a blur layer over the whole game. Rendering
 * the backing store at the on-screen size instead leaves nothing to stretch:
 * 3D geometry comes out native-sharp while UI bitmaps (windows, text,
 * pictures) still enlarge through the GPU's smooth sampling and look exactly
 * as soft as before. 1 when the frame is not enlarged — shrinking keeps a 1:1
 * store — and capped so a video wall cannot demand an enormous framebuffer.
 */
Graphics.canvasPixelRatio = function() {
    if (typeof $dataSystem !== "undefined" && $dataSystem?.advanced?.pixelatedRendering === true) return 1;
    // The display's own scale counts: on a desktop scaled to 125% or 150%
    // a CSS pixel is more than one screen pixel, and a store sized in CSS
    // pixels was enlarged by the compositor's smooth filter — a blur over
    // the whole game, in a window and in fullscreen alike, on exactly the
    // laptops that ship scaled.
    const scale = (this._realScale || 1) * this.displayPixelRatio();
    return Math.max(1, Math.min(scale, this.maxCanvasPixelRatio || 4));
};

/** Screen pixels per CSS pixel, 1 when the browser does not say. */
Graphics.displayPixelRatio = function() {
    const ratio = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    return ratio > 0 ? ratio : 1;
};

/**
 * Ceiling for the backing-store scale. The canvas draws at the screen's
 * own resolution, so windows, text and pictures enlarge smoothly as they
 * always have; the 3D passes inside it draw at game size and are enlarged
 * pixel for pixel (`Reactor3D.maxPassPixelRatio`), which is where the
 * sharpness the owner asked for comes from. Capped so a video wall cannot
 * demand an enormous framebuffer. A weak GPU takes 1 (below): there the
 * whole frame is rendered at game size and enlarged as hard-edged blocks,
 * the 2D layer included, because the saving has to include it.
 */
Graphics.maxCanvasPixelRatio = 4;

/**
 * The same ceiling for a weak GPU: one, so the frame is rendered at game
 * size however large the window is, and enlarged by the nearest-neighbour
 * filter below rather than the browser's smooth one. A 1280x720 frame
 * stretched to 1080p that way keeps every rendered pixel a hard-edged
 * block — it reads as sharp, the way a lower resolution on a CRT did —
 * for a fraction of what drawing the 3D passes at 1920x1080 costs.
 */
Graphics.weakMaxCanvasPixelRatio = 1;

/**
 * How the finished frame is enlarged when the window is bigger than the
 * backing store. "nearest" keeps every rendered pixel a hard-edged block;
 * "linear" is the browser's smooth stretch, which lays a blur over the
 * whole game; "auto" is nearest on a weak GPU (whose store stays at game
 * size and so is always enlarged in a big window) and linear elsewhere
 * (where the store already matches the screen and nothing is enlarged
 * until the ratio's ceiling). The world's own sharpness does not depend
 * on this: the 3D passes are enlarged pixel for pixel inside the frame on
 * every GPU (`Reactor3D.maxPassPixelRatio`). A script or plugin sets it at
 * any time; the next resize or fullscreen switch applies it.
 */
Graphics.upscaleFilter = "auto";

/** Whether the canvas is shown larger than its backing store. */
Graphics.isUpscaled = function() {
    return (this._realScale || 1) * this.displayPixelRatio() > this.canvasPixelRatio() + 0.001;
};

/** The filter the setting resolves to right now. */
Graphics.upscaleFilterInUse = function() {
    if (typeof $dataSystem !== "undefined" && $dataSystem?.advanced?.pixelatedRendering === true) return "nearest";
    if (this.upscaleFilter === "nearest" || this.upscaleFilter === "linear") return this.upscaleFilter;
    return this.gpuTier === "weak" ? "nearest" : "linear";
};

/**
 * One line saying how the frame reaches the screen right now: the canvas
 * store and its ratio, the 3D pass size and its filter, the display scale
 * and the GPU tier. Logged at debug level whenever it changes (a resize,
 * F4), so a report of "it looks blurry" can carry the numbers.
 */
Graphics.scalingReport = function() {
    const real = this._realScale || 1;
    const dpr = this.displayPixelRatio();
    const ratio = this.canvasPixelRatio();
    const canvas = this._canvas;
    const viewport = typeof Reactor3D !== "undefined" && Reactor3D.viewport ? Reactor3D.viewport() : null;
    const pass = viewport && viewport.targetSize ? viewport.targetSize() : null;
    const enlarged = viewport && viewport.passEnlarged ? viewport.passEnlarged() : false;
    return "RPG Reactor scaling: window " + Math.round(this._width * real * dpr) + "x" + Math.round(this._height * real * dpr) + " screen px (scale " + real.toFixed(2) + ", display " + dpr.toFixed(2) + "x)"
        + " | canvas store " + (canvas ? canvas.width + "x" + canvas.height : "?") + " at " + ratio.toFixed(2) + "x, enlarged " + (this.isUpscaled() ? this.upscaleFilterInUse() : "no")
        + " | 3D pass " + (pass ? pass.width + "x" + pass.height : "?") + (enlarged ? " nearest into the store" : " 1:1")
        + (typeof Reactor3D !== "undefined" ? ", MSAA " + (Reactor3D.samplesForScale ? Reactor3D.samplesForScale(1) : Reactor3D.renderTargetSamples) : "")
        + " | tier " + (this.gpuTier || "?") + (this.gpuDescription ? " (" + String(this.gpuDescription).replace(/^ANGLE \(/, "").replace(/\)$/, "").slice(0, 80) + ")" : "")
        + " | " + (typeof RPG_REACTOR_RUNTIME_REVISION !== "undefined" ? RPG_REACTOR_RUNTIME_REVISION : "");
};

/** Give an on-screen canvas the enlargement filter in use, or none when it is not enlarged. */
Graphics._applyUpscaleFilter = function(element) {
    if (!element || !element.style) return;
    const nearest = this.isUpscaled() && this.upscaleFilterInUse() === "nearest";
    element.style.imageRendering = nearest ? "pixelated" : "auto";
};

/**
 * The GPU's class, read once from the renderer string when the app is
 * created: "weak" for integrated and software renderers, "full" otherwise,
 * "unknown" when the string cannot be read. A weak GPU keeps the 3D passes
 * at one backing pixel per screen pixel and two-sample antialiasing: on an
 * Intel UHD or a phone GPU the stretched-window defaults meant three
 * multisampled render targets at up to sixteen times the pixel area, which
 * is the difference between a playable map and a slideshow. A capable GPU
 * keeps sharp-first exactly as before. `Graphics.gpuTierOverride = "full"`
 * (or "weak") in a plugin pins the choice.
 */
Graphics.gpuTier = "unknown";
Graphics.gpuTierOverride = null;
Graphics.weakGpuPattern = /\b(Intel|UHD|Iris|HD Graphics|Mali|Adreno|PowerVR|VideoCore|SwiftShader|llvmpipe|Software|Microsoft Basic Render|Mesa)\b/i;
/**
 * AMD's integrated parts, which the list above missed entirely — the most
 * common integrated GPU family after Intel's, and the one every Ryzen laptop
 * and handheld ships. They are named for the die, not the class: a Ryzen
 * 5650U reports `ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11
 * ...)`, a 4700U `Radeon(TM) Vega 8 Graphics`, a Steam Deck `AMD Custom GPU
 * 0405`. All of them end in "Graphics" or name a Vega/APU die, where every
 * discrete Radeon names a model instead — `Radeon RX 6700 XT`, `Radeon Pro
 * W6800`, `Radeon R9 380` — so matching the trailing "Graphics" separates
 * them without demoting a real card. On Linux, Mesa names an APU for
 * its processor (`AMD Ryzen 9 9950X3D 16-Core Processor (radeonsi
 * raphael_mendocino ...)`); a discrete card is always named for itself.
 */
Graphics.weakAmdPattern = /\bRadeon(?:\s*\(TM\))?(?:\s+(?:RX\s+)?Vega\s*\d*)?\s+Graphics\b|\bVega\s*\d+\s+Graphics\b|\bAMD Custom GPU\b|\bRadeon\(TM\)\s+R[2-7]\b|\bRyzen\b[^()]*\bProcessor\b/i;

Graphics._sampleGpuTier = function(renderer) {
    let description = "";
    try {
        const gl = renderer && (renderer.gl || (renderer.context && renderer.context.gl));
        // Reactor3D reads the same string for the editor, which has no
        // Graphics; one reader, so the two hosts cannot disagree about what
        // a renderer is called.
        if (gl && typeof Reactor3D !== "undefined" && Reactor3D.rendererDescription) {
            description = Reactor3D.rendererDescription(gl);
        } else if (gl) {
            const info = gl.getExtension("WEBGL_debug_renderer_info");
            description = String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || "");
        }
    } catch (e) {
        description = "";
    }
    this.gpuDescription = description;
    // And one classifier, for the same reason. The patterns above stay the
    // canonical pair; `Reactor3D.classifyGpu` reads them when Graphics is
    // present and falls back to its own copies only in the editor.
    const classified = typeof Reactor3D !== "undefined" && Reactor3D.classifyGpu
        ? Reactor3D.classifyGpu(description)
        : (!description ? "unknown"
            : ((this.weakGpuPattern.test(description) || this.weakAmdPattern.test(description)) ? "weak" : "full"));
    const tier = this.gpuTierOverride || classified;
    this.gpuTier = tier;
    if (tier === "weak") {
        // A weak GPU keeps its sharpness and gives up its edge smoothing,
        // not the other way round. Rendering at game size and letting the
        // browser's smooth filter stretch the frame laid a blur over the
        // whole scene in a big window, which reads far worse than aliasing
        // on a hard edge. The frame is still rendered at game size — that
        // is the whole saving — but enlarged pixel for pixel (see
        // `upscaleFilter`), so it stays sharp; and multisampling stops,
        // because a 1280x720 pass at 4x is 3.7M samples where the same pass
        // at 1x is 0.9M.
        this.maxCanvasPixelRatio = Math.min(this.maxCanvasPixelRatio, this.weakMaxCanvasPixelRatio);
        if (typeof Reactor3D !== "undefined" && Reactor3D.renderTargetSamples > 0) Reactor3D.renderTargetSamples = 0;
    }
    // The tier decides the enlargement filter; a canvas already on screen
    // takes it now rather than at the next resize.
    if (this._canvas) this._applyUpscaleFilter(this._canvas);
    return tier;
};

Graphics._updateRealScale = function() {
    if (this._stretchEnabled && this._width > 0 && this._height > 0) {
        const h = this._stretchWidth() / this._width;
        const v = this._stretchHeight() / this._height;
        this._realScale = Math.min(h, v);
        window.scrollTo(0, 0);
    } else {
        this._realScale = this._defaultScale;
    }
};

Graphics._stretchWidth = function() {
    if (Utils.isMobileDevice()) {
        return document.documentElement.clientWidth;
    } else {
        return window.innerWidth;
    }
};

Graphics._stretchHeight = function() {
    if (Utils.isMobileDevice()) {
        // [Note] Mobile browsers often have special operations at the top and
        //   bottom of the screen.
        const rate = Utils.isLocal() ? 1.0 : 0.9;
        return document.documentElement.clientHeight * rate;
    } else {
        return window.innerHeight;
    }
};

Graphics._makeErrorHtml = function(name, message /*, error*/) {
    const nameDiv = document.createElement("div");
    const messageDiv = document.createElement("div");
    nameDiv.id = "errorName";
    messageDiv.id = "errorMessage";
    nameDiv.innerHTML = Utils.escapeHtml(name || "");
    messageDiv.innerHTML = Utils.escapeHtml(message || "");
    return nameDiv.outerHTML + messageDiv.outerHTML;
};

Graphics._defaultStretchMode = function() {
    // Everywhere, not just NW.js and mobile: a browser playtest (itch embed
    // included) opened at native game size and stayed small until someone
    // discovered F3. The game fills whatever window it is given from the
    // first frame; F3 still toggles back to 1:1.
    return true;
};

Graphics._createErrorPrinter = function() {
    this._errorPrinter = document.createElement("div");
    this._errorPrinter.id = "errorPrinter";
    this._errorPrinter.innerHTML = this._makeErrorHtml();
    document.body.appendChild(this._errorPrinter);
};

Graphics._updateErrorPrinter = function() {
    const width = this._width * 0.8 * this._realScale;
    const height = 100 * this._realScale;
    this._errorPrinter.style.width = width + "px";
    this._errorPrinter.style.height = height + "px";
};

Graphics._createCanvas = function() {
    this._canvas = document.createElement("canvas");
    this._canvas.id = "gameCanvas";
    this._updateCanvas();
    document.body.appendChild(this._canvas);
    // Overlay canvas for Effekseer's own WebGL1 context, which the browser
    // compositor layers over the game canvas. Screen animations draw on v8's
    // WebGL2 context during its render instead (Sprite_Animation.SceneLayer):
    // Effekseer drew nothing there only when called from v8's onRender, which
    // runs before v8's own draws. This overlay is the fallback (a WebGL1 or
    // WebGPU renderer, Graphics.effekseerInScene = false), and the surface
    // effects a 3D map anchors are drawn on.
    this._effekseerCanvas = document.createElement("canvas");
    this._effekseerCanvas.id = "effekseerOverlay";
    this._effekseerCanvas.style.pointerEvents = "none";
    this._updateEffekseerCanvas();
    document.body.appendChild(this._effekseerCanvas);
};

Graphics._updateCanvas = function() {
    if (this._app && this._app.renderer) {
        const gl = this._app.renderer.gl;
        if (gl && typeof gl.isContextLost === "function" && gl.isContextLost()) {
            this._pendingCanvasResize = true;
        } else {
            const ratio = this.canvasPixelRatio();
            const needResize = this._pendingCanvasResize
                || this._lastCanvasStoreW !== this._width
                || this._lastCanvasStoreH !== this._height
                || this._lastCanvasStoreRatio !== ratio;
            this._pendingCanvasResize = false;
            if (needResize) {
                // The renderer owns the backing store: at pixel ratios above 1 the
                // canvas holds ratio-times the game size and PIXI renders into all of
                // it, so the CSS stretch below is 1:1 with physical pixels. One call
                // carries the resolution — assigning `.resolution` first and resizing
                // second walks the target system through a half-updated state that
                // the filter pipeline crashed on (F4 spam with a screen tint active).
                // Skip redundant renderer.resize() when the backing store dimensions
                // and ratio are unchanged (e.g., F4 fullscreen toggle at the same 1:1
                // store) so ANGLE/D3D11 does not churn swapchains unnecessarily.
                this._app.renderer.resize(this._width, this._height, ratio);
                this._lastCanvasStoreW = this._width;
                this._lastCanvasStoreH = this._height;
                this._lastCanvasStoreRatio = ratio;
            }
        }
    } else {
        if (this._canvas.width !== this._width) this._canvas.width = this._width;
        if (this._canvas.height !== this._height) this._canvas.height = this._height;
    }
    // A resized canvas is a cleared one.
    this._redrawWanted = true;
    this._canvas.style.zIndex = 1;
    this._centerElement(this._canvas);
    // _centerElement sizes from the backing store, which the ratio inflated;
    // the on-screen size is always the game size times the display scale.
    this._canvas.style.width = this._width * this._realScale + "px";
    this._canvas.style.height = this._height * this._realScale + "px";
    this._applyUpscaleFilter(this._canvas);
    this._updateEffekseerCanvas();
    // Say what changed, once per change, at debug level so the console stays
    // quiet unless someone is chasing a "looks blurry" report.
    try {
        const report = this.scalingReport();
        if (report !== this._lastScalingReport) {
            this._lastScalingReport = report;
            console.debug(report);
        }
    } catch (e) { /* the report is a convenience */ }
};

/**
 * Show the Effekseer overlay only while it carries screen effects. A hidden
 * canvas still draws into its buffer (the in-scene effects are drawn there and
 * copied out), but the compositor stops blending a full-screen transparent
 * layer over the game every frame. Only a change touches the style.
 */
Graphics.showEffekseerOverlay = function(visible) {
    const overlay = this._effekseerCanvas;
    if (!overlay || this._effekseerOverlayShown === visible) return;
    this._effekseerOverlayShown = visible;
    overlay.style.visibility = visible ? "visible" : "hidden";
};

Graphics._updateEffekseerCanvas = function() {
    if (!this._effekseerCanvas) return;
    // Only touch canvas width/height when they actually change: reassigning the
    // same dimensions on an active WebGL canvas forces the browser to discard and
    // reallocate its drawing buffer on every resize / F4 fullscreen toggle.
    if (this._effekseerCanvas.width !== this._width) this._effekseerCanvas.width = this._width;
    if (this._effekseerCanvas.height !== this._height) this._effekseerCanvas.height = this._height;
    // z-index 2 = above game canvas (z=1), below loading spinner / video.
    this._effekseerCanvas.style.zIndex = 2;
    this._centerElement(this._effekseerCanvas);
    // The same enlargement as the frame beneath it, or the effects would
    // sit smooth over a sharp world.
    this._applyUpscaleFilter(this._effekseerCanvas);
};

Graphics._updateVideo = function() {
    const width = this._width * this._realScale;
    const height = this._height * this._realScale;
    Video.resize(width, height);
};

Graphics._createLoadingSpinner = function() {
    const loadingSpinner = document.createElement("div");
    const loadingSpinnerImage = document.createElement("div");
    loadingSpinner.id = "loadingSpinner";
    loadingSpinnerImage.id = "loadingSpinnerImage";
    loadingSpinner.appendChild(loadingSpinnerImage);
    this._loadingSpinner = loadingSpinner;
};

Graphics._createFPSCounter = function() {
    this._fpsCounter = new Graphics.FPSCounter();
};

Graphics._centerElement = function(element) {
    const width = (element._rrLogicalWidth || element.width) * this._realScale;
    const height = (element._rrLogicalHeight || element.height) * this._realScale;
    element.style.position = "absolute";
    element.style.margin = "auto";
    element.style.top = 0;
    element.style.left = 0;
    element.style.right = 0;
    element.style.bottom = 0;
    element.style.width = width + "px";
    element.style.height = height + "px";
};

Graphics._disableContextMenu = function() {
    const elements = document.body.getElementsByTagName("*");
    const oncontextmenu = () => false;
    for (const element of elements) {
        element.oncontextmenu = oncontextmenu;
    }
};

Graphics._applyCanvasFilter = function() {
    if (this._canvas) {
        this._canvas.style.opacity = 0.5;
        this._canvas.style.filter = "blur(8px)";
        this._canvas.style.webkitFilter = "blur(8px)";
    }
};

Graphics._clearCanvasFilter = function() {
    if (this._canvas) {
        this._canvas.style.opacity = 1;
        this._canvas.style.filter = "";
        this._canvas.style.webkitFilter = "";
    }
};

Graphics._setupEventHandlers = function() {
    window.addEventListener("resize", this._onWindowResize.bind(this));
    document.addEventListener("keydown", this._onKeyDown.bind(this));
};

Graphics._onWindowResize = function() {
    this._updateAllElements();
};

Graphics._onKeyDown = function(event) {
    if (!event.ctrlKey && !event.altKey) {
        switch (event.keyCode) {
            case 113: // F2
                event.preventDefault();
                this._switchFPSCounter();
                break;
            case 114: // F3
                event.preventDefault();
                this._switchStretchMode();
                break;
            case 115: // F4
                event.preventDefault();
                this._switchFullScreen();
                break;
            case 120: // F9
                if (typeof SceneManager !== "undefined" && SceneManager._scene &&
                        typeof SceneManager._scene.resumePlaytestCheckpoint === "function") {
                    event.preventDefault();
                    SceneManager._scene.resumePlaytestCheckpoint();
                }
                break;
            case 121: // F10
                event.preventDefault();
                ReactorProfiler.toggle();
                break;
        }
    }
};

Graphics._switchFPSCounter = function() {
    this._fpsCounter.switchMode();
};

Graphics._switchStretchMode = function() {
    this._stretchEnabled = !this._stretchEnabled;
    this._updateAllElements();
};

Graphics._switchFullScreen = function() {
    if (this._isFullScreen()) {
        this._cancelFullScreen();
    } else {
        this._requestFullScreen();
    }
};

Graphics._nwWindow = function() {
    try {
        return typeof nw !== "undefined" && nw && nw.Window && typeof nw.Window.get === "function" ? nw.Window.get() : null;
    } catch (e) { return null; }
};

Graphics._isFullScreen = function() {
    const win = this._nwWindow();
    if (win && win.isFullscreen) return true;
    return !!(
        document.fullscreenElement ||
        document.fullScreenElement ||
        document.mozFullScreen ||
        document.webkitFullscreenElement
    );
};

Graphics._requestFullScreen = function() {
    const win = this._nwWindow();
    if (win && typeof win.enterFullscreen === "function") {
        win.enterFullscreen();
        return;
    }
    const element = document.body;
    if (element.requestFullscreen) {
        element.requestFullscreen();
    } else if (element.requestFullScreen) {
        element.requestFullScreen();
    } else if (element.mozRequestFullScreen) {
        element.mozRequestFullScreen();
    } else if (element.webkitRequestFullScreen) {
        element.webkitRequestFullScreen(Element.ALLOW_KEYBOARD_INPUT);
    }
};

Graphics._cancelFullScreen = function() {
    const win = this._nwWindow();
    if (win && win.isFullscreen && typeof win.leaveFullscreen === "function") {
        win.leaveFullscreen();
    }
    if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen();
    } else if (document.cancelFullScreen) {
        document.cancelFullScreen();
    } else if (document.mozCancelFullScreen) {
        document.mozCancelFullScreen();
    } else if (document.webkitFullscreenElement && document.webkitCancelFullScreen) {
        document.webkitCancelFullScreen();
    }
};

/**
 * The GPU the game's WebGL contexts ask for: "high-performance" picks the
 * discrete GPU of a dual-GPU Mac; "default" lets the system choose. On
 * Windows the choice is the manifest's --force-high-performance-gpu switch.
 */
Graphics.gpuPowerPreference = "high-performance";

Graphics._createPixiApp = async function() {
    try {
        this._setupPixi();
        // v8: empty constructor; all options go to init() which is async.
        //     view option was renamed to canvas.
        // v5/v6/v7: sync constructor takes options directly.
        const isV8App =
            typeof PIXI.Application.prototype.init === "function";
        // Keep the app local until it is fully initialized: on v8 the
        // start/stop/ticker members only exist after init() resolves, and
        // startGameLoop/stopGameLoop can run mid-init when a plugin's
        // non-async SceneManager wrapper breaks the await chain.
        let app;
        if (isV8App) {
            app = new PIXI.Application();
            // When WebGPU 3D is active or eligible, #gameCanvas needs an alpha channel in its
            // drawing buffer so 3D maps & Battle Rooms can composite #reactor3dCanvas (z-index 0)
            // underneath #gameCanvas (z-index 1) zero-copy by toggling renderer.background.alpha.
            // Pure WebGL2 machines keep backgroundAlpha: 1 (opaque buffer) as before.
            const wantsWebGPUAlpha = typeof Reactor3D !== "undefined" && Reactor3D.WebGPU
                && typeof Reactor3D.WebGPU.resolvePreference === "function"
                && Reactor3D.WebGPU.resolvePreference() !== "webgl"
                && typeof navigator !== "undefined" && !!navigator.gpu;
            await app.init({
                canvas: this._canvas,
                autoStart: false,
                powerPreference: this.gpuPowerPreference,
                backgroundAlpha: wantsWebGPUAlpha ? 0 : 1
            });
            // Install no-op stubs for the v5/6/7 renderer subsystems that v8
            // removed (batch, geometry, state, shader, framebuffer, projection).
            // Legacy MZ code (Sprite_Animation onBeforeRender/onAfterRender,
            // UltraMode7, etc.) calls .flush()/.reset() on these and would
            // throw otherwise. Must run AFTER init so v8's own systems (like
            // .texture) have already registered first.
            if (typeof window.installLegacyRendererStubs === "function") {
                window.installLegacyRendererStubs(app.renderer);
            }
            if (typeof this._sampleGpuTier === "function") this._sampleGpuTier(app.renderer);
            // Opaque, as asked above (the clear colour's alpha).
            if (app.renderer && app.renderer.background) app.renderer.background.alpha = 1;
        } else {
            app = new PIXI.Application({
                view: this._canvas,
                autoStart: false,
                powerPreference: this.gpuPowerPreference,
                // Same reasoning as v8 above: v5-v7 take the context's alpha
                // from `transparent`, decided once when the renderer is made.
                transparent: false
            });
            if (app.renderer && "backgroundAlpha" in app.renderer) {
                app.renderer.backgroundAlpha = 1;
            }
        }
        app.ticker.remove(app.render, app);
        app.ticker.add(this._onTick, this);
        this._app = app;
        // What can change the picture between updates (Graphics._frameChanged).
        if (typeof this._watchTextureSources === "function") this._watchTextureSources();
        const renderer = app.renderer;
        if (renderer && typeof renderer.render === "function") {
            const render = renderer.render;
            // A draw into a texture changes pixels a sprite then shows.
            renderer.render = function() {
                if (!Graphics._compositing) Graphics._redrawWanted = true;
                return render.apply(this, arguments);
            };
        }
        if (this._canvas && this._canvas.addEventListener) {
            this._canvas.addEventListener("webglcontextlost", event => {
                if (event && typeof event.preventDefault === "function") event.preventDefault();
                this._contextLost = true;
                if (this.GpuPace) { this.GpuPace._pending.length = 0; this.GpuPace._since = 0; this.GpuPace._gl = null; }
            });
            this._canvas.addEventListener("webglcontextrestored", () => {
                this._contextLost = false;
                this._lastCanvasStoreW = -1;
                this._lastCanvasStoreH = -1;
                this._lastCanvasStoreRatio = -1;
                if (this.GpuPace) { this.GpuPace._pending.length = 0; this.GpuPace._since = 0; this.GpuPace._gl = null; }
                // (On WebGPU nothing else tells the timer: its queries are the old context's, and every frame asked one.)
                const clock = typeof Reactor3D !== "undefined" && Reactor3D.Quality ? Reactor3D.Quality.GpuClock : null;
                if (clock) { clock._gl = null; clock._ext = null; clock._open = null; clock._pending.length = 0; clock._sum = 0; clock._count = 0; }
                if (this._pendingCanvasResize) this._updateCanvas();
                this.requestRedraw();
            });
        }
        if (this._startRequested) {
            this._app.start();
        }
    } catch (e) {
        console.error("Graphics._createPixiApp failed:", e);
        this._app = null;
    }
};

Graphics._setupPixi = function() {
    // Suppress PIXI's "Hello" banner. v7+ moved this from PIXI.utils.skipHello()
    // to PIXI.settings.RENDER_OPTIONS.hello.
    if (PIXI.settings && PIXI.settings.RENDER_OPTIONS) {
        PIXI.settings.RENDER_OPTIONS.hello = false;
    } else if (PIXI.utils && PIXI.utils.skipHello) {
        PIXI.utils.skipHello();
    }
    // Texture GC idle max. v7.1+ moved this from PIXI.settings.GC_MAX_IDLE
    // to PIXI.TextureGCSystem.defaultMaxIdle.
    if (PIXI.TextureGCSystem) {
        PIXI.TextureGCSystem.defaultMaxIdle = 600;
    } else if (PIXI.settings) {
        PIXI.settings.GC_MAX_IDLE = 600;
    }
};

/**
 * Draw the composited scene — the 3D canvas when a map renders in 3D, then
 * the game canvas — into the Effekseer overlay's framebuffer. Effects with
 * distortion or darkening layers sample a captured background; on its own
 * transparent overlay canvas that background is empty, so those layers
 * rendered as solid black. The scene is blitted, captured into Effekseer's
 * background texture, and cleared away again before the effects draw.
 */
Graphics.blitSceneBehindEffects = function() {
    const gl = this._effekseerGL;
    const overlay = this._effekseerCanvas;
    if (!gl || !overlay) return false;
    if (!this._efxBlit) {
        const compile = (type, src) => {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, src);
            gl.compileShader(shader);
            return shader;
        };
        const program = gl.createProgram();
        gl.attachShader(program, compile(gl.VERTEX_SHADER,
            "attribute vec2 aPos; varying vec2 vUv;" +
            "void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }"));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER,
            "precision mediump float; varying vec2 vUv; uniform sampler2D uTex;" +
            "void main() { gl_FragColor = texture2D(uTex, vUv); }"));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        this._efxBlit = {
            program,
            buffer,
            aPos: gl.getAttribLocation(program, "aPos"),
            uTex: gl.getUniformLocation(program, "uTex"),
            texture: gl.createTexture()
        };
    }
    const sources = [];
    const three = document.getElementById("reactor3dCanvas");
    if (three && three.width > 0 && three.style.display !== "none"
        && three.style.visibility !== "hidden") {
        sources.push(three);
    }
    if (this._canvas) sources.push(this._canvas);
    if (!sources.length) return false;
    const blit = this._efxBlit;
    gl.viewport(0, 0, overlay.width, overlay.height);
    gl.useProgram(blit.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, blit.buffer);
    gl.enableVertexAttribArray(blit.aPos);
    gl.vertexAttribPointer(blit.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, blit.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(blit.uTex, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    // Effekseer's state restoration is off after the first draw (settleEffekseerState), so this context still
    // holds whatever the last effect draw left. Set everything the copy depends on: a subtractive layer left
    // FUNC_REVERSE_SUBTRACT (the copy subtracted itself to black) and a culled model left CULL_FACE on (the
    // full-screen triangle was culled away) — both blacked out the whole battle screen.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    // Both source canvases hold premultiplied alpha.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    let drew = false;
    for (const source of sources) {
        try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        } catch (error) {
            continue;
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        drew = true;
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.disable(gl.BLEND);
    return drew;
};

/**
 * What the Effekseer contexts that play effects are initialized with.
 *
 * Effekseer keeps a fixed pool of particle instances per context (its own
 * default is 4000). When the pool is full a new particle is simply not made:
 * no thinning, no error. The layers that spawn first keep everything and the
 * later ones lose particles, and every effect playing in that context shares
 * the pool (an HDR effect and its companion, several targets, other
 * animations). A pool reserves about 5 KB of Effekseer's heap per instance
 * at init (4000: ~20 MB, 8000: ~40 MB, 16000: ~80 MB per context).
 * `squareMaxCount` is the sprite vertex buffer; it scales with the pool.
 *
 * The in-scene context (Sprite_Animation.SceneLayer) and the 3D map's
 * effects context (Reactor3D.GpuEffects) take these, and both are made at
 * their first use. The overlay context is made at boot, because plugins use
 * `Graphics.effekseer` directly; it takes these only when it is the one
 * drawing screen animations (see `_overlayEffekseerSettings`). While the
 * in-scene layer is active the overlay only loads effects, so it keeps
 * Effekseer's default pool and does not reserve the memory.
 * A plugin can change these before the first context is created.
 */
Graphics.effekseerContextSettings = { instanceMaxCount: 16000, squareMaxCount: 40000 };

/**
 * The overlay context's init settings: Effekseer's default pool (undefined)
 * while screen animations play in the scene, the large pool when the overlay
 * draws them itself (in-scene off, a WebGL1 or WebGPU renderer, no
 * RenderContainer). Anything it cannot tell means the large pool.
 */
Graphics._overlayEffekseerSettings = function() {
    try {
        const layer = typeof Sprite_Animation !== "undefined" ? Sprite_Animation.SceneLayer : null;
        if (layer && typeof layer.active === "function" && layer.active()) return undefined;
    } catch (e) {}
    return this.effekseerContextSettings;
};

Graphics._createEffekseerContext = function() {
    if (!window.effekseer) return;
    try {
        // Effekseer runs on its OWN canvas + WebGL1 context (the overlay
        // created in _createCanvas) -- NOT on v8's WebGL2 context, where
        // drawHandle silently produces zero pixels. Context attributes match
        // the editor's AnimationPicker (which is the proven-good reference):
        //   premultipliedAlpha: false  -- Effekseer's color output convention
        //   alpha: true                -- transparent so game canvas shows through
        // setRestorationOfStatesFlag is TRUE even though nothing else shares
        // this context: the browser can reset real GL state behind our back
        // (window blur/focus GPU housekeeping), and with the flag off
        // Effekseer trusts its internal state cache and never re-asserts
        // depth/cull state -- translucent back-face "candy striping" on 3D
        // effects after refocusing the window. With the flag on, Effekseer
        // re-asserts its render state around every draw.
        const overlay = this._effekseerCanvas;
        if (!overlay) {
            console.error("Effekseer: overlay canvas missing; not initializing");
            return;
        }
        const opts = { premultipliedAlpha: false, alpha: true, powerPreference: this.gpuPowerPreference };
        const efxGL = overlay.getContext("webgl", opts) ||
                      overlay.getContext("experimental-webgl", opts);
        if (!efxGL) {
            console.error("Effekseer: failed to obtain WebGL1 context on overlay canvas");
            return;
        }
        this._effekseerGL = efxGL;
        this._effekseer = effekseer.createContext();
        if (this._effekseer) {
            this._effekseer.init(efxGL, this._overlayEffekseerSettings());
            // ...but only until the first draw has re-asserted it. Reading
            // the state back is a synchronous round trip to the GPU process
            // per draw (15 ms a frame measured beside a 3D map), and this
            // context is Effekseer's alone. Re-armed on focus/visibility,
            // the events behind the reset that made the flag necessary.
            this.rearmEffekseerState();
            this._listenEffekseerStateResets();
        }
    } catch (e) {
        console.error("Graphics._createEffekseerContext failed:", e);
    }
};

/** Make the next Effekseer draw read back and restore the context's GL state. */
Graphics.rearmEffekseerState = function() {
    if (!this._effekseer) return;
    this._effekseerRestorePending = true;
    try { this._effekseer.setRestorationOfStatesFlag(true); } catch (e) {}
};

/** After `endDraw()`: the restoring draw has happened, stop paying for it. */
Graphics.settleEffekseerState = function() {
    if (!this._effekseerRestorePending || !this._effekseer) return;
    this._effekseerRestorePending = false;
    try { this._effekseer.setRestorationOfStatesFlag(false); } catch (e) {}
};

Graphics._listenEffekseerStateResets = function() {
    if (this._effekseerStateListening) return;
    this._effekseerStateListening = true;
    window.addEventListener("focus", () => this.rearmEffekseerState());
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) this.rearmEffekseerState();
    });
    const overlay = this._effekseerCanvas;
    if (overlay) {
        // Taking the loss is what lets the browser give the context back.
        overlay.addEventListener("webglcontextlost", event => event.preventDefault());
        // The HDR overlay's targets die with the context.
        overlay.addEventListener("webglcontextlost", () => globalThis.ReactorHdrOverlay?.contextLost());
        overlay.addEventListener("webglcontextrestored", () => this._restoreEffekseerContext());
    }
};

/**
 * The overlay's context came back after a loss: effects loaded into the old
 * one are gone with it, so a new Effekseer context starts and every effect
 * loads again on its next play. Effects playing at the loss end there.
 */
Graphics._restoreEffekseerContext = function() {
    const gl = this._effekseerGL;
    if (!gl || !window.effekseer || gl.isContextLost()) return;
    globalThis.ReactorHdrOverlay?.contextRestored();
    // The copy pass's program, buffer and texture belonged to the lost context: made again at its next use.
    this._efxBlit = null;
    try {
        const context = effekseer.createContext();
        if (!context) return;
        context.init(gl, this._overlayEffekseerSettings());
        const old = this._effekseer;
        const loadAgain = typeof Sprite_Animation !== "undefined"
            ? Sprite_Animation.overlayReplaced(globalThis.SceneManager?._scene, old) : null;
        this._effekseer = context;
        if (typeof EffectManager !== "undefined") EffectManager._cache = {};
        // The old one's memory is Effekseer's own (WebAssembly): nothing else frees it.
        try { if (old) effekseer.releaseContext(old); } catch (e) { /* its GL objects went with the context */ }
        this.rearmEffekseerState();
        loadAgain?.();
    } catch (e) {
        console.error("Graphics._restoreEffekseerContext failed:", e);
    }
};

//:::::::::::::::::::::::::::::::::::::::::::::::::::::::::
// FPSCounter
//
// This is based on Darsain's FPSMeter which is under the MIT license.
// The original can be found at https://github.com/Darsain/fpsmeter.

Graphics.FPSCounter = function() {
    this.initialize(...arguments);
};

Graphics.FPSCounter.prototype.initialize = function() {
    this._tickCount = 0;
    this._frameTime = 100;
    this._frameStart = 0;
    this._lastLoop = performance.now();
    this._sampleStart = this._lastLoop;
    this._presented = 0;
    this._showFps = true;
    this.fps = 0;
    this.duration = 0;
    this._createElements();
    this._update();
};

Graphics.FPSCounter.prototype.startTick = function() {
    this._frameStart = performance.now();
};

// Count new pictures, rather than ticker callbacks which can reuse the same world frame.
Graphics.FPSCounter.prototype.endTick = function(presented = true) {
    const time = performance.now();
    if (presented) { this._presented++; this._presentedTotal = (this._presentedTotal || 0) + 1; }
    const elapsed = time - this._sampleStart;
    if (elapsed >= 500) {
        this.fps = this._presented * 1000 / elapsed;
        this._presented = 0;
        this._sampleStart = time;
    }
    this.duration = Math.max(0, time - this._frameStart);
    this._lastLoop = time;
    if (this._tickCount++ % 15 === 0) this._update();
};

Graphics.FPSCounter.prototype.switchMode = function() {
    if (this._boxDiv.style.display === "none") {
        this._boxDiv.style.display = "flex";
        this._showFps = true;
    } else if (this._showFps) {
        this._showFps = false;
    } else {
        this._boxDiv.style.display = "none";
    }
    this._update();
};

Graphics.FPSCounter.prototype._createElements = function() {
    this._boxDiv = document.createElement("div");
    this._rowDiv = document.createElement("div");
    this._labelDiv = document.createElement("div");
    this._modeDiv = document.createElement("div");
    this._numberDiv = document.createElement("div");
    this._boxDiv.id = "fpsCounterBox";
    this._labelDiv.id = "fpsCounterLabel";
    this._modeDiv.id = "fpsCounterMode";
    this._numberDiv.id = "fpsCounterNumber";
    // RPG Maker MZ ships the counter's CSS in its stock css/game.css, and
    // projects created from MZ carry that file. Its #fpsCounterBox/Label/
    // Number rules position the pieces absolutely with paddings and fixed
    // heights, so every property those rules set is reset inline here —
    // an inline declaration beats an id selector; an unset one is lost to it.
    // Reactor's own generated index.html has no such sheet, and the inline
    // styles also stop the counter rendering unpositioned behind the game
    // canvas (z-index 1) and Effekseer overlay (z-index 2).
    //
    // Laid out with flex so the box sizes to its content and every line
    // is centred in it, as the rows beneath are (owner, 2026-11-17: the
    // number sat crammed to the right): the number and its unit share a
    // baseline ("144 FPS"), the renderer mode on its own lines beneath.
    const reset =
        "position:static; top:auto; left:auto; right:auto; bottom:auto;" +
        "width:auto; height:auto; margin:0; padding:0; opacity:1;" +
        "text-align:left; text-shadow:none; white-space:nowrap;" +
        "font-family:rmmz-numberfont,monospace;";
    this._boxDiv.style.cssText =
        reset +
        "position:absolute; top:8px; left:8px; box-sizing:border-box;" +
        "min-width:90px; padding:6px 10px;" +
        "display:none; flex-direction:column; align-items:center;" +
        "background:rgba(16,16,24,0.72); border-radius:8px;" +
        "box-shadow:0 1px 4px rgba(0,0,0,0.4); z-index:2147483647;" +
        "pointer-events:none;";
    this._rowDiv.style.cssText =
        reset + "display:flex; align-items:baseline; column-gap:5px;";
    this._numberDiv.style.cssText =
        reset + "font-size:22px; line-height:24px; color:#fff;" +
        "font-variant-numeric:tabular-nums;";
    this._labelDiv.style.cssText =
        reset + "font-size:11px; line-height:12px; letter-spacing:1px;" +
        "color:rgba(255,255,255,0.7);";
    // Renderer mode on its own line under the number, the way RPG Maker's
    // meter reported "WebGL mode" / "Canvas mode"; under it the graphics
    // device and the backend it is reached through, a line each
    // (white-space:pre-line), so the box is as wide as its longest line and
    // not as all three in a row.
    this._modeDiv.style.cssText =
        reset + "align-self:stretch; text-align:center; margin-top:2px;" +
        "font-size:9px; line-height:11px; letter-spacing:1px; white-space:pre-line;" +
        "color:rgba(255,255,255,0.55);";
    this._rowDiv.appendChild(this._numberDiv);
    this._rowDiv.appendChild(this._labelDiv);
    this._boxDiv.appendChild(this._rowDiv);
    this._boxDiv.appendChild(this._modeDiv);
    document.body.appendChild(this._boxDiv);
};

Graphics.FPSCounter.prototype._update = function() {
    // Under the frame limit, the frames a second the frame's work would allow; short of the monitor's, the frames that came (Graphics.FrameLimit).
    const count = this._showFps ? (Graphics.FrameLimit ? Graphics.FrameLimit.shown(this.fps) : this.fps) : this.duration;
    this._labelDiv.textContent = this._showFps ? "FPS" : "ms";
    this._numberDiv.textContent = count.toFixed(0);
    // The PIXI app initializes asynchronously, so the mode is read here
    // (every 15 ticks) rather than once at creation. Blank until known.
    const app = Graphics.app;
    const isWebGPU = typeof Reactor3D !== "undefined" && typeof Reactor3D.isWebGPU === "function" && Reactor3D.isWebGPU();
    let mode = isWebGPU ? "WebGPU" : (app && app.renderer ? Graphics.rendererModeName(app.renderer) : "");
    // And what draws it: a graphics card, or the browser drawing in software when it could not get one
    // (SwiftShader, llvmpipe), which runs a quiet map fast and a crowd at a crawl.
    // Each on a line of its own: "WebGL", "Iris Xe Graphics", "OpenGL" (or "WebGPU", GPU name, "Dawn").
    let device = mode && app && app.renderer ? Graphics.graphicsDeviceName(app.renderer) : "";
    if (!device && isWebGPU && Reactor3D.WebGPU && Reactor3D.WebGPU._adapterInfo) {
        const ai = Reactor3D.WebGPU._adapterInfo;
        device = [ai.vendor, ai.architecture].filter(Boolean).join(" ");
    }
    if (device) mode += "\n" + device;
    const backend = isWebGPU ? Graphics.webgpuBackendName() : (device ? Graphics.graphicsBackendName() : "");
    if (backend) mode += "\n" + backend;
    if (this._modeDiv.textContent !== mode) this._modeDiv.textContent = mode;
};

/**
 * Underlying native graphics API that Chromium's Dawn WebGPU backend drives on this platform:
 * "Dawn (Direct3D 12)" on Windows (or "Dawn (Vulkan)" if Vulkan is forced), "Dawn (Metal)" on macOS,
 * "Dawn (Vulkan)" on Linux, or "Dawn" when unknown.
 */
Graphics.webgpuBackendName = function() {
    if (this._webgpuBackendName !== undefined) return this._webgpuBackendName;
    let argv = "";
    try {
        if (typeof nw !== "undefined" && nw && nw.App && Array.isArray(nw.App.fullArgv)) {
            argv = nw.App.fullArgv.join(" ");
        } else if (typeof process !== "undefined" && process && Array.isArray(process.argv)) {
            argv = process.argv.join(" ");
        }
    } catch (e) { /* ignore */ }
    const plat = (typeof process !== "undefined" && process && process.platform)
        ? String(process.platform)
        : (typeof navigator !== "undefined" ? String(navigator.platform || navigator.userAgent || "") : "");
    let api = "";
    if (/--use-angle=vulkan|--enable-vulkan|--use-vulkan|--enable-features=[^\s]*Vulkan/i.test(argv)) {
        api = "Vulkan";
    } else if (/^darwin$|mac/i.test(plat)) {
        api = "Metal";
    } else if (/^win32$|win/i.test(plat)) {
        api = "Direct3D 12";
    } else if (/^linux$|linux/i.test(plat)) {
        api = "Vulkan";
    }
    this._webgpuBackendName = api ? ("Dawn (" + api + ")") : "Dawn";
    return this._webgpuBackendName;
};


/** The graphics device's name, short ("RTX 5070", "SwiftShader"), read once; "" when it will not say. */
Graphics.graphicsDeviceName = function(renderer) {
    if (this._deviceName !== undefined) return this._deviceName;
    let name = "";
    try {
        const gl = renderer && (renderer.gl || (renderer.context && renderer.context.gl));
        if (!gl) return "";
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        name = String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || "");
    } catch (e) {
        name = "";
    }
    this._deviceString = name;
    const software = /SwiftShader|llvmpipe|softpipe|Software/i.exec(name);
    if (software) return (this._deviceName = "software (" + software[0] + ")");
    // "ANGLE (NVIDIA, NVIDIA GeForce RTX 5070/PCIe/SSE2, OpenGL 4.5.0)" -> "RTX 5070".
    const inner = /^ANGLE \((.*)\)$/.exec(name);
    if (inner) { const parts = inner[1].split(", "); name = parts.length > 1 ? parts[1] : parts[0]; }
    // "Vulkan 1.4.323 (Intel(R) Iris(R) Xe Graphics (0x00009A49))": the card is what stands in the brackets.
    const vulkan = /^Vulkan [\d.]+ \((.*)\)$/.exec(name);
    if (vulkan) name = vulkan[1];
    name = name.replace(/\/PCIe.*$|\(R\)|\(TM\)|NVIDIA |GeForce |AMD |Intel |Mesa |ANGLE Metal Renderer: |Direct3D\d+(on\d+)?( [vp]s_\d+_\d+)*|, D3D11.*$|,? ?OpenGL( ES)? [\d.]+.*$|\(0x[0-9A-Fa-f]+\)/g, "").replace(/\s+/g, " ").trim();
    this._deviceName = name.slice(0, 32);
    return this._deviceName;
};

/**
 * How the browser reaches the graphics device, as its renderer string says ("Direct3D 11", "Direct3D 11 on 12",
 * "OpenGL", "Vulkan", "Metal"); "" where it does not say or draws in software. Read after graphicsDeviceName.
 */
Graphics.graphicsBackendName = function() {
    const s = String(this._deviceString || "");
    if (!s || /SwiftShader|llvmpipe|softpipe|Software/i.test(s)) return "";
    const d3d = /Direct3D(\d+)(?:on(\d+))?/i.exec(s);
    if (d3d) return "Direct3D " + d3d[1] + (d3d[2] ? " on " + d3d[2] : "");
    if (/Vulkan/i.test(s)) return "Vulkan";
    if (/Metal/i.test(s)) return "Metal";
    if (/OpenGL ES/i.test(s)) return "OpenGL ES";
    if (/OpenGL/i.test(s)) return "OpenGL";
    return "";
};

/**
 * On Vulkan an array texture is filled a layer at a call.
 *
 * One `texSubImage3D` that fills many layers of a wide 32-bit float array texture, made between two draws of a
 * frame, loses the graphics device on ANGLE's Vulkan backend under Windows (Intel Iris Xe, driver 32.0.101.7088,
 * NW.js 0.107, 2026-11-16): "The logical or physical device has been lost" at the next submit, the browser starts
 * its graphics process again and the game's canvas stays white. That is how three.js sends a mesh's morph targets
 * (`WebGLMorphtargets`: one float array texture, a layer a target, made at the mesh's first draw), so the Demo died a
 * second or two into its first 3D map, at the first character with a morphed face. Measured on a bare WebGL page,
 * nothing of the engine in it: 11289 x 1 x 24 and 16384 x 2 x 28 RGBA32F lose the device; the same sent a layer at
 * a call does not, nor do 8192 x 1 x 24, 4096 x 4 x 24, 11289 x 1 x 2, half floats, or the same texture made before
 * the frame's first draw. Where the edge lies between those is not known, so every such upload is split: the
 * same pixels, `depth` calls for one. Other backends are left as they are.
 *
 * Left alone: an upload from a pixel buffer or an image, one whose rows are padded or whose pixel store skips or
 * strides (the layers would not start where this reckons), and packed pixel types.
 */
Graphics.LayerUploads = {
    enabled: true,
    /** Uploads sent a layer at a call so far. */
    split: 0,
    _vulkan: typeof WeakMap !== "undefined" ? new WeakMap() : null,

    /** Whether `gl` draws through ANGLE's Vulkan backend; asked once a context. */
    vulkan(gl) {
        const known = this._vulkan;
        if (!known) return false;
        let is = known.get(gl);
        if (is === undefined) {
            is = false;
            try {
                const info = gl.getExtension("WEBGL_debug_renderer_info");
                is = /Vulkan/i.test(String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || ""));
            } catch (error) { is = false; }
            known.set(gl, is);
        }
        return is;
    },

    /**
     * How many of `source`'s elements one layer of `width` by `height` takes, or 0 where the upload must go as it
     * came: a source that is no plain typed array of the pixel type, padded rows, a pixel store that skips or strides.
     */
    layerLength(gl, width, height, format, type, source) {
        if (!source || !ArrayBuffer.isView(source) || source instanceof DataView) return 0;
        const size = source.BYTES_PER_ELEMENT;
        // FLOAT, UNSIGNED_INT, INT: four bytes; HALF_FLOAT, UNSIGNED_SHORT, SHORT: two; UNSIGNED_BYTE, BYTE: one.
        const wanted = type === 0x1406 || type === 0x1405 || type === 0x1404 ? 4 : type === 0x140B || type === 0x1403 || type === 0x1402 ? 2 : type === 0x1401 || type === 0x1400 ? 1 : 0;
        if (!wanted || wanted !== size) return 0;
        // RGBA, RGBA_INTEGER; RGB, RGB_INTEGER; RG, RG_INTEGER, LUMINANCE_ALPHA; RED, RED_INTEGER, ALPHA, LUMINANCE, DEPTH_COMPONENT.
        const parts = format === 0x1908 || format === 0x8D99 ? 4 : format === 0x1907 || format === 0x8D98 ? 3 : format === 0x8227 || format === 0x8228 || format === 0x190A ? 2
            : format === 0x1903 || format === 0x8D94 || format === 0x1906 || format === 0x1909 || format === 0x1902 ? 1 : 0;
        if (!parts) return 0;
        const row = width * parts;
        // UNPACK_ALIGNMENT; UNPACK_ROW_LENGTH, UNPACK_IMAGE_HEIGHT, UNPACK_SKIP_PIXELS, UNPACK_SKIP_ROWS, UNPACK_SKIP_IMAGES.
        if ((row * size) % (gl.getParameter(0x0CF5) || 4)) return 0;
        if (gl.getParameter(0x0CF2) || gl.getParameter(0x806E) || gl.getParameter(0x0CF4) || gl.getParameter(0x0CF3) || gl.getParameter(0x806D)) return 0;
        return row * height;
    },

    install() {
        if (typeof WebGL2RenderingContext === "undefined" || this._installed) return;
        const proto = WebGL2RenderingContext.prototype, real = proto.texSubImage3D, uploads = this;
        if (typeof real !== "function") return;
        this._installed = true;
        proto.texSubImage3D = function(target, level, x, y, z, width, height, depth, format, type, source, offset) {
            // (TEXTURE_2D_ARRAY, from a typed array, more than one layer.)
            if (uploads.enabled && target === 0x8C1A && depth > 1 && arguments.length >= 11 && uploads.vulkan(this)) {
                const from = offset > 0 ? offset : 0, each = uploads.layerLength(this, width, height, format, type, source);
                if (each > 0 && source.length - from >= each * depth) {
                    for (let layer = 0; layer < depth; layer++) real.call(this, target, level, x, y, z + layer, width, height, 1, format, type, source, from + layer * each);
                    uploads.split++;
                    return;
                }
            }
            return real.apply(this, arguments);
        };
    }
};
Graphics.LayerUploads.install();

/**
 * "WebGL", "WebGPU", or "Canvas" for a PIXI renderer, or "" when it cannot
 * be told. Polymorphic across PIXI versions: v8 renderers carry a `name`
 * ("webgl"/"webgpu") and `RendererType` (1 WebGL, 2 WebGPU, 4 Canvas), v5-v7
 * use `PIXI.RENDERER_TYPE` (1 WebGL, 2 Canvas) — the numbers collide, so the
 * string is preferred and the enum is read from whichever PIXI is loaded.
 */
Graphics.rendererModeName = function(renderer) {
    if (!renderer) return "";
    const names = { webgl: "WebGL", webgpu: "WebGPU", canvas: "Canvas" };
    if (typeof renderer.name === "string" && names[renderer.name.toLowerCase()]) {
        return names[renderer.name.toLowerCase()];
    }
    const pixi = typeof PIXI !== "undefined" ? PIXI : null;
    const type = renderer.type;
    if (typeof type === "number") {
        const v8 = pixi && pixi.RendererType;
        const legacy = pixi && pixi.RENDERER_TYPE;
        if (v8) {
            if (type === v8.WEBGPU) return "WebGPU";
            if (type === v8.WEBGL) return "WebGL";
            if (type === v8.CANVAS) return "Canvas";
        } else if (legacy) {
            if (type === legacy.WEBGL) return "WebGL";
            if (type === legacy.CANVAS) return "Canvas";
        }
    }
    if (renderer.gl || renderer.context instanceof WebGLRenderingContext ||
        (typeof WebGL2RenderingContext !== "undefined" &&
            renderer.context instanceof WebGL2RenderingContext)) {
        return "WebGL";
    }
    if (renderer.context && typeof renderer.context.fillRect === "function") return "Canvas";
    return "";
};

//-----------------------------------------------------------------------------
/**
 * The point class.
 *
 * @class
 * @extends PIXI.Point
 * @param {number} x - The x coordinate.
 * @param {number} y - The y coordinate.
 */
function Point() {
    this.initialize(...arguments);
}

Point.prototype = Object.create(PIXI.Point.prototype);
Point.prototype.constructor = Point;

Point.prototype.initialize = function(x, y) {
    // v8's Point is two fields. Going through the ES5-to-ES6 bridge built a
    // throwaway instance and copied it, for every point the engine makes
    // every frame; the fields are set here directly.
    if (PIXI.TextureSource) {
        this.x = x || 0;
        this.y = y || 0;
        return;
    }
    PIXISuper(PIXI.Point, this, [x, y]);
};

//-----------------------------------------------------------------------------
/**
 * The rectangle class.
 *
 * @class
 * @extends PIXI.Rectangle
 * @param {number} x - The x coordinate for the upper-left corner.
 * @param {number} y - The y coordinate for the upper-left corner.
 * @param {number} width - The width of the rectangle.
 * @param {number} height - The height of the rectangle.
 */
function Rectangle() {
    this.initialize(...arguments);
}

Rectangle.prototype = Object.create(PIXI.Rectangle.prototype);
Rectangle.prototype.constructor = Rectangle;

Rectangle.prototype.initialize = function(x, y, width, height) {
    // As for Point: v8's Rectangle is four numbers and a type tag.
    if (PIXI.TextureSource) {
        this.type = "rectangle";
        this.x = Number(x) || 0;
        this.y = Number(y) || 0;
        this.width = Number(width) || 0;
        this.height = Number(height) || 0;
        return;
    }
    PIXISuper(PIXI.Rectangle, this, [x, y, width, height]);
};

//-----------------------------------------------------------------------------
/**
 * The basic object that represents an image.
 *
 * @class
 * @param {number} width - The width of the bitmap.
 * @param {number} height - The height of the bitmap.
 */
function Bitmap() {
    this.initialize(...arguments);
}

Bitmap.prototype.initialize = function(width, height) {
    this._canvas = null;
    this._context = null;
    this._baseTexture = null;
    this._image = null;
    this._url = "";
    this._urls = [];
    this._urlIndex = 0;
    this._objectUrl = null;
    this._animatedImage = false;
    this._animation = null;
    this._animationDecodeUrl = "";
    this._paintOpacity = 255;
    // pixel-art projects (System.json advanced.pixelatedRendering) sample every texture nearest, so a scaled or
    // moving sprite keeps hard pixels instead of blurring between them
    this._smooth = !(typeof $dataSystem !== "undefined" && $dataSystem?.advanced?.pixelatedRendering === true);
    this._loadListeners = [];

    // "none", "loading", "loaded", or "error"
    this._loadingState = "none";

    if (width > 0 && height > 0) {
        this._createCanvas(width, height);
    }

    /**
     * The face name of the font.
     *
     * @type string
     */
    this.fontFace = "sans-serif";

    /**
     * The size of the font in pixels.
     *
     * @type number
     */
    this.fontSize = 16;

    /**
     * Whether the font is bold.
     *
     * @type boolean
     */
    this.fontBold = false;

    /**
     * Whether the font is italic.
     *
     * @type boolean
     */
    this.fontItalic = false;

    /**
     * The color of the text in CSS format.
     *
     * @type string
     */
    this.textColor = "#ffffff";

    /**
     * The color of the outline of the text in CSS format.
     *
     * @type string
     */
    this.outlineColor = "rgba(0, 0, 0, 0.5)";

    /**
     * The width of the outline of the text.
     *
     * @type number
     */
    this.outlineWidth = Bitmap.defaultOutlineWidth();
};

/** System.json advanced.textOutlineWidth (a 16 px game draws a 1 px shadow); 3 when the data is not loaded. */
Bitmap.defaultOutlineWidth = function() {
    const advanced = typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.advanced;
    return advanced && typeof advanced.textOutlineWidth === "number" ? advanced.textOutlineWidth : 3;
};

/**
 * Loads a image file.
 *
 * @param {string} url - The image url of the texture.
 * @returns {Bitmap} The new bitmap object.
 */
Bitmap.load = function(url, fallbackUrls) {
    const bitmap = Object.create(Bitmap.prototype);
    bitmap.initialize();
    bitmap._urls = [url].concat(fallbackUrls || []).filter((value, index, values) =>
        value && values.indexOf(value) === index);
    bitmap._url = bitmap._urls[0] || "";
    bitmap._startLoading();
    return bitmap;
};

/**
 * Takes a snapshot of the game screen.
 *
 * @param {Stage} stage - The stage object.
 * @returns {Bitmap} The new bitmap object.
 */
Bitmap.snap = function(stage) {
    const width = Math.max(1, Math.floor(Number(Graphics.width) || 0));
    const height = Math.max(1, Math.floor(Number(Graphics.height) || 0));
    if (stage && Bitmap.SNAP_ON_CARD && PIXI.TextureSource) return Bitmap._snapOnCard(stage, width, height);
    const bitmap = new Bitmap(width, height);
    // On WebGPU direct compositing, #reactor3dCanvas sits directly behind transparent #gameCanvas rather than
    // inside Pixi's stage. Render a fresh 3D frame into #reactor3dCanvas and composite it beneath Pixi's stage
    // so encounter shatter, menu blur backgrounds, and transfer zoom capture the real 3D scene instead of black!
    if (stage && typeof Reactor3D !== "undefined" && Reactor3D && Reactor3D.isWebGPU && Reactor3D.isWebGPU()) {
        try {
            const ss = stage._spriteset;
            let vp = null;
            if (ss && ss._reactor3d && ss._reactor3d.viewport && ss._reactor3d.viewport.isWebGPU && ss._reactor3d.viewport.isWebGPU()) {
                vp = ss._reactor3d.viewport;
                if (typeof ss.drawReactor3D === "function") ss.drawReactor3D(ss._reactor3d);
            } else if (ss && ss._reactorRoom && ss._reactorRoom.view && ss._reactorRoom.view.isWebGPU && ss._reactorRoom.view.isWebGPU()) {
                vp = ss._reactorRoom.view;
                if (typeof ss._reactorRoom.render === "function") ss._reactorRoom.render();
            }
            const c3d = vp && vp.canvas ? vp.canvas() : null;
            if (c3d && c3d.width > 0 && c3d.height > 0 && !vp._detached) {
                bitmap.context.drawImage(c3d, 0, 0, width, height);
            }
        } catch (error) { /* proceed with Pixi stage snap */ }
    }
    const renderTexture = PIXI.TextureSource
        ? PIXI.RenderTexture.create({ width: width, height: height, resolution: 1 })
        : PIXI.RenderTexture.create(width, height);
    if (stage) {
        const renderer = Graphics.app.renderer;
        if (PIXI.TextureSource) {
            // v8: positional (container, target) is deprecated; use options.
            renderer.render({ container: stage, target: renderTexture });
        } else {
            renderer.render(stage, renderTexture);
        }
        stage.worldTransform.identity();
        const canvas = renderer.extract.canvas(renderTexture);
        bitmap.context.drawImage(canvas, 0, 0);
        canvas.width = 0;
        canvas.height = 0;
    }
    renderTexture.destroy(PIXI.TextureSource ? true : { destroyBase: true });
    bitmap.baseTexture.update();
    return bitmap;
};

/**
 * True keeps a snapshot on the graphics card until something reads it. Off, every snapshot is copied into a canvas as
 * it is taken: a test game with this on stopped responding once in its menus, and the cause was not found.
 */
Bitmap.SNAP_ON_CARD = false;

/**
 * A snapshot that stays on the graphics card.
 *
 * Most are only drawn, as the blurred picture behind a menu. Reading one back makes the game wait for the card, and
 * the canvas then goes up again. Here the drawn texture is the bitmap's own, and the canvas is made when something
 * first asks for it (`canvas`, `context`, a drawing method, a plugin's `_canvas`). The texture is then fed from that
 * canvas, so a sprite already showing the snapshot also shows what is drawn on it.
 */
Bitmap._snapOnCard = function(stage, width, height) {
    const renderer = Graphics.app.renderer;
    const target = PIXI.RenderTexture.create({ width: width, height: height, resolution: 1 });
    renderer.render({ container: stage, target: target });
    stage.worldTransform.identity();
    const bitmap = new Bitmap();
    const base = new PIXI.BaseTexture(target.source);
    base.mipmap = false;
    base.width = width;
    base.height = height;
    target.source.label = "snapshot " + width + "x" + height;
    bitmap._baseTexture = base;
    bitmap._updateScaleMode();
    const own = (name, get, set) => Object.defineProperty(bitmap, name, { configurable: true, enumerable: true, get: get, set: set });
    const plain = (name, value) => Object.defineProperty(bitmap, name, { configurable: true, enumerable: true, writable: true, value: value });
    const settle = (canvas, context) => {
        plain("_canvas", canvas);
        plain("_context", context);
        delete bitmap.width;
        delete bitmap.height;
        delete bitmap.destroy;
    };
    const read = () => {
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        canvas.width = width;
        canvas.height = height;
        settle(canvas, context);
        const copy = renderer.extract.canvas(target);
        context.drawImage(copy, 0, 0);
        copy.width = 0;
        copy.height = 0;
        const source = target.source;
        source.resource = canvas;
        source.uploadMethodId = "image";
        base._rawResource = canvas;
        base.resource = { source: canvas, update: () => base.update() };
    };
    own("_canvas", () => { read(); return bitmap._canvas; }, value => settle(value, null));
    own("_context", () => { read(); return bitmap._context; }, value => plain("_context", value));
    own("width", () => width);
    own("height", () => height);
    bitmap.destroy = function() {
        settle(null, null);
        this.destroy();
    };
    return bitmap;
};

/**
 * Checks whether the bitmap is ready to render.
 *
 * @returns {boolean} True if the bitmap is ready to render.
 */
Bitmap.prototype.isReady = function() {
    const ready = this._loadingState === "loaded" || this._loadingState === "none";
    if (!ready && this._url) {
        // Whoever polls a not-ready bitmap is gating on it — keep it under
        // watchdog protection here, at the Bitmap level: manager-level
        // isReady() implementations get replaced wholesale by plugins,
        // which would blind any watchdog living there.
        Bitmap._loadWatchList = Bitmap._loadWatchList || [];
        if (Bitmap._loadWatchList.indexOf(this) < 0) {
            Bitmap._loadWatchList.push(this);
        }
        Bitmap._sweepStalledLoads();
    }
    return ready;
};

Bitmap._sweepStalledLoads = function() {
    const list = Bitmap._loadWatchList;
    if (!list || list.length === 0) return;
    const now = performance.now();
    // Poll-driven sweeps (every isReady() while a scene gates on N loading
    // bitmaps) made recovery O(N²) per frame; the 10s stall threshold
    // doesn't need sub-quarter-second resolution.
    if (Bitmap._lastSweepTime && now - Bitmap._lastSweepTime < 250) return;
    Bitmap._lastSweepTime = now;
    for (let i = list.length - 1; i >= 0; i--) {
        const bitmap = list[i];
        if (bitmap._loadingState === "loaded" || bitmap._loadingState === "none" ||
            bitmap._degradedToBlank || bitmap._watchDropped) {
            list.splice(i, 1);
            continue;
        }
        if (!bitmap._loadStartTime) {
            bitmap._loadStartTime = now;
            continue;
        }
        if (now - bitmap._loadStartTime < 10000) continue;
        bitmap._loadStartTime = now;
        bitmap._loadAttempts = bitmap._loadAttempts || 0;
        if (bitmap._loadingState === "error") {
            // A real onerror fired. Retry a few times, then degrade to a
            // blank canvas with a loud log: plugin caches that gate scene
            // readiness would otherwise deadlock the game on one missing
            // image.
            if (bitmap._loadAttempts < 3) {
                console.warn("Bitmap: load error, retrying " + bitmap._url + " (attempt " + bitmap._loadAttempts + ")");
                bitmap.retry();
            } else {
                console.error("Bitmap: '" + bitmap._url + "' failed to load after retries; continuing with a BLANK image. Check that the file exists.");
                bitmap._degradedToBlank = true;
                bitmap._loadingState = "none";
                bitmap._createCanvas(32, 32);
                bitmap._callLoadListeners();
                list.splice(i, 1);
            }
        } else {
            // Silent stall (no onload, no onerror): always transient —
            // retry indefinitely.
            console.warn("Bitmap: stalled load, retrying " + bitmap._url + " (attempt " + bitmap._loadAttempts + ")");
            bitmap._startLoading();
        }
    }
};

/**
 * Checks whether a loading error has occurred.
 *
 * @returns {boolean} True if a loading error has occurred.
 */
Bitmap.prototype.isError = function() {
    return this._loadingState === "error";
};

/**
 * The url of the image file.
 *
 * @readonly
 * @type string
 * @name Bitmap#url
 */
Object.defineProperty(Bitmap.prototype, "url", {
    get: function() {
        return this._url;
    },
    configurable: true
});

/**
 * The base texture that holds the image.
 *
 * @readonly
 * @type PIXI.BaseTexture
 * @name Bitmap#baseTexture
 */
Object.defineProperty(Bitmap.prototype, "baseTexture", {
    get: function() {
        return this._baseTexture;
    },
    configurable: true
});

/**
 * The bitmap image.
 *
 * @readonly
 * @type HTMLImageElement
 * @name Bitmap#image
 */
Object.defineProperty(Bitmap.prototype, "image", {
    get: function() {
        return this._image;
    },
    configurable: true
});

/**
 * The bitmap canvas.
 *
 * @readonly
 * @type HTMLCanvasElement
 * @name Bitmap#canvas
 */
Object.defineProperty(Bitmap.prototype, "canvas", {
    get: function() {
        this._ensureCanvas();
        // Outside code may draw on it: uploads of this bitmap stay whole (Bitmap.partialUploads).
        this._rrLent = true;
        return this._canvas;
    },
    configurable: true
});

/**
 * The 2d context of the bitmap canvas.
 *
 * @readonly
 * @type CanvasRenderingContext2D
 * @name Bitmap#context
 */
Object.defineProperty(Bitmap.prototype, "context", {
    get: function() {
        this._ensureCanvas();
        // Outside code may draw with it: uploads of this bitmap stay whole (Bitmap.partialUploads).
        this._rrLent = true;
        return this._context;
    },
    configurable: true
});

/**
 * The width of the bitmap.
 *
 * @readonly
 * @type number
 * @name Bitmap#width
 */
Object.defineProperty(Bitmap.prototype, "width", {
    get: function() {
        const image = this._canvas || this._image;
        return image ? image.width : 0;
    },
    configurable: true
});

/**
 * The height of the bitmap.
 *
 * @readonly
 * @type number
 * @name Bitmap#height
 */
Object.defineProperty(Bitmap.prototype, "height", {
    get: function() {
        const image = this._canvas || this._image;
        return image ? image.height : 0;
    },
    configurable: true
});

/**
 * The rectangle of the bitmap.
 *
 * @readonly
 * @type Rectangle
 * @name Bitmap#rect
 */
Object.defineProperty(Bitmap.prototype, "rect", {
    get: function() {
        return new Rectangle(0, 0, this.width, this.height);
    },
    configurable: true
});

/**
 * Whether the smooth scaling is applied.
 *
 * @type boolean
 * @name Bitmap#smooth
 */
Object.defineProperty(Bitmap.prototype, "smooth", {
    get: function() {
        return this._smooth;
    },
    set: function(value) {
        if (this._smooth !== value) {
            this._smooth = value;
            this._updateScaleMode();
        }
    },
    configurable: true
});

/**
 * The opacity of the drawing object in the range (0, 255).
 *
 * @type number
 * @name Bitmap#paintOpacity
 */
Object.defineProperty(Bitmap.prototype, "paintOpacity", {
    get: function() {
        return this._paintOpacity;
    },
    set: function(value) {
        if (this._paintOpacity !== value) {
            this._paintOpacity = value;
            this._drawingContext().globalAlpha = this._paintOpacity / 255;
        }
    },
    configurable: true
});

/**
 * Destroys the bitmap.
 */
Bitmap.prototype.destroy = function() {
    // A picture destroyed while it loads is let finish (something may still hold it across a map transfer and
    // wants the picture), but the stall watchdog stops watching it: nothing waits on it any more.
    this._watchDropped = true;
    this._revokeObjectUrl();
    this._animation = null;
    if (this._baseTexture) {
        Bitmap.releaseDecoded(this._baseTexture.source, false);
        this._baseTexture.destroy();
        this._baseTexture = null;
    }
    Bitmap.releaseBigTiles(this);
    this._destroyCanvas();
};

//-----------------------------------------------------------------------------
// A picture bigger than one texture.
//
// A graphics card takes a texture up to MAX_TEXTURE_SIZE a side: 16384 on most
// Windows machines and on Intel graphics. A parallax or an image layer drawn
// over a whole map passes that easily (6500 x 17000 for a map of 135 x 354
// tiles of 48 px); uploaded whole it fails, and the map shows black. Such a
// picture is cut once into squares that fit (`BIG_TILE` a side, a whole number
// of 16, 24, 32, 48 and 64 px tiles), kept with its bitmap, and a sprite or a
// tiling sprite that shows it draws the squares in view in place of its own
// texture (`BigTileLayer`). Only the squares on or near the screen are on the
// graphics card (`BigTileLayer.prototype.watch`, `Bitmap.sweepBigTiles`); the
// squares are small so that sending one there is short. A picture that fits is
// drawn as before. A picture drawn on after it was cut keeps the squares it had.

Bitmap.BIG_TILE = 768;
// How long a square no sprite wants stays on the card, in ms: walking back and
// forth over a square's edge does not send it again each time.
Bitmap.BIG_KEEP = 2000;
// Paced GPU eviction: unload at most BIG_SWEEP_MAX expired squares per BIG_SWEEP_MS
// so fast movement never destroys dozens of textures in one frame.
Bitmap.BIG_SWEEP_MAX = 4;
Bitmap.BIG_SWEEP_MS = 100;
Bitmap.BIG_GRID_FAST = true;
Bitmap._bigLive = new Set();
Bitmap._bigSweeper = null;
Bitmap._bigSweptAt = 0;
Bitmap._aheadFrame = -1;
// The largest side drawn as one texture; 0 asks the graphics card. Set lower
// to see the squares on a card that takes more.
Bitmap.maxTextureSide = 0;
Bitmap._limitGl = null;
Bitmap._limit = 0;
Bitmap._clearSource = null;

Bitmap.textureLimit = function() {
    if (Bitmap.maxTextureSide > 0) return Bitmap.maxTextureSide;
    const renderer = typeof Graphics !== "undefined" && Graphics.app && Graphics.app.renderer;
    const gl = renderer && renderer.gl;
    // A lost context answers null; most cards take 16384.
    if (!gl || (typeof gl.isContextLost === "function" && gl.isContextLost())) return Bitmap._limit || 16384;
    if (Bitmap._limitGl !== gl) {
        Bitmap._limitGl = gl;
        Bitmap._limit = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 16384;
    }
    return Bitmap._limit;
};

/** Whether this loaded, still picture is too big for one texture and is drawn in squares. */
Bitmap.prototype.isOversized = function() {
    if (!PIXI.TextureSource || this._animation || !this.isReady()) return false;
    const width = this.width, height = this.height;
    // WebGL 2 promises 2048: nothing smaller asks the card.
    if (width <= 2048 && height <= 2048) return false;
    const limit = Bitmap.textureLimit();
    return width > limit || height > limit;
};

/** A clear pixel: the texture of a sprite whose picture is drawn in squares. */
Bitmap.clearSource = function() {
    if (!Bitmap._clearSource) {
        Bitmap._clearSource = new PIXI.BufferImageSource({
            resource: new Uint8Array(4), width: 1, height: 1, label: "clear"
        });
    }
    return Bitmap._clearSource;
};

/** The squares of an oversized bitmap, cut once and kept with it (`Bitmap.destroy` lets them go). */
Bitmap.bigTilesOf = function(bitmap) {
    const image = bitmap && (bitmap._canvas || bitmap._image);
    const width = bitmap ? bitmap.width : 0;
    const height = bitmap ? bitmap.height : 0;
    if (!image || !(width > 0) || !(height > 0)) return null;
    const held = bitmap._rrBigTiles;
    if (held && held.image === image && held.width === width && held.height === height) return held;
    Bitmap.releaseBigTiles(bitmap);
    const side = Bitmap.BIG_TILE;
    const scaleMode = bitmap.smooth ? "linear" : "nearest";
    const list = [];
    list.side = side;
    list.cols = Math.ceil(width / side);
    list.rows = Math.ceil(height / side);
    const tiles = { image, width, height, side, list };
    for (let y = 0; y < height; y += side) {
        for (let x = 0; x < width; x += side) {
            const w = Math.min(side, width - x);
            const h = Math.min(side, height - y);
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            // Kept in memory, not on the card: the card holds only the squares in reach.
            canvas.getContext("2d", { willReadFrequently: true }).drawImage(image, x, y, w, h, 0, 0, w, h);
            const source = new PIXI.CanvasSource({
                resource: canvas,
                scaleMode,
                addressMode: "clamp-to-edge",
                autoGenerateMipmaps: false,
                label: (bitmap._url || "bitmap") + " @" + x + "," + y
            });
            list.push({ x, y, w, h, source, seen: 0, onCard: false });
        }
    }
    bitmap._rrBigTiles = tiles;
    return tiles;
};

/** A picture with squares a sprite wants: swept from now on, once a frame, before the frame is drawn. */
Bitmap.watchBigTiles = function(tiles) {
    Bitmap._bigLive.add(tiles);
    const renderer = typeof Graphics !== "undefined" && Graphics.app && Graphics.app.renderer;
    if (!renderer || !renderer.runners || !renderer.runners.prerender) return;
    if (Bitmap._bigSweeper && Bitmap._bigSweeper.renderer === renderer) return;
    Bitmap._bigSweeper = { renderer, prerender: () => Bitmap.sweepBigTiles(performance.now()) };
    renderer.runners.prerender.add(Bitmap._bigSweeper);
};

/** Take off the card the squares no sprite has wanted for BIG_KEEP ms, paced per sweep to avoid destroy spikes. */
Bitmap.sweepBigTiles = function(now) {
    const interval = Bitmap.BIG_SWEEP_MS > 0 ? Bitmap.BIG_SWEEP_MS : 250;
    if (now - Bitmap._bigSweptAt < interval) return;
    Bitmap._bigSweptAt = now;
    const budget = Bitmap.BIG_SWEEP_MAX > 0 ? Bitmap.BIG_SWEEP_MAX : Infinity;
    let unloaded = 0;
    for (const tiles of Bitmap._bigLive) {
        let left = 0;
        for (const tile of tiles.list) {
            if (!tile.onCard) continue;
            if (now - tile.seen > Bitmap.BIG_KEEP && unloaded < budget) {
                tile.onCard = false;
                unloaded++;
                if (!tile.source.destroyed) tile.source.unload();
            } else {
                left++;
            }
        }
        if (!left) Bitmap._bigLive.delete(tiles);
    }
};

/** Let go of an oversized bitmap's squares. */
Bitmap.releaseBigTiles = function(bitmap) {
    const tiles = bitmap && bitmap._rrBigTiles;
    if (!tiles) return;
    bitmap._rrBigTiles = null;
    Bitmap._bigLive.delete(tiles);
    for (const tile of tiles.list) {
        const canvas = tile.source.resource;
        tile.source.destroy();
        if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
        }
    }
};

/**
 * The places of a picture's squares in a view: `list` the squares ({x, y, w, h}
 * in the picture), the picture `width` x `height` repeated both ways, its pixel
 * (ox, oy) at the view's top left. Each place is written into `out` (reused):
 * which square, where in the view, and the part of the square shown. Returns
 * how many. A view inside the picture (a sprite's frame) is the same rule with
 * nothing repeated.
 */
Bitmap.bigTileCells = function(list, width, height, viewWidth, viewHeight, ox, oy, out) {
    if (!(viewWidth > 0) || !(viewHeight > 0) || !list.length) return 0;
    ox = ((ox % width) + width) % width;
    oy = ((oy % height) + height) % height;
    let count = 0;
    // O(visible) uniform-grid fast path when the view does not lap the picture: visits the exact same
    // tiles in row-major order without scanning off-screen squares.
    const side = Bitmap.BIG_GRID_FAST !== false ? list.side : 0;
    if (side > 0 && list.cols > 0 && list.rows > 0 && viewWidth < width && viewHeight < height) {
        const cols = list.cols, rows = list.rows;
        const rWrap = oy + viewHeight > height, cWrap = ox + viewWidth > width;
        const rA0 = 0, rA1 = rWrap ? Math.floor((oy + viewHeight - height - 1e-6) / side) : -1;
        const rB0 = Math.floor(oy / side), rB1 = rWrap ? rows - 1 : Math.min(rows - 1, Math.floor((oy + viewHeight - 1e-6) / side));
        const cA0 = 0, cA1 = cWrap ? Math.floor((ox + viewWidth - width - 1e-6) / side) : -1;
        const cB0 = Math.floor(ox / side), cB1 = cWrap ? cols - 1 : Math.min(cols - 1, Math.floor((ox + viewWidth - 1e-6) / side));
        for (let rPass = 0; rPass < 2; rPass++) {
            const r0 = rPass === 0 ? rA0 : rB0, r1 = rPass === 0 ? rA1 : rB1;
            if (r1 < r0) continue;
            const yShift = rPass === 0 ? height - oy : -oy;
            for (let r = r0; r <= r1; r++) {
                const rowBase = r * cols;
                for (let cPass = 0; cPass < 2; cPass++) {
                    const c0 = cPass === 0 ? cA0 : cB0, c1 = cPass === 0 ? cA1 : cB1;
                    if (c1 < c0) continue;
                    const xShift = cPass === 0 ? width - ox : -ox;
                    for (let c = c0; c <= c1; c++) {
                        const i = rowBase + c;
                        const tile = list[i];
                        const x = tile.x + xShift, y = tile.y + yShift;
                        const left = x > 0 ? x : 0, right = x + tile.w < viewWidth ? x + tile.w : viewWidth;
                        if (right <= left) continue;
                        const top = y > 0 ? y : 0, bottom = y + tile.h < viewHeight ? y + tile.h : viewHeight;
                        if (bottom <= top) continue;
                        const cell = out[count] || (out[count] = { tile: 0, x: 0, y: 0, fx: 0, fy: 0, w: 0, h: 0 });
                        cell.tile = i;
                        cell.x = left;
                        cell.y = top;
                        cell.fx = left - x;
                        cell.fy = top - y;
                        cell.w = right - left;
                        cell.h = bottom - top;
                        count++;
                    }
                }
            }
        }
        return count;
    }
    for (let i = 0; i < list.length; i++) {
        const tile = list[i];
        // The first lap of this square whose right (bottom) edge is in view.
        let x0 = tile.x - ox;
        while (x0 + tile.w - width > 0) x0 -= width;
        let y0 = tile.y - oy;
        while (y0 + tile.h - height > 0) y0 -= height;
        for (let x = x0; x < viewWidth; x += width) {
            const left = Math.max(0, x);
            const right = Math.min(viewWidth, x + tile.w);
            if (right <= left) continue;
            for (let y = y0; y < viewHeight; y += height) {
                const top = Math.max(0, y);
                const bottom = Math.min(viewHeight, y + tile.h);
                if (bottom <= top) continue;
                const cell = out[count] || (out[count] = { tile: 0, x: 0, y: 0, fx: 0, fy: 0, w: 0, h: 0 });
                cell.tile = i;
                cell.x = left;
                cell.y = top;
                cell.fx = left - x;
                cell.fy = top - y;
                cell.w = right - left;
                cell.h = bottom - top;
                count++;
            }
        }
    }
    return count;
};

/**
 * Resizes the bitmap.
 *
 * @param {number} width - The new width of the bitmap.
 * @param {number} height - The new height of the bitmap.
 */
Bitmap.prototype.resize = function(width, height) {
    width = Math.max(width || 0, 1);
    height = Math.max(height || 0, 1);
    this.canvas.width = width;
    this.canvas.height = height;
    this.baseTexture.width = width;
    this.baseTexture.height = height;
};

/**
 * Performs a block transfer.
 *
 * @param {Bitmap} source - The bitmap to draw.
 * @param {number} sx - The x coordinate in the source.
 * @param {number} sy - The y coordinate in the source.
 * @param {number} sw - The width of the source image.
 * @param {number} sh - The height of the source image.
 * @param {number} dx - The x coordinate in the destination.
 * @param {number} dy - The y coordinate in the destination.
 * @param {number} [dw=sw] The width to draw the image in the destination.
 * @param {number} [dh=sh] The height to draw the image in the destination.
 */
Bitmap.prototype.blt = function(source, sx, sy, sw, sh, dx, dy, dw, dh) {
    dw = dw || sw;
    dh = dh || sh;
    try {
        const image = source._canvas || source._image;
        const context = this._drawingContext();
        context.globalCompositeOperation = "source-over";
        context.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
        this._touchUpload(dx, dy, dw, dh);
        this._baseTexture.update();
    } catch (e) {
        //
    }
};

/**
 * Returns pixel color at the specified point.
 *
 * @param {number} x - The x coordinate of the pixel in the bitmap.
 * @param {number} y - The y coordinate of the pixel in the bitmap.
 * @returns {string} The pixel color (hex format).
 */
Bitmap.prototype.getPixel = function(x, y) {
    const data = this._drawingContext().getImageData(x, y, 1, 1).data;
    let result = "#";
    for (let i = 0; i < 3; i++) {
        result += data[i].toString(16).padZero(2);
    }
    return result;
};

/**
 * Returns alpha pixel value at the specified point.
 *
 * @param {number} x - The x coordinate of the pixel in the bitmap.
 * @param {number} y - The y coordinate of the pixel in the bitmap.
 * @returns {string} The alpha value.
 */
Bitmap.prototype.getAlphaPixel = function(x, y) {
    const data = this._drawingContext().getImageData(x, y, 1, 1).data;
    return data[3];
};

/**
 * Clears the specified rectangle.
 *
 * @param {number} x - The x coordinate for the upper-left corner.
 * @param {number} y - The y coordinate for the upper-left corner.
 * @param {number} width - The width of the rectangle to clear.
 * @param {number} height - The height of the rectangle to clear.
 */
Bitmap.prototype.clearRect = function(x, y, width, height) {
    this._drawingContext().clearRect(x, y, width, height);
    this._touchUpload(x, y, width, height);
    this._baseTexture.update();
};

/**
 * Clears the entire bitmap.
 */
Bitmap.prototype.clear = function() {
    this.clearRect(0, 0, this.width, this.height);
};

/**
 * Fills the specified rectangle.
 *
 * @param {number} x - The x coordinate for the upper-left corner.
 * @param {number} y - The y coordinate for the upper-left corner.
 * @param {number} width - The width of the rectangle to fill.
 * @param {number} height - The height of the rectangle to fill.
 * @param {string} color - The color of the rectangle in CSS format.
 */
Bitmap.prototype.fillRect = function(x, y, width, height, color) {
    const context = this._drawingContext();
    context.save();
    context.fillStyle = color;
    context.fillRect(x, y, width, height);
    context.restore();
    this._touchUpload(x, y, width, height);
    this._baseTexture.update();
};

/**
 * Fills the entire bitmap.
 *
 * @param {string} color - The color of the rectangle in CSS format.
 */
Bitmap.prototype.fillAll = function(color) {
    this.fillRect(0, 0, this.width, this.height, color);
};

/**
 * Draws the specified rectangular frame.
 *
 * @param {number} x - The x coordinate for the upper-left corner.
 * @param {number} y - The y coordinate for the upper-left corner.
 * @param {number} width - The width of the rectangle to fill.
 * @param {number} height - The height of the rectangle to fill.
 * @param {string} color - The color of the rectangle in CSS format.
 */
Bitmap.prototype.strokeRect = function(x, y, width, height, color) {
    const context = this._drawingContext();
    context.save();
    context.strokeStyle = color;
    context.strokeRect(x, y, width, height);
    context.restore();
    const edge = Math.ceil(context.lineWidth / 2) + 1;
    this._touchUpload(x - edge, y - edge, width + edge * 2, height + edge * 2);
    this._baseTexture.update();
};

// prettier-ignore
/**
 * Draws the rectangle with a gradation.
 *
 * @param {number} x - The x coordinate for the upper-left corner.
 * @param {number} y - The y coordinate for the upper-left corner.
 * @param {number} width - The width of the rectangle to fill.
 * @param {number} height - The height of the rectangle to fill.
 * @param {string} color1 - The gradient starting color.
 * @param {string} color2 - The gradient ending color.
 * @param {boolean} vertical - Whether the gradient should be draw as vertical or not.
 */
Bitmap.prototype.gradientFillRect = function(
    x, y, width, height, color1, color2, vertical
) {
    const context = this._drawingContext();
    const x1 = vertical ? x : x + width;
    const y1 = vertical ? y + height : y;
    const grad = context.createLinearGradient(x, y, x1, y1);
    grad.addColorStop(0, color1);
    grad.addColorStop(1, color2);
    context.save();
    context.fillStyle = grad;
    context.fillRect(x, y, width, height);
    context.restore();
    this._touchUpload(x, y, width, height);
    this._baseTexture.update();
};

/**
 * Draws a bitmap in the shape of a circle.
 *
 * @param {number} x - The x coordinate based on the circle center.
 * @param {number} y - The y coordinate based on the circle center.
 * @param {number} radius - The radius of the circle.
 * @param {string} color - The color of the circle in CSS format.
 */
Bitmap.prototype.drawCircle = function(x, y, radius, color) {
    const context = this._drawingContext();
    context.save();
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2, false);
    context.fill();
    context.restore();
    this._touchUpload(x - radius - 1, y - radius - 1, radius * 2 + 2, radius * 2 + 2);
    this._baseTexture.update();
};

/**
 * Draws the outline text to the bitmap.
 *
 * @param {string} text - The text that will be drawn.
 * @param {number} x - The x coordinate for the left of the text.
 * @param {number} y - The y coordinate for the top of the text.
 * @param {number} maxWidth - The maximum allowed width of the text.
 * @param {number} lineHeight - The height of the text line.
 * @param {string} align - The alignment of the text.
 */
Bitmap.prototype.drawText = function(text, x, y, maxWidth, lineHeight, align) {
    // [Note] Different browser makes different rendering with
    //   textBaseline == 'top'. So we use 'alphabetic' here.
    const context = this._drawingContext();
    const alpha = context.globalAlpha;
    const fixed = Bitmap.fixedFontSize();
    const span = maxWidth || 0xffffffff;
    maxWidth = fixed ? 0xffffffff : span;
    let tx = x;
    const legacyFont = Bitmap.legacyFontInfo?.();
    let ty = legacyFont ? Math.round(y + 2 + legacyFont.ascent)
        : Math.round(y + lineHeight / 2 + (fixed || this.fontSize) * 0.35);
    context.save();
    context.font = this._makeFontNameText();
    if (Bitmap.pixelText()) {
        // Pixel art: the text starts on a whole pixel, wherever it is aligned.
        const width = align === "center" || align === "right" ? Math.min(context.measureText(text).width, maxWidth) : 0;
        if (align === "center") tx += (span - width) / 2;
        if (align === "right") tx += span - width;
        tx = Math.round(tx);
        align = "left";
    } else if (align === "center") {
        // Aligned in the space given, even when a fixed size lets the text run past it.
        tx += span / 2;
    } else if (align === "right") {
        tx += span;
    }
    context.textAlign = align || "left";
    context.textBaseline = "alphabetic";
    if (!this._drawLegacyPaletteRun?.(text, tx, ty)) {
        context.globalAlpha = 1;
        this._drawTextOutline(text, tx, ty, maxWidth);
        context.globalAlpha = alpha;
        this._drawTextBody(text, tx, ty, maxWidth);
    }
    context.restore();
    // Glyphs reach above and below the line and past their advance; the margin covers that and the outline.
    const size = fixed || this.fontSize;
    const pad = Math.ceil(this.outlineWidth + size * 0.5 + 2);
    const runsPast = fixed || span >= 0xffffffff;
    const left = runsPast ? 0 : x - pad;
    const right = runsPast ? this.width : x + span + pad;
    this._touchUpload(left, ty - size * 1.3 - pad, right - left, size * 1.9 + pad * 2);
    this._baseTexture.update();
};

/**
 * Returns the width of the specified text.
 *
 * @param {string} text - The text to be measured.
 * @returns {number} The width of the text in pixels.
 */
Bitmap.prototype.measureTextWidth = function(text) {
    const context = this._drawingContext();
    context.save();
    context.font = this._makeFontNameText();
    const width = context.measureText(text).width;
    context.restore();
    return width;
};

/**
 * Adds a callback function that will be called when the bitmap is loaded.
 *
 * @param {function} listner - The callback function.
 */
Bitmap.prototype.addLoadListener = function(listner) {
    if (!this.isReady()) {
        this._loadListeners.push(listner);
    } else {
        listner(this);
    }
};

/**
 * Tries to load the image again.
 */
Bitmap.prototype.retry = function() {
    this._urlIndex = 0;
    this._url = this._urls[0] || this._url;
    this._triedCaseCorrection = false;
    this._startLoading();
};

Bitmap.prototype._makeFontNameText = function() {
    const italic = this.fontItalic ? "Italic " : "";
    const bold = this.fontBold ? "Bold " : "";
    return italic + bold + (Bitmap.fixedFontSize() || this.fontSize) + "px " + this.fontFace;
};

/** System.json advanced.pixelatedRendering: text is placed on whole pixels. */
Bitmap.pixelText = function() {
    return typeof $dataSystem !== "undefined" && $dataSystem?.advanced?.pixelatedRendering === true;
};

/**
 * RPG Maker 2000/2003 (System.json rrLegacyWindows): every text is drawn at the font's own size
 * (advanced.fontSize) and at its natural width, never squeezed; a pixel font at any other size blurs.
 */
Bitmap.legacyFontInfo = function() {
    const system = typeof $dataSystem !== "undefined" && $dataSystem;
    if (!system?.rrLegacyWindows) return null;
    const info = typeof $gameSystem !== "undefined" && $gameSystem?.legacyFontInfo?.();
    return info && Number.isFinite(info.height) && info.height > 0 && info.height <= 1024
        && Number.isFinite(info.ascent) && info.ascent > 0 && info.ascent <= info.height ? info : null;
};

Bitmap.fixedFontSize = function() {
    const system = typeof $dataSystem !== "undefined" && $dataSystem;
    return Bitmap.legacyFontInfo?.()?.height
        || (system && system.rrLegacyWindows && system.advanced && system.advanced.fontSize) || 0;
};

/** System.json advanced.rrTextShadow: text casts a sharp 1 px drop shadow instead of an outline, as 2000/2003 drew it. */
Bitmap.textShadow = function() {
    const advanced = typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.advanced;
    return !!(advanced && advanced.rrTextShadow === true);
};

Bitmap.prototype._drawTextOutline = function(text, tx, ty, maxWidth) {
    if (this.outlineWidth <= 0) return;
    const context = this._drawingContext();
    if (this.outlineWidth > 0 && Bitmap.textShadow()) {
        const paint = this._rrLegacyPaletteShadow && this.outlineColor === this._rrLegacyShadowCss
            && typeof ColorManager !== "undefined" ? ColorManager.legacyTextPaint?.(20) : null;
        if (paint && this._drawLegacyPaletteText(text, tx + 1, ty + 1, paint, true)) return;
        const color = typeof $dataSystem !== "undefined" && $dataSystem?.rrLegacyTextPalette ? this.outlineColor : "#000000";
        if (this._drawLegacyPixelText(text, tx + 1, ty + 1, color)) return;
        context.fillStyle = color;
        context.fillText(text, tx + 1, ty + 1, maxWidth);
        return;
    }
    if (this._drawLegacyPixelText(text, tx, ty, this.outlineColor, this.outlineWidth)) return;
    context.strokeStyle = this.outlineColor;
    context.lineWidth = this.outlineWidth;
    context.lineJoin = "round";
    context.strokeText(text, tx, ty, maxWidth);
};

Bitmap.prototype._drawTextBody = function(text, tx, ty, maxWidth) {
    const paint = this.textColor === this._rrLegacyPaletteCss && typeof ColorManager !== "undefined"
        ? ColorManager.legacyTextPaint?.(this._rrLegacyPaletteIndex) : null;
    if (paint && this._drawLegacyPaletteText(text, tx, ty, paint, false)) return;
    if (this._drawLegacyPixelText(text, tx, ty, this.textColor)) return;
    const context = this._drawingContext();
    context.fillStyle = this.textColor;
    context.fillText(text, tx, ty, maxWidth);
};

/** Paint one source System colour cell through a monochrome glyph mask. */
Bitmap.paintLegacyGlyph = function(pixels, width, height, pad, ascent, paint, shadow) {
    const top = pad * 2 - ascent;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4;
        if (pixels[at + 3] < 128) { pixels[at + 3] = 0; continue; }
        // The native font box begins two pixels below the 16px text row.
        // Source offsets (2,4) restart for every glyph; its 1px shadow uses
        // the separate (16,32) cell from its own unshifted mask origin.
        const sx = Math.max(0, Math.min(15, x - pad + (shadow ? 0 : 2)));
        const sy = Math.max(0, Math.min(15, y - top + (shadow ? 0 : 4)));
        const from = (sy * 16 + sx) * 4;
        pixels[at] = paint.data[from]; pixels[at + 1] = paint.data[from + 1];
        pixels[at + 2] = paint.data[from + 2]; pixels[at + 3] = 255;
    }
};

/** Native legacy text draws each glyph's shadow and body before the next glyph. */
Bitmap.prototype._drawLegacyPaletteRun = function(text, tx, ty) {
    // Keep custom CSS, outlines and smoothing on their existing paths.
    if (!Bitmap.textShadow() || this.outlineWidth <= 0 || !this._rrLegacyPaletteShadow
        || this.outlineColor !== this._rrLegacyShadowCss || this.textColor !== this._rrLegacyPaletteCss
        || typeof ColorManager === "undefined") return false;
    const body = ColorManager.legacyTextPaint?.(this._rrLegacyPaletteIndex);
    const shadow = ColorManager.legacyTextPaint?.(20);
    return !!(body && shadow && this._drawLegacyPaletteText(text, tx, ty, shadow, true, body));
};

Bitmap.prototype._drawLegacyPaletteText = function(text, tx, ty, paint, shadow, pairedBodyPaint) {
    if (!Bitmap.fixedFontSize() || !Bitmap.pixelText()) return false;
    const context = this._drawingContext(), value = String(text), font = this._makeFontNameText();
    const size = Bitmap.fixedFontSize(), info = Bitmap.legacyFontInfo();
    const ascent = info?.ascent || Math.round(size * 0.85);
    const width = context.measureText(value).width;
    if (width > 8192 || size > 256) return false;
    if (context.textAlign === "center") tx -= width / 2;
    else if (context.textAlign === "right" || context.textAlign === "end") tx -= width;
    const cache = Bitmap._legacyPixelTextCache || (Bitmap._legacyPixelTextCache = new Map());
    const passes = pairedBodyPaint ? [
        { paint, shadow: true, dx: 1, dy: 1, alpha: 1 },
        { paint: pairedBodyPaint, shadow: false, dx: 0, dy: 0, alpha: context.globalAlpha }
    ] : [{ paint, shadow, dx: 0, dy: 0, alpha: context.globalAlpha }];
    context.save(); context.imageSmoothingEnabled = false;
    let advance = 0;
    for (const glyph of value) {
        const ready = !document.fonts || document.fonts.check(font, glyph);
        let glyphAdvance = 0;
        for (const pass of passes) {
            const key = JSON.stringify(["palette", font, glyph, pass.paint.key, pass.shadow, ascent]);
            let item = ready && cache.get(key);
            if (!item) {
                const pad = Math.ceil(size), canvas = document.createElement("canvas");
                const glyphWidth = context.measureText(glyph).width;
                canvas.width = Math.max(1, Math.ceil(glyphWidth) + pad * 2); canvas.height = pad * 3;
                const ink = canvas.getContext("2d", { willReadFrequently: true });
                ink.font = font; ink.textBaseline = "alphabetic"; ink.fillStyle = "#ffffff";
                ink.fillText(glyph, pad, pad * 2);
                const pixels = ink.getImageData(0, 0, canvas.width, canvas.height);
                Bitmap.paintLegacyGlyph(pixels.data, canvas.width, canvas.height, pad, ascent, pass.paint, pass.shadow);
                ink.putImageData(pixels, 0, 0);
                item = { canvas, pad, advance: glyphWidth };
                if (ready) {
                    cache.set(key, item);
                    Bitmap._legacyPixelTextPixels = (Bitmap._legacyPixelTextPixels || 0) + canvas.width * canvas.height;
                    while (cache.size > 128 || Bitmap._legacyPixelTextPixels > 1048576) {
                        const oldest = cache.keys().next().value, old = cache.get(oldest);
                        Bitmap._legacyPixelTextPixels -= old.canvas.width * old.canvas.height; cache.delete(oldest);
                    }
                }
            } else { cache.delete(key); cache.set(key, item); }
            context.globalAlpha = pass.alpha;
            context.drawImage(item.canvas, Math.round(tx + advance + pass.dx) - item.pad, Math.round(ty + pass.dy) - item.pad * 2);
            glyphAdvance = item.advance;
        }
        advance += glyphAdvance;
    }
    context.restore();
    return true;
};

/**
 * 2000/2003 used monochrome glyph masks. Nearest texture sampling cannot
 * remove antialiasing already baked into a browser-rendered fallback font.
 * Cache native-size, hard-edged masks for these projects only; modern text
 * and legacy projects with Pixelated Rendering disabled retain canvas text.
 */
Bitmap.prototype._drawLegacyPixelText = function(text, tx, ty, color, outline = 0) {
    if (!Bitmap.fixedFontSize() || !Bitmap.pixelText()) return false;
    const context = this._drawingContext();
    const value = String(text);
    const size = Bitmap.fixedFontSize();
    const font = this._makeFontNameText();
    // During a plugin font load, do not retain a mask made with its fallback.
    const ready = !document.fonts || document.fonts.check(font, value);
    const key = JSON.stringify([font, value, color, outline]);
    const cache = Bitmap._legacyPixelTextCache || (Bitmap._legacyPixelTextCache = new Map());
    let item = ready && cache.get(key);
    if (!item) {
        const pad = Math.ceil(size + outline);
        const width = Math.ceil(context.measureText(value).width) + pad * 2;
        const height = pad * 3;
        // Bound allocations even for a plugin passing an unusually long line.
        if (width > 8192 || height > 1024) return false;
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ink = canvas.getContext("2d", { willReadFrequently: true });
        ink.font = font;
        ink.textBaseline = "alphabetic";
        ink.fillStyle = "#ffffff";
        if (outline > 0) {
            ink.strokeStyle = "#ffffff";
            ink.lineWidth = outline;
            ink.lineJoin = "round";
            ink.strokeText(value, pad, pad * 2);
        } else ink.fillText(value, pad, pad * 2);
        const pixels = ink.getImageData(0, 0, canvas.width, canvas.height);
        const data = pixels.data;
        for (let i = 3; i < data.length; i += 4) data[i] = data[i] >= 128 ? 255 : 0;
        ink.putImageData(pixels, 0, 0);
        ink.globalCompositeOperation = "source-in";
        ink.fillStyle = color;
        ink.fillRect(0, 0, canvas.width, canvas.height);
        item = { canvas, pad, advance: context.measureText(value).width };
        if (ready) {
            cache.set(key, item);
            Bitmap._legacyPixelTextPixels = (Bitmap._legacyPixelTextPixels || 0) + canvas.width * canvas.height;
            while (cache.size > 128 || Bitmap._legacyPixelTextPixels > 1048576) {
                const oldest = cache.keys().next().value;
                const old = cache.get(oldest);
                Bitmap._legacyPixelTextPixels -= old.canvas.width * old.canvas.height;
                cache.delete(oldest);
            }
        }
    } else {
        cache.delete(key);
        cache.set(key, item);
    }
    if (context.textAlign === "center") tx -= item.advance / 2;
    else if (context.textAlign === "right" || context.textAlign === "end") tx -= item.advance;
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(item.canvas, Math.round(tx) - item.pad, Math.round(ty) - item.pad * 2);
    context.restore();
    return true;
};

/**
 * Partial uploads (Bitmap.partialUploads): each draw op below names the area
 * it changed, and the frame's upload of the bitmap sends only the changed
 * area when that is a small part of the canvas (pixi_compat's upload flush).
 * An update() that names no area (a plugin's own drawing) sends the whole
 * canvas, and so does every upload once code outside these ops has taken the
 * canvas or its context, since it can draw without naming an area.
 */
Bitmap.partialUploads = true;

// The context for the ops in this file, without marking it lent.
Bitmap.prototype._drawingContext = function() {
    this._ensureCanvas();
    return this._context;
};

Bitmap.prototype._touchUpload = function(x, y, width, height) {
    const base = this._baseTexture;
    const source = base && base.source;
    if (!source || this._rrLent || !Bitmap.partialUploads) return;
    source.__rrTouch = true;
    source.__rrTouchX0 = Math.floor(Math.min(x, x + width));
    source.__rrTouchY0 = Math.floor(Math.min(y, y + height));
    source.__rrTouchX1 = Math.ceil(Math.max(x, x + width));
    source.__rrTouchY1 = Math.ceil(Math.max(y, y + height));
};

Bitmap.prototype._createCanvas = function(width, height) {
    this._canvas = document.createElement("canvas");
    this._context = this._canvas.getContext("2d", { willReadFrequently: true });
    this._canvas.width = width;
    this._canvas.height = height;
    this._createBaseTexture(this._canvas);
};

Bitmap.prototype._ensureCanvas = function() {
    if (!this._canvas) {
        if (this._image) {
            this._createCanvas(this._image.width, this._image.height);
            this._context.drawImage(this._image, 0, 0);
        } else {
            this._createCanvas(0, 0);
        }
    }
};

Bitmap.prototype._destroyCanvas = function() {
    if (this._canvas) {
        this._canvas.width = 0;
        this._canvas.height = 0;
        this._canvas = null;
    }
};

/**
 * A canvas (text, window contents, gauges) that no sprite has drawn for a minute leaves the graphics card, as loaded
 * pictures do; PIXI looks every half minute. The canvas itself stays in memory, and the next draw sends it again.
 * PIXI keeps every canvas on the card, and in its list, until destroy(), which plugins' dropped windows and sprites
 * never get: a game with 134 plugins left about 95 of them (8 MB) behind with every battle.
 *
 * False, before a bitmap is made, keeps it on the card until it is destroyed.
 */
Bitmap.IDLE_CANVASES_LEAVE_CARD = true;

Bitmap.prototype._createBaseTexture = function(source) {
    this._baseTexture = new PIXI.BaseTexture(source);
    this._baseTexture.mipmap = false;
    this._baseTexture.width = source.width;
    this._baseTexture.height = source.height;
    // Name the GPU-side source after the file (or canvas size) so
    // destroyed-while-referenced diagnostics can say which bitmap died.
    try {
        const inner = this._baseTexture.source || this._baseTexture;
        if (inner && "label" in inner) {
            inner.label = this._url || `canvas ${source.width}x${source.height}`;
        }
        // A video or picture has its own rule in PIXI; a canvas has none, and would stay for good.
        if (inner && Bitmap.IDLE_CANVASES_LEAVE_CARD && typeof HTMLCanvasElement !== "undefined" &&
            source instanceof HTMLCanvasElement) {
            inner.autoGarbageCollect = true;
        }
    } catch (e) { /* labeling is best-effort */ }
    this._updateScaleMode();
};

Bitmap.prototype._updateScaleMode = function() {
    if (this._baseTexture) {
        if (this._smooth) {
            this._baseTexture.scaleMode = PIXI.SCALE_MODES.LINEAR;
        } else {
            this._baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
        }
    }
};

Bitmap.prototype._startLoading = function() {
    this._revokeObjectUrl();
    this._triedMvEncrypted = false;
    this._triedPlain = false;
    // A retry (the stall watchdog's included) lets the earlier request go: its late answer
    // would otherwise finish this load with the new, still empty image.
    this._dropPendingRequest();
    this._image = new Image();
    this._image.onload = this._onLoad.bind(this);
    this._image.onerror = this._onError.bind(this);
    this._destroyCanvas();
    this._loadingState = "loading";
    // Stall watchdog bookkeeping (see Bitmap.isReady / _sweepStalledLoads):
    // image loads can silently die without onload OR onerror.
    this._loadStartTime = performance.now();
    this._loadAttempts = (this._loadAttempts || 0) + 1;
    this._watchDropped = false;
    Bitmap._loadWatchList = Bitmap._loadWatchList || [];
    if (Bitmap._loadWatchList.indexOf(this) < 0) {
        Bitmap._loadWatchList.push(this);
    }
    if (Utils.hasEncryptedImages()) {
        this._startDecrypting();
    } else if (Bitmap._isAnimatedImage(this._url)) {
        // Compositing frames needs the file's bytes, and an <img> only ever
        // hands back frame one -- see the animation section below.
        this._url = Utils.resolveFileCase(this._url, "");
        this._requestBytes(this._url);
    } else {
        this._url = Utils.resolveFileCase(this._url, "");
        this._image.src = this._url;
        if (this._image.width > 0) {
            this._image.onload = null;
            this._onLoad();
        }
    }
};

Bitmap.prototype._startDecrypting = function() {
    this._url = Utils.resolveFileCase(this._url, "_");
    // With the disk at hand, ask for the name that is there (MV's .rpgmvp,
    // or a file left plain) instead of failing a request first.
    if (Utils.localAssetExists(this._url + "_") === false && /\.png$/i.test(this._url)) {
        const mv = this._url.slice(0, -4) + ".rpgmvp";
        if (Utils.localAssetExists(mv)) {
            this._triedMvEncrypted = true;
            this._requestEncrypted(Utils.correctFileCase(mv) || mv);
            return;
        }
        if (Utils.localAssetExists(this._url)) {
            this._triedMvEncrypted = true;
            this._triedPlain = true;
            this._requestBytes(this._url);
            return;
        }
    }
    this._requestEncrypted(this._url + "_");
};

Bitmap.prototype._dropPendingRequest = function() {
    if (this._image) { this._image.onload = null; this._image.onerror = null; }
    const xhr = this._xhr;
    this._xhr = null;
    if (xhr) {
        xhr.onload = null;
        xhr.onerror = null;
        try { xhr.abort(); } catch (error) { /* already settled */ }
    }
};

Bitmap.prototype._requestEncrypted = function(url) {
    const xhr = this._xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => this._onXhrLoad(xhr);
    xhr.onerror = this._onEncryptedError.bind(this);
    xhr.send();
};

Bitmap.prototype._requestBytes = function(url) {
    this._animationDecodeUrl = url;
    const xhr = this._xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => {
        // A file:// read reports status 0 on success, as _requestEncrypted
        // already assumes.
        if (xhr.status < 400) this._onImageBytes(xhr.response);
        else this._onError();
    };
    xhr.onerror = this._onError.bind(this);
    xhr.send();
};

Bitmap.prototype._onXhrLoad = function(xhr) {
    if (xhr.status < 400) {
        this._onImageBytes(Utils.decryptArrayBuffer(xhr.response));
    } else {
        this._onEncryptedError();
    }
};

Bitmap.prototype._onImageBytes = function(arrayBuffer) {
    const animation = Bitmap._parseAnimation(this._url, arrayBuffer);
    if (animation) {
        this._loadAnimationFrames(animation);
        return;
    }
    // Not animated after all -- a still GIF, or a still PNG under an .apng
    // name. Hand it to the browser as any other image.
    const blob = new Blob([arrayBuffer], { type: Bitmap._mimeType(this._url) });
    this._objectUrl = URL.createObjectURL(blob);
    // These bytes have been looked at: _onLoad must not ask for the file again
    // (decrypted bytes came from another address, and the plain file is not shipped).
    this._animationDecodeUrl = this._url;
    this._image.src = this._objectUrl;
};

Bitmap.prototype._onEncryptedError = function() {
    if (!this._triedMvEncrypted && /\.png$/i.test(this._url)) {
        this._triedMvEncrypted = true;
        const candidate = this._url.slice(0, -4) + ".rpgmvp";
        this._requestEncrypted(Utils.correctFileCase(candidate) || candidate);
        return;
    }
    // An encrypted game can still ship a file as it is: MV never encrypts
    // img/system/Window.png, and a deploy can leave others plain.
    if (!this._triedPlain) {
        this._triedPlain = true;
        this._requestBytes(Utils.resolveFileCase(this._url, ""));
        return;
    }
    this._onError();
};

Bitmap.prototype._revokeObjectUrl = function() {
    if (this._objectUrl) {
        URL.revokeObjectURL(this._objectUrl);
        this._objectUrl = null;
    }
};

Bitmap.prototype._onLoad = function() {
    // Second entry point for frame decoding, and in practice the usual one:
    // VisuMZ_0_CoreEngine replaces _startLoading outright, so the branch there
    // never runs in a VisuStella project and an .apng arrives here as an <img>
    // holding frame one. The bytes come back off the cache the <img> just
    // filled. Staying "loading" until the frames are ready matters -- swapping
    // the base texture after the load listeners fired would leave every sprite
    // holding the still one.
    if (Bitmap._isAnimatedImage(this._url) && !this._animation
            && this._animationDecodeUrl !== this._url) {
        this._requestBytes(this._url);
        return;
    }
    if (this._decodeInBackground()) return;
    this._finishLoad(null);
};
// A plugin that wraps _onLoad may use the texture as soon as the original returns: then nothing is held back.
Bitmap._ownOnLoad = Bitmap.prototype._onLoad;

/** The picture is ready to draw; `decoded` is its pixels already unpacked (an ImageBitmap), or null. */
Bitmap.prototype._finishLoad = function(decoded) {
    this._revokeObjectUrl();
    this._loadingState = "loaded";
    this._createBaseTexture(this._image);
    if (decoded) Bitmap._holdDecoded(this._baseTexture.source, decoded);
    else if (this._image && typeof Reactor3D !== "undefined" && Reactor3D && Reactor3D.isWebGPU && Reactor3D.isWebGPU()
        && Reactor3D.WebGPU && Reactor3D.WebGPU.predecodeImage) {
        Reactor3D.WebGPU.predecodeImage(this._image, false);
    }
    this._callLoadListeners();
};

//-----------------------------------------------------------------------------
// Pictures unpacked in the background.
//
// A loaded <img> still holds its file packed. The browser unpacks it on the
// main thread, inside the first draw that sends it to the graphics card: a
// 2048 x 1024 picture held one frame for 40 ms (i7-6700K, GTX 1080). The image
// worker (Reactor3D.ImageWorker) unpacks it instead, and the bitmap counts as
// loading until that is done, so a scene that waits for its pictures waits for
// this too. The unpacked pixels are kept beside the texture source, used by
// its first upload (pixi_compat's image uploader) or by the tile atlas
// (Tilemap.Layer._paintV8Atlas) and let go; `image` stays
// the <img>, so drawing from it, later uploads and plugins see no difference.
// No worker, a picture already in the browser's memory, an animated, vector,
// small or oversized one, a 3D map, a battle being set up, a one-core machine
// or a full budget: loaded as before.

/** False unpacks every picture in its first draw, as before. */
Bitmap.BACKGROUND_DECODE = true;
// A smaller picture unpacks in a fraction of a millisecond.
Bitmap.DECODE_MIN_PIXELS = 128 * 128;
// In a running scene nothing waits for a picture and it shows a frame or two later (a character's running sheet
// went missing for them): only one whose unpacking would hold the game up is worth that.
Bitmap.DECODE_MIN_PIXELS_RUNNING = 1024 * 512;
// A picture the worker has not answered for by then is loaded without it.
Bitmap.DECODE_PATIENCE_MS = 1000;
// Unpacked pixels in memory at once, being made or waiting for their first draw, and how long they wait for it.
Bitmap.DECODE_HELD_BYTES = 256 * 1024 * 1024;
Bitmap.DECODE_HELD_BYTES_LOW_MEMORY = 64 * 1024 * 1024;
Bitmap.DECODE_HELD_MS = 10000;
Bitmap.decodeStats = { asked: 0, used: 0, unused: 0, failed: 0 };
Bitmap._decodeBytes = 0;
Bitmap._decodedHeld = new Set();
Bitmap._decodedTimer = null;

Bitmap.prototype._canDecodeInBackground = function() {
    const image = this._image;
    if (!Bitmap.BACKGROUND_DECODE || Bitmap.prototype._onLoad !== Bitmap._ownOnLoad) return false;
    if (!image || this._animation || Bitmap._mimeType(this._url) === "image/svg+xml") return false;
    // _startLoading takes the handler away when the browser still had the file: whoever asked finds the picture
    // ready at once, so none is late in a running scene. A scene being set up waits for all its pictures anyway,
    // and most of a map's come this way after the first visit.
    if (!image.onload && !Bitmap._sceneWaitsForPictures()) return false;
    if (typeof PIXI === "undefined" || !PIXI.TextureSource || !PIXI.glUploadImageResource || !PIXI.glUploadImageResource.__reactorDecoded) return false;
    if (typeof Reactor3D === "undefined" || !Reactor3D.ImageWorker) return false;
    if (typeof window !== "undefined" && window.reactor && window.reactor.projectController) return false;
    // On a 3D map the pictures go to the 3D renderer, which unpacks its own.
    if (typeof $dataMap !== "undefined" && $dataMap && Reactor3D.isMap3D && Reactor3D.isMap3D($dataMap)) return false;
    // With one core there is no other to unpack on: the pictures only came later (a map change 1.6 s for 1.25).
    if (typeof navigator !== "undefined" && navigator.hardwareConcurrency === 1) return false;
    const waits = Bitmap._sceneWaitsForPictures();
    // A battle uses few of the pictures it asks for as it starts, and its first frame gained nothing.
    if (waits && typeof Scene_Battle === "function" && SceneManager._scene instanceof Scene_Battle) return false;
    const width = image.naturalWidth, height = image.naturalHeight, side = Math.max(width, height);
    if (!(width * height >= (waits ? Bitmap.DECODE_MIN_PIXELS : Bitmap.DECODE_MIN_PIXELS_RUNNING)) || (side > 2048 && side > Bitmap.textureLimit())) return false;
    const low = typeof Reactor3D.lowMemory === "function" && Reactor3D.lowMemory();
    return Bitmap._decodeBytes + width * height * 4 <= (low ? Bitmap.DECODE_HELD_BYTES_LOW_MEMORY : Bitmap.DECODE_HELD_BYTES);
};

Bitmap._sceneWaitsForPictures = function() {
    const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
    return !!scene && typeof scene.isStarted === "function" && !scene.isStarted();
};

/** Has the image worker unpack this loaded picture and finishes the load afterwards; false when it is not to. */
Bitmap.prototype._decodeInBackground = function() {
    if (!this._canDecodeInBackground()) return false;
    const image = this._image, handler = image.onload, bytes = image.naturalWidth * image.naturalHeight * 4;
    // Alpha as the graphics card wants it: the upload is then a plain copy.
    const job = Reactor3D.ImageWorker.bitmap(image, { premultiplyAlpha: "premultiply" });
    if (!job) return false;
    Bitmap.decodeStats.asked++;
    Bitmap._decodeBytes += bytes;
    let settled = false;
    const settle = decoded => {
        if (settled) {
            if (decoded) decoded.close();
            return;
        }
        settled = true;
        clearTimeout(timer);
        Bitmap._decodeBytes -= bytes;
        if (decoded && (decoded.width !== image.naturalWidth || decoded.height !== image.naturalHeight)) {
            decoded.close();
            decoded = null;
        }
        if (!decoded) Bitmap.decodeStats.failed++;
        // Loaded again meanwhile, or given up (its handler taken away).
        if (this._image !== image || image.onload !== handler || this._loadingState !== "loading") {
            if (decoded) decoded.close();
            return;
        }
        this._finishLoad(decoded);
    };
    const timer = setTimeout(() => settle(null), Bitmap.DECODE_PATIENCE_MS);
    job.then(settle, () => settle(null));
    return true;
};

Bitmap._holdDecoded = function(source, decoded) {
    if (!source) {
        decoded.close();
        return;
    }
    const held = { source, decoded, bytes: decoded.width * decoded.height * 4, until: performance.now() + Bitmap.DECODE_HELD_MS };
    source.__rrDecoded = held;
    Bitmap._decodedHeld.add(held);
    Bitmap._decodeBytes += held.bytes;
    if (Bitmap._decodedTimer === null) Bitmap._decodedTimer = setTimeout(Bitmap._sweepDecoded, Bitmap.DECODE_HELD_MS);
};

/** Lets a source's unpacked pixels go: after its first upload (`used`), or when nothing drew it. */
Bitmap.releaseDecoded = function(source, used) {
    const held = source && source.__rrDecoded;
    if (!held) return;
    source.__rrDecoded = null;
    Bitmap._decodedHeld.delete(held);
    Bitmap._decodeBytes -= held.bytes;
    Bitmap.decodeStats[used ? "used" : "unused"]++;
    held.decoded.close();
};

Bitmap._sweepDecoded = function() {
    const now = performance.now();
    let next = Infinity;
    for (const held of [...Bitmap._decodedHeld]) {
        if (held.until <= now) Bitmap.releaseDecoded(held.source, false);
        else next = Math.min(next, held.until);
    }
    Bitmap._decodedTimer = next < Infinity ? setTimeout(Bitmap._sweepDecoded, next - now + 1) : null;
};

Bitmap._mimeType = function(url) {
    const clean = String(url || "").replace(/[?#].*$/, "").replace(/_$/, "").toLowerCase();
    if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
    if (clean.endsWith(".webp")) return "image/webp";
    if (clean.endsWith(".jxl")) return "image/jxl";
    if (clean.endsWith(".svg")) return "image/svg+xml";
    if (clean.endsWith(".gif")) return "image/gif";
    if (clean.endsWith(".apng")) return "image/apng";
    return "image/png";
};

Bitmap.prototype._updateAnimatedImage = function() {
    if (!this._animation || this._loadingState !== "loaded" || !this._baseTexture) return;
    // Once per game frame at most, however many sprites share the bitmap.
    if (this._animatedFrame === Graphics.frameCount) return;
    this._animatedFrame = Graphics.frameCount;
    this._advanceAnimation();
};

//-----------------------------------------------------------------------------
// Animated image playback: APNG and GIF.
//
// Chromium animates either format only where it paints the image itself.
// Reading one back through `drawImage` or `texImage2D` yields the format's
// *default image* -- frame one -- by specification, whether or not the element
// is in the DOM, so re-uploading an <img> every frame animates nothing. Frames
// have to be decoded here and composited by hand.
//
// Neither parser decodes pixels. `parseApng` and `parseGif` split the file into
// one standalone single-frame image per frame, copying the compressed data
// across untouched, and the browser's own PNG and GIF decoders still do the
// pixel work -- no inflate, no LZW. What is implemented here is the part
// browsers keep to themselves: the frame timeline, and compositing each frame's
// sub-rectangle onto a canvas under the format's dispose and blend rules. That
// canvas is the base texture's source, so a frame change costs one upload of
// one changed surface rather than 60 uploads a second of an unchanging one.
//
// The two formats reach the same frame shape, so everything past parsing is
// shared. Dispose and blend are expressed in APNG's vocabulary throughout, and
// GIF's disposal methods are mapped onto it at parse time.

/**
 * The shortest time a frame is held, in ms. APNG reads a delay of zero as "as
 * fast as possible", which without a floor replays the whole loop every frame.
 */
Bitmap.ANIMATION_MIN_DELAY_MS = 10;

Bitmap._PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Ancillary PNG chunks that change how frame pixels decode, so every extracted
 * frame needs its own copy. Text, timestamps and EXIF do not affect pixels.
 */
Bitmap._APNG_SHARED_CHUNKS = ["PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP",
    "sBIT", "bKGD", "hIST", "pHYs"];

Bitmap._crcTable = null;

Bitmap._crc32 = function(bytes) {
    if (!Bitmap._crcTable) {
        const table = new Int32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c;
        }
        Bitmap._crcTable = table;
    }
    const table = Bitmap._crcTable;
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) {
        crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ -1) >>> 0;
};

Bitmap._asUint8 = function(source) {
    if (!source) return null;
    if (source instanceof Uint8Array) return source;
    if (source instanceof ArrayBuffer) return new Uint8Array(source);
    if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(source)) {
        return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    }
    return null;
};

Bitmap._concatBytes = function(pieces) {
    let total = 0;
    for (const piece of pieces) total += piece.length;
    const out = new Uint8Array(total);
    let at = 0;
    for (const piece of pieces) {
        out.set(piece, at);
        at += piece.length;
    }
    return out;
};

Bitmap._hasPngSignature = function(bytes) {
    if (!bytes || bytes.length < 8) return false;
    return Bitmap._PNG_SIGNATURE.every((value, index) => bytes[index] === value);
};

/**
 * Whether a url names a format whose frames the engine decodes itself. Keyed on
 * the extension rather than the file's contents: sniffing every image would
 * cost a byte read per file the game loads.
 *
 * @param {string} url - The image url, encrypted suffix and query allowed.
 * @returns {boolean} True for an `.apng` or `.gif` url.
 */
Bitmap._isAnimatedImage = function(url) {
    const clean = String(url || "").replace(/[?#].*$/, "").replace(/_$/, "").toLowerCase();
    return clean.endsWith(".gif") || clean.endsWith(".apng");
};

/**
 * Splits an animated image into its frames, choosing a parser by url.
 *
 * @param {string} url - The url the bytes came from.
 * @param {ArrayBuffer|Uint8Array} source - The raw file bytes.
 * @returns {?object} The animation, or null if there is nothing to animate.
 */
Bitmap._parseAnimation = function(url, source) {
    const clean = String(url || "").replace(/[?#].*$/, "").replace(/_$/, "").toLowerCase();
    if (clean.endsWith(".apng")) return Bitmap.parseApng(source);
    if (clean.endsWith(".gif")) return Bitmap.parseGif(source);
    return null;
};

/**
 * Whether an image file carries APNG animation, i.e. an `acTL` chunk ahead of
 * the first `IDAT`. A file with `acTL` after `IDAT` is malformed and reads as a
 * plain PNG, which is what the specification asks for.
 *
 * @param {ArrayBuffer|Uint8Array} source - The raw file bytes.
 * @returns {boolean} True if the file is an animated PNG.
 */
Bitmap.hasApngAnimation = function(source) {
    const bytes = Bitmap._asUint8(source);
    if (!Bitmap._hasPngSignature(bytes)) return false;
    // Walked chunk by chunk rather than over a fixed prefix: `acTL` follows
    // IHDR, but an embedded colour profile can legally push it kilobytes in.
    let offset = 8;
    while (offset + 12 <= bytes.length) {
        const length = (bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16)
            + (bytes[offset + 2] << 8) + bytes[offset + 3];
        if (length > 0x7fffffff) return false;
        const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5],
            bytes[offset + 6], bytes[offset + 7]);
        if (type === "acTL") return true;
        if (type === "IDAT" || type === "IEND") return false;
        offset += 12 + length;
    }
    return false;
};

/**
 * Splits an APNG into one standalone PNG per frame.
 *
 * Returns null for anything that is not a usable animation -- not a PNG, no
 * `acTL`, a single frame, a frame with no data -- so callers fall back to the
 * ordinary static path rather than failing on a file the engine can still show.
 *
 * @param {ArrayBuffer|Uint8Array} source - The raw file bytes.
 * @returns {?object} `{width, height, playCount, mimeType, frames}`, `playCount`
 *   0 meaning loop forever; each frame is `{x, y, width, height, delayMs,
 *   disposeOp, blendOp, bytes}` where `bytes` is a complete one-frame file.
 */
Bitmap.parseApng = function(source) {
    const bytes = Bitmap._asUint8(source);
    if (!Bitmap._hasPngSignature(bytes)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const shared = [];
    const frames = [];
    let header = null;
    let playCount = 1;
    let animated = false;
    let pending = null;
    let defaultImageAnimates = false;
    let sawIdat = false;
    let offset = 8;

    while (offset + 12 <= bytes.length) {
        const length = view.getUint32(offset);
        if (length > 0x7fffffff || offset + 12 + length > bytes.length) break;
        const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5],
            bytes[offset + 6], bytes[offset + 7]);
        if (type === "IEND") break;
        const start = offset + 8;
        const data = bytes.subarray(start, start + length);
        switch (type) {
            case "IHDR":
                if (length < 13) return null;
                header = data.slice();
                break;
            case "acTL":
                if (length >= 8 && !sawIdat) {
                    animated = true;
                    playCount = view.getUint32(start + 4);
                }
                break;
            case "fcTL":
                if (length >= 26) {
                    if (pending) frames.push(pending);
                    // An `fcTL` before the first `IDAT` enlists the default
                    // image as frame one; after it, the default image is a
                    // still fallback and plays no part in the animation.
                    if (!sawIdat) defaultImageAnimates = true;
                    pending = {
                        width: view.getUint32(start + 4),
                        height: view.getUint32(start + 8),
                        x: view.getUint32(start + 12),
                        y: view.getUint32(start + 16),
                        delayNum: view.getUint16(start + 20),
                        delayDen: view.getUint16(start + 22),
                        disposeOp: bytes[start + 24],
                        blendOp: bytes[start + 25],
                        parts: []
                    };
                }
                break;
            case "IDAT":
                sawIdat = true;
                if (pending && defaultImageAnimates) pending.parts.push(data);
                break;
            case "fdAT":
                // The leading four bytes are the sequence number, not pixels.
                if (pending && length > 4) {
                    pending.parts.push(bytes.subarray(start + 4, start + length));
                }
                break;
            default:
                if (Bitmap._APNG_SHARED_CHUNKS.includes(type)) shared.push({ type, data });
                break;
        }
        offset += 12 + length;
    }
    if (pending) frames.push(pending);
    if (!animated || !header || frames.length < 2) return null;

    const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const width = headerView.getUint32(0);
    const height = headerView.getUint32(4);
    if (!(width > 0) || !(height > 0)) return null;

    const built = [];
    for (const frame of frames) {
        if (!frame.parts.length || !(frame.width > 0) || !(frame.height > 0)) return null;
        if (frame.x + frame.width > width || frame.y + frame.height > height) return null;
        const denominator = frame.delayDen || 100;
        built.push({
            x: frame.x,
            y: frame.y,
            width: frame.width,
            height: frame.height,
            delayMs: (frame.delayNum / denominator) * 1000,
            disposeOp: frame.disposeOp,
            blendOp: frame.blendOp,
            bytes: Bitmap._buildFramePng(header, shared, frame)
        });
    }
    return {
        width: width,
        height: height,
        playCount: playCount,
        mimeType: "image/png",
        frames: built
    };
};

Bitmap._buildFramePng = function(header, shared, frame) {
    const chunk = (type, data) => {
        const out = new Uint8Array(12 + data.length);
        const view = new DataView(out.buffer);
        view.setUint32(0, data.length);
        for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
        out.set(data, 8);
        view.setUint32(8 + data.length, Bitmap._crc32(out.subarray(4, 8 + data.length)));
        return out;
    };
    // The frame's own IHDR carries its sub-rectangle size; everything else --
    // bit depth, colour type, interlacing -- is inherited from the file.
    const ihdr = header.slice(0, 13);
    const ihdrView = new DataView(ihdr.buffer, ihdr.byteOffset, ihdr.byteLength);
    ihdrView.setUint32(0, frame.width);
    ihdrView.setUint32(4, frame.height);

    const pieces = [new Uint8Array(Bitmap._PNG_SIGNATURE), chunk("IHDR", ihdr)];
    // Kept in file order, which the source PNG already held in a legal one.
    for (const entry of shared) pieces.push(chunk(entry.type, entry.data));
    pieces.push(chunk("IDAT", Bitmap._concatBytes(frame.parts)));
    pieces.push(chunk("IEND", new Uint8Array(0)));
    return Bitmap._concatBytes(pieces);
};

/**
 * Splits an animated GIF into one standalone single-frame GIF per frame.
 *
 * The LZW data is copied across byte for byte, interlace flag included, so no
 * decompression happens here -- each frame is handed back to the browser as a
 * tiny GIF of its own. Returns null for a still GIF or anything unreadable, so
 * callers fall back to the ordinary static path.
 *
 * @param {ArrayBuffer|Uint8Array} source - The raw file bytes.
 * @returns {?object} The animation, shaped exactly as `parseApng` returns.
 */
Bitmap.parseGif = function(source) {
    const bytes = Bitmap._asUint8(source);
    if (!bytes || bytes.length < 14) return null;
    const signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (signature !== "GIF87a" && signature !== "GIF89a") return null;
    // GIF is little-endian throughout, unlike PNG.
    const u16 = at => bytes[at] | (bytes[at + 1] << 8);
    /** Walks a [size][data] sub-block chain and returns the offset past its terminator. */
    const endOfBlocks = start => {
        let at = start;
        while (at < bytes.length) {
            const size = bytes[at];
            if (size === 0) return at + 1;
            at += 1 + size;
        }
        return -1;
    };

    const screenWidth = u16(6);
    const screenHeight = u16(8);
    const screenFlags = bytes[10];
    let offset = 13;
    let globalTable = null;
    if (screenFlags & 0x80) {
        const entries = 2 << (screenFlags & 0x07);
        if (offset + entries * 3 > bytes.length) return null;
        globalTable = bytes.subarray(offset, offset + entries * 3);
        offset += entries * 3;
    }

    // Absent a NETSCAPE loop block a GIF is shown once, which is what every
    // browser does with one and therefore what its author saw.
    let playCount = 1;
    let control = null;
    const frames = [];

    while (offset < bytes.length) {
        const introducer = bytes[offset];
        if (introducer === 0x3b) break;             // trailer
        if (introducer === 0x21) {                  // extension
            const label = bytes[offset + 1];
            const start = offset + 2;
            if (label === 0xf9 && bytes[start] === 4) {
                const flags = bytes[start + 1];
                control = {
                    disposal: (flags >> 2) & 0x07,
                    transparent: flags & 0x01 ? bytes[start + 4] : -1,
                    delay: u16(start + 2)
                };
            } else if (label === 0xff && bytes[start] === 11
                    && String.fromCharCode(...bytes.subarray(start + 1, start + 12)) === "NETSCAPE2.0"
                    && bytes[start + 12] === 3 && bytes[start + 13] === 1) {
                playCount = u16(start + 14);
            }
            const end = endOfBlocks(start);
            if (end < 0) break;
            offset = end;
            continue;
        }
        if (introducer !== 0x2c) break;              // not a block we understand
        if (offset + 10 > bytes.length) break;
        const frame = {
            x: u16(offset + 1),
            y: u16(offset + 3),
            width: u16(offset + 5),
            height: u16(offset + 7)
        };
        const frameFlags = bytes[offset + 9];
        let at = offset + 10;
        frame.table = globalTable;
        if (frameFlags & 0x80) {
            const entries = 2 << (frameFlags & 0x07);
            if (at + entries * 3 > bytes.length) return null;
            frame.table = bytes.subarray(at, at + entries * 3);
            at += entries * 3;
        }
        frame.interlaced = !!(frameFlags & 0x40);
        frame.minCodeSize = bytes[at];
        const dataEnd = endOfBlocks(at + 1);
        if (dataEnd < 0 || !frame.table || !(frame.width > 0) || !(frame.height > 0)) return null;
        frame.data = bytes.subarray(at + 1, dataEnd);
        frame.control = control;
        frames.push(frame);
        control = null;                              // a control block governs one image
        offset = dataEnd;
    }
    if (frames.length < 2) return null;

    // Files whose frames reach past the logical screen are common enough that
    // browsers grow the canvas instead of clipping; so does this.
    let width = screenWidth;
    let height = screenHeight;
    for (const frame of frames) {
        width = Math.max(width, frame.x + frame.width);
        height = Math.max(height, frame.y + frame.height);
    }
    if (!(width > 0) || !(height > 0)) return null;

    // GIF disposal 0 (unspecified) and 1 (do not dispose) both leave the frame
    // standing; 2 restores the background, 3 the previous contents.
    const DISPOSE = { 0: 0, 1: 0, 2: 1, 3: 2 };
    const built = frames.map(frame => {
        const centiseconds = frame.control ? frame.control.delay : 0;
        return {
            x: frame.x,
            y: frame.y,
            width: frame.width,
            height: frame.height,
            // Browsers hold a frame asking for under 20ms for 100ms instead,
            // and a great many old GIFs ask for 0 expecting exactly that.
            delayMs: (centiseconds < 2 ? 10 : centiseconds) * 10,
            disposeOp: DISPOSE[frame.control ? frame.control.disposal : 0] ?? 0,
            // A GIF frame composites over what is beneath it: its transparent
            // index shows the previous frame through, which is how the format
            // builds a picture up across frames.
            blendOp: 1,
            bytes: Bitmap._buildFrameGif(frame)
        };
    });
    return {
        width: width,
        height: height,
        playCount: playCount,
        mimeType: "image/gif",
        frames: built
    };
};

Bitmap._buildFrameGif = function(frame) {
    const entries = frame.table.length / 3;
    let bits = 0;
    while (2 << bits < entries) bits++;
    const lo = value => value & 0xff;
    const hi = value => (value >> 8) & 0xff;
    const pieces = [
        // "GIF89a", then a logical screen the size of this one frame.
        new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
            lo(frame.width), hi(frame.width), lo(frame.height), hi(frame.height),
            0x80 | bits, 0x00, 0x00]),
        frame.table
    ];
    // Carried only for the transparent index; the timeline is ours, so the
    // frame's own delay and disposal are left at zero.
    if (frame.control && frame.control.transparent >= 0) {
        pieces.push(new Uint8Array([0x21, 0xf9, 0x04, 0x01, 0x00, 0x00,
            frame.control.transparent, 0x00]));
    }
    pieces.push(new Uint8Array([0x2c, 0x00, 0x00, 0x00, 0x00,
        lo(frame.width), hi(frame.width), lo(frame.height), hi(frame.height),
        frame.interlaced ? 0x40 : 0x00]));
    // The compressed data, sub-block chain and terminator included, verbatim.
    pieces.push(new Uint8Array([frame.minCodeSize]));
    pieces.push(frame.data);
    pieces.push(new Uint8Array([0x3b]));
    return Bitmap._concatBytes(pieces);
};

Bitmap.prototype._loadAnimationFrames = function(animation) {
    const urls = [];
    const images = [];
    let remaining = animation.frames.length;
    let failed = false;
    const finish = () => {
        for (const url of urls) URL.revokeObjectURL(url);
        if (!failed) {
            this._startAnimation(animation, images);
        } else if (this._image && this._image.width > 0) {
            // One unreadable frame should not cost the whole image: the still
            // decode has already succeeded on the _onLoad path, so keep it.
            this._animationDecodeUrl = this._url;
            this._onLoad();
        } else {
            this._onError();
        }
    };
    animation.frames.forEach((frame, index) => {
        const url = URL.createObjectURL(new Blob([frame.bytes], { type: animation.mimeType }));
        urls.push(url);
        const image = new Image();
        images[index] = image;
        const done = () => {
            if (--remaining === 0) finish();
        };
        image.onload = done;
        image.onerror = () => {
            failed = true;
            done();
        };
        image.src = url;
    });
};

Bitmap.prototype._startAnimation = function(animation, images) {
    this._revokeObjectUrl();
    this._image = null;
    this._destroyCanvas();
    // Canvas-backed deliberately: the canvas is the base texture's source, and
    // it keeps `blt`, `getPixel` and `bitmap.context` reading the frame that is
    // actually on screen.
    this._createCanvas(animation.width, animation.height);
    this._animation = {
        frames: animation.frames,
        images: images,
        playCount: animation.playCount,
        index: -1,
        plays: 0,
        paused: false,
        finished: false,
        due: Infinity,
        restore: null,
        restoreX: 0,
        restoreY: 0
    };
    this._animatedImage = true;
    this._loadingState = "loaded";
    this._renderAnimationFrame(0);
    this._animation.due = performance.now() + this._animationHoldTime(0);
    if (this._baseTexture) this._baseTexture.update();
    this._callLoadListeners();
};

Bitmap.prototype._animationHoldTime = function(index) {
    const frame = this._animation.frames[index];
    return Math.max(frame ? frame.delayMs : 0, Bitmap.ANIMATION_MIN_DELAY_MS);
};

/**
 * Composites one frame onto the canvas. Deliberately does not upload: callers
 * batch that, so a seek replaying N frames still costs one texture update.
 */
Bitmap.prototype._renderAnimationFrame = function(index) {
    const state = this._animation;
    const context = this._context;
    if (!state || !context) return;
    const frame = state.frames[index];
    const previous = state.index >= 0 ? state.frames[state.index] : null;
    if (previous) {
        if (previous.disposeOp === 2 && state.restore) {
            context.putImageData(state.restore, state.restoreX, state.restoreY);
        } else if (previous.disposeOp === 1) {
            context.clearRect(previous.x, previous.y, previous.width, previous.height);
        }
    }
    state.restore = null;
    if (frame.disposeOp === 2) {
        state.restore = context.getImageData(frame.x, frame.y, frame.width, frame.height);
        state.restoreX = frame.x;
        state.restoreY = frame.y;
    }
    // APNG_BLEND_OP_SOURCE replaces the region, alpha included, rather than
    // compositing over what is already there. GIF frames are always OVER.
    if (frame.blendOp === 0) context.clearRect(frame.x, frame.y, frame.width, frame.height);
    const image = state.images[index];
    if (image) {
        context.globalCompositeOperation = "source-over";
        context.globalAlpha = 1;
        context.drawImage(image, frame.x, frame.y);
    }
    state.index = index;
};

Bitmap.prototype._advanceAnimation = function() {
    const state = this._animation;
    if (state.paused || state.finished) return;
    const now = performance.now();
    if (now < state.due) return;
    const total = state.frames.length;
    let advanced = 0;
    while (now >= state.due && advanced < total) {
        let next = state.index + 1;
        if (next >= total) {
            state.plays++;
            if (state.playCount > 0 && state.plays >= state.playCount) {
                state.finished = true;
                state.due = Infinity;
                break;
            }
            next = 0;
        }
        this._renderAnimationFrame(next);
        state.due += this._animationHoldTime(next);
        advanced++;
    }
    // A long stall -- a scene load, a minimised window -- leaves `due` far in
    // the past. Resync to now instead of sprinting the backlog next frame.
    if (!state.finished && now >= state.due) {
        state.due = now + this._animationHoldTime(state.index);
    }
    if (advanced > 0 && this._baseTexture) this._baseTexture.update();
};

/**
 * Whether this bitmap is playing a decoded animation.
 *
 * @returns {boolean} True while frames are being composited.
 */
Bitmap.prototype.isAnimated = function() {
    return !!this._animation;
};

/**
 * The number of frames in the animation, or 0 for a still image.
 *
 * @readonly
 * @type number
 * @name Bitmap#animationFrameCount
 */
Object.defineProperty(Bitmap.prototype, "animationFrameCount", {
    get: function() {
        return this._animation ? this._animation.frames.length : 0;
    },
    configurable: true
});

/**
 * The index of the frame on the canvas, or -1 for a still image.
 *
 * @readonly
 * @type number
 * @name Bitmap#animationFrame
 */
Object.defineProperty(Bitmap.prototype, "animationFrame", {
    get: function() {
        return this._animation ? this._animation.index : -1;
    },
    configurable: true
});

/**
 * Holds the animation on the frame it is showing.
 */
Bitmap.prototype.pauseAnimation = function() {
    if (this._animation) this._animation.paused = true;
};

/**
 * Resumes a held animation from the frame it is showing.
 */
Bitmap.prototype.playAnimation = function() {
    const state = this._animation;
    if (!state || !state.paused) return;
    state.paused = false;
    state.due = performance.now() + this._animationHoldTime(state.index);
};

/**
 * Whether the animation is held.
 *
 * @returns {boolean} True if paused.
 */
Bitmap.prototype.isAnimationPaused = function() {
    return !!(this._animation && this._animation.paused);
};

/**
 * Jumps to a frame. Earlier frames are replayed rather than skipped, because a
 * frame in either format is a difference against the ones before it, not a
 * whole picture.
 *
 * @param {number} index - The frame to show.
 */
Bitmap.prototype.seekAnimation = function(index) {
    const state = this._animation;
    if (!state) return;
    const target = Math.max(0, Math.min(state.frames.length - 1, Math.floor(index) || 0));
    this._context.clearRect(0, 0, this.width, this.height);
    state.index = -1;
    state.restore = null;
    for (let i = 0; i <= target; i++) this._renderAnimationFrame(i);
    state.finished = false;
    state.due = performance.now() + this._animationHoldTime(target);
    if (this._baseTexture) this._baseTexture.update();
};

/**
 * Replays the animation from its first frame, loop count included.
 */
Bitmap.prototype.restartAnimation = function() {
    if (!this._animation) return;
    this._animation.plays = 0;
    this.seekAnimation(0);
};

/**
 * Overrides how many times the animation plays, ignoring the count the file
 * asked for. A GIF with no loop block asks to be shown once; this is how a
 * plugin makes one loop forever.
 *
 * @param {number} count - Passes to play; 0 loops forever.
 */
Bitmap.prototype.setAnimationLoopCount = function(count) {
    const state = this._animation;
    if (!state) return;
    state.playCount = Math.max(0, Math.floor(count) || 0);
    if (state.playCount === 0 || state.plays < state.playCount) {
        state.finished = false;
        if (state.due === Infinity) state.due = performance.now();
    }
};
Bitmap.prototype._callLoadListeners = function() {
    while (this._loadListeners.length > 0) {
        const listener = this._loadListeners.shift();
        listener(this);
    }
};

Bitmap.prototype._onError = function() {
    this._revokeObjectUrl();
    // One retry with the on-disk casing before giving up: Windows-authored
    // projects freely mix filename case that Windows resolves and a
    // case-sensitive filesystem does not.
    if (!this._triedCaseCorrection) {
        this._triedCaseCorrection = true;
        const suffix = Utils.hasEncryptedImages() ? "_" : "";
        const corrected = Utils.correctFileCase(this._url + suffix);
        if (corrected) {
            this._url = suffix && corrected.endsWith(suffix)
                ? corrected.slice(0, -suffix.length)
                : corrected;
            this._startLoading();
            return;
        }
    }
    if (this._urlIndex + 1 < this._urls.length) {
        this._urlIndex++;
        this._url = this._urls[this._urlIndex];
        this._triedCaseCorrection = false;
        this._startLoading();
        return;
    }
    this._loadingState = "error";
    // An imported 2000/2003 game draws nothing for an image it never shipped (System.json rrSkipMissingImages).
    if (typeof ImageManager !== "undefined" && ImageManager.skipsMissingImages && ImageManager.skipsMissingImages()) {
        ImageManager.throwLoadError(this);
    }
};
