/**
 * The particles a 3D map carries, placed with the Particles tool.
 *
 * Stored in `Map###.r3d.json` as `reactor3d.particles` and drawn by the
 * runtime's reactor_3d_particles.js. This is the editor's side of that
 * contract: the types, starting values and limits mirror the runtime's
 * (map-particles.test.cjs holds the two together).
 */
(function(root) {
    'use strict';

    /** What a type starts with where it says nothing itself. */
    const BASE = {
        max: 300, size: 0.5, stretch: 1, sizeStart: 1, sizeEnd: 1, vary: 0.4, shape: 'circle', speed: 1, motion: 'up', sway: 0, spin: 0, tilt: false,
        twinkle: 0, windX: 0, windY: 0, colorEnd: '', opacity: 1, glow: false, lit: true, height: 0, image: '', columns: 1, rows: 1, frameRate: 8, pixel: false
    };
    const TYPES = {
        fireflies: { amount: 30, max: 200, size: 0.4, vary: 0.5, area: 3, rise: 1.5, life: 4.5, motion: 'float', sway: 0.9, color: '#d8ff6a', glow: true, lit: false, height: 0.3 },
        smoke: { amount: 30, max: 100, size: 0.9, sizeStart: 0.35, sizeEnd: 1.4, area: 0.7, rise: 4, life: 6, sway: 50, tilt: true, color: '#9a9a9a', opacity: 0.45 },
        steam: { amount: 24, max: 100, size: 0.6, sizeStart: 0.3, sizeEnd: 1.6, area: 0.5, rise: 2.5, life: 3, sway: 50, tilt: true, color: '#ffffff', opacity: 0.3 },
        fire: { amount: 50, size: 0.9, sizeEnd: 0.25, area: 0.4, rise: 1.8, life: 1.1, sway: 0.1, tilt: true, color: '#ffb545', colorEnd: '#ff2a00', opacity: 0.55, glow: true, lit: false },
        embers: { amount: 40, size: 0.15, sizeEnd: 0.5, area: 0.8, rise: 4, life: 3.5, sway: 0.5, twinkle: 0.5, color: '#ffb060', colorEnd: '#ff3a10', glow: true, lit: false },
        sparkles: { amount: 30, size: 0.4, vary: 0.8, area: 1.2, rise: 2, life: 2, motion: 'float', sway: 0.3, twinkle: 0.5, color: '#fff2b0', glow: true, lit: false, height: 0.2 },
        dust: { amount: 60, size: 0.1, vary: 0.8, area: 4, rise: 2.5, life: 9, motion: 'float', sway: 0.9, color: '#fff1d0', opacity: 0.5, height: 0.2 },
        rain: { amount: 300, max: 1500, size: 0.05, stretch: 12, vary: 0.2, area: 8, shape: 'square', rise: 9, life: 0.8, motion: 'down', color: '#b9d4ee', opacity: 0.5 },
        snow: { amount: 200, max: 1000, size: 0.15, vary: 0.8, area: 8, shape: 'square', rise: 7, life: 8, motion: 'down', sway: 0.4, color: '#ffffff', opacity: 0.9 },
        leaves: { amount: 25, size: 0.35, area: 4, rise: 5, life: 7, motion: 'down', sway: 0.8, spin: 0.25, tilt: true, color: '#d98a2b' },
        petals: { amount: 40, size: 0.2, area: 4, rise: 5, life: 8, motion: 'down', sway: 0.8, spin: 0.2, tilt: true, color: '#ffb7d0' },
        bubbles: { amount: 20, size: 0.35, sizeStart: 0.4, vary: 0.8, area: 1, rise: 3, life: 5, sway: 0.3, color: '#cfeeff', opacity: 0.8 },
        picture: { amount: 15, size: 0.6, area: 2, rise: 2.5, life: 5, sway: 0.3, color: '#ffffff', lit: false }
    };
    for (const type of Object.keys(TYPES)) TYPES[type] = Object.assign({}, BASE, TYPES[type]);
    const SHAPES = ['circle', 'square', 'ring'], MOTIONS = ['up', 'down', 'float'];

    const number = (value, fallback, low, high) => {
        const n = value === null || value === '' ? NaN : Number(value);
        return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback;
    };

    const flag = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
    const one = (value, all, fallback) => (all.includes(value) ? value : fallback);
    const colour = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : fallback);
    /** A picture's name under img/particles, never a path out of it; "" for none. */
    const picture = value => {
        const name = typeof value === 'string' ? value.trim() : '';
        return name.length > 200 || /[\\:*?"<>|\0-\x1f]/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..') ? '' : name;
    };

    /** One emitter, every field bounded as the runtime bounds it; null for a type this version does not know. */
    const normalize = (entry, fallbackId) => {
        if (!entry || typeof entry !== 'object') return null;
        const own = Object.prototype.hasOwnProperty.call(TYPES, entry.type) ? TYPES[entry.type] : null;
        if (!own) return null;
        const area = number(entry.area, own.area, 0, 50);
        return {
            id: entry.id ? String(entry.id) : String(fallbackId || 'particles'),
            type: entry.type,
            x: number(entry.x, 0, -10000, 10000),
            y: number(entry.y, 0, -10000, 10000),
            height: number(entry.height, own.height, -64, 512),
            image: picture(entry.image),
            columns: Math.round(number(entry.columns, own.columns, 1, 16)),
            rows: Math.round(number(entry.rows, own.rows, 1, 16)),
            frameRate: number(entry.frameRate, own.frameRate, 0, 60),
            pixel: flag(entry.pixel, own.pixel),
            amount: Math.round(number(entry.amount, own.amount, 1, own.max)),
            size: number(entry.size, own.size, 0.02, 10),
            stretch: number(entry.stretch, own.stretch, 0.1, 30),
            sizeStart: number(entry.sizeStart, own.sizeStart, 0, 5),
            sizeEnd: number(entry.sizeEnd, own.sizeEnd, 0, 5),
            vary: number(entry.vary, own.vary, 0, 1),
            area,
            shape: one(entry.shape, SHAPES, own.shape),
            rise: number(entry.rise, own.rise, 0, 50),
            speed: number(entry.speed, own.speed, 0, 5),
            life: number(entry.life, own.life, 0.2, 60),
            motion: one(entry.motion, MOTIONS, own.motion),
            // A narrow emitter starts with less of it: a third of its spread at most.
            sway: number(entry.sway, Math.round(Math.min(own.sway, area * 0.35) * 1000) / 1000, 0, 5),
            spin: number(entry.spin, own.spin, 0, 5),
            tilt: flag(entry.tilt, own.tilt),
            twinkle: number(entry.twinkle, own.twinkle, 0, 1),
            windX: number(entry.windX, own.windX, -30, 30),
            windY: number(entry.windY, own.windY, -30, 30),
            color: colour(entry.color, own.color),
            colorEnd: entry.colorEnd === '' ? '' : colour(entry.colorEnd, own.colorEnd),
            opacity: number(entry.opacity, own.opacity, 0, 1),
            glow: flag(entry.glow, own.glow),
            lit: flag(entry.lit, own.lit),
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

    const api = { TYPES, SHAPES, MOTIONS, normalize, list, get, add, update, remove, duplicate, resize, snapshot, restore };
    root.RRMapParticles = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
