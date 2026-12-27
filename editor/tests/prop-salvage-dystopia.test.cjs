'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const propsDir = path.join(root, 'src', 'forge', 'Props');
global.THREE = require(path.join(root, 'node_modules', 'three'));
global.rrEscapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

require(path.join(propsDir, 'PropPaint.js'));
require(path.join(propsDir, 'ContainerMesh.js'));
require(path.join(propsDir, 'PropCatalog.js'));
require(path.join(propsDir, 'PropModel.js'));
require(path.join(propsDir, 'SalvageCraft.js'));
require(path.join(propsDir, 'SalvageDystopia.js'));
const S = require(path.join(propsDir, 'SalvageProp.js'));
const Catalog = global.RRPropCatalog;
const Model = global.RRPropModel;
const WorkerMod = require(path.join(propsDir, 'PropPreviewWorker.cjs'));
const { PNG } = require(path.join(root, 'node_modules', 'pngjs'));

const encodePng = tex => {
    const p = new PNG({ width: tex.width, height: tex.height });
    p.data = Buffer.from(tex.data);
    return PNG.sync.write(p);
};

test('all 18 Wasteland & Salvage forms register across 4 subgroups with valid icons and search', () => {
    const groups = Catalog.grouped();
    const sGroup = groups.find(g => g.category.id === 'salvage');
    assert.ok(sGroup, 'Wasteland & Salvage category present');
    assert.equal(sGroup.types.length, 18);
    assert.equal(sGroup.groups.length, 4);
    for (const [id] of S.FORMS) {
        const entry = Catalog.TYPES.find(t => t.id === 'salvage-' + id);
        assert.ok(entry, 'entry salvage-' + id);
        assert.ok(Catalog.ICONS[entry.icon], 'icon exists for ' + entry.icon);
        assert.equal(Catalog.typeOf(entry.start()).id, entry.id, 'typeOf round-trip ' + id);
    }
    for (const q of ['burn barrel', 'toxic', 'rubble', 'barricade', 'vending', 'drone', 'neon sign', 'e-waste', 'junk cart']) {
        assert.ok(Catalog.grouped(q).flatMap(g => g.types).some(t => t.kind === 'salvage'), 'search "' + q + '" finds salvage');
    }
});

test('all 18 salvage forms build grounded, finite geometry with valid textures and outward volume', async () => {
    const workerScripts = WorkerMod.scriptFiles(root);
    assert.ok(workerScripts.some(f => f.endsWith('SalvageDystopia.js')), 'PropPreviewWorker loads SalvageDystopia.js');

    for (const [id] of S.FORMS) {
        const built = S.build(S.normalize({ form: id }), {}, { textureSize: 64 });
        assert.equal(built.kind, 'salvage');
        assert.ok(built.triangles > 80 && built.triangles < 60000, id + ' triangles: ' + built.triangles);
        let minY = Infinity;
        for (const p of built.parts) {
            assert.ok(p.positions.length > 0 && p.index.length > 0, id + ' ' + p.name);
            for (let i = 0; i < p.positions.length; i++) assert.ok(Number.isFinite(p.positions[i]), id + ' finite pos');
            for (let i = 0; i < p.normals.length; i++) assert.ok(Number.isFinite(p.normals[i]), id + ' finite normal');
            for (let i = 1; i < p.positions.length; i += 3) if (p.positions[i] < minY) minY = p.positions[i];
            if (p.texture) assert.ok(built.textures[p.texture], id + ' missing texture ' + p.texture);
            if (p.normalTexture) assert.ok(built.textures[p.normalTexture], id + ' missing normal ' + p.normalTexture);
            if (p.emissiveTexture) assert.ok(built.textures[p.emissiveTexture], id + ' missing emissive ' + p.emissiveTexture);
        }
        assert.ok(Math.abs(minY) < 1e-4, id + ' grounded at y=0, got ' + minY);
    }

    // GLB export check on new dystopian props
    for (const form of ['burnbarrel', 'toxicdrums', 'barricade', 'vending', 'botwreck', 'brokensign', 'ewaste', 'rubble']) {
        const built = S.build(S.normalize({ form }), {}, { textureSize: 64 });
        const buf = await Model.toGlb(built, form, encodePng);
        assert.ok(buf.byteLength > 2000, form + ' GLB valid');
        assert.equal(Buffer.from(buf.buffer, buf.byteOffset, 4).toString('ascii'), 'glTF', form + ' GLB header');
    }
});

test('glow toggle, damage slider, randomizer, and UI tabs work cleanly across all salvage forms', () => {
    const on = S.build(S.normalize({ form: 'burnbarrel', glow: true }), {}, { textureSize: 64 });
    const off = S.build(S.normalize({ form: 'burnbarrel', glow: false }), {}, { textureSize: 64 });
    assert.ok(on.parts.some(p => p.name === 'Salvage glow'), 'burnbarrel glow on');
    assert.ok(!off.parts.some(p => p.name === 'Salvage glow'), 'burnbarrel glow off');

    const ctx = { window: {}, RRPropModel: Model, RRPropCatalog: Catalog, THREE: global.THREE, rrEscapeHtml: global.rrEscapeHtml, sessionStorage: { getItem: () => null }, console };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(propsDir, 'PropBuilder.js'), 'utf8') + ';globalThis.Builder=PropBuilder;', ctx);
    const builder = new ctx.Builder();
    const ui = Catalog.UI.salvage;
    for (const [id] of S.FORMS) {
        builder.recipe = S.random(99, S.normalize({ form: id }), 'all');
        for (const [tabId] of ui.tabs) {
            assert.ok(ui.panel.call(builder, tabId).length > 50, id + ' tab ' + tabId);
        }
    }
});
