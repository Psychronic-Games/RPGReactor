/**
 * Forge › Icon Generator: pixel-art icons from a few words, put into the project's IconSet or saved one by one.
 *
 * The model is chosen from a list in the toolbar, as the Music Generator's are (IG_MODELS: Solstice 62M now, others
 * later): each with what it is for, its size, and Download or Delete. None comes with the editor. Solstice (the Forge
 * pack `icons-solstice`) draws 32x32 RGBA sprites, a cell of RPG Maker's img/system/IconSet.png (16 icons a row), in a
 * worker on the processor (IconWorker.js): a batch of variations of one prompt at once, each from its own seed.
 *
 * The page (owner, 2026-12-16: "think about the user experience"): the words and the icons drawn in a column on the
 * left; the project's IconSet fills the rest, zoomed to the largest size that fits (1x, 1.5x, 2x, 3x, 4x; Ctrl+wheel). An
 * icon is put in by dragging it onto a cell, by double-clicking it with a cell picked, or with Put in IconSet; the
 * cell under the pointer shows the picked icon faintly first. A used cell is replaced only after asking; Undo puts it
 * back. Save as PNG writes one icon anywhere.
 *
 * The picked icon is flipped or turned before it goes anywhere (a sword drawn pointing right made to point left).
 * Remove clears a cell of the IconSet (Undo puts it back; the icons after it keep their numbers), and Copy from
 * IconSet brings a cell's icon into the list, to flip, keep or put elsewhere.
 *
 * Save Icon keeps the picked icon in the Forge (RRForgeDesigns, forge/icon_generator/designs; Open brings it back), and
 * the Steam Workshop shares it (its kind `icon`): the record holds the icon itself, a 32x32 PNG in base64, beside its
 * words and seed, and its picture is the icon at 8x.
 */
const IG_SIZE = 32, IG_COLS = 16;
/** Subjects to start from: a click puts one in the prompt (in English, as the model reads). */
const IG_IDEAS = ['iron sword', 'magic staff', 'wooden bow', 'battle axe', 'round shield', 'steel helmet', 'leather armor', 'gold ring with ruby',
    'red healing potion', 'blue mana potion', 'emerald gemstone', 'rolled parchment scroll', 'spell book', 'gold coins', 'bread loaf', 'iron key',
    'skull', 'fire flame', 'ice crystal', 'lightning bolt', 'heart', 'treasure chest', 'green herb', 'bomb'];
/** The icon models, as the toolbar's list shows them. */
const IG_MODELS = [
    { id: 'solstice', pack: 'icons-solstice', title: 'Solstice 62M', note: '32x32 pixel-art icons: items, weapons, armor, potions, gems and symbols. Quick on any computer.' }
];
const IG_RECOMMENDED = 'solstice';
/** Zooms of the IconSet: 1.5 makes a cell 48 px, still whole, for a window too narrow for 2. */
const IG_ZOOMS = [1, 1.5, 2, 3, 4];
const IG_DESIGN_VERSION = 1;
const IG_PNG_MAX = 64 * 1024; // a kept icon's PNG in base64: a 32x32 icon is a few KB

/** A kept icon's record, checked (it may come from the Steam Workshop): its words, seed and the icon as RGBA, or null. */
function igCleanRecipe(recipe) {
    const r = recipe && typeof recipe === 'object' ? recipe : {};
    if (typeof r.png !== 'string' || !r.png || r.png.length > IG_PNG_MAX || !/^[A-Za-z0-9+/]+=*$/.test(r.png)) return null;
    let pixels;
    try {
        const png = require('pngjs').PNG.sync.read(Buffer.from(r.png, 'base64'));
        if (png.width !== IG_SIZE || png.height !== IG_SIZE) return null;
        pixels = new Uint8ClampedArray(png.data);
    } catch (_) { return null; }
    return { model: IG_MODELS.some(m => m.id === r.model) ? r.model : null, prompt: typeof r.prompt === 'string' ? r.prompt.slice(0, 500) : '',
        seed: Number.isInteger(r.seed) ? r.seed : null, guidance: Number.isFinite(r.guidance) ? Math.min(8, Math.max(1, r.guidance)) : null, pixels };
}

/** An icon (32x32 RGBA) flipped or turned: 'h' across, 'v' upside down, 'cw' and 'ccw' a quarter turn. */
function igTransform(pixels, how) {
    const out = new Uint8ClampedArray(pixels.length), n = IG_SIZE - 1;
    for (let y = 0; y < IG_SIZE; y++) for (let x = 0; x < IG_SIZE; x++) {
        const [sx, sy] = how === 'h' ? [n - x, y] : how === 'v' ? [x, n - y] : how === 'cw' ? [y, n - x] : [n - y, x];
        const from = (sy * IG_SIZE + sx) * 4, to = (y * IG_SIZE + x) * 4;
        out[to] = pixels[from]; out[to + 1] = pixels[from + 1]; out[to + 2] = pixels[from + 2]; out[to + 3] = pixels[from + 3];
    }
    return out;
}
const IG_TURNS = [
    { how: 'h', title: 'Flip across (face the other way)', svg: '<path d="M12 3v18"/><path d="M9 7 4 12l5 5z"/><path d="M15 7l5 5-5 5z" fill="currentColor"/>' },
    { how: 'v', title: 'Flip upside down', svg: '<path d="M3 12h18"/><path d="M7 9l5-5 5 5z"/><path d="M7 15l5 5 5-5z" fill="currentColor"/>' },
    { how: 'ccw', title: 'Turn left a quarter', svg: '<path d="M4 4v6h6"/><path d="M4.5 10A8 8 0 1 1 6 17"/>' },
    { how: 'cw', title: 'Turn right a quarter', svg: '<path d="M20 4v6h-6"/><path d="M19.5 10A8 8 0 1 0 18 17"/>' }
];

class IconGenerator {
    constructor() {
        this.model = IG_RECOMMENDED;
        this.prompt = 'red healing potion';
        this.count = 8;            // variations a Generate draws
        this.seed = '';            // '' picks new ones each time
        this.guidance = 4;         // how closely it follows the words (the model's own default)
        this.results = [];         // [{ prompt, seed, pixels: Uint8ClampedArray }], newest first
        this.picked = -1;
        this.focus = 'result';     // what the flip and turn buttons, Save as PNG and Save Icon work on: 'result' or 'cell'
        this.cell = -1;            // the IconSet cell picked
        this.zoom = 0;             // 0: the largest that fits
        this.designGroup = '';     // where Save Icon keeps an icon
        this._undo = [];           // [{ index, pixels }] what Put in IconSet replaced
    }

    _t(text, params) {
        let out = window.I18n ? window.I18n.tText(text) : text;
        if (params) for (const k in params) out = out.split('{' + k + '}').join(params[k]);
        return out;
    }
    _dialogTitle() { return window.I18n ? window.I18n.t('menu.iconGenerator') : 'Icon Generator'; }
    _syncProjectPath() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        this.projectPath = project?.path || null;
        return this.projectPath;
    }
    _iconSetPath() { return this.projectPath ? require('path').join(this.projectPath, 'img', 'system', 'IconSet.png') : null; }
    _modelInfo(id = this.model) { return IG_MODELS.find(m => m.id === id) || IG_MODELS[0]; }
    _pack(id = this.model) { return window.RRForgeModels ? RRForgeModels.pack(this._modelInfo(id).pack) : null; }
    /** { installed, missingBytes, bytes, removable } of a model on this computer; `unavailable` outside the desktop editor. */
    _modelStatus(id = this.model) {
        const pack = this._pack(id);
        if (!pack || typeof require !== 'function') return { installed: false, missingBytes: 0, bytes: 0, removable: false, unavailable: true };
        try { const st = RRForgeModels.status(pack); return { ...st, removable: RRForgeModels.removable(pack) }; }
        catch (error) { console.warn('[IconGenerator] model status', error); return { installed: false, missingBytes: 0, bytes: 0, removable: false }; }
    }

    // ── Opening and closing ───────────────────────────────────────────────────
    renderInto(containerEl, projectController) {
        this.projectController = projectController;
        this.root = containerEl;
        if (!this._syncProjectPath()) {
            this.root.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-text-muted); font-size: 12px;">${rrEscapeHtml(this._t('Open a project to use Forge tools.'))}</div>`;
            return;
        }
        if (this._loadedProjectPath !== this.projectPath) {
            this._loadedProjectPath = this.projectPath;
            this.cell = -1; this._undo = []; this._sheet = null; this.designGroup = ''; this._openedDesign = null;
        }
        this._render();
        this._loadSheet();
    }
    detach() {
        if (this._wiring) { this._wiring.abort(); this._wiring = null; }
        // The model holds a few hundred MB in the worker: let it go with the tool.
        if (this._worker) { this._worker.terminate(); this._worker = null; this._ready = null; }
    }

    // ── Drawing the page ─────────────────────────────────────────────────────
    _render() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s));
        this.root.innerHTML = `
            <div class="rr-gen rr-ig" tabindex="-1">
                <div class="rr-sfx-toolbar rr-ig-toolbar">
                    <span class="rr-ig-toolbar-label">${t('Model')}</span>
                    <div class="rr-mg-picker rr-ig-picker">${this._renderPicker()}</div>
                    <button class="rr-btn-chip rr-ig-open" title="${t('Open an icon kept with Save Icon')}">${t('Open')}</button>
                    <label class="rr-c3d-name rr-c3d-group-pick"><span>${t('Group')}</span><select class="rr-select rr-ig-design-group" title="${t('Where Save Icon keeps this icon')}"></select></label>
                    <button class="rr-btn-chip rr-ig-keep" title="${t('Keep the picked icon in the Forge, to open again or share on the Steam Workshop')}">${t('Save Icon')}</button>
                    <span class="rr-ig-status" role="status"></span>
                </div>
                <div class="rr-ig-body">
                    <div class="rr-ig-left">
                        <div class="rr-ig-make">
                            <textarea class="rr-input rr-ig-prompt" rows="2" placeholder="${t('What to draw, in English: a red healing potion, an iron sword…')}">${esc(this.prompt)}</textarea>
                            <div class="rr-ig-ideas">${IG_IDEAS.map(idea => `<button class="rr-btn-chip rr-ig-idea" data-idea="${esc(idea)}" lang="en">${esc(idea)}</button>`).join('')}</div>
                            <div class="rr-ig-settings">
                                <label class="rr-ig-field">${t('Variations')}<select class="rr-select rr-ig-count">${[4, 8, 12, 16].map(n => `<option value="${n}"${n === this.count ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
                                <label class="rr-ig-field" title="${t('The same seed and words give the same icons. Leave it empty for new ones each time.')}">${t('Seed')}<input type="number" class="rr-input rr-ig-seed" min="0" step="1" placeholder="${t('Random')}" value="${esc(this.seed)}"></label>
                                <label class="rr-ig-field rr-ig-follow" title="${t('How closely the icon follows the words: higher is closer, lower is freer.')}">${t('Follow the words')}<input type="range" class="rr-ig-guidance" min="1" max="8" step="0.5" value="${this.guidance}"><span class="rr-ig-guidance-value">${this.guidance}</span></label>
                            </div>
                            <button class="rr-btn-chip rr-sfx-primary rr-ig-generate" title="${t('Draw icons for the words (Ctrl+Enter)')}">${t('Generate')}</button>
                            <div class="rr-vo-meter rr-ig-bar" hidden><span></span></div>
                        </div>
                        <div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('Icons drawn')}</span><span class="rr-gen-head-meta rr-ig-results-count"></span></div>
                        <div class="rr-ig-results rr-accent-scrollbar"></div>
                    </div>
                    <div class="rr-ig-main">
                        <div class="rr-ig-main-bar">
                            <div class="rr-ig-picked"></div>
                            <div class="rr-ig-turns" role="group" aria-label="${t('Flip or turn the picked icon')}">${IG_TURNS.map(b => `<button class="rr-btn-chip rr-ig-turn" data-turn="${b.how}" title="${t(b.title)}" aria-label="${t(b.title)}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${b.svg}</svg></button>`).join('')}</div>
                            <div class="rr-ig-actions">
                                <button class="rr-btn-chip rr-sfx-primary rr-ig-put" title="${t('Write the picked icon into the picked cell of the project\'s IconSet')}">${t('Put in IconSet')}</button>
                                <button class="rr-btn-chip rr-ig-empty" title="${t('Pick the first cell with no icon in it')}">${t('First empty cell')}</button>
                                <button class="rr-btn-chip rr-ig-clear" title="${t('Remove the icon in the picked cell from the IconSet (Delete). The icons after it keep their numbers.')}">${t('Remove')}</button>
                                <button class="rr-btn-chip rr-ig-take" title="${t('Copy the picked cell\'s icon into Icons drawn, to flip it, keep it or put it elsewhere')}">${t('Copy from IconSet')}</button>
                                <button class="rr-btn-chip rr-ig-undo" title="${t('Put back what the last change to the IconSet replaced')}">${t('Undo')}</button>
                                <button class="rr-btn-chip rr-ig-save" title="${t('Save the picked icon as a picture of its own')}">${t('Save as PNG…')}</button>
                            </div>
                            <div class="rr-ig-zoom" title="${t('Zoom (Ctrl+wheel over the IconSet)')}">
                                <button class="rr-btn-chip rr-ig-zoom-out" aria-label="${t('Zoom out')}">−</button>
                                <span class="rr-ig-zoom-value"></span>
                                <button class="rr-btn-chip rr-ig-zoom-in" aria-label="${t('Zoom in')}">+</button>
                                <button class="rr-btn-chip rr-ig-zoom-fit">${t('Fit')}</button>
                            </div>
                        </div>
                        <div class="rr-ig-sheet-wrap rr-accent-scrollbar" tabindex="0">
                            <div class="rr-ig-sheet-box"><canvas class="rr-ig-sheet"></canvas><canvas class="rr-ig-ghost" width="32" height="32" hidden></canvas><div class="rr-ig-hover" hidden></div><div class="rr-ig-cell" hidden></div></div>
                        </div>
                        <div class="rr-ig-hint">${t('Drag an icon onto a cell to put it there, or pick a cell and double-click an icon.')} ${t('Click an icon in the IconSet to flip, turn or save it.')}</div>
                    </div>
                    <div class="rr-c3d-gallery" hidden style="z-index: 3;"></div>
                </div>
            </div>`;
        this._renderResults();
        this._renderPicked();
        this._wire();
        if (window.RRForgeDesigns) RRForgeDesigns.renderGroups(this.root.querySelector('.rr-ig-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
        // The IconSet keeps the largest zoom that fits as the window is resized: a size check twice a second,
        // as the Voiceover Studio's waveforms (the page lives in the Forge's window while this code runs in the editor's,
        // and neither a ResizeObserver nor that window's resize event reaches it there; measured again 2026-12-16).
        const wrap = this.root.querySelector('.rr-ig-sheet-wrap');
        let width = wrap.clientWidth;
        const sizes = setInterval(() => {
            if (!wrap.isConnected) { clearInterval(sizes); return; }
            if (wrap.clientWidth !== width) { width = wrap.clientWidth; if (!this.zoom) this._applyZoom(); }
        }, 500);
        this._wiring.signal.addEventListener('abort', () => clearInterval(sizes));
    }

    /** The model, chosen from a list as the Music Generator's are: what it is for, its size, Download or Delete. */
    _renderPicker() {
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), mb = b => Math.max(1, Math.round(b / 1048576)) + ' MB', m = this._modelInfo(), now = this._modelStatus();
        const badge = o => o.id === IG_RECOMMENDED ? ` <span class="rr-mg-recommended" title="${t('Our pick')}">${t('Recommended')}</span>` : '';
        const dl = this._getting && typeof this._getting === 'object' ? this._getting : null;
        const option = o => {
            const st = this._modelStatus(o.id);
            const active = dl && dl.id === o.id;
            const dlBar = `<div class="rr-mg-mini-wrap" data-dl-bar="${o.id}"${active ? '' : ' hidden'}><div class="rr-mg-mini-bar"><span style="width:${active ? dl.pct.toFixed(1) : 0}%"></span></div><span class="rr-mg-mini-text">${active ? `${dl.doneMb} / ${dl.totalMb} MB · ${Math.round(dl.pct)}%` : ''}</span></div>`;
            const right = st.unavailable ? `<span class="rr-mg-ready">${t('Desktop editor only')}</span>`
                : !st.installed ? `<div class="rr-mg-dl-stack"><button class="rr-btn-chip rr-mg-get" data-get="${o.id}"${active ? ' disabled' : ''} title="${t('Download it to this computer, once')}">${t('Download')} (${mb(st.missingBytes)})</button>${dlBar}</div>`
                : `<span class="rr-mg-ready">${mb(st.bytes)}</span>${st.removable ? `<button class="rr-btn-chip rr-mg-delete" data-delete="${o.id}" title="${t('Delete it from this computer to free the space (it can be downloaded again)')}">${t('Delete')}</button>` : ''}`;
            return `<div class="rr-mg-option${o.id === this.model ? ' is-on' : ''}" role="option" aria-selected="${o.id === this.model}" data-model="${o.id}" tabindex="-1">
                <div class="rr-mg-option-text"><span class="rr-mg-model-name">${esc(o.title)}${badge(o)}</span><span class="rr-mg-model-note">${t(o.note)}</span></div>
                <div class="rr-mg-option-state">${right}</div></div>`;
        };
        const label = this._getting ? esc(this._t('Downloading… {p}%', { p: this._getting.pct || 0 }))
            : now.unavailable ? t('Desktop editor only') : !now.installed ? `${t('Not downloaded')} (${mb(now.missingBytes)})` : '';
        return `<div class="rr-mg-pick-wrap"><button class="rr-input rr-mg-pick" aria-haspopup="listbox" aria-expanded="false"><span class="rr-mg-model-name">${esc(m.title)}${badge(m)}</span>${label ? `<span class="rr-mg-pick-state">${label}</span>` : ''}<span class="rr-mg-pick-arrow">▾</span></button>
            <div class="rr-mg-menu" role="listbox" aria-label="${t('Model')}" hidden>${IG_MODELS.map(option).join('')}</div></div>`;
    }
    _refreshModel() {
        const box = this.root && this.root.querySelector('.rr-ig-picker'); if (!box) return;
        const open = !box.querySelector('.rr-mg-menu')?.hidden;
        box.innerHTML = this._renderPicker();
        if (open) this._openPicker(true);
        const generate = this.root.querySelector('.rr-ig-generate');
        if (generate) generate.disabled = !!this._busy;
    }
    _openPicker(open) {
        const box = this.root && this.root.querySelector('.rr-ig-picker'), menu = box && box.querySelector('.rr-mg-menu'), button = box && box.querySelector('.rr-mg-pick');
        if (!menu || !button) return;
        menu.hidden = !open; button.setAttribute('aria-expanded', String(open));
        if (open) (menu.querySelector('.is-on') || menu.firstElementChild)?.focus();
    }

    _renderResults() {
        const box = this.root && this.root.querySelector('.rr-ig-results'); if (!box) return;
        const count = this.root.querySelector('.rr-ig-results-count'); if (count) count.textContent = this.results.length ? String(this.results.length) : '';
        if (!this.results.length) { box.innerHTML = `<div class="rr-ig-empty-note">${rrEscapeHtml(this._t('Icons you generate show here. Click one to pick it.'))}</div>`; return; }
        box.innerHTML = this.results.map((r, i) => `<button class="rr-ig-result${i === this.picked ? ' is-picked' : ''}" data-result="${i}" draggable="true" title="${rrEscapeHtml(this._resultText(r))}"><canvas width="${IG_SIZE}" height="${IG_SIZE}"></canvas></button>`).join('');
        box.querySelectorAll('.rr-ig-result').forEach((el, i) => el.querySelector('canvas').getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(this.results[i].pixels), IG_SIZE, IG_SIZE), 0, 0));
    }
    /** What an icon in the list is: its words and seed, or the IconSet cell it was copied from. */
    _resultText(r) { return r.from !== undefined ? this._t('Icon {n} of the IconSet', { n: r.from }) : (r.prompt || '') + (r.seed !== null && r.seed !== undefined ? ' · ' + this._t('seed') + ' ' + r.seed : ''); }
    _resultLabel(r) {
        if (r.from !== undefined || r.seed === null || r.seed === undefined) return rrEscapeHtml(this._resultText(r));
        return `${rrEscapeHtml(r.prompt)}<span class="rr-ig-muted"> · ${rrEscapeHtml(this._t('seed'))} ${r.seed}</span>`;
    }
    /**
     * The icon being worked on (flipped, turned, saved as a PNG or kept): the IconSet cell last clicked, when it holds an
     * icon (owner, 2026-12-16: an icon already in the sheet is edited as freely as one drawn here), else the icon picked
     * in the list. A cell's is { from, pixels }, its pixels copied out of the sheet.
     */
    _current() {
        if (this.focus === 'cell' && this.cell >= 0 && this._sheet && this._cellUsed(this.cell)) return { prompt: '', seed: null, from: this.cell, pixels: this._cellPixels(this.cell), cell: true };
        return this.results[this.picked] || null;
    }
    /** The icon worked on, at its own size and larger, what it is, and the cell Put in IconSet writes. */
    _renderPicked() {
        const box = this.root && this.root.querySelector('.rr-ig-picked'); if (!box) return;
        const pick = this.results[this.picked], r = this._current();
        const put = this.root.querySelector('.rr-ig-put'); if (put) put.disabled = !pick || this.cell < 0 || !this._sheet;
        for (const sel of ['.rr-ig-save', '.rr-ig-keep']) { const b = this.root.querySelector(sel); if (b) b.disabled = !r; }
        for (const b of this.root.querySelectorAll('.rr-ig-turn')) b.disabled = !r;
        const used = this.cell >= 0 && this._cellUsed(this.cell);
        for (const sel of ['.rr-ig-clear', '.rr-ig-take']) { const b = this.root.querySelector(sel); if (b) b.disabled = !used; }
        const undo = this.root.querySelector('.rr-ig-undo'); if (undo) undo.disabled = !this._undo.length;
        const cell = this.cell >= 0 && this._sheet ? `<span class="rr-ig-cell-label">${rrEscapeHtml(this._t('Icon {n}', { n: this.cell }) + (this._cellUsed(this.cell) ? '' : ' · ' + this._t('empty')))}</span>` : '';
        if (!r) { box.innerHTML = `<span class="rr-ig-empty-note">${rrEscapeHtml(this._t('Pick an icon on the left, then a cell here.'))}</span>${cell}`; this._ghostIcon(); return; }
        const text = r.cell ? `${rrEscapeHtml(this._t('Icon {n} of the IconSet', { n: r.from }))}<br><span class="rr-ig-muted">${rrEscapeHtml(this._t(pick ? 'Flip or turn it here. Put in IconSet replaces it with the icon picked on the left.' : 'Flip or turn it here, or save it.'))}</span>`
            : `${this._resultLabel(r)}${cell ? '<br>' + cell : ''}`;
        box.innerHTML = `<canvas class="rr-ig-picked-1" width="32" height="32"></canvas><canvas class="rr-ig-picked-2" width="32" height="32"></canvas><span class="rr-ig-picked-text">${text}</span>`;
        for (const c of box.querySelectorAll('canvas')) c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.pixels), IG_SIZE, IG_SIZE), 0, 0);
        this._ghostIcon();
    }
    /** The picked icon, drawn faintly over the cell under the pointer (not while a cell's own icon is worked on). */
    _ghostIcon() {
        const ghost = this.root && this.root.querySelector('.rr-ig-ghost'); if (!ghost) return;
        const cur = this._current(), r = cur && !cur.cell ? cur : null;
        const ctx = ghost.getContext('2d'); ctx.clearRect(0, 0, IG_SIZE, IG_SIZE);
        if (r) ctx.putImageData(new ImageData(new Uint8ClampedArray(r.pixels), IG_SIZE, IG_SIZE), 0, 0);
        else ghost.hidden = true;
    }

    // ── The project's IconSet ────────────────────────────────────────────────
    // Its pixels are kept exactly as the file holds them (pngjs) and only the cell written changes: a canvas keeps
    // colours premultiplied by alpha, and a sheet written back through one changed the soft edges of every other icon
    // (1,570 of the Demo's 2,048 cells, 2026-12-16). The canvas on the page only shows it.
    /** Reads img/system/IconSet.png (a project with none starts with a blank 16 x 16 sheet). */
    _loadSheet() {
        const file = this._iconSetPath(); if (!file) return;
        const fs = require('fs'), { PNG } = require('pngjs');
        try { this._sheet = fs.existsSync(file) ? PNG.sync.read(fs.readFileSync(file)) : null; }
        catch (error) { console.warn('[IconGenerator] IconSet.png', error); this._sheet = null; this._status(this._t('IconSet.png could not be read: {error}', { error: error.message })); }
        if (!this._sheet) this._sheet = IconGenerator.blankSheet(IG_SIZE * IG_COLS, IG_SIZE * 16);
        this._drawSheet();
    }
    static blankSheet(width, height) { const { PNG } = require('pngjs'); const png = new PNG({ width, height }); png.data.fill(0); return png; }
    _drawSheet() {
        const canvas = this.root && this.root.querySelector('.rr-ig-sheet'); if (!canvas || !this._sheet) return;
        canvas.width = this._sheet.width; canvas.height = this._sheet.height;
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(this._sheet.data), this._sheet.width, this._sheet.height), 0, 0);
        this._applyZoom();
    }
    /** The zoom in use: the one chosen, else the largest of IG_ZOOMS whose sheet fits the space across. */
    _zoomNow() {
        if (this.zoom) return this.zoom;
        const wrap = this.root && this.root.querySelector('.rr-ig-sheet-wrap'), width = this._sheet ? this._sheet.width : IG_SIZE * IG_COLS;
        const room = wrap ? wrap.clientWidth - 14 : width;
        return IG_ZOOMS.filter(z => z === 1 || width * z <= room).pop();
    }
    _applyZoom() {
        const canvas = this.root && this.root.querySelector('.rr-ig-sheet'); if (!canvas || !this._sheet) return;
        const z = this._zoomNow(), box = this.root.querySelector('.rr-ig-sheet-box');
        canvas.style.width = this._sheet.width * z + 'px'; canvas.style.height = this._sheet.height * z + 'px';
        if (box) { box.style.width = canvas.style.width; box.style.height = canvas.style.height; }
        const cell = IG_SIZE * z + 'px';
        for (const sel of ['.rr-ig-hover', '.rr-ig-cell', '.rr-ig-ghost']) { const el = this.root.querySelector(sel); if (el) { el.style.width = cell; el.style.height = cell; } }
        const value = this.root.querySelector('.rr-ig-zoom-value'); if (value) value.textContent = z + '×';
        const fit = this.root.querySelector('.rr-ig-zoom-fit'); if (fit) fit.setAttribute('aria-pressed', String(!this.zoom));
        this._showCell();
    }
    _setZoom(step) {
        const now = this._zoomNow(), at = IG_ZOOMS.indexOf(now);
        const next = step === 0 ? 0 : IG_ZOOMS[Math.max(0, Math.min(IG_ZOOMS.length - 1, (at < 0 ? 0 : at) + step))];
        if (next === this.zoom) return;
        this.zoom = next;
        this._applyZoom();
        this._scrollToCell();
    }
    _place(el, index) {
        const z = this._zoomNow(), cols = this._cols();
        el.style.left = (index % cols) * IG_SIZE * z + 'px'; el.style.top = Math.floor(index / cols) * IG_SIZE * z + 'px';
    }
    _cols() { return this._sheet ? (this._sheet.width / IG_SIZE | 0) : IG_COLS; }
    _cells() { return this._sheet ? this._cols() * (this._sheet.height / IG_SIZE | 0) : 0; }
    /** The cell's 32x32 RGBA, copied out of the sheet. */
    _cellPixels(index) {
        const cols = this._cols(), x0 = (index % cols) * IG_SIZE, y0 = Math.floor(index / cols) * IG_SIZE, w = this._sheet.width;
        const out = new Uint8ClampedArray(IG_SIZE * IG_SIZE * 4);
        for (let y = 0; y < IG_SIZE; y++) out.set(this._sheet.data.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + IG_SIZE) * 4), y * IG_SIZE * 4);
        return out;
    }
    _cellUsed(index) {
        if (!this._sheet || index >= this._cells()) return false;
        const px = this._cellPixels(index);
        for (let i = 3; i < px.length; i += 4) if (px[i] > 0) return true;
        return false;
    }
    _showCell() {
        const mark = this.root && this.root.querySelector('.rr-ig-cell');
        if (!mark || !this._sheet) return;
        mark.hidden = this.cell < 0;
        if (this.cell >= 0) this._place(mark, this.cell);
        this._renderPicked();
    }
    _cellAt(event) {
        const canvas = this.root.querySelector('.rr-ig-sheet'), box = canvas.getBoundingClientRect(), size = IG_SIZE * this._zoomNow();
        const cols = this._cols(), c = Math.floor((event.clientX - box.left) / size), r = Math.floor((event.clientY - box.top) / size);
        if (c < 0 || r < 0 || c >= cols || r * IG_SIZE >= this._sheet.height) return -1;
        return r * cols + c;
    }
    /** Writes the sheet back to img/system/IconSet.png, every pixel as it was but the cells written. */
    _writeSheet() {
        const { PNG } = require('pngjs'), file = this._iconSetPath(), fs = require('fs'), path = require('path');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, PNG.sync.write(this._sheet));
        window.dispatchEvent(new CustomEvent('rr-iconset-changed', { detail: { file } }));
    }
    /** Puts `pixels` into cell `index`; returns what was there. */
    _setCell(index, pixels) {
        const before = this._cellPixels(index), cols = this._cols(), x0 = (index % cols) * IG_SIZE, y0 = Math.floor(index / cols) * IG_SIZE, w = this._sheet.width;
        for (let y = 0; y < IG_SIZE; y++) this._sheet.data.set(pixels.subarray ? pixels.subarray(y * IG_SIZE * 4, (y + 1) * IG_SIZE * 4) : pixels.slice(y * IG_SIZE * 4, (y + 1) * IG_SIZE * 4), ((y0 + y) * w + x0) * 4);
        return before;
    }
    async _put() {
        const r = this.results[this.picked]; if (!r || this.cell < 0 || !this._sheet) return;
        if (this._cellUsed(this.cell) && !(await RRDialog.confirm(this._t('Icon {n} already has an icon. Replace it?', { n: this.cell }), { title: this._dialogTitle(), ok: this._t('Replace'), kind: 'warning' }))) return;
        if (this.cell >= this._cells()) this._grow();
        const before = this._setCell(this.cell, r.pixels);
        try { this._writeSheet(); } catch (error) { this._setCell(this.cell, before); this._status(this._t('IconSet.png could not be saved: {error}', { error: error.message })); return; }
        this._undo.push({ index: this.cell, pixels: before });
        this._drawSheet();
        this._status(this._t('Icon {n} saved to IconSet.png.', { n: this.cell }));
        window.RRAchievements?.earn('FORGE_ICON');
    }
    _undoPut() {
        const last = this._undo.pop(); if (!last || !this._sheet) return;
        this._setCell(last.index, last.pixels);
        try { this._writeSheet(); } catch (error) { this._status(this._t('IconSet.png could not be saved: {error}', { error: error.message })); }
        this.cell = last.index;
        this._drawSheet();
        this._status(this._t('Icon {n} put back.', { n: last.index }));
    }
    /** Clears the picked cell (Undo puts it back). The icons after it keep their numbers: the Database names icons by number. */
    _clearCell() {
        if (this.cell < 0 || !this._sheet || !this._cellUsed(this.cell)) return;
        const before = this._setCell(this.cell, new Uint8ClampedArray(IG_SIZE * IG_SIZE * 4));
        try { this._writeSheet(); } catch (error) { this._setCell(this.cell, before); this._status(this._t('IconSet.png could not be saved: {error}', { error: error.message })); return; }
        this._undo.push({ index: this.cell, pixels: before });
        this._drawSheet();
        this._status(this._t('Icon {n} removed from IconSet.png. Undo puts it back.', { n: this.cell }));
    }
    /** The picked cell's icon, first in Icons drawn and picked. */
    _takeCell() {
        if (this.cell < 0 || !this._sheet || !this._cellUsed(this.cell)) return;
        this.results.unshift({ prompt: '', seed: null, from: this.cell, pixels: this._cellPixels(this.cell) });
        this.results.length = Math.min(this.results.length, 96);
        this.picked = 0; this.focus = 'result';
        this._renderResults(); this._renderPicked();
    }
    /**
     * Flips or turns the icon worked on (IG_TURNS); doing the same again, or the opposite turn, undoes it. A cell's icon
     * is written into IconSet.png at once, and Undo also puts it back.
     */
    _turn(how) {
        const r = this._current(); if (!r) return;
        if (r.cell) {
            const before = this._setCell(r.from, igTransform(r.pixels, how));
            try { this._writeSheet(); } catch (error) { this._setCell(r.from, before); this._status(this._t('IconSet.png could not be saved: {error}', { error: error.message })); return; }
            this._undo.push({ index: r.from, pixels: before });
            this._drawSheet();
            this._status(this._t('Icon {n} changed in IconSet.png. Undo puts it back.', { n: r.from }));
            return;
        }
        r.pixels = igTransform(r.pixels, how);
        this._renderResults(); this._renderPicked();
    }
    /** The sheet one row taller (every cell was used). */
    _grow() {
        const { PNG } = require('pngjs'), old = this._sheet, grown = new PNG({ width: old.width, height: old.height + IG_SIZE });
        grown.data.fill(0); old.data.copy(grown.data, 0);
        this._sheet = grown;
    }
    _firstEmpty() {
        if (!this._sheet) return;
        const total = this._cells();
        this.focus = 'result';
        for (let i = 1; i < total; i++) if (!this._cellUsed(i)) { this.cell = i; this._showCell(); this._scrollToCell(); return; }
        // Every cell used: the next is in a new row, made when an icon is put there.
        this._grow(); this.cell = total;
        this._drawSheet(); this._scrollToCell();
    }
    _scrollToCell() {
        const wrap = this.root && this.root.querySelector('.rr-ig-sheet-wrap'); if (!wrap || this.cell < 0 || !this._sheet) return;
        const z = this._zoomNow(), y = Math.floor(this.cell / this._cols()) * IG_SIZE * z;
        if (y < wrap.scrollTop || y + IG_SIZE * z > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = Math.max(0, y - wrap.clientHeight / 2);
    }
    _saveOne() {
        const r = this._current(); if (!r) return;
        const { PNG } = require('pngjs'), png = new PNG({ width: IG_SIZE, height: IG_SIZE });
        png.data = Buffer.from(r.pixels);
        const data = PNG.sync.write(png);
        const name = ((r.prompt || '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || (r.from !== undefined ? 'icon-' + r.from : 'icon')) + '.png';
        const start = require('path').join(this.projectPath, 'img', 'pictures');
        RRForgeSaveAs.pick(name, start, '.png', target => {
            try { require('fs').writeFileSync(target, data); this._status(this._t('Saved {file}.', { file: require('path').basename(target) })); }
            catch (error) { this._status(this._t('Could not save it: {error}', { error: error.message })); }
        });
    }

    // ── Kept icons (Save Icon, Open; the Steam Workshop's Icon) ───────────────
    _designsDir() { return this.projectPath ? require('path').join(this.projectPath, 'forge', 'icon_generator', 'designs') : null; }
    _pngBytes(pixels) { const { PNG } = require('pngjs'), png = new PNG({ width: IG_SIZE, height: IG_SIZE }); png.data = Buffer.from(pixels); return PNG.sync.write(png); }
    /** The kept icon's picture, for Open and the Workshop: the icon at 8x, each pixel a square, on the Forge's dark. */
    _designPicture(pixels) {
        const { PNG } = require('pngjs'), scale = 8, size = IG_SIZE * scale, png = new PNG({ width: size, height: size });
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const from = ((y / scale | 0) * IG_SIZE + (x / scale | 0)) * 4, to = (y * size + x) * 4, a = pixels[from + 3] / 255;
            const back = ((x >> 4) + (y >> 4)) % 2 ? 0x1d : 0x17; // a faint check where the icon is clear
            for (let k = 0; k < 3; k++) png.data[to + k] = Math.round(pixels[from + k] * a + back * (1 - a));
            png.data[to + 3] = 255;
        }
        return PNG.sync.write(png);
    }
    /** Keep the picked icon in the Forge, named (by default) by its words. */
    async saveDesign() {
        const r = this._current(); if (!r || !this._designsDir()) { this._status(this._t('Pick an icon first.')); return false; }
        const t = (s, v) => this._t(s, v);
        const suggest = this._openedDesign && this._openedDesign.picked === r ? this._openedDesign.name : (r.prompt || (r.from !== undefined ? 'Icon ' + r.from : 'Icon')).replace(/\b\w/g, c => c.toUpperCase()).slice(0, 40);
        const name = RRForgeDesigns.folderName(await RRDialog.prompt(this._t('Name this icon:'), { title: this._t('Save Icon'), value: suggest }));
        if (!name) return false;
        const group = this.designGroup || '';
        const recipe = { model: r.from !== undefined ? null : this.model, prompt: r.prompt || '', seed: Number.isInteger(r.seed) ? r.seed : null, guidance: r.guidance || this.guidance, png: this._pngBytes(r.pixels).toString('base64') };
        try {
            const opened = this._openedDesign && this._openedDesign.picked === r ? this._openedDesign : null;
            const kept = await RRForgeDesigns.save(this._designsDir(), group, name, { builder: 'icon', version: IG_DESIGN_VERSION, recipe }, this._designPicture(r.pixels), opened, t);
            if (!kept) return false;
            this._openedDesign = { group, name, picked: r };
            if (this.root) RRForgeDesigns.renderGroups(this.root.querySelector('.rr-ig-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
            this._status(this._t('Icon {name} saved. Open brings it back; the Steam Workshop can share it.', { name }));
            return true;
        } catch (error) { console.error('[IconGenerator] save icon', error); this._status(this._t('{name} could not be saved.', { name })); return false; }
    }
    /** Open the icon `name` of `group` ('' for none): first in Icons drawn, picked, its words back in the box. Public: the Workshop calls it. */
    openDesign(group, name) {
        group = typeof group === 'string' ? group : '';
        const plain = v => typeof v === 'string' && v === RRForgeDesigns.folderName(v) && v !== '.' && v !== '..';
        try {
            this._syncProjectPath();
            const dir = this._designsDir();
            if (!dir || (group && !plain(group)) || !plain(name) || !name) throw new Error('no such icon');
            const data = RRForgeDesigns.read(dir, group, name);
            if (!data || typeof data !== 'object' || data.builder !== 'icon') throw new Error('not an icon');
            const r = igCleanRecipe(data.recipe); if (!r) throw new Error('its picture could not be read');
            const item = { prompt: r.prompt, seed: r.seed, guidance: r.guidance, pixels: r.pixels };
            this.results.unshift(item); this.results.length = Math.min(this.results.length, 96);
            this.picked = 0; this.focus = 'result';
            if (r.prompt) this.prompt = r.prompt;
            if (r.guidance !== null) this.guidance = r.guidance;
            if (r.model) this.model = r.model;
            this.designGroup = group;
            this._openedDesign = { group, name, picked: item };
            if (this.root && this.root.querySelector('.rr-ig')) { this._render(); this._drawSheet(); }
            this._status(this._t('Opened {name}.', { name }));
            return true;
        } catch (error) { console.error('[IconGenerator] open icon', error); this._status(this._t('{name} could not be opened.', { name: String(name || '') })); return false; }
    }
    _showGallery() {
        const box = this.root && this.root.querySelector('.rr-c3d-gallery'), dir = this._designsDir();
        if (!box || !dir) return;
        const t = (s, v) => this._t(s, v);
        box.innerHTML = `<div class="rr-c3d-gallery-head"><span>${rrEscapeHtml(this._t('Open a saved icon'))}</span><button class="rr-c3d-remove" data-close title="${rrEscapeHtml(this._t('Close'))}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(dir, null, { noDesigns: this._t('No icons kept yet. Save Icon keeps the picked icon here.') }, t)}</div>`;
        box.hidden = false;
        const doc = this.root.ownerDocument;
        if (this._closeGallery) this._closeGallery();
        const close = () => { box.hidden = true; doc.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        doc.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        box.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const remove = e.target.closest('[data-delete]');
            if (remove) { RRForgeDesigns.remove(dir, remove.dataset.group || '', remove.dataset.delete, t).then(done => { if (done) this._showGallery(); }); return; }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card || card.dataset.kind !== 'design') return;
            close();
            this.openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    // ── The model ────────────────────────────────────────────────────────────
    async _download(id) {
        if (this._getting) return;
        this.model = id;
        const pack = this._pack(id);
        const totalEst = Math.max(1, Math.round((RRForgeModels.status(pack).missingBytes || 1) / 1048576));
        this._getting = { id, pct: 0, doneMb: 0, totalMb: totalEst };
        this._refreshModel();
        try {
            await RRForgeModels.download(pack, { onProgress: p => {
                const pct = Math.min(100, Math.max(0, 100 * p.done / Math.max(1, p.total)));
                const doneMb = Math.round(p.done / 1048576), totalMb = Math.max(1, Math.round(p.total / 1048576));
                Object.assign(this._getting, { pct, doneMb, totalMb });
                const mini = this.root?.querySelector(`[data-dl-bar="${id}"]`);
                if (mini) {
                    mini.hidden = false;
                    const fill = mini.querySelector('.rr-mg-mini-bar > span'), txt = mini.querySelector('.rr-mg-mini-text');
                    if (fill) fill.style.width = pct.toFixed(1) + '%';
                    if (txt) txt.textContent = `${doneMb} / ${totalMb} MB · ${Math.round(pct)}%`;
                }
                const state = this.root?.querySelector('.rr-ig-picker .rr-mg-pick-state');
                if (state) state.textContent = this._t('Downloading… {p}%', { p: Math.round(pct) });
            } });
            this._getting = null;
            this._status(this._t('The icon model is ready.'));
        } catch (error) {
            this._getting = null;
            this._status(this._t('The icon model could not be downloaded: {error}', { error: error.message }));
        }
        this._refreshModel();
    }
    async _deleteModel(id) {
        const m = this._modelInfo(id), pack = this._pack(id), mb = Math.round(RRForgeModels.bytes(pack) / 1048576);
        if (!(await RRDialog.confirm(this._t('Delete {name} from this computer? It frees {mb} MB; you can download it again whenever you want it.', { name: m.title, mb }), { title: this._dialogTitle(), ok: this._t('Delete'), kind: 'warning' }))) return;
        if (this._worker) { this._worker.terminate(); this._worker = null; this._ready = null; }
        try { const freed = RRForgeModels.remove(pack); this._status(this._t('{name} deleted: {mb} MB freed.', { name: m.title, mb: Math.round(freed / 1048576) })); }
        catch (error) { this._status(this._t('Could not delete it: {error}', { error: error.message })); }
        this._refreshModel();
    }
    /** The worker, with the model loaded into it (once): its files read here, handed over. */
    _engine() {
        if (this._ready) return this._ready;
        const pack = this._pack(), fs = require('fs');
        const read = name => { const file = RRForgeModels.locate(pack, name); if (!file) throw new Error(name + ' is missing'); return file; };
        const buffer = file => { const b = fs.readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
        // All but two of the computer's threads, at most 8: 8 icons took 37 s on 2 threads, 20 s on 4 and 12 s on 8 (desktop).
        const threads = IconGenerator.threads || Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
        const worker = new Worker(`src/forge/IconGenerator/IconWorker.js?threads=${threads}`, { type: 'module' });
        const waiting = new Map();
        let next = 1;
        worker.onmessage = e => {
            const m = e.data;
            if (m.type === 'step') { this._progress(m.step / m.of); return; }
            const w = waiting.get(m.id); if (!w) return;
            waiting.delete(m.id);
            if (m.type === 'error') w.reject(new Error(m.error)); else w.resolve(m);
        };
        worker.onerror = e => { for (const w of waiting.values()) w.reject(new Error(e.message || 'The icon worker stopped')); waiting.clear(); };
        const ask = (message, transfer = []) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); worker.postMessage({ ...message, id }, transfer); });
        this._worker = worker;
        const model = buffer(read('model.onnx')), encoder = buffer(read('encoder.onnx'));
        this._ready = ask({ type: 'load', model, encoder, tokenizer: fs.readFileSync(read('tokenizer.json'), 'utf8'), tokenizerConfig: fs.readFileSync(read('tokenizer_config.json'), 'utf8') }, [model, encoder])
            .then(() => ({ ask }));
        this._ready.catch(() => { this._ready = null; if (this._worker === worker) { worker.terminate(); this._worker = null; } });
        return this._ready;
    }
    _progress(fraction) {
        const bar = this.root && this.root.querySelector('.rr-ig-bar'); if (!bar) return;
        bar.hidden = fraction >= 1;
        bar.querySelector('span').style.width = (100 * fraction).toFixed(1) + '%';
    }
    async _generate() {
        if (this._busy) return;
        const prompt = this.prompt.trim();
        if (!prompt) { this._status(this._t('Type what to draw first.')); return; }
        // No model yet: its list opens, its Download in reach.
        if (!this._modelStatus().installed) { this._status(this._t('Download the icon model first.')); this._openPicker(true); return; }
        const seed = this.seed !== '' && Number.isFinite(Number(this.seed)) ? Math.floor(Number(this.seed)) : Math.floor(Math.random() * 2147483647);
        this._busy = true; this._refreshModel(); this._progress(0);
        this._status(this._t(this._ready ? 'Drawing…' : 'Loading the icon model…'));
        try {
            const engine = await this._engine();
            this._status(this._t('Drawing…'));
            const m = await engine.ask({ type: 'generate', prompt, seed, count: this.count, guidance: this.guidance });
            const batch = m.pixels.map((pixels, i) => ({ prompt, seed: m.seeds[i], guidance: this.guidance, pixels }));
            this.results = batch.concat(this.results).slice(0, 96);
            this.picked = 0; this.focus = 'result';
            this._renderResults(); this._renderPicked();
            this._status(this._t('{n} icons in {s} s.', { n: batch.length, s: (m.ms / 1000).toFixed(1) }));
        } catch (error) {
            console.warn('[IconGenerator]', error);
            this._status(this._t('The icons could not be drawn: {error}', { error: error.message }));
        } finally {
            this._busy = false; this._progress(1); this._refreshModel();
        }
    }
    _status(text) { const el = this.root && this.root.querySelector('.rr-ig-status'); if (el) el.textContent = text; }

    _wire() {
        if (this._wiring) this._wiring.abort();
        this._wiring = new AbortController();
        const signal = this._wiring.signal, q = s => this.root.querySelector(s);
        const on = (s, type, fn, options) => q(s)?.addEventListener(type, fn, { signal, ...options });
        on('.rr-ig-generate', 'click', () => this._generate());
        on('.rr-ig-prompt', 'input', e => { this.prompt = e.target.value; });
        on('.rr-ig-prompt', 'keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this._generate(); } });
        on('.rr-ig-count', 'change', e => { this.count = Number(e.target.value) || 8; });
        on('.rr-ig-seed', 'input', e => { this.seed = e.target.value; });
        on('.rr-ig-guidance', 'input', e => { this.guidance = Number(e.target.value) || 4; const v = q('.rr-ig-guidance-value'); if (v) v.textContent = this.guidance; });
        on('.rr-ig-ideas', 'click', e => { const b = e.target.closest('[data-idea]'); if (!b) return; this.prompt = b.dataset.idea; const p = q('.rr-ig-prompt'); if (p) p.value = this.prompt; });
        // The model list.
        on('.rr-ig-picker', 'click', e => {
            if (e.target.closest('.rr-mg-pick')) { this._openPicker(q('.rr-ig-picker .rr-mg-menu').hidden); return; }
            const get = e.target.closest('[data-get]'); if (get) { e.stopPropagation(); this._download(get.dataset.get); return; }
            const del = e.target.closest('[data-delete]'); if (del) { e.stopPropagation(); this._deleteModel(del.dataset.delete); return; }
            const row = e.target.closest('[data-model]'); if (!row) return;
            if (row.dataset.model !== this.model) { this.model = row.dataset.model; if (this._worker) { this._worker.terminate(); this._worker = null; this._ready = null; } }
            this._openPicker(false); this._refreshModel();
        });
        on('.rr-ig-picker', 'keydown', e => {
            const menu = q('.rr-ig-picker .rr-mg-menu'); if (!menu) return;
            if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); this._openPicker(false); q('.rr-ig-picker .rr-mg-pick')?.focus(); return; }
            const rows = [...menu.querySelectorAll('[data-model]')], at = rows.indexOf(document.activeElement && document.activeElement.closest ? document.activeElement.closest('[data-model]') : null);
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !menu.hidden) { e.preventDefault(); rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus(); }
            if ((e.key === 'Enter' || e.key === ' ') && at >= 0 && e.target === rows[at]) { e.preventDefault(); rows[at].click(); }
        });
        this.root.ownerDocument.addEventListener('pointerdown', e => { const menu = q('.rr-ig-picker .rr-mg-menu'); if (menu && !menu.hidden && !e.target.closest('.rr-ig-picker')) this._openPicker(false); }, { signal });
        // The icons drawn: a click picks one, a double-click puts it in the picked cell, a drag carries it to a cell.
        on('.rr-ig-results', 'click', e => { const b = e.target.closest('[data-result]'); if (!b) return; this.picked = Number(b.dataset.result); this.focus = 'result'; this._renderResults(); this._renderPicked(); });
        on('.rr-ig-results', 'dblclick', e => {
            const b = e.target.closest('[data-result]'); if (!b) return;
            this.picked = Number(b.dataset.result); this.focus = 'result'; this._renderResults(); this._renderPicked();
            if (this.cell >= 0) this._put(); else this._status(this._t('Pick a cell in the IconSet first.'));
        });
        on('.rr-ig-results', 'dragstart', e => {
            const b = e.target.closest('[data-result]'); if (!b) return;
            this.picked = Number(b.dataset.result); this.focus = 'result'; this._renderPicked();
            e.dataTransfer.setData('text/plain', 'rr-icon:' + b.dataset.result); e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setDragImage(b.querySelector('canvas'), 16, 16);
        });
        // The IconSet.
        on('.rr-ig-put', 'click', () => this._put());
        on('.rr-ig-empty', 'click', () => this._firstEmpty());
        on('.rr-ig-undo', 'click', () => this._undoPut());
        on('.rr-ig-save', 'click', () => this._saveOne());
        on('.rr-ig-clear', 'click', () => this._clearCell());
        on('.rr-ig-take', 'click', () => this._takeCell());
        on('.rr-ig-turns', 'click', e => { const b = e.target.closest('[data-turn]'); if (b) this._turn(b.dataset.turn); });
        on('.rr-ig-sheet-wrap', 'keydown', e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this._clearCell(); } });
        on('.rr-ig-open', 'click', () => this._showGallery());
        on('.rr-ig-keep', 'click', () => this.saveDesign());
        on('.rr-ig-design-group', 'change', async e => {
            this.designGroup = await RRForgeDesigns.chooseGroup(e.target.value, this.designGroup, (text, v) => this._t(text, v));
            RRForgeDesigns.renderGroups(q('.rr-ig-design-group'), this._designsDir(), this.designGroup, text => this._t(text));
        });
        on('.rr-ig-zoom-in', 'click', () => this._setZoom(1));
        on('.rr-ig-zoom-out', 'click', () => this._setZoom(-1));
        on('.rr-ig-zoom-fit', 'click', () => this._setZoom(0));
        on('.rr-ig-sheet-wrap', 'wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); this._setZoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });
        const hoverAt = e => {
            const hover = q('.rr-ig-hover'), ghost = q('.rr-ig-ghost'); if (!hover || !this._sheet) return -1;
            const i = this._cellAt(e);
            hover.hidden = i < 0;
            if (ghost) { const cur = this._current(); ghost.hidden = i < 0 || !cur || cur.cell; }
            if (i >= 0) { this._place(hover, i); if (ghost) this._place(ghost, i); q('.rr-ig-sheet').title = this._t('Icon {n}', { n: i }) + (this._cellUsed(i) ? '' : ' · ' + this._t('empty')); }
            return i;
        };
        const leave = () => { const hover = q('.rr-ig-hover'), ghost = q('.rr-ig-ghost'); if (hover) hover.hidden = true; if (ghost) ghost.hidden = true; };
        on('.rr-ig-sheet', 'click', e => { if (!this._sheet) return; const i = this._cellAt(e); if (i >= 0) { this.cell = i; this.focus = 'cell'; this._showCell(); q('.rr-ig-sheet-wrap').focus({ preventScroll: true }); } });
        on('.rr-ig-sheet', 'dblclick', e => { if (!this._sheet) return; const i = this._cellAt(e); if (i >= 0 && this.results[this.picked]) { this.cell = i; this._showCell(); this._put(); } });
        on('.rr-ig-sheet', 'pointermove', hoverAt);
        on('.rr-ig-sheet', 'pointerleave', leave);
        on('.rr-ig-sheet', 'dragover', e => { if (!this._sheet || hoverAt(e) < 0) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
        on('.rr-ig-sheet', 'dragleave', leave);
        on('.rr-ig-sheet', 'drop', e => {
            const data = e.dataTransfer.getData('text/plain') || ''; if (!data.startsWith('rr-icon:') || !this._sheet) return;
            e.preventDefault(); leave();
            const i = this._cellAt(e); if (i < 0) return;
            this.picked = Number(data.slice(8)); this.cell = i; this.focus = 'result';
            this._renderResults(); this._showCell(); this._put();
        });
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { IconGenerator, IG_IDEAS, IG_MODELS, igTransform, igCleanRecipe };
