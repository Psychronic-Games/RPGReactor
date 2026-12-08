/**
 * A model is its folder (owner, 2026-12-05): 3d/<name>/ holds the model file, its pictures, model.json and the
 * thumbnail side by side. Projects made before then keep source/ and textures/ inside the folder; the editor and
 * the game read both, writers write the folder itself, and flatten-model-folders moves an old project over.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const Folders = require('../src/utils/ModelFolders.js');
global.RRModelFolders = Folders;
global.RRAssetFiles = require('../src/utils/AssetFiles.js');
const Picker = require('../src/event/ModelGraphicPicker.js');

function project(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-model-folders-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const put = (relative, bytes = 'x') => {
        const at = path.join(dir, ...relative.split('/'));
        fs.mkdirSync(path.dirname(at), { recursive: true });
        fs.writeFileSync(at, bytes);
    };
    // A new model, an old one (source/ and textures/), and a group folder holding both.
    put('3d/Props/Crate/Crate.glb');
    put('3d/Props/Crate/model.json', '{}');
    put('3d/Props/Crate/thumbnail.png');
    put('3d/Props/Crate/Crate.lod1.glb');
    put('3d/Enemies/Plant/source/Plant.OBJ');
    put('3d/Enemies/Plant/textures/PLANT_CLR.jpg');
    put('3d/Enemies/Plant/textures/PLANT_NM.png');
    put('3d/Enemies/Plant/thumbnail.png');
    return { dir, put };
}

test('both layouts are models; group folders and old source/ and textures/ folders are not', t => {
    const { dir } = project(t);
    const names = Folders.modelFolders(dir).map(at => path.relative(path.join(dir, '3d'), at).split(path.sep).join('/')).sort();
    assert.deepEqual(names, ['Enemies/Plant', 'Props/Crate']);
    assert.equal(Folders.isModelFolder(path.join(dir, '3d', 'Props')), false);
    assert.equal(Folders.sourceDir(dir, 'Props/Crate'), path.join(dir, '3d', 'Props', 'Crate'));
    assert.equal(Folders.sourceDir(dir, 'Enemies/Plant'), path.join(dir, '3d', 'Enemies', 'Plant', 'source'));
    const listed = Picker.listModels(dir).map(m => [m.name, m.file, m.ext, m.texture]);
    assert.deepEqual(listed, [['Enemies/Plant', 'Plant', '.OBJ', 'PLANT_CLR.jpg'], ['Props/Crate', 'Crate', '.glb', '']],
        'the Database lists both, with an old textures/ colour map; a distance level is never the model');
});

test('a model\'s pictures never include its thumbnail; a picture is found in the folder or an old textures/', t => {
    const { dir, put } = project(t);
    assert.deepEqual(Folders.pictures(dir, 'Props/Crate'), []);
    put('3d/Props/Crate/Crate_red.png');
    assert.deepEqual(Folders.pictures(dir, 'Props/Crate'), ['Crate_red.png']);
    assert.equal(Picker.colorTextureIn(path.join(dir, '3d', 'Props', 'Crate')), 'Crate_red.png', 'the thumbnail is never a colour map');
    assert.deepEqual(Folders.pictures(dir, 'Enemies/Plant'), ['PLANT_CLR.jpg', 'PLANT_NM.png']);
    assert.equal(Folders.picturePath(dir, 'Enemies/Plant', 'PLANT_NM.png'), path.join(dir, '3d', 'Enemies', 'Plant', 'textures', 'PLANT_NM.png'));
    assert.equal(Folders.picturePath(dir, 'Enemies/Plant', 'new.png'), path.join(dir, '3d', 'Enemies', 'Plant', 'new.png'), 'a new picture goes in the model\'s folder');
});

test('a placement finds its file in either layout', t => {
    const { dir } = project(t);
    const crate = Picker.resolveModelFile(dir, { name: 'Props/Crate', file: 'Crate', ext: '.glb' });
    assert.equal(crate.filePath, path.join(dir, '3d', 'Props', 'Crate', 'Crate.glb'));
    const plant = Picker.resolveModelFile(dir, { name: 'Enemies/Plant', file: 'Plant', ext: '.OBJ' });
    assert.equal(plant.filePath, path.join(dir, '3d', 'Enemies', 'Plant', 'source', 'Plant.OBJ'));
    const swapped = Picker.resolveModelFile(dir, { name: 'Props/Crate', file: 'Old', ext: '.fbx' });
    assert.equal(swapped.file, 'Crate', 'a file no longer there: the folder\'s own model');
});

test('flatten moves an old folder over and keeps a file whose name is taken; the Demo is moved over', t => {
    const { dir, put } = project(t);
    put('3d/Enemies/Plant/textures/thumbnail.png', 'a texture of that name');
    const folder = path.join(dir, '3d', 'Enemies', 'Plant');
    const result = Folders.flatten(folder);
    assert.deepEqual(result.moved.sort(), ['source/Plant.OBJ', 'textures/PLANT_CLR.jpg', 'textures/PLANT_NM.png']);
    assert.deepEqual(result.kept, ['textures/thumbnail.png']);
    assert.equal(fs.existsSync(path.join(folder, 'source')), false, 'the emptied source/ is taken away');
    assert.equal(fs.existsSync(path.join(folder, 'textures', 'thumbnail.png')), true);
    assert.equal(Picker.resolveModelFile(dir, { name: 'Enemies/Plant', file: 'Plant', ext: '.OBJ' }).filePath, path.join(folder, 'Plant.OBJ'));

    const demo = path.join(repoRoot, 'template', 'Demo');
    if (!fs.existsSync(path.join(demo, '3d'))) return;
    const old = Folders.modelFolders(demo).filter(at => ['source', 'textures'].some(sub => fs.existsSync(path.join(at, sub))));
    assert.deepEqual(old.map(at => path.relative(demo, at)), [], 'the Demo uses the new layout');
});

test('the game reads both layouts: the model\'s folder first, a place known to hold the file before others', () => {
    global.self = global;
    global.window = global;
    require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const known = R.gameFileKnown;
    try {
        R.gameFileKnown = () => null;
        assert.deepEqual(R.modelUrls('Props/Crate', '.glb', 'Crate'), ['3d/Props/Crate/Crate.glb', '3d/Props/Crate/source/Crate.glb', '3d/source/Crate.glb']);
        R.gameFileKnown = url => url === '3d/Enemies/Plant/source/Plant.OBJ' ? true : url.startsWith('3d/Enemies/Plant/Plant') ? false : null;
        assert.equal(R.modelUrls('Enemies/Plant', '.OBJ', 'Plant')[0], '3d/Enemies/Plant/source/Plant.OBJ', 'an old project asks for no file that is not there');
        R.gameFileKnown = url => url === '3d/Enemies/Plant/textures/a.png';
        assert.equal(R.modelTextureDir('Enemies/Plant', 'a.png'), '3d/Enemies/Plant/textures/');
        assert.equal(R.modelTextureDir('Props/Crate', 'b.png'), '3d/Props/Crate/');
    } finally {
        R.gameFileKnown = known;
    }
    assert.deepEqual(R.pictureUrls('3d/Props/Crate/', 'a.png'), ['3d/Props/Crate/a.png', '3d/Props/Crate/textures/a.png']);
    assert.deepEqual(R.pictureUrls('3d/Enemies/Plant/source/', 'a.png'), ['3d/Enemies/Plant/textures/a.png', '3d/Enemies/Plant/source/a.png']);
});

test('writers write the model\'s folder itself', () => {
    const read = relative => fs.readFileSync(path.join(repoRoot, 'editor', 'src', ...relative.split('/')), 'utf8');
    assert.match(read('ResourceManager.js'), /const sourceDirectory = stagingDirectory;/, 'an imported model');
    assert.match(read('forge/Character3D/Character3DBuilder.js'), /file = path\.join\(folder, name \+ '\.glb'\);\n\s*if \(typeof RRModelFolders !== 'undefined' && fs\.existsSync\(path\.join\(folder, 'source'\)\)\) RRModelFolders\.flatten\(folder\);/);
    assert.match(read('forge/Props/SpaceProp.js'), /file = path\.join\(folder, clean \+ '\.glb'\);/);
    assert.match(read('forge/Props/PropBuilder.js'), /file = path\.join\(folder, name \+ '\.glb'\);/);
    assert.ok(read('database/ModelVariantsPanel.js').includes("path: `3d/${String(modelName).replace(/\\\\/g, '/')}`,"), 'a variant\'s picture');
});
