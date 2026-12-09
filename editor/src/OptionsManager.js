/**
 * OptionsManager - User preferences modal (File > Options).
 *
 * Persists choices to localStorage and applies them on page load (the early-
 * apply block at the bottom of this file runs before the DOM is fully painted
 * so the user never sees a theme flash).
 *
 * Categories so far: Appearance (theme + language).
 *
 * Theme architecture: themes are <palette> × <mode>. The persisted theme key
 * is the string the CSS expects under `data-theme` on <html>:
 *   - 'dark'              = Gold Dark (default, no attribute)
 *   - 'light'             = Gold Light
 *   - '<palette>-<mode>'  = any other palette/mode combination
 * THEME_PALETTES below is the registry to extend when adding new palettes.
 */
const THEME_PALETTES = [
    { id: 'gold',       nameKey: 'theme.gold.name',       descriptionKey: 'theme.gold.description',       colors: ['#d4af37', '#1b1b1b', '#f5e6a8'] },
    { id: 'bubblegum',  nameKey: 'theme.bubblegum.name',  descriptionKey: 'theme.bubblegum.description',  colors: ['#ff4fb8', '#2a1024', '#ffd1ec'] },
    { id: 'ocean',      nameKey: 'theme.ocean.name',      descriptionKey: 'theme.ocean.description',      colors: ['#2ea8ff', '#0d2438', '#bfe8ff'] },
    { id: 'cascadia',   nameKey: 'theme.cascadia.name',   descriptionKey: 'theme.cascadia.description',   colors: ['#4aa96c', '#10251b', '#c6f0d3'] },
    { id: 'underworld', nameKey: 'theme.underworld.name', descriptionKey: 'theme.underworld.description', colors: ['#c92535', '#1b080b', '#ffb3b9'] },
    { id: 'creamsicle', nameKey: 'theme.creamsicle.name', descriptionKey: 'theme.creamsicle.description', colors: ['#ff9f1c', '#fff0d6', '#6f3d00'] },
    { id: 'royalty',    nameKey: 'theme.royalty.name',    descriptionKey: 'theme.royalty.description',    colors: ['#7b4dff', '#21123f', '#f4c95d'] }
];

class OptionsManager {
    constructor() {
        this.modal = null;
        this.SETTINGS_KEY = 'rr-settings';
        this.settings = this._loadSettings();
        // What this copy held when last read or written: a key that differs from it was changed here (see _saveSettings).
        this._settingsBaseline = { ...this.settings };
        // 3D takes temporary ownership of PIXI's WebGL context and must never
        // auto-enter from a previous process. A failed driver initialization
        // can end the renderer before JavaScript gets a chance to roll the
        // setting back, otherwise making every later project repeat the crash.
        if (this.settings.map3DView === true) {
            this.settings.map3DView = false;
            this._saveSettings();
        }
        window.addEventListener('rr-language-changed', () => {
            this._updateLanguageButton();
            if (this.modal && this.modal.style.display !== 'none') this._renderContent();
        });
        this._updateLanguageButton();
    }

    _updateLanguageButton() {
        const code = document.getElementById?.('language-button-code');
        if (!code) return;
        const language = window.I18n?.currentLanguage?.() || this.settings.language || 'en';
        code.textContent = language.split('-')[0].toUpperCase();
    }

    /** Convert a saved theme key into its {palette, mode} pair. */
    _parseTheme(themeKey) {
        if (!themeKey || themeKey === 'dark') return { palette: 'gold', mode: 'dark' };
        if (themeKey === 'light') return { palette: 'gold', mode: 'light' };
        const dash = themeKey.lastIndexOf('-');
        if (dash < 0) return { palette: 'gold', mode: 'dark' };
        return { palette: themeKey.slice(0, dash), mode: themeKey.slice(dash + 1) };
    }

    /** Inverse of _parseTheme — returns the CSS-facing data-theme value. */
    _buildThemeKey(palette, mode) {
        if (palette === 'gold' && mode === 'dark') return 'dark';
        if (palette === 'gold' && mode === 'light') return 'light';
        return `${palette}-${mode}`;
    }

    /** Defaults; merged over whatever's saved. */
    _defaultSettings() {
        return {
            theme: 'dark',
            language: 'en',
            animateAutotiles: true,
            map3DView: false,
            databaseListLabels: 'editorFirst'
            // (Major Grid Lines and Undo Steps are read with their defaults by their getters, as Show Grid is.)
        };
    }

    _loadSettings() {
        try {
            const raw = localStorage.getItem(this.SETTINGS_KEY);
            if (!raw) return this._defaultSettings();
            return { ...this._defaultSettings(), ...JSON.parse(raw) };
        } catch (e) {
            return this._defaultSettings();
        }
    }

    _saveSettings() {
        try {
            // Merged with what is stored: other parts of the editor keep their own choices in the same record (the
            // animation preview's background), which this copy, read at start-up, would write back over.
            let stored = {};
            try { stored = JSON.parse(localStorage.getItem(this.SETTINGS_KEY) || '{}') || {}; } catch (_) { stored = {}; }
            // A key this copy changed since it was last read or written is this copy's; any other key is as stored
            // (another part of the editor may have written it since), so no list of this manager's keys is needed.
            const baseline = this._settingsBaseline || {};
            const merged = { ...this.settings, ...stored };
            for (const key of Object.keys(this.settings)) {
                if (!(key in stored) || this.settings[key] !== baseline[key]) merged[key] = this.settings[key];
            }
            localStorage.setItem(this.SETTINGS_KEY, JSON.stringify(merged));
            Object.assign(this.settings, merged);
            this._settingsBaseline = { ...this.settings };
        } catch (e) { /* localStorage full or disabled — ignore */ }
    }

    /**
     * Apply a theme by name. 'dark' is the default `:root` block; any other
     * value sets `data-theme` on <html> so the matching block in theme.css wins.
     */
    applyTheme(themeName) {
        const html = document.documentElement;
        if (themeName === 'dark' || !themeName) {
            html.removeAttribute('data-theme');
        } else {
            html.setAttribute('data-theme', themeName);
        }
        this.settings.theme = themeName || 'dark';
        this._saveSettings();
    }

    applyLanguage(language) {
        const next = language || 'en';
        this.settings.language = next;
        this._saveSettings();
        if (window.I18n) window.I18n.setLanguage(next);
    }

    getAnimateAutotiles() {
        return this.settings.animateAutotiles !== false;
    }

    setAnimateAutotiles(enabled) {
        const next = enabled !== false;
        this.settings.animateAutotiles = next;
        this._saveSettings();
        window.dispatchEvent(new CustomEvent('rr-autotile-animation-changed', {
            detail: { enabled: next }
        }));
    }

    getDatabaseListLabels() {
        const value = this.settings.databaseListLabels;
        return ['editorFirst', 'gameFirst', 'gameOnly'].includes(value) ? value : 'editorFirst';
    }

    setDatabaseListLabels(value) {
        const next = ['editorFirst', 'gameFirst', 'gameOnly'].includes(value) ? value : 'editorFirst';
        this.settings.databaseListLabels = next;
        this._saveSettings();
        window.dispatchEvent(new CustomEvent('rr-database-list-labels-changed', {
            detail: { value: next }
        }));
    }

    /** How far apart the 2D grid's major lines are: 'screen' (one game screen), 'off', or a number of tiles. */
    getMajorGrid() {
        const value = String(this.settings.majorGrid ?? 'screen');
        return OptionsManager.MAJOR_GRID_CHOICES.includes(value) ? value : 'screen';
    }

    setMajorGrid(value) {
        const next = OptionsManager.MAJOR_GRID_CHOICES.includes(String(value)) ? String(value) : 'screen';
        this.settings.majorGrid = next;
        this._saveSettings();
        window.dispatchEvent(new CustomEvent('rr-major-grid-changed', { detail: { value: next } }));
    }

    /** How many map edits Undo can take back: 10 to 500. */
    getUndoSteps() {
        const value = Math.round(Number(this.settings.undoSteps));
        return Number.isFinite(value) ? Math.min(500, Math.max(10, value)) : 50;
    }

    setUndoSteps(value) {
        const number = Math.round(Number(value));
        const next = Number.isFinite(number) ? Math.min(500, Math.max(10, number)) : 50;
        this.settings.undoSteps = next;
        this._saveSettings();
        window.dispatchEvent(new CustomEvent('rr-undo-steps-changed', { detail: { value: next } }));
        return next;
    }

    /**
     * Whether the map canvas shows the 3D view.
     *
     * Off at the start of every process. It remains active across map/project
     * changes in the current session, but a fresh launch requires an explicit
     * opt-in so a graphics failure cannot become a startup loop.
     */
    getMap3DView() {
        return this.settings.map3DView === true;
    }

    /** Whether the tile grid is drawn over the map, in 2D and 3D alike. */
    getShowGrid() {
        return this.settings.showGrid === true;
    }

    getShowVideoPreviews() {
        return this.settings.showVideoPreviews !== false;
    }

    setShowVideoPreviews(enabled) {
        const next = enabled !== false;
        this.settings.showVideoPreviews = next;
        this._saveSettings();
        window.dispatchEvent(new CustomEvent('rr-video-previews-changed', {
            detail: { enabled: next }
        }));
    }

    setShowGrid(enabled) {
        const next = enabled === true;
        this.settings.showGrid = next;
        this._saveSettings();
        window.dispatchEvent(new CustomEvent('rr-show-grid-changed', {
            detail: { enabled: next }
        }));
    }

    setMap3DView(enabled) {
        const next = enabled === true;
        this.settings.map3DView = next;
        this._saveSettings();
    }

    _languageFlagHtml(languageId) {
        const svgByLanguage = {
            en: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#fff"/><path stroke="#b22234" stroke-width="1.23" d="M0 .6h24M0 3.1h24M0 5.5h24M0 8h24M0 10.5h24M0 12.9h24M0 15.4h24"/><rect width="10.5" height="8.6" fill="#3c3b6e"/></svg>',
            ja: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#fff"/><circle cx="12" cy="8" r="4.2" fill="#bc002d"/></svg>',
            es: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#c60b1e"/><rect y="4" width="24" height="8" fill="#ffc400"/></svg>',
            // Traditional Chinese: the script's own character on a plain tile, not a flag (Steam review, 2026-12-08:
            // the Taiwan flag would keep the editor out of China).
            'zh-Hant': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#4a5568"/><text x="12" y="12.4" font-size="11.5" text-anchor="middle" fill="#fff" font-weight="bold" font-family="sans-serif">繁</text></svg>',
            'zh-Hans': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#de2910"/><polygon points="5,2 5.7,4.2 8,4.2 6.1,5.5 6.8,7.7 5,6.4 3.2,7.7 3.9,5.5 2,4.2 4.3,4.2" fill="#ffde00"/></svg>',
            ru: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#fff"/><rect y="5.33" width="24" height="5.34" fill="#0039a6"/><rect y="10.67" width="24" height="5.33" fill="#d52b1e"/></svg>',
            pt: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="9.6" height="16" fill="#006600"/><rect x="9.6" width="14.4" height="16" fill="#ff0000"/><circle cx="9.6" cy="8" r="3" fill="#ffcc00"/></svg>',
            de: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="5.33" fill="#000"/><rect y="5.33" width="24" height="5.34" fill="#dd0000"/><rect y="10.67" width="24" height="5.33" fill="#ffce00"/></svg>',
            fr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="8" height="16" fill="#0055a4"/><rect x="8" width="8" height="16" fill="#fff"/><rect x="16" width="8" height="16" fill="#ef4135"/></svg>',
            el: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#0d5eaf"/><path stroke="#fff" stroke-width="1.78" d="M0 2.67h24M0 6.22h24M0 9.78h24M0 13.33h24"/><rect width="8.9" height="8.9" fill="#0d5eaf"/><path stroke="#fff" stroke-width="1.78" d="M4.45 0v8.9M0 4.45h8.9"/></svg>',
            // Korean: split flag by project decision — left half South Korea
            // (taegeuk), right half North Korea (star banner).
            ko: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="12" height="16" fill="#fff"/><path d="M3.6 8a2.4 2.4 0 0 1 4.8 0z" fill="#cd2e3a"/><path d="M8.4 8a2.4 2.4 0 0 1-4.8 0z" fill="#0047a0"/><rect x="12" width="12" height="16" fill="#024fa2"/><rect x="12" y="3" width="12" height="10" fill="#fff"/><rect x="12" y="3.8" width="12" height="8.4" fill="#ed1c27"/><circle cx="16.5" cy="8" r="2.6" fill="#fff"/><polygon points="16.5,5.9 17.1,7.5 18.8,7.5 17.4,8.5 17.9,10.1 16.5,9.1 15.1,10.1 15.6,8.5 14.2,7.5 15.9,7.5" fill="#ed1c27"/></svg>',
            // Arabic: Saudi flag (software convention) — green field, dashed
            // band suggesting the shahada, sword beneath.
            ar: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#165d31"/><path stroke="#fff" stroke-width="1.1" stroke-dasharray="2.2 1.1" d="M4 5.5h16"/><path stroke="#fff" stroke-width="1" d="M5 10.5h13"/><path d="M18 9.9l2.6.6-2.6.6z" fill="#fff"/></svg>',
            it: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="8" height="16" fill="#009246"/><rect x="8" width="8" height="16" fill="#fff"/><rect x="16" width="8" height="16" fill="#ce2b37"/></svg>',
            pl: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="8" fill="#fff"/><rect y="8" width="24" height="8" fill="#dc143c"/></svg>',
            id: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="8" fill="#ce1126"/><rect y="8" width="24" height="8" fill="#fff"/></svg>',
            vi: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#da251d"/><polygon points="12,3.6 13.1,6.9 16.6,6.9 13.8,9 14.8,12.4 12,10.3 9.2,12.4 10.2,9 7.4,6.9 10.9,6.9" fill="#ffff00"/></svg>',
            th: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#a51931"/><rect y="2.67" width="24" height="10.67" fill="#f4f5f8"/><rect y="5.33" width="24" height="5.33" fill="#2d2a4a"/></svg>',
            tr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><rect width="24" height="16" fill="#e30a17"/><circle cx="9" cy="8" r="4.2" fill="#fff"/><circle cx="10.1" cy="8" r="3.3" fill="#e30a17"/><polygon points="15,6.2 15.6,7.4 16.9,7.4 15.9,8.2 16.3,9.5 15,8.7 13.9,9.5 14.3,8.2 13.3,7.4 14.6,7.4" fill="#fff"/></svg>'
        };
        const svg = svgByLanguage[languageId] || svgByLanguage.en;
        return `<span class="rr-lang-flag" style="background-image: url('data:image/svg+xml,${encodeURIComponent(svg)}');"></span>`;
    }

    show() {
        if (!this.modal) this._createModal();
        this._renderContent();
        this.modal.style.display = 'flex';
        const trap = window.RRKeyboardNavigation?.modal(this.modal, {
            onEscape: () => this.close(),
            container: () => this.modal.querySelector('.rr-modal') || this.modal
        });
        trap?.enter();
    }

    close() {
        if (!this.modal) return;
        this.modal.style.display = 'none';
        this.modal._rrModalKeys?.leave();
    }

    _createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'rr-modal-overlay options-modal-overlay';
        this.modal.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.6); display: none; align-items: center; justify-content: center; z-index: 10500;';

        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        document.body.appendChild(this.modal);
    }

    /**
     * The editor's own graphics backend under Windows: "" (Auto: what the game found fastest on this machine, from
     * its record of play), "d3d11", "d3d11on12" or "gl". Kept in localStorage `rr.editorBackend`, where the
     * editor's start reads it (RPGReactor.relaunchOnMachineBackend, PlaytestManager.editorBackend); the browser
     * takes its backend from its command line, so a change is in force from the editor's next start.
     */
    static EDITOR_BACKEND_KEY = 'rr.editorBackend';
    static EDITOR_BACKENDS = Object.freeze(['d3d11', 'd3d11on12', 'gl', 'vulkan']);
    /** Whether this editor can choose its backend at all: the desktop editor under Windows. */
    editorBackendOffered() {
        return typeof process !== 'undefined' && process.platform === 'win32' && typeof nw !== 'undefined';
    }
    getEditorBackend() {
        let value = '';
        try { value = localStorage.getItem(OptionsManager.EDITOR_BACKEND_KEY) || ''; } catch (error) { value = ''; }
        // "default" is the older spelling of the browser's own (Direct3D 11).
        if (value === 'default') return 'd3d11';
        return OptionsManager.EDITOR_BACKENDS.includes(value) ? value : '';
    }
    setEditorBackend(value) {
        const next = OptionsManager.EDITOR_BACKENDS.includes(value) ? value : '';
        try {
            if (next) localStorage.setItem(OptionsManager.EDITOR_BACKEND_KEY, next);
            else localStorage.removeItem(OptionsManager.EDITOR_BACKEND_KEY);
        } catch (error) { /* no storage: the choice is not kept */ }
        // The launcher's note for the next start is written now, not at the start after next.
        try { if (window.reactor && typeof window.reactor.relaunchOnMachineBackend === 'function') window.reactor.relaunchOnMachineBackend(); }
        catch (error) { /* written at the next start */ }
        return next;
    }

    _renderContent() {
        const tt = text => (window.I18n && typeof window.I18n.tText === 'function' ? window.I18n.tText(text) : text);
        const editorBackend = this.getEditorBackend();
        const editorBackendRow = !this.editorBackendOffered() ? '' : `
                        <label for="rr-opt-editor-backend" style="font-size: 12px; color: var(--color-text-muted);">${tt('Graphics Backend')}</label>
                        <select id="rr-opt-editor-backend" class="rr-opt-editor-backend database-field-value" style="justify-self: start; font-size: 12px; min-width: 220px;">
                            ${[['', 'Auto (best for this machine)'], ['d3d11', 'Direct3D 11'], ['d3d11on12', 'Direct3D 11 on 12'], ['gl', 'OpenGL'], ['vulkan', 'Vulkan']]
                                .map(([value, label]) => `<option value="${value}"${value === editorBackend ? ' selected' : ''}>${tt(label)}</option>`).join('')}
                        </select>
                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -2px;">${tt('How the editor reaches the graphics card. Auto uses what the game found fastest on this machine. A change is used from the next time the editor starts.')}</div>`;
        const { palette: currentPalette, mode: currentMode } = this._parseTheme(this.settings.theme);
        const animateAutotiles = this.getAnimateAutotiles();
        const databaseListLabels = this.getDatabaseListLabels();
        const majorGrid = this.getMajorGrid();
        const undoSteps = this.getUndoSteps();
        const t = (key) => window.I18n ? window.I18n.t(key) : key;
        const majorGridLabel = value => value === 'off' ? tt('Off') : value === 'screen' ? tt('Game screen') : tt('Every {n} tiles').replace('{n}', value);

        const swatchesHtml = (palette) => palette.colors.map(color =>
            `<span class="rr-opt-palette-swatch" style="background: ${color};"></span>`
        ).join('');

        const paletteOptionsHtml = THEME_PALETTES.map(p => `
            <button type="button" class="rr-opt-palette-item${p.id === currentPalette ? ' is-selected' : ''}" data-palette="${p.id}">
                <span class="rr-opt-palette-swatches">${swatchesHtml(p)}</span>
                <span>${t(p.nameKey)}</span>
            </button>
        `).join('');

        const languages = window.I18n ? window.I18n.languages() : [{ id: 'en', nativeName: 'English' }];
        const currentLanguageId = this.settings.language || 'en';
        const currentLanguageMeta = languages.find(lang => lang.id === currentLanguageId) || languages[0];
        const languageOptionsHtml = languages.map(lang =>
            `<button type="button" class="rr-opt-language-item${lang.id === currentLanguageId ? ' is-selected' : ''}" data-language="${lang.id}">${this._languageFlagHtml(lang.id)}<span>${lang.nativeName}</span></button>`
        ).join('');

        const currentPaletteMeta = THEME_PALETTES.find(p => p.id === currentPalette) || THEME_PALETTES[0];
        const currentPaletteSwatches = swatchesHtml(currentPaletteMeta);

        this.modal.innerHTML = `
            <div class="rr-modal" style="width: min(520px, calc(100vw - 24px)); max-height: 80vh; background: var(--color-bg-surface); border: 1px solid var(--color-border); border-radius: 6px; display: flex; flex-direction: column; box-shadow: var(--shadow-modal);">
                <div class="rr-modal-header" style="padding: 14px 18px; border-bottom: 1px solid var(--color-border-subtle); display: flex; justify-content: space-between; align-items: center; background: var(--color-bg-panel);">
                    <div class="rr-modal-title" style="font-size: 16px; font-weight: 600; color: var(--color-text-strong);">${t('options.title')}</div>
                    <button class="rr-modal-close" style="background: none; border: none; color: var(--color-text-muted); font-size: 22px; cursor: pointer; line-height: 1; padding: 0 4px;">&times;</button>
                </div>

                <div class="rr-modal-body" style="padding: 18px; overflow-x: visible; overflow-y: auto;">
                    <div style="font-size: 11px; font-weight: 700; color: var(--color-accent-bright); text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 12px; padding-bottom: 4px; border-bottom: 1px solid var(--color-accent-border-mid);">${t('options.appearance')}</div>

                    <div style="display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 12px 16px; align-items: center; padding: 6px 4px;">
                        <label style="font-size: 12px; color: var(--color-text-muted);">${t('options.language')}</label>
                        <div class="rr-opt-language-wrap" data-rr-i18n-skip="true">
                            <input type="hidden" class="rr-opt-language" value="${currentLanguageId}">
                            <button type="button" class="rr-opt-language-trigger">
                                <span class="rr-opt-language-trigger-content">
                                    ${this._languageFlagHtml(currentLanguageMeta.id)}
                                    <span class="rr-opt-language-trigger-label">${currentLanguageMeta.nativeName}</span>
                                </span>
                                <span class="rr-opt-language-caret">▼</span>
                            </button>
                            <div class="rr-opt-language-menu">
                                ${languageOptionsHtml}
                            </div>
                        </div>

                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -4px;">${t('options.languageNote')}</div>

                        <label style="font-size: 12px; color: var(--color-text-muted);">${t('options.palette')}</label>
                        <div class="rr-opt-palette-wrap" data-rr-i18n-skip="true">
                            <input type="hidden" class="rr-opt-palette" value="${currentPalette}">
                            <button type="button" class="rr-opt-palette-trigger">
                                <span class="rr-opt-palette-trigger-content">
                                    <span class="rr-opt-palette-trigger-swatches">${currentPaletteSwatches}</span>
                                    <span class="rr-opt-palette-trigger-label">${t(currentPaletteMeta.nameKey)}</span>
                                </span>
                                <span class="rr-opt-palette-caret">▼</span>
                            </button>
                            <div class="rr-opt-palette-menu">
                                ${paletteOptionsHtml}
                            </div>
                        </div>

                        <label style="font-size: 12px; color: var(--color-text-muted);">${t('options.mode')}</label>
                        <div class="rr-opt-mode-toggle" style="display: inline-flex; gap: 0; border: 1px solid var(--color-border-input); border-radius: 4px; overflow: hidden; align-self: start; justify-self: start; width: max-content; max-width: 100%;">
                            <button type="button" data-mode="dark" class="rr-opt-mode-btn" style="padding: 6px 16px; background: ${currentMode === 'dark' ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)'}; color: var(--color-text-strong); border: none; cursor: pointer; font-size: 12px; font-weight: 600; flex: 0 1 auto; min-width: 0; white-space: normal; text-align: center; line-height: 1.25;">${t('options.dark')}</button>
                            <button type="button" data-mode="light" class="rr-opt-mode-btn" style="padding: 6px 16px; background: ${currentMode === 'light' ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)'}; color: var(--color-text-strong); border: none; border-left: 1px solid var(--color-border-input); cursor: pointer; font-size: 12px; font-weight: 600; flex: 0 1 auto; min-width: 0; white-space: normal; text-align: center; line-height: 1.25;">${t('options.light')}</button>
                        </div>

                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -4px;" class="rr-opt-palette-desc">${t(currentPaletteMeta.descriptionKey)}</div>
                    </div>

                    <div style="font-size: 10px; color: var(--color-text-muted); margin-top: 14px; padding: 8px 4px 0; border-top: 1px solid var(--color-border-subtle);">${t('options.themeNote')}</div>

                    <div style="font-size: 11px; font-weight: 700; color: var(--color-accent-bright); text-transform: uppercase; letter-spacing: 0.5px; margin: 18px 0 12px; padding-bottom: 4px; border-bottom: 1px solid var(--color-accent-border-mid);">${t('options.editor')}</div>

                    <div style="display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 8px 16px; align-items: center; padding: 6px 4px;">
                        <label for="rr-opt-animate-autotiles" style="font-size: 12px; color: var(--color-text-muted);">${t('options.animateAutotiles')}</label>
                        <input id="rr-opt-animate-autotiles" class="rr-opt-animate-autotiles" type="checkbox" ${animateAutotiles ? 'checked' : ''} style="justify-self: start; width: 16px; height: 16px; accent-color: var(--color-accent-bright);">
                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -2px;">${t('options.animateAutotilesNote')}</div>

                        <label style="font-size: 12px; color: var(--color-text-muted);">${t('options.databaseListLabels')}</label>
                        <div class="rr-opt-database-list-labels" style="display: inline-flex; gap: 0; border: 1px solid var(--color-border-input); border-radius: 4px; overflow: hidden; align-self: start; justify-self: start; width: max-content; max-width: 100%;">
                            <button type="button" data-value="editorFirst" class="rr-opt-database-list-labels-btn" aria-pressed="${databaseListLabels === 'editorFirst'}" style="padding: 6px 8px; background: ${databaseListLabels === 'editorFirst' ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)'}; color: var(--color-text-strong); border: none; cursor: pointer; font-size: 11px; font-weight: 600; flex: 0 1 auto; min-width: 0; white-space: normal; text-align: center; line-height: 1.25;">${t('options.databaseListLabelsEditorFirst')}</button>
                            <button type="button" data-value="gameFirst" class="rr-opt-database-list-labels-btn" aria-pressed="${databaseListLabels === 'gameFirst'}" style="padding: 6px 8px; background: ${databaseListLabels === 'gameFirst' ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)'}; color: var(--color-text-strong); border: none; border-left: 1px solid var(--color-border-input); cursor: pointer; font-size: 11px; font-weight: 600; flex: 0 1 auto; min-width: 0; white-space: normal; text-align: center; line-height: 1.25;">${t('options.databaseListLabelsGameFirst')}</button>
                            <button type="button" data-value="gameOnly" class="rr-opt-database-list-labels-btn" aria-pressed="${databaseListLabels === 'gameOnly'}" style="padding: 6px 8px; background: ${databaseListLabels === 'gameOnly' ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)'}; color: var(--color-text-strong); border: none; border-left: 1px solid var(--color-border-input); cursor: pointer; font-size: 11px; font-weight: 600; flex: 0 1 auto; min-width: 0; white-space: normal; text-align: center; line-height: 1.25;">${t('options.databaseListLabelsGameOnly')}</button>
                        </div>
                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -2px;">${t('options.databaseListLabelsNote')}</div>

                        <label for="rr-opt-major-grid" style="font-size: 12px; color: var(--color-text-muted);">${tt('Major Grid Lines')}</label>
                        <select id="rr-opt-major-grid" class="rr-opt-major-grid database-field-value" style="justify-self: start; font-size: 12px; min-width: 160px;">
                            ${OptionsManager.MAJOR_GRID_CHOICES.map(value => `<option value="${value}"${value === majorGrid ? ' selected' : ''}>${majorGridLabel(value)}</option>`).join('')}
                        </select>
                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -2px;">${tt('With the grid on, a stronger line every so many tiles. Game screen: as far as one screen of the game shows.')}</div>

                        <label for="rr-opt-undo-steps" style="font-size: 12px; color: var(--color-text-muted);">${tt('Undo Steps')}</label>
                        <input id="rr-opt-undo-steps" class="rr-opt-undo-steps database-field-value" type="number" min="10" max="500" step="10" value="${undoSteps}" style="justify-self: start; width: 90px; font-size: 12px;">
                        <div style="grid-column: 2; font-size: 11px; color: var(--color-text-muted); margin-top: -2px;">${tt('How many map edits Undo can take back. A very large map keeps fewer, so the history stays within 64 MB.')}</div>
${editorBackendRow}
                    </div>
                </div>

                <div class="rr-modal-footer" style="padding: 12px 18px; border-top: 1px solid var(--color-border-subtle); background: var(--color-bg-panel); display: flex; justify-content: flex-end;">
                    <button class="rr-opt-done rr-btn-chip" style="padding: 6px 18px; color: var(--color-accent-bright);">${t('common.done')}</button>
                </div>
            </div>
        `;

        this.modal.querySelector('.rr-modal-close').addEventListener('click', () => this.close());
        this.modal.querySelector('.rr-opt-done').addEventListener('click', () => this.close());

        const paletteSelect = this.modal.querySelector('.rr-opt-palette');
        const paletteTrigger = this.modal.querySelector('.rr-opt-palette-trigger');
        const paletteMenu = this.modal.querySelector('.rr-opt-palette-menu');
        const paletteTriggerSwatches = this.modal.querySelector('.rr-opt-palette-trigger-swatches');
        const paletteTriggerLabel = this.modal.querySelector('.rr-opt-palette-trigger-label');
        const languageSelect = this.modal.querySelector('.rr-opt-language');
        const languageTrigger = this.modal.querySelector('.rr-opt-language-trigger');
        const languageMenu = this.modal.querySelector('.rr-opt-language-menu');
        const languageTriggerContent = this.modal.querySelector('.rr-opt-language-trigger-content');
        const modeButtons = this.modal.querySelectorAll('.rr-opt-mode-btn');
        const paletteDesc = this.modal.querySelector('.rr-opt-palette-desc');
        const animateAutotilesInput = this.modal.querySelector('.rr-opt-animate-autotiles');
        const databaseListLabelButtons = this.modal.querySelectorAll('.rr-opt-database-list-labels-btn');

        const applyCurrentSelection = () => {
            const palette = paletteSelect.value;
            const activeMode = this.modal.querySelector('.rr-opt-mode-btn[data-active="true"]')?.dataset.mode || currentMode;
            this.applyTheme(this._buildThemeKey(palette, activeMode));
        };

        // Init mode-button active state (matches the radio "checked" semantics)
        modeButtons.forEach(btn => {
            if (btn.dataset.mode === currentMode) btn.dataset.active = 'true';
        });

        // The two dropdowns are plain popups; keys.menu() gives them arrows,
        // Enter, Escape and focus return. Closing always retires that controller
        // so a hidden popup cannot keep answering to the dialog's arrow keys.
        const keys = window.RRKeyboardNavigation;
        const popup = (menu, trigger, itemSelector, isOpen, setOpen) => {
            const close = () => { menu._rrMenuKeys?.dispose(); setOpen(false); };
            const open = ({ viaKeyboard = false } = {}) => {
                setOpen(true);
                const controller = keys?.menu(menu, {
                    items: () => menu.querySelectorAll(itemSelector),
                    close: () => setOpen(false),
                    opener: trigger,
                    focus: false
                });
                if (controller && viaKeyboard) controller.move(1);
            };
            trigger.addEventListener('click', () => (isOpen() ? close() : open()));
            trigger.addEventListener('keydown', event => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                if (!isOpen()) open({ viaKeyboard: true });
                else menu._rrMenuKeys?.move(event.key === 'ArrowDown' ? 1 : -1);
            });
            return { open, close };
        };
        const languagePopup = popup(languageMenu, languageTrigger, '.rr-opt-language-item',
            () => languageMenu.dataset.open === 'true',
            open => { languageMenu.style.display = open ? 'block' : 'none'; languageMenu.dataset.open = open ? 'true' : 'false'; });
        const palettePopup = popup(paletteMenu, paletteTrigger, '.rr-opt-palette-item',
            () => paletteMenu.style.display === 'block',
            open => { paletteMenu.style.display = open ? 'block' : 'none'; });

        this.modal.querySelectorAll('.rr-opt-language-item').forEach(item => {
            item.addEventListener('click', () => {
                const meta = languages.find(lang => lang.id === item.dataset.language) || languages[0];
                languageSelect.value = meta.id;
                languageTriggerContent.innerHTML = `${this._languageFlagHtml(meta.id)}<span class="rr-opt-language-trigger-label">${meta.nativeName}</span>`;
                this.modal.querySelectorAll('.rr-opt-language-item').forEach(btn => {
                    btn.classList.toggle('is-selected', btn === item);
                });
                languagePopup.close();
                this.applyLanguage(meta.id);
            });
        });

        this.modal.querySelectorAll('.rr-opt-palette-item').forEach(item => {
            item.addEventListener('click', () => {
                const meta = THEME_PALETTES.find(p => p.id === item.dataset.palette) || THEME_PALETTES[0];
                paletteSelect.value = meta.id;
                paletteTriggerSwatches.innerHTML = swatchesHtml(meta);
                paletteTriggerLabel.textContent = t(meta.nameKey);
                this.modal.querySelectorAll('.rr-opt-palette-item').forEach(btn => {
                    btn.classList.toggle('is-selected', btn === item);
                });
                if (paletteDesc) paletteDesc.textContent = t(meta.descriptionKey);
                palettePopup.close();
                applyCurrentSelection();
            });
        });

        this.modal.querySelector('.rr-modal').addEventListener('click', (e) => {
            if (!e.target.closest('.rr-opt-language-wrap')) languagePopup.close();
            if (!e.target.closest('.rr-opt-palette-wrap')) palettePopup.close();
        });

        modeButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                modeButtons.forEach(b => {
                    b.dataset.active = (b === btn) ? 'true' : 'false';
                    b.style.background = (b === btn) ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)';
                });
                applyCurrentSelection();
            });
        });

        animateAutotilesInput.addEventListener('change', () => {
            this.setAnimateAutotiles(animateAutotilesInput.checked);
        });

        const majorGridSelect = this.modal.querySelector('.rr-opt-major-grid');
        if (majorGridSelect) majorGridSelect.addEventListener('change', () => this.setMajorGrid(majorGridSelect.value));
        const undoStepsInput = this.modal.querySelector('.rr-opt-undo-steps');
        if (undoStepsInput) undoStepsInput.addEventListener('change', () => { undoStepsInput.value = String(this.setUndoSteps(undoStepsInput.value)); });

        const editorBackendSelect = this.modal.querySelector('.rr-opt-editor-backend');
        if (editorBackendSelect) editorBackendSelect.addEventListener('change', () => { editorBackendSelect.value = this.setEditorBackend(editorBackendSelect.value); });

        databaseListLabelButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                databaseListLabelButtons.forEach(button => {
                    const active = button === btn;
                    button.style.background = active ? 'var(--color-bg-button-active)' : 'var(--color-bg-button)';
                    button.setAttribute('aria-pressed', String(active));
                });
                this.setDatabaseListLabels(btn.dataset.value);
            });
        });
    }
}

/** The Major Grid Lines choices, in the order the list shows them. */
OptionsManager.MAJOR_GRID_CHOICES = ['off', 'screen', '5', '8', '10', '16'];

// Early theme apply — runs at script load, before any view paints.
// Reads the persisted theme so the user never sees a flash of the wrong theme.
(function () {
    try {
        const raw = localStorage.getItem('rr-settings');
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.language && window.I18n) window.I18n.setLanguage(parsed.language, { persist: false, force: true });
        if (parsed && parsed.theme && parsed.theme !== 'dark') {
            document.documentElement.setAttribute('data-theme', parsed.theme);
        }
    } catch (e) { /* ignore */ }
})();
