/**
 * BuildHotbar - building in the world, the way a survival game does it.
 *
 * A bar along the bottom of the 3D view: Select, then one slot per thing
 * you can put down (floor, wall, doorway, window, glass, stairs, ramp,
 * roof, pillar, fence, block, a shape, a screen, a light), an eraser that
 * takes things away, and a blueprint slot that stamps a saved building.
 * A panel at the side holds the specs of whatever is in hand or selected:
 * which way it faces, its material, its size and settings, a stair run's
 * steps, a screen's media, a light's colour, the blueprint to stamp.
 * Number keys pick slots, R turns, Q and E move the level, right-click
 * removes, a right-drag turns the view, Ctrl-drag lays a box, Ctrl+Z
 * undoes, Escape in Select with nothing selected leaves. Select picks a placed
 * piece up again: the panel then edits it, a drag moves it, a shape wears
 * handles to move, turn and size it, Delete removes it.
 *
 * The PieceBuilderManager stays the model (kind, mode, material, level,
 * strokes, selection, undo); this is its face.
 *
 * The bar has four groups, switched at its left end: Build (the above),
 * Terrain (the ground's brushes, dunes, the grounds painted over the floor
 * and the steep ground's material, rock, the water: pour, river, drain and a
 * sheet's look, the map's biome, and the land past its border), whose model
 * is the TerrainManager (rock is a shape the
 * PieceBuilderManager lays, shown here because it is ground), Foliage (grass, flowers, ferns and reeds painted on, and
 * bushes stood: the TerrainManager's foliage modes), and Models (3D models stood on the map: Select, Remove,
 * the Library, then the models in hand this session and on this map), whose
 * model is the ModelPropsManager. The panel shows the settings of whichever
 * is in hand; for Models it is the prop's own panel (placement, transform,
 * playback). Build's Select picks a placed model too, turning to Models.
 */
class BuildHotbar {
    constructor(projectController) {
        this.projectController = projectController;
        this.root = null;
        this.panel = null;
        this.visible = false;
        this._onKeyDown = event => { this.ctrlChanged(event.ctrlKey || event.metaKey); this.handleKey(event); };
        this._onCtrl = event => this.ctrlChanged(event.type === 'keyup' ? (event.ctrlKey || event.metaKey) && event.key !== 'Control' && event.key !== 'Meta' : false);
        // The map view's Surroundings tick changed: Beyond the Border says whether the land is shown.
        this._onSurroundView = () => { if (this.visible && this.group() === 'terrain' && this.activeSlot() === 'surround') this.renderTerrainPanel(); };
    }

    static PIECES = ['floor', 'wall', 'doorway', 'door', 'window', 'glass', 'stair', 'ladder', 'ramp', 'roof', 'pillar', 'fence', 'block'];
    static EXTRA = ['shape', 'hammer', 'blueprint'];
    /** A placed shape's panel tabs. */
    static SHAPE_TABS = ['size', 'offset', 'rotate'];
    static ROCK_PRESETS = { boulder: [3, 2, 3], rock: [4, 4, 4], cliff: [4, 8, 4], spire: [2, 8, 2], ledge: [6, 2, 3], slab: [6, 1, 6] };
    static SLOTS = ['select'].concat(BuildHotbar.PIECES, BuildHotbar.EXTRA);
    /** The Terrain group: the ground's brushes, the water, then the whole map's look and the land past its border. Each is a TerrainManager mode. */
    static TERRAIN = ['raise', 'lower', 'smooth', 'flatten', 'dunes', 'ground', 'terase', 'path', 'rock', 'tunnel', 'pour', 'river', 'drain', 'look', 'biome', 'sky', 'surround'];
    static TERRAIN_MODE = { raise: 'raise', lower: 'lower', smooth: 'smooth', flatten: 'flatten', dunes: 'dunes', ground: 'ground', path: 'path', tunnel: 'tunnel', terase: 'ground', pour: 'fill', river: 'river', drain: 'drain', look: 'look', biome: 'biome', sky: 'sky', surround: 'surround' };
    /**
     * The Objects group ('models' inside: the things set into the world whole, not the building pieces): the Library
     * first (a model is placed from it; the bar keeps no picture of each model, a row that would run out of room),
     * then Light (Lighting), Particles and Screen (Media Surfaces), Select and Remove (owner, 2026-11-21 and 2026-11-22).
     */
    static MODELS = ['library', 'light', 'particles', 'screen', 'mselect', 'mremove'];
    /** The Foliage group: four kinds painted as a density, then bushes. Each is a TerrainManager mode of the same name. */
    static FOLIAGE = ['grass', 'flowers', 'fern', 'reeds', 'bulbs', 'tendrils', 'crystals', 'bush', 'ferase'];
    /** Each group's eraser: the Build group's takes pieces away, the Terrain group's the painted ground, the Foliage group's every plant, the Models group's a model. */
    static ERASERS = ['hammer', 'terase', 'ferase', 'mremove'];
    /** The foliage kinds that are not Earth's, and their names. */
    static ALIEN_FOLIAGE = { bulbs: 'Bulbs', tendrils: 'Fronds', crystals: 'Crystals' };
    static GROUPS = ['build', 'terrain', 'foliage', 'models'];
    /** The Build group's keys, as Build binds them (PieceBuilderManager.handleKey, MapEditor3D's pointer). */
    static KEYS_HINT = 'click to place · drag to draw · Ctrl-drag a box · right-click removes · right-drag turns the view · R turns the piece · Q/E level · Ctrl+Z undo';
    /** The line under the bar while selecting, and while erasing: what a click does there. */
    static SELECT_HINT = 'click to select · drag a box · double-click selects a whole building · right-click for more · right-drag turns the view';
    static ERASE_HINT = 'click or drag to remove · Ctrl-drag a box · right-drag turns the view · Ctrl+Z undo';
    /**
     * How long after the last change a run of them (arrow keys on a slider, a number's arrows held, a color moved) is
     * kept as one undo step, in ms: longer than the wait before a held key or a held arrow starts to repeat.
     */
    static GATHER_MS = 800;
    /** The longest stair run or ladder: as high as a piece may stand. */
    static get MAX_RUN() { return (typeof Reactor3D !== 'undefined' && Reactor3D.PIECE_MAX_LEVEL) || 240; }
    /** The kinds whose facing matters: they climb, slope, open or run one way. */
    // (A fence turns itself to the way it runs: PieceBuilderManager.orientFences, Reactor3D.fenceJoins.)
    static FACING = ['stair', 'ladder', 'ramp', 'doorway', 'door', 'window', 'roof', 'glass'];
    /** A door's choices, value and label. */
    static DOOR_STYLES = [['plank', 'Plank'], ['panelled', 'Paneled'], ['arched', 'Arched'], ['double', 'Double'], ['gate', 'Gate'], ['sliding', 'Sliding']];
    static DOOR_OPENS = [['auto', 'On approach'], ['action', 'OK button'], ['locked', 'Locked']];
    static WINDOW_FRAMES = [['', 'None'], ['cottage', 'Cottage'], ['two', 'Two panes'], ['arched', 'Arched'], ['plain', 'Plain'], ['beveled', 'Beveled'], ['round', 'Round'], ['oval', 'Oval'], ['triangle', 'Triangle'], ['pointed', 'Pointed']];
    static VIEWPORT_STYLES = [['beveled', 'Beveled'], ['curved', 'Curved'], ['round', 'Round'], ['oval', 'Oval'], ['triangle', 'Triangle'], ['arched', 'Arched'], ['pointed', 'Pointed'], ['rect', 'Flat']];
    static SPIRAL_STYLES = [['pole', 'Center pole'], ['solid', 'Solid base'], ['open', 'Open treads']];

    _t(key, params) { return window.I18n ? window.I18n.t(key, params) : key; }
    _tt(text) { return window.I18n ? window.I18n.tText(text) : text; }
    manager() { return this.projectController?.pieceBuilderManager || window.reactor?.pieceBuilderManager || null; }
    terrain() { return this.projectController?.terrainManager || window.reactor?.terrainManager || null; }
    props() { return this.projectController?.modelPropsManager || window.reactor?.modelPropsManager || null; }
    /** Which group the bar shows: Terrain or Models while that tool holds the map. */
    group() {
        const tool = this.tool();
        if (tool === 'terrain') return BuildHotbar.FOLIAGE.includes(this.terrain()?.mode) ? 'foliage' : 'terrain';
        if (tool === 'models' || this.docked()) return 'models';
        // Rock is laid by the builder and kept with the ground it is.
        return this.rockInHand() ? 'terrain' : 'build';
    }
    /** Whose tool holds the map: the terrain's, the models', else the builder's. */
    tool() { const tool = window.reactor?.mapTool; return tool === 'terrain' || tool === 'models' ? tool : 'build'; }
    /** Whether the builder holds a rock to lay (the Terrain group's Rock slot). */
    rockInHand() {
        const manager = this.manager();
        return !!manager && this.tool() === 'build' && !this.docked() && manager.mode === 'place' && manager.kind === 'rock';
    }
    slots() {
        const group = this.group();
        if (group === 'terrain') return BuildHotbar.TERRAIN;
        if (group === 'foliage') return BuildHotbar.FOLIAGE;
        if (group === 'models') return BuildHotbar.MODELS;
        return BuildHotbar.SLOTS;
    }
    currentMap() { return this.projectController?.getTilemapManager?.()?.currentMap || null; }
    is3D() { const map = this.currentMap(); const E = typeof RRMapElevation !== 'undefined' ? RRMapElevation : null; return !!(map && E && E.hasNote(map)); }

    /** The bar and the panel live over the map canvas; made once, shown when building. */
    mount(container) {
        if (this.root || !container) return;
        this.root = document.createElement('div');
        this.root.id = 'build-hotbar';
        this.root.className = 'rr-build-hotbar';
        this.root.style.display = 'none';
        container.appendChild(this.root);
        this.panel = document.createElement('div');
        this.panel.id = 'build-panel';
        this.panel.className = 'rr-build-panel rr-accent-scrollbar';
        this.panel.style.display = 'none';
        container.appendChild(this.panel);
        // The view and the bar change size (a window resized, a sidebar dragged, the slots wrapping): the layout follows.
        if (typeof ResizeObserver !== 'undefined') {
            this._resize = new ResizeObserver(() => this.layout());
            this._resize.observe(container);
            this._resize.observe(this.root);
        }
        this.render();
    }

    show() {
        const manager = this.manager();
        if (!this.root || !manager) return;
        const opening = !this.visible;
        this.visible = true;
        this.root.style.display = 'flex';
        this.panel.style.display = 'flex';
        manager.activate();
        // Opened, the bar starts in Select: a click picks up, nothing is laid by accident.
        if (opening && manager.mode !== 'select') manager.setMode('select');
        document.addEventListener('keydown', this._onKeyDown, true);
        document.addEventListener('keyup', this._onCtrl, true);
        window.addEventListener('blur', this._onCtrl);
        document.addEventListener('rr-surround-view', this._onSurroundView);
        // A number typed into the panel counts at the next click on the map: the field is left first, which
        // hands its number over (`change`). The map's own press came before the field lost the focus, so a
        // ladder's height typed and then clicked into place went down at the height from before.
        if (!this._onPressOutside) this._onPressOutside = event => {
            const field = document.activeElement;
            if (!field || (field.tagName !== 'INPUT' && field.tagName !== 'TEXTAREA')) return;
            const ownerPanel = (this.panel && this.panel.contains(field) && this.panel)
                || field.closest?.('#lighting-panel, .media-surfaces-panel');
            if (ownerPanel && !ownerPanel.contains(event.target)) field.blur();
        };
        document.addEventListener('pointerdown', this._onPressOutside, true);
        document.addEventListener('mousedown', this._onPressOutside, true);
        this.render();
    }

    /** Ctrl held or let go: the Rectangle chip shows that a drag now draws a rectangle. */
    ctrlChanged(held) {
        if (!!this._ctrlHeld === !!held) return;
        this._ctrlHeld = !!held;
        this.panel?.querySelector('.rr-build-draw[data-draw="rect"]')?.classList.toggle('is-held', this._ctrlHeld);
        this.panel?.querySelector('.rr-build-edraw[data-draw="rect"]')?.classList.toggle('is-held', this._ctrlHeld);
    }

    hide(release = true) {
        if (!this.root) return;
        this.visible = false;
        this.root.style.display = 'none';
        this.panel.style.display = 'none';
        this.root.parentElement?.style.removeProperty('--rr-build-bottom-space');
        document.removeEventListener('keydown', this._onKeyDown, true);
        document.removeEventListener('keyup', this._onCtrl, true);
        window.removeEventListener('blur', this._onCtrl);
        this.ctrlChanged(false);
        document.removeEventListener('rr-surround-view', this._onSurroundView);
        if (this._onPressOutside) { document.removeEventListener('pointerdown', this._onPressOutside, true); document.removeEventListener('mousedown', this._onPressOutside, true); }
        if (release) { this.manager()?.deactivate(); window.reactor?.claimMapTool?.('paint'); }
    }

    toggle(on) { if (on === undefined ? !this.visible : on) this.show(); else this.hide(); }

    /**
     * The Tools menu's map tools open in the bar, as its own slots and groups do: 'light' and 'screen' (Lighting and
     * Media Surfaces), or a group, 'build', 'terrain', 'foliage' or 'models'. Picked again while it is in hand, the bar goes away.
     */
    openTool(target) {
        if (!this.root || !this.manager()) return false;
        const docks = target === 'light' || target === 'screen' || target === 'particles';
        const inHand = this.visible && (docks ? this.docked() === target : !this.docked() && this.group() === target);
        if (inHand) { this.hide(); return true; }
        if (!this.visible) this.show();
        if (docks) this.pick(target);
        else if (target === 'build') this.pick(this._lastBuild || 'select');
        else if (target === 'terrain') this.pick(this._lastTerrain || 'raise');
        else if (target === 'foliage') this.pick(this._lastFoliage || 'grass');
        else if (target === 'models') this.pick(this._lastModels || 'mselect');
        return true;
    }

    /** Lighting or Media Surfaces closed its panel with the bar up: the map comes back to the Objects group they are in. */
    undock() {
        if (!this.visible) { this.show(); return; }
        this.pick(this._lastModels || 'mselect');
    }

    /** Whether Lighting or Media Surfaces holds the map while the bar is up. */
    docked() { const owner = window.reactor?.mapTool; return owner === 'lighting' ? 'light' : owner === 'media' ? 'screen' : owner === 'particles' ? 'particles' : null; }

    /** The slot the manager's state names. */
    activeSlot() {
        const manager = this.manager();
        if (!manager) return 'wall';
        if (this.rockInHand()) return 'rock';
        if (this.group() === 'terrain') {
            const mode = this.terrain()?.mode;
            // (The ground's brush is two slots: Ground paints, the Eraser takes the paint away.)
            if (mode === 'ground') return this.terrain().groundErase ? 'terase' : 'ground';
            return BuildHotbar.TERRAIN.find(slot => BuildHotbar.TERRAIN_MODE[slot] === mode) || 'raise';
        }
        if (this.group() === 'foliage') return BuildHotbar.FOLIAGE.includes(this.terrain()?.mode) ? this.terrain().mode : 'grass';
        if (this.group() === 'models') {
            const docked = this.docked();
            if (docked) return docked;
            const props = this.props();
            if (!props || props.tool === 'erase') return 'mremove';
            // A model in hand came from the Library.
            return props.placing() ? 'library' : 'mselect';
        }
        if (manager.mode === 'select') return 'select';
        if (manager.mode === 'erase') return 'hammer';
        if (manager.mode === 'stamp' || manager.mode === 'move') return 'blueprint';
        if (manager.kind === 'wedge') return 'ramp';
        if (manager.kind === 'rock') return 'rock';
        return BuildHotbar.PIECES.includes(manager.kind) ? manager.kind : 'shape';
    }

    /** The models tool takes the map (the bar stays), its panel in the bar's side panel. */
    enterModels() {
        const props = this.props();
        if (!props) return null;
        if (!props.active) {
            this._modelsBody = null;
            props.activate();
            window.reactor?.eventManager?.eventMode && window.reactor.eventManager.setEventMode(false);
        }
        return props;
    }

    /** Pick up a placed model (or just turn to Models in Select, with no id). */
    selectModel(id) {
        const props = this.enterModels();
        if (!props) return;
        props.tool = 'select';
        if (id) props.select(id);
        this._lastModels = 'mselect';
        this.render();
    }

    /** Pick up a water sheet (a Select click on it from any group): the bar turns to Terrain, its Look panel on that sheet, the sheet outlined. */
    selectWater(region) {
        const terrain = this.terrain();
        if (!terrain || !region) return false;
        if (!terrain.active) terrain.activate();
        terrain.setMode('look');
        this._lastTerrain = 'look';
        // Renders the bar and the panel with the sheet's look.
        terrain.selectWater(region);
        return true;
    }

    /** Pick up the piece under a point of the 3D view (a Select click on a building from another group): the bar turns to Build in Select with it selected. */
    selectPiece(clientX, clientY) {
        const manager = this.manager(), view = window.reactor?.mapEditor3D;
        if (!manager || !view?.pieceTargetAt) return false;
        this.pick('select');
        const piece = manager.selectAt(view.pieceTargetAt(clientX, clientY, { erase: true }));
        this.render();
        return !!piece;
    }

    /**
     * A slot clicked on the bar: picked, or, when it is the one in hand already, put down (owner, 2026-11-22): back to
     * Select, where a click on the map places nothing. Objects has its own Select; Terrain and Foliage, which have
     * none, go back to Build's.
     */
    press(slot) {
        const active = this.activeSlot();
        const neutral = this.group() === 'models' ? 'mselect' : 'select';
        if (slot === active && slot !== neutral && slot !== 'library') { this.pick(neutral); return; }
        this.pick(slot);
    }

    /** Pick a slot: pieces place, the Eraser takes away, Select picks up, the rest open their specs. */
    pick(slot) {
        const manager = this.manager();
        if (!manager) return;
        // Screens and lights have their own editors: the slot opens the one for the map, and the bar stays.
        if (slot === 'screen') { if (this.docked() !== 'screen') window.reactor?.mediaSurfaceManager?.open?.(); return; }
        // Lights have their own editor too: the builder takes the map back from another tool, then Lighting docks.
        if (slot === 'light') {
            if (this.docked() !== 'light') { if (this.tool() !== 'build') this.manager().activate(); window.reactor?.lightingManager?.setActive?.(true); }
            return;
        }
        // Particles, the same way.
        if (slot === 'particles') {
            if (this.docked() !== 'particles') { if (this.tool() !== 'build') this.manager().activate(); window.reactor?.particlesManager?.setActive?.(true); }
            return;
        }
        // An Objects slot: the Library opens the picker (the model chosen there is placed), Select picks up, Remove takes away.
        if (BuildHotbar.MODELS.includes(slot)) {
            const props = this.enterModels();
            if (!props) return;
            if (slot === 'library') { props.openModelPicker(); this.render(); return; }
            this._lastModels = slot;
            if (slot === 'mselect') props.tool = 'select';
            else if (slot === 'mremove') { props.tool = 'erase'; props.select(null); }
            this.render();
            return;
        }
        // A foliage slot: the terrain tool takes the map in that kind's mode.
        if (BuildHotbar.FOLIAGE.includes(slot)) {
            const terrain = this.terrain();
            if (!terrain) return;
            const switchingKind = terrain.mode !== slot;
            if (!terrain.active) terrain.activate();
            terrain.setMode(slot);
            // Reset sticky Erase/Pick action back to Paint when picking a new plant kind so you never accidentally erase.
            if (switchingKind && slot !== 'ferase' && terrain.foliageAction !== 'paint') terrain.foliageAction = 'paint';
            this._lastFoliage = slot;
            this.render();
            return;
        }
        // A terrain slot: the terrain tool takes the map (the bar stays) in that mode.
        if (BuildHotbar.TERRAIN.includes(slot) && slot !== 'rock') {
            const terrain = this.terrain();
            if (!terrain) return;
            if (!terrain.active) terrain.activate();
            terrain.setMode(BuildHotbar.TERRAIN_MODE[slot]);
            if (slot === 'ground' || slot === 'terase') { terrain.editGroundType?.({}, 'commit'); terrain.groundErase = slot === 'terase'; }
            this._lastTerrain = slot;
            this.render();
            return;
        }
        if (this.tool() !== 'build') manager.activate();
        if (this.docked()) manager.activate();
        if (slot === 'rock') this._lastTerrain = slot; else this._lastBuild = slot;
        if (slot === 'select') manager.setMode('select');
        else if (slot === 'ramp') manager.setKind('wedge');
        else if (BuildHotbar.PIECES.includes(slot)) manager.setKind(slot);
        else if (slot === 'hammer') manager.setMode('erase');
        else if (slot === 'rock') {
            // The first rock of a session wears the project's Rock material when it has one.
            if (!manager._rockPicked && manager.materials?.().some(m => m.name === 'Rock')) manager.material = 'Rock';
            manager._rockPicked = true;
            manager.setKind('rock');
        }
        else if (slot === 'shape') { const kinds = this.shapeKinds(); if (!kinds.includes(manager.kind) || manager.kind === 'wedge') manager.setKind(manager.lastShape || 'cylinder'); else manager.setMode('place'); }
        else if (slot === 'blueprint') {
            const plans = manager.structures(true);
            if (plans.length) {
                if (!plans.some(plan => plan.file === manager.structure)) manager.structure = plans[0].file;
                manager.setMode('stamp');
            } else {
                // No saved blueprints yet: switch to Move mode instead of staying armed on the previous placement tool.
                manager.setMode('move');
            }
        }
        this.render();
        // After the render, which rebuilds the bar: a Blueprint with no plans to stamp says so.
        if (slot === 'blueprint' && !manager.structures().length) this.flash(this._t('pieces.noStructures'));
    }

    shapeKinds() { return (typeof DatabaseStructureEditor !== 'undefined' ? DatabaseStructureEditor.SHAPE_KINDS : (this.manager()?.kinds() || []).filter(k => !BuildHotbar.PIECES.includes(k))).filter(k => k !== 'rock'); }

    /** Shared tool buttons for the map builder and Database floor-plan editor.
     * Each host supplies its own tools and behavior; appearance and activation stay here.
     */
    static slotsHtml(slots, active) {
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        return slots.map(slot => `<button type="button" class="rr-build-slot${slot.className ? ' ' + escape(slot.className) : ''}" data-slot="${escape(slot.id)}" aria-pressed="${slot.id === active}" title="${escape(slot.label + (slot.key ? ' (' + slot.key + ')' : ''))}">${slot.icon}<span class="rr-build-slot-label">${escape(slot.label)}</span></button>`).join('');
    }

    static bindSlots(root, pick) {
        root.querySelectorAll('.rr-build-slot').forEach(button => button.addEventListener('click', () => pick(button.dataset.slot)));
    }

    icon(name, size = 26) { return BuildHotbar.icon(name, size); }

    /**
     * The wall a custom opening at `x`, `y` stands in when that tile is on an edge of its map (`size`: `{ width, height }`),
     * or null (not on an edge, a floor or ceiling opening, or no size known). In a corner a wall it is already on is kept.
     */
    static edgeWall(x, y, size, side) {
        if (!size || !(size.width > 0) || !(size.height > 0) || side === 'floor' || side === 'ceiling') return null;
        const walls = [];
        if (y === 0) walls.push('north');
        if (x === size.width - 1) walls.push('east');
        if (y === size.height - 1) walls.push('south');
        if (x === 0) walls.push('west');
        if (!walls.length) return null;
        return walls.includes(side) ? side : walls[0];
    }

    static icon(name, size = 26) {
        const M = typeof PieceBuilderManager !== 'undefined' ? PieceBuilderManager.ICONS : {};
        const own = {
            select: 'M5 3l14 9-6 1.5L10 20z',
            // The Draw card: a brush stroke, a line between two ends, a rectangle; filled, outlined or as the piece decides; a straight or stepped diagonal.
            drawBrush: 'M3 21c3 0 5-1.5 5-4 M8 17l10-10 2 2-10 10 M15 6l3 3',
            drawLine: 'M6 18L18 6 M3 16h5v5H3z M16 3h5v5h-5z',
            drawRect: 'M4 6h16v12H4z M4 6h0 M2 4h4v4H2z M18 16h4v4h-4z',
            drawCurve: 'M4 19c3-10 8 4 11-6s4-6 5-7 M3 17h3v3H3z M13 11h3v3h-3z M19 3h3v3h-3z',
            fillAuto: 'M4 6h16v12H4z M9 15l3-6 3 6 M10 13h4',
            fillFull: 'M4 6h16v12H4z M4 10h16 M4 14h16 M8 6v12 M12 6v12 M16 6v12',
            fillEdge: 'M4 6h16v12H4z M7 9h10v6H7z',
            diagStraight: 'M4 19L20 5 M4 21L20 7',
            diagStepped: 'M3 21v-4h4v-4h4v-4h4v-4h4v-2',
            // A place picked on a map: a pin.
            target: 'M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
            shape: 'M4 17a8 8 0 0 1 16 0 M4 17h16v3H4z',
            screen: 'M3 5h18v11H3z M9 20h6 M10 9l5 2.5-5 2.5z',
            light: 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8',
            particles: 'M7 7v.01M16 5v3M14.5 6.5h3M12 12v4M10 14h4M5 15v.01M18.5 13v.01M8 20v.01M17 19v.01',
            // The eraser, the same in every group.
            hammer: 'M4 15l9-9 6 6-7 7H7z M9 10l6 6 M13 19h7',
            terase: 'M4 15l9-9 6 6-7 7H7z M9 10l6 6 M13 19h7',
            ferase: 'M4 15l9-9 6 6-7 7H7z M9 10l6 6 M13 19h7',
            blueprint: 'M4 4h16v16H4z M8 8h8v8H8z M12 4v4M4 12h4M12 16v4M16 12h4',
            move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
            turn: 'M19 12a7 7 0 1 1-2-4.9M17 3v4h4',
            size: 'M4 20v-7M4 20h7M4 20l6-6M20 4v7M20 4h-7M20 4l-6 6',
            ramp: 'M4 18h16l-16-9z',
            // The terrain group.
            raise: 'M3 20h18 M5 20c2-5 12-5 14 0 M12 13V4 M9 7l3-3 3 3',
            lower: 'M3 12h4c1 6 9 6 10 0h4 M12 3v7 M9 7l3 3 3-3',
            smooth: 'M3 9c3-4 6 4 9 0s6 4 9 0 M3 16c3-1.5 6 1.5 9 0s6 1.5 9 0',
            flatten: 'M3 18h18 M3 13h18 M8 8l4-4 4 4',
            pour: 'M12 3c3 5 6 8 6 11a6 6 0 0 1-12 0c0-3 3-6 6-11z',
            river: 'M3 7c3-2 5 2 8 0s5-2 8 0 M3 12c3-2 5 2 8 0s5-2 8 0 M3 17c3-2 5 2 8 0s5-2 8 0',
            drain: 'M12 3c3 5 6 8 6 11a6 6 0 0 1-12 0c0-3 3-6 6-11z M4 4l16 16',
            look: 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z M18 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1z',
            dunes: 'M2 18c3-7 6-7 8-2 2-6 6-8 12 2z M2 21h20',
            ground: 'M3 20h18 M3 15c3-2 6 2 9 0s6-2 9 0 M7 10l2-5 2 5z M14 10c0-3 5-3 5 0z',
            // A road running away: its two edges closing in, the middle line dashed.
            path: 'M4 21L10 3 M20 21L14 3 M12 20v-3 M12 14v-3 M12 8V6',
            // A tunnel mouth in a rock face, its floor running in.
            tunnel: 'M2 20V9l4-5 7-1 6 3 3 5v9 M7 20v-6a5 5 0 0 1 10 0v6 M2 20h20 M10.5 20l.8-4h1.4l.8 4',
            drawRoom: 'M4 19V12a8 7 0 0 1 16 0v7z M4 19h16',
            drawAdjust: 'M3 18c4 0 5-10 9-10s5 10 9 10 M12 8V2 M9.5 4.5L12 2l2.5 2.5',
            biome: 'M12 3a9 9 0 1 0 0.01 0z M3 12h18 M12 3c-3 3-3 15 0 18 M12 3c3 3 3 15 0 18',
            // Room and Sky: a cloud under the sun.
            sky: 'M6 19h11a4 4 0 0 0 .4-7.98A5.5 5.5 0 0 0 6.6 12.2 3.4 3.4 0 0 0 6 19z M17 3v2 M21 7h-2 M13.5 4.5l1.2 1.2',
            // Beyond the border: a far ridge on the horizon, the map's edge in front.
            surround: 'M2 14h20 M6 14l4-6 3 4 2-2.5 3 4.5 M5 21v-3h14v3',
            undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
            redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
            level: 'M3 16h18 M5 12h14 M4 8h16',
            build: 'M4 20V10l8-6 8 6v10z M9 20v-6h6v6',
            terrain: 'M2 19l6-9 4 5 3-3 7 7z',
            // The Objects group: a cube; Select, Remove and the Library within it.
            models: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
            mselect: 'M5 3l14 9-6 1.5L10 20z',
            mremove: 'M4 15l9-9 6 6-7 7H7z M9 10l6 6 M13 19h7',
            library: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
            // The foliage group: a tuft, then each kind.
            foliage: 'M12 20c0-6-2-10-6-13 M12 20c0-6 2-10 6-13 M12 20V6 M4 20h16',
            grass: 'M4 20c1-5 0-9-2-12 M8 20c0-6 1-10 3-13 M12 20c0-5-1-9-3-11 M16 20c0-6 1-9 4-12 M20 20c0-4 0-7-1-9 M2 20h20',
            flowers: 'M12 21v-9 M12 12c-2-4 2-4 0 0 M12 8a2 2 0 1 0 0.01 0 M8 8c-2 0-2-3 0-3s2 3 0 3z M16 8c2 0 2-3 0-3s-2 3 0 3z M12 4c0-2 3-2 3 0s-3 2-3 0z M9 21c0-3-2-5-4-6 M15 21c0-3 2-5 4-6',
            fern: 'M12 21C12 13 9 7 3 4 M12 21c0-8 3-14 9-17 M7 9l2-3 M6 12l3-2 M17 9l-2-3 M18 12l-3-2 M12 21V9',
            reeds: 'M8 21V7 M12 21V4 M16 21V8 M11 4h2v5h-2z M7 7h2v4H7z M4 21h16',
            bush: 'M4 18a5 5 0 0 1 3-8 5 5 0 0 1 10 0 5 5 0 0 1 3 8z M12 18v3',
            bulbs: 'M8 21c0-5 1-8 3-10 M11 8a3 3 0 1 0 0.01 0 M16 21c0-3 0-5 1-7 M17.5 11.5a2 2 0 1 0 0.01 0 M4 21h16',
            tendrils: 'M7 21c0-7 1-11 4-13a3 3 0 1 1 0 5 M15 21c0-5 1-8 3-9a2.2 2.2 0 1 1 0 3.6 M4 21h16',
            crystals: 'M6 21l1-9 2-3 2 3 1 9z M13 21l1.5-12 2-4 2 4 1.5 12z M3 21h18'
        };
        const path = own[name] || M[name] || '';
        return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
    }

    label(slot) {
        if (BuildHotbar.PIECES.includes(slot) || slot === 'rock') return this._t('pieces.kind.' + slot);
        if (slot === 'mselect') return this._t('build.select');
        if (slot === 'mremove' || slot === 'terase' || slot === 'ferase') return this._t('build.hammer');
        if (slot === 'library') return this._t('build.library');
        // Media Surfaces by the name it has everywhere else (the Tools menu, its panel), not "Screen" (owner, 2026-11-22).
        if (slot === 'screen') return this._t('menu.mediaSurfaces');
        if (slot === 'particles') return this._t('part.title');
        if (slot === 'dunes' || slot === 'ground' || slot === 'path' || slot === 'tunnel' || slot === 'biome' || slot === 'sky' || slot === 'surround') return this._tt({ tunnel: 'Tunnel', dunes: 'Dunes', ground: 'Ground', path: 'Path', biome: 'Biome', sky: 'Room and Sky', surround: 'Beyond the Border' }[slot]);
        if (BuildHotbar.TERRAIN.includes(slot)) return this._t({ pour: 'terrain.waterPour', drain: 'terrain.drain', look: 'terrain.lookShort' }[slot] || 'terrain.' + slot);
        if (BuildHotbar.ALIEN_FOLIAGE[slot]) return this._tt(BuildHotbar.ALIEN_FOLIAGE[slot]);
        if (BuildHotbar.FOLIAGE.includes(slot)) return this._t('foliage.' + slot);
        return this._t('build.' + slot);
    }

    render() {
        const root = this.root, manager = this.manager();
        if (!root || !manager) return;
        const active = this.activeSlot();
        const group = this.group(), terrain = group === 'terrain' && !this.rockInHand();
        const slots = this.slots();
        const face = slot => this.icon(slot === 'shape' && active === 'shape' ? manager.kind : slot);
        // The key that picks a slot (1 to 9, then 0; the Eraser's X) is in its tooltip: no badge on some slots and not the rest.
        const keyOf = (slot, index) => slot === 'hammer' ? 'X' : index < 10 ? String((index + 1) % 10) : '';
        const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        // Each shortcut in the hint stays on one line ("Q/E level" never splits); the line breaks between them.
        const keys = text => String(text).split(' · ').map(part => `<span class="rr-build-key">${part}</span>`).join(' · ');
        const buttons = BuildHotbar.slotsHtml(slots.map((slot, index) => ({ id: slot, label: this.label(slot), icon: face(slot), key: keyOf(slot, index) })), active);
        const terrainHint = this._tt('drag to paint · right-drag turns the view · Shift/middle-drag pans · [/] size · X eraser · Ctrl+Z undo');
        const modelsHint = active === 'mselect' ? this._tt('click to select · drag moves · R turns · Delete removes · right-drag turns the view · Ctrl+Z undo')
            : active === 'mremove' ? this._tt('click a model to remove · right-drag turns the view · Esc select · Ctrl+Z undo')
            : active === 'light' ? this._tt('click a light bulb to select · drag moves · Ctrl+D duplicates · Delete removes · right-drag turns the view')
            : active === 'screen' ? this._tt('click a surface to edit · drag moves · right-drag turns the view')
            : this._tt('click to place · R turns · right-drag turns the view · Esc select · Ctrl+Z undo');
        root.innerHTML = `
            ${this.is3D() ? '' : `<div class="rr-build-note">${this._t('build.needs3D')}</div>`}
            <div class="rr-build-row rr-build-slots">
                <div class="rr-build-groups" role="radiogroup">${BuildHotbar.GROUPS.map(g => `<button type="button" class="rr-build-group" data-group="${g}" role="radio" aria-checked="${g === group}" title="${escape(this._t('build.group.' + g))}" aria-label="${escape(this._t('build.group.' + g))}">${this.icon(g, 18)}<span>${escape(this._t('build.group.' + g))}</span></button>`).join('')}</div>
                ${buttons}</div>
            <div class="rr-build-hint" tabindex="0">${terrain || group === 'foliage' ? `<span class="rr-build-keys">${keys(terrainHint)}</span>` : group === 'models' ? `<span class="rr-build-keys">${keys(modelsHint)}</span>` : `<span class="rr-build-height" title="${escape(this._tt('Height above the ground for the next piece. Zero places it on the ground. Q lowers it; E raises it.'))}">${this._tt('Placement height')}: <b class="rr-build-level-now">${manager.level}</b> ${this._tt('above ground')}</span><span class="rr-build-keys"> · ${keys(this._tt(manager.mode === 'select' ? BuildHotbar.SELECT_HINT : manager.mode === 'erase' ? BuildHotbar.ERASE_HINT : BuildHotbar.KEYS_HINT))}</span>`}</div>`;
        this._slotsKey = slots.join('|');
        BuildHotbar.bindSlots(root, slot => this.press(slot));
        root.querySelectorAll('.rr-build-group').forEach(el => el.addEventListener('click', () => {
            const to = el.dataset.group;
            if (to === group) return;
            this.pick(to === 'terrain' ? (this._lastTerrain || 'raise') : to === 'foliage' ? (this._lastFoliage || 'grass') : to === 'models' ? (this._lastModels || 'mselect') : (this._lastBuild || 'select'));
        }));
        if (this.panel && this.visible) this.panel.style.display = this.docked() ? 'none' : 'flex';
        this.renderPanel();
        this.layout();
    }

    /** The Models group's panel: the prop panel itself, mounted once and kept (it syncs itself). */
    renderModelsPanel() {
        const panel = this.panel, props = this.props();
        if (!panel || !props) return;
        if (this._modelsBody && panel.contains(this._modelsBody) && props.panel === this._modelsBody) { props._syncPanel?.(); return; }
        this.setPanel('models', this._t('build.group.models'), '', '');
        panel.querySelector('.rr-build-panel-body').classList.add('rr-build-models-body');
        this._modelsBody = panel.querySelector('.rr-build-models-body');
        // With the room of the side panel, the transform card opens first.
        if (!props._activeSection) props._activeSection = 'transform';
        props.initializeUI(this._modelsBody);
    }

    // ---- The specs panel ------------------------------------------------------

    /** What the panel edits: the selected piece when there is one, else what the slot will place. */
    subject() {
        const manager = this.manager();
        if (manager.mode === 'select' && manager.selectionIds().length > 1) return { kind: 'many', placed: true, count: manager.selectionIds().length };
        const piece = manager.mode === 'select' ? manager.selectedPiece() : null;
        if (piece) return { piece, kind: piece.kind, shape: manager.isShape(piece.kind), placed: true };
        const active = this.activeSlot();
        if (active === 'select' || active === 'hammer' || active === 'blueprint') return { kind: active, placed: false };
        return { kind: manager.kind, shape: manager.isShape(manager.kind), placed: false };
    }

    renderPanel() {
        const panel = this.panel, manager = this.manager();
        if (!panel || !manager) return;
        if (this.group() === 'terrain' && !this.rockInHand()) { this._modelsBody = null; this.renderTerrainPanel(); return; }
        if (this.group() === 'foliage') { this._modelsBody = null; this.renderFoliagePanel(); return; }
        // Lighting or Media Surfaces holds the map with its own panel in the dock: the bar's panel is hidden, and the models' waits.
        if (this.docked()) return;
        if (this.group() === 'models') { this.renderModelsPanel(); return; }
        this._modelsBody = null;
        const s = this.subject();
        const tt = text => this._tt(text);
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        // The dock's convention (Lighting, Media Surfaces): a card per group, its header on an accent strip, what is chosen at its right.
        const section = (title, body, meta) => body ? `<div class="lit-section rr-build-section"><div class="lit-section-header">${title}${meta ? `<span class="lit-section-meta">${escape(meta)}</span>` : ''}</div><div class="lit-section-body">${body}</div></div>` : '';
        // What a beginner needs is in view; the rest waits under Advanced, open or shut as it was last left for this kind.
        const more = (key, body) => body ? `<details class="lit-section rr-build-section rr-build-more" data-more="${key}"${this.moreOpen(key) ? ' open' : ''}><summary class="lit-section-header">${tt('Advanced')}</summary><div class="lit-section-body">${body}</div></details>` : '';
        const lead = text => `<div class="rr-build-note rr-build-wrap rr-build-lead">${text}</div>`;
        let foot = '';
        const num = (cls, label, value, min, max, step, key, axis) => `<label class="rr-build-field${axis ? ' mp-axis-' + axis : ''}"><span${axis ? ' class="mp-axis-label"' : ''}>${label}</span><input type="number" class="database-field-value ${cls}" data-key="${key}" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;
        // A row with a slider: the slider edits live (one undo step per drag), the number when it is typed.
        const slide = (cls, label, value, min, max, step, key, axis, span) => {
            const lo = span ? Math.max(min, Math.floor(value - span)) : min, hi = span ? Math.min(max, Math.ceil(value + span)) : max;
            return `<div class="mp-transform-row rr-build-slide mp-axis-${axis}"><span class="mp-axis-label">${label}</span><input type="range" class="rr-build-slider" data-for="${cls}" data-key="${key}" min="${lo}" max="${hi}" step="${step}" value="${value}" data-no-stepper><input type="number" class="database-field-value ${cls}" data-key="${key}" value="${value}" min="${min}" max="${max}" step="${step}" data-no-stepper></div>`;
        };
        // The material in use, large; a click opens the project's materials to swap it for another.
        const materialUrl = name => (manager.materials().find(entry => entry.name === name) || {}).url || '';
        const swatches = current => RRMaterialPopup.tile({ cls: 'rr-build-material-tile', value: current || '', url: materialUrl(current), blank: this._t('pieces.plain'), attrs: `title="${escape(this._t('pieces.material'))}"` });
        // A colour over the material, on any piece: none is white.
        const tintRow = value => `<div class="rr-build-range rr-build-tint-row"><span>${tt('Tint')}</span>${typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-ptint', value || '#ffffff', false, !value) : ''}`
            + `<button type="button" class="rr-build-chip rr-build-ptintnone" aria-pressed="${!value}"><span>${tt('None')}</span></button></div>`;
        const materialCard = (current, tint) => section(this._t('pieces.material'), swatches(current) + tintRow(tint));
        const FINISHES = ['', 'mirror', 'chrome', 'polished', 'glossy', 'gold'];
        const PRESETS = (typeof Reactor3D !== 'undefined' && Reactor3D.PIECE_FINISHES) || {};
        const surfaceOf = p => p ? (p.surface || (p.finish && PRESETS[p.finish]) || null) : null;
        const sameSurface = (a, b) => (!a && !b) || (!!a && !!b && ['reflect', 'gloss', 'metal', 'texture'].every(k => Math.abs((a[k] || 0) - (b[k] || 0)) < 1e-6) && String(a.tint || '#ffffff').toLowerCase() === String(b.tint || '#ffffff').toLowerCase());
        // The finishes as presets; the surface's own sliders (as a 3D model's Surface has) under Custom, or open when no preset matches.
        // `differ`: the pieces read wear different surfaces, so no preset is pressed and the sliders stay shut until asked for.
        const finishes = (holder, differ = false) => {
            const current = surfaceOf(holder);
            const preset = differ ? null : FINISHES.find(f => sameSurface(current, f ? PRESETS[f] : null));
            const custom = preset === undefined || !!this._finishCustom;
            const chips = `<div class="rr-build-finishes">${FINISHES.map(f => `<button type="button" class="rr-build-chip rr-build-finish" data-finish="${f}" aria-pressed="${!custom && preset === f}">${f === 'mirror' ? this._t('build.finish.mirror') : tt(f ? f[0].toUpperCase() + f.slice(1) : 'Plain')}</button>`).join('')}`
                + `<button type="button" class="rr-build-chip rr-build-finish-custom" aria-pressed="${custom}">${tt('Custom')}</button></div>`;
            const v = current || { reflect: 0, gloss: 0.8, metal: 0, texture: 0, tint: '#ffffff' };
            // The rest show only through the reflection: dimmed while it is 0, their values kept.
            const dim = key => key !== 'reflect' && !(v.reflect > 0) ? ' is-dimmed' : '';
            const row = (key, label) => `<div class="mp-transform-row rr-build-slide rr-surface-row${dim(key)}" data-surface="${key}"><span class="mp-axis-label">${label}</span><input type="range" class="rr-build-slider" data-for="rr-build-surface" data-key="${key}" min="0" max="1" step="0.01" value="${v[key] || 0}" data-no-stepper><input type="number" class="database-field-value rr-build-surface" data-key="${key}" value="${Math.round((v[key] || 0) * 100)}" min="0" max="100" step="1" data-no-stepper></div>`;
            return chips + `<div class="rr-build-surface-rows"${custom ? '' : ' hidden'}>` + row('reflect', tt('Reflection')) + row('gloss', tt('Gloss')) + row('metal', tt('Metal')) + row('texture', tt('Texture'))
                + `<div class="mp-transform-row rr-surface-row${dim('tint')}" data-surface="tint"><span class="mp-axis-label">${tt('Tint')}</span>${typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-surface-tint', v.tint || '#ffffff') : ''}</div></div>`;
        };
        const facing = rot => `<div class="rr-build-facing">${[[2, '↑'], [3, '→'], [0, '↓'], [1, '←']].map(([r, arrow]) => `<button type="button" class="rr-build-chip rr-build-rot" data-rot="${r}" aria-pressed="${r === rot}">${arrow}</button>`).join('')}<span class="rr-build-note" title="${escape(this._t('pieces.turn'))}">R</span></div>`;
        // How a drag lays pieces, as the 2D map's pen, line and rectangle; a rectangle fills or lines its edge.
        const DRAW_HINT = { brush: 'Drag over the cells to lay a piece on each one.', line: 'Drag from one end to the other for a straight run.', rect: 'Drag from corner to corner. Walls make a room; floors fill it.' };
        const drawCard = () => {
            // Ctrl held draws a rectangle whatever is chosen: the Rectangle chip lights while it is held.
            const chips = [['brush', 'Brush', 'drawBrush'], ['line', 'Line', 'drawLine'], ['rect', 'Rectangle', 'drawRect']].map(([value, label, icon]) =>
                `<button type="button" class="rr-build-chip rr-build-draw${value === 'rect' && this._ctrlHeld ? ' is-held' : ''}" data-draw="${value}" aria-pressed="${manager.drawShape === value}"${value === 'rect' ? ` title="${escape(tt('Or hold Ctrl while dragging'))}"` : ''}>${this.icon(icon, 18)}<span>${escape(tt(label))}</span></button>`).join('');
            const fills = manager.drawShape === 'rect' ? `<div class="rr-build-finishes rr-build-rectfills">${[['auto', 'Auto', 'fillAuto'], ['fill', 'Filled', 'fillFull'], ['edge', 'Outline', 'fillEdge']].map(([value, label, icon]) =>
                `<button type="button" class="rr-build-chip rr-build-rectfill" data-fill="${value}" aria-pressed="${manager.rectFill === value}">${this.icon(icon, 16)}<span>${escape(tt(label))}</span></button>`).join('')}</div>`
                // A wall's line off the grid: one straight wall, or a staircase of cells.
                : manager.drawShape === 'line' && PieceBuilderManager.DIAGONAL_KINDS.includes(s.kind) ? `<div class="rr-build-finishes rr-build-diagonals">${[['straight', 'Straight', 'diagStraight'], ['stepped', 'Stepped', 'diagStepped']].map(([value, label, icon]) =>
                    `<button type="button" class="rr-build-chip rr-build-diagonal" data-diagonal="${value}" aria-pressed="${manager.diagonal === value}" title="${escape(tt(value === 'straight' ? 'A slanting line is one smooth wall.' : 'A slanting line steps from cell to cell.'))}">${this.icon(icon, 16)}<span>${escape(tt(label))}</span></button>`).join('')}</div>` : '';
            return section(tt('Draw'), `<div class="rr-build-finishes rr-build-draws">${chips}</div>${fills}<div class="rr-build-note rr-build-wrap">${escape(tt(DRAW_HINT[manager.drawShape] || DRAW_HINT.brush))}</div>`, tt('Ctrl: Rectangle'));
        };
        // The level built at or stood at: a step down, the number, a step up (a floor, a block and a shape by quarters).
        const levelRow = (value, step) => `<div class="rr-build-levelrow"><button type="button" class="rr-btn-secondary rr-build-level-step" data-step="-1" aria-label="${escape(tt('Down a step'))}" title="${escape(tt('Down a step'))} (Q)">−</button>`
            + `<input type="number" class="database-field-value rr-build-level-value" value="${value}" min="0" max="240" step="${step}"><button type="button" class="rr-btn-secondary rr-build-level-step" data-step="1" aria-label="${escape(tt('Up a step'))}" title="${escape(tt('Up a step'))} (E)">+</button>`
            + `<span class="rr-build-note">${escape(tt('tiles up'))}</span></div>`;
        let head, body = '';
        if (s.kind === 'many') {
            head = this._t('build.selectedMany', { count: s.count });
            // Keep it: the selection as a structure, stamped again anywhere from the Blueprint slot.
            const keep = `<button type="button" class="rr-btn-secondary rr-build-save-structure rr-build-wide-button">${this.icon('blueprint', 16)}<span>${escape(tt('Save as structure…'))}</span></button>`
                + `<div class="rr-build-note rr-build-wrap">${escape(tt('Reuse it anywhere from the Blueprint slot.'))}</div>`;
            // The parts of what is selected, a material each: a row per part, then one for them all. One part alone is the plain card.
            const pieces = manager.selectionPieces ? manager.selectionPieces() : [];
            const parts = manager.selectionParts ? manager.selectionParts() : [];
            const whole = this.wholePart(parts, s.count);
            this.keepPartsView(parts);
            const hand = this.partInHand(parts);
            const tints = new Set((hand ? pieces.filter(piece => hand.ids.includes(piece.id)) : pieces).map(piece => piece.tint || ''));
            const materials = (parts.length > 1 ? section(tt('Materials'), this.partRows(parts, whole, hand, materialUrl))
                : section(this._t('pieces.material'), this.partTile(whole, this._t('pieces.material'), materialUrl)))
                + section(tt('Tint'), tintRow(tints.size === 1 ? [...tints][0] : ''), tints.size > 1 ? tt('mixed') : (hand ? this.partName(hand.key) : ''));
            // The Finish card reads the part in hand (every selected piece when none is): pieces that differ press no preset.
            const inHand = hand ? new Set(hand.ids) : null, held = inHand ? pieces.filter(piece => inHand.has(piece.id)) : pieces;
            const differ = held.some(piece => !sameSurface(surfaceOf(piece), surfaceOf(held[0])));
            const lowest = pieces.length ? Math.min(...pieces.map(piece => piece.z)) : 0;
            // The walls, panes and pillars among them: one height for them all (the most common one shown).
            const sized = pieces.filter(piece => PieceBuilderManager.SIZED_KINDS.includes(piece.kind));
            const heights = new Map(); for (const piece of sized) heights.set(piece.height || 5, (heights.get(piece.height || 5) || 0) + 1);
            const common = [...heights.entries()].sort((a, b) => b[1] - a[1])[0];
            const heightCard = sized.length ? section(tt('Size'), slide('rr-build-height', tt('Height'), common ? common[0] : 5, 0.5, 40, 0.25, 'height', 'y', 0)
                + `<div class="rr-build-note rr-build-wrap">${escape(tt('Every wall, doorway and window selected; floors and roofs above them rise with them.'))}</div>`, heights.size > 1 ? tt('mixed') : '') : '';
            body = lead(this._t(parts.length > 1 ? 'build.parts.hint' : 'build.manyHint')) + section(tt('Height off the ground (Z)'), levelRow(lowest, 0.25), tt('lowest')) + heightCard + section(tt('Structure'), keep) + materials
                + section(this._t('build.finish'), finishes(held[0] || null, differ), parts.length > 1 ? (hand ? this.partName(hand.key) : this._t('build.parts.all')) : '');
            foot = `<button type="button" class="rr-btn-secondary rr-build-turn-all">${this.icon('turn', 16)}<span>${tt('Turn')}</span></button><button type="button" class="rr-btn-secondary rr-build-duplicate" title="Ctrl+D">${escape(tt('Duplicate'))}</button><button type="button" class="rr-btn-secondary rr-build-remove">${this._t('build.remove')}</button>`;
        } else if (s.kind === 'select') {
            head = this._t('build.select');
            body = lead(this._t('build.nothingSelected')) + lead(this._t('build.boxHint'));
        } else if (s.kind === 'hammer') {
            head = this._t('build.hammer');
            // Its own drawing (not the slot before it), and which pieces it takes.
            const ERASE_HINT = { brush: 'Drag over pieces to take them away.', line: 'Drag from one end to the other: everything along the line goes.', rect: 'Drag from corner to corner: everything in the rectangle goes.' };
            const chips = [['brush', 'Brush', 'drawBrush'], ['line', 'Line', 'drawLine'], ['rect', 'Rectangle', 'drawRect']].map(([value, label, icon]) =>
                `<button type="button" class="rr-build-chip rr-build-edraw${value === 'rect' && this._ctrlHeld ? ' is-held' : ''}" data-draw="${value}" aria-pressed="${manager.eraseShape === value}">${this.icon(icon, 18)}<span>${escape(tt(label))}</span></button>`).join('');
            const onlyChip = (value, label) => `<button type="button" class="rr-build-chip rr-build-eonly" data-value="${value}" aria-pressed="${(manager.eraseOnly || '') === value}"><span>${escape(tt(label))}</span></button>`;
            body = lead(this._t('build.hammerHint'))
                + section(tt('Draw'), `<div class="rr-build-finishes rr-build-draws">${chips}</div><div class="rr-build-note rr-build-wrap">${escape(tt(ERASE_HINT[manager.eraseShape] || ERASE_HINT.brush))}</div>`, tt('Ctrl: Rectangle'))
                + section(tt('Only'), `<div class="rr-build-finishes rr-build-pair">${onlyChip('', 'Everything')}${onlyChip('walls', 'Walls and openings')}${onlyChip('floors', 'Floors and stairs')}${onlyChip('roofs', 'Roofs')}${onlyChip('shapes', 'Shapes')}${onlyChip('rocks', 'Rocks')}</div>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('Take the roof off a house, or clear the walls and keep the floor.'))}</div>`);
        } else if (s.kind === 'blueprint') {
            const plans = manager.structures(true);
            head = this._t('build.blueprint');
            // A building picked up in move mode that came from a plan can be laid again from it.
            const map = this.currentMap(), E = manager.elevation();
            const record = manager.mode === 'move' && manager.selectedGroup && E && map ? E.structureOf(map, manager.selectedGroup) : null;
            if (record) foot = `<button type="button" class="rr-btn-secondary rr-build-relay" title="${tt('Lay this building again from its plan as the plan is now.')}">${tt('Rebuild from plan')}</button>`;
            // Stamp a plan, or pick up a building already on the map and move, turn, size or remove it: a button for each.
            const moving = manager.mode === 'move';
            const modes = `<div class="rr-build-finishes rr-build-pair">${[['stamp', 'Stamp a plan'], ['move', 'Move a building']].map(([value, label]) =>
                `<button type="button" class="rr-build-chip rr-build-bpmode" data-value="${value}" aria-pressed="${(moving ? 'move' : 'stamp') === value}"${value === 'move' ? ` title="M"` : ''}><span>${escape(tt(label))}</span></button>`).join('')}</div>`;
            // Each plan as its picture (written beside it when it was saved), its name and size.
            const pictureOf = plan => {
                try {
                    const fs = require('fs'), path = require('path'), file = path.join(manager.projectPath(), '3d', 'Structures', plan.file.replace(/\.json$/i, '.png'));
                    return fs.existsSync(file) && typeof RRAssetFiles !== 'undefined' ? RRAssetFiles.toUrl(file) : '';
                } catch (error) { return ''; }
            };
            const tiles = plans.map(plan => {
                const url = pictureOf(plan) || this.planPicture(plan), size = Array.isArray(plan.plan.size) ? plan.plan.size.slice(0, 2).join(' × ') : '';
                return `<button type="button" class="rr-build-plan-tile" data-value="${escape(plan.file)}" aria-pressed="${manager.structure === plan.file && !moving}" title="${escape(plan.name)}">`
                    + `<span class="rr-build-plan-face${url ? '' : ' is-plain'}"${url ? ` style="background-image:url('${escape(url)}')"` : ''}>${url ? '' : this.icon('blueprint', 22)}</span>`
                    + `<span class="rr-build-plan-name">${escape(plan.name)}</span><span class="rr-build-plan-size">${escape(size)}</span></button>`;
            }).join('');
            const sizeChips = value => `<div class="rr-build-finishes rr-build-stampsize">${[1, 2, 3, 4].map(n => `<button type="button" class="rr-build-chip rr-build-stampscale" data-value="${n}" aria-pressed="${value === n}">×${n}</button>`).join('')}</div>`;
            if (!plans.length) body = lead(this._t('build.noBlueprints'));
            else if (!moving) {
                body = lead(this._t('build.blueprintHint')) + modes
                    + section(tt('Plan'), `<div class="rr-build-plan-grid">${tiles}</div>`, plans.find(plan => plan.file === manager.structure)?.name || '')
                    + section(this._t('build.direction'), facing(manager.rot || 0))
                    + section(tt('Size'), sizeChips(manager.stampScale || 1) + `<div class="rr-build-note rr-build-wrap">${escape(tt('Times the plan\'s own size.'))}</div>`);
            } else {
                const held = !!manager.selectedGroup, scale = record ? record.scale : 1;
                const button = (cls, label, title, icon) => `<button type="button" class="rr-btn-secondary ${cls}"${title ? ` title="${escape(title)}"` : ''}${held ? '' : ' disabled'}>${icon ? this.icon(icon, 16) : ''}<span>${escape(label)}</span></button>`;
                const nudge = (dx, dy, arrow, key) => `<button type="button" class="rr-btn-secondary rr-build-nudge" data-dx="${dx}" data-dy="${dy}" title="${escape(key)} (${escape(tt('Shift: 5 tiles'))})" aria-label="${escape(key)}"${held ? '' : ' disabled'}>${arrow}</button>`;
                body = lead(escape(tt(held ? 'Drag it, or use the buttons. Click another building to pick that one up.' : 'Click a building on the map to pick it up.'))) + modes
                    + section(tt('Building'), `<div class="rr-build-actions">${button('rr-build-bpturn', tt('Turn'), 'R', 'turn')}${button('rr-build-bpdelete', this._t('build.remove'), 'Delete')}</div>`
                        + `<div class="rr-build-subhead">${escape(tt('Nudge'))}</div><div class="rr-build-nudges">${nudge(0, -1, '↑', '↑')}${nudge(-1, 0, '←', '←')}${nudge(1, 0, '→', '→')}${nudge(0, 1, '↓', '↓')}</div>`
                        + (record ? `<div class="rr-build-subhead">${escape(tt('Size'))}</div>` + sizeChips(scale).replace(/rr-build-stampscale/g, 'rr-build-bpscale') : ''));
            }
        } else {
            // A piece or a shape, in hand or placed: what a click does, then its sizes or shape, facing, material and
            // its own cards; the finish and the rarer settings under Advanced.
            const piece = s.piece || null;
            const kind = s.kind;
            head = (s.placed ? this._t('build.selected') + ': ' : '') + (kind === 'wedge' ? this._t('pieces.kind.ramp') : this._t('pieces.kind.' + kind));
            const rot = piece ? (s.shape ? Math.round(((piece.angle || 0) / 90) % 4) : piece.rot) : (s.shape ? 0 : manager.rot);
            let advanced = '';
            const isRoundFloor = !piece && kind === 'floor' && manager.floorShape === 'round';
            body += lead(piece ? this._t('build.hint.edit') : kind === 'rock' ? this._t('build.rock.hint') : s.shape ? this._t('build.hint.place') : isRoundFloor ? escape(tt('Smooth circular floor slab with clean edges. Click to place, or drag across tiles to size.')) : escape(tt('Click to place one. Drag to draw, as the Draw card below is set.')));
            // Windows, doorways, panes and doors go into a wall pointed at; a wall fills an opening.
            if (!piece && PieceBuilderManager.OPENINGS.includes(kind)) body += lead(escape(tt('Point at a wall to set it into the wall, where you point. The wall\'s material and height are kept.')));
            if (!piece && kind === 'wall') body += lead(escape(tt('Point at a window or doorway to wall it up.')));
            // A rock: sizes to start from, the one in use lit; in hand, whether each rock of a drag varies.
            let rockPresets = '';
            if (kind === 'rock') {
                const size = (piece ? piece.size : manager.sizeFor(kind)).join(',');
                const named = Object.entries(BuildHotbar.ROCK_PRESETS).find(([, dims]) => dims.join(',') === size);
                rockPresets = `<div class="rr-build-shapes">${Object.entries(BuildHotbar.ROCK_PRESETS).map(([name, dims]) => `<button type="button" class="rr-build-chip rr-build-rockpreset" data-preset="${name}" aria-pressed="${dims.join(',') === size}" title="${dims.join(' × ')}">${this.icon('rock', 20)}<span>${this._t('build.rock.' + name)}</span></button>`).join('')}</div>`;
                // In hand the presets lead; a placed rock has them on its Size tab.
                if (!piece) body += section(tt('Size'), rockPresets + `<label class="rr-build-check"><input type="checkbox" class="rr-build-rockvary"${manager.rockVary ? ' checked' : ''}> ${this._t('build.rock.vary')}</label>`, named ? this._t('build.rock.' + named[0]) : size.split(',').join(' × '));
            }
            // Which shape: every one as an icon, its name on hover and in the card's corner (a placed one changes kind and keeps its size and place).
            const shapeGrid = s.shape && kind !== 'wedge' && kind !== 'rock' ? `<div class="rr-build-shape-grid">${this.shapeKinds().filter(k => k !== 'wedge').map(k => `<button type="button" class="rr-build-chip rr-build-shape" data-shape="${k}" aria-pressed="${k === kind}" title="${escape(this._t('pieces.kind.' + k))}" aria-label="${escape(this._t('pieces.kind.' + k))}">${this.icon(k, 20)}</button>`).join('')}</div>` : '';
            if (shapeGrid && !piece) body += section(tt('Shape'), shapeGrid, this._t('pieces.kind.' + kind));
            // A shape in hand turns too (R, or these): it goes down facing the way chosen.
            if ((!s.shape && (BuildHotbar.FACING.includes(kind) || s.placed)) || (s.shape && !piece && kind !== 'rock')) body += section(this._t('build.direction'), facing(s.shape && !piece ? manager.rot || 0 : rot));
            // In hand: how a drag lays it, and the level it is laid at. Placed: where it stands, to type or step.
            if (!piece && kind === 'floor') {
                const shapeBtn = (value, label) => `<button type="button" class="rr-build-chip rr-build-fshape" data-shape="${value}" aria-pressed="${(manager.floorShape || 'square') === value}"><span>${escape(tt(label))}</span></button>`;
                body += section(tt('Floor Shape'), `<div class="rr-build-finishes rr-build-pair">${shapeBtn('square', 'Square')}${shapeBtn('round', 'Round')}</div>`);
            }
            if (!piece && (!s.shape || kind === 'rock') && !isRoundFloor) body += drawCard();
            if (!piece && !s.shape) body += section(tt('Height off the ground (Z)'), levelRow(manager.level, manager.levelStep(kind)), 'Q / E');
            // A floor in hand: Square lays N×N tile slabs; Round lays a smooth circular floor disc with clean edges.
            if (!piece && kind === 'floor') {
                if (isRoundFloor) {
                    const diam = manager.floorDiameter || 6;
                    body += section(tt('Size'), slide('rr-build-fdiam', tt('Diameter'), diam, 1, 60, 1, 'diameter', 'x', Math.max(12, diam))
                        + `<div class="rr-build-finishes rr-build-floorbrush">${[2, 4, 6, 8, 12, 16, 24, 34].map(n => `<button type="button" class="rr-build-chip rr-build-fdiam-preset" data-value="${n}" aria-pressed="${diam === n}">${n}</button>`).join('')}</div>`
                        + `<div class="rr-build-note rr-build-wrap">${escape(tt('Smooth circular floor slab with clean edges. Click to place, or drag across tiles to size.'))}</div>`);
                } else {
                    body += section(tt('Size'), `<div class="rr-build-finishes rr-build-floorbrush">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" class="rr-build-chip rr-build-fbrush" data-value="${n}" aria-pressed="${manager.floorBrush === n}">${n}×${n}</button>`).join('')}</div>`
                        + `<div class="rr-build-note rr-build-wrap">${escape(tt('Tiles laid at each click; a Line of floor is this wide. Switch Floor Shape to Round for smooth circular floors.'))}</div>`);
                }
            }
            // A wall's, a pane's or a pillar's height: a storey (5) unless set, a garden wall lower, a hall higher.
            if (PieceBuilderManager.HEIGHT_KINDS.includes(kind)) {
                const tall = piece ? (piece.height || PieceBuilderManager.defaultHeight(kind)) : manager.heightFor(kind);
                body += section(tt('Size'), slide('rr-build-height', tt('Height'), tall, 0.5, 40, 0.25, 'height', 'y', 0)
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('In tiles. One floor of a building is 5; a character stands 3.'))}</div>`, tall === 5 ? tt('one floor') : '');
            }
            if (piece && !s.shape) {
                const map = this.currentMap();
                // One row: the tile it stands on and how far off the ground (Z, in tiles: Q and E step it too). It was
                // two fields, a heading and a row of buttons, three rows for three numbers (owner, 2026-11-14).
                const zHint = escape(tt('Z: how many tiles the piece is raised off the ground of its tile. 0 stands on the ground.'));
                body += section(tt('Position'), `<div class="rr-build-position rr-build-position3">${num('rr-build-cell', 'X', piece.x, 0, map ? map.width - 1 : 999, 1, 'x')}${num('rr-build-cell', 'Y', piece.y, 0, map ? map.height - 1 : 999, 1, 'y')}`
                    + `<label class="rr-build-field" title="${zHint}"><span>Z</span><input type="number" class="database-field-value rr-build-level-value" value="${piece.z}" min="0" max="240" step="${manager.levelStep(kind)}" title="${zHint}"></label></div>`, tt('Z: tiles off the ground'));
            }
            // A rock's sides and top share one card: the same swatches, a tab each (its top: nothing, the map's own ground, or any material).
            if (kind === 'rock') {
                const material = piece ? piece.material : manager.material;
                const cap = piece ? (piece.cap || '') : manager.rockCap;
                const capChip = (value, label) => `<button type="button" class="rr-build-chip rr-build-rockcap" data-cap="${value}" aria-pressed="${cap === value}">${label}</button>`;
                const top = `<div class="rr-build-rockcaps">${capChip('', this._t('build.rock.capNone'))}${capChip('ground', this._t('build.rock.capGround'))}</div>`
                    + RRMaterialPopup.tile({ cls: 'rr-build-rockcap-tile', value: cap && cap !== 'ground' ? cap : '', url: materialUrl(cap), blank: this._t('pieces.material'), attrs: `title="${escape(this._t('build.rock.top'))}"` });
                const capName = cap === '' ? this._t('build.rock.capNone') : cap === 'ground' ? this._t('build.rock.capGround') : RRMaterialPopup.label(cap);
                body += `<div class="lit-section rr-build-section">` + this.paneTabs('rockmat', [['sides', `${this._t('pieces.material')} · ${escape(material ? RRMaterialPopup.label(material) : this._t('pieces.plain'))}`, swatches(material) + tintRow(piece ? piece.tint : manager.rockTint)], ['top', `${this._t('build.rock.top')} · ${escape(capName)}`, top]]) + '</div>';
            } else body += materialCard(piece ? piece.material : manager.material, piece ? piece.tint : (manager.tints || {})[kind]);
            // A pillar's thickness, a roof's pitch: in hand, or the one placed.
            if (kind === 'pillar' || kind === 'roof') {
                const pillar = kind === 'pillar', value = pillar ? (piece ? piece.thick || 0.4 : manager.pillarThick) : (piece ? piece.rise || 1 : manager.roofRise);
                const shown = pillar ? Math.round(value * 100) / 100 : value;
                body += section(tt(pillar ? 'Shape' : 'Pitch¦roof'), `<label class="rr-build-range"><span>${tt(pillar ? 'Thickness' : 'Ridge height')}</span><input type="range" class="rr-build-pshape" data-key="${pillar ? 'thick' : 'rise'}" min="${pillar ? 0.1 : 0.25}" max="${pillar ? 1 : 6}" step="${pillar ? 0.05 : 0.25}" value="${value}" data-no-stepper><b class="rr-build-pshape-value">${shown}</b></label>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt(pillar ? 'Across, in tiles: 0.1 a pole, 1 a column a tile wide.' : 'In tiles over the eaves: 1 is a 45° gable; less a flat roof, more a steep one.'))}</div>`);
            }
            if (kind === 'door') body += this.doorSections(piece, section);
            if (kind === 'window') body += this.windowSections(piece, section);
            // A flight's steps and width, in hand or placed (a placed flight is laid again from its foot).
            const flight = kind === 'stair' && s.placed && manager.stairFlight ? manager.stairFlight(piece) : null;
            if (kind === 'stair') body += section(tt('Size'), num('rr-build-steps', this._t('build.steps'), flight ? flight.steps : manager.stairSteps, 1, BuildHotbar.MAX_RUN, 1, 'steps')
                + num('rr-build-stairwidth', this._t('build.stairWidth'), flight ? flight.width : manager.stairWidth, 1, 20, 1, 'width')
                + (!s.placed ? `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-switch-spiral"><span>${escape(tt('Curved / Spiral Stairs…'))}</span></button></div>` : ''));
            // A ladder's height and width, in hand or placed (a placed one is laid again from its foot).
            const ladder = kind === 'ladder' && piece && manager.ladderFlight ? manager.ladderFlight(piece) : null;
            if (kind === 'ladder') body += section(tt('Size'), num('rr-build-ladderheight', tt('Height'), ladder ? ladder.height : manager.ladderHeight, 0.5, BuildHotbar.MAX_RUN, 0.1, 'height')
                + num('rr-build-ladderwidth', tt('Width'), ladder ? ladder.width : manager.ladderWidth, 0.5, 20, 0.1, 'width'));
            if (s.shape) {
                const size = piece ? piece.size : manager.sizeFor(kind);
                const labels = kind === 'wedge' ? [tt('Width'), tt('Height'), tt('Length')] : [tt('Width'), tt('Height'), tt('Depth')];
                const sizeRows = [0, 1, 2].map(i => slide('rr-build-size', labels[i], size[i], 0.25, 60, 0.05, String(i), ['x', 'y', 'z'][i], Math.max(4, size[i]))).join('');
                const own = (typeof DatabaseStructureEditor !== 'undefined' && DatabaseStructureEditor.SHAPE_PARAMS[kind]) || {};
                let settings = '';
                if ('sides' in own) settings += num('rr-build-param', tt('Sides'), piece?.sides ?? manager.params?.[kind]?.sides ?? own.sides, 3, 32, 1, 'sides');
                if ('taper' in own) settings += num('rr-build-param', tt('Top') + ' %', Math.round((piece?.taper ?? manager.params?.[kind]?.taper ?? own.taper) * 100), 0, 100, 5, 'taper');
                if ('style' in own) {
                    const curStyle = piece?.style ?? manager.params?.[kind]?.style ?? own.style;
                    const styles = kind === 'viewport' ? BuildHotbar.VIEWPORT_STYLES : kind === 'spiral' ? BuildHotbar.SPIRAL_STYLES : [['round', 'Round'], ['angular', 'Angular'], ['pointed', 'Pointed'], ['flat', 'Flat']];
                    settings += `<div class="rr-build-finishes">${styles.map(([id, label]) =>
                        `<button type="button" class="rr-build-chip rr-build-archstyle" data-style="${id}" aria-pressed="${curStyle === id}"><span>${escape(tt(label))}</span></button>`).join('')}</div>`;
                }
                const vpStyle = kind === 'viewport' ? (piece?.style ?? manager.params?.[kind]?.style ?? own.style) : '';
                if ('sweep' in own && (kind !== 'viewport' || vpStyle === 'curved')) settings += num('rr-build-param', tt(kind === 'spiral' ? 'Curve' : 'Around') + ' °', piece?.sweep ?? manager.params?.[kind]?.sweep ?? own.sweep, 15, kind === 'spiral' ? 720 : 360, 15, 'sweep');
                if ('steps' in own) settings += num('rr-build-param', tt('Steps¦stairs'), piece?.steps ?? manager.params?.[kind]?.steps ?? own.steps, 3, 48, 1, 'steps');
                if ('thick' in own) settings += num('rr-build-param', tt(kind === 'viewport' ? 'Frame' : kind === 'spiral' ? 'Tread width' : 'Wall') + ' %', Math.round((piece?.thick ?? manager.params?.[kind]?.thick ?? own.thick) * 100), kind === 'spiral' ? 10 : 2, kind === 'spiral' ? 95 : 100, 2, 'thick');
                if ('turn' in own) {
                    const curTurn = piece?.turn ?? manager.params?.[kind]?.turn ?? own.turn;
                    settings += `<div class="rr-build-finishes">${[['ccw', 'Curve Left (CCW)'], ['cw', 'Curve Right (CW)']].map(([id, label]) =>
                        `<button type="button" class="rr-build-chip rr-build-spiralturn" data-turn="${id}" aria-pressed="${curTurn === id}"><span>${escape(tt(label))}</span></button>`).join('')}</div>`;
                }
                if ('mullions' in own) settings += num('rr-build-param', tt('Mullions'), piece?.mullions ?? manager.params?.[kind]?.mullions ?? own.mullions, 0, 12, 1, 'mullions');
                if ('rough' in own) settings += num('rr-build-param', tt('Rough') + ' %', Math.round((piece?.rough ?? manager.params?.[kind]?.rough ?? own.rough) * 100), 0, 100, 5, 'rough');
                if (kind === 'viewport') {
                    const glassVal = piece ? piece.glass : manager.params?.viewport?.glass;
                    const hasGlass = glassVal !== false;
                    const glassHex = typeof glassVal === 'string' ? glassVal : '#bfe6ff';
                    settings += `<label class="rr-build-check"><input type="checkbox" class="rr-build-vpglass" data-key="glass"${hasGlass ? ' checked' : ''}> ${tt('Glass pane')}</label>`;
                    if (hasGlass) settings += `<div class="rr-build-range"><span>${tt('Glass tint')}</span>${typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-vpglasstint', glassHex) : `<input type="color" class="rr-build-vpglasstint" value="${glassHex}">`}</div>`;
                }
                if (piece) {
                    // A placed shape's size, place and turn as tabs (as the event model panel's), one pane at a time.
                    const tabIds = shapeGrid ? ['shape'].concat(BuildHotbar.SHAPE_TABS) : BuildHotbar.SHAPE_TABS;
                    const tab = tabIds.includes(this._shapeTab) ? this._shapeTab : 'size';
                    const shapeAt = [piece.x + 0.5 + (piece.offset ? piece.offset[0] || 0 : 0), piece.y + 0.5 + (piece.offset ? piece.offset[1] || 0 : 0)];
                    // In the handles' colours: red X, green up, blue Z; the rings alike (tilt about red, turn about green, roll about blue).
                    const pane = tab === 'shape' ? shapeGrid : tab === 'offset'
                        ? slide('rr-build-pos', 'X', shapeAt[0], 0, 999, 0.05, 'x', 'x', 4) + slide('rr-build-pos', tt('Up'), piece.z, 0, BuildHotbar.MAX_RUN, 0.25, 'z', 'y', 6) + slide('rr-build-pos', 'Z', shapeAt[1], 0, 999, 0.05, 'y', 'z', 4)
                        : tab === 'rotate'
                            ? slide('rr-build-turn', tt('Tilt'), piece.tilt || 0, 0, 359, 1, 'tilt', 'x') + slide('rr-build-turn', tt('Turn'), (((piece.angle || 0) + (piece.rot || 0) * 90) % 360 + 360) % 360, 0, 359, 1, 'angle', 'y') + slide('rr-build-turn', tt('Roll'), piece.roll || 0, 0, 359, 1, 'roll', 'z')
                            : rockPresets + sizeRows + (settings ? `<div class="rr-build-subhead">${this._t('build.settings')}</div>${settings}` : '');
                    const tabs = [['shape', tt('Shape')], ['size', tt('Size')], ['offset', tt('Position')], ['rotate', tt('Rotate')]].filter(([id]) => tabIds.includes(id))
                        .map(([id, label]) => `<button type="button" role="tab" class="map-props-btn rr-build-tab${id === tab ? ' primary' : ''}" aria-selected="${id === tab}" data-tab="${id}">${label}</button>`).join('');
                    // Which handles the 3D view shows on it: every one, or only the arrows, the rings or the size cubes.
                    const handles = [['all', 'All'], ['move', 'Move'], ['turn', 'Turn'], ['size', 'Size']].map(([mode, label]) =>
                        `<button type="button" class="rr-build-chip rr-build-mode" data-mode="${mode}" aria-pressed="${(manager.gizmoMode || 'all') === mode}"><span>${escape(tt(label))}</span></button>`).join('');
                    body += section(tt('Handles'), `<div class="rr-build-finishes rr-build-handles">${handles}</div>`)
                        + `<div class="lit-section rr-build-section"><div class="rr-build-tabs" role="tablist">${tabs}</div><div class="lit-section-body">${pane}</div></div>`;
                } else if (kind === 'rock') {
                    // A rock in hand starts from its preset sizes; the exact sizes wait under Advanced.
                    advanced += `<div class="rr-build-subhead">${tt('Size')}</div>${sizeRows}` + (settings ? `<div class="rr-build-subhead">${this._t('build.settings')}</div>${settings}` : '');
                } else {
                    // In hand: its sizes, a step bigger or smaller ([ and ]), and the settings that make it what it is (sides, taper, sweep).
                    const steps = `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-shapescale" data-step="-1" title="[">${escape(tt('Smaller'))} <kbd>[</kbd></button><button type="button" class="rr-btn-secondary rr-build-shapescale" data-step="1" title="]">${escape(tt('Bigger'))} <kbd>]</kbd></button></div>`;
                    body += section(tt('Size'), sizeRows + steps + (settings ? `<div class="rr-build-subhead">${this._t('build.settings')}</div>${settings}` : ''));
                }
            }
            advanced += `<div class="rr-build-subhead">${this._t('build.finish')}</div>` + finishes(piece || { finish: manager.finish, surface: manager.surface });
            body += more(kind, advanced);
            // A placed piece: the whole building it belongs to is a click away (a double-click on the map does the same).
            if (s.placed) foot = `<button type="button" class="rr-btn-secondary rr-build-select-whole" title="${escape(tt('Double-click a piece to do the same.'))}">${this.icon('select', 16)}<span>${escape(tt('Select whole building'))}</span></button>`
                + `<button type="button" class="rr-btn-secondary rr-build-duplicate" title="Ctrl+D">${escape(tt('Duplicate'))}</button>`
                + `<button type="button" class="rr-btn-secondary rr-build-remove">${this._t('build.remove')}</button>`;
        }
        this.setPanel(s.kind === 'wedge' ? 'ramp' : s.kind === 'many' ? 'select' : s.kind, head, body, foot);
        this.bindPanel(s);
    }

    // ---- Several pieces selected: the parts of the building, a material each ----

    /** What each part is called: the bar's own word for its pieces where it has one (a window's frame as its own card names it). */
    static PART_NAMES = {
        wall: 'pieces.kind.wall', inner: 'build.parts.inner', floor: 'pieces.kind.floor', ceiling: 'build.parts.ceiling', roof: 'pieces.kind.roof',
        stair: 'pieces.kind.stair', ramp: 'pieces.kind.ramp', ladder: 'pieces.kind.ladder', pillar: 'pieces.kind.pillar', door: 'pieces.kind.door',
        glass: 'pieces.kind.glass', fence: 'pieces.kind.fence', path: 'build.parts.path', block: 'pieces.kind.block', shape: 'build.shape', rock: 'pieces.kind.rock'
    };

    partName(key) { return key === 'frame' ? this._tt('Window frame') : this._t(BuildHotbar.PART_NAMES[key] || 'build.parts.all'); }

    /** Every part as one, for the row that paints them all: its materials are theirs, a window's frame left out (a pick here leaves frames be). */
    wholePart(parts, count) {
        const materials = [];
        for (const part of parts) if (part.key !== 'frame') for (const name of part.materials) if (!materials.includes(name)) materials.push(name);
        return { key: '', count, materials, mixed: materials.length > 1, material: materials.length === 1 ? materials[0] : materials.length ? null : '' };
    }

    /** The part whose name is pressed, which the Finish card edits; null is every part. A frame has no finish of its own. */
    partInHand(parts) {
        const part = parts.length > 1 ? parts.find(entry => entry.key === this._partInHand && entry.key !== 'frame') || null : null;
        if (!part) this._partInHand = '';
        return part;
    }

    /**
     * Called as the rows are drawn again: another selection starts from every part, and the same one keeps
     * its place (how far the panel was scrolled, which row's control had the keyboard), which bindParts puts back.
     */
    keepPartsView(parts) {
        const manager = this.manager(), panel = this.panel;
        const same = !!manager && this._partsFor === manager.selectedIds && !!panel.querySelector('.rr-build-part-tile');
        if (!same) this._partInHand = '';
        const active = same && typeof document !== 'undefined' ? document.activeElement : null;
        const held = active && panel.contains(active) && active.closest ? active : null;
        this._partsKeep = same ? {
            scroll: panel.querySelector('.rr-build-panel-body')?.scrollTop || 0,
            focus: held && held.classList.contains('rr-build-part-name') ? `.rr-build-part-name[data-part="${held.dataset.part}"]`
                : held && held.classList.contains('rr-build-finish') ? `.rr-build-finish[data-finish="${held.dataset.finish}"]` : ''
        } : null;
        this._partsFor = manager ? manager.selectedIds : null;
        this._partsShown = parts;
    }

    /** The rows of the Materials card: each part's name (pressed when it is the one in hand), how many pieces, its material; the last row is all of them. */
    partRows(parts, whole, hand, urlOf) {
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const row = (part, name) => {
            const label = `<span class="rr-build-part-label">${escape(name)}</span><span class="rr-build-part-count">${part.count}</span>`;
            const pressed = hand ? hand.key === part.key : part.key === '';
            const title = part.key === 'frame' ? `<span class="rr-build-part-name">${label}</span>`
                : `<button type="button" class="rr-build-part-name" data-part="${part.key}" aria-pressed="${pressed}" title="${escape(this._t('build.parts.pick'))}">${label}</button>`;
            return `<div class="rr-build-part${part.key ? '' : ' rr-build-part-all'}" data-part="${part.key}" role="listitem">${title}${this.partTile(part, name, urlOf)}</div>`;
        };
        return `<div class="rr-build-parts" role="list">${parts.map(part => row(part, this.partName(part.key))).join('')}${row(whole, this._t('build.parts.all'))}</div>`;
    }

    /** A part's material as the tile that swaps it: its picture and name, or "Mixed" over the pictures of all it holds (bindParts lays those in). */
    partTile(part, name, urlOf) {
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const value = part.mixed ? '' : part.material || '';
        const shown = part.mixed ? this._t('build.parts.mixed') : value || this._t('pieces.plain');
        if (typeof RRMaterialPopup === 'undefined') return '';
        return RRMaterialPopup.tile({ cls: 'rr-build-part-tile' + (part.mixed ? ' is-mixed' : ''), value, url: urlOf(value), blank: shown,
            attrs: `data-part="${part.key}" title="${escape(this._t('pieces.material'))}" aria-label="${escape(name + ': ' + shown)}"` });
    }

    /** The rows' controls: a tile swaps its part's material (one undo step), a name takes its part in hand for Finish, pointing at a row lights its part in the view. */
    bindParts() {
        const panel = this.panel, manager = this.manager();
        if (!panel || !manager || !panel.querySelector('.rr-build-part-tile')) return;
        const parts = this._partsShown || [];
        const partOf = key => parts.find(part => part.key === key) || null;
        const urlOf = name => (manager.materials().find(entry => entry.name === name) || {}).url || '';
        // A mixed part shows what it holds: up to four of its materials as quarters of the tile's face.
        panel.querySelectorAll('.rr-build-part-tile.is-mixed').forEach(el => {
            const face = el.querySelector('.rr-material-tile-face'), part = partOf(el.dataset.part) || this.wholePart(parts, 0);
            const names = part.materials.slice(0, 4);
            if (!face || names.length < 2) return;
            const picture = name => { const url = urlOf(name); return url ? `url("${String(url).replace(/["\\]/g, '\\$&')}")` : 'linear-gradient(var(--color-bg-deep), var(--color-bg-deep))'; };
            const quarters = names.length === 2 ? [names[0], names[1], names[1], names[0]] : [names[0], names[1], names[2], names[3] || names[0]];
            face.classList.remove('is-plain');
            face.style.backgroundImage = quarters.map(picture).join(', ');
            face.style.backgroundPosition = '0 0, 100% 0, 0 100%, 100% 100%';
            face.style.backgroundSize = '50% 50%';
            face.style.backgroundRepeat = 'no-repeat';
        });
        panel.querySelectorAll('.rr-build-part-tile').forEach(el => el.addEventListener('click', () => {
            const key = el.dataset.part, part = partOf(key);
            // While its materials are open the part stays lit, wherever the pointer goes.
            this._partPin = el;
            this.showPart(part, el);
            this.openMaterials(el, {
                materials: manager.materials(), current: el.classList.contains('is-mixed') ? null : el.dataset.value,
                // A window frame with no material named wears the default wood: it has no plain.
                blank: key === 'frame' ? null : this._t('pieces.plain'),
                onHover: name => { if (name === null && this._partPin === el) { this._partPin = null; this.showPart(null); } },
                onPick: name => {
                    if (key) manager.paintSelectionPart(key, name); else manager.updateSelection({ material: name });
                    this.refreshParts();
                }
            });
        }));
        panel.querySelectorAll('button.rr-build-part-name').forEach(el => el.addEventListener('click', () => {
            this._partInHand = el.dataset.part;
            this._finishCustom = false;
            this.renderPanel();
        }));
        panel.querySelectorAll('.rr-build-part').forEach(row => {
            const part = partOf(row.dataset.part);
            const leave = () => { if (!this._partPin) this.showPart(null); };
            row.addEventListener('pointerenter', () => { if (!this._partPin) this.showPart(part, row); });
            row.addEventListener('pointerleave', leave);
            row.addEventListener('focusin', () => { if (!this._partPin) this.showPart(part, row); });
            row.addEventListener('focusout', event => { if (!row.contains(event.relatedTarget)) leave(); });
        });
        // Drawn again for the same selection: back where the panel was scrolled, the keyboard on the control it was on.
        const keep = this._partsKeep;
        this._partsKeep = null;
        if (keep) {
            const body = panel.querySelector('.rr-build-panel-body');
            if (body && keep.scroll) body.scrollTop = keep.scroll;
            if (keep.focus) panel.querySelector(keep.focus)?.focus({ preventScroll: true });
        }
        // An undo, a redo or any other edit of the pieces while the rows are up: they show the pieces as they are now.
        if (!this._onPartsEdited && typeof document !== 'undefined') {
            this._onPartsEdited = event => { if (event?.detail?.pieces) this.refreshParts(); };
            document.addEventListener('rr-map-edited', this._onPartsEdited);
        }
    }

    /** The rows drawn again when the pieces they show have changed; left alone while a field of the panel is being typed in or dragged. */
    refreshParts() {
        const panel = this.panel, manager = this.manager();
        if (!panel || !manager || !this.visible || !panel.querySelector('.rr-build-part-tile')) return false;
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        if (active && active.tagName === 'INPUT' && panel.contains(active)) return false;
        if (manager.mode !== 'select' || manager.selectionIds().length < 2 || this._partsShown === manager.selectionParts()) return false;
        this.renderPanel();
        return true;
    }

    /**
     * A part of the selection lit in the 3D view while its row is pointed at: its pieces keep the
     * selection's outline at full strength and the rest of the selection dims. `part` null (or the row
     * for all of them) puts the outline back. The part's boxes are the selection outline's own, so it
     * is drawn on the next frame and costs nothing between; the selection itself never changes.
     * `from` is the row or tile pointing: when it leaves the page the light goes with it.
     */
    showPart(part, from) {
        const view = (typeof window !== 'undefined' && window.reactor?.mapEditor3D) || null;
        const outline = view ? view.selectionOutline : null;
        const lit = this._partLit || (this._partLit = { line: null, dimmed: null, from: null, watch: null });
        const source = part && outline && outline.visible && typeof THREE !== 'undefined' ? outline.geometry.getAttribute('position') : null;
        // The outline holds twelve edges a selected piece, in the selection's order: anything else is not this selection's.
        const count = source ? source.count / 24 : 0;
        if (!source || !part.at.length || count !== this.manager()?.selectionIds().length || part.at.some(index => index >= count)) {
            if (lit.line) lit.line.visible = false;
            if (lit.dimmed !== null && outline) outline.material.opacity = lit.dimmed;
            lit.dimmed = null; lit.from = null;
            if (lit.watch) lit.watch.disconnect();
            view?.requestRender?.();
            return false;
        }
        const positions = new Float32Array(part.at.length * 72);
        part.at.forEach((index, i) => positions.set(source.array.subarray(index * 72, index * 72 + 72), i * 72));
        if (!lit.line) {
            lit.line = new THREE.LineSegments(new THREE.BufferGeometry(), outline.material.clone());
            lit.line.renderOrder = outline.renderOrder + 1;
            lit.line.userData.__reactorOverlay = true;
        }
        // A child of the selection's outline: hidden whenever that is, with nothing to remember.
        if (lit.line.parent !== outline) outline.add(lit.line);
        lit.line.geometry.dispose();
        lit.line.geometry = new THREE.BufferGeometry();
        lit.line.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        lit.line.geometry.computeBoundingSphere();
        lit.line.material.opacity = 1;
        lit.line.visible = true;
        if (lit.dimmed === null) { lit.dimmed = outline.material.opacity; outline.material.opacity = BuildHotbar.PART_DIM; }
        // The row can go without the pointer leaving it (the panel drawn again, the bar put away): the light goes then too.
        lit.from = from || null;
        if (lit.from && this.panel && typeof MutationObserver !== 'undefined') {
            if (!lit.watch) lit.watch = new MutationObserver(() => { const row = this._partLit.from; if (row && (!row.isConnected || row.offsetParent === null)) { this._partPin = null; this.showPart(null); } });
            lit.watch.observe(this.panel, { childList: true, attributes: true, attributeFilter: ['style', 'class'] });
        }
        view.requestRender?.();
        return true;
    }

    /** How strong the rest of the selection's outline stays while one part is lit. */
    static PART_DIM = 0.16;

    /** The panel's frame: its head (with the collapse toggle), the body and the foot; collapsed, the head alone. */
    setPanel(icon, head, body, foot) {
        const collapsed = this.collapsed();
        this.panel.innerHTML = `<div class="rr-build-panel-head">${this.icon(icon, 20)}<span class="rr-build-panel-title">${head}</span>`
            + `<button type="button" class="rr-build-collapse" aria-expanded="${!collapsed}" title="${this._tt('Collapse')}" aria-label="${this._tt('Collapse')}"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="${collapsed ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>`
            + `<div class="rr-build-panel-body">${body}</div>` + (foot ? `<div class="lit-section-footer rr-build-panel-foot">${foot}</div>` : '');
        this.panel.classList.toggle('is-collapsed', collapsed);
        this.bindChrome();
        this.layout();
    }

    /** What every panel shares: the collapse toggle, Advanced remembered open or shut, and tab strips that switch panes in place. */
    bindChrome() {
        const panel = this.panel;
        if (!panel) return;
        panel.querySelector('.rr-build-collapse')?.addEventListener('click', () => {
            this.setStored('rr-build-panel-collapsed', !this.collapsed());
            this.panel.classList.toggle('is-collapsed', this.collapsed());
            this._modelsBody = null;
            this.renderPanel();
        });
        panel.querySelectorAll('details.rr-build-more').forEach(el => el.addEventListener('toggle', () => {
            const open = Object.assign({}, this.stored('rr-build-more') || {});
            open[el.dataset.more] = el.open;
            this.setStored('rr-build-more', open);
        }));
        panel.querySelectorAll('[data-pane-tabs]').forEach(strip => strip.querySelectorAll('[data-pane]').forEach(button => button.addEventListener('click', () => {
            const key = strip.dataset.paneTabs, id = button.dataset.pane;
            this._paneTab = Object.assign({}, this._paneTab, { [key]: id });
            strip.querySelectorAll('[data-pane]').forEach(b => { const on = b === button; b.classList.toggle('primary', on); b.setAttribute('aria-selected', String(on)); });
            panel.querySelectorAll(`[data-pane-of="${key}"]`).forEach(pane => { pane.hidden = pane.dataset.paneId !== id; });
        })));
    }

    /** The pane a tab strip shows: the last one picked this session, else its first. */
    paneTab(key, ids) { const id = this._paneTab && this._paneTab[key]; return ids.includes(id) ? id : ids[0]; }

    /** A tab strip and its panes, every pane in the page (hidden but the one shown). */
    paneTabs(key, panes) {
        const shown = this.paneTab(key, panes.map(p => p[0]));
        return `<div class="rr-build-tabs" role="tablist" data-pane-tabs="${key}">${panes.map(([id, label]) => `<button type="button" role="tab" class="map-props-btn${id === shown ? ' primary' : ''}" aria-selected="${id === shown}" data-pane="${id}">${label}</button>`).join('')}</div>`
            + panes.map(([id, , body]) => `<div class="lit-section-body rr-build-pane" data-pane-of="${key}" data-pane-id="${id}"${id === shown ? '' : ' hidden'}>${body}</div>`).join('');
    }

    collapsed() { return this.stored('rr-build-panel-collapsed') === true; }
    moreOpen(key) { const open = this.stored('rr-build-more'); return !!(open && open[key]); }
    /** The editor's own preferences in local storage; nothing kept when storage is out of reach. */
    stored(key) { try { const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; return raw ? JSON.parse(raw) : null; } catch (error) { return null; } }
    setStored(key, value) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* kept for this session only */ } }

    /**
     * Fit the bar and the panel to the view: the bar across the bottom (compact slots that wrap
     * on a narrow view), the panel at the right above it and never over it, narrower on a narrow view.
     */
    layout() {
        const root = this.root, panel = this.panel, container = root && root.parentElement;
        if (!root || !panel || !container) return;
        const width = container.clientWidth || 0;
        if (!width) return;
        const compact = width < 1300, narrow = width < 760, short = (container.clientHeight || 0) < 560;
        root.classList.toggle('is-compact', compact);
        root.classList.toggle('is-narrow', narrow);
        root.classList.toggle('is-short', short);
        // Fit a nearly-full row before wrapping a single tool onto a mostly empty row.
        const slots = root.querySelectorAll('.rr-build-slot').length;
        const groups = root.querySelector('.rr-build-groups');
        const row = root.querySelector('.rr-build-slots');
        if (row) row.style.maxWidth = '';
        if (compact && slots) {
            const groupsWidth = groups ? groups.getBoundingClientRect().width + 4 : 0;
            const available = width - 24 - 14 - groupsWidth - slots * 4;
            const fit = Math.floor(available / slots);
            root.style.setProperty('--rr-build-slot-width', Math.max(38, Math.min(62, fit)) + 'px');
            // Too many for one row: rows of about the same length, not a full row and two strays under it.
            if (fit < 38 && row) {
                const perRow = Math.max(1, Math.floor((available + slots * 4) / 42));
                const each = Math.ceil(slots / Math.ceil(slots / perRow));
                row.style.maxWidth = Math.ceil(14 + groupsWidth + each * 42) + 'px';
            }
        } else root.style.removeProperty('--rr-build-slot-width');
        panel.classList.toggle('is-compact', compact);
        panel.classList.toggle('is-narrow', narrow);
        panel.style.width = (width >= 1100 ? 300 : width >= 760 ? 268 : Math.max(200, Math.min(248, width - 40))) + 'px';
        // As tall as what it holds, never past the bar: a short panel leaves the view free under it.
        const bar = root.style.display === 'none' ? 0 : root.getBoundingClientRect().height;
        container.style.setProperty('--rr-build-bottom-space', bar ? Math.ceil(bar + 12) + 'px' : '0px');
        panel.style.bottom = 'auto';
        panel.style.maxHeight = Math.max(120, Math.round((container.clientHeight || 0) - 12 - bar - 24)) + 'px';
    }

    // ---- Doors and window frames ------------------------------------------

    /** The settings a door in hand or selected shows. */
    doorOf(piece) {
        const manager = this.manager();
        return piece || Object.assign({}, manager.door, { material: manager.material });
    }

    /** A door's card: how it looks, how it opens and its sounds, on tabs. */
    doorSections(piece, section) {
        const tt = text => this._tt(text), d = this.doorOf(piece);
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const select = (key, options, value) => `<select class="database-field-value rr-build-door" data-key="${key}">${options.map(([v, label]) => `<option value="${v}"${v === value ? ' selected' : ''}>${escape(tt(label))}</option>`).join('')}</select>`;
        const row = (label, control) => `<label class="rr-build-field rr-build-setting"><span>${escape(label)}</span>${control}</label>`;
        let look = row(tt('Style'), select('style', BuildHotbar.DOOR_STYLES, d.style || 'plank'));
        // Its width in hand too: it is how wide an opening the door cuts in a wall.
        look += row(tt('Width'), `<input type="number" class="database-field-value rr-build-door" data-key="width" value="${d.width || 1}" min="1" max="6" step="1">`);
        // The casing round it: the door's own material unless another is chosen.
        const urlOf = name => ((this.manager()?.materials?.() || []).find(entry => entry.name === name) || {}).url || '';
        if (typeof RRMaterialPopup !== 'undefined') look += `<div class="rr-build-subhead">${escape(tt('Casing'))}</div>` + RRMaterialPopup.tile({ cls: 'rr-build-doorframe', value: d.frame || '', url: urlOf(d.frame), blank: tt('Same as the door'), attrs: `title="${escape(tt('Casing'))}"` });
        look += row(tt('Hinge'), select('hinge', [['left', 'Left'], ['right', 'Right']], d.hinge || 'left'))
            + row(tt('Opens'), select('swing', [['away', 'Away from the opener'], ['in', 'Inward'], ['out', 'Outward']], d.swing || 'away'));
        let opening = row(tt('Opening'), select('opens', BuildHotbar.DOOR_OPENS, d.opens || 'auto'));
        if ((d.opens || 'auto') === 'locked') {
            const by = d.lock && d.lock.switch ? 'switch' : d.lock && d.lock.item ? 'item' : '';
            opening += row(tt('Unlocked by'), select('lockBy', [['', 'Script'], ['switch', 'Switch'], ['item', 'Item']], by));
            if (by) opening += row(tt(by === 'switch' ? 'Switch' : 'Item'), `<input type="number" class="database-field-value rr-build-door" data-key="lockId" value="${d.lock[by]}" min="1" max="9999" step="1">`);
            opening += row(tt('Message'), `<input type="text" class="database-field-value rr-build-door" data-key="message" value="${escape(d.message ?? '')}" placeholder="${escape(typeof Reactor3D !== 'undefined' && Reactor3D.DOOR_LOCKED_TEXT || "It's locked.")}">`);
        }
        opening += row(tt('Tag'), `<input type="text" class="database-field-value rr-build-door" data-key="tag" value="${escape(d.tag || '')}">`);
        // Each sound: its file (the door's own, else the style's), a preview, and back to the default.
        const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
        const sounds = [['open', 'Open'], ['close', 'Close'], ['locked', 'Locked']].map(([key, label]) => {
            const own = d.sound && d.sound[key];
            const shown = R && R.doorSound ? R.doorSound(d, key) : own;
            const name = shown ? shown.name : '';
            return `<div class="rr-build-field rr-build-sound"><span>${escape(tt(label))}</span><div class="rr-build-sound-row">`
                + `<button type="button" class="rr-btn-secondary rr-build-door-sound" data-sound="${key}" title="${escape(name)}">${escape(name || tt('None'))}${own ? '' : ' · ' + escape(tt('Default'))}</button>`
                + `<button type="button" class="rr-btn-secondary rr-build-door-play" data-sound="${key}" title="${escape(tt('Preview'))}"${name ? '' : ' disabled'}>▶</button>`
                + `<button type="button" class="rr-btn-secondary rr-build-door-reset" data-sound="${key}" title="${escape(tt('Default'))}"${own ? '' : ' disabled'}>↺</button></div></div>`;
        }).join('');
        return `<div class="lit-section rr-build-section">`
            + this.paneTabs('door', [['look', tt('Door'), look], ['opening', tt('Opening'), opening], ['sounds', tt('Sounds'), sounds]]) + '</div>';
    }

    /** A window's frame card: its style, shutters and flower box. */
    windowSections(piece, section) {
        const manager = this.manager(), tt = text => this._tt(text);
        const frame = piece ? (piece.frame || null) : manager.windowFrame;
        const style = frame ? frame.style || 'cottage' : '';
        const row = (label, control) => `<label class="rr-build-field rr-build-setting"><span>${tt(label)}</span>${control}</label>`;
        let body = row('Style', `<select class="database-field-value rr-build-frame" data-key="style">${BuildHotbar.WINDOW_FRAMES.map(([v, label]) => `<option value="${v}"${v === style ? ' selected' : ''}>${tt(label)}</option>`).join('')}</select>`);
        if (frame) {
            const hasGlass = !!frame.glass;
            const glassHex = typeof frame.glass === 'string' ? frame.glass : '#bfe6ff';
            body += `<label class="rr-build-check"><input type="checkbox" class="rr-build-frame" data-key="glass"${hasGlass ? ' checked' : ''}> ${tt('Glass pane')}</label>`;
            if (hasGlass) body += `<div class="rr-build-range"><span>${tt('Glass tint')}</span>${typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-winglass', glassHex) : `<input type="color" class="rr-build-winglass" value="${glassHex}">`}</div>`;
            const shutters = frame.shutters || '';
            body += `<label class="rr-build-check"><input type="checkbox" class="rr-build-frame" data-key="shutters"${shutters ? ' checked' : ''}> ${tt('Shutters')}</label>`;
            if (shutters) body += `<div class="rr-build-range"><span>${tt('Color')}</span>${typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-shutters', shutters) : `<input type="color" class="rr-build-shutters" value="${shutters}">`}</div><label class="rr-build-check"><input type="checkbox" class="rr-build-frame" data-key="closed"${frame.closed ? ' checked' : ''}> ${tt('Closed')}</label>`;
            body += `<label class="rr-build-check"><input type="checkbox" class="rr-build-frame" data-key="flowerBox"${frame.flowerBox ? ' checked' : ''}> ${tt('Flower box')}</label>`;
            // The frame's own material (wood unless chosen).
            const urlOf = name => ((manager?.materials?.() || []).find(entry => entry.name === name) || {}).url || '';
            if (typeof RRMaterialPopup !== 'undefined') body += `<div class="rr-build-subhead">${tt('Frame material')}</div>` + RRMaterialPopup.tile({ cls: 'rr-build-winframe', value: frame.material || '', url: urlOf(frame.material), blank: tt('Wood') });
        }
        return section(tt('Window frame'), body);
    }

    /** The door and window cards' controls: a placed piece is edited (one undo step), the one in hand remembered. */
    bindDoorPanel(s, edit) {
        const panel = this.panel, manager = this.manager();
        if (!panel || !manager) return;
        const piece = s.piece || null;
        const door = () => this.doorOf(piece ? manager.selectedPiece() : null);
        const setDoor = patch => edit(patch, () => { for (const [key, value] of Object.entries(patch)) { if (value === undefined) delete manager.door[key]; else manager.door[key] = value; } manager._ghostChanged(); });
        panel.querySelectorAll('.rr-build-door').forEach(el => el.addEventListener('change', () => {
            const key = el.dataset.key, value = el.value, d = door();
            if (key === 'width') { const n = Math.max(1, Math.min(6, Math.floor(Number(value)) || 1)); setDoor({ width: n }); return; }
            if (key === 'lockBy') { setDoor({ lock: value ? { [value]: 1 } : undefined }); return; }
            if (key === 'lockId') { const by = d.lock && d.lock.switch ? 'switch' : 'item'; setDoor({ lock: { [by]: Math.max(1, Math.floor(Number(value)) || 1) } }); return; }
            if (key === 'message' || key === 'tag') { setDoor({ [key]: value.trim() ? value : undefined }); return; }
            setDoor({ [key]: value });
        }));
        const soundOf = key => { const d = door(); return Object.assign({}, d.sound || {}); };
        const casing = panel.querySelector('.rr-build-doorframe');
        casing?.addEventListener('click', () => this.openMaterials(casing, { materials: manager.materials(), current: casing.dataset.value, blank: this._tt('Same as the door'),
            onPick: name => setDoor({ frame: name || undefined }) }));
        panel.querySelectorAll('.rr-build-door-reset').forEach(el => el.addEventListener('click', () => {
            const sound = soundOf(); delete sound[el.dataset.sound];
            setDoor({ sound: Object.keys(sound).length ? sound : undefined });
        }));
        panel.querySelectorAll('.rr-build-door-sound').forEach(el => el.addEventListener('click', () => {
            const key = el.dataset.sound, files = this.seFiles();
            if (!files || typeof RRAudioPickerModal === 'undefined') return;
            const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
            const current = R && R.doorSound ? R.doorSound(door(), key) : null;
            RRAudioPickerModal.open({
                title: this._tt('Sounds'), folderLabel: 'SE', files, selected: current ? current.name : '',
                levels: { volume: current ? current.volume ?? 80 : 80, pitch: current ? current.pitch ?? 100 : 100, pan: 0 }, loopDefault: false, zIndex: 21000,
                onOk: result => {
                    const sound = soundOf();
                    sound[key] = { name: result && result.name ? result.name : '', volume: result ? result.volume : 80, pitch: result ? result.pitch : 100 };
                    setDoor({ sound });
                }
            });
        }));
        panel.querySelectorAll('.rr-build-door-play').forEach(el => el.addEventListener('click', () => {
            const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
            const sound = R && R.doorSound ? R.doorSound(door(), el.dataset.sound) : null;
            if (sound) this.previewSe(sound);
        }));
        const frameNow = () => { const p = piece ? manager.selectedPiece() : null; return p ? (p.frame ? Object.assign({}, p.frame) : null) : (manager.windowFrame ? Object.assign({}, manager.windowFrame) : null); };
        // A placed window's frame is its whole run's (the windows framed as one with it), one undo step.
        const setFrame = frame => {
            const placed = piece ? manager.selectedPiece() : null;
            const run = placed && manager.windowRun ? manager.windowRun(placed) : [];
            if (run.length > 1) {
                const keep = manager.selected;
                manager.selectedIds = run.map(p => p.id);
                manager.updateSelection({ frame: frame || undefined });
                manager.selectedIds = []; manager.selected = keep; manager._syncPanel();
                this.renderPanel();
                return;
            }
            edit({ frame: frame || undefined }, () => { manager.windowFrame = frame; manager._ghostChanged(); });
        };
        panel.querySelectorAll('.rr-build-frame').forEach(el => el.addEventListener('change', () => {
            const key = el.dataset.key, frame = frameNow() || { style: 'cottage' };
            if (key === 'style') { setFrame(el.value ? Object.assign(frame, { style: el.value }) : null); return; }
            if (key === 'glass') { if (el.checked) frame.glass = true; else delete frame.glass; setFrame(frame); return; }
            if (key === 'shutters') { if (el.checked) frame.shutters = (typeof Reactor3D !== 'undefined' && Reactor3D.SHUTTER_COLOUR) || '#3f5f3a'; else { delete frame.shutters; delete frame.closed; } setFrame(frame); return; }
            if (key === 'closed' || key === 'flowerBox') { if (el.checked) frame[key] = true; else delete frame[key]; setFrame(frame); }
        }));
        const winGlass = panel.querySelector('.rr-build-winglass');
        const paintWinGlass = hex => { const frame = frameNow() || { style: 'cottage' }; frame.glass = hex; clearTimeout(this._winGlassTimer); this._winGlassTimer = setTimeout(() => setFrame(frame), 250); };
        if (winGlass && winGlass.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(winGlass, paintWinGlass);
        else winGlass?.addEventListener('change', event => paintWinGlass(event.target.value));
        const shutters = panel.querySelector('.rr-build-shutters');
        const paintShutters = hex => { const frame = frameNow() || { style: 'cottage' }; frame.shutters = hex; clearTimeout(this._shutterTimer); this._shutterTimer = setTimeout(() => setFrame(frame), 250); };
        if (shutters && shutters.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(shutters, paintShutters);
        else shutters?.addEventListener('change', event => paintShutters(event.target.value));
        const frameTile = panel.querySelector('.rr-build-winframe');
        frameTile?.addEventListener('click', () => this.openMaterials(frameTile, { materials: manager.materials(), current: frameTile.dataset.value, blank: this._tt('Wood'),
            onPick: name => { const frame = frameNow() || { style: 'cottage' }; if (name) frame.material = name; else delete frame.material; setFrame(frame); } }));
    }

    /** The project's sound effects, for a door's sounds; null without a project. */
    seFiles() {
        const manager = this.manager(), root = manager && manager.projectPath ? manager.projectPath() : null;
        if (!root || typeof RRAssetFiles === 'undefined') return null;
        try { return RRAssetFiles.listUnique(require('path').join(root, 'audio', 'se'), RRAssetFiles.AUDIO_EXTENSIONS); } catch (error) { return null; }
    }

    /** Play a sound effect of the project once, at its volume and pitch. */
    previewSe(sound) {
        const files = this.seFiles() || [];
        const file = files.find(entry => entry.name === sound.name);
        if (!file || !file.absolutePath) return;
        try {
            if (this._preview) this._preview.pause();
            const audio = this._preview = new Audio(require('url').pathToFileURL(file.absolutePath).href);
            audio.volume = Math.max(0, Math.min(1, (sound.volume ?? 80) / 100));
            audio.playbackRate = Math.max(0.5, Math.min(1.5, (sound.pitch ?? 100) / 100));
            audio.preservesPitch = false;
            audio.play().catch(() => {});
        } catch (error) { /* no preview without a file */ }
    }

    bindPanel(s) {
        const panel = this.panel, manager = this.manager();
        const placed = !!s.piece || s.kind === 'many';
        // Many selected: the Finish card edits the part in hand, every selected piece when none is.
        const hand = s.kind === 'many' ? this.partInHand(this._partsShown || []) : null;
        const editMany = (patch, record) => (hand ? manager.updateSelectionPart(hand.ids, patch, record) : manager.updateSelection(patch, record));
        const edit = (patch, pending) => { if (s.kind === 'many') editMany(patch); else if (placed) manager.updateSelected(patch); else pending(); this.renderPanel(); };
        panel.querySelectorAll('.rr-build-shape').forEach(el => el.addEventListener('click', () => {
            const kind = el.dataset.shape;
            if (s.piece) {
                // Changing a placed shape keeps its place and size but takes the new shape's own settings.
                const own = (typeof DatabaseStructureEditor !== 'undefined' && DatabaseStructureEditor.SHAPE_PARAMS[kind]) || {};
                const patch = Object.assign({ kind }, own);
                manager.updateSelected(patch);
            } else { manager.lastShape = kind; manager.setKind(kind); }
            this.render();
        }));
        panel.querySelectorAll('.rr-build-rockcap').forEach(el => el.addEventListener('click', () => {
            const cap = el.dataset.cap || '';
            edit({ cap }, () => { manager.rockCap = cap; manager._ghostChanged(); });
        }));
        // The tint over the material: live while the picker moves, one undo step for the lot; None takes it off.
        const kindNow = s.kind === 'many' ? null : (s.piece ? s.piece.kind : manager.kind);
        let tinted = false;
        const putTint = (value, record) => {
            const tint = String(value || '').toLowerCase() === '#ffffff' ? '' : String(value || '').toLowerCase();
            if (s.kind === 'many') editMany({ tint }, record);
            else if (placed) manager.updateSelected({ tint }, record);
            else { manager.tints = Object.assign({}, manager.tints, { [kindNow]: tint }); manager._ghostChanged(); }
        };
        const tintSwatch = panel.querySelector('.rr-build-ptint');
        if (tintSwatch && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(tintSwatch, hex => { putTint(hex, !tinted); tinted = true; panel.querySelector('.rr-build-ptintnone')?.setAttribute('aria-pressed', 'false'); });
        panel.querySelector('.rr-build-ptintnone')?.addEventListener('click', () => { putTint('', true); this.renderPanel(); });
        panel.querySelector('.rr-build-rockvary')?.addEventListener('change', event => { manager.rockVary = event.target.checked; manager._ghostChanged(); });
        panel.querySelectorAll('.rr-build-rockpreset').forEach(el => el.addEventListener('click', () => {
            const size = BuildHotbar.ROCK_PRESETS[el.dataset.preset];
            if (!size) return;
            if (s.piece) manager.updateSelected({ size: size.slice() }); else manager.setSize('rock', size);
            this.renderPanel();
        }));
        panel.querySelectorAll('.rr-build-tab').forEach(el => el.addEventListener('click', () => { this._shapeTab = el.dataset.tab; this.renderPanel(); }));
        panel.querySelector('.rr-build-save-structure')?.addEventListener('click', () => this.openSaveStructureDialog());
        panel.querySelector('.rr-build-select-whole')?.addEventListener('click', () => { manager.selectConnectedAt(null); this.renderPanel(); });
        panel.querySelector('.rr-build-relay')?.addEventListener('click', () => { manager.relayFromPlan(); this.renderPanel(); });
        // The Blueprint panel's buttons: what M, R, [ ], the arrows and Delete do in Move.
        panel.querySelectorAll('.rr-build-bpmode').forEach(el => el.addEventListener('click', () => { manager.setMode(el.dataset.value); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-plan-tile').forEach(el => el.addEventListener('click', () => { manager.structure = el.dataset.value; manager.setMode('stamp'); manager._ghostChanged?.(); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-stampscale').forEach(el => el.addEventListener('click', () => { manager.stampScale = Number(el.dataset.value) || 1; manager._ghostChanged?.(); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-bpscale').forEach(el => el.addEventListener('click', () => {
            const E = manager.elevation(), map = this.currentMap(), record = E && map && manager.selectedGroup ? E.structureOf(map, manager.selectedGroup) : null;
            if (record) manager.scaleSelected((Number(el.dataset.value) || 1) - record.scale);
            this.renderPanel();
        }));
        panel.querySelector('.rr-build-bpturn')?.addEventListener('click', () => { manager.rotateSelected(); this.renderPanel(); });
        panel.querySelector('.rr-build-bpdelete')?.addEventListener('click', () => { manager.removeSelectedGroup(); this.renderPanel(); });
        panel.querySelectorAll('.rr-build-nudge').forEach(el => el.addEventListener('click', event => {
            const step = event.shiftKey ? 5 : 1;
            manager.nudgeSelected(Number(el.dataset.dx) * step, Number(el.dataset.dy) * step);
        }));
        this.bindDoorPanel(s, edit);
        if (s.kind === 'many') this.bindParts();
        // Height of a wall, a pane or a pillar: in hand, the one selected, or every one of a selection. The slider
        // runs through the sliders' own handler below (live, one undo step on release); the number when typed.
        const applyHeight = (value, record) => {
            const tall = Math.max(0.5, Math.min(40, Math.round((Number(value) || 5) * 4) / 4));
            if (s.kind === 'many') manager.setSelectionHeight(tall, record);
            else if (s.piece) manager.updateSelected({ height: tall === PieceBuilderManager.defaultHeight(s.piece.kind) ? undefined : tall }, record);
            else manager.setHeight(s.kind, tall);
        };
        panel.querySelectorAll('input[type=number].rr-build-height').forEach(el => el.addEventListener('change', () => { applyHeight(el.value, true); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-draw').forEach(el => el.addEventListener('click', () => { manager.setDrawShape(el.dataset.draw); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-edraw').forEach(el => el.addEventListener('click', () => { manager.setEraseShape(el.dataset.draw); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-eonly').forEach(el => el.addEventListener('click', () => { manager.setEraseOnly(el.dataset.value); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-fbrush').forEach(el => el.addEventListener('click', () => { manager.floorBrush = Number(el.dataset.value) || 1; manager._ghostChanged?.(); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-fshape').forEach(el => el.addEventListener('click', () => { manager.setFloorShape(el.dataset.shape); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-fdiam-preset').forEach(el => el.addEventListener('click', () => { manager.setFloorDiameter(Number(el.dataset.value) || 6); this.renderPanel(); }));
        panel.querySelectorAll('input[type=number].rr-build-fdiam').forEach(el => el.addEventListener('change', () => { manager.setFloorDiameter(Number(el.value) || 6); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-diagonal').forEach(el => el.addEventListener('click', () => { manager.setDiagonal(el.dataset.diagonal); this.renderPanel(); }));
        panel.querySelectorAll('.rr-build-rectfill').forEach(el => el.addEventListener('click', () => { manager.setRectFill(el.dataset.fill); this.renderPanel(); }));
        // The level: in hand it is where the next piece goes; placed, the selection is raised or lowered (one undo step a press).
        const levelStep = placed ? (s.kind === 'many' ? 0.25 : manager.levelStep(s.kind)) : manager.levelStep(s.kind);
        const setLevel = value => {
            if (placed) { const now = s.kind === 'many' ? Math.min(...manager.selectionPieces().map(p => p.z)) : s.piece.z; manager.raiseSelection(value - now); }
            else manager.setLevel(value);
            this.renderPanel();
        };
        panel.querySelectorAll('.rr-build-level-step').forEach(el => el.addEventListener('click', () => {
            const input = panel.querySelector('.rr-build-level-value');
            setLevel((Number(input?.value) || 0) + Number(el.dataset.step) * levelStep);
        }));
        panel.querySelector('.rr-build-level-value')?.addEventListener('change', event => setLevel(Number(event.target.value) || 0));
        panel.querySelectorAll('.rr-build-cell').forEach(el => el.addEventListener('change', () => {
            const value = Math.round(Number(el.value));
            if (!Number.isFinite(value) || !s.piece) return;
            manager.moveSelectionBy(el.dataset.key === 'x' ? value - s.piece.x : 0, el.dataset.key === 'y' ? value - s.piece.y : 0);
            this.renderPanel();
        }));
        panel.querySelector('.rr-build-turn-all')?.addEventListener('click', () => { manager.turnSelection(); this.renderPanel(); });
        panel.querySelector('.rr-build-duplicate')?.addEventListener('click', () => { manager.duplicateSelection(); this.renderPanel(); });
        // A preset chip sets the surface to the preset's (the sliders then start from it).
        const presets = (typeof Reactor3D !== 'undefined' && Reactor3D.PIECE_FINISHES) || {};
        panel.querySelectorAll('.rr-build-finish').forEach(el => el.addEventListener('click', () => {
            const f = el.dataset.finish, surface = f && presets[f] ? Object.assign({}, presets[f]) : null;
            this._finishCustom = false;
            edit({ finish: f, surface }, () => { manager.finish = f; manager.surface = surface; });
        }));
        panel.querySelector('.rr-build-finish-custom')?.addEventListener('click', event => {
            const rows = panel.querySelector('.rr-build-surface-rows');
            if (!rows) return;
            this._finishCustom = rows.hidden;
            rows.hidden = !rows.hidden;
            event.currentTarget.setAttribute('aria-pressed', String(!rows.hidden));
        });
        // The surface's own values: sliders live (one undo step a drag), numbers in percent, the tint by the colour popup.
        const currentSurface = () => {
            // Many selected: they start from the surface of the first of the part in hand (gold stays gold while a slider moves).
            const first = () => { const all = manager.selectionPieces(); return (hand ? all.find(piece => hand.ids.includes(piece.id)) : all[0]) || null; };
            const holder = s.kind === 'many' ? first() : (placed ? manager.selectedPiece() : { finish: manager.finish, surface: manager.surface });
            const base = holder ? (holder.surface || (holder.finish && presets[holder.finish])) : null;
            return Object.assign({ reflect: 0, gloss: 0.8, metal: 0, texture: 0, tint: '#ffffff' }, base || {});
        };
        const setSurface = (patch, record) => {
            const surface = Object.assign(currentSurface(), patch);
            // Kept whatever the reflection: at 0 it shows nothing, and raising it again brings the rest back.
            const plain = !surface.reflect && !surface.metal && !surface.texture && Math.abs(surface.gloss - 0.8) < 1e-6 && String(surface.tint).toLowerCase() === '#ffffff';
            const value = { finish: '', surface: plain ? null : surface };
            if (patch.reflect !== undefined) panel.querySelectorAll('.rr-surface-row:not([data-surface="reflect"])').forEach(row => row.classList.toggle('is-dimmed', !(surface.reflect > 0)));
            if (s.kind === 'many') editMany(value, record);
            else if (placed) manager.updateSelected(value, record);
            else { manager.finish = ''; manager.surface = value.surface; }
        };
        panel.querySelectorAll('input.rr-build-surface').forEach(el => el.addEventListener('change', () => {
            const n = Number(el.value); if (!Number.isFinite(n)) { this.renderPanel(); return; }
            setSurface({ [el.dataset.key]: Math.max(0, Math.min(100, n)) / 100 }, true); this.renderPanel();
        }));
        const surfaceTint = panel.querySelector('.rr-build-surface-tint');
        if (surfaceTint && typeof RRColorPopup !== 'undefined') {
            // One undo step each time the popup is opened, however long the colour is dragged about.
            let recorded = false;
            surfaceTint.addEventListener('click', () => { recorded = false; });
            RRColorPopup.bind(surfaceTint, hex => { setSurface({ tint: hex }, !recorded); recorded = true; });
        }
        panel.querySelectorAll('.rr-build-material-tile').forEach(el => el.addEventListener('click', () => this.openMaterials(el, {
            materials: manager.materials(), current: el.dataset.value, blank: this._t('pieces.plain'),
            onPick: name => edit({ material: name }, () => manager.setMaterial(name))
        })));
        panel.querySelectorAll('.rr-build-rockcap-tile').forEach(el => el.addEventListener('click', () => this.openMaterials(el, {
            materials: manager.materials(), current: el.dataset.value,
            onPick: cap => edit({ cap }, () => { manager.rockCap = cap; manager._ghostChanged(); })
        })));
        // A pillar's thickness or a roof's rise: live while the slider moves, one undo step a drag.
        const pieceShape = panel.querySelector('.rr-build-pshape');
        if (pieceShape) {
            let moved = false;
            const apply = (record) => {
                const key = pieceShape.dataset.key, value = Number(pieceShape.value), plainValue = key === 'thick' ? 0.4 : 1;
                const label = panel.querySelector('.rr-build-pshape-value'); if (label) label.textContent = String(value);
                if (placed) manager.updateSelected({ [key]: Math.abs(value - plainValue) < 1e-6 ? undefined : value }, record);
                else { if (key === 'thick') manager.pillarThick = value; else manager.roofRise = value; manager._ghostChanged(); }
            };
            pieceShape.addEventListener('input', () => { apply(!moved); moved = true; });
            pieceShape.addEventListener('change', () => { moved = false; });
        }
        panel.querySelectorAll('.rr-build-shapescale').forEach(el => el.addEventListener('click', () => {
            const kind = manager.kind, grow = Number(el.dataset.step) > 0 ? 1.25 : 0.8;
            manager.setSize(kind, manager.sizeFor(kind).map(v => v * grow));
            this.renderPanel();
        }));
        panel.querySelectorAll('.rr-build-rot').forEach(el => el.addEventListener('click', () => { const r = Number(el.dataset.rot); edit(s.shape ? { angle: r * 90 } : { rot: r }, () => { manager.rot = r; manager._syncPanel(); manager._ghostChanged(); }); }));
        panel.querySelectorAll('.rr-build-size').forEach(el => el.addEventListener('change', () => {
            const i = Number(el.dataset.key), v = Number(el.value);
            if (!Number.isFinite(v) || v <= 0) { this.renderPanel(); return; }
            const size = (placed ? s.piece.size : manager.sizeFor(s.kind)).slice(); size[i] = Math.max(0.25, Math.min(60, Math.round(v * 20) / 20));
            edit({ size }, () => manager.setSize(s.kind, size));
        }));
        panel.querySelectorAll('.rr-build-pos').forEach(el => el.addEventListener('change', () => {
            const v = Number(el.value); if (!Number.isFinite(v) || !placed) { this.renderPanel(); return; }
            const cx = s.piece.x + 0.5 + (s.piece.offset ? s.piece.offset[0] || 0 : 0), cy = s.piece.y + 0.5 + (s.piece.offset ? s.piece.offset[1] || 0 : 0);
            // Up is kept to the quarter tile (normalizePiece), so the row steps and rounds as the store does.
            if (el.dataset.key === 'z') manager.updateSelected({ z: Math.max(0, Math.round(v * 4) / 4) }); else manager.moveSelectedPieceTo(el.dataset.key === 'x' ? v : cx, el.dataset.key === 'y' ? v : cy);
            this.renderPanel();
        }));
        panel.querySelectorAll('.rr-build-turn').forEach(el => el.addEventListener('change', () => { const v = ((Math.round(Number(el.value)) || 0) % 360 + 360) % 360; if (placed) manager.updateSelected({ [el.dataset.key]: v }); this.renderPanel(); }));
        // Sliders: live while dragged, the number beside them following, one undo step on release.
        panel.querySelectorAll('.rr-build-slider').forEach(el => {
            const number = el.parentElement.querySelector('input[type=number]');
            let snapshot = null;
            el.addEventListener('pointerdown', () => { snapshot = placed || s.kind === 'many' ? manager._snapshot(manager.currentMap()) : null; });
            el.addEventListener('input', () => {
                // An arrow key on a focused slider comes with no press: its undo step is taken here.
                if (!snapshot && (placed || s.kind === 'many')) snapshot = manager._snapshot(manager.currentMap());
                const v = Number(el.value), key = el.dataset.key, kind = el.dataset.for;
                number.value = kind === 'rr-build-surface' ? Math.round(v * 100) : el.value;
                if (kind === 'rr-build-surface') { if (placed || !s.piece) setSurface({ [key]: v }, false); return; }
                if (kind === 'rr-build-height') { applyHeight(v, false); return; }
                if (kind === 'rr-build-fdiam') { manager.floorDiameter = Math.max(1, Math.min(60, Math.round(v * 4) / 4)); manager._ghostChanged?.(); return; }
                if (kind === 'rr-build-size') {
                    const size = (placed ? manager.selectedPiece().size : manager.sizeFor(s.kind)).slice(); size[Number(key)] = v;
                    if (placed) manager.updateSelected({ size }, false); else manager.setSize(s.kind, size);
                } else if (!placed) return;
                else if (kind === 'rr-build-turn') manager.updateSelected({ [key]: v }, false);
                else if (key === 'z') manager.updateSelected({ z: v }, false);
                else {
                    const now = manager.selectedPiece();
                    const cx = now.x + 0.5 + (now.offset ? now.offset[0] || 0 : 0), cy = now.y + 0.5 + (now.offset ? now.offset[1] || 0 : 0);
                    manager.moveSelectedPieceTo(key === 'x' ? v : cx, key === 'y' ? v : cy, undefined, false);
                }
            });
            el.addEventListener('change', () => {
                if (snapshot) { manager.undoStack.push(snapshot); if (manager.undoStack.length > 50) manager.undoStack.shift(); manager.redoStack.length = 0; manager.syncHistoryButtons?.(); }
                snapshot = null;
                el.blur();
                this.renderPanel();
            });
        });
        panel.querySelectorAll('.rr-build-param').forEach(el => el.addEventListener('change', () => {
            const key = el.dataset.key; let v = Number(el.value); if (!Number.isFinite(v)) { this.renderPanel(); return; }
            if (key === 'taper' || key === 'thick' || key === 'rough') v = Math.max(0, Math.min(1, Math.round(v) / 100));
            else if (key === 'sides') v = Math.max(3, Math.min(32, Math.round(v)));
            else if (key === 'mullions') v = Math.max(0, Math.min(12, Math.round(v)));
            else if (key === 'steps') v = Math.max(3, Math.min(48, Math.round(v)));
            else v = Math.max(15, Math.min(s.kind === 'spiral' ? 720 : 360, Math.round(v)));
            edit({ [key]: v }, () => { manager.params = manager.params || {}; manager.params[s.kind] = Object.assign({}, manager.params[s.kind], { [key]: v }); manager._ghostChanged(); });
        }));
        panel.querySelectorAll('.rr-build-archstyle').forEach(btn => btn.addEventListener('click', () => {
            const def = s.kind === 'viewport' ? 'beveled' : s.kind === 'spiral' ? 'pole' : 'round';
            const style = btn.dataset.style || def;
            edit({ style: style === def ? undefined : style }, () => { manager.params = manager.params || {}; manager.params[s.kind] = Object.assign({}, manager.params[s.kind], { style }); manager._ghostChanged(); });
        }));
        panel.querySelectorAll('.rr-build-spiralturn').forEach(btn => btn.addEventListener('click', () => {
            const turn = btn.dataset.turn === 'cw' ? 'cw' : 'ccw';
            edit({ turn: turn === 'ccw' ? undefined : turn }, () => { manager.params = manager.params || {}; manager.params.spiral = Object.assign({}, manager.params.spiral, { turn }); manager._ghostChanged(); });
        }));
        panel.querySelector('.rr-build-switch-spiral')?.addEventListener('click', () => {
            manager.lastShape = 'spiral';
            manager.setKind('spiral');
            this.render();
        });
        panel.querySelector('.rr-build-vpglass')?.addEventListener('change', event => {
            const glass = event.target.checked ? undefined : false;
            edit({ glass }, () => { manager.params = manager.params || {}; manager.params.viewport = Object.assign({}, manager.params.viewport, { glass }); manager._ghostChanged(); });
        });
        const vpGlassTint = panel.querySelector('.rr-build-vpglasstint');
        const paintVpGlass = hex => {
            clearTimeout(this._vpGlassTimer);
            this._vpGlassTimer = setTimeout(() => edit({ glass: hex }, () => { manager.params = manager.params || {}; manager.params.viewport = Object.assign({}, manager.params.viewport, { glass: hex }); manager._ghostChanged(); }), 200);
        };
        if (vpGlassTint && vpGlassTint.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(vpGlassTint, paintVpGlass);
        else vpGlassTint?.addEventListener('change', event => paintVpGlass(event.target.value));
        panel.querySelector('.rr-build-steps')?.addEventListener('change', event => {
            const steps = Math.max(1, Math.min(BuildHotbar.MAX_RUN, Math.round(Number(event.target.value)) || 1));
            if (s.piece && s.piece.kind === 'stair' && manager.setStairFlight) { const f = manager.stairFlight(s.piece); manager.setStairFlight(s.piece, steps, f ? f.width : 1); }
            else manager.stairSteps = steps;
            manager._ghostChanged?.();
            this.renderPanel();
        });
        // A ladder's size in tiles, fractions allowed (1.5 wide, 5.5 tall).
        const ladderSize = (key, value) => {
            const size = manager.constructor.clampLadderSize(value, key === 'height' ? BuildHotbar.MAX_RUN : 20);
            if (s.piece) { const f = manager.ladderFlight(s.piece); manager.setLadderSize(s.piece, key === 'height' ? size : (f ? f.height : 1), key === 'width' ? size : (f ? f.width : 1)); }
            else if (key === 'height') manager.ladderHeight = size; else manager.ladderWidth = size;
            manager._ghostChanged?.();
            this.renderPanel();
        };
        panel.querySelector('.rr-build-ladderheight')?.addEventListener('change', event => ladderSize('height', event.target.value));
        panel.querySelector('.rr-build-ladderwidth')?.addEventListener('change', event => ladderSize('width', event.target.value));
        panel.querySelector('.rr-build-stairwidth')?.addEventListener('change', event => {
            const width = Math.max(1, Math.min(20, Math.round(Number(event.target.value)) || 1));
            if (s.piece && s.piece.kind === 'stair' && manager.setStairFlight) { const f = manager.stairFlight(s.piece); manager.setStairFlight(s.piece, f ? f.steps : 1, width); }
            else manager.stairWidth = width;
            manager._ghostChanged?.();
            this.renderPanel();
        });
        panel.querySelectorAll('.rr-build-mode').forEach(el => el.addEventListener('click', () => { manager.gizmoMode = el.dataset.mode; manager._ghostChanged(); this.renderPanel(); }));
        panel.querySelector('.rr-build-remove')?.addEventListener('click', () => { manager.removeSelection(); this.renderPanel(); });
    }

    /**
     * The Terrain group's panel: a brush's size and strength, how to pour or
     * drain, or a water sheet's look; undo, redo and flattening the whole map
     * as icons along the foot.
     */
    /** How many tiles a map of the project is, read off its file as last saved (`{ width, height }`); null when it cannot be read. */
    mapSize(mapId) {
        try {
            const pc = window.reactor?.projectController, project = pc?.getCurrentProject?.() || pc?.currentProject;
            if (!project?.path || typeof require !== 'function' || !(mapId > 0)) return null;
            const fs = require('fs'), file = require('path').join(project.path, 'data', 'Map' + String(mapId).padStart(3, '0') + '.json');
            const stat = fs.statSync(file), kept = (this._mapSizes || (this._mapSizes = new Map())).get(file);
            if (kept && kept.at === stat.mtimeMs) return kept.size;
            // (Only its size is wanted: the two numbers are found without parsing a large map.)
            const text = fs.readFileSync(file, 'utf8'), w = /"width"\s*:\s*(\d+)/.exec(text), h = /"height"\s*:\s*(\d+)/.exec(text);
            const size = w && h ? { width: Number(w[1]), height: Number(h[1]) } : null;
            this._mapSizes.set(file, { at: stat.mtimeMs, size });
            return size;
        } catch (error) { return null; }
    }

    renderTerrainPanel() {
        const panel = this.panel, terrain = this.terrain();
        if (!panel || !terrain) return;
        const slot = this.activeSlot(), t = key => this._t(key);
        const section = (title, body, meta) => `<div class="lit-section rr-build-section"><div class="lit-section-header">${title}${meta ? `<span class="lit-section-meta">${meta}</span>` : ''}</div><div class="lit-section-body">${body}</div></div>`;
        const range = (cls, label, value, min, max, step, shown) => `<label class="rr-build-range"><span>${label}</span><input type="range" class="${cls}" min="${min}" max="${max}" step="${step}" value="${value}" data-no-stepper><b class="${cls}-value">${shown}</b></label>`;
        // What a click does comes first, as on every panel.
        const note = key => `<div class="rr-build-note rr-build-wrap rr-build-lead">${t(key)}</div>`;
        let body = '';
        const tt = text => this._tt(text);
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const lead = text => `<div class="rr-build-note rr-build-wrap rr-build-lead">${text}</div>`;
        const swatchOf = (cls, value, unset = false) => typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch(cls, value, false, unset) : `<input type="color" class="${cls}" value="${value}">`;
        const chipOf = (cls, data, label, on) => `<button type="button" class="rr-build-chip ${cls}" data-value="${escape(data)}" aria-pressed="${on}"><span>${escape(label)}</span></button>`;
        if (['raise', 'lower', 'smooth', 'flatten'].includes(slot)) {
            body = note('terrain.hint.brush');
            // Flatten draws a level bed along a Line, or a pad over a Rectangle, as well as under the brush; to a height of the author's choosing.
            if (slot === 'flatten') {
                const chip = (value, label, icon) => `<button type="button" class="rr-build-chip rr-build-fshape" data-value="${value}" aria-pressed="${(terrain.flattenShape || 'brush') === value}">${this.icon(icon, 18)}<span>${escape(tt(label))}</span></button>`;
                const hint = { brush: 'Drag to level the ground under the brush.', line: 'Drag from one end to the other: a level bed as wide as the brush.', rect: 'Drag from corner to corner: a level pad, for a building or a yard.' }[terrain.flattenShape || 'brush'];
                body += section(tt('Draw'), `<div class="rr-build-finishes rr-build-draws">${chip('brush', 'Brush', 'drawBrush')}${chip('line', 'Line', 'drawLine')}${chip('rect', 'Rectangle', 'drawRect')}</div><div class="rr-build-note rr-build-wrap">${escape(tt(hint))}</div>`)
                    + section(tt('Height'), `<div class="rr-build-finishes rr-build-pair">${chipOf('rr-build-ffrom', 'click', tt('Where I first click'), terrain.flattenFrom !== 'height')}${chipOf('rr-build-ffrom', 'height', tt('This height'), terrain.flattenFrom === 'height')}</div>`
                        + `<div class="rr-build-levelrow"><input type="number" class="database-field-value rr-build-fheight-value" value="${Number(terrain.flattenHeight) || 0}" step="0.25"${terrain.flattenFrom === 'height' ? '' : ' disabled'}>`
                        + `<button type="button" class="rr-btn-secondary rr-build-fpick${terrain._pickHeight ? ' is-held' : ''}" title="${escape(tt('Click the ground to take its height'))}">${escape(tt(terrain._pickHeight ? 'Click the ground…' : 'Pick'))}</button><span class="rr-build-note">${escape(tt('tiles up'))}</span></div>`);
            }
            body += section(t('terrain.brush'), range('rr-build-tradius', t('terrain.radius'), terrain.radius, 1, 32, 0.5, terrain.radius)
                + range('rr-build-tstrength', t('terrain.strength'), terrain.strength, 0.05, 2, 0.05, terrain.strength)
                + (slot === 'lower' ? `<label class="rr-build-check"><input type="checkbox" class="rr-build-lwalk"${terrain.lowerSteep ? '' : ' checked'}> ${escape(tt('Keep banks walkable'))}</label>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('Off: dig sheer sides, for a moat, a pit or a canyon.'))}</div>` : ''));
        } else if (slot === 'dunes') {
            const d = terrain.dunes, limit = typeof RRMapElevation !== 'undefined' && RRMapElevation.duneSettings ? RRMapElevation.duneSettings(d).height : d.height;
            body = lead(tt('Drag to raise dunes: long ridges across the wind, gentle on one side, steep on the other.'))
                + section(t('terrain.brush'), range('rr-build-tradius', t('terrain.radius'), terrain.radius, 1, 32, 0.5, terrain.radius)
                    + range('rr-build-tstrength', t('terrain.strength'), terrain.strength, 0.05, 1, 0.05, terrain.strength))
                + section(tt('Dunes'), range('rr-build-ddir', tt('Wind direction'), d.dir, 0, 359, 1, Math.round(d.dir) + '°')
                    + range('rr-build-dsize', tt('Ridge spacing'), d.size, 4, 40, 1, d.size)
                    + range('rr-build-dheight', tt('Height'), Math.min(d.height, limit), 0.2, d.walkable ? Math.max(0.2, Math.round(0.55 * 0.3 * d.size * 10) / 10) : 12, 0.1, Math.round(Math.min(d.height, limit) * 10) / 10))
                + `<details class="lit-section rr-build-section rr-build-more" data-more="dunes"${this.moreOpen('dunes') ? ' open' : ''}><summary class="lit-section-header">${tt('Advanced')}</summary><div class="lit-section-body">`
                + `<label class="rr-build-check"><input type="checkbox" class="rr-build-dwalk"${d.walkable ? ' checked' : ''}> ${tt('Keep slopes walkable')}</label>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-dseed">${tt('Another dune field')}</button></div></div></details>`;
        } else if (slot === 'ground' || slot === 'terase') {
            // Ground paints one of the map's grounds; the Eraser beside it takes the paint away. What is painted with
            // comes first, then the brush; what changes a ground everywhere it lies, and what changes the whole map,
            // are folded away under their own names.
            const erasing = slot === 'terase';
            const types = terrain.groundTypes(), inHand = terrain.groundTypeInHand(), manager = this.manager();
            // How a drag paints, as the Build group's pieces and the Path tool draw.
            const drawChip = (value, label, icon) => `<button type="button" class="rr-build-chip rr-build-gshape" data-value="${value}" aria-pressed="${(terrain.groundShape || 'brush') === value}">${this.icon(icon, 18)}<span>${escape(tt(label))}</span></button>`;
            const GROUND_HINT = { brush: 'Drag to paint under the brush.', line: 'Drag from one end to the other for a straight band as wide as the brush.', rect: terrain.groundRectFill === 'edge' ? 'Drag from corner to corner: its edge is painted, as wide as the brush\'s radius.' : 'Drag from corner to corner to fill it.' };
            const urlOf = name => ((manager?.materials?.() || []).find(entry => entry.name === name) || {}).url || '';
            const tile = inHand && typeof RRMaterialPopup !== 'undefined'
                ? RRMaterialPopup.tile({ cls: 'rr-build-gmaterial', value: inHand.material, url: urlOf(inHand.material), blank: tt('None') }) : '';
            const list = types.map((type, i) => `<button type="button" class="rr-build-chip rr-build-gtype" data-index="${i}" aria-pressed="${i === terrain.groundType && !terrain.groundErase}"><i class="rr-build-gdot" style="background:${escape(type.tint || '#ffffff')}"></i><span>${escape(type.name || type.material)}</span></button>`).join('');
            const presets = TerrainManager.GROUND_PRESETS.map((preset, i) => `<button type="button" class="rr-build-chip rr-build-gpreset" data-index="${i}"><i class="rr-build-gdot" style="background:${escape(preset.tint)}"></i><span>${escape(tt(preset.name))}</span></button>`).join('');
            // A map with no floor has nothing for a ground to lie over: offer one clean visual picker button (plus a one-click default), never a wall of raw filenames.
            const floors = terrain.hasGroundFloor() || !this.is3D() ? [] : this.groundFloors();
            const noFloor = terrain.hasGroundFloor() ? '' : `<div class="rr-build-note rr-build-wrap rr-build-gnofloor">${tt('This map needs a base floor before ground paint shows.')}</div>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-gpickfloor">${escape(tt('Choose floor…'))}</button>`
                + (floors.length ? `<button type="button" class="rr-btn-secondary rr-build-gsetfloor" data-floor="${escape(floors[0])}">${escape(tt('Quick floor'))}</button>` : '')
                + `</div>`;
            const fold = (key, title, meta, inner) => `<details class="lit-section rr-build-section rr-build-more" data-more="${key}"${this.moreOpen(key) ? ' open' : ''}><summary class="lit-section-header">${title}${meta ? `<span class="lit-section-meta">${meta}</span>` : ''}</summary><div class="lit-section-body">${inner}</div></details>`;
            const brushRows = range('rr-build-tradius', t('terrain.radius'), terrain.radius, 1, 32, 0.5, terrain.radius)
                + range('rr-build-tstrength', t('terrain.strength'), terrain.strength, 0.05, 1, 0.05, terrain.strength)
                + range('rr-build-gsoft', tt('Soft edge'), terrain.groundSoft, 0, 1, 0.05, Math.round(terrain.groundSoft * 100) + '%')
                + (erasing ? '' : range('rr-build-glevel', tt('Coverage'), terrain.groundLevel, 1, 9, 1, terrain.groundLevel)
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('Strength is how fast a stroke builds up; Coverage how full the ground gets (9 is solid).'))}</div>`);
            // The ground in hand, changed everywhere it lies: shut until it is asked for, and it says so.
            const edit = inHand && !erasing ? fold('ground-edit', tt('Edit this ground'), escape(inHand.name || inHand.material),
                `<div class="rr-build-note rr-build-wrap rr-build-gedit-note">${tt('Changes every place this ground is painted.')}</div>` + tile
                + `<div class="rr-build-range"><span>${tt('Tint')}</span>${swatchOf('rr-build-gtint', inHand.tint || '#ffffff')}</div>`
                + range('rr-build-gscale', tt('Scale'), inHand.scale || 4, 0.5, 16, 0.5, inHand.scale || 4)
                + `<label class="rr-build-check"><input type="checkbox" class="rr-build-gbare"${inHand.bare ? ' checked' : ''}> ${tt('Nothing grows here')}</label>`
                + `<label class="rr-build-field"><span>${tt('Name')}</span><input type="text" class="database-field-value rr-build-gname" value="${escape(inHand.name || inHand.material)}" maxlength="40"></label>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-gremove">${tt('Remove this ground')}</button></div>`) : '';
            // Paint by rule, as paint-ground.cjs does: a beach near water, snow up high, scree on the slopes.
            const rules = terrain.groundRules || {};
            const ruleNum = (key, label, step, placeholder) => `<label class="rr-build-field"><span>${escape(tt(label))}</span><input type="number" class="database-field-value rr-build-grule" data-key="${key}" value="${rules[key] ?? ''}" step="${step}" placeholder="${escape(tt(placeholder))}"></label>`;
            const waterChip = (value, label) => `<button type="button" class="rr-build-chip rr-build-gwater" data-value="${value}" aria-pressed="${(rules.water || '') === value}"><span>${escape(tt(label))}</span></button>`;
            const where = `<div class="rr-build-subhead">${escape(tt('Fill where…'))}</div>`
                + `<div class="rr-build-position">${ruleNum('minHeight', 'Height from', 0.5, 'any')}${ruleNum('maxHeight', 'to', 0.5, 'any')}</div>`
                + `<div class="rr-build-position">${ruleNum('minSlope', 'Slope from', 0.05, 'any')}${ruleNum('maxSlope', 'to', 0.05, 'any')}</div>`
                + `<div class="rr-build-finishes rr-build-pair">${waterChip('', 'Any water')}${waterChip('near', 'Near water')}${waterChip('away', 'Away from water')}</div>`
                + (rules.water ? ruleNum('waterReach', 'Within tiles', 1, '3') : '')
                + range('rr-build-gpatchy', tt('Patchy'), rules.patchy || 0, 0, 1, 0.05, Math.round((rules.patchy || 0) * 100) + '%')
                + `<div class="rr-build-note rr-build-wrap">${escape(tt('Slope is rise per tile: 0 flat, 1 a 45° bank.'))}</div>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-gfillwhere">${escape(tt(erasing ? 'Clear where these hold' : 'Fill where these hold'))}</button></div>`;
            const whole = fold('ground-map', tt('Whole map'), '',
                `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-gfill">${erasing ? tt('Clear the whole map') : tt('Fill the whole map')}</button></div>` + where
                + (erasing ? '' : this.steepSection(terrain, section, urlOf)));
            body = lead(erasing ? tt('Erase painted ground under the brush: back to the map\'s own ground.') : tt('Paint a ground over the floor: sand, dirt, snow, or one of your own. Erase goes back to the map\'s own ground.')) + noFloor
                + section(tt('Draw'), `<div class="rr-build-finishes rr-build-draws">${drawChip('brush', 'Brush', 'drawBrush')}${drawChip('line', 'Line', 'drawLine')}${drawChip('rect', 'Rectangle', 'drawRect')}</div>`
                    + (terrain.groundShape === 'rect' ? `<div class="rr-build-finishes rr-build-rectfills">${[['fill', 'Filled', 'fillFull'], ['edge', 'Outline', 'fillEdge']].map(([value, label, icon]) =>
                        `<button type="button" class="rr-build-chip rr-build-gfill-mode" data-value="${value}" aria-pressed="${(terrain.groundRectFill || 'fill') === value}">${this.icon(icon, 16)}<span>${escape(tt(label))}</span></button>`).join('')}</div>` : '')
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt(GROUND_HINT[terrain.groundShape] || GROUND_HINT.brush))}</div>`
                    + (erasing ? '' : `<label class="rr-build-check"><input type="checkbox" class="rr-build-glevelunder"${terrain.groundLevelUnder ? ' checked' : ''}> ${escape(tt('Level the ground under it'))}</label>`))
                + (erasing ? '' : section(tt('Paint with'), (types.length ? `<div class="rr-build-finishes rr-build-gtypes">${list}</div>` : `<div class="rr-build-note rr-build-wrap">${tt('This map has no ground types yet. Pick one to start.')}</div>`)
                    + `<details class="rr-build-gadd"${types.length ? '' : ' open'}><summary class="rr-btn-secondary rr-build-gaddbtn">+ ${tt('Add a ground')}</summary>`
                    + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-gaddmaterial">${escape(tt('Any material…'))}</button></div>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('Any of the project\'s materials, or a picture of your own. Or start from one of these:'))}</div>`
                    + `<div class="rr-build-finishes rr-build-pair">${presets}</div></details>`,
                    inHand ? escape(inHand.name || inHand.material) : ''))
                + section(t('terrain.brush'), brushRows)
                + edit + whole;
        } else if (slot === 'path') {
            // A road or a path painted on the ground: which one, how wide, its edge, and how the drag lays it.
            // The road in hand: any of the project's materials, a tint and a scale; the presets and the map's own grounds as quick picks.
            const look = terrain.pathLook, manager = this.manager();
            const urlOf = name => ((manager?.materials?.() || []).find(entry => entry.name === name) || {}).url || '';
            const pathTile = typeof RRMaterialPopup !== 'undefined' ? RRMaterialPopup.tile({ cls: 'rr-build-pmaterial', value: look.material, url: urlOf(look.material), blank: tt('None'), attrs: `title="${escape(tt('Material'))}"` }) : '';
            const same = source => TerrainManager.samePathLook(source, look);
            const surfaces = TerrainManager.PATH_SURFACES.map((surface, i) => `<button type="button" class="rr-build-chip rr-build-psurface" data-value="${i}" aria-pressed="${same(surface)}"><i class="rr-build-gdot" style="background:${escape(surface.tint || '#c8c0b0')}"></i><span>${escape(tt(surface.name))}</span></button>`).join('');
            const grounds = terrain.groundTypes().map((type, i) => `<button type="button" class="rr-build-chip rr-build-pground" data-index="${i}" aria-pressed="${same(type)}"><i class="rr-build-gdot" style="background:${escape(type.tint || '#ffffff')}"></i><span>${escape(type.name || type.material)}</span></button>`).join('');
            const surfaceName = TerrainManager.PATH_SURFACES.find(same)?.name;
            const surfaceCard = pathTile
                + `<div class="rr-build-range"><span>${tt('Tint')}</span>${swatchOf('rr-build-ptint', look.tint || '#ffffff', !look.tint)}<button type="button" class="rr-build-chip rr-build-ptintnone" aria-pressed="${!look.tint}"><span>${tt('None')}</span></button></div>`
                + range('rr-build-pscale', tt('Scale'), look.scale || 4, 0.5, 16, 0.5, look.scale || 4)
                + `<div class="rr-build-note rr-build-wrap">${tt('Quick picks')}</div><div class="rr-build-finishes rr-build-pair">${surfaces}</div>`
                + (grounds ? `<div class="rr-build-note rr-build-wrap">${tt('Grounds on this map')}</div><div class="rr-build-finishes rr-build-pair">${grounds}</div>` : '')
                + `<div class="rr-build-note rr-build-wrap">${tt('Roads already laid keep their look. To change one everywhere it lies, use Ground › Edit this ground.')}</div>`;
            const drawChip = (value, label, icon) => `<button type="button" class="rr-build-chip rr-build-pshape" data-value="${value}" aria-pressed="${terrain.pathShape === value}">${this.icon(icon, 18)}<span>${escape(tt(label))}</span></button>`;
            const pathFloors = terrain.hasGroundFloor() || !this.is3D() ? [] : this.groundFloors(!!terrain.solidRock());
            const noFloor = terrain.hasGroundFloor() ? '' : `<div class="rr-build-note rr-build-wrap rr-build-gnofloor">${tt('This map needs a base floor before paths show.')}</div>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-gpickfloor">${escape(tt('Choose floor…'))}</button>`
                + (pathFloors.length ? `<button type="button" class="rr-btn-secondary rr-build-gsetfloor" data-floor="${escape(pathFloors[0])}">${escape(tt('Quick floor'))}</button>` : '')
                + `</div>`;
            const pending = terrain.pathShape === 'curve' && terrain.pathPending ? terrain.pathPending() : false;
            const count = pending ? terrain._pathCurve.points.length : 0;
            const curveRows = terrain.pathShape !== 'curve' ? '' : (pending
                ? `<div class="rr-build-note rr-build-wrap">${escape(this._tt(count === 1 ? '1 point' : '{count} points').replace('{count}', count))}</div>`
                    + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-pfinish">${escape(tt('Lay road'))} <kbd>Enter</kbd></button>`
                    + `<button type="button" class="rr-btn-secondary rr-build-pback">${escape(tt('Take off last point'))}</button>`
                    + `<button type="button" class="rr-btn-secondary rr-build-pcancel">${escape(tt('Cancel'))} <kbd>Esc</kbd></button></div>` : '');
            const hint = { line: 'Drag from one end to the other for a straight road.', curve: 'Click points along the way; the road curves through them. Click the last one again, or press Enter, to lay it.', brush: 'Drag along the way the road goes.' }[terrain.pathShape] || 'Drag along the way the road goes.';
            body = lead(tt('Drag to paint a road or a path on the ground. It follows the ground up and down hills, and nothing grows on it.')) + noFloor
                + section(tt('Draw'), `<div class="rr-build-finishes rr-build-draws">${drawChip('brush', 'Brush', 'drawBrush')}${drawChip('line', 'Line', 'drawLine')}${drawChip('curve', 'Curve', 'drawCurve')}</div>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt(hint))}</div>` + curveRows)
                + section(tt('Surface'), surfaceCard, surfaceName ? tt(surfaceName) : look.material)
                + section(t('terrain.brush'), range('rr-build-pwidth', tt('Width'), terrain.pathWidth, 1, 12, 0.5, terrain.pathWidth)
                    + `<div class="rr-build-finishes rr-build-pair">${chipOf('rr-build-pedge', 'soft', tt('Soft edge'), terrain.pathEdge !== 'crisp')}${chipOf('rr-build-pedge', 'crisp', tt('Crisp edge'), terrain.pathEdge === 'crisp')}</div>`
                    + `<label class="rr-build-check"><input type="checkbox" class="rr-build-plevel"${terrain.pathLevel ? ' checked' : ''}> ${escape(tt('Level the ground under the road'))}</label>`)
                + `<div class="rr-build-note rr-build-wrap">${tt('The Eraser slot takes paint away. A road is a ground: change its look under Ground.')}</div>`;
        } else if (slot === 'tunnel') {
            const solid = terrain.solidRock(), runs = terrain.tunnelRuns(), picked = runs[terrain.tunnelSelected] || null;
            if (!solid) {
                body = lead(tt('Fill the whole map solid, then carve caves, indoor hallways, and rooms straight through it.'))
                    + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-tufill" data-profile="cave">${escape(tt('Fill with rock (Cave)'))}</button>`
                    + `<button type="button" class="rr-btn-secondary rr-build-tufill" data-profile="hall">${escape(tt('Fill solid (Indoor Hallways)'))}</button></div>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('Best on an empty map: carve natural cave tunnels or crisp flat-walled indoor corridors & rooms. Undug space costs nothing to draw.'))}</div>`;
            } else {
                const chip = (value, label, icon) => `<button type="button" class="rr-build-chip rr-build-tudraw" data-value="${value}" aria-pressed="${terrain.tunnelDraw === value}">${this.icon(icon, 18)}<span>${escape(tt(label))}</span></button>`;
                const activeProfile = picked ? (picked.profile || solid.profile || 'cave') : (terrain.tunnelProfile || solid.profile || 'cave');
                const hint = { free: activeProfile === 'hall' ? 'Drag to carve a corridor.' : 'Drag the way the tunnel goes.',
                    line: activeProfile === 'hall' ? 'Drag from one end to the other for a straight hallway.' : 'Drag from one end of the tunnel to the other.',
                    curve: 'Click points along the way; it curves through them. Click the last one again, or press Enter, to dig it.',
                    room: activeProfile === 'hall' ? 'Click for a rectangular room, or drag to stretch a wide hall.' : 'Click for a round room, or drag to stretch a wide cavern.',
                    adjust: 'Click a tunnel or room to pick it, and drag it to bend it.' }[terrain.tunnelDraw];
                const count = terrain.tunnelPending() ? terrain._tunnelCourse.points.length : 0;
                const course = count ? `<div class="rr-build-note rr-build-wrap">${escape(tt(count === 1 ? '1 point' : '{count} points').replace('{count}', count))}</div>`
                    + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-tufinish">${escape(tt('Dig'))} <kbd>Enter</kbd></button>`
                    + `<button type="button" class="rr-btn-secondary rr-build-tuback">${escape(tt('Take off last point'))}</button>`
                    + `<button type="button" class="rr-btn-secondary rr-build-tucancel">${escape(tt('Cancel'))} <kbd>Esc</kbd></button></div>` : '';
                const percent = v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%', room = picked ? !!picked.room : terrain.tunnelDraw === 'room';
                const profileBar = `<div class="rr-build-finishes rr-build-pair">${[['cave', 'Cave'], ['hall', 'Hallway'], ['vault', 'Vault']].map(([val, lbl]) =>
                    `<button type="button" class="rr-build-chip rr-build-tuprofile" data-value="${val}" aria-pressed="${activeProfile === val}"><span>${escape(tt(lbl))}</span></button>`).join('')}</div>`;
                const grades = [[-0.38, 'Steep ↓'], [-0.2, 'Down ↘'], [0, 'Level →'], [0.2, 'Up ↗'], [0.38, 'Steep ↑']];
                const gradeBar = room ? '' : `<div class="rr-build-finishes rr-build-pair">${grades.map(([val, lbl]) =>
                    `<button type="button" class="rr-build-chip rr-build-tugrade" data-value="${val}" aria-pressed="${Math.abs((terrain.tunnelSlope || 0) - val) < 0.03}"><span>${escape(tt(lbl))}</span></button>`).join('')}</div>`;
                const floorVal = picked && picked.points?.[0] && Number.isFinite(Number(picked.points[0][2]))
                    ? Math.round(Number(picked.points[0][2]) * 100) / 100
                    : (Number(terrain.tunnelFloor) || 0);
                const floorRow = picked
                    ? `<div class="rr-build-levelrow"><span class="rr-build-note">${escape(tt('Floor height'))}</span><input type="number" class="database-field-value rr-build-tufloor-val" value="${floorVal}" step="0.5" min="-40" max="40"><span class="rr-build-note">${escape(tt('tiles'))}</span></div>`
                    : `<div class="rr-build-finishes rr-build-pair">${chipOf('rr-build-tufloor-mode', 'auto', tt('Auto height'), terrain.tunnelFloorAuto !== false)}${chipOf('rr-build-tufloor-mode', 'manual', tt('Set height'), terrain.tunnelFloorAuto === false)}</div>`
                        + (terrain.tunnelFloorAuto === false ? `<div class="rr-build-levelrow"><input type="number" class="database-field-value rr-build-tufloor-val" value="${floorVal}" step="0.5" min="-40" max="40"><span class="rr-build-note">${escape(tt('tiles up'))}</span></div>` : '');
                const sizes = profileBar + gradeBar
                    + (room ? '' : range('rr-build-tuslope', escape(tt('Slope')), terrain.tunnelSlope, -0.55, 0.55, 0.01, percent(terrain.tunnelSlope)))
                    + floorRow
                    + range('rr-build-tuwidth', escape(tt('Width')), terrain.tunnelWidth, 3, room || terrain.tunnelWidth > 16 ? 40 : 16, 0.5, terrain.tunnelWidth)
                    + range('rr-build-tuheight', escape(tt('Height')), terrain.tunnelHeight, 3.5, 20, 0.5, terrain.tunnelHeight)
                    + (!picked && activeProfile !== 'hall' && (terrain.tunnelDraw === 'line' || terrain.tunnelDraw === 'curve') ? range('rr-build-tutwists', escape(tt('Twists')), terrain.tunnelTwists, 0, 1, 0.05, Math.round(terrain.tunnelTwists * 100) + '%') : '')
                    + (activeProfile === 'hall' ? '' : range('rr-build-turough', escape(tt('Roughness')), terrain.tunnelRough, 0, 1, 0.05, Math.round(terrain.tunnelRough * 100) + '%'))
                    + (room ? '' : `<div class="rr-build-note rr-build-wrap">${escape(tt('Pick Up/Down to dig diagonally uphill or downhill. Press [ or ] while dragging to tilt mid-tunnel.'))}</div>`);
                let tunnels = 0, rooms = 0;
                const names = runs.map(run => run.room ? tt('Room {n}').replace('{n}', ++rooms) : (run.profile === 'hall' ? tt('Hall {n}') : tt('Tunnel {n}')).replace('{n}', ++tunnels));
                const list = runs.length ? `<div class="rr-build-finishes rr-build-pair">${runs.map((run, i) => chipOf('rr-build-tupick', i, names[i], i === terrain.tunnelSelected)).join('')}</div>`
                    + (picked ? `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-turemove">${escape(tt(picked.room ? 'Fill this room in' : 'Fill this tunnel in'))}</button></div>` : '')
                    : `<div class="rr-build-note rr-build-wrap">${escape(tt('Nothing is carved yet. The dark area is solid walls/rock.'))}</div>`;
                const material = solid.material || 'Rock', url = ((this.manager()?.materials?.() || []).find(entry => entry.name === material) || {}).url || '';
                const tile = typeof RRMaterialPopup !== 'undefined' ? RRMaterialPopup.tile({ cls: 'rr-build-tumaterial', value: material, url, blank: tt('None'), attrs: `title="${escape(tt('Material'))}"` }) : '';
                const openings = Array.isArray(terrain.currentMap()?.reactor3d?.surround?.openings) ? terrain.currentMap().reactor3d.surround.openings : [];
                const openSection = openings.length
                    ? section(escape(tt('Connect to opening')), `<div class="rr-build-finishes rr-build-pair">${openings.map(o => `<button type="button" class="rr-build-chip rr-build-tuopen" data-value="${escape(o.id)}"><span>${escape(o.name || o.id)}</span></button>`).join('')}</div>`
                        + `<div class="rr-build-note rr-build-wrap">${escape(tt('Digs a walkable tunnel straight to the opening at its exact height and width.'))}</div>`)
                    : '';
                body = section(tt('Draw'), `<div class="rr-build-finishes rr-build-pair">${chip('free', 'Free dig', 'drawBrush')}${chip('line', 'Straight', 'drawLine')}${chip('curve', 'Curve', 'drawCurve')}${chip('room', 'Room', 'drawRoom')}${chip('adjust', 'Adjust', 'drawAdjust')}</div>`
                        + `<div class="rr-build-note rr-build-wrap">${escape(tt(hint))}</div>` + course)
                    + section(escape(picked ? names[terrain.tunnelSelected] : tt('Next to carve')), sizes)
                    + openSection
                    + section(escape(tt('Carved so far')), list, runs.length || '')
                    + section(escape(tt('Wall / Rock material')), tile + `<div class="rr-build-range"><span>${escape(tt('Tint'))}</span>${swatchOf('rr-build-tutint', solid.tint || '#ffffff', !solid.tint)}</div>`
                        + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-tuclear">${escape(tt('Remove solid fill'))}</button></div>`);
            }
        } else if (slot === 'biome') {
            const names = { temperate: 'Temperate', desert: 'Desert', snow: 'Snow', volcanic: 'Volcanic', alienViolet: 'Alien violet', alienFungal: 'Alien fungal' };
            const biomeFloors = terrain.hasGroundFloor() || !this.is3D() ? [] : this.groundFloors();
            const biomeNoFloor = terrain.hasGroundFloor() || !this.is3D() ? '' : `<div class="rr-build-note rr-build-wrap rr-build-gnofloor">${tt('This map needs a base floor before biome ground shows.')}</div>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-gpickfloor">${escape(tt('Choose floor…'))}</button>`
                + (biomeFloors.length ? `<button type="button" class="rr-btn-secondary rr-build-gsetfloor" data-floor="${escape(biomeFloors[0])}">${escape(tt('Quick floor'))}</button>` : '')
                + `</div>`;
            body = lead(tt('A starting look for the whole map: its ground, cliffs, plant colors and water together. Heights stay as they are.')) + biomeNoFloor
                + section(tt('Biome'), `<div class="rr-build-finishes">${Object.keys(TerrainManager.BIOMES).map(key => chipOf('rr-build-biome', key, tt(names[key]), terrain.biome === key)).join('')}</div>`
                    // The project's own, saved from a map's look: each a chip and a way to take it out.
                    + (terrain.customBiomes ? (() => {
                        const own = terrain.customBiomes();
                        return (own.length ? `<div class="rr-build-subhead">${escape(tt('Your biomes'))}</div><div class="rr-build-finishes">${own.map(biome => `<span class="rr-build-ownbiome">${chipOf('rr-build-biome', 'custom:' + biome.name, biome.name, terrain.biome === 'custom:' + biome.name)}`
                            + `<button type="button" class="rr-btn-secondary rr-build-icon-btn rr-build-biomedel" data-value="${escape('custom:' + biome.name)}" title="${escape(tt('Remove this biome'))}" aria-label="${escape(tt('Remove this biome'))}">×</button></span>`).join('')}</div>` : '')
                            + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-biomesave">${escape(tt('Save this map\'s look as a biome…'))}</button></div>`;
                    })() : '')
                    + `<div class="rr-build-subhead">${escape(tt('Also change'))}</div>`
                    + [['plants', 'Plants already planted'], ['water', 'Water already poured'], ['cliff', 'Cliff tint']].map(([key, label]) =>
                        `<label class="rr-build-check"><input type="checkbox" class="rr-build-balso" data-key="${key}"${(terrain.biomeAlso || {})[key] === false ? '' : ' checked'}> ${escape(tt(label))}</label>`).join('')
                    + `<label class="rr-build-check"><input type="checkbox" class="rr-build-breplace"${terrain.biomeReplace ? ' checked' : ''}> ${tt('Also clear the ground already painted')}</label>`);
        } else if (slot === 'sky') {
            body = this.roomBody(terrain, section, range);
        } else if (slot === 'surround') {
            body = this.surroundBody(terrain, section);
        } else if (slot === 'pour' || slot === 'river') {
            // What is poured or laid: the liquid in hand (its kind, its colour, its image), shown here and set here.
            const look = terrain.waterLook || {}, manager = this.manager();
            const urlOf = name => ((manager?.materials?.() || []).find(entry => entry.name === name) || {}).url || '';
            const keys = ['reflect', 'gloss', 'tint', 'colour', 'clear', 'waves', 'glow'];
            const plain = preset => !(Number(preset.reflect) > 0) && !(Number(look.reflect) > 0);
            const same = preset => keys.every(key => (preset[key] ?? '') === (look[key] ?? '') || ((key === 'gloss' || key === 'tint') && plain(preset)));
            const preset = Object.keys(TerrainManager.WATER_LOOKS).find(p => same(TerrainManager.WATER_LOOKS[p]));
            const liquid = section(t('terrain.liquid'), `<div class="rr-build-finishes">${Object.keys(TerrainManager.WATER_LOOKS).map(p => `<button type="button" class="rr-build-chip rr-build-plook" data-preset="${p}" aria-pressed="${same(TerrainManager.WATER_LOOKS[p])}"><span>${t('terrain.look.' + p)}</span></button>`).join('')}</div>`
                + `<div class="rr-build-range"><span>${t('terrain.look.colour')}</span>${swatchOf('rr-build-pcolour', look.colour || '#2a5f96')}</div>`
                + (typeof RRMaterialPopup !== 'undefined' ? RRMaterialPopup.tile({ cls: 'rr-build-wmaterial', value: terrain.liquidMaterial(), url: urlOf(terrain.liquidMaterial()), blank: 'Water' }) : '')
                + `<div class="rr-build-note rr-build-wrap">${escape(tt('More under Look: clearness, waves, glow and reflection.'))}</div>`, preset ? t('terrain.look.' + preset) : tt('Custom'));
            if (slot === 'pour') body = note('terrain.hint.pour') + liquid;
            else {
                const count = terrain._river ? terrain._river.points.length : 0;
                body = note('terrain.hint.river') + section(t('terrain.river'), range('rr-build-rwidth', t('terrain.riverWidth'), terrain.riverWidth, 1, 8, 0.5, terrain.riverWidth)
                    + range('rr-build-rdepth', t('terrain.riverDepth'), terrain.riverDepth, 0.3, 4, 0.1, terrain.riverDepth)
                    + range('rr-build-rflow', tt('Flow'), terrain.riverFlow ?? 1, 0, 4, 0.1, Math.round((terrain.riverFlow ?? 1) * 100) + '%'))
                    + (count ? `<div class="rr-build-note rr-build-wrap">${this._t('terrain.riverPoints', { count })}</div>`
                        + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-rfinish"${count < 2 ? ' disabled' : ''}>${t('terrain.riverLay')} <kbd>Enter</kbd></button>`
                        + `<button type="button" class="rr-btn-secondary rr-build-rback">${escape(tt('Take off last point'))}</button>`
                        + `<button type="button" class="rr-btn-secondary rr-build-rcancel">${t('terrain.riverCancel')} <kbd>Esc</kbd></button></div>` : '')
                    + liquid;
            }
        } else if (slot === 'drain') {
            body = note('terrain.hint.drain');
        } else {
            const look = terrain.waterLook;
            const keys = ['reflect', 'gloss', 'tint', 'colour', 'clear', 'waves', 'glow'];
            // Without a reflection the gloss and tint are not kept (lava read back is still lava).
            const plain = preset => !(Number(preset.reflect) > 0) && !(Number(look.reflect) > 0);
            const same = preset => keys.every(key => (preset[key] ?? '') === (look[key] ?? '') || ((key === 'gloss' || key === 'tint') && plain(preset)));
            const swatch = (cls, value) => typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch(cls, value) : `<input type="color" class="${cls}" value="${value}">`;
            // The liquid (what it is) in view; its colour, clearness, waves, glow and reflection on tabs.
            const preset = Object.keys(TerrainManager.WATER_LOOKS).find(p => same(TerrainManager.WATER_LOOKS[p]));
            const chosen = terrain.selectedRegion ? terrain.selectedRegion() : null;
            body = section(t('terrain.liquid'), `<div class="rr-build-finishes">${Object.keys(TerrainManager.WATER_LOOKS).map(p => `<button type="button" class="rr-build-chip rr-build-look" data-preset="${p}" aria-pressed="${same(TerrainManager.WATER_LOOKS[p])}"><span>${t('terrain.look.' + p)}</span></button>`).join('')}</div>`, preset ? t('terrain.look.' + preset) : '')
                + `<div class="lit-section rr-build-section">` + this.paneTabs('waterlook', [
                    // No colour of its own is water's depth blue, shown as such; its image any material.
                    ['liquid', t('terrain.look.colour'), `<div class="rr-build-range"><span>${t('terrain.look.colour')}</span>${swatch('rr-build-tcolour', look.colour || '#2a5f96')}<button type="button" class="rr-build-chip rr-build-tcolour-reset" aria-pressed="${!look.colour}"><span>${escape(tt('Depth blue'))}</span></button></div>`
                        + (typeof RRMaterialPopup !== 'undefined' ? RRMaterialPopup.tile({ cls: 'rr-build-wmaterial rr-build-wmaterial-look', value: look.material || terrain.liquidMaterial(), url: ((this.manager()?.materials?.() || []).find(entry => entry.name === (look.material || terrain.liquidMaterial())) || {}).url || '', blank: 'Water' }) : '')
                        + range('rr-build-tclarity', t('terrain.look.clear'), look.clear ?? 0.6, 0, 1, 0.01, Math.round((look.clear ?? 0.6) * 100) + '%')
                        + range('rr-build-twaves', t('terrain.look.waves'), look.waves ?? 1, 0, 2, 0.01, Math.round((look.waves ?? 1) * 100) + '%')
                        + range('rr-build-tglow', t('terrain.look.glow'), look.glow ?? 0, 0, 1, 0.01, Math.round((look.glow ?? 0) * 100) + '%')
                        + (chosen?.path ? range('rr-build-tflow', tt('Flow'), look.flow ?? chosen.flow ?? 1, 0, 4, 0.1, Math.round((look.flow ?? chosen.flow ?? 1) * 100) + '%') : '')],
                    ['reflect', t('terrain.look.reflect'), range('rr-build-treflect', t('terrain.look.reflect'), look.reflect, 0, 1, 0.01, Math.round(look.reflect * 100) + '%')
                        + range('rr-build-tgloss', t('terrain.look.gloss'), look.gloss, 0, 1, 0.01, Math.round(look.gloss * 100) + '%')
                        + `<div class="rr-build-range"><span>${t('terrain.look.tint')}</span>${swatch('rr-build-ttint', look.tint)}</div>`]]) + '</div>';
            // A standing sheet's level: from just over its deepest ground to its rim (a river's is its course's).
            const span = chosen && !chosen.path && typeof RRMapElevation !== 'undefined' && RRMapElevation.waterRange ? RRMapElevation.waterRange(this.currentMap(), chosen) : null;
            if (span && span.rim > span.low + 0.05) {
                const lo = Math.round((span.low + 0.05) * 100) / 100, value = Math.round(chosen.level * 100) / 100;
                body += section(tt('Level'), `<label class="rr-build-range"><span>${tt('Level')}</span><input type="range" class="rr-build-wlevel" min="${lo}" max="${span.rim}" step="0.05" value="${value}" data-no-stepper><b class="rr-build-wlevel-value">${value}</b></label>`
                    + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-wrim"${Math.abs(value - span.rim) < 0.01 ? ' disabled' : ''}>${escape(tt('Fill to the rim'))}</button></div>`
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('Lower it for a shallow pond; it holds up to its rim, where it would spill.'))}</div>`, tt('tiles up'));
            }
            body = (chosen ? `<div class="rr-build-note rr-build-wrap rr-build-tselected">${t('terrain.look.selected').replace('{w}', chosen.x1 - chosen.x0 + 1).replace('{h}', chosen.y1 - chosen.y0 + 1)}</div>`
                : note('terrain.look.pick') + `<div class="rr-build-note rr-build-wrap">${escape(tt('With no water selected, these set what Pour and River lay next.'))}</div>`) + body;
        }
        const status = this.terrainStatus(terrain.statusText ? terrain.statusText() : '');
        const iconButton = (cls, icon, key) => `<button type="button" class="rr-btn-secondary rr-build-icon-btn ${cls}" title="${t(key)}" aria-label="${t(key)}">${this.icon(icon, 16)}</button>`;
        this.setPanel(slot, this.label(slot), `${body}<div class="rr-build-note rr-build-wrap rr-build-tstatus"${status ? '' : ' hidden'}>${status}</div>`,
            `${iconButton('rr-build-tundo', 'undo', 'terrain.undo')}${iconButton('rr-build-tredo', 'redo', 'terrain.redo')}${['raise', 'lower', 'smooth', 'flatten', 'dunes'].includes(slot) ? iconButton('rr-build-tclear', 'level', 'terrain.clear') : ''}`);
        const bindRange = (cls, apply, show) => panel.querySelector('.' + cls)?.addEventListener('input', event => {
            apply(Number(event.target.value));
            panel.querySelector('.' + cls + '-value').textContent = show(Number(event.target.value));
        });
        bindRange('rr-build-tradius', v => { terrain.radius = v; }, v => v);
        bindRange('rr-build-pwidth', v => { terrain.pathWidth = v; }, v => v);
        // A tunnel's settings are shown as they move and dig when they are let go.
        const percentOf = v => Math.round(v * 100) + '%';
        const slopeOf = v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%';
        for (const [cls, key, show] of [['rr-build-tuwidth', 'width', v => v], ['rr-build-tuheight', 'height', v => v], ['rr-build-tuslope', 'slope', slopeOf], ['rr-build-turough', 'rough', percentOf]]) {
            bindRange(cls, () => {}, show);
            panel.querySelector('.' + cls)?.addEventListener('change', event => terrain.setTunnel({ [key]: Number(event.target.value) }));
        }
        panel.querySelectorAll('.rr-build-tuprofile').forEach(el => el.addEventListener('click', () => {
            terrain.setTunnel({ profile: el.dataset.value || 'cave' });
            this.renderTerrainPanel();
        }));
        panel.querySelectorAll('.rr-build-tugrade').forEach(el => el.addEventListener('click', () => {
            terrain.setTunnel({ slope: Number(el.dataset.value) });
            this.renderTerrainPanel();
        }));
        panel.querySelectorAll('.rr-build-tufloor-mode').forEach(el => el.addEventListener('click', () => {
            terrain.tunnelFloorAuto = el.dataset.value !== 'manual';
            this.renderTerrainPanel();
        }));
        panel.querySelector('.rr-build-tufloor-val')?.addEventListener('change', event => {
            const v = Number(event.target.value);
            if (!Number.isFinite(v)) return;
            terrain.setTunnel({ startFloor: Math.max(-40, Math.min(40, v)) });
        });
        bindRange('rr-build-tutwists', v => { terrain.tunnelTwists = v; }, percentOf);
        panel.querySelectorAll('.rr-build-tufill').forEach(el => el.addEventListener('click', () => terrain.fillWithRock(el.dataset.profile || 'cave')));
        panel.querySelector('.rr-build-tuclear')?.addEventListener('click', () => terrain.removeRock());
        panel.querySelector('.rr-build-tufinish')?.addEventListener('click', () => terrain.finishTunnel());
        panel.querySelector('.rr-build-tuback')?.addEventListener('click', () => terrain.undoTunnelPoint());
        panel.querySelector('.rr-build-tucancel')?.addEventListener('click', () => terrain.cancelTunnel());
        panel.querySelector('.rr-build-turemove')?.addEventListener('click', () => terrain.removeTunnel());
        panel.querySelectorAll('.rr-build-tudraw').forEach(el => el.addEventListener('click', () => { terrain.cancelTunnel(); terrain.tunnelDraw = el.dataset.value; terrain.pickTunnel(-1); }));
        panel.querySelectorAll('.rr-build-tupick').forEach(el => el.addEventListener('click', () => {
            terrain.cancelTunnel();
            const index = Number(el.dataset.value);
            terrain.pickTunnel(index === terrain.tunnelSelected ? -1 : index);
        }));
        panel.querySelectorAll('.rr-build-tuopen').forEach(el => el.addEventListener('click', () => {
            terrain.cancelTunnel();
            terrain.connectTunnelToOpening(el.dataset.value);
        }));
        const rockTile = panel.querySelector('.rr-build-tumaterial');
        rockTile?.addEventListener('click', () => {
            if (typeof RRMaterialPopup === 'undefined') return;
            if (RRMaterialPopup.isOpen()) { RRMaterialPopup.close(); return; }
            this.openMaterials(rockTile, { materials: this.manager()?.materials?.() || [], current: rockTile.dataset.value, onPick: name => { if (name) terrain.setRockLook({ material: name }); } });
        });
        const rockTint = panel.querySelector('.rr-build-tutint');
        if (rockTint && rockTint.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') {
            // The tint is in the rock's own mesh: laid again once the colour has settled.
            RRColorPopup.bind(rockTint, hex => { clearTimeout(this._rockTintTimer); this._rockTintTimer = setTimeout(() => terrain.setRockLook({ tint: hex }), 300); });
        }
        else rockTint?.addEventListener('change', event => terrain.setRockLook({ tint: event.target.value }));
        bindRange('rr-build-rwidth', v => { terrain.riverWidth = v; if (terrain.riverPending?.()) terrain._showRiver?.(null); }, v => v);
        bindRange('rr-build-rdepth', v => { terrain.riverDepth = v; }, v => v);
        panel.querySelector('.rr-build-tcolour-reset')?.addEventListener('click', () => { terrain.editLook?.({ colour: '' }, 'commit'); this.renderTerrainPanel(); });
        bindRange('rr-build-tflow', () => {}, v => Math.round(v * 100) + '%');
        panel.querySelector('.rr-build-tflow')?.addEventListener('change', event => { terrain.editLook?.({ flow: Number(event.target.value) }, 'commit'); });
        panel.querySelector('.rr-build-rfinish')?.addEventListener('click', () => terrain.finishRiver());
        panel.querySelector('.rr-build-rback')?.addEventListener('click', () => terrain.undoRiverPoint());
        // A sheet's level: shown as the slider moves, set when it lets go.
        bindRange('rr-build-wlevel', () => {}, v => Math.round(v * 100) / 100);
        panel.querySelector('.rr-build-wlevel')?.addEventListener('change', event => { terrain.setWaterLevel(Number(event.target.value)); this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-wrim')?.addEventListener('click', () => { terrain.setWaterLevel(Number(panel.querySelector('.rr-build-wlevel')?.max)); this.renderTerrainPanel(); });
        bindRange('rr-build-rflow', v => { terrain.riverFlow = v; }, v => Math.round(v * 100) + '%');
        // The liquid in hand on Pour and River: what comes next, not a sheet already there.
        panel.querySelectorAll('.rr-build-plook').forEach(el => el.addEventListener('click', () => {
            const keep = terrain.waterLook && terrain.waterLook.material;
            terrain.waterLook = Object.assign(terrain.lookOf({}), TerrainManager.WATER_LOOKS[el.dataset.preset] || {}, keep ? { material: keep } : {});
            this.renderTerrainPanel();
        }));
        const pourColour = panel.querySelector('.rr-build-pcolour');
        if (pourColour && pourColour.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(pourColour, hex => { terrain.waterLook = Object.assign({}, terrain.waterLook, { colour: hex }); });
        const waterTile = panel.querySelector('.rr-build-wmaterial');
        waterTile?.addEventListener('click', () => this.openMaterials(waterTile, { materials: this.manager()?.materials?.() || [], current: waterTile.dataset.value,
            onPick: name => {
                if (!name) return;
                // On Look with a sheet selected it changes that sheet; otherwise the liquid in hand.
                if (waterTile.classList.contains('rr-build-wmaterial-look') && terrain.editLook) terrain.editLook({ material: name }, 'commit');
                else terrain.waterLook = Object.assign({}, terrain.waterLook, { material: name });
                this.renderTerrainPanel();
            } }));
        panel.querySelector('.rr-build-rcancel')?.addEventListener('click', () => terrain.cancelRiver());
        bindRange('rr-build-tstrength', v => { terrain.strength = v; }, v => v);
        // Dunes: the field in hand.
        bindRange('rr-build-ddir', v => { terrain.dunes.dir = v; }, v => Math.round(v) + '°');
        bindRange('rr-build-dheight', v => { terrain.dunes.height = v; }, v => v);
        panel.querySelector('.rr-build-dsize')?.addEventListener('input', event => { terrain.dunes.size = Number(event.target.value); panel.querySelector('.rr-build-dsize-value').textContent = event.target.value; });
        panel.querySelector('.rr-build-dsize')?.addEventListener('change', () => this.renderTerrainPanel());
        panel.querySelector('.rr-build-dwalk')?.addEventListener('change', event => { terrain.dunes.walkable = event.target.checked; this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-dseed')?.addEventListener('click', () => { terrain.dunes.seed = 1 + Math.floor(Math.random() * 9999); this.flash(this._tt('Another dune field')); });
        // Ground: the type in hand, its look, the brush.
        panel.querySelectorAll('.rr-build-psurface').forEach(el => el.addEventListener('click', () => { terrain.setPathLook(Object.assign({ scale: null }, TerrainManager.PATH_SURFACES[Number(el.dataset.value) || 0])); this.renderTerrainPanel(); }));
        panel.querySelectorAll('.rr-build-pground').forEach(el => el.addEventListener('click', () => {
            const type = terrain.groundTypes()[Number(el.dataset.index) || 0];
            if (type) terrain.setPathLook({ material: type.material, tint: type.tint || '', scale: type.scale || null, name: type.name || '' });
            this.renderTerrainPanel();
        }));
        const pathTile = panel.querySelector('.rr-build-pmaterial');
        pathTile?.addEventListener('click', () => {
            const manager = this.manager();
            if (typeof RRMaterialPopup === 'undefined' || !manager) return;
            if (RRMaterialPopup.isOpen()) { RRMaterialPopup.close(); return; }
            this.openMaterials(pathTile, { materials: manager.materials?.() || [], current: pathTile.dataset.value,
                onPick: name => { if (name) { terrain.setPathLook({ material: name }); this.renderTerrainPanel(); } } });
        });
        const pathTint = panel.querySelector('.rr-build-ptint');
        if (pathTint && pathTint.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(pathTint, hex => { terrain.setPathLook({ tint: hex }); panel.querySelector('.rr-build-ptintnone')?.setAttribute('aria-pressed', String(!terrain.pathLook.tint)); });
        else pathTint?.addEventListener('input', event => terrain.setPathLook({ tint: event.target.value }));
        panel.querySelector('.rr-build-ptintnone')?.addEventListener('click', () => { terrain.setPathLook({ tint: '' }); this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-pscale')?.addEventListener('input', event => {
            terrain.setPathLook({ scale: Number(event.target.value) });
            const label = panel.querySelector('.rr-build-pscale-value'); if (label) label.textContent = event.target.value;
        });
        panel.querySelector('.rr-build-pscale')?.addEventListener('change', () => this.renderTerrainPanel());
        panel.querySelectorAll('.rr-build-pshape').forEach(el => el.addEventListener('click', () => { if (terrain.pathShape === 'curve' && el.dataset.value !== 'curve') terrain.cancelPath(); terrain.pathShape = el.dataset.value; this.renderTerrainPanel(); }));
        panel.querySelector('.rr-build-plevel')?.addEventListener('change', event => { terrain.pathLevel = event.target.checked; });
        panel.querySelector('.rr-build-pfinish')?.addEventListener('click', () => terrain.finishPath());
        panel.querySelector('.rr-build-pback')?.addEventListener('click', () => terrain.undoPathPoint());
        panel.querySelector('.rr-build-pcancel')?.addEventListener('click', () => terrain.cancelPath());
        panel.querySelectorAll('.rr-build-pedge').forEach(el => el.addEventListener('click', () => { terrain.pathEdge = el.dataset.value; this.renderTerrainPanel(); }));
        const setRules = patch => { terrain.groundRules = Object.assign({}, terrain.groundRules, patch); };
        panel.querySelectorAll('.rr-build-grule').forEach(el => el.addEventListener('change', () => setRules({ [el.dataset.key]: el.value === '' ? '' : Number(el.value) })));
        panel.querySelectorAll('.rr-build-gwater').forEach(el => el.addEventListener('click', () => { setRules({ water: el.dataset.value }); this.renderTerrainPanel(); }));
        bindRange('rr-build-gpatchy', v => setRules({ patchy: v }), v => Math.round(v * 100) + '%');
        panel.querySelector('.rr-build-gfillwhere')?.addEventListener('click', () => { if (!terrain.fillGroundWhere()) this.flash(tt('Nothing on this map matches.')); this.renderTerrainPanel(); });
        panel.querySelectorAll('.rr-build-fshape').forEach(el => el.addEventListener('click', () => { terrain.flattenShape = el.dataset.value; this.renderTerrainPanel(); }));
        panel.querySelectorAll('.rr-build-ffrom').forEach(el => el.addEventListener('click', () => { terrain.flattenFrom = el.dataset.value; this.renderTerrainPanel(); }));
        panel.querySelector('.rr-build-fheight-value')?.addEventListener('change', event => { const v = Number(event.target.value); if (Number.isFinite(v)) terrain.flattenHeight = v; });
        panel.querySelector('.rr-build-fpick')?.addEventListener('click', () => { terrain._pickHeight = !terrain._pickHeight; this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-lwalk')?.addEventListener('change', event => { terrain.lowerSteep = !event.target.checked; });
        panel.querySelectorAll('.rr-build-gshape').forEach(el => el.addEventListener('click', () => { terrain.groundShape = el.dataset.value; this.renderTerrainPanel(); }));
        panel.querySelectorAll('.rr-build-gfill-mode').forEach(el => el.addEventListener('click', () => { terrain.groundRectFill = el.dataset.value; this.renderTerrainPanel(); }));
        panel.querySelector('.rr-build-glevelunder')?.addEventListener('change', event => { terrain.groundLevelUnder = event.target.checked; });
        const addMaterial = panel.querySelector('.rr-build-gaddmaterial');
        addMaterial?.addEventListener('click', () => {
            if (typeof RRMaterialPopup !== 'undefined' && RRMaterialPopup.isOpen()) { RRMaterialPopup.close(); return; }
            this.openMaterials(addMaterial, { materials: this.manager()?.materials?.() || [], current: '',
                onPick: name => { if (name && terrain.addGroundType({ material: name, name }) >= 0) this.renderTerrainPanel(); } });
        });
        panel.querySelectorAll('.rr-build-gsetfloor').forEach(el => el.addEventListener('click', event => { if (terrain.setGroundFloor(event.currentTarget.dataset.floor)) this.renderTerrainPanel(); }));
        panel.querySelector('.rr-build-gpickfloor')?.addEventListener('click', () => {
            const folder = this.parallaxFolder(), picker = window.reactor?.databaseEditorUI;
            const assets = typeof RRAssetFiles !== 'undefined' ? RRAssetFiles : null;
            if (!folder || !assets || !picker?.showImagePicker) return;
            let files = [];
            try { files = assets.listImageReferences(folder); } catch (error) { files = []; }
            if (!files.length) { this.flash(this._tt('No parallax images found in img/parallaxes folder')); return; }
            picker.showImagePicker(this._t('mapProps.pickFloor'), files,
                name => { if (name && terrain.setGroundFloor(name)) this.renderTerrainPanel(); },
                name => assets.imageUrlFor(folder, name), terrain.roomLook?.()?.floor || undefined,
                { selectButtonLabel: this._tt('Use This Floor'), allowNone: false });
        });
        panel.querySelectorAll('.rr-build-gtype').forEach(el => el.addEventListener('click', () => { terrain.editGroundType({}, 'commit'); terrain.groundType = Number(el.dataset.index); terrain.groundErase = false; this.renderTerrainPanel(); }));
        panel.querySelectorAll('.rr-build-gpreset').forEach(el => el.addEventListener('click', () => {
            const preset = TerrainManager.GROUND_PRESETS[Number(el.dataset.index)];
            if (preset && terrain.addGroundType(Object.assign({}, preset, { name: this._tt(preset.name) })) !== -1) this.renderTerrainPanel();
        }));
        bindRange('rr-build-gsoft', v => { terrain.groundSoft = v; }, v => Math.round(v * 100) + '%');
        bindRange('rr-build-glevel', v => { terrain.groundLevel = v; }, v => v);
        this.gestureRange(panel.querySelector('.rr-build-gscale'), v => { terrain.editGroundType({ scale: v }, 'live'); panel.querySelector('.rr-build-gscale-value').textContent = v; }, () => terrain.editGroundType({}, 'commit'));
        panel.querySelector('.rr-build-gbare')?.addEventListener('change', event => { terrain.editGroundType({ bare: event.target.checked }, 'commit'); terrain.announceFoliage(null); });
        panel.querySelector('.rr-build-gname')?.addEventListener('change', event => { terrain.editGroundType({ name: event.target.value }, 'commit'); this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-gremove')?.addEventListener('click', () => { terrain.removeGroundType(); this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-gfill')?.addEventListener('click', () => { terrain.fillGround(); this.renderTerrainPanel(); });
        const groundTint = panel.querySelector('.rr-build-gtint');
        const tintInput = hex => {
            terrain.editGroundType({ tint: hex }, 'live');
            const dot = panel.querySelector(`.rr-build-gtype[data-index="${terrain.groundType}"] .rr-build-gdot`);
            if (dot) dot.style.background = hex;
            clearTimeout(this._groundCommit);
            this._groundCommit = setTimeout(() => terrain.editGroundType({}, 'commit'), 450);
        };
        if (groundTint && groundTint.tagName === 'BUTTON') RRColorPopup.bind(groundTint, tintInput);
        else groundTint?.addEventListener('input', event => tintInput(event.target.value));
        const groundTile = panel.querySelector('.rr-build-gmaterial');
        groundTile?.addEventListener('click', () => {
            const manager = this.manager();
            if (typeof RRMaterialPopup === 'undefined' || !manager) return;
            if (RRMaterialPopup.isOpen()) { RRMaterialPopup.close(); return; }
            this.openMaterials(groundTile, {
                materials: manager.materials?.() || [],
                current: groundTile.dataset.value,
                onPick: name => { if (name) { terrain.editGroundType({ material: name }, 'commit'); this.renderTerrainPanel(); } }
            });
        });
        this.bindSteepSection(terrain);
        this.bindRoomBody(terrain);
        this.bindSurroundBody(terrain);
        // Biome: one click sets the map's look.
        panel.querySelector('.rr-build-breplace')?.addEventListener('change', event => { terrain.biomeReplace = event.target.checked; });
        panel.querySelectorAll('.rr-build-balso').forEach(el => el.addEventListener('change', () => { terrain.biomeAlso = Object.assign({}, terrain.biomeAlso, { [el.dataset.key]: el.checked }); }));
        panel.querySelectorAll('.rr-build-biome').forEach(el => el.addEventListener('click', () => {
            if (terrain.applyBiome(el.dataset.value, !!terrain.biomeReplace)) { terrain.biome = el.dataset.value; this.renderTerrainPanel(); }
        }));
        panel.querySelector('.rr-build-biomesave')?.addEventListener('click', async () => {
            if (typeof RRDialog === 'undefined' || !RRDialog.prompt) return;
            const name = await RRDialog.prompt(this._tt('Name this biome:'), { title: this._tt('Save as a biome'), value: '', ok: this._tt('Save') });
            if (!name || !String(name).trim()) return;
            const key = terrain.saveBiome(name);
            if (key) { terrain.biome = key; this.flash(this._tt('Saved: {name}').replace('{name}', String(name).trim())); }
            this.renderTerrainPanel();
        });
        panel.querySelectorAll('.rr-build-biomedel').forEach(el => el.addEventListener('click', () => { terrain.removeBiome(el.dataset.value); this.renderTerrainPanel(); }));
        // The look's sliders edit the selected sheet as they move (one undo step a drag or a run of arrow keys), else only the look in hand.
        const lookRange = (cls, key) => this.gestureRange(panel.querySelector('.' + cls), v => {
            if (terrain.editLook) terrain.editLook({ [key]: v }, 'live'); else terrain.waterLook[key] = v;
            panel.querySelector('.' + cls + '-value').textContent = Math.round(v * 100) + '%';
        }, () => terrain.editLook?.({}, 'commit'));
        lookRange('rr-build-treflect', 'reflect');
        lookRange('rr-build-tgloss', 'gloss');
        lookRange('rr-build-tclarity', 'clear');
        lookRange('rr-build-twaves', 'waves');
        lookRange('rr-build-tglow', 'glow');
        // A colour from the popup: live as it moves, kept a moment after the last change.
        const colourInput = key => hex => {
            if (terrain.editLook) terrain.editLook({ [key]: hex }, 'live'); else terrain.waterLook[key] = hex;
            clearTimeout(this._lookCommit);
            this._lookCommit = setTimeout(() => terrain.editLook?.({}, 'commit'), 450);
        };
        const colour = panel.querySelector('.rr-build-tcolour');
        if (colour && colour.tagName === 'BUTTON') RRColorPopup.bind(colour, colourInput('colour'));
        else colour?.addEventListener('input', event => colourInput('colour')(event.target.value));
        const tint = panel.querySelector('.rr-build-ttint');
        if (tint && tint.tagName === 'BUTTON') RRColorPopup.bind(tint, colourInput('tint'));
        else tint?.addEventListener('input', event => colourInput('tint')(event.target.value));
        panel.querySelectorAll('.rr-build-look').forEach(el => el.addEventListener('click', () => {
            const preset = TerrainManager.WATER_LOOKS[el.dataset.preset];
            if (terrain.editLook) terrain.editLook(Object.assign({}, preset), 'commit'); else Object.assign(terrain.waterLook, preset);
            this.renderTerrainPanel();
        }));
        panel.querySelector('.rr-build-tundo')?.addEventListener('click', () => { terrain.undo(); this.renderTerrainPanel(); });
        panel.querySelector('.rr-build-tredo')?.addEventListener('click', () => { terrain.redo(); this.renderTerrainPanel(); });
        panel.querySelector('button.rr-build-tclear')?.addEventListener('click', () => { terrain.clear(); this.renderTerrainPanel(); });
    }

    /**
     * One undo step for a run of changes on a control: `keep()` closes the step. `now()` closes it at once (a drag
     * let go), `soon()` a moment after the last change (arrow keys, a number's arrows held); losing focus closes it too.
     */
    gesture(el, keep) {
        let timer = 0;
        const now = () => { clearTimeout(timer); timer = 0; keep(); };
        const soon = () => { clearTimeout(timer); timer = setTimeout(now, BuildHotbar.GATHER_MS); };
        el.addEventListener('blur', () => { if (timer) now(); });
        return { now, soon };
    }

    /** A slider that edits the map as it moves (`live(value)`): one undo step a drag, one a run of arrow keys (`keep()`). */
    gestureRange(el, live, keep) {
        if (!el) return;
        const step = this.gesture(el, keep);
        let keyed = false;
        el.addEventListener('keydown', () => { keyed = true; });
        el.addEventListener('pointerdown', () => { keyed = false; });
        el.addEventListener('input', () => live(Number(el.value)));
        el.addEventListener('change', () => (keyed ? step.soon() : step.now()));
    }

    /**
     * The Ground panel's Steep Ground card: the material the map's steep ground turns to (none
     * allowed), its tint and the angle it starts at; with no material, the tint and the angle are off.
     * On a map whose ground is flat, a line saying so.
     */
    steepSection(terrain, section, urlOf) {
        const tt = text => this._tt(text);
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const cliff = terrain.cliff();
        if (!terrain.hasSlopes()) return section(tt('Steep Ground'), `<div class="rr-build-note rr-build-wrap rr-build-steep-flat">${escape(tt('This map\'s ground is flat: nothing on it is steep.'))}</div>`);
        const off = !cliff.name;
        const tile = typeof RRMaterialPopup !== 'undefined'
            ? RRMaterialPopup.tile({ cls: 'rr-build-cmaterial', value: cliff.name, url: urlOf(cliff.name), blank: tt('None'), attrs: `title="${escape(this._t('pieces.material'))}"` }) : '';
        const swatch = typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-ctint', cliff.tint || '#ffffff', off) : `<input type="color" class="rr-build-ctint" value="${cliff.tint || '#ffffff'}"${off ? ' disabled' : ''}>`;
        return section(tt('Steep Ground'), tile
            + `<div class="rr-build-range${off ? ' is-off' : ''}"><span>${tt('Tint')}</span>${swatch}</div>`
            + `<label class="rr-build-range${off ? ' is-off' : ''}"><span>${tt('Starts At')}</span><input type="range" class="rr-build-cslope" min="10" max="80" step="1" value="${cliff.slope}"${off ? ' disabled' : ''} data-no-stepper><b class="rr-build-cslope-value">${cliff.slope}°</b></label>`
            + `<div class="rr-build-note rr-build-wrap">${escape(tt('Ground steeper than this angle turns to this material, on the map and past its border.'))}</div>`,
            escape(cliff.name || tt('None')));
    }

    /** The Steep Ground card's controls: a material picked is one undo step, the slider one a drag or a run of arrow keys, a color one a moment after it stops moving. */
    bindSteepSection(terrain) {
        const panel = this.panel;
        const tile = panel.querySelector('.rr-build-cmaterial');
        tile?.addEventListener('click', () => {
            const manager = this.manager();
            if (typeof RRMaterialPopup === 'undefined' || !manager) return;
            if (RRMaterialPopup.isOpen()) { RRMaterialPopup.close(); return; }
            this.openMaterials(tile, {
                materials: manager.materials?.() || [], current: tile.dataset.value, blank: this._tt('None'),
                onPick: name => { terrain.setCliff({ name }, 'commit'); this.renderTerrainPanel(); }
            });
        });
        const keep = () => terrain.setCliff({}, 'commit');
        // A change on another control than the one still gathering closes that one's step first.
        const live = (el, patch) => {
            if (this._cliffOwner !== el) { keep(); this._cliffOwner = el; }
            terrain.setCliff(patch, 'live');
        };
        const slope = panel.querySelector('.rr-build-cslope');
        this.gestureRange(slope, value => {
            live(slope, { slope: value });
            panel.querySelector('.rr-build-cslope-value').textContent = value + '°';
        }, keep);
        // A color from the popup: live as it moves, kept a moment after the last change.
        const tint = panel.querySelector('.rr-build-ctint');
        const tintInput = hex => {
            live(tint, { tint: hex });
            clearTimeout(this._cliffCommit);
            this._cliffCommit = setTimeout(keep, BuildHotbar.GATHER_MS);
        };
        if (tint && tint.tagName === 'BUTTON') RRColorPopup.bind(tint, tintInput);
        else tint?.addEventListener('input', event => tintInput(event.target.value));
    }

    /** The pictures under img/parallaxes the room and the sky are chosen from, and where each is read. */
    parallaxFolder() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        if (!project?.path || typeof require !== 'function') return '';
        return require('path').join(project.path, 'img', 'parallaxes');
    }

    /**
     * Room and Sky: the sky's picture and its drift, the room's height and its floor, walls and ceiling
     * pictures. Each picture is a tile showing it; a click opens the parallax pictures to choose from.
     */
    roomBody(terrain, section, range) {
        const tt = text => this._tt(text);
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const room = terrain.roomLook();
        if (!room || !this.is3D()) return `<div class="rr-build-note rr-build-wrap">${escape(this._t('build.needs3D'))}</div>`;
        const folder = this.parallaxFolder(), assets = typeof RRAssetFiles !== 'undefined' ? RRAssetFiles : null;
        const urlOf = name => { try { return name && folder && assets?.imageUrlFor ? assets.imageUrlFor(folder, name) : ''; } catch (error) { return ''; } };
        const tile = (piece, label) => `<div class="rr-build-field rr-build-setting"><span>${escape(tt(label))}</span><div class="rr-build-levelrow">`
            + (typeof RRMaterialPopup !== 'undefined' ? RRMaterialPopup.tile({ cls: 'rr-build-roomimg', value: room[piece], url: urlOf(room[piece]), blank: tt('None'), attrs: `data-piece="${piece}"` })
                : `<button type="button" class="rr-btn-secondary rr-build-roomimg" data-piece="${piece}">${escape(room[piece] || tt('None'))}</button>`)
            + (room[piece] ? `<button type="button" class="rr-btn-secondary rr-build-icon-btn rr-build-roomimg-clear" data-piece="${piece}" title="${escape(tt('Clear'))}" aria-label="${escape(tt('Clear'))}">×</button>` : '') + '</div></div>';
        const drift = value => (Math.round(value * 100) / 100).toString();
        const roomShape = room.shape || 'box';
        const shapeBtn = (value, label) => `<button type="button" class="rr-build-chip rr-build-roomshape" data-shape="${value}" aria-pressed="${roomShape === value}"><span>${escape(tt(label))}</span></button>`;
        const roomNote = roomShape === 'dome'
            ? tt('The wall picture wraps 360° around the dome; add a ceiling picture for a separate dome cap.')
            : roomShape === 'cylinder'
                ? tt('The wall picture wraps 360° around the round wall, with a round ceiling overhead.')
                : roomShape === 'pyramid'
                    ? tt('Four sloped triangular walls meet at a central peak; add a ceiling picture for a pyramid cap.')
                    : tt('The walls and the ceiling face inward: the camera looks past them into the room.');
        const streams = room.skyMotion === 'stream';
        const motion = (value, label) => `<button type="button" class="rr-build-chip rr-build-skymotion" data-motion="${value}" aria-pressed="${streams === (value === 'stream')}"><span>${escape(tt(label))}</span></button>`;
        const skyDrift = room.sky
            ? `<div class="rr-build-field rr-build-setting"><span>${escape(tt('Movement'))}</span><div class="rr-build-choices">${motion('', 'Turns around the map')}${motion('stream', 'Streams past')}</div></div>`
                + (streams ? range('rr-build-skyheading', tt('Heading'), room.skyHeading, 0, 355, 5, room.skyHeading + '°')
                    + range('rr-build-skyspeed', tt('Speed'), room.skySpeed, 0, 90, 0.5, room.skySpeed)
                    + `<div class="rr-build-note rr-build-wrap">${escape(tt('For a ship or a train under way: the sky runs from ahead to behind, out of every window. Heading is where the map travels: 0° is the top of the map, 90° the right side.'))}</div>`
                : range('rr-build-skysx', tt('Drift X'), room.skyScrollX, -8, 8, 0.05, drift(room.skyScrollX))
                + range('rr-build-skysy', tt('Drift Y'), room.skyScrollY, -8, 8, 0.05, drift(room.skyScrollY)))
                + `<label class="rr-build-check"><input type="checkbox" class="rr-build-skyunlit"${room.skyUnlit ? ' checked' : ''}> ${escape(tt('Full brightness whatever the map\'s light'))}</label>`
            : `<div class="rr-build-note rr-build-wrap">${escape(tt('Pick a Sky picture to enable sky drift.'))}</div>`;
        return `<div class="rr-build-note rr-build-wrap rr-build-lead">${escape(tt('The sky over the map and the room around it, from the pictures in img/parallaxes. Changes show at once.'))}</div>`
            + section(tt('Sky'), tile('sky', 'Picture') + skyDrift)
            + section(tt('Room'), `<div class="rr-build-field rr-build-setting"><span>${escape(tt('Room Shape'))}</span><div class="rr-build-choices">${shapeBtn('box', 'Rectangular')}${shapeBtn('dome', 'Dome')}${shapeBtn('cylinder', 'Cylinder')}${shapeBtn('pyramid', 'Pyramid')}</div></div>`
                + range('rr-build-roomh', tt('Height (tiles)'), room.height, 1, Math.max(64, room.height), 1, room.height)
                + tile('floor', 'Floor')
                // The floor's own tint and how large its picture is laid (a scale of 2 lays it twice as big).
                + (room.floor ? `<div class="rr-build-range"><span>${escape(tt('Tint'))}</span>${typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch('rr-build-floortint', room.floorTint || '#ffffff', false, !room.floorTint) : ''}<button type="button" class="rr-build-chip rr-build-floortintnone" aria-pressed="${!room.floorTint}"><span>${escape(tt('None'))}</span></button></div>`
                    + range('rr-build-floorscale', tt('Scale'), room.floorScale || 1, 0.25, 8, 0.25, (room.floorScale || 1) + '×') : '')
                + tile('walls', 'Walls') + tile('ceiling', 'Ceiling')
                + `<div class="rr-build-note rr-build-wrap">${escape(roomNote)}</div>`);
    }

    /** Room and Sky's controls: a picture picked is one undo step, a slider one a drag or a run of arrow keys. */
    bindRoomBody(terrain) {
        const panel = this.panel;
        if (!panel || !panel.querySelector('.rr-build-roomh')) return;
        const keep = () => terrain.setRoomLook({}, 'commit');
        const live = (el, patch) => {
            if (this._roomOwner !== el) { keep(); this._roomOwner = el; }
            terrain.setRoomLook(patch, 'live');
        };
        const slider = (cls, key, show) => {
            const el = panel.querySelector('.' + cls);
            if (!el) return;
            this.gestureRange(el, value => { live(el, { [key]: value }); panel.querySelector('.' + cls + '-value').textContent = show(value); }, keep);
        };
        slider('rr-build-skysx', 'skyScrollX', v => Math.round(v * 100) / 100);
        slider('rr-build-skysy', 'skyScrollY', v => Math.round(v * 100) / 100);
        slider('rr-build-skyheading', 'skyHeading', v => v + '°');
        slider('rr-build-skyspeed', 'skySpeed', v => v);
        panel.querySelectorAll('.rr-build-skymotion').forEach(btn => btn.addEventListener('click', () => {
            keep();
            if (terrain.setRoomLook({ skyMotion: btn.dataset.motion }, 'commit')) this.renderTerrainPanel();
        }));
        panel.querySelector('.rr-build-skyunlit')?.addEventListener('change', event => { keep(); terrain.setRoomLook({ skyUnlit: event.target.checked }, 'commit'); });
        // Room Height rebuilds room meshes: update readout live and commit once on release (zero mid-drag stutter).
        const roomH = panel.querySelector('.rr-build-roomh');
        roomH?.addEventListener('input', () => { panel.querySelector('.rr-build-roomh-value').textContent = roomH.value; });
        roomH?.addEventListener('change', () => { keep(); terrain.setRoomLook({ height: Number(roomH.value) }, 'commit'); });
        panel.querySelectorAll('.rr-build-roomshape').forEach(btn => btn.addEventListener('click', () => {
            keep();
            if (terrain.setRoomLook({ shape: btn.dataset.shape || 'box' }, 'commit')) this.renderTerrainPanel();
        }));
        panel.querySelectorAll('.rr-build-roomimg-clear').forEach(btn => btn.addEventListener('click', () => {
            keep();
            if (terrain.setRoomLook({ [btn.dataset.piece]: '' }, 'commit')) this.renderTerrainPanel();
        }));
        // The floor's tint and scale lay the floor again, so each is kept when it settles, not at every step.
        const floorScale = panel.querySelector('.rr-build-floorscale');
        floorScale?.addEventListener('input', () => { panel.querySelector('.rr-build-floorscale-value').textContent = floorScale.value + '×'; });
        floorScale?.addEventListener('change', () => { keep(); terrain.setRoomLook({ floorScale: Number(floorScale.value) }, 'commit'); });
        const floorTint = panel.querySelector('.rr-build-floortint');
        if (floorTint && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(floorTint, hex => {
            // Preview via live mode and commit once after settling so dragging the wheel never floods Undo.
            live(floorTint, { floorTint: hex });
            panel.querySelector('.rr-build-floortintnone')?.setAttribute('aria-pressed', 'false');
            clearTimeout(this._floorTintTimer);
            this._floorTintTimer = setTimeout(() => { keep(); }, 450);
        });
        panel.querySelector('.rr-build-floortintnone')?.addEventListener('click', () => { keep(); terrain.setRoomLook({ floorTint: '' }, 'commit'); this.renderTerrainPanel(); });
        panel.querySelectorAll('.rr-build-roomimg').forEach(el => el.addEventListener('click', () => {
            const piece = el.dataset.piece, folder = this.parallaxFolder();
            const picker = window.reactor?.databaseEditorUI, assets = typeof RRAssetFiles !== 'undefined' ? RRAssetFiles : null;
            if (!folder || !assets || !picker?.showImagePicker) return;
            let files = [];
            try { files = assets.listImageReferences(folder); } catch (error) { files = []; }
            if (!files.length) { this.flash(this._tt('No parallax images found in img/parallaxes folder')); return; }
            const title = { sky: 'mapProps.pickSky', floor: 'mapProps.pickFloor', walls: 'mapProps.pickWalls', ceiling: 'mapProps.pickCeiling' }[piece] || 'mapProps.pickFloor';
            picker.showImagePicker(this._t(title), files,
                name => { keep(); if (terrain.setRoomLook({ [piece]: name || '' }, 'commit')) this.renderTerrainPanel(); },
                name => assets.imageUrlFor(folder, name), terrain.roomLook()?.[piece] || undefined,
                { selectButtonLabel: this._tt('Use This Parallax'), allowNone: true });
        }));
    }

    /**
     * Beyond the Border: what is seen past the map's border. The six styles as pictures, how far the
     * land reaches and how hilly it is; the map past each side (walking off that side enters it); under
     * Advanced a style per side, the seed, the numbers the chosen styles read and a neighbor's shift along
     * the border. A setting no chosen style reads is disabled or left out, and every control is off on a
     * map that is not 3D. The form's rules are RRMapEdges', the steps the TerrainManager's.
     */
    surroundBody(terrain, section) {
        const edges = typeof RRMapEdges !== 'undefined' ? RRMapEdges : null;
        if (!edges) return '';
        const tt = text => this._tt(text);
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const view = edges.read(this.currentMap()), uses = edges.uses(view), reach = edges.reach();
        const on = this.is3D(), no = ok => (ok && on ? '' : ' disabled');
        const lead = `<div class="rr-build-note rr-build-wrap rr-build-lead">${escape(tt('What is seen past the map\'s border. Nobody walks there.'))}</div>`;
        // The land is laid from the map's floor: without one there is nothing to lay.
        const bare = on && !terrain.hasGroundFloor(), floors = bare ? this.groundFloors() : [];
        const noFloor = !bare ? '' : `<div class="rr-build-note rr-build-wrap rr-build-gnofloor">${escape(tt('Nothing shows past the border of a map with no floor.'))}</div>`
            + `<div class="rr-build-actions"><button type="button" class="rr-btn-primary rr-build-gpickfloor">${escape(tt('Choose floor…'))}</button>`
            + (floors.length ? `<button type="button" class="rr-btn-secondary rr-build-gsetfloor" data-floor="${escape(floors[0])}">${escape(tt('Quick floor'))}</button>` : '')
            + `</div>`;
        // The map view's Surroundings tick is off: the land is laid and not shown.
        const hidden = !on || edges.visible() ? '' : `<div class="rr-build-note rr-build-wrap rr-build-shidden">${escape(tt('The land past the border is hidden in this view.'))}</div>`
            + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-sshow">${escape(tt('Show Surroundings'))}</button></div>`;
        const tiles = `<div class="rr-build-shapes">${edges.STYLES.map(style => `<button type="button" class="rr-build-chip rr-build-sstyle" data-style="${style.id}" aria-pressed="${style.id === view.style}" title="${escape(tt(style.label))}"${no(true)}>${edges.icon(style.id)}<span>${escape(tt(style.label))}</span></button>`).join('')}</div>`;
        const picked = edges.STYLES.find(style => style.id === view.style) || edges.STYLES[0];
        // The distance says Automatic until it is set; the chip is the way back. Weak graphics show less than the slider's far end.
        const auto = view.distance === null;
        const distance = `<div class="rr-build-stack${uses.distance && on ? '' : ' is-off'}"><span>${escape(tt('Distance (tiles)'))}</span>`
            + `<span class="rr-build-stack-value"><b class="rr-build-sdistance-value"${auto ? ' hidden' : ''}>${auto ? '' : view.distance}</b>`
            + `<button type="button" class="rr-build-chip rr-build-sauto" aria-pressed="${auto}"${no(uses.distance)}>${escape(tt('Automatic'))}</button></span>`
            + `<input type="range" class="rr-build-sdistance" min="${reach.min}" max="${reach.max}" step="8" value="${auto ? reach.auto : view.distance}" aria-label="${escape(tt('Distance (tiles)'))}"${no(uses.distance)} data-no-stepper>`
            + `<div class="rr-build-note rr-build-wrap rr-build-sreach" data-shown="${reach.shown}"${uses.distance && !auto && view.distance > reach.shown ? '' : ' hidden'}>${escape(tt('This computer shows {count} tiles. Stronger graphics show the rest.').replace('{count}', reach.shown))}</div></div>`;
        const hills = `<div class="rr-build-stack${uses.rough && on ? '' : ' is-off'}"><span>${escape(tt('Hills'))}</span>`
            + `<span class="rr-build-stack-value"><b class="rr-build-srough-value">${Math.round(view.rough * 100)}%</b></span>`
            + `<input type="range" class="rr-build-srough" min="0" max="1" step="0.05" value="${view.rough}" aria-label="${escape(tt('Hills'))}"${no(uses.rough)} data-no-stepper></div>`;
        // Each side's own style: any but the map's own (that is "Same as the map") and a floating island (the whole map is one or is not).
        const sideOptions = current => `<option value="">${escape(tt('Same as the map'))}</option>`
            + edges.STYLES.filter(style => style.id !== 'void' && style.id !== view.style).map(style => `<option value="${style.id}"${style.id === current ? ' selected' : ''}>${escape(tt(style.label))}</option>`).join('');
        const sides = edges.SIDES.map(side => `<label class="rr-build-field rr-build-sfield${uses.sides && on ? '' : ' is-off'}"><span>${escape(tt(edges.SIDE_LABEL[side]))}</span>`
            + `<select class="database-field-value rr-build-sside" data-side="${side}"${no(uses.sides)}>${sideOptions(view.edges[side])}</select></label>`).join('');
        // A number shows the value in use, so its arrows step from it; the sea level alone has none until it is set.
        const numbers = edges.NUMBERS.filter(field => uses[field.use]).map(field => `<label class="rr-build-field rr-build-sfield"><span>${escape(tt(field.label))}</span>`
            + `<input type="number" class="database-field-value rr-build-snumber" data-key="${field.key}" value="${edges.shown(view, field)}" min="${field.min}" max="${field.max}" step="${field.step}"${field.key === 'level' ? ` placeholder="${escape(tt('Automatic'))}"` : ''}${no(true)}></label>`).join('');
        // The map past each side: any map of the project but this one. A map since deleted shows as its number.
        const here = this.currentMap()?.id, maps = (window.reactor?.projectController?.getCurrentProject?.()?.maps || []).filter(entry => entry && entry.id !== here);
        const mapName = id => { const entry = maps.find(m => m.id === id); return String(id).padStart(3, '0') + (entry && entry.name ? ': ' + entry.name : ''); };
        const mapOptions = current => `<option value="">${escape(tt('None'))}</option>`
            + (current && !maps.some(m => m.id === current.map) ? `<option value="${current.map}" selected>${escape(mapName(current.map))}</option>` : '')
            + maps.map(m => `<option value="${m.id}"${current && current.map === m.id ? ' selected' : ''}>${escape(mapName(m.id))}</option>`).join('');
        // Where a neighbor lies along its border is set right under it: its shift.
        const shiftOf = side => (!view.neighbors[side] ? '' : `<label class="rr-build-field rr-build-sfield rr-build-nshift-row"><span>${escape(tt('Shift (tiles)'))}</span>`
            + `<input type="number" class="database-field-value rr-build-nshift" data-side="${side}" value="${view.neighbors[side].shift}" min="-9999" max="9999" step="1"></label>`);
        const neighbors = `<div class="rr-build-note rr-build-wrap">${escape(tt('Walk past the border on a side to enter the map chosen there.'))}</div>`
            // (Live on a 2D map as well: only the land past the border needs a 3D one.)
            + `<div class="rr-build-sgrid">${edges.SIDES.map(side => `<label class="rr-build-field rr-build-sfield"><span>${escape(tt(edges.SIDE_LABEL[side]))}</span>`
                + `<select class="database-field-value rr-build-nmap" data-side="${side}">${mapOptions(view.neighbors[side])}</select></label>` + shiftOf(side)).join('')}</div>`
            + (edges.SIDES.some(side => view.neighbors[side]) ? `<div class="rr-build-note rr-build-wrap rr-build-nshift-note">${escape(tt('Shift slides a neighbor along its border: down on East and West, right on North and South.'))}</div>` : '');
        // The map over this one and the map under it: a pit dug deep enough drops into the one under, a ladder or a stair high enough climbs into the one over.
        const usualGap = window.Reactor3D?.LEVEL_GAP || { min: 0, max: 200, usual: 0 };
        const levelSize = id => this.mapSize(id);
        const levelNumber = (side, key, label, value, min, max) => `<label class="rr-build-field rr-build-sfield"><span>${escape(tt(label))}</span>`
            + `<input type="number" class="database-field-value rr-build-lnum" data-side="${side}" data-key="${key}" value="${value}" min="${min}" max="${max}" step="1"></label>`;
        // One block for each side, under its own heading: the map there, how it is joined (the space between, open
        // sky, the lining), then its openings, each numbered with its own Remove, where the first comes out, and a
        // line on the height. (One grid for both sides read as the same settings twice, owner, 2026-12-07: "dense",
        // "confusing", "sections that repeat like the open sky checkbox".)
        const openingNumbers = (side, o, i) => [['x', 'Across (tiles)', -9999, 9999], ['y', 'Down (tiles)', -9999, 9999], ['w', 'Width', 1, 64], ['h', 'Height', 1, 64]]
            .map(([key, label, min, max]) => `<label class="rr-build-field rr-build-sfield"><span>${escape(tt(label))}</span>`
                + `<input type="number" class="database-field-value rr-build-lopen" data-side="${side}" data-index="${i}" data-key="${key}" value="${o[key]}" min="${min}" max="${max}" step="1"></label>`).join('');
        const landing = side => {
            const land = edges.landing(view.levels[side]), size = levelSize(view.levels[side].map);
            if (!land) return '';
            return `<div class="rr-build-level-sub">${escape(tt('Comes out on the other map at'))}${size ? `<span class="rr-build-level-meta">${size.width} × ${size.height}</span>` : ''}</div><div class="rr-build-sgrid">`
                + [['x', 'Across (tiles)', size ? size.width - 1 : 9999], ['y', 'Down (tiles)', size ? size.height - 1 : 9999]].map(([key, label, max]) => `<label class="rr-build-field rr-build-sfield"><span>${escape(tt(label))}</span>`
                    + `<input type="number" class="database-field-value rr-build-lland" data-side="${side}" data-key="${key}" value="${land[key]}" min="0" max="${max}" step="1"></label>`).join('') + '</div>';
        };
        const heightNote = side => `<div class="rr-build-note rr-build-wrap rr-build-level-height">${escape(tt(side === 'above'
            ? 'Height: it comes out in the ground of the map above, wherever that ground stands. Space between adds room under it.'
            : 'Height: it comes out in the ceiling of the map below, at that map\'s room height. Space between adds room over it.'))}</div>`;
        const levelBlock = side => {
            const level = view.levels[side], max = window.Reactor3D?.LEVEL_OPENINGS || 8;
            let html = `<div class="rr-build-level" data-side="${side}"><div class="rr-build-level-head">${escape(tt(side === 'above' ? 'Map above' : 'Map below'))}</div>`
                + `<div class="rr-build-sgrid"><label class="rr-build-field rr-build-sfield"><span>${escape(tt('Map'))}</span>`
                + `<select class="database-field-value rr-build-lmap" data-side="${side}">${mapOptions(level)}</select></label>`;
            if (!level) return html + '</div></div>';
            html += levelNumber(side, 'gap', 'Space between (tiles)', level.gap, usualGap.min, usualGap.max)
                // What the sides of the openings wear between the lower map's ceiling and the upper map's ground.
                + (level.sky ? '' : `<label class="rr-build-field rr-build-sfield"><span>${escape(tt('Lining of the openings'))}</span><select class="database-field-value rr-build-llining" data-side="${side}">${[['walls', "The room's walls"], ['ceiling', "The room's ceiling"], ['none', 'None']].map(([value, label]) => `<option value="${value}"${(level.lining || 'walls') === value ? ' selected' : ''}>${escape(tt(label))}</option>`).join('')}</select></label>`)
                // With an opening the maps are placed by where it comes out (below, with the openings); without one, by the tile the other map's corner lies under.
                + (level.openings.length ? '' : levelNumber(side, 'x', 'Across (tiles)', level.x, -9999, 9999) + levelNumber(side, 'y', 'Down (tiles)', level.y, -9999, 9999))
                + '</div>'
                // Open sky: nothing at all between the two maps (a sky over a landscape, space over the sky); the other map is drawn whole and flown into without a break.
                + `<label class="rr-build-check" title="${escape(tt('Nothing between the two maps: the other map is drawn whole and crossed without a fade.'))}"><input type="checkbox" class="rr-build-lsky" data-side="${side}"${level.sky ? ' checked' : ''}> ${escape(tt('Open sky'))}</label>`;
            // The openings: where there is no ground between the two maps, each a rectangle of this map's tiles. Under open sky there is no ground to open (shown still if some were made before).
            if (level.sky && !level.openings.length) return html + '</div>';
            html += `<div class="rr-build-level-sub">${escape(tt('Openings'))}<span class="rr-build-level-meta">${level.openings.length} / ${max}</span></div>`
                + (level.openings.length ? '' : `<div class="rr-build-note rr-build-wrap">${escape(tt('None yet. Add opening cuts one where the cursor is.'))}</div>`)
                + level.openings.map((o, i) => `<div class="rr-build-lopening"><div class="rr-build-lopening-head"><span>${escape(tt('Opening'))} ${i + 1}</span>`
                    + `<button type="button" class="rr-build-chip rr-build-lopen-remove" data-side="${side}" data-index="${i}"><span>${escape(tt('Remove'))}</span></button></div>`
                    + `<div class="rr-build-sgrid">${openingNumbers(side, o, i)}</div></div>`).join('')
                + (level.openings.length < max ? `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-lopen-add" data-side="${side}">${escape(tt('Add opening'))}</button></div>` : '')
                + landing(side)
                + (level.sky ? '' : heightNote(side));
            return html + '</div>';
        };
        const levels = edges.LEVELS.map(levelBlock).join('');
        // Custom openings (Reactor3D.Openings): each a card, where it is on this map and where it leads (this map or
        // another), both ways unless said, its glow and the animation played on whoever comes out of it. The ways back
        // are not cards: one on this map is worked out, one on another map is written there on saving.
        const hereMap = this.currentMap(), openSides = [['north', 'North wall'], ['east', 'East wall'], ['south', 'South wall'], ['west', 'West wall'], ['floor', 'Floor'], ['ceiling', 'Ceiling']];
        const sideSelect = (i, key, value) => `<select class="database-field-value rr-build-copen-side" data-index="${i}" data-key="${key}">${openSides.map(([v, label]) => `<option value="${v}"${v === value ? ' selected' : ''}>${escape(tt(label))}</option>`).join('')}</select>`;
        const copenNumber = (i, key, label, value, min, max, step = 1, auto = false) => `<label class="rr-build-field rr-build-sfield"><span>${escape(tt(label))}</span>`
            + `<input type="number" class="database-field-value rr-build-copen" data-index="${i}" data-key="${key}" value="${value === undefined || value === null ? '' : value}" min="${min}" max="${max}" step="${step}"${auto ? ` placeholder="${escape(tt('Automatic'))}"` : ''}></label>`;
        const animations = (window.reactor?.projectController?.databaseManager || window.reactor?.databaseManager)?.getAnimations?.() || [];
        const customList = view.openings || [];
        const pickButton = (i, end, label) => `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-copen-pick" data-index="${i}" data-end="${end}">${this.icon('target', 16)}<span>${escape(tt(label))}</span></button></div>`;
        const customCard = (o, i) => {
            const flat = o.side === 'floor' || o.side === 'ceiling', to = o.to || { map: 0, x: 0, y: 0, side: 'north' }, there = to.map ? levelSize(to.map) : null;
            const mapPick = `<select class="database-field-value rr-build-copen-map" data-index="${i}"><option value="0">${escape(tt('None'))}</option>`
                + (hereMap ? `<option value="${hereMap.id}"${to.map === hereMap.id ? ' selected' : ''}>${escape(tt('This map'))}</option>` : '')
                + maps.map(m => `<option value="${m.id}"${to.map === m.id ? ' selected' : ''}>${escape(mapName(m.id))}</option>`).join('') + '</select>';
            return `<div class="rr-build-lopening rr-build-copening"><div class="rr-build-lopening-head"><span>${escape(o.name || (tt('Opening') + ' ' + (i + 1)))}</span>`
                + `<button type="button" class="rr-build-chip rr-build-copen-remove" data-index="${i}"><span>${escape(tt('Remove'))}</span></button></div>`
                + `<div class="rr-build-sgrid"><label class="rr-build-field rr-build-sfield"><span>${escape(tt('Side'))}</span>${sideSelect(i, 'side', o.side)}</label>`
                + copenNumber(i, 'x', 'Across (tiles)', o.x, 0, (hereMap?.width || 9999) - 1) + copenNumber(i, 'y', 'Down (tiles)', o.y, 0, (hereMap?.height || 9999) - 1)
                + copenNumber(i, 'z', flat ? 'Height (tiles)' : 'Bottom at (tiles)', o.z, -200, 400, 0.5, true)
                + copenNumber(i, 'w', 'Width (tiles)', o.w, 1, 16) + copenNumber(i, 'h', flat ? 'Length (tiles)' : 'Tall (tiles)', o.h, 1, flat ? 16 : 40, flat ? 1 : 0.5) + '</div>'
                + pickButton(i, 'here', 'Pick on this map…')
                + `<div class="rr-build-level-sub">${escape(tt('Leads to'))}${there ? `<span class="rr-build-level-meta">${there.width} × ${there.height}</span>` : ''}</div>`
                + `<div class="rr-build-sgrid"><label class="rr-build-field rr-build-sfield"><span>${escape(tt('Map'))}</span>${mapPick}</label>`
                + (!to.map ? '' : `<label class="rr-build-field rr-build-sfield"><span>${escape(tt('Side'))}</span>${sideSelect(i, 'to.side', to.side)}</label>`
                    + copenNumber(i, 'to.x', 'Across (tiles)', to.x, 0, there ? there.width - 1 : 9999) + copenNumber(i, 'to.y', 'Down (tiles)', to.y, 0, there ? there.height - 1 : 9999)
                    + copenNumber(i, 'to.z', to.side === 'floor' || to.side === 'ceiling' ? 'Height (tiles)' : 'Bottom at (tiles)', to.z, -200, 400, 0.5, true))
                + '</div>' + pickButton(i, 'there', to.map ? 'Pick on the map…' : 'Pick a map and place…')
                + `<div class="rr-build-level-sub">${escape(tt('Look'))}</div><div class="rr-build-sgrid">`
                + `<label class="rr-build-field rr-build-sfield"><span>${escape(tt('Shape'))}</span><select class="database-field-value rr-build-copen-shape" data-index="${i}">${[['round', 'Round'], ['square', 'Square'], ['triangle', 'Triangle']].map(([v, label]) => `<option value="${v}"${(o.shape || 'round') === v ? ' selected' : ''}>${escape(tt(label))}</option>`).join('')}</select></label>`
                + `<label class="rr-build-field rr-build-sfield"><span>${escape(tt('Glow'))}</span><input type="color" class="rr-build-copen-color" data-index="${i}" value="${o.color || (window.Reactor3D?.Openings?.COLORS.map || '#46e0d0')}"></label>`
                + `<label class="rr-build-field rr-build-sfield"><span>${escape(tt('Animation on arrival'))}</span><select class="database-field-value rr-build-copen-anim" data-index="${i}"><option value="0">${escape(tt('None'))}</option>`
                + animations.filter(a => a && a.id).map(a => `<option value="${a.id}"${o.animation === a.id ? ' selected' : ''}>${escape(String(a.id).padStart(4, '0') + ' ' + (a.name || ''))}</option>`).join('') + '</select></label>'
                + `<div class="rr-build-field rr-build-sfield"><span>${escape(tt('Sound going through'))}</span><div class="rr-build-sound-row">`
                + `<button type="button" class="rr-btn-secondary rr-build-copen-sound" data-index="${i}" title="${escape(o.sound ? o.sound.name : '')}">${escape(o.sound ? o.sound.name : tt('None'))}</button>`
                + `<button type="button" class="rr-btn-secondary rr-build-copen-play" data-index="${i}" title="${escape(tt('Preview'))}"${o.sound ? '' : ' disabled'}>▶</button>`
                + `<button type="button" class="rr-btn-secondary rr-build-copen-mute" data-index="${i}" title="${escape(tt('None'))}"${o.sound ? '' : ' disabled'}>↺</button></div></div></div>`
                + `<label class="rr-build-check" title="${escape(tt('The glowing swirl and sparks. Off: a plain opening that shows the other side.'))}"><input type="checkbox" class="rr-build-copen-portal" data-index="${i}"${o.plain ? '' : ' checked'}> ${escape(tt('Show the portal'))}</label>`
                + (to.map ? `<label class="rr-build-check"><input type="checkbox" class="rr-build-copen-both" data-index="${i}"${o.oneWay ? '' : ' checked'}> ${escape(tt('Both ways'))}</label>` : '')
                + '</div>';
        };
        const customs = `<div class="rr-build-note rr-build-wrap">${escape(tt('An opening in a wall, a floor or a ceiling that leads to a place on this map or another. Walk, fall or jump in, and come out of the other end going on as you went.'))}</div>`
            + `<div class="rr-build-level-sub">${escape(tt('Openings'))}<span class="rr-build-level-meta">${customList.length} / ${window.Reactor3D?.Openings?.MOST || 32}</span></div>`
            + customList.map(customCard).join('')
            + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-copen-add">${escape(tt('Add custom opening'))}</button></div>`
            + `<div class="rr-build-note rr-build-wrap">${escape(tt('Bottom at and Height: Automatic is the ground of the tile (a ceiling: the room\'s height). Saving writes the other end into the other map, leading back here.'))}</div>`;
        return lead + noFloor + hidden
            + section(tt('Style'), tiles, escape(tt(picked.label)))
            + section(this._t('build.settings'), distance + hills)
            // Folded until a side has a map or the author opens it: the panel fits a small window without it.
            + `<details class="lit-section rr-build-section rr-build-more" data-more="neighbors"${this.moreOpen('neighbors') || edges.SIDES.some(side => view.neighbors[side]) ? ' open' : ''}><summary class="lit-section-header">${tt('Neighboring Maps')}</summary><div class="lit-section-body">${neighbors}</div></details>`
            + `<details class="lit-section rr-build-section rr-build-more" data-more="levels"${this.moreOpen('levels') || edges.LEVELS.some(side => view.levels[side]) ? ' open' : ''}><summary class="lit-section-header">${tt('Above and Below')}</summary><div class="lit-section-body">${levels}</div></details>`
            + `<details class="lit-section rr-build-section rr-build-more" data-more="customs"${this.moreOpen('customs') || customList.length ? ' open' : ''}><summary class="lit-section-header">${tt('Custom Openings')}</summary><div class="lit-section-body">${customs}</div></details>`
            + `<details class="lit-section rr-build-section rr-build-more" data-more="surround"${this.moreOpen('surround') ? ' open' : ''}><summary class="lit-section-header">${tt('Advanced')}</summary><div class="lit-section-body"><div class="rr-build-sgrid">${sides}${numbers}</div></div></details>`;
    }

    /**
     * Beyond the Border's controls: a tile or a side is one undo step; a slider one a drag or a run of arrow keys; a
     * number one a moment after its last change (typed, or its arrows held). A slider and a number show their value
     * in place, so the keyboard keeps them; a tile or a side draws the panel again (which numbers it shows may change).
     */
    bindSurroundBody(terrain) {
        const panel = this.panel, edges = typeof RRMapEdges !== 'undefined' ? RRMapEdges : null;
        if (!edges || !panel.querySelector('.rr-build-sstyle')) return;
        // A style picked after Nothing starts from the numbers the map last had.
        const set = (change, phase = 'commit') => terrain.setSurround(edges.patch(terrain.surroundBase(), change), phase);
        // The panel is drawn again after a step: it stays scrolled where it was (it jumped to the top at every number entered, owner, 2026-11-13).
        const redraw = focus => {
            const top = this.panel.querySelector('.rr-build-panel-body')?.scrollTop || 0;
            this.renderTerrainPanel();
            const body = this.panel.querySelector('.rr-build-panel-body');
            if (body) body.scrollTop = top;
            if (focus) this.panel.querySelector(focus)?.focus({ preventScroll: true });
        };
        const commit = (change, focus) => { set(change); redraw(focus); };
        const keep = () => terrain.setSurround(terrain.surround(), 'commit');
        // A change on another control than the one still gathering closes that one's step first.
        const live = (el, change) => {
            if (this._surroundOwner !== el) { keep(); this._surroundOwner = el; }
            set(change, 'live');
        };
        panel.querySelector('.rr-build-sshow')?.addEventListener('click', () => edges.setVisible(true));
        panel.querySelectorAll('.rr-build-sstyle').forEach(el => el.addEventListener('click', () => commit({ style: el.dataset.style })));
        panel.querySelector('.rr-build-sauto')?.addEventListener('click', () => commit({ distance: null }));
        panel.querySelectorAll('.rr-build-sside').forEach(el => el.addEventListener('change', () => {
            commit({ edges: { [el.dataset.side]: el.value } });
            // The list drawn in its place takes the focus, once the themed list has wrapped it (which moves it, and a moved element loses the focus).
            setTimeout(() => this.panel.querySelector(`.rr-build-sside[data-side="${el.dataset.side}"]`)?.focus({ preventScroll: true }), 0);
        }));
        panel.querySelectorAll('.rr-build-snumber').forEach(el => {
            const field = edges.NUMBERS.find(entry => entry.key === el.dataset.key), step = this.gesture(el, keep);
            // Ctrl+Z and Ctrl+Y in the field are the map's, as on a slider, unless text typed there is still the field's own to undo.
            let typed = false;
            el.addEventListener('input', event => { if (event.isTrusted && event.inputType) typed = true; });
            el.addEventListener('keydown', event => {
                const key = String(event.key || '').toLowerCase();
                if (typed || !(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return;
                event.preventDefault();
                if (key === 'z' && !event.shiftKey) terrain.undo(); else terrain.redo();
                this.renderTerrainPanel();
            });
            el.addEventListener('change', () => {
                typed = false;
                live(el, { [field.key]: el.value });
                // The field shows what was kept: a number held to its range, the default when it was cleared.
                el.value = edges.shown(edges.read(this.currentMap()), field);
                step.soon();
            });
        });
        // The map over or under: picking one is a step, and so is each of its numbers once it is entered.
        const levelOf = side => edges.read(this.currentMap()).levels[side];
        panel.querySelectorAll('.rr-build-lmap').forEach(el => el.addEventListener('change', () => {
            const side = el.dataset.side, was = levelOf(side);
            commit({ levels: { [side]: el.value ? Object.assign({ x: 0, y: 0 }, was, { map: Number(el.value) }) : null } });
            setTimeout(() => this.panel.querySelector(`.rr-build-lmap[data-side="${side}"]`)?.focus({ preventScroll: true }), 0);
        }));
        panel.querySelectorAll('.rr-build-lnum').forEach(el => el.addEventListener('change', () => {
            const side = el.dataset.side, now = levelOf(side);
            if (!now || !/^-?\d+$/.test(el.value.trim())) { if (now) el.value = now[el.dataset.key]; return; }
            commit({ levels: { [side]: Object.assign({}, now, { [el.dataset.key]: Number(el.value) }) } });
            setTimeout(() => this.panel.querySelector(`.rr-build-lnum[data-side="${side}"][data-key="${el.dataset.key}"]`)?.focus({ preventScroll: true }), 0);
        }));
        panel.querySelectorAll('.rr-build-lsky').forEach(el => el.addEventListener('change', () => { const now = levelOf(el.dataset.side); if (now) commit({ levels: { [el.dataset.side]: Object.assign({}, now, { sky: el.checked }) } }); }));
        panel.querySelectorAll('.rr-build-llining').forEach(el => el.addEventListener('change', () => { const now = levelOf(el.dataset.side); if (now) commit({ levels: { [el.dataset.side]: Object.assign({}, now, { lining: el.value }) } }); }));
        // A level's openings: adding one, taking one away and each number entered is a step.
        const openings = (side, change) => { const now = levelOf(side); if (!now) return; const list = now.openings.map(o => Object.assign({}, o)); change(list); commit({ levels: { [side]: Object.assign({}, now, { openings: list }) } }); };
        const sizeFor = side => { const now = levelOf(side); return now ? this.mapSize(now.map) : null; };
        panel.querySelectorAll('.rr-build-lopen-add').forEach(el => el.addEventListener('click', () => {
            const side = el.dataset.side, now = levelOf(side), map = this.currentMap(), at = terrain.cursorTile?.() || { x: Math.floor((map?.width || 2) / 2), y: Math.floor((map?.height || 2) / 2) };
            if (now) commit({ levels: { [side]: edges.withNewOpening(now, at, sizeFor(side)) } });
        }));
        panel.querySelectorAll('.rr-build-lopen-remove').forEach(el => el.addEventListener('click', () => openings(el.dataset.side, list => list.splice(Number(el.dataset.index), 1))));
        panel.querySelectorAll('.rr-build-lopen').forEach(el => el.addEventListener('change', () => {
            const side = el.dataset.side, now = levelOf(side), focus = `.rr-build-lopen[data-side="${side}"][data-index="${el.dataset.index}"][data-key="${el.dataset.key}"]`;
            if (!now || !/^-?\d+$/.test(el.value.trim())) { redraw(focus); return; }
            commit({ levels: { [side]: edges.withOpening(now, Number(el.dataset.index), el.dataset.key, Number(el.value), sizeFor(side)) } }, focus);
        }));
        // Where the first opening comes out in the other map: held inside that map.
        panel.querySelectorAll('.rr-build-lland').forEach(el => el.addEventListener('change', () => {
            const side = el.dataset.side, now = levelOf(side), land = now ? edges.landing(now) : null, focus = `.rr-build-lland[data-side="${side}"][data-key="${el.dataset.key}"]`;
            if (!land || !/^-?\d+$/.test(el.value.trim())) { redraw(focus); return; }
            commit({ levels: { [side]: edges.withLanding(now, Object.assign({}, land, { [el.dataset.key]: Number(el.value) }), sizeFor(side)) } }, focus);
        }));
        // Custom openings: each change is a step; the panel is drawn again (a side or a map changes which numbers show).
        const customsOf = () => (edges.read(this.currentMap()).openings || []).map(o => Object.assign({}, o, o.to ? { to: Object.assign({}, o.to) } : {}));
        const customs = (change, focus) => { const list = customsOf(); if (change(list) === false) return; commit({ openings: list }, focus); };
        const setKey = (o, key, value) => { if (key.startsWith('to.')) { o.to = o.to || { map: this.currentMap()?.id || 0, x: 0, y: 0, side: 'north' }; o.to[key.slice(3)] = value; } else o[key] = value; };
        panel.querySelector('.rr-build-copen-add')?.addEventListener('click', () => customs(list => {
            const map = this.currentMap(), at = terrain.cursorTile?.() || { x: Math.floor((map?.width || 2) / 2), y: Math.floor((map?.height || 2) / 2) };
            let n = list.length + 1;
            while (list.some(o => o.id === 'o' + n)) n++;
            // A door-sized opening in the north wall of the tile under the cursor, leading to the tile two across on this map.
            list.push({ id: 'o' + n, x: at.x, y: at.y, side: 'north', w: 1, h: window.Reactor3D?.Openings?.WALL_TALL || 3.5,
                to: { map: map?.id || 0, x: Math.min((map?.width || 3) - 1, at.x + 2), y: at.y, side: 'north' } });
        }));
        panel.querySelectorAll('.rr-build-copen-remove').forEach(el => el.addEventListener('click', () => customs(list => { list.splice(Number(el.dataset.index), 1); })));
        panel.querySelectorAll('.rr-build-copen').forEach(el => el.addEventListener('change', () => {
            const i = Number(el.dataset.index), key = el.dataset.key, text = el.value.trim(), focus = `.rr-build-copen[data-index="${i}"][data-key="${key}"]`;
            customs(list => {
                const o = list[i];
                if (!o) return false;
                // A height left empty is the ground's (Automatic).
                if (key === 'z' || key === 'to.z') { if (text === '') { if (key === 'z') delete o.z; else if (o.to) delete o.to.z; return; } }
                if (!Number.isFinite(Number(text)) || text === '') { redraw(focus); return false; }
                setKey(o, key, Number(text));
            }, focus);
        }));
        panel.querySelectorAll('.rr-build-copen-side').forEach(el => el.addEventListener('change', () => customs(list => {
            const o = list[Number(el.dataset.index)];
            if (!o) return false;
            const flatSide = side => side === 'floor' || side === 'ceiling', was = flatSide(o.side);
            setKey(o, el.dataset.key, el.value);
            // (From a wall to a floor or a ceiling: a tile long; back to a wall: as tall as a body walks through.)
            if (el.dataset.key === 'side' && was !== flatSide(el.value)) o.h = was ? (window.Reactor3D?.Openings?.WALL_TALL || 3.5) : 1;
        })));
        panel.querySelectorAll('.rr-build-copen-map').forEach(el => el.addEventListener('change', () => customs(list => {
            const o = list[Number(el.dataset.index)];
            if (!o) return false;
            const map = Number(el.value);
            if (!(map > 0)) { delete o.to; return; }
            o.to = Object.assign({ x: 0, y: 0, side: 'north' }, o.to, { map });
        })));
        panel.querySelectorAll('.rr-build-copen-both').forEach(el => el.addEventListener('change', () => customs(list => { const o = list[Number(el.dataset.index)]; if (!o) return false; if (el.checked) delete o.oneWay; else o.oneWay = true; })));
        panel.querySelectorAll('.rr-build-copen-anim').forEach(el => el.addEventListener('change', () => customs(list => { const o = list[Number(el.dataset.index)]; if (!o) return false; const id = Number(el.value); if (id > 0) o.animation = id; else delete o.animation; })));
        panel.querySelectorAll('.rr-build-copen-shape').forEach(el => el.addEventListener('change', () => customs(list => { const o = list[Number(el.dataset.index)]; if (!o) return false; if (el.value && el.value !== 'round') o.shape = el.value; else delete o.shape; })));
        // The sound going through: a sound effect of the project's, as a door's are picked.
        panel.querySelectorAll('.rr-build-copen-sound').forEach(el => el.addEventListener('click', () => {
            const files = this.seFiles(), i = Number(el.dataset.index);
            if (!files || typeof RRAudioPickerModal === 'undefined') return;
            const current = (customsOf()[i] || {}).sound || null;
            RRAudioPickerModal.open({
                title: this._tt('Sound going through'), folderLabel: 'SE', files, selected: current ? current.name : '',
                levels: { volume: current ? current.volume ?? 90 : 90, pitch: current ? current.pitch ?? 100 : 100, pan: 0 }, loopDefault: false, zIndex: 21000,
                onOk: result => customs(list => {
                    const o = list[i]; if (!o) return false;
                    if (result && result.name) o.sound = { name: result.name, volume: result.volume ?? 90, pitch: result.pitch ?? 100 }; else delete o.sound;
                })
            });
        }));
        panel.querySelectorAll('.rr-build-copen-play').forEach(el => el.addEventListener('click', () => { const o = customsOf()[Number(el.dataset.index)]; if (o && o.sound) this.previewSe(o.sound); }));
        panel.querySelectorAll('.rr-build-copen-mute').forEach(el => el.addEventListener('click', () => customs(list => { const o = list[Number(el.dataset.index)]; if (!o || !o.sound) return false; delete o.sound; })));
        panel.querySelectorAll('.rr-build-copen-portal').forEach(el => el.addEventListener('change', () => customs(list => { const o = list[Number(el.dataset.index)]; if (!o) return false; if (el.checked) delete o.plain; else o.plain = true; })));
        // An end placed on a map in the map picker: this end on this map, the other on any map (its map chosen there too).
        panel.querySelectorAll('.rr-build-copen-pick').forEach(el => el.addEventListener('click', () => {
            const i = Number(el.dataset.index), there = el.dataset.end === 'there', o = customsOf()[i];
            if (!o) return;
            const here = this.currentMap(), end = there ? (o.to || null) : o;
            const mapId = there ? (end && end.map > 0 ? end.map : (here?.id || 0)) : (here?.id || 0);
            const controller = window.reactor?.projectController, tt = text => this._tt(text);
            if (!controller || typeof TransferPlayerEditor === 'undefined' || !(mapId > 0)) return;
            new TransferPlayerEditor(controller.databaseManager || window.reactor?.databaseManager, controller).showMapPicker({
                mapId, x: end ? end.x : 0, y: end ? end.y : 0, thisMapOnly: !there,
                title: tt(there ? 'Where the opening comes out' : 'Where the opening is on this map'),
                onConfirm: picked => customs(list => {
                    const now = list[i];
                    if (!now || !Number.isInteger(picked?.x) || !Number.isInteger(picked?.y)) return false;
                    const target = there ? (now.to = Object.assign({ side: 'north' }, now.to, { map: Number(picked.mapId) > 0 ? Number(picked.mapId) : mapId })) : now;
                    target.x = picked.x; target.y = picked.y;
                    // Picked on an edge of its map: the wall of that edge (a corner keeps a wall it is already on).
                    const size = there ? this.mapSize(target.map) : here;
                    const wall = BuildHotbar.edgeWall(target.x, target.y, size, target.side);
                    if (wall) target.side = wall;
                })
            });
        }));
        panel.querySelectorAll('.rr-build-copen-color').forEach(el => el.addEventListener('change', () => customs(list => { const o = list[Number(el.dataset.index)]; if (!o) return false; o.color = el.value; })));
        // The map past a side: picking one is a step; its shift gathers like the numbers.
        const neighborOf = side => edges.read(this.currentMap()).neighbors[side];
        panel.querySelectorAll('.rr-build-nmap').forEach(el => el.addEventListener('change', () => {
            const side = el.dataset.side, was = neighborOf(side);
            commit({ neighbors: { [side]: el.value ? { map: Number(el.value), shift: was ? was.shift : 0 } : null } });
            if (el.value) window.RRAchievements?.earn('JOIN_MAPS');
            setTimeout(() => this.panel.querySelector(`.rr-build-nmap[data-side="${side}"]`)?.focus({ preventScroll: true }), 0);
        }));
        panel.querySelectorAll('.rr-build-nshift').forEach(el => {
            const step = this.gesture(el, keep), side = el.dataset.side;
            const slide = () => {
                const now = neighborOf(side);
                if (!now) return false;
                live(el, { neighbors: { [side]: { map: now.map, shift: el.value } } });
                step.soon();
                return true;
            };
            // The neighbor slides in the view as the number is typed or stepped: a whole number so far is its shift.
            let typed = false;
            el.addEventListener('input', event => {
                if (event.isTrusted && event.inputType) typed = true;
                if (/^-?\d+$/.test(el.value.trim())) slide();
            });
            // Ctrl+Z and Ctrl+Y in the field are the map's, as on the numbers, unless text typed there is still the field's own to undo.
            el.addEventListener('keydown', event => {
                const key = String(event.key || '').toLowerCase();
                if (typed || !(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return;
                event.preventDefault();
                if (key === 'z' && !event.shiftKey) terrain.undo(); else terrain.redo();
                this.renderTerrainPanel();
            });
            el.addEventListener('change', () => {
                typed = false;
                // The field shows what was kept: a whole number, held to its range.
                if (slide()) el.value = (neighborOf(side) || { shift: 0 }).shift;
            });
        });
        // The sliders: the land follows as they move.
        const slider = (cls, key, show) => {
            const el = panel.querySelector('.' + cls);
            this.gestureRange(el, value => { live(el, { [key]: value }); show(value); }, keep);
        };
        slider('rr-build-sdistance', 'distance', value => {
            const shown = panel.querySelector('.rr-build-sdistance-value');
            shown.textContent = value; shown.hidden = false;
            panel.querySelector('.rr-build-sauto')?.setAttribute('aria-pressed', 'false');
            const reach = panel.querySelector('.rr-build-sreach');
            if (reach) reach.hidden = !(value > Number(reach.dataset.shown));
        });
        slider('rr-build-srough', 'rough', value => { panel.querySelector('.rr-build-srough-value').textContent = Math.round(value * 100) + '%'; });
    }

    /** The Foliage group's Eraser: every plant under the brush goes, grass to bushes. The brush's size, and undo and redo. */
    renderFoliageEraser() {
        const panel = this.panel, terrain = this.terrain(), t = key => this._t(key);
        if (!panel || !terrain) return;
        const body = `<div class="rr-build-note rr-build-wrap rr-build-lead">${this._tt('Erase every plant under the brush.')}</div>`
            + `<div class="lit-section rr-build-section"><div class="lit-section-header">${t('terrain.brush')}</div><div class="lit-section-body">`
            + `<label class="rr-build-range"><span>${t('terrain.radius')}</span><input type="range" class="rr-build-fradius" min="1" max="12" step="0.5" value="${terrain.radius}" data-no-stepper><b class="rr-build-fradius-value">${terrain.radius}</b></label></div></div>`;
        const iconButton = (cls, icon, key) => `<button type="button" class="rr-btn-secondary rr-build-icon-btn ${cls}" title="${t(key)}" aria-label="${t(key)}">${this.icon(icon, 16)}</button>`;
        this.setPanel('ferase', this.label('ferase'), body, `${iconButton('rr-build-tundo', 'undo', 'terrain.undo')}${iconButton('rr-build-tredo', 'redo', 'terrain.redo')}`);
        panel.querySelector('.rr-build-fradius')?.addEventListener('input', event => {
            terrain.radius = Number(event.target.value);
            const shown = panel.querySelector('.rr-build-fradius-value');
            if (shown) shown.textContent = event.target.value;
        });
        panel.querySelector('.rr-build-tundo')?.addEventListener('click', () => { terrain.undo(); this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-tredo')?.addEventListener('click', () => { terrain.redo(); this.renderFoliagePanel(); });
    }

    /**
     * The Foliage group's panel: what a click does (paint, recolor what already grows, pick a look from the map,
     * erase), the color in hand with quick colors (for what is painted next only), the brush, the plant's shape
     * (height, thickness, lean, variety; a bush's size and how tall it stands), and under Whole map a palette over
     * every plant already planted and the map's wind. Undo and redo along the foot.
     */
    renderFoliagePanel() {
        const panel = this.panel, terrain = this.terrain();
        if (!panel || !terrain) return;
        const slot = this.activeSlot(), t = key => this._t(key), tt = text => this._tt(text), bush = slot === 'bush';
        if (slot === 'ferase') { this.renderFoliageEraser(); return; }
        const section = (title, body, meta) => `<div class="lit-section rr-build-section"><div class="lit-section-header">${title}${meta ? `<span class="lit-section-meta">${meta}</span>` : ''}</div><div class="lit-section-body">${body}</div></div>`;
        const fold = (key, title, inner) => `<details class="lit-section rr-build-section rr-build-more" data-more="${key}"${this.moreOpen(key) ? ' open' : ''}><summary class="lit-section-header">${title}</summary><div class="lit-section-body">${inner}</div></details>`;
        const range = (cls, label, value, min, max, step, shown) => `<label class="rr-build-range"><span>${label}</span><input type="range" class="${cls}" min="${min}" max="${max}" step="${step}" value="${value}" data-no-stepper><b class="${cls}-value">${shown}</b></label>`;
        const swatch = (cls, value) => typeof RRColorPopup !== 'undefined' ? RRColorPopup.swatch(cls, value) : `<input type="color" class="${cls}" value="${value}">`;
        const chip = (cls, data, label, on) => `<button type="button" class="rr-build-chip ${cls}" data-value="${data}" aria-pressed="${on}"><span>${label}</span></button>`;
        const note = text => `<div class="rr-build-note rr-build-wrap">${text}</div>`;
        const pct = v => Math.round(v * 100) + '%';
        const map = this.currentMap(), wind = map && typeof RRMapFoliage !== 'undefined' ? RRMapFoliage.wind(map) : { dir: 30, strength: 0.6, gust: 1 };
        const action = terrain.foliageAction || 'paint';
        const ACTION_HINT = {
            paint: bush ? t('foliage.hint.bush') : t('foliage.hint.paint'),
            recolor: bush ? tt('Drag over bushes to give them the colors in hand.') : tt('Drag over plants already growing to give them the look in hand. Nothing new grows.'),
            pick: bush ? tt('Click a bush to take its colors and size into hand.') : tt('Click plants on the map to take their look into hand, to paint more like them.'),
            erase: bush ? tt('Drag to take away the bushes under the brush.') : tt('Drag to thin out or take away this kind under the brush.')
        };
        // Warn when the map's base ground is marked bare ("Nothing grows here") and this plant won't grow on bare ground.
        const bareTypes = (terrain.groundTypes?.() || []).map((gt, idx) => ({ gt, idx })).filter(({ gt }) => gt && gt.bare && gt.biome);
        const onBareOk = typeof Reactor3D !== 'undefined' && Array.isArray(Reactor3D.FOLIAGE_ON_BARE) && Reactor3D.FOLIAGE_ON_BARE.includes(slot);
        const bareWarn = !onBareOk && bareTypes.length
            ? `<div class="rr-build-note rr-build-wrap rr-build-gnofloor">${tt('Base ground ({name}) has "Nothing grows here" enabled.').replace('{name}', bareTypes[0].gt.name || bareTypes[0].gt.material)}</div>`
                + `<div class="rr-build-actions"><button type="button" class="rr-btn-secondary rr-build-fallowbare" data-index="${bareTypes[0].idx}">${tt('Allow plants on {name}').replace('{name}', bareTypes[0].gt.name || bareTypes[0].gt.material)}</button></div>`
            : '';
        let body = bareWarn + `<div class="rr-build-finishes rr-build-factions">${[['paint', t('foliage.paint')], ['recolor', tt('Recolor')], ['pick', tt('Pick')], ['erase', t('foliage.erase')]].map(([value, label]) => chip('rr-build-fmode', value, label, action === value)).join('')}</div>`
            + `<div class="rr-build-note rr-build-wrap rr-build-lead">${ACTION_HINT[action]}</div>`;
        // Quick colors: a palette's colors for this kind alone, as a chip with its colors on it.
        const paletteNames = { meadow: 'Meadow', autumn: 'Autumn', dry: 'Dry', snow: 'Snow-dusted', violet: 'Alien violet', teal: 'Alien teal', crimson: 'Alien crimson', glow: 'Glowing' };
        const dots = colours => colours.filter(Boolean).slice(0, 3).map(c => `<i class="rr-build-gdot" style="background:${c}"></i>`).join('');
        const quick = Object.keys(TerrainManager.FOLIAGE_PALETTES).map(key => {
            const look = TerrainManager.paletteLook(key, slot);
            if (!look) return '';
            const on = bush ? (terrain.bushColour === look.colour && (terrain.bushBloom || '') === look.bloom)
                : ['colour', 'tip'].every(k => (terrain.foliageLook[slot] || {})[k] === look[k]);
            return `<button type="button" class="rr-build-chip rr-build-fquick" data-value="${key}" aria-pressed="${on}">${dots(bush ? [look.colour, look.bloom] : [look.colour, look.tip])}<span>${tt(paletteNames[key])}</span></button>`;
        }).join('');
        let colourCard, shapeCard;
        if (bush) {
            const leaves = terrain.bushColour || ((typeof Reactor3D !== 'undefined' && Reactor3D.BUSH_LOOK && Reactor3D.BUSH_LOOK.colour) || '#3f6b2b');
            colourCard = `<div class="rr-build-range"><span>${t('foliage.leaves')}</span>${swatch('rr-build-fleaves', leaves)}</div>`
                + `<div class="rr-build-range"><span>${t('foliage.blossom')}</span>${swatch('rr-build-fbloom', terrain.bushBloom || '#f2c4d8')}${chip('rr-build-fbloomnone', '', t('foliage.none'), !terrain.bushBloom)}</div>`;
            shapeCard = range('rr-build-fbushsize', t('foliage.bushSize'), terrain.bushSize, 0.5, 8, 0.1, terrain.bushSize)
                + range('rr-build-fbushtall', tt('Tall or squat'), terrain.bushTall || 1, 0.5, 2.5, 0.05, pct(terrain.bushTall || 1))
                + `<label class="rr-build-check"><input type="checkbox" class="rr-build-fvary"${terrain.bushVary ? ' checked' : ''}> ${t('foliage.vary')}</label>`;
        } else {
            const own = terrain.foliageLookOf(slot), held = terrain.foliageLook[slot] || {};
            const headed = slot === 'flowers' || slot === 'bulbs', mixed = !headed && typeof RRMapFoliage !== 'undefined' && (RRMapFoliage.MIXED_KINDS || []).includes(slot);
            const list = (headed || mixed) ? (held.colours || null) : null;
            const listRow = label => `<div class="rr-build-range rr-build-fpetal-row"><span>${label}</span><span class="rr-build-fpetal-list">${(list || []).map((c, i) => swatch('rr-build-fpetal rr-build-fpetal-' + i, c)).join('')}`
                + `<button type="button" class="rr-btn-secondary rr-build-icon-btn rr-build-fpetaladd" title="${tt('Add a color')}" aria-label="${tt('Add a color')}">+</button>`
                + (list && list.length ? `<button type="button" class="rr-btn-secondary rr-build-icon-btn rr-build-fpetaldel" title="${tt('Remove the last color')}" aria-label="${tt('Remove the last color')}">&minus;</button>` : '')
                + `</span></div>`;
            colourCard = `<div class="rr-build-range"><span>${t('foliage.colour')}</span>${swatch('rr-build-fcolour', own.colour)}</div>`
                + `<div class="rr-build-range"><span>${t('foliage.tip')}</span>${swatch('rr-build-ftip', own.tip)}</div>`
                + range('rr-build-fglow', tt('Glow'), own.glow || 0, 0, 1, 0.05, pct(own.glow || 0))
                + (headed ? listRow(t('foliage.petals')) + `<div class="rr-build-finishes">${chip('rr-build-fmixed', '', t('foliage.mixed'), !list)}</div>` : '')
                // Crystals: one color, or each shard one of several.
                + (mixed ? `<div class="rr-build-finishes rr-build-pair">${chip('rr-build-fone', '', tt('One color'), !list)}${chip('rr-build-fmany', '', tt('Mixed colors'), !!list)}</div>` + (list ? listRow(tt('Shards')) : '') : '');
            shapeCard = range('rr-build-fheight', t('foliage.height'), own.height, 0.1, 12, 0.05, own.height)
                + range('rr-build-fwidth', tt('Thickness'), own.width, 0.2, 5, 0.05, pct(own.width))
                + range('rr-build-flean', tt('Lean'), own.lean, 0, 3, 0.05, pct(own.lean))
                + range('rr-build-fvaryk', tt('Variety'), own.vary, 0, 1, 0.05, pct(own.vary));
        }
        const heldLook = terrain.foliageLook[slot] || {};
        const naturalOn = bush ? !terrain.bushColour && !terrain.bushBloom : !heldLook.colour && !heldLook.tip && !heldLook.glow && !heldLook.colours;
        colourCard += `<div class="rr-build-note rr-build-wrap">${tt('Quick colors')}</div><div class="rr-build-finishes rr-build-pair">${quick}${chip('rr-build-fnatural', '', t('foliage.natural'), naturalOn)}</div>`
            + note(tt('For what you paint next; plants already on the map keep theirs. Recolor brushes it onto them.'));
        const brush = range('rr-build-fradius', t('terrain.radius'), terrain.radius, 1, 12, 0.5, terrain.radius)
            + (bush ? '' : range('rr-build-fstrength', t('terrain.strength'), terrain.strength, 0.05, 1, 0.05, terrain.strength)
                + range('rr-build-flevel', t('foliage.density'), terrain.foliageLevel, 1, 9, 1, terrain.foliageLevel));
        const palettes = note(tt('Recolors every plant already on the map, and what you paint next.'))
            + `<div class="rr-build-finishes rr-build-pair">${Object.keys(TerrainManager.FOLIAGE_PALETTES).map(key => `<button type="button" class="rr-build-chip rr-build-fpalette" data-value="${key}"><i class="rr-build-gdot" style="background:${TerrainManager.FOLIAGE_PALETTES[key].grass[1]}"></i><span>${tt(paletteNames[key])}</span></button>`).join('')}</div>`;
        const windRows = range('rr-build-fwinddir', t('foliage.windDir'), wind.dir, 0, 359, 1, Math.round(wind.dir) + '°')
            + range('rr-build-fwindstr', t('foliage.windStrength'), wind.strength, 0, 2, 0.05, pct(wind.strength))
            + range('rr-build-fwindgust', tt('Wind Gust'), wind.gust, 0, 2, 0.05, pct(wind.gust));
        body += section(tt('Color'), colourCard, naturalOn ? t('foliage.natural') : '')
            + section(tt('Shape'), shapeCard)
            + section(t('terrain.brush'), brush)
            + fold('foliage-map', tt('Whole map'), `<div class="rr-build-note rr-build-wrap"><b>${tt('Recolor everything')}</b></div>` + palettes + `<div class="rr-build-note rr-build-wrap"><b>${t('foliage.wind')}</b></div>` + windRows);
        const iconButton = (cls, icon, key) => `<button type="button" class="rr-btn-secondary rr-build-icon-btn ${cls}" title="${t(key)}" aria-label="${t(key)}">${this.icon(icon, 16)}</button>`;
        this.setPanel(slot, this.label(slot), body, `${iconButton('rr-build-tundo', 'undo', 'terrain.undo')}${iconButton('rr-build-tredo', 'redo', 'terrain.redo')}`);
        const bindRange = (cls, apply, show) => panel.querySelector('.' + cls)?.addEventListener('input', event => {
            apply(Number(event.target.value));
            const label = panel.querySelector('.' + cls + '-value');
            if (label) label.textContent = show(Number(event.target.value));
        });
        // A change to the look in hand: no quick color or Natural is pressed any more.
        const unpress = () => panel.querySelectorAll('.rr-build-fquick, .rr-build-fnatural').forEach(el => el.setAttribute('aria-pressed', 'false'));
        const setLook = patch => { terrain.foliageLook[slot] = Object.assign({}, terrain.foliageLook[slot] || {}, patch); unpress(); };
        panel.querySelectorAll('.rr-build-fmode').forEach(el => el.addEventListener('click', () => { terrain.foliageAction = el.dataset.value; this.renderFoliagePanel(); }));
        bindRange('rr-build-fradius', v => { terrain.radius = v; }, v => v);
        bindRange('rr-build-fstrength', v => { terrain.strength = v; }, v => v);
        bindRange('rr-build-flevel', v => { terrain.foliageLevel = v; }, v => v);
        bindRange('rr-build-fbushsize', v => { terrain.bushSize = v; }, v => v);
        bindRange('rr-build-fbushtall', v => { terrain.bushTall = v; }, pct);
        bindRange('rr-build-fheight', v => setLook({ height: v }), v => v);
        bindRange('rr-build-fwidth', v => setLook({ width: v }), pct);
        bindRange('rr-build-flean', v => setLook({ lean: v }), pct);
        bindRange('rr-build-fvaryk', v => setLook({ vary: v }), pct);
        bindRange('rr-build-fglow', v => setLook({ glow: v }), pct);
        panel.querySelector('.rr-build-fvary')?.addEventListener('change', event => { terrain.bushVary = event.target.checked; });
        const colour = (cls, apply) => {
            const el = panel.querySelector('.' + cls);
            if (!el) return;
            if (el.tagName === 'BUTTON' && typeof RRColorPopup !== 'undefined') RRColorPopup.bind(el, hex => apply(hex));
            else el.addEventListener('input', event => apply(event.target.value));
        };
        colour('rr-build-fcolour', hex => setLook({ colour: hex }));
        colour('rr-build-ftip', hex => setLook({ tip: hex }));
        // A list of colors (petals, globes or shards): each its own swatch, one added or the last taken away.
        const colourList = () => ((terrain.foliageLook[slot] && terrain.foliageLook[slot].colours) || []).slice();
        const dropList = () => { if (terrain.foliageLook[slot]) delete terrain.foliageLook[slot].colours; };
        colourList().forEach((_, i) => colour('rr-build-fpetal-' + i, hex => { const list = colourList(); list[i] = hex; setLook({ colours: list }); }));
        const SPARE = ['#f4d54a', '#ffffff', '#e86a8c', '#8f7fe8', '#ff9a4a'];
        panel.querySelector('.rr-build-fpetaladd')?.addEventListener('click', () => { const list = colourList(); list.push(SPARE[list.length % SPARE.length]); setLook({ colours: list.slice(0, 8) }); this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-fpetaldel')?.addEventListener('click', () => { const list = colourList(); list.pop(); if (list.length) setLook({ colours: list }); else dropList(); this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-fmixed')?.addEventListener('click', () => { dropList(); this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-fone')?.addEventListener('click', () => { dropList(); this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-fmany')?.addEventListener('click', () => {
            if (!colourList().length) { const own = terrain.foliageLookOf(slot); setLook({ colours: [own.tip, own.colour, '#7ae6ff'] }); }
            this.renderFoliagePanel();
        });
        panel.querySelectorAll('.rr-build-fquick').forEach(el => el.addEventListener('click', () => { terrain.takePaletteLook(el.dataset.value, slot); this.renderFoliagePanel(); }));
        panel.querySelectorAll('.rr-build-fpalette').forEach(el => el.addEventListener('click', () => { terrain.applyFoliagePalette(el.dataset.value); this.renderFoliagePanel(); }));
        colour('rr-build-fleaves', hex => { terrain.bushColour = hex; unpress(); });
        colour('rr-build-fbloom', hex => { terrain.bushBloom = hex; unpress(); panel.querySelector('.rr-build-fbloomnone')?.setAttribute('aria-pressed', 'false'); });
        panel.querySelector('.rr-build-fbloomnone')?.addEventListener('click', () => { terrain.bushBloom = ''; this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-fallowbare')?.addEventListener('click', event => {
            const idx = Number(event.currentTarget.dataset.index);
            const prev = terrain.groundType;
            terrain.groundType = idx;
            terrain.editGroundType?.({ bare: false }, 'commit');
            terrain.groundType = prev;
            this.renderFoliagePanel();
        });
        panel.querySelector('.rr-build-fnatural')?.addEventListener('click', () => {
            if (bush) { terrain.bushColour = ''; terrain.bushBloom = ''; }
            else if (terrain.foliageLook[slot]) {
                // Only clear color keys so Shape sliders (Height, Thickness, Lean, Variety) are preserved!
                for (const k of ['colour', 'tip', 'glow', 'colours']) delete terrain.foliageLook[slot][k];
                if (!Object.keys(terrain.foliageLook[slot]).length) delete terrain.foliageLook[slot];
            }
            this.renderFoliagePanel();
        });
        // The wind is the map's: kept as one step when a slider lets go (re-sync sliders if rejected).
        const windRange = (cls, key, show) => {
            bindRange(cls, () => {}, show);
            panel.querySelector('.' + cls)?.addEventListener('change', event => {
                if (!terrain.setWind?.({ [key]: Number(event.target.value) })) this.renderFoliagePanel();
            });
        };
        windRange('rr-build-fwinddir', 'dir', v => Math.round(v) + '°');
        windRange('rr-build-fwindstr', 'strength', pct);
        windRange('rr-build-fwindgust', 'gust', pct);
        panel.querySelector('.rr-build-tundo')?.addEventListener('click', () => { terrain.undo(); this.renderFoliagePanel(); });
        panel.querySelector('.rr-build-tredo')?.addEventListener('click', () => { terrain.redo(); this.renderFoliagePanel(); });
    }

    /**
     * A plan's picture when it has none saved beside it: its pieces drawn from above at an angle. Never written to
     * the project: kept while the editor runs, and in the editor's own data folder by the plan file's size and date,
     * so a big plan (the Demo's Manor takes a third of a second) is drawn once, not each time the slot opens. Drawn
     * one a frame, so the bar keeps moving while they come. '' until drawn; the tile takes it when it is.
     */
    planPicture(entry) {
        const key = entry.file + ':' + JSON.stringify(entry.plan && entry.plan.size);
        const pictures = this._planPictures || (this._planPictures = new Map());
        if (pictures.has(key)) return pictures.get(key) || '';
        const kept = this.keptPlanPicture(entry);
        if (kept?.url) { pictures.set(key, kept.url); return kept.url; }
        pictures.set(key, '');
        (this._planQueue || (this._planQueue = [])).push({ key, entry, file: kept?.file || '' });
        this.drawPlanQueue();
        return '';
    }

    /** Where a drawn plan's picture is kept ({ file }) and, when it is there already, its address ({ file, url }). */
    keptPlanPicture(entry) {
        try {
            if (typeof nw === 'undefined' || !nw.App?.dataPath || typeof require !== 'function' || typeof RRAssetFiles === 'undefined') return null;
            const fs = require('fs'), path = require('path'), crypto = require('crypto');
            const source = path.join(this.manager().projectPath(), '3d', 'Structures', entry.file);
            const stat = fs.statSync(source);
            const name = crypto.createHash('sha1').update([source, stat.size, stat.mtimeMs].join('|')).digest('hex') + '.png';
            const file = path.join(nw.App.dataPath, 'plan-pictures', name);
            return fs.existsSync(file) ? { file, url: RRAssetFiles.toUrl(file) } : { file };
        } catch (error) { return null; }
    }

    /** The queued plan pictures, one a frame: each shown on its tile and kept for next time. */
    drawPlanQueue() {
        if (this._planFrame || !this._planQueue?.length) return;
        const next = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : callback => setTimeout(callback, 16);
        this._planFrame = next(() => {
            this._planFrame = null;
            const job = this._planQueue.shift();
            if (!job) return;
            const url = this.drawPlan(job.entry.plan);
            if (url) {
                this._planPictures?.set(job.key, url);
                const face = this.panel?.querySelector(`.rr-build-plan-tile[data-value="${CSS.escape(job.entry.file)}"] .rr-build-plan-face`);
                if (face) { face.classList.remove('is-plain'); face.innerHTML = ''; face.style.backgroundImage = `url('${url}')`; }
                if (job.file) {
                    const fs = require('fs'), path = require('path');
                    fs.promises.mkdir(path.dirname(job.file), { recursive: true })
                        .then(() => fs.promises.writeFile(job.file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')))
                        .catch(error => console.warn('A plan\'s picture could not be kept.', error));
                }
            }
            this.drawPlanQueue();
        });
    }

    /** A plan drawn into a small picture (a data URL), or '' when it cannot be. One renderer, let go a moment after the last picture. */
    drawPlan(plan) {
        const manager = this.manager();
        if (typeof THREE === 'undefined' || !manager?.ghostGeometryFor || !plan) return '';
        let geometry = null, material = null;
        try {
            geometry = manager.ghostGeometryFor(plan, 0, 1);
            if (!geometry || !geometry.attributes?.position?.count) return '';
            if (!this._planStage) {
                const canvas = document.createElement('canvas');
                const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
                renderer.setClearColor(0x000000, 0);
                renderer.setSize(192, 144, false);
                const scene = new THREE.Scene();
                scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 1.2));
                const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(2, 3, 1.5); scene.add(sun);
                this._planStage = { renderer, scene, camera: new THREE.PerspectiveCamera(32, 192 / 144, 0.1, 2000) };
            }
            clearTimeout(this._planStageTimer);
            this._planStageTimer = setTimeout(() => { const stage = this._planStage; this._planStage = null; if (stage) { stage.renderer.dispose(); stage.renderer.forceContextLoss?.(); } }, 4000);
            const { renderer, scene, camera } = this._planStage;
            material = new THREE.MeshLambertMaterial({ color: 0xd9cfbd, vertexColors: !!geometry.attributes.color });
            const mesh = new THREE.Mesh(geometry, material);
            scene.add(mesh);
            geometry.computeBoundingBox();
            const box = geometry.boundingBox, centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
            const reach = Math.max(size.x, size.y * 1.4, size.z) * 1.35 + 2;
            camera.position.copy(centre).add(new THREE.Vector3(0.75, 0.85, 1.1).normalize().multiplyScalar(reach / Math.tan(16 * Math.PI / 180) * 0.5));
            camera.lookAt(centre);
            camera.near = 0.1; camera.far = reach * 20; camera.updateProjectionMatrix();
            renderer.render(scene, camera);
            scene.remove(mesh);
            return renderer.domElement.toDataURL('image/png');
        } catch (error) {
            return '';
        } finally {
            geometry?.dispose?.(); material?.dispose?.();
        }
    }

    /**
     * The project's materials as a grid under `anchor` (RRMaterialPopup), with a last tile that adds a picture of
     * the author's own from the computer to img/materials: picked as soon as it is in.
     */
    openMaterials(anchor, options = {}) {
        if (typeof RRMaterialPopup === 'undefined') return null;
        const resources = window.reactor?.resourceManager;
        const onAdd = resources?.importMaterialPicture ? async () => {
            try {
                const name = await resources.importMaterialPicture();
                if (name) this.manager()?.materials?.(true);
                return name;
            } catch (error) {
                this.flash(String(error && error.message || error));
                return null;
            }
        } : null;
        return RRMaterialPopup.open(anchor, Object.assign({
            onAdd, addLabel: this._tt('Your own picture…'),
            tilesets: this.tileSheets(),
            labels: { materials: this._tt('Materials'), tileset: this._tt('Tileset'), tilesetNote: this._tt('A tile of the map\'s tileset, repeated across the piece.') }
        }, options));
    }

    /** The map's tileset sheets the 3D view has loaded, A1 to E, for the material grid's Tileset tab. */
    tileSheets() {
        const view = window.reactor?.mapEditor3D, tileset = view?.currentTileset?.();
        const slots = ['A1', 'A2', 'A3', 'A4', 'A5', 'B', 'C', 'D', 'E'];
        if (!tileset || !Array.isArray(tileset.tilesetNames) || !view.sheetImages) return [];
        return tileset.tilesetNames.map((sheet, index) => {
            const loaded = sheet ? view.sheetImages[sheet] : null;
            return loaded && loaded.image ? { slot: slots[index], sheet, url: loaded.image.src, width: loaded.width, height: loaded.height } : null;
        }).filter(Boolean);
    }

    /** Ground pictures a map could take as its floor (img/parallaxes, excluding walls/ceilings/skies/cores; cave floors first when `preferCave`). */
    groundFloors(preferCave = !!this.terrain?.()?.solidRock?.()) {
        try {
            const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
            if (!project?.path || typeof require !== 'function') return [];
            const fs = require('fs'), path = require('path'), dir = path.join(project.path, 'img', 'parallaxes');
            const names = fs.readdirSync(dir).filter(file => /\.(png|png_|jpg|webp|jxl)$/i.test(file)).map(file => file.replace(/\.[^.]+$/, ''));
            const nonFloor = /walls?|ceiling|sky|core|backdrop|horizon|clouds?|stars?/i;
            const floorsOnly = names.filter(name => !nonFloor.test(name) && (name.startsWith('!') || /grass|ground|floor|cave|dirt|rock|sand|snow|stone|road/i.test(name)));
            const rank = name => {
                if (preferCave && /cave/i.test(name)) return 0;
                if (preferCave && /rock|dirt|stone|floor/i.test(name)) return 1;
                return (/grass/i.test(name) ? 0 : /floor|ground/i.test(name) ? 1 : 2) + (name.startsWith('!') ? 0 : 1);
            };
            return floorsOnly.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
        } catch (error) { return []; }
    }

    /** The status line a Terrain panel shows: the ground's and its water's; on Beyond the Border, only that the map is not 3D. */
    terrainStatus(text) { return this.activeSlot() === 'surround' && this.is3D() ? '' : (text || ''); }

    /** The Terrain panel's line about the ground and its water, kept in step without redrawing the panel. */
    refreshTerrainStatus(text) {
        const line = this.visible && this.group() === 'terrain' ? this.panel?.querySelector('.rr-build-tstatus') : null;
        if (!line) return;
        // The Ground panel's Steep Ground card follows the ground gaining or losing its slopes (an undo from the keyboard).
        const terrain = this.terrain();
        if (terrain?.hasSlopes && this.activeSlot() === 'ground' && !!this.panel.querySelector('.rr-build-steep-flat') === terrain.hasSlopes()) { this.renderTerrainPanel(); return; }
        const shown = this.terrainStatus(text);
        line.textContent = shown;
        line.hidden = !shown;
    }

    /** The manager changed: the bar and the panel follow. */
    sync() {
        if (!this.visible || !this.root) return;
        if (this.tool() !== 'build') {
            // Terrain and Models: redraw when the slot in hand or the models on offer change.
            const shown = this.root.querySelector('.rr-build-slot[aria-pressed="true"]')?.dataset.slot;
            const groupShown = this.root.querySelector('.rr-build-group[aria-checked="true"]')?.dataset.group;
            if (shown !== this.activeSlot() || groupShown !== this.group() || this._slotsKey !== this.slots().join('|')) this.render();
            return;
        }
        const active = this.activeSlot();
        const wasActive = this.root.querySelector('.rr-build-slot[aria-pressed="true"]')?.dataset.slot;
        // A rock taken up or put down turns the bar to Terrain or back.
        if (wasActive !== active || this.root.querySelector('.rr-build-group[aria-checked="true"]')?.dataset.group !== this.group()) { this.render(); return; }
        const manager = this.manager();
        const level = this.root.querySelector('.rr-build-level-now');
        if (level) level.textContent = String(manager.level);
        const panelLevel = this.panel.querySelector('.rr-build-level-value');
        if (panelLevel && panelLevel !== document.activeElement) panelLevel.value = String(manager.level);
        // Never tear down the panel DOM mid-typing or while dragging an open color picker popup.
        if (document.activeElement && this.panel.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
        if (typeof RRColorPopup !== 'undefined' && RRColorPopup.isOpen?.()) return;
        const piece = manager.selectedPiece?.();
        // A flight's steps and a ladder's size are its other pieces (an undo can change them under the same foot).
        const flight = piece && piece.kind === 'stair' ? manager.stairFlight?.(piece) : piece && piece.kind === 'ladder' ? manager.ladderFlight?.(piece) : null;
        const shape = JSON.stringify([manager.selected, manager.selectedIds, manager.selectedGroup, manager.mode, manager.kind, manager.level, manager.material, manager.rot, manager.gizmoMode, manager.isShape?.(manager.kind) ? manager.sizeFor?.(manager.kind) : null, piece && piece.kind, piece && piece.material, piece && piece.rot, flight && [flight.steps, flight.width, flight.height]]);
        const key = shape + JSON.stringify(piece || null);
        if (key === this._panelKey) return;
        // The same piece moved, turned or sized (a handle drag): the numbers follow in place.
        // Rebuilding the whole panel on every pointer move made the drag stutter.
        if (shape === this._panelShape && piece && this.refreshPanelValues(piece)) { this._panelKey = key; return; }
        this._panelKey = key; this._panelShape = shape;
        this.renderPanel();
    }

    /** Put a placed shape's place, turns and size into the panel's fields; false when the panel has none to take them. */
    refreshPanelValues(piece) {
        const panel = this.panel;
        if (!panel || !panel.querySelector('.rr-build-pos, .rr-build-size')) return false;
        const round = n => Math.round(n * 100) / 100;
        const values = {
            'rr-build-pos': { x: round(piece.x + 0.5 + (piece.offset ? piece.offset[0] || 0 : 0)), y: round(piece.y + 0.5 + (piece.offset ? piece.offset[1] || 0 : 0)), z: piece.z },
            'rr-build-turn': { angle: (((piece.angle || 0) + (piece.rot || 0) * 90) % 360 + 360) % 360, tilt: piece.tilt || 0, roll: piece.roll || 0 },
            'rr-build-size': { 0: (piece.size || [])[0], 1: (piece.size || [])[1], 2: (piece.size || [])[2] }
        };
        for (const [cls, byKey] of Object.entries(values)) {
            for (const input of panel.querySelectorAll(`input.${cls}, input.rr-build-slider[data-for="${cls}"]`)) {
                const value = byKey[input.dataset.key];
                if (value === undefined || input === document.activeElement) continue;
                if (input.type === 'range') { if (value > Number(input.max)) input.max = Math.ceil(value); if (value < Number(input.min)) input.min = Math.floor(value); }
                input.value = value;
            }
        }
        return true;
    }

    /**
     * Save the selection as a structure: a name, an optional note, what comes with it (people,
     * and whether the selection itself becomes one building), a picture of it from the view.
     */
    openSaveStructureDialog() {
        const manager = this.manager();
        if (!manager || manager.selectionIds().length < 1 || document.getElementById('rr-save-structure-dialog')) return;
        const result = manager.captureSelection({ name: 'Structure' });
        if (!result) return;
        const tt = (text, params) => { let value = this._tt(text); for (const [k, v] of Object.entries(params || {})) value = value.split(`{${k}}`).join(String(v)); return value; };
        const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const map = this.currentMap(), E = manager.elevation();
        // A picture of it from the view: the box it covers, from its lowest ground to its top.
        let low = Infinity;
        for (const piece of manager.selectionPieces()) low = Math.min(low, typeof Reactor3D !== 'undefined' && Reactor3D.pieceBaseAt ? Reactor3D.pieceBaseAt(map, piece.x, piece.y) : 0);
        if (!Number.isFinite(low)) low = 0;
        const thumb = window.reactor?.mapEditor3D?.snapshotBox?.(Object.assign({}, result.box, { low, high: low + result.plan.height * result.plan.storey })) || '';
        const counts = result.counts;
        const parts = [];
        if (counts.pieces) parts.push(tt('{count} pieces', { count: counts.pieces }));
        if (counts.lights) parts.push(tt('{count} lights', { count: counts.lights }));
        if (counts.props) parts.push(tt('{count} models', { count: counts.props }));
        if (counts.surfaces) parts.push(tt('{count} screens', { count: counts.surfaces }));
        if (counts.water) parts.push(tt('{count} water areas', { count: counts.water }));
        const people = manager.eventsInSelection();
        const record = (() => { const groups = new Set(manager.selectionPieces().map(p => p.group).filter(Boolean)); return groups.size === 1 && E && map ? E.structureOf(map, [...groups][0]) : null; })();
        const suggested = record ? String(record.plan || '').replace(/\.json$/i, '') + ' 2' : tt('New structure');
        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay';
        overlay.id = 'rr-save-structure-dialog';
        overlay.innerHTML = `<div class="rr-modal rr-save-structure" role="dialog" aria-modal="true" aria-labelledby="rr-save-structure-title">
            <div class="rr-modal-header"><div class="rr-modal-title" id="rr-save-structure-title">${escape(tt('Save as structure'))}</div><button type="button" class="rr-modal-close" aria-label="${escape(tt('Close'))}">×</button></div>
            <div class="rr-modal-body">
                <div class="rr-save-structure-top">
                    ${thumb ? `<img class="rr-save-structure-thumb" src="${thumb}" alt="">` : ''}
                    <div class="rr-save-structure-what">${escape(parts.join(' · '))}<div class="rr-build-note rr-build-wrap">${escape(tt('{w} × {d} cells', { w: result.plan.size[0], d: result.plan.size[1] }))}</div></div>
                </div>
                <div class="db-form rr-save-structure-form">
                    <label for="rr-save-structure-name">${escape(tt('Name'))}</label><input type="text" id="rr-save-structure-name" class="database-field-value" value="${escape(suggested)}" maxlength="80">
                    <label for="rr-save-structure-note">${escape(tt('Note'))}</label><input type="text" id="rr-save-structure-note" class="database-field-value" placeholder="${escape(tt('Optional'))}" maxlength="200">
                    ${people ? `<label class="rr-build-check db-full"><input type="checkbox" class="rr-save-structure-events"> ${escape(tt('Bring the events inside as its people'))} (${people})</label>` : ''}
                    <label class="rr-build-check db-full" title="${escape(tt('It then moves and turns as one, and Rebuild from plan updates it.'))}"><input type="checkbox" class="rr-save-structure-replace"> ${escape(tt('Make the selection one building of it'))}</label>
                </div>
                <div class="rr-save-structure-error" role="alert"></div>
            </div>
            <div class="rr-modal-footer"><button type="button" class="rr-btn-secondary rr-save-structure-cancel">${escape(tt('Cancel'))}</button><button type="button" class="rr-button-primary rr-save-structure-save">${escape(tt('Save'))}</button></div>
        </div>`;
        document.body.appendChild(overlay);
        const name = overlay.querySelector('#rr-save-structure-name'), error = overlay.querySelector('.rr-save-structure-error');
        const close = () => { document.removeEventListener('keydown', onKey, true); overlay.remove(); };
        const save = async () => {
            const value = name.value.trim();
            if (!value) { error.textContent = tt('Give it a name.'); name.focus(); return; }
            const existing = manager.structureNamed(value);
            if (existing) {
                const replace = await RRDialog.confirm(tt('A structure named “{name}” already exists. Replace it?', { name: existing.name || value }),
                    { title: tt('Save as structure'), ok: tt('Replace'), danger: true });
                // Closed while the question was up: nothing to save into.
                if (!overlay.isConnected) return;
                if (!replace) { name.focus(); name.select(); return; }
            }
            const saved = manager.saveSelectionAsStructure({ name: value, description: overlay.querySelector('#rr-save-structure-note').value.trim(),
                events: !!overlay.querySelector('.rr-save-structure-events')?.checked, replace: !!overlay.querySelector('.rr-save-structure-replace')?.checked, overwrite: !!existing });
            if (!saved) { error.textContent = tt('The structure could not be saved.'); return; }
            // Its picture beside it, for the lists that show one.
            if (thumb && typeof require === 'function') {
                try { const fs = require('fs'), path = require('path'); fs.writeFileSync(path.join(manager.projectPath(), '3d', 'Structures', saved.file.replace(/\.json$/i, '.png')), Buffer.from(thumb.split(',')[1], 'base64')); } catch (_) { /* a picture is a nicety */ }
            }
            close();
            this.flash(tt('Saved as a structure: {name}', { name: value }));
            this.render();
        };
        const onKey = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
            else if (event.key === 'Enter' && event.target?.tagName === 'INPUT' && event.target.type === 'text') { event.preventDefault(); save(); }
        };
        document.addEventListener('keydown', onKey, true);
        overlay.querySelector('.rr-modal-close').addEventListener('click', close);
        overlay.querySelector('.rr-save-structure-cancel').addEventListener('click', close);
        overlay.querySelector('.rr-save-structure-save').addEventListener('click', save);
        name.focus(); name.select();
    }

    /** A line that shows for a moment over the bar: why a click did nothing, what just happened. */
    flash(text) {
        if (!this.root || !this.visible) return;
        let note = this.root.querySelector('.rr-build-flash');
        if (!note) { note = document.createElement('div'); note.className = 'rr-build-flash'; this.root.prepend(note); }
        note.textContent = text;
        note.classList.add('is-shown');
        clearTimeout(this._flashTimer);
        this._flashTimer = setTimeout(() => note.classList.remove('is-shown'), 2400);
    }

    /** Number keys pick slots; `[`/`]` step brush size, `X` toggles eraser, `Esc` cancels active pick/mode. */
    handleKey(event) {
        if (!this.visible) return;
        const target = event.target;
        const isTyping = typeof UIManager !== 'undefined' && UIManager.isTextEntry
            ? UIManager.isTextEntry(target) || target?.tagName === 'SELECT'
            : !!(target && (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
                || (target.tagName === 'INPUT' && !/^(range|checkbox|radio|button|color)$/i.test(target.type || ''))));
        if (isTyping || event.ctrlKey || event.metaKey || event.altKey) return;
        if (window.reactor?.uiManager?.isEditorModalOpenForGlobalShortcuts?.()) return;
        const grp = this.group(), ter = this.terrain();
        // A river being clicked out: Enter lays it, Escape drops the course.
        if (grp === 'terrain' && ter?.handleRiverKey?.(event)) { event.preventDefault(); event.stopPropagation(); return; }
        // A curved road being clicked out: Enter lays it, Escape drops it, Backspace takes off its last point.
        if (grp === 'terrain' && ter?.handlePathKey?.(event)) { event.preventDefault(); event.stopPropagation(); return; }
        if (grp === 'terrain' && ter?.handleTunnelKey?.(event)) { event.preventDefault(); event.stopPropagation(); return; }
        // Escape cancels Flatten Pick, or clears Look's selected water sheet.
        if (event.key === 'Escape' && grp === 'terrain' && ter) {
            if (ter._pickHeight) {
                event.preventDefault(); event.stopPropagation();
                ter._pickHeight = false;
                this.renderTerrainPanel();
                return;
            }
            if (ter.mode === 'look' && ter.selectedWater) {
                event.preventDefault(); event.stopPropagation();
                ter.selectWater(null);
                return;
            }
        }
        // `[` / `]` step brush size across Terrain (non-tunnel) and Foliage tools.
        if ((event.key === '[' || event.key === ']') && (grp === 'foliage' || (grp === 'terrain' && !this.rockInHand() && ter?.mode !== 'tunnel'))) {
            if (ter?.adjustBrushSize?.(event.key === ']' ? 1 : -1)) {
                event.preventDefault(); event.stopPropagation();
                return;
            }
        }
        // `X` toggles the group's Eraser in Terrain (ground eraser) and Foliage (foliage eraser).
        if (String(event.key || '').toLowerCase() === 'x' && (grp === 'foliage' || (grp === 'terrain' && !this.rockInHand()))) {
            event.preventDefault(); event.stopPropagation();
            if (grp === 'foliage') this.pick(this.activeSlot() === 'ferase' ? (this._lastFoliage !== 'ferase' && this._lastFoliage ? this._lastFoliage : 'grass') : 'ferase');
            else this.pick(this.activeSlot() === 'terase' ? 'ground' : 'terase');
            return;
        }
        if (/^[0-9]$/.test(event.key)) {
            const index = event.key === '0' ? 9 : Number(event.key) - 1;
            const slots = this.slots();
            if (slots[index]) { event.preventDefault(); event.stopPropagation(); this.pick(slots[index]); }
        }
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = BuildHotbar;
