/**
 * The editor's settings in Steam Cloud: the Options record (theme, language, list labels and the like) and the
 * tools' remembered choices (the Builder's brush shapes, the animation preview, the map picker's view, the Forge's
 * random parts) follow the player from one computer to the next. Only when Steam started the editor and Steam
 * Cloud is on (RRSteam.cloud); everywhere else nothing happens.
 *
 * One file, editor-settings.json: { format, version, savedAt, values: { localStorage key: text } }. Nothing that
 * belongs to one computer goes up: paths (the last project, the import folder), the 3D view's driver records, the
 * graphics backend, the clipboard, and `map3DView` inside the Options record.
 *
 * Which copy wins: Steam brings the file down before the editor starts. When its `savedAt` is not the one this
 * computer last wrote or took (kept in `rr-steam-cloud-stamp`), another computer changed the settings since, and
 * its copy replaces these. Otherwise this computer's settings go up whenever they change (checked every 30 seconds
 * and when the window closes). It is loaded before ThemeColors, I18nManager and OptionsManager, so a copy taken
 * at start-up is what they read.
 */
(function(root) {
    'use strict';
    const FILE = 'editor-settings.json';
    const FORMAT = 'rpg-reactor-editor-settings';
    const STAMP_KEY = 'rr-steam-cloud-stamp';
    const KEYS = [
        'rr-settings',
        'rr-build-draw', 'rr-build-erase-draw', 'rr-build-rectfill', 'rr-build-diagonal',
        'rr-animation-preview-hdr', 'rpg-reactor.animPreview.bbEnabled', 'rpg-reactor.animPreview.targetEnabled',
        'rr.mapPicker.view'
    ];
    const PREFIXES = ['rr-random-parts:'];
    /** Fields of a synced JSON record that stay on this computer. */
    const LOCAL_FIELDS = { 'rr-settings': ['map3DView'] };
    const INTERVAL_MS = 30000;

    function synced(key) {
        return KEYS.includes(key) || PREFIXES.some(prefix => key.startsWith(prefix));
    }

    function storageKeys(storage) {
        const out = [];
        try { for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key != null) out.push(key); } } catch (_) { /* none */ }
        return out;
    }

    function withoutLocal(key, text) {
        const drop = LOCAL_FIELDS[key];
        if (!drop) return text;
        try {
            const record = JSON.parse(text);
            if (!record || typeof record !== 'object' || Array.isArray(record)) return text;
            for (const field of drop) delete record[field];
            return JSON.stringify(record);
        } catch (_) { return text; }
    }

    /** The synced settings as { key: text }, keys sorted so the same settings always read the same. */
    function snapshot(storage) {
        const values = {};
        for (const key of storageKeys(storage).filter(synced).sort()) {
            const text = storage.getItem(key);
            if (text != null) values[key] = withoutLocal(key, text);
        }
        return values;
    }

    /** Put a cloud copy's values in place, keeping this computer's own fields of a JSON record. */
    function apply(storage, values) {
        for (const [key, text] of Object.entries(values || {})) {
            if (!synced(key) || typeof text !== 'string') continue;
            const drop = LOCAL_FIELDS[key];
            let next = text;
            if (drop) {
                try {
                    const incoming = JSON.parse(text), here = JSON.parse(storage.getItem(key) || '{}') || {};
                    for (const field of drop) { if (field in here) incoming[field] = here[field]; else delete incoming[field]; }
                    next = JSON.stringify(incoming);
                } catch (_) { /* not a record: as it came */ }
            }
            try { storage.setItem(key, next); } catch (_) { /* storage full: this one stays as it was */ }
        }
    }

    function parse(text) {
        if (typeof text !== 'string' || !text) return null;
        try {
            const file = JSON.parse(text);
            if (!file || file.format !== FORMAT || typeof file.values !== 'object' || !file.values) return null;
            return file;
        } catch (_) { return null; }
    }

    /**
     * A link between one storage (localStorage) and one cloud ({ enabled(), read(name), write(name, text) }).
     * `now` is the clock, for tests.
     */
    function create(storage, cloud, now = () => Date.now()) {
        let last = null;   // the values as last written or taken: unchanged settings aren't written again

        const link = {
            /** At start-up. Answers 'off', 'taken' (another computer's copy replaced these), 'sent' or 'same'. */
            pull() {
                if (!cloud || !cloud.enabled()) return 'off';
                const remote = parse(cloud.read(FILE));
                const stamp = String(storage.getItem(STAMP_KEY) || '');
                if (remote && String(remote.savedAt) !== stamp) {
                    apply(storage, remote.values);
                    try { storage.setItem(STAMP_KEY, String(remote.savedAt)); } catch (_) { /* taken again next start */ }
                    last = JSON.stringify(snapshot(storage));
                    return 'taken';
                }
                if (remote) last = JSON.stringify(remote.values);
                return link.push();
            },
            /** Send the settings up when they changed. Answers 'off', 'same', 'sent' or 'failed'. */
            push() {
                if (!cloud || !cloud.enabled()) return 'off';
                const values = snapshot(storage), text = JSON.stringify(values);
                if (text === last) return 'same';
                const savedAt = now();
                if (!cloud.write(FILE, JSON.stringify({ format: FORMAT, version: 1, savedAt, values }))) return 'failed';
                try { storage.setItem(STAMP_KEY, String(savedAt)); } catch (_) { /* the next start takes this copy back, the same */ }
                last = text;
                return 'sent';
            }
        };
        return link;
    }

    /** In the editor: take the cloud copy now, then keep it current. */
    function start() {
        const steam = root.RRSteam;
        if (!steam || !steam.cloud || typeof root.localStorage === 'undefined' || !steam.launchedBySteam()) return null;
        let link;
        try {
            link = create(root.localStorage, steam.cloud);
            const result = link.pull();
            if (result === 'off') return null;
            if (result === 'taken') console.log('[Steam] settings taken from Steam Cloud');
        } catch (error) { console.warn('[Steam] cloud settings:', error && error.message); return null; }
        const push = () => { try { link.push(); } catch (_) { /* tried again later */ } };
        setInterval(push, INTERVAL_MS);
        if (root.addEventListener) root.addEventListener('beforeunload', push);
        return link;
    }

    const api = { FILE, FORMAT, STAMP_KEY, KEYS, PREFIXES, synced, snapshot, apply, create, start };
    root.RRSteamCloudSettings = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined' && root === window) api.link = start();
})(typeof window !== 'undefined' ? window : globalThis);
