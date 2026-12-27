// RPG Reactor - Project Controller
// Handles project lifecycle: creating, opening, saving, closing projects

class ProjectController {
    // Legacy integrations retain access to the same preview manager.
    get videoSurfacePreviewManager() { return this.mediaSurfacePreviewManager; }
    set videoSurfacePreviewManager(value) { this.mediaSurfacePreviewManager = value; }

    // Atomic write for project data: write a temp sibling then rename over
    // the destination, so a crash/kill/full-disk mid-write can never destroy
    // the previous good file. Falls back to a plain write when the fs
    // implementation has no renameSync (test mocks, web host shims).
    _writeFileAtomic(fs, filePath, data, options) {
        const atomic = (typeof window !== 'undefined' && window.RRWriteFileAtomicSync) || null;
        if (atomic && fs && typeof fs.renameSync === 'function') {
            atomic(fs, filePath, data, options);
        } else {
            fs.writeFileSync(filePath, data, options);
        }
    }

    constructor(projectManager, databaseManager, uiManager) {
        this.projectManager = projectManager;
        this.databaseManager = databaseManager;
        this.uiManager = uiManager;
        this.currentProject = null;
        this.projectLoaded = false;
        this.lastLoadedProjectPath = null; // Track which project components are loaded for
        this.projectLockPath = null;
        this.projectLockToken = null;
        this.savedProjectState = null;
        this.savedMapInfosState = null;
        this.allowApplicationClose = false;
        this.applicationCloseRequest = null;
        this._mapLoadRequest = 0;

        // References to be set by main app
        this.app = null;
        this.tilemapManager = null;
        this.regionManager = null;
        this.object3DManager = null;
        this.mapEditor = null;
        this.tilesetPaletteViewer = null;
        this.eventManager = null;

        if (typeof window !== 'undefined') {
            window.addEventListener('beforeunload', (event) => {
                if (this.allowApplicationClose) {
                    this.releaseProjectLock();
                    return;
                }
                if (this.hasUnsavedChanges()) {
                    event.preventDefault();
                    event.returnValue = '';
                    return '';
                }
                this.releaseProjectLock();
            });
            window.addEventListener('rr-language-changed', () => this.updateWindowTitle());
            if (typeof nw !== 'undefined') {
                const win = nw.Window?.get?.();
                win?.on?.('minimize', () => { this._windowMinimized = true; });
                win?.on?.('maximize', () => { this._windowMinimized = false; this._windowMaximized = true; });
                win?.on?.('restore', () => {
                    // Up from minimized is not down from maximized: that window goes back to full size.
                    if (!this._windowMinimized) this._windowMaximized = false;
                    this._windowMinimized = false;
                });
            }
        }
    }

    updateWindowTitle() {
        const appTitle = (typeof window !== 'undefined' && window.I18n)
            ? window.I18n.t('app.title')
            : 'RPG Reactor';
        const gameTitle = this.currentProject
            ? (this.databaseManager.data.system?.gameTitle || this.currentProject.name || '')
            : '';
        const title = gameTitle ? `${appTitle} | ${gameTitle}` : appTitle;
        if (typeof document !== 'undefined') document.title = title;
        if (typeof nw !== 'undefined') nw.Window.get().title = title;
        // Frameless compatibility mode (Wine/Proton) replaces the native
        // titlebar with our own, which is not driven by document.title — it has
        // to be written here or it keeps whatever it was built with.
        ProjectController.updateCompatibilityTitlebar(title);
    }

    /** Mirror the window title into the compat titlebar, when one is present. */
    static updateCompatibilityTitlebar(title) {
        if (typeof document === 'undefined') return;
        const label = document.querySelector('#compat-titlebar .compat-titlebar-title');
        if (label) label.textContent = title;
    }

    getProjectLockPath(projectPath) {
        if (typeof nw === 'undefined') return null;
        const path = require('path');
        return path.join(projectPath, '.rpgreactor.lock');
    }

    getProjectOpenLogPath() {
        if (typeof nw === 'undefined') return null;

        const path = require('path');
        const os = require('os');
        const basePath = nw.App?.dataPath || path.join(os.homedir(), '.config', 'rpg-reactor');
        return path.join(basePath, 'project-open.log');
    }

    logProjectOpen(stage, details = {}) {
        if (typeof nw === 'undefined') return;

        try {
            const fs = require('fs');
            const path = require('path');
            const logPath = this.getProjectOpenLogPath();
            if (!logPath) return;

            fs.mkdirSync(path.dirname(logPath), { recursive: true });
            fs.appendFileSync(logPath, `${new Date().toISOString()} ${stage} ${JSON.stringify(details)}\n`);
        } catch (error) {
            console.warn('Could not write project-open log:', error);
        }
    }

    isProcessRunning(pid) {
        if (!pid || typeof process === 'undefined') return false;
        try {
            process.kill(pid, 0);
            return true;
        } catch (error) {
            return error && error.code === 'EPERM';
        }
    }

    /**
     * Whether the editor that wrote a lock still runs. A pid alone cannot say after a restart: the number is
     * handed out again, so a lock written before this boot belongs to nobody, whoever holds its pid now.
     */
    projectLockOwnerLives(lock) {
        if (!this.isProcessRunning(lock.pid)) return false;
        try {
            const bootedAt = Date.now() - require('os').uptime() * 1000;
            const openedAt = Date.parse(lock.openedAt);
            // Ten seconds of grace for a clock corrected at startup.
            if (Number.isFinite(openedAt) && Number.isFinite(bootedAt) && openedAt < bootedAt - 10000) return false;
        } catch (error) { /* no uptime to read: the pid's word stands */ }
        return true;
    }

    acquireProjectLock(projectPath) {
        if (typeof nw === 'undefined') return true;

        const fs = require('fs');
        const crypto = require('crypto');
        const lockPath = this.getProjectLockPath(projectPath);
        if (this.projectLockPath === lockPath && this.projectLockToken) {
            try {
                if (this._readProjectLock(fs, lockPath).token === this.projectLockToken) return true;
            } catch (error) {
                return this._rejectProjectLock(projectPath, error);
            }
        }

        const token = crypto.randomBytes(32).toString('hex');
        const lockData = JSON.stringify({
            app: 'RPG Reactor',
            pid: process.pid,
            token,
            openedAt: new Date().toISOString(),
            project: this._projectLockFolder(projectPath)
        }, null, 2);

        for (let attempt = 0; attempt < 2; attempt++) {
            let fd = null;
            try {
                const constants = fs.constants || {};
                const flags = constants.O_WRONLY !== undefined
                    ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW || 0)
                    : 'wx';
                fd = fs.openSync(lockPath, flags, 0o600);
                fs.writeFileSync(fd, lockData, 'utf8');
                if (fs.fsyncSync) fs.fsyncSync(fd);
                fs.closeSync(fd);
                fd = null;

                const previousLockPath = this.projectLockPath;
                const previousLockToken = this.projectLockToken;
                this.projectLockPath = lockPath;
                this.projectLockToken = token;
                if (previousLockPath && previousLockPath !== lockPath) {
                    this.releaseProjectLock(previousLockPath, previousLockToken);
                }
                return true;
            } catch (error) {
                if (fd !== null) {
                    try { fs.closeSync(fd); } catch (closeError) { /* ignore */ }
                    try { fs.unlinkSync(lockPath); } catch (cleanupError) { /* ignore */ }
                }
                if (error?.code !== 'EEXIST') return this._rejectProjectLock(projectPath, error);

                let lock;
                try {
                    lock = this._readProjectLock(fs, lockPath);
                } catch (readError) {
                    // A lock that does not read as one and has not changed for a while is left from a crash or
                    // a damaged copy: nobody holds it. A fresh one may still be being written.
                    if (!readError?.malformed || !(Date.now() - readError.mtimeMs > 10000)) {
                        return this._rejectProjectLock(projectPath, readError);
                    }
                    try {
                        if (!this._unlinkMalformedProjectLock(fs, lockPath, readError.text)) {
                            return this._rejectProjectLock(projectPath, new Error('Project lock changed during stale-lock recovery.'));
                        }
                    } catch (recoveryError) {
                        return this._rejectProjectLock(projectPath, recoveryError);
                    }
                    continue;
                }
                if (this.projectLockOwnerLives(lock) && !this._projectLockCopied(lock, projectPath)) {
                    return this._rejectProjectLock(projectPath, null, true);
                }
                try {
                    if (!this._unlinkProjectLockIfToken(fs, lockPath, lock.token)) {
                        return this._rejectProjectLock(projectPath, new Error('Project lock changed during stale-lock recovery.'));
                    }
                } catch (recoveryError) {
                    return this._rejectProjectLock(projectPath, recoveryError);
                }
            }
        }
        return this._rejectProjectLock(projectPath, new Error('Could not acquire project lock.'));
    }

    /** The folder a lock names: the real path, so a link to a project names the project itself. */
    _projectLockFolder(projectPath) {
        const path = require('path');
        let folder = path.resolve(projectPath);
        try { folder = require('fs').realpathSync.native(folder); } catch (error) { /* not there yet: as given */ }
        return process.platform === 'win32' ? folder.toLowerCase() : folder;
    }

    /**
     * Whether a lock came along when its project folder was copied: it names another folder, so the editor
     * holding it has that one open, not this one. Locks written before the folder was recorded cannot say.
     */
    _projectLockCopied(lock, projectPath) {
        return typeof lock.project === 'string' && lock.project !== this._projectLockFolder(projectPath);
    }

    _readProjectLock(fs, lockPath) {
        const constants = fs.constants || {};
        const flags = constants.O_RDONLY !== undefined
            ? constants.O_RDONLY | (constants.O_NOFOLLOW || 0)
            : 'r';
        let fd = null;
        try {
            fd = fs.openSync(lockPath, flags);
            const stat = fs.fstatSync(fd);
            if (!stat.isFile()) throw new Error('Project lock is not a regular file.');
            const text = fs.readFileSync(fd, 'utf8');
            let lock = null;
            try { lock = JSON.parse(text); } catch (parseError) { lock = null; }
            if (!lock || lock.app !== 'RPG Reactor' || !Number.isInteger(lock.pid) || lock.pid <= 0 ||
                typeof lock.token !== 'string' || !/^[a-f0-9]{64}$/.test(lock.token) ||
                typeof lock.openedAt !== 'string' || !Number.isFinite(Date.parse(lock.openedAt))) {
                throw Object.assign(new Error('Project lock is malformed.'), { malformed: true, text, mtimeMs: stat.mtimeMs });
            }
            return lock;
        } finally {
            if (fd !== null) fs.closeSync(fd);
        }
    }

    /** Remove a malformed lock, only while it still holds the text it was read with. */
    _unlinkMalformedProjectLock(fs, lockPath, text) {
        try {
            this._readProjectLock(fs, lockPath);
            return false;
        } catch (error) {
            if (!error?.malformed || error.text !== text) return false;
        }
        fs.unlinkSync(lockPath);
        return true;
    }

    _unlinkProjectLockIfToken(fs, lockPath, token) {
        const current = this._readProjectLock(fs, lockPath);
        if (current.token !== token) return false;
        fs.unlinkSync(lockPath);
        return true;
    }

    _rejectProjectLock(projectPath, error, live = false) {
        if (error) console.warn('Could not acquire project lock:', error);
        const message = live
            ? this._tt('This project is already open in another RPG Reactor instance.')
            : this._tt('The project lock could not be verified. The project was not opened.');
        if (typeof RRDialog !== 'undefined') {
            RRDialog.alert(message + `\n\n${projectPath}`, { title: this._t('menu.openProject'), kind: live ? 'warning' : 'error' });
        }
        return false;
    }

    releaseProjectLock(lockPath = this.projectLockPath, token = this.projectLockToken) {
        if (!lockPath || typeof nw === 'undefined') return;

        try {
            const fs = require('fs');
            if (token) this._unlinkProjectLockIfToken(fs, lockPath, token);
        } catch (error) {
            if (error?.code !== 'ENOENT') console.warn('Could not release project lock:', error);
        }

        if (lockPath === this.projectLockPath) {
            this.projectLockPath = null;
            this.projectLockToken = null;
        }
    }

    captureProjectOwnership() {
        if (!this.projectLoaded || !this.currentProject?.path) return null;
        const path = this.projectManager?.path || require('path');
        const fs = this.projectManager?.fs || require('fs');
        let canonicalRoot = path.resolve(this.currentProject.path);
        if (typeof nw !== 'undefined' && typeof fs.realpathSync === 'function') {
            canonicalRoot = fs.realpathSync(canonicalRoot);
        }
        return {
            project: this.currentProject,
            projectPath: this.currentProject.path,
            canonicalRoot,
            lockPath: this.projectLockPath,
            lockToken: this.projectLockToken
        };
    }

    verifyProjectOwnership(snapshot, options = {}) {
        if (!snapshot || !this.projectLoaded || this.currentProject !== snapshot.project
            || this.currentProject?.path !== snapshot.projectPath) {
            throw new Error('The open project changed while the resource operation was in progress.');
        }

        const path = this.projectManager?.path || require('path');
        const fs = this.projectManager?.fs || require('fs');
        let canonicalRoot = path.resolve(this.currentProject.path);
        if (typeof nw !== 'undefined' && typeof fs.realpathSync === 'function') {
            canonicalRoot = fs.realpathSync(canonicalRoot);
        }
        if (canonicalRoot !== snapshot.canonicalRoot) {
            throw new Error('The project folder changed while the resource operation was in progress.');
        }

        if (options.requireWrite && typeof nw !== 'undefined') {
            if (!snapshot.lockPath || !snapshot.lockToken
                || this.projectLockPath !== snapshot.lockPath
                || this.projectLockToken !== snapshot.lockToken) {
                throw new Error('The project write lock is no longer owned by this editor.');
            }
            const lock = this._readProjectLock(fs, snapshot.lockPath);
            if (lock.token !== snapshot.lockToken || lock.pid !== process.pid) {
                throw new Error('The project write lock changed while the resource operation was in progress.');
            }
        }
        return true;
    }

    getLastMapStorageKey() {
        const projectPath = this.currentProject?.path || 'default';
        return `lastMapId:${encodeURIComponent(projectPath)}`;
    }

    /**
     * The project this launch was asked to open (EditorInstanceBroker.projectInArgs), once: a reload of the
     * window keeps the command line, and has to come back to the project open by then.
     */
    takeStartupProject() {
        if (typeof nw === 'undefined' || typeof EditorInstanceBroker === 'undefined') return null;
        const requested = EditorInstanceBroker.projectInArgs(nw.App?.fullArgv || nw.App?.argv);
        if (!requested || sessionStorage.getItem('startupProjectTaken')) return null;
        sessionStorage.setItem('startupProjectTaken', '1');
        return requested;
    }

    /** Whether this window has the project in `folder` open; if so it comes to the front. */
    raiseIfOpen(folder) {
        if (typeof nw === 'undefined' || !this.currentProject?.path) return false;
        if (this._projectLockFolder(this.currentProject.path) !== this._projectLockFolder(folder)) return false;
        try {
            const win = nw.Window.get();
            // Only from minimized, and back to the size it had: restore() takes a maximized window out of full size.
            if (this._windowMinimized) {
                if (this._windowMaximized) win.maximize();
                else win.restore();
            }
            win.show();
            win.focus();
        } catch (error) {
            console.warn('Could not bring the editor to the front:', error);
        }
        return true;
    }

    async checkAutoLoadProject() {
        const webHost = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (webHost?.mode === 'web') {
            const loadedProject = await this.projectManager.loadProject(webHost.projectRoot);
            if (!loadedProject) {
                this.uiManager.updateStatus('Could not load bundled Reactor One project');
                return;
            }
            this.currentProject = loadedProject;
            await this.uiManager.showEditorUI();
            await this.populateProjectUI();
            webHost.applyBrowserUi();
            return;
        }
        const requested = this.takeStartupProject();
        if (requested) {
            this.logProjectOpen('startup-project', { projectPath: requested });
            await this.openProjectAtPath(requested);
            return;
        }

        const lastProjectPath = localStorage.getItem('lastProjectPath');

        if (!lastProjectPath) {
            return;
        }

        this.logProjectOpen('auto-load:start', { projectPath: lastProjectPath });

        if (typeof nw === 'undefined') {
            return;
        }

        const fs = require('fs');

        // Check if the project path still exists
        if (!fs.existsSync(lastProjectPath)) {
            this.logProjectOpen('auto-load:missing-path', { projectPath: lastProjectPath });
            localStorage.removeItem('lastProjectPath');
            return;
        }

        try {
            // Load the project
            const loadedProject = await this.projectManager.loadProject(lastProjectPath);
            this.logProjectOpen('auto-load:loadProject', {
                projectPath: lastProjectPath,
                loaded: !!loadedProject,
                name: loadedProject?.name || null
            });

            if (loadedProject && this.acquireProjectLock(loadedProject.path)) {
                this.currentProject = loadedProject;
                await this.uiManager.showEditorUI();
                await this.populateProjectUI();
            } else {
                this.logProjectOpen('auto-load:failed', { projectPath: lastProjectPath });
                this.uiManager.updateStatus('Failed to load last project');
            }
        } catch (error) {
            console.error(`Error loading last project at ${lastProjectPath}:`, error);
            this.logProjectOpen('auto-load:error', { projectPath: lastProjectPath, error: error.message || String(error) });
            this.uiManager.updateStatus('Error loading last project');
        }
    }

    serializeProjectState() {
        if (!this.currentProject) return null;
        const { path, maps, ...data } = this.currentProject;
        return JSON.stringify(data);
    }

    captureProjectSavedState() {
        this.savedProjectState = this.serializeProjectState();
        this.savedMapInfosState = JSON.stringify(this.currentProject?.maps || []);
    }

    isProjectDirty() {
        if (!this.currentProject || this.savedProjectState === null) return false;
        return this.serializeProjectState() !== this.savedProjectState
            || JSON.stringify(this.currentProject.maps || []) !== this.savedMapInfosState;
    }

    hasUnsavedChanges(scope = 'project') {
        const mapDirty = !!this.tilemapManager?.isMapDirty?.();
        if (scope === 'map') return mapDirty;
        if (!this.currentProject) return false;
        return mapDirty || this.isProjectDirty() || !!this.databaseManager?.isDirty?.() || this._pluginsDirty()
            || !!(typeof window !== 'undefined' && window.reactor?.databaseEditorUI?.hasPendingPageWork?.());
    }

    /** The Plugin Manager's list edited and not yet saved (it keeps its own Save Changes). */
    _pluginsDirty() {
        const plugins = typeof window !== 'undefined' ? window.reactor?.pluginManager : null;
        return !!plugins?.isDirty?.();
    }

    /** A save problem, said through the editor's themed dialog. */
    async _alertSaveProblem(message) {
        const text = this._tt(message);
        if (this.uiManager?.showAlert) {
            await this.uiManager.showAlert(this._tt('Save'), text);
        } else if (typeof RRDialog !== 'undefined') {
            await RRDialog.alert(text, { title: this._tt('Save'), kind: 'error' });
        }
    }

    async confirmUnsavedChanges(scope = 'project') {
        // The event window's edits not yet applied are asked about first, as a map change asks (Exit, Close, New,
        // Open quit or left them behind without a word); Cancel there stops the whole action.
        if (scope === 'project') {
            const eventEditor = this.eventManager?.eventEditor;
            if (eventEditor?.closeForMapChange && !await eventEditor.closeForMapChange({ ask: true })) return false;
            const forge = typeof window !== 'undefined' ? window.reactor?.forgeManager : null;
            if (forge?._holdsWork?.() && !await forge._confirmDiscard()) return false;
        }
        if (!this.hasUnsavedChanges(scope)) return true;

        const subject = scope === 'map' ? this._tt(this.tilemapManager?.currentMap?.rrWorkshop ? 'this structure' : 'this map') : this._tt('the project');
        let decision;
        if (this.uiManager?.promptUnsavedChanges) {
            decision = await this.uiManager.promptUnsavedChanges(subject);
        } else if (typeof RRDialog === 'undefined') {
            // Nothing can ask: the changes are kept and the action does not go on.
            decision = 'cancel';
        } else if (await RRDialog.confirm(`${this._tt('There are unsaved changes in')} ${subject}. ${this._tt('Save them now?')}`, {
            title: this._tt('Unsaved Changes'), ok: this._tt('Save'), cancel: this._tt('Discard Changes')
        })) {
            decision = 'save';
        } else {
            // Not saving is not yet discarding: that is asked by name, and starts on Cancel.
            decision = await RRDialog.confirm(`${this._tt('Discard the unsaved changes in')} ${subject}?`, {
                title: this._tt('Unsaved Changes'), ok: this._tt('Discard Changes'), danger: true
            }) ? 'discard' : 'cancel';
        }

        if (decision === 'save') {
            if (scope === 'map') {
                const saved = this.tilemapManager?.saveMap?.() === true;
                if (!saved) await this._alertSaveProblem('The map could not be saved. The current view will remain open.');
                return saved;
            }
            // (The Plugin Manager's edits and the Database page's own work are part of the whole save.)
            return await this.saveAll();
        }
        return decision === 'discard';
    }

    async closeProject() {
        if (!this.projectLoaded) return;
        if (!await this.confirmUnsavedChanges()) return;

        if (typeof window !== 'undefined') window.reactor?.claimMapTool?.('none');
        // Its editor plugins are told first, while the project is still there to read.
        if (typeof window !== 'undefined') await window.RREditorPlugins?.unloadAll?.();
        this.mediaSurfacePreviewManager?.beforeMapChange?.();
        if (typeof this.disableMap3DView === 'function') await this.disableMap3DView();
        this.modelPropsManager?.preview2D?.destroy();
        this.lightingManager?.setActive(false);
        this.lightingManager?._stopTicking();
        this.lightingManager?._destroyOverlay();
        this.releaseProjectLock();
        if (this.tilemapManager) this.tilemapManager.destroy();
        this.tilemapManager = null;
        this.lastLoadedProjectPath = null;
        this.currentProject = null;
        this.savedProjectState = null;
        this.savedMapInfosState = null;

        // Don't clear the saved path - keep it for next session
        // localStorage.removeItem('lastProjectPath');

        this._notifyProjectChanged();
        this.uiManager.showWelcomeScreen();
        this.projectLoaded = false;
        this.updateWindowTitle();
    }

    requestApplicationClose() {
        if (this.applicationCloseRequest) return this.applicationCloseRequest;
        this.applicationCloseRequest = (async () => {
            if (!await this.confirmUnsavedChanges()) return false;
            if (typeof nw === 'undefined') return false;
            this.allowApplicationClose = true;
            this.releaseProjectLock();
            // Closing only the main window strands pop-outs whose handlers live in it.
            // The unsaved-changes decision is complete: quit this editor instance and all its windows.
            nw.App.quit();
            return true;
        })();
        this.applicationCloseRequest.then(result => {
            if (!result) this.applicationCloseRequest = null;
        });
        return this.applicationCloseRequest;
    }

    /** Drop project-bound tool state when the open project changes. */
    _notifyProjectChanged() {
        try {
            const reactor = typeof window !== 'undefined' ? window.reactor : null;
            const forge = reactor?.forgeManager || null;
            if (forge && typeof forge.onProjectChanged === 'function') forge.onProjectChanged();
            reactor?.pluginManager?.onProjectChanged?.();
            const resources = reactor?.resourceManager || null;
            if (resources && typeof resources.onProjectChanged === 'function') resources.onProjectChanged();
            this.mediaSurfacePreviewManager?.onProjectChanged?.();
            this.modelPropsManager?.onProjectChanged?.();
            // The Database window belongs to the project it opened on: left open across a change of
            // project, its Cancel put the first project's data back over the second's, and the next
            // save wrote it into the second project's files.
            reactor?.databaseEditorUI?.setCurrentProject?.(this.currentProject || null);
            // Event model previews cache by model name alone; two projects
            // sharing a model name would show the first one's mesh (or its
            // cached load failure) on the second.
            if (typeof window !== 'undefined' && window.RREventPreviewModels?.clear) {
                window.RREventPreviewModels.clear();
            }
        } catch (e) {
            console.warn('Project-change notify failed:', e);
        }
    }

    async newProject() {
        // The browser edition has its one project: Ctrl+N/Ctrl+O there replaced it with an empty stand-in.
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web') {
            window.RPGReactorHost.unsupported?.('New Project');
            return;
        }
        if (!await this.confirmUnsavedChanges()) return;
        if (typeof nw !== 'undefined') {
            // Name and template first, in the editor's own dialog; the
            // folder chooser that follows is the platform's.
            const choice = await this.uiManager.showNewProjectDialog({
                defaultName: 'Reactor One',
                hasTemplate: !!this.projectManager.getTemplateProjectPath(),
                validate: name => this.projectManager.isSafeProjectName(name)
                    ? ''
                    : this._tt('Project name must be a safe single folder name.')
            });
            if (!choice) return;
            const projectName = choice.name;
            const createOptions = { blank: !!choice.blank };

            // The folder the project goes in (RRFolderPicker: NW.js 0.117+ closes on a folder chosen in its own picker).
            const pickFolder = async () => {
                const basePath = await RRFolderPicker.pick({ title: this._t('menu.newProject'), startIn: require('os').homedir() });
                if (basePath) {
                    // Create project in a subdirectory with the project name
                    const path = require('path');
                    const projectPath = path.join(basePath, projectName);

                    // Use ProjectManager to create the project
                    const success = await this.projectManager.createNewProject(projectPath, projectName, createOptions);

                    if (success) {
                        window.RRAchievements?.earn('NEW_PROJECT');
                        // Load the newly created project
                        const loadedProject = await this.projectManager.loadProject(projectPath);
                        if (loadedProject && this.acquireProjectLock(loadedProject.path)) {
                            this.currentProject = loadedProject;
                            this.lastLoadedProjectPath = null;
                            // Save last opened project path
                            localStorage.setItem('lastProjectPath', projectPath);

                            await this.uiManager.showEditorUI();
                            await this.populateProjectUI();
                        } else {
                            RRDialog.alert(this._tt('Failed to load the newly created project'), { title: this._t('menu.newProject'), kind: 'error' });
                        }
                    } else {
                        const details = this.projectManager.lastCreateError
                            ? `\n\n${this.projectManager.lastCreateError}`
                            : '';
                        RRDialog.alert(this._tt('Failed to create project. Check console for details.') + details, { title: this._t('menu.newProject'), kind: 'error' });
                    }
                }
            };

            await pickFolder();
        } else {
            // For testing without NW.js
            this.currentProject = { path: '/demo', name: 'Demo Project' };
            await this.uiManager.showEditorUI();
            this.initializeNewProject();
        }
    }

    async openProject() {
        // The browser edition has its one project: Ctrl+N/Ctrl+O there replaced it with an empty stand-in.
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web') {
            window.RPGReactorHost.unsupported?.('Open Project');
            return;
        }
        if (!await this.confirmUnsavedChanges()) return;
        if (typeof nw !== 'undefined') {
            const projectPath = await RRFolderPicker.pick({ title: this._t('menu.openProject'), startIn: require('os').homedir() });
            if (projectPath) await this.openProjectAtPath(projectPath);
        } else {
            // For testing without NW.js
            this.currentProject = { path: '/demo', name: 'Demo Project', maps: [] };
            await this.uiManager.showEditorUI();
            this.initializeNewProject();
        }
    }

    /** File › Recent Projects: open a project from the list. One whose folder is gone can be taken off it. */
    async openRecentProject(projectPath) {
        if (!projectPath || typeof nw === 'undefined') return;
        if (!require('fs').existsSync(projectPath)) {
            const drop = await RRDialog.confirm(`${this._tt('This project folder is no longer there. Remove it from Recent Projects?')}\n\n${projectPath}`,
                { title: this._tt('Recent Projects'), ok: this._tt('Remove') });
            if (drop) window.RRRecentProjects?.remove(projectPath);
            return;
        }
        if (!await this.confirmUnsavedChanges()) return;
        await this.openProjectAtPath(projectPath);
    }

    /** Open the project at `projectPath` (a folder): load, lock, show the editor. */
    async openProjectAtPath(projectPath) {
            try {
                this.logProjectOpen('manual-open:start', { projectPath });

                // Use ProjectManager to load the project
                const loadedProject = await this.projectManager.loadProject(projectPath);
                this.logProjectOpen('manual-open:loadProject', {
                    projectPath,
                    loaded: !!loadedProject,
                    name: loadedProject?.name || null,
                    mapCount: loadedProject?.maps?.filter(Boolean).length || 0
                });

                if (!loadedProject) {
                    const loadError = this.projectManager.lastLoadError || null;
                    this.logProjectOpen('manual-open:failed', { projectPath, loadError });
                    const details = loadError?.message ? `\n\n${loadError.message}` : '';
                    RRDialog.alert(this._tt("Failed to load project. Make sure it's a valid RPG Reactor or RPG Maker project.") + `\n\n${projectPath}${details}`, { title: this._t('menu.openProject'), kind: 'error' });
                    return;
                }

                // acquireProjectLock already explains a live lock conflict.
                if (!this.acquireProjectLock(loadedProject.path)) {
                    this.logProjectOpen('manual-open:lock-rejected', { projectPath });
                    return;
                }

                this.currentProject = loadedProject;
                this.lastLoadedProjectPath = null;
                await this.uiManager.showEditorUI();
                await this.populateProjectUI();
                if (this.currentProject) localStorage.setItem('lastProjectPath', projectPath);
            } catch (error) {
                console.error(`Error opening project at ${projectPath}:`, error);
                this.logProjectOpen('manual-open:error', { projectPath, error: error.message || String(error) });
                RRDialog.alert(`${this._tt('Error opening project:')}\n${projectPath}\n\n${error.message || error}`, { title: this._t('menu.openProject'), kind: 'error' });
            }
    }

    /**
     * File › Save Project As…: unsaved changes are saved or discarded first,
     * as for any project switch; then the project folder is copied under a
     * new name into a folder the author picks, and the copy opens in its
     * place (its lock taken, this one's released).
     */
    /**
     * File › Save Project As…: the name and place are asked first; the project is copied as it was last saved,
     * the unsaved changes are written into the copy, and the copy opens. The original is never written: it
     * stays as it was last saved (issue 112; before, a Save at the start wrote it, even when the place was then
     * cancelled).
     */
    async saveProjectAs() {
        if (!this.projectLoaded || !this.currentProject?.path || typeof nw === 'undefined' || this._savingProjectAs) return;
        const title = this._tt('Save Project As');
        // The event window's edits not yet applied are asked about first: Apply puts them in the map, and so in the copy.
        const eventEditor = this.eventManager?.eventEditor;
        if (eventEditor?.closeForMapChange && !await eventEditor.closeForMapChange({ ask: true })) return;
        // A structure open in its workshop saves into this project's records, not into a copy.
        if (this.tilemapManager?.currentMap?.rrWorkshop && this.hasUnsavedChanges('map')) {
            await RRDialog.alert(this._tt('Save or close the structure being edited, then choose Save Project As again.'), { title: title, kind: 'warning' });
            return;
        }
        const path = require('path');
        const sourcePath = this.currentProject.path;
        const choice = await this.uiManager.showNewProjectDialog({
            defaultName: `${this.currentProject.name || path.basename(sourcePath)} Copy`,
            title,
            okLabel: this._tt('Save'),
            templates: false,
            validate: name => this.projectManager.isSafeProjectName(name)
                ? ''
                : this._tt('Project name must be a safe single folder name.')
        });
        if (!choice) return;
        const basePath = await RRFolderPicker.pick({ title, startIn: path.dirname(sourcePath) });
        if (!basePath) return;
        const targetPath = path.join(basePath, choice.name);
        this._savingProjectAs = true;
        const body = typeof document !== 'undefined' ? document.body : null;
        if (body) body.style.cursor = 'progress';
        let carried = true;
        try {
            await this.projectManager.copyProjectTo(sourcePath, targetPath, choice.name);
            if (this.hasUnsavedChanges()) carried = await this.writeUnsavedChangesInto(targetPath, choice.name);
        } catch (error) {
            console.error('Save As failed:', error);
            await RRDialog.alert(`${this._tt('The project could not be copied.')}\n\n${error.message || error}`, { title: title, kind: 'error' });
            return;
        } finally {
            this._savingProjectAs = false;
            if (body) body.style.cursor = '';
        }
        if (!carried) {
            // The copy holds the project as last saved; the changes are still here, unsaved, and this project stays open.
            await RRDialog.alert(`${this._tt('The copy was made, but the unsaved changes could not be written into it. They are still open here, not saved.')}\n\n${targetPath}`, { title: title, kind: 'error' });
            return;
        }
        await this.openProjectAtPath(targetPath);
    }

    /**
     * Save As: what is not yet saved (the open map, the database, the project and its map list, the plugin
     * list) is written into the copy at `targetPath`, never into this project. Every saved-state baseline is
     * put back afterwards, so if the copy is not opened this project still shows its changes as unsaved.
     * Resolves true when all of it was written.
     */
    async writeUnsavedChangesInto(targetPath, name) {
        const tilemap = this.tilemapManager;
        const plugins = typeof window !== 'undefined' ? window.reactor?.pluginManager : null;
        const before = {
            project: this.savedProjectState, mapInfos: this.savedMapInfosState,
            database: this.databaseManager?.savedState ? { ...this.databaseManager.savedState } : null,
            map: tilemap?.savedMapState, mapSidecar: tilemap?.savedSidecarState,
            plugins: plugins ? plugins._pluginsBaseline : undefined
        };
        try {
            if (tilemap?.currentMap && tilemap.isMapDirty?.()) {
                // The map writer is synchronous: its project folder is the copy's for this one call.
                const own = tilemap.projectPath;
                let saved = false;
                tilemap.projectPath = targetPath;
                try { saved = tilemap.saveMap() === true; } finally { tilemap.projectPath = own; }
                if (!saved) return false;
            }
            if (this.databaseManager?.isDirty?.() && !await this.databaseManager.saveAllData(targetPath)) return false;
            if (this.isProjectDirty() && !await this.projectManager.saveProject({ ...this.currentProject, path: targetPath, name })) return false;
            if (plugins?.isDirty?.() && !plugins.writeListInto?.(targetPath)) return false;
            return true;
        } catch (error) {
            console.error('Save As could not write the unsaved changes into the copy:', error);
            return false;
        } finally {
            this.savedProjectState = before.project;
            this.savedMapInfosState = before.mapInfos;
            if (before.database) this.databaseManager.savedState = before.database;
            if (tilemap) {
                tilemap.savedMapState = before.map;
                tilemap.savedSidecarState = before.mapSidecar;
            }
            if (plugins && before.plugins !== undefined) plugins._pluginsBaseline = before.plugins;
        }
    }

    /** File › Import Project…: an RPG Maker 2000/2003 project becomes a new Reactor project, then opens. */
    async importLegacyProject() {
        if (!await this.confirmUnsavedChanges()) return;
        const dialog = (typeof window !== 'undefined' && window.RRLegacyImportDialog) || null;
        if (!dialog) { RRDialog.alert(this._tt('The import dialog is not available.'), { title: this._tt('Import Project'), kind: 'error' }); return; }
        await dialog.show({ openProject: (destination) => this.openProjectAtPath(destination) });
    }

    async populateProjectUI() {
        // An RPG Maker project still on RPG Maker's runtime is offered the Reactor runtime first, before its
        // database and plugin list are read.
        await this._offerRuntimeUpgrade();
        const runtimeRefresh = await this.projectManager.refreshReactorRuntime?.(
            this.currentProject.path,
            this.currentProject,
            { confirmDowngrade: ({ project, editor }) => this._confirmRuntimeDowngrade(project, editor) }
        );
        if (runtimeRefresh?.updated) {
            this.logProjectOpen('populate:runtime-refreshed', runtimeRefresh);
        } else if (runtimeRefresh?.keptNewer) {
            this.logProjectOpen('populate:runtime-kept-newer', runtimeRefresh);
        } else if (runtimeRefresh && !runtimeRefresh.ok) {
            console.error('Could not refresh the project runtime:', runtimeRefresh.error);
            await RRDialog.alert(`${this._tt('Could not install the Reactor runtime:')}\n\n${runtimeRefresh.error}`, { title: this._runtimeInstallTitle(), kind: 'error' });
        }

        // Load database
        this.logProjectOpen('populate:start', { projectPath: this.currentProject?.path || null });
        this._notifyProjectChanged();
        const dbLoaded = await this.databaseManager.loadAllData(this.currentProject.path);
        this.logProjectOpen('populate:database', { loaded: dbLoaded });

        if (!dbLoaded) {
            this.logProjectOpen('populate:database-failed');
            this.mediaSurfacePreviewManager?.beforeMapChange?.();
            if (typeof this.disableMap3DView === 'function') await this.disableMap3DView();
            this.releaseProjectLock();
            if (this.tilemapManager) this.tilemapManager.destroy();
            this.tilemapManager = null;
            this.lastLoadedProjectPath = null;
            this.currentProject = null;
            this.projectLoaded = false;
            this._notifyProjectChanged();
            await this.uiManager.showWelcomeScreen();
            this.updateWindowTitle();
            // The file at fault, by name (its error was only in the console).
            const cause = this.databaseManager?.lastLoadError?.message;
            RRDialog.alert(this._tt('The project database could not be loaded. Check the JSON files for parse errors.') + (cause ? `\n\n${cause}` : ''), { title: this._t('menu.openProject'), kind: 'error' });
            return;
        }

        // MapInfos is owned by the project controller; keep database readers on
        // the same object so a database save cannot overwrite newer map metadata.
        this.databaseManager.data.mapInfos = this.currentProject.maps || [];

        // Check if we've switched to a different project
        const projectHasChanged = this.lastLoadedProjectPath !== this.currentProject.path;

        // Initialize PIXI if not already done
        if (!this.app) {
            this.app = new PIXI.Application();
            const container = document.getElementById('canvas-container');

            // Get initial container size
            const rect = container.getBoundingClientRect();

            await this.app.init({
                backgroundColor: 0x111111,
                backgroundAlpha: 1,
                resolution: window.devicePixelRatio || 1,
                autoDensity: true,
                preference: 'webgl',
                // The discrete GPU of a dual-GPU Mac; Windows picks it from the
                // manifest's --force-high-performance-gpu switch.
                powerPreference: 'high-performance',
                antialias: false,
                roundPixels: true,  // PIXI8: Prevent sub-pixel rendering for crisp pixel art
                width: rect.width,
                height: rect.height
            });
            container.appendChild(this.app.canvas);
            this.app.canvas.style.display = 'block';
            this.app.canvas.style.imageRendering = 'pixelated';

            // Draw the map when it changes, not sixty times a second: see
            // MapRenderScheduler. Nothing is drawn while the Database window
            // covers the map.
            if (typeof MapRenderScheduler !== 'undefined') {
                const databaseViewer = () => this._databaseViewer?.isConnected
                    ? this._databaseViewer
                    : (this._databaseViewer = document.getElementById('database-viewer'));
                new MapRenderScheduler(this.app, {
                    // The Database over the map (not beside it), or a playtest in front: nothing to draw for.
                    // Nor while a window of its own is the one worked in (the Forge turning a model), as the
                    // 3D view parks then: a map with water or a video drew every frame behind it, and on
                    // NVIDIA the two windows' frames took turns, so the Forge showed every other one.
                    isCovered: () => (!!databaseViewer()?.classList?.contains('active') && !databaseViewer().classList.contains('rr-database-floating'))
                        || !!window.reactor?.playtestManager?.ownsGpu?.()
                        || window.RRDetachedWindow?.previewActive?.() === false
                }).install({ inputElement: container });
            }

            // Handle window resize, once a frame: dragging a window edge fires
            // this far more often than the screen can show, and every call
            // reallocated the canvas. With a map open the tilemap crops the
            // canvas to the map itself, so sizing it to the whole panel first
            // was a second reallocation per event for nothing.
            let resizeFrame = null;
            window.addEventListener('resize', () => {
                if (resizeFrame !== null) return;
                resizeFrame = requestAnimationFrame(() => {
                    resizeFrame = null;
                    const tilemap = this.tilemapManager;
                    if (!tilemap?.currentMap || window.reactor?.mapEditor3D?.enabled) {
                        const newRect = container.getBoundingClientRect();
                        this.app.renderer.resize(newRect.width, newRect.height);
                    }
                    // The crop (or, in 3D, the 3D view's own resize) comes last.
                    tilemap?.applyViewportCrop?.();
                });
            });
        }

        // Initialize or recreate tilemap manager if project changed
        if (!this.tilemapManager || projectHasChanged) {
            // The previous project may still hold the 3D view (closeProject
            // disables it; opening straight over an open project did not):
            // tearing the TilemapManager down while three.js owns the shared
            // canvas leaves the new project's first map black until a map
            // switch. Start every open from a cold viewport so the switch
            // takes the same path as a fresh open.
            if (typeof this.disableMap3DView === 'function') {
                await this.disableMap3DView();
            }
            // Clean up old TilemapManager before replacing it
            if (this.tilemapManager) {
                if (typeof window !== 'undefined') window.reactor?.claimMapTool?.('none');
                this.mediaSurfacePreviewManager?.beforeMapChange?.();
                this.tilemapManager.destroy();
            }

            this.tilemapManager = new TilemapManager(
                this.app,
                this.currentProject.path,
                this.databaseManager
            );

            // PERFORMANCE: Wrap TilemapManager methods for profiling
            if (window.perfProfiler) {
                perfProfiler.wrapMethod(this.tilemapManager, 'renderTile', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'renderAutotile', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'renderShadowTile', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'updateA1Tiles', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'updateShadowTile', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'clearTileSpritesAt', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'getVisibleTileBounds', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'renderLayerHighlights', 'TilemapManager');
                perfProfiler.wrapMethod(this.tilemapManager, 'updateTiles', 'TilemapManager');
            }

            // Initialize region manager
            this.regionManager = new RegionManager(this.tilemapManager);
            this.object3DManager = new Object3DManager(this.tilemapManager);
            /*
             * Handed straight to the map editor, because it holds its own
             * reference and both of these are rebuilt with the tilemap they
             * draw on.
             *
             * The object manager used to be given to the editor only when the
             * Objects tab was *clicked*. Open a project with that tab already
             * selected — which is where the last session left it — and the
             * editor was still holding the manager built for the project before
             * it, or none at all. `paintTile` checks for one and returns
             * quietly when it is missing, so painting an object designation
             * did nothing whatsoever: no mark, no error, no clue.
             */
            this.bindMapEditorSurfaces();

            // Update TilesetPaletteViewer project path if it exists
            if (this.tilesetPaletteViewer) {
                this.tilesetPaletteViewer.setProjectPath(this.currentProject.path);
            }
            // Character sheets are cached by path, and a path only identifies a
            // file within one project: two projects with a `People1` would show
            // the first one's art in the second.
            if (this.eventManager && this.eventManager.forgetCharacterImages) {
                this.eventManager.forgetCharacterImages();
            }

            // Note: MapEditor and EventManager will be reinitialized in the onMapLoaded callback
            // when a map loads, ensuring they get the new TilemapManager's container

            // Update the tracked project path
            this.lastLoadedProjectPath = this.currentProject.path;
        }

        // Add map search functionality
        this.setupMapSearch();

        // Populate maps list
        this.renderMapsList();
        this.logProjectOpen('populate:maps-rendered', { mapCount: this.currentProject.maps?.filter(Boolean).length || 0 });

        // Auto-load last edited map or first map
        const lastMapId = localStorage.getItem(this.getLastMapStorageKey()) || localStorage.getItem('lastMapId');
        let mapToLoad = null;

        if (lastMapId && this.currentProject.maps.find(m => m && m.id === parseInt(lastMapId))) {
            mapToLoad = parseInt(lastMapId);
        } else if (this.currentProject.maps[1]) {
            mapToLoad = this.currentProject.maps[1].id;
        }

        if (mapToLoad) {
            this.logProjectOpen('populate:load-map', { mapId: mapToLoad });
            const loaded = await this.loadMap(mapToLoad);
            this.logProjectOpen('populate:load-map-result', { mapId: mapToLoad, loaded });
            if (!loaded) {
                for (const map of this.currentProject.maps) {
                    if (!map || map.id === mapToLoad) continue;
                    this.logProjectOpen('populate:fallback-map', { mapId: map.id });
                    if (await this.loadMap(map.id)) {
                        this.logProjectOpen('populate:fallback-map-result', { mapId: map.id, loaded: true });
                        break;
                    }
                }
            }
        }

        this.updateWindowTitle();

        this.projectLoaded = true;
        this.captureProjectSavedState();
        this.logProjectOpen('populate:complete', { projectPath: this.currentProject.path });
        // Every way in ends here (Open, New, Import, Save As, the start-up project): File › Recent Projects lists it.
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode !== 'web') {
            window.RRRecentProjects?.add(this.currentProject.path, this.currentProject.name);
        }

        // Notify audio player that project is loaded (via global reactor instance)
        if (window.reactor && window.reactor.audioPlayer) {
            window.reactor.audioPlayer.setCurrentProject(this.currentProject);
        }
        // The project's editor plugins (editor-plugins/, turned on in the Plugin Manager's Editor Plugins tab).
        window.RREditorPlugins?.loadForProject?.(this.currentProject.path)?.catch?.(error => console.error('[Editor plugins]', error));
    }

    // Set up map search functionality
    setupMapSearch() {
        const mapsList = document.getElementById('maps-list');
        if (!mapsList) return;

        // Check if search already exists
        if (document.getElementById('map-search-input')) return;

        // Create search container
        const searchContainer = document.createElement('div');
        searchContainer.className = 'rr-map-search';

        const searchInput = document.createElement('input');
        searchInput.id = 'map-search-input';
        searchInput.type = 'search';
        searchInput.className = 'rr-map-search-input';
        searchInput.placeholder = this._tt('Search maps...');

        searchInput.addEventListener('input', (e) => {
            this.filterMaps(e.target.value);
        });

        searchContainer.appendChild(searchInput);
        mapsList.parentNode.insertBefore(searchContainer, mapsList);

        // Setup tab switching
        this.setupMapTabs();
    }

    // Setup tab switching for Map Tree and Quick Access
    setupMapTabs() {
        const mapTreeTab = document.getElementById('map-tree-tab');
        const quickAccessTab = document.getElementById('quick-access-tab');
        const mapsList = document.getElementById('maps-list');
        const quickAccessList = document.getElementById('quick-access-list');

        if (!mapTreeTab || !quickAccessTab || !mapsList || !quickAccessList) return;

        // Right-clicking the empty part of either list used to fall through
        // to NW.js's own page menu (Reload App, Inspect...). Map rows keep
        // their menu; the space around them gets one of its own.
        if (!mapsList.__rrContextMenuBound) {
            mapsList.__rrContextMenuBound = true;
            mapsList.addEventListener('contextmenu', (e) => {
                if (e.target.closest && e.target.closest('[data-map-id]')) return;
                e.preventDefault();
                this.showMapListContextMenu(e.pageX, e.pageY);
            });
            quickAccessList.addEventListener('contextmenu', (e) => {
                if (e.target.closest && e.target.closest('[data-map-id]')) return;
                e.preventDefault();
                this.showQuickAccessContextMenu(e.pageX, e.pageY);
            });
        }

        // The app's tabs (.rr-plugin-tab, as the Plugin Manager's and the Character Builder's): the shown one is lit.
        const show = (on, off) => {
            on.classList.add('active', 'is-active'); on.setAttribute('aria-selected', 'true');
            off.classList.remove('active', 'is-active'); off.setAttribute('aria-selected', 'false');
        };
        mapTreeTab.addEventListener('click', () => {
            show(mapTreeTab, quickAccessTab);
            mapsList.style.display = 'block';
            quickAccessList.style.display = 'none';
        });

        quickAccessTab.addEventListener('click', () => {
            show(quickAccessTab, mapTreeTab);
            quickAccessList.style.display = 'block';
            mapsList.style.display = 'none';
            this.renderQuickAccessList();
        });
    }

    // Filter maps based on search text
    filterMaps(searchText) {
        // The tree is drawn again from the search field, so a map under a
        // closed branch is found too; the flat Quick Access rows are filtered here.
        if (this.currentProject) this.renderMapsList();
        const mapItems = document.querySelectorAll('#quick-access-list [data-map-id]');
        const lowerSearch = searchText.trim().toLowerCase();

        mapItems.forEach(item => {
            const mapName = item.textContent.toLowerCase();
            if (mapName.includes(lowerSearch)) {
                item.style.display = 'block';
            } else {
                item.style.display = 'none';
            }
        });
    }

    // Render the maps list as hierarchical tree
    bindMapListNavigation(list) {
        if (typeof RRPickerIndex === 'undefined') return;
        RRPickerIndex.bindListNavigation(list, {
            items: () => list.querySelectorAll('[data-map-id]'),
            isSelected: item => Number(item.dataset.mapId) === Number(list.dataset.keyboardMapId || this.tilemapManager?.currentMap?.id),
            select: item => {
                const id = Number(item.dataset.mapId);
                const request = list._rrMapNavigation = (list._rrMapNavigation || 0) + 1;
                list.dataset.keyboardMapId = String(id);
                const finish = () => { if (list._rrMapNavigation === request) delete list.dataset.keyboardMapId; };
                this.loadMap(id).then(finish, error => { finish(); console.warn('Could not load selected map:', error); });
            }
        });
    }

    /** One row of a map tree (src/utils/MapTreeRow.js): the Maps panel's and every map picker's. */
    static mapTreeRow(options) { return RRMapTreeRow(options); }

    renderMapsList() {
        this.clearMapDropFeedback();
        const mapsList = document.getElementById('maps-list');
        if (!mapsList) return;
        this.bindMapListNavigation(mapsList);

        // Store the currently loaded map ID to re-highlight after render
        const currentMapId = this.tilemapManager?.currentMap?.id;

        // Save current scroll position
        const scrollTop = mapsList.scrollTop;

        if (this.currentProject.maps && this.currentProject.maps.length > 0) {
            mapsList.innerHTML = '';
            let selectedElement = null;

            // One pass: parentId → sorted children. Spread-copying and
            // filtering the whole maps array once per tree node made large
            // projects quadratic per render.
            const childrenByParent = new Map();
            this.currentProject.maps.forEach((map, index) => {
                if (!map || !map.id) return;
                if (!childrenByParent.has(map.parentId)) {
                    childrenByParent.set(map.parentId, []);
                }
                childrenByParent.get(map.parentId).push({ ...map, index });
            });
            for (const list of childrenByParent.values()) {
                list.sort((a, b) => (a.order || 0) - (b.order || 0));
            }

            // A search shows the maps whose names match, each under its
            // parents, whether or not their branches are open. It is read
            // here so that every redraw of the list keeps it.
            const search = (document.getElementById('map-search-input')?.value || '').trim().toLowerCase();
            let found = null;
            if (search) {
                found = new Set();
                const byId = new Map();
                this.currentProject.maps.forEach(map => { if (map && map.id) byId.set(map.id, map); });
                byId.forEach(map => {
                    if (!String(map.name || this._tt('Unnamed Map')).toLowerCase().includes(search)) return;
                    for (let shown = map; shown && !found.has(shown.id); shown = byId.get(shown.parentId)) found.add(shown.id);
                });
            }

            // Build hierarchical tree starting from root (parentId = 0)
            const buildTree = (parentId, depth = 0, trail = []) => {
                const children = childrenByParent.get(parentId) || [];

                children.forEach(map => {
                    if (found && !found.has(map.id)) return;
                    // Check if this map has children
                    const hasChildren = childrenByParent.has(map.id);
                    const name = map.name || this._tt('Unnamed Map');
                    const mapItem = ProjectController.mapTreeRow({
                        map, name, depth, trail,
                        childCount: hasChildren ? childrenByParent.get(map.id).length : 0,
                        open: !!(map.expanded || found),
                        onToggle: () => this.toggleMapExpanded(map.id)
                    });
                    mapItem.setAttribute('draggable', 'true');

                    // Highlight if this is the currently loaded map
                    if (currentMapId && map.id === currentMapId) {
                        mapItem.classList.add('selected');
                        selectedElement = mapItem;
                    }

                    // Add click handler to load map
                    mapItem.addEventListener('click', () => {
                        this.loadMap(map.id);
                    });

                    // Add right-click context menu handler
                    mapItem.addEventListener('contextmenu', (e) => {
                        e.preventDefault();
                        this.showMapContextMenu(e.pageX, e.pageY, map.id);
                    });

                    // Add drag and drop handlers
                    this.addMapDragHandlers(mapItem, map);

                    mapsList.appendChild(mapItem);

                    // Recursively build children if expanded
                    if (hasChildren && (map.expanded || found)) {
                        buildTree(map.id, depth + 1, trail.concat(name));
                    }
                });
            };

            // Start building from root level (parentId = 0)
            buildTree(0);

            // The open map is brought into view when it is a new one (a map opened, the list first drawn). Any other
            // redraw (a branch opened or closed, a search, a rename) keeps the list where it was: it jumped to the
            // open map, often the top, at every fold.
            const newlyOpened = selectedElement && this._mapListShownId !== currentMapId;
            this._mapListShownId = currentMapId;
            if (newlyOpened) {
                // Use setTimeout to ensure DOM has updated
                setTimeout(() => {
                    selectedElement.scrollIntoView({
                        behavior: 'auto',
                        block: 'nearest',
                        inline: 'nearest'
                    });
                }, 0);
            } else {
                // No selected element, restore previous scroll position
                mapsList.scrollTop = scrollTop;
            }
        } else {
            mapsList.innerHTML = `<div class="tree-item">${this._tt('No maps yet')}</div>`;
        }
    }

    // Toggle map expanded state
    toggleMapExpanded(mapId) {
        const map = this.currentProject.maps[mapId];
        if (map) {
            map.expanded = !map.expanded;
            this.renderMapsList();
        }
    }

    clearMapDropFeedback() {
        this._mapDropTarget?.removeAttribute('data-map-drop');
        this._mapDropTarget = null;
    }

    mapDropPosition(mapItem, clientY) {
        const rect = mapItem.getBoundingClientRect();
        if (clientY < rect.top + rect.height * 0.25) return 'before';
        if (clientY > rect.bottom - rect.height * 0.25) return 'after';
        return 'child';
    }

    canDropMap(draggedId, targetId) {
        const maps = this.currentProject?.maps;
        return !!(maps?.[draggedId] && maps?.[targetId] && draggedId !== targetId
            && !this.isAncestor(draggedId, targetId));
    }

    // Paint feedback inside the row: inserting a sibling moves the target
    // under a stationary pointer and repeatedly changes its drop zone.
    addMapDragHandlers(mapItem, map) {
        mapItem.addEventListener('dragstart', e => {
            this.clearMapDropFeedback();
            this._draggedMapId = map.id;
            mapItem.style.opacity = '0.5';
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', map.id);
        });
        mapItem.addEventListener('dragend', () => {
            mapItem.style.opacity = '';
            this._draggedMapId = null;
            this.clearMapDropFeedback();
        });
        mapItem.addEventListener('dragover', e => {
            e.preventDefault();
            const valid = this.canDropMap(this._draggedMapId, map.id);
            e.dataTransfer.dropEffect = valid ? 'move' : 'none';
            if (!valid) { this.clearMapDropFeedback(); return; }
            if (this._mapDropTarget !== mapItem) {
                this.clearMapDropFeedback();
                this._mapDropTarget = mapItem;
            }
            const position = this.mapDropPosition(mapItem, e.clientY);
            if (mapItem.getAttribute('data-map-drop') !== position) {
                mapItem.setAttribute('data-map-drop', position);
            }
        });
        mapItem.addEventListener('dragleave', e => {
            // Crossing a label/icon inside the row does not leave the row.
            if (e.relatedTarget instanceof Node && mapItem.contains(e.relatedTarget)) return;
            if (this._mapDropTarget === mapItem) this.clearMapDropFeedback();
        });
        mapItem.addEventListener('drop', e => {
            e.preventDefault();
            e.stopPropagation();
            const draggedId = this._draggedMapId;
            const position = this.mapDropPosition(mapItem, e.clientY);
            this.clearMapDropFeedback();
            this._draggedMapId = null;
            if (!this.canDropMap(draggedId, map.id)) return;
            if (position === 'before') this.moveMapBefore(draggedId, map.id);
            else if (position === 'after') this.moveMapAfter(draggedId, map.id);
            else this.moveMapAsChild(draggedId, map.id);
        });
    }

    // Move a map to be before another map (same parent)
    moveMapBefore(draggedMapId, targetMapId) {
        const draggedMap = this.currentProject.maps[draggedMapId];
        const targetMap = this.currentProject.maps[targetMapId];

        if (!draggedMap || !targetMap) return;

        // Prevent making a map its own ancestor
        if (this.isAncestor(draggedMapId, targetMapId)) {
            this.uiManager.showMapNote?.(this._tt('Cannot move a parent into its own child'));
            return;
        }

        // Set same parent as target and slot just before it — the fractional
        // order is unambiguous under the stable sibling sort and gets
        // renumbered to integers immediately below.
        draggedMap.parentId = targetMap.parentId;
        draggedMap.order = targetMap.order - 0.5;

        // Recalculate order for all siblings
        this.recalculateMapOrder(targetMap.parentId);

        this.renderMapsList();
    }

    // Move a map to be after another map (same parent)
    moveMapAfter(draggedMapId, targetMapId) {
        const draggedMap = this.currentProject.maps[draggedMapId];
        const targetMap = this.currentProject.maps[targetMapId];

        if (!draggedMap || !targetMap) return;

        // Prevent making a map its own ancestor
        if (this.isAncestor(draggedMapId, targetMapId)) {
            this.uiManager.showMapNote?.(this._tt('Cannot move a parent into its own child'));
            return;
        }

        // Set same parent as target and slot just after it (fractional order
        // avoids ties with the existing next sibling before renumbering)
        draggedMap.parentId = targetMap.parentId;
        draggedMap.order = targetMap.order + 0.5;

        // Recalculate order for all siblings
        this.recalculateMapOrder(targetMap.parentId);

        this.renderMapsList();
    }

    // Move a map to be a child of another map
    moveMapAsChild(draggedMapId, targetMapId) {
        const draggedMap = this.currentProject.maps[draggedMapId];
        const targetMap = this.currentProject.maps[targetMapId];

        if (!draggedMap || !targetMap) return;

        // Prevent making a map its own ancestor
        if (this.isAncestor(draggedMapId, targetMapId)) {
            this.uiManager.showMapNote?.(this._tt('Cannot move a parent into its own child'));
            return;
        }

        // Set new parent
        draggedMap.parentId = targetMapId;

        // Expand target to show the new child
        targetMap.expanded = true;

        // Recalculate order for new siblings
        this.recalculateMapOrder(targetMapId);

        this.renderMapsList();
    }

    // Check if a map is an ancestor of another (to prevent circular references)
    isAncestor(potentialAncestorId, mapId) {
        let currentMap = this.currentProject.maps[mapId];
        while (currentMap && currentMap.parentId !== 0) {
            if (currentMap.parentId === potentialAncestorId) {
                return true;
            }
            currentMap = this.currentProject.maps[currentMap.parentId];
        }
        return false;
    }

    // Recalculate order values for all maps with the same parent
    recalculateMapOrder(parentId) {
        const siblings = this.currentProject.maps
            .map((map, index) => ({ ...map, index }))
            .filter(map => map && map.parentId === parentId)
            .sort((a, b) => (a.order || 0) - (b.order || 0));

        siblings.forEach((map, index) => {
            this.currentProject.maps[map.index].order = index;
        });
    }

    // Render Quick Access list
    renderQuickAccessList() {
        const quickAccessList = document.getElementById('quick-access-list');
        if (!quickAccessList) return;
        this.bindMapListNavigation(quickAccessList);

        // Store the currently loaded map ID to re-highlight after render
        const currentMapId = this.tilemapManager?.currentMap?.id;

        if (this.currentProject.maps && this.currentProject.maps.length > 0) {
            // Filter maps marked as quick access
            const quickMaps = this.currentProject.maps
                .map((map, index) => ({ ...map, index }))
                .filter(map => map && map.id && map.quick === true)
                .sort((a, b) => (a.order || 0) - (b.order || 0));

            if (quickMaps.length > 0) {
                quickAccessList.innerHTML = '';

                quickMaps.forEach(map => {
                    const mapItem = document.createElement('div');
                    mapItem.className = 'tree-item';
                    mapItem.setAttribute('data-map-id', map.id);
                    mapItem.textContent = map.name || this._tt('Unnamed Map');

                    // Highlight if this is the currently loaded map
                    if (currentMapId && map.id === currentMapId) {
                        mapItem.classList.add('selected');
                    }

                    // Add click handler to load map
                    mapItem.addEventListener('click', () => {
                        this.loadMap(map.id);
                    });

                    // Add right-click context menu handler
                    mapItem.addEventListener('contextmenu', (e) => {
                        e.preventDefault();
                        this.showMapContextMenu(e.pageX, e.pageY, map.id);
                    });

                    quickAccessList.appendChild(mapItem);
                });
            } else {
                quickAccessList.innerHTML = `<div class="tree-item">${this._tt('No quick access maps yet')}</div>`;
            }
        } else {
            quickAccessList.innerHTML = `<div class="tree-item">${this._tt('No quick access maps yet')}</div>`;
        }
    }

    initializeNewProject() {
        // Fallback for demo mode
        const mapsList = document.getElementById('maps-list');
        mapsList.innerHTML = `
            <div class="tree-item" data-map="MAP001">MAP001: ${this._tt('Untitled Map')}</div>
        `;
    }

    async saveProject() {
        return await this.saveAll();
    }

    async saveAll() {
        if (!this.projectLoaded || !this.currentProject) return false;
        if (typeof window !== 'undefined') window.RREditorPlugins?.emit?.('beforeSave', { path: this.currentProject.path });

        // The individual synchronous writers advance their own dirty-state
        // baselines. Keep the old baselines until the whole save, including
        // browser persistence, is known to have completed.
        const savedStateBefore = {
            project: this.savedProjectState,
            mapInfos: this.savedMapInfosState,
            database: this.databaseManager?.savedState
                ? { ...this.databaseManager.savedState }
                : null,
            map: this.tilemapManager?.savedMapState,
            mapSidecar: this.tilemapManager?.savedSidecarState
        };
        const restoreSavedState = () => {
            this.savedProjectState = savedStateBefore.project;
            this.savedMapInfosState = savedStateBefore.mapInfos;
            if (savedStateBefore.database) this.databaseManager.savedState = savedStateBefore.database;
            if (this.tilemapManager) {
                this.tilemapManager.savedMapState = savedStateBefore.map;
                this.tilemapManager.savedSidecarState = savedStateBefore.mapSidecar;
            }
        };

        if (typeof document !== 'undefined' && document.activeElement?.blur) {
            document.activeElement.blur();
        }

        // The open Database page's own files (the 3D Models card's work, HDR settings) and the Plugin Manager's
        // list are part of the project as the exit prompt counts it: Ctrl+S and Playtest wrote neither, and a
        // playtest ran the plugin list on disk (owner's audit, 2026-12-06).
        const databaseUI = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
        if (databaseUI?.hasPendingPageWork?.() && !await databaseUI.savePendingPageWork()) {
            await this._alertSaveProblem('One or more database files could not be saved.');
            return false;
        }
        // (savePlugins says what went wrong itself.)
        if (this._pluginsDirty() && !await window.reactor.pluginManager.savePlugins({ quiet: true })) return false;

        // Event drafts commit through Apply/OK. The inspector can outlive its
        // modal (and map), so flushing it here would overwrite later map drags
        // with cached model/elevation values from an earlier editing session.
        // An unchanged map is not rewritten: a database Apply goes through
        // here too, and the open map with its 3D sidecar can be megabytes.
        const tilemap = this.tilemapManager;
        const mapNeedsSave = !!tilemap?.currentMap
            && (tilemap.savedMapState == null || typeof tilemap.isMapDirty !== 'function' || tilemap.isMapDirty());
        // A map whose file was written but whose 3D sidecar was not (unreadable since it opened, or held) no
        // longer stops the Database and the map list being saved: they go on, the map stays unsaved, and the
        // message names the file (owner's audit, 2026-12-06: one damaged sidecar failed every save of the
        // project). A map file that could not be written still stops the save: the map list must not name a
        // new map that has no file.
        const mapFailed = mapNeedsSave && tilemap.saveMap() !== true;
        const problemFile = mapFailed ? tilemap.lastSaveProblemFile : null;
        if (mapFailed && !/\.r3d\.json$/i.test(problemFile || '')) {
            restoreSavedState();
            await this._alertSaveProblem(this._tt('The current map could not be saved.') + (problemFile ? `\n\n${problemFile}` : ''));
            return false;
        }

        if (!await this.databaseManager.saveAllData(this.currentProject.path)) {
            restoreSavedState();
            await this._alertSaveProblem('One or more database files could not be saved.');
            return false;
        }

        if (!await this.projectManager.saveProject(this.currentProject)) {
            restoreSavedState();
            await this._alertSaveProblem('The project metadata or map list could not be saved.');
            return false;
        }

        const browserHost = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (browserHost?.mode === 'web' && typeof browserHost.flush === 'function') {
            try {
                await browserHost.flush();
            } catch (error) {
                restoreSavedState();
                console.error('Error saving to browser storage:', error);
                await this._alertSaveProblem('The project could not be saved to browser storage.');
                return false;
            }
        }

        const databaseEditor = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
        const databaseViewer = typeof document !== 'undefined' ? document.getElementById('database-viewer') : null;
        if (databaseEditor && databaseViewer?.classList.contains('active')) {
            databaseEditor.takeDatabaseSnapshot(true);
            databaseEditor.keepSavedPageFiles?.();
        }

        this.captureProjectSavedState();
        if (mapFailed) {
            tilemap.savedMapState = savedStateBefore.map;
            tilemap.savedSidecarState = savedStateBefore.mapSidecar;
            this.updateWindowTitle();
            await this._alertSaveProblem(this._tt('The current map could not be saved.') + `\n\n${problemFile}`);
            return false;
        }
        this.updateWindowTitle();
        if (typeof window !== 'undefined') window.RREditorPlugins?.emit?.('saved', { path: this.currentProject.path });
        return true;
    }

    _runtimeInstallTitle() {
        return this._t('menu.installRuntime').replace(/\.+$/, '');
    }

    /** Asked when the project's runtime is newer than this editor's; Enter and Escape keep it. */
    _confirmRuntimeDowngrade(project, editor) {
        const name = side => [side.version, side.revision].filter(Boolean).join(' · ') || '?';
        const message = this._tt("This project's runtime ({project}) is newer than this editor's ({editor}). Replace it with the editor's older runtime?")
            .split('{project}').join(name(project)).split('{editor}').join(name(editor));
        return RRDialog.confirm(message, {
            title: this._runtimeInstallTitle(),
            ok: this._tt('Replace with Older Runtime'),
            cancel: this._tt('Keep Project Runtime'),
            danger: true
        });
    }

    /** The projects whose authors kept RPG Maker's runtime when the upgrade was offered: not asked again on opening. */
    _runtimeUpgradeDeclined(projectPath, remember = false) {
        const key = 'rrRuntimeUpgradeDeclined';
        let list = [];
        try { list = JSON.parse(localStorage.getItem(key) || '[]'); } catch (error) { list = []; }
        if (!Array.isArray(list)) list = [];
        const id = require('path').resolve(projectPath);
        if (!remember) return list.includes(id);
        if (!list.includes(id)) list.push(id);
        try { localStorage.setItem(key, JSON.stringify(list.slice(-200))); } catch (error) { /* asked again next time */ }
        return true;
    }

    /**
     * An RPG Maker MV or MZ project that still plays on RPG Maker's runtime is offered the Reactor runtime,
     * with a backup of the whole project first (RuntimeUpgradeDialog). Kept, it is not asked again on
     * opening; Build › Install Reactor Runtime… asks again (options.fromMenu). Resolves true when installed.
     */
    async _offerRuntimeUpgrade(options = {}) {
        const pm = this.projectManager;
        const project = this.currentProject;
        const dialog = typeof window !== 'undefined' ? window.RRRuntimeUpgradeDialog : null;
        if (!project?.path || !dialog || typeof pm.needsReactorRuntime !== 'function') return false;
        if (!pm.needsReactorRuntime(project.path)) return false;
        if (!options.fromMenu && this._runtimeUpgradeDeclined(project.path)) return false;
        const engine = pm.isRpgMakerMvProject(project.path) ? 'RPG Maker MV' : 'RPG Maker MZ';
        let gameTitle = this.databaseManager?.data?.system?.gameTitle || '';
        if (!gameTitle) {
            try { gameTitle = RRJson.parse(pm.fs.readFileSync(pm.path.join(project.path, 'data', 'System.json'))).gameTitle || ''; } catch (error) { /* the folder name */ }
        }
        const projectName = gameTitle || project.name || pm.path.basename(project.path);
        this.logProjectOpen?.('runtime-upgrade:offered', { projectPath: project.path, engine });
        const answer = await dialog.show({
            projectName,
            engine,
            zipPath: pm.backupTargetPath(project.path, 'zip'),
            folderPath: pm.backupTargetPath(project.path, 'folder'),
            declineLabel: options.fromMenu ? this._tt('Cancel') : null,
            menuPath: `${this._t('menu.build')} › ${this._runtimeInstallTitle()}`,
            measure: () => pm.listProjectFiles(project.path).then(list => ({ files: list.files.length, bytes: list.bytes })),
            upgrade: async (backup, report, stopped) => {
                let backupResult = null;
                if (backup === 'zip' || backup === 'folder') {
                    const verb = backup === 'zip' ? this._tt('Zipping the project… {done} of {total} files') : this._tt('Copying the project… {done} of {total} files');
                    backupResult = await pm.backupProject(project.path, backup, {
                        shouldStop: stopped,
                        onProgress: step => report(step.bytes ? 0.95 * step.bytesDone / step.bytes : 0.95 * step.done / Math.max(1, step.total),
                            verb.split('{done}').join(step.done.toLocaleString()).split('{total}').join(step.total.toLocaleString()))
                    });
                    if (!backupResult.ok) return backupResult;
                }
                report(0.96, this._tt('Installing the RPG Reactor runtime…'));
                const result = await pm.installReactorRuntime(project.path, projectName);
                if (!result.ok) {
                    return { ...result, error: `${this._tt('Could not install the Reactor runtime:')} ${result.error}`
                        + (backupResult ? `\n${this._tt('The backup is at:')} ${backupResult.path}` : '') };
                }
                report(1, '');
                return { ...result, backup: backupResult };
            }
        });
        if (!answer.upgraded) {
            this.logProjectOpen?.('runtime-upgrade:kept', { projectPath: project.path });
            if (!options.fromMenu) this._runtimeUpgradeDeclined(project.path, true);
            return false;
        }
        this.logProjectOpen?.('runtime-upgrade:installed', { projectPath: project.path, backup: answer.result.backup?.path || null });
        window.RRAchievements?.earn('RUNTIME_INSTALL');
        const lines = [this._tt('Reactor runtime installed. Playtest and deployment now use the RPG Reactor engine.')];
        if (answer.result.backup?.path) lines.push(`${this._tt('The backup is at:')}\n${answer.result.backup.path}`);
        if (answer.result.archivedTo) lines.push(`${this._tt('The previous RPG Maker runtime was archived to')} ${answer.result.archivedTo} ${this._tt('in the project folder.')}`);
        // Not awaited: the project loads behind the notice.
        RRDialog.alert(lines.join('\n\n'), { title: this._runtimeInstallTitle() });
        return true;
    }

    async installReactorRuntime() {
        const ui = this.uiManager;
        const title = this._runtimeInstallTitle();
        if (!this.projectLoaded || !this.currentProject) {
            await ui.showAlert(
                title,
                this._tt('Open a project before installing the Reactor runtime.')
            );
            return false;
        }
        const pm = this.projectManager;
        const projectPath = this.currentProject.path;
        // A project still on RPG Maker's runtime gets the same offer as on opening, with its backup.
        if (pm.needsReactorRuntime?.(projectPath) && typeof window !== 'undefined' && window.RRRuntimeUpgradeDialog) {
            return this._offerRuntimeUpgrade({ fromMenu: true });
        }
        const jsPath = pm.path.join(projectPath, 'js');
        const hasReactorManifest = pm.fs.existsSync(pm.path.join(jsPath, 'reactor_plugins.js'));
        const hasRpgMakerManifest = pm.fs.existsSync(pm.path.join(jsPath, 'plugins.js'));
        const alreadyInstalled = pm.fs.existsSync(pm.path.join(jsPath, 'reactor_main.js'));

        const summary = alreadyInstalled
            ? this._tt("This updates the engine files (reactor_*.js and js/libs) to this editor's versions. Your plugin manifest and game data are untouched.")
            : this._tt('This moves the RPG Maker corescript, js/libs, and index.html into rpgmaker-runtime-backup.zip in the project folder, then installs the Reactor engine files (reactor_*.js and js/libs) in their place.');
        const confirmed = await ui.showConfirm(
            title,
            `${this._tt('Install the Reactor runtime into:')}\n${jsPath}\n\n${summary}`,
            this._tt('Install'),
            this._tt('Cancel')
        );
        if (!confirmed) return false;

        let regenerateManifest = false;
        if (hasReactorManifest && hasRpgMakerManifest) {
            regenerateManifest = await ui.showConfirm(
                this._tt('Plugin Manifest'),
                this._tt("Rebuild reactor_plugins.js from the project's plugins.js?") + '\n\n'
                + this._tt('Rebuild replaces the Reactor plugin manifest with the RPG Maker one.') + '\n'
                + this._tt('Keep Current leaves reactor_plugins.js unchanged.'),
                this._tt('Rebuild'),
                this._tt('Keep Current')
            );
        }

        const gameTitle = this.databaseManager.data.system?.gameTitle || this.currentProject.name;
        const result = await pm.installReactorRuntime(projectPath, gameTitle, { regenerateManifest });
        if (!result.ok) {
            await ui.showAlert(
                title,
                `${this._tt('Could not install the Reactor runtime:')}\n${result.error}`
            );
            return false;
        }
        window.RRAchievements?.earn('RUNTIME_INSTALL');
        await ui.showAlert(
            title,
            this._tt('Reactor runtime installed. Playtest and deployment now use the RPG Reactor engine.')
            + (result.archivedTo ? `\n\n${this._tt('The previous RPG Maker runtime was archived to')} ${result.archivedTo} ${this._tt('in the project folder.')}` : '')
        );
        return true;
    }

    async loadMap(mapId, options = {}) {
        const tilemapManager = this.tilemapManager;
        if (!tilemapManager) {
            return false;
        }
        // The map already open is not loaded again, and nothing of its own load is cancelled: its parallax and image
        // layers, still drawing, dropped their picture when the load counter moved for a click on the same map.
        if (tilemapManager.currentMap?.id === mapId && !options.forceReload) {
            // Another map still loading: a click on the open one keeps it, and that load is let go.
            if (this._mapLoadPending) { ++this._mapLoadRequest; tilemapManager.cancelPendingMapLoad?.(); this._mapLoadPending = false; }
            return true;
        }
        const request = ++this._mapLoadRequest;
        tilemapManager.cancelPendingMapLoad?.();
        // The event window floats over the map: it closes with it, asking first about unapplied edits.
        const eventEditor = this.eventManager?.eventEditor;
        if (eventEditor?.closeForMapChange && !await eventEditor.closeForMapChange({ ask: !options.skipDirtyCheck })) return false;
        if (!options.skipDirtyCheck && !await this.confirmUnsavedChanges('map')) return false;
        if (request !== this._mapLoadRequest || tilemapManager !== this.tilemapManager) return false;

        this.mediaSurfacePreviewManager?.beforeMapChange?.();
        this._mapLoadPending = true;
        const success = await tilemapManager.loadMap(mapId);
        if (request === this._mapLoadRequest) this._mapLoadPending = false;
        if (request !== this._mapLoadRequest || tilemapManager !== this.tilemapManager) return false;

        if (success) {
            // Save last edited map
            localStorage.setItem(this.getLastMapStorageKey(), mapId.toString());

            // Highlight selected map in list
            this.highlightCurrentMap(mapId);

            // This callback will be set by main app
            if (this.onMapLoaded) {
                this.onMapLoaded();
            }

            this.refreshMap3DView();
            this.structureWorkshop?.mapChanged?.();
            this.structure2DWorkshop?.mapChanged?.();
            this.structure2DStamp?.mapChanged?.();

            return true;
        } else {
            this.mediaSurfacePreviewManager?.setMap?.(tilemapManager.currentMap, tilemapManager);
            // A click in the map list that does nothing says why.
            const reason = tilemapManager.lastLoadError;
            this.uiManager.showMapNote?.(`${this._tt('This map could not be opened.')}${reason ? ' ' + reason : ''}`);
            return false;
        }
    }

    /**
     * Open the Structure workshop's plot, a map with no file, the way
     * loadMap opens a real one (the caller has asked about unsaved work).
     */
    async openWorkshopMap(mapData) {
        const request = ++this._mapLoadRequest;
        const tilemapManager = this.tilemapManager;
        if (!tilemapManager?.loadMapObject) return false;
        tilemapManager.cancelPendingMapLoad?.();
        this.mediaSurfacePreviewManager?.beforeMapChange?.();
        const success = await tilemapManager.loadMapObject(mapData);
        if (request !== this._mapLoadRequest || tilemapManager !== this.tilemapManager || !success) return false;
        this.highlightCurrentMap(-1);
        if (this.onMapLoaded) this.onMapLoaded();
        this.refreshMap3DView();
        return true;
    }

    // Highlight the currently selected map in the maps list
    highlightCurrentMap(mapId) {
        let selectedElement = null;
        document.querySelectorAll('#maps-list [data-map-id], #quick-access-list [data-map-id]').forEach(item => {
            item.classList.remove('selected');
            if (parseInt(item.getAttribute('data-map-id')) === mapId) {
                item.classList.add('selected');
                selectedElement = item;
            }
        });

        // Scroll selected map into view
        if (selectedElement) {
            setTimeout(() => {
                selectedElement.scrollIntoView({
                    behavior: 'auto',
                    block: 'nearest',
                    inline: 'nearest'
                });
            }, 0);
        }
    }

    getCurrentProject() {
        return this.currentProject;
    }

    isProjectLoaded() {
        return this.projectLoaded;
    }

    getTilemapManager() {
        return this.tilemapManager;
    }

    /**
     * Rebuild the 3D viewport, when one is showing.
     *
     * Called after a map loads and after edits land, so the 3D view follows the
     * map instead of freezing on whatever was open when it was switched on.
     * A no-op — and free — while the viewport is off.
     */
    refreshMap3DView() {
        const enabled = !!this.mapEditor3D?.isEnabled?.();
        // 3D is a view preference remembered per map: a map last edited in
        // 3D comes back in 3D, in this session or the next, and switching to
        // a map that was left in 2D switches the view with it.
        const wanted = this.map3DViewRemembered(this.tilemapManager?.currentMap?.id);
        if (wanted !== enabled && typeof this.reconcileMap3DView === 'function') {
            this.reconcileMap3DView(wanted);
            return;
        }
        if (!enabled) return;
        this.mapEditor3D.rebuild().catch(error => {
            console.error('Failed to rebuild the 3D view:', error);
            this.mapEditor3D.fail?.(error);
        });
    }

    getRegionManager() {
        return this.regionManager;
    }

    getObject3DManager() {
        return this.object3DManager;
    }

    getMapInfos() {
        return this.currentProject?.maps || null;
    }

    getMapEditor() {
        return this.mapEditor;
    }

    setMapEditor(mapEditor) {
        this.mapEditor = mapEditor;
        this.bindMapEditorSurfaces();
    }

    /**
     * Give the map editor the surfaces it paints through.
     *
     * One place, called from both ends — whenever the surfaces are rebuilt and
     * whenever the editor arrives — so neither has to remember about the other.
     * Each of these is constructed around a TilemapManager, and that is rebuilt
     * per project, so a reference kept across a project switch points at the
     * previous project's map.
     */
    bindMapEditorSurfaces() {
        if (!this.mapEditor) return;
        if (this.tilemapManager) this.mapEditor.tilemapManager = this.tilemapManager;
        if (this.regionManager) this.mapEditor.regionManager = this.regionManager;
        if (this.object3DManager) {
            this.mapEditor.object3DManager = this.object3DManager;
            // The manager reaches back for undo and for the palette's brush.
            this.object3DManager.mapEditor = this.mapEditor;
        }
    }

    /**
     * Rebind both tileset surfaces after the database rewrites Tilesets.json.
     *
     * Neither reloads on its own: the palette reads the file when a map opens
     * and the map canvas captures its tileset record at the same moment, so
     * assigning a sheet had no visible effect until the editor was restarted,
     * and tiles painted from a newly added sheet rendered nothing.
     *
     * The map canvas reloads only the slots that changed and repaints only if
     * the map actually uses them; the palette re-reads the file, which is cheap
     * because it renders one sheet at a time.
     */
    async refreshTilesetSurfaces(tilesetId = null) {
        const mapData = this.tilemapManager?.currentMap;
        if (!mapData) return false;

        const mapTilesetId = mapData.tilesetId || 1;
        // A save against some other tileset cannot affect what is on screen.
        if (tilesetId != null && Number(tilesetId) !== Number(mapTilesetId)) return false;

        const tileset = this.databaseManager?.data?.tilesets?.[mapTilesetId];
        if (tileset && this.tilemapManager?.refreshTilesetImages) {
            await this.tilemapManager.refreshTilesetImages(tileset);
        }
        if (this.tilesetPaletteViewer?.loadTilesetForMap) {
            await this.tilesetPaletteViewer.loadTilesetForMap(mapData);
        }
        // Passability edited in the database shows on the map at once.
        if (tileset && this.tilemapManager) this.tilemapManager.currentTileset = tileset;
        this.tilemapManager?.refreshPassage?.();
        this.mapEditor3D?.refreshPassage?.();
        // The 3D view was built from the tileset as it was (its sheets, its flags): it builds again from this one.
        if (this.mapEditor3D?.isEnabled?.()) this.refreshMap3DView();
        return true;
    }

    /**
     * Listen once for tileset saves, coalescing bursts.
     *
     * The tileset editor announces a save on every flag edit as well as on an
     * image assignment, so a few seconds of clicking passability emits a stream
     * of these. Without the delay each one would re-read the file and diff the
     * sheets.
     */
    installTilesetSaveListener() {
        if (this._tilesetSavedHandler || typeof document === 'undefined') return;
        this._tilesetSavedHandler = event => {
            const tilesetId = event?.detail?.tilesetId ?? null;
            if (this._tilesetSavedTimer) clearTimeout(this._tilesetSavedTimer);
            this._tilesetSavedTimer = setTimeout(() => {
                this._tilesetSavedTimer = null;
                this.refreshTilesetSurfaces(tilesetId);
            }, 150);
        };
        document.addEventListener('rr-tileset-saved', this._tilesetSavedHandler);
    }

    setTilesetPaletteViewer(viewer) {
        this.tilesetPaletteViewer = viewer;
        this.installTilesetSaveListener();
    }

    _t(key, params) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.t(key, params) : key;
    }

    _tt(text) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
    }

    // Show context menu for map
    /** Menu for the empty part of the map tree: a new root-level map, or paste. */
    showMapListContextMenu(x, y) {
        this.showContextMenuItems(x, y, [
            { label: this._t('mapCtx.newMap'), action: () => this.createNewMap(null) },
            { label: this._t('mapCtx.pasteMap'), action: () => this.pasteMap(null) }
        ]);
    }

    /** Menu for the empty part of Quick Access: toggles the open map. */
    showQuickAccessContextMenu(x, y) {
        const currentId = this.tilemapManager?.currentMap?.id ?? null;
        const map = currentId ? (this.currentProject?.maps || [])[currentId] : null;
        const inQuick = !!(map && map.quick === true);
        this.showContextMenuItems(x, y, [{
            label: this._tt(inQuick ? 'Remove current map from Quick Access' : 'Add current map to Quick Access'),
            action: () => this.toggleQuickAccess(currentId),
            enabled: !!map
        }]);
    }

    showMapContextMenu(x, y, mapId) {
        // Check if map is already in quick access
        const map = this.currentProject.maps[mapId];
        const isInQuickAccess = map && map.quick === true;
        const deleteMapIds = this.getMapAndDescendantIds(mapId);
        const remainingMapCount = (this.currentProject.maps || [])
            .filter(mapInfo => mapInfo && !deleteMapIds.includes(mapInfo.id))
            .length;
        const canDeleteMap = !!map && typeof nw !== 'undefined' && remainingMapCount > 0;

        const menuItems = [
            { label: this._t('mapCtx.editMap'), action: () => this.editMap(mapId) },
            { label: this._t('mapCtx.newMap'), action: () => this.createNewMap(mapId) },
            {
                label: this._t(isInQuickAccess ? 'mapCtx.removeQuick' : 'mapCtx.addQuick'),
                action: () => this.toggleQuickAccess(mapId)
            },
            { separator: true },
            { label: this._t('mapCtx.copyMap'), action: () => this.copyMap(mapId), enabled: true },
            { label: this._t('mapCtx.pasteMap'), action: () => this.pasteMap(mapId), enabled: true },
            { label: this._t('mapCtx.deleteMap'), action: () => this.deleteMap(mapId), enabled: canDeleteMap },
            { separator: true },
            { label: this._t('mapCtx.saveImage'), action: () => this.saveMapAsImage(mapId), enabled: !!map && typeof nw !== 'undefined' },
            // Tiled (mapeditor.org): the map out as a .tmj with its tiles' pictures, and back into the open map.
            { label: this._tt('Export to Tiled (experimental)…'), action: () => this.exportMapToTiled(mapId), enabled: !!map && typeof nw !== 'undefined' },
            { label: this._tt('Import from Tiled (experimental)…'), action: () => this.importMapFromTiled(mapId),
                enabled: !!map && typeof nw !== 'undefined' && this.tilemapManager?.currentMap?.id === mapId }
        ];

        this.showContextMenuItems(x, y, menuItems);
    }

    /** Show a themed context menu of {label, action, enabled} / {separator} items at page coordinates. */
    showContextMenuItems(x, y, menuItems) {
        // Remove any existing context menu
        this.hideMapContextMenu();

        const contextMenu = document.createElement('div');
        contextMenu.id = 'map-context-menu';
        contextMenu.style.cssText = `
            position: fixed;
            background-color: var(--color-bg-menubar);
            border: 1px solid var(--color-border);
            border-radius: 4px;
            padding: 4px 0;
            z-index: 10001;
            min-width: 200px;
            box-shadow: 0 4px 8px rgba(0, 0, 0, 0.3);
            visibility: hidden;
        `;

        menuItems.forEach(item => {
            if (item.separator) {
                const separator = document.createElement('div');
                separator.style.cssText = 'height: 1px; background-color: var(--color-border); margin: 4px 0;';
                contextMenu.appendChild(separator);
            } else {
                const menuItem = document.createElement('div');
                menuItem.textContent = item.label;
                const isEnabled = item.enabled !== false;
                menuItem.dataset.disabled = String(!isEnabled);
                menuItem.setAttribute('role', 'menuitem');
                menuItem.style.cssText = `
                    padding: 6px 16px;
                    cursor: ${isEnabled ? 'pointer' : 'default'};
                    color: ${isEnabled ? 'var(--color-text)' : 'var(--color-text-dim)'};
                    font-size: 13px;
                    transition: background-color 0.15s;
                `;

                if (isEnabled) {
                    // Accent hover — same convention as the menubar dropdowns
                    // (.html-menu-option:hover), not the old hardcoded blue.
                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.backgroundColor = 'var(--color-accent-tint-25)';
                        menuItem.style.color = 'var(--color-text-strong)';
                    });
                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.backgroundColor = 'transparent';
                        menuItem.style.color = 'var(--color-text)';
                    });
                    menuItem.addEventListener('click', () => {
                        item.action();
                        this.hideMapContextMenu();
                    });
                }

                contextMenu.appendChild(menuItem);
            }
        });

        document.body.appendChild(contextMenu);

        // Calculate proper position to keep menu on screen
        const menuRect = contextMenu.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // Adjust horizontal position if menu would go off right edge
        let finalX = x;
        if (x + menuRect.width > viewportWidth) {
            finalX = viewportWidth - menuRect.width - 10; // 10px margin from edge
        }

        // Adjust vertical position if menu would go off bottom edge
        let finalY = y;
        if (y + menuRect.height > viewportHeight) {
            finalY = viewportHeight - menuRect.height - 10; // 10px margin from edge
        }

        // Apply final position and make visible
        contextMenu.style.left = `${finalX}px`;
        contextMenu.style.top = `${finalY}px`;
        contextMenu.style.visibility = 'visible';
        contextMenu.setAttribute('role', 'menu');
        window.RRKeyboardNavigation?.menu(contextMenu, {
            items: () => contextMenu.children,
            isDisabled: row => row.dataset.disabled === 'true',
            close: () => this.hideMapContextMenu()
        });

        // Close menu when clicking outside
        const closeMenu = (e) => {
            if (!contextMenu.contains(e.target)) {
                this.hideMapContextMenu();
                document.removeEventListener('click', closeMenu);
            }
        };
        setTimeout(() => {
            document.addEventListener('click', closeMenu);
        }, 0);
    }

    hideMapContextMenu() {
        const existingMenu = document.getElementById('map-context-menu');
        if (existingMenu) {
            existingMenu._rrMenuKeys?.dispose();
            existingMenu.remove();
        }
    }

    // Toggle quick access for a map
    toggleQuickAccess(mapId) {
        const map = this.currentProject.maps[mapId];
        if (map) {
            map.quick = !map.quick;
            // If currently viewing quick access tab, refresh it
            const quickAccessTab = document.getElementById('quick-access-tab');
            if (quickAccessTab && quickAccessTab.classList.contains('active')) {
                this.renderQuickAccessList();
            }
        }
    }

    // Edit map properties
    editMap(mapId) {
        let map = null;

        // If this is the currently loaded map in TilemapManager, use that data (most up-to-date)
        if (this.tilemapManager && this.tilemapManager.currentMap && this.tilemapManager.currentMap.id === mapId) {
            map = this.tilemapManager.currentMap;
        } else {
            // Load map data from disk (Map###.json)
            if (typeof nw !== 'undefined') {
                const fs = require('fs');
                const path = require('path');
                const mapFile = `Map${String(mapId).padStart(3, '0')}.json`;
                const mapPath = path.join(this.currentProject.path, 'data', mapFile);

                if (fs.existsSync(mapPath)) {
                    try {
                        map = RRJson.parse(fs.readFileSync(mapPath));
                        map.id = mapId;
                        // The 3D section edits the sidecar, which lives beside
                        // the map rather than in it.
                        this.tilemapManager?.loadMapSidecar?.(map);
                    } catch (e) {
                        console.error(`Could not read ${mapFile}:`, e);
                        RRDialog.alert(`${this._tt('Could not open map properties:')} ${mapFile} ${this._tt('is unreadable or corrupt.')}`, { title: this._t('mapProps.title'), kind: 'error' });
                        return;
                    }
                }
            }
        }

        if (!map) {
            return;
        }

        // Get the map name from MapInfos (the actual map name, not displayName)
        const mapInfo = this.currentProject.maps && this.currentProject.maps[mapId];
        if (mapInfo && mapInfo.name) {
            map.name = mapInfo.name;
        } else {
            // Fallback to displayName if no map name in MapInfos
            map.name = map.displayName || '';
        }

        this.openMapPropertiesModal(map);
    }

    // Create new map
    createNewMap(afterMapId = this.tilemapManager?.currentMap?.id ?? null) {
        const newMapId = this.getNextAvailableMapId();
        if (!newMapId) {
            RRDialog.alert(`${this._tt('Map')} ${this._tt('Max:')} ${globalThis.RR_LIMITS?.MAP_COUNT || 2000}`, { title: this._t('mapCtx.newMap'), kind: 'warning' });
            return;
        }
        // Create a default map object
        const newMap = {
            id: newMapId,
            name: 'New Map',
            displayName: '',
            tilesetId: this.newMapTilesetId(afterMapId),
            width: 17,
            height: 13,
            scrollType: 0,
            autoplayBgm: false,
            autoplayBgs: false,
            bgm: { name: '', pan: 0, pitch: 100, volume: 100 },
            bgs: { name: '', pan: 0, pitch: 100, volume: 80 },
            battleback1Name: '',
            battleback2Name: '',
            specifyBattleback: false,
            disableDashing: false,
            parallaxName: '',
            parallaxLoopX: false,
            parallaxLoopY: false,
            parallaxShow: false,
            parallaxSx: 0,
            parallaxSy: 0,
            encounterList: [],
            encounterStep: 30,
            note: '',
            data: [],
            events: []
        };

        this.openMapPropertiesModal(newMap, true, afterMapId);
    }

    /**
     * The tileset a new map starts on: that of the map it is made from in the tree (the open map when
     * none was named); else the first tileset with a picture in it. Tileset 1 can be an empty record.
     */
    newMapTilesetId(sourceMapId = null) {
        const tilesets = this.databaseManager?.data?.tilesets || [];
        const open = this.tilemapManager?.currentMap;
        let source = null;
        if (open && (sourceMapId == null || open.id === sourceMapId)) source = open.tilesetId;
        else if (sourceMapId != null) source = this.mapFileTilesetId(sourceMapId);
        if (source && tilesets[source]) return source;
        const drawn = tilesets.find(tileset => tileset && Array.isArray(tileset.tilesetNames) && tileset.tilesetNames.some(name => !!name));
        return drawn ? drawn.id : 1;
    }

    /** The tileset a map's file names, or null when it cannot be read. */
    mapFileTilesetId(mapId) {
        if (typeof nw === 'undefined' || !this.currentProject?.path) return null;
        try {
            const fs = require('fs');
            const path = require('path');
            const file = path.join(this.currentProject.path, 'data', `Map${String(mapId).padStart(3, '0')}.json`);
            return RRJson.parse(fs.readFileSync(file)).tilesetId || null;
        } catch (error) {
            return null;
        }
    }

    getNextMapId() {
        return this.getNextAvailableMapId();
    }

    // Open map properties modal
    openMapPropertiesModal(mapData, isNewMap = false, afterMapId = null) {
        const modal = document.getElementById('map-properties-modal');
        if (!modal) {
            return;
        }

        // Store current map data and mode
        this.currentEditingMap = mapData;
        this.isCreatingNewMap = isNewMap;
        this.newMapPlacementAnchorId = isNewMap ? afterMapId : null;

        // Populate form fields
        this.populateMapPropertiesForm(mapData);

        // Setup modal controls
        this.setupMapPropertiesModalControls();
        this.setupMapResizeAnchorControls();

        // The heading names the map being edited, so it is composed after the
        // form is populated and re-composed as the name field is edited.
        this.updateMapPropertiesTitle();

        // Show modal
        modal.style.display = 'flex';
        // Tab stays inside and Escape is Cancel, unless a picker opened from here lies on top.
        window.RRKeyboardNavigation?.modal(modal, {
            onEscape: () => {
                const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
                if (!top || modal.contains(top)) document.getElementById('map-properties-cancel-btn')?.click();
            },
            container: () => modal.firstElementChild || modal
        })?.enter();
    }

    /**
     * Compose the Map Properties heading as `<base> | <id>: <name>`.
     *
     * The name is read from the live input rather than the map record so the
     * heading follows edits in General Settings before they are committed —
     * Cancel discards them, and the heading never claims a rename that was not
     * saved. Written through `textContent`, so an authored map name containing
     * markup cannot reach the editor's own interface as HTML.
     */
    updateMapPropertiesTitle() {
        const title = document.getElementById('map-properties-title');
        if (!title) return;

        const base = this.isCreatingNewMap ? this._t('mapCtx.newMap') : this._t('mapProps.title');
        const mapData = this.currentEditingMap;
        if (!mapData) {
            title.textContent = base;
            return;
        }

        const nameInput = document.getElementById('map-name-input');
        const name = (nameInput ? nameInput.value : mapData.name) || this._t('common.unnamed');
        // A map without an id is not a state the modal reaches today, but the
        // heading degrades to the name rather than printing a padded "000".
        title.textContent = Number.isFinite(mapData.id)
            ? `${base} | ${String(mapData.id).padStart(3, '0')}: ${name}`
            : `${base} | ${name}`;
    }

    populateMapPropertiesForm(mapData) {
        // General Settings
        document.getElementById('map-name-input').value = mapData.name || '';
        document.getElementById('map-display-name-input').value = mapData.displayName || '';
        document.getElementById('map-width-input').value = mapData.width || 17;
        document.getElementById('map-height-input').value = mapData.height || 13;
        document.getElementById('map-scroll-type-select').value = mapData.scrollType || 0;
        document.getElementById('map-encounter-steps-input').value = mapData.encounterStep || 30;
        document.getElementById('map-disable-dashing-checkbox').checked = mapData.disableDashing || false;

        this.populateScreenFilterForm(mapData);

        // Populate tileset dropdown
        this.populateTilesetDropdown();
        // A map whose tileset is no longer in the database keeps naming it: OK must not hand it another one.
        this.selectTilesetOption(document.getElementById('map-tileset-select'), mapData.tilesetId || 1, !this.isCreatingNewMap);

        // BGM / BGS: the track and its levels are chosen in the audio
        // picker, which is also where it plays; the form shows the choice.
        this._mapAudio = {
            bgm: this.mapAudioChoice(mapData.bgm, 100),
            bgs: this.mapAudioChoice(mapData.bgs, 80)
        };
        for (const type of ['bgm', 'bgs']) {
            const checkbox = document.getElementById(`map-autoplay-${type}-checkbox`);
            checkbox.checked = (type === 'bgm' ? mapData.autoplayBgm : mapData.autoplayBgs) || false;
            document.getElementById(`map-${type}-picker`).style.display = checkbox.checked ? 'block' : 'none';
            this.renderMapAudioChoice(type);
        }
        this.populateBgmSequenceForm(mapData);
        this.populateMapMusicLibraryForm(mapData);

        // Battleback Settings
        const battlebackCheckbox = document.getElementById('map-specify-battleback-checkbox');
        const battlebackPicker = document.getElementById('map-battleback-picker');
        battlebackCheckbox.checked = mapData.specifyBattleback || false;
        // 'grid' matches the element's own grid-template-columns; 'flex' ignored it.
        battlebackPicker.style.display = battlebackCheckbox.checked ? 'grid' : 'none';

        this.populateBattlebackDropdowns();
        document.getElementById('map-battleback1-select').value = mapData.battleback1Name || '';
        document.getElementById('map-battleback2-select').value = mapData.battleback2Name || '';

        // Parallax Settings
        this.populateParallaxDropdown();
        const parallaxSelect = document.getElementById('map-parallax-image-select');
        const parallaxValue = mapData.parallaxName || '';
        parallaxSelect.value = parallaxValue;

        // If parallax value not found in dropdown, add it as a missing option
        if (parallaxValue && parallaxSelect.value !== parallaxValue) {
            const option = document.createElement('option');
            option.value = parallaxValue;
            option.textContent = `${parallaxValue} ${this._tt('(missing)')}`;
            option.style.color = 'var(--color-danger-bright)';
            parallaxSelect.appendChild(option);
            parallaxSelect.value = parallaxValue;
        }
        this.updateParallaxPreview();

        document.getElementById('map-parallax-loop-x-checkbox').checked = mapData.parallaxLoopX || false;
        document.getElementById('map-parallax-loop-y-checkbox').checked = mapData.parallaxLoopY || false;
        document.getElementById('map-parallax-show-checkbox').checked = mapData.parallaxShow || false;
        document.getElementById('map-parallax-sx-input').value = mapData.parallaxSx || 0;
        document.getElementById('map-parallax-sy-input').value = mapData.parallaxSy || 0;

        // 3D
        this.populateMap3DForm(mapData);

        // Note, less the <3d> tag the 3D checkbox stands for.
        document.getElementById('map-note-textarea').value = this.noteWithout3D(mapData.note);
        // Battle on sight shows what the note says (<battle trigger: N>).
        if (typeof window !== 'undefined' && window.RRBattleSetup?.syncMapTrigger) window.RRBattleSetup.syncMapTrigger();

        // Encounters
        this.populateEncountersList(mapData.encounterList || []);
    }

    populateTilesetDropdown() {
        const select = document.getElementById('map-tileset-select');
        select.innerHTML = `<option value="1">${this._tt('Tileset 1')}</option>`; // Default option

        if (this.databaseManager && this.databaseManager.data.tilesets) {
            const tilesets = this.databaseManager.data.tilesets;
            select.innerHTML = '';
            tilesets.forEach((tileset, index) => {
                if (tileset && index > 0) { // Skip index 0 (null)
                    const tilesetId = tileset.id || index;
                    const option = document.createElement('option');
                    option.value = tilesetId;
                    // Lead with the database id so a tileset can be matched to
                    // its numbered row. Four digits, matching the Change
                    // Tileset command's picker — both list the same database
                    // and would otherwise label the same entry differently.
                    option.textContent = `${String(tilesetId).padStart(4, '0')}: ` +
                        (tileset.name || this._t('common.unnamed'));
                    select.appendChild(option);
                }
            });
        }

        // A select with no options renders as an empty sliver. A project whose
        // tilesets are all cleared still needs a control of normal height that
        // says so, rather than a collapsed bar.
        if (select.options.length === 0) {
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = this._t('common.none');
            select.appendChild(placeholder);
        }
    }

    /**
     * Point the dropdown at `tilesetId`, falling back to the first real entry.
     *
     * Assigning a value with no matching option leaves selectedIndex at -1: the
     * control then draws nothing and collapses to its padding, which reads as a
     * broken widget. Maps reach that state whenever their tileset was cleared
     * from the database, or when a new map defaults to id 1 in a project whose
     * tilesets start higher up.
     */
    selectTilesetOption(select, tilesetId, keepMissing = false) {
        if (!select) return '';
        select.value = String(tilesetId ?? '');
        // `keepMissing`: an id the database no longer has is listed as missing and stays the choice, as a
        // missing parallax is, so OK writes the map's own tileset back and not the first one in the list.
        if (keepMissing && Number(tilesetId) > 0 && select.value !== String(tilesetId) && typeof document !== 'undefined') {
            const option = document.createElement('option');
            option.value = String(tilesetId);
            option.textContent = `${String(tilesetId).padStart(4, '0')}: ${this._tt('(missing)')}`;
            option.style.color = 'var(--color-danger-bright)';
            select.appendChild(option);
            select.value = String(tilesetId);
        }
        if (select.selectedIndex < 0) {
            select.selectedIndex = select.options.length > 0 ? 0 : -1;
        }
        return select.value;
    }

    /** The height-field/sidecar module, absent on a host that never loaded it. */
    mapElevation() {
        if (typeof RRMapElevation !== 'undefined' && RRMapElevation) return RRMapElevation;
        return (typeof window !== 'undefined' && window.RRMapElevation) || null;
    }

    /** A map's bgm/bgs record with the defaults filled in. */
    mapAudioChoice(audio, defaultVolume) {
        const number = (value, fallback) => {
            const parsed = parseInt(value, 10);
            return Number.isFinite(parsed) ? parsed : fallback;
        };
        return {
            name: (audio && audio.name) || '',
            volume: number(audio && audio.volume, defaultVolume),
            pitch: number(audio && audio.pitch, 100),
            pan: number(audio && audio.pan, 0)
        };
    }

    /**
     * The BGM sequence list. The editor holds the working copy; its enabled
     * flag is whether a sequence plays at all, chosen in the music picker, and
     * a disabled sequence keeps its entries so switching back loses nothing.
     */
    populateBgmSequenceForm(mapData) {
        const container = document.getElementById('map-bgm-sequence-editor');
        if (!container || typeof RRBgmSequenceEditor === 'undefined') {
            this._bgmSequenceEditor = null;
            this._mapBgmSequence = mapData.bgmSequence || null;
            return;
        }
        if (!this._bgmSequenceEditor || this._bgmSequenceEditor.container !== container) {
            this._bgmSequenceEditor = new RRBgmSequenceEditor({
                container,
                tt: text => this._tt(text),
                t: (key, params) => this._t(key, params),
                pickTrack: options => this.pickSequenceTrack(options),
                listTracks: () => this.bgmTrackNames(),
                projectPath: () => this.currentProject?.path,
                // Move to library is offered only while there is something to move.
                onEdit: () => this.renderMapBgmSequence()
            });
        }
        this._bgmSequenceEditor.load(mapData.bgmSequence);
    }

    /** The sequence as the form holds it: the editor's copy, or what the map had when there is no form. */
    mapBgmSequenceFromForm() {
        if (this._bgmSequenceEditor) return this._bgmSequenceEditor.value();
        if (typeof RRBgmSequenceEditor !== 'undefined') return RRBgmSequenceEditor.normalize(this._mapBgmSequence);
        return this._mapBgmSequence || null;
    }

    /** Database > Music Sequences entries, for the pickers; empty before a project opens. */
    musicSequenceLibrary() {
        const manager = this.databaseManager;
        return manager && typeof manager.getMusicSequences === 'function' ? manager.getMusicSequences() : [];
    }

    /**
     * The map's library choices: which entry plays as its music (0 is the
     * sequence stored on the map) and which as its battle music. A Move to
     * library waiting for OK lives only here, so Cancel leaves nothing behind.
     */
    populateMapMusicLibraryForm(mapData) {
        this._pendingSequenceMove = null;
        this._mapBgmSequenceSource = Number(mapData.bgmSequenceId) || 0;
        this._mapBattleBgm = typeof RRBattleMusic !== 'undefined'
            ? RRBattleMusic.normalize(mapData.battleBgm) : (mapData.battleBgm || null);
        if (this._mapBgmSequenceSource > 0) {
            // A library sequence is on whether or not the map keeps one of its own.
            this.setMapBgmSequenceEnabled(true);
        }
        this.renderMapBgmSequence();
        this.renderMapBattleMusic();
    }

    /** Show the map's battle music: a track, a library sequence by name, or (None). */
    renderMapBattleMusic() {
        const label = document.getElementById('map-battle-bgm-track');
        if (!label || typeof RRBattleMusic === 'undefined') return;
        label.textContent = RRBattleMusic.label(this._mapBattleBgm, this.databaseManager, text => this._tt(text));
        label.style.color = this._mapBattleBgm ? 'var(--color-text)' : 'var(--color-text-muted)';
        const clear = document.getElementById('map-battle-bgm-clear-btn');
        if (clear) clear.textContent = this._tt('Clear');
    }

    /** Battle music for this map, a track or a library sequence, through the shared picker. */
    openMapBattleMusicPicker() {
        if (typeof RRBattleMusic === 'undefined') return;
        RRBattleMusic.open({
            databaseManager: this.databaseManager,
            projectPath: this.currentProject?.path,
            current: this._mapBattleBgm,
            zIndex: 10010,
            onOk: audio => {
                this._mapBattleBgm = RRBattleMusic.normalize(audio);
                this.renderMapBattleMusic();
            }
        });
    }

    /**
     * Which sequence the map's music plays, as the picker's Music sequence row
     * names it: '0' none (the track plays), 'map' the one stored on this map,
     * 'new' a Move to library waiting for OK, or a library entry's id.
     */
    mapBgmSequenceChoice() {
        const sequence = this.mapBgmSequenceFromForm();
        if (!sequence || !sequence.enabled) return '0';
        if (this._pendingSequenceMove) return 'new';
        const source = Number(this._mapBgmSequenceSource) || 0;
        return source > 0 ? String(source) : 'map';
    }

    /** "Music sequence: Name" for the form, or null while the track plays. */
    mapBgmSequenceLabel() {
        const choice = this.mapBgmSequenceChoice();
        if (choice === '0') return null;
        let name;
        if (choice === 'map') {
            name = this._tt('Stored on this map');
        } else if (choice === 'new') {
            name = this._tt('(new) {name}').split('{name}').join(this._pendingSequenceMove.name);
        } else {
            const manager = this.databaseManager;
            const entry = manager && typeof manager.getMusicSequence === 'function' ? manager.getMusicSequence(Number(choice)) : null;
            name = entry ? entry.name : this._tt('(missing)');
        }
        return `${this._tt('Music sequence')}: ${name}`;
    }

    /** Switch the map's sequence on or off, keeping its entries either way. */
    setMapBgmSequenceEnabled(enabled) {
        if (this._bgmSequenceEditor) {
            this._bgmSequenceEditor.setEnabled(enabled);
        } else {
            this._mapBgmSequence = Object.assign({ entries: [] }, this._mapBgmSequence || {}, { enabled: !!enabled });
        }
    }

    /** Apply the picker's Music sequence row (values as mapBgmSequenceChoice names them). */
    setMapBgmSequenceChoice(value) {
        const choice = String(value);
        if (choice === 'new') {
            if (this._pendingSequenceMove) this.setMapBgmSequenceEnabled(true);
        } else {
            // Anything else abandons a move waiting for OK.
            this._pendingSequenceMove = null;
            if (choice === '0') {
                this.setMapBgmSequenceEnabled(false);
            } else {
                this._mapBgmSequenceSource = choice === 'map' ? 0 : (Number(choice) || 0);
                this.setMapBgmSequenceEnabled(true);
            }
        }
        this.renderMapBgmSequence();
    }

    /** The Music sequence row for the map music picker: (None), this map's own, a staged move, then the library. */
    mapBgmSequenceRow() {
        if (typeof RRBattleMusic === 'undefined') return null;
        const extraOptions = [{ value: 'map', label: this._tt('Stored on this map') }];
        if (this._pendingSequenceMove) {
            extraOptions.push({ value: 'new', label: this._tt('(new) {name}').split('{name}').join(this._pendingSequenceMove.name) });
        }
        return RRBattleMusic.sequenceRow(this.databaseManager, this.mapBgmSequenceChoice(), text => this._tt(text), {
            extraOptions,
            hint: this._tt('A sequence stored on this map, or one from Database › Music Sequences, plays instead of the track below, which stays as its fallback.')
        });
    }

    /** Show what belongs to the chosen sequence under the music row, and the choice itself. */
    renderMapBgmSequence() {
        const choice = this.mapBgmSequenceChoice();
        const show = (id, visible, display = '') => {
            const element = document.getElementById(id);
            if (element) element.style.display = visible ? display : 'none';
        };
        const stored = choice === 'map';
        const staged = choice === 'new';
        const inline = this.mapBgmSequenceFromForm();
        const canMove = stored && !!(inline && inline.entries && inline.entries.length);
        show('map-bgm-sequence', choice !== '0', 'block');
        show('map-bgm-sequence-editor', stored);
        show('map-bgm-sequence-library-hint', !stored && !staged);
        show('map-bgm-sequence-move-btn', canMove);
        // While a move waits for OK, its hint is the one that says nothing is saved yet.
        show('map-bgm-sequence-move-hint', canMove || staged);
        show('map-bgm-sequence-move-row', canMove || staged, 'flex');
        this.renderMapAudioChoice('bgm');
    }

    /** Move to library, first half: only the form changes until OK. */
    stageSequenceMove() {
        const sequence = this.mapBgmSequenceFromForm();
        if (!sequence || !sequence.entries || !sequence.entries.length) return;
        const moved = Object.assign({}, sequence, { enabled: true });
        const error = RRBgmSequenceEditor.validate(moved, text => this._tt(text));
        if (error) {
            RRDialog.alert(error, { title: this._t('mapProps.title'), kind: 'warning' });
            return;
        }
        // Map files carry no name of their own; the map list does.
        const mapId = this.currentEditingMap?.id;
        const name = document.getElementById('map-name-input')?.value
            || this.currentEditingMap?.name
            || this.currentProject?.maps?.[mapId]?.name
            || (mapId ? `Map ${String(mapId).padStart(3, '0')}` : '');
        this._pendingSequenceMove = { name, sequence: moved };
        this.renderMapBgmSequence();
    }

    /**
     * Move to library, the OK half: add the entry and save System.json before
     * the map is written, so a failure leaves the map with its own copy and
     * nothing lost. Returns the new id, or 0 when the library was not saved.
     */
    async commitSequenceMove() {
        const pending = this._pendingSequenceMove;
        const manager = this.databaseManager;
        const fail = () => {
            RRDialog.alert(this._tt('The music sequence library could not be saved.'), { title: this._t('mapProps.title'), kind: 'error' });
            return 0;
        };
        if (!pending || !manager || typeof manager.addEntry !== 'function' || !manager.data?.system) return fail();
        const entry = manager.addEntry('musicSequences', { name: pending.name, sequence: pending.sequence });
        if (!entry) return fail();
        const saved = !!this.currentProject?.path
            && await manager.saveJSON(this.currentProject.path, 'System.json', manager.data.system);
        if (!saved) {
            const list = manager.data.musicSequences;
            if (Array.isArray(list) && list[list.length - 1] === entry) list.pop();
            manager.mutationGeneration = (manager.mutationGeneration || 0) + 1;
            return fail();
        }
        this._pendingSequenceMove = null;
        this._mapBgmSequenceSource = entry.id;
        return entry.id;
    }

    /** The project's BGM track names, which the sequence list's starters are filled from. */
    bgmTrackNames() {
        if (!this.currentProject?.path || typeof RRAssetFiles === 'undefined') return [];
        try {
            const folder = require('path').join(this.currentProject.path, 'audio', 'bgm');
            return RRAssetFiles.listUnique(folder, RRAssetFiles.AUDIO_EXTENSIONS).map(file => file.name).filter(Boolean);
        } catch (error) {
            return [];
        }
    }

    /** A track for a sequence row or a palette pool, through the shared audio picker. */
    pickSequenceTrack(options) {
        return new Promise(resolve => {
            if (!this.currentProject?.path || !window.RRAudioPickerModal) return resolve(null);
            const path = require('path');
            const folder = path.join(this.currentProject.path, 'audio', 'bgm');
            RRAudioPickerModal.open({
                title: `${this._tt('Select')} BGM ${this._tt('File')}`,
                folderLabel: 'BGM',
                files: RRAssetFiles.listUnique(folder, RRAssetFiles.AUDIO_EXTENSIONS),
                selected: options.selected || '',
                levels: options.levels || null,
                previewLevels: options.previewLevels || undefined,
                loopDefault: false,
                zIndex: 10010,
                onOk: result => resolve(result),
                onCancel: () => resolve(null)
            });
        });
    }

    /** Show the chosen track and its levels for `type` ('bgm' | 'bgs'); a map's sequence is named in its place. */
    renderMapAudioChoice(type) {
        const choice = this._mapAudio?.[type];
        const track = document.getElementById(`map-${type}-track`);
        const levels = document.getElementById(`map-${type}-levels`);
        if (!choice || !track) return;
        const levelsText = choice.name
            ? this._t('mapProps.levels', { volume: choice.volume, pitch: choice.pitch, pan: choice.pan })
            : '';
        const sequence = type === 'bgm' ? this.mapBgmSequenceLabel() : null;
        if (sequence) {
            // The track is still the fallback, so it stays in sight under the sequence.
            track.textContent = sequence;
            track.style.color = 'var(--color-text)';
            if (levels) {
                const fallback = this._t('mapProps.fallbackTrack', { name: choice.name || this._t('common.none') });
                levels.textContent = levelsText ? `${fallback} · ${levelsText}` : fallback;
            }
            return;
        }
        track.textContent = choice.name || this._t('common.none');
        track.style.color = choice.name ? 'var(--color-text)' : 'var(--color-text-muted)';
        if (levels) levels.textContent = levelsText;
    }

    /**
     * Choose a BGM/BGS track in the shared audio picker, which plays it and
     * carries the volume/pitch/pan cards; OK writes the whole choice back.
     */
    openMapAudioPicker(type) {
        if (!this.currentProject?.path || !window.RRAudioPickerModal) return;
        const path = require('path');
        const folder = path.join(this.currentProject.path, 'audio', type);
        const choice = this._mapAudio?.[type] || this.mapAudioChoice(null, type === 'bgs' ? 80 : 100);
        const label = type.toUpperCase();
        // Map music chooses its sequence here too, in a row above the tracks, as battle music does.
        const sequenceRow = type === 'bgm' ? this.mapBgmSequenceRow() : null;

        RRAudioPickerModal.open({
            title: `${this._tt('Select')} ${label} ${this._tt('File')}`,
            folderLabel: label,
            files: RRAssetFiles.listUnique(folder, RRAssetFiles.AUDIO_EXTENSIONS),
            selected: choice.name,
            levels: { volume: choice.volume, pitch: choice.pitch, pan: choice.pan },
            loopDefault: true,
            zIndex: 10010,
            extraControls: sequenceRow ? sequenceRow.row : undefined,
            onOk: result => {
                this._mapAudio[type] = this.mapAudioChoice(result, type === 'bgs' ? 80 : 100);
                if (sequenceRow) this.setMapBgmSequenceChoice(sequenceRow.select.value);
                this.renderMapAudioChoice(type);
            }
        });
    }

    /** The note with the `<3d>` tag taken out; the 3D checkbox shows it. */
    noteWithout3D(note) {
        const elevation = this.mapElevation();
        const text = typeof note === 'string' ? note : '';
        if (!elevation) return text;
        return text.replace(/<3d>/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    }

    /** Fill the 3D section: the switch and the default camera (the room and the sky are set on the map: Build › Terrain › Room and Sky). */
    populateMap3DForm(mapData) {
        const elevation = this.mapElevation();
        const checkbox = document.getElementById('map-3d-checkbox');
        const options = document.getElementById('map-3d-options');
        if (!checkbox || !options) return;
        checkbox.checked = !!(elevation && elevation.hasNote(mapData));
        options.style.display = checkbox.checked ? 'block' : 'none';
        const physics = document.getElementById('map-physics-section');
        if (physics) physics.style.display = checkbox.checked ? '' : 'none';

        // How tall the map is (Z) and its room shape: the same settings as Build › Terrain › Room and Sky.
        const currentRoom = elevation && elevation.room ? elevation.room(mapData) : { height: 4 };
        const tall = document.getElementById('map-3d-room-height');
        if (tall) tall.value = currentRoom.height;
        const shapeSel = document.getElementById('map-3d-room-shape');
        if (shapeSel) shapeSel.value = currentRoom.shape || 'box';
        // The default camera: a mode, and blank overrides meaning "the mode's own".
        const camera = elevation && elevation.camera ? elevation.camera(mapData) : { mode: 'fixed' };
        const modeSelect = document.getElementById('map-3d-camera-select');
        if (modeSelect) modeSelect.value = camera.mode || 'fixed';
        for (const key of ['pitch', 'yaw', 'distance', 'fov']) {
            const input = document.getElementById(`map-3d-camera-${key}`);
            if (input) input.value = camera[key] === null || camera[key] === undefined ? '' : camera[key];
        }
        this.populateMapPhysicsForm(mapData);
    }

    /** The map's screen filter: its look, its strength and the camera's writing. */
    populateScreenFilterForm(mapData) {
        const select = document.getElementById('map-screen-filter-select');
        const strength = document.getElementById('map-screen-filter-strength');
        const camera = document.getElementById('map-screen-filter-camera');
        if (!select || !strength || !camera) return;
        const filter = (mapData && mapData.screenFilter) || {};
        select.value = filter.type || '';
        // A look this editor does not list (a newer Reactor's) shows as none and is kept unless another is chosen.
        if (select.selectedIndex < 0) select.value = '';
        this._screenFilterTouched = false;
        strength.value = String(filter.strength ?? 100);
        camera.checked = filter.camera === true;
        const show = () => {
            document.getElementById('map-screen-filter-options').style.display = select.value ? 'block' : 'none';
            document.getElementById('map-screen-filter-strength-value').textContent = `${strength.value}%`;
        };
        select.onchange = () => { this._screenFilterTouched = true; camera.checked = select.value === 'cctv'; show(); };
        strength.oninput = () => { this._screenFilterTouched = true; show(); };
        camera.onchange = () => { this._screenFilterTouched = true; };
        show();
    }

    /** Put the form's screen filter on the map about to be saved; one left alone stays as it was written. */
    applyScreenFilterForm(mapData) {
        const select = document.getElementById('map-screen-filter-select');
        if (!select || !this._screenFilterTouched) return;
        if (!select.value) { delete mapData.screenFilter; return; }
        mapData.screenFilter = { type: select.value, strength: Number(document.getElementById('map-screen-filter-strength').value) };
        if (document.getElementById('map-screen-filter-camera').checked) mapData.screenFilter.camera = true;
    }

    /** This map's own gravity, jump and fall damage; blank means the project's (Database › Controls). */
    populateMapPhysicsForm(mapData) {
        const physics = (mapData && mapData.reactor3d && mapData.reactor3d.physics) || {};
        const gravity = document.getElementById('map-3d-gravity-select'), custom = document.getElementById('map-3d-gravity-input');
        if (gravity && custom) {
            const has = Number.isFinite(Number(physics.gravity)) && physics.gravity !== '' && physics.gravity !== undefined;
            const preset = has && [...gravity.options].some(o => o.value !== 'custom' && o.value !== '' && Number(o.value) === Number(physics.gravity));
            gravity.value = !has ? '' : preset ? String([...gravity.options].find(o => Number(o.value) === Number(physics.gravity)).value) : 'custom';
            custom.value = has ? physics.gravity : '';
            const project = window.reactor?.databaseManager?.getSystem?.()?.reactorPhysics || {};
            custom.placeholder = String(project.gravity ?? 1);
            custom.disabled = gravity.value !== 'custom';
            gravity.onchange = () => { custom.disabled = gravity.value !== 'custom'; if (gravity.value && gravity.value !== 'custom') custom.value = gravity.value; if (!gravity.value) custom.value = ''; };
        }
        const jump = document.getElementById('map-3d-jump-input');
        if (jump) {
            jump.value = Number.isFinite(Number(physics.jumpHeight)) && physics.jumpHeight !== undefined && physics.jumpHeight !== '' ? physics.jumpHeight : '';
            jump.placeholder = String((window.reactor?.databaseManager?.getSystem?.()?.reactorPhysics || {}).jumpHeight ?? 1.25);
        }
        const tri = (id, value) => { const el = document.getElementById(id); if (el) el.value = value === true ? 'on' : value === false ? 'off' : ''; };
        tri('map-3d-jumping-select', physics.jump);
        tri('map-3d-falldamage-select', physics.fallDamage);
        tri('map-3d-swimming-select', physics.swim);
    }

    /** The map's physics as the form has it: only what differs from the project. */
    readMapPhysicsForm() {
        if (typeof document === 'undefined') return {};
        const value = id => document.getElementById(id)?.value ?? '';
        const out = {};
        const gravity = value('map-3d-gravity-select');
        if (gravity === 'custom') { const g = parseFloat(value('map-3d-gravity-input')); if (Number.isFinite(g) && g > 0) out.gravity = Math.min(10, g); }
        else if (gravity) out.gravity = Number(gravity);
        const jump = parseFloat(value('map-3d-jump-input'));
        if (Number.isFinite(jump)) out.jumpHeight = Math.max(0, Math.min(20, jump));
        const tri = id => value(id) === 'on' ? true : value(id) === 'off' ? false : undefined;
        if (tri('map-3d-jumping-select') !== undefined) out.jump = tri('map-3d-jumping-select');
        if (tri('map-3d-falldamage-select') !== undefined) out.fallDamage = tri('map-3d-falldamage-select');
        if (tri('map-3d-swimming-select') !== undefined) out.swim = tri('map-3d-swimming-select');
        return out;
    }

    /** The default camera as the form has it now. */
    readMap3DCameraForm() {
        const value = id => document.getElementById(id)?.value ?? '';
        return {
            mode: value('map-3d-camera-select') || 'fixed',
            pitch: value('map-3d-camera-pitch'),
            yaw: value('map-3d-camera-yaw'),
            distance: value('map-3d-camera-distance'),
            fov: value('map-3d-camera-fov')
        };
    }

    /**
     * The room as the map has it: the room and the sky are set on the map (Build › Terrain › Room and Sky),
     * so OK here keeps them as they are.
     */
    readMap3DForm() {
        const elevation = this.mapElevation(), map = this.currentEditingMap;
        const room = elevation && map ? elevation.room(map) : { height: 4, floor: '', walls: '', ceiling: '', sky: '', skyScrollX: 0, skyScrollY: 0 };
        // Its height alone is asked here (Height (Z)): a whole number of tiles in the allowed range, else what the map has.
        const typed = Number(document.getElementById('map-3d-room-height')?.value);
        const height = Number.isFinite(typed) && typed >= 1 ? Math.min(512, Math.round(typed)) : room.height;
        const shapeInput = document.getElementById('map-3d-room-shape')?.value;
        const shape = shapeInput || room.shape || 'box';
        const form = { height, shape, floor: room.floor, walls: room.walls, ceiling: room.ceiling, sky: room.sky, skyScrollX: room.skyScrollX, skyScrollY: room.skyScrollY };
        // The floor's tint and scale are the room's too (the game reads them): without them OK reset both.
        if (room.floorTint !== undefined) form.floorTint = room.floorTint;
        if (room.floorScale !== undefined) form.floorScale = room.floorScale;
        return form;
    }

    /**
     * Write the map's 3D switch and room to its sidecar, reporting whether
     * either changed.
     *
     * The map file has already been written by then: the room lives in
     * `Map###.r3d.json`, never in the map, and the note carries the switch.
     * For the loaded map the tilemap manager owns the file; any other map is
     * written directly.
     */
    saveMap3DSettings(mapData, room, wants3D, was3D = true) {
        const elevation = this.mapElevation();
        const target = this.currentEditingMap;
        if (!elevation || !target) return false;
        // The sidecar sizes itself from the map, which may just have been resized.
        target.width = mapData.width;
        target.height = mapData.height;
        let changed = false;
        // A resized map reloads from disk afterwards. The sidecar in hand
        // (heights, terrain, props, lights) has to be refitted to the new
        // size and written first, or the reload brings back the old file at
        // the old size and everything shaped since the last save is gone.
        const sidecarBefore = target.reactor3d;
        if (sidecarBefore && typeof sidecarBefore === 'object'
            && (sidecarBefore.width !== mapData.width || sidecarBefore.height !== mapData.height)) {
            elevation.ensure(target);
            changed = true;
        }
        // A map made 3D starts in daylight. A 2D map gets no sidecar until something in it needs one.
        const madeThreeD = wants3D && (this.isCreatingNewMap || !was3D);
        if (madeThreeD && !(target.reactor3d && target.reactor3d.lighting)) {
            target.reactor3d = target.reactor3d || { version: 1 };
            target.reactor3d.lighting = { ambient: 1, ambientColour: '#ffffff' };
            changed = true;
        }
        // The steep ground and the land past the border are set on the map (the Terrain tools): what the map has stays.
        const cliff = elevation.roomCliff(elevation.room(target));
        changed = elevation.setRoom(target, Object.assign({}, room, { cliff: cliff.name, cliffSlope: cliff.slope, cliffTint: cliff.tint })) || changed;
        if (typeof elevation.setCamera === 'function') {
            changed = elevation.setCamera(target, this.readMap3DCameraForm()) || changed;
        }
        // This map's gravity, jump and fall damage: kept only when it says something.
        const physics = this.readMapPhysicsForm();
        // What the form has no field for (a map's own ledge climbing, its fall rule, its sounds) is kept as written.
        const FORM_PHYSICS = ['gravity', 'jumpHeight', 'jump', 'fallDamage', 'swim'];
        for (const [key, value] of Object.entries(target.reactor3d?.physics || {})) if (!FORM_PHYSICS.includes(key)) physics[key] = value;
        const physicsBefore = JSON.stringify(target.reactor3d?.physics || {});
        if (JSON.stringify(physics) !== physicsBefore) {
            target.reactor3d = target.reactor3d || { version: 1 };
            if (Object.keys(physics).length) target.reactor3d.physics = physics; else delete target.reactor3d.physics;
            changed = true;
        }
        const sidecar = target.reactor3d;
        // A map made 3D here is 3D in its sidecar too. One that already was keeps a mode its sidecar spells out
        // (a hand-written "2d" holds a noted map flat in the game): only a missing mode is filled in.
        if (wants3D && sidecar && typeof sidecar === 'object' && sidecar.mode !== elevation.MODE_3D
            && (madeThreeD || typeof sidecar.mode !== 'string')) {
            sidecar.mode = elevation.MODE_3D;
            changed = true;
        }
        const isCurrent = this.tilemapManager?.currentMap?.id === mapData.id;
        // OK writes the loaded map and marks it saved: what the map's tools changed in the sidecar since the
        // last save (ground shaped, pieces laid, the land past the border) is written with it.
        const unsaved = isCurrent && typeof this.tilemapManager.sidecarState === 'function'
            && this.tilemapManager.sidecarState() !== this.tilemapManager.savedSidecarState;
        if (!changed && !unsaved) return false;

        if (isCurrent && typeof this.tilemapManager.saveMapSidecar === 'function') {
            if (!this.tilemapManager.saveMapSidecar()) {
                RRDialog.alert(this._t('mapProps.sidecarNotSaved'), { title: this._t('mapProps.title'), kind: 'error' });
            }
            return changed;
        }
        if (typeof nw === 'undefined' || !this.currentProject?.path) return true;
        const fs = require('fs');
        const path = require('path');
        const filePath = path.join(this.currentProject.path, 'data', elevation.fileNameFor(mapData.id));
        if (this.tilemapManager?.unreadableMapSidecars?.has(filePath)) {
            console.error(`Refusing to overwrite unreadable ${path.basename(filePath)}.`);
            return true;
        }
        try {
            // `linkBack`: the maps this one names past its border, over and under it keep their way back in step
            // (a resize moved where they stand), as a save of the open map does.
            elevation.save(fs, path, this.currentProject.path, target, {
                linkBack: true,
                writeFileAtomicSync: (fsModule, file, data, encoding) =>
                    this._writeFileAtomic(fsModule, file, data, encoding)
            });
        } catch (error) {
            console.error('Error saving the map 3D sidecar:', error);
            RRDialog.alert(this._t('mapProps.sidecarNotSaved'), { title: this._t('mapProps.title'), kind: 'error' });
        }
        return true;
    }

    populateBattlebackDropdowns() {
        const select1 = document.getElementById('map-battleback1-select');
        const select2 = document.getElementById('map-battleback2-select');
        select1.innerHTML = `<option value="">${this._t('common.none')}</option>`;
        select2.innerHTML = `<option value="">${this._t('common.none')}</option>`;

        if (!this.currentProject || !this.currentProject.path || (typeof nw === 'undefined' && !window.RPGReactorHost)) {
            return;
        }

        const fs = require('fs');
        const path = require('path');
        const bb1Folder = path.join(this.currentProject.path, 'img', 'battlebacks1');
        const bb2Folder = path.join(this.currentProject.path, 'img', 'battlebacks2');

        // Load battleback1 images
        if (fs.existsSync(bb1Folder)) {
            const files = RRAssetFiles.listImageReferences(bb1Folder);

            files.forEach(file => {
                const option = document.createElement('option');
                option.value = file;
                option.textContent = file;
                select1.appendChild(option);
            });
        }

        // Load battleback2 images
        if (fs.existsSync(bb2Folder)) {
            const files = RRAssetFiles.listImageReferences(bb2Folder);

            files.forEach(file => {
                const option = document.createElement('option');
                option.value = file;
                option.textContent = file;
                select2.appendChild(option);
            });
        }
    }

    populateParallaxDropdown() {
        this.fillParallaxSelect(document.getElementById('map-parallax-image-select'));
    }

    /**
     * List every parallax image in `select`, then point it at `value`.
     *
     * A name the map holds that is not on disk is still listed, flagged as
     * missing, so the assignment sticks and the author can see what is gone.
     */
    fillParallaxSelect(select, value) {
        if (!select) return;
        select.innerHTML = `<option value="">${this._t('common.none')}</option>`;

        if (this.currentProject && this.currentProject.path && (typeof nw !== 'undefined' || window.RPGReactorHost)) {
            const fs = require('fs');
            const path = require('path');
            const parallaxFolder = path.join(this.currentProject.path, 'img', 'parallaxes');
            if (fs.existsSync(parallaxFolder)) {
                RRAssetFiles.listImageReferences(parallaxFolder).forEach(file => {
                    const option = document.createElement('option');
                    option.value = file;
                    option.textContent = file;
                    select.appendChild(option);
                });
            }
        }

        if (value === undefined) return;
        select.value = value || '';
        if (value && select.value !== value) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = `${value} ${this._tt('(missing)')}`;
            option.style.color = 'var(--color-danger-bright)';
            select.appendChild(option);
            select.value = value;
        }
    }

    populateEncountersList(encounters) {
        const list = document.getElementById('map-encounters-list');
        list.innerHTML = '';

        encounters.forEach((encounter, index) => {
            this.addEncounterRow(encounter, index);
        });
    }

    addEncounterRow(encounter = null, index = null) {
        const list = document.getElementById('map-encounters-list');
        const row = document.createElement('div');
        row.style.cssText = 'display: grid; grid-template-columns: 2fr 1fr 2fr auto; gap: 6px; padding: 4px 6px; background-color: var(--color-bg-menubar); border-radius: 3px; margin-bottom: 3px;';

        // Troop dropdown
        const troopSelect = document.createElement('select');
        troopSelect.style.cssText = 'padding: 3px 4px; background-color: var(--color-bg-input-alt); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 3px; font-size: 11px; width: 100%; box-sizing: border-box;';
        troopSelect.innerHTML = `<option value="0">${this._t('common.none')}</option>`;

        if (this.databaseManager && this.databaseManager.data.troops) {
            const troops = this.databaseManager.data.troops;
            troops.forEach((troop, i) => {
                if (troop && i > 0) {
                    const option = document.createElement('option');
                    option.value = i;
                    option.textContent = troop.name || `${this._tt('Troop')} ${i}`;
                    troopSelect.appendChild(option);
                }
            });
        }

        if (encounter && encounter.troopId) {
            troopSelect.value = encounter.troopId;
            // A troop the database no longer has stays in the list as missing, so OK keeps the encounter as written.
            if (troopSelect.value !== String(encounter.troopId) && Number(encounter.troopId) > 0) {
                const option = document.createElement('option');
                option.value = encounter.troopId;
                option.textContent = `${this._tt('Troop')} ${encounter.troopId} ${this._tt('(missing)')}`;
                option.style.color = 'var(--color-danger-bright)';
                troopSelect.appendChild(option);
                troopSelect.value = encounter.troopId;
            }
        }

        // Weight input
        const weightInput = document.createElement('input');
        weightInput.type = 'number';
        weightInput.min = '1';
        weightInput.max = '99';
        weightInput.value = encounter ? (encounter.weight || 10) : 10;
        weightInput.style.cssText = 'padding: 3px 4px; background-color: var(--color-bg-input-alt); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 3px; font-size: 11px; width: 100%; box-sizing: border-box;';

        // Range container (whole map vs regions)
        const rangeContainer = document.createElement('div');
        rangeContainer.style.cssText = 'display: flex; flex-direction: column; gap: 2px;';

        // Radio buttons container
        const radioContainer = document.createElement('div');
        radioContainer.style.cssText = 'display: flex; gap: 8px; font-size: 10px;';

        const radioId = `encounter-range-${Date.now()}-${Math.random()}`;

        // Whole map radio
        const wholeMapLabel = document.createElement('label');
        wholeMapLabel.style.cssText = 'display: flex; align-items: center; gap: 3px; color: var(--color-text); cursor: pointer;';
        const wholeMapRadio = document.createElement('input');
        wholeMapRadio.type = 'radio';
        wholeMapRadio.name = radioId;
        wholeMapRadio.value = 'whole';
        wholeMapLabel.appendChild(wholeMapRadio);
        wholeMapLabel.appendChild(document.createTextNode(this._tt('Whole Map')));

        // Regions radio
        const regionsLabel = document.createElement('label');
        regionsLabel.style.cssText = 'display: flex; align-items: center; gap: 3px; color: var(--color-text); cursor: pointer;';
        const regionsRadio = document.createElement('input');
        regionsRadio.type = 'radio';
        regionsRadio.name = radioId;
        regionsRadio.value = 'regions';
        regionsLabel.appendChild(regionsRadio);
        regionsLabel.appendChild(document.createTextNode(this._tt('Regions')));

        radioContainer.appendChild(wholeMapLabel);
        radioContainer.appendChild(regionsLabel);

        // Regions input (for specifying region IDs)
        const regionsInput = document.createElement('input');
        regionsInput.type = 'text';
        regionsInput.placeholder = '1,2,3';
        regionsInput.style.cssText = 'padding: 2px 4px; background-color: var(--color-bg-input-alt); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 3px; font-size: 10px; width: 100%; box-sizing: border-box;';

        // Set initial values based on encounter data
        const isWholeMap = !encounter || !encounter.regionSet || encounter.regionSet.length === 0 || encounter.regionSet[0] === 0;
        if (isWholeMap) {
            wholeMapRadio.checked = true;
            regionsInput.disabled = true;
            regionsInput.style.opacity = '0.5';
            regionsInput.value = '';
        } else {
            regionsRadio.checked = true;
            regionsInput.value = encounter.regionSet.join(',');
        }

        // Toggle regions input enabled/disabled based on radio selection
        wholeMapRadio.addEventListener('change', () => {
            if (wholeMapRadio.checked) {
                regionsInput.disabled = true;
                regionsInput.style.opacity = '0.5';
                regionsInput.value = '';
            }
        });

        regionsRadio.addEventListener('change', () => {
            if (regionsRadio.checked) {
                regionsInput.disabled = false;
                regionsInput.style.opacity = '1';
                if (!regionsInput.value) {
                    regionsInput.value = '1';
                }
            }
        });

        rangeContainer.appendChild(radioContainer);
        rangeContainer.appendChild(regionsInput);

        // Store references for data extraction
        rangeContainer._wholeMapRadio = wholeMapRadio;
        rangeContainer._regionsRadio = regionsRadio;
        rangeContainer._regionsInput = regionsInput;

        // Delete button
        const deleteBtn = document.createElement('button');
        deleteBtn.textContent = '×';
        deleteBtn.style.cssText = 'padding: 2px 6px; background-color: var(--color-danger); border: none; color: var(--color-text-strong); border-radius: 3px; font-size: 14px; cursor: pointer; font-weight: bold; line-height: 1;';
        deleteBtn.addEventListener('click', () => {
            row.remove();
        });

        row.appendChild(troopSelect);
        row.appendChild(weightInput);
        row.appendChild(rangeContainer);
        row.appendChild(deleteBtn);

        list.appendChild(row);
    }

    /**
     * Bind a Map Properties listener exactly once per element and event type.
     *
     * The modal is reopened by re-showing the same document nodes, so an
     * unconditional `addEventListener` on each open stacks another handler and
     * one interaction then runs all of them. The modal's buttons dodge this by
     * clone-and-replace, but that is not available to controls whose live value
     * has already been populated — cloning restores the value attribute and
     * discards what was just written in. Rebinding by stored reference works
     * for both cases.
     */
    _bindMapPropertiesListener(elementId, type, handler) {
        const element = document.getElementById(elementId);
        if (!element) return;
        if (!this._mapPropertiesHandlers) this._mapPropertiesHandlers = {};
        const key = `${elementId}:${type}`;
        const previous = this._mapPropertiesHandlers[key];
        if (previous) element.removeEventListener(type, previous);
        this._mapPropertiesHandlers[key] = handler;
        element.addEventListener(type, handler);
    }

    setupMapPropertiesModalControls() {
        // Remove old event listeners by cloning buttons
        const oldOkBtn = document.getElementById('map-properties-ok-btn');
        const oldCancelBtn = document.getElementById('map-properties-cancel-btn');
        const oldCloseBtn = document.getElementById('map-properties-close-btn');
        const oldAddEncounterBtn = document.getElementById('map-add-encounter-btn');

        const okBtn = oldOkBtn.cloneNode(true);
        const cancelBtn = oldCancelBtn.cloneNode(true);
        const closeBtn = oldCloseBtn.cloneNode(true);
        const addEncounterBtn = oldAddEncounterBtn.cloneNode(true);

        oldOkBtn.replaceWith(okBtn);
        oldCancelBtn.replaceWith(cancelBtn);
        oldCloseBtn.replaceWith(closeBtn);
        oldAddEncounterBtn.replaceWith(addEncounterBtn);

        // OK button
        okBtn.addEventListener('click', async () => {
            const createdMapId = this.isCreatingNewMap ? this.currentEditingMap?.id : null;
            if (!await this.saveMapProperties()) return;
            closeModal();
            // A new map opens once it is made.
            if (createdMapId) await this.loadMap(createdMapId);
        });

        // Cancel and Close buttons
        const closeModal = () => {
            const modal = document.getElementById('map-properties-modal');
            modal.style.display = 'none';
            modal._rrModalKeys?.leave();
        };
        cancelBtn.addEventListener('click', closeModal);
        closeBtn.addEventListener('click', closeModal);

        // Add encounter button
        addEncounterBtn.addEventListener('click', () => {
            this.addEncounterRow();
        });

        // Keep the heading in step with the name field.
        this._bindMapPropertiesListener('map-name-input', 'input',
            () => this.updateMapPropertiesTitle());

        // Toggle checkboxes
        this._bindMapPropertiesListener('map-autoplay-bgm-checkbox', 'change', (e) => {
            document.getElementById('map-bgm-picker').style.display = e.target.checked ? 'block' : 'none';
        });
        this._bindMapPropertiesListener('map-autoplay-bgs-checkbox', 'change', (e) => {
            document.getElementById('map-bgs-picker').style.display = e.target.checked ? 'block' : 'none';
        });
        // The track is chosen in the audio picker; the name shown is a second way in.
        this._bindMapPropertiesListener('map-bgm-choose-btn', 'click', () => this.openMapAudioPicker('bgm'));
        this._bindMapPropertiesListener('map-bgm-sequence-move-btn', 'click', () => this.stageSequenceMove());
        this._bindMapPropertiesListener('map-battle-bgm-choose-btn', 'click', () => this.openMapBattleMusicPicker());
        this._bindMapPropertiesListener('map-battle-bgm-track', 'click', () => this.openMapBattleMusicPicker());
        this._bindMapPropertiesListener('map-battle-bgm-clear-btn', 'click', () => {
            this._mapBattleBgm = null;
            this.renderMapBattleMusic();
        });
        this._bindMapPropertiesListener('map-bgm-track', 'click', () => this.openMapAudioPicker('bgm'));
        this._bindMapPropertiesListener('map-bgs-choose-btn', 'click', () => this.openMapAudioPicker('bgs'));
        this._bindMapPropertiesListener('map-bgs-track', 'click', () => this.openMapAudioPicker('bgs'));

        // 3D: the checkbox reveals the camera and the physics.
        this._bindMapPropertiesListener('map-3d-checkbox', 'change', (e) => {
            document.getElementById('map-3d-options').style.display = e.target.checked ? 'block' : 'none';
            const physics = document.getElementById('map-physics-section');
            if (physics) physics.style.display = e.target.checked ? '' : 'none';
        });
        // Themed step buttons stand in for the browser spinner on every number
        // field of the dialog.
        document.querySelectorAll('#map-properties-modal [data-map-props-step]').forEach(button => {
            button.onclick = () => {
                const input = document.getElementById(button.dataset.target);
                if (!input || input.disabled) return;
                const direction = Number(button.dataset.mapPropsStep) > 0 ? 1 : -1;
                try {
                    direction > 0 ? input.stepUp() : input.stepDown();
                } catch (error) {
                    input.value = (Number(input.value) || 0) + direction * (Number(input.step) || 1);
                }
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
            };
        });

        this._bindMapPropertiesListener('map-specify-battleback-checkbox', 'change', (e) => {
            document.getElementById('map-battleback-picker').style.display = e.target.checked ? 'grid' : 'none';
        });

        // A parallax is the map's picture, so it is chosen by looking at it.
        // The dropdown stays — it is the fastest way back to a name you already
        // know — and the thumbnail beneath it is both the answer to "which one
        // is this?" and a second way into the picker.
        this._bindMapPropertiesListener('map-parallax-browse-btn', 'click',
            () => this.openParallaxPicker());
        this._bindMapPropertiesListener('map-parallax-preview', 'click',
            () => this.openParallaxPicker());
        this._bindMapPropertiesListener('map-parallax-image-select', 'change',
            () => this.updateParallaxPreview());
        this._bindMapPropertiesListener('map-battleback1-browse-btn', 'click',
            () => this.openBattlebackPicker(1));
        this._bindMapPropertiesListener('map-battleback2-browse-btn', 'click',
            () => this.openBattlebackPicker(2));

    }

    /** The folder a project keeps its parallaxes in, or null outside one. */
    parallaxFolder() {
        if (!this.currentProject || !this.currentProject.path) return null;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) return null;
        return require('path').join(this.currentProject.path, 'img', 'parallaxes');
    }

    /**
     * Show the chosen parallax under the dropdown.
     *
     * A filename is a poor description of a picture, and parallax names run to
     * things like `!Aeheri-Leader-Room` — enough to tell two apart only if you
     * already know both. The thumbnail is hidden rather than blanked when
     * nothing is chosen, so an unused section takes no room.
     */
    updateParallaxPreview() {
        const wrap = document.getElementById('map-parallax-preview');
        const img = document.getElementById('map-parallax-preview-img');
        const caption = document.getElementById('map-parallax-preview-caption');
        const select = document.getElementById('map-parallax-image-select');
        if (!wrap || !img || !select) return;

        const name = select.value || '';
        const folder = this.parallaxFolder();
        const assets = window.RRAssetFiles;
        if (!name || !folder || !assets) {
            wrap.style.display = 'none';
            img.removeAttribute('src');
            return;
        }
        img.src = assets.imageUrlFor(folder, name);
        // A name still in the map data whose file has gone says so here rather
        // than showing a broken image and leaving it to be puzzled over.
        img.onerror = () => {
            wrap.style.display = 'none';
            if (caption) caption.textContent = '';
        };
        img.onload = () => {
            wrap.style.display = 'block';
            if (caption) {
                caption.textContent = `${name} — ${img.naturalWidth}x${img.naturalHeight}`;
            }
        };
    }

    /**
     * Choose a parallax by looking at it.
     *
     * Reuses the editor's own image picker, so this list behaves like every
     * other image list in the program. `(None)` is offered as an entry rather
     * than as a separate button, because clearing the parallax is the same kind
     * of choice as picking one and belongs in the same place.
     */
    openParallaxPicker() {
        const tt = text => this._tt(text);
        const folder = this.parallaxFolder();
        const assets = window.RRAssetFiles;
        const picker = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
        if (!folder || !assets || !picker || typeof picker.showImagePicker !== 'function') return;

        let files = [];
        try {
            files = assets.listImageReferences(folder);
        } catch (error) {
            console.error('Error reading parallaxes folder:', error);
        }
        if (files.length === 0) {
            RRDialog.alert(tt('No parallax images found in img/parallaxes folder'), { title: this._t('mapProps.title'), kind: 'warning' });
            return;
        }

        const select = document.getElementById('map-parallax-image-select');
        const current = select ? select.value : '';

        picker.showImagePicker(
            tt('Select Parallax Background'),
            files,
            (name) => {
                if (!select) return;
                // A file on disk that the dropdown has not been rebuilt for
                // would otherwise silently refuse the assignment.
                if (![...select.options].some(option => option.value === name)) {
                    const option = document.createElement('option');
                    option.value = name;
                    option.textContent = name || tt('(None)');
                    select.appendChild(option);
                }
                select.value = name;
                this.updateParallaxPreview();
                select.dispatchEvent(new Event('change', { bubbles: true }));
            },
            (name) => assets.imageUrlFor(folder, name),
            current || undefined,
            { selectButtonLabel: tt('Use This Parallax'), allowNone: true }
        );
    }

    openBattlebackPicker(layer) {
        const picker = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
        const select = document.getElementById(`map-battleback${layer}-select`);
        if (!this.currentProject?.path || !select) return;
        if (typeof nw === 'undefined' && !window.RPGReactorHost) return;
        if (typeof picker?.browseImageFolder !== 'function') return;

        picker.browseImageFolder({
            projectPath: this.currentProject.path,
            folder: layer === 2 ? 'battlebacks2' : 'battlebacks1',
            title: this._tt(layer === 2 ? 'Select Battleback 2' : 'Select Battleback 1'),
            current: select.value || '',
            allowNone: true,
            onPick: (name) => {
                if (![...select.options].some(option => option.value === name)) {
                    const option = document.createElement('option');
                    option.value = name;
                    option.textContent = name || this._tt('(None)');
                    select.appendChild(option);
                }
                select.value = name;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
    }

    writeMapDataFile(mapData) {
        if (typeof nw === 'undefined' || !this.currentProject?.path) return false;

        try {
            const fs = require('fs');
            const path = require('path');
            const mapPath = path.join(this.currentProject.path, 'data', `Map${String(mapData.id).padStart(3, '0')}.json`);
            const dataToSave = { ...mapData };
            delete dataToSave.id;
            delete dataToSave.name;
            delete dataToSave.reactor3d;
            const json = typeof RRMapJson !== 'undefined'
                ? RRMapJson.stringify(dataToSave)
                : JSON.stringify(dataToSave, null, 2);
            this._writeFileAtomic(fs, mapPath, json, 'utf8');
            this.bumpVersionId();
            return true;
        } catch (error) {
            console.error('Error writing map file:', error);
            return false;
        }
    }

    // RPG Maker regenerates $dataSystem.versionId on every editor save; the
    // runtime's Scene_Load.reloadMapIfUpdated compares it against save files
    // to force a fresh map setup when data changed. Without this, loading a
    // save made on an older version of an edited map leaves stale
    // Game_Events pointing at missing $dataMap entries (crash at map load).
    bumpVersionId() {
        if (typeof nw === 'undefined' || !this.currentProject?.path) return;
        try {
            const fs = require('fs');
            const path = require('path');
            const systemPath = path.join(this.currentProject.path, 'data', 'System.json');
            const system = RRJson.parse(fs.readFileSync(systemPath));
            system.versionId = Math.floor(Math.random() * 100000000);
            this._writeFileAtomic(fs, systemPath, (typeof RRJson !== 'undefined' && RRJson.stringify ? RRJson.stringify(system) : JSON.stringify(system, null, 2)));
        } catch (error) {
            console.error('Error bumping versionId:', error);
        }
    }

    async saveMapProperties() {
        const widthInput = document.getElementById('map-width-input');
        const heightInput = document.getElementById('map-height-input');
        const width = Number(widthInput.value);
        const height = Number(heightInput.value);
        const sizeError = this.mapDimensionError(width, height);
        if (sizeError) {
            // The field takes the focus once the notice has been read.
            await RRDialog.alert(sizeError, { title: this._t('mapProps.title'), kind: 'warning' });
            (width < 1 || width > (globalThis.RR_LIMITS?.MAP_WIDTH || 512) || !Number.isInteger(width)
                ? widthInput : heightInput).focus();
            return false;
        }

        const elevation = this.mapElevation();
        const noteText = document.getElementById('map-note-textarea').value || '';
        // The checkbox is the switch; a tag typed into the note counts too, so
        // the two can never disagree in the saved map.
        const wants3D = !!document.getElementById('map-3d-checkbox')?.checked || /<3d>/i.test(noteText);
        const room = this.readMap3DForm();
        const audio = this._mapAudio || {};
        const bgmSequence = this.mapBgmSequenceFromForm();
        // 0 is the sequence stored on this map, a number a library entry, and
        // 'new' a Move to library waiting for this OK.
        // A staged move only counts while the sequence is switched on at all.
        const moving = !!this._pendingSequenceMove && !!(bgmSequence && bgmSequence.enabled);
        const sequenceSource = moving ? 'new' : (Number(this._mapBgmSequenceSource) || 0);
        if (typeof RRBgmSequenceEditor !== 'undefined' && sequenceSource === 0) {
            const sequenceError = RRBgmSequenceEditor.validate(bgmSequence, text => this._tt(text));
            if (sequenceError) {
                await RRDialog.alert(sequenceError, { title: this._t('mapProps.title'), kind: 'warning' });
                document.getElementById('map-bgm-choose-btn')?.focus();
                return false;
            }
        }
        let movedId = 0;
        if (sequenceSource === 'new') {
            movedId = await this.commitSequenceMove();
            if (!movedId) return false;
        }

        // Collect data from form. Every field the map already has is carried
        // through first, so a field this form does not know (a plugin's, a
        // newer Reactor's) survives OK; the form's own fields overwrite.
        const carried = {};
        for (const [key, value] of Object.entries(this.currentEditingMap || {})) {
            if (!key.startsWith('_')) carried[key] = value;
        }
        const mapData = {
            ...carried,
            id: this.currentEditingMap.id,
            name: document.getElementById('map-name-input').value || 'Unnamed Map',
            displayName: document.getElementById('map-display-name-input').value || '',
            tilesetId: parseInt(document.getElementById('map-tileset-select').value) || 1,
            width,
            height,
            scrollType: parseInt(document.getElementById('map-scroll-type-select').value) || 0,
            encounterStep: parseInt(document.getElementById('map-encounter-steps-input').value) || 30,
            disableDashing: document.getElementById('map-disable-dashing-checkbox').checked,

            autoplayBgm: document.getElementById('map-autoplay-bgm-checkbox').checked,
            bgm: this.mapAudioChoice(audio.bgm, 100),

            autoplayBgs: document.getElementById('map-autoplay-bgs-checkbox').checked,
            bgs: this.mapAudioChoice(audio.bgs, 80),

            specifyBattleback: document.getElementById('map-specify-battleback-checkbox').checked,
            battleback1Name: document.getElementById('map-battleback1-select').value || '',
            battleback2Name: document.getElementById('map-battleback2-select').value || '',

            parallaxName: document.getElementById('map-parallax-image-select').value || '',
            parallaxLoopX: document.getElementById('map-parallax-loop-x-checkbox').checked,
            parallaxLoopY: document.getElementById('map-parallax-loop-y-checkbox').checked,
            parallaxShow: document.getElementById('map-parallax-show-checkbox').checked,
            parallaxSx: parseInt(document.getElementById('map-parallax-sx-input').value) || 0,
            parallaxSy: parseInt(document.getElementById('map-parallax-sy-input').value) || 0,

            note: this.noteWithout3D(noteText),

            encounterList: this.getEncounterListFromForm(),

            // Preserve existing data
            data: this.currentEditingMap.data || [],
            events: this.currentEditingMap.events || []
        };
        this.applyScreenFilterForm(mapData);
        const libraryId = movedId || (typeof sequenceSource === 'number' ? sequenceSource : 0);
        const sequenceOn = !!(bgmSequence && bgmSequence.enabled);
        if (movedId) {
            // The library holds it now; a second copy is what the move removes.
            delete mapData.bgmSequence;
        } else if (typeof RRBgmSequenceEditor !== 'undefined' && (RRBgmSequenceEditor.isBlank(bgmSequence)
            || (libraryId > 0 && !(bgmSequence && bgmSequence.entries && bgmSequence.entries.length)))) {
            delete mapData.bgmSequence;
        } else if (bgmSequence) {
            mapData.bgmSequence = bgmSequence;
        }
        if (libraryId > 0 && sequenceOn) mapData.bgmSequenceId = libraryId;
        else delete mapData.bgmSequenceId;
        const battleMusic = typeof RRBattleMusic !== 'undefined'
            ? RRBattleMusic.normalize(this._mapBattleBgm) : (this._mapBattleBgm || null);
        if (battleMusic) mapData.battleBgm = battleMusic;
        else delete mapData.battleBgm;

        if (wants3D) {
            if (elevation) elevation.addNote(mapData);
            else mapData.note = `${mapData.note}${mapData.note ? '\n' : ''}<3d>`;
        }

        // Initialize data array if creating new map
        if (this.isCreatingNewMap && (!mapData.data || mapData.data.length === 0)) {
            const size = mapData.width * mapData.height * 6; // 6 layers
            mapData.data = new Array(size).fill(0);
        } else if (!this.isCreatingNewMap) {
            // Check if dimensions changed for existing map
            const oldWidth = this.currentEditingMap.width;
            const oldHeight = this.currentEditingMap.height;
            const newWidth = mapData.width;
            const newHeight = mapData.height;

            if (oldWidth !== newWidth || oldHeight !== newHeight) {
                if (!await this.applyMapResize(mapData, this.currentEditingMap, newWidth, newHeight)) {
                    return false;
                }
            }
        }

        if (this.isCreatingNewMap) {
            // Add to MapInfos (currentProject.maps is the MapInfos.json data)
            if (!this.currentProject.maps) {
                this.currentProject.maps = [];
            }
            // Insertion renumbers sibling order values, so a failed write has to
            // restore the whole list rather than just drop the new entry —
            // otherwise the map tree keeps a map that was never written to disk.
            const mapInfosBeforeInsert = JSON.stringify(this.currentProject.maps || []);
            const placement = this.getMapInsertPlacement(this.newMapPlacementAnchorId);
            this.currentProject.maps[mapData.id] = {
                id: mapData.id,
                expanded: true,
                name: mapData.name,
                order: placement.order,
                parentId: placement.parentId,
                scrollX: 0,
                scrollY: 0
            };
            this.recalculateMapOrder(placement.parentId);

            // Save map file
            if (typeof nw !== 'undefined') {
                if (!this.writeMapDataFile(mapData)) {
                    this.currentProject.maps = JSON.parse(mapInfosBeforeInsert);
                    await RRDialog.alert(this._tt('The new map file could not be saved.'), { title: this._t('mapProps.title'), kind: 'error' });
                    return false;
                }
                if (!this.projectManager.saveMapInfos(this.currentProject.path, this.currentProject.maps)) {
                    this.currentProject.maps = JSON.parse(mapInfosBeforeInsert);
                    await RRDialog.alert(this._tt('The map list could not be saved.'), { title: this._t('mapProps.title'), kind: 'error' });
                    return false;
                }
                this.savedMapInfosState = JSON.stringify(this.currentProject.maps || []);
            }
            this.saveMap3DSettings(mapData, room, wants3D, false);

            // Refresh maps list
            this.renderMapsList();
        } else {
            // Update existing map

            // If this is the currently loaded map, check dimensions BEFORE any updates
            let dimensionsChanged = false;
            let tilesetChanged = false;
            const was3D = !!(elevation && elevation.hasNote(this.currentEditingMap));
            const parallaxKeys = ['parallaxName', 'parallaxShow', 'parallaxLoopX', 'parallaxLoopY', 'parallaxSx', 'parallaxSy'];
            const parallaxChanged = parallaxKeys.some(key => (this.currentEditingMap ? this.currentEditingMap[key] : undefined) !== mapData[key]);
            if (this.tilemapManager && this.tilemapManager.currentMap && this.tilemapManager.currentMap.id === mapData.id) {
                dimensionsChanged =
                    this.tilemapManager.currentMap.width !== mapData.width ||
                    this.tilemapManager.currentMap.height !== mapData.height;
                tilesetChanged = this.tilemapManager.currentMap.tilesetId !== mapData.tilesetId;
            }

            // Now update the editing map (which may be the same object as currentMap).
            // mapData starts as a copy of every field it had, so one missing now was
            // removed by the form (a sequence switched off, battle music cleared);
            // it has to leave the live map too, or reopening the dialog shows it
            // again and the next OK or map save writes it back.
            for (const key of Object.keys(this.currentEditingMap)) {
                if (!key.startsWith('_') && !(key in mapData)) delete this.currentEditingMap[key];
            }
            Object.assign(this.currentEditingMap, mapData);

            // Update MapInfos if name changed
            if (this.currentProject.maps && this.currentProject.maps[mapData.id]) {
                this.currentProject.maps[mapData.id].name = mapData.name;
            }

            if (!this.writeMapDataFile(mapData)) {
                await RRDialog.alert(this._tt('The map could not be saved.'), { title: this._t('mapProps.title'), kind: 'error' });
                return false;
            }
            if (this.projectManager && this.projectManager.saveMapInfos) {
                if (!this.projectManager.saveMapInfos(this.currentProject.path, this.currentProject.maps)) {
                    await RRDialog.alert(this._tt('The map list could not be saved.'), { title: this._t('mapProps.title'), kind: 'error' });
                    return false;
                }
            }
            this.savedMapInfosState = JSON.stringify(this.currentProject.maps || []);
            const roomChanged = this.saveMap3DSettings(mapData, room, wants3D, was3D);
            if (this.tilemapManager?.currentMap?.id === mapData.id) {
                this.tilemapManager.captureSavedMapState();
            }

            // Refresh maps list to show updated name (this will also re-highlight the current map)
            this.renderMapsList();

            // If this is the currently loaded map and dimensions changed, re-render
            if (this.tilemapManager && this.tilemapManager.currentMap && this.tilemapManager.currentMap.id === mapData.id) {

                if (dimensionsChanged || tilesetChanged) {
                    const resizeStep = dimensionsChanged ? this._pendingResizeStep : null;
                    this._pendingResizeStep = null;
                    this._keepMapHistory = !!resizeStep;
                    let reloaded = false;
                    try { reloaded = await this.loadMap(mapData.id, { forceReload: true, skipDirtyCheck: true }); } finally { this._keepMapHistory = false; }
                    if (resizeStep && reloaded) this.recordMapResizeStep(resizeStep);
                    else if (resizeStep) { this.mapEditor?.clearUndoHistory?.(); this.eventManager?.clearUndoHistory?.(); }
                } else {
                    // Just re-render parallax to reflect changes
                    await this.tilemapManager.renderParallax();
                    // The room, the switch and the map's parallax (a ground
                    // or the sky, in 3D) are drawn by the 3D view.
                    if (roomChanged || was3D !== wants3D || parallaxChanged) this.refreshMap3DView();
                }
                // The Build bar says whether the map is 3D; switching it here changes what the bar offers.
                if (was3D !== wants3D && this.buildHotbar?.visible) this.buildHotbar.render();
            }
        }
        return true;
    }

    /** The per-project store of which maps are edited in 3D. */
    map3DViewMemoryKey() {
        const projectPath = this.currentProject?.path;
        return projectPath ? `rrMap3DViewMaps:${projectPath}` : null;
    }

    _map3DViewMemory() {
        const key = this.map3DViewMemoryKey();
        if (!key || typeof localStorage === 'undefined') return {};
        try {
            const parsed = JSON.parse(localStorage.getItem(key) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (error) {
            return {};
        }
    }

    /**
     * Whether `mapId` should open in the 3D view: the remembered choice when
     * there is one, otherwise 3D for a map authored in 3D — the Demo's first
     * impression is its room, not the flat projection of it. An explicit
     * "off" is stored as `false`, so turning 3D off sticks.
     */
    map3DViewRemembered(mapId) {
        if (!Number.isInteger(mapId)) return false;
        const stored = this._map3DViewMemory()[String(mapId)];
        if (stored === true) return true;
        if (stored === false) return false;
        return this._mapAuthoredIn3D(mapId);
    }

    /** A map whose sidecar declares 3D mode was authored as a 3D map. */
    _mapAuthoredIn3D(mapId) {
        try {
            const fs = require('fs');
            const path = require('path');
            const file = path.join(this.currentProject?.path || '',
                'data', `Map${String(mapId).padStart(3, '0')}.r3d.json`);
            if (!fs.existsSync(file)) return false;
            try {
                return RRJson.parse(fs.readFileSync(file)).mode === '3d';
            } catch (error) {
                // The web host lists every file but only preloads some for
                // synchronous reads; a sidecar it cannot open still exists,
                // and existing is the signal that matters here.
                return true;
            }
        } catch (error) {
            return false;
        }
    }

    rememberMap3DView(mapId, enabled) {
        const key = this.map3DViewMemoryKey();
        if (!key || !Number.isInteger(mapId) || typeof localStorage === 'undefined') return;
        const memory = this._map3DViewMemory();
        memory[String(mapId)] = !!enabled;
        try {
            localStorage.setItem(key, JSON.stringify(memory));
        } catch (error) {
            // Storage refused (quota, private mode): the view still works, it is just not remembered.
        }
    }

    mapDimensionError(width, height) {
        const maxWidth = globalThis.RR_LIMITS?.MAP_WIDTH || 512;
        const maxHeight = globalThis.RR_LIMITS?.MAP_HEIGHT || 512;
        const valid = typeof globalThis.rrIsMapSizeSupported === 'function'
            ? globalThis.rrIsMapSizeSupported(width, height)
            : Number.isInteger(width) && Number.isInteger(height) &&
                width >= 1 && width <= maxWidth && height >= 1 && height <= maxHeight;
        return valid ? '' : this._tt(
            `Map dimensions must be whole numbers from 1 to ${maxWidth} by 1 to ${maxHeight}.`);
    }

    getEncounterListFromForm() {
        const encounters = [];
        const rows = document.querySelectorAll('#map-encounters-list > div');

        rows.forEach(row => {
            const troopSelect = row.querySelector('select');
            const weightInput = row.querySelector('input[type="number"]');
            const rangeContainer = row.children[2]; // Third child is the range container

            const troopId = parseInt(troopSelect.value);
            if (troopId > 0) {
                // An empty set is the whole map; the game reads any listed ID as a region to require.
                let regionSet = [];

                // Check if regions radio is selected
                if (rangeContainer._regionsRadio && rangeContainer._regionsRadio.checked) {
                    const regionsValue = rangeContainer._regionsInput.value.trim();
                    if (regionsValue) {
                        const regions = regionsValue.split(',').map(r => parseInt(r.trim())).filter(r => !isNaN(r) && r > 0);
                        if (regions.length > 0) {
                            regionSet = regions;
                        }
                    }
                }

                encounters.push({
                    troopId: troopId,
                    weight: parseInt(weightInput.value) || 10,
                    regionSet: regionSet
                });
            }
        });

        return encounters;
    }

    // Where existing content sits inside the resized map. Top-left keeps the
    // old origin fixed, which is what RPG Maker always did and what every
    // stored coordinate on this map already assumes.
    static get MAP_RESIZE_ANCHORS() {
        return {
            'top-left': [0, 0], 'top': [0.5, 0], 'top-right': [1, 0],
            'left': [0, 0.5], 'center': [0.5, 0.5], 'right': [1, 0.5],
            'bottom-left': [0, 1], 'bottom': [0.5, 1], 'bottom-right': [1, 1]
        };
    }

    computeResizeOffset(oldWidth, oldHeight, newWidth, newHeight, anchor = 'top-left') {
        const factors = ProjectController.MAP_RESIZE_ANCHORS[anchor]
            || ProjectController.MAP_RESIZE_ANCHORS['top-left'];
        return {
            offsetX: Math.round((newWidth - oldWidth) * factors[0]),
            offsetY: Math.round((newHeight - oldHeight) * factors[1])
        };
    }

    resizeMapData(oldData, oldWidth, oldHeight, newWidth, newHeight, offsetX = 0, offsetY = 0) {
        const numLayers = 6; // RPG Maker uses 6 layers
        const newSize = newWidth * newHeight * numLayers;
        const newData = new Array(newSize).fill(0);

        // Walk the destination so any anchor works with one expression: each
        // new cell pulls from the old cell the offset shifted it away from.
        for (let layer = 0; layer < numLayers; layer++) {
            const oldLayerOffset = layer * (oldWidth * oldHeight);
            const newLayerOffset = layer * (newWidth * newHeight);

            for (let y = 0; y < newHeight; y++) {
                const sourceY = y - offsetY;
                if (sourceY < 0 || sourceY >= oldHeight) continue;
                for (let x = 0; x < newWidth; x++) {
                    const sourceX = x - offsetX;
                    if (sourceX < 0 || sourceX >= oldWidth) continue;
                    const oldIndex = oldLayerOffset + (sourceY * oldWidth + sourceX);
                    const newIndex = newLayerOffset + (y * newWidth + x);
                    newData[newIndex] = oldData[oldIndex] || 0;
                }
            }
        }

        return newData;
    }

    // Events keep their IDs and move with the tiles they sit on. Anything the
    // new bounds no longer contain is dropped — leaving it behind produces an
    // event at coordinates the map does not have, invisible in the editor.
    resizeMapEvents(events, newWidth, newHeight, offsetX = 0, offsetY = 0) {
        const resized = [];
        const lost = [];
        if (!Array.isArray(events)) return { events, lost };

        for (let index = 0; index < events.length; index++) {
            const event = events[index];
            if (!event) {
                resized[index] = events[index] === undefined ? undefined : null;
                continue;
            }
            const x = (Number(event.x) || 0) + offsetX;
            const y = (Number(event.y) || 0) + offsetY;
            if (x < 0 || x >= newWidth || y < 0 || y >= newHeight) {
                lost.push({ id: event.id ?? index, name: event.name || '', x: event.x, y: event.y });
                resized[index] = null;
                continue;
            }
            resized[index] = { ...event, x, y };
        }
        return { events: resized, lost };
    }

    // Set Event Location and Get Location Info with direct designation store
    // coordinates on this map, so they travel with the map's contents.
    shiftEventLocationCommands(events, offsetX, offsetY) {
        let shifted = 0;
        if ((!offsetX && !offsetY) || !Array.isArray(events)) return shifted;
        for (const event of events) {
            for (const page of (event && event.pages) || []) {
                for (const command of (page && page.list) || []) {
                    if (!command || (command.code !== 203 && command.code !== 285)) continue;
                    const params = command.parameters;
                    // Get Location Info names its tile one place further on: [variable, info, designation, x, y].
                    const at = command.code === 285 ? 2 : 1;
                    if (!Array.isArray(params) || params[at] !== 0) continue;
                    params[at + 1] = (Number(params[at + 1]) || 0) + offsetX;
                    params[at + 2] = (Number(params[at + 2]) || 0) + offsetY;
                    shifted++;
                }
            }
        }
        return shifted;
    }

    countTilesOutsideResize(oldData, oldWidth, oldHeight, newWidth, newHeight, offsetX = 0, offsetY = 0) {
        if (!Array.isArray(oldData)) return 0;
        // The common case is growing the map, where the old rectangle lands
        // wholly inside the new one. Skip scanning every plane for it — this
        // runs on each keystroke in the size fields.
        if (offsetX >= 0 && offsetY >= 0
            && offsetX + oldWidth <= newWidth && offsetY + oldHeight <= newHeight) {
            return 0;
        }
        let lost = 0;
        for (let layer = 0; layer < 6; layer++) {
            const layerOffset = layer * (oldWidth * oldHeight);
            for (let y = 0; y < oldHeight; y++) {
                const destY = y + offsetY;
                for (let x = 0; x < oldWidth; x++) {
                    const destX = x + offsetX;
                    if (destX >= 0 && destX < newWidth && destY >= 0 && destY < newHeight) continue;
                    if (oldData[layerOffset + (y * oldWidth + x)]) lost++;
                }
            }
        }
        return lost;
    }

    // Transfer Player and Set Vehicle Location store a literal destination on
    // another map. Only direct designation carries coordinates we can adjust;
    // variable designation resolves at runtime and is left alone.
    collectMapReferencesInList(list, targetMapId, into = []) {
        for (const command of Array.isArray(list) ? list : []) {
            const params = command && command.parameters;
            if (!Array.isArray(params)) continue;
            if (command.code === 201 && params[0] === 0 && params[1] === targetMapId) {
                into.push({ parameters: params, xIndex: 2, yIndex: 3, label: 'Transfer Player' });
            } else if (command.code === 202 && params[1] === 0 && params[2] === targetMapId) {
                into.push({ parameters: params, xIndex: 3, yIndex: 4, label: 'Set Vehicle Location' });
            }
        }
        return into;
    }

    collectMapReferencesInEvents(events, targetMapId, into = []) {
        for (const event of Array.isArray(events) ? events : []) {
            for (const page of (event && event.pages) || []) {
                this.collectMapReferencesInList(page && page.list, targetMapId, into);
            }
        }
        return into;
    }

    applyMapReferenceOffsets(references, offsetX, offsetY) {
        for (const reference of references || []) {
            reference.parameters[reference.xIndex] = (Number(reference.parameters[reference.xIndex]) || 0) + offsetX;
            reference.parameters[reference.yIndex] = (Number(reference.parameters[reference.yIndex]) || 0) + offsetY;
        }
        return (references || []).length;
    }

    /** A vehicle record's starts, its own and each copy's: `[{ mapId, source }]`, `source` the object that holds `startMapId`, `startX`, `startY`. */
    static vehicleStarts(record) {
        if (typeof RRVehicles !== 'undefined' && RRVehicles.startsOf) return RRVehicles.startsOf(record);
        return [record].concat(Array.isArray(record.copies) ? record.copies : []).filter(Boolean).map(source => ({ mapId: Number(source.startMapId) || 0, source }));
    }

    // Starting positions live in the database, outside authored map events.
    collectSystemStartReferences(system, targetMapId, into = []) {
        if (!system) return into;
        if (system.startMapId === targetMapId) {
            into.push({ parameters: system, xIndex: 'startX', yIndex: 'startY', label: 'Player start' });
        }
        for (const vehicle of ['boat', 'ship', 'airship']) {
            const data = system[vehicle];
            if (data && data.startMapId === targetMapId) {
                into.push({ parameters: data, xIndex: 'startX', yIndex: 'startY', label: `${vehicle} start` });
            }
        }
        for (const vehicle of this.databaseManager?.data?.vehicles || []) {
            // Each copy of a vehicle has a start of its own.
            for (const start of vehicle ? ProjectController.vehicleStarts(vehicle) : []) {
                if (start.mapId === targetMapId) into.push({parameters:start.source,xIndex:'startX',yIndex:'startY',label:`${vehicle.name || 'Vehicle'} start`});
            }
        }
        return into;
    }

    // Reads every other map off disk, so it only runs when an anchor actually
    // shifts content. Unreadable maps are reported rather than skipped
    // silently — a map we cannot scan is a map we cannot promise is correct.
    scanProjectForMapReferences(targetMapId) {
        const report = { references: [], sources: [], unreadable: [] };
        // The open map is also held in memory, and its next save writes that copy over the file: its
        // transfers are shifted there too (kept apart from `references`, which count what is named to the author).
        const open = this.tilemapManager?.currentMap;
        report.openMapReferences = open && open.id && open.id !== targetMapId
            ? this.collectMapReferencesInEvents(open.events, targetMapId) : [];
        if (typeof nw === 'undefined' || !this.currentProject?.path) return report;
        const fs = require('fs');
        const path = require('path');

        for (const info of this.currentProject.maps || []) {
            if (!info || !info.id || info.id === targetMapId) continue;
            const mapPath = path.join(this.currentProject.path, 'data', `Map${String(info.id).padStart(3, '0')}.json`);
            if (!fs.existsSync(mapPath)) continue;
            let mapData = null;
            try {
                mapData = RRJson.parse(fs.readFileSync(mapPath));
            } catch (error) {
                report.unreadable.push(`${info.name || `Map ${info.id}`} (${error.message})`);
                continue;
            }
            const found = this.collectMapReferencesInEvents(mapData.events, targetMapId);
            if (found.length) {
                report.references.push(...found);
                report.sources.push({ kind: 'map', id: info.id, name: info.name || `Map ${info.id}`, count: found.length, path: mapPath, data: mapData });
            }
        }


        const commonEvents = this.databaseManager?.data?.commonEvents || [];
        let commonCount = 0;
        for (const commonEvent of commonEvents) {
            if (!commonEvent) continue;
            const found = this.collectMapReferencesInList(commonEvent.list, targetMapId);
            if (found.length) {
                report.references.push(...found);
                commonCount += found.length;
            }
        }
        if (commonCount) report.sources.push({ kind: 'commonEvents', count: commonCount });

        // A troop's battle event pages can send the party to a map as well.
        let troopCount = 0;
        for (const troop of this.databaseManager?.data?.troops || []) {
            for (const page of (troop && troop.pages) || []) {
                const found = this.collectMapReferencesInList(page && page.list, targetMapId);
                report.references.push(...found);
                troopCount += found.length;
            }
        }
        if (troopCount) report.sources.push({ kind: 'troops', count: troopCount });

        return report;
    }

    persistScannedMapReferences(report) {
        if (typeof nw === 'undefined') return true;
        const fs = require('fs');
        let ok = true;
        for (const source of report.sources || []) {
            if (source.kind !== 'map') continue;
            try {
                const json = typeof RRMapJson !== 'undefined'
                    ? RRMapJson.stringify(source.data)
                    : JSON.stringify(source.data, null, 2);
                this._writeFileAtomic(fs, source.path, json);
            } catch (error) {
                console.error('Could not update map references in', source.path, error);
                ok = false;
            }
        }
        return ok;
    }

    getSelectedMapResizeAnchor() {
        const selected = document.getElementById('map-resize-anchor')?.querySelector('.map-anchor-cell.selected');
        const anchor = selected?.dataset?.anchor;
        return ProjectController.MAP_RESIZE_ANCHORS[anchor] ? anchor : 'top-left';
    }

    setupMapResizeAnchorControls() {
        const row = document.getElementById('map-resize-anchor-row');
        const grid = document.getElementById('map-resize-anchor');
        if (!row || !grid) return;

        // There is nothing to anchor until the map has content. Hiding the
        // block lets the size fields take the full row, as they did before.
        row.style.display = this.isCreatingNewMap ? 'none' : 'block';
        if (this.isCreatingNewMap) {
            this.updateMapResizeAnchorHint();
            return;
        }
        // The column is only wide enough for a short label, so the full
        // explanation lives on the control itself.
        grid.title = this._t('mapProps.resizeAnchor');

        const cells = Array.from(grid.querySelectorAll('.map-anchor-cell'));
        for (const cell of cells) {
            // Every open starts from the classic behavior rather than
            // inheriting whatever the last resize used.
            cell.classList.toggle('selected', cell.dataset.anchor === 'top-left');
            if (cell.dataset.anchorBound) continue;
            cell.addEventListener('click', () => {
                for (const other of cells) other.classList.toggle('selected', other === cell);
                this.updateMapResizeAnchorHint();
            });
            cell.dataset.anchorBound = 'true';
        }

        for (const id of ['map-width-input', 'map-height-input']) {
            const input = document.getElementById(id);
            if (!input || input.dataset.anchorBound) continue;
            // Listeners read this.currentEditingMap rather than a captured map
            // so they stay correct across every later modal open.
            input.addEventListener('input', () => this.updateMapResizeAnchorHint());
            input.dataset.anchorBound = 'true';
        }

        this.updateMapResizeAnchorHint();
    }

    updateMapResizeAnchorHint() {
        const hint = document.getElementById('map-resize-anchor-hint');
        const map = this.currentEditingMap;
        if (!hint) return;
        // Collapse the row entirely when there is nothing to say, rather than
        // leaving an empty gap above Scroll Type.
        const clear = () => {
            hint.textContent = '';
            hint.style.display = 'none';
        };
        if (!map || this.isCreatingNewMap) return clear();

        const newWidth = parseInt(document.getElementById('map-width-input')?.value, 10) || 0;
        const newHeight = parseInt(document.getElementById('map-height-input')?.value, 10) || 0;
        if (newWidth <= 0 || newHeight <= 0 || (newWidth === map.width && newHeight === map.height)) {
            return clear();
        }

        const analysis = this.analyzeMapResize(map, newWidth, newHeight, this.getSelectedMapResizeAnchor());
        const parts = [];
        if (analysis.shifts) {
            parts.push(this._t('mapResize.contentMoves', {
                x: this._signed(analysis.offsetX), y: this._signed(analysis.offsetY)
            }));
        }
        if (analysis.tilesLost > 0) parts.push(this._t('mapResize.tilesRemoved', { count: analysis.tilesLost }));
        if (analysis.eventsLost.length > 0) {
            parts.push(this._t('mapResize.eventsDeleted', { count: analysis.eventsLost.length }));
        }
        hint.textContent = parts.length ? parts.join(' · ') : this._t('mapResize.nothingLost');
        hint.style.display = 'block';
    }

    _signed(value) {
        return `${value >= 0 ? '+' : ''}${value}`;
    }

    describeMapResizeLoss(analysis, oldWidth, oldHeight, newWidth, newHeight) {
        // Starts left outside alone discard nothing: the warning of lost content is for tiles and events.
        const lines = analysis.tilesLost > 0 || analysis.eventsLost.length > 0 ? [
            this._t('mapResize.cropWarning', {
                from: `${oldWidth}x${oldHeight}`, to: `${newWidth}x${newHeight}`
            }),
            ''
        ] : [];
        if (analysis.tilesLost > 0) {
            lines.push(this._t('mapResize.tilesRemoved', { count: analysis.tilesLost }));
        }
        if (analysis.eventsLost.length > 0) {
            lines.push(this._t('mapResize.eventsDeleted', { count: analysis.eventsLost.length }));
            for (const event of analysis.eventsLost.slice(0, 10)) {
                lines.push(`  - #${event.id}${event.name ? ` ${event.name}` : ''} (${event.x}, ${event.y})`);
            }
            if (analysis.eventsLost.length > 10) {
                lines.push(`  - ${this._t('mapResize.andMore', { count: analysis.eventsLost.length - 10 })}`);
            }
        }
        // Starting positions are not moved onto the map: they are named, for the author to set again.
        const starts = analysis.startsOutside || [];
        if (starts.length > 0) {
            lines.push(this._tt('Starting positions left outside the map: {count}').replace('{count}', String(starts.length)));
            for (const start of starts.slice(0, 10)) lines.push(`  - ${start.name} (${start.x}, ${start.y})`);
            if (starts.length > 10) lines.push(`  - ${this._t('mapResize.andMore', { count: starts.length - 10 })}`);
        }
        // Not "cannot be undone": the resize is an Undo step of the open map (recordMapResizeStep).
        lines.push('', this._t('mapResize.continue'));
        return lines.join('\n');
    }

    /** The open map's in-memory references when its saved file named none (so the scan of the disk found none of it). */
    _openMapOnlyReferences(report) {
        const open = report.openMapReferences || [];
        const openId = this.tilemapManager?.currentMap?.id;
        return open.length && !report.sources.some(source => source.kind === 'map' && source.id === openId) ? open : [];
    }

    describeMapReferenceUpdate(report, offsetX, offsetY) {
        const lines = [
            this._t('mapResize.contentMovesBy', { x: this._signed(offsetX), y: this._signed(offsetY) }),
            ''
        ];
        // The open map's unsaved transfers count only where its saved file names none (the same commands otherwise).
        const open = this._openMapOnlyReferences(report);
        if (report.references.length > 0 || open.length > 0) {
            lines.push(this._t('mapResize.inboundFound', { count: report.references.length + open.length }));
            for (const source of report.sources) {
                lines.push(source.kind === 'commonEvents'
                    ? `  - ${this._t('menu.commonEvents')}: ${source.count}`
                    : source.kind === 'troops' ? `  - ${this._tt('Troops')}: ${source.count}`
                    : `  - ${source.name}: ${source.count}`);
            }
            if (open.length) {
                const map = this.tilemapManager?.currentMap;
                const info = (this.currentProject?.maps || []).find(entry => entry && entry.id === map?.id);
                lines.push(`  - ${info?.name || `Map ${map?.id}`}: ${open.length}`);
            }
            lines.push('', this._t('mapResize.inboundUpdate'));
        }
        if (report.unreadable.length > 0) {
            lines.push('', this._t('mapResize.unreadableMaps'));
            for (const name of report.unreadable.slice(0, 10)) lines.push(`  - ${name}`);
        }
        return lines.join('\n');
    }

    // Returns false when the user backs out, leaving the map untouched.
    async applyMapResize(mapData, sourceMap, newWidth, newHeight) {
        const oldWidth = Number(sourceMap.width) || 0;
        const oldHeight = Number(sourceMap.height) || 0;
        const anchor = this.getSelectedMapResizeAnchor();
        const analysis = this.analyzeMapResize(sourceMap, newWidth, newHeight, anchor);
        const { offsetX, offsetY } = analysis;
        this._pendingResizeStep = null;
        // The histories belong to the open map: resizing another map from the tree leaves them alone.
        const openMapId = this.tilemapManager?.currentMap?.id;
        const anotherMapIsOpen = openMapId != null && openMapId !== sourceMap.id;

        if (analysis.tilesLost > 0 || analysis.eventsLost.length > 0 || analysis.startsOutside.length > 0) {
            if (!(await RRDialog.confirm(this.describeMapResizeLoss(analysis, oldWidth, oldHeight, newWidth, newHeight), {
                title: this._tt('Resize Map'), ok: this._tt('Resize Map'), danger: true
            }))) {
                return false;
            }
        }

        // Only an off-origin anchor moves content, so only then can coordinates
        // stored outside this map stop pointing where the author meant.
        let inbound = null;
        if (analysis.shifts) {
            const report = this.scanProjectForMapReferences(sourceMap.id);
            // Unsaved transfers in the open map are asked about too: nothing on disk names them, but its next save would.
            if (report.references.length > 0 || this._openMapOnlyReferences(report).length > 0) {
                // Either answer resizes the map: the buttons say what becomes of the commands. Updating them
                // writes other files, which Undo cannot take back: the open map's Undo history goes then.
                const historyNote = anotherMapIsOpen ? '' : `\n\n${this._tt('Updating them also clears the Undo history of this map.')}`;
                if (await RRDialog.confirm(this.describeMapReferenceUpdate(report, offsetX, offsetY) + historyNote, {
                    title: this._tt('Resize Map'), ok: this._tt('Update Commands'), cancel: this._tt('Leave Unchanged')
                })) {
                    inbound = report;
                }
            } else if (report.unreadable.length > 0) {
                // Nothing to update: the maps that could not be checked are named.
                await RRDialog.alert(this.describeMapReferenceUpdate(report, offsetX, offsetY), { title: this._tt('Resize Map'), kind: 'warning' });
            }
        }

        // The open map resized: the resize becomes one Undo step for its tiles, events, 3D data and size
        // (recordMapResizeStep, once the map is open again), and the map as it is now is what Undo puts back.
        // Commands in other maps or common events updated on disk cannot be taken back that way: then the
        // histories go, as the question said. The open map's event history goes too when its own commands
        // that point into another, resized map are shifted.
        const beforeResize = !anotherMapIsOpen && this.tilemapManager?.currentMap ? JSON.stringify(this.tilemapManager.currentMap) : null;
        if (anotherMapIsOpen && inbound?.openMapReferences?.length) this.eventManager?.clearUndoHistory?.();

        mapData.data = this.resizeMapData(sourceMap.data, oldWidth, oldHeight, newWidth, newHeight, offsetX, offsetY);
        // Turned tiles (rrTileFlips) move with their cells.
        if (sourceMap.rrTileFlips && typeof RRTileTransforms !== 'undefined') {
            const flips = RRTileTransforms.resize(sourceMap.rrTileFlips, newWidth, newHeight, offsetX, offsetY);
            if (flips) mapData.rrTileFlips = flips; else delete mapData.rrTileFlips;
        }
        const resized = this.resizeMapEvents(sourceMap.events, newWidth, newHeight, offsetX, offsetY);
        mapData.events = resized.events;
        // The 3D sidecar (heights, terrain, pieces, props, lights, screens, ponds) moves with the tiles.
        this.mapElevation()?.resizeSidecar?.(mapData, oldWidth, oldHeight, offsetX, offsetY);
        // What the sidecar kept for the events that went (their models, heights, sizes, lights) goes with them:
        // the next event made takes the same id, and would wear it.
        this.dropLostEventData(mapData, resized.lost);
        // Placed 2D structures, the pictures placed at a tile and the passability they set move with the tiles too.
        this.resizeMapStructures2D(mapData, newWidth, newHeight, offsetX, offsetY);

        let systemStarts = [];
        if (analysis.shifts) {
            this.shiftEventLocationCommands(mapData.events, offsetX, offsetY);
            // A map can transfer into itself; those coordinates move too.
            this.applyMapReferenceOffsets(
                this.collectMapReferencesInEvents(mapData.events, sourceMap.id), offsetX, offsetY);

            const system = this.databaseManager?.data?.system;
            systemStarts = this.collectSystemStartReferences(system, sourceMap.id);
            if (systemStarts.length > 0) {
                this.applyMapReferenceOffsets(systemStarts, offsetX, offsetY);
                this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
            }

            if (inbound) {
                const openTilemap = this.tilemapManager, openWasClean = !openTilemap?.isMapDirty?.();
                this.applyMapReferenceOffsets(inbound.references, offsetX, offsetY);
                if (inbound.openMapReferences?.length) {
                    // The open map's own copy, so its next save keeps the shift. A map with nothing else unsaved
                    // stays saved: its file was just given the same shift.
                    this.applyMapReferenceOffsets(inbound.openMapReferences, offsetX, offsetY);
                }
                const persisted = this.persistScannedMapReferences(inbound);
                // Marked saved only once its file has the same shift: a failed write leaves the map unsaved, so its
                // next save still carries the shift to disk.
                if (persisted && openWasClean && inbound.sources.some(source => source.kind === 'map' && source.id === openTilemap?.currentMap?.id)) {
                    openTilemap?.captureSavedMapState?.();
                }
                if (!persisted) {
                    await RRDialog.alert(this._t('mapResize.updateFailed'), { title: this._tt('Resize Map'), kind: 'error' });
                }
                if (inbound.sources.some(source => source.kind === 'commonEvents' || source.kind === 'troops')) {
                    this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
                }
            }

            if ((systemStarts.length > 0 || inbound?.sources.some(s => s.kind === 'commonEvents' || s.kind === 'troops'))
                && this.databaseManager?.saveAllData && this.currentProject?.path) {
                const databaseSaved = await this.databaseManager.saveAllData(this.currentProject.path);
                // The whole database is on disk now: an open Database's Cancel goes back to it as saved,
                // not to the start positions from before the resize.
                const databaseEditor = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
                if (databaseSaved && databaseEditor?._dataSnapshot) databaseEditor.takeDatabaseSnapshot(true);
            }
        }

        if (!anotherMapIsOpen) {
            if (inbound || !beforeResize) {
                this.mapEditor?.clearUndoHistory?.();
                this.eventManager?.clearUndoHistory?.();
            } else {
                this._pendingResizeStep = {
                    before: beforeResize, below: { width: oldWidth, height: oldHeight },
                    starts: systemStarts, offsetX, offsetY
                };
            }
        }
        return true;
    }

    /**
     * After a resize of the open map, once the map is open again: one step of the map's history (the tiles'
     * tool holds it; RRMapHistory keeps it in order with every other tool's steps), so Ctrl+Z takes the resize
     * back whatever tool is in hand. Without that shared history the events' own history, at the old
     * coordinates, cannot be kept.
     */
    recordMapResizeStep(step) {
        if (!step || !this.mapEditor?.pushResizeStep) return;
        if (!(typeof window !== 'undefined' && window.reactor?.mapHistory)) this.eventManager?.clearUndoHistory?.();
        this.mapEditor.pushResizeStep({ kind: 'resize', before: step.before, below: step.below, starts: step.starts || [], offsetX: step.offsetX, offsetY: step.offsetY });
    }

    /**
     * Undo or redo a resize step that `history` (the map editor) has just taken off its stack. The map is put
     * back whole from its snapshot, unsaved (the file holds the other size), and the player's start positions
     * the resize moved move back. The opposite step goes on at once, before the map is drawn: the shared
     * history counts the stacks as this returns. A redo is refused when the map was changed since the undo.
     */
    stepMapResize(entry, direction, history) {
        const tilemap = this.tilemapManager, map = tilemap?.currentMap;
        const from = direction === 'undo' ? history.undoStack : history.redoStack;
        const to = direction === 'undo' ? history.redoStack : history.undoStack;
        const target = direction === 'undo' ? entry?.before : entry?.after;
        const stale = direction === 'redo' && !!map && JSON.stringify(map) !== entry?.expect;
        if (!entry || !map || !target || this._steppingResize || stale) {
            // The step stays where it was.
            if (entry) from.push(entry);
            if (stale) this.uiManager?.showMapNote?.(this._tt('The map was changed after the resize was undone: the resize cannot be redone.'));
            return Promise.resolve(false);
        }
        const size = { width: map.width, height: map.height }, now = JSON.stringify(map);
        const opposite = direction === 'undo'
            ? { ...entry, below: size, after: now, expect: null }
            : { ...entry, below: size, before: now, after: undefined, expect: undefined };
        to.push(opposite);
        this._steppingResize = true;
        return this._openResizeStep(entry, direction, history, target, opposite);
    }

    /**
     * The map a resize step puts back (`target`, its snapshot as text), with what Map Properties has set on the
     * open map since (`now`) kept: its name, tileset, music, note and every other field that is not the map's
     * size or laid out by it, and in the 3D sidecar the room, the camera, the physics and the mode. Those are
     * not steps of the history (and are already in the map's file): only the resize goes back.
     */
    resizeStepMap(target, now) {
        const map = JSON.parse(target);
        if (!now || typeof now !== 'object') return map;
        const sized = ProjectController.MAP_RESIZE_FIELDS;
        for (const key of Object.keys(map)) if (!sized.includes(key) && !key.startsWith('_') && !(key in now)) delete map[key];
        for (const [key, value] of Object.entries(now)) {
            if (!sized.includes(key) && !key.startsWith('_')) map[key] = value === undefined ? value : JSON.parse(JSON.stringify(value));
        }
        const sidecar = now.reactor3d;
        if (sidecar && typeof sidecar === 'object') {
            for (const key of ['room', 'camera', 'physics', 'mode']) {
                if (!(key in sidecar)) { if (map.reactor3d) delete map.reactor3d[key]; continue; }
                map.reactor3d = map.reactor3d && typeof map.reactor3d === 'object' ? map.reactor3d : { version: 1 };
                map.reactor3d[key] = JSON.parse(JSON.stringify(sidecar[key]));
            }
        }
        return map;
    }

    /** The map's fields a resize rewrites: its size and what is laid out by it. Everything else is a property. */
    static get MAP_RESIZE_FIELDS() {
        return ['id', 'width', 'height', 'data', 'events', 'rrTileFlips', 'rrStructures2D', 'rrImageLayers', 'rrPassage', 'rrTileFlags', 'reactor3d'];
    }

    async _openResizeStep(entry, direction, history, target, opposite) {
        const tilemap = this.tilemapManager;
        try {
            const saved = { map: tilemap.savedMapState, sidecar: tilemap.savedSidecarState };
            this._keepMapHistory = true;
            let opened = false;
            try { opened = await this.openMapObject(this.resizeStepMap(target, tilemap.currentMap)); } finally { this._keepMapHistory = false; }
            if (!opened) {
                const to = direction === 'undo' ? history.redoStack : history.undoStack;
                const at = to.indexOf(opposite);
                if (at >= 0) to.splice(at, 1);
                (direction === 'undo' ? history.undoStack : history.redoStack).push(entry);
                return false;
            }
            // The file on disk is the map as it was saved: what is open now differs from it.
            tilemap.savedMapState = saved.map;
            tilemap.savedSidecarState = saved.sidecar;
            if (entry.starts?.length) {
                const sign = direction === 'undo' ? -1 : 1;
                this.applyMapReferenceOffsets(entry.starts, sign * entry.offsetX, sign * entry.offsetY);
                if (this.databaseManager) this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
            }
            if (direction === 'undo') opposite.expect = JSON.stringify(tilemap.currentMap);
            history.notifyUndoStateChange?.();
            this.uiManager?.updateStatus?.(this._tt(direction === 'undo' ? 'The resize was undone.' : 'The resize was redone.'));
            return true;
        } catch (error) {
            console.error('The resize could not be stepped:', error);
            return false;
        } finally {
            this._steppingResize = false;
        }
    }

    /** Put a map held in memory on the canvas as the open map, as loadMap does for one read from its file. */
    async openMapObject(mapData) {
        const tilemapManager = this.tilemapManager;
        if (!tilemapManager?.loadMapObject) return false;
        const request = ++this._mapLoadRequest;
        tilemapManager.cancelPendingMapLoad?.();
        this.mediaSurfacePreviewManager?.beforeMapChange?.();
        const success = await tilemapManager.loadMapObject(mapData);
        if (request !== this._mapLoadRequest || tilemapManager !== this.tilemapManager || !success) return false;
        this.highlightCurrentMap(mapData.id);
        if (this.onMapLoaded) this.onMapLoaded();
        this.refreshMap3DView();
        this.structureWorkshop?.mapChanged?.();
        this.structure2DWorkshop?.mapChanged?.();
        this.structure2DStamp?.mapChanged?.();
        return true;
    }

    analyzeMapResize(map, newWidth, newHeight, anchor = 'top-left') {
        const oldWidth = Number(map?.width) || 0;
        const oldHeight = Number(map?.height) || 0;
        const { offsetX, offsetY } = this.computeResizeOffset(oldWidth, oldHeight, newWidth, newHeight, anchor);
        const tilesLost = this.countTilesOutsideResize(
            map?.data, oldWidth, oldHeight, newWidth, newHeight, offsetX, offsetY);
        const { lost: eventsLost } = this.resizeMapEvents(map?.events, newWidth, newHeight, offsetX, offsetY);
        return {
            offsetX,
            offsetY,
            shifts: offsetX !== 0 || offsetY !== 0,
            resized: oldWidth !== newWidth || oldHeight !== newHeight,
            tilesLost,
            eventsLost,
            startsOutside: this.startsLeftOutside(map?.id, newWidth, newHeight, offsetX, offsetY)
        };
    }

    /**
     * The starting positions on map `mapId` that a resize leaves outside it (the player's, the boat's, ship's and
     * airship's, each Database vehicle's): `[{ name, x, y }]`, where each stands now. They move with the content
     * (`offsetX`, `offsetY`); one that then falls past the new edge stays where it is and is named to the author.
     */
    startsLeftOutside(mapId, newWidth, newHeight, offsetX = 0, offsetY = 0) {
        const out = [];
        if (mapId == null) return out;
        const words = ['Player', 'Boat', 'Ship', 'Airship'];
        for (const start of this.collectSystemStartReferences(this.databaseManager?.data?.system, mapId)) {
            const x = Number(start.parameters[start.xIndex]) || 0, y = Number(start.parameters[start.yIndex]) || 0;
            if (x + offsetX >= 0 && y + offsetY >= 0 && x + offsetX < newWidth && y + offsetY < newHeight) continue;
            const plain = String(start.label).replace(/ start$/, ''), word = plain.charAt(0).toUpperCase() + plain.slice(1);
            out.push({ name: words.includes(word) ? this._tt(word) : plain, x, y });
        }
        return out;
    }

    /**
     * A resize dropped these events (`lost`: `[{ id }]`): what the map's 3D sidecar keeps by event id goes too
     * (model, height, size, the size's own record, preview), and a light carried by one of them (its place is an
     * offset from the event, so it has nowhere to stand). Answers whether anything went.
     */
    dropLostEventData(mapData, lost) {
        const sidecar = mapData && mapData.reactor3d;
        if (!sidecar || typeof sidecar !== 'object' || !Array.isArray(lost) || !lost.length) return false;
        const ids = new Set(lost.map(event => Number(event && event.id)).filter(id => id > 0));
        let changed = false;
        for (const field of ['events', 'eventZ', 'eventSize', 'eventSizeAuto', 'eventPreviews']) {
            const store = sidecar[field];
            if (!store || typeof store !== 'object') continue;
            for (const id of ids) if (id in store) { delete store[id]; changed = true; }
            if (!Array.isArray(store) && !Object.keys(store).length) delete sidecar[field];
        }
        if (Array.isArray(sidecar.lights)) {
            const kept = sidecar.lights.filter(light => !(light && light.attach && ids.has(Number(light.attach.event))));
            if (kept.length !== sidecar.lights.length) {
                changed = true;
                if (kept.length) sidecar.lights = kept; else delete sidecar.lights;
            }
        }
        return changed;
    }

    /**
     * A resize moved the map's content by `offsetX`, `offsetY`: its placed 2D structures (`rrStructures2D`, each
     * `at` a tile), the pictures placed at a tile (image layers with fit "place") and the passability the
     * structures set (`rrPassage`, keyed "x,y") move with it. A structure left wholly outside the map goes, with
     * its pictures and its screens; cells outside go. Then what the game reads is made again from the structures
     * as they are now (RRStructure2D.apply), when each one's plan is at hand.
     */
    resizeMapStructures2D(mapData, newWidth, newHeight, offsetX = 0, offsetY = 0) {
        if (!mapData) return false;
        const S = typeof RRStructure2D !== 'undefined' ? RRStructure2D : null;
        const planOf = typeof Structure2DWorkshop !== 'undefined' && Structure2DWorkshop.planOfFrom
            ? Structure2DWorkshop.planOfFrom(this.databaseManager) : () => null;
        const planFor = row => { const plan = planOf(row.file); return plan && (!S || S.is2D(plan)) && Array.isArray(plan.size) ? plan : null; };
        const before = JSON.stringify([mapData.rrStructures2D || null, mapData.rrImageLayers || null, mapData.rrPassage || null, mapData.rrTileFlags || null]);
        const gone = new Set();
        if (Array.isArray(mapData.rrStructures2D)) {
            const rows = [];
            for (const row of mapData.rrStructures2D) {
                if (!row || !Array.isArray(row.at)) { rows.push(row); continue; }
                const x = (Number(row.at[0]) || 0) + offsetX, y = (Number(row.at[1]) || 0) + offsetY;
                // Its footprint, one tile when the structure itself is not at hand.
                const plan = planFor(row), w = plan ? plan.size[0] : 1, h = plan ? plan.size[1] : 1;
                if (x + w <= 0 || y + h <= 0 || x >= newWidth || y >= newHeight) { gone.add(row.id); continue; }
                rows.push(Object.assign({}, row, { at: [x, y] }));
            }
            if (rows.length) mapData.rrStructures2D = rows; else delete mapData.rrStructures2D;
        }
        if (Array.isArray(mapData.rrImageLayers)) {
            const layers = mapData.rrImageLayers.filter(layer => !(layer && layer.structure2d && gone.has(layer.structure2d)))
                .map(layer => layer && layer.fit === 'place' && (offsetX || offsetY)
                    ? Object.assign({}, layer, { at: [(Number(layer.at && layer.at[0]) || 0) + offsetX, (Number(layer.at && layer.at[1]) || 0) + offsetY] }) : layer);
            if (layers.length) mapData.rrImageLayers = layers; else delete mapData.rrImageLayers;
        }
        if (mapData.rrPassage && typeof mapData.rrPassage === 'object') {
            const passage = {};
            for (const [cell, value] of Object.entries(mapData.rrPassage)) {
                const at = /^(-?\d+),(-?\d+)$/.exec(cell);
                if (!at) continue;
                const x = Number(at[1]) + offsetX, y = Number(at[2]) + offsetY;
                if (x >= 0 && y >= 0 && x < newWidth && y < newHeight) passage[`${x},${y}`] = value;
            }
            if (Object.keys(passage).length) mapData.rrPassage = passage; else delete mapData.rrPassage;
        }
        // Counter, ladder, bush and damage-floor cells of placed structures, keyed the same way.
        if (mapData.rrTileFlags && typeof mapData.rrTileFlags === 'object') {
            const tileFlags = {};
            for (const [cell, value] of Object.entries(mapData.rrTileFlags)) {
                const at = /^(-?\d+),(-?\d+)$/.exec(cell);
                if (!at) continue;
                const x = Number(at[1]) + offsetX, y = Number(at[2]) + offsetY;
                if (x >= 0 && y >= 0 && x < newWidth && y < newHeight) tileFlags[`${x},${y}`] = value;
            }
            if (Object.keys(tileFlags).length) mapData.rrTileFlags = tileFlags; else delete mapData.rrTileFlags;
        }
        const surfaces = mapData.reactor3d && mapData.reactor3d.mediaSurfaces;
        if (gone.size && Array.isArray(surfaces)) {
            const kept = surfaces.filter(row => !(row && row.structure2d && gone.has(row.structure2d)));
            if (kept.length) mapData.reactor3d.mediaSurfaces = kept; else delete mapData.reactor3d.mediaSurfaces;
        }
        // Made again from the structures themselves (a cell of one standing half off the map is cut there), only
        // when every one left is at hand with its pictures: a structure not read would lose what it placed.
        const rows = Array.isArray(mapData.rrStructures2D) ? mapData.rrStructures2D.filter(row => row && row.file && Array.isArray(row.at)) : [];
        if (S && rows.length && rows.every(row => { const plan = planFor(row); return plan && plan.baked; })) S.apply(mapData, planOf, id => this.databaseManager?.getTileset?.(id)?.flags || null);
        return JSON.stringify([mapData.rrStructures2D || null, mapData.rrImageLayers || null, mapData.rrPassage || null, mapData.rrTileFlags || null]) !== before;
    }

    async copyMap(mapId) {
        if (!this.currentProject || typeof nw === 'undefined') return;

        try {
            const fs = require('fs');
            const path = require('path');
            let mapData = null;

            if (this.tilemapManager && this.tilemapManager.currentMap && this.tilemapManager.currentMap.id === mapId) {
                mapData = JSON.parse(JSON.stringify(this.tilemapManager.currentMap));
            } else {
                const mapPath = path.join(this.currentProject.path, 'data', `Map${String(mapId).padStart(3, '0')}.json`);
                if (!fs.existsSync(mapPath)) {
                    await RRDialog.alert(this._tt('Map file not found.'), { title: this._t('mapCtx.copyMap'), kind: 'warning' });
                    return;
                }
                mapData = RRJson.parse(fs.readFileSync(mapPath));
                mapData.id = mapId;
                const sidecarPath = mapPath.replace(/\.json$/, '.r3d.json');
                if (fs.existsSync(sidecarPath)) {
                    const sidecar = RRJson.parse(fs.readFileSync(sidecarPath));
                    if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar)) throw new Error('Invalid map sidecar');
                    mapData.reactor3d = sidecar;
                }
            }

            const mapInfo = this.currentProject.maps?.[mapId] ? JSON.parse(JSON.stringify(this.currentProject.maps[mapId])) : null;
            const payload = {
                sourceProjectName: this.currentProject.name,
                sourceProjectPath: this.currentProject.path,
                mapId,
                mapData,
                mapInfo,
                tileset: mapData.tilesetId ? JSON.parse(JSON.stringify(this.databaseManager.getTileset(mapData.tilesetId))) : null
            };

            if (typeof ReactorClipboard !== 'undefined') {
                await ReactorClipboard.write('map', payload);
            }
        } catch (error) {
            console.error('Error copying map:', error);
            await RRDialog.alert(this._tt('Failed to copy map. Check console for details.'), { title: this._t('mapCtx.copyMap'), kind: 'error' });
        }
    }

    /** Paste the copied map after `afterMapId` (the row whose menu was used), or after the open map. */
    async pasteMap(afterMapId = this.tilemapManager?.currentMap?.id ?? null) {
        if (!this.currentProject || typeof nw === 'undefined' || this._pastingMap) return;
        const targetProject = this.currentProject;
        const selectedMapId = afterMapId;
        const token = {};
        this._pastingMap = token;
        const written = [];
        let previousMaps = null;
        let fs, path;
        try {
            const clipboardData = typeof ReactorClipboard !== 'undefined' ? await ReactorClipboard.read('map') : null;
            if (this.currentProject !== targetProject) return;
            const payload = clipboardData?.payload || null;
            if (!payload?.mapData) {
                await RRDialog.alert(this._tt('No map in clipboard to paste.'), { title: this._t('mapCtx.pasteMap') });
                return;
            }
            const sizeError = this.mapDimensionError(payload.mapData.width, payload.mapData.height);
            if (sizeError) { await RRDialog.alert(sizeError, { title: this._t('mapCtx.pasteMap'), kind: 'warning' }); return; }
            const newMapData = JSON.parse(JSON.stringify(payload.mapData));
            if (!Array.isArray(newMapData.data) || newMapData.data.length !== newMapData.width * newMapData.height * 6) {
                throw new Error('Cannot paste malformed map tile data');
            }
            const sidecar = newMapData.reactor3d;
            if (sidecar != null && (typeof sidecar !== 'object' || Array.isArray(sidecar))) throw new Error('Invalid map sidecar');
            delete newMapData.id;
            delete newMapData.name;
            delete newMapData.reactor3d;
            // Within the project it was copied from, the map keeps its own tileset while that is still there: a tileset
            // edited since the copy matched nothing by content and was imported again as a duplicate.
            const sameProject = !!payload.sourceProjectPath && !!targetProject.path
                && require('path').resolve(payload.sourceProjectPath) === require('path').resolve(targetProject.path);
            if (sameProject && newMapData.tilesetId && this.databaseManager.getTileset(newMapData.tilesetId)) { /* kept */ }
            else if (payload.tileset) newMapData.tilesetId = await this.importCopiedTileset(payload.tileset);
            else if (!this.databaseManager.getTileset(newMapData.tilesetId)) newMapData.tilesetId = this.databaseManager.getTilesets()[0]?.id || 1;
            if (this.currentProject !== targetProject) return;

            fs = require('fs'); path = require('path');
            // Resolve the ID after asynchronous imports, which can yield to another map operation.
            const newMapId = this.getNextAvailableMapId();
            if (!newMapId) {
                await RRDialog.alert(`${this._tt('Map')} ${this._tt('Max:')} ${globalThis.RR_LIMITS?.MAP_COUNT || 2000}`, { title: this._t('mapCtx.pasteMap'), kind: 'warning' });
                return;
            }
            const sourceName = payload.mapInfo?.name || payload.mapData.displayName || `Map ${payload.mapId || ''}`.trim();
            const mapName = this.getUniqueMapName(`${sourceName} Copy`);
            if (newMapData.displayName === sourceName) newMapData.displayName = mapName;
            const stem = path.join(targetProject.path, 'data', `Map${String(newMapId).padStart(3, '0')}`);
            // Never overwrite an orphaned file: it may be recoverable user work.
            if (fs.existsSync(stem + '.json') || fs.existsSync(stem + '.r3d.json')) throw new Error('Map ID already exists on disk');
            written.push(stem + '.json');
            this._writeFileAtomic(fs, stem + '.json', typeof RRMapJson !== 'undefined' ? RRMapJson.stringify(newMapData) : JSON.stringify(newMapData, null, 2));
            if (sidecar) {
                written.push(stem + '.r3d.json');
                this._writeFileAtomic(fs, stem + '.r3d.json', typeof RRMapElevation !== 'undefined' && RRMapElevation.stringifySidecar ? RRMapElevation.stringifySidecar(sidecar) : JSON.stringify(sidecar, null, 2));
            }

            previousMaps = JSON.parse(JSON.stringify(targetProject.maps || []));
            targetProject.maps ||= [];
            const placement = this.getMapInsertPlacement(selectedMapId);
            targetProject.maps[newMapId] = { id: newMapId, expanded: payload.mapInfo?.expanded ?? true,
                name: mapName, order: placement.order, parentId: placement.parentId, scrollX: 0, scrollY: 0 };
            this.recalculateMapOrder(placement.parentId);
            if (!this.projectManager?.saveMapInfos || this.projectManager.saveMapInfos(targetProject.path, targetProject.maps) !== true) {
                throw new Error('Could not save map metadata');
            }
            if (this.databaseManager?.data) this.databaseManager.data.mapInfos = targetProject.maps;
            // The map list is on disk as it stands, so it is not an unsaved change.
            if (this.currentProject === targetProject) this.savedMapInfosState = JSON.stringify(targetProject.maps || []);
            // The complete map is now committed; later UI errors must not remove it.
            written.length = 0;
            previousMaps = null;
            this.bumpVersionId();
            this.renderMapsList();
        } catch (error) {
            if (previousMaps) {
                targetProject.maps = previousMaps;
                if (this.currentProject === targetProject && this.databaseManager?.data) this.databaseManager.data.mapInfos = previousMaps;
            }
            for (const file of written) {
                try { if (fs.existsSync(file)) fs.unlinkSync(file); }
                catch (cleanupError) { console.error('Could not remove incomplete map copy:', cleanupError); }
            }
            console.error('Error pasting map:', error);
            if (this.currentProject === targetProject) await RRDialog.alert(this._tt('Failed to paste map. Check console for details.'), { title: this._t('mapCtx.pasteMap'), kind: 'error' });
        } finally {
            if (this._pastingMap === token) this._pastingMap = null;
        }
    }

    getMapInsertPlacement(selectedMapId) {
        const maps = this.currentProject?.maps || [];
        const selectedMap = selectedMapId ? maps[selectedMapId] : null;
        const parentId = selectedMap?.parentId ?? 0;
        this.recalculateMapOrder(parentId);

        if (selectedMap) {
            return { parentId, order: selectedMap.order + 0.5 };
        }

        const siblingCount = maps.reduce((count, map) => {
            return count + (map && (map.parentId ?? 0) === parentId ? 1 : 0);
        }, 0);
        return { parentId, order: siblingCount };
    }

    async importCopiedTileset(sourceTileset) {
        if (!sourceTileset) return 1;
        const project = this.currentProject;
        const database = this.databaseManager.data;
        const targetTilesets = database.tilesets || [];
        // Names are labels, not identity: two projects can use different art/flags under the same name.
        const comparable = tileset => JSON.stringify(Object.keys(tileset).filter(key => key !== 'id').sort().map(key => [key, tileset[key]]));
        const sourceKey = comparable(sourceTileset);
        const matching = targetTilesets.find(tileset => tileset && comparable(tileset) === sourceKey);
        if (matching) return matching.id;
        let targetId = sourceTileset.id;
        if (!targetId || targetTilesets[targetId]) {
            targetId = Math.max(1, targetTilesets.length);
            while (targetTilesets[targetId]) targetId++;
        }
        const next = targetTilesets.slice();
        next[targetId] = { ...JSON.parse(JSON.stringify(sourceTileset)), id: targetId };
        if (project?.path && await this.databaseManager.saveJSON(project.path, 'Tilesets.json', next) !== true) {
            throw new Error('Could not save imported tileset');
        }
        if (this.currentProject !== project || this.databaseManager.data !== database) throw new Error('Project changed during tileset import');
        database.tilesets = next;
        return targetId;
    }

    getNextAvailableMapId() {
        const maps = this.currentProject?.maps || [];
        const maximumCount = globalThis.RR_LIMITS?.MAP_COUNT || 2000;
        const maximumId = globalThis.RR_LIMITS?.MAP_ID || 9999;
        if (maps.reduce((count, map) => count + (map ? 1 : 0), 0) >= maximumCount) return 0;
        let fs, path;
        if (this.currentProject?.path && typeof nw !== 'undefined') {
            fs = require('fs'); path = require('path');
        }
        for (let i = 1; i <= maximumId; i++) {
            if (maps[i]) continue;
            const stem = fs && path.join(this.currentProject.path, 'data', `Map${String(i).padStart(3, '0')}`);
            if (stem && (fs.existsSync(stem + '.json') || fs.existsSync(stem + '.r3d.json'))) continue;
            return i;
        }
        return 0;
    }

    getUniqueMapName(baseName) {
        const maps = this.currentProject?.maps || [];
        const names = new Set(maps.filter(Boolean).map(map => map.name));
        if (!names.has(baseName)) return baseName;

        let index = 2;
        while (names.has(`${baseName} ${index}`)) {
            index++;
        }
        return `${baseName} ${index}`;
    }

    async deleteMap(mapId) {
        if (!this.currentProject || typeof nw === 'undefined') return;

        const targetProject = this.currentProject;
        const map = targetProject.maps?.[mapId];
        if (!map) return;

        const mapIdsToDelete = this.getMapAndDescendantIds(mapId);
        const remainingMaps = (this.currentProject.maps || [])
            .filter(mapInfo => mapInfo && !mapIdsToDelete.includes(mapInfo.id));

        if (remainingMaps.length === 0) {
            await RRDialog.alert(this._tt('Cannot delete the last map in the project.'), { title: this._t('mapCtx.deleteMap'), kind: 'warning' });
            return;
        }

        const childCount = mapIdsToDelete.length - 1;
        const fill = (text, values) => text.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
        const mapName = map.name || this._tt('Unnamed Map');
        const message = childCount > 0
            ? fill(this._tt(childCount === 1
                ? 'Delete "{name}" and 1 child map?\n\nThis removes their Map###.json files and MapInfos entries.'
                : 'Delete "{name}" and {count} child maps?\n\nThis removes their Map###.json files and MapInfos entries.'), { name: mapName, count: childCount })
            : fill(this._tt('Delete "{name}"?\n\nThis removes its {file} file and MapInfos entry.'), { name: mapName, file: `Map${String(mapId).padStart(3, '0')}.json` });

        const presentation=this.databaseManager?.data?.battlePresentation||(typeof window!=='undefined'?window.reactor?.databaseManager?.data?.battlePresentation:null);
        const roomUses=Object.entries(presentation?.troops||{}).filter(([,room])=>room.type==='room'&&mapIdsToDelete.includes(room.mapId)).map(([id])=>fill(this._tt('Troop #{id}'),{id}));
        const roomMessage=roomUses.length?'\n\n'+fill(this._tt('Battle Rooms using these maps: {troops}. Select replacement maps in Troops after deletion.'),{troops:roomUses.join(', ')}):'';
        if (!(await RRDialog.confirm(message + roomMessage, { title: this._t('mapCtx.deleteMap'), ok: this._t('mapCtx.deleteMap'), danger: true }))) return;
        // The answer can come after another project was opened or the map left the list.
        if (this.currentProject !== targetProject || targetProject.maps?.[mapId] !== map) return;

        const deletingLoadedMap = mapIdsToDelete.includes(this.tilemapManager?.currentMap?.id);
        if (deletingLoadedMap && !await this.confirmUnsavedChanges('map')) return;
        if (this.currentProject !== targetProject) return;

        let priorMaps = null;
        const targetDatabase = this.databaseManager.data;
        const priorSystem = targetDatabase?.system ? JSON.parse(JSON.stringify(targetDatabase.system)) : null;
        let repairedSystem = false;
        let metadataSaved = false;
        try {
            const fs = require('fs');
            const path = require('path');
            const dataDir = path.join(this.currentProject.path, 'data');
            const currentMapId = this.tilemapManager?.currentMap?.id || null;
            const deletingCurrentMap = mapIdsToDelete.includes(currentMapId);
            const nextMapId = deletingCurrentMap ? remainingMaps[0].id : currentMapId;

            // Persist MapInfos BEFORE unlinking any map file — deleting the
            // files first meant a failed MapInfos save left phantom entries
            // pointing at maps that no longer exist on disk.
            // Repair against a draft before removing any working map entry.
            repairedSystem = await this.repairInvalidSystemMapReferences(mapIdsToDelete, remainingMaps[0]?.id || null);
            if (this.currentProject !== targetProject || this.databaseManager.data !== targetDatabase) return;
            priorMaps = JSON.parse(JSON.stringify(targetProject.maps || []));
            for (const deleteId of mapIdsToDelete) {
                this.currentProject.maps[deleteId] = null;
            }

            for (const remainingMap of remainingMaps) {
                if (remainingMap.parentId && mapIdsToDelete.includes(remainingMap.parentId)) {
                    remainingMap.parentId = 0;
                }
            }
            this.recalculateAllMapOrders();

            if (this.projectManager && this.projectManager.saveMapInfos) {
                if (!this.projectManager.saveMapInfos(this.currentProject.path, this.currentProject.maps)) {
                    this.currentProject.maps = priorMaps;
                    throw new Error('MapInfos.json could not be saved after deleting the map');
                }
                this.savedMapInfosState = JSON.stringify(this.currentProject.maps || []);
            }

            metadataSaved = true;
            // MapInfos is safely on disk — now drop the orphaned map files.
            for (const deleteId of mapIdsToDelete) {
                const mapPath = path.join(dataDir, `Map${String(deleteId).padStart(3, '0')}.json`);
                if (fs.existsSync(mapPath)) {
                    fs.unlinkSync(mapPath);
                }
                const sidecarPath = mapPath.replace(/\.json$/, '.r3d.json');
                if (fs.existsSync(sidecarPath)) fs.unlinkSync(sidecarPath);
            }
            if (this.databaseManager?.data) {
                this.databaseManager.data.mapInfos = this.currentProject.maps;
            }
            // A deleted map's number is given to the next new map: nothing may still name it as the map past a
            // border, over or under another, or as a map last shown in 3D.
            try {
                this.unlinkDeletedMaps(mapIdsToDelete);
            } catch (error) { console.warn('The deleted maps could not be taken out of the other maps\' surroundings:', error); }
            await this.clearVehicleStartsOn(mapIdsToDelete);

            const lastMapId = localStorage.getItem(this.getLastMapStorageKey());
            if (lastMapId && mapIdsToDelete.includes(parseInt(lastMapId, 10))) {
                localStorage.setItem(this.getLastMapStorageKey(), String(nextMapId));
            }

            this.renderMapsList();
            this.renderQuickAccessList();

            if (deletingCurrentMap && nextMapId) {
                await this.loadMap(nextMapId, { forceReload: true, skipDirtyCheck: true });
            }
        } catch (error) {
            if (!metadataSaved) {
                if (priorMaps) {
                    targetProject.maps = priorMaps;
                    targetDatabase.mapInfos = priorMaps;
                }
                if (repairedSystem && priorSystem) {
                    try {
                        if (await this.databaseManager.saveJSON(targetProject.path, 'System.json', priorSystem) !== true) throw new Error('System rollback failed');
                        targetDatabase.system = priorSystem;
                    } catch (rollbackError) { console.error('Could not restore previous starting positions:', rollbackError); }
                }
            }
            console.error('Error deleting map:', error);
            if (this.currentProject === targetProject) await RRDialog.alert(this._tt('Failed to delete map. Check console for details.'), { title: this._t('mapCtx.deleteMap'), kind: 'error' });
        }
    }

    /** The sides of a sidecar's surroundings (`neighbors`, `levels`) that name one of `deletedIds` taken out; answers whether any was. */
    static unlinkSurroundMaps(sidecar, deletedIds) {
        const surround = sidecar && sidecar.surround;
        if (!surround || typeof surround !== 'object') return false;
        let changed = false;
        for (const field of ['neighbors', 'levels']) {
            const store = surround[field];
            if (!store || typeof store !== 'object') continue;
            for (const side of Object.keys(store)) {
                // A side names its map as `{ map }` or as the bare id.
                const entry = store[side], id = Math.round(Number(entry && typeof entry === 'object' ? entry.map : entry));
                if (deletedIds.includes(id)) { delete store[side]; changed = true; }
            }
            if (changed && !Object.keys(store).length) delete surround[field];
        }
        return changed;
    }

    /**
     * After maps are deleted: every other map that named one of them past a border, over or under it no longer
     * does (its sidecar file, and the open map in memory), and the 3D-view memory forgets them. Answers the ids
     * of the maps changed.
     */
    unlinkDeletedMaps(deletedIds) {
        const changed = [];
        if (!Array.isArray(deletedIds) || !deletedIds.length) return changed;
        const key = this.map3DViewMemoryKey();
        if (key && typeof localStorage !== 'undefined') {
            const memory = this._map3DViewMemory();
            let forgot = false;
            for (const id of deletedIds) if (String(id) in memory) { delete memory[String(id)]; forgot = true; }
            if (forgot) { try { localStorage.setItem(key, JSON.stringify(memory)); } catch (error) { /* a preference only */ } }
        }
        const tilemap = this.tilemapManager, open = tilemap?.currentMap;
        if (open && !deletedIds.includes(open.id) && open.reactor3d) {
            const wasSaved = typeof tilemap.sidecarState === 'function' && tilemap.sidecarState() === tilemap.savedSidecarState;
            if (ProjectController.unlinkSurroundMaps(open.reactor3d, deletedIds)) {
                changed.push(open.id);
                // Its file gets the same change below: a map with nothing else unsaved stays saved.
                this._openMapUnlinked = wasSaved;
            }
        }
        if (!this.currentProject?.path || typeof require !== 'function') return changed;
        const fs = require('fs'), path = require('path');
        const elevation = this.mapElevation();
        for (const info of this.currentProject.maps || []) {
            if (!info || !info.id || deletedIds.includes(info.id)) continue;
            const file = path.join(this.currentProject.path, 'data', `Map${String(info.id).padStart(3, '0')}.r3d.json`);
            if (!fs.existsSync(file)) continue;
            let sidecar = null;
            try {
                const raw = fs.readFileSync(file);
                sidecar = typeof RRJson !== 'undefined' ? RRJson.parse(raw) : JSON.parse(raw.toString('utf8'));
            } catch (error) { continue; }
            if (!sidecar || typeof sidecar !== 'object' || Array.isArray(sidecar) || !ProjectController.unlinkSurroundMaps(sidecar, deletedIds)) continue;
            const text = elevation?.stringifySidecar ? elevation.stringifySidecar(sidecar) : JSON.stringify(sidecar);
            if (typeof this._writeFileAtomic === 'function') this._writeFileAtomic(fs, file, text, 'utf8'); else fs.writeFileSync(file, text, 'utf8');
            if (!changed.includes(info.id)) changed.push(info.id);
            if (open && info.id === open.id && this._openMapUnlinked) tilemap.savedSidecarState = tilemap.sidecarState();
        }
        this._openMapUnlinked = false;
        // The open map's view stops showing a map that is gone.
        if (open && changed.includes(open.id)) this.refreshMap3DView?.();
        return changed;
    }

    getMapAndDescendantIds(mapId) {
        const maps = this.currentProject?.maps || [];
        const ids = [];
        const visit = (id) => {
            const map = maps[id];
            if (!map || ids.includes(id)) return;
            ids.push(id);
            maps.forEach(child => {
                if (child && child.parentId === id) {
                    visit(child.id);
                }
            });
        };
        visit(mapId);
        return ids;
    }

    recalculateAllMapOrders() {
        const maps = this.currentProject?.maps || [];
        const parentIds = new Set([0]);
        maps.forEach(map => {
            if (map) parentIds.add(map.parentId || 0);
        });
        parentIds.forEach(parentId => this.recalculateMapOrder(parentId));
    }

    async repairInvalidSystemMapReferences(deletedMapIds = [], fallbackMapId = null) {
        const project = this.currentProject;
        const database = this.databaseManager?.data;
        const sourceSystem = database?.system;
        if (!project || !sourceSystem || typeof nw === 'undefined') return false;
        const system = JSON.parse(JSON.stringify(sourceSystem));

        const validMapId = fallbackMapId || this.getFirstPlayableMapId(deletedMapIds);
        if (!validMapId) return false;

        let changed = false;
        const isInvalidMapId = (mapId) => {
            if (!mapId) return false;
            if (deletedMapIds.includes(mapId)) return true;
            return !this.mapFileExists(mapId) || !this.currentProject.maps?.[mapId];
        };

        if (isInvalidMapId(system.startMapId)) {
            system.startMapId = validMapId;
            system.startX = 0;
            system.startY = 0;
            changed = true;
        }

        ['boat', 'ship', 'airship'].forEach(vehicleKey => {
            const vehicle = system[vehicleKey];
            if (vehicle && isInvalidMapId(vehicle.startMapId)) {
                vehicle.startMapId = 0;
                vehicle.startX = 0;
                vehicle.startY = 0;
                changed = true;
            }
        });

        if (changed && this.databaseManager.saveJSON) {
            if (!await this.databaseManager.saveJSON(project.path, 'System.json', system)) {
                throw new Error('System.json could not be saved after repairing deleted map references');
            }
            if (this.currentProject !== project || this.databaseManager.data !== database) throw new Error('Project changed during starting-position repair');
            Object.assign(sourceSystem, system);
            // What was just written is what the Database now holds: nothing of it is unsaved.
            this.databaseManager.captureSavedState?.('system');
            // A change the author did not ask for by name: said in the note over the map.
            this.uiManager.showMapNote?.(this._tt('Updated starting positions to avoid deleted maps'));
        }

        return changed;
    }

    /**
     * A vehicle type that started on a deleted map has no starting position: the next map to take that
     * number does not get the vehicle. Written at once, as the deletion is; a write that fails leaves the
     * change for the next save. Returns how many were cleared.
     */
    async clearVehicleStartsOn(deletedMapIds = []) {
        const manager = this.databaseManager, types = manager?.data?.vehicles;
        const stale = [];
        for (const record of Array.isArray(types) ? types : []) {
            for (const start of record ? ProjectController.vehicleStarts(record) : []) if (deletedMapIds.includes(start.mapId)) stale.push(start.source);
        }
        if (!stale.length) return 0;
        for (const source of stale) source.startMapId = 0;
        manager.mutationGeneration = (manager.mutationGeneration || 0) + 1;
        if (this.currentProject?.path && typeof manager.saveJSON === 'function') {
            try { await manager.saveJSON(this.currentProject.path, 'ReactorVehicles.json', types); } catch (error) { console.error('Could not save the vehicles after deleting a map:', error); }
        }
        return stale.length;
    }

    getFirstPlayableMapId(excludedMapIds = []) {
        const maps = this.currentProject?.maps || [];
        const firstMap = maps.find(map => map && !excludedMapIds.includes(map.id) && this.mapFileExists(map.id));
        return firstMap ? firstMap.id : null;
    }

    mapFileExists(mapId) {
        if (!this.currentProject || typeof nw === 'undefined') return false;
        const fs = require('fs');
        const path = require('path');
        const mapPath = path.join(this.currentProject.path, 'data', `Map${String(mapId).padStart(3, '0')}.json`);
        return fs.existsSync(mapPath);
    }

    /** Tiled exchange is experimental: every one of its messages ends by saying so, and where to send what went wrong. */
    tiledFeedbackNote() {
        return this._tt('Tiled support is experimental, and feedback is welcome: Help › About RPG Reactor lists where to send it.');
    }

    /**
     * Map list › Export to Tiled: write the map as a Tiled JSON map (.tmj) with the four pictures its
     * tiles are drawn from beside it (RRTiledMap, RRTiledAtlas). The open map goes out as it stands,
     * unsaved changes included; any other map from its file.
     */
    async exportMapToTiled(mapId) {
        if (!this.currentProject || !this.tilemapManager || typeof nw === 'undefined') return;
        const title = this._tt('Export to Tiled (experimental)…');
        const mapInfo = this.currentProject.maps?.[mapId];
        if (!mapInfo) return;
        try {
            const fs = require('fs');
            const path = require('path');
            const tilemap = this.tilemapManager;
            let mapData;
            if (tilemap.currentMap?.id === mapId) {
                mapData = JSON.parse(JSON.stringify(tilemap.getPersistedMapData()));
            } else {
                const mapPath = path.join(this.currentProject.path, 'data', `Map${String(mapId).padStart(3, '0')}.json`);
                if (!fs.existsSync(mapPath)) {
                    await RRDialog.alert(this._tt('Map file not found.'), { title: title, kind: 'warning' });
                    return;
                }
                mapData = RRJson.parse(fs.readFileSync(mapPath));
            }
            const tileset = this.databaseManager?.getTileset?.(mapData.tilesetId);
            if (!tileset) {
                await RRDialog.alert(this._tt('The map could not be exported to Tiled.'), { title: title, kind: 'error' });
                return;
            }
            const tileSize = tilemap.TILE_SIZE || 48;
            const safeName = (mapInfo.name || `Map${String(mapId).padStart(3, '0')}`)
                .replace(/[\\/:*?"<>|]/g, '_')
                .trim() || `Map${String(mapId).padStart(3, '0')}`;

            const input = document.createElement('input');
            input.type = 'file';
            input.setAttribute('nwsaveas', `${safeName}.tmj`);
            input.setAttribute('accept', '.tmj');
            input.setAttribute('nwworkingdir', this.currentProject.path);
            input.addEventListener('change', async () => {
                let outputPath = input.value || input.files?.[0]?.path;
                if (!outputPath) return;
                // Always a .tmj: a name ending in .json beside the game's data could replace a map file.
                if (!/\.tmj$/i.test(outputPath)) outputPath = outputPath.replace(/\.json$/i, '') + '.tmj';
                // This listener runs after the function's own try has ended.
                try {
                    await this.writeTiledExport(outputPath, mapData, tileset, { tileSize, mapId, name: mapInfo.name });
                    await RRDialog.alert(
                        `${this._tt('Exported for Tiled. Open the .tmj file in Tiled, and keep saving it as .tmj to bring it back.')}\n\n${outputPath}\n\n${this.tiledFeedbackNote()}`,
                        { title: title });
                } catch (error) {
                    console.error('Error exporting the map to Tiled:', error);
                    RRDialog.alert(`${this._tt('The map could not be exported to Tiled.')}\n\n${error?.message || error}\n\n${this.tiledFeedbackNote()}`, { title: title, kind: 'error' });
                }
            });
            input.click();
        } catch (error) {
            console.error('Error exporting the map to Tiled:', error);
            RRDialog.alert(`${this._tt('The map could not be exported to Tiled.')}\n\n${error?.message || error}`, { title: title, kind: 'error' });
        }
    }

    /**
     * The files of a Tiled export: `<name>.tmj` and, beside it, `<name>-tiles.png`, `-autotiles.png`,
     * `-shadows.png` and `-regions.png`. Returns the paths written. (Apart from the dialog, so it can be driven.)
     */
    async writeTiledExport(outputPath, mapData, tileset, { tileSize, mapId, name } = {}) {
        const fs = require('fs');
        const path = require('path');
        const images = await this.tilemapManager.loadTilesetImagesForPreview(tileset);
        const regionColors = this.getRegionManager?.()?.regionColors || null;
        const atlas = RRTiledAtlas.build({
            tilemap: this.tilemapManager, images, tileSize,
            regionColor: regionColors ? id => regionColors[id] : null
        });
        const base = path.basename(outputPath).replace(/\.(tmj|json)$/i, '');
        const dir = path.dirname(outputPath);
        const names = {};
        const written = [];
        for (const role of ['tiles', 'autotiles', 'shadows', 'regions']) {
            names[role] = `${base}-${role}.png`;
            const file = path.join(dir, names[role]);
            fs.writeFileSync(file, RRTiledAtlas.toPng(atlas[role]));
            written.push(file);
        }
        const tiled = RRTiledMap.toTiled(mapData, { tileSize, images: names, mapId, name });
        fs.writeFileSync(outputPath, JSON.stringify(tiled));
        written.unshift(outputPath);
        return written;
    }

    /**
     * Map list › Import from Tiled: read a .tmj written by Export to Tiled (and edited in Tiled) into
     * the open map, as one edit that Undo takes back. Nothing is written to disk until the map is saved.
     */
    async importMapFromTiled(mapId) {
        if (!this.currentProject || !this.tilemapManager || typeof nw === 'undefined') return;
        if (this.tilemapManager.currentMap?.id !== mapId) return;
        const input = document.createElement('input');
        input.type = 'file';
        input.setAttribute('accept', '.tmj,.json');
        input.setAttribute('nwworkingdir', this.currentProject.path);
        input.addEventListener('change', () => {
            const file = input.value || input.files?.[0]?.path;
            if (file) this.applyTiledImport(mapId, file);
        });
        input.click();
    }

    /** Read `file` into the open map (see importMapFromTiled). Returns whether the map was changed. */
    async applyTiledImport(mapId, file) {
        const title = this._tt('Import from Tiled (experimental)…');
        const tilemap = this.tilemapManager;
        const map = tilemap?.currentMap;
        if (!map || map.id !== mapId) return false;
        let result;
        try {
            const fs = require('fs');
            const zlib = require('zlib');
            const inflate = (bytes, compression) => {
                if (compression === 'zlib') return zlib.inflateSync(bytes);
                if (compression === 'gzip') return zlib.gunzipSync(bytes);
                if (compression === 'zstd' && typeof zlib.zstdDecompressSync === 'function') return zlib.zstdDecompressSync(bytes);
                throw new Error(`Unsupported layer compression: ${compression}`);
            };
            result = RRTiledMap.fromTiled(JSON.parse(fs.readFileSync(file, 'utf8')), { tileSize: tilemap.TILE_SIZE || 48, inflate });
        } catch (error) {
            console.error('Error reading the Tiled map:', error);
            await RRDialog.alert(
                `${this._tt('This file could not be read as a Tiled map exported from RPG Reactor.')}\n\n${error?.message || error}\n\n${this.tiledFeedbackNote()}`,
                { title: title, kind: 'error' });
            return false;
        }
        if (result.width !== map.width || result.height !== map.height) {
            await RRDialog.alert(
                `${this._tt('The Tiled map and this map are not the same size. Resize this map first.')}\n\n${result.width} x ${result.height} / ${map.width} x ${map.height}`,
                { title: title, kind: 'warning' });
            return false;
        }
        // The map may have been left while a question was up.
        if (this.tilemapManager !== tilemap || tilemap.currentMap !== map) return false;

        const editor = this.mapEditor;
        if (editor?.saveState) editor.saveState();
        map.data = result.data;
        if (result.flips) map.rrTileFlips = result.flips; else delete map.rrTileFlips;
        tilemap.renderMap({ preserveScroll: true });
        const regions = this.getRegionManager?.();
        if (regions?.enabled) regions.renderRegions();
        editor?.notifyMapEdited?.();

        const lines = [this._tt('Imported from Tiled. Undo brings the map back as it was.')];
        const ignored = result.warnings.filter(w => w.code === 'layer-ignored' || w.code === 'layer-duplicate').map(w => w.name || w.type);
        if (result.counts.foreignTiles + result.counts.misplacedTiles > 0) {
            lines.push(`${this._tt('Tiles from other tilesets were left out:')} ${result.counts.foreignTiles + result.counts.misplacedTiles}`);
        }
        if (ignored.length) lines.push(`${this._tt('Layers that were not read:')} ${ignored.join(', ')}`);
        const missing = result.warnings.filter(w => w.code === 'layer-missing').map(w => w.name);
        if (missing.length) lines.push(`${this._tt('Layers missing from the file, now empty:')} ${missing.join(', ')}`);
        if (result.counts.autotileFlips) lines.push(`${this._tt('Flips on autotiles were ignored:')} ${result.counts.autotileFlips}`);
        lines.push(this.tiledFeedbackNote());
        await RRDialog.alert(lines.join('\n\n'), { title: title, kind: lines.length > 2 ? 'warning' : undefined });
        return true;
    }

    async saveMapAsImage(mapId) {
        if (!this.currentProject || !this.tilemapManager || typeof nw === 'undefined') return;

        const mapInfo = this.currentProject.maps?.[mapId];
        if (!mapInfo) return;

        try {
            const fs = require('fs');
            const path = require('path');

            // The picture is drawn from the map's file, so the open map's unsaved changes have to be
            // saved to be in it. That is the author's to say: asked first, and Cancel makes no picture.
            const tilemap = this.tilemapManager;
            if (tilemap.currentMap?.id === mapId
                && (tilemap.savedMapState == null || typeof tilemap.isMapDirty !== 'function' || tilemap.isMapDirty())) {
                const save = await RRDialog.confirm(
                    `${this._tt('This map has unsaved changes. The picture is made from the saved map.')}\n\n${this._tt('Save the map and make the picture?')}`,
                    { title: this._t('mapCtx.saveImage'), ok: this._tt('Save'), cancel: this._tt('Cancel') });
                if (!save) return;
                // The map may have been left or the project closed while the question was up.
                if (this.tilemapManager !== tilemap || tilemap.currentMap?.id !== mapId || !this.currentProject) return;
                if (tilemap.saveMap() !== true) {
                    await this._alertSaveProblem('The current map could not be saved.');
                    return;
                }
            }

            const mapPath = path.join(this.currentProject.path, 'data', `Map${String(mapId).padStart(3, '0')}.json`);
            if (!fs.existsSync(mapPath)) {
                await RRDialog.alert(this._tt('Map file not found.'), { title: this._t('mapCtx.saveImage'), kind: 'warning' });
                return;
            }

            const mapData = RRJson.parse(fs.readFileSync(mapPath));
            const tileSize = this.tilemapManager?.TILE_SIZE || 48;
            const pixelWidth = (mapData.width || 0) * tileSize;
            const pixelHeight = (mapData.height || 0) * tileSize;
            const maxCanvasSide = globalThis.RR_LIMITS?.MAP_CANVAS_SIDE || 8192;
            const maxCanvasPixels = globalThis.RR_LIMITS?.MAP_CANVAS_PIXELS || 32 * 1024 * 1024;
            if (!pixelWidth || !pixelHeight || pixelWidth > maxCanvasSide || pixelHeight > maxCanvasSide ||
                pixelWidth * pixelHeight > maxCanvasPixels) {
                await RRDialog.alert(`${this._tt('Map image is too large to export')} (${pixelWidth}x${pixelHeight}).`, { title: this._t('mapCtx.saveImage'), kind: 'warning' });
                return;
            }

            const safeName = (mapInfo.name || `Map${String(mapId).padStart(3, '0')}`)
                .replace(/[\\/:*?"<>|]/g, '_')
                .trim() || `Map${String(mapId).padStart(3, '0')}`;

            const input = document.createElement('input');
            input.type = 'file';
            input.setAttribute('nwsaveas', `${safeName}.png`);
            input.setAttribute('accept', '.png');
            input.setAttribute('nwworkingdir', this.currentProject.path);

            input.addEventListener('change', async () => {
                let outputPath = input.value || input.files?.[0]?.path;
                if (!outputPath) return;
                if (!outputPath.toLowerCase().endsWith('.png')) {
                    outputPath += '.png';
                }

                const canvas = document.createElement('canvas');
                const success = await this.tilemapManager.renderMapToCanvas(mapId, canvas, {
                    includeEvents: false,
                    includeShadows: true,
                    includeParallax: true,
                    // The picture is what the author sees: the map's image layers are part of it.
                    includeImageLayers: true
                });

                if (!success) {
                    RRDialog.alert(this._tt('Failed to render map image.'), { title: this._t('mapCtx.saveImage'), kind: 'error' });
                    return;
                }

                // This listener runs after the function's own try has ended.
                try {
                    const pngData = canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
                    fs.writeFileSync(outputPath, Buffer.from(pngData, 'base64'));
                } catch (error) {
                    console.error('Error saving map image:', error);
                    RRDialog.alert(this._tt('Failed to save map image. Check console for details.'), { title: this._t('mapCtx.saveImage'), kind: 'error' });
                    return;
                }
            });

            input.click();
        } catch (error) {
            console.error('Error saving map image:', error);
            RRDialog.alert(this._tt('Failed to save map image. Check console for details.'), { title: this._t('mapCtx.saveImage'), kind: 'error' });
        }
    }
}
