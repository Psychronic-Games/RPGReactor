'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const propsDir = path.join(root, 'src', 'forge', 'Props');
global.THREE = require(path.join(root, 'node_modules', 'three'));
global.rrEscapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

require(path.join(propsDir, 'PropPaint.js'));
require(path.join(propsDir, 'PropMesh.js'));
require(path.join(propsDir, 'ContainerMesh.js'));
require(path.join(propsDir, 'PropCatalog.js'));
require(path.join(propsDir, 'PropModel.js'));
const SP = require(path.join(propsDir, 'StructurePaint.js'));
const Sky = require(path.join(propsDir, 'SkyscraperCraft.js'));
const S = require(path.join(propsDir, 'StructureProp.js'));
const Catalog = global.RRPropCatalog;
const Model = global.RRPropModel;
const WorkerMod = require(path.join(propsDir, 'PropPreviewWorker.cjs'));
const { PNG } = require(path.join(root, 'node_modules', 'pngjs'));

const encodePng = tex => {
    const p = new PNG({ width: tex.width, height: tex.height });
    p.data = Buffer.from(tex.data);
    return PNG.sync.write(p);
};

const meshHash = parts => {
    const h = crypto.createHash('sha256');
    for (const p of parts) {
        h.update(p.name);
        h.update(Buffer.from(p.positions.buffer, p.positions.byteOffset, p.positions.byteLength));
        h.update(Buffer.from(p.index.buffer, p.index.byteOffset, p.index.byteLength));
    }
    return h.digest('hex');
};

const texHash = textures => {
    const h = crypto.createHash('sha256');
    for (const name of Object.keys(textures).sort()) {
        h.update(name);
        h.update(Buffer.from(textures[name].data));
    }
    return h.digest('hex');
};

function assertValidBuild(built, label) {
    assert.equal(built.kind, 'structure', label + ' kind');
    assert.ok(built.parts.length >= 2, label + ' should have multiple material parts');
    assert.ok(built.triangles > 20 && built.triangles < 45000, label + ' triangle count out of bounds: ' + built.triangles);
    assert.ok(Number.isFinite(built.height) && built.height > 0.25, label + ' height');
    let minY = Infinity;
    for (const p of built.parts) {
        assert.ok(p.positions.length > 0 && p.index.length > 0, label + ' ' + p.name + ' non-empty');
        for (let i = 0; i < p.positions.length; i++) assert.ok(Number.isFinite(p.positions[i]), label + ' finite pos');
        for (let i = 0; i < p.normals.length; i++) assert.ok(Number.isFinite(p.normals[i]), label + ' finite normal');
        for (let i = 0; i < p.uvs.length; i++) assert.ok(Number.isFinite(p.uvs[i]), label + ' finite uv');
        for (let i = 1; i < p.positions.length; i += 3) if (p.positions[i] < minY) minY = p.positions[i];
        if (p.texture) assert.ok(built.textures[p.texture], label + ' missing texture ' + p.texture);
        if (p.normalTexture) assert.ok(built.textures[p.normalTexture], label + ' missing normal ' + p.normalTexture);
        if (p.metallicRoughnessTexture) assert.ok(built.textures[p.metallicRoughnessTexture], label + ' missing mr ' + p.metallicRoughnessTexture);
        if (p.emissiveTexture) assert.ok(built.textures[p.emissiveTexture], label + ' missing emissive ' + p.emissiveTexture);
    }
    assert.ok(Math.abs(minY) < 1e-3, label + ' should stand on y=0, got minY=' + minY);
}

function assertOutwardVolume(built, label) {
    for (const p of built.parts) {
        if (p.doubleSided) continue;
        const P = p.positions, I = p.index;
        let vol = 0;
        const o0 = P[0], o1 = P[1], o2 = P[2];
        for (let k = 0; k < I.length; k += 3) {
            const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
            const ax = P[a] - o0, ay = P[a + 1] - o1, az = P[a + 2] - o2;
            const bx = P[b] - o0, by = P[b + 1] - o1, bz = P[b + 2] - o2;
            const cx = P[c] - o0, cy = P[c + 1] - o1, cz = P[c + 2] - o2;
            vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
        }
        assert.ok(vol > 0, label + ' ' + p.name + ' must have positive outward volume, got ' + vol);
    }
}

test('all 12 Buildings & Structures forms register cleanly with icons, groups, and search', () => {
    const groups = Catalog.grouped();
    const bGroup = groups.find(g => g.category.id === 'buildings');
    assert.ok(bGroup, 'Buildings & Structures category present');
    assert.equal(bGroup.types.length, 12);
    for (const [id] of S.FORMS) {
        const entry = Catalog.TYPES.find(t => t.id === 'structure-' + id);
        assert.ok(entry, 'entry structure-' + id);
        assert.ok(Catalog.ICONS[entry.icon], 'icon exists for ' + entry.icon);
        assert.equal(Catalog.typeOf(entry.start()).id, entry.id, 'typeOf round-trip ' + id);
    }
    for (const query of ['skyscraper', 'dome', 'water pipe', 'swimming pool', 'train track', 'dumpster', 'garbage can', 'billboard']) {
        const hits = Catalog.grouped(query).flatMap(g => g.types);
        assert.ok(hits.some(t => t.kind === 'structure'), 'search "' + query + '" finds a structure');
    }
});

test('all 10 skyscraper archetypes and 8 crowns build distinct, grounded, outward-facing geometry', () => {
    const silHashes = new Set();
    const cache = {};
    for (const [sil] of Sky.SILHOUETTES) {
        const built = S.build({ ...S.fromPreset('skyscraper'), silhouette: sil }, cache, { textureSize: 64 });
        assertValidBuild(built, 'skyscraper.' + sil);
        assertOutwardVolume(built, 'skyscraper.' + sil);
        silHashes.add(meshHash(built.parts));
    }
    assert.equal(silHashes.size, 10, 'all 10 skyscraper silhouettes must be distinct');

    const crownHashes = new Set();
    for (const [cr] of Sky.CROWNS) {
        const built = S.build({ ...S.fromPreset('skyscraper'), silhouette: 'setback', crown: cr }, cache, { textureSize: 64 });
        assertValidBuild(built, 'skyscraper.crown.' + cr);
        assertOutwardVolume(built, 'skyscraper.crown.' + cr);
        crownHashes.add(meshHash(built.parts));
    }
    assert.equal(crownHashes.size, 8, 'all 8 skyscraper crowns must be distinct');
});

test('curved train tracks preserve curve-following guideway and ballast UVs', () => {
    for (const style of ['maglev', 'monorail', 'tram', 'rail']) {
        const built = S.build({ ...S.fromPreset('tracks'), trackStyle: style, trackLayout: 'curveLeft', curveAngle: 60 }, {}, { textureSize: 64 });
        assertValidBuild(built, 'tracks.curveLeft.' + style);
        assertOutwardVolume(built, 'tracks.curveLeft.' + style);
        const deckRole = style === 'rail' ? 'Structure ballastCurve' : 'Structure guideway';
        const deck = built.parts.find(p => p.name === deckRole);
        assert.ok(deck, style + ' curved deck part present: ' + deckRole);
        // On a 60° curve, top-face V coordinates must stay in [0, 1] (lateral across track) while U increases along arc!
        let topVerts = 0, maxU = -Infinity, minU = Infinity;
        for (let i = 0; i < deck.positions.length / 3; i++) {
            if (deck.normals[i * 3 + 1] > 0.7) {
                const u = deck.uvs[i * 2], v = deck.uvs[i * 2 + 1];
                assert.ok(v >= -1e-4 && v <= 1.0001, style + ' top-face v should span [0..1] across curved deck, got ' + v);
                if (u > maxU) maxU = u;
                if (u < minU) minU = u;
                topVerts++;
            }
        }
        assert.ok(topVerts > 20, style + ' curved deck has tessellated top vertices');
        assert.ok(maxU - minU > 1.0, style + ' curved deck U progresses smoothly along arc length');
    }
});

test('shape variants genuinely change geometry across domes, pipes, tracks, pools, and city props', () => {
    const checks = [
        ['dome', 'domeStyle', ['geodesic', 'observatory', 'bunker', 'biodome', 'pavilion']],
        ['dome', 'interiorCore', ['none', 'planter', 'core', 'plaza']],
        ['skywalk', 'walkStyle', ['tube', 'truss', 'cantilever', 'arcade']],
        ['kiosk', 'kioskStyle', ['shelter', 'newsstand', 'foodstall', 'checkpoint']],
        ['pipes', 'pipeLayout', ['straight', 'elbow', 'tee', 'bridge', 'riser', 'manifold']],
        ['tracks', 'trackStyle', ['maglev', 'monorail', 'rail', 'tram']],
        ['tracks', 'trackLayout', ['straight', 'curveLeft', 'curveRight', 'switch', 'station']],
        ['pool', 'poolShape', ['rect', 'rounded', 'hex', 'lshape', 'round']],
        ['dumpster', 'dumpsterStyle', ['skip', 'compactor', 'openBin', 'biowaste']],
        ['trashcan', 'binStyle', ['smart', 'cylinder', 'dual', 'domeTop']],
        ['streetlight', 'lampStyle', ['arch', 'double', 'bollard', 'solar']],
        ['billboard', 'boardStyle', ['pylon', 'rooftop', 'curved', 'totem']],
        ['planter', 'planterShape', ['square', 'long', 'hex', 'round']]
    ];
    for (const [form, prop, values] of checks) {
        const seen = new Set();
        const cache = {};
        for (const v of values) {
            const built = S.build({ ...S.fromPreset(form), [prop]: v }, cache, { textureSize: 64 });
            assertValidBuild(built, form + '.' + prop + '=' + v);
            seen.add(meshHash(built.parts));
        }
        assert.equal(seen.size, values.length, form + '.' + prop + ' must produce distinct geometry for every option');
    }
});

test('procedural PBR surface styles, window styles, and billboard screens produce distinct textures and reuse cache', () => {
    const surfHashes = new Set();
    for (const [style] of SP.SURFACE_STYLES) {
        const built = S.build({ ...S.fromPreset('dome'), surface: style }, {}, { textureSize: 64 });
        surfHashes.add(texHash(built.textures));
    }
    assert.equal(surfHashes.size, SP.SURFACE_STYLES.length);

    const winHashes = new Set();
    for (const [ws] of SP.WINDOW_STYLES) {
        const built = S.build({ ...S.fromPreset('skyscraper'), windowStyle: ws }, {}, { textureSize: 64 });
        winHashes.add(texHash(built.textures));
    }
    assert.equal(winHashes.size, SP.WINDOW_STYLES.length);

    const scrHashes = new Set();
    for (const [pat] of SP.SCREEN_PATTERNS) {
        const built = S.build({ ...S.fromPreset('billboard'), screenPattern: pat }, {}, { textureSize: 64 });
        scrHashes.add(texHash(built.textures));
    }
    assert.equal(scrHashes.size, SP.SCREEN_PATTERNS.length);

    const cache = {};
    const a = S.build({ ...S.fromPreset('skyscraper'), height: 14 }, cache, { textureSize: 64 });
    const b = S.build({ ...S.fromPreset('skyscraper'), height: 24 }, cache, { textureSize: 64 });
    assert.equal(a.textures['struct-facade-albedo.png'], b.textures['struct-facade-albedo.png'], 'facade texture reused across height drag');
});

test('randomizer supports all scopes and UI tabs render controls for every form', () => {
    for (const [id] of S.FORMS) {
        const base = S.fromPreset(id);
        for (const scope of ['all', 'shape', 'surface', 'colors']) {
            const rolled = S.random(777, base, scope);
            assert.equal(rolled.form, id);
            assertValidBuild(S.build(rolled, {}, { textureSize: 64 }), id + ' random ' + scope);
        }
    }

    const ctx = {
        window: {},
        RRPropModel: Model,
        RRPropCatalog: Catalog,
        THREE: global.THREE,
        rrEscapeHtml: global.rrEscapeHtml,
        sessionStorage: { getItem: () => null },
        console
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(propsDir, 'PropBuilder.js'), 'utf8') + ';globalThis.Builder=PropBuilder;', ctx);
    const builder = new ctx.Builder();
    const ui = Catalog.UI.structure;
    for (const [id] of S.FORMS) {
        builder.recipe = S.fromPreset(id);
        for (const [tabId] of ui.tabs) {
            const html = ui.panel.call(builder, tabId);
            assert.ok(html.length > 60, id + ' tab ' + tabId + ' renders controls');
        }
    }
});

test('structures export to valid GLB binaries, face outward, and are discovered by PropPreviewWorker', async () => {
    const workerScripts = WorkerMod.scriptFiles(root);
    assert.ok(workerScripts.some(f => f.endsWith('StructurePaint.js')), 'PropPreviewWorker loads StructurePaint.js');
    assert.ok(workerScripts.some(f => f.endsWith('SkyscraperCraft.js')), 'PropPreviewWorker loads SkyscraperCraft.js');
    assert.ok(workerScripts.some(f => f.endsWith('StructureProp.js')), 'PropPreviewWorker loads StructureProp.js');

    for (const [id] of S.FORMS) {
        const built = S.build(S.fromPreset(id), {}, { textureSize: 64 });
        assertOutwardVolume(built, id);
    }

    for (const recipe of [
        { ...S.fromPreset('skyscraper'), silhouette: 'diagrid' },
        { ...S.fromPreset('skyscraper'), silhouette: 'megatower' },
        { ...S.fromPreset('skyscraper'), silhouette: 'shard' },
        { ...S.fromPreset('tracks'), trackLayout: 'curveLeft' },
        S.fromPreset('dome'),
        S.fromPreset('pool'),
        S.fromPreset('pipes'),
        S.fromPreset('dumpster')
    ]) {
        const built = S.build(recipe, {}, { textureSize: 64 });
        const buf = await Model.toGlb(built, recipe.form, encodePng);
        assert.ok(buf.byteLength > 2000, recipe.form + ' GLB non-trivial');
        assert.equal(Buffer.from(buf.buffer, buf.byteOffset, 4).toString('ascii'), 'glTF', recipe.form + ' GLB magic header');
    }
});
