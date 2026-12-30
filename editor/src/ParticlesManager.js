/**
 * ParticlesManager - the visual Particles tool for 3D maps.
 *
 * Pick Fireflies or Smoke, click the map, and adjust it while it plays in
 * the 3D view. A click on a roof, a wall or a model lands there, so smoke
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
    /** The panel's sliders: field, label key, lowest, highest, step. Amount's highest is its type's own. */
    static FIELDS = [
        ['amount', 'part.amount', 1, 0, 1], ['size', 'part.size', 0.05, 4, 0.05], ['area', 'part.area', 0, 15, 0.1],
        ['rise', 'part.rise', 0, 15, 0.1], ['speed', 'part.speed', 0, 3, 0.05], ['opacity', 'part.opacity', 0, 1, 0.05],
        ['height', 'lit.height', -5, 30, 0.05]
    ];

    constructor(projectController) {
        this.projectController = projectController;
        this.active = false;
        this.selectedId = null;
        this.placing = null;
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

    arm(type) {
        this.placing = type || null;
        if (this._bound) this._bound.style.cursor = this.placing ? 'crosshair' : '';
        for (const chip of this._chips || []) {
            const on = chip.dataset.type === this.placing;
            chip.classList.toggle('active', on);
            chip.setAttribute('aria-pressed', String(on));
            chip.style.outline = on ? '2px solid var(--color-accent)' : '';
        }
        this._syncStatus();
    }

    place(type, at) {
        const map = this.map(), own = RRMapParticles.TYPES[type];
        if (!map || !own || !at) return null;
        this.pushUndo();
        const made = RRMapParticles.add(map, { type, x: at.x, y: at.y, height: Math.round(((at.height || 0) + own.height) * 100) / 100 });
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
                const type = this.placing;
                if (!event.shiftKey) this.arm(null);
                this.place(type, at);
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
            chip.addEventListener('click', () => this.arm(this.placing === type ? null : type));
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
        const row = this._el('label', 'lit-row');
        row.append(this._el('span', '', label), control);
        return row;
    }

    _buildProps(entry) {
        const { section, body } = this._section(this._k('part.' + entry.type));
        const on = this._el('input', 'lit-input');
        on.type = 'checkbox';
        on.checked = entry.on;
        on.addEventListener('change', () => this._commit({ on: on.checked }));
        body.appendChild(this._row(this._k('lit.on'), on));
        let colour;
        if (typeof RRColourPopover !== 'undefined') colour = RRColourPopover.swatch(entry.color, value => this._live({ color: value }), value => this._commit({ color: value }));
        else {
            colour = this._el('input', 'lit-input');
            colour.type = 'color';
            colour.value = entry.color;
            colour.addEventListener('change', () => this._commit({ color: colour.value }));
        }
        body.appendChild(this._row(this._k('lit.color'), colour));
        for (const [key, label, min, max, step] of ParticlesManager.FIELDS) {
            body.appendChild(this._row(this._k(label), this._slider(key, entry[key], min, max || RRMapParticles.TYPES[entry.type].max, step)));
        }
        const footer = this._el('div', 'lit-section-footer');
        for (const [label, act] of [['lit.duplicate', () => this.duplicateSelected()], ['lit.delete', () => this.removeSelected()]]) {
            const button = this._el('button', '', this._k(label));
            button.type = 'button';
            button.addEventListener('click', act);
            footer.appendChild(button);
        }
        section.appendChild(footer);
        return section;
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
