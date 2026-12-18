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

    const api = {
        FILENAME, VERSION, UNASSIGNED,
        create, normalize, isEmpty, mapSectionKey,
        get, set, setMany, renameFolder, foldersIn, prune, groupAndSort
    };
    root.RREditorFolders = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
