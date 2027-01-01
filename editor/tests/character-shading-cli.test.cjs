'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const cli = require('../build-scripts/build-character.cjs');

test('Runtime shading styles normalize sidecars, stamp materials, and inject into WebGL2 + WebGPU shaders', () => {
    const modelsSrc = read('runtime/reactor_3d_models.js');
    const lightSrc = read('runtime/reactor_3d_lighting.js');
    const wgpuSrc = read('runtime/reactor_3d_webgpu.js');

    // Runtime exports and material-stamp compliance
    assert.match(modelsSrc, /Reactor3D\.SHADING_STYLES = \["standard", "toon", "ps2"\];/);
    assert.match(modelsSrc, /Reactor3D\.setMaterialShading = function\(material, style\)/);
    assert.match(modelsSrc, /material\.userData\.rrShading = code;[\s\S]*?Reactor3D\.touchMaterial\(material\);/);
    assert.match(modelsSrc, /shading: this\.readModelShading\(json, spec\)/);

    // WebGL2 stylized shader injection + cache key isolation (zero cost for standard materials)
    assert.match(lightSrc, /Reactor3D\.injectStylizedShading = function\(material, shader\)/);
    assert.match(lightSrc, /Reactor3D\.injectStylizedShading\(this, shader\);/);
    assert.match(lightSrc, /\+ \(this\.userData && this\.userData\.rrShading > 0 \? "\|shade" \+ this\.userData\.rrShading : ""\)/);

    // WebGPU TSL _stylizeFn wired into both LayeredParts (mFlags.y) and standard model materials (uShading)
    assert.match(wgpuSrc, /this\._stylizeFn = Fn\(\(\[litRgb, worldPos, worldN, mode\]\) =>/);
    assert.match(wgpuSrc, /stylizeFnL\(litRgb, positionWorld, normalWorld, mFlags\.y\)/);
    assert.match(wgpuSrc, /if \(uShading && stylizeFn\)/);

    // Editor controls in both Forge Character3D and Database > 3D Models
    const c3dSrc = read('editor/src/forge/Character3D/Character3DBuilder.js');
    const db3dSrc = read('editor/src/database/Database3DEditor.js');
    assert.match(c3dSrc, /class="rr-select rr-c3d-shading"/);
    assert.match(db3dSrc, /class="r3d-shading-style"/);
    assert.match(db3dSrc, /if \(shading === 'toon' \|\| shading === 'ps2'\) json\.shading = shading;/);
});

test('build-character.cjs lists catalogs and builds/re-edits a skinned GLB + character.json + model.json headlessly', async () => {
    const shadingList = await cli.runCli(['--list', 'shading', '--json']);
    assert.deepEqual(shadingList.items.map(x => x.id), ['standard', 'toon', 'ps2']);

    const speciesList = await cli.runCli(['--list', 'species', '--json']);
    assert.ok(speciesList.items.some(x => x.id === 'human'));

    const presetsList = await cli.runCli(['--list', 'presets', '--json']);
    assert.ok(presetsList.items.length >= 10);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-char-cli-'));
    try {
        const out1 = path.join(tmpRoot, 'TestHero');
        const built = await cli.runCli([
            '--species', 'human',
            '--shading', 'toon',
            '--set', 'gender=0',
            '--set', 'hair.color=#2a1a10',
            '--atlas', '256',
            '--out', out1
        ]);
        assert.equal(built.summary.written, true);
        assert.equal(built.summary.shading, 'toon');
        assert.ok(built.summary.triangles > 500, 'builds real character geometry');
        assert.ok(built.summary.bones >= 20, 'exports full skinned skeleton');

        const glbBuf = fs.readFileSync(path.join(out1, 'TestHero.glb'));
        assert.equal(glbBuf.slice(0, 4).toString('ascii'), 'glTF', 'valid GLB header');

        const charJson = JSON.parse(fs.readFileSync(path.join(out1, 'character.json'), 'utf8'));
        assert.equal(charJson.builder, 'character3d');
        assert.equal(charJson.recipe.shading, 'toon');
        assert.equal(charJson.recipe.hair.color, '#2a1a10');

        const modelJson = JSON.parse(fs.readFileSync(path.join(out1, 'model.json'), 'utf8'));
        assert.equal(modelJson.shading, 'toon');

        // Round-trip surgical edit: load --from TestHero, change ONLY shading to ps2, verify hair.color preserved
        const out2 = path.join(tmpRoot, 'TestHeroPS2');
        const edited = await cli.runCli([
            '--from', out1,
            '--shading', 'ps2',
            '--atlas', '256',
            '--out', out2
        ]);
        assert.equal(edited.summary.shading, 'ps2');
        const charJson2 = JSON.parse(fs.readFileSync(path.join(out2, 'character.json'), 'utf8'));
        assert.equal(charJson2.recipe.hair.color, '#2a1a10', 'untouched recipe fields preserved');
        assert.equal(charJson2.recipe.shading, 'ps2');
        const modelJson2 = JSON.parse(fs.readFileSync(path.join(out2, 'model.json'), 'utf8'));
        assert.equal(modelJson2.shading, 'ps2');
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});
