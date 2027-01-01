const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

function loadThree() {
    global.self = global;
    global.window = global;
    require(path.join(repoRoot, 'runtime/libs/three.js'));
    return global.THREE;
}
const R = require(path.join(repoRoot, 'runtime/reactor_3d.js'));

function loadElevation() {
    const context = {};
    context.window = context;
    vm.runInNewContext(read('editor/src/utils/MapElevation.js'), context);
    return context.RRMapElevation;
}

test('runtime and editor share all 9 window styles and built-in glass normalization', () => {
    const E = loadElevation();
    assert.deepEqual([...E.WINDOW_STYLES], [...R.WINDOW_STYLES]);
    for (const style of ['cottage', 'two', 'arched', 'plain', 'beveled', 'round', 'oval', 'triangle', 'pointed']) {
        assert.ok(R.WINDOW_STYLES.includes(style), 'missing style ' + style);
        const a = R.normalizeWindowFrame({ style, glass: '#7cc8ff', material: 'Starship-Trim' });
        const b = JSON.parse(JSON.stringify(E.normalizeWindowFrame({ style, glass: '#7cc8ff', material: 'Starship-Trim' })));
        assert.deepEqual(a, b, 'parity for ' + style);
        assert.equal(a.glass, '#7cc8ff');
    }
    assert.deepEqual(R.normalizeWindowFrame({ style: 'beveled', glass: true }), JSON.parse(JSON.stringify(E.normalizeWindowFrame({ style: 'beveled', glass: true }))));
    assert.equal(R.normalizeWindowFrame({ style: 'beveled', glass: 'nope' }).glass, undefined);
});

test('all shaped window frame styles emit watertight spandrels, frames, and built-in glass panes', () => {
    loadThree();
    for (const style of ['beveled', 'round', 'oval', 'triangle', 'arched', 'pointed']) {
        const map = {
            width: 16, height: 16,
            reactor3d: {
                version: 1,
                elevation: new Array(256).fill(0),
                pieces: [
                    { id: 1, kind: 'window', x: 5, y: 5, z: 0, rot: 0, material: 'Starship-Wall', frame: { style, material: 'Starship-Trim', glass: '#7cc8ff' } },
                    { id: 2, kind: 'window', x: 6, y: 5, z: 0, rot: 0, material: 'Starship-Wall', frame: { style, material: 'Starship-Trim', glass: '#7cc8ff' } }
                ]
            }
        };
        const trims = R.pieceTrims(map);
        const mats = trims.map(t => t.material).sort();
        assert.deepEqual(mats, ['Glass', 'Starship-Trim', 'Starship-Wall'], `${style} emits wall spandrel, frame, and Glass`);
        const geom = R.pieceGeometry(trims, map);
        assert.ok(geom.attributes.position.count > 30, `${style} produces valid triangle geometry`);
        geom.dispose();
    }
});

test('viewport shape supports all 8 styles including curved panoramic glass and collision', () => {
    loadThree();
    const E = loadElevation();
    assert.deepEqual([...E.VIEWPORT_STYLES], [...R.VIEWPORT_STYLES]);
    for (const style of R.VIEWPORT_STYLES) {
        const raw = { id: 10, kind: 'viewport', x: 8, y: 8, z: 1, size: style === 'curved' ? [16, 5, 16] : [6, 3, 0.8], style, sweep: 70, thick: 0.1, mullions: 2, material: 'Starship-Trim', glass: '#88ccff' };
        const a = R.normalizePiece(raw, { width: 32, height: 32 });
        const b = JSON.parse(JSON.stringify(E.normalizePiece(raw, { width: 32, height: 32 })));
        assert.deepEqual(a, b, 'viewport normalize parity for ' + style);
        const map = { width: 32, height: 32, reactor3d: { version: 1, elevation: new Array(1024).fill(0), pieces: [raw] } };
        const trims = R.pieceTrims(map);
        assert.equal(trims.length, 1, `${style} viewport emits 1 Glass trim`);
        assert.equal(trims[0].material, 'Glass');
        const gFrame = R.pieceGeometry([a], map);
        const gGlass = R.pieceGeometry(trims, map);
        assert.ok(gFrame.attributes.position.count > 12, `${style} viewport frame geometry`);
        assert.ok(gGlass.attributes.position.count >= 9, `${style} viewport glass geometry`);
        gFrame.dispose();
        gGlass.dispose();
    }
    // A curved viewport wrapping around a circular room keeps the room interior walkable while blocking its rim.
    const curvedMap = {
        width: 32, height: 32,
        reactor3d: {
            version: 1,
            elevation: new Array(1024).fill(0),
            pieces: [{ id: 1, kind: 'viewport', x: 16, y: 16, z: 0, size: [16, 6, 16], style: 'curved', sweep: 90, thick: 0.08, material: 'Starship-Trim' }]
        }
    };
    assert.equal(R.pieceSolidAt(curvedMap, 16.5, 2, 16.5), false, 'center of curved viewport room is open');
    assert.equal(R.pieceSolidAt(curvedMap, 16.5, 2, 24.3), true, 'curved viewport arc perimeter is solid');
});

test('BuildHotbar exposes all new window styles, glass toggle, and viewport controls', () => {
    const src = read('editor/src/BuildHotbar.js');
    for (const style of ['beveled', 'round', 'oval', 'triangle', 'pointed']) {
        assert.ok(src.includes(`'${style}'`), 'BuildHotbar includes ' + style);
    }
    assert.ok(src.includes('VIEWPORT_STYLES'));
    assert.ok(src.includes('rr-build-vpglass'));
    assert.ok(src.includes('rr-build-winglass'));
});
