/**
 * ParticlesManager - the visual Particles tool for 3D maps.
 *
 * Pick a type (fireflies, smoke, fire, rain... or a picture of one's own),
 * click the map, and adjust it while it plays in the 3D view. A click on a roof, a wall or a model lands there, so smoke
 * stands on the chimney that was clicked. Every emitter wears a ring while
 * the tool is up: click one to select it, drag it to move it.
 *
 * Data lives in the map sidecar through RRMapParticles; the drawing is the
 * runtime's own (reactor_3d_particles.js). It is a slot of the Build bar's
 * Objects group and an entry of the Tools menu, as Lighting is, and wears
 * Lighting's panel styles.
 */
class ParticlesManager {
    /** How near a ring's middle a press must be to take it, in screen pixels. */
    static GRIP = 26;
    /** The panel's sliders: field: label key, lowest, highest, step. Amount's highest is its type's own. */
    static SLIDERS = {
        amount: ['part.amount', 1, 0, 1], size: ['part.size', 0.05, 4, 0.05], opacity: ['part.opacity', 0, 1, 0.05], height: ['lit.height', -5, 30, 0.05],
        area: ['part.area', 0, 25, 0.1], rise: ['part.rise', 0, 20, 0.1], speed: ['part.speed', 0, 3, 0.05], life: ['part.life', 0.2, 20, 0.1],
        sway: ['part.sway', 0, 3, 0.05], windX: ['part.windX', -15, 15, 0.1], windY: ['part.windY', -15, 15, 0.1],
        sizeStart: ['part.sizeStart', 0, 3, 0.05], sizeEnd: ['part.sizeEnd', 0, 3, 0.05], vary: ['part.vary', 0, 1, 0.05], stretch: ['part.stretch', 0.1, 20, 0.1],
        spin: ['part.spin', 0, 2, 0.05], twinkle: ['part.twinkle', 0, 1, 0.05],
        columns: ['part.columns', 1, 16, 1], rows: ['part.rows', 1, 16, 1], frameRate: ['part.frameRate', 0, 30, 1]
    };
    static CHECKS = { glow: 'part.glow', lit: 'part.lit', tilt: 'part.tilt', pixel: 'part.pixel' };
    static CHOICES = {
        motion: ['part.motion', { up: 'part.up', down: 'part.down', float: 'part.float' }],
        shape: ['part.shape', { circle: 'part.circle', square: 'part.square', ring: 'part.ring' }]
    };
    /** What is under each of the panel's folds; what is not stands above them. */
    static FOLDS = [
        ['movement', 'part.movement', ['motion', 'rise', 'area', 'shape', 'speed', 'life', 'sway', 'windX', 'windY']],
        ['look', 'part.look', ['sizeStart', 'sizeEnd', 'vary', 'stretch', 'spin', 'tilt', 'twinkle', 'glow', 'lit']],
        ['frames', 'part.frames', ['pixel', 'columns', 'rows', 'frameRate']]
    ];

    constructor(projectController) {
        this.projectController = projectController;
        this.active = false;
        this.selectedId = null;
        this.placing = null;
        this._image = '';
        this._open = new Set(['movement']);
        this._undo = [];
        this._redo = [];
        this._rings = new Map();
        this._panel = null;
        this._gesture = false;
        this._onKeyDown = event => this._keyDown(event);
    }

    _k(key) { return typeof window !== 'undefined' && window.I18n ? window.I18n.t(key) : key; }
    map() { return (this.projectController?.tilemapManager || window.reactor?.tilemapManager)?.currentMap || null; }
    mapEditor3D() { return window.reactor?.mapEditor3D || this.projectController?.mapEditor3D || null; }
    _view() { const view = this.mapEditor3D(); return view?.isEnabled?.() ? view : null; }
    _surface() { const view = this._view(); return view ? view.inputSurface || view.canvas || null : null; }
    selected() { return this.selectedId ? RRMapParticles.get(this.map(), this.selectedId) : null; }

    //-------------------------------------------------------------------------
    // Mode

    setActive(enabled) {
        // A structure being built keeps no particles: the tool stays off its plot.
        if (enabled && window.reactor?.refuseInWorkshop?.('particles-tool')) return;
        if (enabled) window.reactor?.claimMapTool?.('particles');
        if (this.active === !!enabled) return;
        this.active = !!enabled;
        if (this.active) {
            const mapEditor = window.reactor?.mapEditor;
            this._resume = !!mapEditor?.enabled;
            mapEditor?.setEnabled?.(false);
            document.addEventListener('keydown', this._onKeyDown);
            this._buildPanel();
            this._watch();
        } else {
            this.arm(null);
            this._endDrag();
            this._bind(null);
            cancelAnimationFrame(this._raf);
            this._raf = null;
            document.removeEventListener('keydown', this._onKeyDown);
            this._destroyPanel();
            this._clearRings();
            const mapEditor = window.reactor?.mapEditor;
            if (mapEditor && this._resume) { mapEditor.setEnabled(true); mapEditor.setupMapInteraction?.(); }
            window.reactor?.releaseMapTool?.('particles');
        }
        this.syncHistoryButtons();
        this._redraw();
    }

    toggle() { this.setActive(!this.active); }

    /** Another map is open: the steps, the selection and the rings were the last one's. */
    mapChanged() {
        this._undo = [];
        this._redo = [];
        this._gesture = false;
        this._endDrag();
        this.arm(null);
        this.selectedId = null;
        this._clearRings();
        this._syncPanel();
    }

    /** The 3D view can be turned on and off with the tool up: its surface is followed, and the panel says which it is. */
    _watch() {
        if (!this.active) return;
        const surface = this._surface();
        if (surface !== this._bound) { this._bind(surface); this._syncPanel(); this._redraw(); }
        this._raf = requestAnimationFrame(() => this._watch());
    }

    _redraw() { this.mapEditor3D()?.requestRender?.(); }

    //-------------------------------------------------------------------------
    // Undo (one history with the map's other tools: main.js registers it)

    pushUndo(entry = null) {
        const map = this.map();
        if (!map) return;
        this._undo.push(entry || RRMapParticles.snapshot(map));
        if (this._undo.length > 100) this._undo.shift();
        this._redo = [];
        this.syncHistoryButtons();
    }

    undo() { this._step(this._undo, this._redo); }
    redo() { this._step(this._redo, this._undo); }
    canUndo() { return this._undo.length > 0; }
    canRedo() { return this._redo.length > 0; }

    _step(from, to) {
        const map = this.map();
        if (!map || !from.length) return;
        this._endDrag();
        this._gesture = false;
        to.push(RRMapParticles.snapshot(map));
        RRMapParticles.restore(map, from.pop());
        if (!this.selected()) this.selectedId = null;
        this._changed();
        this.syncHistoryButtons();
    }

    syncHistoryButtons() {
        const reactor = window.reactor, ui = reactor?.uiManager;
        if (!ui?.updateUndoRedoButtons) return;
        const owner = this.active ? this : reactor.mapEditor;
        ui.updateUndoRedoButtons(!!owner?.canUndo?.(), !!owner?.canRedo?.());
    }

    //-------------------------------------------------------------------------
    // Editing

    /** The next click places `type`, wearing `image` if one is given; null puts it down. */
    arm(type, image = '') {
        this.placing = type || null;
        this._image = this.placing ? image : '';
        if (this._bound) this._bound.style.cursor = this.placing ? 'crosshair' : '';
        for (const chip of this._chips || []) {
            const on = chip.dataset.type === this.placing;
            chip.classList.toggle('active', on);
            chip.setAttribute('aria-pressed', String(on));
            chip.style.outline = on ? '2px solid var(--color-accent)' : '';
        }
        this._syncStatus();
    }

    place(type, at, image = '') {
        const map = this.map(), own = RRMapParticles.TYPES[type];
        if (!map || !own || !at) return null;
        this.pushUndo();
        const made = RRMapParticles.add(map, { type, image, x: at.x, y: at.y, height: Math.round(((at.height || 0) + own.height) * 100) / 100 });
        this.selectedId = made ? made.id : null;
        this._changed();
        return made;
    }

    select(id) { this.selectedId = id || null; this._syncPanel(); this._redraw(); }

    removeSelected() {
        if (!this.selected()) return;
        this.pushUndo();
        RRMapParticles.remove(this.map(), this.selectedId);
        this.selectedId = null;
        this._changed();
    }

    duplicateSelected() {
        if (!this.selected()) return;
        this.pushUndo();
        const copy = RRMapParticles.duplicate(this.map(), this.selectedId);
        if (copy) this.selectedId = copy.id;
        this._changed();
    }

    /** The selected one's settings as its type starts with them; it stays where it is and keeps its picture. */
    resetSelected() {
        const entry = RRMapParticles.normalize(this.selected());
        if (!entry) return;
        const keep = {};
        for (const key of ['x', 'y', 'height', 'on', 'image', 'columns', 'rows', 'frameRate', 'pixel']) keep[key] = entry[key];
        this._commit(Object.assign(RRMapParticles.normalize({ type: entry.type }), entry.image ? ParticlesManager.wear(entry.type) : null, keep));
    }

    //-------------------------------------------------------------------------
    // Pictures (img/particles)

    /** What changes with a type's own shape gone for a picture: the picture shows its own colours and proportions. */
    static wear(type) {
        const own = RRMapParticles.TYPES[type], look = { color: '#ffffff', colorEnd: '' };
        if (own.stretch !== 1) Object.assign(look, { stretch: 1, size: 0.3 });
        return look;
    }

    _folder() {
        const project = this.projectController?.currentProject?.path;
        return project ? require('path').join(project, 'img', 'particles') : '';
    }

    _imageUrl(name) {
        const folder = name && typeof RRAssetFiles !== 'undefined' ? this._folder() : '';
        return folder ? RRAssetFiles.imageUrlFor(folder, name) : '';
    }

    /** Before each drawn frame of the 3D view, tool up or not: where the map's particles find their pictures. */
    supply3D() {
        const particles = typeof Reactor3D !== 'undefined' ? Reactor3D.Particles : null;
        if (!particles || particles === this._supplied) return;
        this._supplied = particles;
        particles.imageUrl = name => this._imageUrl(name);
        particles.onImage = () => this._redraw();
    }

    /** One of the project's particle pictures, or one brought in from the computer, handed to `use` by name. */
    chooseImage(current, use) {
        const folder = this._folder(), picker = window.reactor?.databaseEditorUI;
        if (!folder || typeof RRAssetFiles === 'undefined') return;
        let files = [];
        try { files = RRAssetFiles.listImageReferences(folder); } catch (error) { files = []; }
        if (!files.length || !picker?.showImagePicker) { this._importImage(use); return; }
        picker.showImagePicker(this._k('part.choose'), files, name => { if (name) use(name); }, name => RRAssetFiles.imageUrlFor(folder, name),
            current || undefined, { selectButtonLabel: this._k('part.use'), importButtonLabel: this._k('part.import'), onImport: () => this._importImage(use) });
    }

    async _importImage(use) {
        const map = this.map();
        try {
            const name = await window.reactor?.resourceManager?.importParticlePicture?.();
            // The file dialog can stay open while another map is.
            if (name && this.active && this.map() === map) use(name);
        } catch (error) {
            const message = String(error && error.message || error);
            if (typeof RRDialog !== 'undefined') RRDialog.alert(message, { title: this._k('part.title'), kind: 'error' });
            else console.error(message);
        }
    }

    /** The selected one wears `name`, or its type's own shape again for "". */
    setImage(id, name) {
        const entry = id === this.selectedId ? RRMapParticles.normalize(this.selected()) : null;
        if (!entry || entry.image === name) return;
        const own = RRMapParticles.TYPES[entry.type], patch = { image: name, columns: 1, rows: 1 };
        if (!entry.image) Object.assign(patch, ParticlesManager.wear(entry.type));
        else if (!name) for (const key of Object.keys(ParticlesManager.wear(entry.type))) patch[key] = own[key];
        if (name) this._open.add('frames');
        this._commit(patch);
    }

    /** A control being dragged: one undo step for the whole drag, and the panel left alone so it keeps its focus. */
    _live(patch) {
        if (!this.selected()) return;
        if (!this._gesture) { this.pushUndo(); this._gesture = true; }
        RRMapParticles.update(this.map(), this.selectedId, patch);
        this._redraw();
    }

    _commit(patch) {
        if (!this.selected()) return;
        if (!this._gesture) this.pushUndo();
        this._gesture = false;
        RRMapParticles.update(this.map(), this.selectedId, patch);
        this._changed();
    }

    _changed() { this._syncPanel(); this._redraw(); }

    //-------------------------------------------------------------------------
    // The 3D view

    /**
     * Where the pointer meets the map or a model: x and y as a placed model's, and how high over the bare ground.
     * Null off the map's surface.
     */
    pointAt(clientX, clientY) {
        const view = this._view(), map = this.map();
        if (!view?.groundPointAt || !map || typeof Reactor3D === 'undefined' || !Reactor3D.Particles) return null;
        const at = view.groundPointAt(clientX, clientY, 0.5);
        if (!at) return null;
        const hit = view.raycastMapMeshes?.();
        let point = hit ? hit.point : null, distance = hit ? hit.distance : Infinity;
        const id = view.propAt?.(clientX, clientY, true);
        const model = id ? view.propObject?.(id) : null;
        const found = model ? view._raycaster.intersectObject(model, true).find(h => !h.object.userData?.__reactorOverlay) : null;
        if (found && found.distance < distance) point = found.point;
        if (!point) return Object.assign(at, { height: 0 });
        const x = Math.round((point.x - 0.5) * 100) / 100, y = Math.round((point.z - 0.5) * 100) / 100;
        if (x < -0.5 || y < -0.5 || x >= map.width - 0.5 || y >= map.height - 0.5) return null;
        return { x, y, height: Math.max(0, Math.round((point.y - Reactor3D.Particles.groundAt(map, x, y)) * 100) / 100) };
    }

    /** An emitter's source in the 3D world. */
    _world(entry) {
        return { x: entry.x + 0.5, y: Reactor3D.Particles.groundAt(this.map(), entry.x, entry.y) + entry.height, z: entry.y + 0.5 };
    }

    /** The emitter whose ring is under the pointer, the nearest to it when several are. */
    emitterAt(clientX, clientY) {
        const view = this._view();
        if (!view?.camera || !view.canvas || typeof THREE === 'undefined' || typeof Reactor3D === 'undefined' || !Reactor3D.Particles) return null;
        const rect = view.canvas.getBoundingClientRect(), v = new THREE.Vector3();
        let best = null, near = ParticlesManager.GRIP;
        for (const raw of RRMapParticles.list(this.map())) {
            const entry = RRMapParticles.normalize(raw);
            if (!entry) continue;
            const at = this._world(entry);
            v.set(at.x, at.y, at.z).project(view.camera);
            if (v.z > 1) continue;
            const off = Math.hypot(rect.left + (v.x + 1) / 2 * rect.width - clientX, rect.top + (1 - v.y) / 2 * rect.height - clientY);
            if (off < near) { near = off; best = entry; }
        }
        return best;
    }

    _bind(surface) {
        if (this._bound && this._onDown) this._bound.removeEventListener('pointerdown', this._onDown, true);
        if (this._bound) this._bound.style.cursor = '';
        this._bound = surface;
        if (!surface) return;
        // Capture phase, taking only what is the tool's: turning and moving the view keep working.
        this._onDown = event => this._down(event);
        surface.addEventListener('pointerdown', this._onDown, true);
        if (this.placing) surface.style.cursor = 'crosshair';
    }

    _down(event) {
        if (!this.active || event.button !== 0) return;
        if (this.placing) {
            const at = this.pointAt(event.clientX, event.clientY);
            if (at) {
                const type = this.placing, image = this._image;
                if (!event.shiftKey) this.arm(null);
                this.place(type, at, image);
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        const hit = this.emitterAt(event.clientX, event.clientY);
        if (!hit) return;
        if (hit.id !== this.selectedId) this.select(hit.id);
        this._startDrag(event, hit);
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    _startDrag(event, entry) {
        this._endDrag();
        const view = this._view(), start = { x: event.clientX, y: event.clientY }, from = view.groundPointAt(start.x, start.y, 0.5);
        const map = this.map(), before = RRMapParticles.snapshot(map);
        let moved = false;
        const move = e => {
            if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
            const at = this._view()?.groundPointAt(e.clientX, e.clientY, 0.5);
            if (!at || !from || this.map() !== map) return;
            if (!moved) { moved = true; this.pushUndo(before); }
            RRMapParticles.update(map, entry.id, {
                x: Math.round(Math.max(0, Math.min(map.width - 1, entry.x + at.x - from.x)) * 100) / 100,
                y: Math.round(Math.max(0, Math.min(map.height - 1, entry.y + at.y - from.y)) * 100) / 100
            });
            this._redraw();
        };
        const up = () => { this._endDrag(); if (moved) this._changed(); };
        this._dragOff = () => {
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
        };
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
    }

    _endDrag() { this._dragOff?.(); this._dragOff = null; }

    /** Each drawn frame of the 3D view: a ring at every emitter's source while the tool is up, the selected one bright. */
    sync3D(mapScene) {
        const scene = this.active ? mapScene?.scene?.() : null;
        if (!scene || typeof THREE === 'undefined' || typeof Reactor3D === 'undefined' || !Reactor3D.Particles) return;
        const seen = new Set();
        for (const raw of RRMapParticles.list(this.map())) {
            const entry = RRMapParticles.normalize(raw);
            if (!entry) continue;
            seen.add(entry.id);
            let ring = this._rings.get(entry.id);
            if (!ring) {
                const material = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthTest: false, fog: false });
                ring = new THREE.Mesh(this._ringShape || (this._ringShape = new THREE.RingGeometry(0.26, 0.36, 32)), material);
                ring.rotation.x = -Math.PI / 2;
                ring.renderOrder = 30;
                ring.userData.__reactorOverlay = true;
                this._rings.set(entry.id, ring);
            }
            if (ring.parent !== scene) scene.add(ring);
            const at = this._world(entry), chosen = entry.id === this.selectedId;
            ring.position.set(at.x, at.y + 0.04, at.z);
            ring.scale.setScalar(this._ringScale(at));
            if (ring.userData.rrChosen !== chosen) {
                ring.userData.rrChosen = chosen;
                ring.material.color.set(chosen ? '#ffd34d' : '#ffffff');
                ring.material.opacity = chosen ? 0.95 : 0.45;
                Reactor3D.touchMaterial?.(ring.material);
            }
        }
        for (const [id, ring] of this._rings) if (!seen.has(id)) this._dropRing(id, ring);
    }

    /** Seen from far off a ring keeps some 14 pixels' radius, so it can still be found and clicked. */
    _ringScale(at) {
        const view = this._view(), camera = view?.camera, tall = view?.canvas?.clientHeight;
        if (!camera?.isPerspectiveCamera || !tall) return 1;
        const away = Math.hypot(camera.position.x - at.x, camera.position.y - at.y, camera.position.z - at.z);
        return Math.max(1, 14 * 2 * away * Math.tan(camera.fov * Math.PI / 360) / tall / 0.36);
    }

    _dropRing(id, ring) {
        if (ring.parent) ring.parent.remove(ring);
        ring.material.dispose();
        this._rings.delete(id);
    }

    _clearRings() {
        for (const [id, ring] of this._rings) this._dropRing(id, ring);
        this._ringShape?.dispose();
        this._ringShape = null;
    }

    //-------------------------------------------------------------------------
    // Keys

    _keyDown(event) {
        if (!this.active || event.defaultPrevented || window.reactor?.uiManager?.isEditorModalOpenForGlobalShortcuts?.()) return;
        if (event.key !== 'Escape') return;
        if (this.placing) this.arm(null);
        else if (this.selectedId) this.select(null);
        else return;
        event.preventDefault();
    }

    //-------------------------------------------------------------------------
    // Panel

    _el(tag, className, text) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }

    _section(title) {
        const section = this._el('div', 'lit-section'), header = this._el('div', 'lit-section-header');
        header.appendChild(this._el('span', '', title));
        const body = this._el('div', 'lit-section-body');
        section.append(header, body);
        return { section, body };
    }

    static ICONS = {
        fireflies: '<circle cx="7" cy="8" r="2"/><circle cx="17" cy="6" r="1.5"/><circle cx="15" cy="15" r="2.2"/><circle cx="6" cy="17" r="1.3"/>',
        steam: '<path d="M6 20c2-2-2-4 0-6s2-3 0-5M12 20c2-2-2-4 0-6s2-3 0-5M18 20c2-2-2-4 0-6s2-3 0-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
        fire: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 2 3 4 1-2 2-5 1-9z"/>',
        embers: '<circle cx="8" cy="18" r="2"/><circle cx="14" cy="14" r="1.7"/><circle cx="9" cy="10" r="1.3"/><circle cx="16" cy="7" r="1.1"/><circle cx="11" cy="4" r=".8"/>',
        sparkles: '<path d="M10 3l1.8 6.2L18 11l-6.2 1.8L10 19l-1.8-6.2L2 11l6.2-1.8zM18 14l.9 3.1L22 18l-3.1.9L18 22l-.9-3.1L14 18l3.1-.9z"/>',
        dust: '<circle cx="5" cy="7" r="1"/><circle cx="12" cy="5" r=".8"/><circle cx="18" cy="9" r="1.1"/><circle cx="9" cy="13" r="1.2"/><circle cx="16" cy="16" r=".9"/><circle cx="6" cy="18" r=".8"/><circle cx="12" cy="19" r="1"/>',
        rain: '<path d="M7 3l-2 7M14 3l-2 7M20 5l-2 7M9 13l-2 7M16 14l-2 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
        snow: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 3.5l3 2.5 3-2.5M9 20.5l3-2.5 3 2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
        leaves: '<path d="M20 3C9 3 4 8 4 14c0 2 .6 3.5 1.5 4.5L3 21l1 1 2.8-2.4C8 20 9 20 10 20 16 20 20 14 20 3zM7.5 17C10 13 13 10 16 8c-2.5 3-5 6-7.3 9z"/>',
        petals: '<path d="M12 21C6 17 5 9 9 4l3 2.5L15 4c4 5 3 13-3 17z"/>',
        bubbles: '<g fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="9" cy="14" r="6"/><circle cx="18" cy="7" r="3.5"/></g><circle cx="7" cy="12" r="1.2"/>',
        picture: '<path d="M3 5h18v14H3zM5 7v8l4-4 4 4 2-2 4 4V7z" fill-rule="evenodd"/><circle cx="15.5" cy="10" r="1.5"/>',
        smoke: '<path d="M8 21c-3-2-1-5 1-6s2-3 0-5 0-6 4-7M15 21c-2-2 0-4 1-5s1-3 0-4 0-4 2-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'
    };

    _buildPanel() {
        this._destroyPanel();
        const panel = this._panel = this._el('div', 'lighting-panel rr-accent-scrollbar');
        panel.id = 'particles-panel';
        const header = this._el('div', 'rr-modal-header rr-dock-head');
        header.appendChild(this._el('div', 'rr-modal-title rr-dock-head-title', this._k('part.title')));
        const close = this._el('button', 'rr-modal-close', '×');
        close.type = 'button';
        close.setAttribute('aria-label', window.I18n ? window.I18n.tText('Close') : 'Close');
        close.addEventListener('click', () => this.setActive(false));
        header.appendChild(close);
        panel.appendChild(header);

        const add = this._section(this._k('part.add'));
        const tray = this._el('div', 'lit-tray');
        this._chips = Object.keys(RRMapParticles.TYPES).map(type => {
            const chip = this._el('button', 'lit-chip');
            chip.type = 'button';
            chip.dataset.type = type;
            chip.style.cursor = 'pointer';
            chip.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">${ParticlesManager.ICONS[type]}</svg>`;
            chip.appendChild(this._el('span', '', this._k('part.' + type)));
            chip.addEventListener('click', () => {
                if (this.placing === type) this.arm(null);
                // A picture first, then where it goes.
                else if (type === 'picture') this.chooseImage('', name => this.arm('picture', name));
                else this.arm(type);
            });
            tray.appendChild(chip);
            return chip;
        });
        add.body.appendChild(tray);
        this._status = this._el('div', 'lit-note');
        add.body.appendChild(this._status);
        panel.appendChild(add.section);

        const placed = this._section(this._k('part.list'));
        this._list = this._el('div', 'lit-list');
        placed.body.appendChild(this._list);
        panel.appendChild(placed.section);
        this._props = this._el('div');
        panel.appendChild(this._props);

        if (!window.reactor?.dockMapPanel?.(panel)) (document.getElementById('workspace') || document.body).appendChild(panel);
        this.arm(this.placing);
        this._syncPanel();
    }

    _destroyPanel() {
        if (!this._panel) return;
        if (typeof RRColourPopover !== 'undefined') RRColourPopover.close();
        if (window.reactor?.undockMapPanel) window.reactor.undockMapPanel(this._panel);
        else this._panel.remove();
        this._panel = this._list = this._props = this._status = this._chips = null;
        this._gesture = false;
    }

    refreshLanguage() { if (this.active) this._buildPanel(); }

    _syncStatus() {
        if (!this._status) return;
        const view = this._view();
        this._status.textContent = !view ? this._k('part.needs3D') : this.placing ? this._k('lit.placing') : this._k('part.hint');
        for (const chip of this._chips || []) chip.disabled = !view;
    }

    _syncPanel() {
        if (!this._panel) return;
        this._syncStatus();
        const rows = RRMapParticles.list(this.map()).map(row => RRMapParticles.normalize(row)).filter(Boolean);
        this._list.replaceChildren();
        if (!rows.length) this._list.appendChild(this._el('div', 'lit-empty', this._k('part.empty')));
        const counted = {};
        for (const entry of rows) {
            counted[entry.type] = (counted[entry.type] || 0) + 1;
            const row = this._el('button', 'lit-list-row' + (entry.id === this.selectedId ? ' selected' : ''));
            row.type = 'button';
            const dot = this._el('span', 'lit-swatch-dot');
            dot.style.background = entry.color;
            dot.style.opacity = entry.on ? '1' : '0.3';
            row.append(dot, this._el('span', 'lit-list-name', this._k('part.' + entry.type) + ' ' + counted[entry.type]));
            row.addEventListener('click', () => this.select(entry.id));
            this._list.appendChild(row);
        }
        this._props.replaceChildren();
        const entry = rows.find(row => row.id === this.selectedId);
        if (entry) this._props.appendChild(this._buildProps(entry));
    }

    _row(label, control) {
        const row = this._el('label', 'lit-row'), name = this._el('span', '', label);
        // The column is narrow: the whole label on pointing at it.
        name.title = label;
        row.append(name, control);
        // A tick box keeps its own size in the wide column.
        if (control.type === 'checkbox') control.style.justifySelf = 'start';
        return row;
    }

    _buildProps(entry) {
        const { section, body } = this._section(this._k('part.' + entry.type));
        body.append(this._row(this._k('lit.on'), this._check('on', entry.on)), this._imageRow(entry), this._row(this._k('lit.color'), this._colour('color', entry.color)));
        // A second colour, while there is one.
        const shifts = this._el('input', 'lit-input');
        shifts.type = 'checkbox';
        shifts.checked = !!entry.colorEnd;
        shifts.addEventListener('change', () => this._commit({ colorEnd: shifts.checked ? RRMapParticles.TYPES[entry.type].colorEnd || entry.color : '' }));
        body.appendChild(this._row(this._k('part.shifts'), shifts));
        if (entry.colorEnd) body.appendChild(this._row(this._k('part.colorEnd'), this._colour('colorEnd', entry.colorEnd)));
        for (const key of ['amount', 'size', 'opacity', 'height']) body.appendChild(this._field(key, entry));
        for (const [id, title, keys] of ParticlesManager.FOLDS) {
            if (id === 'frames' && !entry.image) continue;
            const fold = this._el('details', 'lit-group'), inner = this._el('div', 'lit-group-body');
            fold.open = this._open.has(id);
            fold.addEventListener('toggle', () => { if (fold.isConnected) this._open[fold.open ? 'add' : 'delete'](id); });
            for (const key of keys) inner.appendChild(this._field(key, entry));
            if (id === 'frames') inner.appendChild(this._el('div', 'lit-note', this._k('part.framesNote')));
            fold.append(this._el('summary', 'lit-group-title', this._k(title)), inner);
            body.appendChild(fold);
        }
        const footer = this._el('div', 'lit-section-footer');
        for (const [label, act] of [['part.reset', () => this.resetSelected()], ['lit.duplicate', () => this.duplicateSelected()], ['lit.delete', () => this.removeSelected()]]) {
            const button = this._el('button', '', this._k(label));
            button.type = 'button';
            button.addEventListener('click', act);
            footer.appendChild(button);
        }
        section.appendChild(footer);
        return section;
    }

    /** One setting's row: a slider, a tick box or a list, as the tables above have it. */
    _field(key, entry) {
        const { SLIDERS, CHECKS, CHOICES } = ParticlesManager;
        if (CHECKS[key]) return this._row(this._k(CHECKS[key]), this._check(key, entry[key]));
        if (CHOICES[key]) {
            const [label, names] = CHOICES[key], select = this._el('select', 'lit-select');
            for (const value of Object.keys(names)) {
                const option = this._el('option', '', this._k(names[value]));
                option.value = value;
                select.appendChild(option);
            }
            select.value = entry[key];
            select.addEventListener('change', () => this._commit({ [key]: select.value }));
            return this._row(this._k(label), select);
        }
        const [label, min, max, step] = SLIDERS[key];
        // What falls is given how far it falls.
        return this._row(this._k(key === 'rise' && entry.motion === 'down' ? 'part.fall' : label), this._slider(key, entry[key], min, max || RRMapParticles.TYPES[entry.type].max, step));
    }

    _check(key, value) {
        const box = this._el('input', 'lit-input');
        box.type = 'checkbox';
        box.checked = value;
        box.addEventListener('change', () => this._commit({ [key]: box.checked }));
        return box;
    }

    _colour(key, value) {
        if (typeof RRColourPopover !== 'undefined') return RRColourPopover.swatch(value, next => this._live({ [key]: next }), next => this._commit({ [key]: next }));
        const input = this._el('input', 'lit-input');
        input.type = 'color';
        input.value = value;
        input.addEventListener('change', () => this._commit({ [key]: input.value }));
        return input;
    }

    /** The picture it wears, with a small view of it: a click picks another, × goes back to the type's own shape. */
    _imageRow(entry) {
        const row = this._el('div', 'lit-row'), wrap = this._el('div'), pick = this._el('button', 'lit-select');
        wrap.style.cssText = 'display: flex; gap: 4px; min-width: 0;';
        pick.type = 'button';
        pick.style.cssText = 'display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; cursor: pointer; text-align: start;';
        const url = this._imageUrl(entry.image);
        if (url) {
            const view = this._el('img');
            view.src = url;
            view.alt = '';
            view.style.cssText = 'width: 22px; height: 22px; object-fit: contain; flex: none;' + (entry.pixel ? ' image-rendering: pixelated;' : '');
            pick.appendChild(view);
        }
        const name = this._el('span', '', entry.image || this._k('part.choose'));
        name.style.cssText = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
        name.title = entry.image;
        pick.appendChild(name);
        pick.addEventListener('click', () => this.chooseImage(entry.image, chosen => this.setImage(entry.id, chosen)));
        wrap.appendChild(pick);
        if (entry.image) {
            const clear = this._el('button', 'lit-select', '×');
            clear.type = 'button';
            clear.style.cssText = 'width: 26px; flex: none; cursor: pointer;';
            clear.title = this._k('part.ownShape');
            clear.setAttribute('aria-label', this._k('part.ownShape'));
            clear.addEventListener('click', () => this.setImage(entry.id, ''));
            wrap.appendChild(clear);
        }
        row.append(this._el('span', '', this._k('part.image')), wrap);
        return row;
    }

    _slider(key, value, min, max, step) {
        const wrap = this._el('div', 'lit-slider'), range = this._el('input'), box = this._el('input', 'lit-input');
        range.type = 'range';
        box.type = 'number';
        box.setAttribute('data-no-stepper', '');
        for (const field of [range, box]) { field.min = String(min); field.max = String(max); field.step = String(step); field.value = String(value); }
        const paint = () => range.style.setProperty('--rr-fill', ((Number(range.value) - min) / (max - min) * 100).toFixed(1) + '%');
        paint();
        const read = field => (field.value.trim() !== '' && Number.isFinite(Number(field.value)) ? Number(field.value) : value);
        range.addEventListener('input', () => { box.value = range.value; paint(); this._live({ [key]: read(range) }); });
        range.addEventListener('change', () => this._commit({ [key]: read(range) }));
        box.addEventListener('change', () => this._commit({ [key]: read(box) }));
        wrap.append(range, box);
        return wrap;
    }
}

if (typeof window !== 'undefined') window.ParticlesManager = ParticlesManager;
if (typeof module !== 'undefined' && module.exports) module.exports = ParticlesManager;
