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

function signedVolume(positions, ox, oz) {
    let v = 0;
    for (let i = 0; i + 8 < positions.length; i += 9) {
        const a = [positions[i] - ox, positions[i + 1], positions[i + 2] - oz];
        const b = [positions[i + 3] - ox, positions[i + 4], positions[i + 5] - oz];
        const c = [positions[i + 6] - ox, positions[i + 7], positions[i + 8] - oz];
        v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    return v;
}

test('runtime and editor normalize spiral/curved stairs identically across styles, sweeps, steps, and turns', () => {
    const E = loadElevation();
    assert.deepEqual([...E.SPIRAL_STYLES], [...R.SPIRAL_STYLES]);
    for (const style of ['pole', 'solid', 'open']) {
        for (const turn of ['ccw', 'cw']) {
            const raw = { id: 7, kind: 'spiral', x: 10, y: 10, z: 0, size: [8, 5, 8], style, sweep: 540, steps: 24, thick: 0.6, turn, material: 'Starship-Deck' };
            const a = R.normalizePiece(raw, { width: 32, height: 32 });
            const b = JSON.parse(JSON.stringify(E.normalizePiece(raw, { width: 32, height: 32 })));
            assert.deepEqual(a, b, `parity for ${style}/${turn}`);
        }
    }
    assert.equal(R.normalizePiece({ kind: 'spiral', x: 2, y: 2, sweep: 999 }, { width: 16, height: 16 }).sweep, 720, 'clamps spiral sweep to 720°');
    assert.equal(R.normalizePiece({ kind: 'spiral', x: 2, y: 2, steps: 1 }, { width: 16, height: 16 }).steps, 3, 'clamps spiral steps min to 3');
});

test('spiral stairs emit watertight outward-wound meshes in both CCW and CW directions', () => {
    loadThree();
    for (const style of ['pole', 'solid', 'open']) {
        for (const turn of ['ccw', 'cw']) {
            const piece = { kind: 'spiral', x: 4, y: 4, z: 0, rot: 0, angle: 0, size: [1, 1, 1], style, sweep: 180, steps: 8, thick: 0.6, turn, material: '' };
            const out = { positions: [], uvs: [], colors: [] };
            R.emitPiece(piece, 0, out, null);
            const vol = signedVolume(out.positions, 4.5, 4.5);
            assert.ok(vol > 0.02, `${style}/${turn} has positive outward volume (got ${vol.toFixed(4)})`);
        }
    }
});

test('curved and multi-turn spiral stairs are smoothly walkable along their arc and support multi-turn elevation', () => {
    const map = {
        width: 32, height: 32,
        reactor3d: {
            version: 1,
            elevation: new Array(1024).fill(0),
            pieces: [
                { id: 1, kind: 'spiral', x: 16, y: 16, z: 0, size: [12, 4, 12], style: 'solid', sweep: 180, steps: 12, thick: 0.45, turn: 'ccw', material: 'Stone' }
            ]
        }
    };
    // Center of wide open curved staircase stays at ground level (0).
    assert.equal(R.pieceSurfaceAt(map, 16.5, 16.5, 0), 0, 'open atrium center is not raised');
    // Climbing CCW from South (0°) -> East (90°) -> North (180°) rises smoothly from ~0 to ~2 to ~4!
    const hStart = R.pieceSurfaceAt(map, 16.5, 21.2, 0);
    const hMid = R.pieceSurfaceAt(map, 21.2, 16.5, 1.8);
    const hTop = R.pieceSurfaceAt(map, 16.5, 11.8, 3.6);
    assert.ok(hStart < 0.5, `start near bottom: ${hStart}`);
    assert.ok(Math.abs(hMid - 2.0) < 0.35, `midpoint near half height: ${hMid}`);
    assert.ok(hTop > 3.5, `top near full height: ${hTop}`);

    // Multi-turn 720° spiral: same world point returns lower turn when standing low, upper turn when standing high!
    const tower = {
        width: 32, height: 32,
        reactor3d: {
            version: 1,
            elevation: new Array(1024).fill(0),
            pieces: [
                { id: 1, kind: 'spiral', x: 16, y: 16, z: 0, size: [10, 10, 10], style: 'pole', sweep: 720, steps: 32, thick: 0.72, turn: 'ccw', material: 'Stone' }
            ]
        }
    };
    const lowTurn = R.pieceSurfaceAt(tower, 20.0, 16.5, 1.0);
    const highTurn = R.pieceSurfaceAt(tower, 20.0, 16.5, 6.0);
    assert.ok(Math.abs(lowTurn - 1.25) < 0.3, `first turn at East ~1.25: ${lowTurn}`);
    assert.ok(Math.abs(highTurn - 6.25) < 0.3, `second turn at East ~6.25: ${highTurn}`);
});

test('BuildHotbar exposes Spiral Stairs controls and quick-switch button in the Stair card', () => {
    const src = read('editor/src/BuildHotbar.js');
    for (const needle of ['SPIRAL_STYLES', 'rr-build-spiralturn', 'rr-build-switch-spiral', 'Curved / Spiral Stairs']) {
        assert.ok(src.includes(needle), 'BuildHotbar includes ' + needle);
    }
});
