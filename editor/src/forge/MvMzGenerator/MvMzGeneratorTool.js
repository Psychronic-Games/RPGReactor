/**
 * MvMzGeneratorTool - Forge tool for linking external RPG Maker MV and MZ
 * Character Generator directories (and custom part packs), browsing & compositing
 * parts live, and exporting Face / Walk (TV) / Downed (TVD) / Side-View (SV)
 * sheets straight into the current RPG Reactor project.
 */
class MvMzGeneratorTool {
    constructor() {
        this.contentEl = null;
        this.projectController = null;
        this.bodyType = 'Female';
        this.activeCategory = 'Body';
        this.selection = {};
        this.tints = {};
        this.catalog = { sources: [], bodies: {} };
        this.linkedDirs = [];
        this.exportName = 'Actor_Gen';
        this._imageCache = new Map();
    }

    _tt(text) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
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
        this.linkedDirs = cat.loadLinkedDirs();
        this.rescan();
        this.render();
    }

    detach() {
        this._imageCache.clear();
        this.contentEl = null;
    }

    rescan() {
        const cat = globalThis.RRMvMzGeneratorCatalog;
        if (!cat) return;
        this.catalog = cat.scanDirectories(this.linkedDirs, this._fs(), this._path());
        const body = this.catalog.bodies[this.bodyType] || {};
        // Auto-select first Body/Face/Eyes/Clothing if nothing picked yet
        for (const starter of ['Body', 'Face', 'Eyes', 'Mouth', 'FrontHair', 'Clothing']) {
            if (!this.selection[starter] && Array.isArray(body[starter]) && body[starter].length > 0) {
                this.selection[starter] = body[starter][0].id;
            }
        }
    }

    async linkDirectory() {
        const tt = text => this._tt(text);
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const dir = await RRDialog.prompt(
            tt('Enter the path to an RPG Maker MV/MZ installation folder, Generator folder, or custom parts directory:'),
            { title: tt('Link Generator Directory'), defaultValue: '' }
        );
        if (!dir || !dir.trim()) return;
        const trimmed = dir.trim();
        const resolved = cat.resolveGeneratorRoot(trimmed, this._fs(), this._path());
        if (!resolved) {
            await RRDialog.alert(
                tt('No Face, TV, TVD, SV, or Variation generator folders were found in that directory.'),
                { title: tt('Link Generator Directory'), kind: 'warning' }
            );
            return;
        }
        this.linkedDirs = cat.saveLinkedDirs([...this.linkedDirs, trimmed]);
        this.rescan();
        this.render();
    }

    removeDirectory(index) {
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const next = this.linkedDirs.slice();
        next.splice(index, 1);
        this.linkedDirs = cat.saveLinkedDirs(next);
        this.selection = {};
        this.rescan();
        this.render();
    }

    randomize() {
        const body = this.catalog.bodies[this.bodyType] || {};
        this.selection = {};
        for (const [catName, list] of Object.entries(body)) {
            if (!Array.isArray(list) || list.length === 0) continue;
            const required = catName === 'Body' || catName === 'Face' || catName === 'Eyes' || catName === 'Clothing';
            if (!required && Math.random() < 0.45) continue;
            const pick = list[Math.floor(Math.random() * list.length)];
            this.selection[catName] = pick.id;
        }
        this.render();
    }

    _fileUrl(filePath) {
        if (!filePath) return '';
        const normalized = String(filePath).replace(/\\/g, '/');
        return normalized.startsWith('/') ? `file://${encodeURI(normalized)}` : `file:///${encodeURI(normalized)}`;
    }

    _loadImage(filePath) {
        if (this._imageCache.has(filePath)) return Promise.resolve(this._imageCache.get(filePath));
        return new Promise(resolve => {
            const img = new Image();
            img.onload = () => { this._imageCache.set(filePath, img); resolve(img); };
            img.onerror = () => resolve(null);
            img.src = this._fileUrl(filePath);
        });
    }

    async drawSheetCanvas(canvas, sheetKind) {
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const spec = cat.SHEET_KINDS[sheetKind];
        if (!canvas || !spec) return;
        canvas.width = spec.width;
        canvas.height = spec.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, spec.width, spec.height);
        const plan = cat.buildCompositePlan(this.catalog, this.bodyType, this.selection, sheetKind, this.tints);
        for (const layer of plan) {
            const img = await this._loadImage(layer.filePath);
            if (!img) continue;
            if (layer.tint) {
                const off = document.createElement('canvas');
                off.width = spec.width;
                off.height = spec.height;
                const octx = off.getContext('2d');
                octx.drawImage(img, 0, 0, spec.width, spec.height);
                octx.globalCompositeOperation = 'multiply';
                octx.fillStyle = layer.tint;
                octx.fillRect(0, 0, spec.width, spec.height);
                octx.globalCompositeOperation = 'destination-in';
                octx.drawImage(img, 0, 0, spec.width, spec.height);
                ctx.drawImage(off, 0, 0);
            } else {
                ctx.drawImage(img, 0, 0, spec.width, spec.height);
            }
        }
    }

    async exportSheet(sheetKind) {
        const tt = text => this._tt(text);
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const spec = cat.SHEET_KINDS[sheetKind];
        const fsMod = this._fs();
        const pathMod = this._path();
        const project = this.projectController?.projectManager?.getCurrentProject?.();
        if (!spec || !project?.path || !fsMod || !pathMod) {
            await RRDialog.alert(tt('Open a project first to save generated sheets.'), { title: tt('MV/MZ Generator'), kind: 'warning' });
            return;
        }
        const safeName = (this.exportName || 'Actor_Gen').replace(/[^A-Za-z0-9_$-]+/g, '_').slice(0, 48) || 'Actor_Gen';
        const suffix = sheetKind === 'TVD' ? '_Damage' : '';
        const prefix = sheetKind === 'TV' || sheetKind === 'TVD' ? '$' : '';
        const filename = `${prefix}${safeName}${suffix}.png`;
        const outDir = pathMod.join(project.path, 'img', spec.projectFolder);
        if (!fsMod.existsSync(outDir)) fsMod.mkdirSync(outDir, { recursive: true });
        const canvas = document.createElement('canvas');
        await this.drawSheetCanvas(canvas, sheetKind);
        const dataUrl = canvas.toDataURL('image/png');
        const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
        const outPath = pathMod.join(outDir, filename);
        fsMod.writeFileSync(outPath, Buffer.from(base64, 'base64'));
        await RRDialog.alert(`img/${spec.projectFolder}/${filename}`, { title: tt('Saved') });
    }

    render() {
        if (!this.contentEl) return;
        const tt = text => this._tt(text);
        const cat = globalThis.RRMvMzGeneratorCatalog;
        const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

        const body = this.catalog.bodies[this.bodyType] || {};
        const availableCats = cat.CATEGORIES.filter(c => (body[c]?.length || 0) > 0);
        if (availableCats.length > 0 && !availableCats.includes(this.activeCategory)) {
            this.activeCategory = availableCats[0];
        }
        const parts = body[this.activeCategory] || [];
        const currentTint = this.tints[this.activeCategory] || '';

        const sourceBadges = this.catalog.sources.map((src, idx) => `
            <span class="rr-mvmz-source" style="display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:4px;border:1px solid var(--color-border);background:var(--color-bg-panel);font-size:11px;">
                <strong>${esc(src.kind)}</strong>
                <span title="${esc(src.path)}" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(src.path)}</span>
                <span style="color:var(--color-text-muted);">(${src.partCount})</span>
                <button type="button" class="rr-btn-secondary rr-mvmz-remove-dir" data-index="${idx}" style="padding:1px 6px;font-size:10px;">&times;</button>
            </span>
        `).join('');

        this.contentEl.innerHTML = `
            <div class="rr-mvmz-root" style="display:flex;flex-direction:column;height:100%;gap:10px;padding:12px;box-sizing:border-box;overflow:hidden;">
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--color-border);">
                    <button type="button" class="rr-btn-primary rr-mvmz-link-btn" style="padding:5px 12px;font-size:12px;">${esc(tt('Link Directory...'))}</button>
                    <button type="button" class="rr-btn-secondary rr-mvmz-rescan-btn" style="padding:5px 10px;font-size:12px;">${esc(tt('Rescan'))}</button>
                    <button type="button" class="rr-btn-secondary rr-mvmz-random-btn" style="padding:5px 10px;font-size:12px;"${availableCats.length === 0 ? ' disabled' : ''}>${esc(tt('Randomize'))}</button>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;flex:1;">${sourceBadges || `<span style="font-size:12px;color:var(--color-text-muted);">${esc(tt('Link an RPG Maker MV or MZ Generator folder (or custom parts directory) to browse and composite parts.'))}</span>`}</div>
                </div>
                <div style="display:grid;grid-template-columns:160px 1fr 240px;gap:12px;flex:1;min-height:0;">
                    <div style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;">
                        <div style="display:flex;gap:4px;">
                            ${cat.BODY_TYPES.map(b => `<button type="button" class="rr-btn-secondary rr-mvmz-body-btn${this.bodyType === b ? ' active' : ''}" data-body="${b}" style="flex:1;padding:4px 6px;font-size:11px;${this.bodyType === b ? 'border-color:var(--color-accent-bright);' : ''}">${esc(tt(b))}</button>`).join('')}
                        </div>
                        <div style="display:flex;flex-direction:column;gap:3px;">
                            ${availableCats.map(c => `<button type="button" class="rr-btn-secondary rr-mvmz-cat-btn" data-cat="${c}" style="text-align:left;padding:5px 8px;font-size:12px;${this.activeCategory === c ? 'border-color:var(--color-accent-bright);font-weight:600;' : ''}">${esc(c)} <span style="opacity:0.65;">(${body[c].length})</span></button>`).join('') || `<div style="font-size:11px;color:var(--color-text-muted);">${esc(tt('No parts found'))}</div>`}
                        </div>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;min-height:0;">
                        <div style="display:flex;align-items:center;gap:8px;font-size:12px;">
                            <strong>${esc(this.activeCategory)}</strong>
                            <label style="display:inline-flex;align-items:center;gap:4px;margin-left:auto;">
                                <span>${esc(tt('Tint:'))}</span>
                                <input type="color" class="rr-mvmz-tint" value="${esc(currentTint || '#ffffff')}" style="width:28px;height:22px;padding:0;border:1px solid var(--color-border);">
                                ${currentTint ? `<button type="button" class="rr-btn-secondary rr-mvmz-clear-tint" style="padding:2px 6px;font-size:11px;">${esc(tt('Reset'))}</button>` : ''}
                            </label>
                        </div>
                        <div class="rr-mvmz-parts-grid rr-accent-scrollbar" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px;overflow-y:auto;padding:4px;border:1px solid var(--color-border);border-radius:4px;background:var(--color-bg-panel);flex:1;align-content:start;">
                            <button type="button" class="rr-btn-secondary rr-mvmz-part-btn" data-part-id="" style="height:76px;font-size:11px;${!this.selection[this.activeCategory] ? 'border-color:var(--color-accent-bright);' : ''}">${esc(tt('(None)'))}</button>
                            ${parts.map(p => {
                                const thumb = p.iconPath || p.sheets.Face?.[0]?.filePath || '';
                                const selected = this.selection[this.activeCategory] === p.id;
                                return `<button type="button" class="rr-btn-secondary rr-mvmz-part-btn" data-part-id="${esc(p.id)}" title="${esc(p.sourceLabel)} #${esc(p.partNumber)}" style="height:76px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:4px;${selected ? 'border-color:var(--color-accent-bright);background:var(--color-bg-list-item);' : ''}">
                                    ${thumb ? `<img src="${esc(this._fileUrl(thumb))}" style="width:48px;height:48px;object-fit:contain;image-rendering:pixelated;" alt="">` : ''}
                                    <span style="font-size:10px;">#${esc(p.partNumber)}</span>
                                </button>`;
                            }).join('')}
                        </div>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;overflow-y:auto;">
                        <div style="display:flex;gap:8px;align-items:center;justify-content:center;padding:8px;border:1px solid var(--color-border);border-radius:4px;background:var(--color-bg-panel);">
                            <canvas class="rr-mvmz-canvas-face" width="144" height="144" style="width:96px;height:96px;image-rendering:pixelated;border:1px solid var(--color-border);"></canvas>
                            <canvas class="rr-mvmz-canvas-tv" width="144" height="192" style="width:96px;height:128px;image-rendering:pixelated;border:1px solid var(--color-border);"></canvas>
                        </div>
                        <canvas class="rr-mvmz-canvas-sv" width="576" height="384" style="width:100%;height:auto;image-rendering:pixelated;border:1px solid var(--color-border);background:var(--color-bg-panel);border-radius:4px;"></canvas>
                        <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;">
                            <span>${esc(tt('Export Filename'))}</span>
                            <input type="text" class="rr-mvmz-filename database-field-value" value="${esc(this.exportName)}" style="padding:4px 6px;font-size:12px;">
                        </label>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                            <button type="button" class="rr-btn-primary rr-mvmz-export" data-sheet="Face" style="padding:5px;font-size:11px;">${esc(tt('Save Face'))}</button>
                            <button type="button" class="rr-btn-primary rr-mvmz-export" data-sheet="TV" style="padding:5px;font-size:11px;">${esc(tt('Save Walk Sheet'))}</button>
                            <button type="button" class="rr-btn-secondary rr-mvmz-export" data-sheet="SV" style="padding:5px;font-size:11px;">${esc(tt('Save Battler'))}</button>
                            <button type="button" class="rr-btn-secondary rr-mvmz-export" data-sheet="TVD" style="padding:5px;font-size:11px;">${esc(tt('Save Downed'))}</button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        this.contentEl.querySelector('.rr-mvmz-link-btn')?.addEventListener('click', () => this.linkDirectory());
        this.contentEl.querySelector('.rr-mvmz-rescan-btn')?.addEventListener('click', () => { this.rescan(); this.render(); });
        this.contentEl.querySelector('.rr-mvmz-random-btn')?.addEventListener('click', () => this.randomize());
        this.contentEl.querySelectorAll('.rr-mvmz-remove-dir').forEach(btn => {
            btn.addEventListener('click', () => this.removeDirectory(Number(btn.dataset.index)));
        });
        this.contentEl.querySelectorAll('.rr-mvmz-body-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                this.bodyType = btn.dataset.body;
                this.selection = {};
                this.rescan();
                this.render();
            });
        });
        this.contentEl.querySelectorAll('.rr-mvmz-cat-btn').forEach(btn => {
            btn.addEventListener('click', () => { this.activeCategory = btn.dataset.cat; this.render(); });
        });
        this.contentEl.querySelectorAll('.rr-mvmz-part-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.partId;
                if (id) this.selection[this.activeCategory] = id;
                else delete this.selection[this.activeCategory];
                this.render();
            });
        });
        this.contentEl.querySelector('.rr-mvmz-tint')?.addEventListener('change', e => {
            this.tints[this.activeCategory] = e.target.value;
            this.render();
        });
        this.contentEl.querySelector('.rr-mvmz-clear-tint')?.addEventListener('click', () => {
            delete this.tints[this.activeCategory];
            this.render();
        });
        this.contentEl.querySelector('.rr-mvmz-filename')?.addEventListener('input', e => {
            this.exportName = e.target.value;
        });
        this.contentEl.querySelectorAll('.rr-mvmz-export').forEach(btn => {
            btn.addEventListener('click', () => this.exportSheet(btn.dataset.sheet));
        });

        this.drawSheetCanvas(this.contentEl.querySelector('.rr-mvmz-canvas-face'), 'Face');
        this.drawSheetCanvas(this.contentEl.querySelector('.rr-mvmz-canvas-tv'), 'TV');
        this.drawSheetCanvas(this.contentEl.querySelector('.rr-mvmz-canvas-sv'), 'SV');
    }
}

if (typeof globalThis !== 'undefined') globalThis.MvMzGeneratorTool = MvMzGeneratorTool;
if (typeof module !== 'undefined' && module.exports) module.exports = MvMzGeneratorTool;
