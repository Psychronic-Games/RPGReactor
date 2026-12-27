#!/usr/bin/env node
/**
 * The Forge's MV/MZ Generator in the real editor, on a made-up pack: linking, previews, colours, and the files it saves.
 * --generator=<folder> looks at a real RPG Maker folder instead (nothing in it is changed or copied but the sheets).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PNG } = require('pngjs');
const { WebDriverClient } = require('./webdriver-client.cjs');
const root = path.resolve(__dirname, '../../..');
const option = name => process.argv.find(argument => argument.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
const sdkRoot = path.resolve(option('nw-root') || process.env.NWJS_SDK_ROOT || path.join(root, 'nwjs-linux'));
const evidence = path.resolve(option('evidence') || path.join(os.tmpdir(), 'rr-mvmz-generator'));
const real = option('generator');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-mvmz-smoke-'));
const project = path.join(temp, 'project');
const pack = real || path.join(temp, 'Pack #1 100% é');
const driver = new WebDriverClient(path.join(sdkRoot, 'chromedriver'));

function part(name, width, height, draw) {
    const png = new PNG({ width, height });
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const color = draw(x, y);
        if (color) png.data.set([...color, 255], (y * width + x) * 4);
    }
    const file = path.join(pack, 'generator', name + '.png');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, PNG.sync.write(png));
}

(async () => {
    const run = (script, ...args) => driver.execute(`const tool=window.reactor?.forgeManager?.mvMzGenerator;${script}`, args);
    const settled = () => driver.executeAsync('const done=arguments[arguments.length-1];reactor.forgeManager.mvMzGenerator.refreshPreviews().then(()=>done(true),e=>done(String(e.stack)));', []);
    const save = kind => driver.executeAsync('const done=arguments[arguments.length-1];reactor.forgeManager.mvMzGenerator.exportSheet(arguments[0]).then(()=>done(true),e=>done(String(e.stack)));', [kind]);
    const check = (name, value, expected = true) => { assert.deepEqual(value, expected, name); console.log('PASS', name); };
    const saved = file => PNG.sync.read(fs.readFileSync(path.join(project, 'img', file)));
    const at = (png, x, y) => [...png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)];
    try {
        if (!real) {
            const skin = [249, 193, 157], white = [255, 255, 255];
            part('Face/Female/FG_Body_p01_c1_m001', 144, 144, (x, y) => y > 100 && [230, 190, 160]);
            part('Face/Female/FG_Ears_p01_c1_m001', 160, 160, (x, y) => x > 70 && x < 90 && y < 40 && [200, 160, 140]);
            part('TV/Female/TV_Body_p01', 144, 192, () => [230, 190, 160]);
            part('TV/Female/TV_Body_p01_c', 144, 192, x => (x < 72 ? skin : white));
            part('TVD/Female/TVD_Body_p01', 144, 48, (x, y) => [x, y, 0]);
            part('SV/Female/SV_body_p01', 576, 384, () => [230, 190, 160]);
            for (let n = 1; n <= 400; n++) part(`Variation/Female/icon_FrontHair_p${n}`, 64, 64, (x, y) => [n & 255, x, y]);
        }
        for (const directory of ['data', 'img']) fs.mkdirSync(path.join(project, directory), { recursive: true });
        for (const [name, data] of Object.entries({
            'project.rpgreactor': { name: 'Generator smoke', engine: 'RPG Reactor', version: '0.98.5' },
            'data/MapInfos.json': [],
            'data/System.json': { versionId: 1, gameTitle: 'Generator smoke' }
        })) fs.writeFileSync(path.join(project, name), JSON.stringify(data));

        await driver.start();
        await driver.createSession({ browserName: 'chrome', 'goog:chromeOptions': { args: [`nwapp=${path.join(root, 'editor')}`, `user-data-dir=${path.join(temp, 'profile')}`, 'no-first-run'] } });
        await driver.setScriptTimeout(60000);
        await driver.waitForScript('return !!window.reactor?.forgeManager && getComputedStyle(document.getElementById("splash-screen")).display === "none";', [], { timeout: 90000 });
        await run(`window.__errors=[];addEventListener('error',e=>{if(e.error)__errors.push(String(e.error.stack||e.error));});addEventListener('unhandledrejection',e=>__errors.push(String(e.reason)));`);
        const opened = await driver.executeAsync(`const done=arguments[arguments.length-1];(async()=>{
            const pc=reactor.projectController,loaded=await pc.projectManager.loadProject(arguments[0]);
            if(!loaded||!pc.acquireProjectLock(loaded.path))throw new Error('Could not open disposable project');
            pc.currentProject=loaded;pc.projectLoaded=true;pc.tilemapManager=null;pc.captureProjectSavedState();
            reactor.forgeManager.openTool('mvmz-generator');return true;
        })().then(done,e=>done(String(e.stack)));`, [project]);
        check('the tool opens in the Forge', opened);

        // The folder browser is the editor's own; its answer is given here.
        await run(`tool.contentEl.querySelector('.rr-mvmz-link-btn').click();`);
        const picker = `[document,...(tool.contentEl.ownerDocument===document?[]:[tool.contentEl.ownerDocument])].map(d=>d.getElementById('rr-folder-picker')).find(Boolean)`;
        await driver.waitForScript(`const tool=reactor.forgeManager.mvMzGenerator;return !!(${picker});`, [], { timeout: 10000 });
        check('Link Directory opens the editor\'s folder browser', true);
        await run(`(${picker}).querySelector('.rr-modal-close').click();`);
        const linked = await driver.executeAsync(`const done=arguments[arguments.length-1],pick=RRFolderPicker.pick;RRFolderPicker.pick=async()=>arguments[0];
            reactor.forgeManager.mvMzGenerator.linkDirectory().finally(()=>{RRFolderPicker.pick=pick;}).then(()=>done(reactor.forgeManager.mvMzGenerator.catalog.sources.map(s=>[s.valid,s.partCount>0])));`, [pack]);
        check('the folder is linked and read', linked, [[true, true]]);
        check('the previews draw', await settled());
        check('nothing failed', await run('return __errors;'), []);

        if (real) {
            await run('tool.randomize();'); await settled();
            const began = Date.now(); await run(`tool._setColor('hair','#3050c0');tool._setColor('skin','#a86a48');`); await settled();
            console.log('recoloured in', Date.now() - began, 'ms');
        } else {
            const grid = await run(`const c=tool.contentEl;c.querySelector('.rr-mvmz-cat-btn[data-cat="FrontHair"]').click();
                const g=c.querySelector('.rr-mvmz-parts-grid');g.scrollTop=200;const was=g.scrollTop;g.querySelector('[data-part-id="0:60"]').click();
                return [was>0,c.querySelector('.rr-mvmz-parts-grid')===g&&g.scrollTop===was,g.querySelector('[data-part-id="0:60"]').getAttribute('aria-pressed')];`);
            check('picking a part keeps the list where it was scrolled', grid, [true, true, 'true']);
            await driver.waitForScript(`return [...reactor.forgeManager.mvMzGenerator.contentEl.querySelectorAll('.rr-mvmz-part-btn img')].some(i=>i.complete&&i.naturalWidth===64);`, [], { timeout: 10000 });
            check('thumbnails load from a folder with #, % and spaces in its name', true);
            await run(`tool.contentEl.querySelector('.rr-mvmz-cat-btn[data-cat="Body"]').click();const i=tool.contentEl.querySelector('.rr-mvmz-color[data-slot="skin"]');i.value='#2050c0';i.dispatchEvent(new Event('input',{bubbles:true}));`);
            await settled();
        }
        for (const kind of ['Face', 'TV', 'SV', 'TVD']) check(`${kind} saves`, await save(kind));
        check('nothing was asked or failed', await run('return [document.querySelectorAll(".rr-dialog-overlay").length,...__errors];'), [0]);
        const sheets = { 'faces/Actor_Gen.png': [144, 144], 'characters/$Actor_Gen.png': [144, 192], 'sv_actors/Actor_Gen.png': [576, 384], 'characters/$Actor_Gen_Damage.png': [144, 192] };
        for (const [file, size] of Object.entries(sheets)) check(`${file} is ${size.join('x')}`, [saved(file).width, saved(file).height], size);
        const downed = saved('characters/$Actor_Gen_Damage.png');
        check('the downed sheet has the same picture in each direction', [1, 2, 3].every(row => downed.data.subarray(0, 144 * 48 * 4).equals(downed.data.subarray(row * 144 * 48 * 4, (row + 1) * 144 * 48 * 4))));
        if (!real) {
            const walk = saved('characters/$Actor_Gen.png'), marked = at(walk, 10, 10);
            check('the colour reaches what the mask marks, and only that', [marked[2] > marked[0], at(walk, 100, 10)], [true, [230, 190, 160, 255]]);
            check('a 160px face part is centred', at(saved('faces/Actor_Gen.png'), 72, 31)[3] === 255 && at(saved('faces/Actor_Gen.png'), 72, 33)[3] === 0);
        }

        const handles = await driver.sessionRequest('GET', '/window/handles');
        for (const [index, handle] of handles.entries()) {
            await driver.switchToWindow(handle);
            if (await driver.execute('return !!document.querySelector(".rr-mvmz-root");')) fs.writeFileSync(`${evidence}-${index}.png`, Buffer.from(await driver.sessionRequest('GET', '/screenshot'), 'base64'));
        }
        console.log('MV/MZ Generator smoke passed; pictures at', evidence);
    } finally {
        await driver.close();
        fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
