// RPG Reactor - Tile flips and quarter turns
//
// A map cell can show its tile mirrored or turned, so one drawing in a sheet
// serves for its eight orientations. The orientation is three bits, the same
// three Tiled uses and in the same order:
//
//   H (1)  mirrored left to right
//   V (2)  mirrored top to bottom
//   D (4)  transposed: mirrored about the top-left to bottom-right diagonal
//
// read as "transpose first, then mirror": T = V . H . D. 0 is the tile as drawn.
//
// The bits live beside the tile ids, never in them: `map.rrTileFlips` maps
// "x,y,z" to the bits of the tile on layer z (0 to 3) of that cell, and only
// cells that are flipped have an entry. Tile ids stay what every plugin and
// every passability check expects.
//
// Only ordinary tiles (B to E and A5) turn. An autotile's piece is chosen by
// its neighbours, so a turned one would stop joining.
//
// Pure, and shared by the editor and its tests:
//   const TT = require('./TileTransforms.js'); TT.rotateCW(TT.FLIP_H)

(function (root) {
    'use strict';

    const FLIP_H = 1, FLIP_V = 2, FLIP_D = 4;
    const TILE_ID_A5 = 1536, TILE_ID_A1 = 2048;

    const norm = bits => (Number(bits) || 0) & 7;

    /** Mirror what the cell shows now, left to right. */
    function flipH(bits) { return norm(bits) ^ FLIP_H; }
    /** Mirror what the cell shows now, top to bottom. */
    function flipV(bits) { return norm(bits) ^ FLIP_V; }
    /**
     * Turn what the cell shows now a quarter clockwise. A quarter turn is H . D, and passing a
     * transpose through the mirrors swaps them: (d, h, v) becomes (!d, !v, h).
     */
    function rotateCW(bits) {
        const b = norm(bits);
        const h = b & FLIP_H ? 1 : 0, v = b & FLIP_V ? 1 : 0, d = b & FLIP_D ? 1 : 0;
        return (d ? 0 : FLIP_D) | (v ? 0 : FLIP_H) | (h ? FLIP_V : 0);
    }
    function rotateCCW(bits) { return rotateCW(rotateCW(rotateCW(bits))); }

    /** `op` is 'flipH', 'flipV', 'rotateCW' or 'rotateCCW'. */
    function apply(bits, op) {
        switch (op) {
            case 'flipH': return flipH(bits);
            case 'flipV': return flipV(bits);
            case 'rotateCW': return rotateCW(bits);
            case 'rotateCCW': return rotateCCW(bits);
        }
        return norm(bits);
    }

    /** Whether a tile id can be shown turned: an ordinary tile, not an autotile and not empty. */
    function canTransform(tileId) {
        const id = Number(tileId) || 0;
        return id > 0 && id < TILE_ID_A1;
    }

    /**
     * Where a point of the shown cell comes from in the tile as drawn, both in 0..1. The inverse of
     * T = V . H . D is D . H . V: undo the vertical mirror, then the horizontal, then the transpose.
     */
    function sourcePoint(bits, x, y) {
        const b = norm(bits);
        if (b & FLIP_V) y = 1 - y;
        if (b & FLIP_H) x = 1 - x;
        return b & FLIP_D ? [y, x] : [x, y];
    }

    /**
     * The tile's own corners a quad shows at its top-left, top-right, bottom-right and bottom-left,
     * as eight numbers (x, y pairs in 0..1): the texture coordinates of a turned tile.
     */
    function sourceCorners(bits) {
        return [].concat(sourcePoint(bits, 0, 0), sourcePoint(bits, 1, 0), sourcePoint(bits, 1, 1), sourcePoint(bits, 0, 1));
    }

    /**
     * The same orientation as a sprite would be given it: mirrored left to right first (`mirror`),
     * then turned `quarters` quarter turns clockwise.
     */
    function asMirrorAndTurns(bits) {
        const b = norm(bits);
        for (let mirror = 0; mirror < 2; mirror++) {
            let state = mirror ? FLIP_H : 0;
            for (let quarters = 0; quarters < 4; quarters++) {
                if (state === b) return { mirror: mirror === 1, quarters };
                state = rotateCW(state);
            }
        }
        return { mirror: false, quarters: 0 };
    }

    /**
     * A tile's passage bits as the turned tile blocks: 1 down, 2 left, 4 right, 8 up (the low four
     * bits of a tileset flag). A wall on the tile's left is on the right once it is mirrored.
     */
    function passageBits(flag, bits) {
        const b = norm(bits);
        let down = flag & 1, left = flag & 2, right = flag & 4, up = flag & 8;
        if (b & FLIP_D) { [down, right] = [right, down]; [up, left] = [left, up]; }
        if (b & FLIP_H) [left, right] = [right, left];
        if (b & FLIP_V) [up, down] = [down, up];
        return (flag & ~15) | (down ? 1 : 0) | (left ? 2 : 0) | (right ? 4 : 0) | (up ? 8 : 0);
    }

    /**
     * Where cell (x, y) of a block w wide and h tall lands when the whole block is mirrored or
     * turned, and the block's new size: a stamp turns as one picture, not tile by tile in place.
     */
    function moveCell(op, x, y, w, h) {
        switch (op) {
            case 'flipH': return { x: w - 1 - x, y, w, h };
            case 'flipV': return { x, y: h - 1 - y, w, h };
            case 'rotateCW': return { x: h - 1 - y, y: x, w: h, h: w };
            case 'rotateCCW': return { x: y, y: w - 1 - x, w: h, h: w };
        }
        return { x, y, w, h };
    }

    /**
     * Where cell (x, y) of a block w wide and h tall stands once the block is shown in orientation
     * `bits`, and the block's size then: transposed first, then mirrored, as a single tile is.
     */
    function placeCell(bits, x, y, w, h) {
        const b = norm(bits);
        if (b & FLIP_D) { [x, y] = [y, x]; [w, h] = [h, w]; }
        if (b & FLIP_H) x = w - 1 - x;
        if (b & FLIP_V) y = h - 1 - y;
        return { x, y, w, h };
    }

    /**
     * A copied area ({ width, height, data: six planes, flips }) mirrored or turned as one picture:
     * every plane's cells move, each ordinary tile turns with them, and so does a shadow's quarter
     * pattern (bits 1, 2, 4, 8: top-left, top-right, bottom-left, bottom-right). Returns a new stamp.
     */
    function transformStamp(stamp, op) {
        const w = stamp.width, h = stamp.height, plane = w * h;
        const size = moveCell(op, 0, 0, w, h);
        const data = new Array(plane * 6).fill(0);
        let flips = null;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const to = moveCell(op, x, y, w, h), from = y * w + x, dest = to.y * size.w + to.x;
            for (let z = 0; z < 6; z++) {
                let value = Number(stamp.data[z * plane + from]) || 0;
                if (z === 4 && value) value = shadowBits(value, op);
                data[z * plane + dest] = value;
                if (z < 4 && canTransform(value)) {
                    const bits = apply(read(stamp.flips, x, y, z), op);
                    if (bits) flips = write(flips, to.x, to.y, z, bits);
                }
            }
        }
        return Object.assign({}, stamp, { width: size.w, height: size.h, data, flips });
    }

    /** A cell's quarter shadows after the cell is mirrored or turned. */
    function shadowBits(value, op) {
        // Quarters as a 2 x 2 block: index = y * 2 + x.
        let out = 0;
        for (let i = 0; i < 4; i++) {
            if (!(value & (1 << i))) continue;
            const to = moveCell(op, i % 2, i >> 1, 2, 2);
            out |= 1 << (to.y * 2 + to.x);
        }
        return (value & ~15) | out;
    }

    const key = (x, y, z) => `${x},${y},${z}`;

    /** The bits of layer z at (x, y) in a map's `rrTileFlips`, 0 when it has none. */
    function read(flips, x, y, z) {
        return flips ? norm(flips[key(x, y, z)]) : 0;
    }

    /** Set them; 0 removes the entry. Returns the table, made when it was missing and is now needed. */
    function write(flips, x, y, z, bits) {
        const b = norm(bits);
        if (!b) {
            if (flips) delete flips[key(x, y, z)];
            return flips;
        }
        const table = flips || {};
        table[key(x, y, z)] = b;
        return table;
    }

    /**
     * A map's flips after it is resized and shifted the way its tiles are (ProjectController.resizeMapData):
     * each cell moves by the offset, and one that leaves the map loses its entry. Null when none are left.
     */
    function resize(flips, newWidth, newHeight, offsetX = 0, offsetY = 0) {
        if (!flips) return null;
        const next = {};
        let any = false;
        for (const [k, value] of Object.entries(flips)) {
            const [x, y, z] = k.split(',').map(Number);
            const nx = x + offsetX, ny = y + offsetY, b = norm(value);
            if (!b || !(nx >= 0 && ny >= 0 && nx < newWidth && ny < newHeight) || !(z >= 0 && z < 4)) continue;
            next[key(nx, ny, z)] = b;
            any = true;
        }
        return any ? next : null;
    }

    /**
     * Drop the entries that no longer mean anything: a cell outside the map, an empty cell, an autotile.
     * `data` is the map's tile array. Returns null when nothing is left, so the map file carries no empty table.
     */
    function prune(flips, data, width, height) {
        if (!flips) return null;
        const next = {};
        let any = false;
        for (const [k, value] of Object.entries(flips)) {
            const [x, y, z] = k.split(',').map(Number);
            const b = norm(value);
            if (!b || !(x >= 0 && y >= 0 && x < width && y < height) || !(z >= 0 && z < 4)) continue;
            if (!canTransform(data[(z * height + y) * width + x])) continue;
            next[key(x, y, z)] = b;
            any = true;
        }
        return any ? next : null;
    }

    const api = {
        FLIP_H, FLIP_V, FLIP_D, TILE_ID_A5, TILE_ID_A1,
        flipH, flipV, rotateCW, rotateCCW, apply, canTransform,
        sourcePoint, sourceCorners, asMirrorAndTurns, passageBits, moveCell, placeCell, transformStamp, shadowBits,
        key, read, write, resize, prune
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.RRTileTransforms = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
