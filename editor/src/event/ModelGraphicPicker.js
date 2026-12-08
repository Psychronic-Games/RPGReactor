/**
 * Picker for event models under 3d/<folder>/source.
 * The list is folder names; a model is its folder (RRModelFolders), and its model file is the mesh.
 */
class ModelGraphicPicker {
    static EXTS = ['.glb', '.obj', '.fbx', '.stl', '.usdz', '.3mf', '.dxf', '.blend'];
    /** Input anywhere in the dialog that can change what the preview shows. */
    static PREVIEW_INPUT_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'input', 'change', 'click', 'keydown'];

    constructor(projectController) {
        this.projectController = projectController;
        this.currentProject = projectController.getCurrentProject
            ? projectController.getCurrentProject()
            : projectController.currentProject;
        this.onSelect = null;
        this.selectedName = '';
        this.selectedFile = '';
        this.selectedExt = '';
        this.selectedYaw = 0;
        this.selectedPitch = 0;
        this.selectedRoll = 0;
        this.selectedSize = 2;
        this.selectedFaces = {};
        this._placingFace = '';
        // Head-on by default: an angled default camera reads as 'the model
        // is crooked' and users bake a counter-yaw that only shows in game.
        this._view = { yaw: 0, pitch: 18, distance: 4 };
        // Inputs steer the goal; the camera eases toward it per frame.
        this._viewGoal = { yaw: 0, pitch: 18, distance: 4 };
    }

    _t(text) {
        return window.I18n ? window.I18n.tText(text) : text;
    }

    /**
     * The colour map for formats that do not embed one: a file in the
     * model's textures/ folder, preferring names that say they are the
     * colour pass over normal/emissive companions. Shared with the event
     * editor's preview, which falls back to it for specs saved before the
     * sidecar carried a texture.
     */
    /**
     * The colour map of a model, by file name: among the pictures in its folder (or an old textures/ folder; `dir`
     * may be either), the one named like a colour map, else the first; never its thumbnail or a variant's picture.
     */
    static colorTextureIn(dir) {
        const fs = require('fs');
        const path = require('path');
        if (!dir || !fs.existsSync(dir)) return '';
        const modelDir = path.basename(dir) === 'textures' ? path.dirname(dir) : dir;
        // A variant's picture lies in the same folder and is not the model's own.
        let worn = [];
        try {
            const sidecar = JSON.parse(fs.readFileSync(path.join(modelDir, 'model.json'), 'utf8'));
            worn = (Array.isArray(sidecar.variants) ? sidecar.variants : []).map(variant => variant && variant.texture).filter(Boolean);
        } catch (error) {
            worn = [];
        }
        const listed = new Set();
        for (const at of [modelDir, path.join(modelDir, 'textures')]) {
            try { for (const name of fs.readdirSync(at)) listed.add(name); } catch (error) { /* none there */ }
        }
        const images = [...listed]
            .filter(name => /\.(png|jpe?g|webp)$/i.test(name) && !worn.includes(name)
                && !(typeof RRModelFolders !== 'undefined' && RRModelFolders.OWN_PICTURES.has(name.toLowerCase())) && name.toLowerCase() !== 'thumbnail.png').sort();
        if (!images.length) return '';
        return images.find(name => /clr|colou?r|diffuse|albedo|base/i.test(name))
            || images[0];
    }

    /**
     * Which file of a model's folder to load (the runtime's Reactor3D.pickModelSource, the same rule: a test holds
     * them together). A model is its folder: the file a placement names (any letter case), else that name in another
     * format, else the folder's own model (the file named like the folder, else the first model file in name order).
     * Backups (.old, .orig), distance levels and Blend files are never it. Null when the folder holds no model.
     */
    static pickModelSource(files, name, wanted) {
        const lower = value => String(value || '').toLowerCase();
        const loadable = ModelGraphicPicker.EXTS.filter(ext => ext !== '.blend');
        const extOf = file => { const m = /\.[^.]+$/.exec(lower(file)); return m ? m[0] : ''; };
        const models = (files || []).filter(file => loadable.includes(extOf(file)) && !/\.lod\d+\.[^.]+$/i.test(file));
        if (!models.length) return null;
        const byStem = stem => loadable.map(ext => models.find(file => lower(file) === stem + ext)).find(Boolean) || null;
        if (wanted) {
            const exact = models.find(file => lower(file) === lower(wanted));
            if (exact) return exact;
            const same = byStem(lower(wanted).replace(/\.[^.]+$/, ''));
            if (same) return same;
        }
        const own = byStem(lower(String(name || '').split('/').pop()));
        if (own) return own;
        const compare = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }) || a.localeCompare(b, undefined, { sensitivity: 'variant', numeric: true });
        const stemOf = file => file.slice(0, file.length - extOf(file).length);
        return models.slice().sort((a, b) => compare(stemOf(a), stemOf(b)) || loadable.indexOf(extOf(a)) - loadable.indexOf(extOf(b)))[0];
    }

    /**
     * A model's file on disk for a spec ({ name, file, ext }): the file it names, else the folder's own model
     * (pickModelSource), so a placement made before its model's file was replaced still shows the model.
     * `{ filePath, file, ext }` (`file` without its extension), or null when the folder holds none.
     */
    static resolveModelFile(projectPath, spec) {
        if (!projectPath || !spec || !spec.name) return null;
        const fs = require('fs');
        const path = require('path');
        const ext = spec.ext || '.glb';
        const wanted = (spec.file || spec.name) + ext;
        // The model's folder, its source/ (a project made before 2026-12-05), and the old shared 3d/source/.
        const modelDir = path.join(projectPath, '3d', spec.name);
        for (const dir of [modelDir, path.join(modelDir, 'source'), path.join(projectPath, '3d', 'source')]) {
            const exact = path.join(dir, wanted);
            if (fs.existsSync(exact)) return { filePath: exact, file: wanted.slice(0, wanted.length - ext.length), ext };
        }
        const own = typeof RRModelFolders !== 'undefined' ? RRModelFolders.sourceDirOf(modelDir) : path.join(modelDir, 'source');
        let names = [];
        try { names = fs.readdirSync(own, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name); } catch (error) { return null; }
        const pick = ModelGraphicPicker.pickModelSource(names, spec.name, wanted);
        if (!pick) return null;
        const found = path.extname(pick);
        return { filePath: path.join(own, pick), file: pick.slice(0, pick.length - found.length), ext: found };
    }

    static listModels(projectPath) {
        if (!projectPath) return [];
        const fs = require('fs');
        const path = require('path');
        const found = [];
        const seen = new Set();
        const pickFrom = (dir, folderName, modelDir) => {
            if (!fs.existsSync(dir) || typeof RRAssetFiles === 'undefined') return;
            // anyCase: a model file keeps whatever extension case it shipped
            // with (Plant_001.OBJ), and the sidecar records the real name.
            const files = RRAssetFiles.list(dir, ModelGraphicPicker.EXTS, { anyCase: true, recursive: false });
            if (!files.length) return;
            // The folder's own model, by the rule every reader shares (pickModelSource).
            const pick = ModelGraphicPicker.pickModelSource(files.filter(file => file.relativePath.indexOf('/') < 0).map(file => file.relativePath), folderName, null);
            const match = files.find(file => file.relativePath === pick) || files[0];
            if (seen.has(folderName)) return;
            seen.add(folderName);
            found.push({
                name: folderName, file: match.name,
                ext: match.sourceExtension || match.extension,
                texture: modelDir ? ModelGraphicPicker.colorTextureIn(modelDir) : ''
            });
        };
        const root = path.join(projectPath, '3d');
        if (!fs.existsSync(root)) return found;
        // Models organize into folders: a directory holding a model file (or, in a project made before 2026-12-05,
        // a source/ folder) is a model, named by its path under 3d/ with forward slashes (Weapons/long-sword).
        // Parent folders are organization (RRModelFolders).
        const walk = (dir, relative, depth) => {
            if (depth > 6) return;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (!entry.isDirectory() || entry.name === 'source' || entry.name === 'textures') continue;
                const child = path.join(dir, entry.name);
                const name = relative ? relative + '/' + entry.name : entry.name;
                const own = typeof RRModelFolders !== 'undefined' ? RRModelFolders.sourceDirOf(child) : path.join(child, 'source');
                pickFrom(own, name, child);
                walk(child, name, depth + 1);
            }
        };
        walk(root, '', 0);
        found.sort((a, b) => a.name.localeCompare(b.name));
        return found.filter(entry => entry.name);
    }

    show(current, callback, options) {
        this.onSelect = callback;
        // Face framing: extra Zoom and Height controls that pick which
        // part of the model a rendered face bitmap shows.
        this._framing = !!(options && options.framing);
        this.selectedView = {
            zoom: Math.min(10, Math.max(1, Number(current && current.view && current.view.zoom) || 3)),
            y: Math.min(1, Math.max(0, Number(current && current.view && current.view.y) || 0.82))
        };
        this.selectedName = (current && current.name) || '';
        this.selectedFile = (current && current.file) || '';
        this.selectedExt = (current && current.ext) || '';
        this.selectedTexture = (current && current.texture) || '';
        this.selectedVariant = (current && current.variant) || '';
        this.selectedYaw = Number(current && current.yaw) || 0;
        this.selectedPitch = Number(current && current.pitch) || 0;
        this.selectedRoll = Number(current && current.roll) || 0;
        // OK hands back scale 1, so the size shown is the whole of it (size × scale), as the model card shows it:
        // a spec with another scale kept its look on a re-pick only this way.
        this.selectedSize = Math.round((Number(current && current.size) > 0 ? Number(current.size) : 2)
            * (Number(current && current.scale) > 0 ? Number(current.scale) : 1) * 100) / 100;
        this.selectedOffset = (Array.isArray(current && current.offset) ? current.offset : [0, 0, 0]).map(v => Number(v) || 0);
        this.selectedFaces = Object.assign({}, (current && current.faces) || {});
        this._placingFace = '';

        const modal = document.createElement('div');
        modal.id = 'model-picker-modal';
        modal.className = 'rr-modal-overlay';
        modal.style.zIndex = '20000';

        const content = document.createElement('div');
        content.className = 'rr-modal';
        content.style.cssText = 'width:min(920px,94vw);height:min(580px,88vh);display:flex;flex-direction:column;';
        content.innerHTML = `
            <div class="rr-modal-header">
                <div class="rr-modal-title">${this._t('3D Model')}</div>
                <button type="button" class="rr-modal-close model-picker-cancel">&times;</button>
            </div>
            <div class="rr-modal-body" style="flex:1;min-height:0;display:flex;flex-direction:row;overflow:hidden;padding:0;gap:0;">
                <div class="model-file-list" style="width:260px;flex:0 0 260px;min-height:0;overflow:hidden;border-right:1px solid var(--color-border);"></div>
                <div style="flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--color-bg-deep);">
                    <div class="model-preview-host" style="position:relative;flex:1;min-height:0;">
                        <canvas class="model-preview-canvas"
                            style="display:block;width:100%;height:100%;cursor:grab;"></canvas>
                        <div class="model-preview-message" style="display:none;position:absolute;inset:0;align-items:center;justify-content:center;color:var(--color-text-muted);font-size:13px;pointer-events:none;"></div>
                        <div style="position:absolute;left:10px;right:10px;bottom:10px;display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap;pointer-events:none;">
                            <canvas class="model-gizmo-canvas" width="84" height="84"
                                style="width:84px;height:84px;background:rgba(0,0,0,0.35);border:1px solid var(--color-border);border-radius:4px;pointer-events:auto;"></canvas>
                            <div class="model-preview-controls" style="display:flex;flex-direction:column;gap:6px;background:rgba(0,0,0,0.35);padding:6px 8px;border-radius:4px;pointer-events:auto;">
                                <!-- Marking which side is the front: needed only for a model the engine turns wrong, so under Advanced. -->
                                <details class="model-face-advanced"${Object.keys(this.selectedFaces).length ? ' open' : ''} style="font-size:12px;color:var(--color-text);">
                                    <summary style="cursor:pointer;color:var(--color-text-muted);">${this._t('Advanced')}</summary>
                                    <div style="display:flex;align-items:center;gap:6px;margin-top:4px;">
                                        ${this._t('This side is')}
                                        <button type="button" class="rr-btn-secondary model-face-btn" data-face="front">${this._t('Front')}</button>
                                        <button type="button" class="rr-btn-secondary model-face-btn" data-face="back">${this._t('Back')}</button>
                                        <button type="button" class="rr-btn-secondary model-face-btn" data-face="left">${this._t('Left')}</button>
                                        <button type="button" class="rr-btn-secondary model-face-btn" data-face="right">${this._t('Right')}</button>
                                        <button type="button" class="rr-btn-secondary model-face-clear">${this._t('Clear marks')}</button>
                                    </div>
                                    <div class="model-face-status" style="font-size:11px;color:var(--color-text-muted);margin-top:4px;"></div>
                                </details>
                                <div class="model-variant-row" style="display:none;align-items:center;gap:8px;font-size:12px;color:var(--color-text);"></div>
                                <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text);">
                                    X <input type="number" class="model-angle-x" step="1" value="${Math.round(this.selectedPitch)}"
                                        style="width:64px;padding:3px 5px;background:var(--color-bg-surface);color:var(--color-text);border:1px solid var(--color-border-input);">
                                    Y <input type="number" class="model-angle-y" step="1" value="${Math.round(this.selectedYaw)}"
                                        style="width:64px;padding:3px 5px;background:var(--color-bg-surface);color:var(--color-text);border:1px solid var(--color-border-input);">
                                    Z <input type="number" class="model-angle-z" step="1" value="${Math.round(this.selectedRoll)}"
                                        style="width:64px;padding:3px 5px;background:var(--color-bg-surface);color:var(--color-text);border:1px solid var(--color-border-input);">
                                    <button type="button" class="rr-btn-secondary model-angle-level" title="${this._t('Zero the X and Z tilt; keep the turn')}">${this._t('Upright')}</button>
                                    <button type="button" class="rr-btn-secondary model-angle-reset" title="${this._t('Zero every angle')}">${this._t('Reset')}</button>
                                    ${this._t('Model size')}
                                    <input type="number" class="model-size-input" min="0.25" max="32" step="0.25"
                                        value="${this.selectedSize}"
                                        style="width:64px;padding:3px 5px;background:var(--color-bg-surface);color:var(--color-text);border:1px solid var(--color-border-input);">
                                </div>
                                ${this._framing ? `
                                <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text);">
                                    ${this._t('Zoom')}
                                    <input type="range" class="model-view-zoom" min="1" max="10" step="0.25"
                                        value="${this.selectedView.zoom}" style="flex:1;min-width:60px;accent-color:var(--color-accent-bright);">
                                    ${this._t('Height')}
                                    <input type="range" class="model-view-y" min="0" max="100" step="1"
                                        value="${Math.round(this.selectedView.y * 100)}" style="flex:1;min-width:60px;accent-color:var(--color-accent-bright);">
                                </div>` : ''}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="rr-modal-footer">
                <button type="button" class="rr-button-danger model-picker-cancel">${this._t('Cancel')}</button>
                <button type="button" class="rr-button-primary model-picker-ok">${this._t('OK')}</button>
            </div>
        `;
        modal.appendChild(content);
        document.body.appendChild(modal);

        this._modal = modal;
        // The preview is drawn only while something is changing. Any input in
        // the dialog counts: a slider, an angle box, a ring hover, a face
        // button — each gets the same second of full-rate frames an orbit
        // does, then the still model is left alone.
        for (const type of ModelGraphicPicker.PREVIEW_INPUT_EVENTS) {
            modal.addEventListener(type, () => { this._lastInputAt = performance.now(); }, true);
        }
        this._bindPreviewInput();
        this._initGizmo();
        this._refreshFaceButtons();
        this._loadFiles();
        // Tab stays inside, Escape cancels, and the focus goes back to what opened the picker when it closes.
        // A caller that drew itself for a pick to come (a box ticked) is told when none came: `options.onCancel`.
        const cancel = () => {
            this._close();
            if (options && typeof options.onCancel === 'function') options.onCancel();
        };
        window.RRKeyboardNavigation?.modal(modal, { onEscape: cancel, container: () => content })?.enter();

        content.querySelector('.model-size-input').addEventListener('input', e => {
            const value = Number(e.target.value);
            if (Number.isFinite(value) && value > 0) this.selectedSize = value;
        });
        const zoomSlider = content.querySelector('.model-view-zoom');
        if (zoomSlider) {
            zoomSlider.addEventListener('input', e => {
                this.selectedView.zoom = Number(e.target.value) || 3;
                this._applyFraming();
            });
        }
        const heightSlider = content.querySelector('.model-view-y');
        if (heightSlider) {
            heightSlider.addEventListener('input', e => {
                this.selectedView.y = (Number(e.target.value) || 0) / 100;
                this._applyFraming();
            });
        }
        content.querySelectorAll('.model-face-btn').forEach(btn => {
            btn.addEventListener('click', () => this._beginPlaceFace(btn.dataset.face));
        });
        const faceClear = content.querySelector('.model-face-clear');
        if (faceClear) {
            faceClear.addEventListener('click', () => {
                this.selectedFaces = {};
                this._placingFace = '';
                this._refreshFaceButtons();
                this._rebuildFaceMarkers();
                this._refreshCursor();
            });
        }
        const bindAngle = (selector, key) => {
            const input = content.querySelector(selector);
            if (!input) return;
            input.addEventListener('input', () => {
                const value = Number(input.value);
                if (!Number.isFinite(value)) return;
                this[key] = this._wrapAngle(value);
                this._applyModelRotation();
                if (this._gizmo) this._gizmo.setRotation(this.selectedPitch, this.selectedYaw, this.selectedRoll);
            });
        };
        bindAngle('.model-angle-x', 'selectedPitch');
        bindAngle('.model-angle-y', 'selectedYaw');
        bindAngle('.model-angle-z', 'selectedRoll');
        // One-click rescue for a pose that drifted: Level keeps the turn and
        // stands the model up; Reset clears everything.
        const setAngles = (pitch, yaw, roll) => {
            this.selectedPitch = pitch;
            this.selectedYaw = yaw;
            this.selectedRoll = roll;
            this._applyModelRotation();
            if (this._gizmo) this._gizmo.setRotation(pitch, yaw, roll);
            this._syncAngleInputs();
        };
        const level = content.querySelector('.model-angle-level');
        if (level) level.addEventListener('click', () => setAngles(0, this.selectedYaw, 0));
        const reset = content.querySelector('.model-angle-reset');
        if (reset) reset.addEventListener('click', () => setAngles(0, 0, 0));
        content.querySelectorAll('.model-picker-cancel').forEach(btn => {
            btn.addEventListener('click', cancel);
        });
        content.querySelector('.model-picker-ok').addEventListener('click', () => {
            if (this.onSelect) {
                this.onSelect(this.selectedName
                    ? {
                        name: this.selectedName,
                        file: this.selectedFile || this.selectedName,
                        ext: this.selectedExt,
                        size: this.selectedSize,
                        scale: 1,
                        yaw: this.selectedYaw,
                        pitch: this.selectedPitch,
                        roll: this.selectedRoll,
                        faces: Object.assign({}, this.selectedFaces),
                        texture: this.selectedTexture || '',
                        ...(this.selectedVariant ? { variant: this.selectedVariant } : {}),
                        // The model card over the 3D view owns the offset; a re-pick keeps it.
                        ...(this.selectedOffset.some(v => v) ? { offset: this.selectedOffset.slice() } : {}),
                        ...(this._framing
                            ? { view: { zoom: this.selectedView.zoom, y: this.selectedView.y } }
                            : {})
                    }
                    : null);
            }
            this._close();
        });
        // A click on the backdrop no longer closes the dialog: an accidental
        // click beside it must never cost in-progress work (OK, Cancel and
        // the cross close it). The old press-and-release backdrop dance is
        // gone with the gesture.
    }

    _close() {
        this._previewGen = (this._previewGen || 0) + 1;
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = 0;
        if (this._orbitCleanup) this._orbitCleanup();
        this._orbitCleanup = null;
        if (this._gizmo) this._gizmo.dispose();
        this._gizmo = null;
        this._disposePreview();
        const keys = this._modal && this._modal._rrModalKeys;
        keys?.leave();
        keys?.dispose();
        if (this._modal && this._modal.parentNode) this._modal.parentNode.removeChild(this._modal);
        this._modal = null;
    }

    _loadFiles() {
        const list = this._modal.querySelector('.model-file-list');
        const projectPath = this.currentProject && this.currentProject.path;
        const files = ModelGraphicPicker.listModels(projectPath);
        const labels = files.map(file => file.name);
        list.innerHTML = '';
        if (typeof RRPickerIndex === 'undefined') {
            list.textContent = this._t('None');
            return;
        }
        const browser = RRPickerIndex.createBrowser({
            files: labels,
            selectedName: this.selectedName,
            folders: true,
            itemClass: 'model-file-item',
            searchPlaceholder: this._t('Search files...'),
            emptyText: this._t('None'),
            onSelect: label => {
                const file = files.find(entry => entry.name === label);
                if (!file) return;
                if (this.selectedName === file.name) return;
                if (this.selectedName !== file.name) this.selectedFaces = {};
                this.selectedName = file.name;
                this.selectedFile = file.file;
                this.selectedExt = file.ext;
                this.selectedTexture = file.texture || '';
                // Variants belong to a model: another model starts in its own look.
                this.selectedVariant = '';
                this._refreshVariant();
                this._placingFace = '';
                this._refreshFaceButtons();
                this._refreshCursor();
                this._drawPreview();
            }
        });
        browser.element.style.height = 'auto';
        browser.element.style.flex = '1 1 0';
        browser.element.style.minHeight = '0';
        list.style.display = 'flex';
        list.style.flexDirection = 'column';
        list.appendChild(browser.element);
        const current = files.find(entry => entry.name === this.selectedName);
        if (current) {
            this.selectedFile = current.file;
            this.selectedExt = current.ext;
            if (!this.selectedTexture) this.selectedTexture = current.texture || '';
            browser.scrollTo(this.selectedName);
        }
        this._refreshVariant();
        this._drawPreview();
    }

    _modelPath() {
        const projectPath = this.currentProject && this.currentProject.path;
        if (!projectPath || !this.selectedName) return '';
        const path = require('path');
        // The file named, else the folder's own model: the picker then names that one, so OK saves what is there.
        const found = ModelGraphicPicker.resolveModelFile(projectPath, { name: this.selectedName, file: this.selectedFile, ext: this.selectedExt });
        if (found) {
            this.selectedFile = found.file;
            this.selectedExt = found.ext;
            return found.filePath;
        }
        return path.join(projectPath, '3d', this.selectedName, (this.selectedFile || this.selectedName) + this.selectedExt);
    }

    async _ensureThree() {
        if (typeof window !== 'undefined' && window.THREE && window.Reactor3D?.extensionsLoaded?.()) return true;
        const map3d = this.projectController && this.projectController.mapEditor3D;
        if (map3d && map3d.ensureLibraries) return map3d.ensureLibraries();
        return false;
    }

    _wrapAngle(angle) {
        while (angle > 180) angle -= 360;
        while (angle < -180) angle += 360;
        return angle;
    }

    _bindPreviewInput() {
        const canvas = this._modal.querySelector('.model-preview-canvas');
        let dragging = false;
        let orbit = false;
        let lastX = 0;
        let lastY = 0;
        let startX = 0;
        let startY = 0;
        let ringGrab = null;
        const down = e => {
            // An armed side takes total priority: the dot lands the moment
            // the button goes down, on the exact pressed pixel — no drift
            // window, no orbit, nothing else to fight through. Right- or
            // Ctrl-drag still orbits while armed for lining up the far side.
            if (this._placingFace && e.button === 0 && !e.ctrlKey && !e.metaKey) {
                this._placeFaceAt(e);
                e.preventDefault();
                return;
            }
            dragging = true;
            ringGrab = null;
            // A grab on a pose ring turns that axis — the rings around the
            // model ARE the pose control. Anywhere else, left-drag orbits
            // the view (looking around must never edit the pose; plain
            // drags used to rewrite X/Y/Z about camera axes and baked
            // unrecoverable tilt into the spec). Ctrl- or right-drag keeps
            // the turntable nudge for those who prefer it.
            if (!this._placingFace && e.button === 0 && !e.ctrlKey && !e.metaKey) {
                ringGrab = this._pickPoseRing(e);
            }
            orbit = !ringGrab && !(e.button === 2 || e.ctrlKey || e.metaKey);
            lastX = startX = e.clientX;
            lastY = startY = e.clientY;
            canvas.style.cursor = 'grabbing';
            e.preventDefault();
        };
        const applyMove = e => {
            if (!dragging) {
                if (e.target === canvas && this._rings && !this._placingFace) {
                    const over = this._pickPoseRing(e);
                    canvas.style.cursor = over ? 'pointer' : 'grab';
                    this._emphasizePoseRing(over ? over.axis : '', false);
                }
                return;
            }
            // A drag that leaves the dialog still moves the preview.
            this._lastInputAt = performance.now();
            const dx = e.clientX - lastX;
            const dy = e.clientY - lastY;
            lastX = e.clientX;
            lastY = e.clientY;
            if (ringGrab) {
                this._dragPoseRing(e, ringGrab);
                this._emphasizePoseRing(ringGrab.axis, true);
                return;
            }
            if (orbit || this._placingFace) {
                this._viewGoal.yaw -= dx * 0.4;
                this._viewGoal.pitch = Math.min(72, Math.max(5, this._viewGoal.pitch - dy * 0.3));
                return;
            }
            this._nudgeRotation(dx, dy);
        };
        // Pointer events arrive faster than frames (well past 100Hz on many
        // mice); doing the ring pick and pose apply on every one of them is
        // what made a ring drag stutter on a heavy model. The latest event
        // wins, once per frame.
        let queuedMove = null;
        const move = e => {
            queuedMove = e;
            if (this._moveFrame) return;
            this._moveFrame = requestAnimationFrame(() => {
                this._moveFrame = null;
                if (queuedMove) applyMove(queuedMove);
                queuedMove = null;
            });
        };
        const up = () => {
            dragging = false;
            ringGrab = null;
            this._emphasizePoseRing('', false);
            this._refreshCursor();
        };
        const wheel = e => {
            e.preventDefault();
            this._viewGoal.distance = Math.min(20, Math.max(1.2, this._viewGoal.distance * (e.deltaY > 0 ? 1.15 : 1 / 1.15)));
        };
        const menu = e => e.preventDefault();
        canvas.addEventListener('pointerdown', down);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        canvas.addEventListener('wheel', wheel, { passive: false });
        canvas.addEventListener('contextmenu', menu);
        this._orbitCleanup = () => {
            canvas.removeEventListener('pointerdown', down);
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            canvas.removeEventListener('wheel', wheel);
            canvas.removeEventListener('contextmenu', menu);
        };
    }

    _nudgeRotation(dx, dy, roll = 0) {
        // Turntable, not tumble: horizontal drag is pure yaw, vertical is
        // pure pitch, and roll only moves through its own field or gesture.
        // Rotating about the CAMERA's axes and decomposing back to X/Y/Z
        // eulers meant that once the view was orbited — or any roll existed —
        // a straight drag bled into all three angles at once (a vertical
        // drag moved pitch, yaw, and roll together), which felt like the
        // model fighting the hand and left poses no field edit could undo.
        this.selectedYaw = this._wrapAngle(this.selectedYaw + dx * 0.5);
        this.selectedPitch = this._wrapAngle(this.selectedPitch + dy * 0.5);
        if (roll) this.selectedRoll = this._wrapAngle(this.selectedRoll + roll * 0.5);
        this._applyModelRotation();
        if (this._gizmo) this._gizmo.setRotation(this.selectedPitch, this.selectedYaw, this.selectedRoll);
        this._syncAngleInputs();
    }

    _syncAngleInputs() {
        const set = (selector, value) => {
            const input = this._modal && this._modal.querySelector(selector);
            if (input && document.activeElement !== input) input.value = String(Math.round(value));
        };
        set('.model-angle-x', this.selectedPitch);
        set('.model-angle-y', this.selectedYaw);
        set('.model-angle-z', this.selectedRoll);
    }

    _faceColors() {
        return { front: 0x3ddc84, back: 0xff5c5c, left: 0x5ca8ff, right: 0xffd15c };
    }

    _beginPlaceFace(face) {
        this._placingFace = this._placingFace === face ? '' : face;
        this._refreshFaceButtons();
        this._refreshCursor();
        this._syncPoseRingVisibility();
    }

    _refreshCursor() {
        const canvas = this._modal && this._modal.querySelector('.model-preview-canvas');
        if (canvas) canvas.style.cursor = this._placingFace ? 'crosshair' : 'grab';
    }

    /** The Variant choice: shown only for a model that has variants. */
    _refreshVariant() {
        const row = this._modal && this._modal.querySelector('.model-variant-row');
        if (!row || typeof ModelVariantsPanel === 'undefined') return;
        const names = ModelVariantsPanel.namesFor(this.currentProject && this.currentProject.path, this.selectedName);
        const html = ModelVariantsPanel.selectHtml('model-variant-select', names, this.selectedVariant, this._t("Model's own"),
            'style="max-width:200px;padding:3px 5px;background:var(--color-bg-surface);color:var(--color-text);border:1px solid var(--color-border-input);"');
        row.style.display = html ? 'flex' : 'none';
        row.innerHTML = html ? `<span>${this._t('Variant')}</span>${html}` : '';
        const select = row.querySelector('select');
        if (select) select.addEventListener('change', () => {
            this.selectedVariant = select.value;
            this._wearVariant();
        });
    }

    /** The variant chosen, on the model in view. */
    _wearVariant() {
        const model = this._object && this._object.children[0];
        if (!model || typeof ModelVariantsPanel === 'undefined') return;
        ModelVariantsPanel.wear(model, this.currentProject && this.currentProject.path, this.selectedName, this.selectedVariant);
        // Its picture loads after this: the idle loop watches for it.
        this._previewTextures = ModelPreview3D.collectTextures(this._template, this._object);
        this._previewTextureVersion = -1;
        this._previewDirty = true;
        this._lastInputAt = performance.now();
    }

    _refreshFaceButtons() {
        if (!this._modal) return;
        // The gizmo ball floats over the scene and reads as ring controls;
        // while a side is armed it yields completely — a dot click near
        // the model's base lands in the scene, not on the widget.
        const gizmoCanvas = this._modal.querySelector('.model-gizmo-canvas');
        if (gizmoCanvas) {
            gizmoCanvas.style.pointerEvents = this._placingFace ? 'none' : 'auto';
            gizmoCanvas.style.opacity = this._placingFace ? '0.25' : '';
        }
        this._modal.querySelectorAll('.model-face-btn').forEach(btn => {
            const face = btn.dataset.face;
            const placed = !!(this.selectedFaces && this.selectedFaces[face]);
            btn.className = this._placingFace === face
                ? 'rr-button-primary model-face-btn'
                : 'rr-btn-secondary model-face-btn';
            btn.style.outline = placed ? '1px solid ' + (face === 'front' ? '#3ddc84' : face === 'back' ? '#ff5c5c' : face === 'left' ? '#5ca8ff' : '#ffd15c') : '';
        });
        // Marks are the manual override: without them the engine turns the
        // model by its export convention (front toward the camera at rest).
        const anyMarks = !!(this.selectedFaces && Object.keys(this.selectedFaces).length);
        const clear = this._modal.querySelector('.model-face-clear');
        if (clear) clear.style.display = anyMarks ? '' : 'none';
        const status = this._modal.querySelector('.model-face-status');
        if (status) {
            status.textContent = anyMarks
                ? this._t('Custom facing marks are set.')
                : this._t('Optional — a properly exported model already faces the right way.');
        }
    }

    _placeFaceAt(event) {
        if (!this._placingFace || !this._object || !this._camera || typeof THREE === 'undefined') return;
        const canvas = this._modal.querySelector('.model-preview-canvas');
        const rect = canvas.getBoundingClientRect();
        const pointer = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(pointer, this._camera);
        const targets = [];
        this._object.traverse(child => {
            if (child.isMesh && !child.userData.faceMarker) targets.push(child);
        });
        const hit = raycaster.intersectObjects(targets, false)[0];
        let point = null;
        if (hit) {
            point = hit.point.clone();
            if (hit.face && hit.face.normal) {
                const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
                point.add(normal.multiplyScalar(0.035));
            }
        } else {
            // An armed click ALWAYS lands — a canvas click in this mode
            // means nothing but "this side". Sparse meshes let a ray slip
            // between triangles at spots the eye says are on the model,
            // and clicks out where the rings circle sit past the mesh
            // entirely; swallowing those left the mode armed and the
            // rings away, which read as placement refusing to work. The
            // ray's entry into the model's bounds stands in; a ray that
            // misses even those places on the bounds in its direction.
            const bounds = new THREE.Box3().setFromObject(this._object);
            point = raycaster.ray.intersectBox(bounds, new THREE.Vector3());
            if (!point) {
                const centre = bounds.getCenter(new THREE.Vector3());
                const dir = raycaster.ray
                    .closestPointToPoint(centre, new THREE.Vector3())
                    .sub(centre);
                if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
                const reach = bounds.getBoundingSphere(new THREE.Sphere()).radius;
                point = centre.clone().add(dir.normalize().multiplyScalar(reach));
                bounds.clampPoint(point, point);
            }
        }
        if (!point) return;
        const local = this._object.worldToLocal(point);
        // The mark IS the model's facing: the engine turns the model so this
        // direction meets the camera, exactly. A dot clicked a few pixels off
        // the side's centre bakes that error in as a permanent tilt — the
        // model stands at a slight angle in game and nobody can see why. A
        // click within 15 degrees of one of the model's own axes (or a
        // diagonal) means that axis, so the stored mark lands square on it.
        const reach = Math.hypot(local.x, local.z);
        if (reach > 1e-6) {
            const angle = Math.atan2(local.x, local.z);
            const step = Math.PI / 4;
            const snapped = Math.round(angle / step) * step;
            let off = angle - snapped;
            if (off > Math.PI) off -= 2 * Math.PI;
            if (off < -Math.PI) off += 2 * Math.PI;
            if (Math.abs(off) <= 15 * Math.PI / 180) {
                local.x = Math.sin(snapped) * reach;
                local.z = Math.cos(snapped) * reach;
            }
        }
        this.selectedFaces[this._placingFace] = [local.x, local.y, local.z];
        this._placingFace = '';
        this._rebuildFaceMarkers();
        this._refreshFaceButtons();
        this._refreshCursor();
        this._syncPoseRingVisibility();
    }

    _rebuildFaceMarkers() {
        if (!this._object || typeof THREE === 'undefined') return;
        const remove = [];
        this._object.traverse(child => {
            if (child.userData.faceMarker) remove.push(child);
        });
        for (const marker of remove) {
            if (marker.parent) marker.parent.remove(marker);
            marker.geometry?.dispose?.();
            marker.material?.dispose?.();
        }
        const colors = this._faceColors();
        const names = Object.keys(this.selectedFaces || {});
        for (let i = 0; i < names.length; i++) {
            const face = names[i];
            const point = this.selectedFaces[face];
            if (!point) continue;
            const marker = new THREE.Mesh(
                new THREE.SphereGeometry(0.045, 12, 10),
                new THREE.MeshBasicMaterial({ color: colors[face] || 0xffffff, depthTest: false })
            );
            marker.position.set(point[0], point[1], point[2]);
            marker.userData.faceMarker = face;
            marker.renderOrder = 10;
            this._object.add(marker);
        }
    }

    _initGizmo() {
        const canvas = this._modal.querySelector('.model-gizmo-canvas');
        if (typeof RotationGizmo3D === 'undefined' || !canvas) return;
        this._gizmo = new RotationGizmo3D(canvas, {
            sensitivity: 0.5,
            applyDrag: (cur, yawDeg, pitchDeg, rollDeg) => {
                this._nudgeRotation(yawDeg / 0.5, pitchDeg / 0.5, rollDeg / 0.5);
                return { x: this.selectedPitch, y: this.selectedYaw, z: this.selectedRoll };
            },
            onChange: () => {}
        });
        this._gizmo.setRotation(this.selectedPitch, this.selectedYaw, this.selectedRoll);
    }

    _applyCamera() {
        if (!this._camera || typeof Reactor3D === 'undefined') return;
        // aimCamera adds +0.5 to x/z (map-cell centres): -0.5 here means
        // the camera looks at the true origin, where the model is centred.
        Reactor3D.aimCamera(this._camera, { x: -0.5, y: this._viewTargetY || 0, z: -0.5 }, this._view);
    }

    /** Steer the preview to show exactly what the face render will crop. */
    _applyFraming() {
        if (!this._framing || !this._object || typeof THREE === 'undefined') return;
        const height = Math.max(0.2, this._modelHeight || 1.6);
        // The preview centres the model on the origin; the height fraction
        // counts from its feet at -height/2.
        this._viewTargetY = -height / 2 + height * this.selectedView.y;
        const visible = height / this.selectedView.zoom;
        const fov = (this._camera ? this._camera.fov : 40) * Math.PI / 360;
        this._viewGoal.pitch = 8;
        this._viewGoal.distance = Math.max(0.4, (visible / (2 * Math.tan(fov))) * 1.1);
    }

    _applyModelRotation() {
        if (!this._object) return;
        // Rotation is input: without this the idle throttle kept the preview
        // at ten frames a second through a ring drag, which read as lag.
        this._lastInputAt = performance.now();
        this._object.rotation.order = 'YXZ';
        this._object.rotation.set(
            this.selectedPitch * Math.PI / 180,
            this.selectedYaw * Math.PI / 180,
            this.selectedRoll * Math.PI / 180
        );
        this._syncPoseRings();
    }

    /**
     * Rotation rings around the model itself — grab a ring and drag along
     * it. Green turns (yaw), red tips (pitch), blue rolls; each follows the
     * pose like a gimbal, so the ring being dragged always matches the axis
     * it will change. Free-drag posing kept fighting the hand: rotating
     * about camera axes bled every drag into all three angles.
     */
    _buildPoseRings() {
        if (typeof THREE === 'undefined' || !this._scene) return;
        this._disposePoseRings();
        const radius = 1.15;
        const ringRoot = new THREE.Group();
        ringRoot.name = 'pose-rings';
        const makeRing = (axis, color, orient) => {
            const group = new THREE.Group();
            // The arc passing behind the model hides like any solid would;
            // a faint depth-free twin keeps the circle traceable through
            // the silhouette.
            const solid = new THREE.Mesh(
                new THREE.TorusGeometry(radius, 0.02, 8, 64),
                new THREE.MeshBasicMaterial({
                    color, transparent: true, opacity: 0.3, fog: false
                })
            );
            const ghost = new THREE.Mesh(
                solid.geometry,
                new THREE.MeshBasicMaterial({
                    color, transparent: true, opacity: 0.05,
                    depthTest: false, depthWrite: false, fog: false
                })
            );
            ghost.renderOrder = 5;
            orient(solid);
            orient(ghost);
            group.add(solid);
            group.add(ghost);
            ringRoot.add(group);
            return { group, solid, ghost };
        };
        this._rings = {
            root: ringRoot,
            radius,
            yaw: makeRing('yaw', 0x3ddc84, mesh => mesh.rotation.x = Math.PI / 2),
            pitch: makeRing('pitch', 0xff5c5c, mesh => mesh.rotation.y = Math.PI / 2),
            roll: makeRing('roll', 0x5ca8ff, () => {})
        };
        this._scene.add(ringRoot);
        this._syncPoseRings();
        this._syncPoseRingVisibility();
    }

    _disposePoseRings() {
        if (!this._rings) return;
        if (this._rings.root.parent) this._rings.root.parent.remove(this._rings.root);
        this._rings.root.traverse(node => {
            if (node.geometry) node.geometry.dispose();
            if (node.material) node.material.dispose();
        });
        this._rings = null;
    }

    /** Gimbal nesting: pitch follows the turn, roll follows both. */
    _syncPoseRings() {
        if (!this._rings) return;
        const yaw = this.selectedYaw * Math.PI / 180;
        const pitch = this.selectedPitch * Math.PI / 180;
        this._rings.pitch.group.rotation.set(0, yaw, 0);
        this._rings.roll.group.rotation.order = 'YXZ';
        this._rings.roll.group.rotation.set(pitch, yaw, 0);
    }

    /**
     * Rings whisper until touched: dim at rest so they never compete with
     * the model or the face dots, brighter under the pointer, full only
     * while held — when the others fall away so the turn reads clearly.
     */
    _emphasizePoseRing(axis, held) {
        if (!this._rings) return;
        for (const key of ['yaw', 'pitch', 'roll']) {
            const mine = key === axis;
            this._rings[key].solid.material.opacity =
                mine ? (held ? 0.9 : 0.6) : (held && axis ? 0.08 : 0.3);
            this._rings[key].ghost.material.opacity =
                mine ? (held ? 0.14 : 0.08) : (held && axis ? 0.02 : 0.05);
        }
    }

    /** Placing a face dot hides the rings — same palette, different job. */
    _syncPoseRingVisibility() {
        if (this._rings) this._rings.root.visible = !this._placingFace;
    }

    /**
     * The pose ring under the pointer, with its rotation plane, or null.
     * Chosen by SCREEN distance to each ring's drawn circle — a grab lands
     * on the line the eye sees. Fat invisible grab tubes used to decide by
     * ray depth instead, so near ring crossings a click on one ring seized
     * whichever ring's tube sat closer to the camera: a third of direct
     * clicks grabbed a ring visibly away from the pointer.
     */
    _pickPoseRing(event) {
        if (!this._rings || !this._camera || typeof THREE === 'undefined') return null;
        if (!this._rings.root.visible) return null;
        const canvas = this._modal && this._modal.querySelector('.model-preview-canvas');
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        const radius = this._rings.radius;
        const camPos = this._camera.getWorldPosition(new THREE.Vector3());
        const nearest = {};
        for (const key of ['yaw', 'pitch', 'roll']) {
            const q = this._rings[key].group.getWorldQuaternion(new THREE.Quaternion());
            let best = null;
            for (let i = 0; i < 72; i++) {
                const t = (i / 72) * Math.PI * 2;
                const world = (key === 'yaw'
                    ? new THREE.Vector3(radius * Math.cos(t), 0, radius * Math.sin(t))
                    : key === 'pitch'
                        ? new THREE.Vector3(0, radius * Math.cos(t), radius * Math.sin(t))
                        : new THREE.Vector3(radius * Math.cos(t), radius * Math.sin(t), 0)
                ).applyQuaternion(q);
                const v = world.clone().project(this._camera);
                if (v.z > 1) continue;
                const sx = rect.left + (v.x + 1) / 2 * rect.width;
                const sy = rect.top + (1 - v.y) / 2 * rect.height;
                const d = Math.hypot(sx - event.clientX, sy - event.clientY);
                if (!best || d < best.d) best = { d, camDist: world.distanceTo(camPos) };
            }
            if (best && best.d <= 12) nearest[key] = best;
        }
        let axis = null;
        for (const key of Object.keys(nearest)) {
            if (!axis) { axis = key; continue; }
            const a = nearest[axis];
            const b = nearest[key];
            // At a crossing the circles coincide on screen; take the one
            // drawn on top there — otherwise plain nearest wins.
            axis = Math.abs(a.d - b.d) < 4
                ? (b.camDist < a.camDist ? key : axis)
                : (b.d < a.d ? key : axis);
        }
        if (!axis) return null;
        const ring = this._rings[axis];
        // The ring's rotation plane: normal is the ring group's local axis
        // the torus circles, taken to world space.
        const local = axis === 'yaw' ? new THREE.Vector3(0, 1, 0)
            : axis === 'pitch' ? new THREE.Vector3(1, 0, 0)
            : new THREE.Vector3(0, 0, 1);
        const normal = local.applyQuaternion(
            ring.group.getWorldQuaternion(new THREE.Quaternion())).normalize();
        const centre = this._rings.root.getWorldPosition(new THREE.Vector3());
        const start = this._ringPlanePoint(event, normal, centre);
        if (!start) return null;
        return {
            axis, normal, centre,
            startVec: start.sub(centre).normalize(),
            startValue: axis === 'yaw' ? this.selectedYaw
                : axis === 'pitch' ? this.selectedPitch : this.selectedRoll
        };
    }

    _ringPlanePoint(event, normal, centre) {
        const canvas = this._modal && this._modal.querySelector('.model-preview-canvas');
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        const caster = new THREE.Raycaster();
        caster.setFromCamera(ndc, this._camera);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, centre);
        const point = new THREE.Vector3();
        return caster.ray.intersectPlane(plane, point) ? point : null;
    }

    /** Follow the grabbed point around the ring: the model turns with it. */
    _dragPoseRing(event, grab) {
        const point = this._ringPlanePoint(event, grab.normal, grab.centre);
        if (!point) return;
        const vec = point.sub(grab.centre).normalize();
        const delta = Math.atan2(
            grab.normal.dot(new THREE.Vector3().crossVectors(grab.startVec, vec)),
            grab.startVec.dot(vec)
        ) * 180 / Math.PI;
        const value = this._wrapAngle(grab.startValue + delta);
        if (grab.axis === 'yaw') this.selectedYaw = value;
        else if (grab.axis === 'pitch') this.selectedPitch = value;
        else this.selectedRoll = value;
        this._applyModelRotation();
        if (this._gizmo) this._gizmo.setRotation(this.selectedPitch, this.selectedYaw, this.selectedRoll);
        this._syncAngleInputs();
    }

    _disposePreview() {
        this._disposePoseRings();
        this._unwatchPreviewSize?.();
        this._unwatchPreviewSize = null;
        this._previewTextures = [];
        this._disposeModelResources();
        if (this._renderer) {
            this._renderer.dispose();
            const gl = this._renderer.getContext && this._renderer.getContext();
            const lose = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');
            if (lose) lose.loseContext();
        }
        this._renderer = null;
        this._scene = null;
        this._camera = null;
    }

    _disposeModelResources() {
        if (this._object && this._object.parent) this._object.parent.remove(this._object);
        if (typeof ModelPreview3D !== 'undefined' && ModelPreview3D.disposeObject) {
            ModelPreview3D.disposeObject(this._object, this._template);
        }
        this._object = null;
        this._template = null;
    }

    _setMessage(text) {
        const message = this._modal && this._modal.querySelector('.model-preview-message');
        if (!message) return;
        if (text) {
            message.textContent = text;
            message.style.display = 'flex';
        } else {
            message.textContent = '';
            message.style.display = 'none';
        }
    }

    async _drawPreview() {
        const canvas = this._modal && this._modal.querySelector('.model-preview-canvas');
        if (!canvas) return;
        this._previewGen = (this._previewGen || 0) + 1;
        const gen = this._previewGen;
        if (!this.selectedName) {
            this._disposePreview();
            this._setMessage(this._t('None'));
            return;
        }
        this._setMessage('');
        const ready = await this._ensureThree();
        if (gen !== this._previewGen || !this._modal) return;
        if (!ready || typeof THREE === 'undefined' || typeof Reactor3D === 'undefined') {
            this._setMessage(this.selectedName);
            return;
        }
        const filePath = this._modelPath();
        const fs = require('fs');
        // A model that cannot be shown takes the one before it off the preview: left there, it stood under the
        // new name, and the rings and OK acted on the wrong model.
        const clearShown = () => {
            this._disposePoseRings();
            this._disposeModelResources();
            this._previewDirty = true;
        };
        if (!fs.existsSync(filePath)) {
            clearShown();
            this._setMessage(this._t('None'));
            return;
        }
        try {
            const data = (typeof RREncryptedAssets !== 'undefined' && RREncryptedAssets.readAssetBytesAsync)
                ? await RREncryptedAssets.readAssetBytesAsync(filePath)
                : fs.readFileSync(filePath);
            if (!data) { clearShown(); this._setMessage(this._t('None')); return; }
            const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
            const path = require('path');
            const baseUrl = 'file://' + path.dirname(filePath).replace(/\\/g, '/') + '/';
            const beforeBuild = () => {
                if (gen !== this._previewGen || !this._modal) {
                    throw new Error('The model preview was superseded.');
                }
            };
            const template = Reactor3D.readModelAsync
                ? await Reactor3D.readModelAsync(buffer, this.selectedExt, baseUrl, this.selectedTexture, { beforeBuild })
                : Reactor3D.readModel(buffer, this.selectedExt, baseUrl, this.selectedTexture);
            if (gen !== this._previewGen || !this._modal) {
                if (typeof ModelPreview3D !== 'undefined') ModelPreview3D.disposeObject(template);
                return;
            }
            if (!this._renderer) {
                this._scene = new THREE.Scene();
                ModelPreview3D.updateBackground(this._scene);
                this._camera = Reactor3D.createCamera({ fov: 40 });
                this._renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
                this._renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
                if (THREE.SRGBColorSpace) this._renderer.outputColorSpace = THREE.SRGBColorSpace;
                // Measured on a reported resize, not every frame: reading the
                // rectangle forces a layout the idle loop has no use for.
                let sizeDirty = true;
                this._previewDirty = true;
                this._unwatchPreviewSize?.();
                this._unwatchPreviewSize = ModelPreview3D.watchSize(canvas, () => { sizeDirty = true; });
                const tick = () => {
                    if (!this._renderer || !this._modal) return;
                    if (sizeDirty || !this._unwatchPreviewSize) {
                        sizeDirty = false;
                        const rect = canvas.getBoundingClientRect();
                        const width = Math.max(1, Math.round(rect.width));
                        const height = Math.max(1, Math.round(rect.height));
                        const pixelRatio = this._renderer.getPixelRatio();
                        const bufferWidth = Math.floor(width * pixelRatio);
                        const bufferHeight = Math.floor(height * pixelRatio);
                        if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
                            this._renderer.setSize(width, height, false);
                            this._camera.aspect = width / height;
                            this._camera.updateProjectionMatrix();
                            this._previewDirty = true;
                        }
                    }
                    const theme = ModelPreview3D.themeKey();
                    if (theme !== this._previewTheme) { this._previewTheme = theme; this._previewDirty = true; }
                    const textureVersion = ModelPreview3D.textureVersionSum(this._previewTextures);
                    if (textureVersion !== this._previewTextureVersion) {
                        this._previewTextureVersion = textureVersion;
                        this._previewDirty = true;
                    }
                    {
                        const now = performance.now();
                        const dt = Math.min(0.1, (now - (this._viewEaseAt || now)) / 1000);
                        this._viewEaseAt = now;
                        const k = 1 - Math.exp(-dt / 0.07);
                        this._view.yaw += (this._viewGoal.yaw - this._view.yaw) * k;
                        this._view.pitch += (this._viewGoal.pitch - this._view.pitch) * k;
                        this._view.distance += (this._viewGoal.distance - this._view.distance) * k;
                    }
                    this._applyCamera();
                    {
                        // A still preview is not drawn again; orbit, zoom,
                        // any input in the dialog and a fresh model keep the
                        // full rate for a second, and a late texture, a theme
                        // switch or a resize draw one more frame.
                        const now = performance.now();
                        const goalKey = `${this._viewGoal.yaw}|${this._viewGoal.pitch}|${this._viewGoal.distance}`;
                        if (goalKey !== this._lastGoalKey) {
                            this._lastGoalKey = goalKey;
                            this._lastInputAt = now;
                        }
                        const easing = Math.abs(this._viewGoal.yaw - this._view.yaw) > 0.01
                            || Math.abs(this._viewGoal.pitch - this._view.pitch) > 0.01
                            || Math.abs(this._viewGoal.distance - this._view.distance) > 0.001;
                        const active = easing || (Number.isFinite(this._lastInputAt) && now - this._lastInputAt < 1000);
                        if (!active && !this._previewDirty) {
                            this._raf = requestAnimationFrame(tick);
                            return;
                        }
                        this._previewDirty = false;
                    }
                    ModelPreview3D.updateBackground(this._scene);
                    if (ModelPreview3D.render(this._renderer, this._scene, this._camera)) this._previewDirty = true;
                    this._raf = requestAnimationFrame(tick);
                };
                this._raf = requestAnimationFrame(tick);
            }
            this._disposePoseRings();
            this._disposeModelResources();
            this._template = template;
            this._lastInputAt = performance.now();
            const model = Reactor3D.cloneModelTemplate
                ? Reactor3D.cloneModelTemplate(template)
                : template.clone(true);
            const extent = template.userData.glbSize || { x: 1, y: 1, z: 1 };
            const span = Math.max(extent.x, extent.y, extent.z, 0.0001);
            const previewScale = 1.6 / span;
            model.scale.setScalar(previewScale);
            // Templates stand feet-at-origin, x/z centred. Centre by the
            // template's measured size: a skinned model's vertices follow
            // bones Box3 cannot see, so measuring the object reads empty
            // and a box-centre left animated models towering off-frame.
            let height = extent.y * previewScale;
            let middle = height / 2;
            // Some skinned exports declare an extent smaller than the mesh
            // they draw; trusting it put the camera on the character's feet.
            // The bind-pose bounds are on the geometry, so Box3 CAN see them —
            // when they stand taller than the declared extent, they win.
            const measured = new THREE.Box3().setFromObject(model);
            if (Number.isFinite(measured.min.y) && Number.isFinite(measured.max.y)
                && measured.max.y - measured.min.y > height + 1e-6) {
                height = measured.max.y - measured.min.y;
                middle = (measured.min.y + measured.max.y) / 2;
            }
            this._modelHeight = height;
            model.position.set(0, -middle, 0);
            this._object = new THREE.Group();
            this._object.add(model);
            ModelPreview3D.isolateLighting(this._object);
            this._buildPoseRings();
            this._applyModelRotation();
            this._rebuildFaceMarkers();
            this._scene.add(this._object);
            // The surface and look the game gives this use: the chosen variant's, or the model's own.
            this._wearVariant();
            // A GLB's images decode after the first draw; their version
            // numbers tell the idle loop when one has landed.
            this._previewTextures = ModelPreview3D.collectTextures(template, this._object);
            this._previewTextureVersion = -1;
            this._previewDirty = true;
            try {
                this._renderer.compile?.(this._scene, this._camera);
                for (const texture of template.userData?.glbTextures || []) {
                    this._renderer.initTexture?.(texture);
                }
            } catch (error) {
                // Shader/texture warm-up is best-effort.
            }
            this._applyCamera();
            this._applyFraming();
            this._setMessage('');
        } catch (error) {
            if (/superseded/i.test(error?.message || '')) return;
            console.error('Reactor3D preview failed.', error);
            if (gen === this._previewGen && this._modal) clearShown();
            this._setMessage(this.selectedName);
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ModelGraphicPicker;
}
