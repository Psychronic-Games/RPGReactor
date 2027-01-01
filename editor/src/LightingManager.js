/**
 * LightingManager - the visual Lighting tool.
 *
 * A toolbar mode with its own side panel: click the map to place point and
 * spot lights, drag them, pull their reach and aim handles, and tune ambient
 * darkness live. The 2D view uses the runtime's ambient tint and additive
 * ground-plane light falloff, with all floor illumination below the props.
 * The 3D view runs the real pooled light compositor.
 *
 * Data lives in the map sidecar through RRMapLights; placing a light is the
 * whole opt-in. Undo is whole-state snapshots, Ctrl+Z / Ctrl+Y while the
 * tool is active.
 */
class LightingManager {
    /** Bumped with every Lighting change; shown at the panel's foot. */
    static BUILD = 'r14 · 2026-09-04';

    constructor(projectController, previewLighting = true) {
        this.previewLighting = previewLighting;
        this.projectController = projectController;
        this.active = false;
        this.selectedId = null;
        this.placing = null;          // 'point' | 'spot' while placement is armed
        this.drag = null;             // { id, mode: 'move'|'reach'|'aim', ... }
        this._listeners = [];
        this._overlay = null;
        this._glowSprites = [];
        this._flatSprites = [];
        this._propGlowGroups = new Map();
        this._markers = null;
        this._panel = null;
        this._raf = null;
        this._frame = 0;
        this._undo = [];
        this._redo = [];
        this._boundMap = null;
        // Counts every change to what the lights resolve to — an edit, an
        // undo, the ambient, another map — so a reader such as the flat prop
        // preview can tell "nothing changed" without resolving them again.
        this.revision = 0;
        this._needsDraw = false;
        this._onKeyDown = event => this._keyDown(event);
    }

    _k(key) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.t(key) : key;
    }

    get tilemapManager() {
        return this.projectController?.tilemapManager || window.reactor?.tilemapManager || null;
    }

    map() {
        return this.tilemapManager?.currentMap || null;
    }

    mapEditor3D() {
        return window.reactor?.mapEditor3D || this.projectController?.mapEditor3D || null;
    }

    tileSize() {
        return this.tilemapManager?.TILE_WIDTH || this.tilemapManager?.TILE_SIZE || 48;
    }

    //-------------------------------------------------------------------------
    // Mode

    setPreviewLighting(enabled) {
        const next = enabled !== false;
        if (this.previewLighting === next) return;
        this.previewLighting = next;
        this._unlitScene = null;
        const ed = this.mapEditor3D();
        if (ed && typeof MapEditor3D !== 'undefined' && MapEditor3D.PROBE_SETTLE_FACES) {
            ed._probeOwed = MapEditor3D.PROBE_SETTLE_FACES;
        }
        this.render();
        this._sync3D();
        this._requestViews();
    }

    setActive(enabled) {
        if (enabled) window.reactor?.claimMapTool?.('lighting');
        if (this.active === !!enabled) return;
        this.active = !!enabled;
        if (this.active) this._activate();
        else { this._deactivate(); window.reactor?.releaseMapTool?.('lighting'); }
        this.syncHistoryButtons();
    }

    toggle() {
        this.setActive(!this.active);
    }

    _activate() {
        const mapEditor = window.reactor?.mapEditor;
        this._resumeMapEditor = !!mapEditor?.enabled;
        mapEditor?.setEnabled?.(false);
        this._boundMap = this.map();
        this._buildPanel();
        this._buildOverlay();
        this._bindPointer();
        this._bind3DPointer();
        document.addEventListener('keydown', this._onKeyDown);
        this.render();
        this._startTicking();
        this._sync3D();
        // Choosing a preset arms placement; opening the tool changes no map data.
        this.armPlacement(null);
        // And a session older than the map's file says so, with the fix.
        this._syncDiskNotice();
    }

    /** The map's sidecar as it exists on disk right now, or null. */
    _diskLights() {
        try {
            const project = this.projectController?.getCurrentProject?.()
                || this.projectController?.currentProject;
            const map = this.map();
            if (!project?.path || !map?.id || typeof require !== 'function') return null;
            const path = require('path');
            const fs = require('fs');
            const file = path.join(project.path, 'data',
                'Map' + String(map.id).padStart(3, '0') + '.r3d.json');
            if (!fs.existsSync(file)) return null;
            const parsed = RRJson.parse(fs.readFileSync(file));
            return {
                lights: Array.isArray(parsed.lights) ? parsed.lights : [],
                lighting: parsed.lighting && typeof parsed.lighting === 'object'
                    ? parsed.lighting : null
            };
        } catch (error) {
            return null;
        }
    }

    /**
     * The cure for the stale-session saga: when the file on disk carries
     * lights this session's map has never loaded, the panel says so and
     * loads them on one click — no restart ritual, no silent zero.
     */
    _syncDiskNotice() {
        if (!this._noticeHost) return;
        this._noticeHost.replaceChildren();
        this._noticeHost.style.display = 'none';
        // Lights changed here since the map was loaded or saved are the author's: with some deleted and not yet
        // saved, the file has more, and loading it would bring the deleted ones back.
        const saved = this.tilemapManager?.savedSidecarState;
        if (saved !== undefined) {
            let before = [];
            try { before = (saved && JSON.parse(saved).lights) || []; } catch (error) { before = []; }
            if (JSON.stringify(before) !== JSON.stringify(this.lights())) return;
        }
        const disk = this._diskLights();
        if (!disk || disk.lights.length <= this.lights().length) return;
        const note = this._el('div', '', this._k('lit.diskNewer'));
        note.style.cssText = 'color:var(--color-text);font-size:11px;line-height:1.45;';
        const button = this._el('button', 'rr-button-primary', this._k('lit.reload'));
        button.type = 'button';
        button.style.cssText = 'padding:5px 8px;font-size:11px;';
        button.addEventListener('click', () => {
            const map = this.map();
            const fresh = this._diskLights();
            if (!map || !fresh) return;
            this.pushUndo();
            const sidecar = map.reactor3d || (map.reactor3d = { version: 1 });
            sidecar.lights = fresh.lights;
            if (fresh.lighting) sidecar.lighting = fresh.lighting;
            this.selectedId = null;
            this._changed();
            this._syncDiskNotice();
        });
        this._noticeHost.append(note, button);
        this._noticeHost.style.display = 'flex';
    }

    _deactivate() {
        this._cancelChipDrag?.();
        this.armPlacement(null);
        this.drag = null;
        this._unbindPointer();
        this._unbind3DPointer();
        document.removeEventListener('keydown', this._onKeyDown);
        this._overlay?.markers.clear();
        if (this._ghost) this._ghost.visible = false;
        this._destroyPanel();
        this._clear3D();
        const mapEditor = window.reactor?.mapEditor;
        if (mapEditor && this._resumeMapEditor) {
            mapEditor.setEnabled(true);
            mapEditor.setupMapInteraction?.();
        }
        this.render();
    }

    //-------------------------------------------------------------------------
    // Undo

    pushUndo(snapshot = null) {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return;
        // Any other step ends an ambient gesture: its starting state would be out of date.
        this._ambientBefore = null;
        this._undo.push(snapshot || RRMapLights.snapshot(map));
        if (this._undo.length > 100) this._undo.shift();
        this._redo = [];
        this.syncHistoryButtons();
    }

    /** Before a press that may change a light: its undo step, and what _dropIdleUndo needs to take it back. */
    _holdUndo() {
        const redo = this._redo;
        this.pushUndo();
        return this._undo.length ? { entry: this._undo[this._undo.length - 1], depth: this._undo.length, redo } : null;
    }

    /** On release: a step held by a press that changed nothing (a click that only selected) comes off again. */
    _dropIdleUndo(hold) {
        const map = this.map();
        if (!hold || !map || typeof RRMapLights === 'undefined') return false;
        // An undo during the drag already took the step.
        if (this._undo.length !== hold.depth || this._undo[hold.depth - 1] !== hold.entry) return false;
        if (hold.entry !== RRMapLights.snapshot(map)) return false;
        this._undo.pop();
        this._redo = hold.redo;
        this.syncHistoryButtons();
        return true;
    }

    // Ctrl+Z / Ctrl+Y and the toolbar's Undo and Redo reach these through UIManager while the tool is up.
    undo() {
        this._timeTravel(this._undo, this._redo);
    }

    redo() {
        this._timeTravel(this._redo, this._undo);
    }

    canUndo() { return this._undo.length > 0; }
    canRedo() { return this._redo.length > 0; }

    syncHistoryButtons() {
        const reactor = typeof window !== 'undefined' ? window.reactor : null, ui = reactor?.uiManager;
        if (!ui?.updateUndoRedoButtons) return;
        if (this.active) ui.updateUndoRedoButtons(this.canUndo(), this.canRedo());
        else { const map = reactor.mapEditor; ui.updateUndoRedoButtons(!!map?.canUndo?.(), !!map?.canRedo?.()); }
    }

    _timeTravel(from, to) {
        const map = this.map();
        if (!map || !from.length || typeof RRMapLights === 'undefined') return;
        // A drag in progress ends here, or it would keep moving the restored light.
        this.drag = null;
        this._end3DDrag();
        this._ambientBefore = null;
        // A rename also rewrote the map's event commands that named the light: the step carries the pair of ids,
        // and going back (or forward again) rewrites them the other way.
        const renamed = this._renamedIn(from[from.length - 1]);
        to.push(renamed ? this._withRename(RRMapLights.snapshot(map), renamed[1], renamed[0]) : RRMapLights.snapshot(map));
        RRMapLights.restore(map, from.pop());
        if (renamed && RRMapLights.renameInCommands(map, renamed[0], renamed[1])) this._eventCommandsChanged();
        if (this.selectedId && !RRMapLights.get(map, this.selectedId)) this.selectedId = null;
        this._changed();
        this.syncHistoryButtons();
    }

    /** An undo entry that, when restored, rewrites the event commands naming light `from` to name `to`. */
    _withRename(snapshot, from, to) {
        try { return JSON.stringify(Object.assign(JSON.parse(snapshot), { commands: [from, to] })); } catch (error) { return snapshot; }
    }

    _renamedIn(snapshot) {
        // (Looked for before parsing: every other step is a plain snapshot.)
        if (typeof snapshot !== 'string' || snapshot.indexOf('"commands":[') < 0) return null;
        try { const pair = JSON.parse(snapshot).commands; return Array.isArray(pair) && pair.length === 2 ? pair : null; } catch (error) { return null; }
    }

    /** The map's events were rewritten under an open event list: it is drawn again. */
    _eventCommandsChanged() {
        const manager = typeof window !== 'undefined' ? window.reactor?.eventManager : null;
        if (manager?.currentMap === this.map()) manager.renderEvents?.();
    }

    //-------------------------------------------------------------------------
    // Editing

    lights() {
        const map = this.map();
        return map && typeof RRMapLights !== 'undefined' ? RRMapLights.list(map) : [];
    }

    selected() {
        const map = this.map();
        return map && this.selectedId && typeof RRMapLights !== 'undefined'
            ? RRMapLights.get(map, this.selectedId) : null;
    }

    /**
     * The tray's light flavours. A preset is a whole personality — colour,
     * reach, flicker, pulse — so a dropped Candle already flickers.
     */
    /**
     * The tray. Every preset hangs at a height: a light in the floor plane
     * pools brightest right under itself and can only shade the floor with a
     * streak along it, while a lamp a tile or two up lights a room the way
     * a lamp does and throws what stands in it onto the floor.
     */
    /** The shared preset table, each chip named in the current locale. */
    _presets() {
        const table = typeof RRMapLights !== 'undefined' && RRMapLights.PRESETS ? RRMapLights.PRESETS : [];
        return table.map(preset => ({
            key: preset.key,
            label: this._k(preset.labelKey),
            template: RRMapLights.presetTemplate(preset.key)
        }));
    }

    armPlacement(preset) {
        if (!preset) {
            this.placing = null;
            this._placingTemplate = null;
            this._armedKey = null;
        } else if (typeof preset === 'string') {
            this.placing = preset === 'spot' ? 'spot' : preset === 'beam' ? 'beam' : 'point';
            this._placingTemplate = null;
            this._armedKey = this.placing;
        } else {
            this.placing = preset.type === 'spot' ? 'spot' : preset.type === 'beam' ? 'beam' : 'point';
            this._placingTemplate = preset;
            this._armedKey = preset.key || this.placing;
        }
        this._syncAddButtons();
    }

    place(preset, x, y) {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return null;
        const template = typeof preset === 'string'
            ? { type: preset, color: preset === 'spot' ? '#fff2cc' : preset === 'beam' ? '#ff2a2a' : '#ffcf7d' }
            : Object.assign({}, preset);
        this.pushUndo();
        window.RRAchievements?.earn('PLACE_LIGHT');
        const at = {
            x: Math.round(x * 100) / 100,
            y: Math.round(y * 100) / 100
        };
        if (Array.isArray(template.compound)) {
            const name = this._presets().find(p => p.key === template.key)?.label || this._k('lit.preset.compound');
            const first = RRMapLights.createCompound(map, template.compound, at.x, at.y, name, template.key || 'compound');
            this.selectedId = first?.id || null;
            this._activeGroup = 'components';
            this._changed();
            return first;
        }
        const light = RRMapLights.add(map, Object.assign(template, at));
        this.selectedId = light ? light.id : null;
        this._changed();
        return light;
    }

    /** Client coordinates to fractional map tiles, whichever view is on top. */
    _tileFromClient(clientX, clientY) {
        const map = this.map();
        const hit = document.elementFromPoint(clientX, clientY);
        if (!map || !hit || this._panel?.contains(hit)) return null;
        const m3d = this.mapEditor3D();
        let at;
        if (m3d?.isEnabled?.() && m3d.groundPointAt) {
            const surface = m3d.inputSurface || m3d.canvas;
            if (!surface?.contains(hit) && !m3d.canvas?.contains(hit)) return null;
            // A light stands a whole tile south of its position in the 3D world (`_lightWorld`).
            at = m3d.groundPointAt(clientX, clientY, 1);
        } else {
            const app = this.tilemapManager?.app;
            const canvas = app && (app.canvas || app.view);
            const container = this.tilemapManager?.container;
            if (!canvas || !container || !canvas.contains(hit)) return null;
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            const global = new PIXI.Point(
                (clientX - rect.left) * (canvas.width / rect.width),
                (clientY - rect.top) * (canvas.height / rect.height));
            const local = container.worldTransform.applyInverse(global);
            at = { x: local.x / this.tileSize(), y: local.y / this.tileSize() };
        }
        return at && at.x >= 0 && at.y >= 0 && at.x < map.width && at.y < map.height ? at : null;
    }

    /** Show a placement preview only over exposed map content. */
    _ghostFromClient(clientX, clientY) {
        const at = this._tileFromClient(clientX, clientY);
        if (!at) {
            if (this._ghost) this._ghost.visible = false;
            if (this._ring3d) this._ring3d.visible = false;
            this._requestViews();
            return;
        }
        const m3d = this.mapEditor3D();
        // Not from _showRingAt itself: the 3D view calls that on every frame it
        // draws (feed3D), and a request from there would keep it drawing forever.
        if (m3d?.isEnabled?.() && m3d.mapScene) { this._showRingAt(m3d.mapScene, at); m3d.requestRender?.(); }
        else this._moveGhost(at);
    }

    updateSelected(patch) {
        const map = this.map();
        if (!map || !this.selectedId || typeof RRMapLights === 'undefined') return;
        RRMapLights.update(map, this.selectedId, patch);
        this._changed();
    }

    removeSelected() {
        const map = this.map();
        if (!map || !this.selectedId || typeof RRMapLights === 'undefined') return;
        this.pushUndo();
        RRMapLights.removeFixture(map, this.selectedId);
        this.selectedId = null;
        this._changed();
    }

    duplicateSelected() {
        const map = this.map();
        if (!map || !this.selectedId || typeof RRMapLights === 'undefined') return;
        this.pushUndo();
        const copy = RRMapLights.duplicateFixture(map, this.selectedId);
        if (copy) this.selectedId = copy.id;
        this._changed();
    }

    select(id) {
        this.selectedId = id || null;
        this.render();
        this._syncPanel();
        this._sync3D();
    }

    _changed() {
        this.render();
        this._syncPanel();
        this._sync3D();
    }

    //-------------------------------------------------------------------------
    // Frame resolution (mirrors the runtime's nativeLights, with the editor's
    // own event lookup so attached lights preview on their carriers)

    resolvedLights(frame) {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return [];
        const out = [];
        const authored = RRMapLights.list(map);
        for (let i = 0; i < authored.length; i++) {
            const light = RRMapLights.normalize(authored[i], 'light' + (i + 1));
            if (!light.on) continue;
            let x = light.x;
            let y = light.y;
            if (light.attach) {
                // Event carriers preview on their event; a player-attached
                // light has no carrier in the editor and must not land on
                // tile 0,0 - it stays listed in the panel instead.
                if (!light.attach.event) continue;
                const event = (map.events || [])[light.attach.event];
                if (!event) continue;
                const base = this._carrierBase(light);
                x += base.x;
                y += base.y;
            }
            const baseRadius = light.pulse ? light.radius : undefined;
            const maxRadius = light.pulse ? light.radius * Math.max(1, light.pulse.max || 1) * (1 + (light.flicker ? light.flicker * 0.06 : 0)) : undefined;
            let radius = light.radius;
            let intensity = light.intensity;
            if (light.pulse) {
                const t = (frame % light.pulse.period) / light.pulse.period;
                radius *= light.pulse.min
                    + (light.pulse.max - light.pulse.min) * (0.5 - 0.5 * Math.cos(t * Math.PI * 2));
            }
            const priorityRadius = radius;
            const priorityIntensity = intensity;
            if (light.flicker) {
                const seed = i * 13.7;
                const jitter = Math.sin(frame * 0.31 + seed) * Math.sin(frame * 0.127 + seed * 1.7);
                intensity *= 1 - light.flicker * (0.25 + 0.25 * jitter);
                radius *= 1 - light.flicker * 0.06 * jitter;
            }
            out.push({
                id: light.id, type: light.type, x, y, height: light.height,
                radius, intensity, angle: light.angle, width: light.width, yaw: light.yaw, pitch: light.pitch,
                priorityRadius, priorityIntensity, baseRadius, maxRadius,
                colour: this._colourNumber(light.color), occlude: light.occlude,
                shadow: light.shadow,
                animated: !!(light.pulse || light.flicker),
                attached: !!light.attach,
                daylight: light.daylight
            });
        }
        return out;
    }

    _colourNumber(color) {
        return typeof Reactor3D !== 'undefined' && Reactor3D.parseColour
            ? Reactor3D.parseColour(color)
            : parseInt(String(color || '#ffffff').replace('#', ''), 16) || 0xffffff;
    }

    ambient() {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return { ambient: 0.25, ambientColour: '#ffffff' };
        const held = RRMapLights.ambient(map);
        // A map the game draws unlit (no lights, nothing turning lighting on, no ambient set) is fully lit there: the
        // panel and the view show that, not the 25% the runtime gives a lit map. Placing a light or setting the
        // ambient makes it a lit map, with the runtime's defaults.
        const lighting = map.reactor3d && map.reactor3d.lighting;
        const stored = !!(lighting && lighting.ambient !== undefined);
        const modelLights = typeof Reactor3D !== 'undefined' && Array.isArray(Reactor3D._editorEffectLights) ? Reactor3D._editorEffectLights.length : 0;
        if (!stored && !this.lit(map, modelLights, false, false)) return Object.assign({}, held, { ambient: 1 });
        return held;
    }

    /**
     * Whether the game lights this map, by the runtime's rule
     * (`Reactor3D.mapLightingChoice`, then the note or a placed model's light,
     * `modelLights` being how many the caller resolved), or this tool is open
     * and shows the darkness its panel sets. `threeD` reads the note as the
     * 3D view does (`<3d lights>` only). An unlit map is drawn fully lit.
     * `countOpen` false asks only what the game does, the open tool aside.
     */
    lit(map = this.map(), modelLights = 0, threeD = false, countOpen = true) {
        if (!map || typeof Reactor3D === 'undefined' || (countOpen && this.previewLighting === false)) return false;
        const open = countOpen && this.active;
        if (!Reactor3D.mapLightingChoice) return open || modelLights > 0 || this.lights().length > 0;
        const said = Reactor3D.mapLightingChoice(map);
        if (said !== null) return said;
        if (open || modelLights > 0) return true;
        const meta = Reactor3D.mapMeta(map);
        return !!(meta && (meta['3d lights'] || (!threeD && meta.lighting)));
    }

    //-------------------------------------------------------------------------
    // 2D overlay

    _lightTexture(kind) {
        if (typeof Reactor3D === 'undefined' || typeof PIXI === 'undefined') return null;
        const textures = this._lightTextures || (this._lightTextures = new Map());
        if (textures.has(kind)) return textures.get(kind);
        const size = 1024, canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d'), image = context.createImageData(size, size);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const u = (x + 0.5) / size, v = (y + 0.5) / size;
            const along = 1 - v;
            let alpha;
            if (kind === 'round') {
                alpha = Math.pow(Math.max(0, 1 - Math.hypot(u * 2 - 1, v * 2 - 1)), 2);
            } else {
                const across = Math.abs(u * 2 - 1) / (kind === 'cone' ? Math.max(along, 1 / size) : 1);
                const rim = across >= 1 ? 0 : Math.pow(0.5 * (1 + Math.cos(across * Math.PI)), 2);
                // A continuous beam core avoids the old hard shoulder at 35%.
                const core = kind === 'beam' ? Math.min(1, rim + 0.35 * Math.exp(-Math.pow(across / 0.3, 4))) : rim;
                alpha = core * (kind === 'beam' ? Math.sqrt(v) : v * v);
            }
            // Stable sub-level dithering breaks quantization rings. This runs
            // once per shape, never per light or animation frame.
            let hash = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
            hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
            const noise = ((hash ^ (hash >>> 16)) >>> 0) / 4294967296 - 0.5;
            const at = (y * size + x) * 4;
            image.data[at] = image.data[at + 1] = image.data[at + 2] = 255;
            image.data[at + 3] = alpha > 0 ? Math.max(0, Math.min(255, Math.round(alpha * 255 + noise))) : 0;
        }
        context.putImageData(image, 0, 0);
        const texture = PIXI.Texture.from(canvas);
        // The editor's pixel-art default is nearest; light gradients need
        // interpolation even while tiles and model art keep their own filter.
        texture.source.scaleMode = 'linear';
        textures.set(kind, texture);
        return texture;
    }

    _buildOverlay() {
        const container = this.tilemapManager?.container;
        const map = this.map();
        if (!container || !map || typeof PIXI === 'undefined') return;
        if (this._overlay?.root.parent === container) return;
        this._destroyOverlay();
        const overlay = new PIXI.Container();
        overlay.label = 'lighting-overlay';
        overlay.eventMode = 'none';
        const darkness = new PIXI.Sprite(PIXI.Texture.WHITE);
        darkness.blendMode = 'multiply';
        const glow = new PIXI.Container();
        const markers = new PIXI.Graphics();
        overlay.addChild(darkness);
        overlay.addChild(glow);
        overlay.addChild(markers);
        container.addChild(overlay);
        this._overlay = {
            root: overlay,
            darkness,
            glow,
            markers,
            lightMapStage: null,
            lightMapAmbient: null,
            lightMapLights: null,
            lightMapSprites: [],
            lightMapTexture: null,
            lightMapW: 0,
            lightMapH: 0
        };
        this._glowSprites = [];
        this._flatSprites = [];
    }

    _destroyOverlay() {
        if (!this._overlay) return;
        for (const sprite of this._glowSprites) {
            if (!sprite.destroyed) sprite.destroy({ texture: false, textureSource: false });
        }
        for (const group of this._propGlowGroups.values()) {
            if (!group.destroyed) group.destroy({ children: true, texture: false, textureSource: false });
        }
        this._propGlowGroups.clear();
        const darkness = this._overlay.darkness;
        if (darkness && !darkness.destroyed && typeof PIXI !== 'undefined' && darkness.texture !== PIXI.Texture.WHITE) {
            darkness.texture = PIXI.Texture.WHITE;
        }
        if (this._overlay.lightMapStage) {
            if (!this._overlay.lightMapStage.destroyed) {
                this._overlay.lightMapStage.destroy({ children: true, texture: false, textureSource: false });
            }
            this._overlay.lightMapStage = null;
        }
        if (this._overlay.lightMapTexture) {
            this._overlay.lightMapTexture.destroy(true);
            this._overlay.lightMapTexture = null;
        }
        if (!darkness.destroyed && darkness.parent !== this._overlay.root) darkness.destroy();
        const root = this._overlay.root;
        if (root.parent) root.parent.removeChild(root);
        if (!root.destroyed) root.destroy({ children: true, texture: false, textureSource: false });
        this._overlay = null;
        this._glowSprites = [];
        this._flatSprites = [];
        this._ghost = null;
    }

    /** Carried glows sit immediately behind their emitter in the flat depth
     * order. A foreground prop then covers both, using ordinary alpha drawing. */
    _glowParent(light, state, props) {
        const source = props?._sprites.get(light.sourcePropId) || (light.shadow ? props?.container : null);
        const groupId = light.sourcePropId ?? '$floor';
        if (!source?.parent) return state.glow;
        let group = this._propGlowGroups.get(groupId);
        if (!group || group.destroyed) {
            group = new PIXI.Container();
            group.__livePropLight = true;
            group.eventMode = 'none';
            this._propGlowGroups.set(groupId, group);
        }
        const parent = source.parent;
        const index = parent.getChildIndex(source);
        if (group.parent !== parent) parent.addChildAt(group, index);
        else if (parent.getChildIndex(group) !== index - 1) {
            parent.setChildIndex(group, index - (parent.getChildIndex(group) < index ? 1 : 0));
        }
        return group;
    }

    /**
     * Something the lights show changed: count it, and draw it in both views.
     * Every edit — the panel, a drag, undo, the ambient, another tool's call —
     * comes through here; the frame loop draws with `_draw` alone.
     */
    render(frame = this._frame) {
        this.revision = (this.revision || 0) + 1;
        this._draw(frame);
        this.mapEditor3D()?.requestRender?.();
    }

    /** Ask both map views for a frame: the flat one draws on demand, the 3D one on request. */
    _requestViews() {
        this.tilemapManager?.app?.requestRender?.();
        this.mapEditor3D()?.requestRender?.();
    }

    /**
     * Whether any placed light on this map flickers or pulses. Resolved once
     * per change (`revision`, or the map's list replaced) rather than on
     * every frame that asks.
     */
    hasAnimatedLights() {
        const map = this.map();
        const list = map?.reactor3d?.lights;
        if (!Array.isArray(list) || !list.length) return false;
        const seen = this._animatedSeen || (this._animatedSeen = {});
        if (seen.revision !== this.revision || seen.map !== map || seen.list !== list || seen.length !== list.length) {
            seen.revision = this.revision;
            seen.map = map;
            seen.list = list;
            seen.length = list.length;
            seen.value = this.resolvedLights(0).some(light => light.animated);
        }
        return seen.value;
    }

    /** Draw the darkness, the lights and the markers for this frame. */
    _draw(frame = this._frame) {
        const state = this._overlay;
        const map = this.map();
        // The runtime arrives one file at a time; a frame drawn between the
        // core and its extensions has no lighting to read yet.
        if (!state || !map || typeof Reactor3D === 'undefined' || !Reactor3D.extensionsLoaded?.()) return;
        const tw = this.tileSize();

        const ambient = this.ambient();
        const ambientTint = Reactor3D.flatAmbientTint({
            intensity: ambient.ambient, colour: this._colourNumber(ambient.ambientColour)
        });
        const mapW = map.width * tw;
        const mapH = map.height * tw;
        state.darkness.tint = ambientTint;
        state.darkness.width = mapW;
        state.darkness.height = mapH;
        const props = this.projectController?.modelPropsManager;
        const lights = this.resolvedLights(frame).concat(props?.preview2D?.lights || []);
        const enabled = this.lit(map, lights.length);
        state.darkness.visible = state.glow.visible = !!enabled;
        // Ambient stays below floor glows. Live model textures apply ambient
        // and surface lights themselves; the manager tints placeholders only
        // so the retained models are not dimmed a second time.
        const propLayer = props?.container;
        const mapLayer = propLayer?.parent;
        if (mapLayer) {
            const floor = this._propGlowGroups.get('$floor');
            const index = mapLayer.getChildIndex(floor?.parent === mapLayer ? floor : propLayer);
            if (state.darkness.parent !== mapLayer) mapLayer.addChildAt(state.darkness, index);
            else if (mapLayer.getChildIndex(state.darkness) !== index - 1) {
                mapLayer.setChildIndex(state.darkness, index - (mapLayer.getChildIndex(state.darkness) < index ? 1 : 0));
            }
            props.setAmbientTint(enabled ? ambientTint : 0xffffff);
        }
        for (const [id, group] of this._propGlowGroups) {
            if (id !== '$floor' && !props?._sprites.has(id)) {
                if (!group.destroyed) group.destroy({ children: false });
                this._propGlowGroups.delete(id);
            }
        }
        // Props/event layers may finish loading after the overlay was built.
        const parent = state.root.parent;
        if (parent && parent.children[parent.children.length - 1] !== state.root) parent.setChildIndex(state.root, parent.children.length - 1);
        // A 2D map's lights are drawn as its game draws them (`syncReactorFlatLights`): a round, cone or beam
        // light in the multiply lightmap (so darkness 0 still reveals the floor under lights) plus subtle
        // additive haze on top. The ground field below is the flat view of a 3D map.
        const flat = !Reactor3D.isMap3D?.(map);
        const renderer = this.tilemapManager?.app?.renderer || null;
        const glLost = !!(renderer && renderer.gl && renderer.gl.isContextLost && renderer.gl.isContextLost());
        const canLightMap = flat && !!enabled && ambientTint !== 0xffffff && !!renderer && !glLost
            && typeof PIXI !== 'undefined' && !!PIXI.RenderTexture && typeof PIXI.RenderTexture.create === 'function';
        const ambIntensity = Math.max(0, Math.min(1, Number(ambient.ambient) || 0));
        const hazeScale = canLightMap ? (0.25 + 0.75 * ambIntensity) : 1;
        let used = 0, usedFlat = 0;
        for (const light of lights) {
            if (flat) {
                let sprite = this._flatSprites[usedFlat];
                if (!sprite || sprite.destroyed) {
                    sprite = new PIXI.Sprite();
                    sprite.blendMode = 'add';
                    this._flatSprites[usedFlat] = sprite;
                }
                if (sprite.parent !== state.glow) state.glow.addChild(sprite);
                if (canLightMap) this._placeFlatLightMap(state, usedFlat, light, tw);
                this._placeFlatLight(sprite, light, tw);
                sprite.alpha *= hazeScale; sprite.visible = !!enabled;
                usedFlat++;
                continue;
            }
            const bounds = FlatLightField2D.bounds(light, map);
            if (!bounds) continue;
            const shadow = light.shadow && props?.preview2D?.shadows?.states.get(light.id);
            let sprite = this._glowSprites[used];
            if (!sprite || sprite.destroyed) {
                sprite = new FlatShadowLight2D(PIXI.Texture.WHITE);
                sprite.blendMode = 'add';
                this._glowSprites[used] = sprite;
            }
            // All floor illumination shares one depth plane. Interleaving
            // whole light fans between props made overlaps depend on sort order.
            const glowParent = this._glowParent({ shadow: true }, state, props);
            if (sprite.parent !== glowParent) glowParent.addChild(sprite);
            sprite.visible = !!enabled;
            sprite.tint = light.colour;
            sprite.alpha = Reactor3D.flatLightOpacity(light);
            sprite.syncLight(light, bounds, shadow, tw);
            used++;
        }
        for (let i = used; i < this._glowSprites.length; i++) this._glowSprites[i].visible = false;
        for (let i = usedFlat; i < this._flatSprites.length; i++) this._flatSprites[i].visible = false;
        if (state.lightMapSprites) {
            for (let i = usedFlat; i < state.lightMapSprites.length; i++) state.lightMapSprites[i].visible = false;
        }
        if (canLightMap && usedFlat > 0 && state.lightMapStage) {
            const scale = Math.min(0.5, 2048 / Math.max(mapW, mapH, 1));
            const rw = Math.max(1, Math.ceil(mapW * scale));
            const rh = Math.max(1, Math.ceil(mapH * scale));
            if (!state.lightMapTexture || state.lightMapW !== rw || state.lightMapH !== rh) {
                if (state.lightMapTexture) state.lightMapTexture.destroy(true);
                state.lightMapTexture = PIXI.RenderTexture.create({ width: rw, height: rh, resolution: 1 });
                state.lightMapW = rw;
                state.lightMapH = rh;
            }
            state.lightMapStage.scale.set(rw / Math.max(1, mapW), rh / Math.max(1, mapH));
            state.lightMapAmbient.width = mapW;
            state.lightMapAmbient.height = mapH;
            state.lightMapAmbient.tint = ambientTint;
            renderer.render({ container: state.lightMapStage, target: state.lightMapTexture, clear: true });
            if (state.darkness.texture !== state.lightMapTexture) state.darkness.texture = state.lightMapTexture;
            state.darkness.tint = 0xffffff;
            state.darkness.width = mapW;
            state.darkness.height = mapH;
        } else {
            if (typeof PIXI !== 'undefined' && state.darkness.texture !== PIXI.Texture.WHITE) {
                state.darkness.texture = PIXI.Texture.WHITE;
            }
            state.darkness.tint = ambientTint;
            state.darkness.width = mapW;
            state.darkness.height = mapH;
        }

        state.markers.clear();
        if (this.active) this._renderMarkers(state.markers, tw);
        this.tilemapManager?.app?.requestRender?.();
    }

    _placeFlatLightMap(state, index, light, tw) {
        if (!state.lightMapStage) {
            state.lightMapStage = new PIXI.Container();
            state.lightMapAmbient = new PIXI.Sprite(PIXI.Texture.WHITE);
            state.lightMapLights = new PIXI.Container();
            state.lightMapStage.addChild(state.lightMapAmbient);
            state.lightMapStage.addChild(state.lightMapLights);
        }
        let lmSprite = state.lightMapSprites[index];
        if (!lmSprite || lmSprite.destroyed) {
            lmSprite = new PIXI.Sprite();
            lmSprite.blendMode = 'add';
            state.lightMapLights.addChild(lmSprite);
            state.lightMapSprites[index] = lmSprite;
        }
        this._placeFlatLight(lmSprite, light, tw);
        lmSprite.alpha = Math.max(0, Math.min(1, Number(light.intensity ?? 1)));
        lmSprite.visible = true;
    }

    /**
     * One light as the game's flat renderer places it, `yaw` as the map file holds it (clockwise from south):
     * the same sizes, anchor and turn as `Spriteset_Map.syncReactorFlatLights`.
     */
    _placeFlatLight(sprite, light, tw) {
        const beam = light.type === 'beam', spot = light.type === 'spot' || beam;
        const reach = Math.max(1, (light.radius || 0) * tw);
        sprite.texture = this._lightTexture(beam ? 'beam' : spot ? 'cone' : 'round');
        if (spot) {
            sprite.anchor.set(0.5, 1);
            const spread = ((light.angle || RRMapLights.DEFAULT_CONE_ANGLE) * Math.PI) / 360;
            const width = light.width === undefined ? RRMapLights.DEFAULT_BEAM_WIDTH : light.width;
            sprite.width = Math.max(2, beam ? width * tw : 2 * Math.tan(spread) * reach);
            sprite.height = Math.max(2, reach);
            sprite.rotation = Math.PI + ((light.yaw || 0) * Math.PI) / 180;
        } else {
            sprite.anchor.set(0.5, 0.5);
            sprite.rotation = 0;
            sprite.width = sprite.height = Math.max(2, reach * 2);
        }
        sprite.position.set(light.x * tw, (light.y - (light.height || 0)) * tw);
        sprite.tint = light.colour !== undefined ? light.colour : 0xffffff;
        sprite.alpha = Reactor3D.flatLightOpacity(light);
    }

    /** Handles: a dot per light, reach and aim handles on the selection. */
    _renderMarkers(g, tw) {
        g.clear();
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return;
        // Markers hold their screen size whatever the zoom: shrunk with the
        // map they became four-pixel dots nobody could see or hit.
        const zoom = Math.max(0.05, this._viewScale());
        const current = this.selected();
        for (const raw of RRMapLights.list(map)) {
            const light = RRMapLights.normalize(raw, raw.id || 'light');
            const at = this._lightAnchor(light);
            if (!at) continue;
            const selected = light.id === this.selectedId || (light.compoundId && light.compoundId === current?.compoundId);
            const colour = this._colourNumber(light.color);
            const x = at.x * tw, y = at.y * tw;
            g.circle(x, y, (selected ? 9 : 7) / zoom)
                .fill({ color: light.on ? colour : 0x555555, alpha: 0.95 })
                .stroke({ width: 2, color: selected ? 0xffffff : 0x000000, alpha: 0.9 });
            if (light.id !== this.selectedId) continue;
            if (light.type === 'spot' || light.type === 'beam') {
                const aim = this._aimPoint(light, at);
                const spread = (light.angle * Math.PI) / 360;
                const yaw = -(light.yaw * Math.PI) / 180;
                const dir = side => ({
                    x: x + Math.sin(yaw + side * spread) * light.radius * tw,
                    y: y + Math.cos(yaw + side * spread) * light.radius * tw
                });
                if (light.type === 'beam') {
                    g.moveTo(x, y).lineTo(aim.x * tw, aim.y * tw)
                        .stroke({ width: 3 / zoom, color: colour, alpha: 0.85 });
                } else {
                    const left = dir(-1), right = dir(1);
                    g.moveTo(x, y).lineTo(left.x, left.y)
                        .moveTo(x, y).lineTo(right.x, right.y)
                        .stroke({ width: 1.5 / zoom, color: 0xffffff, alpha: 0.55 });
                }
                g.circle(aim.x * tw, aim.y * tw, 8 / zoom)
                    .fill({ color: 0xffffff, alpha: 0.9 })
                    .stroke({ width: 2 / zoom, color: 0x000000, alpha: 0.9 });
            } else {
                g.circle(x, y, light.radius * tw)
                    .stroke({ width: 1.5 / zoom, color: 0xffffff, alpha: 0.5 });
                const reach = this._reachPoint(light, at);
                g.circle(reach.x * tw, reach.y * tw, 8 / zoom)
                    .fill({ color: 0xffffff, alpha: 0.9 })
                    .stroke({ width: 2 / zoom, color: 0x000000, alpha: 0.9 });
            }
        }
    }

    /** Where a light's handle sits, in tiles - its carrier plus offset. */
    _lightAnchor(light) {
        if (light.attach) {
            // No carrier in the editor (the player, a missing event): the
            // light draws nowhere, so it must not be clickable anywhere.
            // Its row in the panel list stays the way to select it.
            if (!light.attach.event) return null;
            const event = (this.map()?.events || [])[light.attach.event];
            if (!event) return null;
            const base = this._carrierBase(light);
            return { x: light.x + base.x, y: light.y + base.y };
        }
        return { x: light.x, y: light.y };
    }

    _reachPoint(light, at) {
        return { x: at.x + light.radius, y: at.y };
    }

    /**
     * Where the cone points, in map tiles. The glow, the game's flat sprite
     * and the 3D cone all aim at (sin -yaw, cos -yaw): yaw turns the light
     * clockwise on screen from south. The handle used to turn the other way,
     * so a cone drawn to the left lit the right.
     */
    _aimPoint(light, at) {
        const yaw = -(light.yaw * Math.PI) / 180;
        return { x: at.x + Math.sin(yaw) * light.radius, y: at.y + Math.cos(yaw) * light.radius };
    }

    //-------------------------------------------------------------------------
    // 2D pointer

    _bindPointer() {
        const container = this.tilemapManager?.container;
        if (!container || this._listeners.length) return;
        const on = (type, handler) => {
            container.on(type, handler);
            this._listeners.push([container, type, handler]);
        };
        on('pointerdown', event => this._pointerDown(event, container));
        on('pointermove', event => this._pointerMove(event, container));
        on('pointerup', () => this._pointerUp());
        on('pointerupoutside', () => this._pointerUp());
    }

    _unbindPointer() {
        for (const [container, type, handler] of this._listeners) container.off(type, handler);
        this._listeners = [];
    }

    //-------------------------------------------------------------------------
    // 3D-view pointer: a 3D-authored map opens in the 3D view, so placement
    // has to land there too. Capture phase on the 3D input surface, consuming
    // only what belongs to the tool — orbiting, painting and prop picking
    // keep working underneath.

    _surface3D() {
        const m3d = this.mapEditor3D();
        if (!m3d || !m3d.isEnabled || !m3d.isEnabled()) return null;
        return m3d.inputSurface || m3d.canvas || null;
    }

    _bind3DPointer() {
        const surface = this._surface3D();
        this._bound3D = surface;
        if (!surface) return;
        this._on3DDown = event => this._pointer3DDown(event);
        surface.addEventListener('pointerdown', this._on3DDown, true);
        // While placing, the ring rides the cursor across the 3D ground —
        // the "you are here" the flat ghost provides in 2D.
        this._on3DHover = event => {
            if (this.placing) {
                this._ghostFromClient(event.clientX, event.clientY);
                return;
            }
            if (this._drag3d) return;
            const m3d = this.mapEditor3D();
            if (!m3d?.canvas) return;
            const gizmo = this._pickGizmo3D(event.clientX, event.clientY);
            if (this._rings3d && typeof RRPoseRings3D !== 'undefined') RRPoseRings3D.emphasize(this._rings3d, gizmo?.kind === 'ring' ? gizmo.grab.axis : null, false);
            if (this._arrows3d && typeof RRAxisArrows3D !== 'undefined') RRAxisArrows3D.emphasize(this._arrows3d, gizmo?.kind === 'arrow' ? gizmo.grab.axis : null, false);
            if (gizmo) { m3d.canvas.style.cursor = 'grab'; return; }
            const hit = this._lightAt3DClient(event.clientX, event.clientY);
            m3d.canvas.style.cursor = hit ? 'grab' : 'default';
        };
        surface.addEventListener('pointermove', this._on3DHover, true);
    }

    _unbind3DPointer() {
        if (this._bound3D && this._on3DDown) {
            this._bound3D.removeEventListener('pointerdown', this._on3DDown, true);
            this._bound3D.removeEventListener('pointermove', this._on3DHover, true);
        }
        this._bound3D = null;
        this._on3DDown = null;
        this._on3DHover = null;
        this._end3DDrag();
    }

    /** Pick a light in 3D by screen-space distance to its 3D source marker so a wide glow never traps camera orbit. */
    _lightAt3DClient(clientX, clientY, radiusPx = 18) {
        const map = this.map();
        const m3d = this.mapEditor3D();
        if (!map || !m3d?.camera || !m3d?.canvas || typeof RRMapLights === 'undefined' || typeof THREE === 'undefined') return null;
        const rect = m3d.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const eye = m3d.camera.position;
        const v = new THREE.Vector3();
        let best = null, bestScore = Infinity;
        for (const raw of RRMapLights.list(map)) {
            const light = RRMapLights.normalize(raw, raw.id);
            const anchor = this._lightAnchor(light);
            if (!anchor) continue;
            const world = this._lightWorld(anchor, light.height);
            v.set(world.x, world.y, world.z);
            const dist = v.distanceTo(eye);
            v.project(m3d.camera);
            if (v.z < -1 || v.z > 1) continue;
            const px = rect.left + (v.x + 1) * 0.5 * rect.width;
            const py = rect.top + (1 - v.y) * 0.5 * rect.height;
            const d = Math.hypot(px - clientX, py - clientY);
            if (d <= radiusPx && (d < bestScore || (d === bestScore && dist < (best._dist || Infinity)))) {
                bestScore = d;
                best = light;
                best._dist = dist;
            }
        }
        return best;
    }

    _pointer3DDown(event) {
        if (!this.active || event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey) return;
        const m3d = this.mapEditor3D();
        if (!m3d || !m3d.groundPointAt) return;
        // A ring or an arrow on the selected light outranks whatever is
        // under it: the gizmo is what the cursor is on.
        if (!this.placing) {
            const hold = this._pickGizmo3D(event.clientX, event.clientY);
            if (hold) {
                this._start3DDrag({ gizmo: hold, undo: this._holdUndo(), startX: event.clientX, startY: event.clientY, dragStarted: false });
                event.preventDefault();
                event.stopImmediatePropagation();
                return;
            }
        }
        const at = this._tileFromClient(event.clientX, event.clientY);
        if (!at) return;
        if (this.placing) {
            const preset = this._placingTemplate || this.placing;
            if (!event.shiftKey) this.armPlacement(null);
            this.place(preset, at.x, at.y);
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        // Pick by screen-space distance to the 3D light marker (never a 7-tile ground trap that hijacks camera orbit).
        const hit = this._lightAt3DClient(event.clientX, event.clientY, 18);
        if (!hit) {
            // Bare click (no drag) on empty space deselects the current light while leaving drags free to orbit.
            if (this.selectedId) {
                const startX = event.clientX, startY = event.clientY;
                const up = upEv => {
                    window.removeEventListener('pointerup', up, true);
                    if (Math.hypot(upEv.clientX - startX, upEv.clientY - startY) <= 4 && this.active && !this.placing) {
                        this.select(null);
                    }
                };
                window.addEventListener('pointerup', up, true);
            }
            return;
        }
        if (hit.id !== this.selectedId) this.select(hit.id);
        const undo = this._holdUndo();
        const anchor = this._lightAnchor(hit) || at;
        const world = this._lightWorld(anchor, hit.height);
        const grabPt = m3d.planePointAt ? m3d.planePointAt(event.clientX, event.clientY, world.y) : null;
        this._start3DDrag({
            id: hit.id,
            planeY: grabPt ? world.y : null,
            offsetX: grabPt ? (grabPt.x - 0.5) - anchor.x : at.x - anchor.x,
            offsetY: grabPt ? (grabPt.y - 1) - anchor.y : at.y - anchor.y,
            undo,
            startX: event.clientX,
            startY: event.clientY,
            dragStarted: false
        });
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    _start3DDrag(state) {
        this._drag3d = state;
        this._on3DMove = e => this._pointer3DMove(e);
        // Only a release drops a step that changed nothing; an undo mid-drag ends the drag through _end3DDrag alone.
        this._on3DUp = () => { this._dropIdleUndo(this._drag3d?.undo); this._end3DDrag(); };
        window.addEventListener('pointermove', this._on3DMove, true);
        window.addEventListener('pointerup', this._on3DUp, true);
    }

    _pointer3DMove(event) {
        const drag = this._drag3d;
        const map = this.map();
        const m3d = this.mapEditor3D();
        if (!drag || !map || !m3d || typeof RRMapLights === 'undefined') return;
        if (!drag.dragStarted && Math.hypot(event.clientX - (drag.startX || 0), event.clientY - (drag.startY || 0)) <= 4) return;
        drag.dragStarted = true;
        if (drag.gizmo) {
            this._dragGizmo3D(drag.gizmo, event.clientX, event.clientY);
            return;
        }
        const at = drag.planeY !== null && m3d.planePointAt
            ? (() => { const p = m3d.planePointAt(event.clientX, event.clientY, drag.planeY); return p ? { x: p.x - 0.5, y: p.y - 1 } : null; })()
            : m3d.groundPointAt(event.clientX, event.clientY, 1);
        if (!at) return;
        const light = RRMapLights.get(map, drag.id);
        if (!light) return;
        const base = light.attach && light.attach.event
            ? this._carrierBase(light) : { x: 0, y: 0 };
        RRMapLights.moveFixture(map, drag.id, {
            x: Math.round((at.x - drag.offsetX - base.x) * 100) / 100,
            y: Math.round((at.y - drag.offsetY - base.y) * 100) / 100
        });
        this._changed();
    }

    _end3DDrag() {
        if (this._on3DMove) window.removeEventListener('pointermove', this._on3DMove, true);
        if (this._on3DUp) window.removeEventListener('pointerup', this._on3DUp, true);
        this._on3DMove = null;
        this._on3DUp = null;
        if (this._rings3d && typeof RRPoseRings3D !== 'undefined') RRPoseRings3D.emphasize(this._rings3d, null, false);
        if (this._arrows3d && typeof RRAxisArrows3D !== 'undefined') RRAxisArrows3D.emphasize(this._arrows3d, null, false);
        if (this._drag3d) {
            this._drag3d = null;
            this._syncPanel();
        }
    }

    /**
     * The world position of a light's source: its anchor tile's centre, the
     * ground there, and its height — the runtime's own placing rule.
     */
    _lightWorld(anchor, height) {
        const m3d = this.mapEditor3D();
        const mapData = m3d?.currentMap ? m3d.currentMap() : null;
        const ground = mapData && typeof Reactor3D !== 'undefined'
            ? (Reactor3D.groundHeightAt
                ? Reactor3D.groundHeightAt(mapData, anchor.x + 0.5, anchor.y + 1)
                : Reactor3D.elevationAt(mapData, Math.round(anchor.x), Math.round(anchor.y)))
            : 0;
        return { x: anchor.x + 0.5, y: ground + (Number(height) || 0), z: anchor.y + 1 };
    }

    /**
     * The gizmo the props wear, on the selected light: axis arrows slide the
     * source along X, Z and up; the green ring turns the aim and the red ring
     * tilts it. Nothing has a roll, and a point light has nothing to aim, so
     * it wears the arrows alone. Yaw and pitch flip sign into the scene's
     * frame the way the compositor feed does.
     */
    _syncGizmo3D(scene, light, anchor) {
        if (typeof RRPoseRings3D === 'undefined' || typeof RRAxisArrows3D === 'undefined') return;
        const root = scene.scene();
        if (!root) return;
        if (!this._rings3d) {
            this._rings3d = RRPoseRings3D.create(THREE, 0.75, 'light-rings');
            this._rings3d.roll.group.visible = false;
        }
        if (!this._arrows3d) this._arrows3d = RRAxisArrows3D.create(THREE, 0.9, 'light-arrows');
        if (this._rings3d.root.parent !== root) root.add(this._rings3d.root);
        if (this._arrows3d.root.parent !== root) root.add(this._arrows3d.root);
        const world = this._lightWorld(anchor, light.height);
        RRPoseRings3D.sync(this._rings3d, world, -light.yaw, -light.pitch, light.type !== 'point');
        RRAxisArrows3D.sync(this._arrows3d, world, true);
    }

    _hideGizmo3D() {
        if (this._rings3d) this._rings3d.root.visible = false;
        if (this._arrows3d) this._arrows3d.root.visible = false;
    }

    _disposeGizmo3D() {
        if (this._rings3d && typeof RRPoseRings3D !== 'undefined') RRPoseRings3D.dispose(this._rings3d);
        if (this._arrows3d && typeof RRAxisArrows3D !== 'undefined') RRAxisArrows3D.dispose(this._arrows3d);
        this._rings3d = null;
        this._arrows3d = null;
    }

    _gizmoRect() {
        const m3d = this.mapEditor3D();
        if (!m3d) return null;
        const surface = m3d.inputSurface || m3d.canvas;
        const rect = surface?.getBoundingClientRect?.();
        return rect?.width && rect?.height ? rect : null;
    }

    /** An arrow or ring of the selected light under the pointer, as a hold, or null. */
    _pickGizmo3D(clientX, clientY) {
        const m3d = this.mapEditor3D();
        const selected = this.selected();
        const rect = this._gizmoRect();
        if (!selected || !m3d?.camera || !rect || typeof RRMapLights === 'undefined' || typeof THREE === 'undefined') return null;
        const light = RRMapLights.normalize(selected, selected.id);
        if (this._arrows3d && this._arrows3d.root.visible && typeof RRAxisArrows3D !== 'undefined') {
            const arrow = RRAxisArrows3D.pick(THREE, this._arrows3d, m3d.camera, rect, clientX, clientY);
            if (arrow) {
                RRAxisArrows3D.emphasize(this._arrows3d, arrow.axis, true);
                return { kind: 'arrow', grab: arrow, id: light.id, startX: light.x, startY: light.y, startZ: light.height };
            }
        }
        if (this._rings3d && this._rings3d.root.visible && typeof RRPoseRings3D !== 'undefined') {
            const ring = RRPoseRings3D.pick(THREE, this._rings3d, m3d.camera, rect, clientX, clientY,
                { yaw: -light.yaw, pitch: -light.pitch, roll: 0 });
            if (ring) {
                RRPoseRings3D.emphasize(this._rings3d, ring.axis, true);
                return { kind: 'ring', grab: ring, id: light.id, sun: light.type === 'sun' };
            }
        }
        return null;
    }

    _dragGizmo3D(hold, clientX, clientY) {
        const m3d = this.mapEditor3D();
        const map = this.map();
        const rect = this._gizmoRect();
        if (!m3d?.camera || !map || !rect || typeof RRMapLights === 'undefined') return;
        const round = n => Math.round(n * 100) / 100;
        let patch = null;
        if (hold.kind === 'arrow') {
            const travel = hold.grab.travel(clientX, clientY);
            patch = hold.grab.axis === 'x' ? { x: round(hold.startX + travel) }
                : hold.grab.axis === 'z' ? { y: round(hold.startY + travel) }
                    : { height: Math.max(0, round(hold.startZ + travel)) };
        } else {
            const value = RRPoseRings3D.drag(THREE, hold.grab, m3d.camera, rect, clientX, clientY);
            if (value === null) return;
            patch = hold.grab.axis === 'yaw'
                ? { yaw: Math.round(-value) }
                : { pitch: Math.max(-90, Math.min(hold.sun ? -1 : 90, Math.round(-value))) };
        }
        if (hold.kind === 'arrow') RRMapLights.moveFixture(map, hold.id, patch);
        else RRMapLights.update(map, hold.id, patch);
        this._changed();
    }

    /**
     * The light a press at a tile point means. A light LOOKS like its whole
     * glow, so the whole glow is clickable — not a pinpoint at its centre —
     * and among overlapping glows the one whose centre is proportionally
     * closest wins, so a small lamp inside a big wash is still selectable.
     */
    _lightNear(at, grip) {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return null;
        let best = null;
        let bestScore = Infinity;
        for (const raw of RRMapLights.list(map)) {
            const light = RRMapLights.normalize(raw, raw.id || 'light');
            const anchor = this._lightAnchor(light);
            if (!anchor) continue;
            const distance = Math.hypot(at.x - anchor.x, at.y - anchor.y);
            const reach = Math.max(grip, Math.min(light.radius, 7));
            if (distance > reach) continue;
            const score = distance / reach;
            if (score < bestScore) {
                best = light;
                bestScore = score;
            }
        }
        return best;
    }

    /** The map view's zoom, so screen-sized grips stay screen-sized. */
    _viewScale() {
        const container = this.tilemapManager?.container;
        return (container && container.scale && container.scale.x) || 1;
    }

    _tilePoint(event, container) {
        const pos = event.data.getLocalPosition(container);
        const tw = this.tileSize();
        return { x: pos.x / tw, y: pos.y / tw };
    }

    _pointerDown(event, container) {
        if (!this.active || !this.map() || event.data.button !== 0) return;
        const at = this._tilePoint(event, container);

        if (this.placing) {
            const preset = this._placingTemplate || this.placing;
            if (!event.data.originalEvent?.shiftKey) this.armPlacement(null);
            this.place(preset, at.x, at.y);
            return;
        }

        const grab = this._grabAt(at);
        if (!grab) {
            this.select(null);
            // A click that routed nowhere says so, instead of doing nothing.
            this._flashStatus(this._k('lit.pickFirst'));
            return;
        }
        if (grab.id !== this.selectedId) this.select(grab.id);
        grab.undo = this._holdUndo();
        this.drag = grab;
        container.cursor = 'grabbing';
    }

    /** What a press at a tile point takes hold of: a handle, then a light. */
    _grabAt(at) {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return null;
        const tw = this.tileSize();
        // Handles are drawn at a screen size, so their grip is a screen size
        // too — 12 map-pixels at 53% zoom was a six-pixel target.
        const grip = Math.max(16 / (tw * this._viewScale()), 0.3);
        const selected = this.selected();
        if (selected) {
            const light = RRMapLights.normalize(selected, selected.id);
            const anchor = this._lightAnchor(light);
            if (anchor) {
                const handle = light.type === 'spot' || light.type === 'beam'
                    ? { point: this._aimPoint(light, anchor), mode: 'aim' }
                    : { point: this._reachPoint(light, anchor), mode: 'reach' };
                if (Math.hypot(at.x - handle.point.x, at.y - handle.point.y) <= grip) {
                    return { id: light.id, mode: handle.mode, anchor };
                }
            }
        }
        // The light whose glow the press lands in — the glow IS the light,
        // as far as an eye and a cursor are concerned.
        const light = this._lightNear(at, grip);
        if (light) {
            const anchor = this._lightAnchor(light);
            return {
                id: light.id, mode: 'move',
                offsetX: at.x - anchor.x, offsetY: at.y - anchor.y, anchor
            };
        }
        return null;
    }

    _pointerMove(event, container) {
        if (!this.active) return;
        const at = this._tilePoint(event, container);
        if (this.placing) {
            // Show the light you are about to make, where you are about to
            // make it — before the click commits anything.
            this._moveGhost(at);
            return;
        }
        if (!this.drag) return;
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return;
        const drag = this.drag;
        const light = RRMapLights.get(map, drag.id);
        if (!light) return;
        if (drag.mode === 'move') {
            const base = light.attach && light.attach.event
                ? this._carrierBase(light) : { x: 0, y: 0 };
            RRMapLights.moveFixture(map, drag.id, {
                x: Math.round((at.x - drag.offsetX - base.x) * 100) / 100,
                y: Math.round((at.y - drag.offsetY - base.y) * 100) / 100
            });
        } else if (drag.mode === 'reach') {
            RRMapLights.update(map, drag.id, {
                radius: Math.round(Math.hypot(at.x - drag.anchor.x, at.y - drag.anchor.y) * 100) / 100
            });
        } else if (drag.mode === 'aim') {
            const dx = at.x - drag.anchor.x;
            const dy = at.y - drag.anchor.y;
            // The inverse of _aimPoint: the glow lands where the handle is dropped.
            RRMapLights.update(map, drag.id, {
                yaw: Math.round(-Math.atan2(dx, dy) * 180 / Math.PI),
                radius: Math.round(Math.hypot(dx, dy) * 100) / 100
            });
        }
        this._changed();
    }

    /**
     * The light position that is the carrier itself, the middle of its tile, as the game has it
     * (`Reactor3D.nativeLights`). A 2D map's game draws a light at its position, so there it is half a tile
     * in on each axis. The 3D world stands a light at x + 0.5, y + 1 of its position, so in the 3D view and
     * on a 3D map it is the tile's own x and half a tile north.
     */
    _carrierBase(light) {
        const event = (this.map()?.events || [])[light.attach.event];
        const world = this.mapEditor3D()?.isEnabled?.()
            || (typeof Reactor3D !== 'undefined' && !!Reactor3D.isMap3D?.(this.map()));
        return event ? { x: event.x + (world ? 0 : 0.5), y: event.y + (world ? -0.5 : 0.5) } : { x: 0, y: 0 };
    }

    /** The glow that follows the cursor while placement is armed. */
    _moveGhost(at) {
        const state = this._overlay;
        if (!state || typeof RRMapLights === 'undefined') return;
        const tw = this.tileSize();
        if (!this._ghost) {
            this._ghost = new PIXI.Sprite();
            this._ghost.blendMode = 'add';
            state.glow.addChild(this._ghost);
        }
        const template = this._placingTemplate || {};
        const spot = this.placing === 'spot';
        const beam = this.placing === 'beam';
        this._ghost.texture = this._lightTexture(beam ? 'beam' : spot ? 'cone' : 'round');
        const reach = (template.radius
            || (spot ? RRMapLights.DEFAULT_CONE_LENGTH : beam ? RRMapLights.DEFAULT_BEAM_LENGTH : 3)) * tw;
        if (spot || beam) {
            this._ghost.anchor.set(0.5, 1);
            const spread = ((template.angle || RRMapLights.DEFAULT_CONE_ANGLE) * Math.PI) / 360;
            this._ghost.width = beam
                ? Math.max(2, (template.width || RRMapLights.DEFAULT_BEAM_WIDTH) * tw)
                : Math.max(2, 2 * Math.tan(spread) * reach);
            this._ghost.height = Math.max(2, reach);
            this._ghost.rotation = Math.PI;
        } else {
            this._ghost.anchor.set(0.5, 0.5);
            this._ghost.rotation = 0;
            this._ghost.width = this._ghost.height = Math.max(2, reach * 2);
        }
        this._ghost.tint = this._colourNumber(template.color || (spot ? '#fff2cc' : beam ? '#ff2a2a' : '#ffcf7d'));
        this._ghost.alpha = 0.55;
        this._ghost.position.set(at.x * tw, at.y * tw);
        this._ghost.visible = true;
        this.tilemapManager?.app?.requestRender?.();
    }

    _pointerUp() {
        if (!this.drag) return;
        this._dropIdleUndo(this.drag.undo);
        this.drag = null;
        const container = this.tilemapManager?.container;
        if (container) container.cursor = 'default';
        this._syncPanel();
    }

    _keyDown(event) {
        if (!this.active || event.defaultPrevented || window.reactor?.uiManager?.isEditorModalOpenForGlobalShortcuts?.()) return;
        const el = document.activeElement;
        const editing = typeof UIManager !== 'undefined' && UIManager.isTextEntry
            ? UIManager.isTextEntry(el) || el?.tagName === 'SELECT'
            : (/^(TEXTAREA|SELECT)$/.test(el?.tagName || '') || (el?.tagName === 'INPUT' && !/^(range|checkbox|radio|button|color)$/i.test(el.type || '')) || el?.isContentEditable);
        if (event.key === 'Escape') {
            // One press lets go of one thing: active placement -> selected light -> undock Lighting back to Objects.
            if (this.placing || this._cancelChipDrag) {
                this._cancelChipDrag?.();
                this.armPlacement(null);
                event.preventDefault();
            } else if (this.selectedId) {
                this.select(null);
                event.preventDefault();
            } else {
                this.setActive(false);
                event.preventDefault();
            }
            return;
        }
        if (editing) return;
        if (event.key === 'Delete' || event.key === 'Backspace') {
            if (this.selectedId) {
                event.preventDefault();
                event.stopPropagation();
                this.removeSelected();
            }
        } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
            if (this.selectedId && typeof this.duplicateSelected === 'function') {
                event.preventDefault();
                event.stopPropagation();
                this.duplicateSelected();
            }
        } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            event.stopPropagation();
            event.shiftKey ? this.redo() : this.undo();
        } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
            event.preventDefault();
            event.stopPropagation();
            this.redo();
        }
    }

    //-------------------------------------------------------------------------
    // Animation tick: animated lights breathe, and a map switch under the
    // open panel rebuilds cleanly.
    //
    // A still map draws nothing here. Edits draw at once through `render`;
    // the loop draws the flat overlay only while a light animates, or when
    // `_watchChanged` sees something it is drawn against move — work that
    // is a few property reads a frame, where resolving every light each
    // frame and redrawing every sixth used to be.

    _tickPaused() {
        if (typeof document !== 'undefined' && document.hidden) return true;
        if (this.mapEditor3D()?.suspended) return true;
        if (typeof window !== 'undefined') {
            if (window.reactor?.playtestManager?.ownsGpu?.()) return true;
            if (window.RRDetachedWindow?.previewActive?.() === false) return true;
        }
        return false;
    }

    _startTicking() {
        // Called on every map load: whatever the lights show is drawn again.
        this._needsDraw = true;
        this._ticking = true;
        if (!this._onMapContentChanged && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            // Another tool moved an event a light rides on, or changed the
            // map's sidecar: the lights may resolve differently now.
            this._onMapContentChanged = () => {
                this.revision = (this.revision || 0) + 1;
                this._needsDraw = true;
                this.tilemapManager?.app?.requestRender?.();
            };
            document.addEventListener('rr-events-changed', this._onMapContentChanged);
            document.addEventListener('rr-map-edited', this._onMapContentChanged);
        }
        if (!this._onTickWake && typeof document !== 'undefined') {
            this._onTickWake = () => {
                if (this._ticking && !this._raf && this._tickFn && !this._tickPaused()) {
                    this._raf = requestAnimationFrame(this._tickFn);
                }
            };
            document.addEventListener?.('visibilitychange', this._onTickWake);
            if (typeof window !== 'undefined') {
                window.addEventListener?.('focus', this._onTickWake);
                window.addEventListener?.('rr-playtest-state', this._onTickWake);
                this._previewWakeOff = window.RRDetachedWindow?.onPreviewActivity?.(this._onTickWake) || null;
            }
        }
        if (this._raf) return;
        const tick = () => {
            if (!this._ticking || this._tickPaused()) { this._raf = null; return; }
            this._raf = requestAnimationFrame(tick);
            if (this.active && this._surface3D() !== this._bound3D) {
                this._unbind3DPointer();
                this._bind3DPointer();
                this._sync3D();
            }
            // Another map: the steps kept belong to the last one, whether or not the 3D libraries are in yet.
            if (this.map() !== this._historyMap) {
                this._historyMap = this.map();
                this._undo = [];
                this._redo = [];
            }
            if (typeof Reactor3D !== 'undefined' && (this.map() !== this._boundMap || this._overlay?.root.parent !== this.tilemapManager?.container)) {
                this._cancelChipDrag?.();
                this.armPlacement(null);
                this._boundMap = this.map();
                this.selectedId = null;
                this._undo = [];
                this._redo = [];
                this.drag = null;
                this._unbindPointer();
                this._end3DDrag();
                if (this.active) this._bindPointer();
                this._destroyOverlay();
                this._buildOverlay();
                this._syncPanel();
                this._syncDiskNotice();
                if (this.active) this.syncHistoryButtons();
                // Another map's lights: counted as a change, and drawn.
                this.revision = (this.revision || 0) + 1;
                this._needsDraw = true;
            }
            if (this.mapEditor3D()?.isEnabled?.()) {
                if (this._overlay) this._overlay.root.visible = false;
                return;
            }
            this._frame++;
            if (typeof Reactor3D === 'undefined') {
                const sidecar = this.map()?.reactor3d;
                if (!this.active && !sidecar?.lighting && !sidecar?.lights?.length && !sidecar?.props?.length) return;
                if (!this._previewLibraries) this._previewLibraries = this.mapEditor3D()?.ensureLibraries?.()
                    .catch(error => console.warn('Could not load lighting preview:', error));
                return;
            }
            if (this._overlay) this._overlay.root.visible = true;
            const modelLights = this.projectController?.modelPropsManager?.preview2D?.lights || [];
            // Looked at first: a change it sees is a new revision, which the
            // animated check below is cached against.
            const watched = this._watchChanged(modelLights);
            // A model's lights are made again every frame, so only lights that moved, flickered or
            // changed count: any model with a lamp redrew the whole map sixty times a second, and on a
            // software renderer the frames queued up until the editor stopped answering.
            const animated = this._modelLightsChanged(modelLights) || this.hasAnimatedLights();
            if (animated || this._needsDraw || watched) {
                this._needsDraw = false;
                this._draw(this._frame);
            }
        };
        this._tickFn = tick;
        if (!this._tickPaused()) this._raf = requestAnimationFrame(tick);
    }

    _stopTicking() {
        this._ticking = false;
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = null;
        this._tickFn = null;
        if (this._onTickWake) {
            if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', this._onTickWake);
            if (typeof window !== 'undefined') {
                window.removeEventListener?.('focus', this._onTickWake);
                window.removeEventListener?.('rr-playtest-state', this._onTickWake);
            }
            this._previewWakeOff?.();
            this._previewWakeOff = null;
            this._onTickWake = null;
        }
        if (this._onMapContentChanged && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('rr-events-changed', this._onMapContentChanged);
            document.removeEventListener('rr-map-edited', this._onMapContentChanged);
        }
        this._onMapContentChanged = null;
    }

    /**
     * What the flat overlay is drawn against that other tools change without
     * a word to this one: the map's sidecar and light list (replaced by an
     * undo or a paste elsewhere), the events lights ride on, the props layer
     * (its redraw takes the carried glows off it), the prop shadows the glows
     * are masked by, the overlay's place on top of the map, and — with the
     * panel up — the zoom the markers are sized for. Plain values, compared
     * in place each frame; true when any moved since the last look. A change
     * to the lights themselves also counts toward `revision`.
     */
    /** Whether the models' lights differ from the last frame's: where they are, their reach, strength, colour and aim. */
    _modelLightsChanged(lights) {
        let stamp = lights.length;
        for (let i = 0; i < lights.length; i++) {
            const light = lights[i], k = i + 1;
            stamp += k * ((Number(light.x) || 0) * 1009 + (Number(light.y) || 0) * 2003 + (Number(light.radius) || 0) * 3001
                + (Number(light.intensity) || 0) * 4001 + (Number(light.colour) || 0) / 65536 + (Number(light.yaw) || 0) * 5003);
        }
        if (stamp === this._modelLightStamp) return false;
        this._modelLightStamp = stamp;
        return true;
    }

    _watchChanged(modelLights) {
        const map = this.map();
        const sidecar = map?.reactor3d || null;
        const lights = sidecar?.lights;
        const props = this.projectController?.modelPropsManager;
        const shadows = props?.preview2D?.shadows?.states;
        const parent = this._overlay?.root.parent || null;
        let carriers = 0;
        if (Array.isArray(lights)) {
            for (const light of lights) {
                const id = light?.attach?.event;
                const event = id ? (map.events || [])[id] : null;
                if (event) carriers += (Number(event.x) || 0) * 7919 + (Number(event.y) || 0) * 104729 + Number(id);
            }
        }
        let shadowStamp = 0;
        if (shadows) for (const state of shadows.values()) shadowStamp += (state.at || 0) + (state.empty ? 0.5 : 0);
        let attached = 0;
        for (const group of this._propGlowGroups.values()) if (!group.destroyed && group.parent) attached++;
        const values = this._watchValues || (this._watchValues = new Array(14));
        values[0] = sidecar;
        values[1] = lights;
        values[2] = Array.isArray(lights) ? lights.length : -1;
        values[3] = sidecar?.lighting;
        values[4] = carriers;
        values[5] = props?.container || null;
        values[6] = props?._sprites?.size ?? -1;
        values[7] = modelLights.length;
        values[8] = shadows?.size ?? -1;
        values[9] = shadowStamp;
        values[10] = attached;
        values[11] = parent ? parent.children.length : -1;
        values[12] = parent ? parent.children[parent.children.length - 1] === this._overlay.root : true;
        values[13] = this.active ? this._viewScale() : 0;
        const seen = this._watchSeen || (this._watchSeen = new Array(14));
        let changed = false, lightsChanged = false;
        for (let i = 0; i < values.length; i++) {
            if (seen[i] === values[i]) continue;
            seen[i] = values[i];
            changed = true;
            if (i <= 4) lightsChanged = true;
        }
        if (lightsChanged) this.revision = (this.revision || 0) + 1;
        return changed;
    }

    //-------------------------------------------------------------------------
    // 3D preview: the real compositor, fed the same resolved lights.

    /**
     * Feed the map's lights into the shared 3D compositor. The 3D view calls
     * this on every frame it draws and then composites the light group as its
     * own additive pass — the same shape as the game's render. A lit map
     * looks lit whenever the 3D view is open, whether or not this panel is:
     * the lights are authored map content, like the props.
     */
    feed3D(now) {
        const map3d = this.mapEditor3D();
        const scene = map3d?.mapScene;
        if (!map3d?.isEnabled?.() || !scene || typeof Reactor3D === 'undefined' || !Reactor3D.extensionsLoaded?.()) return;
        const map = this.map();
        map3d.applyAtmosphere?.(map, this.previewLighting !== false);
        const ambient = this.ambient();
        // Lights that placed models carry (a light-type model effect), resolved by the 3D view each frame.
        const modelLights = Array.isArray(Reactor3D._editorEffectLights) ? Reactor3D._editorEffectLights : [];
        if (!this.lit(this.map(), modelLights.length, true)) {
            // Unlit, as the game draws it: no lights and an ambient of one.
            // The scene repaints its materials once, not every frame.
            Reactor3D.setLights([]);
            Reactor3D.setAmbient(null);
            if (this._unlitScene !== scene) {
                this._unlitScene = scene;
                scene.syncLights?.(null);
                if (!this.previewLighting) Reactor3D.packLightUniforms?.([], null);
            }
            if (!this.previewLighting) this._update3DRing(scene);
            return;
        }
        this._unlitScene = null;
        // A flicker's or pulse's frame is read off the clock at the game's sixty a second, as a carried light's
        // is: the view draws an animated light about twenty times a second, and it plays at the speed the game shows.
        this._frame = Number.isFinite(now) ? Math.floor(now * 0.06) : this._frame + 1;
        Reactor3D.setAmbient({
            intensity: ambient.ambient,
            colour: this._colourNumber(ambient.ambientColour)
        });
        Reactor3D.setLights(this.resolvedLights(this._frame).map(light => this._atDaylight({
            id: light.id, type: light.type, x: light.x, y: light.y, height: light.height,
            radius: light.radius, colour: light.colour, intensity: light.intensity,
            priorityRadius: light.priorityRadius, priorityIntensity: light.priorityIntensity,
            baseRadius: light.baseRadius, maxRadius: light.maxRadius,
            angle: light.angle, width: light.width, yaw: -light.yaw, pitch: light.pitch, occlude: light.occlude, daylight: light.daylight,
            shadow: light.shadow
        })).concat(modelLights));
        const focus = map ? { x: map.width / 2, y: map.height / 2 } : null;
        scene.syncLights?.(focus);
        this._update3DRing(scene);
    }

    /** A sun at the map's time of day (its ambient), as the game shows it; anything else as it is. */
    _atDaylight(light) {
        if (light.type !== 'sun' || light.daylight === 'fixed' || !Reactor3D.sunAtDaylight) return light;
        const day = Reactor3D.daylight();
        const lit = Reactor3D.sunAtDaylight(light, light.colour, light.intensity, day, this._sunLit || (this._sunLit = {}));
        light.colour = lit.colour;
        light.intensity = lit.intensity;
        if (light.priorityIntensity !== undefined) light.priorityIntensity *= day.sun;
        return light;
    }

    /**
     * Whether the 3D view should keep drawing frames for lighting's sake:
     * always while the panel works, and while any placed light animates.
     */
    wants3DFrames() {
        return this.previewLighting && this.hasAnimatedLights();
    }

    /** Feed the compositor and have the 3D view draw what it now holds. */
    _sync3D() {
        this.feed3D(typeof performance !== 'undefined' ? performance.now() : undefined);
        this.mapEditor3D()?.requestRender?.();
    }

    /**
     * Visible 3D bulb markers for every map light while Lighting is active, plus a ground ring,
     * reach circle, and gizmo on the selected light so dim/off/occluded lights are always easy to spot & grab.
     */
    _update3DRing(scene) {
        if (typeof THREE === 'undefined' || !scene || !scene.scene) {
            this._hide3DRing();
            return;
        }
        this._syncLightMarkers3D(scene);
        const selected = this.selected();
        if (!selected) {
            if (this._ring3d) this._ring3d.visible = false;
            if (this._reach3d) this._reach3d.visible = false;
            this._hideGizmo3D();
            return;
        }
        const light = typeof RRMapLights !== 'undefined'
            ? RRMapLights.normalize(selected, selected.id) : selected;
        const anchor = this._lightAnchor(light);
        if (!anchor) {
            if (this._ring3d) this._ring3d.visible = false;
            if (this._reach3d) this._reach3d.visible = false;
            this._hideGizmo3D();
            return;
        }
        this._showRingAt(scene, anchor, light.radius || 0);
        this._syncGizmo3D(scene, light, anchor);
    }

    _syncLightMarkers3D(scene) {
        const root = scene.scene();
        const map = this.map();
        if (!root || !map || !this.active || typeof RRMapLights === 'undefined') {
            if (this._markers3d) this._markers3d.visible = false;
            return;
        }
        if (!this._markers3d) {
            this._markers3d = new THREE.Group();
            this._markers3d.name = 'light-markers-3d';
            this._markers3d.userData.__reactorOverlay = true;
            this._markerSphereGeo = new THREE.SphereGeometry(0.18, 12, 10);
        }
        if (this._markers3d.parent !== root) root.add(this._markers3d);
        while (this._markers3d.children.length) {
            const c = this._markers3d.children.pop();
            c.material?.dispose?.();
        }
        for (const raw of RRMapLights.list(map)) {
            const light = RRMapLights.normalize(raw, raw.id);
            const anchor = this._lightAnchor(light);
            if (!anchor) continue;
            const world = this._lightWorld(anchor, light.height);
            const isSel = light.id === this.selectedId;
            const color = new THREE.Color(light.color || '#ffd34d');
            const mat = new THREE.MeshBasicMaterial({
                color: isSel ? 0xfff0a0 : color,
                transparent: true,
                opacity: light.enabled === false ? 0.45 : 0.92,
                depthTest: false,
                fog: false
            });
            const bulb = new THREE.Mesh(this._markerSphereGeo, mat);
            bulb.position.set(world.x, world.y, world.z);
            bulb.scale.setScalar(isSel ? 1.25 : 1);
            bulb.renderOrder = 29;
            this._markers3d.add(bulb);
        }
        this._markers3d.visible = true;
    }

    _showRingAt(scene, anchor, reach = 0) {
        if (!this._ring3d) {
            const geometry = new THREE.RingGeometry(0.42, 0.55, 40);
            const material = new THREE.MeshBasicMaterial({
                color: 0xffd34d, transparent: true, opacity: 0.95,
                side: THREE.DoubleSide, depthTest: false, fog: false
            });
            this._ring3d = new THREE.Mesh(geometry, material);
            this._ring3d.rotation.x = -Math.PI / 2;
            this._ring3d.renderOrder = 30;
        }
        if (this._ring3d.parent !== scene.scene()) scene.scene().add(this._ring3d);
        const m3d = this.mapEditor3D();
        const mapData = m3d?.currentMap ? m3d.currentMap() : null;
        const ground = mapData && typeof Reactor3D !== 'undefined'
            ? (Reactor3D.groundHeightAt
                ? Reactor3D.groundHeightAt(mapData, anchor.x + 0.5, anchor.y + 1)
                : Reactor3D.elevationAt(mapData, Math.round(anchor.x), Math.round(anchor.y)))
            : 0;
        this._ring3d.position.set(anchor.x + 0.5, ground + 0.06, anchor.y + 1);
        this._ring3d.visible = true;
        if (reach > 0.6) {
            if (!this._reach3d) {
                const segs = 48, pts = [];
                for (let i = 0; i <= segs; i++) {
                    const a = (i / segs) * Math.PI * 2;
                    pts.push(Math.cos(a), 0, Math.sin(a));
                }
                const geo = new THREE.BufferGeometry();
                geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
                this._reach3d = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.45, depthTest: false, fog: false }));
                this._reach3d.renderOrder = 29;
            }
            if (this._reach3d.parent !== scene.scene()) scene.scene().add(this._reach3d);
            this._reach3d.position.set(anchor.x + 0.5, ground + 0.08, anchor.y + 1);
            this._reach3d.scale.set(reach, 1, reach);
            this._reach3d.visible = true;
        } else if (this._reach3d) {
            this._reach3d.visible = false;
        }
    }

    _hide3DRing() {
        if (this._ring3d) this._ring3d.visible = false;
        if (this._reach3d) this._reach3d.visible = false;
        if (this._markers3d) this._markers3d.visible = false;
        this._hideGizmo3D();
    }

    _dispose3DRing() {
        this._disposeGizmo3D();
        if (this._reach3d) {
            this._reach3d.parent?.remove(this._reach3d);
            this._reach3d.geometry?.dispose?.();
            this._reach3d.material?.dispose?.();
            this._reach3d = null;
        }
        if (this._markers3d) {
            while (this._markers3d.children.length) this._markers3d.children.pop().material?.dispose?.();
            this._markers3d.parent?.remove(this._markers3d);
            this._markers3d = null;
        }
        if (this._markerSphereGeo) {
            this._markerSphereGeo.dispose();
            this._markerSphereGeo = null;
        }
        if (!this._ring3d) return;
        if (this._ring3d.parent) this._ring3d.parent.remove(this._ring3d);
        this._ring3d.geometry.dispose();
        this._ring3d.material.dispose();
        this._ring3d = null;
    }

    _clear3D() {
        this._dispose3DRing();
        this.mapEditor3D()?.requestRender?.();
        if (typeof Reactor3D === 'undefined') return;
        Reactor3D.setLights([]);
        Reactor3D.setAmbient(null);
        const scene = this.mapEditor3D()?.mapScene;
        scene?.syncLights?.(null);
        if (scene?.lightGroup) scene.lightGroup().visible = false;
    }

    //-------------------------------------------------------------------------
    // Panel

    _el(tag, className, text) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }

    _buildPanel() {
        this._destroyPanel();
        const panel = this._el('div', 'lighting-panel rr-accent-scrollbar');
        panel.id = 'lighting-panel';
        // Docked inside the workspace, below the map info bar — floating
        // fixed at the window's top right it sat on the map checkboxes.
        const workspace = document.getElementById('workspace');
        const infoBar = document.getElementById('map-info-content');
        let top = 44;
        if (workspace && infoBar) {
            const workspaceTop = workspace.getBoundingClientRect().top;
            top = Math.max(0, Math.round(infoBar.getBoundingClientRect().bottom - workspaceTop)) + 6;
        }
        const dock = window.reactor?.mapSideDock?.();
        if (!dock) {
            panel.style.cssText = (workspace
                ? 'position:absolute;top:' + top + 'px;right:8px;bottom:8px;z-index:900;'
                : 'position:fixed;top:84px;right:12px;bottom:12px;z-index:9000;')
                + 'width:300px;';
            if (workspace && !workspace.style.position) workspace.style.position = 'relative';
        }

        // The dock's panel header: an accent strip, the tool's icon, its name and the close button (as Media Surfaces).
        const header = this._el('div', 'rr-modal-header rr-dock-head');
        const icon = this._el('img', 'rr-dock-head-icon');
        icon.src = 'images/icon-lighting.svg'; icon.alt = '';
        header.appendChild(icon);
        const title = this._el('div', 'rr-modal-title rr-dock-head-title', this._k('lit.title'));
        header.appendChild(title);
        this._titleHost = title;
        const close = this._el('button', 'rr-modal-close', '×');
        close.type = 'button';
        close.setAttribute('aria-label', window.I18n ? window.I18n.tText('Close') : 'Close');
        close.addEventListener('click', () => this.setActive(false));
        header.appendChild(close);
        panel.appendChild(header);

        panel.appendChild(this._buildAmbientSection());
        panel.appendChild(this._buildAddRow());
        this._statusHost = this._el('div', 'lit-status');
        this._statusHost.style.display = 'none';
        panel.appendChild(this._statusHost);
        this._noticeHost = this._el('div', 'lit-notice');
        this._noticeHost.style.display = 'none';
        panel.appendChild(this._noticeHost);

        const list = this._section(this._k('lit.list'));
        this._listMeta = list.meta;
        this._listHost = this._el('div', 'lit-list');
        list.body.appendChild(this._listHost);
        panel.appendChild(list.section);

        this._propsHost = this._el('div');
        this._propsHost.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
        panel.appendChild(this._propsHost);

        // The build stamp turns "is my editor running this code?" from a
        // guessing game into a glance.
        const stamp = this._el('div', '', 'Lighting ' + LightingManager.BUILD);
        stamp.style.cssText = 'margin-top:auto;padding-top:6px;color:var(--color-text-muted);'
            + 'font-size:10px;text-align:right;opacity:0.8;';
        panel.appendChild(stamp);

        if (!window.reactor?.dockMapPanel?.(panel)) (workspace || document.body).appendChild(panel);
        this._panel = panel;
        this._syncPanel();
    }

    /** A language switch with the tool up: the panel is built from keys once, so it is built again. */
    refreshLanguage() {
        if (!this.active || !this._panel) return;
        this._buildPanel();
        this.render();
        this._syncPanel();
        this._syncAddButtons();
        this._syncDiskNotice();
    }

    _destroyPanel() {
        if (typeof RRColourPopover !== 'undefined') RRColourPopover.close();
        if (window.reactor?.undockMapPanel) window.reactor.undockMapPanel(this._panel);
        else if (this._panel?.parentElement) this._panel.parentElement.removeChild(this._panel);
        this._panel = null;
        this._listHost = null;
        this._listMeta = null;
        this._propsHost = null;
        this._ambientControls = null;
        this._fogControls = null;
        this._gesture = false;
    }

    /**
     * A card: the accent-strip header every section in the app wears, a
     * body, and (on request) a toolbar-tone footer for the card's actions.
     */
    _section(title, meta) {
        const section = this._el('div', 'lit-section');
        const header = this._el('div', 'lit-section-header');
        header.appendChild(this._el('span', '', title));
        const metaHost = this._el('span', 'lit-section-meta', meta || '');
        header.appendChild(metaHost);
        const body = this._el('div', 'lit-section-body');
        section.append(header, body);
        return { section, header, meta: metaHost, body };
    }

    _footer(section) {
        const footer = this._el('div', 'lit-section-footer');
        section.appendChild(footer);
        return footer;
    }

    /** Collapsible property cards retain their open section across edits. */
    _group(parent, title, key) {
        const group = this._el('details', 'lit-group');
        group.name = 'lighting-properties';
        group.dataset.lightSection = key;
        group.open = (this._activeGroup === undefined ? 'light' : this._activeGroup) === key;
        const header = this._el('summary', 'lit-group-title', title);
        const body = this._el('div', 'lit-group-body');
        group.append(header, body);
        group.addEventListener('toggle', () => {
            if (!group.isConnected) return;
            if (group.open) this._activeGroup = key;
            else if (this._activeGroup === key) this._activeGroup = null;
        });
        parent.appendChild(group);
        return body;
    }

    _row(label, control) {
        const row = this._el('label', 'lit-row');
        row.appendChild(this._el('span', '', label));
        row.appendChild(control);
        return row;
    }

    _input(type, value, onCommit) {
        const input = this._el('input', 'lit-input');
        input.type = type;
        input.value = value;
        input.addEventListener('change', () => onCommit(input));
        return input;
    }

    /**
     * The kind of a placed light. The three shapes come first; under them,
     * every single-light preset in the tray, so a light placed as a lamp
     * can be made a candle, a neon tube or the sun without placing it
     * again — it keeps its place and its name and takes the preset's look.
     */
    _typeSelect(light, commit) {
        const select = this._el('select', 'lit-select');
        const group = (label, entries) => {
            const holder = this._el('optgroup');
            holder.label = label;
            for (const [value, text] of entries) {
                const option = this._el('option', '', text);
                option.value = value;
                holder.appendChild(option);
            }
            select.appendChild(holder);
        };
        group(this._k('lit.types'), [['point', this._k('lit.point')], ['spot', this._k('lit.spot')], ['beam', this._k('lit.beam')], ['sun', this._k('lit.preset.sun')]]);
        const shapes = ['point', 'spot', 'beam', 'sun'];
        const presets = this._presets().filter(preset => preset.template && !preset.template.compound && !shapes.includes(preset.key));
        if (presets.length) group(this._k('lit.presets'), presets.map(preset => ['preset:' + preset.key, preset.label]));
        select.value = light.type;
        select.addEventListener('change', () => {
            const value = select.value;
            if (value.startsWith('preset:')) {
                const look = typeof RRMapLights !== 'undefined' && RRMapLights.presetLook ? RRMapLights.presetLook(value.slice(7)) : null;
                if (look) commit(look);
                else select.value = light.type;
                return;
            }
            commit({ type: value });
        });
        return select;
    }

    _select(options, value, onChange) {
        const select = this._el('select', 'lit-select');
        for (const [optionValue, label] of options) {
            const option = this._el('option', '', label);
            option.value = optionValue;
            select.appendChild(option);
        }
        select.value = value;
        select.addEventListener('change', () => onChange(select.value, select));
        return select;
    }

    /**
     * A slider with its number beside it. Dragging edits live without
     * rebuilding the panel; letting go commits and rebuilds, so the number
     * shows what the store actually kept.
     */
    /**
     * The rail's accent fill ends under the thumb: a CSS variable the track
     * gradient reads, kept current from the value. (Chromium has no
     * built-in progress fill for a styled range.)
     */
    _trackFill(range) {
        const paint = () => {
            const min = Number(range.min) || 0;
            const max = Number(range.max);
            const span = Number.isFinite(max) && max > min ? max - min : 1;
            const pct = Math.max(0, Math.min(100, ((Number(range.value) - min) / span) * 100));
            range.style.setProperty('--rr-fill', pct.toFixed(1) + '%');
        };
        paint();
        range.addEventListener('input', paint);
        range.__rrPaint = paint;
        return range;
    }

    _slider(key, value, min, max, step, options) {
        const settings = options || {};
        const wrap = this._el('div', 'lit-slider');
        const range = this._el('input');
        range.type = 'range';
        range.min = String(min);
        range.max = String(max);
        range.step = String(step);
        range.value = String(value);
        this._trackFill(range);
        const number = this._el('input', 'lit-input');
        number.type = 'number';
        number.setAttribute('data-no-stepper', '');
        number.min = String(settings.numberMin !== undefined ? settings.numberMin : min);
        number.max = String(settings.numberMax !== undefined ? settings.numberMax : max);
        number.step = String(step);
        number.value = String(value);
        const read = field => {
            const n = Number(field.value);
            return Number.isFinite(n) ? n : Number(value) || 0;
        };
        range.addEventListener('input', () => {
            number.value = range.value;
            this._liveUpdate({ [key]: read(range) });
        });
        range.addEventListener('change', () => this._endGesture({ [key]: read(range) }));
        number.addEventListener('change', () => this._endGesture({ [key]: read(number) }));
        wrap.append(range, number);
        return wrap;
    }

    /** A colour swatch that opens the editor's own picker, editing live. */
    _colour(value, onLive, onDone) {
        if (typeof RRColourPopover !== 'undefined') {
            return RRColourPopover.swatch(value, onLive, onDone);
        }
        return this._input('color', value, input => onDone(input.value));
    }

    /**
     * Mid-gesture edit of the selected light: one undo entry for the whole
     * drag, the views follow, the panel is left alone so the control being
     * dragged keeps its focus.
     */
    _liveUpdate(patch) {
        const map = this.map();
        if (!map || !this.selectedId || typeof RRMapLights === 'undefined') return;
        if (!this._gesture) {
            this.pushUndo();
            this._gesture = true;
        }
        RRMapLights.update(map, this.selectedId, patch);
        this.render();
        this._sync3D();
    }

    /** The end of a gesture, or a one-shot edit: the store's value wins and the panel rebuilds. */
    _endGesture(patch) {
        if (!this._gesture) this.pushUndo();
        this._gesture = false;
        this.updateSelected(patch);
    }

    /** Give the selected light the id typed for it, if the map can take it. */
    _renameSelected(field) {
        const map = this.map();
        const next = String(field.value || '').trim();
        if (!map || !this.selectedId || typeof RRMapLights === 'undefined') return;
        if (next === this.selectedId) return;
        const ok = RRMapLights.ID_PATTERN.test(next) && !RRMapLights.get(map, next);
        if (!ok) {
            field.classList.add('lit-bad');
            field.value = this.selectedId;
            this._flashStatus(this._k('lit.idBad'));
            return;
        }
        this.pushUndo();
        const previous = this.selectedId;
        if (RRMapLights.rename(map, previous, next)) {
            this.selectedId = next;
            // Switch Light and Transform Light commands on this map that named the old id follow the light,
            // in this same undo step. (Commands on other maps and in common events are not searched.)
            if (RRMapLights.renameInCommands(map, previous, next)) {
                this._undo[this._undo.length - 1] = this._withRename(this._undo[this._undo.length - 1], next, previous);
                this._eventCommandsChanged();
            }
        }
        this._changed();
    }

    _buildAmbientSection() {
        const card = this._section(this._k('lit.ambient'));
        const box = card.body;
        const ambient = this.ambient();

        const level = this._el('input');
        level.type = 'range';
        level.value = String(Math.round(ambient.ambient * 100));
        level.setAttribute('aria-label', this._k('lit.brightness'));
        level.min = '0';
        level.max = '100';
        level.step = '1';
        this._trackFill(level);
        const readout = this._el('span', '', Math.round(ambient.ambient * 100) + '%');
        const levelWrap = this._el('div');
        levelWrap.className = 'lit-ambient-slider';
        levelWrap.append(level, readout);
        const applyLevel = () => {
            readout.textContent = level.value + '%';
            this._setAmbient({ ambient: Number(level.value) / 100 });
        };
        level.addEventListener('input', applyLevel);
        // The drag's end (or a key's step) closes its one undo step.
        level.addEventListener('change', () => this._setAmbient({ ambient: Number(level.value) / 100 }, true));
        box.appendChild(this._row(this._k('lit.brightness'), levelWrap));

        const colour = this._colour(ambient.ambientColour,
            hex => this._setAmbient({ ambientColour: hex }),
            hex => this._setAmbient({ ambientColour: hex }, true));
        box.appendChild(this._row(this._k('lit.color'), colour));

        const presets = this._el('div');
        presets.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;';
        for (const [key, values] of [
            ['lit.day', { ambient: 1, ambientColour: '#ffffff' }],
            ['lit.dusk', { ambient: 0.55, ambientColour: '#ffc9a0' }],
            ['lit.night', { ambient: 0.22, ambientColour: '#9db4ff' }],
            ['lit.indoor', { ambient: 0.45, ambientColour: '#ffe9c4' }]
        ]) {
            const button = this._el('button', 'rr-btn-secondary', this._k(key));
            button.type = 'button';
            button.style.cssText = 'padding:3px 8px;font-size:11px;';
            button.addEventListener('click', () => {
                this._setAmbient(values, true);
            });
            presets.appendChild(button);
        }
        box.appendChild(presets);
        this._ambientControls = { level, readout, colour };
        this._fogControls = null;
        if (typeof Reactor3D !== 'undefined' && Reactor3D.normalizeMapFog) {
            this._buildFogControls(box);
            this._syncFogControls();
        }
        return card.section;
    }

    /**
     * Ambient light, live or at a gesture's end (`done`). The state before the gesture's first change is kept and
     * becomes one undo step when it ends with something changed: one step per slider drag, colour pick or preset.
     */
    _setAmbient(values, done = false) {
        const map = this.map();
        if (!map || typeof RRMapLights === 'undefined') return;
        // (Kept with its map: a gesture left open, as by Escape in the colour picker, never carries to another.)
        if (this._ambientBefore?.map !== map) this._ambientBefore = { map, snapshot: RRMapLights.snapshot(map) };
        RRMapLights.setAmbient(map, values);
        if (values && 'fog' in values) {
            const ed = this.mapEditor3D();
            if (ed && typeof MapEditor3D !== 'undefined' && MapEditor3D.PROBE_SETTLE_FACES) {
                ed._probeOwed = MapEditor3D.PROBE_SETTLE_FACES;
            }
        }
        if (done) {
            const before = this._ambientBefore.snapshot;
            this._ambientBefore = null;
            if (before !== RRMapLights.snapshot(map)) this.pushUndo(before);
        }
        this._syncAmbientControls();
        this.render();
        this._sync3D();
    }

    _buildFogControls(box) {
        const mode = this._el('select', 'lit-select');
        mode.setAttribute('aria-label', this._k('lit.fog'));
        for (const [value, key] of [['none', 'lit.fogNone'], ['linear', 'lit.fogLinear'], ['exponential', 'lit.fogExponential']]) {
            const option = this._el('option', '', this._k(key));
            option.value = value;
            mode.appendChild(option);
        }
        const save = (change, done = true) => {
            const next = Reactor3D.normalizeMapFog({ ...this._mapFog(), ...change });
            this._setAmbient({ fog: next.mode === 'none' ? null : next }, done);
        };
        mode.addEventListener('change', () => save({ mode: mode.value }));
        const modeRow = this._row(this._k('lit.fog'), mode);
        box.appendChild(modeRow);
        const color = this._colour(this._mapFog().color, value => save({ color: value }, false), value => save({ color: value }));
        const colorRow = this._row(this._k('lit.color'), color);
        box.appendChild(colorRow);
        const fields = {};
        for (const [key, label, min, max, step] of [
            ['near', 'lit.fogNear', 0, 4095, 1],
            ['far', 'lit.fogFar', 1, 4096, 1],
            ['density', 'lit.fogDensity', 0, 2, 0.005]
        ]) {
            const input = this._el('input', 'lit-input');
            input.type = 'number';
            Object.assign(input, { min, max, step });
            input.setAttribute('aria-label', this._k(label));
            input.addEventListener('input', () => {
                if (input.value === '' || !Number.isFinite(Number(input.value))) return;
                save({ [key]: input.value }, false);
            });
            input.addEventListener('change', () => save({ [key]: input.value }, true));
            const row = this._row(this._k(label), input);
            box.appendChild(row);
            fields[key] = { input, row };
        }
        this._fogControls = { mode, modeRow, color, colorRow, ...fields };
    }

    _mapFog() {
        return Reactor3D.normalizeMapFog(this.map()?.reactor3d?.lighting?.fog);
    }

    _syncFogControls() {
        const controls = this._fogControls;
        if (!controls) return;
        const is3D = typeof Reactor3D !== 'undefined' && !!Reactor3D.isMap3D?.(this.map());
        controls.modeRow.hidden = !is3D;
        if (!is3D) {
            controls.colorRow.hidden = true;
            for (const key of ['near', 'far', 'density']) controls[key].row.hidden = true;
            return;
        }
        const fog = this._mapFog();
        controls.mode.value = fog.mode;
        controls.colorRow.hidden = fog.mode === 'none';
        if (controls.color.setValue) controls.color.setValue(fog.color); else controls.color.value = fog.color;
        const focused = typeof document !== 'undefined' ? document.activeElement : null;
        for (const key of ['near', 'far', 'density']) {
            if (controls[key].input !== focused) controls[key].input.value = fog[key];
            controls[key].row.hidden = fog.mode !== (key === 'density' ? 'exponential' : 'linear');
        }
    }

    /** Preset buttons arm click placement or start a drag onto the visible map. */
    _buildAddRow() {
        const card = this._section(this._k('lit.tray'));
        const tray = this._el('div', 'lit-tray');
        card.body.appendChild(tray);
        this._addButtons = {};
        for (const preset of this._presets()) {
            const chip = this._el('button', 'lit-chip');
            chip.type = 'button';
            chip.title = this._k('lit.pickFirst');
            chip.setAttribute('aria-pressed', 'false');
            chip.appendChild(this._presetIcon(preset));
            chip.appendChild(this._el('span', '', preset.label));
            chip.addEventListener('pointerdown', event => this._chipDown(event, preset));
            chip.addEventListener('click', event => {
                if (event.detail === 0) this.armPlacement(this._armedKey === preset.key ? null : preset.template);
            });
            this._addButtons[preset.key] = chip;
            tray.appendChild(chip);
        }
        // These are light alone: a lamp that is seen is a model with its light in it.
        const words = text => window.I18n ? window.I18n.tText(text) : text;
        const fitting = this._el('button', 'rr-btn-secondary lit-fitting', words('Build a light fitting'));
        fitting.type = 'button';
        fitting.title = words('A lamp you can see, with its light inside: ceiling panels, pendants, wall lamps. Save it in the Prop Builder, then place it with the Models tool and it hangs itself.');
        fitting.addEventListener('click', () => this._buildFitting());
        card.body.appendChild(fitting);
        return card.section;
    }

    /** The Prop Builder, opened on its light fittings. */
    _buildFitting() {
        const manager = window.reactor?.forgeManager;
        if (!manager || !window.RRLampProp || typeof PropBuilder === 'undefined') return;
        const builder = manager.propBuilder || (manager.propBuilder = new PropBuilder());
        if (builder.recipe?.kind !== 'lamp') {
            builder._undo.push(JSON.stringify(builder.recipe));
            builder.recipe = RRLampProp.normalize({ preset: 'panel' });
            builder.name = window.I18n ? window.I18n.tText('Ceiling panel') : 'Ceiling panel';
            builder._redo = [];
            builder._committed = JSON.stringify(builder.recipe);
        }
        builder.search = '';
        builder.folded['cat:lightfittings'] = false;
        builder.tab = 'shape';
        manager.openTool('prop-builder');
        // (Once its window has laid the list out.)
        setTimeout(() => builder.root?.querySelector('.rr-prop-type.is-active')?.scrollIntoView({ block: 'center' }), 300);
    }

    /** A hex colour pushed toward white (positive) or black (negative). */
    _shade(hex, amount) {
        const n = this._colourNumber(hex);
        const channel = shift => {
            const value = (n >> shift) & 0xff;
            const moved = amount >= 0
                ? value + (255 - value) * amount
                : value * (1 + amount);
            return Math.round(Math.max(0, Math.min(255, moved)));
        };
        return '#' + ((channel(16) << 16) | (channel(8) << 8) | channel(0))
            .toString(16).padStart(6, '0');
    }

    /**
     * A chip's face, in the app's own icon language: near-black ink drawn
     * fat under every shape, a saturated three-stop gradient in the preset's
     * colour on top, and a bright rim — the toolbar's sticker look.
     */
    _presetIcon(preset) {
        const holder = this._el('span');
        holder.style.cssText = 'width:30px;height:30px;display:block;pointer-events:none;';
        const colour = preset.template.color;
        const id = 'lit-' + preset.key;
        holder.innerHTML = '<svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">'
            + '<defs><linearGradient id="' + id + '" x1="14" y1="8" x2="50" y2="58" gradientUnits="userSpaceOnUse">'
            + '<stop stop-color="' + this._shade(colour, 0.6) + '"/>'
            + '<stop offset=".5" stop-color="' + colour + '"/>'
            + '<stop offset="1" stop-color="' + this._shade(colour, -0.55) + '"/>'
            + '</linearGradient><linearGradient id="' + id + '-metal" x2="0.7" y2="1">'
            + '<stop stop-color="#075cdd"/><stop offset=".5" stop-color="#072b95"/><stop offset="1" stop-color="#03102a"/>'
            + '</linearGradient></defs>'
            + this._presetSvg(preset.key, 'url(#' + id + ')', colour)
            + '</svg>';
        return holder;
    }

    _presetSvg(key, fill, colour) {
        const INK = '#01030a';
        const metal = d => `<path d="${d}" fill="url(#lit-${key}-metal)" stroke="${INK}" stroke-width="5"/><path d="${d}" fill="none" stroke="#24bdf3" stroke-width="1.5"/>`;
        const glow = d => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="4"/><path d="${d}" fill="none" stroke="${this._shade(colour, 0.6)}" stroke-width="1.2"/>`;
        const line = (d, color = colour, width = 2) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
        const base = metal('M19 54H45L50 60H14Z');
        switch (key) {
            case 'fluorescent': return metal('M8 10H56L61 15V49L56 54H8L3 49V15Z')
                + glow('M13 17H22V47H13Z') + glow('M27 17H36V47H27Z') + glow('M41 17H50V47H41Z')
                + line('M10 24H53M10 40H53', '#075cdd', 2);
            case 'compound': return metal('M26 29H38V52H26Z') + line('M13 19L32 39L51 19', '#24bdf3', 4)
                + glow('M7 8H19V20H7Z') + glow('M45 8H57L51 23Z')
                + metal('M22 40H42L47 48L42 56H22L17 48Z') + line('M25 48H39', '#ffffff', 3);
            case 'spot': return glow('M25 24L8 57H56L39 24Z')
                + line('M28 32L20 51M36 32L44 51', '#ffffff', 1)
                + metal('M17 7H47L51 13L45 29H19L13 13Z') + glow('M22 19H42L39 26H25Z');
            case 'downlight': return glow('M22 19L9 55H55L42 19Z') + line('M27 24L20 50M37 24L44 50', '#ffffff', 1)
                + metal('M6 5H58V12H44L40 21H24L20 12H6Z') + glow('M25 16H39L37 21H27Z');
            case 'focus': return glow('M29 26L22 50H42L35 26Z') + line('M32 28V46', '#ffffff', 1.5)
                + line('M12 55C20 60 44 60 52 55', '#24bdf3', 3)
                + metal('M29 3H35V9H29Z') + metal('M24 9H40V25L36 29H28L24 25Z') + glow('M27 23H37L35 28H29Z');
            case 'glowstrip': return metal('M5 39H59V52H5Z') + glow('M10 42H54V48H10Z') + line('M14 45H50', '#ffffff', 1.5)
                + line('M14 32V24M26 32V16M38 32V16M50 32V24', INK, 6) + line('M14 32V24M26 32V16M38 32V16M50 32V24', colour, 3);
            case 'wallwash': return metal('M50 4H59V60H50Z') + glow('M18 15L50 12V54L46 50Z') + line('M24 17L49 40M27 16L49 26', '#ffffff', 1)
                + metal('M4 5H22L25 11L18 21L4 13Z') + glow('M15 17L22 10L25 12L18 21Z');
            case 'candle': return base + metal('M22 31H42V50L37 55H27L22 50Z')
                + glow('M31 4L43 19L38 30H25L21 21L28 15Z') + line('M32 15L29 25', '#ffffff', 2)
                + line('M27 37V48M37 37V48', '#24bdf3');
            case 'lamp': return base + metal('M28 44H36V54H28Z')
                + metal('M23 8H41L48 19V41L40 48H24L16 41V19Z')
                + glow('M24 19H40V39L36 43H28L24 39Z') + line('M20 16H44M19 33H45', '#24bdf3');
            case 'neon': return metal('M10 10H54L60 16V48L54 54H10L4 48V16Z')
                + line('M13 42V22L20 16H44L51 23V39L44 46H20', INK, 9)
                + line('M13 42V22L20 16H44L51 23V39L44 46H20', colour, 5)
                + line('M14 39V23L21 17H43', '#fff1fb', 1.5);
            case 'alarm': return base + metal('M17 45L21 24L28 18H36L43 24L47 45Z')
                + glow('M24 39L27 26H37L40 39Z') + line('M32 4V12M10 12L17 18M54 12L47 18', colour, 3)
                + line('M22 48H42', '#24bdf3', 2);
            case 'screen': return base + metal('M27 43H37V54H27Z')
                + metal('M8 7H56L60 11V40L55 45H9L4 40V11Z')
                + glow('M12 15H52V35H12Z') + line('M17 21H34M17 26H44M17 31H27', '#ffffff', 1.5);
            case 'torch': return glow('M29 24L34 3L61 19L43 32Z')
                + metal('M6 47L25 20L32 19L47 30L47 37L27 59H18Z')
                + glow('M26 22L43 33L39 39L22 28Z') + line('M15 43L26 51M19 37L31 45', '#24bdf3');
            case 'laser': return line('M16 48L54 10', INK, 9) + line('M16 48L54 10', colour, 5)
                + line('M18 46L52 12', '#ffffff', 1.5)
                + metal('M4 42L13 33L30 50L21 60H11L4 53Z')
                + glow('M15 36L27 48L31 44L19 32Z') + line('M42 5H59V22M42 13V22H51', '#24bdf3');
            case 'sun': return line('M32 3V13M32 51V61M3 32H13M51 32H61M12 12L19 19M45 45L52 52M52 12L45 19M19 45L12 52', INK, 7)
                + line('M32 3V13M32 51V61M3 32H13M51 32H61M12 12L19 19M45 45L52 52M52 12L45 19M19 45L12 52', colour, 3.5)
                + glow('M32 17A15 15 0 1 1 31.9 17Z')
                + line('M25 29A9 9 0 0 1 35 24', '#ffffff', 2);
            case 'streetlamp': return base + metal('M21 55V9L27 3H50L56 9V16H28V55Z')
                + glow('M38 19L29 44H59L50 19Z') + metal('M34 13H54V23H34Z')
                + line('M25 21V48', '#24bdf3');
            default: return metal('M22 9H42L55 22V42L42 55H22L9 42V22Z')
                + glow('M25 20H39L44 25V39L39 44H25L20 39V25Z')
                + line('M32 3V14M32 50V61M3 32H14M50 32H61', '#24bdf3', 3)
                + line('M27 25H35L39 29', '#ffffff', 2);
        }
    }

    /** Choose a type without creating a light; only a map drop commits it. */
    _chipDown(event, preset) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        this._cancelChipDrag?.();
        const map = this.map(), chip = event.currentTarget;
        const start = { x: event.clientX, y: event.clientY };
        let dragging = false;
        const cleanup = () => {
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', cancel, true);
            window.removeEventListener('blur', cancel);
            this._cancelChipDrag = null;
        };
        const cancel = () => { cleanup(); this.armPlacement(null); };
        const move = e => {
            if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
            if (!dragging) { dragging = true; this.armPlacement(preset.template); }
            this._ghostFromClient(e.clientX, e.clientY);
        };
        const up = e => {
            cleanup();
            if (!this.active || this.map() !== map) { this.armPlacement(null); return; }
            if (dragging) {
                const at = this._tileFromClient(e.clientX, e.clientY);
                this.armPlacement(null);
                if (at) this.place(preset.template, at.x, at.y);
                e.stopPropagation();
            } else if (chip.contains(document.elementFromPoint(e.clientX, e.clientY))) {
                this.armPlacement(this._armedKey === preset.key ? null : preset.template);
            }
        };
        this._cancelChipDrag = cancel;
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', cancel, true);
        window.addEventListener('blur', cancel);
    }

    _syncAddButtons() {
        for (const [key, button] of Object.entries(this._addButtons || {})) {
            const armed = this._armedKey === key;
            button.classList.toggle('active', armed);
            button.setAttribute('aria-pressed', String(armed));
            button.style.outline = armed ? '2px solid var(--color-accent)' : '';
        }
        // The cursor says what a click will do, on both canvases.
        const cursor = this.placing ? 'crosshair' : 'default';
        const container = this.tilemapManager?.container;
        if (container) container.cursor = cursor;
        const surface = this._bound3D;
        if (surface && surface.style) surface.style.cursor = cursor;
        if (this._statusHost) {
            const label = this._presets().find(p => p.key === this._armedKey)?.label || this._typeLabel(this.placing);
            this._statusHost.textContent = this.placing ? label + ': ' + this._k('lit.placing') : '';
            this._statusHost.style.display = this.placing ? '' : 'none';
        }
        if (!this.placing && this._ghost) this._ghost.visible = false;
    }

    /** A transient hint in the status slot; placement narration outranks it. */
    _flashStatus(text) {
        if (!this._statusHost || this.placing) return;
        this._statusHost.textContent = text;
        this._statusHost.style.display = '';
        this._statusHost.style.background = 'var(--color-bg-input)';
        this._statusHost.style.color = 'var(--color-text)';
        clearTimeout(this._flashTimer);
        this._flashTimer = setTimeout(() => {
            if (!this._statusHost || this.placing) return;
            this._statusHost.style.display = 'none';
            this._statusHost.style.background = 'var(--color-accent)';
            this._statusHost.style.color = 'var(--color-bg-deep)';
        }, 2600);
    }

    _syncPanel() {
        if (!this._panel) return;
        // The count doubles as a truth meter: a map that should have ten
        // lights showing "· 0" says the session is looking at stale data.
        if (this._titleHost) {
            this._titleHost.textContent = this._k('lit.title') + ' · ' + RRMapLights.fixtures(this.map()).length;
        }
        if (this._listMeta) this._listMeta.textContent = String(RRMapLights.fixtures(this.map()).length);
        this._syncList();
        this._syncProps();
        this._syncAmbientControls();
    }

    _syncAmbientControls() {
        if (!this._ambientControls) return;
        const ambient = this.ambient();
        const { level, readout, colour } = this._ambientControls;
        level.value = String(Math.round(ambient.ambient * 100));
        level.__rrPaint?.();
        readout.textContent = level.value + '%';
        if (colour.setValue) colour.setValue(ambient.ambientColour); else colour.value = ambient.ambientColour;
        this._syncFogControls();
    }

    _typeLabel(type) {
        return this._k(type === 'spot' ? 'lit.spot' : type === 'beam' ? 'lit.beam' : 'lit.point');
    }

    _syncList() {
        const host = this._listHost;
        if (!host) return;
        host.replaceChildren();
        const lights = RRMapLights.fixtures(this.map());
        const selected = this.selected();
        if (!lights.length) {
            // The empty state is the manual: make it read like one.
            host.appendChild(this._el('div', 'lit-empty', this._k('lit.empty')));
            return;
        }
        for (const raw of lights) {
            const light = typeof RRMapLights !== 'undefined'
                ? RRMapLights.normalize(raw, raw.id || 'light') : raw;
            const active = light.id === this.selectedId || (light.compoundId && light.compoundId === selected?.compoundId);
            const row = this._el('button', 'lit-list-row' + (active ? ' selected' : ''));
            row.type = 'button';
            const swatch = this._el('span', 'lit-swatch-dot');
            swatch.style.background = light.color;
            swatch.style.opacity = light.on ? '1' : '0.3';
            row.appendChild(swatch);
            row.appendChild(this._el('span', 'lit-list-name', light.compoundId
                ? (light.compoundName || this._k('lit.preset.compound'))
                : light.id + (light.tag ? ' #' + light.tag : '')));
            row.appendChild(this._el('span', 'lit-list-kind', light.compoundId
                ? String(RRMapLights.members(this.map(), light.id).length) + ' ' + this._k('lit.components')
                : this._typeLabel(light.type)));
            row.addEventListener('click', () => { if (!active) this.select(light.id); });
            host.appendChild(row);
        }
    }

    /**
     * The tag control: a dropdown of every tag on the map, the presets'
     * tags, none, and "new", which turns into a field for the name.
     */
    _tagControl(light, commitTag) {
        const NEW = '*new*';
        // A stamped building's light from before lights carried the building's number keeps it when its tag changes.
        const legacy = !light.structure && /^structure:(\d+)$/.exec(String(light.tag || ''));
        const commit = patch => commitTag(legacy ? Object.assign({ structure: Number(legacy[1]) }, patch) : patch);
        const known = new Set(typeof RRMapLights !== 'undefined' ? RRMapLights.tags(this.map()) : []);
        for (const preset of this._presets()) if (preset.template.tag) known.add(preset.template.tag);
        if (light.tag) known.add(light.tag);
        const options = [['', this._k('lit.tagNone')]]
            .concat(Array.from(known).sort().map(tag => [tag, '#' + tag]))
            .concat([[NEW, this._k('lit.tagNew')]]);
        const host = this._el('div');
        const select = this._select(options, light.tag || '', value => {
            if (value !== NEW) {
                commit({ tag: value });
                return;
            }
            const field = this._el('input', 'lit-input');
            field.type = 'text';
            field.placeholder = this._k('lit.tagPlaceholder');
            field.maxLength = 40;
            field.spellcheck = false;
            let done = false;
            const finish = keep => {
                if (done) return;
                done = true;
                const tag = keep ? field.value.trim().replace(/^#+/, '') : '';
                if (tag) commit({ tag });
                else this._syncProps();
            };
            field.addEventListener('keydown', event => {
                if (event.key === 'Enter') { event.preventDefault(); finish(true); }
                if (event.key === 'Escape') { event.preventDefault(); finish(false); }
                event.stopPropagation();
            });
            field.addEventListener('blur', () => finish(true));
            host.replaceChildren(field);
            field.focus();
        });
        host.appendChild(select);
        return host;
    }

    _buildCompoundControls(parent, light) {
        const map = this.map(), parts = RRMapLights.members(map, light.id);
        const body = this._group(parent, this._k('lit.components'), 'components');
        const name = this._input('text', light.compoundName || this._k('lit.preset.compound'), input => {
            this.pushUndo();
            for (const part of RRMapLights.members(map, light.id)) RRMapLights.update(map, part.id, { compoundName: input.value.trim() });
            this._changed();
        });
        name.maxLength = 80;
        body.appendChild(this._row(this._k('lit.compoundName'), name));
        const component = this._select(parts.map((part, index) => [part.id,
            (index + 1) + '. ' + this._typeLabel(part.type) + ' · ' + part.id]), light.id, id => this.select(id));
        component.classList.add('lit-component-select');
        body.appendChild(this._row(this._k('lit.component'), component));
        const row = this._el('div', 'lit-component-add');
        const types = this._select(['point', 'spot', 'beam'].map(type => [type, this._typeLabel(type)]), 'point', () => {});
        types.setAttribute('aria-label', this._k('lit.type'));
        const add = this._el('button', 'rr-btn-secondary', this._k('lit.addComponent'));
        add.type = 'button';
        add.addEventListener('click', () => {
            this.pushUndo();
            const source = RRMapLights.get(map, light.id);
            if (!source) return;
            const part = RRMapLights.add(map, { type: types.value, x: source.x, y: source.y, height: source.height,
                color: source.color, compoundId: source.compoundId, compoundName: source.compoundName,
                attach: source.attach, tag: source.tag, pitch: types.value === 'spot' ? -60 : 0 });
            this.selectedId = part.id;
            this._activeGroup = 'components';
            this._changed();
        });
        row.append(types, add);
        body.appendChild(row);
        const remove = this._el('button', 'rr-btn-secondary lit-component-remove', this._k('lit.removeComponent'));
        remove.type = 'button';
        remove.disabled = parts.length < 2;
        remove.addEventListener('click', () => {
            this.pushUndo();
            RRMapLights.remove(map, light.id);
            this.selectedId = parts.find(part => part.id !== light.id)?.id || null;
            this._changed();
        });
        body.appendChild(remove);
        const hint = this._el('div', 'lit-component-hint', this._k('lit.componentHint'));
        body.appendChild(hint);
    }

    _syncProps() {
        const host = this._propsHost;
        if (!host) return;
        host.replaceChildren();
        const selected = this.selected();
        const map = this.map();
        if (!selected || !map || typeof RRMapLights === 'undefined') return;
        const light = RRMapLights.normalize(selected, selected.id);
        const commit = patch => this._endGesture(patch);
        const numberInput = (key, value, min, max, step) => {
            const input = this._input('number', String(value), field => {
                const n = Number(field.value);
                commit({ [key]: Number.isFinite(n) ? n : value });
            });
            input.setAttribute('data-no-stepper', '');
            input.min = String(min);
            input.max = String(max);
            input.step = String(step);
            return input;
        };
        const aimed = light.type !== 'point';

        const card = this._section(light.compoundId ? light.compoundName || this._k('lit.preset.compound') : this._k('lit.selected'), this._typeLabel(light.type));
        const body = card.body;

        if (light.compoundId) this._buildCompoundControls(body, light);

        // Identity: the id events address the light by, and what kind it is.
        const id = this._input('text', light.id, field => this._renameSelected(field));
        id.classList.add('lit-id-input');
        id.maxLength = 40;
        id.spellcheck = false;
        id.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); id.blur(); }
            event.stopPropagation();
        });
        body.appendChild(this._row(this._k(light.compoundId ? 'lit.componentId' : 'lit.id'), id));
        body.appendChild(this._row(this._k('lit.type'), this._typeSelect(light, commit)));

        // The light itself.
        const look = this._group(body, this._k('lit.section.light'), 'light');
        look.appendChild(this._row(this._k('lit.color'), this._colour(light.color,
            hex => this._liveUpdate({ color: hex }), hex => commit({ color: hex }))));
        look.appendChild(this._row(this._k('lit.intensity'), this._slider('intensity', light.intensity, 0, 4, 0.05)));
        // A sun hangs high and covers a map: its sliders reach that far.
        const sun = light.type === 'sun';
        look.appendChild(this._row(this._k('lit.radius'), this._slider('radius', light.radius, sun ? 10 : 0.1, sun ? 500 : 30, sun ? 1 : 0.1, { numberMax: sun ? 2000 : 200 })));
        if (sun) {
            // A sun follows the map's ambient (day, dusk, night) unless fixed.
            const follows = this._el('div', 'lit-flags');
            const wrap = this._el('label');
            const input = this._input('checkbox', '', field => commit({ daylight: field.checked ? 'auto' : 'fixed' }));
            input.checked = light.daylight !== 'fixed';
            wrap.append(input, this._el('span', '', this._k('lit.daylight')));
            follows.appendChild(wrap);
            look.append(follows, this._el('div', 'lit-note', this._k('lit.daylightHint')));
        }
        if (light.type === 'spot') {
            look.appendChild(this._row(this._k('lit.angle'), this._slider('angle', light.angle, 1, 179, 1)));
        }
        if (light.type === 'beam') {
            look.appendChild(this._row(this._k('lit.width'), this._slider('width', light.width, 0.005, 1, 0.005, { numberMax: 5 })));
        }

        // Where it stands: X and Y in tiles (offsets from the carrier when
        // attached, and the heading says so), Z the height off the ground.
        const attached = !!light.attach;
        const positionTitle = !attached ? 'lit.position'
            : light.attach.player ? 'lit.offsetPlayer' : 'lit.offsetEvent';
        const position = this._group(body, this._k(positionTitle), 'position');
        const spanX = attached ? [-10, 10] : [0, Math.max(1, map.width || 1)];
        const spanY = attached ? [-10, 10] : [0, Math.max(1, map.height || 1)];
        position.appendChild(this._row(this._k('lit.x'), this._slider('x', light.x, spanX[0], spanX[1], 0.05, { numberMin: -10000, numberMax: 10000 })));
        position.appendChild(this._row(this._k('lit.y'), this._slider('y', light.y, spanY[0], spanY[1], 0.05, { numberMin: -10000, numberMax: 10000 })));
        position.appendChild(this._row(this._k('lit.height'), this._slider('height', light.height, 0, light.type === 'sun' ? 400 : 12, light.type === 'sun' ? 1 : 0.05, { numberMax: 512 })));

        // Which way it aims — nothing to aim on a point light.
        if (aimed) {
            const rotation = this._group(body, this._k('lit.rotation'), 'rotation');
            rotation.appendChild(this._row(this._k('lit.yaw'), this._slider('yaw', light.yaw, -180, 180, 1, { numberMin: -100000, numberMax: 100000 })));
            // A sun shines from above only: the game reads level or higher as its default height, so the slider stops short of level.
            rotation.appendChild(this._row(this._k('lit.pitch'), this._slider('pitch', light.pitch, -90, sun ? -1 : 90, 1)));
        }

        // Motion in the light.
        const animation = this._group(body, this._k('lit.animation'), 'animation');
        animation.appendChild(this._row(this._k('lit.flicker'), this._slider('flicker', light.flicker, 0, 1, 0.05)));
        const pulse = this._input('checkbox', '', input => {
            commit({ pulse: input.checked ? { min: 0.6, max: 1, period: 90 } : null });
        });
        pulse.checked = !!light.pulse;
        animation.appendChild(this._row(this._k('lit.pulse'), pulse));
        if (light.pulse) {
            const pulseField = (key, labelKey, min, max, step) => {
                // Build the input directly (avoiding numberInput's own change listener that wrote stray top-level keys & double undo).
                const input = document.createElement('input');
                input.type = 'number';
                input.className = 'lit-input';
                input.min = String(min);
                input.max = String(max);
                input.step = String(step);
                input.value = String(light.pulse[key] ?? '');
                input.addEventListener('change', () => {
                    const next = Object.assign({}, light.pulse);
                    const n = Number(input.value);
                    next[key] = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : light.pulse[key];
                    commit({ pulse: next });
                });
                animation.appendChild(this._row(this._k(labelKey), input));
            };
            pulseField('min', 'lit.pulseMin', 0, 10, 0.05);
            pulseField('max', 'lit.pulseMax', 0, 10, 0.05);
            pulseField('period', 'lit.pulsePeriod', 2, 100000, 1);
        }

        // Who it belongs with, what it rides, and its switches.
        const group = this._group(body, this._k('lit.group'), 'grouping');
        group.appendChild(this._row(this._k('lit.tag'), this._tagControl(light, commit)));
        const attachOptions = [['', this._k('lit.attachNone')], ['player', this._k('lit.attachPlayer')]];
        for (const event of map.events || []) {
            if (!event) continue;
            attachOptions.push([String(event.id),
                'EV' + String(event.id).padStart(3, '0') + (event.name ? ' ' + event.name : '')]);
        }
        const attachValue = light.attach ? (light.attach.player ? 'player' : String(light.attach.event)) : '';
        group.appendChild(this._row(this._k('lit.attach'), this._select(attachOptions, attachValue, value => {
            commit({
                attach: !value ? null
                    : value === 'player' ? { player: true }
                        : { event: Number(value) }
            });
        })));
        const flags = this._el('div', 'lit-flags');
        // No "Blocked by walls" tick: the game's lighting never read it apart from "Casts shadows".
        // A file's `occlude` stays as it is.
        for (const [key, label] of [['on', 'lit.on'], ['shadow', 'lit.shadow']]) {
            const wrap = this._el('label');
            const input = this._input('checkbox', '', field => commit({ [key]: field.checked }));
            input.checked = !!light[key];
            wrap.append(input, this._el('span', '', this._k(label)));
            flags.appendChild(wrap);
        }
        // Two things the game reads that had no control. Each is written only when it differs from the
        // game's own default: a source is drawn unless the light is carried, and a carried cone or beam
        // turns with its carrier.
        const phrase = text => (typeof window !== 'undefined' && window.I18n?.tText ? window.I18n.tText(text) : text);
        const tick = (text, checked, onChange) => {
            const wrap = this._el('label');
            const input = this._input('checkbox', '', field => onChange(field.checked));
            input.checked = checked;
            wrap.append(input, this._el('span', '', phrase(text)));
            flags.appendChild(wrap);
        };
        const bodyDefault = !attached;
        tick('Show the source', light.body !== undefined ? light.body : bodyDefault,
            checked => commit({ body: checked === bodyDefault ? undefined : checked }));
        if (attached && (light.type === 'spot' || light.type === 'beam')) {
            tick('Turn with the carrier', light.followFacing !== false,
                checked => commit({ followFacing: checked ? undefined : false }));
        }
        group.appendChild(flags);

        const footer = this._footer(card.section);
        const duplicate = this._el('button', 'rr-btn-secondary', this._k('lit.duplicate'));
        duplicate.type = 'button';
        duplicate.addEventListener('click', () => this.duplicateSelected());
        const remove = this._el('button', 'rr-btn-secondary', this._k('lit.delete'));
        remove.type = 'button';
        remove.addEventListener('click', () => this.removeSelected());
        footer.append(duplicate, remove);

        host.appendChild(card.section);
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = LightingManager;
}
