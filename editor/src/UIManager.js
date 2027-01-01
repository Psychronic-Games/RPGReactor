// RPG Reactor - UI Manager
// Handles UI initialization, menus, keyboard shortcuts, and UI state management

class UIManager {
    constructor(callbacks) {
        // Callbacks to main app
        this.callbacks = callbacks;
        this.projectLoaded = false;
    }

    setupEventHandlers() {
        // Welcome screen buttons
        const welcomeButtons = document.querySelectorAll('.welcome-button');
        welcomeButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                const action = e.currentTarget.getAttribute('data-action');
                if (action === 'new-project') {
                    this.callbacks.newProject();
                } else if (action === 'open-project') {
                    this.callbacks.openProject();
                }
            });
        });

        // Toolbar buttons
        const toolButtons = document.querySelectorAll('.tool-button');
        toolButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                const action = e.currentTarget.getAttribute('data-action');
                const tool = e.currentTarget.getAttribute('data-tool');
                const layer = e.currentTarget.getAttribute('data-layer');

                if (action) {
                    this.handleToolbarAction(action);
                } else if (tool) {
                    this.setDrawTool(tool);
                } else if (layer !== null) {
                    this.setLayerMode(layer);
                }
            });
        });

        // Map trees own their selection. ProjectController highlights only
        // after a successful load; dialog trees must not change the sidebar.

        // HTML Menu Bar. A heading opens on click, or on Enter/Space/Down once
        // it has keyboard focus; Left/Right walk the headings (carrying an open
        // menu along), Escape closes, and F10 puts focus on the first heading.
        const menuItems = Array.from(document.querySelectorAll('.html-menu-item'));
        const keys = window.RRKeyboardNavigation;
        const submenuOf = item => document.getElementById(`submenu-${item.getAttribute('data-menu')}`);
        const isOpen = item => { const sub = submenuOf(item); return !!sub && sub.style.display !== 'none'; };
        const closeAllMenus = () => {
            document.querySelectorAll('.html-submenu').forEach(sub => {
                sub._rrMenuKeys?.dispose();
                sub.style.display = 'none';
            });
            menuItems.forEach(item => item.classList.remove('is-open'));
            document.querySelectorAll('.html-menu-option[data-flyout].is-open').forEach(row => row.classList.remove('is-open'));
        };
        // A row with a list of its own (File › Recent Projects): shown beside the row, under the pointer, on a click
        // or with Right. Returns what RRKeyboardNavigation needs to give the list the keys.
        const closeFlyout = row => {
            const fly = document.getElementById(`submenu-${row.dataset.flyout}`);
            if (fly) fly.style.display = 'none';
            row.classList.remove('is-open');
        };
        const openFlyout = row => {
            const fly = row?.dataset?.flyout ? document.getElementById(`submenu-${row.dataset.flyout}`) : null;
            if (!fly) return null;
            if (!row.classList.contains('is-open')) {
                if (row.dataset.flyout === 'recent-projects') this.renderRecentProjects(fly);
                fly.style.display = 'block';
                row.classList.add('is-open');
                const heading = row.closest('.html-menu-item').getBoundingClientRect(), at = row.getBoundingClientRect();
                fly.style.left = `${at.right - heading.left}px`;
                fly.style.top = `${at.top - heading.top}px`;
            }
            return { element: fly, items: () => fly.querySelectorAll('.html-menu-option'), close: () => closeFlyout(row) };
        };
        document.querySelectorAll('.html-submenu').forEach(sub => sub.addEventListener('mouseover', e => {
            if (sub.classList.contains('html-menu-flyout')) return;
            const over = e.target.closest('.html-menu-option');
            if (!over) return;
            sub.querySelectorAll('.html-menu-option[data-flyout].is-open').forEach(row => { if (row !== over) closeFlyout(row); });
            if (over.dataset.flyout) openFlyout(over);
        }));
        const stepHeading = (item, direction, reopen) => {
            const index = menuItems.indexOf(item);
            const next = menuItems[(index + direction + menuItems.length) % menuItems.length];
            if (!next) return;
            closeAllMenus();
            next.focus({ preventScroll: true });
            if (reopen) openMenu(next, { viaKeyboard: true });
        };
        const openMenu = (item, { viaKeyboard = false, fromEnd = false } = {}) => {
            const submenu = submenuOf(item);
            if (!submenu) return;
            closeAllMenus();
            submenu.style.display = 'block';
            item.classList.add('is-open');
            const controller = keys?.menu(submenu, {
                items: () => submenu.querySelectorAll('.html-menu-option'),
                isDisabled: row => row.classList.contains('disabled') || row.getAttribute('aria-disabled') === 'true',
                close: () => { submenu.style.display = 'none'; item.classList.remove('is-open'); },
                opener: item,
                focus: false,
                submenu: openFlyout,
                onLeft: () => stepHeading(item, -1, true),
                onRight: () => stepHeading(item, 1, true)
            });
            if (controller && viaKeyboard) controller.move(fromEnd ? Infinity : 1);
        };
        menuItems.forEach(item => {
            item.tabIndex = 0;
            item.setAttribute('role', 'menuitem');
            item.setAttribute('aria-haspopup', 'true');
            item.addEventListener('click', (e) => {
                if (e.target.closest('.html-submenu')) return;
                if (isOpen(item)) closeAllMenus();
                else openMenu(item);
            });
            item.addEventListener('keydown', (e) => {
                if (e.target !== item) return;
                switch (e.key) {
                    case 'Enter':
                    case ' ':
                    case 'ArrowDown':
                        e.preventDefault();
                        openMenu(item, { viaKeyboard: true });
                        break;
                    case 'ArrowUp':
                        e.preventDefault();
                        openMenu(item, { viaKeyboard: true, fromEnd: true });
                        break;
                    case 'ArrowLeft':
                        e.preventDefault();
                        stepHeading(item, -1, isOpen(item));
                        break;
                    case 'ArrowRight':
                        e.preventDefault();
                        stepHeading(item, 1, isOpen(item));
                        break;
                    case 'Escape':
                        if (isOpen(item)) { e.preventDefault(); closeAllMenus(); }
                        break;
                    default:
                }
            });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'F10' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (!menuItems.length || !menuItems[0].getClientRects().length) return;
            e.preventDefault();
            menuItems[0].focus({ preventScroll: true });
        });

        // Close submenus when clicking outside the menu bar
        // Uses pointerdown + capture to fire before anything can swallow the event
        document.addEventListener('pointerdown', (e) => {
            if (!e.target.closest('#html-menu-bar')) closeAllMenus();
        }, true);

        // HTML Menu Bar - Handle menu option clicks
        document.addEventListener('click', (e) => {
            const option = e.target.closest('.html-menu-option');
            if (option) {
                if (option.dataset.flyout) { openFlyout(option); return; }
                if (option.getAttribute('aria-disabled') === 'true') return;
                const action = option.getAttribute('data-action');
                const db = option.getAttribute('data-db');
                const recent = option.getAttribute('data-recent-project');

                closeAllMenus();

                if (recent) {
                    this.callbacks.openRecentProject?.(recent);
                } else if (action) {
                    this.handleHtmlMenuAction(action);
                } else if (db) {
                    this.callbacks.openDatabase(db);
                }
            }
        });

        document.addEventListener('click', (e) => {
            const link = e.target.closest('a.external-link');
            if (!link) return;
            const href = link.getAttribute('href');
            if (!href) return;
            if (typeof nw !== 'undefined' && nw.Shell?.openExternal) {
                e.preventDefault();
                nw.Shell.openExternal(href);
            }
        });
    }

    /** File › Recent Projects: the projects opened last, less the one open now, then a row that empties the list. */
    renderRecentProjects(menu) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const projects = window.RRRecentProjects?.list(this.callbacks.currentProjectPath?.() || '') || [];
        menu.replaceChildren();
        const addRow = (...parts) => {
            const row = document.createElement('div');
            row.className = 'html-menu-option';
            row.style.cssText = 'padding: 8px 16px; cursor: pointer;';
            row.append(...parts);
            menu.appendChild(row);
            return row;
        };
        if (!projects.length) {
            const row = addRow(tt('No Recent Projects'));
            row.classList.add('disabled');
            row.setAttribute('aria-disabled', 'true');
            return;
        }
        for (const { path, name } of projects) {
            const title = document.createElement('div'), folder = document.createElement('div');
            title.className = 'rr-recent-name';
            title.textContent = name || path.split(/[\\/]/).filter(Boolean).pop() || path;
            folder.className = 'rr-recent-path';
            folder.textContent = path;
            const row = addRow(title, folder);
            row.title = path;
            row.setAttribute('data-recent-project', path);
            row.setAttribute('data-rr-i18n-skip', '');
        }
        const line = document.createElement('div');
        line.style.cssText = 'height: 1px; background: var(--color-border); margin: 4px 0;';
        menu.appendChild(line);
        addRow(tt('Clear Recent Projects')).setAttribute('data-action', 'clear-recent-projects');
    }

    handleHtmlMenuAction(action) {
        // An entry an editor plugin added under Plugins (EditorPlugins.js).
        if (typeof action === 'string' && action.startsWith('editor-plugin:')) { window.RREditorPlugins?.runMenuAction?.(action); return; }
        if (window.reactor?.refuseInWorkshop?.(action)) return;
        switch(action) {
            case 'new-project':
                this.callbacks.newProject();
                break;
            case 'open-project':
                this.callbacks.openProject();
                break;
            case 'clear-recent-projects':
                window.RRRecentProjects?.clear();
                break;
            case 'import-project':
                if (this.callbacks.importProject) this.callbacks.importProject();
                break;
            case 'import-report': {
                const project = window.reactor?.projectController?.currentProject;
                if (project?.path && window.RRLegacyReportDialog) window.RRLegacyReportDialog.show(project.path);
                else if (!project?.path && typeof RRDialog !== 'undefined' && window.I18n) RRDialog.alert(window.I18n.t('alert.loadProjectFirst'), { title: window.I18n.t('menu.importReport') });
                break;
            }
            case 'save-project':
                this.callbacks.saveProject();
                break;
            // Edit: the toolbar's own Undo, Redo and Search buttons, so the menu does exactly what they do (and
            // nothing while Undo or Redo has nothing to take back).
            case 'edit-undo':
            case 'edit-redo': {
                const button = document.getElementById(action === 'edit-undo' ? 'undo-btn' : 'redo-btn');
                if (button && !button.disabled) button.click();
                break;
            }
            case 'edit-search':
                document.getElementById('global-search-btn')?.click();
                break;
            case 'save-project-as':
                if (this.callbacks.saveProjectAs) this.callbacks.saveProjectAs();
                break;
            case 'playtest':
                this.callbacks.playtest();
                break;
            case 'close-project':
                this.callbacks.closeProject();
                break;
            case 'exit':
                if (this.callbacks.exit) this.callbacks.exit();
                break;
            case 'options':
                if (this.callbacks.showOptions) {
                    this.callbacks.showOptions();
                }
                break;
            case 'forge-launcher':
                if (this.callbacks.showForgeLauncher) {
                    this.callbacks.showForgeLauncher();
                }
                break;
            // The map tools open from the menu exactly as from the toolbar.
            case 'build-group':
            case 'terrain-tool':
            case 'foliage-tool':
            case 'models-tool':
            case 'build-tool':
            case 'lighting-tool':
            case 'media-surfaces':
                this.handleToolbarAction(action);
                break;
            case 'particles-tool':
                this.handleToolbarAction(action);
                break;
            case 'image-layers':
                this.handleToolbarAction(action);
                break;
            case 'battle-setup':
                this.handleToolbarAction(action);
                break;
            case 'manage-plugins':
                if (this.callbacks.showPluginManager) {
                    this.callbacks.showPluginManager();
                }
                break;
            case 'audio-player':
                this.callbacks.showAudioPlayer();
                break;
            case 'resource-manager':
                if (this.callbacks.showResourceManager) {
                    this.callbacks.showResourceManager();
                }
                break;
            case 'toggle-event-mode':
                if (this.callbacks.toggleEventMode) {
                    this.callbacks.toggleEventMode();
                }
                break;
            case 'devtools':
                if (typeof nw !== 'undefined') {
                    const win = nw.Window.get();
                    if (typeof win.isDevToolsOpen === 'function' && win.isDevToolsOpen()) {
                        win.closeDevTools();
                    } else {
                        win.showDevTools();
                    }
                }
                break;
            case 'about':
                this.callbacks.showAbout();
                break;
            case 'install-runtime':
                if (this.callbacks.installRuntime) {
                    this.callbacks.installRuntime();
                }
                break;
            case 'build-deployment':
                if (this.callbacks.openBuildManager) {
                    this.callbacks.openBuildManager();
                }
                break;
            case 'dist-editor':
                if (this.callbacks.openDistEditor) {
                    this.callbacks.openDistEditor();
                }
                break;
        }
    }

    setupNativeMenu() {
        // Native menus are broken on Linux - using HTML menu bar instead
        return;

        /* DISABLED - Native menu doesn't work on Linux
        if (typeof nw === 'undefined') return;

        const menubar = new nw.Menu({ type: 'menubar' });

        // File menu
        const fileMenu = new nw.Menu();
        fileMenu.append(new nw.MenuItem({
            label: 'New Project',
            click: () => this.callbacks.newProject()
        }));
        fileMenu.append(new nw.MenuItem({
            label: 'Open Project',
            click: () => this.callbacks.openProject()
        }));
        fileMenu.append(new nw.MenuItem({ type: 'separator' }));
        fileMenu.append(new nw.MenuItem({
            label: 'Close Project',
            click: () => this.callbacks.closeProject()
        }));
        fileMenu.append(new nw.MenuItem({ type: 'separator' }));
        fileMenu.append(new nw.MenuItem({
            label: 'Exit',
            click: () => this.callbacks.exit()
        }));

        menubar.append(new nw.MenuItem({
            label: 'File',
            submenu: fileMenu
        }));

        // Edit menu (only shown when project loaded)
        const editMenu = new nw.Menu();
        editMenu.append(new nw.MenuItem({
            label: 'Undo',
            click: () => console.log('Undo')
        }));
        editMenu.append(new nw.MenuItem({
            label: 'Redo',
            click: () => console.log('Redo')
        }));

        menubar.append(new nw.MenuItem({
            label: 'Edit',
            submenu: editMenu
        }));

        // Database menu
        const databaseMenu = new nw.Menu();
        databaseMenu.append(new nw.MenuItem({
            label: 'Actors',
            click: () => this.callbacks.openDatabase('actors')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Classes',
            click: () => this.callbacks.openDatabase('classes')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Skills',
            click: () => this.callbacks.openDatabase('skills')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Items',
            click: () => this.callbacks.openDatabase('items')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Weapons',
            click: () => this.callbacks.openDatabase('weapons')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Armors',
            click: () => this.callbacks.openDatabase('armors')
        }));
        databaseMenu.append(new nw.MenuItem({ type: 'separator' }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Enemies',
            click: () => this.callbacks.openDatabase('enemies')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Troops',
            click: () => this.callbacks.openDatabase('troops')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'States',
            click: () => this.callbacks.openDatabase('states')
        }));
        databaseMenu.append(new nw.MenuItem({ type: 'separator' }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Animations',
            click: () => this.callbacks.openDatabase('animations')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Tilesets',
            click: () => this.callbacks.openDatabase('tilesets')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: '3D Models',
            click: () => this.callbacks.openDatabase('reactor3d')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Vehicles',
            click: () => this.callbacks.openDatabase('vehicles')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Common Events',
            click: () => this.callbacks.openDatabase('commonEvents')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Switches & Variables',
            click: () => this.callbacks.openDatabase('switchVariableNames')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'User Interfaces',
            click: () => this.callbacks.openDatabase('userInterfaces')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Action Sequences',
            click: () => this.callbacks.openDatabase('actionSequences')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Quests',
            click: () => this.callbacks.openDatabase('quests')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Music Sequences',
            click: () => this.callbacks.openDatabase('musicSequences')
        }));
        databaseMenu.append(new nw.MenuItem({ type: 'separator' }));
        databaseMenu.append(new nw.MenuItem({
            label: 'System 1',
            click: () => this.callbacks.openDatabase('system1')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'System 2',
            click: () => this.callbacks.openDatabase('system2')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Types',
            click: () => this.callbacks.openDatabase('types')
        }));
        databaseMenu.append(new nw.MenuItem({
            label: 'Terms',
            click: () => this.callbacks.openDatabase('terms')
        }));

        menubar.append(new nw.MenuItem({
            label: 'Database',
            submenu: databaseMenu
        }));

        // Tools menu
        const toolsMenu = new nw.Menu();
        toolsMenu.append(new nw.MenuItem({
            label: 'Resource Manager',
            click: () => this.callbacks.showResourceManager()
        }));
        toolsMenu.append(new nw.MenuItem({
            label: '♪ Audio Player',
            click: () => this.callbacks.showAudioPlayer()
        }));

        menubar.append(new nw.MenuItem({
            label: 'Tools',
            submenu: toolsMenu
        }));

        // Help menu
        const helpMenu = new nw.Menu();
        helpMenu.append(new nw.MenuItem({
            label: 'Developer Tools',
            click: () => {
                const win = nw.Window.get();
                if (win.isDevToolsOpen()) {
                    win.closeDevTools();
                } else {
                    win.showDevTools();
                }
            }
        }));
        helpMenu.append(new nw.MenuItem({ type: 'separator' }));
        helpMenu.append(new nw.MenuItem({
            label: 'RPG Catalyst Forums',
            click: () => nw.Shell.openExternal('https://rpgcatalyst.com')
        }));
        helpMenu.append(new nw.MenuItem({ type: 'separator' }));
        helpMenu.append(new nw.MenuItem({
            label: 'About RPG Reactor',
            click: () => this.callbacks.showAbout()
        }));

        menubar.append(new nw.MenuItem({
            label: 'Help',
            submenu: helpMenu
        }));

        // DEBUG MENU - Simple test menu
        const debugMenu = new nw.Menu();
        debugMenu.append(new nw.MenuItem({
            label: 'Test Alert',
            click: function() {
                alert('Debug menu item clicked!');
            }
        }));
        debugMenu.append(new nw.MenuItem({
            label: 'Test Console Log',
            click: function() {
                console.log('!!!!! DEBUG MENU CONSOLE LOG !!!!!');
            }
        }));
        debugMenu.append(new nw.MenuItem({
            label: 'Test Both',
            click: function() {
                console.log('!!!!! DEBUG BOTH TEST !!!!!');
                alert('Both console and alert!');
            }
        }));

        menubar.append(new nw.MenuItem({
            label: 'DEBUG',
            submenu: debugMenu
        }));

        nw.Window.get().menu = menubar;
        console.log('Menu setup complete - DEBUG menu should be visible');
        */
    }

    setupKeyboardShortcuts() {
        // Only the F5/F11/F12 branches below need NW.js. Returning early on
        // its absence also removed Ctrl+S, Ctrl+Z/Y, Ctrl+C/X/V and Delete,
        // which left the web editor with no keyboard shortcuts at all.
        const hasNw = typeof nw !== 'undefined';

        // Keyboard shortcuts
        window.addEventListener('keydown', (e) => {
            // F5 - Reload the editor without Chromium's cached application state.
            if ((e.keyCode === 116 || e.key === 'F5') &&
                !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) this.confirmApplicationReload();
                return false;
            }

            // F11 - Toggle native NW.js fullscreen mode.
            if ((e.keyCode === 122 || e.key === 'F11') &&
                !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                if (!hasNw) return false;
                if (!e.repeat) nw.Window.get().toggleFullscreen();
                return false;
            }

            // F12 - Toggle developer tools
            if (e.keyCode === 123 || e.key === 'F12') { // 123 is keyCode for F12
                e.preventDefault();
                e.stopPropagation();
                if (!hasNw) return false;
                const win = nw.Window.get();
                try {
                    if (typeof win.isDevToolsOpen === 'function' && win.isDevToolsOpen()) {
                        win.closeDevTools();
                    } else {
                        win.showDevTools();
                    }
                } catch (err) {
                    // Fallback: just toggle dev tools
                    win.showDevTools();
                }
                return false;
            }

            const shortcut = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
                ? {
                    n: this.callbacks.newProject,
                    o: this.callbacks.openProject,
                    s: this.callbacks.saveProject,
                    r: this.callbacks.playtest
                }[e.key.toLowerCase()]
                : null;
            if (shortcut) {
                e.preventDefault();
                e.stopPropagation();
                // New, Open and Playtest would act on the project behind a dialog (an event being
                // edited, an import running); Save stays available everywhere.
                const editorOpen = document.getElementById('event-editor-modal')?.getClientRects?.().length > 0;
                const behindDialog = e.key.toLowerCase() !== 's' && (editorOpen || this.isEditorModalOpenForGlobalShortcuts());
                if (!e.repeat && !behindDialog) shortcut();
                return;
            }

            // Database and modal editors own their shortcuts. Do not let map/event
            // shortcuts bleed into them from this global capture handler.
            if (this.isEditorModalOpenForGlobalShortcuts()) {
                return;
            }

            const activeElement = document.activeElement;
            // Only treat real text-entry controls as typing; sliders and checkboxes never swallow Delete/Ctrl+D!
            // A focused dropdown keeps its keys: Delete there never takes the selected object.
            const isTextInput = UIManager.isTextEntry
                ? UIManager.isTextEntry(activeElement) || activeElement?.tagName === 'SELECT'
                : !!(activeElement && (
                    activeElement.tagName === 'TEXTAREA' ||
                    activeElement.tagName === 'SELECT' ||
                    activeElement.isContentEditable ||
                    (activeElement.tagName === 'INPUT' && !/^(range|checkbox|radio|button|color)$/i.test(activeElement.type || ''))
                ));
            const arrowDelta = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
                ? {
                    ArrowLeft: [-1, 0],
                    ArrowRight: [1, 0],
                    ArrowUp: [0, -1],
                    ArrowDown: [0, 1]
                }[e.key]
                : null;
            // Sidebar lists own navigation even while Events is the active tool.
            // This listener runs before the list's own keyboard handler.
            if ((arrowDelta || e.key === 'Enter') && e.target?.closest?.('#maps-list, #quick-access-list, #events-list')) return;
            const eventEditorOpen = this.eventEditorHasKeys();
            const commandModifier = e.ctrlKey || e.metaKey;
            const propsManager = window.reactor?.projectController?.modelPropsManager || window.reactor?.modelPropsManager;
            const lightsManager = window.reactor?.projectController?.lightingManager || window.reactor?.lightingManager;
            const particlesManager = window.reactor?.particlesManager;
            const objectTool = lightsManager?.active ? lightsManager : particlesManager?.active ? particlesManager : (propsManager?.active ? propsManager : null);
            // Copy, paste and duplicate of models, lights and built pieces, when one of those tools holds the map.
            if (commandModifier && !e.altKey && !e.shiftKey && ['c', 'v', 'd'].includes(e.key.toLowerCase()) && !isTextInput && !eventEditorOpen) {
                const key = e.key.toLowerCase();
                if (key === 'd' && lightsManager?.active && lightsManager.selectedId && typeof lightsManager.duplicateSelected === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.repeat) lightsManager.duplicateSelected();
                    return;
                }
                const map3d = window.reactor?.mapEditor3D;
                // Building in any slot keeps the keys (only Select copies pieces): a piece in hand never copies or pastes the whole map.
                const worldTool = window.reactor?.modelPropsManager?.active || window.reactor?.pieceBuilderManager?.active || window.reactor?.buildHotbar?.visible;
                if (worldTool && map3d?.handleClipboardKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.repeat) map3d.handleClipboardKey(key);
                    return;
                }
            }
            // Building in the world (the Build bar up, or its pieces tool) owns Delete too: a selected
            // piece or moved building goes, and the key never reaches the map list behind it.
            const piecesManager = window.reactor?.projectController?.pieceBuilderManager || window.reactor?.pieceBuilderManager;
            const building = !!(piecesManager?.active || window.reactor?.buildHotbar?.visible || window.reactor?.terrainManager?.active);
            if ((e.key === 'Delete' || e.key === 'Backspace') && !isTextInput && !eventEditorOpen && !objectTool && building
                && !e.target?.closest?.('#maps-list, #quick-access-list')) {
                e.preventDefault();
                e.stopPropagation();
                if (piecesManager?.active && piecesManager.mode === 'select' && piecesManager.selectionIds?.().length) piecesManager.removeSelection();
                else if (piecesManager?.active && piecesManager.mode === 'move' && piecesManager.selectedGroup) piecesManager.removeSelectedGroup();
                return;
            }
            if ((e.key === 'Delete' || e.key === 'Backspace') && !isTextInput && !eventEditorOpen
                && objectTool) {
                // Claim the key before map shortcuts, including repeats after
                // the object has gone. Object deletion remains undoable.
                e.preventDefault();
                e.stopPropagation();
                if (objectTool.selectedId) {
                    if (objectTool === lightsManager || objectTool === particlesManager) objectTool.removeSelected();
                    else propsManager.remove(propsManager.selectedId);
                }
                return;
            }
            if (arrowDelta && !isTextInput && !eventEditorOpen && this.callbacks.getEventManager) {
                const eventManager = this.callbacks.getEventManager();
                if (eventManager?.eventMode) {
                    eventManager.moveEventSelection(...arrowDelta);
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }

            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey &&
                !isTextInput && !eventEditorOpen && this.callbacks.getEventManager) {
                const eventManager = this.callbacks.getEventManager();
                if (eventManager?.eventMode && eventManager.activateEventSelection()) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
            }

            if (commandModifier && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' &&
                !isTextInput && !eventEditorOpen && this.callbacks.getEventManager) {
                const eventManager = this.callbacks.getEventManager();
                if (eventManager?.eventMode) {
                    e.preventDefault();
                    e.stopPropagation();
                    eventManager.showFindDialog();
                    return;
                }
            }

            if (!isTextInput && !eventEditorOpen && !objectTool && !building && this.handleMapShortcut(e)) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            // Ctrl/Cmd+Z - Undo (only when not in a text input)
            if (commandModifier && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                const isTextInput = UIManager.isTextEntry(document.activeElement);

                // The event editor works on the event it opened with: an undo behind it would swap the
                // map's events for copies and its OK would then land on a detached one.
                if (!isTextInput && !eventEditorOpen) {
                    e.preventDefault();

                    // Building (the Build bar up): its own history, pieces, lights and screens.
                    const build = this.callbacks.getBuildHistory?.();
                    if (build) { build.undo(); return; }

                    // Event mode steps the events' history only (the toolbar's Undo shows that one);
                    // falling through undid a tile stroke nobody could see from there.
                    if (this.callbacks.getEventManager) {
                        const eventManager = this.callbacks.getEventManager();
                        if (eventManager && eventManager.eventMode) {
                            if (eventManager.canUndo()) eventManager.undo();
                            return;
                        }
                    }

                    // Otherwise use map editor undo
                    if (this.callbacks.getMapEditor) {
                        const mapEditor = this.callbacks.getMapEditor();
                        if (mapEditor && mapEditor.canUndo()) {
                            mapEditor.undo();
                        }
                    }
                }
            }

            // Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z - Redo (only when not in a text input)
            if ((commandModifier && !e.shiftKey && e.key.toLowerCase() === 'y') ||
                (commandModifier && e.shiftKey && e.key.toLowerCase() === 'z')) {
                const isTextInput = UIManager.isTextEntry(document.activeElement);

                if (!isTextInput && !eventEditorOpen) {
                    e.preventDefault();

                    const build = this.callbacks.getBuildHistory?.();
                    if (build) { build.redo(); return; }

                    if (this.callbacks.getEventManager) {
                        const eventManager = this.callbacks.getEventManager();
                        if (eventManager && eventManager.eventMode) {
                            if (eventManager.canRedo()) eventManager.redo();
                            return;
                        }
                    }

                    // Otherwise use map editor redo
                    if (this.callbacks.getMapEditor) {
                        const mapEditor = this.callbacks.getMapEditor();
                        if (mapEditor && mapEditor.canRedo()) {
                            mapEditor.redo();
                        }
                    }
                }
            }

            // Ctrl/Cmd+C - Copy event (only in event mode). With the event
            // editor open the key belongs to its command list.
            if (commandModifier && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c' && !eventEditorOpen) {
                const activeElement = document.activeElement;
                const isTextInput = activeElement && (
                    activeElement.tagName === 'INPUT' ||
                    activeElement.tagName === 'TEXTAREA' ||
                    activeElement.isContentEditable
                );

                if (!isTextInput) {
                    // An area picked on the map (right-drag) is what Ctrl+C copies, ahead of the map itself.
                    const tiles = this.tileClipboardEditor(e);
                    if (tiles && tiles.copyPickedArea(false)) {
                        e.preventDefault();
                        this._clipboardKind = 'tiles';
                        return;
                    }
                    const eventManager = this.callbacks.getEventManager ? this.callbacks.getEventManager() : null;
                    const selectedMap = document.querySelector('#maps-list .tree-item.selected[data-map-id]');
                    if ((!eventManager || !eventManager.eventMode) && selectedMap && window.reactor?.projectController?.copyMap) {
                        e.preventDefault();
                        this._clipboardKind = 'map';
                        window.reactor.projectController.copyMap(parseInt(selectedMap.getAttribute('data-map-id')));
                        return;
                    }
                }

                if (!isTextInput && this.callbacks.getEventManager) {
                    const eventManager = this.callbacks.getEventManager();
                    if (eventManager && eventManager.eventMode && eventManager.selectedEvent) {
                        e.preventDefault();
                        eventManager.copyEvent(eventManager.selectedEvent);
                    }
                }
            }

            // Ctrl/Cmd+X - Cut event (only in event mode)
            if (commandModifier && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'x') {
                const activeElement = document.activeElement;
                const isTextInput = activeElement && (
                    activeElement.tagName === 'INPUT' ||
                    activeElement.tagName === 'TEXTAREA' ||
                    activeElement.isContentEditable
                );

                // The event window has the keys when the person is working in it (don't intercept Ctrl+X)
                const eventEditorOpen = this.eventEditorHasKeys();

                if (!isTextInput && !eventEditorOpen) {
                    // An area picked on the map (right-drag) is cut: copied, and lifted out of the map.
                    const tiles = this.tileClipboardEditor(e);
                    if (tiles && tiles.copyPickedArea(true)) {
                        e.preventDefault();
                        this._clipboardKind = 'tiles';
                        return;
                    }
                    const eventManager = this.callbacks.getEventManager ? this.callbacks.getEventManager() : null;
                    const selectedMap = document.querySelector('#maps-list .tree-item.selected[data-map-id]');
                    if ((!eventManager || !eventManager.eventMode) && selectedMap && window.reactor?.projectController?.copyMap) {
                        e.preventDefault();
                        this._clipboardKind = 'map';
                        window.reactor.projectController.copyMap(parseInt(selectedMap.getAttribute('data-map-id')));
                        return;
                    }
                }

                if (!isTextInput && !eventEditorOpen && this.callbacks.getEventManager) {
                    const eventManager = this.callbacks.getEventManager();
                    if (eventManager && eventManager.eventMode && eventManager.selectedEvent) {
                        e.preventDefault();
                        eventManager.cutEvent(eventManager.selectedEvent);
                    }
                }
            }

            // Ctrl/Cmd+V - Paste event (only in event mode)
            if (commandModifier && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v') {
                const activeElement = document.activeElement;
                const isTextInput = activeElement && (
                    activeElement.tagName === 'INPUT' ||
                    activeElement.tagName === 'TEXTAREA' ||
                    activeElement.isContentEditable
                );

                // The event window has the keys when the person is working in it (don't intercept Ctrl+V)
                const eventEditorOpenForPaste = this.eventEditorHasKeys();

                if (!isTextInput && !eventEditorOpenForPaste && this.callbacks.getEventManager) {
                    const eventManager = this.callbacks.getEventManager();
                    if (eventManager && eventManager.eventMode) {
                        e.preventDefault();
                        // Paste only at an explicit map target. Falling back to
                        // (0, 0) made a lost selection look like a valid paste.
                        const x = Number.isInteger(eventManager.selectedTileX)
                            ? eventManager.selectedTileX
                            : eventManager.selectedEvent?.x;
                        const y = Number.isInteger(eventManager.selectedTileY)
                            ? eventManager.selectedTileY
                            : eventManager.selectedEvent?.y;
                        if (Number.isInteger(x) && Number.isInteger(y)) {
                            eventManager.pasteEvent(x, y);
                        }
                        return;
                    }
                }

                // Tiles copied last come back in hand, to be laid with a click; a map copied last is pasted as a map.
                const tiles = !isTextInput && !eventEditorOpenForPaste && this._clipboardKind === 'tiles' ? this.tileClipboardEditor(e) : null;
                if (tiles && tiles.pasteTileClipboard()) {
                    e.preventDefault();
                    return;
                }

                if (!isTextInput && !eventEditorOpenForPaste && window.reactor?.projectController?.pasteMap) {
                    e.preventDefault();
                    window.reactor.projectController.pasteMap();
                }
            }

            // Delete - Delete event (only in event mode)
            if (e.key === 'Delete') {
                const activeElement = document.activeElement;
                const isTextInput = activeElement && (
                    activeElement.tagName === 'INPUT' ||
                    activeElement.tagName === 'TEXTAREA' ||
                    activeElement.tagName === 'SELECT' ||
                    activeElement.isContentEditable
                );

                // The event window has the keys when the person is working in it (don't intercept Delete)
                const eventEditorOpen = this.eventEditorHasKeys();

                if (!isTextInput && !eventEditorOpen && this.callbacks.getEventManager) {
                    const eventManager = this.callbacks.getEventManager();
                    // A selected event takes the key, whether it was picked on the map in event
                    // mode or in the events column in any mode, unless the map tree itself has
                    // the focus; the map (a confirmed, heavier deletion) only otherwise.
                    const inMapTree = !!(activeElement && activeElement.closest && activeElement.closest('#maps-list, #quick-access-list'));
                    if (eventManager && eventManager.selectedEvent && !inMapTree) {
                        e.preventDefault();
                        eventManager.deleteEvent(eventManager.selectedEvent);
                        return;
                    }

                    // A map goes only when the map list itself has the focus: a Delete meant for
                    // something picked on the map must never reach it.
                    const selectedMap = document.querySelector('#maps-list .tree-item.selected[data-map-id], #quick-access-list .tree-item.selected[data-map-id]');
                    if (inMapTree && selectedMap && window.reactor?.projectController?.deleteMap) {
                        e.preventDefault();
                        window.reactor.projectController.deleteMap(parseInt(selectedMap.getAttribute('data-map-id'), 10));
                    }
                } else if (!isTextInput && !eventEditorOpen) {
                    const inMapTree = !!(activeElement && activeElement.closest && activeElement.closest('#maps-list, #quick-access-list'));
                    const selectedMap = document.querySelector('#maps-list .tree-item.selected[data-map-id], #quick-access-list .tree-item.selected[data-map-id]');
                    if (inMapTree && selectedMap && window.reactor?.projectController?.deleteMap) {
                        e.preventDefault();
                        window.reactor.projectController.deleteMap(parseInt(selectedMap.getAttribute('data-map-id'), 10));
                    }
                }
            }
        }, true); // Use capture phase
    }

    /**
     * Whether the focused element takes typed text, so that Ctrl+Z and Ctrl+Y are its own.
     * A slider, a tick, a radio, a color or a button input has no text to undo: the map's history gets the keys.
     */
    static isTextEntry(element) {
        if (!element) return false;
        if (element.tagName === 'TEXTAREA' || element.isContentEditable) return true;
        return element.tagName === 'INPUT' && !/^(range|checkbox|radio|button|color)$/.test(String(element.type || '').toLowerCase());
    }

    isEditorModalOpenForGlobalShortcuts() {
        if (typeof RRForgeWindow !== 'undefined' && RRForgeWindow.ownsKeys()) return true;
        if (typeof RRPluginManagerWindow !== 'undefined' && RRPluginManagerWindow.ownsKeys()) return true;
        // The Audio Player stays open beside the map: it has the keys only after a click or Tab into it.
        if (typeof RRAudioPlayerWindow !== 'undefined' && RRAudioPlayerWindow.ownsKeys()) return true;
        // The Database beside a live map has the keys only after a click or Tab into it.
        if (typeof RRDatabaseWindow !== 'undefined') {
            if (RRDatabaseWindow.ownsKeys()) return true;
        } else {
            const databaseViewer = document.getElementById('database-viewer');
            if (databaseViewer && databaseViewer.classList.contains('active')) return true;
        }

        const modalIds = [
            'map-properties-modal',
            'image-picker-modal',
            ...(typeof RRAudioPlayerWindow === 'undefined' ? ['audio-player-modal'] : [])
        ];

        if (modalIds.some(id => {
            const modal = document.getElementById(id);
            return modal && modal.style.display && modal.style.display !== 'none';
        })) return true;

        // Any other dialog on screen (Import Project, Unsaved Changes, Options, pickers…): the map
        // behind it takes no keys. The event editor is handled key by key by the caller.
        // A dialog in another window (the Database's, the event editor's) only while that window was the last one worked in.
        const worked = (typeof RRDetachedWindow !== 'undefined' && RRDetachedWindow.lastWorked()?.ownerDocument) || document;
        return Array.from(document.querySelectorAll?.('.rr-modal-overlay, .modal-overlay, .modal, .plugin-manager-child-modal') || [])
            .some(el => !['event-editor-modal', 'forge-workspace', 'plugin-manager-modal', 'audio-player-modal'].includes(el.id) && (!el.ownerDocument || el.ownerDocument === document || el.ownerDocument === worked) && el.getClientRects?.().length > 0);
    }

    /**
     * Ask before reloading the application, through the editor's themed dialog: the question waits
     * its turn behind any other, takes every key while it is up and starts on Cancel. Asked again
     * while it is still unanswered, it is not asked twice. Resolves true when the reload was started.
     */
    async confirmApplicationReload() {
        if (this._reloadQuestion) return false;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        this._reloadQuestion = true;
        let reload = false;
        try {
            reload = await window.RRDialog.confirm(
                `${tt('Reload RPG Reactor and simulate a browser restart?')}\n\n${tt('Any unsaved changes will be lost.')}`,
                { title: tt('Reload Application?'), ok: tt('Reload'), danger: true }
            );
        } finally {
            this._reloadQuestion = false;
        }
        if (!reload) return false;
        this.reloadApplicationIgnoringCache();
        return true;
    }

    /**
     * Whether the event window takes the key: it floats over a live map, so it has the keys only
     * when the person last clicked or tabbed into it; after a click on the map, the map has them.
     */
    eventEditorHasKeys() {
        if (typeof RREventEditorWindow !== 'undefined') return RREventEditorWindow.ownsKeys();
        const modal = document.getElementById('event-editor-modal');
        return !!modal && modal.style.display !== 'none';
    }

    promptUnsavedChanges(subject, { saveLabel = null } = {}) {
        if (this.unsavedChangesPrompt) return this.unsavedChangesPrompt;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const previouslyFocused = document.activeElement;

        const overlay = document.createElement('div');
        overlay.id = 'rr-unsaved-confirm';
        overlay.className = 'rr-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'rr-modal';
        modal.style.width = 'min(500px, 92vw)';
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'rr-unsaved-confirm-title');

        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        const title = document.createElement('div');
        title.id = 'rr-unsaved-confirm-title';
        title.className = 'rr-modal-title';
        title.textContent = tt('Unsaved Changes');
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'rr-modal-close';
        closeButton.setAttribute('aria-label', tt('Cancel'));
        closeButton.textContent = '\u00d7';
        header.append(title, closeButton);

        const body = document.createElement('div');
        body.className = 'rr-modal-body';
        const message = document.createElement('p');
        message.style.cssText = 'margin:0;color:var(--color-text);line-height:1.5;';
        message.textContent = `${tt('There are unsaved changes in')} ${subject}.`;
        const explanation = document.createElement('p');
        explanation.style.cssText = 'margin:0;color:var(--color-text-muted);line-height:1.5;';
        explanation.textContent = tt('Save your changes, discard them, or cancel this action.');
        body.append(message, explanation);

        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';
        const cancelButton = document.createElement('button');
        cancelButton.id = 'rr-unsaved-cancel';
        cancelButton.type = 'button';
        cancelButton.className = 'rr-btn-secondary';
        cancelButton.textContent = tt('Cancel');
        const discardButton = document.createElement('button');
        discardButton.id = 'rr-unsaved-discard';
        discardButton.type = 'button';
        discardButton.className = 'rr-button-danger';
        discardButton.textContent = tt('Discard Changes');
        const saveButton = document.createElement('button');
        saveButton.id = 'rr-unsaved-save';
        saveButton.type = 'button';
        saveButton.className = 'rr-button-primary';
        saveButton.textContent = saveLabel || tt('Save');
        footer.append(cancelButton, discardButton, saveButton);
        modal.append(header, body, footer);
        overlay.appendChild(modal);

        this.unsavedChangesPrompt = new Promise(resolve => {
            let settled = false;
            const finish = decision => {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', handleKeyDown, true);
                overlay.remove();
                this.unsavedChangesPrompt = null;
                if (previouslyFocused && previouslyFocused.isConnected !== false &&
                    typeof previouslyFocused.focus === 'function') {
                    previouslyFocused.focus();
                }
                resolve(decision);
            };
            const handleKeyDown = event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    finish('cancel');
                }
            };
            closeButton.addEventListener('click', () => finish('cancel'));
            cancelButton.addEventListener('click', () => finish('cancel'));
            discardButton.addEventListener('click', () => finish('discard'));
            saveButton.addEventListener('click', () => finish('save'));
            overlay.addEventListener('click', event => {
                if (event.target === overlay) finish('cancel');
            });
            document.addEventListener('keydown', handleKeyDown, true);
        });

        document.body.appendChild(overlay);
        cancelButton.focus();
        return this.unsavedChangesPrompt;
    }

    showAlert(title, message, okLabel) {
        return this.openThemedDialog({ title, message, okLabel });
    }

    /**
     * A question that starts on Cancel, so a stray Enter answers no. `options.danger`: the action
     * destroys something (danger button). `options.focus: 'ok'` starts on the action instead.
     */
    showConfirm(title, message, okLabel, cancelLabel, options = {}) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        return this.openThemedDialog({
            title,
            message,
            okLabel,
            cancelLabel: cancelLabel || tt('Cancel'),
            danger: !!options.danger,
            focus: options.focus
        });
    }

    /**
     * Themed New Project dialog: a project name and a template choice.
     * Resolves { name, blank } or null when cancelled. `validate(name)` returns
     * an error message to show inline, or an empty string when the name is
     * acceptable; the dialog stays open on an error. The folder chooser that
     * follows is the platform's own. Save As asks for the name alone, under
     * its own `title` and `okLabel`, with `templates` off.
     */
    showNewProjectDialog({ defaultName = 'Reactor One', hasTemplate = true, validate = null, title = '', okLabel = '', templates = true } = {}) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const previouslyFocused = document.activeElement;
        const overlay = document.createElement('div');
        overlay.id = 'rr-new-project-dialog';
        overlay.className = 'rr-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'rr-modal';
        modal.style.width = 'min(560px, 92vw)';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'rr-new-project-title');

        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        const titleEl = document.createElement('div');
        titleEl.id = 'rr-new-project-title';
        titleEl.className = 'rr-modal-title';
        titleEl.textContent = title || tt('New Project');
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.id = 'rr-new-project-close';
        closeButton.className = 'rr-modal-close';
        closeButton.setAttribute('aria-label', tt('Cancel'));
        closeButton.textContent = '\u00d7';
        header.append(titleEl, closeButton);

        const body = document.createElement('div');
        body.className = 'rr-modal-body';

        const nameLabel = document.createElement('label');
        nameLabel.setAttribute('for', 'rr-new-project-name');
        nameLabel.style.cssText = 'color:var(--color-text);font-size:13px;';
        nameLabel.textContent = tt('Project name');
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.id = 'rr-new-project-name';
        nameInput.value = defaultName;
        nameInput.setAttribute('autocomplete', 'off');
        nameInput.setAttribute('spellcheck', 'false');
        nameInput.style.cssText = 'width:100%;box-sizing:border-box;padding:8px 10px;font-size:14px;' +
            'color:var(--color-text);background:var(--color-bg-input, var(--color-bg-deep));' +
            'border:1px solid var(--color-border);border-radius:var(--radius-sm, 4px);';
        const errorEl = document.createElement('div');
        errorEl.id = 'rr-new-project-error';
        errorEl.setAttribute('role', 'alert');
        errorEl.style.cssText = 'color:var(--color-danger-bright, #e5484d);font-size:12px;min-height:1.2em;';

        const templateLabel = document.createElement('div');
        templateLabel.style.cssText = 'color:var(--color-text);font-size:13px;margin-top:4px;';
        templateLabel.textContent = tt('Template');
        const choices = document.createElement('div');
        choices.id = 'rr-new-project-templates';
        choices.setAttribute('role', 'radiogroup');
        choices.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
        const radios = [];
        const addChoice = (id, value, label, detail, checked, enabled) => {
            const row = document.createElement('label');
            row.className = 'rr-new-project-choice';
            row.style.cssText = 'display:grid;grid-template-columns:auto 1fr;column-gap:10px;align-items:start;' +
                'padding:8px 10px;border:1px solid var(--color-border);border-radius:var(--radius-sm, 4px);' +
                `cursor:${enabled ? 'pointer' : 'default'};opacity:${enabled ? '1' : '0.5'};`;
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'rr-new-project-template';
            radio.id = id;
            radio.value = value;
            radio.checked = checked;
            radio.disabled = !enabled;
            radio.style.cssText = 'margin-top:3px;';
            const text = document.createElement('div');
            const strong = document.createElement('div');
            strong.style.cssText = 'color:var(--color-text-strong, var(--color-text));font-size:13px;';
            strong.textContent = label;
            const small = document.createElement('div');
            small.style.cssText = 'color:var(--color-text-muted);font-size:12px;';
            small.textContent = detail;
            text.append(strong, small);
            row.append(radio, text);
            choices.appendChild(row);
            radios.push(radio);
        };
        addChoice('rr-new-project-template-demo', 'demo', tt('Reactor One demo'),
            tt('Sample maps, database, and assets to explore and reuse.'), hasTemplate, hasTemplate);
        addChoice('rr-new-project-template-blank', 'blank', tt('Blank project'),
            tt('One hero in the party and one map; the rest of the database starts empty.'), !hasTemplate, true);
        body.append(nameLabel, nameInput, errorEl);
        if (templates) body.append(templateLabel, choices);

        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';
        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.id = 'rr-new-project-cancel';
        cancelButton.className = 'rr-btn-secondary';
        cancelButton.textContent = tt('Cancel');
        const okButton = document.createElement('button');
        okButton.type = 'button';
        okButton.id = 'rr-new-project-create';
        okButton.className = 'rr-button-primary';
        okButton.textContent = okLabel || tt('Create');
        footer.append(cancelButton, okButton);
        modal.append(header, body, footer);
        overlay.appendChild(modal);

        return new Promise(resolve => {
            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', handleKeyDown, true);
                overlay.remove();
                if (previouslyFocused && previouslyFocused.isConnected !== false &&
                    typeof previouslyFocused.focus === 'function') {
                    previouslyFocused.focus();
                }
                resolve(value);
            };
            const submit = () => {
                const name = String(nameInput.value || '').trim();
                const error = name
                    ? (typeof validate === 'function' ? (validate(name) || '') : '')
                    : tt('Project name must be a safe single folder name.');
                if (error) {
                    errorEl.textContent = error;
                    nameInput.focus();
                    return;
                }
                const picked = radios.find(radio => radio.checked && !radio.disabled);
                finish({ name, blank: !picked || picked.value === 'blank' });
            };
            const handleKeyDown = event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    finish(null);
                } else if (event.key === 'Enter' && event.target === nameInput) {
                    event.preventDefault();
                    submit();
                }
            };
            nameInput.addEventListener('input', () => { errorEl.textContent = ''; });
            closeButton.addEventListener('click', () => finish(null));
            cancelButton.addEventListener('click', () => finish(null));
            okButton.addEventListener('click', submit);
            overlay.addEventListener('click', event => {
                // A click on the backdrop no longer closes the dialog: an accidental
                // click beside it must never cost in-progress work. Close deliberately.
            });
            document.addEventListener('keydown', handleKeyDown, true);
            document.body.appendChild(overlay);
            window.RRKeyboardNavigation?.modal(overlay, { container: () => modal });
            nameInput.focus();
            if (typeof nameInput.select === 'function') nameInput.select();
        });
    }

    /**
     * GLB shrink choices. Resolves to 'keep' | 'optimize' | 'aggressive' | 'rebuild', or
     * null when the user cancels outright. `analysis` comes from
     * RRGlbOptimizer.analyze. The wording is overridable because the same
     * choices are offered twice: once for a file arriving at import, and once
     * for a model already sitting in the project.
     */
    showModelOptimizeDialog({ fileName = '', analysis = null,
        title = 'Import 3D Model', confirmLabel = 'Import',
        keepLabel = 'Import as-is', keepDetail = 'Keep every byte of the original file.', compression = null, repair = null } = {}) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const previouslyFocused = document.activeElement;
        const megabytes = value => `${(value / 1048576).toFixed(1)}MB`;
        const overlay = document.createElement('div');
        overlay.id = 'rr-model-optimize-dialog';
        overlay.className = 'rr-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'rr-modal';
        modal.style.width = 'min(560px, 92vw)';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'rr-model-optimize-title');

        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        const titleEl = document.createElement('div');
        titleEl.id = 'rr-model-optimize-title';
        titleEl.className = 'rr-modal-title';
        titleEl.textContent = tt(title);
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'rr-modal-close';
        closeButton.setAttribute('aria-label', tt('Cancel'));
        closeButton.textContent = '×';
        header.append(titleEl, closeButton);

        const body = document.createElement('div');
        body.className = 'rr-modal-body';

        const summary = document.createElement('div');
        summary.style.cssText = 'color:var(--color-text);font-size:13px;';
        const facts = [];
        if (analysis) {
            facts.push(`${megabytes(analysis.bytes)}`);
            if (analysis.triangles) facts.push(`${analysis.triangles.toLocaleString()} ${tt('triangles')}`);
            const largest = (analysis.images || []).reduce((best, image) =>
                (!best || image.bytes > best.bytes) ? image : best, null);
            if (largest && largest.width) {
                facts.push(`${tt('largest texture')} ${largest.width}×${largest.height} (${megabytes(largest.bytes)})`);
            }
            const dead = (analysis.tangentBytes || 0) + (analysis.floatWeightBytes || 0);
            if (dead) facts.push(`${megabytes(dead)} ${tt('reducible without visible change')}`);
        }
        const holes = repair && repair.holes ? repair.holes.holes : 0;
        if (holes) facts.push(holes === 1 ? tt('1 hole') : tt('{count} holes').replace('{count}', holes.toLocaleString()));
        summary.textContent = `${fileName}: ${facts.join(' · ')}`;

        const choices = document.createElement('div');
        choices.setAttribute('role', 'radiogroup');
        choices.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:8px;';
        const radios = [];
        const addChoice = (value, label, detail, checked) => {
            const row = document.createElement('label');
            row.style.cssText = 'display:grid;grid-template-columns:auto 1fr;column-gap:10px;align-items:start;' +
                'padding:8px 10px;border:1px solid var(--color-border);border-radius:var(--radius-sm, 4px);cursor:pointer;';
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'rr-model-optimize-mode';
            radio.value = value;
            radio.checked = checked;
            radio.style.cssText = 'margin-top:3px;';
            const text = document.createElement('div');
            const strong = document.createElement('div');
            strong.style.cssText = 'color:var(--color-text-strong, var(--color-text));font-size:13px;';
            strong.textContent = label;
            const small = document.createElement('div');
            small.style.cssText = 'color:var(--color-text-muted);font-size:12px;';
            small.textContent = detail;
            text.append(strong, small);
            row.append(radio, text);
            choices.appendChild(row);
            radios.push(radio);
        };
        addChoice('optimize', tt('Optimize (recommended)'),
            tt('Resize textures to 2K, compact skin weights, drop unused data, and cut the mesh to about 60% of its triangles by collapsing the edges that change the shape least. Seams and silhouette are held.'), true);
        addChoice('aggressive', tt('Optimize aggressively'),
            tt('Everything above, cut to about a quarter of the triangles. May soften very fine detail.'), false);
        // The way down for a model the two above cannot reduce: its texture seams hold them (GlbOptimizer's `rebuild`).
        addChoice('rebuild', tt('Rebuild with a new texture'),
            tt('For a heavy model the choices above barely reduce: cut to about a tenth of its triangles, with its picture painted again onto a new texture layout. Solid, rigid parts only; small raised detail becomes part of the picture.'), false);
        addChoice('keep', tt(keepLabel), tt(keepDetail), false);
        body.append(summary, choices);
        // A box beside the choices, inset like them so its box lines up with their radios.
        const addBox = (className, checked, label, detail) => {
            const row = document.createElement('label');
            row.style.cssText = 'display:grid;grid-template-columns:auto 1fr;column-gap:10px;align-items:start;margin-top:10px;' +
                'padding:8px 10px;border:1px solid var(--color-border);border-radius:var(--radius-sm, 4px);cursor:pointer;';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.className = className;
            box.checked = checked;
            box.style.cssText = 'margin-top:3px;';
            const text = document.createElement('div');
            const strong = document.createElement('div');
            strong.style.cssText = 'color:var(--color-text-strong, var(--color-text));font-size:13px;';
            strong.textContent = label;
            const small = document.createElement('div');
            small.style.cssText = 'color:var(--color-text-muted);font-size:12px;';
            small.textContent = detail;
            text.append(strong, small);
            row.append(box, text);
            body.appendChild(row);
            return box;
        };
        // Off by default: the holes filled (MeshRepair), before any reduction; with "keep" it is the only change.
        const repairBox = repair && typeof repair === 'object'
            ? addBox('rr-model-optimize-repair', !!repair.fill, tt('Fill holes in the mesh'),
                tt('Closes gaps where the surface is missing, each with a patch in the colour beside it. The edges of flat cards and cut-out pictures stay open. With "{keep}", only the holes change.').replace('{keep}', tt(keepLabel)))
            : null;
        // Off by default: a compressed copy of each texture, made in a worker after the choice above.
        const compressBox = compression && typeof compression === 'object'
            ? addBox('rr-model-optimize-compress', !!compression.compress, tt('Compress textures for the graphics card'),
                tt('Adds a compressed copy of each texture that takes a quarter of the graphics memory. Takes a few seconds per texture.'))
            : null;

        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';
        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.className = 'rr-btn-secondary';
        cancelButton.textContent = tt('Cancel');
        const okButton = document.createElement('button');
        okButton.type = 'button';
        okButton.className = 'rr-button-primary';
        okButton.textContent = tt(confirmLabel);
        footer.append(cancelButton, okButton);
        modal.append(header, body, footer);
        overlay.appendChild(modal);

        return new Promise(resolve => {
            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', handleKeyDown, true);
                overlay.remove();
                if (previouslyFocused && previouslyFocused.isConnected !== false &&
                    typeof previouslyFocused.focus === 'function') {
                    previouslyFocused.focus();
                }
                resolve(value);
            };
            const submit = () => {
                const picked = radios.find(radio => radio.checked);
                if (compressBox) compression.compress = compressBox.checked;
                if (repairBox) repair.fill = repairBox.checked;
                finish(picked ? picked.value : 'optimize');
            };
            const handleKeyDown = event => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    finish(null);
                } else if (event.key === 'Enter') {
                    event.preventDefault();
                    submit();
                }
            };
            closeButton.addEventListener('click', () => finish(null));
            cancelButton.addEventListener('click', () => finish(null));
            okButton.addEventListener('click', submit);
            overlay.addEventListener('click', event => {
                // A click on the backdrop no longer closes the dialog: an accidental
                // click beside it must never cost in-progress work. Close deliberately.
            });
            document.addEventListener('keydown', handleKeyDown, true);
            document.body.appendChild(overlay);
            window.RRKeyboardNavigation?.modal(overlay, { container: () => modal });
            okButton.focus();
        });
    }

    /**
     * The editor's themed dialog (utils/Dialog.js). With a cancelLabel it is a question and resolves
     * true only from its action button; without one it is a notice and resolves true however it closes.
     * `danger` paints the action button in the danger style. A question starts on Cancel unless
     * `focus` is 'ok'.
     */
    openThemedDialog({ title, message, okLabel, cancelLabel, danger, kind, focus }) {
        return window.RRDialog.open({ title, message, okLabel, cancelLabel, danger, kind, focus: focus || 'cancel' });
    }

    reloadApplicationIgnoringCache() {
        // F5 is offered in the browser build too, where nw is absent.
        const win = typeof nw !== 'undefined' ? nw.Window.get() : null;
        if (win && typeof win.reloadIgnoringCache === 'function') {
            win.reloadIgnoringCache();
        } else {
            window.location.reload();
        }
        return true;
    }

    handleToolbarAction(action) {
        if (window.reactor?.refuseInWorkshop?.(action)) return;
        switch(action) {
            case 'new-project':
                this.callbacks.newProject();
                break;
            case 'open-project':
                this.callbacks.openProject();
                break;
            case 'save':
                this.callbacks.saveProject();
                break;
            case 'undo':
                if (this.callbacks.getBuildHistory?.()) { this.callbacks.getBuildHistory().undo(); break; }
                // Check if event mode is active
                if (this.callbacks.getEventManager) {
                    const eventManager = this.callbacks.getEventManager();
                    if (eventManager && eventManager.eventMode) {
                        eventManager.undo();
                        break;
                    }
                }
                // Otherwise use map editor undo
                if (this.callbacks.getMapEditor) {
                    const mapEditor = this.callbacks.getMapEditor();
                    if (mapEditor) {
                        mapEditor.undo();
                    }
                }
                break;
            case 'redo':
                if (this.callbacks.getBuildHistory?.()) { this.callbacks.getBuildHistory().redo(); break; }
                // Check if event mode is active
                if (this.callbacks.getEventManager) {
                    const eventManager = this.callbacks.getEventManager();
                    if (eventManager && eventManager.eventMode) {
                        eventManager.redo();
                        break;
                    }
                }
                // Otherwise use map editor redo
                if (this.callbacks.getMapEditor) {
                    const mapEditor = this.callbacks.getMapEditor();
                    if (mapEditor) {
                        mapEditor.redo();
                    }
                }
                break;
            case 'playtest':
                this.callbacks.playtest();
                break;
            case 'open-database':
                // Open database menu with Actors as default
                this.callbacks.openDatabase('actors');
                break;
            case 'open-plugins':
                // Open plugins manager
                if (this.callbacks.showPluginManager) {
                    this.callbacks.showPluginManager();
                }
                break;
            case 'resource-manager':
                if (this.callbacks.showResourceManager) {
                    this.callbacks.showResourceManager();
                }
                break;
            case 'audio-player':
                this.callbacks.showAudioPlayer();
                break;
            case 'forge-launcher':
                if (this.callbacks.showForgeLauncher) {
                    this.callbacks.showForgeLauncher();
                }
                break;
            case 'eraser':
                // Disable event mode if active (switching to tileset mode)
                if (this.callbacks.disableEventModeIfActive) {
                    this.callbacks.disableEventModeIfActive();
                }

                if (this.callbacks.getMapEditor) {
                    const mapEditor = this.callbacks.getMapEditor();
                    if (mapEditor) {
                        const isEraser = !mapEditor.eraserMode;

                        // Deactivate shadow pen when enabling eraser
                        if (isEraser && mapEditor.shadowPenMode) {
                            mapEditor.setShadowPenMode(false);
                        }

                        mapEditor.setEraserMode(isEraser);
                        // Update button visual state
                        const eraserBtn = document.querySelector('[data-action="eraser"]');
                        if (eraserBtn) {
                            if (isEraser) {
                                eraserBtn.classList.add('active');
                            } else {
                                eraserBtn.classList.remove('active');
                            }
                        }
                    }
                }
                break;
            // Media Surfaces and Lighting are Build bar slots: from the menu they open in the bar too, and so do its groups.
            case 'media-surfaces':
                if (!window.reactor?.buildHotbar?.openTool('screen')) window.reactor?.mediaSurfaceManager?.toggle();
                break;
            case 'build-group':
                window.reactor?.buildHotbar?.openTool('build');
                break;
            case 'terrain-tool':
            case 'foliage-tool':
            case 'models-tool':
                window.reactor?.buildHotbar?.openTool(action.replace('-tool', ''));
                break;
            case 'image-layers':
                window.reactor?.mapImageLayersManager?.toggle();
                break;
            // Battle Setup: Event mode on and the card beside the map; a second press closes the card.
            case 'battle-setup':
                if (!window.reactor?.eventManager?.currentMap) this.callbacks.toggleEventMode?.();
                else window.RRBattleSetup?.toggle(window.reactor.eventManager);
                break;
            case 'lighting-tool':
                if (typeof window !== 'undefined' && !window.reactor?.buildHotbar?.openTool('light') && window.reactor?.lightingManager) {
                    window.reactor.lightingManager.toggle();
                }
                break;
            case 'particles-tool':
                if (!window.reactor?.buildHotbar?.openTool('particles')) window.reactor?.particlesManager?.toggle();
                break;
            case 'build-tool':
                window.reactor?.buildHotbar?.toggle();
                break;
            // Random mode: a multi-tile pick paints one of its tiles, at random, in each cell (MapEditor.randomTileAt).
            case 'random-mode': {
                const mapEditor = this.callbacks.getMapEditor ? this.callbacks.getMapEditor() : null;
                if (mapEditor?.setRandomMode) mapEditor.setRandomMode(!mapEditor.randomMode);
                // (Turned on with one tile picked it changes nothing, and nothing said so: the note says what it needs.)
                if (mapEditor?.randomMode && !mapEditor.paintsAtRandom?.()) this.showMapNote(window.I18n ? window.I18n.tText('Random mode: drag across two or more tiles in the palette, then paint. Each cell takes one of them.') : 'Random mode: drag across two or more tiles in the palette, then paint. Each cell takes one of them.', 5000);
                break;
            }
            case 'shadow-pen':
                if (this.callbacks.disableEventModeIfActive) {
                    this.callbacks.disableEventModeIfActive();
                }

                if (this.callbacks.getMapEditor) {
                    const mapEditor = this.callbacks.getMapEditor();
                    if (mapEditor) {
                        const isShadowPen = !mapEditor.shadowPenMode;
                        mapEditor.setShadowPenMode(isShadowPen);
                        if (!isShadowPen && !mapEditor.currentTool) mapEditor.setTool('pencil');
                        window.reactor?.syncMapToolButtons?.();
                    }
                }
                break;
            case 'toggle-event-mode':
                if (this.callbacks.toggleEventMode) {
                    this.callbacks.toggleEventMode();
                }
                break;
        }
    }

    /**
     * The flat map's own keys (RRMapShortcuts): a letter picks a drawing tool, Ctrl with + - 0 / zooms,
     * the arrows scroll. Returns whether the key was taken. The caller has already ruled out dialogs,
     * text fields and the Build tools; this rules out the 3D view (its camera flies on the same keys),
     * an open dropdown or menu, and the sidebar lists, which find a row by its first letter.
     */
    handleMapShortcut(e) {
        if (typeof RRMapShortcuts === 'undefined') return false;
        const action = RRMapShortcuts.resolve(e);
        if (!action) return false;
        const reactor = window.reactor;
        const tilemap = reactor?.projectController?.getTilemapManager?.();
        if (!tilemap?.currentMap || reactor?.mapEditor3D?.isEnabled?.()) return false;
        if (action.type !== 'zoom' && action.type !== 'goto') {
            if (e.target?.closest?.('#maps-list, #quick-access-list, #events-list, .rr-shim-popup, .html-menu-item')) return false;
            if (document.querySelector('.rr-shim-popup')?.getClientRects().length) return false;
        }
        switch (action.type) {
            case 'zoom':
                tilemap.zoomFromKeyboard(action.to);
                return true;
            case 'scroll':
                tilemap.scrollByTiles(action.dx, action.dy);
                return true;
            case 'goto':
                reactor?.goToTile?.();
                return true;
            case 'flip': {
                return this.turnBrush(action.op);
            }
            case 'tool':
                this.setDrawTool(action.tool);
                reactor?.syncMapToolButtons?.();
                return true;
            case 'toggle':
                this.handleToolbarAction(action.action);
                reactor?.syncMapToolButtons?.();
                return true;
        }
        return false;
    }

    /**
     * Mirror or turn what is in hand: the X, Y, Z and Shift+Z keys, and the buttons under the palette
     * (`fromButton`). What cannot turn says why; with nothing in hand only a button does, as a letter
     * pressed then may be meant for something else. Returns whether the press was dealt with.
     */
    turnBrush(op, fromButton = false) {
        const mapEditor = this.callbacks.getMapEditor ? this.callbacks.getMapEditor() : null;
        // Only while painting: in Event mode the letters are not the map's.
        if (!mapEditor || !mapEditor.enabled) return false;
        const say = text => this.showMapNote(window.I18n ? window.I18n.tText(text) : text, 4000);
        if (window.reactor?.mapEditor3D?.isEnabled?.()) {
            if (fromButton) say('Tiles can be flipped and rotated in the flat view only.');
            return false;
        }
        const problem = mapEditor.brushTurnProblem();
        if (problem === 'autotile') {
            say('Autotiles (A1 to A4) join their neighbours, so they cannot be flipped or rotated.');
            return true;
        }
        if (problem) {
            if (fromButton) say('Pick a tile first, then flip or rotate it.');
            return false;
        }
        return mapEditor.transformBrush(op) === true;
    }

    /**
     * The map editor whose tiles Ctrl+C, Ctrl+X and Ctrl+V act on, or null: the flat map open, not Event mode,
     * not the 3D view, and the keys not pressed in the map list or another list (those keep their own meaning).
     */
    tileClipboardEditor(e) {
        if (e?.target?.closest?.('#maps-list, #quick-access-list, #events-list')) return null;
        const reactor = window.reactor;
        if (reactor?.mapEditor3D?.isEnabled?.()) return null;
        const eventManager = this.callbacks.getEventManager ? this.callbacks.getEventManager() : null;
        if (eventManager?.eventMode) return null;
        const editor = this.callbacks.getMapEditor ? this.callbacks.getMapEditor() : null;
        if (!editor?.tilemapManager?.currentMap || typeof editor.copyPickedArea !== 'function') return null;
        return editor;
    }

    setDrawTool(tool) {
        if (!this.callbacks.getMapEditor) return;

        // Disable event mode if active (switching to tileset mode)
        if (this.callbacks.disableEventModeIfActive) {
            this.callbacks.disableEventModeIfActive();
        }

        const mapEditor = this.callbacks.getMapEditor();
        if (!mapEditor) return;

        // Deactivate shadow pen when switching to a drawing tool
        if (mapEditor.shadowPenMode) {
            mapEditor.setShadowPenMode(false);
        }
        // The pencil draws: picking it puts the eraser down. A shape or the
        // bucket keeps it, which is how an area is erased.
        if (tool === 'pencil' && mapEditor.eraserMode) mapEditor.setEraserMode(false);
        mapEditor.setTool(tool);

        // Update button visual states
        document.querySelectorAll('.tool-draw-mode').forEach(btn => {
            btn.classList.remove('active');
        });

        const activeBtn = document.querySelector(`[data-tool="${tool}"]`);
        if (activeBtn) {
            activeBtn.classList.add('active');
        }
    }

    setLayerMode(layer) {
        if (!this.callbacks.getMapEditor) return;

        // Disable event mode if active (switching to tileset mode)
        if (this.callbacks.disableEventModeIfActive) {
            this.callbacks.disableEventModeIfActive();
        }

        const mapEditor = this.callbacks.getMapEditor();
        if (!mapEditor) return;

        // Convert layer string to appropriate value
        const layerValue = layer === 'auto' ? 'auto' : parseInt(layer);
        mapEditor.setLayerMode(layerValue);

        // Update button visual states
        document.querySelectorAll('.layer-mode').forEach(btn => {
            btn.classList.remove('active');
        });

        const activeBtn = document.querySelector(`[data-layer="${layer}"]`);
        if (activeBtn) {
            activeBtn.classList.add('active');
        }
    }

    updateUndoRedoButtons(canUndo, canRedo) {
        const undoBtn = document.getElementById('undo-btn');
        const redoBtn = document.getElementById('redo-btn');

        if (undoBtn) {
            undoBtn.disabled = !canUndo;
            undoBtn.style.opacity = canUndo ? '1.0' : '0.5';
        }

        if (redoBtn) {
            redoBtn.disabled = !canRedo;
            redoBtn.style.opacity = canRedo ? '1.0' : '0.5';
        }
    }

    showWelcomeScreen() {
        document.getElementById('welcome-screen').style.display = 'flex';
        document.getElementById('editor-ui').style.display = 'none';
        document.getElementById('toolbar').style.display = 'none';
        this.projectLoaded = false;
    }

    showEditorUI() {
        document.getElementById('welcome-screen').style.display = 'none';
        document.getElementById('editor-ui').style.display = 'flex';
        document.getElementById('toolbar').style.display = 'flex';
        this.projectLoaded = true;
        // A note held from before the map area was on screen is said now, and for longer: the project is still loading.
        if (this._heldMapNote) { const held = this._heldMapNote; this._heldMapNote = null; this.showMapNote(held, 12000); }

        // Scale toolbar icons after toolbar becomes visible
        requestAnimationFrame(() => {
            if (window.reactor) {
                window.reactor.scaleToolbarIcons();
            }
        });
    }

    updateStatus(message) {
        // Status bar removed - status updates are visual only
    }

    /**
     * A failure that has no dialog of its own, said in the short note over the
     * map (the one an undo or a redo names its step in). It stays longer than
     * those: it is the only place the reason is given.
     */
    showMapNote(message, duration = 6000, hold = false) {
        // Said at start, with the welcome screen up, the note would be shown where nobody sees it:
        // a caller that asks for it has it kept until the editor is on screen.
        if (hold && message && !this.projectLoaded) { this._heldMapNote = message; return; }
        const stage = typeof document !== 'undefined' ? document.getElementById('canvas-container') : null;
        if (!stage || !message) return;
        let note = stage.querySelector(':scope > .rr-history-note');
        if (!note) { note = document.createElement('div'); note.className = 'rr-history-note'; note.setAttribute('role', 'status'); stage.appendChild(note); }
        note.textContent = message;
        note.classList.add('is-shown');
        clearTimeout(note._rrHideTimer);
        note._rrHideTimer = setTimeout(() => note.classList.remove('is-shown'), duration);
    }
}
