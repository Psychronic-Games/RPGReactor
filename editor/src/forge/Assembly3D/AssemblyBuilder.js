/**
 * AssemblyBuilder - Forge › 3D Assembly Builder.
 *
 * GalCiv III-inspired modular 3D kitbashing & vehicle/ship/prop assembly studio:
 *  - 214 modular parts in collapsible categories with live 3D thumbnails
 *  - Interactive 3D viewport: click parts to select, Move / Rotate / Scale / All gizmos
 *    (RRShapeGizmo3D), overlapping/embedded placement, grid snapping, and X-mirror symmetry
 *  - Per-part PBR materials (Titanium, Matte, Hex Armor, Industrial Steel, Concrete, Chrome,
 *    Tread Rubber, Tinted Glass, Neon/Energy, Cyber Display), colors, roughness, metalness, glow
 *  - Import existing project `.glb` models or any `.glb` file as transformable assembly parts (full PBR textures preserved)
 *  - Built-in Image → 3D Quick Sculpt (Relief / Extrude / Lathe) for emblems, logos, badges, and silhouettes
 *  - Full Forge persistence: Save/Open Designs (`forge/assembly_3d/`), Export GLB to Project
 *    (`3d/Props/<Name>/`), Export To Folder…, Export Picture, and Export Sprite Sheet.
 */
class AssemblyBuilder {
    constructor() {
        this.projectController = null;
        this.root = null;
        this.recipe = RRAssemblyModel.fromTemplate('blank');
        this.activeTemplateId = 'blank';
        this.name = '';
        this.designGroup = '';
        this._openedDesign = null;
        this.cache = {};
        this.selectedId = this.recipe.parts[0] ? this.recipe.parts[0].id : null;
        this.gizmoMode = 'all'; // 'move' | 'turn' | 'size' | 'all'
        this.snap = 0.05;       // 0 = free overlap/embed, 0.05, 0.25
        this.lockScale = false; // proportional X/Y/Z scaling toggle
        this.search = '';
        this.folded = {};
        this._undo = [];
        this._redo = [];
        this._committed = JSON.stringify(this.recipe);
        this._view = null;
        this._result = null;
        this._pending = 0;
        this._drawRaf = 0;
        this._hoverRaf = 0;
        this._colorTimer = 0;
        this._liveBounds = new Map();
        this._exporting = false;
        this._saving = false;
        this._lastExportDir = null;
        this._partThumbs = AssemblyBuilder.partThumbs || (AssemblyBuilder.partThumbs = new Map()); // kept while the editor runs
        this._tplThumbs = AssemblyBuilder.tplThumbs || (AssemblyBuilder.tplThumbs = new Map());
        this._tplMenuOpen = false;
        this._matPreviews = new Map();
        this._matMenuOpen = false;
        this._thumbQueue = [];
        this._thumbTimer = 0;
        this._thumbStage = null;
        this._tplThumbTimer = 0;
        this._tplThumbStage = null;
        this._keyHandler = null;
        this._animClip = '';
        this._animPlaying = false;
        this._animMixer = null;
        this._animRaf = 0;
        this._animLastT = 0;
        this.isAssembly = true;
        this.human = false;
        this.pose = 'idle';
        this._img3dState = {
            mode: 'relief',
            depth: 0.34,
            tolerance: 36,
            fileName: '',
            dataUrl: '',
            previewUrl: '',
            hasAlpha: false,
            rgba: null,
            w: 0,
            h: 0,
            busy: false,
            status: ''
        };
    }

    _t(text, params) {
        let out = window.I18n ? window.I18n.tText(text) : text;
        if (params) for (const k in params) out = out.split('{' + k + '}').join(params[k]);
        return out;
    }

    /**
     * A part's name on screen. A name that came with a block or a template is kept in English in the design and shown in
     * the editor's language; one the user typed is shown as typed.
     */
    _partName(part) {
        if (!AssemblyBuilder._stockNames) {
            AssemblyBuilder._stockNames = new Set(['Imported Mesh', ...RRAssemblyBlocks.BLOCKS.map(b => b.label),
                ...RRAssemblyBlocks.TEMPLATES.flatMap(t => (t.parts || []).map(p => p.name))]);
        }
        const name = String(part.name || ''), base = name.replace(/( Copy)+$/, '');
        if (!AssemblyBuilder._stockNames.has(base)) return name;
        let out = this._t(base);
        for (let n = (name.length - base.length) / 5; n > 0; n--) out = this._t('{name} Copy', { name: out });
        return out;
    }

    _project() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        return project && project.path ? project : null;
    }

    holdsWork() { return !!(this._exporting || this._saving || this._img3dState.busy); }

    _designsDir() {
        const p = this._project();
        return p ? require('path').join(p.path, 'forge', 'assembly_3d') : '';
    }

    _propsDir() {
        const p = this._project();
        return p ? require('path').join(p.path, '3d', 'Props') : '';
    }

    _actorsDir() {
        const p = this._project();
        return p ? require('path').join(p.path, '3d', 'Actors') : '';
    }

    _folderName(raw) {
        return RRForgeDesigns ? RRForgeDesigns.folderName(raw) : String(raw || '').trim().replace(/[\\/:*?"<>|]+/g, '').slice(0, 48);
    }

    renderInto(containerEl, projectController) {
        this.projectController = projectController;
        this.root = containerEl;
        if (!this._project()) {
            this.root.innerHTML = `<div class="rr-c3d-empty">${this._t('Open a project to use Forge tools.')}</div>`;
            return;
        }
        this._preloadThumbCache();
        this._renderPage();
        this._startViewport();
        this._bindShortcuts();
    }

    detach() {
        this._stopAnim(false);
        if (this._pending) { cancelAnimationFrame(this._pending); this._pending = 0; }
        if (this._drawRaf) { cancelAnimationFrame(this._drawRaf); this._drawRaf = 0; }
        if (this._hoverRaf) { cancelAnimationFrame(this._hoverRaf); this._hoverRaf = 0; }
        if (this._colorTimer) { clearTimeout(this._colorTimer); this._colorTimer = 0; }
        this._stopThumbStage();
        this._stopTplThumbStage();
        if (this._keyHandler) { document.removeEventListener('keydown', this._keyHandler, true); this._keyHandler = null; }
        if (this._docClickHandler) { document.removeEventListener('click', this._docClickHandler); this._docClickHandler = null; }
        this._closeGallery?.();
        this._closeModal?.();
        this.cache = {};
        const view = this._view;
        if (!view) return;
        cancelAnimationFrame(view.loop);
        view.resize?.disconnect();
        this._clearModel();
        if (view.gizmo) { RRShapeGizmo3D.dispose(view.gizmo); view.gizmo = null; }
        if (view.selBox) { view.selBox.geometry?.dispose?.(); view.selBox.material?.dispose?.(); }
        for (const t of view.textures.values()) t.texture.dispose();
        view.textures.clear();
        for (const obj of [view.floor, view.blob, view.wall, view.grid]) {
            obj?.geometry?.dispose?.();
            obj?.material?.dispose?.();
        }
        if (view.envTarget) view.envTarget.dispose();
        view.renderer.dispose();
        view.renderer.forceContextLoss?.();
        this._view = null;
    }

    // ── History & State ─────────────────────────────────────────────────────
    _selectedPart() {
        return this.recipe.parts.find(p => p.id === this.selectedId) || null;
    }

    _commit() {
        const now = JSON.stringify(this.recipe);
        if (now === this._committed) return;
        this._undo.push(this._committed);
        if (this._undo.length > 60) this._undo.shift();
        this._redo = [];
        this._committed = now;
        this._syncHistory();
    }

    _history(dir) {
        const from = dir < 0 ? this._undo : this._redo;
        const to = dir < 0 ? this._redo : this._undo;
        if (!from.length) return;
        to.push(this._committed);
        this._committed = from.pop();
        this.recipe = RRAssemblyModel.normalize(JSON.parse(this._committed));
        if (!this._selectedPart()) this.selectedId = this.recipe.parts[0]?.id || null;
        this._syncHistory();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._syncGizmo();
        this._queueRebuild();
        this._status(this._t(dir < 0 ? 'Undone.' : 'Redone.'));
    }

    _syncHistory() {
        if (!this.root) return;
        const u = this.root.querySelector('.rr-asm-undo'), r = this.root.querySelector('.rr-asm-redo');
        if (u) u.disabled = !this._undo.length;
        if (r) r.disabled = !this._redo.length;
    }

    _status(text, kind) {
        const el = this.root?.querySelector('.rr-c3d-status');
        if (!el) return;
        el.textContent = text || '';
        el.dataset.kind = kind || '';
    }

    // ── Page Layout ─────────────────────────────────────────────────────────
    _renderPage() {
        const tpls = RRAssemblyBlocks.TEMPLATES;
        this.root.innerHTML = `
            <div class="rr-c3d rr-asm">
                <div class="rr-c3d-toolbar">
                    <label class="rr-c3d-name"><span>${this._t('Name')}</span><input type="text" class="rr-c3d-name-input rr-input" maxlength="48" placeholder="${this._t('Starship Mk.IV')}" value="${rrEscapeHtml(this.name)}"></label>
                    <button class="rr-btn-chip rr-asm-undo" title="${this._t('Undo')} (Ctrl+Z)" disabled>↶</button>
                    <button class="rr-btn-chip rr-asm-redo" title="${this._t('Redo')} (Ctrl+Y)" disabled>↷</button>
                    <div class="rr-c3d-name rr-asm-tpl-wrap">
                        <span>${this._t('Template')}</span>
                        <div class="rr-asm-tplpick">
                            <button type="button" class="rr-asm-tplpick-btn" aria-expanded="false" title="${this._t('Choose a starter template')}">
                                <img class="rr-asm-tplpick-mini" src="${this._blankTemplateThumb()}" alt="">
                                <span class="rr-asm-tplpick-lbl">${rrEscapeHtml(this._t((tpls.find(t => t.id === this.activeTemplateId) || tpls.find(t => t.id === 'blank') || tpls[0]).label))}</span>
                                <span class="rr-asm-matpick-arrow" aria-hidden="true">▾</span>
                            </button>
                            <div class="rr-asm-tplmenu rr-accent-scrollbar" hidden></div>
                        </div>
                    </div>
                    <button class="rr-btn-chip rr-asm-import-glb" title="${this._t('Import a 3D model (.glb), saved Prop design, or saved Character design as a part')}">📦 ${this._t('Import Model…')}</button>
                    <button class="rr-btn-chip rr-asm-img3d" title="${this._t('Image → 3D Part Generator')}">✨ ${this._t('Image → 3D…')}</button>
                    <button class="rr-btn-chip rr-asm-open">${this._t('Open')}</button>
                    <label class="rr-c3d-name rr-c3d-group-pick"><span>${this._t('Group')}</span><select class="rr-select rr-asm-design-group" title="${this._t('Where Save Design keeps this assembly')}"></select></label>
                    <button class="rr-btn-chip rr-asm-keep">${this._t('Save Design')}</button>
                    <span class="rr-c3d-spacer"></span>
                    <span class="rr-c3d-status" aria-live="polite"></span>
                    <button class="rr-btn-chip rr-asm-picture">${this._t('Export Picture')}</button>
                    <button class="rr-btn-chip rr-asm-sheet rr-c3d-spritebtn">${this._t('Export Sprite Sheet')}</button>
                    <button class="rr-btn-chip rr-c3d-save rr-asm-save">${this._t('Export Model To Project')}</button>
                    <button class="rr-btn-chip rr-forge-save-to rr-asm-save-to" aria-label="${rrEscapeHtml(this._t('Export To Folder…'))}" title="${rrEscapeHtml(this._t('Export To Folder…'))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6"/><path d="M9 13l3 3 3-3"/></svg></button>
                </div>
                <div class="rr-asm-body">
                    <aside class="rr-asm-palette">
                        <div class="rr-asm-palette-top">
                            <input type="search" class="rr-input rr-asm-search" value="${rrEscapeHtml(this.search)}" placeholder="${this._t('Search {count} parts…', { count: RRAssemblyBlocks.BLOCKS.length })}" aria-label="${this._t('Search parts')}">
                        </div>
                        <div class="rr-asm-palette-list rr-accent-scrollbar"></div>
                    </aside>
                    <section class="rr-c3d-view rr-asm-view">
                        <canvas class="rr-c3d-canvas"></canvas>
                        <div class="rr-asm-viewtop">
                            <div class="rr-asm-viewtools">
                                <div class="rr-asm-gizmobar" role="toolbar" aria-label="${this._t('Transform tools')}">
                                    <button class="rr-btn-chip rr-asm-gbtn" data-gmode="move" title="${this._t('Move (W)')}">✥ ${this._t('Move')}</button>
                                    <button class="rr-btn-chip rr-asm-gbtn" data-gmode="turn" title="${this._t('Rotate (E)')}">↻ ${this._t('Rotate')}</button>
                                    <button class="rr-btn-chip rr-asm-gbtn" data-gmode="size" title="${this._t('Scale (R)')}">⤢ ${this._t('Scale')}</button>
                                    <button class="rr-btn-chip rr-asm-gbtn" data-gmode="all" title="${this._t('All Gizmos (T)')}">✦ ${this._t('All')}</button>
                                    <span class="rr-asm-sep"></span>
                                    <button class="rr-btn-chip rr-asm-snapbtn" title="${this._t('Toggle snap step (Off allows free overlapping)')}"></button>
                                    <button class="rr-btn-chip rr-asm-mirrorbtn" title="${this._t('Mirror selected part across X (M)')}">⇄ ${this._t('Mirror X')}</button>
                                    <button class="rr-btn-chip rr-asm-dupbtn" title="${this._t('Duplicate selected part (Ctrl+D)')}">⧉</button>
                                    <button class="rr-btn-chip rr-asm-delbtn" title="${this._t('Delete selected part (Del)')}">✕</button>
                                </div>
                                <div class="rr-c3d-viewbar">
                                    <button class="rr-btn-chip rr-asm-frame-all">${this._t('Frame All')}</button>
                                    <button class="rr-btn-chip rr-asm-frame-sel">${this._t('Focus Part (F)')}</button>
                                </div>
                            </div>
                            <div class="rr-c3d-readout rr-asm-readout"></div>
                        </div>
                        <div class="rr-asm-viewfoot">
                            <div class="rr-asm-animbar" hidden>
                                <button class="rr-btn-chip rr-asm-anim-play" title="${this._t('Preview animation')}">▶</button>
                                <select class="rr-select rr-asm-anim-sel" aria-label="${this._t('Animation clip')}"></select>
                            </div>
                            <div class="rr-c3d-hint">${this._t('Click part to select · Drag handles to move/rotate/scale · Drag space to orbit · Shift+drag to pan')}</div>
                        </div>
                        <div class="rr-c3d-gallery" hidden></div>
                        <div class="rr-asm-modal-host" hidden></div>
                    </section>
                    <aside class="rr-asm-inspector">
                        <div class="rr-asm-inspector-scroll rr-accent-scrollbar"></div>
                    </aside>
                </div>
            </div>`;

        const q = s => this.root.querySelector(s);
        q('.rr-c3d-name-input').addEventListener('input', e => { this.name = e.target.value; });
        q('.rr-asm-undo').addEventListener('click', () => this._history(-1));
        q('.rr-asm-redo').addEventListener('click', () => this._history(1));
        const tplBtn = q('.rr-asm-tplpick-btn');
        const tplMenu = q('.rr-asm-tplmenu');
        tplBtn.addEventListener('click', e => {
            e.stopPropagation();
            this._tplMenuOpen = !this._tplMenuOpen;
            this._renderTemplateMenu();
            if (this._tplMenuOpen) this._ensureTemplateThumbs();
        });
        tplMenu.addEventListener('click', async e => {
            const opt = e.target.closest('[data-tpl-id]');
            if (!opt) return;
            const id = opt.dataset.tplId;
            this._tplMenuOpen = false;
            this._renderTemplateMenu();
            if (!id) return;
            if (this.recipe.parts.length > 1 && id !== this.activeTemplateId && !await RRDialog.confirm(this._t('Replace the current assembly with this starter template?'), { title: this._t('Load Template'), ok: this._t('Load') })) return;
            this.recipe = RRAssemblyModel.fromTemplate(id);
            this.activeTemplateId = id;
            this.selectedId = this.recipe.parts[0]?.id || null;
            this._syncTemplateButton();
            this._commit();
            this._renderRightColumn();
            this._rebuild(true);
        });
        if (this._docClickHandler) document.removeEventListener('click', this._docClickHandler);
        this._docClickHandler = e => {
            if (this._tplMenuOpen && !e.target.closest('.rr-asm-tplpick')) {
                this._tplMenuOpen = false;
                this._renderTemplateMenu();
            }
        };
        document.addEventListener('click', this._docClickHandler);
        q('.rr-asm-import-glb').addEventListener('click', () => this._openImportGlbModal());
        q('.rr-asm-img3d').addEventListener('click', () => this._openImageTo3DModal());
        q('.rr-asm-open').addEventListener('click', () => this._showGallery());
        q('.rr-asm-keep').addEventListener('click', () => this.saveDesign());
        q('.rr-asm-design-group').addEventListener('change', async e => {
            this.designGroup = await RRForgeDesigns.chooseGroup(e.target.value, this.designGroup, (s, v) => this._t(s, v));
            this._renderDesignGroups();
        });
        this._renderDesignGroups();
        q('.rr-asm-save').addEventListener('click', () => this.save());
        q('.rr-asm-save-to').addEventListener('click', () => RRForgeSaveAs.folder(this._lastExportDir || null, chosen => { this._lastExportDir = chosen; this.save({ folder: chosen }); }));
        q('.rr-asm-picture').addEventListener('click', () => {
            if (!this.recipe.parts.length) { this._status(this._t('Add at least one part first.'), 'error'); return; }
            if (window.RRPropSpriteSheet && this._view && this._result) { this._settle(); RRPropSpriteSheet.openPicturePanel(this); }
        });
        q('.rr-asm-sheet').addEventListener('click', () => {
            if (!this.recipe.parts.length) { this._status(this._t('Add at least one part first.'), 'error'); return; }
            if (!this._view || !this._result) return;
            this._settle();
            if (window.RRCharacterSpriteSheet && this._view.mixer && (this._result.clips || []).length) {
                RRCharacterSpriteSheet.openPanel(this);
            } else if (window.RRPropSpriteSheet) {
                RRPropSpriteSheet.openPanel(this);
            }
        });

        // Gizmo bar (clicking the active mode button toggles transform controls off for a clean view!)
        q('.rr-asm-gizmobar').addEventListener('click', e => {
            const gb = e.target.closest('[data-gmode]');
            if (gb) {
                this.gizmoMode = this.gizmoMode === gb.dataset.gmode ? 'none' : gb.dataset.gmode;
                this._syncGizmoBar();
                this._syncGizmo();
                this._draw();
                return;
            }
            if (e.target.closest('.rr-asm-snapbtn')) {
                const steps = [0, 0.05, 0.25];
                this.snap = steps[(steps.indexOf(this.snap) + 1) % steps.length];
                this._syncGizmoBar();
                return;
            }
            if (e.target.closest('.rr-asm-mirrorbtn')) { this._toggleMirrorSelected(); return; }
            if (e.target.closest('.rr-asm-dupbtn')) { this._duplicateSelected(); return; }
            if (e.target.closest('.rr-asm-delbtn')) { this._deleteSelected(); return; }
        });

        q('.rr-asm-frame-all').addEventListener('click', () => this._frameView(false));
        q('.rr-asm-frame-sel').addEventListener('click', () => this._frameView(true));
        q('.rr-asm-anim-play').addEventListener('click', () => {
            const clips = this._result?.clips || [];
            if (!clips.length) return;
            if (this._animPlaying) {
                this._stopAnim(false);
            } else {
                if (!this._animClip || !clips.some(c => c.name === this._animClip)) this._animClip = clips[0].name;
                this._animPlaying = true;
                this.pose = this._animClip.toLowerCase();
                this._syncAnimBar();
                const def = clips.find(c => c.name === this._animClip);
                if (def) this._startAnimLoop(def);
            }
        });
        q('.rr-asm-anim-sel').addEventListener('change', e => {
            const val = e.target.value;
            if (!val) {
                this._animClip = '';
                this.pose = 'idle';
                this._stopAnim(false);
            } else {
                this._animClip = val;
                this.pose = val.toLowerCase();
                this._animPlaying = true;
                this._syncAnimBar();
                const def = (this._result?.clips || []).find(c => c.name === val);
                if (def) this._startAnimLoop(def);
            }
        });

        // Left parts palette
        q('.rr-asm-search').addEventListener('input', e => { this.search = e.target.value; this._renderPalette(); });
        const pal = q('.rr-asm-palette-list');
        pal.addEventListener('click', e => {
            const head = e.target.closest('[data-cat]');
            if (head) {
                const catId = head.dataset.cat;
                this.folded[catId] = !this.folded[catId];
                if (!this.folded[catId] && this._thumbQueue && this._thumbQueue.length > 1) {
                    const front = [], rest = [];
                    for (const id of this._thumbQueue) {
                        const sp = RRAssemblyBlocks.BLOCK_MAP.get(id);
                        if (sp && sp.cat === catId) front.push(id); else rest.push(id);
                    }
                    if (front.length) this._thumbQueue = front.concat(rest);
                }
                this._renderPalette();
                return;
            }
            const tile = e.target.closest('[data-block]');
            if (tile) this._addBlock(tile.dataset.block);
        });

        this._renderPalette();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._syncHistory();
    }

    _renderDesignGroups() {
        const sel = this.root?.querySelector('.rr-asm-design-group');
        if (sel && window.RRForgeDesigns) RRForgeDesigns.renderGroups(sel, this._designsDir(), this.designGroup, (s, v) => this._t(s, v));
    }

    _renderPalette() {
        const host = this.root?.querySelector('.rr-asm-palette-list');
        if (!host) return;
        const needle = String(this.search || '').trim().toLowerCase();
        const cats = RRAssemblyBlocks.CATEGORIES;
        const html = cats.map(cat => {
            const items = RRAssemblyBlocks.BLOCKS.filter(b => b.cat === cat.id && (!needle || [b.label, this._t(b.label), b.id, cat.label, this._t(cat.label)].some(text => text.toLowerCase().includes(needle))));
            if (!items.length) return '';
            const collapsed = !needle && !!this.folded[cat.id];
            const tiles = items.map(b => {
                const thumb = this._partThumbs.get(b.id);
                const visual = thumb
                    ? `<img class="rr-asm-ptile-img" src="${thumb}" alt="">`
                    : `<span class="rr-asm-ptile-ico">${RRAssemblyBlocks.iconSvg(b.icon, 22)}</span>`;
                return `<button class="rr-asm-ptile" data-block="${rrEscapeHtml(b.id)}" title="${rrEscapeHtml(this._t(b.label))} (${this._t('Click to add')})">${visual}<span class="rr-asm-ptile-lbl">${rrEscapeHtml(this._t(b.label))}</span></button>`;
            }).join('');
            return `<div class="lit-section rr-asm-cat${collapsed ? ' is-collapsed' : ''}">
                <div class="lit-section-header rr-asm-cathead" data-cat="${rrEscapeHtml(cat.id)}" role="button" tabindex="0">
                    <span class="r3d-sec-toggle">${collapsed ? '▸' : '▾'}</span>
                    <span class="r3d-sec-title">${rrEscapeHtml(this._t(cat.label))}</span>
                    <span class="lit-section-meta">${items.length}</span>
                </div>
                <div class="lit-section-body rr-asm-catgrid">${tiles}</div>
            </div>`;
        }).join('');
        host.innerHTML = html || `<p class="rr-c3d-note" style="padding:12px">${this._t('No parts match.')}</p>`;
    }

    _syncGizmoBar() {
        if (!this.root) return;
        this.root.querySelectorAll('.rr-asm-gbtn').forEach(b => b.classList.toggle('is-active', b.dataset.gmode === this.gizmoMode));
        const sb = this.root.querySelector('.rr-asm-snapbtn');
        if (sb) {
            sb.textContent = this.snap > 0 ? `⊞ ${this._t('Snap')} ${this.snap}` : `⊞ ${this._t('Snap: Free')}`;
            sb.classList.toggle('is-active', this.snap > 0);
        }
        const p = this._selectedPart();
        const mb = this.root.querySelector('.rr-asm-mirrorbtn');
        if (mb) { mb.classList.toggle('is-active', !!(p && p.mirrorX)); mb.disabled = !p; }
        const db = this.root.querySelector('.rr-asm-dupbtn'), xb = this.root.querySelector('.rr-asm-delbtn');
        if (db) db.disabled = !p;
        if (xb) xb.disabled = !p;
    }

    /** Cached 64×64 color-reactive visual preview data-URL for each built-in surface material. */
    _materialPreviewUrl(matId, sel) {
        if (matId === 'custom') {
            if (sel && sel.customTex && sel.customTex.b64) {
                return `data:${sel.customTex.mime || 'image/png'};base64,${sel.customTex.b64}`;
            }
            if (this._matPreviews.has('custom_empty')) return this._matPreviews.get('custom_empty');
            const c = document.createElement('canvas'); c.width = c.height = 48;
            const ctx = c.getContext('2d');
            for (let y = 0; y < 48; y += 8) for (let x = 0; x < 48; x += 8) {
                ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#2b3342' : '#1b202b';
                ctx.fillRect(x, y, 8, 8);
            }
            ctx.strokeStyle = '#6ec8ff'; ctx.lineWidth = 2;
            ctx.strokeRect(11, 13, 26, 20);
            ctx.beginPath(); ctx.moveTo(13, 30); ctx.lineTo(20, 22); ctx.lineTo(26, 27); ctx.lineTo(31, 21); ctx.lineTo(36, 30); ctx.stroke();
            ctx.fillStyle = '#6ec8ff'; ctx.beginPath(); ctx.arc(19, 18, 2.2, 0, Math.PI * 2); ctx.fill();
            const url = c.toDataURL('image/png');
            this._matPreviews.set('custom_empty', url);
            return url;
        }
        const col = (sel && sel.color) || '#6c829b';
        const trm = (sel && sel.trim) || '#1f2630';
        const wear = sel ? Math.round((sel.wear ?? 0.14) * 5) / 5 : 0.14;
        const key = `${matId}|${col}|${trm}|${wear}`;
        if (this._matPreviews.has(key)) return this._matPreviews.get(key);
        const parseHex = h => {
            const n = parseInt(String(h || '#6c829b').replace('#', ''), 16);
            return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        };
        const rgb = (r, g, b, a) => a == null
            ? `rgb(${Math.max(0, Math.min(255, Math.round(r)))},${Math.max(0, Math.min(255, Math.round(g)))},${Math.max(0, Math.min(255, Math.round(b)))})`
            : `rgba(${Math.max(0, Math.min(255, Math.round(r)))},${Math.max(0, Math.min(255, Math.round(g)))},${Math.max(0, Math.min(255, Math.round(b)))},${a})`;
        const [cr, cg, cb] = parseHex(col);
        const c = document.createElement('canvas'); c.width = c.height = 64;
        const ctx = c.getContext('2d');
        if (['titanium', 'hex', 'aircraft', 'camo', 'brick', 'industrial', 'concrete', 'rubber', 'wood', 'stone'].includes(matId) && window.RRStructurePaint) {
            const tex = RRStructurePaint.surfaceMaps({ style: matId, color: col, trim: trm, wear, density: 1.0, seed: 42, size: 64 }).albedo;
            ctx.putImageData(new ImageData(new Uint8ClampedArray(tex.data.buffer.slice(tex.data.byteOffset, tex.data.byteOffset + tex.data.byteLength)), tex.width, tex.height), 0, 0);
        } else if (matId === 'screen' && window.RRStructurePaint) {
            const tex = RRStructurePaint.screenMaps({ pattern: 'bars', lightColor: col, accent: '#ff2e97', trim: trm, seed: 77, size: 64 });
            ctx.putImageData(new ImageData(new Uint8ClampedArray(tex.data.buffer.slice(tex.data.byteOffset, tex.data.byteOffset + tex.data.byteLength)), tex.width, tex.height), 0, 0);
        } else if (matId === 'chrome') {
            const g = ctx.createLinearGradient(0, 0, 64, 64);
            g.addColorStop(0, rgb(cr + 120, cg + 120, cb + 120));
            g.addColorStop(0.32, rgb(cr * 0.72, cg * 0.72, cb * 0.72));
            g.addColorStop(0.50, '#ffffff');
            g.addColorStop(0.74, rgb(cr * 0.34, cg * 0.34, cb * 0.34));
            g.addColorStop(1, rgb(cr * 1.15 + 30, cg * 1.15 + 30, cb * 1.15 + 30));
            ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
        } else if (matId === 'glass') {
            for (let y = 0; y < 64; y += 8) for (let x = 0; x < 64; x += 8) {
                ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#283444' : '#1b2330';
                ctx.fillRect(x, y, 8, 8);
            }
            const g = ctx.createLinearGradient(0, 0, 64, 64);
            g.addColorStop(0, rgb(cr + 60, cg + 60, cb + 60, 0.68));
            g.addColorStop(0.45, rgb(cr, cg, cb, 0.36));
            g.addColorStop(0.54, 'rgba(240,250,255,0.78)');
            g.addColorStop(1, rgb(cr * 0.6, cg * 0.6, cb * 0.6, 0.48));
            ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
        } else if (matId === 'glow') {
            ctx.fillStyle = '#0e1420'; ctx.fillRect(0, 0, 64, 64);
            const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
            g.addColorStop(0, '#ffffff');
            g.addColorStop(0.36, rgb(cr, cg, cb, 0.98));
            g.addColorStop(0.75, rgb(cr, cg, cb, 0.36));
            g.addColorStop(1, rgb(cr, cg, cb, 0));
            ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
        } else {
            // Painted matte smooth tinted in selected color
            const g = ctx.createRadialGradient(22, 20, 4, 32, 32, 44);
            g.addColorStop(0, rgb(cr * 1.28 + 26, cg * 1.28 + 26, cb * 1.28 + 26));
            g.addColorStop(0.62, rgb(cr, cg, cb));
            g.addColorStop(1, rgb(cr * 0.52, cg * 0.52, cb * 0.52));
            ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
        }
        const url = c.toDataURL('image/png');
        if (this._matPreviews.size > 96) {
            const firstKey = this._matPreviews.keys().next().value;
            if (firstKey && firstKey !== 'custom_empty') this._matPreviews.delete(firstKey);
        }
        this._matPreviews.set(key, url);
        return url;
    }

    _pickCustomTextureFile(slotKey) {
        const p = this._selectedPart();
        if (!p) return;
        const applyImg = (mime, b64, name) => {
            const cur = this._selectedPart();
            if (!cur) return;
            cur[slotKey] = { name: String(name || 'texture.png').slice(0, 80), mime, b64 };
            cur.material = 'custom';
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            this._status(this._t('Applied texture {name}.', { name: cur[slotKey].name }), 'ok');
        };
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
        input.style.display = 'none';
        input.addEventListener('change', () => {
            const f = input.files && input.files[0];
            input.remove();
            if (!f) return;
            try {
                if (f.path && typeof require === 'function') {
                    const fs = require('fs'), path = require('path');
                    const ext = path.extname(f.path).toLowerCase();
                    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
                    applyImg(mime, fs.readFileSync(f.path).toString('base64'), f.name || path.basename(f.path));
                    return;
                }
            } catch (_) { /* fall back to FileReader */ }
            const reader = new FileReader();
            reader.onload = () => {
                const m = /^data:([^;,]+);base64,(.+)$/i.exec(String(reader.result || ''));
                if (m) applyImg(m[1].toLowerCase().replace('image/jpg', 'image/jpeg'), m[2], f.name || 'texture.png');
            };
            reader.readAsDataURL(f);
        });
        input.addEventListener('cancel', () => input.remove());
        document.body.appendChild(input);
        input.click();
    }

    _pickProjectTexture(slotKey) {
        const project = this._project();
        const picker = window.reactor?.imagePicker || window.RRImagePicker;
        const assets = window.RRAssetFiles;
        if (!project || !picker || !assets) { this._pickCustomTextureFile(slotKey); return; }
        const fs = require('fs'), path = require('path');
        const candidates = ['textures', 'pictures', 'tilesets', 'parallaxes'];
        let folder = null, files = [];
        for (const sub of candidates) {
            const dir = path.join(project.path, 'img', sub);
            if (!fs.existsSync(dir)) continue;
            const found = assets.listImageReferences(dir);
            if (found.length) { folder = dir; files = found; break; }
        }
        if (!folder || !files.length) { this._pickCustomTextureFile(slotKey); return; }
        picker.showImagePicker(
            this._t('Choose a picture'),
            files,
            name => {
                const full = assets.resolveImagePath ? assets.resolveImagePath(folder, name) : path.join(folder, name + '.png');
                if (!full || !fs.existsSync(full)) return;
                const ext = path.extname(full).toLowerCase();
                const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
                const cur = this._selectedPart();
                if (!cur) return;
                cur[slotKey] = { name: path.basename(full).slice(0, 80), mime, b64: fs.readFileSync(full).toString('base64') };
                cur.material = 'custom';
                this._commit();
                this._renderRightColumn();
                this._queueRebuild();
                this._status(this._t('Applied texture {name}.', { name: cur[slotKey].name }), 'ok');
            },
            name => assets.imageUrlFor(folder, name),
            undefined,
            { selectButtonLabel: this._t('Use This Picture'), zIndex: 10600 }
        );
    }

    // ── Right Column: Hierarchy + Transform + Material Inspector ────────────
    _renderRightColumn() {
        const host = this.root?.querySelector('.rr-asm-inspector-scroll');
        if (!host) return;
        const sel = this._selectedPart();
        const tris = this._result ? Math.round(this._result.triangles) : 0;

        const orderedList = RRAssemblyModel.orderHierarchy(this.recipe.parts);
        const byId = new Map(this.recipe.parts.map(p => [p.id, p]));
        const eyeOpenSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
        const eyeOffSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.9 4.2A10.7 10.7 0 0 1 12 4c6.2 0 10 8 10 8a17.5 17.5 0 0 1-3.2 4.3"/><path d="M6.6 6.6A17.7 17.7 0 0 0 2 12s3.8 8 10 8a10.4 10.4 0 0 0 5.4-1.5"/><path d="M14.1 14.1a3 3 0 0 1-4.2-4.2"/><line x1="3" y1="3" x2="21" y2="21"/></svg>`;
        const listRows = orderedList.map(({ part: p, depth }) => {
            const spec = RRAssemblyBlocks.BLOCK_MAP.get(p.block);
            const isRigPart = !!(this._result && this._result.rigOwnerId === p.id);
            const rowThumb = (!isRigPart && p.block !== 'glb' && p.block !== 'ai3d') ? this._partThumbs.get(p.block) : '';
            const ico = isRigPart ? '🦴' : p.block === 'glb' ? '📦' : p.block === 'ai3d' ? '✨'
                : rowThumb ? `<img class="rr-asm-partico-img" src="${rowThumb}" alt="">`
                : RRAssemblyBlocks.iconSvg(spec?.icon || 'cube', 14);
            const parPart = p.parentId ? byId.get(p.parentId) : null;
            const indent = depth > 0 ? ` style="padding-left:${6 + Math.min(depth, 4) * 14}px"` : '';
            return `<div class="rr-asm-partrow${p.id === this.selectedId ? ' is-active' : ''}${p.visible ? '' : ' is-hidden'}${depth > 0 ? ' is-child' : ''}" data-pid="${rrEscapeHtml(p.id)}" draggable="true"${indent}>
                ${depth > 0 ? `<span class="rr-asm-tree-branch" aria-hidden="true">↳</span>` : ''}
                <span class="rr-asm-partico" data-row-block="${rrEscapeHtml(p.block || '')}">${ico}</span>
                <span class="rr-asm-partname">${rrEscapeHtml(this._partName(p))}</span>
                ${parPart ? `<span class="rr-asm-badge rr-asm-badge-link" title="${rrEscapeHtml(this._t('Linked to {name}', { name: this._partName(parPart) }))}">⛓</span>` : ''}
                ${p.motion && p.motion !== 'none' ? `<span class="rr-asm-badge rr-asm-badge-mot" title="${this._t('Part Motion')}">⟳</span>` : ''}
                ${p.mirrorX ? `<span class="rr-asm-badge" title="${this._t('Mirrored across X')}">⇄</span>` : ''}
                <button class="rr-asm-rowbtn rr-asm-visbtn${p.visible ? '' : ' is-off'}" data-act="vis" data-pid="${rrEscapeHtml(p.id)}" title="${this._t('Toggle visibility')}">${p.visible ? eyeOpenSvg : eyeOffSvg}</button>
                <button class="rr-asm-rowbtn" data-act="dup" data-pid="${rrEscapeHtml(p.id)}" title="${this._t('Duplicate')}">⧉</button>
                <button class="rr-asm-rowbtn rr-asm-rowdel" data-act="del" data-pid="${rrEscapeHtml(p.id)}" title="${this._t('Delete')}">✕</button>
            </div>`;
        }).join('') || `<div class="rr-asm-empty-list">${this._t('Canvas is empty — click any part on the left, Import GLB…, or Image → 3D…')}</div>`;

        const sliderRow = (prop, label, val, min, max, step, suffix, axis) => `
            <div class="rr-asm-field${axis ? ` rr-asm-axis-${axis}` : ''}">
                <span class="rr-asm-flbl">${axis ? `<span class="rr-asm-axis-pill rr-asm-pill-${axis}">${axis.toUpperCase()}</span>` : ''}${this._t(label)}</span>
                <input type="range" class="rr-asm-range" data-prop="${prop}" min="${min}" max="${max}" step="${step}" value="${val}">
                <input type="number" class="rr-input rr-asm-num" data-prop="${prop}" min="${min}" max="${max}" step="${step}" value="${Number(val).toFixed(step >= 1 ? 0 : 2)}">
                ${suffix ? `<span class="rr-asm-unit">${suffix}</span>` : ''}
            </div>`;

        const swatches = ['#8ea2b8', '#4c657e', '#c4d0de', '#4e5b49', '#2b3038', '#8c2b2b', '#c9932e', '#38d9ff', '#ff4791', '#5ce67e'];
        const colorRow = (prop, label, value) => `
            <div class="rr-asm-field rr-asm-colorrow">
                <span class="rr-asm-flbl">${this._t(label)}</span>
                <input type="color" class="rr-asm-color" data-prop="${prop}" value="${rrEscapeHtml(value)}">
                <div class="rr-asm-swatches">${swatches.map(sw => `<button class="rr-asm-sw${sw.toLowerCase() === value.toLowerCase() ? ' is-active' : ''}" data-sw-prop="${prop}" data-sw-val="${sw}" style="background:${sw}" title="${sw}"></button>`).join('')}</div>
            </div>`;

        let inspectorCards = '';
        if (sel) {
            const avgScale = Number(((sel.scale[0] + sel.scale[1] + sel.scale[2]) / 3).toFixed(2));
            const res = this._result;
            const isRigOwner = !!(res && res.rigOwnerId === sel.id);
            const hasRig = !!(res && res.hasRig);
            const baseBones = hasRig ? (res.bones || []).slice(0, res.baseBoneCount || res.bones.length) : [];
            const boundInfo = res && res.resolvedBones && res.resolvedBones[sel.id];
            let rigCardBody = '';
            if (isRigOwner) {
                rigCardBody = `<div class="rr-asm-riginfo">🦴 ${this._t('Rigged skeleton preserved ({bones} bones · {clips} clips). Added parts automatically bind to the nearest bone.', { bones: baseBones.length, clips: (res.clips || []).length })}</div>`;
            } else {
                const blockedParents = RRAssemblyModel.getDescendants(this.recipe.parts, sel.id);
                blockedParents.add(sel.id);
                if (res && res.rigOwnerId) blockedParents.add(res.rigOwnerId);
                const parentChoices = orderedList.filter(({ part: cp }) => !blockedParents.has(cp.id));
                const boundLabel = boundInfo
                    ? (sel.mirrorX && boundInfo.mirrorBoneName !== boundInfo.boneName
                        ? `${boundInfo.boneName} ⇄ ${boundInfo.mirrorBoneName}`
                        : boundInfo.boneName)
                    : '';
                const linkedPar = sel.parentId ? byId.get(sel.parentId) : null;
                const linkStatusText = linkedPar
                    ? (sel.motion && sel.motion !== 'none'
                        ? this._t('child motion bone')
                        : (boundInfo && boundInfo.inheritsMotion ? this._t('shares motion') : this._t('moves with parent')))
                    : '';
                rigCardBody = `
                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Parent Part')}</span>
                        <select class="rr-select rr-asm-mat-sel" data-prop="parentId">
                            <option value=""${!sel.parentId ? ' selected' : ''}>${this._t('None (Independent)')}</option>
                            ${parentChoices.map(({ part: cp, depth: cd }) => {
                                const prefix = cd > 0 ? `${'· '.repeat(Math.min(cd, 3))}↳ ` : '';
                                const motMark = cp.motion && cp.motion !== 'none' ? ' ⟳' : '';
                                return `<option value="${rrEscapeHtml(cp.id)}"${sel.parentId === cp.id ? ' selected' : ''}>${rrEscapeHtml(prefix + this._partName(cp) + motMark)}</option>`;
                            }).join('')}
                        </select>
                    </div>
                    ${linkedPar ? `<div class="rr-asm-bound-note">${this._t('Linked to')}: <strong>${rrEscapeHtml(this._partName(linkedPar))}</strong> · ${rrEscapeHtml(linkStatusText)}</div>` : ''}
                    ${hasRig && !linkedPar ? `
                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Attach Bone')}</span>
                        <select class="rr-select rr-asm-mat-sel" data-prop="attachBone">
                            <option value=""${!sel.attachBone ? ' selected' : ''}>${this._t('Auto (Nearest Bone)')}</option>
                            <option value="__root__"${sel.attachBone === '__root__' ? ' selected' : ''}>${this._t('Root')}</option>
                            ${baseBones.map(b => `<option value="${rrEscapeHtml(b.name)}"${sel.attachBone === b.name ? ' selected' : ''}>${rrEscapeHtml(b.name)}</option>`).join('')}
                        </select>
                    </div>
                    ${boundLabel ? `<div class="rr-asm-bound-note">${this._t('Bound to')}: <strong>${rrEscapeHtml(boundLabel)}</strong></div>` : ''}
                    ` : ''}
                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Part Motion')}</span>
                        <select class="rr-select rr-asm-mat-sel" data-prop="motion">
                            ${RRAssemblyModel.MOTION_MODES.map(([id, lbl]) => `<option value="${id}"${sel.motion === id ? ' selected' : ''}>${rrEscapeHtml(this._t(lbl))}</option>`).join('')}
                        </select>
                    </div>
                    ${sel.motion && sel.motion !== 'none' ? sliderRow('motionSpeed', 'Speed', sel.motionSpeed ?? 1, -4, 4, 0.25, '×') : ''}
                    ${['sway', 'tilt', 'hover', 'piston', 'recoil'].includes(sel.motion) ? sliderRow('motionAmp', 'Range', sel.motionAmp ?? 1, 0.1, 3, 0.1, '×') : ''}
                    ${!hasRig ? `
                    <div class="rr-asm-quickrow" style="margin-top:6px">
                        <label class="rr-asm-chk" title="${this._t('Animate whole body in Idle/Walk poses (uncheck for static props, consoles and machinery)')}">
                            <input type="checkbox" data-prop="rootMotion"${this.recipe.rootMotion !== false ? ' checked' : ''}>
                            <span>${this._t('Whole-Body Pose Sway')}</span>
                        </label>
                    </div>` : ''}`;
            }
            const curMatEntry = RRAssemblyBlocks.MATERIALS.find(([id]) => id === sel.material) || RRAssemblyBlocks.MATERIALS[0];
            inspectorCards = `
            <div class="lit-section rr-asm-card">
                <div class="lit-section-header">
                    <span class="r3d-sec-title">${this._t('Transform')}</span>
                    <span class="lit-section-meta">${rrEscapeHtml(isRigOwner ? 'RIG' : sel.block === 'glb' ? 'GLB' : sel.block === 'ai3d' ? 'AI 3D' : this._t((RRAssemblyBlocks.BLOCKS.find(b => b.id === sel.block) || {}).label || sel.block))}</span>
                </div>
                <div class="lit-section-body rr-asm-cardbody">
                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Part Name')}</span>
                        <input type="text" class="rr-input rr-asm-partname-in" data-prop="name" maxlength="48" value="${rrEscapeHtml(this._partName(sel))}">
                    </div>
                    <div class="rr-asm-quickrow">
                        <label class="rr-asm-chk"><input type="checkbox" data-prop="mirrorX"${sel.mirrorX ? ' checked' : ''}${isRigOwner ? ' disabled' : ''}><span>${this._t('Mirror X Symmetry')}</span></label>
                        <button class="rr-btn-chip rr-asm-mini" data-act="center-x" title="${this._t('Snap X to 0')}">X=0</button>
                        <button class="rr-btn-chip rr-asm-mini" data-act="ground-part" title="${this._t('Set part bottom onto floor')}">${this._t('Floor')}</button>
                    </div>
                    <div class="rr-asm-subgrp">${this._t('Position (Offset / Overlap)')}</div>
                    ${sliderRow('pos.0', 'Pos', sel.pos[0], -8, 8, 0.05, '', 'x')}
                    ${sliderRow('pos.1', 'Pos', sel.pos[1], -2, 10, 0.05, '', 'y')}
                    ${sliderRow('pos.2', 'Pos', sel.pos[2], -8, 8, 0.05, '', 'z')}
                    <div class="rr-asm-subgrp">${this._t('Rotation (Degrees)')}</div>
                    ${sliderRow('rot.0', 'Pitch¦angle', sel.rot[0], -180, 180, 1, '', 'x')}
                    ${sliderRow('rot.1', 'Yaw', sel.rot[1], -180, 180, 1, '', 'y')}
                    ${sliderRow('rot.2', 'Roll', sel.rot[2], -180, 180, 1, '', 'z')}
                    <div class="rr-asm-subgrp rr-asm-subgrp-row">
                        <span>${this._t('Proportions (Scale)')}</span>
                        <label class="rr-asm-subchk" title="${this._t('Scale X, Y, and Z together keeping aspect ratio')}"><input type="checkbox" data-prop="lockScale"${this.lockScale ? ' checked' : ''}><span>${this._t('Proportional')}</span></label>
                    </div>
                    ${sliderRow('scale.0', 'Width', sel.scale[0], 0.05, 8, 0.05, '', 'x')}
                    ${sliderRow('scale.1', 'Height', sel.scale[1], 0.05, 8, 0.05, '', 'y')}
                    ${sliderRow('scale.2', 'Depth', sel.scale[2], 0.05, 8, 0.05, '', 'z')}
                    <div class="rr-asm-quickrow" style="margin-top:4px">
                        <button class="rr-btn-chip rr-asm-mini" data-act="scale-half">×0.5</button>
                        <button class="rr-btn-chip rr-asm-mini" data-act="scale-up">×1.25</button>
                        <button class="rr-btn-chip rr-asm-mini" data-act="scale-down">×0.8</button>
                        <button class="rr-btn-chip rr-asm-mini" data-act="reset-rot">${this._t('Zero Rot')}</button>
                        <span class="rr-asm-unit" style="margin-left:auto">${this._t('Avg {scale}×', { scale: avgScale })}</span>
                    </div>
                </div>
            </div>
            <div class="lit-section rr-asm-card">
                <div class="lit-section-header">
                    <span class="r3d-sec-title">${this._t('Rig & Motion')}</span>
                </div>
                <div class="lit-section-body rr-asm-cardbody">${rigCardBody}</div>
            </div>
            <div class="lit-section rr-asm-card rr-asm-card-mat">
                <div class="lit-section-header">
                    <span class="r3d-sec-title">${this._t('Material & Finish')}</span>
                </div>
                <div class="lit-section-body rr-asm-cardbody">
                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Surface')}</span>
                        <div class="rr-asm-matpick-wrap">
                            <button type="button" class="rr-asm-matpick-btn" data-mat-toggle aria-expanded="${this._matMenuOpen}">
                                <img class="rr-asm-matthumb rr-asm-matpick-thumb" data-mat-id="${curMatEntry[0]}" src="${this._materialPreviewUrl(curMatEntry[0], sel)}" alt="">
                                <span class="rr-asm-matlbl">${rrEscapeHtml(this._t(curMatEntry[1]))}</span>
                                <span class="rr-asm-matpick-arrow" aria-hidden="true">${this._matMenuOpen ? '▴' : '▾'}</span>
                            </button>
                            <div class="rr-asm-matmenu rr-accent-scrollbar"${this._matMenuOpen ? '' : ' hidden'}>
                                ${RRAssemblyBlocks.MATERIALS.map(([id, lbl]) => `
                                    <button type="button" class="rr-asm-matopt${sel.material === id ? ' is-active' : ''}" data-mat-pick="${id}">
                                        <img class="rr-asm-matthumb" data-mat-id="${id}" src="${this._materialPreviewUrl(id, sel)}" alt="">
                                        <span class="rr-asm-matlbl">${rrEscapeHtml(this._t(lbl))}</span>
                                    </button>`).join('')}
                            </div>
                        </div>
                    </div>
                    ${sel.material === 'custom' ? `
                    <div class="rr-asm-customtex">
                        <div class="rr-asm-customtex-row">
                            <img class="rr-asm-customtex-prev" src="${this._materialPreviewUrl('custom', sel)}" alt="">
                            <div class="rr-asm-customtex-meta">
                                <span class="rr-asm-customtex-name">${rrEscapeHtml(sel.customTex ? sel.customTex.name : this._t('No custom texture chosen yet'))}</span>
                                <div class="rr-asm-customtex-btns">
                                    <button type="button" class="rr-btn-chip rr-asm-mini" data-act="pick-tex">${this._t('Browse Image…')}</button>
                                    <button type="button" class="rr-btn-chip rr-asm-mini" data-act="pick-proj-tex">${this._t('Project Texture…')}</button>
                                </div>
                            </div>
                        </div>
                        <div class="rr-asm-customtex-norm">
                            <span class="rr-asm-flbl" style="flex:0 0 auto">${this._t('Normal')}:</span>
                            <span class="rr-asm-customtex-nname">${rrEscapeHtml(sel.customNormal ? sel.customNormal.name : '—')}</span>
                            <button type="button" class="rr-btn-chip rr-asm-mini" data-act="pick-norm">${this._t('Normal Map…')}</button>
                            ${sel.customNormal ? `<button type="button" class="rr-btn-chip rr-asm-mini" data-act="clear-norm" title="${this._t('Remove custom normal map')}">✕</button>` : ''}
                        </div>
                    </div>` : ''}
                    ${['titanium', 'hex', 'aircraft', 'camo', 'brick', 'industrial', 'concrete', 'rubber', 'wood', 'stone', 'custom'].includes(sel.material) ? sliderRow('uvScale', 'Tile Scale', sel.uvScale ?? 1, 0.2, 5, 0.1, '×') : ''}
                    ${colorRow('color', 'Primary', sel.color)}
                    ${colorRow('trim', 'Trim', sel.trim)}
                    ${sliderRow('roughness', 'Roughness', sel.roughness, 0.05, 1, 0.02)}
                    ${sliderRow('metalness', 'Metalness', sel.metalness, 0, 1, 0.02)}
                    ${sliderRow('opacity', 'Opacity', sel.opacity, 0.15, 1, 0.02)}
                    ${sliderRow('emissive', 'Glow', sel.emissive, 0, 3, 0.05)}
                    ${sliderRow('wear', 'Wear', sel.wear, 0, 1, 0.02)}
                </div>
            </div>`;
        }

        const prevHostScroll = host.scrollTop;
        const prevList = host.querySelector('.rr-asm-partlist');
        const prevListScroll = prevList ? prevList.scrollTop : 0;

        host.innerHTML = `
            <div class="lit-section rr-asm-card">
                <div class="lit-section-header">
                    <span class="r3d-sec-title">${this._t('Assembly Parts')}</span>
                    <span class="lit-section-meta">${this.recipe.parts.length} · ${tris.toLocaleString()} ${this._t('triangles')}</span>
                    ${this.recipe.parts.length ? `<button class="rr-asm-clearall" data-act="clear-all" title="${this._t('Remove all parts')}">${this._t('Clear')}</button>` : ''}
                </div>
                <div class="lit-section-body rr-asm-partlist rr-accent-scrollbar">${listRows}</div>
            </div>
            ${inspectorCards}`;

        const nextList = host.querySelector('.rr-asm-partlist');
        if (nextList) nextList.scrollTop = prevListScroll;
        host.scrollTop = prevHostScroll;

        // Bind events cleanly via delegation on inspector-scroll
        if (!host._asmWired) {
            host._asmWired = true;
            host.addEventListener('click', e => this._onInspectorClick(e));
            host.addEventListener('input', e => this._onInspectorInput(e, false));
            host.addEventListener('change', e => this._onInspectorInput(e, true));
            this._wirePartListDragDrop(host);
        }
    }

    _wirePartListDragDrop(host) {
        let dragId = null;
        let dropTargetId = null;
        let dropMode = null;

        const clearDropClasses = () => {
            host.querySelectorAll('.rr-asm-partrow.is-dragging, .rr-asm-partrow.is-drop-before, .rr-asm-partrow.is-drop-into, .rr-asm-partrow.is-drop-after').forEach(el => {
                el.classList.remove('is-dragging', 'is-drop-before', 'is-drop-into', 'is-drop-after');
            });
            const list = host.querySelector('.rr-asm-partlist');
            if (list) list.classList.remove('is-drop-root-end');
        };

        host.addEventListener('dragstart', e => {
            if (e.target.closest('button, input, select')) { e.preventDefault(); return; }
            const row = e.target.closest('.rr-asm-partrow[data-pid]');
            if (!row) return;
            dragId = row.dataset.pid;
            dropTargetId = null;
            dropMode = null;
            row.classList.add('is-dragging');
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                try { e.dataTransfer.setData('text/plain', dragId); } catch (_) {}
            }
        });

        host.addEventListener('dragover', e => {
            if (!dragId) return;
            const list = e.target.closest('.rr-asm-partlist');
            if (!list) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

            host.querySelectorAll('.rr-asm-partrow.is-drop-before, .rr-asm-partrow.is-drop-into, .rr-asm-partrow.is-drop-after').forEach(el => {
                el.classList.remove('is-drop-before', 'is-drop-into', 'is-drop-after');
            });
            list.classList.remove('is-drop-root-end');

            const row = e.target.closest('.rr-asm-partrow[data-pid]');
            if (!row) {
                dropTargetId = null;
                dropMode = 'root-end';
                list.classList.add('is-drop-root-end');
                return;
            }
            const tid = row.dataset.pid;
            const desc = RRAssemblyModel.getDescendants(this.recipe.parts, dragId);
            if (!tid || tid === dragId || desc.has(tid)) {
                dropTargetId = null;
                dropMode = null;
                return;
            }
            const rect = row.getBoundingClientRect();
            const frac = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
            const isRigOwner = !!(this._result && this._result.rigOwnerId === tid);
            let mode = frac < 0.28 ? 'before' : frac > 0.72 ? 'after' : (isRigOwner ? (frac < 0.5 ? 'before' : 'after') : 'into');
            dropTargetId = tid;
            dropMode = mode;
            row.classList.add(mode === 'before' ? 'is-drop-before' : mode === 'after' ? 'is-drop-after' : 'is-drop-into');
        });

        host.addEventListener('dragleave', e => {
            if (!dragId) return;
            const list = host.querySelector('.rr-asm-partlist');
            if (list && !list.contains(e.relatedTarget)) {
                host.querySelectorAll('.rr-asm-partrow.is-drop-before, .rr-asm-partrow.is-drop-into, .rr-asm-partrow.is-drop-after').forEach(el => {
                    el.classList.remove('is-drop-before', 'is-drop-into', 'is-drop-after');
                });
                list.classList.remove('is-drop-root-end');
            }
        });

        host.addEventListener('drop', e => {
            if (!dragId) return;
            e.preventDefault();
            const activeDrag = dragId, target = dropTargetId, mode = dropMode;
            dragId = null; dropTargetId = null; dropMode = null;
            clearDropClasses();
            if (!mode) return;
            const rigId = this._result?.rigOwnerId || null;
            if (RRAssemblyModel.reparentAndReorder(this.recipe.parts, activeDrag, target, mode, rigId)) {
                this.selectedId = activeDrag;
                this._commit();
                this._renderRightColumn();
                this._queueRebuild();
            }
        });

        host.addEventListener('dragend', () => {
            dragId = null; dropTargetId = null; dropMode = null;
            clearDropClasses();
        });
    }

    _refreshMaterialPreviews(part) {
        if (!this.root || !part || !this._matMenuOpen) return;
        this.root.querySelectorAll('img.rr-asm-matthumb[data-mat-id]').forEach(img => {
            img.src = this._materialPreviewUrl(img.dataset.matId, part);
        });
    }

    _onInspectorClick(e) {
        if (e.target.closest('[data-mat-toggle]')) {
            this._matMenuOpen = !this._matMenuOpen;
            this._renderRightColumn();
            return;
        }
        const matPick = e.target.closest('[data-mat-pick]');
        if (matPick) {
            const p = this._selectedPart();
            if (!p) return;
            this._matMenuOpen = false;
            p.material = matPick.dataset.matPick;
            if (p.material === 'glass' && p.opacity > 0.85) p.opacity = 0.52;
            if (p.material === 'glow' && p.emissive < 0.5) p.emissive = 1.8;
            if (p.material === 'screen' && p.emissive < 0.5) p.emissive = 1.4;
            if (p.material === 'chrome') { p.roughness = 0.16; p.metalness = 0.94; }
            if (p.material === 'rubber' || p.material === 'stone') { p.roughness = 0.88; p.metalness = 0.04; }
            if (p.material === 'wood') { p.roughness = 0.72; p.metalness = 0.03; }
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            return;
        }
        if (this._matMenuOpen && !e.target.closest('.rr-asm-matpick-wrap')) {
            this._matMenuOpen = false;
            const m = this.root?.querySelector('.rr-asm-matmenu');
            const b = this.root?.querySelector('.rr-asm-matpick-btn');
            if (m) m.hidden = true;
            if (b) b.setAttribute('aria-expanded', 'false');
        }
        const sw = e.target.closest('[data-sw-prop]');
        if (sw) {
            const p = this._selectedPart();
            if (!p) return;
            p[sw.dataset.swProp] = sw.dataset.swVal;
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            return;
        }
        const actBtn = e.target.closest('[data-act]');
        if (actBtn) {
            e.stopPropagation();
            const act = actBtn.dataset.act, pid = actBtn.dataset.pid || this.selectedId;
            if (act === 'vis') {
                const p = this.recipe.parts.find(x => x.id === pid);
                if (p) { p.visible = !p.visible; this._commit(); this._renderRightColumn(); this._queueRebuild(); }
            } else if (act === 'dup') {
                this.selectedId = pid; this._duplicateSelected();
            } else if (act === 'del') {
                this.selectedId = pid; this._deleteSelected();
            } else if (act === 'clear-all') {
                this._clearAllParts();
            } else if (act === 'center-x') {
                const p = this._selectedPart();
                if (p) {
                    const dx = -p.pos[0];
                    p.pos[0] = 0;
                    this._shiftDescendants(p.id, dx, 0, 0);
                    this._commit(); this._renderRightColumn(); this._queueRebuild();
                }
            } else if (act === 'ground-part') {
                const p = this._selectedPart(), b = p && this._result?.partBounds?.[p.id];
                if (p && b) {
                    const nextY = Number((p.pos[1] - b.min[1]).toFixed(3));
                    const dy = nextY - p.pos[1];
                    p.pos[1] = nextY;
                    this._shiftDescendants(p.id, 0, dy, 0);
                    this._commit(); this._renderRightColumn(); this._queueRebuild();
                }
            } else if (act === 'scale-half' || act === 'scale-up' || act === 'scale-down') {
                const p = this._selectedPart();
                if (p) {
                    const k = act === 'scale-half' ? 0.5 : act === 'scale-up' ? 1.25 : 0.8;
                    p.scale = p.scale.map(v => Math.max(0.05, Math.min(16, Number((v * k).toFixed(3)))));
                    this._commit(); this._renderRightColumn(); this._queueRebuild();
                }
            } else if (act === 'reset-rot') {
                const p = this._selectedPart();
                if (p) {
                    const oldRot = p.rot.slice();
                    p.rot = [0, 0, 0];
                    this._rotateDescendants(p.id, p.pos, oldRot, p.rot);
                    this._commit(); this._renderRightColumn(); this._queueRebuild();
                }
            } else if (act === 'pick-tex') {
                this._pickCustomTextureFile('customTex');
            } else if (act === 'pick-proj-tex') {
                this._pickProjectTexture('customTex');
            } else if (act === 'pick-norm') {
                this._pickCustomTextureFile('customNormal');
            } else if (act === 'clear-norm') {
                const p = this._selectedPart();
                if (p) { p.customNormal = null; this._commit(); this._renderRightColumn(); this._queueRebuild(); }
            }
            return;
        }
        const row = e.target.closest('.rr-asm-partrow');
        if (row && row.dataset.pid) {
            this.selectedId = row.dataset.pid;
            this._renderRightColumn();
            this._syncGizmoBar();
            this._syncGizmo();
            this._draw();
        }
    }

    _onInspectorInput(e, committed) {
        const el = e.target, prop = el.dataset && el.dataset.prop;
        if (!prop) return;
        const p = this._selectedPart();
        if (!p) return;

        if (prop === 'name') {
            const typed = el.value.slice(0, 48);
            if (typed !== this._partName(p)) p.name = typed;
            const rowName = this.root.querySelector(`.rr-asm-partrow[data-pid="${CSS.escape(p.id)}"] .rr-asm-partname`);
            if (rowName) rowName.textContent = this._partName(p);
            if (committed) this._commit();
            return;
        }
        if (prop === 'lockScale') {
            this.lockScale = !!el.checked;
            return;
        }
        if (prop === 'mirrorX') {
            p.mirrorX = !!el.checked;
            this._commit();
            this._renderRightColumn();
            this._syncGizmoBar();
            this._queueRebuild();
            return;
        }
        if (prop === 'parentId') {
            const targetId = el.value || '';
            const blocked = RRAssemblyModel.getDescendants(this.recipe.parts, p.id);
            blocked.add(p.id);
            p.parentId = targetId && !blocked.has(targetId) ? targetId : '';
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            return;
        }
        if (prop === 'attachBone') {
            p.attachBone = el.value;
            this._commit();
            this._queueRebuild();
            return;
        }
        if (prop === 'motion') {
            p.motion = el.value;
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            return;
        }
        if (prop === 'rootMotion') {
            this.recipe.rootMotion = !!el.checked;
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            return;
        }
        if (prop === 'material') {
            p.material = el.value;
            if (p.material === 'glass' && p.opacity > 0.85) p.opacity = 0.52;
            if (p.material === 'glow' && p.emissive < 0.5) p.emissive = 1.8;
            if (p.material === 'screen' && p.emissive < 0.5) p.emissive = 1.4;
            if (p.material === 'chrome') { p.roughness = 0.16; p.metalness = 0.94; }
            if (p.material === 'rubber' || p.material === 'stone') { p.roughness = 0.88; p.metalness = 0.04; }
            if (p.material === 'wood') { p.roughness = 0.72; p.metalness = 0.03; }
            this._commit();
            this._renderRightColumn();
            this._queueRebuild();
            return;
        }
        if (prop === 'color' || prop === 'trim') {
            p[prop] = el.value;
            this._refreshMaterialPreviews(p);
            const liveOk = this._applyLiveMaterial(p, prop);
            if (committed) {
                if (this._colorTimer) { clearTimeout(this._colorTimer); this._colorTimer = 0; }
                this._commit();
                this._renderRightColumn();
                if (!liveOk) this._queueRebuild();
            } else if (!liveOk) {
                if (this._colorTimer) clearTimeout(this._colorTimer);
                this._colorTimer = setTimeout(() => { this._colorTimer = 0; this._queueRebuild(); }, 80);
            }
            return;
        }

        const val = Number(el.value);
        if (!Number.isFinite(val)) return;
        let isTransform = false;
        let affectedIds = null;
        if (prop.includes('.')) {
            const [arr, idxStr] = prop.split('.');
            const idx = Number(idxStr);
            isTransform = arr === 'pos' || arr === 'rot' || arr === 'scale';
            if (arr === 'scale' && this.lockScale) {
                const prev = Math.max(0.05, p.scale[idx] || 1);
                const ratio = Math.max(0.05, val) / prev;
                p.scale = p.scale.map((sv, j) => j === idx ? Math.max(0.05, Math.min(16, val)) : Math.max(0.05, Math.min(16, Number((sv * ratio).toFixed(3)))));
                this._syncLiveNumbers(p);
            } else if (arr === 'pos') {
                const delta = val - p.pos[idx];
                p.pos[idx] = val;
                if (Math.abs(delta) > 1e-6) {
                    const d = [0, 0, 0]; d[idx] = delta;
                    this._shiftDescendants(p.id, d[0], d[1], d[2]);
                    affectedIds = [p.id, ...RRAssemblyModel.getDescendants(this.recipe.parts, p.id)];
                }
            } else if (arr === 'rot') {
                const oldRot = p.rot.slice();
                p.rot[idx] = val;
                if (Math.abs(val - oldRot[idx]) > 1e-6) {
                    this._rotateDescendants(p.id, p.pos, oldRot, p.rot);
                    affectedIds = [p.id, ...RRAssemblyModel.getDescendants(this.recipe.parts, p.id)];
                }
            } else {
                p[arr][idx] = val;
            }
        } else {
            p[prop] = val;
        }
        // Keep paired range & number input in sync without rebuilding DOM
        const field = el.closest('.rr-asm-field');
        if (field) {
            field.querySelectorAll(`[data-prop="${prop}"]`).forEach(other => {
                if (other !== el) other.value = other.type === 'number' ? val.toFixed(Number(other.step) >= 1 ? 0 : 2) : val;
            });
        }
        if (committed) {
            this._commit();
            this._queueRebuild();
            return;
        }
        // Sub-millisecond GPU fast paths while dragging transform or material sliders!
        if (isTransform && this._applyLiveTransform(affectedIds || [p.id])) return;
        if (['roughness', 'metalness', 'opacity', 'emissive'].includes(prop) && this._applyLiveMaterial(p, prop)) return;
        this._queueRebuild();
    }

    // ── Part Manipulation Actions ───────────────────────────────────────────
    _addBlock(blockId, overrides) {
        const sel = this._selectedPart();
        const spec = RRAssemblyBlocks.BLOCK_MAP.get(blockId);
        // Place neatly near selected part (or centered on floor) so user immediately sees it
        const defY = spec ? (spec.defScale[1] || 1) * 0.5 : 0.5;
        const pos = overrides?.pos || (sel ? [Number((sel.pos[0] + 0.35).toFixed(2)), Number(Math.max(defY, sel.pos[1]).toFixed(2)), Number(sel.pos[2].toFixed(2))] : [0, defY, 0]);
        const part = RRAssemblyModel.newPart(blockId, Object.assign({ pos }, overrides || {}));
        this.recipe.parts.push(part);
        this.selectedId = part.id;
        this._commit();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._queueRebuild();
    }

    _duplicateSelected() {
        const sel = this._selectedPart();
        if (!sel) return;
        const copy = RRAssemblyModel.normalizePart(JSON.parse(JSON.stringify(sel)));
        copy.id = RRAssemblyModel.newPart(sel.block).id;
        copy.name = (sel.name + ' Copy').slice(0, 48);
        copy.pos = [Number((sel.pos[0] + 0.35).toFixed(2)), sel.pos[1], Number((sel.pos[2] + 0.25).toFixed(2))];
        this.recipe.parts.push(copy);
        this.selectedId = copy.id;
        this._commit();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._queueRebuild();
    }

    _shiftDescendants(parentId, dx, dy, dz) {
        const desc = RRAssemblyModel.getDescendants(this.recipe.parts, parentId);
        if (!desc.size) return;
        for (const ch of this.recipe.parts) {
            if (!desc.has(ch.id)) continue;
            ch.pos = [
                Math.max(-20, Math.min(20, Math.round((ch.pos[0] + dx) * 1000) / 1000)),
                Math.max(-10, Math.min(30, Math.round((ch.pos[1] + dy) * 1000) / 1000)),
                Math.max(-20, Math.min(20, Math.round((ch.pos[2] + dz) * 1000) / 1000))
            ];
        }
    }

    _rotateDescendants(parentId, pivot, oldRot, newRot) {
        const desc = RRAssemblyModel.getDescendants(this.recipe.parts, parentId);
        if (!desc.size) return;
        for (const ch of this.recipe.parts) {
            if (!desc.has(ch.id)) continue;
            const res = RRAssemblyModel.rotatePointAndEuler(ch.pos, ch.rot, pivot, oldRot, newRot);
            ch.pos = [
                Math.max(-20, Math.min(20, res.pos[0])),
                Math.max(-10, Math.min(30, res.pos[1])),
                Math.max(-20, Math.min(20, res.pos[2]))
            ];
            ch.rot = res.rot;
        }
    }

    _deleteSelected() {
        const idx = this.recipe.parts.findIndex(p => p.id === this.selectedId);
        if (idx < 0) return;
        const removed = this.recipe.parts[idx];
        const promoteTo = removed.parentId || '';
        for (const p of this.recipe.parts) {
            if (p.parentId === removed.id) p.parentId = promoteTo;
        }
        this.recipe.parts.splice(idx, 1);
        this.selectedId = this.recipe.parts[Math.max(0, idx - 1)]?.id || this.recipe.parts[0]?.id || null;
        this._commit();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._queueRebuild();
    }

    async _clearAllParts() {
        if (!this.recipe.parts.length) return;
        if (this.recipe.parts.length > 1 && !await RRDialog.confirm(this._t('Remove all parts from the canvas?'), { title: this._t('Clear Canvas'), ok: this._t('Clear'), danger: true })) return;
        this.recipe.parts = [];
        this.activeTemplateId = 'blank';
        this.selectedId = null;
        this._syncTemplateButton();
        this._commit();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._queueRebuild();
    }

    _toggleMirrorSelected() {
        const p = this._selectedPart();
        if (!p) return;
        p.mirrorX = !p.mirrorX;
        this._commit();
        this._renderRightColumn();
        this._syncGizmoBar();
        this._queueRebuild();
    }

    _bindShortcuts() {
        if (this._keyHandler) document.removeEventListener('keydown', this._keyHandler, true);
        this._keyHandler = e => {
            if (!this.root || !document.body.contains(this.root) || this.root.offsetParent === null) return;
            if (this._closeModal || this._closeGallery) return;
            const target = e.target;
            const tag = (target && target.tagName || '').toLowerCase();
            const type = (target && target.type || '').toLowerCase();
            const isTextInput = tag === 'textarea'
                || (target && target.isContentEditable)
                || (tag === 'input' && !['range', 'checkbox', 'radio', 'button', 'submit', 'color'].includes(type));
            const mod = e.ctrlKey || e.metaKey;
            const k = (e.key || '').toLowerCase();
            if (mod && !isTextInput) {
                if (k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); this._history(-1); return; }
                if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); this._history(1); return; }
                if (k === 'd') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); this._duplicateSelected(); return; }
            }
            if (isTextInput || tag === 'select') return;
            if (!mod) {
                if (e.key === 'Escape') {
                    if (this.selectedId || this.gizmoMode !== 'none') {
                        this.selectedId = null;
                        this._renderRightColumn();
                        this._syncGizmoBar();
                        this._syncGizmo();
                        this._draw();
                    }
                    return;
                }
                if (k === 'w') { this.gizmoMode = this.gizmoMode === 'move' ? 'none' : 'move'; this._syncGizmoBar(); this._syncGizmo(); this._draw(); }
                else if (k === 'e') { this.gizmoMode = this.gizmoMode === 'turn' ? 'none' : 'turn'; this._syncGizmoBar(); this._syncGizmo(); this._draw(); }
                else if (k === 'r') { this.gizmoMode = this.gizmoMode === 'size' ? 'none' : 'size'; this._syncGizmoBar(); this._syncGizmo(); this._draw(); }
                else if (k === 't') { this.gizmoMode = this.gizmoMode === 'all' ? 'none' : 'all'; this._syncGizmoBar(); this._syncGizmo(); this._draw(); }
                else if (k === 'm') { this._toggleMirrorSelected(); }
                else if (k === 'f') { this._frameView(true); }
                else if ((e.key === 'Delete' || e.key === 'Backspace') && tag !== 'input' && tag !== 'button') { e.preventDefault(); this._deleteSelected(); }
            }
        };
        document.addEventListener('keydown', this._keyHandler, true);
    }

    // ── Three.js 3D Viewport + Gizmo + Raycast Selection ────────────────────
    _startViewport() {
        const canvas = this.root?.querySelector('.rr-c3d-canvas');
        if (!canvas || typeof THREE === 'undefined') return;
        const host = canvas.parentElement;
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
        const maxDpr = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ? 1 : 1.5;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.08;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = true;

        const scene = new THREE.Scene();
        let envTarget = null;
        if (THREE.PMREMGenerator) {
            const pmrem = new THREE.PMREMGenerator(renderer);
            if (THREE.RoomEnvironment) {
                envTarget = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04);
            } else {
                // Built-in procedural studio light-box so metallic PBR materials reflect crisp highlights everywhere!
                const studio = new THREE.Scene();
                studio.background = new THREE.Color(0x283244);
                const addPanel = (col, pos, rot, size) => {
                    const m = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
                    m.position.set(pos[0], pos[1], pos[2]);
                    m.rotation.set(rot[0], rot[1], rot[2]);
                    studio.add(m);
                };
                addPanel(0xfffaf0, [0, 8, 0], [Math.PI / 2, 0, 0], [12, 12]);     // warm overhead softbox
                addPanel(0xdcecff, [8, 3, 5], [0, -Math.PI / 2.6, 0], [9, 6]);   // key side softbox
                addPanel(0x88b4e8, [-8, 2, -4], [0, Math.PI / 2.4, 0], [9, 6]);  // cool fill panel
                addPanel(0xffe0b2, [0, 2, -9], [0, 0, 0], [8, 4]);               // warm rim bounce
                addPanel(0x303a48, [0, -6, 0], [-Math.PI / 2, 0, 0], [16, 16]);  // neutral floor bounce
                envTarget = pmrem.fromScene(studio, 0.05);
            }
            scene.environment = envTarget.texture;
            pmrem.dispose();
        }

        const key = new THREE.DirectionalLight(0xfff8ee, 2.3);
        key.position.set(5, 9, 6);
        key.castShadow = true;
        key.shadow.mapSize.set(512, 512);
        key.shadow.camera.near = 1; key.shadow.camera.far = 30;
        key.shadow.camera.left = -8; key.shadow.camera.right = 8;
        key.shadow.camera.top = 8; key.shadow.camera.bottom = -8;
        key.shadow.bias = -0.0005;
        const fill = new THREE.DirectionalLight(0x9bc4f0, 0.95);
        fill.position.set(-6, 4, -5);
        const rim = new THREE.DirectionalLight(0xd9e8ff, 0.7);
        rim.position.set(0, 5, -8);
        scene.add(key, fill, rim, new THREE.HemisphereLight(0xdbe8ff, 0x262d38, 0.65));

        const floor = new THREE.Mesh(
            new THREE.CircleGeometry(14, 48).rotateX(-Math.PI / 2),
            new THREE.MeshStandardMaterial({ color: 0x1e2530, roughness: 0.92, metalness: 0.08 })
        );
        floor.position.y = -0.004;
        floor.receiveShadow = true;
        scene.add(floor);

        const blob = new THREE.Mesh(
            new THREE.PlaneGeometry(3, 3).rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false })
        );
        blob.position.y = -0.002;
        scene.add(blob);

        const wall = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), new THREE.MeshBasicMaterial({ visible: false }));
        wall.visible = false;
        scene.add(wall);

        // Overlay group (assigned to view.wall2 so RRPropSpriteSheet auto-hides it during sprite/picture export!)
        const overlayGroup = new THREE.Group();
        const grid = new THREE.GridHelper(12, 24, 0x3b4d66, 0x283344);
        grid.position.y = 0.001;
        overlayGroup.add(grid);

        const selBox = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
            new THREE.LineBasicMaterial({ color: 0x57d8ff, transparent: true, opacity: 0.85, depthTest: false })
        );
        selBox.renderOrder = 6;
        selBox.visible = false;
        overlayGroup.add(selBox);
        scene.add(overlayGroup);

        const group = new THREE.Group();
        scene.add(group);

        const gizmoOpts = { minLength: 0.65, maxLength: 3.6, scale: 0.48, pad: 0.35 };
        const gizmo = window.RRShapeGizmo3D ? RRShapeGizmo3D.create(THREE, overlayGroup, 1.4, gizmoOpts) : null;

        const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 160);
        const view = {
            renderer, scene, camera, group, key, floor, blob, wall, wall2: overlayGroup,
            grid, selBox, gizmo, envTarget,
            meshes: [], partMeshes: new Map(), restXform: new Map(),
            bones: [], rootBones: [], mixer: null, actions: new Map(), action: null,
            plan: 'assembly', height: 1.6, bodyHeight: 1.6, groundOffset: 0,
            textures: new Map(),
            yaw: 0.65, pitch: 0.42, distance: 6.4,
            target: new THREE.Vector3(0, 0.85, 0),
            loop: 0, frame: 0, dirty: true,
            resizeToHost: null, resizeNow: null
        };
        this._view = view;

        const resizeToHost = () => {
            if (!this._view || !host) return;
            const w = Math.max(160, host.clientWidth || 640);
            const h = Math.max(160, host.clientHeight || 480);
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            this._draw();
        };
        view.resizeToHost = resizeToHost;
        view.resizeNow = resizeToHost;
        view.resize = new ResizeObserver(resizeToHost);
        view.resize.observe(host);
        resizeToHost();

        this._bindPointer(canvas);
        this._rebuild(true);
        this._schedulePartThumbs();
    }

    _bindPointer(canvas) {
        let mode = null; // 'orbit' | 'pan' | 'gizmo'
        let sx = 0, sy = 0, moved = false;
        let startYaw = 0, startPitch = 0, startTarget = null;
        let heldGizmo = null, origPart = null;

        const snapVal = v => (this.snap > 0 ? Math.round(v / this.snap) * this.snap : Math.round(v * 1000) / 1000);

        canvas.addEventListener('pointerdown', e => {
            const view = this._view;
            if (!view) return;
            const rect = canvas.getBoundingClientRect();
            sx = e.clientX; sy = e.clientY; moved = false;

            // Left-click: first test 3D gizmo handle grab on selected part!
            if (e.button === 0 && !e.shiftKey && !e.altKey && view.gizmo) {
                const shape = this._gizmoShape();
                if (shape) {
                    const grab = RRShapeGizmo3D.grab(view.gizmo, view.camera, rect, e.clientX, e.clientY, this.gizmoMode, shape);
                    if (grab) {
                        if (this._animPlaying) this._stopAnim(false);
                        mode = 'gizmo';
                        heldGizmo = grab;
                        const p = this._selectedPart();
                        const desc = p ? RRAssemblyModel.getDescendants(this.recipe.parts, p.id) : new Set();
                        const children = [];
                        for (const ch of this.recipe.parts) {
                            if (desc.has(ch.id)) children.push({ ref: ch, pos: ch.pos.slice(), rot: ch.rot.slice() });
                        }
                        origPart = p ? { pos: p.pos.slice(), rot: p.rot.slice(), scale: p.scale.slice(), children } : null;
                        canvas.setPointerCapture(e.pointerId);
                        canvas.style.cursor = 'grabbing';
                        return;
                    }
                }
            }

            mode = (e.button === 1 || e.shiftKey || e.button === 2) ? 'pan' : 'orbit';
            startYaw = view.yaw;
            startPitch = view.pitch;
            startTarget = view.target.clone();
            canvas.setPointerCapture(e.pointerId);
        });

        let hoverX = 0, hoverY = 0;
        canvas.addEventListener('pointermove', e => {
            const view = this._view;
            if (!view) return;

            if (!mode) {
                if (view.gizmo) {
                    hoverX = e.clientX; hoverY = e.clientY;
                    if (!this._hoverRaf) {
                        this._hoverRaf = requestAnimationFrame(() => {
                            this._hoverRaf = 0;
                            const v = this._view;
                            if (!v || !v.gizmo || mode) return;
                            const shape = this._gizmoShape();
                            const r = canvas.getBoundingClientRect();
                            const over = shape && RRShapeGizmo3D.over(v.gizmo, v.camera, r, hoverX, hoverY, this.gizmoMode, shape);
                            canvas.style.cursor = over ? 'pointer' : 'grab';
                        });
                    }
                }
                return;
            }

            const rect = canvas.getBoundingClientRect();
            const dx = e.clientX - sx, dy = e.clientY - sy;
            if (Math.hypot(dx, dy) > 3) moved = true;

            if (mode === 'gizmo' && heldGizmo && origPart) {
                const p = this._selectedPart();
                if (!p) return;
                if (heldGizmo.mode === 'move') {
                    const d = heldGizmo.travel(e.clientX, e.clientY);
                    if (d !== null) {
                        const idx = heldGizmo.axis === 'x' ? 0 : heldGizmo.axis === 'y' ? 1 : 2;
                        const nextPos = Math.max(-20, Math.min(20, snapVal(origPart.pos[idx] + d)));
                        const delta = nextPos - origPart.pos[idx];
                        p.pos[idx] = nextPos;
                        for (const ch of origPart.children || []) {
                            ch.ref.pos[idx] = Math.max(-20, Math.min(30, Math.round((ch.pos[idx] + delta) * 1000) / 1000));
                        }
                    }
                } else if (heldGizmo.mode === 'size') {
                    const d = heldGizmo.travel(e.clientX, e.clientY);
                    if (d !== null) {
                        const idx = heldGizmo.axis === 'u' ? 0 : heldGizmo.axis === 'y' ? 1 : 2;
                        const nextVal = Math.max(0.05, Math.min(16, snapVal(origPart.scale[idx] + d * 2)));
                        if (this.lockScale) {
                            const ratio = nextVal / Math.max(0.05, origPart.scale[idx]);
                            p.scale = origPart.scale.map(sv => Math.max(0.05, Math.min(16, snapVal(sv * ratio))));
                        } else {
                            p.scale[idx] = nextVal;
                        }
                    }
                } else if (heldGizmo.mode === 'turn') {
                    const deg = RRShapeGizmo3D.turn(view.gizmo, heldGizmo, view.camera, rect, e.clientX, e.clientY);
                    if (deg !== null) {
                        const normDeg = deg > 180 ? deg - 360 : deg;
                        if (heldGizmo.axis === 'yaw') p.rot[1] = -normDeg;
                        else if (heldGizmo.axis === 'pitch') p.rot[0] = normDeg;
                        else if (heldGizmo.axis === 'roll') p.rot[2] = normDeg;
                        for (const ch of origPart.children || []) {
                            const res = RRAssemblyModel.rotatePointAndEuler(ch.pos, ch.rot, origPart.pos, origPart.rot, p.rot);
                            ch.ref.pos = [Math.max(-20, Math.min(20, res.pos[0])), Math.max(-10, Math.min(30, res.pos[1])), Math.max(-20, Math.min(20, res.pos[2]))];
                            ch.ref.rot = res.rot;
                        }
                    }
                }
                const ids = [p.id];
                for (const ch of origPart.children || []) ids.push(ch.ref.id);
                this._pendingLivePart = p;
                if (!this._applyLiveTransform(ids)) this._queueRebuild();
                return;
            }

            if (mode === 'orbit') {
                view.yaw = startYaw - dx * 0.009;
                view.pitch = Math.max(-1.25, Math.min(1.42, startPitch + dy * 0.008));
                this._requestDraw();
            } else if (mode === 'pan') {
                const scale = view.distance * 0.0018;
                const right = new THREE.Vector3().setFromMatrixColumn(view.camera.matrix, 0);
                const up = new THREE.Vector3().setFromMatrixColumn(view.camera.matrix, 1);
                view.target.copy(startTarget).addScaledVector(right, -dx * scale).addScaledVector(up, dy * scale);
                this._requestDraw();
            }
        });

        const endDrag = e => {
            const view = this._view;
            if (!view || !mode) return;
            if (mode === 'gizmo') {
                if (view.gizmo) RRShapeGizmo3D.release(view.gizmo);
                this._commit();
                this._renderRightColumn();
                if (moved) this._queueRebuild();
                else this._requestDraw();
            } else if (mode === 'orbit' && !moved && e && e.button === 0) {
                // Click-to-select part directly in 3D viewport!
                const rect = canvas.getBoundingClientRect();
                const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
                const ray = new THREE.Raycaster();
                ray.setFromCamera(ndc, view.camera);
                const hits = ray.intersectObjects(view.meshes, false);
                if (hits.length && hits[0].object.userData.partId) {
                    this.selectedId = hits[0].object.userData.partId;
                    this._renderRightColumn();
                    this._syncGizmoBar();
                    this._syncGizmo();
                    this._draw();
                } else if (this.selectedId !== null) {
                    // Clicking empty space in the viewport deselects for a clean unobstructed view
                    this.selectedId = null;
                    this._renderRightColumn();
                    this._syncGizmoBar();
                    this._syncGizmo();
                    this._draw();
                }
            }
            mode = null; heldGizmo = null; origPart = null;
            canvas.style.cursor = 'grab';
        };
        canvas.addEventListener('pointerup', endDrag);
        canvas.addEventListener('pointercancel', endDrag);
        canvas.addEventListener('lostpointercapture', endDrag);
        canvas.addEventListener('contextmenu', e => e.preventDefault());
        canvas.addEventListener('wheel', e => {
            const view = this._view;
            if (!view) return;
            e.preventDefault();
            const factor = Math.exp(Math.sign(e.deltaY) * 0.12);
            view.distance = Math.max(0.8, Math.min(45, view.distance * factor));
            this._requestDraw();
        }, { passive: false });
    }

    _syncLiveNumbers(p) {
        if (!this.root || !p) return;
        const set = (prop, v) => {
            this.root.querySelectorAll(`[data-prop="${prop}"]`).forEach(el => {
                el.value = el.type === 'number' ? Number(v).toFixed(Number(el.step) >= 1 ? 0 : 2) : v;
            });
        };
        set('pos.0', p.pos[0]); set('pos.1', p.pos[1]); set('pos.2', p.pos[2]);
        set('rot.0', p.rot[0]); set('rot.1', p.rot[1]); set('rot.2', p.rot[2]);
        set('scale.0', p.scale[0]); set('scale.1', p.scale[1]); set('scale.2', p.scale[2]);
    }

    /** Compute ShapeGizmo3D descriptor (`corners`, `size`, `angle`, `tilt`, `roll`) for the selected part. */
    _gizmoShape() {
        if (this.gizmoMode === 'none' || this._animPlaying) return null;
        const p = this._selectedPart();
        if (!p || !p.visible) return null;
        const b = this._liveBounds.get(p.id) || this._result?.partBounds?.[p.id];
        const min = b ? b.min : [p.pos[0] - p.scale[0] * 0.5, p.pos[1] - p.scale[1] * 0.5, p.pos[2] - p.scale[2] * 0.5];
        const max = b ? b.max : [p.pos[0] + p.scale[0] * 0.5, p.pos[1] + p.scale[1] * 0.5, p.pos[2] + p.scale[2] * 0.5];
        const corners = [];
        for (let u = 0; u <= 1; u++) for (let y = 0; y <= 1; y++) for (let v = 0; v <= 1; v++) {
            corners.push([u ? max[0] : min[0], y ? max[1] : min[1], v ? max[2] : min[2]]);
        }
        return {
            corners,
            size: [Math.max(0.15, max[0] - min[0]), Math.max(0.15, max[1] - min[1]), Math.max(0.15, max[2] - min[2])],
            angle: p.rot[1] || 0,
            tilt: p.rot[0] || 0,
            roll: p.rot[2] || 0
        };
    }

    /** Compose part TRS matrix matching RRAssemblyModel.eulerMatrix (YXZ order). */
    _partMat4(pos, rot, scale) {
        const d2r = Math.PI / 180;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((rot[0] || 0) * d2r, (rot[1] || 0) * d2r, (rot[2] || 0) * d2r, 'YXZ'));
        return new THREE.Matrix4().compose(
            new THREE.Vector3(pos[0] || 0, pos[1] || 0, pos[2] || 0),
            q,
            new THREE.Vector3(Math.max(0.001, scale[0] || 1), Math.max(0.001, scale[1] || 1), Math.max(0.001, scale[2] || 1))
        );
    }

    /** Zero-rebuild GPU fast path for live gizmo drags and Pos/Rot/Scale slider scrubs. */
    _applyLiveTransform(partIds) {
        const view = this._view;
        if (!view || !view.partMeshes || !view.restXform || this._animPlaying) return false;
        const byId = new Map(this.recipe.parts.map(x => [x.id, x]));
        const mirMat = new THREE.Matrix4().makeScale(-1, 1, 1);
        const tmpV = new THREE.Vector3();
        let touched = false;
        for (const pid of partIds) {
            const p = byId.get(pid);
            const rest = view.restXform.get(pid);
            const meshes = view.partMeshes.get(pid);
            if (!p || !rest || !meshes || !meshes.length) return false;
            const nowM = this._partMat4(p.pos, p.rot, p.scale);
            const deltaM = nowM.multiply(rest.inv);
            let mirDeltaM = null;
            for (const mesh of meshes) {
                mesh.matrixAutoUpdate = false;
                if (mesh.isSkinnedMesh) {
                    mesh.bindMode = THREE.DetachedBindMode || 'detached';
                    mesh.bindMatrix.identity();
                    mesh.bindMatrixInverse.identity();
                }
                if (mesh.userData.partSide === -1) {
                    if (!mirDeltaM) mirDeltaM = mirMat.clone().multiply(deltaM).multiply(mirMat);
                    mesh.matrix.copy(mirDeltaM);
                } else {
                    mesh.matrix.copy(deltaM);
                }
                mesh.matrixWorldNeedsUpdate = true;
            }
            if (rest.bounds) {
                const rMin = rest.bounds.min, rMax = rest.bounds.max;
                let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
                for (let u = 0; u <= 1; u++) for (let y = 0; y <= 1; y++) for (let v = 0; v <= 1; v++) {
                    tmpV.set(u ? rMax[0] : rMin[0], y ? rMax[1] : rMin[1], v ? rMax[2] : rMin[2]).applyMatrix4(deltaM);
                    if (tmpV.x < x0) x0 = tmpV.x; if (tmpV.x > x1) x1 = tmpV.x;
                    if (tmpV.y < y0) y0 = tmpV.y; if (tmpV.y > y1) y1 = tmpV.y;
                    if (tmpV.z < z0) z0 = tmpV.z; if (tmpV.z > z1) z1 = tmpV.z;
                }
                this._liveBounds.set(pid, { min: [x0, y0, z0], max: [x1, y1, z1] });
            }
            touched = true;
        }
        if (touched) {
            this._markShadowsDirty();
            this._syncGizmo();
            this._requestDraw();
        }
        return touched;
    }

    /** Zero-rebuild GPU fast path for live Roughness / Metalness / Opacity / Glow / Color slider scrubs. */
    _applyLiveMaterial(p, prop) {
        const view = this._view;
        if (!view || !view.partMeshes) return false;
        const meshes = view.partMeshes.get(p.id);
        if (!meshes || !meshes.length) return false;
        const isProcedural = ['titanium', 'hex', 'aircraft', 'camo', 'brick', 'industrial', 'concrete', 'rubber', 'wood', 'stone', 'screen'].includes(p.material);
        if (prop === 'color' && isProcedural) return false;
        if (prop === 'trim' && isProcedural) {
            // Update trim-slot meshes live right away, but let debounced rebuild refresh procedural main map
            for (const mesh of meshes) {
                if (mesh.userData.slot === 'trim' && mesh.material && !mesh.material.map) {
                    mesh.material.color.set(p.trim);
                }
            }
            this._requestDraw();
            return false;
        }
        for (const mesh of meshes) {
            const mat = mesh.material;
            if (!mat) continue;
            const slot = mesh.userData.slot || 'main';
            if (prop === 'roughness' && slot === 'main' && !mat.roughnessMap) {
                mat.roughness = p.roughness;
            } else if (prop === 'metalness' && slot === 'main' && !mat.metalnessMap) {
                mat.metalness = p.metalness;
            } else if (prop === 'opacity' && (slot === 'main' || slot === 'glass')) {
                const op = slot === 'glass' ? Math.min(0.72, p.opacity) : (p.material === 'glass' ? Math.min(0.88, p.opacity) : p.opacity);
                const wasTrans = mat.transparent;
                mat.opacity = op;
                mat.transparent = op < 1;
                mat.depthWrite = op >= 1;
                mat.side = op < 1 || slot === 'glass' ? THREE.DoubleSide : THREE.FrontSide;
                mesh.castShadow = op >= 1;
                if (wasTrans !== mat.transparent) mat.needsUpdate = true;
            } else if (prop === 'emissive' && (slot === 'main' || slot === 'glow')) {
                if (p.emissive > 0.01 || slot === 'glow' || p.material === 'glow' || p.material === 'screen') {
                    if (slot === 'main' && p.material === 'custom' && mat.map) {
                        mat.emissive.set(0xffffff);
                        if (mat.emissiveMap !== mat.map) { mat.emissiveMap = mat.map; mat.needsUpdate = true; }
                    } else if (slot === 'main' && p.material !== 'screen') {
                        mat.emissive.set(p.color);
                    }
                    mat.emissiveIntensity = slot === 'glow' ? Math.max(1.05, p.emissive || 1.35) : Math.max(0, p.emissive);
                } else {
                    mat.emissive.set(0x000000);
                    mat.emissiveIntensity = 0;
                    if (slot === 'main' && p.material === 'custom' && mat.emissiveMap) { mat.emissiveMap = null; mat.needsUpdate = true; }
                }
            } else if (prop === 'color' && (slot === 'main' || slot === 'glass' || (slot === 'glow' && p.material === 'glow'))) {
                if (!mat.map && !mat.vertexColors) mat.color.set(p.color);
                if ((p.material === 'glow' || p.emissive > 0.01) && !(p.material === 'custom' && mat.emissiveMap)) mat.emissive.set(p.color);
            } else if (prop === 'trim' && slot === 'trim') {
                if (!mat.map) mat.color.set(p.trim);
            }
        }
        if (prop === 'opacity') this._markShadowsDirty();
        this._requestDraw();
        return true;
    }

    _markShadowsDirty() {
        if (this._view && this._view.renderer && this._view.renderer.shadowMap) {
            this._view.renderer.shadowMap.needsUpdate = true;
        }
    }

    _requestDraw() {
        if (this._drawRaf || !this._view) return;
        this._drawRaf = requestAnimationFrame(() => {
            this._drawRaf = 0;
            if (this._pendingLivePart) {
                const lp = this._pendingLivePart;
                this._pendingLivePart = null;
                this._syncLiveNumbers(lp);
            }
            this._draw();
        });
    }

    _syncGizmo() {
        const view = this._view;
        if (!view) return;
        const shape = this._gizmoShape();
        if (view.gizmo) {
            if (shape) {
                const reach = Math.max(...shape.size, 0.5);
                const gizmoOpts = { minLength: 0.65, maxLength: 3.6, scale: 0.48, pad: 0.35 };
                if (!RRShapeGizmo3D.fits(view.gizmo, reach, gizmoOpts)) {
                    RRShapeGizmo3D.dispose(view.gizmo);
                    view.gizmo = RRShapeGizmo3D.create(THREE, view.wall2, reach, gizmoOpts);
                }
            }
            RRShapeGizmo3D.sync(view.gizmo, shape, this.gizmoMode);
        }
        if (view.selBox) {
            if (shape) {
                const c0 = shape.corners[0], c7 = shape.corners[7];
                view.selBox.position.set((c0[0] + c7[0]) * 0.5, (c0[1] + c7[1]) * 0.5, (c0[2] + c7[2]) * 0.5);
                view.selBox.scale.set(shape.size[0] + 0.03, shape.size[1] + 0.03, shape.size[2] + 0.03);
                view.selBox.visible = true;
            } else {
                view.selBox.visible = false;
            }
        }
    }

    // ── Geometry Build & Texture Sync ───────────────────────────────────────
    _queueRebuild() {
        if (this._pending) return;
        this._pending = requestAnimationFrame(() => {
            this._pending = 0;
            this._rebuild(false);
        });
    }

    _settle() {
        if (this._pending) { cancelAnimationFrame(this._pending); this._pending = 0; this._rebuild(false); }
    }

    _clearModel() {
        this._stopAnim(false);
        const view = this._view;
        if (!view) return;
        if (view.mixer) {
            view.mixer.stopAllAction();
            view.mixer.uncacheRoot(view.group);
            view.mixer = null;
        }
        if (view.actions) view.actions.clear();
        view.action = null;
        for (const m of view.meshes) {
            view.group.remove(m);
            m.geometry?.dispose?.();
            m.material?.dispose?.();
        }
        if (view.rootBones) {
            for (const b of view.rootBones) view.group.remove(b);
            view.rootBones = [];
        }
        if (view.partMeshes) view.partMeshes.clear();
        if (view.restXform) view.restXform.clear();
        this._liveBounds.clear();
        view.bones = [];
        view.meshes = [];
    }

    _resetRestBones() {
        const view = this._view;
        if (!view) return;
        if (view.mixer) view.mixer.stopAllAction();
        view.action = null;
        for (const b of view.bones || []) {
            if (b.userData && b.userData.rest) {
                b.position.copy(b.userData.rest.p);
                if (b.userData.rest.q) b.quaternion.copy(b.userData.rest.q);
                else b.quaternion.identity();
                if (b.userData.rest.s) b.scale.copy(b.userData.rest.s);
            }
        }
        view.group.position.set(0, 0, 0);
        view.group.rotation.set(0, 0, 0);
        view.group.updateMatrixWorld(true);
    }

    _stopAnim(rebuildStatic) {
        if (this._animRaf) { cancelAnimationFrame(this._animRaf); this._animRaf = 0; }
        this._animMixer = null;
        this._animPlaying = false;
        this._resetRestBones();
        this._syncAnimBar();
        this._syncGizmo();
        if (rebuildStatic && this._view) this._rebuild(false);
        else if (this._view) this._draw();
    }

    _syncAnimBar() {
        const bar = this.root?.querySelector('.rr-asm-animbar');
        if (!bar) return;
        const clips = this._result?.clips || [];
        bar.hidden = !clips.length;
        if (!clips.length) return;
        const btn = bar.querySelector('.rr-asm-anim-play');
        if (btn) {
            btn.textContent = this._animPlaying ? '■' : '▶';
            btn.classList.toggle('is-active', this._animPlaying);
        }
        const sel = bar.querySelector('.rr-asm-anim-sel');
        if (sel) {
            const cur = this._animPlaying ? this._animClip : '';
            const poseLabel = name => {
                const pose = RRAssemblyModel.ASSEMBLY_POSES.find(p => p.name === name);
                return !pose ? name : this._t(pose.id === 'attack' ? 'Attack¦motion' : pose.label);
            };
            const opts = `<option value="">${this._t('Bind Pose')}</option>`
                + clips.map(c => `<option value="${rrEscapeHtml(c.name)}"${cur === c.name ? ' selected' : ''}>${rrEscapeHtml(poseLabel(c.name))}</option>`).join('');
            if (sel._lastOpts !== opts) { sel.innerHTML = opts; sel._lastOpts = opts; }
            sel.value = cur;
        }
    }

    _buildThreeSkeleton(result) {
        const bones = result.bones || [];
        const usedNames = new Set();
        const tBones = bones.map((b, i) => {
            const tb = new THREE.Bone();
            let nm = String(b.name || `rr_b_${i}`).replace(/[.[\]:/\\]/g, '_');
            if (!nm || usedNames.has(nm)) nm = `${nm || 'rr_b'}_${i}`;
            usedNames.add(nm);
            tb.name = nm;
            const t = b.localTranslation || (b.parent >= 0 ? [b.head[0] - bones[b.parent].head[0], b.head[1] - bones[b.parent].head[1], b.head[2] - bones[b.parent].head[2]] : b.head);
            tb.position.set(t[0], t[1], t[2]);
            if (b.localRotation) tb.quaternion.set(b.localRotation[0], b.localRotation[1], b.localRotation[2], b.localRotation[3]);
            if (b.localScale) tb.scale.set(b.localScale[0], b.localScale[1], b.localScale[2]);
            tb.userData.rest = { p: tb.position.clone(), q: tb.quaternion.clone(), s: tb.scale.clone() };
            return tb;
        });
        const roots = [];
        bones.forEach((b, i) => {
            if (b.parent >= 0 && tBones[b.parent]) tBones[b.parent].add(tBones[i]);
            else roots.push(tBones[i]);
        });
        const inverses = bones.map(b => {
            const m = new THREE.Matrix4();
            if (b.ibm && b.ibm.length === 16) m.fromArray(b.ibm);
            else m.makeTranslation(-b.head[0], -b.head[1], -b.head[2]);
            return m;
        });
        return { tBones, roots, skeleton: new THREE.Skeleton(tBones, inverses) };
    }

    _clipToThree(clipDef, tBones) {
        if (!clipDef || !tBones || !tBones.length) return null;
        const tracks = [];
        for (const tr of clipDef.tracks || []) {
            if (!tr.times || !tr.times.length || !tBones[tr.bone]) continue;
            const prop = tr.path === 'translation' ? 'position' : tr.path === 'scale' ? 'scale' : 'quaternion';
            const target = `${tBones[tr.bone].name}.${prop}`;
            if (tr.path === 'rotation') tracks.push(new THREE.QuaternionKeyframeTrack(target, tr.times, tr.values));
            else tracks.push(new THREE.VectorKeyframeTrack(target, tr.times, tr.values));
        }
        return tracks.length ? new THREE.AnimationClip(clipDef.name, -1, tracks) : null;
    }

    _poseAction(id) {
        const view = this._view;
        const clips = this._result?.clips || [];
        if (!view || !view.mixer || !clips.length) return null;
        const key = String(id || '').toLowerCase();
        if (view.actions.has(key)) return view.actions.get(key).action;
        const def = clips.find(c => String(c.name || '').toLowerCase() === key);
        if (!def) return null;
        const clip = this._clipToThree(def, view.bones);
        if (!clip) return null;
        const action = view.mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        view.actions.set(key, { action, meta: { name: def.name } });
        return action;
    }

    _startAnimLoop(clipDef) {
        const view = this._view;
        if (!view || !view.mixer || !clipDef) return;
        if (this._animRaf) { cancelAnimationFrame(this._animRaf); this._animRaf = 0; }
        this._resetRestBones();
        const action = this._poseAction(clipDef.name);
        if (!action) return;
        action.reset();
        action.play();
        view.action = action;
        this._syncGizmo();
        this._animMixer = view.mixer;
        this._animLastT = performance.now();
        const tick = now => {
            if (!this._animPlaying || !this._view || !this._view.mixer || this._sheetExporting) return;
            const dt = Math.min(0.05, Math.max(0, (now - this._animLastT) / 1000));
            this._animLastT = now;
            this._view.mixer.update(dt);
            this._markShadowsDirty();
            this._draw();
            this._animRaf = requestAnimationFrame(tick);
        };
        this._animRaf = requestAnimationFrame(tick);
    }

    _texture(name, tex, isColor) {
        const view = this._view;
        const token = tex.b64 || tex.data;
        const kept = view.textures.get(name);
        if (kept && kept.data === token) return kept.texture;
        if (kept) kept.texture.dispose();
        let t;
        if (tex.b64) {
            t = new THREE.Texture();
            t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.flipY = false;
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.generateMipmaps = true;
            t.minFilter = THREE.LinearMipmapLinearFilter;
            t.magFilter = THREE.LinearFilter;
            t.anisotropy = 4;
            const img = new Image();
            img.onload = () => {
                t.image = img;
                t.needsUpdate = true;
                this._draw();
            };
            img.src = `data:${tex.mime || 'image/png'};base64,${tex.b64}`;
        } else {
            t = new THREE.DataTexture(tex.data, tex.width, tex.height, THREE.RGBAFormat);
            t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.flipY = false;
            if (tex.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.generateMipmaps = true;
            t.minFilter = THREE.LinearMipmapLinearFilter;
            t.magFilter = THREE.LinearFilter;
            t.anisotropy = 4;
            t.needsUpdate = true;
        }
        view.textures.set(name, { data: token, texture: t });
        return t;
    }

    _material(part, result) {
        const tex = part.texture && result.textures[part.texture];
        const m = new (part.clearcoat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)({
            color: tex || part.colors ? 0xffffff : new THREE.Color(part.color || '#bbbbbb'),
            map: tex ? this._texture(part.texture, tex, true) : null,
            vertexColors: !!part.colors,
            roughness: part.roughness ?? 0.5,
            metalness: part.metalness ?? 0.3,
            opacity: part.opacity ?? 1,
            transparent: (part.opacity ?? 1) < 1 || !!part.blend,
            alphaTest: part.cutout ? (part.alphaCutoff ?? 0.5) : 0,
            depthWrite: (part.opacity ?? 1) >= 1 && !part.blend,
            side: part.doubleSided ? THREE.DoubleSide : THREE.FrontSide
        });
        if (part.clearcoat) { m.clearcoat = part.clearcoat; m.clearcoatRoughness = part.clearcoatRoughness ?? 0; }
        const normal = part.normalTexture && result.textures[part.normalTexture];
        if (normal) {
            m.normalMap = this._texture(part.normalTexture, normal, false);
            m.normalScale = new THREE.Vector2(part.normalScale ?? 0.7, part.normalScale ?? 0.7);
        }
        const surf = part.metallicRoughnessTexture && result.textures[part.metallicRoughnessTexture];
        if (surf) m.roughnessMap = m.metalnessMap = this._texture(part.metallicRoughnessTexture, surf, false);
        if (part.emissive) {
            m.emissive = new THREE.Color(part.emissive);
            m.emissiveIntensity = part.emissiveIntensity ?? 1.4;
        }
        if (part.emissive && part.emissiveTexture && result.textures[part.emissiveTexture]) {
            m.emissiveMap = this._texture(part.emissiveTexture, result.textures[part.emissiveTexture], true);
        }
        return m;
    }

    _rebuild(reframe) {
        const view = this._view;
        if (!view) return;
        if (this._sheetExporting) { this._rebuildOwed = true; return; }
        this._rebuildOwed = false;
        const wasPlaying = this._animPlaying;
        const result = RRAssemblyModel.build(this.recipe, this.cache, { textureSize: 256, ground: false, splitMirror: true });
        this._result = result;
        const activeClip = wasPlaying && this._animClip ? (result.clips || []).find(c => c.name === this._animClip) : null;
        this._clearModel();
        this._animPlaying = !!activeClip;

        // Evict stale GPU textures no longer referenced by this assembly to keep VRAM flat
        for (const [k, entry] of view.textures) {
            if (!result.textures[k]) {
                entry.texture.dispose();
                view.textures.delete(k);
            }
        }

        let skBundle = null;
        if (result.bones && result.bones.length && result.parts.length) {
            skBundle = this._buildThreeSkeleton(result);
            view.bones = skBundle.tBones;
            view.rootBones = skBundle.roots;
            for (const rb of skBundle.roots) view.group.add(rb);
            view.group.updateMatrixWorld(true);
            view.mixer = new THREE.AnimationMixer(view.group);
        }
        view.plan = 'assembly';
        view.height = result.height || 1.6;
        view.bodyHeight = result.height || 1.6;
        let minY = Infinity;
        for (const part of result.parts) {
            for (let i = 1; i < part.positions.length; i += 3) if (part.positions[i] < minY) minY = part.positions[i];
        }
        view.groundOffset = Number.isFinite(minY) ? -minY : 0;

        // Snapshot rest inverse transform + rest bounds per part for zero-rebuild GPU live drags!
        for (const rp of this.recipe.parts) {
            if (!rp.visible) continue;
            const m0 = this._partMat4(rp.pos, rp.rot, rp.scale);
            view.restXform.set(rp.id, { inv: m0.invert(), bounds: result.partBounds?.[rp.id] || null });
        }

        for (const part of result.parts) {
            const g = new THREE.BufferGeometry();
            const posArr = part.positions instanceof Float32Array ? part.positions : Float32Array.from(part.positions);
            const normArr = part.normals instanceof Float32Array ? part.normals : Float32Array.from(part.normals);
            const idxArr = part.index instanceof Uint32Array ? part.index : Uint32Array.from(part.index);
            g.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
            g.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
            if (part.uvs) g.setAttribute('uv', new THREE.BufferAttribute(part.uvs instanceof Float32Array ? part.uvs : Float32Array.from(part.uvs), 2));
            if (part.colors) g.setAttribute('color', new THREE.BufferAttribute(part.colors instanceof Float32Array ? part.colors : Float32Array.from(part.colors), 3));
            g.setIndex(new THREE.BufferAttribute(idxArr, 1));
            let mesh;
            if (skBundle && part.joints && part.weights) {
                g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(part.joints instanceof Uint16Array ? part.joints : Uint16Array.from(part.joints), 4));
                g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(part.weights instanceof Float32Array ? part.weights : Float32Array.from(part.weights), 4));
                mesh = new THREE.SkinnedMesh(g, this._material(part, result));
                mesh.bind(skBundle.skeleton);
            } else {
                mesh = new THREE.Mesh(g, this._material(part, result));
            }
            mesh.userData.partId = part.partId;
            mesh.userData.partSide = part.partSide || 1;
            mesh.userData.slot = part.slot || 'main';
            mesh.frustumCulled = false;
            mesh.castShadow = (part.opacity ?? 1) >= 1;
            mesh.receiveShadow = true;
            view.group.add(mesh);
            view.meshes.push(mesh);
            let list = view.partMeshes.get(part.partId);
            if (!list) { list = []; view.partMeshes.set(part.partId, list); }
            list.push(mesh);
        }
        this._markShadowsDirty();

        const ro = this.root?.querySelector('.rr-asm-readout');
        const triText = Math.round(result.triangles).toLocaleString();
        if (ro) {
            const boneChip = result.bones.length > 1
                ? `<span class="rr-asm-ro-sep"></span><span class="rr-asm-ro-item"><strong>${result.bones.length}</strong> ${rrEscapeHtml(this._t('bones'))}</span>`
                : '';
            ro.innerHTML = `<span class="rr-asm-ro-item"><strong>${this.recipe.parts.length}</strong> ${rrEscapeHtml(this._t('parts'))}</span><span class="rr-asm-ro-sep"></span><span class="rr-asm-ro-item"><strong>${triText}</strong> ${rrEscapeHtml(this._t('triangles'))}</span>${boneChip}`;
        }
        const meta = this.root?.querySelector('.rr-asm-card .lit-section-meta');
        if (meta) meta.textContent = `${this.recipe.parts.length} · ${triText} ${this._t('triangles')}`;

        // Keep Auto bone readout live when dragging parts over a rigged character
        const sel = this._selectedPart();
        const boundEl = this.root?.querySelector('.rr-asm-bound-note strong');
        if (boundEl && sel && !sel.parentId && result.resolvedBones && result.resolvedBones[sel.id]) {
            const bi = result.resolvedBones[sel.id];
            boundEl.textContent = sel.mirrorX && bi.mirrorBoneName !== bi.boneName ? `${bi.boneName} ⇄ ${bi.mirrorBoneName}` : bi.boneName;
        }

        this._syncAnimBar();
        if (reframe) this._frameView(false);
        this._syncGizmo();
        if (activeClip) this._startAnimLoop(activeClip);
        else this._draw();
    }

    _shownBox() {
        const box = new THREE.Box3();
        if (this._view) {
            this._view.group.updateMatrixWorld(true);
            for (const m of this._view.meshes) box.expandByObject(m);
        }
        if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 1, 1));
        return box;
    }

    _frameView(onlySelected) {
        const view = this._view;
        if (!view) return;
        let box;
        const p = onlySelected ? this._selectedPart() : null;
        const b = p && this._result?.partBounds?.[p.id];
        if (b) {
            box = new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));
        } else {
            box = this._shownBox();
        }
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const radius = Math.max(0.6, size.length() * 0.5);
        view.target.copy(center);
        view.distance = Math.max(2.2, radius * 2.45);
        this._draw();
    }

    // RRPropSpriteSheet & RRCharacterSpriteSheet compatibility hooks
    _pose() {
        if (!this._view) return;
        this._view.group.rotation.set(0, 0, 0);
        this._view.group.position.set(0, 0, 0);
        this._view.group.updateMatrixWorld(true);
    }

    _plant() {
        if (!this._view) return;
        this._view.group.position.set(0, this._view.groundOffset || 0, 0);
        this._view.group.updateMatrixWorld(true);
    }

    _syncPose() {
        const view = this._view;
        if (!view) return;
        this._resetRestBones();
        if (this._animPlaying && this._animClip) {
            const activeClip = (this._result?.clips || []).find(c => c.name === this._animClip);
            if (activeClip) { this._startAnimLoop(activeClip); return; }
        }
        this._draw();
    }

    _tick() { this._draw(); }

    _draw() {
        const view = this._view;
        if (!view) return;
        const cosP = Math.cos(view.pitch), sinP = Math.sin(view.pitch);
        view.camera.position.set(
            view.target.x + Math.sin(view.yaw) * cosP * view.distance,
            view.target.y + sinP * view.distance,
            view.target.z + Math.cos(view.yaw) * cosP * view.distance
        );
        view.camera.lookAt(view.target);
        view.renderer.render(view.scene, view.camera);
    }

    // ── Persistent Disk Cache + Real PBR 3D Thumbnails for Parts & Templates ──
    _thumbCacheInfo() {
        if (AssemblyBuilder._thumbCacheInfoValue !== undefined) return AssemblyBuilder._thumbCacheInfoValue;
        try {
            if (typeof require !== 'function') { AssemblyBuilder._thumbCacheInfoValue = null; return null; }
            const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
            const base = (typeof nw !== 'undefined' && nw.App?.dataPath)
                ? nw.App.dataPath
                : path.join(os.homedir(), '.config', 'rpg-reactor');
            const rootDir = path.join(base, 'assembly-thumbs');
            const hash = crypto.createHash('sha1');
            hash.update('pbr-112-v2|');
            if (typeof RRAssemblyBlocks !== 'undefined') {
                for (const b of RRAssemblyBlocks.BLOCKS) {
                    const sc = b.defScale || [1, 1, 1];
                    hash.update(`${b.id}:${b.defMat || ''}:${b.defColor || ''}:${sc[0]},${sc[1]},${sc[2]}|`);
                }
                for (const t of RRAssemblyBlocks.TEMPLATES) {
                    hash.update(`tpl:${t.id}:${(t.parts || []).length}|`);
                }
            }
            // Include Assembly*.js source mtimes/sizes when running from disk so geometry/material updates auto-invalidate cache
            try {
                const startDir = (typeof nw !== 'undefined' && nw.App?.startPath) || process.cwd();
                const asmDir = path.join(startDir, 'src', 'forge', 'Assembly3D');
                if (fs.existsSync(asmDir)) {
                    for (const f of fs.readdirSync(asmDir).sort()) {
                        if (!f.endsWith('.js') || f === 'AssemblyBuilder.js') continue;
                        const st = fs.statSync(path.join(asmDir, f));
                        hash.update(`${f}:${st.size}:${Math.floor(st.mtimeMs)}|`);
                    }
                }
            } catch (_) {}
            const ver = 'v2-' + hash.digest('hex').slice(0, 12);
            const dir = path.join(rootDir, ver);
            AssemblyBuilder._thumbCacheInfoValue = { rootDir, dir, ver };
            return AssemblyBuilder._thumbCacheInfoValue;
        } catch (_) {
            AssemblyBuilder._thumbCacheInfoValue = null;
            return null;
        }
    }

    _thumbFileToUrl(file) {
        if (typeof RRAssetFiles !== 'undefined' && typeof RRAssetFiles.toUrl === 'function') {
            return RRAssetFiles.toUrl(file);
        }
        return 'file:///' + String(file).replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(s => encodeURIComponent(s).replace(/%3A/gi, ':')).join('/');
    }

    _preloadThumbCache() {
        if (AssemblyBuilder._thumbCacheLoaded) return;
        const info = this._thumbCacheInfo();
        if (!info) return;
        AssemblyBuilder._thumbCacheLoaded = true;
        try {
            const fs = require('fs'), path = require('path');
            if (!fs.existsSync(info.dir)) {
                // Prune older version folders asynchronously when cache version changes
                fs.promises.readdir(info.rootDir, { withFileTypes: true }).then(entries => {
                    for (const e of entries) {
                        if (e.isDirectory() && e.name !== info.ver && /^v\d+-/.test(e.name)) {
                            fs.promises.rm(path.join(info.rootDir, e.name), { recursive: true, force: true }).catch(() => {});
                        }
                    }
                }).catch(() => {});
                return;
            }
            const files = fs.readdirSync(info.dir);
            const present = new Set(files);
            for (const b of RRAssemblyBlocks.BLOCKS) {
                const name = b.id + '.png';
                if (!this._partThumbs.has(b.id) && present.has(name)) {
                    this._partThumbs.set(b.id, this._thumbFileToUrl(path.join(info.dir, name)));
                }
            }
            for (const t of RRAssemblyBlocks.TEMPLATES) {
                if (t.id === 'blank') continue;
                const name = 'tpl_' + t.id + '.png';
                if (!this._tplThumbs.has(t.id) && present.has(name)) {
                    this._tplThumbs.set(t.id, this._thumbFileToUrl(path.join(info.dir, name)));
                }
            }
        } catch (err) {
            console.warn('[AssemblyBuilder] thumb cache preload skipped:', err);
        }
    }

    _saveThumbToDisk(filename, dataUrl) {
        const info = this._thumbCacheInfo();
        if (!info || !dataUrl || !dataUrl.startsWith('data:image/png;base64,')) return;
        try {
            const fs = require('fs'), path = require('path');
            const target = path.join(info.dir, filename);
            const tmp = target + '.' + process.pid + '.tmp';
            const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
            fs.promises.mkdir(info.dir, { recursive: true })
                .then(() => fs.promises.writeFile(tmp, buf))
                .then(() => fs.promises.rename(tmp, target))
                .catch(() => { fs.promises.unlink(tmp).catch(() => {}); });
        } catch (_) {}
    }

    _makeThumbStudio(w, h) {
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
        } catch (_) { return null; }
        renderer.setSize(w, h, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.14;
        let envTex = null, envTarget = null;
        if (THREE.PMREMGenerator) {
            const pmrem = new THREE.PMREMGenerator(renderer);
            const studio = new THREE.Scene();
            studio.background = new THREE.Color(0x283244);
            const addP = (col, pos, rot, sz) => {
                const m = new THREE.Mesh(new THREE.PlaneGeometry(sz[0], sz[1]), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
                m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); studio.add(m);
            };
            addP(0xfffaf0, [0, 8, 0], [Math.PI / 2, 0, 0], [12, 12]);
            addP(0xdcecff, [8, 3, 5], [0, -Math.PI / 2.6, 0], [9, 6]);
            addP(0x88b4e8, [-8, 2, -4], [0, Math.PI / 2.4, 0], [9, 6]);
            addP(0xffe0b2, [0, 2, -9], [0, 0, 0], [8, 4]);
            addP(0x303a48, [0, -6, 0], [-Math.PI / 2, 0, 0], [16, 16]);
            envTarget = pmrem.fromScene(studio, 0.05);
            envTex = envTarget.texture;
            pmrem.dispose();
        }
        const scene = new THREE.Scene();
        if (envTex) scene.environment = envTex;
        scene.add(new THREE.HemisphereLight(0xdceaff, 0x26303d, 0.92));
        const key = new THREE.DirectionalLight(0xfff5e6, 2.15); key.position.set(4, 7, 5); scene.add(key);
        const fill = new THREE.DirectionalLight(0x86c4ff, 0.95); fill.position.set(-5, 3, -3); scene.add(fill);
        return { canvas, renderer, scene, envTarget, w, h, textures: new Map(), modelCache: {} };
    }

    _disposeThumbStage(stage) {
        if (!stage) return;
        try {
            if (stage.textures) { stage.textures.forEach(t => t.dispose()); stage.textures.clear(); }
            if (stage.envTarget) stage.envTarget.dispose();
            stage.renderer.dispose();
            stage.renderer.forceContextLoss?.();
        } catch (_) {}
    }

    _stopThumbStage() {
        if (this._thumbTimer) { (this._thumbTimerWin || window).clearTimeout(this._thumbTimer); this._thumbTimer = 0; this._thumbTimerWin = null; }
        this._thumbQueue = [];
        if (this._thumbStage) {
            this._disposeThumbStage(this._thumbStage);
            this._thumbStage = null;
        }
    }

    _stopTplThumbStage() {
        if (this._tplThumbTimer) { (this._tplThumbTimerWin || window).clearTimeout(this._tplThumbTimer); this._tplThumbTimer = 0; this._tplThumbTimerWin = null; }
        if (this._tplThumbStage) {
            this._disposeThumbStage(this._tplThumbStage);
            this._tplThumbStage = null;
        }
    }

    _renderModelToStage(stage, res, yaw, pitch, zoom) {
        const group = new THREE.Group();
        const getT = (k, isC) => {
            if (!k || !res.textures[k]) return null;
            const ck = k + (isC ? '_c' : '_n');
            if (!stage.textures.has(ck)) {
                const src = res.textures[k];
                const t = new THREE.DataTexture(src.data, src.width, src.height, THREE.RGBAFormat);
                t.colorSpace = isC ? THREE.SRGBColorSpace : THREE.NoColorSpace;
                t.flipY = false;
                if (src.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
                t.generateMipmaps = true;
                t.needsUpdate = true;
                stage.textures.set(ck, t);
            }
            return stage.textures.get(ck);
        };
        for (const part of res.parts) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
            g.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
            g.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
            g.setIndex(new THREE.BufferAttribute(part.index, 1));
            const map = getT(part.texture, true);
            const mat = new THREE.MeshStandardMaterial({
                color: map ? 0xffffff : new THREE.Color(part.color || '#888888'),
                map,
                normalMap: getT(part.normalTexture, false),
                roughnessMap: getT(part.metallicRoughnessTexture, false),
                metalnessMap: getT(part.metallicRoughnessTexture, false),
                roughness: part.roughness ?? 0.5,
                metalness: part.metalness ?? 0.3,
                transparent: (part.opacity ?? 1) < 1,
                opacity: part.opacity ?? 1,
                side: part.doubleSided ? THREE.DoubleSide : THREE.FrontSide
            });
            if (part.emissive) {
                mat.emissive = new THREE.Color(part.emissive);
                mat.emissiveMap = getT(part.emissiveTexture, true);
                mat.emissiveIntensity = part.emissiveIntensity ?? 1.2;
            }
            group.add(new THREE.Mesh(g, mat));
        }
        stage.scene.add(group);
        const box = new THREE.Box3().setFromObject(group);
        const ctr = box.getCenter(new THREE.Vector3());
        const sizeVec = box.getSize(new THREE.Vector3());
        const rad = Math.max(0.25, sizeVec.length() * 0.5);
        const cam = new THREE.PerspectiveCamera(34, stage.w / stage.h, Math.max(0.02, rad * 0.02), Math.max(40, rad * 20));
        const dist = rad * zoom;
        cam.position.set(
            ctr.x + Math.sin(yaw) * Math.cos(pitch) * dist,
            ctr.y + Math.sin(pitch) * dist,
            ctr.z + Math.cos(yaw) * Math.cos(pitch) * dist
        );
        cam.lookAt(ctr);
        stage.renderer.render(stage.scene, cam);
        const url = stage.canvas.toDataURL('image/png');
        stage.scene.remove(group);
        group.traverse(c => { c.geometry?.dispose?.(); c.material?.dispose?.(); });
        return url;
    }

    // ── Live Miniature 3D PBR Thumbnails for Parts Palette (Disk-Cached) ─────
    _schedulePartThumbs() {
        if (typeof THREE === 'undefined' || !this._view) return;
        this._preloadThumbCache();
        this._stopThumbStage();
        // Prioritize expanded/visible categories first so on-screen parts appear immediately on cold cache
        const missing = RRAssemblyBlocks.BLOCKS.filter(b => !this._partThumbs.has(b.id));
        if (!missing.length) return;
        missing.sort((a, b) => (this.folded[a.cat] ? 1 : 0) - (this.folded[b.cat] ? 1 : 0));
        this._thumbQueue = missing.map(b => b.id);

        const stage = this._makeThumbStudio(112, 112);
        if (!stage) return;
        this._thumbStage = stage;

        const step = () => {
            this._thumbTimer = 0;
            this._thumbTimerWin = null;
            if (!this._view || !this.root || this._thumbStage !== stage) {
                this._disposeThumbStage(stage);
                if (this._thumbStage === stage) this._thumbStage = null;
                return;
            }
            // Schedule on the active host window (foreground Forge popup when detached!) so Chromium never
            // throttles background-window setTimeout to 1000ms/tick while the Forge covers the main Editor!
            const hostWin = this.root.ownerDocument?.defaultView || window;
            const until = performance.now() + 28;
            do {
                const id = this._thumbQueue.shift();
                const spec = RRAssemblyBlocks.BLOCK_MAP.get(id);
                if (!spec) continue;
                try {
                    const rec = RRAssemblyModel.normalize({
                        parts: [{
                            id: 'p1',
                            block: id,
                            color: spec.defColor || '#7892ad',
                            mat: spec.defMat || 'metal',
                            scale: Array.isArray(spec.defScale) ? spec.defScale.slice() : [1, 1, 1]
                        }]
                    });
                    const res = RRAssemblyModel.build(rec, stage.modelCache, { textureSize: 64, ground: false });
                    const url = this._renderModelToStage(stage, res, 0.66, 0.38, 2.22);
                    this._partThumbs.set(id, url);
                    this._saveThumbToDisk(id + '.png', url);

                    const escId = CSS.escape(id);
                    const btn = this.root.querySelector(`.rr-asm-ptile[data-block="${escId}"]`);
                    if (btn) {
                        const ico = btn.querySelector('.rr-asm-ptile-ico');
                        if (ico) ico.outerHTML = `<img class="rr-asm-ptile-img" src="${url}" alt="">`;
                    }
                    this.root.querySelectorAll(`.rr-asm-partico[data-row-block="${escId}"]`).forEach(el => {
                        if (!el.querySelector('img')) el.innerHTML = `<img class="rr-asm-partico-img" src="${url}" alt="">`;
                    });
                } catch (err) {
                    console.warn(`[AssemblyBuilder] part thumb failed for ${id}:`, err);
                }
            } while (this._thumbQueue.length && performance.now() < until);
            if (this._thumbQueue.length) {
                this._thumbTimerWin = hostWin;
                this._thumbTimer = hostWin.setTimeout(step, 4);
            } else {
                this._disposeThumbStage(stage);
                if (this._thumbStage === stage) this._thumbStage = null;
            }
        };
        const initWin = this.root?.ownerDocument?.defaultView || window;
        this._thumbTimerWin = initWin;
        this._thumbTimer = initWin.setTimeout(step, 16);
    }

    // ── Visual Template Picker with 3D Studio Previews (Disk-Cached) ─────────
    _blankTemplateThumb() {
        if (this._tplThumbs.has('blank')) return this._tplThumbs.get('blank');
        const c = document.createElement('canvas'); c.width = 152; c.height = 96;
        const ctx = c.getContext('2d');
        const g = ctx.createRadialGradient(76, 44, 6, 76, 48, 86);
        g.addColorStop(0, '#253142'); g.addColorStop(1, '#11161f');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 152, 96);
        // Crisp isometric 3D floor grid + subtle plus reticle
        ctx.strokeStyle = 'rgba(110, 180, 240, 0.26)'; ctx.lineWidth = 1;
        for (let i = -3; i <= 3; i++) {
            ctx.beginPath(); ctx.moveTo(76 + i * 16 - 48, 54 + i * 8 + 24); ctx.lineTo(76 + i * 16 + 48, 54 + i * 8 - 24); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(76 + i * 16 - 48, 54 - i * 8 - 24); ctx.lineTo(76 + i * 16 + 48, 54 - i * 8 + 24); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(240, 180, 41, 0.85)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(76, 36); ctx.lineTo(76, 56); ctx.moveTo(66, 46); ctx.lineTo(86, 46); ctx.stroke();
        const url = c.toDataURL('image/png');
        this._tplThumbs.set('blank', url);
        return url;
    }

    _syncTemplateButton() {
        const btn = this.root?.querySelector('.rr-asm-tplpick-btn');
        if (!btn) return;
        const tpls = RRAssemblyBlocks.TEMPLATES;
        const cur = tpls.find(t => t.id === this.activeTemplateId) || tpls.find(t => t.id === 'blank') || tpls[0];
        const lbl = btn.querySelector('.rr-asm-tplpick-lbl');
        const img = btn.querySelector('.rr-asm-tplpick-mini');
        if (lbl && cur) lbl.textContent = this._t(cur.label);
        if (img && cur) img.src = this._tplThumbs.get(cur.id) || this._blankTemplateThumb();
    }

    _renderTemplateMenu() {
        const btn = this.root?.querySelector('.rr-asm-tplpick-btn');
        const menu = this.root?.querySelector('.rr-asm-tplmenu');
        if (!btn || !menu) return;
        btn.setAttribute('aria-expanded', String(!!this._tplMenuOpen));
        const arrow = btn.querySelector('.rr-asm-matpick-arrow');
        if (arrow) arrow.textContent = this._tplMenuOpen ? '▴' : '▾';
        menu.hidden = !this._tplMenuOpen;
        if (!this._tplMenuOpen) return;
        const sorted = RRAssemblyBlocks.TEMPLATES.slice().sort((a, b) => this._t(a.label).localeCompare(this._t(b.label)));
        menu.innerHTML = sorted.map(t => {
            const thumb = this._tplThumbs.get(t.id) || (t.id === 'blank' ? this._blankTemplateThumb() : '');
            const meta = t.parts.length ? `${t.parts.length} ${this._t('parts')}` : this._t('Empty');
            return `<button type="button" class="rr-asm-tplopt${this.activeTemplateId === t.id ? ' is-active' : ''}" data-tpl-id="${rrEscapeHtml(t.id)}">
                <div class="rr-asm-tplopt-imgwrap">${thumb ? `<img class="rr-asm-tplopt-img" data-tpl-thumb="${rrEscapeHtml(t.id)}" src="${thumb}" alt="">` : `<span class="rr-asm-tplopt-load" data-tpl-thumb="${rrEscapeHtml(t.id)}">…</span>`}</div>
                <div class="rr-asm-tplopt-info">
                    <span class="rr-asm-tplopt-name">${rrEscapeHtml(this._t(t.label))}</span>
                    <span class="rr-asm-tplopt-meta">${rrEscapeHtml(meta)}</span>
                </div>
            </button>`;
        }).join('');
    }

    _ensureTemplateThumbs() {
        if (typeof THREE === 'undefined') return;
        this._preloadThumbCache();
        const missing = RRAssemblyBlocks.TEMPLATES.filter(t => t.id !== 'blank' && !this._tplThumbs.has(t.id));
        if (!missing.length) return;
        this._stopTplThumbStage();
        const stage = this._makeThumbStudio(152, 96);
        if (!stage) return;
        this._tplThumbStage = stage;
        let idx = 0;
        const next = () => {
            this._tplThumbTimer = 0;
            this._tplThumbTimerWin = null;
            if (!this.root || this._tplThumbStage !== stage || idx >= missing.length) {
                this._disposeThumbStage(stage);
                if (this._tplThumbStage === stage) this._tplThumbStage = null;
                return;
            }
            const tpl = missing[idx++];
            try {
                const res = RRAssemblyModel.build(RRAssemblyModel.fromTemplate(tpl.id), stage.modelCache, { textureSize: 128, ground: true });
                const url = this._renderModelToStage(stage, res, 0.62, 0.30, 2.2);
                this._tplThumbs.set(tpl.id, url);
                this._saveThumbToDisk('tpl_' + tpl.id + '.png', url);
                const slot = this.root?.querySelector(`[data-tpl-thumb="${CSS.escape(tpl.id)}"]`);
                if (slot) {
                    if (slot.tagName === 'IMG') slot.src = url;
                    else slot.outerHTML = `<img class="rr-asm-tplopt-img" data-tpl-thumb="${rrEscapeHtml(tpl.id)}" src="${url}" alt="">`;
                }
                if (this.activeTemplateId === tpl.id) this._syncTemplateButton();
            } catch (err) {
                console.warn(`[AssemblyBuilder] template thumb failed for ${tpl.id}:`, err);
            }
            const hostWin = this.root?.ownerDocument?.defaultView || window;
            this._tplThumbTimerWin = hostWin;
            this._tplThumbTimer = hostWin.setTimeout(next, 4);
        };
        const initTplWin = this.root?.ownerDocument?.defaultView || window;
        this._tplThumbTimerWin = initTplWin;
        this._tplThumbTimer = initTplWin.setTimeout(next, 0);
    }

    _loadCharEyeSource() {
        if (this._charEyeSource !== undefined) return Promise.resolve(this._charEyeSource);
        return new Promise(resolve => {
            if (!window.RRHumanBody?.DATA_PATH) { this._charEyeSource = null; resolve(null); return; }
            const img = new Image();
            img.onload = () => {
                const size = 512, c = document.createElement('canvas');
                c.width = c.height = size;
                const g = c.getContext('2d');
                g.drawImage(img, 0, 0, size, size);
                this._charEyeSource = { width: size, height: size, data: new Uint8Array(g.getImageData(0, 0, size, size).data.buffer) };
                resolve(this._charEyeSource);
            };
            img.onerror = () => { this._charEyeSource = null; resolve(null); };
            img.src = RRHumanBody.DATA_PATH + '/eye-brown.png';
        });
    }

    /** List all Forge saved designs (root + groups) under a builder's designs folder. */
    _listSavedForgeDesigns(baseDir) {
        const fs = require('fs'), path = require('path');
        const out = [];
        if (!baseDir || !window.RRForgeDesigns || !fs.existsSync(baseDir)) return out;
        const collect = group => {
            for (const name of RRForgeDesigns.names(baseDir, group)) {
                const folder = RRForgeDesigns.dir(baseDir, group);
                const thumb = RRForgeDesigns.picture(path.join(folder, name + '.png'));
                out.push({ name, group, thumb, label: group ? `${group} / ${name}` : name });
            }
        };
        collect('');
        for (const g of RRForgeDesigns.groups(baseDir)) collect(g);
        return out;
    }

    // ── Modal: Import Existing GLB Model or Saved Forge Prop / Character ────
    _openImportGlbModal() {
        const host = this.root?.querySelector('.rr-asm-modal-host');
        if (!host) return;
        const fs = require('fs'), path = require('path');
        const project = this._project();
        const found = [];
        const walk = (dir, depth) => {
            if (depth > 4 || !fs.existsSync(dir)) return;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full, depth + 1);
                else if (/\.glb$/i.test(entry.name)) {
                    found.push({ name: entry.name.replace(/\.glb$/i, ''), rel: path.relative(project.path, full).replace(/\\/g, '/'), full });
                }
            }
        };
        if (project) walk(path.join(project.path, '3d'), 0);
        found.sort((a, b) => a.rel.localeCompare(b.rel));

        const propDesignsDir = project ? path.join(project.path, 'forge', 'prop_3d', 'props') : null;
        const charDesignsDir = project ? path.join(project.path, 'forge', 'character_3d', 'characters') : null;
        const savedProps = this._listSavedForgeDesigns(propDesignsDir);
        const savedChars = this._listSavedForgeDesigns(charDesignsDir);

        let activeTab = 'glb';
        let filterText = '';
        let busyMsg = '';

        const close = () => { host.hidden = true; host.innerHTML = ''; if (this._closeModal === close) this._closeModal = null; };
        this._closeModal = close;

        const importBytes = (bytes, label, sourcePath) => {
            try {
                const meshData = RRAssemblyModel.importGlbBytes(bytes);
                const osz = meshData.originalSize || [1, 1, 1];
                const maxD = Math.max(0.25, ...osz);
                const fit = maxD > 3 ? 2 / maxD : 1;
                const sc = Number((maxD * fit).toFixed(2));
                const minY = Number.isFinite(meshData.boundsMinY) ? meshData.boundsMinY : -(osz[1] / Math.max(1e-4, maxD)) * 0.5;
                const groundY = Number(Math.max(0, -minY * sc).toFixed(3));
                this._addBlock('glb', {
                    name: label.slice(0, 48),
                    material: 'smooth',
                    color: '#d4dce6',
                    scale: [sc, sc, sc],
                    pos: [0, groundY, 0],
                    sourcePath,
                    meshData
                });
                const sk = meshData.skeleton;
                if (sk && sk.bones && sk.bones.length) {
                    this._status(this._t('Imported rigged {name} ({bones} bones · {clips} clips).', { name: label, bones: sk.bones.length, clips: (sk.clips || []).length }), 'ok');
                } else {
                    this._status(this._t('Imported {name} ({tris} triangles).', { name: label, tris: Math.round(meshData.index.length / 3) }), 'ok');
                }
                close();
            } catch (err) {
                busyMsg = '';
                this._status(String(err && err.message || err), 'error');
                render();
            }
        };

        const importForgeDesign = async (kind, item) => {
            if (busyMsg || !item) return;
            busyMsg = this._t('Building {name}…', { name: item.name });
            render();
            // Let the UI paint the building indicator before synchronous mesh build
            await new Promise(r => setTimeout(r, 16));
            try {
                if (kind === 'prop') {
                    if (!window.RRPropModel) throw new Error('Prop builder is unavailable.');
                    const data = RRForgeDesigns.read(propDesignsDir, item.group, item.name);
                    const recipe = data.recipe || data;
                    const res = RRPropModel.build(recipe, {}, { textureSize: 512 });
                    const glb = await RRPropModel.toGlb(res, item.name, tex => this._png(tex));
                    importBytes(glb, item.name, `forge/prop_3d/props/${item.label}`);
                } else {
                    if (!window.RRCharacterModel || !window.RRHumanBody) throw new Error('Character builder is unavailable.');
                    const data = RRForgeDesigns.read(charDesignsDir, item.group, item.name);
                    const recipe = data.recipe || data;
                    if (!this._charPack) {
                        this._charPack = await RRHumanBody.loadPack();
                        if (typeof RRHumanBody.prepareAuthoring === 'function') await RRHumanBody.prepareAuthoring(this._charPack);
                    }
                    const eyeSource = await this._loadCharEyeSource();
                    if (window.RRCharacterOutfitTransfer && window.RRCharacterWardrobe) {
                        if (project) RRCharacterOutfitTransfer.registerProject(RRCharacterWardrobe, project.path);
                        const selected = [...new Set((recipe.outfit || []).map(it => RRCharacterWardrobe.BY_ID.get(it.id)?.transfer).filter(Boolean))];
                        if (selected.length) await RRCharacterOutfitTransfer.preload(selected);
                    }
                    const res = RRCharacterModel.build(this._charPack, recipe, {}, { quality: 'preview', eyeSource });
                    const glb = await RRCharacterModel.toGlb(res, item.name, tex => this._png(tex));
                    importBytes(glb, item.name, `forge/character_3d/characters/${item.label}`);
                }
            } catch (err) {
                console.error('[AssemblyBuilder] importForgeDesign', err);
                busyMsg = '';
                this._status(String(err && err.message || err), 'error');
                render();
            }
        };

        const render = () => {
            const q = filterText.trim().toLowerCase();
            let listHtml = '';
            if (activeTab === 'glb') {
                const rows = found.filter(f => !q || f.rel.toLowerCase().includes(q) || f.name.toLowerCase().includes(q));
                listHtml = `<div class="rr-asm-glblist rr-accent-scrollbar">${rows.map(f => {
                    const idx = found.indexOf(f);
                    return `<button class="rr-asm-glbrow" data-gidx="${idx}"${busyMsg ? ' disabled' : ''}>
                        <span class="rr-asm-glbname">${rrEscapeHtml(f.name)}</span>
                        <span class="rr-asm-glbrel">${rrEscapeHtml(f.rel)}</span>
                    </button>`;
                }).join('') || `<p class="rr-c3d-note">${this._t('No .glb models found in project 3d/ folder. Use Browse File… to pick any .glb model.')}</p>`}</div>`;
            } else {
                const src = activeTab === 'prop' ? savedProps : savedChars;
                const items = src.filter(d => !q || d.label.toLowerCase().includes(q));
                const emptyText = activeTab === 'prop'
                    ? this._t('No saved 3D prop designs yet. Use Save Design in the 3D Prop Builder to import custom props here.')
                    : this._t('No saved 3D character designs yet. Use Save Design in the 3D Character Builder to import characters here.');
                listHtml = `<div class="rr-asm-dgrid rr-accent-scrollbar">${items.map(d => {
                    const idx = src.indexOf(d);
                    return `<button class="rr-asm-dcard" data-dkind="${activeTab}" data-didx="${idx}"${busyMsg ? ' disabled' : ''}>
                        <div class="rr-asm-dcard-img">${d.thumb ? `<img src="${d.thumb}" alt="">` : '<span class="rr-c3d-nothumb">3D</span>'}</div>
                        <span class="rr-asm-dcard-name">${rrEscapeHtml(d.name)}</span>
                        ${d.group ? `<span class="rr-asm-dcard-grp">${rrEscapeHtml(d.group)}</span>` : ''}
                    </button>`;
                }).join('') || `<p class="rr-c3d-note" style="grid-column:1/-1">${emptyText}</p>`}</div>`;
            }

            host.innerHTML = `<div class="rr-asm-modal rr-asm-imp-modal">
                <div class="lit-section-header rr-asm-mhead">
                    <span class="r3d-sec-title">📦 ${this._t('Import 3D Model or Forge Design as Part')}</span>
                    <button class="rr-c3d-remove" data-mclose title="${this._t('Close')}">✕</button>
                </div>
                <div class="rr-asm-mtabs" role="tablist">
                    <button type="button" class="rr-asm-mtab${activeTab === 'glb' ? ' is-active' : ''}" data-mtab="glb">${this._t('3D Models (.glb)')} <span class="rr-asm-mtab-cnt">${found.length}</span></button>
                    <button type="button" class="rr-asm-mtab${activeTab === 'prop' ? ' is-active' : ''}" data-mtab="prop">${this._t('Saved 3D Props')} <span class="rr-asm-mtab-cnt">${savedProps.length}</span></button>
                    <button type="button" class="rr-asm-mtab${activeTab === 'character' ? ' is-active' : ''}" data-mtab="character">${this._t('Saved 3D Characters')} <span class="rr-asm-mtab-cnt">${savedChars.length}</span></button>
                </div>
                <div class="rr-asm-mbody rr-accent-scrollbar">
                    <div class="rr-asm-mtop">
                        <input type="search" class="rr-input rr-asm-glb-filter" value="${rrEscapeHtml(filterText)}" placeholder="${this._t('Filter…')}">
                        ${activeTab === 'glb' ? `<button class="rr-btn-chip rr-asm-glb-browse"${busyMsg ? ' disabled' : ''}>${this._t('Browse File…')}</button><input type="file" class="rr-asm-glb-file" accept=".glb" hidden>` : ''}
                    </div>
                    ${busyMsg ? `<div class="rr-asm-i3d-status">⏳ ${rrEscapeHtml(busyMsg)}</div>` : ''}
                    ${listHtml}
                </div>
                <div class="rr-asm-mfoot">
                    <button class="rr-btn-chip rr-asm-mbtn" data-mclose>${this._t('Close')}</button>
                </div>
            </div>`;
            host.hidden = false;

            host.querySelectorAll('[data-mclose]').forEach(b => { b.onclick = close; });
            host.querySelectorAll('[data-mtab]').forEach(b => {
                b.onclick = () => {
                    if (busyMsg) return;
                    activeTab = b.dataset.mtab;
                    render();
                };
            });
            const fInp = host.querySelector('.rr-asm-glb-filter');
            if (fInp) {
                fInp.oninput = e => {
                    filterText = e.target.value;
                    const pos = e.target.selectionStart;
                    render();
                    const nextInp = host.querySelector('.rr-asm-glb-filter');
                    if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
                };
            }
            const browse = host.querySelector('.rr-asm-glb-browse');
            const fPick = host.querySelector('.rr-asm-glb-file');
            if (browse && fPick) {
                browse.onclick = () => fPick.click();
                fPick.onchange = async e => {
                    const file = e.target.files && e.target.files[0];
                    if (!file) return;
                    const buf = new Uint8Array(await file.arrayBuffer());
                    importBytes(buf, file.name.replace(/\.glb$/i, ''), file.path || file.name);
                };
            }
            host.querySelectorAll('.rr-asm-glbrow').forEach(row => {
                row.onclick = () => {
                    const f = found[Number(row.dataset.gidx)];
                    if (f) importBytes(fs.readFileSync(f.full), f.name, f.rel);
                };
            });
            host.querySelectorAll('.rr-asm-dcard').forEach(card => {
                card.onclick = () => {
                    const kind = card.dataset.dkind;
                    const src = kind === 'prop' ? savedProps : savedChars;
                    importForgeDesign(kind, src[Number(card.dataset.didx)]);
                };
            });
        };
        render();
    }

    // ── Modal: Image → 3D Quick Sculpt (Relief / Extrude / Lathe) ──────────
    _openImageTo3DModal() {
        const host = this.root?.querySelector('.rr-asm-modal-host');
        if (!host) return;
        const st = this._img3dState;

        const render = () => {
            const canRun = !!st.rgba && !st.busy;
            host.innerHTML = `<div class="rr-asm-modal rr-asm-i3d-modal">
                <div class="lit-section-header rr-asm-mhead">
                    <span class="r3d-sec-title">✨ ${this._t('Image → 3D Part Generator')}</span>
                    <button class="rr-c3d-remove" data-mclose title="${this._t('Close')}">✕</button>
                </div>
                <div class="rr-asm-mbody rr-asm-i3d-body rr-accent-scrollbar">
                    <div class="rr-asm-i3d-drop" data-i3d-pick>
                        ${st.dataUrl
                            ? `<img class="rr-asm-i3d-preview" src="${st.previewUrl || st.dataUrl}" alt=""><span class="rr-asm-i3d-fname">${rrEscapeHtml(st.fileName)} (${st.w}×${st.h})${st.hasAlpha ? ` · ✓ ${this._t('Transparent cutout detected')}` : ''}</span>`
                            : `<div class="rr-asm-i3d-empty"><strong>${this._t('Drop an image here or click to choose PNG / JPG / WebP')}</strong><span>${this._t('Icons, logos, armor crests, potions, props, or single-object photos work great!')}</span></div>`}
                        <div class="rr-asm-i3d-pickbtns">
                            <button type="button" class="rr-btn-chip rr-asm-mbtn" data-i3d-browse>${this._t('Browse File…')}</button>
                            <button type="button" class="rr-btn-chip rr-asm-mbtn" data-i3d-projpic>${this._t('Project Picture…')}</button>
                        </div>
                    </div>

                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Sculpt Mode')}</span>
                        <select class="rr-select rr-asm-mat-sel" data-i3d-opt="mode">
                            <option value="relief"${st.mode === 'relief' ? ' selected' : ''}>${this._t('Inflated 3D Relief (Smooth Pillowed)')}</option>
                            <option value="extrude"${st.mode === 'extrude' ? ' selected' : ''}>${this._t('Extruded Cutout (Crisp Solid Slab)')}</option>
                            <option value="lathe"${st.mode === 'lathe' ? ' selected' : ''}>${this._t('360° Lathe Revolve (Round Objects)')}</option>
                        </select>
                    </div>
                    <div class="rr-asm-field">
                        <span class="rr-asm-flbl">${this._t('Thickness')}</span>
                        <input type="range" class="rr-asm-range" data-i3d-opt="depth" min="0.10" max="0.80" step="0.02" value="${st.depth}">
                        <span class="rr-asm-unit">${st.depth.toFixed(2)}</span>
                    </div>

                    ${st.rgba && !st.hasAlpha ? `
                    <div class="rr-asm-field" title="${this._t('Removes solid background colors matching the image corners — watch the checkerboard preview update live')}">
                        <span class="rr-asm-flbl">${this._t('BG Cutout')}</span>
                        <input type="range" class="rr-asm-range" data-i3d-opt="tolerance" min="8" max="90" step="2" value="${st.tolerance}">
                        <span class="rr-asm-unit">${st.tolerance}</span>
                    </div>` : ''}

                    ${st.status ? `<div class="rr-asm-i3d-status">${rrEscapeHtml(st.status)}</div>` : ''}
                </div>
                <div class="rr-asm-mfoot">
                    <button class="rr-btn-chip rr-asm-mbtn" data-mclose>${this._t('Cancel')}</button>
                    <button class="rr-btn-chip rr-c3d-save" data-i3d-run${canRun ? '' : ' disabled'}>${st.busy ? this._t('Generating 3D…') : this._t('Add 3D Part to Assembly')}</button>
                </div>
            </div>`;
        };

        const updateCutoutPreview = () => {
            if (!st.rgba || !st.w || !st.h) return;
            if (st.hasAlpha) { st.previewUrl = st.dataUrl; return; }
            const mask = RRImageTo3D.extractMask(st.rgba, st.w, st.h, st.tolerance);
            const c = document.createElement('canvas'); c.width = st.w; c.height = st.h;
            const ctx = c.getContext('2d');
            const out = new ImageData(new Uint8ClampedArray(st.rgba), st.w, st.h);
            for (let i = 0; i < mask.length; i++) if (!mask[i]) out.data[i * 4 + 3] = 0;
            ctx.putImageData(out, 0, 0);
            st.previewUrl = c.toDataURL('image/png');
            const imgEl = host.querySelector('.rr-asm-i3d-preview');
            if (imgEl) imgEl.src = st.previewUrl;
        };

        const loadImageUrl = (dataUrl, fileName) => {
            const img = new Image();
            img.onload = () => {
                const maxSide = 512;
                const s = Math.min(1, maxSide / Math.max(img.width, img.height));
                const w = Math.max(8, Math.round(img.width * s)), h = Math.max(8, Math.round(img.height * s));
                const c = document.createElement('canvas'); c.width = w; c.height = h;
                const ctx = c.getContext('2d');
                ctx.clearRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                const idata = ctx.getImageData(0, 0, w, h);
                let trans = 0;
                for (let i = 0; i < w * h; i++) if (idata.data[i * 4 + 3] < 200) trans++;
                st.fileName = fileName;
                st.dataUrl = dataUrl;
                st.rgba = idata.data;
                st.w = w; st.h = h;
                st.hasAlpha = trans > w * h * 0.02;
                st.status = '';
                updateCutoutPreview();
                render();
            };
            img.onerror = () => {
                st.status = this._t('Could not decode image file.');
                render();
            };
            img.src = dataUrl;
        };

        const loadImageFile = file => {
            if (!file) return;
            try {
                if (file.path && typeof require === 'function') {
                    const fs = require('fs'), path = require('path');
                    const ext = path.extname(file.path).toLowerCase();
                    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
                    const b64 = fs.readFileSync(file.path).toString('base64');
                    loadImageUrl(`data:${mime};base64,${b64}`, file.name || path.basename(file.path));
                    return;
                }
            } catch (_) { /* fall back to FileReader */ }
            const reader = new FileReader();
            reader.onload = () => loadImageUrl(reader.result, file.name || 'image.png');
            reader.onerror = () => { st.status = this._t('Could not read image file.'); render(); };
            reader.readAsDataURL(file);
        };

        const pickDiskImage = () => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
            input.style.display = 'none';
            input.addEventListener('change', () => {
                const f = input.files && input.files[0];
                input.remove();
                if (f) loadImageFile(f);
            });
            input.addEventListener('cancel', () => input.remove());
            document.body.appendChild(input);
            input.click();
        };

        const pickProjectImage = () => {
            const project = this._project();
            const picker = window.reactor?.imagePicker || window.RRImagePicker;
            const assets = window.RRAssetFiles;
            if (!project || !picker || !assets) { pickDiskImage(); return; }
            const path = require('path');
            const folder = path.join(project.path, 'img', 'pictures');
            const files = assets.listImageReferences(folder);
            if (!files.length) {
                st.status = this._t('No pictures in img/pictures yet — use Browse File… to pick any image.');
                render();
                return;
            }
            picker.showImagePicker(
                this._t('Choose a picture'),
                files,
                name => {
                    const full = assets.resolveImagePath ? assets.resolveImagePath(folder, name) : path.join(folder, name + '.png');
                    if (full) loadImageFile({ path: full, name: path.basename(full) });
                },
                name => assets.imageUrlFor(folder, name),
                undefined,
                { selectButtonLabel: this._t('Use This Picture'), zIndex: 10600 }
            );
        };

        const close = () => { host.hidden = true; host.innerHTML = ''; if (this._closeModal === close) this._closeModal = null; };
        this._closeModal = close;

        host.onclick = async e => {
            if (e.target.closest('[data-mclose]')) { close(); return; }
            if (e.target.closest('[data-i3d-projpic]')) { e.stopPropagation(); pickProjectImage(); return; }
            if (e.target.closest('[data-i3d-browse]') || e.target.closest('[data-i3d-pick]')) {
                pickDiskImage();
                return;
            }
            if (e.target.closest('[data-i3d-run]')) {
                if (!st.rgba || st.busy) return;
                st.busy = true;
                st.status = this._t('Sculpting 3D mesh…');
                render();
                try {
                    const meshData = RRImageTo3D.quickSculpt(st.rgba, st.w, st.h, { mode: st.mode, depth: st.depth, tolerance: st.tolerance, resolution: 44 });
                    let minY = Infinity;
                    for (let i = 1; i < meshData.positions.length; i += 3) if (meshData.positions[i] < minY) minY = meshData.positions[i];
                    const sc = 1.35;
                    const groundY = Number.isFinite(minY) ? Number(Math.max(0, -minY * sc).toFixed(3)) : 0.72;
                    const baseName = (st.fileName || 'Sculpt').replace(/\.[^.]+$/, '').slice(0, 38);
                    this._addBlock('ai3d', {
                        name: baseName,
                        material: 'smooth',
                        color: '#ffffff',
                        roughness: 0.55,
                        metalness: 0.12,
                        scale: [sc, sc, sc],
                        pos: [0, groundY, 0],
                        meshData
                    });
                    this._status(this._t('Added 3D part "{name}" ({tris} triangles).', { name: baseName, tris: Math.round(meshData.index.length / 3) }), 'ok');
                    st.busy = false;
                    close();
                } catch (err) {
                    st.busy = false;
                    st.status = String(err && err.message || err);
                    render();
                }
            }
        };

        host.onchange = e => {
            const optKey = e.target.dataset && e.target.dataset.i3dOpt;
            if (optKey) {
                st[optKey] = (optKey === 'mode') ? e.target.value : Number(e.target.value);
                render();
            }
        };
        host.oninput = e => {
            const optKey = e.target.dataset && e.target.dataset.i3dOpt;
            if (optKey && optKey !== 'mode') {
                st[optKey] = Number(e.target.value);
                const unit = e.target.parentElement?.querySelector('.rr-asm-unit');
                if (unit) unit.textContent = optKey === 'depth' ? st.depth.toFixed(2) : String(st[optKey]);
                if (optKey === 'tolerance') updateCutoutPreview();
            }
        };
        host.ondragover = e => { e.preventDefault(); host.querySelector('.rr-asm-i3d-drop')?.classList.add('is-dragover'); };
        host.ondragleave = e => { if (!host.contains(e.relatedTarget)) host.querySelector('.rr-asm-i3d-drop')?.classList.remove('is-dragover'); };
        host.ondrop = e => {
            e.preventDefault();
            host.querySelector('.rr-asm-i3d-drop')?.classList.remove('is-dragover');
            const f = e.dataTransfer?.files?.[0];
            if (f) loadImageFile(f);
        };

        host.hidden = false;
        render();
    }

    // ── Save / Open Designs & Export GLB ────────────────────────────────────
    _thumbnail() {
        const view = this._view;
        if (!view) return null;
        const prevOverlay = view.wall2.visible;
        view.wall2.visible = false;
        this._draw();
        const src = view.renderer.domElement, size = 256, c = document.createElement('canvas');
        c.width = c.height = size;
        const s = Math.min(src.width, src.height);
        c.getContext('2d').drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, size, size);
        view.wall2.visible = prevOverlay;
        this._draw();
        return Buffer.from(c.toDataURL('image/png').split(',')[1], 'base64');
    }

    _png(tex) {
        if (tex && tex.b64) {
            if ((tex.mime || 'image/png') === 'image/png') {
                if (typeof Buffer !== 'undefined') return Promise.resolve(new Uint8Array(Buffer.from(tex.b64, 'base64')));
                const bin = atob(tex.b64), out = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                return Promise.resolve(out);
            }
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => {
                    const c = document.createElement('canvas');
                    c.width = img.width; c.height = img.height;
                    c.getContext('2d').drawImage(img, 0, 0);
                    c.toBlob(b => (b ? b.arrayBuffer().then(a => resolve(new Uint8Array(a)), reject) : reject(new Error('png'))), 'image/png');
                };
                img.onerror = () => reject(new Error('image decode failed'));
                img.src = `data:${tex.mime};base64,${tex.b64}`;
            });
        }
        const c = document.createElement('canvas');
        c.width = tex.width; c.height = tex.height;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(tex.data.buffer.slice(tex.data.byteOffset, tex.data.byteOffset + tex.data.byteLength)), tex.width, tex.height), 0, 0);
        return new Promise((resolve, reject) => c.toBlob(b => (b ? b.arrayBuffer().then(a => resolve(new Uint8Array(a)), reject) : reject(new Error('png'))), 'image/png'));
    }

    async saveDesign() {
        if (!this._project()) return;
        let name = this._folderName(this.name);
        if (!name) {
            name = this._folderName(await RRDialog.prompt(this._t('Name this assembly design:'), { title: this._t('Save Design'), value: 'Starship Mk.IV' }));
            if (!name) return;
            this.name = name;
            const inp = this.root?.querySelector('.rr-c3d-name-input');
            if (inp) inp.value = name;
        }
        const saved = await RRForgeDesigns.save(
            this._designsDir(),
            this.designGroup,
            name,
            { builder: 'assembly3d', version: 1, recipe: JSON.parse(JSON.stringify(this.recipe)) },
            this._thumbnail(),
            this._openedDesign,
            (s, v) => this._t(s, v)
        );
        if (!saved) return;
        this._openedDesign = { group: this.designGroup, name };
        this._renderDesignGroups();
        this._status(this._t('Saved design {name}.', { name }), 'ok');
    }

    _showGallery() {
        const host = this.root?.querySelector('.rr-c3d-gallery');
        if (!host) return;
        const t = (s, v) => this._t(s, v);
        host.innerHTML = `<div class="rr-c3d-gallery-head"><span>${this._t('Open a saved assembly')}</span><button class="rr-c3d-remove" data-close title="${this._t('Close')}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(this._designsDir(), '', {
                noDesigns: this._t('No saved assembly designs yet. Click Save Design to store your kitbash here.'),
                noModels: ''
            }, t)}</div>`;
        host.hidden = false;
        this._closeGallery?.();
        const close = () => { host.hidden = true; document.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        host.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const rem = e.target.closest('[data-delete]');
            if (rem) {
                const group = rem.dataset.group || '', name = rem.dataset.delete;
                RRForgeDesigns.remove(this._designsDir(), group, name, t).then(done => {
                    if (!done) return;
                    this._renderDesignGroups();
                    this._showGallery();
                });
                return;
            }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card) return;
            close();
            this.openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    openDesign(group, name) {
        if (!this._project() || !name) return false;
        try {
            const g = group || '';
            const data = RRForgeDesigns.read(this._designsDir(), g, name);
            this.name = name;
            const inp = this.root?.querySelector('.rr-c3d-name-input');
            if (inp) inp.value = name;
            this.recipe = RRAssemblyModel.normalize(data.recipe || data);
            this.activeTemplateId = 'blank';
            this.selectedId = this.recipe.parts[0]?.id || null;
            this._openedDesign = { group: g, name };
            this.designGroup = g;
            this._syncTemplateButton();
            this._renderDesignGroups();
            this._commit();
            this._renderRightColumn();
            this._rebuild(true);
            this._status(this._t('Opened {name}.', { name }), 'ok');
            return true;
        } catch (err) {
            this._status(String(err && err.message || err), 'error');
            return false;
        }
    }

    async save(options = {}) {
        const project = this._project(), outside = options.folder || null;
        if (!project) return;
        let name = this._folderName(this.name);
        if (!name) {
            name = this._folderName(await RRDialog.prompt(this._t('Name this 3D assembly model:'), { title: this._t('Export Model To Project'), value: 'Custom Assembly' }));
            if (!name) return;
            this.name = name;
            const inp = this.root?.querySelector('.rr-c3d-name-input');
            if (inp) inp.value = name;
        }
        const fs = require('fs'), path = require('path');
        const isActorRig = !!(this._result && this._result.hasRig);
        const destBase = outside || (isActorRig ? this._actorsDir() : this._propsDir());
        const destSub = isActorRig ? 'Actors' : 'Props';
        const folder = path.join(destBase, name);
        const file = path.join(folder, name + '.glb');
        if (fs.existsSync(file) && !await RRDialog.confirm(this._t('Replace the exported model {name}?', { name }), { title: this._t('Export Model To Project'), ok: this._t('Replace'), danger: true })) return;

        this._status(this._t('Exporting GLB…'));
        this._saving = true;
        try {
            const recipe = JSON.parse(JSON.stringify(this.recipe));
            const thumb = this._thumbnail();
            const result = RRAssemblyModel.build(recipe, {}, { textureSize: 512, ground: recipe.groundOnExport !== false });
            const glb = await RRAssemblyModel.toGlb(result, name, tex => this._png(tex));
            const atomic = window.RRWriteFileAtomicSync || ((io, target, data) => io.writeFileSync(target, data));
            fs.mkdirSync(folder, { recursive: true });
            atomic(fs, file, glb);
            atomic(fs, path.join(folder, 'assembly.json'), JSON.stringify({ builder: 'assembly3d', version: 1, recipe }, null, 2) + '\n');
            if (thumb) atomic(fs, path.join(folder, 'thumbnail.png'), thumb);
            const sidecarFile = path.join(folder, 'model.json');
            let kept = {};
            try { kept = JSON.parse(fs.readFileSync(sidecarFile, 'utf8')); } catch (_) { kept = {}; }
            const own = RRAssemblyModel.sidecar(result);
            atomic(fs, sidecarFile, JSON.stringify(Object.assign({}, kept, own), null, 2) + '\n');
            if (!outside) window.dispatchEvent(new CustomEvent('rr-models-changed', { detail: { folder: destSub, name } }));
            window.RRAchievements?.earn('FORGE_ASSEMBLY');
            const rigSuffix = result.bones.length > 1 ? ` · ${result.bones.length} ${this._t('bones')}` : '';
            this._status(outside
                ? this._t('Exported {name} to {folder}.', { name, folder })
                : (isActorRig
                    ? this._t('Exported {name} to 3d/Actors/{name}/ ({tris} triangles).', { name, tris: Math.round(result.triangles) }) + rigSuffix
                    : this._t('Exported {name} to 3d/Props/{name}/ ({tris} triangles).', { name, tris: Math.round(result.triangles) }) + rigSuffix), 'ok');
        } catch (err) {
            console.error('[AssemblyBuilder] export', err);
            this._status(String(err && err.message || err), 'error');
        } finally {
            this._saving = false;
        }
    }
}

if (typeof window !== 'undefined') window.AssemblyBuilder = AssemblyBuilder;
