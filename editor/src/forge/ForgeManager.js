/**
 * ForgeManager - Top-level controller for the Forge tool suite.
 *
 * UI shape (modeled on the Database editor): a single workspace modal with a
 * left sidebar listing every Forge tool and a main content area where the
 * active tool's UI renders. Clicking a sidebar entry swaps the active tool.
 *
 * Tools follow a small contract:
 *   class MyTool {
 *     renderInto(contentEl, projectController) { ... }   // build UI inside contentEl
 *     detach() { ... }                                    // optional: cleanup timers, etc.
 *   }
 *
 * Project-side data layout (under <projectPath>/forge/):
 *   forge/
 *     character_3d/        designs and groups of the 3D Character Builder
 *     animation_generator/, sound_effect_generator/, ... one folder a tool
 *     workshop.json        the designs this project has shared on the Steam Workshop
 *   (A project may still hold forge/character_generator/ from the 2D Character
 *   Generator, retired on 2026-11-12; nothing reads it.)
 *
 * Adding a tool: drop a class in src/forge/<ToolName>/, register an entry in
 * FORGE_TOOLS below. The launcher picks it up; the sidebar shows it; the
 * tool gets its own project-side data subfolder.
 */

// ─── Forge icon set (inline SVG, currentColor) ───────────────────────────────
// Each entry returns icon markup at the requested pixel size. Tool glyphs
// inherit currentColor; brand marks keep the luminous editor palette.
const FORGE_ICONS = {
    // A large gold anvil and curved four-point spark remain clear at 22px.
    forge: (size) => `<img src="images/icon-forge.svg" width="${size}" height="${size}" style="display: block;" alt="">`,

    // Clapperboard — universal "animation" symbol.
    // A figure in front of a cube's edges: a body built in 3D.
    character3dBuilder: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M3 7.5 L9 4.5 L15 7.5"/><path d="M3 7.5 V15"/><circle cx="15" cy="9" r="2.6"/><path d="M10.5 21v-1.5a4.5 4.5 0 0 1 9 0V21"/><path d="M15 13.5v3"/></svg>`,

    // Three figures side by side: many characters made at once.
    characterGroups: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display: block;"><circle cx="12" cy="7" r="3"/><path d="M6.5 20v-1.5a5.5 5.5 0 0 1 11 0V20"/><circle cx="4.8" cy="9.5" r="2.1"/><path d="M1.5 19v-1a3.6 3.6 0 0 1 3.4-3.6"/><circle cx="19.2" cy="9.5" r="2.1"/><path d="M22.5 19v-1a3.6 3.6 0 0 0-3.4-3.6"/></svg>`,

    // A flag flying from its pole.
    propBuilder: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M5 21V3"/><path d="M5 4c3-1.5 5 1.5 8 0s4.5-.5 6 .5v8c-1.5-1-3-1.5-6 0s-5-1.5-8 0"/></svg>`,

    // Interlocking modular 3D blocks: custom vehicle, starship, and object kitbashing.
    assemblyBuilder: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M12 3l6.5 3.6v7.2L12 17.4l-6.5-3.6V6.6z"/><path d="M12 10.2l6.5-3.6M12 10.2v7.2M12 10.2L5.5 6.6"/><path d="M3 16.5l4 2.2v3.3l-4-2.2zM21 16.5l-4 2.2v3.3l4-2.2z"/></svg>`,

    animationGenerator: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><rect x="2.5" y="9" width="19" height="11.5" rx="1"/><path d="M2.5 9 L6 4 L22.5 4 L22.5 9 Z"/><line x1="8" y1="9" x2="11.5" y2="4"/><line x1="14" y1="9" x2="17.5" y2="4"/><line x1="20" y1="9" x2="22.2" y2="6.5"/></svg>`,

    // Speaker with two sound waves.
    soundEffectGenerator: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M11 5 L7 9 H3 V15 H7 L11 19 Z" fill="currentColor"/><path d="M15 9c1.6 1.6 1.6 4.4 0 6"/><path d="M18 6c3.2 3.2 3.2 8.8 0 12"/></svg>`,

    // A microphone on its stand: lines of dialogue, recorded or spoken.
    // A 2x2 grid of pixel cells, one of them lit: icons in a sheet.
    iconGenerator: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><path d="M17 13.5v2m0 3v2m-3.5-3.5h2m3 0h2"/></svg>`,
    musicGenerator: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/><path d="M9 9l11-2"/></svg>`,
    voiceoverStudio: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/></svg>`,

    // Particle burst — core dot with radiating sparks of varied length.
    effekseerGenerator: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/><line x1="12" y1="7.5" x2="12" y2="3.5"/><line x1="12" y1="16.5" x2="12" y2="20.5"/><line x1="7.5" y1="12" x2="3.5" y2="12"/><line x1="16.5" y1="12" x2="20.5" y2="12"/><line x1="8.8" y1="8.8" x2="6.6" y2="6.6"/><line x1="15.2" y1="15.2" x2="17.4" y2="17.4"/><line x1="15.2" y1="8.8" x2="16.8" y2="7.2"/><line x1="8.8" y1="15.2" x2="7.2" y2="16.8"/></svg>`,

    // A box with an arrow rising out of it: designs shared to (and brought in from) the Steam Workshop.
    steamWorkshop: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M3.5 11.5 L12 15.5 L20.5 11.5"/><path d="M3.5 11.5 V18 L12 22 L20.5 18 V11.5"/><path d="M12 15.5 V22"/><path d="M12 11 V2.5"/><path d="M8.5 6 L12 2.5 L15.5 6"/></svg>`,

    // Wrench over a document — a tool that comes from the project, not the editor.
    projectTools: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M13.5 3.5H6.5A1.5 1.5 0 0 0 5 5v14a1.5 1.5 0 0 0 1.5 1.5h6"/><path d="M13.5 3.5 18 8v3"/><path d="M13.5 3.5V8H18"/><path d="M20.2 14.1a2.6 2.6 0 0 1-3.3 3.3l-2.6 2.6a1.1 1.1 0 0 1-1.6-1.6l2.6-2.6a2.6 2.6 0 0 1 3.3-3.3l-1.5 1.5 1.6 1.6z"/></svg>`,

    // Linked folder with character silhouette: external MV/MZ character generator parts.
    mvMzGenerator: (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="display: block;" aria-hidden="true"><path d="M3 6.5A2 2 0 0 1 5 4.5h4.2l2 2H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="11.2" r="2.1"/><path d="M8.5 17.5a3.5 3.5 0 0 1 7 0"/></svg>`
};

const FORGE_TOOLS = [
    {
        id: 'character-3d-builder',
        nameKey: 'menu.character3dBuilder',
        descriptionKey: 'forge.character3dBuilder.description',
        icon: FORGE_ICONS.character3dBuilder,
        ctor: () => new Character3DBuilder(),
        getter: 'character3dBuilder'
    },
    {
        id: 'character-groups',
        nameKey: 'menu.characterGroups',
        descriptionKey: 'forge.characterGroups.description',
        icon: FORGE_ICONS.characterGroups,
        ctor: () => new RRCharacterGroups.Tool(),
        getter: 'characterGroups'
    },
    {
        id: 'prop-builder',
        nameKey: 'menu.propBuilder',
        descriptionKey: 'forge.propBuilder.description',
        icon: FORGE_ICONS.propBuilder,
        ctor: () => new PropBuilder(),
        getter: 'propBuilder'
    },
    {
        id: 'assembly-builder',
        nameKey: 'menu.assemblyBuilder',
        descriptionKey: 'forge.assemblyBuilder.description',
        icon: FORGE_ICONS.assemblyBuilder,
        ctor: () => new AssemblyBuilder(),
        getter: 'assemblyBuilder'
    },
    {
        id: 'animation-generator',
        nameKey: 'menu.animationGenerator',
        descriptionKey: 'forge.animationGenerator.description',
        icon: FORGE_ICONS.animationGenerator,
        ctor: () => new AnimationGenerator(),
        getter: 'animationGenerator'
    },
    {
        id: 'effekseer-generator',
        nameKey: 'menu.effekseerGenerator',
        descriptionKey: 'forge.effekseerGenerator.description',
        icon: FORGE_ICONS.effekseerGenerator,
        ctor: () => new EffekseerGenerator(),
        getter: 'effekseerGenerator'
    },
    {
        id: 'sound-effect-generator',
        nameKey: 'menu.soundEffectGenerator',
        descriptionKey: 'forge.soundEffectGenerator.description',
        icon: FORGE_ICONS.soundEffectGenerator,
        ctor: () => new SoundEffectGenerator(),
        getter: 'soundEffectGenerator'
    },
    {
        id: 'voiceover-studio',
        nameKey: 'menu.voiceoverStudio',
        descriptionKey: 'forge.voiceoverStudio.description',
        icon: FORGE_ICONS.voiceoverStudio,
        ctor: () => new VoiceoverStudio(),
        getter: 'voiceoverStudio'
    },
    {
        id: 'music-generator',
        nameKey: 'menu.musicGenerator',
        descriptionKey: 'forge.musicGenerator.description',
        icon: FORGE_ICONS.musicGenerator,
        ctor: () => new MusicGenerator(),
        getter: 'musicGenerator'
    },
    {
        id: 'icon-generator',
        nameKey: 'menu.iconGenerator',
        descriptionKey: 'forge.iconGenerator.description',
        icon: FORGE_ICONS.iconGenerator,
        ctor: () => new IconGenerator(),
        getter: 'iconGenerator'
    },
    {
        id: 'steam-workshop',
        nameKey: 'menu.steamWorkshop',
        descriptionKey: 'forge.steamWorkshop.description',
        icon: FORGE_ICONS.steamWorkshop,
        ctor: () => new ForgeWorkshop(),
        getter: 'steamWorkshop'
    },
    {
        id: 'project-tools',
        nameKey: 'menu.projectTools',
        descriptionKey: 'forge.projectTools.description',
        icon: FORGE_ICONS.projectTools,
        ctor: () => new ProjectTools(),
        getter: 'projectTools'
    },
    {
        id: 'mvmz-generator',
        nameKey: 'menu.mvMzGenerator',
        descriptionKey: 'forge.mvMzGenerator.description',
        icon: FORGE_ICONS.mvMzGenerator,
        ctor: () => new MvMzGeneratorTool(),
        getter: 'mvMzGenerator'
    }
    // Future tools register here.
];

class ForgeManager {
    constructor(projectController) {
        this.projectController = projectController;
        this.workspaceModal = null;
        this.activeToolId = null;
        this._mountedTool = null;
        this._closeRequest = null;
        window.addEventListener('rr-forge-docked', () => {
            // A destroyed native window loses its DOM listeners. Rebuild the shell before reopening.
            const shown = this.workspaceModal && this.workspaceModal.style.display !== 'none';
            this._detachTool();
            this.workspaceModal?._rrModalKeys?.dispose?.();
            this.workspaceModal?.remove();
            this.workspaceModal = null;
            if (shown) this._open();
        });
        // Tool instances are lazy-cached on this object via tool.getter.
        window.addEventListener('rr-language-changed', () => {
            if (!this.workspaceModal || this.workspaceModal.style.display === 'none') return;
            // A tool with work in hand that a re-mount would throw away (a running project tool) keeps
            // its page: only the workspace's own words change.
            const tool = FORGE_TOOLS.find(t => t.id === this.activeToolId), instance = tool && this[tool.getter];
            if (instance && typeof instance.holdsWork === 'function' && instance.holdsWork()) this._relabelWorkspace();
            else this._renderWorkspace();
        });
    }

    _t(key) {
        return window.I18n ? window.I18n.t(key) : key;
    }

    /** A phrase (not a key) in the editor's language. */
    _tx(text) {
        return window.I18n && typeof window.I18n.tText === 'function' ? window.I18n.tText(text) : text;
    }

    /** Open the workspace (called by toolbar button + File>Forge>Forge Launcher). */
    showLauncher() {
        this._open();
    }

    /** Open the workspace and activate a specific tool by id. */
    openTool(toolId) {
        if (!FORGE_TOOLS.some(tool => tool.id === toolId)) return;
        // The Forge is showing another tool that holds work (a running project tool), and
        // opening this one closes it: the same question first that the sidebar asks.
        // With nothing held it opens at once, in the same turn, as callers expect.
        const shown = !!this.workspaceModal && this.workspaceModal.style.display !== 'none';
        if (shown && toolId !== this.activeToolId && this._holdsWork()) {
            const from = this.activeToolId;
            this._confirmDiscard().then(discard => {
                if (discard && this.activeToolId === from && this.workspaceModal) this._open(toolId);
            });
            return;
        }
        this._open(toolId);
    }

    _open(toolId = this.activeToolId) {
        // The sidebar is the one list of tools: the Forge opens on the last tool used, else the first.
        if (!FORGE_TOOLS.some(tool => tool.id === toolId)) toolId = FORGE_TOOLS[0].id;
        if (!this.workspaceModal) this._createWorkspace();
        const shownBefore = this.workspaceModal.style.display !== 'none';
        if (!shownBefore || toolId !== this.activeToolId) {
            this.activeToolId = toolId;
            this._renderWorkspace();
        }
        this.workspaceModal.style.display = 'flex';
        if (typeof RRForgeWindow !== 'undefined') RRForgeWindow.open(this.workspaceModal, { shownBefore });
        this.workspaceModal?._rrModalKeys?.enter?.();
    }

    _detachTool() {
        if (this._mountedTool && typeof this._mountedTool.detach === 'function') this._mountedTool.detach();
        this._mountedTool = null;
    }

    close() {
        this._detachTool();
        this.workspaceModal?._rrModalKeys?.leave?.();
        if (this.workspaceModal) this.workspaceModal.style.display = 'none';
        if (typeof RRForgeWindow !== 'undefined') RRForgeWindow.hidePopout();
    }

    /**
     * Escape, the × and the window's own close: the Forge closes, first asking
     * whether to drop the work a tool holds unsaved. Resolves whether it closed.
     */
    requestClose() {
        if (this._closeRequest) return this._closeRequest;
        if (!this.workspaceModal || this.workspaceModal.style.display === 'none') return Promise.resolve(false);
        // Cleared once it has settled. Cleared from inside it, it was not: with nothing held the close runs through
        // without waiting, its `finally` came before the promise was stored, and the promise stood for good. Every
        // close after the first answered "closed" and did nothing (owner, 2026-12-11: "close it exactly one time").
        const request = (async () => {
            if (this._holdsWork() && !await this._confirmDiscard()) return false;
            this.close();
            return true;
        })();
        this._closeRequest = request;
        const clear = () => { if (this._closeRequest === request) this._closeRequest = null; };
        request.then(clear, clear);
        return request;
    }

    /** The open tool has work a close or a switch to another tool would throw away. */
    _holdsWork() {
        const tool = FORGE_TOOLS.find(entry => entry.id === this.activeToolId);
        const instance = tool && this[tool.getter];
        return !!(instance && typeof instance.holdsWork === 'function' && instance.holdsWork());
    }

    /** Asks whether to drop the open tool's unsaved work. Resolves true to go on. */
    async _confirmDiscard() {
        const tool = FORGE_TOOLS.find(entry => entry.id === this.activeToolId);
        const tt = text => (window.I18n ? window.I18n.tText(text) : text);
        if (typeof RRDialog === 'undefined') return false;
        const name = tool ? this._t(tool.nameKey) : this._t('menu.forge');
        return RRDialog.confirm(
            `${tt('Discard the unsaved changes in')} ${name}?`,
            { title: tt('Unsaved Changes'), ok: tt('Discard Changes'), danger: true });
    }

    /**
     * Drop cached tool state when the open project changes so saves/loads
     * never target a previous project's path.
     */
    onProjectChanged() {
        for (const tool of FORGE_TOOLS) {
            const instance = this[tool.getter];
            if (!instance) continue;
            if (typeof instance.detach === 'function') instance.detach();
            if ('projectPath' in instance) instance.projectPath = null;
            // The design last opened was another project's: saving under its name here must ask, and never move (delete) a file.
            if ('_openedDesign' in instance) instance._openedDesign = null;
            if ('designGroup' in instance) instance.designGroup = '';
            if (instance.imageCache && typeof instance.imageCache.clear === 'function') instance.imageCache.clear();
        }
        this._mountedTool = null;
        if (this.workspaceModal && this.workspaceModal.style.display !== 'none') {
            this._renderWorkspace();
        }
    }

    _createWorkspace() {
        this.workspaceModal = document.createElement('div');
        this.workspaceModal.id = 'forge-workspace';
        this.workspaceModal.className = 'rr-modal-overlay forge-workspace-overlay';
        this.workspaceModal.style.display = 'none';
        // Keep the frame itself mounted: its drag handlers, size observer and native window
        // belong to this panel, even when a tool or the language changes inside it.
        this.workspaceModal.innerHTML = `
            <div class="rr-modal rr-forge-window">
                <div class="rr-modal-header">
                    <div class="rr-forge-heading">
                        <span class="rr-forge-brand">${FORGE_ICONS.forge(22)}</span>
                        <div class="rr-modal-title"></div>
                    </div>
                    <button type="button" class="rr-forge-close" aria-label="${this._tx('Close')}">&times;</button>
                </div>
                <div class="rr-forge-workspace-body"></div>
            </div>`;
        this.workspaceModal.querySelector('.rr-forge-close').addEventListener('click', () => this.requestClose());
        const appendToMain = (document.body.__rrPopout_appendChild && document.body.__rrPopout_appendChild.original)
            || (typeof Node !== 'undefined' && document.body instanceof Node ? Node.prototype.appendChild : document.body.appendChild);
        appendToMain.call(document.body, this.workspaceModal);
        if (typeof RRForgeWindow !== 'undefined') RRForgeWindow.install(this.workspaceModal);
        window.RRKeyboardNavigation?.modal(this.workspaceModal, { onEscape: () => this.requestClose() });
    }

    _renderWorkspace() {
        this._detachTool();
        const sidebarHtml = FORGE_TOOLS.map(tool => {
            const active = tool.id === this.activeToolId;
            const name = this._t(tool.nameKey);
            return `
                <div class="rr-forge-sidebar-item${active ? ' is-active' : ''}" data-tool-id="${tool.id}" title="${this._t(tool.descriptionKey).replace(/"/g, '&quot;')}">
                    <span style="line-height: 1; color: var(--color-accent-bright); flex-shrink: 0; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center;">${tool.icon(18)}</span>
                    <span class="rr-forge-sidebar-name">${name}</span>
                </div>
            `;
        }).join('');

        const activeTool = FORGE_TOOLS.find(t => t.id === this.activeToolId);
        const titleSuffix = activeTool ? ` | ${this._t(activeTool.nameKey)}` : '';
        const titleText = this._t('menu.forge') + titleSuffix;

        this.workspaceModal.querySelector('.rr-modal-title').textContent = titleText;
        this.workspaceModal.querySelector('.rr-forge-close').setAttribute('aria-label', this._tx('Close'));
        this._syncPopoutTitle(titleText);
        this.workspaceModal.querySelector('.rr-forge-workspace-body').innerHTML = `
                    <div class="rr-forge-sidebar">
                        <div class="rr-forge-tools-header lit-section-header">${this._t('forge.tools')}</div>
                        ${sidebarHtml}
                    </div>
                    <div class="rr-forge-content" style="overflow: hidden; min-width: 0; display: flex; flex-direction: column;"></div>
        `;

        this.workspaceModal.querySelectorAll('.rr-forge-sidebar-item').forEach(el => {
            el.addEventListener('click', () => this._activateTool(el.dataset.toolId));
        });

        // Re-mount the active tool's UI if there was one (e.g. after a re-render).
        if (this.activeToolId) {
            const contentEl = this.workspaceModal.querySelector('.rr-forge-content');
            const tool = FORGE_TOOLS.find(t => t.id === this.activeToolId);
            if (tool && contentEl) {
                if (!this[tool.getter]) this[tool.getter] = tool.ctor();
                this[tool.getter].renderInto(contentEl, this.projectController);
                this._mountedTool = this[tool.getter];
            }
        }
    }

    _syncPopoutTitle(titleText) {
        const doc = this.workspaceModal?.ownerDocument;
        if (doc && typeof document !== 'undefined' && doc !== document) doc.title = titleText;
        if (typeof RRDetachedWindow !== 'undefined' && typeof RRDetachedWindow.refreshDock === 'function') {
            RRDetachedWindow.refreshDock();
        }
    }

    /** The workspace's own words in the language now set, leaving the active tool's page as it is. */
    _relabelWorkspace() {
        const activeTool = FORGE_TOOLS.find(t => t.id === this.activeToolId);
        const titleText = this._t('menu.forge') + (activeTool ? ` | ${this._t(activeTool.nameKey)}` : '');
        const title = this.workspaceModal.querySelector('.rr-modal-title');
        if (title) title.textContent = titleText;
        const toolsHeader = this.workspaceModal.querySelector('.rr-forge-tools-header');
        if (toolsHeader) toolsHeader.textContent = this._t('forge.tools');
        const closeBtn = this.workspaceModal.querySelector('.rr-forge-close');
        if (closeBtn && typeof closeBtn.setAttribute === 'function') closeBtn.setAttribute('aria-label', this._tx('Close'));
        this.workspaceModal.querySelectorAll('.rr-forge-sidebar-item').forEach(el => {
            const tool = FORGE_TOOLS.find(t => t.id === el.dataset.toolId), name = el.querySelector('.rr-forge-sidebar-name');
            if (tool) {
                const desc = this._t(tool.descriptionKey);
                if (typeof el.setAttribute === 'function') el.setAttribute('title', desc);
                else el.title = desc;
                if (name) name.textContent = this._t(tool.nameKey);
            }
        });
        this._syncPopoutTitle(titleText);
    }

    _activateTool(toolId) {
        const tool = FORGE_TOOLS.find(t => t.id === toolId);
        if (!tool || this.activeToolId === toolId) return;

        const from = this.activeToolId;
        const leave = () => {
            if (!this[tool.getter]) this[tool.getter] = tool.ctor();
            this.activeToolId = toolId;
            this._renderWorkspace();
        };
        // A running project tool is closed by the switch: ask first, as closing the Forge does.
        if (!this._holdsWork()) { leave(); return; }
        this._confirmDiscard().then(discard => {
            if (discard && this.activeToolId === from && this.workspaceModal) leave();
        });
    }
}
