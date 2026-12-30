// RPG Reactor - Tileset Palette Viewer
// Displays tileset layers as tabs with tile graphics for map editing

class TilesetPaletteViewer {
    /**
     * Re-read the project's tile size.
     *
     * The database loads after we are built, and — unlike the map canvas,
     * which is rebuilt for each project — this viewer is created once and
     * kept for the life of the editor. Opening a second project therefore has
     * to re-read here, or the palette keeps the first project's size while the
     * map beside it uses the new one.
     */
    refreshTileMetrics() {
        const metrics = (typeof RRTileMetrics !== 'undefined' && RRTileMetrics)
            || (typeof window !== 'undefined' && window.RRTileMetrics);
        const system = this.databaseManager && typeof this.databaseManager.getSystem === 'function'
            ? this.databaseManager.getSystem()
            : null;
        const size = metrics ? metrics.tileSizeOf(system) : 48;
        if (size === this.tileSize) return false;
        this.tileSize = size;
        // Anything already drawn measured the old size.
        this.cachedLayerCanvas = null;
        return true;
    }

    constructor(app, projectPath, databaseManager = null) {
        this.app = app;
        this.projectPath = projectPath;
        this.databaseManager = databaseManager;
        // The size comes from System.json via refreshTileMetrics; the
        // prototype carries the default until then. Measurements in pixels
        // read it, while the 48s in tile-id arithmetic are the format's
        // shapes-per-autotile-kind and stay where they are.
        this.fs = null;
        this.path = null;
        this.currentTileset = null;
        this.currentLayer = 'A'; // Default to A (merged A1-A5)
        this.tilesetTextures = {}; // Cache for loaded tileset textures
        this.selectedTiles = []; // Currently selected tiles for painting
        this.mapEditor = null; // Reference to MapEditor for auto-toggling erase mode
        this.cachedLayerCanvas = null; // OPTIMIZATION: Cache rendered layer to avoid re-rendering on selection change
        this.enabled = true; // Whether the palette is enabled for interaction

        const host = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (host?.fs && host?.path) {
            this.fs = host.fs;
            this.path = host.path;
        }

        // Initialize Node.js modules if running in NW.js
        if (!this.fs && typeof nw !== 'undefined') {
            this.fs = require('fs');
            this.path = require('path');
        }

        // The status line under the palette is written by hand rather than
        // carried on a data-i18n attribute, so nothing redraws it when the
        // language changes: it sat in English under a Russian editor until
        // the next tileset or map switch happened to rewrite it.
        if (typeof window !== 'undefined') {
            window.addEventListener('rr-language-changed', () => { this.renderSelectionInfo(); this.labelTurnButtons(); this.labelSnapControls(); });
        }
    }

    /**
     * The one writer for the palette's status line. `_selection` is the last
     * selection's shape, or null when there is none; both wordings are built
     * here so either can be redrawn in a new language from what is still true.
     */
    renderSelectionInfo() {
        const info = typeof document !== 'undefined' ? document.getElementById('selection-info-text') : null;
        if (!info) return;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const chosen = this._selection;
        info.classList?.toggle('has-selection', !!chosen);
        info.innerHTML = chosen
            ? `<div>${tt('Selected: {width}x{height} tiles ({count} tiles) on layer {layer}').replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(chosen, key) ? String(chosen[key]) : token)}</div>`
            : `<div>${tt('No tiles selected')}</div>`;
        const badge = document.getElementById('rr-palette-layer-badge');
        if (badge) {
            const activeLayer = chosen?.layer || this.currentLayer || 'A';
            badge.textContent = activeLayer;
            badge.dataset.layer = activeLayer;
        }
        this.mapEditor?.syncSnapUI?.();
    }

    /**
     * The buttons that flip and turn the tile in hand (X, Y, Z and Shift+Z), at the end of the status line: the keys
     * had nothing on screen to say they exist.
     */
    static get TURNS() {
        const turn = '<path d="M12.6 5.4A5.4 5.4 0 1 0 13.4 9.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M13.6 1.9v4.4H9.2z" fill="currentColor"/>';
        const flipH = '<path d="M8 1.6v2.3M8 6.85v2.3M8 12.1v2.3" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" opacity="0.75"/><path d="M1.8 3.2L6.3 8l-4.5 4.8z" fill="currentColor" stroke="currentColor" stroke-width="0.9" stroke-linejoin="round"/><path d="M14.2 3.2L9.7 8l4.5 4.8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>';
        const flipV = '<path d="M1.6 8h2.3M6.85 8h2.3M12.1 8h2.3" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" opacity="0.75"/><path d="M3.2 1.8L8 6.3l4.8-4.5z" fill="currentColor" stroke="currentColor" stroke-width="0.9" stroke-linejoin="round"/><path d="M3.2 14.2L8 9.7l4.8 4.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>';
        return [
            { op: 'flipH', label: 'Flip Horizontally', art: flipH },
            { op: 'flipV', label: 'Flip Vertically', art: flipV },
            { op: 'rotateCCW', label: 'Rotate Counterclockwise', art: `<g transform="matrix(-1 0 0 1 16 0)">${turn}</g>` },
            { op: 'rotateCW', label: 'Rotate Clockwise', art: turn }
        ];
    }

    static turnButtonsHtml() {
        return TilesetPaletteViewer.TURNS.map(({ op, art }) =>
            `<button type="button" class="rr-brush-turn" data-turn="${op}"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">${art}</svg></button>`).join('');
    }

    /** Their tooltips, in the editor's language, each ending with its key. */
    labelTurnButtons() {
        if (typeof document === 'undefined') return;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        for (const { op, label } of TilesetPaletteViewer.TURNS) {
            const button = document.querySelector(`.rr-brush-turn[data-turn="${op}"]`);
            if (!button) continue;
            const text = typeof RRMapShortcuts !== 'undefined' ? RRMapShortcuts.withKey(tt(label), op) : tt(label);
            button.title = text;
            button.setAttribute('aria-label', text);
        }
    }

    /** Refresh localized text and tooltips on the palette snap controls. */
    labelSnapControls() {
        if (typeof document === 'undefined') return;
        const t = (key, fallback) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.t(key) : fallback;
        const group = document.querySelector('#rr-palette-snap-row .rr-palette-snap-group');
        if (group) group.setAttribute('aria-label', t('toolbar.title.snapMode', 'Tile Placement Snap'));
        const keys = { grid: ['toolbar.snap.grid', 'Grid'], half: ['toolbar.snap.half', '1/2'], quarter: ['toolbar.snap.quarter', '1/4'], pixel: ['toolbar.snap.pixel', '1 Pixel'] };
        document.querySelectorAll('.rr-palette-snap-btn').forEach(btn => {
            const pair = keys[btn.dataset.snap];
            if (pair) btn.textContent = t(pair[0], pair[1]);
        });
        this.mapEditor?.syncSnapUI?.();
    }

    // Set reference to MapEditor
    setMapEditor(mapEditor) {
        this.mapEditor = mapEditor;
        this.mapEditor?.syncSnapUI?.();
    }

    // Enable or disable palette interaction
    setEnabled(enabled) {
        this.enabled = enabled;
        // Keep tool tabs available even while the shadow brush disables stamps.
        for (const id of ['tileset-preview-container', 'region-ui-container', 'object3d-ui-container']) {
            const content = document.getElementById(id);
            if (content) {
                content.style.opacity = enabled ? '1' : '0.5';
                content.style.pointerEvents = enabled ? 'auto' : 'none';
            }
        }
    }

    // Update project path when switching projects
    setProjectPath(newProjectPath) {
        this.projectPath = newProjectPath;

        // Clear cached data from previous project
        this.tilesetTextures = {};
        this.currentTileset = null;
        this.selectedTiles = [];
        this.cachedLayerCanvas = null;
        this._loadedTilesetId = null;
        this._loadedPicturesKey = null;
    }

    // Initialize the palette viewer UI in the sidebar
    initializeUI(container) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        container.innerHTML = `
            <div id="tileset-palette-container" style="display: flex; flex-direction: column; flex: 1; min-height: 0;">
                <!-- Layer Tabs -->
                <div id="tileset-tabs" style="display: flex; flex-wrap: wrap; gap: 2px; padding: 8px; background-color: var(--color-bg-surface); border-bottom: 1px solid var(--color-border); flex-shrink: 0;">
                    ${this.createLayerTab('A')}
                    ${this.createLayerTab('B')}
                    ${this.createLayerTab('C')}
                    ${this.createLayerTab('D')}
                    ${this.createLayerTab('E')}
                    ${this.createLayerTab('F')}
                    ${this.createLayerTab('G')}
                    ${this.createLayerTab('R', TilesetPaletteViewer.tabIcon('region'))}
                    ${this.createLayerTab('O', TilesetPaletteViewer.tabIcon('object3d'))}
                    ${this.createLayerTab('S', TilesetPaletteViewer.tabIcon('structure2d'))}
                </div>

                <!-- Tileset Preview Canvas -->
                <div id="tileset-preview-container" class="rr-accent-scrollbar" style="flex: 1; overflow-x: hidden; overflow-y: auto; scrollbar-gutter: stable; background-color: transparent; position: relative; min-height: 0;">
                    <canvas id="tileset-preview-canvas" style="display: block; image-rendering: pixelated; cursor: crosshair; width: 100%; height: auto;"></canvas>
                    <div id="tileset-empty-message" style="display: none; padding: 20px; text-align: center; color: var(--color-text-dim); font-size: 11px;">
                        ${tt('No tileset image assigned')}<br/>${tt('for this layer')}
                    </div>
                </div>

                <!-- Region UI Container (shown when R tab is active) -->
                <div id="region-ui-container" style="flex: 1; display: none; min-height: 0;"></div>

                <!-- 2D structures (shown when S tab is active): a click on one places it on the map -->
                <div id="structure2d-ui-container" class="rr-accent-scrollbar" style="flex: 1; display: none; min-height: 0; overflow-y: auto; flex-direction: column;"></div>

                <!-- 3D object UI Container (shown when O tab is active) -->
                <div id="object3d-ui-container" style="flex: 1; display: none; min-height: 0;"></div>

                <!-- Model props UI Container (shown when M tab is active) -->
                <div id="model-props-ui-container" style="flex: 1; display: none; min-height: 0;"></div>

                <!-- Terrain UI Container (shown when T tab is active) -->
                <div id="terrain-ui-container" style="flex: 1; display: none; min-height: 0;"></div>
                <div id="pieces-ui-container" style="flex: 1; display: none; min-height: 0;"></div>

                <!-- Selection Info & Unified Brush Controls -->
                <div id="selection-info" style="padding: 8px; background-color: var(--color-bg-list-item); border-top: 1px solid var(--color-border); font-size: 10px; color: var(--color-text-muted); flex-shrink: 0;">
                    <div class="rr-selection-row">
                        <div id="selection-info-text"><div>${tt('No tiles selected')}</div></div>
                    </div>
                    <div id="rr-palette-controls-bar" class="rr-palette-controls-bar">
                        <span id="rr-palette-layer-badge" class="rr-palette-layer-badge" data-layer="A">A</span>
                        <div class="rr-brush-turns">${TilesetPaletteViewer.turnButtonsHtml()}</div>
                        <div id="rr-palette-snap-row" class="rr-palette-snap-wrap" data-snap-applicable="true" data-snap-mode="grid">
                            <div class="rr-palette-snap-group" role="radiogroup" aria-label="Tile Placement Snap" data-i18n-aria="toolbar.title.snapMode">
                                <button type="button" class="rr-palette-snap-btn is-active" data-snap="grid" role="radio" aria-checked="true" data-i18n="toolbar.snap.grid">Grid</button>
                                <button type="button" class="rr-palette-snap-btn" data-snap="half" role="radio" aria-checked="false" data-i18n="toolbar.snap.half">1/2</button>
                                <button type="button" class="rr-palette-snap-btn" data-snap="quarter" role="radio" aria-checked="false" data-i18n="toolbar.snap.quarter">1/4</button>
                                <button type="button" class="rr-palette-snap-btn" data-snap="pixel" role="radio" aria-checked="false" data-i18n="toolbar.snap.pixel">1 Pixel</button>
                            </div>
                            <select id="map-snap-mode" hidden aria-hidden="true" tabindex="-1">
                                <option value="grid">Grid</option>
                                <option value="half">1/2</option>
                                <option value="quarter">1/4</option>
                                <option value="pixel">1 Pixel</option>
                            </select>
                        </div>
                    </div>
                    <div id="rr-palette-snap-hint" class="rr-palette-snap-hint" style="display: none;"></div>
                </div>
            </div>
        `;

        this.setupEventListeners();
    }

    /**
     * The mark on a tab that is not a letter.
     *
     * Drawn rather than typed: an emoji is the host's font, not the editor's,
     * so it ignores the theme, sits on its own baseline and looks like a
     * different piece of software on every platform.
     *
     * Coloured, and by their own palettes rather than by the text colour. At
     * this size an outline in one hue is a smudge — a few pixels of stroke
     * next to a letter of the same colour reads as a mark on the screen rather
     * than as a picture of anything. Solid blocks of colour carry at twelve
     * pixels where line work does not, and they tie each tab to the overlay it
     * opens: the region swatches are drawn from across the wheel exactly as
     * the region palette is, and the cube is in the warm half the object
     * palette lives in.
     *
     * Mid-saturation and mid-lightness, so both hold up against a light
     * background and a dark one.
     */
    static tabIcon(kind) {
        const open = '<svg viewBox="0 0 16 16" width="13" height="13"'
            + ' aria-hidden="true" style="vertical-align: -2px; flex-shrink: 0;">';
        if (kind === 'region') {
            // Four cells, four colours: an area of the map, told apart by number.
            const cells = [
                [1.5, 1.5, '#e05c4e'], [9, 1.5, '#e8a33d'],
                [1.5, 9, '#35a89b'], [9, 9, '#5b7fe8']
            ];
            return open + cells.map(([x, y, fill]) =>
                `<rect x="${x}" y="${y}" width="5.5" height="5.5" rx="1.2" fill="${fill}"/>`
            ).join('') + '</svg>';
        }
        if (kind === 'structure2d') {
            // A little house drawn flat, as a 2D structure stands on a 2D map: wall, roof, door.
            return open
                + '<path d="M2.5 7.5h11v7h-11z" fill="#c9a06b" stroke="#7a5a30" stroke-width=".8"/>'
                + '<path d="M1.5 8 8 2l6.5 6z" fill="#5b7fe8" stroke="#2f4aa0" stroke-width=".8"/>'
                + '<path d="M6.5 10.5h3v4h-3z" fill="#7a5a30"/></svg>';
        }
        if (kind === 'pieces') {
            // Two blocks and a gable on them: things built on the ground.
            return open
                + '<path d="M1.5 9.5h6v5h-6z" fill="#c9a06b" stroke="#7a5a30" stroke-width=".8"/>'
                + '<path d="M8.5 9.5h6v5h-6z" fill="#b8b8b8" stroke="#666666" stroke-width=".8"/>'
                + '<path d="M1 9.5l7-6 7 6z" fill="#c1443c" stroke="#7a2a24" stroke-width=".8"/></svg>';
        }
        if (kind === 'terrain') {
            // Two green hills on a strip of ground: land with a shape.
            return open
                + '<path d="M1 14.5h14v1H1z" fill="#6b7a8a"/>'
                + '<path d="M1 14.5c2-6 4.5-8 7-7.5 1.5.3 2.3 1.6 3.5 1.2 1.5-.5 2.3-2 3.5-1.7v8z" fill="#3fa34d"/>'
                + '<path d="M1 14.5c1.5-3.2 3.2-5 5-5.3 2.4-.4 3.6 2.4 6.2 2.6 1.1.1 2-.4 2.8-.9v3.6z" fill="#2c7a3a"/></svg>';
        }
        if (kind === 'model3d') {
            // A model on a stand: a teal monitor-shaped block on a plinth,
            // distinct from the amber cube of the object tab beside it.
            return open
                + '<path d="M2.5 12.5h11v2h-11z" fill="#6b7a8a"/>'
                + '<path d="M6.5 10.5h3v2h-3z" fill="#8a9aab"/>'
                + '<path d="M3 2.5 8 1l5 1.5v6L8 10 3 8.5z" fill="#2fbfb0"/>'
                + '<path d="M3 2.5 8 4v6L3 8.5z" fill="#1f8f85"/>'
                + '<path d="M13 2.5 8 4v6l5-1.5z" fill="#17706a"/>'
                + '<path d="M8.6 4.6l3.4-1v3.6l-3.4 1z" fill="#c8fff8"/></svg>';
        }
        /*
         * A cube, as three faces meeting in the middle rather than as an
         * outline: the silhouette alone is a hexagon, and a hexagon at twelve
         * pixels is a blob. Lit from the top left, which is the direction
         * every other icon in the editor is lit from.
         */
        return open
            + '<path d="M8 1.5 14.5 5.25 8 9 1.5 5.25z" fill="#f2c14e"/>'
            + '<path d="M1.5 5.25 8 9v6.5L1.5 11.75z" fill="#d9822b"/>'
            + '<path d="M14.5 5.25 8 9v6.5l6.5-3.75z" fill="#b3541e"/></svg>';
    }

    /**
     * The S tab: the project's 2D structures as cards (a picture of each, from its saved pictures, its name and size),
     * searchable. A click on one places it on the open 2D map (Structure2DStamp: a click a copy, a right-click on one
     * removes it, Escape stops); one never built and saved says so. Owner, 2026-11-22: there was no way to them from
     * the map, the Builder's Blueprints list only the 3D ones.
     */
    renderStructures2D() {
        const box = document.getElementById('structure2d-ui-container');
        if (!box) return;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const esc = typeof rrEscapeHtml === 'function' ? rrEscapeHtml : value => String(value);
        const reactor = typeof window !== 'undefined' ? window.reactor : null, stamp = reactor?.structure2DStamp;
        const records = (reactor?.databaseManager?.data?.structures || []).filter(entry => entry && entry.plan && entry.plan.dimension === '2d' && entry.file);
        const query = (this._structureQuery || '').trim().toLowerCase();
        const shown = records.filter(entry => !query || String(entry.name || entry.plan.name || '').toLowerCase().includes(query));
        const card = entry => {
            const plan = entry.plan, baked = plan.baked && (plan.baked.below || plan.baked.over);
            const pics = baked ? [plan.baked.below, plan.baked.over].filter(Boolean).map(name => `<img src="${esc(stamp?.pictureUrl?.(name) || '')}" alt="" loading="lazy">`).join('') : '';
            return `<button type="button" class="rr-s2d-card${stamp?.file === entry.file ? ' is-placing' : ''}${baked ? '' : ' is-unbuilt'}" data-file="${esc(entry.file)}" title="${esc(baked ? tt('Click the map to place it; right-click a placed one to remove it') : tt('Build and save it first'))}">
                <span class="rr-s2d-card-pic" style="aspect-ratio: ${plan.size[0]} / ${plan.size[1]};">${pics || `<em>${esc(tt('Not built yet'))}</em>`}</span>
                <span class="rr-s2d-card-name">${esc(entry.name || plan.name)}</span>
                <small>${plan.size[0]} × ${plan.size[1]}</small>
            </button>`;
        };
        // The placed structure selected on the map, if any: its name and spot, and what can be done with it.
        const picked = !stamp?.file && stamp?.selectedRow?.();
        const pickedPlan = picked ? stamp.planFor(picked) : null;
        const selectedBar = picked ? `
            <div class="rr-s2d-palette-selected">
                <div><strong>${esc(pickedPlan?.name || picked.file)}</strong><small>${esc(tt('At'))} ${picked.at[0]}, ${picked.at[1]} · ${esc(tt('drag it to move it'))}</small></div>
                <div class="rr-s2d-palette-selected-actions">
                    <button type="button" class="rr-btn-chip" data-placed="edit">${esc(tt('Edit Structure'))}</button>
                    <button type="button" class="rr-btn-chip" data-placed="duplicate">${esc(tt('Duplicate'))}</button>
                    <button type="button" class="rr-btn-chip-danger" data-placed="remove">${esc(tt('Remove'))}</button>
                </div>
            </div>` : (records.length && !stamp?.file ? `<p class="rr-s2d-palette-hint">${esc(tt('Pick one to place it, or click a placed one on the map to select it.'))}</p>` : '');
        box.innerHTML = `
            <div class="rr-s2d-palette-head">
                <input type="search" class="rr-s2d-palette-search" placeholder="${esc(tt('Search structures...'))}" value="${esc(this._structureQuery || '')}" aria-label="${esc(tt('Search structures...'))}">
            </div>
            ${selectedBar}
            ${records.length ? `<div class="rr-s2d-palette-grid">${shown.map(card).join('') || `<p class="rr-s2d-palette-none">${esc(tt('No structure matches.'))}</p>`}</div>`
                : `<div class="rr-s2d-palette-empty"><p>${esc(tt('No 2D structures yet.'))}</p><button type="button" class="rr-btn-secondary" data-open="structures">${esc(tt('Open Structures'))}</button></div>`}`;
        const search = box.querySelector('.rr-s2d-palette-search');
        search.addEventListener('input', () => {
            this._structureQuery = search.value;
            const at = search.selectionStart;
            this.renderStructures2D();
            const next = box.querySelector('.rr-s2d-palette-search');
            next.focus(); try { next.setSelectionRange(at, at); } catch (error) { /* search inputs */ }
        });
        box.onclick = event => {
            if (event.target.closest('[data-open="structures"]')) { reactor?.openDatabase?.('structures'); return; }
            const placed = event.target.closest('[data-placed]')?.dataset.placed;
            if (placed === 'edit') { stamp?.editSelected?.(); return; }
            if (placed === 'duplicate') { stamp?.duplicateSelected?.(); return; }
            if (placed === 'remove') { stamp?.removeSelected?.(); return; }
            const button = event.target.closest('.rr-s2d-card');
            if (!button) return;
            if (stamp?.file === button.dataset.file) { stamp.stop(); stamp.startSelecting?.(); }
            else reactor?.tilemapManager?.startStructure2DStamp?.(button.dataset.file);
            this.renderStructures2D();
        };
    }

    createLayerTab(layerName, icon = '', label = layerName) {
        const isActive = layerName === this.currentLayer;
        const displayText = icon
            ? `<span style="display: inline-flex; align-items: center; gap: 3px;">${icon}${label}</span>`
            : label;
        return `
            <button
                class="tileset-layer-tab ${isActive ? 'active' : ''}"
                data-layer="${layerName}"
                style="
                    padding: 4px 8px;
                    font-size: 10px;
                    background-color: ${isActive ? 'var(--color-bg-hover)' : 'var(--color-bg-menubar)'};
                    border: 1px solid ${isActive ? 'var(--color-accent)' : 'var(--color-border-input)'};
                    color: ${isActive ? 'var(--color-text-strong)' : 'var(--color-text)'};
                    border-radius: 3px;
                    cursor: pointer;
                    transition: all 0.2s;
                    font-weight: ${isActive ? '600' : '400'};
                "
            >${displayText}</button>
        `;
    }

    setupEventListeners() {
        // Layer tab clicks
        document.querySelectorAll('.tileset-layer-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                const layer = tab.dataset.layer;
                this.selectLayer(layer);
            });
        });

        document.querySelectorAll('.rr-brush-turn').forEach(button => {
            button.addEventListener('click', () => window.reactor?.uiManager?.turnBrush(button.dataset.turn, true));
        });
        this.labelTurnButtons();

        const applySnapChoice = (mode) => {
            window.reactor?.uiManager?.callbacks?.disableEventModeIfActive?.();
            const mapEditor = this.mapEditor || window.reactor?.uiManager?.callbacks?.getMapEditor?.();
            if (mapEditor?.setSnapMode) mapEditor.setSnapMode(mode);
        };
        document.querySelectorAll('.rr-palette-snap-btn').forEach(button => {
            button.addEventListener('click', () => {
                if (button.disabled) return;
                applySnapChoice(button.dataset.snap);
            });
        });
        const snapProxy = document.getElementById('map-snap-mode');
        if (snapProxy) {
            snapProxy.addEventListener('change', () => applySnapChoice(snapProxy.value));
        }
        this.labelSnapControls();

        // Canvas mouse events for tile selection
        const canvas = document.getElementById('tileset-preview-canvas');
        if (canvas) {
            // A graphics driver reset empties a 2D canvas as well; nothing else drew the sheet again.
            canvas.addEventListener('contextrestored', () => this.renderCurrentLayer());
            let isSelecting = false;
            let selectionStart = null;

            canvas.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                isSelecting = true;
                const rect = canvas.getBoundingClientRect();

                // Account for canvas scaling: convert client coordinates to canvas coordinates
                const scaleX = canvas.width / rect.width;
                const scaleY = canvas.height / rect.height;
                const canvasX = (e.clientX - rect.left) * scaleX;
                const canvasY = (e.clientY - rect.top) * scaleY;

                let x = Math.floor(canvasX / this.tileSize);
                let y = Math.floor(canvasY / this.tileSize);
                let actualLayer = this.currentLayer;

                // Handle merged 'A' layer - determine which sub-layer was clicked
                if (this.currentLayer === 'A' && this.mergedALayerOffsets) {
                    const clickResult = this.getSubLayerFromY(canvasY);
                    if (clickResult) {
                        actualLayer = clickResult.layer;
                        y = Math.floor((canvasY - clickResult.startY) / this.tileSize);
                    }
                }

                // Adjust for split layout on B-E layers only (not autotiles A1-A4 or A5)
                const isSplitLayer = RRTilesetSheets.isNormalSheetKey(actualLayer);
                if (isSplitLayer) {
                    // Calculate half height based on actual image height
                    const img = this.tilesetTextures[actualLayer];
                    const halfHeight = img ? (img.height / this.tileSize) : 16; // Image height in tiles
                    if (y >= halfHeight) {
                        // Clicked on bottom half - adjust x coordinate
                        x += 8; // Add 8 tiles (384px / 48px)
                        y -= halfHeight; // Adjust y to be relative to original image
                    }
                }

                // For autotiles (A1-A4), coordinates are already correct - each grid cell is one "kind"

                selectionStart = { x, y, layer: actualLayer };
                this.updateTileSelection(selectionStart, selectionStart);
            });

            canvas.addEventListener('mousemove', (e) => {
                if (isSelecting && selectionStart) {
                    const rect = canvas.getBoundingClientRect();

                    // Account for canvas scaling: convert client coordinates to canvas coordinates
                    const scaleX = canvas.width / rect.width;
                    const scaleY = canvas.height / rect.height;
                    const canvasX = (e.clientX - rect.left) * scaleX;
                    const canvasY = (e.clientY - rect.top) * scaleY;

                    let x = Math.floor(canvasX / this.tileSize);
                    let y = Math.floor(canvasY / this.tileSize);
                    let actualLayer = this.currentLayer;

                    // Merged 'A' layer: the selection rectangle lives in ONE
                    // sub-layer's coordinate frame (the one the drag started
                    // in). Clamp the drag to that sub-layer's rows — crossing
                    // into a neighboring sheet would otherwise build tile
                    // coordinates (and later tile IDs) out of range.
                    if (this.currentLayer === 'A' && this.mergedALayerOffsets) {
                        const startInfo = selectionStart && selectionStart.layer
                            ? this.mergedALayerOffsets.find(info => info.layer === selectionStart.layer)
                            : null;
                        if (startInfo) {
                            actualLayer = selectionStart.layer;
                            const clampedY = Math.min(
                                Math.max(canvasY, startInfo.startY),
                                startInfo.startY + startInfo.height - 1);
                            y = Math.floor((clampedY - startInfo.startY) / this.tileSize);
                        } else {
                            const clickResult = this.getSubLayerFromY(canvasY);
                            if (clickResult) {
                                actualLayer = clickResult.layer;
                                y = Math.floor((canvasY - clickResult.startY) / this.tileSize);
                            }
                        }
                    }

                    // Adjust for split layout on B-E layers only (not autotiles A1-A4 or A5)
                    const isSplitLayer = RRTilesetSheets.isNormalSheetKey(actualLayer);
                    if (isSplitLayer) {
                        // Calculate half height based on actual image height
                        const img = this.tilesetTextures[actualLayer];
                        const halfHeight = img ? (img.height / this.tileSize) : 16; // Image height in tiles
                        if (y >= halfHeight) {
                            x += 8;
                            y -= halfHeight;
                        }
                    }

                    // For autotiles (A1-A4), coordinates are already correct - each grid cell is one "kind"

                    this.updateTileSelection(selectionStart, { x, y, layer: actualLayer });
                }
            });

            canvas.addEventListener('mouseup', () => {
                isSelecting = false;
            });

            canvas.addEventListener('mouseleave', () => {
                isSelecting = false;
            });
        }
    }

    selectLayer(layerName) {
        // A selection belongs to the sheet it was made on: its coordinates are
        // positions on that sheet, and painting resolves them against the tile
        // ids of whichever layer each entry names. Carrying one across a switch
        // left the palette drawing no highlight — the new sheet has nothing
        // selected — while a click still painted the previous sheet's tiles.
        if (layerName !== this.currentLayer) {
            this.selectedTiles = [];
            this._selection = null;
            // Drop any hover preview built from the old selection; without a
            // selection nothing rebuilds it until the pointer moves again.
            this.mapEditor?.hideTilePreview?.();
        }

        if (this.mapEditor?.shadowPenMode) this.mapEditor.setShadowPenMode(false);
        this.currentLayer = layerName;
        this.renderSelectionInfo();
        // M, T and P are tools, not paint layers: a return to painting goes
        // back to the last tile layer, and each claims the map for its own
        // tool. The pieces tab is P, never B: B is the tileset's own sheet,
        // and one key for both lit both tabs and showed sheet B while a
        // building was being laid.
        if (layerName !== 'M' && layerName !== 'T' && layerName !== 'P' && layerName !== 'S') this.lastPaintLayer = layerName;
        // S lists the 2D structures to place; leaving it puts down the one being placed.
        const structuresContainer = document.getElementById('structure2d-ui-container');
        if (structuresContainer) structuresContainer.style.display = layerName === 'S' ? 'flex' : 'none';
        if (layerName !== 'S') window.reactor?.structure2DStamp?.stop?.();
        window.reactor?.claimMapTool?.(layerName === 'M' ? 'models' : layerName === 'T' ? 'terrain' : layerName === 'P' ? 'pieces' : 'paint');

        // Update tab styles
        document.querySelectorAll('.tileset-layer-tab').forEach(tab => {
            const isActive = tab.dataset.layer === layerName;
            tab.style.backgroundColor = isActive ? 'var(--color-bg-hover)' : 'var(--color-bg-menubar)';
            tab.style.borderColor = isActive ? 'var(--color-accent)' : 'var(--color-border-input)';
            tab.style.color = isActive ? 'var(--color-text-strong)' : 'var(--color-text)';
            tab.style.fontWeight = isActive ? '600' : '400';
            if (isActive) {
                tab.classList.add('active');
            } else {
                tab.classList.remove('active');
            }
        });

        // Handle region tab vs tileset tabs
        const tilesetContainer = document.getElementById('tileset-preview-container');
        const regionContainer = document.getElementById('region-ui-container');
        const selectionInfo = document.getElementById('selection-info');

        const object3dContainer = document.getElementById('object3d-ui-container');
        const modelPropsContainer = document.getElementById('model-props-ui-container');
        const terrainContainer = document.getElementById('terrain-ui-container');
        if (terrainContainer) terrainContainer.style.display = layerName === 'T' ? 'flex' : 'none';
        const piecesContainer = document.getElementById('pieces-ui-container');
        if (piecesContainer) piecesContainer.style.display = layerName === 'P' ? 'flex' : 'none';

        if (layerName !== 'M') this.onModelPropsTabLeft?.();
        if (layerName !== 'T') this.onTerrainTabLeft?.();
        if (layerName !== 'P') this.onPiecesTabLeft?.();
        if (layerName === 'S') {
            if (tilesetContainer) tilesetContainer.style.display = 'none';
            if (regionContainer) regionContainer.style.display = 'none';
            if (object3dContainer) object3dContainer.style.display = 'none';
            if (modelPropsContainer) modelPropsContainer.style.display = 'none';
            if (selectionInfo) selectionInfo.style.display = 'none';
            this.renderStructures2D();
            // With no structure in hand, the placed ones are picked on the map.
            const stamp = window.reactor?.structure2DStamp;
            if (stamp && !stamp.file) stamp.startSelecting?.();
        } else if (layerName === 'R') {
            // Show region UI, hide tileset preview
            if (tilesetContainer) tilesetContainer.style.display = 'none';
            if (regionContainer) regionContainer.style.display = 'flex';
            if (object3dContainer) object3dContainer.style.display = 'none';
            if (modelPropsContainer) modelPropsContainer.style.display = 'none';
            if (selectionInfo) selectionInfo.style.display = 'none';

            // Trigger region UI initialization (will be handled by main app)
            this.onRegionTabSelected?.();
        } else if (layerName === 'O') {
            // Which cells are one 3D object — the same shape of question as a
            // region, and painted the same way.
            if (tilesetContainer) tilesetContainer.style.display = 'none';
            if (regionContainer) regionContainer.style.display = 'none';
            if (object3dContainer) object3dContainer.style.display = 'flex';
            if (modelPropsContainer) modelPropsContainer.style.display = 'none';
            if (selectionInfo) selectionInfo.style.display = 'none';
            this.onObject3DTabSelected?.();
        } else if (layerName === 'T') {
            // Terrain: the brushes that shape a 3D map's ground, painted in the 3D view.
            if (tilesetContainer) tilesetContainer.style.display = 'none';
            if (regionContainer) regionContainer.style.display = 'none';
            if (object3dContainer) object3dContainer.style.display = 'none';
            if (modelPropsContainer) modelPropsContainer.style.display = 'none';
            if (selectionInfo) selectionInfo.style.display = 'none';
            this.onTerrainTabSelected?.();
        } else if (layerName === 'P') {
            // Pieces: the 3D tileset, laid in the 3D view.
            if (tilesetContainer) tilesetContainer.style.display = 'none';
            if (regionContainer) regionContainer.style.display = 'none';
            if (object3dContainer) object3dContainer.style.display = 'none';
            if (modelPropsContainer) modelPropsContainer.style.display = 'none';
            if (selectionInfo) selectionInfo.style.display = 'none';
            this.onPiecesTabSelected?.();
        } else if (layerName === 'M') {
            // Model props: 3D models placed on the map from a list.
            if (tilesetContainer) tilesetContainer.style.display = 'none';
            if (regionContainer) regionContainer.style.display = 'none';
            if (object3dContainer) object3dContainer.style.display = 'none';
            if (modelPropsContainer) modelPropsContainer.style.display = 'flex';
            if (selectionInfo) selectionInfo.style.display = 'none';
            this.onModelPropsTabSelected?.();
        } else {
            // Show tileset preview, hide region UI
            if (tilesetContainer) tilesetContainer.style.display = 'block';
            if (regionContainer) regionContainer.style.display = 'none';
            if (object3dContainer) object3dContainer.style.display = 'none';
            if (modelPropsContainer) modelPropsContainer.style.display = 'none';
            if (selectionInfo) selectionInfo.style.display = 'block';

            // Hide regions overlay when switching away from R tab
            this.onTilesetLayerSelected?.();

            // Render the selected layer
            this.renderCurrentLayer();

            // Trigger layer changed callback to update layer highlights
            if (this.onLayerChanged) {
                this.onLayerChanged(layerName);
            }

        }
    }

    // Load tileset for the current map
    async loadTilesetForMap(mapData) {
        if (!mapData || !this.fs) return;

        // Every map load passes through here, including the first one after a
        // project is opened, which is the point at which a different tile size
        // can arrive.
        this.refreshTileMetrics();

        try {
            const tilesetsPath = this.path.join(this.projectPath, 'data', 'Tilesets.json');
            if (!this.fs.existsSync(tilesetsPath)) {
                console.warn('Tilesets.json not found');
                return;
            }

            const tilesets = RRJson.parse(this.fs.readFileSync(tilesetsPath));
            let tilesetId = mapData.tilesetId || 1;
            // A map whose tileset record is gone is drawn with the first tileset there is
            // (TilemapManager.commitLoadedMap): the palette shows that one too, never the previous map's.
            if (!tilesets[tilesetId]) {
                console.warn('Tileset not found:', tilesetId);
                const fallback = Array.isArray(tilesets) ? tilesets.find(entry => entry) : null;
                tilesetId = fallback ? (fallback.id || tilesets.indexOf(fallback)) : 0;
            }
            const tilesetChanged = this._loadedTilesetId !== tilesetId;
            this.currentTileset = tilesets[tilesetId];

            if (!this.currentTileset) {
                // No tileset at all: an empty palette.
                this._loadedTilesetId = null;
                this._loadedPicturesKey = null;
                this._tilesetLoadToken = (this._tilesetLoadToken || 0) + 1;
                this.tilesetTextures = {};
                this.cachedLayerCanvas = null;
                this.selectedTiles = [];
                this.mapEditor?.hideTilePreview?.();
                this._selection = null;
                this.renderSelectionInfo();
                this.renderCurrentLayer();
                return;
            }
            this._loadedTilesetId = tilesetId;

            // Maps that share a tileset share its pictures: when the sheets
            // already loaded are these very files, they are kept. Loading them
            // again on every map opened blinked the palette empty and decoded
            // up to eleven pictures each time.
            const picturesKey = this._tilesetPicturesKey();
            const picturesLoaded = picturesKey === this._loadedPicturesKey;

            // The texture cache is keyed by SLOT, not by tileset: a slot the
            // new tileset leaves empty would keep showing the previous
            // tileset's sheet forever. Every slot starts empty and only the
            // new tileset's own sheets fill it back in.
            if (!picturesLoaded) {
                this.tilesetTextures = {};
                this._loadedPicturesKey = null;
            }
            this.cachedLayerCanvas = null;

            if (tilesetChanged) {
                // A selection's coordinates name cells on the OLD tileset's
                // sheets; painting them against the new tileset would place
                // unrelated tiles.
                this.selectedTiles = [];
                this.mapEditor?.hideTilePreview?.();
                this._selection = null;
                this.renderSelectionInfo();
            }

            // Load all tileset images (wait for them to complete). The token
            // keeps a slow older load from committing sheets, or repainting
            // the palette, after a newer map switch has superseded it.
            const token = this._tilesetLoadToken = (this._tilesetLoadToken || 0) + 1;
            if (!picturesLoaded) {
                await this.loadTilesetImages(token);
                if (token !== this._tilesetLoadToken) return;
                this._loadedPicturesKey = picturesKey;
            }

            // Render the current layer (now that images are loaded)
            this.renderCurrentLayer();
        } catch (error) {
            console.error('Error loading tileset:', error);
        }
    }

    /**
     * What the palette's pictures are read from: the project, the tile size and
     * each sheet's name with its file's date and size, so a sheet replaced on
     * disk under the same name is still loaded again.
     */
    _tilesetPicturesKey() {
        const names = this.currentTileset?.tilesetNames || [];
        return [this.projectPath, this.tileSize].concat(names.map(name => {
            if (!name) return '';
            let stamp = '';
            try {
                const stat = this.fs.statSync(this.path.join(this.projectPath, 'img', 'tilesets', name + '.png'));
                stamp = `${stat.mtimeMs}:${stat.size}`;
            } catch (error) { /* no such file, or packed: the name alone tells sheets apart */ }
            return `${name}@${stamp}`;
        })).join('|');
    }

    async loadTilesetImages(token = null) {
        if (!this.currentTileset) return;

        const tilesetNames = this.currentTileset.tilesetNames;

        // Load each tileset image
        for (let i = 0; i < tilesetNames.length; i++) {
            const name = tilesetNames[i];
            if (!name || name === '') continue;

            const layerKey = this.getLayerKeyFromIndex(i);
            const imgPath = this.path.join(this.projectPath, 'img', 'tilesets', name + '.png');

            const exists = this.fs.existsSync(imgPath)
                || (typeof window !== 'undefined' && window.RREncryptedAssets?.assetExists(imgPath));
            if (exists) {
                // Load image using Image object
                const img = new Image();
                img.src = typeof window !== 'undefined' && window.RPGReactorHost?.assetUrl
                    ? window.RPGReactorHost.assetUrl(imgPath)
                    : (typeof window !== 'undefined' && window.RPGReactorAssetUrl
                        ? window.RPGReactorAssetUrl(imgPath)
                        : 'file://' + imgPath.replace(/\\/g, '/'));

                await new Promise((resolve) => {
                    img.onload = () => {
                        if (token === null || token === this._tilesetLoadToken) {
                            this.tilesetTextures[layerKey] = img;
                        }
                        resolve();
                    };
                    img.onerror = () => {
                        console.error(`Failed to load tileset image: ${imgPath}`);
                        resolve();
                    };
                });
            }
        }
    }

    getLayerKeyFromIndex(index) {
        return RRTilesetSheets.keyFromIndex(index) || 'A1';
    }

    renderCurrentLayer() {
        const canvas = document.getElementById('tileset-preview-canvas');
        const emptyMessage = document.getElementById('tileset-empty-message');
        if (!canvas) return;

        const ctx = canvas.getContext('2d');

        // Handle merged 'A' layer (A1-A5 stacked)
        if (this.currentLayer === 'A') {
            this.renderMergedALayer(ctx, canvas, emptyMessage);
            this.cacheCurrentLayer(canvas);
            return;
        }

        const img = this.tilesetTextures[this.currentLayer];

        if (!img) {
            // No image for this layer
            canvas.style.display = 'none';
            emptyMessage.style.display = 'block';
            return;
        }

        canvas.style.display = 'block';
        emptyMessage.style.display = 'none';

        // Check if this is an autotile layer (A1-A4)
        const isAutotileLayer = ['A1', 'A2', 'A3', 'A4'].includes(this.currentLayer);

        if (isAutotileLayer) {
            // Autotiles: show compact preview grid (one tile per "kind")
            // First draw checkerboard, then render autotile palette on top
            const tempCanvas = document.createElement('canvas');
            const tempCtx = tempCanvas.getContext('2d');
            this.renderAutotilePalette(tempCtx, img, this.currentLayer);

            // Set main canvas size to match
            canvas.width = tempCanvas.width;
            canvas.height = tempCanvas.height;

            // Draw checkerboard on main canvas
            this.drawCheckerboard(ctx, canvas.width, canvas.height);

            // Draw autotile palette on top
            ctx.drawImage(tempCanvas, 0, 0);
        } else if (this.currentLayer === 'A5') {
            // A5 is 384x768 - display as-is, no splitting needed
            const scale = 1;
            canvas.width = img.width * scale;
            canvas.height = img.height * scale;

            // Draw checkerboard background for transparency
            this.drawCheckerboard(ctx, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, img.width * scale, img.height * scale);

            this.drawGrid(ctx, img.width, img.height, scale);

        } else {
            // Regular tile layers (B, C, D, E) are 768px wide
            // RPG Maker style: split the 768px wide image into two 384px columns stacked vertically
            const halfWidth = img.width / 2;
            const scale = 1;

            canvas.width = halfWidth * scale;
            canvas.height = img.height * 2 * scale; // Double height to fit both halves

            // Draw checkerboard background for transparency
            this.drawCheckerboard(ctx, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = false;

            // Draw left half at top
            ctx.drawImage(img, 0, 0, halfWidth, img.height, 0, 0, halfWidth * scale, img.height * scale);

            // Draw right half at bottom
            ctx.drawImage(img, halfWidth, 0, halfWidth, img.height, 0, img.height * scale, halfWidth * scale, img.height * scale);

            this.drawGrid(ctx, halfWidth, img.height * 2, scale);
        }

        // OPTIMIZATION: Cache the rendered layer for fast redrawing during selection
        this.cacheCurrentLayer(canvas);
    }

    // Cache the current canvas content for fast redraws
    cacheCurrentLayer(canvas) {
        // A layer whose sheets all failed to load renders into a 0x0 canvas,
        // and drawImage throws InvalidStateError on those instead of no-oping.
        if (!canvas || !canvas.width || !canvas.height) return;
        if (!this.cachedLayerCanvas) {
            this.cachedLayerCanvas = document.createElement('canvas');
        }
        this.cachedLayerCanvas.width = canvas.width;
        this.cachedLayerCanvas.height = canvas.height;
        const cacheCtx = this.cachedLayerCanvas.getContext('2d');
        cacheCtx.drawImage(canvas, 0, 0);
    }

    // Restore cached layer to main canvas (fast redraw)
    restoreCachedLayer() {
        if (!this.cachedLayerCanvas) return;
        const canvas = document.getElementById('tileset-preview-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(this.cachedLayerCanvas, 0, 0);
    }

    renderMergedALayer(ctx, canvas, emptyMessage) {
        // Render A1-A5 stacked vertically
        canvas.style.display = 'block';
        emptyMessage.style.display = 'none';

        let currentY = 0;
        const layersToRender = ['A1', 'A2', 'A3', 'A4', 'A5'];
        const layerHeights = [];

        // Calculate total height needed
        for (const layer of layersToRender) {
            const img = this.tilesetTextures[layer];
            if (!img) continue;

            let height;
            if (layer === 'A1') {
                height = 2 * this.tileSize; // 2 rows (8 cols x 2 rows)
            } else if (layer === 'A2' || layer === 'A3') {
                height = 4 * this.tileSize; // 4 rows each
            } else if (layer === 'A4') {
                height = 6 * this.tileSize; // 6 rows
            } else if (layer === 'A5') {
                height = img.height; // Full A5 height
            }
            layerHeights.push({ layer, height, startY: currentY });
            currentY += height;
        }

        // Determine canvas width - use widest layer (A2/A3/A4/A5 are 8 cols).
        // A1 is narrower at 2 cols and sits inside this.
        const canvasWidth = 8 * this.tileSize;
        canvas.width = canvasWidth;
        canvas.height = currentY;

        // Draw checkerboard background for transparency
        this.drawCheckerboard(ctx, canvas.width, canvas.height);

        // Render each layer
        for (const layerInfo of layerHeights) {
            const { layer, startY } = layerInfo;
            const img = this.tilesetTextures[layer];
            if (!img) continue;

            // Save context and translate to layer position
            ctx.save();
            ctx.translate(0, startY);

            // Create a temporary canvas for this layer
            const tempCanvas = document.createElement('canvas');
            const tempCtx = tempCanvas.getContext('2d');

            if (['A1', 'A2', 'A3', 'A4'].includes(layer)) {
                this.renderAutotilePalette(tempCtx, img, layer);
                ctx.drawImage(tempCanvas, 0, 0);
            } else if (layer === 'A5') {
                tempCanvas.width = img.width;
                tempCanvas.height = img.height;
                // Note: Checkerboard is drawn on main canvas, temp canvas just draws the image
                tempCtx.imageSmoothingEnabled = false;
                tempCtx.drawImage(img, 0, 0);
                this.drawGrid(tempCtx, img.width, img.height, 1);
                ctx.drawImage(tempCanvas, 0, 0);
            }

            ctx.restore();
        }

        // Store layer offsets for click detection
        this.mergedALayerOffsets = layerHeights;
    }

    renderAutotilePalette(ctx, img, layer) {
        const canvas = ctx.canvas;
        const tileSize = this.tileSize;

        // Autotile palette layout:
        // A1: 16 kinds (8 cols × 2 rows - water types + waterfalls spread horizontally)
        // A2: 32 kinds (8 cols × 4 rows - ground autotiles)
        // A3: 32 kinds (8 cols × 4 rows - building/wall autotiles)
        // A4: 48 kinds (8 cols × 6 rows - wall and roof autotiles)
        //     Even rows (0,2,4): Roofs 2×3 blocks, Odd rows (1,3,5): Walls 2×2 blocks

        let gridCols, gridRows;

        switch(layer) {
            case 'A1':
                gridCols = 8;
                gridRows = 2;
                break;
            case 'A2':
                gridCols = 8;
                gridRows = 4;
                break;
            case 'A3':
                gridCols = 8;
                gridRows = 4;
                break;
            case 'A4':
                gridCols = 8;
                gridRows = 6;
                break;
        }

        canvas.width = gridCols * tileSize;
        canvas.height = gridRows * tileSize;

        // Clear canvas (no checkerboard here - it's drawn by the caller)
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = false;

        // Draw each autotile preview
        for (let row = 0; row < gridRows; row++) {
            for (let col = 0; col < gridCols; col++) {
                const destX = col * tileSize;
                const destY = row * tileSize;
                const kindIndex = row * gridCols + col;

                // Draw properly assembled autotile preview
                this.drawAutotilePreview(ctx, img, layer, kindIndex, destX, destY, tileSize);
            }
        }

        // Draw grid
        this.drawGrid(ctx, canvas.width, canvas.height, 1);
    }

    drawAutotilePreview(ctx, img, layer, kindIndex, destX, destY, tileSize) {
        // Each autotile "kind" is arranged in a 2x3 block (96px wide, 144px tall for A2-A4)
        // The top-left tile (48x48) is the preview tile used in the palette

        let srcX, srcY;

        if (layer === 'A1') {
            // A1: 8 cols × 2 rows palette layout
            // Palette shows: Water A, Rocks C, Water B, Rocks C overlay, Water D, Waterfall E, Water D, Waterfall E (row 1)
            // Tileset IMAGE has 4 source rows, each with blocks at positions [0, 3, 4, 7]
            const paletteCol = kindIndex % 8;  // 0-7
            const paletteRow = Math.floor(kindIndex / 8);  // 0 or 1

            // RPG Maker MZ A1 structure (from corescript)
            const kindToBlock = [
                [0, 0], [0, 1], [3, 0], [3, 1], [4, 0], [7, 0], [4, 1], [7, 1], // kinds 0-7
                [0, 2], [3, 2], [0, 3], [3, 3], [4, 2], [7, 2], [4, 3], [7, 3]  // kinds 8-15
            ];

            const [block, sourceRow] = kindToBlock[kindIndex];

            srcX = block * tileSize * 2;  // Block position in pixels
            srcY = sourceRow * tileSize * 3;  // Source row in pixels
        } else if (layer === 'A2') {
            // A2: Ground autotiles (8 columns × 4 rows of 2x3 blocks)
            const col = kindIndex % 8;
            const row = Math.floor(kindIndex / 8);
            srcX = col * tileSize * 2;  // Each block is 2 tiles (96px) wide
            srcY = row * tileSize * 3;  // Each block is 3 tiles (144px) tall
        } else if (layer === 'A3') {
            // A3: Building/wall autotiles (8 columns × 4 rows of 2x2 blocks)
            const col = kindIndex % 8;
            const row = Math.floor(kindIndex / 8);
            srcX = col * tileSize * 2;  // Each block is 2 tiles (96px) wide
            srcY = row * tileSize * 2;  // Each block is 2 tiles (96px) tall for A3
        } else if (layer === 'A4') {
            // A4: Wall and roof autotiles (8 columns × 6 rows)
            // Even rows: Roofs (2×3), Odd rows: Walls (2×2)
            const col = kindIndex % 8;
            const row = Math.floor(kindIndex / 8);
            srcX = col * tileSize * 2;  // Each block is 2 tiles (96px) wide

            // Calculate Y position: roofs are 3 tiles tall, walls are 2 tiles tall
            // Pattern: Roof(3) Wall(2) Roof(3) Wall(2) Roof(3) Wall(2)
            const pairIndex = Math.floor(row / 2);  // Which roof+wall pair (0, 1, or 2)
            const isWall = row % 2 === 1;
            srcY = pairIndex * tileSize * 5 + (isWall ? tileSize * 3 : 0);
        }

        // Extract just the top-left preview tile (48x48)
        ctx.drawImage(
            img,
            srcX, srcY,
            tileSize, tileSize,
            destX, destY,
            tileSize, tileSize
        );
    }


    drawGrid(ctx, width, height, scale) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = 1;

        const tileSize = this.tileSize * scale;

        // Draw vertical lines
        for (let x = 0; x <= width * scale; x += tileSize) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height * scale);
            ctx.stroke();
        }

        // Draw horizontal lines
        for (let y = 0; y <= height * scale; y += tileSize) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(width * scale, y);
            ctx.stroke();
        }
    }

    updateTileSelection(start, end) {
        if (window.reactor?.mapTool !== 'paint') window.reactor?.claimMapTool?.('paint');
        const canvas = document.getElementById('tileset-preview-canvas');
        if (!canvas) return;
        if (this.mapEditor?.mapStamp) this.mapEditor.clearMapStamp();

        // Calculate selection rectangle
        const minX = Math.min(start.x, end.x);
        const maxX = Math.max(start.x, end.x);
        const minY = Math.min(start.y, end.y);
        const maxY = Math.max(start.y, end.y);

        const width = maxX - minX + 1;
        const height = maxY - minY + 1;

        // Determine the actual layer (use layer from start if available, else currentLayer)
        const actualLayer = start.layer || this.currentLayer;

        // Store selected tiles
        this.selectedTiles = [];
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                this.selectedTiles.push({ x, y, layer: actualLayer });
            }
        }

        // OPTIMIZATION: Use cached layer instead of re-rendering
        this.restoreCachedLayer();
        this.drawSelectionOverlay(minX, minY, width, height, actualLayer);

        // Update selection info
        this._selection = { width, height, count: this.selectedTiles.length,
            layer: this.currentLayer === 'A' ? actualLayer : this.currentLayer };
        this.renderSelectionInfo();

        // Auto-toggle erase mode based on tile transparency
        this.autoToggleEraseMode();
    }

    // Check if selected tiles are transparent and auto-toggle erase mode
    autoToggleEraseMode() {
        if (!this.mapEditor) return;

        const isTransparent = this.isSelectionTransparent();

        if (isTransparent && !this.mapEditor.eraserMode) {
            // Enable erase mode when selecting transparent tile
            this.mapEditor.setEraserMode(true);
        } else if (!isTransparent) {
            // ALWAYS disable erase mode when selecting non-transparent tile
            // This ensures that after using eraser, selecting a real tile lets you paint again
            this.mapEditor.setEraserMode(false);

            // Auto-activate previous tool (or pencil if no previous tool) if no tool is currently selected
            if (!this.mapEditor.currentTool && !this.mapEditor.shadowPenMode) {
                // Use previous tool, or default to pencil
                const toolToActivate = this.mapEditor.previousTool || 'pencil';
                this.mapEditor.setTool(toolToActivate);

                // Update button UI state
                const toolBtn = document.querySelector(`[data-tool="${toolToActivate}"]`);
                if (toolBtn) {
                    // Remove active from all tool buttons first
                    document.querySelectorAll('.tool-draw-mode').forEach(btn => {
                        btn.classList.remove('active');
                    });
                    // Add active to the restored tool button
                    toolBtn.classList.add('active');
                }
            }
        }
    }

    // Check if the currently selected tiles are fully transparent
    isSelectionTransparent() {
        if (!this.selectedTiles || this.selectedTiles.length === 0) {
            return false;
        }

        // Sample the SOURCE tileset sheet, not the palette canvas — the
        // palette composites the checkerboard behind every tile, so its
        // alpha channel reads 255 everywhere and this check never fired.
        // Only layers whose palette grid maps 1:1 onto the sheet qualify
        // (B–E and A5); autotile grids (A1–A4) are rendered previews whose
        // grid cells don't correspond to sheet cells, and a wrong
        // "transparent" verdict would arm the eraser on a real tile.
        const tileSize = this.tileSize;
        if (!this._transparencyScratch) {
            this._transparencyScratch = document.createElement('canvas');
        }
        // The viewer outlives projects, and the next one may have larger tiles.
        if (this._transparencyScratch.width !== tileSize || this._transparencyScratch.height !== tileSize) {
            this._transparencyScratch.width = tileSize;
            this._transparencyScratch.height = tileSize;
        }
        const sctx = this._transparencyScratch.getContext('2d', { willReadFrequently: true });

        for (const tile of this.selectedTiles) {
            const layer = tile.layer || this.currentLayer;
            if (!RRTilesetSheets.isNormalSheetKey(layer) && layer !== 'A5') return false;

            const img = this.tilesetTextures[layer];
            if (!img || !img.width) return false;

            try {
                sctx.clearRect(0, 0, tileSize, tileSize);
                sctx.drawImage(img,
                    tile.x * tileSize, tile.y * tileSize, tileSize, tileSize,
                    0, 0, tileSize, tileSize);
                // Sample the WHOLE tile. Reading only the centre 24x24 left a
                // 12px border unexamined, so a tile carrying just a thin sliver
                // of art — the few rows that continue an object from the tile
                // above — read as fully transparent and armed the eraser, and
                // painting with it wiped tiles instead of placing them. The
                // source rect is drawn 1:1 into a cleared scratch canvas, so
                // there is no neighbouring-tile bleed to crop away.
                const data = sctx.getImageData(0, 0, tileSize, tileSize).data;
                for (let i = 3; i < data.length; i += 4) {
                    if (data[i] > 0) {
                        // Found a non-transparent pixel
                        return false;
                    }
                }
            } catch (e) {
                // If we can't read the image data, assume not transparent
                console.warn('Could not check transparency:', e);
                return false;
            }
        }

        // All selected tiles are fully transparent
        return true;
    }

    drawSelectionOverlay(x, y, width, height, layer = null) {
        const canvas = document.getElementById('tileset-preview-canvas');
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        const scale = 1;
        const tileSize = this.tileSize * scale;

        // Convert original image coordinates to canvas coordinates
        let canvasX = x;
        let canvasY = y;

        // Handle merged 'A' layer - add Y offset for the sublayer
        if (this.currentLayer === 'A' && layer && this.mergedALayerOffsets) {
            const sublayerInfo = this.mergedALayerOffsets.find(info => info.layer === layer);
            if (sublayerInfo) {
                canvasY = y + (sublayerInfo.startY / this.tileSize); // Add sublayer offset in tiles
            }
        }

        // For split layout (B-E layers only, not autotiles A1-A4 or A5), need to handle tiles from right half (x >= 8)
        // These are drawn in the bottom half of the canvas
        const actualLayer = layer || this.currentLayer;
        const isSplitLayer = RRTilesetSheets.isNormalSheetKey(actualLayer);

        if (isSplitLayer && x >= 8) {
            // Right half of original image (x 8-15) displays in bottom half
            const img = this.tilesetTextures[actualLayer];
            const halfHeight = img ? (img.height / this.tileSize) : 16; // Image height in tiles
            canvasX = x - 8;  // Map x 8-15 to canvas x 0-7
            canvasY = y + halfHeight; // Offset down by the image height
        }

        // For autotiles (A1-A4), coordinates are already correct - canvas matches grid

        // Draw selection rectangle
        ctx.strokeStyle = '#007acc';
        ctx.lineWidth = 2;
        ctx.strokeRect(
            canvasX * tileSize,
            canvasY * tileSize,
            width * tileSize,
            height * tileSize
        );

        // Draw semi-transparent overlay
        ctx.fillStyle = 'rgba(0, 122, 204, 0.2)';
        ctx.fillRect(
            canvasX * tileSize,
            canvasY * tileSize,
            width * tileSize,
            height * tileSize
        );
    }

    // Get currently selected tiles for painting
    getSelectedTiles() {
        // console.log('getSelectedTiles called, returning:', this.selectedTiles);
        return this.selectedTiles;
    }

    // Clear selection
    clearSelection() {
        this.selectedTiles = [];
        this.renderCurrentLayer();
        this._selection = null;
        this.renderSelectionInfo();
    }

    // Helper to determine which sub-layer of merged 'A' was clicked
    getSubLayerFromY(canvasY) {
        if (!this.mergedALayerOffsets) return null;

        for (const layerInfo of this.mergedALayerOffsets) {
            if (canvasY >= layerInfo.startY && canvasY < layerInfo.startY + layerInfo.height) {
                return layerInfo;
            }
        }
        return null;
    }

    // Draw a checkerboard pattern to represent transparency. Canvas 2D
    // cannot parse var(--…) — resolve to concrete colors.
    drawCheckerboard(ctx, width, height, squareSize = 8) {
        const color1 = ThemeColors.resolve('--color-tileset-checker-primary', '#808080');
        const color2 = ThemeColors.resolve('--color-tileset-checker-secondary', '#999999');

        for (let y = 0; y < height; y += squareSize) {
            for (let x = 0; x < width; x += squareSize) {
                // Alternate colors in checkerboard pattern
                const isEven = (Math.floor(x / squareSize) + Math.floor(y / squareSize)) % 2 === 0;
                ctx.fillStyle = isEven ? color1 : color2;
                ctx.fillRect(x, y, squareSize, squareSize);
            }
        }
    }
}

TilesetPaletteViewer.prototype.tileSize = 48;
