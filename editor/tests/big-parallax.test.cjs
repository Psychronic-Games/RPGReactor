// A picture bigger than one texture (itch.io, 2026-12-10: a 6500 x 17000 parallax for a map of 135 x 354 tiles
// showed black in the editor, "Show in the Editor" on). Such a picture is cut into squares that fit and the squares
// in view are drawn, cropped and repeated as the picture repeats: `Bitmap.bigTileCells` in the runtime (a
// TilingSprite's view, or a Sprite's frame) and `RRBigPicture.cells` in the editor. Every pixel of the view must show
// the picture's pixel a tiling sprite (or a sprite's frame) would, from exactly one square.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');

/** The text of a function from `start` to its closing brace. */
function cut(source, start) {
    const at = source.indexOf(start);
    assert.ok(at >= 0, `missing: ${start}`);
    let depth = 0;
    for (let i = source.indexOf('{', at); i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(at, i + 1);
    }
    throw new Error(`unclosed: ${start}`);
}

const runtimeText = cut(fs.readFileSync(path.join(root, 'runtime/reactor_core.js'), 'utf8'),
    'Bitmap.bigTileCells = function');
const runtimeCells = new Function('const Bitmap = {};\n' + runtimeText + ';\nreturn Bitmap.bigTileCells;')();
const editorCells = require(path.join(root, 'editor/src/utils/BigPicture.js')).cells;

function squares(width, height, side) {
    const list = [];
    for (let y = 0; y < height; y += side) {
        for (let x = 0; x < width; x += side) {
            list.push({ x, y, w: Math.min(side, width - x), h: Math.min(side, height - y) });
        }
    }
    return list;
}

/** Every view pixel on a grid (and the view's last row and column) lies in one cell and shows the tiled picture's pixel. */
function check(cells, count, list, width, height, viewWidth, viewHeight, ox, oy, label) {
    const xs = new Set([0, viewWidth - 1]);
    const ys = new Set([0, viewHeight - 1]);
    for (let x = 0; x < viewWidth; x += 7) xs.add(x);
    for (let y = 0; y < viewHeight; y += 7) ys.add(y);
    for (let n = 0; n < count; n++) {
        const cell = cells[n];
        assert.ok(cell.w > 0 && cell.h > 0, `${label}: an empty cell`);
        assert.ok(cell.x >= 0 && cell.y >= 0 && cell.x + cell.w <= viewWidth && cell.y + cell.h <= viewHeight,
            `${label}: a cell past the view`);
        const tile = list[cell.tile];
        assert.ok(cell.fx >= 0 && cell.fy >= 0 && cell.fx + cell.w <= tile.w && cell.fy + cell.h <= tile.h,
            `${label}: a cell past its square`);
        // Its edges, so cells that only touch the grid between its lines are checked too.
        xs.add(cell.x); xs.add(cell.x + cell.w - 1);
        ys.add(cell.y); ys.add(cell.y + cell.h - 1);
    }
    for (const vx of xs) {
        for (const vy of ys) {
            const wantX = (((vx + ox) % width) + width) % width;
            const wantY = (((vy + oy) % height) + height) % height;
            let found = 0;
            for (let n = 0; n < count; n++) {
                const cell = cells[n];
                if (vx < cell.x || vy < cell.y || vx >= cell.x + cell.w || vy >= cell.y + cell.h) continue;
                found++;
                const tile = list[cell.tile];
                assert.equal(tile.x + cell.fx + vx - cell.x, wantX, `${label}: x at view ${vx},${vy}`);
                assert.equal(tile.y + cell.fy + vy - cell.y, wantY, `${label}: y at view ${vx},${vy}`);
            }
            assert.equal(found, 1, `${label}: view pixel ${vx},${vy} drawn ${found} times`);
        }
    }
}

test('the reported picture: a whole map of 135 x 354 tiles from one 6500 x 17000 parallax', () => {
    const list = squares(6500, 17000, 4032);
    assert.equal(list.length, 2 * 5);
    for (const cells of [runtimeCells, editorCells]) {
        // The editor's view is the map; the game's is the screen, anywhere on it, scrolled and wrapped.
        for (const [vw, vh, ox, oy] of [[6480, 16992, 0, 0], [816, 624, 0, 0], [816, 624, 3900, 16700],
            [1280, 720, -50, -30], [1920, 1080, 6000, 8000]]) {
            const out = [];
            const count = cells(list, 6500, 17000, vw, vh, ox, oy, out);
            check(out, count, list, 6500, 17000, vw, vh, ox, oy, `${vw}x${vh} at ${ox},${oy}`);
        }
    }
});

test('runtime and editor agree, and both match the tiling, on pictures smaller and larger than the view', () => {
    let seed = 7;
    const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let round = 0; round < 60; round++) {
        const side = 16 + random(48);
        const width = 1 + random(200);
        const height = 1 + random(200);
        const list = squares(width, height, side);
        const vw = 1 + random(300);
        const vh = 1 + random(300);
        const ox = random(1000) - 500;
        const oy = random(1000) - 500;
        const a = [], b = [];
        const count = runtimeCells(list, width, height, vw, vh, ox, oy, a);
        assert.equal(editorCells(list, width, height, vw, vh, ox, oy, b), count);
        assert.deepEqual(b.slice(0, count), a.slice(0, count));
        check(a, count, list, width, height, vw, vh, ox, oy, `round ${round}`);
    }
});

test('the cells are reused: a second layout writes over the first', () => {
    const list = squares(100, 100, 40);
    const out = [];
    const first = runtimeCells(list, 100, 100, 250, 250, 0, 0, out);
    const objects = out.slice();
    const second = runtimeCells(list, 100, 100, 50, 50, 10, 10, out);
    assert.ok(second < first);
    assert.equal(out[0], objects[0]);
    check(out, second, list, 100, 100, 50, 50, 10, 10, 'second');
});

test("a sprite's frame inside a big picture: the squares it covers, nothing repeated", () => {
    const list = squares(6500, 17000, 4032);
    // An image layer's row strip (one 48 px row the picture's width), a placed part, and the whole picture.
    for (const [fx, fy, fw, fh] of [[0, 16128 - 48, 6500, 48], [0, 16128, 6500, 48], [3000, 8000, 2000, 1000], [0, 0, 6500, 17000]]) {
        const out = [];
        const count = runtimeCells(list, 6500, 17000, fw, fh, fx, fy, out);
        check(out, count, list, 6500, 17000, fw, fh, fx, fy, `frame ${fx},${fy} ${fw}x${fh}`);
        const area = out.slice(0, count).reduce((sum, cell) => sum + cell.w * cell.h, 0);
        assert.equal(area, fw * fh, 'the frame is covered once');
    }
    // A row on a 48 px tile lies in one row of squares: two squares across, never four.
    const out = [];
    for (let row = 0; row < 354; row++) assert.equal(runtimeCells(list, 6500, 17000, 6500, 48, 0, row * 48, out), 2);
});

test("the game's squares are a whole number of every usual tile size, so a row strip never straddles two rows of squares", () => {
    const source = fs.readFileSync(path.join(root, 'runtime/reactor_core.js'), 'utf8');
    const side = Number((source.match(/^Bitmap\.BIG_TILE = (\d+);/m) || [])[1]);
    assert.ok(side >= 512 && side <= 2048, `BIG_TILE ${side}: small enough to send to the card in one short step`);
    for (const tile of [16, 24, 32, 48, 64]) assert.equal(side % tile, 0, `${side} is a whole number of ${tile} px tiles`);
    const list = squares(6500, 17000, side), out = [];
    for (let row = 0; row < 354; row++) assert.equal(runtimeCells(list, 6500, 17000, 6500, 48, 0, row * 48, out), Math.ceil(6500 / side));
});

test('the O(visible) uniform-grid fast path covers the exact same pixels as the linear scan in runtime and editor', () => {
    let seed = 19;
    const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let round = 0; round < 60; round++) {
        const side = 16 + random(48);
        const width = 40 + random(260);
        const height = 40 + random(260);
        const grid = squares(width, height, side);
        grid.side = side;
        grid.cols = Math.ceil(width / side);
        grid.rows = Math.ceil(height / side);
        const vw = 1 + random(width - 1);
        const vh = 1 + random(height - 1);
        const ox = random(1000) - 500;
        const oy = random(1000) - 500;
        const a = [], b = [];
        const ca = runtimeCells(grid, width, height, vw, vh, ox, oy, a);
        const cb = editorCells(grid, width, height, vw, vh, ox, oy, b);
        assert.equal(cb, ca);
        assert.deepEqual(b.slice(0, cb), a.slice(0, ca));
        check(a, ca, grid, width, height, vw, vh, ox, oy, `grid round ${round}`);
    }
});


test('the grid fast path (squares cut on a grid, a view smaller than the picture) places what the plain rule places', () => {
    const grid = (width, height, side) => {
        const list = squares(width, height, side);
        list.side = side;
        list.cols = Math.ceil(width / side);
        list.rows = Math.ceil(height / side);
        return list;
    };
    const key = (cells, count) => cells.slice(0, count).map(c => [c.tile, c.x, c.y, c.fx, c.fy, c.w, c.h].join()).sort();
    let seed = 11;
    const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (const [name, cells] of [['runtime', runtimeCells], ['editor', editorCells]]) {
        for (let round = 0; round < 400; round++) {
            const side = 8 + random(40);
            const width = side + random(300), height = side + random(300);
            const list = grid(width, height, side), plain = squares(width, height, side);
            // Views smaller than the picture, anywhere, wrapped past either edge or both.
            const vw = 1 + random(width - 1), vh = 1 + random(height - 1);
            const ox = random(3 * width) - width, oy = random(3 * height) - height;
            const fast = [], slow = [];
            const count = cells(list, width, height, vw, vh, ox, oy, fast);
            const expected = cells(plain, width, height, vw, vh, ox, oy, slow);
            assert.equal(count, expected, `${name} round ${round}: count`);
            assert.deepEqual(key(fast, count), key(slow, expected), `${name} round ${round}: cells`);
            check(fast, count, list, width, height, vw, vh, ox, oy, `${name} fast round ${round}`);
        }
        // The reported picture in 768 px squares, the game's screen across both edges of the picture.
        const list = grid(6500, 17000, 768), out = [];
        for (const [ox, oy] of [[6000, 16500], [0, 0], [5733, 100], [100, 16999]]) {
            const count = cells(list, 6500, 17000, 1920, 1080, ox, oy, out);
            check(out, count, list, 6500, 17000, 1920, 1080, ox, oy, `${name} 768 at ${ox},${oy}`);
        }
    }
});
