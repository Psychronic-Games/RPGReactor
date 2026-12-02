/**
 * The Tiled exchange (utils/TiledMap.js): a Reactor map written as a Tiled JSON map and read back.
 *
 * The promise is that nothing is guessed: a Tiled tile number is the Reactor id plus one, so a map
 * that goes out and comes back is the same map, turned tiles included, and whatever cannot come
 * back from Tiled is counted and named rather than dropped quietly.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const Tiled = require(path.join(editorRoot, 'src', 'utils', 'TiledMap.js'));
const TT = require(path.join(editorRoot, 'src', 'utils', 'TileTransforms.js'));

/** The Demo's first map, with a region, a shadow and three turned tiles added. */
function sampleMap() {
    const map = JSON.parse(fs.readFileSync(path.join(repoRoot, 'template', 'Demo', 'data', 'Map001.json'), 'utf8'));
    const plane = map.width * map.height;
    map.data = map.data.map(value => Number(value) || 0);
    map.data[3 * plane + 0] = 9;                    // B tile at (0,0)
    map.data[3 * plane + 1] = 300;                  // C tile at (1,0)
    map.data[2 * plane + map.width + 2] = 1537;     // A5 tile at (2,1)
    map.data[1 * plane + 5] = 2048 + 48 * 3 + 17;   // an autotile piece at (5,0)
    map.data[4 * plane + 4] = 5;                    // shadow
    map.data[5 * plane + 3] = 7;                    // region
    map.rrTileFlips = { '0,0,3': TT.FLIP_H, '1,0,3': TT.rotateCW(0), '2,1,2': 7 };
    return map;
}
const roundTrip = value => JSON.parse(JSON.stringify(value));

test('a map written for Tiled is an orthogonal map of six tile layers and the events', () => {
    const map = sampleMap();
    const tiled = Tiled.toTiled(map, { tileSize: 48, mapId: 1, name: 'Town' });
    assert.equal(tiled.type, 'map');
    assert.equal(tiled.orientation, 'orthogonal');
    assert.equal(tiled.infinite, false);
    assert.deepEqual([tiled.width, tiled.height, tiled.tilewidth, tiled.tileheight], [map.width, map.height, 48, 48]);
    assert.deepEqual(tiled.layers.map(layer => layer.name), ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4', 'Shadows', 'Regions', 'Events']);
    assert.deepEqual(tiled.layers.map(layer => layer.type), ['tilelayer', 'tilelayer', 'tilelayer', 'tilelayer', 'tilelayer', 'tilelayer', 'objectgroup']);
    assert.deepEqual(tiled.layers.map(layer => layer.id), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(tiled.nextlayerid, 8);
    const events = map.events.filter(Boolean);
    assert.equal(tiled.layers[6].objects.length, events.length);
    assert.equal(tiled.nextobjectid, events.length + 1);
    assert.deepEqual([tiled.layers[6].objects[0].x, tiled.layers[6].objects[0].y], [events[0].x * 48, events[0].y * 48]);
    const property = name => tiled.properties.find(p => p.name === name)?.value;
    assert.equal(property('reactorTiled'), Tiled.FORMAT);
    assert.equal(property('reactorMapId'), 1);
    assert.equal(property('reactorMapName'), 'Town');
    assert.equal(property('reactorTilesetId'), map.tilesetId);
});

test('the four tilesets number their tiles as Reactor does', () => {
    const tiled = Tiled.toTiled(sampleMap(), { tileSize: 48, images: { tiles: 'a.png' } });
    const sets = tiled.tilesets;
    assert.deepEqual(sets.map(set => set.name), ['reactor-tiles', 'reactor-autotiles', 'reactor-shadows', 'reactor-regions']);
    assert.deepEqual(sets.map(set => set.firstgid), [1, 2049, 8193, 8209], 'a tile\'s number is its id plus one');
    assert.deepEqual(sets.map(set => set.tilecount), [2048, 6144, 16, 256]);
    assert.equal(sets[0].image, 'a.png', 'a given file name is used');
    assert.equal(sets[1].image, 'reactor-autotiles.png', 'and the rest keep their own');
    for (const set of sets) {
        assert.equal(set.imagewidth, set.columns * 48);
        assert.equal(set.imageheight, Math.ceil(set.tilecount / set.columns) * 48);
        assert.equal(set.tilecount % set.columns, 0, 'whole rows');
    }
    assert.equal(sets[1].columns, 48, 'a row an autotile kind, a column a piece');

    const map = sampleMap(), plane = map.width * map.height;
    const cell = (layer, x, y) => tiled.layers[layer].data[y * map.width + x];
    assert.equal(cell(1, 5, 0), 2048 + 48 * 3 + 17 + 1);
    assert.equal(cell(4, 4, 0), 8193 + 5);
    assert.equal(cell(5, 3, 0), 8209 + 7);
    assert.equal(tiled.layers[4].data.filter(Boolean).length, map.data.slice(4 * plane, 5 * plane).filter(Boolean).length);
});

test('a turned tile carries Tiled\'s own flip flags', () => {
    const map = sampleMap();
    const tiled = roundTrip(Tiled.toTiled(map, { tileSize: 48 }));
    const cell = (layer, x, y) => tiled.layers[layer].data[y * map.width + x];
    assert.equal(cell(3, 0, 0), 10 + 0x80000000, 'mirrored left to right');
    assert.equal(cell(3, 1, 0), 301 + 0x80000000 + 0x20000000, 'a quarter turn clockwise is diagonal + horizontal');
    assert.equal(cell(2, 2, 1), 1538 + 0x80000000 + 0x40000000 + 0x20000000);
    assert.ok(cell(3, 0, 0) > 0 && Number.isSafeInteger(cell(3, 0, 0)), 'an unsigned number, as Tiled writes it');
    // An entry left under an autotile is not written: Tiled would show the piece turned and Reactor never would.
    map.rrTileFlips['5,0,1'] = 1;
    assert.equal(Tiled.toTiled(map, { tileSize: 48 }).layers[1].data[5], 2048 + 48 * 3 + 17 + 1);
});

test('out and back is the same map', () => {
    const map = sampleMap();
    const back = Tiled.fromTiled(roundTrip(Tiled.toTiled(map, { tileSize: 48 })), { tileSize: 48 });
    assert.deepEqual([back.width, back.height], [map.width, map.height]);
    assert.deepEqual(back.data, map.data);
    assert.deepEqual(back.flips, map.rrTileFlips);
    assert.deepEqual(back.warnings, []);

    const plain = sampleMap();
    delete plain.rrTileFlips;
    assert.equal(Tiled.fromTiled(roundTrip(Tiled.toTiled(plain, { tileSize: 48 })), { tileSize: 48 }).flips, null, 'no turned tile, no table');
});

test('what Tiled may have done to the file is read through', () => {
    const map = sampleMap(), plane = map.width * map.height;
    const tiled = roundTrip(Tiled.toTiled(map, { tileSize: 48 }));
    // Another tileset added in front: Tiled renumbers every tileset after it.
    tiled.tilesets.unshift({ firstgid: 1, name: 'mine', tilecount: 100, columns: 10 });
    for (const set of tiled.tilesets.slice(1)) set.firstgid += 100;
    for (const layer of tiled.layers) if (layer.type === 'tilelayer') layer.data = layer.data.map(gid => (gid ? gid + 100 : 0));
    // The role property removed by hand: the tileset's name still says what it is.
    delete tiled.tilesets[2].properties;
    // One layer saved as base64, one compressed, one inside a group.
    const bytes = cells => { const buffer = Buffer.alloc(plane * 4); cells.forEach((gid, i) => buffer.writeUInt32LE(gid, i * 4)); return buffer; };
    tiled.layers[1].encoding = 'base64';
    tiled.layers[1].data = bytes(tiled.layers[1].data).toString('base64');
    tiled.layers[3].encoding = 'base64';
    tiled.layers[3].compression = 'zlib';
    tiled.layers[3].data = require('node:zlib').deflateSync(bytes(tiled.layers[3].data)).toString('base64');
    tiled.layers[2] = { type: 'group', name: 'Folder', layers: [tiled.layers[2]] };

    const inflate = (buffer, compression) => { assert.equal(compression, 'zlib'); return require('node:zlib').inflateSync(buffer); };
    const back = Tiled.fromTiled(tiled, { tileSize: 48, inflate });
    assert.deepEqual(back.data, map.data);
    assert.deepEqual(back.flips, map.rrTileFlips, 'the flags of a compressed layer survive too');
    assert.deepEqual(back.warnings, []);
    assert.throws(() => Tiled.fromTiled(tiled, { tileSize: 48 }), /compressed \(zlib\)/, 'without a way to inflate, the message says what to change in Tiled');
});

test('what cannot come back is counted and named', () => {
    const map = sampleMap(), plane = map.width * map.height;
    const tiled = roundTrip(Tiled.toTiled(map, { tileSize: 48 }));
    tiled.tilesets.push({ firstgid: 9000, name: 'trees', tilecount: 50, columns: 10 });
    tiled.layers[0].data[0] = 9004;                             // a tile from the other tileset
    tiled.layers[0].data[1] = 8193 + 3;                         // a shadow tile on a tile layer
    tiled.layers[4].data[9] = 10;                               // a map tile on the shadow layer
    tiled.layers[1].data[5] += 0x80000000;                      // an autotile, flipped
    tiled.layers.push({ type: 'tilelayer', name: 'Scribbles', width: map.width, height: map.height, data: new Array(plane).fill(0) });
    tiled.layers.push({ type: 'imagelayer', name: 'Backdrop' });
    tiled.layers.push(Object.assign({}, tiled.layers[5]));      // Regions twice
    tiled.layers.splice(3, 1);                                  // Layer 4 deleted

    const back = Tiled.fromTiled(tiled, { tileSize: 48 });
    assert.equal(back.data[0], 0, 'the foreign tile is left out');
    assert.equal(back.data[1], 0);
    assert.equal(back.data[4 * plane + 9], 0);
    assert.equal(back.data[1 * plane + 5], 2048 + 48 * 3 + 17, 'the autotile is kept, unturned');
    assert.deepEqual(back.counts, { foreignTiles: 1, misplacedTiles: 2, autotileFlips: 1, turnedCells: 1 });
    assert.deepEqual(back.warnings, [
        { code: 'layer-ignored', name: 'Scribbles', type: 'tilelayer' },
        { code: 'layer-ignored', name: 'Backdrop', type: 'imagelayer' },
        { code: 'layer-duplicate', name: 'Regions' },
        { code: 'layer-missing', name: 'Layer 4' },
        { code: 'foreign-tiles', count: 1 },
        { code: 'misplaced-tiles', count: 2 },
        { code: 'autotile-flips', count: 1 }
    ]);
    assert.deepEqual(back.flips, { '2,1,2': 7 }, 'Layer 4 is gone and its turned tiles with it');

    // Shadows deleted too: it is named as well, not emptied without a word.
    tiled.layers = tiled.layers.filter(layer => layer.name !== 'Shadows');
    assert.ok(Tiled.fromTiled(tiled, { tileSize: 48 }).warnings.some(w => w.code === 'layer-missing' && w.name === 'Shadows'));
});

test('a file that is not such a map is refused with the reason', () => {
    const good = () => roundTrip(Tiled.toTiled(sampleMap(), { tileSize: 48 }));
    assert.throws(() => Tiled.fromTiled(null), /not a Tiled JSON map/);
    assert.throws(() => Tiled.fromTiled({ hello: 1 }), /not a Tiled JSON map/);
    assert.throws(() => Tiled.fromTiled(Object.assign(good(), { orientation: 'isometric' })), /orthogonal/);
    assert.throws(() => Tiled.fromTiled(Object.assign(good(), { infinite: true })), /Infinite/);
    assert.throws(() => Tiled.fromTiled(Object.assign(good(), { tilewidth: 32, tileheight: 32 }), { tileSize: 48 }), /32 x 32.*48 x 48/);
    assert.throws(() => Tiled.fromTiled(Object.assign(good(), { tilesets: [{ firstgid: 1, name: 'trees' }] })), /Only maps exported from Reactor/);
    const short = good(); short.layers[0].data.pop();
    assert.throws(() => Tiled.fromTiled(short), /Layer "Layer 1" does not hold one tile per cell/);
    const moved = good(); moved.layers[2].x = 3;
    assert.throws(() => Tiled.fromTiled(moved), /not the size of the map/);
    assert.throws(() => Tiled.toTiled({ width: 2, height: 2, data: [] }), /no tile data/);
});

test('the editor offers it from the map list, in every language', () => {
    const controller = fs.readFileSync(path.join(editorRoot, 'src', 'ProjectController.js'), 'utf8');
    assert.match(controller, /label: this\._tt\('Export to Tiled \(experimental\)…'\), action: \(\) => this\.exportMapToTiled\(mapId\)/);
    assert.match(controller, /label: this\._tt\('Import from Tiled \(experimental\)…'\), action: \(\) => this\.importMapFromTiled\(mapId\),\s*\n\s*enabled: .*this\.tilemapManager\?\.currentMap\?\.id === mapId/,
        'import goes into the open map only');
    assert.match(controller, /if \(editor\?\.saveState\) editor\.saveState\(\);\s*\n\s*map\.data = result\.data;/, 'an import is one undoable edit');
    assert.match(controller, /tiledFeedbackNote\(\) \{\s*\n\s*return this\._tt\('Tiled support is experimental, and feedback is welcome/, 'it says it is experimental, and where feedback goes');
    assert.equal((controller.match(/this\.tiledFeedbackNote\(\)/g) || []).length, 4, 'in every message it shows');
    const html = fs.readFileSync(path.join(editorRoot, 'index.html'), 'utf8');
    for (const script of ['src/utils/TiledMap.js', 'src/utils/TiledAtlas.js']) {
        assert.ok(html.includes(`<script src="${script}"></script>`), `${script} is loaded`);
        assert.ok(html.indexOf(script) < html.indexOf('src/ProjectController.js'));
    }
    const i18n = fs.readFileSync(path.join(editorRoot, 'src', 'I18nManager.js'), 'utf8');
    for (const locale of ['ar', 'de', 'el', 'es', 'fr', 'id', 'it', 'ja', 'ko', 'pl', 'pt', 'ru', 'th', 'tr', 'vi', 'zh-Hans', 'zh-Hant']) {
        assert.ok(i18n.includes(`Object.assign(RR_TEXT_TRANSLATIONS[${JSON.stringify(locale)}], {"Export to Tiled (experimental)…":`), `${locale} has the phrases`);
    }
});
