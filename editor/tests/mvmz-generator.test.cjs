/**
 * MV/MZ Generator Directory Linker & Compositor (Forge tool):
 * - Filename parsing (FG/TV/TVD/SV/icon, split layers, color/mask slots)
 * - Auto-detection of Generator root from MV/MZ install folders & custom part packs
 * - Multi-directory scanning, merging without ID collisions, and persistence
 * - Back-to-front layer compositing plan
 * - ForgeManager registration and tool DOM rendering
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const Catalog = require('../src/forge/MvMzGenerator/MvMzGeneratorCatalog.js');
const { createDocument } = require('./helpers/card-dom.cjs');

test('parsePartFilename parses MV/MZ Face, TV, TVD, SV, and icon files including split layers', () => {
    assert.deepEqual(Catalog.parsePartFilename('FG_FrontHair_p01.png'), {
        prefix: 'FG', layerName: 'FrontHair', category: 'FrontHair', partNumber: '01', colorSlot: 0, maskSlot: 0
    });
    assert.deepEqual(Catalog.parsePartFilename('TV_RearHair2_p12_c1.png'), {
        prefix: 'TV', layerName: 'RearHair2', category: 'RearHair', partNumber: '12', colorSlot: 1, maskSlot: 0
    });
    assert.deepEqual(Catalog.parsePartFilename('SV_Wing1_p03_m2.png'), {
        prefix: 'SV', layerName: 'Wing1', category: 'Wing', partNumber: '03', colorSlot: 0, maskSlot: 2
    });
    assert.deepEqual(Catalog.parsePartFilename('icon_Clothing_p05.png'), {
        prefix: 'icon', layerName: 'Clothing', category: 'Clothing', partNumber: '05', colorSlot: 0, maskSlot: 0
    });
    assert.equal(Catalog.parsePartFilename('readme.txt'), null);
});

test('scanDirectories detects MV/MZ install roots and custom packs, merges parts, and builds ordered composite plans', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-mvmz-'));
    try {
        // Fake RPG Maker MZ install root with nested Generator/
        const mzRoot = path.join(tmpDir, 'RPG Maker MZ');
        const mzFace = path.join(mzRoot, 'Generator', 'Face', 'Female');
        const mzTv = path.join(mzRoot, 'Generator', 'TV', 'Female');
        const mzVar = path.join(mzRoot, 'Generator', 'Variation', 'Female');
        fs.mkdirSync(mzFace, { recursive: true });
        fs.mkdirSync(mzTv, { recursive: true });
        fs.mkdirSync(mzVar, { recursive: true });
        fs.writeFileSync(path.join(mzFace, 'FG_Body_p01.png'), '');
        fs.writeFileSync(path.join(mzFace, 'FG_RearHair2_p01.png'), '');
        fs.writeFileSync(path.join(mzFace, 'FG_RearHair1_p01.png'), '');
        fs.writeFileSync(path.join(mzFace, 'FG_RearHair1_p01_m1.png'), ''); // mask skipped
        fs.writeFileSync(path.join(mzFace, 'FG_FrontHair_p01.png'), '');
        fs.writeFileSync(path.join(mzTv, 'TV_Body_p01.png'), '');
        fs.writeFileSync(path.join(mzVar, 'icon_FrontHair_p01.png'), '');

        // Custom parts pack linked directly
        const packDir = path.join(tmpDir, 'CustomParts');
        const packFace = path.join(packDir, 'Face', 'Female');
        fs.mkdirSync(packFace, { recursive: true });
        fs.writeFileSync(path.join(packFace, 'FG_FrontHair_p01.png'), '');

        assert.equal(Catalog.resolveGeneratorRoot(mzRoot, fs, path), path.join(mzRoot, 'Generator'));
        assert.equal(Catalog.resolveGeneratorRoot(packDir, fs, path), packDir);
        assert.equal(Catalog.resolveGeneratorRoot(path.join(tmpDir, 'Missing'), fs, path), null);

        const catalog = Catalog.scanDirectories([mzRoot, packDir], fs, path);
        assert.equal(catalog.sources.length, 2);
        assert.equal(catalog.sources[0].kind, 'MZ');
        assert.equal(catalog.sources[1].kind, 'Custom');

        // Both FrontHair #01 parts coexist cleanly without ID collision.
        const frontHairs = catalog.bodies.Female.FrontHair;
        assert.equal(frontHairs.length, 2);
        assert.equal(frontHairs[0].id, '0:01');
        assert.equal(frontHairs[1].id, '1:01');
        assert.ok(frontHairs[0].iconPath.endsWith('icon_FrontHair_p01.png'));

        // Composite plan sorts back-to-front: RearHair2 -> Body -> FrontHair -> RearHair1.
        const plan = Catalog.buildCompositePlan(catalog, 'Female', {
            Body: '0:01',
            RearHair: '0:01',
            FrontHair: '1:01'
        }, 'Face', { FrontHair: '#3366ff' });
        assert.deepEqual(plan.map(l => l.layerName), ['RearHair2', 'Body', 'FrontHair', 'RearHair1']);
        assert.equal(plan[2].tint, '#3366ff');
        assert.equal(plan[0].tint, '');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('linked directory persistence deduplicates and sanitizes paths', () => {
    const bag = new Map();
    const storage = { getItem: k => bag.get(k) ?? null, setItem: (k, v) => bag.set(k, v) };
    assert.deepEqual(Catalog.loadLinkedDirs(storage), []);
    Catalog.saveLinkedDirs([' /a/Gen ', '/b/Gen', '/a/Gen', ''], storage);
    assert.deepEqual(Catalog.loadLinkedDirs(storage), ['/a/Gen', '/b/Gen']);
});

test('ForgeManager registers MvMzGeneratorTool and the tool renders cleanly into a DOM container', () => {
    const forgeSrc = fs.readFileSync(path.join(editorRoot, 'src/forge/ForgeManager.js'), 'utf8');
    assert.match(forgeSrc, /id:\s*'mvmz-generator'/);
    assert.match(forgeSrc, /nameKey:\s*'menu\.mvMzGenerator'/);
    assert.match(forgeSrc, /new MvMzGeneratorTool\(\)/);

    const dom = createDocument();
    const toolSrc = fs.readFileSync(path.join(editorRoot, 'src/forge/MvMzGenerator/MvMzGeneratorTool.js'), 'utf8');
    const MvMzGeneratorTool = vm.runInNewContext(`${toolSrc}\nMvMzGeneratorTool;`, {
        window: dom.window,
        document: dom.document,
        console,
        globalThis: { RRMvMzGeneratorCatalog: Catalog }
    });
    const host = dom.document.createElement('div');
    const tool = new MvMzGeneratorTool();
    tool.renderInto(host, null);
    assert.ok(host.querySelector('.rr-mvmz-link-btn'), 'Link Directory button renders');
    assert.ok(host.querySelector('.rr-mvmz-canvas-face'), 'Face preview canvas renders');
    assert.ok(host.querySelector('.rr-mvmz-canvas-tv'), 'Walk sheet preview canvas renders');
    assert.ok(host.querySelector('.rr-mvmz-canvas-sv'), 'Battler preview canvas renders');
    tool.detach();
});
