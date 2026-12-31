/**
 * PluginManager - Manages project plugins, their configuration, and load order
 * Reads/writes to reactor_plugins.js or RPG Maker-compatible plugins.js
 */
class PluginManager {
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

    _tt(text) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
    }

    constructor(projectController) {
        this.projectController = projectController;
        this.container = null;
        this.plugins = []; // Array of plugin objects with {name, status, description, parameters}
        this.availablePlugins = []; // All plugins found in js/plugins folder (or editor-plugins, the Editor Plugins tab)
        // Which list the manager shows: the game's plugins (js/plugins, reactor_plugins.js) or the editor's own
        // for this project (js/editor-plugins, js/reactor_editor_plugins.js; EditorPlugins.js runs them). One window, two tabs.
        this.scope = 'game';
        this.selectedPluginIndex = -1;
        this.selectedPluginIndices = new Set();
        this.lastSelectedPluginIndex = -1;
        this._pluginFilterQuery = '';
        this._clipboard = null;  // {plugins, plugin, isCut, sourceIndices} for copy/cut/paste
        this._dragState = null;  // drag-and-drop state

        const host = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (host?.fs && host?.path) {
            this.fs = host.fs;
            this.path = host.path;
        }

        // Node.js modules
        if (!this.fs && typeof nw !== 'undefined') {
            this.fs = require('fs');
            this.path = require('path');
        }
        if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('rr-plugin-manager-docked', () => {
                // A destroyed child window loses DOM handlers; keep the in-memory plugin edits.
                const modal = document.getElementById('plugin-manager-modal');
                if (!modal || !this._windowContainer) return;
                this.container.innerHTML = '';
                this.createUI();
                this.renderPluginList();
                modal._rrModalKeys?.leave();
                delete modal._rrModalKeys;
                modal.__rrFloating = false;
                if (typeof RRPluginManagerWindow !== 'undefined') RRPluginManagerWindow.install(modal);
                if (modal.style.display !== 'none') this.show();
            });
        }
    }

    /**
     * Show the plugin manager modal
     */
    show() {
        const modal = document.getElementById('plugin-manager-modal');
        if (!modal) {
            console.error('Plugin manager modal not found!');
            return;
        }

        const shownBefore = modal.style.display !== 'none' && modal.style.display !== '';
        // Create the persistent floating frame once.
        if (!modal.hasChildNodes()) {
            modal.style.display = 'none';
            const windowContainer = document.createElement('div');
            windowContainer.className = 'rr-plugin-window';
            modal.appendChild(windowContainer);

            this.init(windowContainer);
            this._windowContainer = windowContainer;

            // Keyboard shortcuts for copy/cut/paste
            this._keyHandler = (e) => {
                if (modal.style.display === 'none') return;
                if (typeof RRPluginManagerWindow !== 'undefined' && !RRPluginManagerWindow.ownsKeys()) return;
                if (document.querySelector('.plugin-manager-child-modal')) return;
                // Picking a plugin redraws its row and leaves the focus on the page: Escape still closes.
                if (e.key === 'Escape' && !e.defaultPrevented && !modal.contains(e.target)) { e.preventDefault(); this.hide(); return; }
                const helpSearch = this._helpSearch;
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && helpSearch?.input?.isConnected) {
                    e.preventDefault();
                    helpSearch.section.open = true;
                    helpSearch.input.focus();
                    helpSearch.input.select();
                    return;
                }
                if (e.key === 'F3' && helpSearch?.input?.isConnected) {
                    e.preventDefault();
                    helpSearch.section.open = true;
                    helpSearch.move(e.shiftKey ? -1 : 1);
                    return;
                }
                // Don't intercept when typing in an input/select
                if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
                if (e.ctrlKey || e.metaKey) {
                    if (e.key === 'c') {
                        if (this.getSelectedPluginIndices().length === 0) return;
                        e.preventDefault();
                        this._copyPlugin(this.selectedPluginIndex, false);
                    } else if (e.key === 'x') {
                        if (this.getSelectedPluginIndices().length === 0) return;
                        e.preventDefault();
                        this._copyPlugin(this.selectedPluginIndex, true);
                    } else if (e.key === 'v') {
                        e.preventDefault();
                        const pasteIndex = this.selectedPluginIndex >= 0 ? this.selectedPluginIndex : this.plugins.length;
                        this._pastePlugin(pasteIndex);
                    }
                } else if (e.key === 'Delete') {
                    if (this.getSelectedPluginIndices().length === 0) return;
                    e.preventDefault();
                    this._removeSelectedPlugins();
                }
            };
            document.addEventListener('keydown', this._keyHandler);
        } else if (!shownBefore && !this.isDirty()) {
            // Raising an open manager keeps edits; reopening a closed one reloads from disk, unless it holds edits
            // not yet saved (closing the window does not ask; reloading threw them away without a word).
            this.loadPlugins();
        }

        modal.style.display = 'flex';
        if (typeof RRPluginManagerWindow !== 'undefined') {
            RRPluginManagerWindow.install(modal);
            RRPluginManagerWindow.open(modal, { shownBefore });
        }
        const trap = window.RRKeyboardNavigation?.modal(modal, {
            onEscape: () => {
                if (document.querySelector('.plugin-manager-child-modal')) return;
                this.hide();
            },
            container: () => this._windowContainer || modal,
            initialFocus: () => this.pluginListContainer
        });
        if (trap) trap.enter();
        else this.pluginListContainer?.focus({ preventScroll: true });
    }

    /**
     * Hide the plugin manager modal
     */
    hide() {
        const modal = document.getElementById('plugin-manager-modal');
        if (modal) {
            this._hidePluginContextMenu();
            modal.style.display = 'none';
            modal._rrModalKeys?.leave();
            if (typeof RRPluginManagerWindow !== 'undefined') RRPluginManagerWindow.hidePopout();
        }
    }

    /** A floating manager must not retain the previous project's save destination. */
    onProjectChanged() {
        this.hide();
        this.plugins = [];
        this._pluginsBaseline = null;
        this.availablePlugins = [];
        this._pluginsFilePath = null;
        this._pluginProjectPath = null;
        this._pluginsLoadError = null;
        this.clearPluginSelection();
    }

    getStructName(type) {
        return RRPluginParamCodec.getStructName(type);
    }

    parsePluginJsonLayer(value, fallback) {
        return RRPluginParamCodec.parseJsonLayer(value, fallback);
    }

    clonePluginValue(value) {
        return RRPluginParamCodec.clone(value);
    }

    deserializeStructFieldValue(rawValue, fieldSchema, structDefinitions) {
        return RRPluginParamCodec.deserializeStructFieldValue(rawValue, fieldSchema, structDefinitions);
    }

    deserializeStructValue(value, structSchema, structDefinitions) {
        return RRPluginParamCodec.deserializeStructValue(value, structSchema, structDefinitions);
    }

    deserializeComplexPluginParameter(value, metadata, structDefinitions) {
        return RRPluginParamCodec.deserializeComplex(value, metadata, structDefinitions);
    }

    createDefaultStructValue(structSchema, structDefinitions = {}) {
        return RRPluginParamCodec.createDefaultStructValue(structSchema, structDefinitions);
    }

    serializeStructValue(structData, structSchema, structDefinitions) {
        return RRPluginParamCodec.serializeStructValue(structData, structSchema, structDefinitions);
    }

    serializeComplexPluginParameter(value, metadata, structDefinitions) {
        return RRPluginParamCodec.serializeComplex(value, metadata, structDefinitions);
    }

    setSimpleArrayElement(arrayData, index, value) {
        return RRPluginParamCodec.setSimpleArrayElement(arrayData, index, value);
    }

    /**
     * Show complex parameter editor for struct/array types
     * @param {Object} plugin - The plugin object
     * @param {string} key - The parameter key
     * @param {*} value - The parameter value
     * @param {Object} metadata - The parameter metadata
     * @param {Function} onSave - Optional callback when saved
     * @param {Object} structDefinitions - Optional pre-parsed struct definitions
     */
    showComplexParameterEditor(pluginOrOptions, key, value, metadata, onSave = null, structDefinitions = null) {
        const generalized = Boolean(arguments.length === 1 && pluginOrOptions && pluginOrOptions.schema);
        const options = generalized ? pluginOrOptions : null;
        const plugin = generalized ? options.plugin || {} : pluginOrOptions;
        if (generalized) {
            key = options.key || '';
            value = options.value;
            metadata = options.schema;
            structDefinitions = options.structDefinitions || {};
        }
        metadata = metadata || { type: 'string' };
        // Determine if this is an array or struct
        const isArray = metadata.type && metadata.type.includes('[]');
        const isStruct = metadata.type && metadata.type.includes('struct<');

        // Parse struct definitions from plugin source if not provided
        if (!structDefinitions && plugin.name) {
            const currentProject = this.projectController.getCurrentProject();
            const projectPath = currentProject.path;
            const pluginPath = this.path.join(this.pluginDir(projectPath), `${plugin.name}.js`);
            const pluginSource = this.fs.readFileSync(pluginPath, 'utf8');
            structDefinitions = this.parseStructDefinitions(pluginSource);
            if (Object.keys(structDefinitions).length === 0) {
                // A file with its annotations stripped defines no structs, and
                // the type on `metadata` was then inferred from the values. Do
                // the same reading again rather than caching it: the names come
                // out of the parameter names, so the second pass agrees with the
                // first by construction and cannot go stale behind an edit.
                this.parameterMetadataFromSavedValues(plugin.parameters, structDefinitions);
            }
        } else if (!structDefinitions) {
            structDefinitions = {};
        }

        let parsedValue = this.clonePluginValue(
            this.deserializeComplexPluginParameter(value, metadata, structDefinitions)
        );

        // Extract struct name from type
        let structName = null;
        let structSchema = null;
        const parsedStructName = this.getStructName(metadata.type);
        if (parsedStructName) {
            structName = parsedStructName;
            structSchema = structDefinitions[structName] || null;
        }

        const hasExpectedShape = candidate => isArray
            ? Array.isArray(candidate)
            : (!isStruct || Boolean(candidate && typeof candidate === 'object' && !Array.isArray(candidate)));
        const allowRawText = !hasExpectedShape(parsedValue);
        const overlayZIndex = generalized && Number.isFinite(Number(options.zIndex))
            ? Number(options.zIndex)
            : 10006;
        const previousFocus = document.activeElement;

        // Create modal overlay
        const overlay = document.createElement('div');
        overlay.className = 'plugin-manager-child-modal';
        overlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.9);
            display: flex;
            justify-content: center;
            align-items: center;
            z-index: ${overlayZIndex};
        `;

        const modal = document.createElement('div');
        modal.className = 'plugin-complex-parameter-editor';
        modal.setAttribute?.('role', 'dialog');
        modal.setAttribute?.('aria-modal', 'true');
        modal.style.cssText = `
            background-color: var(--color-bg-surface);
            border: 1px solid var(--color-border);
            border-radius: 8px;
            width: 80%;
            max-width: 900px;
            height: 70vh;
            max-height: 600px;
            display: flex;
            flex-direction: column;
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
        `;

        const closeModal = () => {
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
        };

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header rr-plugin-dialog-header';
        header.style.cssText = `
            padding: 12px 16px;
            border-bottom: 1px solid var(--color-border);
            border-top-left-radius: 8px;
            border-top-right-radius: 8px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-shrink: 0;
        `;

        const title = document.createElement('h3');
        title.id = `plugin-complex-title-${this._modalSequence = (this._modalSequence || 0) + 1}`;
        title.textContent = metadata.text || key;
        title.style.cssText = 'margin: 0; color: var(--color-text-strong); font-size: 16px;';
        modal.setAttribute?.('aria-labelledby', title.id);
        header.appendChild(title);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = '×';
        closeBtn.setAttribute?.('aria-label', this._tt('Close'));
        closeBtn.style.cssText = `
            background: none;
            border: none;
            color: var(--color-text-muted);
            font-size: 24px;
            cursor: pointer;
            padding: 0;
            width: 30px;
            height: 30px;
            line-height: 1;
        `;
        closeBtn.addEventListener('click', closeModal);
        closeBtn.addEventListener('mouseenter', () => closeBtn.style.color = 'var(--color-text-strong)');
        closeBtn.addEventListener('mouseleave', () => closeBtn.style.color = 'var(--color-text-muted)');
        header.appendChild(closeBtn);

        modal.appendChild(header);

        // Tab buttons (Structure List / Text)
        const tabContainer = document.createElement('div');
        tabContainer.style.cssText = `
            display: flex;
            background-color: var(--color-bg-list-item);
            border-bottom: 1px solid var(--color-border);
            flex-shrink: 0;
        `;

        const structureTab = document.createElement('button');
        structureTab.type = 'button';
        structureTab.setAttribute?.('role', 'tab');
        structureTab.setAttribute?.('aria-selected', String(!allowRawText));
        structureTab.textContent = isArray ? this._tt('Structure List') : this._tt('Structure');
        structureTab.style.cssText = `
            padding: 8px 16px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: none;
            border-right: 1px solid var(--color-border);
            cursor: pointer;
            font-size: 12px;
        `;

        const textTab = document.createElement('button');
        textTab.type = 'button';
        textTab.setAttribute?.('role', 'tab');
        textTab.setAttribute?.('aria-selected', String(allowRawText));
        textTab.textContent = this._tt('Text');
        textTab.style.cssText = `
            padding: 8px 16px;
            background-color: transparent;
            color: var(--color-text-muted);
            border: none;
            cursor: pointer;
            font-size: 12px;
        `;

        tabContainer.appendChild(structureTab);
        tabContainer.appendChild(textTab);
        modal.appendChild(tabContainer);

        // Content area
        const content = document.createElement('div');
        content.className = 'rr-accent-scrollbar';
        content.style.cssText = `
            flex: 1;
            overflow-y: auto;
            background-color: var(--color-bg-surface);
            min-height: 0;
        `;

        // Structure view
        const structureView = document.createElement('div');
        structureView.style.cssText = `
            padding: 16px;
            display: block;
        `;

        const renderStructureView = () => {
            structureView.innerHTML = '';
            if (!hasExpectedShape(parsedValue)) return;
            if (isArray) {
                this.renderArrayStructureEditor(structureView, parsedValue, metadata, structDefinitions, structDefinitions);
            } else if (isStruct) {
                this.renderStructStructureEditor(structureView, parsedValue, metadata, structSchema, structDefinitions);
            }
        };
        renderStructureView();

        content.appendChild(structureView);

        // Text view (JSON editor)
        const textView = document.createElement('div');
        textView.style.cssText = `
            padding: 16px;
            display: none;
        `;

        const textarea = document.createElement('textarea');
        textarea.style.cssText = `
            width: 100%;
            height: 100%;
            min-height: 400px;
            padding: 12px;
            background-color: var(--color-bg-surface);
            border: 1px solid var(--color-border);
            border-radius: 3px;
            color: var(--color-text);
            font-family: 'Consolas', 'Monaco', monospace;
            font-size: 12px;
            resize: none;
            box-sizing: border-box;
        `;
        textarea.value = hasExpectedShape(parsedValue)
            ? JSON.stringify(parsedValue, null, 2)
            : String(parsedValue ?? '');
        textView.appendChild(textarea);

        content.appendChild(textView);
        modal.appendChild(content);

        const applyTextValue = () => {
            try {
                const nextValue = JSON.parse(textarea.value);
                if (isArray && !Array.isArray(nextValue)) throw new Error('Expected an array');
                if (isStruct && (!nextValue || typeof nextValue !== 'object' || Array.isArray(nextValue))) {
                    throw new Error('Expected an object');
                }
                parsedValue = nextValue;
                return true;
            } catch (error) {
                if (allowRawText) {
                    parsedValue = textarea.value;
                    return true;
                }
                RRDialog.alert(this._tt('Invalid JSON format. Please fix the syntax errors.'), { title: this._tt('Plugin Manager'), kind: 'warning' });
                return false;
            }
        };

        // Tab switching
        structureTab.addEventListener('click', () => {
            if (textView.style.display !== 'none') {
                if (!applyTextValue()) return;
                if (!hasExpectedShape(parsedValue)) {
                    RRDialog.alert(this._tt('Invalid JSON format. Please fix the syntax errors.'), { title: this._tt('Plugin Manager'), kind: 'warning' });
                    return;
                }
                renderStructureView();
            }
            structureTab.style.backgroundColor = 'var(--color-bg-input)';
            structureTab.style.color = 'var(--color-text)';
            textTab.style.backgroundColor = 'transparent';
            textTab.style.color = 'var(--color-text-muted)';
            structureView.style.display = 'block';
            textView.style.display = 'none';
            structureTab.setAttribute?.('aria-selected', 'true');
            textTab.setAttribute?.('aria-selected', 'false');
        });

        textTab.addEventListener('click', () => {
            textTab.style.backgroundColor = 'var(--color-bg-input)';
            textTab.style.color = 'var(--color-text)';
            structureTab.style.backgroundColor = 'transparent';
            structureTab.style.color = 'var(--color-text-muted)';
            structureView.style.display = 'none';
            textView.style.display = 'block';
            structureTab.setAttribute?.('aria-selected', 'false');
            textTab.setAttribute?.('aria-selected', 'true');

            // Update textarea with current structure data
            textarea.value = hasExpectedShape(parsedValue)
                ? JSON.stringify(parsedValue, null, 2)
                : String(parsedValue ?? '');
        });

        if (allowRawText) {
            structureTab.style.backgroundColor = 'transparent';
            structureTab.style.color = 'var(--color-text-muted)';
            textTab.style.backgroundColor = 'var(--color-bg-input)';
            textTab.style.color = 'var(--color-text)';
            structureView.style.display = 'none';
            textView.style.display = 'block';
        }

        // Description
        if (metadata.desc) {
            const descDiv = document.createElement('div');
            descDiv.style.cssText = `
                padding: 12px 16px;
                background-color: var(--color-bg-list-item);
                border-top: 1px solid var(--color-border);
                color: var(--color-text-muted);
                font-size: 11px;
                line-height: 1.4;
                flex-shrink: 0;
            `;
            descDiv.textContent = metadata.desc;
            modal.appendChild(descDiv);
        }

        // Footer
        const footer = document.createElement('div');
        footer.style.cssText = `
            padding: 12px 16px;
            background-color: var(--color-bg-panel);
            border-top: 1px solid var(--color-border);
            border-bottom-left-radius: 8px;
            border-bottom-right-radius: 8px;
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            flex-shrink: 0;
        `;

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = this._tt('Cancel');
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.addEventListener('click', closeModal);
        footer.appendChild(cancelBtn);

        const saveBtn = document.createElement('button');
        saveBtn.textContent = this._tt('OK');
        saveBtn.className = 'rr-button-primary';
        saveBtn.addEventListener('mouseenter', () => { saveBtn.style.backgroundColor = 'var(--color-accent-muted)'; });
        saveBtn.addEventListener('mouseleave', () => { saveBtn.style.backgroundColor = 'var(--color-accent)'; });
        saveBtn.addEventListener('click', () => {
            // Update from text view if active
            if (textView.style.display !== 'none') {
                if (!applyTextValue()) return;
            }

            const serialized = this.serializeComplexPluginParameter(parsedValue, metadata, structDefinitions);
            if (!generalized) {
                if (!plugin.parameters) plugin.parameters = {};
                plugin.parameters[key] = serialized;
            }
            closeModal();

            if (generalized) {
                if (typeof options.onCommit === 'function') options.onCommit(serialized);
            } else if (onSave) {
                onSave(parsedValue);
            } else {
                // Refresh the details view (only for top-level edits)
                this.renderPluginDetails(plugin);
            }
        });
        footer.appendChild(saveBtn);

        modal.appendChild(footer);

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        // Close on click outside
        overlay.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });
        overlay.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeModal();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = Array.from(modal.querySelectorAll(
                'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )).filter(element => element.offsetParent !== null);
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });
        closeBtn.focus?.();
    }

    /**
     * Show nested struct editor (simplified version without plugin file reading)
     * @param {string} fieldName - The field name
     * @param {*} value - The current value
     * @param {Object} fieldSchema - The field schema
     * @param {Function} onSave - Callback when saved
     */
    showNestedStructEditor(fieldName, value, fieldSchema, onSave, suppliedStructDefinitions = {}) {
        const isArray = String(fieldSchema.type || '').includes('[]');
        const structName = this.getStructName(fieldSchema.type);
        if (!structName && !isArray) {
            RRDialog.alert(this._tt('Invalid struct type:') + ' ' + fieldSchema.type, { title: this._tt('Plugin Manager'), kind: 'error' });
            return;
        }

        let structDefinitions = suppliedStructDefinitions || {};
        let structSchema = structName ? structDefinitions[structName] || null : null;
        if (structName && !structSchema) {
            const currentProject = this.projectController.getCurrentProject();
            const projectPath = currentProject.path;
            for (const pluginName of this.availablePlugins) {
                try {
                    const pluginPath = this.path.join(this.pluginDir(projectPath), `${pluginName}.js`);
                    if (this.fs.existsSync(pluginPath)) {
                        const defs = this.parseStructDefinitions(this.fs.readFileSync(pluginPath, 'utf8'));
                        if (defs[structName]) {
                            structSchema = defs[structName];
                            structDefinitions = defs;
                            break;
                        }
                    }
                } catch (error) {
                    // Skip unreadable plugin files while resolving legacy callers.
                }
            }
        }

        if (structName && !structSchema) {
            RRDialog.alert(this._tt('Could not find struct definition for:') + ' ' + structName, { title: this._tt('Plugin Manager'), kind: 'error' });
            return;
        }

        const decodedValue = typeof value === 'string'
            ? this.deserializeComplexPluginParameter(value, fieldSchema, structDefinitions)
            : value;
        const parsedValue = this.clonePluginValue(decodedValue ?? (isArray ? [] : {}));
        const hasExpectedShape = isArray
            ? Array.isArray(parsedValue)
            : Boolean(parsedValue && typeof parsedValue === 'object' && !Array.isArray(parsedValue));
        if (!hasExpectedShape) {
            this.showComplexParameterEditor({
                key: fieldName,
                value,
                schema: fieldSchema,
                structDefinitions,
                zIndex: 10009,
                onCommit: serialized => onSave(
                    this.deserializeComplexPluginParameter(serialized, fieldSchema, structDefinitions)
                )
            });
            return;
        }

        // Create modal overlay
        const overlay = document.createElement('div');
        overlay.className = 'plugin-manager-child-modal';
        overlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.9);
            display: flex;
            justify-content: center;
            align-items: center;
            z-index: 10007;
        `;

        const modal = document.createElement('div');
        modal.style.cssText = `
            background-color: var(--color-bg-surface);
            border: 1px solid var(--color-border);
            border-radius: 8px;
            width: 80%;
            max-width: 900px;
            height: 70vh;
            max-height: 600px;
            display: flex;
            flex-direction: column;
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
        `;

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header rr-plugin-dialog-header';
        header.style.cssText = `
            padding: 12px 16px;
            border-bottom: 1px solid var(--color-border);
            border-top-left-radius: 8px;
            border-top-right-radius: 8px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-shrink: 0;
        `;

        const title = document.createElement('h3');
        title.textContent = fieldSchema.text || fieldName;
        title.style.cssText = 'margin: 0; color: var(--color-text-strong); font-size: 16px;';
        header.appendChild(title);

        const closeBtn = document.createElement('button');
        closeBtn.textContent = '×';
        closeBtn.style.cssText = `
            background: none;
            border: none;
            color: var(--color-text-muted);
            font-size: 24px;
            cursor: pointer;
            padding: 0;
            width: 30px;
            height: 30px;
            line-height: 1;
        `;
        closeBtn.addEventListener('click', () => overlay.remove());
        closeBtn.addEventListener('mouseenter', () => closeBtn.style.color = 'var(--color-text-strong)');
        closeBtn.addEventListener('mouseleave', () => closeBtn.style.color = 'var(--color-text-muted)');
        header.appendChild(closeBtn);

        modal.appendChild(header);

        // Content area
        const content = document.createElement('div');
        content.className = 'rr-accent-scrollbar';
        content.style.cssText = `
            flex: 1;
            overflow-y: auto;
            padding: 16px;
            background-color: var(--color-bg-surface);
            min-height: 0;
        `;

        if (isArray) {
            this.renderArrayStructureEditor(content, parsedValue, fieldSchema, structDefinitions, structDefinitions);
        } else {
            this.renderStructStructureEditor(content, parsedValue, fieldSchema, structSchema, structDefinitions);
        }

        modal.appendChild(content);

        // Description
        if (fieldSchema.desc) {
            const descDiv = document.createElement('div');
            descDiv.style.cssText = `
                padding: 12px 16px;
                background-color: var(--color-bg-list-item);
                border-top: 1px solid var(--color-border);
                color: var(--color-text-muted);
                font-size: 11px;
                line-height: 1.4;
                flex-shrink: 0;
            `;
            descDiv.textContent = fieldSchema.desc;
            modal.appendChild(descDiv);
        }

        // Footer
        const footer = document.createElement('div');
        footer.style.cssText = `
            padding: 12px 16px;
            background-color: var(--color-bg-panel);
            border-top: 1px solid var(--color-border);
            border-bottom-left-radius: 8px;
            border-bottom-right-radius: 8px;
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            flex-shrink: 0;
        `;

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = this._tt('Cancel');
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.addEventListener('click', () => overlay.remove());
        footer.appendChild(cancelBtn);

        const saveBtn = document.createElement('button');
        saveBtn.textContent = this._tt('OK');
        saveBtn.className = 'rr-button-primary';
        saveBtn.addEventListener('mouseenter', () => { saveBtn.style.backgroundColor = 'var(--color-accent-muted)'; });
        saveBtn.addEventListener('mouseleave', () => { saveBtn.style.backgroundColor = 'var(--color-accent)'; });
        saveBtn.addEventListener('click', () => {
            overlay.remove();
            onSave(parsedValue);
        });
        footer.appendChild(saveBtn);

        modal.appendChild(footer);

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        // Close on click outside
        overlay.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });
    }

    /**
     * Render array structure editor (table with rows)
     */
    renderArrayStructureEditor(container, arrayData, metadata, structDefinitions = {}, allStructDefinitions = {}) {
        // Parse struct type from metadata if it's struct<Name>[]
        let structType = null;
        let structSchema = null;
        const parsedStructType = this.getStructName(metadata.type);
        if (parsedStructType && String(metadata.type).includes('[]')) {
            structType = parsedStructType;
            structSchema = structDefinitions[structType] || null;
        }
        const refresh = () => {
            container.innerHTML = '';
            this.renderArrayStructureEditor(container, arrayData, metadata, structDefinitions, allStructDefinitions);
        };
        let dragState = null;

        // Create table header
        const table = document.createElement('div');
        table.className = 'rr-plugin-array-table';
        table.style.cssText = `
            display: flex;
            flex-direction: column;
            gap: 2px;
            padding: 3px;
            background-color: var(--color-bg-panel);
            border: 1px solid var(--color-border-input);
            border-radius: var(--radius-md);
        `;

        const clearDropIndicators = () => {
            table.querySelectorAll('[data-array-drop-position]').forEach(element => {
                element.removeAttribute('data-array-drop-position');
                element.style.boxShadow = '';
            });
        };

        // Header row
        const headerRow = document.createElement('div');
        headerRow.className = 'rr-plugin-array-header';
        headerRow.style.cssText = `
            display: grid;
            grid-template-columns: 40px minmax(0, 1fr) auto;
            background-color: var(--color-bg-toolbar);
            font-weight: bold;
            color: var(--color-text-strong);
            font-size: 12px;
        `;

        const indexHeader = document.createElement('div');
        indexHeader.style.cssText = 'padding:8px 4px;border-right:1px solid var(--color-border);text-align:center;box-sizing:border-box;';
        indexHeader.textContent = '#';
        headerRow.appendChild(indexHeader);

        const valueHeader = document.createElement('div');
        valueHeader.style.cssText = 'padding: 8px;';
        valueHeader.textContent = this._tt('Value');
        headerRow.appendChild(valueHeader);

        const actionsHeader = document.createElement('div');
        actionsHeader.style.cssText = 'min-width:150px;';
        headerRow.appendChild(actionsHeader);

        table.appendChild(headerRow);

        // Data rows
        arrayData.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'rr-plugin-array-row';
            const rowBackground = index % 2 === 0
                ? 'var(--color-bg-list-item)'
                : 'var(--color-bg-list-item-alt)';
            row.style.cssText = `
                display: grid;
                grid-template-columns: 40px minmax(0, 1fr) auto;
                align-items: center;
                min-height: 36px;
                background-color: ${rowBackground};
                border-left: 3px solid transparent;
                transition: background-color var(--ease-fast), opacity var(--ease-fast);
            `;
            row.dataset.arrayRowIndex = index;
            row.addEventListener('mouseenter', () => {
                if (!dragState) row.style.backgroundColor = 'var(--color-bg-hover)';
            });
            row.addEventListener('mouseleave', () => {
                row.style.backgroundColor = rowBackground;
            });

            const indexCell = document.createElement('div');
            indexCell.className = 'rr-plugin-array-index';
            indexCell.style.cssText = 'align-self:stretch;display:flex;align-items:center;justify-content:center;padding:8px 4px;border-right:1px solid var(--color-border);color:var(--color-text-muted);font-size:11px;user-select:none;';
            indexCell.textContent = index + 1;
            row.draggable = true;
            row.style.cursor = 'grab';
            row.addEventListener('dragstart', event => {
                dragState = { fromIndex: index, toIndex: index };
                row.style.opacity = '0.45';
                row.style.cursor = 'grabbing';
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', String(index));
            });
            row.addEventListener('dragend', () => {
                row.style.opacity = '1';
                row.style.cursor = 'grab';
                dragState = null;
                clearDropIndicators();
            });
            row.appendChild(indexCell);

            row.addEventListener('dragover', event => {
                if (!dragState) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                const bounds = row.getBoundingClientRect();
                const insertBefore = event.clientY < bounds.top + bounds.height / 2;
                dragState.toIndex = insertBefore ? index : index + 1;
                clearDropIndicators();
                row.dataset.arrayDropPosition = insertBefore ? 'before' : 'after';
                row.style.boxShadow = insertBefore
                    ? 'inset 0 2px 0 var(--color-accent)'
                    : 'inset 0 -2px 0 var(--color-accent)';
            });
            row.addEventListener('drop', event => {
                event.preventDefault();
                if (!dragState) return;
                const fromIndex = dragState.fromIndex;
                let toIndex = dragState.toIndex;
                if (fromIndex < toIndex) toIndex--;
                dragState = null;
                clearDropIndicators();
                if (this.moveArrayElement(arrayData, fromIndex, toIndex)) refresh();
            });

            const valueCell = document.createElement('div');
            valueCell.className = 'rr-plugin-array-value';
            valueCell.style.cssText = 'padding:8px;color:var(--color-text);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            if (item && typeof item === 'object' && !Array.isArray(item)) {
                const preferredKey = ['Name', 'name', 'Text', 'text', 'Title', 'title']
                    .find(key => item[key] !== undefined && item[key] !== '');
                const firstReadableKey = Object.keys(structSchema || {}).find(key =>
                    !/^---.*---$/.test(key) && item[key] !== undefined && typeof item[key] !== 'object'
                );
                const displayKey = preferredKey || firstReadableKey;
                valueCell.textContent = displayKey
                    ? this.describeStructFieldValue(item[displayKey], (structSchema || {})[displayKey])
                    : `${structType || this._tt('Element')} ${index + 1}`;
            } else {
                valueCell.textContent = String(item);
            }
            const editElement = () => {
                this.showArrayElementEditor(arrayData, index, metadata, structSchema, allStructDefinitions, () => {
                    refresh();
                });
            };
            row.title = this._tt('Edit');
            row.addEventListener('dblclick', event => {
                if (event.target.closest('button')) return;
                editElement();
            });
            row.appendChild(valueCell);

            const actions = document.createElement('div');
            actions.className = 'rr-plugin-array-actions';
            actions.style.cssText = 'display:flex;gap:4px;padding:4px 6px;';
            const makeAction = (label, title, action, disabled = false) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = label;
                button.title = title;
                button.className = 'rr-btn-chip';
                button.disabled = disabled;
                button.style.cssText = 'padding:3px 7px;min-width:26px;font-size:11px;';
                button.addEventListener('click', action);
                return button;
            };
            actions.appendChild(makeAction('↑', this._tt('Move up'), () => {
                if (this.moveArrayElement(arrayData, index, index - 1)) refresh();
            }, index === 0));
            actions.appendChild(makeAction('↓', this._tt('Move down'), () => {
                if (this.moveArrayElement(arrayData, index, index + 1)) refresh();
            }, index === arrayData.length - 1));
            actions.appendChild(makeAction(this._tt('Edit'), this._tt('Edit'), editElement));
            actions.appendChild(makeAction('×', this._tt('Delete'), async () => {
                const element = arrayData[index];
                const confirmed = await RRDialog.confirm(this._tt('Delete this element?'), {
                    title: this._tt('Delete Element'), ok: this._tt('Delete'), danger: true
                });
                // The question was about the element in this row when it was asked.
                if (!confirmed || arrayData[index] !== element) return;
                arrayData.splice(index, 1);
                refresh();
            }));
            row.appendChild(actions);

            table.appendChild(row);
        });

        container.appendChild(table);

        // Add button
        const addButton = document.createElement('button');
        addButton.textContent = this._tt('+ Add Element');
        addButton.style.cssText = `
            margin-top: 12px;
            padding: 8px 16px;
            background-color: var(--color-accent);
            color: var(--color-accent-on);
            border: 1px solid var(--color-accent);
            border-radius: 3px;
            cursor: pointer;
            font-size: 12px;
            font-weight: bold;
        `;
        addButton.addEventListener('mouseenter', () => { addButton.style.backgroundColor = 'var(--color-accent-muted)'; });
        addButton.addEventListener('mouseleave', () => { addButton.style.backgroundColor = 'var(--color-accent)'; });
        addButton.addEventListener('click', () => {
            // An audio file[] adds straight from the picker: one click, not add-then-edit.
            if (!structType && metadata && metadata.type === 'file[]' && metadata.dir && this.isAudioDir(metadata.dir)) {
                const opened = this.openAudioPicker(metadata.dir, '', name => {
                    if (!name) return; // (None) adds nothing
                    arrayData.push(name);
                    refresh();
                });
                if (opened) return;
            }
            // Add new element
            const newElement = structType ? this.createDefaultStructValue(structSchema, allStructDefinitions) : '';
            arrayData.push(newElement);

            refresh();
        });
        container.appendChild(addButton);
    }

    moveArrayElement(arrayData, fromIndex, toIndex) {
        if (!Array.isArray(arrayData)
            || fromIndex < 0 || fromIndex >= arrayData.length
            || toIndex < 0 || toIndex >= arrayData.length
            || fromIndex === toIndex) {
            return false;
        }
        const [moved] = arrayData.splice(fromIndex, 1);
        arrayData.splice(toIndex, 0, moved);
        return true;
    }

    /**
     * Render struct structure editor (name-value table)
     */
    renderStructStructureEditor(container, structData, metadata, structSchema = null, allStructDefinitions = {}) {
        // If we don't have a schema, fall back to simple editing
        if (!structSchema || Object.keys(structSchema).length === 0) {
            this.renderStructStructureEditorSimple(container, structData);
            return;
        }

        // Create table
        const table = document.createElement('div');
        table.className = 'rr-plugin-struct-table';
        table.style.cssText = `
            display: flex;
            flex-direction: column;
            gap: 2px;
            padding: 3px;
            background-color: var(--color-bg-panel);
            border: 1px solid var(--color-border-input);
            border-radius: var(--radius-md);
        `;

        // Header row
        const headerRow = document.createElement('div');
        headerRow.className = 'rr-plugin-struct-header';
        headerRow.style.cssText = `
            display: grid;
            grid-template-columns: minmax(180px, 36%) minmax(0, 1fr);
            background-color: var(--color-bg-toolbar);
            font-weight: bold;
            color: var(--color-text-strong);
            font-size: 12px;
        `;

        const nameHeader = document.createElement('div');
        nameHeader.style.cssText = 'padding: 8px; border-right: 1px solid var(--color-border);';
        nameHeader.textContent = this._tt('Name');
        headerRow.appendChild(nameHeader);

        const valueHeader = document.createElement('div');
        valueHeader.style.cssText = 'padding: 8px;';
        valueHeader.textContent = this._tt('Value');
        headerRow.appendChild(valueHeader);

        table.appendChild(headerRow);

        const schemaValues = Object.fromEntries(Object.keys(structSchema).map(key => [key, structData[key]]));
        const nodes = this.organizeParametersHierarchically(schemaValues, structSchema);
        let fieldRowIndex = 0;
        const renderNodes = (items, depth = 0) => {
            for (const node of items) {
                const fieldName = node.key;
                const fieldSchema = structSchema[fieldName] || {};
                const groupMatch = fieldName.match(/^---\s*(.*?)\s*---$/);
                const isSeparator = this.isPluginParameterSeparator(fieldName, fieldSchema);
                const isGroup = this.isPluginParameterGroupHeader(
                    fieldName, fieldSchema, Boolean(node.children && node.children.length)
                ) && !isSeparator;
                const row = document.createElement('div');

                if (isSeparator) {
                    row.style.cssText = `
                        margin: 8px 10px 4px ${10 + depth * 16}px;
                        padding: 0;
                        border-bottom: 1px solid var(--color-border);
                    `;
                    table.appendChild(row);
                } else if (isGroup) {
                    row.className = 'lit-section-header rr-plugin-struct-group';
                    row.style.cssText = `
                        padding: 7px 10px 7px ${10 + depth * 16}px;
                        color: var(--color-text-strong);
                        border-left: 3px solid var(--color-accent);
                        font-size: 11px;
                        font-weight: bold;
                        text-transform: uppercase;
                        letter-spacing: 0.5px;
                    `;
                    row.textContent = fieldSchema.text || groupMatch?.[1] || fieldName;
                    table.appendChild(row);
                } else {
                    row.className = 'rr-plugin-struct-row';
                    row.style.cssText = `
                        display: grid;
                        grid-template-columns: minmax(180px, 36%) minmax(0, 1fr);
                        align-items: start;
                        background-color: ${fieldRowIndex++ % 2 === 0 ? 'var(--color-bg-list-item)' : 'var(--color-bg-list-item-alt)'};
                    `;

                    const nameCell = document.createElement('div');
                    nameCell.className = 'rr-plugin-struct-name';
                    nameCell.style.cssText = `padding:8px 8px 8px ${8 + depth * 16}px;border-right:1px solid var(--color-border);color:var(--color-text-strong);font-size:11px;line-height:1.35;`;
                    nameCell.textContent = fieldSchema.text || fieldName;
                    if (fieldSchema.desc) nameCell.title = fieldSchema.desc;
                    row.appendChild(nameCell);

                    const valueCell = document.createElement('div');
                    valueCell.className = 'rr-plugin-struct-value';
                    valueCell.style.cssText = 'padding:8px;min-width:0;';
                    const currentValue = structData[fieldName] !== undefined
                        ? structData[fieldName]
                        : this.deserializeStructFieldValue(fieldSchema.default, fieldSchema, allStructDefinitions);
                    valueCell.appendChild(this.createStructFieldInput(
                        fieldName,
                        currentValue,
                        fieldSchema,
                        structData,
                        allStructDefinitions
                    ));
                    row.appendChild(valueCell);
                    table.appendChild(row);
                }

                if (node.children?.length) renderNodes(node.children, depth + 1);
            }
        };
        renderNodes(nodes);

        container.appendChild(table);
    }

    /**
     * Create input field for a struct field based on its schema
     */
    pluginWidgetContext() {
        const options = {
            projectController: this.projectController,
            database: this.projectController?.databaseManager,
            fs: this.fs,
            path: this.path,
            tt: text => this._tt(text),
            zIndex: 10010
        };
        return typeof RRPluginParamWidgets !== 'undefined' && RRPluginParamWidgets.buildContext
            ? RRPluginParamWidgets.buildContext(options)
            : options;
    }

    /**
     * Give a text field the message control characters it already accepts.
     *
     * Returns the wrapper to append in the field's place -- or the field
     * itself, unchanged, if the shared widget module is not present.
     */
    decorateTextCodes(field) {
        return typeof RRPluginParamWidgets !== 'undefined' && RRPluginParamWidgets.attachTextCodes
            ? RRPluginParamWidgets.attachTextCodes(field, this.pluginWidgetContext())
            : field;
    }

    describeStructFieldValue(value, fieldSchema) {
        const refs = typeof RRPluginDataRefs !== 'undefined' ? RRPluginDataRefs : null;
        const context = this.pluginWidgetContext();
        if (refs && fieldSchema && refs.isRefType(fieldSchema.type)
                && !String(fieldSchema.type || '').endsWith('[]')
                && (value === null || typeof value !== 'object')
                && refs.hasEntries(fieldSchema.type, context.database)) {
            return refs.describe(fieldSchema.type, context.database, value, {
                none: this._tt('(None)'),
                unnamed: this._tt('Unnamed'),
                missing: this._tt('(missing)'),
                editorName: context.editorName,
                editorNameFirst: context.editorNameFirst
            });
        }
        return String(value);
    }

    /** Absolute path of the open project's IconSet.png, or null without a project. */
    iconSetPath() {
        const project = this.projectController && typeof this.projectController.getCurrentProject === 'function'
            ? this.projectController.getCurrentProject() : null;
        return project && project.path && window.RRIconPicker
            ? window.RRIconPicker.iconSetPathFor(project.path) : null;
    }

    /**
     * Field for an `@type icon` value: preview, index, and a Change... button
     * that opens the shared IconSet picker. `onChange` receives the index as
     * a string, the shape every other parameter input writes.
     */
    createIconInput(value, onChange, inputStyle) {
        if (!window.RRIconPicker) {
            const input = document.createElement('input');
            input.type = 'text';
            input.value = String(value ?? '');
            input.style.cssText = inputStyle || '';
            input.addEventListener('change', e => onChange(e.target.value));
            return input;
        }
        return window.RRIconPicker.createField({
            value,
            iconSetPath: this.iconSetPath(),
            onChange,
            inputStyle,
            zIndex: 10010
        });
    }

    /** `@dir audio/...` (any slash style, optional trailing slash). */
    isAudioDir(dir) {
        return /^\.?[\\/]?audio([\\/]|$)/i.test(String(dir || '').trim());
    }

    /** 'SE' for audio/se/, 'BGM' for audio/bgm, '' for audio itself. */
    audioFolderLabel(dir) {
        const match = String(dir || '').match(/audio[\\/]+([A-Za-z]+)/);
        return match ? match[1].toUpperCase() : '';
    }

    /**
     * Open the shared audio picker over the project's `dir`; `onPick`
     * receives the extensionless name with any subfolder prefix
     * (`battle/hits/sword1`), which is what the runtime resolves.
     */
    openAudioPicker(dir, currentValue, onPick) {
        if (typeof RRAudioPickerModal === 'undefined') return false;
        const project = this.projectController.getCurrentProject();
        if (!project || !project.path) return false;
        let files = [];
        try {
            const dirPath = this.path.join(project.path, dir);
            if (this.fs.existsSync(dirPath)) {
                files = RRAssetFiles.listUnique(dirPath, RRAssetFiles.AUDIO_EXTENSIONS);
            }
        } catch (e) {
            console.warn('Could not scan directory:', dir, e);
        }
        RRAudioPickerModal.open({
            title: 'Select Audio File',
            folderLabel: this.audioFolderLabel(dir),
            files,
            selected: currentValue || '',
            levels: null,
            previewLevels: { volume: 90, pitch: 100, pan: 0 },
            loopDefault: false,
            zIndex: 10010,
            onOk: result => onPick(result.name)
        });
        return true;
    }

    /**
     * Field for an `@type file` value under `dir`. Audio folders get a name
     * box with a Browse... button that opens the audio picker (audition
     * included); other folders get a dropdown of the files found there.
     */
    createFileInput(value, dir, onChange, inputStyle) {
        const current = value == null ? '' : String(value);
        if (this.isAudioDir(dir) && typeof RRAudioPickerModal !== 'undefined') {
            const row = document.createElement('div');
            row.className = 'rr-file-field';
            row.style.cssText = 'display:flex;gap:6px;align-items:center;min-width:0;';
            const input = document.createElement('input');
            input.type = 'text';
            input.value = current;
            input.placeholder = dir;
            input.style.cssText = (inputStyle || '') + 'flex:1;min-width:0;';
            input.addEventListener('change', e => onChange(e.target.value));
            const browse = document.createElement('button');
            browse.type = 'button';
            browse.textContent = this._tt('Browse...');
            browse.className = 'rr-btn-browse';
            browse.addEventListener('click', () => {
                this.openAudioPicker(dir, input.value, name => {
                    input.value = name;
                    onChange(name);
                });
            });
            row.appendChild(input);
            row.appendChild(browse);
            return row;
        }

        const select = document.createElement('select');
        select.style.cssText = inputStyle || '';
        const noneOpt = document.createElement('option');
        noneOpt.value = '';
        noneOpt.textContent = this._tt('(none)');
        noneOpt.selected = !current;
        select.appendChild(noneOpt);
        let listed = false;
        try {
            const project = this.projectController.getCurrentProject();
            const dirPath = this.path.join(project.path, dir);
            if (this.fs.existsSync(dirPath)) {
                const imageExts = ['.png', '.jpg', '.jpeg', '.webp', '.jxl', '.bmp', '.apng'];
                // A folder other than img/ or audio/ (movies, effects, fonts, data) lists its own files: every one.
                const validExts = String(dir).includes('img') ? imageExts : String(dir).includes('audio') ? RRAssetFiles.AUDIO_EXTENSIONS : [];
                for (const fileName of RRAssetFiles.listNames(dirPath, validExts)) {
                    const opt = document.createElement('option');
                    opt.value = fileName;
                    opt.textContent = fileName;
                    opt.selected = current === fileName;
                    if (opt.selected) listed = true;
                    select.appendChild(opt);
                }
            }
        } catch (e) {
            console.warn('Could not scan directory:', dir, e);
        }
        if (current && !listed) {
            // A saved name the folder no longer holds stays visible and selected.
            const opt = document.createElement('option');
            opt.value = current;
            opt.textContent = current;
            opt.selected = true;
            select.appendChild(opt);
        }
        select.addEventListener('change', e => onChange(e.target.value));
        return select;
    }

    createStructFieldInput(fieldName, value, fieldSchema, structData, allStructDefinitions = {}) {
        const type = fieldSchema.type;

        const choiceWidget = typeof RRPluginParamWidgets !== 'undefined'
            ? RRPluginParamWidgets.create({
                schema: fieldSchema,
                value,
                onChange: newValue => { structData[fieldName] = newValue; },
                context: this.pluginWidgetContext(),
                inputStyle: 'width:100%;padding:4px 8px;background-color:var(--color-bg-input);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:3px;box-sizing:border-box;font-size:11px;'
            })
            : null;
        if (choiceWidget) return choiceWidget;

        // Handle boolean
        if (type === 'boolean') {
            const select = document.createElement('select');
            select.style.cssText = `
                width: 100%;
                padding: 4px 8px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                font-size: 11px;
            `;

            const trueOpt = document.createElement('option');
            trueOpt.value = 'true';
            trueOpt.textContent = fieldSchema.on || 'true';
            trueOpt.selected = value === 'true' || value === true;

            const falseOpt = document.createElement('option');
            falseOpt.value = 'false';
            falseOpt.textContent = fieldSchema.off || 'false';
            // Anything but true reads as false in a plugin (no value, no @default): show what it gets.
            falseOpt.selected = value !== 'true' && value !== true;

            select.appendChild(trueOpt);
            select.appendChild(falseOpt);

            select.addEventListener('change', (e) => {
                structData[fieldName] = e.target.value;
            });

            return select;
        }

        // Handle number
        if (type === 'number') {
            const input = document.createElement('input');
            input.type = 'number';
            // An optional field is left empty and says so, rather than reading
            // as a 0 somebody typed -- see deserializeStructFieldValue.
            const optional = fieldSchema.default === null;
            const empty = value === '' || value === null || value === undefined;
            input.value = empty ? (optional ? '' : 0) : value;
            if (optional) input.placeholder = this._tt('(unset)');
            if (fieldSchema.min !== null) input.min = fieldSchema.min;
            if (fieldSchema.max !== null) input.max = fieldSchema.max;
            input.style.cssText = `
                width: 100%;
                padding: 4px 8px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                font-size: 11px;
            `;
            input.addEventListener('change', (e) => {
                structData[fieldName] = e.target.value;
            });
            return input;
        }

        // Handle nested structs and arrays with the same structured list editor.
        if (type && (type.includes('struct<') || type.includes('[]'))) {
            const button = document.createElement('button');
            button.textContent = `${this._tt('Edit')} ${fieldSchema.text || fieldName}...`;
            button.style.cssText = `
                padding: 6px 12px;
                background-color: var(--color-accent);
                color: var(--color-accent-on);
                border: 1px solid var(--color-accent);
                border-radius: 3px;
                cursor: pointer;
                font-size: 11px;
                font-weight: bold;
            `;
            button.addEventListener('mouseenter', () => { button.style.backgroundColor = 'var(--color-accent-muted)'; });
            button.addEventListener('mouseleave', () => { button.style.backgroundColor = 'var(--color-accent)'; });
            button.addEventListener('click', (e) => {
                // Open nested struct editor
                // Get the current value or initialize as empty object
                // An empty value is an empty list for a list type (`|| {}` turned it into an object, which opened as
                // "[object Object]" and was saved as that text), and an empty struct otherwise.
                const stored = structData[fieldName];
                const currentValue = stored !== undefined && stored !== null && stored !== '' ? stored : (String(type).endsWith('[]') ? [] : {});

                // We need to pass the struct definitions and avoid re-reading the plugin file
                // So we'll handle nested structs differently - without loading from file
                this.showNestedStructEditor(
                    fieldName,
                    currentValue,
                    fieldSchema,
                    (newValue) => {
                        // Update the parent struct with the new value
                        structData[fieldName] = newValue;
                    },
                    allStructDefinitions
                );
            });
            return button;
        }

        if (type === 'note') {
            const textarea = document.createElement('textarea');
            textarea.value = String(value ?? '');
            textarea.rows = 5;
            textarea.style.cssText = `
                width: 100%;
                min-height: 88px;
                padding: 6px 8px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                box-sizing: border-box;
                font-size: 11px;
                line-height: 1.4;
                font-family: monospace;
                resize: vertical;
            `;
            textarea.addEventListener('change', event => {
                structData[fieldName] = event.target.value;
            });
            return this.decorateTextCodes(textarea);
        }

        const structInputStyle = `
            width: 100%;
            padding: 4px 8px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            box-sizing: border-box;
            font-size: 11px;
        `;
        if (type === 'icon') {
            return this.createIconInput(value, newValue => { structData[fieldName] = newValue; }, structInputStyle);
        }
        if (type === 'file' && fieldSchema.dir) {
            return this.createFileInput(value, fieldSchema.dir, newValue => { structData[fieldName] = newValue; }, structInputStyle);
        }

        // Default: text input
        const input = document.createElement('input');
        input.type = 'text';
        input.value = typeof value === 'object' ? JSON.stringify(value) : String(value || '');
        // Same as the number field above: no @default means the author made the
        // field optional, so an empty box is deliberate and should say so.
        if (fieldSchema.default === null && !input.value) input.placeholder = this._tt('(unset)');
        input.style.cssText = `
            width: 100%;
            padding: 4px 8px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 11px;
        `;
        input.addEventListener('change', (e) => {
            structData[fieldName] = e.target.value;
        });
        return this.decorateTextCodes(input);
    }

    /**
     * Simple struct editor without schema (fallback)
     */
    renderStructStructureEditorSimple(container, structData) {
        // Create table
        const table = document.createElement('div');
        table.style.cssText = `
            display: flex;
            flex-direction: column;
            gap: 1px;
            background-color: var(--color-border);
            border: 1px solid var(--color-border);
        `;

        // Header row
        const headerRow = document.createElement('div');
        headerRow.style.cssText = `
            display: grid;
            grid-template-columns: 200px 1fr;
            background-color: var(--color-bg-input);
            font-weight: bold;
            color: var(--color-text);
            font-size: 12px;
        `;

        const nameHeader = document.createElement('div');
        nameHeader.style.cssText = 'padding: 8px; border-right: 1px solid var(--color-border);';
        nameHeader.textContent = this._tt('Name');
        headerRow.appendChild(nameHeader);

        const valueHeader = document.createElement('div');
        valueHeader.style.cssText = 'padding: 8px;';
        valueHeader.textContent = this._tt('Value');
        headerRow.appendChild(valueHeader);

        table.appendChild(headerRow);

        // Data rows
        for (const [name, value] of Object.entries(structData)) {
            const row = document.createElement('div');
            row.style.cssText = `
                display: grid;
                grid-template-columns: 200px 1fr;
                background-color: var(--color-bg-list-item);
            `;

            const nameCell = document.createElement('div');
            nameCell.style.cssText = 'padding: 8px; border-right: 1px solid var(--color-border); color: var(--color-text-strong); font-size: 11px; font-family: monospace;';
            nameCell.textContent = name;
            row.appendChild(nameCell);

            const valueCell = document.createElement('div');
            valueCell.style.cssText = 'padding: 8px;';

            // Create input based on value type
            const input = document.createElement('input');
            input.type = 'text';
            input.value = typeof value === 'object' ? JSON.stringify(value) : String(value);
            input.style.cssText = `
                width: 100%;
                padding: 4px 8px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                font-size: 11px;
                font-family: monospace;
            `;
            input.addEventListener('change', (e) => {
                // Try to parse as JSON, otherwise use as string
                try {
                    structData[name] = JSON.parse(e.target.value);
                } catch (err) {
                    structData[name] = e.target.value;
                }
            });

            valueCell.appendChild(input);
            row.appendChild(valueCell);

            table.appendChild(row);
        }

        container.appendChild(table);
    }

    /**
     * Show editor for individual array element
     */
    showArrayElementEditor(arrayData, index, parentMetadata, structSchema, allStructDefinitions, onSave) {
        const element = arrayData[index];
        // The fields below write into the element as they change; Cancel puts this copy back.
        const original = element && typeof element === 'object' ? JSON.parse(JSON.stringify(element)) : element;

        // Create mini modal
        const overlay = document.createElement('div');
        overlay.className = 'plugin-manager-child-modal';
        overlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.8);
            display: flex;
            justify-content: center;
            align-items: center;
            z-index: 10007;
        `;

        const modal = document.createElement('div');
        modal.style.cssText = `
            background-color: var(--color-bg-surface);
            border: 1px solid var(--color-border);
            border-radius: 6px;
            width: min(600px, calc(100vw - 24px));
            max-height: 70vh;
            display: flex;
            flex-direction: column;
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
        `;

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header rr-plugin-dialog-header';
        header.style.cssText = `
            padding: 12px 16px;
            border-bottom: 1px solid var(--color-border);
            border-top-left-radius: 6px;
            border-top-right-radius: 6px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        `;

        const title = document.createElement('h3');
        const itemName = element && typeof element === 'object'
            ? (element.Name || element.name || element.Title || element.title)
            : '';
        title.textContent = itemName || `${this._tt('Element')} ${index + 1}`;
        title.style.cssText = 'margin: 0; color: var(--color-text-strong); font-size: 14px;';
        header.appendChild(title);

        const deleteBtn = document.createElement('button');
        deleteBtn.textContent = this._tt('Delete');
        deleteBtn.style.cssText = `
            padding: 4px 12px;
            background-color: var(--color-danger-soft);
            color: var(--color-text-strong);
            border: none;
            border-radius: 3px;
            cursor: pointer;
            font-size: 11px;
        `;
        deleteBtn.addEventListener('click', async () => {
            const element = arrayData[index];
            const confirmed = await RRDialog.confirm(this._tt('Delete this element?'), {
                title: this._tt('Delete Element'), ok: this._tt('Delete'), danger: true
            });
            // The question was about the element this editor shows; the editor may have closed meanwhile.
            if (!confirmed || arrayData[index] !== element || !overlay.isConnected) return;
            arrayData.splice(index, 1);
            overlay.remove();
            onSave();
        });
        header.appendChild(deleteBtn);

        modal.appendChild(header);

        // Content
        const content = document.createElement('div');
        content.className = 'rr-accent-scrollbar';
        content.style.cssText = `
            padding: 16px;
            flex: 1;
            overflow-y: auto;
        `;

        if (typeof element === 'object' && !Array.isArray(element)) {
            // Render struct fields with schema
            this.renderStructStructureEditor(content, element, {}, structSchema, allStructDefinitions);
        } else if (parentMetadata && parentMetadata.type === 'icon[]') {
            const style = 'padding:6px 8px;background-color:var(--color-border);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:3px;font-size:12px;box-sizing:border-box;';
            content.appendChild(this.createIconInput(element, newValue => {
                this.setSimpleArrayElement(arrayData, index, newValue);
            }, style));
        } else if (parentMetadata && typeof parentMetadata.type === 'string'
            && parentMetadata.type.startsWith('file') && parentMetadata.dir) {
            // A file[] element is a filename; offer the folder's picker, not a textarea.
            const style = 'width:100%;padding:6px 8px;background-color:var(--color-border);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:3px;font-size:12px;box-sizing:border-box;';
            content.appendChild(this.createFileInput(element, parentMetadata.dir, newValue => {
                this.setSimpleArrayElement(arrayData, index, newValue);
            }, style));
        } else {
            // Simple value editor
            const input = document.createElement('textarea');
            input.style.cssText = `
                width: 100%;
                height: 200px;
                padding: 8px;
                background-color: var(--color-border);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                font-size: 12px;
                font-family: monospace;
                resize: vertical;
            `;
            input.value = typeof element === 'object' ? JSON.stringify(element, null, 2) : String(element);
            content.appendChild(input);

            input.addEventListener('change', (e) => {
                this.setSimpleArrayElement(arrayData, index, e.target.value);
            });
        }

        modal.appendChild(content);

        // Footer
        const footer = document.createElement('div');
        footer.style.cssText = `
            padding: 12px 16px;
            border-top: 1px solid var(--color-border);
            background-color: var(--color-bg-panel);
            display: flex;
            justify-content: flex-end;
            gap: 8px;
        `;

        const cancel = () => {
            if (!overlay.isConnected) return;
            if (index < arrayData.length) arrayData[index] = original;
            overlay.remove();
        };
        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = this._tt('Cancel');
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.addEventListener('click', cancel);
        footer.appendChild(cancelBtn);

        const okBtn = document.createElement('button');
        okBtn.textContent = this._tt('OK');
        okBtn.className = 'rr-button-primary';
        okBtn.addEventListener('mouseenter', () => { okBtn.style.backgroundColor = 'var(--color-accent-muted)'; });
        okBtn.addEventListener('mouseleave', () => { okBtn.style.backgroundColor = 'var(--color-accent)'; });
        okBtn.addEventListener('click', () => {
            overlay.remove();
            onSave();
        });
        footer.appendChild(okBtn);

        modal.appendChild(footer);
        overlay.appendChild(modal);
        overlay.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            // A dialog opened from this one is on top and answers Escape itself.
            const modals = document.querySelectorAll('.plugin-manager-child-modal');
            if (modals[modals.length - 1] !== overlay) return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
        });
        document.body.appendChild(overlay);
    }

    /**
     * Initialize the plugin manager UI
     */
    init(container) {
        this.container = container;
        this.container.innerHTML = '';
        // Container is the windowContainer which is already positioned and sized in show()
        // Don't overwrite style.cssText — just clear contents and build the UI

        this.createUI();
        this.loadPlugins();
    }

    /**
     * Create the main UI structure
     */
    createUI() {
        // Header / title bar (draggable)
        const header = document.createElement('div');
        header.className = 'rr-modal-header rr-plugin-header';
        header.style.cssText = `
            padding: 8px 16px;
            border-bottom: 1px solid var(--color-border);
            border-top-left-radius: 6px;
            border-top-right-radius: 6px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-shrink: 0;
            cursor: grab;
            user-select: none;
        `;

        const title = document.createElement('h2');
        title.className = 'rr-plugin-title';
        title.textContent = this._tt('Plugin Manager');
        title.style.cssText = 'margin: 0; color: var(--color-text-strong); font-size: 16px; pointer-events: none;';
        header.appendChild(title);

        const buttonContainer = document.createElement('div');
        buttonContainer.className = 'rr-plugin-header-buttons';
        buttonContainer.style.cssText = 'display: flex; gap: 8px; align-items: center;';

        const closeBtn = document.createElement('button');
        closeBtn.className = 'rr-plugin-close';
        closeBtn.textContent = '×';
        closeBtn.style.cssText = `
            background: none;
            border: none;
            color: var(--color-text-muted);
            font-size: 24px;
            cursor: pointer;
            padding: 0;
            width: 30px;
            height: 30px;
            line-height: 1;
        `;
        closeBtn.addEventListener('click', () => this.hide());
        closeBtn.addEventListener('mouseenter', () => closeBtn.style.color = 'var(--color-text-strong)');
        closeBtn.addEventListener('mouseleave', () => closeBtn.style.color = 'var(--color-text-muted)');
        buttonContainer.appendChild(closeBtn);

        header.appendChild(buttonContainer);
        this.container.appendChild(header);

        // Two lists, one window: the game's plugins and the editor's own for this project (owner, 2026-11-22).
        const tabs = document.createElement('div');
        tabs.className = 'rr-plugin-tabs';
        tabs.setAttribute('role', 'tablist');
        for (const [scope, label] of [['game', 'Game Plugins'], ['editor', 'Editor Plugins']]) {
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'rr-plugin-tab';
            tab.dataset.scope = scope;
            tab.setAttribute('role', 'tab');
            tab.textContent = this._tt(label);
            tab.addEventListener('click', () => this.switchScope(scope));
            tabs.appendChild(tab);
        }
        this.container.appendChild(tabs);
        const notice = document.createElement('div');
        notice.className = 'rr-plugin-scope-note';
        const noticeText = document.createElement('span');
        noticeText.textContent = this._tt("Editor plugins change RPG Reactor's editor for this project, not the game. They run with the editor's full access: turn on only the ones you trust. Saving the list runs them again.");
        const openFolder = document.createElement('button');
        openFolder.type = 'button';
        openFolder.className = 'rr-btn-secondary rr-plugin-open-folder';
        openFolder.textContent = this._tt('Open Folder');
        openFolder.addEventListener('click', () => {
            const project = this.projectController.getCurrentProject();
            if (!project?.path) return;
            const dir = this.pluginDir(project.path);
            try { this.fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
            if (typeof nw !== 'undefined' && nw.Shell?.openItem) nw.Shell.openItem(dir);
        });
        notice.append(noticeText, openFolder);
        this.container.appendChild(notice);
        this._scopeTabs = tabs;
        this._scopeNote = notice;
        this._syncScopeTabs();

        // Main content area - split into list and details
        const mainContent = document.createElement('div');
        mainContent.style.cssText = `
            display: flex;
            flex: 1;
            overflow: hidden;
            min-height: 0;
            min-width: 0;
        `;

        // Left side - Plugin list
        const listContainer = document.createElement('div');
        listContainer.style.cssText = `
            width: 340px;
            min-width: 220px;
            border-right: 1px solid var(--color-border);
            display: flex;
            flex-direction: column;
            flex-shrink: 0;
        `;

        const listHeader = document.createElement('div');
        listHeader.className = 'lit-section-header';
        listHeader.style.cssText = `
            padding: 8px 12px;
            border-bottom: 1px solid var(--color-border);
            color: var(--color-text);
            font-weight: bold;
            font-size: 13px;
        `;
        listHeader.textContent = this._tt('Plugins (Load Order)');
        // The browser version has nowhere to run TypeScript's compiler.
        if (typeof RRPluginTypes !== 'undefined' && !(typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web')) {
            listHeader.style.display = 'flex';
            listHeader.style.alignItems = 'center';
            listHeader.style.justifyContent = 'space-between';
            const typesButton = document.createElement('button');
            typesButton.type = 'button';
            typesButton.className = 'rr-btn-chip rr-plugin-types';
            typesButton.textContent = 'TypeScript';
            typesButton.title = this._tt('Set up this project for plugins in TypeScript');
            typesButton.addEventListener('click', () => this.setUpTypeScript());
            listHeader.appendChild(typesButton);
            this._typesButton = typesButton;
            this._syncScopeTabs();
        }
        listContainer.appendChild(listHeader);

        const searchBar = document.createElement('div');
        searchBar.style.cssText = `
            display: flex;
            align-items: center;
            gap: 5px;
            padding: 7px 8px;
            background-color: var(--color-bg-panel);
            border-bottom: 1px solid var(--color-border);
        `;
        const pluginSearchInput = document.createElement('input');
        pluginSearchInput.type = 'text';
        pluginSearchInput.className = 'plugin-list-search-input';
        pluginSearchInput.placeholder = this._tt('Search...');
        pluginSearchInput.setAttribute('aria-label', `${this._tt('Plugins (Load Order)')} ${this._tt('Search...')}`);
        pluginSearchInput.autocomplete = 'off';
        pluginSearchInput.spellcheck = false;
        pluginSearchInput.value = this._pluginFilterQuery;
        pluginSearchInput.style.cssText = `
            flex: 1;
            min-width: 0;
            padding: 5px 7px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: var(--radius-md);
            outline: none;
            font-size: 12px;
            box-sizing: border-box;
        `;
        pluginSearchInput.addEventListener('focus', () => {
            pluginSearchInput.style.borderColor = 'var(--color-accent-border-strong)';
        });
        pluginSearchInput.addEventListener('blur', () => {
            pluginSearchInput.style.borderColor = 'var(--color-border-input)';
        });
        pluginSearchInput.addEventListener('input', () => {
            this._pluginFilterQuery = pluginSearchInput.value;
            this.renderPluginList();
        });
        searchBar.appendChild(pluginSearchInput);

        const clearSearchBtn = document.createElement('button');
        clearSearchBtn.type = 'button';
        clearSearchBtn.textContent = '×';
        clearSearchBtn.title = this._tt('Clear');
        clearSearchBtn.setAttribute('aria-label', clearSearchBtn.title);
        clearSearchBtn.className = 'rr-btn-chip';
        clearSearchBtn.style.cssText = 'width:24px;height:24px;padding:0;font-size:15px;line-height:1;';
        clearSearchBtn.addEventListener('click', () => {
            pluginSearchInput.value = '';
            this._pluginFilterQuery = '';
            this.renderPluginList();
            pluginSearchInput.focus();
        });
        searchBar.appendChild(clearSearchBtn);
        listContainer.appendChild(searchBar);
        this._pluginListSearch = pluginSearchInput;

        this.pluginListContainer = document.createElement('div');
        this.pluginListContainer.className = 'rr-accent-scrollbar rr-plugin-list';
        // Focusable from the first open; the list binding that arrives with
        // the scanned plugins only re-applies this.
        this.pluginListContainer.tabIndex = 0;
        this.pluginListContainer.style.cssText = `
            flex: 1;
            overflow-y: auto;
            background-color: var(--color-bg-surface);
            scrollbar-gutter: stable;
        `;
        listContainer.appendChild(this.pluginListContainer);

        mainContent.appendChild(listContainer);

        // Right side - Plugin details and parameters
        this.detailsContainer = document.createElement('div');
        this.detailsContainer.className = 'plugin-details-container';
        this.detailsContainer.classList.add('rr-accent-scrollbar');
        this.detailsContainer.style.cssText = `
            flex: 1;
            display: flex;
            flex-direction: column;
            overflow-x: hidden;
            overflow-y: auto;
            min-width: 0;
            min-height: 0;
            scrollbar-gutter: stable;
        `;
        mainContent.appendChild(this.detailsContainer);

        this.container.appendChild(mainContent);

        const actionFooter = document.createElement('div');
        actionFooter.className = 'plugin-manager-action-footer';
        actionFooter.style.cssText = `
            padding: 10px 24px 10px 16px;
            border-top: 1px solid var(--color-border);
            background-color: var(--color-bg-panel);
            display: flex;
            justify-content: flex-end;
            align-items: center;
            gap: 8px;
            flex-shrink: 0;
        `;

        const removePluginBtn = document.createElement('button');
        removePluginBtn.type = 'button';
        removePluginBtn.textContent = this._tt('Remove Plugin');
        removePluginBtn.className = 'rr-button-danger rr-plugin-action';
        removePluginBtn.addEventListener('click', () => this._removeSelectedPlugins());
        actionFooter.appendChild(removePluginBtn);
        this._removePluginBtn = removePluginBtn;

        const saveChangesBtn = document.createElement('button');
        saveChangesBtn.type = 'button';
        saveChangesBtn.textContent = this._tt('Save Changes');
        saveChangesBtn.className = 'rr-button-primary rr-plugin-action';
        saveChangesBtn.addEventListener('click', () => this.savePlugins());
        actionFooter.appendChild(saveChangesBtn);

        this.container.appendChild(actionFooter);
        this.updatePluginActionFooter();

        this.renderEmptyDetails();
    }

    /**
     * Resolve the plugins file path for the current project.
     * If the project uses the Reactor corescript (has reactor_main.js), use reactor_plugins.js.
     * Otherwise use plugins.js (standard MV/MZ projects).
     */
    _syncScopeTabs() {
        this._scopeTabs?.querySelectorAll('.rr-plugin-tab').forEach(tab => {
            const on = tab.dataset.scope === this.scope;
            tab.classList.toggle('is-active', on);
            tab.setAttribute('aria-selected', String(on));
        });
        if (this._scopeNote) this._scopeNote.hidden = this.scope !== 'editor';
        if (this._typesButton) this._typesButton.hidden = this.scope === 'editor';   // the types are the game's
    }

    /** The runtime's types, a tsconfig.json and the ts/ folder (PluginTypes.js), then how to build. */
    async setUpTypeScript() {
        const project = this.projectController.getCurrentProject();
        if (!project?.path) return;
        try {
            const { kept } = RRPluginTypes.setUp(this.fs, this.path, project.path);
            const lines = [this._tt('Write plugins in the ts folder. Then run this in the project folder:'), RRPluginTypes.COMMAND];
            if (kept) lines.push(this._tt('Your tsconfig.json was kept.'));
            await RRDialog.alert(lines.join('\n\n'), { title: 'TypeScript' });
        } catch (error) {
            await RRDialog.alert(this._tt('Could not set up TypeScript.') + '\n\n' + (error.message || error), { title: 'TypeScript', kind: 'error' });
        }
    }

    /** Show the other list. Unsaved edits to this one are saved first, or dropped, as the person says. */
    async switchScope(scope) {
        if (scope === this.scope || !['game', 'editor'].includes(scope)) return;
        if (this.isDirty()) {
            const save = await RRDialog.confirm(this._tt('The plugin list has changes that are not saved. Save them before switching?'),
                { title: this._tt('Plugin Manager'), ok: this._tt('Save') });
            if (save && !await this.savePlugins({ quiet: true })) return;
        }
        this.scope = scope;
        this._syncScopeTabs();
        await this.loadPlugins();
    }

    /** The folder the shown list's plugin files are in: js/plugins, or js/editor-plugins for the editor's own. */
    pluginDir(projectPath) {
        return this.path.join(projectPath, 'js', this.scope === 'editor' ? 'editor-plugins' : 'plugins');
    }

    /** The folder, as the project names it (for messages). */
    pluginDirLabel() {
        return this.scope === 'editor' ? 'js/editor-plugins' : 'js/plugins';
    }

    resolvePluginsPath(projectPath) {
        if (this.scope === 'editor') {
            const listPath = this.path.join(projectPath, 'js', 'reactor_editor_plugins.js');
            return this.fs.existsSync(listPath) ? listPath : null;
        }
        const usesReactorCorescript = this.fs.existsSync(this.path.join(projectPath, 'js', 'reactor_main.js'));
        const pluginsFile = usesReactorCorescript ? 'reactor_plugins.js' : 'plugins.js';
        const pluginsPath = this.path.join(projectPath, 'js', pluginsFile);
        if (this.fs.existsSync(pluginsPath)) {
            return pluginsPath;
        }
        return null;
    }

    /**
     * Load plugins from reactor_plugins.js (or plugins.js for MV/MZ projects)
     */
    async loadPlugins() {
        if (this.detailsContainer) this.renderEmptyDetails();
        this._pluginsLoadError = null;
        try {
            const currentProject = this.projectController.getCurrentProject();
            if (!currentProject || !currentProject.path) {
                console.error('No project loaded');
                return;
            }

            const projectPath = currentProject.path;
            this._pluginProjectPath = projectPath;
            const pluginsPath = this.resolvePluginsPath(projectPath);

            if (!pluginsPath) {
                // No manifest yet: show an empty manager. The file is
                // created when the user actually saves — opening a window
                // must not write into the project (or pop a "saved" alert).
                const usesReactor = this.fs.existsSync(this.path.join(projectPath, 'js', 'reactor_main.js'));
                const defaultFile = usesReactor ? 'reactor_plugins.js' : 'plugins.js';
                console.warn(`No plugins file found; ${defaultFile} will be created on first save`);
                this._pluginsFilePath = this.scope === 'editor'
                    ? this.path.join(projectPath, 'js', 'reactor_editor_plugins.js')
                    : this.path.join(projectPath, 'js', defaultFile);
                this.plugins = [];
                this._markPluginsSaved();
                this.clearPluginSelection();
                await this.scanAvailablePlugins(projectPath);
                this.renderPluginList();
                return;
            }

            // Remember which file we loaded from so savePlugins writes back to the same one
            this._pluginsFilePath = pluginsPath;
            console.log('Loading plugins from:', pluginsPath);
            this.clearPluginSelection();

            const text = this.fs.readFileSync(pluginsPath, 'utf8');
            const parsed = PluginManager.parsePluginsManifest(text);
            if (parsed.length) {
                this.plugins = parsed;

                // Enrich plugins with descriptions and help from their source
                // files (cached by mtime — edits still show up immediately,
                // but unchanged plugins aren't re-read and re-parsed on every
                // manager open)
                for (const plugin of this.plugins) {
                    try {
                        const pluginPath = this.path.join(this.pluginDir(projectPath), `${plugin.name}.js`);
                        const meta = this.getPluginMetadata(pluginPath);
                        if (meta) {
                            plugin.description = meta.description || plugin.description || '';
                            plugin.help = meta.help || plugin.help || '';
                            plugin.author = meta.author || plugin.author || '';
                            plugin.url = meta.url || plugin.url || '';
                            plugin.targets = meta.targets || [];
                        }
                    } catch (err) {
                        console.warn(`Could not load metadata for plugin ${plugin.name}:`, err);
                    }
                }
            } else {
                this.plugins = [];
            }
            this._markPluginsSaved();

            // Load available plugins from js/plugins folder
            await this.scanAvailablePlugins(projectPath);

            this.renderPluginList();
        } catch (err) {
            console.error('Error loading plugins:', err);
            // Nothing from another project or a half-read file may be saved over this one.
            this._pluginsLoadError = err;
            this.plugins = [];
            this.clearPluginSelection?.();
            try { this.renderPluginList(); } catch (renderError) { /* the window may be closed */ }
        }
    }

    /**
     * The $plugins array of a plugins.js / reactor_plugins.js. An empty or array-less file
     * is an empty list; a file that names $plugins but cannot be read throws.
     */
    static parsePluginsManifest(text) {
        const source = String(text || '');
        const assign = /\$plugins\s*=\s*/.exec(source);
        if (!assign) {
            if (!source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').trim()) return [];
            throw new Error('the file has no $plugins list');
        }
        const start = source.indexOf('[', assign.index + assign[0].length);
        if (start < 0 || source.slice(assign.index + assign[0].length, start).trim()) throw new Error('$plugins is not a list');
        // The matching bracket, skipping brackets inside strings.
        let depth = 0;
        let end = -1;
        for (let i = start, inString = false; i < source.length; i++) {
            const ch = source[i];
            if (inString) {
                if (ch === '\\') i++;
                else if (ch === '"') inString = false;
            } else if (ch === '"') inString = true;
            else if (ch === '[') depth++;
            else if (ch === ']' && --depth === 0) { end = i; break; }
        }
        if (end < 0) throw new Error('$plugins is not closed');
        const list = JSON.parse(source.slice(start, end + 1));
        if (!Array.isArray(list)) throw new Error('$plugins is not a list');
        return list;
    }

    /**
     * Parse (and cache by mtime) a plugin source file's metadata comment
     * block. Re-reading and regex-parsing every plugin on each manager open
     * dominated open latency on large plugin stacks.
     */
    getPluginMetadata(pluginPath) {
        if (!this.fs.existsSync(pluginPath)) return null;
        const mtimeMs = this.fs.statSync(pluginPath).mtimeMs;
        if (!this._pluginMetadataCache) this._pluginMetadataCache = new Map();
        const cached = this._pluginMetadataCache.get(pluginPath);
        if (cached && cached.mtimeMs === mtimeMs) return cached;

        const source = this.fs.readFileSync(pluginPath, 'utf8');
        const meta = {
            mtimeMs,
            description: this.parsePluginDescription(source) || '',
            help: this.parsePluginHelp(source) || '',
            author: this.parsePluginAuthor(source) || '',
            url: this.parsePluginUrl(source) || '',
            targets: this.parsePluginTargets(source)
        };
        this._pluginMetadataCache.set(pluginPath, meta);
        return meta;
    }

    /**
     * Scan js/plugins folder for available plugins
     */
    async scanAvailablePlugins(projectPath) {
        try {
            const pluginsDir = this.pluginDir(projectPath);

            if (!this.fs.existsSync(pluginsDir)) {
                this.availablePlugins = [];
                return;
            }

            const files = this.fs.readdirSync(pluginsDir);
            this.availablePlugins = files
                .filter(f => f.endsWith('.js'))
                .map(f => f.replace('.js', ''));

            console.log('Found available plugins:', this.availablePlugins);
        } catch (err) {
            console.error('Error scanning plugins:', err);
            this.availablePlugins = [];
        }
    }

    clearPluginSelection() {
        this.selectedPluginIndices.clear();
        this.selectedPluginIndex = -1;
        this.lastSelectedPluginIndex = -1;
        this.updatePluginActionFooter();
    }

    getSelectedPluginIndices() {
        return Array.from(this.selectedPluginIndices)
            .filter(index => index >= 0 && index < this.plugins.length)
            .sort((a, b) => a - b);
    }

    setPluginSelection(indices, primaryIndex = null) {
        const validIndices = indices
            .filter(index => index >= 0 && index < this.plugins.length)
            .sort((a, b) => a - b);
        this.selectedPluginIndices = new Set(validIndices);

        if (primaryIndex !== null && this.selectedPluginIndices.has(primaryIndex)) {
            this.selectedPluginIndex = primaryIndex;
        } else {
            this.selectedPluginIndex = validIndices.length > 0 ? validIndices[0] : -1;
        }

        this.lastSelectedPluginIndex = this.selectedPluginIndex;
        this.updatePluginActionFooter();
    }

    updatePluginActionFooter() {
        if (!this._removePluginBtn) return;
        const hasSelection = this.getSelectedPluginIndices().length > 0;
        this._removePluginBtn.disabled = !hasSelection;
    }

    selectPluginFromEvent(index, event = null) {
        const ctrlOrMeta = !!event && (event.ctrlKey || event.metaKey);
        const shift = !!event && event.shiftKey;

        if (shift && this.lastSelectedPluginIndex >= 0 && this.lastSelectedPluginIndex < this.plugins.length) {
            const start = Math.min(this.lastSelectedPluginIndex, index);
            const end = Math.max(this.lastSelectedPluginIndex, index);
            const range = [];
            for (let i = start; i <= end; i++) range.push(i);
            const nextSelection = ctrlOrMeta ? [...this.getSelectedPluginIndices(), ...range] : range;
            this.setPluginSelection(nextSelection, index);
        } else if (ctrlOrMeta) {
            const nextSelection = new Set(this.getSelectedPluginIndices());
            if (nextSelection.has(index)) {
                nextSelection.delete(index);
            } else {
                nextSelection.add(index);
            }
            this.setPluginSelection(Array.from(nextSelection), nextSelection.has(index) ? index : null);
        } else {
            this.setPluginSelection([index], index);
        }

        this.renderPluginList();
        this.renderSelectedPluginDetails();
    }

    renderSelectedPluginDetails() {
        const selectedIndices = this.getSelectedPluginIndices();
        if (selectedIndices.length === 0) {
            this.renderEmptyDetails();
            return;
        }

        if (selectedIndices.length > 1) {
            this.renderMultiPluginDetails(selectedIndices);
            return;
        }

        const index = selectedIndices[0];
        this.selectedPluginIndex = index;
        this.renderPluginDetails(this.plugins[index]);
    }

    renderMultiPluginDetails(selectedIndices) {
        this._helpSearch = null;
        this.detailsContainer.innerHTML = '';

        const wrapper = document.createElement('div');
        wrapper.style.cssText = `
            padding: 16px;
            color: var(--color-text);
            overflow-y: auto;
        `;

        const title = document.createElement('h3');
        title.style.cssText = 'margin: 0 0 10px 0; color: var(--color-text-strong); font-size: 16px;';
        title.textContent = `${selectedIndices.length} ${this._tt('plugins selected')}`;
        wrapper.appendChild(title);

        const hint = document.createElement('div');
        hint.style.cssText = 'color: var(--color-text-muted); font-size: 12px; margin-bottom: 12px; line-height: 1.4;';
        hint.textContent = this._tt('Use Ctrl+C, Ctrl+X, Delete, or the buttons below to act on the selected group. Select one plugin to edit parameters.');
        wrapper.appendChild(hint);

        const list = document.createElement('div');
        list.style.cssText = `
            border: 1px solid var(--color-border);
            border-radius: 4px;
            overflow: hidden;
            margin-bottom: 14px;
        `;
        for (const index of selectedIndices) {
            const plugin = this.plugins[index];
            const row = document.createElement('div');
            row.style.cssText = `
                padding: 7px 10px;
                border-bottom: 1px solid var(--color-border-subtle);
                background-color: var(--color-bg-list-item);
                font-size: 12px;
            `;
            row.textContent = `${index + 1}. ${plugin.name}`;
            list.appendChild(row);
        }
        wrapper.appendChild(list);

        const actions = document.createElement('div');
        actions.style.cssText = 'display: flex; gap: 8px; flex-wrap: wrap;';

        const makeButton = (label, background, action) => {
            const button = document.createElement('button');
            button.textContent = label;
            button.style.cssText = `
                padding: 6px 14px;
                background-color: ${background};
                color: var(--color-text-strong);
                border: none;
                border-radius: 3px;
                cursor: pointer;
                font-size: 12px;
            `;
            button.addEventListener('click', action);
            return button;
        };

        actions.appendChild(makeButton(this._tt('Copy Selected'), 'var(--color-border)', () => this._copyPlugin(this.selectedPluginIndex, false)));
        actions.appendChild(makeButton(this._tt('Cut Selected'), 'var(--color-border)', () => this._copyPlugin(this.selectedPluginIndex, true)));
        actions.appendChild(makeButton(this._tt('Remove Selected'), 'var(--color-danger-soft)', () => this._removeSelectedPlugins()));
        wrapper.appendChild(actions);

        this.detailsContainer.appendChild(wrapper);
    }

    /**
     * Render the plugin list
     */
    renderPluginList() {
        this.pluginListContainer.innerHTML = '';
        if (typeof RRPickerIndex !== 'undefined') RRPickerIndex.bindListNavigation(this.pluginListContainer, {
            items: () => this.pluginListContainer.querySelectorAll('[data-index]'),
            isSelected: item => Number(item.dataset.index) === this.selectedPluginIndex,
            select: (item, event) => this.selectPluginFromEvent(Number(item.dataset.index), event)
        });

        const visiblePlugins = this.getFilteredPluginEntries(this._pluginFilterQuery);
        visiblePlugins.forEach(({ plugin, index }) => {
            const item = this.createPluginListItem(plugin, index);
            this.pluginListContainer.appendChild(item);
        });

        if (visiblePlugins.length === 0 && this._pluginFilterQuery.trim()) {
            const empty = document.createElement('div');
            empty.style.cssText = 'padding:16px 10px;color:var(--color-text-muted);font-size:12px;text-align:center;';
            empty.textContent = this._tt('No matches');
            this.pluginListContainer.appendChild(empty);
        }

        // Add "Add Plugin" button at the bottom
        // A button in the theme (owner, 2026-11-22: it was grey on grey, with nothing on hover): the accent's border
        // and tint, lit brighter on hover, pressed on a click (CSS: .rr-plugin-add-button).
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'rr-plugin-add-button';
        const plus = document.createElement('span');
        plus.className = 'rr-plugin-add-plus';
        plus.setAttribute('aria-hidden', 'true');
        plus.textContent = '+';
        const addLabel = document.createElement('span');
        addLabel.textContent = this._tt('Add Plugin');
        addBtn.append(plus, addLabel);
        addBtn.addEventListener('click', () => this.showAddPluginDialog());
        addBtn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this._showPluginContextMenu(e.clientX, e.clientY, this.plugins.length, { pasteOnly: true });
        });
        this.pluginListContainer.appendChild(addBtn);
    }

    getFilteredPluginEntries(query = '') {
        const normalizedQuery = String(query).trim().toLocaleLowerCase();
        return this.plugins
            .map((plugin, index) => ({ plugin, index }))
            .filter(({ plugin }) => {
                if (!normalizedQuery) return true;
                return [plugin.name, plugin.description, plugin.author]
                    .some(value => String(value || '').toLocaleLowerCase().includes(normalizedQuery));
            });
    }

    /**
     * Create a plugin list item
     */
    createPluginListItem(plugin, index) {
        const item = document.createElement('div');
        const isSelected = this.selectedPluginIndices.has(index);

        item.style.cssText = `
            padding: 6px 8px;
            border-bottom: 1px solid var(--color-border);
            cursor: pointer;
            background-color: ${isSelected ? 'var(--color-accent)' : 'var(--color-bg-surface)'};
            color: ${isSelected ? 'var(--color-accent-on)' : 'var(--color-text)'};
            display: grid;
            grid-template-columns: 20px 1fr 50px;
            align-items: center;
            gap: 6px;
            position: relative;
        `;

        // Drag-and-drop support
        item.draggable = true;
        item.dataset.index = index;

        item.addEventListener('dragstart', (e) => {
            this._dragState = { fromIndex: index };
            item.style.opacity = '0.4';
            e.dataTransfer.effectAllowed = 'move';
        });
        item.addEventListener('dragend', () => {
            item.style.opacity = '1';
            this._dragState = null;
            // Clean up any drop indicators
            this.pluginListContainer.querySelectorAll('[data-drop-indicator]').forEach(el => el.remove());
        });
        item.addEventListener('dragover', (e) => {
            if (!this._dragState) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            // Show drop indicator
            const rect = item.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            const insertBefore = e.clientY < midY;
            // Remove old indicators
            this.pluginListContainer.querySelectorAll('[data-drop-indicator]').forEach(el => el.remove());
            const indicator = document.createElement('div');
            indicator.dataset.dropIndicator = '1';
            indicator.style.cssText = 'height: 2px; background-color: var(--color-accent); pointer-events: none;';
            if (insertBefore) {
                item.parentNode.insertBefore(indicator, item);
            } else {
                item.parentNode.insertBefore(indicator, item.nextSibling);
            }
            this._dragState.toIndex = insertBefore ? index : index + 1;
        });
        item.addEventListener('drop', (e) => {
            e.preventDefault();
            if (!this._dragState) return;
            const from = this._dragState.fromIndex;
            let to = this._dragState.toIndex;
            if (to === undefined) return;
            // Adjust for removal shift
            if (from < to) to--;
            if (from !== to) {
                const [moved] = this.plugins.splice(from, 1);
                this.plugins.splice(to, 0, moved);
                this.remapSelectionAfterMove(from, to);
                this.renderPluginList();
                this.renderSelectedPluginDetails();
            }
        });

        // Context menu for copy/cut/paste
        item.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (!this.selectedPluginIndices.has(index)) {
                this.setPluginSelection([index], index);
                this.renderPluginList();
                this.renderSelectedPluginDetails();
            }
            this._showPluginContextMenu(e.clientX, e.clientY, index);
        });

        // Checkbox for enable/disable
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = plugin.status;
        checkbox.style.cssText = 'cursor: pointer; width: 16px; height: 16px;';
        checkbox.addEventListener('click', (e) => {
            e.stopPropagation();
            plugin.status = checkbox.checked;
            // An unselected row's name dims when its plugin is off, as it does when the list is drawn.
            if (!this.selectedPluginIndices.has(index)) nameSpan.style.color = nameColor();
        });
        item.appendChild(checkbox);

        // Plugin name
        const nameColor = () => this.selectedPluginIndices.has(index) ? 'var(--color-accent-on)'
            : plugin.status ? 'var(--color-text-strong)' : 'var(--color-text-muted)';
        const nameSpan = document.createElement('span');
        nameSpan.style.cssText = `
            color: ${nameColor()};
            font-size: 13px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        `;
        nameSpan.textContent = plugin.name;
        nameSpan.title = plugin.name;
        item.appendChild(nameSpan);

        // Move up/down buttons container
        const btnContainer = document.createElement('div');
        btnContainer.style.cssText = `
            display: flex;
            gap: 2px;
            justify-content: flex-end;
            width: 50px;
        `;

        if (index > 0) {
            const upBtn = document.createElement('button');
            upBtn.textContent = '▲';
            upBtn.style.cssText = `
                padding: 2px 6px;
                background-color: var(--color-border);
                color: var(--color-text);
                border: none;
                cursor: pointer;
                font-size: 10px;
                width: 22px;
                height: 22px;
            `;
            upBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.movePlugin(index, -1);
            });
            btnContainer.appendChild(upBtn);
        } else {
            const spacer = document.createElement('div');
            spacer.style.cssText = 'width: 22px;';
            btnContainer.appendChild(spacer);
        }

        if (index < this.plugins.length - 1) {
            const downBtn = document.createElement('button');
            downBtn.textContent = '▼';
            downBtn.style.cssText = `
                padding: 2px 6px;
                background-color: var(--color-border);
                color: var(--color-text);
                border: none;
                cursor: pointer;
                font-size: 10px;
                width: 22px;
                height: 22px;
            `;
            downBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.movePlugin(index, 1);
            });
            btnContainer.appendChild(downBtn);
        } else {
            const spacer = document.createElement('div');
            spacer.style.cssText = 'width: 22px;';
            btnContainer.appendChild(spacer);
        }

        item.appendChild(btnContainer);

        // Click to select
        item.addEventListener('click', (e) => {
            this.selectPluginFromEvent(index, e);
        });

        return item;
    }

    /**
     * Move plugin up or down in load order
     */
    movePlugin(index, direction) {
        const newIndex = index + direction;
        if (newIndex < 0 || newIndex >= this.plugins.length) return;

        const temp = this.plugins[index];
        this.plugins[index] = this.plugins[newIndex];
        this.plugins[newIndex] = temp;

        this.remapSelectionAfterMove(index, newIndex);

        this.renderPluginList();
        this.renderSelectedPluginDetails();
    }

    remapSelectionAfterMove(from, to) {
        const remapped = this.getSelectedPluginIndices().map(selected => {
            if (selected === from) return to;
            if (from < to && selected > from && selected <= to) return selected - 1;
            if (from > to && selected >= to && selected < from) return selected + 1;
            return selected;
        });
        const primary = this.selectedPluginIndex === from ? to : remapped[0] ?? -1;
        this.setPluginSelection(remapped, primary);
    }

    /**
     * Show context menu for plugin list item
     */
    _showPluginContextMenu(x, y, index, options = {}) {
        // Remove any existing context menu
        this._hidePluginContextMenu();

        const menu = document.createElement('div');
        menu.id = 'plugin-context-menu';
        menu.style.cssText = `
            position: fixed;
            left: ${x}px;
            top: ${y}px;
            background-color: var(--color-bg-list-item);
            border: 1px solid var(--color-border-input);
            border-radius: 4px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.5);
            z-index: 20000;
            min-width: 160px;
            padding: 4px 0;
            font-size: 12px;
        `;

        const t = (key, params) => (window.I18n ? window.I18n.t(key, params) : key);
        const selectedCount = this.selectedPluginIndices.has(index) ? this.getSelectedPluginIndices().length : 1;
        const copyLabel = selectedCount > 1 ? t('pluginCtx.copyN', { n: selectedCount }) : t('common.copy');
        const cutLabel = selectedCount > 1 ? t('pluginCtx.cutN', { n: selectedCount }) : t('common.cut');
        const duplicateLabel = selectedCount > 1 ? t('pluginCtx.duplicateN', { n: selectedCount }) : t('common.duplicate');
        const removeLabel = selectedCount > 1 ? t('pluginCtx.removeN', { n: selectedCount }) : t('pluginCtx.removePlugin');

        const items = options.pasteOnly
            ? [{ label: t('pluginCtx.pastePlugin'), shortcut: 'Ctrl+V', action: () => this._pastePlugin(index) }]
            : [
                { label: copyLabel, shortcut: 'Ctrl+C', action: () => this._copyPlugin(index, false) },
                { label: cutLabel, shortcut: 'Ctrl+X', action: () => this._copyPlugin(index, true) },
                { label: t('pluginCtx.pasteAbove'), shortcut: 'Ctrl+V', action: () => this._pastePlugin(index) },
                null, // separator
                { label: duplicateLabel, action: () => this._duplicatePlugin(index) },
                { label: removeLabel, shortcut: 'Del', action: () => this._removeSelectedPlugins() },
            ];

        for (const entry of items) {
            if (entry === null) {
                const sep = document.createElement('div');
                sep.style.cssText = 'height: 1px; background-color: var(--color-border); margin: 4px 0;';
                menu.appendChild(sep);
                continue;
            }
            const row = document.createElement('div');
            row.dataset.disabled = String(!!entry.disabled);
            row.setAttribute('role', 'menuitem');
            row.style.cssText = `
                padding: 5px 12px;
                color: ${entry.disabled ? 'var(--color-border-input)' : 'var(--color-text)'};
                cursor: ${entry.disabled ? 'default' : 'pointer'};
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 16px;
            `;
            const labelSpan = document.createElement('span');
            labelSpan.textContent = entry.label;
            row.appendChild(labelSpan);
            if (entry.shortcut) {
                const shortcutSpan = document.createElement('span');
                shortcutSpan.textContent = entry.shortcut;
                shortcutSpan.style.cssText = 'color: var(--color-text-dim); font-size: 11px;';
                row.appendChild(shortcutSpan);
            }
            if (!entry.disabled) {
                row.addEventListener('mouseenter', () => row.style.backgroundColor = 'var(--color-accent-tint-25)');
                row.addEventListener('mouseleave', () => row.style.backgroundColor = '');
                row.addEventListener('click', () => {
                    this._hidePluginContextMenu();
                    entry.action();
                });
            }
            menu.appendChild(row);
        }

        document.body.appendChild(menu);
        menu.setAttribute('role', 'menu');
        window.RRKeyboardNavigation?.menu(menu, {
            items: () => menu.children,
            isDisabled: row => row.dataset.disabled === 'true',
            close: () => this._hidePluginContextMenu()
        });

        // Close on click outside or escape
        const closeHandler = (e) => {
            if (!menu.contains(e.target)) this._hidePluginContextMenu();
        };
        const escHandler = (e) => {
            if (e.key === 'Escape') this._hidePluginContextMenu();
        };
        this._pluginContextMenuHandlers = { closeHandler, escHandler };
        // Delay so the current click doesn't immediately close
        setTimeout(() => {
            if (this._pluginContextMenuHandlers?.closeHandler !== closeHandler) return;
            document.addEventListener('mousedown', closeHandler);
            document.addEventListener('keydown', escHandler);
        }, 0);
    }

    _hidePluginContextMenu() {
        const existing = document.getElementById('plugin-context-menu');
        if (existing) {
            existing._rrMenuKeys?.dispose();
            existing.remove();
        }
        const handlers = this._pluginContextMenuHandlers;
        if (handlers) {
            this._pluginContextMenuHandlers = null;
            document.removeEventListener('mousedown', handlers.closeHandler);
            document.removeEventListener('keydown', handlers.escHandler);
        }
    }

    /**
     * Copy or cut a plugin to the clipboard
     */
    _copyPlugin(index, isCut) {
        const sourceIndices = this.selectedPluginIndices.has(index) ? this.getSelectedPluginIndices() : [index];
        const sourcePlugins = sourceIndices.map(sourceIndex => this.plugins[sourceIndex]).filter(Boolean);
        if (sourcePlugins.length === 0) return;

        const copiedPlugins = JSON.parse(JSON.stringify(sourcePlugins));
        // Deep clone plugins so paste is independent
        this._clipboard = {
            plugins: copiedPlugins,
            plugin: copiedPlugins[0],
            isCut: isCut,
            sourceIndices: sourceIndices
        };

        if (typeof ReactorClipboard !== 'undefined') {
            ReactorClipboard.write('plugin', {
                plugins: copiedPlugins,
                plugin: copiedPlugins[0],
                cut: isCut,
                sourceProjectPath: this.projectController.getCurrentProject()?.path || null
            });
        }

        if (isCut) {
            for (const sourceIndex of [...sourceIndices].sort((a, b) => b - a)) {
                this.plugins.splice(sourceIndex, 1);
            }
            this.clearPluginSelection();
            this.renderPluginList();
            this.renderEmptyDetails();
        }
    }

    /**
     * Paste plugin from clipboard at the given index
     */
    async _pastePlugin(index) {
        let clipboard = this._clipboard;

        if (!clipboard && typeof ReactorClipboard !== 'undefined') {
            const clipboardData = await ReactorClipboard.read('plugin');
            const plugins = clipboardData?.payload?.plugins || (clipboardData?.payload?.plugin ? [clipboardData.payload.plugin] : null);
            if (plugins && plugins.length > 0) {
                clipboard = {
                    plugins,
                    plugin: plugins[0],
                    isCut: !!clipboardData.payload.cut,
                    sourceIndices: null
                };
            }
        }

        const clipboardPlugins = clipboard?.plugins || (clipboard?.plugin ? [clipboard.plugin] : []);
        if (clipboardPlugins.length === 0) {
            await RRDialog.alert(this._tt('No plugin in clipboard to paste.'), { title: this._tt('Paste') });
            return;
        }

        const pastedPlugins = JSON.parse(JSON.stringify(clipboardPlugins));
        const pasteIndex = Math.max(0, Math.min(index, this.plugins.length));
        this.plugins.splice(pasteIndex, 0, ...pastedPlugins);
        // If it was a local cut, clear the in-memory clipboard (one-time move).
        // Cross-instance cut cannot remove from the source process after paste.
        if (clipboard === this._clipboard && this._clipboard.isCut) {
            this._clipboard = null;
        }
        const pastedIndices = pastedPlugins.map((_, offset) => pasteIndex + offset);
        this.setPluginSelection(pastedIndices, pasteIndex);
        this.renderPluginList();
        this.renderSelectedPluginDetails();
    }

    /**
     * Duplicate a plugin in place (insert copy right below)
     */
    _duplicatePlugin(index) {
        const sourceIndices = this.selectedPluginIndices.has(index) ? this.getSelectedPluginIndices() : [index];
        const copies = JSON.parse(JSON.stringify(sourceIndices.map(sourceIndex => this.plugins[sourceIndex]).filter(Boolean)));
        if (copies.length === 0) return;
        const insertIndex = Math.max(...sourceIndices) + 1;
        this.plugins.splice(insertIndex, 0, ...copies);
        const copiedIndices = copies.map((_, offset) => insertIndex + offset);
        this.setPluginSelection(copiedIndices, insertIndex);
        this.renderPluginList();
        this.renderSelectedPluginDetails();
    }

    async _removeSelectedPlugins() {
        const selectedIndices = this.getSelectedPluginIndices();
        if (selectedIndices.length === 0) return;

        const label = selectedIndices.length === 1
            ? `${this._tt('Remove plugin')} "${this.plugins[selectedIndices[0]].name}"?`
            : `${this._tt('Remove')} ${selectedIndices.length} ${this._tt('selected plugins?')}`;
        const selectedPlugins = selectedIndices.map(index => this.plugins[index]);
        const confirmed = await RRDialog.confirm(label, { title: this._tt('Remove Plugin'), ok: this._tt('Remove'), danger: true });
        // The question named the plugins selected when it was asked.
        if (!confirmed || selectedIndices.some((index, i) => this.plugins[index] !== selectedPlugins[i])) return;

        for (const index of [...selectedIndices].sort((a, b) => b - a)) {
            this.plugins.splice(index, 1);
        }
        this.clearPluginSelection();
        this.renderPluginList();
        this.renderEmptyDetails();
    }

    /**
     * Show dialog to add a new plugin
     */
    showAddPluginDialog() {
        // The plugins in the folder not yet in the list, each with the line its header describes it by.
        const project = this.projectController.getCurrentProject();
        const unusedPlugins = this.availablePlugins.filter(name => !this.plugins.find(p => p.name === name));
        const describe = name => {
            try { return project?.path ? (this.getPluginMetadata(this.path.join(this.pluginDir(project.path), `${name}.js`))?.description || '') : ''; }
            catch (_) { return ''; }
        };
        const entries = unusedPlugins.map(name => ({ name, description: describe(name) }));

        // In the theme (owner, 2026-11-22): the header's accent strip, a themed search, rows that light in the
        // accent, the footer; with nothing left to add, it says where new plugins go instead of a bare alert.
        const modal = document.createElement('div');
        modal.className = 'plugin-manager-child-modal rr-plugin-add-modal';
        const dialog = document.createElement('div');
        dialog.className = 'rr-plugin-add-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-label', this._tt('Add Plugin'));

        const header = document.createElement('div');
        header.className = 'rr-modal-header rr-plugin-dialog-header rr-plugin-add-head';
        const title = document.createElement('div');
        title.className = 'rr-modal-title';
        title.textContent = this._tt('Add Plugin');
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'rr-modal-close';
        close.textContent = '×';
        close.setAttribute('aria-label', this._tt('Close'));
        close.addEventListener('click', () => modal.remove());
        header.append(title, close);
        dialog.appendChild(header);

        const folderLabel = this.pluginDirLabel();
        const searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.className = 'plugin-add-search-input rr-plugin-add-search';
        searchInput.placeholder = this._tt('Search...');
        searchInput.setAttribute('aria-label', `${this._tt('Add Plugin')} ${this._tt('Search...')}`);
        searchInput.autocomplete = 'off';
        searchInput.spellcheck = false;

        const listContainer = document.createElement('div');
        listContainer.className = 'rr-accent-scrollbar rr-plugin-add-list';

        const openFolder = () => {
            if (!project?.path) return;
            const dir = this.pluginDir(project.path);
            try { this.fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
            if (typeof nw !== 'undefined' && nw.Shell?.openItem) nw.Shell.openItem(dir);
        };

        if (!entries.length) {
            const empty = document.createElement('div');
            empty.className = 'rr-plugin-add-empty';
            const text = document.createElement('p');
            text.textContent = this._tt('Every plugin in {folder} is already in the list. Put a new plugin\'s .js file in that folder and it shows here.').replace('{folder}', folderLabel);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'rr-btn-secondary';
            button.textContent = this._tt('Open Folder');
            button.addEventListener('click', openFolder);
            empty.append(text, button);
            dialog.appendChild(empty);
        } else {
            const searchRow = document.createElement('div');
            searchRow.className = 'rr-plugin-add-searchrow';
            const count = document.createElement('span');
            count.className = 'rr-plugin-add-count';
            searchRow.append(searchInput, count);
            dialog.appendChild(searchRow);
            dialog.appendChild(listContainer);
        }

        const renderUnusedPlugins = () => {
            listContainer.innerHTML = '';
            const words = searchInput.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
            const matches = entries.filter(entry => {
                const text = (entry.name + ' ' + entry.description).toLocaleLowerCase();
                return words.every(word => text.includes(word));
            });
            const countEl = dialog.querySelector('.rr-plugin-add-count');
            if (countEl) countEl.textContent = `${matches.length} / ${entries.length}`;
            if (matches.length === 0) {
                const none = document.createElement('div');
                none.className = 'rr-plugin-add-none';
                none.textContent = this._tt('No matches');
                listContainer.appendChild(none);
                return;
            }
            matches.forEach(entry => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'rr-plugin-add-item';
                item.dataset.plugin = entry.name;
                const name = document.createElement('span');
                name.className = 'rr-plugin-add-name';
                name.textContent = entry.name;
                item.appendChild(name);
                if (entry.description) {
                    const desc = document.createElement('span');
                    desc.className = 'rr-plugin-add-desc';
                    desc.textContent = entry.description;
                    item.appendChild(desc);
                }
                item.addEventListener('click', () => {
                    this.addPlugin(entry.name);
                    modal.remove();
                });
                listContainer.appendChild(item);
            });
        };
        searchInput.addEventListener('input', renderUnusedPlugins);
        // Enter adds the first match; the arrows walk the list.
        searchInput.addEventListener('keydown', event => {
            if (event.key === 'Enter') { const first = listContainer.querySelector('.rr-plugin-add-item'); if (first) { event.preventDefault(); first.click(); } }
            else if (event.key === 'ArrowDown') { const first = listContainer.querySelector('.rr-plugin-add-item'); if (first) { event.preventDefault(); first.focus(); } }
        });
        listContainer.addEventListener('keydown', event => {
            const item = event.target.closest?.('.rr-plugin-add-item');
            if (!item) return;
            if (event.key === 'ArrowDown' && item.nextElementSibling) { event.preventDefault(); item.nextElementSibling.focus(); }
            if (event.key === 'ArrowUp') { event.preventDefault(); (item.previousElementSibling || searchInput).focus(); }
        });
        modal.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); modal.remove(); } });
        if (entries.length) renderUnusedPlugins();

        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer rr-plugin-add-foot';
        const folderNote = document.createElement('span');
        folderNote.className = 'rr-plugin-add-folder';
        folderNote.textContent = folderLabel;
        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = this._tt('Cancel');
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.addEventListener('click', () => modal.remove());
        footer.append(folderNote, cancelBtn);
        dialog.appendChild(footer);

        modal.appendChild(dialog);
        // In the manager's own window when it has one (it is a window of its own), else the editor's.
        const host = this.container?.ownerDocument?.body || document.body;
        host.appendChild(modal);
        (entries.length ? searchInput : cancelBtn).focus();
    }

    /**
     * Add a plugin to the list
     */
    async addPlugin(pluginName) {
        try {
            const currentProject = this.projectController.getCurrentProject();
            const projectPath = currentProject.path;
            const pluginPath = this.path.join(this.pluginDir(projectPath), `${pluginName}.js`);

            // Read plugin file to extract metadata and parameters
            const pluginSource = this.fs.readFileSync(pluginPath, 'utf8');
            const parameters = this.parsePluginParameters(pluginSource);
            const description = this.parsePluginDescription(pluginSource);
            const author = this.parsePluginAuthor(pluginSource);
            const url = this.parsePluginUrl(pluginSource);
            const help = this.parsePluginHelp(pluginSource);

            const newPlugin = {
                name: pluginName,
                status: true,
                description: description,
                author: author,
                url: url,
                targets: this.parsePluginTargets(pluginSource),
                help: help,
                parameters: parameters
            };

            this.plugins.push(newPlugin);
            this.renderPluginList();
        } catch (err) {
            console.error('Error adding plugin:', err);
            RRDialog.alert(`${this._tt('Error adding plugin:')} ${err.message}`, { title: this._tt('Add Plugin'), kind: 'error' });
        }
    }

    /**
     * Normalize a comment block line by stripping the optional leading `*` prefix.
     * Handles both ` * @param Foo` (Format A) and `@param Foo` (Format B).
     */
    normalizeAnnotationLine(line) {
        return RRPluginAnnotations.normalizeLine(line);
    }

    splitAnnotationLine(line) {
        return RRPluginAnnotations.splitLine(line);
    }

    applyAnnotationToSchema(schema, tag, value) {
        RRPluginAnnotations.applyToSchema(schema, tag, value);
    }

    /**
     * Parse plugin description from source.
     * @plugindesc is MULTILINE: it runs until the next @annotation. The
     * continuation lines routinely carry self-identification tags
     * (`<EST_GRAPHIC_SHIFT>`, `<PerformanceUpgrade>`, `<MVNovaLighting>`)
     * that plugins use at load time to find their own parameters via
     * $plugins.filter(p => p.description.contains(tag)). Truncating to
     * the first line breaks every such plugin the moment the list is
     * re-saved (boot-killing "reading 'parameters' of undefined").
     */
    parsePluginDescription(source) {
        const commentBlock = source.match(/\/\*:([\s\S]*?)\*\//);
        if (!commentBlock) return '';
        const lines = commentBlock[1].split('\n');
        const collected = [];
        let inDesc = false;
        for (const line of lines) {
            const normalized = this.normalizeAnnotationLine(line);
            if (!inDesc) {
                const match = normalized.match(/^@plugindesc\s*(.*)/);
                if (match) {
                    inDesc = true;
                    if (match[1]) collected.push(match[1]);
                }
            } else {
                if (normalized.match(/^@\w/)) break;
                collected.push(normalized);
            }
        }
        return collected.join('\n').trim();
    }

    /**
     * Parse plugin help documentation from source
     */
    parsePluginHelp(source) {
        const commentBlock = source.match(/\/\*:([\s\S]*?)\*\//);
        if (!commentBlock) return '';
        const lines = commentBlock[1].split('\n');
        const cleanedLines = [];
        let inHelp = false;

        for (const line of lines) {
            const normalized = this.normalizeAnnotationLine(line);
            if (!inHelp) {
                if (normalized.match(/^@help/)) {
                    inHelp = true;
                    const afterHelp = normalized.replace(/^@help\s*/, '');
                    if (afterHelp) cleanedLines.push(afterHelp);
                }
            } else {
                if (normalized.match(/^@/)) break;
                cleanedLines.push(normalized);
            }
        }

        return cleanedLines.join('\n').trim();
    }

    findPluginHelpMatches(helpText, query) {
        const text = String(helpText || '');
        const needle = String(query || '');
        if (!needle) return [];
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(escaped, 'giu');
        return Array.from(text.matchAll(pattern), match => ({
            index: match.index,
            length: match[0].length
        }));
    }

    nextPluginHelpMatchIndex(currentIndex, matchCount, direction = 1) {
        if (matchCount <= 0) return -1;
        const current = Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < matchCount
            ? currentIndex
            : (direction < 0 ? 0 : -1);
        return (current + (direction < 0 ? -1 : 1) + matchCount) % matchCount;
    }

    renderPluginHelpMatches(container, helpText, matches, activeIndex) {
        container.replaceChildren();
        if (!matches.length) {
            container.textContent = helpText;
            return [];
        }

        const marks = [];
        let cursor = 0;
        matches.forEach((match, index) => {
            container.appendChild(document.createTextNode(helpText.slice(cursor, match.index)));
            const mark = document.createElement('mark');
            mark.className = `plugin-help-match${index === activeIndex ? ' active' : ''}`;
            mark.textContent = helpText.slice(match.index, match.index + match.length);
            mark.style.cssText = index === activeIndex
                ? 'background:var(--color-accent);color:var(--color-accent-on);border-radius:2px;outline:2px solid var(--color-accent-shadow);'
                : 'background:var(--color-accent-tint-35);color:var(--color-text-strong);border-radius:2px;';
            container.appendChild(mark);
            marks.push(mark);
            cursor = match.index + match.length;
        });
        container.appendChild(document.createTextNode(helpText.slice(cursor)));
        return marks;
    }

    /**
     * Parse plugin author from source
     */
    parsePluginAuthor(source) {
        const commentBlock = source.match(/\/\*:([\s\S]*?)\*\//);
        if (!commentBlock) return '';
        const lines = commentBlock[1].split('\n');
        for (const line of lines) {
            const normalized = this.normalizeAnnotationLine(line);
            const match = normalized.match(/^@author\s+(.+)/);
            if (match) return match[1].trim();
        }
        return '';
    }

    /**
     * Parse plugin URL from source
     */
    /**
     * What a plugin is written for, from its `@target` line(s), in a fixed order:
     *   'Reactor'        a game plugin written for RPG Reactor itself, with no RPG Maker underneath it in mind
     *                    (`@target Reactor`; `RPGReactor` is the same);
     *   'MZ', 'MV'       an RPG Maker plugin, which RPG Reactor runs too (`@target MZ Reactor` is one written for
     *                    both: MZ's way, Reactor's features where it finds them);
     *   'ReactorEditor'  an editor plugin (EditorPlugins.js).
     * Other words are left out; no `@target` is [].
     */
    static targetsFrom(source) {
        const block = String(source || '').match(/\/\*:([\s\S]*?)\*\//);
        if (!block) return [];
        const found = new Set();
        for (const line of block[1].split('\n')) {
            const match = line.replace(/^\s*\*?\s*/, '').match(/^@target\s+(.+)/i);
            if (!match) continue;
            for (const word of match[1].split(/[\s,]+/)) {
                const w = word.toLowerCase();
                if (w === 'reactor' || w === 'rpgreactor') found.add('Reactor');
                else if (w === 'reactoreditor' || w === 'rpgreactoreditor') found.add('ReactorEditor');
                else if (w === 'mz') found.add('MZ');
                else if (w === 'mv') found.add('MV');
            }
        }
        return ['Reactor', 'MZ', 'MV', 'ReactorEditor'].filter(t => found.has(t));
    }

    parsePluginTargets(source) { return PluginManager.targetsFrom(source); }

    /**
     * What the plugin's targets mean in the tab it is listed in: a note when it belongs in the other tab, or carries no
     * `@target`. Answers { level: 'warn' | 'note', text } or null.
     */
    targetNote(targets) {
        const list = Array.isArray(targets) ? targets : [];
        const editorOnly = list.length && list.every(t => t === 'ReactorEditor');
        if (this.scope === 'editor' && list.length && !list.includes('ReactorEditor')) {
            return { level: 'warn', text: this._tt('This is a game plugin (@target {targets}): it belongs in Game Plugins, in js/plugins. The editor does not run it.').replace('{targets}', list.join(' ')) };
        }
        if (this.scope !== 'editor' && editorOnly) {
            return { level: 'warn', text: this._tt('This is an editor plugin (@target ReactorEditor): it belongs in Editor Plugins, in js/editor-plugins. The game does not need it.') };
        }
        if (!list.length) return { level: 'note', text: this._tt(this.scope === 'editor' ? 'No @target line: an editor plugin says @target ReactorEditor.' : 'No @target line: taken as an RPG Maker plugin.') };
        return null;
    }

    parsePluginUrl(source) {
        const commentBlock = source.match(/\/\*:([\s\S]*?)\*\//);
        if (!commentBlock) return '';
        const lines = commentBlock[1].split('\n');
        for (const line of lines) {
            const normalized = this.normalizeAnnotationLine(line);
            const match = normalized.match(/^@url\s+(.+)/);
            if (match) return match[1].trim();
        }
        return '';
    }

    /**
     * Parse plugin parameters from source (default values)
     * Only parses the main /*: block, not struct definitions
     */
    parsePluginParameters(source) {
        const params = {};

        // Match only the first comment block /*: ... */
        // This stops at the first */ which ends the main plugin header
        const commentBlock = source.match(/\/\*:([\s\S]*?)\*\//);

        if (!commentBlock) return params;

        const lines = commentBlock[0].split('\n');
        let currentParam = null;

        for (const line of lines) {
            const tokens = this.splitAnnotationLine(this.normalizeAnnotationLine(line));
            for (const token of tokens) {
                if (token.tag === 'command' || token.tag === 'arg') {
                    currentParam = null;
                    continue;
                }
                if (token.tag === 'param') {
                    currentParam = token.value || null;
                    // Every parameter is written, as RPG Maker MZ writes them: "" where it has no @default. Left
                    // out, a plugin read undefined and could stop the game (params.X.split) or take NaN for 0
                    // (audit, 2026-12-06).
                    if (currentParam && !Object.prototype.hasOwnProperty.call(params, currentParam)) params[currentParam] = '';
                    continue;
                }
                if (token.tag === 'default' && currentParam) {
                    params[currentParam] = token.value;
                }
            }
        }

        return params;
    }

    /**
     * Render empty details panel
     */
    renderEmptyDetails() {
        this._helpSearch = null;
        this.detailsContainer.innerHTML = '';
        this.detailsContainer.scrollTop = 0;

        const emptyMessage = document.createElement('div');
        emptyMessage.style.cssText = `
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100%;
            color: var(--color-text-dim);
            font-size: 14px;
        `;
        emptyMessage.textContent = this._tt('Select a plugin to view details');
        this.detailsContainer.appendChild(emptyMessage);
    }

    /**
     * Render plugin details and parameter editor
     */
    renderPluginDetails(plugin) {
        this._helpSearch = null;
        this.detailsContainer.innerHTML = '';
        this.detailsContainer.scrollTop = 0;

        // Header
        const header = document.createElement('div');
        header.className = 'plugin-details-header';
        header.style.cssText = 'flex-shrink: 0;';

        const name = document.createElement('h3');
        name.className = 'lit-section-header plugin-details-title';
        name.style.cssText = 'margin: 0; font-size: 15px; text-transform: none; letter-spacing: 0;';
        name.textContent = plugin.name;
        header.appendChild(name);

        if (plugin.description) {
            const desc = document.createElement('div');
            desc.className = 'plugin-details-description';
            desc.textContent = plugin.description;
            header.appendChild(desc);
        }

        // Author and URL info
        const metaInfo = document.createElement('div');
        metaInfo.className = 'plugin-details-meta';

        if (plugin.author) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'plugin-meta-item';

            const authorLabel = document.createElement('span');
            authorLabel.className = 'plugin-meta-label';
            authorLabel.textContent = this._tt('Author:') + ' ';
            authorDiv.appendChild(authorLabel);

            const authorValue = document.createElement('span');
            authorValue.className = 'plugin-meta-value';
            authorValue.textContent = plugin.author;
            authorDiv.appendChild(authorValue);

            metaInfo.appendChild(authorDiv);
        }

        if (plugin.url) {
            const urlDiv = document.createElement('div');
            urlDiv.className = 'plugin-meta-item';

            const urlLabel = document.createElement('span');
            urlLabel.className = 'plugin-meta-label';
            urlLabel.textContent = this._tt('URL:') + ' ';
            urlDiv.appendChild(urlLabel);

            const urlLink = document.createElement('a');
            urlLink.href = plugin.url;
            urlLink.target = '_blank';
            urlLink.rel = 'noreferrer';
            urlLink.className = 'external-link';
            urlLink.classList.add('plugin-meta-url');
            urlLink.textContent = plugin.url;
            urlDiv.appendChild(urlLink);

            metaInfo.appendChild(urlDiv);
        }

        // What it is written for (@target): RPG Reactor, RPG Maker MZ / MV, the editor.
        const targets = Array.isArray(plugin.targets) ? plugin.targets : [];
        if (targets.length) {
            const runsDiv = document.createElement('div');
            runsDiv.className = 'plugin-meta-item rr-plugin-targets';
            const runsLabel = document.createElement('span');
            runsLabel.className = 'plugin-meta-label';
            runsLabel.textContent = this._tt('Written for:') + ' ';
            runsDiv.appendChild(runsLabel);
            const names = { Reactor: 'RPG Reactor', MZ: 'RPG Maker MZ', MV: 'RPG Maker MV', ReactorEditor: 'RPG Reactor\'s editor' };
            for (const target of targets) {
                const chip = document.createElement('span');
                chip.className = 'rr-plugin-target is-' + target.toLowerCase();
                chip.textContent = this._tt(names[target]);
                runsDiv.appendChild(chip);
            }
            metaInfo.appendChild(runsDiv);
        }

        if (plugin.author || plugin.url || targets.length) {
            header.appendChild(metaInfo);
        }

        const targetNote = this.targetNote(targets);
        if (targetNote) {
            const note = document.createElement('div');
            note.className = 'rr-plugin-target-note is-' + targetNote.level;
            note.setAttribute('role', targetNote.level === 'warn' ? 'alert' : 'note');
            note.textContent = targetNote.text;
            header.appendChild(note);
        }

        this.detailsContainer.appendChild(header);

        // Help/Documentation section (if available)
        if (plugin.help) {
            const helpSection = document.createElement('details');
            helpSection.className = 'plugin-help-section';
            helpSection.style.cssText = 'flex-shrink: 0;';

            const summary = document.createElement('summary');
            summary.className = 'lit-section-header plugin-help-heading';
            summary.style.cssText = 'cursor: pointer;';
            summary.textContent = this._tt('Plugin Help & Documentation');
            helpSection.appendChild(summary);

            const searchBar = document.createElement('div');
            searchBar.className = 'plugin-help-search';
            searchBar.style.cssText = `
                display: flex;
                align-items: center;
                gap: 6px;
                margin: 10px 12px;
                padding: 7px;
                background-color: var(--color-bg-deep);
                border: 1px solid var(--color-border);
                border-radius: 4px;
            `;

            const searchInput = document.createElement('input');
            searchInput.type = 'text';
            searchInput.className = 'plugin-help-search-input';
            searchInput.placeholder = this._tt('Search...');
            searchInput.setAttribute('aria-label', `${this._tt('Plugin Help & Documentation')} ${this._tt('Search...')}`);
            searchInput.autocomplete = 'off';
            searchInput.spellcheck = false;
            searchInput.style.cssText = `
                flex: 1;
                min-width: 80px;
                padding: 6px 8px;
                background-color: var(--color-bg-input);
                color: var(--color-text-strong);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                outline: none;
                font-size: 12px;
            `;
            searchInput.addEventListener('focus', () => {
                searchInput.style.borderColor = 'var(--color-accent-bright)';
                searchInput.style.boxShadow = '0 0 0 1px var(--color-accent-shadow)';
            });
            searchInput.addEventListener('blur', () => {
                searchInput.style.borderColor = 'var(--color-border-input)';
                searchInput.style.boxShadow = 'none';
            });

            const matchCount = document.createElement('span');
            matchCount.className = 'plugin-help-match-count';
            matchCount.setAttribute('role', 'status');
            matchCount.setAttribute('aria-live', 'polite');
            matchCount.style.cssText = 'min-width:52px;color:var(--color-text-muted);font-size:11px;text-align:center;white-space:nowrap;';
            matchCount.textContent = '0/0';

            const makeFindButton = (text, title) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = text;
                button.title = title;
                button.setAttribute('aria-label', title);
                button.className = 'rr-btn-chip';
                button.style.cssText = 'min-width:28px;padding:4px 7px;background:var(--color-bg-button);color:var(--color-text-strong);border:1px solid var(--color-accent-border-strong);font-size:14px;line-height:1;';
                button.addEventListener('mouseenter', () => {
                    if (!button.disabled) button.style.background = 'var(--color-accent-tint-25)';
                });
                button.addEventListener('mouseleave', () => {
                    button.style.background = 'var(--color-bg-button)';
                });
                return button;
            };
            const previousBtn = makeFindButton('‹', `${this._tt('Plugin Help & Documentation')} ‹ (Shift+Enter)`);
            previousBtn.classList.add('plugin-help-previous');
            const nextBtn = makeFindButton('›', `${this._tt('Plugin Help & Documentation')} › (Enter)`);
            nextBtn.classList.add('plugin-help-next');
            const clearBtn = makeFindButton('×', this._tt('Clear'));
            clearBtn.classList.add('plugin-help-clear');

            searchBar.appendChild(searchInput);
            searchBar.appendChild(matchCount);
            searchBar.appendChild(previousBtn);
            searchBar.appendChild(nextBtn);
            searchBar.appendChild(clearBtn);
            helpSection.appendChild(searchBar);

            const helpContent = document.createElement('pre');
            helpContent.className = 'plugin-help-content';
            helpContent.classList.add('rr-accent-scrollbar');
            helpContent.style.cssText = `
                margin: 8px 12px 12px;
                padding: 12px;
                background-color: var(--color-bg-surface);
                border: 1px solid var(--color-border);
                border-radius: 3px;
                color: var(--color-text);
                font-size: 11px;
                line-height: 1.6;
                white-space: pre-wrap;
                overflow-x: auto;
                height: clamp(180px, 42vh, 420px);
                min-height: 120px;
                overflow-y: auto;
                resize: vertical;
                box-sizing: border-box;
            `;
            helpContent.textContent = plugin.help;
            helpSection.appendChild(helpContent);

            let matches = [];
            let activeMatch = -1;
            let marks = [];
            const updateMatchDisplay = (scrollToActive = false) => {
                marks = this.renderPluginHelpMatches(helpContent, plugin.help, matches, activeMatch);
                matchCount.textContent = matches.length
                    ? `${activeMatch + 1}/${matches.length}`
                    : (searchInput.value ? this._tt('No matches') : '0/0');
                previousBtn.disabled = matches.length === 0;
                nextBtn.disabled = matches.length === 0;
                previousBtn.style.opacity = matches.length ? '1' : '0.48';
                nextBtn.style.opacity = matches.length ? '1' : '0.48';
                if (scrollToActive && marks[activeMatch]) {
                    const mark = marks[activeMatch];
                    helpContent.scrollTop = Math.max(0,
                        mark.offsetTop - (helpContent.clientHeight - mark.offsetHeight) / 2);
                }
            };
            const search = () => {
                matches = this.findPluginHelpMatches(plugin.help, searchInput.value);
                activeMatch = matches.length ? 0 : -1;
                updateMatchDisplay(matches.length > 0);
            };
            const move = direction => {
                if (!matches.length) {
                    searchInput.focus();
                    return;
                }
                activeMatch = this.nextPluginHelpMatchIndex(activeMatch, matches.length, direction);
                updateMatchDisplay(true);
            };

            searchInput.addEventListener('input', search);
            searchInput.addEventListener('keydown', event => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    move(event.shiftKey ? -1 : 1);
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    searchInput.value = '';
                    search();
                }
            });
            previousBtn.addEventListener('click', () => move(-1));
            nextBtn.addEventListener('click', () => move(1));
            clearBtn.addEventListener('click', () => {
                searchInput.value = '';
                search();
                searchInput.focus();
            });

            this._helpSearch = { section: helpSection, input: searchInput, move };
            updateMatchDisplay();

            this.detailsContainer.appendChild(helpSection);
        }

        // Parameters section
        const paramsContainer = document.createElement('div');
        paramsContainer.className = 'plugin-parameters-container';
        paramsContainer.style.cssText = `
            flex: 0 0 auto;
            overflow: visible;
            padding: 10px;
        `;

        const paramsTitle = document.createElement('h4');
        paramsTitle.className = 'lit-section-header plugin-parameters-heading';
        paramsTitle.style.cssText = 'margin: 0 0 10px;';
        paramsTitle.textContent = this._tt('Parameters');
        paramsContainer.appendChild(paramsTitle);

        // Always parse metadata from source to determine available parameters.
        // Stale plugin entries can reference files that no longer exist; keep
        // those entries removable instead of aborting the details panel render.
        const currentProject = this.projectController.getCurrentProject();
        const projectPath = currentProject.path;
        const pluginPath = this.path.join(this.pluginDir(projectPath), `${plugin.name}.js`);
        const pluginFileExists = this.fs.existsSync(pluginPath);
        const pluginSource = pluginFileExists ? this.fs.readFileSync(pluginPath, 'utf8') : '';
        const paramMetadata = pluginFileExists ? this.parsePluginParameterMetadata(pluginSource) : {};

        if (!pluginFileExists) {
            const missingFile = document.createElement('div');
            missingFile.style.cssText = `
                margin-bottom: 10px;
                padding: 10px 12px;
                background-color: rgba(255, 136, 0, 0.12);
                border: 1px solid rgba(255, 136, 0, 0.45);
                border-radius: 4px;
                color: var(--color-warning-text);
                font-size: 12px;
                line-height: 1.4;
            `;
            missingFile.textContent = `${this._tt('Plugin file missing:')} ${this.pluginDirLabel()}/${plugin.name}.js. ${this._tt('This entry can be removed and saved.')}`;
            paramsContainer.appendChild(missingFile);
        }

        // A plugin file whose annotation block has been stripped parses to no
        // metadata at all while its saved values sit in plugins.js untouched.
        // Fall back to describing those.
        let metadata = paramMetadata;
        let describedFromValues = false;
        if (Object.keys(metadata).length === 0 && pluginFileExists) {
            const fromValues = this.parameterMetadataFromSavedValues(plugin.parameters, {});
            if (Object.keys(fromValues).length > 0) {
                metadata = fromValues;
                describedFromValues = true;
            }
        }

        if (describedFromValues) {
            const notice = document.createElement('div');
            notice.style.cssText = `
                margin-bottom: 10px;
                padding: 8px 10px;
                background-color: var(--color-accent-tint-10);
                border-left: 3px solid var(--color-accent);
                border-radius: 3px;
                color: var(--color-text-muted);
                font-size: 12px;
                line-height: 1.4;
            `;
            notice.textContent = this._tt('This plugin file carries no parameter annotations, so its saved values are shown as plain fields. Labels, descriptions and pickers are unavailable; the values themselves are correct and editable.');
            paramsContainer.appendChild(notice);
        }

        if (Object.keys(metadata).length === 0) {
            const noParams = document.createElement('div');
            noParams.style.cssText = 'color: var(--color-text-dim); font-size: 13px;';
            noParams.textContent = pluginFileExists ? this._tt('This plugin has no configurable parameters.') : this._tt('No parameters available because the plugin file is missing.');
            paramsContainer.appendChild(noParams);
        } else {
            // Build merged params: all metadata keys, using saved values where available,
            // falling back to @default from metadata
            const mergedParams = {};
            for (const key of Object.keys(metadata)) {
                if (plugin.parameters.hasOwnProperty(key)) {
                    mergedParams[key] = plugin.parameters[key];
                } else {
                    mergedParams[key] = metadata[key].default || '';
                }
            }

            // Organize parameters hierarchically
            const organizedParams = this.organizeParametersHierarchically(mergedParams, metadata);

            // Render organized parameters
            this.renderParameterTree(paramsContainer, plugin, organizedParams, metadata);
        }

        this.detailsContainer.appendChild(paramsContainer);
    }

    /**
     * Organize parameters into hierarchical structure based on @parent relationships
     */
    organizeParametersHierarchically(parameters, metadata) {
        const result = [];
        const paramKeys = Object.keys(parameters);

        // Build a map of children for each parent
        const childrenMap = {};
        for (const key of paramKeys) {
            const meta = metadata[key];
            if (meta && meta.parent) {
                if (!childrenMap[meta.parent]) {
                    childrenMap[meta.parent] = [];
                }
                childrenMap[meta.parent].push(key);
            }
        }

        // Find root parameters (those without parents)
        const rootParams = paramKeys.filter(key => {
            const meta = metadata[key];
            return !meta || !meta.parent;
        });

        // Build tree recursively
        const buildNode = (key) => {
            return {
                key: key,
                children: (childrenMap[key] || []).map(childKey => buildNode(childKey))
            };
        };

        return rootParams.map(key => buildNode(key));
    }

    /**
     * Render parameter tree recursively
     */
    renderParameterTree(container, plugin, nodes, metadata, depth = 0) {
        for (const node of nodes) {
            const key = node.key;
            const meta = metadata[key] || {};
            const value = plugin.parameters.hasOwnProperty(key) ? plugin.parameters[key] : (meta.default || '');

            // Create parameter input with depth information
            const paramItem = this.createParameterInputWithDepth(
                plugin, key, value, meta, depth, Boolean(node.children && node.children.length)
            );
            container.appendChild(paramItem);

            // Render children
            if (node.children && node.children.length > 0) {
                this.renderParameterTree(container, plugin, node.children, metadata, depth + 1);
            }
        }
    }

    /**
     * Create parameter input field with depth information
     */
    isPluginParameterSeparator(key, metadata = {}) {
        if (key === '' || metadata.text === '-' || /^-+$/.test(metadata.text || '')) return true;
        if (/^spacer[|_]/i.test(key)) return true;
        const rule = String(metadata.desc || '').replace(/\s+/g, '');
        return Boolean(metadata.textSpecified && !metadata.text && /^[=-]+$/.test(rule));
    }

    isPluginParameterGroupHeader(key, metadata = {}, hasChildren = false) {
        if (/^---\s*.*?\s*---$/.test(key)) return true;
        return Boolean(hasChildren && metadata.default === null && !metadata.typeSpecified);
    }

    createParameterInputWithDepth(plugin, key, value, metadata, depth, hasChildren = false) {
        const groupMatch = key.match(/^---\s*(.*?)\s*---$/);
        const isSeparator = this.isPluginParameterSeparator(key, metadata);
        const isHeaderOnly = this.isPluginParameterGroupHeader(key, metadata, hasChildren) && !isSeparator;

        const container = document.createElement('div');

        // Calculate indentation based on depth
        const leftPadding = 12 + (depth * 20);

        // Separators are styled differently
        if (isSeparator) {
            container.style.cssText = `
                margin: 10px 0 4px ${leftPadding}px;
                padding: 0;
                border-bottom: 1px solid var(--color-border);
            `;
            return container;
        }

        // Header-only parameters (grouping labels)
        if (isHeaderOnly) {
            container.className = 'lit-section-header rr-plugin-parameter-group';
            // Clean up display name: strip leading arrows/decorators
            const displayName = (metadata.text || groupMatch?.[1] || key).replace(/^->\s*/, '').replace(/<+$/, '').trim();

            container.style.cssText = `
                margin: ${depth > 0 ? '6px' : '10px'} 0 2px 0;
                padding: 5px 10px 5px ${leftPadding}px;
                flex-direction: column;
                align-items: stretch;
            `;

            const header = document.createElement('div');
            header.style.cssText = `
                color: var(--color-text-strong);
                font-weight: bold;
                font-size: 12px;
                text-transform: uppercase;
                letter-spacing: 0.5px;
            `;
            header.textContent = displayName;
            container.appendChild(header);

            if (metadata.desc) {
                const desc = document.createElement('div');
                desc.className = 'rr-plugin-group-description';
                desc.style.cssText = 'color: var(--color-text-muted); font-size: 10px; margin-top: 2px;';
                desc.textContent = metadata.desc;
                container.appendChild(desc);
            }

            return container;
        }

        // Regular parameter
        container.style.cssText = `
            margin-bottom: 4px;
            padding: 6px 8px;
            background-color: ${depth > 0 ? 'var(--color-bg-list-item-alt)' : 'var(--color-bg-list-item)'};
            border-radius: 2px;
            ${depth > 0 ? 'border-left: 2px solid var(--color-border-subtle);' : ''}
            display: grid;
            grid-template-columns: minmax(180px, 38%) minmax(0, 500px);
            align-items: start;
            gap: 8px;
            min-height: 32px;
        `;

        const labelContainer = document.createElement('div');
        labelContainer.style.cssText = `
            min-width: 0;
            padding-left: ${depth * 20}px;
        `;

        const label = document.createElement('div');
        label.style.cssText = 'color: var(--color-text); font-size: 12px; line-height: 1.3;';
        label.textContent = metadata.text || key;
        labelContainer.appendChild(label);

        if (metadata.desc) {
            const desc = document.createElement('div');
            desc.style.cssText = 'color: var(--color-text-muted); font-size: 11px; line-height: 1.2; margin-top: 1px;';
            desc.textContent = metadata.desc;
            labelContainer.appendChild(desc);
        }

        container.appendChild(labelContainer);

        // Input wrapper takes remaining space, capped at a reasonable width
        const inputWrapper = document.createElement('div');
        inputWrapper.style.cssText = 'min-width:0;width:100%;';

        // Shared input style
        const inputStyle = `
            width: 100%;
            padding: 4px 8px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 2px;
            font-size: 12px;
            box-sizing: border-box;
        `;

        // Check if this is a struct or array type
        const isStruct = metadata.type && metadata.type.includes('struct<');
        const isArray = metadata.type && metadata.type.includes('[]');
        const isComplexType = isStruct || isArray;

        const choiceWidget = typeof RRPluginParamWidgets !== 'undefined'
            ? RRPluginParamWidgets.create({
                schema: metadata,
                value,
                onChange: newValue => { plugin.parameters[key] = newValue; },
                context: this.pluginWidgetContext(),
                inputStyle
            })
            : null;
        if (choiceWidget) {
            inputWrapper.appendChild(choiceWidget);
            container.appendChild(inputWrapper);
            return container;
        }

        if (isComplexType) {
            const editButton = document.createElement('button');
            editButton.textContent = this._tt('Edit...');
            editButton.style.cssText = `
                padding: 4px 12px;
                background-color: var(--color-accent);
                color: var(--color-accent-on);
                border: 1px solid var(--color-accent);
                border-radius: 2px;
                cursor: pointer;
                font-size: 11px;
                font-weight: bold;
            `;
            editButton.addEventListener('mouseenter', () => { editButton.style.backgroundColor = 'var(--color-accent-muted)'; });
            editButton.addEventListener('mouseleave', () => { editButton.style.backgroundColor = 'var(--color-accent)'; });
            editButton.addEventListener('click', () => {
                this.showComplexParameterEditor(plugin, key, value, metadata);
            });
            inputWrapper.appendChild(editButton);
            container.appendChild(inputWrapper);
            return container;
        }

        // Handle boolean type
        if (metadata.type === 'boolean') {
            const select = document.createElement('select');
            select.style.cssText = inputStyle;

            const trueOpt = document.createElement('option');
            trueOpt.value = 'true';
            trueOpt.textContent = metadata.on || 'true';
            trueOpt.selected = value === 'true';

            const falseOpt = document.createElement('option');
            falseOpt.value = 'false';
            falseOpt.textContent = metadata.off || 'false';
            // Anything but true reads as false in a plugin (no value, no @default): show what it gets.
            falseOpt.selected = value !== 'true' && value !== true;

            select.appendChild(trueOpt);
            select.appendChild(falseOpt);

            select.addEventListener('change', (e) => {
                plugin.parameters[key] = e.target.value;
            });

            inputWrapper.appendChild(select);
            container.appendChild(inputWrapper);
            return container;
        }

        // Handle number type
        if (metadata.type === 'number') {
            const input = document.createElement('input');
            input.type = 'number';
            input.value = value;
            if (metadata.min !== null) input.min = metadata.min;
            if (metadata.max !== null) input.max = metadata.max;
            input.style.cssText = inputStyle;
            input.addEventListener('change', (e) => {
                plugin.parameters[key] = e.target.value;
            });
            inputWrapper.appendChild(input);
            container.appendChild(inputWrapper);
            return container;
        }

        // RPG Maker 1.5's multi-line text: stored as an ordinary string that
        // happens to contain newlines, unlike `note` below, which is stored
        // JSON-encoded. So this one is written back exactly as typed.
        if (metadata.type === 'multiline_string') {
            const textarea = document.createElement('textarea');
            textarea.value = value === null || value === undefined ? '' : String(value);
            textarea.rows = 4;
            textarea.style.cssText = `${inputStyle}min-height:82px;line-height:1.4;font-family:monospace;resize:vertical;`;
            textarea.addEventListener('change', event => {
                plugin.parameters[key] = event.target.value;
            });
            inputWrapper.appendChild(this.decorateTextCodes(textarea));
            container.appendChild(inputWrapper);
            return container;
        }

        if (metadata.type === 'note') {
            const textarea = document.createElement('textarea');
            const decodedValue = this.parsePluginJsonLayer(value, value ?? '');
            textarea.value = typeof decodedValue === 'string' ? decodedValue : String(value ?? '');
            textarea.rows = 4;
            textarea.style.cssText = `${inputStyle}min-height:82px;line-height:1.4;font-family:monospace;resize:vertical;`;
            textarea.addEventListener('change', event => {
                plugin.parameters[key] = JSON.stringify(event.target.value);
            });
            inputWrapper.appendChild(this.decorateTextCodes(textarea));
            container.appendChild(inputWrapper);
            return container;
        }

        if (metadata.type === 'icon') {
            inputWrapper.appendChild(this.createIconInput(value, newValue => {
                plugin.parameters[key] = newValue;
            }, inputStyle));
            container.appendChild(inputWrapper);
            return container;
        }

        // File under a declared folder: audio folders open the audio picker,
        // other folders list their files.
        if (metadata.type && metadata.type === 'file' && metadata.dir) {
            inputWrapper.appendChild(this.createFileInput(value, metadata.dir, newValue => {
                plugin.parameters[key] = newValue;
            }, inputStyle));
            container.appendChild(inputWrapper);
            return container;
        }

        // Handle other file-like types (animation, common_event, switch, variable, file[])
        if (metadata.type && (metadata.type.includes('file') || metadata.type.includes('animation') || metadata.type.includes('common_event') || metadata.type.includes('switch') || metadata.type.includes('variable'))) {
            const input = document.createElement('input');
            input.type = 'text';
            input.value = value || '';
            input.style.cssText = inputStyle;
            input.placeholder = metadata.dir || '';
            input.addEventListener('change', (e) => {
                plugin.parameters[key] = e.target.value;
            });

            inputWrapper.appendChild(input);
            container.appendChild(inputWrapper);
            return container;
        }

        // Default: text input
        const input = document.createElement('input');
        input.type = 'text';
        input.value = value || '';
        input.style.cssText = inputStyle;
        input.addEventListener('change', (e) => {
            plugin.parameters[key] = e.target.value;
        });

        inputWrapper.appendChild(this.decorateTextCodes(input));
        container.appendChild(inputWrapper);
        return container;
    }

    /**
     * Parse struct definitions from plugin source
     */
    parseStructDefinitions(source) {
        return RRPluginAnnotations.parseStructDefinitions(source);
    }

    /**
     * Parse plugin parameter metadata (type, text, desc, etc.)
     * Only parses the main /*: block, not struct definitions
     */
    /**
     * Describe a plugin's saved parameters when the plugin file describes none.
     *
     * A plugin's parameter schema lives entirely in the `/*:` block at the top
     * of its file, and obfuscated releases ship with that block removed --
     * every VisuStella plugin in a protected distribution has one, and none of
     * them still has an @param. There is nothing left to parse, here or in RPG
     * Maker's own Plugin Manager, so a project's most heavily configured
     * plugins are the ones that appear to have nothing to configure.
     *
     * The values themselves survive in plugins.js, keyed by their own names.
     * Describing each as a plain field restores reading and editing them; the
     * labels, help text and typed pickers are gone with the annotations and
     * cannot be recovered from anywhere.
     */
    parameterMetadataFromSavedValues(parameters, structDefinitions = {}) {
        const metadata = {};
        if (!parameters || typeof parameters !== 'object') return metadata;
        for (const key of Object.keys(parameters)) {
            const schema = this.blankParameterSchema();
            schema.text = this.parameterLabelFromKey(key);
            const known = Object.keys(structDefinitions);
            schema.type = this.inferParameterType(parameters[key], key, structDefinitions);
            if (!this.inferredTypeSurvivesEditing(parameters[key], schema, structDefinitions)) {
                for (const name of Object.keys(structDefinitions)) {
                    if (!known.includes(name)) delete structDefinitions[name];
                }
                schema.type = this.plainTextType(parameters[key]);
            }
            metadata[key] = schema;
        }
        return metadata;
    }

    /**
     * Would opening this parameter in the structured editor and saving it
     * again give back exactly what is stored now?
     *
     * The type was read off the value's shape rather than stated by the
     * plugin, so it is a reading and can be a misreading. Two are already
     * known: an `:eval` parameter holding the source text `[255, 255, 0, 160]`
     * looks like a list and is an expression, and RPG Maker writes its own
     * `__collapsed` bookkeeping into a struct as a bare array where every real
     * field is a string. Both survive being displayed and neither survives
     * being written back byte for byte.
     *
     * Rather than name those cases and wait to be surprised by a third, each
     * reading is checked by performing it: a parameter is only offered as
     * structured if the round trip reproduces it. Anything else falls back to
     * a text box, which is what it would have had anyway.
     */
    inferredTypeSurvivesEditing(rawValue, schema, structDefinitions) {
        const type = String(schema.type || '');
        if (!type.includes('struct<') && !type.includes('[]')) return true;
        const stored = typeof rawValue === 'string' ? rawValue : JSON.stringify(rawValue);
        try {
            const parsed = this.deserializeComplexPluginParameter(rawValue, schema, structDefinitions);
            return this.serializeComplexPluginParameter(parsed, schema, structDefinitions) === stored;
        } catch (error) {
            return false;
        }
    }

    /** The field a value gets when nothing better can be said about it. */
    plainTextType(rawValue) {
        if (rawValue === null || rawValue === undefined) return 'string';
        if (typeof rawValue !== 'string') return 'string';
        return rawValue.includes('\n') || rawValue.length > 80 ? 'multiline_string' : 'string';
    }

    /**
     * The readable half of a parameter key that carries its own type.
     *
     * VisuStella writes each parameter's type into the key itself, because
     * that is how its own loader reads them back: `QoL:struct`,
     * `NewGameCommonEvent:num`, `ActorHPColor:func`. Over three thousand keys
     * in one project are written that way. The suffix is addressed to the
     * plugin, not to whoever is reading the list, and the annotations that
     * would have supplied a real label are gone — so the name without its
     * suffix is the best label left. Returns '' for a key that is not written
     * that way, which leaves the key itself as the label.
     */
    parameterLabelFromKey(key) {
        const match = String(key).match(
            /^(.+):(num|str|eval|json|func|struct|array(?:num|str|eval|json|func|struct))$/i);
        return match ? match[1] : '';
    }

    /** An empty parameter schema in the shape every renderer here expects. */
    blankParameterSchema() {
        return RRPluginAnnotations.blankSchema();
    }

    /**
     * Work out what a saved value is from its own shape.
     *
     * The annotations said what each parameter was; without them the value is
     * the only witness left, and RPG Maker's storage format is unambiguous
     * enough to read. A struct is a JSON object; a list of structs is a JSON
     * array of JSON objects, each encoded as a string; a checkbox is the word
     * true or false. Recognising those is the difference between the settings
     * appearing as one wall of JSON and appearing as the nested sections the
     * plugin author laid out.
     *
     * What cannot be recovered is naming: which of a struct's fields is a
     * colour, a switch, a file. Those stay plain text, which edits correctly
     * and merely offers no picker.
     */
    inferParameterType(rawValue, path, structDefinitions, depth = 0) {
        if (rawValue === null || rawValue === undefined) return 'string';
        const parsed = typeof rawValue === 'string'
            ? this.parsePluginJsonLayer(rawValue, rawValue)
            : rawValue;
        // Deep enough for anything a plugin actually ships, and a stop for
        // anything that turns out to be deeper than that.
        const canRecurse = depth < 8;

        if (canRecurse && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return `struct<${this.defineInferredStruct([parsed], path, structDefinitions, depth)}>`;
        }

        if (Array.isArray(parsed)) {
            // Entries arrive as strings holding JSON, which is how RPG Maker
            // writes a list of structs.
            const entries = parsed.map(entry =>
                typeof entry === 'string' ? this.parsePluginJsonLayer(entry, entry) : entry);
            const allStructs = entries.length > 0 && entries.every(entry =>
                entry && typeof entry === 'object' && !Array.isArray(entry));
            if (allStructs && canRecurse) {
                return `struct<${this.defineInferredStruct(entries, path, structDefinitions, depth)}>[]`;
            }
            return 'string[]';
        }

        if (typeof parsed === 'boolean') return 'boolean';
        if (typeof parsed === 'number' && Number.isFinite(parsed)) return 'number';

        // A string that survived JSON.parse as a *different* string was stored
        // encoded, which is what `note` means here: shown decoded, written back
        // encoded. VisuStella's `:json` and `:func` values are all like this,
        // and the code bodies among them are the reason to notice — edited as
        // plain text they would be written back without their quoting and the
        // plugin could no longer read them.
        if (typeof parsed === 'string' && typeof rawValue === 'string' && parsed !== rawValue) {
            return 'note';
        }

        // Deliberately never `note` from here: a note is stored JSON-encoded,
        // so a value that merely happens to be long would be written back
        // quoted and the plugin could no longer read it. Only the test above,
        // which saw the encoding, may say `note`.
        return this.plainTextType(rawValue);
    }

    /**
     * Register a struct definition for the object(s) found at `path`.
     *
     * `samples` is every object the field was seen holding — one for a plain
     * struct, all of a list's entries for a list of them. Their keys are
     * unioned, because a list's entries need not agree: RPG Maker omits a
     * field left at its default, and a field missing from the definition is
     * one the editor would not offer on any entry.
     */
    defineInferredStruct(samples, path, structDefinitions, depth) {
        const name = this.inferredStructName(path, structDefinitions);
        const fields = {};
        // Claim the name before recursing, so a nested field cannot take it.
        structDefinitions[name] = fields;

        const keys = [];
        for (const sample of samples) {
            for (const key of Object.keys(sample)) {
                if (!keys.includes(key)) keys.push(key);
            }
        }
        for (const key of keys) {
            const witness = samples.find(sample => sample[key] !== undefined);
            const schema = this.blankParameterSchema();
            schema.text = this.parameterLabelFromKey(key);
            schema.type = this.inferParameterType(
                witness[key], `${path} ${key}`, structDefinitions, depth + 1);
            fields[key] = schema;
        }
        return name;
    }

    /** A struct name derived from where the value sits, and used by nothing else. */
    inferredStructName(path, structDefinitions) {
        const base = String(path).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Value';
        let name = base;
        let suffix = 2;
        while (Object.prototype.hasOwnProperty.call(structDefinitions, name)) {
            name = `${base}_${suffix++}`;
        }
        return name;
    }

    parsePluginParameterMetadata(source) {
        const metadata = {};

        // Match only the first comment block /*: ... */
        // This stops at the first */ which ends the main plugin header
        const commentBlock = source.match(/\/\*:([\s\S]*?)\*\//);

        if (!commentBlock) return metadata;

        const lines = commentBlock[0].split('\n');
        let currentParam = null;
        // The last tag applied to the parameter: a line without a tag after `@desc` carries the description on.
        let lastTag = null;

        for (const line of lines) {
            const text = this.normalizeAnnotationLine(line);
            const tokens = this.splitAnnotationLine(text);
            if (!tokens.length) {
                const more = currentParam && metadata[currentParam] ? RRPluginAnnotations.descContinuation(text, lastTag) : '';
                if (more) this.applyAnnotationToSchema(metadata[currentParam], 'desc', more);
                else lastTag = null;
                continue;
            }
            for (const token of tokens) {
                lastTag = token.tag;
                if (token.tag === 'command' || token.tag === 'arg') {
                    currentParam = null;
                    continue;
                }
                if (token.tag === 'param') {
                    if (!token.value) {
                        currentParam = null;
                        continue;
                    }
                    currentParam = token.value;
                    metadata[currentParam] = this.blankParameterSchema();
                    continue;
                }
                if (currentParam && metadata[currentParam]) {
                    this.applyAnnotationToSchema(metadata[currentParam], token.tag, token.value);
                }
            }
        }

        return metadata;
    }


    /** What a save would write, to tell an edited list from the one on disk. */
    _pluginsSignature() {
        const file = this._pluginsFilePath ? this.path.basename(this._pluginsFilePath) : '';
        return JSON.stringify(file === 'plugins.js' && this.scope !== 'editor' ? this.serializeRpgMakerPlugins(this.plugins) : this.serializeReactorPlugins(this.plugins));
    }

    _markPluginsSaved() {
        this._pluginsBaseline = this._pluginsSignature();
    }

    /**
     * Edits not yet saved (parameters, on/off, order, added or removed plugins). The manager is a floating window
     * whose list lives until Save Changes: closing the editor or opening another project asks about these
     * (ProjectController.hasUnsavedChanges) instead of dropping them.
     */
    isDirty() {
        if (this._pluginsBaseline == null || this._pluginsLoadError) return false;
        return this._pluginsSignature() !== this._pluginsBaseline;
    }

    /**
     * Save plugins to the project's plugins file (reactor_plugins.js or plugins.js). `quiet`: no "saved" message
     * (a save of everything). True when it was written.
     */
    async savePlugins({ quiet = false } = {}) {
        try {
            const currentProject = this.projectController.getCurrentProject();
            if (!currentProject || !currentProject.path) {
                await RRDialog.alert(this._tt('No project loaded'), { title: this._tt('Plugin Manager'), kind: 'warning' });
                return false;
            }

            if (this._pluginsLoadError) {
                throw new Error(`${this._pluginsFilePath || 'plugins.js'} could not be read (${this._pluginsLoadError.message}); it was left as it is`);
            }

            const projectPath = currentProject.path;
            if (this._pluginProjectPath && this._pluginProjectPath !== projectPath) {
                throw new Error('Plugin settings belong to a different project; reopen Plugin Manager before saving.');
            }
            // Use the path we loaded from, or default to reactor_plugins.js
            const pluginsPath = this._pluginsFilePath || this.path.join(projectPath, 'js', 'reactor_plugins.js');
            const editorList = this.scope === 'editor';
            if (editorList) this.fs.mkdirSync(this.path.dirname(pluginsPath), { recursive: true });
            this._writeFileAtomic(this.fs, pluginsPath, this.manifestText(pluginsPath), 'utf8');
            this._markPluginsSaved();
            // The editor's own plugins take effect at once: the list is run again (each is told it is going first).
            if (editorList && typeof window !== 'undefined' && window.RREditorPlugins) await window.RREditorPlugins.loadForProject(projectPath);
            if (!quiet) await RRDialog.alert(this._tt('Plugins saved successfully!'), { title: this._tt('Plugin Manager') });
            return true;
        } catch (err) {
            console.error('Error saving plugins:', err);
            await RRDialog.alert(`${this._tt('Error saving plugins:')} ${err.message}`, { title: this._tt('Plugin Manager'), kind: 'error' });
            return false;
        }
    }

    /** The list file's text as the list now stands, for the file at `pluginsPath`. */
    manifestText(pluginsPath) {
        const editorList = this.scope === 'editor';
        const isRpgMakerPluginsFile = !editorList && this.path.basename(pluginsPath) === 'plugins.js';
        const pluginsToWrite = isRpgMakerPluginsFile
            ? this.serializeRpgMakerPlugins(this.plugins)
            : this.serializeReactorPlugins(this.plugins);
        const header = editorList
            ? '// RPG Reactor editor plugins for this project (Plugin Manager › Editor Plugins)\n// Do not edit this file directly - use the Plugin Manager instead\n'
            : isRpgMakerPluginsFile
            ? '// Generated by RPG Maker.\n// Do not edit this file directly.\n'
            : '// Generated by RPG Reactor Plugin Manager\n// Do not edit this file directly - use the Plugin Manager instead\n';
        return `${header}
var $plugins =
${JSON.stringify(pluginsToWrite, null, 4)};
`;
    }

    /**
     * Save Project As: the list as edited, written into the copy at `targetRoot`, at the same place in it as
     * the file it was loaded from. This project's own file is left as it is, and the list stays unsaved here.
     */
    writeListInto(targetRoot) {
        const fromRoot = this._pluginProjectPath, file = this._pluginsFilePath;
        if (!fromRoot || !file || this._pluginsLoadError) return false;
        const rel = this.path.relative(fromRoot, file);
        if (!rel || rel.startsWith('..') || this.path.isAbsolute(rel)) return false;
        const target = this.path.join(targetRoot, rel);
        this.fs.mkdirSync(this.path.dirname(target), { recursive: true });
        this._writeFileAtomic(this.fs, target, this.manifestText(target), 'utf8');
        return true;
    }

    /**
     * The manifest is parsed by every game boot — keep it to what the
     * runtime reads. Help text, author, and url are source-derived and the
     * manager re-parses them from the plugin files on open.
     */
    serializeReactorPlugins(plugins) {
        return (plugins || []).map(plugin => ({
            name: String(plugin.name || ''),
            status: !!plugin.status,
            description: String(plugin.description || ''),
            parameters: plugin.parameters && typeof plugin.parameters === 'object'
                ? plugin.parameters
                : {}
        }));
    }

    serializeRpgMakerPlugins(plugins) {
        return (plugins || []).map(plugin => ({
            name: String(plugin.name || ''),
            status: !!plugin.status,
            description: String(plugin.description || ''),
            parameters: this.serializeRpgMakerPluginParameters(plugin.parameters)
        }));
    }

    serializeRpgMakerPluginParameters(parameters) {
        const result = {};
        if (!parameters || typeof parameters !== 'object') {
            return result;
        }

        for (const [key, value] of Object.entries(parameters)) {
            result[key] = value == null ? '' : String(value);
        }

        return result;
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = PluginManager;
}
