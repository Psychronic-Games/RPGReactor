/**
 * Editor-only folders and list sorting/grouping for Database entries,
 * Switches & Variables, and per-map Events.
 *
 * Stored in data/Database.folders.json outside RPG Maker's game data so
 * runtime JSON files remain untouched. Disk access belongs to DatabaseManager;
 * this module owns the sidecar's data shape and list grouping helpers.
 */
(function(root) {
    const FILENAME = 'Database.folders.json';
    const VERSION = 1;
    const UNASSIGNED = '__none__';

    const create = () => ({ version: VERSION, sections: {} });

    const idKey = value => {
        const id = Number(value);
        return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
    };

    const cleanSection = value => {
        const s = typeof value === 'string' ? value.trim() : '';
        return s && s.length <= 64 ? s : null;
    };

    const cleanFolder = value => {
        if (typeof value !== 'string') return '';
        return value.trim().replace(/\s+/g, ' ').slice(0, 60);
    };

    const mapSectionKey = mapId => {
        const id = Number(mapId);
        return Number.isSafeInteger(id) && id > 0 ? `map:${id}` : null;
    };

    const normalize = data => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return create();
        const rawSections = data.sections && typeof data.sections === 'object' && !Array.isArray(data.sections)
            ? data.sections
            : {};
        const sections = {};
        for (const [rawSection, map] of Object.entries(rawSections)) {
            const section = cleanSection(rawSection);
            if (!section || !map || typeof map !== 'object' || Array.isArray(map)) continue;
            const kept = {};
            for (const [rawId, rawFolder] of Object.entries(map)) {
                const key = idKey(rawId);
                const folder = cleanFolder(rawFolder);
                if (key && folder) kept[key] = folder;
            }
            if (Object.keys(kept).length > 0) sections[section] = kept;
        }
        return { version: VERSION, sections };
    };

    const isEmpty = data => {
        const sections = data && data.sections;
        if (!sections || typeof sections !== 'object' || Array.isArray(sections)) return true;
        return !Object.values(sections).some(map =>
            map && typeof map === 'object' && Object.entries(map).some(([id, folder]) => idKey(id) && cleanFolder(folder)));
    };

    const get = (data, section, id) => {
        const sec = cleanSection(section);
        const key = idKey(id);
        if (!sec || !key) return '';
        const value = data && data.sections && data.sections[sec] && data.sections[sec][key];
        return cleanFolder(value);
    };

    const set = (data, section, id, folderName) => {
        const store = data && typeof data === 'object' && !Array.isArray(data) ? data : create();
        if (!store.sections || typeof store.sections !== 'object' || Array.isArray(store.sections)) {
            store.sections = {};
        }
        const sec = cleanSection(section);
        const key = idKey(id);
        if (!sec || !key) return store;
        const folder = cleanFolder(folderName);
        if (folder) {
            if (!store.sections[sec] || typeof store.sections[sec] !== 'object') {
                store.sections[sec] = {};
            }
            store.sections[sec][key] = folder;
        } else if (store.sections[sec]) {
            delete store.sections[sec][key];
            if (Object.keys(store.sections[sec]).length === 0) {
                delete store.sections[sec];
            }
        }
        return store;
    };

    const setMany = (data, section, ids, folderName) => {
        let store = data && typeof data === 'object' && !Array.isArray(data) ? data : create();
        for (const id of ids || []) {
            store = set(store, section, id, folderName);
        }
        return store;
    };

    const renameFolder = (data, section, oldName, newName) => {
        const store = data && typeof data === 'object' && !Array.isArray(data) ? data : create();
        const sec = cleanSection(section);
        const from = cleanFolder(oldName);
        const to = cleanFolder(newName);
        if (!sec || !from || !store.sections || !store.sections[sec]) return store;
        for (const [key, value] of Object.entries(store.sections[sec])) {
            if (cleanFolder(value) === from) {
                if (to) store.sections[sec][key] = to;
                else delete store.sections[sec][key];
            }
        }
        if (Object.keys(store.sections[sec]).length === 0) delete store.sections[sec];
        return store;
    };

    const foldersIn = (data, section, validIds = null) => {
        const sec = cleanSection(section);
        const map = sec && data && data.sections && data.sections[sec];
        if (!map || typeof map !== 'object') return [];
        const allowed = validIds ? new Set([...validIds].map(idKey).filter(Boolean)) : null;
        const setOut = new Set();
        for (const [rawId, rawFolder] of Object.entries(map)) {
            const key = idKey(rawId);
            if (!key || (allowed && !allowed.has(key))) continue;
            const folder = cleanFolder(rawFolder);
            if (folder) setOut.add(folder);
        }
        return [...setOut].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    };

    const prune = (data, section, entriesOrMaximum) => {
        const store = data && typeof data === 'object' && !Array.isArray(data) ? data : create();
        const sec = cleanSection(section);
        if (!sec || !store.sections || !store.sections[sec] || typeof store.sections[sec] !== 'object') {
            return store;
        }
        const entries = Array.isArray(entriesOrMaximum) ? entriesOrMaximum : null;
        const maximum = Number.isInteger(entriesOrMaximum) ? entriesOrMaximum : null;
        for (const rawId of Object.keys(store.sections[sec])) {
            const key = idKey(rawId);
            const id = Number(key);
            if (!key || (entries && !entries[id]) || (maximum !== null && id > maximum)) {
                delete store.sections[sec][rawId];
            }
        }
        if (Object.keys(store.sections[sec]).length === 0) {
            delete store.sections[sec];
        }
        return store;
    };

    /**
     * Filter, sort, and optionally group a list of items by folder.
     *
     * sortBy: 'id' | 'name' | 'folder'
     * folderFilter: '' (all) | '__none__' (uncategorized) | '<folder name>'
     */
    const groupAndSort = (items, {
        getId = item => item.id,
        getName = item => item.name || '',
        getFolder = () => '',
        sortBy = 'id',
        folderFilter = ''
    } = {}) => {
        const list = (items || []).filter(item => {
            const folder = cleanFolder(getFolder(item));
            if (folderFilter === UNASSIGNED) return !folder;
            if (folderFilter) return folder === folderFilter;
            return true;
        });

        const byId = (a, b) => (Number(getId(a)) || 0) - (Number(getId(b)) || 0);
        const byName = (a, b) => {
            const na = String(getName(a) || '').trim();
            const nb = String(getName(b) || '').trim();
            if (!na && !nb) return byId(a, b);
            if (!na) return 1;
            if (!nb) return -1;
            const cmp = na.localeCompare(nb, undefined, { sensitivity: 'base', numeric: true });
            return cmp !== 0 ? cmp : byId(a, b);
        };

        if (sortBy === 'name') {
            list.sort(byName);
            return { items: list, groups: null };
        }

        if (sortBy === 'folder') {
            const buckets = new Map();
            const uncategorized = [];
            for (const item of list) {
                const folder = cleanFolder(getFolder(item));
                if (!folder) {
                    uncategorized.push(item);
                } else {
                    if (!buckets.has(folder)) buckets.set(folder, []);
                    buckets.get(folder).push(item);
                }
            }
            const folderNames = [...buckets.keys()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
            const groups = [];
            const ordered = [];
            for (const folder of folderNames) {
                const members = buckets.get(folder).sort(byId);
                groups.push({ folder, items: members });
                ordered.push(...members);
            }
            if (uncategorized.length > 0) {
                uncategorized.sort(byId);
                groups.push({ folder: '', items: uncategorized });
                ordered.push(...uncategorized);
            }
            return { items: ordered, groups: folderNames.length > 0 ? groups : null };
        }

        list.sort(byId);
        return { items: list, groups: null };
    };

    /**
     * Show a modal dialog to pick an existing folder, Uncategorized, or create a new folder.
     * Resolves to the cleaned folder name, '' for Uncategorized, or null if cancelled.
     */
    const pickFolder = ({
        existing = [],
        current = '',
        title = 'Set Folder...',
        message = 'Folder',
        startNew = false,
        doc = null
    } = {}) => {
        const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
        if (!targetDoc || !targetDoc.body) return Promise.resolve(null);
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const cleanCurrent = cleanFolder(current);
        const setOut = new Set();
        for (const raw of existing || []) {
            const f = cleanFolder(raw);
            if (f) setOut.add(f);
        }
        if (cleanCurrent) setOut.add(cleanCurrent);
        const folders = [...setOut].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        const openAsNew = !!startNew || folders.length === 0;
        const opener = targetDoc.activeElement;

        return new Promise(resolve => {
            const overlay = targetDoc.createElement('div');
            overlay.className = 'rr-modal-overlay rr-dialog-overlay rr-vo-move-overlay rr-folder-pick-overlay';

            const modal = targetDoc.createElement('div');
            modal.className = 'rr-modal rr-dialog rr-dialog-info';
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'true');
            modal.setAttribute('aria-label', tt(title));

            const header = targetDoc.createElement('div');
            header.className = 'rr-modal-header';
            const titleEl = targetDoc.createElement('div');
            titleEl.className = 'rr-modal-title';
            titleEl.textContent = tt(title);
            const closeBtn = targetDoc.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'rr-modal-close';
            closeBtn.setAttribute('aria-label', tt('Cancel'));
            closeBtn.textContent = '×';
            header.appendChild(titleEl);
            header.appendChild(closeBtn);

            const body = targetDoc.createElement('div');
            body.className = 'rr-modal-body';
            const textWrap = targetDoc.createElement('div');
            textWrap.className = 'rr-dialog-text';

            const label = targetDoc.createElement('label');
            label.className = 'rr-dialog-message';
            const selectId = `rr-folder-pick-${Date.now().toString(36)}`;
            label.setAttribute('for', selectId);
            label.textContent = tt(message);

            const sel = targetDoc.createElement('select');
            sel.id = selectId;
            sel.className = 'rr-select rr-dialog-input rr-vo-move-select rr-folder-pick-select';

            const noneOpt = targetDoc.createElement('option');
            noneOpt.value = '';
            noneOpt.textContent = tt('Uncategorized');
            sel.appendChild(noneOpt);

            for (const f of folders) {
                const opt = targetDoc.createElement('option');
                opt.value = f;
                opt.textContent = f;
                opt.setAttribute('data-rr-i18n-skip', '');
                sel.appendChild(opt);
            }

            const newOpt = targetDoc.createElement('option');
            newOpt.value = '__new__';
            newOpt.textContent = `+ ${tt('New folder…')}`;
            sel.appendChild(newOpt);
            sel.value = openAsNew ? '__new__' : cleanCurrent;

            const input = targetDoc.createElement('input');
            input.type = 'text';
            input.className = 'rr-input rr-dialog-input rr-vo-move-new rr-folder-pick-new';
            input.placeholder = tt('Folder name:');
            input.autocomplete = 'off';
            input.spellcheck = false;
            input.maxLength = 60;
            input.hidden = !openAsNew;

            const err = targetDoc.createElement('div');
            err.className = 'rr-dialog-problem';
            err.setAttribute('role', 'alert');

            textWrap.appendChild(label);
            textWrap.appendChild(sel);
            textWrap.appendChild(input);
            textWrap.appendChild(err);
            body.appendChild(textWrap);

            const footer = targetDoc.createElement('div');
            footer.className = 'rr-modal-footer';
            const cancelBtn = targetDoc.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'rr-btn-secondary rr-folder-pick-cancel';
            cancelBtn.textContent = tt('Cancel');
            const okBtn = targetDoc.createElement('button');
            okBtn.type = 'button';
            okBtn.className = 'rr-button-primary rr-folder-pick-ok';
            okBtn.textContent = tt('OK');
            footer.appendChild(cancelBtn);
            footer.appendChild(okBtn);

            modal.appendChild(header);
            modal.appendChild(body);
            modal.appendChild(footer);
            overlay.appendChild(modal);
            targetDoc.body.appendChild(overlay);

            let settled = false;
            const finish = val => {
                if (settled) return;
                settled = true;
                targetDoc.removeEventListener('keydown', onKey, true);
                overlay.remove();
                if (opener && opener.isConnected && typeof opener.focus === 'function') {
                    opener.focus({ preventScroll: true });
                }
                resolve(val);
            };
            const submit = () => {
                if (sel.value === '__new__') {
                    const created = cleanFolder(input.value);
                    if (!created) {
                        err.textContent = tt('Enter a folder name.');
                        input.setAttribute('aria-invalid', 'true');
                        input.focus();
                        return;
                    }
                    finish(created);
                    return;
                }
                finish(cleanFolder(sel.value));
            };
            const onKey = e => {
                if (e.key === 'Escape') {
                    if (targetDoc.querySelector && targetDoc.querySelector('.rr-shim-popup')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    finish(null);
                } else if (e.key === 'Enter' && (e.target === input || e.target === sel)) {
                    e.preventDefault();
                    e.stopPropagation();
                    submit();
                }
            };
            targetDoc.addEventListener('keydown', onKey, true);
            sel.addEventListener('change', () => {
                err.textContent = '';
                const isNew = sel.value === '__new__';
                input.hidden = !isNew;
                if (isNew) {
                    input.value = '';
                    input.focus();
                }
            });
            input.addEventListener('input', () => {
                err.textContent = '';
                input.setAttribute('aria-invalid', 'false');
            });
            closeBtn.addEventListener('click', () => finish(null));
            cancelBtn.addEventListener('click', () => finish(null));
            okBtn.addEventListener('click', submit);

            if (openAsNew) {
                input.focus();
            } else {
                const trigger = overlay.querySelector && overlay.querySelector('.rr-shim-trigger');
                (trigger || sel).focus();
            }
        });
    };

    const api = {
        FILENAME, VERSION, UNASSIGNED,
        create, normalize, isEmpty, mapSectionKey,
        get, set, setMany, renameFolder, foldersIn, prune, groupAndSort, pickFolder
    };
    root.RREditorFolders = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
