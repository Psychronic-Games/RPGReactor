/**
 * Plugins as Steam Workshop items: one game plugin (js/plugins/Name.js) or one editor plugin (js/editor-plugins/Name.js
 * with the files of its own folder, js/editor-plugins/Name/), shared from the Forge's Steam Workshop page and added to
 * a project from it, without sharing a whole project.
 *
 * A plugin is code. What goes up and comes back down is held to this:
 *   - the plugin's one script, plain JavaScript of at most 4 MB, named as a plugin may be named;
 *   - for an editor plugin, the files of its folder that are pictures, sounds, fonts or text (FILE_EXTENSIONS), no
 *     other script, no hidden file, no link, at most 64 files and 32 MB;
 *   - added to a project, it is listed turned OFF (game: js/reactor_plugins.js, or js/plugins.js in a project that runs
 *     RPG Maker's engine; editor: js/reactor_editor_plugins.js), with its parameters at their defaults. The author
 *     turns it on in the Plugin Manager once they trust it, as with a shared project's plugins (WorkshopProjects.js).
 *   - a plugin of the same name already in the project is never written over unless the caller says to (`replace`).
 */
(function(root) {
    'use strict';
    const fs = () => require('fs'), path = () => require('path');

    const FORMAT = 'rpg-reactor-plugin';
    const VERSION = 1;
    const MANIFEST = 'rpg-reactor-plugin.json';
    const TAG = 'Plugin';
    const MAX_MANIFEST = 256 * 1024;
    const MAX_SCRIPT = 4 * 1024 * 1024;
    const MAX_FILE = 8 * 1024 * 1024;
    const MAX_FILES = 64;
    const MAX_TOTAL = 32 * 1024 * 1024;
    const FILE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'json', 'txt', 'md', 'css', 'ogg', 'm4a', 'mp3', 'wav', 'ttf', 'otf', 'woff', 'woff2']);
    const SCOPES = {
        game: { folder: ['js', 'plugins'], label: 'Game Plugin' },
        editor: { folder: ['js', 'editor-plugins'], label: 'Editor Plugin' }
    };
    const EDITOR_LIST = ['js', 'reactor_editor_plugins.js'];

    /** A plugin's name as its file is named (without .js): letters, digits, _ - . ; '' when it can't be one. */
    function pluginName(name) {
        const text = String(name || '');
        return /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(text) && !text.includes('..') && !text.endsWith('.') ? text : '';
    }

    /** A file of a plugin's folder, by its path inside it ('icon.svg', 'img/a.png'): '' when it may not travel. */
    function fileRel(rel) {
        const parts = String(rel || '').split('/');
        if (parts.length > 4 || parts.some(part => !part || part.startsWith('.') || /[\\:*?"<>|\u0000-\u001f]/.test(part) || part.length > 100)) return '';
        const ext = (parts[parts.length - 1].match(/\.([^.]+)$/) || [])[1];
        return ext && FILE_EXTENSIONS.has(ext.toLowerCase()) ? parts.join('/') : '';
    }

    /** A plain file (no link, no folder) of at most `max` bytes: its stat, else null. */
    function plain(file, max) {
        const io = fs();
        let stat;
        try { stat = typeof io.lstatSync === 'function' ? io.lstatSync(file) : io.statSync(file); } catch (_) { return null; }
        return stat.isFile() && !(typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) && stat.size <= max ? stat : null;
    }

    /** What a plugin's header says: { description, author, targets, parameters (each @param at its @default) }. */
    function header(source) {
        const block = (String(source || '').match(/\/\*:(?![a-z]{2})([\s\S]*?)\*\//) || [])[1] || '';
        const notes = root.RRPluginAnnotations;
        const out = { description: '', author: '', targets: [], parameters: {} };
        let param = null;
        for (const raw of block.split('\n')) {
            const line = notes ? notes.normalizeLine(raw) : raw.replace(/^\s*\*?\s?/, '');
            const tokens = notes ? notes.splitLine(line) : [...line.matchAll(/@(\w+)\s*([^@]*)/g)].map(m => ({ tag: m[1], value: m[2].trim() }));
            for (const token of tokens) {
                const value = String(token.value == null ? '' : token.value).trim();
                if (token.tag === 'plugindesc' && !out.description) out.description = value;
                else if (token.tag === 'author' && !out.author) out.author = value;
                else if (token.tag === 'target' && value) out.targets.push(...value.split(/\s+/));
                else if (token.tag === 'command' || token.tag === 'arg') param = null;
                else if (token.tag === 'param') { param = value || null; if (param && !(param in out.parameters)) out.parameters[param] = ''; }
                else if (token.tag === 'default' && param) out.parameters[param] = value;
            }
        }
        return out;
    }

    /** The files of an editor plugin's folder that may travel with it: [{ rel, file, size }]; extra ones are left out. */
    function folderFiles(dir) {
        const io = fs(), p = path(), out = [];
        let total = 0;
        const walk = (at, rel, depth) => {
            let entries;
            try { entries = io.readdirSync(at, { withFileTypes: true }); } catch (_) { return; }
            for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
                const childRel = rel ? rel + '/' + entry.name : entry.name, full = p.join(at, entry.name);
                if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
                if (entry.isDirectory()) { if (depth < 3) walk(full, childRel, depth + 1); continue; }
                const stat = fileRel(childRel) && plain(full, MAX_FILE);
                if (!stat || out.length >= MAX_FILES || total + stat.size > MAX_TOTAL) continue;
                total += stat.size;
                out.push({ rel: childRel, file: full, size: stat.size });
            }
        };
        walk(dir, '', 0);
        return out;
    }

    /** The picture an editor plugin shows for itself (its folder's icon), if it has one. */
    function iconOf(projectPath, scope, name) {
        if (scope !== 'editor') return '';
        for (const file of ['icon.png', 'icon.svg', 'icon.jpg', 'icon.webp']) {
            const at = path().join(projectPath, ...SCOPES.editor.folder, name, file);
            if (plain(at, MAX_FILE)) return at;
        }
        return '';
    }

    /** Every plugin in the project that can be shared, game plugins then editor plugins: Share page cards. */
    function listPlugins(projectPath) {
        const io = fs(), p = path(), out = [];
        for (const scope of Object.keys(SCOPES)) {
            const dir = p.join(projectPath, ...SCOPES[scope].folder);
            let names = [];
            try { names = io.readdirSync(dir).filter(file => /\.js$/i.test(file)); } catch (_) { continue; }
            for (const file of names.sort((a, b) => a.localeCompare(b))) {
                const name = pluginName(file.slice(0, -3)), full = p.join(dir, file);
                if (!name || !plain(full, MAX_SCRIPT)) continue;
                let info = { description: '', author: '' };
                try { info = header(io.readFileSync(full, 'utf8')); } catch (_) {}
                out.push({ kind: 'plugin', scope, group: scope, name, file: full, picture: iconOf(projectPath, scope, name), description: info.description, author: info.author });
            }
        }
        return out;
    }

    /**
     * Lay a plugin out as a Workshop item in a fresh folder under `stageRoot`: { contentPath, folder, files }. The
     * preview (a picture of it, at most 1 MB) is the caller's, at `folder/preview.jpg`.
     */
    function stage(stageRoot, projectPath, plugin) {
        const io = fs(), p = path();
        const scope = SCOPES[plugin.scope] ? plugin.scope : '', name = pluginName(plugin.name);
        if (!scope || !name) throw new Error('This plugin can not be shared.');
        const script = p.join(projectPath, ...SCOPES[scope].folder, name + '.js');
        if (!plain(script, MAX_SCRIPT)) throw new Error('This plugin can not be shared.');
        const source = io.readFileSync(script, 'utf8'), info = header(source);
        io.mkdirSync(stageRoot, { recursive: true });
        // A folder of its own, however quickly two are made.
        const folder = io.mkdtempSync(p.join(stageRoot, 'plugin-')), content = p.join(folder, 'content');
        io.mkdirSync(content, { recursive: true });
        io.writeFileSync(p.join(content, name + '.js'), source);
        const files = scope === 'editor' ? folderFiles(p.join(projectPath, ...SCOPES.editor.folder, name)) : [];
        for (const file of files) {
            const to = p.join(content, name, ...file.rel.split('/'));
            io.mkdirSync(p.dirname(to), { recursive: true });
            io.copyFileSync(file.file, to);
        }
        const manifest = { format: FORMAT, version: VERSION, scope, name, description: info.description.slice(0, 400), author: info.author.slice(0, 128), files: files.map(file => file.rel) };
        io.writeFileSync(p.join(content, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
        return { contentPath: content, folder, files: files.length };
    }

    /**
     * A subscribed item's folder, read and checked: { kind: 'plugin', scope, name, description, author, script, files,
     * preview } when it is a shared plugin, null when it is something else, an Error when it is a plugin this editor
     * can't take.
     */
    function readItem(folder) {
        const io = fs(), p = path(), file = p.join(folder, MANIFEST);
        if (!io.existsSync(file)) return null;
        const bad = new Error('This Workshop item is not a plugin RPG Reactor can add.');
        if (!plain(file, MAX_MANIFEST)) return bad;
        let listing;
        try { listing = JSON.parse(io.readFileSync(file, 'utf8')); } catch (_) { return bad; }
        if (!listing || listing.format !== FORMAT || !(listing.version >= 1)) return bad;
        if (listing.version > VERSION || !SCOPES[listing.scope]) return new Error('This plugin needs a newer RPG Reactor.');
        const name = pluginName(listing.name);
        const script = name ? p.join(folder, name + '.js') : '';
        if (!script || !plain(script, MAX_SCRIPT)) return bad;
        const files = [];
        let total = 0;
        if (listing.scope === 'editor' && Array.isArray(listing.files)) {
            for (const raw of listing.files.slice(0, MAX_FILES)) {
                const rel = fileRel(raw);
                const at = rel ? p.join(folder, name, ...rel.split('/')) : '';
                const stat = at && plain(at, MAX_FILE);
                if (!stat || total + stat.size > MAX_TOTAL || files.some(f => f.rel === rel)) continue;
                total += stat.size;
                files.push({ rel, file: at });
            }
        }
        const text = (value, max) => String(value || '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
        const preview = ['preview.jpg', 'preview.png'].map(f => p.join(folder, f)).find(f => plain(f, 1024 * 1024)) || '';
        return { kind: 'plugin', scope: listing.scope, name, description: text(listing.description, 400), author: text(listing.author, 128), script, files, preview };
    }

    /** The plugin list a scope's plugins are listed in: the file, and whether it is RPG Maker's own (plugins.js). */
    function listFile(projectPath, scope) {
        const p = path();
        if (scope === 'editor') return { file: p.join(projectPath, ...EDITOR_LIST), rpgMaker: false, editor: true };
        const reactor = fs().existsSync(p.join(projectPath, 'js', 'reactor_main.js'));
        return { file: p.join(projectPath, 'js', reactor ? 'reactor_plugins.js' : 'plugins.js'), rpgMaker: !reactor, editor: false };
    }

    /** The $plugins list of a list file, [] when there is none; throws when the file is there but is not a list. */
    function readList(file) {
        let text;
        try { text = fs().readFileSync(file, 'utf8'); } catch (_) { return []; }
        if (root.PluginManager && typeof root.PluginManager.parsePluginsManifest === 'function') return root.PluginManager.parsePluginsManifest(text);
        const match = /\$plugins\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(text);
        if (!match) { if (!text.replace(/\/\/[^\n]*/g, '').trim()) return []; throw new Error('the plugin list could not be read'); }
        const list = JSON.parse(match[1]);
        if (!Array.isArray(list)) throw new Error('the plugin list could not be read');
        return list;
    }

    /** The same file text the Plugin Manager writes (PluginManager.savePlugins). */
    function listText(list, where) {
        const head = where.editor
            ? '// RPG Reactor editor plugins for this project (Plugin Manager › Editor Plugins)\n// Do not edit this file directly - use the Plugin Manager instead\n'
            : where.rpgMaker ? '// Generated by RPG Maker.\n// Do not edit this file directly.\n'
                : '// Generated by RPG Reactor Plugin Manager\n// Do not edit this file directly - use the Plugin Manager instead\n';
        return `${head}\nvar $plugins =\n${JSON.stringify(list, null, 4)};\n`;
    }

    /** Whether the project already holds this plugin, byte for byte (its script and every file it brings). */
    function sameAsProject(projectPath, item) {
        const io = fs(), p = path(), dir = p.join(projectPath, ...SCOPES[item.scope].folder);
        const equal = (a, b) => { try { return io.readFileSync(a).equals(io.readFileSync(b)); } catch (_) { return false; } };
        return equal(item.script, p.join(dir, item.name + '.js')) && item.files.every(f => equal(f.file, p.join(dir, item.name, ...f.rel.split('/'))));
    }

    /**
     * Put a read plugin into the project and list it, turned off. Answers { status, scope, name, list }: status 'added'
     * (new), 'replaced' (written over its older copy, `replace` given), 'same' (already there as it is), or 'exists' (a
     * different plugin of that name is there and `replace` was not given: nothing was changed).
     */
    function importPlugin(projectPath, item, { replace = false } = {}) {
        const io = fs(), p = path();
        if (!item || item.kind !== 'plugin' || !SCOPES[item.scope] || !pluginName(item.name)) throw new Error('This Workshop item is not a plugin RPG Reactor can add.');
        const dir = p.join(projectPath, ...SCOPES[item.scope].folder), target = p.join(dir, item.name + '.js');
        const where = listFile(projectPath, item.scope);
        const list = readList(where.file);
        const there = io.existsSync(target);
        const same = there && sameAsProject(projectPath, item);
        if (there && !same && !replace) return { status: 'exists', scope: item.scope, name: item.name, list: where.file };
        const atomic = root.RRWriteFileAtomicSync || ((fsm, file, data) => fsm.writeFileSync(file, data));
        if (!same) {
            io.mkdirSync(dir, { recursive: true });
            atomic(io, target, io.readFileSync(item.script));
            for (const file of item.files) {
                const to = p.join(dir, item.name, ...file.rel.split('/'));
                io.mkdirSync(p.dirname(to), { recursive: true });
                io.writeFileSync(to, io.readFileSync(file.file));
            }
        }
        // Listed once, turned off when it comes in new; an entry already there keeps the author's own settings.
        if (!list.some(entry => entry && entry.name === item.name)) {
            const info = header(io.readFileSync(target, 'utf8'));
            const parameters = {};
            for (const [key, value] of Object.entries(info.parameters)) parameters[key] = String(value == null ? '' : value);
            list.push({ name: item.name, status: false, description: info.description || item.description || '', parameters });
            io.mkdirSync(p.dirname(where.file), { recursive: true });
            atomic(io, where.file, listText(list, where));
        }
        return { status: same ? 'same' : there ? 'replaced' : 'added', scope: item.scope, name: item.name, list: where.file };
    }

    const api = { FORMAT, VERSION, MANIFEST, TAG, SCOPES, FILE_EXTENSIONS, pluginName, fileRel, header, folderFiles, iconOf, listPlugins, stage, readItem, listFile, readList, importPlugin };
    root.RRWorkshopPlugins = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
