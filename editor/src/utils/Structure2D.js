/**
 * Structure2D - a 2D structure (docs/DESIGN-2D-STRUCTURES.md): its record's fields, the passability each cell
 * ends with, and its placement on a 2D map. Pure: no DOM, no files; the workshop (Structure2DWorkshop.js) builds and
 * bakes, the Database page (DatabaseStructure2DPage.js) shows it, and these rules hold for both and for the tests.
 *
 *   plan.dimension  "2d"
 *   plan.size       [width, height] in tiles
 *   plan.layers     bottom first: { kind: "tiles", name, tilesetId, tiles, hidden } (tiles: width × height × 6, as a
 *                   map's data) or { kind: "picture", name, picture, at: [px, py], opacity, hidden } (img/pictures)
 *   plan.passage    { "x,y": "X" | "O" | "*" }: blocked, open, or open with the cell's art over the characters
 *   plan.surfaces   media surfaces on the plot, as a 2D map holds them
 *   plan.baked      what the last save drew: { below, over, cells: { "x,y": 1 | 2 } } (picture names in
 *                   img/parallaxes, without extension; 1 open, 2 blocked), and `flags: { "x,y": bits }` where a
 *                   tile is a ladder, bush, counter or damage floor (tileFlags)
 */
(function(root) {
    'use strict';

    const DIMENSION = '2d';
    const MARKS = ['X', 'O', '*'];
    /**
     * A cell blocked on some sides only: 'd' and RPG Maker's direction bits, the sides that cannot be crossed
     * (1 down, 2 left, 4 right, 8 up), 'd1' to 'd14'. None is 'O', all four 'X'. Placed, a cell's passability is
     * 1 open, 2 blocked, or 16 + those bits (the runtime's Game_Map.rrPassageAt).
     */
    const EDGE = /^d([1-9]|1[0-4])$/;
    const isMark = mark => MARKS.includes(mark) || EDGE.test(String(mark));
    /** The sides a mark blocks (0 to 15); null for no mark. */
    function markBits(mark) {
        if (mark === 'X') return 15;
        if (mark === 'O' || mark === '*') return 0;
        const m = EDGE.exec(String(mark || ''));
        return m ? Number(m[1]) : null;
    }
    /** The mark for these blocked sides. */
    function edgeMark(bits) {
        const value = Number(bits) & 15;
        return value === 0 ? 'O' : value === 15 ? 'X' : 'd' + value;
    }
    /** A placed cell's value for a mark or a tile's flags (1 open, 2 blocked, 16 + sides). */
    const cellValue = bits => bits === 0 ? 1 : bits === 15 ? 2 : 16 + bits;
    const isCellValue = value => value === 1 || value === 2 || (value > 16 && value < 31);
    // What a tile is besides passable: ladder, bush, counter, damage floor (RPG Maker's flag bits).
    const TILE_FLAGS = 0x20 | 0x40 | 0x80 | 0x100;
    // Baked at 48 px a tile into two pictures: 64 tiles is 3072 px a side (about 38 MB a picture while it is drawn).
    const SIZE_MIN = 1, SIZE_MAX = 64;
    const PICTURE_FOLDER = 'structures';
    const LAYER_KINDS = ['tiles', 'picture'];

    const int = (value, fallback, min, max) => {
        const n = Math.floor(Number(value));
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const key = (x, y) => `${x},${y}`;
    const cellOf = text => { const m = /^(\d+),(\d+)$/.exec(String(text)); return m ? [Number(m[1]), Number(m[2])] : null; };

    function is2D(plan) { return !!plan && plan.dimension === DIMENSION; }

    /** A tile layer of the plot's size, everything empty. */
    function emptyTiles(width, height) { return new Array(width * height * 6).fill(0); }

    /** A layer as the editor can use it; null for one that is not a layer. */
    function normalizeLayer(raw, width, height, index) {
        if (!plain(raw) || !LAYER_KINDS.includes(raw.kind)) return null;
        const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 48) : `Layer ${index + 1}`;
        const out = { kind: raw.kind, name };
        if (raw.hidden === true) out.hidden = true;
        if (raw.kind === 'tiles') {
            out.tilesetId = int(raw.tilesetId, 1, 1, 9999);
            const length = width * height * 6, given = Array.isArray(raw.tiles) ? raw.tiles : [];
            out.tiles = new Array(length);
            for (let i = 0; i < length; i++) out.tiles[i] = int(given[i], 0, 0, 0xffff);
        } else {
            out.picture = typeof raw.picture === 'string' ? raw.picture.replace(/\.(png|webp|jpe?g)$/i, '') : '';
            const at = Array.isArray(raw.at) ? raw.at : [];
            out.at = [int(at[0], 0, -100000, 100000), int(at[1], 0, -100000, 100000)];
            out.opacity = int(raw.opacity, 255, 0, 255);
        }
        return out;
    }

    /** A 2D plan's own fields made what the editor expects (in place); the plan's other fields are left alone. */
    function normalize(plan) {
        if (!plain(plan)) return plan;
        plan.dimension = DIMENSION;
        const size = Array.isArray(plan.size) ? plan.size : [];
        plan.size = [int(size[0], 12, SIZE_MIN, SIZE_MAX), int(size[1], 10, SIZE_MIN, SIZE_MAX)];
        const [W, H] = plan.size;
        plan.layers = (Array.isArray(plan.layers) ? plan.layers : []).map((layer, i) => normalizeLayer(layer, W, H, i)).filter(Boolean);
        const passage = {};
        for (const [cell, mark] of Object.entries(plain(plan.passage) ? plan.passage : {})) {
            const at = cellOf(cell);
            if (at && at[0] < W && at[1] < H && isMark(mark)) passage[key(at[0], at[1])] = mark;
        }
        plan.passage = passage;
        plan.surfaces = (Array.isArray(plan.surfaces) ? plan.surfaces : []).filter(plain).map(row => Object.assign({}, row));
        const baked = plain(plan.baked) ? plan.baked : null;
        if (baked) {
            const cells = {};
            for (const [cell, value] of Object.entries(plain(baked.cells) ? baked.cells : {})) {
                const at = cellOf(cell);
                if (at && isCellValue(value)) cells[key(at[0], at[1])] = value;
            }
            const name = value => (typeof value === 'string' && /^[\w .()-]+(\/[\w .()-]+)*$/.test(value) && !value.includes('..') ? value : '');
            plan.baked = { below: name(baked.below), over: name(baked.over), cells };
            // A bake from before the flags were kept has none: left out, so it can be told from one with none to keep.
            if (plain(baked.flags)) {
                const flags = {};
                for (const [cell, value] of Object.entries(baked.flags)) {
                    const at = cellOf(cell), bits = Number(value) & TILE_FLAGS;
                    if (at && bits) flags[key(at[0], at[1])] = bits;
                }
                plan.baked.flags = flags;
            }
        } else delete plan.baked;
        return plan;
    }

    /** The file's 2D fields (`fields` is what DatabaseStructureEditor.trimPlan writes). */
    function trim(plan, fields) {
        fields.dimension = DIMENSION;
        fields.layers = plan.layers.map(layer => {
            const out = { kind: layer.kind, name: layer.name };
            if (layer.hidden) out.hidden = true;
            if (layer.kind === 'tiles') { out.tilesetId = layer.tilesetId; out.tiles = layer.tiles.slice(); }
            else { out.picture = layer.picture; out.at = layer.at.slice(); if (layer.opacity !== 255) out.opacity = layer.opacity; }
            return out;
        });
        if (Object.keys(plan.passage).length) fields.passage = Object.assign({}, plan.passage);
        if (plan.surfaces.length) fields.surfaces = plan.surfaces.map(row => Object.assign({}, row));
        if (plan.baked) fields.baked = { below: plan.baked.below, over: plan.baked.over, cells: Object.assign({}, plan.baked.cells) };
        if (plan.baked && plan.baked.flags) fields.baked.flags = Object.assign({}, plan.baked.flags);
        return fields;
    }

    /** A new 2D plan: one tile layer of the tileset given, nothing on it. */
    function newPlan(name, width, height, tilesetId) {
        const W = int(width, 12, SIZE_MIN, SIZE_MAX), H = int(height, 10, SIZE_MIN, SIZE_MAX);
        return normalize({ name, size: [W, H], layers: [{ kind: 'tiles', name: 'Tiles', tilesetId: int(tilesetId, 1, 1, 9999), tiles: emptyTiles(W, H) }] });
    }

    /** The plot made `width` × `height`: tiles kept from the top-left corner, marks outside it dropped. */
    function resize(plan, width, height) {
        const W = int(width, plan.size[0], SIZE_MIN, SIZE_MAX), H = int(height, plan.size[1], SIZE_MIN, SIZE_MAX);
        const [oldW, oldH] = plan.size;
        if (W === oldW && H === oldH) return false;
        for (const layer of plan.layers) {
            if (layer.kind !== 'tiles') continue;
            const next = emptyTiles(W, H);
            for (let z = 0; z < 6; z++) for (let y = 0; y < Math.min(H, oldH); y++) for (let x = 0; x < Math.min(W, oldW); x++) {
                next[z * W * H + y * W + x] = layer.tiles[z * oldW * oldH + y * oldW + x];
            }
            layer.tiles = next;
        }
        for (const cell of Object.keys(plan.passage)) { const at = cellOf(cell); if (!at || at[0] >= W || at[1] >= H) delete plan.passage[cell]; }
        plan.size = [W, H];
        return true;
    }

    /**
     * How one cell of a tile layer stands, by its own tileset's flags: 1 open, 2 blocked, 0 nothing to say (no tile,
     * or only ☆ tiles). As Game_Map.checkPassage reads them: top tile first, a ☆ tile says nothing, the first other
     * tile decides; a tile that blocks every direction blocks, one that lets any through is open.
     */
    function tileCell(layer, W, H, x, y, flags) {
        for (let z = 3; z >= 0; z--) {
            const tileId = layer.tiles[z * W * H + y * W + x];
            if (!tileId) continue;
            const flag = (flags && flags[tileId]) || 0;
            if (flag & 0x10) continue;
            // A tile blocked on some sides keeps them (it counted as open).
            return cellValue(flag & 0x0f);
        }
        return 0;
    }

    /** Whether a cell of a tile layer has anything drawn on it (any of the four tile layers, or a shadow). */
    function tileDrawn(layer, W, H, x, y) {
        for (let z = 0; z < 5; z++) if (layer.tiles[z * W * H + y * W + x]) return true;
        return false;
    }

    /**
     * Every cell's passability as a placement copies it ({ "x,y": 1 | 2 | 16 + sides }): its mark (X blocked; O and *
     * open; dN blocked on the sides N names), else
     * its tiles (the top tile layer with a tile that decides), else nothing (the map's own stays). `flagsOf(tilesetId)`
     * gives a tileset's flags. A hidden layer counts: hidden is for painting, not for the game.
     */
    function cells(plan, flagsOf) {
        const [W, H] = plan.size, out = {};
        const tileLayers = plan.layers.filter(layer => layer.kind === 'tiles').reverse();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const mark = plan.passage[key(x, y)];
            if (mark) { out[key(x, y)] = cellValue(markBits(mark) || 0); continue; }
            for (const layer of tileLayers) {
                const value = tileCell(layer, W, H, x, y, flagsOf ? flagsOf(layer.tilesetId) : null);
                if (value) { out[key(x, y)] = value; break; }
            }
        }
        return out;
    }

    /**
     * What each cell's tiles are besides passable ({ "x,y": bits }, cells with none left out): ladder 0x20, bush 0x40,
     * counter 0x80, damage floor 0x100, as Game_Map.checkLayeredTilesFlags reads them from a map's own tiles: any
     * tile of the cell, on any tile layer, by its own tileset's flags. A mark changes who may walk there, not this.
     */
    function tileFlags(plan, flagsOf) {
        const [W, H] = plan.size, out = {};
        for (const layer of plan.layers) {
            if (layer.kind !== 'tiles') continue;
            const flags = flagsOf ? flagsOf(layer.tilesetId) : null;
            if (!flags) continue;
            for (let z = 0; z < 4; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                const tileId = layer.tiles[z * W * H + y * W + x];
                const bits = tileId ? (Number(flags[tileId]) || 0) & TILE_FLAGS : 0;
                if (bits) out[key(x, y)] = (out[key(x, y)] || 0) | bits;
            }
        }
        return out;
    }

    /** The picture names a bake writes, for the structure's file name and a hash of what each shows. */
    function pictureNames(file, belowHash, overHash) {
        const stem = String(file || 'Structure').replace(/\.json$/i, '').replace(/[^\w .()-]+/g, '-').slice(0, 40) || 'Structure';
        return { below: belowHash ? `${PICTURE_FOLDER}/${stem}-${belowHash}-below` : '', over: overHash ? `${PICTURE_FOLDER}/${stem}-${overHash}-over` : '' };
    }

    /**
     * A 2D structure placed on a map is an object of the map's own: `mapData.rrStructures2D = [{ id, file, at: [x, y] }]`
     * (`file`: the structure's file under 3d/Structures; `at`: its top-left tile). What the game reads is made from
     * that list and the structures as they are now (`apply`): so a structure changed in the Database (its art, its
     * passability) is changed on every map it stands on, the next time the editor applies them.
     */
    function add(mapData, file, x, y) {
        const list = Array.isArray(mapData.rrStructures2D) ? mapData.rrStructures2D : (mapData.rrStructures2D = []);
        const id = list.reduce((most, row) => Math.max(most, Number(row && row.id) || 0), 0) + 1;
        const row = { id, file: String(file || ''), at: [Math.floor(Number(x)) || 0, Math.floor(Number(y)) || 0] };
        list.push(row);
        return row;
    }

    /** The placed structure with this id taken off the map's list; answers whether there was one. */
    function remove(mapData, id) {
        const list = Array.isArray(mapData.rrStructures2D) ? mapData.rrStructures2D : [];
        const at = list.findIndex(row => row && row.id === id);
        if (at < 0) return false;
        list.splice(at, 1);
        if (!list.length) delete mapData.rrStructures2D;
        return true;
    }

    /**
     * The placed structures of these files taken off the map's list: a structure deleted in the Database stands
     * nowhere. Answers how many went; `apply` then takes what they put on the map.
     */
    function forget(mapData, files) {
        const list = mapData && Array.isArray(mapData.rrStructures2D) ? mapData.rrStructures2D : [];
        const gone = new Set();
        for (const file of files || []) { gone.add(String(file)); gone.add(String(file).replace(/\.json$/i, '')); }
        const kept = list.filter(row => !(row && gone.has(String(row.file))));
        if (kept.length === list.length) return 0;
        if (kept.length) mapData.rrStructures2D = kept; else delete mapData.rrStructures2D;
        return list.length - kept.length;
    }

    /** The placed structure whose footprint covers tile x, y (the last placed, on top), given each one's plan. */
    function at(mapData, x, y, planOf) {
        const list = Array.isArray(mapData.rrStructures2D) ? mapData.rrStructures2D : [];
        for (let i = list.length - 1; i >= 0; i--) {
            const row = list[i], plan = row && planOf(row.file);
            if (!plan || !is2D(plan)) continue;
            if (x >= row.at[0] && y >= row.at[1] && x < row.at[0] + plan.size[0] && y < row.at[1] + plan.size[1]) return row;
        }
        return null;
    }

    /**
     * What the game reads, made again from the map's placed structures (in place on `mapData`): each one's two
     * pictures as image layers lying on the map at its tile (tagged `structure2d: id`), its cells in rrPassage, its
     * ladders, bushes, counters and damage floors in rrTileFlags (keyed the same; `flagsOf(tilesetId)`, when given,
     * works them out for a structure baked before they were kept), its media
     * surfaces moved there (tagged the same). What an earlier apply made is replaced; everything else on the map (its
     * own image layers and surfaces) is left as it is. A structure that is gone, or not saved with pictures yet, adds
     * nothing. Answers whether anything the game reads changed.
     */
    function apply(mapData, planOf, flagsOf) {
        if (!mapData) return false;
        const read = () => JSON.stringify([mapData.rrImageLayers || null, mapData.rrPassage || null, (mapData.reactor3d && mapData.reactor3d.mediaSurfaces) || null, mapData.rrTileFlags || null]);
        const before = read();
        const list = (Array.isArray(mapData.rrStructures2D) ? mapData.rrStructures2D : []).filter(row => row && row.file && Array.isArray(row.at));
        const own = row => !(row && row.structure2d);
        const layers = (Array.isArray(mapData.rrImageLayers) ? mapData.rrImageLayers : []).filter(own);
        const sidecar = mapData.reactor3d;
        const every = sidecar && Array.isArray(sidecar.mediaSurfaces) ? sidecar.mediaSurfaces : [];
        const surfaces = every.filter(own);
        const passage = {}, tileBits = {};
        const W = Number(mapData.width) || 0, H = Number(mapData.height) || 0;
        // A structure's surface keeps the number an earlier apply gave it (a command that names it still finds it),
        // by the placed structure and its place among that structure's surfaces. A number is free when neither the
        // map's own surfaces nor an event's media-surface command uses it; a new one is above them all.
        const used = new Set(surfaces.map(row => Number(row && row.id) || 0));
        for (const event of Array.isArray(mapData.events) ? mapData.events : []) for (const page of (event && event.pages) || []) for (const command of (page && page.list) || []) {
            if (!command || command.code !== 357 || !Array.isArray(command.parameters) || command.parameters[0] !== 'RPGReactor') continue;
            const id = Number(command.parameters[3] && command.parameters[3].id);
            if (id > 0) used.add(id);
        }
        const given = new Map();
        for (const row of every) {
            if (!row || !row.structure2d) continue;
            if (!given.has(row.structure2d)) given.set(row.structure2d, []);
            given.get(row.structure2d).push(Number(row.id) || 0);
        }
        let nextSurface = Math.max(0, ...used, ...every.map(row => Number(row && row.id) || 0)) + 1;
        const surfaceId = (placed, index) => {
            const kept = (given.get(placed) || [])[index];
            const id = kept > 0 && !used.has(kept) ? kept : nextSurface++;
            used.add(id);
            return id;
        };
        const below = [], over = [];
        for (const row of list) {
            const plan = planOf(row.file);
            if (!plan || !is2D(plan) || !plan.baked) continue;
            const [X, Y] = row.at;
            if (plan.baked.below) below.push({ name: plan.baked.below, layer: 'ground', fit: 'place', at: [X, Y], structure2d: row.id });
            if (plan.baked.over) over.push({ name: plan.baked.over, layer: 'over', fit: 'place', at: [X, Y], structure2d: row.id });
            for (const [cell, value] of Object.entries(plan.baked.cells || {})) {
                const c = cellOf(cell);
                if (!c) continue;
                const mx = c[0] + X, my = c[1] + Y;
                if (mx >= 0 && my >= 0 && mx < W && my < H) passage[key(mx, my)] = value;
            }
            // Where structures overlap, a cell is what either makes it: the game asks whether any tile there is one.
            for (const [cell, value] of Object.entries(plan.baked.flags || (flagsOf ? tileFlags(plan, flagsOf) : {}))) {
                const c = cellOf(cell), bits = Number(value) & TILE_FLAGS;
                if (!c || !bits) continue;
                const mx = c[0] + X, my = c[1] + Y;
                if (mx >= 0 && my >= 0 && mx < W && my < H) tileBits[key(mx, my)] = (tileBits[key(mx, my)] || 0) | bits;
            }
            for (const [index, surface] of (plan.surfaces || []).entries()) {
                const copy = JSON.parse(JSON.stringify(surface));
                copy.id = surfaceId(row.id, index);
                // A map surface's x and y are tiles (MediaSurfacePreviewManager._anchor2d): moved by the placement's
                // tile. They were moved by its pixels, 48 times too far, and a placed structure's video stood off the map.
                if (Number.isFinite(Number(copy.x))) copy.x = Number(copy.x) + X;
                if (Number.isFinite(Number(copy.y))) copy.y = Number(copy.y) + Y;
                copy.structure2d = row.id;
                surfaces.push(copy);
            }
        }
        // A later structure lies over an earlier one; the map's own layers keep their places, the structures' come after.
        const allLayers = layers.concat(below, over);
        if (allLayers.length) mapData.rrImageLayers = allLayers; else delete mapData.rrImageLayers;
        if (Object.keys(passage).length) mapData.rrPassage = passage; else delete mapData.rrPassage;
        if (Object.keys(tileBits).length) mapData.rrTileFlags = tileBits; else delete mapData.rrTileFlags;
        if (surfaces.length) { (mapData.reactor3d || (mapData.reactor3d = { version: 1 })).mediaSurfaces = surfaces; }
        else if (sidecar && sidecar.mediaSurfaces) delete sidecar.mediaSurfaces;
        return read() !== before;
    }

    const api = { TILE_FLAGS, tileFlags, EDGE, markBits, edgeMark, cellValue, DIMENSION, MARKS, SIZE_MIN, SIZE_MAX, PICTURE_FOLDER, is2D, emptyTiles, normalize, trim, newPlan, resize, tileCell, tileDrawn, cells, pictureNames, add, remove, forget, at, apply, key, cellOf };
    root.RRStructure2D = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
