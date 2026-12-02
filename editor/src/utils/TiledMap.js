// RPG Reactor - Tiled map exchange (.tmj)
//
// Writes a Reactor map as a Tiled JSON map and reads one back, so a map can be
// laid out in Tiled (mapeditor.org) and returned without losing anything.
//
// The exchange rests on pictures Reactor draws for the purpose (see
// TiledAtlas.js), in which the tile at position N *is* Reactor tile N:
//
//   tiles      64 columns   ids 0 to 2047      the B to G sheets and A5
//   autotiles  48 columns   ids 2048 to 8191   one row per autotile kind, one column per piece
//   shadows    16 tiles     the sixteen quarter-shadow patterns
//   regions    256 tiles    region 0 to 255, numbered
//
// so a Tiled tile number is the Reactor id plus one, and nothing has to be
// guessed in either direction. A cell Tiled shows flipped or turned keeps its
// orientation in the map's `rrTileFlips` (TileTransforms.js): Tiled's three
// flip flags are the same three bits.
//
// What does not come back from Tiled, and is reported rather than dropped
// silently: tiles from any other tileset, layers this file did not name,
// flips on autotiles, and events (they are written for reference only).
//
// Pure: no files, no canvas. `toTiled(map, options)` returns the object to
// write; `fromTiled(json, options)` returns { width, height, data, flips,
// warnings }.

(function (root) {
    'use strict';

    const FORMAT = 1;
    const TILE_ATLAS_COUNT = 2048, TILE_ATLAS_COLUMNS = 64;
    const AUTOTILE_BASE = 2048, AUTOTILE_COUNT = 6144, AUTOTILE_COLUMNS = 48;
    const TILE_ID_MAX = 8192;
    const SHADOW_COUNT = 16, REGION_COUNT = 256, REGION_COLUMNS = 16;

    // Tiled keeps a cell's orientation in the top bits of its tile number.
    const GID_FLIP_H = 0x80000000, GID_FLIP_V = 0x40000000, GID_FLIP_D = 0x20000000;
    const GID_ID_RANGE = 0x10000000;

    const TILE_LAYERS = ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4'];
    const SHADOW_LAYER = 'Shadows', REGION_LAYER = 'Regions', EVENT_LAYER = 'Events';

    /** The four tilesets a Reactor map uses in Tiled, in the order of their tile numbers. */
    function tilesets(tileSize, images) {
        const set = (role, firstgid, tilecount, columns, image) => ({
            firstgid, name: `reactor-${role}`, image,
            imagewidth: columns * tileSize, imageheight: Math.ceil(tilecount / columns) * tileSize,
            tilewidth: tileSize, tileheight: tileSize, tilecount, columns, margin: 0, spacing: 0,
            properties: [{ name: 'reactorRole', type: 'string', value: role }]
        });
        return [
            set('tiles', 1, TILE_ATLAS_COUNT, TILE_ATLAS_COLUMNS, images.tiles),
            set('autotiles', 1 + AUTOTILE_BASE, AUTOTILE_COUNT, AUTOTILE_COLUMNS, images.autotiles),
            set('shadows', 1 + TILE_ID_MAX, SHADOW_COUNT, SHADOW_COUNT, images.shadows),
            set('regions', 1 + TILE_ID_MAX + SHADOW_COUNT, REGION_COUNT, REGION_COLUMNS, images.regions)
        ];
    }

    const flipKey = (x, y, z) => `${x},${y},${z}`;

    /**
     * A Reactor map as a Tiled map.
     *   map       the map file's object (width, height, data, events, rrTileFlips)
     *   options   { tileSize, images: { tiles, autotiles, shadows, regions }, mapId, name }
     * `images` are the atlas file names as the .tmj should refer to them (beside it).
     */
    function toTiled(map, options = {}) {
        const width = Number(map && map.width) || 0, height = Number(map && map.height) || 0;
        const data = map && Array.isArray(map.data) ? map.data : [];
        const tileSize = Number(options.tileSize) || 48;
        const plane = width * height;
        if (!(width > 0) || !(height > 0) || data.length < plane * 6) {
            throw new Error('The map has no tile data to write.');
        }
        const images = Object.assign({
            tiles: 'reactor-tiles.png', autotiles: 'reactor-autotiles.png',
            shadows: 'reactor-shadows.png', regions: 'reactor-regions.png'
        }, options.images || {});
        const flips = map.rrTileFlips && typeof map.rrTileFlips === 'object' ? map.rrTileFlips : null;
        const sets = tilesets(tileSize, images);
        const shadowFirst = sets[2].firstgid, regionFirst = sets[3].firstgid;

        let nextLayerId = 1;
        const tileLayer = (name, cells, extra = {}) => Object.assign({
            id: nextLayerId++, name, type: 'tilelayer', x: 0, y: 0, width, height, opacity: 1, visible: true, data: cells
        }, extra);

        const layers = [];
        for (let z = 0; z < 4; z++) {
            const cells = new Array(plane);
            for (let i = 0; i < plane; i++) {
                const id = Number(data[z * plane + i]) || 0;
                if (id <= 0 || id >= TILE_ID_MAX) { cells[i] = 0; continue; }
                let gid = id + 1;
                const bits = flips ? (Number(flips[flipKey(i % width, (i - i % width) / width, z)]) || 0) & 7 : 0;
                if (bits && id < AUTOTILE_BASE) {
                    if (bits & 1) gid += GID_FLIP_H;
                    if (bits & 2) gid += GID_FLIP_V;
                    if (bits & 4) gid += GID_FLIP_D;
                }
                cells[i] = gid;
            }
            layers.push(tileLayer(TILE_LAYERS[z], cells));
        }
        const shadows = new Array(plane), regions = new Array(plane);
        for (let i = 0; i < plane; i++) {
            const shadow = (Number(data[4 * plane + i]) || 0) & 15, region = (Number(data[5 * plane + i]) || 0) & 255;
            shadows[i] = shadow ? shadowFirst + shadow : 0;
            regions[i] = region ? regionFirst + region : 0;
        }
        layers.push(tileLayer(SHADOW_LAYER, shadows));
        layers.push(tileLayer(REGION_LAYER, regions, { opacity: 0.6 }));

        // Events, to see where they stand while the tiles are moved about. They are not read back.
        let nextObjectId = 1;
        const objects = [];
        for (const event of Array.isArray(map.events) ? map.events : []) {
            if (!event) continue;
            objects.push({
                id: nextObjectId++, name: String(event.name || ''), type: 'reactor-event',
                x: (Number(event.x) || 0) * tileSize, y: (Number(event.y) || 0) * tileSize,
                width: tileSize, height: tileSize, rotation: 0, visible: true,
                properties: [{ name: 'eventId', type: 'int', value: Number(event.id) || 0 }]
            });
        }
        layers.push({
            id: nextLayerId++, name: EVENT_LAYER, type: 'objectgroup', x: 0, y: 0, opacity: 1, visible: true,
            draworder: 'topdown', locked: true, objects
        });

        const properties = [{ name: 'reactorTiled', type: 'int', value: FORMAT }];
        if (options.mapId != null) properties.push({ name: 'reactorMapId', type: 'int', value: Number(options.mapId) || 0 });
        if (options.name) properties.push({ name: 'reactorMapName', type: 'string', value: String(options.name) });
        if (map.tilesetId != null) properties.push({ name: 'reactorTilesetId', type: 'int', value: Number(map.tilesetId) || 0 });

        return {
            type: 'map', version: '1.10', tiledversion: '1.11.0',
            orientation: 'orthogonal', renderorder: 'right-down', infinite: false,
            width, height, tilewidth: tileSize, tileheight: tileSize,
            compressionlevel: -1, nextlayerid: nextLayerId, nextobjectid: nextObjectId,
            properties, tilesets: sets, layers
        };
    }

    /** The role a tileset was written with: its property, or its name when Tiled's user removed the property. */
    function tilesetRole(set) {
        const property = Array.isArray(set.properties) ? set.properties.find(p => p && p.name === 'reactorRole') : null;
        const named = /^reactor-(tiles|autotiles|shadows|regions)$/.exec(String(set.name || ''));
        const role = property ? String(property.value) : (named ? named[1] : null);
        return ['tiles', 'autotiles', 'shadows', 'regions'].includes(role) ? role : null;
    }

    /** A layer's cells as plain numbers. Tiled writes an array, or base64 of little-endian 32-bit numbers. */
    function layerCells(layer, expected, inflate) {
        let cells = layer.data;
        if (typeof cells === 'string') {
            const compression = layer.compression || '';
            let bytes = decodeBase64(cells);
            if (compression) {
                if (!inflate) throw new Error(`Layer "${layer.name}" is compressed (${compression}). In Tiled, set Map > Map Properties > Tile Layer Format to CSV.`);
                bytes = inflate(bytes, compression);
            }
            const out = new Array(bytes.length >> 2);
            for (let i = 0; i < out.length; i++) {
                const o = i * 4;
                out[i] = bytes[o] + bytes[o + 1] * 0x100 + bytes[o + 2] * 0x10000 + bytes[o + 3] * 0x1000000;
            }
            cells = out;
        }
        if (!Array.isArray(cells) || cells.length !== expected) {
            throw new Error(`Layer "${layer.name}" does not hold one tile per cell.`);
        }
        return cells;
    }

    function decodeBase64(text) {
        if (typeof Buffer !== 'undefined') return Buffer.from(text, 'base64');
        const binary = atob(text), bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    }

    /** Every tile layer in the map, group layers opened, in drawing order. */
    function flatLayers(layers, out = []) {
        for (const layer of Array.isArray(layers) ? layers : []) {
            if (!layer) continue;
            if (layer.type === 'group') flatLayers(layer.layers, out);
            else out.push(layer);
        }
        return out;
    }

    /**
     * A Tiled map as Reactor tile data.
     *   json      the parsed .tmj
     *   options   { tileSize, inflate(bytes, compression) }
     * Returns { width, height, data, flips, warnings, counts }. `flips` is null when no cell is turned.
     * Throws when the file is not a map this can read at all; smaller losses are listed in `warnings`
     * as { code, ...details } for the caller to word.
     */
    function fromTiled(json, options = {}) {
        if (!json || typeof json !== 'object' || !Array.isArray(json.layers)) throw new Error('This is not a Tiled JSON map (.tmj).');
        if (json.orientation && json.orientation !== 'orthogonal') throw new Error(`Only orthogonal maps can be read; this one is ${json.orientation}.`);
        if (json.infinite) throw new Error('Infinite maps cannot be read. In Tiled, untick Map > Map Properties > Infinite.');
        const width = Number(json.width) || 0, height = Number(json.height) || 0;
        if (!(width > 0) || !(height > 0)) throw new Error('The map has no size.');
        const tileSize = Number(options.tileSize) || 0;
        if (tileSize && (Number(json.tilewidth) !== tileSize || Number(json.tileheight) !== tileSize)) {
            throw new Error(`The map's tiles are ${json.tilewidth} x ${json.tileheight}; this project's are ${tileSize} x ${tileSize}.`);
        }

        const sets = (Array.isArray(json.tilesets) ? json.tilesets : [])
            .filter(set => set && Number(set.firstgid) > 0)
            .map(set => ({ firstgid: Number(set.firstgid), role: tilesetRole(set), count: Number(set.tilecount) || 0, external: !!set.source && !set.name }))
            .sort((a, b) => a.firstgid - b.firstgid);
        if (!sets.some(set => set.role)) {
            throw new Error('None of the map\'s tilesets is one Reactor wrote. Only maps exported from Reactor can be read back.');
        }
        const setOf = gid => {
            let found = null;
            for (const set of sets) { if (set.firstgid <= gid) found = set; else break; }
            return found;
        };

        const plane = width * height;
        const data = new Array(plane * 6).fill(0);
        const flips = {};
        const warnings = [];
        const counts = { foreignTiles: 0, misplacedTiles: 0, autotileFlips: 0, turnedCells: 0 };
        const seen = new Set();

        for (const layer of flatLayers(json.layers)) {
            if (layer.type !== 'tilelayer') {
                if (layer.type !== 'objectgroup' || layer.name !== EVENT_LAYER) warnings.push({ code: 'layer-ignored', name: String(layer.name || ''), type: String(layer.type || '') });
                continue;
            }
            const z = TILE_LAYERS.indexOf(layer.name);
            const plane6 = z >= 0 ? z : layer.name === SHADOW_LAYER ? 4 : layer.name === REGION_LAYER ? 5 : -1;
            if (plane6 < 0) { warnings.push({ code: 'layer-ignored', name: String(layer.name || ''), type: 'tilelayer' }); continue; }
            if (seen.has(plane6)) { warnings.push({ code: 'layer-duplicate', name: layer.name }); continue; }
            if (Number(layer.width || width) !== width || Number(layer.height || height) !== height || Number(layer.x) || Number(layer.y)) {
                throw new Error(`Layer "${layer.name}" is not the size of the map.`);
            }
            seen.add(plane6);
            const wanted = plane6 === 4 ? 'shadows' : plane6 === 5 ? 'regions' : null;
            const cells = layerCells(layer, plane, options.inflate);
            for (let i = 0; i < plane; i++) {
                const raw = Number(cells[i]) || 0;
                if (!raw) continue;
                const gid = raw % GID_ID_RANGE;
                const top = Math.floor(raw / GID_FLIP_D);
                const bits = ((top & 4) ? 1 : 0) | ((top & 2) ? 2 : 0) | ((top & 1) ? 4 : 0);
                const set = setOf(gid);
                if (!set || !set.role || gid - set.firstgid >= (set.count || Infinity)) { counts.foreignTiles++; continue; }
                const local = gid - set.firstgid;
                if (wanted) {
                    if (set.role !== wanted) { counts.misplacedTiles++; continue; }
                    data[plane6 * plane + i] = local;
                    continue;
                }
                if (set.role !== 'tiles' && set.role !== 'autotiles') { counts.misplacedTiles++; continue; }
                const id = set.role === 'tiles' ? local : local + AUTOTILE_BASE;
                if (id <= 0 || id >= TILE_ID_MAX) continue;
                data[plane6 * plane + i] = id;
                if (bits) {
                    if (set.role === 'autotiles') counts.autotileFlips++;
                    else { flips[flipKey(i % width, (i - i % width) / width, plane6)] = bits; counts.turnedCells++; }
                }
            }
        }
        // A layer the file no longer has is left empty: each is named, the shadows and regions too.
        const PLANES = [...TILE_LAYERS, SHADOW_LAYER, REGION_LAYER];
        for (let z = 0; z < PLANES.length; z++) if (!seen.has(z)) warnings.push({ code: 'layer-missing', name: PLANES[z] });
        if (counts.foreignTiles) warnings.push({ code: 'foreign-tiles', count: counts.foreignTiles });
        if (counts.misplacedTiles) warnings.push({ code: 'misplaced-tiles', count: counts.misplacedTiles });
        if (counts.autotileFlips) warnings.push({ code: 'autotile-flips', count: counts.autotileFlips });

        return { width, height, data, flips: counts.turnedCells ? flips : null, warnings, counts };
    }

    const api = {
        FORMAT, TILE_ATLAS_COUNT, TILE_ATLAS_COLUMNS, AUTOTILE_BASE, AUTOTILE_COUNT, AUTOTILE_COLUMNS,
        SHADOW_COUNT, REGION_COUNT, REGION_COLUMNS, TILE_LAYERS, SHADOW_LAYER, REGION_LAYER, EVENT_LAYER,
        GID_FLIP_H, GID_FLIP_V, GID_FLIP_D,
        tilesets, toTiled, fromTiled
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.RRTiledMap = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
