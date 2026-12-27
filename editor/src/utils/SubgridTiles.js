/**
 * Sub-grid and pixel-snapped fine placement of tiles on 2D maps.
 *
 * Stored on Map###.json as `rrTileDecals`:
 *   [{ id, tileId, x, y, layer, flip }]
 * where (x, y) are map-pixel coordinates, `layer` is 0 (below characters) or
 * 1 (above characters / star priority), and `flip` is an optional 3-bit
 * RRTileTransforms orientation. Absent on maps that never placed one.
 */
(function(root) {
    'use strict';

    const SNAP_MODES = Object.freeze(['grid', 'half', 'quarter', 'pixel']);
    const DEFAULT_TILE_SIZE = 48;

    const normalizeSnapMode = mode => (SNAP_MODES.includes(mode) ? mode : 'grid');

    /** Pixel step for a snap mode at the given tile size. */
    const snapStep = (mode, tileSize = DEFAULT_TILE_SIZE) => {
        const size = Math.max(1, Math.floor(Number(tileSize) || DEFAULT_TILE_SIZE));
        switch (normalizeSnapMode(mode)) {
            case 'half': return Math.max(1, Math.round(size / 2));
            case 'quarter': return Math.max(1, Math.round(size / 4));
            case 'pixel': return 1;
            default: return size;
        }
    };

    /** Snap one pixel coordinate to the active grid step. */
    const snapCoord = (px, mode, tileSize = DEFAULT_TILE_SIZE) => {
        const value = Number(px);
        if (!Number.isFinite(value)) return 0;
        const step = snapStep(mode, tileSize);
        if (step <= 1) return Math.round(value);
        return Math.floor(value / step) * step;
    };

    /** The tiles that can stand off the grid: B to E and A5. An autotile's picture is its joins with the cells around it. */
    const isPlaceable = tileId => (tileId >= 1 && tileId < 1024) || (tileId >= 1536 && tileId < 1664);

    /** Sanitize one decal record; returns null if invalid. */
    const normalizeDecal = (raw, fallbackId = 1) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const tileId = Math.floor(Number(raw.tileId) || 0);
        if (!isPlaceable(tileId)) return null;
        const x = Number(raw.x);
        const y = Number(raw.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const id = Number.isInteger(Number(raw.id)) && Number(raw.id) > 0 ? Number(raw.id) : fallbackId;
        const layer = Number(raw.layer) === 1 ? 1 : 0;
        const flip = (Math.floor(Number(raw.flip) || 0)) & 7;
        const out = { id, tileId, x: Math.round(x), y: Math.round(y), layer };
        if (flip) out.flip = flip;
        return out;
    };

    /** Normalize an entire decal array with unique positive IDs. */
    const normalizeList = list => {
        if (!Array.isArray(list) || list.length === 0) return [];
        const out = [];
        const used = new Set();
        let nextId = 1;
        for (const raw of list) {
            while (used.has(nextId)) nextId++;
            const clean = normalizeDecal(raw, nextId);
            if (!clean) continue;
            if (used.has(clean.id)) {
                while (used.has(nextId)) nextId++;
                clean.id = nextId;
            }
            used.add(clean.id);
            if (clean.id >= nextId) nextId = clean.id + 1;
            out.push(clean);
        }
        return out;
    };

    const read = map => (map && Array.isArray(map.rrTileDecals) ? normalizeList(map.rrTileDecals) : []);

    const write = (map, decals) => {
        if (!map || typeof map !== 'object') return [];
        const clean = normalizeList(decals);
        if (clean.length > 0) map.rrTileDecals = clean;
        else delete map.rrTileDecals;
        return clean;
    };

    const cloneList = map => read(map).map(d => ({ ...d }));

    const nextIdFor = list => list.reduce((max, d) => Math.max(max, Number(d.id) || 0), 0) + 1;

    /** Add one sub-grid tile decal onto a map. */
    const add = (map, decal) => {
        if (!map || typeof map !== 'object') return null;
        const list = read(map);
        const created = normalizeDecal({ ...decal, id: nextIdFor(list) }, nextIdFor(list));
        if (!created) return null;
        list.push(created);
        write(map, list);
        return created;
    };

    /**
     * Add a block of tiles ({ tileId, offsetX, offsetY }, the offsets in tiles) with its corner at
     * the snapped pixel (baseX, baseY). `options.flip` turns each tile's picture; the offsets are
     * the block as it is laid out turned (MapEditor.brushOffset).
     */
    const addStamp = (map, tiles, baseX, baseY, tileSize = DEFAULT_TILE_SIZE, options = {}) => {
        if (!map || !Array.isArray(tiles) || tiles.length === 0) return [];
        const size = Math.max(1, Math.floor(Number(tileSize) || DEFAULT_TILE_SIZE));
        const list = read(map);
        let id = nextIdFor(list);
        const added = [];
        for (const t of tiles) {
            const tileId = Math.floor(Number(t?.tileId) || 0);
            if (!isPlaceable(tileId)) continue;
            const dx = (Number(t.offsetX) || 0) * size;
            const dy = (Number(t.offsetY) || 0) * size;
            const layer = typeof options.layerFor === 'function'
                ? (options.layerFor(tileId) === 1 ? 1 : 0)
                : (Number(options.layer) === 1 ? 1 : 0);
            const created = normalizeDecal({
                id: id++,
                tileId,
                x: Math.round(baseX + dx),
                y: Math.round(baseY + dy),
                layer,
                flip: options.flip || 0
            });
            if (created) {
                list.push(created);
                added.push(created);
            }
        }
        if (added.length > 0) write(map, list);
        return added;
    };

    /** Top-most decal covering map pixel (px, py), or null. */
    const hitTest = (map, px, py, tileSize = DEFAULT_TILE_SIZE) => {
        const list = read(map);
        const size = Math.max(1, Math.floor(Number(tileSize) || DEFAULT_TILE_SIZE));
        for (let i = list.length - 1; i >= 0; i--) {
            const d = list[i];
            if (px >= d.x && px < d.x + size && py >= d.y && py < d.y + size) {
                return { index: i, decal: d };
            }
        }
        return null;
    };

    /** Remove the top-most decal covering map pixel (px, py). Returns the removed decal or null. */
    const removeAt = (map, px, py, tileSize = DEFAULT_TILE_SIZE) => {
        const hit = hitTest(map, px, py, tileSize);
        if (!hit) return null;
        const list = read(map);
        const [removed] = list.splice(hit.index, 1);
        write(map, list);
        return removed || null;
    };

    /**
     * A map's decals after it is resized to newWidth x newHeight tiles with its content moved by
     * (offsetX, offsetY) tiles: one left wholly outside the map goes.
     */
    const resize = (list, newWidth, newHeight, offsetX = 0, offsetY = 0, tileSize = DEFAULT_TILE_SIZE) =>
        normalizeList(list)
            .map(d => ({ ...d, x: d.x + offsetX * tileSize, y: d.y + offsetY * tileSize }))
            .filter(d => d.x > -tileSize && d.y > -tileSize && d.x < newWidth * tileSize && d.y < newHeight * tileSize);

    /** Whether a tile has MZ's star (above-character) priority flag (bit 0x10). */
    const isStarTile = (tileset, tileId) => {
        const flags = tileset && Array.isArray(tileset.flags) ? tileset.flags : null;
        return !!(flags && ((flags[tileId] || 0) & 0x10));
    };

    const api = {
        SNAP_MODES,
        normalizeSnapMode,
        snapStep,
        snapCoord,
        isPlaceable,
        normalizeDecal,
        normalizeList,
        read,
        write,
        cloneList,
        add,
        addStamp,
        hitTest,
        removeAt,
        resize,
        isStarTile
    };
    root.RRSubgridTiles = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
