/**
 * MapImageLayersManager - the Image Layers tool: a panel docked beside the map, and the layers drawn on it.
 *
 * The panel lists the map's image layers as a paint program does (the top row is drawn on top), adds one
 * from five ready-made kinds, and shows the selected layer's settings. Every change is on the map at once,
 * is a step of the map's undo history, and saves with the map. What a layer is and how the game draws it
 * come from the runtime's ReactorImageLayers (loaded here from the runtime folder, the way the 3D view
 * loads its scripts); the words and rules of the panel are RRMapImageLayers' (MapImageLayersEditor.js).
 *
 * The flat map view draws every layer at its depth, as the game does at the start of play: a picture locked
 * to the map lies on it, a repeating one is tiled across it and slides with the view by how far it follows
 * the map, one that fills the screen lies where the game's screen lies (around a map smaller than the screen,
 * else over the part of the map in view). Over the 3D view, the layers a 3D map draws lie over the canvas as
 * elements with the picture, its opacity and its blend. While the panel is open a repeating layer drifts;
 * closed, every layer rests where play starts.
 */
(function (root) {
    'use strict';
    const tt = (text) => (root.I18n ? root.I18n.tText(text) : text);
    const keyed = (key) => (root.I18n ? root.I18n.t(key) : key);
    const RUNTIME_FILE = 'reactor_image_layers.js';
    const TOOL = 'imageLayers';
    // The CSS blend closest to each of the game's.
    const CSS_BLEND = { normal: 'normal', add: 'plus-lighter', multiply: 'multiply', screen: 'screen' };
    const BLOCKED_COLOR = 0xff4040;
    // Matches ReactorScreenFilter in runtime/reactor_screen_fx.js for pixel-accurate 2D editor preview.
    const SCREEN_FILTER_FRAGMENT = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uInputClamp;
uniform vec4 uShape;
uniform vec4 uLook;
uniform vec4 uColour;
uniform vec4 uTint;
uniform vec4 uFx;
uniform vec4 uFx2;
uniform float uTime;

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float bayer4(vec2 p) {
    vec2 c = mod(floor(p), 4.0);
    int idx = int(c.y) * 4 + int(c.x);
    float m = 0.0;
    if (idx == 0) m = 0.0; else if (idx == 1) m = 8.0; else if (idx == 2) m = 2.0; else if (idx == 3) m = 10.0;
    else if (idx == 4) m = 12.0; else if (idx == 5) m = 4.0; else if (idx == 6) m = 14.0; else if (idx == 7) m = 6.0;
    else if (idx == 8) m = 3.0; else if (idx == 9) m = 11.0; else if (idx == 10) m = 1.0; else if (idx == 11) m = 9.0;
    else if (idx == 12) m = 15.0; else if (idx == 13) m = 7.0; else if (idx == 14) m = 13.0; else m = 5.0;
    return (m + 0.5) / 16.0 - 0.5;
}
vec3 gameboyRamp(float l) {
    float q = floor(clamp(l, 0.0, 0.999) * 4.0);
    if (q < 0.5) return vec3(0.059, 0.220, 0.059);
    if (q < 1.5) return vec3(0.188, 0.384, 0.188);
    if (q < 2.5) return vec3(0.545, 0.675, 0.059);
    return vec3(0.608, 0.737, 0.059);
}
vec3 thermalRamp(float l) {
    vec3 c0 = vec3(0.03, 0.02, 0.22);
    vec3 c1 = vec3(0.36, 0.05, 0.51);
    vec3 c2 = vec3(0.84, 0.13, 0.16);
    vec3 c3 = vec3(1.00, 0.61, 0.08);
    vec3 c4 = vec3(1.00, 0.99, 0.91);
    float t = clamp(l, 0.0, 1.0) * 4.0;
    if (t < 1.0) return mix(c0, c1, t);
    if (t < 2.0) return mix(c1, c2, t - 1.0);
    if (t < 3.0) return mix(c2, c3, t - 2.0);
    return mix(c3, c4, t - 3.0);
}
vec3 at(vec2 px) {
    return texture(uTexture, clamp(px * uInputSize.zw, uInputClamp.xy, uInputClamp.zw)).rgb;
}
void main() {
    vec2 size = uOutputFrame.zw;
    vec2 uv = vTextureCoord * uInputSize.xy / size;
    vec2 mid = uv * 2.0 - 1.0;
    mid *= 1.0 + uShape.x * mid.yx * mid.yx;
    uv = mid * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { finalColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

    vec2 px = uv * size;
    float tick = floor(uTime * 24.0);
    float unit = size.y / 624.0;
    if (uFx2.x > 0.0) {
        px.x += sin(uv.y * 18.0 + uTime * 2.2) * 4.5 * unit * uFx2.x;
        px.y += cos(uv.x * 14.0 + uTime * 1.7) * 3.0 * unit * uFx2.x;
    }
    if (uFx2.y > 0.0) {
        float rise = smoothstep(0.05, 0.85, uv.y);
        px.x += (sin(uv.y * 42.0 - uTime * 7.5) * 0.65 + sin(uv.y * 23.0 + uv.x * 11.0 - uTime * 5.0) * 0.35) * 4.0 * unit * uFx2.y * (0.35 + 0.65 * rise);
    }
    float block = floor(uTint.w * unit + 0.5);
    if (block > 1.0) px = (floor(px / block) + 0.5) * block;
    float wobble = uShape.z * unit;
    if (wobble > 0.0) {
        float line = floor(px.y / 2.0);
        px.x += (hash(vec2(line, tick)) - 0.5) * wobble + sin(uv.y * 9.0 + uTime * 1.7) * wobble * 0.5;
        px.x += smoothstep(0.95, 1.0, uv.y) * (hash(vec2(line, tick + 7.0)) - 0.2) * wobble * 12.0;
    }
    float fringe = uShape.y * unit;
    if (uShape.w > 0.0) {
        float beat = floor(uTime * 8.0);
        float burst = step(0.66, hash(vec2(floor(uTime * 1.3), 3.0)));
        float strip = floor(uv.y * 18.0);
        float torn = burst * step(0.72, hash(vec2(strip, beat)));
        px.x += torn * (hash(vec2(strip, beat + 11.0)) - 0.5) * size.x * 0.12 * uShape.w;
        fringe += torn * 6.0 * uShape.w * unit;
    }

    vec3 colour = at(px);
    if (fringe > 0.0) {
        colour.r = at(px + vec2(fringe, 0.0)).r;
        colour.b = at(px - vec2(fringe, 0.0)).b;
    }
    if (uFx2.z > 0.0) {
        float rad = 3.5 * unit;
        vec3 blur = (at(px + vec2(rad, 0.0)) + at(px - vec2(rad, 0.0)) + at(px + vec2(0.0, rad)) + at(px - vec2(0.0, rad))
            + at(px + vec2(rad, rad)) + at(px - vec2(rad, rad)) + at(px + vec2(rad, -rad)) + at(px - vec2(rad, -rad))) * 0.125;
        colour += max(blur - vec3(0.32), vec3(0.0)) * 1.15 * uFx2.z;
    }

    if (uFx.z > 0.0) {
        colour = mix(colour, vec3(1.0) - colour, uFx.z);
    }
    float grey = dot(colour, vec3(0.299, 0.587, 0.114));
    colour = mix(colour, vec3(grey), uColour.x);
    colour = ((colour - 0.5) * uColour.y + 0.5) * uColour.z * uTint.rgb;
    if (uFx.x > 0.0) {
        float luma = dot(clamp(colour, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
        vec3 gb = gameboyRamp(luma);
        if (block >= 2.0) {
            vec2 gcell = mod(uv * size, block);
            float grid = step(1.0, gcell.x) * step(1.0, gcell.y);
            gb *= 1.0 - (1.0 - grid) * 0.12 * uFx.x;
        }
        colour = mix(colour, gb, uFx.x);
    }
    if (uFx.y > 0.0) {
        float luma = dot(clamp(colour, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
        colour = mix(colour, thermalRamp(luma), uFx.y);
    }
    if (uFx.w > 0.0) {
        vec2 dpos = block > 1.0 ? floor(uv * size / block) : floor(uv * size);
        float d = bayer4(dpos) * (1.0 / 6.0);
        vec3 quant = floor(clamp(colour + vec3(d), 0.0, 1.0) * 6.0 + 0.5) / 6.0;
        colour = mix(colour, quant, uFx.w);
    }

    if (uLook.x > 0.0) {
        float pitch = max(2.0, floor(size.y / 240.0 + 0.5));
        colour *= 1.0 - uLook.x * step(pitch * 0.5, mod(uv.y * size.y, pitch));
    }
    colour += (hash(floor(uv * size) + vec2(tick * 17.0, tick * 5.0)) - 0.5) * uLook.y * uTint.rgb;
    if (uLook.w > 0.0) {
        float down = fract(uv.y - uTime * 0.12);
        colour += uLook.w * smoothstep(0.82, 0.97, down) * (1.0 - smoothstep(0.97, 1.0, down));
    }
    if (uColour.w > 0.0) {
        float slow = floor(uTime * 6.0);
        float scratch = step(0.7, hash(vec2(slow, 1.0))) * step(abs(uv.x - hash(vec2(slow, 2.0))) * size.x, 0.8);
        vec2 cell = floor(uv * size / (4.0 * unit));
        float speck = step(0.9996, hash(cell + slow * 13.0));
        colour += (scratch * 0.25 - speck * 0.5) * uColour.w;
        colour *= 1.0 - 0.05 * uColour.w * hash(vec2(slow, 5.0));
    }
    if (uFx2.w > 0.0) {
        float beat = 0.5 + 0.5 * sin(uTime * 2.8);
        float edge = smoothstep(0.32, 1.55, dot(mid, mid));
        colour = mix(colour, vec3(0.42, 0.02, 0.04), edge * uFx2.w * (0.35 + 0.35 * beat));
    }
    colour *= 1.0 - uLook.z * smoothstep(0.35, 1.7, dot(mid, mid));
    finalColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}`;
    const ICONS = {
        eye: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
        eyeOff: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" opacity="0.45"/><path d="M3 13 13 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
        up: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 10 8 5.5l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        down: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        remove: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
    };

    class MapImageLayersManager {
        constructor(projectController, databaseManager) {
            this.projectController = projectController;
            this.databaseManager = databaseManager;
            this.session = new RRMapImageLayers.Session();
            this.session.onStep = () => this._afterHistory();
            this.panel = null;
            this.selectedId = 0;
            // Seconds the drift preview has run; 0 is the start of play.
            this.clock = 0;
            this._frame = null;
            this._flat = [];
            // What the flat view was last built from, entry for entry: an edit that leaves it standing sets its nodes and builds nothing.
            this._flatBuilt = null;
            this._flatToken = 0;
            this._screen = [];
            this._screenFilterHidden = false;
            this._showBlockedMarks = true;
            this._sf2d = null;
            this._sf3d = null;
            this._sizes = new Map();
            this._grids = new Map();
            this._origin = { x: 0, y: 0 };
            this._cam = { x: 0, y: 0 };
            this._shown = { width: 816, height: 624 };
            this._open = { shown: true, versions: null, sfShown: null };
            // The control that takes the keyboard when the panel is next drawn (a picture or a switch was just chosen).
            this._wantFocus = null;
            this._tick = (now) => this._onFrame(now);
            // What waits to be drawn again ('panel', or 'words': the lines that quote a number) until the press or
            // the key that changed it is over. See _redrawSoon.
            this._due = null;
            this._settleTimer = null;
            // A mouse button is down: from the press until the click it makes has been handled.
            this._pressed = false;
            this._press = () => { this._pressed = true; };
            // A drag of a slider or a held arrow of a number field is one undo step: it ends when the button comes up.
            this._release = () => { this.session.endGesture(); this._pressed = false; if (this._due) this._settleSoon(); };
            this._keyUp = () => { if (this._due) this._settleSoon(); };
            // Opened over the Build bar, the tool leaves the bar up. A click on the bar or its panel is a return
            // to building: the tool closes first, so the builder has the map again when the click reaches its slot.
            this._handBack = (event) => {
                if (root.reactor?.mapTool === TOOL && event.target?.closest?.('#build-hotbar, #build-panel')) this.close();
            };
            if (projectController) projectController.mapImageLayersManager = this;
            if (typeof window !== 'undefined') {
                window.addEventListener('rr-language-changed', () => { if (this.panel) this.render(); });
                window.addEventListener('resize', () => { if (this._screen.length) this._placeScreen(); if (this._sf2d || this._sf3d) this.syncScreenFilter(); });
                window.addEventListener('rr-ui-preview-asset', () => this._scheduleUIPreviewRepaint());
                document.addEventListener('visibilitychange', () => this._syncClock());
            }
        }

        //---------------------------------------------------------------------
        // The map, the project and the runtime

        tilemap() { return this.projectController?.tilemapManager || null; }
        map() { return this.tilemap()?.currentMap || null; }
        /** The 3D view's input surface: in the map's stage exactly while the 3D view is up. */
        view3DSurface() { return typeof document !== 'undefined' ? document.querySelector('#canvas-container > #map-3d-input') : null; }
        /** Whether the game draws this map in 3D. */
        is3DMap(map = this.map()) { return !!(map && typeof RRMapElevation !== 'undefined' && RRMapElevation.hasNote(map)); }
        /** Whether the editor is currently showing a 3D map or 3D viewport. */
        is3DView(map = this.map()) { return this.is3DMap(map) || !!this.view3DSurface(); }
        system() { return this.databaseManager?.getSystem?.() || null; }
        userInterfaces() { return this.databaseManager?.getUserInterfaces?.() || []; }
        names() { return RRMapImageLayers.namesFrom(this.system(), this.userInterfaces()); }
        tile() { const tm = this.tilemap(); return { width: tm?.TILE_WIDTH || 48, height: tm?.TILE_HEIGHT || tm?.TILE_WIDTH || 48 }; }
        mapSize(map = this.map()) { const tile = this.tile(); return { width: (map?.width || 0) * tile.width, height: (map?.height || 0) * tile.height }; }
        gameScreen() { const a = this.system()?.advanced || {}; return { width: Number(a.screenWidth) || 816, height: Number(a.screenHeight) || 624 }; }
        folder() { return this.projectController?.parallaxFolder?.() || null; }
        projectPath() {
            const p = this.projectController?.getCurrentProject ? this.projectController.getCurrentProject() : this.projectController?.currentProject;
            if (p && p.path) return p.path;
            const folder = this.folder();
            if (folder && typeof require === 'function') {
                try { return require('path').resolve(folder, '..', '..'); } catch (_) {}
            }
            return null;
        }
        movieFolder() {
            const rootPath = this.projectPath();
            if (!rootPath || typeof require !== 'function') return null;
            try { return require('path').join(rootPath, 'movies'); } catch (_) { return null; }
        }
        movieFiles() {
            const folder = this.movieFolder();
            if (!folder || typeof RRAssetFiles === 'undefined' || !RRAssetFiles.list) return [];
            const now = typeof performance !== 'undefined' ? performance.now() : 0, kept = this._movieListing;
            if (kept && kept.folder === folder && (now - kept.at < 250 || this.session._gesture)) return kept.files;
            let entries = [];
            try { entries = RRAssetFiles.list(folder, ['.webm', '.mp4'], { anyCase: true }); } catch (error) { console.error('Error reading movies folder:', error); }
            const files = entries.map(e => e.relativePath);
            const urls = new Map();
            for (const e of entries) urls.set(e.relativePath, RRAssetFiles.toUrl ? RRAssetFiles.toUrl(e.absolutePath) : 'file://' + e.absolutePath);
            this._movieListing = { folder, at: now, files, names: new Set(files), urls };
            return files;
        }
        movieUrlOf(name) {
            const folder = this.movieFolder();
            if (!folder || !name) return '';
            if (!this._movieListing || this._movieListing.folder !== folder) this.movieFiles();
            const kept = this._movieListing && this._movieListing.folder === folder ? this._movieListing : null;
            if (kept && kept.urls.has(name)) return kept.urls.get(name);
            if (typeof require === 'function') {
                try {
                    const full = require('path').join(folder, String(name));
                    return (typeof RRAssetFiles !== 'undefined' && RRAssetFiles.toUrl) ? RRAssetFiles.toUrl(full) : 'file://' + full;
                } catch (_) {}
            }
            return '';
        }
        /**
         * The pictures in img/parallaxes. One edit asks several times, so the folder is read once per moment;
         * a drag of a slider or a held arrow lasts longer than that and reads nothing: it keeps the reading it began with.
         */
        files() {
            const folder = this.folder();
            if (!folder || typeof RRAssetFiles === 'undefined') return [];
            const now = typeof performance !== 'undefined' ? performance.now() : 0, kept = this._listing;
            if (kept && kept.folder === folder && (now - kept.at < 250 || this.session._gesture)) return kept.files;
            let files = [];
            try { files = RRAssetFiles.listImageReferences(folder); } catch (error) { console.error('Error reading parallaxes folder:', error); }
            this._listing = { folder, at: now, files, names: null, urls: new Map() };
            return files;
        }
        /** The names in img/parallaxes as a set, made once per reading of the folder. */
        have() {
            const files = this.files(), kept = this._listing;
            if (!kept || kept.files !== files) return new Set(files);
            return kept.names || (kept.names = new Set(files));
        }
        /**
         * The address of a picture. Finding it asks the disk several times, and every redraw asks for every
         * layer, so an address is found once per reading of the folder and nothing is asked while a layer scrolls.
         */
        urlOf(name) {
            const folder = this.folder();
            if (!folder || !name || typeof RRAssetFiles === 'undefined') return '';
            if (!this._listing || this._listing.folder !== folder) this.files();
            const kept = this._listing && this._listing.folder === folder ? this._listing : null;
            if (kept && kept.urls.has(name)) return kept.urls.get(name);
            const url = RRAssetFiles.imageUrlFor(folder, name);
            if (kept) kept.urls.set(name, url);
            return url;
        }

        /** The game's own image layer rules, loaded once from the runtime the editor ships with. */
        ensureRuntime() {
            if (root.ReactorImageLayers) return Promise.resolve(true);
            if (!this._runtime) this._runtime = this._loadRuntime().then(ok => { if (!ok) this._runtime = null; return ok; });
            return this._runtime;
        }

        async _loadRuntime() {
            const script = (url, label) => new Promise((resolve, reject) => {
                const element = document.createElement('script');
                element.src = url;
                element.dataset.rrSource = label;
                element.onload = resolve;
                element.onerror = () => { element.remove(); reject(new Error(`Could not load ${label}`)); };
                document.head.appendChild(element);
            });
            try {
                const host = root.RPGReactorWebHost;
                if (host?.mode === 'web' && host.projectRoot && typeof host.assetUrl === 'function') {
                    const url = `${String(host.projectRoot).replace(/\/+$/, '')}/js/${RUNTIME_FILE}`;
                    await script(host.assetUrl(url), url);
                } else {
                    const runtimePath = this.projectController?.projectManager?.getRuntimePath?.();
                    if (!runtimePath || typeof require !== 'function') return false;
                    const fs = require('fs'), full = require('path').join(runtimePath, RUNTIME_FILE);
                    if (!fs.existsSync(full)) return false;
                    const url = URL.createObjectURL(new Blob([fs.readFileSync(full, 'utf8') + '\n//# sourceURL=' + full], { type: 'text/javascript' }));
                    try { await script(url, full); } finally { URL.revokeObjectURL(url); }
                }
            } catch (error) {
                console.warn('Image layers:', error);
            }
            return !!root.ReactorImageLayers;
        }

        //---------------------------------------------------------------------
        // The tool

        toggle() { if (this.panel) this.close(); else this.open(); }

        async open() {
            const map = this.map();
            if (!map || this.panel || this._opening) return false;
            this._opening = true;
            let ready = false;
            try { ready = await this.ensureRuntime(); } finally { this._opening = false; }
            if (!ready || this.map() !== map) {
                if (!ready) this._alert(tt('Screen Layers needs the runtime file reactor_image_layers.js.'));
                return false;
            }
            root.reactor?.claimMapTool?.(TOOL);
            this.session.bind(map);
            this._joinHistory();
            const panel = document.createElement('div');
            panel.className = 'lighting-panel rr-accent-scrollbar rr-image-layers-panel';
            panel.setAttribute('role', 'region');
            panel.setAttribute('aria-labelledby', 'rr-image-layers-title');
            if (!root.reactor?.mapSideDock?.()) panel.classList.add('is-floating');
            this.panel = panel;
            if (!root.reactor?.dockMapPanel?.(panel)) document.body.appendChild(panel);
            this._markButton(true);
            document.addEventListener('mousedown', this._press, true);
            document.addEventListener('mouseup', this._release, true);
            document.addEventListener('keyup', this._keyUp, true);
            document.addEventListener('click', this._handBack, true);
            if (!this.session.layer(this.selectedId)) this.selectedId = this._topId();
            this._screenFilterHidden = false;
            this.render();
            // The keyboard starts in the panel, at the first thing to do there.
            this._focus('add');
            this.syncHistoryButtons();
            this.refreshMap();
            this.syncScreenFilter();
            return true;
        }

        close() {
            if (!this.panel) return;
            this._closeMenu();
            if (typeof RRMaterialPopup !== 'undefined') RRMaterialPopup.close();
            root.reactor?.databaseEditorUI?._closeImagePicker?.();
            const panel = this.panel;
            this.panel = null;
            this._wantFocus = null;
            this._due = null;
            this._pressed = false;
            if (this._settleTimer !== null) { clearTimeout(this._settleTimer); this._settleTimer = null; }
            document.removeEventListener('mousedown', this._press, true);
            document.removeEventListener('mouseup', this._release, true);
            document.removeEventListener('keyup', this._keyUp, true);
            document.removeEventListener('click', this._handBack, true);
            if (root.reactor?.undockMapPanel) root.reactor.undockMapPanel(panel); else panel.remove();
            this._markButton(false);
            this.session.endGesture();
            // A look at a version ends with the tool: the map shows the start of play again.
            this.session.looking.clear();
            this._clearScreenFilterPreview();
            this._syncClock();
            this._drawMarks();
            this.refreshMap();
            const mapEditor = root.reactor?.mapEditor;
            root.reactor?.uiManager?.updateUndoRedoButtons?.(!!mapEditor?.canUndo?.(), !!mapEditor?.canRedo?.());
            root.reactor?.releaseMapTool?.(TOOL);
        }

        /** Something the author must know before the tool can go on, said in the editor's own dialog. */
        _alert(text) {
            const ui = root.reactor?.uiManager;
            if (ui?.showAlert) ui.showAlert(keyed('menu.imageLayers'), text);
            else root.RRDialog?.alert?.(text, { title: keyed('menu.imageLayers') });
        }

        /** The toolbar button shows whether the tool is in hand. */
        _markButton(on) {
            const button = document.querySelector('.tool-button[data-action="image-layers"]');
            button?.classList.toggle('active', on);
            button?.setAttribute('aria-pressed', String(on));
        }

        /** The map's one undo history takes this tool's steps in the order they were made. */
        _joinHistory() {
            const history = root.reactor?.mapHistory;
            if (history?.register) history.register(TOOL, { object: this.session, label: () => 'Screen Layer', settle: () => this.session.endGesture() });
        }

        syncHistoryButtons() {
            if (this.panel) root.reactor?.uiManager?.updateUndoRedoButtons?.(this.session.canUndo(), this.session.canRedo());
        }

        /** An undo or a redo changed the list, from this panel or from another tool's. */
        _afterHistory() {
            if (!this.session.layer(this.selectedId)) this.selectedId = this._topId();
            if (this.panel) this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            this.syncScreenFilter();
        }

        _topId() {
            const layers = this.session.layers(), first = root.ReactorImageLayers ? RRMapImageLayers.order(layers)[0] : undefined;
            return first === undefined ? 0 : this.session.idOf(layers[first]);
        }

        //---------------------------------------------------------------------
        // Edits

        /** Change the selected layer. A `gesture` name makes the changes of one drag a single step. */
        edit(patch, gesture = null) {
            if (!this.session.change(this.selectedId, patch, gesture)) return false;
            this.syncHistoryButtons();
            this.refreshMap();
            return true;
        }

        /** A one-shot change: on the map, and the panel shows what was kept. */
        commit(patch) {
            this.session.endGesture();
            if (!this.edit(patch)) return false;
            this.render();
            return true;
        }

        addLayer(key, picture) {
            if (key === 'filter') return this.addFilterLayer(picture || 'crt');
            if (key === 'video') return this.addVideoLayer(picture || '');
            if (key === 'ui') return this.addUILayer(picture || 0);
            if (!picture) return 0;
            const id = this.session.add(RRMapImageLayers.make(key, picture));
            if (!id) return 0;
            this.selectedId = id;
            // The picture grid had the keyboard and is gone: the new layer's row takes it.
            this._wantFocus = `pick-${id}`;
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return id;
        }

        addFilterLayer(type = 'crt') {
            const id = this.session.add(RRMapImageLayers.make('filter', type));
            if (!id) return 0;
            this.selectedId = id;
            this._wantFocus = 'filter-type';
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return id;
        }

        addVideoLayer(movie) {
            if (!movie) return 0;
            const id = this.session.add(RRMapImageLayers.make('video', movie));
            if (!id) return 0;
            this.selectedId = id;
            this._wantFocus = `pick-${id}`;
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return id;
        }

        addUILayer(interfaceId) {
            const id = this.session.add(RRMapImageLayers.make('ui', interfaceId));
            if (!id) return 0;
            this.selectedId = id;
            this._wantFocus = 'ui-interface';
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return id;
        }

        removeLayer(id) {
            const listed = this._listedIds(), at = listed.indexOf(id);
            if (!this.session.remove(id)) return false;
            if (this.selectedId === id) this.selectedId = listed[at + 1] || listed[at - 1] || 0;
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return true;
        }

        moveLayer(id, direction) {
            if (!this.session.move(id, direction)) return false;
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return true;
        }

        moveLayerTo(id, targetId, position = 'before') {
            if (!this.session.moveTo(id, targetId, position)) return false;
            this.render();
            this.syncHistoryButtons();
            this.refreshMap();
            return true;
        }

        select(id) {
            if (this.selectedId === id) return;
            this.session.endGesture();
            this.selectedId = id;
            this.render();
            this._drawMarks();
        }

        setHidden(id, hidden) {
            this.session.setHidden(id, hidden);
            this.render();
            this._drawMarks();
            this.refreshMap();
        }

        setScreenFilter(next, gesture = null, redraw = true) {
            if (!gesture) this.session.endGesture();
            if (!this.session.setScreenFilter(next, gesture)) return false;
            this.syncHistoryButtons();
            if (redraw) this.render();
            this.syncScreenFilter();
            return true;
        }

        setScreenFilterHidden(hidden) {
            this._screenFilterHidden = !!hidden;
            if (this.panel) this.render();
            this.syncScreenFilter();
        }

        _listedIds() {
            const layers = this.session.layers();
            return RRMapImageLayers.order(layers).map(index => this.session.idOf(layers[index]));
        }

        //---------------------------------------------------------------------
        // The panel

        _el(tag, className, text) {
            const el = document.createElement(tag);
            if (className) el.className = className;
            if (text !== undefined) el.textContent = text;
            return el;
        }

        _iconButton(className, icon, label, onClick) {
            const button = this._el('button', `rr-image-layer-icon ${className}`);
            button.type = 'button';
            button.innerHTML = ICONS[icon];
            button.title = label;
            button.setAttribute('aria-label', label);
            button.addEventListener('click', (event) => { event.stopPropagation(); onClick(); });
            return button;
        }

        render() {
            const panel = this.panel;
            if (!panel) return;
            const R = root.ReactorImageLayers, map = this.map();
            if (!R || !map) return;
            if (typeof RRMaterialPopup !== 'undefined') RRMaterialPopup.close();
            this._closeMenu();
            this._due = null;
            // The control in hand keeps the keyboard when the panel is drawn again, unless another was named to take it.
            const active = document.activeElement, focusKey = this._wantFocus || (panel.contains(active) ? active.getAttribute('data-focus') : null);
            this._wantFocus = null;
            const scroll = panel.scrollTop;
            panel.replaceChildren();
            const is3D = this.is3DView(map), files = this.files();

            // The dock's panel header: an accent strip, the tool's icon, its name and the close button (as Media Surfaces).
            const head = this._el('div', 'rr-modal-header rr-dock-head rr-image-layers-head');
            const icon = this._el('img', 'rr-dock-head-icon');
            icon.src = 'images/icon-image-layers.svg'; icon.alt = '';
            const title = this._el('div', 'rr-modal-title rr-dock-head-title rr-image-layers-title', keyed('menu.imageLayers'));
            title.id = 'rr-image-layers-title';
            const close = this._el('button', 'rr-modal-close rr-image-layers-close', '×');
            close.type = 'button';
            close.setAttribute('aria-label', tt('Close'));
            close.setAttribute('data-rr-i18n-skip', '');
            close.addEventListener('click', () => this.close());
            head.append(icon, title, close);
            panel.append(head);
            panel.append(this._el('div', 'lit-note rr-image-layers-about', tt('Pictures drawn with this map: a painted map, fog, clouds, a far background, a screen overlay.')));

            const add = this._el('button', 'rr-button-primary rr-image-layer-add', tt('Add Layer…'));
            add.type = 'button';
            add.setAttribute('aria-haspopup', 'menu');
            add.setAttribute('data-focus', 'add');
            add.addEventListener('click', () => this._openMenu(add));
            panel.append(add);

            panel.append(this._listCard(map, is3D, files));
            const selected = this.session.layer(this.selectedId);
            if (selected) panel.append(this._settingsCard(selected, map, is3D, files));

            // The themed steppers wrap the number fields now, so the focus given back below is not lost to the wrapping.
            root.RRNumberSteppers?.enhanceAll?.(panel);
            panel.scrollTop = scroll;
            if (focusKey) this._focus(focusKey);
        }

        /** Give the keyboard to a control of the panel, by the name it carries. */
        _focus(key) {
            let target = this.panel ? this.panel.querySelector(`[data-focus="${key}"]`) : null;
            // A Move button that reached the end is disabled: the keyboard goes to the other one, else to its row.
            if (target?.disabled) {
                const row = target.closest('.rr-image-layer-item');
                target = row?.querySelector('.rr-image-layer-up:not(:disabled), .rr-image-layer-down:not(:disabled)') || row?.querySelector('.rr-image-layer-pick');
            }
            target?.focus({ preventScroll: true });
            return !!target;
        }

        /**
         * Something was chosen in a window or a grid that took the keyboard and is now gone: `key` names the
         * control that gets it back, whether or not the choice redrew the panel.
         */
        _after(key, choose) {
            this._wantFocus = key;
            choose();
            if (this._wantFocus === key) { this._wantFocus = null; this._focus(key); }
        }

        /**
         * Words into an element. A name the words quote (marked as one piece by RRMapImageLayers.ltr and .own)
         * becomes an element of its own: it reads in its own direction in a right-to-left language, and a
         * picture's name is not broken across two lines while it fits on one.
         */
        _say(element, text) {
            const parts = String(text).split(/([\u2066\u2068][^\u2069]*\u2069)/);
            if (parts.length === 1) { element.textContent = parts[0]; return element; }
            element.textContent = '';
            for (const part of parts) {
                if (!part) continue;
                const mark = part.charCodeAt(0);
                if (mark !== 0x2066 && mark !== 0x2068) { element.append(part); continue; }
                const name = this._el('bdi', mark === 0x2066 ? 'rr-image-layer-word is-file' : 'rr-image-layer-word', part.slice(1, -1));
                if (mark === 0x2066) name.setAttribute('dir', 'ltr');
                element.append(name);
            }
            return element;
        }

        /**
         * Draw again, later. A number is taken when its field is left, and the field is left by the press or
         * the key that goes to another control: while that is under way the page must stay as it is, or the
         * click lands on a control that is gone and the keyboard with it. So the number is put on the map at
         * once and shown where it stands, and what else quotes it is drawn when the press or key is over:
         * `what` is 'panel' (all of it) or 'words' (the lines that say a layer's conditions).
         */
        _redrawSoon(what) {
            if (what === 'panel' || !this._due) this._due = what;
            this._settleSoon();
        }

        _settleSoon() {
            if (this._settleTimer !== null) return;
            this._settleTimer = setTimeout(() => { this._settleTimer = null; this._settle(); }, 0);
        }

        /**
         * Draw what is due, unless a button is down or a list or a window of the tool's is open over the
         * panel: the release, or the key that closes it, tries again.
         */
        _settle() {
            const due = this._due;
            if (!due || !this.panel) { this._due = null; return; }
            if (this._pressed || this._busy()) return;
            this._due = null;
            if (due === 'panel') this.render(); else this._refreshWords();
        }

        /** Whether the Add menu, the image/video picker, a list of the panel or the switch and variable window is open. */
        _busy() {
            const picker = document.getElementById?.('image-picker-modal');
            const pickerOpen = !!(picker && picker.style && picker.style.display && picker.style.display !== 'none');
            return !!this._menu || pickerOpen || (typeof RRMaterialPopup !== 'undefined' && RRMaterialPopup.isOpen())
                || !!document.querySelector('.rr-shim-popup, .switch-variable-picker-modal');
        }

        /**
         * The list and the Shown line say a layer's conditions in words. After a number in them changed, the
         * selected layer's are written again where they stand: no row and no button is put in another's place.
         */
        _refreshWords() {
            const panel = this.panel, layer = this.session.layer(this.selectedId);
            if (!panel || !layer) return;
            const names = this.names();
            const item = panel.querySelector(`.rr-image-layer-item[data-layer="${this.selectedId}"]`);
            const text = item ? item.querySelector('.rr-image-layer-text') : null;
            if (text) {
                const words = RRMapImageLayers.rowLines(layer, names, this.is3DView());
                const lines = Array.from(text.children).filter(child => child.classList.contains('rr-image-layer-line'));
                const warning = lines.find(line => line.classList.contains('rr-image-layer-warning')) || null;
                const said = lines.filter(line => line !== warning);
                words.lines.forEach((line, at) => this._say(said[at] || text.insertBefore(this._el('span', 'rr-image-layer-line'), warning), line));
                for (const line of said.slice(words.lines.length)) line.remove();
                item.querySelector('.rr-image-layer-pick').title = [words.title, ...words.lines, warning ? warning.textContent : ''].filter(Boolean).join('\n');
            }
            const meta = panel.querySelector('.rr-image-layer-shown-meta');
            if (meta && layer) {
                const shown = RRMapImageLayers.conditionWords(layer, names);
                this._say(meta, shown.length ? shown.join(' · ') : tt('Always'));
            }
        }

        _section(titleText, meta) {
            const section = this._el('div', 'lit-section');
            const header = this._el('div', 'lit-section-header');
            header.append(this._el('span', '', titleText));
            const metaHost = this._el('span', 'lit-section-meta', meta || '');
            metaHost.setAttribute('data-rr-i18n-skip', '');
            header.append(metaHost);
            const body = this._el('div', 'lit-section-body');
            section.append(header, body);
            return { section, body };
        }

        _listCard(map, is3D, files) {
            // The rows are the layers: an entry of the stored list that is no layer has none.
            const layers = this.session.layers(), names = this.names(), listed = RRMapImageLayers.order(layers);
            const card = this._section(tt('Layers'), String(listed.length));
            card.section.classList.add('rr-image-layer-list-card');
            if (!listed.length) {
                card.body.append(this._el('div', 'lit-empty', tt('No image layers on this map yet. Add Layer makes the first one.')));
                return card.section;
            }
            const list = this._el('div', 'rr-image-layer-list');
            const have = new Set(files);
            let dragId = 0;
            const clearDropMarks = () => {
                for (const row of list.querySelectorAll('.is-drop-before, .is-drop-after, .is-dragging')) {
                    row.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging');
                }
            };
            for (const index of listed) {
                const layer = layers[index], id = this.session.idOf(layer), hidden = this.session.isHidden(layer);
                const words = RRMapImageLayers.rowLines(layer, names, is3D);
                const isStruct = RRMapImageLayers.isStructure(layer);
                const isFilter = RRMapImageLayers.isFilter(layer);
                const isVideo = RRMapImageLayers.isVideo(layer);
                const isUI = RRMapImageLayers.isUI(layer);
                const isSpecial = isFilter || isVideo || isUI;
                const kindTitle = isFilter ? tt('Screen filter') : isVideo ? tt('Video overlay') : isUI ? tt('User interface') : isStruct ? tt('Structure') : tt('Image layer');

                const item = this._el('div', 'rr-image-layer-item' + (id === this.selectedId ? ' is-selected' : '') + (hidden ? ' is-hidden' : '') + (isStruct ? ' is-structure' : ''));
                item.setAttribute('data-rr-i18n-skip', '');
                item.dataset.layer = String(id);

                // Accent-strip header bar (drag grip, layer kind, visibility + reorder + remove actions).
                const itemHead = this._el('div', 'rr-image-layer-item-head');
                if (!isStruct) {
                    const grip = this._el('span', 'rr-image-layer-drag', '⋮⋮');
                    grip.title = tt('Drag to reorder');
                    grip.setAttribute('aria-hidden', 'true');
                    itemHead.append(grip);
                    item.draggable = true;
                    item.addEventListener('dragstart', (event) => {
                        dragId = id;
                        item.classList.add('is-dragging');
                        if (event.dataTransfer) {
                            event.dataTransfer.effectAllowed = 'move';
                            try { event.dataTransfer.setData('text/plain', String(id)); } catch (_) {}
                        }
                    });
                    item.addEventListener('dragover', (event) => {
                        if (!dragId || dragId === id || !this.session.canMoveTo(dragId, id)) return;
                        event.preventDefault();
                        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
                        const rect = item.getBoundingClientRect?.();
                        const pos = rect && event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
                        for (const row of list.querySelectorAll('.is-drop-before, .is-drop-after')) {
                            if (row !== item) row.classList.remove('is-drop-before', 'is-drop-after');
                        }
                        item.classList.toggle('is-drop-before', pos === 'before');
                        item.classList.toggle('is-drop-after', pos === 'after');
                    });
                    item.addEventListener('dragleave', (event) => {
                        if (!event.relatedTarget || !item.contains(event.relatedTarget)) {
                            item.classList.remove('is-drop-before', 'is-drop-after');
                        }
                    });
                    item.addEventListener('drop', (event) => {
                        if (!dragId || dragId === id || !this.session.canMoveTo(dragId, id)) return;
                        event.preventDefault();
                        const rect = item.getBoundingClientRect?.();
                        const pos = rect && event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
                        const moved = dragId;
                        dragId = 0;
                        clearDropMarks();
                        this.moveLayerTo(moved, id, pos);
                    });
                    item.addEventListener('dragend', () => {
                        dragId = 0;
                        clearDropMarks();
                    });
                }
                itemHead.append(this._el('span', 'rr-image-layer-kind', kindTitle));

                const actions = this._el('div', 'rr-image-layer-actions');
                const eyeBtn = this._iconButton('rr-image-layer-eye', hidden ? 'eyeOff' : 'eye',
                    hidden ? tt('Show on the map (in the editor only)') : tt('Hide on the map (in the editor only)'), () => this.setHidden(id, !hidden));
                eyeBtn.setAttribute('aria-pressed', String(!hidden));
                eyeBtn.setAttribute('data-focus', `eye-${id}`);
                actions.append(eyeBtn);
                if (!isStruct) {
                    const up = this._iconButton('rr-image-layer-up', 'up', tt('Move up'), () => this.moveLayer(id, -1));
                    up.disabled = !this.session.canMove(id, -1);
                    up.setAttribute('data-focus', `up-${id}`);
                    const down = this._iconButton('rr-image-layer-down', 'down', tt('Move down'), () => this.moveLayer(id, 1));
                    down.disabled = !this.session.canMove(id, 1);
                    down.setAttribute('data-focus', `down-${id}`);
                    const remove = this._iconButton('rr-image-layer-remove', 'remove', tt('Remove this layer'), () => this.removeLayer(id));
                    actions.append(up, down, remove);
                }
                itemHead.append(actions);
                item.append(itemHead);

                const pick = this._el('button', 'rr-image-layer-pick');
                pick.type = 'button';
                pick.setAttribute('data-focus', `pick-${id}`);
                if (id === this.selectedId) pick.setAttribute('aria-current', 'true');
                const badgeCls = isFilter ? ' is-filter' : isVideo ? ' is-video' : isUI ? ' is-ui' : '';
                const thumb = this._el('span', 'rr-image-layer-thumb rr-dark-surface' + badgeCls);
                if (isFilter) thumb.textContent = 'FX';
                else if (isVideo) thumb.textContent = 'VID';
                else if (isUI) thumb.textContent = 'UI';
                else this._showPicture(thumb, layer.name);
                const text = this._el('span', 'rr-image-layer-text');
                text.append(this._el('span', 'rr-image-layer-name' + ((!isSpecial && layer.name) || (isVideo && layer.movie) ? ' rr-image-layer-file' : ''), words.title));
                for (const line of words.lines) text.append(this._say(this._el('span', 'rr-image-layer-line'), line));
                let problem = words.warning || '';
                if (!problem && !isSpecial && layer.name && !have.has(layer.name)) problem = tt('This picture is not in img/parallaxes.');
                else if (!problem && isVideo && layer.movie && this.movieFolder()) {
                    const movies = this.movieFiles();
                    if (movies.length && !movies.includes(layer.movie)) problem = tt('This video is not in movies.');
                } else if (!problem && isUI && layer.interfaceId > 0) {
                    const uis = this.userInterfaces();
                    if (uis.length && !uis.some(u => u && Number(u.id) === Number(layer.interfaceId))) problem = tt('This User Interface is no longer in the Database.');
                }
                if (problem) text.append(this._el('span', 'rr-image-layer-line rr-image-layer-warning', problem));
                pick.title = [words.title, ...words.lines, problem].filter(Boolean).join('\n');
                pick.append(thumb, text);
                pick.addEventListener('click', () => this.select(id));
                item.append(pick);
                list.append(item);
            }
            card.body.append(list);
            card.body.append(this._el('div', 'lit-note', tt('The top row is drawn on top. Drag layers or use arrows to reorder within the same depth.')));
            return card.section;
        }

        /** A row on the label | field grid. */
        _row(label, ...controls) {
            const row = this._el('div', 'lit-row rr-image-layer-row');
            row.append(this._el('span', 'rr-image-layer-label', label));
            const field = this._el('div', 'rr-image-layer-field');
            field.append(...controls.filter(Boolean));
            row.append(field);
            return row;
        }

        /**
         * A row with one list. The list stands beside its label while the entry it shows fits there; a longer
         * entry (some languages' words are) puts the list under the label at the card's width, so it is read whole.
         */
        _listRow(label, focus, options, value, onChange) {
            const select = this._select(options, value, label, onChange);
            select.setAttribute('data-focus', focus);
            const row = this._row(label, select);
            row.classList.add('is-list');
            return row;
        }

        /** A line of plain words under a row, in the field column. */
        _hint(text, className = '') {
            const row = this._el('div', 'lit-row rr-image-layer-row');
            row.append(this._el('span', ''));
            const hint = this._el('div', 'rr-image-layer-hint ' + className, text);
            hint.setAttribute('data-rr-i18n-skip', '');
            row.append(hint);
            return row;
        }

        _select(options, value, label, onChange) {
            const select = this._el('select', 'lit-select');
            select.setAttribute('aria-label', label);
            // A fourth entry is a few words shown under the option in the list.
            for (const [optionValue, text, disabled, words] of options) {
                const option = this._el('option', '', text);
                option.value = String(optionValue);
                if (disabled) option.disabled = true;
                if (words) option.title = words;
                select.append(option);
            }
            select.value = String(value);
            select.addEventListener('change', () => onChange(select.value));
            return select;
        }

        /**
         * A number field: every keystroke shows on the map. One visit to the field is one undo step, and so is
         * one held arrow (the themed stepper sends a change for every repeat, so a change does not end the
         * step: leaving the field, Enter, the arrow key or the mouse button coming up does). A field left empty
         * takes back the number it had. Nothing on the panel is put in another's place when the field is left:
         * the click that left it lands on what it was aimed at.
         */
        _number(value, { min, max, step = 1, label, width = 60, focus }, read) {
            const input = this._el('input', 'lit-input');
            input.type = 'number';
            if (min !== undefined) input.min = String(min);
            if (max !== undefined) input.max = String(max);
            input.step = String(step);
            input.value = String(value);
            input.style.width = width + 'px';
            input.setAttribute('aria-label', label);
            if (focus) input.setAttribute('data-focus', focus);
            const gesture = focus || label;
            let kept = Number(value) || 0;
            /** The number in the field, inside its limits; null while the field holds none. */
            const typed = () => {
                const text = String(input.value).trim();
                let n = text === '' || text === '-' ? NaN : Number(text);
                if (!Number.isFinite(n)) return null;
                if (min !== undefined) n = Math.max(min, n);
                if (max !== undefined) n = Math.min(max, n);
                return n;
            };
            const apply = () => {
                const n = typed();
                if (n === null) return;
                kept = n;
                this.edit(read(n), gesture);
            };
            input.addEventListener('input', apply);
            // The field shows what was kept; the words that quote the number are written again once the press or the
            // key that left the field is over.
            input.addEventListener('change', () => { apply(); input.value = String(kept); this._redrawSoon('words'); });
            // Only this field's own step: the stepper of another field gives that field the keyboard after its first change.
            const done = () => this.session.endGesture(gesture);
            input.addEventListener('blur', done);
            input.addEventListener('keyup', (event) => { if (event.key === 'Enter' || event.key === 'ArrowUp' || event.key === 'ArrowDown') done(); });
            return input;
        }

        _unit(text) {
            const unit = this._el('span', 'rr-image-layer-unit', text);
            unit.setAttribute('data-rr-i18n-skip', '');
            return unit;
        }

        /**
         * The field of a chosen switch or variable: "0012: Chapter", or a muted None. It wears the look of the
         * panel's lists, and a click opens the editor's own switch and variable picker.
         */
        _reference(kind, id, onPick, focus) {
            const names = this.names();
            const button = this._el('button', 'rr-image-layer-reference' + (id ? '' : ' is-empty'));
            button.type = 'button';
            button.setAttribute('data-focus', focus);
            button.setAttribute('data-rr-i18n-skip', '');
            button.setAttribute('aria-haspopup', 'dialog');
            const text = id ? (kind === 'switch' ? names.switchLabel(id) : names.variableLabel(id)) : tt('None');
            const hint = kind === 'switch' ? tt('Choose a switch') : tt('Choose a variable');
            button.title = id ? `${text}\n${hint}` : hint;
            button.setAttribute('aria-label', `${hint}: ${text}`);
            const caret = this._el('span', 'rr-image-layer-reference-caret', '▼');
            caret.setAttribute('aria-hidden', 'true');
            button.append(this._el('span', 'rr-image-layer-reference-label' + (id ? ' rr-image-layer-own' : ''), text), caret);
            button.addEventListener('click', () => this._pick(kind, id, onPick, focus));
            return button;
        }

        /** The editor's own switch and variable window. What is chosen there lands in the field named by `focus`, and so does the keyboard. */
        _pick(kind, id, onPick, focus) {
            if (typeof SwitchVariablePicker === 'undefined') return;
            const picker = new SwitchVariablePicker(this.databaseManager, this.projectController);
            picker.show(kind, id || 1, (selectedId) => { if (selectedId) this._after(focus, () => onPick(selectedId)); });
        }

        /** A condition's tick box with its words: ticking it opens the picker, clearing it removes the condition. */
        _toggle(text, on, focus, onTick, onClear) {
            const label = this._el('label', 'rr-image-layer-toggle');
            const box = this._el('input', '');
            box.type = 'checkbox';
            box.checked = !!on;
            box.setAttribute('data-focus', focus);
            box.addEventListener('change', () => { if (box.checked) { box.checked = false; onTick(); } else onClear(); });
            label.append(box, this._el('span', '', text));
            return label;
        }

        /** A card that opens and closes. `sentence` says its state is a sentence: it gets a line of its own under the title, whole. */
        _group(titleText, meta, key, open, sentence = false) {
            const group = this._el('details', 'lit-group rr-image-layer-group');
            group.open = open;
            const summary = this._el('summary', 'lit-group-title');
            summary.append(this._el('span', '', titleText));
            const metaHost = this._say(this._el('span', `rr-image-layer-group-meta rr-image-layer-${key}-meta` + (sentence ? ' is-sentence' : '')), meta);
            metaHost.setAttribute('data-rr-i18n-skip', '');
            summary.append(metaHost);
            summary.setAttribute('data-focus', `group-${key}`);
            const body = this._el('div', 'lit-group-body');
            group.append(summary, body);
            group.addEventListener('toggle', () => { if (group.isConnected) this._open[key] = group.open; });
            return { group, body };
        }

        _settingsCard(layer, map, is3D, files) {
            const R = root.ReactorImageLayers, M = RRMapImageLayers, names = this.names();
            if (M.isFilter(layer)) return this._filterSettingsCard(layer);
            if (M.isVideo(layer)) return this._videoSettingsCard(layer);
            if (M.isUI(layer)) return this._uiSettingsCard(layer);
            const record = R.normalize(layer), rows = M.rows(layer, is3D), has = (row) => rows.includes(row);
            const card = this._section(tt('Layer'), record.name);
            card.section.querySelector('.lit-section-meta').classList.add('rr-image-layer-file');
            const body = card.body;
            if (M.isStructure(layer)) {
                // Made from a placed structure and made again whenever it changes: what it is, and where to change it.
                body.append(this._el('div', 'lit-note rr-image-layer-structure', M.describe(layer)));
                body.append(this._el('div', 'lit-note rr-image-layer-structure',
                    tt('Part of a placed structure. Move or remove the structure on the map; change it in Database › Structures.')));
                return card.section;
            }
            body.classList.add('rr-image-layer-settings');

            const note = M.note3D(layer, is3D);
            if (note) {
                const notice = this._el('div', 'rr-image-layer-notice');
                notice.append(this._el('div', '', note.text));
                const fixBtn = this._el('button', 'rr-btn-secondary rr-image-layer-3d-fix', tt('Make visible in 3D'));
                fixBtn.type = 'button';
                fixBtn.setAttribute('data-focus', 'fix-3d');
                fixBtn.addEventListener('click', () => this.commit({ layer: 'over', fit: 'fill' }));
                notice.append(fixBtn);
                body.append(notice);
            }

            // Picture: one large tile, chosen from a grid. Its name lies under the picture, whole.
            const holder = this._el('div', 'rr-image-layer-picture');
            holder.setAttribute('data-rr-i18n-skip', '');
            holder.innerHTML = RRMaterialPopup.tile({ cls: 'rr-image-layer-tile', value: record.name, url: this.urlOf(record.name), blank: tt('(None)'), attrs: 'data-focus="picture"' });
            const tile = holder.firstElementChild, face = tile.querySelector('.rr-material-tile-face');
            face.classList.add('rr-image-layer-face', 'rr-dark-surface');
            face.style.backgroundImage = '';
            this._showPicture(face, record.name);
            if (record.name) tile.querySelector('.rr-material-tile-name').classList.add('rr-image-layer-file');
            tile.setAttribute('aria-label', tt('Picture'));
            tile.title = record.name;
            tile.addEventListener('click', () => this._choosePicture(tile, record.name, record.fit === 'map', (name) => this._after('picture', () => this.commit({ name }))));
            body.append(this._row(tt('Picture'), holder));
            const size = this._sizeRow(layer, map);
            if (size) body.append(size);

            body.append(this._listRow(tt('Depth'), 'depth', R.POSITIONS.map(position => [position, M.depthLabel(position)]), record.layer, (value) => this.commit({ layer: value })));
            const ownDepth = M.depthNote(layer);
            if (ownDepth) body.append(this._hint(ownDepth));

            // Each placement says in a few words what it is for; one that this depth cannot take is disabled and says why.
            const placements = R.FITS.map(fit => { const allowed = M.fitAllowed(record.layer, fit); return [fit, M.fitLabel(fit), !allowed, allowed ? M.fitWords(fit) : M.fitBlocked()]; });
            body.append(this._listRow(tt('Placement'), 'placement', placements, record.fit, (value) => this.commit({ fit: value })));
            body.append(this._hint(M.fitHint(record.fit)));
            if (has('position')) {
                const axisBox = (symbol, input) => {
                    const box = this._el('div', 'rr-image-layer-axis');
                    box.append(this._unit(symbol), input);
                    return box;
                };
                const posAxis = (axis, word, focus) => this._number(record.at[axis], { min: -9999, max: 9999, step: 1, label: `${tt('Position')}: ${word}`, width: 92, focus }, (n) => {
                    const at = R.normalize(this.session.layer(this.selectedId)).at.slice();
                    at[axis] = Math.round(n);
                    return { at };
                });
                body.append(this._row(tt('Position'), axisBox('X', posAxis(0, 'X', 'at-x')), axisBox('Y', posAxis(1, 'Y', 'at-y')), this._unit(tt('tiles'))));
                body.lastChild.classList.add('rr-image-layer-scroll');
            }
            if (has('solid')) {
                const solidBlock = this._el('div', 'rr-image-layer-cond-block');
                const markToggle = this._el('label', 'rr-image-layer-toggle');
                const markBox = this._el('input', '');
                markBox.type = 'checkbox';
                markBox.checked = !!this._showBlockedMarks;
                markBox.setAttribute('data-focus', 'show-blocked');
                markBox.addEventListener('change', () => { this._showBlockedMarks = markBox.checked; this._drawMarks(); });
                markToggle.append(markBox, this._el('span', '', tt('Show blocked tiles (editor only)')));
                solidBlock.append(this._conditionRow(false, markToggle));
                solidBlock.append(this._el('div', 'lit-note rr-image-layer-hint', M.fill(tt('{depth} needs a picture locked to the map. Its solid parts stop movement, and the tiles it blocks are marked on the map.'), { depth: M.depthLabel('same') })));
                solidBlock.append(this._el('div', 'lit-note rr-image-layer-hint', tt('Draw what should block at least 3 pixels thick. A thinner line blocks in some places and not in others.')));
                body.append(solidBlock);
            }

            if (has('repeats')) {
                body.append(this._listRow(M.repeatsLabel(), 'repeats', R.REPEATS.map(repeat => [repeat, M.repeatLabel(repeat), false, M.repeatHint(repeat)]), record.repeat,
                    (value) => this.commit({ repeat: value })));
                body.append(this._hint(M.repeatHint(record.repeat)));
            }
            if (has('drift')) {
                // A layer scrolls only in a direction it repeats in: the other number has no field.
                const axisBox = (symbol, input) => {
                    const box = this._el('div', 'rr-image-layer-axis');
                    box.append(this._unit(symbol), input);
                    return box;
                };
                const speed = (axis, word, focus) => this._number(record.drift[axis], { min: -99999, max: 99999, label: `${tt('Scroll Speed')}: ${word}`, width: 92, focus }, (n) => {
                    const drift = R.normalize(this.session.layer(this.selectedId)).drift.slice();
                    drift[axis] = n;
                    return { drift };
                });
                const across = record.repeat !== 'y' ? [axisBox('→', speed(0, tt('Right'), 'drift-x'))] : [];
                const down = record.repeat !== 'x' ? [axisBox('↓', speed(1, tt('Down'), 'drift-y'))] : [];
                body.append(this._row(tt('Scroll Speed'), ...across, ...down, this._unit('px/s')));
                body.lastChild.classList.add('rr-image-layer-scroll');
                body.append(this._hint(M.scrollHint(record.repeat)));
                body.lastChild.classList.add('rr-image-layer-hint-wide');
            }
            if (has('follow')) {
                body.append(this._row(tt('Moves with the map'),
                    this._number(Math.round(record.follow * 100), { min: 0, max: 400, step: 5, label: tt('Moves with the map'), width: 78, focus: 'follow' }, (n) => ({ follow: n / 100 })), this._unit('%')));
                body.append(this._hint(tt('100 lies on the map, 0 stays on the screen, 50 looks far away.')));
            }

            // Opacity: a slider with its percent, one undo step for the whole drag.
            const percent = Math.round(record.opacity / 255 * 100);
            const slider = this._el('div', 'lit-ambient-slider');
            const range = this._el('input', '');
            range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1'; range.value = String(percent);
            range.setAttribute('aria-label', tt('Opacity'));
            range.setAttribute('data-focus', 'opacity');
            const paint = () => range.style.setProperty('--rr-fill', range.value + '%');
            paint();
            const readout = this._unit(percent + '%');
            range.addEventListener('input', () => { paint(); readout.textContent = range.value + '%'; this.edit({ opacity: Math.round(Number(range.value) * 2.55) }, 'opacity'); });
            range.addEventListener('change', () => this.session.endGesture());
            slider.append(range, readout);
            body.append(this._row(tt('Opacity'), slider));

            body.append(this._listRow(tt('Blend Mode'), 'blend', R.BLENDS.map((name, index) => [index, M.blendLabel(name)]), record.blendMode, (value) => this.commit({ blendMode: Number(value) })));

            body.append(this._shownGroup(layer, record, names, has('fade')));
            body.append(this._versionsGroup(layer, record, names, files));
            return card.section;
        }

        /** Settings card for a stackable Screen Filter layer in the Layers list. */
        _filterSettingsCard(layer) {
            const M = RRMapImageLayers, names = this.names();
            const r = M.normalizeFilterLayer(layer);
            const activeType = M.isKnownScreenFilter(r.filter) ? r.filter : 'crt';
            const activeStrength = Math.max(5, Math.min(100, Number(r.strength ?? 100)));
            const activeCamera = r.camera === true;
            const activeSwitch = r.switch > 0 ? r.switch : 0;
            const activeWhen = r.when || null;
            const meta = M.screenFilterLabel(activeType) || activeType;
            const card = this._section(tt('Screen Filter'), meta);
            card.section.classList.add('rr-image-layer-filter-card');
            const body = card.body;
            body.classList.add('rr-image-layer-settings');

            const options = M.screenFilterChoices().map(c => [c.value, c.label]);
            const select = this._select(options, activeType, tt('Screen Filter'), (value) => {
                const patch = { filter: value };
                if (value === 'cctv') patch.camera = true;
                this.commit(patch);
            });
            select.id = 'screen-layers-filter-select';
            select.setAttribute('data-focus', 'filter-type');
            const filterRow = this._row(tt('Filter'), select);
            filterRow.classList.add('is-list');
            body.append(filterRow);

            const slider = this._el('div', 'lit-ambient-slider');
            const range = this._el('input', '');
            range.type = 'range';
            range.id = 'screen-layers-filter-strength';
            range.min = '5'; range.max = '100'; range.step = '5'; range.value = String(activeStrength);
            range.setAttribute('aria-label', tt('Strength'));
            range.setAttribute('data-focus', 'filter-strength');
            const paint = () => range.style.setProperty('--rr-fill', ((Number(range.value) - 5) / 95 * 100) + '%');
            paint();
            const readout = this._unit(activeStrength + '%');
            readout.id = 'screen-layers-filter-strength-value';
            range.addEventListener('input', () => {
                paint();
                readout.textContent = range.value + '%';
                this.edit({ strength: Number(range.value) }, 'filter-strength');
            });
            range.addEventListener('change', () => { this.session.endGesture('filter-strength'); this._redrawSoon('words'); });
            slider.append(range, readout);
            body.append(this._row(tt('Strength'), slider));

            const camBlock = this._el('div', 'rr-image-layer-cond-block' + (activeCamera ? ' is-active' : ''));
            const camLabel = this._el('label', 'rr-image-layer-toggle');
            const camBox = this._el('input', '');
            camBox.type = 'checkbox';
            camBox.id = 'screen-layers-filter-camera';
            camBox.checked = activeCamera;
            camBox.setAttribute('data-focus', 'filter-camera');
            camBox.addEventListener('change', () => this.commit({ camera: camBox.checked }));
            camLabel.append(camBox, this._el('span', '', tt('Show REC, camera number and clock')));
            camBlock.append(this._conditionRow(false, camLabel));
            body.append(camBlock);

            const words = M.conditionWords(layer, names);
            const open = this._open.shown !== false;
            const { group, body: condBody } = this._group(tt('Shown'), words.length ? words.join(' · ') : tt('Always'), 'shown', open, words.length > 0);
            this._appendConditionBlocks(condBody, {
                switchId: activeSwitch,
                when: activeWhen,
                prefix: '',
                onSwitch: (id) => this.commit({ switch: id || 0 }),
                onWhen: (nextWhen) => this.commit({ when: nextWhen || null }),
                onWhenValue: (n, gesture) => {
                    const cur = M.normalizeFilterLayer(this.session.layer(this.selectedId)).when;
                    if (!cur) return;
                    this.edit({ when: Object.assign({}, cur, { value: Math.round(n) }) }, gesture);
                }
            });
            body.append(group);
            body.append(this._el('div', 'lit-note', tt('Covers the map and layers below it (2D or 3D). Move image, video, or UI layers above this filter to keep them unfiltered; windows always stay clear.')));
            return card.section;
        }

        /** Settings card for a selected Video Screen Overlay layer (`kind: 'video'`). */
        _videoSettingsCard(layer) {
            const R = root.ReactorImageLayers, M = RRMapImageLayers, names = this.names();
            const r = M.normalizeVideoLayer(layer);
            const card = this._section(tt('Video Overlay'), r.movie || tt('(No video)'));
            card.section.querySelector('.lit-section-meta').classList.add('rr-image-layer-file');
            const body = card.body;
            body.classList.add('rr-image-layer-settings');

            const pickBtn = this._el('button', 'rr-image-layer-reference' + (r.movie ? '' : ' is-empty'));
            pickBtn.type = 'button';
            pickBtn.setAttribute('data-focus', 'video-file');
            pickBtn.setAttribute('data-rr-i18n-skip', '');
            pickBtn.setAttribute('aria-haspopup', 'dialog');
            pickBtn.title = r.movie || tt('Choose a video');
            const caret = this._el('span', 'rr-image-layer-reference-caret', '▼');
            caret.setAttribute('aria-hidden', 'true');
            pickBtn.append(this._el('span', 'rr-image-layer-reference-label' + (r.movie ? ' rr-image-layer-file' : ''), r.movie || tt('Choose a video…')), caret);
            pickBtn.addEventListener('click', () => this._chooseMovie(pickBtn, r.movie, (movie) => this._after('video-file', () => this.commit({ movie }))));
            body.append(this._row(tt('Video'), pickBtn));

            body.append(this._listRow(tt('Fit'), 'video-fit', M.VIDEO_FITS.map(f => [f, M.videoFitLabel(f)]), r.fit, (fit) => this.commit({ fit })));

            const opSlider = this._el('div', 'rr-image-layer-slider');
            const opRange = this._el('input', 'lit-range');
            opRange.type = 'range'; opRange.min = '0'; opRange.max = '255'; opRange.step = '1'; opRange.value = String(r.opacity);
            opRange.setAttribute('aria-label', tt('Opacity'));
            opRange.setAttribute('data-focus', 'video-opacity');
            const paintOp = () => opRange.style.setProperty('--val', `${Math.round((Number(opRange.value) / 255) * 100)}%`);
            paintOp();
            const opReadout = this._unit(`${Math.round((r.opacity / 255) * 100)}%`);
            opRange.addEventListener('input', () => {
                paintOp();
                const v = Number(opRange.value);
                opReadout.textContent = `${Math.round((v / 255) * 100)}%`;
                this.edit({ opacity: v }, 'video-opacity');
            });
            opRange.addEventListener('change', () => this.session.endGesture('video-opacity'));
            opSlider.append(opRange, opReadout);
            body.append(this._row(tt('Opacity'), opSlider));

            body.append(this._listRow(tt('Blend Mode'), 'video-blend', R.BLENDS.map((name, i) => [i, M.blendLabel(name)]), r.blendMode, (v) => this.commit({ blendMode: Number(v) })));
            body.append(this._row(tt('Speed'), this._number(r.playbackRate, { min: 0.05, max: 16, step: 0.05, label: tt('Speed'), width: 78, focus: 'video-rate' }, (n) => ({ playbackRate: Math.round(n * 100) / 100 })), this._unit('×')));

            const loopBlock = this._el('div', 'rr-image-layer-cond-block' + (r.loop ? ' is-active' : ''));
            const loopLabel = this._el('label', 'rr-image-layer-toggle');
            const loopBox = this._el('input', '');
            loopBox.type = 'checkbox'; loopBox.checked = r.loop; loopBox.setAttribute('data-focus', 'video-loop');
            loopBox.addEventListener('change', () => this.commit({ loop: loopBox.checked }));
            loopLabel.append(loopBox, this._el('span', '', tt('Loop playback')));
            loopBlock.append(this._conditionRow(false, loopLabel));
            body.append(loopBlock);

            const muteBlock = this._el('div', 'rr-image-layer-cond-block' + (!r.muted ? ' is-active' : ''));
            const muteLabel = this._el('label', 'rr-image-layer-toggle');
            const muteBox = this._el('input', '');
            muteBox.type = 'checkbox'; muteBox.checked = r.muted; muteBox.setAttribute('data-focus', 'video-muted');
            muteBox.addEventListener('change', () => this.commit({ muted: muteBox.checked }));
            muteLabel.append(muteBox, this._el('span', '', tt('Mute audio')));
            muteBlock.append(this._conditionRow(false, muteLabel));
            if (!r.muted) {
                const volSlider = this._el('div', 'rr-image-layer-slider');
                const volRange = this._el('input', 'lit-range');
                volRange.type = 'range'; volRange.min = '0'; volRange.max = '100'; volRange.step = '1'; volRange.value = String(r.volume);
                volRange.setAttribute('aria-label', tt('Volume')); volRange.setAttribute('data-focus', 'video-volume');
                const paintVol = () => volRange.style.setProperty('--val', volRange.value + '%');
                paintVol();
                const volReadout = this._unit(r.volume + '%');
                volRange.addEventListener('input', () => {
                    paintVol();
                    volReadout.textContent = volRange.value + '%';
                    this.edit({ volume: Number(volRange.value) }, 'video-volume');
                });
                volRange.addEventListener('change', () => this.session.endGesture('video-volume'));
                volSlider.append(volRange, volReadout);
                muteBlock.append(this._conditionRow(true, volSlider));
            }
            body.append(muteBlock);

            const words = M.conditionWords(layer, names);
            const { group, body: condBody } = this._group(tt('Shown'), words.length ? words.join(' · ') : tt('Always'), 'shown', this._open.shown !== false, words.length > 0);
            this._appendConditionBlocks(condBody, {
                switchId: r.switch,
                when: r.when,
                prefix: '',
                onSwitch: (id) => this.commit({ switch: id || 0 }),
                onWhen: (nextWhen) => this.commit({ when: nextWhen || null }),
                onWhenValue: (n, gesture) => {
                    const cur = M.normalizeVideoLayer(this.session.layer(this.selectedId)).when;
                    if (!cur) return;
                    this.edit({ when: Object.assign({}, cur, { value: Math.round(n) }) }, gesture);
                }
            });
            if (r.switch || r.when) {
                const fadeBox = this._el('div', 'rr-image-layer-fade-block');
                fadeBox.append(this._row(tt('Fade'), this._number(r.fade, { min: 0, max: 60, step: 0.1, label: tt('Fade'), width: 78, focus: 'fade' }, (n) => ({ fade: Math.round(n * 100) / 100 })), this._unit(tt('seconds'))));
                fadeBox.append(this._el('div', 'lit-note rr-image-layer-fade-note', tt('How long the layer takes to appear and to disappear.')));
                condBody.append(fadeBox);
            }
            body.append(group);
            body.append(this._el('div', 'lit-note', tt('Plays a video from movies/ across the screen (2D or 3D). Stack above or below Screen Filters and other layers.')));
            return card.section;
        }

        /** Settings card for a selected User Interface screen layer (`kind: 'ui'`). */
        _uiSettingsCard(layer) {
            const M = RRMapImageLayers, names = this.names();
            const r = M.normalizeUILayer(layer);
            const title = r.interfaceId > 0 ? names.uiName(r.interfaceId) : tt('(No interface)');
            const card = this._section(tt('User Interface'), title);
            const body = card.body;
            body.classList.add('rr-image-layer-settings');

            const allUis = this.userInterfaces().filter(Boolean);
            const uis = allUis.filter(u => (u.name && String(u.name).trim()) || (Array.isArray(u.nodes) && u.nodes.length > 0) || Number(u.id) === r.interfaceId);
            const options = [[0, tt('(None)')]].concat(uis.map(u => [Number(u.id), names.uiLabel(Number(u.id))]));
            if (r.interfaceId > 0 && !uis.some(u => Number(u.id) === r.interfaceId)) {
                options.push([r.interfaceId, `${names.uiLabel(r.interfaceId)} (${tt('Missing')})`]);
            }
            body.append(this._listRow(tt('Interface'), 'ui-interface', options, r.interfaceId, (v) => this.commit({ interfaceId: Number(v) || 0 })));

            const interBlock = this._el('div', 'rr-image-layer-cond-block' + (r.interactive ? ' is-active' : ''));
            const interLabel = this._el('label', 'rr-image-layer-toggle');
            const interBox = this._el('input', '');
            interBox.type = 'checkbox'; interBox.checked = r.interactive; interBox.setAttribute('data-focus', 'ui-interactive');
            interBox.addEventListener('change', () => this.commit({ interactive: interBox.checked }));
            interLabel.append(interBox, this._el('span', '', tt('Allow clicking buttons on the map')));
            interBlock.append(this._conditionRow(false, interLabel));
            body.append(interBlock);
            body.append(this._hint(tt('When on, clicking UI buttons runs their actions without moving the player. Clicks outside buttons pass through to the map.')));

            const opSlider = this._el('div', 'rr-image-layer-slider');
            const opRange = this._el('input', 'lit-range');
            opRange.type = 'range'; opRange.min = '0'; opRange.max = '255'; opRange.step = '1'; opRange.value = String(r.opacity);
            opRange.setAttribute('aria-label', tt('Opacity'));
            opRange.setAttribute('data-focus', 'ui-opacity');
            const paintOp = () => opRange.style.setProperty('--val', `${Math.round((Number(opRange.value) / 255) * 100)}%`);
            paintOp();
            const opReadout = this._unit(`${Math.round((r.opacity / 255) * 100)}%`);
            opRange.addEventListener('input', () => {
                paintOp();
                const v = Number(opRange.value);
                opReadout.textContent = `${Math.round((v / 255) * 100)}%`;
                this.edit({ opacity: v }, 'ui-opacity');
            });
            opRange.addEventListener('change', () => this.session.endGesture('ui-opacity'));
            opSlider.append(opRange, opReadout);
            body.append(this._row(tt('Opacity'), opSlider));

            const words = M.conditionWords(layer, names);
            const { group, body: condBody } = this._group(tt('Shown'), words.length ? words.join(' · ') : tt('Always'), 'shown', this._open.shown !== false, words.length > 0);
            this._appendConditionBlocks(condBody, {
                switchId: r.switch,
                when: r.when,
                prefix: '',
                onSwitch: (id) => this.commit({ switch: id || 0 }),
                onWhen: (nextWhen) => this.commit({ when: nextWhen || null }),
                onWhenValue: (n, gesture) => {
                    const cur = M.normalizeUILayer(this.session.layer(this.selectedId)).when;
                    if (!cur) return;
                    this.edit({ when: Object.assign({}, cur, { value: Math.round(n) }) }, gesture);
                }
            });
            if (r.switch || r.when) {
                const fadeBox = this._el('div', 'rr-image-layer-fade-block');
                fadeBox.append(this._row(tt('Fade'), this._number(r.fade, { min: 0, max: 60, step: 0.1, label: tt('Fade'), width: 78, focus: 'fade' }, (n) => ({ fade: Math.round(n * 100) / 100 })), this._unit(tt('seconds'))));
                fadeBox.append(this._el('div', 'lit-note rr-image-layer-fade-note', tt('How long the layer takes to appear and to disappear.')));
                condBody.append(fadeBox);
            }
            body.append(group);
            body.append(this._el('div', 'lit-note', tt('Shows this Database User Interface only on this map. Place below a Screen Filter to filter the HUD, or above to keep it crisp.')));
            return card.section;
        }

        /** The line under the picture of a layer locked to the map: the map's size, or both sizes when the picture's differs. */
        _sizeRow(layer, map) {
            const name = root.ReactorImageLayers.normalize(layer).name;
            const size = RRMapImageLayers.sizeNote(layer, this._sizeOf(name), this.mapSize(map));
            if (!size) return null;
            const row = this._hint(size.text, size.warning ? 'rr-image-layer-warning' : '');
            row.classList.add('rr-image-layer-size');
            return row;
        }

        /** A picture's size has just been read: only the line that quotes it is drawn again, so an open menu or grid stays open. */
        _refreshSize() {
            const layer = this.session.layer(this.selectedId), map = this.map();
            const old = this.panel ? this.panel.querySelector('.rr-image-layer-size') : null;
            const next = old && layer && map ? this._sizeRow(layer, map) : null;
            if (next) old.replaceWith(next);
        }

        /** One line of a condition: its tick box with its words, or (`under`) the fields that belong to it, set in under the words. */
        _conditionRow(under, ...controls) {
            const row = this._row('', ...controls);
            row.classList.add('rr-image-layer-condition');
            if (under) row.classList.add('is-under');
            return row;
        }

        /**
         * Symmetrical Switch + Variable condition cards shared by Image Layers > Shown and Screen Filter > Shown.
         */
        _appendConditionBlocks(body, { switchId, when, prefix = '', onSwitch, onWhen, onWhenValue }) {
            const M = RRMapImageLayers, ops = (root.ReactorImageLayers && root.ReactorImageLayers.OPS) || M.SCREEN_FILTER_OPS;
            const swOn = switchId > 0;
            const swBlock = this._el('div', 'rr-image-layer-cond-block' + (swOn ? ' is-active' : ''));
            swBlock.append(this._conditionRow(false, this._toggle(tt('While this switch is ON'), swOn, `${prefix}switch-on`,
                () => this._pick('switch', switchId, onSwitch, `${prefix}switch`), () => onSwitch(0))));
            swBlock.append(this._conditionRow(true, this._reference('switch', switchId, onSwitch, `${prefix}switch`)));
            body.append(swBlock);

            const vOn = !!when;
            const vBlock = this._el('div', 'rr-image-layer-cond-block' + (vOn ? ' is-active' : ''));
            const setVariable = (id) => onWhen(Object.assign({ variable: 1, op: '>=', value: 1 }, when || {}, { variable: id }));
            vBlock.append(this._conditionRow(false, this._toggle(tt('While this variable'), vOn, `${prefix}when-on`,
                () => this._pick('variable', when ? when.variable : 0, setVariable, `${prefix}when`), () => onWhen(null))));
            vBlock.append(this._conditionRow(true, this._reference('variable', when ? when.variable : 0, setVariable, `${prefix}when`)));
            if (when) {
                const op = this._select(ops.map(value => [value, M.opLabel(value)]), when.op, tt('While this variable'),
                    (value) => onWhen(Object.assign({}, when, { op: value })));
                op.setAttribute('data-focus', `${prefix}when-op`);
                let valueEl;
                if (onWhenValue) {
                    valueEl = this._el('input', 'lit-input');
                    valueEl.type = 'number'; valueEl.min = '-99999999'; valueEl.max = '99999999'; valueEl.step = '1';
                    valueEl.value = String(when.value);
                    valueEl.setAttribute('aria-label', tt('Value'));
                    valueEl.setAttribute('data-focus', `${prefix}when-value`);
                    const gesture = `${prefix}when-value`;
                    let kept = Number(when.value) || 0;
                    const apply = () => {
                        const text = String(valueEl.value).trim();
                        const n = text === '' || text === '-' ? NaN : Number(text);
                        if (!Number.isFinite(n)) return;
                        kept = Math.max(-99999999, Math.min(99999999, n));
                        onWhenValue(kept, gesture);
                    };
                    valueEl.addEventListener('input', apply);
                    valueEl.addEventListener('change', () => { apply(); valueEl.value = String(kept); this._redrawSoon('words'); });
                    const done = () => this.session.endGesture(gesture);
                    valueEl.addEventListener('blur', done);
                    valueEl.addEventListener('keyup', (event) => { if (event.key === 'Enter' || event.key === 'ArrowUp' || event.key === 'ArrowDown') done(); });
                } else {
                    valueEl = this._number(when.value, { min: -99999999, max: 99999999, label: tt('Value'), width: 72, focus: `${prefix}when-value` },
                        (n) => ({ when: Object.assign({}, root.ReactorImageLayers.normalize(this.session.layer(this.selectedId)).when, { value: Math.round(n) }) }));
                }
                const cmpRow = this._conditionRow(true, op, valueEl);
                cmpRow.classList.add('rr-image-layer-cond-compare');
                vBlock.append(cmpRow);
            }
            body.append(vBlock);
        }

        /**
         * Shown: always, or while a switch is ON and a variable passes a test, as an event page's conditions
         * read. Each condition stands in its own symmetrical card so controls line up cleanly.
         */
        _shownGroup(layer, record, names, fade) {
            const R = root.ReactorImageLayers, M = RRMapImageLayers;
            const words = M.conditionWords(layer, names);
            const { group, body } = this._group(tt('Shown'), words.length ? words.join(' · ') : tt('Always'), 'shown', this._open.shown !== false, words.length > 0);
            this._appendConditionBlocks(body, {
                switchId: record.switch,
                when: record.when,
                prefix: '',
                onSwitch: (id) => this.commit({ switch: id }),
                onWhen: (nextWhen) => {
                    if (!nextWhen) { this.commit({ when: null }); return; }
                    const cur = R.normalize(this.session.layer(this.selectedId)).when;
                    this.commit({ when: Object.assign({ variable: 1, op: '>=', value: 1 }, cur || {}, nextWhen) });
                }
            });
            if (fade) {
                const fadeBox = this._el('div', 'rr-image-layer-fade-block');
                fadeBox.append(this._row(tt('Fade'), this._number(record.fade, { min: 0, max: 60, step: 0.1, label: tt('Fade'), width: 78, focus: 'fade' }, (n) => ({ fade: Math.round(n * 100) / 100 })), this._unit(tt('seconds'))));
                fadeBox.append(this._el('div', 'lit-note rr-image-layer-fade-note', tt('How long the layer takes to appear and to disappear.')));
                body.append(fadeBox);
            }
            return group;
        }

        /**
         * Swap Picture by Variable: pick a variable, then map specific variable values to alternate pictures.
         * Every unlisted value keeps the layer's default picture; it never hides the layer.
         */
        _versionsGroup(layer, record, names, files) {
            const M = RRMapImageLayers, on = !!record.variable;
            const open = this._open.versions === null ? on : this._open.versions;
            const { group, body } = this._group(tt('Swap Picture by Variable'), on ? M.own(names.variableName(record.variable)) : tt('Off'), 'versions', open, on);
            body.append(this._el('div', 'lit-note', M.versionsIntro()));
            const setVariable = (id) => this.commit({ variable: id });
            const varBlock = this._el('div', 'rr-image-layer-cond-block' + (on ? ' is-active' : ''));
            varBlock.append(this._conditionRow(false, this._toggle(tt('Variable'), on, 'versions-on', () => this._pick('variable', record.variable, setVariable, 'versions'), () => this.commit({ variable: 0 }))));
            varBlock.append(this._conditionRow(true, this._reference('variable', record.variable, setVariable, 'versions')));
            body.append(varBlock);
            if (!on) return group;

            const rows = M.versionRows(layer), have = new Set(files), mapSized = record.fit === 'map';
            const list = this._el('div', 'rr-image-layer-version-list');
            list.setAttribute('data-rr-i18n-skip', '');
            for (const row of rows) list.append(this._versionRow(layer, row, have, mapSized));
            if (rows.length) body.append(list);

            const add = this._el('button', 'rr-btn-secondary rr-image-layer-version-add', tt('+ Add a picture'));
            add.type = 'button';
            add.setAttribute('data-focus', 'version-add');
            add.setAttribute('aria-haspopup', 'listbox');
            // The picture is chosen first; the row then has the next free number, which the author can change.
            add.addEventListener('click', () => this._choosePicture(add, '', mapSized,
                (name) => this._after('version-add', () => { const now = this.session.layer(this.selectedId); this.commit(M.setVersion(now, M.nextValue(now), name)); })));
            body.append(add);
            const rest = this._say(this._el('div', 'lit-note rr-image-layer-version-rest'), M.versionsRest(layer));
            rest.setAttribute('data-rr-i18n-skip', '');
            body.append(rest);

            // Numbered pictures that are not rows: an import's name pattern says them, and one button lists them.
            const found = M.found(layer, files), imported = M.importWords(layer);
            if (imported || (found && found.files.length)) {
                const box = this._el('div', 'rr-image-layer-versions');
                box.setAttribute('data-rr-i18n-skip', '');
                if (imported) box.append(this._say(this._el('div', ''), imported));
                if (found.words) box.append(this._say(this._el('div', found.files.length ? '' : 'rr-image-layer-warning'), found.words));
                if (found.files.length) {
                    const all = this._el('button', 'rr-btn-secondary rr-image-layer-version-listall', tt('List the pictures'));
                    all.type = 'button';
                    all.setAttribute('data-focus', 'version-listall');
                    all.title = tt('Makes a row for each of these pictures. After that the rows are all this layer shows.');
                    all.addEventListener('click', () => this._after('version-add', () => this.commit(M.listed(this.session.layer(this.selectedId), this.files()))));
                    box.append(all);
                }
                body.append(box);
            }

            // What the map shows while the tool is open: the layer's own picture, or the picture of a value.
            const choices = M.lookChoices(layer, files);
            if (!choices.some(choice => choice.value === this.session.lookAt(layer))) this.session.setLookAt(this.selectedId, 0);
            if (choices.length > 1 && root.ReactorImageLayers.drawn(record, this.is3DView())) {
                const previewBox = this._el('div', 'rr-image-layer-fade-block');
                // The layer's own picture is the entry "own" where value 0 has a row of its own.
                const entry = (value) => (value === null ? 'own' : String(value));
                const look = this._select(choices.map(choice => [entry(choice.value), choice.label]), entry(this.session.lookAt(layer)), tt('Preview variable value'),
                    (value) => { this.session.setLookAt(this.selectedId, value === 'own' ? null : Number(value)); this.refreshMap(); });
                look.setAttribute('data-focus', 'look');
                look.setAttribute('data-rr-i18n-skip', '');
                // The list names pictures whole, so it has the card's width: its label stands over it.
                const row = this._row(tt('Preview variable value'), look);
                row.classList.add('rr-image-layer-look');
                previewBox.append(row);
                previewBox.append(this._el('div', 'lit-note rr-image-layer-look-note', tt('Shows that picture on the map while this tool is open. It is not saved.')));
                body.append(previewBox);
            }
            return group;
        }

        /**
         * One row of the pictures a variable chooses: "When it is [number] show", a button that takes the row
         * away, and under them the picture, as wide as the row. The words stand in the order the language has
         * them. A number is taken when the field is left or Enter is pressed, never while it is being typed: a
         * half-typed number must not land on another row's. An arrow of the field steps past the numbers
         * other rows have; a number typed onto another row's is refused, and the row says so.
         *
         * A number taken renumbers the row where it stands (`wear`): the field is left by the press or key
         * that goes to another control, and that control must still be there when the click arrives. The
         * rows' order and what else quotes the number are drawn when the press or key is over (_redrawSoon).
         */
        _versionRow(layer, row, have, mapSized) {
            const M = RRMapImageLayers;
            // The number the row is for now: everything the row does reads it here, so a renumbered row acts for its new number.
            let value = row.value;
            const item = this._el('div', 'rr-image-layer-version');
            const words = this._el('div', 'rr-image-layer-version-words');

            const number = this._el('input', 'lit-input rr-image-layer-version-value');
            number.type = 'number'; number.min = '-99999999'; number.max = '99999999'; number.step = '1';
            number.setAttribute('aria-label', tt('Value'));
            // As wide as its digits need (three at least) beside its arrows; the themed stepper around the field carries the width.
            const fit = () => {
                const box = number.parentNode && number.parentNode.classList.contains('rr-number-stepper') ? number.parentNode : number;
                box.style.width = `${34 + 7 * Math.max(3, String(number.value).trim().length)}px`;
            };

            const picture = this._el('button', 'rr-image-layer-version-picture');
            picture.type = 'button';
            picture.setAttribute('aria-haspopup', 'listbox');
            picture.setAttribute('aria-label', `${tt('Picture')}: ${row.name}`);
            const thumb = this._el('span', 'rr-image-layer-thumb rr-dark-surface');
            this._showPicture(thumb, row.name);
            const caret = this._el('span', 'rr-image-layer-reference-caret', '▼');
            caret.setAttribute('aria-hidden', 'true');
            picture.append(thumb, this._el('span', 'rr-image-layer-version-name rr-image-layer-file', row.name), caret);
            picture.addEventListener('click', () => this._choosePicture(picture, row.name, mapSized,
                (name) => this._after(`version-picture-${value}`, () => this.commit(M.setVersion(this.session.layer(this.selectedId), value, name)))));

            const remove = this._iconButton('rr-image-layer-version-remove', 'remove', tt('Remove this picture'),
                () => this._after('version-add', () => this.commit(M.removeVersion(this.session.layer(this.selectedId), value))));

            /** The row is for `next`: its number, its sentence, and the names the keyboard finds its controls by. */
            const wear = (next) => {
                value = next;
                item.dataset.value = String(value);
                item.title = M.plain(M.versionWords(value, row.name));
                number.value = String(value);
                number.setAttribute('data-focus', `version-${value}`);
                picture.setAttribute('data-focus', `version-picture-${value}`);
                remove.setAttribute('data-focus', `version-remove-${value}`);
                fit();
            };
            wear(value);

            // Typing and deleting say what they are; the field's arrows and the arrow keys change the number without either.
            let stepped = false;
            number.addEventListener('input', (event) => { stepped = !/^(insert|delete)/.test(event.inputType || ''); fit(); });
            // One visit to the field, or one held arrow, is one undo step, as for the panel's other number fields.
            const visit = Symbol('row number');
            const done = () => this.session.endGesture(visit);
            number.addEventListener('blur', done);
            number.addEventListener('keyup', (event) => { if (event.key === 'Enter' || event.key === 'ArrowUp' || event.key === 'ArrowDown') done(); });
            number.addEventListener('change', () => {
                const now = this.session.layer(this.selectedId), typed = M.versionValue(number.value);
                const moved = Number.isFinite(typed) ? M.moveVersion(now, value, typed, stepped) : null;
                stepped = false;
                let refused = item.querySelector('.rr-image-layer-version-refused');
                if (!moved) {
                    // Refused: the field takes its own number back, and the row says why, where the author is looking.
                    wear(value);
                    if (Number.isFinite(typed) && typed !== value) {
                        if (!refused) {
                            refused = this._el('div', 'rr-image-layer-version-problem rr-image-layer-version-refused rr-image-layer-warning');
                            refused.setAttribute('role', 'status');
                            item.append(refused);
                        }
                        refused.textContent = M.fill(tt('Another row already shows a picture for {value}.'), { value: typed });
                    }
                    return;
                }
                // The look follows the row it was on.
                if (this.session.lookAt(now) === value) this.session.setLookAt(this.selectedId, moved.value);
                if (!this.edit(moved.patch, visit)) return;
                if (refused) refused.remove();
                wear(moved.value);
                this._redrawSoon('panel');
            });

            for (const part of M.versionParts()) {
                if (part.slot === 'value') words.append(number);
                else if (part.text) words.append(this._el('span', 'rr-image-layer-version-word' + (part.mark ? ' is-mark' : ''), part.text));
            }
            // The picture comes after the words for the keyboard as for the eye; the stylesheet stands Remove at the end of the words' line.
            item.append(words, picture, remove);
            if (!have.has(row.name)) item.append(this._el('div', 'rr-image-layer-version-problem rr-image-layer-warning', tt('This picture is not in img/parallaxes.')));
            return item;
        }

        //---------------------------------------------------------------------
        // Add menu and picture popup

        _closeMenu() {
            const menu = this._menu;
            if (!menu) return;
            this._menu = null;
            document.removeEventListener('pointerdown', menu.away, true);
            document.removeEventListener('keydown', menu.key, true);
            menu.keys?.dispose?.();
            menu.element.remove();
            menu.anchor.setAttribute('aria-expanded', 'false');
        }

        /** The things Add makes; on a 3D map only those a 3D map draws. */
        _openMenu(anchor) {
            if (this._menu) { this._closeMenu(); return; }
            const map = this.map(), is3D = this.is3DView(map), size = this.mapSize(map);
            const element = this._el('div', 'rr-image-layer-menu');
            element.setAttribute('role', 'menu');
            element.setAttribute('data-rr-i18n-skip', '');
            for (const choice of RRMapImageLayers.choices(is3D)) {
                const row = this._el('button', 'rr-image-layer-menu-row');
                row.type = 'button';
                row.setAttribute('role', 'menuitem');
                row.dataset.choice = choice.key;
                row.append(this._el('span', 'rr-image-layer-menu-label', choice.label), this._el('span', 'rr-image-layer-menu-hint', choice.hint));
                row.addEventListener('click', () => { this._closeMenu(); this._chooseForAdd(anchor, choice.key); });
                element.append(row);
            }
            const foot = is3D ? tt('A 3D map shows layers placed on the screen, above characters.')
                : RRMapImageLayers.fill(tt('A picture locked to the map must be as large as the map: {mw} × {mh} pixels.'), { mw: size.width, mh: size.height });
            element.append(this._el('div', 'rr-image-layer-menu-note', foot));
            document.body.appendChild(element);
            const rect = anchor.getBoundingClientRect(), box = element.getBoundingClientRect();
            element.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - box.width - 8, rect.left))) + 'px';
            element.style.top = Math.round(Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)) + 'px';
            anchor.setAttribute('aria-expanded', 'true');
            const menu = { element, anchor, away: null, key: null, keys: null };
            menu.away = (event) => { if (!element.contains(event.target) && !anchor.contains(event.target)) this._closeMenu(); };
            menu.key = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this._closeMenu(); anchor.focus({ preventScroll: true }); } };
            this._menu = menu;
            menu.keys = root.RRKeyboardNavigation?.menu?.(element, { items: () => element.querySelectorAll('.rr-image-layer-menu-row'), close: () => this._closeMenu(), opener: anchor, activateFirst: true }) || null;
            setTimeout(() => { if (this._menu !== menu) return; document.addEventListener('pointerdown', menu.away, true); document.addEventListener('keydown', menu.key, true); }, 0);
        }

        /** Add: Screen Filter and UI add directly; Video picks a movie; image choices pick a picture first. */
        _chooseForAdd(anchor, key) {
            if (key === 'filter') { this.addFilterLayer('crt'); return; }
            if (key === 'video') {
                this._chooseMovie(anchor, '', (movie) => this.addVideoLayer(movie));
                return;
            }
            if (key === 'ui') {
                const allUis = this.userInterfaces().filter(Boolean);
                const nonEmpty = allUis.filter(u => (u.name && String(u.name).trim()) || (Array.isArray(u.nodes) && u.nodes.length > 0));
                const list = nonEmpty.length ? nonEmpty : allUis;
                if (!list.length) {
                    this._alert(tt('Create a User Interface in Database › User Interfaces first.'));
                    return;
                }
                this.addUILayer(Number(list[0].id) || 0);
                return;
            }
            const made = root.ReactorImageLayers.normalize(RRMapImageLayers.make(key, ''));
            this._choosePicture(anchor, '', made.fit === 'map', (name) => this.addLayer(key, name));
        }

        /** The pictures of img/parallaxes via the shared searchable list + preview picker (or MaterialPopup fallback in headless tests). */
        _choosePicture(anchor, current, mapSized, onPick) {
            const files = this.files();
            if (!files.length) {
                this._alert(tt('Put pictures into the img/parallaxes folder of the project first.'));
                return;
            }
            const size = this.mapSize();
            const note = mapSized ? RRMapImageLayers.fill(tt('A picture locked to the map must be as large as the map: {mw} × {mh} pixels.'), { mw: size.width, mh: size.height })
                : tt('Pictures are in the img/parallaxes folder of the project.');
            const picker = root.reactor?.databaseEditorUI;
            if (picker && typeof picker.showImagePicker === 'function') {
                picker.showImagePicker(
                    tt('Choose a picture'),
                    files,
                    (name) => { if (name) onPick(name); },
                    (name) => this.urlOf(name),
                    current || undefined,
                    { allowNone: false, selectButtonLabel: tt('Select This Image'), note }
                );
                return;
            }
            // Fallback when DatabaseEditorUI is unavailable (headless unit tests).
            const grid = RRMaterialPopup.open(anchor, {
                materials: files.map(name => ({ name, url: this.urlOf(name).replace(/'/g, '%27') })), current, blank: null, note,
                onPick: (name) => { if (name) onPick(name); }
            });
            if (grid) this._gridKeys(grid, anchor);
        }

        /** The videos of movies/ via the shared searchable list + live video preview picker. */
        _chooseMovie(anchor, current, onPick) {
            const files = this.movieFiles();
            if (!files.length) {
                this._alert(tt('Put video files (.webm or .mp4) into the movies folder of the project first.'));
                return;
            }
            const picker = root.reactor?.databaseEditorUI;
            if (picker && typeof picker.showImagePicker === 'function') {
                picker.showImagePicker(
                    tt('Choose a video'),
                    files,
                    (name) => { if (name) onPick(name); },
                    (name) => this.movieUrlOf(name),
                    current || undefined,
                    { allowNone: false, mediaType: 'video', selectButtonLabel: tt('Select This Video') }
                );
                return;
            }
            if (files[0]) onPick(files[0]);
        }

        /**
         * The grid was placed at the size it has for other tools; with this tool's wider tiles and whole names it
         * is larger. It is put again where such a grid goes: under the control it opened from, or over it when
         * there is more room there, never past the window. When it is taller than that room, its pictures
         * scroll inside it and the line under them stays in view.
         */
        _placeGrid(grid, anchor) {
            const rect = anchor.getBoundingClientRect(), pictures = grid.querySelector('.rr-material-options');
            let box = grid.getBoundingClientRect();
            const under = window.innerHeight - 8 - (rect.bottom + 4), over = rect.top - 4 - 8;
            const below = box.height <= under || under >= over, room = below ? under : over;
            if (box.height > room && pictures) {
                pictures.style.maxHeight = Math.max(96, Math.floor(pictures.getBoundingClientRect().height - (box.height - room))) + 'px';
                box = grid.getBoundingClientRect();
            }
            grid.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - box.width - 8, rect.left))) + 'px';
            grid.style.top = Math.round(below ? rect.bottom + 4 : Math.max(8, rect.top - 4 - box.height)) + 'px';
        }

        /**
         * The picture grid for this tool: wider tiles with whole names, so numbered pictures can be told apart,
         * and the keyboard. The picture in use (or the first) has the keys, the arrows walk the grid row by row,
         * Enter chooses, and Tab leaves the grid for the control it opened from, as it leaves a menu.
         */
        _gridKeys(grid, anchor) {
            grid.classList.add('rr-image-layer-grid');
            // Where the pictures scroll, they do so under the editor's own scrollbar, as the panel does.
            grid.querySelector('.rr-material-options')?.classList.add('rr-accent-scrollbar');
            this._placeGrid(grid, anchor);
            const options = () => Array.from(grid.querySelectorAll('.rr-material-option'));
            const first = options();
            if (!first.length) return;
            const start = first.find(option => option.getAttribute('aria-selected') === 'true') || first[0];
            for (const option of first) option.tabIndex = option === start ? 0 : -1;
            start.focus({ preventScroll: true });
            start.scrollIntoView?.({ block: 'nearest' });
            grid.addEventListener('keydown', (event) => {
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                if (event.key === 'Tab') {
                    RRMaterialPopup.close();
                    anchor.focus?.({ preventScroll: true });
                    return;
                }
                const all = options(), at = all.indexOf(document.activeElement);
                if (at < 0) return;
                // Pictures in a row: as many as stand beside the first one.
                let across = all.findIndex(option => option.offsetTop !== all[0].offsetTop);
                if (across < 1) across = all.length;
                const forward = typeof getComputedStyle === 'function' && getComputedStyle(grid).direction === 'rtl' ? -1 : 1;
                const to = { ArrowLeft: at - forward, ArrowRight: at + forward, ArrowUp: at - across, ArrowDown: at + across, Home: 0, End: all.length - 1 }[event.key];
                if (to === undefined) return;
                event.preventDefault();
                event.stopPropagation();
                if (to < 0 || to >= all.length || to === at) return;
                all[at].tabIndex = -1;
                all[to].tabIndex = 0;
                all[to].focus({ preventScroll: true });
                all[to].scrollIntoView?.({ block: 'nearest' });
            });
        }

        //---------------------------------------------------------------------
        // Pictures

        /** A small view of a picture: the stylesheet lays it over a checker, so see-through parts read as such. */
        _showPicture(element, name) {
            const url = this.urlOf(name);
            element.style.setProperty('--rr-image-layer-picture', url ? `url("${url.replace(/"/g, '%22')}")` : 'none');
        }

        /** A picture's size in pixels once it has been read; the line that quotes it is drawn again when it arrives. */
        _sizeOf(name) {
            const url = this.urlOf(name);
            if (!url || typeof Image === 'undefined') return null;
            if (this._sizes.has(url)) return this._sizes.get(url);
            this._sizes.set(url, null);
            const image = new Image();
            image.onload = () => {
                this._sizes.set(url, { width: image.naturalWidth, height: image.naturalHeight });
                this._refreshSize();
                if (this._screen.length) this._placeScreen();
            };
            image.src = url;
            return null;
        }

        async _texture(name) {
            const url = this.urlOf(name);
            if (!url) return null;
            try {
                const texture = await PIXI.Assets.load(url);
                if (texture?.source?.style && texture.source.style.scaleMode !== 'nearest') {
                    texture.source.style.scaleMode = 'nearest';
                    texture.source.style.update?.();
                }
                return texture || null;
            } catch (error) {
                return null;
            }
        }

        /** The picture a layer shows now: the version looked at when its file is there, else the base picture. */
        _shownName(layer, record, have) {
            const wanted = root.ReactorImageLayers.pictureName(record, this.session.lookAt(layer));
            return wanted !== record.name && have.has(wanted) ? wanted : record.name;
        }

        //---------------------------------------------------------------------
        // The map

        /** Another map is in the view: its own steps, eyes and selection. */
        _bind(map) {
            if (!this.session.bind(map)) return;
            this.selectedId = this._topId();
            this._screenFilterHidden = false;
            if (this.panel) this.render();
            this.syncScreenFilter();
        }

        /** Draw both views again from the map's data. */
        refreshMap() {
            this.syncScreen();
            this._syncClock();
            const tm = this.tilemap();
            if (tm) this.drawFlat(tm);
            this.syncScreenFilter();
        }

        /** The 3D view coming up or going away is the moment its overlay is laid or lifted. */
        _watchView() {
            const host = typeof document !== 'undefined' ? document.getElementById('canvas-container') : null;
            if (this._viewWatch || !host || typeof MutationObserver === 'undefined') return;
            const surface = (nodes) => { for (const node of nodes) if (node.id === 'map-3d-input') return true; return false; };
            this._viewWatch = new MutationObserver((records) => {
                if (records.some(record => surface(record.addedNodes) || surface(record.removedNodes))) {
                    this.syncScreen();
                    this.syncScreenFilter();
                    if (this.panel) this.render();
                    this._syncClock();
                }
            });
            this._viewWatch.observe(host, { childList: true });
        }

        _clearFlat() {
            for (const node of this._flat) {
                if (!node || node.destroyed) continue;
                node.onRender = null;
                if (node._rrVideoSource) {
                    const src = node._rrVideoSource;
                    try { src.autoUpdate = false; } catch (_) {}
                    try { src.resource = null; } catch (_) {}
                    try { src.destroy?.(); } catch (_) {}
                    node._rrVideoSource = null;
                }
                if (node._rrVideoEl) {
                    try { node._rrVideoEl.pause?.(); node._rrVideoEl.removeAttribute?.('src'); node._rrVideoEl.src = ''; node._rrVideoEl.load?.(); } catch (_) {}
                    node._rrVideoEl = null;
                }
                node.parent?.removeChild(node);
                if (node._rrUiCanvas) {
                    try { node.destroy({ texture: true, textureSource: true }); } catch (_) {}
                } else if (node._rrVideoTexture) {
                    try { node.destroy({ texture: false, textureSource: false }); } catch (_) {}
                    try { node._rrVideoTexture.destroy?.(false); } catch (_) {}
                } else {
                    node.destroy();
                }
            }
            this._flat = [];
            this._flatBuilt = null;
            if (this._postFilter2D) {
                if (this._postFilter2D.parent) this._postFilter2D.parent.removeChild(this._postFilter2D);
                try { this._postFilter2D.destroy({ children: false }); } catch (_) {}
                this._postFilter2D = null;
            }
        }

        _topActiveScreenFilterIndex() {
            let top = -1;
            for (const f of this._activeScreenFilters()) {
                if (f.strength > 0 && f.index > top) top = f.index;
            }
            return top;
        }

        _ensurePostFilter2D(tm) {
            const stage = tm?.app?.stage;
            if (!stage || typeof PIXI === 'undefined' || !PIXI.Container) return tm?.layers?.imageOver || null;
            if (!this._postFilter2D || this._postFilter2D.destroyed || this._postFilter2D.parent !== stage) {
                const host = new PIXI.Container();
                host.eventMode = 'none';
                stage.addChild(host);
                this._postFilter2D = host;
            }
            return this._postFilter2D;
        }

        /** Position a 2D PIXI UI or Video sprite cleanly over the editor viewport (inside tm.container or stage). */
        _placeViewportBox(tm, node, srcW, srcH, fitMode, inStage) {
            const screen = tm?.app?.renderer?.screen || tm?.app?.screen;
            if (!screen || !node || node.destroyed) return;
            const sw = Math.max(1, screen.width || 816), sh = Math.max(1, screen.height || 624);
            const cw = Math.max(1, srcW || sw), ch = Math.max(1, srcH || sh);
            let sx = 0, sy = 0, dw = sw, dh = sh;
            if (fitMode === 'contain' || fitMode === 'cover') {
                const sc = fitMode === 'cover' ? Math.max(sw / cw, sh / ch) : Math.min(sw / cw, sh / ch);
                dw = cw * sc; dh = ch * sc;
                sx = (sw - dw) / 2; sy = (sh - dh) / 2;
            }
            if (inStage) {
                node.position.set(sx, sy);
                node.width = Math.max(1, dw);
                node.height = Math.max(1, dh);
                return;
            }
            const c = tm.container;
            if (!c) return;
            const scale = c.scale?.x || 1;
            node.position.set((sx - c.x) / scale, (sy - c.y) / scale);
            node.width = Math.max(1, dw / scale);
            node.height = Math.max(1, dh / scale);
        }

        /** The container of the flat view a depth is drawn in: behind the map, over the lower tiles, with the characters, over everything. */
        _flatHost(tm, depth) {
            const DEPTH = root.ReactorImageLayers.DEPTH, layers = tm.layers;
            const host = depth < 0 ? layers.imageBack : depth < DEPTH.same ? layers.imageGround : depth < 4 ? layers.imageSame : layers.imageOver;
            return host || layers.imageOver;
        }

        /**
         * What the flat view shows of a map, bottom first: every layer the game draws on it and the eye does
         * not hide, with the picture/UI/video it shows now. The blocked tiles of a Same as Characters picture are asked for here.
         */
        _flatPlan(tm, map) {
            const R = root.ReactorImageLayers, is3D = this.is3DMap(map), have = this.have(), plan = [];
            const in2DView = !this.view3DSurface();
            const topFilter = in2DView ? this._topActiveScreenFilterIndex() : -1;
            const canPost = in2DView && topFilter >= 0 && !!tm?.app?.stage && !!tm?.container && typeof PIXI !== 'undefined' && !!PIXI.Container;
            (Array.isArray(map.rrImageLayers) ? map.rrImageLayers : []).forEach((layer, index) => {
                if (!layer || this.session.isHidden(layer) || RRMapImageLayers.isFilter(layer)) return;
                if (RRMapImageLayers.isUI(layer)) {
                    if (!in2DView) return;
                    const ur = RRMapImageLayers.normalizeUILayer(layer);
                    if (!(ur.interfaceId > 0)) return;
                    const depth = R.depth({ layer: 'over' }, index);
                    const post = canPost && index > topFilter;
                    plan.push({ kind: 'ui', record: ur, depth, index, post, name: `ui:${ur.interfaceId}`, host: post ? this._ensurePostFilter2D(tm) : tm.layers.imageOver, node: null });
                    return;
                }
                if (RRMapImageLayers.isVideo(layer)) {
                    if (!in2DView) return;
                    const vr = RRMapImageLayers.normalizeVideoLayer(layer);
                    const url = this.movieUrlOf(vr.movie);
                    if (!vr.movie || !url) return;
                    const depth = R.depth({ layer: 'over' }, index);
                    const post = canPost && index > topFilter;
                    plan.push({ kind: 'video', record: vr, depth, index, post, name: vr.movie, url, host: post ? this._ensurePostFilter2D(tm) : tm.layers.imageOver, node: null });
                    return;
                }
                if (!layer.name) return;
                const record = R.normalize(layer);
                if (record.layer === 'same' && !is3D) this._gridOf(record.name, tm);
                if (!R.drawn(record, is3D)) return;
                const depth = R.depth(record, index);
                const post = canPost && record.layer === 'over' && (record.fit === 'fill' || record.fit === 'repeat') && index > topFilter;
                plan.push({ kind: 'image', record, depth, index, post, name: this._shownName(layer, record, have), host: post ? this._ensurePostFilter2D(tm) : this._flatHost(tm, depth), node: null });
            });
            return plan.sort((a, b) => a.depth - b.depth);
        }

        /** What a slider or a number changes on a node that stands: how see-through it is, how it blends, and the record its place is worked out from. */
        _dress(node, record) {
            node.rrRecord = record;
            node.alpha = record.opacity / 255;
            if (record.kind === 'ui') return;
            node.blendMode = root.ReactorImageLayers.BLENDS[record.blendMode] || 'normal';
            if (record.kind === 'video') {
                if (node._rrVideoEl) {
                    node._rrVideoEl.loop = record.loop;
                    try { node._rrVideoEl.playbackRate = record.playbackRate; } catch (_) {}
                }
                return;
            }
            if (record.fit === 'map' || record.fit === 'place') this._placeAt(node, record);
        }

        /**
         * Whether the flat view already shows this plan's pictures/UIs/videos in these places. If it does, each node takes
         * its layer's settings as they are now and nothing is built: a dragged slider reads no file and
         * makes no sprite. A picture that was missing when the view was built and is in the folder now is a reason to build.
         */
        _flatKept(tm, map, plan, is3D) {
            const built = this._flatBuilt;
            if (!built || built.map !== map || built.is3D !== is3D || built.width !== map.width || built.height !== map.height || built.entries.length !== plan.length) return false;
            const have = this.have();
            for (let i = 0; i < plan.length; i++) {
                const was = built.entries[i], now = plan[i];
                if (was.kind !== now.kind || was.name !== now.name || was.host !== now.host || was.post !== now.post || was.record.fit !== now.record.fit) return false;
                if (was.node ? was.node.destroyed || was.node.parent !== was.host : (now.kind === 'image' && have.has(now.name))) return false;
            }
            for (let i = 0; i < plan.length; i++) {
                const was = built.entries[i];
                was.record = plan[i].record;
                if (!was.node) continue;
                this._dress(was.node, was.record);
                if (was.kind === 'ui' && !this.session._gesture && was.node._rrUiCanvas) {
                    this._paintUIPreview(was.node._rrUiCanvas, was.record.interfaceId);
                    was.node.texture?.source?.update?.();
                }
                if (was.node.onRender) was.node.onRender();
            }
            return true;
        }

        /**
         * The flat map view: every layer the game draws on this map, at its depth, as at the start of play.
         * Called by TilemapManager.renderImageLayers on a map load and by every edit.
         */
        async drawFlat(tm = this.tilemap()) {
            if (!tm || !tm.layers || !tm.layers.imageOver || typeof PIXI === 'undefined') return;
            this._watchView();
            const token = ++this._flatToken, generation = tm._mapLoadGeneration, map = tm.currentMap;
            const stale = () => token !== this._flatToken || tm.destroyed || generation !== tm._mapLoadGeneration || tm.currentMap !== map;
            if (!map || !(await this.ensureRuntime()) || stale()) return;
            this._bind(map);
            this.syncScreen();
            this._syncClock();
            const is3D = this.is3DMap(map), plan = this._flatPlan(tm, map);
            this._shown = this.gameScreen();
            if (this._flatKept(tm, map, plan, is3D)) {
                this._drawMarks();
                tm.requestRender?.();
                return;
            }
            // The pictures first, so the map keeps what it shows until the new picture is ready.
            for (const entry of plan) {
                if (entry.kind === 'image') entry.texture = await this._texture(entry.name);
            }
            if (stale()) return;
            this._clearFlat();
            const size = this.mapSize(map);
            for (const entry of plan) {
                const host = entry.post ? this._ensurePostFilter2D(tm) : entry.host;
                if (!host) continue;
                entry.host = host;
                if (entry.kind === 'ui') {
                    if (typeof document === 'undefined' || !PIXI.Texture?.from || !PIXI.Sprite) continue;
                    const canvas = document.createElement('canvas');
                    this._paintUIPreview(canvas, entry.record.interfaceId);
                    const texture = PIXI.Texture.from(canvas);
                    const node = new PIXI.Sprite(texture);
                    node._rrUiCanvas = canvas;
                    node._rrUiId = entry.record.interfaceId;
                    node.eventMode = 'none';
                    node.onRender = () => this._placeViewportBox(tm, node, canvas.width, canvas.height, 'contain', entry.post);
                    this._dress(node, entry.record);
                    host.addChild(node);
                    node.onRender();
                    entry.node = node;
                    this._flat.push(node);
                    continue;
                }
                if (entry.kind === 'video') {
                    if (typeof document === 'undefined' || !PIXI.Sprite) continue;
                    const video = document.createElement('video');
                    video.muted = true; video.defaultMuted = true;
                    video.loop = entry.record.loop;
                    video.autoplay = true; video.playsInline = true; video.preload = 'auto';
                    try { video.playbackRate = entry.record.playbackRate; } catch (_) {}
                    video.src = entry.url;
                    let source = null, texture = null;
                    if (PIXI.VideoSource) {
                        source = new PIXI.VideoSource({ resource: video, width: 1, height: 1, autoLoad: false, autoPlay: false, updateFPS: 0 });
                        texture = new PIXI.Texture({ source, dynamic: true });
                    } else if (PIXI.Texture?.from) {
                        texture = PIXI.Texture.from(video);
                    }
                    if (!texture) continue;
                    const node = new PIXI.Sprite(texture);
                    node._rrVideoEl = video;
                    node._rrVideoSource = source;
                    node._rrVideoTexture = texture;
                    node._rrVideoTime = -1;
                    node.eventMode = 'none';
                    node.onRender = () => this._placeViewportBox(tm, node, video.videoWidth || this._shown.width, video.videoHeight || this._shown.height, node.rrRecord.fit, entry.post);
                    this._dress(node, entry.record);
                    host.addChild(node);
                    node.onRender();
                    try { const p = video.play?.(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
                    entry.node = node;
                    this._flat.push(node);
                    continue;
                }
                const texture = entry.texture;
                entry.texture = null;
                if (!texture) continue;
                let node;
                // A picture too big for one texture is drawn in squares by a node that stands in for the sprite (utils/BigPicture.js).
                const big = root.RRBigPicture?.isBig(texture, tm.app?.renderer?.gl) ? root.RRBigPicture : null;
                if (entry.record.fit === 'repeat') {
                    if (big) {
                        node = big.create(texture, { repeat: true, width: size.width, height: size.height });
                    } else {
                        // PIXI 8 requires TextureStyle.update() to push GL_REPEAT to a texture that was
                        // previously uploaded with clamp-to-edge (otherwise TilingSprite stretches edges).
                        if (texture.source?.style) {
                            texture.source.style.addressMode = 'repeat';
                            texture.source.style.update?.();
                        }
                        node = new PIXI.TilingSprite({ texture, width: size.width, height: size.height });
                    }
                    node.onRender = () => this._placeRepeat(tm, node, node.rrRecord, texture, size, is3D);
                } else {
                    if (!big && texture.source?.style && texture.source.style.addressMode !== 'clamp-to-edge') {
                        texture.source.style.addressMode = 'clamp-to-edge';
                        texture.source.style.update?.();
                    }
                    node = big ? big.create(texture) : new PIXI.Sprite(texture);
                    if (entry.record.fit === 'fill') node.onRender = () => this._placeFill(tm, node, size);
                    else if (entry.record.fit === 'place') node.onRender = () => this._placeAt(node, node.rrRecord);
                }
                node.eventMode = 'none';
                this._dress(node, entry.record);
                host.addChild(node);
                if (node.onRender) node.onRender();
                entry.node = node;
                this._flat.push(node);
            }
            this._flatBuilt = { map, is3D, width: map.width, height: map.height, entries: plan };
            this._syncClock();
            this._drawMarks();
            tm.requestRender?.();
        }

        /** A picture of img/parallaxes as an image a 2D canvas can draw, or null when it will not load. */
        _image(name) {
            const url = this.urlOf(name);
            if (!url || typeof Image === 'undefined') return Promise.resolve(null);
            return new Promise(resolve => {
                const image = new Image();
                image.onload = () => resolve(image);
                image.onerror = () => resolve(null);
                image.src = url;
            });
        }

        /**
         * The image layers of a map in a picture of the whole map ("Save map as image"), as the game draws them
         * at the start of play with its camera at the map's top left. `stage` is the part asked for, in the flat
         * view's own order: 'back' (behind the tiles), 'ground' and 'same' (over the lower tiles) or 'over'
         * (over everything). `map` is the map as its file has it, so the eye that hides a layer in the tool does
         * not count here. A layer that fills the screen lies as the flat view lays it with the whole map in view:
         * over the game's screen around a smaller map, over the whole of a larger one.
         */
        async drawToCanvas(ctx, map, stage) {
            if (!ctx || !map || !Array.isArray(map.rrImageLayers) || !map.rrImageLayers.some(layer => layer && layer.name)) return 0;
            if (!(await this.ensureRuntime())) return 0;
            const R = root.ReactorImageLayers, DEPTH = R.DEPTH, is3D = this.is3DMap(map), tile = this.tile();
            const size = this.mapSize(map), shown = this.gameScreen();
            const stageOf = depth => depth < 0 ? 'back' : depth < DEPTH.same ? 'ground' : depth < 4 ? 'same' : 'over';
            const plan = [];
            map.rrImageLayers.forEach((layer, index) => {
                if (!layer || !layer.name) return;
                const record = R.normalize(layer);
                if (!R.drawn(record, is3D)) return;
                const depth = R.depth(record, index);
                if (stageOf(depth) === stage) plan.push({ record, depth });
            });
            plan.sort((a, b) => a.depth - b.depth);
            const BLEND = { normal: 'source-over', add: 'lighter', multiply: 'multiply', screen: 'screen' };
            let drawn = 0;
            for (const { record } of plan) {
                const image = await this._image(record.name);
                const width = image ? image.naturalWidth || image.width : 0, height = image ? image.naturalHeight || image.height : 0;
                if (!width || !height) continue;
                ctx.save();
                ctx.globalAlpha = record.opacity / 255;
                ctx.globalCompositeOperation = BLEND[R.BLENDS[record.blendMode]] || 'source-over';
                if (record.fit === 'repeat') {
                    // Where the tiling starts at the first moment of play, the camera at the top left (_placeRepeat).
                    const o = R.origin(record, 0, 0, 0, tile.width, tile.height, width, height), one = record.repeat;
                    // Adding zero turns a negative zero into zero.
                    const left = Math.round(-o.x) + 0, top = Math.round(-o.y) + 0;
                    const x = one === 'y' ? left : 0, y = one === 'x' ? top : 0;
                    const w = one === 'y' ? width : size.width, h = one === 'x' ? height : size.height;
                    ctx.beginPath();
                    ctx.rect(x, y, w, h);
                    ctx.clip();
                    ctx.translate(left, top);
                    ctx.fillStyle = ctx.createPattern(image, 'repeat');
                    ctx.fillRect(x - left, y - top, w, h);
                } else if (record.fit === 'fill') {
                    const small = size.width <= shown.width, low = size.height <= shown.height;
                    const x = small ? (size.width - shown.width) / 2 : 0, y = low ? (size.height - shown.height) / 2 : 0;
                    ctx.drawImage(image, x, y, small ? shown.width : size.width, low ? shown.height : size.height);
                } else if (record.fit === 'place' || record.fit === 'map') {
                    ctx.drawImage(image, record.at[0] * tile.width, record.at[1] * tile.height);
                } else {
                    ctx.drawImage(image, 0, 0);
                }
                ctx.restore();
                drawn++;
            }
            return drawn;
        }

        /**
         * Where the game's camera stands for what the view shows, in map pixels. Along an axis on which the
         * map is no larger than the game's screen the game keeps the map centered, so the camera is fixed
         * there; along a larger one it is the view's own top left, kept inside the map as the game keeps it.
         */
        _camera(tm, size) {
            const c = tm.container, scale = c.scale.x || 1, shown = this._shown, cam = this._cam;
            cam.x = size.width <= shown.width ? (size.width - shown.width) / 2 : Math.max(0, Math.min(size.width - shown.width, -c.x / scale));
            cam.y = size.height <= shown.height ? (size.height - shown.height) / 2 : Math.max(0, Math.min(size.height - shown.height, -c.y / scale));
            return cam;
        }

        /**
         * A repeating layer in map pixels: where its tiling starts for the camera and the scrolling so far.
         * One that repeats in one direction only is as large as its picture in the other, and lies there
         * where the game puts it for that camera.
         */
        _placeRepeat(tm, node, record, texture, size, is3D) {
            const c = tm.container, tile = this.tile();
            if (!c || node.destroyed) return;
            const scale = c.scale.x || 1, one = record.repeat;
            // A 3D map draws it on the screen: here the view is the screen, and the map's scroll does not count.
            const left = is3D ? -c.x / scale : this._camera(tm, size).x, top = is3D ? -c.y / scale : this._cam.y;
            const o = root.ReactorImageLayers.origin(record, this.clock, is3D ? 0 : left / tile.width, is3D ? 0 : top / tile.height,
                tile.width, tile.height, texture.width, texture.height, this._origin);
            const width = one === 'y' ? texture.width : size.width, height = one === 'x' ? texture.height : size.height;
            if (node.width !== width) node.width = width;
            if (node.height !== height) node.height = height;
            node.position.set(one === 'y' ? Math.round(left - o.x) : 0, one === 'x' ? Math.round(top - o.y) : 0);
            node.tilePosition.set(one === 'y' ? 0 : Math.round(left - o.x), one === 'x' ? 0 : Math.round(top - o.y));
        }

        /** A placed picture: its top-left corner on the tile `at`, as the game draws it. */
        _placeAt(node, record) {
            if (!node || node.destroyed || !record) return;
            const tile = this.tile(), at = Array.isArray(record.at) ? record.at : [0, 0];
            const x = at[0] * tile.width, y = at[1] * tile.height;
            if (node.position.x !== x || node.position.y !== y) node.position.set(x, y);
        }

        /**
         * A layer that fills the screen. On a map no larger than the game's screen it lies where the game's
         * screen lies around the centered map; on a larger map the part of the map in view stands for the screen.
         */
        _placeFill(tm, node, size) {
            const c = tm.container, screen = tm.app?.renderer?.screen;
            if (!c || !screen || node.destroyed) return;
            const scale = c.scale.x || 1, shown = this._shown;
            const small = size.width <= shown.width, low = size.height <= shown.height;
            const x0 = small ? (size.width - shown.width) / 2 : Math.max(0, -c.x / scale);
            const y0 = low ? (size.height - shown.height) / 2 : Math.max(0, -c.y / scale);
            const x1 = small ? x0 + shown.width : Math.min(size.width, (screen.width - c.x) / scale);
            const y1 = low ? y0 + shown.height : Math.min(size.height, (screen.height - c.y) / scale);
            node.position.set(x0, y0);
            node.width = Math.max(1, x1 - x0);
            node.height = Math.max(1, y1 - y0);
        }

        //---------------------------------------------------------------------
        // What blocks (Same as Characters)

        _gridKey(name, tm, map = tm.currentMap) { return `${this.folder() || ''}|${name}|${map.width}x${map.height}|${tm.TILE_WIDTH}x${tm.TILE_HEIGHT}`; }

        /** The tiles a picture blocks, by the game's own rule, worked out once per picture and map size. */
        async _gridOf(name, tm) {
            const key = this._gridKey(name, tm);
            if (this._grids.has(key)) return this._grids.get(key);
            this._grids.set(key, null);
            const map = tm.currentMap, texture = await this._texture(name);
            const image = texture?.source?.resource;
            const grid = image ? root.ReactorImageLayers.solidGrid(image, map.width, map.height, tm.TILE_WIDTH, tm.TILE_HEIGHT) : null;
            if (!grid) { this._grids.delete(key); return null; }
            this._grids.set(key, grid);
            if (tm === this.tilemap() && tm.currentMap === map) {
                this._drawMarks();
                tm.refreshPassage?.();
            }
            return grid;
        }

        /** For the passage overlay: whether an image layer blocks a tile at the start of play. Null when none can. */
        solidTest(map) {
            const R = root.ReactorImageLayers, tm = this.tilemap();
            if (!R || !tm || !map || map !== tm.currentMap || !Array.isArray(map.rrImageLayers) || this.is3DMap(map)) return null;
            const grids = [];
            for (const layer of map.rrImageLayers) {
                if (!layer || !layer.name) continue;
                const record = R.normalize(layer);
                if (record.layer !== 'same') continue;
                const grid = this._grids.get(this._gridKey(record.name, tm));
                if (grid) grids.push({ grid, atX: record.at[0] || 0, atY: record.at[1] || 0 });
            }
            if (!grids.length) return null;
            return (x, y) => grids.some(entry => R.isSolidAt(entry.grid, map.width, map.height, x - entry.atX, y - entry.atY));
        }

        /** While a Same as Characters layer is selected, the tiles its picture blocks are marked on the map. */
        _drawMarks() {
            const tm = this.tilemap(), host = tm?.layers?.imageMarks, R = root.ReactorImageLayers;
            if (!host || host.destroyed || !R) return;
            host.removeChildren().forEach(child => child.destroy());
            const map = tm.currentMap, layer = this.panel ? this.session.layer(this.selectedId) : null;
            tm.requestRender?.();
            if (!layer || RRMapImageLayers.isSpecial(layer) || !map || this.is3DMap(map) || !this._showBlockedMarks) return;
            const record = R.normalize(layer);
            if (record.layer !== 'same' || this.session.isHidden(layer)) return;
            const name = this._shownName(layer, record, this.have());
            const grid = this._grids.get(this._gridKey(name, tm));
            if (!grid) { this._gridOf(name, tm); return; }
            const tw = tm.TILE_WIDTH, th = tm.TILE_HEIGHT, atX = record.at[0] || 0, atY = record.at[1] || 0;
            const marks = new PIXI.Graphics();
            const blockedAt = (x, y) => R.isSolidAt(grid, map.width, map.height, x - atX, y - atY);
            let any = false;
            for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
                if (!blockedAt(x, y)) continue;
                marks.rect(x * tw, y * th, tw, th);
                any = true;
            }
            if (any) {
                // Seamless fill across contiguous blocked tiles (no noisy per-tile internal grid seams),
                // plus an outer perimeter contour only where a blocked tile borders an open tile.
                marks.fill({ color: BLOCKED_COLOR, alpha: 0.22 });
                if (typeof marks.moveTo === 'function' && typeof marks.lineTo === 'function') {
                    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
                        if (!blockedAt(x, y)) continue;
                        const x0 = x * tw, y0 = y * th, x1 = x0 + tw, y1 = y0 + th;
                        if (!blockedAt(x, y - 1)) { marks.moveTo(x0, y0); marks.lineTo(x1, y0); }
                        if (!blockedAt(x, y + 1)) { marks.moveTo(x0, y1); marks.lineTo(x1, y1); }
                        if (!blockedAt(x - 1, y)) { marks.moveTo(x0, y0); marks.lineTo(x0, y1); }
                        if (!blockedAt(x + 1, y)) { marks.moveTo(x1, y0); marks.lineTo(x1, y1); }
                    }
                    marks.stroke({ width: 2, color: BLOCKED_COLOR, alpha: 0.85 });
                }
            }
            marks.eventMode = 'none';
            host.addChild(marks);
        }

        //---------------------------------------------------------------------
        // Over the 3D view

        _clearScreen() {
            if (this._uiRepaintTimer) { clearTimeout(this._uiRepaintTimer); this._uiRepaintTimer = 0; }
            for (const entry of this._screen) {
                if (entry.kind === 'video' && entry.element) {
                    try { entry.element.pause?.(); entry.element.removeAttribute?.('src'); entry.element.src = ''; entry.element.load?.(); } catch (_) {}
                }
                entry.element.remove();
            }
            this._screen = [];
        }

        _scheduleUIPreviewRepaint() {
            const hasDom = this._screen.some(e => e.kind === 'ui');
            const hasFlat = this._flat.some(n => n && !n.destroyed && n._rrUiCanvas);
            if (this._uiRepaintTimer || (!hasDom && !hasFlat)) return;
            this._uiRepaintTimer = setTimeout(() => {
                this._uiRepaintTimer = 0;
                for (const entry of this._screen) {
                    if (entry.kind === 'ui') this._paintUIPreview(entry.element, entry.record.interfaceId);
                }
                let updatedFlat = false;
                for (const node of this._flat) {
                    if (node && !node.destroyed && node._rrUiCanvas) {
                        this._paintUIPreview(node._rrUiCanvas, node._rrUiId);
                        node.texture?.source?.update?.();
                        updatedFlat = true;
                    }
                }
                if (updatedFlat) this.tilemap()?.requestRender?.();
            }, 0);
        }

        /** Render a Database User Interface record onto an overlay preview canvas using DatabaseUserInterfaceEditor.drawRecordInto. */
        _paintUIPreview(canvas, interfaceId) {
            if (!canvas || !(interfaceId > 0)) return false;
            const uiEd = root.reactor?.databaseEditorUI?.userInterfaceEditor || null;
            const raw = this.userInterfaces().find(u => u && Number(u.id) === Number(interfaceId)) || null;
            const screen = this.gameScreen();
            const w = Math.max(1, Math.round(screen.width || 816));
            const h = Math.max(1, Math.round(screen.height || 624));
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            const ctx = canvas.getContext?.('2d');
            if (!ctx) return false;
            ctx.clearRect(0, 0, w, h);
            if (!raw || !uiEd || typeof uiEd.drawRecordInto !== 'function') return false;
            try {
                if (!uiEd.skin && typeof uiEd.loadSkin === 'function') uiEd.loadSkin();
                if (typeof uiEd.loadGameFont === 'function') uiEd.loadGameFont();
                const copy = JSON.parse(JSON.stringify(raw));
                const normalized = typeof uiEd.normalizeInterface === 'function' ? uiEd.normalizeInterface(copy) : copy;
                uiEd.drawRecordInto(ctx, normalized);
                return true;
            } catch (error) {
                console.warn('Screen Layers: UI preview failed:', error);
                return false;
            }
        }

        /**
         * The layers drawn over the screen in the editor:
         * - In 3D view: screen image layers + video overlays + User Interface previews above the 3D canvas and under #map-3d-input.
         * - In 2D view: video overlays + User Interface previews above the 2D canvas (image layers are drawn in PIXI via drawFlat).
         */
        syncScreen() {
            const input = this.view3DSurface();
            const is3D = !!input;
            // In 2D view with an active PIXI stage, UI/Video/Image layers all render inside PIXI (drawFlat)
            // so their stacking order with image layers and 2D Screen Filters is exact.
            if (!is3D && typeof PIXI !== 'undefined' && this.tilemap()?.app?.stage) { this._clearScreen(); return; }
            const host = input?.parentElement || (typeof document !== 'undefined' ? document.getElementById('canvas-container') : null);
            const map = this.map(), R = root.ReactorImageLayers;
            if (!host || !map || !R || !Array.isArray(map.rrImageLayers)) { this._clearScreen(); return; }
            this._bind(map);
            const have = this.have();
            const plan = [];
            map.rrImageLayers.forEach((layer, index) => {
                if (!layer || this.session.isHidden(layer)) return;
                if (RRMapImageLayers.isVideo(layer)) {
                    const vr = RRMapImageLayers.normalizeVideoLayer(layer);
                    const url = this.movieUrlOf(vr.movie);
                    if (vr.movie && url) plan.push({ kind: 'video', record: vr, depth: R.depth({ layer: 'over' }, index), name: vr.movie, url, index });
                    return;
                }
                if (RRMapImageLayers.isUI(layer)) {
                    const ur = RRMapImageLayers.normalizeUILayer(layer);
                    if (ur.interfaceId > 0) plan.push({ kind: 'ui', record: ur, depth: R.depth({ layer: 'over' }, index), name: String(ur.interfaceId), url: `ui:${ur.interfaceId}`, index });
                    return;
                }
                if (!is3D || !layer.name) return;
                const record = R.normalize(layer);
                if (!R.drawnOn3D(record)) return;
                const name = this._shownName(layer, record, have), url = this.urlOf(name);
                if (url) plan.push({ kind: 'image', record, depth: R.depth(record, index), name, url, index });
            });
            if (!plan.length) { this._clearScreen(); return; }
            plan.sort((a, b) => a.depth - b.depth);
            // The same pictures/videos/UIs in the same order keep their elements: a setting being dragged must not blink.
            const same = plan.length === this._screen.length && plan.every((entry, i) =>
                this._screen[i].kind === entry.kind && this._screen[i].url === entry.url && this._screen[i].element.parentElement === host);
            if (!same) this._clearScreen();
            plan.forEach(({ kind, record, name, url, index }, i) => {
                const anchor = host.querySelector?.('.rr-image-layer-filter-overlay') || input || null;
                if (kind === 'video') {
                    const element = same ? this._screen[i].element : this._el('video', 'rr-image-layer-screen is-video');
                    element.muted = true;
                    element.defaultMuted = true;
                    element.loop = record.loop;
                    element.autoplay = true;
                    element.playsInline = true;
                    try { element.playbackRate = record.playbackRate; } catch (_) {}
                    element.style.objectFit = record.fit;
                    element.style.opacity = String(record.opacity / 255);
                    element.style.mixBlendMode = CSS_BLEND[R.BLENDS[record.blendMode]] || 'normal';
                    if (!same) {
                        element.src = url;
                        if (anchor) host.insertBefore(element, anchor); else host.appendChild(element);
                        try { const p = element.play?.(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
                        this._screen.push({ kind: 'video', element, record, name, url, size: null, index });
                    } else {
                        this._screen[i].record = record;
                        this._screen[i].index = index;
                    }
                    return;
                }
                if (kind === 'ui') {
                    const element = same ? this._screen[i].element : this._el('canvas', 'rr-image-layer-screen is-ui');
                    element.style.opacity = String(record.opacity / 255);
                    if (!same) {
                        if (anchor) host.insertBefore(element, anchor); else host.appendChild(element);
                        this._screen.push({ kind: 'ui', element, record, name, url, size: null, index });
                        this._paintUIPreview(element, record.interfaceId);
                    } else {
                        this._screen[i].record = record;
                        this._screen[i].index = index;
                        if (!this.session._gesture) this._paintUIPreview(element, record.interfaceId);
                    }
                    return;
                }
                const element = same ? this._screen[i].element : this._el('div', 'rr-image-layer-screen');
                element.classList.toggle('is-repeating', record.fit === 'repeat');
                element.classList.toggle('is-across', record.fit === 'repeat' && record.repeat === 'x');
                element.classList.toggle('is-down', record.fit === 'repeat' && record.repeat === 'y');
                if (!same) element.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`;
                if (record.fit !== 'repeat') { element.style.backgroundSize = ''; element.style.backgroundPosition = ''; }
                element.style.opacity = String(record.opacity / 255);
                element.style.mixBlendMode = CSS_BLEND[R.BLENDS[record.blendMode]] || 'normal';
                // The picture's address and size stay with its element: a scrolling layer asks the disk nothing.
                if (same) { this._screen[i].record = record; this._screen[i].index = index; }
                else {
                    if (anchor) host.insertBefore(element, anchor); else host.appendChild(element);
                    this._screen.push({ kind: 'image', element, record, name, url, size: null, index });
                }
                // Only a repeating layer is laid out by its picture's size; one that has just become repeating asks for it here.
                const entry = this._screen[i];
                if (record.fit === 'repeat' && !entry.size) entry.size = this._sizeOf(name);
            });
            this._placeScreen();
            if (this._sf3d) this.syncScreenFilter();
        }

        /** Size and start of each repeating layer over the 3D view, at the scale the game's screen has there. */
        _placeScreen() {
            const host = document.getElementById('canvas-container'), R = root.ReactorImageLayers;
            if (!host || !R) return;
            let scale = 0;
            for (const entry of this._screen) {
                if (entry.kind === 'video' || entry.kind === 'ui' || entry.record.fit !== 'repeat') continue;
                // Read once; until the picture has been read the layer keeps the size the stylesheet gives it.
                const size = entry.size || (entry.size = this._sizes.get(entry.url) || null);
                if (!size) continue;
                if (!scale) scale = (host.clientWidth || 1) / this.gameScreen().width;
                const o = R.origin(entry.record, this.clock, 0, 0, 1, 1, size.width, size.height, this._origin);
                entry.element.style.backgroundSize = `${size.width * scale}px ${size.height * scale}px`;
                entry.element.style.backgroundPosition = `${-o.x * scale}px ${-o.y * scale}px`;
            }
        }

        //---------------------------------------------------------------------
        // Live Screen Filter preview (2D PIXI shader + 3D SVG color matrix & canvas overlay)

        _activeScreenFilters() {
            if (!this.panel || this._screenFilterHidden) return [];
            const layers = this.session.layers();
            const out = [];
            for (let i = 0; i < layers.length; i++) {
                const layer = layers[i];
                if (!RRMapImageLayers.isFilter(layer) || this.session.isHidden(layer)) continue;
                const r = RRMapImageLayers.normalizeFilterLayer(layer);
                if (!r || !RRMapImageLayers.isKnownScreenFilter(r.filter)) continue;
                if (!(r.strength > 0) && !r.camera) continue;
                const u = RRMapImageLayers.screenFilterUniforms(r.filter, r.strength);
                if (!u) continue;
                out.push({ index: i, type: r.filter, strength: r.strength, camera: r.camera, u });
            }
            return out;
        }

        _screenFilterAnimates() {
            return this._activeScreenFilters().some(f => RRMapImageLayers.screenFilterAnimated(f));
        }

        _drawCameraHud(ctx, w, h, now, clear = true) {
            const two = n => String(n).padStart(2, '0');
            const mapId = Number(this.map()?.id) || 1;
            const fontSize = Math.max(14, Math.round(h / 30));
            const line = fontSize + 8;
            const x = Math.round(w * 0.05), y = Math.round(h * 0.05);
            if (clear) ctx.clearRect(0, 0, w, h);
            ctx.save();
            ctx.font = `bold ${fontSize}px monospace`;
            ctx.textBaseline = 'top';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
            ctx.shadowBlur = 4;
            if (now.getSeconds() % 2 === 0) {
                ctx.fillStyle = '#ff3030';
                ctx.beginPath();
                ctx.arc(x + 7, y + line / 2, 7, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'left';
            ctx.fillText('REC', x + 22, y + 4);
            ctx.textAlign = 'right';
            ctx.fillText('CAM ' + two(mapId), w - x, y + 4);
            ctx.textAlign = 'left';
            const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}  ${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
            ctx.fillText(stamp, x, y + line + 4);
            ctx.restore();
        }

        _clearScreenFilter2D() {
            const s = this._sf2d;
            if (!s) return;
            this._sf2d = null;
            const target = s.target || s.stage;
            const owned = Array.isArray(s.filters) ? s.filters : [];
            if (target && !target.destroyed) {
                if (owned.length && Array.isArray(target.filters)) {
                    const rest = target.filters.filter(f => !owned.includes(f));
                    target.filters = rest.length ? rest : null;
                }
                if (s.ownedFilterArea) target.filterArea = s.prevFilterArea;
                if (s.cameraSprite) {
                    const camHost = s.cameraSprite.parent || target;
                    if (camHost && typeof camHost.removeChild === 'function') camHost.removeChild(s.cameraSprite);
                }
            }
            for (const f of owned) { try { f?.destroy?.(); } catch (_) {} }
            try { s.cameraSprite?.destroy?.({ texture: true, textureSource: true }); } catch (_) {}
            this.tilemap()?.requestRender?.();
        }

        _clearScreenFilter3D() {
            const s = this._sf3d;
            if (!s) return;
            this._sf3d = null;
            if (s.targets) {
                for (const el of s.targets) {
                    if (el && el.style) {
                        if (el.style.filter && el.style.filter.includes('rr-screen-filter-fx')) el.style.filter = '';
                        if (el.style.zIndex === '5' || el.style.zIndex === '7') el.style.zIndex = '';
                    }
                }
            }
            s.overlay?.remove?.();
            s.svg?.remove?.();
        }

        _clearScreenFilterPreview() {
            this._clearScreenFilter2D();
            this._clearScreenFilter3D();
        }

        syncScreenFilter() {
            const filters = this._activeScreenFilters();
            if (!filters.length) {
                this._clearScreenFilterPreview();
                this._syncClock();
                return;
            }
            if (this.view3DSurface()) {
                this._clearScreenFilter2D();
                this._syncScreenFilter3D(filters);
            } else {
                this._clearScreenFilter3D();
                this._syncScreenFilter2D(filters);
            }
            this._syncClock();
        }

        _createPixiScreenFilter(u) {
            try {
                const glProgram = PIXI.GlProgram.from({ vertex: PIXI.defaultFilterVert, fragment: SCREEN_FILTER_FRAGMENT, name: 'rr-editor-screen-filter' });
                const filter = new PIXI.Filter({
                    glProgram,
                    resources: {
                        rrScreen: {
                            uTime: { value: 0, type: 'f32' },
                            uShape: { value: new Float32Array(u.uShape), type: 'vec4<f32>' },
                            uLook: { value: new Float32Array(u.uLook), type: 'vec4<f32>' },
                            uColour: { value: new Float32Array(u.uColour), type: 'vec4<f32>' },
                            uTint: { value: new Float32Array(u.uTint), type: 'vec4<f32>' },
                            uFx: { value: new Float32Array(u.uFx || [0, 0, 0, 0]), type: 'vec4<f32>' },
                            uFx2: { value: new Float32Array(u.uFx2 || [0, 0, 0, 0]), type: 'vec4<f32>' }
                        }
                    }
                });
                filter.resolution = 'inherit';
                return filter;
            } catch (_) { return null; }
        }

        _syncScreenFilter2D(filters) {
            const tm = this.tilemap(), app = tm?.app, stage = app?.stage;
            if (!stage || typeof PIXI === 'undefined' || !PIXI.Filter || !PIXI.GlProgram || !PIXI.defaultFilterVert) return;
            const shaderSpecs = filters.filter(f => f.strength > 0);
            let topIdx = -1;
            for (const f of shaderSpecs) if (f.index > topIdx) topIdx = f.index;
            const hasPost = topIdx >= 0 && this.session.layers().some((l, i) =>
                i > topIdx && l && !this.session.isHidden(l) && !RRMapImageLayers.isFilter(l)
                && (RRMapImageLayers.isUI(l) || RRMapImageLayers.isVideo(l) || (l.name && l.layer === 'over'))
            );
            const target = (hasPost && tm?.container) ? tm.container : stage;
            let s = this._sf2d;
            if (s && (s.stage !== stage || s.target !== target)) { this._clearScreenFilter2D(); s = null; }
            if (!s) {
                const prevFilterArea = target.filterArea;
                const ownedFilterArea = !prevFilterArea;
                if (ownedFilterArea && app.screen) target.filterArea = app.screen;
                s = this._sf2d = { stage, target, app, filters: [], filter: null, ownedFilterArea, prevFilterArea, cameraSprite: null, cameraCanvas: null, cameraSec: -1 };
            }
            if (s.filters.length !== shaderSpecs.length) {
                const base = Array.isArray(target.filters) ? target.filters.filter(f => !s.filters.includes(f)) : [];
                while (s.filters.length > shaderSpecs.length) {
                    const gone = s.filters.pop();
                    try { gone?.destroy?.(); } catch (_) {}
                }
                while (s.filters.length < shaderSpecs.length) {
                    const created = this._createPixiScreenFilter(shaderSpecs[s.filters.length].u);
                    if (!created) break;
                    s.filters.push(created);
                }
                const next = base.concat(s.filters);
                target.filters = next.length ? next : null;
            }
            s.filter = s.filters[0] || null;
            for (let i = 0; i < s.filters.length && i < shaderSpecs.length; i++) {
                const u = shaderSpecs[i].u;
                const uni = s.filters[i].resources.rrScreen.uniforms;
                uni.uShape.set(u.uShape);
                uni.uLook.set(u.uLook);
                uni.uColour.set(u.uColour);
                uni.uTint.set(u.uTint);
                if (uni.uFx && u.uFx) uni.uFx.set(u.uFx);
                if (uni.uFx2 && u.uFx2) uni.uFx2.set(u.uFx2);
            }
            if (s.ownedFilterArea && app.screen) target.filterArea = app.screen;

            // Camera REC/CAM/clock sprite inside the filtered target so the filter curves & scanlines it too.
            const wantCamera = filters.some(f => f.camera);
            const w = Math.max(1, Math.round(app.screen?.width || 816));
            const h = Math.max(1, Math.round(app.screen?.height || 624));
            if (wantCamera) {
                if (!s.cameraSprite) {
                    const canvas = document.createElement('canvas');
                    canvas.width = w; canvas.height = h;
                    const tex = PIXI.Texture.from(canvas);
                    const sprite = new PIXI.Sprite(tex);
                    sprite.eventMode = 'none';
                    if (target !== stage) {
                        sprite.onRender = () => this._placeViewportBox(tm, sprite, w, h, 'fill', false);
                    }
                    target.addChild(sprite);
                    if (sprite.onRender) sprite.onRender();
                    s.cameraCanvas = canvas;
                    s.cameraSprite = sprite;
                    s.cameraSec = -1;
                } else if (s.cameraCanvas.width !== w || s.cameraCanvas.height !== h) {
                    s.cameraCanvas.width = w; s.cameraCanvas.height = h;
                    s.cameraSec = -1;
                }
                const now = new Date();
                if (now.getSeconds() !== s.cameraSec) {
                    s.cameraSec = now.getSeconds();
                    const ctx = s.cameraCanvas.getContext('2d');
                    if (ctx) this._drawCameraHud(ctx, w, h, now, true);
                    s.cameraSprite.texture?.source?.update?.();
                }
            } else if (s.cameraSprite) {
                const camHost = s.cameraSprite.parent || target;
                if (camHost && typeof camHost.removeChild === 'function') camHost.removeChild(s.cameraSprite);
                try { s.cameraSprite.destroy({ texture: true, textureSource: true }); } catch (_) {}
                s.cameraSprite = null;
                s.cameraCanvas = null;
                s.cameraSec = -1;
            }
            tm.requestRender?.();
        }

        _buildSvgFilterPrimitives(NS, fEl, u, unit) {
            const matrix = RRMapImageLayers.screenFilterColorMatrix(u).join(' ');
            const block = Math.floor(u.uTint[3] * unit + 0.5);
            let sourceName = 'SourceGraphic';
            if (block > 1) {
                const flood = document.createElementNS(NS, 'feFlood');
                flood.setAttribute('x', '0'); flood.setAttribute('y', '0'); flood.setAttribute('width', '1'); flood.setAttribute('height', '1');
                const comp1 = document.createElementNS(NS, 'feComposite');
                comp1.setAttribute('width', String(block)); comp1.setAttribute('height', String(block));
                const tile = document.createElementNS(NS, 'feTile');
                tile.setAttribute('result', 'pxTile');
                const comp2 = document.createElementNS(NS, 'feComposite');
                comp2.setAttribute('in', 'SourceGraphic'); comp2.setAttribute('in2', 'pxTile'); comp2.setAttribute('operator', 'in');
                const dilate = document.createElementNS(NS, 'feMorphology');
                dilate.setAttribute('operator', 'dilate'); dilate.setAttribute('radius', String(Math.max(1, Math.floor(block / 2))));
                dilate.setAttribute('result', 'pxOut');
                fEl.append(flood, comp1, tile, comp2, dilate);
                sourceName = 'pxOut';
            }
            const cm = document.createElementNS(NS, 'feColorMatrix');
            cm.setAttribute('type', 'matrix');
            cm.setAttribute('in', sourceName);
            cm.setAttribute('values', matrix);
            cm.setAttribute('result', 'cmOut');
            fEl.appendChild(cm);
            let cur = 'cmOut';
            const fx = u.uFx || [0, 0, 0, 0];
            if (fx[0] > 0 || fx[1] > 0) {
                const luma = document.createElementNS(NS, 'feColorMatrix');
                luma.setAttribute('type', 'matrix');
                luma.setAttribute('in', cur);
                luma.setAttribute('values', '0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0 0 0 1 0');
                luma.setAttribute('result', 'lumaOut');
                const ct = document.createElementNS(NS, 'feComponentTransfer');
                ct.setAttribute('in', 'lumaOut');
                ct.setAttribute('result', 'rampOut');
                const fn = (tag, type, vals) => {
                    const el = document.createElementNS(NS, tag);
                    el.setAttribute('type', type);
                    el.setAttribute('tableValues', vals);
                    return el;
                };
                if (fx[0] > 0) {
                    ct.append(fn('feFuncR', 'discrete', '0.059 0.188 0.545 0.608'), fn('feFuncG', 'discrete', '0.220 0.384 0.675 0.737'), fn('feFuncB', 'discrete', '0.059 0.188 0.059 0.059'));
                } else {
                    ct.append(fn('feFuncR', 'table', '0.03 0.36 0.84 1 1'), fn('feFuncG', 'table', '0.02 0.05 0.13 0.61 0.99'), fn('feFuncB', 'table', '0.22 0.51 0.16 0.08 0.91'));
                }
                const mixW = fx[0] > 0 ? fx[0] : fx[1];
                const blend = document.createElementNS(NS, 'feComposite');
                blend.setAttribute('in', 'rampOut'); blend.setAttribute('in2', cur); blend.setAttribute('operator', 'arithmetic');
                blend.setAttribute('k1', '0'); blend.setAttribute('k2', String(mixW)); blend.setAttribute('k3', String(1 - mixW)); blend.setAttribute('k4', '0');
                blend.setAttribute('result', 'fxRamp');
                fEl.append(luma, ct, blend);
                cur = 'fxRamp';
            }
            if (fx[3] > 0) {
                const ct = document.createElementNS(NS, 'feComponentTransfer');
                ct.setAttribute('in', cur);
                ct.setAttribute('result', 'ditherOut');
                const steps = '0 0.167 0.333 0.5 0.667 0.833 1';
                for (const tag of ['feFuncR', 'feFuncG', 'feFuncB']) {
                    const el = document.createElementNS(NS, tag);
                    el.setAttribute('type', 'discrete');
                    el.setAttribute('tableValues', steps);
                    ct.appendChild(el);
                }
                fEl.appendChild(ct);
                cur = 'ditherOut';
            }
            const fx2 = u.uFx2 || [0, 0, 0, 0];
            if (fx2[0] > 0 || fx2[1] > 0) {
                const turb = document.createElementNS(NS, 'feTurbulence');
                turb.setAttribute('type', 'fractalNoise');
                turb.setAttribute('baseFrequency', fx2[0] > 0 ? '0.012 0.032' : '0.025 0.07');
                turb.setAttribute('numOctaves', '2');
                turb.setAttribute('seed', '3');
                turb.setAttribute('result', 'waveNoise');
                const disp = document.createElementNS(NS, 'feDisplacementMap');
                disp.setAttribute('in', cur);
                disp.setAttribute('in2', 'waveNoise');
                disp.setAttribute('scale', String(Math.round((fx2[0] > 0 ? fx2[0] * 14 : fx2[1] * 8) * Math.max(0.5, unit))));
                disp.setAttribute('xChannelSelector', 'R');
                disp.setAttribute('yChannelSelector', 'G');
                fEl.append(turb, disp);
            }
        }

        _syncScreenFilter3D(filters) {
            const input = this.view3DSurface(), host = input?.parentElement;
            if (!input || !host || typeof document === 'undefined') return;
            const NS = 'http://www.w3.org/2000/svg';
            let s = this._sf3d;
            if (s && s.host !== host) { this._clearScreenFilter3D(); s = null; }
            if (!s) {
                const svg = document.createElementNS(NS, 'svg');
                svg.id = 'rr-screen-filter-svg';
                svg.setAttribute('aria-hidden', 'true');
                svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none;overflow:hidden;';
                const defs = document.createElementNS(NS, 'defs');
                svg.appendChild(defs);
                host.appendChild(svg);

                const overlay = document.createElement('canvas');
                overlay.className = 'rr-image-layer-filter-overlay';
                host.insertBefore(overlay, input);
                s = this._sf3d = { host, svg, defs, overlay, targets: [], filters: [], lastTick: -1, cameraSec: -1 };
            }
            s.filters = filters;

            // Rebuild one SVG <filter> per active shader filter (bottom-to-top order).
            const unit = (host.clientHeight || 624) / 624;
            while (s.defs.firstChild) s.defs.removeChild(s.defs.firstChild);
            const shaderSpecs = filters.filter(f => f.strength > 0);
            const svgEntries = [];
            for (let i = 0; i < shaderSpecs.length; i++) {
                const spec = shaderSpecs[i];
                const id = shaderSpecs.length === 1 ? 'rr-screen-filter-fx' : `rr-screen-filter-fx-${i}`;
                const fEl = document.createElementNS(NS, 'filter');
                fEl.id = id;
                fEl.setAttribute('color-interpolation-filters', 'sRGB');
                this._buildSvgFilterPrimitives(NS, fEl, spec.u, unit);
                s.defs.appendChild(fEl);
                svgEntries.push({ id, index: spec.index });
            }

            // Apply all filters to the 3D canvas; each screen image layer receives only filters stacked above it.
            const allCss = svgEntries.map(e => `url(#${e.id})`).join(' ');
            const targets = [];
            const canvas3d = host.querySelector('#map-3d-canvas') || host.querySelector('canvas:not(.rr-image-layer-filter-overlay):not(.is-ui)');
            if (canvas3d) {
                targets.push(canvas3d);
                canvas3d.style.filter = allCss;
            }
            for (const entry of this._screen) {
                if (!entry?.element) continue;
                targets.push(entry.element);
                const layerIndex = Number.isInteger(entry.index) ? entry.index : -1;
                const aboveSvg = svgEntries.filter(e => e.index > layerIndex);
                const anyAbove = filters.some(f => f.index > layerIndex);
                entry.element.style.filter = aboveSvg.length ? aboveSvg.map(e => `url(#${e.id})`).join(' ') : '';
                entry.element.style.zIndex = anyAbove ? '5' : '7';
            }
            for (const prev of s.targets) {
                if (!targets.includes(prev) && prev?.style) {
                    if (prev.style.filter && prev.style.filter.includes('rr-screen-filter-fx')) prev.style.filter = '';
                    if (prev.style.zIndex === '5' || prev.style.zIndex === '7') prev.style.zIndex = '';
                }
            }
            s.targets = targets;

            this._paintScreenFilter3D(this.clock);
        }

        _paintScreenFilter3D(timeSec) {
            const s = this._sf3d;
            if (!s || !s.overlay || !s.filters || !s.filters.length) return;
            const host = s.host;
            const w = Math.max(1, Math.round(host.clientWidth || 816));
            const h = Math.max(1, Math.round(host.clientHeight || 624));
            if (s.overlay.width !== w || s.overlay.height !== h) {
                s.overlay.width = w; s.overlay.height = h;
            }
            const ctx = s.overlay.getContext('2d');
            if (!ctx) return;
            const unit = h / 624;
            const t = timeSec % 600;
            const hash = (a, b) => {
                const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
                return x - Math.floor(x);
            };
            ctx.clearRect(0, 0, w, h);

            for (const spec of s.filters) {
                if (!(spec.strength > 0)) continue;
                const u = spec.u;
                const curve = u.uShape[0], fringe = u.uShape[1], wobble = u.uShape[2], glitch = u.uShape[3];
                const scan = u.uLook[0], grain = u.uLook[1], vignette = u.uLook[2], band = u.uLook[3];
                const dust = u.uColour[3];
                const fx = u.uFx || [0, 0, 0, 0], fx2 = u.uFx2 || [0, 0, 0, 0];
                const gb = fx[0], wave = fx2[0], heat = fx2[1], bloom = fx2[2], pulse = fx2[3];

                // Scanlines
                if (scan > 0) {
                    const pitch = Math.max(2, Math.floor(h / 240 + 0.5));
                    const half = Math.max(1, Math.floor(pitch * 0.5));
                    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.85, scan * 0.9)})`;
                    for (let y = half; y < h; y += pitch) ctx.fillRect(0, y, w, pitch - half);
                }
                // Rolling sync band
                if (band > 0) {
                    const down = ((t * 0.12) % 1 + 1) % 1;
                    const y0 = Math.floor(down * h) - Math.round(h * 0.14);
                    const bh = Math.round(h * 0.16);
                    const grad = ctx.createLinearGradient(0, y0, 0, y0 + bh);
                    grad.addColorStop(0, 'rgba(255,255,255,0)');
                    grad.addColorStop(0.75, `rgba(255,255,255,${Math.min(0.45, band * 1.8)})`);
                    grad.addColorStop(1, 'rgba(255,255,255,0)');
                    ctx.fillStyle = grad;
                    ctx.fillRect(0, y0, w, bh);
                }
                // Subtle grain & VHS/glitch strips
                const tick = Math.floor(t * 24);
                if (grain > 0) {
                    const count = Math.min(900, Math.round(grain * 2400));
                    const sz = Math.max(2, Math.round(2 * unit));
                    for (let i = 0; i < count; i++) {
                        const gx = hash(i + tick * 13.7, 1.3) * w;
                        const gy = hash(i + tick * 7.1, 2.9) * h;
                        const bright = hash(i, tick) > 0.5;
                        ctx.fillStyle = bright ? `rgba(255,255,255,${grain * 0.45})` : `rgba(0,0,0,${grain * 0.45})`;
                        ctx.fillRect(gx, gy, sz, sz);
                    }
                }
                if (wobble > 0) {
                    const footH = Math.max(6, Math.round(h * 0.04));
                    ctx.fillStyle = `rgba(255,255,255,${Math.min(0.28, wobble * 0.08)})`;
                    for (let i = 0; i < 6; i++) {
                        const sy = h - footH + hash(i, tick) * footH;
                        ctx.fillRect(0, sy, w, Math.max(1, unit));
                    }
                }
                if (fringe > 0) {
                    const edge = Math.max(2, Math.round(fringe * 1.5 * unit));
                    ctx.fillStyle = `rgba(255,32,32,${Math.min(0.18, fringe * 0.04)})`;
                    ctx.fillRect(0, 0, edge, h);
                    ctx.fillStyle = `rgba(32,96,255,${Math.min(0.18, fringe * 0.04)})`;
                    ctx.fillRect(w - edge, 0, edge, h);
                }
                if (glitch > 0) {
                    const beat = Math.floor(t * 8);
                    const burst = hash(Math.floor(t * 1.3), 3.0) >= 0.66;
                    if (burst) {
                        const strips = 18;
                        const sh = h / strips;
                        for (let i = 0; i < strips; i++) {
                            if (hash(i, beat) >= 0.72) {
                                const shift = (hash(i, beat + 11) - 0.5) * w * 0.12 * glitch;
                                ctx.fillStyle = shift > 0 ? `rgba(255,40,90,${0.16 * glitch})` : `rgba(40,220,255,${0.16 * glitch})`;
                                ctx.fillRect(0, i * sh, w, sh);
                            }
                        }
                    }
                }
                // Old film scratches & dust specks
                if (dust > 0) {
                    const slow = Math.floor(t * 6);
                    if (hash(slow, 1.0) >= 0.7) {
                        const sx = hash(slow, 2.0) * w;
                        ctx.fillStyle = `rgba(255,250,230,${0.25 * dust})`;
                        ctx.fillRect(sx, 0, Math.max(1, 1.2 * unit), h);
                    }
                    for (let i = 0; i < 12; i++) {
                        const px = hash(i + slow * 13, 4.1) * w;
                        const py = hash(i + slow * 13, 8.7) * h;
                        const ps = Math.max(2, 3.5 * unit);
                        ctx.fillStyle = `rgba(15,10,5,${0.45 * dust})`;
                        ctx.fillRect(px, py, ps, ps);
                    }
                }
                // Game Boy subtle LCD pixel grid
                if (gb > 0) {
                    const pitch = Math.max(3, Math.floor((u.uTint[3] || 3) * unit + 0.5));
                    ctx.fillStyle = `rgba(15,56,15,${0.12 * gb})`;
                    for (let y = 0; y < h; y += pitch) ctx.fillRect(0, y, w, 1);
                    for (let x = 0; x < w; x += pitch) ctx.fillRect(x, 0, 1, h);
                }
                // Underwater caustic wave bands
                if (wave > 0) {
                    ctx.fillStyle = `rgba(120,220,255,${0.08 * wave})`;
                    for (let i = 0; i < 6; i++) {
                        const y = ((i / 6 + Math.sin(t * 0.9 + i * 1.4) * 0.04) * h + h) % h;
                        ctx.fillRect(0, y, w, Math.max(4, 14 * unit));
                    }
                }
                // Heat haze rising shimmer bands
                if (heat > 0) {
                    ctx.fillStyle = `rgba(255,210,140,${0.07 * heat})`;
                    for (let i = 0; i < 8; i++) {
                        const y = ((1 - ((t * 0.25 + i / 8) % 1)) * h);
                        ctx.fillRect(0, y, w, Math.max(2, 6 * unit));
                    }
                }
                // Dream soft warm glow veil
                if (bloom > 0) {
                    const rOuter = Math.hypot(w * 0.5, h * 0.5);
                    const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, rOuter);
                    grad.addColorStop(0, `rgba(255,244,220,${0.22 * bloom})`);
                    grad.addColorStop(1, 'rgba(255,244,220,0)');
                    ctx.fillStyle = grad;
                    ctx.fillRect(0, 0, w, h);
                }
                // Horror / Danger pulsing crimson vignette
                if (pulse > 0) {
                    const beat = 0.5 + 0.5 * Math.sin(t * 2.8);
                    const rOuter = Math.hypot(w * 0.5, h * 0.5);
                    const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, rOuter * 0.28, w * 0.5, h * 0.5, rOuter * 1.02);
                    grad.addColorStop(0, 'rgba(110,5,10,0)');
                    grad.addColorStop(1, `rgba(110,5,10,${Math.min(0.85, pulse * (0.4 + 0.35 * beat))})`);
                    ctx.fillStyle = grad;
                    ctx.fillRect(0, 0, w, h);
                }
                // Vignette
                if (vignette > 0) {
                    const rOuter = Math.hypot(w * 0.5, h * 0.5);
                    const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, rOuter * 0.35, w * 0.5, h * 0.5, rOuter * 1.02);
                    grad.addColorStop(0, 'rgba(0,0,0,0)');
                    grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.92, vignette)})`);
                    ctx.fillStyle = grad;
                    ctx.fillRect(0, 0, w, h);
                }
                // CRT/CCTV curved glass border mask
                if (curve > 0) {
                    const r = Math.min(w, h) * curve * 0.9;
                    ctx.save();
                    ctx.fillStyle = '#000';
                    ctx.beginPath();
                    ctx.rect(0, 0, w, h);
                    ctx.moveTo(r, 0);
                    ctx.lineTo(w - r, 0);
                    ctx.quadraticCurveTo(w, 0, w, r);
                    ctx.lineTo(w, h - r);
                    ctx.quadraticCurveTo(w, h, w - r, h);
                    ctx.lineTo(r, h);
                    ctx.quadraticCurveTo(0, h, 0, h - r);
                    ctx.lineTo(0, r);
                    ctx.quadraticCurveTo(0, 0, r, 0);
                    ctx.closePath();
                    ctx.fill('evenodd');
                    ctx.restore();
                }
            }
            // REC / CAM / clock HUD
            if (s.filters.some(f => f.camera)) {
                this._drawCameraHud(ctx, w, h, new Date(), false);
            }
        }

        //---------------------------------------------------------------------
        // The drift preview: one frame loop, only while the tool is open, the window shows and a layer drifts

        _drifts() {
            if (this._screenFilterAnimates()) return true;
            if (!this.view3DSurface() && this._flat.some(n => n && !n.destroyed && n._rrVideoEl)) return true;
            const R = root.ReactorImageLayers, map = this.map();
            if (!R || !map || !Array.isArray(map.rrImageLayers)) return false;
            const is3D = this.is3DView(map);
            return map.rrImageLayers.some(layer => {
                if (!layer || !layer.name || this.session.isHidden(layer)) return false;
                const record = R.normalize(layer);
                return R.scrolls(record) && R.drawn(record, is3D);
            });
        }

        _syncClock() {
            const playtest = !!root.reactor?.playtestManager?.ownsGpu?.();
            const wanted = !!this.panel && !document.hidden && !playtest && this._drifts();
            if (!this._playtestClockBound && typeof root.addEventListener === 'function') {
                this._playtestClockBound = true;
                this._onPlaytestClock = () => this._syncClock();
                root.addEventListener('rr-playtest-state', this._onPlaytestClock);
            }
            this.tilemap()?.app?.setAnimating?.('imageLayers', wanted && !this.view3DSurface() && !this._sf3d);
            if (wanted && this._frame === null) {
                this._clockBase = performance.now() - this.clock * 1000;
                this._frame = requestAnimationFrame(this._tick);
            } else if (!wanted && this._frame !== null) {
                cancelAnimationFrame(this._frame);
                this._frame = null;
            }
            if (!this.panel && this.clock !== 0) {
                // Closed: the layers rest where play starts.
                this.clock = 0;
                this._placeScreen();
                this.tilemap()?.requestRender?.();
            }
        }

        /** One frame of the preview. Whether a layer still scrolls is asked by _syncClock when something changes, not here. */
        _onFrame(now) {
            this._frame = null;
            if (!this.panel || document.hidden || root.reactor?.playtestManager?.ownsGpu?.()) return;
            this.clock = (now - this._clockBase) / 1000;
            if (this._sf2d) {
                const t = this.clock % 600;
                for (const f of (this._sf2d.filters || [])) {
                    if (f?.resources?.rrScreen?.uniforms) f.resources.rrScreen.uniforms.uTime = t;
                }
                if (this._sf2d.cameraSprite) {
                    const dt = new Date();
                    if (dt.getSeconds() !== this._sf2d.cameraSec) {
                        this._sf2d.cameraSec = dt.getSeconds();
                        const ctx = this._sf2d.cameraCanvas?.getContext('2d');
                        if (ctx) this._drawCameraHud(ctx, this._sf2d.cameraCanvas.width, this._sf2d.cameraCanvas.height, dt, true);
                        this._sf2d.cameraSprite.texture?.source?.update?.();
                    }
                }
            }
            for (const node of this._flat) {
                if (node && !node.destroyed && node._rrVideoEl && node._rrVideoSource && node._rrVideoEl.readyState >= 2) {
                    const vt = node._rrVideoEl.currentTime;
                    if (vt !== node._rrVideoTime) {
                        node._rrVideoTime = vt;
                        node._rrVideoSource.update?.();
                    }
                }
            }
            if (this._sf3d) this._paintScreenFilter3D(this.clock);
            const has3DScreen = this._screen.some(e => e.kind === 'image');
            if (has3DScreen) this._placeScreen();
            if (!has3DScreen && !this._sf3d) this.tilemap()?.requestRender?.();
            this._frame = requestAnimationFrame(this._tick);
        }
    }

    root.MapImageLayersManager = MapImageLayersManager;
    if (typeof module !== 'undefined' && module.exports) module.exports = MapImageLayersManager;
})(typeof window !== 'undefined' ? window : globalThis);
