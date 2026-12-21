'use strict';
// The Forge's generators on the Steam Workshop (src/steam/WorkshopItems.js): animations, Effekseer effects and
// sounds share as designs like characters and props, each under its own Type tag; an animation carries the
// texture files its recipe names, and a subscribed one brings them into the project without overwriting another.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const Items = require('../src/steam/WorkshopItems.js');

function tempDir(t) {
    // The system's temp folder, as every test's: a folder under the home folder is not on a CI machine.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-workshop-kinds-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function writeDesign(project, kind, name, recipe) {
    const dir = Items.designsDir(project, kind);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify({ builder: kind, version: 1, recipe }));
    fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
}

test('each generator is a Workshop kind with its own Type tag, Forge tool and designs folder', () => {
    const expect = {
        assembly3d: ['Assembly', 'assembly-builder', 'assemblyBuilder', ['forge', 'assembly_3d']],
        animation: ['Animation', 'animation-generator', 'animationGenerator', ['forge', 'animation_generator', 'designs']],
        effekseer: ['Effect', 'effekseer-generator', 'effekseerGenerator', ['forge', 'effekseer_generator', 'designs']],
        sound: ['Sound', 'sound-effect-generator', 'soundEffectGenerator', ['forge', 'sound_effect_generator', 'designs']],
        voice: ['Voice', 'voiceover-studio', 'voiceoverStudio', ['forge', 'voiceover_studio', 'designs']],
        music: ['Music', 'music-generator', 'musicGenerator', ['forge', 'music_generator', 'designs']],
        icon: ['Icon', 'icon-generator', 'iconGenerator', ['forge', 'icon_generator', 'designs']]
    };
    for (const [kind, [tag, tool, getter, folder]] of Object.entries(expect)) {
        const k = Items.KINDS[kind];
        assert.ok(k, kind);
        assert.equal(k.tag, tag);
        assert.equal(k.tool, tool);
        assert.equal(k.getter, getter);
        assert.deepEqual(k.folder, folder);
    }
    // The tags are the ones set up in Steamworks › Workshop › Tags (Type).
    assert.deepEqual(Object.values(Items.KINDS).map(k => k.tag).sort(), ['Animation', 'Assembly', 'Character', 'Effect', 'Icon', 'Music', 'Prop', 'Sound', 'Voice']);
});

test('designs of every generator are listed for sharing', t => {
    const project = tempDir(t);
    writeDesign(project, 'animation', 'Spark', { layers: [] });
    writeDesign(project, 'effekseer', 'Burst', { recipe: 'x' });
    writeDesign(project, 'sound', 'Zap', { archetype: 'laser' });
    assert.deepEqual(Items.listDesigns(project).map(d => d.kind + '/' + d.name).sort(), ['animation/Spark', 'effekseer/Burst', 'sound/Zap']);
});

test('an animation carries its textures; added to a project, a different file of the same name is never overwritten', t => {
    const author = tempDir(t), stageRoot = tempDir(t), other = tempDir(t);
    const textures = path.join(author, ...Items.TEXTURE_FOLDER);
    fs.mkdirSync(textures, { recursive: true });
    fs.writeFileSync(path.join(textures, 'rune.png'), 'the author\'s rune');
    const recipe = {
        layers: [{ categoryId: 'shape', animationId: 'cube', keyframes: [{ params: { texture: 'rune.png' } }, { params: { texture: 'missing.png' } }] }],
        previewSingle: { categoryId: 'shape', animationId: 'cube', params: { texture: 'rune.png' } },
        textures: ['missing.png', 'rune.png']
    };
    writeDesign(author, 'animation', 'Rune Cube', recipe);
    const design = Items.listDesigns(author).find(d => d.name === 'Rune Cube');
    const staged = Items.stage(stageRoot, author, design);
    assert.equal(fs.readFileSync(path.join(staged.contentPath, 'textures', 'rune.png'), 'utf8'), 'the author\'s rune');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(staged.contentPath, 'item.json'), 'utf8')).textures, ['rune.png'], 'only files that exist');

    const item = Items.readItem(staged.contentPath);
    assert.ok(!(item instanceof Error), String(item && item.message));
    assert.deepEqual(item.textures.map(x => x.name), ['rune.png']);

    // The subscriber already has a rune.png of their own.
    const theirs = path.join(other, ...Items.TEXTURE_FOLDER);
    fs.mkdirSync(theirs, { recursive: true });
    fs.writeFileSync(path.join(theirs, 'rune.png'), 'my own rune');
    const added = Items.importItem(other, item);
    assert.equal(fs.readFileSync(path.join(theirs, 'rune.png'), 'utf8'), 'my own rune', 'theirs untouched');
    assert.equal(fs.readFileSync(path.join(theirs, 'rune 2.png'), 'utf8'), 'the author\'s rune');
    const saved = JSON.parse(fs.readFileSync(path.join(Items.designsDir(other, 'animation'), added.group, added.name + '.json'), 'utf8'));
    assert.equal(saved.recipe.layers[0].keyframes[0].params.texture, 'rune 2.png', 'the recipe follows the new name');
    assert.equal(saved.recipe.previewSingle.params.texture, 'rune 2.png');
    assert.deepEqual(saved.recipe.textures, ['missing.png', 'rune 2.png']);

    // The same texture added again is the same file: no third copy.
    Items.importItem(other, item);
    assert.deepEqual(fs.readdirSync(theirs).sort(), ['rune 2.png', 'rune.png']);
});

test('a subscribed animation cannot bring a file from outside its textures folder or of another kind', t => {
    const folder = tempDir(t);
    fs.mkdirSync(path.join(folder, 'textures'));
    fs.writeFileSync(path.join(folder, 'textures', 'ok.png'), 'ok');
    fs.writeFileSync(path.join(folder, 'textures', 'run.js'), 'code');
    fs.writeFileSync(path.join(folder, 'secret.png'), 'outside');
    fs.writeFileSync(path.join(folder, 'item.json'), JSON.stringify({
        format: Items.FORMAT, version: 1, kind: 'animation', name: 'Odd',
        record: { builder: 'animation', version: 1, recipe: { layers: [] } },
        textures: ['ok.png', '../secret.png', 'run.js', '.hidden.png', 'a/b.png', 'C:x.png', 'ok.png']
    }));
    const item = Items.readItem(folder);
    assert.ok(!(item instanceof Error));
    assert.deepEqual(item.textures.map(x => x.name), ['ok.png']);
    for (const bad of ['../x.png', 'a\\b.png', '.png', 'x.exe', 'x.js', ' x.png', 'x\u0000.png']) assert.equal(Items.textureName(bad), '', bad);
    assert.equal(Items.textureName('Rune Stone (blue).webm'), 'Rune Stone (blue).webm');
});

test('an effect carries its custom textures from effects/Texture the same way', t => {
    const author = tempDir(t), stageRoot = tempDir(t), other = tempDir(t);
    fs.mkdirSync(path.join(author, 'effects', 'Texture'), { recursive: true });
    fs.writeFileSync(path.join(author, 'effects', 'Texture', 'glow.png'), 'author glow');
    fs.writeFileSync(path.join(author, 'effects', 'Texture', 'moon.jpg'), 'author moon');
    const recipe = {
        layers: [{ effect: 'geometric', keyframes: [{ frame: 0, values: { customTex: 'glow.png', size: 3 } }] },
                 { effect: 'interface', keyframes: [{ frame: 0, values: { p1tex: 'moon.jpg', p2tex: '', label: 'glow.png' } }] }],
        textureFiles: ['glow.png', 'moon.jpg']
    };
    writeDesign(author, 'effekseer', 'Glow', recipe);
    const staged = Items.stage(stageRoot, author, Items.listDesigns(author)[0]);
    const item = Items.readItem(staged.contentPath);
    assert.deepEqual(item.textures.map(x => x.name).sort(), ['glow.png', 'moon.jpg']);
    fs.mkdirSync(path.join(other, 'effects', 'Texture'), { recursive: true });
    fs.writeFileSync(path.join(other, 'effects', 'Texture', 'glow.png'), 'their glow');
    const added = Items.importItem(other, item);
    const saved = JSON.parse(fs.readFileSync(path.join(Items.designsDir(other, 'effekseer'), added.group, added.name + '.json'), 'utf8'));
    assert.equal(saved.recipe.layers[0].keyframes[0].values.customTex, 'glow-2.png', 'no space: the effect generator takes letters, digits, _ . - only');
    assert.equal(saved.recipe.layers[1].keyframes[0].values.p1tex, 'moon.jpg');
    assert.equal(saved.recipe.layers[1].keyframes[0].values.label, 'glow.png', 'only texture params follow a rename');
    assert.deepEqual(saved.recipe.textureFiles, ['glow-2.png', 'moon.jpg']);
    assert.equal(fs.readFileSync(path.join(other, 'effects', 'Texture', 'glow.png'), 'utf8'), 'their glow');
    assert.equal(Items.textureName('clip.webm', 'effekseer'), '', 'an effect takes pictures only');
    assert.equal(Items.textureName('my glow.png', 'effekseer'), '', 'nor a name its generator would refuse');
});

test('a piece of music carries its take (a FLAC over 8 MB too); added twice, the second copy gets its own file', t => {
    const author = tempDir(t), stageRoot = tempDir(t), other = tempDir(t);
    const audio = path.join(author, 'forge', 'music_generator', 'audio');
    fs.mkdirSync(audio, { recursive: true });
    fs.writeFileSync(path.join(audio, 'take-abc123.flac'), Buffer.alloc(9 * 1024 * 1024, 7));
    writeDesign(author, 'music', 'Boss Theme', { model: 'yue2', prompt: 'boss battle', audio: 'take-abc123.flac' });
    const design = Items.listDesigns(author).find(d => d.kind === 'music');
    const staged = Items.stage(stageRoot, author, design);
    assert.equal(fs.statSync(path.join(staged.contentPath, 'textures', 'take-abc123.flac')).size, 9 * 1024 * 1024);
    const item = Items.readItem(staged.contentPath);
    assert.equal(item.textures.length, 1);
    Items.importItem(other, item);
    const otherAudio = path.join(other, 'forge', 'music_generator', 'audio');
    fs.writeFileSync(path.join(otherAudio, 'take-abc123.flac'), 'a different take');
    const second = Items.importItem(other, Items.readItem(staged.contentPath));
    const record = JSON.parse(fs.readFileSync(path.join(Items.designsDir(other, 'music'), Items.IMPORT_GROUP, second.name + '.json'), 'utf8'));
    assert.equal(record.recipe.audio, 'take-abc123-2.flac');
    assert.equal(fs.statSync(path.join(otherAudio, 'take-abc123-2.flac')).size, 9 * 1024 * 1024);
    assert.equal(Items.textureName('../x.flac', 'music'), '');
    assert.equal(Items.textureName('take-abc.mp3', 'music'), '');
});

test('Workshop Share and From the Workshop tabs group Forge designs into their respective category sections', () => {
    const vm = require('node:vm');
    global.RRWorkshopItems = Items;
    global.window = {};
    try {
        const ForgeWorkshop = require('../src/forge/Workshop/WorkshopTool.js');
        const ws = new ForgeWorkshop();
        ws._t = s => s;

        const designs = [
            { kind: 'project', name: 'My RPG' },
            { kind: 'character3d', name: 'Hero' },
            { kind: 'character3d', name: 'Mage' },
            { kind: 'prop3d', name: 'Elevator' },
            { kind: 'assembly3d', name: 'Starship' },
            { kind: 'music', name: 'Boss Theme' },
            { kind: 'voice', name: 'Innkeeper' },
            { kind: 'icon', name: 'Fire Sword' }
        ];
        const plugins = [
            { kind: 'plugin', scope: 'game', name: 'DayNight' },
            { kind: 'plugin', scope: 'editor', name: 'MapCount' }
        ];
        const shareSections = ws._shareSections(designs, plugins);
        assert.deepEqual(
            shareSections.map(s => [s.id, s.heading, s.items.length, !!s.compact]),
            [
                ['project', 'Project', 1, false],
                ['character3d', 'Characters', 2, false],
                ['prop3d', 'Props', 1, false],
                ['assembly3d', 'Assemblies', 1, false],
                ['voice', 'Voices', 1, false],
                ['music', 'Music', 1, false],
                ['icon', 'Icons', 1, false],
                ['plugin-game', 'Game Plugins', 1, true],
                ['plugin-editor', 'Editor Plugins', 1, true]
            ]
        );

        const subSections = ws._subscribedSections([
            { item: { id: '1' }, info: {}, read: { kind: 'music', name: 'Track' } },
            { item: { id: '2' }, info: {}, read: { kind: 'project', name: 'Sample' } },
            { item: { id: '3' }, info: {}, read: { kind: 'plugin', scope: 'editor', name: 'Helper' } },
            { item: { id: '4' }, info: {}, read: { kind: 'animation', name: 'Slash' } },
            { item: { id: '5' }, info: {}, read: null }
        ]);
        assert.deepEqual(
            subSections.map(s => [s.id, s.heading, s.items.length]),
            [
                ['project', 'Projects', 1],
                ['animation', 'Animations', 1],
                ['music', 'Music', 1],
                ['plugin-editor', 'Editor Plugins', 1],
                ['other', 'Other', 1]
            ]
        );
    } finally {
        delete global.RRWorkshopItems;
        delete global.window;
    }

    const sb = { globalThis: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'I18nReviewedTranslations.js'), 'utf8'), sb);
    for (const key of ['Projects', 'Icons']) {
        for (const [loc, map] of Object.entries(sb.globalThis.RR_REVIEWED_TRANSLATIONS.text)) {
            assert.ok(typeof map[key] === 'string' && map[key].length > 0, `${loc}: missing ${key}`);
        }
    }
});

test('a voice design carries its preview sample audio through stage, readItem, audioFile, and importItem', t => {
    const author = tempDir(t), stageRoot = tempDir(t), other = tempDir(t);
    const samplesDir = path.join(author, 'forge', 'voiceover_studio', 'samples');
    fs.mkdirSync(samplesDir, { recursive: true });
    fs.writeFileSync(path.join(samplesDir, 'sample-innkeeper-a1b2c3.ogg'), Buffer.from('OggS-author-voice-sample'));
    writeDesign(author, 'voice', 'Innkeeper', { script: 'Welcome traveler!', sample: 'sample-innkeeper-a1b2c3.ogg' });

    const design = Items.listDesigns(author).find(d => d.kind === 'voice' && d.name === 'Innkeeper');
    const staged = Items.stage(stageRoot, author, design);
    assert.ok(fs.existsSync(path.join(staged.contentPath, 'textures', 'sample-innkeeper-a1b2c3.ogg')), 'voice sample staged');

    const item = Items.readItem(staged.contentPath);
    assert.ok(!(item instanceof Error), String(item && item.message));
    assert.equal(Items.audioFile(item), path.join(staged.contentPath, 'textures', 'sample-innkeeper-a1b2c3.ogg'));

    // Conflict-safe import when subscriber already has a different sample of the same name.
    const otherSamples = path.join(other, 'forge', 'voiceover_studio', 'samples');
    fs.mkdirSync(otherSamples, { recursive: true });
    fs.writeFileSync(path.join(otherSamples, 'sample-innkeeper-a1b2c3.ogg'), Buffer.from('OggS-other-voice'));
    const added = Items.importItem(other, item);
    const saved = JSON.parse(fs.readFileSync(path.join(Items.designsDir(other, 'voice'), added.group, added.name + '.json'), 'utf8'));
    assert.equal(saved.recipe.sample, 'sample-innkeeper-a1b2c3-2.ogg');
    assert.equal(fs.readFileSync(path.join(otherSamples, 'sample-innkeeper-a1b2c3-2.ogg'), 'utf8'), 'OggS-author-voice-sample');

    // Reject unsafe voice sample names.
    assert.equal(Items.textureName('../evil.ogg', 'voice'), '');
    assert.equal(Items.textureName('random.ogg', 'voice'), '');
    assert.equal(Items.textureName('sample-bad.exe', 'voice'), '');
});

test('Workshop in-app Browse categories, audio audition helpers, and SteamBridge browse/download API are wired', () => {
    const Steam = require('../src/steam/SteamBridge.js');
    assert.equal(typeof Steam.browse, 'function');
    assert.equal(typeof Steam.itemState, 'function');
    assert.equal(typeof Steam.ensureDownloaded, 'function');
    assert.deepEqual(Steam.BROWSE_SORTS, { popular: 0, recent: 1, trending: 3, search: 11, subscribed: 12, updated: 19 });

    global.RRWorkshopItems = Items;
    global.window = {};
    try {
        const ForgeWorkshop = require('../src/forge/Workshop/WorkshopTool.js');
        const cats = ForgeWorkshop.browseCategories().map(c => c.tag);
        assert.deepEqual(cats, ['', 'Project', 'Character', 'Prop', 'Assembly', 'Animation', 'Effect', 'Sound', 'Voice', 'Music', 'Icon', 'Game Plugin', 'Editor Plugin']);

        const ws = new ForgeWorkshop();
        assert.equal(ws._tagsAreAudio(['Music']), true);
        assert.equal(ws._tagsAreAudio(['Sound']), true);
        assert.equal(ws._tagsAreAudio(['Voice']), true);
        assert.equal(ws._tagsAreAudio(['Prop']), false);
        assert.equal(ws._tagsAreAudio(['Character']), false);

        assert.equal(ws._canPlayRead({ kind: 'sound' }), true);
        assert.equal(ws._canPlayRead({ kind: 'music', textures: [{ name: 'take-1.flac', file: '/tmp/take-1.flac' }] }), true);
        assert.equal(ws._canPlayRead({ kind: 'voice', textures: [{ name: 'sample-a.ogg', file: '/tmp/sample-a.ogg' }] }), true);
        assert.equal(ws._canPlayRead({ kind: 'voice', textures: [] }), false);
        assert.equal(ws._canPlayRead({ kind: 'prop3d', textures: [] }), false);

        // detach() stops any active preview playback cleanly.
        let stopped = false, aborted = false;
        const fakeBtn = { disabled: true, textContent: '', classList: { remove() {} } };
        ws._playing = { id: '42', btn: fakeBtn, abort: { abort() { aborted = true; } }, source: { stop() { stopped = true; }, disconnect() {} } };
        ws.detach();
        assert.equal(ws._playing, null);
        assert.equal(stopped, true);
        assert.equal(aborted, true);
        assert.equal(fakeBtn.disabled, false);
    } finally {
        delete global.RRWorkshopItems;
        delete global.window;
    }

    const sfxSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'SoundEffectGenerator.js'), 'utf8');
    assert.match(sfxSource, /static async renderRecipeBuffer\(raw\)/);
});

test('an assembly3d design stages, reads, and imports cleanly into the Workshop group and exposes openDesign', t => {
    const author = tempDir(t), stageRoot = tempDir(t), other = tempDir(t);
    const recipe = { kind: 'assembly', version: 1, parts: [{ id: 'p1', name: 'Hull', block: 'fuselage', pos: [0, 1, 0], rot: [0, 0, 0], scale: [1.5, 0.8, 2.6] }] };
    writeDesign(author, 'assembly3d', 'Star Cruiser', recipe);
    const design = Items.listDesigns(author).find(d => d.kind === 'assembly3d' && d.name === 'Star Cruiser');
    assert.ok(design, 'assembly3d design listed');
    const staged = Items.stage(stageRoot, author, design);
    assert.ok(fs.existsSync(staged.previewPath), 'assembly preview staged');
    const item = Items.readItem(staged.contentPath);
    assert.ok(!(item instanceof Error), String(item && item.message));
    assert.equal(item.kind, 'assembly3d');
    const added = Items.importItem(other, item);
    assert.equal(added.kind, 'assembly3d');
    assert.equal(added.group, Items.IMPORT_GROUP);
    const saved = JSON.parse(fs.readFileSync(path.join(Items.designsDir(other, 'assembly3d'), added.group, added.name + '.json'), 'utf8'));
    assert.equal(saved.builder, 'assembly3d');
    assert.equal(saved.recipe.parts[0].block, 'fuselage');
    const asmSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'forge', 'Assembly3D', 'AssemblyBuilder.js'), 'utf8');
    assert.match(asmSource, /\bopenDesign\(group, name\)/, 'AssemblyBuilder exposes openDesign(group, name) for Open in Builder button');
});
