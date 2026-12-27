/**
 * DatabaseEditorUI.js
 * Handles all database editing UI functionality for RPG Reactor
 * Extracted from main.js for better code organization
 */

class DatabaseEditorUI {
    constructor(databaseManager, project, callbacks = {}) {
        this.databaseManager = databaseManager;
        this.currentProject = project;
        this.callbacks = callbacks;
        this._detailGeneration = 0;
        this._listGeneration = 0;
        this._activeDatabaseList = null;

        // Clipboard for list copy/cut/paste
        this.listClipboard = null;  // { type, entry }

        // Backs the list context menu's Referenced by command. Holds the
        // manager, not a snapshot, so it always scans the live database.
        this.referenceFinder = new DatabaseReferenceFinder(databaseManager);

        // Initialize modular editors
        this.commonUI = new DatabaseCommonUI(databaseManager, { getCurrentProject: () => this.currentProject });
        this.commonUI.databaseEditor = this;
        this.actorEditor = new DatabaseActorEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.classEditor = new DatabaseClassEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.skillEditor = new DatabaseSkillEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.itemEditor = new DatabaseItemEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.weaponEditor = new DatabaseWeaponEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.armorEditor = new DatabaseArmorEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.enemyEditor = new DatabaseEnemyEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.stateEditor = new DatabaseStateEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.questEditor = typeof DatabaseQuestEditor !== 'undefined'
            ? new DatabaseQuestEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this) : null;
        this.vehicleEditor = typeof DatabaseVehicleEditor !== 'undefined'
            ? new DatabaseVehicleEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this) : null;
        this.structureEditor = typeof DatabaseStructureEditor !== 'undefined'
            ? new DatabaseStructureEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this) : null;
        this.musicSequenceEditor = typeof DatabaseMusicSequenceEditor !== 'undefined'
            ? new DatabaseMusicSequenceEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this) : null;
        this.animationEditor = new DatabaseAnimationEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        const eventProjectManager = {
            getCurrentProject: () => this.currentProject,
            getTilemapManager: () => callbacks.getTilemapManager ? callbacks.getTilemapManager() : null,
            get tilemapManager() {
                return callbacks.getTilemapManager ? callbacks.getTilemapManager() : null;
            }
        };
        this.troopEditor = new DatabaseTroopEditor(databaseManager, eventProjectManager, this.commonUI, this);
        this.tilesetEditor = new DatabaseTilesetEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.reactor3dEditor = new Database3DEditor(databaseManager, { getCurrentProject: () => this.currentProject });
        if (typeof BattlePresentationEditor !== 'undefined') {
            this.battlePresentationEditor = new BattlePresentationEditor(this);
            this.actionSequenceEditor = new DatabaseActionSequenceEditor(this);
        }
        const system1ProjectManager = {
            getCurrentProject: () => this.currentProject,
            get tilemapManager() {
                return callbacks.getTilemapManager ? callbacks.getTilemapManager() : null;
            }
        };
        this.system1Editor = new DatabaseSystem1Editor(databaseManager, system1ProjectManager, this.commonUI, this);
        this.onlineEditor = typeof DatabaseOnlineEditor !== 'undefined' ? new DatabaseOnlineEditor(databaseManager) : null;
        this.steamEditor = typeof DatabaseSteamEditor !== 'undefined' ? new DatabaseSteamEditor(databaseManager) : null;
        this.characterCreationEditor = typeof DatabaseCharacterCreationEditor !== 'undefined' ? new DatabaseCharacterCreationEditor(databaseManager) : null;
        this.system2Editor = new DatabaseSystem2Editor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);
        this.elementsEditor = typeof DatabaseElementsEditor !== 'undefined'
            ? new DatabaseElementsEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI) : null;
        this.featuresEditor = typeof DatabaseFeaturesEditor !== 'undefined'
            ? new DatabaseFeaturesEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this) : null;
        this.controlsEditor = typeof DatabaseControlsEditor !== 'undefined' ? new DatabaseControlsEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this) : null;
        this.commonEventEditor = new DatabaseCommonEventEditor(databaseManager, eventProjectManager, this.commonUI, this);
        this.userInterfaceEditor = new DatabaseUserInterfaceEditor(databaseManager, { getCurrentProject: () => this.currentProject }, this.commonUI, this);

        if (typeof window !== 'undefined') {
            window.addEventListener('rr-language-changed', () => {
                this.closeDatabaseActionMenu();
                const activeType = document.querySelector('.database-nav-item.active')?.dataset.type;
                this.setupDatabaseNavigation();
                this.refreshDatabaseChrome();
                if (document.getElementById('database-viewer')?.classList.contains('active')) {
                    if (activeType === 'types') this.showTypesEditor();
                    if (activeType === 'terms') this.showTermsEditor();
                }
            });
            // Its window destroyed under it (a crash): the Database is back in the page with its
            // handlers gone, so it closes and is built afresh at the next opening.
            window.addEventListener('rr-database-docked', event => {
                if (!event.detail?.windowGone) return;
                const viewer = document.getElementById('database-viewer');
                if (viewer?.classList.contains('active')) this.closeDatabaseViewer();
                viewer?._rrModalKeys?.dispose?.();
                const nav = document.getElementById('database-navigation');
                if (nav) nav.innerHTML = '';
            });
            window.addEventListener('rr-database-list-labels-changed', () => {
                this._activeDatabaseList?.refresh();
            });
        }
    }

    _t(key, params = {}) {
        return typeof window !== 'undefined' && window.I18n ? window.I18n.t(key, params) : key;
    }

    _tt(text) {
        return window.I18n ? window.I18n.tText(text) : text;
    }

    /** Whether a Reactor feature is on in this project (Database › Reactor Features); on when the registry is absent. */
    featureOn(id) {
        const features = typeof window !== 'undefined' ? window.ReactorFeatures : null;
        return !features || features.on(id, this.databaseManager?.getSystem?.() || {});
    }

    _dbTitle(type, fallback = type) {
        return typeof window !== 'undefined' && window.I18n?.tDbType ? window.I18n.tDbType(type, fallback) : fallback;
    }

    editorNamesModule() {
        return this.databaseManager?.editorNamesModule?.()
            || (typeof globalThis !== 'undefined' ? globalThis.RREditorNames : null);
    }

    getEditorName(type, id) {
        const names = this.editorNamesModule();
        return names ? names.get(this.databaseManager?.data?.editorNames, type, id) : '';
    }

    setEditorName(type, id, value) {
        const names = this.editorNamesModule();
        if (!names || !names.SECTIONS.includes(type)) return '';
        const before = names.get(this.databaseManager.data.editorNames, type, id);
        this.databaseManager.data.editorNames = names.set(
            this.databaseManager.data.editorNames || names.create(), type, id, value);
        const after = names.get(this.databaseManager.data.editorNames, type, id);
        if (after !== before) this._markDatabaseMutation();
        return after;
    }

    getDatabaseListLabels() {
        const value = this.callbacks.getDatabaseListLabels?.()
            || (typeof window !== 'undefined' && window.reactor?.optionsManager?.getDatabaseListLabels?.())
            || 'editorFirst';
        return ['editorFirst', 'gameFirst', 'gameOnly'].includes(value) ? value : 'editorFirst';
    }

    databaseEntryLabels(entry, type) {
        const gameName = String(entry?.name || '');
        const editorName = this.getEditorName(type, entry?.id);
        const unnamed = this._t('common.unnamed');
        const mode = this.getDatabaseListLabels();
        if (mode === 'gameOnly' || !editorName) {
            return { primary: gameName || unnamed, secondary: '', editorName };
        }
        if (mode === 'gameFirst') {
            return { primary: gameName || unnamed, secondary: editorName, editorName };
        }
        return { primary: editorName, secondary: gameName, editorName };
    }

    /**
     * Write a list row's name. A quest's name is drawn by the quest log with
     * drawTextEx and commonly carries `\I[n]` (an imported one nearly always
     * does), so the Quests list shows it the way the player reads it - icon
     * and words, other codes dropped - rather than as markup. Every other
     * tab keeps the name as typed.
     */
    paintDatabaseListName(span, text, type) {
        if ((type === 'quests' || type === 'elements') && window.RRIconCodes) window.RRIconCodes.paint(span, text);
        else span.textContent = text;
    }

    refreshDatabaseListLabel(entry, type) {
        const listEl = document.getElementById('database-list');
        // Asked for by its id: this runs on every keystroke in a name field, and a list can be thousands of rows.
        const item = Number.isInteger(entry?.id) ? listEl?.querySelector(`.database-list-item[data-entry-id="${entry.id}"]`) : null;
        if (!item) return;
        const labels = this.databaseEntryLabels(entry, type);
        item.dataset.entryName = labels.primary;
        const nameSpan = item.querySelector('.database-list-name');
        if (nameSpan) this.paintDatabaseListName(nameSpan, labels.primary, type);
        let altSpan = item.querySelector('.database-list-alt');
        if (labels.secondary) {
            if (!altSpan) {
                altSpan = document.createElement('span');
                altSpan.className = 'database-list-alt';
                item.insertBefore(altSpan, item.querySelector('.database-list-id'));
            }
            altSpan.textContent = labels.secondary;
        } else {
            altSpan?.remove();
        }
    }

    _selectEntryMarkup(type) {
        if (type === 'vehicles') return `<div style="padding:24px;line-height:1.5"><p>${rrEscapeHtml(this._t('vehicle.placeHint'))}</p><button class="rr-ui-first-run-create rr-button-primary">+ ${rrEscapeHtml(this._t('vehicle.add'))}</button></div>`;

        if (type === 'userInterfaces' && this.databaseManager && this.databaseManager.data
            && !(this.databaseManager.data.userInterfaces || []).some(Boolean)) {
            // A project from before the section existed opens on an empty
            // list; say what the section is for and offer the first record.
            const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
            return `<div class="rr-ui-first-run">
                <div class="rr-ui-first-run-title">${tt('No interfaces yet')}</div>
                <p>${tt("Lay out menus, dialogs, and HUD panels on a canvas at the game's screen size, and open them from a Call User Interface event command.")}</p>
                <p>${tt('Capture from Game shows the menus your project has today, plugins included, as a reference layer to build on.')}</p>
                <button type="button" class="rr-button-primary rr-ui-first-run-create">${tt('Create Interface')}</button>
            </div>`;
        }
        return `<p style="color: var(--color-text-muted); text-align: center; margin-top: 100px;">${this._t('db.selectEntry')}</p>`;
    }

    refreshDatabaseChrome() {
        document.querySelectorAll('.database-nav-item').forEach(item => {
            item.textContent = this._dbTitle(item.dataset.type, item.dataset.fallbackName || item.textContent);
        });
        document.querySelectorAll('.database-nav-section').forEach(heading => {
            if (heading.dataset.name) heading.textContent = this._tt(heading.dataset.name);
        });
        const titleEl = document.getElementById('database-viewer-title');
        const active = document.querySelector('.database-nav-item.active');
        if (titleEl && active) titleEl.textContent = this._dbTitle(active.dataset.type, titleEl.textContent);
        const searchInput = document.querySelector('.database-search-container input');
        if (searchInput && active) searchInput.placeholder = this._t('db.search', { title: this._dbTitle(active.dataset.type) });
        const addBtn = document.querySelector('.database-add-btn');
        if (addBtn) addBtn.textContent = this._t('common.new');
        const deleteBtn = document.querySelector('.database-delete-btn');
        if (deleteBtn) deleteBtn.textContent = this._t('common.delete');
        const changeMaxBtn = document.querySelector('.database-change-max-btn');
        if (changeMaxBtn) changeMaxBtn.textContent = this._t('db.changeMaximum');
    }

    /**
     * Update the current project reference
     */
    setCurrentProject(project) {
        // The Database beside the map belongs to the project it opened on.
        if (project !== this.currentProject && this.currentProject
                && typeof document !== 'undefined' && document.getElementById?.('database-viewer')?.classList?.contains?.('active')) {
            this.closeDatabaseViewer();
        }
        if (project !== this.currentProject) {
            this.saveDatabaseSelections();
            this.cleanupDatabaseDetail();
            this._dataSnapshot = null;
            this._databaseSession = (this._databaseSession || 0) + 1;
            this.setDatabaseSaveInFlight(false);
        }
        this.currentProject = project;
        this._detailGeneration++;
        this._listGeneration++;
        this._activeDatabaseList = null;
    }

    /**
     * Update status message (calls back to main app)
     */
    updateStatus(message) {
        if (this.callbacks.updateStatus) {
            this.callbacks.updateStatus(message);
        }
    }

    _markDatabaseMutation() {
        if (!this.databaseManager) return;
        this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
    }

    /**
     * The record last selected on a list page of the open project: this
     * session's, else the one kept from an earlier session; undefined where
     * none was.
     */
    recalledDatabaseSelection(type) {
        const project = this.currentProject?.path || '';
        const kept = this._listSelections;
        if (kept && kept.project === project && kept.ids.has(type)) return kept.ids.get(type);
        const helper = typeof window !== 'undefined' ? window.RRDatabaseSections : null;
        return helper?.recallSelection ? helper.recallSelection(project, type) : undefined;
    }

    /** Keep the record selected on a list page: at once for this session, and shortly after in the per-user file. */
    rememberDatabaseSelection(type, id) {
        if (!type || !Number.isInteger(id)) return;
        const project = this.currentProject?.path || '';
        if (!this._listSelections || this._listSelections.project !== project) {
            this.saveDatabaseSelections();
            this._listSelections = { project, ids: new Map(), unsaved: new Set() };
        }
        const kept = this._listSelections;
        if (kept.ids.get(type) === id) return;
        kept.ids.set(type, id);
        kept.unsaved.add(type);
        // Walking a list with the arrow keys is one write, not one a row.
        if (typeof setTimeout !== 'function') return;
        clearTimeout(this._listSelectionTimer);
        this._listSelectionTimer = setTimeout(() => this.saveDatabaseSelections(), 400);
    }

    /** Write the selections not yet in the per-user file. */
    saveDatabaseSelections() {
        if (this._listSelectionTimer) clearTimeout(this._listSelectionTimer);
        this._listSelectionTimer = null;
        const kept = this._listSelections;
        const helper = typeof window !== 'undefined' ? window.RRDatabaseSections : null;
        if (!kept || !kept.unsaved.size || !helper?.rememberSelection) return;
        for (const type of kept.unsaved) helper.rememberSelection(kept.project, type, kept.ids.get(type));
        kept.unsaved.clear();
    }

    /** The record a list page opens on: `wanted` when it is there, else the one last selected there, else the first. */
    openingDatabaseEntry(type, data, wanted) {
        if (!Array.isArray(data) || !data.length) return null;
        const find = id => (Number.isInteger(id) ? data.find(entry => entry && entry.id === id) : null);
        return find(wanted) || find(this.recalledDatabaseSelection(type)) || data.find(Boolean) || null;
    }

    /**
     * The folding of the detail pane's sections: every card folds from its
     * header and stays as the user left it, per project and per page.
     */
    databaseSections() {
        const helper = typeof window !== 'undefined' ? window.RRDatabaseSections : null;
        const detail = typeof document !== 'undefined' ? document.getElementById?.('database-detail') : null;
        if (!helper || !detail) return null;
        if (!this._sections || this._sections.root !== detail) {
            this._sections?.dispose();
            this._sections = helper.attach(detail, {
                page: () => this._databasePage,
                project: () => this.currentProject?.path || '',
                // A battle card (data-section-default) is folded until the project fights its way, or its record sets something in it.
                defaults: (page, key, section) => helper.battleCardFolded(key, section, () => this.battleModes())
            });
        }
        return this._sections;
    }

    /** Put the sections of the page just drawn the way the user left them. */
    refreshDatabaseSections() {
        this.databaseSections()?.refresh({ sync: true });
    }

    _mapDataFolder() {
        const folder = this.currentProject?.path;
        return folder ? String(folder).replace(/[\\/]+$/, '') + '/data' : '';
    }

    /**
     * Which battles on the map the project fights anywhere, `{ tactical,
     * action }` (Action and First Person are one): the database, the open
     * map, and what the map files said.
     */
    battleModes() {
        const helper = typeof window !== 'undefined' ? window.RRDatabaseSections : null;
        const manager = this.databaseManager;
        if (!helper || !manager) return { tactical: false, action: false };
        try {
            return helper.battleModes({
                system: manager.getSystem?.(),
                troops: manager.getTroops?.(),
                commonEvents: manager.getCommonEvents?.(),
                openMap: window.reactor?.eventManager?.currentMap || null,
                maps: this._battleScan?.modes(this._mapDataFolder())
            });
        } catch (error) {
            return { tactical: false, action: false };
        }
    }

    /**
     * Read the project's map files for battles on the map, once per Database
     * session and off the page's way; a find unfolds the battle cards the
     * user never touched.
     */
    scanMapBattles() {
        const helper = typeof window !== 'undefined' ? window.RRDatabaseSections : null;
        const folder = this._mapDataFolder();
        const session = this._databaseSession || 0;
        if (!helper || !folder || (this._battleScanSession === session && this._battleScanFolder === folder)) return;
        this._battleScanSession = session;
        this._battleScanFolder = folder;
        this._battleScan ||= helper.createBattleScan();
        const scan = this._battleScan;
        // The two cards follow their own way of fighting: either answer changing is news.
        const found = () => { const modes = scan.modes(folder); return modes ? `${modes.tactical}/${modes.action}` : ''; };
        const before = found();
        scan.run(folder).then(() => {
            if (found() !== before && this._battleScanFolder === folder) this._sections?.refresh();
        });
    }

    /**
     * A click on a part of the detail that takes no focus (a preview canvas) leaves the focus on
     * the page: the keys pressed after it still belong to the detail, never to the record list.
     */
    /** Whether a key's target is no control: a page itself or its body, in this window or the Database's own. */
    static isPageTarget(target) {
        if (!target) return false;
        if (target.nodeType === 9 || (typeof document !== 'undefined' && (target === document || target === document.body))) return true;
        return !!target.ownerDocument && target === target.ownerDocument.body;
    }

    _keyFollowsDetailClick(event, detailEl) {
        const lastClick = this._lastDatabasePointerTarget;
        return !!(DatabaseEditorUI.isPageTarget(event.target) && detailEl && lastClick && typeof lastClick === 'object'
            && lastClick !== detailEl && detailEl.contains(lastClick));
    }

    cleanupDatabaseListChrome() {
        const listEl = document.getElementById('database-list');
        const parent = listEl?.parentNode;
        if (!parent) return;

        parent.querySelectorAll('.database-search-container, .database-button-bar, .database-list-pager, .database-change-max-btn').forEach(el => el.remove());

        if (this._listKeyHandler) {
            document.removeEventListener('keydown', this._listKeyHandler);
            this._listKeyHandler = null;
        }
    }

    setActiveDatabaseNav(type) {
        this._databasePage = type;
        document.querySelectorAll('.database-nav-item').forEach(item => {
            item.classList.toggle('active', item.dataset.type === type);
        });
        document.getElementById('database-navigation')?._rrRoving?.sync();
    }

    captureDetailContext() {
        const generation = this._detailGeneration;
        const project = this.currentProject;
        const dataGeneration = this.databaseManager?.dataGeneration;
        return () => generation === this._detailGeneration && project === this.currentProject
            && dataGeneration === this.databaseManager?.dataGeneration;
    }

    registerDetailModal(modal, dispose = () => modal.remove()) {
        const current = this.captureDetailContext();
        (this._detailCleanups ||= []).push(() => { modal.inert = true; dispose(); });
        return () => current() && modal.isConnected;
    }

    cleanupDatabaseDetail() {
        this._renderedDetail = null;
        this.tilesetEditor?.resetFlagEditing?.({ refresh: false });
        this.troopEditor?.disposePreviewLayout?.();
        this.vehicleEditor?.dispose?.();
        this.controlsEditor?.detach?.();
        this.actionSequenceEditor?.dispose();
        this.battlePresentationEditor?.dispose();
        this._detailGeneration = (this._detailGeneration || 0) + 1;
        this.closeDatabaseActionMenu();
        this._textCodeDetach?.();
        this._textCodeDetach = null;
        const cleanups = this._detailCleanups || [];
        this._detailCleanups = [];
        for (const cleanup of cleanups) cleanup();
        const animation = this.animationEditor;
        if (animation) {
            animation._previewSetupGeneration = (animation._previewSetupGeneration || 0) + 1;
            animation._currentEffekseerStop?.();
            animation._currentEffekseerStop = null;
            animation._runDetailCleanups?.();
        }
        this.userInterfaceEditor?.detach?.();
        this.reactor3dEditor?._disposePreview?.();
        if (this.reactor3dEditor) this.reactor3dEditor._detail = null;
        this.structureEditor?.detach?.();
        if (typeof document !== 'undefined') {
            const detail = document.getElementById?.('database-detail');
            if (detail) detail.innerHTML = '';
        }
    }

    prepareDatabaseSection(type, title, options = {}) {
        this.cleanupDatabaseDetail();
        const viewer = document.getElementById('database-viewer');
        const navEl = document.getElementById('database-navigation');
        const titleEl = document.getElementById('database-viewer-title');
        const listEl = document.getElementById('database-list');
        const listPanelEl = document.getElementById('database-list-panel');
        const detailEl = document.getElementById('database-detail');
        const showListPanel = options.showListPanel !== false;

        if (navEl) this.syncDatabaseNavigation(navEl);

        this.cleanupDatabaseListChrome();
        this.setActiveDatabaseNav(type);

        if (titleEl) titleEl.textContent = title;
        if (listEl) listEl.innerHTML = '';
        if (detailEl) {
            detailEl.style.flex = showListPanel ? '' : '1';
            detailEl.innerHTML = '';
        }
        if (listPanelEl) {
            listPanelEl.style.display = showListPanel ? '' : 'none';
        }
        if (viewer) this.presentDatabaseViewer(viewer);

        this.takeDatabaseSnapshot();
        this.setupDatabaseControls();
        viewer?._rrModalKeys?.enter();

        return { viewer, titleEl, listEl, listPanelEl, detailEl };
    }

    /** Show the Database: in its own window beside the map (another screen too), else floating in the page. */
    presentDatabaseViewer(viewer) {
        const shownBefore = viewer.classList.contains('active');
        if (typeof RRDatabaseWindow !== 'undefined') RRDatabaseWindow.install(viewer);
        viewer.classList.add('active');
        if (!shownBefore && typeof RRDatabaseWindow !== 'undefined') RRDatabaseWindow.open(viewer, { shownBefore });
    }

    closeDatabaseViewer() {
        this.saveDatabaseSelections();
        this.cleanupDatabaseDetail();
        this._databaseSession = (this._databaseSession || 0) + 1;
        this.setDatabaseSaveInFlight(false);
        // Whatever path closed the viewer, the Cancel baseline must not
        // leak into the next session (the once-per-session guard in
        // takeDatabaseSnapshot would keep a stale one alive).
        this._dataSnapshot = null;
        // HDR settings not written by now were let go (Cancel asked first).
        this.animationEditor?.clearHdrDrafts?.();
        this._listGeneration++;
        this._activeDatabaseList = null;
        this.closeDatabaseActionMenu();
        const viewer = document.getElementById('database-viewer');
        viewer?._rrModalKeys?.leave();

        if (this.animationEditor && this.animationEditor._currentEffekseerStop) {
            this.animationEditor._currentEffekseerStop();
            this.animationEditor._currentEffekseerStop = null;
        }

        if (this._listKeyHandler) {
            document.removeEventListener('keydown', this._listKeyHandler);
            this._listKeyHandler = null;
        }

        if (viewer) {
            viewer.classList.remove('active', 'rr-database-from-picker');
        }
        if (typeof RRDatabaseWindow !== 'undefined') RRDatabaseWindow.hidePopout();
    }

    revertDatabaseSnapshot() {
        // A copy taken before the data was loaded again (another project, a reload) is of other data:
        // it is dropped, never put back over what is loaded now.
        if (this._dataSnapshot && this._dataSnapshotGeneration !== undefined
            && this._dataSnapshotGeneration !== this.databaseManager.dataGeneration) {
            this._dataSnapshot = null;
            return;
        }
        if (this._dataSnapshot) {
            Object.assign(this.databaseManager.data, DatabaseEditorUI.carryStructureMemory('structures', this.databaseManager.data.structures, JSON.parse(this._dataSnapshot), 'structures'));
            if (this.currentProject?.maps) {
                this.databaseManager.data.mapInfos = this.currentProject.maps;
            }
            this._dataSnapshot = null;
            // Putting the data back is a change too: what is cached by this count is worked out again.
            this._markDatabaseMutation();
            if (typeof window !== 'undefined') window.reactor?.mapEditor?.syncSubgridFeature?.();
            // The open map drew the cancelled tileset (its sheets, its passability) and holds
            // that record: it takes the one put back.
            if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
                document.dispatchEvent(new CustomEvent('rr-tileset-saved', { detail: { tilesetId: null } }));
                // 3D shapes are previewed on the open map before they are saved: Cancel takes them back off it.
                document.dispatchEvent(new CustomEvent('rr-tileset-3d-saved', { detail: { tilesetId: null } }));
            }
        }
    }

    takeDatabaseSnapshot(force = false) {
        // Baseline for Cancel: capture once per viewer session. This runs on
        // every nav-category click, and retaking it there overwrote the
        // baseline with the already-edited state — Cancel then kept every
        // edit made before the last category switch, and the next save wrote
        // those "cancelled" edits to disk. (Apply intentionally refreshes
        // the baseline by assigning _dataSnapshot directly after saving;
        // OK/close null it so the next open captures fresh.)
        // It is stored as compact JSON rather than a second live object graph. This is
        // especially important for Tilesets, where every entry has 8,192 flags.
        if (this._dataSnapshot && !force) return;
        // A new session (not a baseline retaken after a save): the 3D Models page's files start a journal of their own.
        if (!this._dataSnapshot) this.reactor3dEditor?.beginFileSession?.();
        this._dataSnapshot = JSON.stringify(this.databaseManager.data);
        this._dataSnapshotGeneration = this.databaseManager.dataGeneration;
        this._snapshotTakes = (this._snapshotTakes || 0) + 1;
    }

    /**
     * Sections written to disk from outside the Database while it is open (a
     * start position set on the map, a structure kept from a selection): the
     * Cancel baseline takes each as it was written. Cancel used to put the
     * older data back, and the next save then wrote that over the file, or
     * deleted the structure just made.
     */
    adoptSaved(keys) {
        if (!this._dataSnapshot) return;
        const saved = this.databaseManager?.savedState || {};
        try {
            const snapshot = JSON.parse(this._dataSnapshot);
            let changed = false;
            for (const key of keys || []) {
                if (typeof saved[key] !== 'string') continue;
                const value = JSON.parse(saved[key]);
                // A section the project does not have is saved as null and absent from the data.
                if (value === null && !(key in snapshot)) continue;
                snapshot[key] = value;
                changed = true;
            }
            if (changed) this._dataSnapshot = JSON.stringify(snapshot);
        } catch (error) {
            console.warn('Database baseline was not updated:', error);
        }
    }

    /**
     * Run an editor's fill-in-the-defaults pass on a record it is opening.
     * Opening is not an edit: when the pass changed the record, the Cancel
     * baseline takes the filled-in record too, and so does the saved state
     * when the file had no unsaved edits, so viewing never asks to discard.
     */
    normalizeOnView(type, entry, normalize) {
        const manager = this.databaseManager;
        const before = JSON.stringify(entry);
        const saved = manager?.savedState?.[type];
        const result = normalize(entry);
        if (!entry || JSON.stringify(entry) === before) return result;
        // Whether the section was unedited before the pass, asked only now that the pass changed
        // the record: the answer makes the whole section into text, and most views change nothing.
        const section = manager?.data?.[type];
        const clean = saved !== undefined && typeof manager.serialize === 'function'
            && manager.serialize(Array.isArray(section) ? section.map(other => other === entry ? JSON.parse(before) : other) : section) === saved;
        if (clean) manager.captureSavedState(type);
        if (this._dataSnapshot && Number.isInteger(entry.id)) {
            try {
                const snapshot = JSON.parse(this._dataSnapshot);
                if (Array.isArray(snapshot[type]) && JSON.stringify(snapshot[type][entry.id]) === before) {
                    snapshot[type][entry.id] = JSON.parse(JSON.stringify(entry));
                    this._dataSnapshot = JSON.stringify(snapshot);
                }
            } catch (error) {
                console.warn('Database baseline was not updated:', error);
            }
        }
        return result;
    }

    /**
     * Work on the open Database page that lives outside its data: the 3D Models card's unsaved rig, face points,
     * effect, transform or pose, and Animations' edited HDR settings. Ctrl+S, Playtest and the editor's exit ask
     * after it as OK and Apply do (it was left out of them: owner's audit, 2026-12-06).
     */
    hasPendingPageWork() {
        const models = this.reactor3dEditor && this.reactor3dEditor._detail ? this.reactor3dEditor : null;
        return !!((models && models.hasPending && models.hasPending()) || (this.animationEditor && this.animationEditor.hasPendingHdr && this.animationEditor.hasPendingHdr()));
    }

    /** Write that work; false when some of it could not be written. */
    async savePendingPageWork() {
        const models = this.reactor3dEditor && this.reactor3dEditor._detail ? this.reactor3dEditor : null;
        if (models && !(await models.savePending())) return false;
        const hdr = this.animationEditor && this.animationEditor.hasPendingHdr && this.animationEditor.hasPendingHdr() ? this.animationEditor : null;
        return !hdr || await hdr.savePendingHdr();
    }

    /** After a whole save (Ctrl+S, Playtest): what the 3D Models page wrote this session is kept, as OK and Apply keep it. */
    keepSavedPageFiles() {
        this.reactor3dEditor?.commitFileSession?.();
    }

    /** Close through Cancel; confirm first when the data differs from the snapshot. */
    async requestCloseDatabase(cancelAndClose) {
        if (this._databaseSaveInFlight) return;
        if (this._databaseCloseDialog) return;
        let dirty = false;
        try {
            dirty = !!this._dataSnapshot && JSON.stringify(this.databaseManager.data) !== this._dataSnapshot;
        } catch (error) {
            dirty = true;
        }
        // The 3D Models page's own files (each model's settings) and its unsaved card work count as changes too.
        const models = this.reactor3dEditor;
        if (!dirty && models && ((models.hasFileChanges && models.hasFileChanges()) || (models._detail && models.hasPending && models.hasPending()))) dirty = true;
        // Nothing to put back: closing must not parse the whole database and replace every record
        // with a copy (the open map and others hold some of them).
        if (!dirty) { this._dataSnapshot = null; cancelAndClose(); return; }
        const session = this._databaseSession;
        const ask = this.callbacks?.showConfirm || (window.reactor?.uiManager?.showConfirm
            ? (...args) => window.reactor.uiManager.showConfirm(...args) : null);
        let discard;
        this._databaseCloseDialog = true;
        try {
            discard = ask
                ? await ask(this._tt('Discard Changes'), this._tt('Close the database and discard the unsaved changes?'), this._tt('Discard'), this._tt('Cancel'), { danger: true })
                : await RRDialog.confirm(this._tt('Close the database and discard the unsaved changes?'), { title: this._tt('Discard Changes'), ok: this._tt('Discard'), danger: true });
        } finally {
            this._databaseCloseDialog = false;
        }
        if (discard && this._databaseSession === session) cancelAndClose();
    }

    setupDatabaseControls() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const closeBtn = document.getElementById('database-close-btn');
        const okBtn = document.getElementById('database-ok-btn');
        const cancelBtn = document.getElementById('database-cancel-btn');
        const applyBtn = document.getElementById('database-apply-btn');

        const cancelAndClose = () => {
            if (this._databaseSaveInFlight) return;
            // The 3D Models page's files go back to how they were when the Database opened (its card work is dropped).
            this.reactor3dEditor?.revertFileSession?.().catch(error => console.warn('3D model files could not all be put back:', error));
            this.revertDatabaseSnapshot();
            this.closeDatabaseViewer();
        };

        // The 3D Models page writes each model's own file as it goes, and keeps them as they were when the
        // Database opened: OK and Apply save its unsaved card work and keep the files, Cancel puts them back
        // (Database3DEditor's file history). Database › Animations' HDR settings write their effect's own
        // file and are asked about before Cancel; their edits outlast a switch to another page.
        const models = () => this.reactor3dEditor && this.reactor3dEditor._detail ? this.reactor3dEditor : null;
        const hdr = () => this.animationEditor && this.animationEditor.hasPendingHdr?.() ? this.animationEditor : null;
        const saveFiles = () => this.savePendingPageWork();
        // Cancel, × and Escape all ask the same question before unsaved edits are dropped. The 3D Models page's
        // card work is part of what Cancel drops (and its written files are put back), so only HDR settings ask first.
        const afterHdr = then => {
            if (!hdr()) return then();
            Promise.resolve(hdr().settlePendingHdr()).then(go => { if (go) then(); });
        };
        const cancelAsked = () => afterHdr(() => this.requestCloseDatabase(cancelAndClose));
        // Its window closed by Alt+F4 or the taskbar: as Escape, asking first; resolves once answered.
        this.askToCloseDatabase = async () => {
            if (hdr() && !(await hdr().settlePendingHdr())) return;
            await this.requestCloseDatabase(cancelAndClose);
        };

        if (closeBtn) closeBtn.onclick = cancelAsked;
        if (cancelBtn) cancelBtn.onclick = cancelAsked;

        // Escape is Cancel, as in the dialog it mirrors, but edits are never
        // dropped silently: a changed database asks first.
        const viewer = document.getElementById('database-viewer');
        if (viewer && window.RRKeyboardNavigation) {
            window.RRKeyboardNavigation.modal(viewer, {
                // An open row or field menu takes the Escape: it closes, the database stays.
                onEscape: () => {
                    const rowMenu = document.getElementById('database-list-context-menu');
                    if (rowMenu) { rowMenu.remove(); return; }
                    if (this._databaseActionMenu) { this.closeDatabaseActionMenu(); return; }
                    afterHdr(() => this.requestCloseDatabase(cancelAndClose));
                },
                initialFocus: () => viewer.querySelector('.database-nav-item.active')
            });
        }

        if (okBtn) {
            okBtn.onclick = async () => {
                if (this._databaseSaveInFlight) return;
                // (Only a page with its own files to write waits here: with none, the save starts at once, as before.)
                if ((models() || hdr()) && !(await saveFiles())) return;
                const projectPath = this.currentProject?.path;
                if (projectPath) {
                    const saveSession = this._databaseSession;
                    const saveProject = this.currentProject;
                    const isCurrent = () => this._databaseSession === saveSession && this.currentProject === saveProject;
                    this.setDatabaseSaveInFlight(true);
                    let saved = false;
                    try {
                        saved = this.callbacks.saveProject
                            ? await this.callbacks.saveProject()
                            : await this.databaseManager.saveAllData(projectPath);
                    } catch (error) {
                        if (!isCurrent()) return;
                        console.error('Database save failed:', error);
                        this._dataSnapshot = JSON.stringify(this.databaseManager.data);
                        RRDialog.alert(tt('One or more database files could not be saved.'), { title: tt('Save'), kind: 'error' });
                        return;
                    } finally {
                        if (isCurrent()) this.setDatabaseSaveInFlight(false);
                    }
                    if (!isCurrent()) return;
                    if (!saved) {
                        // A multi-file save may have completed some writes. Keep
                        // the live data dirty and make Cancel preserve it so the
                        // user can retry instead of restoring a state no longer
                        // guaranteed to match disk.
                        this._dataSnapshot = JSON.stringify(this.databaseManager.data);
                        if (!this.callbacks.saveProject) {
                            RRDialog.alert(tt('One or more database files could not be saved.'), { title: tt('Save'), kind: 'error' });
                        }
                        return;
                    }
                    this.updateStatus(this._t('db.saved'));
                }
                // What the 3D Models page wrote is kept.
                this.reactor3dEditor?.commitFileSession?.();
                this._dataSnapshot = null;
                this.closeDatabaseViewer();
            };
        }

        if (applyBtn) {
            applyBtn.onclick = async () => {
                if (this._databaseSaveInFlight) return;
                const takesBefore = this._snapshotTakes;
                // (Only a page with its own files to write waits here: with none, the save starts at once, as before.)
                if ((models() || hdr()) && !(await saveFiles())) return;
                const projectPath = this.currentProject?.path;
                if (projectPath) {
                    const saveSession = this._databaseSession;
                    const saveProject = this.currentProject;
                    const isCurrent = () => this._databaseSession === saveSession && this.currentProject === saveProject;
                    this.setDatabaseSaveInFlight(true);
                    let saved = false;
                    try {
                        saved = this.callbacks.saveProject
                            ? await this.callbacks.saveProject()
                            : await this.databaseManager.saveAllData(projectPath);
                    } catch (error) {
                        if (!isCurrent()) return;
                        console.error('Database save failed:', error);
                        this._dataSnapshot = JSON.stringify(this.databaseManager.data);
                        RRDialog.alert(tt('One or more database files could not be saved.'), { title: tt('Save'), kind: 'error' });
                        return;
                    } finally {
                        if (isCurrent()) this.setDatabaseSaveInFlight(false);
                    }
                    if (!isCurrent()) return;
                    if (!saved) {
                        this._dataSnapshot = JSON.stringify(this.databaseManager.data);
                        if (!this.callbacks.saveProject) {
                            RRDialog.alert(tt('One or more database files could not be saved.'), { title: tt('Save'), kind: 'error' });
                        }
                        return;
                    }
                    this.updateStatus(this._t('db.saved'));
                    this.reactor3dEditor?.commitFileSession?.();
                    // The project's save retakes the baseline when it is done; the whole database is
                    // made into text again here only when the save did not.
                    if (this._snapshotTakes === takesBefore) this._dataSnapshot = JSON.stringify(this.databaseManager.data);
                    applyBtn.style.backgroundColor = 'var(--color-accent)';
                    applyBtn.style.color = 'var(--color-bg-deep)';
                    setTimeout(() => {
                        applyBtn.style.backgroundColor = '';
                        applyBtn.style.color = '';
                    }, 200);
                }
            };
        }
    }

    setDatabaseSaveInFlight(saving) {
        this._databaseSaveInFlight = saving === true;
        const viewer = document.getElementById('database-viewer');
        if (viewer) viewer.inert = this._databaseSaveInFlight;
        for (const id of ['database-close-btn', 'database-ok-btn', 'database-cancel-btn', 'database-apply-btn']) {
            const button = document.getElementById(id);
            if (button) button.disabled = this._databaseSaveInFlight;
        }
    }

    /**
     * Open database viewer for a specific type; `select` is the id of the
     * record a list page opens on instead of the one last selected there.
     */
    openDatabase(type, { select, nameKind, kind } = {}) {
        if (this._databaseSaveInFlight) return;
        if (!this.currentProject) {
            RRDialog.alert(this._t('alert.loadProjectFirst'), { title: this._t('menu.database'), kind: 'warning' });
            return;
        }
        // Leaving the 3D Models page with unsaved work on it asks first, then opens the section.
        const models = this.reactor3dEditor && this.reactor3dEditor._detail ? this.reactor3dEditor : null;
        if (models && models.hasPending && models.hasPending()) {
            models.settlePending().then(go => { if (go) this.openDatabase(type, { select, nameKind, kind }); });
            return;
        }
        models?.flushAutosaves?.();
        this.cleanupDatabaseDetail();
        this._listGeneration++;
        this._activeDatabaseList = null;

        // Stop any playing animations when switching sections
        if (this.animationEditor && this.animationEditor._currentEffekseerStop) {
            this.animationEditor._currentEffekseerStop();
            this.animationEditor._currentEffekseerStop = null;
        }

        console.debug('Opening database:', type);
        this.cleanupDatabaseListChrome();
        this.scanMapBattles();

        // Editors before 0.96.0 stored deletions as null slots in any top-level
        // list, which then read back as hidden gaps. Repair them on open; types
        // without a backing array or template are skipped.
        this.restoreNullDatabaseEntries(type);

        // Get data based on type
        let data, title;
        switch(type) {
            case 'actors':
                data = this.databaseManager.getActors();
                title = this._dbTitle(type, 'Actors');
                break;
            case 'classes':
                data = this.databaseManager.getClasses();
                title = this._dbTitle(type, 'Classes');
                break;
            case 'skills':
                data = this.databaseManager.getSkills();
                title = this._dbTitle(type, 'Skills');
                break;
            case 'items':
                data = this.databaseManager.getItems();
                title = this._dbTitle(type, 'Items');
                break;
            case 'weapons':
                data = this.databaseManager.getWeapons();
                title = this._dbTitle(type, 'Weapons');
                break;
            case 'armors':
                data = this.databaseManager.getArmors();
                title = this._dbTitle(type, 'Armors');
                break;
            case 'enemies':
                data = this.databaseManager.getEnemies();
                title = this._dbTitle(type, 'Enemies');
                break;
            case 'troops':
                data = this.databaseManager.getTroops();
                title = this._dbTitle(type, 'Troops');
                break;
            case 'states':
                data = this.databaseManager.getStates();
                title = this._dbTitle(type, 'States');
                break;
            case 'animations':
                data = this.databaseManager.getAnimations();
                title = this._dbTitle(type, 'Animations');
                break;
            case 'tilesets':
                data = this.databaseManager.getTilesets();
                title = this._dbTitle(type, 'Tilesets');
                break;
            case 'commonEvents':
                data = this.databaseManager.getCommonEvents();
                title = this._dbTitle(type, 'Common Events');
                break;
            case 'userInterfaces':
                data = this.databaseManager.getUserInterfaces();
                title = this._dbTitle(type, 'User Interfaces');
                break;
            case 'actionSequences':
                data = (this.databaseManager.data.actionSequences || []).filter(Boolean);
                title = this._dbTitle(type, 'Action Sequences');
                break;
            case 'vehicles':
                data = DatabaseVehicleEditor.listEntries(this.databaseManager);
                title = this._dbTitle(type, 'Vehicles');
                break;
            case 'quests':
                data = this.databaseManager.getQuests();
                title = this._dbTitle(type, 'Quests');
                break;
            case 'musicSequences':
                data = this.databaseManager.getMusicSequences();
                title = this._dbTitle(type, 'Music Sequences');
                break;
            case 'reactor3d': {
                const { detailEl } = this.prepareDatabaseSection('reactor3d', this._dbTitle('reactor3d', '3D Models'), { showListPanel: false });
                this.reactor3dEditor.projectController = {
                    getCurrentProject: () => this.currentProject,
                    mapEditor3D: this.callbacks.getMapEditor3D ? this.callbacks.getMapEditor3D() : (window.reactor && window.reactor.mapEditor3D),
                    uiManager: window.reactor && window.reactor.uiManager,
                    // A saved sidecar must reach the map behind the database:
                    // the stand-in used to carry no refresh at all, and the
                    // save's optional call fell through — every edit to a
                    // model's effects waited for a restart of the app.
                    refreshMap3DView: () => window.reactor && window.reactor.projectController
                        && typeof window.reactor.projectController.refreshMap3DView === 'function'
                        ? window.reactor.projectController.refreshMap3DView() : undefined
                };
                this.reactor3dEditor.show(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'structures':
                // One record per plan file under 3d/Structures, read on load and
                // written on save, so the list is the database's own.
                data = this.databaseManager.getStructures();
                title = this._dbTitle(type, 'Structures');
                break;
            case 'system':
                this.openDatabase('system1');
                return;
            case 'system1': {
                // Show System 1 editor
                const { detailEl } = this.prepareDatabaseSection('system1', this._dbTitle('system1', 'System 1'), { showListPanel: false });

                this.system1Editor.showSystem1Detail(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'switchVariableNames': {
                const { detailEl, viewer } = this.prepareDatabaseSection(type, this._dbTitle('switchVariableNames', 'Switches & Variables'), { showListPanel: false });
                if (nameKind) {
                    viewer?.classList.add('rr-database-from-picker');
                    window.RRDatabaseWindow?.raise();
                }
                // (`kind` opens a tab without the picker's raise: Global Search's switch and variable results.)
                DatabaseSwitchVariableNames.show(detailEl, this, nameKind || kind, select);
                this.refreshDatabaseSections();
                return;
            }
            case 'reactorFeatures': {
                // Reactor's additions a plugin may also provide, each switched on or off (ReactorFeatures).
                const { detailEl } = this.prepareDatabaseSection('reactorFeatures', this._dbTitle('reactorFeatures', 'Reactor Features'), { showListPanel: false });
                this.featuresEditor?.showFeaturesDetail(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'characterCreation': {
                // Single-player and online games alike (DatabaseCharacterCreationEditor).
                const { detailEl } = this.prepareDatabaseSection('characterCreation', this._dbTitle('characterCreation', 'Character Creation'), { showListPanel: false });
                this.characterCreationEditor?.showDetail(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'online': {
                // Single player or online, and how an online game behaves (DatabaseOnlineEditor).
                const { detailEl } = this.prepareDatabaseSection('online', this._dbTitle('online', 'Online'), { showListPanel: false });
                this.onlineEditor?.showOnlineDetail(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'system2': {
                // Show System 2 editor
                const { detailEl } = this.prepareDatabaseSection('system2', this._dbTitle('system2', 'System 2'), { showListPanel: false });

                this.system2Editor.showSystem2Detail(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'controls': {
                const { detailEl } = this.prepareDatabaseSection('controls', this._dbTitle('controls', 'Controls'), { showListPanel: false });
                this.controlsEditor?.showControlsDetail(detailEl);
                this.refreshDatabaseSections();
                return;
            }
            case 'elements': {
                const { detailEl } = this.prepareDatabaseSection('elements', this._dbTitle('elements', 'Elements'), { showListPanel: false });
                this.elementsEditor?.show(detailEl, { select });
                this.refreshDatabaseSections();
                return;
            }
            case 'types': {
                this.prepareDatabaseSection('types', this._dbTitle('types', 'Types'), { showListPanel: false });
                // Types editor uses System.json - delegate to callback
                if (this.callbacks.showTypesEditor) {
                    this.callbacks.showTypesEditor();
                }
                return;
            }
            case 'terms': {
                this.prepareDatabaseSection('terms', this._dbTitle('terms', 'Terms'), { showListPanel: false });
                // Terms editor uses System.json - delegate to callback
                if (this.callbacks.showTermsEditor) {
                    this.callbacks.showTermsEditor();
                }
                return;
            }
            default:
                RRDialog.alert(this._t('db.unknownType', { type }), { title: this._t('menu.database'), kind: 'error' });
                return;
        }

        // Show database viewer
        this.showDatabaseViewer(title, data, type, { select });
    }

    /**
     * Show the main database viewer with list and detail panels
     */
    showDatabaseViewer(title, data, type, { select } = {}) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const viewer = document.getElementById('database-viewer');
        const navEl = document.getElementById('database-navigation');
        const titleEl = document.getElementById('database-viewer-title');
        const listEl = document.getElementById('database-list');
        const detailEl = document.getElementById('database-detail');
        const listPanelEl = document.getElementById('database-list-panel');
        const batchSize = 250;
        let filteredData = data;
        let renderedCount = 0;
        const selectedIds = new Set();
        let selectionAnchorId = null;
        let focusedId = null;

        if (navEl) this.syncDatabaseNavigation(navEl);
        this._databasePage = type;
        navEl?.querySelectorAll('.database-nav-item').forEach(item => {
            item.classList.toggle('active', item.dataset.type === type);
        });
        navEl?._rrRoving?.sync();

        titleEl.textContent = title;
        listEl.innerHTML = '';
        listEl.tabIndex = 0;
        listEl.setAttribute('role', 'listbox');
        listEl.setAttribute('aria-multiselectable', 'true');
        detailEl.style.flex = '';
        detailEl.style.display = '';
        detailEl.style.flexDirection = '';
        detailEl.style.overflow = '';
        detailEl.style.overflowY = 'auto';
        if (listPanelEl) listPanelEl.style.display = '';
        this.cleanupDatabaseDetail();
        detailEl.innerHTML = this._selectEntryMarkup(type);
        if (!detailEl.__rrFirstRunBound) {
            detailEl.__rrFirstRunBound = true;
            detailEl.addEventListener('click', event => {
                if (!event.target.closest('.rr-ui-first-run-create')) return;
                const add = listEl.parentNode.querySelector('.database-add-btn');
                if (!add) return;
                add.click();
                // New selects the record; open it too, so the first thing
                // seen after "Create Interface" is its editor.
                setTimeout(() => {
                    const item = listEl.querySelector('.database-list-item.selected') || listEl.querySelector('.database-list-item');
                    if (item) item.click();
                }, 0);
            });
        }

        listEl.parentNode.querySelector('.database-button-bar')?.remove();
        listEl.parentNode.querySelector('.database-search-container')?.remove();
        listEl.parentNode.querySelector('.database-list-pager')?.remove();
        listEl.parentNode.querySelector('.database-change-max-btn')?.remove();

        const searchContainer = document.createElement('div');
        searchContainer.className = 'database-search-container';
        searchContainer.style.cssText = 'padding: 8px; background-color: var(--color-bg-menubar); border-bottom: 1px solid var(--color-border); flex-shrink: 0;';
        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.placeholder = this._t('db.search', { title });
        searchInput.style.cssText = 'width:100%;padding:6px 10px;background-color:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);font-size:12px;box-sizing:border-box;';
        searchInput.addEventListener('focus', () => {
            searchInput.style.borderColor = 'var(--color-accent-border-strong)';
            searchInput.style.outline = 'none';
        });
        searchInput.addEventListener('blur', () => { searchInput.style.borderColor = 'var(--color-border-input)'; });
        searchContainer.appendChild(searchInput);

        // Folder filter + sort controls (stored editor-only in Database.folders.json)
        let folderFilter = '';
        let sortBy = 'id';
        const collapsedFolders = new Set();
        const organizeBar = document.createElement('div');
        organizeBar.className = 'database-organize-bar';
        organizeBar.style.cssText = 'display:flex;gap:6px;margin-top:6px;align-items:center;';
        const folderSelect = document.createElement('select');
        folderSelect.className = 'rr-db-folder-filter';
        folderSelect.setAttribute('aria-label', tt('Folder'));
        folderSelect.style.cssText = 'flex:1;min-width:0;padding:3px 6px;background-color:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);font-size:11px;';
        const sortSelect = document.createElement('select');
        sortSelect.className = 'rr-db-sort-select';
        sortSelect.setAttribute('aria-label', tt('Sort:'));
        sortSelect.style.cssText = 'min-width:108px;flex:0 0 auto;padding:3px 6px;background-color:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);font-size:11px;';
        for (const [val, label] of [['id', 'By ID'], ['name', 'By Name'], ['folder', 'By Folder']]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = tt(label);
            sortSelect.appendChild(opt);
        }
        const syncFolderFilter = () => {
            const validIds = data.map(e => e?.id).filter(Boolean);
            const folders = this.databaseManager.getSectionFolders?.(type, validIds) || [];
            const prev = folderFilter;
            folderSelect.innerHTML = '';
            const allOpt = document.createElement('option');
            allOpt.value = '';
            allOpt.textContent = tt('All Folders');
            folderSelect.appendChild(allOpt);
            for (const name of folders) {
                const opt = document.createElement('option');
                opt.value = name;
                opt.textContent = name;
                opt.setAttribute('data-rr-i18n-skip', '');
                folderSelect.appendChild(opt);
            }
            if (folders.length > 0) {
                const noneOpt = document.createElement('option');
                noneOpt.value = globalThis.RREditorFolders?.UNASSIGNED || '__none__';
                noneOpt.textContent = tt('Uncategorized');
                folderSelect.appendChild(noneOpt);
            }
            const validValues = new Set(['', ...folders, ...(folders.length > 0 ? [globalThis.RREditorFolders?.UNASSIGNED || '__none__'] : [])]);
            folderFilter = validValues.has(prev) ? prev : '';
            folderSelect.value = folderFilter;
        };
        syncFolderFilter();
        organizeBar.appendChild(folderSelect);
        organizeBar.appendChild(sortSelect);
        searchContainer.appendChild(organizeBar);

        if(type==='actionSequences'){
            const starters=document.createElement('button');starters.type='button';starters.className='rr-btn-secondary';starters.style.cssText='width:100%;margin-top:6px';starters.textContent=tt('Add Starter Sequences');
            starters.onclick=()=>{snapshotForUndo();const added=ReactorBattleData.addStarters(this.databaseManager.data.actionSequences);if(!added.length)return;this.databaseManager.mutationGeneration++;listSession.mutationGeneration++;refreshData();refreshList();selectIds([added[0].id]);};searchContainer.append(starters);
            // Nothing to add once every starter is in the list; the button follows the list as rows come and go.
            const syncStarters=()=>{starters.disabled=!ReactorBattleData.addStarters((this.databaseManager.data.actionSequences||[]).slice()).length;};
            const watchStarters=new MutationObserver(()=>{if(starters.isConnected)syncStarters();else watchStarters.disconnect();});watchStarters.observe(listEl,{childList:true});syncStarters();
        }

        listEl.parentNode.insertBefore(searchContainer, listEl);

        const applySelection = () => {
            listEl.querySelectorAll('.database-list-item').forEach(item => {
                const selected = selectedIds.has(Number(item.dataset.entryId));
                item.classList.toggle('selected', selected);
                item.setAttribute('aria-selected', String(selected));
            });
            if (type === 'vehicles') {
                const remove = listEl.parentNode.querySelector('.database-delete-btn');
                if (remove) remove.disabled = !data.some(entry => !entry.stockVehicle && selectedIds.has(entry.id));
            }
        };
        let activeGroups = null;
        const getVisibleEntries = () => {
            if (!activeGroups) return filteredData;
            const visible = [];
            for (const group of activeGroups) {
                if (!collapsedFolders.has(group.folder || '__none__')) visible.push(...group.items);
            }
            return visible;
        };
        const getSelectedEntries = () => getVisibleEntries()
            .filter(entry => selectedIds.has(entry.id) && !entry.stockVehicle)
            .map(entry => this.databaseManager.data[type]?.[entry.id] || entry);
        const selectIds = (ids, focusId = null, showDetail = true) => {
            selectedIds.clear();
            ids.forEach(id => selectedIds.add(id));
            focusedId = focusId ?? ids[0] ?? null;
            selectionAnchorId = focusedId;
            applySelection();
            if (!showDetail) return;
            const focusedEntry = data.find(entry => entry?.id === focusedId);
            if (focusedEntry) this.showDatabaseDetail(focusedEntry, type, { reuse: true });
            else { this.cleanupDatabaseDetail(); detailEl.innerHTML = this._selectEntryMarkup(type); }
        };
        const selectRange = (toId) => {
            const visible = getVisibleEntries();
            const anchorIndex = visible.findIndex(entry => entry.id === selectionAnchorId);
            const targetIndex = visible.findIndex(entry => entry.id === toId);
            if (anchorIndex < 0 || targetIndex < 0) return;
            selectedIds.clear();
            const start = Math.min(anchorIndex, targetIndex);
            const end = Math.max(anchorIndex, targetIndex);
            visible.slice(start, end + 1).forEach(entry => selectedIds.add(entry.id));
        };

        // Keep one continuous list, appending in batches for large databases.
        const renderEntryItem = entry => {
            const labels = this.databaseEntryLabels(entry, type);
            const entryFolder = this.databaseManager.getEntryFolder?.(type, entry.id) || '';
            const item = document.createElement('div');
            item.className = 'database-list-item';
            item.dataset.entryId = String(entry.id);
            item.dataset.entryName = labels.primary;
            if (entryFolder) item.dataset.folder = entryFolder;
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', String(selectedIds.has(entry.id)));
            if (selectedIds.has(entry.id)) item.classList.add('selected');

            const nameSpan = document.createElement('span');
            nameSpan.className = 'database-list-name';
            this.paintDatabaseListName(nameSpan, labels.primary, type);
            const idSpan = document.createElement('span');
            idSpan.className = 'database-list-id';
            idSpan.textContent = entry.stockVehicle ? '' : `#${entry.id}`;
            if (this.listIconTypes.includes(type)) {
                const iconSpan = document.createElement('span');
                iconSpan.className = 'database-list-icon';
                this.applyListIcon(iconSpan, entry, type);
                item.appendChild(iconSpan);
            }
            item.appendChild(nameSpan);
            if (labels.secondary) {
                const altSpan = document.createElement('span');
                altSpan.className = 'database-list-alt';
                altSpan.textContent = labels.secondary;
                item.appendChild(altSpan);
            }
            if (entryFolder && sortBy !== 'folder') {
                const folderSpan = document.createElement('span');
                folderSpan.className = 'database-list-folder';
                folderSpan.textContent = entryFolder;
                folderSpan.setAttribute('data-rr-i18n-skip', '');
                folderSpan.style.cssText = 'font-size:10px;padding:1px 5px;border-radius:3px;background:var(--color-bg-menubar);color:var(--color-text-muted);margin-left:auto;margin-right:4px;max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0;';
                item.appendChild(folderSpan);
            }
            item.appendChild(idSpan);

            item.addEventListener('click', event => {
                listEl.focus();
                if (event.shiftKey && selectionAnchorId !== null) {
                    selectRange(entry.id);
                } else if (event.ctrlKey || event.metaKey) {
                    if (selectedIds.has(entry.id)) selectedIds.delete(entry.id);
                    else selectedIds.add(entry.id);
                    selectionAnchorId = entry.id;
                } else {
                    selectedIds.clear();
                    selectedIds.add(entry.id);
                    selectionAnchorId = entry.id;
                }
                focusedId = selectedIds.has(entry.id)
                    ? entry.id
                    : (getSelectedEntries().at(-1)?.id ?? null);
                applySelection();
                const focusedEntry = this.databaseManager.data[type]?.[focusedId] || data.find(entry => entry.id === focusedId);
                if (focusedEntry) this.showDatabaseDetail(focusedEntry, type, { reuse: true });
                else { this.cleanupDatabaseDetail(); detailEl.innerHTML = this._selectEntryMarkup(type); }
            });
            item.addEventListener('contextmenu', event => {
                event.preventDefault();
                listEl.focus();
                if (!selectedIds.has(entry.id)) {
                    selectedIds.clear();
                    selectedIds.add(entry.id);
                    selectionAnchorId = entry.id;
                }
                focusedId = entry.id;
                applySelection();
                this.showDatabaseDetail(this.databaseManager.data[type]?.[entry.id] || entry, type, { reuse: true });
                if (!entry.stockVehicle) this.showListContextMenu(event.clientX, event.clientY, entry, data, type, populateList, searchInput, detailEl);
            });
            return item;
        };

        const populateList = (filterText = '', append = false, options = {}) => {
            const previousScrollTop = listEl.scrollTop;
            const previousRenderedCount = renderedCount;
            if (!append) {
                syncFolderFilter();
                listEl.innerHTML = '';
                renderedCount = 0;
                const query = filterText.toLowerCase();
                const matched = query ? data.filter(entry => {
                    const name = (entry.name || this._t('common.unnamed')).toLowerCase();
                    const editorName = this.getEditorName(type, entry.id).toLowerCase();
                    const folderName = (this.databaseManager.getEntryFolder?.(type, entry.id) || '').toLowerCase();
                    return name.includes(query) || editorName.includes(query)
                        || folderName.includes(query)
                        || String(entry.id || '').includes(query);
                }) : data;
                if (globalThis.RREditorFolders) {
                    const organized = globalThis.RREditorFolders.groupAndSort(matched, {
                        getId: entry => entry.id,
                        getName: entry => this.databaseEntryLabels(entry, type).primary,
                        getFolder: entry => this.databaseManager.getEntryFolder?.(type, entry.id) || '',
                        sortBy,
                        folderFilter
                    });
                    filteredData = organized.items;
                    activeGroups = folderFilter ? null : organized.groups;
                } else {
                    filteredData = matched;
                    activeGroups = null;
                }
                if (options.resetSelection) {
                    selectedIds.clear();
                    selectionAnchorId = null;
                    focusedId = null;
                }
            }

            if (activeGroups && !append) {
                for (const group of activeGroups) {
                    const key = group.folder || '__none__';
                    const collapsed = collapsedFolders.has(key);
                    const header = document.createElement('div');
                    header.className = 'database-folder-header';
                    header.dataset.folder = key;
                    header.setAttribute('data-rr-i18n-skip', '');
                    header.style.cssText = 'display:flex;align-items:center;gap:6px;padding:5px 8px;font-size:11px;font-weight:600;color:var(--color-text-muted);background:var(--color-bg-menubar);border-bottom:1px solid var(--color-border);cursor:pointer;user-select:none;';
                    header.textContent = `${collapsed ? '▸' : '▾'} ${group.folder || tt('Uncategorized')} (${group.items.length})`;
                    header.addEventListener('click', () => {
                        if (collapsedFolders.has(key)) collapsedFolders.delete(key);
                        else collapsedFolders.add(key);
                        populateList(searchInput.value, false, { preserveScroll: true });
                    });
                    listEl.appendChild(header);
                    if (!collapsed) {
                        for (const entry of group.items) {
                            listEl.appendChild(renderEntryItem(entry));
                        }
                    }
                }
                renderedCount = filteredData.length;
                if (options.preserveScroll) listEl.scrollTop = previousScrollTop;
                return;
            }

            let requiredIndex = focusedId === null ? -1 : filteredData.findIndex(entry => entry.id === focusedId);
            const targetCount = type === 'animations'
                ? filteredData.length
                : (!append && options.preserveScroll
                    ? Math.max(batchSize, previousRenderedCount, requiredIndex + 1)
                    : renderedCount + batchSize);
            const end = Math.min(targetCount, filteredData.length);
            const visibleData = filteredData.slice(renderedCount, end);

            visibleData.forEach(entry => listEl.appendChild(renderEntryItem(entry)));
            renderedCount = end;
            if (!append && options.preserveScroll) listEl.scrollTop = previousScrollTop;
        };

        folderSelect.addEventListener('change', () => {
            folderFilter = folderSelect.value;
            populateList(searchInput.value, false, { resetSelection: false });
            if (focusedId !== null && !filteredData.some(entry => entry.id === focusedId)) {
                selectIds([], null, true);
            }
        });
        sortSelect.addEventListener('change', () => {
            sortBy = sortSelect.value;
            populateList(searchInput.value, false, { preserveScroll: false });
        });

        const refreshData = () => {
            data.length = 0;
            if (type === 'vehicles') data.push(...DatabaseVehicleEditor.listEntries(this.databaseManager));
            else this.databaseManager.data[type]?.forEach(entry => { if (entry) data.push(entry); });
        };
        const refreshList = () => populateList(searchInput.value, false, { preserveScroll: true });
        const listSession = {
            generation: this._listGeneration,
            type,
            data,
            selectedIds,
            mutationGeneration: 0,
            get focusedId() { return focusedId; },
            getSelectedEntries,
            selectIds,
            selectAll: () => selectIds(getVisibleEntries().map(entry => entry.id), focusedId, false),
            refresh: () => { refreshData(); refreshList(); },
            // Select one entry and put it on screen. The list renders in
            // batches, so an entry past the rendered window has no row to
            // select or scroll to until populateList extends to it -- which
            // it does off focusedId, set by selectIds just above.
            reveal: (id) => {
                if (!filteredData.some(entry => entry.id === id)) return false;
                if (activeGroups) {
                    const group = activeGroups.find(g => g.items.some(e => e.id === id));
                    if (group) collapsedFolders.delete(group.folder || '__none__');
                }
                selectIds([id], id);
                populateList(searchInput.value, false, { preserveScroll: true });
                listEl.querySelector(`[data-entry-id="${id}"]`)?.scrollIntoView({ block: 'center' });
                return true;
            }
        };
        this._activeDatabaseList = listSession;

        listEl.onscroll = () => {
            const nearBottom = listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 160;
            if (nearBottom && renderedCount < filteredData.length) populateList(searchInput.value, true);
        };

        const undoStack = [];
        const snapshotForUndo = () => { undoStack.push({
            entries: DatabaseEditorUI.carryStructureMemory(type, this.databaseManager.data[type], JSON.parse(JSON.stringify(this.databaseManager.data[type]))),
            editorNames: JSON.parse(JSON.stringify(this.databaseManager.data.editorNames)),
            editorFolders: JSON.parse(JSON.stringify(this.databaseManager.data.editorFolders || null)),
            battlePresentation: JSON.parse(JSON.stringify(this.databaseManager.data.battlePresentation||null)),
            // Clearing an interface also takes it off System's scenes; a tileset carries its 3D classes.
            interfaceAssignments: type === 'userInterfaces' ? this.interfaceAssignments() : null,
            tileset3d: type === 'tilesets' ? JSON.parse(JSON.stringify(this.databaseManager.data.tileset3d || null)) : undefined,
            // Records with 3D models carry their bindings (Database.r3d.json).
            modelBindings: DatabaseEditorUI.MODEL_BINDING_TYPES.includes(type) ? JSON.parse(JSON.stringify(this.databaseManager.data.modelBindings ?? null)) : undefined
        });
            // What the list is once the operation this copy was taken for has run (it runs at once, after
            // the copy): undo compares with it to tell whether records were edited since.
            const taken = undoStack[undoStack.length - 1];
            setTimeout(() => { try { taken.after = JSON.stringify(this.databaseManager.data[type]); } catch (_error) { taken.after = null; } }, 0);
        };
        const performUndo = async () => {
            if (undoStack.length === 0) return;
            // Undo puts the whole list back as it was before the last New, Delete, Paste or Change Maximum.
            // Fields edited on this page since then go with it, so that is asked first: it took them silently.
            const pending = undoStack[undoStack.length - 1];
            if (typeof pending.after === 'string' && typeof RRDialog !== 'undefined') {
                let now = null;
                try { now = JSON.stringify(this.databaseManager.data[type]); } catch (_error) { now = null; }
                if (now !== pending.after) {
                    const askedAt = listSession.mutationGeneration;
                    const tt = text => (typeof window !== 'undefined' && window.I18n ? window.I18n.tText(text) : text);
                    if (!(await RRDialog.confirm(tt('Records on this page were edited after the step being undone. Undo discards those edits too.'),
                        { title: tt('Undo'), ok: tt('Undo'), danger: true }))) return;
                    if (this._activeDatabaseList !== listSession || listSession.mutationGeneration !== askedAt
                        || undoStack[undoStack.length - 1] !== pending) return;
                }
            }
            listSession.mutationGeneration++;
            const snapshot = undoStack.pop();
            this.databaseManager.data[type] = snapshot.entries;
            this.databaseManager.data.editorNames = snapshot.editorNames;
            if (snapshot.editorFolders !== undefined) this.databaseManager.data.editorFolders = snapshot.editorFolders;
            this.databaseManager.data.battlePresentation = snapshot.battlePresentation;
            if (snapshot.interfaceAssignments && this.databaseManager.data.system) Object.assign(this.databaseManager.data.system, snapshot.interfaceAssignments);
            if (snapshot.tileset3d !== undefined) this.databaseManager.data.tileset3d = snapshot.tileset3d;
            if (snapshot.modelBindings !== undefined) this.databaseManager.data.modelBindings = snapshot.modelBindings;
            this._markDatabaseMutation();
            // The open map holds the tileset record this replaced: it takes the one put back.
            if (type === 'tilesets' && typeof document !== 'undefined' && typeof CustomEvent === 'function') {
                document.dispatchEvent(new CustomEvent('rr-tileset-saved', { detail: { tilesetId: null } }));
                // Its 3D shapes went back with it: the 3D view builds from them again.
                document.dispatchEvent(new CustomEvent('rr-tileset-3d-saved', { detail: { tilesetId: null } }));
            }
            refreshData();
            selectedIds.clear();
            focusedId = null;
            selectionAnchorId = null;
            refreshList();
            this.cleanupDatabaseDetail();
            detailEl.innerHTML = this._selectEntryMarkup();
            this.updateStatus(tt('Undo'));
        };
        this._snapshotForUndo = snapshotForUndo;

        const buttonBar = document.createElement('div');
        buttonBar.className = 'database-button-bar';
        buttonBar.style.cssText = 'display:flex;gap:4px;padding:6px 8px;background-color:var(--color-bg-menubar);border-bottom:1px solid var(--color-border);flex-shrink:0;';
        const addBtn = document.createElement('button');
        addBtn.className = 'database-add-btn';
        addBtn.textContent = type === 'vehicles' ? '+ ' + this._t('vehicle.add') : this._t('common.new');
        addBtn.style.cssText = 'flex:1;padding:4px 8px;background-color:var(--color-bg-panel);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:3px;cursor:pointer;font-size:11px;';
        addBtn.onclick = () => {
            if (this.databaseManager.getMaxEntries(type) >= this.getDatabaseMaximum(type)) return;
            snapshotForUndo();
            listSession.mutationGeneration++;
            const newEntry = this.addDatabaseEntry(type);
            if (!newEntry) return;
            data.push(newEntry);
            selectedIds.clear();
            selectedIds.add(newEntry.id);
            focusedId = newEntry.id;
            selectionAnchorId = newEntry.id;
            refreshList();
            // The new record opens: the detail must not stay on the one before it.
            this.showDatabaseDetail(this.databaseManager.data[type]?.[newEntry.id] || newEntry, type, { reuse: true });
            listEl.querySelector(`[data-entry-id="${newEntry.id}"]`)?.scrollIntoView({ block: 'nearest' });
        };
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'database-delete-btn';
        deleteBtn.textContent = this._t('common.delete');
        deleteBtn.style.cssText = addBtn.style.cssText;
        deleteBtn.onclick = async () => {
            const entries = getSelectedEntries();
            if (entries.length === 0) { RRDialog.alert(this._t('db.selectEntryToDelete'), { title: this._t('common.delete'), kind: 'warning' }); return; }
            const suffix = entries.length > 1 ? ` (+${entries.length - 1})` : '';
            const askedAt = listSession.mutationGeneration;
            if (!(await RRDialog.confirm(this._t('db.deleteConfirm', { name: `${entries[0].name || tt('this entry')}${suffix}` }), {
                title: this._t('common.delete'), ok: this._t('common.delete'), danger: true
            }))) return;
            // The answer can come after the list was left or changed, or the selection moved.
            if (this._activeDatabaseList !== listSession || listSession.mutationGeneration !== askedAt) return;
            const selected = getSelectedEntries();
            if (selected.length !== entries.length || selected.some((entry, index) => entry !== entries[index])) return;
            snapshotForUndo();
            listSession.mutationGeneration++;
            entries.forEach(entry => this.clearDatabaseEntry(type, entry.id));
            refreshData();
            selectedIds.clear();
            focusedId = null;
            selectionAnchorId = null;
            refreshList();
            this.cleanupDatabaseDetail();
            detailEl.innerHTML = this._selectEntryMarkup();
            this.updateStatus(this._t('db.entryCleared'));
        };
        buttonBar.appendChild(addBtn);
        buttonBar.appendChild(deleteBtn);
        listEl.parentNode.insertBefore(buttonBar, searchContainer);

        const changeMaxBtn = document.createElement('button');
        changeMaxBtn.className = 'database-change-max-btn';
        changeMaxBtn.textContent = this._t('db.changeMaximum');
        changeMaxBtn.title = `${tt('Max:')} ${this.getDatabaseMaximum(type)}`;
        changeMaxBtn.style.cssText = 'width:100%;padding:6px 8px;background-color:var(--color-bg-panel);color:var(--color-text);border:1px solid var(--color-border-input);border-top:none;cursor:pointer;font-size:11px;flex-shrink:0;';
        changeMaxBtn.onclick = () => {
            this.showChangeMaximumModal(title, type, this.databaseManager.getMaxEntries(type), async newMax => {
                let template = this.getDefaultTemplates()[type];
                if (!template) return;
                // A class grown here has the standard slots a new or cleared class has: with no list at
                // all the game gave it a slot for every equipment type.
                if (type === 'classes' && typeof RREquipSlots !== 'undefined') {
                    template = Object.assign({}, template, { rrEquipSlots: RREquipSlots.standard(this.databaseManager.getSystem()) });
                }
                const currentMax = this.databaseManager.getMaxEntries(type);
                if (newMax === currentMax) return;
                if (newMax < currentMax) {
                    // A smaller maximum removes records: that is asked by name, and starts on Cancel.
                    const askedAt = listSession.mutationGeneration;
                    if (!(await RRDialog.confirm(this.describeRemovedEntries(newMax, currentMax), {
                        title: this._t('db.changeMaximum'), ok: tt('Reduce Maximum'), danger: true
                    }))) return;
                    if (this._activeDatabaseList !== listSession || listSession.mutationGeneration !== askedAt
                        || this.databaseManager.getMaxEntries(type) !== currentMax) return;
                }
                snapshotForUndo();
                listSession.mutationGeneration++;
                if (!this.databaseManager.changeMaximum(type, newMax, template)) {
                    // Action Sequences refuse to drop a sequence something is still assigned.
                    RRDialog.alert(tt('The maximum was not changed: records past it are still in use.'), { title: this._t('db.changeMaximum'), kind: 'warning' });
                    return;
                }
                refreshData();
                selectedIds.clear();
                refreshList();
                this.cleanupDatabaseDetail();
                detailEl.innerHTML = this._selectEntryMarkup();
                this.updateStatus(this._t('db.maximumChanged', { title, max: newMax }));
            });
        };
        listEl.parentNode.appendChild(changeMaxBtn);

        // Filtering rebuilds the list and clears the detail pane, so it waits
        // for a pause in typing: a keystroke each on a 2,000-entry list used
        // to rebuild it once per letter. Enter filters at once.
        let searchTimer = null;
        const runSearch = () => {
            clearTimeout(searchTimer);
            searchTimer = null;
            if (this._activeDatabaseList !== listSession) return;
            populateList(searchInput.value, false, { resetSelection: true });
            listEl.scrollTop = 0;
            this.cleanupDatabaseDetail();
            detailEl.innerHTML = this._selectEntryMarkup();
        };
        searchInput.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(runSearch, 150);
        });
        searchInput.addEventListener('keydown', event => {
            if (event.key === 'Enter' && searchTimer !== null) runSearch();
        });

        if (this._listKeyHandler) document.removeEventListener('keydown', this._listKeyHandler);
        if (!this._databasePointerTracker) {
            this._databasePointerTracker = event => { this._lastDatabasePointerTarget = event.target; };
            document.addEventListener('pointerdown', this._databasePointerTracker, true);
        }
        const getSelectedEntry = () => data.find(entry => entry?.id === focusedId && !entry.stockVehicle) || getSelectedEntries()[0] || null;
        const listKeyHandler = event => {
            if (event.defaultPrevented) return;
            if (!viewer.classList.contains('active') || this._activeDatabaseList !== listSession) return;
            // Beside a live map, the keys are the Database's only after a click or Tab into it.
            if (typeof RRDatabaseWindow !== 'undefined' && !RRDatabaseWindow.ownsKeys()) return;
            // Body-mounted pickers are separate keyboard scopes, even though
            // the database remains visible beneath them. (Its own window's
            // nodes are not this window's Node instances.)
            const target = event.target && typeof event.target === 'object' ? event.target : null;
            if (target && !DatabaseEditorUI.isPageTarget(target) && !viewer.contains(target)) return;
            const tag = document.activeElement?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
            // Keys pressed inside the detail pane belong to the detail (a
            // node canvas, a tree row, a button): Delete there must not
            // clear the record.
            if (target && target !== detailEl && detailEl.contains(target)) return;
            if (this._keyFollowsDetailClick(event, detailEl)) return;
            const key = event.key.toLowerCase();
            if (key === 'arrowup' || key === 'arrowdown') {
                const visible = getVisibleEntries();
                if (visible.length === 0) return;
                event.preventDefault();
                event.stopPropagation();
                const currentIndex = visible.findIndex(entry => entry.id === focusedId);
                const delta = key === 'arrowup' ? -1 : 1;
                const nextIndex = currentIndex < 0
                    ? (delta > 0 ? 0 : visible.length - 1)
                    : Math.max(0, Math.min(visible.length - 1, currentIndex + delta));
                const next = visible[nextIndex];
                if (!next || next.id === focusedId) return;
                if (event.shiftKey && selectionAnchorId !== null) {
                    selectRange(next.id);
                    focusedId = next.id;
                    applySelection();
                    this.showDatabaseDetail(next, type, { reuse: true });
                } else {
                    selectIds([next.id], next.id);
                }
                listEl.focus({ preventScroll: true });
                const fullIndex = filteredData.findIndex(entry => entry.id === next.id);
                while (fullIndex >= renderedCount) populateList(searchInput.value, true);
                listEl.querySelector(`[data-entry-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
                return;
            }
            if (event.key === 'Delete' || event.key === 'Backspace') {
                const entries = getSelectedEntries();
                if (entries.length === 0) return;
                event.preventDefault();
                // The key asks as the Delete button asks: it cleared the selection outright, a whole
                // list after Select All.
                deleteBtn.onclick();
                return;
            }
            if (!event.ctrlKey && !event.metaKey) return;
            if (key === 'z') {
                event.preventDefault();
                performUndo();
            } else if (key === 'a') {
                event.preventDefault();
                listSession.selectAll();
            } else if (key === 'c') {
                const entries = getSelectedEntries();
                if (entries.length === 0) return;
                event.preventDefault();
                this.copyListEntries(entries, type);
            } else if (key === 'x') {
                const entries = getSelectedEntries();
                if (entries.length === 0) return;
                event.preventDefault();
                this.cutListEntries(entries, data, type, populateList, searchInput, detailEl);
            } else if (key === 'v') {
                const entry = getSelectedEntry();
                if (!entry) return;
                event.preventDefault();
                this.pasteListEntries(entry, data, type, populateList, searchInput, detailEl);
            } else if (key === 'd') {
                const entry = getSelectedEntry();
                if (!entry) return;
                event.preventDefault();
                this.duplicateListEntry(entry, data, type, populateList, searchInput);
            }
        };
        this._listKeyHandler = listKeyHandler;
        document.addEventListener('keydown', listKeyHandler);

        // The page opens on the record last selected there, or on its first.
        const opening = this.openingDatabaseEntry(type, data, select);
        if (opening) {
            selectedIds.add(opening.id);
            focusedId = selectionAnchorId = opening.id;
        }
        // With a record to open on, the list is built as far as its row.
        populateList('', false, { preserveScroll: !!opening });
        this.presentDatabaseViewer(viewer);
        if (opening) {
            applySelection();
            this.showDatabaseDetail(this.databaseManager.data[type]?.[opening.id] || opening, type, { reuse: true });
            listEl.querySelector(`[data-entry-id="${opening.id}"]`)?.scrollIntoView?.({ block: 'center' });
        }
        this.takeDatabaseSnapshot();
        this.setupDatabaseControls();
        viewer?._rrModalKeys?.enter();
    }

    /**
     * Show context menu for database list items
     */
    showListContextMenu(x, y, entry, data, type, populateList, searchInput, detailEl) {
        const existing = document.getElementById('database-list-context-menu');
        if (existing) existing.remove();

        const menu = document.createElement('div');
        menu.id = 'database-list-context-menu';
        menu.style.cssText = `
            position: fixed; left: ${x}px; top: ${y}px; background-color: var(--color-bg-list-item);
            border: 1px solid var(--color-border); border-radius: 4px; padding: 4px; z-index: 10004;
            min-width: 160px; box-shadow: 0 2px 8px rgba(0,0,0,0.5);
        `;

        const selectedEntries = this._activeDatabaseList?.type === type
            ? this._activeDatabaseList.getSelectedEntries()
            : [entry];
        const items = [
            { label: this._t('common.copy'), action: () => this.copyListEntries(selectedEntries, type), enabled: true },
            { label: this._t('common.cut'), action: () => this.cutListEntries(selectedEntries, data, type, populateList, searchInput, detailEl), enabled: true },
            { label: this._t('common.paste'), action: () => this.pasteListEntries(entry, data, type, populateList, searchInput, detailEl), enabled: true },
            { label: this._t('common.duplicate'), action: () => this.duplicateListEntry(entry, data, type, populateList, searchInput), enabled: true },
            { label: window.I18n ? window.I18n.tText('Select All') : 'Select All', action: () => {
                const session = this._activeDatabaseList;
                if (session?.type === type) session.selectAll();
            }, enabled: true },
        ];
        if (globalThis.RREditorFolders) {
            const ids = selectedEntries.map(e => e?.id).filter(Boolean);
            const currentFolder = ids.length ? (this.databaseManager.getEntryFolder?.(type, ids[0]) || '') : '';
            const anyFolder = ids.some(id => !!this.databaseManager.getEntryFolder?.(type, id));
            const listSession = this._activeDatabaseList?.type === type ? this._activeDatabaseList : null;
            items.push({ separator: true });
            items.push({
                label: window.I18n ? window.I18n.tText('Set Folder...') : 'Set Folder...',
                action: async () => {
                    const tt = text => window.I18n ? window.I18n.tText(text) : text;
                    const validIds = data.map(e => e?.id).filter(Boolean);
                    const existing = this.databaseManager.getSectionFolders?.(type, validIds) || [];
                    const foldersApi = globalThis.RREditorFolders;
                    const result = typeof foldersApi?.pickFolder === 'function'
                        ? await foldersApi.pickFolder({
                            existing,
                            current: currentFolder,
                            title: 'Set Folder...',
                            message: 'Folder',
                            doc: menu.ownerDocument || document
                        })
                        : await RRDialog.prompt(tt('Folder name (leave blank to remove):') + (existing.length ? `\n\n${tt('Folder')}: ${existing.join(', ')}` : ''), {
                            title: tt('Set Folder...'),
                            value: currentFolder
                        });
                    if (result === null) return;
                    if (listSession && this._activeDatabaseList !== listSession) return;
                    this._snapshotForUndo?.();
                    if (listSession) listSession.mutationGeneration++;
                    this.databaseManager.setEntriesFolder(type, ids, result);
                    populateList(searchInput.value, false, { preserveScroll: true });
                },
                enabled: ids.length > 0
            });
            if (anyFolder) {
                items.push({
                    label: window.I18n ? window.I18n.tText('Remove from Folder') : 'Remove from Folder',
                    action: () => {
                        if (listSession && this._activeDatabaseList !== listSession) return;
                        this._snapshotForUndo?.();
                        if (listSession) listSession.mutationGeneration++;
                        this.databaseManager.setEntriesFolder(type, ids, '');
                        populateList(searchInput.value, false, { preserveScroll: true });
                    },
                    enabled: true
                });
            }
        }
        if (DatabaseReferenceFinder.targetTypes.includes(type)) {
            items.push({ separator: true });
            items.push({
                label: window.I18n ? window.I18n.tText('Referenced by') : 'Referenced by',
                action: () => this.showReferencesModal(this.databaseManager.data[type]?.[entry.id] || entry, type),
                enabled: true
            });
            items.push({
                label: window.I18n ? window.I18n.tText('Replace References...') : 'Replace References...',
                action: () => this.promptReplaceReferences(this.databaseManager.data[type]?.[entry.id] || entry, type),
                enabled: true
            });
        }

        items.forEach(item => {
            if (item.separator) {
                const rule = document.createElement('div');
                rule.style.cssText = 'height: 1px; margin: 4px 6px; background-color: var(--color-border);';
                menu.appendChild(rule);
                return;
            }
            const mi = document.createElement('div');
            mi.textContent = item.label;
            mi.style.cssText = `padding: 5px 12px; cursor: ${item.enabled ? 'pointer' : 'not-allowed'}; color: ${item.enabled ? 'var(--color-text)' : 'var(--color-text-dim)'}; font-size: 12px; border-radius: 2px;`;
            if (item.enabled) {
                mi.onmouseenter = () => { mi.style.backgroundColor = 'var(--color-accent-tint-25)'; };
                mi.onmouseleave = () => { mi.style.backgroundColor = ''; };
                mi.onclick = () => { item.action(); menu.remove(); };
            }
            menu.appendChild(mi);
        });

        document.body.appendChild(menu);

        // Keep menu in viewport
        const rect = menu.getBoundingClientRect();
        const view = menu.ownerDocument?.defaultView || window;
        if (rect.right > view.innerWidth) menu.style.left = Math.max(4, view.innerWidth - rect.width - 4) + 'px';
        if (rect.bottom > view.innerHeight) menu.style.top = Math.max(4, view.innerHeight - rect.height - 4) + 'px';

        const closeMenu = (e) => {
            if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', closeMenu); }
        };
        setTimeout(() => document.addEventListener('mousedown', closeMenu), 50);
    }

    /**
     * "Referenced by": every other database record that points at `entry`,
     * grouped by type, each row opening that record. Intra-database and
     * structured fields only -- see DatabaseReferenceFinder for what that
     * deliberately leaves out.
     */
    showReferencesModal(entry, type) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const translateWhere = reference => (reference.whereKind === 'eventCommand' && window.I18n?.tEventCommandName)
            ? window.I18n.tEventCommandName(reference.where)
            : tt(reference.where);
        const references = this.referenceFinder.findReferences(type, entry?.id);
        const mapOptions = this._referenceMapOptions();
        const mapReferences = this.referenceFinder.findMapReferences
            ? this.referenceFinder.findMapReferences(type, entry?.id, mapOptions)
            : [];
        const totalRefs = references.length + mapReferences.length;
        // Group order follows the database navigation, so the modal reads in
        // the same order as the sidebar the rows jump into.
        const order = [...DatabaseReferenceFinder.targetTypes, 'elements', 'system'];
        references.sort((a, b) => (order.indexOf(a.type) - order.indexOf(b.type)) || (a.id - b.id));

        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay';
        const modal = document.createElement('div');
        modal.className = 'rr-modal rr-references-modal';
        modal.style.cssText = 'width: 560px;';

        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${rrEscapeHtml(tt('Referenced by'))}${totalRefs ? ` (${totalRefs})` : ''}</div>
            <button class="rr-modal-close" type="button">&times;</button>
        `;

        const body = document.createElement('div');
        body.className = 'rr-modal-body';
        // Entry names are author text; the generic exact-text pass must not
        // translate a record that happens to be called "Item" or "Skill".
        body.setAttribute('data-rr-i18n-skip', '');
        body.style.cssText = 'gap: 0; padding-top: 0;';

        const subject = document.createElement('div');
        subject.style.cssText = 'position: sticky; top: 0; z-index: 1; background: var(--color-bg-base); padding: 12px 0 10px; color: var(--color-text-muted); font-size: 12px; border-bottom: 1px solid var(--color-border);';
        const subjectLabels = this.databaseEntryLabels(entry, type);
        subject.textContent = `${this._dbTitle(type, type)} #${entry?.id} · ${subjectLabels.primary}`;
        body.appendChild(subject);

        const close = () => {
            overlay.remove();
            document.removeEventListener('keydown', onKeyDown, true);
        };
        const onKeyDown = event => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            close();
        };

        if (totalRefs === 0) {
            const empty = document.createElement('div');
            empty.style.cssText = 'padding: 28px 4px; text-align: center; color: var(--color-text-muted); font-size: 13px;';
            empty.textContent = tt(mapOptions.projectPath || mapOptions.currentMap
                ? 'Nothing in the database or maps references this entry.'
                : 'Nothing in the database references this entry.');
            body.appendChild(empty);
        } else {
            let group = null;
            references.forEach(reference => {
                if (reference.type !== group) {
                    group = reference.type;
                    const heading = document.createElement('div');
                    heading.style.cssText = 'margin: 14px 0 4px; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; color: var(--color-accent-bright);';
                    heading.textContent = group === 'system'
                        ? this._dbTitle('system1', 'System 1')
                        : this._dbTitle(group, group);
                    body.appendChild(heading);
                }
                body.appendChild(this._referenceRow(reference, translateWhere, close));
            });
            if (mapReferences.length > 0) {
                const heading = document.createElement('div');
                heading.style.cssText = 'margin: 14px 0 4px; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; color: var(--color-accent-bright);';
                heading.textContent = tt('Maps');
                body.appendChild(heading);
                mapReferences.forEach(reference => {
                    body.appendChild(this._mapReferenceRow(reference, translateWhere, close));
                });
            }
        }

        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';
        if (totalRefs > 0 && this.referenceFinder.remapReferences) {
            const replaceBtn = document.createElement('button');
            replaceBtn.type = 'button';
            replaceBtn.className = 'rr-btn-secondary rr-references-replace-btn';
            replaceBtn.textContent = tt('Replace References...');
            replaceBtn.addEventListener('click', () => {
                close();
                this.promptReplaceReferences(entry, type);
            });
            footer.appendChild(replaceBtn);
        }
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'rr-btn-secondary';
        closeBtn.textContent = tt('Close');
        footer.appendChild(closeBtn);

        modal.append(header, body, footer);
        overlay.appendChild(modal);
        header.querySelector('.rr-modal-close').addEventListener('click', close);
        closeBtn.addEventListener('click', close);
        // A click on the backdrop no longer closes the dialog: close deliberately.
        document.addEventListener('keydown', onKeyDown, true);
        document.body.appendChild(overlay);
        (this._detailCleanups ||= []).push(close);
        closeBtn.focus();
    }

    /** One clickable row of the Referenced by list. */
    _referenceRow(reference, translateWhere, close) {
        // An element is a name in System.json's list, not a record.
        const source = reference.type === 'elements' ? { id: reference.id, name: this.databaseManager.getSystem?.()?.elements?.[reference.id] || '' }
            : this.databaseManager.data?.[reference.type]?.[reference.id] || null;
        const row = document.createElement('div');
        row.className = 'database-list-item rr-reference-row';
        row.style.cssText = 'border-bottom: 1px solid var(--color-bg-menubar); border-radius: 3px;';
        row.dataset.referenceType = reference.type;
        row.dataset.referenceId = String(reference.id);

        if (source && this.listIconTypes.includes(reference.type)) {
            const iconSpan = document.createElement('span');
            iconSpan.className = 'database-list-icon';
            this.applyListIcon(iconSpan, source, reference.type);
            row.appendChild(iconSpan);
        }

        const nameSpan = document.createElement('span');
        nameSpan.className = 'database-list-name';
        if (reference.type === 'system') {
            nameSpan.textContent = this._dbTitle('system1', 'System 1');
        } else {
            const labels = source
                ? this.databaseEntryLabels(source, reference.type)
                : { primary: this._t('common.unnamed'), secondary: '' };
            this.paintDatabaseListName(nameSpan, labels.primary, reference.type);
            if (labels.secondary) {
                const altSpan = document.createElement('span');
                altSpan.className = 'database-list-alt';
                altSpan.textContent = labels.secondary;
                nameSpan.appendChild(altSpan);
            }
        }
        row.appendChild(nameSpan);

        const whereSpan = document.createElement('span');
        whereSpan.className = 'rr-reference-where';
        whereSpan.style.cssText = 'margin: 0 10px; color: var(--color-text-muted); font-size: 11px; white-space: nowrap;';
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const parts = [translateWhere(reference)];
        if (reference.page) parts.push(`${tt('Page')} ${reference.page}`);
        if (reference.count > 1) parts.push(`×${reference.count}`);
        whereSpan.textContent = parts.join(' · ');
        row.appendChild(whereSpan);

        if (reference.type !== 'system') {
            const idSpan = document.createElement('span');
            idSpan.className = 'database-list-id';
            idSpan.textContent = `#${reference.id}`;
            row.appendChild(idSpan);
        }

        const open = () => {
            close();
            this.navigateToDatabaseEntry(reference.type, reference.id);
        };
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.addEventListener('click', open);
        row.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open();
        });
        return row;
    }

    _referenceMapOptions() {
        const reactor = typeof window !== 'undefined' ? window.reactor : null;
        const pc = reactor?.projectController;
        const project = pc?.getCurrentProject ? pc.getCurrentProject() : null;
        const eventManager = reactor?.eventManager || pc?.eventManager;
        return {
            projectPath: project?.path || this.databaseManager?.projectPath || null,
            currentMap: eventManager?.currentMap || null
        };
    }

    _mapReferenceRow(reference, translateWhere, close) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const row = document.createElement('div');
        row.className = 'database-list-item rr-reference-row rr-map-reference-row';
        row.style.cssText = 'border-bottom: 1px solid var(--color-bg-menubar); border-radius: 3px;';
        row.dataset.mapId = String(reference.mapId);
        if (reference.eventId) row.dataset.eventId = String(reference.eventId);

        const pad = (n, w = 3) => String(n).padStart(w, '0');
        const mapLabel = reference.mapName || `${tt('Map')} ${pad(reference.mapId)}`;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'database-list-name';
        nameSpan.textContent = reference.eventId
            ? `${mapLabel} › ${pad(reference.eventId)} ${reference.eventName || tt('Unnamed Event')}`
            : mapLabel;
        row.appendChild(nameSpan);

        const whereSpan = document.createElement('span');
        whereSpan.className = 'rr-reference-where';
        whereSpan.style.cssText = 'margin: 0 10px; color: var(--color-text-muted); font-size: 11px; white-space: nowrap;';
        const parts = [translateWhere(reference)];
        if (reference.page) parts.push(`${tt('Page')} ${reference.page}`);
        if (reference.count > 1) parts.push(`×${reference.count}`);
        whereSpan.textContent = parts.join(' · ');
        row.appendChild(whereSpan);

        const open = () => {
            close();
            const go = typeof window !== 'undefined' ? window.RRGlobalSearch?.navigate : null;
            if (go && window.rrGlobalSearch) {
                const target = reference.eventId
                    ? {
                        kind: 'mapEvent',
                        mapId: reference.mapId,
                        eventId: reference.eventId,
                        page: reference.page ? reference.page - 1 : 0,
                        command: Number.isInteger(reference.commandIndex) ? reference.commandIndex : null
                    }
                    : { kind: 'map', mapId: reference.mapId };
                go(window.rrGlobalSearch, target);
            }
        };
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.addEventListener('click', open);
        row.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open();
        });
        return row;
    }

    /** Prompt for a replacement ID and remap all structured Database + Map references to `entry`. */
    async promptReplaceReferences(entry, type) {
        if (!entry || !this.referenceFinder?.remapReferences) return;
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const format = (text, vars) => window.I18n?.formatText
            ? window.I18n.formatText(text, vars)
            : text.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
        const listSession = this._activeDatabaseList;
        const maxId = this.databaseManager.getMaxEntries?.(type) || (this.databaseManager.data?.[type]?.length || 1) - 1;
        const raw = await RRDialog.prompt(
            tt('Enter the new ID to update all references to this entry across the database and maps:'),
            { title: tt('Replace References...'), value: String(entry.id) }
        );
        if (raw === null) return;
        if (listSession && this._activeDatabaseList !== listSession) return;
        const trimmed = String(raw).trim();
        const targetId = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
        if (targetId === entry.id) return;
        if (!Number.isInteger(targetId) || targetId <= 0 || targetId > maxId || !this.databaseManager.data?.[type]?.[targetId]) {
            await RRDialog.alert(
                format(tt('Enter a valid ID between 1 and {max}.'), { max: maxId }),
                { title: tt('Replace References...'), kind: 'warning' }
            );
            return;
        }
        const mapOpts = { ...this._referenceMapOptions(), includeMaps: true };
        const preview = this.referenceFinder.remapReferences(type, entry.id, targetId, { ...mapOpts, dryRun: true });
        const total = preview.databaseChanges + preview.mapChanges;
        if (total === 0) {
            await RRDialog.alert(tt('No references found to update.'), { title: tt('Replace References...') });
            return;
        }
        const currentMapId = Number(mapOpts.currentMap?.id) || 0;
        const hasDiskMaps = preview.mapsTouched.some(id => id !== currentMapId);
        const confirmBody = format(tt('Update {dbCount} database reference(s) and {mapCount} map reference(s) from #{fromId} to #{toId}?'), {
            dbCount: preview.databaseChanges,
            mapCount: preview.mapChanges,
            fromId: entry.id,
            toId: targetId
        }) + (hasDiskMaps ? '\n\n' + tt('Map files on disk will be updated immediately and cannot be undone by Cancel.') : '');
        const ok = await RRDialog.confirm(confirmBody, { title: tt('Replace References...'), ok: tt('Replace') });
        if (!ok) return;
        if (listSession && this._activeDatabaseList !== listSession) return;
        const result = this.referenceFinder.remapReferences(type, entry.id, targetId, mapOpts);
        if (result.databaseChanges > 0) {
            if (listSession) listSession.mutationGeneration++;
            const focusedId = this._activeDatabaseList?.focusedId;
            if (focusedId) {
                const activeEntry = this.databaseManager.data?.[this._activeDatabaseList.type]?.[focusedId];
                if (activeEntry) this.showDatabaseDetail(activeEntry, this._activeDatabaseList.type, { reuse: true });
            }
        }
        const reactor = typeof window !== 'undefined' ? window.reactor : null;
        const eventManager = reactor?.eventManager || reactor?.projectController?.eventManager;
        if (currentMapId && result.mapsTouched.includes(currentMapId)) {
            if (eventManager?.eventEditor?.isOpen?.()) {
                eventManager.eventEditor.renderCurrentPage?.();
            }
            if (type === 'tilesets' && typeof document !== 'undefined' && typeof CustomEvent === 'function') {
                document.dispatchEvent(new CustomEvent('rr-tileset-saved', { detail: { tilesetId: null } }));
            }
        }
        let summary = format(tt('Updated {dbCount} database reference(s) and {mapCount} map reference(s).'), {
            dbCount: result.databaseChanges,
            mapCount: result.mapChanges
        });
        if (result.failedMaps?.length) {
            summary += '\n\n' + format(tt('Some map files could not be saved: {maps}.'), {
                maps: result.failedMaps.map(id => `Map${String(id).padStart(3, '0')}.json`).join(', ')
            });
        }
        await RRDialog.alert(summary, {
            title: tt('Replace References...'),
            kind: result.failedMaps?.length ? 'warning' : undefined
        });
    }

    /**
     * Open a database section and select one entry in it. 'system' has no
     * list, so it just opens System 1, where the referencing fields live.
     */
    navigateToDatabaseEntry(type, id) {
        if (type === 'system') {
            this.openDatabase('system1');
            return true;
        }
        this.openDatabase(type, { select: id });
        const session = this._activeDatabaseList;
        if (session?.type !== type || !session.reveal) return false;
        return session.focusedId === id || session.reveal(id);
    }

    showDatabaseActionMenu(x, y, items) {
        this.closeDatabaseActionMenu();
        const menu = document.createElement('div');
        menu.className = 'rr-database-action-menu';
        menu.style.left = `${x}px`;
        menu.style.top = `${y}px`;

        items.forEach(item => {
            if (item.separator) {
                const separator = document.createElement('div');
                separator.className = 'rr-database-action-separator';
                menu.appendChild(separator);
                return;
            }

            const enabled = item.enabled !== false;
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'rr-database-action-item';
            row.disabled = !enabled;
            row.innerHTML = `<span>${rrEscapeHtml(item.label)}</span><kbd>${rrEscapeHtml(item.shortcut || '')}</kbd>`;
            if (enabled) {
                row.addEventListener('click', () => {
                    this.closeDatabaseActionMenu();
                    item.action?.();
                });
            }
            menu.appendChild(row);
        });

        document.body.appendChild(menu);
        const rect = menu.getBoundingClientRect();
        const view = menu.ownerDocument?.defaultView || window;
        if (rect.right > view.innerWidth) menu.style.left = `${Math.max(4, view.innerWidth - rect.width - 4)}px`;
        if (rect.bottom > view.innerHeight) menu.style.top = `${Math.max(4, view.innerHeight - rect.height - 4)}px`;
        menu.setAttribute('role', 'menu');
        window.RRKeyboardNavigation?.menu(menu, {
            items: () => menu.children,
            isDisabled: row => row.disabled === true,
            close: () => this.closeDatabaseActionMenu()
        });

        const close = event => {
            if (!menu.contains(event.target)) {
                this.closeDatabaseActionMenu();
            }
        };
        const closeOnEscape = event => {
            if (event.key === 'Escape') this.closeDatabaseActionMenu();
        };
        this._databaseActionMenu = menu;
        this._databaseActionMenuClose = close;
        this._databaseActionMenuEscape = closeOnEscape;
        document.addEventListener('pointerdown', close, true);
        document.addEventListener('keydown', closeOnEscape, true);
    }

    closeDatabaseActionMenu() {
        this._databaseActionMenu?._rrMenuKeys?.dispose();
        this._databaseActionMenu?.remove();
        if (this._databaseActionMenuClose) document.removeEventListener('pointerdown', this._databaseActionMenuClose, true);
        if (this._databaseActionMenuEscape) document.removeEventListener('keydown', this._databaseActionMenuEscape, true);
        this._databaseActionMenu = null;
        this._databaseActionMenuClose = null;
        this._databaseActionMenuEscape = null;
    }

    attachTextFieldContextMenu(input) {
        if (!input || input.dataset.rrContextMenu === 'true') return;
        input.dataset.rrContextMenu = 'true';
        input.addEventListener('contextmenu', event => {
            const tt = text => window.I18n ? window.I18n.tText(text) : text;
            event.preventDefault();
            event.stopPropagation();
            input.focus();
            const selectionStart = input.selectionStart ?? 0;
            const selectionEnd = input.selectionEnd ?? selectionStart;
            const originalValue = input.value;
            const hasSelection = selectionEnd > selectionStart;
            const replaceSelection = text => {
                if (input.value !== originalValue || input.selectionStart !== selectionStart || input.selectionEnd !== selectionEnd) return;
                input.setRangeText(text, selectionStart, selectionEnd, 'end');
                input.dispatchEvent(new Event('input', { bubbles: true }));
            };
            this.showDatabaseActionMenu(event.clientX, event.clientY, [
                { label: this._t('common.cut'), shortcut: 'Ctrl+X', enabled: hasSelection, action: () => {
                    this.writePlainClipboardText(input.value.slice(selectionStart, selectionEnd));
                    input.setRangeText('', selectionStart, selectionEnd, 'end');
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }},
                { label: this._t('common.copy'), shortcut: 'Ctrl+C', enabled: hasSelection, action: () => this.writePlainClipboardText(input.value.slice(selectionStart, selectionEnd)) },
                { label: this._t('common.paste'), shortcut: 'Ctrl+V', action: async () => {
                    const workspace = input.closest('.rr-types-workspace, .rr-terms-workspace');
                    const text = await this.readPlainClipboardText();
                    const viewer = document.getElementById('database-viewer');
                    const detail = document.getElementById('database-detail');
                    if (input.isConnected && viewer?.classList.contains('active') && workspace && detail?.contains(workspace)) {
                        replaceSelection(text);
                    }
                }},
                { separator: true },
                { label: tt('Select All'), shortcut: 'Ctrl+A', enabled: input.value.length > 0, action: () => input.select() },
                { separator: true },
                { label: tt('Insert Icon...'), action: () => this.insertIconCode(input, selectionStart, selectionEnd) }
            ]);
        });
    }

    /**
     * Pick an icon and write its `\I[n]` code into a text field.
     *
     * Element, skill-type and weapon-type names carry their icon inside the
     * name because the System type lists are plain string arrays with no icon
     * field, and Terms work the same way - `drawTextEx` expands the code
     * wherever a window draws the text that way. Authoring one meant knowing the syntax and
     * the cell number by heart, with the IconSet open in an image viewer to
     * count. This is the same 2x grid the Items and Skills pages already use to
     * choose an iconIndex; it writes the code instead of a field, which is what
     * lets an author see the icon in a name without the editor having to guess
     * what the name meant.
     *
     * The caret range is captured by the caller before the picker opens,
     * because the modal takes focus off the field. The code replaces whatever
     * that range covered, which makes "insert here" and "replace the code this
     * name already starts with" the same operation.
     */
    insertIconCode(input, selectionStart, selectionEnd) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) {
            RRDialog.alert(tt('Icon selection requires the desktop editor or the browser project host'), { title: tt('Select Icon'), kind: 'warning' });
            return;
        }
        if (!input || !this.currentProject) return;
        const path = require('path');
        const iconSetPath = path.join(this.currentProject.path, 'img', 'system', 'IconSet.png');
        const originalValue = input.value;
        // Open on the icon the name already names, so re-picking starts where
        // the author left off rather than back at cell 0.
        const current = window.RRIconCodes ? window.RRIconCodes.iconIndex(originalValue) : 0;
        this.showIconPicker(current, selectedIconIndex => {
            // The field can be gone or rewritten while the modal is open (a
            // different row selected behind it); writing then would land the
            // code in someone else's name.
            if (!input.isConnected || input.value !== originalValue) return;
            input.focus();
            input.setRangeText(`\\I[${selectedIconIndex}]`, selectionStart, selectionEnd, 'end');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }, iconSetPath);
    }

    writeDatabaseEntryClipboard(type, entries) {
        const sourceEntries = Array.isArray(entries) ? entries : [entries];
        const editorNames = sourceEntries.map(entry => this.getEditorName(type, entry.id));
        const copiedEntries = sourceEntries.map(entry => {
            const copied = DatabaseEditorUI.carryStructureMemory(type, entry, JSON.parse(JSON.stringify(entry)));
            delete copied.id;
            return copied;
        });
        const presentation=sourceEntries.map(entry=>this.databaseManager?.data?.battlePresentation?.[type]?.[entry.id]||null);
        // The 3D model binding lives in the sidecar beside the database, not in the record: it copies with the record or the paste shows a plain battler image.
        const bindings=sourceEntries.map(entry=>this.readModelBinding(type,entry.id));
        // A tileset's 3D classification lives beside the database too (Tilesets.r3d.json).
        const tiles3d = type === 'tilesets' ? sourceEntries.map(entry => this.tileset3DClasses(entry.id)) : undefined;
        this.listClipboard = { type, entries: copiedEntries, entry: copiedEntries[0] || null, editorNames, presentation:JSON.parse(JSON.stringify(presentation)), bindings, tiles3d };
        let writePromise = Promise.resolve(true);
        if (typeof ReactorClipboard !== 'undefined') {
            writePromise = Promise.resolve(ReactorClipboard.write('databaseEntry', {
                version: 3,
                databaseType: type,
                entries: copiedEntries,
                entry: copiedEntries[0] || null,
                editorNames,
                presentation,
                bindings,
                tiles3d,
                sourceProjectName: this.currentProject?.name || null,
                sourceProjectPath: this.currentProject?.path || null
            }));
        }
        Object.defineProperty(this.listClipboard, '_writePromise', { value: writePromise });
        return sourceEntries.length === 1 ? copiedEntries[0] : copiedEntries;
    }

    async readDatabaseEntryClipboard(type) {
        if (typeof ReactorClipboard !== 'undefined') {
            const clipboardData = await ReactorClipboard.read('databaseEntry');
            const payload = clipboardData?.payload;
            const payloadEntries = Array.isArray(payload?.entries) ? payload.entries : payload?.entry ? [payload.entry] : [];
            if (!payload || payload.databaseType !== type || payloadEntries.length === 0) return null;
            const mine = type === 'structures' && this.listClipboard?.type === type ? this.listClipboard.entries : null;
            const entries = payloadEntries.map((sourceEntry, index) => {
                const entry = JSON.parse(JSON.stringify(sourceEntry));
                delete entry.id;
                // The system clipboard holds text, which drops a structure's hidden note of what its file had:
                // when the text is what this editor copied, the note comes from the copy kept here.
                if (mine?.[index] && JSON.stringify(mine[index]) === JSON.stringify(entry)) DatabaseEditorUI.carryStructureMemory(type, mine[index], entry);
                return entry;
            });
            const editorNames = entries.map((_, index) =>
                typeof payload.editorNames?.[index] === 'string' ? payload.editorNames[index].trim() : '');
            const presentation=payload.sourceProjectPath===this.currentProject?.path?payload.presentation:undefined;
            const bindings=payload.sourceProjectPath===this.currentProject?.path?payload.bindings:undefined;
            this.listClipboard = { type, entries, entry: entries[0], editorNames, presentation, bindings, tiles3d: payload.tiles3d };
            return this.listClipboard;
        }

        return this.listClipboard?.type === type ? this.listClipboard : null;
    }

    copyListEntry(entry, type) {
        this.copyListEntries([entry], type);
    }

    copyListEntries(entries, type) {
        if (!entries?.length) return;
        this.writeDatabaseEntryClipboard(type, entries);
        this.updateStatus(this._t('db.entryCopied'));
    }

    async cutListEntries(entries, data, type, populateList, searchInput, detailEl) {
        if (!entries?.length) return;
        const session = this._activeDatabaseList;
        const mutationGeneration = session?.mutationGeneration;
        const selectedIds = session ? [...session.selectedIds] : null;
        const focusedId = session?.focusedId;
        const listGeneration = this._listGeneration;
        const project = this.currentProject;
        const databaseGeneration = this.databaseManager.dataGeneration;
        const databaseMutationGeneration = this.databaseManager.mutationGeneration;
        const targetArray = this.databaseManager.data[type];
        const slots = entries.map(entry => ({
            id: entry.id,
            value: targetArray?.[entry.id],
            snapshot: JSON.stringify(targetArray?.[entry.id])
        }));
        this.writeDatabaseEntryClipboard(type, entries);
        if (!await (this.listClipboard?._writePromise || true)) {
            RRDialog.alert(this._t('db.clipboardWriteFailed'), { title: this._t('common.cut'), kind: 'error' });
            return;
        }
        if (this._listGeneration !== listGeneration || this.currentProject !== project
            || this.databaseManager.dataGeneration !== databaseGeneration
            || this.databaseManager.mutationGeneration !== databaseMutationGeneration
            || this.databaseManager.data[type] !== targetArray
            || (session && this._activeDatabaseList !== session)
            || (session && session.mutationGeneration !== mutationGeneration)
            || (session && (selectedIds.length !== session.selectedIds.size
                || selectedIds.some(id => !session.selectedIds.has(id))))
            || (session && session.focusedId !== focusedId)
            || slots.some(slot => targetArray?.[slot.id] !== slot.value
                || JSON.stringify(slot.value) !== slot.snapshot)) return;

        if (this._snapshotForUndo) this._snapshotForUndo();
        if (session) session.mutationGeneration++;
        if (this.getDefaultTemplates()[type]) {
            entries.forEach(entry => this.clearDatabaseEntry(type, entry.id));
            // The list shows what the database now holds: a cut Action Sequence leaves no record behind.
            data.length = 0;
            if (type === 'vehicles') data.push(...DatabaseVehicleEditor.listEntries(this.databaseManager));
            else targetArray.forEach(entry => { if (entry) data.push(entry); });
        }
        if (session?.type === type) session.selectIds(entries.map(entry => entry.id), entries[0].id, false);
        populateList(searchInput.value, false, { preserveScroll: true });
        this.cleanupDatabaseDetail();
        detailEl.innerHTML = this._selectEntryMarkup();
        this.updateStatus(this._t('db.entryCut'));
    }

    async pasteListEntry(targetEntry, data, type, populateList, searchInput, detailEl) {
        return this.pasteListEntries(targetEntry, data, type, populateList, searchInput, detailEl);
    }

    async pasteListEntries(targetEntry, data, type, populateList, searchInput, detailEl) {
        if (!targetEntry || targetEntry.stockVehicle) return;
        const targetId = targetEntry.id;
        const session = this._activeDatabaseList;
        const mutationGeneration = session?.mutationGeneration;
        const selectedIds = session ? [...session.selectedIds] : null;
        const focusedId = session?.focusedId;
        const listGeneration = this._listGeneration;
        const project = this.currentProject;
        const databaseGeneration = this.databaseManager.dataGeneration;
        const databaseMutationGeneration = this.databaseManager.mutationGeneration;
        const targetArray = this.databaseManager.data[type];
        const targetSlot = targetArray?.[targetId];
        const targetSnapshot = JSON.stringify(targetSlot);
        const clipboard = await this.readDatabaseEntryClipboard(type);
        const stale = this._listGeneration !== listGeneration || this.currentProject !== project
            || this.databaseManager.dataGeneration !== databaseGeneration
            || this.databaseManager.mutationGeneration !== databaseMutationGeneration
            || this.databaseManager.data[type] !== targetArray
            || targetArray[targetId] !== targetSlot
            || JSON.stringify(targetSlot) !== targetSnapshot
            || (session && this._activeDatabaseList !== session)
            || (session && session.mutationGeneration !== mutationGeneration)
            || (session && (selectedIds.length !== session.selectedIds.size
                || selectedIds.some(id => !session.selectedIds.has(id)))
            || (session && session.focusedId !== focusedId));
        if (stale) return;
        if (!clipboard) {
            RRDialog.alert(this._t('db.noCompatibleClipboard'), { title: this._t('common.paste'), kind: 'warning' });
            return;
        }
        const copiedEntries = clipboard.entries || (clipboard.entry ? [clipboard.entry] : []);
        const lastId = targetId + copiedEntries.length - 1;
        const words = (text, params) => (typeof window !== 'undefined' && window.I18n ? window.I18n.formatText(text, params)
            : text.replace(/\{(\w+)\}/g, (_token, key) => String(params[key])));
        if (lastId >= targetArray.length) {
            // Its own reason: the clipboard is fine, the list is too short for it.
            RRDialog.alert(words('There is not room after this row for the {count} copied records. Raise the maximum first.', { count: copiedEntries.length }),
                { title: this._t('common.paste'), kind: 'warning' });
            return;
        }
        // Several rows land on the rows that follow by number, whatever the search is showing: with the
        // list narrowed, records it hides were replaced unseen. They are named and asked about first.
        if (copiedEntries.length > 1 && String(searchInput?.value || '').trim()) {
            const pad = id => String(id).padStart(4, '0');
            if (!(await RRDialog.confirm(words('The {count} copied records replace {first} to {last}, including any the search is hiding.',
                { count: copiedEntries.length, first: pad(targetId), last: pad(lastId) }),
            { title: this._t('common.paste'), ok: this._t('common.paste'), danger: true }))) return;
            if (this._listGeneration !== listGeneration || this.currentProject !== project
                || this.databaseManager.data[type] !== targetArray || targetArray[targetId] !== targetSlot
                || (session && (this._activeDatabaseList !== session || session.mutationGeneration !== mutationGeneration))) return;
        }
        if (this._snapshotForUndo) this._snapshotForUndo();
        if (session) session.mutationGeneration++;

        const pastedEntries = copiedEntries.map((sourceEntry, index) => {
            const pasted = DatabaseEditorUI.carryStructureMemory(type, sourceEntry, JSON.parse(JSON.stringify(sourceEntry)));
            pasted.id = targetId + index;
            this.releaseSharedIdentity(type, pasted, targetArray);
            // An interface pasted over a number System uses for a screen takes that screen's role, or the game would show its own.
            if (type === 'userInterfaces' && typeof DatabaseUserInterfaceEditor !== 'undefined') DatabaseUserInterfaceEditor.carryBoundRoles(pasted, this.databaseManager.data.system);
            targetArray[pasted.id] = pasted;
            const section=this.databaseManager.data.battlePresentation?.[type];if(section){const binding=clipboard.presentation?.[index];if(binding)section[pasted.id]=JSON.parse(JSON.stringify(binding));else delete section[pasted.id];}
            if(Array.isArray(clipboard.bindings))this.writeModelBinding(type,pasted.id,clipboard.bindings[index]||null);
            if (type === 'tilesets') this.setTileset3DClasses(pasted.id, clipboard.tiles3d?.[index] || null);
            this.setEditorName(type, pasted.id, clipboard.editorNames?.[index] || '');
            return pasted;
        });
        this._markDatabaseMutation();
        data.length = 0;
        if (type === 'vehicles') data.push(...DatabaseVehicleEditor.listEntries(this.databaseManager));
        else targetArray.forEach(entry => { if (entry) data.push(entry); });
        if (session?.type === type) session.selectIds(pastedEntries.map(entry => entry.id), pastedEntries[0].id, false);
        populateList(searchInput.value, false, { preserveScroll: true });
        this.showDatabaseDetail(pastedEntries[0], type);
        this.updateStatus(this._t('db.entryPasted'));
        return pastedEntries;
    }

    /** A record's 3D model binding as the sidecar stores it (every slot of an actor), copied, or null. */
    readModelBinding(type, id) {
        const api = this.modelBindings || globalThis.RRDatabase3DBindings, project = this.currentProject;
        if (!api?.read || !project?.path) return null;
        try {
            const entry = api.read(project.path)?.[type]?.[String(id)];
            return entry && typeof entry === 'object' ? JSON.parse(JSON.stringify(entry)) : null;
        } catch (error) { return null; }
    }

    /** Bind a record to what a copied entry held: every slot of a slotted entry, one spec of a flat one; null clears whatever the record had. */
    writeModelBinding(type, id, entry) {
        const api = this.modelBindings || globalThis.RRDatabase3DBindings, project = this.currentProject;
        if (!api?.set || !project?.path) return;
        try {
            const current = this.readModelBinding(type, id);
            const slotted = value => value && typeof value === 'object' && !value.name ? value : null;
            const slots = new Set([...Object.keys(slotted(entry) || {}), ...Object.keys(slotted(current) || {})]);
            if (slots.size) { for (const slot of slots) api.set(project.path, type, id, slotted(entry)?.[slot] || null, slot); }
            else api.set(project.path, type, id, entry && entry.name ? entry : null);
        } catch (error) { console.warn(error); }
    }

    /**
     * A JSON copy of structure records keeps their hidden note of which settings each file had, or the next
     * save wrote about fifteen empty settings into every structure file (DatabaseStructureEditor.carryFileMemory).
     * `key` names the list inside a copy of the whole database (Cancel). Returns the copy.
     */
    static carryStructureMemory(type, from, to, key = null) {
        if (type === 'structures' && typeof DatabaseStructureEditor !== 'undefined' && to) DatabaseStructureEditor.carryFileMemory(from, key ? to[key] : to);
        return to;
    }

    /**
     * A copy must not share what names its source outside the list: a structure's
     * file (the earlier record keeps a file two claim, so a copy pasted above its
     * source would take it) or a quest's key (scripts find the first quest with it).
     */
    releaseSharedIdentity(type, copy, records) {
        const field = { structures: 'file', quests: 'key' }[type];
        if (!field || !copy[field]) return;
        if ((records || []).some((entry, id) => entry && entry !== copy && id !== copy.id && entry[field] === copy[field])) copy[field] = '';
    }

    duplicateListEntry(entry, data, type, populateList, searchInput) {
        if (entry.stockVehicle) return;
        if (this._snapshotForUndo) this._snapshotForUndo();
        if (this._activeDatabaseList?.type === type) this._activeDatabaseList.mutationGeneration++;
        // The record as it stands now: an editor that works on a copy (Troops) has put its edits into the store,
        // while the list may still hold the object it was drawn from.
        const current = (this.databaseManager.data[type] || [])[entry.id] || entry;
        const cloned = DatabaseEditorUI.carryStructureMemory(type, current, JSON.parse(JSON.stringify(current)));
        delete cloned.id;
        this.releaseSharedIdentity(type, cloned, this.databaseManager.data[type]);
        cloned.name = (cloned.name || this._t('common.unnamed')) + ` (${this._t('common.copy')})`;
        const newEntry = this.databaseManager.addEntry(type, cloned);
        if (newEntry) {
            const editorName = this.getEditorName(type, entry.id);
            if (editorName) {
                this.setEditorName(type, newEntry.id,
                    editorName + ` (${this._t('common.copy')})`);
            }
            const section = this.databaseManager.data?.battlePresentation?.[type];
            if (section && section[entry.id]) section[newEntry.id] = JSON.parse(JSON.stringify(section[entry.id]));
            this.writeModelBinding(type, newEntry.id, this.readModelBinding(type, entry.id));
            if (type === 'tilesets') this.setTileset3DClasses(newEntry.id, this.tileset3DClasses(entry.id));
            data.push(newEntry);
            if (this._activeDatabaseList?.type === type) {
                this._activeDatabaseList.selectIds([newEntry.id], newEntry.id, false);
            }
            populateList(searchInput.value, false, { preserveScroll: true });
            this.updateStatus(this._t('db.entryDuplicated'));
        }
    }

    /** The Database's pages in the sections the sidebar and the editor's Database menu show. */
    static get NAV_SECTIONS() {
        return [
            { name: 'Actors and Items', pages: [
                { name: 'Actors', type: 'actors' }, { name: 'Classes', type: 'classes' }, { name: 'Skills', type: 'skills' },
                { name: 'Items', type: 'items' }, { name: 'Weapons', type: 'weapons' }, { name: 'Armors', type: 'armors' }] },
            { name: 'Battle', pages: [
                { name: 'Enemies', type: 'enemies' }, { name: 'Troops', type: 'troops' }, { name: 'States', type: 'states' }, { name: 'Elements', type: 'elements', feature: 'hitAnimations' },
                { name: 'Animations', type: 'animations' }, { name: 'Action Sequences', type: 'actionSequences' }] },
            { name: 'World', pages: [
                { name: 'Tilesets', type: 'tilesets' }, { name: '3D Models', type: 'reactor3d' },
                { name: 'Structures', type: 'structures' }, { name: 'Vehicles', type: 'vehicles' }] },
            { name: 'Events and Interfaces', pages: [
                { name: 'Common Events', type: 'commonEvents' }, { name: 'Switches & Variables', type: 'switchVariableNames' }, { name: 'Quests', type: 'quests', feature: 'quests' },
                { name: 'User Interfaces', type: 'userInterfaces' }, { name: 'Music Sequences', type: 'musicSequences' }] },
            { name: 'System', pages: [
                { name: 'System 1', type: 'system1' }, { name: 'System 2', type: 'system2' }, { name: 'Types', type: 'types' },
                { name: 'Terms', type: 'terms' }, { name: 'Controls', type: 'controls' }, { name: 'Character Creation', type: 'characterCreation' }, { name: 'Online', type: 'online' },
                { name: 'Reactor Features', type: 'reactorFeatures' }] }
        ];
    }

    /** The pages the sidebar has now: one of a feature turned off in Database › Reactor Features is left out (its data is kept). */
    databaseNavigationPages() {
        return DatabaseEditorUI.NAV_SECTIONS.flatMap(section => section.pages)
            .filter(page => !page.feature || this.featureOn(page.feature)).map(page => page.type);
    }

    /**
     * The sidebar is first drawn before a project is open, when no project has answered which features are on:
     * it is drawn again when its pages are not the ones of the project open now.
     */
    syncDatabaseNavigation(navEl) {
        const drawn = Array.from(navEl.querySelectorAll('.database-nav-item'), item => item.dataset.type);
        if (drawn.join() !== this.databaseNavigationPages().join()) this.setupDatabaseNavigation();
    }

    /**
     * Setup the database navigation sidebar
     */
    setupDatabaseNavigation() {
        const navEl = document.getElementById('database-navigation');
        if (!navEl) return;

        const activeType = navEl.querySelector('.database-nav-item.active')?.dataset.type;
        navEl.innerHTML = '';

        const pages = this.databaseNavigationPages();
        // The sidebar in sections; the editor's Database menu lists the same sections (index.html).
        for (const section of DatabaseEditorUI.NAV_SECTIONS) {
            const heading = document.createElement('div');
            heading.className = 'database-nav-section';
            heading.setAttribute('role', 'presentation');
            heading.setAttribute('data-rr-i18n-skip', '1');
            const title = section.name;
            heading.dataset.name = title;
            heading.textContent = this._tt(title);
            navEl.appendChild(heading);
            for (const category of section.pages) {
                if (!pages.includes(category.type)) continue;
                const item = document.createElement('div');
                item.className = 'database-nav-item';
                if (category.type === activeType) item.classList.add('active');
                item.textContent = this._dbTitle(category.type, category.name);
                item.dataset.type = category.type;
                item.dataset.fallbackName = category.name;

                item.addEventListener('click', () => {
                    this.openDatabase(category.type);
                });

                navEl.appendChild(item);
            }
        }

        navEl.setAttribute('role', 'tablist');
        navEl.setAttribute('aria-orientation', 'vertical');
        window.RRKeyboardNavigation?.roving(navEl, {
            orientation: 'vertical',
            items: () => navEl.querySelectorAll('.database-nav-item'),
            isSelected: item => item.classList.contains('active'),
            select: item => {
                if (!item.classList.contains('active')) this.openDatabase(item.dataset.type);
            }
        });
    }

    /**
     * Show detail view for a specific database entry
     */
    showDatabaseDetail(entry, type, { reuse = false } = {}) {
        if (this._databaseSaveInFlight || !entry) return;
        if (reuse && this._renderedDetail?.entry === entry && this._renderedDetail.type === type
            && this._renderedDetail.dataGeneration === this.databaseManager.dataGeneration) return;
        this.cleanupDatabaseDetail();
        const detailEl = document.getElementById('database-detail');
        detailEl.innerHTML = '';

        // Delegate to modular editors
        if (type === 'actors') {
            this.actorEditor.showActorDetail(detailEl, entry);
        } else if (type === 'classes') {
            this.classEditor.showClassDetail(detailEl, entry);
        } else if (type === 'skills') {
            this.skillEditor.showSkillDetail(detailEl, entry);
        } else if (type === 'items') {
            this.itemEditor.showItemDetail(detailEl, entry);
        } else if (type === 'weapons') {
            this.weaponEditor.showWeaponDetail(detailEl, entry);
        } else if (type === 'armors') {
            this.armorEditor.showArmorDetail(detailEl, entry);
        } else if (type === 'enemies') {
            this.enemyEditor.showEnemyDetail(detailEl, entry);
        } else if (type === 'troops') {
            this.troopEditor.showTroopDetail(detailEl, entry);
        } else if (type === 'states') {
            this.stateEditor.showStateDetail(detailEl, entry);
        } else if (type === 'tilesets') {
            this.tilesetEditor.showTilesetEditorDetail(detailEl, entry);
        } else if (type === 'animations') {
            this.animationEditor.showAnimationDetail(detailEl, entry);
        } else if (type === 'commonEvents') {
            this.commonEventEditor.showCommonEventDetail(detailEl, entry);
        } else if (type === 'userInterfaces') {
            this.userInterfaceEditor.showUserInterfaceDetail(detailEl, entry);
        } else if (type === 'actionSequences' && this.actionSequenceEditor) {
            this.actionSequenceEditor.show(detailEl, entry);
        } else if (type === 'quests' && this.questEditor) {
            this.questEditor.showQuestDetail(detailEl, entry);
        } else if (type === 'vehicles' && this.vehicleEditor) {
            if (entry.stockVehicle) this.vehicleEditor.showStock(detailEl, entry.stockVehicle);
            else this.vehicleEditor.show(detailEl, entry);
        } else if (type === 'structures' && this.structureEditor) {
            this.structureEditor.showStructureDetail(detailEl, entry);
        } else if (type === 'musicSequences' && this.musicSequenceEditor) {
            this.musicSequenceEditor.show(detailEl, entry);
        } else {
            // Generic display for other types
            this.showGenericDetail(detailEl, entry, type);
        }
        // The Action Sequences card opens by its own record (open when one is assigned) on a page where the
        // user never folded it: what it was on the last page shown is not carried over.
        if (this.battlePresentationEditor) this.battlePresentationEditor.assignmentOpen = undefined;
        if (['skills','items','weapons','actors','enemies','classes'].includes(type)) this.battlePresentationEditor?.assignment(detailEl, type, entry);
        if (['actors','enemies'].includes(type)) this.battlePresentationEditor?.battlerGraphic(detailEl, type, entry);
        if(type==='states')this.battlePresentationEditor?.stateGraphic(detailEl,entry);
        // Text-code menus and reference panels on the fields that carry
        // `data-rr-textcodes` (descriptions, skill and state messages).
        if (window.RRDatabaseTextCodes && detailEl.querySelector('[data-rr-textcodes]')) {
            if (this._textCodeDetach) this._textCodeDetach();
            this._textCodeDetach = window.RRDatabaseTextCodes.decorate(detailEl, {
                projectPath: () => (this.currentProject && this.currentProject.path) || '',
                databaseManager: this.databaseManager,
                projectController: { getCurrentProject: () => this.currentProject }
            });
        }
        this.wireLiveDatabaseNameSync(detailEl, entry, type);
        this.rememberDatabaseSelection(type, entry.id);
        // Before the label pass: a section is named by the English source of
        // its title, which the pass no longer tells once it has read the title.
        this.refreshDatabaseSections();
        if (window.I18n) window.I18n.applyText(detailEl);
        this._renderedDetail = { entry, type, dataGeneration: this.databaseManager.dataGeneration };
    }

    get listIconTypes() {
        return ['skills', 'items', 'weapons', 'armors', 'states', 'actors', 'enemies', 'quests'];
    }

    /**
     * Paint an entry's mini icon into a .database-list-icon span:
     * IconSet cell for icon-bearing entries, face crop for actors.
     */
    applyListIcon(span, entry, type) {
        const request = {};
        span._listIconRequest = request;
        const project = this.currentProject;
        span.style.backgroundImage = 'none';
        span.style.imageRendering = '';
        span.classList.remove('has-icon');
        // Works on desktop NW.js and in the browser editor: the browser
        // host shims require('fs'/'path') over the virtual project. CSS
        // background-image is NOT rewritten by the host's file:// bridge
        // (only src/fetch/XHR are), so URLs are resolved explicitly here.
        const isWeb = !!window.RPGReactorHost;
        if ((typeof nw === 'undefined' && !isWeb) || !this.currentProject) return;
        const path = require('path');
        // Backslashes must become slashes BEFORE encoding: encodeURI turns
        // them into %5C, which Chromium cannot read as a path separator, and
        // file:///E:/%5CGame%20Dev%5C... is ERR_INVALID_URL on every Windows
        // machine (the actor list showed no face icons there at all).
        const imageUrl = p => window.RPGReactorAssetUrl
            ? window.RPGReactorAssetUrl(p)
            : RRAssetFiles.toUrl(p);
        const SIZE = 20;
        if (type === 'actors') {
            if (!entry.faceName) return;
            const facePath = path.join(this.currentProject.path, 'img', 'faces', entry.faceName + '.png');
            const idx = entry.faceIndex || 0;
            const url = imageUrl(facePath);
            const img = new Image();
            img.onload = () => {
                const sheet = RRFaceSheet.metrics(img);
                if (!RRFaceSheet.sourceRect(idx, img)) return;
                span.style.backgroundImage = `url("${url}")`;
                span.style.backgroundSize = `${sheet.columns * SIZE}px ${sheet.rows * SIZE}px`;
                span.style.backgroundPosition = `-${(idx % sheet.columns) * SIZE}px -${Math.floor(idx / sheet.columns) * SIZE}px`;
                span.classList.add('has-icon');
            };
            // Without this a missing or unreadable face leaves a permanently
            // blank ringed box and logs nothing - indistinguishable from the
            // URL bug this function just had.
            img.onerror = () => {
                span.style.backgroundImage = 'none';
                span.classList.remove('has-icon');
                console.warn(`Database list icon: could not load face ${facePath}`);
            };
            img.src = url;
            return;
        }
        if (type === 'enemies') {
            const spec = window.RRDatabase3DBindings?.get(project.path, 'enemies', entry.id);
            if (spec) {
                Promise.resolve(window.RRDatabase3DBindings.modelThumbnail(this.reactor3dEditor, spec)).then(url => {
                    if (!url || !span.isConnected || span._listIconRequest !== request || this.currentProject !== project) return;
                    // Its picture for Battle Setup made ready too, in a quiet moment (RRBattleSetup.warm).
                    window.RRBattleSetup?.warm?.({ record: 'enemy', id: entry.id });
                    span.style.backgroundImage = `url("${url}")`;
                    span.style.backgroundSize = 'contain';
                    span.style.backgroundPosition = 'center';
                    span.style.imageRendering = 'auto';
                    span.classList.add('has-icon');
                }).catch(error => console.warn('Enemy model list preview:', error));
                return;
            }
            if (!entry.battlerName) return;
            const fs = require('fs');
            let battlerDir = null;
            for (const dir of ['enemies', 'sv_enemies', 'characters']) {
                const battlerCandidate = path.join(this.currentProject.path, 'img', dir, entry.battlerName + '.png');
                if (fs.existsSync(battlerCandidate)
                    || (typeof window !== 'undefined' && window.RREncryptedAssets?.assetExists(battlerCandidate))) {
                    battlerDir = dir;
                    break;
                }
            }
            if (!battlerDir) return;
            span.style.imageRendering = 'auto';
            const battlerPath = path.join(this.currentProject.path, 'img', battlerDir, entry.battlerName + '.png');
            const url = `url("${imageUrl(battlerPath)}")`;
            if (battlerDir === 'characters') {
                // Charset-style battler: crop the front-facing idle frame
                const isSingle = RRAssetFiles.isBigCharacter(entry.battlerName);
                const img = new Image();
                img.onload = () => {
                    const cols = isSingle ? 3 : 12;
                    const rows = isSingle ? 4 : 8;
                    const fw = img.width / cols;
                    const fh = img.height / rows;
                    const scale = SIZE / Math.max(fw, fh);
                    span.style.backgroundImage = url;
                    span.style.backgroundSize = `${img.width * scale}px ${img.height * scale}px`;
                    span.style.backgroundPosition =
                        `${-(1 * fw * scale) + (SIZE - fw * scale) / 2}px ${(SIZE - fh * scale) / 2}px`;
                    span.classList.add('has-icon');
                };
                img.onerror = () => {
                    span.style.backgroundImage = 'none';
                    span.style.imageRendering = '';
                    span.classList.remove('has-icon');
                    console.warn(`Database list icon: could not load battler ${battlerPath}`);
                };
                img.src = imageUrl(battlerPath);
            } else {
                // Singular battler image: shrink the whole thing into the cell
                span.style.backgroundImage = url;
                span.style.backgroundSize = 'contain';
                span.style.backgroundPosition = 'center';
                span.classList.add('has-icon');
            }
            return;
        }
        const idx = entry.iconIndex || 0;
        if (idx <= 0) return;
        const iconSetPath = path.join(this.currentProject.path, 'img', 'system', 'IconSet.png');
        span.style.backgroundImage = `url("${imageUrl(iconSetPath)}")`;
        span.style.backgroundSize = `${16 * SIZE}px auto`;
        span.style.backgroundPosition = `-${(idx % 16) * SIZE}px -${Math.floor(idx / 16) * SIZE}px`;
        span.classList.add('has-icon');
    }

    refreshListIcon(entry, type) {
        const listEl = document.getElementById('database-list');
        const item = Number.isInteger(entry?.id) ? listEl?.querySelector(`.database-list-item[data-entry-id="${entry.id}"]`) : null;
        const iconSpan = item?.querySelector('.database-list-icon');
        if (iconSpan) this.applyListIcon(iconSpan, entry, type);
    }

    wireLiveDatabaseNameSync(detailEl, entry, type) {
        const nameField = detailEl.querySelector('[data-field="name"]');
        if (!nameField || !entry) return;

        const syncName = () => {
            entry.name = nameField.value || '';
            this.refreshDatabaseListLabel(entry, type);
        };

        nameField.addEventListener('input', syncName);
        nameField.addEventListener('change', syncName);

        const names = this.editorNamesModule();
        const nameRow = nameField.closest('.db-row-cols');
        if (!names?.SECTIONS.includes(type) || !nameRow) return;

        const column = document.createElement('span');
        column.className = 'db-col rr-editor-name-column';
        const label = document.createElement('label');
        label.textContent = this._t('db.editorName');
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'database-field-value rr-editor-name-input';
        input.dataset.rrEditorName = type;
        input.value = this.getEditorName(type, entry.id);
        const syncEditorName = () => {
            this.setEditorName(type, entry.id, input.value);
            this.refreshDatabaseListLabel(entry, type);
        };
        input.addEventListener('input', syncEditorName);
        input.addEventListener('change', syncEditorName);
        column.append(label, input);
        nameRow.appendChild(column);
    }

    /**
     * Get default entry templates for each database type
     */
    getDefaultTemplates() {
        return {
            actors: { name: 'New Actor', nickname: '', classId: 1, initialLevel: 1, maxLevel: 99, profile: '', characterName: '', characterIndex: 0, faceName: '', faceIndex: 0, battlerName: '', equips: [0,0,0,0,0], traits: [], note: '' },
            classes: { name: 'New Class', expParams: [30,20,30,30], params: Array.from({ length: 8 }, () => [1, 1]), learnings: [], traits: [], note: '' },
            // requiredWtypeId1/2 are compared with === 0, so leaving them off
            // makes Game_Actor.isSkillWtypeOk reject the skill outright.
            skills: { name: 'New Skill', iconIndex: 0, description: '', stypeId: 1, scope: 1, occasion: 1, mpCost: 0, tpCost: 0, tpGain: 0, hitType: 0, animationId: 0, speed: 0, successRate: 100, repeats: 1, requiredWtypeId1: 0, requiredWtypeId2: 0, messageType: 1, message1: '', message2: '', damage: { type: 0, elementId: -1, formula: '0', variance: 20, critical: false }, effects: [], note: '' },
            // tpGain feeds Math.floor(item.tpGain * tcr); undefined turns the
            // user's TP into NaN for the rest of the battle.
            items: { name: 'New Item', iconIndex: 0, description: '', itypeId: 1, price: 0, consumable: true, scope: 0, occasion: 0, speed: 0, successRate: 100, repeats: 1, tpGain: 0, hitType: 0, animationId: 0, damage: { type: 0, elementId: -1, formula: '0', variance: 20, critical: false }, effects: [], note: '' },
            // etypeId is what equipSlots() matches against, so a weapon without
            // one never appears in the equip list and changeEquip refuses it.
            weapons: { name: 'New Weapon', iconIndex: 0, description: '', wtypeId: 1, etypeId: 1, price: 0, params: [0,0,0,0,0,0,0,0], traits: [], animationId: 0, note: '' },
            armors: { name: 'New Armor', iconIndex: 0, description: '', atypeId: 1, etypeId: 2, price: 0, params: [0,0,0,0,0,0,0,0], traits: [], note: '' },
            enemies: { name: 'New Enemy', battlerName: '', battlerHue: 0, params: [100,0,10,10,10,10,10,10], exp: 0, gold: 0, dropItems: [{kind:0,dataId:1,denominator:1},{kind:0,dataId:1,denominator:1},{kind:0,dataId:1,denominator:1}], actions: [{skillId:1,conditionType:0,conditionParam1:0,conditionParam2:0,rating:5}], traits: [], note: '' },
            troops: { name: 'New Troop', members: [], pages: [], note: '' },
            // motion and overlay index the battler's state pose and overlay
            // sheet; without them stateMotionIndex/stateOverlayIndex hand the
            // sprites undefined and the state shows nothing at all.
            states: { name: 'New State', description: '', iconIndex: 0, restriction: 0, priority: 50, motion: 0, overlay: 0, removeAtBattleEnd: false, removeByRestriction: false, autoRemovalTiming: 0, minTurns: 1, maxTurns: 1, removeByDamage: false, chanceByDamage: 100, removeByWalking: false, stepsToRemove: 100, traits: [], note: '', messageType: 1, message1: '', message2: '', message3: '', message4: '' },
            // displayType drives Spriteset_Base.isAnimationForEach, which tests
            // it with a strict === 0. The Type control can convert this record
            // into an immediately editable stock MV sprite animation.
            animations: { name: 'New Animation', flashTimings: [], soundTimings: [], effectName: '', displayType: 0, offsetX: 0, offsetY: 0, rotation: { x: 0, y: 0, z: 0 }, scale: 100, speed: 100 },
            // Every tile starts with the flag RPG Maker gives its sheet (utils/TilesetSheets.js): tile 0, the
            // empty tile on every unpainted upper layer, is a star, as an O checkPassage would stop at it and
            // every wall on the map would be walkable; A1 water stops walkers.
            // Area type (mode 1), as a new tileset made in RPG Maker and the first one of a new project: World
            // type (0) makes a battle take its battleback from the terrain. The Mode choice on the page changes
            // it. (No apostrophes or brackets beyond these: tests cut this object out by counting them.)
            tilesets: { name: 'New Tileset', mode: 1, tilesetNames: ['', '', '', '', '', '', '', '', ''], flags: typeof RRTilesetSheets !== 'undefined' ? RRTilesetSheets.defaultFlags() : Object.assign(new Array(8192).fill(0), { 0: 0x10 }), note: '' },
            commonEvents: { name: 'New Common Event', trigger: 0, switchId: 1, list: [{code:0,indent:0,parameters:[]}] },
            // Reactor section; the runtime (reactor_ui.js) fills in any field an
            // older record lacks, so this is the whole shape.
            userInterfaces: { name: 'New Interface', mode: 'scene', background: 'blur', visible: { type: 'always' }, cancel: { type: 'close' }, firstFocus: 0, coordinateSpace: 'screen', nodes: [], note: '' },
            actionSequences: typeof ReactorBattleData !== 'undefined' ? ReactorBattleData.template() : {version:1,name:'New Sequence',steps:[]},
            vehicles: { name: 'New Vehicle', kind: 'motorcycle', model: { name: '', size: 3.5 } },
            // Reactor quests: reactor_quests.js reads this shape as it is.
            quests: { name: 'New Quest', key: '', category: '', iconIndex: 0, difficulty: '', from: '', location: '', description: '', objectives: [], rewards: [], subtext: '', quotes: '', activation: { type: 'command', switchId: 0, variableId: 0, operator: '>=', value: 0 }, completion: { type: 'command', switchId: 0 }, note: '' },
            // Stored on System.json; reactor_managers.js reads this shape as it is.
            musicSequences: { name: 'New Sequence', sequence: { enabled: true, entries: [] } },
            // A building plan, one file under 3d/Structures; the file is named on save.
            structures: { name: 'New Plan', file: '', plan: typeof DatabaseStructureEditor !== 'undefined' ? DatabaseStructureEditor.newPlan('New Plan') : null },
        };
    }

    getDatabaseMaximum(type) {
        const managerMaximum = this.databaseManager?.getMaximumEntries?.(type);
        if (managerMaximum) return managerMaximum;
        return globalThis.RR_LIMITS?.DATABASE_ENTRIES?.[type] || {
            actors: 9999, classes: 9999, skills: 9999, items: 9999,
            weapons: 9999, armors: 9999, enemies: 9999, troops: 9999,
            states: 9999, animations: 5000, tilesets: 1000, commonEvents: 9999,
            userInterfaces: 9999, quests: 9999, vehicles: 9999, structures: 9999, musicSequences: 9999, actionSequences: 9999, elements: 512, skillTypes: 128, weaponTypes: 256,
            armorTypes: 256, equipTypes: 128
        }[type] || 0;
    }

    /**
     * Add a new database entry with appropriate default template
     */
    addDatabaseEntry(type) {
        const template = this.getDefaultTemplates()[type];
        if (!template) return null;
        return this.databaseManager.addEntry(type, { ...template });
    }

    clearDatabaseEntry(type, id) {
        if (type === 'vehicles' && id < 1) return;
        const entries = this.databaseManager?.data?.[type];
        if (!entries || !Number.isInteger(id) || id <= 0 || id >= entries.length) return null;
        const blank = this.createBlankDatabaseEntry(type, id);
        if (!blank) return null;
        if (type === 'actionSequences') {
            const refs = typeof ReactorBattleData !== 'undefined' ? ReactorBattleData.references(this.databaseManager.data.battlePresentation, id,this.databaseManager.data.actionSequences) : [];
            if (refs.length) {
                const text = 'This sequence is assigned to {refs}. Change those assignments before deleting it.', values = { refs: refs.map(r => r.kind + ' #' + r.id).join(', ') };
                RRDialog.alert(typeof window !== 'undefined' && window.I18n?.formatText ? window.I18n.formatText(text, values) : text.replace('{refs}', values.refs),
                    { title: this._t('common.delete'), kind: 'warning' });
                return null;
            }
            entries[id] = null;
        } else {entries[id] = blank;const section=this.databaseManager.data.battlePresentation?.[type];if(section)delete section[id];}
        if (type === 'tilesets') this.setTileset3DClasses(id, null);
        // A cleared record keeps no 3D model.
        if (DatabaseEditorUI.MODEL_BINDING_TYPES.includes(type)) this.writeModelBinding(type, id, null);
        // A cleared interface no longer replaces the stock scene System assigned it to.
        if (type === 'userInterfaces') {
            const assigned = this.interfaceAssignments();
            for (const field of Object.keys(assigned)) if (Number(assigned[field]) === id) this.databaseManager.data.system[field] = 0;
        }
        this.setEditorName(type, id, '');
        this.databaseManager?.setEntryFolder?.(type, id, '');
        this._markDatabaseMutation();
        return blank;
    }

    /**
     * A copy of everything the 3D sidecar holds for one tileset, or null when it holds nothing: its per-tile
     * classes, stand-ins, declared objects and materials (`{ rr3d: 1, tilesets, standIns, objects, materials }`).
     * Copy, paste, duplicate and clear carried the classes alone, so a duplicate lost its objects and roofs
     * and a cleared number kept them for whatever was built there next.
     */
    tileset3DClasses(id) {
        const store = this.databaseManager?.data?.tileset3d, out = { rr3d: 1 };
        let any = false;
        for (const section of DatabaseEditorUI.TILESET_3D_SECTIONS) {
            const held = store?.[section]?.[String(id)];
            if (held && typeof held === 'object') { out[section] = JSON.parse(JSON.stringify(held)); any = true; }
        }
        return any ? out : null;
    }

    /** Give a tileset this 3D data (as `tileset3DClasses` copies it; a bare `{ tileId: class }` from an older copy too); null takes away whatever it had. */
    setTileset3DClasses(id, held) {
        const store = this.databaseManager?.data?.tileset3d || (held && this.databaseManager?.getTileset3D?.());
        if (!store || typeof store !== 'object') return;
        const bundle = held && held.rr3d === 1 ? held : held ? { tilesets: held } : {};
        for (const section of DatabaseEditorUI.TILESET_3D_SECTIONS) {
            const value = bundle[section];
            const filled = value && typeof value === 'object' && (Array.isArray(value) ? value.length : Object.keys(value).length);
            if (filled) {
                if (!store[section] || typeof store[section] !== 'object') store[section] = {};
                store[section][String(id)] = JSON.parse(JSON.stringify(value));
            } else if (store[section] && typeof store[section] === 'object') {
                delete store[section][String(id)];
            }
        }
    }

    /** The parts of the 3D sidecar that are kept by tileset number. */
    static get TILESET_3D_SECTIONS() { return ['tilesets', 'standIns', 'objects', 'materials']; }

    /** System's scene assignments to User Interfaces records ({ reactorMenuInterfaceId: 3, ... }). */
    interfaceAssignments() {
        const system = this.databaseManager?.data?.system, out = {};
        if (system) for (const field of Object.keys(system)) if (/^reactor[A-Za-z]+InterfaceId$/.test(field)) out[field] = system[field];
        return out;
    }

    createBlankDatabaseEntry(type, id) {
        const template = this.getDefaultTemplates()[type];
        if (!template) return null;
        const blank = { ...JSON.parse(JSON.stringify(template)), id, name: '' };
        // A new class starts with the standard slots, whatever types the project has added since.
        if (type === 'classes' && typeof RREquipSlots !== 'undefined') blank.rrEquipSlots = RREquipSlots.standard(this.databaseManager.getSystem());
        return blank;
    }

    restoreNullDatabaseEntries(type) {
        if (type === 'actionSequences') return 0;
        const entries = this.databaseManager?.data?.[type];
        if (!entries) return 0;
        let restored = 0;
        const filled = [];
        for (let id = 1; id < entries.length; id++) {
            if (entries[id] !== null) continue;
            const blank = this.createBlankDatabaseEntry(type, id);
            if (!blank) break;
            entries[id] = blank;
            filled.push(id);
            restored++;
        }
        if (restored > 0) {
            this._markDatabaseMutation();
            this._adoptRepairedEntries(type, filled);
        }
        return restored;
    }

    /**
     * The repair above runs when a page is first opened, which is after the copy for Cancel
     * was taken: without this, Cancel asked to discard changes nobody made. The copy takes the
     * repaired slots, and only those: a slot that is not an empty gap in the copy (the author
     * changed the list since, or the copy was retaken) is left as the copy has it, so the
     * author's own edits, before or after, still read as changes.
     */
    _adoptRepairedEntries(type, ids) {
        if (!this._dataSnapshot || !ids.length) return;
        try {
            const snapshot = JSON.parse(this._dataSnapshot);
            const list = snapshot[type], entries = this.databaseManager.data[type];
            if (!Array.isArray(list)) return;
            let changed = false;
            for (const id of ids) {
                if (id >= list.length || list[id] !== null) continue;
                list[id] = JSON.parse(JSON.stringify(entries[id]));
                changed = true;
            }
            if (changed) this._dataSnapshot = JSON.stringify(snapshot);
        } catch (error) {
            console.warn('Database baseline was not updated:', error);
        }
    }

    /**
     * Show generic detail for database types without specialized editors
     */
    showGenericDetail(container, entry, type) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const wrapper = document.createElement('div');
        wrapper.style.padding = '16px';

        const heading = document.createElement('h3');
        heading.textContent = entry.name || tt('Entry') + ' #' + entry.id;
        const data = document.createElement('pre');
        data.style.cssText = 'background: var(--color-bg-surface); padding: 16px; border-radius: 4px; overflow: auto; max-height: 600px;';
        data.textContent = JSON.stringify(entry, null, 2);
        wrapper.append(heading, data);

        container.appendChild(wrapper);
    }

    addDatabasePreview(container, entry, type) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const preview = document.createElement('div');
        preview.className = 'database-preview';

        if (type === 'actors') {
            // Create container for character, face, and SV battler
            const graphicsContainer = document.createElement('div');
            graphicsContainer.className = 'graphics-grid';
            const loadSlotImage = (container, image, url, slot) => {
                let loaded = false;
                container._load2d = () => {
                    if (!loaded) { loaded = true; image.src = url; }
                };
                if (!window.RRDatabase3DBindings?.get(this.currentProject.path, 'actors', entry.id, slot)) {
                    container._load2d();
                }
            };


            // The file each 2D preview comes from, under the preview; the
            // 3D slot decoration shows the model name in the same place. The
            // index is the stored one, as the picker and the event list number it.
            const sourceTag = (name, index) => {
                const tag = document.createElement('div');
                tag.className = 'graphic-preview-name';
                tag.setAttribute('data-rr-i18n-skip', '1');
                tag.textContent = name ? (index === undefined ? name : `${name} (${index})`) : '';
                tag.title = tag.textContent;
                return tag;
            };

            // Character sprite section
            const characterBox = document.createElement('div');
            characterBox.className = 'graphic-preview-box';

            const charLabel = document.createElement('div');
            charLabel.textContent = tt('Character Sprite');
            charLabel.className = 'graphic-preview-label';
            characterBox.appendChild(charLabel);

            const charCanvasContainer = document.createElement('div');
            charCanvasContainer.className = 'graphic-canvas-container';
            charCanvasContainer.style.height = '176px';
            charCanvasContainer.style.boxSizing = 'border-box';

            if (entry.characterName) {
                // Show animated character sprite (same size as face for consistency)
                const canvas = document.createElement('canvas');
                canvas.width = 144;
                canvas.height = 144;
                canvas.className = 'sprite-preview';
                charCanvasContainer.appendChild(canvas);

                const ctx = canvas.getContext('2d');
                const img = new Image();

                const path = require('path');
                // Add .png extension if not already present (RPG Maker stores names without extension)
                const filename = entry.characterName.endsWith('.png') ? entry.characterName : entry.characterName + '.png';
                const imgPath = RRAssetFiles.toUrl(path.join(this.currentProject.path, 'img', 'characters', filename));

                console.debug('Loading character sprite:', imgPath);

                img.onload = () => {
                // Check if this is a big character ($ or !$ prefix)
                const isBigCharacter = RRAssetFiles.isBigCharacter(entry.characterName);

                let characterWidth, characterHeight, col, row;

                if (isBigCharacter) {
                    // Big characters are single character per file (3 frames x 4 directions)
                    characterWidth = img.width / 3;
                    characterHeight = img.height / 4;
                    col = 0;
                    row = 0;
                } else {
                    // Normal sprites are 3 columns x 4 rows (8 characters per file)
                    characterWidth = img.width / 12; // 3 frames * 4 columns
                    characterHeight = img.height / 8; // 4 directions * 2 rows

                    // Get the specific character based on characterIndex (0-7)
                    const charCol = entry.characterIndex % 4;
                    const charRow = Math.floor(entry.characterIndex / 4);

                    col = charCol;
                    row = charRow;
                }

                // Pre-cache frames to offscreen canvases for smooth animation
                const frameIndices = [1, 0, 1, 2];
                const cachedFrames = [];

                // Pre-render all frames
                frameIndices.forEach(frameNum => {
                    const offscreenCanvas = document.createElement('canvas');
                    offscreenCanvas.width = canvas.width;
                    offscreenCanvas.height = canvas.height;
                    const offscreenCtx = offscreenCanvas.getContext('2d');

                    let frameX, frameY, frameWidth, frameHeight;

                    if (isBigCharacter) {
                        frameWidth = characterWidth;
                        frameHeight = characterHeight;
                        frameX = frameNum * characterWidth;
                        frameY = 0;
                    } else {
                        frameWidth = characterWidth;
                        frameHeight = characterHeight;
                        frameX = (col * 3 + frameNum) * characterWidth;
                        frameY = (row * 4) * characterHeight;
                    }

                    offscreenCtx.drawImage(
                        img,
                        frameX, frameY,
                        frameWidth, frameHeight,
                        0, 0,
                        offscreenCanvas.width, offscreenCanvas.height
                    );

                    cachedFrames.push(offscreenCanvas);
                });

                // Simple animation using cached frames
                let currentFrame = 0;

                const animate = () => {
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(cachedFrames[currentFrame], 0, 0);
                    currentFrame = (currentFrame + 1) % cachedFrames.length;
                };

                // Self-stop when the detail view is rebuilt — the untracked
                // interval otherwise ticks forever, pinning the cached frame
                // canvases for every actor ever viewed.
                const walkInterval = setInterval(() => {
                    if (!canvas.isConnected) {
                        clearInterval(walkInterval);
                        return;
                    }
                    // A folded card shows nothing: the walk waits for it to open.
                    if (canvas.closest('.database-section.is-collapsed')) return;
                    if (document.hidden || window.reactor?.playtestManager?.ownsGpu?.()) return;
                    animate();
                }, 125);
                animate();
            };
            img.onerror = (e) => {
                console.error('Failed to load character sprite:', imgPath, e);
                canvas.remove();
                const errorMsg = document.createElement('span');
                errorMsg.style.color = 'var(--color-text-muted)';
                errorMsg.style.fontSize = '11px';
                errorMsg.textContent = tt('Image not found');
                charCanvasContainer.appendChild(errorMsg);
            };
            loadSlotImage(charCanvasContainer, img, imgPath, 'character');
            } else {
                const noImageMsg = document.createElement('span');
                noImageMsg.style.color = 'var(--color-text-muted)';
                noImageMsg.style.fontSize = '11px';
                noImageMsg.textContent = tt('No image set');
                charCanvasContainer.appendChild(noImageMsg);
            }

            characterBox.appendChild(charCanvasContainer);
            characterBox.appendChild(sourceTag(entry.characterName, entry.characterIndex || 0));

            // Add change character button
            const charButton = document.createElement('button');
            charButton.textContent = tt('Change Sprite');
            charButton.className = 'graphic-selector-button';
            charButton.onclick = () => this.selectCharacterImage(entry);
            characterBox.appendChild(charButton);

            graphicsContainer.appendChild(characterBox);

            // Face graphic section
            const faceBox = document.createElement('div');
            faceBox.className = 'graphic-preview-box';

            const faceLabel = document.createElement('div');
            faceLabel.textContent = tt('Face Graphic');
            faceLabel.className = 'graphic-preview-label';
            faceBox.appendChild(faceLabel);

            const faceCanvasContainer = document.createElement('div');
            faceCanvasContainer.className = 'graphic-canvas-container';
            faceCanvasContainer.style.height = '176px';
            faceCanvasContainer.style.boxSizing = 'border-box';

            if (entry.faceName) {
                const faceCanvas = document.createElement('canvas');
                faceCanvas.width = 144;
                faceCanvas.height = 144;
                faceCanvas.className = 'sprite-preview';
                faceCanvasContainer.appendChild(faceCanvas);

                const faceCtx = faceCanvas.getContext('2d');
                faceCtx.imageSmoothingEnabled = false;
                const faceImg = new Image();

                const path = require('path');
                const faceImgPath = RRAssetFiles.toUrl(path.join(this.currentProject.path, 'img', 'faces', entry.faceName + '.png'));

                console.debug('Loading face graphic:', faceImgPath);

                faceImg.onload = () => {
                    const source = RRFaceSheet.sourceRect(entry.faceIndex || 0, faceImg);
                    if (!source) return;
                    faceCtx.drawImage(
                        faceImg,
                        source.x, source.y,
                        source.width, source.height,
                        0, 0,
                        faceCanvas.width, faceCanvas.height
                    );
                };
                faceImg.onerror = (e) => {
                    console.error('Failed to load face graphic:', faceImgPath, e);
                    faceCanvas.remove();
                    const errorMsg = document.createElement('span');
                    errorMsg.style.color = 'var(--color-text-muted)';
                    errorMsg.style.fontSize = '11px';
                    errorMsg.textContent = tt('Image not found');
                    faceCanvasContainer.appendChild(errorMsg);
                };
                loadSlotImage(faceCanvasContainer, faceImg, faceImgPath, 'face');
            } else {
                const noFaceMsg = document.createElement('span');
                noFaceMsg.style.color = 'var(--color-text-muted)';
                noFaceMsg.style.fontSize = '11px';
                noFaceMsg.textContent = tt('No image set');
                faceCanvasContainer.appendChild(noFaceMsg);
            }

            faceBox.appendChild(faceCanvasContainer);
            faceBox.appendChild(sourceTag(entry.faceName, entry.faceIndex || 0));

            // Add change face button
            const faceButton = document.createElement('button');
            faceButton.textContent = tt('Change Face');
            faceButton.className = 'graphic-selector-button';
            faceButton.onclick = () => this.selectFaceImage(entry);
            faceBox.appendChild(faceButton);

            graphicsContainer.appendChild(faceBox);

            // SV Battler section
            const svBox = document.createElement('div');
            svBox.className = 'graphic-preview-box';

            const svLabel = document.createElement('div');
            // Titled for what the slot is, not for which kind of graphic it
            // holds: the Graphic Type dropdown beneath says SV sheet, character
            // set, static image or 3D model.
            svLabel.textContent = tt('Battler');
            svLabel.className = 'graphic-preview-label';
            svBox.appendChild(svLabel);

            const svCanvasContainer = document.createElement('div');
            svCanvasContainer.className = 'graphic-canvas-container';
            svCanvasContainer.style.height = '176px';
            svCanvasContainer.style.boxSizing = 'border-box';

            if (entry.battlerName) {
                // Show SV battler sprite (same size as face for consistency)
                const svCanvas = document.createElement('canvas');
                svCanvas.width = 144;
                svCanvas.height = 144;
                svCanvas.className = 'sprite-preview';
                svCanvasContainer.appendChild(svCanvas);

                const svCtx = svCanvas.getContext('2d');
                const svImg = new Image();

                const path = require('path');
                const svImgPath = RRAssetFiles.toUrl(path.join(this.currentProject.path, 'img', 'sv_actors', entry.battlerName + '.png'));

                console.debug('Loading SV battler:', svImgPath);

                svImg.onload = () => {
                    // SV battlers are 9 frames (3x3) x 6 motions, each frame is typically 64x64
                    const frameWidth = svImg.width / 9;
                    const frameHeight = svImg.height / 6;

                    // Draw the idle stance (first frame of first motion)
                    svCtx.drawImage(
                        svImg,
                        0, 0,
                        frameWidth, frameHeight,
                        0, 0,
                        svCanvas.width, svCanvas.height
                    );
                };
                svImg.onerror = (e) => {
                    console.error('Failed to load SV battler:', svImgPath, e);
                    svCanvas.remove();
                    const errorMsg = document.createElement('span');
                    errorMsg.style.color = 'var(--color-text-muted)';
                    errorMsg.style.fontSize = '11px';
                    errorMsg.textContent = tt('Image not found');
                    svCanvasContainer.appendChild(errorMsg);
                };
                loadSlotImage(svCanvasContainer, svImg, svImgPath, 'battler');
            } else {
                const noSvMsg = document.createElement('span');
                noSvMsg.style.color = 'var(--color-text-muted)';
                noSvMsg.style.fontSize = '11px';
                noSvMsg.textContent = tt('No image set');
                svCanvasContainer.appendChild(noSvMsg);
            }

            svBox.appendChild(svCanvasContainer);
            svBox.appendChild(sourceTag(entry.battlerName));

            // Add change SV battler button
            const svButton = document.createElement('button');
            svButton.textContent = tt('Change Battler');
            svButton.className = 'graphic-selector-button';
            svButton.onclick = () => this.selectSVBattlerImage(entry);
            svBox.appendChild(svButton);

            graphicsContainer.appendChild(svBox);
            preview.appendChild(graphicsContainer);

        } else if ((type === 'items' || type === 'weapons' || type === 'armors' || type === 'skills' || type === 'states') && entry.iconIndex !== undefined) {
            // Show item icon with click handler
            const iconWrapper = document.createElement('div');
            iconWrapper.style.cssText = `
                display: inline-block;
                cursor: pointer;
                padding: 4px;
                border-radius: 4px;
                transition: background-color 0.2s;
                position: relative;
            `;
            iconWrapper.title = tt('Click to change icon');

            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            canvas.className = 'icon-preview';
            iconWrapper.appendChild(canvas);

            // Add hover indicator overlay
            const hoverIndicator = document.createElement('div');
            hoverIndicator.style.cssText = `
                position: absolute;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                background: rgba(0, 0, 0, 0.75);
                border-radius: 4px;
                display: none;
                align-items: center;
                justify-content: center;
                pointer-events: none;
            `;
            // Sleek futuristic folder/browse icon
            hoverIndicator.innerHTML = `
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M3 7C3 5.89543 3.89543 5 5 5H9L11 7H19C20.1046 7 21 7.89543 21 9V17C21 18.1046 20.1046 19 19 19H5C3.89543 19 3 18.1046 3 17V7Z"
                          stroke="var(--color-accent-bright)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M9 12H15M12 9V15"
                          stroke="var(--color-accent-bright)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
            `;
            iconWrapper.appendChild(hoverIndicator);

            // Add hover effect
            iconWrapper.onmouseenter = () => {
                iconWrapper.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
                hoverIndicator.style.display = 'flex';
            };
            iconWrapper.onmouseleave = () => {
                iconWrapper.style.backgroundColor = '';
                hoverIndicator.style.display = 'none';
            };

            // Add click handler
            iconWrapper.onclick = () => this.selectIcon(entry, type);

            preview.appendChild(iconWrapper);

            const ctx = canvas.getContext('2d');
            const img = new Image();

            const path = require('path');
            const imgPath = RRAssetFiles.toUrl(path.join(this.currentProject.path, 'img', 'system', 'IconSet.png'));

            img.onload = () => {
                // IconSet keeps sixteen columns at the configured source size.
                const iconsPerRow = 16;
                const iconSize = window.RRIconPicker?.sizeOf(this.databaseManager?.getSystem?.()) || 32;

                const col = entry.iconIndex % iconsPerRow;
                const row = Math.floor(entry.iconIndex / iconsPerRow);

                ctx.drawImage(
                    img,
                    col * iconSize, row * iconSize,
                    iconSize, iconSize,
                    0, 0,
                    canvas.width, canvas.height
                );
            };
            img.onerror = (e) => {
                console.error('Failed to load icon:', imgPath, e);
                preview.innerHTML = `<span style="color: var(--color-text-muted);">${tt('Icon not found')}</span>`;
            };
            img.src = imgPath;

        } else {
            preview.innerHTML = `<span style="color: var(--color-text-muted);">${tt('No preview available')}</span>`;
        }

        container.appendChild(preview);
    }

    selectCharacterImage(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) {
            RRDialog.alert(tt('Character selection requires the desktop editor or the browser project host'), { title: tt('Select Character Sprite'), kind: 'warning' });
            return;
        }

        const fs = require('fs');
        const path = require('path');
        const charactersPath = path.join(this.currentProject.path, 'img', 'characters');

        try {
            const files = RRAssetFiles.listNames(charactersPath, ['.png']);


            this.showImagePicker(tt('Select Character Sprite'), files, (selectedFile, selectedIndex) => {
                actor.characterName = selectedFile;
                actor.characterIndex = selectedIndex;

                this.showDatabaseDetail(actor, 'actors');
                this.updateStatus(tt('Character sprite updated'));
            }, (fileName) => {
                // Preview callback - show full sprite sheet
                return RRAssetFiles.urlFor(charactersPath, fileName, ['.png']);
            }, actor.characterName, {
                sheetType: 'character',
                currentIndex: actor.characterIndex || 0,
                selectButtonLabel: tt('Select Sprite'),
                allowNone: true
            });
        } catch (error) {
            console.error('Error reading characters folder:', error);
            RRDialog.alert(tt('Error reading characters folder'), { title: tt('Select Character Sprite'), kind: 'error' });
        }
    }

    selectFaceImage(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) {
            RRDialog.alert(tt('Face selection requires the desktop editor or the browser project host'), { title: tt('Select Face Graphic'), kind: 'warning' });
            return;
        }

        const fs = require('fs');
        const path = require('path');
        const facesPath = path.join(this.currentProject.path, 'img', 'faces');

        try {
            const files = RRAssetFiles.listNames(facesPath, ['.png']);


            this.showImagePicker(tt('Select Face Graphic'), files, (selectedFile, selectedIndex) => {
                actor.faceName = selectedFile;
                actor.faceIndex = selectedIndex;

                this.showDatabaseDetail(actor, 'actors');
                this.refreshListIcon(actor, 'actors');
                this.updateStatus(tt('Face graphic updated'));
            }, (fileName) => {
                return RRAssetFiles.urlFor(facesPath, fileName, ['.png']);
            }, actor.faceName, {
                sheetType: 'face',
                currentIndex: actor.faceIndex || 0,
                selectButtonLabel: tt('Select Face'),
                allowNone: true
            });
        } catch (error) {
            console.error('Error reading faces folder:', error);
            RRDialog.alert(tt('Error reading faces folder'), { title: tt('Select Face Graphic'), kind: 'error' });
        }
    }

    selectSVBattlerImage(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) {
            RRDialog.alert(tt('SV Battler selection requires the desktop editor or the browser project host'), { title: tt('Select SV Battler'), kind: 'warning' });
            return;
        }

        const fs = require('fs');
        const path = require('path');
        const svActorsPath = path.join(this.currentProject.path, 'img', 'sv_actors');

        try {
            const files = RRAssetFiles.listNames(svActorsPath, ['.png']);


            this.showImagePicker(tt('Select SV Battler'), files, (selectedFile) => {
                actor.battlerName = selectedFile;

                this.showDatabaseDetail(actor, 'actors');
                this.updateStatus(tt('SV battler updated'));
            }, (fileName) => {
                return RRAssetFiles.urlFor(svActorsPath, fileName, ['.png']);
            }, actor.battlerName, { allowNone: true });
        } catch (error) {
            console.error('Error reading sv_actors folder:', error);
            RRDialog.alert(tt('Error reading sv_actors folder'), { title: tt('Select SV Battler'), kind: 'error' });
        }
    }

    selectIcon(entry, type) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) {
            RRDialog.alert(tt('Icon selection requires the desktop editor or the browser project host'), { title: tt('Select Icon'), kind: 'warning' });
            return;
        }

        const path = require('path');
        const iconSetPath = path.join(this.currentProject.path, 'img', 'system', 'IconSet.png');

        this.showIconPicker(entry.iconIndex || 0, (selectedIconIndex) => {
            // Update the icon index
            entry.iconIndex = selectedIconIndex;

            // Save to database based on type
            switch(type) {
                case 'items':
                    this.databaseManager.updateItem(entry.id, entry);
                    break;
                case 'weapons':
                    this.databaseManager.updateWeapon(entry.id, entry);
                    break;
                case 'armors':
                    this.databaseManager.updateArmor(entry.id, entry);
                    break;
                case 'skills':
                    this.databaseManager.updateSkill(entry.id, entry);
                    break;
                case 'states':
                    this.databaseManager.updateState(entry.id, entry);
                    break;
            }

            // Refresh the detail view and the entry's mini icon in the list
            this.showDatabaseDetail(entry, type);
            this.refreshListIcon(entry, type);
            this.updateStatus(tt('Icon updated'));
        }, iconSetPath);
    }

    showIconPicker(currentIconIndex, onSelectCallback, iconSetPath) {
        // One picker for the whole editor; see src/utils/IconPicker.js.
        const isCurrent = this.captureDetailContext();
        const modal = window.RRIconPicker.show(currentIconIndex, index => {
            if (isCurrent()) onSelectCallback(index);
        }, iconSetPath);
        (this._detailCleanups ||= []).push(() => modal.closePicker());
        return modal;
    }

    /** What a smaller maximum removes, in one sentence: the entries past the new maximum. */
    describeRemovedEntries(newMax, currentMax) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        return newMax + 1 === currentMax
            ? tt('Entry {from} will be removed. Anything that still uses it may stop working.').replace('{from}', currentMax)
            : tt('Entries {from} to {to} will be removed. Anything that still uses them may stop working.')
                .replace('{from}', newMax + 1).replace('{to}', currentMax);
    }

    /**
     * Ask for a section's new maximum in the themed prompt and hand it to onConfirm: a whole number
     * from 1 to the section's cap (the prompt says so under its field and stays open otherwise).
     * Nothing is handed over when the prompt is cancelled or the page it was asked from has gone.
     */
    async showChangeMaximumModal(title, type, currentMax, onConfirm) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const configuredMaximum = this.getDatabaseMaximum(type);
        const maximum = Math.max(currentMax, configuredMaximum);
        const isCurrent = this.captureDetailContext();
        const whole = text => (/^\d+$/.test(String(text).trim()) ? Number(String(text).trim()) : NaN);
        const typed = await RRDialog.prompt(`${title} (${tt('Max:')} ${maximum})`, {
            title: this._t('db.changeMaximum'),
            value: String(currentMax),
            ok: this._t('db.changeMaximum'),
            validate: text => {
                const value = whole(text);
                return value >= 1 && value <= maximum ? '' : tt('Enter a whole number from 1 to {max}.').replace('{max}', maximum);
            }
        });
        if (typed === null || !isCurrent()) return;
        return onConfirm(whole(typed));
    }

    showImagePicker(title, files, onSelectCallback, getImagePathCallback, currentFile, options = {}) {
        this._closeImagePicker?.();
        const detailCurrent = this.captureDetailContext();
        const generation = this._imagePickerGeneration = (this._imagePickerGeneration || 0) + 1;
        let closed = false;
        const isCurrent = () => !closed && generation === this._imagePickerGeneration && detailCurrent();
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        // Opened from the Database's or the event editor's own window: it opens there.
        const modal = window.RRPopoutBridge?.bringToWindowInUse?.(document.getElementById('image-picker-modal')) || document.getElementById('image-picker-modal');
        const titleEl = document.getElementById('image-picker-title');
        const listEl = document.getElementById('image-picker-list');
        const previewEl = document.getElementById('image-picker-preview');
        const closeBtn = document.getElementById('image-picker-close-btn');
        let importButton = null;

        if (this._imagePickerBaseZIndex === undefined) {
            this._imagePickerBaseZIndex = modal.style.zIndex || '';
        }
        modal.style.zIndex = options.zIndex !== undefined
            ? String(options.zIndex)
            : this._imagePickerBaseZIndex;

        titleEl.textContent = title;
        listEl.innerHTML = '';
        listEl.style.overflow = 'hidden';
        previewEl.innerHTML = `<p style="color: var(--color-text-muted); text-align: center;">${tt(options.mediaType === 'video' ? 'Select a video to preview' : 'Select an image to preview')}</p>`;
        if (options.note) {
            const noteEl = document.createElement('p');
            noteEl.style.cssText = 'color: var(--color-text-muted); font-size: 12px; text-align: center; margin-top: 8px;';
            noteEl.textContent = options.note;
            previewEl.appendChild(noteEl);
        }

        const clearPreview = () => {
            for (const media of previewEl.querySelectorAll?.('img, video') || []) {
                media.pause?.();
                media.removeAttribute?.('src');
                media.src = '';
                // A <video> keeps its decoder until told to reload the
                // (now empty) source; an <img> ignores load().
                media.load?.();
            }
            previewEl.innerHTML = '';
        };

        let restoreWindow = null;
        const close = () => {
            if (closed) return;
            closed = true;
            modal.style.display = 'none';
            clearPreview();
            importButton?.remove();
            restoreWindow?.();
        };
        this._closeImagePicker = close;
        restoreWindow = DatabaseEditorUI.growPickerWindow(modal);
        if (typeof options.onImport === 'function') {
            importButton = document.createElement('button');
            importButton.className = 'rr-btn-secondary';
            importButton.textContent = options.importButtonLabel || tt('Import picture');
            importButton.onclick = () => { if (isCurrent()) { close(); options.onImport(); } };
            closeBtn.before(importButton);
        }
        (this._detailCleanups ||= []).push(close);
        const select = (file, index) => {
            if (!isCurrent()) return;
            close();
            onSelectCallback(file, index);
        };

        const showPreview = file => {
                if (!isCurrent()) return;
                const imagePath = getImagePathCallback(file);
                const isCharacterSheet = options.sheetType === 'character';
                const isFaceSheet = options.sheetType === 'face';
                const hasSheetSelection = isCharacterSheet || isFaceSheet;
                const isBigCharacter = isCharacterSheet && RRAssetFiles.isBigCharacter(file);
                const sheetColumns = isFaceSheet ? RRFaceSheet.COLUMNS : (isBigCharacter ? 1 : 4);
                let sheetRows = isFaceSheet ? 0 : (isBigCharacter ? 1 : 2);
                let maxIndex = sheetColumns * sheetRows - 1;
                let selectedIndex = file === currentFile ? parseInt(options.currentIndex || 0) : 0;
                if (isNaN(selectedIndex) || selectedIndex < 0 || (!isFaceSheet && selectedIndex > maxIndex)) selectedIndex = 0;

                clearPreview();

                const wrapper = document.createElement('div');
                wrapper.style.cssText = 'display: flex; flex-direction: column; align-items: center; gap: 16px; width: 100%;';

                const filenameEl = document.createElement('div');
                filenameEl.style.cssText = 'font-size: 14px; font-weight: 600; color: var(--color-accent);';
                filenameEl.textContent = file;
                wrapper.appendChild(filenameEl);

                if (options.note) {
                    const noteEl = document.createElement('div');
                    noteEl.style.cssText = 'font-size: 12px; color: var(--color-text-muted); text-align: center;';
                    noteEl.textContent = options.note;
                    wrapper.appendChild(noteEl);
                }

                if (hasSheetSelection) {
                    const instructions = document.createElement('div');
                    instructions.style.cssText = 'font-size: 12px; color: var(--color-text-muted); text-align: center;';
                    instructions.textContent = isBigCharacter
                        ? tt('This is a single-character sheet.')
                        : tt('Click a square on the image to choose the index.');
                    wrapper.appendChild(instructions);
                }

                const imageFrame = document.createElement('div');
                imageFrame.style.cssText = 'background: #1a1d1e; border: 2px solid var(--color-border); border-radius: 8px; padding: 16px; max-width: 100%; overflow: auto; box-sizing: border-box;';
                const videoFile = options.mediaType === 'video' && /\.(?:webm|mp4)$/i.test(String(file || ''));
                if (videoFile) { imageFrame.style.width = '100%'; imageFrame.style.padding = '8px'; }

                const imageWrap = document.createElement('div');
                imageWrap.style.cssText = videoFile ? 'position: relative; display: block; width: 100%; line-height: 0;' : 'position: relative; display: inline-block; line-height: 0;';

                // A video file previews as a playing video, not a dead <img>.
                // Sheet selection never applies to videos, so the overlay
                // logic below only ever sees the image element.
                // Surface pickers mix movies and stills: only a real movie
                // file gets a <video>; anything else previews as an image.
                const isVideoPreview = options.mediaType === 'video'
                    && /\.(?:webm|mp4)$/i.test(String(file || ''));
                const img = document.createElement(isVideoPreview ? 'video' : 'img');
                if (isVideoPreview) {
                    img.muted = true;
                    img.loop = true;
                    img.autoplay = true;
                    img.playsInline = true;
                    img.controls = true;
                    // As large as the picker allows: a small window grows while the picker is open (below).
                    img.style.cssText = 'width: 100%; max-width: 100%; max-height: min(62vh, 720px); display: block; background: #000; border-radius: 4px;';
                } else {
                    img.style.cssText = 'image-rendering: pixelated; image-rendering: -moz-crisp-edges; image-rendering: crisp-edges; max-width: 100%; display: block;';
                }
                imageWrap.appendChild(img);

                let selectedInfo = null;
                const selectionCells = [];

                const updateSelection = () => {
                    selectionCells.forEach((cell, index) => {
                        const selected = index === selectedIndex;
                        cell.style.borderColor = selected ? 'var(--color-accent)' : 'rgba(255, 255, 255, 0.35)';
                        cell.style.backgroundColor = selected ? 'rgba(212, 175, 55, 0.18)' : 'transparent';
                        cell.style.boxShadow = selected ? '0 0 0 2px rgba(0, 0, 0, 0.9), 0 0 12px rgba(212, 175, 55, 0.8)' : 'none';
                    });

                    if (selectedInfo) {
                        selectedInfo.textContent = `${tt(isFaceSheet ? 'Face' : 'Character')} ${tt('index:')} ${selectedIndex}`;
                    }
                };

                if (hasSheetSelection) {
                    const overlay = document.createElement('div');
                    overlay.style.cssText = 'position: absolute; inset: 0; pointer-events: none;';
                    imageWrap.appendChild(overlay);

                    const buildSelectionCells = () => {
                        if (isFaceSheet) {
                            const sheet = RRFaceSheet.metrics(img);
                            sheetRows = sheet.rows;
                            maxIndex = sheet.count - 1;
                            if (selectedIndex > maxIndex) selectedIndex = 0;
                        }
                        overlay.innerHTML = '';
                        selectionCells.length = 0;
                        for (let index = 0; index <= maxIndex; index++) {
                            const col = index % sheetColumns;
                            const row = Math.floor(index / sheetColumns);
                            const cell = document.createElement('div');
                            cell.style.cssText = `
                                position: absolute;
                                left: ${(col / sheetColumns) * 100}%;
                                top: ${(row / sheetRows) * 100}%;
                                width: ${100 / sheetColumns}%;
                                height: ${100 / sheetRows}%;
                                box-sizing: border-box;
                                border: 3px solid rgba(255, 255, 255, 0.35);
                                cursor: pointer;
                                pointer-events: auto;
                                transition: border-color 0.12s, background-color 0.12s, box-shadow 0.12s;
                            `;
                            cell.title = `${tt('Index')} ${index}`;
                            cell.addEventListener('mouseenter', () => {
                                if (index !== selectedIndex) cell.style.borderColor = 'rgba(212, 175, 55, 0.85)';
                            });
                            cell.addEventListener('mouseleave', updateSelection);
                            cell.addEventListener('click', () => {
                                selectedIndex = index;
                                updateSelection();
                            });
                            overlay.appendChild(cell);
                            selectionCells.push(cell);
                        }
                        updateSelection();
                    };
                    if (isFaceSheet) img.addEventListener('load', buildSelectionCells);
                    else buildSelectionCells();
                }

                img.src = imagePath;

                imageFrame.appendChild(imageWrap);
                wrapper.appendChild(imageFrame);

                if (hasSheetSelection) {
                    selectedInfo = document.createElement('div');
                    selectedInfo.style.cssText = 'font-size: 12px; color: var(--color-accent);';
                    wrapper.appendChild(selectedInfo);
                    updateSelection();
                }

                const buttonRow = document.createElement('div');
                buttonRow.style.cssText = 'display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; align-items: center; max-width: 100%;';

                const selectBtn = document.createElement('button');
                selectBtn.id = 'image-picker-select-btn';
                selectBtn.textContent = options.selectButtonLabel || tt('Select This Image');
                selectBtn.className = 'rr-button-primary';
                buttonRow.appendChild(selectBtn);

                const openFolderBtn = document.createElement('button');
                openFolderBtn.id = 'image-picker-open-folder-btn';
                openFolderBtn.textContent = tt('Open in Folder');
                openFolderBtn.title = tt('Open containing folder in file manager');
                openFolderBtn.className = 'rr-btn-secondary';
                buttonRow.appendChild(openFolderBtn);

                wrapper.appendChild(buttonRow);
                previewEl.appendChild(wrapper);

                // Add select button handler
                selectBtn.addEventListener('click', () => {
                    select(file, selectedIndex);
                });

                // Add open-in-folder button handler
                openFolderBtn.addEventListener('click', () => {
                    // Strip file:// prefix to get the filesystem path
                    let filePath = imagePath;
                    if (filePath.startsWith('file://')) {
                        filePath = decodeURIComponent(filePath.replace('file://', ''));
                    }
                    if (typeof nw !== 'undefined' && nw.Shell) {
                        nw.Shell.showItemInFolder(filePath);
                    }
                });
        };

        const browser = RRPickerIndex.createBrowser({
            files,
            selectedName: currentFile,
            folders: true,
            searchPlaceholder: tt('Search files...'),
            onSelect: showPreview,
            // The graphic is optional: (None) leads the file list.
            leadingItem: options.allowNone ? {
                label: tt('(None)'),
                onClick: () => {
                    select('', 0);
                }
            } : null
        });
        listEl.appendChild(browser.element);

        // Show modal
        modal.style.display = 'flex';
        browser.focusSelected();

        // Auto-select current file if provided
        if (currentFile) {
            showPreview(currentFile);
            browser.scrollTo(currentFile);
        }

        // Close button handler
        closeBtn.onclick = close;
        // Escape closes the picker, wherever the focus was left, and not the dialog it was opened from.
        window.RRKeyboardNavigation?.modal(modal, { onEscape: close });
    }

    /**
     * The picker opened in a small popped-out window (a Map Media Surface editor's) grows that window for as long as
     * it is open, so its list, its preview (a playing video) and its buttons fit; the window's size and place come
     * back when it closes. The main window, and a window large enough already, are left as they are.
     */
    static growPickerWindow(modal, want = [1100, 760]) {
        const host = modal?.ownerDocument?.defaultView;
        if (!host || host === window || typeof nw === 'undefined' || !nw.Window?.get) return null;
        if (host.innerWidth >= want[0] && host.innerHeight >= want[1]) return null;
        try {
            const win = nw.Window.get(host), screen = host.screen || {};
            const before = { x: win.x, y: win.y, width: win.width, height: win.height };
            const left = screen.availLeft || 0, top = screen.availTop || 0;
            const maxW = screen.availWidth || want[0], maxH = screen.availHeight || want[1];
            const width = Math.min(maxW, Math.max(before.width, want[0] + (host.outerWidth - host.innerWidth)));
            const height = Math.min(maxH, Math.max(before.height, want[1] + (host.outerHeight - host.innerHeight)));
            const x = Math.max(left, Math.min(before.x, left + maxW - width)), y = Math.max(top, Math.min(before.y, top + maxH - height));
            win.moveTo(x, y);
            win.resizeTo(width, height);
            return () => { try { win.resizeTo(before.width, before.height); win.moveTo(before.x, before.y); } catch (error) { /* closed meanwhile */ } };
        } catch (error) {
            return null;
        }
    }

    static imageBrowser(projectController) {
        const project = projectController?.getCurrentProject
            ? projectController.getCurrentProject()
            : projectController?.currentProject;
        const picker = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
        if (!project?.path || typeof picker?.createImageBrowseButton !== 'function') return null;
        return { picker, projectPath: project.path };
    }

    browseImageFolder(request) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const assets = typeof RRAssetFiles !== 'undefined' ? RRAssetFiles : null;
        if (!request?.projectPath || !request.folder || !assets
            || typeof request.onPick !== 'function') return false;

        const folder = require('path').join(request.projectPath, 'img', request.folder);
        let files = [];
        try {
            files = assets.listImageReferences(folder);
        } catch (error) {
            console.error(`Error reading img/${request.folder}:`, error);
        }
        if (files.length === 0) {
            RRDialog.alert(`${tt('No files found in:')} img/${request.folder}`, { title: request.title, kind: 'warning' });
            return false;
        }

        this.showImagePicker(
            request.title,
            files,
            request.onPick,
            name => assets.imageUrlFor(folder, name),
            request.current || undefined,
            {
                allowNone: !!request.allowNone,
                sheetType: request.sheetType,
                currentIndex: request.currentIndex,
                selectButtonLabel: request.selectButtonLabel,
                zIndex: request.zIndex
            }
        );
        return true;
    }

    createImageBrowseButton(input, request) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rr-image-browse-btn';
        button.textContent = tt('Browse…');
        button.style.cssText = 'flex: 0 0 auto; padding: 6px 12px; background: var(--color-bg-button-subtle); color: var(--color-text-strong); border: 1px solid var(--color-border-input); border-radius: 3px; cursor: pointer; font-size: 12px;';

        const fill = (field, value) => {
            field.value = value;
            field.dispatchEvent(new Event('input', { bubbles: true }));
        };
        button.addEventListener('click', () => this.browseImageFolder({
            ...request,
            current: String(input.value || '').replace(/\.png$/i, '') || undefined,
            currentIndex: request.indexInput ? Number(request.indexInput.value) || 0 : 0,
            onPick: (chosen, index) => {
                fill(input, chosen);
                if (request.indexInput && request.sheetType) fill(request.indexInput, index);
            }
        }));
        return button;
    }

    /**
     * Show Types editor (Elements, Skill Types, Weapon Types, etc.)
     */
    showTypesEditor() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        // Sized to the row rather than to the sheet: .rr-types-row is a dense
        // 11px mono list with a 23px min-height, and the default 20px cell
        // would push every row that has an icon 1px taller than its neighbours.
        // 14px sits inside the height the text already occupies, so a list of
        // 512 elements keeps one rhythm whether its names carry codes or not.
        const TYPES_ICON_SIZE = 14;
        const system = this.databaseManager.getSystem();
        if (!system) {
            RRDialog.alert(tt('System data not loaded'), { title: this._dbTitle('types', 'Types'), kind: 'error' });
            return;
        }

        const { detailEl } = this.prepareDatabaseSection('types', this._dbTitle('types', 'Types'), { showListPanel: false });
        const categories = [
            { key: 'elements', title: tt('Elements'), description: tt('Damage element types referenced by skills, items, weapons, and enemy resist/weakness traits.') },
            { key: 'skillTypes', title: tt('Skill Types'), description: tt('Skill categories used by the Skills menu and the battle command list.') },
            { key: 'weaponTypes', title: tt('Weapon Types'), description: tt('Weapon categories referenced by equipment trait restrictions and animations.') },
            { key: 'armorTypes', title: tt('Armor Types'), description: tt('Armor categories referenced by equipment trait restrictions.') },
            { key: 'equipTypes', title: tt('Equipment Types'), description: tt('Equipment slot labels (Weapon, Shield, Head, Body, Accessory, ...).') }
        ];
        const categoryByKey = new Map(categories.map(category => [category.key, category]));
        const selections = new Map();
        const anchors = new Map();
        let activeCategory = categories[0].key;
        let mutationGeneration = 0;
        let pasteGeneration = 0;

        for (const category of categories) {
            if (!Array.isArray(system[category.key]) || system[category.key].length === 0) system[category.key] = [''];
            else system[category.key][0] = '';
            const initial = system[category.key].length > 1 ? [1] : [];
            selections.set(category.key, new Set(initial));
            anchors.set(category.key, initial[0] || null);
        }

        detailEl.innerHTML = `
            <div class="rr-types-workspace">
                <div class="rr-types-toolbar">
                    <div class="rr-types-toolbar-copy">
                        <strong>${tt('Type Lists')}</strong>
                        <span>${tt('Click a row to edit. Ctrl/Cmd-click or Shift-click to select multiple rows.')}</span>
                    </div>
                <div class="rr-types-toolbar-actions">
                        <span class="rr-types-active-category"></span>
                        <button class="rr-btn-chip rr-types-cut">${tt('Cut')}</button>
                        <button class="rr-btn-chip rr-types-copy">${tt('Copy')}</button>
                        <button class="rr-btn-chip rr-types-paste">${tt('Paste')}</button>
                        <button class="rr-btn-chip-danger rr-types-clear">${tt('Clear Selected')}</button>
                    </div>
                </div>
                <div class="rr-types-grid">
                    ${categories.map(category => `
                        <section class="rr-types-panel rr-db-fold" data-category="${category.key}" data-section-key="${category.key}" title="${rrEscapeHtml(category.description)}">
                            <div class="rr-types-panel-body"></div>
                        </section>
                    `).join('')}
                </div>
                ${typeof window === 'undefined' || !window.ReactorFeatures || window.ReactorFeatures.on('equipSlotLayouts', system) ? '<section class="rr-types-panel rr-slot-layouts rr-db-fold" data-section-key="slotLayouts"></section>' : ''}
            </div>
        `;

        const panelFor = category => detailEl.querySelector(`.rr-types-panel[data-category="${category}"]`);
        const selectedFor = category => selections.get(category) || new Set();
        const sortedSelection = category => [...selectedFor(category)].sort((a, b) => a - b);

        const setActiveCategory = category => {
            activeCategory = category;
            detailEl.querySelectorAll('.rr-types-panel').forEach(panel => {
                panel.classList.toggle('active', panel.dataset.category === category);
            });
            const activeLabel = detailEl.querySelector('.rr-types-active-category');
            if (activeLabel) activeLabel.textContent = categoryByKey.get(category)?.title || category;
        };

        const updateSelectionUI = category => {
            const panel = panelFor(category);
            if (!panel) return;
            const selected = selectedFor(category);
            panel.querySelectorAll('.rr-types-row').forEach(row => {
                const isSelected = selected.has(Number(row.dataset.index));
                row.classList.toggle('selected', isSelected);
                row.setAttribute('aria-selected', String(isSelected));
            });

            const editor = panel.querySelector('.rr-types-name-editor');
            if (!editor) return;
            const indices = sortedSelection(category);
            if (indices.length === 1) {
                editor.disabled = false;
                editor.value = system[category][indices[0]] || '';
                editor.placeholder = tt('Type name');
            } else {
                editor.disabled = true;
                editor.value = '';
                editor.placeholder = indices.length
                    ? tt('{count} rows selected').replace('{count}', indices.length)
                    : tt('Select a row');
            }
        };

        const selectRow = (category, index, event = {}) => {
            setActiveCategory(category);
            const selected = selectedFor(category);
            const anchor = anchors.get(category);
            if (event.shiftKey && anchor !== null) {
                if (!event.ctrlKey && !event.metaKey) selected.clear();
                const start = Math.min(anchor, index);
                const end = Math.max(anchor, index);
                for (let current = start; current <= end; current++) selected.add(current);
            } else if (event.ctrlKey || event.metaKey) {
                if (selected.has(index)) selected.delete(index);
                else selected.add(index);
                anchors.set(category, index);
            } else {
                selected.clear();
                selected.add(index);
                anchors.set(category, index);
            }
            updateSelectionUI(category);
        };

        const selectAll = category => {
            const last = system[category].length - 1;
            selections.set(category, new Set(Array.from({ length: last }, (_, index) => index + 1)));
            if (last > 0 && anchors.get(category) === null) anchors.set(category, 1);
            updateSelectionUI(category);
        };

        // Set once the Slot Layouts card below has been drawn.
        let refreshLayouts = null;
        const renderPanel = category => {
            const panel = panelFor(category.key);
            if (!panel) return;
            const oldScroll = panel.querySelector('.rr-types-list')?.scrollTop || 0;
            const data = system[category.key];
            // The list shows what the name means; the editor below it shows
            // what the name is. A type list is where an `\I[n]` code is
            // authored, so hiding it in the input would leave no way to type or
            // correct one - but a column of codes is unreadable as a list of
            // names, which is what the column is for.
            const rows = data.slice(1).map((value, offset) => {
                const index = offset + 1;
                return `
                    <div class="rr-types-row" role="option" aria-selected="false" data-index="${index}">
                        <span class="rr-types-id">${String(index).padStart(2, '0')}</span>
                        <span class="rr-types-name">${this.commonUI.nameHtml(value || '', { size: TYPES_ICON_SIZE })}</span>
                    </div>
                `;
            }).join('');

            panel.querySelector('.rr-types-panel-body').innerHTML = `
                <header class="rr-types-panel-header rr-db-fold-header">
                    <span>${category.title}</span>
                    <span class="rr-types-count">${data.length - 1}</span>
                </header>
                <div class="rr-types-list" role="listbox" aria-multiselectable="true" tabindex="0">${rows}</div>
                <input class="rr-types-name-editor database-field-value" type="text" placeholder="${tt('Select a row')}" disabled>
                <footer class="rr-types-panel-footer">
                    <button class="rr-btn-chip rr-types-add">+ ${tt('Add')}</button>
                    <button class="rr-btn-chip rr-types-change-max" title="${tt('Max:')} ${this.getDatabaseMaximum(category.key)}">${tt('Change Maximum')}</button>
                </footer>
            `;

            const list = panel.querySelector('.rr-types-list');
            list.scrollTop = oldScroll;
            panel.onpointerdown = () => setActiveCategory(category.key);
            list.addEventListener('click', event => {
                const row = event.target.closest('.rr-types-row');
                if (!row) return;
                list.focus();
                selectRow(category.key, Number(row.dataset.index), event);
            });
            list.addEventListener('contextmenu', event => {
                event.preventDefault();
                event.stopPropagation();
                const row = event.target.closest('.rr-types-row');
                if (row && !selectedFor(category.key).has(Number(row.dataset.index))) {
                    selectRow(category.key, Number(row.dataset.index));
                } else {
                    setActiveCategory(category.key);
                }
                const hasSelection = selectedFor(category.key).size > 0;
                this.showDatabaseActionMenu(event.clientX, event.clientY, [
                    { label: tt('Cut'), shortcut: 'Ctrl+X', enabled: hasSelection, action: cutSelected },
                    { label: tt('Copy'), shortcut: 'Ctrl+C', enabled: hasSelection, action: copySelected },
                    { label: tt('Paste'), shortcut: 'Ctrl+V', action: pasteSelected },
                    { separator: true },
                    { label: tt('Clear Selected'), shortcut: 'Delete', enabled: hasSelection, action: clearSelected },
                    { label: tt('Select All'), shortcut: 'Ctrl+A', enabled: system[category.key].length > 1, action: () => selectAll(category.key) },
                    { separator: true },
                    { label: tt('Edit'), shortcut: 'F2', enabled: selectedFor(category.key).size === 1, action: () => {
                        const field = panel.querySelector('.rr-types-name-editor');
                        field.focus();
                        field.select();
                    }},
                    { label: tt('Insert Icon...'), enabled: selectedFor(category.key).size === 1, action: () => {
                        const field = panel.querySelector('.rr-types-name-editor');
                        if (!field || field.disabled) return;
                        // Reached from the row list there is no caret to insert
                        // at, so the code goes where the convention puts it -
                        // at the front, replacing one the name already starts
                        // with rather than stacking a second in front of it.
                        const leading = /^\\I\[\d+\]/i.exec(field.value);
                        this.insertIconCode(field, 0, leading ? leading[0].length : 0);
                    }}
                ]);
            });
            list.addEventListener('dblclick', event => {
                if (!event.target.closest('.rr-types-row')) return;
                const editor = panel.querySelector('.rr-types-name-editor');
                if (!editor.disabled) {
                    editor.focus();
                    editor.select();
                }
            });
            list.addEventListener('keydown', event => {
                const current = anchors.get(category.key) || sortedSelection(category.key)[0] || 1;
                const last = system[category.key].length - 1;
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
                    event.preventDefault();
                    selectAll(category.key);
                } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'x') {
                    event.preventDefault();
                    cutSelected();
                } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
                    event.preventDefault();
                    copySelected();
                } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
                    event.preventDefault();
                    pasteSelected();
                } else if (event.key === 'Delete' || event.key === 'Backspace') {
                    event.preventDefault();
                    clearSelected();
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    if (last < 1) return;
                    const next = Math.max(1, Math.min(last, current + (event.key === 'ArrowDown' ? 1 : -1)));
                    selectRow(category.key, next, { shiftKey: event.shiftKey });
                    panel.querySelector(`.rr-types-row[data-index="${next}"]`)?.scrollIntoView({ block: 'nearest' });
                } else if (event.key === 'Enter' || event.key === 'F2') {
                    event.preventDefault();
                    const editor = panel.querySelector('.rr-types-name-editor');
                    if (!editor.disabled) {
                        editor.focus();
                        editor.select();
                    }
                }
            });

            const editor = panel.querySelector('.rr-types-name-editor');
            editor.addEventListener('input', () => {
                const index = sortedSelection(category.key)[0];
                if (!index) return;
                data[index] = editor.value;
                mutationGeneration++;
                const name = panel.querySelector(`.rr-types-row[data-index="${index}"] .rr-types-name`);
                // Repaint rather than assign text, so a code typed (or dropped
                // in by Insert Icon, which fires this same event) becomes its
                // icon in the row while the input keeps showing the code.
                if (name) name.innerHTML = this.commonUI.nameHtml(editor.value, { size: TYPES_ICON_SIZE });
            });
            editor.addEventListener('keydown', event => {
                if (event.key !== 'Enter') return;
                const index = sortedSelection(category.key)[0];
                const next = Math.min(data.length - 1, index + 1);
                if (next !== index) selectRow(category.key, next);
                editor.focus();
                editor.select();
            });
            this.attachTextFieldContextMenu(editor);

            panel.querySelector('.rr-types-add').addEventListener('click', () => {
                const newIndex = data.length;
                if (!this.resizeTypeArray(system, category.key, newIndex)) return;
                mutationGeneration++;
                selections.set(category.key, new Set([newIndex]));
                anchors.set(category.key, newIndex);
                renderPanel(category);
                const newEditor = panel.querySelector('.rr-types-name-editor');
                newEditor.focus();
                newEditor.select();
                panel.querySelector(`.rr-types-row[data-index="${newIndex}"]`)?.scrollIntoView({ block: 'nearest' });
            });
            panel.querySelector('.rr-types-change-max').addEventListener('click', () => {
                const currentMax = data.length - 1;
                this.showChangeMaximumModal(category.title, category.key, currentMax, async newMax => {
                    if (newMax < currentMax) {
                        // A smaller maximum removes type IDs: that is asked by name, and starts on Cancel.
                        const askedAt = mutationGeneration;
                        if (!(await RRDialog.confirm(this.describeRemovedEntries(newMax, currentMax), {
                            title: this._t('db.changeMaximum'), ok: tt('Reduce Maximum'), danger: true
                        }))) return;
                        // The answer can come after the lists changed or the page was left.
                        if (mutationGeneration !== askedAt || system[category.key] !== data || data.length - 1 !== currentMax
                            || panelFor(category.key) !== panel) return;
                    }
                    if (!this.resizeTypeArray(system, category.key, newMax)) return;
                    mutationGeneration++;
                    const remaining = sortedSelection(category.key).filter(index => index <= newMax);
                    selections.set(category.key, new Set(remaining.length ? remaining : [newMax]));
                    anchors.set(category.key, remaining[0] || newMax);
                    renderPanel(category);
                    this.updateStatus?.(`${category.title} ${tt('maximum changed to')} ${newMax}`);
                });
            });

            updateSelectionUI(category.key);
            // Add, Paste, Cut, Clear and Change Maximum redraw this panel and fire no change
            // event: the Slot Layouts card names these types, so it is drawn again with them.
            if (category.key === 'equipTypes') refreshLayouts?.();
        };

        const copySelected = async () => {
            const indices = sortedSelection(activeCategory);
            if (!indices.length) return;
            const names = indices.map(index => system[activeCategory][index] || '');
            await this.writeTypeClipboard(names);
            this.updateStatus?.(tt('Copied {count} type names').replace('{count}', names.length));
        };

        const cutSelected = async () => {
            const category = activeCategory;
            const indices = sortedSelection(category);
            if (!indices.length) return;
            const names = indices.map(index => system[category][index] || '');
            const expectedMutation = mutationGeneration;
            if (!await this.writeTypeClipboard(names)) {
                RRDialog.alert(this._t('db.clipboardWriteFailed'), { title: this._t('common.cut'), kind: 'error' });
                return;
            }
            if (activeCategory !== category || mutationGeneration !== expectedMutation
                || indices.some((index, i) => (system[category][index] || '') !== names[i])) return;
            this.clearTypeNames(system, category, indices);
            mutationGeneration++;
            renderPanel(categoryByKey.get(category));
            this.updateStatus?.(tt('Cut {count} type names').replace('{count}', names.length));
        };

        const pasteSelected = async () => {
            const workspace = detailEl.querySelector('.rr-types-workspace');
            const targetCategory = activeCategory;
            const start = sortedSelection(targetCategory)[0] || 1;
            const expectedMutation = mutationGeneration;
            const requestGeneration = ++pasteGeneration;
            const names = await this.readTypeClipboard();
            const viewer = document.getElementById('database-viewer');
            if (!workspace || !detailEl.contains(workspace) || !viewer?.classList.contains('active')) return;
            if (requestGeneration !== pasteGeneration || mutationGeneration !== expectedMutation) return;
            if (sortedSelection(targetCategory)[0] !== start || system[targetCategory].length - 1 < start) return;
            if (!names.length) {
                RRDialog.alert(tt('No type names in the clipboard.'), { title: this._t('common.paste'), kind: 'warning' });
                return;
            }
            const category = categoryByKey.get(targetCategory);
            if (!this.pasteTypeNames(system, targetCategory, start, names)) {
                RRDialog.alert(`${tt('Max:')} ${this.getDatabaseMaximum(targetCategory)}`, { title: this._t('common.paste'), kind: 'warning' });
                return;
            }
            mutationGeneration++;
            selections.set(targetCategory, new Set(names.map((_, offset) => start + offset)));
            anchors.set(targetCategory, start);
            renderPanel(category);
            panelFor(targetCategory)?.querySelector(`.rr-types-row[data-index="${start}"]`)?.scrollIntoView({ block: 'nearest' });
            this.updateStatus?.(tt('Pasted {count} type names').replace('{count}', names.length));
        };

        const clearSelected = async () => {
            const category = activeCategory;
            const indices = sortedSelection(category);
            if (!indices.length) return;
            const askedAt = mutationGeneration;
            const workspace = detailEl.querySelector('.rr-types-workspace');
            if (!(await RRDialog.confirm(tt('Clear {count} selected type names? Numeric IDs will remain in place.').replace('{count}', indices.length), {
                title: tt('Clear Selected'), ok: tt('Clear'), danger: true
            }))) return;
            // The answer can come after the lists changed, another list took the selection, or the page was left.
            const selected = sortedSelection(category);
            if (activeCategory !== category || mutationGeneration !== askedAt || !detailEl.contains(workspace)
                || selected.length !== indices.length || selected.some((index, at) => index !== indices[at])) return;
            this.clearTypeNames(system, category, indices);
            mutationGeneration++;
            renderPanel(categoryByKey.get(category));
            this.updateStatus?.(tt('Cleared {count} type names').replace('{count}', indices.length));
        };

        detailEl.querySelector('.rr-types-cut').addEventListener('click', cutSelected);
        detailEl.querySelector('.rr-types-copy').addEventListener('click', copySelected);
        detailEl.querySelector('.rr-types-paste').addEventListener('click', pasteSelected);
        detailEl.querySelector('.rr-types-clear').addEventListener('click', clearSelected);
        categories.forEach(renderPanel);
        setActiveCategory(activeCategory);
        // Slot Layouts (System rrSlotLayouts): picked by the Slot Type trait. Its slot lists name the
        // equipment types, so a type renamed above is shown there once its name is entered.
        const layoutsHost = detailEl.querySelector('.rr-slot-layouts');
        const renderLayouts = () => {
            if (!layoutsHost || typeof RRSlotLayoutsSection === 'undefined') return;
            RRSlotLayoutsSection.render(layoutsHost, system, {
                data: this.databaseManager.data, tt,
                confirm: message => RRDialog.confirm(message, { title: tt('Delete Layout'), ok: tt('Delete'), danger: true })
            });
        };
        renderLayouts();
        refreshLayouts = renderLayouts;
        panelFor('equipTypes')?.addEventListener('change', event => {
            if (event.target.closest('.rr-types-name-editor')) renderLayouts();
        });
        this.refreshDatabaseSections();
    }

    /** Resize a System type array while preserving its reserved zero slot. */
    resizeTypeArray(system, category, newMax) {
        if (!system || !Array.isArray(system[category]) || !Number.isInteger(newMax) || newMax < 1) return false;

        const data = system[category];
        const currentMax = data.length - 1;
        const maximum = this.getDatabaseMaximum(category);
        if (!maximum || (newMax > maximum && newMax > currentMax)) return false;
        const oldLength = data.length;
        data.length = newMax + 1;
        data[0] = '';
        for (let index = oldLength; index < data.length; index++) {
            data[index] = '';
        }
        if (category === 'elements' && typeof DatabaseElementsEditor !== 'undefined') DatabaseElementsEditor.trim(system);
        return true;
    }

    pasteTypeNames(system, category, startIndex, names) {
        if (!system || !Array.isArray(system[category]) || !Number.isInteger(startIndex) || startIndex < 1 || !Array.isArray(names) || !names.length) return false;
        const requiredMax = startIndex + names.length - 1;
        if (requiredMax > system[category].length - 1 && !this.resizeTypeArray(system, category, requiredMax)) return false;
        names.forEach((name, offset) => {
            system[category][startIndex + offset] = String(name ?? '');
        });
        return true;
    }

    clearTypeNames(system, category, indices) {
        if (!system || !Array.isArray(system[category]) || !Array.isArray(indices)) return false;
        indices.forEach(index => {
            if (Number.isInteger(index) && index > 0 && index < system[category].length) system[category][index] = '';
        });
        return true;
    }

    normalizeTypeClipboardText(text) {
        if (typeof text !== 'string') return [];
        if (text === '') return [];
        const names = text.replace(/\r/g, '').split('\n');
        if (names.length > 1 && names[names.length - 1] === '') names.pop();
        return names;
    }

    async writePlainClipboardText(value) {
        const text = String(value ?? '');
        this.plainTextClipboard = text;
        if (text !== this.typeClipboardText) this.typeClipboardUseInternal = false;
        const generation = (this.plainClipboardGeneration || 0) + 1;
        this.plainClipboardGeneration = generation;
        this.plainClipboardWritePending = true;
        const write = async () => {
            let wrote = false;
            try {
                if (typeof nw !== 'undefined' && nw.Clipboard) {
                    nw.Clipboard.get().set(text, 'text');
                    wrote = true;
                }
            } catch (error) {
                console.warn('NW.js clipboard write failed:', error);
            }
            try {
                if (!wrote && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(text);
                    wrote = true;
                }
            } catch (error) {
                console.warn('Browser clipboard write failed:', error);
            }
            return wrote;
        };
        const queued = (this._clipboardWriteQueue || Promise.resolve()).catch(() => false).then(write);
        const result = queued.then(wrote => {
            if (generation === this.plainClipboardGeneration) this.plainClipboardWritePending = false;
            return wrote;
        });
        this._clipboardWriteQueue = result;
        return result;
    }

    async readPlainClipboardText() {
        if (this.plainClipboardWritePending) return this.plainTextClipboard || '';
        try {
            if (typeof nw !== 'undefined' && nw.Clipboard) return nw.Clipboard.get().get('text') || '';
        } catch (error) {
            console.warn('NW.js clipboard read failed:', error);
        }
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) return await navigator.clipboard.readText();
        } catch (error) {
            console.warn('Browser clipboard read failed:', error);
        }
        return this.plainTextClipboard || '';
    }

    async writeTypeClipboard(names) {
        this.typeClipboard = names.map(name => String(name ?? ''));
        const text = this.typeClipboard.join('\n');
        this.typeClipboardText = text;
        this.typeClipboardUseInternal = true;
        const generation = (this.typeClipboardGeneration || 0) + 1;
        this.typeClipboardGeneration = generation;
        const wrote = await this.writePlainClipboardText(text);
        if (generation === this.typeClipboardGeneration) this.typeClipboardUseInternal = !wrote;
        return wrote;
    }

    async readTypeClipboard() {
        if (this.plainClipboardWritePending) {
            if (this.plainTextClipboard === this.typeClipboardText && Array.isArray(this.typeClipboard)) return this.typeClipboard.slice();
            return this.normalizeTypeClipboardText(this.plainTextClipboard || '');
        }
        if (this.typeClipboardUseInternal && this.plainTextClipboard === this.typeClipboardText && Array.isArray(this.typeClipboard)) {
            this.typeClipboardUseInternal = false;
            return this.typeClipboard.slice();
        }
        let text = null;
        let readSystemClipboard = false;
        try {
            if (typeof nw !== 'undefined' && nw.Clipboard) {
                text = nw.Clipboard.get().get('text');
                readSystemClipboard = true;
            }
        } catch (error) {
            console.warn('NW.js type clipboard read failed:', error);
        }
        try {
            if (!readSystemClipboard && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
                text = await navigator.clipboard.readText();
                readSystemClipboard = true;
            }
        } catch (error) {
            console.warn('Browser type clipboard read failed:', error);
        }
        if (readSystemClipboard) {
            if (text === this.typeClipboardText && Array.isArray(this.typeClipboard)) return this.typeClipboard.slice();
            return this.normalizeTypeClipboardText(text || '');
        }
        if (this.plainTextClipboard === this.typeClipboardText && Array.isArray(this.typeClipboard)) return this.typeClipboard.slice();
        return this.normalizeTypeClipboardText(this.plainTextClipboard || '');
    }

    //-------------------------------------------------------------------------
    // Terms: the words of battles on the map.

    /**
     * Every word a battle on the map shows that the Terms above do not have,
     * with its stock English: the game shows it unless System.json ›
     * reactorBattle.terms has the project's own. One entry per word of the
     * runtime's tables (ReactorFight.TERMS and the tables beside it, the
     * battle HUD's reasons for a grayed choice, the Action driver's two
     * lines, the Victory interface's labels as `victory` + the label's name).
     */
    static BATTLE_WORDS = {
        wait: 'Wait', endTurn: 'End Turn', auto: 'Auto', overwatch: 'Overwatch',
        mount: 'Mount', dismount: 'Dismount', drive: 'Drive', whyNoRoom: 'No room to get off here', whyNoTurn: 'No room to turn that way',
        grapple: 'Grapple', tipGrapple: '%1: next place to grapple to', tipGrappleMove: '%1 or a teal tile: grapple',
        goalDefeatAll: 'Defeat all enemies', goalSurvive: 'Survive %1 turns', goalDefeatUnit: 'Defeat %1', goal: 'Complete the objective',
        goalEnemiesLeft: 'Enemies left: %1', goalSurviveLeft: 'Survive: %1 turns left', goalSurviveLast: 'Survive: last turn', goalChanged: 'New goal: %1',
        goalLose: 'You lose if your party falls', goalTurn: 'Turn %1',
        menuResume: 'Resume', menuUnits: 'Units', menuGoal: 'Goal', menuControls: 'Controls', menuOptions: 'Options', menuRetreat: 'Retreat', menuBack: 'Back',
        menuThreatShow: 'Show enemy reach', menuThreatHide: 'Hide enemy reach',
        menuPace: 'Enemy turn speed', paceNormal: 'Normal', paceFast: 'Fast', paceSkip: 'Skip to my turn', menuHints: 'Control hints', on: 'On', off: 'Off',
        menuGameOptions: 'Game options', unitDone: 'Done', unitWatch: 'On watch',
        endTurnAsk: '%1 units have not acted.\nEnd the turn?', endTurnAskOne: '1 unit has not acted.\nEnd the turn?', endTurnYes: 'End the turn', endTurnNo: 'Keep playing',
        retreatAsk: 'Leave the battle?', retreatYes: 'Retreat', retreatNo: 'Stay and fight',
        autoAsk: 'Your units act by themselves\nfor the rest of this turn?', autoYes: 'Let them act', autoNo: 'Keep playing',
        fallAsk: '%1 will not survive this fall.\nJump anyway?', fallYes: 'Jump', fallNo: 'Stay', fallLethal: 'Fatal fall',
        tipPick: 'Choose a unit: %1', tipNext: '%1: next unit', tipMenu: '%1: battle menu', tipTurn: '%1 %2: turn the view', tipZoom: 'Mouse wheel: zoom',
        tipAuto: 'Battle menu: Auto plays the turn',
        tipMove: 'Where to move: %1', tipStay: '%1 on its own tile: stay', tipBack: '%1: back', tipUnit: '%1: back to the unit', tipLevel: "%1: the tile's next level", tipFly: '%1: fly higher or lower',
        tipThreat: '%1: show enemy reach',
        tipFace: '%1 %2: turn the unit', tipFaceEnd: 'Pick a facing, then %1', tipUndo: '%1: undo the move', tipWait: "Wait ends this unit's turn",
        tipTarget: 'Choose a target: %1', tipNextTarget: '%1: next target', tipHurry: 'Hold %1 to hurry',
        orClick: '%1 or click', orRightClick: '%1 or right-click',
        whyNoReach: 'Nobody in reach', whyAttack: 'Cannot attack', whySkill: 'No skill to use', whyItem: 'No item to use', whyCost: 'Not enough %1',
        whyUse: 'Cannot be used now', whyRange: 'Out of reach', whyNoTarget: 'No target there',
        unitPlaced: '%1 had no room and was moved', unitsPlaced: '%1 units had no room and were moved', unitNoRoom: '%1 has no room where it stands',
        ctlOk: 'Choose, confirm', ctlCancel: 'Back, battle menu', ctlCursor: 'Move the cursor', ctlNext: 'Next unit or target',
        ctlHurry: 'Hurry the other side', ctlView: 'Turn the view', ctlZoom: 'Zoom', ctlUnit: 'Back to the unit', ctlLevel: "A tile's next level", ctlFace: 'Turn the unit',
        ctlThreat: "Every enemy's reach",
        keyArrows: 'Arrow keys', keyPad: 'D-pad', keyWheel: 'Mouse wheel', keyHold: '%1 (hold)', keyClick: 'Click', keyRightClick: 'Right-click',
        lead: '%1 takes the lead', takeMouse: 'Click to take the mouse',
        victoryTitle: 'Victory!', victoryLevelUpTitle: 'Level Up', victoryRewardsTitle: 'Rewards',
        victoryLevelUp: 'Level Up!', victoryGained: '+%1 %2', victoryMax: 'MAX',
        victoryLearned: 'New skills', victoryMore: '+%1 more',
        victoryGold: 'Gold found', victoryItem: 'Item', victoryKeyItem: 'Key Item', victoryWeapon: 'Weapon', victoryArmor: 'Armor',
        victoryContinue: 'Continue', victoryClose: 'Close', victoryPage: '%1 / %2'
    };

    /**
     * The groups the words are listed under, in order: [id, its heading, the
     * words it takes]. A stock word no group takes is a command's; a word a
     * project stores that the table does not have is listed last.
     */
    static BATTLE_WORD_GROUPS = [
        ['commands', 'db.battleWords.commands', null],
        ['reasons', 'db.battleWords.reasons', /^why[A-Z]/],
        ['goal', 'db.battleWords.goal', /^goal/],
        ['notices', 'db.battleWords.notices', /^units?(?:Placed|NoRoom)$/],
        ['menu', 'db.battleWords.menu', /^(?:menu|pace|unit|endTurn|retreat|escape|auto|fall)[A-Z]|^(?:on|off)$/],
        ['tips', 'db.battleWords.tips', /^(?:tip|or)[A-Z]/],
        ['controls', 'db.battleWords.controls', /^(?:ctl|key)[A-Z]/],
        ['action', 'db.battleWords.action', /^(?:lead|takeMouse)$/],
        ['victory', 'db.battleWords.victory', /^victory[A-Z]/],
        ['other', 'db.battleWords.other', null]
    ];

    /** The panel's own words in English; the label manager's keyed tables translate them. */
    static BATTLE_WORD_TEXT = {
        'db.battleWords.stock': 'Stock word',
        'db.battleWords.own': "This game's word",
        'db.battleWords.hint': '%1 and %2 are filled in by the game. \\n starts a new line.',
        'db.battleWords.commands': 'Commands',
        'db.battleWords.reasons': 'Grayed choices',
        'db.battleWords.goal': 'Goal',
        'db.battleWords.notices': 'Notices',
        'db.battleWords.menu': 'Battle menu',
        'db.battleWords.tips': 'Control hints',
        'db.battleWords.controls': 'Controls page',
        'db.battleWords.action': 'Action and First Person',
        'db.battleWords.victory': 'Victory',
        'db.battleWords.other': 'Other words'
    };

    static battleWordText(key) {
        const i18n = typeof window !== 'undefined' ? window.I18n : null;
        const text = i18n && typeof i18n.t === 'function' ? i18n.t(key) : key;
        return text && text !== key ? text : (DatabaseEditorUI.BATTLE_WORD_TEXT[key] || key);
    }

    /** The group a battle word is listed under. */
    static battleWordGroup(key) {
        if (!Object.prototype.hasOwnProperty.call(DatabaseEditorUI.BATTLE_WORDS, key)) return 'other';
        for (const [id, , takes] of DatabaseEditorUI.BATTLE_WORD_GROUPS) if (takes && takes.test(key)) return id;
        return 'commands';
    }

    /** A project's own battle words (System.json › reactorBattle.terms), or an empty table. */
    static battleWordsOf(system) {
        const terms = system && system.reactorBattle && system.reactorBattle.terms;
        return terms && typeof terms === 'object' ? terms : {};
    }

    /**
     * The battle words panel of the Terms page: each word's stock English on
     * the left and as the field's placeholder, the project's own in the field.
     * A line break in a word is written \n.
     */
    battleWordsPanel(system) {
        // One of the panel's own words, written into the opening tag of the element that shows it: the element
        // keeps the word's key, so a change of the editor's language relabels it where it stands.
        const E = DatabaseEditorUI, keyed = key => ` data-i18n="${key}">${rrEscapeHtml(E.battleWordText(key))}`;
        const own = E.battleWordsOf(system), shown = text => rrEscapeHtml(String(text).replace(/\n/g, '\\n'));
        // Under each field, the word as the game shows it: the stock word in the game's language (Terms › Game Language).
        const game = this.gameWords(system), inGame = key => game[E.BATTLE_WORDS[key]] || E.BATTLE_WORDS[key];
        const groups = new Map(E.BATTLE_WORD_GROUPS.map(([id]) => [id, []]));
        for (const key of Object.keys(E.BATTLE_WORDS)) groups.get(E.battleWordGroup(key)).push(key);
        for (const key of Object.keys(own)) if (typeof own[key] === 'string' && E.battleWordGroup(key) === 'other') groups.get('other').push(key);
        const row = key => {
            const known = Object.prototype.hasOwnProperty.call(E.BATTLE_WORDS, key);
            const stock = known ? shown(E.BATTLE_WORDS[key]) : '';
            const id = rrEscapeHtml(key);
            // The placeholder is the game's word, not an editor label: its source is a parameter, so the label pass
            // writes the same English in every language.
            const keep = known ? ` data-i18n-placeholder-source="{word}" data-i18n-text-params="${rrEscapeHtml(JSON.stringify({ word: String(inGame(key)).replace(/\n/g, '\\n') }))}"` : '';
            return `<label class="rr-terms-message-row" title="reactorBattle.terms.${id}${stock ? `: ${stock}` : ''}">
                    <span>${stock || id}</span>
                    <input type="text" class="rr-term-battle-input" data-key="${id}" value="${typeof own[key] === 'string' ? shown(own[key]) : ''}" placeholder="${known ? shown(inGame(key)) : ''}"${keep}>
                </label>`;
        };
        const rows = E.BATTLE_WORD_GROUPS.filter(([id]) => groups.get(id).length).map(([id, heading]) => `
                <div class="rr-terms-message-group"${keyed(heading)}</div>
                ${groups.get(id).map(row).join('')}`).join('');
        return `<section class="rr-terms-panel rr-terms-battle-panel database-section rr-db-fold" data-section-key="battle-words">
                <header class="database-section-header rr-db-fold-header" data-i18n-text-source="Battles on the Map">${rrEscapeHtml(this._tt('Battles on the Map'))}</header>
                <div class="rr-terms-battle-hint"${keyed('db.battleWords.hint')}</div>
                <div class="rr-terms-message-columns"><span${keyed('db.battleWords.stock')}</span><span${keyed('db.battleWords.own')}</span></div>
                <div class="rr-terms-battle-list" data-rr-i18n-skip>${rows}</div>
            </section>`;
    }

    /** The battle words' fields: each stores its word as it is typed and has the text fields' own menu. */
    wireBattleWords(container, system) {
        container.querySelectorAll('.rr-term-battle-input').forEach(input => {
            input.addEventListener('input', () => this.setBattleWord(system, input.dataset.key, input.value));
            this.attachTextFieldContextMenu(input);
        });
    }

    /** The built-in words of the game's language (js/text/<language>.json), by their English; {} for English. */
    gameWords(system) {
        const W = typeof RRReactorWords !== 'undefined' ? RRReactorWords : null;
        return W ? W.builtIn(this.currentProject?.path, W.languageOf(system && system.locale)) : {};
    }

    /**
     * Terms › RPG Reactor's Words: the game's language, which picks the built-in words of RPG Reactor's own
     * screens, and a field over each of those words for the project's own (System.json `reactorTexts`).
     */
    reactorWordsPanel(system) {
        const W = typeof RRReactorWords !== 'undefined' ? RRReactorWords : null;
        if (!W) return '';
        const tt = text => rrEscapeHtml(this._tt(text));
        const language = W.languageOf(system.locale);
        const languages = typeof RR_LANGUAGES !== 'undefined' ? RR_LANGUAGES : W.LANGUAGES.map(id => ({ id, nativeName: id }));
        const options = W.LANGUAGES.map(id => {
            const entry = languages.find(item => item.id === id) || { nativeName: id };
            return `<option value="${id}"${id === language ? ' selected' : ''}>${rrEscapeHtml(entry.nativeName || id)}</option>`;
        });
        // A locale of a language the game has no words in is kept as the project has it.
        if (!language) options.push(`<option value="" selected>${rrEscapeHtml(String(system.locale || ''))}</option>`);
        const own = system.reactorTexts && typeof system.reactorTexts === 'object' ? system.reactorTexts : {};
        const game = this.gameWords(system);
        const rows = W.GROUPS.map(([heading, words]) => `
                <div class="rr-terms-message-group">${tt(heading)}</div>
                ${words.map(word => `<label class="rr-terms-message-row" title="${rrEscapeHtml(word)}">
                    <span>${rrEscapeHtml(word)}</span>
                    <input type="text" class="rr-term-reactor-input" data-word="${rrEscapeHtml(word)}" value="${rrEscapeHtml(typeof own[word] === 'string' ? own[word] : '')}" placeholder="${rrEscapeHtml(game[word] || word)}">
                </label>`).join('')}`).join('');
        return `<section class="rr-terms-panel rr-terms-battle-panel rr-terms-reactor-panel database-section rr-db-fold" data-section-key="reactor-words">
                <header class="database-section-header rr-db-fold-header">${tt("RPG Reactor's Words")}</header>
                <label class="rr-terms-reactor-language"><span>${tt('Game Language')}</span><select class="rr-term-reactor-language">${options.join('')}</select></label>
                <div class="rr-terms-battle-hint">${tt("The language of RPG Reactor's own screens in this game: signing in and chat online, the character creator, the options and quest log it adds, map battles and the victory screen. Your database's words stay as you write them. Type over any word below to use your own.")}</div>
                <div class="rr-terms-message-columns"><span>${tt('Built in')}</span><span>${tt('Your words')}</span></div>
                <div class="rr-terms-battle-list" data-rr-i18n-skip>${rows}</div>
            </section>`;
    }

    wireReactorWords(container, system) {
        const W = typeof RRReactorWords !== 'undefined' ? RRReactorWords : null;
        if (!W) return;
        container.querySelectorAll('.rr-term-reactor-input').forEach(input => {
            input.addEventListener('input', () => {
                W.setOwn(system, input.dataset.word, input.value);
                this._markDatabaseMutation();
            });
            this.attachTextFieldContextMenu(input);
        });
        const select = container.querySelector('.rr-term-reactor-language');
        if (select) select.addEventListener('change', () => {
            if (!select.value) return;
            system.locale = W.LOCALES[select.value] || system.locale;
            this._markDatabaseMutation();
            // The built-in words shown under each field follow the language, here and in the map battles' list.
            const game = this.gameWords(system);
            container.querySelectorAll('.rr-term-reactor-input').forEach(input => { input.placeholder = game[input.dataset.word] || input.dataset.word; });
            container.querySelectorAll('.rr-term-battle-input').forEach(input => {
                const stock = DatabaseEditorUI.BATTLE_WORDS[input.dataset.key];
                if (typeof stock !== 'string') return;
                const word = String(game[stock] || stock).replace(/\n/g, '\\n');
                input.setAttribute('data-i18n-text-params', JSON.stringify({ word }));
                input.placeholder = word;
            });
        });
    }

    /**
     * Stores a battle word as the project's own; a field that is empty or
     * holds only spaces goes back to the stock word and stores nothing.
     * \n typed in the field is a line break.
     */
    setBattleWord(system, key, text) {
        // (The battle settings' own editor keeps settings that are back as the Database found them reading as they did.)
        const settings = this.system1Editor && typeof this.system1Editor.settleBattle === 'function' ? this.system1Editor : null;
        const found = settings ? settings.battleAsFound(system) : null;
        const value = String(text == null ? '' : text).replace(/\\n/g, '\n');
        const battle = system.reactorBattle && typeof system.reactorBattle === 'object' ? system.reactorBattle : null;
        if (value.trim()) {
            const target = battle || (system.reactorBattle = {});
            if (!target.terms || typeof target.terms !== 'object') target.terms = {};
            target.terms[key] = value;
        } else if (battle && battle.terms && typeof battle.terms === 'object') {
            delete battle.terms[key];
            if (!Object.keys(battle.terms).length) delete battle.terms;
            if (!Object.keys(battle).length) delete system.reactorBattle;
        }
        if (found) settings.settleBattle(system, found);
        this._markDatabaseMutation();
    }

    /**
     * Show Terms editor (Basic, Commands, Parameters)
     */
    showTermsEditor() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const system = this.databaseManager.getSystem();
        if (!system || !system.terms) {
            RRDialog.alert(tt('Terms data not loaded'), { title: this._dbTitle('terms', 'Terms'), kind: 'error' });
            return;
        }

        const { detailEl } = this.prepareDatabaseSection('terms', this._dbTitle('terms', 'Terms'), { showListPanel: false });
        const terms = system.terms;
        const arrays = {
            basic: [
                'Level', 'Level (Abbreviation)', 'HP', 'HP (Abbreviation)',
                'MP', 'MP (Abbreviation)', 'TP', 'TP (Abbreviation)',
                'EXP', 'EXP (Abbreviation)'
            ],
            params: [
                'Max HP', 'Max MP', 'Attack', 'Defense', 'Magic Attack',
                'Magic Defense', 'Agility', 'Luck', 'Hit', 'Evasion'
            ],
            commands: [
                'Fight', 'Escape', 'Attack', 'Guard', 'Item', 'Skill', 'Equip',
                'Status', 'Formation', 'Save', 'Game End', 'Options', 'Weapon',
                'Armor', 'Key Item', 'Equip', 'Optimize', 'Clear', 'New Game',
                'Continue', '(Reserved)', 'To Title', 'Cancel', '(Reserved)', 'Buy', 'Sell'
            ]
        };
        const messageGroups = [
            { label: 'Options Menu', fields: [
                ['alwaysDash', 'Always Dash'], ['commandRemember', 'Command Remember'], ['touchUI', 'Touch UI']
            ]},
            { label: 'Audio Volume', fields: [
                ['bgmVolume', 'BGM Volume'], ['bgsVolume', 'BGS Volume'], ['meVolume', 'ME Volume'], ['seVolume', 'SE Volume']
            ]},
            { label: 'Menu & Save / Load', fields: [
                ['possession', 'Possession'], ['expTotal', 'EXP Total'], ['expNext', 'EXP To Next'],
                ['saveMessage', 'Save Message'], ['loadMessage', 'Load Message'], ['file', 'File'],
                ['autosave', 'Autosave'], ['partyName', 'Party Name']
            ]},
            { label: 'Battle Flow', fields: [
                ['emerge', 'Enemy Emerge'], ['preemptive', 'Preemptive Attack'], ['surprise', 'Surprise Attack'],
                ['escapeStart', 'Escape Start'], ['escapeFailure', 'Escape Failure'], ['victory', 'Victory'],
                ['defeat', 'Defeat'], ['obtainExp', 'Obtain EXP'], ['obtainGold', 'Obtain Gold'],
                ['obtainItem', 'Obtain Item'], ['levelUp', 'Level Up'], ['obtainSkill', 'Obtain Skill'],
                ['useItem', 'Use Item']
            ]},
            { label: 'Battle Damage', fields: [
                ['criticalToEnemy', 'Critical To Enemy'], ['criticalToActor', 'Critical To Actor'],
                ['actorDamage', 'Actor Damage'], ['actorRecovery', 'Actor Recovery'], ['actorGain', 'Actor Gain'],
                ['actorLoss', 'Actor Loss'], ['actorDrain', 'Actor Drain'], ['actorNoDamage', 'Actor No Damage'],
                ['actorNoHit', 'Actor No Hit'], ['enemyDamage', 'Enemy Damage'], ['enemyRecovery', 'Enemy Recovery'],
                ['enemyGain', 'Enemy Gain'], ['enemyLoss', 'Enemy Loss'], ['enemyDrain', 'Enemy Drain'],
                ['enemyNoDamage', 'Enemy No Damage'], ['enemyNoHit', 'Enemy No Hit']
            ]},
            { label: 'Battle Effects', fields: [
                ['evasion', 'Evasion'], ['magicEvasion', 'Magic Evasion'], ['magicReflection', 'Magic Reflection'],
                ['counterAttack', 'Counter Attack'], ['substitute', 'Substitute'], ['buffAdd', 'Buff Add'],
                ['debuffAdd', 'Debuff Add'], ['buffRemove', 'Buff Remove'], ['actionFailure', 'Action Failure']
            ]}
        ];

        Object.entries(arrays).forEach(([key, labels]) => {
            if (!Array.isArray(terms[key])) terms[key] = [];
            while (terms[key].length < labels.length) terms[key].push('');
        });
        if (!terms.messages || typeof terms.messages !== 'object') terms.messages = {};

        // A title screen or main menu handed to a User Interface keeps the words it was built with (the stock
        // interfaces copy them once, StockInterfaces.term). A command word that only those screens show is greyed
        // while every screen that shows it is an interface; Item, Skill and Game End stay, since battles read them.
        const S1 = typeof DatabaseSystem1Editor !== 'undefined' ? DatabaseSystem1Editor : null;
        const interfaces = this.databaseManager.data?.userInterfaces;
        const boundScenes = {};
        for (const role of ['title', 'menu']) boundScenes[role] = S1 ? S1.boundInterface(system, interfaces, role) : null;
        const boundRoles = Object.keys(boundScenes).filter(role => boundScenes[role]);
        const lockedCommand = index => {
            const shownBy = DatabaseEditorUI.SCENE_ONLY_COMMAND_WORDS[index];
            return shownBy && shownBy.every(role => boundScenes[role]) ? shownBy.map(role => S1.boundLine(role, boundScenes[role])).join(' ') : '';
        };
        const commandNotes = boundRoles.map(role => S1.boundNote(role, boundScenes[role], ' grid-column: 1 / -1;')).join('');

        const renderArrayFields = (category, labels, className = '') => labels.map((label, index) => {
            const locked = category === 'commands' ? lockedCommand(index) : '';
            return `
            <label class="rr-term-field ${className}" title="${rrEscapeHtml(locked || tt(label))}"${locked ? ' style="opacity: 0.5;"' : ''}>
                <span>${tt(label)}</span>
                <input type="text" class="database-field-value rr-term-input" data-category="${category}" data-index="${index}" value="${rrEscapeHtml(terms[category][index] || '')}" placeholder="${tt('(empty)')}"${locked ? ' disabled' : ''}>
            </label>
        `; }).join('');

        const messagesHtml = messageGroups.map(group => `
            <div class="rr-terms-message-group">${tt(group.label)}</div>
            ${group.fields.map(([key, label]) => `
                <label class="rr-terms-message-row" title="${rrEscapeHtml(tt(label))}">
                    <span>${tt(label)}</span>
                    <input type="text" class="rr-term-message-input" data-key="${key}" value="${rrEscapeHtml(terms.messages[key] || '')}" placeholder="${tt('(empty)')}">
                </label>
            `).join('')}
        `).join('');

        detailEl.innerHTML = `
            <div class="rr-terms-workspace">
                <div class="rr-terms-left">
                    <div class="rr-terms-top-grid">
                        <section class="rr-terms-panel database-section rr-db-fold" data-section-key="basic">
                            <header class="database-section-header rr-db-fold-header">${tt('Basic Statuses')}</header>
                            <div class="database-section-content rr-terms-fields rr-terms-fields-two">${renderArrayFields('basic', arrays.basic)}</div>
                        </section>
                        <section class="rr-terms-panel database-section rr-db-fold" data-section-key="params">
                            <header class="database-section-header rr-db-fold-header">${tt('Parameters')}</header>
                            <div class="database-section-content rr-terms-fields rr-terms-fields-two">${renderArrayFields('params', arrays.params)}</div>
                        </section>
                    </div>
                    <section class="rr-terms-panel rr-terms-commands-panel database-section rr-db-fold" data-section-key="commands">
                        <header class="database-section-header rr-db-fold-header">${tt('Commands')}</header>
                        <div class="database-section-content rr-terms-fields rr-terms-fields-four">${commandNotes}${renderArrayFields('commands', arrays.commands)}</div>
                    </section>
                    ${this.battleWordsPanel(system)}
                    ${this.reactorWordsPanel(system)}
                </div>
                <section class="rr-terms-panel rr-terms-messages-panel database-section rr-db-fold" data-section-key="messages">
                    <header class="database-section-header rr-db-fold-header">${tt('Messages')}</header>
                    <div class="rr-terms-message-columns"><span>${tt('Type')}</span><span>${tt('Text')}</span></div>
                    <div class="rr-terms-message-list">${messagesHtml}</div>
                </section>
            </div>
        `;

        detailEl.querySelectorAll('.rr-term-input').forEach(input => {
            input.addEventListener('input', () => {
                terms[input.dataset.category][Number(input.dataset.index)] = input.value;
            });
            this.attachTextFieldContextMenu(input);
        });
        detailEl.querySelectorAll('.rr-term-message-input').forEach(input => {
            input.addEventListener('input', () => {
                terms.messages[input.dataset.key] = input.value;
            });
            this.attachTextFieldContextMenu(input);
        });
        this.wireBattleWords(detailEl, system);
        this.wireReactorWords(detailEl, system);
        S1?.wireBoundNotes(detailEl, this);
        this.refreshDatabaseSections();
    }

}

/**
 * The command words (by their place in System.json terms.commands) that only the stock title screen and main
 * menu show, and which of the two: Equip, Status, Formation, Save, Options, New Game, Continue. Item, Skill and
 * Game End are not here: the battle commands read them too.
 */
DatabaseEditorUI.SCENE_ONLY_COMMAND_WORDS = { 6: ['menu'], 7: ['menu'], 8: ['menu'], 9: ['menu'], 11: ['title', 'menu'], 18: ['title'], 19: ['title'] };

/** Database sections whose records can bind a 3D model (Database.r3d.json). */
DatabaseEditorUI.MODEL_BINDING_TYPES = ['actors', 'enemies', 'weapons', 'armors', 'items'];

// Export for use in main.js
if (typeof module !== 'undefined' && module.exports) {
    module.exports = DatabaseEditorUI;
}
