/**
 * Designs kept in the Forge (Save Design): a builder's settings and its picture, no model, in groups of the
 * author's own. They live under the project's forge/ folder (a group is a folder there), apart from 3d/, where
 * every folder is a model the 3D Models page lists. `base` is the builder's own designs folder.
 */
(function(root) {
    'use strict';
    const fs = () => require('fs'), path = () => require('path');
    // The "New Group" choice's value: characters no folder name can hold (folderName strips them), so it is never a
    // group's own name. (It was a NUL character, which a page's markup cannot carry: the browser put U+FFFD in its
    // place, the choice no longer matched, and picking New Group made a group called "\uFFFDnew" without asking a name.)
    const NEW = '::new::';

    /** A name that can be a file or folder name. */
    function folderName(name) {
        const clean = String(name || '')
            .replace(/\s+/g, ' ')
            .replace(/[\x00-\x1f\\/:*?"<>|]+/g, '')
            .replace(/^[.\s]+|[.\s]+$/g, '')
            .slice(0, 48)
            .replace(/[.\s]+$/g, '');
        return clean === '.' || clean === '..' ? '' : clean;
    }

    function safeSegment(value, allowEmpty = false) {
        const s = String(value == null ? '' : value);
        if (!s) {
            if (allowEmpty) return '';
            throw new Error('Invalid design name');
        }
        if (s === '.' || s === '..' || /[\x00-\x1f\\/]/.test(s)) {
            throw new Error('Invalid design path segment');
        }
        return s;
    }

    function inside(base, target) {
        const p = path();
        const rootDir = p.resolve(base);
        const resolved = p.resolve(target);
        const prefix = rootDir.endsWith(p.sep) ? rootDir : rootDir + p.sep;
        if (resolved !== rootDir && !resolved.startsWith(prefix)) {
            throw new Error('Design path escapes base folder');
        }
        return resolved;
    }

    function isSameFile(io, p, a, b) {
        const ra = p.resolve(a), rb = p.resolve(b);
        if (ra === rb) return true;
        if (typeof process !== 'undefined' && (process.platform === 'win32' || process.platform === 'darwin')
            && ra.toLowerCase() === rb.toLowerCase()) return true;
        try {
            if (io.existsSync(a) && io.existsSync(b) && typeof io.statSync === 'function') {
                const sa = io.statSync(a), sb = io.statSync(b);
                if (sa && sb && sa.ino && sb.ino && sa.ino === sb.ino && sa.dev === sb.dev) return true;
            }
        } catch (_) { /* ignore stat errors */ }
        return false;
    }

    function toBase64(raw) {
        if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
            return (Buffer.isBuffer?.(raw) ? raw : Buffer.from(raw)).toString('base64');
        }
        const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw)
            : raw instanceof ArrayBuffer ? new Uint8Array(raw)
            : new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(bin);
    }

    function dir(base, group = '') {
        if (!base) return base;
        const g = safeSegment(group, true);
        if (!g) return base;
        const target = path().join(base, g);
        inside(base, target);
        return target;
    }

    /** Remove a group's folder once no files remain in it; never removes `base` itself. */
    function removeEmptyGroupDir(io, p, base, group) {
        const safeGroup = safeSegment(group, true);
        if (!base || !safeGroup) return;
        const folder = dir(base, safeGroup);
        if (inside(base, folder) === p.resolve(base)) return;
        try {
            if (io.existsSync(folder) && io.readdirSync(folder).length === 0) {
                io.rmdirSync(folder);
            }
        } catch (_) { /* ignore non-empty or concurrent writes */ }
    }

    /** The groups made so far, by name. */
    function groups(base) {
        if (!base || !fs().existsSync(base)) return [];
        return fs().readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort((a, b) => a.localeCompare(b));
    }

    function names(base, group = '') {
        const at = dir(base, group);
        if (!at || !fs().existsSync(at)) return [];
        return fs().readdirSync(at).filter(f => /\.json$/i.test(f)).map(f => f.replace(/\.json$/i, '')).sort((a, b) => a.localeCompare(b));
    }

    /** The toolbar's Group choice: no group, every group made (and the chosen one, not yet saved into), and a new one. */
    function renderGroups(select, base, current, t) {
        if (!select) return;
        const list = groups(base);
        if (current && !list.includes(current)) list.push(current);
        select.innerHTML = `<option value="">${rrEscapeHtml(t('No Group'))}</option>`
            + list.map(g => `<option value="${rrEscapeHtml(g)}">${rrEscapeHtml(g)}</option>`).join('')
            + `<option value="${NEW}">${rrEscapeHtml(t('New Group'))}</option>`;
        select.value = current || '';
    }

    /** The group a choice in that select means: a new one is asked for by name. */
    async function chooseGroup(value, current, t) {
        if (value !== NEW) return value || '';
        const name = folderName(await RRDialog.prompt(t('Name the new group:'), { title: t('New Group'), value: '' }));
        return name || current || '';
    }

    /**
     * Keep `record` under `name` in `group`, its picture beside it. `opened` is the design this one was opened
     * from ({ group, name }): saved under its own name, it is no question to replace it, and saved into another
     * group it moves rather than copies. Answers false when the author keeps the one already there.
     */
    async function save(base, group, name, record, picture, opened, t) {
        const io = fs(), p = path();
        const safeGroup = safeSegment(group, true), safeName = safeSegment(name, false);
        const at = dir(base, safeGroup), file = p.join(at, safeName + '.json'), newPng = p.join(at, safeName + '.png');
        inside(base, file);
        const moving = !!(opened && opened.name === safeName && opened.group !== safeGroup);
        const oldDir = moving ? dir(base, opened.group) : null;
        const same = !!(opened && opened.name === safeName && (opened.group === safeGroup
            || (oldDir && isSameFile(io, p, p.join(oldDir, safeName + '.json'), file))));
        if (io.existsSync(file) && !same && !await RRDialog.confirm(t('Replace the design {name}?', { name: safeName }), { title: t('Save Design'), ok: t('Replace'), danger: true })) return false;
        const atomic = root.RRWriteFileAtomicSync || ((fsm, target, data) => fsm.writeFileSync(target, data));
        io.mkdirSync(at, { recursive: true });
        atomic(io, file, JSON.stringify(record, null, 2) + '\n');
        if (picture) {
            atomic(io, newPng, picture);
        } else if (moving && oldDir) {
            const oldPng = p.join(oldDir, safeName + '.png');
            if (io.existsSync(oldPng) && !isSameFile(io, p, oldPng, newPng)) {
                try { atomic(io, newPng, io.readFileSync(oldPng)); } catch (_) { /* keep going */ }
            }
        }
        if (moving && oldDir) {
            for (const ext of ['.json', '.png']) {
                const oldPath = p.join(oldDir, safeName + ext);
                const newPath = p.join(at, safeName + ext);
                inside(base, oldPath);
                if (!isSameFile(io, p, oldPath, newPath)) io.rmSync(oldPath, { force: true });
            }
            if (!isSameFile(io, p, oldDir, at)) {
                removeEmptyGroupDir(io, p, base, opened.group);
            }
        }
        if (root.RPGReactorHost?.mode === 'web' && typeof root.RPGReactorHost.flush === 'function') {
            await root.RPGReactorHost.flush();
        }
        return true;
    }

    function read(base, group, name) {
        const p = path();
        const file = p.join(dir(base, group), safeSegment(name, false) + '.json');
        inside(base, file);
        return JSON.parse(fs().readFileSync(file, 'utf8'));
    }

    async function remove(base, group, name, t) {
        const io = fs(), p = path();
        const safeGroup = safeSegment(group, true), safeName = safeSegment(name, false), at = dir(base, safeGroup);
        const target = p.join(at, safeName + '.json');
        inside(base, target);
        if (!await RRDialog.confirm(t('Delete the design {name}?', { name: safeName }), { title: t('Save Design'), ok: t('Delete'), danger: true })) return false;
        for (const ext of ['.json', '.png']) {
            const file = p.join(at, safeName + ext);
            inside(base, file);
            io.rmSync(file, { force: true });
        }
        removeEmptyGroupDir(io, p, base, safeGroup);
        if (root.RPGReactorHost?.mode === 'web' && typeof root.RPGReactorHost.flush === 'function') {
            await root.RPGReactorHost.flush();
        }
        return true;
    }

    /** A file's picture as a data URL, or '' when there is none. */
    function picture(file) {
        if (!file || !fs().existsSync(file)) return '';
        try {
            // Typed by its extension: an SVG (an editor plugin's icon) sent as PNG showed as a broken picture.
            const ext = path().extname(file).slice(1).toLowerCase();
            const type = { svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext] || 'image/png';
            const raw = fs().readFileSync(file);
            if (!raw) return '';
            return `data:${type};base64,` + toBase64(raw);
        } catch (_) {
            return '';
        }
    }

    /** One picture to pick in the gallery; a design also gets its delete button. */
    function card(name, src, kind, group, t) {
        return `<div class="rr-c3d-saved-card"><button class="rr-c3d-saved" data-name="${rrEscapeHtml(name)}" data-kind="${kind}" data-group="${rrEscapeHtml(group || '')}">${src ? `<img src="${src}" alt="">` : '<span class="rr-c3d-nothumb">?</span>'}<span>${rrEscapeHtml(name)}</span></button>`
            + (kind === 'design' ? `<button class="rr-c3d-saved-delete" data-delete="${rrEscapeHtml(name)}" data-group="${rrEscapeHtml(group || '')}" title="${rrEscapeHtml(t('Delete'))}">✕</button>` : '') + '</div>';
    }

    /**
     * The gallery's sections: the designs with no group, each group's, then `models` (cards of what was
     * exported). `text` gives the builder's own wording: { noDesigns, noModels }. `models` null leaves the exported
     * section out (a tool whose exports are not things to open: sounds, effects, animation sheets).
     */
    function gallery(base, models, text, t) {
        const designs = group => names(base, group).map(name => card(name, picture(path().join(dir(base, group), name + '.png')), 'design', group, t)).join('');
        const loose = designs(''), byGroup = groups(base).map(group => ({ group, cards: designs(group) }));
        const section = (title, cards, empty) => `<div class="rr-c3d-gallery-sub">${rrEscapeHtml(title)}</div><div class="rr-c3d-gallery-grid">${cards || `<p class="rr-c3d-note">${empty}</p>`}</div>`;
        const none = !loose && !byGroup.some(g => g.cards);
        return (none ? section(t('Designs'), '', text.noDesigns)
            : (loose ? section(t('Designs'), loose) : '') + byGroup.filter(g => g.cards).map(g => section(g.group, g.cards)).join(''))
            + (models === null ? '' : section(t('Exported Models'), models, text.noModels));
    }

    const api = { NEW, folderName, dir, groups, names, renderGroups, chooseGroup, save, read, remove, picture, card, gallery };
    root.RRForgeDesigns = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
