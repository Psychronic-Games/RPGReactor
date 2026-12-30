/** Whether a Web build packs its files, remembered between deployments (and shared with the editor's own Web build). */
const WebPackPreference = {
    KEY: 'rr-web-pack-files',
    load() { try { return localStorage.getItem(this.KEY) === '1'; } catch (error) { return false; } },
    save(on) { try { localStorage.setItem(this.KEY, on ? '1' : '0'); } catch (error) { /* a preference only */ } },
};
if (typeof window !== 'undefined') window.WebPackPreference = WebPackPreference;

/** Whether a Web build is one page that shows the game from a server, and that address, remembered between deployments. */
const WebRemotePreference = {
    KEY: 'rr-web-remote',
    load() { try { const kept = JSON.parse(localStorage.getItem(this.KEY) || '{}'); return { on: !!kept.on, url: typeof kept.url === 'string' ? kept.url : '' }; } catch (error) { return { on: false, url: '' }; } },
    save(on, url) { try { localStorage.setItem(this.KEY, JSON.stringify({ on: !!on, url: String(url || '') })); } catch (error) { /* a preference only */ } },
    /** The address as a browser may be sent to it (https or http), or ''. */
    address(value) {
        try { const url = new URL(String(value || '').trim()); return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname && !url.username && !url.password ? url.href : ''; }
        catch (error) { return ''; }
    },
};
if (typeof window !== 'undefined') window.WebRemotePreference = WebRemotePreference;

class BuildManager {
    constructor() {
        this.isBuilding = false;
        this.modal = null;
        this.worker = null;
        this.downloadProgressRows = new Map();
        this.setupModal();
    }

    setupModal() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        // The markup bakes tt() at build time; rebuilding replaces it, and
        // open() rebuilds whenever the language changed since the bake.
        const existing = document.getElementById('build-modal');
        if (existing) existing.remove();
        this._builtLanguage = (typeof window !== 'undefined' && window.I18n) ? window.I18n.language : 'en';
        // Create build modal HTML
        const modalHTML = `
            <div id="build-modal" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0, 0, 0, 0.8); display: none; justify-content: center; align-items: center; z-index: 10001;">
                <div class="rr-modal" style="width: 90%; max-width: 1100px; height: 80vh; max-height: 700px;">
                    <div class="rr-modal-header">
                        <div class="rr-modal-title">${tt('Deploy Game')}</div>
                        <button id="build-modal-close-btn" class="rr-modal-close" type="button">×</button>
                    </div>

                    <div style="flex: 1; display: flex; gap: 20px; padding: 20px; overflow: hidden; min-height: 0;">
                        <!-- Left Column: Build Options -->
                        <div class="audio-scroll" style="flex: 0 0 380px; overflow-y: auto; padding-right: 12px; scrollbar-gutter: stable;">
                            <div style="margin-bottom: 20px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Select Platform(s)')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="build-platform-win" value="win" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Windows (x64)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Build .exe for Windows 64-bit')}</div>
                                        </div>
                                    </label>

                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="build-platform-mac" value="mac" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('macOS (x64)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Build .app for macOS 64-bit')}</div>
                                        </div>
                                    </label>

                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="build-platform-linux" value="linux" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Linux (x64)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Build executable for Linux 64-bit')}</div>
                                        </div>
                                    </label>
                                    <label id="build-appimage-option" style="display: none; align-items: flex-start; gap: 8px; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-create-linux-appimage" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                        <span>
                                            <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Also create Linux AppImage')}</span>
                                            <span id="build-appimage-note" style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('Portable x86_64 file emitted beside the Linux folder.')}</span>
                                        </span>
                                    </label>

                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="build-platform-web" value="web" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Web (HTML5)')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Build for browser deployment')}</div>
                                        </div>
                                    </label>
                                    <label id="build-pack-option" style="display: none; align-items: flex-start; gap: 8px; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-pack-files" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                        <span>
                                            <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Pack files into archives')}</span>
                                            <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('A few zip archives in place of many files, for web hosts with file limits.')}</span>
                                        </span>
                                    </label>

                                    <div id="build-remote-option" style="display: none; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px;">
                                        <label style="display: flex; align-items: flex-start; gap: 8px; cursor: pointer;">
                                            <input id="build-remote-on" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                            <span>
                                                <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Play from a server')}</span>
                                                <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('The build is one small page that shows the game from the address below. For store pages with size limits, such as itch.io: the game itself stays on your server.')}</span>
                                            </span>
                                        </label>
                                        <div id="build-remote-address" style="display: none; margin-top: 8px;">
                                            <label for="build-remote-url" style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Game address')}</label>
                                            <input id="build-remote-url" class="rr-input" type="url" spellcheck="false" placeholder="https://" style="width: 100%; box-sizing: border-box; margin-top: 4px; font-size: 12px; padding: 5px 7px;">
                                        </div>
                                    </div>

                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="checkbox" id="build-platform-online" value="online" class="system-checkbox" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Online Server')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Puts the game and its server in a web folder, ready for players')}</div>
                                        </div>
                                    </label>
                                    <div id="build-online-option" style="display: none; margin-left: 28px; padding: 7px 9px; background: var(--color-bg-surface); border: 1px solid var(--color-border-subtle); border-left: 2px solid var(--color-accent-border); border-radius: 4px;">
                                        <label for="build-online-folder" style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Server folder')}</label>
                                        <div style="display: flex; gap: 6px; margin-top: 4px;">
                                            <input id="build-online-folder" class="rr-input" type="text" spellcheck="false" readonly style="flex: 1; min-width: 0; font-size: 12px; padding: 5px 7px;">
                                            <button id="build-online-folder-btn" type="button" class="graphic-selector-button" style="padding: 4px 10px; font-size: 11px; flex-shrink: 0;">${tt('Choose...')}</button>
                                        </div>
                                        <div id="build-online-summary" style="margin-top: 8px; color: var(--color-text-muted); font-size: 11px; line-height: 1.35;"></div>
                                        <div style="color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 4px;">${tt('Files in this folder stay unless the game replaces them. Desktop builds made at the same time connect to this address.')}</div>
                                        <label style="display: flex; align-items: flex-start; gap: 8px; margin-top: 8px; cursor: pointer;">
                                            <input id="build-online-pack" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                            <span>
                                                <span style="display: block; color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Pack files into archives')}</span>
                                                <span style="display: block; color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 2px;">${tt('Leave this off unless your host limits how many files you can have.')}</span>
                                            </span>
                                        </label>
                                    </div>
                                </div>
                            </div>

                            <div>
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('NW.js Runtime')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="build-runtime-source" value="bundled" checked class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Automatic: Bundled / Cache First')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt("Reuses RPG Reactor's runtime or a matching cached archive before downloading")}</div>
                                        </div>
                                    </label>

                                    <label class="build-option-label" style="display: flex; align-items: center; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer; transition: all 0.2s;">
                                        <input type="radio" name="build-runtime-source" value="download" class="system-radio" style="margin-right: 10px;">
                                        <div style="flex: 1;">
                                            <div style="color: var(--color-text); font-weight: 600; font-size: 13px;">${tt('Official Download / Cache')}</div>
                                            <div style="color: var(--color-text-muted); font-size: 11px;">${tt('Uses a matching official cache, otherwise downloads from dl.nwjs.io')}</div>
                                        </div>
                                    </label>
                                </div>
                                <div style="color: var(--color-text-muted); font-size: 11px; margin-top: 4px;">${tt('Only applies to desktop platforms (Windows, macOS, Linux)')}</div>
                                <div style="margin-top: 10px; display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 8px; align-items: center;">
                                    <label for="build-nw-version-policy" style="color: var(--color-text-muted); font-size: 11px;">${tt('Fallback version')}</label>
                                    <select id="build-nw-version-policy" class="rr-select" style="font-size: 12px; padding: 5px 7px;">
                                        <option value="stable">${tt('Latest stable')}</option>
                                        <option value="editor" selected>${tt('Same as editor')}</option>
                                        <option value="exact">${tt('Specific version')}</option>
                                    </select>
                                    <label for="build-nw-version-exact" style="color: var(--color-text-muted); font-size: 11px;">${tt('Specific version')}</label>
                                    <input id="build-nw-version-exact" class="rr-input" type="text" placeholder="${tt('Search versions...')}" autocomplete="off" spellcheck="false" disabled style="font-size: 12px; padding: 5px 7px;">
                                    <div id="build-nw-version-list" class="nw-version-menu" role="listbox" hidden></div>
                                </div>
                                <div style="color: var(--color-text-muted); font-size: 10px; margin-top: 5px; line-height: 1.35;">${tt('Bundled and cached runtimes are checked before an official download.')}</div>
                                <label id="build-codec-option" style="display: flex; align-items: flex-start; gap: 8px; margin-top: 10px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input id="build-include-proprietary-codecs" type="checkbox" checked class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 1px 0 0;">
                                    <span>
                                        <span style="display:block;color:var(--color-text);font-weight:600;font-size:12px;">${tt('Include third-party H.264/AAC codec')}</span>
                                        <span id="build-codec-note" style="display:block;color:var(--color-text-muted);font-size:10px;line-height:1.35;margin-top:2px;">${tt('Desktop only. Requires a trusted hash for the exact NW.js version and includes LGPL/source and patent notices for redistribution.')}</span>
                                    </span>
                                </label>
                            </div>

                            <div style="margin-top: 10px;">
                                <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input id="build-filter-locales" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                    <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Include selected locales only')}</span>
                                </label>
                                <div id="build-locale-selection" hidden style="margin-top: 8px; padding: 8px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px;">
                                    <div style="display: flex; gap: 6px; margin-bottom: 6px;">
                                        <button id="build-locales-all" type="button" class="graphic-selector-button" style="padding: 4px 8px; font-size: 10px;">${tt('Select All')}</button>
                                        <button id="build-locales-english" type="button" class="graphic-selector-button" style="padding: 4px 8px; font-size: 10px;">${tt('English Only')}</button>
                                    </div>
                                    <div id="build-locale-list" class="audio-scroll" style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px 8px; max-height: 170px; overflow-y: auto; padding-right: 8px;"></div>
                                    <div style="color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 6px;">${tt('English (US) is always included as fallback. Desktop builds only.')}</div>
                                </div>
                            </div>

                            <div style="margin-top: 20px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Asset Optimization')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-optimize-png" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                        <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Losslessly optimize PNG files (Oxipng)')}</span>
                                    </label>
                                    <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-optimize-audio" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                        <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Compress audio (lossy)')}</span>
                                    </label>
                                </div>
                                <div style="margin-top: 8px; display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 8px; align-items: center;">
                                    <label for="build-audio-quality" style="color: var(--color-text-muted); font-size: 11px;">${tt('Audio quality')}</label>
                                    <select id="build-audio-quality" class="rr-select" style="font-size: 12px; padding: 5px 7px;">
                                        <option value="1">1</option>
                                        <option value="2">2</option>
                                        <option value="3">${tt('3 - Standard / Smaller')}</option>
                                        <option value="4">4</option>
                                        <option value="5" selected>${tt('5 - High')}</option>
                                        <option value="6">6</option>
                                        <option value="7">${tt('7 - Very High')}</option>
                                        <option value="8">8</option>
                                        <option value="9">9</option>
                                        <option value="10">${tt('10 - Maximum')}</option>
                                    </select>
                                </div>
                                <div style="color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 6px;">${tt('Only smaller validated results replace staged assets.')} ${tt('OGG, MP3, and M4A re-encode in place; WAV and FLAC convert to OGG; loop points carry over.')}</div>
                            </div>

                            <div style="margin-top: 20px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Unused Files')}</h3>
                                <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                    <input id="build-unused-files" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                    <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt("Don't bundle unused files")}</span>
                                </label>
                                <div style="color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 6px;">${tt('A picture, sound, movie, effect, model or font is left out only when nothing names it: the database, maps and events, plugin parameters, the code of the plugins switched on, and what playtests loaded.')}</div>
                                <div style="color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 4px;">${tt('A helper script that is not in the plugin list is left out unless it is added under "Always include".')}</div>
                                <button id="build-unused-review" class="graphic-selector-button" style="margin-top: 8px; padding: 6px 14px; font-size: 12px;">${tt('Review unused files...')}</button>
                                <div id="build-unused-panel" style="display: none; margin-top: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px;">
                                    <div id="build-unused-summary" style="color: var(--color-text); font-size: 12px; line-height: 1.4;"></div>
                                    <div id="build-unused-list" style="margin-top: 6px; max-height: 220px; overflow: auto; font-size: 11px; border-top: 1px solid var(--color-border-subtle);"></div>
                                    <label for="build-unused-keep" style="display: block; margin-top: 8px; color: var(--color-text-muted); font-size: 11px;">${tt('Always include: one file, folder or pattern per line (* matches any name). Saved with the project.')}</label>
                                    <textarea id="build-unused-keep" class="rr-input" rows="3" spellcheck="false" style="width: 100%; box-sizing: border-box; margin-top: 4px; font-size: 12px; font-family: monospace; resize: vertical;" placeholder="audio/bgm/Bonus*"></textarea>
                                    <button id="build-unused-keep-save" class="graphic-selector-button" style="margin-top: 6px; padding: 6px 14px; font-size: 12px;">${tt('Save and check again')}</button>
                                </div>
                            </div>

                            <div style="margin-top: 20px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Encryption')}</h3>
                                <div style="display: flex; flex-direction: column; gap: 6px;">
                                    <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-encrypt-images" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                        <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Encrypt image files')}</span>
                                    </label>
                                    <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-encrypt-audio" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                        <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Encrypt audio files')}</span>
                                    </label>
                                    <label style="display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; cursor: pointer;">
                                        <input id="build-encrypt-files" type="checkbox" class="system-checkbox" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; max-width: 16px; max-height: 16px; flex: 0 0 16px; margin: 0;">
                                        <span style="color: var(--color-text); font-weight: 600; font-size: 12px;">${tt('Encrypt data, 3D models and effects')}</span>
                                    </label>
                                </div>
                                <div style="margin-top: 8px; display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 8px; align-items: center;">
                                    <label for="build-encryption-key" style="color: var(--color-text-muted); font-size: 11px;">${tt('Encryption key')}</label>
                                    <input id="build-encryption-key" class="rr-input" type="text" autocomplete="off" spellcheck="false" placeholder="${tt('Automatic')}" style="font-size: 12px; padding: 5px 7px;">
                                </div>
                                <div style="color: var(--color-text-muted); font-size: 10px; line-height: 1.35; margin-top: 6px;">${tt("Images and audio ship as .png_ and .ogg_ files in RPG Maker MZ's encrypted format.")} ${tt('Encryption stops casual copying, not a determined person.')}</div>
                            </div>
                        </div>

                        <!-- Right Column: Output, Log, Actions -->
                        <div style="flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0;">
                            <!-- Output Directory -->
                            <div style="margin-bottom: 16px;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Output Directory')}</h3>
                                <div style="display: flex; gap: 8px; align-items: center;">
                                    <input type="text" id="build-output-path" value="dist" readonly style="flex: 1; padding: 6px 10px; background-color: var(--color-bg-surface); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 2px; font-size: 13px; font-family: inherit; min-width: 0;">
                                    <button id="build-select-output-btn" class="graphic-selector-button" style="padding: 6px 14px; font-size: 12px; flex-shrink: 0;">${tt('Choose...')}</button>
                                </div>
                            </div>

                            <!-- Progress -->
                            <div id="build-progress-container" style="margin-bottom: 12px; display: none;">
                                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                                    <span id="build-progress-status" style="color: var(--color-text); font-size: 13px;">${tt('Building...')}</span>
                                    <span id="build-progress-percent" style="color: var(--color-text-muted); font-size: 12px;">0%</span>
                                </div>
                                <div style="background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; height: 20px; overflow: hidden;">
                                    <div id="build-progress-bar" style="height: 100%; width: 0%; background: linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-hover)); transition: width 0.3s ease; border-radius: 3px;"></div>
                                </div>
                            </div>

                            <!-- Build Log -->
                            <div style="flex: 1; display: flex; flex-direction: column; min-height: 0;">
                                <h3 style="color: var(--color-text); margin-bottom: 10px; font-size: 15px;">${tt('Build Log')}</h3>
                                <div id="build-log" class="audio-scroll" style="flex: 1; background: var(--color-bg-panel); border: 1px solid var(--color-border); border-radius: 4px; padding: 12px; overflow-y: auto; font-family: 'Consolas', 'Monaco', monospace; font-size: 12px; color: var(--color-text); white-space: pre-wrap; word-wrap: break-word;">
                                    <div style="color: var(--color-text-muted);">${tt('Ready to build. Select platforms and click "Start Build".')}</div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="rr-modal-footer" style="flex-shrink: 0;">
                        <button id="build-cancel-btn" class="rr-btn-secondary" style="display: none;">${tt('Cancel Build')}</button>
                        <button id="build-start-btn" class="rr-button-primary">${tt('Start Build')}</button>
                    </div>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
        this.modal = document.getElementById('build-modal');
        document.getElementById('build-output-path').value =
            DeploymentPathPreferences.load('game', 'dist');
        this.setupLocaleOptions();
        this.setupAssetOptimizationOptions();
        this.setupEncryptionOptions();
        this.setupUnusedFileOptions();
        this.versionPicker = new NwVersionPicker(
            document.getElementById('build-nw-version-exact'),
            document.getElementById('build-nw-version-list'));

        // Set up event listeners
        this.setupEventListeners();
    }

    setupLocaleOptions() {
        const preference = DeploymentLocalePreferences.load();
        const toggle = document.getElementById('build-filter-locales');
        const selection = document.getElementById('build-locale-selection');
        const list = document.getElementById('build-locale-list');
        const selected = new Set(preference.locales);
        // Each language named in the editor's own language: the browser holds those names for every locale.
        const shown = (window.I18n && typeof window.I18n.currentLanguage === 'function' && window.I18n.currentLanguage()) || 'en';
        let displayNames = null;
        try { displayNames = new Intl.DisplayNames([shown, 'en'], { type: 'language' }); } catch {}
        const locales = DeploymentLocalePreferences.locales().map(locale => {
            let name = locale;
            try { name = (displayNames && displayNames.of(locale)) || locale; } catch {}
            return { locale, name };
        }).sort((a, b) => {
            if (a.locale === DeploymentLocalePreferences.FALLBACK_LOCALE) return -1;
            if (b.locale === DeploymentLocalePreferences.FALLBACK_LOCALE) return 1;
            return a.name.localeCompare(b.name, shown);
        });

        for (const { locale, name } of locales) {
            const label = document.createElement('label');
            label.style.cssText = 'display:flex;align-items:center;gap:5px;min-width:0;padding:3px 2px;cursor:pointer;font-size:11px;color:var(--color-text);';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'system-checkbox build-runtime-locale';
            checkbox.value = locale;
            checkbox.checked = selected.has(locale);
            checkbox.style.cssText = 'width:14px;height:14px;min-width:14px;min-height:14px;max-width:14px;max-height:14px;flex:0 0 14px;margin:0;';
            if (locale === DeploymentLocalePreferences.FALLBACK_LOCALE) {
                checkbox.checked = true;
                checkbox.disabled = true;
            }
            const text = document.createElement('span');
            text.setAttribute('data-rr-i18n-skip', '');
            text.textContent = `${name} (${locale})`;
            text.title = text.textContent;
            text.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            label.append(checkbox, text);
            list.appendChild(label);
            checkbox.addEventListener('change', () => this.saveLocaleOptions());
        }

        toggle.checked = preference.mode === 'selected';
        selection.hidden = !toggle.checked;
        toggle.addEventListener('change', () => {
            selection.hidden = !toggle.checked;
            this.saveLocaleOptions();
        });
        document.getElementById('build-locales-all').addEventListener('click', () => {
            list.querySelectorAll('input').forEach(checkbox => { checkbox.checked = true; });
            this.saveLocaleOptions();
        });
        document.getElementById('build-locales-english').addEventListener('click', () => {
            list.querySelectorAll('input').forEach(checkbox => {
                checkbox.checked = checkbox.value === DeploymentLocalePreferences.FALLBACK_LOCALE;
            });
            this.saveLocaleOptions();
        });
    }

    saveLocaleOptions() {
        DeploymentLocalePreferences.save({
            mode: document.getElementById('build-filter-locales').checked ? 'selected' : 'all',
            locales: [...document.querySelectorAll('.build-runtime-locale:checked')].map(input => input.value),
        });
    }

    selectedRuntimeLocales() {
        if (!document.getElementById('build-filter-locales').checked) return null;
        return DeploymentLocalePreferences.normalize(
            [...document.querySelectorAll('.build-runtime-locale:checked')].map(input => input.value));
    }

    setupAssetOptimizationOptions() {
        const preference = DeploymentAssetPreferences.load();
        const png = document.getElementById('build-optimize-png');
        const audio = document.getElementById('build-optimize-audio');
        const quality = document.getElementById('build-audio-quality');
        png.checked = preference.png;
        // Lossy compression is opt-in per deploy: a checkbox left on from an
        // earlier build would silently degrade audio on every later one. The
        // quality choice stays remembered for when it is re-enabled.
        audio.checked = false;
        quality.value = String(preference.audioQuality);
        quality.disabled = !audio.checked;
        const save = () => {
            quality.disabled = !audio.checked;
            DeploymentAssetPreferences.save(this.assetOptimizationSettings());
        };
        png.addEventListener('change', save);
        audio.addEventListener('change', save);
        quality.addEventListener('change', save);
    }

    setupEncryptionOptions() {
        const preference = DeploymentAssetPreferences.loadEncryption();
        const images = document.getElementById('build-encrypt-images');
        const audio = document.getElementById('build-encrypt-audio');
        images.checked = preference.images;
        audio.checked = preference.audio;
        const files = document.getElementById('build-encrypt-files');
        files.checked = preference.files;
        const save = () => DeploymentAssetPreferences.saveEncryption(this.encryptionSettings());
        images.addEventListener('change', save);
        audio.addEventListener('change', save);
        files.addEventListener('change', save);
    }

    /** Don't bundle unused files: every platform of the build, remembered between deployments. */
    setupUnusedFileOptions() {
        const box = document.getElementById('build-unused-files');
        box.checked = DeploymentAssetPreferences.loadUnusedFiles();
        box.addEventListener('change', () => DeploymentAssetPreferences.saveUnusedFiles(box.checked));
        document.getElementById('build-unused-review').addEventListener('click', () => {
            const panel = document.getElementById('build-unused-panel');
            const opening = panel.style.display === 'none';
            panel.style.display = opening ? 'block' : 'none';
            if (opening) this.reviewUnusedFiles();
        });
        document.getElementById('build-unused-keep-save').addEventListener('click', () => {
            const project = window.reactor?.projectController?.getCurrentProject();
            if (!project || !project.path) return;
            this.unusedAssets().writeSettings(project.path, { keep: document.getElementById('build-unused-keep').value.split('\n') });
            this.reviewUnusedFiles();
        });
    }

    unusedAssets() {
        const path = require('path'), fs = require('fs');
        // Found as the build worker is: beside the page, one folder up, or in the working folder.
        const file = [__dirname, path.resolve(__dirname, '..'), process.cwd()]
            .map(root => path.join(root, 'build-scripts', 'unused-assets.cjs')).find(candidate => fs.existsSync(candidate));
        return require(file || path.join(__dirname, 'build-scripts', 'unused-assets.cjs'));
    }

    /** The files a deploy would leave out, by folder, each with a Keep button that adds it to Always include. */
    reviewUnusedFiles() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const summary = document.getElementById('build-unused-summary');
        const list = document.getElementById('build-unused-list');
        const keep = document.getElementById('build-unused-keep');
        list.replaceChildren();
        const project = window.reactor?.projectController?.getCurrentProject();
        if (!project || !project.path) { summary.textContent = tt('Open a project to see its unused files.'); return; }
        let analysis;
        try {
            const unused = this.unusedAssets();
            keep.value = unused.readSettings(project.path).keep.join('\n');
            analysis = unused.analyze(project.path);
        } catch (error) {
            summary.textContent = `${tt('The project could not be checked:')} ${error.message}`;
            return;
        }
        const mb = bytes => `${(bytes / 1048576).toFixed(1)} MB`;
        summary.textContent = tt('{count} files ({size}) would be left out; {kept} asset files ship.')
            .replace('{count}', analysis.unused.length).replace('{size}', mb(analysis.unusedBytes)).replace('{kept}', analysis.keptCount)
            + (analysis.playtestRecord ? '' : ` ${tt('No playtest record yet: play the game once from the editor and what it loads is kept too.')}`);
        const folders = new Map();
        for (const file of analysis.unused) {
            const folder = file.path.split('/').slice(0, -1).join('/');
            if (!folders.has(folder)) folders.set(folder, []);
            folders.get(folder).push(file);
        }
        for (const [folder, files] of [...folders].sort((a, b) => a[0].localeCompare(b[0]))) {
            const heading = document.createElement('div');
            heading.textContent = `${folder}/ · ${files.length} · ${mb(files.reduce((sum, f) => sum + f.size, 0))}`;
            heading.style.cssText = 'margin-top: 6px; color: var(--color-text); font-weight: 600;';
            list.appendChild(heading);
            for (const file of files) {
                const row = document.createElement('div');
                row.style.cssText = 'display: flex; align-items: center; gap: 6px; padding: 1px 0 1px 10px; color: var(--color-text-muted);';
                const name = document.createElement('span');
                name.textContent = file.path.slice(folder.length + 1);
                name.title = `${tt(file.reason)} · ${mb(file.size)}`;
                name.style.cssText = 'flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
                const button = document.createElement('button');
                button.className = 'graphic-selector-button';
                button.style.cssText = 'padding: 1px 8px; font-size: 10px;';
                button.textContent = tt('Keep');
                button.title = tt('Always include this file');
                button.addEventListener('click', () => {
                    const lines = keep.value.split('\n').map(line => line.trim()).filter(Boolean);
                    lines.push(file.path.replace(/\.[^./]*$/, ''));
                    this.unusedAssets().writeSettings(project.path, { keep: lines });
                    this.reviewUnusedFiles();
                });
                row.append(name, button);
                list.appendChild(row);
            }
        }
    }

    encryptionSettings() {
        return DeploymentAssetPreferences.normalizeEncryption({
            images: document.getElementById('build-encrypt-images').checked,
            audio: document.getElementById('build-encrypt-audio').checked,
            files: document.getElementById('build-encrypt-files').checked,
            keyText: document.getElementById('build-encryption-key').value,
        });
    }

    assetOptimizationSettings() {
        return DeploymentAssetPreferences.normalize({
            png: document.getElementById('build-optimize-png').checked,
            audio: document.getElementById('build-optimize-audio').checked,
            audioQuality: document.getElementById('build-audio-quality').value,
        });
    }

    setupEventListeners() {
        const closeBtn = document.getElementById('build-modal-close-btn');
        const startBtn = document.getElementById('build-start-btn');
        const cancelBtn = document.getElementById('build-cancel-btn');
        const selectOutputBtn = document.getElementById('build-select-output-btn');
        const versionPolicy = document.getElementById('build-nw-version-policy');

        closeBtn.addEventListener('click', () => this.close());
        startBtn.addEventListener('click', () => this.startBuild());
        cancelBtn.addEventListener('click', () => this.cancelBuild());
        selectOutputBtn.addEventListener('click', () => this.selectOutputDirectory());
        versionPolicy.addEventListener('change', () => {
            this.versionPicker.setEnabled(versionPolicy.value === 'exact');
        });
        for (const id of ['build-platform-win', 'build-platform-mac', 'build-platform-linux', 'build-platform-web']) {
            document.getElementById(id).addEventListener('change', () => this.updateCodecAvailability());
        }
        document.getElementById('build-platform-linux').addEventListener('change', () => this.updateAppImageAvailability());
        document.getElementById('build-platform-web').addEventListener('change', () => this.updatePackAvailability());
        document.getElementById('build-pack-files').addEventListener('change', event => WebPackPreference.save(event.target.checked));
        const keepRemote = () => WebRemotePreference.save(document.getElementById('build-remote-on').checked, document.getElementById('build-remote-url').value.trim());
        document.getElementById('build-remote-on').addEventListener('change', () => { keepRemote(); this.updatePackAvailability(true); });
        document.getElementById('build-remote-url').addEventListener('change', keepRemote);
        document.getElementById('build-platform-online').addEventListener('change', () => this.updateOnlineAvailability());
        document.getElementById('build-online-folder-btn').addEventListener('click', () => this.selectOnlineFolder());

        // Close on background click
        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        // Option label hover effects (gold theme)
        const labels = this.modal.querySelectorAll('.build-option-label');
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

    /** Packing is a choice of the Web build alone: shown with it, and remembered between deployments. */
    updatePackAvailability(keepRemoteChoice = false) {
        const web = document.getElementById('build-platform-web').checked;
        // Played from a server (one page, none of the game's files): shown with Web, remembered, and its address
        // offered from the project's own (Database > Online) until one is typed. There is nothing to pack then.
        const remoteBox = document.getElementById('build-remote-on'), remoteUrl = document.getElementById('build-remote-url');
        if (!keepRemoteChoice) {
            const kept = WebRemotePreference.load();
            remoteBox.checked = web && kept.on;
            if (!remoteUrl.value) remoteUrl.value = kept.url || String(this.onlineSettings()?.address || '').trim();
        }
        const remote = web && remoteBox.checked;
        document.getElementById('build-remote-option').style.display = web ? 'block' : 'none';
        document.getElementById('build-remote-address').style.display = remote ? 'block' : 'none';
        document.getElementById('build-pack-option').style.display = web && !remote ? 'flex' : 'none';
        document.getElementById('build-pack-files').checked = web && !remote && WebPackPreference.load();
    }

    /** The server's folder and address show with Online Server, as they were left last time. */
    updateOnlineAvailability() {
        const online = document.getElementById('build-platform-online').checked;
        document.getElementById('build-online-option').style.display = online ? 'block' : 'none';
        document.getElementById('build-online-folder').value = DeploymentPathPreferences.load('onlineFolder', '');
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const settings = this.onlineSettings();
        document.getElementById('build-online-summary').textContent = !settings?.enabled
            ? tt('This project is single player. Choose Online in Database > Online first.')
            : `${tt('Public address')}: ${settings.address || tt('Not set')}`;
    }

    /** The project's Database › Online settings. */
    onlineSettings() {
        return window.reactor?.databaseManager?.getOnlineSettings?.() || null;
    }

    async selectOnlineFolder() {
        const field = document.getElementById('build-online-folder');
        const folder = await RRFolderPicker.pick({ startIn: field.value });
        if (folder) {
            field.value = folder;
            DeploymentPathPreferences.save('onlineFolder', folder);
        }
    }

    updateAppImageAvailability() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const checkbox = document.getElementById('build-create-linux-appimage');
        const option = document.getElementById('build-appimage-option');
        const note = document.getElementById('build-appimage-note');
        const hostSupported = typeof process !== 'undefined' && process.platform === 'linux' && process.arch === 'x64';
        const linuxSelected = document.getElementById('build-platform-linux').checked;
        checkbox.disabled = !hostSupported || !linuxSelected;
        if (checkbox.disabled) checkbox.checked = false;
        option.style.display = linuxSelected ? 'flex' : 'none';
        option.style.opacity = checkbox.disabled ? '0.5' : '1';
        option.style.cursor = checkbox.disabled ? 'not-allowed' : 'pointer';
        note.textContent = !hostSupported
            ? tt('Creation requires RPG Reactor running on Linux x86_64.')
            : tt('Portable x86_64 file emitted beside the Linux folder.');
    }

    updateCodecAvailability() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const codec = document.getElementById('build-include-proprietary-codecs');
        const option = document.getElementById('build-codec-option');
        const note = document.getElementById('build-codec-note');
        const desktop = ['build-platform-win', 'build-platform-mac', 'build-platform-linux']
            .some(id => document.getElementById(id).checked);
        if (!desktop && !codec.disabled) codec.dataset.restoreChecked = String(codec.checked);
        codec.disabled = !desktop;
        if (codec.disabled) codec.checked = false;
        else if (codec.dataset.restoreChecked !== 'false') codec.checked = true;
        option.style.opacity = codec.disabled ? '0.5' : '1';
        option.style.cursor = codec.disabled ? 'not-allowed' : 'pointer';
        note.textContent = desktop
            ? tt('Enabled for desktop video playback. Web builds use browser codec support.')
            : tt('Native codecs are unavailable for Web-only builds.');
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
        this.updateCodecAvailability();
        this.updateAppImageAvailability();
        this.updatePackAvailability();
        this.updateOnlineAvailability();
        this.log(tt('Ready to build. Select platforms and click "Start Build".'), 'var(--color-text-muted)');
        this.versionPicker.load().catch(() => {});
    }

    async close() {
        if (this.isBuilding) {
            const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
            const confirmed = await RRDialog.confirm(tt('A build is in progress. Are you sure you want to close?'), {
                title: tt('Deploy Game'), ok: tt('Cancel Build'), cancel: tt('Keep Building'), danger: true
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
        const outputPath = document.getElementById('build-output-path');
        const folder = await RRFolderPicker.pick({ startIn: outputPath.value });
        if (folder) {
            outputPath.value = folder;
            DeploymentPathPreferences.save('game', outputPath.value);
        }
    }

    clearLog() {
        const logDiv = document.getElementById('build-log');
        logDiv.innerHTML = '';
        this.downloadProgressRows.clear();
    }

    log(message, color = 'var(--color-text)') {
        const logDiv = document.getElementById('build-log');
        const line = document.createElement('div');
        line.textContent = message;
        line.style.color = color;
        logDiv.appendChild(line);
        logDiv.scrollTop = logDiv.scrollHeight;
    }

    /**
     * A build worker's line in the editor's language: the phrase it sent with it (build-scripts/build-phrases.cjs:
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
        const logDiv = document.getElementById('build-log');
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
        const container = document.getElementById('build-progress-container');
        const bar = document.getElementById('build-progress-bar');
        const pctLabel = document.getElementById('build-progress-percent');
        const statusLabel = document.getElementById('build-progress-status');

        container.style.display = 'block';
        bar.style.width = `${Math.min(100, Math.max(0, percent))}%`;
        pctLabel.textContent = `${Math.round(percent)}%`;
        if (status) statusLabel.textContent = status;

        // Color transitions: gold → green at 100%
        if (percent >= 100) {
            bar.style.background = 'linear-gradient(90deg, #16825d, #1db954)';
        } else {
            bar.style.background = 'linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-hover))';
        }
    }

    resetProgress() {
        const container = document.getElementById('build-progress-container');
        const bar = document.getElementById('build-progress-bar');
        const pctLabel = document.getElementById('build-progress-percent');
        const statusLabel = document.getElementById('build-progress-status');

        container.style.display = 'none';
        bar.style.width = '0%';
        bar.style.background = 'linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-hover))';
        pctLabel.textContent = '0%';
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        statusLabel.textContent = tt('Building...');
    }

    getSelectedPlatforms() {
        const platforms = [];
        if (document.getElementById('build-platform-win').checked) platforms.push('win');
        if (document.getElementById('build-platform-mac').checked) platforms.push('mac');
        if (document.getElementById('build-platform-linux').checked) platforms.push('linux');
        if (document.getElementById('build-platform-web').checked) platforms.push('web');
        if (document.getElementById('build-platform-online').checked) platforms.push('online');
        return platforms;
    }

    async startBuild() {
        // One build at a time: a second click while the project saves would start a second worker on the same folder.
        if (this.isBuilding || this._starting) return;
        this._starting = true;
        try { await this._startBuild(); } finally { this._starting = false; }
    }

    async _startBuild() {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const platforms = this.getSelectedPlatforms();

        if (platforms.length === 0) {
            await RRDialog.alert(tt('Please select at least one platform to build.'), { title: tt('Deploy Game') });
            return;
        }

        const onlineFolder = document.getElementById('build-online-folder').value.trim();
        const onlineProject = this.onlineSettings();
        const onlineAddress = String(onlineProject?.address || '').trim();
        if (platforms.includes('online')) {
            if (!onlineProject?.enabled) {
                await RRDialog.alert(tt('This project is single player. Choose Online in Database > Online first.'), { title: tt('Deploy Game') });
                return;
            }
            if (!onlineFolder) {
                await RRDialog.alert(tt('Choose a server folder for the Online Server.'), { title: tt('Deploy Game') });
                return;
            }
        }
        if (onlineProject?.enabled && !onlineAddress && platforms.some(platform => platform !== 'online')) {
            await RRDialog.alert(tt('Enter the public address in Database > Online so other builds can reach the server.'), { title: tt('Deploy Game') });
            return;
        }

        // Validate that a project is loaded
        const project = window.reactor.projectController.getCurrentProject();
        if (!project || !project.path) {
            await RRDialog.alert(tt('No project is currently loaded. Please open a project before building.'), { title: tt('Deploy Game'), kind: 'warning' });
            return;
        }

        // Save everything first — the build worker reads the project from
        // disk, so an unsaved map or database edit would silently ship a
        // stale build (playtest already saves for the same reason).
        const saved = await window.reactor.projectController.saveAll();
        if (!saved) {
            await RRDialog.alert(tt('Build cancelled: the project could not be saved.'), { title: tt('Deploy Game'), kind: 'error' });
            return;
        }

        const path = require('path');
        const fs = require('fs');
        const outputPath = document.getElementById('build-output-path').value;

        // __dirname in NW.js <script> tags = HTML file's directory (app root).
        // Verify by checking for build-scripts/ — fall back to process.cwd().
        let appRoot = __dirname;
        if (!fs.existsSync(path.join(appRoot, 'build-scripts', 'build-worker.js'))) {
            appRoot = path.resolve(__dirname, '..');
        }
        if (!fs.existsSync(path.join(appRoot, 'build-scripts', 'build-worker.js'))) {
            appRoot = process.cwd();
        }

        const outputDir = path.isAbsolute(outputPath)
            ? outputPath
            : path.join(appRoot, outputPath);

        const editorNwVersion = process.versions.nw || process.versions['node-webkit'];
        if (!editorNwVersion) {
            await RRDialog.alert(tt('Could not determine the editor NW.js version.'), { title: tt('Deploy Game'), kind: 'error' });
            return;
        }
        const nwVersionPolicy = document.getElementById('build-nw-version-policy').value;
        const exactNwVersion = document.getElementById('build-nw-version-exact').value.trim().replace(/^v/i, '');
        if (nwVersionPolicy === 'exact') {
            try { await this.versionPicker.load(); }
            catch {
                await RRDialog.alert(tt('NW.js versions are unavailable. Connect to the internet or choose Same as editor.'), { title: tt('Deploy Game'), kind: 'warning' });
                return;
            }
            if (!this.versionPicker.hasVersion(exactNwVersion)) {
                await RRDialog.alert(tt('Select an available NW.js version from the searchable list.'), { title: tt('Deploy Game') });
                return;
            }
        }
        // Runtime source: local/cache first or official cache/download.
        const runtimeSource = document.querySelector('input[name="build-runtime-source"]:checked').value;
        const includeProprietaryCodecs = document.getElementById('build-include-proprietary-codecs').checked;
        const runtimeLocales = this.selectedRuntimeLocales();
        // A Web build played from a server needs the address it is played at.
        const webRemoteOn = platforms.includes('web') && document.getElementById('build-remote-on').checked;
        const webRemoteUrl = webRemoteOn ? WebRemotePreference.address(document.getElementById('build-remote-url').value) : '';
        if (webRemoteOn && !webRemoteUrl) {
            await RRDialog.alert(tt('Enter the address the game is played at. It starts with https://'), { title: tt('Deploy Game') });
            return;
        }
        if (webRemoteOn) WebRemotePreference.save(true, webRemoteUrl);
        const assetOptimization = this.assetOptimizationSettings();
        const assetEncryption = this.encryptionSettings();
        const createLinuxAppImage = document.getElementById('build-create-linux-appimage').checked;
        const packWebFiles = platforms.includes('web') && document.getElementById('build-pack-files').checked;
        const unusedFiles = document.getElementById('build-unused-files')?.checked ? 'all' : 'off';

        this.isBuilding = true;
        document.getElementById('build-start-btn').style.display = 'none';
        document.getElementById('build-cancel-btn').style.display = 'block';

        this.clearLog();
        this.log(tt('Launching build worker...'), 'var(--color-link)');
        this.log(`${tt('App root:')} ${appRoot}`, 'var(--color-text-muted)');

        try {
            const { Worker } = require('worker_threads');

            const workerPath = path.join(appRoot, 'build-scripts', 'build-worker.js');
            if (!fs.existsSync(workerPath)) {
                throw new Error(`${tt('Build worker not found at:')} ${workerPath}`);
            }
            const worker = this.worker = new Worker(workerPath, {
                workerData: {
                    projectPath: project.path,
                    projectName: project.name,
                    platforms: platforms,
                    outputDir: outputDir,
                    nwVersion: nwVersionPolicy === 'exact' ? exactNwVersion : editorNwVersion,
                    nwVersionPolicy,
                    editorNwVersion,
                    runtimeSource: runtimeSource,
                    includeProprietaryCodecs,
                    runtimeLocales,
                    assetOptimization,
                    assetEncryption,
                    createLinuxAppImage,
                    packWebFiles,
                    webRemoteUrl,
                    unusedFiles,
                    online: platforms.includes('online') ? {
                        folder: onlineFolder, address: onlineAddress, maxPlayers: onlineProject.maxPlayers,
                        pack: document.getElementById('build-online-pack').checked,
                        // The server's admin page takes the editor's theme as it is now (File › Options).
                        theme: document.documentElement.getAttribute('data-theme') || '',
                    } : null,
                    appRoot: appRoot,
                    editorExecPath: process.execPath,
                }
            });

            // A cancelled build's worker still reports (its exit comes after the cancel): only this build's own count.
            const current = () => this.worker === worker;
            // Log messages from worker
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
                        window.RRAchievements?.earn('BUILD_GAME');
                    }
                }
            });

            // Worker threw an uncaught error
            this.worker.on('error', (err) => {
                if (!current()) return;
                this.log('', 'var(--color-text)');
                this.log('========================================', 'var(--color-danger-bright)');
                this.log(tt('Build worker error:'), 'var(--color-danger-bright)');
                this.log(err.message || String(err), 'var(--color-danger-bright)');
                this.log('========================================', 'var(--color-danger-bright)');
                this.buildFinished();
            });

            // Worker exited
            this.worker.on('exit', (code) => {
                if (!current()) return;
                if (code !== 0 && this.isBuilding) {
                    this.log(`${tt('Build worker exited with code')} ${code}`, 'var(--color-danger-bright)');
                }
                this.buildFinished();
            });

        } catch (error) {
            this.log('', 'var(--color-text)');
            this.log('========================================', 'var(--color-danger-bright)');
            this.log(tt('Error starting build:'), 'var(--color-danger-bright)');
            this.log(error.message, 'var(--color-danger-bright)');
            if (error.stack) {
                this.log(error.stack, 'var(--color-danger-bright)');
            }
            this.log('========================================', 'var(--color-danger-bright)');
            this.buildFinished();
        }
    }

    buildFinished() {
        this.isBuilding = false;
        this.worker = null;
        document.getElementById('build-start-btn').style.display = 'block';
        document.getElementById('build-cancel-btn').style.display = 'none';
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
