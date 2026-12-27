/**
 * MvMzGeneratorTool - Forge tool for linking external RPG Maker MV and MZ
 * Character Generator directories (and custom part packs), browsing & compositing
 * parts live, and exporting Face / Walk (TV) / Downed (TVD) / Side-View (SV)
 * sheets straight into the current RPG Reactor project.
 */
class MvMzGeneratorTool {
    /** What the picker calls each category, and each colour slot that isn't named after one. */
    static LABELS = Object.freeze({
        Body: 'Body', Face: 'Face Shape', Eyes: 'Eyes', Eyebrows: 'Eyebrows', Nose: 'Nose', Mouth: 'Mouth', Ears: 'Ears',
        FrontHair: 'Front Hair', RearHair: 'Rear Hair', Beard: 'Beard', FacialMark: 'Facial Mark', BeastEars: 'Animal ears',
        Clothing: 'Clothing', Cloak: 'Cloak', AccA: 'Accessory A', AccB: 'Accessory B', Glasses: 'Glasses',
        Wing: 'Wing', Tail: 'Tail', Skin: 'Skin', Hair: 'Hair', Underwear: 'Underwear'
    });

    constructor() {
        this.contentEl = null;
        this.projectController = null;
        this.bodyType = 'Female';
        this.activeCategory = 'Body';
        this.selection = {};
        this.colors = {};          // { [slot]: '#rrggbb' }
        this.catalog = { sources: [], bodies: {} };
        this.linkedDirs = [];
        this.exportName = 'Actor_Gen';
        this.imageCache = new Map(); // file path -> promise of its pixels
        this._slots = {};          // { [category]: Set of the colour slots its part has }
        this._drawing = null;
        this._stale = false;
    }

    _tt(text) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
    }

    _esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    _label(name) {
        return this._tt(MvMzGeneratorTool.LABELS[name] || name);
    }

    _fs() {
        if (typeof window !== 'undefined' && window.RPGReactorHost?.fs) return window.RPGReactorHost.fs;
        try { return typeof require === 'function' ? require('fs') : null; } catch (_) { return null; }
    }

    _path() {
        if (typeof window !== 'undefined' && window.RPGReactorHost?.path) return window.RPGReactorHost.path;
        try { return typeof require === 'function' ? require('path') : null; } catch (_) { return null; }
    }

    renderInto(contentEl, projectController) {
        this.contentEl = contentEl;
        this.projectController = projectController;
        const cat = globalThis.RRMvMzGeneratorCatalog;
        if (!cat || !contentEl) return;
        // A browser can't read a folder on this computer by its path.
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web') {
            contentEl.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-text-muted); font-size: 12px;">${this._esc(this._tt('The MV/MZ Generator needs the desktop editor.'))}</div>`;
            return;
        }
        this.linkedDirs = cat.loadLinkedDirs();
        this._scan();
        this._renderShell();
        this._renderAll();
    }

    detach() {
        this.imageCache.clear();
        this.contentEl = null;
    }

    _find(selector) {
        return this.contentEl ? this.contentEl.querySelector(selector) : null;
    }

    // ── Folders and parts ─────────────────────────────────────────────────────

    _scan() {
        this.catalog = globalThis.RRMvMzGeneratorCatalog.scanDirectories(this.linkedDirs, this._fs(), this._path());
        const body = this.catalog.bodies[this.bodyType] || {};
        for (const [category, id] of Object.entries(this.selection)) {
            if (!body[category]?.some(part => part.id === id)) delete this.selection[category];
        }
        this._startCharacter();
    }

    /** The first part of each basic category, when nothing is picked yet. */
    _startCharacter() {
        if (Object.keys(this.selection).length) return;
        const body = this.catalog.bodies[this.bodyType] || {};
        for (const category of globalThis.RRMvMzGeneratorCatalog.BASIC_CATEGORIES) {
            if (body[category]?.length) this.selection[category] = body[category][0].id;
        }
    }

    async linkDirectory() {
        const tt = text => this._tt(text);
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const dir = await RRFolderPicker.pick({ title: tt('Link Generator Directory') });
        if (!dir) return;
        const resolved = cat.resolveGeneratorRoot(dir, this._fs(), this._path());
        if (!resolved) {
            await RRDialog.alert(
                tt('No Face, TV, TVD, SV, or Variation generator folders were found in that directory.'),
                { title: tt('Link Generator Directory'), kind: 'warning' }
            );
            return;
        }
        // The same parts twice, as an install folder and its Generator folder, are linked once.
        if (this.catalog.sources.some(source => source.rootPath === resolved)) return;
        this.linkedDirs = cat.saveLinkedDirs([...this.linkedDirs, dir]);
        this.rescan();
    }

    removeDirectory(index) {
        this.linkedDirs = globalThis.RRMvMzGeneratorCatalog.saveLinkedDirs(this.linkedDirs.filter((_, at) => at !== index));
        this.selection = {};
        this.rescan();
    }

    rescan() {
        this.imageCache.clear();
        this._scan();
        this._renderAll();
    }

    randomize() {
        const body = this.catalog.bodies[this.bodyType] || {};
        const basics = globalThis.RRMvMzGeneratorCatalog.BASIC_CATEGORIES;
        this.selection = {};
        for (const [category, list] of Object.entries(body)) {
            if (!list.length || (!basics.includes(category) && Math.random() < 0.6)) continue;
            this.selection[category] = list[Math.floor(Math.random() * list.length)].id;
        }
        this._markParts();
        this.refreshPreviews();
    }

    // ── Drawing sheets ────────────────────────────────────────────────────────

    /** A picture's pixels on a canvas the size of its sheet, or null when it can't be read. */
    _loadPixels(filePath, sheetKind) {
        if (!this.imageCache.has(filePath)) {
            this.imageCache.set(filePath, new Promise(resolve => {
                const spec = globalThis.RRMvMzGeneratorCatalog.SHEET_KINDS[sheetKind];
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = spec.width;
                    canvas.height = spec.height;
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    ctx.imageSmoothingEnabled = false;
                    // MZ draws some face parts on 160px, centred on the 144px face.
                    if (sheetKind === 'Face') ctx.drawImage(img, Math.round((spec.width - img.width) / 2), Math.round((spec.height - img.height) / 2));
                    else ctx.drawImage(img, 0, 0, spec.width, spec.height);
                    resolve(ctx.getImageData(0, 0, spec.width, spec.height));
                };
                img.onerror = () => { this.imageCache.delete(filePath); resolve(null); };
                img.src = RRAssetFiles.toUrl(filePath);
            }));
        }
        return this.imageCache.get(filePath);
    }

    /** One sheet of the character: { canvas, layers, unread, slots }, `slots` the colour slots by category. */
    async composeSheet(sheetKind) {
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const spec = cat.SHEET_KINDS[sheetKind];
        const plan = cat.buildCompositePlan(this.catalog, this.bodyType, this.selection, sheetKind);
        const colors = { ...this.colors };
        const loaded = await Promise.all(plan.map(layer => Promise.all([
            this._loadPixels(layer.filePath, sheetKind),
            layer.maskPath ? this._loadPixels(layer.maskPath, sheetKind) : null
        ])));
        const canvas = document.createElement('canvas');
        const layerCanvas = document.createElement('canvas');
        canvas.width = layerCanvas.width = spec.width;
        canvas.height = layerCanvas.height = spec.height;
        const ctx = canvas.getContext('2d');
        const layerCtx = layerCanvas.getContext('2d');
        const slots = {};
        let unread = 0;
        plan.forEach((layer, index) => {
            const [base, mask] = loaded[index];
            if (!base || (layer.maskPath && !mask)) unread++;
            if (!base) return;
            const pixels = new Uint8ClampedArray(base.data);
            const used = cat.recolorPixels(pixels, { slot: layer.slot, mask: mask?.data }, colors);
            slots[layer.category] = new Set([...(slots[layer.category] || []), ...used]);
            layerCtx.putImageData(new ImageData(pixels, spec.width, spec.height), 0, 0);
            ctx.drawImage(layerCanvas, 0, 0);
        });
        return { canvas, layers: plan.length, unread, slots };
    }

    /** Redraw the previews. A change made while they are drawn is drawn next, and only the newest one is shown. */
    refreshPreviews() {
        this._stale = true;
        if (!this._drawing) this._drawing = this._drawPreviews().finally(() => { this._drawing = null; });
        return this._drawing;
    }

    async _drawPreviews() {
        const kinds = Object.keys(globalThis.RRMvMzGeneratorCatalog.SHEET_KINDS);
        while (this._stale && this.contentEl) {
            this._stale = false;
            const target = this.contentEl;
            const sheets = await Promise.all(kinds.map(kind => this.composeSheet(kind)));
            if (this._stale || this.contentEl !== target) continue;
            this._slots = {};
            sheets.forEach((sheet, index) => {
                const preview = this._find(`canvas[data-sheet="${kinds[index]}"]`);
                const ctx = preview.getContext('2d');
                ctx.clearRect(0, 0, preview.width, preview.height);
                ctx.drawImage(sheet.canvas, 0, 0);
                this._find(`.rr-mvmz-export[data-sheet="${kinds[index]}"]`).disabled = !sheet.layers;
                for (const [category, used] of Object.entries(sheet.slots)) {
                    this._slots[category] = new Set([...(this._slots[category] || []), ...used]);
                }
            });
            this._renderColors();
            this._trimCache(kinds);
        }
        if (!this.contentEl) this.imageCache.clear();
    }

    /** Keep only the pictures the character now uses: a battler's pixels are close to a megabyte. */
    _trimCache(kinds) {
        const used = new Set();
        for (const kind of kinds) {
            for (const layer of globalThis.RRMvMzGeneratorCatalog.buildCompositePlan(this.catalog, this.bodyType, this.selection, kind)) {
                used.add(layer.filePath).add(layer.maskPath);
            }
        }
        for (const filePath of [...this.imageCache.keys()]) if (!used.has(filePath)) this.imageCache.delete(filePath);
    }

    // ── Saving ────────────────────────────────────────────────────────────────

    async exportSheet(sheetKind) {
        const tt = text => this._tt(text);
        const heading = tt('MV/MZ Generator');
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const spec = cat.SHEET_KINDS[sheetKind];
        const fsMod = this._fs();
        const pathMod = this._path();
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        if (!spec || !project?.path || !fsMod || !pathMod) {
            await RRDialog.alert(tt('Open a project first to save generated sheets.'), { title: heading, kind: 'warning' });
            return;
        }
        const filename = cat.sheetFilename(this.exportName, sheetKind);
        if (!filename) {
            await RRDialog.alert(tt("That name can't be used for a file."), { title: heading, kind: 'warning' });
            return;
        }
        const outDir = pathMod.join(project.path, 'img', spec.projectFolder);
        const outPath = pathMod.join(outDir, filename);
        try {
            const sheet = await this.composeSheet(sheetKind);
            if (sheet.unread) throw new Error(tt('Some part images could not be read.'));
            const base64 = this._sheetForGame(sheet.canvas, sheetKind).toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
            if (fsMod.existsSync(outPath) && !await RRDialog.confirm(
                tt('{file} already exists in this project. Overwrite it?').replace('{file}', () => filename),
                { title: heading, ok: tt('Replace'), danger: true })) return;
            fsMod.mkdirSync(outDir, { recursive: true });
            window.RRWriteFileAtomicSync(fsMod, outPath, Buffer.from(base64, 'base64'));
        } catch (error) {
            console.error('MvMzGeneratorTool save:', error);
            await RRDialog.alert(`${tt('Failed to save:')} ${error.message}`, { title: heading, kind: 'error' });
            return;
        }
        const status = this._find('.rr-mvmz-status');
        if (status) {
            status.textContent = tt('Saved {file} to {path}')
                .replace('{file}', () => filename).replace('{path}', () => `img/${spec.projectFolder}/`);
        }
    }

    /**
     * The sheet as the game cuts it. A `$` sheet is four rows, one a direction, and a downed sheet has one:
     * it is repeated, so the character looks the same whichever way it faces.
     */
    _sheetForGame(sheetCanvas, sheetKind) {
        if (sheetKind !== 'TVD') return sheetCanvas;
        const canvas = document.createElement('canvas');
        canvas.width = sheetCanvas.width;
        canvas.height = sheetCanvas.height * 4;
        const ctx = canvas.getContext('2d');
        for (let row = 0; row < 4; row++) ctx.drawImage(sheetCanvas, 0, row * sheetCanvas.height);
        return canvas;
    }

    // ── The page: its frame is built once, and each piece redraws on its own ──

    _renderShell() {
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const t = text => this._esc(this._tt(text));
        const canvas = (kind, style) => {
            const spec = cat.SHEET_KINDS[kind];
            return `<canvas class="rr-mvmz-preview" data-sheet="${kind}" width="${spec.width}" height="${spec.height}" style="${style}"></canvas>`;
        };
        const save = (kind, text, look) =>
            `<button type="button" class="${look} rr-mvmz-export" data-sheet="${kind}" style="padding:5px;font-size:11px;" disabled>${t(text)}</button>`;
        this.contentEl.innerHTML = `
            <div class="rr-mvmz-root" style="display:flex;flex-direction:column;height:100%;gap:10px;padding:12px;box-sizing:border-box;overflow:hidden;">
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--color-border);">
                    <button type="button" class="rr-btn-primary rr-mvmz-link-btn" style="padding:5px 12px;font-size:12px;">${t('Link Directory...')}</button>
                    <button type="button" class="rr-btn-secondary rr-mvmz-rescan-btn" style="padding:5px 10px;font-size:12px;">${t('Rescan')}</button>
                    <button type="button" class="rr-btn-secondary rr-mvmz-random-btn" style="padding:5px 10px;font-size:12px;">${t('Randomize')}</button>
                    <div class="rr-mvmz-sources" style="display:flex;flex-wrap:wrap;gap:6px;flex:1;"></div>
                </div>
                <div style="display:grid;grid-template-columns:160px 1fr 240px;gap:12px;flex:1;min-height:0;">
                    <div class="rr-accent-scrollbar" style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;">
                        <div style="display:flex;gap:4px;">
                            ${cat.BODY_TYPES.map(b => `<button type="button" class="rr-btn-secondary rr-mvmz-body-btn" data-body="${b}" style="flex:1;padding:4px 6px;font-size:11px;">${t(b)}</button>`).join('')}
                        </div>
                        <div class="rr-mvmz-categories" style="display:flex;flex-direction:column;gap:3px;"></div>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;min-height:0;">
                        <div style="display:flex;align-items:center;gap:8px;min-height:24px;font-size:12px;">
                            <strong class="rr-mvmz-category-name"></strong>
                            <div class="rr-mvmz-colors" style="display:flex;align-items:center;gap:6px;margin-left:auto;"></div>
                        </div>
                        <div class="rr-mvmz-parts-grid rr-accent-scrollbar" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px;overflow-y:auto;padding:4px;border:1px solid var(--color-border);border-radius:4px;background:var(--color-bg-panel);flex:1;align-content:start;"></div>
                    </div>
                    <div class="rr-accent-scrollbar" style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;">
                        <div style="display:flex;gap:8px;align-items:center;justify-content:center;padding:8px;border:1px solid var(--color-border);border-radius:4px;background:var(--color-bg-panel);">
                            ${canvas('Face', 'width:96px;height:96px;')}
                            ${canvas('TV', 'width:96px;height:128px;')}
                        </div>
                        ${canvas('SV', 'width:calc(100% - 2px);height:auto;')}
                        ${canvas('TVD', 'width:144px;height:48px;align-self:center;')}
                        <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;">
                            <span>${t('Export Filename')}</span>
                            <input type="text" class="rr-mvmz-filename database-field-value" value="${this._esc(this.exportName)}" maxlength="48" style="padding:4px 6px;font-size:12px;">
                        </label>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                            ${save('Face', 'Save Face', 'rr-btn-primary')}
                            ${save('TV', 'Save Walk Sheet', 'rr-btn-primary')}
                            ${save('SV', 'Save Battler', 'rr-btn-secondary')}
                            ${save('TVD', 'Save Downed', 'rr-btn-secondary')}
                        </div>
                        <div class="rr-mvmz-status" role="status" style="font-size:11px;color:var(--color-text-muted);overflow-wrap:anywhere;"></div>
                    </div>
                </div>
            </div>
        `;

        const on = (selector, type, handler) => this._find(selector).addEventListener(type, handler);
        on('.rr-mvmz-link-btn', 'click', () => this.linkDirectory());
        on('.rr-mvmz-rescan-btn', 'click', () => this.rescan());
        on('.rr-mvmz-random-btn', 'click', () => this.randomize());
        on('.rr-mvmz-filename', 'input', event => { this.exportName = event.target.value; });
        on('.rr-mvmz-sources', 'click', event => {
            const button = event.target.closest('.rr-mvmz-remove-dir');
            if (button) this.removeDirectory(Number(button.dataset.index));
        });
        on('.rr-mvmz-categories', 'click', event => {
            const button = event.target.closest('.rr-mvmz-cat-btn');
            if (!button || button.dataset.cat === this.activeCategory) return;
            this.activeCategory = button.dataset.cat;
            this._markCategory();
            this._renderParts();
            this._renderColors();
        });
        on('.rr-mvmz-parts-grid', 'click', event => {
            const button = event.target.closest('.rr-mvmz-part-btn');
            if (!button) return;
            if (button.dataset.partId) this.selection[this.activeCategory] = button.dataset.partId;
            else delete this.selection[this.activeCategory];
            this._markParts();
            this.refreshPreviews();
        });
        on('.rr-mvmz-colors', 'input', event => this._setColor(event.target.dataset.slot, event.target.value));
        on('.rr-mvmz-colors', 'click', event => {
            const button = event.target.closest('.rr-mvmz-color-reset');
            if (button) this._setColor(button.dataset.slot, '');
        });
        this.contentEl.querySelectorAll('.rr-mvmz-body-btn').forEach(button => button.addEventListener('click', () => {
            if (button.dataset.body === this.bodyType) return;
            this.bodyType = button.dataset.body;
            this.selection = {};
            this._startCharacter();
            this._renderAll();
        }));
        this.contentEl.querySelectorAll('.rr-mvmz-export').forEach(button => button.addEventListener('click', () => this.exportSheet(button.dataset.sheet)));
    }

    /** Everything that follows from the linked folders and the body type. */
    _renderAll() {
        if (!this.contentEl) return;
        this._press('.rr-mvmz-body-btn', button => button.dataset.body === this.bodyType);
        this._renderSources();
        this._renderCategories();
        this._renderParts();
        this.refreshPreviews();
    }

    _press(selector, isOn) {
        this.contentEl.querySelectorAll(selector).forEach(button => button.setAttribute('aria-pressed', String(isOn(button))));
    }

    _renderSources() {
        const esc = this._esc;
        this._find('.rr-mvmz-sources').innerHTML = this.catalog.sources.map((source, index) => `
            <span class="rr-mvmz-source" style="display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:4px;border:1px solid var(--color-border);background:var(--color-bg-panel);font-size:11px;">
                <strong>${esc(this._tt(source.kind))}</strong>
                <span title="${esc(source.path)}" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(source.path)}</span>
                <span style="color:var(--color-text-muted);">(${source.partCount})</span>
                <button type="button" class="rr-btn-secondary rr-mvmz-remove-dir" data-index="${index}" aria-label="${esc(this._tt('Remove'))}" style="padding:1px 6px;font-size:10px;">&times;</button>
            </span>`).join('')
            || `<span style="font-size:12px;color:var(--color-text-muted);">${esc(this._tt('Link an RPG Maker MV or MZ Generator folder (or custom parts directory) to browse and composite parts.'))}</span>`;
    }

    _renderCategories() {
        const body = this.catalog.bodies[this.bodyType] || {};
        // A pack's own categories ("Hat") come after RPG Maker's.
        const available = Object.keys(body).filter(category => body[category].length);
        if (available.length && !available.includes(this.activeCategory)) this.activeCategory = available[0];
        this._find('.rr-mvmz-random-btn').disabled = !available.length;
        this._find('.rr-mvmz-categories').innerHTML = available.map(category => `
            <button type="button" class="rr-btn-secondary rr-mvmz-cat-btn" data-cat="${this._esc(category)}" style="text-align:left;padding:5px 8px;font-size:12px;">${this._esc(this._label(category))} <span style="opacity:0.65;">(${body[category].length})</span></button>`).join('')
            || `<div style="font-size:11px;color:var(--color-text-muted);">${this._esc(this._tt('No parts found'))}</div>`;
        this._markCategory();
    }

    _markCategory() {
        this._press('.rr-mvmz-cat-btn', button => button.dataset.cat === this.activeCategory);
    }

    _renderParts() {
        const esc = this._esc;
        const parts = this.catalog.bodies[this.bodyType]?.[this.activeCategory] || [];
        this._find('.rr-mvmz-category-name').textContent = parts.length ? this._label(this.activeCategory) : '';
        const grid = this._find('.rr-mvmz-parts-grid');
        grid.innerHTML = !parts.length ? '' : `
            <button type="button" class="rr-btn-secondary rr-mvmz-part-btn" data-part-id="" style="height:76px;font-size:11px;">${esc(this._tt('(None)'))}</button>
            ${parts.map(part => {
                const thumb = part.iconPath || part.sheets.Face[0]?.filePath;
                return `<button type="button" class="rr-btn-secondary rr-mvmz-part-btn" data-part-id="${esc(part.id)}" title="${esc(part.sourceLabel)} #${esc(part.partNumber)}" style="height:76px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:4px;">
                    ${thumb ? `<img src="${esc(RRAssetFiles.toUrl(thumb))}" loading="lazy" style="width:48px;height:48px;object-fit:contain;image-rendering:pixelated;" alt="">` : ''}
                    <span style="font-size:10px;">#${esc(part.partNumber)}</span>
                </button>`;
            }).join('')}`;
        grid.scrollTop = 0;
        this._markParts();
    }

    _markParts() {
        this._press('.rr-mvmz-part-btn', button => button.dataset.partId === (this.selection[this.activeCategory] || ''));
    }

    /** A colour for each slot the picked part has. An open colour picker keeps its input while previews redraw. */
    _renderColors() {
        const slots = globalThis.RRMvMzGeneratorCatalog.COLOR_SLOTS.filter(slot => this._slots[this.activeCategory]?.has(slot.id));
        const box = this._find('.rr-mvmz-colors');
        const shown = slots.map(slot => slot.id).join();
        if (box.dataset.slots !== shown) {
            box.dataset.slots = shown;
            box.innerHTML = !slots.length ? '' : `<span>${this._esc(this._tt('Colors'))}</span>` + slots.map(slot => {
                const [, name, number] = /^([a-zA-Z]+)(\d*)$/.exec(slot.id);
                const label = this._esc(`${this._label(name[0].toUpperCase() + name.slice(1))} ${number}`.trim());
                return `<span style="display:inline-flex;align-items:center;gap:2px;">
                    <input type="color" class="rr-mvmz-color" data-slot="${slot.id}" title="${label}" aria-label="${label}" style="width:28px;height:22px;padding:0;border:1px solid var(--color-border);">
                    <button type="button" class="rr-btn-secondary rr-mvmz-color-reset" data-slot="${slot.id}" title="${this._esc(this._tt('Reset'))}" aria-label="${this._esc(this._tt('Reset'))}" style="padding:1px 6px;font-size:10px;">&times;</button>
                </span>`;
            }).join('');
        }
        for (const slot of slots) {
            box.querySelector(`.rr-mvmz-color[data-slot="${slot.id}"]`).value = this.colors[slot.id] || `#${slot.rgb.toString(16).padStart(6, '0')}`;
            box.querySelector(`.rr-mvmz-color-reset[data-slot="${slot.id}"]`).hidden = !this.colors[slot.id];
        }
    }

    _setColor(slot, color) {
        if (color) this.colors[slot] = color;
        else delete this.colors[slot];
        this._renderColors();
        this.refreshPreviews();
    }
}

if (typeof globalThis !== 'undefined') globalThis.MvMzGeneratorTool = MvMzGeneratorTool;
if (typeof module !== 'undefined' && module.exports) module.exports = MvMzGeneratorTool;
