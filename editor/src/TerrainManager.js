/**
 * TerrainManager - the Terrain tab: brushes that shape a 3D map's ground.
 *
 * Painting happens in the 3D view (MapEditor3D asks `active` and calls
 * `beginStroke` / `paintAt` / `endStroke`); this owns the brush settings,
 * the panel, and an undo stack of whole height fields per stroke.
 */
class TerrainManager {
    /** Water looks to start from: clear water with a sky in it, liquid mercury, and no reflection. */
    /** The liquids: how each reflects (reflect, gloss, tint) and what it is (colour, clear, waves, glow). */
    static WATER_LOOKS = {
        water: { reflect: 0.45, gloss: 0.85, tint: '#ffffff', colour: '', clear: 0.6, waves: 1, glow: 0 },
        mercury: { reflect: 1, gloss: 0.92, tint: '#d8dde3', colour: '#9aa3ad', clear: 0, waves: 0.4, glow: 0 },
        tar: { reflect: 0.35, gloss: 0.95, tint: '#ffffff', colour: '#0b0b0d', clear: 0, waves: 0.12, glow: 0 },
        lava: { reflect: 0, gloss: 0.3, tint: '#ffffff', colour: '#ff4a10', clear: 0, waves: 0.3, glow: 1 },
        slime: { reflect: 0.25, gloss: 0.85, tint: '#d6ffc4', colour: '#46c22c', clear: 0.2, waves: 0.5, glow: 0 },
        plain: { reflect: 0, gloss: 0.85, tint: '#ffffff', colour: '', clear: 0.6, waves: 1, glow: 0 }
    };

    /**
     * Grounds to start a type from: the material (img/materials), a tint and whether anything grows on it.
     * A project without the material's image still lists the type; it draws once the image is there.
     */
    /**
     * Roads and paths to start from: quick picks for the Path tool's look in hand. Whatever is painted becomes a ground
     * type the first time that look is used (found again by its material, tint and scale): nothing grows on it.
     */
    static PATH_SURFACES = [
        { name: 'Dirt road', material: 'Dirt', tint: '#8a6a4c', bare: true },
        { name: 'Cobblestone', material: 'Cobble', tint: '', bare: true },
        { name: 'Gravel path', material: 'Gravel', tint: '#8f8a82', bare: true },
        { name: 'Sand path', material: 'Sand', tint: '', bare: true },
        { name: 'Paving', material: 'Stone', tint: '', bare: true }
    ];

    static GROUND_PRESETS = [
        { name: 'Sand', material: 'Sand', tint: '', bare: true },
        { name: 'Dirt', material: 'Dirt', tint: '#8a6a4c' },
        { name: 'Gravel', material: 'Gravel', tint: '#8f8a82', bare: true },
        { name: 'Snow', material: 'Snow', tint: '', bare: true },
        { name: 'Mud', material: 'Mud', tint: '#5d4a3a', bare: true },
        { name: 'Ash', material: 'Ash', tint: '#4a4644', bare: true },
        { name: 'Red sand', material: 'Sand', tint: '#e8866a', bare: true },
        { name: 'Spore mat', material: 'Alien-Cells', tint: '#6fb84a' },
        { name: 'Crystal crust', material: 'Alien-Crystal', tint: '#a88cf0', bare: true },
        { name: 'Vein rock', material: 'Alien-Veins', tint: '#b04a60', bare: true },
        { name: 'Chitin plates', material: 'Alien-Chitin', tint: '#6a8a5a', bare: true },
        { name: 'Sponge reef', material: 'Alien-Sponge', tint: '#e8b0a0' }
    ];

    /** Foliage colors to start from: each kind's root and tip, the flowers' petals, a bush's leaves and blossom. */
    static FOLIAGE_PALETTES = {
        meadow: { grass: ['#4a7a30', '#b9c862'], flowers: ['#3f7a34', '#7fae4a'], petals: ['#f4d54a', '#ffffff', '#e86a8c', '#8f7fe8'], fern: ['#2f6b2c', '#7dbb4d'], reeds: ['#5a7a3a', '#c8c27a'], bush: ['#3f6b2b', '#f2c4d8'], bulbs: ['#3a5a3a', '#8ab86a'], bulbPetals: ['#fff2a8', '#ffffff'], tendrils: ['#2f6b2c', '#9ad06a'], crystals: ['#7a8a8a', '#e8f4f4'] },
        autumn: { grass: ['#8a6a2c', '#d9a441'], flowers: ['#7a5a2a', '#c98a3a'], petals: ['#e2702a', '#c8402a', '#f2c14a'], fern: ['#7a4a22', '#d98a3a'], reeds: ['#8a6a3a', '#e0c07a'], bush: ['#a8501e', ''], bulbs: ['#5a3a22', '#c98a3a'], bulbPetals: ['#ffb84a', '#ff7a3a'], tendrils: ['#7a3a1a', '#e8a04a'], crystals: ['#8a5a3a', '#ffd9a8'] },
        dry: { grass: ['#8d8346', '#dccf8f'], flowers: ['#857a44', '#c9bd7c'], petals: ['#f1e6b4', '#d9a85a'], fern: ['#7a7440', '#c2b876'], reeds: ['#9a8c54', '#e6d9a0'], bush: ['#77703c', ''], bulbs: ['#6a6238', '#c2b876'], bulbPetals: ['#f1e6b4', '#e0c07a'], tendrils: ['#7a7440', '#d8cc8a'], crystals: ['#9a9070', '#f4ecc8'] },
        snow: { grass: ['#6f8a7c', '#eef5f7'], flowers: ['#6a8478', '#dfeaec'], petals: ['#ffffff', '#cfe6ff'], fern: ['#5f7f74', '#e3eef0'], reeds: ['#8a9a94', '#f2f6f7'], bush: ['#5c7a70', '#ffffff'], bulbs: ['#5f7f74', '#dfeaec'], bulbPetals: ['#ffffff', '#cfe6ff'], tendrils: ['#5f7f8a', '#e3eef8'], crystals: ['#8ab0d0', '#f4faff'] },
        violet: { grass: ['#4a2f7a', '#c48cf0'], flowers: ['#3f2a6a', '#a070e0'], petals: ['#ff8adf', '#7ae6ff', '#fff07a'], fern: ['#3a2a70', '#b07af0'], reeds: ['#5a3a8a', '#e0a8ff'], bush: ['#4a2a7a', '#ff9ae0'], bulbs: ['#3a2a60', '#9a70d0'], bulbPetals: ['#ff8adf', '#7ae6ff', '#fff07a'], tendrils: ['#3a2a70', '#c48cf0'], crystals: ['#5a4a9a', '#d8c8ff'] },
        teal: { grass: ['#145a5a', '#6fe0c8'], flowers: ['#124f52', '#58c8b4'], petals: ['#f6ff8a', '#ff9a6a', '#ffffff'], fern: ['#0f4a50', '#5ad6c0'], reeds: ['#1f6a66', '#9af0dc'], bush: ['#125650', '#f6ff9a'], bulbs: ['#0f4a50', '#58c8b4'], bulbPetals: ['#f6ff8a', '#ff9a6a', '#9afff0'], tendrils: ['#0f4a50', '#6fe0c8'], crystals: ['#1f6a7a', '#b8fff0'] },
        crimson: { grass: ['#6a1420', '#f0705a'], flowers: ['#5a121c', '#d8584a'], petals: ['#ffd27a', '#ffffff', '#ff4a6a'], fern: ['#5a1018', '#e85a4a'], reeds: ['#7a2a24', '#ffa07a'], bush: ['#64141c', '#ffd27a'], bulbs: ['#5a1018', '#d8584a'], bulbPetals: ['#ffd27a', '#ff4a6a', '#ffffff'], tendrils: ['#5a1018', '#f0705a'], crystals: ['#8a2a3a', '#ffc0c8'] },
        glow: { grass: ['#0d3a44', '#7afff0'], flowers: ['#0c3440', '#5af0e0'], petals: ['#b8ff5a', '#5affea', '#ff7af0'], fern: ['#0a3040', '#6affd0'], reeds: ['#104a50', '#a8fff0'], bush: ['#0c3a40', '#c8ff6a'], bulbs: ['#0a3040', '#5af0e0'], bulbPetals: ['#b8ff5a', '#5affea', '#ff7af0'], tendrils: ['#0a3040', '#7afff0'], crystals: ['#104a60', '#a8fff0'], glow: 0.85 }
    };

    /**
     * A map's starting look, each set together: the ground laid over the whole floor, the cliff's tint,
     * the grounds to paint with, the foliage palette and the water's color. Heights are never touched.
     */
    static BIOMES = {
        temperate: { base: null, cliffTint: '', grounds: ['Dirt', 'Gravel', 'Sand'], palette: 'meadow', water: '' },
        desert: { base: 'Sand', cliffTint: '#c9a777', grounds: ['Red sand', 'Gravel', 'Dirt'], palette: 'dry', water: '#3f8f8a' },
        snow: { base: 'Snow', cliffTint: '#b8c0c8', grounds: ['Gravel', 'Dirt'], palette: 'snow', water: '#5f8fb0' },
        volcanic: { base: 'Ash', cliffTint: '#5a4e4a', grounds: ['Gravel', 'Mud'], palette: 'dry', water: '#ff4a10' },
        alienViolet: { base: 'Crystal crust', cliffTint: '#8a78b8', grounds: ['Vein rock', 'Sand'], palette: 'violet', water: '#b04ae0', plants: [['crystals', 6, 0.62], ['bulbs', 5, 0.7]] },
        alienFungal: { base: 'Spore mat', cliffTint: '#7f9a78', grounds: ['Mud', 'Vein rock'], palette: 'teal', water: '#46c22c', plants: [['tendrils', 6, 0.55], ['bulbs', 6, 0.62]] }
    };

    /** The Foliage group's modes: four kinds painted as a density, and bushes stood one by one. */
    static FOLIAGE_MODES = ['grass', 'flowers', 'fern', 'reeds', 'bulbs', 'tendrils', 'crystals', 'bush'];

    constructor(projectController) {
        this.projectController = projectController;
        this.active = false;
        this.mode = 'raise';
        this.radius = 3;
        this.strength = 0.5;
        this.waterMaterial = 'Water';
        this.waterLook = Object.assign({}, TerrainManager.WATER_LOOKS.water);
        this._preview = null;
        this.panel = null;
        this.undoStack = [];
        this.redoStack = [];
        this._stroke = null;
        // River: its channel's width and depth, and the course clicked so far.
        this.riverWidth = 3;
        // Flatten: a brush, a Line (a level bed as wide as the brush) or a Rectangle (a pad); to the height under the
        // first click, or to a height typed or picked from the ground. Lower: banks kept walkable unless steep.
        this.flattenShape = 'brush';
        this.flattenFrom = 'click';
        this.flattenHeight = 0;
        this.lowerSteep = false;
        this._pickHeight = false;
        // How fast a river laid runs (0 still, 1 a river's own, up to 4 a torrent).
        this.riverFlow = 1;
        this.riverDepth = 1;
        this._river = null;
        // Tunnel: how a drag digs, the size, slope, twists and roughness in hand, the tunnel picked, and a Curve being clicked out.
        this.tunnelDraw = 'free';
        this.tunnelWidth = 5;
        this.tunnelHeight = 5;
        this.tunnelSlope = 0;
        this.tunnelFloorAuto = true;
        this.tunnelFloor = 0;
        this.tunnelTwists = 0.4;
        this.tunnelRough = 0.45;
        this.tunnelSelected = -1;
        this._tunnelStroke = null;
        this._tunnelCourse = null;
        // Foliage: what a click does (paint, recolor what grows there, pick its look, erase), how thick, and each kind's look in hand.
        this.foliageAction = 'paint';
        this.foliageLevel = 7;
        this.foliageLook = {};
        this.bushSize = 1.6;
        this.bushVary = true;
        // How tall a bush stands beside its width (1 round, up to 2.5 a column, down to 0.5 a mound).
        this.bushTall = 1;
        this.bushColour = '';
        this.bushBloom = '';
        this._foliageStroke = null;
        // Ground: the type in hand, paint or erase, how full and how soft the brush's edge.
        this.groundType = 0;
        this.groundErase = false;
        this.groundLevel = 9;
        this.groundSoft = 0.4;
        // 'brush' paints under the pointer, 'line' from where the drag began to the pointer, 'rect' the rectangle a drag
        // spans: filled, or (groundRectFill 'edge') its outline as wide as the brush. Levelling the ground under the paint is off.
        this.groundShape = 'brush';
        this.groundRectFill = 'fill';
        this.groundLevelUnder = false;
        // The Path tool: the road in hand (any material, a tint, a scale), how wide (tiles), a crisp or soft edge,
        // a freehand stroke, a straight line or a curve.
        this.pathLook = TerrainManager.pathLookOf(TerrainManager.PATH_SURFACES[0]);
        this.pathWidth = 3;
        this.pathEdge = 'soft';
        this.pathShape = 'brush';
        // Whether a road laid levels the ground under it: smooth along it, flat across it, a shoulder into the land.
        this.pathLevel = true;
        // A curved road being clicked out: the ground's paint before it, its points, the ground type it is laid as.
        this._pathCurve = null;
        this._groundStroke = null;
        // Dunes: where the wind blows toward, a ridge to the next, a crest's height, which field.
        this.dunes = { dir: 30, size: 10, height: 1.6, seed: 1, walkable: true };
    }

    ground() { return typeof RRMapGround !== 'undefined' ? RRMapGround : (window.RRMapGround || null); }

    foliage() { return typeof RRMapFoliage !== 'undefined' ? RRMapFoliage : (window.RRMapFoliage || null); }
    /** The Foliage group's eraser: its brush takes every kind away. */
    static FOLIAGE_ERASER = 'ferase';
    isFoliageMode(mode = this.mode) { return TerrainManager.FOLIAGE_MODES.includes(mode) || mode === TerrainManager.FOLIAGE_ERASER; }
    /** A kind's look in hand: what the runtime grows it as, with the author's changes over it. */
    foliageLookOf(kind) {
        const base = (typeof Reactor3D !== 'undefined' && Reactor3D.FOLIAGE_LOOKS && Reactor3D.FOLIAGE_LOOKS[kind]) || {};
        return Object.assign({ height: base.height, colour: base.colour, tip: base.tip, glow: base.glow || 0, vary: base.vary ?? 0.25, width: 1, lean: 1 }, this.foliageLook[kind] || {});
    }

    _t(key, params) { return window.I18n ? window.I18n.t(key, params) : key; }
    elevation() { return typeof RRMapElevation !== 'undefined' ? RRMapElevation : (window.RRMapElevation || null); }
    currentMap() { return this.projectController?.getTilemapManager?.()?.currentMap || null; }

    initializeUI(container) {
        if (!container) return;
        this.panel = container;
        const t = key => this._t(key);
        if (!container.querySelector('.rr-terrain-panel')) {
            container.innerHTML = `
                <div class="rr-terrain-panel" style="display: flex; flex-direction: column; gap: 10px; padding: 10px; overflow-y: auto; min-height: 0;">
                    <div class="rr-terrain-hint" style="font-size: 11px; color: var(--color-text-muted); line-height: 1.4;" data-i18n="terrain.hint">${t('terrain.hint')}</div>
                    <div class="database-field-label" style="font-size: 11px; margin: 0;" data-i18n="terrain.brush">${t('terrain.brush')}</div>
                    <div class="rr-terrain-modes" role="radiogroup" style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px;">
                        ${['raise', 'lower', 'smooth', 'flatten'].map(mode => `<button type="button" class="rr-btn-secondary rr-terrain-mode" data-terrain-mode="${mode}" role="radio" aria-checked="${mode === this.mode}" style="padding: 6px 4px; font-size: 12px;" data-i18n="terrain.${mode}">${t('terrain.' + mode)}</button>`).join('')}
                    </div>
                    <label style="display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--color-text-muted);">
                        <span><span data-i18n="terrain.radius">${t('terrain.radius')}</span> <span class="rr-terrain-radius-value" style="color: var(--color-text);">${this.radius}</span></span>
                        <input type="range" class="rr-terrain-radius" min="1" max="12" step="0.5" value="${this.radius}" data-no-stepper>
                    </label>
                    <label style="display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--color-text-muted);">
                        <span><span data-i18n="terrain.strength">${t('terrain.strength')}</span> <span class="rr-terrain-strength-value" style="color: var(--color-text);">${this.strength}</span></span>
                        <input type="range" class="rr-terrain-strength" min="0.05" max="1" step="0.05" value="${this.strength}" data-no-stepper>
                    </label>
                    <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                        <button type="button" class="rr-btn-secondary rr-terrain-undo" style="flex: 1; padding: 5px;" data-i18n="terrain.undo">${t('terrain.undo')}</button>
                        <button type="button" class="rr-btn-secondary rr-terrain-redo" style="flex: 1; padding: 5px;" data-i18n="terrain.redo">${t('terrain.redo')}</button>
                    </div>
                    <button type="button" class="rr-btn-secondary rr-terrain-clear" style="padding: 5px;" data-i18n="terrain.clear">${t('terrain.clear')}</button>
                    <div class="database-field-label" style="font-size: 11px; margin: 6px 0 0;" data-i18n="terrain.water">${t('terrain.water')}</div>
                    <div style="font-size: 11px; color: var(--color-text-muted); line-height: 1.4;" data-i18n="terrain.waterHint">${t('terrain.waterHint')}</div>
                    <div class="rr-terrain-water-modes" role="radiogroup" style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px;">
                        <button type="button" class="rr-btn-secondary rr-terrain-mode" data-terrain-mode="fill" role="radio" aria-checked="false" style="padding: 6px 4px; font-size: 12px;" data-i18n="terrain.waterPour">${t('terrain.waterPour')}</button>
                        <button type="button" class="rr-btn-secondary rr-terrain-mode" data-terrain-mode="drain" role="radio" aria-checked="false" style="padding: 6px 4px; font-size: 12px;" data-i18n="terrain.waterErase">${t('terrain.waterErase')}</button>
                        <button type="button" class="rr-btn-secondary rr-terrain-mode" data-terrain-mode="look" role="radio" aria-checked="false" style="padding: 6px 4px; font-size: 12px; grid-column: span 2;" data-i18n="terrain.waterLook">${t('terrain.waterLook')}</button>
                    </div>
                    <div class="rr-terrain-look" hidden style="display: flex; flex-direction: column; gap: 5px;">
                        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;">
                            ${['water', 'mercury', 'plain'].map(p => `<button type="button" class="rr-btn-secondary rr-terrain-look-preset" data-preset="${p}" style="padding: 4px; font-size: 11px;" data-i18n="terrain.look.${p}">${t('terrain.look.' + p)}</button>`).join('')}
                        </div>
                        ${['reflect', 'gloss'].map(f => `<label style="display: grid; grid-template-columns: 70px 1fr 34px; align-items: center; gap: 6px; font-size: 11px; color: var(--color-text-muted);"><span data-i18n="terrain.look.${f}">${t('terrain.look.' + f)}</span><input type="range" class="rr-terrain-look-${f}" min="0" max="1" step="0.01" value="${this.waterLook[f]}" data-no-stepper><span class="rr-terrain-look-${f}-value" style="color: var(--color-text);">${Math.round(this.waterLook[f] * 100)}%</span></label>`).join('')}
                        <label style="display: grid; grid-template-columns: 70px 1fr; align-items: center; gap: 6px; font-size: 11px; color: var(--color-text-muted);"><span data-i18n="terrain.look.tint">${t('terrain.look.tint')}</span><input type="color" class="rr-terrain-look-tint" value="${this.waterLook.tint}"></label>
                        <div style="font-size: 11px; color: var(--color-text-muted);" data-i18n="terrain.look.hint">${t('terrain.look.hint')}</div>
                    </div>
                    <div class="rr-terrain-status" style="font-size: 11px; color: var(--color-text-muted);" data-rr-i18n-skip></div>
                    <div style="font-size: 11px; color: var(--color-text-muted); line-height: 1.4;" data-i18n="terrain.keys">${t('terrain.keys')}</div>
                </div>`;
            container.querySelectorAll('.rr-terrain-mode').forEach(button => button.addEventListener('click', () => this.setMode(button.dataset.terrainMode)));
            const radius = container.querySelector('.rr-terrain-radius');
            radius.addEventListener('input', () => { this.radius = Number(radius.value) || 3; container.querySelector('.rr-terrain-radius-value').textContent = this.radius; });
            const strength = container.querySelector('.rr-terrain-strength');
            strength.addEventListener('input', () => { this.strength = Number(strength.value) || 0.25; container.querySelector('.rr-terrain-strength-value').textContent = this.strength; });
            container.querySelector('.rr-terrain-undo').addEventListener('click', () => this.undo());
            container.querySelector('.rr-terrain-redo').addEventListener('click', () => this.redo());
            container.querySelector('.rr-terrain-clear').addEventListener('click', () => this.clear());
            const lookInputs = () => {
                for (const f of ['reflect', 'gloss']) {
                    container.querySelector(`.rr-terrain-look-${f}`).value = this.waterLook[f];
                    container.querySelector(`.rr-terrain-look-${f}-value`).textContent = Math.round(this.waterLook[f] * 100) + '%';
                }
                container.querySelector('.rr-terrain-look-tint').value = this.waterLook.tint;
            };
            for (const f of ['reflect', 'gloss']) {
                container.querySelector(`.rr-terrain-look-${f}`).addEventListener('input', event => { this.waterLook[f] = Number(event.target.value); lookInputs(); });
            }
            container.querySelector('.rr-terrain-look-tint').addEventListener('input', event => { this.waterLook.tint = event.target.value; });
            container.querySelectorAll('.rr-terrain-look-preset').forEach(button => button.addEventListener('click', () => {
                Object.assign(this.waterLook, TerrainManager.WATER_LOOKS[button.dataset.preset]);
                lookInputs();
            }));
        }
        this.refreshStatus();
    }

    setMode(mode) {
        if (!this.elevation()?.TERRAIN_MODES.includes(mode) && !['drain', 'fill', 'look', 'river', 'ground', 'path', 'tunnel', 'dunes', 'biome', 'surround', 'sky'].includes(mode) && !this.isFoliageMode(mode)) return;
        if (mode !== 'tunnel') { this.cancelTunnel(); this.tunnelSelected = -1; }
        if (mode !== 'river') this.cancelRiver();
        if (mode !== 'flatten') this._pickHeight = false;
        if (mode !== 'path') this.cancelPath();
        this.mode = mode;
        if (mode !== 'look' && this.selectedWater) this.selectWater(null);
        const look = this.panel?.querySelector('.rr-terrain-look');
        if (look) look.hidden = mode !== 'look';
        window.reactor?.mapEditor3D?.hideWaterGhost?.();
        this._preview = null;
        this.panel?.querySelectorAll('.rr-terrain-mode').forEach(button => button.setAttribute('aria-checked', String(button.dataset.terrainMode === mode)));
    }

    /** A word in the status for a moment (the stroke's end would otherwise write the plain status straight over it). */
    /** What the ground and the water here are, for a status line. */
    statusText() {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation) return '';
        if (!elevation.hasNote(map)) return this._t('terrain.needs3D');
        let text = elevation.hasTerrain(map) ? this._t('terrain.shaped') : this._t('terrain.flat');
        if (elevation.hasWater?.(map)) text += ' ' + this._t('terrain.waterCount', { count: elevation.water(map).length });
        return text;
    }

    _flash(key) {
        // Over the Build bar when it is up (the terrain tools live there), else the old panel's status line.
        const bar = window.reactor?.buildHotbar;
        if (bar?.visible) bar.flash(this._t(key));
        const status = this.panel?.querySelector('.rr-terrain-status');
        if (!status) return;
        status.textContent = this._t(key);
        this._flashUntil = Date.now() + 2500;
        clearTimeout(this._flashTimer);
        this._flashTimer = setTimeout(() => { this._flashUntil = 0; this.refreshStatus(); }, 2600);
    }

    refreshStatus() {
        // The Build bar's panel says it too (an undo from the keyboard does not redraw it).
        window.reactor?.buildHotbar?.refreshTerrainStatus?.(this.statusText());
        const status = this.panel?.querySelector('.rr-terrain-status');
        if (!status || Date.now() < (this._flashUntil || 0)) return;
        const map = this.currentMap(), elevation = this.elevation();
        const is3D = !!(map && elevation && elevation.hasNote(map));
        status.textContent = !map ? '' : !is3D ? this._t('terrain.needs3D') : elevation.hasTerrain(map) ? this._t('terrain.shaped') : this._t('terrain.flat');
        if (map && is3D && elevation.hasWater?.(map)) status.textContent += ' ' + this._t('terrain.waterCount', { count: elevation.water(map).length });
    }

    activate() {
        window.reactor?.claimMapTool?.('terrain');
        const mapEditor = window.reactor?.mapEditor;
        if (!this.active) this._resumeMapEditor = !!mapEditor?.enabled;
        this.active = true;
        mapEditor?.setEnabled?.(false);
        // Terrain is shaped in the 3D view: bring it up for a 3D map.
        const map = this.currentMap();
        if (map && this.elevation()?.hasNote(map)) {
            const toggle = document.getElementById('map-3d-view');
            if (toggle && !toggle.checked) toggle.click();
        }
        this.refreshStatus();
        this.syncHistoryButtons();
    }

    /** Another map: the history and the sheet in the Look panel were the last map's. */
    setMap() {
        this.undoStack = []; this.redoStack = [];
        this._stroke = null;
        this._foliageStroke = null;
        this._groundStroke = null;
        this.groundType = 0;
        this.biome = null;
        this._pickHeight = false;
        this.cancelRiver();
        this.cancelTunnel();
        // (Another map is open: the curve's saved paint was the last map's, and is not put back here.)
        this._pathCurve = null;
        this._groundSnapshot = null;
        this._lookSnapshot = null;
        this._cliffSnapshot = null;
        this._roomSnapshot = null;
        this._surroundSnapshot = null;
        this._surroundNumbers = null;
        this.mapEdges()?.drop?.();
        this._basins = null; this._preview = null;
        if (this.selectedWater) this.selectWater(null);
        if (this.active) this.syncHistoryButtons();
    }

    deactivate() {
        if (!this.active) return;
        this._settleGathered();
        // Another tool taken up mid-stroke: the stroke so far is a step, its ponds and pieces follow the ground.
        if (this._stroke || this._foliageStroke || this._groundStroke) this.endStroke();
        this.active = false;
        this._pickHeight = false;
        this.cancelRiver();
        this.cancelPath();
        this.cancelTunnel();
        this.selectedWater = null;
        window.reactor?.mapEditor3D?.showWaterSelection?.(null);
        // Pour's preview goes with the tool; picked up again, it shows at once.
        window.reactor?.mapEditor3D?.hideWaterGhost?.();
        this._preview = null;
        const mapEditor = window.reactor?.mapEditor;
        if (mapEditor && this._resumeMapEditor) {
            mapEditor.setEnabled(true);
            mapEditor.setupMapInteraction?.();
        }
    }

    /**
     * Called by the 3D view at the first touch of a stroke; `point` is in
     * tiles. The first dab is the click: it lands whole, so a single click
     * visibly moves the ground. A drag then lays a dab every part of a
     * tile of travel (`spacing`), so a slow drag and a fast one build the
     * same ridge and holding still does not keep piling up.
     */
    beginStroke(point) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !point) return false;
        // Water: Pour fills the hollow under the click; Remove takes the sheet under it.
        if (this.mode === 'fill') return this.pourAt(point);
        if (this.mode === 'river') return this.riverPoint(point);
        if (this.isFoliageMode()) return this.beginFoliage(point);
        if (this.mode === 'ground') return this.beginGround(point);
        if (this.mode === 'path') return this.beginPath(point);
        if (this.mode === 'tunnel') return this.beginTunnel(point);
        // The biome, the border and the room panels have no brush.
        if (this.mode === 'biome' || this.mode === 'surround' || this.mode === 'sky') return false;
        if (this.mode === 'drain') {
            const cell = { x: Math.floor(point.x + 0.5), y: Math.floor(point.y + 0.5) };
            return this.drain(saved => elevation.removeWaterAt(map, cell.x, cell.y));
        }
        // Pick: the next click on the ground gives Flatten its height, and changes nothing.
        if (this.mode === 'flatten' && this._pickHeight) {
            this.flattenHeight = Math.round(elevation.terrainHeightAt(map, point.x + 0.5, point.y + 0.5) * 100) / 100;
            this.flattenFrom = 'height';
            this._pickHeight = false;
            window.reactor?.buildHotbar?.renderTerrainPanel?.();
            return false;
        }
        this.undoStack.push(this.groundSnapshot(map));
        if (this.undoStack.length > 50) this.undoStack.shift();
        this.redoStack.length = 0;
        // Flatten levels to the ground under the first touch, or to the height set. Dunes are laid on the ground as the stroke found it.
        const reference = this.mode === 'flatten' && this.flattenFrom === 'height' ? Number(this.flattenHeight) || 0 : elevation.terrainHeightAt(map, point.x + 0.5, point.y + 0.5);
        const shaped = this.mode === 'flatten' && this.flattenShape !== 'brush';
        this._stroke = { reference, moved: false, last: null,
            base: this.mode === 'dunes' || shaped ? this.undoStack[this.undoStack.length - 1].terrain : null,
            shape: shaped ? { kind: this.flattenShape, start: { x: point.x + 0.5, y: point.y + 0.5 } } : null };
        return this.dab(point);
    }

    /**
     * Pour into the hollow under a point: the water rises until it would
     * spill, one sheet over the hollow's cells. Nothing happens on open
     * ground, or in a hollow already full to its rim; the status says which.
     */
    pourAt(point) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !point) return false;
        const cell = { x: Math.floor(point.x + 0.5), y: Math.floor(point.y + 0.5) };
        const basin = this.basinAt(cell.x, cell.y);
        if (!basin) { this._flash('terrain.noBasin'); return false; }
        const standing = elevation.waterAt(map, cell.x, cell.y);
        if (standing && standing.level >= basin.level - 1e-6) { this._flash('terrain.waterFull'); return false; }
        const saved = elevation.waterSnapshot(map);
        if (!elevation.fillWaterAt(map, cell.x, cell.y, this.liquidMaterial())) return false;
        // Poured as the liquid in hand: tar pours as tar.
        const poured = elevation.waterAt(map, cell.x, cell.y);
        if (poured) elevation.styleWaterRegion(map, poured, this.waterLook);
        if (typeof window !== 'undefined') window.RRAchievements?.earn('ADD_WATER');
        this.undoStack.push({ water: saved }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.announce(null, true); this.refreshStatus();
        return true;
    }

    /** A sheet's look as the panel shows it, its unset values filled with water's. */
    lookOf(region) {
        return { reflect: region.reflect ?? 0, gloss: region.gloss ?? 0.85, tint: region.tint || '#ffffff', colour: region.colour || '',
            clear: region.clear ?? 0.6, waves: region.waves ?? 1, glow: region.glow ?? 0, material: region.material || this.waterMaterial };
    }

    /**
     * Pick the sheet the Look panel edits (a click on it in Look mode): it is
     * outlined, and its look fills the panel. Null lets go.
     */
    selectWater(region) {
        // A look still being changed (a colour a moment from its commit) is kept as its own step first.
        if (this._lookSnapshot) this.editLook({}, 'commit');
        this.selectedWater = region ? { x0: region.x0, y0: region.y0, x1: region.x1, y1: region.y1, level: region.level } : null;
        if (region) this.waterLook = this.lookOf(region);
        this._lookSnapshot = null;
        window.reactor?.mapEditor3D?.showWaterSelection?.(this.selectedWater);
        window.reactor?.buildHotbar?.render?.();
    }

    /** The selected sheet as it stands in the sidecar now, or null. */
    selectedRegion() {
        const key = this.selectedWater, map = this.currentMap(), elevation = this.elevation();
        if (!key || !map || !elevation) return null;
        return elevation.water(map).find(r => r.x0 === key.x0 && r.y0 === key.y0 && r.x1 === key.x1 && r.y1 === key.y1 && Math.abs(r.level - key.level) < 1e-6) || null;
    }

    /**
     * Change the look in hand and, with a sheet selected, that sheet: 'live'
     * while a slider moves (the sheet's material follows at once, one undo step
     * gathered), 'commit' when it lets go (the step is kept, the view rebuilt).
     */
    editLook(patch, phase = 'commit') {
        Object.assign(this.waterLook, patch || {});
        const map = this.currentMap(), elevation = this.elevation(), region = this.selectedRegion();
        if (!map || !elevation || !region) return false;
        // A commit with nothing gathered and nothing new (a late timer after the step was kept) is no step.
        if (phase !== 'live' && !this._lookSnapshot && !Object.keys(patch || {}).length) return false;
        if (!this._lookSnapshot) this._lookSnapshot = elevation.waterSnapshot(map);
        elevation.styleWaterRegion(map, region, this.waterLook);
        if (phase === 'live') {
            window.reactor?.mapEditor3D?.restyleWater?.(this.selectedWater, this.waterLook);
            return true;
        }
        this.undoStack.push({ water: this._lookSnapshot }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this._lookSnapshot = null;
        this.announce(null, true); this.refreshStatus();
        window.reactor?.mapEditor3D?.showWaterSelection?.(this.selectedWater);
        return true;
    }

    /**
     * The selected sheet raised or lowered to `level` (no higher than its rim, where it would spill): filled again
     * from its deepest cell, its look kept. One undo step; the sheet stays selected.
     */
    setWaterLevel(level) {
        const map = this.currentMap(), elevation = this.elevation(), region = this.selectedRegion();
        if (!map || !elevation?.setWaterLevel || !region || !Number.isFinite(Number(level))) return false;
        if (this._lookSnapshot) this.editLook({}, 'commit');
        const saved = elevation.waterSnapshot(map);
        const sheet = elevation.setWaterLevel(map, region, Number(level));
        if (!sheet) { this._flashText(this._tt('The water cannot stand that low here.')); return false; }
        this.undoStack.push({ water: saved }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.selectedWater = { x0: sheet.x0, y0: sheet.y0, x1: sheet.x1, y1: sheet.y1, level: sheet.level };
        this.announce(null, true); this.refreshStatus();
        window.reactor?.mapEditor3D?.showWaterSelection?.(this.selectedWater);
        return true;
    }

    /** Remove the sheet the 3D view found under the pointer (so a sheet standing high over the ground still goes). */
    drainRegion(region) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !region) return false;
        return this.drain(() => elevation.removeWaterRegion(map, region));
    }

    drain(remove) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation) return false;
        const saved = elevation.waterSnapshot(map);
        if (!remove(saved)) return false;
        this.undoStack.push({ water: saved }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.announce(null, true); this.refreshStatus();
        return true;
    }

    /** The hollow under a cell, remembered per cell until the ground changes. */
    basinAt(x, y) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation) return null;
        const key = map.id + ':' + x + ',' + y;
        if (!this._basins || this._basinsMap !== map) { this._basins = new Map(); this._basinsMap = map; }
        if (!this._basins.has(key)) { this._basins.set(key, elevation.waterBasin(map, x, y)); if (this._basins.size > 400) this._basins.delete(this._basins.keys().next().value); }
        return this._basins.get(key);
    }

    /**
     * River: each click adds a point to the course (in tiles, the cell's
     * middle at x + 0.5); a second click on the last point within a moment
     * (a double-click) lays the river, as Enter does.
     */
    riverPoint(point) {
        if (!point) return false;
        const at = { x: point.x + 0.5, y: point.y + 0.5 }, now = Date.now();
        const river = this._river || (this._river = { points: [], clickedAt: 0 });
        const last = river.points[river.points.length - 1];
        if (last && now - river.clickedAt < 400 && Math.hypot(at.x - last[0], at.y - last[1]) < 0.75) return this.finishRiver();
        river.clickedAt = now;
        if (!last || Math.hypot(at.x - last[0], at.y - last[1]) >= 0.5) river.points.push([Math.round(at.x * 100) / 100, Math.round(at.y * 100) / 100]);
        this._showRiver(null);
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** The image a liquid poured or laid wears: the look in hand's, else water's. */
    liquidMaterial() { return (this.waterLook && this.waterLook.material) || this.waterMaterial; }

    /** The last point of the course clicked out taken off (Backspace, or the panel's button). */
    undoRiverPoint() {
        if (!this._river || !this._river.points.length) return false;
        this._river.points.pop();
        if (!this._river.points.length) this._river = null;
        this._showRiver(null);
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** Whether a course is being clicked out. */
    riverPending() { return !!(this._river && this._river.points.length); }

    _showRiver(cursor) {
        const view = window.reactor?.mapEditor3D;
        const points = this._river ? this._river.points : [];
        if (!points.length) { view?.hideRiverGhost?.(); return; }
        view?.showRiverGhost?.(cursor ? points.concat([cursor]) : points, this.riverWidth);
    }

    /**
     * Lay the river along the course clicked: its channel is carved, it runs
     * downhill from the first point, falls where the ground drops, and one
     * undo step takes the ground and the water back together.
     */
    finishRiver() {
        const map = this.currentMap(), elevation = this.elevation();
        const points = this._river ? this._river.points : [];
        if (!map || !elevation?.carveRiver) return false;
        if (points.length < 2) { this._flash('terrain.riverShort'); return false; }
        const saved = this.groundSnapshot(map);
        const laid = elevation.carveRiver(map, points, Object.assign({ width: this.riverWidth, depth: this.riverDepth, material: this.liquidMaterial() },
            Math.abs((Number(this.riverFlow) ?? 1) - 1) > 1e-6 ? { flow: Math.max(0, Math.min(4, Number(this.riverFlow) || 0)) } : {}, this._riverLook()));
        if (!laid) { this._flash('terrain.riverNone'); return false; }
        this.undoStack.push(saved); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this._seal(saved);
        if (typeof window !== 'undefined') window.RRAchievements?.earn('ADD_WATER');
        this.cancelRiver();
        this.announce(); this.announce(null, true);
        this._relayPieces(laid.region);
        this.refreshStatus();
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** The look in hand, as a river is written with it (water's own values left out). */
    _riverLook() {
        const look = this.waterLook || {}, out = {};
        if (Number(look.reflect) > 0) Object.assign(out, { reflect: Number(look.reflect), gloss: Number(look.gloss), tint: look.tint });
        if (look.colour) out.colour = look.colour;
        if (look.clear !== undefined && Math.abs(Number(look.clear) - 0.6) > 1e-6) out.clear = Number(look.clear);
        if (look.waves !== undefined && Math.abs(Number(look.waves) - 1) > 1e-6) out.waves = Number(look.waves);
        if (Number(look.glow) > 0) out.glow = Number(look.glow);
        return out;
    }

    /** Drop the course clicked so far. */
    cancelRiver() {
        if (!this._river) return false;
        this._river = null;
        window.reactor?.mapEditor3D?.hideRiverGhost?.();
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** Keys while the River slot is in hand: Enter lays the river, Escape drops the course. True when taken. */
    handleRiverKey(event) {
        if (this.mode !== 'river' || !this.riverPending()) return false;
        if (event.key === 'Enter') { this.finishRiver(); return true; }
        if (event.key === 'Escape') { this.cancelRiver(); return true; }
        if (event.key === 'Backspace') { this.undoRiverPoint(); return true; }
        return false;
    }

    /** The pointer over the ground in Pour: a ghost of the hollow the click would fill. Elsewhere, no ghost. */
    hoverAt(point) {
        const view = window.reactor?.mapEditor3D;
        if (this.mode === 'river') { if (this.riverPending()) this._showRiver(point ? [point.x + 0.5, point.y + 0.5] : null); return; }
        if (this.mode === 'path') { this.pathHover(point); return; }
        if (this.mode === 'tunnel') { this.tunnelHover(point); return; }
        if (this.mode !== 'fill' || !point) { if (this._preview) { view?.hideWaterGhost?.(); this._preview = null; } return; }
        const cell = { x: Math.floor(point.x + 0.5), y: Math.floor(point.y + 0.5) };
        if (this._preview && this._preview.x === cell.x && this._preview.y === cell.y) return;
        this._preview = cell;
        const basin = this.basinAt(cell.x, cell.y);
        if (basin) view?.showWaterGhost?.(basin); else view?.hideWaterGhost?.();
    }

    // ---- Tunnels ------------------------------------------------------------
    // The map filled with rock, and tunnels and rooms dug through it (RRMapTunnels holds the data and lays the floors).

    tunnels() { return typeof RRMapTunnels !== 'undefined' ? RRMapTunnels : null; }
    solidRock() { return this.tunnels()?.get(this.currentMap()) || null; }
    tunnelRuns() { return this.tunnels()?.runs(this.currentMap()) || []; }
    tunnelPending() { return !!(this._tunnelCourse && this._tunnelCourse.points.length); }
    /** Adjust picks what is dug already, and before the fill nothing is dug: no ring under the pointer. */
    tunnelRingless() { return this.tunnelDraw === 'adjust' || !this.solidRock(); }

    /** The view lays the rock again: the cells of `region`, or the whole map. */
    announceTunnels(region = null) {
        const map = this.currentMap();
        if (map && typeof document !== 'undefined' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: map.id, pieces: true, region } }));
        if (typeof window !== 'undefined') window.reactor?.tilemapManager?.renderCaveBlueprint?.();
    }

    /** One undo step over `edit`, which changes the rock and returns { region, moved } (or null for nothing done). */
    _tunnelStep(edit) {
        const map = this.currentMap(), tunnels = this.tunnels(), elevation = this.elevation();
        if (!map || !tunnels || !elevation) return null;
        const solid = tunnels.get(map), ground = this.groundSnapshot(map);
        const done = edit(map, tunnels, elevation);
        if (!done) return null;
        this._seal(ground);
        this.undoStack.push({ steps: [{ solidSet: true, solid }, ground] }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        if (done.moved) { this.announce(done.moved); this.refitWater(); }
        this.announceTunnels(done.region || null);
        if (done.run && !done.run.room && tunnels.steep(done.run)) this._flashText(this._tt('Too steep to walk in places: make it longer, or its slope less.'));
        this.refreshStatus(); this.syncHistoryButtons();
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return done;
    }

    fillWithRock(profile = 'cave') {
        const map = this.currentMap(), elevation = this.elevation(), tunnels = this.tunnels();
        if (!map || !elevation || !tunnels || tunnels.get(map)) return;
        const style = profile === 'hall' || profile === 'vault' ? profile : 'cave';
        this.tunnelProfile = style;
        if (style === 'hall') { this.tunnelRough = 0; this.tunnelTwists = 0; }
        else if (style === 'vault') { this.tunnelRough = 0.1; this.tunnelTwists = 0; }
        const bar = typeof window !== 'undefined' ? window.reactor?.buildHotbar : null;
        // On a fresh map with no base floor yet, also assign a sensible floor so carved tunnels/hallways
        // immediately have visible ground underneath and Ground/Path painting works right away.
        let floorName = '';
        if (!this.hasGroundFloor() && elevation.hasNote(map) && bar && typeof bar.groundFloors === 'function') {
            const candidates = bar.groundFloors(style === 'cave');
            if (candidates && candidates.length) floorName = candidates[0];
        }
        const mats = bar?.manager?.()?.materials?.() || [];
        const pickMat = names => names.find(n => mats.some(m => m.name === n)) || '';
        const wallMat = style === 'cave' ? 'Rock' : (pickMat(['Stone', 'Brick', 'Concrete', 'Plaster', 'Wall', 'Metal']) || 'Rock');
        const wallTint = style === 'cave' ? '#8a8074' : '#b8b2a8';
        const prevRoom = floorName ? (map.reactor3d && map.reactor3d.room ? JSON.parse(JSON.stringify(map.reactor3d.room)) : null) : null;
        const done = this._tunnelStep((m, t) => {
            if (t.get(m)) return null;
            t.set(m, Object.assign({ material: wallMat, tint: wallTint, runs: [] }, style !== 'cave' ? { profile: style } : {}));
            if (floorName) elevation.setRoom(m, Object.assign({}, elevation.room(m), { floor: floorName }));
            return {};
        });
        if (done && floorName) {
            const top = this.undoStack[this.undoStack.length - 1];
            if (top && Array.isArray(top.steps)) {
                top.steps.push({ biome: true, label: 'Ground', ground: this.ground()?.snapshot?.(map) || null, foliage: this.foliage()?.snapshot?.(map) || null, room: prevRoom, water: elevation.waterSnapshot(map) });
            }
            this._announceAll();
        }
    }

    /** Take the rock and every tunnel away; the floors dug stay as the map's ground. */
    removeRock() {
        this.cancelTunnel(); this.tunnelSelected = -1;
        this._tunnelStep((map, tunnels) => { if (!tunnels.get(map)) return null; tunnels.set(map, null); return {}; });
    }

    setRockLook(patch) { this._tunnelStep((map, tunnels) => { if (!tunnels.get(map)) return null; tunnels.change(map, patch); return {}; }); }

    /** Starting floor elevation for a new tunnel or room at [x, y]. */
    _tunnelStartFloor(at) {
        if (!this.tunnelFloorAuto && Number.isFinite(Number(this.tunnelFloor))) return Number(this.tunnelFloor);
        const map = this.currentMap(), tunnels = this.tunnels(), elevation = this.elevation();
        if (!map || !at) return 0;
        if (tunnels) {
            let best = null;
            for (const run of tunnels.runs(map)) {
                const n = tunnels.nearest(run, at[0], at[1]);
                if (n && n.d <= n.half + 0.75 && (!best || n.d < best.d)) best = n;
            }
            if (best && Number.isFinite(best.floor)) return Math.round(best.floor * 100) / 100;
        }
        if (elevation) {
            const cx = Math.max(0, Math.min(map.width - 1, Math.floor(at[0])));
            const cy = Math.max(0, Math.min(map.height - 1, Math.floor(at[1])));
            return Math.round(((Number(elevation.at(map, cx, cy)) || 0) + elevation.terrainHeightAt(map, at[0], at[1])) * 100) / 100;
        }
        return 0;
    }

    /** Project 2D or 3D preview points with the current tunnel slope for live 3D ghost feedback. */
    _tunnelPreviewPoints(points) {
        if (!Array.isArray(points) || !points.length) return [];
        const has3d = points.every(p => Number.isFinite(Number(p[2])));
        if (has3d) return points.map(p => [p[0], p[1], Number(p[2])]);
        const start = this._tunnelStartFloor(points[0]);
        let dist = 0;
        const slope = Number(this.tunnelSlope) || 0;
        return points.map((p, i) => {
            if (i > 0) dist += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]);
            return [p[0], p[1], Math.max(-58, Math.min(58, start + slope * dist))];
        });
    }

    /** Dig along `line` ([x, y] or [x, y, floor] points in tiles) with the settings in hand. */
    digTunnel(line, twists = 0, extra = null) {
        const solid = this.solidRock();
        const profile = this.tunnelProfile || (solid && (solid.profile === 'hall' || solid.profile === 'vault') ? solid.profile : 'cave');
        const startFloor = !this.tunnelFloorAuto && Number.isFinite(Number(this.tunnelFloor)) ? Number(this.tunnelFloor) : undefined;
        this._tunnelStep((map, tunnels, elevation) => tunnels.dig(map, elevation, line, Object.assign({
            width: this.tunnelWidth, height: this.tunnelHeight, slope: this.tunnelSlope, twists, rough: this.tunnelRough, profile, seed: Math.random() * 100
        }, startFloor !== undefined ? { startFloor } : {}, extra || {})));
    }

    /** Connect a Custom Opening on the current map to the nearest dug tunnel/room (or dig straight inward). */
    connectTunnelToOpening(openingId) {
        const map = this.currentMap();
        const openings = map?.reactor3d?.surround?.openings;
        const opening = Array.isArray(openings) ? openings.find(o => o && o.id === openingId) : null;
        if (!opening || !this.solidRock()) return null;
        const solid = this.solidRock();
        const profile = this.tunnelProfile || (solid && (solid.profile === 'hall' || solid.profile === 'vault') ? solid.profile : 'cave');
        const done = this._tunnelStep((m, tunnels, elevation) => tunnels.connectOpening(m, elevation, opening, {
            width: this.tunnelWidth, height: this.tunnelHeight, twists: this.tunnelTwists, rough: this.tunnelRough, profile, seed: Math.random() * 100
        }));
        if (done) this.pickTunnel(done.index);
        return done;
    }

    pickTunnel(index) {
        this.tunnelSelected = index;
        const run = this.tunnelRuns()[index];
        if (run) {
            this.tunnelWidth = run.width;
            this.tunnelHeight = run.height;
            this.tunnelRough = run.rough;
            this.tunnelSlope = run.slope || 0;
            this.tunnelProfile = run.profile || (this.solidRock()?.profile) || 'cave';
            if (run.points && run.points[0] && Number.isFinite(Number(run.points[0][2]))) {
                this.tunnelFloor = Math.round(Number(run.points[0][2]) * 100) / 100;
            }
        }
        this._showTunnel(run ? run.points : [], run ? run.width : 0);
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
    }

    /** A setting moved: the tunnel picked takes it, and it is in hand for the next one dug. */
    setTunnel(patch) {
        const names = { width: 'tunnelWidth', height: 'tunnelHeight', rough: 'tunnelRough', slope: 'tunnelSlope', startFloor: 'tunnelFloor', profile: 'tunnelProfile' };
        for (const key of Object.keys(patch)) if (names[key]) this[names[key]] = patch[key];
        if (patch.profile === 'hall') this.tunnelRough = 0;
        if (this.tunnelSelected < 0) return;
        const index = this.tunnelSelected;
        const apply = Object.assign({}, patch, patch.profile === 'hall' ? { rough: 0 } : {});
        const done = this._tunnelStep((map, tunnels, elevation) => tunnels.update(map, elevation, index, apply));
        if (done) this._showTunnel(done.run.points, done.run.width);
    }

    /** Nudge the tunnel slope up or down (works live while dragging, clicking a curve, or editing a selected tunnel). */
    nudgeTunnelSlope(delta) {
        const next = Math.max(-0.55, Math.min(0.55, Math.round(((Number(this.tunnelSlope) || 0) + delta) * 100) / 100));
        this.tunnelSlope = next;
        const pct = Math.round(next * 100);
        const dir = pct > 0 ? this._tt('uphill') : pct < 0 ? this._tt('downhill') : this._tt('level');
        this._flashText(`${this._tt('Slope')} ${pct > 0 ? '+' : ''}${pct}% (${dir})`);
        if (this.tunnelSelected >= 0 && !this._tunnelStroke && !this.tunnelPending()) {
            this.setTunnel({ slope: next });
        } else {
            if (this._tunnelStroke && this.tunnelDraw === 'line' && this._tunnelStroke.points?.length >= 2) {
                this._showTunnel(this._tunnelPreviewPoints(this._tunnelStroke.points), this.tunnelWidth);
            }
            window.reactor?.buildHotbar?.renderTerrainPanel?.();
        }
    }

    removeTunnel(index = this.tunnelSelected) {
        this.tunnelSelected = -1;
        this._showTunnel([], 0);
        this._tunnelStep((map, tunnels) => tunnels.remove(map, index));
    }

    _showTunnel(points, width) {
        const view = window.reactor?.mapEditor3D;
        if (points.length) view?.showRiverGhost?.(points.map(p => (Number.isFinite(Number(p[2])) ? [p[0], p[1], Number(p[2])] : [p[0], p[1]])), width); else view?.hideRiverGhost?.();
    }

    beginTunnel(point) {
        const at = [point.x + 0.5, point.y + 0.5];
        if (!this.solidRock()) { this._flashText(this._tt('Fill the map with rock first.')); return false; }
        if (this.tunnelDraw === 'adjust') {
            const index = this.tunnels().at(this.currentMap(), at[0], at[1]);
            this.pickTunnel(index);
            if (index >= 0) this._tunnelStroke = { bend: index, start: at, last: at };
            return true;
        }
        const startFloor = this._tunnelStartFloor(at);
        if (this.tunnelDraw === 'room') { this._tunnelStroke = { room: true, start: [at[0], at[1], startFloor], last: [at[0], at[1], startFloor] }; return true; }
        if (this.tunnelDraw === 'curve') return this.tunnelCoursePoint(at);
        const first3d = [at[0], at[1], startFloor];
        this._tunnelStroke = { points: [first3d], last: first3d, variedSlope: false, initialSlope: this.tunnelSlope };
        return true;
    }

    dragTunnel(point) {
        const stroke = this._tunnelStroke;
        if (!stroke || !point) return false;
        const at = [point.x + 0.5, point.y + 0.5];
        const stepDist = Math.hypot(at[0] - stroke.last[0], at[1] - stroke.last[1]);
        if (stepDist < 0.25) return false;
        if (stroke.room) {
            const next = [at[0], at[1], stroke.start[2]];
            stroke.last = next;
            this._showTunnel([stroke.start, next], this.tunnelWidth);
            return true;
        }
        if (stroke.bend !== undefined) {
            stroke.last = at;
            const run = this.tunnelRuns()[stroke.bend];
            if (run) this._showTunnel(this.tunnels().bend(run, stroke.start, at[0] - stroke.start[0], at[1] - stroke.start[1]), run.width);
            return true;
        }
        if (this.tunnelDraw === 'line') {
            const totalDist = Math.hypot(at[0] - stroke.points[0][0], at[1] - stroke.points[0][1]);
            const endFloor = Math.max(-58, Math.min(58, (stroke.points[0][2] || 0) + (Number(this.tunnelSlope) || 0) * totalDist));
            const next = [at[0], at[1], endFloor];
            stroke.last = next;
            stroke.points = [stroke.points[0], next];
            this._showTunnel(stroke.points, this.tunnelWidth);
            return true;
        }
        // Free dig: advance height continuously with the live slope so tilting mid-drag climbs/descends smoothly!
        const end = stroke.points[stroke.points.length - 1];
        const segDist = Math.hypot(at[0] - end[0], at[1] - end[1]);
        const liveSlope = Number(this.tunnelSlope) || 0;
        if (Math.abs(liveSlope - (stroke.initialSlope || 0)) > 1e-4) stroke.variedSlope = true;
        const nextFloor = Math.max(-58, Math.min(58, (end[2] || 0) + liveSlope * segDist));
        const next = [at[0], at[1], Math.round(nextFloor * 100) / 100];
        stroke.last = next;
        if (segDist >= 1.5) stroke.points.push(next);
        this._showTunnel(stroke.points.concat([next]), this.tunnelWidth);
        return true;
    }

    endTunnel() {
        const stroke = this._tunnelStroke;
        this._tunnelStroke = null;
        if (stroke.room) {
            this._showTunnel([], 0);
            const dist = Math.hypot(stroke.last[0] - stroke.start[0], stroke.last[1] - stroke.start[1]);
            const extra = { room: true, slope: 0, startFloor: stroke.start[2] };
            if (dist >= 1.5) this.digTunnel([stroke.start.slice(0, 2), stroke.last.slice(0, 2)], 0, extra);
            else this.digTunnel([stroke.start.slice(0, 2)], 0, extra);
            return;
        }
        if (stroke.bend !== undefined) {
            const run = this.tunnelRuns()[stroke.bend], dx = stroke.last[0] - stroke.start[0], dy = stroke.last[1] - stroke.start[1];
            if (!run || Math.hypot(dx, dy) < 0.5) return;
            const done = this._tunnelStep((map, tunnels, elevation) => tunnels.update(map, elevation, stroke.bend, { points: tunnels.bend(run, stroke.start, dx, dy) }));
            if (done) this._showTunnel(done.run.points, done.run.width);
            return;
        }
        this._showTunnel([], 0);
        const line = stroke.points.slice(), end = line[line.length - 1];
        if (stroke.last !== end) line.push(stroke.last);
        const length = this.tunnels().resample(line).length;
        if (length < 3) { this._flashText(this._tt('Drag to dig: a click alone is too short for a tunnel.')); return; }
        if (this.tunnelDraw === 'line') {
            this.digTunnel(line.map(p => [p[0], p[1]]), this.tunnelTwists, { startFloor: line[0][2] });
        } else if (stroke.variedSlope) {
            // Mid-stroke slope changes: preserve each point's 3D climb/descent profile along the free-dig spline.
            const spline = this._tunnelSpline3d(line, 0.8);
            this.digTunnel(spline, 0, { followHeights: true, startFloor: line[0][2] });
        } else {
            this.digTunnel(TerrainManager.splinePoints(line.map(([x, y]) => ({ x, y })), 0.8), 0, { startFloor: line[0][2] });
        }
    }

    /** 3D Catmull-Rom spline over [x, y, floor] points so multi-grade tunnels rise and dip smoothly. */
    _tunnelSpline3d(points, spacing = 0.8) {
        if (!points.length) return [];
        if (points.length === 1) return [[points[0][0], points[0][1], Number(points[0][2]) || 0]];
        const out = [[points[0][0], points[0][1], Number(points[0][2]) || 0]];
        for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
            const steps = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / Math.max(0.1, spacing)));
            const z1 = Number(p1[2]) || 0, z2 = Number(p2[2]) || 0;
            for (let k = 1; k <= steps; k++) {
                const t = k / steps, t2 = t * t, t3 = t2 * t;
                const at = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
                out.push([at(p0[0], p1[0], p2[0], p3[0]), at(p0[1], p1[1], p2[1], p3[1]), z1 + (z2 - z1) * t]);
            }
        }
        return out;
    }

    /** Curve: the next point of the tunnel. Two clicks on one spot dig it, as a road's lay it. */
    tunnelCoursePoint(at) {
        const course = this._tunnelCourse || (this._tunnelCourse = { points: [], clickedAt: 0, variedSlope: false, initialSlope: this.tunnelSlope });
        const now = Date.now(), last = course.points[course.points.length - 1], near = last && Math.hypot(at[0] - last[0], at[1] - last[1]);
        if (last && now - course.clickedAt < 400 && near < 0.75) return this.finishTunnel();
        course.clickedAt = now;
        if (!last || near >= 0.5) {
            const liveSlope = Number(this.tunnelSlope) || 0;
            if (last && Math.abs(liveSlope - (course.initialSlope || 0)) > 1e-4) course.variedSlope = true;
            const z = last
                ? Math.max(-58, Math.min(58, (last[2] || 0) + liveSlope * Math.hypot(at[0] - last[0], at[1] - last[1])))
                : this._tunnelStartFloor(at);
            course.points.push([at[0], at[1], Math.round(z * 100) / 100]);
        }
        this._showTunnel(this._tunnelCurve(course.points), this.tunnelWidth);
        this.syncHistoryButtons();
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    _tunnelCurve(points) { return points.length > 1 ? this._tunnelSpline3d(points, 0.8) : points; }

    tunnelHover(point) {
        if (this.tunnelPending() && point) {
            const pts = this._tunnelCourse.points, last = pts[pts.length - 1];
            const ax = point.x + 0.5, ay = point.y + 0.5;
            const z = last ? Math.max(-58, Math.min(58, (last[2] || 0) + (Number(this.tunnelSlope) || 0) * Math.hypot(ax - last[0], ay - last[1]))) : 0;
            this._showTunnel(this._tunnelCurve(pts.concat([[ax, ay, z]])), this.tunnelWidth);
        }
    }

    finishTunnel() {
        const course = this._tunnelCourse;
        if (!course) return false;
        if (course.points.length < 2) { this._flashText(this._tt('Click at least two points.')); return false; }
        this._tunnelCourse = null;
        this._showTunnel([], 0);
        if (course.variedSlope) {
            this.digTunnel(this._tunnelCurve(course.points), this.tunnelTwists, { followHeights: true, startFloor: course.points[0][2] });
        } else {
            this.digTunnel(TerrainManager.splinePoints(course.points.map(([x, y]) => ({ x, y })), 0.8), this.tunnelTwists, { startFloor: course.points[0][2] });
        }
        return true;
    }

    cancelTunnel() {
        const had = !!this._tunnelCourse;
        this._tunnelCourse = null; this._tunnelStroke = null;
        if (had || this.tunnelSelected >= 0) this._showTunnel([], 0);
        if (had) { this.syncHistoryButtons(); window.reactor?.buildHotbar?.renderTerrainPanel?.(); }
        return had;
    }

    undoTunnelPoint() {
        if (!this._tunnelCourse) return false;
        this._tunnelCourse.points.pop();
        if (!this._tunnelCourse.points.length) return this.cancelTunnel();
        this._showTunnel(this._tunnelCurve(this._tunnelCourse.points), this.tunnelWidth);
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** A curve: Enter digs it, Escape drops it, Backspace takes off its last point. `[` / `]` or PageDown / PageUp tilt the slope down/up live. */
    handleTunnelKey(event) {
        if (this.mode !== 'tunnel') return false;
        if (this.solidRock() && !event.ctrlKey && !event.altKey && !event.metaKey) {
            if (event.key === ']' || event.key === 'PageUp') { this.nudgeTunnelSlope(0.1); return true; }
            if (event.key === '[' || event.key === 'PageDown') { this.nudgeTunnelSlope(-0.1); return true; }
            if (event.key === '0' && (this._tunnelStroke || this.tunnelPending())) { this.nudgeTunnelSlope(-(Number(this.tunnelSlope) || 0)); return true; }
        }
        if (this.tunnelPending()) {
            if (event.key === 'Enter') { this.finishTunnel(); return true; }
            if (event.key === 'Escape') { this.cancelTunnel(); return true; }
            if (event.key === 'Backspace') { this.undoTunnelPoint(); return true; }
        } else if (this.tunnelSelected >= 0) {
            if (event.key === 'Delete' || event.key === 'Backspace') { this.removeTunnel(); return true; }
            if (event.key === 'Escape') { this.pickTunnel(-1); return true; }
        }
        return false;
    }

    // ---- Foliage ------------------------------------------------------------

    /** A foliage stroke starts: one undo step for the whole of it; the first dab lands at once. */
    /** Erasing with a foliage brush (the Erase action). */
    get foliageErase() { return this.foliageAction === 'erase'; }
    set foliageErase(on) { this.foliageAction = on ? 'erase' : this.foliageAction === 'erase' || !this.foliageAction ? 'paint' : this.foliageAction; }

    /**
     * Pick: the look of what grows under a point (a bush's colors for the Bush) taken into hand, to paint more of it
     * or recolor others like it; then back to Paint. False when nothing of the kind grows there.
     */
    pickFoliage(point) {
        const map = this.currentMap(), foliage = this.foliage();
        if (!map || !foliage || !point) return false;
        const cx = point.x + 0.5, cy = point.y + 0.5;
        if (this.mode === 'bush') {
            const bush = foliage.bushAt(map, cx, cy, Math.max(1, this.radius * 0.5));
            if (!bush) { this._flashText(this._tt('No bush there to pick.')); return false; }
            this.bushColour = bush.colour || '';
            this.bushBloom = bush.bloom || '';
            if (bush.size) this.bushSize = bush.size;
            this.bushTall = bush.tall || 1;
        } else {
            const look = foliage.lookAt(map, this.mode, Math.floor(cx), Math.floor(cy));
            if (!look) { this._flashText(this._tt('Nothing of this kind grows there to pick.')); return false; }
            this.foliageLook[this.mode] = look;
        }
        this.foliagePalette = null;
        this.foliageAction = 'paint';
        window.reactor?.buildHotbar?.renderFoliagePanel?.();
        return true;
    }

    beginFoliage(point) {
        const map = this.currentMap(), foliage = this.foliage();
        if (!map || !foliage || !point) return false;
        if (this.foliageAction === 'pick' && this.mode !== TerrainManager.FOLIAGE_ERASER) { this.pickFoliage(point); return false; }
        this._foliageStroke = { saved: foliage.snapshot(map), region: null, last: null, travelled: 0 };
        return this.foliageDab(point, true);
    }

    foliageDab(point, first) {
        const map = this.currentMap(), foliage = this.foliage(), stroke = this._foliageStroke;
        if (!map || !foliage || !stroke) return false;
        const cx = point.x + 0.5, cy = point.y + 0.5;
        let changed = null;
        if (this.mode === TerrainManager.FOLIAGE_ERASER) {
            // Single-pass crisp erase across every foliage layer and bush inside the brush radius.
            const last = stroke.last, spacing = Math.max(0.35, this.radius * 0.3);
            if (!first && last && Math.hypot(cx - last.x, cy - last.y) < spacing) return false;
            changed = typeof foliage.eraseAll === 'function'
                ? foliage.eraseAll(map, cx, cy, this.radius)
                : null;
            stroke.last = { x: cx, y: cy };
        } else if (this.mode === 'bush' && this.foliageAction === 'recolor') {
            // The bushes the brush passes over take the leaves and blossom in hand.
            const last = stroke.last, spacing = Math.max(0.35, this.radius * 0.3);
            if (!first && last && Math.hypot(cx - last.x, cy - last.y) < spacing) return false;
            if (foliage.recolorBushes(map, cx, cy, this.radius, { colour: this.bushColour, bloom: this.bushBloom })) changed = { x0: Math.floor(cx - this.radius - 3), y0: Math.floor(cy - this.radius - 3), x1: Math.ceil(cx + this.radius + 3), y1: Math.ceil(cy + this.radius + 3) };
            stroke.last = { x: cx, y: cy };
        } else if (this.mode === 'bush') {
            if (this.foliageErase) {
                // Match the displayed brush ring truthfully (full this.radius, not half).
                if (foliage.removeBushes(map, cx, cy, this.radius)) changed = { x0: Math.floor(cx - this.radius), y0: Math.floor(cy - this.radius), x1: Math.ceil(cx + this.radius), y1: Math.ceil(cy + this.radius) };
            } else {
                const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
                const cellX = Math.floor(cx), cellY = Math.floor(cy);
                if (R?.groundBareAt?.(map, cellX, cellY)) { if (first) this._flashText(this._tt('Nothing grows on this bare ground — allow plants in the panel or Ground settings.')); return false; }
                if (R?.pieceOnGround?.(map, cellX, cellY)) { if (first) this._flashText(this._tt('A building piece is covering the ground there.')); return false; }
                // A click stands one bush; a drag one every bush's width of travel, scattered over the brush when they vary.
                const last = stroke.last, step = Math.max(0.8, this.bushSize * 1.1);
                if (!first && last && Math.hypot(cx - last.x, cy - last.y) < step) return false;
                const vary = this.bushVary, r = vary && !first ? Math.random() * this.radius * 0.5 : 0, a = Math.random() * Math.PI * 2;
                const size = vary ? this.bushSize * (0.75 + Math.random() * 0.5) : this.bushSize;
                const bush = foliage.addBush(map, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, size, colour: this.bushColour || undefined, bloom: this.bushBloom || undefined, tall: Math.max(0.5, Math.min(2.5, (this.bushTall || 1) * (vary ? 0.85 + Math.random() * 0.35 : 1))) });
                if (bush) changed = { x0: Math.floor(bush.x - bush.size), y0: Math.floor(bush.y - bush.size), x1: Math.ceil(bush.x + bush.size), y1: Math.ceil(bush.y + bush.size) };
                stroke.last = { x: cx, y: cy };
            }
        } else {
            const last = stroke.last, spacing = Math.max(0.35, this.radius * 0.3);
            if (!first && last && Math.hypot(cx - last.x, cy - last.y) < spacing) return false;
            const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
            // On the first dab of Paint, check if ANY cell under the brush can actually grow this plant;
            // if every cell is blocked (bare ground, underwater, steep cliff, or building piece), tell the author why!
            if (first && this.foliageAction === 'paint' && !this.foliageErase && R?.foliageCellOpen) {
                const rad = Math.max(0.5, this.radius);
                let anyOpen = false, sawBare = false, sawPiece = false;
                for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(map.height - 1, Math.floor(cy + rad)) && !anyOpen; y++) {
                    for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(map.width - 1, Math.floor(cx + rad)); x++) {
                        if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > rad) continue;
                        if (R.foliageCellOpen(map, x, y, this.mode) >= 0) { anyOpen = true; break; }
                        if (R.groundBareAt?.(map, x, y)) sawBare = true;
                        if (R.pieceOnGround?.(map, x, y)) sawPiece = true;
                    }
                }
                if (!anyOpen) {
                    const reason = sawBare
                        ? this._tt('Nothing grows on this bare ground — click "Allow plants" in the panel.')
                        : sawPiece
                            ? this._tt('Plants cannot grow under building pieces there.')
                            : this._tt('Cannot grow here (too steep or underwater).');
                    this._flashText(reason);
                    return false;
                }
            }
            const look = this.foliageLook[this.mode] || {};
            // Recolor moves what already grows under the brush to the look in hand; Paint and Erase change how thick it grows.
            changed = this.foliageAction === 'recolor'
                ? foliage.recolor(map, this.mode, cx, cy, { radius: this.radius, settings: look })
                : foliage.paint(map, this.mode, cx, cy, { radius: this.radius, strength: this.strength, level: this.foliageLevel, erase: this.foliageErase, settings: look });
            stroke.last = { x: cx, y: cy };
        }
        if (!changed) return false;
        const seen = stroke.region;
        stroke.region = seen ? { x0: Math.min(seen.x0, changed.x0), y0: Math.min(seen.y0, changed.y0), x1: Math.max(seen.x1, changed.x1), y1: Math.max(seen.y1, changed.y1) } : changed;
        this.announceFoliage(changed);
        return true;
    }

    endFoliage() {
        const stroke = this._foliageStroke;
        this._foliageStroke = null;
        if (!stroke || !stroke.region) return;
        if (typeof window !== 'undefined' && this.mode !== TerrainManager.FOLIAGE_ERASER && this.foliageAction === 'paint' && !this.foliageErase) window.RRAchievements?.earn('GROW_FOLIAGE');
        this.undoStack.push({ foliage: stroke.saved, foliageSet: true }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.syncHistoryButtons();
    }

    /** The map's wind (direction in degrees, strength), one undo step each change. */
    setWind(patch) {
        const map = this.currentMap(), foliage = this.foliage();
        if (!map || !foliage) return false;
        const saved = foliage.snapshot(map);
        if (!foliage.setWind(map, patch)) { this._flash('foliage.windNeedsFoliage'); return false; }
        this.undoStack.push({ foliage: saved, foliageSet: true }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.announceFoliage(null);
        return true;
    }

    /** Foliage changed where it says (cells), or everywhere: the 3D view grows those chunks again. */
    announceFoliage(region) {
        this.syncHistoryButtons();
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id, foliage: true, region: region || null } }));
    }

    // ---- Ground types ------------------------------------------------------

    /** The map's ground types as stored, and the one in hand (null when the map has none). */
    groundTypes() { const map = this.currentMap(), ground = this.ground(); return map && ground ? ground.types(map) : []; }
    groundTypeInHand() { const types = this.groundTypes(); if (this.groundType >= types.length) this.groundType = Math.max(0, types.length - 1); return types[this.groundType] || null; }

    /** One undo step round a change to the ground types; `structure` says the types themselves changed (the view builds again). */
    _groundStep(change, structure = true) {
        const map = this.currentMap(), ground = this.ground();
        if (!map || !ground) return false;
        const saved = ground.snapshot(map);
        const result = change(map, ground);
        if (result === false || result === -1 || result === null) return result;
        this.undoStack.push({ groundPaint: saved, groundSet: true }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.announceGround(null, structure);
        return result;
    }

    /** A new type from a preset or a material; it becomes the one in hand. -1 when the map has as many as it may. */
    addGroundType(source) {
        const index = this._groundStep((map, ground) => ground.addType(map, source));
        if (index >= 0) { this.groundType = index; this.groundErase = false; }
        else if (index === -1) this._flashText(this._tt('A map holds {count} ground types. Remove one under Ground › Edit this ground, or paint with one the map has.').replace('{count}', this.ground()?.MAX || 64));
        return index;
    }

    /** Change the type in hand: 'live' while a color or slider moves (one step gathered), 'commit' when it lets go. */
    editGroundType(patch, phase = 'commit') {
        const map = this.currentMap(), ground = this.ground(), index = this.groundType;
        if (!map || !ground || !ground.types(map)[index]) return false;
        if (phase !== 'live' && !this._groundSnapshot && !Object.keys(patch || {}).length) return false;
        if (!this._groundSnapshot) this._groundSnapshot = { saved: ground.snapshot(map), structure: false };
        if (patch && 'material' in patch) this._groundSnapshot.structure = true;
        if (patch && Object.keys(patch).length) ground.updateType(map, index, patch);
        if (phase === 'live') { this.announceGround(null, this._groundSnapshot.structure); return true; }
        const gathered = this._groundSnapshot;
        this._groundSnapshot = null;
        this.undoStack.push({ groundPaint: gathered.saved, groundSet: true }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.announceGround(null, gathered.structure);
        return true;
    }

    removeGroundType() {
        const removed = this._groundStep((map, ground) => ground.removeType(map, this.groundType));
        if (removed) this.groundType = Math.max(0, this.groundType - 1);
        return removed;
    }

    /**
     * The type in hand (or, erasing, none) wherever rules hold, as paint-ground.cjs fills by rule: `maxSlope` and
     * `minSlope` (rise per tile), `minHeight` and `maxHeight` (tiles), `water` ('near' within `waterReach` cells,
     * 'away' beyond it) and `patchy` (0-1: the edge broken into natural patches). One undo step; the cells changed.
     */
    fillGroundWhere(rules = this.groundRules || {}) {
        const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null, elevation = this.elevation();
        return this._groundStep((map, ground) => {
            if (!R) return null;
            const W = map.width, H = map.height;
            const num = key => (rules[key] === '' || rules[key] === null || rules[key] === undefined || !Number.isFinite(Number(rules[key])) ? null : Number(rules[key]));
            const height = (x, y) => (R.elevationAt ? R.elevationAt(map, x, y) : 0) + R.terrainHeightAt(map, x + 0.5, y + 0.5);
            const slope = (x, y) => {
                const a = R.terrainHeightAt(map, x, y), b = R.terrainHeightAt(map, x + 1, y), c = R.terrainHeightAt(map, x, y + 1), d = R.terrainHeightAt(map, x + 1, y + 1);
                return Math.max(Math.abs(b - a + d - c) / 2, Math.abs(c - a + d - b) / 2);
            };
            // Cells from the nearest water, out to the reach asked (a breadth-first walk from every wet cell).
            let wet = null;
            const reach = Math.max(1, Math.min(48, num('waterReach') ?? 3));
            if (rules.water === 'near' || rules.water === 'away') {
                wet = new Float32Array(W * H).fill(Infinity);
                const queue = [];
                for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (elevation.waterAt(map, x, y)) { wet[y * W + x] = 0; queue.push(y * W + x); }
                for (let head = 0; head < queue.length; head++) {
                    const i = queue[head], x = i % W, y = (i - x) / W, d = wet[i] + 1;
                    if (d > reach + 2) continue;
                    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
                        if (nx < 0 || ny < 0 || nx >= W || ny >= H || wet[ny * W + nx] <= d) continue;
                        wet[ny * W + nx] = d; queue.push(ny * W + nx);
                    }
                }
            }
            const patchy = Math.max(0, Math.min(1, num('patchy') || 0)), seed = (Number(rules.seed) || 1) * 13.37;
            const hash = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7 + seed) * 43758.5453; return v - Math.floor(v); };
            const noise = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
                return (hash(ix, iy) * (1 - sx) + hash(ix + 1, iy) * sx) * (1 - sy) + (hash(ix, iy + 1) * (1 - sx) + hash(ix + 1, iy + 1) * sx) * sy; };
            const count = ground.fill(map, this.groundErase ? -1 : this.groundType, (x, y) => {
                const s = num('maxSlope') !== null || num('minSlope') !== null ? slope(x, y) : 0;
                if (num('maxSlope') !== null && s > num('maxSlope')) return false;
                if (num('minSlope') !== null && s < num('minSlope')) return false;
                if (num('maxHeight') !== null || num('minHeight') !== null) {
                    const h = height(x, y);
                    if (num('maxHeight') !== null && h > num('maxHeight')) return false;
                    if (num('minHeight') !== null && h < num('minHeight')) return false;
                }
                const wander = patchy ? (noise(x / 7, y / 7) - 0.5) * 2 * patchy : 0;
                if (rules.water === 'near' && wet[y * W + x] > reach * (1 + wander * 0.6)) return false;
                if (rules.water === 'away' && wet[y * W + x] <= reach) return false;
                if (patchy && rules.water !== 'near' && wander < 0) return false;
                return true;
            }, this.groundLevel);
            return count || null;
        }, false);
    }

    /** The type in hand over the whole map (or, erasing, every type off it). */
    fillGround() {
        return this._groundStep((map, ground) => ground.fill(map, this.groundErase ? -1 : this.groundType, null, this.groundLevel) || null, false);
    }

    beginGround(point) {
        const map = this.currentMap(), ground = this.ground();
        if (!map || !ground || !point) return false;
        if (this._groundSnapshot) this.editGroundType({}, 'commit');
        if (!this.groundErase && !this.groundTypeInHand()) { this._flashText(this._tt('Add a ground type first.')); return false; }
        this._groundStroke = { saved: ground.snapshot(map), region: null, last: null, trail: [],
            start: this.groundShape === 'rect' ? { x: Math.floor(point.x + 0.5), y: Math.floor(point.y + 0.5) } : null,
            line: this.groundShape === 'line' ? { x: point.x + 0.5, y: point.y + 0.5 } : null };
        return this.groundDab(point, true);
    }

    /** The Ground brush's dabs as paintMany takes them. */
    groundBrush() { return { radius: this.radius, strength: this.strength, level: this.groundLevel, soft: this.groundSoft, erase: this.groundErase }; }

    /** A straight stroke of ground from where the drag began to the pointer, laid again from the paint as it was. */
    groundLine(point) {
        const map = this.currentMap(), ground = this.ground(), stroke = this._groundStroke;
        const at = { x: point.x + 0.5, y: point.y + 0.5 }, from = stroke.line;
        if (stroke.last && Math.hypot(at.x - stroke.last.x, at.y - stroke.last.y) < 0.25) return false;
        const before = stroke.last || from;
        stroke.last = at;
        ground.restore(map, stroke.saved);
        const spacing = Math.max(0.35, this.radius * 0.3);
        const changed = ground.paintMany(map, this.groundType, [[from.x, from.y]].concat(TerrainManager.strokePoints(from, at, spacing)), this.groundBrush());
        stroke.trail = [from, at];
        const reach = this.radius + 1;
        const box = { x0: Math.floor(Math.min(from.x, at.x, before.x) - reach), y0: Math.floor(Math.min(from.y, at.y, before.y) - reach),
            x1: Math.ceil(Math.max(from.x, at.x, before.x) + reach), y1: Math.ceil(Math.max(from.y, at.y, before.y) + reach) };
        const seen = stroke.region;
        stroke.region = seen ? { x0: Math.min(seen.x0, box.x0), y0: Math.min(seen.y0, box.y0), x1: Math.max(seen.x1, box.x1), y1: Math.max(seen.y1, box.y1) } : box;
        this.announceGround(box, false);
        return !!changed;
    }

    groundDab(point, first) {
        const map = this.currentMap(), ground = this.ground(), stroke = this._groundStroke;
        if (!map || !ground || !stroke) return false;
        if (stroke.start) return this.groundRect(point);
        if (stroke.line) return this.groundLine(point);
        const cx = point.x + 0.5, cy = point.y + 0.5, last = stroke.last, spacing = Math.max(0.35, this.radius * 0.3);
        if (!first && last && Math.hypot(cx - last.x, cy - last.y) < spacing) return false;
        // Dabs all the way from the last one, however fast the pointer went: a stroke is never a dotted line.
        const points = TerrainManager.strokePoints(first ? null : last, { x: cx, y: cy }, spacing);
        stroke.last = { x: cx, y: cy };
        if (stroke.trail) stroke.trail.push({ x: cx, y: cy });
        const changed = ground.paintMany(map, this.groundType, points, this.groundBrush());
        if (!changed) return false;
        const seen = stroke.region;
        stroke.region = seen ? { x0: Math.min(seen.x0, changed.x0), y0: Math.min(seen.y0, changed.y0), x1: Math.max(seen.x1, changed.x1), y1: Math.max(seen.y1, changed.y1) } : changed;
        this.announceGround(changed, false);
        return true;
    }

    /** The points from `a` (excluded; null for none) to `b`, `spacing` apart: [[x, y]...]. */
    static strokePoints(a, b, spacing) {
        if (!a) return [[b.x, b.y]];
        const d = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, Math.ceil(d / Math.max(0.1, spacing))), out = [];
        for (let i = 1; i <= steps; i++) out.push([a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps]);
        return out;
    }

    /** A smooth line through `points` ({x, y}, tiles), a point every `spacing`: a Catmull-Rom curve, its ends where clicked. */
    static splinePoints(points, spacing = 0.4) {
        if (!points.length) return [];
        if (points.length === 1) return [[points[0].x, points[0].y]];
        const out = [[points[0].x, points[0].y]];
        for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
            const steps = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / Math.max(0.1, spacing)));
            for (let k = 1; k <= steps; k++) {
                const t = k / steps, t2 = t * t, t3 = t2 * t;
                const at = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
                out.push([at(p0.x, p1.x, p2.x, p3.x), at(p0.y, p1.y, p2.y, p3.y)]);
            }
        }
        return out;
    }

    /** Whether a curved road is being clicked out. */
    pathPending() { return !!(this._pathCurve && this._pathCurve.points.length); }

    /** A click on the ground in Curve: the next point of the road; it is drawn through every point so far. */
    pathCurvePoint(point) {
        const map = this.currentMap(), ground = this.ground();
        if (!map || !ground || !point) return false;
        if (!this._pathCurve) {
            // Snapshot BEFORE silently creating a new road ground type so Esc cancels cleanly with zero orphaned type
            // and Ctrl+Z undoes both road paint + auto-created type in one step.
            const beforeTypes = ground.snapshot(map);
            const res = this.pathTypeIndex(true);
            if (res.index < 0) return false;
            const afterTypes = ground.snapshot(map);
            if (res.created) this.announceGround(null, true);
            this._pathCurve = { saved: afterTypes, undoSaved: beforeTypes, typesChanged: res.created, points: [], index: res.index, region: null };
        }
        // Two clicks on one spot lay it, as a river's do.
        const at = { x: point.x + 0.5, y: point.y + 0.5 }, now = Date.now(), last = this._pathCurve.points[this._pathCurve.points.length - 1];
        if (last && now - (this._pathCurve.clickedAt || 0) < 400 && Math.hypot(at.x - last.x, at.y - last.y) < 0.75) return this.finishPath();
        this._pathCurve.clickedAt = now;
        if (!last || Math.hypot(at.x - last.x, at.y - last.y) >= 0.5) this._pathCurve.points.push(at);
        this._pathCurve.hover = null;
        this._drawPathCurve(null);
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** Paint the curve as it stands (and on to the pointer, `extra`, while it is clicked out), from the paint before it. */
    _drawPathCurve(extra) {
        const map = this.currentMap(), ground = this.ground(), curve = this._pathCurve;
        if (!map || !ground || !curve) return;
        ground.restore(map, curve.saved);
        const points = extra ? curve.points.concat([extra]) : curve.points;
        const changed = ground.paintMany(map, curve.index, TerrainManager.splinePoints(points, Math.max(0.3, this.pathBrush().radius * 0.4)), this.pathBrush());
        const was = curve.region;
        const now = changed || was;
        curve.region = changed && was ? { x0: Math.min(was.x0, changed.x0), y0: Math.min(was.y0, changed.y0), x1: Math.max(was.x1, changed.x1), y1: Math.max(was.y1, changed.y1) } : now;
        // What the last drawing covered is drawn again too, so a shorter curve leaves nothing of a longer one.
        this.announceGround(curve.region || null, false);
    }

    /** The pointer over the ground while a curve is clicked out: the road drawn on to it. */
    pathHover(point) {
        const curve = this._pathCurve;
        if (!curve || !curve.points.length || !point) return;
        const at = { x: point.x + 0.5, y: point.y + 0.5 };
        if (curve.hover && Math.hypot(at.x - curve.hover.x, at.y - curve.hover.y) < 0.5) return;
        curve.hover = at;
        this._drawPathCurve(at);
    }

    /** Lay the curve clicked out: one undo step, the ground levelled under it when asked. */
    finishPath() {
        const curve = this._pathCurve;
        if (!curve) return false;
        this._pathCurve = null;
        if (!curve.points.length) return false;
        this._pathCurve = curve; this._drawPathCurve(null); this._pathCurve = null;
        const paintStep = curve.typesChanged ? { ground: curve.undoSaved, groundSet: true } : { groundPaint: curve.saved, groundSet: true };
        const levelStep = this.pathLevel ? this.levelUnderPath(TerrainManager.splinePoints(curve.points, 0.5).map(([x, y]) => ({ x, y })), this.pathWidth) : null;
        this.undoStack.push(levelStep ? { steps: [paintStep, levelStep] } : paintStep); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.announceFoliage(curve.region);
        this._relayGroundCaps();
        this.syncHistoryButtons();
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** Drop the curve being clicked out: the ground's paint (and any auto-added road type) as it was. */
    cancelPath() {
        const curve = this._pathCurve;
        if (!curve) return false;
        this._pathCurve = null;
        const map = this.currentMap(), ground = this.ground();
        if (map && ground) {
            ground.restore(map, curve.typesChanged ? curve.undoSaved : curve.saved);
            this.announceGround(curve.typesChanged ? null : (curve.region || null), !!curve.typesChanged);
        }
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** Take the last point off the curve being clicked out (the curve goes when none is left). */
    undoPathPoint() {
        const curve = this._pathCurve;
        if (!curve) return false;
        curve.points.pop();
        if (!curve.points.length) return this.cancelPath();
        this._drawPathCurve(null);
        window.reactor?.buildHotbar?.renderTerrainPanel?.();
        return true;
    }

    /** Enter lays the curve, Escape drops it, Backspace takes off its last point. */
    handlePathKey(event) {
        if (this.mode !== 'path' || !this.pathPending()) return false;
        if (event.key === 'Enter') { this.finishPath(); return true; }
        if (event.key === 'Escape') { this.cancelPath(); return true; }
        if (event.key === 'Backspace') { this.undoPathPoint(); return true; }
        return false;
    }

    /**
     * Level the ground under a road (its middle through `trail`, {x, y} in tiles): along it the ground's own rise
     * smoothed, so it still climbs a hill but has no bumps; across it flat, `width` wide, with a shoulder as wide
     * again that eases into the land beside it. Returns the sealed ground step (for the road's undo), or null.
     */
    levelUnderPath(trail, width) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !Array.isArray(trail) || !trail.length) return null;
        const step = this.groundSnapshot(map);
        const grid = elevation.ensureTerrain(map);
        if (!grid) return null;
        const W = map.width, H = map.height, stride = W + 1;
        const heightAt = (x, z) => {
            const cx = Math.max(0, Math.min(W, x)), cz = Math.max(0, Math.min(H, z));
            const x0 = Math.min(W - 1, Math.floor(cx)), z0 = Math.min(H - 1, Math.floor(cz)), fx = cx - x0, fz = cz - z0;
            const g = (i, j) => Number(grid[(z0 + j) * stride + x0 + i]) || 0;
            return (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fz) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fz;
        };
        // The middle every half tile, its heights, then smoothed along the road.
        const line = [];
        for (let i = 0; i < trail.length; i++) {
            const a = trail[i], b = trail[i + 1];
            line.push(a);
            if (!b) break;
            const steps = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 0.5);
            for (let k = 1; k < steps; k++) line.push({ x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps });
        }
        const raw = line.map(p => heightAt(p.x, p.y));
        const reach = Math.max(2, Math.round(width * 1.5 / 0.5));
        const sums = [0]; for (const h of raw) sums.push(sums[sums.length - 1] + h);
        const smooth = raw.map((_, i) => { const a = Math.max(0, i - reach), b = Math.min(raw.length, i + reach + 1); return (sums[b] - sums[a]) / (b - a); });
        const half = Math.max(0.5, width / 2), shoulder = Math.max(1, width / 2), far = half + shoulder;
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const p of line) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y); }
        const vx0 = Math.max(0, Math.floor(x0 - far)), vx1 = Math.min(W, Math.ceil(x1 + far)), vz0 = Math.max(0, Math.floor(z0 - far)), vz1 = Math.min(H, Math.ceil(z1 + far));
        let moved = false;
        for (let z = vz0; z <= vz1; z++) for (let x = vx0; x <= vx1; x++) {
            // The nearest point of the road's middle: its smoothed height, and how far off it this corner is.
            let best = Infinity, target = 0;
            for (let i = 0; i < line.length; i++) { const d = (line[i].x - x) ** 2 + (line[i].y - z) ** 2; if (d < best) { best = d; target = smooth[i]; } }
            const d = Math.sqrt(best);
            if (d >= far) continue;
            const t = d <= half ? 1 : 1 - (d - half) / shoulder, f = t * t * (3 - 2 * t);
            const i = z * stride + x, was = Number(grid[i]) || 0, now = Math.round((was + (target - was) * f) * 1000) / 1000;
            if (now !== was) { grid[i] = now; moved = true; }
        }
        if (!moved) return null;
        if (!elevation.hasTerrain(map)) elevation.clearTerrain(map);
        this._seal(step);
        const region = { x0: vx0, x1: vx1, z0: vz0, z1: vz1 };
        this.announce(region);
        if (!this.refitWater() && this._reachesWater(region)) this.announce(null, true);
        this._relayPieces(region);
        return step;
    }

    /**
     * Level the ground under a stroke of the Ground tool: a filled rectangle flat at its own average height, an outline
     * or a line or brush stroke as a road along it (levelUnderPath). Returns the sealed step, or null.
     */
    levelUnderGround(stroke) {
        if (stroke.rect) {
            const r = stroke.rect, band = Math.max(1, Math.round(this.radius));
            if (this.groundRectFill !== 'edge') return this.levelUnderArea(r);
            // Round the edge's middle, closed.
            const m = band / 2, a = { x: r.x0 + m, y: r.y0 + m }, b = { x: r.x1 + 1 - m, y: r.y0 + m }, c = { x: r.x1 + 1 - m, y: r.y1 + 1 - m }, d = { x: r.x0 + m, y: r.y1 + 1 - m };
            return this.levelUnderPath([a, b, c, d, a], band);
        }
        return stroke.trail && stroke.trail.length ? this.levelUnderPath(stroke.trail, Math.max(1, this.radius * 2)) : null;
    }

    /** Level a rectangle of cells flat at its average height, easing back into the land over a shoulder. The sealed step, or null. */
    levelUnderArea(rect, shoulder = 2) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !rect) return null;
        const step = this.groundSnapshot(map);
        const grid = elevation.ensureTerrain(map);
        if (!grid) return null;
        const W = map.width, H = map.height, stride = W + 1;
        // Its corners run from x0 to x1 + 1: the target is their mean.
        let sum = 0, n = 0;
        for (let z = rect.y0; z <= rect.y1 + 1; z++) for (let x = rect.x0; x <= rect.x1 + 1; x++) { sum += Number(grid[z * stride + x]) || 0; n++; }
        const target = n ? sum / n : 0;
        const vx0 = Math.max(0, rect.x0 - shoulder), vx1 = Math.min(W, rect.x1 + 1 + shoulder), vz0 = Math.max(0, rect.y0 - shoulder), vz1 = Math.min(H, rect.y1 + 1 + shoulder);
        let moved = false;
        for (let z = vz0; z <= vz1; z++) for (let x = vx0; x <= vx1; x++) {
            const dx = Math.max(rect.x0 - x, 0, x - (rect.x1 + 1)), dz = Math.max(rect.y0 - z, 0, z - (rect.y1 + 1)), d = Math.hypot(dx, dz);
            if (d >= shoulder) continue;
            const t = 1 - d / shoulder, f = t * t * (3 - 2 * t);
            const i = z * stride + x, was = Number(grid[i]) || 0, now = Math.round((was + (target - was) * f) * 1000) / 1000;
            if (now !== was) { grid[i] = now; moved = true; }
        }
        if (!moved) return null;
        if (!elevation.hasTerrain(map)) elevation.clearTerrain(map);
        this._seal(step);
        const region = { x0: vx0, x1: vx1, z0: vz0, z1: vz1 };
        this.announce(region);
        if (!this.refitWater() && this._reachesWater(region)) this.announce(null, true);
        this._relayPieces(region);
        return step;
    }

    /**
     * Flatten's Line and Rectangle: from the ground as the stroke found it, the corners in the shape (a Line as wide
     * as the brush, a Rectangle between the cells dragged across) made level at the stroke's height, a shoulder
     * half the brush wide easing into the land round it. Laid again as the pointer moves.
     */
    flattenShapeAt(point) {
        const map = this.currentMap(), elevation = this.elevation(), stroke = this._stroke;
        const at = { x: point.x + 0.5, y: point.y + 0.5 }, start = stroke.shape.start;
        if (stroke.last && Math.abs(stroke.last.x - point.x) < 0.25 && Math.abs(stroke.last.y - point.y) < 0.25) return false;
        stroke.last = { x: point.x, y: point.y };
        elevation.restoreTerrain(map, stroke.base);
        const grid = elevation.ensureTerrain(map);
        if (!grid) return false;
        const W = map.width, H = map.height, stride = W + 1, target = stroke.reference;
        const shoulder = Math.max(1, this.radius / 2);
        let distance, box;
        if (stroke.shape.kind === 'rect') {
            // Corner to corner of the cells under the two ends, whole cells.
            const x0 = Math.floor(Math.min(start.x, at.x)), x1 = Math.floor(Math.max(start.x, at.x)) + 1, z0 = Math.floor(Math.min(start.y, at.y)), z1 = Math.floor(Math.max(start.y, at.y)) + 1;
            distance = (x, z) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
            box = { x0, x1, z0, z1 };
        } else {
            const half = Math.max(0.5, this.radius), dx = at.x - start.x, dz = at.y - start.y, len2 = dx * dx + dz * dz;
            distance = (x, z) => { const t = len2 ? Math.max(0, Math.min(1, ((x - start.x) * dx + (z - start.y) * dz) / len2)) : 0; return Math.max(0, Math.hypot(x - start.x - t * dx, z - start.y - t * dz) - half); };
            box = { x0: Math.floor(Math.min(start.x, at.x) - half), x1: Math.ceil(Math.max(start.x, at.x) + half), z0: Math.floor(Math.min(start.y, at.y) - half), z1: Math.ceil(Math.max(start.y, at.y) + half) };
        }
        const vx0 = Math.max(0, Math.floor(box.x0 - shoulder)), vx1 = Math.min(W, Math.ceil(box.x1 + shoulder)), vz0 = Math.max(0, Math.floor(box.z0 - shoulder)), vz1 = Math.min(H, Math.ceil(box.z1 + shoulder));
        for (let z = vz0; z <= vz1; z++) for (let x = vx0; x <= vx1; x++) {
            const d = distance(x, z);
            if (d >= shoulder) continue;
            const t = 1 - d / shoulder, f = t * t * (3 - 2 * t), i = z * stride + x, was = Number(grid[i]) || 0;
            grid[i] = Math.round((was + (target - was) * f) * 1000) / 1000;
        }
        const region = { x0: vx0, x1: vx1, z0: vz0, z1: vz1 }, seen = stroke.region;
        stroke.region = seen ? { x0: Math.min(seen.x0, region.x0), x1: Math.max(seen.x1, region.x1), z0: Math.min(seen.z0, region.z0), z1: Math.max(seen.z1, region.z1) } : region;
        stroke.moved = true;
        this.announce(stroke.region);
        return true;
    }

    /** A road's look as the Path tool holds it: `{ material, tint, scale, name }` (tint '' for none, scale null for the material's own). */
    static pathLookOf(source) {
        const tint = String(source && source.tint || '').toLowerCase();
        const scale = Number(source && source.scale);
        return { material: String(source && source.material || 'Dirt'), tint: /^#[0-9a-f]{6}$/.test(tint) && tint !== '#ffffff' ? tint : '',
            scale: Number.isFinite(scale) && scale > 0 ? scale : null, name: String(source && source.name || '') };
    }

    /** Whether a ground type (or a preset) looks as the road in hand: the same material, tint and scale. */
    static samePathLook(a, b) {
        const x = TerrainManager.pathLookOf(a), y = TerrainManager.pathLookOf(b);
        return x.material === y.material && x.tint === y.tint && x.scale === y.scale;
    }

    /** Take a road's look into hand: a preset, one of the map's grounds, or a change to the material, tint or scale. */
    setPathLook(patch) {
        this.pathLook = TerrainManager.pathLookOf(Object.assign({}, this.pathLook, patch || {}));
        // A look changed by hand is no longer the preset or ground it came from: it is named after its material.
        if (patch && !('name' in patch)) this.pathLook.name = '';
        return this.pathLook;
    }

    /** Ensure a ground type for the current Path surface exists (silently, without pushing a separate undo step). */
    pathTypeIndex(silent = false) {
        const look = this.pathLook || TerrainManager.pathLookOf(TerrainManager.PATH_SURFACES[0]);
        const found = this.groundTypes().findIndex(type => TerrainManager.samePathLook(type, look));
        if (found >= 0) return { index: found, created: false };
        const preset = TerrainManager.PATH_SURFACES.find(surface => TerrainManager.samePathLook(surface, look));
        const taken = new Set(this.groundTypes().map(type => type.name || type.material));
        let name = look.name || (preset ? preset.name : look.material + ' road');
        for (let n = 2; taken.has(name); n++) name = (look.name || (preset ? preset.name : look.material + ' road')) + ' ' + n;
        if (silent) {
            const map = this.currentMap(), ground = this.ground();
            if (!map || !ground) return { index: -1, created: false };
            const types = ground.types(map);
            if (types.length >= ground.MAX) { this._flashText(this._tt('This map already has the most grounds allowed.')); return { index: -1, created: false }; }
            const record = ground.typeRecord({ name, material: look.material, tint: look.tint, scale: look.scale, bare: true, paint: '' });
            if (!record) return { index: -1, created: false };
            map.reactor3d = map.reactor3d || { version: 1, mode: '3d' };
            map.reactor3d.ground = { types: types.map(t => ground.typeRecord(t)).filter(Boolean).concat([record]) };
            return { index: map.reactor3d.ground.types.length - 1, created: true };
        }
        const before = this.groundType;
        const index = this.addGroundType({ name, material: look.material, tint: look.tint, scale: look.scale, bare: true });
        if (index < 0) this.groundType = before;
        return { index, created: index >= 0 };
    }

    /** The Path tool's brush: half its width, a whole road (full strength and coverage), a crisp or a soft edge. */
    pathBrush() { return { radius: Math.max(0.5, this.pathWidth / 2), strength: 1, level: 9, soft: this.pathEdge === 'crisp' ? 0.12 : 0.5 }; }

    /**
     * Paint a road: a freehand stroke laid continuously along the drag, or (Line) a straight one from where the drag
     * began to the pointer, laid again from the ground as it was as the pointer moves. One undo step.
     */
    beginPath(point) {
        const map = this.currentMap(), ground = this.ground();
        if (!map || !ground || !point) return false;
        if (!this.hasGroundFloor()) { this._flashText(this._tt('This map has no floor to paint over.')); return false; }
        if (this.pathShape === 'curve') return this.pathCurvePoint(point);
        // Snapshot BEFORE creating a new road ground type so Ctrl+Z undoes both the road AND its auto-created type in one step.
        const saved = ground.snapshot(map);
        const res = this.pathTypeIndex(true);
        if (res.index < 0) return false;
        const at = { x: point.x + 0.5, y: point.y + 0.5 };
        this._groundStroke = { saved, typesChanged: res.created, region: null, last: null, path: { index: res.index, base: ground.snapshot(map), start: this.pathShape === 'line' ? at : null, trail: [at] } };
        if (res.created) this.announceGround(null, true);
        return this.pathDab(point, true);
    }

    pathDab(point, first) {
        const map = this.currentMap(), ground = this.ground(), stroke = this._groundStroke;
        if (!map || !ground || !stroke || !stroke.path) return false;
        const at = { x: point.x + 0.5, y: point.y + 0.5 }, brush = this.pathBrush(), spacing = Math.max(0.3, brush.radius * 0.4);
        let changed;
        if (stroke.path.start) {
            if (!first && stroke.last && Math.hypot(at.x - stroke.last.x, at.y - stroke.last.y) < 0.25) return false;
            // (`saved` is from before the road's own type was added; the line is laid again over the ground that has it.)
            ground.restore(map, stroke.path.base);
            const from = stroke.path.start;
            changed = ground.paintMany(map, stroke.path.index, [[from.x, from.y]].concat(TerrainManager.strokePoints(from, at, spacing)), brush);
            const reach = brush.radius + 1, line = { x0: Math.floor(Math.min(from.x, at.x, stroke.last ? stroke.last.x : at.x) - reach), y0: Math.floor(Math.min(from.y, at.y, stroke.last ? stroke.last.y : at.y) - reach),
                x1: Math.ceil(Math.max(from.x, at.x, stroke.last ? stroke.last.x : at.x) + reach), y1: Math.ceil(Math.max(from.y, at.y, stroke.last ? stroke.last.y : at.y) + reach) };
            changed = changed ? { x0: Math.min(changed.x0, line.x0), y0: Math.min(changed.y0, line.y0), x1: Math.max(changed.x1, line.x1), y1: Math.max(changed.y1, line.y1) } : line;
        } else {
            if (!first && stroke.last && Math.hypot(at.x - stroke.last.x, at.y - stroke.last.y) < spacing) return false;
            changed = ground.paintMany(map, stroke.path.index, TerrainManager.strokePoints(first ? null : stroke.last, at, spacing), brush);
        }
        stroke.last = at;
        // The road's middle, for levelling the ground under it when it is laid: the line's two ends, or the drag.
        if (stroke.path.start) stroke.path.trail = [stroke.path.start, at]; else stroke.path.trail.push(at);
        if (!changed) return false;
        const seen = stroke.region;
        stroke.region = seen ? { x0: Math.min(seen.x0, changed.x0), y0: Math.min(seen.y0, changed.y0), x1: Math.max(seen.x1, changed.x1), y1: Math.max(seen.y1, changed.y1) } : changed;
        this.announceGround(changed, false);
        return true;
    }

    /** The rectangle from where the drag began to the pointer, filled (or cleared) whole; it follows the pointer until the drag ends. */
    groundRect(point) {
        const map = this.currentMap(), ground = this.ground(), stroke = this._groundStroke;
        const end = { x: Math.max(0, Math.min(map.width - 1, Math.floor(point.x + 0.5))), y: Math.max(0, Math.min(map.height - 1, Math.floor(point.y + 0.5))) };
        if (stroke.end && stroke.end.x === end.x && stroke.end.y === end.y) return false;
        stroke.end = end;
        const rect = { x0: Math.min(stroke.start.x, end.x), y0: Math.min(stroke.start.y, end.y), x1: Math.max(stroke.start.x, end.x), y1: Math.max(stroke.start.y, end.y) };
        ground.restore(map, stroke.saved);
        // Filled, or its outline: a band along the edges as wide as the brush.
        const band = Math.max(1, Math.round(this.radius));
        const inside = (x, y) => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
        const onEdge = (x, y) => inside(x, y) && (x < rect.x0 + band || x > rect.x1 - band || y < rect.y0 + band || y > rect.y1 - band);
        const count = ground.fill(map, this.groundErase ? -1 : this.groundType, this.groundRectFill === 'edge' ? onEdge : inside, this.groundLevel);
        const was = stroke.rect || rect;
        stroke.rect = rect;
        if (count || stroke.region) stroke.region = stroke.region
            ? { x0: Math.min(stroke.region.x0, rect.x0), y0: Math.min(stroke.region.y0, rect.y0), x1: Math.max(stroke.region.x1, rect.x1), y1: Math.max(stroke.region.y1, rect.y1) } : rect;
        this.announceGround({ x0: Math.min(was.x0, rect.x0), y0: Math.min(was.y0, rect.y0), x1: Math.max(was.x1, rect.x1), y1: Math.max(was.y1, rect.y1) }, false);
        return !!count;
    }

    /** Give a map with no floor one to paint over: the room's floor becomes `name` (an image under img/parallaxes). One undo step. */
    setGroundFloor(name) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !name || !elevation.hasNote(map)) return false;
        this._settleGathered();
        const saved = { biome: true, label: 'Ground', ground: this.ground().snapshot(map), foliage: this.foliage() ? this.foliage().snapshot(map) : null, room: map.reactor3d && map.reactor3d.room ? JSON.parse(JSON.stringify(map.reactor3d.room)) : null, water: elevation.waterSnapshot(map) };
        if (!elevation.setRoom(map, Object.assign({}, elevation.room(map), { floor: name }))) return false;
        this.undoStack.push(saved); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this._announceAll();
        return true;
    }

    /** Whether the map has a floor for ground types to lie over. */
    hasGroundFloor() { const map = this.currentMap(), elevation = this.elevation(); return !!(map && elevation && elevation.room(map).floor); }

    endGround() {
        const stroke = this._groundStroke;
        this._groundStroke = null;
        if (!stroke || !stroke.region) return;
        const paintStep = stroke.typesChanged ? { ground: stroke.saved, groundSet: true } : { groundPaint: stroke.saved, groundSet: true };
        // A road levels the ground under it, the same undo step as its paint.
        const levelStep = stroke.path ? (this.pathLevel ? this.levelUnderPath(stroke.path.trail, this.pathWidth) : null)
            : this.groundLevelUnder && !this.groundErase ? this.levelUnderGround(stroke) : null;
        this.undoStack.push(levelStep ? { steps: [paintStep, levelStep] } : paintStep); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        // What grows follows the ground: a bare type clears the foliage drawn on it.
        this.announceFoliage(stroke.region);
        // Rocks capped with the ground wear what is painted under them.
        this._relayGroundCaps();
        this.syncHistoryButtons();
    }

    /** Rocks capped with "ground" are laid again, when the map has any: their tops follow the paint. */
    _relayGroundCaps() {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation?.hasPieces?.(map) || !elevation.pieces(map).some(piece => piece.kind === 'rock' && piece.cap === 'ground')) return;
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: map.id, pieces: true, region: null } }));
    }

    /** The ground types changed where it says (cells), or everywhere; `structure` when the types themselves did. */
    announceGround(region, structure) {
        this.syncHistoryButtons();
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id, ground: true, types: !!structure, region: region || null } }));
    }

    _tt(text) { return window.I18n?.tText ? window.I18n.tText(text) : text; }
    _flashText(text) { const bar = window.reactor?.buildHotbar; if (bar?.visible) bar.flash(text); }

    /**
     * A biome: its ground laid over the whole floor under what is already painted (`replace` clears
     * the paint first), its other grounds added to paint with, the cliff tinted, the foliage on the
     * map and in hand recolored, the water colored. One undo step. Heights are not touched.
     */
    applyBiome(key, replace = false) {
        // What else a biome changes, as its panel's switches say: the plants already planted, the water, the cliffs.
        const also = Object.assign({ plants: true, water: true, cliff: true }, this.biomeAlso || {});
        // A built-in biome by its key, or one saved in the project ('custom:<name>').
        const biome = TerrainManager.BIOMES[key] || this.customBiome(key), map = this.currentMap(), ground = this.ground(), elevation = this.elevation(), foliage = this.foliage();
        if (!biome || !map || !ground || !elevation) return false;
        this._settleGathered();
        const saved = { biome: true, ground: ground.snapshot(map), foliage: foliage ? foliage.snapshot(map) : null, room: map.reactor3d && map.reactor3d.room ? JSON.parse(JSON.stringify(map.reactor3d.room)) : null, water: elevation.waterSnapshot(map) };
        // A ground named from the presets, or (a saved biome's) given whole.
        const preset = entry => (entry && typeof entry === 'object' ? entry : TerrainManager.GROUND_PRESETS.find(other => other.name === entry));
        let types = replace ? [] : ground.types(map);
        // A biome's own ground from an earlier pick gives way to this one's.
        types = types.filter(type => !type.biome);
        const size = map.width * map.height;
        const wanted = [];
        const plantsNeedSoil = Array.isArray(biome.plants) && biome.plants.some(([kind]) => kind !== 'crystals');
        if (biome.base) {
            const baseEntry = Object.assign({}, preset(biome.base), { paint: ground.encode(new Uint8Array(size).fill(9)), biome: true });
            if (plantsNeedSoil) baseEntry.bare = false;
            wanted.push(baseEntry);
        }
        const list = wanted.concat(types);
        for (const name of biome.grounds || []) {
            const entry = preset(name);
            if (entry && list.length < ground.MAX && !list.some(type => (type.name || type.material) === entry.name)) list.push(Object.assign({}, entry, { paint: '' }));
        }
        map.reactor3d = map.reactor3d || { version: 1, mode: '3d' };
        const records = list.map(type => { const record = ground.typeRecord(type); if (record && type.biome) record.biome = true; return record; }).filter(Boolean);
        if (records.length) map.reactor3d.ground = { types: records }; else delete map.reactor3d.ground;
        if (also.cliff && map.reactor3d.room && typeof map.reactor3d.room === 'object') {
            map.reactor3d.room = Object.assign({}, map.reactor3d.room);
            if (biome.cliffTint) map.reactor3d.room.cliffTint = biome.cliffTint; else delete map.reactor3d.room.cliffTint;
        }
        this.applyFoliagePalette(biome.palette, false, also.plants);
        // An alien biome's own plants, in patches, where that kind does not grow yet (respecting 'Plants already planted').
        if (foliage && biome.plants && also.plants) {
            const hash = (x, y, seed) => { const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return v - Math.floor(v); };
            const noise = (x, y, seed) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
                return (hash(ix, iy, seed) * (1 - sx) + hash(ix + 1, iy, seed) * sx) * (1 - sy) + (hash(ix, iy + 1, seed) * (1 - sx) + hash(ix + 1, iy + 1, seed) * sx) * sy; };
            biome.plants.forEach(([kind, level, threshold], index) => {
                const planted = (foliage.snapshot(map)?.layers || []).some(layer => layer.kind === kind && /[1-9]/.test(String(layer.density || '')));
                if (planted) return;
                foliage.fill(map, kind, (x, y) => {
                    const n = noise(x / 7, y / 7, index + 1);
                    return n > threshold ? Math.max(1, Math.round(level * Math.min(1, (n - threshold) / 0.15))) : null;
                }, level, this.foliageLook[kind] || {});
            });
        }
        // Reset water colour back to depth blue ('') too when switching from Volcanic/Alien back to Temperate!
        if (also.water && biome.water !== undefined && elevation.hasWater?.(map)) {
            for (const sheet of elevation.water(map)) elevation.styleWaterRegion(map, sheet, Object.assign(this.lookOf(sheet), { colour: biome.water || '' }));
        }
        this.groundType = 0;
        this.undoStack.push(saved); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this._announceAll();
        return true;
    }

    // ---- Biomes of the author's own, saved in the project (data/Biomes.json) --

    /** The file a project's own biomes are kept in, or null without a project. */
    _biomeFile() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        if (!project?.path || typeof require !== 'function') return null;
        return require('path').join(project.path, 'data', 'Biomes.json');
    }

    /** The project's own biomes, as saved: `[{ name, base, grounds, cliffTint, palette, water }]`. */
    customBiomes() {
        const file = this._biomeFile();
        if (!file) return [];
        if (this._biomesRead && this._biomesRead.file === file) return this._biomesRead.list;
        let list = [];
        try {
            const fs = require('fs');
            if (fs.existsSync(file)) { const data = JSON.parse(fs.readFileSync(file, 'utf8')); list = Array.isArray(data?.biomes) ? data.biomes.filter(b => b && typeof b.name === 'string') : []; }
        } catch (error) { console.warn('data/Biomes.json could not be read.', error); }
        this._biomesRead = { file, list };
        return list;
    }

    /** A saved biome by its key ('custom:<name>'), or null. */
    customBiome(key) {
        if (typeof key !== 'string' || !key.startsWith('custom:')) return null;
        return this.customBiomes().find(biome => biome.name === key.slice(7)) || null;
    }

    _writeBiomes(list) {
        const file = this._biomeFile();
        if (!file) return false;
        const text = JSON.stringify({ biomes: list }, null, 2) + '\n';
        try {
            const write = typeof window !== 'undefined' && window.RRWriteFileAtomicSync;
            // RRWriteFileAtomicSync(fs, file, data, options): the fs module comes first.
            if (write) write(require('fs'), file, text, 'utf8'); else require('fs').writeFileSync(file, text);
        } catch (error) { console.warn('data/Biomes.json could not be written.', error); return false; }
        this._biomesRead = { file, list };
        return true;
    }

    /**
     * This map's look as a biome of the project's own, under `name` (a name already used is replaced): the ground
     * laid over the whole floor, the grounds painted, the cliff's tint, each plant kind's colors as they grow here
     * (else as in hand), the bushes' and the water's color. The key it is applied by, or null.
     */
    saveBiome(name) {
        const map = this.currentMap(), ground = this.ground(), elevation = this.elevation(), foliage = this.foliage();
        const title = String(name || '').trim().slice(0, 40);
        if (!map || !ground || !elevation || !title) return null;
        const strip = type => { const record = ground.typeRecord(Object.assign({}, type, { paint: '' })); if (record) { delete record.paint; delete record.biome; } return record; };
        const types = ground.types(map);
        const base = types.find(type => type.biome) || null;
        const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
        const layers = (foliage && foliage.snapshot(map)?.layers) || [];
        const palette = {};
        for (const kind of TerrainManager.FOLIAGE_MODES) {
            if (kind === 'bush') continue;
            const grown = layers.find(layer => layer.kind === kind), own = this.foliageLookOf(kind), look = (R && R.FOLIAGE_LOOKS && R.FOLIAGE_LOOKS[kind]) || {};
            palette[kind] = [(grown && grown.colour) || own.colour || look.colour || '#4a7a30', (grown && grown.tip) || own.tip || look.tip || '#b9c862'];
            const colours = (grown && grown.colours) || (this.foliageLook[kind] && this.foliageLook[kind].colours);
            if (kind === 'flowers' && colours) palette.petals = colours.slice();
            if (kind === 'bulbs' && colours) palette.bulbPetals = colours.slice();
        }
        const bush = (foliage && foliage.bushes(map)[0]) || null;
        palette.bush = [(bush && bush.colour) || this.bushColour || '', (bush && bush.bloom) || this.bushBloom || ''];
        const sheet = elevation.water(map).find(region => region.colour);
        const room = map.reactor3d && map.reactor3d.room;
        const record = { name: title, base: base ? strip(base) : null, grounds: types.filter(type => !type.biome).map(strip).filter(Boolean),
            cliffTint: (room && room.cliffTint) || '', palette, water: sheet ? sheet.colour : '' };
        const list = this.customBiomes().filter(biome => biome.name !== title).concat([record]);
        return this._writeBiomes(list) ? 'custom:' + title : null;
    }

    /** Take a saved biome out of the project. */
    removeBiome(key) {
        const own = this.customBiome(key);
        if (!own) return false;
        if (this.biome === key) this.biome = null;
        return this._writeBiomes(this.customBiomes().filter(biome => biome !== own));
    }

    // ---- The steep ground and the land past the border ---------------------

    mapEdges() { return typeof RRMapEdges !== 'undefined' ? RRMapEdges : (window.RRMapEdges || null); }

    /** The room's steep ground as `{ name, slope, tint }`: the material it turns to ('' for none), the angle it starts at, its tint ('' for none). */
    cliff() {
        const map = this.currentMap(), elevation = this.elevation();
        return elevation?.roomCliff ? elevation.roomCliff(elevation.room(map)) : { name: 'Rock', slope: 40, tint: '' };
    }

    /** Whether the map's ground has slopes for the steep ground to show on: a flat map has none. */
    hasSlopes() { const map = this.currentMap(), elevation = this.elevation(); return !!(map && elevation && elevation.hasTerrain(map)); }

    _writeCliff(map, cliff) {
        const elevation = this.elevation();
        return elevation.setRoom(map, Object.assign({}, elevation.room(map), { cliff: cliff.name, cliffSlope: cliff.slope, cliffTint: cliff.tint || '' }));
    }

    /**
     * Change the room's steep ground by `patch` (`name`, `slope`, `tint`): 'live' while a slider or a color
     * moves (one undo step gathered, the floor follows at once), 'commit' when it lets go (the step is kept).
     */
    setCliff(patch, phase = 'commit') {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation?.roomCliff || !elevation.hasNote(map)) return false;
        const said = patch && Object.keys(patch).length;
        // A change made whole while another is still gathering (a color still settling, then a material): that one is its own step first.
        if (phase !== 'live' && said && this._cliffSnapshot) this.setCliff({}, 'commit');
        if (phase !== 'live' && !this._cliffSnapshot && !said) return false;
        const before = this.cliff();
        if (!this._cliffSnapshot) this._cliffSnapshot = before;
        if (said && this._writeCliff(map, Object.assign({}, before, patch))) this.announceCliff();
        if (phase === 'live') return true;
        const gathered = this._cliffSnapshot;
        this._cliffSnapshot = null;
        // A drag that ended where it began is no step.
        if (JSON.stringify(gathered) === JSON.stringify(this.cliff())) return false;
        this.undoStack.push({ cliffSet: true, cliff: gathered }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.syncHistoryButtons();
        return true;
    }

    /** The steep ground changed: the 3D view puts it on the floor as it stands; the rest of the scene stays. */
    announceCliff() {
        this.syncHistoryButtons();
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id, cliff: true } }));
    }

    /** The room around the map and the sky over it: `{ height, floor, walls, ceiling, sky, skyScrollX, skyScrollY }` (images under img/parallaxes). */
    roomLook() {
        const map = this.currentMap(), elevation = this.elevation();
        const room = elevation && map ? elevation.room(map) : null;
        return room ? { height: room.height, shape: room.shape || 'box', floor: room.floor, walls: room.walls, ceiling: room.ceiling, sky: room.sky, skyScrollX: room.skyScrollX, skyScrollY: room.skyScrollY,
            skyUnlit: !!room.skyUnlit, skyMotion: room.skyMotion || '', skyHeading: room.skyHeading || 0, skyClimb: room.skyClimb || 0, skySpeed: room.skySpeed ?? 8,
            floorTint: room.floorTint || '', floorScale: room.floorScale || 1 } : null;
    }

    _writeRoomLook(map, look) {
        const elevation = this.elevation();
        return elevation.setRoom(map, Object.assign({}, elevation.room(map), look));
    }

    /**
     * Change the room or the sky by `patch`: 'live' while a slider moves (one undo step gathered, the view
     * follows at once), 'commit' when it lets go or a picture is picked (the step is kept). Only on a 3D map.
     */
    setRoomLook(patch, phase = 'commit') {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation?.setRoom || !elevation.hasNote(map)) return false;
        const said = patch && Object.keys(patch).length;
        if (phase !== 'live' && said && this._roomSnapshot) this.setRoomLook({}, 'commit');
        if (phase !== 'live' && !this._roomSnapshot && !said) return false;
        const before = this.roomLook();
        if (!this._roomSnapshot) this._roomSnapshot = before;
        if (said && this._writeRoomLook(map, Object.assign({}, before, patch))) this.announceRoom(before);
        if (phase === 'live') return true;
        const gathered = this._roomSnapshot;
        this._roomSnapshot = null;
        if (JSON.stringify(gathered) === JSON.stringify(this.roomLook())) return false;
        this.undoStack.push({ roomSet: true, room: gathered }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.syncHistoryButtons();
        return true;
    }

    /** The room changed: a sky's drift alone moves at once in the view; a picture or the height builds the view again. */
    announceRoom(before) {
        this.syncHistoryButtons();
        const after = this.roomLook(), only = before && after && ['height', 'shape', 'floor', 'walls', 'ceiling', 'sky', 'skyUnlit', 'floorTint', 'floorScale'].every(key => before[key] === after[key]);
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id, room: true, drift: !!only } }));
    }

    /** The map's `surround` as stored (what lies past its border), or null. */
    surround() { const map = this.currentMap(); return (map && map.reactor3d && map.reactor3d.surround) || null; }

    /**
     * What a change to the land past the border starts from: the map's `surround`, or, with nothing there,
     * the numbers it had when Nothing was picked on this map (a style picked again is as far and as hilly as before).
     */
    surroundBase() { return this.surround() || (this._surroundNumbers ? Object.assign({ style: 'none' }, this._surroundNumbers) : null); }

    _writeSurround(map, value) {
        if (value) {
            // A 2D map's sidecar is made without a view mode: only a 3D map says how it is looked at.
            const sidecar = map.reactor3d && typeof map.reactor3d === 'object' ? map.reactor3d : (this.elevation().hasNote(map) ? this.elevation().ensure(map) : (map.reactor3d = { version: 1 }));
            if (sidecar) sidecar.surround = JSON.parse(JSON.stringify(value));
        } else if (map.reactor3d) delete map.reactor3d.surround;
    }

    /**
     * Set what lies past the map's border: `next` is the `surround` to store (RRMapEdges.patch makes it), null
     * for nothing. 'live' while a slider moves (one undo step gathered, the land laid on the view's next
     * frame), 'commit' when it lets go (the step is kept).
     */
    setSurround(next, phase = 'commit') {
        const map = this.currentMap(), elevation = this.elevation();
        // A 2D map takes the maps past its sides (they are entered from any map) and nothing of the land past the border, which is a 3D map's.
        if (!map || !elevation) return false;
        if (!elevation.hasNote(map) && next && next.style && next.style !== 'none') return false;
        const key = value => JSON.stringify(value || null);
        const before = this.surround(), changed = key(before) !== key(next);
        // A change made whole while another is still gathering (a slider's keys, then a tile): that one is its own step first.
        if (phase !== 'live' && changed && this._surroundSnapshot) this.setSurround(before, 'commit');
        if (phase !== 'live' && !this._surroundSnapshot && !changed) return false;
        if (!this._surroundSnapshot) this._surroundSnapshot = { surround: before ? JSON.parse(JSON.stringify(before)) : null };
        if (changed && before && !next) {
            const { style, edges, neighbors, levels, ...numbers } = JSON.parse(JSON.stringify(before));
            this._surroundNumbers = numbers;
        }
        if (changed) { this._writeSurround(map, next); this.announceSurround(); }
        if (phase === 'live') return true;
        const gathered = this._surroundSnapshot;
        this._surroundSnapshot = null;
        // A drag that ended where it began is no step.
        if (key(gathered.surround) === key(this.surround())) return false;
        this.undoStack.push({ surroundSet: true, surround: gathered.surround }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        this.syncHistoryButtons();
        return true;
    }

    /** The land past the border changed: the 3D view lays it again on its next frame; the rest of the scene stays. */
    announceSurround() {
        this.syncHistoryButtons();
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        // Its custom openings drawn again where they now are (the scene itself is not built again for this).
        const view = window.reactor?.mapEditor3D;
        if (view) { try { globalThis.Reactor3D?.Openings?.drawEditor?.(view); view.requestRender?.(); } catch (error) { console.warn('Custom openings:', error); } }
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id, surround: true } }));
    }

    /** The steep ground or the land past the border still being dragged is a step first. */
    _settleMapSettings() {
        if (this._cliffSnapshot) this.setCliff({}, 'commit');
        if (this._roomSnapshot) this.setRoomLook({}, 'commit');
        if (this._surroundSnapshot) this.setSurround(this.surround(), 'commit');
    }

    /** Every change still gathering (a ground type, a water look, the steep ground, the land past the border) is a step first. */
    _settleGathered() {
        if (this._groundSnapshot) this.editGroundType({}, 'commit');
        if (this._lookSnapshot) this.editLook({}, 'commit');
        this._settleMapSettings();
    }

    /** Everything a biome touches is drawn again. */
    _announceAll() {
        this.syncHistoryButtons();
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        if (typeof document !== 'undefined' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id } }));
    }

    /** A palette's look for one kind (a bush: `{ colour, bloom }`), as a quick color: what is painted next, nothing already planted. */
    static paletteLook(key, kind) {
        const palette = TerrainManager.FOLIAGE_PALETTES[key];
        if (!palette || !palette[kind]) return null;
        if (kind === 'bush') return { colour: palette.bush[0], bloom: palette.bush[1] || '' };
        const look = { colour: palette[kind][0], tip: palette[kind][1] };
        if (kind === 'flowers') look.colours = palette.petals.slice();
        if (kind === 'bulbs') look.colours = palette.bulbPetals.slice();
        if (palette.glow) look.glow = palette.glow;
        return look;
    }

    /** Take a palette's colors into hand for one kind only: the plants already on the map keep theirs. */
    takePaletteLook(key, kind = this.mode) {
        const look = TerrainManager.paletteLook(key, kind);
        if (!look) return false;
        if (kind === 'bush') { this.bushColour = look.colour; this.bushBloom = look.bloom; return true; }
        // Height and the like stay as they were; the colors (and a glowing palette's glow) are the palette's.
        const own = Object.assign({}, this.foliageLook[kind] || {});
        delete own.colours; delete own.glow;
        this.foliageLook[kind] = Object.assign(own, look);
        return true;
    }

    /**
     * A foliage palette: every kind's colors in hand, and (unless `step` is false, when a biome
     * gathers the step) the layers and bushes already on the map recolored as one undo step.
     */
    applyFoliagePalette(key, step = true, existing = true) {
        // A palette by its name, or one given whole (a saved biome's).
        const palette = key && typeof key === 'object' ? key : TerrainManager.FOLIAGE_PALETTES[key], map = this.currentMap(), foliage = this.foliage();
        if (!palette) return false;
        // A palette that glows lights every kind's tips; any other leaves each kind its own glow.
        const dress = (kind, target) => {
            target.colour = palette[kind][0]; target.tip = palette[kind][1];
            if (kind === 'flowers' && Array.isArray(palette.petals)) target.colours = palette.petals.slice();
            if (kind === 'bulbs' && Array.isArray(palette.bulbPetals)) target.colours = palette.bulbPetals.slice();
            if (palette.glow) target.glow = palette.glow; else delete target.glow;
            return target;
        };
        for (const kind of TerrainManager.FOLIAGE_MODES) if (palette[kind] && kind !== 'bush') this.foliageLook[kind] = dress(kind, Object.assign({}, this.foliageLook[kind] || {}));
        const bushLook = Array.isArray(palette.bush) ? palette.bush : ['', ''];
        this.bushColour = bushLook[0] || '';
        this.bushBloom = bushLook[1] || '';
        this.foliagePalette = typeof key === 'string' ? key : null;
        // `existing` false: the colours in hand only; what is planted keeps its own.
        if (!existing || !map || !foliage || !foliage.hasFoliage(map)) return true;
        const saved = foliage.snapshot(map), data = foliage.snapshot(map);
        // Layers of one kind the palette has made alike are one layer again when next painted; here they only change color.
        for (const layer of data.layers || []) if (palette[layer.kind]) dress(layer.kind, layer);
        if (Array.isArray(palette.bush)) for (const bush of data.bushes || []) { if (palette.bush[0]) bush.colour = palette.bush[0]; else delete bush.colour; if (palette.bush[1]) bush.bloom = palette.bush[1]; else delete bush.bloom; }
        foliage.restore(map, data);
        if (step) {
            this.undoStack.push({ foliage: saved, foliageSet: true }); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
            this.announceFoliage(null);
        }
        return true;
    }

    paintAt(point) {
        if (this._tunnelStroke) return this.dragTunnel(point);
        if (this._groundStroke && this._groundStroke.path) return point ? this.pathDab(point, false) : false;
        if (this._groundStroke) return point ? this.groundDab(point, false) : false;
        if (this._foliageStroke) return point ? this.foliageDab(point, false) : false;
        if (!this._stroke || !point) return false;
        // Flatten's Line and Rectangle are laid again from the start on every move (their own quarter-tile check):
        // the brush's spacing would leave the shape short of where the pointer let go.
        if (this._stroke.shape) { this._stroke.pointer = { x: point.x, y: point.y }; return this.dab(point); }
        const last = this._stroke.last;
        const spacing = Math.max(0.35, this.radius * 0.25);
        if (last && Math.hypot(point.x - last.x, point.y - last.y) < spacing) return false;
        return this.dab(point);
    }

    dab(point) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !point || !this._stroke) return false;
        if (this._stroke.shape) return this.flattenShapeAt(point);
        const changed = elevation.paintTerrain(map, point.x + 0.5, point.y + 0.5, {
            mode: this.mode, radius: this.radius, strength: this.strength, reference: this._stroke.reference,
            base: this._stroke.base, dunes: this.dunes, steep: this.mode === 'lower' && this.lowerSteep
        });
        this._stroke.last = { x: point.x, y: point.y };
        if (changed) {
            this._stroke.moved = true;
            const seen = this._stroke.region;
            this._stroke.region = seen ? { x0: Math.min(seen.x0, changed.x0), x1: Math.max(seen.x1, changed.x1), z0: Math.min(seen.z0, changed.z0), z1: Math.max(seen.z1, changed.z1) } : changed;
            this.announce(changed);
        }
        return changed;
    }

    endStroke() {
        if (this._tunnelStroke) { this.endTunnel(); return; }
        if (this._groundStroke) { this.endGround(); return; }
        if (this._foliageStroke) { this.endFoliage(); return; }
        // A Line or Rectangle ends where the pointer last was, even a step too small to have laid it again.
        const shape = this._stroke && this._stroke.shape, pointer = this._stroke && this._stroke.pointer, last = this._stroke && this._stroke.last;
        if (shape && pointer && (!last || last.x !== pointer.x || last.y !== pointer.y)) { this._stroke.last = null; this.flattenShapeAt(pointer); }
        if (this._stroke && !this._stroke.moved) this.undoStack.pop();
        else if (this._stroke) {
            // A sheet the stroke reached is laid again even when its outline held: its depth is the ground's.
            if (!this.refitWater() && this._reachesWater(this._stroke.region)) this.announce(null, true);
            this._relayPieces(this._stroke.region);
            this._seal(this.undoStack[this.undoStack.length - 1]);
            if (typeof window !== 'undefined') window.RRAchievements?.earn('SHAPE_TERRAIN');
        }
        this._stroke = null;
        this.refreshStatus();
        this.syncHistoryButtons();
    }

    // Ctrl+Z / Ctrl+Y and the toolbar's Undo and Redo reach these through the editor's one undo shortcut (UIManager) while the tool is up.
    // A stroke still being drawn closes first: it is the step undone. So does anything still gathering (a water look too).
    // A curved road being clicked out is drawn from the ground as it was before it, again on every move: Ctrl+Z takes
    // off its last point (as Backspace does), and Ctrl+Y waits, since a step undone under it would be painted back over.
    /** Step the active brush radius/width with `[` / `]` across Terrain and Foliage tools. */
    adjustBrushSize(dir) {
        const step = dir > 0 ? 1 : -1;
        if (this.mode === 'path') {
            this.pathWidth = Math.max(1, Math.min(12, Math.round((this.pathWidth + step * 0.5) * 2) / 2));
            this._flashText(`${this._tt('Width')}: ${this.pathWidth}`);
        } else if (this.mode === 'river') {
            this.riverWidth = Math.max(1, Math.min(8, Math.round((this.riverWidth + step * 0.5) * 2) / 2));
            if (this._river?.points?.length) this._showRiver?.(null);
            this._flashText(`${this._tt('Width')}: ${this.riverWidth}`);
        } else if (this.mode === 'bush' && this.foliageAction === 'paint') {
            this.bushSize = Math.max(0.5, Math.min(8, Math.round((this.bushSize + step * 0.3) * 10) / 10));
            this._flashText(`${this._tt('Bush size')}: ${this.bushSize}`);
        } else {
            const max = this.isFoliageMode() ? 12 : 32;
            const delta = this.radius >= 8 ? step * 2 : step * 0.5;
            this.radius = Math.max(1, Math.min(max, Math.round((this.radius + delta) * 2) / 2));
            this._flashText(`${this._tt('Radius')}: ${this.radius}`);
        }
        const bar = window.reactor?.buildHotbar;
        if (bar?.visible) {
            if (this.isFoliageMode()) bar.renderFoliagePanel?.();
            else bar.renderTerrainPanel?.();
        }
        const m3d = window.reactor?.mapEditor3D;
        if (m3d?._lastPointerClient) {
            const pt = m3d.groundPointAt?.(m3d._lastPointerClient.x, m3d._lastPointerClient.y);
            if (pt) m3d.updateTerrainRing?.(pt);
        }
        return true;
    }

    riverPending() { return !!(this._river && this._river.points && this._river.points.length); }

    undo() { if (this._river && this._river.points?.length) { this.undoRiverPoint(); return; } if (this._pathCurve) { this.undoPathPoint(); return; } if (this._tunnelCourse) { this.undoTunnelPoint(); return; } this._settleGathered(); if (this._stroke || this._foliageStroke || this._groundStroke) this.endStroke(); this._swap(this.undoStack, this.redoStack); }
    redo() { if ((this._river && this._river.points?.length) || this._pathCurve || this._tunnelCourse) return; this._settleGathered(); if (this._stroke || this._foliageStroke || this._groundStroke) this.endStroke(); this._swap(this.redoStack, this.undoStack); }
    canUndo() { return this.undoStack.length > 0 || this.riverPending() || this.pathPending() || this.tunnelPending(); }
    canRedo() { return this.redoStack.length > 0 && !this.riverPending() && !this._pathCurve && !this._tunnelCourse; }
    syncHistoryButtons() {
        const ui = window.reactor?.uiManager;
        if (this.active && ui?.updateUndoRedoButtons) ui.updateUndoRedoButtons(this.canUndo(), this.canRedo());
    }
    /** The ground and the water on it, as one undo step: a stroke can move both. */
    groundSnapshot(map) {
        const elevation = this.elevation();
        return { ground: true, terrain: elevation.terrainSnapshot(map), water: elevation.waterSnapshot(map) };
    }

    /**
     * A ground step is done: it keeps only the corners it moved, before and
     * after, so undo and redo move those and leave the rest (a building's pad
     * levelled since) alone, and a small stroke on a big map stays small.
     */
    _seal(entry) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!entry || !entry.ground || !map || !elevation) return;
        const before = entry.terrain, after = elevation.terrainSnapshot(map);
        const size = (map.width + 1) * (map.height + 1);
        entry.waterAfter = elevation.waterSnapshot(map);
        if ((before && before.length !== size) || (after && after.length !== size)) { entry.after = after; return; }
        const index = [], was = [], now = [];
        for (let i = 0; i < size; i++) {
            const a = before ? Number(before[i]) || 0 : 0, b = after ? Number(after[i]) || 0 : 0;
            if (a !== b) { index.push(i); was.push(a); now.push(b); }
        }
        entry.changes = { size, index, was, now };
        delete entry.terrain;
    }

    /** The tiles a sealed step's corners touch (`x0..x1`, `z0..z1`), or null for the whole map. */
    _changesRegion(map, changes) {
        if (!changes || !changes.index.length) return null;
        const stride = map.width + 1;
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const i of changes.index) { const x = i % stride, z = Math.floor(i / stride); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
        return { x0: Math.max(0, x0 - 1), x1: Math.min(map.width, x1 + 1), z0: Math.max(0, z0 - 1), z1: Math.min(map.height, z1 + 1) };
    }

    /** Put one sealed step's corners to one side of it. */
    _applyChanges(map, changes, undoing) {
        const elevation = this.elevation();
        if (changes.size !== (map.width + 1) * (map.height + 1)) return;
        const grid = elevation.ensureTerrain(map);
        if (!grid) return;
        const values = undoing ? changes.was : changes.now;
        for (let k = 0; k < changes.index.length; k++) grid[changes.index[k]] = values[k];
        if (!elevation.hasTerrain(map)) elevation.clearTerrain(map);
    }

    /**
     * Pieces came or went: they hold water back, so the hollows read again
     * and the ponds refit to them. `region` is the cells the edit touched
     * ({x0, y0, x1, y1}); ponds whose box it misses are left as they are.
     */
    piecesChanged(region = null) {
        this._basins = null; this._preview = null;
        const map = this.currentMap(), elevation = this.elevation();
        if (region && map && elevation?.water && !elevation.water(map).some(sheet => region.x0 <= sheet.x1 && region.x1 >= sheet.x0 && region.y0 <= sheet.y1 && region.y1 >= sheet.y0)) return false;
        return this.refitWater();
    }

    /** Ponds follow the ground after it changes shape; the view redraws them when one did. */
    refitWater() {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation?.refitWater?.(map)) return false;
        this.announce(null, true);
        return true;
    }

    /**
     * Pieces and rocks stand on the ground: after it moved under them they
     * are laid again, the cells of the region a stroke moved (`x0..x1`,
     * `z0..z1` in tiles) or, with none, the whole map.
     */
    _relayPieces(region) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation?.hasPieces?.(map) || typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        const cells = region ? { x0: region.x0 - 1, y0: region.z0 - 1, x1: region.x1, y1: region.z1 } : null;
        if (cells && !elevation.pieces(map).some(piece => piece.x >= cells.x0 && piece.x <= cells.x1 && piece.y >= cells.y0 && piece.y <= cells.y1)) return;
        document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: map.id, pieces: true, region: cells } }));
    }

    /** Whether a region a stroke moved (`x0..x1`, `z0..z1` in tiles) reaches a sheet or the shore it laps. */
    _reachesWater(region) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!region || !map || !elevation?.water) return false;
        return elevation.water(map).some(sheet => region.x0 <= sheet.x1 + 2 && region.x1 >= sheet.x0 - 1 && region.z0 <= sheet.y1 + 2 && region.z1 >= sheet.y0 - 1);
    }

    _swap(from, to) {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !from.length) return;
        const entry = from.pop();
        // A step made of steps (a road and the ground levelled under it): undone last first, redone first first.
        if (entry && Array.isArray(entry.steps)) {
            const undoing = this._undoing ?? (from === this.undoStack);
            const order = undoing ? entry.steps.slice().reverse() : entry.steps.slice();
            const done = [];
            for (const step of order) {
                const one = [step], back = [];
                const outer = this._undoing;
                this._undoing = undoing;
                try { this._swap(one, back); } finally { this._undoing = outer; }
                done.push(back[0]);
            }
            to.push({ steps: undoing ? done.reverse() : done });
            return;
        }
        if (entry && entry.solidSet) {
            const tunnels = this.tunnels(), now = tunnels.get(map);
            to.push({ solidSet: true, solid: now });
            tunnels.set(map, entry.solid);
            this.tunnelSelected = -1;
            this.announceTunnels(tunnels.changedRegion(now, entry.solid));
            window.reactor?.buildHotbar?.render?.();
            return;
        }
        if (entry && entry.biome) {
            const ground = this.ground(), foliage = this.foliage();
            const twin = { biome: true, ground: ground.snapshot(map), foliage: foliage ? foliage.snapshot(map) : null, room: map.reactor3d && map.reactor3d.room ? JSON.parse(JSON.stringify(map.reactor3d.room)) : null, water: elevation.waterSnapshot(map) };
            if (entry.label) twin.label = entry.label;
            to.push(twin);
            ground.restore(map, entry.ground);
            if (foliage) foliage.restore(map, entry.foliage);
            if (map.reactor3d) { if (entry.room) map.reactor3d.room = JSON.parse(JSON.stringify(entry.room)); else delete map.reactor3d.room; }
            elevation.restoreWater(map, entry.water);
            this.groundTypeInHand();
            this._announceAll();
            window.reactor?.buildHotbar?.render?.();
            return;
        }
        if (entry && entry.surroundSet) {
            const now = this.surround();
            to.push({ surroundSet: true, surround: now ? JSON.parse(JSON.stringify(now)) : null });
            this._writeSurround(map, entry.surround);
            this.announceSurround();
            window.reactor?.buildHotbar?.render?.();
            return;
        }
        if (entry && entry.roomSet) {
            const before = this.roomLook();
            to.push({ roomSet: true, room: before });
            this._writeRoomLook(map, entry.room);
            this.announceRoom(before);
            window.reactor?.buildHotbar?.render?.();
            return;
        }
        if (entry && entry.cliffSet) {
            to.push({ cliffSet: true, cliff: this.cliff() });
            this._writeCliff(map, entry.cliff);
            this.announceCliff();
            window.reactor?.buildHotbar?.render?.();
            return;
        }
        if (entry && entry.groundSet) {
            const ground = this.ground();
            const before = ground.types(map);
            to.push({ groundPaint: ground.snapshot(map), groundSet: true });
            ground.restore(map, entry.groundPaint);
            const after = ground.types(map);
            this.groundTypeInHand();
            // The types themselves changed (one added, taken away, another material): the view builds again.
            const structure = before.length !== after.length || before.some((type, i) => type.material !== after[i].material);
            this.announceGround(null, structure);
            this.announceFoliage(null);
            this._relayGroundCaps();
            window.reactor?.buildHotbar?.render?.();
            return;
        }
        if (entry && entry.foliageSet) {
            const foliage = this.foliage();
            to.push({ foliage: foliage.snapshot(map), foliageSet: true });
            foliage.restore(map, entry.foliage);
            this.announceFoliage(null);
            return;
        }
        if (entry && entry.ground && (entry.changes || entry.after !== undefined)) {
            const undoing = this._undoing ?? (from === this.undoStack);
            if (entry.changes) this._applyChanges(map, entry.changes, undoing);
            else elevation.restoreTerrainChanges(map, undoing ? entry.after : entry.terrain, undoing ? entry.terrain : entry.after);
            elevation.restoreWater(map, undoing ? entry.water : entry.waterAfter);
            // Ground another tool levelled since (a stamped building's pad) keeps its ponds fitted.
            elevation.refitWater?.(map);
            to.push(entry);
            this.announce(); this.announce(null, true); this._relayPieces(this._changesRegion(map, entry.changes)); this.refreshStatus(); this._followHistory();
            return;
        }
        if (entry && entry.ground) {
            to.push(this.groundSnapshot(map));
            elevation.restoreTerrain(map, entry.terrain);
            elevation.restoreWater(map, entry.water);
            this.announce(); this.announce(null, true); this._relayPieces(null); this.refreshStatus(); this._followHistory();
            return;
        }
        if (entry && !Array.isArray(entry) && entry.water) {
            to.push({ water: elevation.waterSnapshot(map) });
            elevation.restoreWater(map, entry.water);
            this.announce(null, true); this.refreshStatus(); this._followHistory();
            return;
        }
        to.push(elevation.terrainSnapshot(map));
        elevation.restoreTerrain(map, entry);
        this.announce(); this.refreshStatus();
    }

    /**
     * After an undo or redo: the sheet picked for Look is let go when the
     * step took it away, and otherwise the panel shows its look as it now
     * is (a slider would else write the undone look straight back).
     */
    _followHistory() {
        if (!this.selectedWater) return;
        const region = this.selectedRegion();
        if (!region) { this.selectWater(null); return; }
        this.waterLook = this.lookOf(region);
        this._lookSnapshot = null;
        window.reactor?.buildHotbar?.render?.();
    }

    clear() {
        const map = this.currentMap(), elevation = this.elevation();
        if (!map || !elevation || !elevation.hasTerrain(map)) return;
        const saved = this.groundSnapshot(map);
        this.undoStack.push(saved); if (this.undoStack.length > 50) this.undoStack.shift(); this.redoStack.length = 0;
        elevation.clearTerrain(map);
        this.announce();
        if (!this.refitWater() && elevation.hasWater(map)) this.announce(null, true);
        this._seal(saved);
        this._relayPieces(saved.changes ? this._changesRegion(map, saved.changes) : null);
        this.refreshStatus();
    }

    /**
     * The ground changed shape. The announcement says so, and where: the
     * 3D view then bends the vertices it already has through the new grid
     * instead of building the scene again, so a stroke neither pauses nor
     * resets the sky's drift. `region` is the corner range a dab touched,
     * or nothing for the whole map (undo, redo, flatten).
     */
    announce(region = null, waterToo = false) {
        this._basins = null; this._preview = null;
        this.syncHistoryButtons();
        const mapEditor = window.reactor?.mapEditor;
        if (typeof mapEditor?.onElevationChanged === 'function') mapEditor.onElevationChanged(this.currentMap());
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        if (waterToo) {
            document.dispatchEvent(new CustomEvent('rr-map-edited', { detail: { mapId: this.currentMap()?.id, water: true } }));
            return;
        }
        document.dispatchEvent(new CustomEvent('rr-map-edited', {
            detail: { mapId: this.currentMap()?.id, terrain: true, region: region && typeof region === 'object' ? region : null }
        }));
    }
}

if (typeof window !== 'undefined') window.TerrainManager = TerrainManager;
