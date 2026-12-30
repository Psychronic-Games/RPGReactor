/**
 * The fireflies and smoke a 3D map carries, placed with the Particles tool.
 *
 * Stored in `Map###.r3d.json` as `reactor3d.particles` and drawn by the
 * runtime's reactor_3d_particles.js. This is the editor's side of that
 * contract: the types, starting values and limits mirror the runtime's
 * (map-particles.test.cjs holds the two together).
 */
(function(root) {
    'use strict';

    const TYPES = {
        fireflies: { amount: 30, max: 200, size: 0.4, area: 3, rise: 1.5, speed: 1, color: '#d8ff6a', opacity: 1, height: 0.3 },
        smoke: { amount: 30, max: 100, size: 0.9, area: 0.7, rise: 4, speed: 1, color: '#9a9a9a', opacity: 0.45, height: 0 }
    };

    const number = (value, fallback, low, high) => {
        const n = value === null || value === '' ? NaN : Number(value);
        return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
    };

    /** One emitter, every field bounded as the runtime bounds it; null for a type this version does not know. */
    const normalize = (entry, fallbackId) => {
        if (!entry || typeof entry !== 'object') return null;
        const own = Object.prototype.hasOwnProperty.call(TYPES, entry.type) ? TYPES[entry.type] : null;
        if (!own) return null;
        return {
            id: entry.id ? String(entry.id) : String(fallbackId || 'particles'),
            type: entry.type,
            x: number(entry.x, 0, -10000, 10000),
            y: number(entry.y, 0, -10000, 10000),
            height: number(entry.height, own.height, -64, 512),
            amount: Math.round(number(entry.amount, own.amount, 1, own.max)),
            size: number(entry.size, own.size, 0.02, 10),
            area: number(entry.area, own.area, 0, 50),
            rise: number(entry.rise, own.rise, 0, 50),
            speed: number(entry.speed, own.speed, 0, 5),
            color: /^#[0-9a-f]{6}$/i.test(String(entry.color)) ? String(entry.color).toLowerCase() : own.color,
            opacity: number(entry.opacity, own.opacity, 0, 1),
            on: entry.on !== false
        };
    };

    const list = mapData => {
        const sidecar = mapData && mapData.reactor3d;
        return sidecar && Array.isArray(sidecar.particles) ? sidecar.particles : [];
    };

    const get = (mapData, id) => list(mapData).find(entry => entry && entry.id === id) || null;

    const freshId = mapData => {
        const taken = new Set(list(mapData).map(entry => entry && entry.id));
        let n = 1;
        while (taken.has('particles' + n)) n++;
        return 'particles' + n;
    };

    const add = (mapData, entry) => {
        if (!mapData) return null;
        const made = normalize(Object.assign({}, entry, { id: freshId(mapData) }));
        if (!made) return null;
        // The sidecar alone: placing particles never turns a 2D map into a 3D one.
        if (!mapData.reactor3d || typeof mapData.reactor3d !== 'object') mapData.reactor3d = { version: 1 };
        if (!Array.isArray(mapData.reactor3d.particles)) mapData.reactor3d.particles = [];
        mapData.reactor3d.particles.push(made);
        return made;
    };

    /** A changed emitter is a new object: the runtime reads an entry again only when it was replaced. */
    const update = (mapData, id, patch) => {
        const rows = list(mapData), at = rows.findIndex(entry => entry && entry.id === id);
        if (at < 0) return null;
        const next = normalize(Object.assign({}, rows[at], patch, { id }));
        if (next) rows[at] = next;
        return next;
    };

    const remove = (mapData, id) => {
        const rows = list(mapData), at = rows.findIndex(entry => entry && entry.id === id);
        if (at < 0) return false;
        rows.splice(at, 1);
        // An empty list would keep the sidecar file alive for nothing.
        if (!rows.length) delete mapData.reactor3d.particles;
        return true;
    };

    const duplicate = (mapData, id) => {
        const source = get(mapData, id);
        return source ? add(mapData, Object.assign({}, source, { x: Number(source.x) + 1 })) : null;
    };

    /** A map resize moved its content by `dx`, `dy`: the emitters go with it, and those left outside are dropped. */
    const resize = (mapData, dx, dy) => {
        const sidecar = mapData && mapData.reactor3d;
        if (!sidecar || !Array.isArray(sidecar.particles)) return;
        sidecar.particles = sidecar.particles.filter(entry => entry && typeof entry === 'object')
            .map(entry => Object.assign({}, entry, { x: Number(entry.x) + dx, y: Number(entry.y) + dy }))
            .filter(entry => entry.x + 0.5 >= 0 && entry.y + 0.5 >= 0 && entry.x + 0.5 < mapData.width && entry.y + 0.5 < mapData.height);
        if (!sidecar.particles.length) delete sidecar.particles;
    };

    /** The whole list as text, for the undo history. */
    const snapshot = mapData => JSON.stringify(list(mapData));
    const restore = (mapData, saved) => {
        let rows;
        try { rows = JSON.parse(saved); } catch (error) { return false; }
        if (!mapData || !Array.isArray(rows)) return false;
        if (rows.length) (mapData.reactor3d || (mapData.reactor3d = { version: 1 })).particles = rows;
        else if (mapData.reactor3d) delete mapData.reactor3d.particles;
        return true;
    };

    const api = { TYPES, normalize, list, get, add, update, remove, duplicate, resize, snapshot, restore };
    root.RRMapParticles = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
