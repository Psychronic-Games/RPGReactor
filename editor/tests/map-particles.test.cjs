'use strict';
// Fireflies and smoke placed on a 3D map: reactor_3d_particles.js, MapParticles.js and the Particles tool.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
const M = require(path.join(repoRoot, 'editor', 'src', 'utils', 'MapParticles.js'));
const read = file => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const P = R.Particles;
const mapOf = particles => ({ width: 20, height: 15, reactor3d: { version: 1, particles } });

test('the editor writes what the game reads: one set of types, defaults and limits', () => {
    assert.deepEqual(M.TYPES, P.TYPES);
    const rows = [
        { type: 'fireflies' }, { type: 'smoke', id: 'a', x: '3.5', y: 2, amount: 1e9, size: -4, area: 'wide', color: 'red', opacity: 7, on: false },
        { type: 'smoke', height: -3, speed: null, rise: '', color: '#ABCDEF' }, { type: 'snow' }, { type: 'constructor' }, null, 7
    ];
    for (const row of rows) assert.deepEqual(M.normalize(row, 'x'), P.normalize(row, 'x'), JSON.stringify(row));
    assert.equal(P.normalize({ type: 'snow' }), null, 'a type from a later version is left out, not guessed at');
    assert.equal(P.normalize({ type: 'smoke', amount: 1e9 }).amount, P.TYPES.smoke.max);
});

test('a map without particles, or with a broken list, has none', () => {
    for (const map of [null, {}, { reactor3d: {} }, mapOf('x'), mapOf([null, 3, { type: 'snow' }])]) assert.deepEqual(P.read(map), []);
});

test('a particle stays in its emitter\'s reach, and its place depends on the time alone', () => {
    for (const type of Object.keys(P.TYPES)) {
        const emitter = P.normalize({ type, amount: 40, area: 3, rise: 2 });
        for (let i = 0; i < 40; i++) for (let t = 0; t < 60; t += 1.7) {
            const at = P.sample(emitter, i, t, {});
            assert.ok(Math.hypot(at.x, at.z) <= emitter.area * 1.6, `${type} ${i} at ${t}`);
            assert.ok(at.y >= 0 && at.y <= emitter.rise + 1e-9);
            assert.ok(at.alpha >= 0 && at.alpha <= emitter.opacity && at.size > 0);
            assert.deepEqual(P.sample(emitter, i, t, {}), at);
        }
    }
});

test('fireflies blink each to its own beat; smoke rises, widens and is gone before it starts again', () => {
    const flies = P.normalize({ type: 'fireflies', amount: 30 });
    const lit = Array.from({ length: 30 }, (_, i) => P.sample(flies, i, 5, {}).alpha > 0.3);
    assert.ok(lit.some(Boolean) && lit.some(on => !on), 'some are lit while others are dark');
    const smoke = P.normalize({ type: 'smoke', amount: 10 });
    let last = P.sample(smoke, 0, 0, {}), restarts = 0;
    for (let t = 0.02; t < P.SMOKE_LIFE * 3; t += 0.02) {
        const now = P.sample(smoke, 0, t, {});
        if (now.y < last.y) { restarts++; assert.ok(last.alpha < 0.02 && now.alpha < 0.02, 'no puff pops out or in'); }
        else assert.ok(now.y - last.y < 0.1, 'and it never jumps');
        last = now;
    }
    assert.ok(restarts >= 2);
});

test('smoke is lit by the ambient, the sun and point lights, never by a beam pointing elsewhere', () => {
    const before = [R.ambient(), R.lights()];
    try {
        R.setAmbient(null); R.setLights([]);
        assert.deepEqual(P.lightAt(5, 1, 5, []), [1, 1, 1], 'a map with no lighting shows its own colour');
        R.setAmbient({ intensity: 0.2, colour: 0xffffff });
        const dark = P.lightAt(5, 1, 5, []);
        assert.ok(Math.abs(dark[0] - 0.2) < 1e-9);
        R.setLights([{ type: 'beam', x: 5, y: 5, height: 1, radius: 90, intensity: 1, colour: 0xff0000 }]);
        assert.deepEqual(P.lightAt(5, 1, 5, []), dark);
        R.setLights([{ type: 'point', x: 4.5, y: 4, height: 1, radius: 5, intensity: 1, colour: 0xff0000 }]);
        const warm = P.lightAt(5, 1, 5, []);
        assert.ok(warm[0] > 0.9 && warm[1] === dark[1]);
    } finally { R.setAmbient(before[0]); R.setLights(before[1]); }
});

test('adding, changing, copying and removing; an emptied list leaves the file', () => {
    const map = { width: 20, height: 15 };
    const first = M.add(map, { type: 'fireflies', x: 2, y: 3 });
    assert.deepEqual([first.id, map.reactor3d.version, map.reactor3d.mode], ['particles1', 1, undefined], 'a 2D map is not made 3D');
    const entry = map.reactor3d.particles[0];
    M.update(map, first.id, { amount: 12, id: 'other' });
    assert.notEqual(map.reactor3d.particles[0], entry, 'a changed row is a new object, so the runtime reads it again');
    assert.deepEqual([P.read(map)[0].id, P.read(map)[0].amount], ['particles1', 12]);
    const copy = M.duplicate(map, first.id);
    assert.deepEqual([copy.id, copy.x], ['particles2', 3]);
    const saved = M.snapshot(map);
    M.remove(map, first.id); M.remove(map, copy.id);
    assert.ok(!('particles' in map.reactor3d));
    M.restore(map, saved);
    assert.equal(M.list(map).length, 2);
    M.restore(map, '[]');
    assert.ok(!('particles' in map.reactor3d));
    assert.equal(M.add(map, { type: 'snow' }), null);
});

test('a map resize moves them with the content and drops those left outside', () => {
    const map = mapOf([{ id: 'a', type: 'smoke', x: 2, y: 3 }, { id: 'b', type: 'smoke', x: 18, y: 3 }]);
    M.resize(map, 4, 1);
    assert.deepEqual(map.reactor3d.particles.map(p => [p.id, p.x, p.y]), [['a', 6, 4]]);
    assert.match(read('editor/src/utils/MapElevation.js'), /particles\.resize\(mapData, dx, dy\)/);
});

test('the tool: placed with a click, one undo step for a whole drag of a slider', () => {
    const had = { window: global.window, RRMapParticles: global.RRMapParticles };
    global.window = {}; global.RRMapParticles = M;
    try {
        const Tool = require(path.join(repoRoot, 'editor', 'src', 'ParticlesManager.js'));
        const map = { width: 20, height: 15, reactor3d: { version: 1 } };
        const tool = new Tool({ tilemapManager: { currentMap: map } });
        const made = tool.place('smoke', { x: 4, y: 5, height: 3.2 });
        assert.deepEqual([made.x, made.y, made.height, tool.selectedId], [4, 5, 3.2, made.id], 'on the chimney that was clicked');
        tool._live({ amount: 40 }); tool._live({ amount: 50 }); tool._commit({ amount: 60 });
        assert.equal(M.get(map, made.id).amount, 60);
        assert.equal(tool._undo.length, 2, 'placing, then the drag');
        tool.undo();
        assert.equal(M.get(map, made.id).amount, P.TYPES.smoke.amount);
        tool.undo();
        assert.equal(M.list(map).length, 0);
        tool.redo(); tool.redo();
        assert.equal(M.list(map)[0].amount, 60);
        tool.select(made.id); tool.removeSelected();
        assert.equal(M.list(map).length, 0);
        tool.mapChanged();
        assert.ok(!tool.canUndo() && !tool.canRedo(), 'another map starts with no steps');
    } finally { Object.assign(global, had); if (!had.window) delete global.window; if (!had.RRMapParticles) delete global.RRMapParticles; }
});

test('the game and the editor draw them each frame, and every language names them', () => {
    assert.equal((read('runtime/reactor_sprites.js').match(/updateParticles\(\$dataMap/g) || []).length, 2, 'the live frame and the arrival warm-up');
    assert.match(read('editor/src/MapEditor3D.js'), /this\.mapScene\.updateParticles\?\.\(this\.currentMap\(\), this\.camera/);
    const html = read('editor/index.html');
    assert.match(html, /class="html-menu-option" data-action="particles-tool" data-i18n="part\.title"/);
    assert.ok(html.indexOf('src/utils/MapParticles.js') < html.indexOf('src/ParticlesManager.js'));
    const used = new Set([...read('editor/src/ParticlesManager.js').matchAll(/'(part\.[A-Za-z0-9]+)'/g)].map(found => found[1]).concat(Object.keys(M.TYPES).map(type => 'part.' + type)));
    const rows = [...read('editor/src/I18nManager.js').matchAll(/^Object\.assign\(RR_I18N_STRINGS\['([^']+)'\], (\{ "part\.title".*\})\);\r?$/gm)];
    assert.equal(rows.length, 18);
    for (const [, lang, json] of rows) for (const key of used) assert.ok(JSON.parse(json)[key], `${lang}: ${key}`);
});
