class DistEditorManager {
    constructor() {
        this.isBuilding = false;
        this.modal = null;
        this.worker = null;
        this.downloadProgressRows = new Map();
        this.setupModal();
    }

    setupModal() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        // Rebuilt whenever the language changed since the bake.
        const existing = document.getElementById('dist-editor-modal');
        if (existing) existing.remove();
        this._builtLanguage = (typeof window !== 'undefined' && window.I18n) ? window.I18n.language : 'en';
        const modalHTML = `
            <div id="dist-editor-modal" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0, 0, 0, 0.8); display: none; justify-content: center; align-items: center; z-index: 10001;">
                <div class="rr-modal" style="width: 90%; max-width: 1100px; height: 80vh; max-height: 700px;">
                    <div class="rr-modal-header">
                        <div class="rr-modal-title">${tt('Deploy Editor')}</div>
                        <button id="dist-editor-close-btn" class="rr-modal-close" type="button">×</button>
                    </div>

                    <div style="flex: 1; display: flex; gap: 20px; padding: 20px; overflow: hidden; min-height: 0;">
                        <!-- Left Column: Build Options -->
                        <div class="audio-scroll" style="flex: 0 0 392px; overflow-y: auto; padding-right: 12px; scrollbar-gutter: stable;">
                            <!-- Package Type -->
                            <div style="margin-bottom: 20px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Package Type')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="dist-package-type" value="platform" checked class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Platform-Specific')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('One archive per platform with bundled NW.js runtime')}</div>
                                        </div>
                                    </label>
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="dist-package-type" value="universal" class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Universal')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Single archive with all 3 platform runtimes included')}</div>
                                        </div>
                                    </label>
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="dist-package-type" value="minimal" class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Minimal')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Without NW.js: it downloads on first launch, or users get it themselves')}</div>
                                        </div>
                                    </label>
                                    <label id="dist-download-nw-option" style="display: none; align-items: flex-start; gap: 8px; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px; cursor: pointer;">
                                        <input id="dist-download-nw" type="checkbox" checked class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                        <span>
                                            <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Download NW.js on first launch')}</span>
                                            <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('Off: the package has no NW.js and downloads nothing. Its NWJS.txt says which version to get and where to put it.')}</span>
                                        </span>
                                    </label>
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="dist-package-type" value="web" class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Web')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Browser editor with bundled Reactor One project')}</div>
                                        </div>
                                    </label>
                                    <label id="dist-pack-option" style="display: none; align-items: flex-start; gap: 8px; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px; cursor: pointer;">
                                        <input id="dist-pack-files" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                        <span>
                                            <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Pack files into archives')}</span>
                                            <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('A few zip archives in place of many files, for web hosts with file limits.')}</span>
                                        </span>
                                    </label>
                                    <div id="dist-remote-option" style="display: none; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px;">
                                        <label style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer;">
                                            <input id="dist-remote-on" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                            <span>
                                                <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Play from a server')}</span>
                                                <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('The package is one small page that shows the editor from the address below. For store pages with size limits: the editor itself stays on your server.')}</span>
                                            </span>
                                        </label>
                                        <div id="dist-remote-address" style="display: none; margin-top: 8px;">
                                            <label for="dist-remote-url" style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Editor address')}</label>
                                            <input id="dist-remote-url" class="rr-input" type="url" spellcheck="false" placeholder="https://" style="width: 100%; box-sizing: border-box; margin-top: 4px; font-size: 12px; padding: 5px 7px;">
                                        </div>
                                    </div>
                                </div>
                                <label id="dist-include-demo-option" style="margin-top: 10px; display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input id="dist-include-demo" type="checkbox" checked class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                    <span>
                                        <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Include the Demo project')}</span>
                                        <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('Leave it out for a smaller package: new projects then start from the blank project.')}</span>
                                    </span>
                                </label>
                                ${(window.RRForgeModels ? window.RRForgeModels.PACKS.filter(p => p.ship !== false) : []).map(pack => {
                                    let mb = ''; try { mb = Math.round(window.RRForgeModels.bytes(pack) / 1048576); } catch (_) { /* no manifest */ }
                                    return `<label class="dist-model-option" style="margin-top: 10px; display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input type="checkbox" data-model-pack="${pack.id}" checked class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                    <span>
                                        <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Include: {name} ({mb} MB)').replace('{name}', tt(pack.name)).replace('{mb}', mb)}</span>
                                        <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('Leave it out for a smaller package (some stores limit upload size): the {tool} then downloads it the first time it is opened.').replace('{tool}', window.I18n ? window.I18n.t(pack.usedBy) : pack.usedBy)}</span>
                                    </span>
                                </label>`;
                                }).join('')}
                                <label id="dist-unused-files-option" style="margin-top: 10px; display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input id="dist-unused-files" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                    <span>
                                        <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt("Don't bundle unused files")}</span>
                                        <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt("Leaves out the bundled project's pictures, sounds, models and effects its game never uses. Its Always include list is set when deploying a game.")}</span>
                                    </span>
                                </label>
                            </div>

                            <!-- Platform Selection (for platform type) -->
                            <div id="dist-platform-section" style="margin-bottom: 20px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Select Platform(s)')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="dist-platform-linux" value="linux" checked class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Linux (x64)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('ZIP archive for Linux 64-bit')}</div>
                                        </div>
                                    </label>
                                    <label id="dist-appimage-option" style="display: none; align-items: flex-start; gap: 8px; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px; cursor: pointer;">
                                        <input id="dist-create-linux-appimage" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                        <span>
                                            <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Also create Linux AppImage')}</span>
                                            <span id="dist-appimage-note" style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('Portable x86_64 file emitted beside the Linux ZIP.')}</span>
                                        </span>
                                    </label>
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="dist-platform-win" value="win" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Windows (x64)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('ZIP archive for Windows 64-bit')}</div>
                                        </div>
                                    </label>
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="dist-platform-osx" value="osx" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('macOS (x64)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('ZIP archive for macOS 64-bit')}</div>
                                        </div>
                                    </label>
                                </div>
                            </div>

                            <!-- NW.js Edition -->
                            <div id="dist-nw-section">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('NW.js Edition')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="dist-edition" value="normal" checked class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Normal (Recommended)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Standard NW.js runtime')}</div>
                                        </div>
                                    </label>
                                    <label class="dist-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="dist-edition" value="sdk" class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('SDK')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Includes DevTools — for development/debugging')}</div>
                                        </div>
                                    </label>
                                </div>
                                <div style="margin-top: 10px; display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 8px; align-items: center;">
                                    <label for="dist-nw-version-policy" style="color: var(--color-text-muted); font-size: 11px;">${tt('NW.js version')}</label>
                                    <select id="dist-nw-version-policy" class="rr-select" style="font-size: 12px; padding: 5px 7px;">
                                        <option value="stable">${tt('Latest stable')}</option>
                                        <option value="editor" selected>${tt('Same as editor')}</option>
                                        <option value="exact">${tt('Specific version')}</option>
                                    </select>
                                    <label for="dist-nw-version-exact" style="color: var(--color-text-muted); font-size: 11px;">${tt('Specific version')}</label>
                                    <input id="dist-nw-version-exact" class="rr-input" type="text" placeholder="${tt('Search versions...')}" autocomplete="off" spellcheck="false" disabled style="font-size: 12px; padding: 5px 7px;">
                                    <div id="dist-nw-version-list" class="nw-version-menu" role="listbox" hidden></div>
                                </div>
                                <div style="color: var(--color-text-muted); font-size: 10px; margin-top: 5px; line-height: 1.35;">${tt('Matching local bundles and every NW.js cache are checked before downloading.')}</div>
                                <label id="dist-codec-option" style="display: flex; align-items: center; gap: 8px; margin-top: 10px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input id="dist-include-proprietary-codecs" type="checkbox" checked class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                    <span>
                                        <span style="display:block;color:var(--color-text);font-weight:600;font-size:12px;">${tt('Include third-party H.264/AAC codec')}</span>
                                        <span style="display:block;color:var(--color-text-muted);font-size:10px;line-height:1.35;margin-top:2px;">${tt('Desktop only. Requires a trusted hash for the exact NW.js version and includes LGPL/source and patent notices for redistribution.')}</span>
                                    </span>
                                </label>
                            </div>
                        </div>

                        <!-- Right Column: Output, Log, Actions -->
                        <div style="flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0;">
                            <!-- Output Directory -->
                            <div style="margin-bottom: 16px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Output Directory')}</h3>
                                <div style="display: flex; gap: 8px; align-items: center;">
                                    <input type="text" id="dist-output-path" value="dist-editor" readonly style="flex: 1; padding: 6px 10px; background-color: var(--color-bg-surface); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 2px; font-size: 13px; font-family: inherit; min-width: 0;">
                                    <button id="dist-select-output-btn" class="graphic-selector-button" style="padding: 6px 14px; font-size: 12px; flex-shrink: 0;">${tt('Choose...')}</button>
                                </div>
                            </div>

                            <!-- Progress -->
                            <div id="dist-progress-container" style="margin-bottom: 12px; display: none;">
                                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                                    <span id="dist-progress-status" style="color: var(--color-text); font-size: 13px;">${tt('Building...')}</span>
                                    <span id="dist-progress-percent" style="color: var(--color-text-muted); font-size: 12px;">0%</span>
                                </div>
                                <div style="background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; height: 20px; overflow: hidden;">
                                    <div id="dist-progress-bar" style="height: 100%; width: 0%; background: linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-hover)); transition: width 0.3s ease; border-radius: 3px;"></div>
                                </div>
                            </div>

                            <!-- Build Log -->
                            <div style="flex: 1; display: flex; flex-direction: column; min-height: 0;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Build Log')}</h3>
                                <div id="dist-log" class="audio-scroll" style="flex: 1; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; padding: 12px; overflow-y: auto; font-family: 'Consolas', 'Monaco', monospace; font-size: 12px; color: var(--color-text); white-space: pre-wrap; word-wrap: break-word;">
                                    <div style="color: var(--color-text-muted);">${tt('Ready. Select options and click "Start Build".')}</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="rr-modal-footer" style="flex-shrink: 0;">
                        <button id="dist-cancel-btn" class="rr-btn-secondary" style="display: none;">${tt('Cancel Build')}</button>
                        <button id="dist-start-btn" class="rr-button-primary">${tt('Start Build')}</button>
                    </div>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
        this.modal = document.getElementById('dist-editor-modal');
        document.getElementById('dist-output-path').value =
            DeploymentPathPreferences.load('editor', 'dist-editor');
        this.versionPicker = new NwVersionPicker(
            document.getElementById('dist-nw-version-exact'),
            document.getElementById('dist-nw-version-list'));
        this.setupEventListeners();
    }

    setupEventListeners() {
        const closeBtn = document.getElementById('dist-editor-close-btn');
        const startBtn = document.getElementById('dist-start-btn');
        const cancelBtn = document.getElementById('dist-cancel-btn');
        const selectOutputBtn = document.getElementById('dist-select-output-btn');
        const versionPolicy = document.getElementById('dist-nw-version-policy');

        closeBtn.addEventListener('click', () => this.close());
        startBtn.addEventListener('click', () => this.startBuild());
        cancelBtn.addEventListener('click', () => this.cancelBuild());
        selectOutputBtn.addEventListener('click', () => this.selectOutputDirectory());
        versionPolicy.addEventListener('change', () => {
            this.versionPicker.setEnabled(versionPolicy.value === 'exact');
        });
        document.getElementById('dist-platform-linux').addEventListener('change', () => this.updatePlatformVisibility());
        document.getElementById('dist-remote-on').addEventListener('change', () => this.updatePlatformVisibility());
        document.getElementById('dist-include-demo').addEventListener('change', () => this.updatePlatformVisibility());

        // Close on background click
        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        // Show/hide platform section based on package type
        const typeRadios = this.modal.querySelectorAll('input[name="dist-package-type"]');
        typeRadios.forEach(radio => {
            radio.addEventListener('change', () => this.updatePlatformVisibility());
        });
        // Don't bundle unused files: kept for the kind of package it was set for.
        document.getElementById('dist-unused-files').addEventListener('change', event => {
            const prefs = window.DeploymentAssetPreferences, type = this.modal.querySelector('input[name="dist-package-type"]:checked').value;
            prefs?.saveUnusedFiles(event.target.checked, localStorage, prefs.distUnusedFilesKey(type));
        });

        // Option label hover effects (gold theme)
        const labels = this.modal.querySelectorAll('.dist-option-label');
        labels.forEach(label => {
            label.addEventListener('mouseenter', () => {
                label.style.borderColor = 'var(--color-accent-border-strong)';
                label.style.backgroundColor = 'var(--color-bg-base)';
            });
            label.addEventListener('mouseleave', () => {
                label.style.borderColor = 'var(--color-border)';
                label.style.backgroundColor = 'var(--color-bg-panel)';
            });
        });

    }

    /** Whether the Web package is one page that shows the editor from a server, and that address: kept apart from a game's. */
    remotePreference() {
        return this._remotePreference || (this._remotePreference = Object.assign(Object.create(window.WebRemotePreference), { KEY: 'rr-dist-web-remote' }));
    }

    updatePlatformVisibility() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const type = this.modal.querySelector('input[name="dist-package-type"]:checked').value;
        const section = document.getElementById('dist-platform-section');
        const web = type === 'web';
        section.style.display = type === 'platform' ? 'block' : 'none';
        document.getElementById('dist-nw-section').style.display = web ? 'none' : 'block';
        // The Web package as one page that shows the editor from a server: with it on there is nothing to pack.
        const remoteBox = document.getElementById('dist-remote-on'), remoteUrl = document.getElementById('dist-remote-url');
        const kept = this.remotePreference().load();
        if (!this._remoteShown) { this._remoteShown = true; remoteBox.checked = kept.on; remoteUrl.value = kept.url; }
        const remote = web && remoteBox.checked;
        document.getElementById('dist-remote-option').style.display = web ? 'block' : 'none';
        document.getElementById('dist-remote-address').style.display = remote ? 'block' : 'none';
        document.getElementById('dist-pack-option').style.display = web && !remote ? 'flex' : 'none';
        document.getElementById('dist-pack-files').checked = web && !remote && !!window.WebPackPreference?.load();
        // Remembered for each kind of package: on for Web, off for desktop until changed.
        const prefs = window.DeploymentAssetPreferences;
        if (prefs) document.getElementById('dist-unused-files').checked = prefs.loadUnusedFiles(localStorage, prefs.distUnusedFilesKey(type), web);
        // The Web package plays the Demo, so it always has it; without the Demo there is nothing to leave unused files out of.
        const demo = web || document.getElementById('dist-include-demo').checked;
        document.getElementById('dist-include-demo-option').style.display = web ? 'none' : 'flex';
        // Model packs: remembered for each kind of package, in for desktop and out for Web until changed (the web
        // editor fetches them from rpgreactor.org, and storefronts for web games cap upload size).
        for (const box of document.querySelectorAll('[data-model-pack]')) {
            const kept = localStorage.getItem(`rr.dist.modelPack.${type}.${box.dataset.modelPack}`);
            box.checked = kept === null ? !web : kept === '1';
        }
        document.getElementById('dist-unused-files-option').style.display = demo ? 'flex' : 'none';
        document.getElementById('dist-download-nw-option').style.display = type === 'minimal' ? 'flex' : 'none';
        const codec = document.getElementById('dist-include-proprietary-codecs');
        const codecOption = document.getElementById('dist-codec-option');
        const disabled = type === 'minimal' || web;
        if (disabled && !codec.disabled) codec.dataset.restoreChecked = String(codec.checked);
        codec.disabled = disabled;
        if (codec.disabled) codec.checked = false;
        else if (codec.dataset.restoreChecked !== 'false') codec.checked = true;
        codecOption.style.opacity = codec.disabled ? '0.5' : '1';
        codecOption.style.cursor = codec.disabled ? 'not-allowed' : 'pointer';
        const appImageCheckbox = document.getElementById('dist-create-linux-appimage');
        const appImageOption = document.getElementById('dist-appimage-option');
        const appImageNote = document.getElementById('dist-appimage-note');
        const hostSupported = typeof process !== 'undefined' && process.platform === 'linux' && process.arch === 'x64';
        const linuxSelected = document.getElementById('dist-platform-linux').checked;
        appImageCheckbox.disabled = !hostSupported || type !== 'platform' || !linuxSelected;
        if (appImageCheckbox.disabled) appImageCheckbox.checked = false;
        appImageOption.style.display = type === 'platform' && linuxSelected ? 'flex' : 'none';
        appImageOption.style.opacity = appImageCheckbox.disabled ? '0.5' : '1';
        appImageOption.style.cursor = appImageCheckbox.disabled ? 'not-allowed' : 'pointer';
        appImageNote.textContent = !hostSupported
            ? tt('Creation requires RPG Reactor running on Linux x86_64.')
            : tt('Portable x86_64 file emitted beside the Linux ZIP.');
    }

    open() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (typeof window !== 'undefined' && window.I18n
            && this._builtLanguage !== window.I18n.language && !this.worker) {
            this.setupModal();
        }
        this.modal.style.display = 'flex';
        // Tab stays inside, Escape closes as the cross does, and the focus goes back to what opened the dialog.
        window.RRKeyboardNavigation?.modal(this.modal, { onEscape: () => this.close() })?.enter();
        this.clearLog();
        this.resetProgress();
        this.updatePlatformVisibility();
        this.log(tt('Ready. Select options and click "Start Build".'), 'var(--color-text-muted)');
        this.versionPicker.load().catch(() => {});
    }

    async close() {
        if (this.isBuilding) {
            const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
            const confirmed = await RRDialog.confirm(tt('A build is in progress. Close anyway?'), {
                title: tt('Deploy Editor'), ok: tt('Cancel Build'), cancel: tt('Keep Building'), danger: true
            });
            if (!confirmed) return;
            // The build may have finished while the question was up.
            if (this.isBuilding) this.cancelBuild();
        }
        this.versionPicker.close();
        this.modal.style.display = 'none';
        this.modal._rrModalKeys?.leave();
    }

    async selectOutputDirectory() {
        const outputPath = document.getElementById('dist-output-path');
        const folder = await RRFolderPicker.pick({ startIn: outputPath.value });
        if (folder) {
            outputPath.value = folder;
            DeploymentPathPreferences.save('editor', outputPath.value);
        }
    }

    clearLog() {
        document.getElementById('dist-log').innerHTML = '';
        this.downloadProgressRows.clear();
    }

    log(message, color = 'var(--color-text)') {
        const logDiv = document.getElementById('dist-log');
        const line = document.createElement('div');
        line.textContent = message;
        line.style.color = color;
        logDiv.appendChild(line);
        logDiv.scrollTop = logDiv.scrollHeight;
    }

    /**
     * The worker's line in the editor's language: the phrase it sent with it (build-scripts/build-phrases.cjs:
     * { text, values, indent }, a value itself a phrase or data) through I18n.formatText, else the English it sent.
     */
    workerText(phrase, english) {
        const i18n = typeof window !== 'undefined' ? window.I18n : null;
        if (!phrase || !i18n || typeof i18n.formatText !== 'function') return english;
        const render = value => {
            if (!value || typeof value !== 'object' || typeof value.text !== 'string') return value == null ? '' : String(value);
            const values = {};
            for (const [key, item] of Object.entries(value.values || {})) values[key] = render(item);
            return (value.indent || '') + i18n.formatText(value.text, values);
        };
        try { return render(phrase); } catch { return english; }
    }

    updateDownloadProgress(message) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const logDiv = document.getElementById('dist-log');
        let entry = this.downloadProgressRows.get(message.id);
        if (!entry) {
            const row = document.createElement('div');
            row.className = 'rr-download-progress';
            const header = document.createElement('div');
            header.className = 'rr-download-progress-header';
            const label = document.createElement('span');
            label.className = 'rr-download-progress-label';
            const detail = document.createElement('span');
            detail.className = 'rr-download-progress-detail';
            header.append(label, detail);
            const track = document.createElement('div');
            track.className = 'rr-download-progress-track';
            track.setAttribute('role', 'progressbar');
            const fill = document.createElement('div');
            fill.className = 'rr-download-progress-fill';
            track.appendChild(fill);
            row.append(header, track);
            logDiv.appendChild(row);
            entry = { label, detail, track, fill };
            this.downloadProgressRows.set(message.id, entry);
        }

        const mib = bytes => `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 1 : 2)} MiB`;
        const hasTotal = message.total > 0;
        const percent = hasTotal ? Math.min(100, (message.downloaded / message.total) * 100) : null;
        entry.label.textContent = message.label;
        entry.label.title = message.label;
        entry.fill.classList.toggle('is-indeterminate', !hasTotal && !['complete', 'failed'].includes(message.state));
        entry.fill.classList.toggle('is-failed', message.state === 'failed');
        entry.fill.style.width = message.state === 'complete' ? '100%' : hasTotal ? `${percent}%` : '38%';
        entry.track.setAttribute('aria-label', `${tt('Downloading')} ${message.label}`);
        if (percent === null) entry.track.removeAttribute('aria-valuenow');
        else entry.track.setAttribute('aria-valuenow', String(Math.round(percent)));

        if (message.state === 'complete') {
            entry.detail.textContent = `${tt('Complete -')} ${mib(message.downloaded)}`;
        } else if (message.state === 'failed') {
            entry.detail.textContent = `${tt('Failed after')} ${message.attempt} ${tt('attempts')}`;
        } else if (message.state === 'retrying') {
            entry.detail.textContent = `${tt('Retrying')} ${message.attempt}/${message.maxAttempts} - ${mib(message.downloaded)}`;
        } else if (hasTotal) {
            entry.detail.textContent = `${Math.round(percent)}% - ${mib(message.downloaded)} / ${mib(message.total)}`;
        } else {
            entry.detail.textContent = `${mib(message.downloaded)} ${tt('downloaded')}`;
        }
        logDiv.scrollTop = logDiv.scrollHeight;
    }

    updateProgress(percent, status) {
        const container = document.getElementById('dist-progress-container');
        const bar = document.getElementById('dist-progress-bar');
        const pctLabel = document.getElementById('dist-progress-percent');
        const statusLabel = document.getElementById('dist-progress-status');

        container.style.display = 'block';
        bar.style.width = `${Math.min(100, Math.max(0, percent))}%`;
        pctLabel.textContent = `${Math.round(percent)}%`;
        if (status) statusLabel.textContent = status;

        if (percent >= 100) {
            bar.style.background = 'linear-gradient(90deg, #16825d, #1db954)';
        } else {
            bar.style.background = 'linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-hover))';
        }
    }

    resetProgress() {
        const container = document.getElementById('dist-progress-container');
        const bar = document.getElementById('dist-progress-bar');
        container.style.display = 'none';
        bar.style.width = '0%';
        bar.style.background = 'linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-hover))';
        document.getElementById('dist-progress-percent').textContent = '0%';
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        document.getElementById('dist-progress-status').textContent = tt('Building...');
    }

    async startBuild() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const packageType = this.modal.querySelector('input[name="dist-package-type"]:checked').value;
        const edition = this.modal.querySelector('input[name="dist-edition"]:checked').value;
        const includeProprietaryCodecs = document.getElementById('dist-include-proprietary-codecs').checked;
        const createLinuxAppImage = document.getElementById('dist-create-linux-appimage').checked;
        const webRemoteOn = packageType === 'web' && document.getElementById('dist-remote-on').checked;
        const webRemoteUrl = webRemoteOn ? this.remotePreference().address(document.getElementById('dist-remote-url').value) : '';
        if (webRemoteOn && !webRemoteUrl) {
            await RRDialog.alert(tt('Enter the address the editor is opened at. It starts with https://'), { title: tt('Deploy Editor') });
            return;
        }
        if (packageType === 'web') this.remotePreference().save(webRemoteOn, webRemoteUrl || document.getElementById('dist-remote-url').value.trim());
        const packWebFiles = packageType === 'web' && !webRemoteOn && document.getElementById('dist-pack-files').checked;
        if (packageType === 'web' && !webRemoteOn) window.WebPackPreference?.save(packWebFiles);
        const prefs = window.DeploymentAssetPreferences;
        const leaveOut = document.getElementById('dist-unused-files').checked;
        const unusedFiles = leaveOut ? 'all' : 'off';
        const includeDemo = packageType === 'web' || document.getElementById('dist-include-demo').checked;
        const includeModels = [...document.querySelectorAll('[data-model-pack]')].filter(box => box.checked).map(box => box.dataset.modelPack);
        for (const box of document.querySelectorAll('[data-model-pack]')) localStorage.setItem(`rr.dist.modelPack.${packageType}.${box.dataset.modelPack}`, box.checked ? '1' : '0');
        const downloadNwOnLaunch = document.getElementById('dist-download-nw').checked;
        prefs?.saveUnusedFiles(leaveOut, localStorage, prefs.distUnusedFilesKey(packageType));

        // Determine platforms
        let platforms;
        if (packageType === 'platform') {
            platforms = [];
            if (document.getElementById('dist-platform-linux').checked) platforms.push('linux');
            if (document.getElementById('dist-platform-win').checked) platforms.push('win');
            if (document.getElementById('dist-platform-osx').checked) platforms.push('osx');
            if (platforms.length === 0) {
                await RRDialog.alert(tt('Please select at least one platform.'), { title: tt('Deploy Editor') });
                return;
            }
        } else {
            // universal/minimal don't need platform selection from UI
            platforms = packageType === 'universal' ? ['linux', 'win', 'osx'] : [];
        }

        const pathModule = require('path');
        const fs = require('fs');
        const outputPath = document.getElementById('dist-output-path').value;

        // Resolve app root (same logic as BuildManager)
        let appRoot = __dirname;
        if (!fs.existsSync(pathModule.join(appRoot, 'build-scripts', 'dist-editor-worker.js'))) {
            appRoot = pathModule.resolve(__dirname, '..');
        }
        if (!fs.existsSync(pathModule.join(appRoot, 'build-scripts', 'dist-editor-worker.js'))) {
            appRoot = process.cwd();
        }

        const outputDir = pathModule.isAbsolute(outputPath)
            ? outputPath
            : pathModule.join(appRoot, outputPath);

        const editorNwVersion = process.versions.nw || process.versions['node-webkit'];
        if (packageType !== 'web' && !editorNwVersion) {
            await RRDialog.alert(tt('Could not determine the editor NW.js version.'), { title: tt('Deploy Editor'), kind: 'error' });
            return;
        }
        const nwVersionPolicy = document.getElementById('dist-nw-version-policy').value;
        const exactNwVersion = document.getElementById('dist-nw-version-exact').value.trim().replace(/^v/i, '');
        if (packageType !== 'web' && nwVersionPolicy === 'exact') {
            try { await this.versionPicker.load(); }
            catch {
                await RRDialog.alert(tt('NW.js versions are unavailable. Connect to the internet or choose Same as editor.'), { title: tt('Deploy Editor'), kind: 'warning' });
                return;
            }
            if (!this.versionPicker.hasVersion(exactNwVersion)) {
                await RRDialog.alert(tt('Select an available NW.js version from the searchable list.'), { title: tt('Deploy Editor') });
                return;
            }
        }

        this.isBuilding = true;
        document.getElementById('dist-start-btn').style.display = 'none';
        document.getElementById('dist-cancel-btn').style.display = 'block';

        this.clearLog();
        this.log(tt('Launching distribution worker...'), 'var(--color-link)');
        this.log(`${tt('App root:')} ${appRoot}`, 'var(--color-text-muted)');

        try {
            const { Worker } = require('worker_threads');
            const workerPath = pathModule.join(appRoot, 'build-scripts', 'dist-editor-worker.js');
            if (!fs.existsSync(workerPath)) {
                throw new Error(`${tt('Worker not found at:')} ${workerPath}`);
            }

            this.worker = new Worker(workerPath, {
                workerData: {
                    appRoot,
                    platforms,
                    packageType,
                    edition,
                    nwVersion: nwVersionPolicy === 'exact' ? exactNwVersion : editorNwVersion,
                    nwVersionPolicy,
                    editorNwVersion,
                    editorExecPath: process.execPath,
                    includeProprietaryCodecs,
                    createLinuxAppImage,
                    packWebFiles,
                    webRemoteUrl,
                    unusedFiles,
                    includeDemo,
                    includeModels,
                    downloadNwOnLaunch,
                    releaseBuild: false,
                    releaseHashManifestPath: process.env.RPG_REACTOR_RELEASE_HASH_MANIFEST ||
                        pathModule.join(appRoot, 'build-scripts', 'release-hashes.json'),
                    outputDir,
                }
            });

            // A cancelled build's worker still reports (its exit comes after the cancel and may end the next build): only this build's own count.
            const worker = this.worker;
            const current = () => this.worker === worker;
            this.worker.on('message', (msg) => {
                if (!current()) return;
                if (msg.type === 'log') {
                    this.log(this.workerText(msg.phrase, msg.message), msg.color || 'var(--color-text)');
                } else if (msg.type === 'progress') {
                    this.updateProgress(msg.percent, this.workerText(msg.statusPhrase, msg.status));
                } else if (msg.type === 'download-progress') {
                    this.updateDownloadProgress(msg);
                } else if (msg.type === 'done') {
                    if (msg.success) {
                        this.log('', 'var(--color-text)');
                        this.log(`${tt('Output directory:')} ${outputDir}`, 'var(--color-text)');
                        this.updateProgress(100, tt('Build complete!'));
                    }
                }
            });

            this.worker.on('error', (err) => {
                if (!current()) return;
                this.log('', 'var(--color-text)');
                this.log('========================================', 'var(--color-danger-bright)');
                this.log(tt('Worker error:'), 'var(--color-danger-bright)');
                this.log(err.message || String(err), 'var(--color-danger-bright)');
                this.log('========================================', 'var(--color-danger-bright)');
                this.buildFinished();
            });

            this.worker.on('exit', (code) => {
                if (!current()) return;
                if (code !== 0 && this.isBuilding) {
                    this.log(`${tt('Worker exited with code')} ${code}`, 'var(--color-danger-bright)');
                }
                this.buildFinished();
            });

        } catch (error) {
            this.log('', 'var(--color-text)');
            this.log('========================================', 'var(--color-danger-bright)');
            this.log(tt('Error starting build:'), 'var(--color-danger-bright)');
            this.log(error.message, 'var(--color-danger-bright)');
            if (error.stack) this.log(error.stack, 'var(--color-danger-bright)');
            this.log('========================================', 'var(--color-danger-bright)');
            this.buildFinished();
        }
    }

    buildFinished() {
        this.isBuilding = false;
        this.worker = null;
        document.getElementById('dist-start-btn').style.display = 'block';
        document.getElementById('dist-cancel-btn').style.display = 'none';
    }

    cancelBuild() {
        if (this.worker) {
            const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
            this.worker.terminate();
            this.log('', 'var(--color-text)');
            this.log(tt('Build cancelled by user.'), '#ffaa00');
            this.buildFinished();
        }
    }
}
