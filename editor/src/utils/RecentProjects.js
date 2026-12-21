/**
 * RRRecentProjects - the projects opened last, newest first, for File › Recent Projects.
 *
 * A project joins the list when it has finished opening, however it was opened (Open, New, Import, Save As, or
 * the one the editor starts with), and an earlier entry for the same folder gives way to it. The list lives in
 * the editor's localStorage, beside lastProjectPath; nothing is written into a project.
 */
(function (root) {
    'use strict';

    const KEY = 'rrRecentProjects';
    const MAX = 10;

    /** One spelling for a folder, to compare by: / for \, no slash at the end, and no case on Windows (C:\ there). */
    function sameKey(folder) {
        const key = String(folder || '').replace(/\\/g, '/').replace(/\/+$/, '');
        return /^([a-z]:|\/\/)/i.test(key) ? key.toLowerCase() : key;
    }

    const store = () => { try { return root.localStorage || null; } catch (_) { return null; } };

    function write(entries) {
        try { store()?.setItem(KEY, JSON.stringify(entries.slice(0, MAX))); } catch (_) { /* a full or closed store keeps no list */ }
    }

    /** The list, newest first: [{ path, name }]. `except` leaves one folder out (the project open now). */
    function list(except = '') {
        let kept = [];
        try { kept = JSON.parse(store()?.getItem(KEY) || '[]'); } catch (_) { kept = []; }
        if (!Array.isArray(kept)) return [];
        const skip = except ? sameKey(except) : null;
        return kept
            .filter(entry => entry && typeof entry.path === 'string' && entry.path && sameKey(entry.path) !== skip)
            .map(entry => ({ path: entry.path, name: typeof entry.name === 'string' ? entry.name : '' }));
    }

    function remove(folder) { write(list(folder)); }

    function add(folder, name = '') {
        if (!folder) return;
        write([{ path: String(folder), name: String(name || '') }, ...list(folder)]);
    }

    function clear() { write([]); }

    const api = { KEY, MAX, list, add, remove, clear, sameKey };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.RRRecentProjects = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
