/**
 * ProjectTools - Forge host for HTML authoring tools that live inside a project.
 *
 * Why this exists: some authoring tools ship with a *plugin* rather than with the
 * editor. Their HTML belongs to the plugin author, so the engine must not carry a
 * copy of it. This tool ships the frame, never the content: it discovers HTML files
 * in the open project, and runs the one the user picks.
 *
 * ── Security model (measured, not assumed) ────────────────────────────────────
 * The editor window is NW.js app content and therefore HAS Node: `require` is a
 * function and `nw` is an object in the top frame. A probe run under
 * nwjs-sdk-v0.115.0 established what child frames get:
 *
 *   frame configuration                     require/process/nw/Buffer   parent DOM
 *   sandbox="allow-scripts"                 undefined                  BLOCKED
 *   sandbox="allow-scripts allow-same-origin"  undefined               reachable
 *   no sandbox attribute                    undefined                  reachable
 *
 * So NW does not inject Node into child frames -- but a frame that can reach the
 * parent document can simply use the PARENT's `require`. Blocking that climb is the
 * whole game, and only `allow-scripts` *without* `allow-same-origin` does it: the
 * frame gets an opaque origin ("null") and `window.parent.document` throws.
 *
 * Consequently this host:
 *   - always uses sandbox="allow-scripts", and NEVER adds allow-same-origin;
 *   - loads the tool through `srcdoc`, so the frame never holds a file:// origin;
 *   - talks to the tool only through postMessage, validating every inbound message;
 *   - asks the user to confirm before running a tool, naming the file.
 *
 * Editing that sandbox attribute re-opens arbitrary code execution with filesystem
 * access for any project a user opens. Do not "simplify" it.
 *
 * ── Tool contract ─────────────────────────────────────────────────────────────
 * A tool is a single self-contained .html file in one of the scanned folders. It
 * receives data instead of asking for a folder, and saves through the host:
 *
 *   window.addEventListener('message', (e) => {
 *       if (e.data.type === 'reactor:init') {
 *           // e.data.data      -> { 'Enemies.json': [...], 'States.json': [...], ... }
 *           // e.data.projectName
 *       }
 *   });
 *   parent.postMessage({ type: 'reactor:ready' }, '*');                 // request data
 *   parent.postMessage({ type: 'reactor:save', file: 'Enemies.json',
 *                        data: enemies }, '*');                          // write back
 *   parent.postMessage({ type: 'reactor:image',
 *                        path: 'sv_enemies/Bat' }, '*');                 // -> data URL
 *
 * The host only ever reads and writes the database files it whitelists below, and
 * serves images only from under the project's img/ folder, so a tool cannot reach
 * the rest of the project through this channel.
 */
class ProjectTools {

    // Folders scanned for tools, relative to the project root. First match wins.
    static TOOL_FOLDERS = ['forge/tools', 'utilitis', 'utilities', 'tools'];

    // The only files a hosted tool may read or write. Anything else is refused.
    static ALLOWED_FILES = [
        'Actors.json', 'Classes.json', 'Skills.json', 'Items.json', 'Weapons.json',
        'Armors.json', 'Enemies.json', 'Troops.json', 'States.json', 'Animations.json',
        'Tilesets.json', 'CommonEvents.json', 'System.json'
    ];

    // RPG Maker array database files (1-based indexing with index 0 === null).
    static ARRAY_DB_FILES = new Set([
        'Actors.json', 'Classes.json', 'Skills.json', 'Items.json', 'Weapons.json',
        'Armors.json', 'Enemies.json', 'Troops.json', 'States.json', 'Animations.json',
        'Tilesets.json', 'CommonEvents.json', 'MapInfos.json'
    ]);

    constructor() {
        this.projectController = null;
        this.projectPath = null;
        this.root = null;
        this.frame = null;
        this.activeTool = null;
        this._messageHandler = null;
        this._ownership = null;
        this._baselines = new Map();
        this._saveInFlight = null;
        this._backRequest = null;
    }

    _t(text) {
        return window.I18n ? window.I18n.tText(text) : text;
    }

    /**
     * A save failure's reason in the editor's language. The tool itself is
     * sent the English reason, so the translation happens here, at display.
     */
    _saveFailureText(message) {
        const changed = /^(.+) changed; reload the tool data before saving$/.exec(String(message || ''));
        if (changed) return this._t('{file} changed; reload the tool data before saving').replace('{file}', changed[1]);
        return this._t(String(message || ''));
    }

    _escapeHtml(value) {
        if (typeof globalThis.rrEscapeHtml === 'function') return globalThis.rrEscapeHtml(value);
        return require('../../utils/HtmlEscape.js')(value);
    }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    renderInto(containerEl, projectController) {
        this._closeTool();
        this.projectController = projectController;
        this.root = containerEl;
        if (!this._syncProjectPath()) {
            this.root.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-text-muted); font-size: 12px;">${this._t('Open a project to use Forge tools.')}</div>`;
            return;
        }
        this._renderList();
    }

    detach() {
        this._closeTool();
    }

    /** A tool is open: mounting this page again would close it and lose what it holds unsaved. */
    holdsWork() {
        return !!(this.frame && this.activeTool);
    }

    _syncProjectPath() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        this.projectPath = project?.path || null;
        this._ownership = this.projectPath ? this.projectController.captureProjectOwnership() : null;
        return this.projectPath;
    }

    _verifyProject(requireWrite = false) {
        this.projectController.verifyProjectOwnership(this._ownership, { requireWrite });
    }

    /** No symlinks, including parent folders. The Web filesystem has no links. */
    _safePath(relative, allowMissing = false) {
        const fs = require('fs'), path = require('path');
        const parts = relative.replace(/\\/g, '/').split('/');
        if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\0') || part.includes(':'))) {
            throw new Error('Bad project path');
        }
        const root = fs.realpathSync(this.projectPath);
        let current = root;
        for (let i = 0; i < parts.length; i++) {
            current = path.join(current, parts[i]);
            if (allowMissing && i === parts.length - 1 && !fs.existsSync(current)) {
                // existsSync follows a dangling symlink; lstat must still reject it.
                if (fs.lstatSync) {
                    try { fs.lstatSync(current); } catch (error) {
                        if (error.code === 'ENOENT') return current;
                        throw error;
                    }
                } else return current;
            }
            const stat = fs.lstatSync ? fs.lstatSync(current) : fs.statSync(current);
            if (stat.isSymbolicLink?.() || (i < parts.length - 1 && !stat.isDirectory())) {
                throw new Error('Project tool paths must not contain symlinks');
            }
        }
        const resolved = fs.realpathSync(current);
        const prefix = root.endsWith(path.sep) ? root : root + path.sep;
        if (!resolved.startsWith(prefix)) throw new Error('Path leaves the project');
        return current;
    }

    _readFile(relative, encoding = null) {
        const fs = require('fs');
        const filename = this._safePath(relative);
        const expected = fs.statSync(filename);
        if (!expected.isFile()) throw new Error('Not a regular project file');
        if (!fs.openSync) return fs.readFileSync(filename, encoding);
        const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
            | (fs.constants.O_NONBLOCK || 0));
        try {
            const actual = fs.fstatSync(fd);
            this._safePath(relative);
            if (!actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino) {
                throw new Error('Project file changed while opening it');
            }
            return fs.readFileSync(fd, encoding);
        } finally { fs.closeSync(fd); }
    }

    async _readFileAsync(relative, encoding = null) {
        const fs = require('fs');
        const filename = this._safePath(relative);
        const expected = fs.statSync(filename);
        if (!expected.isFile()) throw new Error('Not a regular project file');
        if (typeof fs.readFileAsync === 'function') return await fs.readFileAsync(filename, encoding);
        return this._readFile(relative, encoding);
    }

    _diskData(file) {
        const filename = this._safePath(`data/${file}`, true);
        return require('fs').existsSync(filename) ? this._readFile(`data/${file}`, 'utf8') : null;
    }

    // ── Discovery ─────────────────────────────────────────────────────────────

    /** Returns [{ name, relPath, absPath, folder }] for every .html found. */
    _discoverTools() {
        const fs = require('fs');
        const path = require('path');
        const found = [];
        for (const folder of ProjectTools.TOOL_FOLDERS) {
            let dir;
            let entries;
            try {
                this._verifyProject();
                dir = this._safePath(folder);
                if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
                entries = fs.readdirSync(dir);
            } catch { continue; }
            for (const entry of entries) {
                if (!/\.html?$/i.test(entry)) continue;
                const absPath = path.join(dir, entry);
                try { if (!fs.statSync(this._safePath(`${folder}/${entry}`)).isFile()) continue; } catch { continue; }
                found.push({
                    name: entry.replace(/\.html?$/i, ''),
                    relPath: `${folder}/${entry}`,
                    absPath,
                    folder
                });
            }
        }
        return found.sort((a, b) => a.name.localeCompare(b.name));
    }

    // ── List view ─────────────────────────────────────────────────────────────

    _renderList() {
        const tools = this._discoverTools();
        const esc = (s) => this._escapeHtml(s);

        if (!tools.length) {
            this.root.innerHTML = `
                <div style="padding: 40px; max-width: 640px; margin: 0 auto; color: var(--color-text-muted); font-size: 12px; line-height: 1.7;">
                    <div style="font-size: 13px; color: var(--color-text); margin-bottom: 10px;">${esc(this._t('No project tools found.'))}</div>
                    <div>${esc(this._t('Place a self-contained .html tool in one of these project folders:'))}</div>
                    <ul style="margin: 8px 0 0 18px; padding: 0;">
                        ${ProjectTools.TOOL_FOLDERS.map(f => `<li><code>${esc(f)}/</code></li>`).join('')}
                    </ul>
                </div>`;
            return;
        }

        this.root.innerHTML = `
            <div style="flex: 1; min-height: 0; overflow-y: auto; width: 100%;">
                <div style="padding: 24px; max-width: 760px; margin: 0 auto;">
                    <div style="background: var(--color-bg-input); border: 1px solid var(--color-border); border-left: 3px solid var(--color-warning, #e0af68); padding: 12px 14px; margin-bottom: 18px; font-size: 12px; line-height: 1.6; color: var(--color-text-muted);">
                        <strong style="color: var(--color-text);">${esc(this._t('Tools run code from this project.'))}</strong><br>
                        ${esc(this._t('A tool runs sandboxed with no file access, and can only read and write database files through the editor. Only run tools you trust.'))}
                    </div>
                    <div id="pt-list" style="display: flex; flex-direction: column; gap: 8px;"></div>
                </div>
            </div>`;

        const list = this.root.querySelector('#pt-list');
        for (const tool of tools) {
            // Built with DOM nodes rather than innerHTML: the name and path come from
            // whatever files a project happens to contain, so textContent is the
            // safest way to put them on screen.
            const row = document.createElement('div');
            row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 14px; background:var(--color-bg-input); border:1px solid var(--color-border);';
            const info = document.createElement('div');
            info.style.cssText = 'min-width:0;';
            const nameEl = document.createElement('div');
            nameEl.style.cssText = 'font-size:13px; color:var(--color-text); overflow:hidden; text-overflow:ellipsis;';
            nameEl.textContent = tool.name;
            const pathEl = document.createElement('code');
            pathEl.style.cssText = 'font-size:11px; color:var(--color-text-muted); margin-top:2px; display:block;';
            pathEl.textContent = tool.relPath;
            info.appendChild(nameEl);
            info.appendChild(pathEl);
            row.appendChild(info);
            const btn = document.createElement('button');
            btn.className = 'rr-button';
            btn.textContent = this._t('Run');
            btn.style.cssText = 'flex:none; padding:6px 18px; cursor:pointer;';
            btn.addEventListener('click', () => this._confirmAndOpen(tool));
            row.appendChild(btn);
            list.appendChild(row);
        }
    }

    async _confirmAndOpen(tool) {
        const message = `${this._t('Run this project tool?')}\n\n${tool.relPath}\n\n${this._t('A tool runs sandboxed with no file access, and can only read and write database files through the editor. Only run tools you trust.')}`;
        if (!(await RRDialog.confirm(message, { title: this._t('Run Project Tool'), ok: this._t('Run Tool') }))) return;
        await this._openTool(tool);
    }

    _toolTitle() {
        if (window.I18n && typeof window.I18n.t === 'function') {
            const label = window.I18n.t('menu.projectTools');
            if (label && label !== 'menu.projectTools') return label;
        }
        return this._t('Project Tools');
    }

    async _confirmAndBack() {
        if (this._backRequest) return this._backRequest;
        if (!this.holdsWork()) {
            this._closeTool();
            if (this.root) this._renderList();
            return true;
        }
        if (typeof RRDialog === 'undefined') return false;
        const frame = this.frame;
        const ownership = this._ownership;
        const pending = (async () => {
            try {
                const discard = await RRDialog.confirm(
                    `${this._t('Discard the unsaved changes in')} ${this._toolTitle()}?`,
                    { title: this._t('Unsaved Changes'), ok: this._t('Discard Changes'), danger: true }
                );
                if (!discard) return false;
                if (this.frame !== frame || this._ownership !== ownership || !this.root) return false;
                this._closeTool();
                this._renderList();
                return true;
            } finally {
                if (this._backRequest === pending) this._backRequest = null;
            }
        })();
        this._backRequest = pending;
        return pending;
    }

    // ── Hosting ───────────────────────────────────────────────────────────────

    _openTool(tool) {
        let html;
        try {
            this._verifyProject();
            html = this._readFile(tool.relPath, 'utf8');
        } catch (err) {
            const fs = require('fs');
            if (typeof fs.readFileAsync === 'function') {
                const ownership = this._ownership;
                return this._readFileAsync(tool.relPath, 'utf8').then(asyncHtml => {
                    if (this._ownership !== ownership || !this.root) return;
                    this._verifyProject();
                    this._mountTool(tool, asyncHtml);
                }, asyncErr => {
                    RRDialog.alert(`${this._t('Could not read the tool file.')}\n\n${tool.relPath}\n${asyncErr.message}`, { title: this._t('Run Project Tool'), kind: 'error' });
                });
            }
            RRDialog.alert(`${this._t('Could not read the tool file.')}\n\n${tool.relPath}\n${err.message}`, { title: this._t('Run Project Tool'), kind: 'error' });
            return;
        }
        this._mountTool(tool, html);
    }

    _mountTool(tool, html) {
        this._closeTool();
        this.activeTool = tool;
        this.root.innerHTML = '';

        const bar = document.createElement('div');
        bar.style.cssText = 'display:flex; align-items:center; gap:10px; padding:8px 12px; border-bottom:1px solid var(--color-border); background:var(--color-bg-toolbar); flex:none;';
        const back = document.createElement('button');
        back.className = 'rr-button';
        back.textContent = this._t('Back to tools');
        back.style.cssText = 'padding:4px 12px; cursor:pointer;';
        back.addEventListener('click', () => this._confirmAndBack());
        const label = document.createElement('div');
        label.style.cssText = 'font-size:11px; color:var(--color-text-muted); overflow:hidden; text-overflow:ellipsis;';
        label.textContent = tool.relPath;
        bar.appendChild(back);
        bar.appendChild(label);

        // SECURITY: allow-scripts ONLY. Adding allow-same-origin would let the tool
        // reach window.parent and use the editor's own require(). See header.
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.style.cssText = 'flex:1; width:100%; border:0; background:#fff; min-height:0;';
        frame.srcdoc = html;

        this.root.style.cssText += ';display:flex; flex-direction:column; height:100%;';
        this.root.appendChild(bar);
        this.root.appendChild(frame);
        this.frame = frame;

        // The frame posts to the window it is in: the Forge's own window when the Forge has one, not this script's.
        this._messageHandler = (event) => this._onToolMessage(event);
        this._messageWindow = (frame.ownerDocument && frame.ownerDocument.defaultView) || window;
        this._messageWindow.addEventListener('message', this._messageHandler);
    }

    _closeTool() {
        if (this._messageHandler) {
            (this._messageWindow || window).removeEventListener('message', this._messageHandler);
            this._messageHandler = null;
            this._messageWindow = null;
        }
        if (this.frame && this.frame.parentNode) this.frame.parentNode.removeChild(this.frame);
        this.frame = null;
        this.activeTool = null;
        this._baselines = new Map();
        this._saveInFlight = null;
        this._backRequest = null;
    }

    // ── Bridge ────────────────────────────────────────────────────────────────

    _onToolMessage(event) {
        // Only the frame we opened may talk to us. A sandboxed frame has an opaque
        // origin, so identity is established by source, not by origin string.
        if (!this.frame || event.source !== this.frame.contentWindow) return;
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;

        switch (msg.type) {
            case 'reactor:ready': return this._sendInit();
            case 'reactor:save': return this._handleSave(msg);
            case 'reactor:image': return this._handleImage(msg);
            default: return;
        }
    }

    _post(message) {
        // Opaque origin: '*' is the only valid target, which is safe because the
        // payload is data the tool was granted at open time.
        if (this.frame && this.frame.contentWindow) this.frame.contentWindow.postMessage(message, '*');
    }

    _sendInit() {
        if (this._saveInFlight) return;
        const data = {};
        const errors = [];
        const db = this.projectController.databaseManager;
        this._baselines = new Map();
        for (const file of ProjectTools.ALLOWED_FILES) {
            try {
                this._verifyProject();
                const key = db.dataFiles.find(([, name]) => name === file)?.[0];
                if (!key) continue;
                const disk = this._diskData(file);
                // Tools start from working edits, not an older disk copy.
                const memory = JSON.stringify(db.data[key]);
                data[file] = JSON.parse(memory);
                this._baselines.set(file, { key, disk, memory });
            } catch (err) {
                errors.push(`${file}: ${err.message}`);
            }
        }
        this._databaseGeneration = db.dataGeneration;
        const project = this._ownership?.project;
        this._post({
            type: 'reactor:init',
            data,
            errors,
            projectName: project?.name || null,
            allowedFiles: ProjectTools.ALLOWED_FILES.slice()
        });
    }

    /**
     * Hand back one image from the project's img/ tree as a data URL.
     *
     * The tool names a path relative to img/ (e.g. "sv_enemies/Bat"). Everything
     * about that string is treated as hostile: it is normalised, forced to stay
     * under img/, and only allowed to resolve to a known image extension. The
     * frame never receives a filesystem path, only bytes it asked for by name.
     */
    _handleImage(msg) {
        const fs = require('fs'), path = require('path');
        const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.jxl': 'image/jxl', '.gif': 'image/gif' };
        const frame = this.frame;
        const reply = (ok, extra) => {
            if (this.frame === frame) this._post(Object.assign({ type: 'reactor:image', request: msg.path, ok }, extra || {}));
        };

        const raw = String(msg.path || '');
        if (!raw || raw.includes('\0')) return reply(false, { error: 'Bad path' });

        const rawExt = path.extname(raw).toLowerCase();
        const candidates = MIME[rawExt]
            ? [raw]
            : Object.keys(MIME).map(ext => raw + ext);

        let asyncFallback = false;
        for (const rel of candidates) {
            try {
                this._verifyProject();
                const ext = path.extname(rel).toLowerCase();
                const mime = MIME[ext];
                if (!mime) continue;
                const b64 = Buffer.from(this._readFile(`img/${rel}`)).toString('base64');
                return reply(true, { dataUrl: `data:${mime};base64,${b64}` });
            } catch {
                if (!asyncFallback && typeof fs.readFileAsync === 'function') {
                    try {
                        if (fs.existsSync(this._safePath(`img/${rel}`))) asyncFallback = true;
                    } catch { /* ignore invalid candidate */ }
                }
            }
        }
        if (asyncFallback) {
            return (async () => {
                for (const rel of candidates) {
                    try {
                        this._verifyProject();
                        const ext = path.extname(rel).toLowerCase();
                        const mime = MIME[ext];
                        if (!mime) continue;
                        const bytes = await this._readFileAsync(`img/${rel}`);
                        if (this.frame !== frame) return;
                        this._verifyProject();
                        const b64 = Buffer.from(bytes).toString('base64');
                        return reply(true, { dataUrl: `data:${mime};base64,${b64}` });
                    } catch { /* try next candidate */ }
                }
                return reply(false, { error: 'Not found' });
            })();
        }
        return reply(false, { error: 'Not found' });
    }

    _validateDatabasePayload(file, candidate) {
        if (file === 'System.json') {
            if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)
                || !Array.isArray(candidate.partyMembers)
                || !Array.isArray(candidate.switches)
                || !Array.isArray(candidate.variables)) {
                throw new Error('Invalid System.json data: expected an object with partyMembers, switches, and variables arrays');
            }
            return;
        }
        if (ProjectTools.ARRAY_DB_FILES.has(file)) {
            if (!Array.isArray(candidate) || candidate.length < 1 || candidate[0] !== null
                || candidate.some(row => row !== null && (typeof row !== 'object' || Array.isArray(row)))) {
                throw new Error(`Invalid ${file} data: expected a non-empty array starting with null`);
            }
            return;
        }
        throw new Error('Invalid database data');
    }

    async _handleSave(msg) {
        const file = String(msg.file || '');
        if (!ProjectTools.ALLOWED_FILES.includes(file)) {
            this._post({ type: 'reactor:saved', file, ok: false, error: 'File not allowed' });
            return;
        }
        if (msg.data === undefined || msg.data === null) {
            this._post({ type: 'reactor:saved', file, ok: false, error: 'No data supplied' });
            return;
        }
        const frame = this.frame, baselines = this._baselines;
        const controller = this.projectController, ownership = this._ownership;
        const current = () => this.frame === frame && this._baselines === baselines;
        const reply = (ok, error) => {
            if (current()) this._post({ type: 'reactor:saved', file, ok, ...(error ? { error } : {}) });
        };
        if (this._saveInFlight) return reply(false, 'A tool save is already in progress');
        const token = {};
        this._saveInFlight = token;
        try {
            const db = controller.databaseManager;
            const files = file === 'System.json' || !db.data.system ? [file] : [file, 'System.json'];
            const validate = () => {
                if (!current()) throw new Error('The project tool was closed');
                controller.verifyProjectOwnership(ownership, { requireWrite: true });
                const editor = window.reactor?.databaseEditorUI;
                if (editor?._dataSnapshot || editor?._databaseSaveInFlight) {
                    throw new Error('Close the Database editor before saving from a project tool');
                }
                if (db.dataGeneration !== this._databaseGeneration) throw new Error('Database changed; reload the tool data');
                for (const name of files) {
                    const baseline = baselines.get(name);
                    if (!baseline || JSON.stringify(db.data[baseline.key]) !== baseline.memory
                        || this._diskData(name) !== baseline.disk) {
                        throw new Error(`${name} changed; reload the tool data before saving`);
                    }
                }
            };
            validate();
            const candidate = JSON.parse(JSON.stringify(msg.data));
            this._validateDatabasePayload(file, candidate);
            const confirmMsg = `${this._t('Save changes from this tool?')}\n\ndata/${file}`;
            if (!(await RRDialog.confirm(confirmMsg, { title: this._t('Save Tool Changes'), ok: this._t('Save') }))) return reply(false, 'Cancelled');
            validate();

            const keys = files.map(name => baselines.get(name).key);
            const savedBefore = keys.map(key => db.savedState[key]);
            db.data[baselines.get(file).key] = candidate;
            db.dataGeneration++;
            db.mutationGeneration++;
            this._databaseGeneration = db.dataGeneration;
            const dataAtWrite = db.data, generationAtWrite = db.dataGeneration;
            // The normal writer supplies atomic replacement, rename retries and
            // System.versionId updates. Keep working edits on failure, as the
            // Database editor does, so a later normal Save can persist them.
            const saving = db.saveJSON(this.projectPath, file, candidate);
            const written = keys.map(key => db.serialize(db.data[key]));
            keys.forEach((key, i) => { db.savedState[key] = savedBefore[i]; });
            for (const name of files) {
                const baseline = baselines.get(name);
                baseline.memory = JSON.stringify(db.data[baseline.key]);
                baseline.disk = this._diskData(name);
            }
            if (!await saving) throw new Error('Database write failed; the tool changes remain unsaved in the editor');
            const host = window.RPGReactorHost;
            if (host?.mode === 'web') await host.flush();
            // A flush can outlive its project. Never mark a newer record clean,
            // replace a newer Cancel baseline, or reply to a replacement frame.
            controller.verifyProjectOwnership(ownership);
            if (db.data !== dataAtWrite || db.dataGeneration !== generationAtWrite) {
                throw new Error('Database changed while the tool save was completing');
            }
            keys.forEach((key, i) => {
                if (db.serialize(db.data[key]) === written[i]) db.captureSavedState(key);
            });
            try {
                controller.updateWindowTitle?.();
                if (file === 'Tilesets.json') {
                    if (typeof controller.refreshTilesetSurfaces === 'function') {
                        Promise.resolve(controller.refreshTilesetSurfaces(null)).catch(() => {});
                    } else if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
                        document.dispatchEvent(new CustomEvent('rr-tileset-saved', { detail: { tilesetId: null } }));
                    }
                }
            } catch { /* editor view refresh is best-effort */ }
            reply(true);
        } catch (err) {
            reply(false, err.message);
            if (current()) RRDialog.alert(`${this._t('Could not save.')}\n\n${this._saveFailureText(err.message)}`, { title: this._t('Save Tool Changes'), kind: 'error' });
        } finally {
            if (this._saveInFlight === token) this._saveInFlight = null;
        }
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ProjectTools;
