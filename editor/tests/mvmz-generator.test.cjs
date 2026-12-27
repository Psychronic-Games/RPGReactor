/**
 * MV/MZ Generator Directory Linker & Compositor (Forge tool), over made-up parts named and drawn like RPG Maker's:
 * - Filenames, linked folders (letter case, links out of the folder, unreadable ones), draw order, colour slots
 * - The tool itself: previews, what stays put on a click, saving into the project, closing while pictures load
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { PNG } = require('pngjs');

const editorRoot = path.resolve(__dirname, '..');
const Catalog = require('../src/forge/MvMzGenerator/MvMzGeneratorCatalog.js');
const { createDocument } = require('./helpers/card-dom.cjs');

const SKIN = [249, 193, 157], HAIR = [252, 203, 10], WHITE = [255, 255, 255];

/** A picture `draw(x, y)` gives the [r, g, b] of, or nothing where it is clear. */
function picture(width, height, draw) {
    const png = new PNG({ width, height });
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const color = draw(x, y);
        if (color) png.data.set([...color, 255], (y * width + x) * 4);
    }
    return PNG.sync.write(png);
}

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-mvmz-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function write(root, files) {
    for (const [name, data] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), data);
    }
}

test('part filenames: a face layer has a cell and a colour slot, the other sheets a mask', () => {
    const parse = Catalog.parsePartFilename;
    assert.deepEqual(parse('FG_FrontHair_p01_c1_m003.png'), {
        prefix: 'FG', layerName: 'FrontHair', category: 'FrontHair', partNumber: '01', cell: 1, slot: 'hair', isMask: false
    });
    assert.deepEqual(parse('FG_Eyes_p02_c2.png'), {
        prefix: 'FG', layerName: 'Eyes', category: 'Eyes', partNumber: '02', cell: 2, slot: '', isMask: false
    });
    assert.deepEqual(parse('TV_RearHair2_p12.png'), {
        prefix: 'TV', layerName: 'RearHair2', category: 'RearHair', partNumber: '12', cell: 0, slot: '', isMask: false
    });
    assert.equal(parse('TV_RearHair2_p12_c.png').isMask, true);
    assert.equal(parse('SV_body_p01.png').category, 'Body');
    assert.equal(parse('icon_Clothing_p05.png').prefix, 'icon');
    assert.equal(parse('readme.txt'), null);
});

test('the coloured face layers (_m###) are drawn, and each sheet part finds its mask', t => {
    const dir = tempDir(t);
    write(dir, {
        'Face/Female/FG_Body_p01_c1_m001.png': '', 'Face/Female/FG_Eyes_p01_c1_m002.png': '', 'Face/Female/FG_Eyes_p01_c2.png': '',
        'Face/Female/FG_FrontHair_p01_c1_m003.png': '', 'TV/Female/TV_Body_p01.png': '', 'TV/Female/TV_Body_p01_c.png': '',
        'Variation/Female/icon_FrontHair_p01.png': ''
    });
    const catalog = Catalog.scanDirectories([dir], fs, path);
    assert.equal(catalog.sources[0].partCount, 5, 'a mask is not a layer of its own');
    const pick = { Body: '0:01', Eyes: '0:01', FrontHair: '0:01' };
    assert.deepEqual(Catalog.buildCompositePlan(catalog, 'Female', pick, 'Face').map(l => [l.layerName, l.cell, l.slot]),
        [['Body', 1, 'skin'], ['Eyes', 2, ''], ['Eyes', 1, 'eyes'], ['FrontHair', 1, 'hair']]);
    const walk = Catalog.buildCompositePlan(catalog, 'Female', pick, 'TV');
    assert.deepEqual(walk.map(l => path.basename(l.maskPath)), ['TV_Body_p01_c.png']);
    assert.ok(catalog.bodies.Female.FrontHair[0].iconPath.endsWith('icon_FrontHair_p01.png'));
});

test('folders are found in any letter case, and packs with the same part numbers stay apart', t => {
    const dir = tempDir(t);
    // As RPG Maker MZ installs it; Linux tells `generator` from `Generator`.
    write(dir, {
        'RPG Maker MZ/generator/Face/Female/FG_FrontHair_p01_c1_m003.png': '',
        'Pack/face/female/FG_FrontHair_p01_c1_m003.png': ''
    });
    const mz = path.join(dir, 'RPG Maker MZ'), pack = path.join(dir, 'Pack');
    assert.equal(Catalog.resolveGeneratorRoot(mz, fs, path), path.join(mz, 'generator'));
    assert.equal(Catalog.resolveGeneratorRoot(pack, fs, path), pack);
    assert.equal(Catalog.resolveGeneratorRoot(path.join(dir, 'Nowhere'), fs, path), null);
    const catalog = Catalog.scanDirectories([mz, pack, path.join(dir, 'Nowhere')], fs, path);
    assert.deepEqual(catalog.sources.map(s => [s.kind, s.valid, s.partCount]), [['MZ', true, 1], ['Custom', true, 1], ['Missing', false, 0]]);
    assert.deepEqual(catalog.bodies.Female.FrontHair.map(p => p.id), ['0:01', '1:01']);
});

test('a scan stays in the linked folder and gets past what it cannot read', t => {
    const dir = tempDir(t);
    write(dir, { 'Outside/FG_Nose_p01_c1_m001.png': '', 'Pack/Face/Male/FG_Nose_p02_c1_m001.png': '', 'Pack/Face/Kid/FG_Nose_p03_c1_m001.png': '' });
    fs.mkdirSync(path.join(dir, 'Pack/Face/Male/FG_Nose_p04_c1_m001.png'));
    fs.symlinkSync(path.join(dir, 'Outside'), path.join(dir, 'Pack/Face/Female'), 'junction');
    const locked = { ...fs, readdirSync: (at, options) => { if (path.basename(at) === 'Kid') throw new Error('EACCES'); return fs.readdirSync(at, options); } };
    const { bodies } = Catalog.scanDirectories([path.join(dir, 'Pack')], locked, path);
    assert.deepEqual([bodies.Female.Nose.length, bodies.Male.Nose.map(p => p.partNumber), bodies.Kid.Nose.length], [0, ['02'], 0]);
});

test('layers are drawn in RPG Maker\'s order, the back half of a split part behind the body', t => {
    const dir = tempDir(t);
    const split = ['FrontHair', 'AccA', 'AccB', 'Body', 'Ears', 'Glasses', 'BeastEars', 'Beard', 'Cloak', 'Wing', 'Tail'];
    const names = split.flatMap(name => [`${name}1`, `${name}2`]).concat('RearHair1', 'RearHair2', 'Clothing1', 'Clothing2', 'FacialMark');
    for (const [prefix, folder] of [['FG', 'Face'], ['TV', 'TV'], ['SV', 'SV'], ['TVD', 'TVD']]) {
        write(dir, Object.fromEntries(names.map(name => [`${folder}/Male/${prefix}_${name}_p01${prefix === 'FG' ? '_c1' : ''}.png`, ''])));
    }
    const catalog = Catalog.scanDirectories([dir], fs, path);
    const all = Object.fromEntries(split.concat('RearHair', 'Clothing', 'FacialMark').map(name => [name, '0:01']));
    for (const kind of Object.keys(Catalog.SHEET_KINDS)) {
        const order = Catalog.buildCompositePlan(catalog, 'Male', all, kind).map(l => l.layerName);
        const over = (front, back) => assert.ok(order.indexOf(front) > order.indexOf(back), `${kind}: ${front} over ${back} in ${order}`);
        assert.equal(order.length, names.length);
        for (const name of split) over('Body1', `${name}2`);
        over('FrontHair1', 'RearHair1');
        for (const front of ['Clothing1', 'Clothing2', 'FacialMark', 'Glasses1', 'BeastEars1', 'Beard1', 'Ears1', 'AccA1', 'AccB1', 'Cloak1']) over(front, 'Body1');
        over('Clothing1', 'Clothing2');
        over('AccB1', 'FrontHair1');
    }
    const face = Catalog.buildCompositePlan(catalog, 'Male', all, 'Face').map(l => l.layerName);
    assert.ok(face.indexOf('RearHair2') < face.indexOf('Body1'));
});

test('of one layer the first cell is in front, and a recolourable copy covers the plain one', t => {
    const dir = tempDir(t);
    write(dir, Object.fromEntries(['c3_m007', 'c1_m008', 'c1', 'c2', 'c4'].map(end => [`Face/Kid/FG_Clothing2_p01_${end}.png`, ''])));
    const plan = Catalog.buildCompositePlan(Catalog.scanDirectories([dir], fs, path), 'Kid', { Clothing: '0:01' }, 'Face');
    assert.deepEqual(plan.map(l => `${l.cell}${l.slot}`), ['4', '3clothing', '2', '1', '1clothing2']);
});

test('a colour keeps the shading and leaves what the mask does not mark', () => {
    // Body light, body dark, outline (white in the mask), hair, a stray near the eyes' blue, clear.
    const art = [240, 230, 220, 255, 120, 80, 60, 255, 20, 10, 10, 255, 250, 210, 60, 255, 40, 60, 200, 255, 0, 0, 0, 0];
    const mask = new Uint8ClampedArray([...SKIN, 255, ...SKIN, 255, ...WHITE, 255, ...HAIR, 255, 0x13, 0x80, 0xf8, 255, ...SKIN, 255]);
    const paint = colors => { const pixels = new Uint8ClampedArray(art); return { slots: Catalog.recolorPixels(pixels, { mask }, colors), pixels: [...pixels] }; };

    assert.deepEqual(paint({}).pixels, art, 'with no colour chosen a part is as drawn');
    const { pixels, slots } = paint({ skin: '#2050c0' });
    assert.deepEqual([...slots].sort(), ['hair', 'skin']);
    assert.ok(pixels[2] > pixels[0] && pixels[6] > pixels[4], 'both skin pixels turn blue');
    assert.ok(pixels[0] > pixels[4], 'the light one stays the lighter one');
    assert.deepEqual(pixels.slice(8), art.slice(8), 'the outline, hair, stray and clear pixels are as drawn');

    const eyes = new Uint8ClampedArray([0x2c, 0x80, 0xcb, 255, 0x13, 0x80, 0xf8, 255]);
    const iris = new Uint8ClampedArray([90, 90, 90, 255, 90, 90, 90, 255]);
    Catalog.recolorPixels(iris, { mask: eyes }, { eyes: '#00ff00' });
    assert.deepEqual([...iris.slice(0, 4)], [...iris.slice(4)], 'a near miss follows the slot its mask uses');

    const face = new Uint8ClampedArray(art);
    assert.deepEqual([...Catalog.recolorPixels(face, { slot: 'hair' }, { hair: '#ff0000' })], ['hair']);
    assert.ok(face[4] > face[5], 'a face layer is recoloured whole');
});

test('saved names: one $, no reserved or empty name', () => {
    const name = Catalog.sheetFilename;
    assert.equal(name('Actor_Gen', 'Face'), 'Actor_Gen.png');
    assert.equal(name('Actor_Gen', 'TV'), '$Actor_Gen.png');
    assert.equal(name('$Hero', 'TV'), '$Hero.png');
    assert.equal(name('!$$Hero.png', 'TVD'), '$Hero_Damage.png');
    assert.equal(name('../a b/c', 'SV'), '_a_b_c.png');
    assert.equal(name('勇者', 'Face'), '勇者.png');
    for (const bad of ['', '  ', '...', '$', 'CON', 'nul.png', 'Lpt1', '$aux']) assert.equal(name(bad, 'TV'), '', bad);
});

test('linked directory persistence deduplicates and sanitizes paths', () => {
    const bag = new Map();
    const storage = { getItem: k => bag.get(k) ?? null, setItem: (k, v) => bag.set(k, v) };
    assert.deepEqual(Catalog.loadLinkedDirs(storage), []);
    Catalog.saveLinkedDirs([' /a/Gen ', '/b/Gen', '/a/Gen', ''], storage);
    assert.deepEqual(Catalog.loadLinkedDirs(storage), ['/a/Gen', '/b/Gen']);
});

/** Canvases, pictures and dialogs for the tool, with real pixels. */
function openTool(t, { linked = [], mode, project = null, answers = {}, atomic } = {}) {
    const dom = createDocument();
    const said = [], held = [];
    const world = { said, held, hold: false, writes: 0 };
    const surface = canvas => {
        const size = canvas.width * canvas.height * 4;
        if (canvas.pixels?.length !== size) canvas.pixels = new Uint8ClampedArray(size);
        return canvas.pixels;
    };
    const context = canvas => ({
        clearRect() { surface(canvas).fill(0); },
        putImageData(image) { surface(canvas).set(image.data); },
        getImageData: () => ({ data: new Uint8ClampedArray(surface(canvas)) }),
        drawImage(from, dx, dy) {
            const source = from.pixels || surface(from), target = surface(canvas);
            for (let y = 0; y < from.height; y++) for (let x = 0; x < from.width; x++) {
                const at = (y * from.width + x) * 4, tx = x + dx, ty = y + dy;
                if (source[at + 3] && tx >= 0 && ty >= 0 && tx < canvas.width && ty < canvas.height) target.set(source.subarray(at, at + 4), (ty * canvas.width + tx) * 4);
            }
        }
    });
    const createElement = dom.document.createElement.bind(dom.document);
    const withCanvas = element => {
        element.getContext = () => context(element);
        element.toDataURL = () => {
            const png = new PNG({ width: element.width, height: element.height });
            png.data.set(surface(element));
            return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
        };
        return element;
    };
    dom.document.createElement = tag => (tag === 'canvas' ? withCanvas(createElement(tag)) : createElement(tag));
    const bag = new Map([[Catalog.STORAGE_KEY, JSON.stringify(linked)]]);
    const storage = { getItem: k => bag.get(k) ?? null, setItem: (k, v) => bag.set(k, v) };
    const say = kind => async (message, options) => { said.push([kind, message, options]); return answers[kind]; };
    if (mode) dom.window.RPGReactorHost = { mode };
    dom.window.RRWriteFileAtomicSync = atomic || ((io, file, data) => { world.writes++; io.writeFileSync(file, data); });
    const Tool = vm.runInNewContext(`${fs.readFileSync(path.join(editorRoot, 'src/forge/MvMzGenerator/MvMzGeneratorTool.js'), 'utf8')}\nMvMzGeneratorTool;`, {
        window: dom.window, document: dom.document, console: { ...console, error() {} }, require, Buffer, Uint8ClampedArray,
        ImageData: class { constructor(data) { this.data = data; } },
        Image: class {
            set src(url) {
                const load = () => {
                    try {
                        const png = PNG.sync.read(fs.readFileSync(require('node:url').fileURLToPath(url)));
                        Object.assign(this, { width: png.width, height: png.height, pixels: new Uint8ClampedArray(png.data) });
                    } catch { this.onerror(); return; }
                    this.onload();
                };
                if (world.hold) held.push(load); else setImmediate(load);
            }
        },
        RRAssetFiles: { toUrl: file => require('node:url').pathToFileURL(file).href },
        RRDialog: { alert: say('alert'), confirm: say('confirm') },
        RRFolderPicker: { pick: async options => { said.push(['pick', options.title]); return answers.pick; } },
        globalThis: { RRMvMzGeneratorCatalog: { ...Catalog, loadLinkedDirs: () => Catalog.loadLinkedDirs(storage), saveLinkedDirs: dirs => Catalog.saveLinkedDirs(dirs, storage) } }
    });
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const tool = new Tool();
    // The previews come from the page's markup, not from createElement.
    const find = tool._find.bind(tool);
    tool._find = selector => { const element = find(selector); return element?.tagName === 'CANVAS' && !element.pixels ? withCanvas(element) : element; };
    tool.renderInto(host, project && { getCurrentProject: () => ({ path: project }) });
    t.after(() => tool.detach());
    return Object.assign(world, { tool, host, storage });
}

const pixel = (png, x, y) => [...png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)];

/** A pack whose folder has the characters a file URL has to escape. */
function samplePack(t) {
    const dir = path.join(tempDir(t), 'Pack #1 100%');
    write(dir, {
        'Face/Female/FG_Body_p01_c1_m001.png': picture(144, 144, (x, y) => y > 72 && [230, 190, 160]),
        'Face/Female/FG_Ears_p01_c1_m001.png': picture(160, 160, (x, y) => x === 80 && y === 8 && [200, 160, 140]),
        'TV/Female/TV_Body_p01.png': picture(144, 192, () => [230, 190, 160]),
        'TV/Female/TV_Body_p01_c.png': picture(144, 192, x => (x < 72 ? SKIN : WHITE)),
        'TVD/Female/TVD_Body_p01.png': picture(144, 48, (x, y) => [x, y, 0]),
        'Face/Female/FG_Wing_p01_c1.png': picture(144, 144, () => null),
        'Face/Female/FG_Wing_p02_c1.png': picture(144, 144, () => null)
    });
    return dir;
}

test('saving writes each sheet into the open project, the downed one with a row for every direction', async t => {
    const project = tempDir(t);
    const { tool, host, said } = openTool(t, { linked: [samplePack(t)], project });
    await tool.refreshPreviews();
    assert.deepEqual(host.querySelectorAll('.rr-mvmz-export').map(b => [b.dataset.sheet, b.disabled]), [['Face', false], ['TV', false], ['SV', true], ['TVD', false]]);
    for (const kind of ['Face', 'TV', 'TVD']) await tool.exportSheet(kind);
    assert.deepEqual(said, []);
    const read = file => PNG.sync.read(fs.readFileSync(path.join(project, 'img', file)));

    const face = read('faces/Actor_Gen.png');
    assert.deepEqual([face.width, face.height], [144, 144]);
    assert.deepEqual(pixel(face, 72, 0), [200, 160, 140, 255], 'a 160px part is centred, not squeezed');
    assert.deepEqual([read('characters/$Actor_Gen.png').width, read('characters/$Actor_Gen.png').height], [144, 192]);
    const downed = read('characters/$Actor_Gen_Damage.png');
    assert.deepEqual([downed.width, downed.height], [144, 192]);
    for (let row = 0; row < 4; row++) assert.deepEqual(pixel(downed, 100, row * 48 + 20), [100, 20, 0, 255], `row ${row}`);
    assert.match(host.querySelector('.rr-mvmz-status').textContent, /\$Actor_Gen_Damage\.png.*img\/characters\//);
});

test('saving asks before it replaces a file, and says what went wrong', async t => {
    const project = tempDir(t), pack = samplePack(t), answers = { confirm: false };
    const world = openTool(t, { linked: [pack], project, answers });
    const { tool, said } = world;
    write(project, { 'img/faces/Actor_Gen.png': 'mine' });
    const saved = path.join(project, 'img/faces/Actor_Gen.png');
    await tool.exportSheet('Face');
    assert.equal(said[0][0], 'confirm');
    assert.equal(fs.readFileSync(saved, 'utf8'), 'mine');
    answers.confirm = true;
    await tool.exportSheet('Face');
    assert.equal(world.writes, 1);
    assert.equal(PNG.sync.read(fs.readFileSync(saved)).width, 144);

    said.length = 0;
    tool.exportName = 'CON';
    await tool.exportSheet('TV');
    tool.exportName = 'Broken';
    fs.writeFileSync(path.join(pack, 'TV/Female/TV_Body_p01.png'), 'not a picture');
    tool.imageCache.clear();
    await tool.exportSheet('TV');
    assert.deepEqual(said.map(([kind, message]) => [kind, message]), [
        ['alert', "That name can't be used for a file."], ['alert', 'Failed to save: Some part images could not be read.']]);
    assert.equal(world.writes, 1);

    const full = openTool(t, { linked: [samplePack(t)], project, atomic() { throw new Error('ENOSPC'); } });
    await full.tool.exportSheet('TV');
    assert.deepEqual(full.said.map(([, message]) => message), ['Failed to save: ENOSPC']);
    const closed = openTool(t, { linked: [samplePack(t)] });
    await closed.tool.exportSheet('TV');
    assert.deepEqual(closed.said.map(([, message]) => message), ['Open a project first to save generated sheets.']);
});

test('picking a part or a colour redraws the previews and leaves the page as it is', async t => {
    const { tool, host } = openTool(t, { linked: [samplePack(t)] });
    await tool.refreshPreviews();
    const grid = host.querySelector('.rr-mvmz-parts-grid');
    const color = host.querySelector('.rr-mvmz-color[data-slot="skin"]');
    assert.ok(color, 'the body has a skin colour');
    grid.scrollTop = 40;
    color.value = '#2050c0';
    color.dispatchEvent({ type: 'input' });
    await tool.refreshPreviews();
    const walk = tool._find('canvas[data-sheet="TV"]');
    const at = x => [...walk.pixels.subarray(x * 4, x * 4 + 3)];
    assert.ok(at(10)[2] > at(10)[0], 'the marked half is blue');
    assert.deepEqual(at(100), [230, 190, 160], 'the rest is as drawn');
    assert.equal(host.querySelector('.rr-mvmz-color[data-slot="skin"]'), color, 'the same colour input');

    const none = host.querySelector('.rr-mvmz-part-btn[data-part-id=""]');
    none.click();
    await tool.refreshPreviews();
    assert.equal(host.querySelector('.rr-mvmz-parts-grid'), grid);
    assert.equal(grid.scrollTop, 40);
    assert.equal(host.querySelector('.rr-mvmz-part-btn[data-part-id=""]'), none);
    assert.equal(none.getAttribute('aria-pressed'), 'true');
    assert.equal(walk.pixels.some(Boolean), false, 'no body is drawn');
    host.querySelector('.rr-mvmz-rescan-btn').click();
    assert.equal(tool.selection.Body, undefined, 'a rescan does not put back a part set to none');
});

test('closing the tool while pictures load, and opening it again, draws only into the open page', async t => {
    const world = openTool(t);
    const { tool, host, held, storage } = world;
    Catalog.saveLinkedDirs([samplePack(t)], storage);
    world.hold = true;
    tool.linkedDirs = Catalog.loadLinkedDirs(storage);
    await tool.refreshPreviews();
    tool.rescan();
    const drawing = tool.refreshPreviews();
    assert.ok(held.length > 0);
    tool.detach();
    world.hold = false;
    held.splice(0).forEach(load => load());
    await drawing;
    assert.equal(tool.imageCache.size, 0, 'nothing is kept once it is closed');

    world.hold = true;
    tool.renderInto(host, null);
    const old = tool._find('canvas[data-sheet="TV"]');
    tool.detach();
    host.innerHTML = '';
    tool.renderInto(host, null);
    world.hold = false;
    held.splice(0).forEach(load => load());
    await tool.refreshPreviews();
    const now = tool._find('canvas[data-sheet="TV"]');
    assert.notEqual(now, old);
    assert.equal(old.pixels, undefined, 'the closed page is never drawn on');
    assert.equal(now.pixels.some(Boolean), true, 'the open page is drawn');
});

test('linking uses the folder browser, once for each generator', async t => {
    const dir = tempDir(t), answers = { pick: path.join(dir, 'Empty') };
    write(dir, { 'Empty/readme.txt': '', 'MZ/generator/Face/Male/FG_Nose_p01_c1_m001.png': '' });
    const { tool, said } = openTool(t, { answers });
    await tool.linkDirectory();
    assert.deepEqual(said.map(([kind]) => kind), ['pick', 'alert']);
    for (const pick of ['', path.join(dir, 'MZ'), path.join(dir, 'MZ', 'generator')]) { answers.pick = pick; await tool.linkDirectory(); }
    assert.equal(tool.linkedDirs.join(), path.join(dir, 'MZ'));
    assert.equal(tool.catalog.sources.length, 1);
});

test('the web editor says the tool needs the desktop editor', t => {
    const { host } = openTool(t, { mode: 'web' });
    assert.match(host.textContent, /needs the desktop editor/);
    assert.equal(host.querySelector('button'), null);
});

test('the Forge lists the tool, and every phrase it shows is translated', () => {
    const forge = fs.readFileSync(path.join(editorRoot, 'src/forge/ForgeManager.js'), 'utf8');
    assert.match(forge, /id:\s*'mvmz-generator'/);
    assert.match(forge, /new MvMzGeneratorTool\(\)/);
    const source = fs.readFileSync(path.join(editorRoot, 'src/forge/MvMzGenerator/MvMzGeneratorTool.js'), 'utf8');
    const Tool = require('../src/forge/MvMzGenerator/MvMzGeneratorTool.js');
    const phrases = new Set([...Catalog.BODY_TYPES, ...Object.values(Tool.LABELS), 'Custom', 'Missing', 'Save Face', 'Save Walk Sheet', 'Save Battler', 'Save Downed']);
    for (const [, single, double] of source.matchAll(/\b(?:tt|t|_tt)\((?:'([^']+)'|"([^"]+)")\)/g)) phrases.add(single || double);
    assert.ok(phrases.size > 45, String(phrases.size));
    const scripts = ['I18nDeepTranslations.js', 'I18nReviewedTranslations.js', 'I18nManager.js'].map(f => fs.readFileSync(path.join(editorRoot, 'src', f), 'utf8')).join('\n');
    const sandbox = { window: { dispatchEvent() {} }, document: { readyState: 'complete', documentElement: {}, addEventListener() {}, querySelectorAll() { return []; } }, localStorage: { getItem() { return null; }, setItem() {} }, CustomEvent: class {} };
    const text = vm.runInNewContext(`${scripts}\n(RR_TEXT_TRANSLATIONS)`, sandbox);
    const locales = Object.keys(text).filter(locale => locale !== 'en');
    assert.ok(locales.length >= 17);
    for (const locale of locales) for (const phrase of phrases) assert.ok(text[locale][phrase], `${locale}: ${phrase}`);
});
